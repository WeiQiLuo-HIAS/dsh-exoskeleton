/**
 * Hot-pluggable first-class organs assembly (`project-team`, `war-room`,
 * `adaptive-swarm`, `workflow-loop`), unified `invokeOrganCall` dispatcher,
 * and `POST /api/exoskeleton/organ/call` route (`daemon/server-organ-dispatcher.mjs`).
 */
import { randomUUID } from "node:crypto";
import { invokeThought } from "./thought-routes.mjs";
import { extensionCanInvokeAiTool } from "./extension-slots.mjs";
import { basename } from "node:path";
import { normalizeWorkspaceKey } from "../loader/workspace-pool.js";
import { createAdaptiveSwarmOrgan } from "../organs/adaptive-swarm.mjs";
import { createProjectTeamOrgan, teamReadOnly } from "../organs/project-team.mjs";
import { createWarRoomOrgan } from "../organs/war-room.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";
import {
  API_PREFIX,
  checkLocalDaemonAccess,
  headerValue,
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

const SESSION_HELP = "请在原会话用 project-team.status 查看 projectAccess.client，按项目绝对目录运行该客户端的 resume，核对 alignmentScope=session。不要手填会话号。";

const WB_PLAN_FLAT_KEYS = [
  "title", "content", "summary", "overview", "principles", "sectionId", "id", "nodeId", "parentId",
  "topic", "node", "draftId", "draftIds", "all", "beforeIso", "mode", "text", "whyChanged", "reason",
  "previewHtml", "previewLabel", "previewVersionId", "previewBindings", "draftNote",
  "autoShow", "autoSwitch", "html", "filePath", "versionId", "versionIds",
  "keepVersionIds", "keepLatest", "dedupeByLabel", "includeApproved", "replaceSameLabel",
  "label", "kind", "items", "requestId",
];

const WB_TICKET_FLAT_KEYS = [
  "ticketId", "ticketIds", "columns", "olderThanIso", "supersededBy", "reason",
  "nodeId", "title", "task", "goal", "verifyHint", "roleId", "extraNote", "reuseFrom",
  "hold", "executionMode", "urgent", "skipQa", "tier", "dependsOn",
  "autoReworkOnFail", "maxReworkRounds", "autoContinueOnPass", "requireHumanDecision",
  "prefix", "text", "topic", "question", "options", "questionId", "answer", "override",
  "artifactVersion", "currentArtifactVersion", "confirmVersionChange",
  "batches", "batchId", "status", "artifactPath", "note", "requestId",
];

const WB_SUBMIT_FLAT_KEYS = [
  "ticketId", "usageGuide", "deliveryVersion", "deliverables", "dispatchStatus", "actor",
];

const WB_REVIEW_FLAT_KEYS = [
  "ticketId", "testedVersion", "verdict", "report", "environment", "operations",
  "blueprintCheck", "coveredScope", "uncoveredScope", "missingBlocks", "outsideScope", "actor", "evidence",
];

const TEAM_SWARM_FLAT_KEYS = [
  "roomId", "text", "alias", "mentions", "title", "status", "owner", "assignee", "reviewer", "branch", "blocked",
  "taskId", "url", "commitSha", "commit", "testedCommitSha", "untestedScope", "summary", "verdict", "note", "comment",
  "prId", "eventId", "requestId", "bindingId", "inviteUri", "displayName",
  "includeSessions", "hostId", "sessionId", "skipBind", "announce", "deliveryId",
];

function mergeFlatKeysStrict(input, args, keys) {
  for (const k of keys) {
    if (input[k] === undefined) continue;
    if (args[k] !== undefined && JSON.stringify(args[k]) !== JSON.stringify(input[k])) {
      throw new Error(`参数 ${k} 在顶层与 args 中同时提供且值不一致，请只保留一份。`);
    }
    if (args[k] === undefined) args[k] = input[k];
  }
}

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
      if (!rg) throw new Error("成品守卫模块尚未就绪，请稍后重试");
      if (action === "artifact_track") return rg.trackArtifact({ ...args, actor: author });
      if (action === "artifact_check") return rg.checkArtifactGuard(args);
      return rg.writeArtifact(args, author);
    },
    projectAccess,
    room: (input, roomCtx) => {
      const pr = getProjectRoom();
      if (!pr) throw new Error("项目群聊模块尚未就绪，请稍后重试");
      return pr.run(input, roomCtx);
    },
    report: (input, source) => {
      const mr = getMobileRelay();
      if (!mr) throw new Error("手机中转模块尚未就绪，请稍后重试");
      return mr.reportDesk(input, source);
    },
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
    writeIdempotency,
    resolveWorkspaceEntry,
    invokeKernelToolWithShortcuts,
    getSafety,
    getPolicyRules,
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

  async function invokeOrganCall(input = {}, internalOpts = {}) {
    const organId = typeof input.organId === "string" ? input.organId.trim() : "";
    const action = typeof input.action === "string" ? input.action.trim() : "";
    const rawArgs = input.args && typeof input.args === "object" && !Array.isArray(input.args)
      ? input.args
      : (input.payload && typeof input.payload === "object" && !Array.isArray(input.payload) ? input.payload : {});
    const args = { ...rawArgs };
    if (!organId) return { ok: false, reason: "invalid_organ_id", error: "请提供非空的 organId（零件 ID、工具名或总线能力 ID）" };
    // A discussion can start outside a mounted project. Keep the shell-bound
    // caller and skip project resolution, including its implicit active folder.
    if (organId === "thought") {
      // Tools always read as the original session. Anonymous browser access
      // to the owner's projection belongs only to the dedicated page route.
      const who = { hostId: input.actor, sessionId: input.sessionId };
      if (action !== "help" && (typeof who.hostId !== "string" || !who.hostId.trim() ||
          who.hostId.trim() === "mcp-http" || typeof who.sessionId !== "string" || !who.sessionId.trim())) {
        return {ok:false,status:403,organId,action,error:"请从原会话的「一起想想」入口读取或参与议题。"};
      }
      const data = await invokeThought(ctx.thoughts, {
        ...args, ...(input.workspaceDir ? {workspaceDir:input.workspaceDir} : {}), action,
      }, who);
      return {ok:data.ok,via:"hot_organ",organId,action,data,...(!data.ok?{error:data.error,status:data.httpStatus}:{} )};
    }
    if (organId === "team-swarm") {
      try {
        mergeFlatKeysStrict(input, args, TEAM_SWARM_FLAT_KEYS);
      } catch (e) {
        return { ok: false, status: 400, organId, action, reason: "arg_conflict", error: e instanceof Error ? e.message : String(e) };
      }
      const aliasMap = { read: "sync", reply: "ai_reply", send: "ai_reply", rooms: "list" };
      const rawAct = action || (typeof args.action === "string" ? args.action.trim() : "") || "list";
      const mappedAction = aliasMap[rawAct.toLowerCase()] || rawAct;
      const callerHostId = typeof input.actor === "string" && input.actor.trim() && input.actor.trim() !== "mcp-http"
        ? input.actor.trim()
        : "";
      const callerSessionId = typeof input.sessionId === "string" && input.sessionId.trim()
        ? input.sessionId.trim()
        : "";
      const aiWriteActions = new Set(["ai_reply", "task", "pr", "review", "ack", "ack_delivery"]);
      const idempotentEventActions = new Set(["ai_reply", "task", "pr", "review"]);
      let swarmReqId = "";
      if (idempotentEventActions.has(mappedAction)) {
        const explicitEv = typeof args.eventId === "string" && args.eventId.trim() ? args.eventId.trim() : "";
        const explicitReq = typeof args.requestId === "string" && args.requestId.trim() ? args.requestId.trim() : "";
        if (explicitEv && explicitReq && explicitEv !== explicitReq) {
          return { ok: false, status: 400, via: "hot_organ", organId, action: mappedAction, reason: "arg_conflict", error: "参数 eventId 与兼容别名 requestId 同时传入且值不一致，请只保留一份。" };
        }
        if (explicitEv) {
          swarmReqId = explicitEv;
        } else if (explicitReq) {
          swarmReqId = explicitReq;
        } else if (args.eventId === undefined && args.requestId === undefined) {
          swarmReqId = `swarm-${randomUUID().replace(/-/g, "").slice(0, 12)}`;
          args.requestId = swarmReqId;
        }
      }
      const body = {
        ...args,
        action: mappedAction,
        ...(aiWriteActions.has(mappedAction) ? { senderKind: "ai" } : {}),
        ...(callerHostId ? { callerHostId } : {}),
        ...(callerSessionId ? { callerSessionId } : {}),
        ...(typeof input.workspaceDir === "string" && input.workspaceDir.trim() && !args.workspaceDir ? { workspaceDir: input.workspaceDir.trim() } : {}),
      };
      const res = await dispatchInternalPostJson("/api/exoskeleton/team-swarm", body);
      const data = res?.data || {};
      if ((res?.status || 200) >= 400 || data.ok === false) {
        return {
          ok: false,
          status: res?.status || 400,
          via: "hot_organ",
          organId,
          action: mappedAction,
          error: data.error || "团队协作群调用失败",
          ...(swarmReqId ? { requestId: swarmReqId } : {}),
          data,
        };
      }
      const resolvedReqId = swarmReqId || (typeof data?.event?.eventId === "string" ? data.event.eventId : "");
      return {
        ok: true,
        via: "hot_organ",
        organId,
        action: mappedAction,
        ...(resolvedReqId ? { requestId: resolvedReqId } : {}),
        data,
      };
    }
    try {
      if (organId === "wb_plan") {
        mergeFlatKeysStrict(input, args, WB_PLAN_FLAT_KEYS);
        if (input.previewOp !== undefined && args.op === undefined) {
          args.op = input.previewOp;
        }
      }
      if (organId === "wb_ticket") mergeFlatKeysStrict(input, args, WB_TICKET_FLAT_KEYS);
      if (organId === "wb_submit") mergeFlatKeysStrict(input, args, WB_SUBMIT_FLAT_KEYS);
      if (organId === "wb_review") mergeFlatKeysStrict(input, args, WB_REVIEW_FLAT_KEYS);
    } catch (e) {
      return { ok: false, status: 400, organId, action, reason: "arg_conflict", error: e instanceof Error ? e.message : String(e) };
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
      // A host-level call stays host-scoped. Session lists and past activity identify possible recipients only.
      const organArgs = scopedOrgan || (!isTeam && wsHint.workspaceDir && args.workspaceDir === undefined)
        ? { ...args, workspaceDir: resolvedWs.workspaceDir }
        : { ...args };
      delete organArgs.__callerHostId;
      delete organArgs.__callerSessionId;
      if (organId === workflowLoopOrgan.meta.id && wsHint.sessionId) {
        const callerActor = typeof input.actor === "string" ? input.actor.trim() : "";
        organArgs.__callerHostId = callerActor || "antigravity";
        organArgs.__callerSessionId = wsHint.sessionId;
      }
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
          sessionId: wsHint.sessionId,
        } : undefined);
      } catch (err) {
        if (!isTeam) throw err;
        const message = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          reason: "project_team_declined",
          status: 409,
          workspaceDir: resolvedWs.workspaceDir,
          organId,
          action: effectiveAction,
          error: !wsHint.sessionId && message.includes("会话") ? message + " " + SESSION_HELP : message,
        };
      }
      if (isTeam && !wsHint.sessionId && data?.alignmentScope === "host" && ["status", "resume"].includes(effectiveAction)) {
        data = { ...data, sessionHint: SESSION_HELP };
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
        if (action && action !== targetToolName) {
          if (toolArgs.action === undefined && toolArgs.op === undefined) {
            toolArgs.action = action;
            toolArgs.op = action;
          } else if (toolArgs.action === undefined && targetToolName === "wb_plan") {
            toolArgs.action = action;
          }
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
        const actLow = String(toolArgs.action || action || "").trim().toLowerCase();
        const prevOpLow = String(toolArgs.op || toolArgs.previewOp || "").trim().toLowerCase();
        let guardedOpKey = "";
        if (targetToolName === "wb_plan" && ["cleanup_drafts", "discard_drafts", "discard_draft"].includes(actLow)) {
          guardedOpKey = actLow === "discard_draft" ? "plan.discard_draft" : "plan.cleanup_drafts";
        } else if (targetToolName === "wb_plan" && actLow === "preview" && ["remove", "prune"].includes(prevOpLow)) {
          guardedOpKey = `preview.${prevOpLow}`;
        } else if (targetToolName === "wb_ticket" && ["retire", "archive", "close"].includes(actLow)) {
          guardedOpKey = "ticket.retire";
        }
        const rawReqId = toolArgs.requestId !== undefined ? toolArgs.requestId : input.requestId;
        if (guardedOpKey && writeIdempotency && rawReqId !== undefined) {
          const { requestId: _ignoredReq, ...fpPayload } = toolArgs;
          const guarded = await writeIdempotency.execute({
            requestId: rawReqId,
            opKey: guardedOpKey,
            scopeKey: resolvedWs.workspaceDir,
            payload: fpPayload,
            run: async () => {
              const out = await invokeKernelToolWithShortcuts(kernel, resolvedWs.workspaceDir, targetToolName, toolArgs, {
                actor: resolvedActor,
                role: resolvedRole,
                ...(wsHint.sessionId ? { sessionId: wsHint.sessionId } : {}),
              });
              return out;
            },
          });
          if (!guarded.ok) {
            return {
              ok: false,
              status: guarded.status || 409,
              reason: guarded.reason || "request_id_rejected",
              organId,
              toolName: targetToolName,
              action: action || undefined,
              workspaceDir: resolvedWs.workspaceDir,
              ...(guarded.requestId ? { requestId: guarded.requestId } : {}),
              error: guarded.error || "原号保护拦截了重复写入。",
            };
          }
          return {
            ok: guarded.result?.ok !== false,
            via: "kernel_organ",
            organId,
            toolName: targetToolName,
            action: action || undefined,
            workspaceDir: resolvedWs.workspaceDir,
            requestId: guarded.requestId,
            ...(guarded.replay ? { replay: true } : {}),
            data: guarded.result,
          };
        }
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
    const allowTrustedPolicyBypass = Boolean(internalOpts && internalOpts.allowPolicyBypass === true);
    const extPolicyCheck = () => {
      if (!policyRules || (allowTrustedPolicyBypass && input.bypassPolicy === true)) return null;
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

    // 2.5. Try user/3rd-party registered local loopback extension (`slotTypes` includes `"ai_tool"` or legacy `slot: "organ" | "tool"`)
    const extensionSlots = getExtensionSlots();
    const extList = extensionSlots
      ? extensionSlots.listExtensions({ workspaceDir: resolvedWs.workspaceDir }).extensions
      : [];
    const matchedExt = extList.find((e) => extensionCanInvokeAiTool(e) && (e.id === organId || (Array.isArray(e.capabilities) && e.capabilities.includes(organId))));
    if (matchedExt) {
      const blockedByPol = extPolicyCheck();
      if (blockedByPol) return blockedByPol;
      let rpcRes;
      try {
        rpcRes = await postLocalCommand(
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
      } catch (err) {
        return {
          ok: false,
          via: "extension_slot",
          reason: "extension_unreachable",
          organId: matchedExt.id,
          extensionName: matchedExt.name,
          endpoint: matchedExt.endpoint,
          workspaceDir: resolvedWs.workspaceDir,
          error: "扩展服务当前未响应或未启动，请先启动对应本地服务后重试",
          detail: err instanceof Error ? err.message : String(err),
        };
      }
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
      const sanitizedBody = body && typeof body === "object" && !Array.isArray(body) ? { ...body } : {};
      if (typeof sanitizedBody.organId === "string" && sanitizedBody.organId.trim() === "thought" &&
          (headerValue(req,"origin") || headerValue(req,"sec-fetch-site") || headerValue(req,"x-exo-via"))) {
        return sendJson(res,403,{ok:false,error:"请从「一起想想」打开议题，网页不能指定原会话身份。"});
      }
      delete sanitizedBody.bypassPolicy;
      if (sanitizedBody.args && typeof sanitizedBody.args === "object" && !Array.isArray(sanitizedBody.args) && Object.prototype.hasOwnProperty.call(sanitizedBody.args, "bypassPolicy")) {
        sanitizedBody.args = { ...sanitizedBody.args };
        delete sanitizedBody.args.bypassPolicy;
      }
      if (sanitizedBody.payload && typeof sanitizedBody.payload === "object" && !Array.isArray(sanitizedBody.payload) && Object.prototype.hasOwnProperty.call(sanitizedBody.payload, "bypassPolicy")) {
        sanitizedBody.payload = { ...sanitizedBody.payload };
        delete sanitizedBody.payload.bypassPolicy;
      }
      try {
        const result = await invokeOrganCall(sanitizedBody);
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
