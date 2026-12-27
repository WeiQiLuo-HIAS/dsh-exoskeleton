/** Shared targeting and receipt rules for HTTP mobile/chat and WebSocket session.send. */
import { resolve } from "node:path";
import { explicitHostReply } from "./host-execution.mjs";

const text = value => typeof value === "string" ? value.trim() : "";
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const failure = (status, reason, error) => ({ ok: false, status, reason, error });
const normalize = dir => {
  const value = resolve(dir).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? value.toLowerCase() : value;
};

// An existing Antigravity conversation can legitimately have no project.
export function standaloneAg(hostId, sessionId, workspaceDir) {
  return hostId === "antigravity" && UUID_RE.test(sessionId) &&
    (workspaceDir == null || workspaceDir === "");
}

export function sameProject(a, b) {
  return Boolean(text(a) && text(b) && normalize(a) === normalize(b));
}

/** A catalog can confirm an automatic host, but cannot replace a user's session or project. */
export function resolveMobileTarget(input, sessions = []) {
  const sid = text(input.sessionId);
  let host = text(input.hostId);
  if (host === "auto") host = "";
  const mode = text(input.mode).toLowerCase();
  const workspaceDir = text(input.workspaceDir);
  if ([input.sessionId, input.hostId, input.mode, input.workspaceDir].some(v => v != null && typeof v !== "string")
    || sid.length > 120 || host.length > 80 || workspaceDir.length > 400 || (input.sessionId && !sid)
    || (input.hostId && !text(input.hostId)) || (input.workspaceDir && !workspaceDir)) {
    return failure(400, "invalid_target", "目标编号或项目路径无效，请重新选择电脑对话。");
  }
  if (!["", "auto", "new", "existing"].includes(mode) || (sid && mode === "new") || (!sid && mode === "existing")) {
    return failure(400, "target_mode_conflict", "已选对话与发送模式不一致，请重新选择。");
  }
  if (!sid) return { ok: true, hostId: host, sessionId: "", workspaceDir, mode };
  if (sid.startsWith("ws:") || sid.startsWith("strm_")) {
    return failure(400, "invalid_session_id", "连接编号不能用作电脑对话，请重新选择。");
  }

  const matches = sessions.filter(s => text(s?.id || s?.sessionId) === sid && text(s?.hostId));
  if (!host) {
    const candidates = new Set(matches.map(s => s.hostId));
    if (candidates.size !== 1) return failure(409, "ambiguous_host", "无法确定这个对话属于哪个助手，请重新选择。");
    host = matches[0].hostId;
  }
  const owned = matches.filter(s => s.hostId === host);
  if (matches.length && !owned.length) {
    return failure(409, "session_host_mismatch", "该对话属于另一助手，已停止发送。");
  }
  const projects = owned.map(s => text(s.workspaceDir)).filter(Boolean);
  const ws = workspaceDir || projects[0] || "";
  if (projects.some(dir => !sameProject(ws, dir))) {
    return failure(409, "session_workspace_mismatch", "所选对话与项目不一致，已停止发送。");
  }
  if (host === "antigravity" && !ws && !UUID_RE.test(sid)) {
    return failure(400, "missing_workspace", "无法确认该对话的项目，请在电脑对话列表中确认项目后再发送。");
  }
  return { ok: true, hostId: host, sessionId: sid, workspaceDir: ws, mode: "existing", picked: owned[0] };
}

export function checkMobileReceipt(result, target) {
  if (!result || result.ok !== true) {
    return result?.ok === false ? result : failure(502, "missing_receipt", "电脑未返回有效回执，结果待核对，未自动重发。");
  }
  const status = text(result.deliveryStatus);
  const {delivery} = result;
  const host = target.hostId || result.targetHostId;
  const session = target.sessionId || result.targetSessionId;
  const conflicts = (expected, values) => values.some(v => v != null && v !== "" && v !== expected);
  if ((target.hostId && result.targetHostId !== target.hostId) ||
      (target.sessionId && (result.targetSessionId !== target.sessionId || !status || status.startsWith("created_"))) ||
      (status === "created_live" && !text(result.targetSessionId)) ||
      conflicts(host, [result.hostId,delivery?.targetHostId,delivery?.hostId]) ||
      conflicts(session, [result.sessionId,result.conversationId,delivery?.targetSessionId,delivery?.sessionId,
        delivery?.conversationId,delivery?.deliveredToSessionId]) ||
      conflicts(result.deliveryId, [delivery?.deliveryId]) ||
      [result.workspaceDir,delivery?.workspaceDir].some(ws => ws && target.workspaceDir && !sameProject(ws,target.workspaceDir))) {
    return { ...failure(502, "target_receipt_mismatch", "电脑回执与所选对话不一致，结果待核对，未自动重发。"),
      ...(result.deliveryId ? { deliveryId: result.deliveryId } : {}) };
  }
  return result;
}

export function mobileReceipt(result) {
  const deliveryStatus = text(result?.deliveryStatus) || (result?.ok ? "sent_live" : "failed");
  const deliveryId = text(result?.deliveryId);
  const wake = result?.wake || result?.delivery?.wake;
  const ackStatus = text(result?.ackStatus || result?.delivery?.ackStatus);
  const queued = deliveryStatus.startsWith("queued_");
  const detail = {
    deliveryStatus, queued,
    ...(deliveryId ? { deliveryId } : {}),
    ...(wake?.state ? { wake: { state: text(wake.state), reason: text(wake.reason), ...(wake.detail ? { detail: text(wake.detail) } : {}) } } : {}),
    ...(ackStatus ? { ackStatus } : {}),
    ...(result?.reason ? { reason: result.reason } : {}),
  };
  let reply = explicitHostReply(result);
  if (result?.execution) detail.execution=result.execution;
  if (!reply && !queued && result?.ok)
    detail.note = (wake?.state === "accepted" && text(wake?.detail)) || "宿主已受理，尚无本次正式答复。";
  if (queued && deliveryStatus !== "queued_timeline") {
    const note = text(wake?.detail) || (wake?.state === "accepted" ? "后台已接受提醒请求，尚无原对话签收。"
      : wake?.state === "unknown" ? "后台提醒结果待核对，尚无原对话签收。"
      : "尚无原对话签收，请等该对话下次处理。");
    reply = (ackStatus === "acknowledged" ? "原对话已签收，任务结果待核对。" : "已排队。" + note)
      + (deliveryId ? " 投递号 " + deliveryId : "");
  }
  return { detail, reply };
}

