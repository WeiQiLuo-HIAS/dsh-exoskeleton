/**
 * Single-instance Exoskeleton Core lifecycle manager (`apps/desktop/src/core-manager.mjs`).
 *
 * Responsibilities:
 *  - Respects isolated test mode via `EXOSKELETON_HOME` / `EXOSKELETON_RUNTIME_FILE`
 *  - Probes existing `runtime.json` -> `GET <origin>/health` and reuses any healthy core >= current version
 *  - Silently spawns the single bundled Node 24 + `daemon/server.mjs` instance when no compatible core is alive
 *  - Provides `getCoreOrigin()`, `fetchCoreJson()`, and safe `stopManagedCore()` (never kills reused external cores)
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { compareSemver, parseSemver } from "./updater.mjs";

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(SRC_DIR, "..");
const REPO_ROOT = resolve(DESKTOP_ROOT, "..", "..");

function isSamePath(a, b) {
  if (!a || !b) return false;
  const na = resolve(a).replace(/[\\/]+$/, "");
  const nb = resolve(b).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

export function resolveDesktopIsolation(options = {}, env = process.env) {
  const defaultExoHome = resolve(join(homedir(), ".exoskeleton"));
  const defaultRuntimeFile = resolve(join(defaultExoHome, "runtime.json"));

  const explicitHome = typeof options.homeDir === "string" && options.homeDir.trim()
    ? resolve(options.homeDir.trim())
    : "";
  const explicitRuntime = typeof options.runtimeFilePath === "string" && options.runtimeFilePath.trim()
    ? resolve(options.runtimeFilePath.trim())
    : "";
  const envHome = typeof env?.EXOSKELETON_HOME === "string" && env.EXOSKELETON_HOME.trim()
    ? resolve(env.EXOSKELETON_HOME.trim())
    : "";
  const envRuntime = typeof env?.EXOSKELETON_RUNTIME_FILE === "string" && env.EXOSKELETON_RUNTIME_FILE.trim()
    ? resolve(env.EXOSKELETON_RUNTIME_FILE.trim())
    : "";

  const isIsolated = Boolean(
    options.isolated === true
      || (explicitHome && !isSamePath(explicitHome, defaultExoHome))
      || (explicitRuntime && !isSamePath(explicitRuntime, defaultRuntimeFile))
      || (envHome && !isSamePath(envHome, defaultExoHome))
      || (envRuntime && !isSamePath(envRuntime, defaultRuntimeFile)),
  );

  const chosenRuntime = explicitRuntime || envRuntime;
  const chosenHome = explicitHome || envHome || (chosenRuntime ? dirname(chosenRuntime) : defaultExoHome);
  const exoHome = isIsolated ? chosenHome : defaultExoHome;
  const runtimeFilePath = isIsolated ? (chosenRuntime || join(exoHome, "runtime.json")) : defaultRuntimeFile;

  return { isIsolated, exoHome, runtimeFilePath };
}

function normalizeLoopbackOrigin(raw) {
  const s = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
  if (!s) return "";
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return "";
    return `${u.protocol}//${u.host}`;
  } catch {
    return "";
  }
}

export function requestLocalJson(origin, path, { method = "GET", body, headers = {}, timeoutMs = 4000 } = {}) {
  return new Promise((resolveReq, rejectReq) => {
    const base = normalizeLoopbackOrigin(origin);
    if (!base) {
      rejectReq(new Error("本地核心地址无效"));
      return;
    }
    const cleanPath = String(path || "/").startsWith("/") ? String(path || "/") : `/${path}`;
    const u = new URL(cleanPath, base);
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const reqHeaders = {
      accept: "application/json",
      ...headers,
      ...(payload
        ? {
            "content-type": "application/json; charset=utf-8",
            "content-length": String(payload.byteLength),
          }
        : {}),
    };

    let settled = false;
    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectReq(err);
      else resolveReq(val);
    };

    const req = http.request(
      {
        hostname: u.hostname,
        port: Number(u.port) || 80,
        path: `${u.pathname}${u.search}`,
        method: String(method || "GET").toUpperCase(),
        headers: reqHeaders,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 8 * 1024 * 1024) {
            req.destroy();
            finish(new Error("核心返回内容过大"));
          }
        });
        res.on("end", () => {
          let data = {};
          try {
            data = raw.trim() ? JSON.parse(raw) : {};
          } catch {
            data = { rawText: raw };
          }
          finish(null, {
            ok: (res.statusCode || 0) >= 200 && (res.statusCode || 0) < 300,
            status: res.statusCode || 0,
            data,
          });
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      finish(new Error(`请求核心超时（${timeoutMs}ms）`));
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => finish(err));
    if (payload) req.write(payload);
    req.end();
  });
}

function readRuntimeFile(runtimeFilePath) {
  if (!existsSync(runtimeFilePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(runtimeFilePath, "utf8").replace(/^\uFEFF/, ""));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * Read and normalize `~/.exoskeleton/runtime.json` so live-core discovery works even when
 * only `apiBase` or `uiUrl` is populated.
 */
export function readLiveRuntimeInfo(runtimeFilePath) {
  const raw = readRuntimeFile(runtimeFilePath);
  if (!raw) return null;
  let origin = normalizeLoopbackOrigin(raw.origin);
  if (!origin && typeof raw.apiBase === "string" && raw.apiBase.trim()) {
    try { origin = normalizeLoopbackOrigin(new URL(raw.apiBase.trim()).origin); } catch { origin = ""; }
  }
  if (!origin && typeof raw.uiUrl === "string" && raw.uiUrl.trim()) {
    try { origin = normalizeLoopbackOrigin(new URL(raw.uiUrl.trim()).origin); } catch { origin = ""; }
  }
  const pid = Number(raw.pid) || 0;
  if (!origin && !pid) return null;
  return {
    ...raw,
    origin,
    pid,
    uiBuildId: typeof raw.uiBuildId === "string" ? raw.uiBuildId.trim() : "",
    uiUrl: typeof raw.uiUrl === "string" && raw.uiUrl.trim() ? raw.uiUrl.trim() : (origin ? `${origin}/` : ""),
    runtimeFilePath,
  };
}

function isExistingRegularFile(filePath) {
  if (typeof filePath !== "string" || !filePath.trim()) return false;
  try {
    return existsSync(filePath) && statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Read and validate persistent developer source binding (`<exoHome>/dev-core.json`).
 * Ordinary packaged users have no such file and always stay on bundled `resources/core`.
 */
export function readDevCoreConfig(exoHome = "") {
  const homeToCheck = typeof exoHome === "string" && exoHome.trim()
    ? resolve(exoHome.trim())
    : resolve(join(homedir(), ".exoskeleton"));
  const configPath = join(homeToCheck, "dev-core.json");
  if (!isExistingRegularFile(configPath)) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(configPath, "utf8").replace(/^\uFEFF/, ""));
  } catch {
    return { enabled: false, valid: false, reason: "invalid_json", configPath };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { enabled: false, valid: false, reason: "invalid_format", configPath };
  }
  if (parsed.enabled === false) {
    return { enabled: false, valid: false, reason: "disabled", configPath };
  }
  const rawDir = [parsed.coreDir, parsed.dir, parsed.repoRoot, parsed.path]
    .find((v) => typeof v === "string" && v.trim());
  if (!rawDir) {
    return { enabled: true, valid: false, reason: "missing_core_dir", configPath };
  }
  const coreDir = resolve(rawDir.trim());
  if (/\.asar(?:[\\/]|$)/i.test(coreDir)) {
    return { enabled: true, valid: false, reason: "invalid_asar_target", coreDir, configPath };
  }
  const daemonScript = join(coreDir, "daemon", "server.mjs");
  if (!isExistingRegularFile(daemonScript)) {
    return { enabled: true, valid: false, reason: "missing_daemon_entry", coreDir, daemonScript, configPath };
  }
  return {
    enabled: true,
    valid: true,
    coreDir,
    daemonScript,
    configPath,
  };
}

function resolveDevCoreOverride(env = process.env, exoHome = "") {
  // Priority 1: explicit environment variable `EXO_DESKTOP_DEV_CORE_DIR`
  const raw = typeof env?.EXO_DESKTOP_DEV_CORE_DIR === "string" ? env.EXO_DESKTOP_DEV_CORE_DIR.trim() : "";
  if (raw) {
    const resolved = resolve(raw);
    const candidates = resolved.toLowerCase().endsWith(".mjs")
      ? [resolved]
      : [join(resolved, "daemon", "server.mjs"), join(resolved, "server.mjs")];
    for (const script of candidates) {
      if (isExistingRegularFile(script)) {
        return { daemonScript: script, via: "env", coreDir: dirname(dirname(script)) };
      }
    }
  }

  // Priority 2: persistent local developer config `<exoHome>/dev-core.json`
  const cfg = readDevCoreConfig(exoHome);
  if (cfg?.enabled === true && cfg.valid === true && cfg.daemonScript) {
    return {
      daemonScript: cfg.daemonScript,
      via: "dev-core.json",
      coreDir: cfg.coreDir,
      configPath: cfg.configPath,
    };
  }
  return null;
}

function findLiveRepoDaemonScript(options = {}, env = process.env, exoHome = "") {
  if (options.preferBundledCore === true) return "";
  const candidates = [];
  const pushScript = (p) => {
    if (typeof p === "string" && p.trim()) candidates.push(resolve(p.trim()));
  };
  const pushRepoRoot = (rootDir) => {
    if (typeof rootDir === "string" && rootDir.trim()) {
      candidates.push(join(resolve(rootDir.trim()), "daemon", "server.mjs"));
    }
  };

  pushScript(env?.EXOSKELETON_DAEMON_SCRIPT);
  pushRepoRoot(env?.EXOSKELETON_REPO_ROOT);

  const homeToCheck = typeof exoHome === "string" && exoHome.trim()
    ? resolve(exoHome.trim())
    : resolve(join(homedir(), ".exoskeleton"));
  const pointerFile = join(homeToCheck, "repo-root.txt");
  if (existsSync(pointerFile)) {
    try {
      pushRepoRoot(readFileSync(pointerFile, "utf8").trim());
    } catch {
      // ignore invalid pointer file
    }
  }

  for (const script of candidates) {
    if (script && existsSync(script)) return script;
  }
  return "";
}

function findSystemNodeBinary() {
  const candidates = [];
  if (process.env.EXO_NODE_BIN?.trim()) candidates.push(process.env.EXO_NODE_BIN.trim());
  if (process.platform === "win32") {
    candidates.push("C:\\Program Files\\nodejs\\node.exe");
    candidates.push("C:\\Program Files (x86)\\nodejs\\node.exe");
    try {
      const out = execFileSync("where.exe", ["node"], { encoding: "utf8", timeout: 1500, windowsHide: true });
      for (const line of out.split(/\r?\n/)) {
        const clean = line.trim();
        if (clean) candidates.push(clean);
      }
    } catch {
      // ignore
    }
  } else {
    try {
      const out = execFileSync("which", ["node"], { encoding: "utf8", timeout: 1500 });
      const clean = out.trim();
      if (clean) candidates.push(clean);
    } catch {
      // ignore
    }
  }
  for (const cand of candidates) {
    if (cand && existsSync(cand)) return cand;
  }
  return "";
}

export function resolveCorePaths(options = {}) {
  const env = options.env || process.env;
  const isPackaged = Boolean(options.isPackaged);
  const isIsolated = Boolean(options.isolated);
  const resourcesPath = typeof options.resourcesPath === "string" && options.resourcesPath.trim()
    ? resolve(options.resourcesPath.trim())
    : "";
  const desktopRoot = resolve(options.desktopRoot || DESKTOP_ROOT);
  const repoRoot = resolve(options.repoRoot || REPO_ROOT);
  const exoHome = typeof options.exoHome === "string" && options.exoHome.trim()
    ? resolve(options.exoHome.trim())
    : (typeof options.homeDir === "string" && options.homeDir.trim() ? resolve(options.homeDir.trim()) : "");
  const nodeName = process.platform === "win32" ? "node.exe" : "node";

  let daemonScript = "";
  let coreSource = "bundled-staged";
  let devOverrideVia = "";
  const allowDevOverride = !isIsolated && options.preferBundledCore !== true;
  if (typeof options.daemonScript === "string" && options.daemonScript.trim()) {
    daemonScript = resolve(options.daemonScript.trim());
    coreSource = daemonScript.includes(".staged") ? "bundled-staged" : "explicit";
  } else if (isPackaged) {
    // Packaged builds MUST run their bundled `resources/core` by default so external dev checkouts
    // never hijack production installs; only an explicit developer switch (`EXO_DESKTOP_DEV_CORE_DIR`
    // env var or a verified local `~/.exoskeleton/dev-core.json`) overrides to a source checkout.
    const devOverride = allowDevOverride ? resolveDevCoreOverride(env, exoHome) : null;
    if (devOverride?.daemonScript) {
      daemonScript = devOverride.daemonScript;
      coreSource = "dev-override";
      devOverrideVia = devOverride.via;
    } else if (resourcesPath) {
      daemonScript = join(resourcesPath, "core", "daemon", "server.mjs");
      coreSource = "bundled-packaged";
    } else {
      daemonScript = join(desktopRoot, ".staged", "core", "daemon", "server.mjs");
      coreSource = "bundled-staged";
    }
  } else {
    const devOverride = allowDevOverride ? resolveDevCoreOverride(env, exoHome) : null;
    const liveRepoScript = !devOverride && !isIsolated ? findLiveRepoDaemonScript(options, env, exoHome) : "";
    if (devOverride?.daemonScript) {
      daemonScript = devOverride.daemonScript;
      coreSource = "dev-override";
      devOverrideVia = devOverride.via;
    } else if (liveRepoScript) {
      daemonScript = liveRepoScript;
      coreSource = "live-repo";
    } else {
      const devServer = join(repoRoot, "daemon", "server.mjs");
      const stagedServer = join(desktopRoot, ".staged", "core", "daemon", "server.mjs");
      if (existsSync(devServer)) {
        daemonScript = devServer;
        coreSource = "live-repo";
      } else {
        daemonScript = stagedServer;
        coreSource = "bundled-staged";
      }
    }
  }

  let nodeBinary = "";
  let useElectronAsNode = false;
  if (typeof options.nodeBinary === "string" && options.nodeBinary.trim()) {
    nodeBinary = resolve(options.nodeBinary.trim());
  } else if (isPackaged && resourcesPath) {
    const bundled = join(resourcesPath, "runtime", nodeName);
    if (existsSync(bundled)) nodeBinary = bundled;
  } else {
    const staged = join(desktopRoot, ".staged", "runtime", nodeName);
    if (existsSync(staged)) {
      nodeBinary = staged;
    } else if (!process.versions.electron) {
      nodeBinary = process.execPath;
    } else {
      nodeBinary = findSystemNodeBinary();
    }
  }

  if (!nodeBinary) {
    nodeBinary = process.execPath;
    if (process.versions.electron) useElectronAsNode = true;
  }

  return {
    nodeBinary,
    daemonScript,
    useElectronAsNode,
    coreSource,
    ...(devOverrideVia ? { devOverrideVia } : {}),
  };
}

/**
 * Real version & protocol compatibility gate (never silently returns true on missing/0.0.0/incompatible versions).
 * Rules:
 *  - Missing, unparseable, or `0.0.0` core version -> incompatible
 *  - If both sides declare a non-empty `protocolVersion`, they must match
 *  - Major version must match (breaking boundary)
 *  - Core semver must be >= required minVersion (same-major minor/patch compatibility)
 */
export function evaluateCoreVersionCompatibility(coreVersion, minVersion, opts = {}) {
  const coreParsed = parseSemver(coreVersion);
  if (!coreParsed || (coreParsed.major === 0 && coreParsed.minor === 0 && coreParsed.patch === 0)) {
    return { compatible: false, reason: "invalid_or_missing_version" };
  }
  const coreProto = opts.coreProtocolVersion != null ? String(opts.coreProtocolVersion).trim() : "";
  const expectedProto = opts.expectedProtocolVersion != null ? String(opts.expectedProtocolVersion).trim() : "";
  if (expectedProto && coreProto !== expectedProto) {
    return { compatible: false, reason: "protocol_mismatch" };
  }
  const minParsed = parseSemver(minVersion);
  if (!minParsed) {
    return { compatible: true, reason: "compatible" };
  }
  if (coreParsed.major !== minParsed.major) {
    return { compatible: false, reason: "major_mismatch" };
  }
  if (compareSemver(coreVersion, minVersion) < 0) {
    return { compatible: false, reason: "version_too_old" };
  }
  return { compatible: true, reason: "compatible" };
}

function isRetryableCoreError(err, method = "GET") {
  const code = String(err?.code || err?.cause?.code || "").toUpperCase();
  const msg = String(err?.message || "").toLowerCase();
  const m = String(method || "GET").toUpperCase();
  // Connection refused / host unreachable means the request never reached any handler: safe for all methods
  if (
    code === "ECONNREFUSED"
    || code === "EHOSTUNREACH"
    || code === "ENOTFOUND"
    || msg.includes("econnrefused")
  ) {
    return true;
  }
  // Socket reset / hang up during daemon restart: safe to retry for idempotent reads
  const isRead = m === "GET" || m === "HEAD" || m === "OPTIONS";
  if (
    isRead
    && (
      code === "ECONNRESET"
      || code === "EPIPE"
      || code === "ECONNABORTED"
      || code === "ETIMEDOUT"
      || msg.includes("socket hang up")
      || msg.includes("other side closed")
      || msg.includes("请求核心超时")
    )
  ) {
    return true;
  }
  return false;
}

function createIncompatibleCoreError(info, minVersion) {
  const err = new Error(
    `检测到运行中的外骨骼核心版本（${info?.version || "未知"}）与当前桌面要求（${minVersion}）不兼容（${info?.versionCompatibilityReason || "incompatible"}）`,
  );
  err.code = "EXO_CORE_VERSION_INCOMPATIBLE";
  err.coreVersion = info?.version || "";
  err.minVersion = minVersion;
  err.reason = info?.versionCompatibilityReason || "incompatible";
  err.origin = info?.origin || "";
  return err;
}

async function probeHealth(origin, timeoutMs = 1500) {
  try {
    const res = await requestLocalJson(origin, "/health", { timeoutMs });
    if (res.ok && res.data?.ok === true) {
      const resolvedOrigin = normalizeLoopbackOrigin(res.data.origin || origin);
      return {
        ok: true,
        origin: resolvedOrigin,
        port: Number(res.data.port) || Number(new URL(origin).port) || 0,
        pid: Number(res.data.pid) || 0,
        version: typeof res.data.version === "string" ? res.data.version.trim() : "",
        protocolVersion: res.data.protocolVersion != null ? String(res.data.protocolVersion).trim() : "",
        uiBuildId: typeof res.data.uiBuildId === "string" ? res.data.uiBuildId.trim() : "",
        uiUrl: typeof res.data.uiUrl === "string" && res.data.uiUrl.trim() ? res.data.uiUrl.trim() : `${resolvedOrigin}/`,
        raw: res.data,
      };
    }
  } catch {
    // unreachable
  }
  return null;
}

function sleep(ms) {
  return new Promise((r) => {
    const t = setTimeout(r, ms);
    t.unref?.();
  });
}

function isPidAlive(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === "object" && err.code === "EPERM");
  }
}

const gateModuleCache = new Map();

async function loadQuerySingleInstanceGate(daemonScript) {
  if (!daemonScript) return null;
  const gateFile = join(dirname(daemonScript), "single-instance-gate.mjs");
  if (!existsSync(gateFile)) return null;
  const cacheKey = process.platform === "win32" ? gateFile.toLowerCase() : gateFile;
  if (gateModuleCache.has(cacheKey)) {
    return gateModuleCache.get(cacheKey);
  }
  try {
    const mod = await import(pathToFileURL(gateFile).href);
    const fn = typeof mod?.querySingleInstanceGate === "function" ? mod.querySingleInstanceGate : null;
    gateModuleCache.set(cacheKey, fn);
    return fn;
  } catch {
    gateModuleCache.set(cacheKey, null);
    return null;
  }
}

function forceKillProcessTree(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill.exe", ["/PID", String(n), "/T", "/F"], {
        stdio: "ignore",
        timeout: 3000,
        windowsHide: true,
      });
      return;
    } catch {
      // fallback to process.kill below
    }
  }
  try {
    process.kill(n, "SIGKILL");
  } catch {
    // ignore
  }
}

export function resolveRequestedCorePort(options = {}, env = process.env, isIsolated = false) {
  if (Number.isInteger(options.port) && options.port >= 0) {
    return options.port;
  }
  const rawEnv = typeof env?.EXOSKELETON_PORT === "string" ? env.EXOSKELETON_PORT.trim() : "";
  if (rawEnv) {
    const parsed = Number(rawEnv);
    if (Number.isInteger(parsed) && parsed >= 0) return parsed;
  }
  // In production (non-isolated) mode, omit --port so daemon/server.mjs binds its fixed
  // DEFAULT_PRODUCTION_PORT (18956, with automatic ephemeral fallback only on collision).
  return isIsolated ? 0 : null;
}

export function createCoreManager(options = {}) {
  const env = options.env || process.env;
  const minVersion = String(options.minVersion || options.desktopVersion || "0.7.0");
  const probeTimeoutMs = Math.max(500, Number(options.probeTimeoutMs) || 1500);
  const startTimeoutMs = Math.max(3000, Number(options.startTimeoutMs) || 10_000);
  const { isIsolated, exoHome, runtimeFilePath } = resolveDesktopIsolation(options, env);

  let coreOrigin = "";
  let coreInfo = null;
  let managedProc = null;
  let managedByUs = false;
  let startingPromise = null;
  let lastStderr = "";

  async function queryGateOnce() {
    const { daemonScript } = resolveCorePaths({ ...options, env, exoHome, isolated: isIsolated });
    const queryFn = await loadQuerySingleInstanceGate(daemonScript);
    if (!queryFn) return null;
    try {
      const info = await queryFn(exoHome, probeTimeoutMs);
      return info && typeof info === "object" ? info : null;
    } catch {
      return null;
    }
  }

  async function buildReusedFromOrigin(rawOrigin, fallbackPid = 0, via = "runtime", extra = {}) {
    const origin = normalizeLoopbackOrigin(rawOrigin);
    if (!origin) return null;
    const health = await probeHealth(origin, probeTimeoutMs);
    if (!health) return null;
    const pid = health.pid || Number(fallbackPid) || 0;
    const compat = evaluateCoreVersionCompatibility(health.version, minVersion, {
      coreProtocolVersion: health.protocolVersion,
      expectedProtocolVersion: options.protocolVersion,
    });
    return {
      ...health,
      pid,
      reused: compat.compatible,
      managed: false,
      via,
      source: "live-external",
      versionCompatible: compat.compatible,
      versionCompatibilityReason: compat.reason,
      runtimeFilePath,
      ...extra,
    };
  }

  function assertCompatibleReusedCore(reused) {
    if (!reused) return null;
    if (reused.versionCompatible !== true && options.allowIncompatibleCore !== true) {
      throw createIncompatibleCoreError(reused, minVersion);
    }
    return reused;
  }

  async function waitForExistingCoreReady(initialGate, initialRuntime) {
    const deadline = Date.now() + startTimeoutMs;
    let gateInfo = initialGate;
    let rt = initialRuntime;

    while (Date.now() < deadline) {
      const rtOrigin = normalizeLoopbackOrigin(rt?.origin);
      const gateOrigin = normalizeLoopbackOrigin(gateInfo?.origin);

      if (gateOrigin) {
        const reused = await buildReusedFromOrigin(gateOrigin, gateInfo?.pid, "single-instance-gate", {
          runtimeMatched: Boolean(rtOrigin && rtOrigin === gateOrigin),
        });
        if (reused) return assertCompatibleReusedCore(reused);
      }

      if (rtOrigin) {
        const reused = await buildReusedFromOrigin(rtOrigin, rt?.pid, "runtime-file", {
          runtimeMatched: true,
        });
        if (reused) return assertCompatibleReusedCore(reused);
      }

      const gateAlive = Boolean(gateInfo);
      const rtPidAlive = isPidAlive(rt?.pid);
      if (!gateAlive && !rtPidAlive) {
        return null;
      }

      await sleep(200);
      gateInfo = await queryGateOnce();
      rt = readLiveRuntimeInfo(runtimeFilePath);
    }

    const stillHeld = Boolean(await queryGateOnce()) || isPidAlive(readLiveRuntimeInfo(runtimeFilePath)?.pid);
    if (stillHeld) {
      throw new Error(`检测到本机已有外骨骼核心正在运行，但等待其就绪超时（${startTimeoutMs}ms），已阻止重复启动`);
    }
    return null;
  }

  async function tryReuseExisting() {
    // Read both the live runtime.json and the OS single-instance gate so we always attach to
    // the newest live running daemon instead of spawning a stale bundled `.staged/core` copy.
    const rt = readLiveRuntimeInfo(runtimeFilePath);
    const gateInfo = await queryGateOnce();
    const rtOrigin = normalizeLoopbackOrigin(rt?.origin);
    const gateOrigin = normalizeLoopbackOrigin(gateInfo?.origin);

    // 1. Prefer live runtime.json target when healthy; preserve `via: "single-instance-gate"`
    // when the OS gate agrees on the same live daemon.
    if (rtOrigin) {
      const agreesWithGate = Boolean(gateOrigin && gateOrigin === rtOrigin);
      const liveFromRuntime = await buildReusedFromOrigin(
        rtOrigin,
        rt?.pid || gateInfo?.pid,
        agreesWithGate ? "single-instance-gate" : "runtime-file",
        { runtimeMatched: true },
      );
      if (liveFromRuntime) return assertCompatibleReusedCore(liveFromRuntime);
    }

    // 2. Fallback to OS single-instance gate probe when runtime.json is absent or stale
    if (gateInfo) {
      if (gateOrigin) {
        const direct = await buildReusedFromOrigin(gateOrigin, gateInfo.pid, "single-instance-gate", {
          runtimeMatched: false,
        });
        if (direct) return assertCompatibleReusedCore(direct);
      }
      // A live holder owns the OS gate (possibly still booting); wait and reuse, never double-spawn
      return await waitForExistingCoreReady(gateInfo, rt);
    }

    // 3. If runtime.json records a live PID that is still initializing, wait for it
    if (rt && isPidAlive(rt.pid)) {
      return await waitForExistingCoreReady(null, rt);
    }
    return null;
  }

  async function spawnAndWaitCore() {
    const { nodeBinary, daemonScript, useElectronAsNode, coreSource } = resolveCorePaths({
      ...options,
      env,
      exoHome,
      isolated: isIsolated,
    });
    if (!existsSync(daemonScript)) {
      throw new Error(`未找到核心入口文件：${daemonScript}`);
    }
    if (!existsSync(nodeBinary)) {
      throw new Error(`未找到 Node 运行环境：${nodeBinary}`);
    }

    mkdirSync(exoHome, { recursive: true });
    const requestedPort = resolveRequestedCorePort(options, env, isIsolated);

    const args = [
      daemonScript,
      "--host", "127.0.0.1",
      ...(requestedPort !== null ? ["--port", String(requestedPort)] : []),
      "--home", exoHome,
      "--runtime-file", runtimeFilePath,
    ];
    if (isIsolated) {
      args.push("--isolated", "--no-legacy-endpoint");
    }
    if (typeof options.workspaceDir === "string" && options.workspaceDir.trim()) {
      args.push("--workspace-dir", resolve(options.workspaceDir.trim()));
    }

    const childEnv = {
      ...process.env,
      ...env,
      EXOSKELETON_HOME: exoHome,
      EXOSKELETON_RUNTIME_FILE: runtimeFilePath,
    };
    if (useElectronAsNode) {
      childEnv.ELECTRON_RUN_AS_NODE = "1";
    } else {
      delete childEnv.ELECTRON_RUN_AS_NODE;
    }

    const child = spawn(nodeBinary, args, {
      cwd: dirname(dirname(daemonScript)),
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    managedProc = child;
    managedByUs = true;
    lastStderr = "";

    let announcedOrigin = "";
    let exited = false;
    let exitCode = null;
    let spawnError = null;

    child.stdout?.setEncoding("utf8");
    child.stdout?.on("data", (chunk) => {
      const m = String(chunk).match(/listening on (http:\/\/127\.0\.0\.1:\d+)/i);
      if (m) announcedOrigin = m[1];
    });
    child.stderr?.setEncoding("utf8");
    child.stderr?.on("data", (chunk) => {
      lastStderr = (lastStderr + String(chunk)).slice(-2000);
    });
    child.once("error", (err) => {
      spawnError = err;
    });
    child.once("exit", (code) => {
      exited = true;
      exitCode = code;
      if (managedProc === child) {
        managedProc = null;
      }
    });

    const deadline = Date.now() + startTimeoutMs;
    while (Date.now() < deadline) {
      if (spawnError) {
        managedByUs = false;
        managedProc = null;
        throw new Error(`启动本地核心失败：${spawnError.message}`);
      }
      if (exited) {
        managedByUs = false;
        managedProc = null;
        // If another instance won the OS gate right as we spawned, seamlessly reuse it
        const racedExisting = await tryReuseExisting().catch(() => null);
        if (racedExisting) return racedExisting;
        const detail = lastStderr.trim() ? `\n${lastStderr.trim()}` : "";
        throw new Error(`本地核心启动后提前退出（退出码 ${exitCode ?? "未知"}）${detail}`);
      }

      const candidateOrigins = [];
      if (announcedOrigin) candidateOrigins.push(announcedOrigin);
      const gateInfo = await queryGateOnce();
      if (gateInfo?.origin) {
        const gateOrigin = normalizeLoopbackOrigin(gateInfo.origin);
        if (gateOrigin && !candidateOrigins.includes(gateOrigin)) {
          // If a different PID holds the OS gate, wait/reuse rather than keeping a duplicate
          if (gateInfo.pid && gateInfo.pid !== child.pid) {
            const existing = await buildReusedFromOrigin(gateOrigin, gateInfo.pid, "single-instance-gate");
            if (existing) {
              assertCompatibleReusedCore(existing);
              await stopManagedCore();
              return existing;
            }
          }
          candidateOrigins.push(gateOrigin);
        }
      }
      const rt = readRuntimeFile(runtimeFilePath);
      if (rt?.origin && rt.pid === child.pid) {
        const rtOrigin = normalizeLoopbackOrigin(rt.origin);
        if (rtOrigin && !candidateOrigins.includes(rtOrigin)) candidateOrigins.push(rtOrigin);
      }

      for (const cand of candidateOrigins) {
        const health = await probeHealth(cand, probeTimeoutMs);
        if (health && (!health.pid || health.pid === child.pid)) {
          return { ...health, reused: false, managed: true, source: coreSource, runtimeFilePath, nodeBinary, daemonScript };
        }
      }
      await sleep(160);
    }

    // Timeout: aggressively clean up the child process so zero orphan daemons remain
    const timedOutPid = child.pid;
    await stopManagedCore();
    if (timedOutPid && isPidAlive(timedOutPid)) {
      forceKillProcessTree(timedOutPid);
    }
    throw new Error(`等待本地核心就绪超时（${startTimeoutMs}ms）${lastStderr.trim() ? `：${lastStderr.trim()}` : ""}`);
  }

  async function ensureCoreStarted() {
    if (coreOrigin) {
      // If an external live daemon replaced runtime.json (e.g. restarted on a new port),
      // switch immediately so the desktop window loads the latest live core.
      if (!managedByUs) {
        const diskRt = readLiveRuntimeInfo(runtimeFilePath);
        if (diskRt?.origin && diskRt.origin !== coreOrigin) {
          const switched = await buildReusedFromOrigin(diskRt.origin, diskRt.pid, "runtime-file", { runtimeMatched: true });
          if (switched) {
            assertCompatibleReusedCore(switched);
            coreOrigin = switched.origin;
            coreInfo = switched;
            return switched;
          }
        }
      }
      const stillAlive = await probeHealth(coreOrigin, probeTimeoutMs);
      if (stillAlive) {
        const compat = evaluateCoreVersionCompatibility(stillAlive.version, minVersion, {
          coreProtocolVersion: stillAlive.protocolVersion,
          expectedProtocolVersion: options.protocolVersion,
        });
        if (!compat.compatible && options.allowIncompatibleCore !== true) {
          coreOrigin = "";
          coreInfo = null;
          throw createIncompatibleCoreError({ ...stillAlive, versionCompatibilityReason: compat.reason }, minVersion);
        }
        coreInfo = { ...coreInfo, ...stillAlive, versionCompatible: compat.compatible, versionCompatibilityReason: compat.reason };
        return coreInfo;
      }
      coreOrigin = "";
      coreInfo = null;
    }
    if (startingPromise) return startingPromise;

    startingPromise = (async () => {
      const existing = await tryReuseExisting();
      if (existing) {
        coreOrigin = existing.origin;
        coreInfo = existing;
        managedByUs = false;
        return existing;
      }
      const started = await spawnAndWaitCore();
      coreOrigin = started.origin;
      coreInfo = started;
      return started;
    })();

    try {
      return await startingPromise;
    } finally {
      startingPromise = null;
    }
  }

  function getCoreOrigin() {
    return coreOrigin;
  }

  function getCoreInfo() {
    return coreInfo ? { ...coreInfo } : null;
  }

  async function fetchCoreJson(path, opts = {}) {
    const retryDelays = Array.isArray(opts.retryDelaysMs)
      ? opts.retryDelaysMs
      : [120, 280, 500];
    const maxRetries = Number.isInteger(opts.retries) && opts.retries >= 0
      ? opts.retries
      : retryDelays.length;

    if (!coreOrigin) {
      await ensureCoreStarted();
    }

    let lastErr = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const attemptOrigin = coreOrigin;
      try {
        if (!coreOrigin) {
          await ensureCoreStarted();
        }
        return await requestLocalJson(coreOrigin, path, opts);
      } catch (err) {
        lastErr = err;
        if (attempt >= maxRetries || !isRetryableCoreError(err, opts.method)) {
          throw err;
        }
        const delayMs = Math.max(0, Number(retryDelays[Math.min(attempt, retryDelays.length - 1)]) || 150);
        if (delayMs > 0) {
          await sleep(delayMs);
        }
        // Re-probe same origin (fixed port 18956 restart) or latest runtime.json origin first
        // so transient restart windows recover immediately without falsely triggering a cold spawn.
        const probeCandidates = [];
        const diskRt = readLiveRuntimeInfo(runtimeFilePath);
        if (diskRt?.origin) probeCandidates.push(diskRt.origin);
        if (attemptOrigin && !probeCandidates.includes(attemptOrigin)) probeCandidates.push(attemptOrigin);
        let recoveredOrigin = "";
        for (const cand of probeCandidates) {
          const health = await probeHealth(cand, probeTimeoutMs);
          if (!health) continue;
          const compat = evaluateCoreVersionCompatibility(health.version, minVersion, {
            coreProtocolVersion: health.protocolVersion,
            expectedProtocolVersion: options.protocolVersion,
          });
          if (!compat.compatible && options.allowIncompatibleCore !== true) {
            coreOrigin = "";
            coreInfo = null;
            throw createIncompatibleCoreError({ ...health, versionCompatibilityReason: compat.reason }, minVersion);
          }
          coreOrigin = health.origin;
          coreInfo = { ...(coreInfo || {}), ...health, versionCompatible: compat.compatible, versionCompatibilityReason: compat.reason };
          recoveredOrigin = health.origin;
          break;
        }
        if (!recoveredOrigin && attempt === maxRetries - 1) {
          const refreshed = await ensureCoreStarted().catch((refreshErr) => {
            if (refreshErr?.code === "EXO_CORE_VERSION_INCOMPATIBLE") throw refreshErr;
            return null;
          });
          if (refreshed?.origin) {
            coreOrigin = refreshed.origin;
          }
        }
      }
    }
    throw lastErr;
  }

  async function stopManagedCore() {
    if (!managedByUs || !managedProc) {
      return { stopped: false, reason: managedByUs ? "not_running" : "reused_external_core" };
    }
    const proc = managedProc;
    managedProc = null;
    managedByUs = false;
    coreOrigin = "";
    coreInfo = null;

    if (proc.exitCode !== null || proc.killed) {
      if (proc.pid && isPidAlive(proc.pid)) {
        forceKillProcessTree(proc.pid);
      }
      return { stopped: true, pid: proc.pid };
    }

    await new Promise((resolveStop) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(forceTimer);
        resolveStop();
      };
      proc.once("exit", finish);
      try {
        proc.kill("SIGTERM");
      } catch {
        finish();
        return;
      }
      const forceTimer = setTimeout(() => {
        try {
          if (proc.exitCode === null) {
            proc.kill("SIGKILL");
            if (proc.pid && isPidAlive(proc.pid)) {
              forceKillProcessTree(proc.pid);
            }
          }
        } catch {
          // ignore
        }
        finish();
      }, 2500);
      forceTimer.unref?.();
    });

    return { stopped: true, pid: proc.pid };
  }

  return {
    isIsolated,
    exoHome,
    runtimeFilePath,
    ensureCoreStarted,
    getCoreOrigin,
    getCoreInfo,
    fetchCoreJson,
    stopManagedCore,
  };
}
