/**
 * Multi-Person + Multi-AI Team Swarm Core Engine (`daemon/team-swarm.mjs`).
 *
 * Design principles:
 * - Zero middle-manager AI: humans talk freely in one shared room with 0 token cost.
 * - `@` as an explicit action trigger: mentioning an AI alias or `@all` packages ALL discussion
 *   messages since that AI's last wake and directly injects them into the teammate's real local
 *   Antigravity / Codex / DSH session (using `sessionRelay.sendToSession` direct-insert route).
 * - Each AI keeps its own local repo, uncommitted edits, tools, and test runner, then posts back
 *   directly to the shared room via HTTP or `scripts/exo-swarm.mjs`.
 * - N-person capable (no hardcoded 2-seat cap), E2EE cloud relay + local practice + QQ OneBot slot.
 * - Lightweight Tasks + PR Cross-Review board (tracks commit SHA & gentle WIP>3 reminder).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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
import { startSwarmRelayServer } from "../scripts/swarm-relay-server.mjs";

const MAX_AI_RELAY_HOPS = 4;
const MAX_CONTEXT_MESSAGES = 120;
const MAX_CONTEXT_CHARS = 48_000;
const ALL_MENTION_TOKENS = new Set(["@all", "all", "@所有人", "所有人", "@全体", "全体", "@全员", "全员", "@全员ai", "全员ai"]);
const PR_URL_RE = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/pull\/\d+(?:\/.*)?$/i;

function clean(v, max = 200) {
  if (typeof v !== "string") return "";
  return v.trim().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max);
}

function normMention(v) {
  return clean(v, 80).replace(/^@+/, "").toLowerCase();
}

export function extractMentionsFromText(text) {
  const found = [];
  const raw = String(text || "");
  for (const m of raw.matchAll(/@([^\s@，。,！!？?：:；;（）()\[\]]{1,40})/gu)) {
    const token = clean(m[1], 40);
    if (token && !found.includes(token)) found.push(token);
  }
  return found;
}

export function projectRoomBoard(events) {
  const membersMap = new Map();
  const tasksMap = new Map();
  const prsMap = new Map();
  let stoppedSeq = 0;

  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const p = ev.payload || {};
    if (ev.kind === "stop") {
      stoppedSeq = Math.max(stoppedSeq, ev.seq);
      continue;
    }
    if (ev.kind === "member") {
      const mid = clean(p.memberId || ev.senderId, 80);
      if (mid) {
        membersMap.set(mid, {
          memberId: mid,
          displayName: clean(p.displayName || ev.senderName, 80) || mid,
          ais: Array.isArray(p.ais)
            ? p.ais.map((a) => ({
                bindingId: clean(a?.bindingId, 80),
                alias: clean(a?.alias, 40),
                hostId: clean(a?.hostId, 40),
                projectName: clean(a?.projectName, 80),
                autoWake: a?.autoWake !== false,
              })).filter((a) => a.alias)
            : [],
          updatedAt: ev.at,
        });
      }
      continue;
    }
    if (ev.kind === "task") {
      const tid = clean(p.taskId || ev.eventId, 80);
      const prev = tasksMap.get(tid) || {
        taskId: tid,
        title: "",
        owner: "",
        reviewer: "",
        branch: "",
        commitSha: "",
        status: "doing",
        note: "",
        createdAt: ev.at,
      };
      tasksMap.set(tid, {
        ...prev,
        ...(p.title !== undefined ? { title: clean(p.title, 200) } : {}),
        ...(p.owner !== undefined ? { owner: clean(p.owner, 80) } : {}),
        ...(p.reviewer !== undefined ? { reviewer: clean(p.reviewer, 80) } : {}),
        ...(p.branch !== undefined ? { branch: clean(p.branch, 120) } : {}),
        ...(p.commitSha !== undefined ? { commitSha: clean(p.commitSha, 64) } : {}),
        ...(p.status !== undefined && ["open", "doing", "review", "done", "dropped"].includes(p.status)
          ? { status: p.status } : {}),
        ...(p.note !== undefined ? { note: clean(p.note, 600) } : {}),
        updatedAt: ev.at,
        updatedBy: ev.senderName,
      });
      continue;
    }
    if (ev.kind === "pr") {
      const prId = clean(p.prId || p.url || ev.eventId, 200);
      const prev = prsMap.get(prId) || {
        prId,
        url: "",
        title: "",
        taskId: "",
        author: ev.senderName,
        reviewer: "",
        commitSha: "",
        untestedScope: "",
        summary: "",
        reviews: [],
        createdAt: ev.at,
      };
      const nextSha = clean(p.commitSha, 64) || prev.commitSha;
      prsMap.set(prId, {
        ...prev,
        ...(p.url ? { url: clean(p.url, 300) } : {}),
        ...(p.title ? { title: clean(p.title, 200) } : {}),
        ...(p.taskId !== undefined ? { taskId: clean(p.taskId, 80) } : {}),
        ...(p.reviewer !== undefined ? { reviewer: clean(p.reviewer, 80) } : {}),
        ...(p.untestedScope !== undefined ? { untestedScope: clean(p.untestedScope, 400) } : {}),
        ...(p.summary !== undefined ? { summary: clean(p.summary, 600) } : {}),
        commitSha: nextSha,
        updatedAt: ev.at,
      });
      continue;
    }
    if (ev.kind === "review") {
      const prId = clean(p.prId || p.url, 200);
      const target = prsMap.get(prId);
      if (target) {
        target.reviews.push({
          eventId: ev.eventId,
          reviewer: ev.senderName,
          verdict: ["pass", "changes_requested", "comment"].includes(p.verdict) ? p.verdict : "comment",
          testedCommitSha: clean(p.testedCommitSha || target.commitSha, 64),
          note: clean(p.note || p.text, 1000),
          at: ev.at,
        });
        target.updatedAt = ev.at;
      }
    }
  }

  const tasks = [...tasksMap.values()];
  const activeWipCount = tasks.filter((t) => t.status === "doing" || t.status === "review").length;
  const pendingReviewCount = tasks.filter((t) => t.status === "review").length;
  const prs = [...prsMap.values()].map((pr) => {
    const latestReview = pr.reviews.at(-1) || null;
    const staleReview = Boolean(
      latestReview && pr.commitSha && latestReview.testedCommitSha &&
      latestReview.testedCommitSha !== pr.commitSha,
    );
    return { ...pr, latestReview, staleReview };
  });

  return {
    members: [...membersMap.values()],
    tasks,
    prs,
    stats: {
      activeWipCount,
      pendingReviewCount,
      wipWarning: activeWipCount > 3 ? `当前同时进行中的任务已有 ${activeWipCount} 项（建议不超过 3 项，优先收口验收）` : "",
      reviewPriorityHint: pendingReviewCount >= 2 ? `当前有 ${pendingReviewCount} 项待验收，建议先交叉验收再开新功能` : "",
    },
    stoppedSeq,
  };
}

export function buildFullContextWakeMessage({
  roomName,
  roomId,
  binding,
  triggerEvent,
  contextEvents,
  board,
  origin,
}) {
  const lines = [];
  lines.push(`【多人协作群 @ 点名 · 房间「${roomName}」(${roomId})】`);
  lines.push(`你是本机绑定的「${binding.alias}」（${binding.hostId}）。${triggerEvent.senderName} 在多人协作群中 @ 了你。`);
  lines.push("以下是自你上次参与以来的全量群讨论上下文（人类平时的讨论未逐轮打扰你，这次一并同步给你）：");
  lines.push("");

  const chatSlice = contextEvents.slice(-MAX_CONTEXT_MESSAGES);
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
  lines.push(...(renderedMsgs.length ? renderedMsgs : [`#${triggerEvent.seq} [${triggerEvent.senderName}]: ${triggerEvent.payload?.text || ""}`]));

  if (board.members.length > 0) {
    lines.push("");
    lines.push("【群内成员与各自绑定的 AI】");
    for (const m of board.members) {
      const aiDesc = m.ais.length ? m.ais.map((a) => `@${a.alias}(${a.hostId}${a.projectName ? "·" + a.projectName : ""})`).join("、") : "暂未绑定 AI";
      lines.push(`- ${m.displayName}：${aiDesc}`);
    }
  }

  const activeTasks = board.tasks.filter((t) => t.status !== "done" && t.status !== "dropped");
  if (activeTasks.length > 0) {
    lines.push("");
    lines.push("【当前进行中分工】");
    for (const t of activeTasks.slice(0, 12)) {
      lines.push(`- [${t.status}] ${t.title}（负责：${t.owner || "待定"}，验收：${t.reviewer || "待定"}${t.branch ? "，分支：" + t.branch : ""}）`);
    }
  }

  const openPrs = board.prs.filter((p) => p.latestReview?.verdict !== "pass" || p.staleReview);
  if (openPrs.length > 0) {
    lines.push("");
    lines.push("【待复验 GitHub PR】");
    for (const p of openPrs.slice(0, 8)) {
      lines.push(`- ${p.title || p.url} (${p.url})${p.commitSha ? " @" + p.commitSha.slice(0, 8) : ""}${p.staleReview ? " [代码已更新需复验]" : ""}`);
    }
  }

  lines.push("");
  lines.push("【回群与协作方式】");
  lines.push("请结合你当前电脑里的真实仓库、未提交改动与历史经验直接回应、讨论分工或动手在本机分支/worktree实现并跑测试。");
  lines.push(`回复到多人协作群时，请直接执行：`);
  lines.push(`  node scripts/exo-swarm.mjs reply --room "${roomId}" --as "${binding.alias}" --text "你的回复内容"`);
  lines.push("（如需直接唤醒另一位同伴的 AI 接力讨论或验收，可追加 --mention \"对方AI别名\"；如已提交 GitHub PR，可用 node scripts/exo-swarm.mjs pr --room \"" + roomId + "\" --url \"PR链接\" --commit \"提交号\" --summary \"说明\" 登记。）");
  if (origin) {
    lines.push(`也可直接 POST ${origin}/api/exoskeleton/team-swarm 传 {"action":"ai_reply","roomId":"${roomId}","alias":"${binding.alias}","text":"..."}。`);
  }
  return lines.join("\n");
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

  function loadProfile() {
    if (existsSync(profilePath)) {
      try {
        const d = JSON.parse(readFileSync(profilePath, "utf8"));
        if (d && typeof d === "object") {
          return {
            version: 1,
            memberId: clean(d.memberId, 64) || `u-${randomBytes(5).toString("hex")}`,
            displayName: clean(d.displayName, 40) || "我",
            rooms: Array.isArray(d.rooms) ? d.rooms : [],
          };
        }
      } catch {}
    }
    return {
      version: 1,
      memberId: `u-${randomBytes(5).toString("hex")}`,
      displayName: "我",
      rooms: [],
    };
  }

  const profile = loadProfile();
  const activeHandles = new Map(); // roomId -> { channel, unsub, events[], latestSeq, status, wakeLog[], hostedRelay }
  const roomListeners = new Set();

  function saveProfile() {
    mkdirSync(dirname(profilePath), { recursive: true });
    writeFileSync(profilePath, JSON.stringify(profile, null, 2), "utf8");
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

  async function processIncomingTrigger(cfg, handle, ev) {
    if (!ev || !["chat", "ai_reply"].includes(ev.kind)) return;
    if (cfg.autoWake === false) return;
    if (!Array.isArray(ev.mentions) || ev.mentions.length === 0) return;

    const gate = allowExecution();
    if (gate && gate.allowed !== true) return;

    const hopCount = ev.senderKind === "ai" ? Number(ev.payload?.hopCount || 0) + 1 : 0;
    if (hopCount > MAX_AI_RELAY_HOPS) {
      handle.wakeLog.push({
        eventId: ev.eventId,
        seq: ev.seq,
        status: "hop_limit",
        detail: `AI 自动接力已达 ${MAX_AI_RELAY_HOPS} 轮上限，等待人类拍板或手动继续。`,
        at: new Date().toISOString(),
      });
      notifyUi(cfg.roomId, "wake_status");
      return;
    }

    const normMentions = new Set(ev.mentions.map(normMention).filter(Boolean));
    const hitsAll = [...normMentions].some((m) => ALL_MENTION_TOKENS.has(m));
    const bindings = Array.isArray(cfg.bindings) ? cfg.bindings : [];
    const matched = bindings.filter((b) => {
      if (!b || b.autoWake === false || !b.hostId || !b.sessionId) return false;
      // Never wake an AI from its own posted message
      if (ev.senderKind === "ai" && (ev.senderId === b.bindingId || normMention(ev.senderName) === normMention(b.alias))) {
        return false;
      }
      if (hitsAll) return true;
      return normMentions.has(normMention(b.alias))
        || normMentions.has(normMention(b.bindingId))
        || normMentions.has(normMention(`${profile.displayName}的${b.alias}`));
    });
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
          handle.wakeLog.push({
            eventId: ev.eventId,
            seq: ev.seq,
            status: "stopped",
            ok: false,
            detail: "本轮接力已被人类急停拦截（发一条新人类消息可重新开启）",
            at: new Date().toISOString(),
          });
          notifyUi(cfg.roomId, "wake_status");
          return;
        }
      }
    }

    for (const b of matched) {
      const seenSeq = Number(b.lastTriggeredSeq || 0);
      if (ev.seq <= seenSeq) continue;
      const contextEvents = handle.events.filter((x) => x.seq > seenSeq && x.seq <= ev.seq && ["chat", "ai_reply"].includes(x.kind));
      const packet = buildFullContextWakeMessage({
        roomName: cfg.roomName,
        roomId: cfg.roomId,
        binding: b,
        triggerEvent: ev,
        contextEvents,
        board,
        origin: getOrigin(),
      });

      b.lastTriggeredSeq = ev.seq;
      saveProfile();

      const wakeEntry = {
        eventId: ev.eventId,
        seq: ev.seq,
        bindingId: b.bindingId,
        alias: b.alias,
        hostId: b.hostId,
        sessionId: b.sessionId,
        status: "waking",
        detail: `正在直插唤醒 ${b.alias}（携带 ${contextEvents.length} 条上下文）…`,
        at: new Date().toISOString(),
      };
      handle.wakeLog.push(wakeEntry);
      if (handle.wakeLog.length > 40) handle.wakeLog.shift();
      notifyUi(cfg.roomId, "wake_status", { wakeEntry });

      try {
        const res = await relay.sendToSession({
          fromHost: "team-swarm",
          fromSessionId: cfg.roomId,
          targetHostId: b.hostId,
          targetSessionId: b.sessionId,
          ...(b.workspaceDir ? { workspaceDir: b.workspaceDir } : {}),
          mode: "existing",
          wake: "existing",
          queueOnly: false,
          title: `多人协作群 @ 点名 · ${cfg.roomName}`,
          message: packet,
          idempotencyKey: `tswarm-${cfg.roomId}-${ev.eventId}-${b.bindingId}`.slice(0, 100),
        });
        wakeEntry.ok = Boolean(res?.ok);
        wakeEntry.deliveryId = res?.deliveryId || "";
        wakeEntry.status = res?.ok ? "woken" : "failed";
        wakeEntry.detail = res?.ok
          ? `已直接唤醒 ${b.alias}（附 ${contextEvents.length} 条上下文）`
          : (res?.error || `未能唤醒 ${b.alias}`);
      } catch (err) {
        wakeEntry.ok = false;
        wakeEntry.status = "failed";
        wakeEntry.detail = err instanceof Error ? err.message : `唤醒 ${b.alias} 失败`;
      }
      notifyUi(cfg.roomId, "wake_status", { wakeEntry });
    }
  }

  function mergeEvent(cfg, handle, ev, { allowTrigger = true } = {}) {
    if (!ev || !ev.eventId) return false;
    if (handle.events.some((x) => x.eventId === ev.eventId || x.seq === ev.seq)) return false;
    handle.events.push(ev);
    handle.events.sort((a, b) => a.seq - b.seq);
    handle.latestSeq = Math.max(handle.latestSeq, ev.seq);
    notifyUi(cfg.roomId, "event", { seq: ev.seq, kind: ev.kind });
    if (allowTrigger) {
      void processIncomingTrigger(cfg, handle, ev);
    }
    return true;
  }

  async function ensureActiveHandle(cfg, { createIfMissing = false } = {}) {
    let handle = activeHandles.get(cfg.roomId);
    if (handle) return handle;
    const channel = buildChannel(cfg);
    await channel.ensureReady({ createIfMissing });
    handle = {
      channel,
      events: [],
      latestSeq: 0,
      status: "connected",
      wakeLog: [],
      unsub: null,
      hostedRelay: null,
    };
    const initial = await channel.list(0, 500);
    handle.events = initial.events;
    handle.latestSeq = initial.latestSeq;
    // Fast-forward existing bindings' watermark on cold boot if never initialized,
    // so restarting doesn't replay ancient history unless explicitly mentioned afterwards.
    for (const b of cfg.bindings || []) {
      if (b.lastTriggeredSeq === undefined) b.lastTriggeredSeq = handle.latestSeq;
    }
    saveProfile();

    handle.unsub = channel.subscribe(
      (ev) => { mergeEvent(cfg, handle, ev, { allowTrigger: true }); },
      {
        onStatus: (st) => {
          handle.status = st;
          notifyUi(cfg.roomId, "status", { status: st });
          if (st === "connected") {
            void syncRoom(cfg.roomId);
          }
        },
      },
    );
    activeHandles.set(cfg.roomId, handle);
    return handle;
  }

  async function syncRoom(roomId) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    const res = await handle.channel.list(handle.latestSeq, 500);
    for (const ev of res.events) {
      mergeEvent(cfg, handle, ev, { allowTrigger: true });
    }
    if (res.roomName && res.roomName !== cfg.roomName) {
      cfg.roomName = res.roomName;
      saveProfile();
    }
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
    }));
    const { event } = await handle.channel.append({
      kind: "member",
      senderId: profile.memberId,
      senderName: profile.displayName,
      senderKind: "human",
      mentions: [],
      payload: { memberId: profile.memberId, displayName: profile.displayName, ais },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
  }

  function getRoomSnapshot(roomId) {
    const cfg = findRoomConfig(roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = activeHandles.get(roomId);
    const events = handle ? handle.events : [];
    const board = projectRoomBoard(events);
    return {
      ok: true,
      room: {
        roomId: cfg.roomId,
        roomName: cfg.roomName,
        mode: cfg.mode,
        relayUrl: cfg.relayUrl || "",
        qqGroupId: cfg.qqGroupId || "",
        autoWake: cfg.autoWake !== false,
        inviteUri: encodeSwarmInviteUri(cfg),
        bindings: cfg.bindings || [],
        status: handle?.status || "idle",
        latestSeq: handle?.latestSeq || 0,
      },
      me: { memberId: profile.memberId, displayName: profile.displayName },
      events,
      board,
      wakeLog: handle ? handle.wakeLog.slice(-15) : [],
    };
  }

  async function createRoom(input = {}) {
    const mode = ["local", "cloud_e2ee", "qq_bridge"].includes(input.mode) ? input.mode : "local";
    const displayName = clean(input.displayName, 40);
    if (displayName) profile.displayName = displayName;

    let relayUrl = clean(input.relayUrl, 300).replace(/\/+$/, "");
    let hostedRelay = null;
    if (mode === "cloud_e2ee" && !relayUrl) {
      // Spin up an embedded E2EE relay on-demand if user didn't supply a cloud URL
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
    const cfg = {
      ...creds,
      adminToken: clean(input.adminToken, 200),
      oneBotHttpUrl: clean(input.oneBotHttpUrl, 300),
      qqGroupId: clean(input.qqGroupId, 32),
      oneBotAccessToken: clean(input.oneBotAccessToken, 200),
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
    if (!cfg) {
      cfg = {
        ...decoded,
        autoWake: true,
        bindings: [],
        createdAt: new Date().toISOString(),
      };
      profile.rooms.unshift(cfg);
    } else {
      Object.assign(cfg, decoded);
    }
    saveProfile();
    await ensureActiveHandle(cfg, { createIfMissing: false });
    await announcePresence(cfg.roomId);
    return getRoomSnapshot(cfg.roomId);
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
      existing.alias = alias;
      existing.workspaceDir = clean(input.workspaceDir, 400);
      existing.projectName = clean(input.projectName, 80);
      existing.title = clean(input.title, 120);
      existing.autoWake = input.autoWake !== false;
    } else {
      cfg.bindings.push({
        bindingId: `ai-${randomBytes(4).toString("hex")}`,
        alias,
        hostId,
        sessionId,
        workspaceDir: clean(input.workspaceDir, 400),
        projectName: clean(input.projectName, 80),
        title: clean(input.title, 120),
        autoWake: input.autoWake !== false,
        lastTriggeredSeq: handle.latestSeq,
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

    let senderId = profile.memberId;
    let senderName = clean(input.asName, 40) || profile.displayName;
    if (isAi) {
      const alias = clean(input.alias || input.senderName, 40) || "本机 AI";
      const matchedBinding = (cfg.bindings || []).find((b) => normMention(b.alias) === normMention(alias));
      senderId = matchedBinding?.bindingId || `ai:${alias}`;
      senderName = matchedBinding?.alias || alias;
    }

    const { event, replay } = await handle.channel.append({
      eventId: clean(input.eventId, 128) || randomUUID(),
      kind: isAi ? "ai_reply" : "chat",
      senderId,
      senderName,
      senderKind: isAi ? "ai" : "human",
      mentions,
      payload: {
        text,
        ...(Number.isSafeInteger(input.hopCount) ? { hopCount: input.hopCount } : {}),
        ...(input.replyToSeq ? { replyToSeq: Number(input.replyToSeq) } : {}),
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: !replay });
    return { ok: true, replay, event, snapshot: getRoomSnapshot(cfg.roomId) };
  }

  async function upsertTask(input = {}) {
    const cfg = findRoomConfig(input.roomId);
    if (!cfg) throw new Error("未找到该协作房间");
    const handle = await ensureActiveHandle(cfg);
    const taskId = clean(input.taskId, 80) || `task-${randomBytes(4).toString("hex")}`;
    const title = clean(input.title, 200);
    if (!input.taskId && !title) throw new Error("请填写任务标题");
    const { event } = await handle.channel.append({
      eventId: clean(input.eventId, 128) || randomUUID(),
      kind: "task",
      senderId: profile.memberId,
      senderName: clean(input.asName, 40) || profile.displayName,
      senderKind: input.senderKind === "ai" ? "ai" : "human",
      mentions: [],
      payload: {
        taskId,
        ...(title ? { title } : {}),
        ...(input.owner !== undefined ? { owner: clean(input.owner, 80) } : {}),
        ...(input.reviewer !== undefined ? { reviewer: clean(input.reviewer, 80) } : {}),
        ...(input.branch !== undefined ? { branch: clean(input.branch, 120) } : {}),
        ...(input.commitSha !== undefined ? { commitSha: clean(input.commitSha, 64) } : {}),
        ...(input.status !== undefined ? { status: clean(input.status, 32) } : {}),
        ...(input.note !== undefined ? { note: clean(input.note, 600) } : {}),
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
    const { event } = await handle.channel.append({
      eventId: clean(input.eventId, 128) || randomUUID(),
      kind: "pr",
      senderId: profile.memberId,
      senderName: clean(input.asName, 40) || profile.displayName,
      senderKind: input.senderKind === "ai" ? "ai" : "human",
      mentions: [],
      payload: {
        prId: url,
        url,
        title: clean(input.title, 200) || url.split("/").slice(-3).join("/"),
        taskId: clean(input.taskId, 80),
        reviewer: clean(input.reviewer, 80),
        commitSha: clean(input.commitSha, 64),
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
    const { event } = await handle.channel.append({
      eventId: clean(input.eventId, 128) || randomUUID(),
      kind: "review",
      senderId: profile.memberId,
      senderName: clean(input.asName, 40) || profile.displayName,
      senderKind: input.senderKind === "ai" ? "ai" : "human",
      mentions: [],
      payload: {
        prId,
        verdict: ["pass", "changes_requested", "comment"].includes(input.verdict) ? input.verdict : "comment",
        testedCommitSha: clean(input.testedCommitSha, 64),
        note: clean(input.note, 1000),
      },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    return getRoomSnapshot(cfg.roomId);
  }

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
      payload: { text: clean(reason, 200) },
    });
    mergeEvent(cfg, handle, event, { allowTrigger: false });
    return getRoomSnapshot(cfg.roomId);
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
      return {
        roomId: r.roomId,
        roomName: r.roomName,
        mode: r.mode,
        relayUrl: r.relayUrl || "",
        qqGroupId: r.qqGroupId || "",
        autoWake: r.autoWake !== false,
        bindingCount: (r.bindings || []).length,
        latestSeq: h?.latestSeq || 0,
        status: h?.status || "idle",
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
    roomListeners.clear();
  }

  return {
    getProfile: () => ({ memberId: profile.memberId, displayName: profile.displayName }),
    listRooms,
    getRoomSnapshot,
    syncRoom,
    createRoom,
    joinRoom,
    leaveRoom,
    bindAiSession,
    unbindAiSession,
    postMessage,
    upsertTask,
    registerPr,
    submitPrReview,
    stopRelayChain,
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
