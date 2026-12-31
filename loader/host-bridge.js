/**
 * Host service bridge: tool registration, multimodal image attachments,
 * approval prompts, LLM adapter sync, and agent role confinement.
 */
import { randomUUID } from "node:crypto";
import { readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { getHostService, toDshParameters } from "./host-config.js";

const REMOTE_APPROVALS_MIRROR_KEY = Symbol.for("dsh-workbench-v2.remote-approvals");
const REMOTE_APPROVAL_REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const BACKGROUND_APPROVAL_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_COORDINATOR_TRIAGE_TIMEOUT_MS = 45_000;

function isBackgroundChildRole(roleId) {
  const clean = typeof roleId === "string" ? roleId.trim() : "";
  return Boolean(clean && clean !== "coordinator" && clean !== "companion.brain");
}

function isNonHumanActorToken(actor) {
  const clean = typeof actor === "string" ? actor.trim().toLowerCase().replace(/^@+/, "") : "";
  if (!clean) return false;
  return (
    clean === "coordinator" ||
    clean.startsWith("coordinator.") ||
    clean === "worker" ||
    clean.startsWith("worker.") ||
    clean === "qa" ||
    clean.startsWith("qa.") ||
    clean === "ai" ||
    clean === "agent"
  );
}

function isAllowQuestionAnswer(answer) {
  const raw = typeof answer === "string" ? answer.trim() : "";
  if (!raw) return false;
  return /^(允许|同意|通过|放行|allow|approve|approved|yes|true)/i.test(raw);
}

function getApprovalsMirror() {
  if (!(globalThis[REMOTE_APPROVALS_MIRROR_KEY] instanceof Map)) {
    globalThis[REMOTE_APPROVALS_MIRROR_KEY] = new Map();
  }
  return globalThis[REMOTE_APPROVALS_MIRROR_KEY];
}

function sanitizeImageOutput(data) {
  if (!data || typeof data !== "object" || !Array.isArray(data.images) || data.images.length === 0) {
    return { cleanData: data, validImages: [] };
  }
  const validImages = data.images.filter(
    (img) => img && typeof img.mimeType === "string" && typeof img.base64 === "string" && img.base64.length > 0,
  );
  if (validImages.length === 0) return { cleanData: data, validImages: [] };
  const { images: _dropped, ...rest } = data;
  const imagesMeta = validImages.map((i) => ({ mimeType: i.mimeType, bytes: Buffer.byteLength(i.base64, "base64") }));
  return { cleanData: { ...rest, imagesMeta }, validImages };
}

/** Tools that only read or run commands in the background: they must never drag a visible cursor. */
export const CURSOR_BACKGROUND_TOOLS = new Set([
  "job_output", "job_list", "job_kill", "read", "read_file", "grep", "glob", "pwsh", "bash", "shell",
  "exec", "web_fetch", "web_search", "web_call", "todo_write", "list_agents", "wait_agent",
  "session_list", "session_search", "session_event_read", "session_event_search", "session_trace",
]);

const CURSOR_PHASE_BY_TOOL = {
  wb_plan: "intent", wb_ticket: "intent", wb_submit: "execution", wb_review: "review",
  wb_role: "presence", wb_bridge: "presence", wb_surface: "presence", wb_sync: "execution",
  write: "execution", edit: "execution",
};

const PLAN_INTENTS = {
  annotate: "正在把批注写到蓝图章节上", commit: "正在更新蓝图正文",
  overview: "正在查看蓝图总纲与红线", draft: "正在起草蓝图草稿",
};
const TICKET_INTENTS = {
  dispatch: "正在把施工切片派给执行代理", quick: "正在直派一步快单",
  release: "正在开闸放行待派工单", start: "正在启动执行代理",
  rework: "正在把工单退回返工", intervene: "正在把人类纠偏推进工单",
  defer: "正在把待裁决问题摆到人类面前", resolve_question: "正在记录人类裁决",
  snapshot: "正在刷新任务看板快照",
};
const TOOL_INTENTS = {
  wb_submit: "正在交卷，等待黑盒 QA 验收", wb_review: "正在以住户视角黑盒验收",
  wb_role: "正在调整角色分工与工作流", wb_bridge: "正在探测外部客户端的可用能力",
  wb_surface: "正在把面板摆到桌面上", wb_sync: "正在向主控同步进展",
  write: "正在改开工单对应的文件", edit: "正在修订工单对应的文件",
};

const str = (value) => (typeof value === "string" ? value.trim() : "");

/** Semantic anchor: only workbench-surface tools get one; background reads and anchorless writes get "". */
export function cursorAnchorFor(toolName, args = {}) {
  const ticketId = str(args.ticketId);
  const nodeId = str(args.nodeId);
  if (toolName === "wb_plan") return nodeId ? `node:${nodeId}` : "panel:blueprint";
  if (toolName === "wb_ticket" || toolName === "wb_submit" || toolName === "wb_review") {
    return ticketId ? `ticket:${ticketId}` : "panel:task-board";
  }
  if (toolName === "wb_role") return "panel:workbench.settings";
  if (toolName === "wb_bridge") return "panel:client-bridge";
  if (toolName === "wb_surface") return str(args.panelId) ? `panel:${str(args.panelId)}` : "";
  if (toolName === "wb_sync") return "panel:activity-stream";
  if (toolName === "write" || toolName === "edit") return ticketId ? `ticket:${ticketId}` : "";
  return "";
}

/** Human intent for a workbench tool; never leaks a raw tool name. */
export function cursorIntentFor(toolName, args = {}) {
  const verb = str(args.action);
  if (toolName === "wb_plan") return PLAN_INTENTS[verb] || "正在整理蓝图与草稿";
  if (toolName === "wb_ticket") return TICKET_INTENTS[verb] || "正在更新任务看板";
  return TOOL_INTENTS[toolName] || "正在推进工作台任务";
}

/** Build the `agent.cursor` payload for one pre-execute hook, or null to stay silent. */
export function cursorEventFor(toolName, args = {}, role = {}, ticketId = "") {
  const name = str(toolName);
  if (!name || CURSOR_BACKGROUND_TOOLS.has(name)) return null;
  // ticketId normally comes from the orchestrator snapshot, not from the tool args.
  const mergedArgs = ticketId && !str(args.ticketId) ? { ...args, ticketId } : args;
  const anchorId = cursorAnchorFor(name, mergedArgs);
  if (!anchorId) return null;
  const phase = CURSOR_PHASE_BY_TOOL[name] || "presence";
  const verb = str(args.action);
  const roleId = str(role.id);
  const payload = {
    roleId,
    roleName: str(role.name) || roleId,
    slotId: roleId,
    phase,
    intent: cursorIntentFor(name, args),
    action: verb ? `${name} · ${verb}` : name,
    anchorId,
    target: anchorId,
  };
  if (ticketId) payload.ticketId = ticketId;
  if (str(args.nodeId)) payload.nodeId = str(args.nodeId);
  return payload;
}

export function createHostBridge({
  ctx,
  defineToolFn,
  toolStore,
  llmAdapterHandles,
  sessionRoleCache,
  getPool,
  getLastHostSessionId,
  setLastHostSessionId,
  coordinatorTriageTimeoutMs,
}) {
  const confinedAgents = new WeakMap();
  let confinedCount = 0;
  let lastConfinementAt = "";
  let lastConfinementDenied = 0;
  let lastLlmSyncErrors = [];

  const resolveLlmService = (fallback) => getHostService(ctx, "llm") ?? fallback ?? null;
  const resolveAttachmentsService = () => getHostService(ctx, "attachments");
  const resolveApprovalService = () => getHostService(ctx, "approval");
  const resolveAgentsService = () => getHostService(ctx, "agents");
  const resolveSessionController = () => getHostService(ctx, "sessionController");
  const resolveModelController = () => getHostService(ctx, "modelController");
  const resolveTypertGateway = () => getHostService(ctx, "typertGateway");
  const resolveToolsService = () => {
    const svc = getHostService(ctx, "tools");
    if (svc) return svc;
    try { return ctx?.tools ?? null; } catch { return null; }
  };
  const toolsSvc = resolveToolsService();

  function resolveBoundSessionContext(sid, agent) {
    const cleanSid = typeof sid === "string" ? sid.trim() : "";
    if (!cleanSid) return null;
    const pool = getPool?.();
    if (!pool) return null;
    const cwd = agent?.session?.cwd ?? agent?.session?.header?.cwd;
    const entry = pool.resolveEntry({
      sessionId: cleanSid,
      ...(!pool.hasSessionBinding?.(cleanSid) && typeof cwd === "string" && cwd.trim() ? { workspaceDir: cwd.trim() } : {}),
    });
    const kernel = entry?.loader?.getKernel?.() ?? null;
    const chassis = kernel?.getChassis?.() ?? null;
    const boundRole = typeof kernel?.resolveRoleForSession === "function" ? kernel.resolveRoleForSession(cleanSid) : undefined;
    const cachedRoleId = !boundRole ? sessionRoleCache.get(cleanSid) : undefined;
    const roleId = boundRole?.id ?? cachedRoleId ?? "";
    const orchSnap = kernel?.getOrchestrator?.()?.snapshot?.()?.sessions?.[cleanSid];
    const ticketId = typeof orchSnap?.activeTicketId === "string" ? orchSnap.activeTicketId.trim() : "";
    const workspaceDir = entry?.workspaceDir || "";
    return { entry, kernel, chassis, roleId, ticketId, workspaceDir };
  }

  function createPendingApproval(kernel, opts) {
    if (typeof kernel?.createMobileApprovalRequest === "function") {
      return kernel.createMobileApprovalRequest(opts);
    }
    const regCreate = globalThis[REMOTE_APPROVAL_REGISTRY_KEY]?.create;
    if (typeof regCreate === "function") {
      return regCreate(opts);
    }
    const mirror = getApprovalsMirror();
    const approvalId = `apr-${randomUUID().slice(0, 10)}`;
    const timeoutMs = Math.max(500, opts.timeoutMs ?? BACKGROUND_APPROVAL_TIMEOUT_MS);
    const createdMs = Date.now();
    const createdAt = new Date(createdMs).toISOString();
    const expiresAt = new Date(createdMs + timeoutMs).toISOString();
    let resolveOuter;
    const promise = new Promise((resolve) => { resolveOuter = resolve; });
    const entry = {
      approvalId,
      sessionId: opts.sessionId,
      ...(opts.roleId ? { roleId: opts.roleId } : {}),
      ...(opts.ticketId ? { ticketId: opts.ticketId } : {}),
      ...(opts.workspaceDir ? { workspaceDir: opts.workspaceDir } : {}),
      toolName: opts.toolName,
      reason: opts.reason,
      ...(opts.callId ? { callId: opts.callId } : {}),
      triageStage: opts.triageStage === "coordinator" ? "coordinator" : "human",
      createdAt,
      expiresAt,
      status: "pending",
      ...(opts.resolveQuestionFn ? { resolveQuestionFn: opts.resolveQuestionFn } : {}),
      ...(opts.onEscalateToHuman ? { onEscalateToHuman: opts.onEscalateToHuman } : {}),
      resolve: (decision) => {
        if (entry.status !== "pending") return;
        if (entry.timer) clearTimeout(entry.timer);
        entry.status = decision;
        mirror.delete(approvalId);
        try { entry.resolveQuestionFn?.(decision); } catch { /* ignore */ }
        resolveOuter(decision);
      },
    };
    entry.timer = setTimeout(() => {
      if (entry.status !== "pending") return;
      entry.status = "expired";
      mirror.delete(approvalId);
      try { entry.resolveQuestionFn?.("timeout"); } catch { /* ignore */ }
      resolveOuter("timeout");
    }, timeoutMs);
    entry.timer.unref?.();
    mirror.set(approvalId, entry);
    return { approvalId, promise };
  }

  function resolvePendingApproval(kernel, approvalId, decision, opts) {
    if (typeof kernel?.resolveMobileApproval === "function") {
      return kernel.resolveMobileApproval(approvalId, decision, opts);
    }
    const regResolve = globalThis[REMOTE_APPROVAL_REGISTRY_KEY]?.resolve;
    if (typeof regResolve === "function") {
      return regResolve(approvalId, decision, opts);
    }
    if (decision === "approved" && isNonHumanActorToken(opts?.actor)) {
      return { ok: false, found: false, approvalId, decision, error: "主控无权代人类批准敏感操作" };
    }
    const mirror = getApprovalsMirror();
    const pending = mirror.get(approvalId);
    if (pending) {
      pending.resolve(decision);
      return { ok: true, found: true, approvalId, decision, sessionId: pending.sessionId };
    }
    return { ok: true, found: false, approvalId, decision };
  }

  function escalatePendingApproval(kernel, approvalId, note) {
    if (typeof kernel?.escalateMobileApproval === "function") {
      return kernel.escalateMobileApproval(approvalId, note);
    }
    const regEscalate = globalThis[REMOTE_APPROVAL_REGISTRY_KEY]?.escalate;
    if (typeof regEscalate === "function") {
      return regEscalate(approvalId, note);
    }
    const mirror = getApprovalsMirror();
    const pending = mirror.get(approvalId);
    if (pending && pending.status === "pending") {
      const wasCoord = pending.triageStage === "coordinator";
      pending.triageStage = "human";
      if (note) pending.coordinatorNote = note;
      if (wasCoord) {
        try { pending.onEscalateToHuman?.(note); } catch { /* ignore */ }
      }
      return { ok: true, found: true, approvalId, triageStage: "human", sessionId: pending.sessionId };
    }
    return { ok: false, found: false, approvalId };
  }

  async function bridgeChildApproval({ sid, roleId, ticketId, workspaceDir, kernel, chassis, toolName, reason, callId, signal }) {
    if (signal?.aborted) return "rejected";
    let linkedQuestionId = "";
    let questionClosed = false;
    let questionOpened = false;
    let settled = false;
    let triageTimer = null;
    const roleTag = `${roleId}${ticketId ? ` · ${ticketId}` : ""}`;
    const orchSnapshot = kernel?.getOrchestrator?.()?.snapshot?.();
    const hostSid = typeof orchSnapshot?.hostSessionId === "string" ? orchSnapshot.hostSessionId.trim() : "";
    const hasLiveCoordinator = Boolean(
      orchSnapshot?.hostAttached !== false && hostSid && !hostSid.startsWith("external:"),
    );
    const triageStage = hasLiveCoordinator ? "coordinator" : "human";

    const closeLinkedQuestion = (decision) => {
      if (questionClosed || !linkedQuestionId || typeof kernel?.handleTool !== "function") return;
      questionClosed = true;
      const answer =
        decision === "approved"
          ? "允许本次执行"
          : decision === "timeout"
            ? "审批超时，已自动拒绝并拦截"
            : "拒绝并拦截";
      void kernel
        .handleTool("wb_ticket", { action: "resolve_question", questionId: linkedQuestionId, answer }, { actor: "human", role: "coordinator" })
        .catch(() => {});
    };

    const openHumanQuestion = (note) => {
      if (questionOpened || settled) return;
      questionOpened = true;
      const hasTicketTool = Boolean(chassis?.getTools?.()?.some((t) => t.name === "wb_ticket"));
      if (!hasTicketTool || typeof kernel?.handleTool !== "function") return;
      const noteText = typeof note === "string" && note.trim() ? `（主控说明：${note.trim()}）` : "";
      void kernel
        .handleTool(
          "wb_ticket",
          {
            action: "open_question",
            topic: "approval",
            question: `[${roleTag}] 请求确认安全操作 ${toolName}：${reason}${noteText}`,
            options: ["允许本次执行", "拒绝并拦截"],
            ...(ticketId ? { ticketId } : {}),
          },
          { actor: roleId, role: "coordinator" },
        )
        .then((qRes) => {
          const qid = typeof qRes?.questionId === "string" ? qRes.questionId.trim() : "";
          if (!qid) return;
          linkedQuestionId = qid;
          if (settled) closeLinkedQuestion("rejected");
        })
        .catch(() => {});
    };

    const { approvalId, promise } = createPendingApproval(kernel, {
      sessionId: sid,
      roleId,
      ...(ticketId ? { ticketId } : {}),
      ...(workspaceDir ? { workspaceDir } : {}),
      toolName,
      reason,
      ...(callId ? { callId } : {}),
      triageStage,
      timeoutMs: BACKGROUND_APPROVAL_TIMEOUT_MS,
      resolveQuestionFn: closeLinkedQuestion,
      onEscalateToHuman: (note) => {
        if (triageTimer) { clearTimeout(triageTimer); triageTimer = null; }
        openHumanQuestion(note);
      },
    });

    const createdAt = new Date().toISOString();
    try {
      chassis?.emit?.("session.turn", {
        sessionId: sid,
        roleId,
        ...(ticketId ? { ticketId } : {}),
        turnState: "awaiting_approval",
        pendingApproval: { approvalId, toolName, reason, triageStage, startedAt: createdAt },
        at: createdAt,
      });
    } catch { /* ignore */ }

    try {
      chassis?.timeline?.append?.({
        kind: "system",
        topic: hasLiveCoordinator ? "approval.triage" : "approval.requested",
        actor: roleId,
        summary: hasLiveCoordinator
          ? `🧭 [${roleTag}] 触发敏感拦截，已先交主控判断：${toolName}`
          : `⏳ [${roleTag}] 等待人工确认安全操作：${toolName}`,
        data: { approvalId, sessionId: sid, roleId, ...(ticketId ? { ticketId } : {}), toolName, reason, triageStage },
      });
    } catch { /* ignore */ }

    let offQuestionResolved;
    if (typeof chassis?.on === "function") {
      offQuestionResolved = chassis.on("question.resolved", (payload) => {
        if (!payload || typeof payload !== "object") return;
        const qid = typeof payload.questionId === "string" ? payload.questionId.trim() : "";
        if (!linkedQuestionId || qid !== linkedQuestionId) return;
        const actor = typeof payload.actor === "string" ? payload.actor.trim() : "";
        const wantsAllow = isAllowQuestionAnswer(payload.answer);
        if (wantsAllow && isNonHumanActorToken(actor)) return;
        questionClosed = true;
        resolvePendingApproval(kernel, approvalId, wantsAllow ? "approved" : "rejected", ...(actor ? [{ actor }] : []));
      });
    }

    if (hasLiveCoordinator) {
      try {
        chassis?.emit?.("child.approval_triage", {
          approvalId,
          sessionId: sid,
          roleId,
          ...(ticketId ? { ticketId } : {}),
          ...(workspaceDir ? { workspaceDir } : {}),
          toolName,
          reason,
          at: createdAt,
        });
      } catch { /* ignore */ }
      const triageMs =
        typeof coordinatorTriageTimeoutMs === "number" && Number.isFinite(coordinatorTriageTimeoutMs) && coordinatorTriageTimeoutMs > 0
          ? Math.floor(coordinatorTriageTimeoutMs)
          : DEFAULT_COORDINATOR_TRIAGE_TIMEOUT_MS;
      triageTimer = setTimeout(() => {
        triageTimer = null;
        if (settled) return;
        escalatePendingApproval(kernel, approvalId, "主控暂未处置，自动升级请人类确认");
      }, triageMs);
      triageTimer.unref?.();
    } else {
      openHumanQuestion();
    }

    const onAbort = () => {
      resolvePendingApproval(kernel, approvalId, "rejected");
    };
    signal?.addEventListener?.("abort", onAbort, { once: true });

    try {
      const decision = await promise;
      settled = true;
      if (triageTimer) { clearTimeout(triageTimer); triageTimer = null; }
      const mapped = decision === "approved" ? "approved" : "rejected";
      try {
        chassis?.emit?.("session.turn", {
          sessionId: sid,
          roleId,
          ...(ticketId ? { ticketId } : {}),
          turnState: mapped === "approved" ? "running" : "idle",
          at: new Date().toISOString(),
        });
      } catch { /* ignore */ }
      return mapped;
    } finally {
      settled = true;
      if (triageTimer) { clearTimeout(triageTimer); triageTimer = null; }
      try { offQuestionResolved?.(); } catch { /* ignore */ }
      signal?.removeEventListener?.("abort", onAbort);
    }
  }

  const dshSessionMtimeCache = new Map();
  const DSH_MTIME_CACHE_TTL_MS = 15_000;

  function toValidIsoTimestamp(raw) {
    if (typeof raw === "number" && Number.isFinite(raw) && raw > 946_684_800_000) {
      return new Date(raw).toISOString();
    }
    if (typeof raw === "string" && raw.trim()) {
      const parsed = Date.parse(raw.trim());
      if (Number.isFinite(parsed) && parsed > 946_684_800_000) {
        return new Date(parsed).toISOString();
      }
    }
    return "";
  }

  function resolveDshDiskMtimeIso(sid, sessionObj) {
    const now = Date.now();
    const cached = dshSessionMtimeCache.get(sid);
    if (cached && now - cached.at < DSH_MTIME_CACHE_TTL_MS) {
      return cached.iso;
    }
    let iso = "";
    const directCandidates = [
      sessionObj?.filePath,
      sessionObj?.sessionFile,
      sessionObj?.storagePath,
      sessionObj?.logPath,
    ];
    for (const p of directCandidates) {
      if (typeof p === "string" && p.trim()) {
        try {
          const st = statSync(p.trim());
          if (st.isFile() && st.mtimeMs > 0) {
            iso = new Date(st.mtimeMs).toISOString();
            break;
          }
        } catch { /* ignore */ }
      }
    }
    if (!iso && /^[a-zA-Z0-9_.:@-]{1,120}$/.test(sid)) {
      try {
        const dshSessionsRoot = join(homedir(), ".dsh", "sessions");
        const buckets = readdirSync(dshSessionsRoot, { withFileTypes: true });
        for (const b of buckets.slice(0, 512)) {
          if (!b.isDirectory() || b.isSymbolicLink() || b.name.includes("..")) continue;
          const candidate = join(dshSessionsRoot, b.name, sid, "session.v4.jsonl.zstd");
          try {
            const st = statSync(candidate);
            if (st.isFile() && st.mtimeMs > 0) {
              iso = new Date(st.mtimeMs).toISOString();
              break;
            }
          } catch { /* not in this bucket */ }
        }
      } catch { /* ignore */ }
    }
    dshSessionMtimeCache.set(sid, { iso, at: now });
    return iso;
  }

  function resolveLiveSessionUpdatedAtIso(agent, sessionObj, sid, isBusy) {
    if (isBusy) return new Date().toISOString();
    const fields = [
      sessionObj?.updatedAt,
      sessionObj?.lastActiveAt,
      sessionObj?.lastActivityAt,
      sessionObj?.modifiedAt,
      sessionObj?.header?.updatedAt,
      sessionObj?.header?.modifiedAt,
      agent?.updatedAt,
      agent?.lastActiveAt,
    ];
    for (const f of fields) {
      const iso = toValidIsoTimestamp(f);
      if (iso) return iso;
    }
    const diskIso = resolveDshDiskMtimeIso(sid, sessionObj);
    if (diskIso) return diskIso;
    const createdIso = toValidIsoTimestamp(sessionObj?.createdAt ?? sessionObj?.header?.createdAt);
    return createdIso || "";
  }

  function listLiveSessions() {
    const agentsSvc = resolveAgentsService();
    if (!agentsSvc || typeof agentsSvc.list !== "function") return [];
    let list = [];
    try { list = agentsSvc.list(); } catch { return []; }
    if (!Array.isArray(list)) return [];
    const out = [];
    const seen = new Set();
    for (const a of list) {
      const s = a?.session;
      const id = typeof s?.id === "string" ? s.id.trim() : "";
      if (!id || seen.has(id)) continue;
      seen.add(id);
      const cwd = typeof (s?.cwd ?? s?.header?.cwd) === "string" ? String(s.cwd ?? s.header.cwd).trim() : "";
      const title = typeof (s?.title ?? s?.header?.title) === "string" && String(s.title ?? s.header.title).trim()
        ? String(s.title ?? s.header.title).trim()
        : (cwd ? cwd.split(/[\\/]+/).filter(Boolean).pop() || id : id);
      const modelRaw = s?.model ?? s?.header?.model ?? a?.model;
      const model = typeof modelRaw === "string" ? modelRaw : (typeof modelRaw?.model === "string" ? modelRaw.model : "");
      const roleId = sessionRoleCache.get(id) || "";
      const turnState = getHostSessionTurnState(id);
      const isBusy = typeof turnState === "string"
        ? (turnState === "running" || turnState === "awaiting_approval")
        : Boolean(turnState?.busy);
      const updatedAt = resolveLiveSessionUpdatedAtIso(a, s, id, isBusy);
      out.push({
        id,
        title,
        workspaceDir: cwd,
        ...(roleId ? { roleId } : {}),
        ...(model ? { model } : {}),
        turnState: typeof turnState === "string" ? turnState : (isBusy ? "running" : "idle"),
        running: isBusy,
        runState: isBusy ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE",
        ...(updatedAt ? { updatedAt } : {}),
      });
    }
    return out;
  }

  function findLiveAgent(sidHint) {
    const agentsSvc = resolveAgentsService();
    if (!agentsSvc || typeof agentsSvc.list !== "function") return null;
    let list = [];
    try { list = agentsSvc.list(); } catch { return null; }
    if (!Array.isArray(list) || list.length === 0) return null;
    const hint = typeof sidHint === "string" ? sidHint.trim() : "";
    if (hint) {
      const exact = list.find((a) => a?.session?.id === hint);
      if (exact) return exact;
    }
    const lastSid = getLastHostSessionId();
    if (lastSid) {
      const byLast = list.find((a) => a?.session?.id === lastSid);
      if (byLast) return byLast;
    }
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const a = list[i];
      const id = a?.session?.id;
      const role = typeof id === "string" ? sessionRoleCache.get(id) : undefined;
      if (role && role !== "coordinator") continue;
      if (a?.session?.id) return a;
    }
    return list[list.length - 1] ?? null;
  }

  function toDisposeFn(res) {
    const cand = res?.dispose ?? res?.disposable;
    if (typeof cand === "function") return cand;
    if (cand && typeof cand.dispose === "function") return () => cand.dispose();
    if (cand && typeof cand.lift === "function") return () => cand.lift();
    return undefined;
  }

  function computeConfinementSignature(kernel, agent, roleId) {
    const chassis = kernel?.getChassis?.();
    const roles = typeof chassis?.getRoles === "function" ? chassis.getRoles() : [];
    const tools = typeof chassis?.getTools === "function" ? chassis.getTools() : [];
    const grants = typeof chassis?.getRoleToolGrants === "function" ? chassis.getRoleToolGrants() : [];
    const chainAllowDeny = [];
    const seen = new Set();
    let cur = Array.isArray(roles) ? roles.find((r) => r?.id === roleId) : undefined;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chainAllowDeny.push({
        id: cur.id,
        allow: Array.isArray(cur.tools?.allow) ? [...cur.tools.allow].sort() : null,
        deny: Array.isArray(cur.tools?.deny) ? [...cur.tools.deny].sort() : null,
      });
      cur = cur.extends && Array.isArray(roles) ? roles.find((r) => r?.id === cur.extends) : undefined;
    }
    const toolSignature = Array.isArray(tools)
      ? tools
          .filter((t) => t && typeof t.name === "string")
          .map((t) => `${t.name}:${Array.isArray(t.roles) ? t.roles.join(",") : ""}`)
          .sort()
          .join("|")
      : "";
    const grantSignature = Array.isArray(grants)
      ? grants
          .filter((g) => g && typeof g.id === "string")
          .map((g) => `${g.id}:${Array.isArray(g.roles) ? [...g.roles].sort().join(",") : ""}:${Array.isArray(g.allow) ? [...g.allow].sort().join(",") : ""}`)
          .sort()
          .join("|")
      : "";
    let restrictable = [];
    try {
      const tSvc = agent?.ctx?.tools;
      const v = tSvc?.view?.(agent) ?? (agent?.ctx !== undefined ? tSvc?.view?.(agent.ctx) : undefined);
      if (v?.restrictableNames) {
        restrictable = [...v.restrictableNames].filter((n) => typeof n === "string" && n && n !== "run_code").sort();
      } else if (typeof tSvc?.getAll === "function") {
        const listed = tSvc.getAll(agent) ?? (agent?.ctx !== undefined ? tSvc.getAll(agent.ctx) : undefined) ?? tSvc.getAll();
        if (listed) {
          restrictable = [...new Set([...listed].map((t) => (typeof t?.name === "string" ? t.name.trim() : "")).filter((n) => n && n !== "run_code"))].sort();
        }
      }
    } catch { /* ignore */ }
    return JSON.stringify({ roleId, chainAllowDeny, toolSignature, grantSignature, restrictable });
  }

  function applyConfinementOnce(kernel, agent, roleId, forceReapply = false) {
    if (!kernel || typeof kernel.confineAgent !== "function" || !agent || !roleId) {
      return { applied: false, alreadyConfined: false, denied: [], skipped: [] };
    }
    const signature = computeConfinementSignature(kernel, agent, roleId);
    const prev = confinedAgents.get(agent);
    if (!forceReapply && prev && prev.roleId === roleId && prev.signature === signature) {
      return { applied: true, alreadyConfined: true, denied: prev.denied, skipped: [] };
    }
    try {
      if (prev && typeof prev.dispose === "function") {
        try { prev.dispose(); } catch { /* ignore */ }
      }
      const res = kernel.confineAgent(agent, roleId);
      if (res?.applied) {
        if (!prev) confinedCount += 1;
        lastConfinementAt = new Date().toISOString();
        lastConfinementDenied = Array.isArray(res.denied) ? res.denied.length : 0;
        confinedAgents.set(agent, {
          roleId,
          signature,
          denied: res.denied ?? [],
          dispose: toDisposeFn(res),
        });
      } else if (prev) {
        confinedAgents.delete(agent);
      }
      return { ...(res ?? { applied: false, denied: [], skipped: [] }), alreadyConfined: false };
    } catch {
      return { applied: false, alreadyConfined: false, denied: [], skipped: [] };
    }
  }

  function confineAgentWhenReady(entry, agent, roleIdOrLookup) {
    const run = () => {
      const k = entry?.loader?.getKernel?.();
      if (!k) return;
      const roleId = typeof roleIdOrLookup === "function" ? roleIdOrLookup(k) : roleIdOrLookup;
      if (roleId) applyConfinementOnce(k, agent, roleId);
    };
    if (entry?.loader?.getKernel?.()) run();
    else if (entry?.startPromise) void entry.startPromise.then(run).catch(() => {});
  }

  function confineAlreadyLiveBoundAgents(kernel) {
    if (!kernel || typeof kernel.resolveRoleForSession !== "function") return;
    const agentsSvc = resolveAgentsService();
    if (!agentsSvc || typeof agentsSvc.list !== "function") return;
    let list = [];
    try { list = agentsSvc.list(); } catch { return; }
    for (const agent of list) {
      const sid = agent?.session?.id;
      if (typeof sid !== "string" || !sid.trim()) continue;
      const role = kernel.resolveRoleForSession(sid.trim());
      if (role) applyConfinementOnce(kernel, agent, role.id);
    }
  }

  async function requestHostApproval(req, preferredAgent) {
    const preferredSid = typeof req?.sessionId === "string" ? req.sessionId.trim() : "";
    const agentSid = typeof preferredAgent?.session?.id === "string" ? preferredAgent.session.id.trim() : "";
    const effectiveSid = preferredSid || agentSid;
    const bound = effectiveSid ? resolveBoundSessionContext(effectiveSid, preferredAgent) : null;
    if (bound && isBackgroundChildRole(bound.roleId)) {
      return bridgeChildApproval({
        ...bound,
        sid: effectiveSid,
        toolName: String(req?.toolName || "tool"),
        reason: String(req?.reason || `安全确认：${req?.toolName || "tool"}`),
        callId: req?.callId,
        signal: req?.signal,
      });
    }

    const approvalSvc = resolveApprovalService();
    const agentsSvc = resolveAgentsService();
    if (!approvalSvc || typeof approvalSvc.request !== "function" || !agentsSvc) return "unavailable";
    let list = [];
    try { list = typeof agentsSvc.list === "function" ? agentsSvc.list() : []; } catch { return "unavailable"; }
    const lastSid = getLastHostSessionId();
    const isTurnOpen = (a) => Boolean(a?.session && approvalSvc.approvalStateOf?.(a.session)?.turnOpen);
    const activeAgent =
      (isTurnOpen(preferredAgent) ? preferredAgent : null) ??
      (preferredSid ? list.find((a) => a?.session?.id === preferredSid && isTurnOpen(a)) : null) ??
      list.find((a) => a?.session?.id === lastSid && isTurnOpen(a)) ??
      list.find((a) => isTurnOpen(a)) ??
      null;
    if (!activeAgent) return "unavailable";
    const policy = typeof approvalSvc.effectivePolicy === "function"
      ? approvalSvc.effectivePolicy(activeAgent.session)
      : approvalSvc.approvalStateOf?.(activeAgent.session)?.policy;
    if (policy === "never") return "policy-never";
    try {
      const raw = await approvalSvc.request({
        agent: activeAgent,
        toolName: req.toolName,
        callId: req.callId,
        reason: req.reason,
        signal: req.signal,
      });
      return raw === "allowed-once" || raw === "approved" ? "approved" : raw;
    } catch { return "unavailable"; }
  }

  async function handleNativeApprovalRequest(req, next) {
    const targetAgent = req?.agent;
    const sid = String(targetAgent?.session?.id ?? req?.sessionId ?? req?.agent?.sessionId ?? "").trim();
    const bound = sid ? resolveBoundSessionContext(sid, targetAgent) : null;
    if (bound && isBackgroundChildRole(bound.roleId)) {
      const toolName = String(req?.toolName ?? req?.tool?.name ?? req?.name ?? "tool");
      const reason = String(req?.reason ?? req?.message ?? req?.description ?? `安全确认：${toolName}`);
      const decision = await bridgeChildApproval({
        ...bound,
        sid,
        toolName,
        reason,
        callId: req?.callId ?? req?.id,
        signal: req?.signal,
      });
      return decision === "approved" ? "allowed-once" : "rejected";
    }
    return typeof next === "function" ? next() : undefined;
  }

  function disposeHostLlmAdapters() {
    for (const item of llmAdapterHandles.values()) {
      try {
        if (typeof item === "function") item();
        else item?.dispose?.();
      } catch { /* ignore */ }
    }
    llmAdapterHandles.clear();
  }

  function createStableLlmProxy(slot) {
    return {
      providerInfo: (p) => slot.currentAdapter.providerInfo(p),
      providerRetryPolicy: (p) => slot.currentAdapter.providerRetryPolicy(p),
      imageRequestPricing: (p, m) => slot.currentAdapter.imageRequestPricing(p, m),
      imageRequestTarget: (p, m, img) => slot.currentAdapter.imageRequestTarget(p, m, img),
      listModels: (p) => slot.currentAdapter.listModels(p),
      resolveModel: (p, m, sig) => slot.currentAdapter.resolveModel(p, m, sig),
      prepareCall: (p, m, sig) => slot.currentAdapter.prepareCall(p, m, sig),
      stream: (opts) => slot.currentAdapter.stream(opts),
    };
  }

  function syncHostLlmAdapters(kernel, fallbackLlm) {
    const llmSvc = resolveLlmService(fallbackLlm);
    if (!llmSvc || typeof llmSvc.registerAdapter !== "function") return;
    lastLlmSyncErrors = [];
    const adapters = typeof kernel?.getLlmAdapters === "function" ? kernel.getLlmAdapters() : [];
    const desiredProviders = new Set(adapters.map((e) => e?.provider).filter(Boolean));
    for (const [pid, existing] of [...llmAdapterHandles.entries()]) {
      if (!desiredProviders.has(pid) || typeof existing === "function") {
        try {
          if (typeof existing === "function") existing();
          else existing?.dispose?.();
        } catch { /* ignore */ }
        llmAdapterHandles.delete(pid);
      }
    }
    for (const entry of adapters) {
      if (!entry?.provider || !entry?.adapter) continue;
      const existing = llmAdapterHandles.get(entry.provider);
      if (existing && typeof existing === "object") {
        existing.currentAdapter = entry.adapter;
        continue;
      }
      try {
        const slot = { currentAdapter: entry.adapter, dispose: undefined };
        const handle = llmSvc.registerAdapter([entry.provider], createStableLlmProxy(slot));
        slot.dispose = typeof handle === "function" ? handle : undefined;
        llmAdapterHandles.set(entry.provider, slot);
      } catch (err) {
        lastLlmSyncErrors.push(`${entry.provider}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  function registerOneHostTool(tool) {
    if (!defineToolFn || !toolsSvc || typeof toolsSvc.register !== "function") return;
    const paramSig = JSON.stringify({ description: tool.description, parameters: tool.parameters });
    const existing = toolStore.get(tool.name);
    if (existing) {
      existing.tool = tool;
      if (existing.paramSig === paramSig) return;
      try { existing.dispose?.(); } catch { /* ignore */ }
      toolStore.delete(tool.name);
    }
    const slot = { tool, paramSig, def: null, dispose: undefined };
    const def = defineToolFn({
      name: tool.name,
      description: tool.description,
      parameters: toDshParameters(tool.parameters),
      output: {
        schema: { type: "object", additionalProperties: true },
        render: (_input, out) => {
          if (out && typeof out === "object" && Array.isArray(out._dshImageRefs) && out._dshImageRefs.length > 0) {
            const { _dshImageRefs, ...rest } = out;
            return [
              { type: "text", text: JSON.stringify(rest, null, 2) },
              ..._dshImageRefs.map((attachment) => ({ type: "image", attachment })),
            ];
          }
          return [{ type: "text", text: JSON.stringify(out, null, 2) }];
        },
      },
      async execute(args, execCtx) {
        const sidRaw = execCtx?.agent?.session?.id ?? execCtx?.sessionId;
        const sid = typeof sidRaw === "string" && sidRaw.trim() ? sidRaw.trim() : undefined;
        const cwd =
          execCtx?.agent?.session?.cwd ??
          execCtx?.agent?.session?.header?.cwd ??
          execCtx?.cwd;
        const pool = getPool();
        const entry = pool.resolveEntry({
          sessionId: sid,
          ...(!pool.hasSessionBinding?.(sid) && typeof cwd === "string" && cwd.trim() ? { workspaceDir: cwd.trim() } : {}),
        });
        const k = entry.loader.getKernel();
        const boundRole = sid && typeof k?.resolveRoleForSession === "function" ? k.resolveRoleForSession(sid) : undefined;
        const cachedRoleId = !boundRole && sid ? sessionRoleCache.get(sid) : undefined;
        const preset =
          execCtx?.agent?.session?.header?.agentPreset ??
          execCtx?.agent?.session?.header?.preset ??
          execCtx?.agentPreset;
        if (sid && (!boundRole || boundRole.category === "coordinator") && !cachedRoleId) {
          setLastHostSessionId(sid);
        }
        const validPreset =
          typeof preset === "string" && /^(coordinator|worker|qa)(\.[a-z0-9_-]+)?$/i.test(preset.trim())
            ? preset.trim()
            : undefined;
        const effectiveRole = boundRole?.category ?? cachedRoleId ?? validPreset ?? "coordinator";
        const effectiveRoleId = boundRole?.id ?? cachedRoleId;
        const rawData = await entry.loader.callTool(slot.tool.name, args ?? {}, {
          actor: sid ?? "dsh",
          role: effectiveRole,
          ...(effectiveRoleId ? { roleId: effectiveRoleId } : {}),
          ...(sid ? { sessionId: sid } : {}),
          ...(typeof cwd === "string" && cwd.trim() ? { cwd: cwd.trim() } : {}),
        });
        const { cleanData, validImages } = sanitizeImageOutput(rawData);
        let dshImageRefs;
        if (validImages.length > 0) {
          const attachmentsSvc = resolveAttachmentsService();
          if (typeof attachmentsSvc?.saveImages === "function") {
            try {
              const saved = await attachmentsSvc.saveImages(
                validImages.map((img, idx) => ({
                  data: new Uint8Array(Buffer.from(img.base64, "base64")),
                  mediaType: img.mimeType,
                  name: `wb-python-${idx + 1}`,
                })),
              );
              if (Array.isArray(saved) && saved.length > 0) dshImageRefs = saved;
            } catch { /* best-effort image persistence */ }
          }
        }
        return dshImageRefs ? { ok: true, data: cleanData, _dshImageRefs: dshImageRefs } : { ok: true, data: cleanData };
      },
    });
    const dispose = toolsSvc.register(def);
    slot.def = def;
    slot.dispose = typeof dispose === "function" ? dispose : undefined;
    toolStore.set(tool.name, slot);
  }

  function syncHostTools(kernel) {
    if (!defineToolFn || !toolsSvc || typeof toolsSvc.register !== "function" || !kernel) return;
    const activeTools = kernel.getChassis().getTools();
    const activeNames = new Set(activeTools.map((t) => t.name));
    for (const [tname, entry] of [...toolStore.entries()]) {
      if (!activeNames.has(tname)) {
        try { entry.dispose?.(); } catch { /* ignore */ }
        toolStore.delete(tname);
      }
    }
    for (const t of activeTools) registerOneHostTool(t);
  }

  function hasPendingRemoteInteraction(sid) {
    const mirror = getApprovalsMirror();
    for (const item of mirror.values()) {
      if (item && item.sessionId === sid && item.status === "pending") return true;
    }
    try {
      const regList = globalThis[REMOTE_APPROVAL_REGISTRY_KEY]?.list?.(undefined, { includeCoordinatorTriage: true });
      if (Array.isArray(regList) && regList.some((item) => item?.sessionId === sid)) return true;
    } catch { /* ignore */ }
    const gw = resolveTypertGateway();
    if (gw && typeof gw.getPendingRemoteEvents === "function") {
      try {
        const raw = gw.getPendingRemoteEvents(sid);
        const list = Array.isArray(raw)
          ? raw
          : raw && typeof raw[Symbol.iterator] === "function"
            ? [...raw]
            : raw && typeof raw === "object"
              ? Object.values(raw)
              : [];
        for (const ev of list) {
          if (!ev || typeof ev !== "object") continue;
          const evSid = String(ev.sessionId ?? ev.agent?.session?.id ?? ev.data?.sessionId ?? "").trim();
          if (evSid && evSid !== sid) continue;
          if (!evSid && ev.sessionId !== undefined) continue;
          const kind = String(ev.type ?? ev.event ?? ev.kind ?? ev.method ?? "");
          if (
            kind === "approval/request" ||
            kind === "user-questions/request" ||
            kind.includes("approval") ||
            kind.includes("user-questions")
          ) {
            return true;
          }
        }
      } catch { /* ignore */ }
    }
    return false;
  }

  function getHostSessionTurnState(sessionId) {
    const sid = typeof sessionId === "string" ? sessionId.trim() : "";
    if (!sid) return "unknown";
    if (hasPendingRemoteInteraction(sid)) return "awaiting_approval";
    const agentsSvc = resolveAgentsService();
    const approvalSvc = resolveApprovalService();
    if (!agentsSvc || typeof agentsSvc.list !== "function" || !approvalSvc || typeof approvalSvc.approvalStateOf !== "function") {
      return "unknown";
    }
    let list = [];
    try { list = agentsSvc.list(); } catch { return "unknown"; }
    if (!Array.isArray(list)) return "unknown";
    const agent = list.find((a) => a?.session?.id === sid);
    if (!agent?.session) return "unknown";
    const turnOpen = approvalSvc.approvalStateOf(agent.session)?.turnOpen;
    if (turnOpen === true) return "running";
    if (turnOpen === false) return "idle";
    return "unknown";
  }

  function countBusyHostSessions() {
    const agentsSvc = resolveAgentsService();
    const approvalSvc = resolveApprovalService();
    if (!agentsSvc || typeof agentsSvc.list !== "function" || !approvalSvc || typeof approvalSvc.approvalStateOf !== "function") {
      return 0;
    }
    let list = [];
    try { list = agentsSvc.list(); } catch { return 0; }
    if (!Array.isArray(list)) return 0;
    let busy = 0;
    for (const agent of list) {
      try {
        if (agent?.session && approvalSvc.approvalStateOf(agent.session)?.turnOpen === true) {
          busy += 1;
        }
      } catch { /* ignore */ }
    }
    return busy;
  }

  function probeRoleConfinement() {
    const svc = resolveToolsService() ?? toolsSvc;
    const hasRestrict = typeof svc?.restrict === "function";
    const hasGetAll = typeof svc?.getAll === "function";
    const hasView = typeof svc?.view === "function";
    const listApi = hasGetAll ? "getAll" : hasView ? "view" : "none";
    let knownToolsCount = 0;
    if (hasGetAll) {
      try {
        const all = svc.getAll();
        if (all) knownToolsCount = [...all].length;
      } catch { /* ignore */ }
    } else if (hasView) {
      try {
        const v = svc.view(ctx);
        if (v?.restrictableNames) knownToolsCount = [...v.restrictableNames].length;
      } catch { /* ignore */ }
    }
    return {
      ok: hasRestrict && (hasGetAll || hasView),
      restrictReady: hasRestrict,
      listApi,
      knownToolsCount,
      confinedCount,
      ...(lastConfinementAt ? { lastConfinementAt, lastConfinementDenied } : {}),
    };
  }

  return {
    resolveLlmService,
    resolveAttachmentsService,
    resolveSessionController,
    resolveModelController,
    probeRoleConfinement,
    listLiveSessions,
    findLiveAgent,
    applyConfinementOnce,
    confineAgentWhenReady,
    confineAlreadyLiveBoundAgents,
    requestHostApproval,
    handleNativeApprovalRequest,
    getHostSessionTurnState,
    countBusyHostSessions,
    disposeHostLlmAdapters,
    syncHostLlmAdapters,
    registerOneHostTool,
    syncHostTools,
    getLastLlmSyncErrors: () => lastLlmSyncErrors,
  };
}
