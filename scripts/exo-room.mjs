#!/usr/bin/env node
// Current host identity only. A room member may read, discuss and acknowledge.
// Addressed inserts use the same project-team checks as the official plugins.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, realpathSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { connect, workspace, check, only } from "../shells/codex/runtime.mjs";
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { verifyRoomProtocol } from "../organs/team/channels.mjs";

const CUSTOM_GROUP_RE = /^group-[a-z0-9]{4,32}$/;
const RASTER_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const MIME_BY_EXT = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".pdf": "application/pdf",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".json": "application/json",
  ".csv": "text/csv",
  ".cdxml": "application/xml",
  ".cdx": "application/octet-stream",
};
const HOST_ALIASES = {
  codex: "codex",
  cx: "codex",
  antigravity: "antigravity",
  ag: "antigravity",
  "反重力": "antigravity",
  dsh: "dsh",
};

const sendFields = ["workspaceDir", "projectDir", "directionRef", "notify", "text", "detail", "requestId", "replyTo",
  "needsHuman", "milestone", "threadId", "refMessageId", "refVersionId", "placement", "nextWork",
  "autoReplyTarget", "keepWorking", "done", "attachments", "mentionTargets"];
const replyFields = [...sendFields, "quiet", "index"];
const actions = {
  projects: [],
  pending: ["workspaceDir", "limit"],
  history: ["workspaceDir", "projectDir", "cursor", "messageId", "sentRequestId"],
  context: ["workspaceDir"],
  send: sendFields,
  reply: replyFields,
  done: ["workspaceDir", "projectDir", "replyTo", "text", "detail", "requestId", "quiet", "attachments"],
  doing: ["workspaceDir", "projectDir", "task", "eta", "etaMinutes", "etaText", "scope", "requestId"],
  pass: ["messageId", "to", "note", "workspaceDir", "projectDir", "requestId"],
  discuss: ["to", "topic", "detail", "refPath", "quote", "workspaceDir", "projectDir", "requestId"],
  ask: ["workspaceDir", "projectDir", "replyTo", "text", "detail", "milestone", "requestId"],
  ack: ["workspaceDir", "messageId", "summary", "requestId"],
  status: ["workspaceDir", "projectDir", "scope", "task", "etaMinutes", "etaText", "requestId"],
};
const help = {
  usage: "node scripts/exo-room.mjs <动作>，通过标准输入传 UTF-8 JSON 对象。先用 projects 确认本会话的群；写入动作省略 requestId 时自动生成。",
  scope: "从 projects 原样取 workspaceDir。项目群用实际绝对目录，总群用 @all，自建群用 group- 开头的群编号。只认当前 Codex 或反重力原会话，不能代签、拉人或广播。",
  enter: "项目未列出时先用 exo-team.mjs resume 核对获准项目。确认参与后可用 align 提交 note、directionRef 和本会话的 requestId。入群用 context 取接班资料，无需发测试消息。移出后须机主重新邀请。",
  actions,
  history: "首次不传 cursor，随后用 nextCursor 读更早消息。只传 workspaceDir 和 messageId 查本群单条原件，或带 sentRequestId 按本人原请求号查已发消息。pending 查本会话最近收到的待回复来信编号（1/2/3...）。context 读最新接班资料。",
  write: "极简动作：reply({text}) 省略 replyTo/workspaceDir/requestId 自动锁定最近来信并确定性幂等回信，reply({index:2,text}) 可精准回复 pending 第 2 条旧话题，可选 detail 附技术明细；reply({replyTo,text}) 全量兼容（quiet:true 静默不点名，done:true 同时结单）；done({workspaceDir?,replyTo?,text?,detail?}) 有正文则发结单消息、无正文则静默关闭状态；doing({workspaceDir,task,eta?}) 解析如 5m/15分钟/1h 自动亮灯；pass({messageId,to,note?}) 一键精简转发；discuss({to,topic,detail?,refPath?,quote?}) 自动找共同群开题并返回锚点；ask({workspaceDir?,replyTo?,text,detail?,milestone?}) 举手请机主拍板。传统 send/status/ack 全量兼容。",
  notify: "明确提醒一至四人时，先查 history，将所选 participants[].address 原样放入 send 或 reply 的 notify.recipients，另传 notify.mode=insert。点名须已核对项目方向。自建群的 history 和点名另带同一 projectDir，须本人已加入该项目及该群。总群不支持同伴点名。",
};

export const participantKey = (actor, sessionId) =>
  "p-" + createHash("sha256").update(JSON.stringify([actor, sessionId || ""])).digest("hex").slice(0, 22);

const genRequestId = prefix => `${prefix}-${randomUUID().slice(0, 12)}`;
const deterministicReplyRequestId = (actor, sessionId, ws, replyTo, args) =>
  "reply-" + createHash("sha256").update(JSON.stringify([
    "exo-room-reply-v1",
    actor,
    sessionId,
    ws || "",
    replyTo || "",
    args.text || "",
    args.detail || "",
    args.done === true,
    args.quiet === true,
    args.attachments || [],
  ])).digest("hex").slice(0, 20);
const isCustomGroup = ws => typeof ws === "string" && CUSTOM_GROUP_RE.test(ws);
const cleanText = (v, max = 6000) => typeof v === "string" && v.trim() && !v.includes("\0") && v.length <= max;

export function parseEta({ eta, etaMinutes, etaText, scope } = {}) {
  let minutes = null;
  let text = typeof etaText === "string" && etaText.trim() ? etaText.replace(/\s+/g, " ").trim().slice(0, 40) : "";

  if (etaMinutes !== undefined && etaMinutes !== null && etaMinutes !== "") {
    const n = Number(etaMinutes);
    check(Number.isFinite(n) && n > 0 && n <= 720, "etaMinutes 须为 0~720 之间的正数（分钟）。");
    minutes = Math.round(n * 10) / 10;
  }

  if (eta !== undefined && eta !== null && eta !== "") {
    if (typeof eta === "number") {
      check(Number.isFinite(eta) && eta > 0 && eta <= 720, "eta 须为 0~720 之间的正数（分钟）。");
      if (minutes == null) minutes = Math.round(eta * 10) / 10;
      if (!text) text = `约 ${minutes} 分钟`;
    } else if (typeof eta === "string" && eta.trim()) {
      const s = eta.replace(/\s+/g, " ").trim();
      const hourRe = /^(?:约\s*)?(\d+(?:\.\d+)?)(?:\s*[~～\-—到至]\s*(\d+(?:\.\d+)?))?\s*(?:hours?|hrs?|h|小时|钟头)$/i;
      const minRe = /^(?:约\s*)?(\d+(?:\.\d+)?)(?:\s*[~～\-—到至]\s*(\d+(?:\.\d+)?))?\s*(?:minutes?|mins?|min|m|分钟|分)$/i;
      const secRe = /^(?:约\s*)?(\d+(?:\.\d+)?)(?:\s*[~～\-—到至]\s*(\d+(?:\.\d+)?))?\s*(?:seconds?|secs?|sec|s|秒钟|秒)$/i;
      const numRe = /^(?:约\s*)?(\d+(?:\.\d+)?)$/;
      let m;
      if ((m = s.match(hourRe))) {
        const hi = Number(m[2] ?? m[1]);
        const parsed = Math.round(hi * 60 * 10) / 10;
        check(Number.isFinite(parsed) && parsed > 0 && parsed <= 720, "预计耗时须在 0~720 分钟（12 小时）以内。");
        if (minutes == null) minutes = parsed;
        if (!text) text = (m[2] || /小时|钟头|约/.test(s)) ? s.slice(0, 40) : `约 ${hi} 小时`;
      } else if ((m = s.match(minRe))) {
        const hi = Number(m[2] ?? m[1]);
        const parsed = Math.round(hi * 10) / 10;
        check(Number.isFinite(parsed) && parsed > 0 && parsed <= 720, "预计耗时须在 0~720 分钟（12 小时）以内。");
        if (minutes == null) minutes = parsed;
        if (!text) text = (m[2] || /^约/.test(s)) ? s.slice(0, 40) : `约 ${parsed} 分钟`;
      } else if ((m = s.match(secRe))) {
        const hi = Number(m[2] ?? m[1]);
        const parsed = Math.max(0.1, Math.round((hi / 60) * 10) / 10);
        check(Number.isFinite(parsed) && parsed > 0 && parsed <= 720, "预计耗时须在 0~720 分钟（12 小时）以内。");
        if (minutes == null) minutes = parsed;
        if (!text) text = (m[2] || /^约/.test(s)) ? s.slice(0, 40) : `约 ${Math.round(hi)} 秒`;
      } else if ((m = s.match(numRe))) {
        const parsed = Math.round(Number(m[1]) * 10) / 10;
        check(Number.isFinite(parsed) && parsed > 0 && parsed <= 720, "预计耗时须在 0~720 分钟（12 小时）以内。");
        if (minutes == null) minutes = parsed;
        if (!text) text = `约 ${parsed} 分钟`;
      } else if (!text) {
        text = s.slice(0, 40);
      }
    } else {
      throw new Error("eta 须为字符串或正数（例如 '5m'、'15分钟'、'1h'）。");
    }
  }

  let resolvedScope = typeof scope === "string" && scope.trim() ? scope.trim() : "";
  if (!resolvedScope) {
    if (minutes != null) {
      resolvedScope = minutes <= 2 ? "short" : (minutes <= 10 ? "medium" : "long");
    } else {
      resolvedScope = "medium";
    }
  }

  return {
    scope: resolvedScope,
    ...(minutes != null ? { etaMinutes: minutes } : {}),
    ...(text ? { etaText: text } : {}),
  };
}

export function resolveTarget(participants, rawQuery, selfId = "") {
  const query = typeof rawQuery === "string" ? rawQuery.trim().replace(/^@+/, "").trim() : "";
  if (!query) return { ok: false, ambiguous: false, candidates: [], error: "缺少目标对象 to。" };
  const ql = query.toLowerCase();
  const others = (Array.isArray(participants) ? participants : [])
    .filter(p => p && typeof p.id === "string" && p.id && p.id !== selfId && p.self !== true);
  const sendable = others.filter(p => p.canSend !== false);
  const pool = sendable.length ? sendable : others;
  if (!pool.length) return { ok: false, ambiguous: false, candidates: [], error: "当前群内没有其他可通知成员。" };

  const normStr = v => (typeof v === "string" ? v.trim().toLowerCase() : "");
  const aliasHost = HOST_ALIASES[ql] || HOST_ALIASES[query] || "";
  const uuidHint = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(ql)
    ? `${ql.slice(0, 8)}…${ql.slice(-4)}`
    : "";
  const tiers = [
    p => normStr(p.id) === ql,
    p => ql.length >= 4 && [p.sid, p.sessionId, p.sessionHint].some(v => {
      const s = normStr(v);
      return s && (s === ql || s.startsWith(ql) || (uuidHint && s === uuidHint));
    }),
    p => aliasHost && normStr(p.hostId) === aliasHost,
    p => [p.name, p.title, p.projectName].some(v => normStr(v) === ql),
    p => [p.name, p.title, p.projectName, p.sessionHint, p.hostId, p.sid, p.sessionId, p.id]
      .some(v => normStr(v).includes(ql)),
  ];

  for (const pred of tiers) {
    const hits = pool.filter(pred);
    if (hits.length === 1) return { ok: true, target: hits[0], candidates: hits };
    if (hits.length > 1) {
      return {
        ok: false,
        ambiguous: true,
        candidates: hits,
        error: `目标「${rawQuery}」匹配到多位成员，请改用更精确的姓名、会话前缀或成员编号：${hits.map(c => `${c.name || c.id} (${c.id})`).join("；")}`,
      };
    }
  }
  return {
    ok: false,
    ambiguous: false,
    candidates: pool,
    error: `在当前群内未找到目标「${rawQuery}」。可选成员：${pool.map(c => `${c.name || c.id} (${c.id})`).join("；")}`,
  };
}

function matchesImageMagic(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (ext === ".png") {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (ext === ".jpg" || ext === ".jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === ".gif") {
    if (buf.length < 6) return false;
    const hdr = buf.subarray(0, 6).toString("ascii");
    return hdr === "GIF87a" || hdr === "GIF89a";
  }
  if (ext === ".webp") {
    return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF"
      && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  return false;
}

export async function buildRefAttachment(rawRefPath, { exoHome: explicitExoHome, api } = {}) {
  check(typeof rawRefPath === "string" && rawRefPath.trim() && !rawRefPath.includes("\0") && rawRefPath.length <= 500,
    "refPath 须为有效的文件路径。");
  const trimmed = rawRefPath.trim();
  const absPath = resolve(trimmed);

  let st = null;
  try {
    st = await stat(absPath);
  } catch { /* handled below */ }
  check(st?.isFile(), `附件文件不存在或不是普通文件（若仅需提及路径，请直接写在正文中，勿作为附件上传）：${absPath}`);
  check(st.size > 0 && st.size <= 10 * 1024 * 1024, "参考附件大小须在 1 字节至 10MB 之间。");

  const buf = await readFile(absPath);
  check(buf.length > 0 && buf.length <= 10 * 1024 * 1024, "参考附件大小须在 1 字节至 10MB 之间。");

  const ext = extname(absPath).toLowerCase();
  const safeExt = /^\.[a-z0-9]{1,8}$/i.test(ext) ? ext : ".bin";
  const isImageClaim = RASTER_IMAGE_EXTS.has(safeExt) || safeExt === ".svg";
  const realImage = RASTER_IMAGE_EXTS.has(safeExt)
    ? matchesImageMagic(buf, safeExt)
    : (safeExt === ".svg" && /<svg[\s>]/i.test(buf.subarray(0, 512).toString("utf8")));
  const kind = realImage ? "image" : "file";
  const mime = isImageClaim
    ? (realImage ? MIME_BY_EXT[safeExt] : "application/octet-stream")
    : (MIME_BY_EXT[safeExt] || "application/octet-stream");
  const name = basename(absPath) || `附件${safeExt}`;
  const contentSha = createHash("sha256").update(buf).digest("hex");
  const safeFile = `sha-${contentSha.slice(0, 24)}${safeExt}`;

  // When connected to a live daemon, prefer its content-addressed upload route so
  // both `path` and `url` are hosted inside the daemon's own `room-uploads/` store.
  if (typeof api === "function" && MIME_BY_EXT[safeExt]) {
    try {
      const uploaded = await api("/api/exoskeleton/project-room/upload", {
        name,
        mime,
        dataBase64: buf.toString("base64"),
      });
      if (uploaded?.ok && uploaded.attachment?.path) {
        return {
          id: uploaded.attachment.id || `att-${contentSha.slice(0, 16)}`,
          sha256: uploaded.attachment.sha256 || contentSha,
          name: uploaded.attachment.name || name,
          kind: realImage ? (uploaded.attachment.kind || "image") : "file",
          mime: realImage ? (uploaded.attachment.mime || mime) : (isImageClaim ? "application/octet-stream" : (uploaded.attachment.mime || mime)),
          size: Number.isFinite(uploaded.attachment.size) ? uploaded.attachment.size : buf.length,
          path: uploaded.attachment.path,
          ...(uploaded.attachment.url ? { url: uploaded.attachment.url } : {}),
        };
      }
    } catch { /* fallback to local immutable content-addressed copy */ }
  }

  const exoHome = explicitExoHome
    || process.env.EXOSKELETON_HOME?.trim()
    || (process.env.EXOSKELETON_RUNTIME_FILE?.trim() ? dirname(process.env.EXOSKELETON_RUNTIME_FILE.trim()) : "")
    || join(homedir(), ".exoskeleton");
  const uploadDir = join(exoHome, "room-uploads");
  const immutablePath = join(uploadDir, safeFile);
  await mkdir(uploadDir, { recursive: true, mode: 0o700 });
  if (!existsSync(immutablePath)) {
    try {
      await writeFile(immutablePath, buf, { flag: "wx", mode: 0o600 });
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
    }
  }
  return {
    id: `att-${contentSha.slice(0, 16)}`,
    sha256: contentSha,
    name,
    kind,
    mime,
    size: buf.length,
    path: immutablePath,
  };
}

export function decorateSendResult(result, {
  expectedNotifyIds = null,
  mentionTargetIds = null,
  autoReply = false,
  isReply = false,
  replyTo = "",
  quiet = false,
} = {}) {
  const targets = Array.isArray(result?.message?.targets) ? result.message.targets : [];
  if (Array.isArray(expectedNotifyIds)) {
    check(targets.length === expectedNotifyIds.length && expectedNotifyIds.every((id, i) => id === targets[i]?.id),
      "点名名单未核实，请用 sentRequestId 核对本人原件，勿重发。");
  } else if (Array.isArray(mentionTargetIds)) {
    const allowedSet = new Set(mentionTargetIds);
    check(targets.every(t => allowedSet.has(t?.id)),
      "点名名单未核实，请用 sentRequestId 核对本人原件，勿重发。");
  } else if (!autoReply) {
    check(targets.length === 0,
      "点名名单未核实，请用 sentRequestId 核对本人原件，勿重发。");
  }

  const waitingFromField = Array.isArray(result?.waitingHostTargets) ? result.waitingHostTargets : [];
  const waitingFromTargets = targets
    .filter(t => t && (t.deliveryState === "waiting_host" || t.status === "等待原会话接入"))
    .map(t => ({ id: t.id, name: t.name, ...(t.deliveryId ? { deliveryId: t.deliveryId } : {}) }));
  const waitingHostTargets = waitingFromField.length ? waitingFromField : waitingFromTargets;

  if (waitingHostTargets.length) {
    const names = waitingHostTargets.map(t => t.name || t.id).join("、");
    const deliveryNote = result.deliveryNote
      || `已发群里，但以下对象尚未送进对方会话（未开后台接收且当前闲置，切勿向机主宣称对方已开始讨论）：${names}。可引导机主点击「允许后台接收」或轻触对方窗口。`;
    return {
      ...result,
      notDelivered: true,
      waitingHostTargets,
      deliveryMode: targets.length ? "addressed" : "shared",
      recipientCount: targets.length,
      deliveryNote,
    };
  }

  if (!targets.length) {
    const isSilentReply = Boolean(isReply || replyTo || quiet);
    if (isSilentReply) {
      const silentNotice = quiet
        ? "仅留群记录（quiet 静默模式），未提醒任何成员。如需提醒对方，请勿带 quiet 静默参数或显式指定收件人。"
        : "仅留群记录，未提醒任何成员。如需提醒对方，请勿带静默参数或显式指定收件人（如 notify / mentionTargets / pass）。";
      return {
        ...result,
        silentNoWake: true,
        deliveryMode: "shared",
        recipientCount: 0,
        deliveryNote: result.deliveryNote || silentNotice,
        humanReceipt: `【静默留档】${silentNotice}`,
      };
    }
    return {
      ...result,
      deliveryMode: "shared",
      recipientCount: 0,
      deliveryNote: result.deliveryNote || "已写入群讨论，未主动唤醒。正文写名字不会点名，无需签收。",
    };
  }

  return {
    ...result,
    deliveryMode: "addressed",
    recipientCount: targets.length,
    ...(result.deliveryNote ? { deliveryNote: result.deliveryNote } : {}),
  };
}

function validateNotifyArgs(args, physical) {
  if (!Object.hasOwn(args, "notify") && !Object.hasOwn(args, "directionRef")) return;
  check(physical || args.projectDir, "项目群点名请指定项目绝对目录，自建群另带已加入的 projectDir，总群不接受同伴点名。");
  if (Object.hasOwn(args, "directionRef")) {
    check(cleanText(args.directionRef, 200), "缺少有效的 directionRef");
  }
  if (Object.hasOwn(args, "notify")) {
    only(args.notify, ["mode", "recipients"]);
    const rows = args.notify.recipients;
    check(args.notify.mode === "insert" && Array.isArray(rows) && rows.length >= 1 && rows.length <= 4,
      "请将一至四位同伴的 address 放入 notify.recipients，并指定 notify.mode=insert。");
    for (const row of rows) only(row, ["id", "ref", "confirmAfter"]);
  }
}

async function callViaOrganOrDirect(api, { actor, sessionId, verb, payload, useOrgan }) {
  if (useOrgan) {
    const { workspaceDir, projectDir, ...body } = payload;
    const custom = isCustomGroup(workspaceDir);
    const ws = projectDir || workspaceDir;
    const channel = "room_" + verb;
    const params = custom ? { ...body, groupId: workspaceDir } : body;
    await verifyRoomProtocol(channel, params, async () => {
      const info = await api("/api/exoskeleton/organ/call", {
        actor, sessionId, workspaceDir: ws, organId: "project-team", action: "help", args: {},
      });
      return info?.ok === true ? info.data : undefined;
    });
    const reply = await api("/api/exoskeleton/organ/call", {
      actor, sessionId, workspaceDir: ws, organId: "project-team", action: channel, args: params,
    });
    check(reply?.ok && reply.via === "hot_organ" && reply.organId === "project-team" &&
      reply.action === channel && reply.data?.actor === actor && sameWorkspace(reply.workspaceDir, ws) &&
      sameWorkspace(reply.data.workspaceDir, ws), "未核对到对应项目与宿主，请按原编号查回，勿重发。");
    return reply.data.room;
  }
  return api("/api/exoskeleton/project-room", { ...payload, action: verb, actor, sessionId });
}

async function discoverDiscussRoom(api, { actor, sessionId, selfId, to, explicitWs, projectDir }) {
  if (explicitWs) {
    const useOrgan = Boolean(projectDir);
    const hist = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "history",
      payload: { workspaceDir: explicitWs, ...(projectDir ? { projectDir } : {}) },
      useOrgan,
    });
    check(hist?.ok === true, "无法读取所选群成员列表。");
    const resolved = resolveTarget(hist.participants || [], to, selfId);
    check(resolved.ok, resolved.error);
    return { workspaceDir: hist.workspaceDir || explicitWs, title: hist.title || "", target: resolved.target };
  }

  const list = await api("/api/exoskeleton/project-room", { action: "projects", actor, sessionId });
  check(list?.ok === true && Array.isArray(list.projects), "无法获取当前会话的群列表。");
  const rooms = list.projects.filter(r => r && typeof r.workspaceDir === "string" && r.workspaceDir);
  check(rooms.length > 0, "当前会话尚未加入任何群聊，无法发起讨论。");

  const customRooms = [];
  const projectRooms = [];
  const globalRooms = [];
  for (const r of rooms) {
    if (r.workspaceDir === "@all") globalRooms.push(r);
    else if (r.isCustomGroup === true || r.kind === "custom" || isCustomGroup(r.workspaceDir)) customRooms.push(r);
    else projectRooms.push(r);
  }

  const buckets = [customRooms, projectRooms, globalRooms];
  const allSeenPeers = new Map();

  for (const bucket of buckets) {
    if (!bucket.length) continue;
    const matches = [];
    const ambiguousNotes = [];
    for (const room of bucket) {
      let hist;
      try {
        hist = await api("/api/exoskeleton/project-room", {
          action: "history", workspaceDir: room.workspaceDir, actor, sessionId,
        });
      } catch {
        continue;
      }
      if (!hist?.ok || !Array.isArray(hist.participants)) continue;
      for (const p of hist.participants) {
        if (p?.id && p.id !== selfId && p.self !== true) allSeenPeers.set(p.id, p);
      }
      const res = resolveTarget(hist.participants, to, selfId);
      if (res.ok) {
        matches.push({ workspaceDir: hist.workspaceDir || room.workspaceDir, title: hist.title || room.title || "", target: res.target });
      } else if (res.ambiguous) {
        ambiguousNotes.push(`${room.title || room.workspaceDir}：${res.candidates.map(c => `${c.name || c.id} (${c.id})`).join("、")}`);
      }
    }
    if (ambiguousNotes.length) {
      throw new Error(`目标「${to}」存在歧义，请补充更精确的名字或成员编号。候选：${ambiguousNotes.join("；")}`);
    }
    if (matches.length) {
      const uniqueTargets = new Map(matches.map(m => [m.target.id, m]));
      if (uniqueTargets.size > 1) {
        const listText = [...uniqueTargets.values()]
          .map(m => `${m.target.name || m.target.id} (${m.target.id}，所在群：${m.title || m.workspaceDir})`)
          .join("；");
        throw new Error(`目标「${to}」在多个群中匹配到不同成员，请指定 workspaceDir 或更精确的目标：${listText}`);
      }
      return matches[0];
    }
  }

  const peerList = [...allSeenPeers.values()].map(c => `${c.name || c.id} (${c.id})`).join("；");
  throw new Error(`在当前会话已加入的群中未找到目标「${to}」。可选成员：${peerList || "无其他成员"}`);
}

export async function run(action, { stdinText } = {}) {
  if (!action || ["--help", "-h", "help"].includes(action)) return help;
  check(Object.hasOwn(actions, action), "仅接受群动作名，参数通过标准输入提供。");
  const ag = process.env.ANTIGRAVITY_CONVERSATION_ID?.trim();
  const codex = process.env.CODEX_THREAD_ID?.trim();
  check(!!ag !== !!codex, "需要唯一的原会话身份，请在发起工作的 Codex 或反重力会话中调用。");
  const sessionId = ag || codex;
  check(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(sessionId), "未取得有效的原会话编号。");

  let raw = stdinText ?? "";
  if (stdinText === undefined) {
    process.stdin.setEncoding("utf8");
    if (!process.stdin.isTTY || action !== "projects") {
      for await (const chunk of process.stdin) {
        check(raw.length + chunk.length <= 65536, "输入过长，请缩短消息。");
        raw += chunk;
      }
    }
  }
  let args;
  try { args = JSON.parse(raw.replace(/^\uFEFF/, "").trim() || "{}"); }
  catch { throw Error("标准输入需要有效的 UTF-8 JSON 对象。"); }
  only(args, actions[action]);

  const hasWs = Object.hasOwn(args, "workspaceDir") && args.workspaceDir !== undefined;
  const custom = hasWs && isCustomGroup(args.workspaceDir);
  const isAll = hasWs && args.workspaceDir === "@all";
  const allowOmitWs = ["projects", "pending", "reply", "done", "pass", "discuss", "ask"].includes(action)
    || (action === "history" && Object.hasOwn(args, "messageId"))
    || (action === "ack" && Object.hasOwn(args, "messageId"));
  if (!hasWs && !allowOmitWs) {
    args.workspaceDir = await workspace(args.workspaceDir);
  }
  const physical = hasWs && !custom && !isAll;
  if (physical) args.workspaceDir = await workspace(args.workspaceDir);
  if (Object.hasOwn(args, "projectDir")) {
    check(custom, "projectDir 只用于本会话已加入的自建群。");
    args.projectDir = await workspace(args.projectDir);
  }

  const required = name => check(typeof args[name] === "string" && args[name].trim() && !args[name].includes("\0"),
    "缺少有效的 " + name);
  const ensureRequestId = prefix => {
    if (Object.hasOwn(args, "requestId") && args.requestId !== undefined) {
      required("requestId");
    } else {
      args.requestId = genRequestId(prefix);
    }
  };

  const actor = ag ? "antigravity" : "codex";
  const selfId = participantKey(actor, sessionId);

  const validateDetail = () => {
    if (Object.hasOwn(args, "detail") && args.detail !== undefined && args.detail !== "") {
      check(typeof args.detail === "string" && !args.detail.includes("\0") && args.detail.length <= 24000,
        "技术明细 detail 须为 24000 字以内的纯文本。");
    }
  };
  if (action === "pending") {
    if (Object.hasOwn(args, "limit") && args.limit !== undefined) {
      check(Number.isInteger(args.limit) && args.limit >= 1 && args.limit <= 50, "limit 须为 1 至 50 之间的正整数。");
    }
  }
  if (action === "history") {
    if (Object.hasOwn(args, "messageId")) {
      required("messageId");
      check(!Object.hasOwn(args, "cursor"), "查一条原件时不能同时翻页。");
    }
    if (Object.hasOwn(args, "sentRequestId")) {
      required("sentRequestId");
      check(!Object.hasOwn(args, "cursor") && !Object.hasOwn(args, "messageId"), "按本人已发请求号查原件时不能同时翻页或给消息号。");
    }
  }
  if (action === "ack") {
    ensureRequestId("ack");
    required("messageId");
    required("summary");
  }
  if (action === "status") {
    ensureRequestId("status");
    required("scope");
  }
  const hasExplicitRequestId = Object.hasOwn(args, "requestId") && args.requestId !== undefined;
  if (action === "send" || action === "reply") {
    if (action === "send" || hasExplicitRequestId) ensureRequestId(action);
    const hasAttachments = Array.isArray(args.attachments) && args.attachments.length > 0;
    if (!hasAttachments || (Object.hasOwn(args, "text") && args.text !== "")) {
      required("text");
      check(args.text.length <= 6000, "单条群消息至多 6000 字。");
    }
    validateDetail();
    if (Object.hasOwn(args, "replyTo") && args.replyTo !== undefined) required("replyTo");
    if (Object.hasOwn(args, "index") && args.index !== undefined) {
      check(Number.isInteger(args.index) && args.index >= 1 && args.index <= 50, "index 须为 1 至 50 之间的正整数。");
      check(!Object.hasOwn(args, "replyTo") || args.replyTo === undefined, "replyTo 与 index 请二选一，勿同时传递。");
    }
    if (Object.hasOwn(args, "quiet")) check(typeof args.quiet === "boolean", "quiet 须为布尔值。");
    validateNotifyArgs(args, physical);
  }
  if (action === "doing") {
    ensureRequestId("doing");
    required("task");
    check(args.task.trim().length <= 140, "任务说明 task 至多 140 字。");
  }
  if (action === "done") {
    ensureRequestId("done");
    validateDetail();
    if (Object.hasOwn(args, "quiet")) check(typeof args.quiet === "boolean", "quiet 须为布尔值。");
    if (Object.hasOwn(args, "replyTo")) required("replyTo");
    if (Object.hasOwn(args, "text") && args.text !== undefined && args.text !== "") {
      required("text");
      check(args.text.length <= 6000, "单条群消息至多 6000 字。");
    }
    check(hasWs || Object.hasOwn(args, "replyTo"), "done 至少需要提供 workspaceDir 或 replyTo。");
  }
  if (action === "pass") {
    ensureRequestId("pass");
    required("messageId");
    required("to");
    if (Object.hasOwn(args, "note") && args.note !== undefined && args.note !== "") {
      check(typeof args.note === "string" && !args.note.includes("\0") && args.note.length <= 2000, "note 须为 2000 字以内文本。");
    }
  }
  if (action === "discuss") {
    ensureRequestId("discuss");
    validateDetail();
    required("to");
    required("topic");
    check(args.topic.length <= 5000, "topic 至多 5000 字。");
    if (Object.hasOwn(args, "quote") && args.quote !== undefined && args.quote !== "") {
      check(typeof args.quote === "string" && !args.quote.includes("\0") && args.quote.length <= 1000, "quote 至多 1000 字。");
    }
  }
  if (action === "ask") {
    ensureRequestId("ask");
    validateDetail();
    required("text");
    check(args.text.length <= 6000, "单条群消息至多 6000 字。");
    if (Object.hasOwn(args, "replyTo")) required("replyTo");
    if (Object.hasOwn(args, "milestone") && args.milestone !== undefined && args.milestone !== "") {
      check(typeof args.milestone === "string" && !args.milestone.includes("\0") && args.milestone.length <= 80, "milestone 至多 80 字。");
    }
    check(hasWs || Object.hasOwn(args, "replyTo"), "ask 至少需要提供 workspaceDir 或 replyTo。");
  }

  const api = await connect();

  if (action === "pending") {
    const result = await api("/api/exoskeleton/project-room", {
      action: "pending",
      actor,
      sessionId,
      ...(hasWs ? { workspaceDir: args.workspaceDir } : {}),
      ...(args.limit !== undefined ? { limit: args.limit } : {}),
    });
    check(result?.ok === true, "无法读取本会话的待回复列表。");
    return result;
  }

  if (action === "doing") {
    const parsed = parseEta({
      eta: args.eta,
      etaMinutes: args.etaMinutes,
      etaText: args.etaText,
      scope: args.scope,
    });
    const payload = {
      workspaceDir: args.workspaceDir,
      ...(args.projectDir ? { projectDir: args.projectDir } : {}),
      scope: parsed.scope,
      task: args.task.trim(),
      ...(parsed.etaMinutes != null ? { etaMinutes: parsed.etaMinutes } : {}),
      ...(parsed.etaText ? { etaText: parsed.etaText } : {}),
      requestId: args.requestId,
    };
    const result = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "status", payload, useOrgan: Boolean(args.projectDir),
    });
    check(result?.ok === true, "群服务未确认进度声明，请查原群记录。");
    return result;
  }

  if (action === "done") {
    const hasText = typeof args.text === "string" && args.text.trim().length > 0;
    const hasAttachments = Array.isArray(args.attachments) && args.attachments.length > 0;
    if (hasText || hasAttachments) {
      const hasDetail = typeof args.detail === "string" && args.detail.trim().length > 0;
      const payload = {
        ...(hasWs ? { workspaceDir: args.workspaceDir } : {}),
        ...(args.projectDir ? { projectDir: args.projectDir } : {}),
        ...(args.replyTo ? { replyTo: args.replyTo } : {}),
        ...(hasText ? { text: args.text } : {}),
        ...(hasDetail ? { detail: args.detail } : {}),
        ...(hasAttachments ? { attachments: args.attachments } : {}),
        done: true,
        ...(args.replyTo && args.quiet !== true ? { autoReplyTarget: true } : {}),
        requestId: args.requestId,
      };
      const result = await callViaOrganOrDirect(api, {
        actor, sessionId, verb: "send", payload, useOrgan: Boolean(args.projectDir),
      });
      check(result?.ok === true, "群服务未确认交卷消息，请查原群记录。");
      return {
        ...decorateSendResult(result, {
          autoReply: Boolean(payload.autoReplyTarget),
          isReply: Boolean(args.replyTo),
          replyTo: args.replyTo || "",
          quiet: args.quiet === true,
        }),
        workClosed: true,
        workNote: "本条消息已结单当前任务，无需再单独调用 done。",
      };
    }
    let targetWs = hasWs ? args.workspaceDir : "";
    if (!targetWs && args.replyTo) {
      const hist = await api("/api/exoskeleton/project-room", {
        action: "history", messageId: args.replyTo, actor, sessionId,
      });
      check(hist?.ok === true && typeof hist.workspaceDir === "string" && hist.workspaceDir,
        "未能按 replyTo 找到对应群聊，请补充 workspaceDir。");
      targetWs = hist.workspaceDir;
    }
    const result = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "status",
      payload: { workspaceDir: targetWs, ...(args.projectDir ? { projectDir: args.projectDir } : {}), scope: "done", requestId: args.requestId },
      useOrgan: Boolean(args.projectDir),
    });
    check(result?.ok === true, "群服务未确认静默结单，请查原群记录。");
    return result;
  }

  if (action === "ask") {
    const hasDetail = typeof args.detail === "string" && args.detail.trim().length > 0;
    const payload = {
      ...(hasWs ? { workspaceDir: args.workspaceDir } : {}),
      ...(args.projectDir ? { projectDir: args.projectDir } : {}),
      ...(args.replyTo ? { replyTo: args.replyTo } : {}),
      text: args.text,
      ...(hasDetail ? { detail: args.detail } : {}),
      ...(args.milestone ? { milestone: args.milestone } : {}),
      needsHuman: true,
      keepWorking: true,
      requestId: args.requestId,
    };
    const result = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "send", payload, useOrgan: Boolean(args.projectDir),
    });
    check(result?.ok === true, "群服务未确认拍板请求，请查原群记录。");
    return decorateSendResult(result, { autoReply: false });
  }

  if (action === "pass") {
    const histPayload = {
      ...(hasWs ? { workspaceDir: args.workspaceDir } : {}),
      ...(args.projectDir ? { projectDir: args.projectDir } : {}),
      messageId: args.messageId,
    };
    const hist = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "history", payload: histPayload, useOrgan: Boolean(args.projectDir),
    });
    check(hist?.ok === true && hist.messages?.length === 1 && hist.messages[0]?.id === args.messageId,
      "未找到要转发的原消息，请核对 messageId。");
    const origin = hist.messages[0];
    const resolvedWs = hist.workspaceDir || args.workspaceDir;
    check(typeof resolvedWs === "string" && resolvedWs, "未能解析原消息所在群。");

    const resolved = resolveTarget(hist.participants || [], args.to, selfId);
    check(resolved.ok, resolved.error);
    const target = resolved.target;

    const cleanNote = typeof args.note === "string" ? args.note.replace(/\s+/g, " ").trim() : "";
    const rawSnippet = String(origin.text || "").replace(/\s+/g, " ").trim();
    const snippet = rawSnippet.length > 120 ? rawSnippet.slice(0, 120) + "…" : rawSnippet;
    const forwardText = [
      `转交 @${target.name || target.id}（原消息 ${origin.id}，来自 ${origin.from || "成员"}）${cleanNote ? "：" + cleanNote : ""}`,
      `原话摘要：${snippet || "[无正文]"}`,
    ].join("\n");

    const sendPayload = {
      workspaceDir: resolvedWs,
      ...(args.projectDir ? { projectDir: args.projectDir } : {}),
      replyTo: origin.id,
      text: forwardText,
      mentionTargets: [target.id],
      keepWorking: true,
      ...(Array.isArray(origin.attachments) && origin.attachments.length ? { attachments: origin.attachments.slice(0, 6) } : {}),
      requestId: args.requestId,
    };
    const sent = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "send", payload: sendPayload, useOrgan: Boolean(args.projectDir),
    });
    check(sent?.ok === true, "群服务未确认转发消息，请查原群记录。");
    const decorated = decorateSendResult(sent, { mentionTargetIds: [target.id] });
    return {
      ...decorated,
      workspaceDir: resolvedWs,
      forwardedFrom: origin.id,
      target: { id: target.id, name: target.name, hostId: target.hostId },
    };
  }

  if (action === "discuss") {
    const attachments = args.refPath ? [await buildRefAttachment(args.refPath, { api })] : [];
    const found = await discoverDiscussRoom(api, {
      actor, sessionId, selfId, to: args.to,
      explicitWs: hasWs ? args.workspaceDir : "",
      projectDir: args.projectDir,
    });
    const cleanTopic = args.topic.trim();
    const cleanQuote = typeof args.quote === "string" ? args.quote.trim() : "";
    const text = cleanQuote ? `${cleanTopic}\n引用：${cleanQuote}` : cleanTopic;
    check(text.length <= 6000, "开题内容至多 6000 字。");

    const hasDetail = typeof args.detail === "string" && args.detail.trim().length > 0;
    const sendPayload = {
      workspaceDir: found.workspaceDir,
      ...(args.projectDir ? { projectDir: args.projectDir } : {}),
      text,
      ...(hasDetail ? { detail: args.detail } : {}),
      mentionTargets: [found.target.id],
      keepWorking: true,
      ...(attachments.length ? { attachments } : {}),
      requestId: args.requestId,
    };
    const sent = await callViaOrganOrDirect(api, {
      actor, sessionId, verb: "send", payload: sendPayload, useOrgan: Boolean(args.projectDir),
    });
    check(sent?.ok === true, "群服务未确认开题消息，请查原群记录。");
    const decorated = decorateSendResult(sent, { mentionTargetIds: [found.target.id] });
    const messageId = decorated.message?.id || "";
    const roomLabel = found.title || (found.workspaceDir === "@all" ? "总群" : basename(found.workspaceDir) || found.workspaceDir);
    const roomUrl = api.origin
      ? `${api.origin}/rooms?workspaceDir=${encodeURIComponent(found.workspaceDir)}${messageId ? "&messageId=" + encodeURIComponent(messageId) : ""}`
      : "";
    const roomAnchor = roomUrl ? `[${roomLabel} · ${messageId}](${roomUrl})` : `${roomLabel} · ${messageId}`;
    return {
      ...decorated,
      ok: true,
      workspaceDir: found.workspaceDir,
      roomTitle: roomLabel,
      messageId,
      target: {
        id: found.target.id,
        name: found.target.name,
        hostId: found.target.hostId,
        ...(found.target.sessionHint ? { sessionHint: found.target.sessionHint } : {}),
      },
      roomAnchor,
      ...(roomUrl ? { roomUrl } : {}),
      waitingHostTargets: decorated.waitingHostTargets || [],
      deliveryNote: decorated.deliveryNote || `已在「${roomLabel}」向 ${found.target.name || found.target.id} 发起讨论（${messageId}）。`,
    };
  }

  // Standard actions: projects, history, context, send, reply, ack, status
  const verb = action === "reply" ? "send" : action;
  const payload = { ...args };
  const replyQuiet = action === "reply" && payload.quiet === true;
  let autoResolvedMeta = null;
  if (action === "reply") {
    delete payload.quiet;
    const wantedIndex = payload.index;
    delete payload.index;
    if (!payload.replyTo) {
      const pendingRes = await api("/api/exoskeleton/project-room", {
        action: "pending",
        actor,
        sessionId,
        ...(hasWs ? { workspaceDir: args.workspaceDir } : {}),
        ...(wantedIndex !== undefined ? { limit: Math.max(20, wantedIndex) } : {}),
      });
      check(pendingRes?.ok === true && Array.isArray(pendingRes.items), "无法获取本会话的待回复列表。");
      const idx = wantedIndex ?? 1;
      const picked = pendingRes.items[idx - 1];
      check(Boolean(picked),
        pendingRes.items.length === 0
          ? "当前会话暂无待回复的群聊来信，请显式指定 replyTo 或 workspaceDir。"
          : `待回复列表共有 ${pendingRes.items.length} 条，未找到第 ${idx} 条；请先运行 pending 查看编号。`);
      payload.replyTo = picked.messageId;
      if (!hasWs) payload.workspaceDir = picked.workspaceDir;
      autoResolvedMeta = {
        index: idx,
        messageId: picked.messageId,
        workspaceDir: picked.workspaceDir,
        roomTitle: picked.roomTitle || "",
        from: picked.from || "",
      };
    }
    if (!hasExplicitRequestId) {
      payload.requestId = deterministicReplyRequestId(
        actor,
        sessionId,
        payload.workspaceDir || "",
        payload.replyTo || "",
        payload,
      );
    }
    if (!Object.hasOwn(payload, "autoReplyTarget") && !replyQuiet && !Object.hasOwn(payload, "notify")) {
      payload.autoReplyTarget = true;
    }
    if (!Object.hasOwn(payload, "keepWorking") && payload.done !== true && !Object.hasOwn(payload, "nextWork")) {
      payload.keepWorking = true;
    }
  }

  const hasDetail = typeof payload.detail === "string" && payload.detail.trim().length > 0;
  const needsOrgan = Boolean(args.projectDir || payload.notify || payload.directionRef);
  const useOrgan = Boolean(needsOrgan || (physical && !hasDetail && !autoResolvedMeta));
  const result = await callViaOrganOrDirect(api, {
    actor, sessionId, verb, payload, useOrgan,
  });
  check(result?.ok === true, "群服务未确认操作，请查原群记录。");

  if ((action === "context" || action === "history") && hasWs) {
    check(sameWorkspace(result.workspaceDir, args.workspaceDir), "群历史与所选群不符。");
  }
  if (verb === "send") {
    const decorated = decorateSendResult(result, {
      expectedNotifyIds: payload.notify?.recipients?.map(p => p.id) || null,
      mentionTargetIds: Array.isArray(payload.mentionTargets) ? payload.mentionTargets : null,
      autoReply: payload.autoReplyTarget === true,
      isReply: action === "reply",
      replyTo: payload.replyTo || "",
      quiet: replyQuiet,
    });
    const enriched = autoResolvedMeta ? { ...decorated, repliedTo: autoResolvedMeta } : decorated;
    if (payload.done === true) {
      return {
        ...enriched,
        workClosed: true,
        workNote: "本条回复已同时结单当前任务，无需再单独调用 done。",
      };
    }
    return enriched;
  }
  if (action === "history") {
    if (args.messageId) {
      check(result.messages?.length === 1 && result.messages[0]?.id === args.messageId,
        "原件与所选消息不符，请重新核对。");
    }
    if (args.sentRequestId) {
      check((result.sentRequestId === args.sentRequestId || (!args.projectDir && !physical && result.sentRequestId === undefined)) &&
        result.messages?.length === 1 && result.messages[0]?.self === true,
      "结果与本人原请求号不符，请回原群核对。");
    }
    if (custom && !args.projectDir && !args.messageId && !args.sentRequestId && !result.invitationOnly) {
      return { ...result, contact: { guide: "需点名时，请在 history 和 send 中另带本人已加入的项目实际目录 projectDir。" } };
    }
  }
  return result;
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    const a = realpathSync(process.argv[1]);
    const b = realpathSync(fileURLToPath(import.meta.url));
    return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
  } catch {
    return false;
  }
})();

if (isMain) {
  (async () => {
    try {
      const action = process.argv[2];
      if (action && !["--help", "-h", "help"].includes(action)) {
        check(process.argv.length === 3, "仅接受群动作名，参数通过标准输入提供。");
      }
      console.log(JSON.stringify(await run(action)));
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  })();
}
