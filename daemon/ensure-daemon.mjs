/**
 * Single-instance discovery & lazy launcher for the standalone Exoskeleton Core Daemon.
 *
 * Pure Node ESM with zero external dependencies — designed to be imported directly by
 * DSH shell, Antigravity shell, and any third-party Harness shell.
 */
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  closeSync,
  constants as fsConstants,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { querySingleInstanceGate } from "./single-instance-gate.mjs";
import { isPidAlive, sleep } from "../core/shared-runtime.mjs";
import { sameWorkspace } from "../core/shared-text-ws.mjs";

const DEFAULT_HEALTH_TIMEOUT_MS = 1500;
const DEFAULT_START_TIMEOUT_MS = 10000;
const DEFAULT_POLL_INTERVAL_MS = 120;
const DEFAULT_STALE_LOCK_MS = 12000;
const DEFAULT_SERVER_SCRIPT = fileURLToPath(new URL("./server.mjs", import.meta.url));

export function isSameFsPath(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a.trim() || !b.trim()) return false;
  return sameWorkspace(resolve(a.trim()), resolve(b.trim()));
}

export function resolveDefaultExoskeletonHome() {
  return resolve(join(homedir(), ".exoskeleton"));
}

export function resolveDefaultRuntimeFilePath() {
  return resolve(join(resolveDefaultExoskeletonHome(), "runtime.json"));
}

export function resolveExoskeletonHome(explicitHome, env = process.env) {
  if (typeof explicitHome === "string" && explicitHome.trim()) return resolve(explicitHome.trim());
  const fromEnv = env?.EXOSKELETON_HOME?.trim();
  if (fromEnv) return resolve(fromEnv);
  return resolveDefaultExoskeletonHome();
}

export function computeDaemonIsolation(options = {}, env = process.env) {
  const defaultHome = resolveDefaultExoskeletonHome();
  const defaultRuntime = resolveDefaultRuntimeFilePath();
  const explicitHome = typeof options?.homeDir === "string" && options.homeDir.trim() ? resolve(options.homeDir.trim()) : "";
  const explicitRuntime =
    typeof options?.runtimeFilePath === "string" && options.runtimeFilePath.trim()
      ? resolve(options.runtimeFilePath.trim())
      : "";
  const envHome = typeof env?.EXOSKELETON_HOME === "string" && env.EXOSKELETON_HOME.trim() ? resolve(env.EXOSKELETON_HOME.trim()) : "";
  const hasNonDefaultHome = Boolean(explicitHome && !isSameFsPath(explicitHome, defaultHome));
  const hasNonDefaultRuntime = Boolean(explicitRuntime && !isSameFsPath(explicitRuntime, defaultRuntime));
  const hasNonDefaultEnvHome = Boolean(envHome && !isSameFsPath(envHome, defaultHome));
  return {
    isIsolated: Boolean(options?.isolated === true || hasNonDefaultHome || hasNonDefaultRuntime || hasNonDefaultEnvHome),
    hasNonDefaultHome,
    hasNonDefaultRuntime,
    hasNonDefaultEnvHome,
  };
}

export function resolveRuntimeFilePath(options = {}) {
  if (typeof options === "string" && options.trim()) return resolve(options.trim());
  if (typeof options?.runtimeFilePath === "string" && options.runtimeFilePath.trim()) {
    return resolve(options.runtimeFilePath.trim());
  }
  return join(resolveExoskeletonHome(options?.homeDir), "runtime.json");
}

export function resolveLockFilePath(options = {}) {
  if (typeof options?.lockFilePath === "string" && options.lockFilePath.trim()) {
    return resolve(options.lockFilePath.trim());
  }
  return join(dirname(resolveRuntimeFilePath(options)), "daemon.lock");
}

/**
 * Read `~/.exoskeleton/runtime.json` (or an isolated runtime file path).
 * Returns `null` if missing, unreadable, or malformed.
 */
export function readRuntimeInfo(options = {}) {
  const filePath = resolveRuntimeFilePath(options);
  if (!existsSync(filePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rawOrigin = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    const rawApiBase = typeof raw.apiBase === "string" ? raw.apiBase.trim().replace(/\/+$/, "") : "";
    if (options?.requireOrigin && !rawOrigin) return null;
    let origin = rawOrigin;
    if (!origin && rawApiBase) {
      try { origin = new URL(rawApiBase).origin; } catch { origin = ""; }
    }
    if (!origin) return null;
    const apiBase = rawApiBase || `${origin}/api/workbench-v2`;
    const uiUrl = typeof raw.uiUrl === "string" && raw.uiUrl.trim() ? raw.uiUrl.trim() : `${origin}/`;
    return {
      ...raw,
      origin,
      apiBase,
      uiUrl,
      runtimeFilePath: filePath,
    };
  } catch {
    return null;
  }
}

/**
 * Probe `GET <origin>/health` within `timeoutMs` (default 350ms).
 * Returns parsed health JSON when status === 200 and `ok === true`, otherwise `null`.
 */
export function probeDaemonHealth(origin, timeoutMs = DEFAULT_HEALTH_TIMEOUT_MS, onError) {
  const cleanOrigin = typeof origin === "string" ? origin.trim().replace(/\/+$/, "") : "";
  if (!cleanOrigin) return Promise.resolve(null);
  let targetUrl;
  try {
    targetUrl = new URL(`${cleanOrigin}/health`);
  } catch {
    return Promise.resolve(null);
  }
  if (targetUrl.protocol !== "http:") return Promise.resolve(null);

  const budget =
    typeof timeoutMs === "number" && Number.isFinite(timeoutMs) && timeoutMs > 0
      ? Math.floor(timeoutMs)
      : DEFAULT_HEALTH_TIMEOUT_MS;

  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProbe(value);
    };

    const req = http.request(
      {
        protocol: targetUrl.protocol,
        hostname: targetUrl.hostname.replace(/^\[|\]$/g, ""),
        port: targetUrl.port || 80,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: "GET",
        headers: {
          accept: "application/json",
          connection: "close",
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          finish(null);
          return;
        }
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          body += chunk;
          if (body.length > 64 * 1024) {
            req.destroy();
            finish(null);
          }
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(body);
            if (parsed && typeof parsed === "object" && parsed.ok === true) {
              finish(parsed);
              return;
            }
          } catch { /* invalid JSON */ }
          finish(null);
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      finish(null);
    }, budget);
    timer.unref?.();

    req.on("error", (error) => {
      if (!settled) onError?.(error);
      finish(null);
    });
    req.end();
  });
}

function tryAcquireLock(lockFilePath, staleLockMs) {
  mkdirSync(dirname(lockFilePath), { recursive: true });
  const token = `${process.pid}-${Date.now()}-${randomBytes(4).toString("hex")}`;
  const openFlags = fsConstants.O_CREAT | fsConstants.O_EXCL | fsConstants.O_WRONLY;

  const attempt = () => {
    const fd = openSync(lockFilePath, openFlags, 0o600);
    try {
      writeFileSync(fd, JSON.stringify({ pid: process.pid, token, createdAt: Date.now() }) + "\n", "utf8");
    } finally {
      closeSync(fd);
    }
    return token;
  };

  try {
    return { acquired: true, token: attempt() };
  } catch (err) {
    if (!err || typeof err !== "object" || err.code !== "EEXIST") throw err;
  }

  // Lock exists: check whether it is stale (> staleLockMs or owned by a dead process).
  let isStale = false;
  try {
    const st = statSync(lockFilePath);
    const mtimeAge = Date.now() - st.mtimeMs;
    if (mtimeAge >= staleLockMs) {
      isStale = true;
    } else {
      try {
        const raw = JSON.parse(readFileSync(lockFilePath, "utf8"));
        const createdAt = typeof raw?.createdAt === "number" ? raw.createdAt : st.mtimeMs;
        const ownerPid = typeof raw?.pid === "number" ? raw.pid : null;
        if (Date.now() - createdAt >= staleLockMs) {
          isStale = true;
        } else if (ownerPid && ownerPid !== process.pid && !isPidAlive(ownerPid) && mtimeAge >= 250) {
          isStale = true;
        }
      } catch {
        if (mtimeAge >= staleLockMs) isStale = true;
      }
    }
  } catch (err) {
    if (err && typeof err === "object" && err.code === "ENOENT") {
      isStale = true;
    }
  }

  if (isStale) {
    try { rmSync(lockFilePath, { force: true }); } catch { /* another waiter may have removed it */ }
    try {
      return { acquired: true, token: attempt() };
    } catch (err) {
      if (err && typeof err === "object" && err.code === "EEXIST") {
        return { acquired: false, token: null };
      }
      throw err;
    }
  }

  return { acquired: false, token: null };
}

function releaseLock(lockFilePath, token) {
  if (!token || !existsSync(lockFilePath)) return;
  try {
    const raw = JSON.parse(readFileSync(lockFilePath, "utf8"));
    if (raw && raw.token && raw.token !== token) return;
  } catch { /* fall through to unlink */ }
  try {
    rmSync(lockFilePath, { force: true });
  } catch { /* ignore */ }
}

function buildServerSpawnArgs(options, runtimeFilePath) {
  const args = [];
  const isolation = computeDaemonIsolation(options, process.env);
  if (typeof options.host === "string" && options.host.trim()) {
    args.push("--host", options.host.trim());
  }
  if (typeof options.port === "number" && Number.isInteger(options.port) && options.port >= 0) {
    args.push("--port", String(options.port));
  }
  if (isolation.hasNonDefaultHome && typeof options.homeDir === "string" && options.homeDir.trim()) {
    args.push("--home-dir", resolve(options.homeDir.trim()));
  }
  if (typeof options.workspaceDir === "string" && options.workspaceDir.trim()) {
    args.push("--workspace-dir", resolve(options.workspaceDir.trim()));
  }
  if (isolation.hasNonDefaultRuntime) {
    args.push("--runtime-file", runtimeFilePath);
  }
  if (options.isolated === true) {
    args.push("--isolated");
  }

  if (options.legacyEndpointPath === null || options.legacyEndpointPath === false) {
    args.push("--no-legacy-endpoint");
  } else if (typeof options.legacyEndpointPath === "string" && options.legacyEndpointPath.trim()) {
    args.push("--legacy-endpoint", resolve(options.legacyEndpointPath.trim()));
  } else if (isolation.isIsolated) {
    args.push("--no-legacy-endpoint");
  }

  if (typeof options.distDir === "string" && options.distDir.trim()) {
    args.push("--dist-dir", resolve(options.distDir.trim()));
  }
  return args;
}

async function checkLiveDaemon(options, healthTimeoutMs) {
  const runtimeFilePath = resolveRuntimeFilePath(options);
  const exoHome = options.gateHome || dirname(runtimeFilePath);
  // 1. OS kernel pipe check first (zero DNS, zero stale file race)
  const gateInfo = await querySingleInstanceGate(exoHome, Math.min(600, Math.max(250, healthTimeoutMs)));
  if (gateInfo && gateInfo.ok === true && gateInfo.origin) {
    options.checkOrigin?.(gateInfo.origin);
    const health = await probeDaemonHealth(gateInfo.origin, healthTimeoutMs);
    if (health && health.ok === true) {
      return { ...gateInfo, ...health, runtimeFilePath };
    }
    if (gateInfo.pid && isPidAlive(gateInfo.pid)) {
      return { ...gateInfo, ok: true, runtimeFilePath };
    }
  }
  const info = readRuntimeInfo(options);
  if (!info?.origin) return null;
  options.checkOrigin?.(info.origin);
  const health = await probeDaemonHealth(info.origin, healthTimeoutMs);
  if (!health || health.ok !== true) return null;
  return {
    ...info,
    ...health,
    runtimeFilePath: info.runtimeFilePath,
  };
}

async function isActiveHolderPresent(options, healthTimeoutMs) {
  const runtimeFilePath = resolveRuntimeFilePath(options);
  const exoHome = options.gateHome || dirname(runtimeFilePath);
  const gateInfo = await querySingleInstanceGate(exoHome, 450);
  if (gateInfo) {
    if (gateInfo.ok === true && gateInfo.origin) return { alive: true, starting: false, info: { ...gateInfo, runtimeFilePath } };
    if (gateInfo.starting === true || (gateInfo.pid && isPidAlive(gateInfo.pid))) return { alive: true, starting: true, info: gateInfo };
  }
  const disk = readRuntimeInfo(options);
  if (disk?.pid && isPidAlive(disk.pid)) {
    options.checkOrigin?.(disk.origin);
    const slowHealth = await probeDaemonHealth(disk.origin, Math.max(healthTimeoutMs, 2000));
    if (slowHealth && slowHealth.ok === true) {
      return { alive: true, starting: false, info: { ...disk, ...slowHealth, runtimeFilePath: disk.runtimeFilePath } };
    }
    return { alive: true, starting: true, info: disk };
  }
  return { alive: false, starting: false, info: null };
}

function terminateOrphanSpawn(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return;
  try {
    if (isPidAlive(child.pid)) process.kill(child.pid, "SIGTERM");
  } catch { /* ignore */ }
}

/**
 * Ensure a single local Exoskeleton Core Daemon is running and healthy.
 *
 * 1. Fast path: reads `runtime.json` and probes `GET /health` within 350ms; returns `{ ...info, reused: true }`.
 * 2. Cold path: acquires an atomic lockfile (`O_CREAT | O_EXCL` with 5s stale recovery), spawns a detached
 *    background `daemon/server.mjs` (`windowsHide: true`, `stdio: "ignore"`, `.unref()`), and polls until ready.
 */
export async function ensureExoskeletonDaemon(options = {}) {
  const runtimeFilePath = resolveRuntimeFilePath(options);
  const discovery = { runtimeFilePath, gateHome: options.gateHome, checkOrigin: options.checkOrigin };
  const lockFilePath = resolveLockFilePath({ ...options, runtimeFilePath });
  const healthTimeoutMs =
    typeof options.healthTimeoutMs === "number" && options.healthTimeoutMs > 0
      ? options.healthTimeoutMs
      : DEFAULT_HEALTH_TIMEOUT_MS;
  const startTimeoutMs =
    typeof options.startTimeoutMs === "number" && options.startTimeoutMs > 0
      ? options.startTimeoutMs
      : DEFAULT_START_TIMEOUT_MS;
  const pollIntervalMs =
    typeof options.pollIntervalMs === "number" && options.pollIntervalMs > 0
      ? options.pollIntervalMs
      : DEFAULT_POLL_INTERVAL_MS;
  const staleLockMs =
    typeof options.staleLockMs === "number" && options.staleLockMs > 0
      ? options.staleLockMs
      : DEFAULT_STALE_LOCK_MS;
  const serverScript =
    typeof options.serverScript === "string" && options.serverScript.trim()
      ? resolve(options.serverScript.trim())
      : DEFAULT_SERVER_SCRIPT;

  // 1. Fast path: reuse an already-healthy daemon (via OS gate or runtime.json).
  const existing = await checkLiveDaemon(discovery, healthTimeoutMs);
  if (existing) {
    return { ...existing, reused: true };
  }

  // 2. Coordinate startup via OS gate + atomic lockfile to physically prevent duplicate spawns.
  const deadline = Date.now() + startTimeoutMs;

  while (Date.now() < deadline) {
    const holder = await isActiveHolderPresent(discovery, healthTimeoutMs);
    if (holder.alive) {
      if (!holder.starting && holder.info?.origin) {
        return { ...holder.info, reused: true };
      }
      await sleep(pollIntervalMs);
      continue;
    }

    const lock = tryAcquireLock(lockFilePath, staleLockMs);

    if (lock.acquired) {
      let spawnedChild = null;
      let succeeded = false;
      try {
        // Double-check after acquiring the lock in case another process just acquired the OS gate.
        const raced = await checkLiveDaemon(discovery, healthTimeoutMs);
        if (raced) {
          succeeded = true;
          return { ...raced, reused: true };
        }
        const holderAfterLock = await isActiveHolderPresent(discovery, healthTimeoutMs);
        if (holderAfterLock.alive) {
          if (!holderAfterLock.starting && holderAfterLock.info?.origin) {
            succeeded = true;
            return { ...holderAfterLock.info, reused: true };
          }
          await sleep(pollIntervalMs);
          continue;
        }

        const spawnArgs = [serverScript, ...buildServerSpawnArgs(options, runtimeFilePath)];
        spawnedChild = spawn(process.execPath, spawnArgs, {
          detached: true,
          stdio: "ignore",
          windowsHide: true,
          env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        });
        let spawnFailure;
        spawnedChild.once("error", (error) => { spawnFailure = error; });
        spawnedChild.unref();

        while (Date.now() < deadline) {
          await sleep(pollIntervalMs);
          if (spawnFailure) throw spawnFailure;
          if (spawnedChild.exitCode || spawnedChild.signalCode) {
            throw Object.assign(new Error("Daemon exited during startup"), {
              code: "DAEMON_EARLY_EXIT", exitCode: spawnedChild.exitCode, signal: spawnedChild.signalCode,
            });
          }
          const ready = await checkLiveDaemon(discovery, healthTimeoutMs);
          if (ready) {
            succeeded = true;
            return { ...ready, reused: ready.pid !== spawnedChild.pid };
          }
        }
        throw new Error(`Timed out after ${startTimeoutMs}ms waiting for Exoskeleton daemon to become healthy`);
      } finally {
        if (!succeeded && spawnedChild) {
          terminateOrphanSpawn(spawnedChild);
        }
        releaseLock(lockFilePath, lock.token);
      }
    }

    // Another shell holds the lock: wait for the daemon it is starting to pass health check.
    while (Date.now() < deadline) {
      await sleep(pollIntervalMs);
      const ready = await checkLiveDaemon(discovery, healthTimeoutMs);
      if (ready) {
        return { ...ready, reused: true };
      }
      // If the holder released the lock without leaving a live daemon, loop back and try acquiring.
      if (!existsSync(lockFilePath)) break;
      try {
        const st = statSync(lockFilePath);
        if (Date.now() - st.mtimeMs >= staleLockMs) break;
      } catch {
        break;
      }
    }
  }

  throw new Error(`Timed out after ${startTimeoutMs}ms ensuring Exoskeleton daemon (${runtimeFilePath})`);
}

// Importing the launcher from a host must never start a server.
if (import.meta.main ?? isSameFsPath(process.argv[1], fileURLToPath(import.meta.url))) {
  import("./ensure-command.mjs")
    .then(({ runEnsureCommand }) => runEnsureCommand({ ensureExoskeletonDaemon, probeDaemonHealth, readRuntimeInfo, resolveRuntimeFilePath }))
    .catch(() => {
      console.error(JSON.stringify({ ok: false, reason: "launcher_unavailable", message: "恢复入口不可用。请核对本机源码版本。" }));
      process.exitCode = 1;
    });
}
