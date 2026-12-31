import { appendFileSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { markConsumedByRoom } from "../shells/codex/delivery-claim.mjs";
import { normalizeWorkspaceKey, sameWorkspace } from "../core/shared-text-ws.mjs";
import { addressing } from "../organs/team/room-address.mjs";
import { canObserveProject, customRoomScope } from "../organs/team/channels.mjs";
import { actions as projectActions } from "../organs/team/coordination.mjs";
import { sharedRoomRow } from "../organs/team/room-attention.mjs";
import { basename, extname, isAbsolute, join } from "node:path";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { audienceChange, catchupReminderBody, createRoomNotifier, digest, dispatchRoom, invitationOutcomes, proof, reconcileRoomReceiptForLiveState, scheduleRoomDeliveries } from "./project-room-delivery.mjs";
import { buildRoomContext } from "./project-room-context.mjs";
import { roomConversation } from "./project-room-conversation.mjs";
import { duringRead } from "./mobile-workspace-read.mjs";
import { inProject } from "./project-room-records.mjs";
import {
  anonymousAliasOf,
  anonymousIdOf,
  buildDisambiguatedNames,
  cleanLegacyParticipantName,
  formatReadableMemberName,
  hash,
  hostName,
  indexProject,
  isAnonymousId,
  isAnonymousMessage,
  isMachinePlaceholderLabel,
  isWorkflowWakeupLetter,
  keyOf,
  letterReceipt,
  makeFeed,
  makePeople,
  person,
  protocol,
  roomAnonymousIdentity,
  validRoomAddress,
} from "./project-room-feed.mjs";
import { bindVersionLockedReference } from "./room-thread-contract.mjs";
import { createRoomThreadLinksStore } from "./room-thread-links.mjs";
import { createClaimProvenanceStore, NOTE_TYPES, projectAnchorForViewer, toThoughtAttachmentRef } from "./claim-provenance.mjs";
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
const READ_HOST_SOFT_TIMEOUT_MS = 1500;
const CATALOG_FRESH_TTL_MS = 2500;
const CATALOG_STALE_TTL_MS = 30_000;
const CATALOG_STALE_WAIT_MS = 450;
const FAST_DELIVERY_WAIT_MS = 350;
const WIN_RETRYABLE_CODES = new Set(["EPERM", "EBUSY", "EACCES", "EEXIST"]);
const EMPTY_FROZEN_LOG = Object.freeze([]);
const REGISTRY_WRITE_QUEUES = new Map();
const STALE_WAIT_SENTINEL = Symbol("catalog-stale-wait");

function sanitizeClientRequestId(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed !== raw || trimmed.length > 120 || /[\x00-\x1f\x7f]/.test(trimmed)) return "";
  return idOk(trimmed) ? trimmed : "";
}

function maxRoomSeqFromRecords(records) {
  let seq = 0;
  for (const r of records || []) {
    const m = r?.message;
    if (!m || !m.id) continue;
    const persisted = Number.isSafeInteger(m.seq) && m.seq > 0 ? m.seq : 0;
    seq = persisted > seq ? persisted : seq + 1;
  }
  return seq;
}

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
      watermarks: raw?.watermarks && typeof raw.watermarks === "object" && !Array.isArray(raw.watermarks) ? raw.watermarks : {},
    };
  };
  const ensureOverride = (reg, ws) => {
    const k = scopeKey(ws);
    if (!reg.scopeOverrides || typeof reg.scopeOverrides !== "object") reg.scopeOverrides = {};
    if (!reg.scopeOverrides[k] && k !== ws && reg.scopeOverrides[ws]) {
      reg.scopeOverrides[k] = reg.scopeOverrides[ws];
      delete reg.scopeOverrides[ws];
    }
    const slot = reg.scopeOverrides[k] || (reg.scopeOverrides[k] = { kicked: {}, muted: {}, watermarks: {} });
    if (!slot.kicked || typeof slot.kicked !== "object" || Array.isArray(slot.kicked)) slot.kicked = {};
    if (!slot.muted || typeof slot.muted !== "object" || Array.isArray(slot.muted)) slot.muted = {};
    if (!slot.watermarks || typeof slot.watermarks !== "object" || Array.isArray(slot.watermarks)) slot.watermarks = {};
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
  return /^(?:Codex|反重力|DSH|API 观察员|ShellMind)(?:（历史会话）|\s*\(\d+\))?$/i.test(cleaned) ? cleaned : "历史成员";
};
function sharedMessage(m, people, sharedNameMap = null, ws = "", salt = "") {
  // Old kick notices interpolated the owner's private session title.
  if (m.kind==="system" && m.title==="成员变动") return {...m,text:"一位成员已被移出群聊。"};
  const room=m.kind==="group" || m.kind==="join";
  const name=(id,label)=>{
    if (isAnonymousId(id)) return anonymousAliasOf({ anonymousId: id, anonymousAlias: label }, ws, salt);
    if (id==="owner") return "机主";
    if (id==="system") return "系统";
    if (sharedNameMap instanceof Map && sharedNameMap.has(id)) return sharedNameMap.get(id);
    if (people.map.has(id)) return roomPerson(people.map.get(id), sharedNameMap).name;
    return room ? safeFallbackRoomName(label) : cleanLegacyParticipantName(label, { historicalFallback: true });
  };
  const targets=(Array.isArray(m.targets)?m.targets:[]).map(t=>({...t,name:name(t.id,t.name)}));
  const {
    anonymous: _anonymous,
    anonymousId: _anonymousId,
    anonymousAlias: _anonymousAlias,
    selfAnonymous: _selfAnonymous,
    realFrom: _realFrom,
    realFromId: _realFromId,
    isOwner: _isOwner,
    ownerAnonymous: _ownerAnonymous,
    agentAnonymous: _agentAnonymous,
    externalBlindSeat: _externalBlindSeat,
    anonymousSeat: _anonymousSeat,
    anonymousAudit: _anonymousAudit,
    senderHostId: _senderHostId,
    senderSessionId: _senderSessionId,
    senderActor: _senderActor,
    clientRequestId: _clientRequestId,
    requestId: _requestId,
    ...cleanMsg
  } = m;
  if (isAnonymousMessage(m)) {
    const anonId = anonymousIdOf(m, ws, salt);
    const anonAlias = anonymousAliasOf(m, ws, salt);
    const rawTitle = typeof cleanMsg.title === "string" ? cleanMsg.title : "";
    const safeTitle = (!rawTitle || /机主|全群|全员/.test(rawTitle))
      ? (targets.length ? "点名" : "讨论")
      : rawTitle;
    return {
      ...cleanMsg,
      broadcast: false,
      title: safeTitle,
      targets,
      from: anonAlias,
      fromId: anonId,
    };
  }
  return {...cleanMsg,targets,from:cleanMsg.fromId==="owner"?"机主":(cleanMsg.fromId==="system"?"系统":name(cleanMsg.fromId,cleanMsg.from)),
    ...(cleanMsg.kind==="join"?{text:joinText(targets[0]?.name || "历史成员")}:{})};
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

const fields = new Set(["requireAddressed","sentRequestId","sinceSeq","forceRefresh","includeImplicitSingle","threadId","refMessageId","refVersionId","placement","needsHuman","milestone","action","workspaceDir","roomId","actor","sessionId","requestId","participants","participantsOnly","targets","participantId","recipientRefs","excludeParticipantIds",
  "text","detail","index","limit","summary","broadcast","messageId","replyTo","cursor","title","memberIds","muted","reason","scope","task","etaMinutes","etaText","nextWork",
  "attachments","autoReplyTarget","keepWorking","done","mentionTargets","to","waitForDeliveries","anonymous","anonymousSeat",
  "draftRevision","expectedRevision","draftClientId","draftText","draftMeta",
  "rootMessageId","includeSubReplies","note","kind","summaryMessageId","anchorId","quote","charStart","charEnd","attachmentId","attachmentIndex","fileName","name","sha256","url","mime","size","region","caption","filePath","version","lineStart","lineEnd","excerpt","topicKey","isRequirement","requirementLabel","label","supersedesAnchorIds","artifacts","effectiveAt","type","sourceMessageId","attachmentRef","supersedesPrevious","consumerKind","consumerId","consumerLabel","sectionKey","citedAtNoteSeq","citedAt","effectiveContext","citationId","reviewedUpToSeq","reviewNote","asOf"]);

export const ROOM_MAX_ATTACHMENTS = 8;
export const ROOM_UPLOAD_MAX_BYTES = 20 * 1024 * 1024;
export const ROOM_UPLOAD_JSON_LIMIT_BYTES = 30 * 1024 * 1024;
export const SAFE_UPLOAD_FILE_RE = /^[a-z0-9_-]{8,64}\.[a-z0-9]{1,8}$/i;
export const ROOM_UPLOAD_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".bmp"]);
export const ROOM_UPLOAD_TEXT_EXTS = new Set([
  ".md", ".markdown", ".txt", ".json", ".jsonl", ".csv", ".tsv", ".log",
  ".yaml", ".yml", ".toml", ".ini", ".cfg", ".conf", ".env",
  ".xml", ".cdxml", ".svg", ".html", ".htm", ".css", ".scss", ".less",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx",
  ".py", ".sh", ".ps1", ".bat", ".cmd", ".sql",
  ".c", ".cc", ".cpp", ".h", ".hpp", ".cs", ".go", ".rs", ".java", ".kt", ".rb", ".php", ".r",
  ".tex", ".bib", ".mol", ".sdf", ".smi", ".smiles", ".xyz", ".cif",
]);
export const ROOM_UPLOAD_MIME_BY_EXT = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".pdf": "application/pdf",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".jsonl": "application/x-ndjson; charset=utf-8",
  ".csv": "text/csv; charset=utf-8",
  ".tsv": "text/tab-separated-values; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
  ".yaml": "text/yaml; charset=utf-8",
  ".yml": "text/yaml; charset=utf-8",
  ".toml": "text/plain; charset=utf-8",
  ".ini": "text/plain; charset=utf-8",
  ".cfg": "text/plain; charset=utf-8",
  ".conf": "text/plain; charset=utf-8",
  ".env": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".cdxml": "application/xml; charset=utf-8",
  ".svg": "text/plain; charset=utf-8",
  ".html": "text/plain; charset=utf-8",
  ".htm": "text/plain; charset=utf-8",
  ".css": "text/plain; charset=utf-8",
  ".scss": "text/plain; charset=utf-8",
  ".less": "text/plain; charset=utf-8",
  ".js": "text/plain; charset=utf-8",
  ".mjs": "text/plain; charset=utf-8",
  ".cjs": "text/plain; charset=utf-8",
  ".ts": "text/plain; charset=utf-8",
  ".tsx": "text/plain; charset=utf-8",
  ".jsx": "text/plain; charset=utf-8",
  ".py": "text/plain; charset=utf-8",
  ".sh": "text/plain; charset=utf-8",
  ".ps1": "text/plain; charset=utf-8",
  ".bat": "text/plain; charset=utf-8",
  ".cmd": "text/plain; charset=utf-8",
  ".sql": "text/plain; charset=utf-8",
  ".c": "text/plain; charset=utf-8",
  ".cc": "text/plain; charset=utf-8",
  ".cpp": "text/plain; charset=utf-8",
  ".h": "text/plain; charset=utf-8",
  ".hpp": "text/plain; charset=utf-8",
  ".cs": "text/plain; charset=utf-8",
  ".go": "text/plain; charset=utf-8",
  ".rs": "text/plain; charset=utf-8",
  ".java": "text/plain; charset=utf-8",
  ".kt": "text/plain; charset=utf-8",
  ".rb": "text/plain; charset=utf-8",
  ".php": "text/plain; charset=utf-8",
  ".r": "text/plain; charset=utf-8",
  ".tex": "text/plain; charset=utf-8",
  ".bib": "text/plain; charset=utf-8",
  ".mol": "text/plain; charset=utf-8",
  ".sdf": "text/plain; charset=utf-8",
  ".smi": "text/plain; charset=utf-8",
  ".smiles": "text/plain; charset=utf-8",
  ".xyz": "text/plain; charset=utf-8",
  ".cif": "text/plain; charset=utf-8",
  ".cdx": "application/octet-stream",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".odt": "application/vnd.oasis.opendocument.text",
  ".ods": "application/vnd.oasis.opendocument.spreadsheet",
  ".odp": "application/vnd.oasis.opendocument.presentation",
  ".rtf": "application/rtf",
  ".zip": "application/zip",
  ".7z": "application/x-7z-compressed",
  ".tar": "application/x-tar",
  ".gz": "application/gzip",
  ".tgz": "application/gzip",
  ".rar": "application/vnd.rar",
  ".bin": "application/octet-stream",
  ".dat": "application/octet-stream",
});

export function matchesRoomImageMagic(buf, ext) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return false;
  if (ext === ".png") {
    return buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
      && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a;
  }
  if (ext === ".jpg" || ext === ".jpeg") return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === ".gif") {
    return buf.length >= 6 && (buf.subarray(0, 6).toString("ascii") === "GIF87a" || buf.subarray(0, 6).toString("ascii") === "GIF89a");
  }
  if (ext === ".webp") {
    return buf.length >= 12 && buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP";
  }
  if (ext === ".bmp") return buf[0] === 0x42 && buf[1] === 0x4d;
  return false;
}

export function inferRoomUploadExt(rawName, rawMime = "") {
  const ext = extname(String(rawName || "")).toLowerCase();
  if (ext && Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, ext)) return ext;
  const m = String(rawMime || "").trim().toLowerCase();
  if (m.includes("png")) return ".png";
  if (m.includes("jpeg") || m.includes("jpg")) return ".jpg";
  if (m.includes("webp")) return ".webp";
  if (m.includes("gif")) return ".gif";
  if (m.includes("bmp")) return ".bmp";
  if (m.includes("pdf")) return ".pdf";
  if (m.includes("json")) return ".json";
  if (m.includes("markdown")) return ".md";
  if (m.includes("csv")) return ".csv";
  if (m.includes("xml")) return ".xml";
  if (m.includes("yaml")) return ".yaml";
  if (m.includes("javascript")) return ".js";
  if (m.includes("css")) return ".css";
  if (m.includes("html")) return ".html";
  if (m.includes("zip")) return ".zip";
  if (m.startsWith("text/")) return ".txt";
  return "";
}

const WIN_RESERVED_DEVICE_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const UNIX_DEVICE_PREFIX_RE = /^\/(?:dev|proc|sys)(?:\/|$)/i;

export function isForbiddenLocalAttachmentPath(rawPath) {
  if (typeof rawPath !== "string") return true;
  const p = rawPath.trim();
  if (!p || p.length > 500 || p.includes("\0")) return true;
  if (/^\\\\/.test(p) || /^\/\/[^/]/.test(p)) return true;
  if (UNIX_DEVICE_PREFIX_RE.test(p)) return true;
  if (!isAbsolute(p)) return true;
  const parts = p.split(/[\\/]+/).filter(Boolean);
  for (const seg of parts) {
    const base = seg.split(".")[0];
    if (WIN_RESERVED_DEVICE_RE.test(base)) return true;
  }
  return false;
}

export function storeRoomAttachmentBuffer({ exoHome, buf, name = "", ext = "" }) {
  if (!exoHome) return { ok: false, status: 500, error: "未配置附件存储目录。" };
  if (!Buffer.isBuffer(buf) || !buf.length || buf.length > ROOM_UPLOAD_MAX_BYTES) {
    return { ok: false, status: 413, error: "单文件大小须在 1 字节至 20MB 之间。" };
  }
  const safeExt = String(ext || "").toLowerCase();
  if (!safeExt || !Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, safeExt)) {
    return { ok: false, status: 415, error: "暂不支持该文件格式（支持常见图片、PDF、Markdown、文本、代码、CDXML、Office 文档及压缩包）。" };
  }
  const uploadDir = join(exoHome, "room-uploads");
  const contentSha = createHash("sha256").update(buf).digest("hex");
  const id = `att-${contentSha.slice(0, 16)}`;
  const safeFile = `sha-${contentSha.slice(0, 24)}${safeExt}`;
  const filePath = join(uploadDir, safeFile);
  try {
    mkdirSync(uploadDir, { recursive: true, mode: 0o700 });
    if (!existsSync(filePath)) {
      try {
        writeFileSync(filePath, buf, { flag: "wx", mode: 0o600 });
      } catch (e) {
        if (e?.code !== "EEXIST") throw e;
      }
    }
  } catch {
    return { ok: false, status: 500, error: "保存附件失败，请检查本机磁盘权限。" };
  }
  const cleanName = typeof name === "string" ? name.replace(/[\x00-\x1f\\/]/g, "_").trim().slice(0, 160) : "";
  const displayName = cleanName || (`附件${safeExt}`);
  const isImageClaim = ROOM_UPLOAD_IMAGE_EXTS.has(safeExt);
  const realImage = isImageClaim && matchesRoomImageMagic(buf, safeExt);
  const kind = realImage ? "image" : "file";
  const mime = realImage
    ? ROOM_UPLOAD_MIME_BY_EXT[safeExt]
    : (isImageClaim ? "application/octet-stream" : ROOM_UPLOAD_MIME_BY_EXT[safeExt]);
  return {
    ok: true,
    attachment: {
      id,
      sha256: contentSha,
      name: displayName,
      kind,
      mime,
      size: buf.length,
      path: filePath,
      url: `/api/exoskeleton/project-room/upload/${safeFile}`,
    },
  };
}

function normalizeAttachments(raw, { exoHome = "" } = {}) {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > ROOM_MAX_ATTACHMENTS) {
    return { ok: false, error: `单条消息最多附带 ${ROOM_MAX_ATTACHMENTS} 个附件。` };
  }
  const uploadDir = exoHome ? join(exoHome, "room-uploads") : "";
  const out = [];
  for (const rawItem of raw) {
    const item = typeof rawItem === "string" ? { path: rawItem } : rawItem;
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, error: "附件格式无效。" };
    const id = typeof item.id === "string" ? item.id.trim().slice(0, 80) : "";
    const name = typeof item.name === "string" ? item.name.replace(/[\x00-\x1f]/g, "").trim().slice(0, 160) : "";
    const kind = item.kind === "image" ? "image" : "file";
    const mime = typeof item.mime === "string" ? item.mime.replace(/[\x00-\x1f]/g, "").trim().slice(0, 120) : "";
    const size = Number.isFinite(Number(item.size)) && Number(item.size) >= 0 ? Math.floor(Number(item.size)) : 0;
    const rawPath = typeof item.path === "string" ? item.path.trim() : "";
    if (rawPath && (rawPath.includes("\0") || rawPath.length > 500)) {
      return { ok: false, error: "附件路径格式无效。" };
    }
    const rawUrl = typeof item.url === "string" ? item.url.trim() : "";
    const urlMatch = rawUrl.startsWith("/api/exoskeleton/project-room/upload/") && !rawUrl.includes("..")
      ? rawUrl.slice("/api/exoskeleton/project-room/upload/".length)
      : "";
    const validUploadUrl = Boolean(urlMatch && SAFE_UPLOAD_FILE_RE.test(urlMatch) && Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, extname(urlMatch).toLowerCase()));
    const url = validUploadUrl ? `/api/exoskeleton/project-room/upload/${urlMatch}` : "";
    const sha256 = typeof item.sha256 === "string" && /^[a-f0-9]{64}$/i.test(item.sha256.trim())
      ? item.sha256.trim().toLowerCase() : "";

    if (!name && !rawPath && !url) return { ok: false, error: "附件缺少名称或路径。" };

    // Case A: Already uploaded via room-uploads URL (fill in local readable path if present on disk).
    if (url) {
      if (rawPath && isForbiddenLocalAttachmentPath(rawPath)) {
        return { ok: false, error: "附件路径不安全（禁止设备路径或网络共享路径）。" };
      }
      let resolvedPath = rawPath;
      let resolvedSize = size;
      let resolvedMime = mime;
      let resolvedKind = kind;
      if (uploadDir) {
        const storedPath = join(uploadDir, urlMatch);
        if (existsSync(storedPath)) {
          resolvedPath = storedPath;
          try {
            const st = statSync(storedPath);
            if (st.isFile() && !resolvedSize) resolvedSize = st.size;
          } catch { /* ignore */ }
          const ext = extname(urlMatch).toLowerCase();
          if (!resolvedMime && Object.hasOwn(ROOM_UPLOAD_MIME_BY_EXT, ext)) {
            resolvedMime = ROOM_UPLOAD_MIME_BY_EXT[ext];
          }
          if (ROOM_UPLOAD_IMAGE_EXTS.has(ext) && resolvedKind !== "image") {
            try {
              const head = readFileSync(storedPath);
              if (matchesRoomImageMagic(head, ext)) resolvedKind = "image";
            } catch { /* ignore */ }
          }
        }
      }
      out.push({
        id: id || ("att-" + randomBytes(4).toString("hex")),
        name: name || urlMatch,
        kind: resolvedKind,
        mime: resolvedMime,
        size: resolvedSize,
        ...(sha256 ? { sha256 } : {}),
        ...(resolvedPath ? { path: resolvedPath } : {}),
        url,
      });
      continue;
    }

    // Case B: Local file path supplied directly (e.g. by an AI agent) -> validate and copy into room-uploads.
    if (rawPath) {
      if (isForbiddenLocalAttachmentPath(rawPath)) {
        return { ok: false, error: "附件路径无效或受限（仅支持本机普通文件的绝对路径，禁止设备或网络共享路径）。" };
      }
      if (!uploadDir) return { ok: false, error: "当前群聊未配置附件存储目录。" };
      let st = null;
      try {
        st = statSync(rawPath);
      } catch {
        return { ok: false, error: `附件文件不存在或无法读取：${basename(rawPath) || rawPath}` };
      }
      if (!st.isFile()) {
        return { ok: false, error: "附件路径须指向普通文件，不能是目录或特殊设备。" };
      }
      if (st.size <= 0 || st.size > ROOM_UPLOAD_MAX_BYTES) {
        return { ok: false, error: "单个附件大小须在 1 字节至 20MB 之间。" };
      }
      const ext = inferRoomUploadExt(rawPath, mime) || inferRoomUploadExt(name, mime);
      if (!ext) {
        return { ok: false, error: `暂不支持该附件格式：${extname(rawPath) || basename(rawPath)}` };
      }
      let buf;
      try {
        buf = readFileSync(rawPath);
      } catch {
        return { ok: false, error: `读取附件文件失败：${basename(rawPath)}` };
      }
      const stored = storeRoomAttachmentBuffer({
        exoHome,
        buf,
        name: name || basename(rawPath) || `附件${ext}`,
        ext,
      });
      if (!stored.ok) return { ok: false, error: stored.error };
      out.push(stored.attachment);
      continue;
    }

    out.push({
      id: id || ("att-" + randomBytes(4).toString("hex")),
      name: name || "附件",
      kind,
      mime,
      size,
      ...(sha256 ? { sha256 } : {}),
    });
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
    if (!inProject(ws,d) || d.fromHost==="project-room" || isWorkflowWakeupLetter(d)) continue;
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

export function createProjectRoom({exoHome,workspaces,resolveProject,getRelay,getCodex,allowed,scriptPath,emitEvent,getComputeBrief,getResourceAnnouncements,deliveryWaitMs=FAST_DELIVERY_WAIT_MS,hostQueryTimeoutMs=HOST_QUERY_TIMEOUT_MS,readHostTimeoutMs=READ_HOST_SOFT_TIMEOUT_MS,cacheHosts=true,receiptThrottleMs=180,catalogFreshTtlMs=CATALOG_FRESH_TTL_MS,catalogStaleTtlMs=CATALOG_STALE_TTL_MS,catalogStaleWaitMs=CATALOG_STALE_WAIT_MS}) {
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
  const threadLinksStore=createRoomThreadLinksStore({exoHome});
  const provenanceStore=createClaimProvenanceStore({exoHome});
  const createRoomDraftStore = () => {
    const dir = join(exoHome, "tape");
    const file = join(dir, "room-drafts.json");
    const scopesMap = new Map();
    const loadDisk = () => {
      if (!existsSync(file)) return;
      try {
        const parsed = JSON.parse(readFileSync(file, "utf8"));
        const src = parsed?.scopes && typeof parsed.scopes === "object" && !Array.isArray(parsed.scopes) ? parsed.scopes : {};
        for (const [k, raw] of Object.entries(src)) {
          if (!raw || typeof raw !== "object") continue;
          const rev = Number.isInteger(raw.revision) && raw.revision >= 0 ? raw.revision : 0;
          scopesMap.set(k, {
            workspaceDir: typeof raw.workspaceDir === "string" ? raw.workspaceDir : k,
            text: typeof raw.text === "string" ? raw.text : "",
            ...(raw.meta && typeof raw.meta === "object" && !Array.isArray(raw.meta) ? { meta: raw.meta } : {}),
            clientId: typeof raw.clientId === "string" ? raw.clientId.slice(0, 120) : "",
            revision: rev,
            updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Math.floor(Number(raw.updatedAt)) : 0,
            cleared: raw.cleared === true,
          });
        }
      } catch { /* ignore corrupt draft file */ }
    };
    const saveDisk = () => {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const scopesObj = {};
      for (const [k, v] of scopesMap.entries()) scopesObj[k] = v;
      const tmp = file + "." + process.pid + "." + randomBytes(6).toString("hex") + ".tmp";
      writeFileSync(tmp, JSON.stringify({ version: 1, updatedAt: Date.now(), scopes: scopesObj }, null, 2), { mode: 0o600 });
      try {
        renameWithRetrySync(tmp, file, 8);
      } catch (e) {
        try { unlinkSync(tmp); } catch { /* ignore */ }
        throw e;
      }
    };
    const projectEntry = (entry) => (entry && !entry.cleared
      ? {
          workspaceDir: entry.workspaceDir,
          text: entry.text,
          ...(entry.meta !== undefined ? { meta: structuredClone(entry.meta) } : {}),
          clientId: entry.clientId,
          revision: entry.revision,
          updatedAt: entry.updatedAt,
        }
      : null);
    const parseRevOpt = (raw) => {
      if (raw === undefined || raw === null) return { ok: true, value: null };
      if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 0) return { ok: false };
      return { ok: true, value: raw };
    };
    loadDisk();
    return {
      get(targetWs) {
        const key = scopeKey(targetWs);
        const entry = scopesMap.get(key) || null;
        return {
          ok: true,
          workspaceDir: targetWs,
          revision: entry ? entry.revision : 0,
          draft: projectEntry(entry),
        };
      },
      clear(targetWs, { expectedRevision, draftRevision, clientId = "" } = {}) {
        const expCheck = parseRevOpt(expectedRevision !== undefined ? expectedRevision : draftRevision);
        if (!expCheck.ok) return err("草稿版本号 revision 必须为非负整数。", 400);
        const key = scopeKey(targetWs);
        const entry = scopesMap.get(key) || null;
        const currentRev = entry ? entry.revision : 0;
        const checkRev = expCheck.value;
        if (checkRev !== null && currentRev > checkRev) {
          return {
            ok: true,
            workspaceDir: targetWs,
            cleared: false,
            stale: true,
            conflict: true,
            revision: currentRev,
            draft: projectEntry(entry),
          };
        }
        if (!entry || entry.cleared) {
          return {
            ok: true,
            workspaceDir: targetWs,
            cleared: true,
            alreadyEmpty: true,
            revision: currentRev,
            draft: null,
          };
        }
        const nextRev = currentRev + 1;
        const ts = Date.now();
        const cleanCid = typeof clientId === "string" ? clientId.trim().slice(0, 120) : "";
        scopesMap.set(key, {
          workspaceDir: targetWs,
          text: "",
          clientId: cleanCid,
          revision: nextRev,
          updatedAt: ts,
          cleared: true,
        });
        saveDisk();
        if (typeof emitEvent === "function") {
          try {
            emitEvent("draft.updated", {
              scopeKey: "room:" + key,
              workspaceDir: targetWs,
              text: "",
              cleared: true,
              updatedAt: ts,
              clientId: cleanCid,
              revision: nextRev,
            });
          } catch { /* ignore */ }
        }
        return {
          ok: true,
          workspaceDir: targetWs,
          cleared: true,
          revision: nextRev,
          draft: null,
        };
      },
      sync(targetWs, { text = "", meta, clientId = "", expectedRevision, draftRevision } = {}) {
        const expCheck = parseRevOpt(expectedRevision);
        const revCheck = parseRevOpt(draftRevision);
        if (!expCheck.ok || !revCheck.ok) return err("草稿版本号 revision 必须为非负整数。", 400);
        if (typeof text !== "string" || text.includes("\0") || Buffer.byteLength(text, "utf8") > 128 * 1024) {
          return err("草稿正文无效或超出 128KB 限制。", 400);
        }
        let cleanMeta;
        if (meta !== undefined && meta !== null) {
          if (typeof meta !== "object" || Array.isArray(meta)) return err("草稿附带元数据必须为对象。", 400);
          cleanMeta = structuredClone(meta);
        }
        const hasSubstantiveMeta = Boolean(cleanMeta && (
          (Array.isArray(cleanMeta.attachments) && cleanMeta.attachments.length > 0) ||
          (typeof cleanMeta.replyId === "string" && cleanMeta.replyId.trim())
        ));
        if (!text && !hasSubstantiveMeta) {
          const clearedRes = this.clear(targetWs, { expectedRevision: expCheck.value ?? revCheck.value, clientId });
          return clearedRes.ok ? { ...clearedRes, applied: clearedRes.cleared === true } : clearedRes;
        }
        const key = scopeKey(targetWs);
        const entry = scopesMap.get(key) || null;
        const currentRev = entry ? entry.revision : 0;
        if (expCheck.value !== null && currentRev !== expCheck.value) {
          return {
            ok: true,
            workspaceDir: targetWs,
            applied: false,
            stale: true,
            conflict: true,
            revision: currentRev,
            draft: projectEntry(entry),
          };
        }
        if (revCheck.value !== null && revCheck.value < currentRev) {
          return {
            ok: true,
            workspaceDir: targetWs,
            applied: false,
            stale: true,
            conflict: true,
            revision: currentRev,
            draft: projectEntry(entry),
          };
        }
        const nextRev = currentRev + 1;
        const ts = Date.now();
        const cleanCid = typeof clientId === "string" ? clientId.trim().slice(0, 120) : "";
        const nextEntry = {
          workspaceDir: targetWs,
          text,
          ...(cleanMeta !== undefined ? { meta: cleanMeta } : {}),
          clientId: cleanCid,
          revision: nextRev,
          updatedAt: ts,
          cleared: false,
        };
        scopesMap.set(key, nextEntry);
        saveDisk();
        if (typeof emitEvent === "function") {
          try {
            emitEvent("draft.updated", {
              scopeKey: "room:" + key,
              workspaceDir: targetWs,
              text,
              cleared: false,
              updatedAt: ts,
              clientId: cleanCid,
              revision: nextRev,
              ...(cleanMeta !== undefined ? { meta: cleanMeta } : {}),
            });
          } catch { /* ignore */ }
        }
        return {
          ok: true,
          workspaceDir: targetWs,
          applied: true,
          revision: nextRev,
          draft: projectEntry(nextEntry),
        };
      },
    };
  };
  const roomDraftStore = createRoomDraftStore();
  const writing=new Set();
  const inFlightDeliveries=new Set();
  const catchupRemindCache=new Map();
  const roomSeqFloor=new Map();
  const latestNotifyMeta=new Map();
  const rememberRoomSeq=(targetWs,seq)=>{
    if (!Number.isSafeInteger(seq) || seq < 0) return 0;
    const key=scopeKey(targetWs || all);
    const prev=roomSeqFloor.get(key) || 0;
    const next=Math.max(prev, seq);
    roomSeqFloor.set(key, next);
    return next;
  };
  const nextRoomSeq=(targetWs,timeline,knownFloor=0)=>{
    const key=scopeKey(targetWs || all);
    const prevFloor=Math.max(roomSeqFloor.get(key) || 0, Number.isSafeInteger(knownFloor) ? knownFloor : 0);
    let recordMax=0;
    if (timeline) {
      try {
        const { records } = roomProjection(view(timeline), targetWs || all);
        recordMax=maxRoomSeqFromRecords(records);
      } catch {}
    }
    const next=Math.max(prevFloor, recordMax) + 1;
    roomSeqFloor.set(key, next);
    return next;
  };
  const emitRoomUpdated=(eventName,payload)=>{
    if (typeof emitEvent !== "function") return;
    if (eventName !== "room.updated") {
      emitEvent(eventName, payload);
      return;
    }
    const wsDir=payload?.workspaceDir || all;
    const key=scopeKey(wsDir);
    const meta=latestNotifyMeta.get(key);
    const merged={
      ...payload,
      roomId: meta?.roomId || wsDir,
      ...(Number.isSafeInteger(meta?.roomSeq) ? { roomSeq: meta.roomSeq } : {}),
      ...(meta?.messageId ? { messageId: meta.messageId } : {}),
      ...(meta?.from ? { from: meta.from } : {}),
      ...(meta?.at ? { at: meta.at } : {}),
    };
    emitEvent("room.updated", merged);
  };
  const notifier=createRoomNotifier(emitRoomUpdated,{receiptThrottleMs});
  let catalogCache=null;
  let lastGoodCatalog=null;
  let lastCatalogHadWarning=false;
  let catalogInvalidated=false;
  let catalogEpoch=0;
  let backgroundCatalogJob=null;
  let backgroundCatalogEpoch=-1;
  let backgroundReadCatalogJob=null;
  let backgroundReadCatalogEpoch=-1;
  const invalidateCatalogCache = () => {
    catalogCache = null;
    catalogInvalidated = true;
    catalogEpoch += 1;
  };
  const notifyRoom=(targetWs,reason,meta=null)=>{
    invalidateCatalogCache();
    const wsDir=targetWs || all;
    const key=scopeKey(wsDir);
    const prev=latestNotifyMeta.get(key) || {};
    const floorSeq=roomSeqFloor.get(key);
    const nextRoomSeqVal=Number.isSafeInteger(meta?.roomSeq)
      ? Math.max(prev.roomSeq || 0, meta.roomSeq)
      : (Number.isSafeInteger(floorSeq) ? Math.max(prev.roomSeq || 0, floorSeq) : prev.roomSeq);
    latestNotifyMeta.set(key, {
      roomId: wsDir,
      ...(Number.isSafeInteger(nextRoomSeqVal) ? { roomSeq: nextRoomSeqVal } : {}),
      ...(meta?.messageId ? { messageId: meta.messageId } : (prev.messageId ? { messageId: prev.messageId } : {})),
      ...(meta?.from ? { from: meta.from } : {}),
      at: meta?.at || now(),
    });
    notifier.notify(wsDir,reason);
  };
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
  const freshTtl = cacheHosts === false ? 0 : (Number.isFinite(catalogFreshTtlMs) && catalogFreshTtlMs >= 0 ? catalogFreshTtlMs : CATALOG_FRESH_TTL_MS);
  const staleTtl = cacheHosts === false ? 0 : (Number.isFinite(catalogStaleTtlMs) && catalogStaleTtlMs >= 0 ? catalogStaleTtlMs : CATALOG_STALE_TTL_MS);
  const defaultStaleWait = Number.isFinite(catalogStaleWaitMs) && catalogStaleWaitMs > 0 ? catalogStaleWaitMs : CATALOG_STALE_WAIT_MS;
  const readSoftTimeout = Number.isFinite(readHostTimeoutMs) && readHostTimeoutMs > 0 ? readHostTimeoutMs : READ_HOST_SOFT_TIMEOUT_MS;
  const slowHostInFlight = new Map();
  const querySingleHost = (hostId, fetcher, timeoutMs, { readOnly = false, lookup = false } = {}) => {
    if (readOnly && !lookup && slowHostInFlight.has(hostId)) {
      const existing = slowHostInFlight.get(hostId);
      return cap(existing, Math.min(timeoutMs, 60));
    }
    const rawPromise = Promise.resolve().then(fetcher).then(v => v ?? null, () => null);
    let settled = false;
    rawPromise.finally(() => {
      settled = true;
      if (slowHostInFlight.get(hostId) === rawPromise) slowHostInFlight.delete(hostId);
    });
    return new Promise(resolve => {
      const timer = setTimeout(() => {
        if (!settled && readOnly && !lookup) {
          slowHostInFlight.set(hostId, rawPromise);
        }
        resolve(null);
      }, timeoutMs);
      timer.unref?.();
      rawPromise.then(v => {
        clearTimeout(timer);
        resolve(v);
      });
    });
  };
  const probeSessions = (lookup = false, { readOnly = false } = {}) => {
    const codex = getCodex();
    // The absence of a local entry is known at construction. Never treat
    // failure to query an installed entry as an empty directory.
    const noCodex = !codex || codex.entryAvailable === false;
    const baseQueryTimeout = Number.isFinite(hostQueryTimeoutMs) && hostQueryTimeoutMs > 0 ? hostQueryTimeoutMs : HOST_QUERY_TIMEOUT_MS;
    const queryTimeout = (readOnly && !lookup) ? Math.min(baseQueryTimeout, readSoftTimeout) : baseQueryTimeout;
    const epochAtStart = catalogEpoch;
    const probeOpts = { readOnly, lookup };
    const job = Promise.all([
      noCodex
        ? Promise.resolve({ sessions: [] })
        : querySingleHost("codex", () => codex.listCodexMobile({}), queryTimeout, probeOpts),
      ...["antigravity", "dsh"].map(hostId => querySingleHost(
        hostId,
        () => getRelay().listAllSessions({ hostId, ...(lookup ? { roomLookup: true } : {}) }),
        queryTimeout,
        probeOpts,
      )),
      querySingleHost(
        "api-observer",
        () => getRelay().listAllSessions({ hostId: "api-observer", ...(lookup ? { roomLookup: true } : {}) }),
        queryTimeout,
        probeOpts,
      ),
    ]).then(groups => {
      const hosts = [], missing = [], missingHosts = [], hostWarnings = {};
      const hostLabels = ["Codex", "反重力", "DSH", "API 观察员"];
      const hostIds = ["codex", "antigravity", "dsh", "api-observer"];
      for (const [i, r] of groups.entries()) {
        const hostId = hostIds[i];
        const label = hostLabels[i];
        const optionalHost = hostId === "api-observer";
        const incomplete = !r || r.ok === false || !Array.isArray(r.sessions) || r.directoryComplete === false ||
            (Array.isArray(r.hosts) && r.hosts.some(h => h?.warning || h?.directoryComplete === false));
        if (incomplete && !optionalHost) {
          missing.push(label);
          missingHosts.push(hostId);
          hostWarnings[hostId] = !r
            ? `${label} 查询超时，暂仅标记该宿主告警，不影响其他宿主正常群聊。`
            : `${label} 目录未读完，请刷新后再发全群或点名该宿主成员。`;
        }
        if (r?.ok === false || !Array.isArray(r?.sessions)) continue;
        for (const x of r.sessions) {
          if (optionalHost && x?.hostId !== "api-observer") continue;
          if (!x || typeof x !== "object" || typeof (x.id || x.sessionId) !== "string" ||
              (x.workspaceDir && typeof x.workspaceDir !== "string")) {
            if (!optionalHost) {
              if (!missing.includes(label)) missing.push(label);
              if (!missingHosts.includes(hostId)) missingHosts.push(hostId);
              if (!hostWarnings[hostId]) hostWarnings[hostId] = `${label} 目录存在异常条目，请刷新后再核对。`;
            }
            continue;
          }
          hosts.push({ ...x, ...(lookup ? { reportedHost: x.reportedHost ?? x.hostId } : {}), hostId });
        }
      }
      if (noCodex) hosts.noCodex = true;
      if (missingHosts.length) {
        hosts.missingHosts = missingHosts;
        hosts.hostWarnings = hostWarnings;
      }
      if (missing.length) hosts.directoryWarning = missing.join("、") + " 目录未读完，请刷新后再发全群，或点名已核对的成员。";
      if (!lookup) {
        if (hosts.directoryWarning) {
          lastCatalogHadWarning = true;
          if (catalogCache?.job === job) catalogCache = null;
        } else {
          const completedAt = Date.now();
          if (cacheHosts !== false) {
            lastGoodCatalog = { rows: hosts, fetchedAt: completedAt };
          }
          lastCatalogHadWarning = false;
          if (epochAtStart === catalogEpoch) {
            catalogInvalidated = false;
            if (freshTtl > 0) {
              catalogCache = { job: Promise.resolve(hosts), expires: completedAt + freshTtl };
            }
          }
        }
      }
      return hosts;
    }, errObj => {
      if (!lookup && catalogCache?.job === job) catalogCache = null;
      throw errObj;
    });
    return job;
  };
  const startBackgroundRefresh = ({ readOnly = false } = {}) => {
    if (readOnly) {
      if (backgroundReadCatalogJob && backgroundReadCatalogEpoch === catalogEpoch) return backgroundReadCatalogJob;
      const epoch = catalogEpoch;
      const job = probeSessions(false, { readOnly: true });
      backgroundReadCatalogJob = job;
      backgroundReadCatalogEpoch = epoch;
      job.then(() => {
        if (backgroundReadCatalogJob === job) backgroundReadCatalogJob = null;
      }, () => {
        if (backgroundReadCatalogJob === job) backgroundReadCatalogJob = null;
      });
      return job;
    }
    if (backgroundCatalogJob && backgroundCatalogEpoch === catalogEpoch) return backgroundCatalogJob;
    const epoch = catalogEpoch;
    const job = probeSessions(false, { readOnly: false });
    backgroundCatalogJob = job;
    backgroundCatalogEpoch = epoch;
    job.then(() => {
      if (backgroundCatalogJob === job) backgroundCatalogJob = null;
    }, () => {
      if (backgroundCatalogJob === job) backgroundCatalogJob = null;
    });
    return job;
  };
  const raceWithStaleSnapshot = async (job, snapshotRows, waitMs, effectiveQueryTimeout) => {
    const queryTimeout = Number.isFinite(effectiveQueryTimeout) && effectiveQueryTimeout > 0
      ? effectiveQueryTimeout
      : (Number.isFinite(hostQueryTimeoutMs) && hostQueryTimeoutMs > 0 ? hostQueryTimeoutMs : HOST_QUERY_TIMEOUT_MS);
    if (!(waitMs > 0) || queryTimeout <= waitMs) return job;
    let timer;
    const outcome = await Promise.race([
      job,
      new Promise(resolve => {
        timer = setTimeout(() => resolve(STALE_WAIT_SENTINEL), waitMs);
        timer.unref?.();
      }),
    ]);
    clearTimeout(timer);
    if (outcome === STALE_WAIT_SENTINEL) {
      return snapshotRows;
    }
    return outcome;
  };
  const serviceSessions = async (fresh, lookup = false, opts = {}) => {
    const readOnly = opts?.readOnly === true;
    const nowMs = Date.now();
    const baseQueryTimeout = Number.isFinite(hostQueryTimeoutMs) && hostQueryTimeoutMs > 0 ? hostQueryTimeoutMs : HOST_QUERY_TIMEOUT_MS;
    const effectiveTimeout = (readOnly && !lookup) ? Math.min(baseQueryTimeout, readSoftTimeout) : baseQueryTimeout;
    const hasStaleSnapshot = Boolean(
      !lookup &&
      cacheHosts !== false &&
      staleTtl > 0 &&
      lastGoodCatalog &&
      (nowMs - lastGoodCatalog.fetchedAt) < staleTtl,
    );
    if (lookup) {
      return probeSessions(true, { readOnly: false });
    }
    if (cacheHosts === false) {
      return probeSessions(false, { readOnly });
    }
    if (fresh) {
      if (opts?.allowStaleOnSlow === true && hasStaleSnapshot && !lastCatalogHadWarning) {
        const job = probeSessions(false, { readOnly: false });
        const waitMs = Number.isFinite(opts.staleWaitMs) && opts.staleWaitMs > 0 ? opts.staleWaitMs : defaultStaleWait;
        return raceWithStaleSnapshot(job, lastGoodCatalog.rows, waitMs, baseQueryTimeout);
      }
      return probeSessions(false, { readOnly });
    }
    if (!catalogInvalidated && !lastCatalogHadWarning && catalogCache && nowMs < catalogCache.expires) {
      return catalogCache.job;
    }
    if (hasStaleSnapshot && !catalogInvalidated && !lastCatalogHadWarning) {
      // Stale-while-revalidate: serve recent valid snapshot immediately and refresh in background.
      void startBackgroundRefresh({ readOnly }).catch(() => {});
      return lastGoodCatalog.rows;
    }
    const job = startBackgroundRefresh({ readOnly });
    if (!catalogInvalidated && !lastCatalogHadWarning && freshTtl > 0) {
      catalogCache = { job, expires: nowMs + freshTtl };
    }
    if (hasStaleSnapshot && !lastCatalogHadWarning) {
      const waitMs = Number.isFinite(opts?.staleWaitMs) && opts.staleWaitMs > 0 ? opts.staleWaitMs : defaultStaleWait;
      return raceWithStaleSnapshot(job, lastGoodCatalog.rows, waitMs, effectiveTimeout);
    }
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
      if (p && typeof s.phase === "string" && s.phase.trim()) p.phase = s.phase.trim();
      if (p && typeof s.statusText === "string" && s.statusText.trim()) p.statusText = s.statusText.trim();
      if (p && typeof s.toolName === "string" && s.toolName.trim()) p.toolName = s.toolName.trim();
      if (p && typeof s.stepIndex === "number" && Number.isFinite(s.stepIndex)) p.stepIndex = Math.floor(s.stepIndex);
      if (p && typeof s.phaseSince === "string" && s.phaseSince.trim()) p.phaseSince = s.phaseSince.trim();
      if (p && typeof s.latestError === "string" && s.latestError.trim()) p.latestError = s.latestError.trim();
      const liveStatusText = typeof s.statusText === "string" && s.statusText.trim() && s.statusText.trim() !== "待命中"
        ? s.statusText.trim()
        : "";
      const rawStep = typeof s.currentStep === "string" && s.currentStep.trim()
        ? s.currentStep.trim()
        : (liveStatusText
          ? liveStatusText
          : (typeof s.summary === "string" && s.summary.trim() ? s.summary.trim() : ""));
      if (p && rawStep) p.liveSummary = rawStep.replace(/\s+/g, " ").slice(0, 80);
      if (p && (s.hostId==="dsh" || s.hostId==="api-observer")) p.canSend=true;
    }
    // Blend active subagent/heavy-task presence from resource-governor announcements by sessionId
    const rawAnnouncements = typeof getResourceAnnouncements === "function" ? (getResourceAnnouncements() || []) : [];
    if (Array.isArray(rawAnnouncements) && rawAnnouncements.length > 0) {
      const annBySid = new Map();
      for (const ann of rawAnnouncements) {
        const annSid = typeof ann?.sessionId === "string" ? ann.sessionId.trim() : "";
        if (!annSid) continue;
        let list = annBySid.get(annSid);
        if (!list) { list = []; annBySid.set(annSid, list); }
        list.push(ann);
      }
      for (const p of people.map.values()) {
        const matched = annBySid.get(p.sid);
        if (!matched || matched.length === 0) continue;
        const totalSubagents = matched.reduce((sum, a) => sum + Math.max(0, Number(a.subagents) || 0), 0);
        const firstLabel = matched.find((a) => typeof a.label === "string" && a.label.trim())?.label?.trim() || "";
        const annText = firstLabel
          ? (`后台子助手运行中：${firstLabel}` + (totalSubagents > 1 ? `（${totalSubagents} 路）` : ""))
          : (totalSubagents > 0 ? `后台任务/子助手运行中（${totalSubagents} 路）` : "后台任务/子助手运行中");
        p.busy = true;
        p.active = true;
        if (!p.runState || p.runState === "RUN_STATE_IDLE" || p.runState === "RUN_STATE_UNKNOWN") {
          p.runState = "RUN_STATE_RUNNING";
        }
        if (!p.phase || p.phase === "idle") {
          p.phase = "background_task";
        }
        if (!p.statusText || p.statusText === "待命中") {
          p.statusText = annText;
        }
        if (!p.liveSummary || p.liveSummary === "待命中") {
          p.liveSummary = annText.slice(0, 80);
        }
      }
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
          if (existing.hostId === "antigravity" || existing.hostId === "dsh" || existing.hostId === "api-observer") existing.canSend = true;
          continue;
        }
        const rawStoredName = typeof m.name === "string" ? m.name.trim() : "";
        const storedClean = rawStoredName && !isMachinePlaceholderLabel(rawStoredName)
          ? rawStoredName.replace(/^(?:Codex|反重力|DSH|API 观察员)\s*·\s*/i, "").trim()
          : "";
        const cleanTitle = storedClean && !isMachinePlaceholderLabel(storedClean) ? storedClean : "";
        const p = people.add(m.hostId, m.sid, "", "", cleanTitle, false);
        if (p) {
          if (m.workspaceDir) {
            p.workspaceDir = m.workspaceDir;
            p.nativeDir = m.workspaceDir;
            p.projectName = resolveHumanProjectName(m.workspaceDir, { exoHome });
          }
          if (p.hostId === "antigravity" || p.hostId === "dsh" || p.hostId === "api-observer") p.canSend = true;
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
      g.watermarks=new Map();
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
        for (const [pid, wm] of Object.entries(g.customGroup?.watermarks || {})) {
          if (wm && typeof wm === "object" && (typeof wm.messageId === "string" || typeof wm.at === "string")) {
            g.watermarks.set(pid, { messageId: wm.messageId || "", at: wm.at || "" });
          }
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
        for (const [pid, wm] of Object.entries(ov.watermarks || {})) {
          if (wm && typeof wm === "object" && (typeof wm.messageId === "string" || typeof wm.at === "string")) {
            g.watermarks.set(pid, { messageId: wm.messageId || "", at: wm.at || "" });
          }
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

  function watermarkIndexInFeed(feedList, wm) {
    if (!wm || !Array.isArray(feedList) || !feedList.length) return -1;
    if (wm.messageId) {
      const idx = feedList.findIndex(m => m?.id === wm.messageId);
      if (idx >= 0) return idx;
    }
    if (wm.at) {
      let lastIdx = -1;
      for (let i = 0; i < feedList.length; i += 1) {
        if (String(feedList[i]?.at || "") <= wm.at) lastIdx = i;
      }
      return lastIdx;
    }
    return -1;
  }

  function getMissedSkippedMessages(g, participantId, safeFeed) {
    if (!g || !participantId || !Array.isArray(safeFeed) || !safeFeed.length) {
      return { count: 0, firstMessageId: "", items: [] };
    }
    const wm = g.watermarks?.get(participantId) || null;
    const wmIdx = watermarkIndexInFeed(safeFeed, wm);
    const items = [];
    for (let i = wmIdx + 1; i < safeFeed.length; i += 1) {
      const m = safeFeed[i];
      if (!m || m.kind !== "group" || m.fromId === participantId) continue;
      const skipped = (Array.isArray(m.skippedParticipantIds) && m.skippedParticipantIds.includes(participantId))
        || (Array.isArray(m.skippedMutedIds) && m.skippedMutedIds.includes(participantId));
      if (!skipped) continue;
      items.push({
        id: m.id,
        at: m.at || "",
        from: m.from || "成员",
        fromId: m.fromId || "",
        text: typeof m.text === "string" ? m.text : "",
        hasAttachments: Array.isArray(m.attachments) && m.attachments.length > 0,
      });
    }
    return {
      count: items.length,
      firstMessageId: items[0]?.id || "",
      items,
    };
  }

  function buildMissedDuringSkipHint(missed, extra = {}) {
    if (!missed || !(missed.count > 0)) return null;
    return {
      count: missed.count,
      firstMessageId: missed.firstMessageId,
      hint: `你免打扰/被跳过期间，本群另有 ${missed.count} 条讨论未读（自 ${missed.firstMessageId} 起），接话前请先用 exo-room history 读取群记录补看。`,
      ...extra,
    };
  }

  async function advanceCatchupWatermark(targetWs, pid, targetMsg, feedList) {
    if (!targetWs || !pid || !targetMsg?.id) return;
    const nextIdx = Array.isArray(feedList) ? feedList.findIndex(m => m?.id === targetMsg.id) : -1;
    await registryStore.update(freshReg => {
      let currentWm = null;
      let setter = null;
      if (isCustomGroupId(targetWs)) {
        const cg = freshReg.customGroups.find(x => x && x.id === targetWs && !x.dissolved);
        if (!cg) return false;
        if (!cg.watermarks || typeof cg.watermarks !== "object" || Array.isArray(cg.watermarks)) cg.watermarks = {};
        currentWm = cg.watermarks[pid] || null;
        setter = next => { cg.watermarks[pid] = next; };
      } else {
        const ov = registryStore.ensureOverride(freshReg, targetWs);
        currentWm = ov.watermarks[pid] || null;
        setter = next => { ov.watermarks[pid] = next; };
      }
      if (currentWm?.messageId === targetMsg.id) return false;
      if (currentWm && Array.isArray(feedList) && nextIdx >= 0) {
        const prevIdx = watermarkIndexInFeed(feedList, currentWm);
        if (prevIdx >= nextIdx) return false;
      } else if (currentWm?.at && targetMsg.at && String(targetMsg.at) < String(currentWm.at)) {
        return false;
      }
      setter({ messageId: targetMsg.id, at: targetMsg.at || now(), updatedAt: now() });
      return true;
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
    const bySinceSeq=Object.hasOwn(input,"sinceSeq") && input.sinceSeq !== undefined;
    if (Object.hasOwn(input,"forceRefresh") && typeof input.forceRefresh !== "boolean")
      return err("forceRefresh 须为布尔值。",400);
    if (Object.hasOwn(input,"includeImplicitSingle") && typeof input.includeImplicitSingle !== "boolean")
      return err("includeImplicitSingle 须为布尔值。",400);
    if (bySinceSeq) {
      if (action!=="history" || !Number.isInteger(input.sinceSeq) || input.sinceSeq < 0)
        return err("sinceSeq 须为 history 操作的非负整数。",400);
      if (input.cursor!==undefined || input.messageId!==undefined || bySenderRequest || Object.hasOwn(input,"participantsOnly"))
        return err("按 sinceSeq 增量读取时请勿与 cursor、messageId、sentRequestId 或 participantsOnly 并用。",400);
    }
    if (bySenderRequest && (action!=="history" || !idOk(input.sentRequestId) ||
      input.messageId!==undefined || input.cursor!==undefined || input.requestId!==undefined))
      return err("查询已发记录请只给原发送编号。",400);
    const roster=Object.hasOwn(input,"participantsOnly");
    const byThread=action==="history" && Object.hasOwn(input,"threadId");
    if (roster && (action!=="history" || input.participantsOnly!==true || byThread || bySenderRequest ||
        input.messageId!==undefined || input.cursor!==undefined))
      return err("只查群成员时请勿同时查询消息。",400);
    if (byThread && (!idOk(input.threadId) || bySenderRequest || input.messageId!==undefined || input.replyTo!==undefined))
      return err("请按群和讨论串查询，不与单条消息或原请求号并用。",400);
    const linked=(!byThread && Object.hasOwn(input,"threadId")) ||
      ["refMessageId","refVersionId","placement"].some(k=>Object.hasOwn(input,k));
    if (linked && action!=="send") return err("引用和版本只能随群消息提交。",400);
    if (Object.hasOwn(input,"refMessageId")) {
      if (!idOk(input.refMessageId) || input.replyTo!==undefined && input.replyTo!==input.refMessageId)
        return err("原话与回复对象不一致。",400);
      input={...input,replyTo:input.refMessageId};
    }
    if (Object.hasOwn(input,"anonymousSeat")) {
      if (typeof input.anonymousSeat!=="boolean") return err("anonymousSeat 须为布尔值。",400);
      if (input.anonymousSeat===true && action!=="send") return err("公共匿名席仅可用于发送群消息。",400);
      if (input.anonymousSeat===true && paired.deviceId) return err("外部盲审匿名席仅支持本机中枢直连调用。",403);
    }
    const agent=actor!==undefined||sessionId!==undefined;
    const externalAnonymousGuest = Boolean(
      input.anonymousSeat === true
      && action === "send"
      && !paired.deviceId
      && (!agent || !validRoomAddress(actor, sessionId)),
    );
    const trustedReadOnlyObserver = Boolean(
      agent
      && paired?.trustedReadOnlyObserver === true
      && !paired.deviceId
      && (action === "history" || action === "context")
      && canObserveProject(actor)
      && (sessionId === undefined || sessionId === null || sessionId === ""),
    );
    if (agent && !trustedReadOnlyObserver && !externalAnonymousGuest && (paired.deviceId || !validRoomAddress(actor,sessionId)))
      return err("只接受原会话或已配对机主身份。",403);
    const owner=!agent && !externalAnonymousGuest;
    const me=trustedReadOnlyObserver
      ? ""
      : (externalAnonymousGuest
        ? ("guest:" + hash([String(actor || "blind-reviewer"), String(sessionId || "")]).slice(0, 16))
        : (agent ? keyOf(actor, sessionId) : "owner"));
    let pins=null;
    if (input.recipientRefs!==undefined) {
      if (!owner || !["send","join"].includes(action)) return err("收件标记只用于机主确认的发送或邀请。",403);
      const refs=input.recipientRefs;
      if (!refs || typeof refs!=="object" || Array.isArray(refs)) return changedTarget();
      pins=Object.keys(refs).sort().map(id=>[id,refs[id]]);
      if (!pins.length || pins.length>100 || pins.some(([id,ref])=>!/^p-[a-f0-9]{22}$/.test(id) ||
        typeof ref!=="string" || !/^[a-f0-9]{32}$/.test(ref))) return changedTarget();
    }
    if (Object.hasOwn(input,"anonymous")) {
      if (typeof input.anonymous!=="boolean") return err("anonymous 须为布尔值。",400);
      if (input.anonymous===true && action!=="send") return err("匿名开关只能随群消息发送使用。",400);
    }
    if (action==="conversation" && !owner) return err("请由机主打开成员私聊。",403);
    if (action==="pending" && (!agent || trustedReadOnlyObserver || !me)) return err("待回复列表只限已加入的原会话查询。",403);
    const threadAndClaimReadActions=["thread_view","thread_list","claim_list","claim_affected","requirement_snapshot"];
    const threadAndClaimWriteActions=["thread_include","thread_exclude","thread_mainline","claim_create","claim_note","claim_cite","claim_ack"];
    const groupMgmtActions=["create_group","kick","mute_member","rename_group","dissolve_group","catchup_remind"];
    const draftActions=["draft_get","draft_sync","draft_clear"];
    if (groupMgmtActions.includes(action) && !owner) return err("群管理操作仅限机主执行。",403);
    if (draftActions.includes(action) && !owner) return err("共享草稿仅限机主窗口同步。",403);
    if (!["projects","pending","history","context","conversation","join","send","ack","status",...groupMgmtActions,...threadAndClaimReadActions,...threadAndClaimWriteActions,...draftActions].includes(action))
      return err("未知群操作",400);
    if (draftActions.includes(action)) {
      if (!good(ws, 512)) return err("共享草稿需要指定有效的群聊标识。", 400);
      if (action === "draft_get") return roomDraftStore.get(ws);
      if (action === "draft_sync") {
        return roomDraftStore.sync(ws, {
          text: input.draftText !== undefined ? input.draftText : (input.text ?? ""),
          meta: input.draftMeta,
          clientId: input.draftClientId,
          expectedRevision: input.expectedRevision,
          draftRevision: input.draftRevision,
        });
      }
      return roomDraftStore.clear(ws, {
        expectedRevision: input.expectedRevision,
        draftRevision: input.draftRevision,
        clientId: input.draftClientId,
      });
    }
    if (Object.hasOwn(input, "draftRevision") && input.draftRevision !== undefined) {
      if (!owner || action !== "send") return err("draftRevision 仅可随发送群消息提交。", 400);
      if (typeof input.draftRevision !== "number" || !Number.isInteger(input.draftRevision) || input.draftRevision < 0)
        return err("draftRevision 须为非负整数。", 400);
    }
    if (action==="projects" && owner && input.summary!=="overview" && input.includeImplicitSingle!==false) {
      const reg=registryStore.read();
      const customItems=reg.customGroups
        .filter(cg=>cg && isCustomGroupId(cg.id) && !cg.dissolved)
        .map(cg=>({workspaceDir:cg.id,title:cg.title||"自建群聊",active:false,isCustomGroup:true,kind:"custom",createdAt:cg.createdAt||""}));
      return {ok:true,projects:[{workspaceDir:all,title:"全部活跃会话",active:false},...customItems,...projects()]};
    }
    const reading=["projects","pending","history","context",...threadAndClaimReadActions].includes(action);
    const forceRefresh = input.forceRefresh === true;
    const customPre = customRoomScope(input);
    const explicitSingleScope = Boolean(ws && typeof ws === "string" && action !== "projects" && action !== "create_group");
    const singlePhysicalOnly = Boolean(
      explicitSingleScope &&
      !isVirtualWs(ws) &&
      agent &&
      !customPre &&
      ["history", "context", "send", "ack", "status", "pending", ...threadAndClaimReadActions, ...threadAndClaimWriteActions].includes(action),
    );
    const onlyVirtualWs = explicitSingleScope ? ws : null;
    const isBroadcastSend = action === "send" && input.broadcast === true;
    const hasPinnedRefs = action === "send" && input.recipientRefs !== undefined;
    const queryTimeoutForWait = Number.isFinite(hostQueryTimeoutMs) && hostQueryTimeoutMs > 0 ? hostQueryTimeoutMs : HOST_QUERY_TIMEOUT_MS;
    const resolveWriteSessions = () => {
      if (agent) return serviceSessions(true, false);
      if (action === "conversation") return serviceSessions(true, true);
      if (forceRefresh || action === "join" || action === "create_group" || hasPinnedRefs) {
        return serviceSessions(true, false);
      }
      if (isBroadcastSend) {
        const broadcastSoftWait = Math.min(800, Math.max(defaultStaleWait, Math.floor(queryTimeoutForWait * 0.25)));
        return serviceSessions(true, false, { allowStaleOnSlow: true, staleWaitMs: broadcastSoftWait });
      }
      // Ordinary non-broadcast owner writes (e.g. mobile direct/group send, mute, kick, ack, claims)
      // reuse a recent valid catalog snapshot via stale-while-revalidate so one slow host cannot stall sends.
      return serviceSessions(false, false);
    };
    const usedStaleCandidateForWrite = !reading && !agent && !forceRefresh &&
      !["conversation", "join", "create_group"].includes(action) && !isBroadcastSend && !hasPinnedRefs;
    let [hosts,entries]=reading
      ? await Promise.all([
          agent ? agentSessions() : serviceSessions(forceRefresh, false, { readOnly: true }),
          singlePhysicalOnly
            ? mounts([ws])
            : (agent ? agentMounts() : sharedRows({ onlyVirtualWs })),
        ])
      : [
          await resolveWriteSessions(),
          singlePhysicalOnly ? await mounts([ws]) : await mounts(),
        ];
    // For writes, take a fresh snapshot after asynchronous discovery. There
    // is no await between this point and the reservation of a new message.
    // An owner may have removed this session while its host lookup waited.
    let capturedData = reading && !agent && !singlePhysicalOnly
      ? entries
      : capture(entries, registryStore.read(), { onlyVirtualWs });
    let {people,scopes,reg}=index(capturedData,hosts);
    // If an owner non-broadcast write used a cached SWR snapshot and an addressed target
    // is missing (e.g., just came online), do one targeted fresh refresh before rejecting.
    if (usedStaleCandidateForWrite && action === "send" && Array.isArray(input.targets) && input.targets.length > 0) {
      const prelimScope = ws ? scopes.get(ws) : null;
      const missingTarget = input.targets.some(tid => {
        const p = people.map.get(tid);
        if (!p) return true;
        if (!prelimScope) return false;
        if (prelimScope.kicked?.has(p.id) || prelimScope.pending?.has(p.id)) return true;
        if (prelimScope.isCustomGroup) return !(prelimScope.customActive?.has(p.id) || prelimScope.explicit?.has(p.id));
        return !(prelimScope.explicit?.has(p.id) || (prelimScope.workspaceDir === all ? p.active :
          p.dirs.has(prelimScope.workspaceDir) || [...p.dirs].some(dir => sameWorkspace(dir, prelimScope.workspaceDir))));
      });
      if (missingTarget) {
        hosts = await serviceSessions(true, false);
        entries = singlePhysicalOnly ? await mounts([ws]) : await mounts();
        capturedData = capture(entries, registryStore.read(), { onlyVirtualWs });
        ({ people, scopes, reg } = index(capturedData, hosts));
      }
    }
    const isMuted=(g,pid)=>Boolean(g?.muted?.has(pid));
    const member=(g,p)=>{
      if (!p || g.kicked.has(p.id) || g.pending.has(p.id)) return false;
      if (g.isCustomGroup) return g.customActive.has(p.id) || g.explicit.has(p.id);
      return g.explicit.has(p.id) || (g.workspaceDir===all ? p.active :
        p.dirs.has(g.workspaceDir) || [...p.dirs].some(dir=>sameWorkspace(dir,g.workspaceDir)));
    };
    const appendSystem=(timeline,title,text,targetWs)=>{
      const sysSeq=nextRoomSeq(targetWs || all, timeline);
      const sysAt=now();
      const sysMsg={id:"room-"+randomUUID(),seq:sysSeq,at:sysAt,from:"系统",fromId:"system",kind:"system",title,broadcast:false,text,targets:[]};
      timeline.append({kind:"sync",actor:"human",topic:"project-room",summary:text,data:{protocol,message:sysMsg}});
      if (targetWs) notifyRoom(targetWs, title, { roomId: targetWs, roomSeq: sysSeq, messageId: sysMsg.id, from: "系统", at: sysAt });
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
        const isAll=item.workspaceDir===all;
        const g=scopes.get(item.workspaceDir);
        if (!g) {
          const isCustomItem=Boolean(item.isCustomGroup);
          return {...item,memberCount:0,activeCount:0,unreadCount:0,pendingInvitationsCount:0,messageCount:0,
            realGroupMessageCount:0,implicitSingleRoom:!isAll && !isCustomItem,
            lastAt:"",lastFrom:"",lastPreview:""};
        }
        const isVirtual=Boolean(g.isVirtual);
        const isCustomItem=Boolean(item.isCustomGroup || g.isCustomGroup);
        const gMembers=[...people.map.values()].filter(p=>member(g,p));
        const { ownerMap: scopeOwnerNames } = buildScopeNameMaps(gMembers, people);
        const feedLetters=isVirtual ? virtualLettersFor(g,scopes,people) : g.letters;
        const feed=makeFeed({workspaceDir:g.workspaceDir,events:isVirtual?[]:g.events,letters:feedLetters,people,roomEvents:g.records,displayNames:scopeOwnerNames});
        let unreadCount=0;
        let realGroupMessageCount=0;
        for (const m of feed) {
          if (m.kind==="group") realGroupMessageCount++;
          if (m.kind!=="group" && m.kind!=="join") continue;
          for (const t of m.targets || []) {
            const read=t.readConfirmed===true || (t.readConfirmed===undefined && confirmedStatus(t.status));
            if (!read) unreadCount++;
          }
        }
        const implicitSingleRoom = Boolean(
          !isAll && !isCustomItem && gMembers.length < 2 && realGroupMessageCount === 0 && g.pending.size === 0
        );
        const last=feed.at(-1);
        return {...item,memberCount:gMembers.length,activeCount:gMembers.filter(p=>p.active).length,
          unreadCount,pendingInvitationsCount:g.pending.size,messageCount:feed.length,
          realGroupMessageCount,implicitSingleRoom,
          lastAt:last?.at || "",lastFrom:last?.from || "",
          lastPreview:last?.text ? String(last.text).replace(/\s+/g," ").trim().slice(0,64) : ""};
      });
      const visibleProjects = input.includeImplicitSingle === true
        ? overviewProjects
        : overviewProjects.filter(p => !p.implicitSingleRoom);
      const allPeopleList=[...people.map.values()].sort(byName);
      const globalOwnerNames=buildDisambiguatedNames(allPeopleList, { mode: "owner" });
      const directory=allPeopleList.map(p=>({
        ...ownerPerson(p, globalOwnerNames),workspaceDir:p.workspaceDir || "",lastAt:p.last || "",
        roomIds:[...scopes.values()].filter(g=>member(g,p)).map(g=>g.workspaceDir),
      }));
      return {ok:true,projects:visibleProjects,directory,
        ...(hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning,
          ...(hosts.missingHosts?.length?{missingHosts:hosts.missingHosts}:{}),
          ...(hosts.hostWarnings?{hostWarnings:hosts.hostWarnings}:{})} : {})};
    }
    const collectPending = (filterWs = "", maxLimit = 20) => {
      const selfPerson = people.map.get(me);
      const collected = [];
      const missedRooms = [];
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
        const safeFeed = rawFeed.map(m => sharedMessage(m, people, sharedMap, scopeWs, exoHome));
        if (isMember) {
          const missedInScope = getMissedSkippedMessages(sc, me, safeFeed);
          if (missedInScope.count > 0) {
            missedRooms.push({
              workspaceDir: scopeWs,
              count: missedInScope.count,
              firstMessageId: missedInScope.firstMessageId,
            });
          }
        }
        const repliedIds = new Set();
        for (const r of rawFeed) {
          if (r.kind === "group" && r.fromId === me && r.replyTo) repliedIds.add(r.replyTo);
        }
        const roomTitle = scopeWs === all
          ? "总群"
          : (sc.title || (scopeWs ? basename(scopeWs) : "项目群"));
        for (let idx = 0; idx < rawFeed.length; idx += 1) {
          const rawMsg = rawFeed[idx];
          const safeMsg = safeFeed[idx];
          seq += 1;
          if (rawMsg.kind !== "group" && rawMsg.kind !== "join") continue;
          if (rawMsg.fromId === me) continue;
          if (!isMember && rawMsg.id !== pendingInviteId) continue;
          const slot = Array.isArray(rawMsg.targets) ? rawMsg.targets.find(t => t.id === me) : null;
          if (!slot || slot.status === "发送失败") continue;
          const replied = repliedIds.has(rawMsg.id) || slot.status === "已回复";
          const flatText = String(safeMsg.text || "").replace(/\s+/g, " ").trim();
          const preview = flatText.length > 80 ? flatText.slice(0, 79).trimEnd() + "…" : flatText;
          collected.push({
            messageId: rawMsg.id,
            workspaceDir: scopeWs,
            roomTitle,
            from: safeMsg.from || "成员",
            fromId: safeMsg.fromId || "",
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
      let missedDuringSkip = null;
      if (missedRooms.length === 1) {
        missedDuringSkip = buildMissedDuringSkipHint(missedRooms[0], { workspaceDir: missedRooms[0].workspaceDir });
      } else if (missedRooms.length > 1) {
        const totalMissed = missedRooms.reduce((sum, r) => sum + r.count, 0);
        missedDuringSkip = {
          count: totalMissed,
          firstMessageId: missedRooms[0].firstMessageId,
          hint: `你免打扰/被跳过期间，共有 ${missedRooms.length} 个群累计 ${totalMissed} 条讨论未读，接话前请先用 exo-room history 读取对应群记录补看。`,
          rooms: missedRooms,
        };
      }
      return { items, totalCount: collected.length, unrepliedCount, missedDuringSkip };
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
      const { items, totalCount, unrepliedCount, missedDuringSkip } = collectPending(ws || "", input.limit ?? 20);
      return {
        ok: true,
        count: items.length,
        totalCount,
        unrepliedCount,
        items,
        ...(missedDuringSkip ? { missedDuringSkip } : {}),
      };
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
      let unmuteExtra = {};
      if (input.muted === false) {
        const scopeLetters = isVirtual ? virtualLettersFor(g, scopes, people) : g.letters;
        const scopeMembers = [...people.map.values()].filter(p => member(g, p));
        const { sharedMap } = buildScopeNameMaps(scopeMembers, people);
        const safeFeed = makeFeed({
          workspaceDir: ws,
          events: isVirtual ? [] : g.events,
          letters: scopeLetters,
          people,
          roomEvents: g.records,
          displayNames: sharedMap,
        }).map(m => sharedMessage(m, people, sharedMap, ws, exoHome));
        const missed = getMissedSkippedMessages(g, target.id, safeFeed);
        unmuteExtra = {
          missedCount: missed.count,
          ...(missed.firstMessageId ? { firstMissedMessageId: missed.firstMessageId } : {}),
        };
      }
      notifyRoom(ws, "mute_member");
      return {ok:true,workspaceDir:ws,participantId:target.id,muted:input.muted,...unmuteExtra};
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
    const followUp=invite && ((action==="history" && !bySenderRequest && !byThread && !roster && input.cursor===undefined &&
      (input.messageId===undefined || input.messageId===invite)) || (action==="ack" && input.messageId===invite) ||
      (action==="send" && !linked && input.replyTo===invite));
    const outsider=agent&&!trustedReadOnlyObserver&&!externalAnonymousGuest&&!followUp&&!member(g,people.map.get(me));
    const blindSeatOutsider = Boolean(
      outsider
      && input.anonymousSeat === true
      && action === "send"
      && !paired.deviceId
      && !(me && g.kicked.has(me)),
    );
    const isExternalBlindSeat = externalAnonymousGuest || blindSeatOutsider;
    // Recipients may age out while an insert is in flight. The original
    // target list grants access to that item alone, never to a newer feed.
    const detached=outsider && !blindSeatOutsider && global && !g.kicked.has(me) && !invite && (action==="ack"||action==="history") &&
      idOk(input.messageId) && receivedOriginal(g.records,input.messageId,{id:me,hostId:actor,sid:sessionId});
    if (outsider && !detached && !blindSeatOutsider) return err("当前原会话未加入该群。"+(invite ?
      "请先用 history 只打开给本人的邀请原件。" : isVirtual || g.kicked.has(me) ?
      "请由机主邀请本会话加入。" : enterProject),403);
    // Preserve the resident host's read-only project view, without granting
    // access to room transcripts, letters, contacts or participant receipts.
    const members=[...people.map.values()].filter(p=>member(g,p)).sort(byName);
    const { ownerMap: ownerNameMap, sharedMap: sharedNameMap } = buildScopeNameMaps(members, people);
    const full=makeFeed({workspaceDir:ws,events:isVirtual?[]:g.events,
      letters:trustedReadOnlyObserver?[]:g.letters,people,roomEvents:trustedReadOnlyObserver?[]:g.records,
      displayNames:ownerNameMap});
    const clientReqByMsgId = new Map();
    if (!trustedReadOnlyObserver) {
      for (const r of g.records || []) {
        const mid = r?.message?.id;
        if (!mid) continue;
        const cid = sanitizeClientRequestId(r.clientRequestId || r.message.clientRequestId || r.message.requestId);
        if (cid && !clientReqByMsgId.has(mid)) clientReqByMsgId.set(mid, cid);
      }
    }
    let assignedSeq = 0;
    for (const m of full) {
      const persistedSeq = Number.isSafeInteger(m?.seq) && m.seq > 0 ? m.seq : 0;
      assignedSeq = persistedSeq > assignedSeq ? persistedSeq : assignedSeq + 1;
      m.seq = assignedSeq;
      const cid = sanitizeClientRequestId(m.clientRequestId || m.requestId || clientReqByMsgId.get(m.id));
      if (cid) {
        m.clientRequestId = cid;
        m.requestId = cid;
      } else {
        delete m.clientRequestId;
        delete m.requestId;
      }
      const version=submittedVersion(m);
      if (version) m.refVersionId=version;
      if (m.threadId && (m.threadPlacement==="thread" || m.threadPlacement==="main")) m.visibility=m.threadPlacement;
    }
    const latestRoomSeq = rememberRoomSeq(ws, Math.max(assignedSeq, maxRoomSeqFromRecords(trustedReadOnlyObserver ? [] : g.records)));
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
        if ((m?.fromId === "owner" || isAnonymousMessage(m)) && m.replyTo) ownerRepliedTo.add(m.replyTo);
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
    const ownerSafeFeed = owner ? full.map(m => sharedMessage(m, people, sharedNameMap, ws, exoHome)) : null;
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
      const liveStatus = p.statusText && p.statusText !== "待命中" ? p.statusText : "";
      if (waitingOwner) activityText = "停下来等你指示";
      else if (declared) {
        activityText = `[${declared.scopeLabel}${declared.etaText ? " · " + declared.etaText : ""}] ${declared.task}`;
      } else if (p.busy) {
        activityText = liveStatus
          ? liveStatus
          : (p.liveSummary
            ? p.liveSummary
            : (p.projectName ? ("正在「" + p.projectName + "」处理任务") : "正在运行处理任务"));
      } else if (lastMsg?.milestone) activityText = "刚汇报：" + String(lastMsg.milestone).slice(0, 22);
      else if (p.active) activityText = lastMsg?.text ? ("活跃 · 最近发过：" + String(lastMsg.text).replace(/\s+/g, " ").slice(0, 20)) : "在线空闲";
      else activityText = "当前闲置";
      const candidateTimes = [p.lastActiveAt, declared?.updatedAt, lastMsg?.at, p.last, p.at].filter(Boolean);
      candidateTimes.sort();
      const lastActiveAt = candidateTimes.at(-1) || "";
      const missedForOwner = ownerSafeFeed ? getMissedSkippedMessages(g, p.id, ownerSafeFeed) : null;
      const effectiveRunState = effectiveBusy ? "RUN_STATE_RUNNING" : (p.runState || "RUN_STATE_UNKNOWN");
      const effectivePhase = effectiveBusy
        ? (p.phase && p.phase !== "idle" ? p.phase : "waiting_llm")
        : (effectiveRunState === "RUN_STATE_IDLE" ? "idle" : (p.phase || ""));
      return {
        ...ownerPerson(p, ownerNameMap),
        muted: isMuted(g, p.id),
        ...(missedForOwner?.count > 0 ? { missedSkippedCount: missedForOwner.count, firstMissedMessageId: missedForOwner.firstMessageId } : {}),
        busy: effectiveBusy,
        runState: effectiveRunState,
        ...(effectivePhase ? { phase: effectivePhase } : {}),
        ...(p.statusText ? { statusText: p.statusText } : {}),
        ...(p.toolName ? { toolName: p.toolName } : {}),
        ...(typeof p.stepIndex === "number" ? { stepIndex: p.stepIndex } : {}),
        ...(p.phaseSince ? { phaseSince: p.phaseSince } : {}),
        ...(p.latestError ? { latestError: p.latestError } : {}),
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
    if (roster) return {ok:true,workspaceDir:ws,title:g.title,participantsOnly:true,participants};
    if (action==="conversation") return roomConversation(input,{owner,members,hosts,messages:full,workspaceDir:ws,scopes});
    // Default to sanitized ordinary-member view; only verified local/paired owner reads receive selfAnonymous markers.
    const isOwnerAdminView = owner && !trustedReadOnlyObserver && !Object.hasOwn(input, "participantId");
    const nonOwnerAnonMsgIds = new Set();
    for (const r of g.records || []) {
      const mid = r?.message?.id;
      if (!mid || !isAnonymousMessage(r.message)) continue;
      if (r.anonymousAudit?.isOwner === false || r.agentAnonymous === true || r.externalBlindSeat === true) {
        nonOwnerAnonMsgIds.add(mid);
      }
    }
    let shared;
    const sharedMessages=()=>shared??=full.map(m=>sharedMessage(m,people,sharedNameMap,ws,exoHome));
    const messages=isOwnerAdminView?full:sharedMessages();
    const sharedCloakIdentity = roomAnonymousIdentity(ws, exoHome);
    const SHARED_CLOAK_DESC = "群内所有成员、机主及外部盲审模型均可临时匿名发言，适合跳出原人设提出反向质疑";
    const sharedCloakContextLine = `常驻虚拟席位 · 公共匿名席（${sharedCloakIdentity.anonymousAlias}）：${SHARED_CLOAK_DESC}。任意成员发信时传 anonymous: true 即可共用此席位。`;
    const context=(missedDuringSkip = null)=>{
      const rawCtx = buildRoomContext({title:g.title,workspaceDir:ws,messages:sharedMessages(),participants:sharedMembers,
        events:isVirtual?[]:g.events,state:isVirtual?null:g.kernel.getState(),global,customGroup:isCustom,
        missedDuringSkip,
        computeBrief:typeof getComputeBrief==="function"?getComputeBrief():""});
      const marker = "\n\n最近群消息";
      const pos = rawCtx.indexOf(marker);
      if (pos >= 0) return rawCtx.slice(0, pos) + "\n" + sharedCloakContextLine + rawCtx.slice(pos);
      return rawCtx + "\n\n" + sharedCloakContextLine;
    };
    for (const m of messages) {
      const isAnonMsg = isAnonymousMessage(m);
      const ownAnon = isOwnerAdminView && isAnonMsg && !nonOwnerAnonMsgIds.has(m.id);
      if (ownAnon) {
        const anonId = anonymousIdOf(m, ws, exoHome);
        const anonAlias = anonymousAliasOf(m, ws, exoHome);
        m.fromId = anonId;
        m.from = anonAlias;
        m.anonymous = true;
        m.anonymousId = anonId;
        m.anonymousAlias = anonAlias;
        m.self = true;
        m.selfAnonymous = true;
      } else if (isAnonMsg) {
        const anonId = anonymousIdOf(m, ws, exoHome);
        const anonAlias = anonymousAliasOf(m, ws, exoHome);
        m.fromId = anonId;
        m.from = anonAlias;
        m.self = false;
        m.broadcast = false;
        if (isOwnerAdminView) {
          m.anonymous = true;
          m.anonymousId = anonId;
          m.anonymousAlias = anonAlias;
          m.selfAnonymous = false;
        }
      } else {
        m.self = m.fromId === me;
        if (!isOwnerAdminView && m.self && !isAnonymousMessage(m)) {
          const ownCid = clientReqByMsgId.get(m.id);
          if (ownCid) {
            m.clientRequestId = ownCid;
            m.requestId = ownCid;
          }
        }
      }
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
      const missedForSelf = (agent && !trustedReadOnlyObserver && me)
        ? buildMissedDuringSkipHint(getMissedSkippedMessages(g, me, sharedMessages()))
        : null;
      return {
        ok:true,
        workspaceDir:ws,
        context:context(missedForSelf),
        ...(missedForSelf ? { missedDuringSkip: missedForSelf } : {}),
      };
    }
    if (action==="catchup_remind") {
      if (!owner) return err("补读提醒仅限机主触发。", 403);
      if (!idOk(input.participantId)) return err("请指定要提醒补读的群成员。", 400);
      if (!idOk(input.requestId)) return err("补读提醒需要有效的唯一请求号 requestId。", 400);
      const target = people.map.get(input.participantId);
      if (!target || !member(g, target)) return err("该成员当前不在本群中。", 404);
      if (!target.canSend) return err("该成员暂不支持原会话收件。", 409);
      if (!allowed(isVirtual ? "" : ws)) return err("自动执行已暂停或策略暂不允许发送。", 403);
      const remindKey = hash([me, paired.deviceId || "", ws, "catchup_remind", target.id, input.requestId]);
      if (catchupRemindCache.has(remindKey)) {
        return { ...catchupRemindCache.get(remindKey), replay: true };
      }
      const missed = getMissedSkippedMessages(g, target.id, sharedMessages());
      if (missed.count <= 0) {
        const res = {
          ok: true,
          workspaceDir: ws,
          participantId: target.id,
          reminded: false,
          missedCount: 0,
          note: "该成员目前没有未补读的跳过消息。",
        };
        catchupRemindCache.set(remindKey, res);
        return res;
      }
      const targetForDispatch = isVirtual && target.hostId === "antigravity" && target.nativeDir
        ? { ...target, workspaceDir: target.nativeDir }
        : target;
      const customBody = catchupReminderBody({
        missed,
        ws,
        global,
        isCustomGroup: isCustom,
        roomTitle: g.title,
      });
      let delivery;
      try {
        delivery = await dispatchRoom(
          targetForDispatch,
          {
            message: { id: "catchup-" + remindKey.slice(0, 12), kind: "group", text: customBody, targets: [] },
            customBody,
            customIdempotencyKey: "room-catchup-" + remindKey.slice(0, 24),
            snapshot: "",
            replyPreview: "",
            ws,
            request: remindKey,
            global,
            isCustomGroup: isCustom,
            roomTitle: g.title,
          },
          { allowed, getRelay, getCodex, scriptPath },
        );
      } catch {
        delivery = { status: "未确认", error: "暂未确认送达，不自动重发。" };
      }
      const { deliveryProof: _dp, ...cleanDelivery } = delivery || {};
      const res = {
        ok: true,
        workspaceDir: ws,
        participantId: target.id,
        reminded: true,
        missedCount: missed.count,
        firstMissedMessageId: missed.firstMessageId,
        delivery: cleanDelivery,
      };
      catchupRemindCache.set(remindKey, res);
      if (catchupRemindCache.size > 200) {
        const oldest = catchupRemindCache.keys().next().value;
        if (oldest) catchupRemindCache.delete(oldest);
      }
      return res;
    }
    const attachMessageProvenanceAndThreads = (targetMsgs) => {
      if (!Array.isArray(targetMsgs) || !targetMsgs.length) return targetMsgs;
      const listedAnchors = provenanceStore.listAnchors({ workspaceDir: ws, isOwnerView: isOwnerAdminView });
      const anchorsByMsg = new Map();
      for (const rawAnc of listedAnchors.anchors || []) {
        const anc = projectAnchorForViewer(rawAnc, { isOwnerView: isOwnerAdminView });
        if (!anc) continue;
        const msgIds = new Set();
        if (anc.messageId) msgIds.add(anc.messageId);
        for (const t of Array.isArray(anc.targets) ? anc.targets : []) {
          if (t?.messageId) msgIds.add(t.messageId);
        }
        for (const mid of msgIds) {
          let arr = anchorsByMsg.get(mid);
          if (!arr) { arr = []; anchorsByMsg.set(mid, arr); }
          const notes = Array.isArray(anc.notes) ? anc.notes : [];
          arr.push({
            anchorId: anc.anchorId,
            kind: anc.kind,
            ...(anc.quote ? { quote: anc.quote } : {}),
            ...(anc.caption ? { caption: anc.caption } : {}),
            ...(anc.attachmentId ? { attachmentId: anc.attachmentId } : {}),
            ...(anc.fileName ? { fileName: anc.fileName } : {}),
            ...(anc.sha256 ? { sha256: anc.sha256 } : {}),
            ...(anc.region ? { region: anc.region } : {}),
            ...(anc.authorName ? { authorName: anc.authorName } : {}),
            ...(anc.authorId ? { authorId: anc.authorId } : {}),
            corrected: anc.corrected === true,
            ...(anc.latestCorrectionText ? { latestCorrectionText: anc.latestCorrectionText } : {}),
            ...(anc.correctedAt ? { correctedAt: anc.correctedAt } : {}),
            hasDispute: anc.hasDispute === true,
            hasRequirementChange: anc.hasRequirementChange === true,
            isRequirement: anc.isRequirement === true,
            ...(anc.requirementStatus ? { requirementStatus: anc.requirementStatus } : {}),
            noteSeq: Number(anc.noteSeq) || 0,
            evidenceCount: notes.filter(n => n.type === "evidence").length,
            disputeCount: notes.filter(n => n.type === "dispute").length,
            correctionCount: notes.filter(n => n.type === "correction").length,
            requirementChangeCount: notes.filter(n => n.type === "requirement_change").length,
            notes,
          });
        }
      }
      const listedThreads = threadLinksStore.listThreads({ workspaceDir: ws, messages });
      const threadByRoot = new Map();
      const threadByIncluded = new Map();
      for (const th of listedThreads.threads || []) {
        const brief = {
          threadId: th.threadId,
          rootMessageId: th.rootMessageId,
          messageCount: th.messageCount,
          ...(th.title ? { title: th.title } : {}),
          ...(th.latestMainlineNote ? { latestMainlineNote: th.latestMainlineNote } : {}),
        };
        threadByRoot.set(th.rootMessageId, brief);
        for (const incId of th.includedMessageIds || []) {
          if (!threadByIncluded.has(incId)) threadByIncluded.set(incId, brief);
        }
      }
      const participantsById = owner && !trustedReadOnlyObserver
        ? new Map((participants || []).map(p => [p.id, p]))
        : null;
      const nowMsForReceipts = Date.now();
      return targetMsgs.map(m => {
        if (!m?.id) return m;
        const reconciledTargets = participantsById && Array.isArray(m.targets) && m.targets.length
          ? m.targets.map(t => reconcileRoomReceiptForLiveState(t, {
              messageAt: m.at,
              messageKind: m.kind,
              participant: participantsById.get(t.id) || null,
              nowMs: nowMsForReceipts,
            }))
          : null;
        const msgAnchors = anchorsByMsg.get(m.id);
        const staleCites = [];
        for (const ck of ["room_message", "summary"]) {
          const insp = provenanceStore.inspectConsumerCitations({
            consumerKind: ck,
            consumerId: m.id,
            isOwnerView: isOwnerAdminView,
          });
          if (insp.ok && insp.hasStaleCitations) {
            for (const c of insp.citations || []) {
              if (!c.stale) continue;
              staleCites.push({
                citationId: c.citationId,
                consumerKind: c.consumerKind,
                sectionKey: c.sectionKey,
                anchorId: c.anchorId,
                badge: c.badge,
                currentNoteSeq: c.currentNoteSeq,
                baselineSeq: c.baselineSeq,
                hasNewCorrection: c.hasNewCorrection,
                hasNewDispute: c.hasNewDispute,
                hasNewEvidence: c.hasNewEvidence,
                hasNewRequirementChange: c.hasNewRequirementChange,
                updates: c.updates,
                anchor: c.anchor ? projectAnchorForViewer(c.anchor, { isOwnerView: isOwnerAdminView }) : null,
              });
            }
          }
        }
        const thBrief = threadByRoot.get(m.id) || threadByIncluded.get(m.id) || null;
        if (!reconciledTargets && !msgAnchors?.length && !staleCites.length && !thBrief) return m;
        return {
          ...m,
          ...(reconciledTargets ? { targets: reconciledTargets } : {}),
          ...(msgAnchors?.length ? { claimAnchors: msgAnchors } : {}),
          ...(staleCites.length ? { staleCitations: staleCites } : {}),
          ...(thBrief ? { threadSummary: thBrief } : {}),
        };
      });
    };

    const currentActorId = owner ? "owner" : me;
    const selfPerson = me ? people.map.get(me) : null;
    const currentActorDisplay = owner ? "机主" : ((selfPerson ? roomPerson(selfPerson, sharedNameMap).name : "") || me || actor || "");

    if (action === "thread_view") {
      if (!idOk(input.rootMessageId)) return err("需要有效的 rootMessageId。", 400);
      try {
        const resolved = threadLinksStore.resolveThread({
          workspaceDir: ws,
          rootMessageId: input.rootMessageId,
          messages,
          includeSubReplies: input.includeSubReplies !== false,
          ...(typeof input.title === "string" ? { title: input.title } : {}),
        });
        if (!resolved || resolved.ok !== true) {
          return err(resolved?.error || "无法归集线索。", resolved?.status || 400);
        }
        const resolvedMsgs = Array.isArray(resolved.messages) ? resolved.messages : [];
        if (!resolved.rootFound && resolvedMsgs.length === 0) {
          return err("本群未找到该线索对应的原消息，请刷新后重试。", 404);
        }
        return {
          ...resolved,
          messages: attachMessageProvenanceAndThreads(resolvedMsgs),
        };
      } catch (e) {
        return err("读取线索视图失败：" + (e?.message || "请稍后重试。"), 500);
      }
    }
    if (action === "thread_include") {
      if (!idOk(input.rootMessageId) || !idOk(input.messageId)) return err("需要有效的 rootMessageId 和 messageId。", 400);
      if (!full.some(m => m.id === input.rootMessageId)) return err("本群未找到该线索根消息。", 404);
      if (!full.some(m => m.id === input.messageId)) return err("本群未找到要收入的关联消息。", 404);
      const res = threadLinksStore.includeMessage({
        workspaceDir: ws,
        rootMessageId: input.rootMessageId,
        messageId: input.messageId,
        addedBy: currentActorId,
        ...(typeof input.note === "string" ? { note: input.note } : {}),
        ...(typeof input.title === "string" ? { title: input.title } : {}),
      });
      if (!res.ok) return err(res.error || "收入线索失败。", res.status || 400);
      notifyRoom(ws, "thread_links");
      return res;
    }
    if (action === "thread_exclude") {
      if (!idOk(input.rootMessageId) || !idOk(input.messageId)) return err("需要有效的 rootMessageId 和 messageId。", 400);
      const res = threadLinksStore.excludeMessage({
        workspaceDir: ws,
        rootMessageId: input.rootMessageId,
        messageId: input.messageId,
        removedBy: currentActorId,
      });
      if (!res.ok) return err(res.error || "移出线索失败。", res.status || 400);
      notifyRoom(ws, "thread_links");
      return res;
    }
    if (action === "thread_list") {
      const res = threadLinksStore.listThreads({ workspaceDir: ws, messages });
      if (!res.ok) return err(res.error || "获取线索列表失败。", res.status || 400);
      return res;
    }
    if (action === "thread_mainline") {
      if (!idOk(input.rootMessageId)) return err("需要有效的 rootMessageId。", 400);
      if (!full.some(m => m.id === input.rootMessageId)) return err("本群未找到该线索根消息。", 404);
      const res = threadLinksStore.recordMainlineSummary({
        workspaceDir: ws,
        rootMessageId: input.rootMessageId,
        summaryMessageId: input.summaryMessageId || "",
        kind: input.kind,
        summary: input.summary,
        actor: currentActorDisplay,
        ...(typeof input.title === "string" ? { title: input.title } : {}),
      });
      if (!res.ok) return err(res.error || "记录主线进展失败。", res.status || 400);
      notifyRoom(ws, "thread_links");
      return res;
    }

    if (action === "claim_create") {
      if (input.isRequirement === true && !owner) {
        return err("越权操作：仅机主可登记正式要求锚点。", 403);
      }
      const primaryMsgId = typeof input.messageId === "string" && input.messageId.trim()
        ? input.messageId.trim()
        : (Array.isArray(input.targets) ? input.targets.find(t => t?.messageId)?.messageId || "" : "");
      const origMsg = primaryMsgId ? full.find(m => m.id === primaryMsgId) : null;
      if (primaryMsgId && !origMsg) {
        return err("本群未找到被引用的原消息。", 404);
      }
      const origAnon = Boolean(origMsg && isAnonymousMessage(origMsg));
      let authorId = currentActorId;
      let authorName = currentActorDisplay;
      if (origMsg) {
        if (origAnon) {
          authorId = "owner";
          authorName = "机主";
        } else {
          authorId = origMsg.fromId || currentActorId;
          authorName = origMsg.fromId === "owner"
            ? "机主"
            : (sharedNameMap.get(origMsg.fromId) || origMsg.from || currentActorDisplay);
        }
      }
      const enrichTarget = (rawT) => {
        if (!rawT || typeof rawT !== "object") return rawT;
        const copy = { ...rawT };
        delete copy.path;
        if (copy.kind === "image_region" && origMsg && Array.isArray(origMsg.attachments)) {
          let hitIdx = -1;
          if (Number.isInteger(copy.attachmentIndex) && copy.attachmentIndex >= 0 && copy.attachmentIndex < origMsg.attachments.length) {
            const byPos = origMsg.attachments[copy.attachmentIndex];
            if (byPos && (!copy.attachmentId || byPos.id === copy.attachmentId)) {
              hitIdx = copy.attachmentIndex;
            }
          }
          if (hitIdx < 0 && copy.attachmentId) {
            hitIdx = origMsg.attachments.findIndex(a => a && a.id === copy.attachmentId);
          }
          if (hitIdx < 0 && copy.sha256) {
            hitIdx = origMsg.attachments.findIndex(a => a && a.sha256 === copy.sha256);
          }
          if (hitIdx < 0 && copy.fileName) {
            hitIdx = origMsg.attachments.findIndex(a => a && a.name === copy.fileName);
          }
          const hit = hitIdx >= 0 ? origMsg.attachments[hitIdx] : null;
          if (hit) {
            if (copy.attachmentIndex === undefined) copy.attachmentIndex = hitIdx;
            if (!copy.attachmentId && hit.id) copy.attachmentId = hit.id;
            if (!copy.fileName && !copy.name && hit.name) copy.fileName = hit.name;
            const urlShaMatch = typeof hit.url === "string" ? /\/upload\/sha-([a-f0-9]{16,64})\./i.exec(hit.url) : null;
            if (!copy.sha256 && (hit.sha256 || urlShaMatch?.[1])) copy.sha256 = hit.sha256 || urlShaMatch[1];
            if (!copy.url && hit.url) copy.url = hit.url;
            if (!copy.mime && hit.mime) copy.mime = hit.mime;
            if (copy.size === undefined && Number.isFinite(hit.size)) copy.size = hit.size;
          }
        }
        return copy;
      };
      const enrichedPayload = enrichTarget({
        workspaceDir: ws,
        kind: input.kind,
        ...(Array.isArray(input.targets) ? { targets: input.targets.map(enrichTarget) } : {}),
        ...(input.messageId !== undefined ? { messageId: input.messageId } : {}),
        ...(input.quote !== undefined ? { quote: input.quote } : {}),
        ...(input.charStart !== undefined ? { charStart: input.charStart } : {}),
        ...(input.charEnd !== undefined ? { charEnd: input.charEnd } : {}),
        ...(input.attachmentId !== undefined ? { attachmentId: input.attachmentId } : {}),
        ...(input.attachmentIndex !== undefined ? { attachmentIndex: input.attachmentIndex } : {}),
        ...(input.fileName !== undefined ? { fileName: input.fileName } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.sha256 !== undefined ? { sha256: input.sha256 } : {}),
        ...(input.url !== undefined ? { url: input.url } : {}),
        ...(input.mime !== undefined ? { mime: input.mime } : {}),
        ...(input.size !== undefined ? { size: input.size } : {}),
        ...(input.region !== undefined ? { region: input.region } : {}),
        ...(input.caption !== undefined ? { caption: input.caption } : {}),
        ...(input.filePath !== undefined ? { filePath: input.filePath } : {}),
        ...(input.version !== undefined ? { version: input.version } : {}),
        ...(input.lineStart !== undefined ? { lineStart: input.lineStart } : {}),
        ...(input.lineEnd !== undefined ? { lineEnd: input.lineEnd } : {}),
        ...(input.excerpt !== undefined ? { excerpt: input.excerpt } : {}),
        ...(input.topicKey !== undefined ? { topicKey: input.topicKey } : {}),
        ...(input.isRequirement !== undefined ? { isRequirement: input.isRequirement } : {}),
        ...(input.requirementLabel !== undefined ? { requirementLabel: input.requirementLabel } : {}),
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.supersedesAnchorIds !== undefined ? { supersedesAnchorIds: input.supersedesAnchorIds } : {}),
        ...(input.artifacts !== undefined ? { artifacts: input.artifacts } : {}),
        ...(input.effectiveAt !== undefined ? { effectiveAt: input.effectiveAt } : {}),
        authorId,
        authorName,
        createdBy: currentActorId,
        createdByName: currentActorDisplay,
        ...(origAnon
          ? {
              isAnonymous: true,
              anonymousId: anonymousIdOf(origMsg, ws, exoHome),
              anonymousAlias: anonymousAliasOf(origMsg, ws, exoHome),
            }
          : {}),
        isOwnerView: isOwnerAdminView,
      });
      const res = provenanceStore.createAnchor(enrichedPayload);
      if (!res.ok) return err(res.error || "创建精确引用锚点失败。", res.status || 400);
      const thoughtAttachment = toThoughtAttachmentRef(res.anchor);
      notifyRoom(ws, "claim_provenance");
      return {
        ...res,
        ...(thoughtAttachment ? { thoughtAttachment } : {}),
      };
    }
    if (action === "claim_note") {
      const noteType = typeof input.type === "string" ? input.type.trim() : "";
      if (!NOTE_TYPES.includes(noteType)) {
        return {
          ok: false,
          status: 400,
          code: "INVALID_NOTE_TYPE",
          error: `附注类型必须为以下之一：${NOTE_TYPES.join(", ")}（evidence=补证据，dispute=提异议，correction=仅原作者或机主更正，requirement_change=仅机主登记要求变更）`,
        };
      }
      if (!idOk(input.anchorId)) return err("需要有效的 anchorId。", 400);
      const existing = provenanceStore.getAnchor(input.anchorId, { isOwnerView: true });
      if (!existing) return err(`未找到锚点：${input.anchorId}`, 404);
      if (!sameWorkspace(existing.workspaceDir, ws) && existing.workspaceDir !== ws) {
        return err("该锚点不属于当前群聊。", 403);
      }
      const res = provenanceStore.appendNote({
        anchorId: input.anchorId,
        type: noteType,
        text: input.text,
        actorId: currentActorId,
        actorName: currentActorDisplay,
        isOwner: owner,
        isOwnerView: isOwnerAdminView,
        ...(input.sourceMessageId !== undefined ? { sourceMessageId: input.sourceMessageId } : {}),
        ...(input.attachmentRef !== undefined ? { attachmentRef: input.attachmentRef } : {}),
        ...(input.artifacts !== undefined ? { artifacts: input.artifacts } : {}),
        ...(input.effectiveAt !== undefined ? { effectiveAt: input.effectiveAt } : {}),
        ...(input.supersedesPrevious !== undefined ? { supersedesPrevious: input.supersedesPrevious } : {}),
        ...(input.supersedesAnchorIds !== undefined ? { supersedesAnchorIds: input.supersedesAnchorIds } : {}),
      });
      if (!res.ok) return { ok: false, status: res.status || 400, ...(res.code ? { code: res.code } : {}), error: res.error || "追加附注失败。" };
      notifyRoom(ws, "claim_provenance");
      return res;
    }
    if (action === "claim_list") {
      const res = provenanceStore.listAnchors({
        workspaceDir: ws,
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.topicKey ? { topicKey: input.topicKey } : {}),
        ...(input.messageId ? { messageId: input.messageId } : {}),
        ...(input.attachmentId ? { attachmentId: input.attachmentId } : {}),
        ...(input.sha256 ? { sha256: input.sha256 } : {}),
        ...(input.filePath ? { filePath: input.filePath } : {}),
        ...(input.version ? { version: input.version } : {}),
        isOwnerView: isOwnerAdminView,
      });
      return res;
    }
    if (action === "claim_cite") {
      const res = provenanceStore.registerCitation({
        workspaceDir: ws,
        consumerKind: input.consumerKind || "room_message",
        consumerId: input.consumerId,
        consumerLabel: input.consumerLabel,
        sectionKey: input.sectionKey || "",
        anchorId: input.anchorId,
        ...(input.citedAtNoteSeq !== undefined ? { citedAtNoteSeq: input.citedAtNoteSeq } : {}),
        ...(input.citedAt !== undefined ? { citedAt: input.citedAt } : {}),
        ...(input.effectiveContext !== undefined ? { effectiveContext: input.effectiveContext } : {}),
        isOwnerView: isOwnerAdminView,
      });
      if (!res.ok) return err(res.error || "登记引用失败。", res.status || 400);
      notifyRoom(ws, "claim_provenance");
      return res;
    }
    if (action === "claim_affected") {
      if (input.anchorId) {
        const existing = provenanceStore.getAnchor(input.anchorId, { isOwnerView: true });
        if (!existing) return err(`未找到锚点：${input.anchorId}`, 404);
        if (!sameWorkspace(existing.workspaceDir, ws) && existing.workspaceDir !== ws) {
          return err("该锚点不属于当前群聊。", 403);
        }
        const res = provenanceStore.findAffectedByAnchor(input.anchorId, { isOwnerView: isOwnerAdminView });
        if (!res.ok) return err(res.error || "反查受影响引用失败。", res.status || 400);
        return res;
      }
      if (input.consumerId) {
        const res = provenanceStore.inspectConsumerCitations({
          consumerKind: input.consumerKind || "room_message",
          consumerId: input.consumerId,
          ...(input.sectionKey !== undefined ? { sectionKey: input.sectionKey } : {}),
          isOwnerView: isOwnerAdminView,
        });
        if (!res.ok) return err(res.error || "检查消费方引用失败。", res.status || 400);
        return res;
      }
      return err("请提供 anchorId 或 consumerId 以反查引用影响。", 400);
    }
    if (action === "claim_ack") {
      if (!idOk(input.citationId)) return err("需要有效的 citationId。", 400);
      const res = provenanceStore.acknowledgeCitationUpdate({
        citationId: input.citationId,
        ...(input.reviewedUpToSeq !== undefined ? { reviewedUpToSeq: input.reviewedUpToSeq } : {}),
        reviewedBy: currentActorDisplay,
        ...(typeof input.reviewNote === "string" ? { reviewNote: input.reviewNote } : {}),
        isOwnerView: isOwnerAdminView,
      });
      if (!res.ok) return err(res.error || "确认引用更新失败。", res.status || 400);
      notifyRoom(ws, "claim_provenance");
      return res;
    }
    if (action === "requirement_snapshot") {
      const res = provenanceStore.getEffectiveRequirementSnapshot({
        workspaceDir: ws,
        ...(input.topicKey ? { topicKey: input.topicKey } : {}),
        ...(input.asOf !== undefined ? { asOf: input.asOf } : {}),
        isOwnerView: isOwnerAdminView,
      });
      if (!res.ok) return err(res.error || "获取当前有效要求快照失败。", res.status || 400);
      return res;
    }

    if (action==="history") {
      if (followUp) {
        const m=messages.find(row=>row.id===invite && row.kind==="join" && row.targets.some(t=>t.id===me));
        if (!m) return err("未查到本人的邀请原件，请核对邀请。",403);
        await autoMarkRead([m]);
        return {ok:true,workspaceDir:ws,roomSeq:latestRoomSeq,invitationOnly:true,participants:[],candidates:[],
          messages:[{...m,targets:m.targets.filter(t=>t.id===me)}],
          guide:"这里只展示给本人的邀请。入群后用 context 读接班资料，再用 history 查看原件。"};
      }
      if (bySenderRequest) {
        const request=hash([me,paired.deviceId||"",ws,input.sentRequestId]);
        const isSenderMatch = msg => Boolean(msg && (msg.fromId === me || (isOwnerAdminView && isAnonymousMessage(msg))));
        const originals=g.records.filter(r=>r.request===request && isSenderMatch(r.message) && r.message.kind==="group");
        const foundMsg=originals.length===1 ? messages.find(row=>row.id===originals[0].message.id && isSenderMatch(row)) : null;
        if (!foundMsg) return {...err("还未核对到这条已发记录，请稍后查看。",404),found:false,sentRequestId:input.sentRequestId,workspaceDir:ws,roomSeq:latestRoomSeq};
        const safeReq = sanitizeClientRequestId(input.sentRequestId);
        const m = safeReq && !foundMsg.requestId
          ? { ...foundMsg, clientRequestId: safeReq, requestId: safeReq }
          : foundMsg;
        return {ok:true,found:true,workspaceDir:ws,roomSeq:latestRoomSeq,title:g.title,sentRequestId:input.sentRequestId,participants:[],candidates:[],message:m,messages:[m]};
      }
      if (input.messageId !== undefined) {
        if (input.cursor !== undefined || !idOk(input.messageId))
          return err("查单条原件请只传本群消息号，不与翻页位置并用。",400);
        const m=messages.find(x=>x.id===input.messageId);
        if (!m) return err("本群没有这条消息，请核对群和消息号。",404);
        await autoMarkRead([m]);
        if (agent && !trustedReadOnlyObserver && me && !detached) {
          const safeList = sharedMessages();
          const missed = getMissedSkippedMessages(g, me, safeList);
          if (missed.count === 1 && missed.firstMessageId === m.id) {
            await advanceCatchupWatermark(ws, me, m, safeList);
          }
        }
        if (detached) return {ok:true,workspaceDir:ws,roomSeq:latestRoomSeq,title:g.title,participants:[],candidates:[],
          detached:true,messages:[{...m,targets:m.targets.filter(t=>t.id===me)}]};
        return {ok:true,workspaceDir:ws,roomSeq:latestRoomSeq,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,...(isOwnerAdminView?{recipientRefsSupported:true,ownerAnonymousAlias:roomAnonymousIdentity(ws, exoHome).anonymousAlias}:{}),candidates:[],messages:attachMessageProvenanceAndThreads([m])};
      }
      // Only explicit membership counts. The quoted original remains addressable
      // through replyTo and must not be auto-read by opening a related thread.
      const rows=byThread?messages.filter(m=>m.threadId===input.threadId):messages;
      if (bySinceSeq) {
        const deltaRows = rows.filter(m => Number.isSafeInteger(m.seq) && m.seq > input.sinceSeq);
        const pageMsgs = [];
        let size = 0;
        for (const row of deltaRows) {
          if (pageMsgs.length >= 100) break;
          const n = JSON.stringify(row).length;
          if (size + n > 182000 && pageMsgs.length > 0) break;
          pageMsgs.push(row);
          size += n;
        }
        const hasMore = pageMsgs.length < deltaRows.length;
        await autoMarkRead(pageMsgs);
        if (agent && !trustedReadOnlyObserver && me && !byThread && !detached && pageMsgs.length > 0) {
          await advanceCatchupWatermark(ws, me, pageMsgs.at(-1), sharedMessages());
        }
        const enrichedPageMsgs = attachMessageProvenanceAndThreads(pageMsgs);
        return {ok:true,workspaceDir:ws,roomSeq:latestRoomSeq,sinceSeq:input.sinceSeq,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,
          ...(activeWork.length?{activeWork}:{}),
          ...(isOwnerAdminView?{recipientRefsSupported:true,ownerAnonymousAlias:roomAnonymousIdentity(ws, exoHome).anonymousAlias}:{}),
          ...(owner&&hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
          ...(owner&&hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning,
            ...(hosts.missingHosts?.length?{missingHosts:hosts.missingHosts}:{}),
            ...(hosts.hostWarnings?{hostWarnings:hosts.hostWarnings}:{})} : {}),
          candidates:owner?[...people.map.values()].filter(p=>!g.pending.has(p.id)&&!member(g,p)&&p.canSend).sort(byName).map(ownerView):[],
          pendingInvitations:owner?[...g.pending].map(([id,messageId])=>({...ownerPerson(people.map.get(id), ownerNameMap),messageId})):[],
          ...(byThread?{threadId:input.threadId}:{}),
          messages:enrichedPageMsgs,
          ...(hasMore ? { hasMore: true, nextSinceSeq: pageMsgs.at(-1)?.seq ?? input.sinceSeq } : {})};
      }
      const cursorAt=i=>cursorFor(ws,rows[i].id,byThread?input.threadId:undefined);
      let end=rows.length;
      if (input.cursor) {
        end=rows.findIndex((_,i)=>cursorAt(i)===input.cursor);
        if (end<0) return err("消息位置已变化，请刷新本群。");
      }
      let start=end,size=0;
      while(start>0 && end-start<36) {
        const n=JSON.stringify(rows[start-1]).length;
        if (size+n>182000 && start<end) break;
        size+=n;start--;
      }
      const pageMsgs = rows.slice(start,end);
      await autoMarkRead(pageMsgs);
      if (agent && !trustedReadOnlyObserver && me && !input.cursor && !byThread && !detached && pageMsgs.length > 0) {
        await advanceCatchupWatermark(ws, me, pageMsgs.at(-1), sharedMessages());
      }
      const enrichedPageMsgs = attachMessageProvenanceAndThreads(pageMsgs);
      return {ok:true,workspaceDir:ws,roomSeq:latestRoomSeq,title:g.title,...(isCustom?{isCustomGroup:true,kind:"custom"}:{}),participants,
        ...(activeWork.length?{activeWork}:{}),
        ...(isOwnerAdminView?{
          recipientRefsSupported:true,
          ownerAnonymousAlias:sharedCloakIdentity.anonymousAlias,
          sharedCloakSeat:{
            id:sharedCloakIdentity.anonymousId,
            name:"公共匿名席",
            alias:sharedCloakIdentity.anonymousAlias,
            description:SHARED_CLOAK_DESC,
          },
        }:{
          sharedCloakSeat:{
            id:sharedCloakIdentity.anonymousId,
            name:"公共匿名席",
            alias:sharedCloakIdentity.anonymousAlias,
            usage:"群内所有成员及外部盲审模型均可临时匿名发言，适合跳出原人设提出反向质疑",
          },
        }),
        ...(owner&&hosts.noCodex?{directoryNote:"本机未发现 Codex 入口，可向其他可用会话群发。"}:{}),
        ...(owner&&hosts.directoryWarning?{directoryComplete:false,directoryWarning:hosts.directoryWarning,
          ...(hosts.missingHosts?.length?{missingHosts:hosts.missingHosts}:{}),
          ...(hosts.hostWarnings?{hostWarnings:hosts.hostWarnings}:{})} : {}),
        candidates:owner?[...people.map.values()].filter(p=>!g.pending.has(p.id)&&!member(g,p)&&p.canSend).sort(byName).map(ownerView):[],
        pendingInvitations:owner?[...g.pending].map(([id,messageId])=>({...ownerPerson(people.map.get(id), ownerNameMap),messageId})):[],
        ...(byThread?{threadId:input.threadId}:{}),
        messages:enrichedPageMsgs,...(start>0?{nextCursor:cursorAt(start)}:{})};
    }
    const safeClientRequestId = sanitizeClientRequestId(input.requestId);
    if (!safeClientRequestId) return err("群内操作需有效的唯一请求号",400);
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
      ...(input.keepWorking ? [{keepWorking:true}] : []),
      ...(input.done ? [{done:true}] : []),
      ...(input.mentionTargets?.length ? [{mentionTargets:input.mentionTargets}] : []),
      ...(input.to !== undefined ? [{to:input.to}] : []),
      ...(input.excludeParticipantIds?.length ? [{excludeParticipantIds:input.excludeParticipantIds}] : []),
      ...(input.anonymous === true ? [{anonymous:true}] : []),
      ...(pins?[{pins}]:[]),...(direct?.selections?[direct.selections]:[]),
      ...(linked?[link.fields]:[])]);
    const prior=g.records.find(x=>x.request===request);
    if (prior) {
      if (prior.fingerprint!==fingerprint) return err("同一请求号已用于其他内容，已阻止重复发送。");
      if (action==="ack") return {ok:true,replay:true,acknowledged:true,messageId:prior.messageId};
      if (action==="status") return {ok:true,replay:true,workStatus:prior.workStatus};
      const foundPrior=messages.find(m=>m.id===prior.message?.id);
      const message = foundPrior
        ? (foundPrior.requestId ? foundPrior : { ...foundPrior, clientRequestId: safeClientRequestId, requestId: safeClientRequestId })
        : foundPrior;
      return {ok:true,replay:true,roomSeq:latestRoomSeq,requestId:safeClientRequestId,message,partial:!!message?.targets.some(t=>t.error)};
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
      if (!detached) await advanceCatchupWatermark(ws, me, m, sharedMessages());
      notifyRoom(ws, "ack", { roomId: ws, roomSeq: latestRoomSeq, messageId: m.id, from: currentActorDisplay, at: now() });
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
    let unconfirmedWarning = [];
    if ((agent || isExternalBlindSeat) && !joining && !broadcast && !direct?.targetIds?.length) {
      if (input.to !== undefined && input.mentionTargets !== undefined) {
        return err("请只传 to 或 mentionTargets 中的一项，不要混用。", 400);
      }
      if (input.to !== undefined) {
        if (followUp || detached)
          return err("未完成入群确认或已离群的会话不能点名提醒群内其他成员。", 403);
        const rawList = Array.isArray(input.to) ? input.to : [input.to];
        if (!rawList.length || rawList.length > 4)
          return err("to 点名须指定 1 至 4 位具体同伴。", 400);
        const broadcastWords = new Set(["all", "@all", "everyone", "@everyone", "broadcast", "全员", "@全员", "全群", "@全群", "所有人", "@所有人"]);
        const hostAliases = {
          antigravity: ["antigravity", "ag", "反重力"],
          codex: ["codex", "cx"],
          dsh: ["dsh", "deepseek harness"],
          "web-ai": ["web-ai", "网页ai", "网页 ai"],
        };
        const eligiblePeers = members.filter((p) => p && p.id !== me && member(g, p));
        const toCandidate = (p) => ({
          id: p.id,
          name: roomPerson(p, sharedNameMap).name,
          hostId: p.hostId,
          canSend: Boolean(p.canSend),
        });
        const resolvedIds = [];
        for (const rawItem of rawList) {
          if (typeof rawItem !== "string" || !rawItem.trim() || rawItem.includes("\0") || rawItem.trim().length > 120) {
            return err("to 中的同伴名称格式无效。", 400);
          }
          const rawTrim = rawItem.trim();
          const lowRaw = rawTrim.toLowerCase();
          if (broadcastWords.has(lowRaw)) {
            return err("智能体不可代机主发起全群广播，请指定 1 至 4 位具体同伴。", 403);
          }
          const needle = lowRaw.replace(/^@+/, "").trim();
          if (!needle || broadcastWords.has(needle)) {
            return err("智能体不可代机主发起全群广播，请指定 1 至 4 位具体同伴。", 403);
          }
          const exactById = eligiblePeers.find((p) => p.id.toLowerCase() === needle);
          if (exactById) {
            if (!exactById.canSend) return err("所选点名对象暂不支持原会话收件，未发送。", 409);
            if (missingHostSet.has(exactById.hostId)) {
              return {
                ...err(hosts.hostWarnings?.[exactById.hostId] || hosts.directoryWarning || "目标所属宿主目录未读完，请刷新后再点名。", 409),
                reason: "directory_incomplete",
                affectedHostId: exactById.hostId,
              };
            }
            if (!resolvedIds.includes(exactById.id)) resolvedIds.push(exactById.id);
            continue;
          }
          if (hosts.directoryWarning || missingHostSet.size > 0) {
            return {
              ...err(hosts.directoryWarning || "部分宿主目录未读完，暂不能按名字点名，请刷新后重试或传成员编号。", 409),
              reason: "directory_incomplete",
              missingHosts: hosts.missingHosts || [],
              candidates: eligiblePeers.filter((p) => p.canSend).map(toCandidate),
            };
          }
          const exactMatches = eligiblePeers.filter((p) => {
            const disp = roomPerson(p, sharedNameMap).name.toLowerCase();
            const aliases = hostAliases[p.hostId] || [String(p.hostId || "").toLowerCase()];
            return disp === needle || aliases.includes(needle);
          });
          if (exactMatches.length > 1) {
            return {
              ...err(`群内有 ${exactMatches.length} 位同名同伴匹配「${rawTrim}」，未发送；请从 candidates 中指定成员编号。`, 409),
              reason: "ambiguous_recipient",
              query: rawTrim,
              candidates: exactMatches.map(toCandidate),
            };
          }
          if (exactMatches.length === 0) {
            const partialMatches = eligiblePeers.filter((p) => {
              const disp = roomPerson(p, sharedNameMap).name.toLowerCase();
              return disp.includes(needle);
            });
            const candPool = partialMatches.length > 0 ? partialMatches : eligiblePeers;
            return {
              ...err(
                partialMatches.length > 0
                  ? `「${rawTrim}」只是名称片段而非完整公开名，未自动猜测；请从 candidates 中指定具体成员编号或完整公开名。`
                  : `本群未找到同伴「${rawTrim}」（可能未入群或已退群），未发送，也不会改发全群。`,
                409,
              ),
              reason: partialMatches.length > 0 ? "ambiguous_recipient" : "recipient_not_found",
              query: rawTrim,
              candidates: candPool.filter((p) => p.canSend).map(toCandidate),
            };
          }
          const hit = exactMatches[0];
          if (!hit.canSend) return err(`同伴「${roomPerson(hit, sharedNameMap).name}」暂不支持原会话收件，未发送。`, 409);
          if (missingHostSet.has(hit.hostId)) {
            return {
              ...err(hosts.hostWarnings?.[hit.hostId] || hosts.directoryWarning || "目标所属宿主目录未读完，请刷新后再点名。", 409),
              reason: "directory_incomplete",
              affectedHostId: hit.hostId,
            };
          }
          if (!resolvedIds.includes(hit.id)) resolvedIds.push(hit.id);
        }
        autoTargetIds = resolvedIds;
      } else if (input.mentionTargets !== undefined) {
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
          replyOriginMsg.fromId !== "owner" && replyOriginMsg.fromId !== "system" &&
          !isAnonymousId(replyOriginMsg.fromId) && replyOriginMsg.fromId !== me) {
        const originMember = people.map.get(replyOriginMsg.fromId);
        if (originMember && member(g, originMember) && originMember.canSend && !missingHostSet.has(originMember.hostId)) {
          autoTargetIds = [originMember.id];
        }
      }
      if (autoTargetIds.length && me) {
        const cutoffMs = Date.parse(now()) - 15 * 60 * 1000;
        for (const tid of autoTargetIds) {
          const prevUnacked = [...messages].reverse().find((m) => {
            if (m.fromId !== me || !Array.isArray(m.targets)) return false;
            const tMs = Date.parse(m.at || "");
            if (Number.isFinite(cutoffMs) && Number.isFinite(tMs) && tMs < cutoffMs) return false;
            const slot = m.targets.find((t) => t.id === tid);
            return Boolean(slot && !slot.readConfirmed);
          });
          if (prevUnacked) {
            const p = people.map.get(tid);
            unconfirmedWarning.push({
              participantId: tid,
              name: p ? roomPerson(p, sharedNameMap).name : tid,
              previousMessageId: prevUnacked.id,
              hint: `近期对 ${p ? roomPerson(p, sharedNameMap).name : tid} 还有未签收点名（${prevUnacked.id}），本次已照常发出，提醒勿重复刷屏。`,
            });
          }
        }
      }
    }
    const ids=joining?[input.participantId]:direct?.targetIds|| (autoTargetIds.length ? autoTargetIds : (input.targets||[]));
    if (!Array.isArray(ids)||new Set(ids).size!==ids.length||ids.some(x=>!idOk(x))||ids.length>100) return err("请核对成员名单。",400);
    if ((agent || isExternalBlindSeat) && (joining || broadcast || (ids.length && !direct?.selections && !autoTargetIds.length) || input.targets!==undefined))
      return err("智能体不可代机主发起点名或拉人。",403);
    if (direct?.selections) {
      if (action!=="send" || (isVirtual && !custom) || input.participantId!==undefined)
        return err("只能在所在项目群或已加入的自建群直接点名。",403);
      try { direct.verify(); } catch(e) {return err(e.message || "请重新核对本项目和成员。");}
    }
    if (input.replyTo && !replyOriginMsg) return err("请回复本群已有消息。");
    const attParsed = normalizeAttachments(input.attachments, { exoHome });
    if (!attParsed.ok) return err(attParsed.error, 400);
    const attachments = attParsed.value;
    const textVal = typeof input.text === "string" ? input.text : "";
    const visibleText = textVal.replace(/[\u200B-\u200D\uFEFF\u2060\u00AD]/g, "").trim();
    const allowEmptyWithAttachments = !joining && attachments.length > 0 && !visibleText;
    if (!joining && !allowEmptyWithAttachments && (!visibleText || !good(textVal,6000))) return err("请输入 1 到 6000 字的有效群消息。",400);
    const effectiveText = allowEmptyWithAttachments
      ? (`[发送了 ${attachments.length} 个附件：` + attachments.map(a => a.name).join("、") + "]")
      : textVal;
    let excludedIds = [];
    if (input.excludeParticipantIds !== undefined) {
      if (!owner) return err("临时排除群成员仅限机主全群发时使用。", 403);
      if (!broadcast) return err("excludeParticipantIds 仅可用于全群发消息（broadcast: true）。", 400);
      if (!Array.isArray(input.excludeParticipantIds) || input.excludeParticipantIds.length > 100 ||
          input.excludeParticipantIds.some(x => !idOk(x))) {
        return err("临时排除名单格式无效。", 400);
      }
      const memberIdsSet = new Set(members.map(p => p.id));
      excludedIds = [...new Set(input.excludeParticipantIds)];
      const unknownExcluded = excludedIds.filter(x => !memberIdsSet.has(x));
      if (unknownExcluded.length) {
        return err("临时排除名单包含非本群或未知成员，未发送。", 400);
      }
    }
    const excludedSet = new Set(excludedIds);
    if (broadcast && joining) return err("邀请与群发请分别确认。",400);
    if (broadcast) {
      if (hosts.directoryWarning) return {...err(hosts.directoryWarning),reason:"directory_incomplete"};
      const activeNonMuted=members.filter(p=>!isMuted(g,p.id));
      const activeEligible=members.filter(p=>!isMuted(g,p.id) && !excludedSet.has(p.id));
      const diffAll=audienceChange(ids,members);
      const diffNonMuted=activeNonMuted.length!==members.length ? audienceChange(ids,activeNonMuted) : diffAll;
      const diffEligible=activeEligible.length!==members.length ? audienceChange(ids,activeEligible) : diffAll;
      const allSkippedEmpty=members.length>0 && activeEligible.length===0 && ids.length===0;
      if (diffAll && diffNonMuted && diffEligible && !allSkippedEmpty) return diffAll;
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
    const skippedExcludedIds=broadcast ? members.filter(p=>excludedSet.has(p.id)).map(p=>p.id) : [];
    const skippedParticipantIds=broadcast ? [...new Set([...skippedMutedIds, ...skippedExcludedIds])] : [];
    const deliverTo=broadcast ? to.filter(p=>!isMuted(g,p.id) && !excludedSet.has(p.id)) : to;
    const needsHuman = input.needsHuman === true;
    const milestone = typeof input.milestone === "string" ? input.milestone.trim().slice(0, 80) : "";
    let nextWorkObj = null;
    if (!joining && input.nextWork !== undefined && input.nextWork !== null) {
      const parsed = normalizeWorkDeclaration(input.nextWork, { at: now() });
      if (!parsed.ok) return err(parsed.error, 400);
      nextWorkObj = parsed.value;
    }
    const id="room-"+randomUUID(), at=now();
    const msgSeq = nextRoomSeq(ws, g.timeline, latestRoomSeq);
    if (nextWorkObj) { nextWorkObj.messageId = id; nextWorkObj.startedAt = at; nextWorkObj.updatedAt = at; }
    const isAnonymousSend = Boolean(!joining && (input.anonymous === true || input.anonymousSeat === true || isExternalBlindSeat));
    const isOwnerAnonymousSend = Boolean(isAnonymousSend && owner && !isExternalBlindSeat);
    const anonIdentity = isAnonymousSend ? sharedCloakIdentity : null;
    const senderSharedName = isAnonymousSend
      ? anonIdentity.anonymousAlias
      : (owner ? "机主" : roomPerson(people.map.get(me), sharedNameMap).name);
    const senderId = isAnonymousSend ? anonIdentity.anonymousId : me;
    const targetDisplayForStored = p => roomPerson(p, sharedNameMap);
    // A plain reply on mobile or from the quick-reply tool has only a parent.
    // Preserve the original request fingerprint and the normal display position.
    const parentThread = !joining && input.replyTo && !link.fields.threadId
      ? messages.find(m=>m.id===input.replyTo)?.threadId : undefined;
    // Flatten broadcast side-channel on anonymous messages so AI readers cannot deduce owner privilege.
    const publicBroadcast = isAnonymousSend ? false : broadcast;
    const messageTitle = joining
      ? "邀请入群"
      : needsHuman
        ? (milestone || (isAnonymousSend ? "待讨论确认" : "待机主指示"))
        : milestone
          ? ("里程碑 · " + milestone)
          : (broadcast && !isAnonymousSend)
            ? "全群消息"
            : (direct?.selections || autoTargetIds.length)
              ? "同伴点名"
              : ids.length
                ? "点名"
                : "讨论";
    const message={id,seq:msgSeq,clientRequestId:safeClientRequestId,requestId:safeClientRequestId,at,from:senderSharedName,fromId:senderId,kind:joining?"join":"group",
      title:messageTitle,broadcast:publicBroadcast,
      text:joining?joinText(roomPerson(to[0], sharedNameMap).name):effectiveText,
      ...(isAnonymousSend?{anonymous:true,anonymousId:anonIdentity.anonymousId,anonymousAlias:anonIdentity.anonymousAlias}:{}),
      ...(detailText?{detail:detailText}:{}),
      ...(attachments.length?{attachments}:{}),
      ...(input.keepWorking===true?{keepWorking:true}:{}),
      ...(input.done===true?{done:true}:{}),
      ...(needsHuman?{needsHuman:true}:{}),...(milestone?{milestone}:{}),
      ...(nextWorkObj?{nextWork:nextWorkObj}:{}),
      ...(skippedParticipantIds.length?{skippedParticipantIds}:{}),
      ...(skippedMutedIds.length?{skippedMutedIds}:{}),
      ...(skippedExcludedIds.length?{skippedExcludedIds}:{}),
      ...(parentThread ? {threadId:parentThread,threadPlacement:"main"} : {}),
      ...link.fields,...(input.replyTo?{replyTo:input.replyTo}:{}),targets:deliverTo.map(p=>receipt(targetDisplayForStored(p),{status:"投递中"}))};
    const priorSafeMessages = sharedMessages();
    const missedForSender = (agent && !trustedReadOnlyObserver && !isExternalBlindSeat && me)
      ? buildMissedDuringSkipHint(getMissedSkippedMessages(g, me, priorSafeMessages))
      : null;
    // Only send the full room context snapshot when inviting a new member (`join`).
    // Regular group replies stay compact (eliminating 5KB boilerplate bloat per message).
    const snapshot=(joining && deliverTo.length)?context():"";
    const deliveryMessage = sharedMessage(message, people, sharedNameMap, ws, exoHome);
    const safeEventFrom = isAnonymousSend ? anonIdentity.anonymousAlias : senderSharedName;
    const replyOriginSpeaker = replyOriginMsg
      ? (isAnonymousMessage(replyOriginMsg)
        ? anonymousAliasOf(replyOriginMsg, ws, exoHome)
        : (replyOriginMsg.fromId === "owner"
          ? "机主"
          : (replyOriginMsg.fromId && sharedNameMap.has(replyOriginMsg.fromId)
            ? sharedNameMap.get(replyOriginMsg.fromId)
            : cleanLegacyParticipantName(replyOriginMsg.from || "成员", { historicalFallback: false }))))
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
      const anonymousAuditMeta = isAnonymousSend
        ? {
            ...(isOwnerAnonymousSend ? { ownerAnonymous: true } : { agentAnonymous: Boolean(agent && !isExternalBlindSeat) }),
            ...(isExternalBlindSeat ? { externalBlindSeat: true } : {}),
            anonymousAudit: {
              isOwner: isOwnerAnonymousSend,
              externalBlindSeat: isExternalBlindSeat,
              realFromId: isOwnerAnonymousSend ? "owner" : (me || ""),
              realActor: isOwnerAnonymousSend ? "owner" : (typeof actor === "string" && actor.trim() ? actor.trim() : (isExternalBlindSeat ? "external-blind" : "")),
            },
          }
        : {};
      append({request,clientRequestId:safeClientRequestId,fingerprint,message,...anonymousAuditMeta,...(agent && !isVirtual && !isAnonymousSend && !isExternalBlindSeat ? {sender:{id:me,hostId:actor,sid:sessionId}} : {}),...(joining ? {
        members:to.map(({id,hostId,sid,workspaceDir})=>({id,hostId,sid,workspaceDir})),
      } : {})});
      notifyRoom(ws, joining ? "join" : needsHuman ? "needs_human" : "send", {
        roomId: ws,
        roomSeq: msgSeq,
        messageId: id,
        from: safeEventFrom,
        at,
      });
      if (needsHuman && typeof emitEvent === "function") {
        try {
          emitEvent("room.needs_human", {
            workspaceDir: ws,
            roomId: ws,
            roomSeq: msgSeq,
            messageId: id,
            from: isAnonymousSend ? anonIdentity.anonymousAlias : (owner ? "机主" : (ownerNameMap.get(me) || message.from)),
            milestone,
            summary: String(message.text || "").slice(0, 140),
            at,
          });
        } catch {}
      }
      if (agent && !isExternalBlindSeat && input.replyTo) {
        const replyPerson = people.map.get(me) || { hostId: actor, sid: sessionId, id: me };
        if (input.replyTo===invite) await markJoinedInRegistry(g, replyPerson);
        if (!isAnonymousSend) {
          confirmLetter(ws,g.records,input.replyTo,replyPerson,"原会话已在群内回复 "+id);
          syncCodexRoomClaim(replyPerson, [input.replyTo], "replied", "room:reply");
        }
        if (replyOriginMsg && !detached) await advanceCatchupWatermark(ws, me, replyOriginMsg, priorSafeMessages);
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
          const missedSkipped = !joining ? getMissedSkippedMessages(g, p.id, priorSafeMessages) : null;
          try {
            r=await dispatchRoom(p,{message:deliveryMessage,snapshot,replyPreview,ws,request,global,isCustomGroup:isCustom,roomTitle:g.title,missedSkipped},{allowed,getRelay,getCodex,scriptPath});
          } catch { r={status:"未确认",error:"暂未确认送达，不自动重发。"}; }
          const {deliveryProof,...delivery}=r;
          const reply=p.hostId==="dsh" && delivery.readConfirmed && delivery.reply ? {
            id:"room-reply-"+hash([ws,id,p.id,delivery.deliveryId]),seq:nextRoomSeq(ws, g.timeline),at:delivery.at,kind:"group",title:"原会话回复",
            ...(message.threadId ? {threadId:message.threadId,threadPlacement:"main"} : {}),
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
          notifyRoom(ws, "receipt", reply
            ? { roomId: ws, roomSeq: reply.seq, messageId: reply.id, from: reply.from, at: reply.at || now() }
            : { roomId: ws, roomSeq: Math.max(msgSeq, roomSeqFloor.get(scopeKey(ws)) || 0), messageId: id, at: now() });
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
      const returnedMessage = isAnonymousSend && !isOwnerAnonymousSend
        ? {
            ...sharedMessage(message, people, sharedNameMap, ws, exoHome),
            targets: targetSnapshot,
            self: true,
            ...(message.threadPlacement && { visibility: message.threadPlacement }),
          }
        : {
            ...message,
            ...(owner && joining && targetSnapshot[0]?.name ? { text: joinText(targetSnapshot[0].name) } : {}),
            targets: targetSnapshot,
            self: true,
            ...(isOwnerAnonymousSend ? { selfAnonymous: true } : {}),
            ...(message.threadPlacement && { visibility: message.threadPlacement }),
          };
      const waitingTargets = targetSnapshot.filter(t => t && (t.deliveryState === "waiting_host" || t.status === "等待原会话接入"));
      const deliveryNote = waitingTargets.length
        ? `已发群里，但以下对象尚未送进对方会话（未开后台接收且当前闲置，切勿向机主宣称对方已开始讨论）：${waitingTargets.map(t => t.name || t.id).join("、")}。可引导机主点击「允许后台接收」或轻触对方窗口。`
        : undefined;
      let draftClearOutcome = null;
      if (owner && !joining && Number.isInteger(input.draftRevision) && input.draftRevision >= 0) {
        draftClearOutcome = roomDraftStore.clear(ws, {
          expectedRevision: input.draftRevision,
          clientId: input.draftClientId,
        });
      }
      return {
        ok:true,
        workspaceDir:ws,
        roomSeq:Math.max(msgSeq, roomSeqFloor.get(scopeKey(ws)) || 0),
        requestId:safeClientRequestId,
        message:returnedMessage,
        deliveries:targetSnapshot,
        deliveryPending,
        partial:targetSnapshot.some(t=>t.error),
        ...(draftClearOutcome?.ok ? {
          draftCleared: draftClearOutcome.cleared === true,
          draftRevision: draftClearOutcome.revision,
          ...(draftClearOutcome.stale ? { draftStale: true, latestDraft: draftClearOutcome.draft } : {}),
        } : {}),
        ...(input.done === true ? { workClosed: true } : {}),
        ...(waitingTargets.length ? { waitingHostTargets: waitingTargets.map(t => ({ id: t.id, name: t.name, deliveryId: t.deliveryId })) } : {}),
        ...(unconfirmedWarning.length ? { unconfirmedWarning } : {}),
        ...(deliveryNote ? { deliveryNote } : {}),
        ...(missedForSender ? { missedDuringSkip: missedForSender } : {}),
        ...(skippedMutedIds.length?{skippedMutedIds}:{}),
        ...(skippedExcludedIds.length?{skippedExcludedIds}:{}),
        ...(skippedParticipantIds.length?{skippedParticipantIds}:{}),
      };
    } finally {
      if (!backgroundDispatched) writing.delete(request);
    }
  }
  const awaitDeliveries = () => Promise.allSettled([...inFlightDeliveries]);
  return {run,receiver,awaitDeliveries,invalidateCatalogCache};
}
const cursorFor=(ws,id,threadId)=>hash(threadId?[ws,id,threadId]:[ws,id]).slice(0,28);
