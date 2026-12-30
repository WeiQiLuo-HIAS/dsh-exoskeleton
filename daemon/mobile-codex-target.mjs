/** Paired ShellMind clients can operate only on an explicitly selected Codex thread. */
import { resolveMobileTarget, sameProject } from "./mobile-session-target.mjs";

const fail = (status, reason, error) => ({ ok: false, status, reason, error, queued: false, completed: false });
const clean = (v) => typeof v === "string" ? v.trim() : "";
export const codexPairRequired = () => fail(403, "pair_required", "请使用已配对的手机连接电脑后再选择 Codex 对话。");
export const codexReadCommand = text => clean(text) === "查上条回复";
export const codexHost = sessions => ({
  hostId: "codex", hostName: "Codex", online: true, callable: sessions.length > 0,
  supportsCreateLive: false, supportsExistingDirect: sessions.length > 0,
  mode: "existing", sessions, status: sessions.length ? "在线 · 指定会话" : "暂无可选对话",
  activeSessionsCount: sessions.length, provides: sessions.length ?
    [{ id: "session.sendMessage", label: "指定会话", mode: "existing" }] : [],
});

// Status, hosts and mirror arrive in bursts. Only reuse the default list for display.
const catalogs = new WeakMap();
export async function preflightCodexMaterial(api, input) {
  const target = resolveMobileTarget({ ...input, hostId:"codex" });
  if (!target.ok) return target;
  if (!target.sessionId || !input.deviceId) return codexPairRequired();
  if (typeof api?.checkCodexTarget !== "function") {
    const rows = await listMobileCodex(api, target.workspaceDir);
    if (!rows?.ok || !rows.sessions.some(row => row.sessionId === target.sessionId))
      return fail(409,"material_target_not_found","未核实所选原会话，附件未落盘。");
    return {ok:true};
  }
  return api.checkCodexTarget(input);
}

export async function listMobileCodex(api, workspaceDir = "") {
  if (!api) return codexPairRequired();
  if (workspaceDir) return fetchMobileCodex(api, workspaceDir);
  const cached = catalogs.get(api);
  if (cached && Date.now() < cached.expiresAt) return cached.promise;
  const entry = { expiresAt: Date.now() + 5000, promise: fetchMobileCodex(api, "") };
  catalogs.set(api, entry);
  const result = await entry.promise;
  if ((!result.ok || result.directoryComplete === false) && catalogs.get(api) === entry) catalogs.delete(api);
  return result;
}

async function fetchMobileCodex(api, workspaceDir) {
  try {
    const result = await api.listCodexMobile({ workspaceDir });
    if (result?.ok && Array.isArray(result.sessions)) {
      return { ok: true, ...(result.directoryComplete===false?{directoryComplete:false,warning:"Codex 目录未读完，请刷新核对。"}:{}), sessions: result.sessions.filter(s =>
        s?.hostId === "codex" && clean(s.id || s.sessionId) &&
        (!s.id || !s.sessionId || s.id === s.sessionId) &&
        (!workspaceDir || sameProject(workspaceDir, s.workspaceDir))
      ).map(s => ({
        hostId: "codex", id: s.id || s.sessionId, sessionId: s.id || s.sessionId,
        title: clean(s.title).slice(0, 160) || "Codex 对话",
        workspaceDir: clean(s.workspaceDir), runState: clean(s.runState) || "RUN_STATE_IDLE",
        updatedAt: clean(s.updatedAt), source: "codex",
      })) };
    }
  } catch { /* Do not expose local transport details to clients. */ }
  return fail(503, "codex_unavailable", "暂时无法获取电脑的 Codex 对话，请确认桌面端在线后重试。");
}

export async function mobileCodexHistory(api, input) {
  if (!api || !input.deviceId) return codexPairRequired();
  const target = resolveMobileTarget({ hostId: "codex", sessionId: input.sessionId,
    workspaceDir: input.workspaceDir, mode: input.mode });
  if (!target.ok) return target;
  if (!target.sessionId) return fail(400, "codex_session_required", "请先选择电脑上的 Codex 原对话。");
  if (input.cursor != null && (typeof input.cursor !== "string" || input.cursor.length > 8192)) {
    return fail(400, "invalid_cursor", "对话页码无效。");
  }
  const { sessionId, workspaceDir } = target;
  try {
    const result = await api.historyCodexMobile({ deviceId: input.deviceId, sessionId, workspaceDir, cursor: input.cursor });
    if ((result?.hostId && result.hostId !== "codex") || (result?.sessionId && result.sessionId !== sessionId)
        || (result?.workspaceDir && workspaceDir && !sameProject(result.workspaceDir, workspaceDir))) {
      return fail(502, "target_history_mismatch", "对话记录与所选目标不一致，已停止显示。");
    }
    if (result?.ok && Array.isArray(result.messages)) {
      return { ok: true, hostId: "codex", sessionId, workspaceDir: result.workspaceDir || workspaceDir,
        messages: result.messages.filter(m => clean(m?.text) &&
          ((m.role === "user" && m.phase === "user") || (m.role === "assistant" && ["final_answer", "commentary"].includes(m.phase)))
        ).map(m => ({
          id: clean(m.id),
          role: m.role,
          phase: m.phase,
          text: m.text,
          ...(m.relayMeta && typeof m.relayMeta === "object" ? { relayMeta: m.relayMeta } : {}),
          ...(clean(m.origin) ? { origin: clean(m.origin) } : {}),
          ...(clean(m.sourceLabel) ? { sourceLabel: clean(m.sourceLabel) } : {}),
          ...(clean(m.deliveryId) ? { deliveryId: clean(m.deliveryId) } : {}),
          ...(clean(m.requestId) ? { requestId: clean(m.requestId) } : {}),
          ...(m.pendingSync === true ? { pendingSync: true } : {}),
        })),
        ...(clean(result.runState) ? { runState: clean(result.runState) } : {}),
        ...(clean(result.statusText) ? { statusText: clean(result.statusText) } : {}),
        ...(clean(result.threadStatus) ? { threadStatus: clean(result.threadStatus) } : {}),
        ...(clean(result.latestTurnStatus) ? { latestTurnStatus: clean(result.latestTurnStatus) } : {}),
        ...(result.nextCursor ? { nextCursor: result.nextCursor } : {}) };
    }
    if (result?.ok === false) return fail(result.status || 409, result.reason || "history_unavailable", result.error || "当前对话记录暂时不可用。");
  } catch { /* Return a bounded error below. */ }
  return fail(503, "history_unavailable", "暂时无法读取 Codex 对话记录。");
}

export async function mobileCodexTurn(api, input) {
  if (!api || !input.deviceId) return codexPairRequired();
  const target = resolveMobileTarget({ hostId: "codex", sessionId: input.sessionId,
    workspaceDir: input.workspaceDir, mode: input.mode });
  if (!target.ok) return target;
  if (!target.sessionId) return fail(400, "codex_session_required", "请先选择电脑上的 Codex 原对话。");
  const { sessionId, workspaceDir } = target;
  const { deviceId, requestId = "", deliveryId = "", read, text, timeoutMs } = input;
  if ([requestId, deliveryId].some(v => typeof v !== "string" || v.length > 120 || clean(v) !== v || /[\x00-\x1f]/.test(v))) {
    return fail(400, "invalid_request_id", "请求编号或投递号无效。");
  }
  if (!read && (!requestId || !clean(text) || input.queueOnly)) {
    return fail(400, "codex_input_required", "请使用可直接发送的文字消息。仅留信模式下不会启动 Codex。");
  }
  if (read && !requestId && !deliveryId && !input.allowLast) {
    return fail(400, "receipt_id_required", "请提供要查询的请求号或投递号。");
  }
  let result;
  try {
    result = read
      ? await api.readCodexMobile({ deviceId, sessionId, workspaceDir, requestId, deliveryId })
      : await api.sendCodexMobile({ deviceId, sessionId, workspaceDir, requestId, text, timeoutMs });
  } catch {
    return fail(502, "codex_unknown", "暂时无法确认 Codex 回执，请查询原消息，未自动重发。");
  }
  if (!result || result.hostId !== "codex" || result.sessionId !== sessionId
      || (requestId && result.requestId !== requestId) || (deliveryId && result.deliveryId !== deliveryId)
      || (result.workspaceDir && workspaceDir && !sameProject(result.workspaceDir, workspaceDir))
      || (result.ok && (!result.deliveryId || !result.requestId))) {
    if (result?.ok === false && !result?.sessionId) {
      return fail(result.status || 409, result.reason || "codex_unavailable", result.error || "无法确认原对话的投递状态。");
    }
    return fail(502, "target_receipt_mismatch", "Codex 回执与所选对话或请求不一致，未自动重发。");
  }
  const confirmedTurnFailure = result.ok === false
    && (result.reason === "turn_interrupted" || result.reason === "turn_failed")
    && Boolean(clean(result.requestId))
    && Boolean(clean(result.deliveryId))
    && (!requestId || result.requestId === requestId)
    && (!deliveryId || result.deliveryId === deliveryId)
    && result.state === "failed"
    && result.deliveryStatus === "failed";
  if (confirmedTurnFailure) {
    return {
      ok: true, hostId: "codex", hostName: "Codex", sessionId, conversationId: sessionId,
      sourceSessionId: sessionId, workspaceDir: result.workspaceDir || workspaceDir,
      requestId: result.requestId, deliveryId: result.deliveryId,
      completed: false, queued: false, partial: false,
      deliveryStatus: "failed", state: "failed", reply: "",
      reason: result.reason,
      ...(clean(result.runState) ? { runState: clean(result.runState) } : {}),
      ...(clean(result.statusText) ? { statusText: clean(result.statusText) } : {}),
      ...(clean(result.threadStatus) ? { threadStatus: clean(result.threadStatus) } : {}),
      ...(clean(result.latestTurnStatus) ? { latestTurnStatus: clean(result.latestTurnStatus) } : {}),
    };
  }
  const hasReply = Boolean(clean(result.reply));
  const noReply = result.noReply === true || result.deliveryStatus === "completed_no_reply" || result.state === "completed_no_reply";
  const replyUnavailable = result.replyUnavailable === true;
  const completed = Boolean(result.ok && result.completed === true && !result.partial && (hasReply || noReply || replyUnavailable));
  const queued = Boolean(result.ok && !completed && result.queued);
  const partial = Boolean(result.ok && !completed && result.partial && hasReply);
  const resolvedState = completed
    ? (noReply && !hasReply ? "completed_no_reply" : "replied")
    : partial ? "in_progress" : queued ? "queued" : result.ok ? (result.state || result.deliveryStatus) : "failed";
  return {
    ok: result.ok === true, hostId: "codex", hostName: "Codex", sessionId, conversationId: sessionId,
    sourceSessionId: sessionId, workspaceDir: result.workspaceDir || workspaceDir,
    requestId: result.requestId, deliveryId: result.deliveryId, completed, queued, partial,
    deliveryStatus: result.deliveryStatus || (completed ? (noReply && !hasReply ? "completed_no_reply" : "sent_live") : queued ? "queued_codex" : "failed"),
    state: resolvedState,
    reply: completed
      ? (hasReply ? result.reply : "")
      : partial ? result.reply : result.ok
        ? (clean(result.reply) || "尚待 Codex 回复。") + (input.allowLast ? " 稍后在本对话发送“查上条回复”。" : "") : "",
    ...(noReply ? { noReply: true } : {}),
    ...(replyUnavailable ? { replyUnavailable: true } : {}),
    ...(clean(result.runState) ? { runState: clean(result.runState) } : {}),
    ...(clean(result.statusText) ? { statusText: clean(result.statusText) } : {}),
    ...(clean(result.threadStatus) ? { threadStatus: clean(result.threadStatus) } : {}),
    ...(clean(result.latestTurnStatus) ? { latestTurnStatus: clean(result.latestTurnStatus) } : {}),
    ...(!result.ok ? { status: result.status || 409, reason: result.reason || "codex_unavailable",
      error: result.error || "暂时无法确认 Codex 回复，未自动重发。" } : {}),
  };
}
