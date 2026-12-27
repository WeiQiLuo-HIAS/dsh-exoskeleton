#!/usr/bin/env node
/**
 * Antigravity L1 Thin Shell MCP Server (`shells/antigravity/server/mcp-server.mjs`).
 *
 * Pure Node ESM, zero external dependencies, strict stdio JSON-RPC 2.0 (stdout is reserved
 * exclusively for JSON-RPC frames; diagnostic messages only go to stderr).
 *
 * Responsibilities:
 *  1. Discover and reuse the single local Exoskeleton Core Daemon via `~/.exoskeleton/runtime.json`
 *     (350ms `/health` probe), or lazily spawn `daemon/server.mjs` when offline.
 *  2. Register `hostId: "antigravity"` with capabilities on connect and unregister cleanly on exit.
 *  3. Expose the SEP-1865 MCP App UI resource (`ui://exoskeleton/panel.html`) and a compact,
 *     orthogonal tool surface (`open_exoskeleton`, `exo_memory`, `exo_exec`, `exo_bus`,
 *     `exo_organ`, and app-only `exo_app_rpc`).
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const SERVER_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(SERVER_DIR, "..");
const SERVER_NAME = "exoskeleton-shell-bridge";
const SERVER_VERSION = "0.7.0";
const PANEL_URI = "ui://exoskeleton/panel.html";
const PANEL_MIME = "text/html;profile=mcp-app";
const HOST_ID = "antigravity";
const HOST_NAME = "Antigravity";
const HOST_CAPABILITIES = [
  "ui.embedPane",
  "ui.globalApp",
  "mcp.tools",
  "session.sendMessage",
];
const HEALTH_TIMEOUT_MS = 1500;
const HEALTH_CACHE_MS = 5000;
const START_TIMEOUT_MS = 10000;
const SPAWN_COOLDOWN_MS = 15000;
const MAX_APP_HTML_BYTES = 10 * 1024 * 1024;
const STAGE1_EXTERNALIZE_BYTES = 24 * 1024;
const LIVE_SHELL_ROUTE_PATH = "/api/exoskeleton/ui/shell-html";
const LIVE_SHELL_BRIDGE_ANCHOR = "<!--EXOSKELETON_BRIDGE_SLOT-->";
const LIVE_SHELL_TIMEOUT_MS = 3000;
const DEBUG = process.env.EXOSKELETON_MCP_DEBUG === "1";

function logDebug(msg) {
  if (DEBUG) {
    process.stderr.write(`[exoskeleton-mcp] ${msg}\n`);
  }
}

function logError(msg) {
  process.stderr.write(`[exoskeleton-mcp] ${msg}\n`);
}

function parseCliArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const val = eq >= 0 ? token.slice(eq + 1) : argv[++i];
    if (val === undefined) continue;
    if (key === "data-dir") out.dataDir = val;
    else if (key === "runtime-file") out.runtimeFile = val;
    else if (key === "home-dir") out.homeDir = val;
    else if (key === "workspace-dir") out.workspaceDir = val;
    else if (key === "repo-root") out.repoRoot = val;
  }
  return out;
}

const CLI = parseCliArgs(process.argv.slice(2));

function resolveExoHome() {
  const explicit = CLI.homeDir || process.env.EXOSKELETON_HOME?.trim();
  if (explicit) return resolve(explicit);
  return join(homedir(), ".exoskeleton");
}

function resolveRuntimeFilePath() {
  const explicit = CLI.runtimeFile || process.env.EXOSKELETON_RUNTIME_FILE?.trim();
  if (explicit) return resolve(explicit);
  return join(resolveExoHome(), "runtime.json");
}

function isPluginSelfDir(dir) {
  if (typeof dir !== "string" || !dir.trim()) return false;
  const abs = resolve(dir.trim());
  const norm = abs.replace(/\\/g, "/").toLowerCase();
  const selfNorm = PLUGIN_ROOT.replace(/\\/g, "/").toLowerCase();
  if (norm === selfNorm) return true;
  if (!existsSync(join(abs, "plugin.json"))) return false;
  return /(^|\/)plugins\/exoskeleton-shell(\/|$)/.test(norm) || /(^|\/)shells\/antigravity(\/|$)/.test(norm);
}

function resolveDefaultWorkspaceDir() {
  const candidate =
    CLI.workspaceDir ||
    process.env.EXOSKELETON_WORKSPACE?.trim() ||
    "";
  if (!candidate || isPluginSelfDir(candidate)) return "";
  return candidate;
}

function resolveTrustedSessionId() {
  const raw = typeof process.env.ANTIGRAVITY_CONVERSATION_ID === "string"
    ? process.env.ANTIGRAVITY_CONVERSATION_ID.trim()
    : "";
  if (!raw || raw.length > 160 || /[\r\n\0]/.test(raw)) return "";
  return raw;
}

function isAntigravityScratchDir(absPath) {
  const norm = String(absPath || "").replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return /\/\.gemini\/antigravity(?:-(?:ide|cli))?\/brain(\/|$)/.test(norm);
}

function validateExplicitProjectWorkspace(rawWs) {
  if (typeof rawWs !== "string") {
    return { ok: false, error: "project-team 必须显式提供本机绝对路径 workspaceDir（不确定项目时请先调用 action=\"discover\" 查看候选项目）" };
  }
  const trimmed = rawWs.trim();
  if (!trimmed || trimmed !== rawWs || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, error: "workspaceDir 不能包含空值、首尾空白或非法控制字符" };
  }
  if (/^[\\/]{2}/.test(trimmed)) {
    return { ok: false, error: "workspaceDir 必须为本机绝对路径，不支持网络共享路径" };
  }
  if (!isAbsolute(trimmed) || (process.platform === "win32" && !/^[A-Za-z]:[\\/]/.test(trimmed))) {
    return { ok: false, error: "workspaceDir 必须为本机绝对路径（例如 C:\\path\\to\\project）" };
  }
  const segments = trimmed.split(/[\\/]+/);
  if (segments.includes("..")) {
    return { ok: false, error: "workspaceDir 禁止包含上级路径穿越（..）" };
  }
  const abs = resolve(trimmed);
  if (isPluginSelfDir(abs) || isAntigravityScratchDir(abs)) {
    return { ok: false, error: "禁止将反重力插件目录或临时 scratch 目录作为项目 workspaceDir，请传入真实项目绝对路径或先调用 action=\"discover\"" };
  }
  try {
    if (!statSync(abs).isDirectory()) {
      return { ok: false, error: `workspaceDir 不是可访问的目录：${abs}` };
    }
  } catch {
    return { ok: false, error: `workspaceDir 目录不存在或不可访问：${abs}` };
  }
  return { ok: true, workspaceDir: abs };
}

function recordSessionProjectBinding(exoHome, sessionId, workspaceDir) {
  if (!exoHome || !sessionId || !workspaceDir) return;
  const statePath = join(exoHome, "cache", "agy-session-projects.json");
  let store = {};
  try {
    if (existsSync(statePath)) {
      const parsed = JSON.parse(readFileSync(statePath, "utf8"));
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) store = parsed;
    }
  } catch { store = {}; }
  const normKey = (p) => (process.platform === "win32" ? p.toLowerCase() : p);
  const existing = Array.isArray(store[sessionId]) ? store[sessionId].filter((p) => typeof p === "string" && p.trim()) : [];
  const nextList = [workspaceDir, ...existing.filter((p) => normKey(p) !== normKey(workspaceDir))].slice(0, 4);
  store[sessionId] = nextList;
  const keys = Object.keys(store);
  if (keys.length > 24) {
    for (const oldKey of keys.slice(0, keys.length - 24)) delete store[oldKey];
  }
  try {
    mkdirSync(dirname(statePath), { recursive: true });
    const tmp = `${statePath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, "utf8");
    try { renameSync(tmp, statePath); } catch {
      writeFileSync(statePath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
      try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* non-fatal cache write */ }
}

function resolveBridgeBundlePath() {
  const override = process.env.EXOSKELETON_BRIDGE_BUNDLE?.trim();
  if (override) return resolve(override);
  return join(PLUGIN_ROOT, "ui", "bridge.bundle.js");
}

function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function httpRequestText(targetUrl, opts = {}) {
  const timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : LIVE_SHELL_TIMEOUT_MS;
  const maxBytes = typeof opts.maxBytes === "number" && opts.maxBytes > 0 ? opts.maxBytes : MAX_APP_HTML_BYTES;
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return Promise.reject(new Error(`无效的本地中枢地址：${targetUrl}`));
  }
  if (parsed.protocol !== "http:" || !isLoopbackHostname(parsed.hostname)) {
    return Promise.reject(new Error(`仅支持本机 http 回环访问：${targetUrl}`));
  }

  return new Promise((resolveReq, rejectReq) => {
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectReq(err);
      else resolveReq(val);
    };

    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: "GET",
        headers: {
          accept: "text/html, */*;q=0.1",
          "x-workbench-client": "1",
          ...(opts.headers || {}),
        },
      },
      (res) => {
        const chunks = [];
        let totalBytes = 0;
        res.on("data", (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          totalBytes += buf.byteLength;
          if (totalBytes > maxBytes) {
            req.destroy();
            const err = new Error(`实时工作台页面体积超过 ${maxBytes} 字节上限`);
            err.code = "EXCEEDS_MAX_HTML_BYTES";
            done(err);
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          const text = Buffer.concat(chunks, totalBytes).toString("utf8");
          done(null, {
            status: res.statusCode || 0,
            headers: res.headers || {},
            text,
            bytes: totalBytes,
          });
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`拉取本机实时工作台页面超时（${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => done(err));
    req.end();
  });
}

function readRuntimeFile(runtimeFilePath) {
  if (!existsSync(runtimeFilePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const rawOrigin = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    const rawApiBase = typeof raw.apiBase === "string" ? raw.apiBase.trim().replace(/\/+$/, "") : "";
    let origin = rawOrigin;
    if (!origin && rawApiBase) {
      try { origin = new URL(rawApiBase).origin; } catch { origin = ""; }
    }
    if (!origin) return null;
    const apiBase = rawApiBase || `${origin}/api/workbench-v2`;
    const uiUrl = typeof raw.uiUrl === "string" && raw.uiUrl.trim() ? raw.uiUrl.trim() : `${origin}/`;
    return { ...raw, origin, apiBase, uiUrl, runtimeFilePath };
  } catch {
    return null;
  }
}

function httpRequestJson(targetUrl, opts = {}) {
  const method = (opts.method || "GET").toUpperCase();
  const timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : 15000;
  let parsed;
  try {
    parsed = new URL(targetUrl);
  } catch {
    return Promise.reject(new Error(`无效的本地中枢地址：${targetUrl}`));
  }
  if (parsed.protocol !== "http:") {
    return Promise.reject(new Error(`仅支持本机 http 回环访问：${targetUrl}`));
  }

  const bodyStr = opts.body !== undefined ? JSON.stringify(opts.body) : undefined;
  const headers = {
    accept: "application/json",
    "x-workbench-client": "1",
    ...(bodyStr !== undefined ? { "content-type": "application/json; charset=utf-8", "content-length": String(Buffer.byteLength(bodyStr, "utf8")) } : {}),
    ...(opts.headers || {}),
  };

  return new Promise((resolveReq, rejectReq) => {
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectReq(err);
      else resolveReq(val);
    };

    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers,
      },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 16 * 1024 * 1024) {
            req.destroy();
            done(new Error("中枢返回数据过大（超过 16 MiB）"));
          }
        });
        res.on("end", () => {
          let data = {};
          if (raw.trim()) {
            try {
              data = JSON.parse(raw);
            } catch {
              data = { rawText: raw };
            }
          }
          const status = res.statusCode || 0;
          if (status < 200 || status >= 300) {
            const msg =
              (data && typeof data === "object" && (data.error || data.message)) ||
              `HTTP ${status} (${parsed.pathname})`;
            const err = new Error(String(msg));
            err.status = status;
            err.data = data;
            done(err);
            return;
          }
          done(null, data);
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`请求本地外骨骼中枢超时（${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => done(err));
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

async function probeHealth(origin, timeoutMs = HEALTH_TIMEOUT_MS) {
  if (!origin) return null;
  try {
    const res = await httpRequestJson(`${origin.replace(/\/+$/, "")}/health`, {
      method: "GET",
      timeoutMs,
    });
    return res && res.ok === true ? res : null;
  } catch {
    return null;
  }
}

function findDaemonLocator() {
  const explicitScript = process.env.EXOSKELETON_DAEMON_SCRIPT?.trim();
  if (explicitScript && existsSync(explicitScript)) {
    const daemonDir = dirname(resolve(explicitScript));
    const ensureScript = join(daemonDir, "ensure-daemon.mjs");
    return {
      serverScript: resolve(explicitScript),
      ensureScript: existsSync(ensureScript) ? ensureScript : "",
    };
  }

  const candidateRoots = [];
  const pushRoot = (p) => {
    if (typeof p === "string" && p.trim()) candidateRoots.push(resolve(p.trim()));
  };
  pushRoot(CLI.repoRoot);
  pushRoot(process.env.EXOSKELETON_REPO_ROOT);
  // Running inside `<repo>/shells/antigravity`
  pushRoot(resolve(PLUGIN_ROOT, "..", ".."));
  // Installed inside `~/.gemini/config/plugins/exoskeleton-shell`
  pushRoot(resolve(PLUGIN_ROOT, "..", "..", "..", "antigravity", "scratch", "dsh-workbench-v2"));
  // Standard home-relative checkout
  pushRoot(join(homedir(), ".gemini", "antigravity", "scratch", "dsh-workbench-v2"));
  // Optional pointer file inside `~/.exoskeleton/repo-root.txt`
  const pointerFile = join(resolveExoHome(), "repo-root.txt");
  if (existsSync(pointerFile)) {
    try {
      pushRoot(readFileSync(pointerFile, "utf8").trim());
    } catch { /* ignore */ }
  }

  for (const root of candidateRoots) {
    const serverScript = join(root, "daemon", "server.mjs");
    const ensureScript = join(root, "daemon", "ensure-daemon.mjs");
    if (existsSync(serverScript)) {
      return {
        serverScript,
        ensureScript: existsSync(ensureScript) ? ensureScript : "",
      };
    }
  }
  return { serverScript: "", ensureScript: "" };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function isPidAlive(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === "object" && err.code === "EPERM");
  }
}

async function spawnFallbackDaemon(serverScript, runtimeFilePath, homeDir, workspaceDir) {
  const args = [serverScript, "--runtime-file", runtimeFilePath];
  if (homeDir) args.push("--home-dir", homeDir, "--no-legacy-endpoint");
  if (workspaceDir) args.push("--workspace-dir", workspaceDir);
  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: true,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
  });
  child.unref();
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline) {
    await sleep(140);
    const info = readRuntimeFile(runtimeFilePath);
    if (info?.origin) {
      const health = await probeHealth(info.origin, HEALTH_TIMEOUT_MS);
      if (health?.ok === true) {
        return { ...info, ...health, reused: info.pid !== child.pid };
      }
    }
  }
  if (child.pid && isPidAlive(child.pid)) {
    try { process.kill(child.pid, "SIGTERM"); } catch { /* ignore */ }
  }
  throw new Error(`等待外骨骼独立中枢启动超时（${START_TIMEOUT_MS}ms）`);
}

// Single-instance live daemon state + registration guard (tracks origin + daemon pid).
let cachedDaemon = null;
let lastHealthyAt = 0;
let lastSpawnAttemptAt = 0;
let registeredDaemonKey = "";
let agyChannelReportedKey = "";
let connectInFlight = null;
let shuttingDown = false;
let reregisterTimer = null;

function daemonKeyOf(info) {
  if (!info || !info.origin) return "";
  return `${info.origin}#${Number(info.pid) || 0}`;
}

function readMemoryOnlyAgyChannel(runtimeFilePath) {
  const defaultRuntimePath = resolve(join(homedir(), ".exoskeleton", "runtime.json"));
  const targetRuntimePath = resolve(runtimeFilePath);
  const isDefaultRuntime = process.platform === "win32"
    ? targetRuntimePath.toLowerCase() === defaultRuntimePath.toLowerCase()
    : targetRuntimePath === defaultRuntimePath;
  const disableLiveDiscovery =
    String(process.env.EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY || "").trim() === "1"
    || (
      String(process.env.EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY || "").trim() !== "1"
      && (
        !isDefaultRuntime
        || Boolean(process.env.VITEST || String(process.env.NODE_ENV || "").trim().toLowerCase() === "test" || process.env.NODE_TEST_CONTEXT)
      )
    );
  if (disableLiveDiscovery) return null;
  const lsAddress = typeof process.env.ANTIGRAVITY_LS_ADDRESS === "string" ? process.env.ANTIGRAVITY_LS_ADDRESS.trim() : "";
  const csrfToken = typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" ? process.env.ANTIGRAVITY_CSRF_TOKEN.trim() : "";
  if (!lsAddress || !csrfToken) return null;
  return { lsAddress, csrfToken };
}

async function reportAgyChannelMemoryOnly(info, runtimeFilePath, hookEvent = "McpBootstrap") {
  const targetKey = daemonKeyOf(info);
  if (!targetKey || shuttingDown || agyChannelReportedKey === targetKey) return false;
  const agyChannel = readMemoryOnlyAgyChannel(runtimeFilePath);
  if (!agyChannel) return false;
  try {
    await httpRequestJson(`${info.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      timeoutMs: 2500,
      body: {
        source: HOST_ID,
        hookEvent,
        ...(process.env.ANTIGRAVITY_CONVERSATION_ID ? { conversationId: process.env.ANTIGRAVITY_CONVERSATION_ID.trim() } : {}),
        agyChannel,
      },
    });
    agyChannelReportedKey = targetKey;
    logDebug(`reported memory-only agyChannel (${hookEvent}) to ${targetKey}`);
    return true;
  } catch (err) {
    logDebug(`agyChannel telemetry warning (${hookEvent}): ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
}

async function ensureDaemonAndRegister(forceRefresh = false, opts = {}) {
  const allowSpawn = opts?.allowSpawn !== false && String(process.env.EXOSKELETON_NO_AUTO_START || "").trim() !== "1";
  const runtimeFilePath = resolveRuntimeFilePath();
  if (forceRefresh) {
    cachedDaemon = null;
    lastHealthyAt = 0;
    registeredDaemonKey = "";
    agyChannelReportedKey = "";
  }
  if (cachedDaemon && registeredDaemonKey && registeredDaemonKey === daemonKeyOf(cachedDaemon)) {
    // Check runtime.json for a daemon restart (PID or origin change) before returning cached state.
    const diskNow = readRuntimeFile(runtimeFilePath);
    const diskKey = daemonKeyOf(diskNow);
    if (diskKey && diskKey !== registeredDaemonKey) {
      cachedDaemon = null;
      lastHealthyAt = 0;
      registeredDaemonKey = "";
      agyChannelReportedKey = "";
    } else if (Date.now() - lastHealthyAt < HEALTH_CACHE_MS && (!cachedDaemon.pid || isPidAlive(cachedDaemon.pid))) {
      if (agyChannelReportedKey !== registeredDaemonKey) {
        await reportAgyChannelMemoryOnly(cachedDaemon, runtimeFilePath, "McpChannelRefresh");
      }
      return cachedDaemon;
    } else {
      const alive = await probeHealth(cachedDaemon.origin, HEALTH_TIMEOUT_MS);
      if (alive?.ok === true) {
        const nextDaemon = { ...cachedDaemon, ...alive };
        if (daemonKeyOf(nextDaemon) === registeredDaemonKey) {
          cachedDaemon = nextDaemon;
          lastHealthyAt = Date.now();
          if (agyChannelReportedKey !== registeredDaemonKey) {
            await reportAgyChannelMemoryOnly(cachedDaemon, runtimeFilePath, "McpChannelRefresh");
          }
          return cachedDaemon;
        }
        // Daemon restarted with a new PID on the same port — fall through to re-register shell & agyChannel!
        cachedDaemon = null;
        lastHealthyAt = 0;
        registeredDaemonKey = "";
        agyChannelReportedKey = "";
      } else if (cachedDaemon.pid && isPidAlive(cachedDaemon.pid)) {
        // Process is still alive under heavy CPU load — never spawn a duplicate daemon.
        return cachedDaemon;
      } else {
        cachedDaemon = null;
        lastHealthyAt = 0;
        registeredDaemonKey = "";
        agyChannelReportedKey = "";
      }
    }
  }
  if (connectInFlight) return connectInFlight;

  connectInFlight = (async () => {
    const explicitHome = CLI.homeDir || process.env.EXOSKELETON_HOME?.trim() || "";
    const workspaceDir = resolveDefaultWorkspaceDir();

    // Fast path: probe existing runtime.json (never spawn if recorded PID is still alive).
    let info = null;
    const disk = readRuntimeFile(runtimeFilePath);
    if (disk?.origin) {
      const health = await probeHealth(disk.origin, HEALTH_TIMEOUT_MS);
      if (health?.ok === true) {
        info = { ...disk, ...health, reused: true };
      } else if (disk.pid && isPidAlive(disk.pid)) {
        info = { ...disk, ok: true, reused: true };
      }
    }

    // Cold path: only spawn when explicitly permitted AND outside cooldown window.
    if (!info) {
      if (!allowSpawn) {
        const offlineErr = new Error("本机外骨骼独立中枢当前离线（轮询模式不自动拉起新进程）");
        offlineErr.code = "EXO_DAEMON_OFFLINE";
        throw offlineErr;
      }
      const now = Date.now();
      if (lastSpawnAttemptAt > 0 && now - lastSpawnAttemptAt < SPAWN_COOLDOWN_MS) {
        const coolErr = new Error("本机外骨骼独立中枢正在启动或冷却中，请稍候重试");
        coolErr.code = "EXO_DAEMON_COOLDOWN";
        throw coolErr;
      }
      lastSpawnAttemptAt = now;

      const locator = findDaemonLocator();
      if (!locator.serverScript) {
        throw new Error(
          "当前本机外骨骼独立中枢未运行，且未能定位 daemon/server.mjs。请先启动外骨骼中枢，或通过环境变量 EXOSKELETON_REPO_ROOT 指向外骨骼仓库目录。",
        );
      }
      if (locator.ensureScript) {
        const mod = await import(pathToFileURL(locator.ensureScript).href);
        if (typeof mod?.ensureExoskeletonDaemon === "function") {
          info = await mod.ensureExoskeletonDaemon({
            runtimeFilePath,
            ...(explicitHome ? { homeDir: resolve(explicitHome), legacyEndpointPath: null } : {}),
            ...(workspaceDir ? { workspaceDir: resolve(workspaceDir) } : {}),
            serverScript: locator.serverScript,
            healthTimeoutMs: HEALTH_TIMEOUT_MS,
            startTimeoutMs: START_TIMEOUT_MS,
          });
        }
      }
      if (!info) {
        info = await spawnFallbackDaemon(
          locator.serverScript,
          runtimeFilePath,
          explicitHome ? resolve(explicitHome) : "",
          workspaceDir ? resolve(workspaceDir) : "",
        );
      }
    }

    cachedDaemon = info;
    lastHealthyAt = Date.now();
    const targetKey = daemonKeyOf(info);

    // Register Antigravity shell capabilities with the daemon (re-registers automatically when daemon PID changes).
    if (!shuttingDown && registeredDaemonKey !== targetKey) {
      const wasPreviouslyRegistered = Boolean(registeredDaemonKey);
      try {
        await httpRequestJson(`${info.apiBase}/shell/register`, {
          method: "POST",
          timeoutMs: 2500,
          body: {
            hostId: HOST_ID,
            hostName: HOST_NAME,
            pid: process.pid,
            capabilities: HOST_CAPABILITIES,
          },
        });
        registeredDaemonKey = targetKey;
        agyChannelReportedKey = "";
        logDebug(`registered host=${HOST_ID} on ${targetKey}`);
        await reportAgyChannelMemoryOnly(info, runtimeFilePath, wasPreviouslyRegistered ? "McpDaemonRestarted" : "McpBootstrap");
      } catch (err) {
        logDebug(`shell/register warning: ${err instanceof Error ? err.message : String(err)}`);
      }
    } else if (!shuttingDown && agyChannelReportedKey !== targetKey) {
      await reportAgyChannelMemoryOnly(info, runtimeFilePath, "McpChannelRefresh");
    }

    return cachedDaemon;
  })().finally(() => {
    connectInFlight = null;
  });

  return connectInFlight;
}

function syncRuntimePidAndReportIfChanged() {
  if (shuttingDown || connectInFlight) return null;
  const runtimeFilePath = resolveRuntimeFilePath();
  const disk = readRuntimeFile(runtimeFilePath);
  const diskKey = daemonKeyOf(disk);
  if (!diskKey) return null;
  const pidChanged = Boolean(registeredDaemonKey && registeredDaemonKey !== diskKey);
  const needsAgyReport = Boolean(readMemoryOnlyAgyChannel(runtimeFilePath)) && agyChannelReportedKey !== diskKey;
  if (!pidChanged && !needsAgyReport) return null;
  return ensureDaemonAndRegister(false, { allowSpawn: false }).catch(() => null);
}

function ensureReregisterWatcher() {
  if (reregisterTimer || shuttingDown) return;
  reregisterTimer = setInterval(() => {
    void syncRuntimePidAndReportIfChanged();
  }, 5000);
  reregisterTimer.unref?.();
}

async function unregisterShellQuietly() {
  if (reregisterTimer) { clearInterval(reregisterTimer); reregisterTimer = null; }
  if (!cachedDaemon?.apiBase || !registeredDaemonKey) return;
  const apiBase = cachedDaemon.apiBase;
  registeredDaemonKey = "";
  agyChannelReportedKey = "";
  try {
    await httpRequestJson(`${apiBase}/shell/unregister`, {
      method: "POST",
      timeoutMs: 600,
      body: { hostId: HOST_ID },
    });
  } catch { /* best-effort during shutdown */ }
}

async function daemonFetch(path, opts = {}, retryOnce = true) {
  const allowSpawn = opts?.allowSpawn !== false;
  const daemon = await ensureDaemonAndRegister(false, { allowSpawn });
  const fullUrl = path.startsWith("http://")
    ? path
    : path.startsWith("/health") || path.startsWith("/api/exoskeleton/") || path.startsWith("/api/workbench-v2/")
      ? `${daemon.origin}${path}`
      : `${daemon.apiBase}${path.startsWith("/") ? path : `/${path}`}`;
  try {
    return await httpRequestJson(fullUrl, opts);
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    // Never respawn on ETIMEDOUT (a busy daemon is still alive). Only reconnect on hard ECONNREFUSED.
    if (retryOnce && code === "ECONNREFUSED") {
      await ensureDaemonAndRegister(true, { allowSpawn });
      return daemonFetch(path, opts, false);
    }
    throw err;
  }
}

const DAEMON_HTTP_ALLOWED_PREFIXES = ["/api/exoskeleton/", "/api/workbench-v2/"];
const DAEMON_HTTP_ALLOWED_EXACT = new Set(["/health"]);
const DAEMON_HTTP_ALLOWED_METHODS = new Set(["GET", "POST", "PUT", "DELETE"]);

function isAllowedDaemonHttpPath(pathname) {
  return DAEMON_HTTP_ALLOWED_EXACT.has(pathname) || DAEMON_HTTP_ALLOWED_PREFIXES.some((p) => pathname.startsWith(p));
}

function validateDaemonHttpPath(rawPath) {
  if (typeof rawPath !== "string") return { ok: false, error: "缺少核心接口路径 path" };
  const clean = rawPath.trim();
  if (!clean || !clean.startsWith("/") || /[\r\n\0\\@]/.test(clean) || clean.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean)) {
    return { ok: false, error: "拒绝访问非本机或包含非法字符的接口路径" };
  }
  if (/%2e/i.test(clean) || clean.includes("..")) {
    return { ok: false, error: "拒绝路径穿越或编码绕过路径" };
  }
  let parsed;
  try {
    parsed = new URL(clean, "http://127.0.0.1");
  } catch {
    return { ok: false, error: "核心接口路径格式无效" };
  }
  if (parsed.origin !== "http://127.0.0.1") {
    return { ok: false, error: "禁止跨主机访问" };
  }
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return { ok: false, error: "核心接口路径编码无效" };
  }
  if (
    parsed.pathname.includes("..") ||
    decodedPath.includes("..") ||
    decodedPath.includes("\\") ||
    decodedPath.includes("\0") ||
    !isAllowedDaemonHttpPath(parsed.pathname) ||
    !isAllowedDaemonHttpPath(decodedPath)
  ) {
    return { ok: false, error: "仅允许访问白名单核心路径（/health、/api/exoskeleton/* 或 /api/workbench-v2/*）" };
  }
  return { ok: true, pathname: parsed.pathname, path: `${parsed.pathname}${parsed.search}` };
}

let coreMcpSeq = 0;

async function callCoreMcp(toolName, toolArgs = {}, timeoutMs = 45000) {
  const resp = await daemonFetch("/api/exoskeleton/mcp", {
    method: "POST",
    timeoutMs,
    body: {
      jsonrpc: "2.0",
      id: ++coreMcpSeq,
      method: "tools/call",
      params: { name: toolName, arguments: toolArgs },
    },
  });
  if (resp?.error) {
    return errorResult(resp.error.message || `核心 MCP 调用失败 (${resp.error.code})`);
  }
  const data = resp?.result?.structuredContent;
  if (toolName === "exo_bus" && data?.ok === false && !resp.result.isError &&
      ["session_status", "read_delivery", "ack_delivery", "send_session"].includes(toolArgs.op)) {
    return errorResult(data.error || "中枢未确认本次操作，请按原编号回查。", data);
  }
  return resp?.result || errorResult("核心 MCP 未返回有效结果");
}

function isNotFoundError(err) {
  return Boolean(err && typeof err === "object" && err.status === 404);
}

async function invokeDaemonTool(name, args = {}, opts = {}) {
  const wsDir = typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()
    ? opts.workspaceDir.trim()
    : resolveDefaultWorkspaceDir();
  const sid = typeof opts.sessionId === "string" && opts.sessionId.trim() ? opts.sessionId.trim() : "";
  const res = await daemonFetch("/tool", {
    method: "POST",
    timeoutMs: opts.timeoutMs || 45000,
    body: {
      name,
      args,
      actor: opts.actor || "antigravity",
      role: opts.role || "coordinator",
      ...(wsDir ? { workspaceDir: wsDir } : {}),
      ...(sid ? { sessionId: sid } : {}),
    },
  });
  return res?.data !== undefined ? res.data : res;
}

async function ensureMobileCompanionReady() {
  try {
    const state = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 });
    const hasTool = Array.isArray(state?.tools) && state.tools.some((t) => t?.name === "wb_mobile");
    if (hasTool && state?.mobileCompanion) return { mounted: true, state };
  } catch { /* fall through to install */ }

  try {
    await daemonFetch("/remote/companion/install", {
      method: "POST",
      timeoutMs: 8000,
      body: { force: false },
    });
  } catch (err) {
    logDebug(`companion auto-install note: ${err instanceof Error ? err.message : String(err)}`);
  }
  const nextState = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 }).catch(() => ({}));
  return {
    mounted: Boolean(nextState?.mobileCompanion || (Array.isArray(nextState?.tools) && nextState.tools.some((t) => t?.name === "wb_mobile"))),
    state: nextState,
  };
}

function clipText(str, maxChars = 16000) {
  const s = String(str ?? "");
  if (s.length <= maxChars) return s;
  return `${s.slice(0, maxChars)}\n...（内容过长，已截断至 ${maxChars} 字符）`;
}

function normalizePreviewUrl(origin, rawUrl) {
  const u = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!u) return "";
  if (u.startsWith("http://") || u.startsWith("https://") || u.startsWith("file://")) return u;
  if (u.startsWith("/")) return `${origin}${u}`;
  return `${origin}/${u}`;
}

function summarizePreviews(state, origin) {
  const raw = state?.previews;
  const versions = Array.isArray(raw?.versions) ? raw.versions : [];
  const activeId = typeof raw?.currentVersionId === "string" && raw.currentVersionId
    ? raw.currentVersionId
    : (typeof raw?.activeVersionId === "string" ? raw.activeVersionId : "");
  const approvedId = typeof raw?.approvedVersionId === "string" ? raw.approvedVersionId : "";
  const wsDir = typeof state?.workspaceDir === "string" ? state.workspaceDir : "";
  const wsParam = wsDir ? `workspaceDir=${encodeURIComponent(wsDir)}&` : "";
  return {
    activeVersionId: activeId,
    currentVersionId: activeId,
    approvedVersionId: approvedId,
    count: versions.length,
    items: versions.slice(-12).reverse().map((v) => {
      const vid = v?.versionId || v?.id || "";
      const approved = Boolean(v?.approved || v?.approvedAt || (vid && approvedId === vid));
      return {
        id: vid,
        versionId: vid,
        label: v?.label || v?.filePath || vid || "未命名预览",
        kind: v?.kind || "web",
        status: approved ? "approved" : (vid && vid === activeId ? "active" : "draft"),
        approved,
        filePath: v?.filePath || "",
        url: normalizePreviewUrl(origin, v?.url || (vid ? `/api/workbench-v2/preview?${wsParam}versionId=${encodeURIComponent(vid)}` : "")),
        createdAt: v?.registeredAt || v?.createdAt || "",
      };
    }),
  };
}

function summarizeTickets(state) {
  const snap = state?.tickets;
  if (!snap || typeof snap !== "object") {
    return { total: 0, backlog: 0, inProgress: 0, inReview: 0, done: 0, blocked: 0, items: [] };
  }
  const cols = snap.columns && typeof snap.columns === "object" ? snap.columns : {};
  const listFrom = (...keys) => {
    for (const k of keys) {
      if (Array.isArray(cols[k])) return cols[k];
    }
    return [];
  };
  const backlog = listFrom("backlog");
  const inProgress = listFrom("inProgress", "in_progress");
  const inReview = listFrom("inReview", "in_review");
  const done = listFrom("done");
  const blocked = listFrom("blocked");
  const all = [...inProgress, ...inReview, ...blocked, ...backlog, ...done];
  return {
    total: all.length,
    backlog: backlog.length,
    inProgress: inProgress.length,
    inReview: inReview.length,
    done: done.length,
    blocked: blocked.length,
    items: all.slice(0, 8).map((t) => ({
      id: t?.ticketId || t?.id || "",
      ticketId: t?.ticketId || t?.id || "",
      title: t?.title || t?.goal || t?.ticketId || t?.id || "未命名任务",
      column: t?.column || "",
      hold: Boolean(t?.hold),
      dependsOn: Array.isArray(t?.dependsOn) ? t.dependsOn : [],
      roleId: t?.roleId || "",
      updatedAt: t?.updatedAt || "",
    })),
  };
}

function summarizeMobile(state, mobilePass = null, remoteStatus = null) {
  const mc = state?.mobileCompanion;
  const rc = state?.remoteCommander;
  const precomputedPairCode = mobilePass?.precomputedPairCode || mc?.precomputedPairCode || "";
  const precomputedExpiresAt = mobilePass?.precomputedExpiresAt || mc?.precomputedExpiresAt || "";
  const hostName = mobilePass?.hostName || mc?.hostName || remoteStatus?.hostName || "";
  const lanUrl = mobilePass?.lanUrl || mc?.lanUrl || "";
  const remoteWebUrl = mobilePass?.remoteWebUrl || mc?.remoteWebUrl || rc?.remoteWebUrl || "";
  const remoteSummary = remoteStatus && typeof remoteStatus === "object"
    ? {
        keyId: remoteStatus.e2ee?.keyId || "",
        tailscaleCount: Array.isArray(remoteStatus.tailscaleUrls) ? remoteStatus.tailscaleUrls.length : 0,
        ipv6Count: Array.isArray(remoteStatus.ipv6Urls) ? remoteStatus.ipv6Urls.length : 0,
        remoteUrlCount: Array.isArray(remoteStatus.remoteUrls) ? remoteStatus.remoteUrls.length : 0,
        cloudflare: {
          installed: Boolean(remoteStatus.cloudflare?.installed),
          running: Boolean(remoteStatus.cloudflare?.running),
          publicUrl: String(remoteStatus.cloudflare?.publicUrl || ""),
          error: String(remoteStatus.cloudflare?.error || ""),
        },
      }
    : null;
  if (!mc || typeof mc !== "object") {
    return {
      mounted: false,
      status: "uninstalled",
      statusLabel: "待启用手机连接",
      deviceName: "",
      online: false,
      lanListening: false,
      lanPort: 0,
      candidateUrls: [],
      hostName,
      lanUrl,
      remoteWebUrl,
      remote: remoteSummary,
      knownDevices: [],
      pendingPairRequests: [],
      hasActivePairingCode: Boolean(precomputedPairCode),
      pairingCodeExpiresAt: precomputedExpiresAt,
      precomputedPairCode,
      precomputedExpiresAt,
      summary: "复制一码全包配对链接或输入 6 位连接码，即可局域网、热点与加密远程直连电脑外骨骼。",
      recentApps: [],
      savedRecipes: [],
    };
  }
  const link = mc.companionLinkState && typeof mc.companionLinkState === "object" ? mc.companionLinkState : {};
  const dev = mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : {};
  const status = String(link.status || (dev.online ? "connected" : "unpaired"));
  const statusMap = {
    connected: "已连接在线",
    reconnecting: "重连中",
    offline: "当前离线",
    unpaired: "尚未配对",
  };
  const manifest = dev.manifest && typeof dev.manifest === "object" ? dev.manifest : {};
  const formatEntry = (x) =>
    typeof x === "string"
      ? x
      : (x && typeof x === "object" ? (x.displayName || x.name || x.title || x.appName || x.app || x.id || "") : "");
  return {
    mounted: true,
    status,
    statusLabel: statusMap[status] || status,
    online: status === "connected" || Boolean(dev.online),
    deviceName: link.deviceName || dev.deviceName || manifest.name || "",
    deviceId: link.deviceId || dev.deviceId || "",
    lanListening: Boolean(mc.lanListening),
    lanPort: Number(mc.lanPort || 0),
    candidateUrls: Array.isArray(mc.candidateUrls) ? mc.candidateUrls.slice(0, 6) : [],
    hostName,
    lanUrl,
    remoteWebUrl,
    remote: remoteSummary,
    knownDevices: Array.isArray(mc.knownDevices)
      ? mc.knownDevices.slice(0, 8).map((d) => ({
          deviceId: d?.deviceId || "",
          deviceName: d?.deviceName || d?.host || d?.deviceId || "未命名手机",
          paired: Boolean(d?.paired),
          online: Boolean(d?.online),
          lastSeenAt: d?.lastSeenAt || "",
        }))
      : [],
    pendingPairRequests: Array.isArray(mc.pendingPairRequests) ? mc.pendingPairRequests.slice(0, 6) : [],
    hasActivePairingCode: Boolean(mc.hasActivePairingCode || precomputedPairCode),
    pairingCodeExpiresAt: mc.pairingCodeExpiresAt || precomputedExpiresAt,
    precomputedPairCode,
    precomputedExpiresAt,
    summary: typeof mc.companionSummary === "string" ? mc.companionSummary : "",
    recentApps: Array.isArray(manifest.recentApps) ? manifest.recentApps.map(formatEntry).filter(Boolean).slice(0, 10) : [],
    savedRecipes: Array.isArray(manifest.savedRecipes) ? manifest.savedRecipes.map(formatEntry).filter(Boolean).slice(0, 10) : [],
    remoteEnabled: Boolean(rc?.enabled),
  };
}

function summarizeVault(state, cortexCards = null) {
  const mounts = Array.isArray(state?.vault?.mounts) ? state.vault.mounts : [];
  const cards = Array.isArray(cortexCards?.cards) ? cortexCards.cards : null;
  const activeCards = cards ? cards.filter((c) => c && !c.stale) : [];
  const pendingProposals = Array.isArray(cortexCards?.pendingProposals) ? cortexCards.pendingProposals : [];
  return {
    backend: cards ? "cortex" : "wb_vault",
    count: cards ? activeCards.length : mounts.length,
    mountCount: mounts.length,
    ...(cards ? {
      cortex: {
        total: cards.length,
        activeCount: activeCards.length,
        pendingProposalCount: pendingProposals.length,
        canonCount: Array.isArray(cortexCards.canon) ? cortexCards.canon.length : 0,
        domainCount: Array.isArray(cortexCards.domains) ? cortexCards.domains.length : 0,
        playbookCount: Array.isArray(cortexCards.playbooks) ? cortexCards.playbooks.length : 0,
        archiveCount: Array.isArray(cortexCards.archive) ? cortexCards.archive.length : 0,
        cards: activeCards.slice(0, 20).map((c) => ({
          id: c.id || c.path || "",
          path: c.path || c.id || "",
          title: c.title || c.path || "未命名记忆",
          summary: c.summary || c.text || "",
          category: c.category || "domain",
          protected: Boolean(c.protected),
          stale: Boolean(c.stale),
          updatedAt: c.updatedAt || "",
        })),
      },
    } : {}),
    mounts: mounts.slice(0, 20).map((m) => ({
      id: m?.id || "",
      name: m?.name || m?.id || "",
      kind: m?.kind || "knowledge",
      summary: m?.summary || "",
      enabled: m?.enabled !== false,
      overviewFile: m?.overviewFile || "",
    })),
  };
}

async function buildUiSnapshot(opts = {}) {
  const daemon = await ensureDaemonAndRegister(opts.forceRefresh === true);
  const qs = new URLSearchParams();
  if (typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()) qs.set("workspaceDir", opts.workspaceDir.trim());
  if (typeof opts.sessionId === "string" && opts.sessionId.trim()) qs.set("sessionId", opts.sessionId.trim());
  const wsParam = qs.toString() ? `?${qs.toString()}` : "";
  const strictWorkspace = opts.strictWorkspace === true && Boolean(wsParam);

  const statePromise = strictWorkspace
    ? daemonFetch(`/state${wsParam}`, { method: "GET", timeoutMs: 4000 })
    : daemonFetch(`/state${wsParam}`, { method: "GET", timeoutMs: 4000 }).catch(() => ({}));

  const [health, caps, state, parts, mobilePass, cortexCards, surfaceState, remoteStatus, mobileHostsRes, pairUriRes, memorySync, safetyStatus, blindReviewState] = await Promise.all([
    daemonFetch("/health", { method: "GET", timeoutMs: 2000 }).catch(() => ({ ok: true, pid: daemon.pid, version: daemon.version })),
    daemonFetch("/capabilities", { method: "GET", timeoutMs: 2500 }).catch(() => ({ ok: true, connectedShells: [], effectiveCapabilities: [] })),
    statePromise,
    daemonFetch(`/parts${wsParam}`, { method: "GET", timeoutMs: 3000 }).catch(() => ([])),
    daemonFetch("/mobile/precomputed-pass", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/memory/cards", { method: "GET", timeoutMs: 3000 }).catch(() => null),
    daemonFetch(`/api/exoskeleton/surface/state${wsParam}`, { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/remote/status", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/mobile/hosts", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/mobile/pair-uri", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/memory/sync", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/safety/status", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/memory/blind-review", { method: "GET", timeoutMs: 2500 }).catch(() => null),
  ]);

  const workspaceDir = String(state?.workspaceDir || daemon.activeWorkspaceDir || resolveDefaultWorkspaceDir() || "");
  const partsList = Array.isArray(parts) ? parts : [];
  const enabledParts = partsList.filter((p) => p && p.enabled !== false && p.status !== "disabled");
  const connectedShells = Array.isArray(caps?.connectedShells) ? caps.connectedShells : [];
  const mobileHosts = Array.isArray(mobileHostsRes?.hosts) ? mobileHostsRes.hosts : [];
  const mobileSummary = summarizeMobile(state, mobilePass, remoteStatus);
  const pairUri = typeof pairUriRes?.pairUri === "string" && pairUriRes.pairUri.startsWith("exo://pair")
    ? pairUriRes.pairUri
    : "";
  if (pairUri) mobileSummary.pairUri = pairUri;
  const questions = Array.isArray(state?.questions) ? state.questions.slice(0, 8) : [];
  const pendingApprovals = Array.isArray(state?.pendingApprovals) ? state.pendingApprovals.slice(0, 8) : [];

  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    tab: typeof opts.tab === "string" && opts.tab.trim() ? opts.tab.trim() : "overview",
    daemon: {
      online: health?.ok === true,
      pid: health?.pid ?? daemon.pid ?? null,
      version: health?.version ?? daemon.version ?? SERVER_VERSION,
      uptimeSec: typeof health?.uptimeSec === "number" ? health.uptimeSec : 0,
      origin: daemon.origin,
      apiBase: daemon.apiBase,
      uiUrl: daemon.uiUrl,
      port: health?.port ?? daemon.port ?? 0,
      reused: Boolean(daemon.reused),
    },
    workspace: {
      dir: workspaceDir,
      name: workspaceDir ? basename(workspaceDir) : "默认工作区",
    },
    shells: connectedShells.map((s) => ({
      hostId: s?.hostId || "",
      hostName: s?.hostName || s?.hostId || "",
      connected: s?.connected !== false,
      capabilities: Array.isArray(s?.capabilities) ? s.capabilities : [],
      updatedAt: s?.updatedAt || "",
    })),
    effectiveCapabilities: Array.isArray(caps?.effectiveCapabilities) ? caps.effectiveCapabilities : [],
    parts: {
      total: partsList.length,
      enabled: enabledParts.length,
      items: partsList.slice(0, 24).map((p) => ({
        id: p?.id || "",
        name: p?.name || p?.id || "",
        summary: p?.summary || "",
        enabled: p?.enabled !== false && p?.status !== "disabled",
      })),
    },
    mobile: mobileSummary,
    mobileHosts,
    previews: summarizePreviews(state, daemon.origin),
    tickets: summarizeTickets(state),
    vault: summarizeVault(state, cortexCards),
    memorySync: memorySync && typeof memorySync === "object" ? memorySync : null,
    safety: safetyStatus && typeof safetyStatus === "object" ? safetyStatus : null,
    blindReview: blindReviewState && typeof blindReviewState === "object" ? blindReviewState : null,
    surface: surfaceState && typeof surfaceState === "object" ? surfaceState : null,
    questions: questions.map((q) => ({
      id: q?.id || q?.questionId || "",
      topic: q?.topic || "",
      summary: q?.summary || q?.question || "",
      options: Array.isArray(q?.options) ? q.options : [],
    })),
    pendingApprovals: pendingApprovals.map((a) => ({
      approvalId: a?.approvalId || "",
      toolName: a?.toolName || "",
      reason: a?.reason || "",
      createdAt: a?.createdAt || "",
    })),
  };
}

function okResult(text, structuredContent, extraBlocks = []) {
  return {
    content: [{ type: "text", text }, ...extraBlocks],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
  };
}

function errorResult(message, detail = {}) {
  return {
    isError: true,
    content: [{ type: "text", text: `操作未完成：${message}` }],
    structuredContent: { ok: false, error: message, ...detail },
  };
}

const TOOL_DEFINITIONS = [
  {
    name: "open_exoskeleton",
    title: "外骨骼",
    description:
      "在右侧面板或左侧全局视图打开/刷新外骨骼工作台，查看本地独立中枢状态、已连接宿主、手机 ShellMind 实况、近期预览与本地资料库。所有参数均可选，支持零参 {} 直接打开。",
    inputSchema: {
      type: "object",
      properties: {
        tab: {
          type: "string",
          enum: ["overview", "mobile", "previews", "vault"],
          description: "可选：初始聚焦标签（overview 总览 / mobile 手机 / previews 预览 / vault 资料库）。",
        },
        workspaceDir: {
          type: "string",
          description: "可选：指定查看的工作区绝对路径。",
        },
      },
      additionalProperties: false,
    },
    _meta: {
      ui: { resourceUri: PANEL_URI },
      "com.google.antigravity/ui": {
        entrypoints: [
          { type: "aux_pane", title: "外骨骼", hideFloatingComposer: true },
          { type: "global", title: "外骨骼" },
        ],
      },
    },
  },
  {
    name: "exo_memory",
    title: "我的记忆与本地资料库",
    description:
      "直连本机无向量三轨记忆与偏好分层引擎：支持盲审与多扩词混合搜索(search)、只读历史钻取(probe)、按行精读(read)、目录树(tree)、增量演进/提案(propose)、标过时归档(mark_stale)、长期偏好可查可撤回(save_preference/list_preferences/revoke_preference)、单次任务事实隔离(save_ephemeral)与「照上次的来」安全复现(recall_recipe)、上下文减脂/切窗(hygiene/handoff)及换机同步(sync)，并兼容旧 catalog/save。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["search", "probe", "read", "tree", "propose", "mark_stale", "save_preference", "list_preferences", "revoke_preference", "save_ephemeral", "recall_recipe", "sync", "hygiene", "handoff", "catalog", "save"],
          description:
            "操作类型：search（三轨搜索返线索卡，支持 blindReview）| probe（隔离只读历史钻取并返回精确 sourceRef）| read（强制行号区间精读）| tree（浏览结构与时间目录树）| propose（增量演进正面认知或提交 canon 提案）| mark_stale（显式标过时移入 archive）| save_preference/list_preferences/revoke_preference（长期偏好可查可改可撤回）| save_ephemeral（单次任务事实隔离存储）| recall_recipe（按「照上次的来」安全继承偏好并列出必重核单次事实）| sync（配置/查看/推送/换机恢复记忆同步）| hygiene（4阶上下文减脂）| handoff（生成洁净切窗包）| catalog/save（兼容旧资料库操作）。",
        },
        since: { type: "string", description: "可选：历史钻取起始时间（ISO 或 YYYY-MM-DD，op=probe 时使用）。" },
        until: { type: "string", description: "可选：历史钻取结束时间（ISO 或 YYYY-MM-DD，op=probe 时使用）。" },
        project: { type: "string", description: "可选：按项目名/路径关键词筛选（op=probe 时使用）。" },
        maxHits: { type: "number", description: "可选：历史钻取最大命中数（op=probe 时使用，默认 12）。" },
        blindReview: { type: "boolean", description: "可选：单次开启洁净盲审模式（屏蔽 playbooks/ 与 tape/，仅保留 canon/ 与白名单）。" },
        whitelist: {
          type: "array",
          items: { type: "string" },
          description: "可选：洁净盲审模式下额外放行的文档路径白名单。",
        },
        syncAction: {
          type: "string",
          enum: ["status", "configure", "sync", "restore"],
          description: "op=sync 时的同步子动作：status（查看状态，默认）| configure（绑定本地同步目录或私有 Git）| sync（立即同步/推送）| restore（新机拉取复活）。",
        },
        syncMode: {
          type: "string",
          enum: ["local-dir", "git"],
          description: "op=sync 且 syncAction=configure|restore 时的同步模式：local-dir 或 git。",
        },
        targetDir: { type: "string", description: "op=sync（local-dir 模式）时的目标同步目录路径。" },
        remoteUrl: { type: "string", description: "op=sync（git 模式）时的私有 Git 远端地址。" },
        branch: { type: "string", description: "op=sync（git 模式）时的分支名，默认 main。" },
        message: { type: "string", description: "op=sync 推送时的可选提交备注。" },
        query: { type: "string", description: "检索关键词（op=search 或 tree 筛选时使用）。" },
        queries: {
          type: "array",
          items: { type: "string" },
          description: "可选：并联多组同义/概念扩词（op=search 时一次召回多路结果）。",
        },
        domain: { type: "string", description: "可选：按域过滤（如 chemistry / exoskeleton）。" },
        includeArchive: { type: "boolean", description: "可选：是否纳入 archive/ 历史归档通道，默认 false。" },
        includeTape: { type: "boolean", description: "可选：是否联合检索 tape/ 原始事实流，默认 true。" },
        envFingerprint: { type: "string", description: "可选：当前环境指纹（op=search 用于剧本硬失效降权；op=propose 用于记录适用环境）。" },
        mountId: { type: "string", description: "可选：旧资料库挂载 ID（如 builtin.memory，仅在兼容外部资料库或旧中枢降级时使用）。" },
        path: { type: "string", description: "文档相对路径或带行号定位符（如 cortex/domains/exoskeleton.md 或 tape/blobs/xxx.txt）。" },
        lineStart: { type: "number", description: "起始行号（op=read 时可选，默认 1）。" },
        lineEnd: { type: "number", description: "结束行号（op=read 时可选，默认最多读 120 行）。" },
        content: { type: "string", description: "要保存或追加的正文（op=propose / save 时使用）。" },
        mode: {
          type: "string",
          enum: ["upsert", "append", "patch", "archive"],
          description: "演进模式（op=propose 时可选，默认 upsert；patch 需配合 oldText/newText）。",
        },
        oldText: { type: "string", description: "局部替换原文片段（op=propose 且 mode=patch 时必填）。" },
        newText: { type: "string", description: "局部替换新片段（op=propose 且 mode=patch 时使用）。" },
        reason: { type: "string", description: "演进或标过时原因说明（op=propose / mark_stale）。" },
        supersededBy: { type: "string", description: "取代的新文档路径（op=mark_stale 时可选）。" },
        actor: { type: "string", description: "操作主体标识（如 agent / human，canon/ 仅允许 human 显式确认覆写）。" },
        confirmed: { type: "boolean", description: "是否经人类显式确认（canon/ 写入门控）。" },
        title: { type: "string", description: "op=save_preference 时的偏好标题（可省略，自动取 rule 前 24 字并防重复）。" },
        rule: { type: "string", description: "op=save_preference 时的单条长期偏好规则（支持极简 1 字段直传）。" },
        rules: { type: "array", items: { type: "string" }, description: "op=save_preference 时的多条长期偏好规则列表。" },
        appliesTo: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "op=save_preference 时的适用范围（默认全局 *）。" },
        includeInactive: { type: "boolean", description: "op=list_preferences 时是否包含已撤回偏好。" },
        id: { type: "string", description: "op=save_preference / revoke_preference 时的偏好 ID。" },
        preferenceId: { type: "string", description: "id 的别名（op=revoke_preference）。" },
        taskId: { type: "string", description: "op=save_ephemeral 时的单次任务编号。" },
        facts: { type: "object", additionalProperties: true, description: "op=save_ephemeral 时的单次任务临时事实对象。" },
        messages: { type: "array", items: { type: "object", additionalProperties: true }, description: "op=hygiene 时的对话消息列表。" },
        keepRecentTurns: { type: "integer", description: "op=hygiene 时保留的最近轮次数量。" },
        goal: { type: "string", description: "op=handoff 时的洁净切窗目标。" },
        invariants: { type: "array", items: { type: "string" }, description: "op=hygiene / handoff 时的不可违反约束列表。" },
        confirmedFacts: { type: "array", items: { type: "string" }, description: "op=handoff 时的已核实事实列表。" },
        nextActions: { type: "array", items: { type: "string" }, description: "op=handoff 时的下一步行动列表。" },
        topic: { type: "string", description: "写入经验日志或事件流的主题（op=save 且未指定 path 时使用）。" },
        summary: { type: "string", description: "写入经验日志或事件流的内容（op=save 且未指定 path 时使用）。" },
        tags: { type: "array", items: { type: "string" }, description: "可选标签数组。" },
        scope: { type: "string", enum: ["longterm", "transient"], description: "可选：旧版日志范围。" },
        topK: { type: "number", description: "最多返回条数（op=search 时可选，默认 10）。" },
        maxChars: { type: "number", description: "精读字符上限（op=read 时可选，默认 8000）。" },
        sourceGroup: { type: "string", description: "按旧知识源 ID 过滤（降级 wb_vault 时使用）。" },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_exec",
    title: "外骨骼执行、项目续接与手机直连",
    description:
      "直连本地外骨骼中枢：读取项目实时状态(state)、单项目现场一键恢复(project_resume，严格单项目隔离)、改前无损备份快照与一键撤回(undo)、成品文件人类手改防覆盖守卫(artifact_track/artifact_check/artifact_write)、管理预览(preview，支持直传 html/content 1步落盘并自动切换)、列出电脑允许目录近期文件(list_files)以及操控手机 ShellMind（查状态 mobile_status、6 位配对码 mobile_pair、USB 免 Wi-Fi 激活后台副屏 usb_ignite、后台副屏 mobile 的 bg_open/bg_search/bg_scroll_collect/bg_snapshot/bg_act_batch/bg_close 等）。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["mobile", "mobile_status", "mobile_pair", "usb_ignite", "list_files", "preview", "undo", "state", "project_resume", "artifact_track", "artifact_check", "artifact_write"],
          description:
            "操作类型：mobile_status（查在线手机与连接实况）| mobile_pair（生成 6 位配对码或处理配对）| usb_ignite（插电脑 USB 线时免 Wi-Fi 一键激活手机后台副屏）| list_files（列出电脑允许目录下近期图片、PDF、文档与表格供手机查看）| mobile（操控手机后台副屏）| preview（查看/登记/切换/验收预览，支持直传 html/content 1步直出）| undo（查看可撤回列表、普通文件夹改前备份 snapshot 或一键撤回 revert）| state（读中枢精简状态）| project_resume（一键恢复单项目现场：目标/上次决定/未决问题/活跃偏好/可用成品/下一步，绝不串项目）| artifact_track/artifact_check/artifact_write（登记、核对及保存已登记文本，冲突时保留手改）。",
        },
        undoOp: {
          type: "string",
          enum: ["list", "snapshot", "revert"],
          description: "op=undo 时的子动作：list（查看可撤回快照/提交，默认）| snapshot（改前留底快照）| revert（无损撤回）。",
        },
        snapshotId: { type: "string", description: "op=undo 且 undoOp=revert 时可选指定的本地快照 ID。" },
        note: { type: "string", description: "op=undo 且 undoOp=snapshot 时的可选备注标签。" },
        hash: { type: "string", description: "op=undo 且 undoOp=revert 时可选指定的 Git 提交哈希。" },
        mode: { type: "string", description: "op=undo 且 undoOp=revert 时的撤回模式（local_snapshot / worktree_dirty / commit_revert）。" },
        files: { type: "array", items: { type: "string" }, description: "op=undo 且 undoOp=snapshot 时一次备份多个文件相对路径。" },
        serial: { type: "string", description: "可选：op=usb_ignite 时指定 USB 设备序列号。" },
        enableTcpip5555: { type: "boolean", description: "可选：op=usb_ignite 时是否先开启 tcpip 5555（默认 true）。" },
        limit: { type: "number", description: "可选：op=list_files 时返回的最大条数。" },
        mobileOp: {
          type: "string",
          description:
            "op=mobile 时的手机动作：bg_open / bg_search / bg_scroll_collect / bg_snapshot / bg_act_batch / bg_close / bg_catalog / bg_handoff_human / bg_recipe / delegate_errand（同时兼容 mobile_* 标准名）。",
        },
        app: { type: "string", description: "可选：目标手机应用名称（如 小红书 / 微信 / 美团）。" },
        packageName: { type: "string", description: "可选：目标应用包名。" },
        query: { type: "string", description: "可选：搜索词或目标任务描述（bg_search / bg_scroll_collect / delegate_errand）。" },
        maxPages: { type: "number", description: "可选：翻页采集最大页数（bg_scroll_collect）。" },
        stopKeywords: {
          type: "array",
          items: { type: "string" },
          description: "可选：翻页采集命中即停止的关键词列表（bg_scroll_collect）。",
        },
        goal: { type: "string", description: "可选：外勤任务目标描述（delegate_errand）。" },
        steps: {
          type: "array",
          items: { type: "object", additionalProperties: true },
          description: "可选：批量 UI 操作步骤（bg_act_batch）。",
        },
        recipeId: { type: "string", description: "可选：经验配方 ID（bg_recipe）。" },
        reason: { type: "string", description: "可选：交由机主接管的原因说明（bg_handoff_human）。" },
        includeScreenshot: { type: "boolean", description: "可选：要求回传手机画面截图。" },
        registerPreview: { type: "boolean", description: "可选：把手机截图同步登记到预览。" },
        previewLabel: { type: "string", description: "可选：登记预览时的中文标签。" },
        timeoutMs: { type: "number", description: "可选：等待手机回传超时毫秒（默认 25000，上限 45000）。" },
        pairAction: {
          type: "string",
          enum: ["code", "list", "approve", "reject", "ticket", "discover"],
          description: "op=mobile_pair 时的子动作，默认 code（生成 6 位配对码）。",
        },
        requestId: { type:"string", description:"保存请求号，或手机配对审批的原请求号。" },
        expectedVersion: { type:"string",description:"原先核对的 currentVersionId。artifact_write 必填，artifact_check 可选。" },
        expectedSha256:{type:"string",description:"原先核对的完整 currentSha256。artifact_write 必填，artifact_check 可选。"},
        content:{type:"string",description:"artifact_write 的完整 UTF-8 正文，最多 1 MiB。冲突时先回读合并，禁止直接改用新基线覆盖。"},
        previewOp: {
          type: "string",
          enum: ["list", "register", "switch", "approve"],
          description: "op=preview 时的子动作，默认 list。",
        },
        html: { type: "string", description: "op=preview 且 previewOp=register 时可直接传入完整 HTML 字符串（<=512KB），自动落盘到 .workbench/preview/quick-*.html 并默认切换返回预览 URL。" },
        autoSwitch: { type: "boolean", description: "op=preview 且 previewOp=register 直传 html/content 时是否自动切换为当前预览，默认 true。" },
        filePath: { type: "string", description: "成品登记、核对与保存、或 op=undo(snapshot) 使用普通项目文件的相对路径；预览登记可传待预览文件或图集目录。" },
        versionId: { type: "string", description: "预览版本 ID（previewOp=register 时可省略自动生成；switch|approve 时必填）。" },
        label: { type: "string", description: "预览标题标签（previewOp=register）。" },
        kind: { type: "string", enum: ["web", "images", "markdown", "table"], description: "可选预览类型。" },
        items: { type: "array", items: { type: "object", additionalProperties: true }, description: "可选多图预览列表。" },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
        sessionId: { type: "string", description: "可选：指定会话 ID。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_bus",
    title: "外骨骼总线、全知目录、跨软件会话与治理边界",
    description:
      "读取 Agent 全知自描述目录与本机实时全景(manifest，紧凑 <6KB，一次掌握能力、意图映射、完整个人偏好与在线宿主/模型/策略/撤回状态)、本机软件/项目/插件资产盘点卡(assets，默认紧凑，可选 refresh=true 重扫)、中枢健康状态(status)、能力明细(capabilities)与整机可借能力地图(directory)，跨宿主借力(borrow)，列出全机在线 AI 会话并定向发消息、拉取完整原文或显式签收(sessions 默认紧凑 <4KB / send_session / session_status / read_delivery / ack_delivery)，一键生成给外部 AI 查 bug 的去噪脱敏改动交接包与发送完工交接卡(handoff_pack/handoff_ready)，公网 E2EE 电脑反控手机双向中转与 frp 隧道状态(mobile_relay/frp_status)，按需读取各工作区客观状态快照(overview，供汇总时调用)，待决项稍后再看(snooze_question)，读写调度规则/专注时段与不额外花钱边界(policies/set_policy/check_policy/notify_policy/quiet_digest)，以及读写共享时间线(sync/timeline)和非侵入跨会话交接便笺(handoff/inbox/ack_handoff)。只留便笺用 tryLiveWake=false。发件人用 handoff_status 加 noteId 或 idempotencyKey 只读回执，无需重提正文。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["manifest", "assets", "status", "capabilities", "directory", "borrow", "sessions", "send_session", "session_status", "read_delivery", "ack_delivery", "handoff_pack", "handoff_ready", "mobile_relay", "frp_status", "overview", "snooze_question", "policies", "set_policy", "check_policy", "notify_policy", "quiet_digest", "sync", "timeline", "handoff", "handoff_status", "inbox", "ack_handoff"],
          description:
            "操作类型：manifest（Agent 全知自描述目录：默认精简 <6KB，含完整活跃偏好与本机实时快照）| assets（查询或 refresh=true 刷新本机 AI 软件、项目与插件资产盘点卡，默认紧凑）| status（中枢与宿主汇总）| capabilities（能力协商明细）| directory（整机可借能力地图与生态补齐指引）| borrow（向其他在线宿主或本地工具薄桥借力）| sessions（列出全机各 AI 软件真实在线会话与可用模型清单，默认紧凑 <4KB，传 full=true 返回完整版）| send_session（给其他 AI 软件的指定既有会话或新建会话真发消息、可选指定模型与等待回复）| session_status（查询跨会话消息送达状态或对话运行态）| read_delivery（按 deliveryId 读取完整跨软件原文，或查指定宿主未签收指针）| ack_delivery（提交跨软件投递显式签收证据：acknowledged/in_progress/done）| handoff_pack（一键生成去噪脱敏、可直接粘给外部 AI 查 bug 的改动交接包）| handoff_ready（发出大阶段完工可交接信号推送至桌面浮岛，或查/消解待交接项）| mobile_relay（经公网 E2EE 通道查手机在线态或下发实时反控指令）| frp_status（只读查公网 frp 隧道状态）| overview（按需读取各工作区当前客观状态快照，供 AI 需要汇总时调用）| snooze_question（将待决问题标记为稍后再看，不改优先级不关闭）| policies/set_policy/check_policy/notify_policy/quiet_digest（可查可改可撤回的调度规则、专注时段与不额外花钱边界）| sync（发送跨代理同步消息）| timeline（读取近期时间线、待裁决事项与未签收便笺）| handoff（发送非侵入式交接便笺）| inbox（读取未签收交接便笺）| ack_handoff（签收交接便笺）。",
        },
        capability: { type: "string", description: "op=borrow 时要借用的能力标识（如 host.delegate、desktop.cua 或本地工具薄桥能力 ID）。" },
        targetHostId: { type: "string", description: "op=borrow / send_session / sessions 时可选指定目标宿主 ID（如 dsh / antigravity 或已注册薄桥）。" },
        hostId: { type: "string", description: "op=sessions / session_status / read_delivery 时的宿主标识过滤。" },
        mode: { type: "string", enum: ["existing", "new", "auto"], description: "op=send_session 时投递模式：existing（发往指定既有会话）| new（拉起新会话立即执行）| auto。" },
        wake: { type: "string", enum: ["existing", "queue"], description: "send_session 发往反重力已有会话时可选。queue 仅留信，existing 经授权用目标会话 UUID 和稳定的 idempotencyKey 请求提示。受理后按原编号核对签收。" },
        model: { type: "string", description: "op=send_session 且 mode=new 时可选指定目标宿主的模型（如 flash / deepseek-chat / pro）。" },
        provider: { type: "string", description: "op=send_session 时可选指定模型提供方。" },
        projectId: { type: "string", description: "op=send_session 发往 Antigravity 新会话时可选指定项目 ID。" },
        waitForReply: { type: "boolean", description: "op=send_session 时是否等待目标会话返回真实回复。" },
        deliveryId: { type: "string", description: "op=session_status / read_delivery / ack_delivery 时要查询或签收的跨会话投递编号。" },
        forHost: { type: "string", description: "read_delivery 的收件或发件宿主筛选，默认 antigravity。" },
        forSessionId: { type: "string", description: "与 forHost 匹配同一侧的会话。默认按宿主提供的当前会话查未签收指针，按 deliveryId 也可读已签收的原件。" },
        status: { type: "string", enum: ["acknowledged", "in_progress", "done"], description: "op=ack_delivery 时的签收状态。" },
        summary: { type: "string", description: "op=ack_delivery 时的简短签收摘要。" },
        evidence: { type: "string", description: "op=ack_delivery 时的简短签收证据说明。" },
        messageSha256: { type: "string", description: "op=ack_delivery 时可选附带的正文 SHA-256 校验值。" },
        conversationId: { type: "string", description: "op=send_session / session_status 时目标对话 ID（与 sessionId 等价）。" },
        tryLiveWake: { type: "boolean", description: "handoff 默认尝试直达指定原会话。只留便笺、不唤醒时务必设为 false。" },
        targetWorkspaceDir: { type: "string", description: "op=handoff 时目标项目工作区路径（绝不改动该目录内任何源码或蓝图文件）。" },
        targetSessionId: { type: "string", description: "send_session、session_status、handoff 的目标会话，不用填写发件会话。" },
        title: { type: "string", description: "op=handoff 时便笺标题。" },
        attachments: { type: "array", items: { type: "string" }, description: "op=handoff 时可选附带的只读参考文件路径列表。" },
        idempotencyKey: { type: "string", description: "send_session 和 handoff 的稳定请求号。重试沿用原编号、目标与原文。" },
        noteId: { type: "string", description: "op=inbox 时指定要核对的原便笺，列表不记打开。ack_handoff 须带原便笺 ID。" },
        reply: { type: "string", description: "op=ack_handoff 时可选简短签收回执。" },
        task: { type: "string", description: "op=borrow 且为宿主委托（command 模式）时必填的任务说明，或 rpc 模式的可选补充说明。" },
        action: { type: "string", description: "op=borrow 且目标为本地工具薄桥（rpc 模式）时的动作名（默认 run）。" },
        args: { type: "object", additionalProperties: true, description: "op=borrow 且为 rpc 模式时的结构化参数。" },
        dryRun: { type: "boolean", description: "op=borrow 时设为 true 仅预检命中目标，不真正发起调用。" },
        idempotent: { type: "boolean", description: "op=borrow 时标记是否为只读/可安全重放操作（默认 false，遇超时/断连返回 retrySafe=false 禁止自动重放）。" },
        timeoutMs: { type: "number", description: "op=borrow 时的可选超时毫秒（默认 15000，上限 45000）。" },
        to: { type: "string", description: "op=sync 时接收者，如 @coordinator / @human / broadcast。" },
        topic: { type: "string", description: "op=sync 时的简短主题键。" },
        message: { type: "string", description: "op=sync 时的同步正文。" },
        ticketId: { type: "string", description: "可选：关联工单号。" },
        urgent: { type: "boolean", description: "可选：是否紧急提醒。" },
        needDecision: { type: "boolean", description: "可选：是否登记为待拍板问题。" },
        options: { type: "array", items: { type: "string" }, description: "可选：供拍板选择的候选方案。" },
        focus: { type: "string", description: "op=handoff_pack 时的关注重点说明。" },
        maxDiffLines: { type: "number", description: "op=handoff_pack 时的 diff 最大行数。" },
        projectName: { type: "string", description: "op=handoff_pack / handoff_ready 时的项目显示名。" },
        handoffId: { type: "string", description: "op=handoff_ready 且 ack=true 时的待交接编号。" },
        summaryLines: { type: "array", items: { type: "string" }, description: "op=handoff_ready 时的完工要点列表。" },
        changedFilesCount: { type: "number", description: "op=handoff_ready 时的改动文件数。" },
        testSummary: { type: "string", description: "op=handoff_ready 时的测试验证结论。" },
        ack: { type: "boolean", description: "op=handoff_ready 时传 true 消解已读交接项。" },
        deviceId: { type: "string", description: "op=mobile_relay 时的目标手机设备 ID。" },
        commandType: { type: "string", description: "op=mobile_relay 时的反控指令类型。" },
        payload: { type: "object", additionalProperties: true, description: "op=mobile_relay 时的指令参数对象。" },
        waitForResult: { type: "boolean", description: "op=mobile_relay 时是否等待手机回执。" },
        questionId: { type: "string", description: "op=snooze_question / notify_policy 时的待拍板编号。" },
        snoozed: { type: "boolean", description: "op=snooze_question 时设为 true 暂收、false 恢复提醒。" },
        until: { type: "string", description: "op=snooze_question 时的暂收截止 ISO 时间（untilIso 别名）。" },
        untilIso: { type: "string", description: "op=snooze_question 时的暂收截止 ISO 时间。" },
        policy: { type: "object", additionalProperties: true, description: "op=set_policy 时的策略配置对象。" },
        rule: { type: "object", additionalProperties: true, description: "op=set_policy 时的单条调度规则对象。" },
        ruleId: { type: "string", description: "op=set_policy 时的规则 ID。" },
        quietWindow: { type: "object", additionalProperties: true, description: "op=set_policy 时的专注免打扰时段配置。" },
        resourceBounds: { type: "object", additionalProperties: true, description: "op=set_policy 时的不额外花钱/外发确认边界。" },
        project: { type: "string", description: "op=check_policy / notify_policy 时的项目名。" },
        extraCost: { type: "boolean", description: "op=check_policy 时是否产生额外费用。" },
        priceUnknown: { type: "boolean", description: "op=check_policy 时费用是否未知。" },
        isExternalShare: { type: "boolean", description: "op=check_policy 时是否对外共享资料。" },
        modelUnavailable: { type: "boolean", description: "op=check_policy 时指定模型是否不可用。" },
        fallbackModel: { type: "string", description: "op=check_policy 时的备选模型。" },
        kind: { type: "string", description: "op=notify_policy 时的提醒类型。" },
        consume: { type: "boolean", description: "op=quiet_digest 时是否消费清空暂存提醒。" },
        includeAcked: { type: "boolean", description: "op=inbox / read_delivery / handoff_ready 时是否包含已签收项。" },
        markRead: { type: "boolean", description: "op=inbox 时是否标记已读。" },
        refresh: { type: "boolean", description: "op=assets 时传 true 触发实时重新盘点。" },
        workspaceDir: { type: "string", description: "指定项目时传实际绝对目录。查询投递不根据插件目录或当前目录推断项目。" },
        sessionId: { type: "string", description: "send_session、session_status 的目标会话，read_delivery 的会话筛选。ack_delivery 的签收身份由宿主提供。" },
        full: { type: "boolean", description: "op=manifest / sessions / assets 时默认返回紧凑摘要，传 true 返回完整全量数据。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_organ",
    title: "外骨骼零件、跨端协作、蓝图验收与扩展插槽",
    description:
      "项目来信用 op=call, organId=project-team, action=inbox, workspaceDir 放顶层，args.deliveryId 查单条原文，不传编号列指针。签收用 action=ack，args 带 deliveryId 和 summary。列出零件/扩展与内置诚实成熟度清单(list)、调用公共跨端协作器官 project-team（方向换版/对齐/协商/认领/inbox/ack/finding/交付含invite与preview/接班resume与handoverSummary/独立复验，由反重力薄壳固定 actor=antigravity 与可信环境 sessionId，拒绝冒名并原样透传）、内核工具(wb_plan 含只读目录 toc、1 步写方案配预览 quick 与批注 annotate 需传 text / wb_ticket / wb_submit / wb_review)、热插拔器官(workflow-loop 支持 help / war-room / adaptive-swarm)及第三方本地工具(call)、按需显示或固定界面模块与任务进度(assemble/pin/surface_state)、并发跨宿主盲审调度与零外发安全预检(review_dispatch，支持 dryRun=true)及防同模型反回音壁对照与定案(review_compare，支持 action=resolve)、热插拔注册或卸载自定义视图/工具扩展(extensions/register_extension/unregister_extension)以及读取宿主自适配契约(adapter_spec)。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["list", "call", "adapter_spec", "assemble", "pin", "surface_state", "review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension"],
          description:
            "操作类型：call（安全调用已挂载扩展器官、外部扩展工具或总线能力）| assemble（显示或收起功能面板并更新任务进度）| pin（固定或取消固定界面模块）| surface_state（查询当前显示的功能面板与任务进度）| review_dispatch（并发向至少 2 个独立宿主模型或扩展器官发盲审并自动反回音壁对照，支持 dryRun=true 零外发预检）| review_compare（记录、查看或传 action=resolve 定案防同模型演双簧的多方独立复核分歧对照）| extensions/register_extension/unregister_extension（查询/热插拔注册/卸载任意自定义可视化视图或本地 RPC 工具扩展）| list（列出已挂载零件、扩展与内置成熟度声明）| adapter_spec（读取宿主自适配契约）。",
        },
        sessionId: { type: "string", description: "project-team 的原会话身份由宿主提供，不要手填。若仅有宿主身份，先用 status 查询 projectAccess.client。" },
        organId: { type: "string", description: "op=call 时目标扩展器官 ID、内核工具名或总线能力 ID。" },
        action: { type: "string", description: "op=call 时的子动作，或 op=review_compare 时传 resolve 定案。project-team 的 artifact_track、artifact_check、artifact_write 均需在 args 带最新 directionRef，保存需用原版本和摘要。先看 help。" },
        args: { type: "object", additionalProperties: true, description: "业务字段放 args。project-team 的 workspaceDir、action 放顶层。入群用 align，room_send 用 text 与 requestId，点名另将 room_history 里的完整 address 放入 notify.recipients 数组并设 notify.mode=insert。兼容旧 payload，和 args 二选一。" },
        payload: { type: "object", additionalProperties: true, description: "向下兼容别名：等同于 args。" },
        task: { type: "string", description: "op=call 走总线借力时的可选任务说明。" },
        topic: { type: "string", description: "op=review_compare / review_dispatch 时的复核主题，或 wb_plan 草稿主题。" },
        compareId: { type: "string", description: "op=review_compare 且 action=resolve 时必填的复核记录编号。" },
        choice: { type: "string", enum: ["adopt_a", "adopt_b", "accept_partial", "merge_compromise", "request_more_evidence", "dismiss", "retry"], description: "op=review_compare 且 action=resolve 时的定案选项。" },
        note: { type: "string", description: "op=review_compare 且 action=resolve 时的可选定案说明。" },
        dryRun: { type: "boolean", description: "op=review_dispatch 时传 true 仅做参数、目标在线态与模型匹配安全预检，绝不发起任何外部会话创建或真实消息投递。" },
        reviews: {
          type: "array",
          items: { type: "object", additionalProperties: true },
          description: "op=review_compare 时的多方独立复核列表。",
        },
        targets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              hostId: { type: "string", description: "目标宿主 ID（如 dsh / antigravity / codex）。" },
              organId: { type: "string", description: "或目标扩展器官 ID。" },
              model: { type: "string", description: "可选指定模型 ID。" },
              provider: { type: "string", description: "可选指定模型提供方（避免同名模型歧义）。" },
              reviewerId: { type: "string", description: "可选评审员自定义标识。" },
              mode: { type: "string", enum: ["new", "existing", "auto"] },
              action: { type: "string" },
            },
            additionalProperties: true,
          },
          description: "op=review_dispatch 时的独立评审目标列表（至少 2 个，元素含 hostId/organId/model/provider）。",
        },
        prompt: { type: "string", description: "op=review_dispatch 时的审阅任务提示。" },
        content: { type: "string", description: "op=review_dispatch 时的待审正文，或 wb_plan 平铺传参时的章节正文。" },
        title: { type: "string", description: "wb_plan 顶层平铺传参时的方案/章节标题。" },
        summary: { type: "string", description: "wb_plan 顶层平铺传参时的摘要或草稿内容。" },
        text: { type: "string", description: "wb_plan(action=annotate) 时的批注正文（请传 text 字段）。" },
        sectionId: { type: "string", description: "wb_plan(quick/commit) 时的章节 ID。" },
        previewBindings: {
          anyOf: [
            { type: "object", additionalProperties: true },
            { type: "array", items: { type: "object", additionalProperties: true } },
          ],
          description: "可选：op=review_compare 顶层预览绑定（支持对象如 { A: 'verA', B: 'verB' } 或数组 [{ label, versionId }]）。",
        },
        previewHtml: { type: "string", description: "wb_plan(quick) 顶层平铺传参时的完整 HTML 预览字符串（<=512KB）。" },
        previewLabel: { type: "string", description: "wb_plan(quick) 顶层平铺传参时的预览标题。" },
        draftNote: { type: "string", description: "wb_plan(quick) 顶层平铺传参时的可选待定草稿备注。" },
        autoShow: { type: "boolean", description: "wb_plan(quick) 顶层平铺传参时是否自动展开蓝图与预览面板，默认 true。" },
        artifactPaths: { type: "array", items: { type: "string" }, description: "op=review_dispatch 时的待审成品文件路径。" },
        fields: { type: "array", items: { type: "string" }, description: "op=review_dispatch 时要求各评审对齐的字段清单。" },
        requireIndependentModels: { type: "boolean", description: "op=review_dispatch 时是否强制异构独立模型。" },
        id: { type: "string", description: "op=register_extension / unregister_extension 时的扩展 ID，或 wb_plan 章节 ID。" },
        name: { type: "string", description: "op=register_extension 时的扩展显示名称。" },
        slot: { type: "string", enum: ["view", "organ", "tool", "panel_widget"], description: "op=extensions / register_extension 时的插槽类型。" },
        url: { type: "string", description: "op=register_extension 且 slot=view|panel_widget 时的本机回环视图 URL。" },
        endpoint: { type: "string", description: "op=register_extension 且 slot=organ|tool 时的本机回环 RPC 端点。" },
        replaces: { type: "string", description: "op=register_extension 且 slot=view 时可声明替代的内置视图（如 preview）。" },
        persist: { type: "boolean", description: "op=register_extension 时是否持久化落盘。" },
        capabilities: { type: "array", items: { type: "string" }, description: "op=register_extension 时的能力标识列表。" },
        includeBuiltin: { type: "boolean", description: "op=extensions 时传 true 返回完整内置成熟度清单（默认紧凑不重复输出）。" },
        idempotent: { type: "boolean", description: "op=call 时标记是否为只读幂等操作（默认 false）。" },
        timeoutMs: { type: "number", description: "op=call 时的可选超时毫秒。" },
        moduleId: { type: "string", description: "op=pin 时要固定或取消固定的界面模块 ID。" },
        pinned: { type: "boolean", description: "op=pin 时设为 true 固定、false 取消固定。" },
        pin: {
          anyOf: [
            { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } },
            { type: "array", items: { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } } },
          ],
          description: "op=assemble 时可选顺带固定或取消固定界面模块。",
        },
        modules: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet", "blueprint", "decision", "rooms", "assets"] },
          description: "op=assemble 时要显示的功能 ID 列表（glass 任务进度 / mobile 连接手机 / memory 我的记忆 / preview 预览 / undo 撤销修改 / fleet 任务协作图 / blueprint 项目方案 / decision 方案对比 / rooms 多 AI 群聊 / assets 本机软件与项目）。",
        },
        dismiss: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet", "blueprint", "decision", "rooms", "assets"] },
          description: "op=assemble 时要收起的临时功能 ID 列表（支持上述全部 10 个功能 ID；已由用户固定的功能不会被 Agent 强制收起）。",
        },
        customCards: {
          type: "array",
          items: { type: "object" },
          description: "op=assemble 时由高权限 Agent 按当前情景直接编排并推到用户手边的任意情景卡片（含 title/summary/badge/tone/needHuman/evidence/artifactPath/actions）。",
        },
        dismissCards: {
          type: "array",
          items: { type: "string" },
          description: "op=assemble 时要收起的自定义情景卡片 ID 列表。",
        },
        reason: { type: "string", description: "本次显示或更新原因说明（面向用户的简短中文）。" },
        trigger: { type: "string", enum: ["agent", "auto", "human"], description: "触发来源，默认 agent。" },
        goal: { type: "string", description: "任务进度：当前长任务标题。" },
        attentionState: {
          type: "string",
          enum: ["idle", "hands_off", "need_human", "stalled", "done"],
          description: "任务进度：当前提示状态（idle / hands_off / need_human / stalled / done）。",
        },
        attentionText: { type: "string", description: "任务进度：自定义简短中文状态说明。" },
        lastActionSummary: { type: "string", description: "任务进度：几秒前刚完成的真实动作摘要（支持单独传入做增量热更新）。" },
        stepUpdate: {
          type: "object",
          properties: {
            title: { type: "string" },
            status: { type: "string", enum: ["done", "in_progress", "pending"] },
            detail: { type: "string" },
            elapsedSec: { type: "number" },
          },
          required: ["title", "status"],
          description: "op=assemble 时按 title 原地增量更新或追加单步任务进度，无需重传整张 steps 数组。",
        },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              title: { type: "string" },
              status: { type: "string", enum: ["done", "in_progress", "pending"] },
              detail: { type: "string" },
              elapsedSec: { type: "number" },
            },
            required: ["title", "status"],
          },
          description: "任务进度：3–5 个大阶段进度列表。",
        },
        lanes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              name: { type: "string" },
              status: { type: "string", enum: ["running", "done", "waiting", "stalled"] },
              step: { type: "string" },
              lastActionAt: { type: "string" },
            },
            required: ["name", "status"],
          },
          description: "任务进度：多路并行分路状态。",
        },
        artifacts: {
          type: "array",
          items: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["file", "test", "preview"] },
              label: { type: "string" },
              detail: { type: "string" },
              path: { type: "string" },
            },
            required: ["kind", "label"],
          },
          description: "任务进度：刚产出的真实半成品痕迹（文件/测试/预览）。",
        },
        taskGlass: { type: "object", description: "可选：嵌套形式的 taskGlass 对象。", additionalProperties: true },
        workspaceDir: { type: "string", description: "可选：指定工作区目录。" },
        sessionId: { type: "string", description: "可选：指定会话 ID。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_app_rpc",
    title: "Exoskeleton UI Bridge",
    description: "App-only server RPC used by ui://exoskeleton/panel.html to forward allowlisted local daemon HTTP calls and read live daemon state without cross-origin iframe fetch.",
    inputSchema: {
      type: "object",
      properties: {
        action: {
          type: "string",
          enum: [
            "daemon_http",
            "snapshot",
            "ensure_daemon",
            "mobile_pair_code",
            "mobile_pair_uri",
            "mobile_tunnel",
            "mobile_pair_decide",
            "mobile_install",
            "mobile_op",
            "mobile_hosts",
            "mobile_chat",
            "mobile_approve",
            "vault_list",
            "vault_read",
            "vault_search",
            "memory_sync",
            "memory_mark_stale",
            "memory_blind_review",
            "memory_smart_search",
            "memory_compile",
            "safety_status",
            "safety_stop",
            "safety_resume",
            "parts_list",
            "surface_state",
            "surface_assemble",
            "surface_pin",
          ],
        },
        method: { type: "string", enum: ["GET", "POST", "PUT", "DELETE"] },
        path: { type: "string" },
        body: { type: "object", additionalProperties: true },
        tab: { type: "string" },
        workspaceDir: { type: "string" },
        timeoutMs: { type: "number" },
      },
      required: ["action"],
      additionalProperties: true,
    },
    _meta: {
      ui: { visibility: ["app"] },
    },
  },
];

async function handleOpenExoskeleton(args = {}) {
  const snap = await buildUiSnapshot({
    tab: typeof args.tab === "string" ? args.tab : "overview",
    workspaceDir: typeof args.workspaceDir === "string" ? args.workspaceDir : undefined,
  });
  const shellNames = snap.shells.map((s) => s.hostName || s.hostId).join("、") || "Antigravity";
  const summary = [
    `已连接外骨骼独立中枢（端口 ${snap.daemon.port}，已接入客户端：${shellNames}）。`,
    `手机状态：${snap.mobile.statusLabel}${snap.mobile.deviceName ? `（${snap.mobile.deviceName}）` : ""}；预览成品 ${snap.previews.count} 项；本地资料库 ${snap.vault.count} 个；已启用零件 ${snap.parts.enabled}/${snap.parts.total} 个。`,
  ].join("\n");
  return okResult(summary, snap);
}

async function fallbackCortexRest(op, args) {
  if (op === "tree") {
    const qs = new URLSearchParams();
    for (const k of ["domain", "query", "includeArchive", "includeTape", "topK", "blindReview"]) {
      if (args[k] !== undefined && args[k] !== "") qs.set(k, String(args[k]));
    }
    const data = await daemonFetch(`/api/exoskeleton/memory/tree${qs.toString() ? `?${qs}` : ""}`, { method: "GET", timeoutMs: 8000 });
    return okResult(clipText(JSON.stringify(data, null, 2), 12000), { ok: true, op, backend: "cortex", data });
  }
  const restMap = {
    search: "/api/exoskeleton/memory/search",
    probe: "/api/exoskeleton/memory/probe",
    read: "/api/exoskeleton/memory/read",
    propose: "/api/exoskeleton/memory/propose",
    mark_stale: "/api/exoskeleton/memory/mark-stale",
  };
  if (restMap[op]) {
    const body = op === "read"
      ? { path: String(args.path || "").trim() || "cortex/00_INDEX.md", lineStart: args.lineStart, lineEnd: args.lineEnd, maxChars: args.maxChars }
      : { ...args, actor: args.actor || (op === "mark_stale" ? "human" : "antigravity") };
    const data = await daemonFetch(restMap[op], { method: "POST", timeoutMs: 10000, body });
    const text = op === "read" && typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2);
    return okResult(clipText(text, 24000), { ok: true, op, backend: "cortex", data });
  }
  if (op === "sync") {
    const syncAction = String(args.syncAction || args.action || "status").trim().toLowerCase();
    const data = syncAction === "status"
      ? await daemonFetch("/api/exoskeleton/memory/sync", { method: "GET", timeoutMs: 8000 })
      : await daemonFetch("/api/exoskeleton/memory/sync", { method: "POST", timeoutMs: 20000, body: { ...args, action: syncAction, ...(args.syncMode ? { mode: args.syncMode } : {}) } });
    return okResult(clipText(JSON.stringify(data, null, 2), 8000), { ok: true, op, syncAction, backend: "cortex", data });
  }
  return null;
}

async function handleExoMemory(args = {}) {
  const op = String(args.op || "tree").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;
  const rawMountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
  const isExternalVaultMount = Boolean(rawMountId && rawMountId !== "builtin.memory" && rawMountId !== "cortex");

  if (op === "catalog") {
    const data = await invokeDaemonTool("wb_vault", { action: "catalog", ...(rawMountId ? { mountId: rawMountId } : {}) }, { workspaceDir: wsDir });
    return okResult(`资料库共 ${data?.count ?? 0} 项。\n${clipText(JSON.stringify(data, null, 2), 12000)}`, { ok: true, op, backend: "wb_vault", data });
  }
  if (op === "search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const queries = Array.isArray(args.queries) ? args.queries.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim()) : [];
    if (!query && queries.length === 0) return errorResult("exo_memory(search) 需要提供非空的 query 或 queries 检索词");
    if (args.sourceGroup || isExternalVaultMount) {
      const q = query || queries[0];
      const data = await invokeDaemonTool("wb_vault", { action: "search", query: q, ...(typeof args.topK === "number" ? { topK: args.topK } : {}), ...(args.sourceGroup ? { sourceGroup: String(args.sourceGroup).trim() } : {}) }, { workspaceDir: wsDir });
      return okResult(`检索「${q}」命中 ${data?.count ?? 0} 条结果：\n${clipText(JSON.stringify(data, null, 2), 14000)}`, { ok: true, op, backend: "wb_vault", data });
    }
  }
  if (op === "read" && isExternalVaultMount) {
    const data = await invokeDaemonTool("wb_vault", { action: "read", mountId: rawMountId, ...(args.path ? { path: String(args.path).trim() } : {}), ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}) }, { workspaceDir: wsDir });
    return okResult(clipText(typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2), 24000), { ok: true, op, backend: "wb_vault", data });
  }
  if (op === "save" && isExternalVaultMount && typeof args.path === "string" && args.path.trim()) {
    const content = typeof args.content === "string" ? args.content : String(args.summary || "");
    if (!content.trim()) return errorResult("exo_memory(save) 保存文档时需要提供非空的 content");
    const data = await invokeDaemonTool("wb_vault", { action: "save_doc", mountId: rawMountId, path: args.path.trim(), content }, { workspaceDir: wsDir });
    return okResult(`已保存文档：${data?.path || args.path}`, { ok: true, op, backend: "wb_vault", data });
  }

  try {
    return await callCoreMcp("exo_memory", {
      ...args,
      op,
      actor: typeof args.actor === "string" && args.actor.trim() ? args.actor.trim() : (op === "mark_stale" ? "human" : "antigravity"),
    }, op === "sync" ? 20000 : 12000);
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
    // Tier-2 fallback: core without /api/exoskeleton/mcp but with /api/exoskeleton/memory/* REST routes
    try {
      const restRes = await fallbackCortexRest(op, args);
      if (restRes) return restRes;
    } catch (restErr) {
      if (!isNotFoundError(restErr)) throw restErr;
    }
    // Tier-3 fallback: legacy daemon with wb_vault only
    if (op === "tree") {
      const data = await invokeDaemonTool("wb_vault", { action: "catalog", ...(rawMountId ? { mountId: rawMountId } : {}) }, { workspaceDir: wsDir });
      return okResult(`（旧中枢平滑降级）当前挂载了 ${data?.count ?? 0} 个本地资料库。\n${clipText(JSON.stringify(data, null, 2), 12000)}`, { ok: true, op, backend: "wb_vault", data });
    }
    if (op === "search") {
      const q = String(args.query || (Array.isArray(args.queries) ? args.queries[0] : "") || "").trim();
      const data = await invokeDaemonTool("wb_vault", { action: "search", query: q, ...(typeof args.topK === "number" ? { topK: args.topK } : {}) }, { workspaceDir: wsDir });
      return okResult(`检索「${q}」命中 ${data?.count ?? 0} 条结果：\n${clipText(JSON.stringify(data, null, 2), 14000)}`, { ok: true, op, backend: "wb_vault", data });
    }
    if (op === "read") {
      const data = await invokeDaemonTool("wb_vault", { action: "read", mountId: rawMountId || "builtin.memory", ...(args.path ? { path: String(args.path).trim() } : {}), ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}) }, { workspaceDir: wsDir });
      return okResult(clipText(typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2), 24000), { ok: true, op, backend: "wb_vault", data });
    }
    if (op === "propose" || op === "save") {
      const cleanPath = typeof args.path === "string" ? args.path.trim() : "";
      const content = typeof args.content === "string" ? args.content : String(args.newText || args.summary || "");
      if (cleanPath && content.trim()) {
        const data = await invokeDaemonTool("wb_vault", { action: "save_doc", ...(rawMountId ? { mountId: rawMountId } : {}), path: cleanPath, content }, { workspaceDir: wsDir });
        return okResult(`（旧中枢平滑降级）已保存文档：${data?.path || cleanPath}`, { ok: true, op, backend: "wb_vault", data });
      }
      if (args.topic && content.trim()) {
        const data = await invokeDaemonTool("wb_vault", { action: "write", topic: String(args.topic), summary: content.trim(), ...(Array.isArray(args.tags) ? { tags: args.tags } : {}), ...(args.scope ? { scope: args.scope } : {}) }, { workspaceDir: wsDir });
        return okResult(`已写入资料库日志：${args.topic}`, { ok: true, op, backend: "wb_vault", data });
      }
    }
    return errorResult(`当前连接的旧版中枢不支持 exo_memory(${op})，请升级并重启独立中枢。`);
  }
}

async function handleExoExec(args = {}) {
  const op = String(args.op || "state").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" && args.workspaceDir.trim() ? args.workspaceDir.trim() : undefined;
  const sid = typeof args.sessionId === "string" && args.sessionId.trim() ? args.sessionId.trim() : undefined;

  if (op === "state") {
    const snap = await buildUiSnapshot({ workspaceDir: wsDir, sessionId: sid, strictWorkspace: Boolean(wsDir || sid) });
    const hitWs = snap.workspace.dir || wsDir || "";
    return okResult(
      `中枢在线（端口 ${snap.daemon.port}），工作区：${hitWs}（${snap.workspace.name}），手机：${snap.mobile.statusLabel}，预览 ${snap.previews.count} 项，工单 ${snap.tickets.total} 个。`,
      { ...snap, workspaceDir: hitWs },
    );
  }

  if (op === "mobile_status") {
    const ready = await ensureMobileCompanionReady();
    const mobile = summarizeMobile(ready.state);
    const lines = [
      `手机伴侣状态：${mobile.statusLabel}${mobile.deviceName ? `（${mobile.deviceName}）` : ""}`,
      mobile.lanListening ? `无线伴侣局域网端口：${mobile.lanPort}` : "无线伴侣局域网端口尚未监听",
      mobile.summary || "",
    ].filter(Boolean);
    return okResult(lines.join("\n"), { ok: true, op, mounted: ready.mounted, mobile });
  }

  if (op === "mobile_pair") {
    await ensureMobileCompanionReady();
    const pairAction = String(args.pairAction || "code").trim().toLowerCase();

    if (pairAction === "code") {
      const data = await daemonFetch("/remote/mobile/pair/code/generate", { method: "POST", body: {}, timeoutMs: 8000 });
      const code = data?.code || data?.pairingCode || "";
      return okResult(
        code
          ? `已生成 6 位手机配对码：${code}（有效期约 5 分钟）。在手机 ShellMind 中输入该配对码即可连上本机外骨骼中枢。`
          : JSON.stringify(data, null, 2),
        { ok: true, op, pairAction, data },
      );
    }

    if (pairAction === "list") {
      const state = await daemonFetch("/state", { method: "GET", timeoutMs: 4000 });
      const mobile = summarizeMobile(state);
      return okResult(
        `待审批配对请求 ${mobile.pendingPairRequests.length} 条，已知设备 ${mobile.knownDevices.length} 台。`,
        { ok: true, op, pairAction, pendingPairRequests: mobile.pendingPairRequests, knownDevices: mobile.knownDevices },
      );
    }

    if (pairAction === "approve" || pairAction === "reject") {
      const requestId = typeof args.requestId === "string" ? args.requestId.trim() : "";
      if (!requestId) return errorResult(`exo_exec(mobile_pair, ${pairAction}) 需要提供 requestId`);
      const data = await daemonFetch("/remote/mobile/pair/decide", {
        method: "POST",
        body: { requestId, decision: pairAction },
        timeoutMs: 8000,
      });
      return okResult(
        pairAction === "approve" ? `已同意配对请求 ${requestId}。` : `已拒绝配对请求 ${requestId}。`,
        { ok: true, op, pairAction, data },
      );
    }

    if (pairAction === "ticket") {
      const data = await daemonFetch("/remote/ui-ticket", { method: "POST", body: {}, timeoutMs: 6000 });
      return okResult(`已生成手机网页临时配对链接：${data?.url || ""}`, { ok: true, op, pairAction, data });
    }

    if (pairAction === "discover") {
      const data = await daemonFetch("/remote/mobile/discover", { method: "POST", body: {}, timeoutMs: 10000 });
      return okResult(`局域网设备发现结果：\n${clipText(JSON.stringify(data, null, 2), 8000)}`, { ok: true, op, pairAction, data });
    }

    return errorResult(`未知的 pairAction：${pairAction}`);
  }

  if (op === "mobile") {
    const ready = await ensureMobileCompanionReady();
    if (!ready.mounted) {
      return errorResult("本机外骨骼中枢尚未成功挂载无线移动伴侣零件（mobile-companion），请检查中枢零件开关。");
    }
    const mobileOp = typeof args.mobileOp === "string" && args.mobileOp.trim()
      ? args.mobileOp.trim()
      : (typeof args.action === "string" && args.action.trim() ? args.action.trim() : "bg_catalog");

    const passThrough = {};
    for (const key of [
      "goal", "app", "preferFallbackFlash", "packageName", "steps", "recipeId",
      "reason", "ticketId", "readOnly", "includeScreenshot", "registerPreview",
      "previewLabel", "timeoutMs", "allowQueueOffline", "query", "text", "url",
      "maxPages", "stopKeywords",
    ]) {
      if (args[key] !== undefined) passThrough[key] = args[key];
    }
    if (args.extra && typeof args.extra === "object" && !Array.isArray(args.extra)) {
      Object.assign(passThrough, args.extra);
    }

    const data = await invokeDaemonTool(
      "wb_mobile",
      { op: mobileOp, ...passThrough },
      { workspaceDir: wsDir, timeoutMs: Math.min(50000, Math.max(15000, Number(args.timeoutMs) || 35000)) },
    );

    const extraBlocks = [];
    let cleanData = data;
    if (data && typeof data === "object") {
      const rawImages = [];
      if (Array.isArray(data.images)) {
        for (const img of data.images) {
          if (img && typeof img.base64 === "string" && img.base64) {
            rawImages.push({ mimeType: img.mimeType || "image/jpeg", base64: img.base64 });
          }
        }
      } else if (typeof data.screenshotJpegB64 === "string" && data.screenshotJpegB64) {
        rawImages.push({ mimeType: "image/jpeg", base64: data.screenshotJpegB64 });
      }
      if (rawImages.length > 0) {
        const { images: _drop1, screenshotJpegB64: _drop2, _mcpImages: _drop3, ...rest } = data;
        cleanData = { ...rest, imageCount: rawImages.length };
        for (const img of rawImages.slice(0, 3)) {
          extraBlocks.push({ type: "image", data: img.base64, mimeType: img.mimeType });
        }
      }
    }

    const failed = cleanData && typeof cleanData === "object" && cleanData.ok === false;
    const summaryText = failed
      ? `手机执行 ${mobileOp} 未成功：${cleanData.error || cleanData.message || JSON.stringify(cleanData)}`
      : `手机执行 ${mobileOp} 完成：\n${clipText(JSON.stringify(cleanData, null, 2), 14000)}`;
    if (failed) {
      return {
        isError: true,
        content: [{ type: "text", text: summaryText }, ...extraBlocks],
        structuredContent: { ok: false, op, mobileOp, data: cleanData },
      };
    }
    return okResult(summaryText, { ok: true, op, mobileOp, data: cleanData }, extraBlocks);
  }

  if (op === "preview") {
    const previewOp = String(args.previewOp || "list").trim().toLowerCase();
    const daemon = await ensureDaemonAndRegister(false);
    if (previewOp === "list") {
      const qs = new URLSearchParams();
      if (wsDir) qs.set("workspaceDir", wsDir);
      if (sid) qs.set("sessionId", sid);
      const wsQuery = qs.toString() ? `?${qs.toString()}` : "";
      const state = await daemonFetch(`/state${wsQuery}`, { method: "GET", timeoutMs: 4000 });
      const hitWs = String(state?.workspaceDir || wsDir || "");
      const previews = summarizePreviews(state, daemon.origin);
      return okResult(
        previews.count > 0
          ? `工作区：${hitWs}\n当前共有 ${previews.count} 个预览成品：\n${previews.items.map((p) => `- ${p.label} (${p.kind}) → ${p.url}`).join("\n")}`
          : `工作区：${hitWs}\n当前工作区还没有已登记的预览成品。`,
        { ok: true, op, previewOp, workspaceDir: hitWs, previews },
      );
    }
    if (["register", "switch", "approve"].includes(previewOp)) {
      const data = await invokeDaemonTool(
        "wb_plan",
        {
          action: "preview",
          op: previewOp,
          ...(args.filePath ? { filePath: String(args.filePath) } : {}),
          ...(typeof args.html === "string" ? { html: args.html } : {}),
          ...(typeof args.content === "string" ? { content: args.content } : {}),
          ...(typeof args.autoSwitch === "boolean" ? { autoSwitch: args.autoSwitch } : {}),
          ...(args.versionId ? { versionId: String(args.versionId) } : {}),
          ...(args.label ? { label: String(args.label) } : {}),
          ...(args.kind ? { kind: String(args.kind) } : {}),
          ...(Array.isArray(args.items) ? { items: args.items } : {}),
        },
        { workspaceDir: wsDir, sessionId: sid },
      );
      const hitWs = String(data?.workspaceDir || wsDir || "");
      return okResult(`工作区：${hitWs}\n预览操作 ${previewOp} 已完成：\n${clipText(JSON.stringify(data, null, 2), 8000)}`, { ok: true, op, previewOp, workspaceDir: hitWs, data });
    }
    return errorResult(`未知的 previewOp：${previewOp}`);
  }

  if (op === "undo" || op === "artifact_track" || op === "artifact_check" || op === "artifact_write" || op === "project_resume" || op === "usb_ignite" || op === "list_files") {
    return callCoreMcp("exo_exec", { ...args, op, ...(wsDir ? { workspaceDir: wsDir } : {}) }, op === "usb_ignite" ? 25000 : 12000);
  }

  return errorResult(`未知的 exo_exec 操作类型：${op}`);
}

async function handleExoBus(args = {}) {
  const op = String(args.op || "status").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  if (op === "manifest") {
    const qs = new URLSearchParams();
    if (args.full !== true) qs.set("compact", "1");
    if (wsDir) qs.set("workspaceDir", wsDir);
    const query = qs.toString() ? `?${qs.toString()}` : "";
    const data = await daemonFetch(`/api/exoskeleton/agent/manifest${query}`, { method: "GET", timeoutMs: 8000 });
    if (!data || data.ok === false) {
      return errorResult(data?.error || "读取 Agent 全知目录失败", data || {});
    }
    return okResult(JSON.stringify(data), data);
  }
  if (op === "status") {
    const snap = await buildUiSnapshot({ workspaceDir: wsDir });
    const hostList = snap.shells.map((s) => s.hostName || s.hostId).join("、") || "无";
    return okResult(
      `外骨骼中枢在线（PID ${snap.daemon.pid}，端口 ${snap.daemon.port}，已运行 ${snap.daemon.uptimeSec}s）。\n已连接宿主：${hostList}\n独立网页地址：${snap.daemon.uiUrl}`,
      { ok: true, daemon: snap.daemon, workspace: snap.workspace, shells: snap.shells, effectiveCapabilities: snap.effectiveCapabilities },
    );
  }
  if (op === "borrow" && !String(args.capability || "").trim() && !String(args.targetHostId || "").trim()) {
    return errorResult("exo_bus(borrow) 至少需要提供 capability 或 targetHostId");
  }
  if (op === "sync" && (!String(args.topic || "").trim() || !String(args.message || "").trim())) {
    return errorResult("exo_bus(sync) 需要提供非空的 topic 和 message");
  }
  const reqTimeout = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs) ? args.timeoutMs : 15000;
  if (op === "read_delivery") {
    const forHost = args.forHost || args.hostId || HOST_ID;
    const forSessionId = args.forSessionId || args.sessionId || (forHost === HOST_ID ? resolveTrustedSessionId() : "");
    return callCoreMcp("exo_bus", {
      ...args, op, forHost, ...(forSessionId ? { forSessionId } : {}),
      ...(!args.deliveryId && args.includeAcked === undefined ? { includeAcked: false } : {}),
    }, 12000);
  }
  if (op === "handoff" || op === "handoff_status" || op === "inbox" || op === "ack_handoff") {
    const sid = resolveTrustedSessionId();
    const sender=op==="handoff" || op==="handoff_status";
    const actors = sender ? ["actor","actorHost","fromHost"] : [...PROJECT_TEAM_ACTOR_KEYS, "ackedBy"];
    const sessions = [...PROJECT_TEAM_SESSION_KEYS,"conversationId"];
    const mismatch = callerMismatch(args, sid, actors, sessions);
    if (mismatch) return mismatch;
    if (!sid && (op==="handoff_status" || op === "ack_handoff" || (op === "inbox" && args.markRead))) return errorResult(SESSION_HELP, { reason:"session_required" });
    const data = { ...args, op };
    for (const key of [...actors,...sessions]) delete data[key];
    return callCoreMcp("exo_bus", sender
      ? { ...data, fromHost:HOST_ID, ...(sid ? {fromSessionId:sid} : {}) }
      : { ...data, actor:HOST_ID, ...(sid ? { sessionId:sid } : {}) }, 12000);
  }
  if (op === "ack_delivery" || op === "send_session") {
    const sid = resolveTrustedSessionId();
    const ack = op === "ack_delivery";
    // For send_session, hostId and sessionId name the recipient. Only fromSessionId names the sender.
    const actors = ack ? [...PROJECT_TEAM_ACTOR_KEYS, "ackedBy"] : ["actor", "actorHost", "fromHost"];
    const sessions = ack ? [...PROJECT_TEAM_SESSION_KEYS, "conversationId"] : ["fromSessionId", "actorSessionId"];
    const mismatch = callerMismatch(args, sid, actors, sessions);
    if (mismatch) return mismatch;
    if (ack && !sid) return errorResult(SESSION_HELP, { reason: "session_required" });
    const body = { ...args, op };
    for (const key of [...actors, ...sessions]) delete body[key];
    if (ack) return callCoreMcp("exo_bus", { ...body, actor: HOST_ID, sessionId: sid }, 12000);
    const result = await callCoreMcp("exo_bus", { ...body, fromHost: HOST_ID, ...(sid ? { fromSessionId: sid } : {}) },
      Math.min(60000, Math.max(5000, reqTimeout + 5000)));
    if (sid || result.isError || result.structuredContent?.replyHint) return result;
    const replyHint = "未取得原发件会话地址，无法按投递编号定向回信。请核对原投递，不要重复发送。";
    return { ...result, content: [...result.content, { type: "text", text: replyHint }],
      structuredContent: { ...result.structuredContent, replyHint } };
  }
  return callCoreMcp(
    "exo_bus",
    {
      ...args,
      op,
      ...(op === "borrow" ? { fromHost: HOST_ID } : {}),
    },
    op === "borrow" || op === "mobile_relay" ? Math.min(60000, Math.max(5000, reqTimeout + 5000)) : 12000,
  );
}

const PROJECT_TEAM_NO_WS_ACTIONS = new Set(["discover", "help"]);
const PROJECT_TEAM_ACTOR_KEYS = ["actor", "actorHost", "fromHost", "hostId"];
const PROJECT_TEAM_SESSION_KEYS = ["sessionId", "actorSessionId", "fromSessionId", "participantSessionId"];
const SESSION_HELP = "当前插件未取得原会话身份。请在原会话用 project-team.status 查 projectAccess.client，按项目绝对目录运行该客户端的 resume，核对 alignmentScope=session。不要手填会话号。";

function callerMismatch(input, sid, actors, sessions) {
  for (const key of actors) {
    const value = input[key];
    if (value == null || value === "") continue;
    if (typeof value !== "string" || value.trim() !== HOST_ID)
      return errorResult("禁止参数冒名，当前宿主固定为反重力。", { reason: "actor_spoofing_rejected", field: key, expectedActor: HOST_ID });
  }
  for (const key of sessions) {
    const value = input[key];
    if (value == null || value === "") continue;
    if (!sid || typeof value !== "string" || value.trim() !== sid)
      return errorResult(sid ? "禁止参数冒名，请从当前原会话操作。" : "禁止伪造 sessionId。" + SESSION_HELP,
        { reason: "session_spoofing_rejected", field: key });
  }
}

// This adapter is also distributed without the daemon sources. Older cores
// drop unknown fields and would post to or mark read the default room.
async function confirmRoomRoute(action, params, help) {
  if (!action.startsWith("room_")) return;
  const has=k=>Object.hasOwn(params,k);
  const selectors=["targets","targetIds","participantId","mentionSessionIds","mentions","mentionIds","recipients","recipientRefs","requireAddressed","broadcast","targetHostId","targetSessionId"];
  if (selectors.some(has)) throw new Error("点名未发送。请先用 room_history 取本群 participants[].address，再把选中的完整对象放进 notify.recipients，指定 notify.mode=insert。");
  if (action==="room_send" && !has("text")) throw new Error("room_send 需 text 和 requestId。正文写名字不会点名。");
  if (has("roomId")) throw new Error("project-team 自建群请用 args.groupId，未打开默认群。");
  if (has("args") || has("payload") || (action==="room_history" && has("requestId")))
    throw new Error("群参数放在一层 args。按本人原请求号查询请传 sentRequestId。");
  const fields={groupId:"customGroupId",sentRequestId:"sentRequestId",notify:"projectAddresses"};
  const keys=Object.keys(fields).filter(has);
  if (!keys.length) return;
  const protocol=(await help())?.roomProtocol;
  for(const k of keys) if(protocol?.[fields[k]]!==true)
    throw new Error("中枢未声明支持 "+k+"，未读取或发送群消息。请核对当前中枢版本。");
}

function confirmSentOriginal(action, params, data) {
  if (action!=="room_history" || !params.sentRequestId) return;
  const page=data?.room;
  if (page?.sentRequestId!==params.sentRequestId || page.messages?.length!==1 || page.messages[0]?.self!==true)
    throw new Error("没有核对到本人在本群的该条原请求，请查原会话与请求号。");
}

// A misplaced selector must not silently turn inbox(id) into a list or
// drop wake=queue from a reply. Normalize a single unambiguous envelope.
function teamArguments(input) {
  if (input.args!==undefined && input.payload!==undefined)
    throw new Error("project-team 请只用 args 或兼容的 payload，不能同时提供。");
  const base=input.args!==undefined ? input.args : input.payload!==undefined ? input.payload : {};
  if (!base || typeof base!=="object" || Array.isArray(base))
    throw new Error("project-team 的 args 必须为对象");
  const params={...base};
  const action=String(input.action||base.action||"").trim().toLowerCase();
  const fields=action.startsWith("room_") ?
    ["roomId","groupId","global","sentRequestId","messageId","cursor","replyTo","refMessageId","refVersionId",
      "threadId","placement","notify","recipients","recipientRefs","targetIds","targets","broadcast","mentionSessionIds","mentions","mentionIds","participantId","targetSessionId","targetHostId",
      "text","summary","milestone","needsHuman","requestId"] :
    ["deliveryId","requestId","messageSha256","directionRef","wake","targetHostId","targetSessionId",
      ...(action==="align"?["note"]:[]),
      ...(action==="request_status"?["requestIds","operation"]:[]),
      ...(["send","ack","reply","wake","inbox"].includes(action)?["message","summary","allowReply"]:[])];
  for(const key of fields) {
    if (!Object.hasOwn(input,key)) continue;
    if (Object.hasOwn(params,key) && JSON.stringify(params[key])!==JSON.stringify(input[key]))
      throw new Error(key+" 在顶层和 args 中不一致，请保留一份。");
    params[key]=input[key];
  }
  return params;
}

async function handleProjectTeamOrganCall(args = {}) {
  let rawInner;
  try {rawInner=teamArguments(args);}
  catch(e) {return errorResult(e.message,{reason:"invalid_project_fields"});}
  if (Object.hasOwn(rawInner,"workspaceDir")) {
    const ws=validateExplicitProjectWorkspace(rawInner.workspaceDir);
    if (!ws.ok) return errorResult(ws.error,{reason:"invalid_workspace"});
    if (args.workspaceDir!==undefined) {
      const outer=validateExplicitProjectWorkspace(args.workspaceDir);
      if (!outer.ok || relative(ws.workspaceDir,outer.workspaceDir))
        return errorResult("workspaceDir 与 args.workspaceDir 不一致，未执行。",{reason:"workspace_conflict"});
    }
    args={...args,workspaceDir:ws.workspaceDir};
    delete rawInner.workspaceDir;
  }

  const effectiveSid = resolveTrustedSessionId();
  for (const container of [args, rawInner]) {
    const mismatch = callerMismatch(container, effectiveSid, PROJECT_TEAM_ACTOR_KEYS, PROJECT_TEAM_SESSION_KEYS);
    if (mismatch) return mismatch;
  }

  const rawAction = typeof args.action === "string" && args.action.trim()
    ? args.action.trim()
    : (typeof rawInner.action === "string" ? rawInner.action.trim() : "");
  if (!rawAction || /[\r\n\0]/.test(rawAction)) {
    return errorResult("project-team 必须提供有效的 action（如 discover / help / status / resume / history / inbox / ack / direction / align / discuss / propose / respond / claim / release / dispatch / start / submit / finding / review）");
  }
  const actionLower = rawAction.toLowerCase();
  if (!effectiveSid && ["ack", "reply"].includes(actionLower))
    return errorResult(SESSION_HELP, { reason: "session_required", action: rawAction });

  let cleanWorkspaceDir = "";
  const hasExplicitWs = typeof args.workspaceDir === "string" && args.workspaceDir.trim().length > 0;
  if (!PROJECT_TEAM_NO_WS_ACTIONS.has(actionLower)) {
    const wsCheck = validateExplicitProjectWorkspace(args.workspaceDir);
    if (!wsCheck.ok) {
      return errorResult(wsCheck.error, { reason: "explicit_workspace_required", action: rawAction });
    }
    cleanWorkspaceDir = wsCheck.workspaceDir;
  } else if (hasExplicitWs) {
    const wsCheck = validateExplicitProjectWorkspace(args.workspaceDir);
    if (!wsCheck.ok) {
      return errorResult(wsCheck.error, { reason: "invalid_workspace", action: rawAction });
    }
    cleanWorkspaceDir = wsCheck.workspaceDir;
  }

  const hasTopAction = typeof args.action === "string" && args.action.trim().length > 0;
  const cleanInnerArgs = {};
  for (const [k, v] of Object.entries(rawInner)) {
    if (PROJECT_TEAM_ACTOR_KEYS.includes(k) || PROJECT_TEAM_SESSION_KEYS.includes(k)) continue;
    if (k === "action") {
      // Strip redundant inner `action` when top-level action was omitted OR matches identically;
      // preserve mismatched inner `action` so backend strict allowlist still blocks injection attempts.
      const innerAct = typeof v === "string" ? v.trim().toLowerCase() : "";
      if (!hasTopAction || innerAct === actionLower) continue;
    }
    cleanInnerArgs[k] = v;
  }

  // The plugin owns the actor and binds the current session only when supplied by its host.
  const requestBody = {
    organId: "project-team",
    action: rawAction,
    ...(cleanWorkspaceDir ? { workspaceDir: cleanWorkspaceDir } : {}),
    actor: HOST_ID,
    ...(effectiveSid ? { sessionId: effectiveSid } : {}),
    args: cleanInnerArgs,
  };

  const timeoutMs = Math.min(65000, Math.max(5000, Number(args.timeoutMs) ? Number(args.timeoutMs) + 5000 : 30000));
  let resp;
  try {
    await confirmRoomRoute(actionLower,cleanInnerArgs,async()=>{
      const info=await daemonFetch("/api/exoskeleton/organ/call", {
        method:"POST", timeoutMs, body:{...requestBody,action:"help",args:{}}
      });
      return info?.ok && info.organId==="project-team" && info.action==="help" ? info.data : undefined;
    });
    resp = await daemonFetch("/api/exoskeleton/organ/call", {
      method: "POST",
      timeoutMs,
      body: requestBody,
    });
    if (resp?.ok) confirmSentOriginal(actionLower,cleanInnerArgs,resp.data);
  } catch (err) {
    const errData = err && typeof err === "object" && err.data && typeof err.data === "object" ? err.data : undefined;
    const msg = (errData && typeof errData.error === "string" && errData.error.trim())
      ? errData.error.trim()
      : (err instanceof Error ? err.message : String(err));
    return errorResult(`${msg}（请先查询原件确认当前状态后再决定是否重试）`, errData || { ok: false, error: msg });
  }

  if (resp?.ok !== true || resp.data?.ok === false) {
    const msg = resp?.error || resp?.data?.error || "project-team 调用失败";
    return errorResult(`${msg}（请先查询原件确认当前状态后再决定是否重试）`, { ...resp, ok: false });
  }
  if ((resp.organId && resp.organId !== "project-team") || (resp.action && resp.action !== rawAction) ||
      (cleanWorkspaceDir && [resp.workspaceDir, resp.data?.workspaceDir].some(dir => dir && relative(cleanWorkspaceDir, dir)))) {
    return errorResult("返回的项目或操作不匹配，请按原编号在原项目核对，勿重发。", { reason: "project_result_mismatch" });
  }

  if (cleanWorkspaceDir && effectiveSid) {
    recordSessionProjectBinding(resolveExoHome(), effectiveSid, cleanWorkspaceDir);
  }

  const summaryText = typeof resp.reply === "string" && resp.reply.trim()
    ? resp.reply.trim()
    : JSON.stringify(resp, null, 2);
  return okResult(summaryText, resp);
}

async function handleExoOrgan(args = {}) {
  const validOps = ["list", "call", "adapter_spec", "assemble", "pin", "surface_state", "review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension"];
  const op = String(args.op || "").trim().toLowerCase();
  if (!op) {
    return errorResult(
      `exo_organ 必须显式指定 op 参数（合法值：${validOps.join(" | ")}），拒绝静默回落到 list`,
      { validOps },
    );
  }
  if (op === "call" && !String(args.organId || "").trim()) {
    return errorResult("exo_organ(call) 需要提供非空的 organId");
  }
  if (op === "call" && String(args.organId || "").trim().toLowerCase() === "project-team") {
    return handleProjectTeamOrganCall(args);
  }
  const normalizedArgs = args.args && typeof args.args === "object" && !Array.isArray(args.args)
    ? args.args
    : (args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? args.payload : undefined);
  const res = await callCoreMcp(
    "exo_organ",
    {
      ...args,
      op,
      ...(normalizedArgs !== undefined ? { args: normalizedArgs } : {}),
      ...(op === "assemble" && !args.trigger ? { trigger: "agent" } : {}),
    },
    op === "call" || op === "review_dispatch" ? Math.min(65000, Math.max(5000, Number(args.timeoutMs) ? Number(args.timeoutMs) + 5000 : 30000)) : 10000,
  );
  if (op === "list" && res && Array.isArray(res.content)) {
    res.content = res.content.map((blk) => (
      blk?.type === "text" && typeof blk.text === "string"
        ? { ...blk, text: blk.text.replace(/详见\s*builtinMaturity\s*字段/g, '详见 builtinCapabilities 字段（或调用 exo_organ(op="extensions") 查看）') }
        : blk
    ));
  }
  return res;
}

function normalizeVaultHits(rawHits) {
  return (Array.isArray(rawHits) ? rawHits : []).map((h) => ({
    ...h,
    sourceGroup: h.sourceGroup || "cortex",
    locator: h.path || h.locator || "",
    title: h.title || h.path || h.locator || "记忆线索",
    snippet: h.snippet || h.preview || h.text || "",
  }));
}

async function handleExoAppRpc(args = {}) {
  const action = String(args.action || "snapshot").trim().toLowerCase();
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;

  // Primary allowlisted generic pass-through to the standalone Exoskeleton Core Daemon.
  if (action === "daemon_http") {
    const method = String(args.method || "GET").trim().toUpperCase();
    if (!DAEMON_HTTP_ALLOWED_METHODS.has(method)) {
      return errorResult(`daemon_http 仅支持 GET/POST/PUT/DELETE 方法，不支持：${method}`, { blocked: true });
    }
    const check = validateDaemonHttpPath(args.path);
    if (!check.ok) {
      return errorResult(check.error, { path: String(args.path ?? ""), blocked: true });
    }
    const timeoutMs = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
      ? Math.min(50000, Math.max(500, Math.floor(args.timeoutMs)))
      : 15000;
    const isReadPoll = method === "GET" && cachedDaemon !== null;
    const daemon = await ensureDaemonAndRegister(false, { allowSpawn: !isReadPoll });
    const hasBody = (method === "POST" || method === "PUT" || method === "DELETE") && args.body !== undefined;
    let status = 200;
    let data;
    try {
      data = await daemonFetch(check.path, {
        method,
        timeoutMs,
        allowSpawn: !isReadPoll,
        ...(hasBody ? { body: args.body } : (method === "POST" || method === "PUT" ? { body: {} } : {})),
      });
    } catch (err) {
      if (err && typeof err === "object" && typeof err.status === "number" && err.status >= 100) {
        status = err.status;
        data = err.data !== undefined ? err.data : { ok: false, error: err.message || `HTTP ${status}` };
      } else {
        throw err;
      }
    }
    if (check.pathname === "/health" && data && typeof data === "object" && !Array.isArray(data)) {
      data = {
        ...data,
        origin: typeof data.origin === "string" && data.origin ? data.origin : daemon.origin,
        uiUrl: typeof data.uiUrl === "string" && data.uiUrl ? data.uiUrl : daemon.uiUrl,
      };
    }
    const httpOk = status >= 200 && status < 300;
    if (Array.isArray(data)) {
      return okResult("ok", { ok: httpOk, items: data, data, __httpStatus: status, __httpOk: httpOk, __httpData: data });
    }
    if (data && typeof data === "object") {
      return okResult("ok", {
        ...data,
        ...(data.status === undefined ? { status } : {}),
        __httpStatus: status,
        __httpOk: httpOk,
        __httpData: data,
      });
    }
    return okResult("ok", { ok: httpOk, status, data, __httpStatus: status, __httpOk: httpOk, __httpData: data });
  }

  // Backward-compatible named RPC routes (no new branches needed; new features use `daemon_http`).
  if (action === "snapshot" || action === "ensure_daemon") {
    const snap = await buildUiSnapshot({ tab: typeof args.tab === "string" ? args.tab : "overview", workspaceDir: wsDir, forceRefresh: action === "ensure_daemon" });
    return okResult("ok", snap);
  }
  if (action === "mobile_install") {
    const ready = await ensureMobileCompanionReady();
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult(ready.mounted ? "手机连接已启用" : "启用未完成", { ...snap, installed: ready.mounted });
  }
  if (action === "mobile_pair_code") {
    await ensureMobileCompanionReady();
    const data = await daemonFetch("/mobile/precomputed-pass?refresh=1", { method: "GET", timeoutMs: 8000 })
      .catch(() => daemonFetch("/remote/mobile/pair/code/generate", { method: "POST", body: {}, timeoutMs: 8000 }));
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult("ok", { ok: true, code: data?.precomputedPairCode || data?.code || data?.pairingCode || "", expiresAt: data?.precomputedExpiresAt || data?.expiresAt || "", pairData: data, snapshot: snap });
  }
  if (action === "mobile_pair_uri") {
    const data = await daemonFetch("/mobile/pair-uri", { method: "GET", timeoutMs: 6000 });
    return okResult("ok", { ok: true, pairUri: String(data?.pairUri || ""), keyId: String(data?.keyId || ""), pairCode: String(data?.pairCode || "") });
  }
  if (action === "mobile_tunnel") {
    const tunnelAction = String(args.tunnelAction || "start_cloudflare").trim().toLowerCase();
    const data = await daemonFetch("/api/exoskeleton/remote/tunnel", { method: "POST", body: { action: tunnelAction, ...(typeof args.url === "string" ? { url: args.url } : {}) }, timeoutMs: 18000 });
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult("ok", { ...data, snapshot: snap });
  }
  if (action === "mobile_pair_decide") {
    const requestId = typeof args.requestId === "string" ? args.requestId.trim() : "";
    const decision = args.decision === "reject" ? "reject" : "approve";
    if (!requestId) return errorResult("缺少配对请求编号");
    const data = await daemonFetch("/remote/mobile/pair/decide", { method: "POST", body: { requestId, decision }, timeoutMs: 8000 });
    const snap = await buildUiSnapshot({ tab: "mobile", workspaceDir: wsDir });
    return okResult("ok", { ok: true, decision, data, snapshot: snap });
  }
  if (action === "mobile_op") {
    return handleExoExec({ op: "mobile", mobileOp: args.mobileOp || "bg_catalog", app: args.app, query: args.query, includeScreenshot: args.includeScreenshot, workspaceDir: wsDir });
  }
  if (action === "mobile_hosts") {
    const [hostsRes, statusRes] = await Promise.all([
      daemonFetch("/api/exoskeleton/mobile/hosts", { method: "GET", timeoutMs: 5000 }),
      daemonFetch("/api/exoskeleton/mobile/status", { method: "GET", timeoutMs: 5000 }).catch(() => null),
    ]);
    return okResult("ok", { ok: true, hosts: Array.isArray(hostsRes?.hosts) ? hostsRes.hosts : [], questions: Array.isArray(statusRes?.questions) ? statusRes.questions : [] });
  }
  if (action === "mobile_chat") {
    const text = typeof args.text === "string" ? args.text.trim() : "";
    if (!text) return errorResult("请输入需要发送的指令内容");
    const targetHostId = typeof args.targetHostId === "string" && args.targetHostId.trim() ? args.targetHostId.trim() : "auto";
    const timeoutMs = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs) ? Math.min(45000, Math.max(1000, Math.floor(args.timeoutMs))) : 15000;
    return okResult("ok", await daemonFetch("/api/exoskeleton/mobile/chat", { method: "POST", timeoutMs: timeoutMs + 3000, body: { targetHostId, text, timeoutMs } }));
  }
  if (action === "mobile_approve") {
    const questionId = typeof args.questionId === "string" ? args.questionId.trim() : "";
    const choice = typeof args.choice === "string" ? args.choice.trim() : "";
    const note = typeof args.note === "string" ? args.note.trim() : "";
    if (!questionId || !choice) return errorResult("缺少待确认编号或选项");
    try {
      const data = await daemonFetch("/api/exoskeleton/mobile/approve", { method: "POST", timeoutMs: 8000, body: { questionId, choice, ...(note ? { note } : {}) } });
      const snap = await buildUiSnapshot({ tab: typeof args.tab === "string" ? args.tab : "overview", workspaceDir: wsDir }).catch(() => null);
      return okResult("ok", { ...data, ...(snap ? { snapshot: snap } : {}) });
    } catch (err) {
      if (err && typeof err === "object" && err.data && typeof err.data === "object") {
        const msg = err.data.message || err.data.error || err.message || "提交审批失败";
        return errorResult(String(msg), { ...err.data, httpStatus: err.status || 500 });
      }
      throw err;
    }
  }
  if (action === "vault_list") {
    const mountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
    if (!mountId || mountId === "cortex" || mountId === "builtin.memory") {
      try {
        const cardsData = await daemonFetch("/api/exoskeleton/memory/cards", { method: "GET", timeoutMs: 5000 });
        const cards = Array.isArray(cardsData?.cards) ? cardsData.cards : [];
        return okResult("ok", {
          ok: true, backend: "cortex",
          data: {
            name: "我的记忆", backend: "cortex", count: cards.length, cards,
            files: cards.map((c) => ({ title: c.title || c.path || "未命名记忆", relPath: c.path || c.id || "", path: c.path || c.id || "", summary: c.summary || c.text || "", category: c.category || "domain", stale: Boolean(c.stale), protected: Boolean(c.protected) })),
            pendingProposals: Array.isArray(cardsData?.pendingProposals) ? cardsData.pendingProposals : [],
          },
        });
      } catch (err) { if (!isNotFoundError(err)) throw err; }
    }
    return okResult("ok", { ok: true, backend: "wb_vault", data: await invokeDaemonTool("wb_vault", { action: "catalog", ...(mountId ? { mountId } : {}) }, { workspaceDir: wsDir }) });
  }
  if (action === "vault_read") {
    const mountId = typeof args.mountId === "string" && args.mountId.trim() ? args.mountId.trim() : "cortex";
    const docPath = typeof args.path === "string" ? args.path.trim() : "";
    const maxChars = typeof args.maxChars === "number" ? Math.min(12000, args.maxChars) : 8000;
    if (mountId === "cortex" || mountId === "builtin.memory" || docPath.startsWith("cortex/") || docPath.startsWith("tape/")) {
      try {
        const data = await daemonFetch("/api/exoskeleton/memory/read", { method: "POST", timeoutMs: 8000, body: { path: docPath || "cortex/00_INDEX.md", maxChars } });
        return okResult("ok", { ok: true, backend: "cortex", data });
      } catch (err) { if (!isNotFoundError(err) && !/not found/i.test(err instanceof Error ? err.message : "")) throw err; }
    }
    return okResult("ok", { ok: true, backend: "wb_vault", data: await invokeDaemonTool("wb_vault", { action: "read", mountId: mountId === "cortex" ? "builtin.memory" : mountId, ...(docPath ? { path: docPath } : {}), maxChars }, { workspaceDir: wsDir }) });
  }
  if (action === "vault_search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return okResult("ok", { ok: true, data: { query: "", count: 0, hits: [] } });
    try {
      const data = await daemonFetch("/api/exoskeleton/memory/search", { method: "POST", timeoutMs: 8000, body: { query, topK: typeof args.topK === "number" ? args.topK : 10 } });
      const hits = normalizeVaultHits(data?.hits ?? data?.results);
      return okResult("ok", { ok: true, backend: "cortex", data: { ...data, query, count: hits.length, hits } });
    } catch (err) { if (!isNotFoundError(err)) throw err; }
    return okResult("ok", { ok: true, backend: "wb_vault", data: await invokeDaemonTool("wb_vault", { action: "search", query, topK: typeof args.topK === "number" ? args.topK : 10 }, { workspaceDir: wsDir }) });
  }
  if (action === "memory_sync") {
    const syncAction = String(args.syncAction || "status").trim().toLowerCase();
    if (syncAction === "status") return okResult("ok", { ok: true, sync: await daemonFetch("/api/exoskeleton/memory/sync", { method: "GET", timeoutMs: 8000 }) });
    const data = await daemonFetch("/api/exoskeleton/memory/sync", { method: "POST", timeoutMs: 20000, body: { action: syncAction, ...(args.mode ? { mode: String(args.mode).trim() } : {}), ...(args.targetDir ? { targetDir: String(args.targetDir).trim() } : {}), ...(args.remoteUrl ? { remoteUrl: String(args.remoteUrl).trim() } : {}), ...(args.branch ? { branch: String(args.branch).trim() } : {}) } });
    const status = await daemonFetch("/api/exoskeleton/memory/sync", { method: "GET", timeoutMs: 5000 }).catch(() => null);
    return okResult("ok", { ...data, ...(status ? { sync: status } : {}) });
  }
  if (action === "memory_mark_stale") {
    const docPath = typeof args.path === "string" ? args.path.trim() : "";
    if (!docPath) return errorResult("缺少待归档记忆路径 path");
    return okResult("ok", await daemonFetch("/api/exoskeleton/memory/mark-stale", { method: "POST", timeoutMs: 8000, body: { path: docPath, ...(typeof args.reason === "string" ? { reason: args.reason } : {}), actor: "human", confirmed: args.confirmed === true } }));
  }
  if (action === "memory_blind_review") {
    const isWrite = typeof args.enabled === "boolean" || Array.isArray(args.whitelist);
    const data = isWrite
      ? await daemonFetch("/api/exoskeleton/memory/blind-review", { method: "POST", timeoutMs: 5000, body: { ...(typeof args.enabled === "boolean" ? { enabled: args.enabled } : {}), ...(Array.isArray(args.whitelist) ? { whitelist: args.whitelist } : {}), ...(typeof args.reason === "string" ? { reason: args.reason } : {}), actor: "human" } })
      : await daemonFetch("/api/exoskeleton/memory/blind-review", { method: "GET", timeoutMs: 5000 });
    return okResult("ok", { ok: true, blindReview: data });
  }
  if (action === "memory_smart_search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    if (!query) return okResult("ok", { ok: true, data: { query: "", count: 0, hits: [], expandedKeywords: [] } });
    const data = await daemonFetch("/api/exoskeleton/memory/smart-search", { method: "POST", timeoutMs: 12000, body: { query, forceExpand: args.forceExpand !== false, ...(typeof args.topK === "number" ? { topK: args.topK } : {}), ...(typeof args.blindReview === "boolean" ? { blindReview: args.blindReview } : {}) } });
    const hits = normalizeVaultHits(data?.hits);
    return okResult("ok", { ok: true, backend: "cortex", data: { ...data, query, count: hits.length, hits } });
  }
  if (action === "memory_compile") {
    return okResult("ok", { ok: true, compile: await daemonFetch("/api/exoskeleton/memory/compile", { method: "POST", timeoutMs: 10000, body: { ...(typeof args.maxEvents === "number" ? { maxEvents: args.maxEvents } : {}), ...(typeof args.maxDurationMs === "number" ? { maxDurationMs: args.maxDurationMs } : {}) } }) });
  }
  if (action === "safety_status") return okResult("ok", { ok: true, safety: await daemonFetch("/api/exoskeleton/safety/status", { method: "GET", timeoutMs: 4000 }) });
  if (action === "safety_stop") return okResult("ok", { ok: true, safety: await daemonFetch("/api/exoskeleton/safety/stop", { method: "POST", timeoutMs: 5000, body: { reason: typeof args.reason === "string" && args.reason.trim() ? args.reason.trim() : "面板一键急停", actor: "human" } }) });
  if (action === "safety_resume") return okResult("ok", { ok: true, safety: await daemonFetch("/api/exoskeleton/safety/resume", { method: "POST", timeoutMs: 5000, body: { actor: "human", resetSessionBudget: args.resetSessionBudget === true } }) });
  if (action === "parts_list") {
    const parts = await daemonFetch(`/parts${wsDir ? `?workspaceDir=${encodeURIComponent(wsDir)}` : ""}`, { method: "GET", timeoutMs: 4000 });
    return okResult("ok", { ok: true, parts: Array.isArray(parts) ? parts : [] });
  }
  if (action === "surface_state") return okResult("ok", { ok: true, surface: await daemonFetch("/api/exoskeleton/surface/state", { method: "GET", timeoutMs: 4000 }) });
  if (action === "surface_assemble") {
    return okResult("ok", { ok: true, surface: await daemonFetch("/api/exoskeleton/surface/assemble", { method: "POST", timeoutMs: 5000, body: { ...(Array.isArray(args.modules) ? { modules: args.modules } : {}), ...(Array.isArray(args.dismiss) ? { dismiss: args.dismiss } : {}), ...(typeof args.reason === "string" ? { reason: args.reason } : {}), trigger: typeof args.trigger === "string" ? args.trigger : "human", ...(args.taskGlass && typeof args.taskGlass === "object" ? { taskGlass: args.taskGlass } : {}) } }) });
  }
  if (action === "surface_pin") {
    const moduleId = typeof args.moduleId === "string" ? args.moduleId.trim() : "";
    if (!moduleId) return errorResult("缺少模块标识 moduleId");
    return okResult("ok", { ok: true, surface: await daemonFetch("/api/exoskeleton/surface/pin", { method: "POST", timeoutMs: 5000, body: { moduleId, pinned: Boolean(args.pinned) } }) });
  }

  return errorResult(`未知的面板操作：${action}`);
}

async function applyStage1Externalize(toolName, toolArgs, result) {
  if (!result || typeof result !== "object" || !Array.isArray(result.content)) return result;
  if (toolName === "open_exoskeleton" || toolName === "exo_app_rpc") return result;
  if (
    toolName === "exo_organ" &&
    String(toolArgs?.op || "").toLowerCase() === "call" &&
    String(toolArgs?.organId || "").trim().toLowerCase() === "project-team"
  ) {
    return result;
  }
  if (toolName === "exo_memory" && String(toolArgs?.op || "").toLowerCase() === "read" && String(toolArgs?.path || "").startsWith("tape/blobs/")) {
    return result;
  }
  if (toolName === "exo_bus" && String(toolArgs?.op || "").toLowerCase() === "manifest" && toolArgs?.full !== true) {
    const totalBytes = result.content.reduce((acc, blk) => (
      blk?.type === "text" && typeof blk.text === "string" ? acc + Buffer.byteLength(blk.text, "utf8") : acc
    ), 0);
    if (totalBytes <= 22 * 1024) return result;
  }
  let changed = false;
  let lastBlob = null;
  const nextContent = [];
  for (const blk of result.content) {
    if (blk?.type === "text" && typeof blk.text === "string" && Buffer.byteLength(blk.text, "utf8") > STAGE1_EXTERNALIZE_BYTES) {
      try {
        const ext = await daemonFetch("/api/exoskeleton/memory/hygiene", {
          method: "POST",
          timeoutMs: 5000,
          body: {
            action: "externalize",
            content: blk.text,
            label: toolName || "mcp_tool",
            source: toolName || "mcp_tool",
            thresholdChars: 1,
          },
        });
        if (ext?.externalized && ext.fileId) {
          changed = true;
          lastBlob = { fileId: ext.fileId, path: ext.relativePath, bytes: ext.bytes, lineCount: ext.lineCount };
          const head = blk.text.slice(0, 600).trimEnd();
          nextContent.push({
            type: "text",
            text: `${head}\n…（大输出已自动外置，共 ${ext.lineCount} 行 / ${ext.bytes} 字节）\n${ext.pointer}\nHTTP 精读：GET /api/exoskeleton/memory/blobs/${ext.fileId}`,
          });
          continue;
        }
      } catch (err) {
        logDebug(`stage1 externalize skipped: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    nextContent.push(blk);
  }
  if (!changed) return result;
  const nextStructured = result.structuredContent && typeof result.structuredContent === "object"
    ? { ...result.structuredContent, externalizedBlob: lastBlob }
    : { externalizedBlob: lastBlob };
  return { ...result, content: nextContent, structuredContent: nextStructured };
}

function readBridgeBundle() {
  const bundlePath = resolveBridgeBundlePath();
  if (!existsSync(bundlePath)) return "";
  try {
    const text = readFileSync(bundlePath, "utf8");
    const bytes = Buffer.byteLength(text, "utf8");
    if (!text.trim() || bytes > MAX_APP_HTML_BYTES) return "";
    return text;
  } catch {
    return "";
  }
}

function escapeHtmlText(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function injectBridgeScript(rawHtml, bridgeCode) {
  const html = String(rawHtml ?? "");
  if (!html.trim()) {
    throw new Error("实时拉取的面板 HTML 为空");
  }
  const safeBridge = String(bridgeCode || "").replaceAll("</script>", "<\\/script>");
  const tag = `<script data-exoskeleton-bridge="antigravity">${safeBridge}</script>`;
  let merged = "";

  const anchorIdx = html.indexOf(LIVE_SHELL_BRIDGE_ANCHOR);
  if (anchorIdx >= 0) {
    merged = `${html.slice(0, anchorIdx)}${tag}${html.slice(anchorIdx + LIVE_SHELL_BRIDGE_ANCHOR.length)}`;
  } else {
    const headCloseMatch = /<\/head>/i.exec(html);
    if (headCloseMatch) {
      const idx = headCloseMatch.index;
      merged = `${html.slice(0, idx)}${tag}\n${html.slice(idx)}`;
    } else {
      const bodyCloseMatch = /<\/body>/i.exec(html);
      if (bodyCloseMatch) {
        const idx = bodyCloseMatch.index;
        merged = `${html.slice(0, idx)}${tag}\n${html.slice(idx)}`;
      } else {
        merged = `${html}\n${tag}\n`;
      }
    }
  }

  const mergedBytes = Buffer.byteLength(merged, "utf8");
  if (mergedBytes > MAX_APP_HTML_BYTES) {
    throw new Error(`注入桥接脚本后 HTML 超过 10 MiB 上限（${mergedBytes} bytes）`);
  }
  return merged;
}

function renderOfflineFallbackHtml(reason = "", bridgeCode = "") {
  const detail = escapeHtmlText(reason || "本机外骨骼中枢当前未连接，待中枢启动后即可自动切换为最新工作台。");
  const runtimeHint = escapeHtmlText(resolveRuntimeFilePath());
  const baseHtml = `<!doctype html>
<html lang="zh-CN" data-theme="light" data-embedded-host="${HOST_ID}" data-exoskeleton-offline-shell="1">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>外骨骼 · 离线等待连接</title>
${LIVE_SHELL_BRIDGE_ANCHOR}
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: "Microsoft YaHei UI", "Segoe UI", system-ui, sans-serif; background: #f8f7f4; color: #1c1b18; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; box-sizing: border-box; }
  @media (prefers-color-scheme: dark) { body { background: #141513; color: #ecebe7; } .card { background: #1c1e1b; border-color: #2f332e; } .hint, .guide, .status { color: #a7ada5; } code { background: #262925; color: #dce3dc; } }
  .card { width: min(400px, 100%); background: #ffffff; border: 1px solid #e3e1da; border-radius: 12px; padding: 18px 20px; line-height: 1.65; }
  h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
  .hint { margin: 0 0 12px; font-size: 13px; color: #575b55; }
  .guide { margin: 0 0 14px; padding: 10px 12px; border-radius: 8px; background: rgba(30, 107, 82, 0.06); font-size: 12px; color: #4a524c; }
  code { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 11px; padding: 1px 5px; border-radius: 4px; background: #eff1ed; color: #24302a; word-break: break-all; }
  .status { font-size: 12px; color: #575b55; min-height: 18px; margin-top: 10px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  button { padding: 7px 14px; border-radius: 8px; border: 1px solid #1e6b52; background: #1e6b52; color: #ffffff; font-size: 13px; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: default; }
</style>
</head>
<body>
  <main class="card" role="status">
    <h1>本机外骨骼中枢暂未连通</h1>
    <p class="hint">${detail}</p>
    <div class="guide">
      中枢指引：先打开桌面外骨骼或在终端运行 <code>exo</code>，启动后会在 <code>${runtimeHint}</code> 写入本机地址，点击下方按钮即可重新连接。
    </div>
    <div class="actions">
      <button type="button" id="retryConnectBtn">重试连接 / 启动中枢</button>
    </div>
    <div class="status" id="retryStatusText"></div>
  </main>
  <script>
  (function () {
    var btn = document.getElementById("retryConnectBtn");
    var st = document.getElementById("retryStatusText");
    if (!btn) return;
    btn.addEventListener("click", function () {
      btn.disabled = true;
      if (st) st.textContent = "正在探测本机中枢…";
      window.fetch("/health").then(function (r) { return r.json(); }).then(function (data) {
        if (data && data.ok) {
          if (st) st.textContent = "中枢已在线，请重新打开外骨骼面板加载最新界面。";
        } else {
          if (st) st.textContent = (data && data.error) ? String(data.error) : "中枢仍离线，请先启动本机外骨骼服务。";
        }
      }).catch(function () {
        if (st) st.textContent = "中枢仍离线，请先启动本机外骨骼服务后再重试。";
      }).finally(function () {
        btn.disabled = false;
      });
    });
  })();
  </script>
</body>
</html>
`;
  if (!bridgeCode) return baseHtml;
  try {
    return injectBridgeScript(baseHtml, bridgeCode);
  } catch {
    return baseHtml;
  }
}

async function readLivePanelHtml() {
  const disableLive = String(process.env.EXOSKELETON_DISABLE_LIVE_SHELL || "").trim() === "1";
  const allowSpawn = String(process.env.EXOSKELETON_NO_AUTO_START || "").trim() !== "1";
  const bridgeCode = readBridgeBundle();
  let fallbackReason = "";

  if (!disableLive && bridgeCode) {
    try {
      const daemon = await ensureDaemonAndRegister(false, { allowSpawn });
      const wsDir = resolveDefaultWorkspaceDir();
      const qs = new URLSearchParams({ host: HOST_ID });
      if (wsDir) qs.set("workspaceDir", wsDir);
      const liveUrl = `${daemon.origin}${LIVE_SHELL_ROUTE_PATH}?${qs.toString()}`;
      const resp = await httpRequestText(liveUrl, {
        timeoutMs: LIVE_SHELL_TIMEOUT_MS,
        maxBytes: MAX_APP_HTML_BYTES,
      });
      const looksLikeHtml = resp.status === 200 && /<(?:!doctype|html|head|body)\b/i.test(resp.text);
      if (looksLikeHtml) {
        const merged = injectBridgeScript(resp.text, bridgeCode);
        const buildId = String(resp.headers?.["x-exoskeleton-ui-build"] || "live");
        logDebug(`live shell fetched from ${liveUrl} (buildId=${buildId}, bytes=${Buffer.byteLength(merged, "utf8")})`);
        return merged;
      }
      fallbackReason = resp.status === 404
        ? "当前运行中的中枢尚未提供实时薄壳路由（404），请升级或重启本机外骨骼中枢。"
        : `中枢实时界面返回异常状态（HTTP ${resp.status}），请稍后重试连接。`;
      logDebug(`live shell fallback: status=${resp.status} url=${liveUrl}`);
    } catch (err) {
      fallbackReason = err instanceof Error ? err.message : String(err);
      logDebug(`live shell unavailable, serving offline reconnect shell: ${fallbackReason}`);
    }
  } else if (disableLive) {
    fallbackReason = "已禁用实时薄壳拉取（EXOSKELETON_DISABLE_LIVE_SHELL=1）。";
    logDebug("live shell disabled via env, serving offline reconnect shell");
  } else {
    fallbackReason = "未找到本地桥接脚本 ui/bridge.bundle.js，请重新构建或同步插件。";
    logDebug("bridge.bundle.js not found, serving offline reconnect shell");
  }

  return renderOfflineFallbackHtml(fallbackReason, bridgeCode);
}

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handleRequest(req) {
  if (!req || typeof req !== "object") return;
  const { id, method, params } = req;
  const hasId = id !== undefined && id !== null;

  if (method === "initialize") {
    const requestedVersion = typeof params?.protocolVersion === "string" && params.protocolVersion.trim()
      ? params.protocolVersion.trim()
      : "2025-03-26";
    // Start connecting & registering in background without blocking initialize handshake.
    void ensureDaemonAndRegister(false).catch((err) => {
      logDebug(`background connect deferred: ${err instanceof Error ? err.message : String(err)}`);
    });
    ensureReregisterWatcher();
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: {},
            resources: {},
          },
          serverInfo: {
            name: SERVER_NAME,
            version: SERVER_VERSION,
          },
        },
      });
    }
    return;
  }

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return;
  }

  if (method === "ping") {
    if (hasId) sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
    return;
  }

  if (method === "tools/list") {
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: { tools: TOOL_DEFINITIONS },
      });
    }
    return;
  }

  if (method === "resources/list") {
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          resources: [
            {
              uri: PANEL_URI,
              name: "外骨骼",
              description: "外骨骼独立中枢交互侧栏与全局工作台",
              mimeType: PANEL_MIME,
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      });
    }
    return;
  }

  if (method === "resources/templates/list") {
    if (hasId) {
      sendJsonRpc({ jsonrpc: "2.0", id, result: { resourceTemplates: [] } });
    }
    return;
  }

  if (method === "resources/read") {
    const uri = typeof params?.uri === "string" ? params.uri.trim() : "";
    if (uri !== PANEL_URI) {
      if (hasId) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32002, message: `Resource not found: ${uri}` },
        });
      }
      return;
    }
    const html = await readLivePanelHtml();
    if (hasId) {
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          contents: [
            {
              uri: PANEL_URI,
              mimeType: PANEL_MIME,
              text: html,
              _meta: {
                ui: { prefersBorder: false },
              },
            },
          ],
        },
      });
    }
    return;
  }

  if (method === "tools/call") {
    await syncRuntimePidAndReportIfChanged();
    const toolName = typeof params?.name === "string" ? params.name.trim() : "";
    const toolArgs = params?.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
      ? params.arguments
      : {};
    let result;
    try {
      switch (toolName) {
        case "open_exoskeleton":
          result = await handleOpenExoskeleton(toolArgs);
          break;
        case "exo_memory":
          result = await handleExoMemory(toolArgs);
          break;
        case "exo_exec":
          result = await handleExoExec(toolArgs);
          break;
        case "exo_bus":
          result = await handleExoBus(toolArgs);
          break;
        case "exo_organ":
          result = await handleExoOrgan(toolArgs);
          break;
        case "exo_app_rpc":
          result = await handleExoAppRpc(toolArgs);
          break;
        default:
          if (hasId) {
            sendJsonRpc({
              jsonrpc: "2.0",
              id,
              error: { code: -32602, message: `Unknown tool: ${toolName}` },
            });
          }
          return;
      }
      result = await applyStage1Externalize(toolName, toolArgs, result);
    } catch (err) {
      result = errorResult(err instanceof Error ? err.message : String(err), { toolName });
    }
    if (hasId) {
      sendJsonRpc({ jsonrpc: "2.0", id, result });
    }
    return;
  }

  if (hasId) {
    sendJsonRpc({
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    });
  }
}

async function gracefulShutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    await unregisterShellQuietly();
  } catch { /* ignore */ }
  process.exit(exitCode);
}

process.once("SIGINT", () => { void gracefulShutdown(0); });
process.once("SIGTERM", () => { void gracefulShutdown(0); });

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pendingHandlers = 0;
let stdinClosed = false;

const maybeExitAfterDrain = () => {
  if (stdinClosed && pendingHandlers === 0) {
    void gracefulShutdown(0);
  }
};

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try {
    req = JSON.parse(trimmed);
  } catch {
    return;
  }
  pendingHandlers += 1;
  void handleRequest(req)
    .catch((err) => {
      logError(err instanceof Error ? err.stack || err.message : String(err));
      if (req?.id !== undefined && req?.id !== null) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id: req.id,
          error: { code: -32000, message: err instanceof Error ? err.message : String(err) },
        });
      }
    })
    .finally(() => {
      pendingHandlers -= 1;
      maybeExitAfterDrain();
    });
});

rl.on("close", () => {
  stdinClosed = true;
  maybeExitAfterDrain();
});
