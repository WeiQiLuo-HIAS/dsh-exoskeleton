import { createKernel } from "./kernel.ts";
import type { CreateKernelOptions } from "./kernel.ts";
import type {
  AgentRuntimeDriver,
  KernelRuntime,
  PartDefinition,
  PendingApprovalActivity,
  RegisteredRoute,
  RoleProvider,
  SessionLiveActivity,
  ToolGuardContext,
  ToolResultContext,
} from "./contracts.ts";
import { worktreeIsolationPart } from "../parts/worktree-isolation/index.ts";
import { pythonRuntimePart } from "../parts/python-runtime/index.ts";
import { knowledgeVaultPart } from "../parts/knowledge-vault/index.ts";
import { temporalPulsePart } from "../parts/temporal-pulse/index.ts";
import { roleConfinementPart, BUILTIN_ROLES, resolveRole, applyRoleConfinement } from "../parts/role-confinement/index.ts";
import { blueprintBoardPart } from "../parts/blueprint-board/index.ts";
import { blackboxQaPart } from "../parts/blackbox-qa/index.ts";
import {
  getSessionOrchestrator,
  injectedSessionId,
  sessionOrchestratorPart,
} from "../parts/session-orchestrator/index.ts";
import { dropinPartsPart, getDropinRegistry } from "../parts/dropin-parts/index.ts";
import { executionGuardPart, getExecutionGuard } from "../parts/execution-guard/index.ts";
import { overlayDrawerPart, mountWebServerBridge, setActiveSurfaceClients } from "../parts/overlay-drawer/index.ts";
import type { BridgeDeps } from "../parts/overlay-drawer/index.ts";
import { virtualCursorsPart } from "../parts/virtual-cursors/index.ts";
import { externalRouterPart, getExternalRouterHub } from "../parts/external-router/index.ts";
import type { RegisteredLlmAdapterEntry } from "../parts/external-router/index.ts";
import { clientBridgePart } from "../parts/client-bridge/index.ts";
import { hostReloaderPart } from "../parts/host-reloader/index.ts";
import { remoteCommanderPart } from "../parts/remote-commander/index.ts";
import { buildPreExecuteCursor, cursorEventFor, wrapToolResultContexts } from "./pulse-hooks.ts";
import type { PreExecuteCursorInput, PreExecuteCursorResult } from "./pulse-hooks.ts";
import {
  createMobileApprovalRequest,
  escalateMobileApproval,
  listPendingMobileApprovals,
  resolveMobileApproval,
  setMobileApprovalEmitter,
} from "./remote-approval.ts";
import { readClientBundle, readClientBundleHash } from "./client-bundle.ts";
import { SessionActivityTracker, type SessionBindingLike } from "./session-activity.ts";

/** Canonical 16 zero-coupling parts assembled on the v2 chassis. */
export const ALL_PARTS: PartDefinition[] = [
  worktreeIsolationPart,
  pythonRuntimePart,
  knowledgeVaultPart,
  temporalPulsePart,
  roleConfinementPart,
  blueprintBoardPart,
  blackboxQaPart,
  sessionOrchestratorPart,
  dropinPartsPart,
  executionGuardPart,
  overlayDrawerPart,
  virtualCursorsPart,
  externalRouterPart,
  clientBridgePart,
  hostReloaderPart,
  remoteCommanderPart,
];

const BRIDGE_EVENTS = [
  "surface.changed",
  "surface.cursor",
  "surface.draft",
  "agent.cursor",
  "agent.sync",
  "ticket.dispatched",
  "ticket.released",
  "ticket.submitted",
  "ticket.completed",
  "ticket.reworked",
  "ticket.intervene",
  "question.opened",
  "question.resolved",
  "worktree.merged",
  "worktree.conflict",
  "qa.reviewed",
  "plan.drafted",
  "blueprint.updated",
  "preview.updated",
  "preview.approved",
  "coordinator.wake",
  "session.bound",
  "session.spawned",
  "session.failed",
  "session.activity",
  "dropin.changed",
  "bridge.updated",
  "offpeak.updated",
  "role.updated",
  "client.reload",
  "reload.status",
  "reload.recovered",
  "remote.updated",
  "remote.notify",
  "remote.reply",
  "remote.progress",
  "remote.approval",
  "child.approval_triage",
  "mobile.updated",
  "coordinator.reincarnated",
  "vault.changed",
  "cua.guard.changed",
  "ticket.batch_saved",
  "worker.silent_stall",
];

export interface BootKernelOptions extends Omit<CreateKernelOptions, "parts"> {
  parts?: PartDefinition[];
  /** Host-injected session id: session created / project opened. */
  sessionId?: string;
  /** Host's current model; inherited only by roles without an explicit runtime.model. */
  model?: RoleProvider["runtime"]["model"];
  /** Extra generic runtimes registered before the first ensure. */
  runtimes?: AgentRuntimeDriver[];
  /** Optional host runtime behind the built-in session driver. */
  sessionRuntime?: AgentRuntimeDriver;
}

export type WebServerExtraHandlers = Partial<BridgeDeps>;

export interface WorkbenchKernel extends KernelRuntime {
  workspaceDir: string;
  getState: () => Record<string, unknown>;
  getRoutes: () => RegisteredRoute[];
  subscribeBridgeEvents: (listener: (event: string, payload: unknown) => void) => () => void;
  setActiveClients: (count: number) => void;
  attachWebServer: (
    webServer: Parameters<typeof mountWebServerBridge>[0],
    extra?: WebServerExtraHandlers,
  ) => { paths: string[]; dispose: () => void };
  confineAgent: (agent: Parameters<typeof applyRoleConfinement>[0], roleId: string) => ReturnType<typeof applyRoleConfinement>;
  resolveRoleForSession: (sessionId: string) => RoleProvider | undefined;
  checkToolCall: (
    sessionId: string,
    toolName: string,
    args?: Record<string, unknown>,
    guardCtx?: ToolGuardContext,
  ) => Promise<{ allow: boolean; rule?: string; mode?: string; reason?: string }>;
  collectToolResultContexts: (ctx: ToolResultContext) => Promise<string[]>;
  /** Hot-updatable pre-execute decision (activity record + cursor payload), null when unbound. */
  buildPreExecuteCursor: (input: PreExecuteCursorInput) => PreExecuteCursorResult | null;
  /** Hot-updatable v4 wrapper for synthetic tool-result messages. */
  wrapToolResultContexts: (extras: string[]) => { additionalContexts: unknown[] };
  getOrchestrator: () => ReturnType<typeof getSessionOrchestrator>;
  getBootMemory: () => Promise<string>;
  getLlmAdapters: () => RegisteredLlmAdapterEntry[];
  /** Disk hash of the built browser bundle (drives /config and /state staleness detection). */
  getClientBundleHash: () => string;
  getLiveActivity: () => Record<string, SessionLiveActivity>;
  recordToolActivity: (
    kind: "start" | "end",
    payload: {
      sessionId: string;
      roleId?: string;
      ticketId?: string;
      toolName: string;
      summary?: string;
      ok?: boolean;
      at?: string;
    },
  ) => SessionLiveActivity | null;
  recordStream: (sessionId: string, deltaBytes: number, at?: string | number) => SessionLiveActivity | null;
  recordJobOutput: (sessionId: string, totalBytes: number, at?: string | number) => SessionLiveActivity | null;
  refreshExternalModels?: (profileId?: string) => Promise<Record<string, number>>;
  seedDropinExamples: () => string[];
  createMobileApprovalRequest?: typeof createMobileApprovalRequest;
  resolveMobileApproval?: typeof resolveMobileApproval;
  escalateMobileApproval?: typeof escalateMobileApproval;
  listPendingMobileApprovals?: typeof listPendingMobileApprovals;
}

export async function bootKernel(opts: BootKernelOptions): Promise<WorkbenchKernel> {
  const { parts, sessionId, model, runtimes, sessionRuntime, ...createOptions } = opts;
  const config: Record<string, unknown> = { ...(createOptions.config ?? {}) };
  if (sessionRuntime) config.sessionRuntime = sessionRuntime;
  if (model) config.model = model;
  if (createOptions.disabledParts && !config.disabledParts) config.disabledParts = createOptions.disabledParts;

  const kernel = await createKernel({
    ...createOptions,
    config,
    parts: parts ?? ALL_PARTS,
  });
  const chassis = kernel.getChassis();
  setMobileApprovalEmitter((payload) => {
    try { chassis.emit("remote.approval", payload); } catch { /* ignore */ }
  });

  // Apply optional per-role model overrides configured by the human in Settings
  const roleModels = config.roleModels;
  if (roleModels && typeof roleModels === "object" && !Array.isArray(roleModels)) {
    for (const role of chassis.getRoles()) {
      const rawOverride = (roleModels as Record<string, unknown>)[role.id];
      let normalized: NonNullable<RoleProvider["runtime"]["model"]> | undefined;
      if (typeof rawOverride === "string" && rawOverride.trim()) {
        const raw = rawOverride.trim();
        const slash = raw.indexOf("/");
        normalized = slash > 0 && slash < raw.length - 1
          ? { provider: raw.slice(0, slash).trim(), model: raw.slice(slash + 1).trim() }
          : { model: raw };
      } else if (rawOverride && typeof rawOverride === "object" && typeof (rawOverride as { model?: unknown }).model === "string") {
        const m = rawOverride as NonNullable<RoleProvider["runtime"]["model"]>;
        if (m.model.trim()) normalized = { ...m, model: m.model.trim() };
      }
      if (normalized?.model) {
        chassis.registerRole({ ...role, runtime: { ...role.runtime, model: normalized } });
      }
    }
  }

  for (const runtime of runtimes ?? []) chassis.registerRuntime?.(runtime);
  const orchestrator = getSessionOrchestrator(chassis);
  const dropin = getDropinRegistry(chassis);
  const injected = (typeof sessionId === "string" ? sessionId.trim() : "") || injectedSessionId(config);
  if (orchestrator && injected) {
    try {
      await orchestrator.ensure({ sessionId: injected, ...(model ? { model } : {}) });
    } catch {
      // Best-effort at boot; failures are recorded by orchestrator.
    }
  }

  const listAllParts = () => {
    const builtIn = kernel.listParts();
    const extras = dropin ? dropin.list() : [];
    const seen = new Set(builtIn.map((p) => p.id));
    return [...builtIn, ...extras.filter((p) => !seen.has(p.id))];
  };

  const pluginPanelView = (p: (typeof ALL_PARTS extends never ? never : ReturnType<typeof chassis.getPanels>[number])): Record<string, string> | undefined => {
    if (p.group !== "plugin" || p.id === "client-bridge" || p.id === "remote-commander" || typeof p.render !== "function") return undefined;
    try {
      const res = p.render({ workspaceDir: opts.workspaceDir });
      if (typeof res === "string" && res.trim()) return { text: res.slice(0, 65536) };
      if (!res || typeof res !== "object") return undefined;
      const r = res as Record<string, unknown>;
      const view: Record<string, string> = {};
      for (const k of ["url", "html", "text"] as const) {
        if (typeof r[k] === "string" && r[k].trim()) view[k] = r[k].slice(0, 65536);
      }
      return Object.keys(view).length > 0 ? view : undefined;
    } catch { return undefined; }
  };

  const activityTracker = new SessionActivityTracker();

  const readActivityContext = (contributed?: Record<string, unknown>): { inProgress: Set<string>; openQuestions: Set<string> } => {
    const contributions = contributed ?? (() => {
      const fns = chassis.getStateContributions?.() ?? {};
      const out: Record<string, unknown> = {};
      try { if (typeof fns.tickets === "function") out.tickets = fns.tickets(); } catch { /* ignore */ }
      try { if (typeof fns.questions === "function") out.questions = fns.questions(); } catch { /* ignore */ }
      return out;
    })();
    const inProgress = new Set<string>();
    const cols = (contributions.tickets as { columns?: { inProgress?: Array<{ ticketId?: string }> } } | undefined)?.columns;
    for (const card of cols?.inProgress ?? []) {
      if (typeof card?.ticketId === "string" && card.ticketId.trim()) inProgress.add(card.ticketId.trim());
    }
    const openQuestions = new Set<string>();
    if (Array.isArray(contributions.questions)) {
      for (const q of contributions.questions as Array<{ ticketId?: string }>) {
        if (typeof q?.ticketId === "string" && q.ticketId.trim()) openQuestions.add(q.ticketId.trim());
      }
    }
    return { inProgress, openQuestions };
  };

  const getLiveActivity = (contributed?: Record<string, unknown>): Record<string, SessionLiveActivity> => {
    const sessions = (orchestrator ? orchestrator.snapshot().sessions : {}) as Record<string, SessionBindingLike>;
    const { inProgress, openQuestions } = readActivityContext(contributed);
    return activityTracker.snapshot(sessions, inProgress, openQuestions, chassis.getSessionFeed, opts.getHostSessionTurnState);
  };
  chassis.getLiveActivity = () => getLiveActivity();

  const recordToolActivity: WorkbenchKernel["recordToolActivity"] = (kind, payload) => {
    const sid = typeof payload?.sessionId === "string" ? payload.sessionId.trim() : "";
    const toolName = typeof payload?.toolName === "string" ? payload.toolName.trim() : "";
    if (!sid || !toolName) return null;
    const at = typeof payload.at === "string" && payload.at.trim() ? payload.at.trim() : new Date().toISOString();
    if (kind === "start") {
      const cur = activityTracker.get(sid);
      if (cur?.activeTool?.name === toolName && cur.activeTool.startedAt === at) return cur;
      const entry = activityTracker.onToolStart({
        sessionId: sid,
        roleId: payload.roleId,
        ticketId: payload.ticketId,
        toolName,
        summary: payload.summary,
        at,
      });
      if (entry) chassis.emit("session.activity", entry);
      return entry;
    }
    const entry = activityTracker.onToolEnd({
      sessionId: sid,
      roleId: payload.roleId,
      ticketId: payload.ticketId,
      toolName,
      summary: payload.summary,
      ok: payload.ok,
      at,
    });
    if (entry) {
      const projected = getLiveActivity()[sid] ?? entry;
      chassis.emit("session.activity", projected);
      return projected;
    }
    return null;
  };

  const lastPulseBroadcastAt = new Map<string, number>();

  const emitPulseUpdate = (sid: string, entry: SessionLiveActivity | null): SessionLiveActivity | null => {
    if (!entry) return null;
    chassis.emit("session.pulse", { sessionId: sid, lastPulseAt: entry.lastPulseAt, pulseSource: entry.pulseSource });
    const nowMs = Date.now();
    if (nowMs - (lastPulseBroadcastAt.get(sid) ?? 0) >= 3_000) {
      lastPulseBroadcastAt.set(sid, nowMs);
      const projected = getLiveActivity()[sid] ?? entry;
      chassis.emit("session.activity", projected);
    }
    return entry;
  };

  const recordStream: WorkbenchKernel["recordStream"] = (sid, deltaBytes, at) => {
    const clean = typeof sid === "string" ? sid.trim() : "";
    if (!clean) return null;
    return emitPulseUpdate(clean, activityTracker.recordStream(clean, deltaBytes, at));
  };

  const recordJobOutput: WorkbenchKernel["recordJobOutput"] = (sid, totalBytes, at) => {
    const clean = typeof sid === "string" ? sid.trim() : "";
    if (!clean) return null;
    return emitPulseUpdate(clean, activityTracker.recordJobOutput(clean, totalBytes, at));
  };

  const offSessionTurn = chassis.on("session.turn", (payload) => {
    if (!payload || typeof payload !== "object") return;
    const rec = payload as Record<string, unknown>;
    const sid = typeof rec.sessionId === "string" ? rec.sessionId.trim() : "";
    if (!sid) return;
    const turnState =
      rec.turnState === "running" || rec.turnState === "idle_unsubmitted" || rec.turnState === "awaiting_approval"
        ? rec.turnState
        : "idle";
    const paRaw = rec.pendingApproval && typeof rec.pendingApproval === "object"
      ? (rec.pendingApproval as Record<string, unknown>)
      : null;
    const pendingApproval: PendingApprovalActivity | undefined =
      turnState === "awaiting_approval" && paRaw && typeof paRaw.approvalId === "string"
        ? {
            approvalId: paRaw.approvalId,
            toolName: typeof paRaw.toolName === "string" ? paRaw.toolName : "",
            reason: typeof paRaw.reason === "string" ? paRaw.reason : "",
            startedAt: typeof paRaw.startedAt === "string" ? paRaw.startedAt : new Date().toISOString(),
          }
        : undefined;
    const updated = activityTracker.onTurnEvent({
      sessionId: sid,
      roleId: typeof rec.roleId === "string" ? rec.roleId : undefined,
      ticketId: typeof rec.ticketId === "string" ? rec.ticketId : undefined,
      turnState,
      ...(pendingApproval ? { pendingApproval } : {}),
      at: typeof rec.at === "string" ? rec.at : undefined,
    });
    if (updated) {
      const projected = getLiveActivity()[sid] ?? updated;
      chassis.emit("session.activity", projected);
    }
  });
  chassis.signal.addEventListener("abort", offSessionTurn, { once: true });

  const stateCacheInTest = Boolean(
    process.env?.VITEST
    || String(process.env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || process.env?.NODE_TEST_CONTEXT,
  );
  const STATE_CACHE_TTL_MS = stateCacheInTest ? 0 : 750;
  let cachedStateSnap: { at: number; value: Record<string, unknown> } | null = null;
  const invalidateStateCache = (): void => { cachedStateSnap = null; };
  if (STATE_CACHE_TTL_MS > 0) {
    const invOffs = BRIDGE_EVENTS.map((ev) => chassis.on(ev, invalidateStateCache));
    chassis.signal.addEventListener("abort", () => { for (const off of invOffs) off(); }, { once: true });
  }

  const getState = (): Record<string, unknown> => {
    if (STATE_CACHE_TTL_MS > 0 && cachedStateSnap && Date.now() - cachedStateSnap.at < STATE_CACHE_TTL_MS) {
      return cachedStateSnap.value;
    }
    const contributed: Record<string, unknown> = {};
    for (const [key, fn] of Object.entries(chassis.getStateContributions?.() ?? {})) {
      try {
        contributed[key] = fn();
      } catch {
        // Isolate individual part state failures.
      }
    }
    const stateValue: Record<string, unknown> = {
      ...contributed,
      workspaceDir: opts.workspaceDir,
      panels: chassis.getPanels().map((p) => {
        const view = pluginPanelView(p);
        return {
          id: p.id,
          title: p.title,
          group: p.group,
          icon: p.icon,
          whenToShow: p.whenToShow,
          ...(typeof p.entryUrl === "string" && p.entryUrl.trim() ? { entryUrl: p.entryUrl.trim() } : {}),
          ...(view ? { view } : {}),
          ...(p.defaultSize ? { size: p.defaultSize } : {}),
        };
      }),
      parts: listAllParts(),
      tools: chassis.getTools().map((t) => ({
        name: t.name,
        description: t.description,
        roles: t.roles,
        parameters: t.parameters,
      })),
      roles: chassis.getRoles().map((r) => ({
        id: r.id,
        name: r.name,
        category: r.category,
        icon: r.icon,
        color: r.color,
        model: r.runtime.model ?? null,
        ...(r.extends ? { extends: r.extends } : {}),
        isolation: r.runtime.isolation,
        preCheck: r.runtime.preCheck ?? [],
        tools: r.tools,
        workflowSteps: r.workflowSteps ?? [],
        knowledgeMounts: r.knowledgeMounts ?? [],
        qaHint: r.qaHint,
        skipQa: Boolean(r.skipQa),
        builtin: BUILTIN_ROLES.some((builtin) => builtin.id === r.id),
      })),
      roleToolGrants: chassis.getRoleToolGrants?.() ?? [],
      sessions: orchestrator ? orchestrator.snapshot().sessions : {},
      sessionActivity: getLiveActivity(contributed),
      pendingApprovals: listPendingMobileApprovals(opts.workspaceDir),
      coordinatorSessionId: orchestrator?.snapshot().hostSessionId ?? null,
      timelineTail: chassis.timeline.readView
        ? structuredClone(chassis.timeline.readView().slice(-40))
        : chassis.timeline.readAll().slice(-40),
    };
    if (STATE_CACHE_TTL_MS > 0) {
      cachedStateSnap = { at: Date.now(), value: stateValue };
    }
    return stateValue;
  };

  const subscribeBridgeEvents = (listener: (event: string, payload: unknown) => void): (() => void) => {
    const offs = BRIDGE_EVENTS.map((ev) => chassis.on(ev, (payload) => listener(ev, payload)));
    return () => {
      for (const off of offs) off();
    };
  };

  const getRoutes = (): RegisteredRoute[] => chassis.getRoutes?.() ?? [];
  const pkgRoot = typeof config.pkgRoot === "string" ? config.pkgRoot.trim() : "";
  const lastExternalCursorAt = new Map<string, number>();

  const handleToolWithCursor: KernelRuntime["handleTool"] = async (name, args, callCtx) => {
    // Native DSH sessions emit cursors via loader tools/pre-execute (which carries a bound sessionId).
    // External / ACP MCP / CLI calls arrive without a native bound sessionId and emit their cursor here.
    const sid = typeof callCtx?.sessionId === "string" ? callCtx.sessionId.trim() : "";
    const isNativeBound = Boolean(sid && orchestrator?.snapshot().sessions[sid]);
    if (!isNativeBound) {
      const rawRole = typeof callCtx?.role === "string" ? callCtx.role.trim() : "";
      const roles = chassis.getRoles();
      const matchedRole =
        roles.find((r) => r.id === rawRole) ??
        roles.find((r) => r.category === rawRole) ??
        (rawRole ? undefined : roles.find((r) => r.id === "coordinator"));
      if (matchedRole) {
        const cursor = cursorEventFor(
          name,
          args && typeof args === "object" ? (args as Record<string, unknown>) : {},
          { id: matchedRole.id, name: matchedRole.name },
        );
        if (cursor) {
          const agentKey = (typeof callCtx?.actor === "string" && callCtx.actor.trim()) || matchedRole.id;
          const nowMs = Date.now();
          if (nowMs - (lastExternalCursorAt.get(agentKey) ?? 0) >= 400) {
            lastExternalCursorAt.set(agentKey, nowMs);
            chassis.emit("agent.cursor", { ...cursor, agent: agentKey, at: new Date().toISOString() });
          }
        }
      }
    }
    if (sid && !isNativeBound) {
      const roleId =
        (typeof callCtx?.roleId === "string" && callCtx.roleId.trim()) ||
        (typeof callCtx?.role === "string" && callCtx.role.trim()) ||
        undefined;
      const ticketId =
        args && typeof args === "object" && typeof (args as Record<string, unknown>).ticketId === "string"
          ? String((args as Record<string, unknown>).ticketId).trim() || undefined
          : undefined;
      recordToolActivity("start", { sessionId: sid, roleId, ticketId, toolName: name, summary: `正在执行 ${name}` });
      let ok = true;
      try {
        return await kernel.handleTool(name, args, callCtx);
      } catch (err) {
        ok = false;
        throw err;
      } finally {
        invalidateStateCache();
        recordToolActivity("end", { sessionId: sid, roleId, ticketId, toolName: name, summary: ok ? `完成 ${name}` : `失败 ${name}`, ok });
      }
    }
    try {
      return await kernel.handleTool(name, args, callCtx);
    } finally {
      invalidateStateCache();
    }
  };

  return {
    ...kernel,
    handleTool: handleToolWithCursor,
    workspaceDir: opts.workspaceDir,
    listParts: listAllParts,
    getState,
    getRoutes,
    subscribeBridgeEvents,
    setActiveClients: (count) => setActiveSurfaceClients(chassis, count),
    attachWebServer(webServer, extra = {}) {
      setActiveSurfaceClients(chassis, 0);
      return mountWebServerBridge(webServer, {
        ...(extra.ctx ? { ctx: extra.ctx } : {}),
        getState: extra.getState ?? (() => getState()),
        handleSurface: extra.handleSurface ?? ((body) => handleToolWithCursor("wb_surface", body, { actor: "ui", role: "coordinator" })),
        listParts: extra.listParts ?? listAllParts,
        onClientsChanged: extra.onClientsChanged ?? ((count) => setActiveSurfaceClients(chassis, count)),
        onEvent: extra.onEvent ?? subscribeBridgeEvents,
        resolveWorkspaceKey: extra.resolveWorkspaceKey,
        extraRoutes: extra.extraRoutes ?? getRoutes,
        signal: extra.signal ?? chassis.signal,
        invokeTool: extra.invokeTool ?? (async (body) => {
          const name = typeof body.name === "string" ? body.name : "";
          const args = body.args && typeof body.args === "object" ? (body.args as Record<string, unknown>) : {};
          const actor = typeof body.actor === "string" ? body.actor : "external";
          const role = typeof body.role === "string" ? body.role : undefined;
          return { ok: true, data: await handleToolWithCursor(name, args, { actor, role }) };
        }),
        togglePart: extra.togglePart,
        getConfig: extra.getConfig,
        updateConfig: extra.updateConfig,
        refreshModels: extra.refreshModels,
        bindProject: extra.bindProject,
        emitEvent: extra.emitEvent ?? ((event, payload) => chassis.emit(event, payload)),
        // Disk truth by default: `/client-bundle.js` + `/state.clientBundleHash` follow the built
        // artifact on disk, so no restart is needed to hand a page its newest UI code.
        clientBundle: extra.clientBundle ?? (() => readClientBundle(pkgRoot)),
        getClientBundleHash: extra.getClientBundleHash ?? (() => readClientBundleHash(pkgRoot)),
        reloadHost: extra.reloadHost,
      });
    },
    confineAgent(agent, roleId) {
      const allRoles = chassis.getRoles();
      const resolved = resolveRole(roleId, allRoles);
      const rawRole = allRoles.find((r) => r.id === resolved.id) as (RoleProvider & { builtin?: boolean }) | undefined;
      let inheritsBuiltinAllow = (resolved as RoleProvider & { builtin?: boolean }).builtin === true;
      if (!inheritsBuiltinAllow && rawRole?.tools?.allow === undefined) {
        const byId = new Map(allRoles.map((r) => [r.id, r as RoleProvider & { builtin?: boolean }]));
        const seen = new Set<string>([resolved.id]);
        let cur = resolved.extends ? byId.get(resolved.extends) : undefined;
        while (cur && !seen.has(cur.id)) {
          seen.add(cur.id);
          if (cur.builtin === true) {
            inheritsBuiltinAllow = true;
            break;
          }
          cur = cur.extends ? byId.get(cur.extends) : undefined;
        }
      }
      return applyRoleConfinement(agent, resolved, {
        registeredTools: chassis.getTools(),
        roleToolGrants: chassis.getRoleToolGrants?.(),
        inheritsBuiltinAllow,
      });
    },
    resolveRoleForSession(sid) {
      const binding = orchestrator?.snapshot().sessions[sid];
      if (!binding) return undefined;
      try {
        return resolveRole(binding.roleId, chassis.getRoles());
      } catch {
        return undefined;
      }
    },
    async checkToolCall(sid, toolName, args = {}, guardCtx) {
      const guard = getExecutionGuard(chassis) as
        | {
            checkToolCall: (
              sid: string,
              toolName: string,
              args?: Record<string, unknown>,
              ctx?: ToolGuardContext,
            ) => Promise<{ allow: boolean; rule?: string; mode?: string; reason?: string }>;
          }
        | undefined;
      if (guard) {
        const base = await guard.checkToolCall(sid, toolName, args, guardCtx);
        if (base && base.allow === false) return base;
      }
      for (const fn of chassis.getToolGuards?.() ?? []) {
        try {
          const decision = await fn({ sessionId: sid, toolName, args, guardCtx });
          if (decision && decision.allow === false) return decision;
        } catch {
          // Isolate optional drop-in guard errors from core execution.
        }
      }
      return { allow: true };
    },
    async collectToolResultContexts(ctx) {
      const out: string[] = [];
      for (const hook of chassis.getToolResultHooks?.() ?? []) {
        try {
          const text = await hook(ctx);
          if (typeof text === "string" && text.trim()) out.push(text.trim());
        } catch {
          // Never break host tool execution due to a post-execute hook.
        }
      }
      return out;
    },
    buildPreExecuteCursor: (input) => {
      const decision = buildPreExecuteCursor(input);
      if (decision?.activity && typeof input.sessionId === "string" && input.sessionId.trim()) {
        recordToolActivity("start", {
          sessionId: input.sessionId,
          roleId: input.role?.id ?? undefined,
          ticketId: input.ticketId,
          toolName: input.toolName,
          summary: decision.activity.summary,
          at: decision.activity.at,
        });
      }
      return decision;
    },
    wrapToolResultContexts: (extras) => wrapToolResultContexts(extras),
    getOrchestrator: () => orchestrator,
    getBootMemory: () => chassis.getBootMemory?.() ?? Promise.resolve(""),
    getLiveActivity: () => getLiveActivity(),
    recordToolActivity,
    recordStream,
    recordJobOutput,
    getLlmAdapters: () => getExternalRouterHub(chassis)?.getLlmAdapters() ?? [],
    getClientBundleHash: () => readClientBundleHash(pkgRoot),
    async refreshExternalModels(profileId) {
      const hub = getExternalRouterHub(chassis) as { refreshModels?: (id?: string) => Promise<Record<string, number>> } | undefined;
      return hub?.refreshModels ? hub.refreshModels(profileId) : {};
    },
    seedDropinExamples: () => (dropin ? dropin.seedExamples() : []),
    createMobileApprovalRequest,
    resolveMobileApproval,
    escalateMobileApproval,
    listPendingMobileApprovals,
  };
}
