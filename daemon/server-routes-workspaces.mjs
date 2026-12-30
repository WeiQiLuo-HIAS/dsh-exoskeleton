/**
 * Shell capability registry and shell/workspace/cockpit-dispatch HTTP routes
 * extracted from `daemon/server.mjs` (`daemon/server-routes-workspaces.mjs`).
 */
import { persistRuntimeEndpoint } from "../loader/host-config.js";
import { isShellCallable, normalizeLoopbackUrl, normalizeProvides } from "./borrow-routes.mjs";
import { E2EE_STREAM_PATH } from "./e2ee-stream.mjs";
import { saveProjectAlias } from "./workspace-display.mjs";
import { CORE_CAPABILITIES, buildAdapterSpec } from "./server-adapter-spec.mjs";
import {
  API_PREFIX,
  atomicWriteJson,
  checkLocalDaemonAccess,
  normalizeCapabilities,
  postLocalCommand,
  readJsonBody,
  resolveLoopbackCommandUrl,
  sendJson,
} from "./server-helpers.mjs";
import {
  collectRecentPreviews,
  isInternalExcludedWorkspaceDir,
  validateExplicitWorkspacePath,
} from "./server-workspace-helpers.mjs";

export function createShellRegistry(ctx) {
  const {
    runtimeFilePath,
    legacyEndpointPath,
    startedAt,
    uiBuildId,
    getUiBuildId,
    initialWorkspaceDir,
    isPidAlive,
    getHost,
    getPort,
    getOrigin,
    getApiBase,
    getUiUrl,
    getPool,
    isClosed,
    emitDaemonEvent,
  } = ctx;

  const shellsMap = new Map();

  function buildShellsSnapshot() {
    const connectedShells = [];
    const shellsObj = {};
    const capSet = new Set();
    for (const shell of shellsMap.values()) {
      const provides = Array.isArray(shell.provides) ? shell.provides.map((p) => ({ ...p })) : [];
      const callable = isShellCallable(shell);
      connectedShells.push({ ...shell, capabilities: shell.capabilities.slice(), provides, callable });
      shellsObj[shell.hostId] = {
        connected: true,
        hostName: shell.hostName,
        ...(shell.pid !== null ? { pid: shell.pid } : {}),
        capabilities: shell.capabilities.slice(),
        provides,
        callable,
        ...(shell.callbackUrl ? { callbackUrl: shell.callbackUrl } : {}),
        updatedAt: shell.updatedAt,
      };
      for (const cap of shell.capabilities) capSet.add(cap);
    }
    connectedShells.sort((a, b) => a.hostId.localeCompare(b.hostId));
    return {
      connectedShells,
      shells: shellsObj,
      effectiveCapabilities: [...capSet].sort(),
    };
  }

  let lastRuntimeSig = "";

  function syncRuntimeFiles(precomputedSnap = null, { force = false } = {}) {
    const origin = getOrigin();
    const apiBase = getApiBase();
    if (!origin || !apiBase || isClosed()) return;
    const snap = precomputedSnap || snapshotShells({ skipSync: true });
    const pool = getPool();
    const rawWorkspaces = pool?.listWorkspaces?.() ?? [initialWorkspaceDir];
    const workspaces = rawWorkspaces.filter((d) => !isInternalExcludedWorkspaceDir(d));
    const rawActive = pool?.getActiveWorkspaceDir?.() ?? initialWorkspaceDir;
    const activeWorkspaceDir = isInternalExcludedWorkspaceDir(rawActive)
      ? (workspaces[0] || "")
      : rawActive;
    const stableShells = {};
    for (const [k, s] of Object.entries(snap.shells || {})) {
      if (!s || typeof s !== "object") continue;
      stableShells[k] = {
        hostId: s.hostId,
        hostName: s.hostName,
        connected: s.connected,
        pid: s.pid,
        capabilities: s.capabilities,
        provides: s.provides,
        callable: s.callable,
        ...(s.callbackUrl ? { callbackUrl: s.callbackUrl } : {}),
      };
    }
    const activeUiBuildId = typeof getUiBuildId === "function" ? (getUiBuildId() || uiBuildId) : uiBuildId;
    const runtimeSig = JSON.stringify({
      pid: process.pid,
      host: getHost(),
      port: getPort(),
      origin,
      apiBase,
      uiUrl: getUiUrl(),
      startedAt,
      uiBuildId: activeUiBuildId,
      workspaces,
      activeWorkspaceDir,
      shells: stableShells,
    });
    if (!force && runtimeSig === lastRuntimeSig) return;
    lastRuntimeSig = runtimeSig;
    const runtimePayload = {
      version: 1,
      pid: process.pid,
      host: getHost(),
      port: getPort(),
      origin,
      apiBase,
      uiUrl: getUiUrl(),
      startedAt,
      uiBuildId: activeUiBuildId,
      workspaces,
      activeWorkspaceDir,
      shells: snap.shells,
    };
    atomicWriteJson(runtimeFilePath, runtimePayload);
    if (legacyEndpointPath) {
      persistRuntimeEndpoint(apiBase, origin, legacyEndpointPath, {
        workspaces,
        activeWorkspaceDir,
        kind: "exoskeleton-daemon",
      });
    }
  }

  function snapshotShells(opts = {}) {
    const pruned = [];
    if (opts.pruneDead !== false) {
      for (const [hostId, shell] of shellsMap.entries()) {
        if (typeof shell?.pid === "number" && shell.pid > 0 && !isPidAlive(shell.pid)) {
          shellsMap.delete(hostId);
          pruned.push(shell);
        }
      }
    }
    const snap = buildShellsSnapshot();
    if (pruned.length > 0) {
      if (opts.skipSync !== true) {
        syncRuntimeFiles(snap);
      }
      const now = new Date().toISOString();
      for (const dead of pruned) {
        emitDaemonEvent("shell.updated", {
          action: "pruned",
          hostId: dead.hostId,
          pid: dead.pid,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
          at: now,
        });
      }
    }
    return snap;
  }

  function getCapabilitiesPayload() {
    const snap = snapshotShells();
    return {
      ok: true,
      standalone: true,
      coreCapabilities: CORE_CAPABILITIES.slice(),
      connectedShells: snap.connectedShells,
      shells: snap.shells,
      effectiveCapabilities: snap.effectiveCapabilities,
    };
  }

  return {
    shellsMap,
    buildShellsSnapshot,
    snapshotShells,
    getCapabilitiesPayload,
    syncRuntimeFiles,
  };
}

/**
 * Mount shell negotiation (`/shell/register`, `/shell/unregister`, `/capabilities`, `/adapter-spec`)
 * and workspace/cockpit-dispatch routes (`/workspaces`, `/workspaces/active`, `/workspaces/alias`, `/cockpit/dispatch`).
 */
export function mountShellAndWorkspaceRoutes(webServer, ctx) {
  const {
    exoHome,
    version,
    isPidAlive,
    shellRegistry,
    getPool,
    getOrigin,
    getApiBase,
    getUiUrl,
    getHotOrgans,
    getMobileHost,
    remoteTokenReader,
    buildWorkspacesPayload,
    emitDaemonEvent,
  } = ctx;

  const { shellsMap, snapshotShells, getCapabilitiesPayload, syncRuntimeFiles } = shellRegistry;
  const disposers = [];

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/shell/register`,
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
        const hostId = typeof body.hostId === "string" ? body.hostId.trim() : "";
        if (!hostId) {
          sendJson(res, 400, { ok: false, error: "hostId is required" });
          return;
        }
        const hostName = typeof body.hostName === "string" && body.hostName.trim() ? body.hostName.trim() : hostId;
        const pid = typeof body.pid === "number" && Number.isInteger(body.pid) && body.pid > 0 ? body.pid : null;
        const capabilities = normalizeCapabilities(body.capabilities);
        const callbackUrl = normalizeLoopbackUrl(body.callbackUrl);
        const provides = normalizeProvides(body.provides, { capabilities, callbackUrl });
        const callable = isShellCallable({ connected: true, callbackUrl, provides });
        const now = new Date().toISOString();
        const prev = shellsMap.get(hostId);
        if (body.ifFree === true && prev && prev.pid !== pid && (!prev.pid || isPidAlive(prev.pid))) {
          sendJson(res, 200, { ok: true, registered: false, hostId, reason: "already_registered" });
          return;
        }
        const shell = {
          hostId,
          hostName,
          connected: true,
          pid,
          capabilities,
          provides,
          callable,
          callbackUrl,
          registeredAt: prev?.registeredAt || now,
          updatedAt: now,
        };
        shellsMap.set(hostId, shell);
        syncRuntimeFiles();
        const snap = snapshotShells();
        emitDaemonEvent("shell.updated", {
          action: "register",
          shell,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
          at: now,
        });
        const origin = getOrigin();
        const apiBase = getApiBase();
        const uiUrl = getUiUrl();
        const hasNativePane = capabilities.includes("ui.embedPane") || capabilities.includes("ui.sidePane");
        const discovery = {
          origin,
          apiBase,
          uiUrl,
          workspaceUrlTemplate: `${origin}/?workspaceDir={workspaceDir}`,
          endpoints: {
            state: `${apiBase}/state?workspaceDir={workspaceDir}`,
            tool: `${apiBase}/tool`,
            workspaces: `${apiBase}/workspaces`,
            mcpHttp: `${origin}/api/exoskeleton/mcp`,
            organCall: `${origin}/api/exoskeleton/organ/call`,
            sessions: `${origin}/api/exoskeleton/sessions`,
            sessionsSend: `${origin}/api/exoskeleton/sessions/send`,
            policies: `${origin}/api/exoskeleton/policies`,
            reviewCompare: `${origin}/api/exoskeleton/review/compare`,
            reviewDispatch: `${origin}/api/exoskeleton/review/dispatch`,
            agentManifest: `${origin}/api/exoskeleton/agent/manifest`,
            artifactGuard: `${origin}/api/exoskeleton/artifact/check`,
            projectResume: `${origin}/api/exoskeleton/project/resume`,
            workspacesOverview: `${origin}/api/exoskeleton/workspaces/overview`,
            handoffPack: `${origin}/api/exoskeleton/handoff/pack`,
            handoffEmitReady: `${origin}/api/exoskeleton/handoff/emit-ready`,
            frpConfig: `${origin}/api/exoskeleton/remote/frp/config`,
            mobileRelayStatus: `${origin}/api/exoskeleton/mobile/relay/status`,
            e2eeStreamStatus: `${origin}/api/exoskeleton/e2ee/stream/status`,
            e2eeStreamWs: `${origin.replace(/^http/i, "ws")}${E2EE_STREAM_PATH}`,
            extensions: `${origin}/api/exoskeleton/extensions`,
            adapterSpec: `${apiBase}/adapter-spec`,
            capabilitiesDirectory: `${apiBase}/capabilities/directory`,
          },
          coreTools: ["wb_plan", "wb_ticket", "wb_sync", "wb_surface"],
          hotOrgans: [...getHotOrgans().keys()],
          hints: {
            blueprint: "读写蓝图与沙盒预览请传显式 workspaceDir 调用 POST /api/workbench-v2/tool (wb_plan) 或 exo_organ(op='call', organId='wb_plan')。",
            uiFallback: hasNativePane
              ? "宿主已申报原生侧栏能力，可直接内嵌 uiUrl。"
              : "当前宿主未申报原生侧栏能力，可在浏览器直接打开带 ?workspaceDir=... 的 uiUrl 查看蓝图树、沙盒预览与工单。",
            kit: "shells/BLUEPRINT_KIT.md",
          },
        };
        sendJson(res, 200, {
          ok: true,
          shell,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
          discovery,
        });
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/shell/unregister`,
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
        const hostId = typeof body.hostId === "string" ? body.hostId.trim() : "";
        if (!hostId) {
          sendJson(res, 400, { ok: false, error: "hostId is required" });
          return;
        }
        if (body.pid !== undefined && shellsMap.get(hostId)?.pid !== body.pid) {
          sendJson(res, 200, { ok: true, removed: false, hostId });
          return;
        }
        const removed = shellsMap.delete(hostId);
        syncRuntimeFiles();
        const snap = snapshotShells();
        const now = new Date().toISOString();
        emitDaemonEvent("shell.updated", {
          action: "unregister",
          hostId,
          removed,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
          at: now,
        });
        sendJson(res, 200, {
          ok: true,
          hostId,
          removed,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
        });
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/capabilities`,
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, getCapabilitiesPayload());
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/adapter-spec`,
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, buildAdapterSpec({ version, origin: getOrigin(), apiBase: getApiBase(), uiUrl: getUiUrl() }));
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/previews/recent`,
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        const parsed = new URL(req.url || `${API_PREFIX}/previews/recent`, "http://127.0.0.1");
        const rawLimit = parsed.searchParams.get("limit");
        const limit = rawLimit !== null && rawLimit.trim() !== "" ? Number(rawLimit) : 15;
        const pool = getPool();
        const activeWorkspaceDir = buildWorkspacesPayload().activeWorkspaceDir || "";
        const items = collectRecentPreviews({
          pool,
          exoHome,
          activeWorkspaceDir,
          limit,
        });
        if (method === "HEAD") {
          res.statusCode = 200;
          res.setHeader("content-type", "application/json; charset=utf-8");
          res.setHeader("cache-control", "no-store");
          res.end();
          return;
        }
        sendJson(res, 200, {
          ok: true,
          count: items.length,
          activeWorkspaceDir,
          items,
        });
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/workspaces`,
      auth: "anonymous",
      handler: (req, res) => {
        const gate = checkLocalDaemonAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, buildWorkspacesPayload());
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: `${API_PREFIX}/workspaces/active`,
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
        if (!rawWs) {
          sendJson(res, 400, { ok: false, error: "workspaceDir is required" });
          return;
        }
        let targetWs;
        try {
          targetWs = validateExplicitWorkspacePath(rawWs);
        } catch (err) {
          sendJson(res, err?.status || 400, {
            ok: false,
            reason: err?.reason || "invalid_workspace",
            error: err instanceof Error ? err.message : String(err),
          });
          return;
        }
        const pool = getPool();
        pool.setActiveWorkspaceDir(targetWs);
        const entry = pool.ensureWorkspace(targetWs);
        if (entry?.startPromise) await entry.startPromise;
        syncRuntimeFiles();
        sendJson(res, 200, buildWorkspacesPayload());
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/workspaces/alias",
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
        const saved = saveProjectAlias(exoHome, body.workspaceDir, body.alias ?? "");
        if (!saved.ok) { sendJson(res, saved.status || 400, saved); return; }
        const payload = buildWorkspacesPayload();
        emitDaemonEvent("workspaces.updated", {
          action: "alias",
          workspaceDir: saved.workspaceDir,
          alias: saved.alias,
          at: new Date().toISOString(),
        });
        sendJson(res, 200, { ...saved, ...payload });
      },
    }),
  );

  disposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/cockpit/dispatch",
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
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) {
          sendJson(res, 400, { ok: false, error: "请输入需要发送的内容" });
          return;
        }
        const memoryRefs = getMobileHost()?.matchMemoryRefs?.(text) || [];
        const candidates = snapshotShells().connectedShells.filter(
          (s) => s.connected !== false && Boolean(resolveLoopbackCommandUrl(s.callbackUrl)),
        );
        const preferred = candidates.find((s) => s.hostId === "dsh") || candidates[0] || null;
        if (!preferred) {
          sendJson(res, 200, {
            ok: false,
            forwarded: false,
            reason: "no_host",
            mode: "monitor_only",
            memoryRefs,
            message: "当前为外骨骼监控与记忆台，请在反重力或 DSH 中与 AI 对话；这里实时呈现运行状态、记忆审批、手机连接与一键撤销。",
          });
          return;
        }
        const targetUrl = resolveLoopbackCommandUrl(preferred.callbackUrl);
        try {
          const forwarded = await postLocalCommand(
            targetUrl,
            {
              channel: "cockpit",
              senderId: "cockpit-ui",
              text,
              waitMs: 15000,
            },
            remoteTokenReader.getToken(),
            20000,
          );
          const payload = forwarded.data && typeof forwarded.data === "object" ? forwarded.data : {};
          const reply =
            typeof payload.reply === "string" && payload.reply.trim()
              ? payload.reply.trim()
              : typeof payload.message === "string" && payload.message.trim()
                ? payload.message.trim()
                : "";
          const ok = forwarded.status >= 200 && forwarded.status < 300 && payload.ok !== false;
          sendJson(res, 200, {
            ok,
            forwarded: true,
            hostId: preferred.hostId,
            hostName: preferred.hostName,
            memoryRefs,
            reply: reply || (ok ? `已转发给 ${preferred.hostName} 处理。` : String(payload.error || `宿主返回 HTTP ${forwarded.status}`)),
            data: payload,
            ...(ok ? {} : { error: String(payload.error || reply || `HTTP ${forwarded.status}`) }),
          });
        } catch (err) {
          sendJson(res, 200, {
            ok: false,
            forwarded: false,
            reason: "host_unreachable",
            hostId: preferred.hostId,
            hostName: preferred.hostName,
            memoryRefs,
            error: `未能连上 ${preferred.hostName}：${err instanceof Error ? err.message : String(err)}`,
          });
        }
      },
    }),
  );

  return {
    dispose() {
      for (const fn of disposers.splice(0)) {
        try { fn(); } catch { /* ignore */ }
      }
    },
  };
}
