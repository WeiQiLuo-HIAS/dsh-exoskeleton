/**
 * Orthogonal read-only edge environment probe (`daemon/env-probe.mjs`).
 *
 * Strictly on-demand (zero background polling or timers). Runs four bounded parallel checks
 * (default 1.5s per probe) and returns a structured snapshot:
 *  1. Local Exoskeleton daemon health & running version.
 *  2. Antigravity plugin source vs installed directory version & file SHA-256 consistency.
 *  3. Connected desktop hosts and mobile channel (USB / LAN / FRP) reachability.
 *  4. Local ADB connected devices (USB & wireless, preferring `E:\Android\Sdk\platform-tools\adb.exe` or PATH `adb`).
 *
 * Pure Node ESM, zero external dependencies.
 */
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MODULE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(MODULE_DIR, "..");
const DEFAULT_PROBE_TIMEOUT_MS = 1500;
const SAFE_SERIAL_RE = /^[a-zA-Z0-9._:-]{1,96}$/;

export const PLUGIN_CONSISTENCY_FILES = Object.freeze([
  "plugin.json",
  "mcp_config.json",
  "server/mcp-server.mjs",
  "ui/bridge.bundle.js",
  "sidecars/workbench-ui/proxy.mjs",
  "sidecars/workbench-ui/sidecar.json",
  "hooks/exo-hook.mjs",
]);

function clampTimeout(raw, fallback = DEFAULT_PROBE_TIMEOUT_MS) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.max(150, Math.min(5000, Math.floor(n)));
}

function isLoopbackHost(hostname) {
  const clean = String(hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function withTimeout(promise, timeoutMs, makeFallback) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise((resolveTimeout) => {
      timer = setTimeout(() => {
        resolveTimeout(makeFallback(timeoutMs));
      }, timeoutMs);
      timer.unref?.();
    }),
  ]);
}

function sha256File(filePath) {
  const buf = readFileSync(filePath);
  return createHash("sha256").update(buf).digest("hex");
}

function readJsonFileSafe(filePath) {
  try {
    if (!existsSync(filePath)) return null;
    const raw = readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function findProbeAdbBinary(env = process.env) {
  const isWin = process.platform === "win32";
  const exe = isWin ? "adb.exe" : "adb";
  const candidates = [];
  if (typeof env?.ADB_PATH === "string" && env.ADB_PATH.trim()) {
    candidates.push(env.ADB_PATH.trim());
  }
  if (isWin) {
    // Prioritize known Windows Android SDK path first, then standard SDK env vars, then PATH
    candidates.push("E:\\Android\\Sdk\\platform-tools\\adb.exe");
    for (const sdkVar of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
      if (typeof env?.[sdkVar] === "string" && env[sdkVar].trim()) {
        candidates.push(join(env[sdkVar].trim(), "platform-tools", exe));
      }
    }
    if (typeof env?.LOCALAPPDATA === "string" && env.LOCALAPPDATA.trim()) {
      candidates.push(join(env.LOCALAPPDATA.trim(), "Android", "Sdk", "platform-tools", exe));
    }
    candidates.push("D:\\Android\\Sdk\\platform-tools\\adb.exe", "C:\\platform-tools\\adb.exe");
  } else {
    for (const sdkVar of ["ANDROID_HOME", "ANDROID_SDK_ROOT"]) {
      if (typeof env?.[sdkVar] === "string" && env[sdkVar].trim()) {
        candidates.push(join(env[sdkVar].trim(), "platform-tools", exe));
      }
    }
    candidates.push("/usr/bin/adb", "/usr/local/bin/adb");
  }
  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) return candidate;
  }
  return exe;
}

export function parseAdbDevicesOutput(stdout) {
  const lines = String(stdout || "").split(/\r?\n/);
  const devices = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("List of devices") || trimmed.startsWith("*")) continue;
    const parts = trimmed.split(/\s+/);
    if (parts.length < 2) continue;
    const serial = parts[0];
    const state = parts[1];
    if (!SAFE_SERIAL_RE.test(serial)) continue;
    const isUsb = !serial.includes(":");
    const meta = {};
    for (let i = 2; i < parts.length; i += 1) {
      const idx = parts[i].indexOf(":");
      if (idx > 0) {
        const k = parts[i].slice(0, idx);
        const v = parts[i].slice(idx + 1);
        if (k === "model" || k === "product" || k === "device" || k === "transport_id") {
          meta[k] = v;
        }
      }
    }
    devices.push({
      serial,
      state,
      authorized: state === "device",
      isUsb,
      transport: isUsb ? "usb" : "wireless",
      ...(meta.model ? { model: meta.model } : {}),
      ...(meta.product ? { product: meta.product } : {}),
      ...(meta.device ? { device: meta.device } : {}),
    });
  }
  return devices;
}

function defaultExecFile(bin, args, timeoutMs) {
  return new Promise((resolveExec) => {
    execFile(bin, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 256 * 1024 }, (err, stdout, stderr) => {
      resolveExec({
        ok: !err,
        code: typeof err?.code === "number" ? err.code : (err ? 1 : 0),
        stdout: String(stdout || ""),
        stderr: String(stderr || ""),
        error: err ? String(err.message || err) : "",
      });
    });
  });
}

function httpLoopbackHealth(origin, timeoutMs) {
  let parsed;
  try {
    parsed = new URL(`${String(origin || "").replace(/\/+$/, "")}/health`);
  } catch {
    return Promise.resolve({ ok: false, error: "invalid_origin" });
  }
  if (parsed.protocol !== "http:" || !isLoopbackHost(parsed.hostname)) {
    return Promise.resolve({ ok: false, error: "non_loopback_origin" });
  }
  const startedAt = Date.now();
  return new Promise((resolveReq) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveReq({ ...val, latencyMs: Math.max(0, Date.now() - startedAt) });
    };
    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: "/health",
        method: "GET",
        headers: { accept: "application/json", connection: "close" },
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 64 * 1024) {
            req.destroy();
            finish({ ok: false, status: res.statusCode || 0, error: "oversized" });
          }
        });
        res.on("end", () => {
          let data = null;
          try { data = JSON.parse(raw); } catch { data = null; }
          finish({
            ok: res.statusCode === 200 && data?.ok === true,
            status: res.statusCode || 0,
            data,
          });
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish({ ok: false, error: "timeout" });
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => finish({ ok: false, error: err?.code || err?.message || "error" }));
    req.end();
  });
}

function defaultTcpProbeUrl(rawUrl, timeoutMs) {
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return Promise.resolve({ configured: false, reachable: false, url: "", reason: "unconfigured" });
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return Promise.resolve({ configured: true, reachable: false, url: clean, reason: "invalid_url" });
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, "");
  const port = Number(parsed.port) || (parsed.protocol === "https:" || parsed.protocol === "wss:" ? 443 : 80);
  const startedAt = Date.now();
  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (reachable, reason = "") => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.destroy(); } catch { /* ignore */ }
      resolveProbe({
        configured: true,
        reachable,
        url: clean,
        host,
        port,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ...(reason ? { reason } : {}),
      });
    };
    const socket = net.createConnection({ host, port });
    const timer = setTimeout(() => finish(false, "timeout"), timeoutMs);
    timer.unref?.();
    socket.once("connect", () => finish(true, "tcp_connected"));
    socket.once("error", (err) => finish(false, err?.code || err?.message || "connect_error"));
  });
}

async function probeDaemonHealth(ctx, timeoutMs) {
  const exoHome = typeof ctx.exoHome === "string" && ctx.exoHome.trim()
    ? resolve(ctx.exoHome.trim())
    : join(homedir(), ".exoskeleton");
  const runtimeFilePath = typeof ctx.runtimeFilePath === "string" && ctx.runtimeFilePath.trim()
    ? resolve(ctx.runtimeFilePath.trim())
    : join(exoHome, "runtime.json");
  const runtime = readJsonFileSafe(runtimeFilePath);
  const origin = typeof ctx.daemonOrigin === "string" && ctx.daemonOrigin.trim()
    ? ctx.daemonOrigin.trim().replace(/\/+$/, "")
    : (typeof runtime?.origin === "string" ? runtime.origin.trim().replace(/\/+$/, "") : "");

  const inlineUptimeSec = typeof ctx.startedAtMs === "number" && Number.isFinite(ctx.startedAtMs)
    ? Math.max(0, Math.round((Date.now() - ctx.startedAtMs) / 100) / 10)
    : null;

  if (typeof ctx.healthProbeFn === "function") {
    const probed = await ctx.healthProbeFn({ origin, runtime, timeoutMs });
    return {
      ok: Boolean(probed?.ok),
      healthy: Boolean(probed?.ok),
      version: String(probed?.version || ctx.version || runtime?.version || "unknown"),
      pid: probed?.pid ?? runtime?.pid ?? process.pid,
      uptimeSec: probed?.uptimeSec ?? inlineUptimeSec ?? 0,
      origin,
      runtimeFilePath,
      runtimeFileExists: Boolean(runtime),
      probedVia: "custom_probe",
      ...(probed?.error ? { error: String(probed.error) } : {}),
    };
  }

  // If running inside the daemon itself (in-process context), report live runtime directly
  // and optionally cross-check runtime.json origin if present and not explicitly skipped.
  if (ctx.inProcess === true && (!origin || ctx.skipSelfHttpProbe === true)) {
    return {
      ok: true,
      healthy: true,
      version: String(ctx.version || runtime?.version || "0.7.0"),
      pid: process.pid,
      uptimeSec: inlineUptimeSec ?? 0,
      origin,
      runtimeFilePath,
      runtimeFileExists: Boolean(runtime),
      probedVia: "in_process",
    };
  }

  if (origin) {
    const res = await httpLoopbackHealth(origin, timeoutMs);
    if (res.ok) {
      return {
        ok: true,
        healthy: true,
        version: String(res.data?.version || ctx.version || runtime?.version || "0.7.0"),
        pid: res.data?.pid ?? runtime?.pid ?? null,
        uptimeSec: typeof res.data?.uptimeSec === "number" ? res.data.uptimeSec : (inlineUptimeSec ?? 0),
        origin,
        latencyMs: res.latencyMs,
        runtimeFilePath,
        runtimeFileExists: Boolean(runtime),
        probedVia: "http_health",
      };
    }
    if (ctx.inProcess === true) {
      return {
        ok: true,
        healthy: true,
        version: String(ctx.version || runtime?.version || "0.7.0"),
        pid: process.pid,
        uptimeSec: inlineUptimeSec ?? 0,
        origin,
        runtimeFilePath,
        runtimeFileExists: Boolean(runtime),
        probedVia: "in_process_fallback",
        healthProbeWarning: res.error || "unreachable",
      };
    }
    return {
      ok: false,
      healthy: false,
      version: String(ctx.version || runtime?.version || ""),
      pid: runtime?.pid ?? null,
      uptimeSec: 0,
      origin,
      latencyMs: res.latencyMs,
      runtimeFilePath,
      runtimeFileExists: Boolean(runtime),
      probedVia: "http_health",
      error: res.error || "health_check_failed",
    };
  }

  return {
    ok: ctx.inProcess === true,
    healthy: ctx.inProcess === true,
    version: String(ctx.version || ""),
    pid: ctx.inProcess === true ? process.pid : null,
    uptimeSec: inlineUptimeSec ?? 0,
    origin: "",
    runtimeFilePath,
    runtimeFileExists: false,
    probedVia: ctx.inProcess === true ? "in_process" : "runtime_missing",
    ...(ctx.inProcess === true ? {} : { error: "runtime_json_missing" }),
  };
}

async function probeAntigravityPluginConsistency(ctx) {
  const sourceDir = typeof ctx.pluginSourceDir === "string" && ctx.pluginSourceDir.trim()
    ? resolve(ctx.pluginSourceDir.trim())
    : join(REPO_ROOT, "shells", "antigravity");
  const installedDir = typeof ctx.pluginInstalledDir === "string" && ctx.pluginInstalledDir.trim()
    ? resolve(ctx.pluginInstalledDir.trim())
    : join(homedir(), ".gemini", "config", "plugins", "exoskeleton-shell");

  const sourceExists = existsSync(sourceDir);
  const installedExists = existsSync(installedDir);
  const sourcePkg = sourceExists ? readJsonFileSafe(join(sourceDir, "plugin.json")) : null;
  const installedPkg = installedExists ? readJsonFileSafe(join(installedDir, "plugin.json")) : null;
  const sourceVersion = typeof sourcePkg?.version === "string" ? sourcePkg.version : "";
  const installedVersion = typeof installedPkg?.version === "string" ? installedPkg.version : "";

  const files = Array.isArray(ctx.pluginFiles) && ctx.pluginFiles.length > 0
    ? ctx.pluginFiles
    : PLUGIN_CONSISTENCY_FILES;

  const mismatchedFiles = [];
  const missingInstalledFiles = [];
  const missingSourceFiles = [];
  let matchedFilesCount = 0;

  for (const rel of files) {
    const srcPath = join(sourceDir, rel);
    const dstPath = join(installedDir, rel);
    const hasSrc = sourceExists && existsSync(srcPath) && statSync(srcPath).isFile();
    const hasDst = installedExists && existsSync(dstPath) && statSync(dstPath).isFile();
    if (!hasSrc && !hasDst) {
      missingSourceFiles.push(rel);
      missingInstalledFiles.push(rel);
      continue;
    }
    if (!hasSrc) {
      missingSourceFiles.push(rel);
      continue;
    }
    if (!hasDst) {
      missingInstalledFiles.push(rel);
      continue;
    }
    try {
      const srcHash = sha256File(srcPath);
      const dstHash = sha256File(dstPath);
      if (srcHash === dstHash) {
        matchedFilesCount += 1;
      } else {
        mismatchedFiles.push({
          file: rel,
          sourceSha256: srcHash.slice(0, 12),
          installedSha256: dstHash.slice(0, 12),
        });
      }
    } catch {
      mismatchedFiles.push({ file: rel, error: "read_failed" });
    }
  }

  const versionMatch = Boolean(sourceVersion && installedVersion && sourceVersion === installedVersion);
  const consistent = Boolean(
    sourceExists &&
    installedExists &&
    versionMatch &&
    mismatchedFiles.length === 0 &&
    missingInstalledFiles.length === 0 &&
    missingSourceFiles.length === 0,
  );

  return {
    ok: true,
    sourceDir,
    installedDir,
    sourceExists,
    installedExists,
    sourceVersion,
    installedVersion,
    versionMatch,
    consistent,
    checkedFilesCount: files.length,
    matchedFilesCount,
    mismatchedFiles,
    missingInstalledFiles,
    missingSourceFiles,
  };
}

async function probeHostsAndMobileChannels(ctx, timeoutMs) {
  const rawShells = typeof ctx.getConnectedShells === "function"
    ? ctx.getConnectedShells()
    : (Array.isArray(ctx.hosts) ? ctx.hosts : []);
  const connectedHosts = (Array.isArray(rawShells) ? rawShells : [])
    .filter((s) => s && s.connected !== false && s.online !== false)
    .map((s) => ({
      hostId: String(s.hostId || ""),
      hostName: String(s.hostName || s.hostId || ""),
      callable: Boolean(s.callable),
      capabilities: Array.isArray(s.capabilities) ? s.capabilities.slice(0, 12) : [],
      updatedAt: String(s.updatedAt || ""),
    }))
    .filter((s) => s.hostId);

  const remote = typeof ctx.getRemoteStatus === "function"
    ? (ctx.getRemoteStatus() || {})
    : (ctx.remoteStatus && typeof ctx.remoteStatus === "object" ? ctx.remoteStatus : {});

  const usbUrl = typeof remote.usbUrl === "string" ? remote.usbUrl.trim() : "";
  const lanUrls = Array.isArray(remote.lanUrls) ? remote.lanUrls.filter((u) => typeof u === "string" && u.trim()) : [];
  const remoteUrls = Array.isArray(remote.remoteUrls) ? remote.remoteUrls.filter((u) => typeof u === "string" && u.trim()) : [];
  const frpUrl =
    (typeof remote.frpUrl === "string" && remote.frpUrl.trim()) ||
    (typeof remote.frp?.publicUrl === "string" && remote.frp.publicUrl.trim()) ||
    (typeof remote.cloudflare?.publicUrl === "string" && remote.cloudflare.publicUrl.trim()) ||
    remoteUrls[0] ||
    "";

  const probeUrl = async (channelName, url) => {
    if (!url) return { configured: false, reachable: false, url: "", reason: "unconfigured" };
    if (typeof ctx.probeReachableFn === "function") {
      const custom = await ctx.probeReachableFn(channelName, url, timeoutMs);
      return {
        configured: true,
        reachable: Boolean(custom?.reachable),
        url,
        ...(custom?.latencyMs !== undefined ? { latencyMs: custom.latencyMs } : {}),
        ...(custom?.reason ? { reason: String(custom.reason) } : {}),
      };
    }
    if (ctx.skipNetworkProbe === true) {
      return { configured: true, reachable: null, url, reason: "probe_skipped" };
    }
    return defaultTcpProbeUrl(url, timeoutMs);
  };

  const [usb, lan, frp] = await Promise.all([
    withTimeout(probeUrl("usb", usbUrl), timeoutMs, () => ({ configured: Boolean(usbUrl), reachable: false, url: usbUrl, reason: "timeout" })),
    withTimeout(probeUrl("lan", lanUrls[0] || ""), timeoutMs, () => ({ configured: lanUrls.length > 0, reachable: false, url: lanUrls[0] || "", reason: "timeout" })),
    withTimeout(probeUrl("frp", frpUrl), timeoutMs, () => ({ configured: Boolean(frpUrl), reachable: false, url: frpUrl, reason: "timeout" })),
  ]);

  return {
    ok: true,
    connectedHostCount: connectedHosts.length,
    connectedHosts,
    channels: {
      usb,
      lan: { ...lan, candidateCount: lanUrls.length },
      frp: { ...frp, candidateCount: remoteUrls.length },
    },
    e2eeKeyId: String(remote?.e2ee?.keyId || ""),
  };
}

async function probeAdbDevices(ctx, timeoutMs) {
  const execFn = typeof ctx.execFn === "function" ? ctx.execFn : defaultExecFile;
  const adbPath = typeof ctx.adbPath === "string" && ctx.adbPath.trim()
    ? ctx.adbPath.trim()
    : findProbeAdbBinary(ctx.env || process.env);

  let res = await execFn(adbPath, ["devices", "-l"], timeoutMs);
  if (!res.ok && /unknown option|usage:/i.test(`${res.stderr} ${res.stdout}`)) {
    res = await execFn(adbPath, ["devices"], timeoutMs);
  }
  if (!res.ok && /ENOENT|not recognized|not found|ETIMEDOUT/i.test(`${res.error} ${res.stderr}`)) {
    return {
      ok: false,
      available: false,
      adbPath,
      devices: [],
      totalCount: 0,
      authorizedCount: 0,
      unauthorizedCount: 0,
      usbCount: 0,
      wirelessCount: 0,
      error: /ETIMEDOUT/i.test(`${res.error} ${res.stderr}`) ? "adb_timeout" : "adb_missing",
    };
  }
  const devices = parseAdbDevicesOutput(res.stdout);
  const authorizedCount = devices.filter((d) => d.authorized).length;
  const unauthorizedCount = devices.filter((d) => d.state === "unauthorized").length;
  const usbCount = devices.filter((d) => d.authorized && d.isUsb).length;
  const wirelessCount = devices.filter((d) => d.authorized && !d.isUsb).length;
  return {
    ok: res.ok,
    available: true,
    adbPath,
    devices,
    totalCount: devices.length,
    authorizedCount,
    unauthorizedCount,
    usbCount,
    wirelessCount,
    ...(res.ok ? {} : { error: res.error || res.stderr.trim().slice(0, 160) || "adb_error" }),
  };
}

/**
 * Run a single on-demand read-only edge environment probe across 4 parallel checks
 * with independent per-probe timeout budgets (default 1500ms).
 */
export async function runEnvironmentProbe(ctx = {}) {
  const startedAt = Date.now();
  const timeoutMs = clampTimeout(ctx.timeoutMs, DEFAULT_PROBE_TIMEOUT_MS);

  const [daemon, antigravityPlugin, hostsAndMobile, adb] = await Promise.all([
    withTimeout(
      probeDaemonHealth(ctx, timeoutMs).catch((err) => ({
        ok: false,
        healthy: false,
        error: err instanceof Error ? err.message : String(err),
      })),
      timeoutMs,
      () => ({ ok: false, healthy: false, timedOut: true, error: "probe_timeout" }),
    ),
    withTimeout(
      probeAntigravityPluginConsistency(ctx).catch((err) => ({
        ok: false,
        consistent: false,
        error: err instanceof Error ? err.message : String(err),
      })),
      timeoutMs,
      () => ({ ok: false, consistent: false, timedOut: true, error: "probe_timeout" }),
    ),
    withTimeout(
      probeHostsAndMobileChannels(ctx, timeoutMs).catch((err) => ({
        ok: false,
        connectedHostCount: 0,
        connectedHosts: [],
        error: err instanceof Error ? err.message : String(err),
      })),
      timeoutMs,
      () => ({ ok: false, connectedHostCount: 0, connectedHosts: [], timedOut: true, error: "probe_timeout" }),
    ),
    withTimeout(
      probeAdbDevices(ctx, timeoutMs).catch((err) => ({
        ok: false,
        available: false,
        devices: [],
        totalCount: 0,
        authorizedCount: 0,
        unauthorizedCount: 0,
        usbCount: 0,
        wirelessCount: 0,
        error: err instanceof Error ? err.message : String(err),
      })),
      timeoutMs,
      () => ({
        ok: false,
        available: false,
        devices: [],
        totalCount: 0,
        authorizedCount: 0,
        unauthorizedCount: 0,
        usbCount: 0,
        wirelessCount: 0,
        timedOut: true,
        error: "adb_timeout",
      }),
    ),
  ]);

  return {
    ok: true,
    probedAt: new Date().toISOString(),
    elapsedMs: Math.max(0, Date.now() - startedAt),
    timeoutMs,
    daemon,
    antigravityPlugin,
    hostsAndMobile,
    adb,
  };
}
