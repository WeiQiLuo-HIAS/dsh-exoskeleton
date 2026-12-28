import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { markConsumedByRoom } from "../shells/codex/delivery-claim.mjs";
import { normalizeWorkspaceKey, sameWorkspace } from "../core/shared-text-ws.mjs";
import { addressing } from "../organs/team/room-address.mjs";
import { canObserveProject, customRoomScope } from "../organs/team/channels.mjs";
import { actions as projectActions } from "../organs/team/coordination.mjs";
import { sharedRoomRow } from "../organs/team/room-attention.mjs";
import { basename, join } from "node:path";
import { randomBytes, randomUUID } from "node:crypto";
import { audienceChange, createRoomNotifier, digest, dispatchRoom, invitationOutcomes, proof, scheduleRoomDeliveries } from "./project-room-delivery.mjs";
import { buildRoomContext } from "./project-room-context.mjs";
import { roomConversation } from "./project-room-conversation.mjs";
import { duringRead } from "./mobile-workspace-read.mjs";
import { inProject } from "./project-room-records.mjs";
import {
  buildDisambiguatedNames,
  cleanLegacyParticipantName,
  formatReadableMemberName,
  hash,
  hostName,
  indexProject,
  isMachinePlaceholderLabel,
  keyOf,
  letterReceipt,
  makeFeed,
  makePeople,
  person,
  protocol,
  validRoomAddress,
} from "./project-room-feed.mjs";
import { bindVersionLockedReference } from "./room-thread-contract.mjs";
import { filterHumanVisibleWorkspaces, isNoiseProjectLabel, resolveHumanProjectName, sanitizeHumanSessionTitle } from "./workspace-display.mjs";

const all = "@all";
const CUSTOM_GROUP_RE = /^group-[a-z0-9]{4,32}$/;
const isCustomGroupId = ws => typeof ws === "string" && CUSTOM_GROUP_RE.test(ws);
const isVirtualWs = ws => ws === all || isCustomGroupId(ws);
const enterProject = "在原会话用 project-team.resume 核对获准项目。确认参与后可用 align 提交 note、directionRef 和本会话的 requestId，再用 room_context 取接班资料、room_history 看群记录。无需先发测试消息。";
const scopeKey = ws => isVirtualWs(ws) ? ws : (normalizeWorkspaceKey(ws) || ws);
const err = (error,status=409) => ({ok:false,status,error});
const idOk = s => typeof s==="string" && /^[\w.:-]{1,120}$/.test(s);
const good = (s,limit) => typeof s==="string" && !!s.trim() && !s.includes("\0") && s.length<=limit;
const now = () => new Date().toISOString();
const HOST_QUERY_TIMEOUT_MS = 6500;
const FAST_DELIVERY_WAIT_MS = 350;
const WIN_RETRYABLE_CODES = new Set(["EPERM", "EBUSY", "EACCES", "EEXIST"]);
const EMPTY_FROZEN_LOG = Object.freeze([]);
const REGISTRY_WRITE_QUEUES = new Map();

const cap = (promise, ms=HOST_QUERY_TIMEOUT_MS) => new Promise(resolve => {
  const timer=setTimeout(()=>resolve(null),ms);
  timer.unref?.();
  Promise.resolve(promise).then(v=>{clearTimeout(timer);resolve(v??null);},()=>{clearTimeout(timer);resolve(null);});
});

function sleepSync(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) { /* brief synchronous backoff for Windows transient file locks */ }
}

function renameWithRetrySync(src, dest, maxAttempts = 8) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      renameSync(src, dest);
      return;
    } catch (e) {
      lastErr = e;
      if (!WIN_RETRYABLE_CODES.has(e?.code) || attempt === maxAttempts - 1) break;
      sleepSync(Math.min(80, 15 * (attempt + 1)));
    }
  }
  throw lastErr || new Error("原子替换文件失败");
}

function parseJsonlChunk(rawText) {
  if (!rawText) return [];
  const out = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try { out.push(JSON.parse(trimmed)); } catch { /* skip malformed line */ }
  }
  return out;
}

const roomFileLog = (root, filename, cacheMap = new Map()) => {
  const dir = join(root, "tape");
  const file = join(dir, filename);
  const readAll = () => {
    let st;
    try {
      st = statSync(file);
    } catch (e) {
      if (e?.code === "ENOENT") {
        cacheMap.delete(file);
        return EMPTY_FROZEN_LOG;
      }
      throw e;
    }
    const cached = cacheMap.get(file);
    if (cached && cached.mtimeMs === st.mtimeMs && cached.size === st.size) {
      return cached.entries;
    }
    if (st.size === 0) {
      cacheMap.set(file, { mtimeMs: st.mtimeMs, size: 0, ino: st.ino, birthtimeMs: st.birthtimeMs, entries: EMPTY_FROZEN_LOG });
      return EMPTY_FROZEN_LOG;
    }
    if (
      cached &&
      st.size > cached.size &&
      cached.ino === st.ino &&
      cached.birthtimeMs === st.birthtimeMs
    ) {
      try {
        const deltaLen = st.size - cached.size;
        const buf = Buffer.allocUnsafe(deltaLen);
        const fd = openSync(file, "r");
        let offset = 0;
        try {
          while (offset < deltaLen) {
            const n = readSync(fd, buf, offset, deltaLen - offset, cached.size + offset);
            if (!n) break;
            offset += n;
          }
        } finally {
          closeSync(fd);
        }
        const added = parseJsonlChunk(buf.subarray(0, offset).toString("utf8"));
        const merged = added.length ? Object.freeze([...cached.entries, ...added]) : cached.entries;
        cacheMap.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, birthtimeMs: st.birthtimeMs, entries: merged });
        return merged;
      } catch {
        // Fallback to clean full read if incremental read hits a race.
      }
    }
    const parsed = parseJsonlChunk(readFileSync(file, "utf8"));
    const frozen = parsed.length ? Object.freeze(parsed) : EMPTY_FROZEN_LOG;
    cacheMap.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, birthtimeMs: st.birthtimeMs, entries: frozen });
    return frozen;
  };
  return {
    file,
    readAll,
    readView: readAll,
    append(e) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const prev = cacheMap.get(file);
      const record = { ...e, id: randomUUID(), recordedAt: now() };
      const line = JSON.stringify(record) + "\n";
      appendFileSync(file, line, { mode: 0o600 });
      try {
        const st = statSync(file);
        const expectedSize = prev ? prev.size + Buffer.byteLength(line, "utf8") : -1;
        if (prev && st.size === expectedSize && prev.ino === st.ino && prev.birthtimeMs === st.birthtimeMs) {
          const nextEntries = Object.freeze([...prev.entries, record]);
          cacheMap.set(file, { mtimeMs: st.mtimeMs, size: st.size, ino: st.ino, birthtimeMs: st.birthtimeMs, entries: nextEntries });
        } else {
          cacheMap.delete(file);
        }
      } catch {
        cacheMap.delete(file);
      }
    },
  };
};

const createRoomRegistry = root => {
  const dir = join(root, "tape");
  const file = join(dir, "rooms-registry.json");
  const bakFile = file + ".bak";
  const lockKey = process.platform === "win32" ? file.toLowerCase() : file;
  const empty = () => ({ version: 1, customGroups: [], scopeOverrides: {} });
  let lastValidSnapshot = null;

  const normalizeState = parsed => {
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    if (parsed.customGroups !== undefined && !Array.isArray(parsed.customGroups)) return null;
    if (parsed.scopeOverrides !== undefined && (typeof parsed.scopeOverrides !== "object" || Array.isArray(parsed.scopeOverrides))) return null;
    return {
      version: 1,
      customGroups: Array.isArray(parsed.customGroups) ? parsed.customGroups : [],
      scopeOverrides: parsed.scopeOverrides && typeof parsed.scopeOverrides === "object" && !Array.isArray(parsed.scopeOverrides)
        ? parsed.scopeOverrides : {},
    };
  };

  const tryParseFile = (targetPath, retries = 3) => {
    if (!existsSync(targetPath)) return { missing: true, state: null };
    for (let attempt = 0; attempt < retries; attempt += 1) {
      try {
        const raw = readFileSync(targetPath, "utf8");
        if (!raw.trim()) throw new Error("empty registry file");
        const normalized = normalizeState(JSON.parse(raw));
        if (!normalized) throw new Error("invalid registry shape");
        return { missing: false, state: normalized };
      } catch {
        if (attempt < retries - 1) sleepSync(15 * (attempt + 1));
      }
    }
    return { missing: false, state: null };
  };

  const read = ({ strict = false } = {}) => {
    const primary = tryParseFile(file, 3);
    if (primary.state) {
      lastValidSnapshot = structuredClone(primary.state);
      return primary.state;
    }
    const backup = tryParseFile(bakFile, 2);
    if (backup.state) {
      lastValidSnapshot = structuredClone(backup.state);
      return backup.state;
    }
    if (lastValidSnapshot) {
      return structuredClone(lastValidSnapshot);
    }
    if (primary.missing && backup.missing) {
      return empty();
    }
    if (strict) {
      throw new Error("群聊注册表暂时无法解析，已拒绝覆盖以保护现有自建群。");
    }
    return empty();
  };

  const write = state => {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    const normalized = {
      version: 1,
      customGroups: Array.isArray(state?.customGroups) ? state.customGroups : [],
      scopeOverrides: state?.scopeOverrides && typeof state.scopeOverrides === "object" && !Array.isArray(state.scopeOverrides)
        ? state.scopeOverrides : {},
    };
    const payload = JSON.stringify(normalized, null, 2);

    // Keep a verified backup of the previous intact registry before replacing it.
    const existing = tryParseFile(file, 1);
    if (existing.state) {
      const bakTmp = bakFile + "." + process.pid + "." + randomBytes(6).toString("hex") + ".tmp";
      try {
        copyFileSync(file, bakTmp);
        renameWithRetrySync(bakTmp, bakFile, 6);
      } catch {
        try { unlinkSync(bakTmp); } catch { /* ignore */ }
      }
    }

    const tmp = file + "." + process.pid + "." + randomBytes(6).toString("hex") + ".tmp";
    writeFileSync(tmp, payload, { mode: 0o600 });
    try {
      renameWithRetrySync(tmp, file, 8);
      lastValidSnapshot = structuredClone(normalized);
    } catch (e) {
      try { unlinkSync(tmp); } catch { /* ignore */ }
      throw e;
    }
  };

  const update = (mutator) => {
    const prev = REGISTRY_WRITE_QUEUES.get(lockKey) || Promise.resolve();
    const task = prev.then(() => {
      const current = read({ strict: true });
      const result = mutator(current);
      if (result !== false) {
        write(current);
      }
      return { state: current, result };
    });
    const tail = task.catch(() => {});
    REGISTRY_WRITE_QUEUES.set(lockKey, tail);
    return task.finally(() => {
      if (REGISTRY_WRITE_QUEUES.get(lockKey) === tail) {
        REGISTRY_WRITE_QUEUES.delete(lockKey);
      }
    });
  };

  const getOverride = (reg, ws) => {
    const k = scopeKey(ws);
    const raw = reg.scopeOverrides?.[k] || (k !== ws ? reg.scopeOverrides?.[ws] : null);
    return {
      kicked: raw?.kicked && typeof raw.kicked === "object" && !Array.isArray(raw.kicked) ? raw.kicked : {},
      muted: raw?.muted && typeof raw.muted === "object" && !Array.isArray(raw.muted) ? raw.muted : {},
    };
  };
  const ensureOverride = (reg, ws) => {
    const k = scopeKey(ws);
    if (!reg.scopeOverrides || typeof reg.scopeOverrides !== "object") reg.scopeOverrides = {};
    if (!reg.scopeOverrides[k] && k !== ws && reg.scopeOverrides[ws]) {
      reg.scopeOverrides[k] = reg.scopeOverrides[ws];
      delete reg.scopeOverrides[ws];
    }
    const slot = reg.scopeOverrides[k] || (reg.scopeOverrides[k] = { kicked: {}, muted: {} });
    if (!slot.kicked || typeof slot.kicked !== "object" || Array.isArray(slot.kicked)) slot.kicked = {};
    if (!slot.muted || typeof slot.muted !== "object" || Array.isArray(slot.muted)) slot.muted = {};
    return slot;
  };
  return { file, bakFile, read, write, update, getOverride, ensureOverride };
};
const byName = (a,b) => Number(b.active)-Number(a.active) || (b.last||"").localeCompare(a.last||"") || a.id.localeCompare(b.id);
const receipt = (p,r) => ({id:p.id,name:p.name,readConfirmed:false,...r});
// Native thread titles and project names are for the owner's picker. They
// need not originate in this room, including on a historical invitation.
const roomPerson = (p, sharedNameMap = null) => {
  const base = person(p);
  const display = sharedNameMap instanceof Map && sharedNameMap.has(p.id)
    ? sharedNameMap.get(p.id)
    : hostName(p.hostId);
  return { ...base, projectName: "", name: display };
};
const ownerPerson = (p, ownerNameMap = null) => {
  const base = person(p);
  const display = ownerNameMap instanceof Map && ownerNameMap.has(p.id)
    ? ownerNameMap.get(p.id)
    : base.name;
  return { ...base, name: display };
};
function buildScopeNameMaps(scopeMembers, allPeople) {
  const membersList = Array.isArray(scopeMembers) ? scopeMembers : [];
  const memberIds = new Set(membersList.map(p => p.id));
  const ownerMap = buildDisambiguatedNames(membersList, { mode: "owner" });
  const sharedMap = buildDisambiguatedNames(membersList, { mode: "shared" });
  const extras = [...(allPeople?.map?.values() || [])].filter(p => !memberIds.has(p.id));
  if (extras.length) {
    const extraOwner = buildDisambiguatedNames(extras, { mode: "owner" });
    for (const [id, name] of extraOwner.entries()) {
      if (!ownerMap.has(id)) ownerMap.set(id, name);
    }
    for (const p of extras) {
      if (!sharedMap.has(p.id)) sharedMap.set(p.id, hostName(p.hostId));
    }
  }
  return { ownerMap, sharedMap };
}
const joinText = name => "邀请 "+name+" 加入本群，并交接当前上下文。";
const safeFallbackRoomName = label => {
  const cleaned = cleanLegacyParticipantName(label, { historicalFallback: true });
  return /^(?:Codex|反重力|DSH|ShellMind)(?:（历史会话）|\s*\(\d+\))?$/i.test(cleaned) ? cleaned : "历史成员";
};
function sharedMessage(m, people, sharedNameMap = null) {
  // Old kick notices interpolated the owner's private session title.
  if (m.kind==="system" && m.title==="成员变动") return {...m,text:"一位成员已被移出群聊。"};
  const room=m.kind==="group" || m.kind==="join";
  const name=(id,label)=>{
    if (id==="owner") return "机主";
    if (id==="system") return "系统";
    if (sharedNameMap instanceof Map && sharedNameMap.has(id)) return sharedNameMap.get(id);
    if (people.map.has(id)) return roomPerson(people.map.get(id), sharedNameMap).name;
    return room ? safeFallbackRoomName(label) : cleanLegacyParticipantName(label, { historicalFallback: true });
  };
  const targets=m.targets.map(t=>({...t,name:name(t.id,t.name)}));
  return {...m,targets,from:m.fromId==="owner"?"机主":(m.fromId==="system"?"系统":name(m.fromId,m.from)),
    ...(m.kind==="join"?{text:joinText(targets[0]?.name || "历史成员")}:{})};
}
// Return just the opaque routing revision to the paired / local owner.
// A display name, active badge or clock tick does not change the target.
const recipientRef=(ws,p)=>hash(["room-recipient-v1",ws,p.id,p.hostId,p.sid,p.nativeDir||"",
  p.nativeDir&&p.hostId!=="antigravity"?"":p.workspaceDir||"",!!p.canSend]).slice(0,32);
const changedTarget=()=>({...err("收件对象或所属项目已变化，未发送。请刷新后重新核对名单。"),reason:"roster_changed"});
function submittedVersion(m) {
  const r=m?.record;
  return m?.kind==="submit" && r?.type==="submit" && ["event","excerpt"].includes(r.origin) &&
    idOk(r.version) ? r.version : "";
}

function validateRoomLink(input,messages,agent) {
  const anchor=input.replyTo, tid=input.threadId, version=input.refVersionId;
  if (tid!==undefined && !idOk(tid) || version!==undefined && !idOk(version) ||
      anchor!==undefined && !idOk(anchor)) return err("请核对原消息、讨论串和版本编号。",400);
  if (input.placement!==undefined && (!tid || !["thread","main"].includes(input.placement)))
    return err("请在原讨论中选择显示位置。",400);
  const byId=new Map(messages.map(m=>[m.id,m]));
  const source=anchor?byId.get(anchor):null;
  if (anchor && !source) return err("请回复本群已有消息。");
  if (tid && source?.threadId && tid!==source.threadId) return err("引用与当前讨论不一致，请回到原话。");
  if (tid && !source && !messages.some(m=>m.threadId===tid))
    return err("开始讨论需指定本群原话。");
  if (version) {
    let current=source;
    const seen=new Set();
    while (current?.kind==="group" && current.refVersionId===version && current.replyTo &&
           !seen.has(current.id)) {
      seen.add(current.id);
      current=byId.get(current.replyTo);
    }
    const original=submittedVersion(current);
    if (!original || original!==version) return err("没有核对到所引用的原版本，请重新打开原件。");
    try {
      bindVersionLockedReference({messageId:current.id,versionId:version,requireVerified:true,
        versions:[{messageId:current.id,versionId:original}]});
    } catch { return err("原件未通过版本核对。"); }
  }
  return {ok:true,fields:{
    ...(tid && {threadId:tid,threadPlacement:agent && input.placement!=="main"?"thread":"main"}),
    ...(anchor && {refMessageId:anchor}), ...(version && {refVersionId:version})}};
}

const fields = new Set(["requireAddressed","sentRequestId","threadId","refMessageId","refVersionId","placement","needsHuman","milestone","action","workspaceDir","roomId","actor","sessionId","requestId","participants","targets","participantId","recipientRefs",
  "text","detail","index","limit","summary","broadcast","messageId","replyTo","cursor","title","memberIds","muted","reason","scope","task","etaMinutes","etaText","nextWork",
  "attachments","autoReplyTarget","keepWorking","done","mentionTargets","waitForDeliveries"]);

function normalizeAttachments(raw) {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > 6) return { ok: false, error: "单条消息最多附带 6 个附件。" };
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: "附件格式无效。" };
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 80) : "";
    const name = typeof item.name === "string" ? item.name.replace(/[\x00-\x1f]/g, "").trim().slice(0, 160) : "";
    const kind = item.kind === "image" ? "image" : "file";
    const mime = typeof item.mime === "string" ? item.mime.replace(/[\x00-\x1f]/g, "").trim().slice(0, 80) : "";
    const size = Number.isFinite(Number(item.size)) && Number(item.size) >= 0 ? Math.floor(Number(item.size)) : 0;
    const path = typeof item.path === "string" && !item.path.includes("\0") ? item.path.trim().slice(0, 500) : "";
    const url = typeof item.url === "string" && item.url.startsWith("/api/exoskeleton/project-room/upload/") && !item.url.includes("..")
      ? item.url.trim().slice(0, 260) : "";
    const sha256 = typeof item.sha256 === "string" && /^[a-f0-9]{64}$/i.test(item.sha256.trim())
      ? item.sha256.trim().toLowerCase() : "";
    if (!name && !path && !url) return { ok: false, error: "附件缺少名称或路径。" };
    out.push({ id: id || ("att-" + randomBytes(4).toString("hex")), name: name || "附件", kind, mime, size, ...(sha256 ? { sha256 } : {}), ...(path ? { path } : {}), ...(url ? { url } : {}) });
  }
  return { ok: true, value: out };
}

const WORK_SCOPE_MAP = {
  short: "short", "短程": "short", "轻活": "short", quick: "short",
  medium: "medium", "中程": "medium", "常规": "medium", normal: "medium",
  long: "long", "长程": "long", "深度": "long", deep: "long",
  done: "done", "完成": "done", "结束": "done", idle: "done",
};
const WORK_SCOPE_LABEL = { short: "短程任务", medium: "中程任务", long: "长程任务", done: "已完成" };
const WORK_DEFAULT_ETA = { short: "1 分钟内", medium: "约 2~5 分钟", long: "约 5~15 分钟", done: "" };
const WORK_ACTIVE_TTL_MS = 6 * 60 * 60 * 1000;

function normalizeWorkDeclaration(raw, { at = now(), messageId = "" } = {}) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return { ok: false, error: "任务声明须为对象，包含 scope 与 task。" };
  const rawScope = typeof raw.scope === "string" ? raw.scope.trim().toLowerCase() : "";
  const scope = WORK_SCOPE_MAP[rawScope] || WORK_SCOPE_MAP[String(raw.scope || "").trim()];
  if (!scope) return { ok: false, error: "任务性质 scope 须为 short / medium / long / done（或短程/中程/长程/完成）。" };
  const task = typeof raw.task === "string" ? raw.task.replace(/\s+/g, " ").trim().slice(0, 140) : "";
  if (scope !== "done" && !task) return { ok: false, error: "声明中/长程任务时请简述任务内容 task（1~140 字）。" };
  let etaMinutes = null;
  if (raw.etaMinutes !== undefined && raw.etaMinutes !== null && raw.etaMinutes !== "") {
    const n = Number(raw.etaMinutes);
    if (!Number.isFinite(n) || n <= 0 || n > 720) return { ok: false, error: "etaMinutes 须为 0~720 之间的正数（分钟）。" };
    etaMinutes = Math.round(n * 10) / 10;
  }
  const rawEtaText = typeof raw.etaText === "string" ? raw.etaText.replace(/\s+/g, " ").trim().slice(0, 40) : "";
  const etaText = scope === "done"
    ? ""
    : (rawEtaText || (etaMinutes != null ? `约 ${etaMinutes} 分钟` : WORK_DEFAULT_ETA[scope]));
  return {
    ok: true,
    value: {
      scope,
      scopeLabel: WORK_SCOPE_LABEL[scope],
      task,
      ...(etaMinutes != null ? { etaMinutes } : {}),
      ...(etaText ? { etaText } : {}),
      startedAt: at,
      updatedAt: at,
      ...(messageId ? { messageId } : {}),
      done: scope === "done",
    },
  };
}

function extractWorkDeclarations(records) {
  const byParticipant = new Map();
  for (const r of records || []) {
    if (r?.workStatus && typeof r.participantId === "string") {
      const ws = r.workStatus;
      byParticipant.set(r.participantId, {
        ...ws,
        participantId: r.participantId,
        done: ws.done === true || ws.scope === "done",
      });
      continue;
    }
    const m = r?.message;
    if (m && m.kind === "group" && typeof m.fromId === "string" && m.fromId !== "owner" && m.fromId !== "system") {
      if (m.nextWork && typeof m.nextWork === "object") {
        byParticipant.set(m.fromId, {
          ...m.nextWork,
          participantId: m.fromId,
          messageId: m.id,
          startedAt: m.nextWork.startedAt || m.at || now(),
          updatedAt: m.at || now(),
          done: m.nextWork.done === true || m.nextWork.scope === "done",
        });
      } else if (byParticipant.has(m.fromId)) {
        const prev = byParticipant.get(m.fromId);
        // Intermediate progress replies (`keepWorking: true`) keep the declared task open;
        // explicit `done: true` or legacy final replies close it.
        if (!prev.done && (m.done === true || m.keepWorking !== true)) {
          byParticipant.set(m.fromId, { ...prev, done: true, finishedAt: m.at || now(), updatedAt: m.at || now() });
        }
      }
    }
  }
  return byParticipant;
}
// A historical identifier can be written by someone else. Only the original
// participant's project action, signature, or own outgoing letter establishes
// a project association. Native presence and owner invitations are independent.
function indexParticipants(ws,entry,people) {
  const events=entry.participantEvents.filter(e=>e.data?.protocol==="exo.project-team.v1" &&
    projectActions.includes(e.data.team?.action) && sharedRoomRow(e,ws) && sharedRoomRow(e.data,ws) &&
    sharedRoomRow(e.data.team,ws) && validRoomAddress(e.actor,e.data.participantSessionId));
  const letters=[];
  for (const d of entry.letters) {
    if (!inProject(ws,d) || d.fromHost==="project-room") continue;
    if (letterReceipt(d).readConfirmed) letters.push(d);
    else if (validRoomAddress(d.fromHost,d.fromSessionId)) people.add(d.fromHost,d.fromSessionId,ws,d.createdAt);
  }
  indexProject(ws,events,letters,people);
}
function mergeParticipants(events,people,dir) {
  const explicit=new Set(), pending=new Map(), pendingAt=new Map(), addressed=new Map();
  const outcome=invitationOutcomes(events);
  for (const d of events) {
    if (dir && d.message?.targets?.length) addressed.set(d.message.id,d.message.targets);
    // A previously addressed recipient is not a permanent member. This also
    // handles early records that persisted every delivery as a membership.
    if (d.message?.kind!=="join" || !Array.isArray(d.members)) continue;
    for (const p of d.members) {
      if (!p || !validRoomAddress(p.hostId,p.sid) || keyOf(p.hostId,p.sid)!==p.id ||
          !d.message.targets?.some(t=>t.id===p.id)) continue;
      const state=outcome(d.message.id,p.id);
      if (state==="failed") continue;
      const m=people.map.get(p.id) || people.add(p.hostId,p.sid,"",p.last,p.title);
      if (!m) continue;
      // A stored invitation carries a routing hint, never an entitlement to
      // the invitee's old project, including when this is a virtual room.
      if (p.workspaceDir && !m.workspaceDir) m.workspaceDir=p.workspaceDir;
      if (state==="member") { explicit.add(m.id);pending.delete(m.id);pendingAt.delete(m.id); }
      // A previous invitation can predate a removal. A later unconfirmed
      // invitation still owns the reservation until this recipient opens it.
      else { pending.set(m.id,d.message.id);pendingAt.set(m.id,d.message.at||""); }
    }
  }
  for (const d of events) {
    if (d.detachedReceipt) continue;
    if (dir && d.message?.kind==="group" && d.sender && validRoomAddress(d.sender.hostId,d.sender.sid) &&
        keyOf(d.sender.hostId,d.sender.sid)===d.message.fromId && !people.map.has(d.sender.id)) {
      people.add(d.sender.hostId,d.sender.sid,dir,d.message.at||"");
    }
    const p=people.map.get(d.message?.fromId || (d.receipt?.readConfirmed ? d.participantId : ""));
    // A confirmed response remains valid project participation even when the
    // host now reports a different native directory for the same session.
    if (dir && p && (d.message?.kind==="group" ||
        (d.receipt?.readConfirmed===true && d.participantId===p.id &&
          addressed.get(d.messageId)?.some(t=>t.id===p.id)))) p.dirs.add(dir);
    const at=d.message?.at || d.receipt?.at;
    if (p && at && Date.now()-Date.parse(at)<15*60*1000) {
      p.active=true;
      if (!p.last || at>p.last) p.last=at;
    }
  }
  return {explicit,pending,pendingAt};
}

export function createProjectRoom({exoHome,workspaces,resolveProject,getRelay,getCodex,allowed,scriptPath,emitEvent,getComputeBrief,deliveryWaitMs=FAST_DELIVERY_WAIT_MS,hostQueryTimeoutMs=HOST_QUERY_TIMEOUT_MS,receiptThrottleMs=180}) {
  const fileLogCache=new Map();
  const globalTimeline=roomFileLog(exoHome,"all-room.jsonl",fileLogCache);
  const customTimelines=new Map();
  const customTimeline=groupId=>{
    let tl=customTimelines.get(groupId);
    if (!tl) {
      tl=roomFileLog(exoHome,"room-"+groupId+".jsonl",fileLogCache);
      customTimelines.set(groupId,tl);
    }
    return tl;
  };
  const registryStore=createRoomRegistry(exoHome);
  const writing=new Set();
  const inFlightDeliveries=new Set();
  const notifier=createRoomNotifier(emitEvent,{receiptThrottleMs});
  const notifyRoom=(targetWs,reason)=>notifier.notify(targetWs,reason);
  let catalogCache;
  const visibleWorkspaces = () => filterHumanVisibleWorkspaces(
    workspaces()?.workspaces || [],
    { exoHome, getDir: w => w?.workspaceDir || "" },
  );
  const projectTitle = w => {
    const rawName = typeof w?.name === "string" ? w.name.trim() : "";
    const rawBase = w?.workspaceDir ? basename(w.workspaceDir) : "";
    if (rawName && rawName !== rawBase && !isNoiseProjectLabel(rawName)) return rawName;
    return resolveHumanProjectName(w?.workspaceDir || "", { exoHome, fallback: "默认工作区" });
  };
  const projects=()=>visibleWorkspaces().map(w=>({workspaceDir:w.workspaceDir,title:projectTitle(w),active:w.isActive}));
  // A virtual room has no native directory of its own. Verify the persisted
  // link even when the recipient's current directory is missing or has changed.
  function verifiedLetter(ws,original,link) {
    const id=original?.message?.id, pid=link?.participantId;
    if (!id || !pid || !original.request || link.messageId!==id || !link.deliveryProof ||
        !original.message.targets?.some(t=>t.id===pid)) return;
    const deliveryId=link?.receipt?.deliveryId;
    if (!deliveryId) return;
    const relay=getRelay();
    const d=relay.getFullDelivery?.({deliveryId})?.delivery;
    const key="room-"+hash([original.request,pid]);
    if (!d || d.mobileTurn || d.deliveryId!==deliveryId || d.fromHost!=="project-room" || d.idempotencyKey!==key ||
        d.targetHostId!=="antigravity" || !validRoomAddress(d.targetHostId,d.targetSessionId) ||
        keyOf(d.targetHostId,d.targetSessionId)!==pid || (!isVirtualWs(ws) && !d.workspaceDir) ||
        (!isVirtualWs(ws) && !sameWorkspace(d.workspaceDir, ws)) ||
        (d.deliveredToSessionId && d.deliveredToSessionId!==d.targetSessionId) ||
        (d.ackedSessionId && d.ackedSessionId!==d.targetSessionId) ||
        typeof d.message!=="string" || digest(d.message)!==d.messageSha256 ||
        proof(ws,d.workspaceDir || "",id,pid,key,d.messageSha256)!==link.deliveryProof) return;
    return d;
  }
  function linkedLetter(ws,records,id,p) {
    if (p?.hostId!=="antigravity") return;
    const original=records.find(r=>r.message?.id===id);
    const link=records.find(r=>r.messageId===id&&r.participantId===p.id&&r.deliveryProof);
    const d=verifiedLetter(ws,original,link);
    return d && d.targetSessionId===p.sid ? d : undefined;
  }
  function confirmLetter(ws,records,id,p,summary,explicit=false) {
    const d=linkedLetter(ws,records,id,p);
    if (!d) return;
    const automatic=d.autoRead || ["打开群聊自动已读","原会话已自动读过本条群消息","已送入对话上下文自动已读"].includes(d.ackEvidence);
    if (d.ackedAt || (d.ackStatus && d.ackStatus!=="unacked")) {
      if (!explicit || !automatic || d.ackStatus!=="acknowledged") return;
    }
    getRelay().ackDelivery({deliveryId:d.deliveryId,actor:p.hostId,sessionId:p.sid,workspaceDir:d.workspaceDir,
      messageSha256:d.messageSha256,requireSessionId:true,summary,
      ...(!explicit && ["打开群聊自动已读","原会话已自动读过本条群消息"].includes(summary) ? {autoRead:true} : {})});
  }
  // Expired membership gives no general reading rights. Verify both the
  // original addressee and the actual transport record before a late receipt.
  const recipientProof=(request,m,pid,deliveryId)=>hash([all,request,m.id,m.text,pid,deliveryId]);
  function receivedOriginal(records,id,p) {
    const original=records.find(r=>r.message?.id===id);
    if (!original?.request || original.message.kind!=="group" ||
        !original.message.targets?.some(t=>t.id===p.id)) return false;
    const link=records.find(r=>r.messageId===id && r.participantId===p.id && r.receipt?.deliveryId);
    const receipt=link?.receipt;
    if (!receipt || receipt.error || receipt.status==="发送失败" || receipt.status==="未确认") return false;
    if (link.recipientProof && link.recipientProof!==recipientProof(original.request,original.message,p.id,receipt.deliveryId)) return false;
    if (p.hostId==="antigravity") return !!linkedLetter(all,records,id,p);
    // Older records predate recipientProof. A delivery id reused by another
    // record cannot establish who received this specific message.
    return !!link.recipientProof || !records.some(r=>r!==link && r.receipt?.deliveryId===receipt.deliveryId);
  }
  const serviceSessions=async (fresh,lookup=false) => {
    if (!fresh && catalogCache && Date.now()<catalogCache.expires) return catalogCache.job;
    const codex=getCodex();
    // The absence of a local entry is known at construction. Never treat
    // failure to query an installed entry as an empty directory.
    const noCodex=!codex || codex.entryAvailable===false;
    const queryTimeout = Number.isFinite(hostQueryTimeoutMs) && hostQueryTimeoutMs > 0 ? hostQueryTimeoutMs : HOST_QUERY_TIMEOUT_MS;
    const job=Promise.all([
      cap(Promise.resolve().then(()=>noCodex?{sessions:[]}:codex.listCodexMobile({})), queryTimeout),
      ...["antigravity","dsh"].map(hostId=>cap(Promise.resolve().then(()=>
        getRelay().listAllSessions({hostId,...(lookup?{roomLookup:true}:{})} )), queryTimeout)),
    ]).then(groups=>{
      const hosts=[],missing=[],missingHosts=[],hostWarnings={};
      const hostLabels=["Codex","反重力","DSH"];
      const hostIds=["codex","antigravity","dsh"];
      for (const [i,r] of groups.entries()) {
        const hostId=hostIds[i];
        const label=hostLabels[i];
        const incomplete=!r || r.ok===false || !Array.isArray(r.sessions) || r.directoryComplete===false ||
            (Array.isArray(r.hosts) && r.hosts.some(h=>h?.warning || h?.directoryComplete===false));
        if (incomplete) {
          missing.push(label);
          missingHosts.push(hostId);
          hostWarnings[hostId]=!r
            ? `${label} 查询超时，暂仅标记该宿主告警，不影响其他宿主正常群聊。`
            : `${label} 目录未读完，请刷新后再发全群或点名该宿主成员。`;
        }
        if (r?.ok===false || !Array.isArray(r?.sessions)) continue;
        for (const x of r.sessions) {
          if (!x || typeof x!=="object" || typeof (x.id||x.sessionId)!=="string" ||
              (x.workspaceDir && typeof x.workspaceDir!=="string")) {
            if (!missing.includes(label)) missing.push(label);
            if (!missingHosts.includes(hostId)) missingHosts.push(hostId);
            if (!hostWarnings[hostId]) hostWarnings[hostId]=`${label} 目录存在异常条目，请刷新后再核对。`;
            continue;
          }
          hosts.push({...x,...(lookup?{reportedHost:x.reportedHost??x.hostId}:{}),hostId});
        }
      }
      if (noCodex) hosts.noCodex=true;
      if (missingHosts.length) {
        hosts.missingHosts=missingHosts;
        hosts.hostWarnings=hostWarnings;
      }
      if (missing.length) hosts.directoryWarning=missing.join("、")+" 目录未读完，请刷新后再发全群，或点名已核对的成员。";
      return hosts;
    });
    catalogCache=fresh?null:{job,expires:Date.now()+3200};
    if (!fresh) job.then(rows=>{
      if (rows.directoryWarning && catalogCache?.job===job) catalogCache=null;
    },()=>{if (catalogCache?.job===job) catalogCache=null;});
    return job;
  };
  const agentSessions=duringRead(()=>serviceSessions(true));
  async function mounts(onlyWorkspaceDirs = null) {
    const entries=[];
    const filterList = Array.isArray(onlyWorkspaceDirs) && onlyWorkspaceDirs.length ? onlyWorkspaceDirs : null;
    for (const p of projects()) {
      const ws=p.workspaceDir;
      if (filterList && !filterList.some(target => sameWorkspace(target, ws))) continue;
      const entry=await resolveProject(ws);
      if (!entry?.ok || !sameWorkspace(entry.workspaceDir, ws) || !entry.kernel) continue;
      const timeline=entry.kernel.getChassis?.()?.timeline;
      if (!timeline) continue;
      entries.push({...p,timeline,kernel:entry.kernel});
    }
    return entries;
  }
  const view = timeline => timeline.readView?.() ?? timeline.readAll();
  // Keep references to relevant events only while their exact immutable view
  // is alive. Never keep a roster, authority or a copy of delivery state.
  const projections=new WeakMap();
  function roomProjection(events,ws) {
    const cached=projections.get(events);
    if (sameWorkspace(cached?.workspaceDir, ws)) return cached;
    const records=[],participantEvents=[];
    for (const e of events) {
      const d=e?.data;
      if (d?.protocol===protocol) {
        if (!sharedRoomRow(e,ws) || !sharedRoomRow(d,ws) ||
            (d.message && !sharedRoomRow(d.message,ws)) || (d.receipt && !sharedRoomRow(d.receipt,ws))) {
          // A hidden record must not be rendered or grant membership. A
          // previously reserved request still cannot be dispatched twice.
          if (d.request) records.push({request:d.request});
          continue;
        }
        if (d.message && (!Array.isArray(d.message.targets) || d.message.targets.some(t=>!sharedRoomRow(t,ws)))) {
          const targets=Array.isArray(d.message.targets)?d.message.targets.filter(t=>sharedRoomRow(t,ws)):[];
          if(targets.length)records.push({...d,message:{...d.message,targets}});
          else if(d.request)records.push({request:d.request});
        } else records.push(d);
      } else if (d?.participantSessionId || d?.fromSessionId) participantEvents.push(e);
    }
    const result={workspaceDir:ws,records,participantEvents};
    if (Object.isFrozen(events)) projections.set(events,result);
    return result;
  }
  function capturePhysical(entries) {
    const relay=getRelay(),groups=relay.roomLetterGroups?.(entries.map(e=>e.workspaceDir));
    return entries.map(e=>{
      const events=view(e.timeline);
      const letters=groups ? groups.get(e.workspaceDir)||[] : relay.roomLetters(e.workspaceDir);
      return {...e,isCustomGroup:false,isVirtual:false,events,letters,...roomProjection(events,e.workspaceDir)};
    });
  }
  function attachVirtualRows(physicalRows, reg = registryStore.read(), { onlyVirtualWs = null } = {}) {
    const rows=[...physicalRows];
    const singleScope = typeof onlyVirtualWs === "string" && onlyVirtualWs ? onlyVirtualWs : "";
    for (const cg of reg.customGroups) {
      if (!cg || !isCustomGroupId(cg.id) || cg.dissolved) continue;
      if (singleScope && singleScope !== cg.id) continue;
      const tl=customTimeline(cg.id);
      const events=view(tl);
      rows.push({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,isVirtual:true,
        kind:"custom",createdAt:cg.createdAt||"",customGroup:cg,timeline:tl,events,letters:[],...roomProjection(events,cg.id)});
    }
    if (!singleScope || singleScope === all) {
      const events=view(globalTimeline);
      rows.push({workspaceDir:all,title:"全部活跃会话",active:false,isCustomGroup:false,isVirtual:true,
        timeline:globalTimeline,events,letters:[],...roomProjection(events,all)});
    }
    return { rows, reg };
  }
  function capture(entries, reg = registryStore.read(), { onlyVirtualWs = null } = {}) {
    return attachVirtualRows(capturePhysical(entries), reg, { onlyVirtualWs });
  }
  const sharedPhysicalRows=duringRead(async()=>capturePhysical(await mounts()));
  const sharedRows=async({ onlyVirtualWs = null } = {})=>attachVirtualRows(await sharedPhysicalRows(), registryStore.read(), { onlyVirtualWs });
  const agentMounts=duringRead(mounts);
  function index(captured,hosts) {
    const { rows, reg } = Array.isArray(captured) ? { rows: captured, reg: registryStore.read() } : captured;
    // A request owns its membership and mutable receipt view. Only the
    // unmodified input arrays can be shared by two simultaneous reads.
    const people=makePeople(),scopes=new Map();
    for (const entry of rows) {
      if (!entry.isVirtual) indexParticipants(entry.workspaceDir,entry,people);
      scopes.set(entry.workspaceDir,{...entry});
    }
    for (const s of hosts) {
      const sid = s.id || s.sessionId;
      const rawTitle = typeof s.title === "string" ? s.title.trim() : "";
      const sanitizedTitle = rawTitle
        ? sanitizeHumanSessionTitle(rawTitle, { hostId: s.hostId, workspaceDir: s.workspaceDir, sessionId: sid, exoHome })
        : "";
      const cleanTitle = sanitizedTitle && !isMachinePlaceholderLabel(sanitizedTitle) ? sanitizedTitle : "";
      const p=people.add(s.hostId,sid,s.workspaceDir,s.updatedAt,cleanTitle,
        /^(RUN_STATE_RUNNING|running|active|inProgress)$/i.test(s.runState || s.status||""));
      if (p && s.workspaceDir) p.nativeDir=s.workspaceDir;
      const rawRunState = String(s.runState || s.status || "").trim();
      if (p && rawRunState) p.runState = rawRunState;
      if (p && /^(RUN_STATE_RUNNING|running|active|inProgress)$/i.test(rawRunState)) p.busy=true;
      const rawActAt = s.updatedAt || s.lastActiveAt || s.updateTime || "";
      if (p && rawActAt && (!p.lastActiveAt || String(rawActAt) > p.lastActiveAt)) p.lastActiveAt = String(rawActAt);
      const rawStep = typeof s.currentStep === "string" && s.currentStep.trim()
        ? s.currentStep.trim()
        : (typeof s.statusText === "string" && s.statusText.trim()
          ? s.statusText.trim()
          : (typeof s.summary === "string" && s.summary.trim() ? s.summary.trim() : ""));
      if (p && rawStep) p.liveSummary = rawStep.replace(/\s+/g, " ").slice(0, 60);
      if (p && s.hostId==="dsh") p.canSend=true;
    }
    // A custom group's address book is not project membership. Restore the
    // routing hint without adding its old directory to any project's roster.
    for (const cg of reg.customGroups) {
      if (!cg || cg.dissolved || !Array.isArray(cg.members)) continue;
      for (const m of cg.members) {
        if (!m || !validRoomAddress(m.hostId, m.sid) || keyOf(m.hostId, m.sid) !== m.id) continue;
        const existing = people.map.get(m.id);
        if (existing) {
          if (m.workspaceDir) {
            if (!existing.workspaceDir) existing.workspaceDir = m.workspaceDir;
            if (!existing.nativeDir) existing.nativeDir = m.workspaceDir;
            if (!existing.projectName) existing.projectName = resolveHumanProjectName(m.workspaceDir, { exoHome });
          }
          if (existing.hostId === "antigravity" || existing.hostId === "dsh") existing.canSend = true;
          continue;
        }
        const rawStoredName = typeof m.name === "string" ? m.name.trim() : "";
        const storedClean = rawStoredName && !isMachinePlaceholderLabel(rawStoredName)
          ? rawStoredName.replace(/^(?:Codex|反重力|DSH)\s*·\s*/i, "").trim()
          : "";
        const cleanTitle = storedClean && !isMachinePlaceholderLabel(storedClean) ? storedClean : "";
        const p = people.add(m.hostId, m.sid, "", "", cleanTitle, false);
        if (p) {
          if (m.workspaceDir) {
            p.workspaceDir = m.workspaceDir;
            p.nativeDir = m.workspaceDir;
            p.projectName = resolveHumanProjectName(m.workspaceDir, { exoHome });
          }
          if (p.hostId === "antigravity" || p.hostId === "dsh") p.canSend = true;
        }
      }
    }
    for (const p of people.map.values()) {
      if (p.workspaceDir) {
        p.projectName = resolveHumanProjectName(p.workspaceDir, { exoHome });
      }
      p.name = formatReadableMemberName({ hostId: p.hostId, title: p.title, projectName: p.projectName });
    }
    for (const [ws,g] of scopes) {
      Object.assign(g,mergeParticipants(g.records,people,g.isVirtual?"":ws));
      g.kicked=new Set();
      g.kickedAt=new Map();
      g.muted=new Set();
      g.customActive=new Set();
      if (g.isCustomGroup) {
        for (const m of g.customGroup?.members || []) {
          if (!m?.id) continue;
          if (m.status==="active") g.customActive.add(m.id);
          else if (m.status==="kicked" || m.status==="left") {
            g.kicked.add(m.id);
            g.kickedAt.set(m.id,{at:m.updatedAt || "",afterInvite:m.removedAfterInvite});
          }
          if (m.muted===true) g.muted.add(m.id);
        }
      } else {
        const ov=registryStore.getOverride(reg, ws);
        for (const [pid, meta] of Object.entries(ov.kicked || {})) {
          g.kicked.add(pid);
          g.kickedAt.set(pid,{at:meta?.at || "",afterInvite:meta?.removedAfterInvite});
        }
        for (const [pid, flag] of Object.entries(ov.muted || {})) {
          if (flag===true) g.muted.add(pid);
        }
      }
      for (const [pid] of [...g.pending.entries()]) {
        if (!g.kicked.has(pid)) continue;
        const pAt = g.pendingAt?.get(pid) || "";
        const removal=g.kickedAt.get(pid);
        // New entries use log order even if removal and reinvitation share a millisecond.
        if (typeof removal.afterInvite==="string" ? removal.afterInvite===g.pending.get(pid)
          : !pAt || (removal.at && pAt<=removal.at)) g.pending.delete(pid);
      }
    }
    if (hosts.noCodex) for (const p of people.map.values()) {
      if (p.hostId==="codex") p.canSend=false;
    }
    return {people,scopes,reg};
  }

  function virtualLettersFor(g, scopes, people) {
    const ids=new Set(g.records.map(r=>r.receipt?.deliveryId).filter(Boolean));
    if (!ids.size) return [];
    const mounted=[...scopes.values()].filter(s=>!s.isVirtual);
    const found=mounted.flatMap(s=>s.letters).filter(d=>d.fromHost==="project-room" && ids.has(d.deliveryId));
    if (found.length>=ids.size) return found;
    const seen=new Set(found.map(d=>d.deliveryId));
    const mountedDirs=new Set(mounted.map(s=>scopeKey(s.workspaceDir)));
    const extraDirs=new Set();
    for (const p of people.map.values()) {
      const dir=p.nativeDir || p.workspaceDir;
      if (dir && !mountedDirs.has(scopeKey(dir))) extraDirs.add(dir);
    }
    const relay=getRelay();
    for (const dir of extraDirs) {
      for (const d of relay.roomLetters?.(dir) || []) {
        if (d.fromHost==="project-room" && ids.has(d.deliveryId) && !seen.has(d.deliveryId)) {
          seen.add(d.deliveryId);
          found.push(d);
        }
      }
    }
    const missing=g.records.filter(r=>r.deliveryProof && r.receipt?.deliveryId && !seen.has(r.receipt.deliveryId));
    if (missing.length) {
      const originals=new Map(g.records.filter(r=>r.message).map(r=>[r.message.id,r]));
      for (const link of missing) {
        const d=verifiedLetter(g.workspaceDir,originals.get(link.messageId),link);
        if (!d || seen.has(d.deliveryId)) continue;
        seen.add(d.deliveryId);
        found.push(d);
      }
    }
    return found;
  }

  function markJoinedInRegistry(g, p) {
    if (!p?.id) return Promise.resolve();
    const targetWs=g.workspaceDir;
    // A slow transport may finish after the invitee opened the original and
    // the owner removed them. Only undo the removal this invitation observed.
    const removal=g.kickedAt.get(p.id);
    const canRestore=(at,afterInvite)=>removal && removal.at===(at || "") && removal.afterInvite===afterInvite;
    return registryStore.update(reg => {
      const ts=now();
      let changed=false;
      if (isCustomGroupId(targetWs)) {
        const cg=reg.customGroups.find(x=>x && x.id===targetWs && !x.dissolved);
        if (cg) {
          if (!Array.isArray(cg.members)) cg.members=[];
          const existing=cg.members.find(m=>m.id===p.id);
          if (existing) {
            if (existing.status!=="active") {
              if (!canRestore(existing.updatedAt,existing.removedAfterInvite)) return false;
              existing.status="active";
              delete existing.removedAfterInvite;
              existing.updatedAt=ts;
              changed=true;
            }
          } else {
            cg.members.push({
              id:p.id, hostId:p.hostId, sid:p.sid,
              workspaceDir:p.nativeDir||p.workspaceDir||"",
              name:p.name||p.id, status:"active", muted:false,
              joinedAt:ts, updatedAt:ts,
            });
            changed=true;
          }
          if (changed) cg.updatedAt=ts;
        }
      } else {
        const key=scopeKey(targetWs);
        const ov=reg.scopeOverrides[key] || (key!==targetWs ? reg.scopeOverrides[targetWs] : null);
        if (ov?.kicked && Object.hasOwn(ov.kicked, p.id)) {
          const revoked=ov.kicked[p.id];
          if (!canRestore(revoked?.at,revoked?.removedAfterInvite)) return false;
          delete ov.kicked[p.id];
          changed=true;
        }
      }
      return changed;
    });
  }

  const receiver=duringRead(async()=>{
    const [base,rows]=await Promise.all([getRelay().receiver(),sharedRows()]);
    const {people}=index(rows,[]);
    return {...base,sessions:[...people.map.values()].filter(p=>p.hostId==="antigravity" && p.workspaceDir)
      .sort(byName).map(p=>({id:p.sid,sessionId:p.sid,hostId:p.hostId,title:p.title||p.name,workspaceDir:p.workspaceDir,
        updatedAt:p.last||"",runState:"RUN_STATE_UNKNOWN",source:"project-receipt"}))};
  });

  async function run(input={},paired={}) {
    if (!input || typeof input!=="object" || Array.isArray(input) || Object.keys(input).some(k=>!fields.has(k))) return err("群聊参数无效",400);
    if (Object.hasOwn(input,"roomId")) {
      if (typeof input.roomId !== "string" || !input.roomId.trim()) return err("群聊 roomId 参数无效",400);
      if (input.workspaceDir !== undefined && input.workspaceDir !== input.roomId) return err("roomId 与 workspaceDir 不一致",400);
      input = { ...input, workspaceDir: input.roomId.trim() };
    }
    const {action,actor,sessionId}=input;
    let ws=input.workspaceDir;
    const bySenderRequest=Object.hasOwn(input,"sentRequestId");
    if (bySenderRequest && (action!=="history" || !idOk(input.sentRequestId) ||
      input.messageId!==undefined || input.cursor!==undefined || input.requestId!==undefined))
      return err("查询已发记录请只给原发送编号。",400);
    const linked=["threadId","refMessageId","refVersionId","placement"].some(k=>Object.hasOwn(input,k));
    if (linked && action!=="send") return err("讨论和版本只能随群消息提交。",400);
    if (Object.hasOwn(input,"refMessageId")) {
      if (!idOk(input.refMessageId) || input.replyTo!==undefined && input.replyTo!==input.refMessageId)
        return err("原话与回复对象不一致。",400);
      input={...input,replyTo:input.refMessageId};
    }
    const agent=actor!==undefined||sessionId!==undefined;
    const trustedReadOnlyObserver = Boolean(
      agent
      && paired?.trustedReadOnlyObserver === true
      && !paired.deviceId
      && (action === "history" || action === "context")
      && canObserveProject(actor)
      && (sessionId === undefined || sessionId === null || sessionId === ""),
    );
    if (agent && !trustedReadOnlyObserver && (paired.deviceId || !validRoomAddress(actor,sessionId)))
      return err("只接受原会话或已配对机主身份。",403);
    const owner=!agent;
    const me=trustedReadOnlyObserver ? "" : (agent?keyOf(actor,sessionId):"owner");
    let pins=null;
    if (input.recipientRefs!==undefined) {
      if (!owner || !["send","join"].includes(action)) return err("收件标记只用于机主确认的发送或邀请。",403);
      const refs=input.recipientRefs;
      if (!refs || typeof refs!=="object" || Array.isArray(refs)) return changedTarget();
      pins=Object.keys(refs).sort().map(id=>[id,refs[id]]);
      if (!pins.length || pins.length>100 || pins.some(([id,ref])=>!/^p-[a-f0-9]{22}$/.test(id) ||
        typeof ref!=="string" || !/^[a-f0-9]{32}$/.test(ref))) return changedTarget();
    }
    if (action==="conversation" && !owner) return err("请由机主打开成员私聊。",403);
    if (action==="pending" && (!agent || trustedReadOnlyObserver || !me)) return err("待回复列表只限已加入的原会话查询。",403);
    const groupMgmtActions=["create_group","kick","mute_member","rename_group","dissolve_group"];
    if (groupMgmtActions.includes(action) && !owner) return err("群管理操作仅限机主执行。",403);
    if (!["projects","pending","history","context","conversation","join","send","ack","status",...groupMgmtActions].includes(action))
      return err("未知群操作",400);
    if (action==="projects" && owner && input.summary!=="overview") {
      const reg=registryStore.read();
      const customItems=reg.customGroups
        .filter(cg=>cg && isCustomGroupId(cg.id) && !cg.dissolved)
        .map(cg=>({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,kind:"custom",createdAt:cg.createdAt||""}));
      return {ok:true,projects:[{workspaceDir:all,title:"全部活跃会话",active:false},...customItems,...projects()]};
    }
    const reading=["projects","pending","history","context"].includes(action);
    const customPre = customRoomScope(input);
    const explicitSingleScope = Boolean(ws && typeof ws === "string" && action !== "projects" && action !== "create_group");
    const singlePhysicalOnly = Boolean(
      explicitSingleScope &&
      !isVirtualWs(ws) &&
      agent &&
      !customPre &&
      ["history", "context", "send", "ack", "status", "pending"].includes(action),
    );
    const onlyVirtualWs = explicitSingleScope ? ws : null;
    const [hosts,entries]=reading
      ? await Promise.all([
          agent?agentSessions():serviceSessions(false),
          singlePhysicalOnly
            ? mounts([ws])
            : (agent ? agentMounts() : sharedRows({ onlyVirtualWs })),
        ])
      : [
          await serviceSessions(true,action==="conversation"),
          singlePhysicalOnly ? await mounts([ws]) : await mounts(),
        ];
    // For writes, take a fresh snapshot after asynchronous discovery. There
    // is no await between this point and the reservation of a new message.
    // An owner may have removed this session while its host lookup waited.
    const capturedData = reading && !agent && !singlePhysicalOnly
      ? entries
      : capture(entries, registryStore.read(), { onlyVirtualWs });
    const {people,scopes,reg}=index(capturedData,hosts);
    const isMuted=(g,pid)=>Boolean(g?.muted?.has(pid));
    const member=(g,p)=>{
      if (!p || g.kicked.has(p.id) || g.pending.has(p.id)) return false;
      if (g.isCustomGroup) return g.customActive.has(p.id) || g.explicit.has(p.id);
      return g.explicit.has(p.id) || (g.workspaceDir===all ? p.active :
        p.dirs.has(g.workspaceDir) || [...p.dirs].some(dir=>sameWorkspace(dir,g.workspaceDir)));
    };
    const appendSystem=(timeline,title,text,targetWs)=>{
      const sysMsg={id:"room-"+randomUUID(),at:now(),from:"系统",fromId:"system",kind:"system",title,broadcast:false,text,targets:[]};
      timeline.append({kind:"sync",actor:"human",topic:"project-room",summary:text,data:{protocol,message:sysMsg}});
      if (targetWs) notifyRoom(targetWs, title);
      return sysMsg;
    };
    if (action==="create_group") {
      if (!good(input.title,80)) return err("请输入 1 到 80 字的群名称。",400);
      if (input.requestId!==undefined && !idOk(input.requestId)) return err("群聊请求号无效。",400);
      const rawIds=input.memberIds===undefined ? [] : input.memberIds;
      if (!Array.isArray(rawIds) || rawIds.length>100 || rawIds.some(x=>!idOk(x)))
        return err("请核对所选成员名单。",400);
      const uniqueIds=[...new Set(rawIds)];
      const selectedPeople=uniqueIds.map(id=>people.map.get(id));
      if (selectedPeople.some(p=>!p)) return err("部分所选会话已不在当前目录，请刷新后重试。",400);
      const cleanTitle=input.title.trim();
      const { result: created } = await registryStore.update(freshReg => {
        if (input.requestId) {
          const existing=freshReg.customGroups.find(cg=>cg && !cg.dissolved && cg.createRequestId===input.requestId);
          if (existing) return { replay: true, group: existing };
        }
        let groupId="group-"+randomBytes(4).toString("hex");
        while (freshReg.customGroups.some(cg=>cg?.id===groupId)) groupId="group-"+randomBytes(4).toString("hex");
        const ts=now();
        const group={
          id:groupId,title:cleanTitle,createdAt:ts,updatedAt:ts,dissolved:false,
          ...(input.requestId?{createRequestId:input.requestId}:{}),
          members:selectedPeople.map(p=>({
            id:p.id,hostId:p.hostId,sid:p.sid,workspaceDir:p.nativeDir||p.workspaceDir||"",
            name:p.name,status:"active",muted:false,joinedAt:ts,updatedAt:ts,
          })),
        };
        freshReg.customGroups.push(group);
        return { replay: false, group };
      });
      if (created.replay) return {ok:true,replay:true,workspaceDir:created.group.id,group:created.group};
      const group=created.group;
      const groupId=group.id;
      const message=appendSystem(customTimeline(groupId),"创建群聊",
        "创建了群聊「"+cleanTitle+"」，拉入 "+group.members.length+" 位成员",groupId);
      notifyRoom(groupId, "create_group");
      return {ok:true,workspaceDir:groupId,group,message};
    }
    if (action==="rename_group") {
      if (!isCustomGroupId(ws)) return err("只能修改自建群聊的名称。",400);
      if (!good(input.title,80)) return err("请输入 1 到 80 字的群名称。",400);
      const cleanTitle=input.title.trim();
      const { result: cg } = await registryStore.update(freshReg => {
        const hit=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
        if (!hit) return false;
        hit.title=cleanTitle;
        hit.updatedAt=now();
        return hit;
      });
      if (!cg) return err("该自建群聊不存在或已解散。",404);
      const message=appendSystem(customTimeline(cg.id),"群名变更","将群名称修改为「"+cleanTitle+"」",cg.id);
      notifyRoom(cg.id, "rename_group");
      return {ok:true,workspaceDir:cg.id,title:cleanTitle,group:cg,message};
    }
    if (action==="dissolve_group") {
      if (!isCustomGroupId(ws)) return err("只能解散自建群聊。",400);
      const { result: cg } = await registryStore.update(freshReg => {
        const hit=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
        if (!hit) return false;
        hit.dissolved=true;
        hit.updatedAt=now();
        return hit;
      });
      if (!cg) return err("该自建群聊不存在或已解散。",404);
      const message=appendSystem(customTimeline(cg.id),"群聊解散","已解散群聊「"+(cg.title||cg.id)+"」",cg.id);
      notifyRoom(cg.id, "dissolve_group");
      return {ok:true,workspaceDir:cg.id,dissolved:true,message};
    }
    if (action==="projects") {
      if (agent) return {ok:true,guide:enterProject,projects:[...scopes.values()].filter(g=>member(g,people.map.get(me)))
        .map(({workspaceDir,title,active,isCustomGroup})=>({workspaceDir,title,active,
          ...(isCustomGroup?{isCustomGroup:true,kind:"custom"}:{})}))};
      const customItems=reg.customGroups
        .filter(cg=>cg && isCustomGroupId(cg.id) && !cg.dissolved)
        .map(cg=>({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,kind:"custom",createdAt:cg.createdAt||""}));
      const baseList=[{workspaceDir:all,title:"全部活跃会话",active:false},...customItems,...projects()];
      const confirmedStatus=s=>["已回复","已签收","处理中","已完成"].includes(s);
      const overviewProjects=baseList.map(item=>{
        const g=scopes.get(item.workspaceDir);
        if (!g) return {...item,memberCount:0,activeCount:0,unreadCount:0,pendingInvitationsCount:0,messageCount:0,lastAt:"",lastFrom:"",lastPreview:""};
        const isVirtual=Boolean(g.isVirtual);
        const gMembers=[...people.map.values()].filter(p=>member(g,p));
        const { ownerMap: scopeOwnerNames } = buildScopeNameMaps(gMembers, people);
        const feedLetters=isVirtual ? virtualLettersFor(g,scopes,people) : g.letters;
        const feed=makeFeed({workspaceDir:g.workspaceDir,events:isVirtual?[]:g.events,letters:feedLetters,people,roomEvents:g.records,displayNames:scopeOwnerNames});
        let unreadCount=0;
        for (const m of feed) {
          if (m.kind!=="group" && m.kind!=="join") continue;
          for (const t of m.targets || []) {
            const read=t.readConfirmed===true || (t.readConfirmed===undefined && confirmedStatus(t.status));
            if (!read) unreadCount++;
          }
        }
        const last=feed.at(-1);
        return {...item,memberCount:gMembers.length,activeCount:gMembers.filter(p=>p.active).length,
          unreadCount,pendingInvitationsCount:g.pending.size,messageCount:feed.length,
          lastAt:last?.at || "",lastFrom:last?.from || "",
          lastPreview:last?.text ? String(last.text).replace(/\s+/g," ").trim().slice(0,64) : ""};
      });
      const allPeopleList=[...people.map.values()].sort(byName);
      const globalOwnerNames=buildDisambiguatedNames(allPeopleList, { mode: "owner" });
      const directory=allPeopleList.map(p=>({
        ...ownerPerson(p, globalOwnerNames),workspaceDir:p.workspaceDir || "",lastAt:p.last || "",
        roomIds:[...scopes.values()].filter(g=>member(g,p)).map(g=>g.workspaceDir),
      }));
      return {ok:true,projects:overviewProjects,directory,
        ...(hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning,
          ...(hosts.missingHosts?.length?{missingHosts:hosts.missingHosts}:{}),
          ...(hosts.hostWarnings?{hostWarnings:hosts.hostWarnings}:{})} : {})};
    }
    const collectPending = (filterWs = "", maxLimit = 20) => {
      const selfPerson = people.map.get(me);
      const collected = [];
      let seq = 0;
      const targetScopes = filterWs
        ? (scopes.has(filterWs) ? [[filterWs, scopes.get(filterWs)]] : [])
        : [...scopes.entries()];
      for (const [scopeWs, sc] of targetScopes) {
        const isMember = member(sc, selfPerson);
        const pendingInviteId = sc.pending.get(me);
        if (!isMember && !pendingInviteId) continue;
        const isVirtualScope = Boolean(sc.isVirtual);
        const scopeLetters = isVirtualScope ? virtualLettersFor(sc, scopes, people) : sc.letters;
        const scopeMembers = [...people.map.values()].filter(p => member(sc, p));
        const { sharedMap } = buildScopeNameMaps(scopeMembers, people);
        const rawFeed = makeFeed({
          workspaceDir: scopeWs,
          events: isVirtualScope ? [] : sc.events,
          letters: scopeLetters,
          people,
          roomEvents: sc.records,
          displayNames: sharedMap,
        });
        const repliedIds = new Set();
        for (const r of rawFeed) {
          if (r.kind === "group" && r.fromId === me && r.replyTo) repliedIds.add(r.replyTo);
        }
        const roomTitle = scopeWs === all
          ? "总群"
          : (sc.title || (scopeWs ? basename(scopeWs) : "项目群"));
        for (const rawMsg of rawFeed) {
          seq += 1;
          if (rawMsg.kind !== "group" && rawMsg.kind !== "join") continue;
          if (rawMsg.fromId === me) continue;
          if (!isMember && rawMsg.id !== pendingInviteId) continue;
          const slot = Array.isArray(rawMsg.targets) ? rawMsg.targets.find(t => t.id === me) : null;
          if (!slot || slot.status === "发送失败") continue;
          const safeMsg = sharedMessage(rawMsg, people, sharedMap);
          const replied = repliedIds.has(rawMsg.id) || slot.status === "已回复";
          const flatText = String(safeMsg.text || "").replace(/\s+/g, " ").trim();
          const preview = flatText.length > 80 ? flatText.slice(0, 79).trimEnd() + "…" : flatText;
          collected.push({
            messageId: rawMsg.id,
            workspaceDir: scopeWs,
            roomTitle,
            from: safeMsg.from || "成员",
            fromId: rawMsg.fromId || "",
            at: rawMsg.at || "",
            kind: rawMsg.kind,
            preview,
            status: slot.status || "",
            replied,
            _seq: seq,
          });
        }
      }
      collected.sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")) || b._seq - a._seq);
      const items = collected.slice(0, maxLimit).map(({ _seq, ...item }, i) => ({
        index: i + 1,
        ...item,
      }));
      const unrepliedCount = collected.filter(x => !x.replied).length;
      return { items, totalCount: collected.length, unrepliedCount };
    };
    if (action==="pending") {
      if (input.limit !== undefined && (!Number.isInteger(input.limit) || input.limit < 1 || input.limit > 50)) {
        return err("limit 须为 1 至 50 之间的正整数。", 400);
      }
      if (ws) {
        const scoped = scopes.get(ws);
        if (!scoped) return err("请明确选择已挂载的项目或总群。", 404);
        if (!member(scoped, people.map.get(me)) && !scoped.pending.has(me)) {
          return err("当前原会话未加入该群。", 403);
        }
      }
      const { items, totalCount, unrepliedCount } = collectPending(ws || "", input.limit ?? 20);
      return { ok: true, count: items.length, totalCount, unrepliedCount, items };
    }
    if (action==="send" && agent && !trustedReadOnlyObserver && !input.replyTo &&
        (input.index !== undefined || (!ws && input.autoReplyTarget === true))) {
      if (input.index !== undefined && (!Number.isInteger(input.index) || input.index < 1 || input.index > 50)) {
        return err("index 须为 1 至 50 之间的正整数。", 400);
      }
      if (ws) {
        const scoped = scopes.get(ws);
        if (!scoped) return err("请明确选择已挂载的项目或总群。", 404);
        if (!member(scoped, people.map.get(me)) && !scoped.pending.has(me)) {
          return err("当前原会话未加入该群。", 403);
        }
      }
      const wantedIndex = input.index ?? 1;
      const { items } = collectPending(ws || "", Math.max(20, wantedIndex));
      const picked = items[wantedIndex - 1];
      if (!picked) {
        return err(
          items.length === 0
            ? "当前会话暂无待回复的群聊来信，请显式指定 workspaceDir 或 replyTo。"
            : `待回复列表共有 ${items.length} 条，未找到第 ${wantedIndex} 条，请先用 pending 查看编号。`,
          404,
        );
      }
      ws = picked.workspaceDir;
      input = { ...input, workspaceDir: ws, replyTo: picked.messageId };
    }
    if (!ws && bySenderRequest && action === "history") {
      const matchedScopes = [];
      for (const [scopeWs, sc] of scopes) {
        if (agent && !trustedReadOnlyObserver && !member(sc, people.map.get(me))) continue;
        const reqHash = hash([me, paired.deviceId || "", scopeWs, input.sentRequestId]);
        if (sc.records.some(r => r.request === reqHash && r.message?.fromId === me && r.message.kind === "group")) {
          matchedScopes.push(scopeWs);
        }
      }
      if (matchedScopes.length === 1) ws = matchedScopes[0];
    }
    if (!ws && (input.replyTo || input.messageId) && ["send","history","ack"].includes(action)) {
      const probeId = input.replyTo || input.messageId;
      for (const [scopeWs, sc] of scopes) {
        if (agent && !trustedReadOnlyObserver && !member(sc, people.map.get(me))) continue;
        if (sc.records.some(r => r?.message?.id === probeId)) {
          ws = scopeWs;
          break;
        }
      }
    }
    const g=scopes.get(ws),global=ws===all,isCustom=Boolean(g?.isCustomGroup),isVirtual=global||isCustom;
    if (!g) return err("请明确选择已挂载的项目或总群。",404);
    if (action==="kick") {
      if (!idOk(input.participantId)) return err("请指定要移出的成员。",400);
      const target=people.map.get(input.participantId);
      if (!target || !member(g,target)) return err("该成员当前不在本群中。",404);
      const removedAfterInvite=g.records.findLast(r=>r.message?.kind==="join" &&
        r.message.targets.some(t=>t.id===target.id))?.message.id || "";
      const { result: okKick } = await registryStore.update(freshReg => {
        const ts=now();
        if (isCustom) {
          const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
          if (!cg) return false;
          if (!Array.isArray(cg.members)) cg.members=[];
          const existing=cg.members.find(m=>m.id===target.id);
          if (existing) {
            existing.status="kicked";
            existing.updatedAt=ts;
            existing.removedAfterInvite=removedAfterInvite;
          } else {
            cg.members.push({
              id:target.id,hostId:target.hostId,sid:target.sid,workspaceDir:target.nativeDir||target.workspaceDir||"",
              name:target.name,status:"kicked",muted:false,joinedAt:ts,updatedAt:ts,removedAfterInvite,
            });
          }
          cg.updatedAt=ts;
        } else {
          const ov=registryStore.ensureOverride(freshReg, ws);
          ov.kicked[target.id]={at:ts,removedAfterInvite,...(good(input.reason,200)?{reason:input.reason.trim()}:{})};
        }
        return true;
      });
      if (!okKick) return err("该自建群聊不存在或已解散。",404);
      const kickMembers = [...people.map.values()].filter(p => member(g, p));
      const { sharedMap: kickSharedMap } = buildScopeNameMaps(kickMembers, people);
      const message=appendSystem(g.timeline,"成员变动","已将 "+roomPerson(target, kickSharedMap).name+" 移出群聊",ws);
      notifyRoom(ws, "kick");
      return {ok:true,workspaceDir:ws,participantId:target.id,kicked:true,message};
    }
    if (action==="mute_member") {
      if (!idOk(input.participantId) || typeof input.muted!=="boolean")
        return err("请指定成员和免打扰开关状态。",400);
      const target=people.map.get(input.participantId);
      if (!target || !member(g,target)) return err("该成员当前不在本群中。",404);
      const { result: okMute } = await registryStore.update(freshReg => {
        const ts=now();
        if (isCustom) {
          const cg=freshReg.customGroups.find(x=>x && x.id===ws && !x.dissolved);
          if (!cg) return false;
          if (!Array.isArray(cg.members)) cg.members=[];
          const existing=cg.members.find(m=>m.id===target.id);
          if (existing) {
            existing.muted=input.muted;
            existing.updatedAt=ts;
          } else {
            cg.members.push({
              id:target.id,hostId:target.hostId,sid:target.sid,workspaceDir:target.nativeDir||target.workspaceDir||"",
              name:target.name,status:"active",muted:input.muted,joinedAt:ts,updatedAt:ts,
            });
          }
          cg.updatedAt=ts;
        } else {
          const ov=registryStore.ensureOverride(freshReg, ws);
          if (input.muted) ov.muted[target.id]=true;
          else delete ov.muted[target.id];
        }
        return true;
      });
      if (!okMute) return err("该自建群聊不存在或已解散。",404);
      notifyRoom(ws, "mute_member");
      return {ok:true,workspaceDir:ws,participantId:target.id,muted:input.muted};
    }
    const custom=customRoomScope(input);
    if (trustedReadOnlyObserver && (isVirtual || bySenderRequest))
      return err("请在已加入的原会话查看对应群组或本人已发记录。",403);
    if (custom) {
      const source=scopes.get(custom.project);
      if (!agent || trustedReadOnlyObserver || !isCustom || !source || source.isVirtual ||
          !member(source,people.map.get(me)) || !member(g,people.map.get(me)))
        return err("本次点名入口需要原会话同时属于所选项目和自建群。请核对本人群列表。",403);
    }
    if (isVirtual) {
      // Global and custom-group messages may be delivered via the recipient's own workspace.
      // Only their linked receipts are visible, never that project's feed.
      g.letters=virtualLettersFor(g,scopes,people);
    }
    const invite=me ? g.pending.get(me) : undefined;
    // A fast or late recipient can inspect and sign its own invitation. It
    // does not receive later broadcasts until delivery has been confirmed.
    const followUp=invite && ((action==="history" && !bySenderRequest && input.cursor===undefined &&
      (input.messageId===undefined || input.messageId===invite)) || (action==="ack" && input.messageId===invite) ||
      (action==="send" && !linked && input.replyTo===invite));
    const outsider=agent&&!trustedReadOnlyObserver&&!followUp&&!member(g,people.map.get(me));
    // Recipients may age out while an insert is in flight. The original
    // target list grants access to that item alone, never to a newer feed.
    const detached=outsider && global && !g.kicked.has(me) && !invite && (action==="ack"||action==="history") &&
      idOk(input.messageId) && receivedOriginal(g.records,input.messageId,{id:me,hostId:actor,sid:sessionId});
    if (outsider && !detached) return err("当前原会话未加入该群。"+(invite ?
      "请先用 history 只打开给本人的邀请原件。" : isVirtual || g.kicked.has(me) ?
      "请由机主邀请本会话加入。" : enterProject),403);
    // Preserve the resident host's read-only project view, without granting
    // access to room transcripts, letters, contacts or participant receipts.
    const members=[...people.map.values()].filter(p=>member(g,p)).sort(byName);
    const { ownerMap: ownerNameMap, sharedMap: sharedNameMap } = buildScopeNameMaps(members, people);
    const full=makeFeed({workspaceDir:ws,events:isVirtual?[]:g.events,
      letters:trustedReadOnlyObserver?[]:g.letters,people,roomEvents:trustedReadOnlyObserver?[]:g.records,
      displayNames:ownerNameMap});
    for (const m of full) {
      const version=submittedVersion(m);
      if (version) m.refVersionId=version;
      if (m.threadId && (m.threadPlacement==="thread" || m.threadPlacement==="main")) m.visibility=m.threadPlacement;
    }
    const sharedMembers=trustedReadOnlyObserver?[]:members.map(p=>roomPerson(p, sharedNameMap));
    if (custom) input={...input,...custom.bind({readAll:()=>g.events})};
    const direct=agent&&!trustedReadOnlyObserver?addressing(input,me,members,
      (!isVirtual || !!custom)&&!followUp&&!detached&&!hosts.directoryWarning):null;
    // Never downgrade an addressed send to a shared post if an intermediate
    // adapter dropped its non-serializable participant capability.
    if (Object.hasOwn(input,"requireAddressed") && (action!=="send" || input.requireAddressed!==true || !direct?.selections?.length))
      return err("未核对到本人点名权限，未发送。请回到原会话重新查看群成员。",403);
    const workByParticipant = extractWorkDeclarations(trustedReadOnlyObserver ? [] : g.records);
    const activeWorkEntry = pid => {
      const w = workByParticipant.get(pid);
      if (!w || w.done || w.scope === "done") return null;
      const updatedMs = Date.parse(w.updatedAt || w.startedAt || "") || 0;
      if (updatedMs > 0 && (Date.now() - updatedMs) > WORK_ACTIVE_TTL_MS) return null;
      return w;
    };
    const fullById = owner ? new Map() : null;
    const ownerRepliedTo = owner ? new Set() : null;
    const lastNonSystemByFrom = owner ? new Map() : null;
    const replyDurationsByFrom = owner ? new Map() : null;
    if (owner) {
      for (const m of full) {
        if (m?.id) fullById.set(m.id, m);
        if (m?.fromId === "owner" && m.replyTo) ownerRepliedTo.add(m.replyTo);
        if (m?.fromId && m.kind !== "system") lastNonSystemByFrom.set(m.fromId, m);
      }
      for (const replyMsg of full) {
        if (!replyMsg?.fromId || !replyMsg.replyTo || !replyMsg.at) continue;
        const orig = fullById.get(replyMsg.replyTo);
        if (!orig?.at) continue;
        const sec = Math.round((Date.parse(replyMsg.at) - Date.parse(orig.at)) / 1000);
        if (Number.isFinite(sec) && sec > 0 && sec <= 1800) {
          let list = replyDurationsByFrom.get(replyMsg.fromId);
          if (!list) {
            list = [];
            replyDurationsByFrom.set(replyMsg.fromId, list);
          }
          list.push(sec);
        }
      }
    }
    const ownerView=p=>{
      const lastMsg = lastNonSystemByFrom?.get(p.id);
      const waitingOwner = Boolean(lastMsg?.needsHuman && !ownerRepliedTo?.has(lastMsg.id));
      const declared = activeWorkEntry(p.id);
      const effectiveBusy = Boolean(p.busy || declared);
      const liveState = waitingOwner ? "waiting" : (effectiveBusy ? "working" : (p.active ? "replied" : "offline"));
      // Empirical reply duration from real past turns in this room (never fabricated)
      const replyDurations = replyDurationsByFrom?.get(p.id);
      let typicalReplySec = null;
      if (replyDurations?.length) {
        replyDurations.sort((a, b) => a - b);
        typicalReplySec = replyDurations[Math.floor(replyDurations.length / 2)];
      }
      let activityText = "";
      if (waitingOwner) activityText = "停下来等你指示";
      else if (declared) {
        activityText = `[${declared.scopeLabel}${declared.etaText ? " · " + declared.etaText : ""}] ${declared.task}`;
      } else if (p.busy) {
        activityText = p.liveSummary
          ? p.liveSummary
          : (p.projectName ? ("正在「" + p.projectName + "」处理任务") : "正在运行处理任务");
      } else if (lastMsg?.milestone) activityText = "刚汇报：" + String(lastMsg.milestone).slice(0, 22);
      else if (p.active) activityText = lastMsg?.text ? ("活跃 · 最近发过：" + String(lastMsg.text).replace(/\s+/g, " ").slice(0, 20)) : "在线空闲";
      else activityText = "当前闲置";
      const candidateTimes = [p.lastActiveAt, declared?.updatedAt, lastMsg?.at, p.last, p.at].filter(Boolean);
      candidateTimes.sort();
      const lastActiveAt = candidateTimes.at(-1) || "";
      return {
        ...ownerPerson(p, ownerNameMap),
        muted: isMuted(g, p.id),
        busy: effectiveBusy,
        runState: effectiveBusy ? "RUN_STATE_RUNNING" : (p.runState || "RUN_STATE_UNKNOWN"),
        liveState,
        activityText,
        ...(declared ? { workDeclaration: declared } : {}),
        ...(lastActiveAt ? { lastActiveAt } : {}),
        ...(typicalReplySec != null ? { typicalReplySec } : {}),
        recipientRef: recipientRef(ws, p),
      };
    };
    const activeWork = trustedReadOnlyObserver ? [] : members
      .map(p => {
        const w = activeWorkEntry(p.id);
        if (!w) return null;
        const display = owner ? ownerPerson(p, ownerNameMap) : roomPerson(p, sharedNameMap);
        return { ...w, name: display.name, hostId: p.hostId };
      })
      .filter(Boolean);
    const participants=owner?members.map(ownerView):direct?sharedMembers.map(p=>{
      if (p.id===me) return {...p,self:true};
      const address=direct.address(p.id), last=address?direct.prior(p.id):null;
      return address?{...p,address,
        ...(people.map.get(p.id)?.busy?{busy:true}:{}),
        ...(last?{recentUnconfirmed:last,attentionNote:"前件尚未签收，确有不同的新任务再明确提醒。"}:{})}:p;
    }):sharedMembers;
    if (action==="conversation") return roomConversation(input,{owner,members,hosts,messages:full,workspaceDir:ws,scopes});
    let shared;
    const sharedMessages=()=>shared??=full.map(m=>sharedMessage(m,people,sharedNameMap));
    const messages=owner?full:sharedMessages();
    const context=()=>buildRoomContext({title:g.title,workspaceDir:ws,messages:sharedMessages(),participants:sharedMembers,
      events:isVirtual?[]:g.events,state:isVirtual?null:g.kernel.getState(),global,customGroup:isCustom,
      computeBrief:typeof getComputeBrief==="function"?getComputeBrief():""});
    for (const m of messages) {
      m.self=m.fromId===me;
      if (!m.targets.length) m.broadcast=false;
      for (const t of m.targets) {
        if (t.readConfirmed===undefined) t.readConfirmed=["已回复","已签收","已读","处理中","已完成"].includes(t.status);
      }
    }
    const syncCodexRoomClaim = (personObj, messageIds, state, by) => {
      if (!personObj || personObj.hostId !== "codex" || !personObj.sid) return;
      const eIds = (Array.isArray(messageIds) ? messageIds : [messageIds]).filter(Boolean);
      if (!eIds.length) return;
      const eSet = new Set(eIds);
      const dIds = [];
      for (const r of g.records || []) {
        if (r?.participantId === personObj.id && r.messageId && eSet.has(r.messageId) && r.receipt?.deliveryId) {
          dIds.push(r.receipt.deliveryId);
        }
      }
      const payload = { sessionId: personObj.sid, deliveryIds: dIds, eventIds: eIds, roomId: ws, state, by };
      const codexApi = getCodex?.();
      if (typeof codexApi?.markCodexRoomConsumed === "function") {
        codexApi.markCodexRoomConsumed(payload);
      } else {
        try { markConsumedByRoom(exoHome, payload); } catch {}
      }
    };
    // Only originals actually returned by history are opened here. The context
    // digest is clipped, and posting a message does not open the backlog.
    const autoMarkRead = async (targetMessages) => {
      if (!agent || trustedReadOnlyObserver || !me || !Array.isArray(targetMessages)) return;
      const selfPerson = people.map.get(me) || { hostId: actor, sid: sessionId, id: me };
      let markedAny = false;
      const readEventIds = [];
      for (const m of targetMessages) {
        const t = m?.targets?.find(x => x.id === me);
        if (!t) continue;
        readEventIds.push(m.id);
        if (t.readConfirmed) continue;
        const ts = now();
        try {
          g.timeline.append({
            kind: "sync",
            actor,
            topic: "project-room",
            summary: "已读",
            data: {
              protocol,
              messageId: m.id,
              participantId: me,
              ...(detached ? { detachedReceipt: true } : {}),
              receipt: { status: "已读", readConfirmed: true, at: ts, autoRead: true },
            },
          });
          if (m.kind === "join" && m.id===invite) await markJoinedInRegistry(g, selfPerson);
          confirmLetter(ws, g.records, m.id, selfPerson, "打开群聊自动已读");
          t.status = "已读";
          t.readConfirmed = true;
          t.autoRead = true;
          t.at = ts;
          markedAny = true;
        } catch { /* keep read path fail-open */ }
      }
      if (readEventIds.length && selfPerson.hostId === "codex") {
        syncCodexRoomClaim(selfPerson, readEventIds, "claimed", "room:history");
      }
      if (markedAny) notifyRoom(ws, "auto_read");
    };
    if (action==="context") {
      return {ok:true,workspaceDir:ws,context:context()};
    }
    if (action==="history") {
      if (followUp) {
        const m=messages.find(row=>row.id===invite && row.kind==="join" && row.targets.some(t=>t.id===me));
        if (!m) return err("未查到本人的邀请原件，请核对邀请。",403);
        await autoMarkRead([m]);
        return {ok:true,workspaceDir:ws,invitationOnly:true,participants:[],candidates:[],
          messages:[{...m,targets:m.targets.filter(t=>t.id===me)}],
          guide:"这里只展示给本人的邀请。入群后用 context 读接班资料，再用 history 查看原件。"};
      }
      if (bySenderRequest) {
        const request=hash([me,paired.deviceId||"",ws,input.sentRequestId]);
        const originals=g.records.filter(r=>r.request===request && r.message?.fromId===me && r.message.kind==="group");
        const m=originals.length===1 ? messages.find(row=>row.id===originals[0].message.id && row.fromId===me) : null;
        if (!m) return {...err("还未核对到这条已发记录，请稍后查看。",404),found:false,sentRequestId:input.sentRequestId,workspaceDir:ws};
        return {ok:true,found:true,workspaceDir:ws,title:g.title,sentRequestId:input.sentRequestId,participants:[],candidates:[],message:m,messages:[m]};
      }
      if (input.messageId !== undefined) {
        if (input.cursor !== undefined || !idOk(input.messageId))
          return err("查单条原件请只传本群消息号，不与翻页位置并用。",400);
        const m=messages.find(x=>x.id===input.messageId);
        if (!m) return err("本群没有这条消息，请核对群和消息号。",404);
        await autoMarkRead([m]);
        if (detached) return {ok:true,workspaceDir:ws,title:g.title,participants:[],candidates:[],
          detached:true,messages:[{...m,targets:m.targets.filter(t=>t.id===me)}]};
        return {ok:true,workspaceDir:ws,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,...(owner?{recipientRefsSupported:true}:{}),candidates:[],messages:[m]};
      }
      let end=messages.length;
      if (input.cursor) {
        end=messages.findIndex(m=>cursorFor(ws,m.id)===input.cursor);
        if (end<0) return err("消息位置已变化，请刷新本群。");
      }
      let start=end,size=0;
      while(start>0 && end-start<36) {
        const n=JSON.stringify(messages[start-1]).length;
        if (size+n>182000 && start<end) break;
        size+=n;start--;
      }
      const pageMsgs = messages.slice(start,end);
      await autoMarkRead(pageMsgs);
      return {ok:true,workspaceDir:ws,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,
        ...(activeWork.length?{activeWork}:{}),
        ...(owner?{recipientRefsSupported:true}:{}),
        ...(owner&&hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(owner&&hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning,
          ...(hosts.missingHosts?.length?{missingHosts:hosts.missingHosts}:{}),
          ...(hosts.hostWarnings?{hostWarnings:hosts.hostWarnings}:{})} : {}),
        candidates:owner?[...people.map.values()].filter(p=>!g.pending.has(p.id)&&!member(g,p)&&p.canSend).sort(byName).map(ownerView):[],
        pendingInvitations:owner?[...g.pending].map(([id,messageId])=>({...ownerPerson(people.map.get(id), ownerNameMap),messageId})):[],
        messages:pageMsgs,...(start>0?{nextCursor:cursorFor(ws,messages[start].id)}:{})};
    }
    if (!idOk(input.requestId)) return err("群内操作需有效的唯一请求号",400);
    let detailText = "";
    if (input.detail !== undefined && input.detail !== null && input.detail !== "") {
      if (typeof input.detail !== "string" || input.detail.includes("\0") || input.detail.length > 24000) {
        return err("技术明细 detail 须为 24000 字以内的纯文本。", 400);
      }
      detailText = input.detail.trim() ? input.detail : "";
    }
    const link=linked?validateRoomLink(input,messages,agent):{ok:true,fields:{}};
    if (!link.ok) return link;
    const request=hash([me,paired.deviceId||"",ws,input.requestId]), fingerprint=hash([action,input.text,input.summary,input.replyTo,
      input.messageId,input.participantId,input.targets,input.broadcast,
      // Preserve the on-disk format of posts sent before work declarations existed.
      ...(action==="status" || input.nextWork!=null ? [input.scope,input.task,input.etaMinutes,input.etaText,input.nextWork] : []),
      ...(input.attachments?.length ? [input.attachments] : []),
      ...(detailText ? [{detail:detailText}] : []),
      ...(input.autoReplyTarget ? [{autoReplyTarget:true}] : []),
      ...(input.done ? [{done:true}] : []),
      ...(input.mentionTargets?.length ? [{mentionTargets:input.mentionTargets}] : []),
      ...(pins?[{pins}]:[]),...(direct?.selections?[direct.selections]:[]),
      ...(linked?[link.fields]:[])]);
    const prior=g.records.find(x=>x.request===request);
    if (prior) {
      if (prior.fingerprint!==fingerprint) return err("同一请求号已用于其他内容，已阻止重复发送。");
      if (action==="ack") return {ok:true,replay:true,acknowledged:true,messageId:prior.messageId};
      if (action==="status") return {ok:true,replay:true,workStatus:prior.workStatus};
      const message=messages.find(m=>m.id===prior.message?.id);
      return {ok:true,replay:true,message,partial:!!message?.targets.some(t=>t.error)};
    }
    if (writing.has(request)) return err("正在投递原请求，请刷新群消息。");
    const append=data=>g.timeline.append({kind:"sync",actor:owner?"human":actor,topic:"project-room",
      summary:data.message?.text || data.workStatus?.task || data.receipt?.status || "群聊更新",data:{protocol,...data}});
    if (action==="status") {
      if (!agent || trustedReadOnlyObserver || !me) return err("任务进度声明仅限已在群内的原会话提交。",403);
      const parsed = normalizeWorkDeclaration({
        scope: input.scope,
        task: input.task,
        etaMinutes: input.etaMinutes,
        etaText: input.etaText,
      }, { at: now() });
      if (!parsed.ok) return err(parsed.error, 400);
      append({ request, fingerprint, participantId: me, workStatus: parsed.value });
      notifyRoom(ws, "work_status");
      return { ok: true, workspaceDir: ws, participantId: me, workStatus: parsed.value };
    }
    if (action==="ack") {
      const m=messages.find(x=>x.id===input.messageId), t=m?.targets.find(t=>t.id===me);
      if (agent && m?.kind==="group" && !m.targets.length)
        return err("这是普通群讨论，无需签收。需要回应时请用 reply 或 room_send 带 replyTo 回复原消息。",403);
      if (!agent || !t || !good(input.summary,600)) return err("请由被点名的原会话阅读并签收。",403);
      if (!t.readConfirmed || t.status==="已读") append({request,fingerprint,messageId:m.id,participantId:me,
        ...(detached?{detachedReceipt:true}:{}),
        receipt:{status:"已签收",readConfirmed:true,at:now(),ackSummary:input.summary}});
      const ackPerson = people.map.get(me) || {hostId:actor,sid:sessionId,id:me};
      if (m.kind==="join" && m.id===invite) await markJoinedInRegistry(g, ackPerson);
      confirmLetter(ws,g.records,m.id,ackPerson,input.summary,true);
      syncCodexRoomClaim(ackPerson, [m.id], "claimed", "room:ack");
      notifyRoom(ws, "ack");
      return {ok:true,acknowledged:true,messageId:m.id};
    }
    const joining=action==="join";
    const broadcast=input.broadcast===true;
    const replyOriginMsg = input.replyTo ? messages.find(m=>m.id===input.replyTo) : null;
    const missingHostSet = new Set(hosts.missingHosts || []);
    // Low-friction peer reply / discuss addressing:
    // 1. Agent `reply` with `autoReplyTarget: true` automatically addresses the original message's
    //    author (when in the same room and not owner/self), removing the 4-step address-token wall.
    // 2. Agent `pass` / `discuss` with `mentionTargets` (1..4 member IDs already in this room)
    //    can directly address peers in the same room, validating followUp/canSend and isolating
    //    directory warnings strictly to the affected host.
    let autoTargetIds = [];
    if (agent && !joining && !broadcast && !direct?.targetIds?.length) {
      if (input.mentionTargets !== undefined) {
        if (!Array.isArray(input.mentionTargets) || !input.mentionTargets.length || input.mentionTargets.length > 4)
          return err("mentionTargets 须为 1 至 4 位本群成员编号。", 400);
        if (followUp || detached)
          return err("未完成入群确认或已离群的会话不能点名提醒群内其他成员。", 403);
        const deduped = [...new Set(input.mentionTargets)];
        for (const tid of deduped) {
          if (!idOk(tid) || tid === me) return err("请核对 mentionTargets 中的本群其他成员编号。", 400);
          const targetPerson = people.map.get(tid);
          if (!targetPerson || !member(g, targetPerson))
            return err("点名对象不在本群，未发送。", 409);
          if (!targetPerson.canSend)
            return err("所选点名对象暂不支持原会话收件，未发送。", 409);
          if (missingHostSet.has(targetPerson.hostId)) {
            return {
              ...err(hosts.hostWarnings?.[targetPerson.hostId] || hosts.directoryWarning || "目标所属宿主目录未读完，请刷新后再点名。"),
              reason: "directory_incomplete",
              affectedHostId: targetPerson.hostId,
            };
          }
        }
        autoTargetIds = deduped;
      } else if (input.autoReplyTarget === true && !followUp && !detached && replyOriginMsg?.fromId &&
          replyOriginMsg.fromId !== "owner" && replyOriginMsg.fromId !== "system" && replyOriginMsg.fromId !== me) {
        const originMember = people.map.get(replyOriginMsg.fromId);
        if (originMember && member(g, originMember) && originMember.canSend && !missingHostSet.has(originMember.hostId)) {
          autoTargetIds = [originMember.id];
        }
      }
    }
    const ids=joining?[input.participantId]:direct?.targetIds|| (autoTargetIds.length ? autoTargetIds : (input.targets||[]));
    if (!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(x=>!idOk(x))||ids.length>100) return err("请核对成员名单。",400);
    if (agent && (joining || broadcast || (ids.length && !direct?.selections && !autoTargetIds.length) || input.targets!==undefined))
      return err("智能体不可代机主发起点名或拉人。",403);
    if (direct?.selections) {
      if (action!=="send" || (isVirtual && !custom) || input.participantId!==undefined)
        return err("只能在所在项目群或已加入的自建群直接点名。",403);
      try { direct.verify(); } catch(e) {return err(e.message || "请重新核对本项目和成员。");}
    }
    if (input.replyTo && !replyOriginMsg) return err("请回复本群已有消息。");
    const attParsed = normalizeAttachments(input.attachments);
    if (!attParsed.ok) return err(attParsed.error, 400);
    const attachments = attParsed.value;
    const textVal = typeof input.text === "string" ? input.text : "";
    const visibleText = textVal.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, "").trim();
    const allowEmptyWithAttachments = !joining && attachments.length > 0 && !visibleText;
    if (!joining && !allowEmptyWithAttachments && (!visibleText || !good(textVal,6000))) return err("请输入 1 到 6000 字的有效群消息。",400);
    const effectiveText = allowEmptyWithAttachments
      ? (`[发送了 ${attachments.length} 个附件：` + attachments.map(a => a.name).join("、") + "]")
      : textVal;
    if (broadcast && joining) return err("邀请与群发请分别确认。",400);
    if (broadcast) {
      if (hosts.directoryWarning) return {...err(hosts.directoryWarning),reason:"directory_incomplete"};
      const activeNonMuted=members.filter(p=>!isMuted(g,p.id));
      const diffAll=audienceChange(ids,members);
      const diffNonMuted=activeNonMuted.length!==members.length ? audienceChange(ids,activeNonMuted) : diffAll;
      const allMutedEmpty=members.length>0 && activeNonMuted.length===0 && ids.length===0;
      if (diffAll && diffNonMuted && !allMutedEmpty) return diffAll;
    }
    const to=ids.map(id=>people.map.get(id));
    if (pins && (pins.length!==ids.length || to.some(p=>!p ||
        input.recipientRefs[p.id]!==recipientRef(ws,p) ||
        (joining ? member(g,p)||g.pending.has(p.id) : !member(g,p)))))
      return changedTarget();
    if (to.some(p=>!p||(!joining&&!member(g,p)))) return err("收件会话不在本群，未发出。");
    if (joining && g.pending.has(to[0].id)) return err("该邀请待核实，请先查看原件，不要重复投递。");
    if (joining && (!to[0].canSend||member(g,to[0]))) return err("该成员已经加入或暂无法联系。");
    if (!allowed(isVirtual?"":ws)) return err("自动执行已暂停或策略暂不允许发送。",403);
    if (joining && !allowed(isVirtual?to[0].nativeDir||to[0].workspaceDir||"":ws,to[0].hostId)) return err("当前策略不允许邀请该宿主。",403);
    const skippedMutedIds=broadcast ? members.filter(p=>isMuted(g,p.id)).map(p=>p.id) : [];
    const deliverTo=broadcast ? to.filter(p=>!isMuted(g,p.id)) : to;
    const needsHuman = input.needsHuman === true;
    const milestone = typeof input.milestone === "string" ? input.milestone.trim().slice(0, 80) : "";
    let nextWorkObj = null;
    if (!joining && input.nextWork !== undefined && input.nextWork !== null) {
      const parsed = normalizeWorkDeclaration(input.nextWork, { at: now() });
      if (!parsed.ok) return err(parsed.error, 400);
      nextWorkObj = parsed.value;
    }
    const id="room-"+randomUUID(), at=now();
    if (nextWorkObj) { nextWorkObj.messageId = id; nextWorkObj.startedAt = at; nextWorkObj.updatedAt = at; }
    const senderSharedName = owner ? "机主" : roomPerson(people.map.get(me), sharedNameMap).name;
    const targetDisplayForStored = p => roomPerson(p, sharedNameMap);
    const message={id,at,from:senderSharedName,fromId:me,kind:joining?"join":"group",
      title:joining?"邀请入群":needsHuman?(milestone||"待机主指示"):milestone?("里程碑 · "+milestone):broadcast?"全群消息":(direct?.selections || autoTargetIds.length)?"同伴点名":ids.length?"点名":"讨论",broadcast,
      text:joining?joinText(roomPerson(to[0], sharedNameMap).name):effectiveText,
      ...(detailText?{detail:detailText}:{}),
      ...(attachments.length?{attachments}:{}),
      ...(input.keepWorking===true?{keepWorking:true}:{}),
      ...(input.done===true?{done:true}:{}),
      ...(needsHuman?{needsHuman:true}:{}),...(milestone?{milestone}:{}),
      ...(nextWorkObj?{nextWork:nextWorkObj}:{}),
      ...link.fields,...(input.replyTo?{replyTo:input.replyTo}:{}),targets:deliverTo.map(p=>receipt(targetDisplayForStored(p),{status:"投递中"}))};
    // Only send the full room context snapshot when inviting a new member (`join`).
    // Regular group replies stay compact (eliminating 5KB boilerplate bloat per message).
    const snapshot=(joining && deliverTo.length)?context():"";
    const replyOriginSpeaker = replyOriginMsg
      ? (replyOriginMsg.fromId === "owner"
        ? "机主"
        : (replyOriginMsg.fromId && sharedNameMap.has(replyOriginMsg.fromId)
          ? sharedNameMap.get(replyOriginMsg.fromId)
          : cleanLegacyParticipantName(replyOriginMsg.from || "成员", { historicalFallback: false })))
      : "";
    const replyOriginSnippet = replyOriginMsg
      ? String(replyOriginMsg.text || "").replace(/\s+/g, " ").trim().slice(0, 86)
      : "";
    const replyPreview = replyOriginMsg
      ? `${replyOriginSpeaker}：${replyOriginSnippet}`.slice(0, 100)
      : "";
    writing.add(request);
    let backgroundDispatched = false;
    try {
      append({request,fingerprint,message,...(agent && !isVirtual ? {sender:{id:me,hostId:actor,sid:sessionId}} : {}),...(joining ? {
        members:to.map(({id,hostId,sid,workspaceDir})=>({id,hostId,sid,workspaceDir})),
      } : {})});
      notifyRoom(ws, joining ? "join" : needsHuman ? "needs_human" : "send");
      if (needsHuman && typeof emitEvent === "function") {
        try {
          emitEvent("room.needs_human", {
            workspaceDir: ws,
            messageId: id,
            from: owner ? "机主" : (ownerNameMap.get(me) || message.from),
            milestone,
            summary: String(message.text || "").slice(0, 140),
            at,
          });
        } catch {}
      }
      if (agent && input.replyTo) {
        const replyPerson = people.map.get(me) || { hostId: actor, sid: sessionId, id: me };
        if (input.replyTo===invite) await markJoinedInRegistry(g, replyPerson);
        confirmLetter(ws,g.records,input.replyTo,replyPerson,"原会话已在群内回复 "+id);
        syncCodexRoomClaim(replyPerson, [input.replyTo], "replied", "room:reply");
      }
      // Virtual rooms have no project to deliver under. A participant's
      // earliest project contribution is not necessarily their native cwd.
      const pendingTargets=deliverTo.map(p=>isVirtual && p.hostId==="antigravity" && p.nativeDir
        ? {...p,workspaceDir:p.nativeDir} : p);
      const waitMode = input.waitForDeliveries === true
        ? "sync"
        : (input.waitForDeliveries === false ? "async" : "auto");
      const { pending: deliveryPending } = await scheduleRoomDeliveries({
        deliverTo: pendingTargets,
        concurrency: 3,
        waitMode,
        fastWaitMs: deliveryWaitMs,
        inFlightSet: inFlightDeliveries,
        runOne: async (p) => {
          let r;
          try {
            r=await dispatchRoom(p,{message,snapshot,replyPreview,ws,request,global,isCustomGroup:isCustom,roomTitle:g.title},{allowed,getRelay,getCodex,scriptPath});
          } catch { r={status:"未确认",error:"暂未确认送达，不自动重发。"}; }
          const {deliveryProof,...delivery}=r;
          const reply=p.hostId==="dsh" && delivery.readConfirmed && delivery.reply ? {
            id:"room-reply-"+hash([ws,id,p.id,delivery.deliveryId]),at:delivery.at,kind:"group",title:"原会话回复",
            from:roomPerson(p, sharedNameMap).name,fromId:p.id,text:delivery.reply,replyTo:id,targets:[],broadcast:false,
          } : null;
          append({messageId:id,participantId:p.id,receipt:delivery,
            ...(global && !joining && delivery.deliveryId ? {recipientProof:recipientProof(request,message,p.id,delivery.deliveryId)}:{}),
            ...(deliveryProof?{deliveryProof}:{}),...(reply?{message:reply}:{})});
          if (joining && (delivery.readConfirmed || (delivery.deliveryId && !delivery.error && delivery.status!=="未确认"))) {
            await markJoinedInRegistry(g, p);
          }
          // A fast recipient can read the room before the transport returns.
          if (deliveryProof) {
            const {records}=roomProjection(view(g.timeline),ws);
            const earlier=records.find(x=>(x.messageId===id&&x.participantId===p.id&&x.receipt?.readConfirmed) ||
              (x.message?.replyTo===id&&x.message?.fromId===p.id));
            if (earlier) {
              if (joining) await markJoinedInRegistry(g, p);
              const earlierSummary = earlier.receipt?.ackSummary
                || (earlier.message?.id ? "原会话已在群内回复 " + earlier.message.id : "原会话已自动读过本条群消息");
              confirmLetter(ws,records,id,p,earlierSummary);
              Object.assign(delivery,{status:earlier.receipt ? (earlier.receipt.status || "已读") : "已回复",readConfirmed:true});
            }
          }
          const slot = message.targets.find(t=>t.id===p.id);
          if (slot) Object.assign(slot,delivery);
          notifyRoom(ws, "receipt");
        },
        onComplete: () => {
          writing.delete(request);
          notifier.flushIfPending(ws, "receipt");
        },
      });
      backgroundDispatched = deliveryPending;
      const targetSnapshot = message.targets.map(t => ({
        ...t,
        ...(owner && ownerNameMap.has(t.id) ? { name: ownerNameMap.get(t.id) } : {}),
      }));
      const returnedMessage = {
        ...message,
        ...(owner && joining && targetSnapshot[0]?.name ? { text: joinText(targetSnapshot[0].name) } : {}),
        targets: targetSnapshot,
        self: true,
        ...(message.threadPlacement && { visibility: message.threadPlacement }),
      };
      const waitingTargets = targetSnapshot.filter(t => t && (t.deliveryState === "waiting_host" || t.status === "等待原会话接入"));
      const deliveryNote = waitingTargets.length
        ? `已发群里，但以下对象尚未送进对方会话（未开后台接收且当前闲置，切勿向机主宣称对方已开始讨论）：${waitingTargets.map(t => t.name || t.id).join("、")}。可引导机主点击「允许后台接收」或轻触对方窗口。`
        : undefined;
      return {
        ok:true,
        workspaceDir:ws,
        message:returnedMessage,
        deliveries:targetSnapshot,
        deliveryPending,
        partial:targetSnapshot.some(t=>t.error),
        ...(input.done === true ? { workClosed: true } : {}),
        ...(waitingTargets.length ? { waitingHostTargets: waitingTargets.map(t => ({ id: t.id, name: t.name, deliveryId: t.deliveryId })) } : {}),
        ...(deliveryNote ? { deliveryNote } : {}),
        ...(skippedMutedIds.length?{skippedMutedIds}:{}),
      };
    } finally {
      if (!backgroundDispatched) writing.delete(request);
    }
  }
  const awaitDeliveries = () => Promise.allSettled([...inFlightDeliveries]);
  return {run,receiver,awaitDeliveries};
}
const cursorFor=(ws,id)=>hash([ws,id]).slice(0,28);
