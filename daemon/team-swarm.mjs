/**
 * Multi-Person + Multi-AI Team Swarm Core Engine (`daemon/team-swarm.mjs`).
 *
 * Design principles:
 * - Zero middle-manager AI: humans talk freely in one shared room with 0 token cost.
 * - Orthogonal Unified Room projection: roomId, members, bindings, transports, visibilityScope.
 * - Strict watermark separation:
 *     1. `serverLatestSeq`    (what the remote/local store advertises)
 *     2. `localSyncedSeq`     (what this client has actually paged in)
 *     3. `lastDeliveredSeq`   (per-binding watermark advanced ONLY after confirmed handoff to host)
 *     4. `ackedSeq`           (per-binding watermark advanced ONLY after explicit read_confirmed / reply)
 *     5. `pendingWake`        (per-binding failed/pending queue retained for next delivery)
 * - Strict 5-state delivery evidence (`fetched`, `dispatched`, `read_confirmed`, `replied`, `verified`).
 * - Separated control primitives: `stop_relay` (freezes AI `@` relay watermark) vs
 *   `interrupt_active` (requests host interruption of currently running bound turns).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import {
  createCloudE2eeSwarmChannel,
  createLocalSwarmChannel,
  createQqOneBotSwarmChannel,
  decodeSwarmInviteUri,
  encodeSwarmInviteUri,
  generateRoomCredentials,
} from "./swarm-channel-adapter.mjs";
import {
  assertFreshSharedKey,
  classifyDeliveryEvidence,
  createSharedUpgradePlan,
  DELIVERY_STATE_LABELS,
  makeDeliveryDedupeKey,
  mergeUnifiedEvents,
  normalizeBinding,
  normalizeRoomTransports,
  normalizeVisibilityScope,
  projectUnifiedBoard,
  projectUnifiedRoom,
  shouldSurfaceBoard,
  upgradeDeliveryState,
} from "./unified-room-projection.mjs";
import { startSwarmRelayServer } from "../scripts/swarm-relay-server.mjs";

const MAX_AI_RELAY_HOPS = 4;
const MAX_CONTEXT_MESSAGES = 120;
const MAX_CONTEXT_CHARS = 48_000;
export const MAX_WAKE_PACKET_BYTES = 14 * 1024;
const SYNC_PAGE_SIZE = 500;
const MAX_SYNC_PAGES = 50; // Up to 25,000 events per sync catch-up, prevents infinite loops
const MAX_DELIVERED_KEYS = 400;
const MAX_PENDING_WAKES = 80;
const MAX_WAKE_LOG = 80;
const ALL_MENTION_TOKENS = new Set(["@all", "all", "@所有人", "所有人", "@全体", "全体", "@全员", "全员", "@全员ai", "全员ai"]);
const PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/\d+(?:\/.*)?$/i;
const WIN_RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES", "EEXIST"]);
const RELAY_OFFLINE_NOTICE = "当前未连上云中继，可先使用本地协作或在设置中配置云节点";

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* short backoff for transient Windows locks */ }
}

function renameSyncWithRetry(src, dest, maxAttempts = 8) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      renameSync(src, dest);
      return;
    } catch (err) {
      lastErr = err;
      if (!WIN_RETRYABLE_FS_CODES.has(err?.code) || attempt === maxAttempts - 1) break;
      sleepSync(Math.min(80, 15 * (attempt + 1)));
    }
  }
  throw lastErr || new Error("原子写替换失败");
}

function utf8ByteLength(str) {
  return Buffer.byteLength(String(str || ""), "utf8");
}

function sliceUtf8Prefix(str, maxBytes) {
  const s = String(str || "");
  if (maxBytes <= 0 || !s) return "";
  if (utf8ByteLength(s) <= maxBytes) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (utf8ByteLength(s.slice(0, mid)) <= maxBytes) lo = mid;
    else hi = mid - 1;
  }
  // Avoid splitting a UTF-16 surrogate pair
  if (lo > 0 && s.charCodeAt(lo - 1) >= 0xd800 && s.charCodeAt(lo - 1) <= 0xdbff) lo -= 1;
  return s.slice(0, lo);
}

function sliceUtf8Suffix(str, maxBytes) {
  const s = String(str || "");
  if (maxBytes <= 0 || !s) return "";
  if (utf8ByteLength(s) <= maxBytes) return s;
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (utf8ByteLength(s.slice(mid)) <= maxBytes) hi = mid;
    else lo = mid + 1;
  }
  if (lo < s.length && s.charCodeAt(lo) >= 0xdc00 && s.charCodeAt(lo) <= 0xdfff) lo += 1;
  return s.slice(lo);
}

/**
 * Selects host-appropriate delivery & wake options.
 * Never passes `wake: "existing"` blindly to DSH or web-ai, and enforces Codex `direct_only`.
 */
export function buildHostDeliveryOptions(hostId) {
  const host = String(hostId || "").trim().toLowerCase();
  if (host === "antigravity") {
    return { mode: "existing", wake: "existing", queueOnly: false };
  }
  if (host === "codex") {
    return { mode: "existing", wake: "existing", queueOnly: false, deliveryPolicy: "direct_only" };
  }
  // DSH, web-ai, and generic RPC/CDP bridges reject antigravity/codex-only `wake` fields.
  return { mode: "existing", queueOnly: false };
}

function clean(v, max = 200) {
  if (typeof v !== "string") return "";
  return v.trim().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max);
}

function normMention(v) {
  return clean(v, 80).replace(/^@+/, "").toLowerCase();
}

export function buildTeammateAiPrompt({
  roomName = "多人协作群",
  inviteUri = "",
  inviterName = "队友",
  mode = "cloud_e2ee",
  repoUrl = "https://github.com/WeiQiLuo-HIAS/dsh-exoskeleton",
} = {}) {
  const cleanRoom = clean(roomName, 80) || "多人协作群";
  const cleanUri = String(inviteUri || "").trim();
  const cleanInviter = clean(inviterName, 40) || "队友";
  const autoJoinPayload = JSON.stringify({
    action: "auto_join",
    inviteUri: cleanUri,
    displayName: "我的称呼",
    alias: "我的AI",
  });
  const lines = [
    `请替我一键加入「${cleanRoom}」多人协作群（${cleanInviter} 邀请），全程由你代劳，不要让我自己敲命令：`,
    ...(mode === "local"
      ? ["注意：这是本机演练群，跨电脑联机请建加密中继群。"]
      : []),
    `1. 优先直连本机已装外骨骼（桌面版 .exe 无需 Git/源码）：先读取 ~/.exoskeleton/runtime.json 获取本机地址 origin，直接向 POST <origin>/api/exoskeleton/team-swarm 发送 JSON（把「我的称呼」和「我的AI」换成好记的名字，例如「小张」和「小张的Codex」）：`,
    `   ${autoJoinPayload}`,
    `2. 如果本机尚未安装或未运行外骨骼，再检查是否有外骨骼仓库（${repoUrl}），没有就先安装桌面版或 clone 仓库并安装依赖，然后在仓库目录执行全自动入群命令：`,
    `   node scripts/exo-swarm.mjs auto-join --invite "${cleanUri}" --me "我的称呼" --ai-alias "我的AI"`,
    `3. 以上任意一种方式都会自动加入加密群、绑定当前正在运行的真实 AI 会话并在群里发一句报到。`,
    `4. 完成后把打开页面链接（<origin>/swarm）发给我（点左侧「多人协作」就能看到群），以后大家平时聊不费额度，只有被 @ 时你才会被带全量上下文直接唤醒。`,
  ];
  return lines.join("\n");
}

export function extractMentionsFromText(text) {
  const found = [];
  const raw = String(text || "");
  const re = /@(?:[「『【（《"“‘]([^「」『』【】（）《》"“”‘’\r\n@]{1,40})[」』】）》"”’]|([^\s@，。,！!？?：:；;（）()\[\]「」『』“”‘’、《》【】"'<>]{1,40}))/gu;
  for (const m of raw.matchAll(re)) {
    const token = clean(m[1] || m[2], 40);
    if (token && !found.includes(token)) found.push(token);
  }
  return found;
}

export function projectRoomBoard(events) {
  return projectUnifiedBoard(events);
}

export function buildFullContextWakeMessage({
  roomName,
  roomId,
  binding,
  triggerEvent,
  contextEvents,
  board,
  origin,
  maxBytes = MAX_WAKE_PACKET_BYTES,
  sourceArchivePath = "",
}) {
  const headerLines = [
    `【多人协作群 @ 点名 · 房间「${roomName}」(${roomId})】`,
    `你是本机绑定的「${binding.alias}」（${binding.hostId}）。${triggerEvent.senderName} 在多人协作群中 @ 了你。`,
    "以下是自你上次参与以来的全量群讨论上下文（人类平时的讨论未逐轮打扰你，这次一并同步给你）：",
    "",
  ];

  const footerLines = [
    "",
    "【回群与协作方式】",
    "请结合你当前电脑里的真实仓库、未提交改动与历史经验直接回应、讨论分工或动手在本机分支/worktree实现并跑测试。",
    "回复到多人协作群时，请直接执行：",
    `  node scripts/exo-swarm.mjs reply --room "${roomId}" --as "${binding.alias}" --text "你的回复内容"`,
    `（如需直接唤醒另一位同伴的 AI 接力讨论或验收，可追加 --mention "对方AI别名"；如已提交 GitHub PR，可用 node scripts/exo-swarm.mjs pr --room "${roomId}" --url "PR链接" --commit "提交号" --summary "说明" 登记。）`,
    ...(origin
      ? [`也可直接 POST ${origin}/api/exoskeleton/team-swarm 传 {"action":"ai_reply","roomId":"${roomId}","alias":"${binding.alias}","text":"..."}。`]
      : []),
  ];

  const chatSlice = (Array.isArray(contextEvents) ? contextEvents : []).slice(-MAX_CONTEXT_MESSAGES);
  let charBudget = MAX_CONTEXT_CHARS;
  const renderedMsgs = [];
  for (let i = chatSlice.length - 1; i >= 0; i--) {
    const e = chatSlice[i];
    const tag = e.senderKind === "ai" ? `[AI·${e.senderName}]` : `[${e.senderName}]`;
    const body = String(e.payload?.text || e.payload?.summary || "").trim();
    if (!body) continue;
    const time = e.at ? e.at.slice(11, 19) : "";
    const row = `#${e.seq} ${time} ${tag}: ${body}`;
    if (row.length + 2 > charBudget && renderedMsgs.length > 0) break;
    charBudget -= row.length + 2;
    renderedMsgs.unshift(row);
  }
  const msgLines = renderedMsgs.length
    ? renderedMsgs
    : [`#${triggerEvent.seq} [${triggerEvent.senderName}]: ${triggerEvent.payload?.text || ""}`];

  const boardLines = [];
  if (board?.members?.length > 0) {
    boardLines.push("");
    boardLines.push("【群内成员与各自绑定的 AI】");
    for (const m of board.members) {
      const aiDesc = m.ais.length ? m.ais.map((a) => `@${a.alias}(${a.hostId}${a.projectName ? "·" + a.projectName : ""})`).join("、") : "暂未绑定 AI";
      boardLines.push(`- ${m.displayName}：${aiDesc}`);
    }
  }

  const activeTasks = (board?.tasks || []).filter((t) => t.status !== "done" && t.status !== "dropped");
  if (activeTasks.length > 0) {
    boardLines.push("");
    boardLines.push("【当前进行中分工】");
    for (const t of activeTasks.slice(0, 12)) {
      boardLines.push(`- [${t.status}] ${t.title}（负责：${t.owner || "待定"}，验收：${t.reviewer || "待定"}${t.branch ? "，分支：" + t.branch : ""}）`);
    }
  }

  const openPrs = (board?.prs || []).filter((p) => p.latestReview?.verdict !== "pass" || p.staleReview);
  if (openPrs.length > 0) {
    boardLines.push("");
    boardLines.push("【待复验 GitHub PR】");
    for (const p of openPrs.slice(0, 8)) {
      boardLines.push(`- ${p.title || p.url} (${p.url})${p.commitSha ? " @" + p.commitSha.slice(0, 8) : ""}${p.staleReview ? " [代码已更新需复验]" : ""}`);
    }
  }

  const fullText = [...headerLines, ...msgLines, ...boardLines, ...footerLines].join("\n");
  const byteCap = Number.isFinite(maxBytes) && maxBytes >= 1024 ? Math.floor(maxBytes) : MAX_WAKE_PACKET_BYTES;
  if (utf8ByteLength(fullText) <= byteCap) {
    return fullText;
  }

  // Fit strictly within the 14KB UTF-8 wire budget while preserving header, footer,
  // reference path/sync pointer, and head/tail of the latest triggering discussion.
  const refHint = sourceArchivePath
    ? `完整唤醒原文已落盘：${sourceArchivePath}（也可用 node scripts/exo-swarm.mjs sync --room "${roomId}" 查原件）`
    : `完整群记录请执行：node scripts/exo-swarm.mjs sync --room "${roomId}"（触发事件 ${triggerEvent.eventId || "#" + triggerEvent.seq}）`;
  const headerStr = headerLines.join("\n");
  const footerStr = footerLines.join("\n");
  const baseOverhead = utf8ByteLength(headerStr) + utf8ByteLength(footerStr) + 8;
  const noticeLine = `[已按 ${Math.floor(byteCap / 1024)}KB 上限截断超长唤醒包；${refHint}]`;
  const bodyBudget = Math.max(256, byteCap - baseOverhead - utf8ByteLength(noticeLine) - 8);

  // Keep as many most-recent messages as fit in the remaining byte budget.
  const keptMsgs = [];
  let usedBytes = 0;
  let droppedCount = 0;
  for (let i = msgLines.length - 1; i >= 0; i -= 1) {
    const row = msgLines[i];
    const rowBytes = utf8ByteLength(row) + 1;
    if (usedBytes + rowBytes <= bodyBudget) {
      keptMsgs.unshift(row);
      usedBytes += rowBytes;
    } else if (keptMsgs.length === 0) {
      // Single giant message (e.g. >14KB pasted log): preserve both head and tail.
      const marker = `\n... [本条正文过长已省略中间部分；${refHint}] ...\n`;
      const avail = Math.max(120, bodyBudget - utf8ByteLength(marker) - 4);
      const headBudget = Math.floor(avail * 0.65);
      const tailBudget = Math.max(40, avail - headBudget);
      const clipped = `${sliceUtf8Prefix(row, headBudget)}${marker}${sliceUtf8Suffix(row, tailBudget)}`;
      keptMsgs.unshift(clipped);
      usedBytes += utf8ByteLength(clipped) + 1;
      droppedCount += i;
      break;
    } else {
      droppedCount += i + 1;
      break;
    }
  }

  const parts = [
    headerStr,
    ...(droppedCount > 0 ? [`[已省略更早 ${droppedCount} 条上下文；${refHint}]`] : [noticeLine]),
    ...keptMsgs,
  ];
  // Append compact board lines only if budget still allows.
  let assembled = [...parts, footerStr].join("\n");
  if (boardLines.length > 0 && utf8ByteLength(assembled) < byteCap - 128) {
    const remaining = byteCap - utf8ByteLength(assembled) - 4;
    const fittedBoard = [];
    let bUsed = 0;
    for (const line of boardLines) {
      const lb = utf8ByteLength(line) + 1;
      if (bUsed + lb > remaining) break;
      fittedBoard.push(line);
      bUsed += lb;
    }
    if (fittedBoard.length > 1) {
      assembled = [...parts, ...fittedBoard, footerStr].join("\n");
    }
  }

  // Final hard safety guard: guarantee UTF-8 bytes <= byteCap even with huge room names/origins.
  if (utf8ByteLength(assembled) > byteCap) {
    const safeFooter = [
      "",
      `[${refHint}]`,
      `回复命令：node scripts/exo-swarm.mjs reply --room "${roomId}" --as "${binding.alias}" --text "你的回复内容"`,
    ].join("\n");
    const safeHeadMax = Math.max(256, byteCap - utf8ByteLength(safeFooter) - 16);
    assembled = `${sliceUtf8Prefix(assembled, safeHeadMax)}\n${safeFooter}`;
    if (utf8ByteLength(assembled) > byteCap) {
      assembled = sliceUtf8Prefix(assembled, byteCap);
    }
  }
  return assembled;
}

function ensureBindingState(b, { fallbackDeviceId = "local-device", fallbackOwnerMemberId = "", fallbackSeq = 0 } = {}) {
  if (!b || typeof b !== "object") return b;
  if (!b.deviceId) b.deviceId = fallbackDeviceId;
  if (!b.ownerMemberId && fallbackOwnerMemberId) b.ownerMemberId = fallbackOwnerMemberId;
  if (!Number.isSafeInteger(b.generation) || b.generation < 1) b.generation = 1;
  if (typeof b.allowExternalAllWake !== "boolean") b.allowExternalAllWake = false;
  if (b.lastDeliveredSeq === undefined) {
    b.lastDeliveredSeq = Number.isSafeInteger(b.lastTriggeredSeq) && b.lastTriggeredSeq >= 0
      ? b.lastTriggeredSeq
      : Math.max(0, Number(fallbackSeq) || 0);
  }
  b.lastTriggeredSeq = b.lastDeliveredSeq;
  if (!Number.isSafeInteger(b.ackedSeq) || b.ackedSeq < 0) b.ackedSeq = 0;
  if (!Array.isArray(b.pendingWake)) b.pendingWake = [];
  if (!Array.isArray(b.deliveredKeys)) b.deliveredKeys = [];
  return b;
}

export function createTeamSwarmManager({
  exoHome,
  getRelay,
  getOrigin = () => "",
  allowExecution = () => ({ allowed: true }),
  emitEvent = () => {},
  fetchFn = globalThis.fetch,
}) {
  const dir = join(exoHome, "team-swarm");
  const profilePath = join(dir, "profile.json");
  const profileBakPath = `${profilePath}.bak`;
  const overflowDir = join(dir, "wake-overflow");
  const localDeviceId = clean(hostname(), 64) || "local-device";

  function parseProfileFile(pathToRead) {
    if (!existsSync(pathToRead)) return null;
    try {
      const raw = readFileSync(pathToRead, "utf8");
      if (!raw.trim()) return null;
      const d = JSON.parse(raw);
      if (!d || typeof d !== "object" || Array.isArray(d)) return null;
      const memberId = clean(d.memberId, 64) || `u-${randomBytes(5).toString("hex")}`;
      const deviceId = clean(d.deviceId, 64) || localDeviceId;
      const rooms = Array.isArray(d.rooms) ? d.rooms : [];
      for (const r of rooms) {
        if (!Array.isArray(r.bindings)) r.bindings = [];
        for (const b of r.bindings) {
          ensureBindingState(b, { fallbackDeviceId: deviceId, fallbackOwnerMemberId: memberId, fallbackSeq: 0 });
        }
      }
      return {
        version: 2,
        deviceId,
        memberId,
        displayName: clean(d.displayName, 40) || "我",
        rooms,
      };
    } catch {
      return null;
    }
  }

  function loadProfile() {
    const primary = parseProfileFile(profilePath);
    if (primary) return primary;
    const backup = parseProfileFile(profileBakPath);
    if (backup) return backup;
    return {
      version: 2,
      deviceId: localDeviceId,
      memberId: `u-${randomBytes(5).toString("hex")}`,
      displayName: "我",
      rooms: [],
    };
  }

  const profile = loadProfile();
  // roomId -> { channel, unsub, events[], serverLatestSeq, localSyncedSeq, latestSeq, status, wakeLog[], deliveryLedger: Map, bindingQueues: Map, interruptEpochs: Map, lastInterrupt, hostedRelay }
  const activeHandles = new Map();
  // roomId -> { offline: true, notice, error, at } when a cloud_e2ee room's relay is unconfigured or unreachable
  const relayOfflineByRoom = new Map();
  const roomListeners = new Set();
  let savingProfile = false;
  let profileSaveDirty = false;

  function saveProfile() {
    if (savingProfile) {
      profileSaveDirty = true;
      return;
    }
    savingProfile = true;
    try {
      do {
        profileSaveDirty = false;
        mkdirSync(dirname(profilePath), { recursive: true });
        const serialized = `${JSON.stringify(profile, null, 2)}\n`;
        if (existsSync(profilePath) && parseProfileFile(profilePath)) {
          const bakTmp = `${profileBakPath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
          try {
            copyFileSync(profilePath, bakTmp);
            renameSyncWithRetry(bakTmp, profileBakPath, 6);
          } catch {
            try { unlinkSync(bakTmp); } catch {}
          }
        }
        const tmp = `${profilePath}.${process.pid}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`;
        writeFileSync(tmp, serialized, "utf8");
        try {
          renameSyncWithRetry(tmp, profilePath, 8);
        } catch (err) {
          try { unlinkSync(tmp); } catch {}
          throw err;
        }
      } while (profileSaveDirty);
    } finally {
      savingProfile = false;
    }
  }

  function saveOverflowArchive(roomId, eventId, fullPacket) {
    try {
      mkdirSync(overflowDir, { recursive: true });
      const safeRoom = clean(roomId, 64).replace(/[^a-zA-Z0-9._-]/g, "_") || "room";
      const safeEv = clean(eventId, 64).replace(/[^a-zA-Z0-9._-]/g, "_") || randomBytes(4).toString("hex");
      const target = join(overflowDir, `${safeRoom}-${safeEv}.txt`);
      const tmp = `${target}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
      writeFileSync(tmp, String(fullPacket || ""), "utf8");
      try {
        renameSyncWithRetry(tmp, target, 6);
      } catch {
        try { unlinkSync(tmp); } catch {}
        return "";
      }
      return target;
    } catch {
      return "";
    }
  }

  function notifyUi(roomId, type, extra = {}) {
    const payload = { roomId, type, at: new Date().toISOString(), ...extra };
    for (const fn of [...roomListeners]) {
      try { fn(payload); } catch {}
    }
    try { emitEvent("team_swarm.updated", payload); } catch {}
  }

  function findRoomConfig(roomId) {
    return profile.rooms.find((r) => r.roomId === roomId) || null;
  }

  function buildChannel(cfg) {
    if (cfg.mode === "cloud_e2ee") {
      return createCloudE2eeSwarmChannel({
        relayUrl: cfg.relayUrl,
        roomId: cfg.roomId,
        roomToken: cfg.roomToken,
        roomKey: cfg.roomKey,
        roomName: cfg.roomName,
        adminToken: cfg.adminToken || "",
        fetchFn,
      });
    }
    if (cfg.mode === "qq_bridge") {
      return createQqOneBotSwarmChannel({
        exoHome,
        roomId: cfg.roomId,
        roomToken: cfg.roomToken,
        roomKey: cfg.roomKey,
        roomName: cfg.roomName,
        oneBotHttpUrl: cfg.oneBotHttpUrl || "",
        qqGroupId: cfg.qqGroupId || "",
        oneBotAccessToken: cfg.oneBotAccessToken || "",
        fetchFn,
      });
    }
    return createLocalSwarmChannel({
      exoHome,
      roomId: cfg.roomId,
      roomToken: cfg.roomToken,
      roomKey: cfg.roomKey,
      roomName: cfg.roomName,
    });
  }

  function pushWakeLog(handle, entry) {
    handle.wakeLog.push(entry);
    if (handle.wakeLog.length > MAX_WAKE_LOG) handle.wakeLog.shift();
  }

  function upsertDeliveryLedger(handle, entry) {
    const key = makeDeliveryDedupeKey({
      eventId: entry.eventId,
      bindingId: entry.bindingId,
      generation: entry.bindingGeneration || 1,
    });
    const prev = handle.deliveryLedger.get(key);
    const nextState = prev && prev.deliveryState !== "failed" && entry.deliveryState !== "failed"
      ? upgradeDeliveryState(prev.deliveryState, entry.deliveryState)
      : entry.deliveryState;
    const readConfirmed = nextState === "read_confirmed" || nextState === "replied" || nextState === "verified";
    const merged = {
      ...(prev || {}),
      ...entry,
      dedupeKey: key,
      deliveryState: nextState,
      status: nextState,
      label: DELIVERY_STATE_LABELS[nextState] || nextState,
      readConfirmed,
    };
    handle.deliveryLedger.set(key, merged);
    return merged;
  }

  function markBindingDeliveredKey(binding, dedupeKey) {
    if (!Array.isArray(binding.deliveredKeys)) binding.deliveredKeys = [];
    if (!binding.deliveredKeys.includes(dedupeKey)) {
      binding.deliveredKeys.push(dedupeKey);
      if (binding.deliveredKeys.length > MAX_DELIVERED_KEYS) {
        binding.deliveredKeys.splice(0, binding.deliveredKeys.length - MAX_DELIVERED_KEYS);
      }
    }
  }

  function enqueuePendingWake(binding, { eventId, seq, generation, error }) {
    if (!Array.isArray(binding.pendingWake)) binding.pendingWake = [];
    const existing = binding.pendingWake.find(
      (x) => x.eventId === eventId && x.bindingId === binding.bindingId && (x.generation || 1) === generation,
    );
    const nowIso = new Date().toISOString();
    if (existing) {
      existing.attempts = (Number(existing.attempts) || 1) + 1;
      existing.lastError = clean(String(error || ""), 300);
      existing.failedAt = nowIso;
    } else {
      binding.pendingWake.push({
        eventId,
        seq,
        bindingId: binding.bindingId,
        generation,
        attempts: 1,
        lastError: clean(String(error || ""), 300),
        failedAt: nowIso,
      });
      if (binding.pendingWake.length > MAX_PENDING_WAKES) {
        binding.pendingWake.shift();
      }
    }
  }

  function settlePendingWakesUpTo(binding, upToSeq, generation) {
    if (!Array.isArray(binding.pendingWake) || binding.pendingWake.length === 0) return;
    const remaining = [];
    for (const item of binding.pendingWake) {
      if ((Number(item.seq) || 0) <= upToSeq) {
        markBindingDeliveredKey(
          binding,
          makeDeliveryDedupeKey({ eventId: item.eventId, bindingId: binding.bindingId, generation }),
        );
      } else {
        remaining.push(item);
      }
    }
    binding.pendingWake = remaining;
  }

  function enqueueBindingTask(handle, bindingId, fn) {
    const prev = handle.bindingQueues.get(bindingId) || Promise.resolve();
    const next = prev.then(fn, fn).finally(() => {
      if (handle.bindingQueues.get(bindingId) === next) {
        handle.bindingQueues.delete(bindingId);
      }
    });
    handle.bindingQueues.set(bindingId, next);
    return next;
  }

  function upgradeWakeEntriesForReply(cfg, handle, replyEv) {
    if (!replyEv || replyEv.kind !== "ai_reply") return;
    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];
    const binding = bindings.find(
      (b) => b.bindingId === replyEv.senderId || normMention(b.alias) === normMention(replyEv.senderName),
    );
    if (!binding) return;
    let changed = false;
    for (const w of handle.wakeLog) {
      if (w.bindingId !== binding.bindingId) continue;
      if ((Number(w.seq) || 0) > (Number(replyEv.seq) || 0)) continue;
      if (["dispatched", "read_confirmed"].includes(w.deliveryState || w.status)) {
        w.deliveryState = "replied";
        w.status = "replied";
        w.readConfirmed = true;
        w.repliedEventId = replyEv.eventId;
        w.repliedAt = replyEv.at;
        w.label = DELIVERY_STATE_LABELS.replied;
        w.detail = `${binding.alias} 已在群里回复（#${replyEv.seq}）`;
        upsertDeliveryLedger(handle, w);
        changed = true;
      }
    }
    if ((Number(replyEv.seq) || 0) > (Number(binding.ackedSeq) || 0)) {
      binding.ackedSeq = Number(replyEv.seq) || 0;
      saveProfile();
      changed = true;
    }
    if (changed) notifyUi(cfg.roomId, "wake_status");
  }

  async function processIncomingTrigger(cfg, handle, ev) {
    if (!ev || !["chat", "ai_reply"].includes(ev.kind)) return;
    if (cfg.autoWake === false) return;
    if (!Array.isArray(ev.mentions) || ev.mentions.length === 0) return;

    const gate = allowExecution();
    if (gate && gate.allowed !== true) return;

    const hopCount = ev.senderKind === "ai" ? Number(ev.payload?.hopCount || 0) + 1 : 0;
    if (hopCount > MAX_AI_RELAY_HOPS) {
      pushWakeLog(handle, {
        eventId: ev.eventId,
        seq: ev.seq,
        status: "hop_limit",
        deliveryState: "fetched",
        readConfirmed: false,
        ok: false,
        label: DELIVERY_STATE_LABELS.hop_limit,
        detail: `AI 自动接力已达 ${MAX_AI_RELAY_HOPS} 轮上限，等待人类拍板或手动继续。`,
        at: new Date().toISOString(),
      });
      notifyUi(cfg.roomId, "wake_status");
      return;
    }

    const normMentions = new Set(ev.mentions.map(normMention).filter(Boolean));
    const hitsAll = [...normMentions].some((m) => ALL_MENTION_TOKENS.has(m));
    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];
    const evSource = clean(ev.payload?.source || ev.payload?.origin || "", 80).toLowerCase();
    const isExplicitExternal = ev.payload?.external === true
      || ev.payload?.isExternal === true
      || evSource === "im-bridge"
      || evSource.startsWith("im:")
      || String(ev.senderId || "").startsWith("im:")
      || String(ev.senderId || "").startsWith("external:");
    const isLocalSender = !isExplicitExternal && (
      ev.senderId === profile.memberId
      || bindings.some((b) => b.bindingId === ev.senderId)
    );

    const matched = [];
    for (const b of bindings) {
      if (!b || b.autoWake === false || !b.hostId || !b.sessionId) continue;
      // Never wake an AI from its own posted message
      if (ev.senderKind === "ai" && (ev.senderId === b.bindingId || normMention(ev.senderName) === normMention(b.alias))) {
        continue;
      }
      const directMatch = normMentions.has(normMention(b.alias))
        || normMentions.has(normMention(b.bindingId))
        || normMentions.has(normMention(`${profile.displayName}的${b.alias}`));
      if (directMatch) {
        matched.push({ binding: b, viaAll: false });
        continue;
      }
      if (hitsAll) {
        if (!isLocalSender && b.allowExternalAllWake !== true) {
          pushWakeLog(handle, {
            eventId: ev.eventId,
            seq: ev.seq,
            bindingId: b.bindingId,
            bindingGeneration: b.generation || 1,
            alias: b.alias,
            hostId: b.hostId,
            sessionId: b.sessionId,
            ok: false,
            status: "blocked_external_all",
            deliveryState: "fetched",
            readConfirmed: false,
            label: DELIVERY_STATE_LABELS.blocked_external_all,
            detail: `已拦截来自外部队友「${ev.senderName}」的 @全员AI 唤醒（${b.alias} 默认关闭外部全员唤醒以防误耗额度；单独 @${b.alias} 仍可唤醒）`,
            at: new Date().toISOString(),
          });
          notifyUi(cfg.roomId, "wake_status");
          continue;
        }
        matched.push({ binding: b, viaAll: true });
      }
    }
    if (matched.length === 0) return;

    const relay = getRelay?.();
    if (!relay || typeof relay.sendToSession !== "function") return;
    const board = projectRoomBoard(handle.events);
    if (board.stoppedSeq > 0) {
      if (board.stoppedSeq >= ev.seq) return;
      if (ev.senderKind === "ai") {
        const resumedByHuman = handle.events.some(
          (x) => x.seq > board.stoppedSeq && x.seq < ev.seq && x.kind === "chat" && x.senderKind === "human",
        );
        if (!resumedByHuman) {
          pushWakeLog(handle, {
            eventId: ev.eventId,
            seq: ev.seq,
            status: "stopped",
            deliveryState: "fetched",
            readConfirmed: false,
            ok: false,
            label: DELIVERY_STATE_LABELS.stopped,
            detail: "本轮接力已被人类急停拦截（发一条新人类消息可重新开启）",
            at: new Date().toISOString(),
          });
          notifyUi(cfg.roomId, "wake_status");
          return;
        }
      }
    }

    await Promise.all(matched.map(({ binding: b }) => {
      const capturedInterruptEpoch = handle.interruptEpochs?.get(b.bindingId) || 0;
      return enqueueBindingTask(handle, b.bindingId, async () => {
        if ((handle.interruptEpochs?.get(b.bindingId) || 0) !== capturedInterruptEpoch) {
          pushWakeLog(handle, {
            eventId: ev.eventId,
            seq: ev.seq,
            bindingId: b.bindingId,
            bindingGeneration: Math.max(1, Number(b.generation) || 1),
            alias: b.alias,
            hostId: b.hostId,
            sessionId: b.sessionId,
            ok: false,
            status: "interrupted",
            deliveryState: "fetched",
            readConfirmed: false,
            label: DELIVERY_STATE_LABELS.interrupted || "已中断",
            detail: `排队中的唤醒任务已被中断请求取消（${b.alias}）`,
            at: new Date().toISOString(),
          });
          notifyUi(cfg.roomId, "wake_status");
          return;
        }
        ensureBindingState(b, {
          fallbackDeviceId: profile.deviceId,
          fallbackOwnerMemberId: profile.memberId,
          fallbackSeq: 0,
        });
        const generation = Math.max(1, Number(b.generation) || 1);
        const dedupeKey = makeDeliveryDedupeKey({ eventId: ev.eventId, bindingId: b.bindingId, generation });

        // Idempotent guard: never re-deliver an event already confirmed delivered for this (eventId, bindingId, generation)
        if (b.deliveredKeys.includes(dedupeKey)) return;

        const deliveredSeq = Number(b.lastDeliveredSeq || 0);
        const hasPendingSame = b.pendingWake.some((x) => x.eventId === ev.eventId);
        if (ev.seq <= deliveredSeq && !hasPendingSame) return;

        const latestBoard = projectRoomBoard(handle.events);
        const contextEvents = handle.events.filter(
          (x) => x.seq > deliveredSeq && x.seq <= ev.seq && ["chat", "ai_reply"].includes(x.kind),
        );
        const packetBaseInput = {
          roomName: cfg.roomName,
          roomId: cfg.roomId,
          binding: b,
          triggerEvent: ev,
          contextEvents,
          board: latestBoard,
          origin: getOrigin(),
        };
        const rawUnbounded = buildFullContextWakeMessage({ ...packetBaseInput, maxBytes: Number.MAX_SAFE_INTEGER });
        let packet = rawUnbounded;
        if (utf8ByteLength(rawUnbounded) > MAX_WAKE_PACKET_BYTES) {
          const sourceArchivePath = saveOverflowArchive(cfg.roomId, ev.eventId, rawUnbounded);
          packet = buildFullContextWakeMessage({
            ...packetBaseInput,
            maxBytes: MAX_WAKE_PACKET_BYTES,
            sourceArchivePath,
          });
        }

        const wakeEntry = {
          eventId: ev.eventId,
          seq: ev.seq,
          bindingId: b.bindingId,
          bindingGeneration: generation,
          dedupeKey,
          alias: b.alias,
          hostId: b.hostId,
          sessionId: b.sessionId,
          status: "dispatching",
          deliveryState: "fetched",
          readConfirmed: false,
          label: "正在投递",
          detail: `正在投递给 ${b.alias}（携带 ${contextEvents.length} 条上下文）…`,
          at: new Date().toISOString(),
        };
        pushWakeLog(handle, wakeEntry);
        notifyUi(cfg.roomId, "wake_status", { wakeEntry });

        try {
          const hostDeliveryOpts = buildHostDeliveryOptions(b.hostId);
          const res = await relay.sendToSession({
            fromHost: "team-swarm",
            fromSessionId: cfg.roomId,
            targetHostId: b.hostId,
            targetSessionId: b.sessionId,
            ...(b.workspaceDir ? { workspaceDir: b.workspaceDir } : {}),
            ...hostDeliveryOpts,
            title: `多人协作群 @ 点名 · ${cfg.roomName}`,
            message: packet,
            idempotencyKey: `tswarm-${cfg.roomId}-${ev.eventId}-${b.bindingId}-g${generation}`.slice(0, 100),
          });

          if (!res?.ok) {
            // IRON LAW: Failed wake MUST NOT advance lastDeliveredSeq / lastTriggeredSeq!
            const errMsg = res?.error || res?.reason || `未能唤醒 ${b.alias}`;
            enqueuePendingWake(b, { eventId: ev.eventId, seq: ev.seq, generation, error: errMsg });
            saveProfile();

            wakeEntry.ok = false;
            wakeEntry.deliveryId = res?.deliveryId || "";
            wakeEntry.status = "failed";
            wakeEntry.deliveryState = "failed";
            wakeEntry.readConfirmed = false;
            wakeEntry.label = DELIVERY_STATE_LABELS.failed;
            wakeEntry.error = errMsg;
            wakeEntry.detail = `唤醒失败待补发（${b.alias}）：${errMsg}`;
            upsertDeliveryLedger(handle, wakeEntry);
          } else {
            // Confirmed handoff to host: now safe to advance lastDeliveredSeq & record dedupe key
            if (ev.seq > (Number(b.lastDeliveredSeq) || 0)) {
              b.lastDeliveredSeq = ev.seq;
              b.lastTriggeredSeq = b.lastDeliveredSeq;
            }
            markBindingDeliveredKey(b, dedupeKey);
            settlePendingWakesUpTo(b, ev.seq, generation);

            const evidence = classifyDeliveryEvidence(res);
            const finalState = evidence.state === "fetched" ? "dispatched" : evidence.state;
            const readConfirmed = evidence.readConfirmed === true;
            if (readConfirmed && ev.seq > (Number(b.ackedSeq) || 0)) {
              b.ackedSeq = ev.seq;
            }
            saveProfile();

            wakeEntry.ok = true;
            wakeEntry.deliveryId = res?.deliveryId || "";
            wakeEntry.wakeState = res?.wake?.state || res?.wakeState || "";
            wakeEntry.wakeReason = res?.wake?.reason || res?.wakeReason || "";
            wakeEntry.deliveryState = finalState;
            wakeEntry.status = finalState;
            wakeEntry.readConfirmed = readConfirmed;
            wakeEntry.label = DELIVERY_STATE_LABELS[finalState] || finalState;
            wakeEntry.detail = finalState === "read_confirmed"
              ? `目标已签收 · ${b.alias}（附 ${contextEvents.length} 条上下文）`
              : finalState === "replied"
                ? `已回复 · ${b.alias}（附 ${contextEvents.length} 条上下文）`
                : finalState === "verified"
                  ? `已同版验收 · ${b.alias}`
                  : `已送达待读 · ${b.alias}（已交宿主处理，附 ${contextEvents.length} 条上下文，等待目标签收）`;
            upsertDeliveryLedger(handle, wakeEntry);
          }
        } catch (err) {
          // IRON LAW: Exception during wake MUST NOT advance lastDeliveredSeq / lastTriggeredSeq!
          const errMsg = err instanceof Error ? err.message : `唤醒 ${b.alias} 失败`;
          enqueuePendingWake(b, { eventId: ev.eventId, seq: ev.seq, generation, error: errMsg });
          saveProfile();

          wakeEntry.ok = false;
          wakeEntry.status = "failed";
          wakeEntry.deliveryState = "failed";
          wakeEntry.readConfirmed = false;
          wakeEntry.label = DELIVERY_STATE_LABELS.failed;
          wakeEntry.error = errMsg;
          wakeEntry.detail = `唤醒失败待补发（${b.alias}）：${errMsg}`;
          upsertDeliveryLedger(handle, wakeEntry);
        }
        notifyUi(cfg.roomId, "wake_status", { wakeEntry });
      });
    }));
  }

  function mergeEvent(cfg, handle, ev, { allowTrigger = true } = {}) {
    if (!ev || !ev.eventId) return false;
    const prevLen = handle.events.length;
    const { events: merged, addedCount } = mergeUnifiedEvents(handle.events, [ev], { roomId: cfg.roomId });
    if (addedCount === 0 && merged.length === prevLen) return false;
    handle.events = merged;

    const seq = Number(ev.seq) || 0;
    if (seq > handle.serverLatestSeq) handle.serverLatestSeq = seq;
    // Advance localSyncedSeq only when contiguous (or starting at seq 1) so gaps are backfilled by syncRoom
    if (seq > 0 && seq === handle.localSyncedSeq + 1) {
      handle.localSyncedSeq = seq;
    }
    handle.latestSeq = Math.max(handle.localSyncedSeq, handle.serverLatestSeq);

    if (ev.kind === "ai_reply") {
      upgradeWakeEntriesForReply(cfg, handle, ev);
    }

    notifyUi(cfg.roomId, "event", { seq: ev.seq, kind: ev.kind });
    if (allowTrigger) {
      void processIncomingTrigger(cfg, handle, ev);
    }
    return true;
  }

  async function pullEventsToLatest(cfg, handle, { allowTrigger = false } = {}) {
    let cursor = Math.max(0, Number(handle.localSyncedSeq) || 0);
    let pages = 0;
    let latestRoomName = "";

    while (pages < MAX_SYNC_PAGES) {
      pages += 1;
      const res = await handle.channel.list(cursor, SYNC_PAGE_SIZE);
      if (res?.roomName) latestRoomName = res.roomName;
      const advertised = Number(res?.latestSeq || 0);
      if (advertised > handle.serverLatestSeq) handle.serverLatestSeq = advertised;

      const batch = Array.isArray(res?.events) ? res.events : [];
      if (batch.length === 0) break;

      let batchMaxSeq = cursor;
      for (const ev of batch) {
        const s = Number(ev?.seq) || 0;
        if (s > batchMaxSeq) batchMaxSeq = s;
        mergeEvent(cfg, handle, ev, { allowTrigger });
      }
      if (batchMaxSeq <= cursor) break; // safety guard against non-advancing channel cursor
      cursor = batchMaxSeq;
      if (cursor > handle.localSyncedSeq) handle.localSyncedSeq = cursor;
      if (cursor > handle.serverLatestSeq) handle.serverLatestSeq = cursor;
      if (handle.serverLatestSeq > 0 && cursor >= handle.serverLatestSeq) break;
    }

    handle.latestSeq = Math.max(handle.localSyncedSeq, handle.serverLatestSeq);
    if (latestRoomName && latestRoomName !== cfg.roomName) {
      cfg.roomName = latestRoomName;
      saveProfile();
    }
    return {
      pages,
      localSyncedSeq: handle.localSyncedSeq,
      serverLatestSeq: handle.serverLatestSeq,
    };
  }

  async function ensureActiveHandle(cfg, { createIfMissing = false } = {}) {
    let handle = activeHandles.get(cfg.roomId);
    if (handle) return handle;
    const channel = buildChannel(cfg);
    await channel.ensureReady({ createIfMissing });
    handle = {
      channel,
      events: [],
      serverLatestSeq: 0,
      localSyncedSeq: 0,
      latestSeq: 0,
      status: "connected",
      wakeLog: [],
      deliveryLedger: new Map(),
      bindingQueues: new Map(),
      interruptEpochs: new Map(),
      lastInterrupt: null,
      unsub: null,
      hostedRelay: null,
    };
    await pullEventsToLatest(cfg, handle, { allowTrigger: false });

    // Initialize existing bindings' delivered watermark on cold boot only if never initialized,
    // so restarting doesn't replay ancient history while preserving any un-delivered gap.
    for (const b of cfg.bindings || []) {
      ensureBindingState(b, {
        fallbackDeviceId: profile.deviceId,
        fallbackOwnerMemberId: profile.memberId,
        fallbackSeq: handle.localSyncedSeq,
      });
    }
    saveProfile();

    handle.unsub = channel.subscribe(
      (ev) => { mergeEvent(cfg, handle, ev, { allowTrigger: true }); },
      {
        onStatus: (st) => {
          handle.status = st;
          if (st === "connected") relayOfflineByRoom.delete(cfg.roomId);
          notifyUi(cfg.roomId, "status", { status: st });
          if (st === "connected") {
            void syncRoom(cfg.roomId).catch(() => {});
          }
        },
      },
    );
    activeHandles.set(cfg.roomId, handle);
    relayOfflineByRoom.delete(cfg.roomId);
    return handle;
  }

  function buildLocalOnlyRelaySnapshot(roomId, err) {
    const errMsg = err instanceof Error ? err.message : String(err || "");
    relayOfflineByRoom.set(roomId, {
      offline: true,
      notice: RELAY_OFFLINE_NOTICE,
      error: errMsg,
      at: new Date().toISOString(),
    });
    const snap = getRoomSnapshot(roomId);
    return {
      ...snap,
      ok: true,
      localOnly: true,
      relayConnected: false,
      relayNotice: RELAY_OFFLINE_NOTICE,
      ...(errMsg ? { relayError: errMsg } : {}),
      room: {
        ...snap.room,
        status: "offline",
        localOnly: true,
        relayConnected: false,
      },
    };
  }

  async function syncRoom(roomId) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    if (cfg.mode === "cloud_e2ee") {
      if (!String(cfg.relayUrl || "").trim()) {
        return buildLocalOnlyRelaySnapshot(roomId, "缺少云中继地址 (relayUrl)");
      }
      try {
        const handle = await ensureActiveHandle(cfg);
        await pullEventsToLatest(cfg, handle, { allowTrigger: true });
        relayOfflineByRoom.delete(roomId);
        const snap = getRoomSnapshot(roomId);
        return {
          ...snap,
          localOnly: false,
          relayConnected: true,
          room: {
            ...snap.room,
            localOnly: false,
            relayConnected: true,
          },
        };
      } catch (err) {
        const handle = activeHandles.get(roomId);
        if (handle) handle.status = "offline";
        return buildLocalOnlyRelaySnapshot(roomId, err);
      }
    }
    const handle = await ensureActiveHandle(cfg);
    await pullEventsToLatest(cfg, handle, { allowTrigger: true });
    return getRoomSnapshot(roomId);
  }

  async function announcePresence(roomId) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) return;
    const handle = await ensureActiveHandle(cfg);
    const ais = (cfg.bindings || []).map((b) => ({
      bindingId: b.bindingId,
      alias: b.alias,
      hostId: b.hostId,
      projectName: b.projectName || "",
      autoWake: b.autoWake !== false,
      allowExternalAllWake: b.allowExternalAllWake === true,
      generation: Math.max(1, Number(b.generation) || 1),
    }));
    const { event } = await handle.channel.append({
      kind: "member",
      senderId: profile.memberId,
      senderName: profile.displayName,
      senderKind: "human",
      mentions: [],
      payload: {
        memberId: profile.memberId,
        displayName: profile.displayName,
        joinedAt: cfg.createdAt || new Date().toISOString(),
        ais,
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
  }

  function getRoomSnapshot(roomId) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = activeHandles.get(roomId);
    const events = handle ? handle.events : [];
    const unified = projectUnifiedRoom({
      room: cfg,
      events,
      wakeLog: handle ? handle.wakeLog.slice(-25) : [],
      fallbackDeviceId: profile.deviceId,
      fallbackOwnerMemberId: profile.memberId,
    });
    const board = unified.board;
    const inviteUri = encodeSwarmInviteUri(cfg);
    const offlineState = cfg.mode === "cloud_e2ee" ? relayOfflineByRoom.get(roomId) : null;
    const isRelayOffline = Boolean(offlineState) || (cfg.mode === "cloud_e2ee" && !String(cfg.relayUrl || "").trim());
    return {
      ok: true,
      ...(isRelayOffline
        ? {
          localOnly: true,
          relayConnected: false,
          relayNotice: offlineState?.notice || RELAY_OFFLINE_NOTICE,
        }
        : {}),
      room: {
        roomId: cfg.roomId,
        roomName: cfg.roomName,
        mode: cfg.mode,
        relayUrl: cfg.relayUrl || "",
        qqGroupId: cfg.qqGroupId || "",
        autoWake: cfg.autoWake !== false,
        inviteUri,
        bindings: unified.bindings,
        transports: unified.transports,
        visibilityScope: unified.visibilityScope,
        sharingPolicy: unified.sharingPolicy,
        status: isRelayOffline ? "offline" : (handle?.status || "idle"),
        ...(isRelayOffline ? { localOnly: true, relayConnected: false } : {}),
        latestSeq: handle?.latestSeq || 0,
        serverLatestSeq: handle?.serverLatestSeq || 0,
        localSyncedSeq: handle?.localSyncedSeq || 0,
      },
      unified,
      boardSurface: unified.boardSurface,
      deliveries: handle ? [...handle.deliveryLedger.values()] : [],
      teammateAiPrompt: buildTeammateAiPrompt({
        roomName: cfg.roomName,
        inviteUri,
        inviterName: profile.displayName,
        mode: cfg.mode,
      }),
      me: { memberId: profile.memberId, displayName: profile.displayName, deviceId: profile.deviceId },
      events,
      board,
      wakeLog: handle ? handle.wakeLog.slice(-25) : [],
    };
  }

  async function createRoom(input = {}) {
    const mode = ["local", "cloud_e2ee", "qq_bridge"].includes(input.mode) ? input.mode : "local";
    const displayName = clean(input.displayName, 40);
    if (displayName) profile.displayName = displayName;

    let relayUrl = clean(input.relayUrl, 300).replace(/\/+$/, "");
    let hostedRelay = null;
    if (mode === "cloud_e2ee" && !relayUrl) {
      const bindHost = input.lanHost ? "0.0.0.0" : "127.0.0.1";
      hostedRelay = await startSwarmRelayServer({
        host: bindHost,
        port: Number.isInteger(input.relayPort) ? input.relayPort : 0,
        dataDir: join(dir, "hosted-relay"),
      });
      relayUrl = hostedRelay.url;
    }

    const creds = generateRoomCredentials({
      roomName: clean(input.roomName, 80) || (mode === "local" ? "单机多人演练群" : "多人协作群"),
      relayUrl,
      mode,
    });
    const baseCfg = {
      ...creds,
      adminToken: clean(input.adminToken, 200),
      oneBotHttpUrl: clean(input.oneBotHttpUrl, 300),
      qqGroupId: clean(input.qqGroupId, 32),
      oneBotAccessToken: clean(input.oneBotAccessToken, 200),
      ...(Array.isArray(input.transports) ? { transports: input.transports } : {}),
      ...(input.visibilityScope ? { visibilityScope: input.visibilityScope } : {}),
      ...(input.sharingPolicy ? { sharingPolicy: input.sharingPolicy } : {}),
    };
    const transports = normalizeRoomTransports(baseCfg);
    const { visibilityScope, sharingPolicy } = normalizeVisibilityScope(baseCfg, transports);

    const cfg = {
      ...baseCfg,
      transports,
      visibilityScope,
      sharingPolicy,
      autoWake: true,
      bindings: [],
      createdAt: new Date().toISOString(),
    };
    profile.rooms.unshift(cfg);
    saveProfile();
    const handle = await ensureActiveHandle(cfg, { createIfMissing: true });
    if (hostedRelay) handle.hostedRelay = hostedRelay;
    await announcePresence(cfg.roomId);
    return getRoomSnapshot(cfg.roomId);
  }

  async function joinRoom(input = {}) {
    const displayName = clean(input.displayName, 40);
    if (displayName) profile.displayName = displayName;
    const decoded = decodeSwarmInviteUri(input.inviteUri);
    let cfg = findRoomConfig(decoded.roomId);
    const transports = normalizeRoomTransports(decoded);
    const { visibilityScope, sharingPolicy } = normalizeVisibilityScope(
      { ...decoded, visibilityScope: input.visibilityScope, sharingPolicy: input.sharingPolicy },
      transports,
    );
    if (!cfg) {
      cfg = {
        ...decoded,
        transports,
        visibilityScope,
        sharingPolicy,
        autoWake: true,
        bindings: [],
        createdAt: new Date().toISOString(),
      };
      profile.rooms.unshift(cfg);
    } else {
      Object.assign(cfg, decoded, { transports, visibilityScope, sharingPolicy });
    }
    saveProfile();
    await ensureActiveHandle(cfg, { createIfMissing: false });
    await announcePresence(cfg.roomId);
    return getRoomSnapshot(cfg.roomId);
  }

  /**
   * Cryptographically safe upgrade from an existing private/solo room into a shared
   * collaborative room segment.
   * IRON LAW: Always generates a brand-new roomId, roomToken, and 32-byte E2EE roomKey;
   * NEVER shares the old private roomKey or relies on UI-only filtering of prior private history.
   */
  async function upgradeRoomToShared(input = {}) {
    const sourceCfg = findRoomConfig(input.roomId);
    if (!sourceCfg) throw new Error("未找到要拉人协作的原房间");
    const sourceHandle = await ensureActiveHandle(sourceCfg);
    await pullEventsToLatest(sourceCfg, sourceHandle, { allowTrigger: false });

    const mode = ["local", "cloud_e2ee", "qq_bridge"].includes(input.mode) ? input.mode : "cloud_e2ee";
    let relayUrl = clean(input.relayUrl, 300).replace(/\/+$/, "");
    let hostedRelay = null;
    if (mode === "cloud_e2ee" && !relayUrl) {
      const bindHost = input.lanHost ? "0.0.0.0" : "127.0.0.1";
      hostedRelay = await startSwarmRelayServer({
        host: bindHost,
        port: Number.isInteger(input.relayPort) ? input.relayPort : 0,
        dataDir: join(dir, "hosted-relay"),
      });
      relayUrl = hostedRelay.url;
    }

    const nextCreds = generateRoomCredentials({
      roomName: clean(input.roomName, 80) || `${sourceCfg.roomName}（协作共享段）`,
      relayUrl,
      mode,
    });
    assertFreshSharedKey({
      previousRoomKey: sourceCfg.roomKey,
      nextRoomKey: nextCreds.roomKey,
      previousRoomToken: sourceCfg.roomToken,
      nextRoomToken: nextCreds.roomToken,
      previousRoomId: sourceCfg.roomId,
      nextRoomId: nextCreds.roomId,
    });

    const plan = createSharedUpgradePlan({
      sourceRoom: sourceCfg,
      sourceEvents: sourceHandle.events,
      nextCredentials: nextCreds,
      historyMode: input.historyMode || "from_here",
      selectedEventIds: input.selectedEventIds || [],
      handoffSummary: input.handoffSummary || "",
      prototypeVersionRef: input.prototypeVersionRef || "",
      includeCurrentDecisions: input.includeCurrentDecisions === true,
    });

    const baseCfg = {
      ...nextCreds,
      adminToken: clean(input.adminToken, 200),
      oneBotHttpUrl: clean(input.oneBotHttpUrl, 300),
      qqGroupId: clean(input.qqGroupId, 32),
      oneBotAccessToken: clean(input.oneBotAccessToken, 200),
      visibilityScope: "shared_room",
      sharingPolicy: plan.sharingPolicy,
    };
    const transports = normalizeRoomTransports(baseCfg);
    const { visibilityScope, sharingPolicy } = normalizeVisibilityScope(baseCfg, transports);

    const newCfg = {
      ...baseCfg,
      transports,
      visibilityScope,
      sharingPolicy,
      originPrivateRoomId: sourceCfg.roomId,
      autoWake: sourceCfg.autoWake !== false,
      bindings: [],
      createdAt: plan.cutoverAt,
    };
    profile.rooms.unshift(newCfg);
    sourceCfg.upgradedToRoomId = newCfg.roomId;
    saveProfile();

    const newHandle = await ensureActiveHandle(newCfg, { createIfMissing: true });
    if (hostedRelay) newHandle.hostedRelay = hostedRelay;

    // Optionally clone owner's bindings onto the fresh shared segment with safe defaults
    if (input.copyBindings !== false && Array.isArray(sourceCfg.bindings) && sourceCfg.bindings.length > 0) {
      for (const b of sourceCfg.bindings) {
        newCfg.bindings.push({
          bindingId: `ai-${randomBytes(4).toString("hex")}`,
          deviceId: b.deviceId || profile.deviceId,
          ownerMemberId: profile.memberId,
          alias: b.alias,
          hostId: b.hostId,
          sessionId: b.sessionId,
          workspaceDir: b.workspaceDir || "",
          projectName: b.projectName || "",
          title: b.title || "",
          generation: 1,
          autoWake: b.autoWake !== false,
          allowExternalAllWake: input.allowExternalAllWake === true,
          lastDeliveredSeq: 0,
          lastTriggeredSeq: 0,
          ackedSeq: 0,
          pendingWake: [],
          deliveredKeys: [],
        });
      }
      saveProfile();
    }

    await announcePresence(newCfg.roomId);

    // Write explicit handoff summary / prototype version ref into the new encrypted segment if provided
    if (plan.handoffSummary || plan.prototypeVersionRef) {
      const parts = ["【拉人协作起点 · 全新加密共享段】"];
      if (plan.prototypeVersionRef) parts.push(`关联原型版本：${plan.prototypeVersionRef}`);
      if (plan.handoffSummary) parts.push(`接班摘要：${plan.handoffSummary}`);
      const { event } = await newHandle.channel.append({
        eventId: randomUUID(),
        kind: "chat",
        senderId: profile.memberId,
        senderName: profile.displayName,
        senderKind: "human",
        mentions: [],
        payload: {
          text: parts.join("\n"),
          handoffOriginRoomId: sourceCfg.roomId,
          ...(plan.prototypeVersionRef ? { prototypeVersionRef: plan.prototypeVersionRef } : {}),
        },
      });
      mergeEvent(newCfg, newHandle, event, { allowTrigger: false });
    }

    // Only materialize explicitly selected/opted-in events under the brand-new shared key
    for (const carried of plan.carriedEvents) {
      if (["task", "pr", "review"].includes(carried.kind) && carried.payload) {
        const { event } = await newHandle.channel.append({
          eventId: randomUUID(),
          kind: carried.kind,
          senderId: profile.memberId,
          senderName: carried.senderName || profile.displayName,
          senderKind: carried.senderKind,
          mentions: [],
          payload: carried.payload,
        });
        mergeEvent(newCfg, newHandle, event, { allowTrigger: false });
      } else if (carried.text) {
        const { event } = await newHandle.channel.append({
          eventId: randomUUID(),
          kind: "chat",
          senderId: profile.memberId,
          senderName: carried.senderName || profile.displayName,
          senderKind: carried.senderKind,
          mentions: [],
          payload: {
            text: `【勾选带入摘录】${carried.text}`,
            carriedFromEventId: carried.sourceEventId,
          },
        });
        mergeEvent(newCfg, newHandle, event, { allowTrigger: false });
      }
    }

    // Align cloned bindings' watermarks to the initial shared cutover point so old excerpts don't auto-wake
    for (const b of newCfg.bindings) {
      b.lastDeliveredSeq = newHandle.localSyncedSeq;
      b.lastTriggeredSeq = newHandle.localSyncedSeq;
    }
    saveProfile();

    const snapshot = getRoomSnapshot(newCfg.roomId);
    return {
      ok: true,
      upgraded: true,
      sourceRoomId: sourceCfg.roomId,
      sharedRoomId: newCfg.roomId,
      oldKeyShared: false,
      cryptographicBoundary: plan.cryptographicBoundary,
      excludedPrivateEventCount: plan.excludedPrivateEventCount,
      carriedEventCount: plan.carriedEvents.length,
      inviteUri: snapshot.room.inviteUri,
      teammateAiPrompt: snapshot.teammateAiPrompt,
      snapshot,
    };
  }

  async function bindAiSession(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const hostId = clean(input.hostId, 40).toLowerCase();
    const sessionId = clean(input.sessionId, 120);
    const alias = clean(input.alias, 40);
    if (!hostId || !sessionId || !alias) throw new Error("请填写 AI 别名并选择本机在线会话");
    const handle = await ensureActiveHandle(cfg);
    cfg.bindings ||= [];
    const existing = cfg.bindings.find((b) => b.hostId === hostId && b.sessionId === sessionId);
    if (existing) {
      ensureBindingState(existing, {
        fallbackDeviceId: profile.deviceId,
        fallbackOwnerMemberId: profile.memberId,
        fallbackSeq: handle.localSyncedSeq,
      });
      existing.alias = alias;
      existing.workspaceDir = clean(input.workspaceDir, 400);
      existing.projectName = clean(input.projectName, 80);
      existing.title = clean(input.title, 120);
      existing.autoWake = input.autoWake !== false;
      if (input.allowExternalAllWake !== undefined) {
        existing.allowExternalAllWake = input.allowExternalAllWake === true;
      }
      if (input.bumpGeneration === true) {
        existing.generation = Math.max(1, Number(existing.generation) || 1) + 1;
      } else if (Number.isSafeInteger(input.generation) && input.generation >= 1) {
        existing.generation = input.generation;
      }
    } else {
      const generation = Number.isSafeInteger(input.generation) && input.generation >= 1 ? input.generation : 1;
      cfg.bindings.push({
        bindingId: `ai-${randomBytes(4).toString("hex")}`,
        deviceId: clean(input.deviceId, 80) || profile.deviceId,
        ownerMemberId: profile.memberId,
        alias,
        hostId,
        sessionId,
        workspaceDir: clean(input.workspaceDir, 400),
        projectName: clean(input.projectName, 80),
        title: clean(input.title, 120),
        generation,
        autoWake: input.autoWake !== false,
        allowExternalAllWake: input.allowExternalAllWake === true,
        lastDeliveredSeq: handle.localSyncedSeq,
        lastTriggeredSeq: handle.localSyncedSeq,
        ackedSeq: 0,
        pendingWake: [],
        deliveredKeys: [],
      });
    }
    saveProfile();
    await announcePresence(cfg.roomId);
    return getRoomSnapshot(cfg.roomId);
  }

  async function unbindAiSession({ roomId, bindingId }) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    cfg.bindings = (cfg.bindings || []).filter((b) => b.bindingId !== bindingId);
    saveProfile();
    await announcePresence(cfg.roomId);
    return getRoomSnapshot(cfg.roomId);
  }

  function pickFieldAlias(input, primaryKey, aliasKey, maxLen) {
    const hasPrimary = input[primaryKey] !== undefined && input[primaryKey] !== null && String(input[primaryKey]).trim() !== "";
    const hasAlias = input[aliasKey] !== undefined && input[aliasKey] !== null && String(input[aliasKey]).trim() !== "";
    const primaryVal = hasPrimary ? clean(input[primaryKey], maxLen) : "";
    const aliasVal = hasAlias ? clean(input[aliasKey], maxLen) : "";
    if (hasPrimary && hasAlias && primaryVal !== aliasVal) {
      throw new Error(`参数 ${primaryKey} 与兼容别名 ${aliasKey} 同时传入且值不一致，请只保留一份。`);
    }
    return hasPrimary ? primaryVal : (hasAlias ? aliasVal : undefined);
  }

  function resolveAiIdentity(cfg, input = {}) {
    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];
    const callerHost = clean(input.callerHostId || "", 60).toLowerCase();
    const callerSid = clean(input.callerSessionId || "", 160);
    const wantBindingId = clean(input.bindingId || "", 80);
    const wantAlias = clean(input.alias || input.senderName || input.asName || "", 40);

    if (callerSid) {
      const bySession = bindings.find(
        (b) => b.sessionId === callerSid && (!callerHost || String(b.hostId || "").toLowerCase() === callerHost),
      ) || null;
      if (bySession) {
        if (wantBindingId && wantBindingId !== bySession.bindingId) {
          throw new Error(`当前会话绑定编号为「${bySession.bindingId}」，不能冒用「${wantBindingId}」。`);
        }
        if (wantAlias && normMention(wantAlias) !== normMention(bySession.alias)) {
          throw new Error(`当前会话在本群绑定的别名为「${bySession.alias}」，不能冒用其他别名「${wantAlias}」。`);
        }
        return { binding: bySession, senderId: bySession.bindingId, senderName: bySession.alias };
      }
      if (wantBindingId) {
        const occupied = bindings.find((b) => b.bindingId === wantBindingId && b.sessionId && b.sessionId !== callerSid);
        if (occupied) {
          throw new Error(`绑定编号「${wantBindingId}」归属其他会话，当前会话不可冒用。`);
        }
      }
      if (wantAlias) {
        const occupied = bindings.find((b) => normMention(b.alias) === normMention(wantAlias) && b.sessionId && b.sessionId !== callerSid);
        if (occupied) {
          throw new Error(`别名「${wantAlias}」已绑定给其他会话，当前会话不可冒用；请先绑定本会话。`);
        }
      }
    }

    const matchedBinding = bindings.find(
      (b) => (wantBindingId && b.bindingId === wantBindingId)
        || (wantAlias && normMention(b.alias) === normMention(wantAlias)),
    ) || null;
    const finalAlias = matchedBinding?.alias || wantAlias || (callerHost ? `本机 ${callerHost}` : "本机 AI");
    const finalId = matchedBinding?.bindingId || (callerSid ? `ai:${callerHost || "agent"}:${callerSid.slice(0, 12)}` : `ai:${finalAlias}`);
    return { binding: matchedBinding, senderId: finalId, senderName: finalAlias };
  }

  async function postMessage(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const text = clean(input.text, 16_000);
    if (!text) throw new Error("请输入消息内容");
    const handle = await ensureActiveHandle(cfg);

    const isAi = input.senderKind === "ai";
    const explicitMentions = Array.isArray(input.mentions) ? input.mentions.map((m) => clean(m, 40)).filter(Boolean) : [];
    const parsedMentions = extractMentionsFromText(text);
    const mentions = [...new Set([...explicitMentions, ...parsedMentions])];

    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];
    const rawSource = clean(input.source || input.origin || "", 80);
    const rawSourceLower = rawSource.toLowerCase();
    const rawSenderId = clean(input.senderId || "", 120);
    const isExternalBridge = !isAi && (
      input.external === true
      || input.isExternal === true
      || rawSourceLower === "im-bridge"
      || rawSourceLower.startsWith("im:")
      || rawSenderId.startsWith("im:")
      || rawSenderId.startsWith("external:")
      || (Boolean(rawSenderId) && rawSenderId !== profile.memberId && !bindings.some((b) => b.bindingId === rawSenderId))
    );

    let senderId = profile.memberId;
    let senderName = clean(input.asName || input.senderName, 40) || profile.displayName;
    if (isAi) {
      const resolved = resolveAiIdentity(cfg, input);
      senderId = resolved.senderId;
      senderName = resolved.senderName;
    } else if (isExternalBridge) {
      // Strictly preserve external identity and NEVER fall back to local profile.memberId
      // so external IM bridges cannot spoof local owner privileges or bypass allowExternalAllWake: false.
      const collidesLocal = !rawSenderId
        || rawSenderId === profile.memberId
        || bindings.some((b) => b.bindingId === rawSenderId);
      const originTag = rawSourceLower || "im-bridge";
      senderId = collidesLocal
        ? `external:${originTag}:${rawSenderId || "member"}`
        : rawSenderId;
      senderName = clean(input.senderName || input.asName, 40) || "外部成员";
    }

    const eventId = pickFieldAlias(input, "eventId", "requestId", 128) || randomUUID();
    const { event, replay } = await handle.channel.append({
      eventId,
      kind: isAi ? "ai_reply" : "chat",
      senderId,
      senderName,
      senderKind: isAi ? "ai" : "human",
      mentions,
      payload: {
        text,
        ...(isExternalBridge ? { external: true, isExternal: true, ...(rawSource ? { source: rawSource } : { source: "im-bridge" }) } : {}),
        ...(Number.isSafeInteger(input.hopCount) ? { hopCount: input.hopCount } : {}),
        ...(input.replyToSeq ? { replyToSeq: Number(input.replyToSeq) } : {}),
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: !replay });
    return { ok: true, replay, event, snapshot: getRoomSnapshot(cfg.roomId) };
  }

  async function ackDelivery(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];

    const wantEventId = pickFieldAlias(input, "eventId", "requestId", 128) || "";
    const wantDeliveryId = clean(input.deliveryId || "", 120);
    if (!wantEventId && !wantDeliveryId) {
      throw new Error("签收必须指定单条事件的 eventId 或 deliveryId，不能仅凭 alias 批量标读多条消息。");
    }
    const wantBindingId = clean(input.bindingId || "", 80);
    const wantAlias = clean(input.alias || "", 40);
    const callerSid = clean(input.callerSessionId || "", 160);
    const callerHost = clean(input.callerHostId || "", 60).toLowerCase();
    const nextState = input.verified === true || input.state === "verified" ? "verified" : "read_confirmed";
    const summary = clean(input.summary || input.evidence || "目标会话已确认读过正文", 400);

    let binding = null;
    if (callerSid) {
      const resolved = resolveAiIdentity(cfg, input);
      binding = resolved.binding;
    } else {
      binding = bindings.find(
        (b) => (wantBindingId && b.bindingId === wantBindingId)
          || (wantAlias && normMention(b.alias) === normMention(wantAlias)),
      ) || null;
    }
    const scopedBindingId = binding?.bindingId || wantBindingId;
    const scopedAlias = binding?.alias || wantAlias;

    const matchedEntries = handle.wakeLog.filter((w) => {
      if (wantDeliveryId && w.deliveryId === wantDeliveryId) {
        if (callerSid && binding && w.bindingId && w.bindingId !== binding.bindingId) return false;
        return true;
      }
      if (wantEventId && w.eventId === wantEventId) {
        if (!scopedBindingId && !scopedAlias) return true;
        return (scopedBindingId && w.bindingId === scopedBindingId)
          || (scopedAlias && normMention(w.alias) === normMention(scopedAlias));
      }
      return false;
    });

    if (!binding && matchedEntries.length > 0) {
      binding = bindings.find((b) => b.bindingId === matchedEntries[0].bindingId) || null;
    }

    const nowIso = new Date().toISOString();
    let maxAckedSeq = Number(input.seq || 0);
    const updated = [];

    for (const w of matchedEntries) {
      const upgraded = upgradeDeliveryState(w.deliveryState || w.status, nextState);
      w.deliveryState = upgraded;
      w.status = upgraded;
      w.readConfirmed = upgraded === "read_confirmed" || upgraded === "replied" || upgraded === "verified";
      w.ackedAt = nowIso;
      w.ackSummary = summary;
      w.label = DELIVERY_STATE_LABELS[upgraded] || upgraded;
      w.detail = `${w.label} · ${w.alias || binding?.alias || "本机 AI"}：${summary}`;
      if ((Number(w.seq) || 0) > maxAckedSeq) maxAckedSeq = Number(w.seq) || 0;
      updated.push(upsertDeliveryLedger(handle, w));
    }

    if (matchedEntries.length === 0 && (wantEventId || wantDeliveryId)) {
      const targetEv = handle.events.find((e) => e.eventId === wantEventId) || null;
      const targetSeq = Number(input.seq || targetEv?.seq || 0);
      if (targetSeq > maxAckedSeq) maxAckedSeq = targetSeq;
      const synthetic = {
        eventId: wantEventId || wantDeliveryId,
        seq: targetSeq,
        bindingId: binding?.bindingId || wantBindingId || "unknown-binding",
        bindingGeneration: Math.max(1, Number(binding?.generation) || 1),
        alias: binding?.alias || wantAlias || "本机 AI",
        hostId: binding?.hostId || "",
        sessionId: binding?.sessionId || "",
        deliveryId: wantDeliveryId,
        ok: true,
        deliveryState: nextState,
        status: nextState,
        readConfirmed: true,
        ackedAt: nowIso,
        ackSummary: summary,
        label: DELIVERY_STATE_LABELS[nextState] || nextState,
        detail: `${DELIVERY_STATE_LABELS[nextState] || nextState}：${summary}`,
        at: nowIso,
      };
      pushWakeLog(handle, synthetic);
      updated.push(upsertDeliveryLedger(handle, synthetic));
    }

    if (binding && maxAckedSeq > (Number(binding.ackedSeq) || 0)) {
      binding.ackedSeq = maxAckedSeq;
      saveProfile();
    }

    notifyUi(cfg.roomId, "wake_status", { acked: updated.length });
    return {
      ok: true,
      acknowledged: updated.length > 0,
      deliveryState: nextState,
      readConfirmed: true,
      ackedSeq: binding?.ackedSeq || maxAckedSeq,
      receipts: updated,
      snapshot: getRoomSnapshot(cfg.roomId),
    };
  }

  async function upsertTask(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    const taskId = clean(input.taskId, 80) || `task-${randomBytes(4).toString("hex")}`;
    const title = clean(input.title, 200);
    if (!input.taskId && !title) throw new Error("请填写任务标题");
    const ownerVal = pickFieldAlias(input, "owner", "assignee", 80);
    const commitShaVal = pickFieldAlias(input, "commitSha", "commit", 64);
    const noteVal = pickFieldAlias(input, "note", "comment", 600);
    const eventId = pickFieldAlias(input, "eventId", "requestId", 128) || randomUUID();
    const isAi = input.senderKind === "ai";
    const sender = isAi
      ? resolveAiIdentity(cfg, input)
      : { senderId: profile.memberId, senderName: clean(input.asName, 40) || profile.displayName };
    const { event } = await handle.channel.append({
      eventId,
      kind: "task",
      senderId: sender.senderId,
      senderName: sender.senderName,
      senderKind: isAi ? "ai" : "human",
      mentions: [],
      payload: {
        taskId,
        ...(title ? { title } : {}),
        ...(ownerVal !== undefined ? { owner: ownerVal } : {}),
        ...(input.reviewer !== undefined ? { reviewer: clean(input.reviewer, 80) } : {}),
        ...(input.branch !== undefined ? { branch: clean(input.branch, 120) } : {}),
        ...(commitShaVal !== undefined ? { commitSha: commitShaVal } : {}),
        ...(input.status !== undefined ? { status: clean(input.status, 32) } : {}),
        ...(input.blocked !== undefined ? { blocked: Boolean(input.blocked) } : {}),
        ...(noteVal !== undefined ? { note: noteVal } : {}),
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    return getRoomSnapshot(cfg.roomId);
  }

  async function registerPr(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const url = clean(input.url, 300);
    if (!PR_URL_RE.test(url)) throw new Error("请填写完整的 GitHub PR 链接（https://github.com/owner/repo/pull/数字）");
    const handle = await ensureActiveHandle(cfg);
    const commitShaVal = pickFieldAlias(input, "commitSha", "commit", 64) || "";
    const eventId = pickFieldAlias(input, "eventId", "requestId", 128) || randomUUID();
    const isAi = input.senderKind === "ai";
    const sender = isAi
      ? resolveAiIdentity(cfg, input)
      : { senderId: profile.memberId, senderName: clean(input.asName, 40) || profile.displayName };
    const { event } = await handle.channel.append({
      eventId,
      kind: "pr",
      senderId: sender.senderId,
      senderName: sender.senderName,
      senderKind: isAi ? "ai" : "human",
      mentions: [],
      payload: {
        prId: url,
        url,
        title: clean(input.title, 200) || url.split("/").slice(-3).join("/"),
        taskId: clean(input.taskId, 80),
        reviewer: clean(input.reviewer, 80),
        commitSha: commitShaVal,
        untestedScope: clean(input.untestedScope, 400),
        summary: clean(input.summary, 600),
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    return getRoomSnapshot(cfg.roomId);
  }

  async function submitPrReview(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const prId = clean(input.prId || input.url, 300);
    if (!prId) throw new Error("请指定要评审的 PR");
    const handle = await ensureActiveHandle(cfg);
    const shaFromPair = pickFieldAlias(input, "commitSha", "commit", 64);
    const testedCommitSha = pickFieldAlias(
      { testedCommitSha: input.testedCommitSha, shaFromPair },
      "testedCommitSha",
      "shaFromPair",
      64,
    ) || "";
    const noteVal = pickFieldAlias(input, "note", "comment", 1000) || "";
    const eventId = pickFieldAlias(input, "eventId", "requestId", 128) || randomUUID();
    const isAi = input.senderKind === "ai";
    const sender = isAi
      ? resolveAiIdentity(cfg, input)
      : { senderId: profile.memberId, senderName: clean(input.asName, 40) || profile.displayName };
    const { event } = await handle.channel.append({
      eventId,
      kind: "review",
      senderId: sender.senderId,
      senderName: sender.senderName,
      senderKind: isAi ? "ai" : "human",
      mentions: [],
      payload: {
        prId,
        verdict: ["pass", "changes_requested", "comment"].includes(input.verdict) ? input.verdict : "comment",
        testedCommitSha,
        note: noteVal,
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    return getRoomSnapshot(cfg.roomId);
  }

  /**
   * Control Action A: `stop_relay` (compatible with legacy `stop`).
   * Freezes the AI-to-AI `@` relay watermark in this room without killing active host turns.
   */
  async function stopRelayChain({ roomId, reason = "人类叫停本轮 AI 接力" }) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    const { event } = await handle.channel.append({
      eventId: randomUUID(),
      kind: "stop",
      senderId: profile.memberId,
      senderName: profile.displayName,
      senderKind: "human",
      mentions: [],
      payload: { text: clean(reason, 200), controlKind: "stop_relay" },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    const snapshot = getRoomSnapshot(cfg.roomId);
    return {
      ...snapshot,
      control: {
        action: "stop_relay",
        stoppedSeq: snapshot.board.stoppedSeq,
        stopActive: snapshot.board.stopActive,
      },
    };
  }

  /**
   * Control Action B: `interrupt_active`.
   * Explicitly requests bound local hosts to interrupt their currently active turns.
   * Honestly reports unsupported hosts instead of pretending they were killed.
   */
  async function interruptActiveBindings({
    roomId,
    bindingIds = [],
    reason = "人类请求中断当前活跃轮次",
    alsoStopRelay = false,
    clearPendingWake = true,
  }) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    if (alsoStopRelay === true) {
      await stopRelayChain({ roomId, reason });
    }

    const wanted = new Set(Array.isArray(bindingIds) ? bindingIds.map((x) => clean(String(x || ""), 80)).filter(Boolean) : []);
    const targets = (cfg.bindings || []).filter((b) => b && b.hostId && b.sessionId && (wanted.size === 0 || wanted.has(b.bindingId)));
    const relay = getRelay?.();
    const interruptFn = typeof relay?.interruptSession === "function"
      ? relay.interruptSession.bind(relay)
      : (typeof relay?.abortSession === "function"
        ? relay.abortSession.bind(relay)
        : (typeof relay?.cancelSessionTurn === "function" ? relay.cancelSessionTurn.bind(relay) : null));

    let cancelledQueuedCount = 0;
    let clearedPendingCount = 0;
    let profileTouched = false;
    const results = [];
    for (const b of targets) {
      // Advance interrupt epoch so any still-queued wake task for this binding cancels before dispatch.
      const prevEpoch = handle.interruptEpochs?.get(b.bindingId) || 0;
      handle.interruptEpochs?.set(b.bindingId, prevEpoch + 1);
      if (handle.bindingQueues?.has(b.bindingId)) cancelledQueuedCount += 1;
      if (clearPendingWake !== false && Array.isArray(b.pendingWake) && b.pendingWake.length > 0) {
        clearedPendingCount += b.pendingWake.length;
        b.pendingWake = [];
        profileTouched = true;
      }
      if (!interruptFn) {
        const item = {
          bindingId: b.bindingId,
          alias: b.alias,
          hostId: b.hostId,
          sessionId: b.sessionId,
          ok: false,
          state: "unsupported",
          detail: `${b.alias}（${b.hostId}）当前宿主桥暂不支持远程中断活跃轮次，请到原窗口停止；后续自动接力可用「急停接力」冻结。`,
        };
        results.push(item);
        pushWakeLog(handle, {
          eventId: `interrupt-${randomUUID().slice(0, 8)}`,
          seq: handle.latestSeq,
          bindingId: b.bindingId,
          bindingGeneration: b.generation || 1,
          alias: b.alias,
          hostId: b.hostId,
          sessionId: b.sessionId,
          ok: false,
          status: "interrupt_unsupported",
          deliveryState: "fetched",
          readConfirmed: false,
          label: DELIVERY_STATE_LABELS.interrupt_unsupported,
          detail: item.detail,
          at: new Date().toISOString(),
        });
        continue;
      }
      try {
        const res = await interruptFn({
          fromHost: "team-swarm",
          fromSessionId: cfg.roomId,
          targetHostId: b.hostId,
          targetSessionId: b.sessionId,
          ...(b.workspaceDir ? { workspaceDir: b.workspaceDir } : {}),
          bindingId: b.bindingId,
          generation: b.generation || 1,
          reason: clean(reason, 200),
        });
        const ok = Boolean(res?.ok);
        const state = ok ? (clean(res?.state || "interrupted", 40) || "interrupted") : (clean(res?.state || "failed", 40) || "failed");
        const detail = clean(res?.detail || res?.error || "", 300)
          || (ok ? `已向 ${b.alias}（${b.hostId}）发送中断当前轮次请求` : `未能中断 ${b.alias}（${b.hostId}）`);
        results.push({ bindingId: b.bindingId, alias: b.alias, hostId: b.hostId, sessionId: b.sessionId, ok, state, detail });
        pushWakeLog(handle, {
          eventId: `interrupt-${randomUUID().slice(0, 8)}`,
          seq: handle.latestSeq,
          bindingId: b.bindingId,
          bindingGeneration: b.generation || 1,
          alias: b.alias,
          hostId: b.hostId,
          sessionId: b.sessionId,
          ok,
          status: ok ? "interrupted" : "failed",
          deliveryState: ok ? "dispatched" : "failed",
          readConfirmed: false,
          label: ok ? DELIVERY_STATE_LABELS.interrupted : DELIVERY_STATE_LABELS.failed,
          detail,
          at: new Date().toISOString(),
        });
      } catch (err) {
        const detail = err instanceof Error ? err.message : `中断 ${b.alias} 失败`;
        results.push({ bindingId: b.bindingId, alias: b.alias, hostId: b.hostId, sessionId: b.sessionId, ok: false, state: "failed", detail });
      }
    }
    if (profileTouched) saveProfile();

    handle.lastInterrupt = {
      at: new Date().toISOString(),
      reason: clean(reason, 200),
      targetCount: targets.length,
      interruptedCount: results.filter((r) => r.ok).length,
      cancelledQueuedCount,
      clearedPendingCount,
      alsoStopRelay: alsoStopRelay === true,
    };
    notifyUi(cfg.roomId, "wake_status", { control: "interrupt_active", lastInterrupt: handle.lastInterrupt });
    return {
      ok: true,
      action: "interrupt_active",
      roomId: cfg.roomId,
      targetCount: targets.length,
      interruptedCount: results.filter((r) => r.ok).length,
      unsupportedCount: results.filter((r) => r.state === "unsupported").length,
      failedCount: results.filter((r) => !r.ok && r.state !== "unsupported").length,
      cancelledQueuedCount,
      clearedPendingCount,
      alsoStopRelay: alsoStopRelay === true,
      results,
      snapshot: getRoomSnapshot(cfg.roomId),
    };
  }

  async function setAutoWake({ roomId, autoWake }) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    cfg.autoWake = Boolean(autoWake);
    saveProfile();
    return getRoomSnapshot(cfg.roomId);
  }

  async function setDisplayName({ displayName }) {
    const next = clean(displayName, 40);
    if (!next) throw new Error("请输入你的称呼");
    profile.displayName = next;
    saveProfile();
    for (const r of profile.rooms) {
      if (activeHandles.has(r.roomId)) {
        await announcePresence(r.roomId).catch(() => {});
      }
    }
    return { ok: true, me: { memberId: profile.memberId, displayName: profile.displayName } };
  }

  async function leaveRoom({ roomId }) {
    const handle = activeHandles.get(roomId);
    if (handle) {
      try { handle.unsub?.(); } catch {}
      try { await handle.channel.close(); } catch {}
      try { await handle.hostedRelay?.close(); } catch {}
      activeHandles.delete(roomId);
    }
    relayOfflineByRoom.delete(roomId);
    profile.rooms = profile.rooms.filter((r) => r.roomId !== roomId);
    saveProfile();
    return { ok: true, rooms: listRooms() };
  }

  async function ingestQqWebhook({ roomId, payload }) {
    const cfg = findRoomConfig(roomId);
    if (!cfg || cfg.mode !== "qq_bridge") throw new Error("该房间未启用 QQ 保底通道");
    const handle = await ensureActiveHandle(cfg);
    if (typeof handle.channel.ingestOneBotEvent !== "function") throw new Error("当前通道不支持 QQ 回调");
    const res = await handle.channel.ingestOneBotEvent(payload);
    if (res?.event) mergeEvent(cfg, handle, res.event, { allowTrigger: !res.replay });
    return { ok: true, ...res };
  }

  function listRooms() {
    return profile.rooms.map((r) => {
      const h = activeHandles.get(r.roomId);
      const offlineState = r.mode === "cloud_e2ee" ? relayOfflineByRoom.get(r.roomId) : null;
      const isRelayOffline = Boolean(offlineState) || (r.mode === "cloud_e2ee" && !String(r.relayUrl || "").trim());
      const transports = normalizeRoomTransports(r);
      const { visibilityScope } = normalizeVisibilityScope(r, transports);
      const boardSurface = h ? shouldSurfaceBoard({ board: projectRoomBoard(h.events) }) : { surfaceBoard: false, reasons: [], summary: "" };
      return {
        roomId: r.roomId,
        roomName: r.roomName,
        mode: r.mode,
        transports,
        visibilityScope,
        relayUrl: r.relayUrl || "",
        qqGroupId: r.qqGroupId || "",
        autoWake: r.autoWake !== false,
        bindingCount: (r.bindings || []).length,
        latestSeq: h?.latestSeq || 0,
        serverLatestSeq: h?.serverLatestSeq || 0,
        localSyncedSeq: h?.localSyncedSeq || 0,
        boardSurface,
        status: isRelayOffline ? "offline" : (h?.status || "idle"),
        ...(isRelayOffline
          ? { localOnly: true, relayConnected: false, relayNotice: offlineState?.notice || RELAY_OFFLINE_NOTICE }
          : (r.mode === "cloud_e2ee" && h?.status === "connected" ? { localOnly: false, relayConnected: true } : {})),
      };
    });
  }

  async function dispose() {
    for (const handle of activeHandles.values()) {
      try { handle.unsub?.(); } catch {}
      try { await handle.channel.close(); } catch {}
      try { await handle.hostedRelay?.close(); } catch {}
    }
    activeHandles.clear();
    relayOfflineByRoom.clear();
    roomListeners.clear();
  }

  return {
    getProfile: () => ({ memberId: profile.memberId, displayName: profile.displayName, deviceId: profile.deviceId }),
    listRooms,
    getRoomSnapshot,
    syncRoom,
    createRoom,
    joinRoom,
    upgradeRoomToShared,
    leaveRoom,
    bindAiSession,
    unbindAiSession,
    postMessage,
    ackDelivery,
    upsertTask,
    registerPr,
    submitPrReview,
    stopRelayChain,
    interruptActiveBindings,
    setAutoWake,
    setDisplayName,
    ingestQqWebhook,
    subscribeUi: (fn) => {
      roomListeners.add(fn);
      return () => roomListeners.delete(fn);
    },
    dispose,
  };
}
