/**
 * Hot-pluggable first-class organs assembly (`project-team`, `war-room`,
 * `adaptive-swarm`, `workflow-loop`), unified `invokeOrganCall` dispatcher,
 * and `POST /api/exoskeleton/organ/call` route (`daemon/server-organ-dispatcher.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { normalizeWorkspaceKey } from "../loader/workspace-pool.js";
import { createAdaptiveSwarmOrgan } from "../organs/adaptive-swarm.mjs";
import { createProjectTeamOrgan, teamReadOnly } from "../organs/project-team.mjs";
import { createWarRoomOrgan } from "../organs/war-room.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";
import {
  API_PREFIX,
  checkLocalDaemonAccess,
  postLocalCommand,
  readJsonBody,
  sendJson,
} from "./server-helpers.mjs";

const READ_ONLY_ORGAN_ACTIONS = new Set([
  "help",
  "status",
  "list",
  "toc",
  "list_definitions",
  "list_runs",
  "snapshot",
  "plan_tier",
  "best_of_n",
  "stop_all",
]);

const TEAM_NO_SESSION_REQUIRED_ACTIONS = new Set([
  "discover",
  "help",
  "status",
  "resume",
  "history",
  "state",
  "request_status",
  "seat_receipt",
  "report_devices",
]);

const WB_PLAN_FLAT_KEYS = [
  "title", "content", "summary", "overview", "principles", "sectionId", "id", "nodeId", "parentId",
  "topic", "node", "draftId", "mode", "text", "whyChanged", "reason",
  "previewHtml", "previewLabel", "previewVersionId", "previewBindings", "draftNote",
  "autoShow", "autoSwitch", "html", "filePath", "versionId", "label", "kind", "items",
];

/**
 * Assemble the four hot-pluggable first-class organs and wire safety abort hooks.
 */
export function createHotOrgansRegistry(ctx) {
  const {
    exoHome,
    version,
    getOrigin,
    getPool,
    getInitialWorkspaceDir,
    resolveWorkspaceEntry,
    cortex,
    safety,
    getPolicyRules,
    getReviewAndGuard,
    getProjectRoom,
    getMobileRelay,
    getSessionRelay,
    projectAccess,
    dispatchInternalGetJson,
    dispatchInternalPostJson,
    emitDaemonEvent,
  } = ctx;

  const warRoomOrgan = createWarRoomOrgan({
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
  });

  const adaptiveSwarmOrgan = createAdaptiveSwarmOrgan({
    exoHome,
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
    getConcurrencyCap: () => safety.computeConcurrencyCap(),
  });

  const workflowLoopOrgan = createWorkflowLoopOrgan({
    exoHome,
    getWorkspaceDir: () => getPool()?.getActiveWorkspaceDir?.() || getInitialWorkspaceDir(),
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
    dispatchBorrow: async (borrowBody) => (await dispatchInternalPostJson(`${API_PREFIX}/bus/borrow`, borrowBody)).data,
    openHumanGate: async ({ workspaceDir, topic, question, options, actor, ticketId, runId, workflowId, artifactVersion }) => {
      const targetWs = typeof workspaceDir === "string" && workspaceDir.trim() ? workspaceDir.trim() : "";
      const resolved = targetWs
        ? await resolveWorkspaceEntry({ workspaceDir: targetWs })
        : { ok: true, kernel: getPool()?.primary?.loader?.getKernel?.() };
      if (!resolved?.ok || !resolved.kernel) {
        throw new Error(resolved?.error || `无法定位目标工作区以发起待决问题：${targetWs || "(primary)"}`);
      }
      return resolved.kernel.handleTool(
        "wb_ticket",
        {
          action: "defer",
          topic,
          question,
          options,
          ...(ticketId ? { ticketId } : {}),
          ...(runId ? { runId } : {}),
          ...(workflowId ? { workflowId } : {}),
          ...(artifactVersion ? { artifactVersion } : {}),
        },
        { actor: actor || "workflow-loop", role: "coordinator" },
      );
    },
    resolveHumanGate: async ({ workspaceDir, questionId, answer, actor, override }) => {
      const targetWs = typeof workspaceDir === "string" && workspaceDir.trim() ? workspaceDir.trim() : "";
      const resolved = targetWs
        ? await resolveWorkspaceEntry({ workspaceDir: targetWs })
        : { ok: true, kernel: getPool()?.primary?.loader?.getKernel?.() };
      if (!resolved?.ok || !resolved.kernel) {
        throw new Error(resolved?.error || `无法定位目标工作区以裁决问题：${targetWs || "(primary)"}`);
      }
      return resolved.kernel.handleTool(
        "wb_ticket",
        { action: "resolve_question", questionId, answer, ...(override ? { override: true } : {}) },
        { actor: actor || "human", role: "coordinator" },
      );
    },
    writeMemory: (memOpts) => cortex.propose(memOpts),
  });

  // Resolving an explicit path may mount it. A save must check membership
  // before resolution so an old baseline cannot itself open a new project.
  const isArtifactWorkspaceOpen = (dir) =>
    typeof dir === "string" && Boolean(dir.trim())
    && getPool().listWorkspaces().some((w) => normalizeWorkspaceKey(w) === normalizeWorkspaceKey(dir));

  const projectTeamOrgan = createProjectTeamOrgan({
    allowAssist: (dir) => getPolicyRules()?.checkAction({ project: basename(dir), provider: "antigravity" })?.allowed === true,
    war: warRoomOrgan,
    artifact: (action, args, author) => {
      const rg = getReviewAndGuard();
      if (action === "artifact_track") return rg.trackArtifact({ ...args, actor: author });
      if (action === "artifact_check") return rg.checkArtifactGuard(args);
      return rg.writeArtifact(args, author);
    },
    projectAccess,
    room: (input, roomCtx) => getProjectRoom().run(input, roomCtx),
    report: (input, source) => getMobileRelay().reportDesk(input, source),
    version,
    getOrigin,
    get: (path) => dispatchInternalGetJson(path),
    emit: emitDaemonEvent,
    getRelay: getSessionRelay,
    allowWrite: () => safety.checkExecutionAllowed({ readOnly: false }),
  });

  const hotOrgans = new Map([
    [projectTeamOrgan.meta.id, projectTeamOrgan],
    [warRoomOrgan.meta.id, warRoomOrgan],
    [adaptiveSwarmOrgan.meta.id, adaptiveSwarmOrgan],
    [workflowLoopOrgan.meta.id, workflowLoopOrgan],
  ]);

  safety.registerAbortHook("war-room", ({ reason }) => warRoomOrgan.stopAll(reason));
  safety.registerAbortHook("adaptive-swarm", ({ reason }) => adaptiveSwarmOrgan.stopAll(reason));
  safety.registerAbortHook("workflow-loop", ({ reason }) => workflowLoopOrgan.stopAll(reason));

  return {
    warRoomOrgan,
    adaptiveSwarmOrgan,
    workflowLoopOrgan,
    projectTeamOrgan,
    hotOrgans,
    isArtifactWorkspaceOpen,
    dispose() {
      try { adaptiveSwarmOrgan.cleanupAll(); } catch { /* ignore */ }
    },
  };
}

/**
 * Create unified organ call dispatcher (`invokeOrganCall`) routing across:
 *   0. Hot-pluggable organs (`project-team`, `war-room`, `adaptive-swarm`, `workflow-loop`)
 *   1. Mounted kernel tools / parts
 *   2. Cross-host borrow bus
 *   2.5 Registered local loopback extension slots (`slot: "organ" | "tool"`)
 */
export function createOrganDispatcher(ctx) {
  const {
    organsRegistry,
    resolveWorkspaceEntry,
    invokeKernelToolWithShortcuts,
    getSafety,
    getPolicyRules,
    getSessionRelay,
    getExtensionSlots,
    snapshotShells,
    dispatchInternalPostJson,
    emitDaemonEvent,
  } = ctx;

  const {
    warRoomOrgan,
    adaptiveSwarmOrgan,
    workflowLoopOrgan,
    projectTeamOrgan,
    hotOrgans,
    isArtifactWorkspaceOpen,
  } = organsRegistry;

  async function resolveUniqueActiveAntigravityRootSession(workspaceDir) {
    const sessionRelay = getSessionRelay();
    if (typeof sessionRelay?.listAllSessions !== "function") {
      return { ok: true, sessionId: "" };
    }
    const targetWsKey = workspaceDir ? normalizeWorkspaceKey(workspaceDir) : "";
    const collectRootCandidates = (rows, requireWsMatch) => {
      const seen = new Set();
      const out = [];
      for (const s of Array.isArray(rows) ? rows : []) {
        if (!s || s.hostId !== "antigravity") continue;
        if (s.archived === true || s.metadata?.parentConversationId || s.parentConversationId || s.isSubagent) continue;
        const sid = typeof (s.sessionId || s.id) === "string" ? String(s.sessionId || s.id).trim() : "";
        if (!sid || seen.has(sid)) continue;
        const rowWs = typeof (s.workspaceDir || s.cwd) === "string" ? String(s.workspaceDir || s.cwd).trim() : "";
        if (requireWsMatch && (!targetWsKey || !rowWs || normalizeWorkspaceKey(rowWs) !== targetWsKey)) continue;
        seen.add(sid);
        const updatedMs = Number.isFinite(Date.parse(s.updatedAt || "")) ? Date.parse(s.updatedAt) : 0;
        const runState = String(s.runState || "").trim().toUpperCase();
        out.push({
          id: sid,
          title: typeof s.title === "string" ? s.title : "",
          runState,
          updatedMs,
          wsKey: rowWs ? normalizeWorkspaceKey(rowWs) : "",
        });
      }
      return out;
    };
    const pickMostActive = (list) => {
      if (!Array.isArray(list) || list.length === 0) return null;
      return list
        .map((c, idx) => ({ c, idx }))
        .sort((a, b) => {
          const ar = a.c.runState === "RUN_STATE_RUNNING" ? 1 : 0;
          const br = b.c.runState === "RUN_STATE_RUNNING" ? 1 : 0;
          if (ar !== br) return br - ar;
          if (a.c.updatedMs !== b.c.updatedMs) return b.c.updatedMs - a.c.updatedMs;
          return a.idx - b.idx;
        })[0].c;
    };

    // 1. Prefer the most recently active root session bound to the same workspace.
    if (targetWsKey) {
      let wsListed;
      try {
        wsListed = await sessionRelay.listAllSessions({ hostId: "antigravity", workspaceDir });
      } catch {
        wsListed = null;
      }
      const wsCandidates = collectRootCandidates(wsListed?.sessions, true);
      const bestWs = pickMostActive(wsCandidates);
      if (bestWs) return { ok: true, sessionId: bestWs.id };
    }

    // 2. Fallback: project timeline recent Antigravity participant -> global most recently active.
    let globalListed;
    try {
      globalListed = await sessionRelay.listAllSessions({ hostId: "antigravity" });
    } catch {
      return { ok: true, sessionId: "" };
    }
    const allGlobal = collectRootCandidates(globalListed?.sessions, false);
    if (allGlobal.length === 0) {
      return { ok: true, sessionId: "" };
    }
    if (workspaceDir) {
      try {
        const tlPath = join(workspaceDir, ".workbench", "timeline.jsonl");
        if (existsSync(tlPath)) {
          const lines = readFileSync(tlPath, "utf8").split(/\r?\n/).filter(Boolean).slice(-250);
          const candidateById = new Map(allGlobal.map((c) => [c.id, c]));
          for (let i = lines.length - 1; i >= 0; i -= 1) {
            try {
              const ev = JSON.parse(lines[i]);
              if (ev?.actor !== "antigravity") continue;
              const psid = ev?.data?.participantSessionId || ev?.data?.sessionId;
              if (typeof psid === "string" && candidateById.has(psid.trim())) {
                return { ok: true, sessionId: psid.trim() };
              }
            } catch { /* ignore malformed line */ }
          }
        }
      } catch { /* fallback to global most active below */ }
    }
    const compatible = targetWsKey
      ? allGlobal.filter((c) => !c.wsKey || c.wsKey === targetWsKey)
      : allGlobal;
    const bestGlobal = pickMostActive(compatible.length > 0 ? compatible : allGlobal);
    return { ok: true, sessionId: bestGlobal ? bestGlobal.id : "" };
  }

  async function invokeOrganCall(input = {}) {
    const organId = typeof input.organId === "string" ? input.organId.trim() : "";
    const action = typeof input.action === "string" ? input.action.trim() : "";
    const rawArgs = input.args && typeof input.args === "object" && !Array.isArray(input.args)
      ? input.args
      : (input.payload && typeof input.payload === "object" && !Array.isArray(input.payload) ? input.payload : {});
    const args = { ...rawArgs };
    if (!organId) return { ok: false, reason: "invalid_organ_id", error: "请提供非空的 organId（零件 ID、工具名或总线能力 ID）" };
    if (organId === "wb_plan") {
      for (const k of WB_PLAN_FLAT_KEYS) {
        if (input[k] !== undefined && args[k] === undefined) {
          args[k] = input[k];
        }
      }
      if (input.previewOp !== undefined && args.op === undefined) {
        args.op = input.previewOp;
      }
    }

    const wsHint = {
      ...(typeof input.workspaceDir === "string" && input.workspaceDir.trim() ? { workspaceDir: input.workspaceDir.trim() } : {}),
      ...(typeof input.sessionId === "string" && input.sessionId.trim() ? { sessionId: input.sessionId.trim() } : {}),
    };
    const scopedOrgan = [workflowLoopOrgan, warRoomOrgan, adaptiveSwarmOrgan].some((organ) => organId === organ.meta.id);
    if (organId === projectTeamOrgan.meta.id && action === "artifact_write" && !isArtifactWorkspaceOpen(wsHint.workspaceDir)) {
      const artifact = {
        ok: false,
        written: false,
        overwriteBlocked: true,
        reason: "artifact_workspace_not_open",
        error: "请先打开项目并核对现稿，保存不能自动打开其他工作区。written=false",
      };
      return { ...artifact, status: 403, organId, action, workspaceDir: wsHint.workspaceDir || "", data: { artifact } };
    }
    if (scopedOrgan && typeof args.workspaceDir === "string" && args.workspaceDir.trim()) {
      const nested = args.workspaceDir.trim();
      if (wsHint.workspaceDir && normalizeWorkspaceKey(wsHint.workspaceDir) !== normalizeWorkspaceKey(nested)) {
        return {
          ok: false,
          blocked: true,
          status: 409,
          reason: "workspace_conflict",
          organId,
          error: "外层 workspaceDir 和 args.workspaceDir 指向不同项目，请核对后重试。",
        };
      }
      wsHint.workspaceDir = nested;
    }
    const resolvedWs = await resolveWorkspaceEntry(wsHint);
    if (!resolvedWs.ok) {
      return {
        ok: false,
        status: resolvedWs.status,
        reason: resolvedWs.reason,
        organId,
        error: resolvedWs.error,
      };
    }

    const effectiveAction = action || (hotOrgans.has(organId) ? "status" : "");
    const isTeam = organId === projectTeamOrgan.meta.id;
    const isReadOnly = isTeam
      ? teamReadOnly.has(effectiveAction)
      : input.idempotent === true || READ_ONLY_ORGAN_ACTIONS.has(effectiveAction.toLowerCase());
    const safety = getSafety();
    if (safety) {
      const gate = safety.checkExecutionAllowed({ readOnly: isReadOnly });
      if (!gate.allowed) {
        return {
          ok: false,
          blocked: true,
          reason: gate.reason,
          organId,
          action: effectiveAction || undefined,
          workspaceDir: resolvedWs.workspaceDir,
          error: gate.message,
        };
      }
    }

    // 0. Hot-pluggable first-class organs (`project-team`, `war-room`, `adaptive-swarm`, `workflow-loop`)
    const hotOrgan = hotOrgans.get(organId);
    if (hotOrgan) {
      let effectiveSessionId = wsHint.sessionId;
      if (
        isTeam
        && input.actor === "antigravity"
        && !effectiveSessionId
        && resolvedWs.workspaceDir
        && effectiveAction
        && !TEAM_NO_SESSION_REQUIRED_ACTIONS.has(effectiveAction)
      ) {
        const autoSid = await resolveUniqueActiveAntigravityRootSession(resolvedWs.workspaceDir);
        if (!autoSid.ok) {
          return {
            ok: false,
            status: autoSid.status || 409,
            reason: autoSid.reason || "ambiguous_active_session",
            workspaceDir: resolvedWs.workspaceDir,
            organId,
            action: effectiveAction,
            candidateSessionIds: autoSid.candidateSessionIds || [],
            error: autoSid.error,
          };
        }
        if (autoSid.sessionId) effectiveSessionId = autoSid.sessionId;
      }
      const organArgs = scopedOrgan || (!isTeam && wsHint.workspaceDir && args.workspaceDir === undefined)
        ? { ...args, workspaceDir: resolvedWs.workspaceDir }
        : { ...args };
      if (
        isTeam
        && Object.prototype.hasOwnProperty.call(organArgs, "action")
        && typeof organArgs.action === "string"
        && organArgs.action.trim().toLowerCase() === effectiveAction.toLowerCase()
      ) {
        delete organArgs.action;
      }
      let data;
      try {
        data = await hotOrgan.invoke(effectiveAction, organArgs, isTeam ? {
          workspaceDir: resolvedWs.workspaceDir,
          requestedWs: wsHint.workspaceDir,
          kernel: resolvedWs.kernel,
          actor: input.actor || "mcp-http",
          sessionId: effectiveSessionId,
        } : undefined);
      } catch (err) {
        if (!isTeam) throw err;
        return {
          ok: false,
          reason: "project_team_declined",
          status: 409,
          workspaceDir: resolvedWs.workspaceDir,
          organId,
          action: effectiveAction,
          error: err instanceof Error ? err.message : String(err),
        };
      }
      return {
        ok: data?.ok !== false,
        via: "hot_organ",
        organId,
        action: effectiveAction,
        workspaceDir: resolvedWs.workspaceDir,
        data,
        ...(data?.blocked ? { blocked: true } : {}),
        ...(data?.reason ? { reason: data.reason } : {}),
        ...(data?.ok === false && data?.error ? { error: data.error } : {}),
      };
    }

    // 1. Try mounted kernel tool directly or via mounted part -> provided tool
    const kernel = resolvedWs.kernel;
    if (kernel && typeof kernel.handleTool === "function") {
      const stateSnap = typeof kernel.getState === "function" ? kernel.getState() : null;
      const mountedTools = Array.isArray(stateSnap?.tools) ? stateSnap.tools : [];
      const mountedParts = Array.isArray(stateSnap?.parts) ? stateSnap.parts : [];
      let targetToolName = mountedTools.some((t) => t?.name === organId) ? organId : "";
      if (!targetToolName) {
        const matchedPart = mountedParts.find((p) => p?.id === organId && p.enabled !== false && p.status !== "disabled");
        if (matchedPart) {
          const provTools = (Array.isArray(matchedPart.provides) ? matchedPart.provides : [])
            .filter((x) => typeof x === "string" && x.startsWith("tool:"))
            .map((x) => x.slice(5));
          if (action && provTools.includes(action)) targetToolName = action;
          else if (provTools.length > 0) targetToolName = provTools[0];
        }
      }
      if (targetToolName) {
        const toolArgs = { ...args };
        if (action && action !== targetToolName && toolArgs.action === undefined && toolArgs.op === undefined) {
          toolArgs.action = action;
          toolArgs.op = action;
        }
        const resolvedActor = typeof input.actor === "string" && input.actor.trim()
          ? input.actor.trim()
          : (typeof toolArgs.actor === "string" && toolArgs.actor.trim() ? toolArgs.actor.trim() : "exo_organ");
        const toolMeta = mountedTools.find((t) => t?.name === targetToolName);
        const toolRoles = Array.isArray(toolMeta?.roles) ? toolMeta.roles : [];
        const explicitRole = typeof input.role === "string" && input.role.trim()
          ? input.role.trim()
          : (typeof toolArgs.role === "string" && toolArgs.role.trim() ? toolArgs.role.trim() : "");
        const resolvedRole = explicitRole || (toolRoles.length > 0 && !toolRoles.includes("coordinator") ? String(toolRoles[0]) : "coordinator");
        const data = await invokeKernelToolWithShortcuts(kernel, resolvedWs.workspaceDir, targetToolName, toolArgs, {
          actor: resolvedActor,
          role: resolvedRole,
          ...(wsHint.sessionId ? { sessionId: wsHint.sessionId } : {}),
        });
        return {
          ok: data?.ok !== false,
          via: "kernel_organ",
          organId,
          toolName: targetToolName,
          action: action || undefined,
          workspaceDir: resolvedWs.workspaceDir,
          data,
        };
      }
    }

    // 2. Fall back to cross-host / external organ borrow bus (matches capability ID or targetHostId)
    const policyRules = getPolicyRules();
    const extPolicyCheck = () => {
      if (!policyRules || input.bypassPolicy === true) return null;
      const wsName = resolvedWs.workspaceDir ? resolvedWs.workspaceDir.split(/[\\/]+/).filter(Boolean).pop() || "" : "";
      const pol = policyRules.checkAction({
        project: typeof input.project === "string" && input.project.trim() ? input.project.trim() : wsName,
        provider: organId,
        extraCost: input.extraCost === true || args.extraCost === true,
        estimatedCost: typeof input.estimatedCost === "number" ? input.estimatedCost : (typeof args.estimatedCost === "number" ? args.estimatedCost : undefined),
        priceUnknown: input.priceUnknown === true || args.priceUnknown === true,
        isExternalShare: input.isExternalShare === true || args.isExternalShare === true,
        model: typeof args.model === "string" ? args.model : "",
      });
      if (pol && pol.allowed === false) {
        emitDaemonEvent("policy.blocked", {
          channel: "organ_call",
          organId,
          action: effectiveAction || undefined,
          reason: pol.reason,
          at: new Date().toISOString(),
        });
        return {
          ok: false,
          status: 403,
          blocked: true,
          blockedByPolicy: true,
          reason: pol.reason,
          ...(pol.ruleId ? { ruleId: pol.ruleId } : {}),
          organId,
          action: effectiveAction || undefined,
          workspaceDir: resolvedWs.workspaceDir,
          error: pol.message,
          message: pol.message,
        };
      }
      return null;
    };

    const connected = snapshotShells().connectedShells;
    const matchedHost = connected.find((s) => s.hostId === organId);
    const hasCap = connected.some((s) => Array.isArray(s.provides) && s.provides.some((p) => p?.id === organId));
    if (matchedHost || hasCap) {
      const blockedByPol = extPolicyCheck();
      if (blockedByPol) return blockedByPol;
      const borrowBody = {
        ...(hasCap ? { capability: organId } : { targetHostId: organId }),
        ...(action ? { action } : {}),
        args,
        ...(typeof input.task === "string" && input.task.trim() ? { task: input.task.trim() } : (action ? { task: action } : {})),
        ...(input.idempotent === true ? { idempotent: true } : {}),
        ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
        fromHost: "exo_organ",
      };
      const borrowed = await dispatchInternalPostJson(`${API_PREFIX}/bus/borrow`, borrowBody);
      const d = borrowed.data || {};
      return { ...d, via: "borrow_bus", organId, action: action || undefined, workspaceDir: resolvedWs.workspaceDir };
    }

    // 2.5. Try user/3rd-party registered local loopback extension (`slot: "organ" | "tool"`)
    const extensionSlots = getExtensionSlots();
    const extList = extensionSlots ? extensionSlots.listExtensions().extensions : [];
    const matchedExt = extList.find((e) => e && (e.id === organId || (Array.isArray(e.capabilities) && e.capabilities.includes(organId))) && e.endpoint);
    if (matchedExt) {
      const blockedByPol = extPolicyCheck();
      if (blockedByPol) return blockedByPol;
      const rpcRes = await postLocalCommand(
        matchedExt.endpoint,
        {
          extensionId: matchedExt.id,
          action: action || "run",
          args,
          workspaceDir: resolvedWs.workspaceDir,
          fromHost: "exo_organ",
        },
        "",
        typeof input.timeoutMs === "number" ? Math.min(45_000, Math.max(2000, input.timeoutMs)) : 15_000,
      );
      const d = rpcRes.data && typeof rpcRes.data === "object" ? rpcRes.data : { raw: rpcRes.data };
      return {
        ok: rpcRes.status >= 200 && rpcRes.status < 300 && d.ok !== false,
        via: "extension_slot",
        organId: matchedExt.id,
        extensionName: matchedExt.name,
        maturity: matchedExt.maturity,
        action: action || "run",
        workspaceDir: resolvedWs.workspaceDir,
        data: d,
        ...(d.reply ? { reply: d.reply } : {}),
        ...(d.error ? { error: d.error } : {}),
      };
    }

    return {
      ok: false,
      reason: "organ_not_found",
      organId,
      workspaceDir: resolvedWs.workspaceDir,
      error: `未找到已挂载的扩展器官或总线能力：${organId}`,
    };
  }

  return {
    resolveUniqueActiveAntigravityRootSession,
    invokeOrganCall,
  };
}

/**
 * Mount `POST /api/exoskeleton/organ/call`.
 */
export function mountOrganCallRoute(webServer, { invokeOrganCall }) {
  const dispose = webServer.register({
    kind: "exact",
    path: "/api/exoskeleton/organ/call",
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "POST") {
        res.setHeader("allow", "POST");
        sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      try {
        const result = await invokeOrganCall(body);
        const status = result.reason === "invalid_organ_id"
          ? 400
          : (result.ok === false && typeof result.status === "number" ? result.status : 200);
        sendJson(res, status, result);
      } catch (err) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    },
  });
  return { dispose };
}
