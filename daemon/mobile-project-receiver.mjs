/** Keep original-thread delivery separate from creating an Antigravity conversation. */
import { resolveMobileTarget, sameProject } from "./mobile-session-target.mjs";
const ag = "antigravity";
const clean = x => typeof x === "string" ? x.trim() : "";
const PLACEHOLDER_TITLE_RE = /^(?:反重力对话|反重力活跃对话(?:（#[0-9a-f]{4,}）)?|反重力\s*[·•]\s*[0-9a-f]{6,8}…[0-9a-f]{4}|[^·•]{1,40}\s*[·•]\s*[0-9a-f]{8}|[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12})$/i;
const GENERIC_PROJECT_PLACEHOLDER_TITLE_RE = /^反重力\s*[·•]\s*[^·•\r\n]{1,40}$/;
function isPlaceholderTitle(t) {
  const s = clean(t);
  return !s || PLACEHOLDER_TITLE_RE.test(s) || GENERIC_PROJECT_PLACEHOLDER_TITLE_RE.test(s);
}
function parseTs(raw) {
  const s = clean(raw);
  if (!s) return 0;
  const norm = s.replace(/(\.\d{3})\d+([zZ]|[+-]\d{2}:\d{2})$/, "$1$2");
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
}
function isRunningState(state) {
  return clean(state).toUpperCase() === "RUN_STATE_RUNNING";
}
function sortMergedSessions(list) {
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ar = isRunningState(a.item?.runState) ? 1 : 0;
      const br = isRunningState(b.item?.runState) ? 1 : 0;
      if (ar !== br) return br - ar;
      const at = parseTs(a.item?.updatedAt || a.item?.updateTime);
      const bt = parseTs(b.item?.updatedAt || b.item?.updateTime);
      if (at !== bt) return bt - at;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}
export async function mobileReceiver(probe, workspaceDir = "") {
  if (typeof probe !== "function") return null;
  try {
    const r = await probe();
    const sessions = [];
    const ids = new Set();
    for (const row of Array.isArray(r?.sessions) ? r.sessions : []) {
      const id = clean(row?.id || row?.sessionId), dir = clean(row?.workspaceDir);
      if (row?.hostId !== ag || !id || ids.has(id) || (workspaceDir && (!dir || !sameProject(dir, workspaceDir)))) continue;
      ids.add(id);
      sessions.push({ hostId: ag, id, sessionId: id, workspaceDir: dir, title: clean(row.title) || "反重力对话",
        updatedAt: clean(row.updatedAt), runState: clean(row.runState), source: "project_receiver" });
    }
    return { ready: r?.ready === true, sessions, state: clean(r?.state) };
  } catch { return { ready: false, sessions: [], state: "unavailable" }; }
}

export function mergeMobileSessions(sessions, receiver) {
  if (!receiver) return sessions;
  const byId = new Map();
  const merged = [];
  for (const r of receiver.sessions) {
    const copy = { ...r };
    byId.set(copy.id, copy);
    merged.push(copy);
  }
  for (const s of sessions) {
    if (!s || typeof s !== "object") continue;
    const id = clean(s.id || s.sessionId);
    if (s.hostId === ag && id) {
      const existing = byId.get(id);
      if (existing) {
        const sAuthoritative = s.source === "conversation_service" || s.source === "title_cache";
        const sBrainOverReceiver = s.source === "brain_live" && existing.source === "project_receiver";
        if (!isPlaceholderTitle(s.title) && (isPlaceholderTitle(existing.title) || sAuthoritative || sBrainOverReceiver)) {
          existing.title = clean(s.title);
        }
        if (clean(s.summary) && !clean(existing.summary)) existing.summary = clean(s.summary);
        else if (sAuthoritative && clean(s.summary)) existing.summary = clean(s.summary);
        if (clean(s.runState) && clean(s.runState) !== "RUN_STATE_UNKNOWN") {
          existing.runState = clean(s.runState);
        }
        if (parseTs(s.updatedAt || s.updateTime) > parseTs(existing.updatedAt)) {
          existing.updatedAt = clean(s.updatedAt || s.updateTime);
        }
        if (!clean(existing.workspaceDir) && clean(s.workspaceDir)) {
          existing.workspaceDir = clean(s.workspaceDir);
        }
        if (sAuthoritative || sBrainOverReceiver) existing.source = s.source;
        continue;
      }
      byId.set(id, s);
    }
    merged.push(s);
  }
  return sortMergedSessions(merged);
}

export function receiverHost(base, receiver, create) {
  if (!receiver) return base;
  const direct = receiver.ready;
  const sessions = mergeMobileSessions(base?.sessions || [], receiver);
  const name = base?.hostName || "Antigravity";
  const callable = direct || create;
  return { ...base, hostId: ag, hostName: name, sessions, callable,
    online: !!(callable || base?.online || sessions.length),
    supportsExistingDirect: direct, supportsCreateLive: !!create,
    status: direct ? (create ? "在线 · 指定会话 / 可新建" : "在线 · 指定会话") :
      create ? "在线 · 可新建" : (base?.online || sessions.length ? "在线 · 仅留信" : "离线"),
    mode: create ? "conversation_service" : direct ? "existing" : "hook_only",
    provides: [...(base?.provides || []), ...(direct ? [{ id: "session.sendMessage", mode: "existing", label: "指定会话" }] : [])],
    activeSessionsCount: Math.max(base?.activeSessionsCount || 0, sessions.length),
  };
}
export async function selectedMobileHistory(read, input) {
  const target = resolveMobileTarget(input);
  if (!target.ok) return target;
  const { hostId, sessionId, workspaceDir } = target;
  if (!sessionId || !["antigravity", "dsh"].includes(hostId) || typeof read !== "function") {
    return { ok: false, status: 409, error: "请先明确选择支持读取历史的原会话。" };
  }
  if (input.cursor != null && (typeof input.cursor !== "string" || input.cursor.length > 8192)) {
    return { ok: false, status: 400, error: "对话页码无效。" };
  }
  try {
    const result = await read({ hostId, sessionId, workspaceDir, cursor: input.cursor });
    if (result?.ok === false) return result;
    if (result?.hostId === hostId && result.sessionId === sessionId && Array.isArray(result.messages)
        && (!workspaceDir || sameProject(result.workspaceDir, workspaceDir))) return result;
  } catch { /* Never disclose local transport details. */ }
  return { ok: false, status: 502, error: "暂时无法核实所选会话的历史记录。" };
}
export const originalRequired = () => ({ ok: false, status: 409, reason: "existing_session_required",
  queued: false, error: "请先在反重力列表选择原会话。本次未新建会话，也未转为留言。" });

