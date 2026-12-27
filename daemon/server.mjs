#!/usr/bin/env node
/**
 * Standalone Exoskeleton Core Daemon (`daemon/server.mjs`).
 *
 * Pure Node ESM orchestration entry (zero added external dependencies) that wires:
 *  - Core HTTP/isolation/adapter utilities (`./server-helpers.mjs`)
 *  - Standalone UI, live thin-shell, team & project-room routes (`./server-routes-ui.mjs`)
 *  - Workspace pool, shell capability registry & workspace routes (`./server-routes-workspaces.mjs`)
 *  - Hot-pluggable first-class organs & unified organ dispatcher (`./server-organ-dispatcher.mjs`)
 *  - Kernel bootloader, Exocortex, mobile/E2EE, session relay, review guard, extensions & MCP HTTP
 */
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBootloader } from "../loader/bootloader.js";
import { readUserConfig, removeRuntimeEndpoint, resolveWorkbenchHome } from "../loader/host-config.js";
import { createWorkspacePool, isPluginInstallDir, normalizeWorkspaceKey } from "../loader/workspace-pool.js";
import { createExocortex } from "../cortex/store.mjs";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { mountAgentManifestRoutes } from "./agent-manifest.mjs";
import { mountAiDiscoveryRoutes } from "./ai-discovery-routes.mjs";
import { mountBorrowRoutes } from "./borrow-routes.mjs";
import { mountBrowserWebAiRoutes } from "./browser-web-ai.mjs";
import { mountBuiltinKitsRoutes } from "./builtin-kits-routes.mjs";
import { mountCapabilityRegistryRoutes } from "./capability-registry.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import { mountCortexRoutes } from "./cortex-routes.mjs";
import { createE2eeStreamServer } from "./e2ee-stream.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { mountExtensionSlotRoutes } from "./extension-slots.mjs";
import { createFirstUpgrade } from "./first-upgrade.mjs";
import { mountFrpTunnelRoutes } from "./frp-tunnel.mjs";
import { mountHandoffInboxRoutes } from "./handoff-inbox.mjs";
import { mountHandoffPackRoutes } from "./handoff-pack.mjs";
import { mountHarnessAssetCardRoutes } from "./harness-asset-card.mjs";
import { describeDshHistory, mountHistoryAvailability } from "./history-availability.mjs";
import { mountMcpHttpRoutes } from "./mcp-http-routes.mjs";
import { mountMobileFileShareRoutes } from "./mobile-file-share.mjs";
import { isLiveHostDiscoveryBlocked, mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { createSessionMediaRegistry } from "./mobile-session-media.mjs";
import { mountMobileRelayRoutes } from "./mobile-relay.mjs";
import { createMobileUpdate } from "./mobile-update.mjs";
import { mobileWorkspaceState } from "./mobile-workspace-read.mjs";
import { createPeekMaterials, directSelection, mountPeekMaterialRoute } from "./peek-material-routes.mjs";
import { mountPolicyRoutes } from "./policy-rules.mjs";
import { projectAccessHint } from "./project-access.mjs";
import { mountProjectResumeRoutes } from "./project-resume.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { createRoomSummaryHandlers } from "./room-summary-route.mjs";
import { mountRemoteTunnelRoutes } from "./remote-tunnel.mjs";
import { mountReviewAndGuardRoutes } from "./review-and-guard.mjs";
import { mountSafetyAndAssistRoutes } from "./safety-and-assist-routes.mjs";
import { createMaterialStore } from "./session-material.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";
import { ALREADY_RUNNING_CODE, acquireSingleInstanceGate } from "./single-instance-gate.mjs";
import { mountSpaceRecipeRoutes } from "./space-recipe.mjs";
import { computeUiBuildId } from "./standalone-ui.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";
import { mountUsbIgniteRoutes } from "./usb-ignite.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";
import {
  CORE_CAPABILITIES,
  SUPPORTED_SHELL_CAPABILITIES,
  buildAdapterSpec,
} from "./server-adapter-spec.mjs";
import {
  API_PREFIX,
  DEFAULT_PRODUCTION_PORT,
  PKG_ROOT,
  checkLocalDaemonAccess,
  createCortexAccessChecker,
  createHttpWebServerAdapter,
  createInternalJsonDispatcher,
  createRemoteTokenReader,
  headerValue,
  isLoopbackAddress,
  isSameFsPath,
  parseCliArgs,
  postLocalCommand,
  readJsonBody,
  readPackageVersion,
  resolveDaemonIsolation,
  resolveDefaultDaemonPort,
  resolveExoskeletonHome,
  resolveLoopbackCommandUrl,
  sendJson,
} from "./server-helpers.mjs";
import { createHotOrgansRegistry, createOrganDispatcher, mountOrganCallRoute } from "./server-organ-dispatcher.mjs";
import { mountCoreUiRoutes, mountProjectRoomRoutes } from "./server-routes-ui.mjs";
import { createShellRegistry, mountShellAndWorkspaceRoutes } from "./server-routes-workspaces.mjs";
import { createWorkspaceHelpers, validateExplicitWorkspacePath } from "./server-workspace-helpers.mjs";

export {
  CORE_CAPABILITIES,
  DEFAULT_PRODUCTION_PORT,
  SUPPORTED_SHELL_CAPABILITIES,
  buildAdapterSpec,
  createHttpWebServerAdapter,
  resolveDaemonIsolation,
  resolveDefaultDaemonPort,
  resolveExoskeletonHome,
};

/**
 * Programmatically start the standalone Exoskeleton Core Daemon.
 * @param {{
 *   host?: string;
 *   port?: number;
 *   homeDir?: string;
 *   workspaceDir?: string;
 *   runtimeFilePath?: string;
 *   legacyEndpointPath?: string | null | false;
 *   distDir?: string;
 *   registerSignalHandlers?: boolean;
 * }} [options]
 */
export async function startExoskeletonDaemon(options = {}) {
  const host = typeof options.host === "string" && options.host.trim() ? options.host.trim() : "127.0.0.1";
  const { isIsolated, exoHome, runtimeFilePath, workbenchHome } = resolveDaemonIsolation(options, process.env);
  const portPlan = resolveDefaultDaemonPort(options, process.env, isIsolated);
  const requestedPort = portPlan.port;
  const uiBuildId = computeUiBuildId();
  const liveHostDiscoveryBlocked = isLiveHostDiscoveryBlocked(options, process.env);
  const version = readPackageVersion();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();

  let gateInfo = { ok: false, starting: true, pid: process.pid, version, startedAt, runtimeFilePath };
  const instanceGate = await acquireSingleInstanceGate({ exoHome, getInfo: () => gateInfo });
  let gateReleased = false;
  const releaseGateSafe = async () => {
    if (gateReleased) return;
    gateReleased = true;
    await instanceGate.release().catch(() => {});
  };

  try {
    const configPath = join(workbenchHome, "config.json");
    const remoteTokenReader = createRemoteTokenReader(workbenchHome);
    const checkCortexAccess = createCortexAccessChecker(remoteTokenReader);

    let legacyEndpointPath = null;
    if (options.legacyEndpointPath === null || options.legacyEndpointPath === false) {
      legacyEndpointPath = null;
    } else if (typeof options.legacyEndpointPath === "string" && options.legacyEndpointPath.trim()) {
      legacyEndpointPath = resolve(options.legacyEndpointPath.trim());
    } else if (!isIsolated) {
      legacyEndpointPath = join(resolveWorkbenchHome(), "runtime-endpoint.json");
    }

    const distDir =
      typeof options.distDir === "string" && options.distDir.trim()
        ? resolve(options.distDir.trim())
        : join(PKG_ROOT, "dist");

    const userCfg = readUserConfig(configPath);
    const rawInitialWorkspaceDir = resolve(
      (typeof options.workspaceDir === "string" && options.workspaceDir.trim()) ||
        process.env.EXOSKELETON_WORKSPACE?.trim() ||
        process.env.DSH_WORKBENCH_WORKSPACE?.trim() ||
        userCfg.workspaceDir ||
        process.cwd(),
    );
    let initialWorkspaceDir = rawInitialWorkspaceDir;
    if (isPluginInstallDir(initialWorkspaceDir)) {
      const safeDefaultWs = join(exoHome, "default-workspace");
      mkdirSync(safeDefaultWs, { recursive: true });
      initialWorkspaceDir = resolve(safeDefaultWs);
    }

    const webServer = createHttpWebServerAdapter();
    const { dispatchInternalPostJson, dispatchInternalGetJson } = createInternalJsonDispatcher(webServer);
    const daemonEventListeners = new Set();
    const daemonDisposers = [];

    let lastSessionId = null;
    let actualPort = requestedPort;
    let actualHost = host;
    let origin = "";
    let apiBase = "";
    let uiUrl = "";
    let pool = null;
    let surface = null;
    let remoteTunnel = null;
    let e2eeStream = null;
    let frpTunnel = null;
    let mobileRelay = null;
    let handoffPack = null;
    let mobileHost = null;
    let safety = null;
    let policyRules = null;
    let reviewAndGuard = null;
    let extensionSlots = null;
    let sessionRelay = null;
    let group = null;
    let hotOrgans = new Map();
    let workflowLoopOrgan = null;
    let closed = false;

    const reloadHub = { controller: null };
    const resolveApiBase = () => apiBase || null;

    function emitDaemonEvent(eventName, payload) {
      for (const listener of daemonEventListeners) {
        try { listener(eventName, payload, ""); } catch { /* isolate listener failure */ }
      }
      try { pool?.emitAll?.(eventName, payload); } catch { /* ignore */ }
    }

    const isPidAlive = typeof options.isPidAliveFn === "function"
      ? options.isPidAliveFn
      : (pid) => {
          if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return true;
          try {
            process.kill(pid, 0);
            return true;
          } catch (err) {
            const code = err && typeof err === "object" ? err.code : "";
            return code !== "ESRCH";
          }
        };

    const shellRegistry = createShellRegistry({
      runtimeFilePath,
      legacyEndpointPath,
      startedAt,
      uiBuildId,
      initialWorkspaceDir,
      isPidAlive,
      getHost: () => actualHost,
      getPort: () => actualPort,
      getOrigin: () => origin,
      getApiBase: () => apiBase,
      getUiUrl: () => uiUrl,
      getPool: () => pool,
      isClosed: () => closed,
      emitDaemonEvent,
    });
    const { snapshotShells, getCapabilitiesPayload, syncRuntimeFiles } = shellRegistry;

    const readHostFacts = () => ({
      execPath: process.execPath,
      execArgv: Array.isArray(process.execArgv) ? process.execArgv.slice() : [],
      argv: process.argv.slice(),
      cwd: process.cwd(),
      pid: process.pid,
      electron: false,
      standalone: true,
      origin,
      port: actualPort,
      profile: "standalone",
    });

    const buildBootOpts = (wsDir, cfg = readUserConfig(configPath), isPrimary = false) => ({
      workspaceDir: wsDir,
      homeDir: workbenchHome,
      disabledParts: cfg.disabledParts,
      config: {
        roleModels: cfg.roleModels,
        disabledParts: cfg.disabledParts,
        ...(cfg.maxConcurrentWorkers !== undefined ? { maxConcurrentWorkers: cfg.maxConcurrentWorkers } : {}),
        deferRepeatToHost: true,
        ...(cfg.externalRouters ? { externalRouters: cfg.externalRouters } : {}),
        ...(cfg.corpusDirs ? { corpusDirs: cfg.corpusDirs } : {}),
        ...(cfg.memoryDir ? { memoryDir: cfg.memoryDir } : {}),
        pkgRoot: PKG_ROOT,
        getApiBase: resolveApiBase,
        reloadKernels: () => {
          const diskCfg = readUserConfig(configPath);
          return pool.reloadAll((targetWs) => buildBootOpts(targetWs, diskCfg, isSameFsPath(targetWs, pool.primary.workspaceDir)));
        },
        hostFacts: readHostFacts,
        getShellDirty: () => false,
        getBusySnapshot: () => ({ sessionsBusy: 0, hostBusy: 0, jobsBusy: 0 }),
        getTicketBusy: () => ({ inProgress: 0, inReview: 0 }),
        reloadHub,
        emitWorkbenchEvent: (event, payload) => {
          try { pool?.emitAll?.(event, payload); } catch { /* ignore */ }
        },
        exocortexDispatch: (req, res) => webServer.dispatch(req, res),
        getRemotePairMeta: () => remoteTunnel?.getPairMeta?.() || null,
        getWorkspaceDir: () => (isPrimary ? (pool?.getActiveWorkspaceDir?.() || wsDir) : wsDir),
      },
    });

    // Older read-only shells pass only state.blueprint and state.previews
    // through. Publish a non-persistent capability hint alongside the previews.
    const projectAccess = () => {
      const client = join(PKG_ROOT, "scripts", "exo-team.mjs");
      if (!hotOrgans.has("project-team") || !existsSync(client)) return undefined;
      return projectAccessHint(client);
    };

    const wsHelpers = createWorkspaceHelpers({
      exoHome,
      initialWorkspaceDir,
      configPath,
      getPool: () => pool,
      getSurface: () => surface,
      getHotOrgans: () => hotOrgans,
      getWorkflowLoopOrgan: () => workflowLoopOrgan,
      projectAccess,
      buildBootOpts,
      resolveApiBase,
      syncRuntimeFiles,
      daemonEventListeners,
      getLastSessionId: () => lastSessionId,
      setLastSessionId: (sid) => { lastSessionId = sid; },
    });
    const {
      resolveWorkspaceEntrySync,
      resolveWorkspaceEntry,
      mobileWorkspaceRows,
      buildWorkspacesPayload,
      invokeKernelToolWithShortcuts,
      createEnhancedWebServerHandlers,
      resolveQuestionAcrossWorkspaces,
    } = wsHelpers;

    const webServerHandlers = createEnhancedWebServerHandlers();
    pool = createWorkspacePool({
      primaryWorkspaceDir: initialWorkspaceDir,
      createLoaderForWorkspace: (wsDir, { isPrimary, onKernelReady }) =>
        createBootloader({
          distDir,
          bootOptions: buildBootOpts(wsDir, userCfg, isPrimary),
          onKernelReady,
          webServerHandlers: isPrimary ? webServerHandlers : {},
        }),
    });

    // 1. Core UI, health, thin-shell & static vendor routes
    const coreUiRoutes = mountCoreUiRoutes(webServer, {
      version,
      uiBuildId,
      startedAtMs,
      getHost: () => actualHost,
      getPort: () => actualPort,
      getOrigin: () => origin,
      getApiBase: () => apiBase,
      getUiUrl: () => uiUrl,
      getHotOrgans: () => hotOrgans,
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      listWorkspaces: () => pool.listWorkspaces(),
      resolveWorkspaceEntrySync,
      emitDaemonEvent,
    });
    daemonDisposers.push(() => coreUiRoutes.dispose());

    // 2. Shell capability negotiation, workspace management & cockpit dispatch
    const shellWsRoutes = mountShellAndWorkspaceRoutes(webServer, {
      exoHome,
      version,
      isPidAlive,
      shellRegistry,
      getPool: () => pool,
      getOrigin: () => origin,
      getApiBase: () => apiBase,
      getUiUrl: () => uiUrl,
      getHotOrgans: () => hotOrgans,
      getMobileHost: () => mobileHost,
      remoteTokenReader,
      buildWorkspacesPayload,
      emitDaemonEvent,
    });
    daemonDisposers.push(() => shellWsRoutes.dispose());

    // 3. Cross-host borrow bus
    const borrow = mountBorrowRoutes(webServer, {
      checkAccess: checkLocalDaemonAccess,
      getConnectedShells: () => snapshotShells().connectedShells,
      resolveHostCallable: async (shell) => {
        if (!shell || shell.hostId !== "antigravity") return false;
        if (mobileHost?.antigravityApi?.hasCredentials?.() === true) return true;
        if (typeof sessionRelay?.receiver === "function") {
          try {
            const rec = await sessionRelay.receiver();
            if (rec?.ready === true) return true;
          } catch { /* ignore */ }
        }
        return false;
      },
      resolveLoopbackCommandUrl,
      postLocalCommand,
      getRemoteToken: () => remoteTokenReader.getToken(),
      emitEvent: emitDaemonEvent,
      checkExecutionAllowed: (o) => (safety ? safety.checkExecutionAllowed(o) : { allowed: true, reason: "", message: "" }),
      evaluatePolicy: (o) => (policyRules ? policyRules.checkAction(o) : { ok: true, allowed: true }),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => borrow.dispose());

    // 4. Surface, Exocortex memory, AI discovery, history availability, vitals & safety
    surface = mountSurfaceRoutes(webServer, {
      exoHome,
      emitEvent: emitDaemonEvent,
      getStateSnapshot: (wsDir) => {
        try {
          const entry = wsDir ? resolveWorkspaceEntrySync({ workspaceDir: wsDir }) : pool?.resolveEntry?.({});
          return entry?.loader?.getKernel?.()?.getState?.() ?? null;
        } catch {
          return null;
        }
      },
      getWorkspaceDir: (wsDir) => {
        if (typeof wsDir === "string" && wsDir.trim()) return validateExplicitWorkspacePath(wsDir.trim());
        return pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir;
      },
      checkAccess: checkLocalDaemonAccess,
    });
    daemonDisposers.push(() => surface.dispose());

    const cortex = createExocortex({
      homeDir: exoHome,
      legacyMemoryDir: isIsolated ? undefined : join(homedir(), ".dsh", "memory"),
    });
    daemonDisposers.push(
      mountCortexRoutes(webServer, {
        cortex,
        ensureAuth: checkCortexAccess,
        verifyBearerToken: (tok) => remoteTokenReader.verifyToken(tok),
        onCortexActivity: ({ action, path: docPath, status }) => {
          if (action === "propose" && status === "pending_approval") {
            surface.recordAutoPulse({
              autoModule: "memory",
              actionSummary: `有新记忆提案等待确认：${docPath || "核心原则"}`,
              attentionState: "need_human",
              attentionText: "有新记忆提案等你拍板",
              reason: "收到待确认记忆提案",
            });
          } else if (action === "propose") {
            surface.recordAutoPulse({
              autoModule: "memory",
              actionSummary: `已更新我的记忆：${docPath || "新记录"}`,
              reason: "我的记忆已更新",
            });
          } else if (action === "decide") {
            surface.recordAutoPulse({
              autoModule: "memory",
              actionSummary: status === "approved" ? "已确认并写入我的记忆" : "已忽略该记忆提案",
              reason: "已完成记忆提案确认",
            });
          }
        },
      }),
    );

    const materialStore = createMaterialStore({ exoHome });
    const readDirectBody = (req) => readJsonBody(req, 20 * 1024 * 1024);
    const aiDiscovery = mountAiDiscoveryRoutes(webServer, {
      readDirectBody,
      directSelection,
      exoHome,
      pkgRoot: PKG_ROOT,
      runtimeFilePath,
      getOrigin: () => webServer.getOrigin(),
      ...(options.aiDiscoveryOpts && typeof options.aiDiscoveryOpts === "object" ? options.aiDiscoveryOpts : {}),
      ...(typeof options.fetchFn === "function" ? { fetchFn: options.fetchFn } : {}),
      checkAccess: checkLocalDaemonAccess,
      getConnectedShells: () => snapshotShells().connectedShells,
      isHostDispatchable: (id) => id === "antigravity" && Boolean(mobileHost?.hasAntigravityCredentials?.()),
      cortex,
      surface,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => aiDiscovery.dispose());

    const allowDirectNativeHistory = !isIsolated && !liveHostDiscoveryBlocked;
    let projectReceiverRef = null;
    const isKnownAntigravitySession = allowDirectNativeHistory
      ? async (sid) => {
          if (await mobileHost?.antigravityApi?.isKnownTopLevelSession?.(sid)) return true;
          try {
            const rec = await projectReceiverRef?.();
            if (Array.isArray(rec?.sessions) && rec.sessions.some((s) => (s?.id || s?.sessionId) === sid)) return true;
          } catch { /* ignore */ }
          return false;
        }
      : undefined;
    const sessionMedia = createSessionMediaRegistry({
      exoHome,
      geminiRoot: allowDirectNativeHistory ? join(homedir(), ".gemini") : "",
    });
    const visibleAg = createAgVisibleSource({
      exoHome,
      root: allowDirectNativeHistory ? join(homedir(), ".gemini") : null,
      workspaces: () => pool.listWorkspaces(),
      sessionMedia,
      ...(isKnownAntigravitySession ? { isKnownSession: isKnownAntigravitySession } : {}),
    });
    const describeHistory = (target) =>
      target.hostId === "antigravity" ? visibleAg.describe(target) : describeDshHistory(snapshotShells().connectedShells);
    const describeHistoryForSessionRead = (target) => {
      const base = describeHistory(target);
      if (allowDirectNativeHistory && target.hostId === "dsh" && base.state === "dsh_unsupported") {
        const liveDsh = (snapshotShells().connectedShells || []).filter((s) => s?.hostId === "dsh" && s.connected !== false);
        if (
          liveDsh.length === 1
          && Array.isArray(liveDsh[0].provides)
          && liveDsh[0].provides.some((p) => p?.id === "session.list" && p.endpoint)
        ) {
          return { ...base, state: "dsh_declared" };
        }
      }
      return base;
    };
    daemonDisposers.push(
      mountHistoryAvailability(webServer, {
        checkAccess: checkLocalDaemonAccess,
        sendJson,
        readJsonBody,
        describe: describeHistory,
        hasWorkspace: (dir) => pool.listWorkspaces().filter((ws) => isSameFsPath(ws, dir)).length === 1,
      }),
    );

    const vitalsDispose = mountVitalsRoutes(webServer, {
      startedAtMs,
      getPort: () => actualPort,
      getConnectedShells: () => snapshotShells().connectedShells,
      getStateSnapshot: () => pool?.resolveEntry?.({})?.loader?.getKernel?.()?.getState?.() ?? null,
      workspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      resolveExplicitWorkspace: (rawWs) => validateExplicitWorkspacePath(rawWs),
      checkAccess: checkLocalDaemonAccess,
      observeHistory: visibleAg.observe,
      onTelemetry: ({ source, hookEvent, terminationReason, hasError, conversationId, modelName, cwd, agyChannel, event }) => {
        if (source === "antigravity" || agyChannel) {
          mobileHost?.recordAntigravityTelemetry({ agyChannel, conversationId, modelName, cwd, hookEvent, event });
        }
        const evTitle = typeof event?.title === "string" && event.title.trim() ? event.title.trim() : "";
        const evDetail = typeof event?.detail === "string" && event.detail.trim() ? event.detail.trim() : "";
        const actionSummary = evTitle || (evDetail ? `${source} · ${evDetail}` : `${source} 正在执行`);
        if (hookEvent === "Stop") {
          const curGlass = surface.getState().taskGlass;
          const nextState = hasError
            ? "need_human"
            : (curGlass.attentionState === "hands_off" && !curGlass.steps.some((s) => s.status === "in_progress") ? "done" : undefined);
          surface.recordAutoPulse({
            actionSummary: terminationReason ? `${actionSummary}` : actionSummary,
            ...(nextState ? { attentionState: nextState } : {}),
            ...(hasError ? { attentionText: "本轮执行遇到异常，需要你看一下" } : {}),
          });
          return;
        }
        surface.recordAutoPulse({
          actionSummary,
          ...(hookEvent === "PreInvocation" ? { attentionState: "hands_off" } : {}),
        });
      },
      onUndoSuccess: (body) => {
        surface.recordAutoPulse({
          autoModule: "undo",
          actionSummary: body?.undoKind === "worktree_dirty"
            ? `已安全备份 ${body.dirtyCount || 0} 处改动并还原工作区`
            : `已无损撤回改动 ${body?.revertedShortHash || ""}`,
          reason: "触发工作区安全撤回",
        });
      },
    });
    daemonDisposers.push(vitalsDispose);

    safety = mountSafetyAndAssistRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      getVitalsSnapshot: () => vitalsDispose.getVitalsSnapshot?.() ?? null,
      cortex,
      ...(typeof options.fetchFn === "function" ? { fetchFn: options.fetchFn } : {}),
      ...(typeof options.systemMetricsFn === "function" ? { systemMetricsFn: options.systemMetricsFn } : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => safety.dispose());

    // 5. Hot-pluggable organs & unified organ dispatcher
    const organsRegistry = createHotOrgansRegistry({
      exoHome,
      version,
      getOrigin: () => origin,
      getPool: () => pool,
      getInitialWorkspaceDir: () => initialWorkspaceDir,
      resolveWorkspaceEntry,
      cortex,
      safety,
      getPolicyRules: () => policyRules,
      getReviewAndGuard: () => reviewAndGuard,
      getProjectRoom: () => group,
      getMobileRelay: () => mobileRelay,
      getSessionRelay: () => sessionRelay,
      projectAccess,
      dispatchInternalGetJson,
      dispatchInternalPostJson,
      emitDaemonEvent,
    });
    const { warRoomOrgan, adaptiveSwarmOrgan, isArtifactWorkspaceOpen } = organsRegistry;
    workflowLoopOrgan = organsRegistry.workflowLoopOrgan;
    hotOrgans = organsRegistry.hotOrgans;
    daemonDisposers.push(() => organsRegistry.dispose());

    const { invokeOrganCall } = createOrganDispatcher({
      organsRegistry,
      resolveWorkspaceEntry,
      invokeKernelToolWithShortcuts,
      getSafety: () => safety,
      getPolicyRules: () => policyRules,
      getSessionRelay: () => sessionRelay,
      getExtensionSlots: () => extensionSlots,
      snapshotShells,
      dispatchInternalPostJson,
      emitDaemonEvent,
    });

    // Auto-sense kernel events (mobile / preview / fleet / approval) into surface pulse (never loops on surface.updated).
    const offSurfaceSense = pool.subscribeAllEvents((eventName, payload) => {
      if (!eventName || eventName === "surface.updated") return;
      if (eventName === "mobile.updated" || eventName === "mobile.pair_request") {
        surface.recordAutoPulse({
          autoModule: "mobile",
          actionSummary: eventName === "mobile.pair_request" ? "收到新的手机配对请求" : "手机伴侣状态已同步",
          ...(eventName === "mobile.pair_request" ? { attentionState: "need_human", attentionText: "有新手机请求配对，等你确认" } : {}),
          reason: "手机通道活动",
        });
      } else if (eventName === "preview.updated" || eventName === "preview.approved") {
        const label = typeof payload?.label === "string" && payload.label.trim() ? payload.label.trim() : "最新成品预览";
        surface.recordAutoPulse({
          autoModule: "preview",
          actionSummary: eventName === "preview.approved" ? `预览已验收通过：${label}` : `已生成新预览成品：${label}`,
          artifact: { kind: "preview", label, detail: eventName === "preview.approved" ? "已验收" : "待查看" },
          reason: "成品预览更新",
        });
      } else if (eventName === "question.opened" || eventName === "remote.approval") {
        surface.recordAutoPulse({
          autoModule: "fleet",
          actionSummary: typeof payload?.topic === "string" && payload.topic.trim() ? `待拍板：${payload.topic.trim()}` : "有协作事项等待你确认",
          attentionState: "need_human",
          attentionText: "停下来等你拍板",
          reason: "协作待拍板",
        });
      } else if (eventName === "question.resolved") {
        if (payload?.questionId) {
          mobileHost?.recordResolvedApproval?.({
            questionId: String(payload.questionId),
            ...(payload.workspaceDir ? { workspaceDir: payload.workspaceDir } : {}),
            choice: String(payload.answer || "resolved"),
            resolvedAt: String(payload.at || new Date().toISOString()),
            resolvedBy: String(payload.actor || "desktop"),
          });
        }
      } else if (eventName === "ticket.dispatched" || eventName === "ticket.started" || eventName === "ticket.submitted" || eventName === "ticket.reworked" || eventName === "ticket.completed" || eventName === "ticket.done") {
        const title = typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim() : (payload?.ticketId || "协作工单");
        const stageText = eventName === "ticket.dispatched"
          ? `主脑派活：${title}`
          : eventName === "ticket.started"
            ? `工人干活：${title}`
            : eventName === "ticket.submitted"
              ? `提交独立验收：${title}`
              : eventName === "ticket.reworked"
                ? `验收打回返工：${title}`
                : `独立验收通过：${title}`;
        surface.recordAutoPulse({
          autoModule: "fleet",
          actionSummary: stageText,
          reason: "主脑-工人-独立验收闭环",
        });
      }
    });
    daemonDisposers.push(() => { if (typeof offSurfaceSense === "function") offSurfaceSense(); });

    // 6. Boot primary workspace kernel and attach the WebServer bridge.
    pool.primary.loader.attachWebServer(webServer);
    pool.primary.startPromise = pool.primary.loader.start();
    const bootResult = await pool.primary.startPromise;
    if (!bootResult?.ok && !pool.primary.loader.getKernel()) {
      await pool.stopAll().catch(() => {});
      throw new Error(bootResult?.error || "Failed to boot Exoskeleton workbench kernel");
    }

    // 7. Mount remote tunnel, FRP, mobile relay, project rooms & mobile host routes
    remoteTunnel = mountRemoteTunnelRoutes(webServer, {
      exoHome,
      checkLocalAccess: checkLocalDaemonAccess,
      verifyBearerToken: (tok) => remoteTokenReader.verifyToken(tok),
      getRemoteToken: () => remoteTokenReader.getToken(),
      getPort: () => actualPort,
      getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
      discoveryPort: options.discoveryPort !== undefined ? options.discoveryPort : (isIsolated ? null : 8956),
      sleepGuardDriver: options.sleepGuardDriver ?? (isIsolated ? { start() {}, stop() {} } : undefined),
      ...(typeof options.findCloudflaredFn === "function" ? { findCloudflaredFn: options.findCloudflaredFn } : {}),
      ...(typeof options.spawnFn === "function" ? { spawnFn: options.spawnFn } : {}),
      ...(typeof options.networkInterfacesFn === "function" ? { networkInterfacesFn: options.networkInterfacesFn } : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => remoteTunnel.dispose());

    frpTunnel = mountFrpTunnelRoutes(webServer, {
      exoHome,
      checkLocalAccess: checkLocalDaemonAccess,
      onPublicUrlChanged: (url) => remoteTunnel.setFrpPublicUrl(url),
      handleStreamUpgrade: (req, socket, head) => (e2eeStream ? e2eeStream.handleUpgrade(req, socket, head) : false),
      emitEvent: emitDaemonEvent,
      ...(options.frpOptions && typeof options.frpOptions === "object" ? options.frpOptions : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => frpTunnel.dispose());

    const firstUpgrade = createFirstUpgrade({ exoHome });
    mobileRelay = mountMobileRelayRoutes(webServer, {
      exoHome,
      getFirstUpgrade: firstUpgrade.status,
      checkLocalAccess: checkLocalDaemonAccess,
      checkMobileAccess: checkCortexAccess,
      getE2eeStream: () => e2eeStream,
      emitEvent: emitDaemonEvent,
      touchActivity: () => remoteTunnel.touchActivity(),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => mobileRelay.dispose());

    const codexMobile = (isIsolated || liveHostDiscoveryBlocked) ? null : createCodexMobile({
      exoHome,
      allowed: (workspaceDir) =>
        safety.checkExecutionAllowed({ readOnly: false })?.allowed === true
        && policyRules.checkAction({ project: basename(workspaceDir), provider: "codex" })?.allowed === true,
    });

    group = createProjectRoom({
      exoHome,
      workspaces: () => {
        const active = normalizeWorkspaceKey(pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir);
        return {
          workspaces: (pool?.listWorkspaces?.() ?? [initialWorkspaceDir]).map((workspaceDir) => ({
            workspaceDir,
            name: basename(workspaceDir) || workspaceDir,
            isActive: normalizeWorkspaceKey(workspaceDir) === active,
          })),
        };
      },
      resolveProject: (workspaceDir) => resolveWorkspaceEntry({ workspaceDir }),
      getRelay: () => sessionRelay,
      getCodex: () => codexMobile,
      allowed: (dir, provider = "project-room") =>
        safety.checkExecutionAllowed({ readOnly: false })?.allowed === true
        && policyRules.checkAction({ project: basename(dir), provider })?.allowed === true,
      scriptPath: join(PKG_ROOT, "scripts", "exo-room.mjs"),
      emitEvent: (ev, payload) => {
        emitDaemonEvent(ev, payload);
        if (ev === "room.needs_human" && surface) {
          const who = typeof payload?.from === "string" && payload.from.trim() ? payload.from.trim() : "群成员";
          const txt = typeof payload?.summary === "string" && payload.summary.trim() ? payload.summary.trim() : "有事项需要你拍板";
          surface.recordAutoPulse({
            autoModule: "rooms",
            actionSummary: `${who} 在群里等你指示：${txt}`,
            attentionState: "need_human",
            attentionText: `${who} 在群里停下来等你指示`,
            reason: "群聊主动请示",
          });
        }
      },
    });
    const projectReceiver = async () => visibleAg.merge(await group.receiver());
    projectReceiverRef = projectReceiver;

    const sendMaterials = createPeekMaterials({
      materialStore,
      getRelay: () => sessionRelay,
      codexMobile,
      projectReceiver,
      getDirect: () => aiDiscovery.getDirectBrainState(),
      allowed: (dir, provider) =>
        safety.checkExecutionAllowed({ readOnly: false })?.allowed === true
        && policyRules.checkAction({ project: basename(dir), provider })?.allowed === true,
    });
    daemonDisposers.push(
      mountPeekMaterialRoute(webServer, {
        handle: sendMaterials,
        checkLocal: checkLocalDaemonAccess,
        read: readDirectBody,
        sendJson,
      }),
    );

    const sessionHistory = (input) =>
      getSessionHistory(input, {
        projectActivity: (workspaceDir) => {
          if (!pool.listWorkspaces().some((w) => isSameFsPath(w, workspaceDir))) return null;
          const entry = resolveWorkspaceEntrySync({ workspaceDir });
          const timeline = isSameFsPath(entry?.workspaceDir, workspaceDir)
            && entry.loader?.getKernel?.()?.getChassis?.()?.timeline;
          if (!timeline) return null;
          return { workspaceDir, events: timeline.readView?.() ?? timeline.readAll() };
        },
        sessionRelay,
        describeHistory: describeHistoryForSessionRead,
        readAgHistory: visibleAg.read,
        registerMedia: sessionMedia.register,
        ...(isKnownAntigravitySession ? { isKnownAntigravitySession } : {}),
        getAntigravityApi: () => mobileHost?.antigravityApi,
        dirs: pool.listWorkspaces(),
      });

    const projectRoomRoutes = mountProjectRoomRoutes(webServer, { group });
    daemonDisposers.push(() => projectRoomRoutes.dispose());

    // Harness v2 (F1): Dual-speed timeline v2, sessions overview, on-demand 3-line catchup & mobile session delegate
    const roomSummary = createRoomSummaryHandlers({
      checkAccess: checkCortexAccess,
      getSessions: async (q) => sessionRelay.listAllSessions({
        ...(q?.hostId ? { hostId: q.hostId } : {}),
        ...(q?.workspaceDir ? { workspaceDir: q.workspaceDir } : {}),
      }),
      getRooms: async () => group.run({ action: "projects", summary: "overview" }),
      pairedPhone: () => {
        const st = remoteTunnel?.getRemoteStatus?.();
        return { paired: Boolean(st?.hasKey || st?.paired || st?.keyId) };
      },
      getRoomMessages: async (roomId) => {
        const pages = [];
        let cursor = undefined;
        for (let i = 0; i < 5; i += 1) {
          const res = await group.run({
            action: "history",
            workspaceDir: roomId,
            ...(cursor ? { cursor } : {}),
          });
          if (!res?.ok || !Array.isArray(res.messages)) {
            if (i === 0) return res || { ok: false, error: "读取群消息失败" };
            break;
          }
          pages.unshift(...res.messages);
          if (!res.nextCursor) break;
          cursor = res.nextCursor;
        }
        return { ok: true, roomId, messages: pages };
      },
    });
    daemonDisposers.push(roomSummary.mount(webServer, "anonymous"));

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/mobile/delegate-session",
        auth: "anonymous",
        async handler(req, res) {
          const gate = checkCortexAccess(req);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
          const normalizeDelegateReceipt = (raw, meta = {}) => {
            const d = (raw && typeof raw.delivery === "object" && raw.delivery) ? raw.delivery : (raw || {});
            const rawStatus = String(raw?.status || raw?.state || raw?.deliveryStatus || d.deliveryStatus || "").trim().toLowerCase();
            let status = "queued";
            if (raw?.completed === true || rawStatus === "replied" || rawStatus === "done" || rawStatus === "completed") status = "replied";
            else if (rawStatus === "in_progress" || rawStatus === "working") status = "working";
            else if (rawStatus === "inserted" || rawStatus === "injected_via_hook" || rawStatus === "sent_live" || rawStatus === "created_live" || rawStatus === "acknowledged") status = "sent";
            else if (rawStatus.includes("reject")) status = "rejected";
            else if (rawStatus.includes("fail") || rawStatus.includes("error")) status = "failed";
            else if (rawStatus.includes("cancel")) status = "cancelled";
            else if (rawStatus.includes("queue")) status = "queued";
            const readConfirmed = Boolean(
              raw?.readConfirmed === true
              || d.ackStatus === "acknowledged"
              || d.ackStatus === "done"
              || Boolean(d.pulledAt)
              || raw?.wakeState === "inserted"
              || raw?.completed === true
            );
            const resolvedRequestId = String(raw?.requestId || d.idempotencyKey || meta.requestId || "").trim();
            const resolvedDeliveryId = String(raw?.deliveryId || d.deliveryId || meta.deliveryId || "").trim();
            const replyPreview = String(raw?.replyPreview || raw?.reply || d.reply || raw?.message || "").trim();
            return {
              ...raw,
              ok: raw?.ok === true,
              ...(resolvedRequestId ? { requestId: resolvedRequestId } : {}),
              ...(resolvedDeliveryId ? { deliveryId: resolvedDeliveryId } : {}),
              ...(meta.idempotencyKey ? { idempotencyKey: meta.idempotencyKey } : {}),
              ...(meta.hostId ? { targetHostId: meta.hostId, hostId: meta.hostId } : {}),
              ...(meta.sessionId ? { targetSessionId: meta.sessionId, sessionId: meta.sessionId } : {}),
              ...(meta.workspaceDir ? { workspaceDir: meta.workspaceDir } : {}),
              ...(meta.refMessageId ? { refMessageId: meta.refMessageId } : {}),
              ...(meta.refVersionId ? { refVersionId: meta.refVersionId } : {}),
              status,
              state: status,
              readConfirmed,
              liveState: status === "replied" ? "replied" : (status === "working" ? "working" : (status === "failed" || status === "rejected" ? "offline" : "waiting")),
              ...(replyPreview ? { replyPreview } : {}),
            };
          };
          const method = (req.method || "GET").toUpperCase();
          if (method === "GET") {
            const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
            const hostId = String(sp.get("targetHostId") || sp.get("hostId") || "").trim().toLowerCase();
            const sessionId = String(sp.get("targetSessionId") || sp.get("sessionId") || "").trim();
            const workspaceDir = String(sp.get("workspaceDir") || "").trim();
            const requestId = String(sp.get("requestId") || sp.get("idempotencyKey") || "").trim();
            const deliveryId = String(sp.get("deliveryId") || "").trim();
            const deviceId = String(sp.get("deviceId") || "mobile-delegate").trim();
            if (hostId === "codex" && codexMobile?.readCodexMobile) {
              const r = await codexMobile.readCodexMobile({
                deviceId, sessionId, workspaceDir, allowCrossWorkspace: true, requestId, deliveryId,
              });
              sendJson(res, r?.ok ? 200 : (r?.status || 404), normalizeDelegateReceipt(r, { hostId, sessionId, workspaceDir, requestId, deliveryId }));
              return;
            }
            const out = await sessionRelay.getDeliveryStatus({ deliveryId, conversationId: sessionId, hostId });
            sendJson(res, out?.ok ? 200 : (out?.status || 404), normalizeDelegateReceipt(out, { hostId, sessionId, workspaceDir, requestId, deliveryId }));
            return;
          }
          if (method !== "POST") {
            res.setHeader?.("allow", "GET, POST");
            sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST" });
            return;
          }
          let body;
          try { body = await readJsonBody(req); } catch { sendJson(res, 400, { ok: false, error: "无法解析跨端委派请求" }); return; }
          const hostId = String(body?.targetHostId || body?.hostId || "").trim().toLowerCase();
          const sessionId = String(body?.targetSessionId || body?.sessionId || "").trim();
          const workspaceDir = String(body?.workspaceDir || "").trim();
          const requestId = String(body?.requestId || body?.idempotencyKey || "").trim();
          const idempotencyKey = String(body?.idempotencyKey || body?.requestId || "").trim();
          const deliveryId = String(body?.deliveryId || "").trim();
          const refMessageId = String(body?.refMessageId || "").trim();
          const refVersionId = String(body?.refVersionId || "").trim();
          const deviceId = String(body?.deviceId || "mobile-delegate").trim();
          const text = String(body?.instruction || body?.text || body?.message || "").trim();
          const meta = { hostId, sessionId, workspaceDir, requestId, idempotencyKey, deliveryId, refMessageId, refVersionId };
          if (String(body?.action || "").toLowerCase() === "receipt") {
            if (hostId === "codex" && codexMobile?.readCodexMobile) {
              const r = await codexMobile.readCodexMobile({
                deviceId, sessionId, workspaceDir, allowCrossWorkspace: true, requestId, deliveryId,
              });
              sendJson(res, r?.ok ? 200 : (r?.status || 404), normalizeDelegateReceipt(r, meta));
              return;
            }
            const out = await sessionRelay.getDeliveryStatus({ deliveryId, conversationId: sessionId, hostId });
            sendJson(res, out?.ok ? 200 : (out?.status || 404), normalizeDelegateReceipt(out, meta));
            return;
          }
          if (!hostId || !sessionId || !text) {
            sendJson(res, 400, { ok: false, error: "请提供目标宿主、目标会话编号与明确指令。" });
            return;
          }
          if (hostId === "codex" && codexMobile?.sendCodexMobile) {
            const r = await codexMobile.sendCodexMobile({
              deviceId,
              sessionId,
              workspaceDir,
              allowCrossWorkspace: true,
              requestId: requestId || undefined,
              text,
              timeoutMs: body?.waitForReply ? 15000 : 0,
            });
            sendJson(res, r?.ok ? 200 : (r?.status || 400), normalizeDelegateReceipt(r, meta));
            return;
          }
          const r = await sessionRelay.sendToSession({
            targetHostId: hostId,
            targetSessionId: sessionId,
            workspaceDir: workspaceDir || undefined,
            fromHost: "shellmind",
            mode: "existing",
            wake: "existing",
            idempotencyKey: requestId || undefined,
            title: "手机跨端委派",
            message: text,
          });
          sendJson(res, r?.ok ? 200 : (r?.status || 400), normalizeDelegateReceipt(r, meta));
        },
      }),
    );

    const updates = createMobileUpdate({ exoHome, preferLite: true });
    mobileHost = mountMobileHostRoutes(webServer, {
      exoHome,
      isIsolated,
      ...(typeof options.antigravityBrainDir === "string" ? { antigravityBrainDir: options.antigravityBrainDir } : {}),
      materialStore,
      sessionMedia,
      mobileUpdate: updates.run,
      projectRoom: group.run,
      projectReceiver,
      sessionHistory,
      getSessionRelay: () => sessionRelay,
      codexMobile,
      checkAccess: checkCortexAccess,
      disableHostProcessDiscovery: liveHostDiscoveryBlocked,
      allowLiveHostDiscovery: options.allowLiveHostDiscovery === true,
      getConnectedShells: () => snapshotShells().connectedShells,
      getStateSnapshot: () =>
        mobileWorkspaceState(pool?.primary?.loader?.getKernel?.(), pool?.primary?.workspaceDir || initialWorkspaceDir, "tickets"),
      getAllStateSnapshots: () => mobileWorkspaceRows("status"),
      getTaskGlass: () => surface.getState().taskGlass,
      getRemoteStatus: () => remoteTunnel.getRemoteStatus(),
      getWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      invokeKernelTool: async (name, args, ctx) => {
        if (!ctx?.workspaceDir) return pool?.primary?.loader?.getKernel?.()?.handleTool?.(name, args, ctx);
        const target = await resolveWorkspaceEntry({ workspaceDir: ctx.workspaceDir });
        if (!target.ok || !target.kernel) throw new Error(target.error || "无法确认审批记录所属项目");
        return target.kernel.handleTool(name, args, ctx);
      },
      resolveQuestionAcrossWorkspaces,
      searchMemory: (query) => cortex.search({ query, includeArchive: false, includeTape: false, topK: 4 }),
      emitEvent: emitDaemonEvent,
      touchActivity: () => remoteTunnel.touchActivity(),
      startedAtMs,
      version,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => mobileHost.dispose());

    // 8. Organ call route, builtin kits, handoff inbox, policies, web-AI, session relay & review guard
    const organRoute = mountOrganCallRoute(webServer, { invokeOrganCall });
    daemonDisposers.push(() => organRoute.dispose());

    const builtinKits = mountBuiltinKitsRoutes(webServer, {
      pkgRoot: PKG_ROOT,
      checkAccess: checkLocalDaemonAccess,
      invokeOrganCall,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => builtinKits.dispose());

    const handoffInbox = mountHandoffInboxRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      resolveWorkspace: resolveWorkspaceEntry,
      emitEvent: (ev, payload) => {
        emitDaemonEvent(ev, payload);
        if (ev === "handoff.queued" || ev === "handoff.delivered") {
          surface.recordAutoPulse({
            actionSummary: `收到交接便笺：${payload?.title || "新消息"}（来自 ${payload?.fromHost || "协作助手"}，未改动当前文稿）`,
            reason: "跨会话交接便笺",
          });
        }
      },
      tryLiveDeliver: async (note) => {
        const shells = snapshotShells().connectedShells || [];
        const liveTarget = shells.find((s) =>
          s && s.connected !== false && s.callable === true
          && Array.isArray(s.provides)
          && s.provides.some((p) => p?.id === "session.sendMessage" || p?.id === "chat.sendMessage"),
        );
        if (!liveTarget) {
          return {
            delivered: false,
            reason: "当前在线宿主未开放向既有会话直发通道，已安全存入目标项目交接邮筒（未改动任何正在编辑的文件）。",
          };
        }
        const borrowed = await dispatchInternalPostJson(`${API_PREFIX}/bus/borrow`, {
          targetHostId: liveTarget.hostId,
          capability: "session.sendMessage",
          fromHost: note.fromHost || "handoff-inbox",
          task: note.copyableSummary,
          args: {
            noteId: note.noteId,
            workspaceDir: note.targetWorkspaceDir,
            ...(note.targetSessionId ? { sessionId: note.targetSessionId } : {}),
            title: note.title,
            message: note.message,
            readOnlyHandoff: true,
          },
          idempotent: true,
        });
        if (borrowed.data?.ok === true) {
          return { delivered: true, hostId: liveTarget.hostId, reason: `已实时送达 ${liveTarget.hostName || liveTarget.hostId}。` };
        }
        return {
          delivered: false,
          reason: borrowed.data?.error || borrowed.data?.message || "目标宿主未能实时直发，已安全存入目标项目交接邮筒。",
        };
      },
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => handoffInbox.dispose());

    policyRules = mountPolicyRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => policyRules.dispose());

    const browserWebAi = mountBrowserWebAiRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      ...(options.browserWebAiOpts && typeof options.browserWebAiOpts === "object" ? options.browserWebAiOpts : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => browserWebAi.dispose());

    sessionRelay = mountSessionRelayRoutes(webServer, {
      codexReturnEnabled: !isIsolated && !liveHostDiscoveryBlocked,
      ...(allowDirectNativeHistory ? { dshRoot: join(homedir(), ".dsh") } : {}),
      codexMobile,
      browserWebAi,
      projectAccess,
      exoHome,
      allowWake: () => safety.checkExecutionAllowed({ readOnly: false }),
      checkAccess: checkLocalDaemonAccess,
      getConnectedShells: () => snapshotShells().connectedShells,
      getAntigravityApi: () => mobileHost?.antigravityApi || null,
      handoffInbox,
      evaluatePolicy: (o) => policyRules.checkAction(o),
      emitEvent: (ev, payload) => {
        emitDaemonEvent(ev, payload);
        if (ev === "session.message_sent" || ev === "session.message_injected") {
          surface.recordAutoPulse({
            actionSummary: `跨软件消息已送达 ${payload?.targetHostId || "目标宿主"}${payload?.targetSessionId ? ` (${payload.targetSessionId.slice(0, 12)})` : ""}`,
            reason: "跨会话通信",
          });
        }
      },
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => sessionRelay.dispose());

    reviewAndGuard = mountReviewAndGuardRoutes(webServer, {
      allowArtifactWrite: (dir) =>
        isArtifactWorkspaceOpen(dir)
        && safety.checkExecutionAllowed({ readOnly: false })?.allowed === true
        && policyRules.checkAction({ project: basename(dir), provider: "artifact" })?.allowed === true,
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      dispatchToHost: (payload) => sessionRelay.sendToSession(payload),
      invokeOrgan: (payload) => invokeOrganCall(payload),
      listAllSessions: (q) => sessionRelay.listAllSessions(q || {}),
      getConnectedShells: () => snapshotShells().connectedShells,
      getHotOrganIds: () => [...hotOrgans.keys()],
      listExtensions: () => (extensionSlots ? extensionSlots.listExtensions() : { extensions: [] }),
      getWorkspacePreviews: (wsDir) => {
        try {
          const entry = resolveWorkspaceEntrySync({ workspaceDir: wsDir });
          const versions = entry?.loader?.getKernel?.()?.getState?.()?.previews?.versions;
          return Array.isArray(versions) ? versions : [];
        } catch {
          return [];
        }
      },
      onReviewResolved: (record, resolution, reqWsDir) => {
        const targetWs = record?.workspaceDir || reqWsDir || "";
        if (!targetWs) return;
        try {
          const entry = resolveWorkspaceEntrySync({ workspaceDir: targetWs });
          const kernel = entry?.loader?.getKernel?.();
          if (!kernel || typeof kernel.handleTool !== "function") return;
          const labels = {
            adopt_a: "采纳意见 A",
            adopt_b: "采纳意见 B",
            accept_partial: "按已有结果收口",
            merge_compromise: "折中合并",
            request_more_evidence: "打回补充实测",
            dismiss: "归档移除",
            retry: "归档并准备重新复核",
          };
          const label = labels[resolution?.choice] || resolution?.choice || "已定案";
          const noteText = resolution?.note ? `（${resolution.note}）` : "";
          void Promise.resolve(kernel.handleTool("wb_sync", {
            to: "broadcast",
            topic: `复核定案 · ${record?.topic || record?.compareId || "多方复核"}`,
            message: `复核记录「${record?.topic || record?.compareId}」已完成人工定案：${label}${noteText}`,
          }, { actor: resolution?.actor || "human", role: "human" })).catch(() => {});
        } catch { /* non-fatal timeline mirror */ }
      },
      emitEvent: (ev, payload) => {
        emitDaemonEvent(ev, payload);
        if (ev === "artifact.human_modified") {
          surface.recordAutoPulse({
            actionSummary: `检测到人类手改「${payload?.relPath || "成品"}」（升至 ${payload?.versionId || "新版"}），请按新版核对后再保存`,
            reason: "人类手改防覆盖守卫",
          });
        }
      },
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => reviewAndGuard.dispose());

    // 9. Project resume, extensions, spaces, capability registry, handoff pack, USB & mobile file share
    const projectResume = mountProjectResumeRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      resolveWorkspace: resolveWorkspaceEntry,
      getAllStateSnapshots: () => mobileWorkspaceRows("overview"),
      getUnreadHandoffs: (wsDir) => handoffInbox.getUnreadForWorkspace(wsDir),
      getReviewCompares: (wsDir) => reviewAndGuard.listCompares(wsDir)?.items || [],
      getPolicies: () => policyRules.getPolicies(),
      listPendingProposals: () => cortex.listPendingProposals(),
      listPreferences: () => cortex.listPreferences(),
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => projectResume.dispose());

    extensionSlots = mountExtensionSlotRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      getOrigin: () => origin,
      getAllowedWorkspaces: () => pool?.listWorkspaces?.() || [initialWorkspaceDir],
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => extensionSlots.dispose());

    const spaceRecipes = mountSpaceRecipeRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      getWorkspacesPayload: buildWorkspacesPayload,
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      getStateSnapshot: (wsDir) => {
        try {
          const entry = wsDir ? resolveWorkspaceEntrySync({ workspaceDir: wsDir }) : pool?.resolveEntry?.({});
          return entry?.loader?.getKernel?.()?.getState?.() ?? null;
        } catch {
          return null;
        }
      },
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => spaceRecipes.dispose());

    const capabilityRegistry = mountCapabilityRegistryRoutes(webServer, {
      checkAccess: checkLocalDaemonAccess,
      getExtensions: () => extensionSlots.listExtensions(),
      getWebAiStatus: () => browserWebAi.getStatus(),
      sendJson,
    });
    daemonDisposers.push(() => capabilityRegistry.dispose());

    handoffPack = mountHandoffPackRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      resolveWorkspace: resolveWorkspaceEntry,
      getStateSnapshot: (wsDir) => {
        try {
          const entry = wsDir ? resolveWorkspaceEntrySync({ workspaceDir: wsDir }) : pool?.resolveEntry?.({});
          return entry?.loader?.getKernel?.()?.getState?.() ?? null;
        } catch {
          return null;
        }
      },
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      getReviewCompares: (wsDir) => reviewAndGuard.listCompares(wsDir)?.items || [],
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => handoffPack.dispose());

    const usbIgnite = mountUsbIgniteRoutes(webServer, {
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => usbIgnite.dispose());

    const mobileFileShare = mountMobileFileShareRoutes(webServer, {
      firstUpgrade,
      pairedEnvelope: (req) =>
        req.exoAuthenticatedEnvelope === true
        && /^Bearer\s+\S+$/i.test(headerValue(req, "authorization"))
        && checkCortexAccess(req).ok,
      checkAccess: checkCortexAccess,
      getWorkspaceDirs: () => {
        const list = pool?.listWorkspaces?.();
        return Array.isArray(list)
          ? list.map((w) => (typeof w === "string" ? w : w?.workspaceDir)).filter(Boolean)
          : [initialWorkspaceDir];
      },
      extraRoots: isIsolated ? [] : [{ dir: join(homedir(), ".gemini", "antigravity", "brain"), label: "反重力产物" }],
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => mobileFileShare.dispose());

    // 10. Full-duplex E2EE stream, asset cards, agent manifest & MCP HTTP
    const streamHandlers = createE2eeStreamHandlers({
      materialStore,
      exoHome,
      projectReceiver,
      sessionHistory,
      codexMobile,
      sessionRelay,
      projectResume,
      handoffPack,
      safety,
      usbIgnite,
      mobileFileShare,
      resolveWorkspaceEntry,
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      buildWorkspacesPayload,
      getAllStateSnapshots: () => mobileWorkspaceRows("attach"),
      dispatchInternalPostJson,
      dispatchInternalGetJson,
      invokeKernelToolForWorkspace: async (wsDir, toolName, toolArgs, ctx) => {
        const resolved = await resolveWorkspaceEntry({ workspaceDir: wsDir || undefined });
        if (!resolved.ok) return { ok: false, error: resolved.error };
        return resolved.kernel?.handleTool?.(toolName, toolArgs, ctx);
      },
    });

    e2eeStream = createE2eeStreamServer({
      getKeyMeta: () => remoteTunnel.getKeyMeta(),
      verifyBearerToken: (tok) => remoteTokenReader.verifyToken(tok),
      emitEvent: emitDaemonEvent,
      touchActivity: () => remoteTunnel.touchActivity(),
      onSessionAttach: streamHandlers.onSessionAttach,
      onSessionSend: streamHandlers.onSessionSend,
      onDecisionResolve: streamHandlers.onDecisionResolve,
      onControlAction: streamHandlers.onControlAction,
      onMobileCapabilities: (id, ver) => mobileRelay.reportConnected(id, ver, "stream"),
      onMobileInstallation: (id, value) => mobileRelay.recordInstallation(id, value),
      onMobileReportOpened: (id, reportId) => mobileRelay.reportOpened(id, reportId),
      onRelayAck: ({ deviceId, commandId, ackedAt }) => {
        try { mobileRelay.acknowledgeCommand({ deviceId, commandId, receivedAt: ackedAt }); } catch { /* ignore */ }
      },
      onRelayResult: (receipt) => {
        try { mobileRelay.submitCommandResult(receipt); } catch { /* ignore */ }
      },
    });
    daemonDisposers.push(() => e2eeStream.dispose());

    const onStreamDecisionMirror = (eventName, payload) => {
      if (eventName === "e2ee.stream.connected") mobileRelay.reportConnected(payload.deviceId, undefined, "connected");
      if (eventName === "e2ee.stream.disconnected") mobileRelay.reportConnected(payload.deviceId, undefined, "disconnected");
      try { streamHandlers.forwardDaemonEventToStream(e2eeStream, eventName, payload); } catch { /* ignore */ }
    };
    daemonEventListeners.add(onStreamDecisionMirror);
    daemonDisposers.push(() => daemonEventListeners.delete(onStreamDecisionMirror));

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/e2ee/stream/status",
        auth: "anonymous",
        handler: (req, res) => {
          const g = checkCortexAccess(req);
          if (!g.ok) { sendJson(res, g.status, { ok: false, error: g.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("allow", "GET");
            sendJson(res, 405, { ok: false, error: "仅支持 GET" });
            return;
          }
          sendJson(res, 200, e2eeStream.getStatus());
        },
      }),
    );

    const harnessAssets = mountHarnessAssetCardRoutes(webServer, {
      exoHome,
      repoRoot: PKG_ROOT,
      disableLiveHostDiscovery: isIsolated || liveHostDiscoveryBlocked,
      ...(options.assetCardOptions && typeof options.assetCardOptions === "object" ? options.assetCardOptions : {}),
      checkAccess: checkLocalDaemonAccess,
      getConnectedShells: () => snapshotShells().connectedShells,
      getAntigravityApi: () => mobileHost?.antigravityApi || null,
      listAllSessions: () => sessionRelay.listAllSessions({}),
      getWebAiStatus: () => browserWebAi.getStatus(),
      getRemoteStatus: () => remoteTunnel.getRemoteStatus(),
      getFrpStatus: () => frpTunnel.getStatus(),
      getMobileRelayStatus: () => mobileRelay.getStatus(),
      getE2eeStreamStatus: () => e2eeStream.getStatus(),
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => harnessAssets.dispose());

    const agentManifest = mountAgentManifestRoutes(webServer, {
      exoHome,
      version,
      startedAtMs,
      checkAccess: checkLocalDaemonAccess,
      getOrigin: () => origin,
      getPort: () => actualPort,
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      resolveWorkspace: resolveWorkspaceEntry,
      getWorkspacesPayload: buildWorkspacesPayload,
      getWorkspacesOverview: () => projectResume.buildWorkspacesOverview(),
      getUnreadHandoffs: (wsDir) => handoffInbox.getUnreadForWorkspace(wsDir),
      getConnectedShells: () => snapshotShells().connectedShells,
      getCapabilities: getCapabilitiesPayload,
      getAntigravityApi: () => mobileHost?.antigravityApi || null,
      listAllSessions: (q) => sessionRelay.listAllSessions(q),
      getRemoteStatus: () => remoteTunnel.getRemoteStatus(),
      getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
      getPolicies: () => policyRules.getPolicies(),
      getSafetyStatus: () => safety.getStatus(),
      getFrpStatus: () => frpTunnel.getStatus(),
      getMobileRelayStatus: () => mobileRelay.getStatus(),
      getE2eeStreamStatus: () => e2eeStream.getStatus(),
      getHandoffReadySummary: () => handoffPack.listReady(),
      getExtensionsSummary: () => extensionSlots.listExtensions({ includeBuiltin: true }),
      getWebAiStatus: () => browserWebAi.getStatus(),
      getAssetCardsSummary: () => harnessAssets.getCompactSummary(),
      listPreferences: () => cortex.listPreferences(),
      getHotOrganIds: () => [...hotOrgans.keys()],
      sendJson,
    });
    daemonDisposers.push(() => agentManifest.dispose());

    const mcpHttp = mountMcpHttpRoutes(webServer, {
      isArtifactWorkspaceOpen,
      checkAccess: checkLocalDaemonAccess,
      cortex,
      resolveWorkspace: resolveWorkspaceEntry,
      getUnreadHandoffs: (wsDir, sid) => handoffInbox.getUnreadForWorkspace(wsDir, sid),
      getActivePolicies: () => policyRules.getPolicies(),
      getRecentCompares: (wsDir) => reviewAndGuard.listCompares(wsDir)?.items || [],
      getExtensionsSummary: () => extensionSlots.listExtensions({ includeBuiltin: true }),
      invokeKernelTool: async (name, args, ctx = {}) => {
        const resolved = await resolveWorkspaceEntry({ workspaceDir: ctx?.workspaceDir, sessionId: ctx?.sessionId });
        if (!resolved.ok) {
          const err = new Error(resolved.error);
          err.status = resolved.status;
          err.reason = resolved.reason;
          throw err;
        }
        return resolved.kernel ? invokeKernelToolWithShortcuts(resolved.kernel, resolved.workspaceDir, name, args, ctx) : undefined;
      },
      managePreview: async (args = {}, ctx = {}) => {
        const resolved = await resolveWorkspaceEntry({ workspaceDir: ctx?.workspaceDir ?? args?.workspaceDir, sessionId: ctx?.sessionId ?? args?.sessionId });
        if (!resolved.ok) return { ok: false, status: resolved.status, reason: resolved.reason, error: resolved.error };
        const previewOp = String(args.previewOp || args.op || "register").trim().toLowerCase();
        return resolved.kernel ? invokeKernelToolWithShortcuts(
          resolved.kernel,
          resolved.workspaceDir,
          "wb_plan",
          {
            action: "preview",
            op: previewOp,
            ...(args.filePath ? { filePath: args.filePath } : {}),
            ...(args.html !== undefined ? { html: args.html } : {}),
            ...(args.content !== undefined ? { content: args.content } : {}),
            ...(args.autoSwitch !== undefined ? { autoSwitch: args.autoSwitch } : {}),
            ...(args.versionId ? { versionId: args.versionId } : {}),
            ...(args.label ? { label: args.label } : {}),
            ...(args.kind ? { kind: args.kind } : {}),
            ...(Array.isArray(args.items) ? { items: args.items } : {}),
          },
          { actor: ctx?.actor || "mcp-http", role: ctx?.role || "coordinator", ...(ctx?.sessionId ? { sessionId: ctx.sessionId } : {}) },
        ) : undefined;
      },
      callOrgan: invokeOrganCall,
      getCapabilities: getCapabilitiesPayload,
      getAdapterSpec: () => buildAdapterSpec({ version, origin, apiBase, uiUrl }),
      getStateSnapshot: async (ctx = {}) => {
        const resolved = await resolveWorkspaceEntry({ workspaceDir: ctx?.workspaceDir, sessionId: ctx?.sessionId });
        if (!resolved.ok) return { ok: false, status: resolved.status, reason: resolved.reason, error: resolved.error };
        return resolved.kernel?.getState?.() ?? { workspaceDir: resolved.workspaceDir };
      },
      getHotOrganIds: () => [...hotOrgans.keys()],
      version,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => mcpHttp.dispose());

    // 11. HTTP Server & WebSocket Upgrade listener
    const server = http.createServer((req, res) => {
      if (remoteTunnel.enforceRemoteE2eeGuard(req, res)) return;
      void webServer.dispatch(req, res);
    });
    server.on("upgrade", (req, socket, head) => {
      if (e2eeStream && e2eeStream.handleUpgrade(req, socket, head)) return;
      const hasRemoteHdr = Boolean(
        headerValue(req, "cf-connecting-ip")
        || headerValue(req, "x-forwarded-for")
        || headerValue(req, "x-real-ip")
        || headerValue(req, "forwarded")
        || headerValue(req, "x-exo-via"),
      );
      const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
      const isRemote = hasRemoteHdr || Boolean(rawAddr && !isLoopbackAddress(rawAddr));
      const statusCode = isRemote ? 426 : 404;
      const statusText = isRemote ? "Upgrade Required" : "Not Found";
      const body = JSON.stringify({
        ok: false,
        error: isRemote ? "远程访问必须使用端到端加密通道（exo-e2ee-v1）" : "不支持的 WebSocket 路径",
      });
      try {
        socket.end(`HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Type: application/json; charset=utf-8\r\nContent-Length: ${Buffer.byteLength(body, "utf8")}\r\n\r\n${body}`);
      } catch { /* ignore */ }
      try { socket.destroy(); } catch { /* ignore */ }
    });

    const listenOnPort = (targetPort) =>
      isIsolated && targetPort === 0 && (host === "127.0.0.1" || host === "::1")
        ? import("./isolated-http.mjs").then(({ listenIsolatedHttp }) => listenIsolatedHttp(server, host))
        : new Promise((resolveListen, rejectListen) => {
            const onError = (err) => { server.off("listening", onListening); rejectListen(err); };
            const onListening = () => { server.off("error", onError); resolveListen(); };
            server.once("error", onError);
            server.once("listening", onListening);
            server.listen(targetPort, host);
          });

    try {
      await listenOnPort(requestedPort);
    } catch (listenErr) {
      if (portPlan.fallbackToEphemeral && requestedPort > 0 && listenErr && typeof listenErr === "object" && listenErr.code === "EADDRINUSE") {
        await listenOnPort(0);
      } else {
        throw listenErr;
      }
    }

    const addr = server.address();
    actualPort = typeof addr === "object" && addr ? addr.port : requestedPort;
    actualHost = typeof addr === "object" && addr && addr.address ? addr.address : host;
    webServer.setAddress(actualHost, actualPort);
    origin = webServer.getOrigin();
    apiBase = `${origin}${API_PREFIX}`;
    uiUrl = `${origin}/`;
    gateInfo = {
      ok: true,
      starting: false,
      pid: process.pid,
      version,
      uiBuildId,
      host: actualHost,
      port: actualPort,
      origin,
      apiBase,
      uiUrl,
      startedAt,
      runtimeFilePath,
    };

    syncRuntimeFiles();

    const cleanupRuntimeFile = () => {
      try {
        if (!existsSync(runtimeFilePath)) return;
        const current = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
        if (current && current.pid === process.pid && (current.port === undefined || current.port === actualPort)) {
          rmSync(runtimeFilePath, { force: true });
        }
      } catch { /* best-effort */ }
      if (legacyEndpointPath) {
        removeRuntimeEndpoint(legacyEndpointPath, process.pid);
      }
    };

    let signalHandlersInstalled = false;
    const onSignal = () => { void close().finally(() => { process.exit(0); }); };
    const detachSignals = () => {
      if (!signalHandlersInstalled) return;
      signalHandlersInstalled = false;
      process.off("SIGINT", onSignal);
      process.off("SIGTERM", onSignal);
    };

    if (options.registerSignalHandlers === true) {
      signalHandlersInstalled = true;
      process.once("SIGINT", onSignal);
      process.once("SIGTERM", onSignal);
    }

    let closePromise = null;
    async function close() {
      if (closePromise) return closePromise;
      closePromise = (async () => {
        closed = true;
        detachSignals();
        cleanupRuntimeFile();
        for (const dispose of daemonDisposers) {
          try { await Promise.resolve(dispose()); } catch { /* ignore */ }
        }
        daemonDisposers.length = 0;
        daemonEventListeners.clear();
        await new Promise((resolveClose) => {
          try {
            if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
            if (typeof server.closeAllConnections === "function") server.closeAllConnections();
            server.close(() => resolveClose());
          } catch {
            resolveClose();
          }
        });
        await pool.stopAll().catch(() => {});
        try { cortex.close(); } catch { /* ignore */ }
        await releaseGateSafe();
      })();
      return closePromise;
    }

    return {
      pid: process.pid,
      version,
      uiBuildId,
      host: actualHost,
      port: actualPort,
      origin,
      apiBase,
      uiUrl,
      startedAt,
      runtimeFilePath,
      legacyEndpointPath,
      isIsolated,
      liveHostDiscoveryBlocked,
      workbenchHome,
      workspaceDir: pool.getActiveWorkspaceDir(),
      server,
      pool,
      webServer,
      cortex,
      safety,
      warRoom: warRoomOrgan,
      adaptiveSwarm: adaptiveSwarmOrgan,
      workflowLoop: workflowLoopOrgan,
      remoteTunnel,
      e2eeStream,
      frpTunnel,
      mobileRelay,
      handoffPack,
      mobileHost,
      getCapabilities: getCapabilitiesPayload,
      close,
    };
  } catch (bootErr) {
    await releaseGateSafe();
    throw bootErr;
  }
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  const entry = resolve(process.argv[1]);
  const self = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? entry.toLowerCase() === self.toLowerCase() : entry === self;
}

if (isDirectCliRun()) {
  const cliOpts = parseCliArgs(process.argv.slice(2));
  const envPort = process.env.EXOSKELETON_PORT !== undefined ? Number(process.env.EXOSKELETON_PORT) : undefined;
  startExoskeletonDaemon({
    host: cliOpts.host ?? process.env.EXOSKELETON_HOST ?? "127.0.0.1",
    ...(cliOpts.port !== undefined
      ? { port: cliOpts.port }
      : (Number.isInteger(envPort) && envPort >= 0 ? { port: envPort } : {})),
    homeDir: cliOpts.homeDir ?? process.env.EXOSKELETON_HOME,
    workspaceDir: cliOpts.workspaceDir ?? process.env.EXOSKELETON_WORKSPACE,
    runtimeFilePath: cliOpts.runtimeFilePath ?? process.env.EXOSKELETON_RUNTIME_FILE,
    legacyEndpointPath:
      cliOpts.legacyEndpointPath !== undefined
        ? cliOpts.legacyEndpointPath
        : process.env.EXOSKELETON_LEGACY_ENDPOINT,
    distDir: cliOpts.distDir ?? process.env.EXOSKELETON_DIST_DIR,
    isolated: cliOpts.isolated === true,
    registerSignalHandlers: true,
  })
    .then((daemon) => {
      console.log(
        `[exoskeleton-daemon] listening on ${daemon.origin} (pid=${daemon.pid}, ui=${daemon.uiUrl}, runtime=${daemon.runtimeFilePath})`,
      );
    })
    .catch((err) => {
      if (err && typeof err === "object" && err.code === ALREADY_RUNNING_CODE) {
        const holder = err.existingInstance;
        const detail = holder?.origin ? `${holder.origin} (pid=${holder.pid || "?"})` : (holder?.pid ? `pid=${holder.pid}` : "active holder");
        console.log(`[exoskeleton-daemon] single-instance gate held by ${detail}; exiting cleanly.`);
        process.exit(0);
      }
      console.error("[exoskeleton-daemon] failed to start:", err instanceof Error ? err.stack || err.message : String(err));
      process.exit(1);
    });
}
