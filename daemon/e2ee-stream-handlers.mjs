/**
 * Production business handlers for Full-Duplex E2EE Realtime Stream (`daemon/e2ee-stream-handlers.mjs`).
 *
 * Zero fabricated data: wires `session.attach`, `session.send`, `decision.resolve`, `control.action`,
 * and cross-device `decision.sync` pushes directly into the authoritative daemon kernel, A1 approval
 * state machine, Session Relay, Safety Guard, and Git Undo endpoints.
 * Pure Node ESM, zero external dependencies.
 */
import { mobileReceiver, receiverHost, mergeMobileSessions, originalRequired, selectedMobileHistory } from "./mobile-project-receiver.mjs";
import { createMaterialStore, sendMaterialOnce } from "./session-material.mjs";
import { codexHost, codexPairRequired, codexReadCommand, listMobileCodex, mobileCodexHistory, mobileCodexTurn, preflightCodexMaterial } from "./mobile-codex-target.mjs";
import { checkMobileReceipt, mobileReceipt, resolveMobileTarget, sameProject, standaloneAg } from "./mobile-session-target.mjs";
import { duringCatalogRead, duringRead } from "./mobile-workspace-read.mjs";
import { readMobileTurn, sendMobileTurn, supportsMobileTurns } from "./mobile-turn-route.mjs";
import { validateStreamSelection, explicitHostReply, selectionNote } from "./host-execution.mjs";
import { isAuthorizedPreviewWorkspace } from "./mobile-file-share.mjs";
import { enrichAssistantMessagesWithAttachments } from "./mobile-session-media.mjs";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";

const cleanStr = (v, max = 240) => cleanStrShared(v, max);
const isUnknownRunState = (v) => {
  const up = cleanStr(v, 40).toUpperCase();
  return up === "RUN_STATE_UNKNOWN" || up === "UNKNOWN";
};

const MAX_STREAM_VISIBLE_SESSIONS = 60;
const DEFAULT_CODEX_STREAM_TIMEOUT_MS = 24_000;
const MAX_CODEX_STREAM_TIMEOUT_MS = 40_000;
const CODEX_PROGRESS_HEARTBEAT_MS = 6_000;
const DEFAULT_REALTIME_COALESCE_MS = 160;
const MAX_COALESCE_BUCKETS = 256;
const CUSTOM_ROOM_ID_RE = /^group-[a-z0-9]{4,32}$/;
const SAFE_REQ_ID_RE = /^[\w.:-]{1,120}$/;
const INTERNAL_IDEMPOTENCY_PREFIX_RE = /^(?:phone-|room-|return-)/i;
const UNIX_DEVICE_PREFIX_RE = /^\/(?:dev|proc|sys)(?:\/|$)/i;

function parseSessionTs(raw) {
  const s = cleanStr(raw, 80);
  if (!s) return 0;
  const norm = s.replace(/(\.\d{3})\d+([zZ]|[+-]\d{2}:\d{2})$/, "$1$2");
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
}

function sortSessionsByActivity(list) {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list.slice() : [];
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const ar = cleanStr(a.item?.runState, 40).toUpperCase() === "RUN_STATE_RUNNING" ? 1 : 0;
      const br = cleanStr(b.item?.runState, 40).toUpperCase() === "RUN_STATE_RUNNING" ? 1 : 0;
      if (ar !== br) return br - ar;
      const at = parseSessionTs(a.item?.updatedAt || a.item?.updateTime);
      const bt = parseSessionTs(b.item?.updatedAt || b.item?.updateTime);
      if (at !== bt) return bt - at;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

function mapTimelineToMessages(timelineTail, limit) {
  if (!Array.isArray(timelineTail) || timelineTail.length === 0) return [];
  return timelineTail.slice(-limit).map((ev) => ({
    id: cleanStr(ev?.id || ev?.eventId, 80),
    role: ev?.actor && /^human/i.test(String(ev.actor)) ? "user" : "assistant",
    actor: cleanStr(ev?.actor || "exoskeleton", 80),
    kind: cleanStr(ev?.kind || "event", 40),
    topic: cleanStr(ev?.topic, 80),
    text: cleanStr(ev?.summary || ev?.data?.question || ev?.data?.answer || ev?.data?.text || "", 1200),
    at: cleanStr(ev?.recordedAt || ev?.at, 60),
  })).filter((m) => m.text);
}

function collectPendingDecisions(stateSnap, overview, rows) {
  const out = [];
  const seen = new Set();
  const push = (item) => {
    const qid = cleanStr(item?.questionId || item?.approvalId || item?.id, 100);
    const key = JSON.stringify([item?.workspaceDir || "",qid]);
    if (!qid || seen.has(key)) return;
    seen.add(key);
    out.push({
      questionId: qid,
      topic: cleanStr(item?.topic || item?.toolName || "待确认事项", 100),
      question: cleanStr(item?.question || item?.reason || item?.summary || "", 400),
      options: Array.isArray(item?.options) && item.options.length > 0 ? item.options.slice(0, 6) : ["同意", "拒绝"],
      ...(item?.artifactVersion ? { artifactVersion: cleanStr(item.artifactVersion, 80) } : {}),
      ...(item?.workspaceDir ? { workspaceDir: cleanStr(item.workspaceDir, 400) } : {}),
      ...(item?.createdAt ? { createdAt: cleanStr(item.createdAt, 60) } : {}),
    });
  };
  for (const q of Array.isArray(stateSnap?.questions) ? stateSnap.questions : []) {
    push({ ...q, workspaceDir: q.workspaceDir || stateSnap.workspaceDir });
  }
  for (const a of Array.isArray(stateSnap?.pendingApprovals) ? stateSnap.pendingApprovals : []) push(a);
  for (const {state,workspaceDir} of rows || []) {
    for (const q of Array.isArray(state?.questions) ? state.questions : []) push({...q,workspaceDir:q.workspaceDir||workspaceDir});
    // Unscoped approvals can appear in every kernel. Keep them global.
    for (const a of Array.isArray(state?.pendingApprovals) ? state.pendingApprovals : []) push(a);
  }
  for (const proj of Array.isArray(overview?.needHumanByProject) ? overview.needHumanByProject : []) {
    for (const q of Array.isArray(proj?.questions) ? proj.questions : []) push({ ...q, workspaceDir: q.workspaceDir || proj.workspaceDir });
  }
  return out;
}

/**
 * Create the 5 real production handlers for `createE2eeStreamServer` plus a daemon-event
 * subscriber that mirrors authoritative desktop changes into `decision.sync`.
 */
export function createE2eeStreamHandlers(deps = {}) {
  const {
    exoHome = "",
    sessionRelay,
    projectResume,
    handoffPack,
    safety,
    resolveWorkspaceEntry,
    getActiveWorkspaceDir,
    buildWorkspacesPayload,
    createMobileSession = null,
    dispatchInternalPostJson,
    dispatchInternalGetJson,
    invokeKernelToolForWorkspace,
    usbIgnite = null,
    mobileFileShare = null,
    sessionMedia = null,
    isWorkspaceAllowed = null,
    realtimeCoalesceMs = DEFAULT_REALTIME_COALESCE_MS,
  } = deps;

  // Per-(deviceId, hostId) live conversation continuity for mobile full-duplex chat
  const liveSessionByDeviceHost = new Map();
  const roomPushBuckets = new Map();
  const previewPushBuckets = new Map();
  const sessionPushBuckets = new Map();
  const effectiveCoalesceMs = Number.isFinite(Number(realtimeCoalesceMs)) && Number(realtimeCoalesceMs) >= 0
    ? Math.floor(Number(realtimeCoalesceMs))
    : DEFAULT_REALTIME_COALESCE_MS;
  const store = deps.materialStore || createMaterialStore({ exoHome });
  const workspaceRows = deps.getAllStateSnapshots ? duringRead(deps.getAllStateSnapshots) : null;
  const displayCatalog = duringCatalogRead((hostId,workspaceDir) =>
    sessionRelay.listAllSessions(hostId || workspaceDir ? {hostId,workspaceDir} : {}));
  const displayCodex = duringCatalogRead((_,workspaceDir) => listMobileCodex(deps.codexMobile,workspaceDir));

  async function onSessionAttach({ deviceId, paired = false, hostId, sessionId, workspaceDir, tailLimit = 40 }) {
    const filterHost = hostId && hostId !== "auto" ? hostId : "";
    const api = paired && deviceId ? deps.codexMobile : null;
    if (filterHost === "codex" && !api) throw new Error(codexPairRequired().error);
    const [catalog, codex, receiver] = await Promise.all([
      sessionRelay && filterHost !== "codex"
        ? (sessionId ? displayCatalog() : displayCatalog(filterHost,workspaceDir)).catch(() => null) : null,
      api && (!filterHost || filterHost === "codex") ? displayCodex("codex",sessionId ? "" : workspaceDir) : null,
      paired && deviceId && (!filterHost || filterHost === "antigravity") ? mobileReceiver(deps.projectReceiver, sessionId ? "" : workspaceDir) : null,
    ]);
    if (filterHost === "codex" && !codex?.ok) throw new Error(codex?.error || "无法读取 Codex 对话。");
    const hosts = (Array.isArray(catalog?.hosts) ? catalog.hosts : []).filter(h => h?.hostId !== "codex");
    const sessions = sortSessionsByActivity(
      mergeMobileSessions((Array.isArray(catalog?.sessions) ? catalog.sessions : []).filter(s => s?.hostId !== "codex"), receiver),
    );
    const ag = hosts.find(h => h.hostId === "antigravity");
    if (receiver && (ag || receiver.ready || receiver.sessions.length)) {
      const info = receiverHost(ag, receiver, !!ag?.supportsCreateLive);
      if (ag) hosts[hosts.indexOf(ag)] = info;
      else hosts.push(info);
    }
    const codexList = sortSessionsByActivity(codex?.sessions || []);
    // Keep automatic selection on legacy hosts. Only an explicit choice can target Codex.
    const visibleSessions = sortSessionsByActivity([...sessions, ...codexList]).slice(0, MAX_STREAM_VISIBLE_SESSIONS);
    if (codex?.ok) hosts.push(codexHost(codexList));
    const liveHostIds = new Set(
      hosts.filter((h) => h && !["codex", "antigravity"].includes(h.hostId) && (h.supportsCreateLive || h.supportsExistingDirect)).map((h) => h.hostId),
    );

    const selected = resolveMobileTarget({ hostId, sessionId, workspaceDir }, visibleSessions);
    if (!selected.ok) throw new Error(selected.error);
    if (sessionId && !selected.picked) throw new Error("所选对话不在电脑当前列表中，请刷新后确认。");
    let picked = selected.picked || null;
    if (!picked && filterHost) picked = sessions.find((s) => s.hostId === filterHost) || null;
    if (!picked && !filterHost) {
      picked = sessions.find((s) => liveHostIds.has(s.hostId)) || null;
    }
    const defaultLiveHost = !filterHost ? hosts.find((h) => liveHostIds.has(h.hostId)) : null;
    if (!picked && !filterHost && !defaultLiveHost && sessions.length > 0) picked = sessions[0];

    const isCodex = picked?.hostId === "codex" || filterHost === "codex";
    const isStandaloneSession = Boolean(sessionId && picked && !picked.workspaceDir && !workspaceDir);
    const targetWs = cleanStr(workspaceDir || picked?.workspaceDir || ((isCodex || isStandaloneSession) ? "" : getActiveWorkspaceDir?.()) || "", 400);
    const resolvedWs = (isCodex || isStandaloneSession) ? null : targetWs && resolveWorkspaceEntry
      ? await resolveWorkspaceEntry({ workspaceDir: targetWs }).catch(() => null)
      : (resolveWorkspaceEntry ? await resolveWorkspaceEntry({}).catch(() => null) : null);
    if (targetWs && resolvedWs?.ok && !sameProject(targetWs, resolvedWs.workspaceDir)) {
      throw new Error("当前项目与所选项目不同，请刷新后确认。");
    }
    const activeWsDir = isStandaloneSession ? "" : (resolvedWs?.ok ? resolvedWs.workspaceDir : targetWs);
    const rows = workspaceRows ? await workspaceRows() : undefined;
    const overviewWsDir = activeWsDir || cleanStr(getActiveWorkspaceDir?.(), 400);
    const main = rows?.find(item=>item?.workspaceDir && sameProject(item.workspaceDir,overviewWsDir));
    const stateSnap = resolvedWs?.ok ? (main?.state ?? resolvedWs.kernel?.getState?.() ?? null) : (main?.state ?? null);
    const overview = projectResume?.buildWorkspacesOverview ? projectResume.buildWorkspacesOverview(rows) : null;
    const wsPayload = buildWorkspacesPayload ? buildWorkspacesPayload(rows) : null;

    const draftList = Array.isArray(stateSnap?.blueprint?.scratchpad) ? stateSnap.blueprint.scratchpad : [];
    const pendingDecisions = collectPendingDecisions({ ...stateSnap, workspaceDir: overviewWsDir }, overview, rows);
    const previews = Array.isArray(stateSnap?.previews?.versions) ? stateSnap.previews.versions : [];
    let messages = (isStandaloneSession || isCodex) ? [] : mapTimelineToMessages(stateSnap?.timelineTail, tailLimit);
    let historyInfo;
    let freshRunState = "";
    let freshStatusText = "";
    let fallbackUnknownRunState = "";
    const recordFreshRunState = (src) => {
      const rs = cleanStr(src?.runState, 40);
      if (!rs) return;
      if (isUnknownRunState(rs)) {
        fallbackUnknownRunState = "RUN_STATE_UNKNOWN";
        return;
      }
      freshRunState = rs;
      const st = cleanStr(src?.statusText, 120);
      if (st) freshStatusText = st;
    };
    if (paired && deviceId && sessionId && deps.sessionHistory && ["antigravity", "dsh"].includes(picked?.hostId)) {
      if (targetWs || picked?.hostId === "antigravity") {
        const actual = await selectedMobileHistory(deps.sessionHistory, { hostId: picked.hostId, sessionId, workspaceDir: targetWs });
        if (actual.ok) {
          messages = actual.messages.slice(-tailLimit);
          historyInfo = { scope: actual.scope || "unavailable", notice: actual.notice || "" };
          recordFreshRunState(actual);
        } else if (!targetWs) {
          messages = [];
          historyInfo = { scope: "standalone", notice: "独立会话（未绑定工作区），可直接发送消息并唤醒原会话。" };
        } else {
          messages = [];
          historyInfo = { scope: actual.scope || "unavailable", notice: actual.notice || actual.error || "" };
        }
        if (!messages.length && historyInfo.notice && targetWs) {
          messages.push({ id: "session-history-notice", role: "system", kind: "notice", text: historyInfo.notice });
        }
      } else {
        historyInfo = { scope: "standalone", notice: "独立会话（未绑定工作区），可直接发送消息并唤醒原会话。" };
      }
    }
    if (isCodex && sessionId) {
      const history = await mobileCodexHistory(api, { deviceId, sessionId, workspaceDir: targetWs });
      if (history.ok) {
        messages.push(...history.messages.slice(-tailLimit));
        recordFreshRunState(history);
      } else {
        const last = await mobileCodexTurn(api, { deviceId, sessionId, workspaceDir: targetWs, read: true, allowLast: true });
        if (last.ok) {
          if (cleanStr(last.reply, 20)) {
            messages.push({ id: last.deliveryId, role: "assistant", actor: "Codex", kind: "reply",
              requestId: last.requestId, deliveryId: last.deliveryId, text: last.reply, completed: last.completed });
          }
          recordFreshRunState(last);
        }
      }
    }

    if (sessionMedia && Array.isArray(messages) && messages.length > 0) {
      messages = enrichAssistantMessagesWithAttachments(messages, {
        sessionId: picked?.id || sessionId || "",
        sessionMedia,
      });
    }

    const workspaceSummary = cleanStr(overview?.summaryLine, 240)
      || (activeWsDir ? `当前工作区：${activeWsDir.split(/[\\/]+/).filter(Boolean).pop()}` : "工作区就绪");

    const pickedHostObj = picked ? hosts.find((h) => h && h.hostId === picked.hostId) : null;
    const exposePickedSessionId = Boolean(sessionId) || (picked?.hostId !== "antigravity" && Boolean(pickedHostObj?.supportsExistingDirect));
    const effectiveRunState = freshRunState || cleanStr(picked?.runState, 40) || fallbackUnknownRunState || "RUN_STATE_IDLE";
    const matchedHostId = picked?.hostId || (isCodex ? "codex" : "");
    const returnedSessions = visibleSessions
      .filter((s) => !filterHost || s.hostId === filterHost)
      .slice(0, MAX_STREAM_VISIBLE_SESSIONS)
      .map((s) => (
        freshRunState && sessionId && s && s.hostId === matchedHostId && (s.id === sessionId || s.sessionId === sessionId)
          ? { ...s, runState: freshRunState }
          : s
      ));

    return {
      hostId: picked?.hostId || filterHost || defaultLiveHost?.hostId || hosts[0]?.hostId || "exoskeleton",
      sessionId: exposePickedSessionId ? (picked?.id || sessionId || "") : "",
      workspaceDir: activeWsDir,
      workspaceSummary,
      title: picked?.title || (activeWsDir ? activeWsDir.split(/[\\/]+/).filter(Boolean).pop() : "桌面外骨骼"),
      runState: effectiveRunState,
      ...(freshRunState && freshStatusText ? { statusText: freshStatusText } : {}),
      hosts: hosts.map((h) => ({
        hostId: h.hostId,
        hostName: h.hostName,
        online: Boolean(h.online),
        callable: Boolean(h.supportsCreateLive || h.supportsExistingDirect),
        status: h.status || ((h.supportsCreateLive || h.supportsExistingDirect) ? "在线 · 可直连" : (h.online ? "在线 · 仅留信" : "离线")),
        supportsCreateLive: Boolean(h.supportsCreateLive),
        supportsExistingDirect: Boolean(h.supportsExistingDirect),
        models: Array.isArray(h.models) ? h.models.slice(0, 12) : [],
        sessionCount: Array.isArray(h.sessions) ? h.sessions.length : 0,
      })),
      sessions: returnedSessions,
      workspaces: Array.isArray(wsPayload?.workspaces) ? wsPayload.workspaces : [],
      activeWorkspaceDir: wsPayload?.activeWorkspaceDir || activeWsDir,
      blueprintDraftCount: draftList.length,
      blueprintDrafts: draftList.slice(0, 12).map((d) => ({
        draftId: cleanStr(d?.id || d?.draftId, 80),
        topic: cleanStr(d?.topic, 80),
        summary: cleanStr(d?.summary, 240),
        at: cleanStr(d?.recordedAt || d?.at, 60),
      })),
      questions: pendingDecisions,
      pendingDecisions,
      recentPreviews: previews.slice(-6).map((v) => ({
        versionId: cleanStr(v?.versionId, 80),
        label: cleanStr(v?.label, 120),
        kind: cleanStr(v?.kind, 32),
        filePath: cleanStr(v?.filePath, 240),
      })),
      safety: safety?.getStatus ? safety.getStatus() : null,
      overviewSummary: workspaceSummary,
      ...historyInfo,
      ...(paired && deviceId && supportsMobileTurns(sessionRelay,picked?.hostId || filterHost) ? {receiptSupported:true} : {}),
      messages,
    };
  }

  async function onSessionSend(input) {
    const { deviceId, paired = false, requestId, hostId, sessionId, workspaceDir, inputMode, attachments, model, provider, mode, autoActivateIdle = true, queueOnly = false, emitDelta=()=>{}, action, deliveryId, explicitTarget=true }=input;
    let text=input.text;
    const problem=validateStreamSelection(input,{hostId,sessionId,requestId});
    if (problem) return problem;
    if (action==="receipt") {
      if (!explicitTarget) return {ok:false,status:400,error:"请明确指定要查收的原会话。"};
      if (hostId === "codex") {
        if (!paired || !deviceId || !deps.codexMobile) return codexPairRequired();
        if (!requestId || text || attachments?.length || input.uploadId || mode || queueOnly)
          return {ok:false,status:400,reason:"invalid_receipt_query",error:"仅用原会话和原请求号查收。"};
        const turn=await mobileCodexTurn(deps.codexMobile,{deviceId,sessionId,workspaceDir,requestId,deliveryId,read:true});
        return {...turn, receiptSupported:true};
      }
      return readMobileTurn(sessionRelay,paired?deviceId:null,{requestId,hostId,sessionId,workspaceDir,mode,text,attachments,deliveryId});
    }
    if (action && action!=="send") return {ok:false,status:400,error:"无法识别本次对话动作，未发送。"};
    const note=input.selectionNote || selectionNote(input,hostId,sessionId);
    let material;
    if (attachments != null && (!Array.isArray(attachments) || attachments.length)) {
      if (!paired || !deviceId || !sessionId || !hostId || hostId === "auto" || (mode && mode !== "existing") || queueOnly ||
          !Array.isArray(attachments) || attachments.some(f=>f?.slot != null))
        return { ok:false, error:"请先通过配对通道明确选择要接收附件的原会话。" };
    }
    const prepare = () => {
      if (!attachments?.length) return;
      try {
        material = store.prepare({ deviceId, requestId, hostId, sessionId, workspaceDir, text, attachments });
        text = material.message;
      } catch (e) {
        return { ok:false, error: e?.code ? "无法核实附件原件，整批未投递。" : e.message };
      }
    };
    if (cleanStr(hostId, 80) === "codex") {
      if (!paired || !deviceId || !deps.codexMobile) return codexPairRequired();
      if (attachments?.length) {
        const checked=await preflightCodexMaterial(deps.codexMobile,{deviceId,sessionId,workspaceDir,mode});
        if (!checked.ok) return checked;
        const problem=prepare();
        if (problem) return problem;
      }
      const read = !material && codexReadCommand(text);
      const codexTimeoutMs = typeof input.timeoutMs === "number" && Number.isFinite(input.timeoutMs)
        ? Math.max(1000, Math.min(MAX_CODEX_STREAM_TIMEOUT_MS, Math.floor(input.timeoutMs)))
        : DEFAULT_CODEX_STREAM_TIMEOUT_MS;
      emitDelta?.({ kind: "stage", stage: "dispatched", stageLabel: read ? "正在查询原对话回复…" : "正在交给选中的 Codex 原对话…", text: read ? "正在查询原对话回复…" : "正在交给选中的 Codex 原对话…" });
      let progressTick = 0;
      const progressTimer = !read && typeof emitDelta === "function"
        ? setInterval(() => {
          progressTick += 1;
          try {
            emitDelta({
              kind: "stage",
              stage: "working",
              stageLabel: "Codex 仍在处理中…",
              text: `Codex 正在处理中（已等待 ${progressTick * Math.round(CODEX_PROGRESS_HEARTBEAT_MS / 1000)} 秒）…`,
            });
          } catch {}
        }, CODEX_PROGRESS_HEARTBEAT_MS)
        : null;
      progressTimer?.unref?.();
      let turn;
      try {
        turn = await mobileCodexTurn(deps.codexMobile, {
          deviceId, sessionId, workspaceDir, mode, text, requestId: read ? "" : requestId,
          timeoutMs: codexTimeoutMs, read, allowLast: true, queueOnly,
        });
      } finally {
        if (progressTimer) clearInterval(progressTimer);
      }
      if (turn.completed || turn.partial) emitDelta?.({ kind: "token", stage: turn.partial ? "progress" : "reply", text: turn.reply, delta: turn.reply, done: false });
      emitDelta?.({ kind: "done", stage: turn.completed ? "completed" : turn.ok ? (turn.partial ? "progress" : turn.deliveryStatus || "queued") : "failed",
        ok: turn.ok, done: true, summary: cleanStr(turn.reply || turn.error, 180),
        deliveryStatus: turn.deliveryStatus, deliveryId: turn.deliveryId, queued: turn.queued, error: turn.error });
      return { ...turn, ...(turn.ok && material ? material.receipt : {}), ...(note ? {selectionNote:note} : {}) };
    }
    const cat = sessionRelay ? await sessionRelay.listAllSessions({}).catch(() => null) : null;
    const receiver = paired && deviceId && (!hostId || hostId === "auto" || hostId === "antigravity")
      ? await mobileReceiver(deps.projectReceiver) : null;
    const target = resolveMobileTarget({ hostId, sessionId, workspaceDir, mode },
      mergeMobileSessions(Array.isArray(cat?.sessions) ? cat.sessions : [], receiver));
    if (!target.ok) return target;
    if (attachments?.length && !target.picked)
      return {ok:false,reason:"material_target_not_found",error:"无法核实所选原会话，附件未投递。请刷新对话列表。"};
    if (target.sessionId && !sessionRelay) {
      return { ok: false, reason: "missing_relay", error: "电脑未启用指定对话投递，未发送。" };
    }
    if (receiver && target.hostId === "antigravity" && !target.sessionId &&
        (mode !== "new" || !cat?.hosts?.some(h => h.hostId === "antigravity" && h.supportsCreateLive))) return originalRequired();
    const targetWs = target.workspaceDir || (target.sessionId ? "" : cleanStr(getActiveWorkspaceDir?.(), 400));
    const catHosts = Array.isArray(cat?.hosts) ? cat.hosts : [];
    const liveHost = catHosts.find(h => h && h.hostId !== "codex" && (h.supportsCreateLive || h.supportsExistingDirect));
    const resolvedHost = target.hostId || liveHost?.hostId || "";
    if (resolvedHost === "codex") return { ok: false, error: "请明确选择 Codex 原对话。" };
    const host = catHosts.find(h => h?.hostId === resolvedHost);
    const key = JSON.stringify([deviceId, resolvedHost, targetWs]);
    const remembered = !target.sessionId && target.mode !== "new" && host?.supportsExistingDirect
      && resolvedHost !== "antigravity" ? liveSessionByDeviceHost.get(key) : "";
    const resolvedSessionId = target.sessionId || remembered || "";
    const resolvedMode = resolvedSessionId ? "existing" : "new";
    const destination=validateStreamSelection(input,{hostId:resolvedHost,sessionId:resolvedSessionId,requestId});
    if (destination) return destination;
    if (queueOnly && !resolvedSessionId &&
        (!resolvedHost || resolvedHost==="antigravity" || host?.supportsCreateLive || host?.supportsExistingDirect))
      return {ok:false,status:400,reason:"creation_queue_conflict",error:"只留信不能启动新会话，请指定原会话。"};
    const stagingError=prepare();
    if (stagingError) return stagingError;
    const savedAttachments = material?.saved || [];
    const messageText = (text || (inputMode === "voice" ? "[语音输入]" : "[附件消息]")).trim();
    const configured=!!(model || provider || material || resolvedSessionId || target.hostId || queueOnly);
    if (!sessionRelay && configured)
      return {ok:false,reason:"missing_relay",error:"无法按指定目标和要求转发，未改投。"};
    emitDelta({
      kind: "stage",
      stage: "dispatched",
      text: resolvedHost ? `已送达电脑端，正在发往 ${resolvedHost}…` : "已送达电脑端，正在交给在线宿主处理…",
      ...(savedAttachments.length ? { attachmentCount: savedAttachments.length } : {}),
    });

    let result = null;
    const tracked = paired && deviceId && explicitTarget && sessionId && (targetWs || standaloneAg(hostId,sessionId,targetWs)) && supportsMobileTurns(sessionRelay,hostId);
    if (sessionRelay) {
      const sendPayload = {
        ...(resolvedHost ? { targetHostId: resolvedHost } : {}),
        ...(resolvedSessionId ? { sessionId: resolvedSessionId } : {}),
        ...(targetWs ? { workspaceDir: targetWs } : {}),
        ...(model ? { model } : {}),
        ...(resolvedHost==="antigravity" && model && !resolvedSessionId ? {requireNativeCreation:true} : {}),
        ...(provider ? { provider } : {}),
        ...(resolvedMode ? { mode: resolvedMode } : {}),
        message: messageText,
        waitForReply: true,
        autoActivateIdle: autoActivateIdle !== false && queueOnly !== true,
        ...(queueOnly === true ? { queueOnly: true } : {}),
        fromHost: tracked ? "shellmind:stream" : `shellmind:${deviceId}`,
        idempotencyKey: requestId,
      };
      result = tracked
        ? await sendMobileTurn(sessionRelay,deviceId,target,sendPayload,{material,legacyHint:true})
        : checkMobileReceipt(await sendMaterialOnce(material,()=>sessionRelay.sendToSession(sendPayload)),
            {hostId:resolvedHost,sessionId:resolvedSessionId,workspaceDir:targetWs});
      if (material && result.ok && !result.deliveryId)
        result = {ok:false,reason:"missing_receipt",error:"电脑未返回附件投递号，请查原对话。"};
      // Never recreate a failed turn. An implicit, expired session can be forgotten for the next user action.
      if (remembered && !result.ok && /not.?found|不存在|找不到|invalid.?session|404/i.test(result.reason || result.error || "")) {
        liveSessionByDeviceHost.delete(key);
      }
      if (!target.sessionId && result.ok && result.targetSessionId && resolvedHost !== "antigravity"
        && result.targetHostId === resolvedHost && ["created_live", "sent_live"].includes(result.deliveryStatus)) {
        liveSessionByDeviceHost.set(key, cleanStr(result.targetSessionId, 120));
      }
    }

    const effectiveSessionId = resolvedSessionId;

    if (!configured && (!result || result.reason === "no_target_host")) {
      if (dispatchInternalPostJson) {
        const fb = await dispatchInternalPostJson("/api/exoskeleton/mobile/chat", {
          targetHostId: resolvedHost || "auto",
          text: messageText,
        });
        const d = fb?.data || {};
        result = {
          ok: fb?.status >= 200 && fb.status < 300 && d.ok === true,
          hostId: d.hostId || resolvedHost || "exoskeleton",
          sessionId: d.conversationId || effectiveSessionId || `ws:${targetWs || "default"}`,
          deliveryStatus: d.queued ? "queued_timeline" : "sent_live",
          reply: explicitHostReply(d),
          ...(d.error ? { error: d.error } : {}),
        };
      }
    }

    const ok = result?.ok === true;
    const outHostId = cleanStr(result?.targetHostId || result?.hostId || resolvedHost || "exoskeleton", 80);
    const outSessionId = cleanStr(result?.targetSessionId || result?.sessionId || effectiveSessionId || `ws:${targetWs || "default"}`, 120);
    const { detail, reply } = tracked
      ? {detail:{...mobileReceipt(result).detail,queued:result.queued,receiptSupported:true,state:result.state,
          workspaceDir:targetWs,conversationId:target.sessionId,completed:result.completed===true,
          readConfirmed:result.readConfirmed===true},reply:result.reply}
      : mobileReceipt(result);

    const finalAnswer=!!(ok && !detail.queued && (tracked ? result.completed : explicitHostReply(result)));
    if (ok && finalAnswer && reply) {
      emitDelta({
        kind: "token",
        stage: "reply",
        hostId: outHostId,
        sessionId: outSessionId,
        text: reply,
        delta: reply,
        summary: reply.slice(0, 180),
        done: false,
        ...detail,
      });
    }

    let artifacts = [];
    if (finalAnswer && targetWs && resolveWorkspaceEntry) {
      try {
        const ws = await resolveWorkspaceEntry({ workspaceDir: targetWs });
        const versions = ws?.ok ? ws.kernel?.getState?.()?.previews?.versions : null;
        if (Array.isArray(versions) && versions.length > 0) {
          artifacts = versions.slice(-3).map((v) => ({
            versionId: cleanStr(v?.versionId, 80),
            label: cleanStr(v?.label, 120),
            kind: cleanStr(v?.kind, 32),
            filePath: cleanStr(v?.filePath, 240),
          }));
        }
      } catch { /* best-effort artifacts snapshot */ }
    }

    emitDelta({
      kind: "done",
      stage: ok ? (tracked && !result.completed ? result.state : detail.queued ? "queued" : finalAnswer ? "completed" : "accepted") : "failed",
      ok,
      done: true,
      hostId: outHostId,
      sessionId: outSessionId,
      summary: ok ? (reply ? reply.slice(0, 180) : detail.note || "已受理，等待正式答复") : cleanStr(result?.error || "宿主发送失败", 180),
      ...detail,
      ...(artifacts.length ? { artifacts, artifact: artifacts[artifacts.length - 1] } : {}),
      ...(ok ? {} : { error: cleanStr(result?.error || "宿主发送失败", 300) }),
    });

    const selectionFeedback=result?.selectionNote || note;
    if (selectionFeedback) detail.selectionNote=selectionFeedback;
    if (tracked) return {...result,...(selectionFeedback ? {selectionNote:selectionFeedback} : {}),activatedLive:!result.queued && result.deliveryStatus==="sent_live",...(artifacts.length ? {artifacts} : {})};
    return {
      ok,
      hostId: outHostId,
      sessionId: outSessionId,
      workspaceDir: targetWs,
      ...detail,
      activatedLive: ok && !detail.queued && result?.deliveryStatus === "sent_live",
      ...(ok && !detail.queued && !finalAnswer ? {completed:false,state:result?.deliveryStatus==="sent_live"?"delivered":"accepted"} : {}),
      ...(reply ? { reply } : {}),
      ...(artifacts.length ? { artifacts } : {}),
      ...(ok && material ? { workspaceDir:targetWs, ...material.receipt } : {}),
      ...(ok ? {} : { error: cleanStr(result?.error || result?.message || "宿主发送失败", 300) }),
    };
  }

  async function onSessionCreate(input = {}) {
    const { deviceId, paired = false, ...body } = input && typeof input === "object" ? input : {};
    if (!paired || !deviceId) {
      return {
        ok: false,
        status: 403,
        reason: "pair_required",
        error: "请使用已配对的手机新建电脑会话。",
      };
    }
    if (typeof createMobileSession === "function") {
      return await createMobileSession(body, { deviceId });
    }
    if (typeof dispatchInternalPostJson === "function") {
      const resp = await dispatchInternalPostJson("/api/exoskeleton/mobile/sessions/create", body);
      const d = resp?.data && typeof resp.data === "object" ? resp.data : {};
      return {
        ...d,
        ok: resp?.status >= 200 && resp.status < 300 && d.ok === true,
        status: Number(resp?.status || d.status || 500),
      };
    }
    return {
      ok: false,
      status: 503,
      reason: "create_unavailable",
      error: "电脑端尚未挂载新建会话服务。",
    };
  }

  async function onDecisionResolve({ deviceId, questionId, choice, note, workspaceDir, override, currentArtifactVersion, seenArtifactVersion, artifactVersion, confirmVersionChange }) {
    if (!dispatchInternalPostJson) {
      return { ok: false, httpStatus: 500, status: "error", resolved: false, matched: false, error: "缺少内部审批派发器" };
    }
    const resp = await dispatchInternalPostJson("/api/exoskeleton/mobile/approve", {
      questionId,
      choice,
      ...(note ? { note } : {}),
      ...(workspaceDir ? { workspaceDir } : {}),
      ...(override ? { override: true } : {}),
      ...(currentArtifactVersion ? { currentArtifactVersion: cleanStr(currentArtifactVersion, 80) } : {}),
      ...(seenArtifactVersion || artifactVersion ? { seenArtifactVersion: cleanStr(seenArtifactVersion || artifactVersion, 80) } : {}),
      ...(confirmVersionChange ? { confirmVersionChange: true } : {}),
      actor: `human:mobile:${cleanStr(deviceId, 48) || "stream"}`,
    });
    const d = resp?.data && typeof resp.data === "object" ? resp.data : {};
    const httpStatus = Number(resp?.status || 500);
    const authoritativeOk = httpStatus >= 200 && httpStatus < 300 && d.ok === true && d.resolved === true && d.matched === true;
    return {
      ...d,
      httpStatus,
      ok: authoritativeOk,
      status: cleanStr(d.status, 40) || (authoritativeOk ? "applied" : (httpStatus === 404 ? "not_found" : (httpStatus === 409 ? "conflict" : "error"))),
      resolved: authoritativeOk,
      matched: Boolean(d.matched),
    };
  }

  async function onControlAction({ deviceId, action, payload = {} }) {
    const act = cleanStr(action, 64).toLowerCase();
    const actor = `human:mobile:${cleanStr(deviceId, 48) || "stream"}`;
    const targetWs = cleanStr(payload.workspaceDir || getActiveWorkspaceDir?.() || "", 400);

    if (act === "switch_workspace" || act === "workspace.switch") {
      const ws = cleanStr(payload.workspaceDir, 400);
      if (!ws) return { ok: false, error: "缺少目标工作区路径 workspaceDir" };
      const r = await dispatchInternalPostJson("/api/workbench-v2/workspaces/active", { workspaceDir: ws });
      return { ok: r.status >= 200 && r.status < 300 && r.data?.ok !== false, httpStatus: r.status, ...(r.data || {}) };
    }

    if (act === "safety_stop" || act === "emergency_stop" || act === "stop") {
      const stopFn = safety?.stop || safety?.triggerStop;
      if (typeof stopFn !== "function") return { ok: false, error: "安全急停模块未挂载" };
      const out = await stopFn({ reason: cleanStr(payload.reason, 200) || "手机端一键急停", actor });
      return { ok: true, ...(out || {}) };
    }

    if (act === "safety_resume" || act === "emergency_resume" || act === "resume") {
      const resumeFn = safety?.resume || safety?.triggerResume;
      if (typeof resumeFn !== "function") return { ok: false, error: "安全急停模块未挂载" };
      const out = resumeFn({ actor, resetSessionBudget: payload.resetSessionBudget === true });
      return { ok: true, ...(out || {}) };
    }

    if (act === "undo_revert" || act === "undo_snapshot" || act === "revert" || act === "undo") {
      const refHash = cleanStr(payload.hash || payload.commitHash, 80);
      let snapshotId = cleanStr(payload.snapshotId, 120);
      let mode = cleanStr(payload.mode, 40);
      if (act === "undo_snapshot") {
        if (!cleanStr(payload.workspaceDir, 400)) {
          return { ok: false, error: "先同步并选定需要撤回的电脑项目，避免误改其他项目。" };
        }
        // ShellMind sends only the selected workspace for "undo last". Pin the
        // actual ordinary-folder snapshot before dispatching the restore.
        if (!refHash && !snapshotId && !mode && dispatchInternalGetJson) {
          const listed = await dispatchInternalGetJson("/api/exoskeleton/undo/list?workspaceDir=" + encodeURIComponent(targetWs));
          if (listed.status !== 200 || !listed.data?.ok) {
            return { ok: false, error: listed.data?.error || "无法核对项目的可撤回记录。" };
          }
          if (listed.data.isGitRepo === false) {
            snapshotId = cleanStr(listed.data.snapshots?.[0]?.snapshotId, 120);
            if (!snapshotId) return { ok: false, error: "这个项目还没有可恢复的本地备份。" };
            mode = "local_snapshot";
          }
        }
      }
      const r = await dispatchInternalPostJson("/api/exoskeleton/undo/revert", {
        ...(targetWs ? { workspaceDir: targetWs } : {}),
        ...(mode ? { mode } : {}),
        ...(snapshotId ? { snapshotId } : {}),
        ...(refHash ? { hash: refHash, commitHash: refHash } : {}),
      });
      return { ok: r.status >= 200 && r.status < 300 && r.data?.ok !== false, httpStatus: r.status, ...(r.data || {}) };
    }

    if (act === "undo_list" && dispatchInternalGetJson) {
      const q = targetWs ? `?workspaceDir=${encodeURIComponent(targetWs)}` : "";
      const r = await dispatchInternalGetJson(`/api/exoskeleton/undo/list${q}`);
      return { ok: r.status >= 200 && r.status < 300 && r.data?.ok !== false, httpStatus: r.status, ...(r.data || {}) };
    }

    if (
      act === "blueprint_draft" || act === "blueprint_adopt" || act === "blueprint_discard"
      || act === "adopt_draft" || act === "discard_draft" || act === "unadopt_draft"
    ) {
      if (!invokeKernelToolForWorkspace) return { ok: false, error: "缺少内核蓝图工具调用器" };
      const op = act === "blueprint_adopt"
        ? "adopt_draft"
        : (act === "blueprint_discard"
          ? "discard_draft"
          : (act === "blueprint_draft" ? cleanStr(payload.op || payload.action || "adopt_draft", 40) : act));
      if (!["adopt_draft", "discard_draft", "unadopt_draft"].includes(op)) {
        return { ok: false, error: `不支持的蓝图草稿动作：${op}` };
      }
      let draftId = cleanStr(payload.draftId, 100);
      if (!draftId && resolveWorkspaceEntry) {
        const ws = await resolveWorkspaceEntry({ workspaceDir: targetWs || undefined }).catch(() => null);
        const list = ws?.ok ? ws.kernel?.getState?.()?.blueprint?.scratchpad : null;
        if (Array.isArray(list) && list.length > 0) {
          draftId = cleanStr(list[list.length - 1]?.id || list[list.length - 1]?.draftId, 100);
        }
      }
      if (!draftId) return { ok: false, error: "当前工作区没有可操作的待定蓝图草稿" };
      const toolArgs = {
        action: op,
        draftId,
        ...(payload.nodeId ? { nodeId: cleanStr(payload.nodeId, 100) } : {}),
        ...(payload.mode ? { mode: cleanStr(payload.mode, 24) } : {}),
      };
      const out = await invokeKernelToolForWorkspace(targetWs, "wb_plan", toolArgs, { actor, role: "coordinator" });
      return { ok: out?.ok !== false, action: op, draftId, data: out };
    }

    if (act === "workspaces_overview" && projectResume?.buildWorkspacesOverview) {
      return { ok: true, overview: projectResume.buildWorkspacesOverview() };
    }

    if (act === "handoff_pack") {
      const builder = handoffPack?.buildHandoffPack || handoffPack?.buildPack;
      if (typeof builder !== "function") return { ok: false, error: "交接包模块未挂载" };
      const focus = cleanStr(payload.focus || payload.focusHint, 200);
      const out = await builder({
        workspaceDir: targetWs,
        ...(focus ? { focus, focusHint: focus } : {}),
        ...(payload.projectName ? { projectName: cleanStr(payload.projectName, 80) } : {}),
      });
      if (out && out.ok === false) return out;
      return { ok: true, pack: out?.pack || out };
    }

    if (act === "usb_ignite_bg_display" || act === "usb_ignite") {
      if (!usbIgnite?.ignite) {
        return { ok: false, status: "unavailable", error: "当前桌面中枢未启用 USB 免 Wi-Fi 副屏点火模块" };
      }
      return await usbIgnite.ignite({
        serial: cleanStr(payload.serial, 96),
        enableTcpip5555: payload.enableTcpip5555 !== false,
        allowPackages: Array.isArray(payload.allowPackages) ? payload.allowPackages : undefined,
      });
    }

    if (act === "list_recent_files") {
      if (!mobileFileShare?.listRecentFiles) {
        return { ok: false, error: "当前桌面中枢未启用文件直传共享模块" };
      }
      return mobileFileShare.listRecentFiles({
        query: cleanStr(payload.query, 120),
        kind: cleanStr(payload.kind, 40),
        limit: Number(payload.limit) || 24,
      });
    }

    if (act === "download_file") {
      if (!mobileFileShare?.readFileForMobile) {
        return { ok: false, error: "当前桌面中枢未启用文件直传共享模块" };
      }
      return mobileFileShare.readFileForMobile({
        fileId: cleanStr(payload.fileId, 80),
        filePath: cleanStr(payload.filePath, 400),
      });
    }

    return { ok: false, error: `不支持的控制指令：${act || "(空)"}` };
  }

  function resolveAuthorizedRoomScope(rawWsDir) {
    const ws = cleanStr(rawWsDir, 400);
    if (!ws) return "";
    if (ws === "@all" || CUSTOM_ROOM_ID_RE.test(ws)) return ws;
    if (ws.includes("\0") || /^\\\\/.test(ws) || /^\/\/[^/]/.test(ws) || UNIX_DEVICE_PREFIX_RE.test(ws)) return "";
    if (ws.split(/[\\/]+/).includes("..")) return "";
    if (typeof isWorkspaceAllowed === "function") {
      try { return isWorkspaceAllowed(ws) ? ws : ""; } catch { return ""; }
    }
    if (typeof buildWorkspacesPayload === "function") {
      try {
        const wsPayload = buildWorkspacesPayload();
        const list = Array.isArray(wsPayload?.workspaces) ? wsPayload.workspaces : [];
        if (list.length > 0) {
          const hit = list.find((w) => w?.workspaceDir && sameProject(w.workspaceDir, ws));
          return hit ? cleanStr(hit.workspaceDir, 400) : "";
        }
      } catch {
        return "";
      }
    }
    return ws;
  }

  function sanitizePublicRequestId(payload) {
    const explicit = cleanStr(payload?.requestId || payload?.clientRequestId || "", 120);
    if (explicit && SAFE_REQ_ID_RE.test(explicit) && !INTERNAL_IDEMPOTENCY_PREFIX_RE.test(explicit)) {
      return explicit;
    }
    const idem = cleanStr(payload?.idempotencyKey || "", 120);
    if (idem && SAFE_REQ_ID_RE.test(idem) && !INTERNAL_IDEMPOTENCY_PREFIX_RE.test(idem)) {
      return idem;
    }
    return "";
  }

  function pushToPairedOnlineClients(e2eeStream, syncPayload) {
    if (!e2eeStream || typeof e2eeStream.pushDecisionSync !== "function") return 0;
    if (typeof e2eeStream.getStatus === "function") {
      let status;
      try { status = e2eeStream.getStatus(); } catch { status = null; }
      const devices = Array.isArray(status?.devices) ? status.devices : [];
      if (devices.length === 0) return 0;
      const hasPairCheck = typeof e2eeStream.isPairedDevice === "function";
      let count = 0;
      for (const dev of devices) {
        const did = cleanStr(dev?.deviceId, 80);
        if (!did || dev?.connected !== true) continue;
        const pairedOk = hasPairCheck ? e2eeStream.isPairedDevice(did) === true : dev?.paired !== false;
        if (!pairedOk) continue;
        e2eeStream.pushDecisionSync(did, syncPayload);
        count += 1;
      }
      return count;
    }
    e2eeStream.pushDecisionSync("*", syncPayload);
    return 1;
  }

  function pruneIdleBuckets(map) {
    if (map.size < MAX_COALESCE_BUCKETS) return;
    for (const [k, b] of map.entries()) {
      if (!b.timer) {
        map.delete(k);
        if (map.size < MAX_COALESCE_BUCKETS) break;
      }
    }
  }

  function mergeRoomFrame(prev, next) {
    if (!prev) return next;
    const prevSeq = Number.isSafeInteger(prev.roomSeq) ? prev.roomSeq : -1;
    const nextSeq = Number.isSafeInteger(next.roomSeq) ? next.roomSeq : -1;
    const highPriorityReasons = new Set(["send", "join", "needs_human"]);
    const prevHigh = highPriorityReasons.has(prev.reason);
    const nextHigh = highPriorityReasons.has(next.reason);
    const bestSeq = Math.max(prevSeq, nextSeq);
    const preferPrevMeta = prevHigh && !nextHigh && nextSeq <= prevSeq;
    return {
      action: "room.updated",
      eventName: "room.updated",
      workspaceDir: next.workspaceDir || prev.workspaceDir,
      roomId: next.roomId || prev.roomId,
      ...(bestSeq >= 0 ? { roomSeq: bestSeq } : {}),
      ...(preferPrevMeta
        ? (prev.messageId ? { messageId: prev.messageId } : (next.messageId ? { messageId: next.messageId } : {}))
        : (next.messageId ? { messageId: next.messageId } : (prev.messageId ? { messageId: prev.messageId } : {}))),
      ...(preferPrevMeta
        ? (prev.from ? { from: prev.from } : (next.from ? { from: next.from } : {}))
        : (next.from ? { from: next.from } : (prev.from ? { from: prev.from } : {}))),
      at: next.at || prev.at,
      reason: preferPrevMeta ? prev.reason : (next.reason || prev.reason),
    };
  }

  function scheduleRoomPush(e2eeStream, scopeKeyStr, frame) {
    if (effectiveCoalesceMs <= 0) {
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    const nowMs = Date.now();
    let bucket = roomPushBuckets.get(scopeKeyStr);
    if (!bucket) {
      pruneIdleBuckets(roomPushBuckets);
      bucket = { lastSentMs: 0, timer: null, pending: null, stream: e2eeStream };
      roomPushBuckets.set(scopeKeyStr, bucket);
    }
    bucket.stream = e2eeStream;
    const elapsed = nowMs - bucket.lastSentMs;
    if (!bucket.timer && elapsed >= effectiveCoalesceMs) {
      bucket.lastSentMs = nowMs;
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    bucket.pending = mergeRoomFrame(bucket.pending, frame);
    if (!bucket.timer) {
      const delay = Math.max(10, effectiveCoalesceMs - Math.max(0, elapsed));
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        const toSend = bucket.pending;
        bucket.pending = null;
        if (!toSend) return;
        bucket.lastSentMs = Date.now();
        try { pushToPairedOnlineClients(bucket.stream, toSend); } catch { /* ignore */ }
      }, delay);
      bucket.timer.unref?.();
    }
  }

  function scheduleSessionPush(e2eeStream, sessionKeyStr, frame) {
    const sig = `${frame.eventName}|${frame.hostId || ""}|${frame.sessionId || ""}|${frame.deliveryId || ""}|${frame.requestId || ""}|${frame.state || ""}`;
    if (effectiveCoalesceMs <= 0) {
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    const nowMs = Date.now();
    let bucket = sessionPushBuckets.get(sessionKeyStr);
    if (!bucket) {
      pruneIdleBuckets(sessionPushBuckets);
      bucket = { lastSentMs: 0, lastSig: "", lastWasReply: false, timer: null, pending: null, stream: e2eeStream };
      sessionPushBuckets.set(sessionKeyStr, bucket);
    }
    bucket.stream = e2eeStream;
    const elapsed = nowMs - bucket.lastSentMs;
    const isReplyReady = frame.eventName === "session.reply_ready";
    if (elapsed < effectiveCoalesceMs && sig === bucket.lastSig) {
      return;
    }
    if (isReplyReady && (!bucket.lastWasReply || sig !== bucket.lastSig)) {
      if (bucket.timer) { clearTimeout(bucket.timer); bucket.timer = null; }
      bucket.pending = null;
      bucket.lastSentMs = nowMs;
      bucket.lastSig = sig;
      bucket.lastWasReply = true;
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    if (!bucket.timer && elapsed >= effectiveCoalesceMs) {
      bucket.lastSentMs = nowMs;
      bucket.lastSig = sig;
      bucket.lastWasReply = isReplyReady;
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    // Never let a lower-priority session.updated downgrade a pending session.reply_ready.
    if (!bucket.pending || bucket.pending.eventName !== "session.reply_ready" || isReplyReady) {
      bucket.pending = frame;
    }
    if (!bucket.timer) {
      const delay = Math.max(10, effectiveCoalesceMs - Math.max(0, elapsed));
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        const toSend = bucket.pending;
        bucket.pending = null;
        if (!toSend) return;
        bucket.lastSentMs = Date.now();
        bucket.lastSig = `${toSend.eventName}|${toSend.hostId || ""}|${toSend.sessionId || ""}|${toSend.deliveryId || ""}|${toSend.requestId || ""}|${toSend.state || ""}`;
        bucket.lastWasReply = toSend.eventName === "session.reply_ready";
        try { pushToPairedOnlineClients(bucket.stream, toSend); } catch { /* ignore */ }
      }, delay);
      bucket.timer.unref?.();
    }
  }

  function resolveAuthorizedWorkspaceScope(rawWsDir) {
    const ws = cleanStr(rawWsDir, 400);
    if (!ws || ws === "@all" || CUSTOM_ROOM_ID_RE.test(ws)) return "";
    const direct = resolveAuthorizedRoomScope(ws);
    if (direct) return direct;
    if (typeof isWorkspaceAllowed === "function") return "";
    if (ws.includes("\0") || /^\\\\/.test(ws) || /^\/\/[^/]/.test(ws) || UNIX_DEVICE_PREFIX_RE.test(ws)) return "";
    if (ws.split(/[\\/]+/).includes("..")) return "";
    const mountedDirs = [];
    if (typeof buildWorkspacesPayload === "function") {
      try {
        const wsPayload = buildWorkspacesPayload();
        for (const w of Array.isArray(wsPayload?.workspaces) ? wsPayload.workspaces : []) {
          if (typeof w?.workspaceDir === "string" && w.workspaceDir.trim()) {
            mountedDirs.push(w.workspaceDir.trim());
          }
        }
      } catch { /* ignore */ }
    }
    const activeWs = cleanStr(getActiveWorkspaceDir?.() || "", 400);
    if (activeWs) mountedDirs.push(activeWs);
    return isAuthorizedPreviewWorkspace(ws, { workspaceDirs: mountedDirs, exoHome });
  }

  function mergePreviewFrame(prev, next) {
    if (!prev) return next;
    return {
      action: "preview.updated",
      eventName: "preview.updated",
      workspaceDir: next.workspaceDir || prev.workspaceDir,
      versionId: next.versionId || prev.versionId || "",
      label: next.label || prev.label || "",
      kind: next.kind || prev.kind || "",
      at: next.at || prev.at,
    };
  }

  function schedulePreviewPush(e2eeStream, scopeKeyStr, frame) {
    if (effectiveCoalesceMs <= 0) {
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    const nowMs = Date.now();
    let bucket = previewPushBuckets.get(scopeKeyStr);
    if (!bucket) {
      pruneIdleBuckets(previewPushBuckets);
      bucket = { lastSentMs: 0, timer: null, pending: null, stream: e2eeStream };
      previewPushBuckets.set(scopeKeyStr, bucket);
    }
    bucket.stream = e2eeStream;
    const elapsed = nowMs - bucket.lastSentMs;
    if (!bucket.timer && elapsed >= effectiveCoalesceMs) {
      bucket.lastSentMs = nowMs;
      pushToPairedOnlineClients(e2eeStream, frame);
      return;
    }
    bucket.pending = mergePreviewFrame(bucket.pending, frame);
    if (!bucket.timer) {
      const delay = Math.max(10, effectiveCoalesceMs - Math.max(0, elapsed));
      bucket.timer = setTimeout(() => {
        bucket.timer = null;
        const toSend = bucket.pending;
        bucket.pending = null;
        if (!toSend) return;
        bucket.lastSentMs = Date.now();
        try { pushToPairedOnlineClients(bucket.stream, toSend); } catch { /* ignore */ }
      }, delay);
      bucket.timer.unref?.();
    }
  }

  function dispose() {
    for (const bucket of roomPushBuckets.values()) {
      if (bucket.timer) { clearTimeout(bucket.timer); bucket.timer = null; }
      bucket.pending = null;
    }
    roomPushBuckets.clear();
    for (const bucket of previewPushBuckets.values()) {
      if (bucket.timer) { clearTimeout(bucket.timer); bucket.timer = null; }
      bucket.pending = null;
    }
    previewPushBuckets.clear();
    for (const bucket of sessionPushBuckets.values()) {
      if (bucket.timer) { clearTimeout(bucket.timer); bucket.timer = null; }
      bucket.pending = null;
    }
    sessionPushBuckets.clear();
  }

  function forwardDaemonEventToStream(e2eeStream, eventName, payload) {
    if (!e2eeStream || !payload || typeof payload !== "object") return;
    // Keep project-scoped events scoped and global approvals strictly global (no active-workspace fallback).
    const explicitWsDir = cleanStr(payload.workspaceDir || "", 400);
    const fallbackWsDir = explicitWsDir || cleanStr(getActiveWorkspaceDir?.() || "", 400);
    if (
      eventName === "preview.registered"
      || eventName === "preview.switched"
      || eventName === "preview.updated"
      || eventName === "preview.approved"
    ) {
      const hasExplicitWs = typeof payload.workspaceDir === "string" && payload.workspaceDir.length > 0;
      const rawWs = hasExplicitWs ? payload.workspaceDir : cleanStr(getActiveWorkspaceDir?.() || "", 400);
      const safeWs = resolveAuthorizedWorkspaceScope(rawWs);
      if (!safeWs) return;
      const versionId = cleanStr(
        payload.versionId || payload.currentVersionId || payload.approvedVersionId || payload.preview?.versionId || "",
        120,
      );
      const label = cleanStr(payload.label || payload.preview?.label || "", 160);
      const kind = cleanStr(payload.kind || payload.preview?.kind || "", 32);
      const at = cleanStr(payload.at || payload.registeredAt || payload.updatedAt, 60) || new Date().toISOString();
      const frame = {
        action: "preview.updated",
        eventName: "preview.updated",
        workspaceDir: safeWs,
        versionId,
        label,
        kind,
        at,
      };
      const key = safeWs.replace(/\\/g, "/").toLowerCase();
      schedulePreviewPush(e2eeStream, key, frame);
      return;
    }
    if (eventName === "room.updated" || eventName === "room.needs_human") {
      const safeWs = resolveAuthorizedRoomScope(payload.roomId || payload.workspaceDir || "");
      if (!safeWs) return;
      const rawSeq = Number(payload.roomSeq);
      const roomSeq = Number.isSafeInteger(rawSeq) && rawSeq >= 0 ? rawSeq : undefined;
      const messageId = cleanStr(payload.messageId, 120);
      const from = cleanStr(payload.from, 80);
      const at = cleanStr(payload.at, 60) || new Date().toISOString();
      const reason = eventName === "room.needs_human"
        ? "needs_human"
        : (cleanStr(payload.reason, 60) || "updated");
      const frame = {
        action: "room.updated",
        eventName: "room.updated",
        workspaceDir: safeWs,
        roomId: safeWs,
        ...(roomSeq !== undefined ? { roomSeq } : {}),
        ...(messageId ? { messageId } : {}),
        ...(from ? { from } : {}),
        at,
        reason,
      };
      const key = safeWs.replace(/\\/g, "/").toLowerCase();
      scheduleRoomPush(e2eeStream, key, frame);
      return;
    }
    if (
      eventName === "session.updated"
      || eventName === "session.reply_ready"
      || eventName === "session.reply"
      || eventName === "session.message_sent"
      || eventName === "session.message_injected"
      || eventName === "session.delivery_acked"
      || eventName === "web_ai.message_replied"
    ) {
      if (
        (eventName === "session.message_sent" || eventName === "session.message_injected" || eventName === "session.delivery_acked")
        && cleanStr(payload.fromHost, 80) === "project-room"
      ) {
        return;
      }
      const hostId = cleanStr(
        payload.hostId || payload.targetHostId || (eventName === "web_ai.message_replied" ? "web_ai" : ""),
        80,
      );
      const sessionId = cleanStr(payload.sessionId || payload.targetSessionId || payload.conversationId || "", 120);
      const deliveryId = cleanStr(payload.deliveryId || payload.replyDeliveryId || "", 120);
      if (!hostId && !sessionId && !deliveryId) return;
      const requestId = sanitizePublicRequestId(payload);
      const hasReply = Boolean(
        eventName === "session.reply_ready"
        || eventName === "session.reply"
        || eventName === "web_ai.message_replied"
        || (eventName === "session.message_sent" && (
          (typeof payload.reply === "string" && payload.reply.trim().length > 0)
          || payload.deliveryStatus === "replied"
          || Boolean(payload.replyTo)
        )),
      );
      const normalizedEvent = hasReply ? "session.reply_ready" : "session.updated";
      const state = cleanStr(
        payload.state
          || (hasReply ? "replied" : "")
          || (eventName === "session.delivery_acked" ? payload.ackStatus : "")
          || (eventName === "session.message_injected" ? (payload.ackStatus || payload.transportStatus || "injected") : "")
          || payload.deliveryStatus
          || payload.ackStatus
          || "updated",
        40,
      ) || (hasReply ? "replied" : "updated");
      const at = cleanStr(payload.at || payload.updatedAt || payload.createdAt, 60) || new Date().toISOString();
      const frame = {
        action: normalizedEvent,
        eventName: normalizedEvent,
        ...(hostId ? { hostId } : {}),
        ...(sessionId ? { sessionId } : {}),
        ...(deliveryId ? { deliveryId } : {}),
        ...(requestId ? { requestId } : {}),
        state,
        at,
      };
      const bucketKey = `${hostId || "_"}:${sessionId || deliveryId || "_"}`;
      scheduleSessionPush(e2eeStream, bucketKey, frame);
      return;
    }
    if (eventName === "question.opened") {
      const qid = cleanStr(payload.questionId || payload.eventId || payload.id, 100);
      e2eeStream.pushDecisionSync("*", {
        action: "opened",
        ...(qid ? { eventId: qid, questionId: qid } : {}),
        topic: cleanStr(payload.topic, 100),
        question: cleanStr(payload.question || payload.summary, 400),
        ...(payload.artifactVersion ? { artifactVersion: cleanStr(payload.artifactVersion, 80) } : {}),
        options: Array.isArray(payload.options) ? payload.options.slice(0, 6) : ["同意", "拒绝"],
        ...(explicitWsDir ? { workspaceDir: explicitWsDir } : {}),
      });
    } else if (eventName === "remote.approval") {
      const qid = cleanStr(payload.questionId || payload.approvalId || payload.eventId || payload.id, 100);
      if (!qid) return;
      e2eeStream.pushDecisionSync("*", {
        action: "opened",
        eventName: "remote.approval",
        kind: "remote_approval",
        eventId: qid,
        questionId: qid,
        approvalId: qid,
        topic: cleanStr(payload.topic || payload.toolName || "高危操作待审批", 100),
        question: cleanStr(payload.question || payload.reason || payload.summary || payload.command || "桌面端有高危操作待你确认", 400),
        ...(payload.artifactVersion ? { artifactVersion: cleanStr(payload.artifactVersion, 80) } : {}),
        options: Array.isArray(payload.options) && payload.options.length > 0 ? payload.options.slice(0, 6) : ["同意", "拒绝"],
        ...(fallbackWsDir ? { workspaceDir: fallbackWsDir } : {}),
        ...(payload.actor || payload.escalatedBy ? { actor: cleanStr(payload.actor || payload.escalatedBy, 80) } : {}),
      });
    } else if (eventName === "question.resolved") {
      const qid = cleanStr(payload.questionId || payload.approvalId || payload.eventId, 100);
      e2eeStream.pushDecisionSync("*", {
        action: "resolved",
        ...(qid ? { eventId: qid, questionId: qid } : {}),
        choice: cleanStr(payload.answer || payload.choice, 120),
        ...(explicitWsDir ? { workspaceDir: explicitWsDir } : {}),
        resolvedBy: cleanStr(payload.actor || "desktop", 80),
        status: "applied",
        resolved: true,
        matched: true,
      });
    } else if (eventName === "mobile.approval" && payload.resolved === true && payload.matched === true) {
      const qid = cleanStr(payload.questionId || payload.approvalId || payload.eventId, 100);
      e2eeStream.pushDecisionSync("*", {
        action: "resolved",
        ...(qid ? { eventId: qid, questionId: qid } : {}),
        choice: cleanStr(payload.choice, 120),
        ...(explicitWsDir ? { workspaceDir: explicitWsDir } : {}),
        resolvedBy: cleanStr(payload.resolvedBy || "mobile", 80),
        status: cleanStr(payload.status || "applied", 40),
        resolved: true,
        matched: true,
      });
    } else if (eventName === "safety.emergency_stop" || eventName === "safety.stopped") {
      const evId = cleanStr(payload.eventId || payload.questionId || payload.id, 100) || `safety_stop:${cleanStr(payload.at, 60) || Date.now()}`;
      const reason = cleanStr(payload.reason, 200);
      e2eeStream.pushDecisionSync("*", {
        action: "safety.emergency_stop",
        eventName,
        eventId: evId,
        questionId: evId,
        halted: true,
        topic: "安全急停已触发",
        question: reason || "桌面端已触发安全急停，请确认处理后再恢复。",
        reason,
        options: ["恢复运行", "保持急停"],
        ...(fallbackWsDir ? { workspaceDir: fallbackWsDir } : {}),
        ...(payload.actor ? { actor: cleanStr(payload.actor, 80) } : {}),
        ...(payload.at ? { at: cleanStr(payload.at, 60) } : {}),
      });
    } else if (eventName === "safety.resumed") {
      const evId = cleanStr(payload.eventId || payload.questionId || payload.id, 100) || `safety_resume:${cleanStr(payload.at, 60) || Date.now()}`;
      e2eeStream.pushDecisionSync("*", {
        action: "safety.resumed",
        eventName: "safety.resumed",
        eventId: evId,
        questionId: evId,
        halted: false,
        reason: cleanStr(payload.reason, 200),
        ...(fallbackWsDir ? { workspaceDir: fallbackWsDir } : {}),
        ...(payload.actor ? { actor: cleanStr(payload.actor, 80) } : {}),
        ...(payload.at ? { at: cleanStr(payload.at, 60) } : {}),
      });
    } else if (eventName === "task.handoff_ready" || eventName === "handoff.ready") {
      const handoffId = cleanStr(payload.handoffId || payload.eventId || payload.questionId || payload.id, 100) || `handoff:${cleanStr(payload.at, 60) || Date.now()}`;
      const projectName = cleanStr(payload.projectName || payload.project, 120);
      const summary = cleanStr(payload.summary || payload.question || payload.message || (projectName ? `${projectName} 阶段交接已就绪` : "桌面端阶段交接已就绪"), 300);
      e2eeStream.pushDecisionSync("*", {
        action: "handoff_ready",
        eventName: "task.handoff_ready",
        eventId: handoffId,
        questionId: handoffId,
        handoffId,
        projectName,
        topic: projectName ? `阶段交接就绪 · ${projectName}` : "阶段交接就绪",
        question: summary,
        summary,
        options: ["查看交接包", "稍后处理"],
        ...(fallbackWsDir ? { workspaceDir: fallbackWsDir } : {}),
      });
    }
  }

  // An older send-only transport callback must never receive a query.
  onSessionSend.supportsMobileReceipts = true;
  return {
    onSessionAttach,
    onSessionSend,
    onSessionCreate,
    onDecisionResolve,
    onControlAction,
    forwardDaemonEventToStream,
    dispose,
  };
}
