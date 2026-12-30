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
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmSync,
  statSync,
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBootloader } from "../loader/bootloader.js";
import { readUserConfig, removeRuntimeEndpoint, resolveWorkbenchHome } from "../loader/host-config.js";
import { createWorkspacePool, isPluginInstallDir, normalizeWorkspaceKey } from "../loader/workspace-pool.js";
import { sameWorkspace } from "../core/shared-text-ws.mjs";
import { atomicWriteJson } from "./e2ee-codec.mjs";
import { createExocortex } from "../cortex/store.mjs";
import { pickBestRound } from "../organs/workflow-details.mjs";
import { agVisibleMessage } from "./ag-visible-message.mjs";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { mountAgentManifestRoutes } from "./agent-manifest.mjs";
import { mountAiDiscoveryRoutes } from "./ai-discovery-routes.mjs";
import { mountApiObserverRoutes } from "./api-observer.mjs";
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
import {
  DEFAULT_STALE_RUNNING_THRESHOLD_MS,
  enrichSessionListEntry,
  formatLastMessagePreview,
} from "./session-activity.mjs";
import { createMaterialStore } from "./session-material.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { enhanceVisibleMessages, getSessionHistory } from "./session-visible-history.mjs";
import { ALREADY_RUNNING_CODE, acquireSingleInstanceGate } from "./single-instance-gate.mjs";
import { mountSpaceRecipeRoutes } from "./space-recipe.mjs";
import { computeUiBuildId } from "./standalone-ui.mjs";
import { createThoughtRuntime, mountThoughtRoutes } from "./thought-routes.mjs";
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
import {
  createWorkspaceHelpers,
  isInternalExcludedWorkspaceDir,
  resolveSafeInitialWorkspaceDir,
  validateExplicitWorkspacePath,
} from "./server-workspace-helpers.mjs";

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
    const safeInitial = resolveSafeInitialWorkspaceDir(rawInitialWorkspaceDir, {
      exoHome,
      runtimeFilePath,
      userCfgWorkspaceDir: userCfg.workspaceDir,
    });
    let initialWorkspaceDir = safeInitial.workspaceDir;
    const initialPlaceholderOnly = safeInitial.placeholderOnly;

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
    let coreUiRoutes = null;
    let capabilityRegistry = null;
    let hotOrgans = new Map();
    let workflowLoopOrgan = null;
    let closed = false;

    const reloadHub = { controller: null };
    const resolveApiBase = () => apiBase || null;

    function emitDaemonEvent(eventName, payload) {
      if (eventName === "shell.updated" || eventName === "session.message_injected" || eventName === "session.delivery_acked") {
        try { group?.invalidateCatalogCache?.(); } catch { /* ignore */ }
      }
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
      getUiBuildId: () => coreUiRoutes?.getLiveUiBuildId?.() || uiBuildId,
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
      const access = projectAccessHint(client);
      const thought = join(PKG_ROOT, "scripts", "exo-thought.mjs");
      if (existsSync(thought)) access.thought = {
        program:"node", args:[thought,"list"], stdin:{}, help:[thought,"help"],
        locate:{args:[thought,"locate"],stdinExample:{postRef:"正式第 12 帖"}},
        next:"「一起想想」原会话接力。收到帖号请将 list 换成 locate，传 postRef（如“正式第 12 帖”）。也可单传原 deliveryId 或 topicId。按返回的 read 参数读帖，同名不猜。post 带 text 发言。参数经标准输入传 UTF-8 JSON。",
      };
      return access;
    };

    const wsHelpers = createWorkspaceHelpers({
      exoHome,
      initialWorkspaceDir,
      initialPlaceholderOnly,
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

    const uiSourceDir = typeof options.uiSourceDir === "string" && options.uiSourceDir.trim()
      ? resolve(options.uiSourceDir.trim())
      : undefined;
    const capabilityRegistryPath = uiSourceDir
      ? join(uiSourceDir, "capability-registry.mjs")
      : undefined;

    // 1. Core UI, health, thin-shell & static vendor routes
    coreUiRoutes = mountCoreUiRoutes(webServer, {
      exoHome,
      version,
      uiBuildId,
      startedAtMs,
      ...(uiSourceDir ? { sourceDir: uiSourceDir } : {}),
      ...(typeof options.hotReload === "boolean" ? { hotReload: options.hotReload } : {}),
      ...(Number(options.watchDebounceMs) > 0 ? { watchDebounceMs: Number(options.watchDebounceMs) } : {}),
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
      refreshCapabilityRegistry: () => capabilityRegistry?.refreshHot?.(),
      onUiBuildIdChanged: (nextBuildId) => {
        gateInfo.uiBuildId = nextBuildId;
        syncRuntimeFiles();
      },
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
    const agGeminiRoot = typeof options.agGeminiRoot === "string" && options.agGeminiRoot.trim()
      ? resolve(options.agGeminiRoot.trim())
      : (allowDirectNativeHistory ? join(homedir(), ".gemini") : null);
    let projectReceiverRef = null;
    const isKnownAntigravitySession = allowDirectNativeHistory || Boolean(agGeminiRoot)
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
      geminiRoot: agGeminiRoot || "",
    });
    const visibleAg = createAgVisibleSource({
      exoHome,
      root: agGeminiRoot,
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

    const countHostRunningSessions = (hostId) => {
      if (hostId === "antigravity") {
        return Math.max(0, Number(mobileHost?.getLiveRunningSessionCount?.() || 0));
      }
      if (hostId === "dsh") {
        try {
          const snap = pool?.primary?.loader?.getKernel?.()?.getState?.();
          const cols = snap?.tickets?.columns || {};
          return (Array.isArray(cols.inProgress) ? cols.inProgress.length : 0)
            + (Array.isArray(cols.inReview) ? cols.inReview.length : 0);
        } catch {
          return 0;
        }
      }
      return 0;
    };

    const resourceGovernor = createResourceGovernor({
      isPidAlive,
      getActiveSessionsCount: () => {
        const connected = (snapshotShells().connectedShells || []).filter((s) => s && s.connected !== false);
        let total = 0;
        let sawAgy = false;
        for (const s of connected) {
          if (s.hostId === "antigravity") sawAgy = true;
          total += countHostRunningSessions(s.hostId);
        }
        if (!sawAgy) total += countHostRunningSessions("antigravity");
        return total;
      },
      getLiveTopology: () => {
        const connected = (snapshotShells().connectedShells || []).filter((s) => s && s.connected !== false);
        const hosts = connected.map((s) => ({
          hostId: s.hostId,
          hostName: s.hostName || s.hostId,
          connected: true,
          activeSessions: countHostRunningSessions(s.hostId),
        }));
        const agyLiveCount = countHostRunningSessions("antigravity");
        if (agyLiveCount > 0 && !hosts.some((h) => h.hostId === "antigravity")) {
          hosts.push({ hostId: "antigravity", hostName: "Antigravity", connected: true, activeSessions: agyLiveCount });
        }
        return { hosts };
      },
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
      onTelemetry: ({
        source,
        hookEvent,
        fullyIdle,
        stepIdx,
        invocationNum,
        toolName,
        terminationReason,
        hasError,
        error,
        conversationId,
        modelName,
        cwd,
        agyChannel,
        event,
      }) => {
        if (source === "antigravity" || agyChannel) {
          mobileHost?.recordAntigravityTelemetry({
            agyChannel,
            conversationId,
            modelName,
            cwd,
            hookEvent,
            fullyIdle,
            stepIdx,
            invocationNum,
            toolName,
            terminationReason,
            hasError,
            error,
            event,
          });
        }
        const evTitle = typeof event?.title === "string" && event.title.trim() ? event.title.trim() : "";
        const evDetail = typeof event?.detail === "string" && event.detail.trim() ? event.detail.trim() : "";
        const actionSummary = evTitle || (evDetail ? `${source} · ${evDetail}` : `${source} 正在执行`);
        if (hookEvent === "Stop") {
          const isCanceled = /^(USER_CANCELED|USER_CANCELLED|CANCELLED|CANCELED)$/i.test(terminationReason || "");
          const isFatalErr = hasError === true || Boolean(error) || /^(ERROR|FAILED|ABORTED)$/i.test(terminationReason || "");
          if (fullyIdle === false && !isCanceled && !isFatalErr) {
            surface.recordAutoPulse({
              actionSummary: "后台任务/子助手运行中",
              attentionState: "hands_off",
              attentionText: "后台任务/子助手运行中，完成后会自动继续",
            });
            return;
          }
          const curGlass = surface.getState().taskGlass;
          const nextState = isFatalErr
            ? "need_human"
            : (curGlass.attentionState === "hands_off" && !curGlass.steps.some((s) => s.status === "in_progress") ? "done" : undefined);
          surface.recordAutoPulse({
            actionSummary: terminationReason ? `${actionSummary}` : actionSummary,
            ...(nextState ? { attentionState: nextState } : {}),
            ...(isFatalErr ? { attentionText: "本轮执行遇到异常，需要你看一下" } : {}),
          });
          return;
        }
        surface.recordAutoPulse({
          actionSummary: toolName ? `正在执行工具：${toolName}` : actionSummary,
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

    const apiObserver = mountApiObserverRoutes(webServer, {
      exoHome,
      checkAccess: checkLocalDaemonAccess,
      emitEvent: emitDaemonEvent,
      getActiveWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      onJoinRoom: async ({ roomId, sessionId, participantId, noticeText }) => {
        if (!group || !roomId || !sessionId) return { ok: false, error: "项目群服务尚未就绪" };
        try { group.invalidateCatalogCache?.(); } catch {}
        const reqBase = `obs-join-${randomUUID().slice(0, 10)}`;
        const sayHello = () => group.run({
          action: "send",
          workspaceDir: roomId,
          actor: "api-observer",
          sessionId,
          text: noticeText,
          requestId: `${reqBase}-hello`,
        });
        const direct = await sayHello();
        if (direct?.ok) {
          return { ok: true, joinedRoom: true, messageId: direct.message?.id || "" };
        }
        const invited = await group.run({
          action: "join",
          workspaceDir: roomId,
          participantId,
          requestId: `${reqBase}-inv`,
          waitForDeliveries: true,
        });
        if (!invited?.ok) {
          return { ok: false, joinedRoom: false, error: invited?.error || direct?.error || "自动入群失败" };
        }
        try { group.invalidateCatalogCache?.(); } catch {}
        const afterJoin = await sayHello();
        return {
          ok: true,
          joinedRoom: true,
          messageId: afterJoin?.message?.id || invited.message?.id || "",
        };
      },
      onPostRoomReply: async ({ roomId, sessionId, replyTo, text }) => {
        if (!group || !roomId || !sessionId || !text) return { ok: false, error: "群回复参数不完整" };
        try { group.invalidateCatalogCache?.(); } catch {}
        return group.run({
          action: "send",
          workspaceDir: roomId,
          actor: "api-observer",
          sessionId,
          ...(replyTo ? { replyTo } : {}),
          text,
          requestId: `obs-reply-${randomUUID().slice(0, 12)}`,
        });
      },
      ...(options.apiObserverOpts && typeof options.apiObserverOpts === "object" ? options.apiObserverOpts : {}),
      readJsonBody,
      sendJson,
    });
    daemonDisposers.push(() => apiObserver.dispose());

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
      onE2eeVerified: (info) => {
        frpTunnel?.recordPairedHostVerified?.(info);
        if (info?.deviceId) mobileRelay?.touchDevice?.(info.deviceId, { transport: info.via || "remote_e2ee" });
      },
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

    const codexMobile = options.codexMobile !== undefined
      ? options.codexMobile
      : ((isIsolated || liveHostDiscoveryBlocked) ? null : createCodexMobile({
          exoHome,
          allowed: (workspaceDir) =>
            Boolean(safety?.checkExecutionAllowed?.({ readOnly: false })?.allowed === true)
            && Boolean(policyRules?.checkAction?.({ project: basename(workspaceDir), provider: "codex" })?.allowed === true),
        }));

    sessionRelay = mountSessionRelayRoutes(webServer, {
      codexReturnEnabled: !isIsolated && !liveHostDiscoveryBlocked,
      ...(allowDirectNativeHistory ? { dshRoot: join(homedir(), ".dsh") } : {}),
      codexMobile,
      browserWebAi,
      apiObserver,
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
    const rawReplyDelivery = sessionRelay.replyDelivery;
    if (typeof rawReplyDelivery === "function") {
      sessionRelay.replyDelivery = async (args) => {
        const res = await rawReplyDelivery(args);
        if (res && res.ok === true && !res.replay) {
          emitDaemonEvent("session.reply_ready", {
            hostId: args?.actor || "",
            sessionId: args?.sessionId || "",
            deliveryId: res.replyTo || args?.deliveryId || "",
            replyDeliveryId: res.deliveryId || "",
            requestId: args?.requestId || "",
            state: res.deliveryStatus === "available_on_phone_refresh" ? "replied" : (res.deliveryStatus || "replied"),
            at: new Date().toISOString(),
          });
        }
        return res;
      };
    }

    // Session list enrichment: decay stale `running` sessions to `idle` and attach
    // unwrapped human-readable `lastMessagePreview` (~60 chars) across all harnesses.
    const staleRunningThresholdMs = typeof options.staleRunningThresholdMs === "number"
      && Number.isFinite(options.staleRunningThresholdMs)
      && options.staleRunningThresholdMs > 0
      ? options.staleRunningThresholdMs
      : DEFAULT_STALE_RUNNING_THRESHOLD_MS;
    const sessionPreviewCache = new Map();
    const SESSION_PREVIEW_CACHE_MAX = 256;
    const AG_TAIL_CACHE_TTL_MS = 10_000;
    const AG_TAIL_READ_BYTES = 16 * 1024;
    const SAFE_SESSION_ID_RE = /^[a-z0-9][a-z0-9._-]{0,119}$/i;

    const rememberSessionPreview = (hostId, sessionId, rawText, source = "history") => {
      const h = String(hostId || "").trim().toLowerCase();
      const sid = String(sessionId || "").trim();
      const preview = formatLastMessagePreview(rawText, 60);
      if (!h || !sid || !preview) return;
      const key = `${h}:${sid}`;
      if (sessionPreviewCache.size >= SESSION_PREVIEW_CACHE_MAX && !sessionPreviewCache.has(key)) {
        const oldest = sessionPreviewCache.keys().next().value;
        if (oldest !== undefined) sessionPreviewCache.delete(oldest);
      }
      sessionPreviewCache.set(key, { preview, at: Date.now(), source });
    };

    const readAgTranscriptTailPreview = (sessionId) => {
      if (!agGeminiRoot || !SAFE_SESSION_ID_RE.test(sessionId) || sessionId.includes("..")) return "";
      const key = `antigravity:${sessionId}`;
      const cached = sessionPreviewCache.get(key);
      if (cached && Date.now() - cached.at < AG_TAIL_CACHE_TTL_MS) return cached.preview;
      const transcriptPath = join(agGeminiRoot, "antigravity", "brain", sessionId, ".system_generated", "logs", "transcript.jsonl");
      if (!existsSync(transcriptPath)) return cached?.preview || "";
      let fd = -1;
      try {
        const st = statSync(transcriptPath);
        if (!st.isFile() || st.size <= 0) return cached?.preview || "";
        const readSize = Math.min(st.size, AG_TAIL_READ_BYTES);
        const offset = Math.max(0, st.size - readSize);
        const buf = Buffer.allocUnsafe(readSize);
        fd = openSync(transcriptPath, "r");
        const bytesRead = readSync(fd, buf, 0, readSize, offset);
        const text = buf.subarray(0, bytesRead).toString("utf8");
        const lines = text.split(/\r?\n/);
        for (let i = lines.length - 1; i >= (offset > 0 ? 1 : 0); i -= 1) {
          const rawLine = lines[i]?.trim();
          if (!rawLine || !rawLine.startsWith("{")) continue;
          try {
            const parsed = JSON.parse(rawLine);
            const vis = agVisibleMessage(parsed);
            if (vis?.text) {
              const preview = formatLastMessagePreview(vis.text, 60);
              if (preview) {
                rememberSessionPreview("antigravity", sessionId, vis.text, "ag_tail");
                return preview;
              }
            }
          } catch { /* skip partial or malformed line */ }
        }
      } catch { /* best-effort */ } finally {
        if (fd >= 0) { try { closeSync(fd); } catch {} }
      }
      return cached?.preview || "";
    };

    const resolveLastMessagePreviewForSession = (session, hostId, lettersByWs) => {
      const h = String(hostId || session?.hostId || "").trim().toLowerCase();
      const sid = String(session?.sessionId || session?.id || "").trim();
      if (!h || !sid) return "";
      const cached = sessionPreviewCache.get(`${h}:${sid}`);
      if (cached?.preview) return cached.preview;
      if (h === "antigravity") {
        const fromTail = readAgTranscriptTailPreview(sid);
        if (fromTail) return fromTail;
      }
      const ws = typeof session?.workspaceDir === "string" ? session.workspaceDir.trim() : "";
      if (ws && typeof sessionRelay?.roomLetters === "function") {
        const wsKey = normalizeWorkspaceKey(ws);
        let letters = lettersByWs.get(wsKey);
        if (!letters) {
          try {
            letters = sessionRelay.roomLetters(ws) || [];
          } catch {
            letters = [];
          }
          lettersByWs.set(wsKey, letters);
        }
        for (let i = letters.length - 1; i >= 0; i -= 1) {
          const d = letters[i];
          if (!d) continue;
          const matchTarget = d.targetHostId === h && (d.targetSessionId === sid || d.deliveredToSessionId === sid);
          const matchFrom = d.fromHost === h && d.fromSessionId === sid;
          if (!matchTarget && !matchFrom) continue;
          const raw = (typeof d.reply === "string" && d.reply.trim()) ? d.reply : d.message;
          const preview = formatLastMessagePreview(raw, 60);
          if (preview) return preview;
        }
      }
      return "";
    };

    const rawListAllSessions = sessionRelay.listAllSessions;
    if (typeof rawListAllSessions === "function") {
      sessionRelay.listAllSessions = async (query = {}) => {
        const result = await rawListAllSessions(query);
        if (!result || typeof result !== "object") return result;
        const nowMs = Date.now();
        const lettersByWs = new Map();
        const transformSession = (s, fallbackHostId = "") => {
          if (!s || typeof s !== "object") return s;
          const h = String(s.hostId || fallbackHostId || "").trim().toLowerCase();
          const lastMessageText = resolveLastMessagePreviewForSession(s, h, lettersByWs);
          return enrichSessionListEntry(s, {
            nowMs,
            staleThresholdMs: staleRunningThresholdMs,
            lastMessageText,
          });
        };
        const nextHosts = Array.isArray(result.hosts)
          ? result.hosts.map((hostEntry) => {
              if (!hostEntry || !Array.isArray(hostEntry.sessions)) return hostEntry;
              return {
                ...hostEntry,
                sessions: hostEntry.sessions.map((s) => transformSession(s, hostEntry.hostId)),
              };
            })
          : result.hosts;
        const nextSessions = Array.isArray(result.sessions)
          ? result.sessions.map((s) => transformSession(s, s?.hostId))
          : result.sessions;
        return {
          ...result,
          ...(nextHosts !== undefined ? { hosts: nextHosts } : {}),
          ...(nextSessions !== undefined ? { sessions: nextSessions } : {}),
        };
      };
    }

    const handleEnrichedSessionsList = async (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "GET") {
        res.setHeader("allow", "GET");
        sendJson(res, 405, { ok: false, error: "仅支持 GET" });
        return;
      }
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      sendJson(res, 200, await sessionRelay.listAllSessions({
        hostId: sp.get("hostId") || "",
        workspaceDir: sp.get("workspaceDir") || "",
      }));
    };
    daemonDisposers.push(
      webServer.register({ kind: "exact", path: "/api/exoskeleton/sessions", auth: "anonymous", handler: handleEnrichedSessionsList }),
      webServer.register({ kind: "exact", path: `${API_PREFIX}/sessions`, auth: "anonymous", handler: handleEnrichedSessionsList }),
    );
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
      getResourceAnnouncements: () => resourceGovernor.getStatus().topology?.announcements || [],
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

    const sessionHistory = (input, extraDeps = {}) =>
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
        ...extraDeps,
      });

    // Desktop loopback unified multi-harness session history & send routes
    // (same-origin local workbench access; no mobile pairing token required).
    const SESSION_WORKSPACE_CACHE_TTL_MS = 15_000;
    const sessionWorkspaceCache = new Map();
    const sessionWorkspaceInFlight = new Map();
    const lookupSessionWorkspace = async (hostId, sessionId) => {
      const hKey = String(hostId || "").trim().toLowerCase();
      const sKey = String(sessionId || "").trim();
      if (!hKey || !sKey) return "";
      const now = Date.now();
      const cached = sessionWorkspaceCache.get(hKey);
      if (cached && cached.expiresAt > now) {
        return cached.byId.get(sKey) || "";
      }
      let pending = sessionWorkspaceInFlight.get(hKey);
      if (!pending) {
        pending = (async () => {
          const byId = new Map();
          let ok = false;
          try {
            const listed = await sessionRelay.listAllSessions({ hostId: hKey });
            const allSessions = [];
            if (Array.isArray(listed?.hosts)) {
              for (const h of listed.hosts) {
                if (Array.isArray(h?.sessions)) allSessions.push(...h.sessions);
              }
            }
            if (Array.isArray(listed?.sessions)) allSessions.push(...listed.sessions);
            for (const s of allSessions) {
              const sid = String(s?.sessionId || s?.id || "").trim();
              const ws = typeof s?.workspaceDir === "string" ? s.workspaceDir.trim() : "";
              if (sid && ws && !byId.has(sid)) byId.set(sid, ws);
            }
            ok = true;
          } catch {
            ok = false;
          }
          if (ok) {
            sessionWorkspaceCache.set(hKey, {
              expiresAt: Date.now() + SESSION_WORKSPACE_CACHE_TTL_MS,
              byId,
            });
          }
          return byId;
        })().finally(() => {
          if (sessionWorkspaceInFlight.get(hKey) === pending) {
            sessionWorkspaceInFlight.delete(hKey);
          }
        });
        sessionWorkspaceInFlight.set(hKey, pending);
      }
      const byId = await pending;
      return byId.get(sKey) || "";
    };

    const sessionHistoryInFlight = new Map();

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/sessions/history`,
        auth: "anonymous",
        handler: async (req, res) => {
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("allow", "GET");
            sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
            return;
          }
          const sp = new URL(req.url || `${API_PREFIX}/sessions/history`, "http://127.0.0.1").searchParams;
          const hostId = String(sp.get("hostId") || "").trim().toLowerCase();
          const sessionId = String(sp.get("sessionId") || "").trim();
          const cursor = sp.get("cursor")?.trim() || undefined;
          const rawLimit = Number(sp.get("limit"));
          const limit = Number.isInteger(rawLimit) && rawLimit > 0 ? Math.min(100, rawLimit) : 40;
          if (!hostId || !sessionId) {
            sendJson(res, 400, { ok: false, error: "需要提供 hostId 与 sessionId" });
            return;
          }

          if (hostId !== "codex" && hostId !== "antigravity" && hostId !== "dsh" && hostId !== "api-observer") {
            sendJson(res, 400, { ok: false, reason: "unsupported_host", error: `暂不支持读取宿主 ${hostId} 的会话历史`, messages: [] });
            return;
          }

          let workspaceDir = sp.get("workspaceDir")?.trim() || "";
          // Standalone Antigravity & API observer sessions read directly by sessionId
          // without triggering an expensive full-fleet `listAllSessions` rescan.
          if (!workspaceDir && hostId !== "antigravity" && hostId !== "api-observer") {
            workspaceDir = await lookupSessionWorkspace(hostId, sessionId);
          }

          const inflightKey = `${hostId}\0${sessionId}\0${workspaceDir}\0${cursor || ""}\0${limit}`;
          let job = sessionHistoryInFlight.get(inflightKey);
          if (!job) {
            job = (async () => {
              if (hostId === "api-observer") {
                const obsHist = apiObserver.getHistory({ sessionId, limit });
                if (!obsHist || obsHist.ok !== true) {
                  return { status: obsHist?.status || 404, payload: obsHist || { ok: false, error: "读取 API 观察员会话历史失败", messages: [] } };
                }
                const msgs = Array.isArray(obsHist.messages) ? obsHist.messages : [];
                const lastMsg = [...msgs].reverse().find((m) => typeof m?.text === "string" && m.text.trim());
                if (lastMsg) rememberSessionPreview("api-observer", sessionId, lastMsg.text, "desktop_history");
                return { status: 200, payload: obsHist };
              }
              if (hostId === "codex") {
                if (!codexMobile || typeof codexMobile.historyCodexMobile !== "function") {
                  return { status: 503, payload: { ok: false, reason: "codex_unavailable", error: "当前本机 Codex 历史读取通道暂不可用", messages: [] } };
                }
                const codexHist = await codexMobile.historyCodexMobile({
                  deviceId: "desktop:workbench",
                  sessionId,
                  ...(workspaceDir ? { workspaceDir } : {}),
                  ...(cursor ? { cursor } : {}),
                });
                if (!codexHist || codexHist.ok !== true) {
                  return { status: codexHist?.status || 409, payload: codexHist || { ok: false, error: "读取 Codex 会话历史失败", messages: [] } };
                }
                let msgs = enhanceVisibleMessages(Array.isArray(codexHist.messages) ? codexHist.messages : []);
                if (!cursor && msgs.length > limit) {
                  msgs = msgs.slice(-limit);
                }
                const lastMsg = [...msgs].reverse().find((m) => typeof m?.text === "string" && m.text.trim());
                if (lastMsg) rememberSessionPreview("codex", sessionId, lastMsg.text, "desktop_history");
                return { status: 200, payload: { ...codexHist, messages: msgs } };
              }

              const baseDirs = pool.listWorkspaces().filter((d) => !isInternalExcludedWorkspaceDir(d));
              const extraDirs = workspaceDir && isAbsolute(workspaceDir) && !isInternalExcludedWorkspaceDir(workspaceDir)
                && !baseDirs.some((d) => isSameFsPath(d, workspaceDir))
                ? [...baseDirs, workspaceDir]
                : baseDirs;

              const history = await sessionHistory(
                {
                  hostId,
                  sessionId,
                  workspaceDir,
                  ...(cursor ? { cursor } : {}),
                  limit,
                },
                {
                  dirs: extraDirs,
                  ...(hostId === "antigravity" ? { allowStandaloneAntigravity: true } : {}),
                },
              );
              if (history?.ok && Array.isArray(history.messages) && history.messages.length > 0) {
                const lastMsg = [...history.messages].reverse().find((m) => typeof m?.text === "string" && m.text.trim());
                if (lastMsg) rememberSessionPreview(hostId, sessionId, lastMsg.text, "desktop_history");
              }
              return { status: history?.ok ? 200 : (history?.status || 409), payload: history };
            })().finally(() => {
              if (sessionHistoryInFlight.get(inflightKey) === job) {
                sessionHistoryInFlight.delete(inflightKey);
              }
            });
            sessionHistoryInFlight.set(inflightKey, job);
          }

          const resolved = await job;
          sendJson(res, resolved.status, resolved.payload);
        },
      }),
    );

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/sessions/send`,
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
          const hostId = String(body.hostId || body.targetHostId || "").trim().toLowerCase();
          const sessionId = String(body.sessionId || body.targetSessionId || "").trim();
          const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
          let message = typeof body.message === "string"
            ? body.message.trim()
            : (typeof body.text === "string" ? body.text.trim() : "");
          if (!hostId) {
            sendJson(res, 400, { ok: false, error: "需要指定目标宿主 hostId" });
            return;
          }
          if (!message && rawAttachments.length === 0) {
            sendJson(res, 400, { ok: false, error: "请输入需要发送的消息内容" });
            return;
          }
          if (rawAttachments.length > 0) {
            const msgNorm = message.replace(/\\/g, "/").toLowerCase();
            const safeAttLines = [];
            for (let i = 0; i < Math.min(12, rawAttachments.length); i += 1) {
              const att = rawAttachments[i];
              if (!att || typeof att !== "object") continue;
              const name = String(att.name || basename(String(att.path || att.localPath || "")) || `附件${i + 1}`)
                .replace(/[\x00-\x1f\r\n]/g, " ")
                .replace(/"/g, "'")
                .trim();
              const p = String(att.path || att.localPath || "").replace(/[\x00-\x1f\r\n]/g, "").trim();
              if (p) {
                const pNorm = p.replace(/\\/g, "/").toLowerCase();
                if (msgNorm.includes(pNorm)) continue;
                safeAttLines.push(`${safeAttLines.length + 1}. "${name}" → ${p}`);
              } else if (name) {
                safeAttLines.push(`${safeAttLines.length + 1}. "${name}"`);
              }
            }
            if (!message) message = "请查看这次附上的文件";
            if (safeAttLines.length > 0) {
              const attBlock = safeAttLines.length === 1
                ? `【附件】${safeAttLines[0]}`
                : `【附件】\n${safeAttLines.join("\n")}`;
              message = `${message}\n\n${attBlock}`;
            }
          }

          let workspaceDir = typeof body.workspaceDir === "string" ? body.workspaceDir.trim() : "";
          if (!workspaceDir && sessionId) {
            workspaceDir = await lookupSessionWorkspace(hostId, sessionId);
          }
          const model = typeof body.model === "string" ? body.model.trim() : "";
          const idempotencyKey = String(body.idempotencyKey || body.requestId || "").trim() || `desk-${randomUUID()}`;
          const mode = typeof body.mode === "string" && body.mode.trim()
            ? body.mode.trim()
            : (sessionId ? "existing" : "new");

          const relayPayload = {
            targetHostId: hostId,
            ...(sessionId ? { targetSessionId: sessionId } : {}),
            ...(workspaceDir ? { workspaceDir } : {}),
            ...(model ? { model } : {}),
            ...(typeof body.title === "string" && body.title.trim() ? { title: body.title.trim() } : {}),
            ...(body.wake !== undefined ? { wake: body.wake } : {}),
            ...(body.waitForReply === true ? { waitForReply: true } : {}),
            ...(rawAttachments.length > 0 ? { attachments: rawAttachments } : {}),
            mode,
            fromHost: "human:desktop",
            idempotencyKey,
            message,
          };

          const result = await sessionRelay.sendToSession(relayPayload);
          if (result?.ok) {
            const targetSid = result.targetSessionId || sessionId;
            const previewSource = (typeof result.reply === "string" && result.reply.trim()) ? result.reply : message;
            if (targetSid) rememberSessionPreview(hostId, targetSid, previewSource, "desktop_send");
          }
          sendJson(res, result?.ok ? 200 : (result?.status || 400), result);
        },
      }),
    );

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/session-media`,
        auth: "anonymous",
        handler: async (req, res) => {
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("allow", "GET");
            sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
            return;
          }
          const sp = new URL(req.url || `${API_PREFIX}/session-media`, "http://127.0.0.1").searchParams;
          const mediaToken = String(sp.get("mediaToken") || "").trim();
          const wantDownload = sp.get("download") === "1";
          if (!mediaToken) {
            sendJson(res, 400, { ok: false, reason: "invalid_media_token", error: "缺少有效的 mediaToken" });
            return;
          }
          const reader = visibleAg?.sessionMedia || sessionMedia;
          if (!reader || typeof reader.read !== "function") {
            sendJson(res, 503, { ok: false, reason: "session_media_unavailable", error: "会话媒体服务暂不可用" });
            return;
          }
          try {
            const result = await reader.read({ mediaToken });
            if (!result || result.ok !== true) {
              const status = Number.isInteger(result?.status) && result.status >= 400 && result.status < 600 ? result.status : 404;
              sendJson(res, status, {
                ok: false,
                reason: result?.reason || "media_unavailable",
                error: result?.error || "暂时无法读取该会话附件",
              });
              return;
            }
            const buf = Buffer.from(String(result.dataB64 || ""), "base64");
            const mimeType = String(result.mimeType || "application/octet-stream");
            res.statusCode = 200;
            res.setHeader("content-type", mimeType);
            res.setHeader("content-length", String(buf.length));
            res.setHeader("x-content-type-options", "nosniff");
            res.setHeader("cache-control", "private, max-age=300");
            res.setHeader("content-security-policy", "default-src 'none'; sandbox");
            if (wantDownload) {
              const safeName = String(result.name || "attachment").replace(/["\\\r\n\x00-\x1f]/g, "_");
              res.setHeader("content-disposition", `attachment; filename="${safeName}"`);
            }
            res.end(buf);
          } catch {
            sendJson(res, 500, { ok: false, reason: "media_read_failed", error: "读取会话附件失败" });
          }
        },
      }),
    );

    const projectRoomRoutes = mountProjectRoomRoutes(webServer, {
      group,
      exoHome,
      hotProjectRoomRenderer: coreUiRoutes.hotProjectRoomRenderer,
    });
    daemonDisposers.push(() => projectRoomRoutes.dispose());

    const thoughts = createThoughtRuntime({
      exoHome, safety, policy: policyRules, relay: sessionRelay, group, emit: emitDaemonEvent,
      capacity: () => Math.min(3, resourceGovernor.getStatus().cap?.recommended || 2),
    });
    daemonDisposers.push(() => thoughts.close(), mountThoughtRoutes(webServer, thoughts));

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
      getE2eeStreamStatus: () => e2eeStream?.getStatus?.() ?? null,
      getMobileRelayStatus: () => mobileRelay?.getStatus?.() ?? null,
      getFrpStatus: () => frpTunnel?.getStatus?.() ?? null,
      touchMobileDevice: (deviceId, meta) => mobileRelay?.touchDevice?.(deviceId, meta),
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
      onSessionStateChange: () => {
        try { group?.invalidateCatalogCache?.(); } catch { /* ignore */ }
      },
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
      thoughts,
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

    // Desktop loopback generic workflow panel read & action routes (zero domain hardcoding)
    const WORKFLOW_PANEL_ALLOWED_ACTIONS = new Set([
      "start",
      "branch",
      "fork",
      "sync_base",
      "submit_human_feedback",
      "rollback",
      "conclude",
      "stop_all",
      "status",
    ]);

    const WORKFLOW_WAKEUP_UUID_RE = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
    const WORKFLOW_WAKEUP_STOP_WORDS = new Set([
      "app", "src", "dev", "web", "lab", "loop", "engine", "project",
      "workspace", "workbench", "workflow", "curation", "delivery", "dsh", "v2", "general",
    ]);

    const collectLiveSessionsForWakeup = async () => {
      try {
        const res = await dispatchInternalGetJson("/api/exoskeleton/sessions");
        const payload = res?.data;
        if (!payload || typeof payload !== "object") return [];
        const byKey = new Map();
        const pushRow = (s, fallbackHost = "") => {
          if (!s || typeof s !== "object") return;
          const hostId = String(s.hostId || fallbackHost || "").trim().toLowerCase();
          const sessionId = String(s.sessionId || s.id || "").trim();
          if (!hostId || !sessionId) return;
          const key = `${hostId}:${sessionId}`;
          const tsRaw = String(s.updatedAt || s.updateTime || "");
          const parsedTs = Date.parse(tsRaw);
          const entry = {
            hostId,
            sessionId,
            title: String(s.title || s.name || "").trim(),
            workspaceDir: String(s.workspaceDir || s.cwd || "").trim(),
            archived: Boolean(s.archived === true || String(s.status || "").toLowerCase() === "archived"),
            updatedAtMs: Number.isFinite(parsedTs) ? parsedTs : 0,
          };
          const prev = byKey.get(key);
          if (!prev || entry.updatedAtMs >= prev.updatedAtMs) byKey.set(key, entry);
        };
        if (Array.isArray(payload.hosts)) {
          for (const h of payload.hosts) {
            if (!h || !Array.isArray(h.sessions)) continue;
            for (const s of h.sessions) pushRow(s, h.hostId);
          }
        }
        if (Array.isArray(payload.sessions)) {
          for (const s of payload.sessions) pushRow(s, s?.hostId);
        }
        return [...byKey.values()];
      } catch {
        return [];
      }
    };

    const extractWorkflowWakeupTokens = (run) => {
      const sources = [
        run?.workspaceDir ? basename(String(run.workspaceDir)) : "",
        typeof run?.domain === "string" ? run.domain : "",
        typeof run?.workflowId === "string" ? run.workflowId : "",
      ];
      const out = [];
      const seen = new Set();
      for (const raw of sources) {
        const parts = String(raw || "").toLowerCase().split(/[^a-z0-9]+/);
        for (const tok of parts) {
          if (tok.length < 3 || WORKFLOW_WAKEUP_STOP_WORDS.has(tok) || seen.has(tok)) continue;
          seen.add(tok);
          out.push(tok);
        }
      }
      return out;
    };

    const aBetterSession = (a, b) => {
      if (a.archived !== b.archived) return !a.archived;
      return a.updatedAtMs > b.updatedAtMs;
    };

    const selectWorkflowWakeupTarget = (run, organArgs, liveSessions) => {
      const findLiveTitle = (hostId, sessionId) => {
        const exact = liveSessions.find((s) => s.hostId === hostId && s.sessionId === sessionId);
        if (exact?.title) return exact.title;
        const bySid = liveSessions.find((s) => s.sessionId === sessionId);
        return bySid?.title || "";
      };

      const explicitSid = typeof organArgs?.notifySessionId === "string" ? organArgs.notifySessionId.trim() : "";
      if (explicitSid) {
        const hostId = typeof organArgs?.notifyHostId === "string" && organArgs.notifyHostId.trim()
          ? organArgs.notifyHostId.trim().toLowerCase()
          : "antigravity";
        return { hostId, sessionId: explicitSid, title: findLiveTitle(hostId, explicitSid), matchedBy: "explicit" };
      }

      const ownerSid = typeof run?.ownerSession?.sessionId === "string" ? run.ownerSession.sessionId.trim() : "";
      if (ownerSid) {
        const hostId = typeof run?.ownerSession?.hostId === "string" && run.ownerSession.hostId.trim()
          ? run.ownerSession.hostId.trim().toLowerCase()
          : "antigravity";
        return { hostId, sessionId: ownerSid, title: findLiveTitle(hostId, ownerSid), matchedBy: "owner_session" };
      }

      const runWs = typeof run?.workspaceDir === "string" ? run.workspaceDir.trim() : "";
      if (runWs) {
        const wsMatches = liveSessions
          .filter((s) => s.workspaceDir && sameWorkspace(s.workspaceDir, runWs))
          .sort((a, b) => {
            if (a.archived !== b.archived) return a.archived ? 1 : -1;
            return b.updatedAtMs - a.updatedAtMs;
          });
        if (wsMatches.length > 0) {
          const hit = wsMatches[0];
          return { hostId: hit.hostId, sessionId: hit.sessionId, title: hit.title, matchedBy: "workspace_exact" };
        }
      }

      const tokens = extractWorkflowWakeupTokens(run);
      if (tokens.length > 0) {
        let best = null;
        for (const s of liveSessions) {
          if (!s.title) continue;
          const lowerTitle = s.title.toLowerCase();
          const titleWords = new Set(lowerTitle.split(/[^a-z0-9]+/).filter(Boolean));
          let score = 0;
          for (const tok of tokens) {
            if (titleWords.has(tok)) score += 3;
            else if (lowerTitle.includes(tok)) score += 1;
          }
          if (score <= 0) continue;
          if (
            !best
            || score > best.score
            || (score === best.score && aBetterSession(s, best.session))
          ) {
            best = { score, session: s };
          }
        }
        if (best && best.score > 0) {
          const hit = best.session;
          return { hostId: hit.hostId, sessionId: hit.sessionId, title: hit.title, matchedBy: "title_token" };
        }
      }
      return null;
    };

    const wakeupWorkflowSessionAfterHumanAction = async ({ run, action, decision, feedback, toRound, organArgs }) => {
      const at = new Date().toISOString();
      const targetRunId = String(run?.runId || organArgs?.runId || "").trim();
      let fullRun = run && typeof run === "object" && run.runId ? run : null;
      if (!fullRun && targetRunId) {
        try {
          const st = await workflowLoopOrgan.invoke("status", {
            runId: targetRunId,
            ...(organArgs?.workspaceDir ? { workspaceDir: organArgs.workspaceDir } : {}),
          });
          if (st?.ok && st.run) fullRun = st.run;
        } catch { /* fall back to minimal run metadata */ }
      }
      if (!fullRun) {
        fullRun = {
          runId: targetRunId,
          title: "",
          workflowId: String(organArgs?.workflowId || ""),
          domain: "",
          workspaceDir: String(organArgs?.workspaceDir || ""),
          currentRound: 0,
        };
      }

      const liveSessions = await collectLiveSessionsForWakeup();
      const target = selectWorkflowWakeupTarget(fullRun, organArgs, liveSessions);
      if (!target) {
        const noTarget = { attempted: true, ok: false, reason: "no_target_session", at };
        if (fullRun.runId) workflowLoopOrgan.recordWakeup?.(fullRun.runId, noTarget);
        return noTarget;
      }

      const isRollback = action === "rollback" || decision === "rollback";
      const isApprove = !isRollback && decision === "approve_finish";
      const resolvedToRound = toRound ?? fullRun.restoredFromRound ?? 0;
      const actionSummary = isRollback
        ? `回退至第 ${resolvedToRound} 轮（rollback）`
        : isApprove
          ? "审核通过放行（approve_finish）"
          : "打回重跑（continue）";
      const nextStep = isApprove
        ? "机主已拍板放行，请完成收口与正面经验归档。"
        : "请按机主意见修改后推进下一轮并重新登记预览与拍板。";
      const cleanFeedback = typeof feedback === "string" ? feedback.trim() : "";
      const message = [
        `【工作流人工拍板通知】${actionSummary}`,
        `工作流：${fullRun.title || fullRun.workflowId || fullRun.runId}（runId: ${fullRun.runId}，当前第 ${fullRun.currentRound ?? 0} 轮）`,
        ...(fullRun.workspaceDir ? [`工作区：${fullRun.workspaceDir}`] : []),
        `机主意见：${cleanFeedback || "（未填写附加说明）"}`,
        `下一步：${nextStep}`,
      ].join("\n");

      const cleanWs = typeof fullRun.workspaceDir === "string" && isAbsolute(fullRun.workspaceDir.trim())
        ? fullRun.workspaceDir.trim()
        : "";
      const canWakeExisting = (target.hostId === "antigravity" || target.hostId === "codex")
        && WORKFLOW_WAKEUP_UUID_RE.test(target.sessionId);
      const sendBody = {
        targetHostId: target.hostId,
        targetSessionId: target.sessionId,
        hostId: target.hostId,
        sessionId: target.sessionId,
        mode: "existing",
        ...(canWakeExisting
          ? { wake: "existing" }
          : (target.hostId === "antigravity" ? { autoActivateIdle: true } : {})),
        fromHost: "exoskeleton-workflow",
        ...(cleanWs ? { workspaceDir: cleanWs } : {}),
        idempotencyKey: `wf-wakeup-${fullRun.runId}-r${fullRun.currentRound ?? 0}-${Date.now().toString(36)}`,
        message,
      };

      let timer = null;
      let wakeup;
      try {
        const sendRes = await Promise.race([
          dispatchInternalPostJson("/api/exoskeleton/sessions/send", sendBody),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("会话唤醒请求超时")), 8000);
            timer.unref?.();
          }),
        ]);
        const sendOk = Boolean(sendRes && sendRes.status >= 200 && sendRes.status < 300 && sendRes.data?.ok === true);
        if (sendOk) {
          wakeup = {
            attempted: true,
            ok: true,
            hostId: target.hostId,
            sessionId: target.sessionId,
            title: target.title,
            matchedBy: target.matchedBy,
            ...(sendRes.data?.deliveryId ? { deliveryId: sendRes.data.deliveryId } : {}),
            ...(sendRes.data?.deliveryStatus ? { deliveryStatus: sendRes.data.deliveryStatus } : {}),
            ...(sendRes.data?.wake?.state ? { wakeState: sendRes.data.wake.state } : {}),
            at,
          };
        } else {
          wakeup = {
            attempted: true,
            ok: false,
            hostId: target.hostId,
            sessionId: target.sessionId,
            title: target.title,
            matchedBy: target.matchedBy,
            reason: "send_failed",
            ...(sendRes?.data?.reason ? { detailReason: sendRes.data.reason } : {}),
            error: String(sendRes?.data?.error || `会话投递返回状态 ${sendRes?.status || 0}`),
            at,
          };
        }
      } catch (err) {
        wakeup = {
          attempted: true,
          ok: false,
          hostId: target.hostId,
          sessionId: target.sessionId,
          title: target.title,
          matchedBy: target.matchedBy,
          reason: "send_failed",
          error: err instanceof Error ? err.message : String(err),
          at,
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (fullRun.runId) workflowLoopOrgan.recordWakeup?.(fullRun.runId, wakeup);
      return wakeup;
    };

    const readWorkflowPreviewVersions = (wsDir, cache) => {
      if (typeof wsDir !== "string" || !wsDir.trim()) return [];
      const key = normalizeWorkspaceKey(wsDir) || wsDir;
      if (cache.has(key)) return cache.get(key);
      let versions = [];
      try {
        const manifestPath = join(wsDir, ".workbench", "preview", "versions.json");
        if (existsSync(manifestPath) && statSync(manifestPath).isFile()) {
          const parsed = JSON.parse(readFileSync(manifestPath, "utf8").replace(/^\uFEFF/, ""));
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && Array.isArray(parsed.versions)) {
            versions = parsed.versions.filter(
              (v) => v && typeof v === "object" && typeof v.versionId === "string" && v.versionId.trim(),
            );
          }
        }
      } catch { /* ignore unreadable or malformed versions.json */ }
      cache.set(key, versions);
      return versions;
    };

    const pickWorkflowPreviewMatch = (run, cache) => {
      const versions = readWorkflowPreviewVersions(run?.workspaceDir, cache);
      if (versions.length === 0) return { previewVersionId: "", previewLabel: "" };
      const gateArtifactVer = typeof run?.pendingGate?.artifactVersion === "string"
        ? run.pendingGate.artifactVersion.trim()
        : "";
      let matched = gateArtifactVer
        ? versions.find((v) => String(v.versionId || "").trim() === gateArtifactVer) || null
        : null;
      if (!matched) {
        let bestTs = -1;
        let bestByTs = null;
        for (const v of versions) {
          const rawTs = v.registeredAt || v.updatedAt || v.createdAt || "";
          const ts = typeof rawTs === "string" && rawTs.trim() ? Date.parse(rawTs) : Number.NaN;
          if (Number.isFinite(ts) && ts >= bestTs) {
            bestTs = ts;
            bestByTs = v;
          }
        }
        matched = bestByTs || versions[versions.length - 1];
      }
      const previewVersionId = matched ? String(matched.versionId || "").trim() : "";
      const previewLabel = matched ? String(matched.label || matched.title || previewVersionId).trim() : "";
      return { previewVersionId, previewLabel };
    };

    const workflowRunStatusRank = (status) => {
      if (status === "waiting_human") return 0;
      if (status === "running") return 1;
      return 2;
    };

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/workflows`,
        auth: "anonymous",
        handler: async (req, res) => {
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "GET") {
            res.setHeader("allow", "GET");
            sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
            return;
          }
          if (!workflowLoopOrgan) {
            sendJson(res, 503, { ok: false, error: "循环工作流模块尚未就绪" });
            return;
          }
          const sp = new URL(req.url || `${API_PREFIX}/workflows`, "http://127.0.0.1").searchParams;
          const rawQueryWs = sp.get("workspaceDir")?.trim() || "";
          const rawActiveWs = pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir || "";
          const activeFallbackWs = rawActiveWs && !isInternalExcludedWorkspaceDir(rawActiveWs) ? rawActiveWs : "";
          const queryWorkspaceDir = rawQueryWs || activeFallbackWs;

          const [defsRes, runsRes] = await Promise.all([
            workflowLoopOrgan.invoke("list_definitions", {}),
            workflowLoopOrgan.invoke("list_runs", { allWorkspaces: true }),
          ]);
          const definitions = Array.isArray(defsRes?.definitions) ? defsRes.definitions : [];
          const rawRuns = Array.isArray(runsRes?.runs) ? runsRes.runs : [];
          const previewCache = new Map();

          const runs = rawRuns.map((run) => {
            const wsDir = typeof run?.workspaceDir === "string" ? run.workspaceDir : "";
            const inCurrentWorkspace = Boolean(queryWorkspaceDir && wsDir && sameWorkspace(wsDir, queryWorkspaceDir));
            const workspaceName = wsDir ? basename(wsDir) : "";
            const { previewVersionId, previewLabel } = pickWorkflowPreviewMatch(run, previewCache);
            const bestRound = pickBestRound(run);
            return {
              ...run,
              inCurrentWorkspace,
              workspaceName,
              previewVersionId,
              previewLabel,
              bestRound,
            };
          });

          runs.sort((a, b) => {
            const statusDiff = workflowRunStatusRank(a.status) - workflowRunStatusRank(b.status);
            if (statusDiff !== 0) return statusDiff;
            const wsDiff = (b.inCurrentWorkspace ? 1 : 0) - (a.inCurrentWorkspace ? 1 : 0);
            if (wsDiff !== 0) return wsDiff;
            return String(b.updatedAt || "").localeCompare(String(a.updatedAt || ""));
          });

          const activeRunCount = runs.filter((r) => r.status === "running" || r.status === "waiting_human").length;
          const waitingHumanCount = runs.filter((r) => r.status === "waiting_human").length;
          sendJson(res, 200, {
            ok: true,
            workspaceDir: queryWorkspaceDir,
            definitionCount: definitions.length,
            runCount: runs.length,
            activeRunCount,
            waitingHumanCount,
            definitions,
            runs,
          });
        },
      }),
    );

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/workflows/action`,
        auth: "anonymous",
        handler: async (req, res) => {
          const gate = checkLocalDaemonAccess(req);
          if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
          if ((req.method || "GET").toUpperCase() !== "POST") {
            res.setHeader("allow", "POST");
            sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
            return;
          }
          if (!workflowLoopOrgan) {
            sendJson(res, 503, { ok: false, error: "循环工作流模块尚未就绪" });
            return;
          }
          let body;
          try { body = await readJsonBody(req); } catch (err) {
            sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
            return;
          }
          const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";
          if (!action || !WORKFLOW_PANEL_ALLOWED_ACTIONS.has(action)) {
            sendJson(res, 400, {
              ok: false,
              reason: "action_not_allowed",
              allowedActions: [...WORKFLOW_PANEL_ALLOWED_ACTIONS],
              error: `不支持的工作流操作：${action || "(空)"}`,
            });
            return;
          }
          const nestedArgs = body.args && typeof body.args === "object" && !Array.isArray(body.args) ? body.args : {};
          const flatArgs = {};
          for (const [k, v] of Object.entries(body)) {
            if (k === "action" || k === "args") continue;
            flatArgs[k] = v;
          }
          const organArgs = { ...flatArgs, ...nestedArgs };
          if (action === "start" && !(typeof organArgs.workspaceDir === "string" && organArgs.workspaceDir.trim())) {
            const fallbackWs = pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir;
            if (fallbackWs) organArgs.workspaceDir = fallbackWs;
          }
          let result;
          try {
            result = await workflowLoopOrgan.invoke(action, organArgs);
          } catch (err) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
            return;
          }
          if (
            (action === "submit_human_feedback" || action === "rollback")
            && result?.ok
            && !result?.idempotent
            && !result?.alreadyResolved
            && organArgs.skipWakeup !== true
          ) {
            const wakeup = await wakeupWorkflowSessionAfterHumanAction({
              run: result.run,
              action,
              decision: result.decision || organArgs.decision || "",
              feedback: result.feedback || organArgs.feedback || organArgs.reason || organArgs.note || "",
              toRound: result.rollbackResult?.toRound ?? result.toRound ?? organArgs.toRound ?? organArgs.rollbackToRound,
              organArgs,
            });
            result = { ...result, wakeup };
          }
          if (result?.ok && action !== "status") {
            emitDaemonEvent("workflow.updated", {
              action,
              runId: result.runId || result.run?.runId || organArgs.runId || "",
              workflowId: result.definition?.id || result.run?.workflowId || organArgs.workflowId || "",
              workspaceDir: result.workspaceDir || result.run?.workspaceDir || organArgs.workspaceDir || "",
              at: new Date().toISOString(),
            });
          }
          const httpStatus = result?.ok
            ? 200
            : (typeof result?.status === "number" && Number.isInteger(result.status) && result.status >= 400 && result.status <= 599
                ? result.status
                : (result?.blocked || result?.conflict ? 409 : 400));
          sendJson(res, httpStatus, result);
        },
      }),
    );

    const OPEN_FILE_BLOCKED_EXTENSIONS = new Set([
      ".exe", ".msi", ".msp", ".msu", ".bat", ".cmd", ".ps1", ".psm1", ".psd1",
      ".vbs", ".vbe", ".js", ".jse", ".mjs", ".cjs", ".wsf", ".wsh",
      ".scr", ".com", ".pif", ".hta", ".lnk", ".url", ".reg", ".inf", ".cpl",
      ".sh", ".bash", ".zsh", ".ksh", ".csh", ".command", ".app",
      ".py", ".pyw", ".rb", ".pl", ".php", ".jar", ".jnlp", ".dll", ".ocx", ".sys", ".drv", ".so", ".dylib",
    ]);

    const isInsideRealDir = (baseReal, targetPath) => {
      const rel = relative(baseReal, targetPath);
      return Boolean(rel && rel !== "." && !rel.startsWith("..") && !isAbsolute(rel));
    };

    daemonDisposers.push(
      webServer.register({
        kind: "exact",
        path: `${API_PREFIX}/workspace/open-file`,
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
          const rawWs = typeof body.workspaceDir === "string" ? body.workspaceDir.trim() : "";
          const rawRel = typeof body.relPath === "string" ? body.relPath.trim() : "";
          const reveal = body.reveal === true;
          const dryRun = body.dryRun === true;

          // 1. Validate workspaceDir (must be an existing absolute non-excluded directory)
          if (!rawWs || /[\x00-\x1f\x7f]/.test(rawWs) || !isAbsolute(rawWs)) {
            sendJson(res, 400, { ok: false, reason: "invalid_workspace", error: "项目目录路径无效" });
            return;
          }
          if (isInternalExcludedWorkspaceDir(rawWs)) {
            sendJson(res, 403, { ok: false, reason: "workspace_excluded", error: "禁止访问内部排除目录" });
            return;
          }
          let wsReal = "";
          try {
            const wsStat = statSync(rawWs);
            if (!wsStat.isDirectory()) {
              sendJson(res, 400, { ok: false, reason: "workspace_not_directory", error: "项目路径不是有效目录" });
              return;
            }
            wsReal = realpathSync(rawWs);
          } catch {
            sendJson(res, 400, { ok: false, reason: "workspace_not_found", error: "项目目录不存在" });
            return;
          }
          if (isInternalExcludedWorkspaceDir(wsReal)) {
            sendJson(res, 403, { ok: false, reason: "workspace_excluded", error: "禁止访问内部排除目录" });
            return;
          }

          // 2. Validate relPath (non-empty relative path, no drive/leading slash/control chars/..)
          if (!rawRel || /[\x00-\x1f\x7f]/.test(rawRel)) {
            sendJson(res, 400, { ok: false, reason: "invalid_rel_path", error: "文件路径无效" });
            return;
          }
          if (/^[A-Za-z]:/.test(rawRel) || rawRel.includes(":") || /^[/\\]/.test(rawRel) || isAbsolute(rawRel)) {
            sendJson(res, 400, { ok: false, reason: "absolute_path_forbidden", error: "只允许项目内相对文件路径" });
            return;
          }
          const relSegments = rawRel.replace(/\\/g, "/").split("/");
          if (relSegments.some((seg) => seg === "..")) {
            sendJson(res, 400, { ok: false, reason: "path_traversal", error: "禁止路径穿越访问项目外部文件" });
            return;
          }
          const cleanSegments = relSegments.filter((seg) => seg && seg !== ".");
          if (cleanSegments.length === 0) {
            sendJson(res, 400, { ok: false, reason: "invalid_rel_path", error: "文件路径不能为空" });
            return;
          }
          const normalizedRel = cleanSegments.join("/");

          // 3. Resolve & enforce physical containment (lexical + lstatSync + realpathSync against symlinks)
          const fullPath = resolve(wsReal, normalizedRel);
          if (!isInsideRealDir(wsReal, fullPath)) {
            sendJson(res, 403, { ok: false, reason: "outside_workspace", error: "目标路径超出项目目录范围" });
            return;
          }
          let lstat;
          try {
            lstat = lstatSync(fullPath);
          } catch {
            sendJson(res, 404, { ok: false, reason: "file_not_found", error: "目标文件不存在" });
            return;
          }
          let targetReal = "";
          try {
            targetReal = realpathSync(fullPath);
          } catch {
            sendJson(res, 404, { ok: false, reason: "file_not_found", error: "目标文件无法访问或已失效" });
            return;
          }
          if (!isInsideRealDir(wsReal, targetReal)) {
            sendJson(res, 403, { ok: false, reason: "symlink_escape", error: "禁止通过符号链接访问项目目录之外的文件" });
            return;
          }
          let targetStat;
          try {
            targetStat = lstat.isSymbolicLink() ? statSync(targetReal) : lstat;
          } catch {
            sendJson(res, 404, { ok: false, reason: "file_not_found", error: "目标文件不存在" });
            return;
          }
          if (!targetStat.isFile()) {
            sendJson(res, 400, { ok: false, reason: "not_a_file", error: "仅支持打开普通文件" });
            return;
          }

          // 4. Block executable/script extensions when directly opening (allow reveal in file explorer)
          const targetExt = extname(targetReal).toLowerCase();
          const linkExt = extname(fullPath).toLowerCase();
          if (!reveal && (OPEN_FILE_BLOCKED_EXTENSIONS.has(targetExt) || OPEN_FILE_BLOCKED_EXTENSIONS.has(linkExt))) {
            sendJson(res, 403, {
              ok: false,
              reason: "executable_blocked",
              ext: targetExt || linkExt,
              error: "为保障安全，禁止直接运行可执行或脚本文件；可在文件夹中定位查看。",
            });
            return;
          }

          // 5. Dry-run hook for automated security verification without spawning OS windows
          if (dryRun) {
            sendJson(res, 200, {
              ok: true,
              dryRun: true,
              fullPath: targetReal,
              relPath: normalizedRel,
              reveal,
              fileName: basename(targetReal),
            });
            return;
          }

          // 6. Launch system default application or reveal in OS file explorer
          try {
            let child;
            if (process.platform === "win32") {
              if (reveal) {
                child = spawn("explorer.exe", ["/select," + targetReal], { detached: true, stdio: "ignore" });
              } else {
                child = spawn("cmd.exe", ["/c", "start", "", targetReal], { detached: true, stdio: "ignore", windowsHide: true });
              }
            } else if (process.platform === "darwin") {
              child = spawn("open", reveal ? ["-R", targetReal] : [targetReal], { detached: true, stdio: "ignore" });
            } else {
              child = spawn("xdg-open", [reveal ? dirname(targetReal) : targetReal], { detached: true, stdio: "ignore" });
            }
            if (child && typeof child.on === "function") child.on("error", () => {});
            if (child && typeof child.unref === "function") child.unref();
          } catch (err) {
            sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
            return;
          }

          sendJson(res, 200, {
            ok: true,
            opened: true,
            reveal,
            relPath: normalizedRel,
            fileName: basename(targetReal),
          });
        },
      }),
    );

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

    capabilityRegistry = mountCapabilityRegistryRoutes(webServer, {
      checkAccess: checkLocalDaemonAccess,
      getExtensions: () => extensionSlots.listExtensions(),
      getWebAiStatus: () => browserWebAi.getStatus(),
      ...(capabilityRegistryPath ? { modulePath: capabilityRegistryPath } : {}),
      ...(typeof options.hotReload === "boolean" ? { hotReload: options.hotReload } : {}),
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
      onE2eeVerified: (info) => {
        frpTunnel?.recordPairedHostVerified?.(info);
        if (info?.deviceId) mobileRelay?.touchDevice?.(info.deviceId, { transport: "e2ee_stream" });
      },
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
    daemonDisposers.push(() => streamHandlers.dispose?.());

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

    // External companion software human annotation real-time interrupt bus
    const MAX_UNREAD_COMPANION_ANNOTATIONS = 64;
    const MAX_READ_COMPANION_ANNOTATIONS = 64;
    const companionAnnPath = exoHome ? join(exoHome, "companion-annotations.json") : "";
    const cleanAnnStr = (v, max = 240) => {
      if (typeof v !== "string") return "";
      const s = v.replace(/\0/g, "").trim();
      return s.length > max ? s.slice(0, max) : s;
    };
    let companionAnnotationItems = [];
    if (companionAnnPath && existsSync(companionAnnPath)) {
      try {
        const parsed = JSON.parse(readFileSync(companionAnnPath, "utf8"));
        const rows = Array.isArray(parsed) ? parsed : (Array.isArray(parsed?.annotations) ? parsed.annotations : []);
        for (const row of rows) {
          if (!row || typeof row !== "object") continue;
          const id = cleanAnnStr(row.id, 80);
          const source = cleanAnnStr(row.source, 80);
          const note = cleanAnnStr(row.note, 2000);
          if (!id || !source || !note) continue;
          companionAnnotationItems.push({
            id,
            source,
            workspaceDir: cleanAnnStr(row.workspaceDir, 400),
            sessionId: cleanAnnStr(row.sessionId, 160),
            targetRef: cleanAnnStr(row.targetRef, 240),
            note,
            severity: row.severity === "note" ? "note" : "interrupt",
            author: cleanAnnStr(row.author, 64) || "human",
            read: row.read === true,
            createdAt: cleanAnnStr(row.createdAt, 60) || new Date().toISOString(),
            ackedAt: cleanAnnStr(row.ackedAt, 60),
          });
        }
      } catch { companionAnnotationItems = []; }
    }
    const persistCompanionAnnotations = () => {
      if (!companionAnnPath) return;
      try {
        atomicWriteJson(companionAnnPath, {
          version: 1,
          updatedAt: new Date().toISOString(),
          annotations: companionAnnotationItems,
        });
      } catch { /* non-fatal persistence */ }
    };
    const trimCompanionAnnotations = () => {
      const unread = companionAnnotationItems.filter((a) => !a.read);
      const read = companionAnnotationItems.filter((a) => a.read);
      const keptUnread = unread.length > MAX_UNREAD_COMPANION_ANNOTATIONS
        ? unread.slice(unread.length - MAX_UNREAD_COMPANION_ANNOTATIONS)
        : unread;
      const keptRead = read.length > MAX_READ_COMPANION_ANNOTATIONS
        ? read.slice(read.length - MAX_READ_COMPANION_ANNOTATIONS)
        : read;
      companionAnnotationItems = [...keptRead, ...keptUnread].sort((a, b) =>
        String(a.createdAt || "").localeCompare(String(b.createdAt || "")),
      );
    };
    const companionAnnotations = {
      add(input = {}) {
        const source = cleanAnnStr(input.source, 80);
        const note = cleanAnnStr(input.note, 2000);
        if (!source) return { ok: false, status: 400, error: "缺少伴生来源 source" };
        if (!note) return { ok: false, status: 400, error: "缺少批注内容 note" };
        const rawSeverity = input.severity !== undefined ? cleanAnnStr(String(input.severity), 24).toLowerCase() : "interrupt";
        if (rawSeverity !== "interrupt" && rawSeverity !== "note") {
          return { ok: false, status: 400, error: 'severity 仅支持 "interrupt" 或 "note"' };
        }
        const item = {
          id: `ann_${randomUUID().replace(/-/g, "").slice(0, 12)}`,
          source,
          workspaceDir: cleanAnnStr(input.workspaceDir, 400),
          sessionId: cleanAnnStr(input.sessionId, 160),
          targetRef: cleanAnnStr(input.targetRef, 240),
          note,
          severity: rawSeverity,
          author: cleanAnnStr(input.author, 64) || "human",
          read: false,
          createdAt: new Date().toISOString(),
          ackedAt: "",
        };
        companionAnnotationItems.push(item);
        trimCompanionAnnotations();
        persistCompanionAnnotations();
        emitDaemonEvent("companion.annotation", item);
        if (item.severity === "interrupt") {
          try {
            surface?.recordAutoPulse?.({
              actionSummary: `收到外部伴生画布批注（${item.source}）：${item.note.slice(0, 60)}`,
              reason: "外部伴生软件人类批注",
            });
          } catch {}
        }
        const unreadCount = companionAnnotationItems.filter((a) => !a.read).length;
        return { ok: true, status: 200, annotation: item, unreadCount };
      },
      list(filter = {}) {
        const ws = cleanAnnStr(filter.workspaceDir, 400);
        const includeGlobal = filter.includeGlobal === true || filter.includeGlobal === "1" || filter.includeGlobal === "true";
        const unreadOnly = filter.unreadOnly === true || filter.unreadOnly === "1" || filter.unreadOnly === "true";
        const srcFilter = cleanAnnStr(filter.source, 80).toLowerCase();
        const sidFilter = cleanAnnStr(filter.sessionId, 160);
        const matched = companionAnnotationItems.filter((item) => {
          if (unreadOnly && item.read) return false;
          if (ws) {
            if (!item.workspaceDir) {
              if (!includeGlobal) return false;
            } else if (!sameWorkspace(item.workspaceDir, ws)) {
              return false;
            }
          }
          if (srcFilter && item.source.toLowerCase() !== srcFilter) return false;
          if (sidFilter && item.sessionId !== sidFilter) return false;
          return true;
        }).slice().reverse();
        return {
          ok: true,
          unreadCount: matched.filter((a) => !a.read).length,
          totalUnreadCount: companionAnnotationItems.filter((a) => !a.read).length,
          totalCount: matched.length,
          annotations: matched,
        };
      },
      ack(input = {}) {
        const ackAll = input.all === true;
        const ws = cleanAnnStr(input.workspaceDir, 400);
        const rawIds = Array.isArray(input.ids) ? input.ids : (typeof input.id === "string" && input.id.trim() ? [input.id] : []);
        const idSet = new Set(rawIds.map((x) => cleanAnnStr(String(x || ""), 80)).filter(Boolean));
        if (!ackAll && idSet.size === 0) {
          return { ok: false, status: 400, error: "请提供要已读的 ids 数组或传 all: true" };
        }
        const nowIso = new Date().toISOString();
        const ackedIds = [];
        for (const item of companionAnnotationItems) {
          if (item.read) continue;
          const hit = ackAll
            ? (!ws || !item.workspaceDir || sameWorkspace(item.workspaceDir, ws))
            : idSet.has(item.id);
          if (hit) {
            item.read = true;
            item.ackedAt = nowIso;
            ackedIds.push(item.id);
          }
        }
        if (ackedIds.length > 0) {
          trimCompanionAnnotations();
          persistCompanionAnnotations();
        }
        const unreadCount = companionAnnotationItems.filter((a) => !a.read).length;
        emitDaemonEvent("companion.annotations.acked", { ackedIds, unreadCount });
        return { ok: true, status: 200, ackedCount: ackedIds.length, ackedIds, unreadCount };
      },
    };
    const handlePostCompanionAnnotation = async (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "POST") {
        res.setHeader("allow", "POST");
        sendJson(res, 405, { ok: false, error: "仅支持 POST" });
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = companionAnnotations.add(body || {});
      sendJson(res, out.status || (out.ok ? 200 : 400), out);
    };
    const handleGetCompanionAnnotations = (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "GET") {
        res.setHeader("allow", "GET");
        sendJson(res, 405, { ok: false, error: "仅支持 GET" });
        return;
      }
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      sendJson(res, 200, companionAnnotations.list({
        workspaceDir: sp.get("workspaceDir") || "",
        unreadOnly: sp.get("unreadOnly") || "",
        includeGlobal: sp.get("includeGlobal") || "",
        source: sp.get("source") || "",
        sessionId: sp.get("sessionId") || "",
      }));
    };
    const handleAckCompanionAnnotations = async (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "POST") {
        res.setHeader("allow", "POST");
        sendJson(res, 405, { ok: false, error: "仅支持 POST" });
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const out = companionAnnotations.ack(body || {});
      sendJson(res, out.status || (out.ok ? 200 : 400), out);
    };
    daemonDisposers.push(
      webServer.register({ kind: "exact", path: "/api/exoskeleton/companion/annotation", auth: "anonymous", handler: handlePostCompanionAnnotation }),
      webServer.register({ kind: "exact", path: `${API_PREFIX}/companion/annotation`, auth: "anonymous", handler: handlePostCompanionAnnotation }),
      webServer.register({ kind: "exact", path: "/api/exoskeleton/companion/annotations", auth: "anonymous", handler: handleGetCompanionAnnotations }),
      webServer.register({ kind: "exact", path: `${API_PREFIX}/companion/annotations`, auth: "anonymous", handler: handleGetCompanionAnnotations }),
      webServer.register({ kind: "exact", path: "/api/exoskeleton/companion/annotations/ack", auth: "anonymous", handler: handleAckCompanionAnnotations }),
      webServer.register({ kind: "exact", path: `${API_PREFIX}/companion/annotations/ack`, auth: "anonymous", handler: handleAckCompanionAnnotations }),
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
      ...(capabilityRegistryPath ? { capabilityRegistryPath } : {}),
      ...(typeof options.hotReload === "boolean" ? { hotReload: options.hotReload } : {}),
      sendJson,
    });
    daemonDisposers.push(() => agentManifest.dispose());

    // Open self-describing API catalog (`GET /api/exoskeleton/open-api` & `GET /api/workbench-v2/open-api`)
    const buildOpenApiCatalog = () => {
      const cliEntry = (relPath, summary, usage) => ({
        name: basename(relPath, ".mjs"),
        relPath,
        absPath: join(PKG_ROOT, relPath),
        available: existsSync(join(PKG_ROOT, relPath)),
        summary,
        usage,
      });
      return {
        ok: true,
        schema: "exoskeleton.open-api.v1",
        version,
        origin,
        apiBase,
        generatedAt: new Date().toISOString(),
        auth: {
          local: "Loopback-only HTTP guard (127.0.0.1 / ::1, rejects proxy headers & cross-origin).",
          remote: "Remote access requires end-to-end encryption (exo-e2ee-v1) with paired device token.",
          secrets: "API observer keys are stored strictly in <exoHome>/api-profiles/<id>/secret.json (0600) and isolated codex-home/auth.json; never returned over HTTP.",
        },
        endpoints: [
          { category: "discovery", method: "GET", path: "/api/exoskeleton/open-api", aliases: [`${API_PREFIX}/open-api`], summary: "本机外骨骼开放原语自描述目录（HTTP 端点、CLI、MCP 与组合示例）" },
          { category: "discovery", method: "GET", path: `${API_PREFIX}/health`, summary: "守护进程健康检查、版本与端口状态" },
          { category: "discovery", method: "GET", path: "/api/exoskeleton/manifest", aliases: [`${API_PREFIX}/manifest`], summary: "Agent 运行态全景清单与能力摘要" },
          { category: "api-observer", method: "GET", path: "/api/exoskeleton/api-observers", aliases: [`${API_PREFIX}/api-observers`], summary: "查询本机 codex.exe 可用状态、脱敏 API 配置清单与已启动观察员会话" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/profiles", aliases: [`${API_PREFIX}/api-observers/profiles`], summary: "新建或更新 OpenAI/兼容 API 配置并同步隔离 CODEX_HOME" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/profiles/delete", aliases: [`${API_PREFIX}/api-observers/profiles/delete`, "DELETE /api/exoskeleton/api-observers/profiles"], summary: "停止关联观察员并删除配置及本地密钥文件" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/profiles/test", aliases: [`${API_PREFIX}/api-observers/profiles/test`], summary: "对 <baseUrl>/models 发起实时探活校验连通性与模型可见性" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/launch", aliases: [`${API_PREFIX}/api-observers/launch`], summary: "启动隔离 codex.exe app-server 观察员会话，可选自动加入项目群/总群/自建群" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/send", aliases: [`${API_PREFIX}/api-observers/send`], summary: "向指定观察员会话发送消息（默认即时回执+后台异步回复，可传 waitForReply: true 同步等待）" },
          { category: "api-observer", method: "GET", path: "/api/exoskeleton/api-observers/history", aliases: [`${API_PREFIX}/api-observers/history`], summary: "按 sessionId 读取观察员完整对话历史" },
          { category: "api-observer", method: "POST", path: "/api/exoskeleton/api-observers/stop", aliases: [`${API_PREFIX}/api-observers/stop`], summary: "停止观察员常驻进程（传 remove: true 同时移除会话记录）" },
          { category: "sessions", method: "GET", path: "/api/exoskeleton/sessions", aliases: [`${API_PREFIX}/sessions`], summary: "跨宿主统一会话目录（Antigravity / Codex / DSH / API Observer / Web AI）" },
          { category: "sessions", method: "POST", path: "/api/exoskeleton/sessions/send", aliases: [`${API_PREFIX}/sessions/send`], summary: "跨宿主定向发送消息或唤醒指定原会话" },
          { category: "sessions", method: "GET", path: `${API_PREFIX}/sessions/history`, summary: "按 hostId + sessionId 读取跨宿主统一会话历史" },
          { category: "sessions", method: "POST", path: "/api/exoskeleton/sessions/ack", summary: "原会话实名签收跨端投递回执" },
          { category: "project-room", method: "POST", path: "/api/exoskeleton/project-room", summary: "项目群 / 总群 / 自建群统一操作入口（projects/history/context/send/join/ack/status 等）" },
          { category: "project-room", method: "GET", path: "/api/exoskeleton/events", aliases: [`${API_PREFIX}/events`], summary: "本机实时 SSE 事件流（room.updated / sessions.updated / workflow.updated 等）" },
          { category: "organs", method: "POST", path: "/api/exoskeleton/organ/call", summary: "调用热插拔协作器官（project-team / workflow-loop / war-room / adaptive-swarm 等）" },
          { category: "workflows", method: "GET", path: `${API_PREFIX}/workflows`, summary: "列出循环工作流定义与运行态实例" },
          { category: "workflows", method: "POST", path: `${API_PREFIX}/workflows/action`, summary: "启动、拍板、回退或收口循环工作流" },
          { category: "memory", method: "GET", path: "/api/exoskeleton/cortex/search", summary: "检索本机纯文本 Exocortex 记忆" },
          { category: "borrow", method: "POST", path: "/api/exoskeleton/borrow", summary: "跨软件工具互借总线" },
          { category: "transports", method: "GET", path: "/api/exoskeleton/transports", summary: "公网中继传输驱动状态查询" },
          { category: "web-ai", method: "GET", path: "/api/exoskeleton/web-ai/status", summary: "可见浏览器 CDP 网页 AI 桥接状态" },
          { category: "companion", method: "POST", path: "/api/exoskeleton/companion/annotation", aliases: [`${API_PREFIX}/companion/annotation`], summary: "外部伴生软件写入人类实时批注并广播中断事件" },
          { category: "companion", method: "GET", path: "/api/exoskeleton/companion/annotations", aliases: [`${API_PREFIX}/companion/annotations`], summary: "按目录与未读态查询外部伴生软件人类批注队列" },
          { category: "companion", method: "POST", path: "/api/exoskeleton/companion/annotations/ack", aliases: [`${API_PREFIX}/companion/annotations/ack`], summary: "将外部伴生软件人类批注标记为已读" },
          { category: "mcp", method: "POST", path: "/api/exoskeleton/mcp", summary: "本机 MCP over HTTP 标准入口" },
        ],
        cliTools: [
          cliEntry("scripts/exo-api-observer.mjs", "开放式独立 API 观察员管理与对话 CLI（纯 JSON 输出）", "node scripts/exo-api-observer.mjs --help"),
          cliEntry("scripts/exo-room.mjs", "项目群 / 自建群读帖、发信、点名与精确依据 CLI", "node scripts/exo-room.mjs help"),
          cliEntry("scripts/exo-team.mjs", "项目协作对齐、认领工单、验收与收件箱 CLI", "node scripts/exo-team.mjs help"),
          cliEntry("scripts/exo-thought.mjs", "「一起想想」跨会话深度议题接力 CLI", "node scripts/exo-thought.mjs help"),
          cliEntry("scripts/wb.mjs", "外骨骼工作台健康诊断与快捷管理 CLI", "node scripts/wb.mjs doctor"),
          cliEntry("scripts/mcp-bridge.mjs", "标准 stdio MCP 桥接入口", "node scripts/mcp-bridge.mjs"),
        ],
        mcpTools: {
          httpEndpoint: `${origin}/api/exoskeleton/mcp`,
          stdioBridge: join(PKG_ROOT, "scripts", "mcp-bridge.mjs"),
          tools: [
            { name: "exo_bus", summary: "查看会话、跨宿主收发与回查投递回执" },
            { name: "exo_exec", summary: "调用工作台核心工具与安全执行入口" },
            { name: "exo_memory", summary: "查询、提案与确认本机 Exocortex 纯文本记忆" },
            { name: "exo_organ", summary: "调用热插拔多智能体协作器官与循环工作流" },
            { name: "open_exoskeleton", summary: "打开或定位本机外骨骼桌面工作台面板" },
          ],
        },
        examples: [
          {
            title: "保存并测试 API 观察员配置",
            steps: [
              `node scripts/exo-api-observer.mjs save --name "代码观察员" --base-url "https://api.openai.com/v1" --model "gpt-5.4-mini" --api-key "$OPENAI_API_KEY"`,
              `node scripts/exo-api-observer.mjs test --profile-id "<profileId>"`,
            ],
          },
          {
            title: "启动只读观察员并自动加入项目群",
            steps: [
              `node scripts/exo-api-observer.mjs launch --profile-id "<profileId>" --workspace-dir "<projectDir>" --room-id "<projectDir>"`,
              `node scripts/exo-api-observer.mjs send --session-id "<sessionId>" --text "请通读关键入口并给出风险评估" --wait`,
            ],
          },
          {
            title: "直接通过 HTTP 调开放原语目录与观察员接口",
            curl: [
              `curl -s "${origin || "http://127.0.0.1:18956"}/api/exoskeleton/open-api"`,
              `curl -s "${origin || "http://127.0.0.1:18956"}/api/exoskeleton/api-observers"`,
            ],
          },
        ],
      };
    };

    const handleOpenApiCatalog = (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "GET") {
        res.setHeader("allow", "GET");
        sendJson(res, 405, { ok: false, error: "仅支持 GET" });
        return;
      }
      sendJson(res, 200, buildOpenApiCatalog());
    };
    daemonDisposers.push(
      webServer.register({ kind: "exact", path: "/api/exoskeleton/open-api", auth: "anonymous", handler: handleOpenApiCatalog }),
      webServer.register({ kind: "exact", path: `${API_PREFIX}/open-api`, auth: "anonymous", handler: handleOpenApiCatalog }),
    );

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
    const initialResolvedBuildId = coreUiRoutes.getLiveUiBuildId();
    gateInfo = {
      ok: true,
      starting: false,
      pid: process.pid,
      version,
      uiBuildId: initialResolvedBuildId,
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
      uiBuildId: initialResolvedBuildId,
      getLiveUiBuildId: () => coreUiRoutes.getLiveUiBuildId(),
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
      companionAnnotations,
      aiDiscovery,
      apiObserver,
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
