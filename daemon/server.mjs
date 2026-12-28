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
import { createCodexReconnectWatcher, mountCodexBackgroundReceiveRoutes } from "./codex-reconnect-watcher.mjs";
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
import { createImBridgeHub, mountImBridgeRoutes } from "./im-bridge-adapter.mjs";
import { createRelayTransportRegistry } from "./relay-transport-adapter.mjs";
import { mountMcpHttpRoutes } from "./mcp-http-routes.mjs";
import { mountMobileDelegateRoute } from "./mobile-delegate.mjs";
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
import { createResourceGovernor } from "./resource-governor.mjs";
import { mountReviewAndGuardRoutes } from "./review-and-guard.mjs";
import { mountSafetyAndAssistRoutes } from "./safety-and-assist-routes.mjs";
import { createMaterialStore } from "./session-material.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";
import { ALREADY_RUNNING_CODE, acquireSingleInstanceGate } from "./single-instance-gate.mjs";
import { mountSpaceRecipeRoutes } from "./space-recipe.mjs";
import { computeUiBuildId } from "./standalone-ui.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";
import { createTeamSwarmManager } from "./team-swarm.mjs";
import { mountTeamSwarmRoutes } from "./team-swarm-routes.mjs";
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
  const daemonDisposers = [];
  let pool = null;
  let cortex = null;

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

    let lastSessionId = null;
    let actualPort = requestedPort;
    let actualHost = host;
    let origin = "";
    let apiBase = "";
    let uiUrl = "";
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

    cortex = createExocortex({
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

    const resourceGovernor = createResourceGovernor({
      isPidAlive,
      getActiveSessionsCount: () => (snapshotShells().connectedShells || []).filter((s) => s && s.connected !== false).length,
      getLiveTopology: () => ({
        hosts: (snapshotShells().connectedShells || []).filter((s) => s && s.connected !== false).map((s) => ({
          hostId: s.hostId, hostName: s.hostName || s.hostId, connected: true, activeSessions: 1,
        })),
      }),
      ...(typeof options.systemMetricsFn === "function" ? { systemMetricsFn: options.systemMetricsFn } : {}),
    });
    daemonDisposers.push(
      resourceGovernor.mountRoutes(webServer, { checkAccess: checkLocalDaemonAccess, readJsonBody, sendJson }),
      () => resourceGovernor.dispose(),
    );

    const vitalsDispose = mountVitalsRoutes(webServer, {
      startedAtMs,
      getPort: () => actualPort,
      getConnectedShells: () => snapshotShells().connectedShells,
      getStateSnapshot: () => pool?.resolveEntry?.({})?.loader?.getKernel?.()?.getState?.() ?? null,
      getResourceSnapshot: () => resourceGovernor.getStatus({ blocked: Boolean(safety?.isHalted?.()) }),
      getResourcePressureNotice: () => resourceGovernor.getStatus({ blocked: Boolean(safety?.isHalted?.()) }).cap?.pressureNotice || "",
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
      systemMetricsFn: () => resourceGovernor.snapshotMetrics(),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => safety.dispose());

    // Mount policyRules, extensionSlots, browserWebAi & handoffInbox BEFORE booting kernels,
    // rooms, session relay, watchers or tunnels so no startup callback ever sees null references.
    policyRules = mountPolicyRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => policyRules.dispose());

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

    const browserWebAi = mountBrowserWebAiRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      ...(options.browserWebAiOpts && typeof options.browserWebAiOpts === "object" ? options.browserWebAiOpts : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => browserWebAi.dispose());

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
      // Post through the same target-aware relay as an ordinary letter.
      // A project-only note stays in the project inbox.
      tryLiveDeliver: (note) => sessionRelay?.sendHandoffToSession?.(note),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => handoffInbox.dispose());

    // 5. Auto-sense kernel events & boot primary workspace kernel before mounting dependent services.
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

    // 7. Mount remote tunnel, mobile relay, codexMobile & sessionRelay BEFORE rooms/watchers/swarm
    remoteTunnel = mountRemoteTunnelRoutes(webServer, {
      exoHome,
      checkLocalAccess: checkLocalDaemonAccess,
      verifyBearerToken: (tok) => remoteTokenReader.verifyToken(tok),
      getRemoteToken: () => remoteTokenReader.getToken(),
      getPort: () => actualPort,
      ...(typeof options.getCompanionPort === "function" ? { getCompanionPort: options.getCompanionPort } : {}),
      getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
      onE2eeVerified: (info) => frpTunnel?.recordPairedHostVerified?.(info),
      discoveryPort: options.discoveryPort !== undefined ? options.discoveryPort : (isIsolated ? null : 8956),
      sleepGuardDriver: options.sleepGuardDriver ?? (isIsolated ? { start() {}, stop() {} } : undefined),
      ...(typeof options.findCloudflaredFn === "function" ? { findCloudflaredFn: options.findCloudflaredFn } : {}),
      ...(typeof options.spawnFn === "function" ? { spawnFn: options.spawnFn } : {}),
      ...(typeof options.networkInterfacesFn === "function" ? { networkInterfacesFn: options.networkInterfacesFn } : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => remoteTunnel.dispose());

    const firstUpgrade = createFirstUpgrade({ exoHome });
    mobileRelay = mountMobileRelayRoutes(webServer, {
      exoHome,
      getFirstUpgrade: firstUpgrade.status,
      checkLocalAccess: checkLocalDaemonAccess,
      checkMobileAccess: checkCortexAccess,
      getE2eeStream: () => e2eeStream,
      emitEvent: emitDaemonEvent,
      touchActivity: () => remoteTunnel?.touchActivity?.(),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => mobileRelay.dispose());

    const codexMobile = (isIsolated || liveHostDiscoveryBlocked) ? null : createCodexMobile({
      exoHome,
      allowed: (workspaceDir) =>
        Boolean(safety?.checkExecutionAllowed?.({ readOnly: false })?.allowed === true)
        && Boolean(policyRules?.checkAction?.({ project: basename(workspaceDir), provider: "codex" })?.allowed === true),
    });

    sessionRelay = mountSessionRelayRoutes(webServer, {
      codexReturnEnabled: !isIsolated && !liveHostDiscoveryBlocked,
      ...(allowDirectNativeHistory ? { dshRoot: join(homedir(), ".dsh") } : {}),
      codexMobile,
      browserWebAi,
      projectAccess,
      exoHome,
      allowWake: () => (safety ? safety.checkExecutionAllowed({ readOnly: false }) : { allowed: false, reason: "not_ready", message: "安全模块尚未就绪" }),
      checkAccess: checkLocalDaemonAccess,
      getConnectedShells: () => snapshotShells().connectedShells,
      getAntigravityApi: () => mobileHost?.antigravityApi || null,
      handoffInbox,
      evaluatePolicy: (o) => (policyRules ? policyRules.checkAction(o) : { ok: true, allowed: false, reason: "policy_not_ready", message: "策略模块尚未就绪" }),
      emitEvent: (ev, payload) => {
        emitDaemonEvent(ev, payload);
        if (ev === "session.message_sent" || ev === "session.message_injected") {
          surface.recordAutoPulse({
            actionSummary: `跨软件消息${ev === "session.message_injected" ? "已注入" : "已提交至"} ${payload?.targetHostId || "目标宿主"}${payload?.targetSessionId ? ` (${payload.targetSessionId.slice(0, 12)})` : ""}`,
            reason: "跨会话通信",
          });
        }
      },
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => sessionRelay.dispose());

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
        Boolean(safety?.checkExecutionAllowed?.({ readOnly: false })?.allowed === true)
        && Boolean(policyRules?.checkAction?.({ project: basename(dir), provider })?.allowed === true),
      scriptPath: join(PKG_ROOT, "scripts", "exo-room.mjs"),
      getComputeBrief: () => resourceGovernor.formatRoomBrief(),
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
        Boolean(safety?.checkExecutionAllowed?.({ readOnly: false })?.allowed === true)
        && Boolean(policyRules?.checkAction?.({ project: basename(dir), provider })?.allowed === true),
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

    const projectRoomRoutes = mountProjectRoomRoutes(webServer, { group, exoHome });
    daemonDisposers.push(() => projectRoomRoutes.dispose());

    const teamSwarm = createTeamSwarmManager({
      exoHome,
      getRelay: () => sessionRelay,
      getOrigin: () => origin,
      allowExecution: () => (safety ? safety.checkExecutionAllowed({ readOnly: false }) : { allowed: false, reason: "not_ready" }),
      emitEvent: emitDaemonEvent,
    });
    const teamSwarmRoutes = mountTeamSwarmRoutes(webServer, {
      teamSwarm,
      getRelay: () => sessionRelay,
    });
    daemonDisposers.push(() => teamSwarmRoutes.dispose());
    daemonDisposers.push(() => teamSwarm.dispose());

    // Open-source pluggable public transport registry & 4-verb external IM bridge hub
    const relayTransports = createRelayTransportRegistry({
      exoHome,
      ...(options.relayTransportOptions && typeof options.relayTransportOptions === "object" ? options.relayTransportOptions : {}),
    });
    daemonDisposers.push(() => {
      remoteTunnel?.setUnifiedRelayPublicUrl?.("");
      void relayTransports.stopAll().catch(() => {});
    });
    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/transports",
        auth: "anonymous",
        handler: async (req, res) => {
          const guard = checkLocalDaemonAccess(req);
          if (!guard.ok) { sendJson(res, guard.status, { ok: false, error: guard.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("allow", "GET");
            sendJson(res, 405, { ok: false, error: "仅支持 GET" });
            return;
          }
          let detect = false;
          try {
            const u = new URL(req.url || "/api/exoskeleton/transports", `http://${req.headers?.host || "127.0.0.1"}`);
            detect = u.searchParams.get("detect") === "1" || u.searchParams.get("detect") === "true";
          } catch {}
          const drivers = detect ? await relayTransports.detectAll({ localPort: actualPort }) : await relayTransports.status();
          sendJson(res, 200, { ok: true, protocol: "exo-relay-transport-v1", drivers });
        },
      }),
    );

    const imBridgeHub = createImBridgeHub({
      exoHome,
      onRoomMessage: async (msg) => {
        emitDaemonEvent("im_bridge.inbound", msg);
        if (msg?.roomId && teamSwarm && typeof teamSwarm.postMessage === "function") {
          try {
            const originTag = typeof msg.origin === "string" && msg.origin.trim()
              ? msg.origin.trim()
              : `im:${msg.adapterId || "bridge"}`;
            const rawExternalId = typeof msg.senderId === "string" && msg.senderId.trim() ? msg.senderId.trim() : "external";
            const externalSenderId = rawExternalId.startsWith("im:") ? rawExternalId : `${originTag}:${rawExternalId}`;
            const externalSenderName = (typeof msg.senderName === "string" && msg.senderName.trim())
              || (typeof msg.adapterId === "string" && msg.adapterId.trim())
              || "外部成员";
            await teamSwarm.postMessage({
              roomId: msg.roomId,
              ...(msg.eventId ? { eventId: msg.eventId } : {}),
              text: msg.text,
              senderId: externalSenderId,
              senderName: externalSenderName,
              asName: externalSenderName,
              source: originTag,
              origin: originTag,
              external: true,
              isExternal: true,
              mentions: Array.isArray(msg.mentions) ? msg.mentions : [],
            });
          } catch { /* room may not be a swarm room or offline */ }
        }
      },
      onDeliveryReceipt: (receipt) => emitDaemonEvent("im_bridge.receipt", receipt),
    });
    const imBridgeRoutes = mountImBridgeRoutes(webServer, {
      hub: imBridgeHub,
      checkLocalAccess: checkLocalDaemonAccess,
      sendJson,
    });
    daemonDisposers.push(() => imBridgeRoutes.dispose());

    // Harness v2 (F1): Dual-speed timeline v2, sessions overview, on-demand 3-line catchup & mobile session delegate
    const roomSummary = createRoomSummaryHandlers({
      checkAccess: checkCortexAccess,
      getSessions: async (q) => (sessionRelay ? sessionRelay.listAllSessions({
        ...(q?.hostId ? { hostId: q.hostId } : {}),
        ...(q?.workspaceDir ? { workspaceDir: q.workspaceDir } : {}),
      }) : { ok: true, hosts: [], sessions: [] }),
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

    daemonDisposers.push(mountMobileDelegateRoute(webServer, {
      checkAccess: checkCortexAccess, getRelay: () => sessionRelay,
      codexMobile, projectRoom: group.run, materialStore,
    }));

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

    // 8. Hot-pluggable organs, unified organ dispatcher, review guard, builtin kits & organ call route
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

    reviewAndGuard = mountReviewAndGuardRoutes(webServer, {
      allowArtifactWrite: (dir) =>
        isArtifactWorkspaceOpen(dir)
        && Boolean(safety?.checkExecutionAllowed?.({ readOnly: false })?.allowed === true)
        && Boolean(policyRules?.checkAction?.({ project: basename(dir), provider: "artifact" })?.allowed === true),
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      dispatchToHost: (payload) => sessionRelay.sendToSession(payload),
      invokeOrgan: (payload) => invokeOrganCall(payload),
      listAllSessions: (q) => sessionRelay.listAllSessions(q || {}),
      getConnectedShells: () => snapshotShells().connectedShells,
      getHotOrganIds: () => [...hotOrgans.keys()],
      listExtensions: (q) => (extensionSlots ? extensionSlots.listExtensions(q || {}) : { extensions: [] }),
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

    // 9. Project resume, spaces, capability registry, handoff pack, USB & mobile file share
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
      onE2eeVerified: (info) => frpTunnel?.recordPairedHostVerified?.(info),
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

    // Start background reconnect watcher & FRP tunnel only AFTER all core dependencies
    // (policyRules, sessionRelay, safety, reviewAndGuard, e2eeStream) are mounted and ready.
    const codexReconnectWatcher = codexMobile ? createCodexReconnectWatcher({
      exoHome,
      codexMobile,
      emitEvent: emitDaemonEvent,
    }) : null;
    if (codexReconnectWatcher) daemonDisposers.push(() => codexReconnectWatcher.dispose());
    const codexBgRoutes = mountCodexBackgroundReceiveRoutes(webServer, {
      exoHome,
      codexMobile,
      watcher: codexReconnectWatcher,
      checkLocalAccess: checkLocalDaemonAccess,
      readJsonBody,
      sendJson,
      emitEvent: emitDaemonEvent,
    });
    daemonDisposers.push(() => codexBgRoutes.dispose());

    frpTunnel = mountFrpTunnelRoutes(webServer, {
      exoHome,
      checkLocalAccess: checkLocalDaemonAccess,
      onPublicUrlChanged: (url) => remoteTunnel.setFrpPublicUrl(url),
      handleStreamUpgrade: (req, socket, head) => (e2eeStream ? e2eeStream.handleUpgrade(req, socket, head) : false),
      emitEvent: emitDaemonEvent,
      autoStartTunnel: !isIsolated && !liveHostDiscoveryBlocked,
      ...(options.frpOptions && typeof options.frpOptions === "object" ? options.frpOptions : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => frpTunnel.dispose());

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
    const slowTraceMs = Number(process.env.EXO_TRACE_SLOW_MS || 0);
    const server = http.createServer((req, res) => {
      if (closed) {
        sendJson(res, 503, { ok: false, error: "Exoskeleton daemon is shutting down" });
        return;
      }
      if (slowTraceMs > 0) {
        const t0 = performance.now();
        res.once("finish", () => {
          const dt = Math.round(performance.now() - t0);
          if (dt >= slowTraceMs) {
            process.stderr.write(`[exo-slow] ${dt}ms ${res.statusCode} ${req.method} ${req.url}\n`);
          }
        });
      }
      if (remoteTunnel.enforceRemoteE2eeGuard(req, res)) return;
      void webServer.dispatch(req, res);
    });
    server.on("upgrade", (req, socket, head) => {
      if (closed) {
        try { socket.destroy(); } catch { /* ignore */ }
        return;
      }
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

    // On-demand unified-relay auto-start (strictly opt-in: never starts unless explicitly enabled in config)
    let unifiedRelayCfg = null;
    if (options.unifiedRelayConfig && typeof options.unifiedRelayConfig === "object") {
      unifiedRelayCfg = options.unifiedRelayConfig;
    } else if (!isIsolated && !liveHostDiscoveryBlocked) {
      const unifiedRelayCfgPath = join(exoHome, "unified-relay.json");
      if (existsSync(unifiedRelayCfgPath)) {
        try {
          const parsed = JSON.parse(readFileSync(unifiedRelayCfgPath, "utf8"));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) unifiedRelayCfg = parsed;
        } catch {}
      }
    }
    if (unifiedRelayCfg && unifiedRelayCfg.enabled === true && typeof unifiedRelayCfg.relayUrl === "string" && unifiedRelayCfg.relayUrl.trim()) {
      const relayHostId = (typeof unifiedRelayCfg.hostId === "string" && unifiedRelayCfg.hostId.trim())
        ? unifiedRelayCfg.hostId.trim()
        : remoteTunnel.getKeyMeta().hostId;
      const relayHostToken = typeof unifiedRelayCfg.hostToken === "string" ? unifiedRelayCfg.hostToken.trim() : "";
      if (relayHostToken.length >= 16) {
        void relayTransports.start("unified-relay", {
          relayUrl: unifiedRelayCfg.relayUrl.trim(),
          hostId: relayHostId,
          hostToken: relayHostToken,
          localPort: actualPort,
          backgroundReconnect: true,
          ...(Number(unifiedRelayCfg.connectTimeoutMs) > 0 ? { connectTimeoutMs: Number(unifiedRelayCfg.connectTimeoutMs) } : {}),
          ...(Number(unifiedRelayCfg.pingIntervalMs) > 0 ? { pingIntervalMs: Number(unifiedRelayCfg.pingIntervalMs) } : {}),
          ...(Number(unifiedRelayCfg.pongTimeoutMs) > 0 ? { pongTimeoutMs: Number(unifiedRelayCfg.pongTimeoutMs) } : {}),
          ...(Array.isArray(unifiedRelayCfg.reconnectDelaysMs) ? { reconnectDelaysMs: unifiedRelayCfg.reconnectDelaysMs } : {}),
          onStatus: (st) => {
            if (st?.connected && st.publicBaseUrl) remoteTunnel.setUnifiedRelayPublicUrl(st.publicBaseUrl);
            else if (st?.state === "stopped" || st?.state === "auth_failed") remoteTunnel.setUnifiedRelayPublicUrl("");
            emitDaemonEvent("unified_relay.status", {
              state: st?.state || "",
              connected: Boolean(st?.connected),
              publicBaseUrl: st?.publicBaseUrl || "",
              ...(st?.lastError ? { error: st.lastError } : {}),
            });
          },
        }).then((started) => {
          if (started?.publicBaseUrl) remoteTunnel.setUnifiedRelayPublicUrl(started.publicBaseUrl);
        }).catch(() => {});
      }
    }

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
        // 1. Stop accepting new HTTP/WS connections and close active sockets first,
        //    so in-flight requests never collide with already-disposed dependencies.
        await new Promise((resolveClose) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            resolveClose();
          };
          try {
            server.close(() => finish());
            if (typeof server.closeIdleConnections === "function") server.closeIdleConnections();
            if (typeof server.closeAllConnections === "function") server.closeAllConnections();
          } catch {
            finish();
          }
        });
        // 2. Dispose mounted routes/watchers/tunnels/organs in strict reverse (LIFO) order.
        for (let i = daemonDisposers.length - 1; i >= 0; i -= 1) {
          try { await Promise.resolve(daemonDisposers[i]()); } catch { /* ignore */ }
        }
        daemonDisposers.length = 0;
        daemonEventListeners.clear();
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
      relayTransports,
      mobileRelay,
      handoffPack,
      mobileHost,
      aiDiscovery,
      getCapabilities: getCapabilitiesPayload,
      close,
    };
  } catch (bootErr) {
    for (let i = daemonDisposers.length - 1; i >= 0; i -= 1) {
      try { await Promise.resolve(daemonDisposers[i]()); } catch { /* ignore */ }
    }
    daemonDisposers.length = 0;
    try { await pool?.stopAll?.(); } catch { /* ignore */ }
    try { cortex?.close?.(); } catch { /* ignore */ }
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
      if (cliOpts.isolated !== true && daemon.aiDiscovery) {
        try { daemon.aiDiscovery.recordRepoRoot?.(); } catch {}
        try {
          const info = daemon.aiDiscovery.discoverAis?.();
          const missing = (info?.detected || []).filter(
            (x) => x && x.canAutoConnect && (!x.installed || x.incomplete),
          );
          if (missing.length > 0) {
            const names = missing.map((x) => x.name || x.id).join("、");
            console.log(
              `[exoskeleton-daemon] 检测到本机已安装 ${names} 但尚未装入完整外骨骼插件；请运行 "node scripts/bootstrap.mjs"（或在 ${daemon.uiUrl}「本机软件」点击一键接入）后重启对应软件即可连上。`,
            );
          }
        } catch {}
      }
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
