/**
 * DSH L1 thin-shell bridge for the standalone Exoskeleton Core Daemon.
 *
 * Pure Node ESM (zero external dependencies). By default it operates in
 * non-intrusive discovery mode: it probes `~/.exoskeleton/runtime.json` (or an
 * explicit isolated runtime file) + `GET /health`, registers DSH's 6 native
 * privileges when a daemon is already running, and silently degrades with zero
 * blocking or side effects when no daemon is present.
 *
 * Set `autoStartDaemon: true` or `EXOSKELETON_DAEMON=1` to lazily spawn the
 * single-instance daemon via `daemon/ensure-daemon.mjs`.
 */
import { readFileSync } from "node:fs";
import http from "node:http";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ensureExoskeletonDaemon,
  probeDaemonHealth,
  readRuntimeInfo,
} from "../../daemon/ensure-daemon.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, "..", "..");

const DEFAULT_HEALTH_TIMEOUT_MS = 1200;
const DEFAULT_REQUEST_TIMEOUT_MS = 1200;
const DEFAULT_RECONNECT_INTERVAL_MS = 8000;
const MAX_RESPONSE_BYTES = 256 * 1024;

export const DSH_HOST_ID = "dsh";
export const DSH_HOST_NAME = "DeepSeek Harness";

/**
 * Six native DSH L1 capabilities reported to the standalone Exoskeleton Core Daemon:
 * - ui.embedPane:       DSH native right sidebar tab (`sidebarRight` / `sidebarRightTabs`)
 * - ui.inputDock:       zero-pixel-when-idle composer dock handle (`conversation.input.dock`)
 * - hook.observeTurn:   Cordis turn/stream/job/tool hooks (`tools/*`, `agent/assistant-stream`, `jobs.events`)
 * - session.wake:       native session controller spawn/steer/wake (`sessionController`)
 * - guard.confineTools: physical tool confinement per role (`agent/created` + `tools.restrict`)
 * - guard.cuaGuard:     desktop CUA yield & conflict guard (`cua/operation-submit` + `cua-activity`)
 */
export const DSH_SHELL_CAPABILITIES = Object.freeze([
  "ui.embedPane",
  "ui.inputDock",
  "hook.observeTurn",
  "session.wake",
  "guard.confineTools",
  "guard.cuaGuard",
]);

function readDefaultPackageVersion() {
  try {
    const raw = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));
    return typeof raw?.version === "string" && raw.version.trim() ? raw.version.trim() : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function normalizeCapabilities(raw) {
  const list = Array.isArray(raw) ? raw : DSH_SHELL_CAPABILITIES;
  const out = new Set();
  for (const item of list) {
    if (typeof item === "string" && item.trim()) out.add(item.trim());
  }
  return [...out];
}

function normalizeProvidesInput(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    if (!id) continue;
    out.push({
      id,
      ...(typeof item.label === "string" && item.label.trim() ? { label: item.label.trim() } : {}),
      ...(typeof item.description === "string" && item.description.trim() ? { description: item.description.trim() } : {}),
      ...(typeof item.mode === "string" && item.mode.trim() ? { mode: item.mode.trim() } : {}),
      ...(typeof item.endpoint === "string" && item.endpoint.trim() ? { endpoint: item.endpoint.trim() } : {}),
    });
  }
  return out;
}

function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().toLowerCase().replace(/^\[|\]$/g, "");
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function postLocalJson(urlString, payload, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
  let targetUrl;
  try {
    targetUrl = new URL(urlString);
  } catch {
    return Promise.resolve({ ok: false, status: 0, error: "Invalid daemon endpoint URL" });
  }
  if (targetUrl.protocol !== "http:" || !isLoopbackHostname(targetUrl.hostname)) {
    return Promise.resolve({ ok: false, status: 0, error: "Refusing non-loopback daemon endpoint" });
  }

  const budget =
    typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.floor(timeoutMs)
      : DEFAULT_REQUEST_TIMEOUT_MS;

  const bodyBuf = Buffer.from(JSON.stringify(payload ?? {}), "utf8");

  return new Promise((resolveReq) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveReq(value);
    };

    const req = http.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname,
        port: targetUrl.port || 80,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json; charset=utf-8",
          "content-length": String(bodyBuf.byteLength),
          connection: "close",
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        let text = "";
        let bytes = 0;
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          bytes += Buffer.byteLength(chunk, "utf8");
          if (bytes > MAX_RESPONSE_BYTES) {
            req.destroy();
            finish({ ok: false, status, error: "Daemon response too large" });
            return;
          }
          text += chunk;
        });
        res.on("end", () => {
          let data = null;
          if (text.trim()) {
            try {
              data = JSON.parse(text);
            } catch {
              finish({ ok: false, status, error: "Invalid JSON response from daemon" });
              return;
            }
          }
          if (status >= 200 && status < 300 && data && data.ok === true) {
            finish({ ok: true, status, data });
            return;
          }
          finish({
            ok: false,
            status,
            data,
            error: (data && typeof data.error === "string" && data.error) || `HTTP ${status}`,
          });
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      finish({ ok: false, status: 0, error: `Request timed out after ${budget}ms` });
    }, budget);
    timer.unref?.();

    req.on("error", (err) => {
      finish({ ok: false, status: 0, error: err instanceof Error ? err.message : String(err) });
    });
    req.end(bodyBuf);
  });
}

function cleanString(value) {
  return typeof value === "string" && value.trim() ? value.trim() : "";
}

/**
 * Create a non-intrusive DSH L1 thin-shell coordinator bridge for the standalone
 * Exoskeleton Core Daemon.
 *
 * Every method is fault-tolerant and never rejects with an unhandled error:
 * if no daemon is running or a request fails, the bridge silently degrades and
 * never blocks DSH startup, turn execution, or shutdown.
 *
 * @param {{
 *   workspaceDir?: string;
 *   getWorkspaceDir?: () => string;
 *   version?: string;
 *   runtimeFilePath?: string;
 *   homeDir?: string;
 *   hostId?: string;
 *   hostName?: string;
 *   capabilities?: readonly string[];
 *   provides?: ReadonlyArray<{ id: string; label?: string; description?: string; mode?: "command" | "rpc"; endpoint?: string }>;
 *   getProvides?: () => ReadonlyArray<{ id: string; label?: string; description?: string; mode?: "command" | "rpc"; endpoint?: string }> | null | undefined;
 *   callbackUrl?: string;
 *   getCallbackUrl?: () => string | null | undefined;
 *   autoStartDaemon?: boolean;
 *   healthTimeoutMs?: number;
 *   requestTimeoutMs?: number;
 *   startTimeoutMs?: number;
 *   pid?: number;
 *   env?: NodeJS.ProcessEnv;
 * }} [options]
 */
export function createDshShellBridge(options = {}) {
  const env = options.env ?? process.env;
  const hostId = cleanString(options.hostId) || DSH_HOST_ID;
  const hostName = cleanString(options.hostName) || DSH_HOST_NAME;
  const version = cleanString(options.version) || readDefaultPackageVersion();
  const runtimeFilePath = cleanString(options.runtimeFilePath);
  const homeDir = cleanString(options.homeDir);
  const capabilities = normalizeCapabilities(options.capabilities);
  const pid =
    typeof options.pid === "number" && Number.isInteger(options.pid) && options.pid > 0
      ? options.pid
      : process.pid;
  const autoStartDaemon =
    typeof options.autoStartDaemon === "boolean"
      ? options.autoStartDaemon
      : env?.EXOSKELETON_DAEMON === "1";
  const healthTimeoutMs =
    typeof options.healthTimeoutMs === "number" && options.healthTimeoutMs > 0
      ? options.healthTimeoutMs
      : DEFAULT_HEALTH_TIMEOUT_MS;
  const requestTimeoutMs =
    typeof options.requestTimeoutMs === "number" && options.requestTimeoutMs > 0
      ? options.requestTimeoutMs
      : DEFAULT_REQUEST_TIMEOUT_MS;
  const startTimeoutMs =
    typeof options.startTimeoutMs === "number" && options.startTimeoutMs > 0
      ? options.startTimeoutMs
      : undefined;
  const isVitest = Boolean(env?.VITEST || process.env.VITEST);
  const enableReconnect =
    typeof options.enableReconnect === "boolean"
      ? options.enableReconnect
      : !isVitest;
  const reconnectIntervalMs =
    typeof options.reconnectIntervalMs === "number" && Number.isFinite(options.reconnectIntervalMs) && options.reconnectIntervalMs >= 50
      ? Math.floor(options.reconnectIntervalMs)
      : DEFAULT_RECONNECT_INTERVAL_MS;

  let workspaceDir = cleanString(options.workspaceDir) || "";
  let callbackUrl = cleanString(options.callbackUrl) || "";
  let explicitProvides = normalizeProvidesInput(options.provides);
  let connected = false;
  let disposed = false;
  let daemonInfo = null;
  let lastShell = null;
  let lastEffectiveCapabilities = [];
  let lastError = null;
  let inFlightRegister = null;
  let inFlightUnregister = null;
  let reconnectTimer = null;

  function stopReconnectTimer() {
    if (reconnectTimer) {
      clearInterval(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function ensureReconnectTimer() {
    if (!enableReconnect || disposed || reconnectTimer) return;
    reconnectTimer = setInterval(() => {
      if (disposed || inFlightRegister || inFlightUnregister) return;
      let info = null;
      try {
        info = readRuntimeInfo(discoveryOptions());
      } catch {
        info = null;
      }
      if (!info?.origin) return;
      const originChanged = Boolean(daemonInfo?.origin && daemonInfo.origin !== info.origin);
      const pidChanged = Boolean(
        daemonInfo?.pid && typeof info.pid === "number" && info.pid > 0 && daemonInfo.pid !== info.pid,
      );
      if (!connected || !daemonInfo?.origin || originChanged || pidChanged) {
        void register().catch(() => {});
      }
    }, reconnectIntervalMs);
    reconnectTimer.unref?.();
  }

  function resolveCurrentWorkspace() {
    if (typeof options.getWorkspaceDir === "function") {
      try {
        const dynamicWs = cleanString(options.getWorkspaceDir());
        if (dynamicWs) return resolve(dynamicWs);
      } catch { /* fallback */ }
    }
    return workspaceDir ? resolve(workspaceDir) : "";
  }

  function resolveCurrentCallbackUrl() {
    if (typeof options.getCallbackUrl === "function") {
      try {
        const dynamicCb = cleanString(options.getCallbackUrl());
        if (dynamicCb) return dynamicCb;
      } catch { /* fallback */ }
    }
    return callbackUrl;
  }

  function resolveCurrentProvides() {
    if (explicitProvides !== null) return explicitProvides.map((p) => ({ ...p }));
    if (typeof options.getProvides === "function") {
      try {
        const dynamicProvides = normalizeProvidesInput(options.getProvides());
        if (dynamicProvides !== null) return dynamicProvides;
      } catch { /* fallback */ }
    }
    return null;
  }

  function discoveryOptions() {
    const opts = {};
    if (runtimeFilePath) opts.runtimeFilePath = runtimeFilePath;
    if (homeDir) opts.homeDir = homeDir;
    return opts;
  }

  async function discoverDaemon() {
    const discOpts = discoveryOptions();
    if (autoStartDaemon) {
      try {
        const currentWs = resolveCurrentWorkspace();
        const ensured = await ensureExoskeletonDaemon({
          ...discOpts,
          ...(currentWs ? { workspaceDir: currentWs } : {}),
          healthTimeoutMs,
          ...(startTimeoutMs !== undefined ? { startTimeoutMs } : {}),
        });
        if (ensured && ensured.origin && ensured.apiBase) {
          return {
            ok: true,
            daemon: {
              origin: ensured.origin,
              apiBase: ensured.apiBase,
              uiUrl: ensured.uiUrl || `${ensured.origin}/`,
              pid: ensured.pid ?? null,
              version: ensured.version ?? "",
              reused: ensured.reused === true,
              runtimeFilePath: ensured.runtimeFilePath || runtimeFilePath || "",
            },
          };
        }
        return { ok: false, reason: "daemon-start-failed", error: "Daemon returned incomplete runtime info" };
      } catch (err) {
        return {
          ok: false,
          reason: "daemon-start-failed",
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // Non-intrusive default path: read-only discovery + quick /health probe.
    let info = null;
    try {
      info = readRuntimeInfo(discOpts);
    } catch {
      info = null;
    }
    if (!info?.origin) {
      return { ok: false, reason: "daemon-not-found" };
    }
    let health = null;
    try {
      health = await probeDaemonHealth(info.origin, healthTimeoutMs);
    } catch {
      health = null;
    }
    if (!health || health.ok !== true) {
      return { ok: false, reason: "daemon-unreachable" };
    }
    return {
      ok: true,
      daemon: {
        origin: info.origin,
        apiBase: info.apiBase || `${info.origin}/api/workbench-v2`,
        uiUrl: info.uiUrl || `${info.origin}/`,
        pid: typeof health.pid === "number" ? health.pid : (typeof info.pid === "number" ? info.pid : null),
        version: typeof health.version === "string" ? health.version : "",
        reused: true,
        runtimeFilePath: info.runtimeFilePath || runtimeFilePath || "",
      },
    };
  }

  function buildRegisterPayload() {
    const ws = resolveCurrentWorkspace();
    const cb = resolveCurrentCallbackUrl();
    const provides = resolveCurrentProvides();
    return {
      hostId,
      hostName,
      version,
      ...(ws ? { workspaceDir: ws } : {}),
      pid,
      capabilities: capabilities.slice(),
      ...(cb ? { callbackUrl: cb } : {}),
      ...(provides !== null ? { provides } : {}),
    };
  }

  async function postRegisterTo(targetDaemon) {
    const res = await postLocalJson(
      `${targetDaemon.apiBase}/shell/register`,
      buildRegisterPayload(),
      requestTimeoutMs,
    );
    if (!res.ok) {
      connected = false;
      lastError = res.error || "Failed to register DSH shell";
      return {
        ok: false,
        connected: false,
        degraded: true,
        reason: "register-failed",
        error: lastError,
      };
    }

    if (disposed) {
      // Disposed while the register request was in flight: clean up immediately.
      await postLocalJson(`${targetDaemon.apiBase}/shell/unregister`, { hostId }, requestTimeoutMs);
      connected = false;
      daemonInfo = null;
      return { ok: false, connected: false, degraded: true, reason: "disposed" };
    }

    connected = true;
    daemonInfo = targetDaemon;
    lastShell = res.data?.shell ?? null;
    lastEffectiveCapabilities = Array.isArray(res.data?.effectiveCapabilities)
      ? res.data.effectiveCapabilities.slice()
      : [];
    lastError = null;
    return {
      ok: true,
      connected: true,
      degraded: false,
      daemon: { ...targetDaemon },
      shell: lastShell,
      effectiveCapabilities: lastEffectiveCapabilities.slice(),
    };
  }

  async function register() {
    if (disposed) {
      return { ok: false, connected: false, degraded: true, reason: "disposed" };
    }
    ensureReconnectTimer();
    if (inFlightRegister) return inFlightRegister;

    inFlightRegister = (async () => {
      try {
        const discovered = await discoverDaemon();
        if (!discovered.ok || !discovered.daemon) {
          connected = false;
          daemonInfo = null;
          lastError = discovered.error || null;
          return {
            ok: false,
            connected: false,
            degraded: true,
            reason: discovered.reason || "daemon-not-found",
            ...(discovered.error ? { error: discovered.error } : {}),
          };
        }
        return await postRegisterTo(discovered.daemon);
      } catch (err) {
        connected = false;
        lastError = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          connected: false,
          degraded: true,
          reason: "unexpected-error",
          error: lastError,
        };
      } finally {
        inFlightRegister = null;
      }
    })();

    return inFlightRegister;
  }

  async function sync(patch = {}) {
    if (patch && typeof patch === "object") {
      if (typeof patch.workspaceDir === "string" && patch.workspaceDir.trim()) {
        workspaceDir = patch.workspaceDir.trim();
      }
      if (typeof patch.callbackUrl === "string") {
        callbackUrl = patch.callbackUrl.trim();
      }
      if (Array.isArray(patch.provides)) {
        explicitProvides = normalizeProvidesInput(patch.provides);
      }
    }
    if (disposed) {
      return { ok: false, connected: false, degraded: true, reason: "disposed" };
    }
    if (!connected || !daemonInfo?.apiBase) {
      return register();
    }
    const res = await postRegisterTo(daemonInfo);
    if (!res.ok && !disposed) {
      return register();
    }
    return res;
  }

  function updateWorkspace(nextWorkspaceDir) {
    const clean = cleanString(nextWorkspaceDir);
    if (!clean) {
      return Promise.resolve({ ok: false, connected, degraded: !connected, reason: "invalid-workspace" });
    }
    if (workspaceDir && resolve(workspaceDir) === resolve(clean)) {
      return Promise.resolve({ ok: connected, connected, degraded: !connected, unchanged: true });
    }
    return sync({ workspaceDir: clean });
  }

  async function unregister() {
    if (inFlightUnregister) return inFlightUnregister;
    const targetApiBase = daemonInfo?.apiBase || "";
    if (!connected && !targetApiBase) {
      return { ok: true, unregistered: false, skipped: true };
    }

    inFlightUnregister = (async () => {
      try {
        connected = false;
        daemonInfo = null;
        lastShell = null;
        lastEffectiveCapabilities = [];
        if (!targetApiBase) {
          return { ok: true, unregistered: false, skipped: true };
        }
        const res = await postLocalJson(
          `${targetApiBase}/shell/unregister`,
          { hostId },
          requestTimeoutMs,
        );
        if (!res.ok) {
          lastError = res.error || "Failed to unregister DSH shell";
          return { ok: false, unregistered: false, degraded: true, error: lastError };
        }
        lastError = null;
        return {
          ok: true,
          unregistered: Boolean(res.data?.removed),
          connectedShells: res.data?.connectedShells ?? [],
          effectiveCapabilities: res.data?.effectiveCapabilities ?? [],
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        return { ok: false, unregistered: false, degraded: true, error: lastError };
      } finally {
        inFlightUnregister = null;
      }
    })();

    return inFlightUnregister;
  }

  async function dispose() {
    disposed = true;
    stopReconnectTimer();
    // If registration is still running, let it finish (it checks `disposed` and cleans up)
    // and then ensure any established registration is unregistered cleanly.
    if (inFlightRegister) {
      try {
        await inFlightRegister;
      } catch { /* ignore */ }
    }
    return unregister();
  }

  function getState() {
    return {
      hostId,
      hostName,
      version,
      workspaceDir: resolveCurrentWorkspace(),
      callbackUrl: resolveCurrentCallbackUrl(),
      capabilities: capabilities.slice(),
      provides: resolveCurrentProvides() ?? [],
      autoStartDaemon,
      connected,
      disposed,
      daemon: daemonInfo ? { ...daemonInfo } : null,
      shell: lastShell ? { ...lastShell } : null,
      effectiveCapabilities: lastEffectiveCapabilities.slice(),
      lastError,
    };
  }

  return {
    hostId,
    hostName,
    capabilities: capabilities.slice(),
    start: register,
    connect: register,
    register,
    sync,
    updateWorkspace,
    unregister,
    stop: dispose,
    dispose,
    getState,
    status: getState,
  };
}
