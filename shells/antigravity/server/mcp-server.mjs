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
import { randomUUID } from "node:crypto";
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
const MAX_SUBPAGE_BYTES = 4 * 1024 * 1024;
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

function httpRequestBuffer(targetUrl, opts = {}) {
  const timeoutMs = typeof opts.timeoutMs === "number" && opts.timeoutMs > 0 ? opts.timeoutMs : LIVE_SHELL_TIMEOUT_MS;
  const maxBytes = typeof opts.maxBytes === "number" && opts.maxBytes > 0 ? opts.maxBytes : MAX_SUBPAGE_BYTES;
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
          accept: "text/html, image/*, text/plain, */*;q=0.1",
          "accept-encoding": "identity",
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
            const err = new Error(`子页或资源体积超过 ${maxBytes} 字节上限`);
            err.code = "EXCEEDS_MAX_SUBPAGE_BYTES";
            done(err);
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          done(null, {
            status: res.statusCode || 0,
            headers: res.headers || {},
            buffer: Buffer.concat(chunks, totalBytes),
            bytes: totalBytes,
          });
        });
      },
    );

    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`拉取本机子页资源超时（${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();

    req.on("error", (err) => done(err));
    req.end();
  });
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
    try {
      const parsedOrigin = new URL(origin);
      if (parsedOrigin.protocol !== "http:" || !isLoopbackHostname(parsedOrigin.hostname)) return null;
      origin = parsedOrigin.origin;
    } catch {
      return null;
    }
    let apiBase = `${origin}/api/workbench-v2`;
    if (rawApiBase) {
      try {
        const parsedApi = new URL(rawApiBase);
        if (parsedApi.protocol === "http:" && isLoopbackHostname(parsedApi.hostname)) {
          apiBase = rawApiBase;
        }
      } catch { /* fallback to safe loopback apiBase */ }
    }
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
  if (parsed.protocol !== "http:" || !isLoopbackHostname(parsed.hostname)) {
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
  // Explicit pointer file inside `<exoHome>/repo-root.txt` takes priority over hardcoded defaults
  const pointerFile = join(resolveExoHome(), "repo-root.txt");
  if (existsSync(pointerFile)) {
    try {
      pushRoot(readFileSync(pointerFile, "utf8").trim());
    } catch { /* ignore */ }
  }
  // Running inside `<repo>/shells/antigravity`
  pushRoot(resolve(PLUGIN_ROOT, "..", ".."));
  // Installed inside `~/.gemini/config/plugins/exoskeleton-shell`
  pushRoot(resolve(PLUGIN_ROOT, "..", "..", "..", "antigravity", "scratch", "dsh-workbench-v2"));
  // Standard home-relative checkout
  pushRoot(join(homedir(), ".gemini", "antigravity", "scratch", "dsh-workbench-v2"));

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
const DAEMON_SUBPAGE_ALLOWED_EXACT = new Set(["/rooms", "/team", "/swarm", "/swarm/", "/peek"]);
const DAEMON_SUBPAGE_ALLOWED_PREFIXES = [
  "/api/workbench-v2/preview",
  "/api/exoskeleton/preview",
  "/api/exoskeleton/extensions/view",
  "/api/exoskeleton/ui/",
  "/api/exoskeleton/project-room/upload/",
  "/api/exoskeleton/mobile/files/download",
];

function isAllowedDaemonHttpPath(pathname) {
  return DAEMON_HTTP_ALLOWED_EXACT.has(pathname) || DAEMON_HTTP_ALLOWED_PREFIXES.some((p) => pathname.startsWith(p));
}

function isAllowedDaemonSubpagePath(pathname) {
  if (DAEMON_SUBPAGE_ALLOWED_EXACT.has(pathname)) return true;
  for (const pre of DAEMON_SUBPAGE_ALLOWED_PREFIXES) {
    if (pre.endsWith("/")) {
      if (pathname.startsWith(pre)) return true;
    } else if (pathname === pre || pathname.startsWith(`${pre}/`)) {
      return true;
    }
  }
  return false;
}

function validateDaemonSubpagePath(rawPath) {
  if (typeof rawPath !== "string") return { ok: false, error: "缺少子页资源路径 path" };
  const clean = rawPath.trim();
  if (!clean || !clean.startsWith("/") || /[\r\n\0\\@]/.test(clean) || clean.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(clean)) {
    return { ok: false, error: "拒绝访问非本机或包含非法字符的子页路径" };
  }
  if (/%2e/i.test(clean) || clean.includes("..")) {
    return { ok: false, error: "拒绝路径穿越或编码绕过路径" };
  }
  let parsed;
  try {
    parsed = new URL(clean, "http://127.0.0.1");
  } catch {
    return { ok: false, error: "子页路径格式无效" };
  }
  if (parsed.origin !== "http://127.0.0.1") {
    return { ok: false, error: "禁止跨主机访问" };
  }
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    return { ok: false, error: "子页路径编码无效" };
  }
  if (
    parsed.pathname.includes("..") ||
    decodedPath.includes("..") ||
    decodedPath.includes("\\") ||
    decodedPath.includes("\0") ||
    !isAllowedDaemonSubpagePath(parsed.pathname) ||
    !isAllowedDaemonSubpagePath(decodedPath)
  ) {
    return { ok: false, error: "仅允许访问白名单同源子页与预览路径（/rooms、/team、/swarm、/peek、/api/workbench-v2/preview* 等）" };
  }
  return { ok: true, pathname: parsed.pathname, path: `${parsed.pathname}${parsed.search}` };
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

const EMULATOR_HINT_RE = /(?:^|[\s._:/-])(?:sdk_gphone\w*|sdk_phone\w*|emulator(?:-\d+)?|generic_x86(?:_64)?|goldfish|ranchu|vbox86p?|genymotion|bluestacks)|android\s+sdk\s+built\s+for/i;
const DIRECT_RELAY_CMD_TYPES = new Set([
  "ping", "status", "ocr", "decision_push", "edge_task", "edge_tasks",
  "background_task", "mobile_action", "update_available",
]);

function isEmulatorDeviceHint(deviceName = "", deviceId = "") {
  const combined = `${String(deviceName || "")} ${String(deviceId || "")}`.trim();
  return Boolean(combined) && EMULATOR_HINT_RE.test(combined);
}

function parseIsoTimeMs(raw) {
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw !== "string" || !raw.trim()) return 0;
  const ms = Date.parse(raw);
  return Number.isFinite(ms) ? ms : 0;
}

function mobileDeviceTier(dev) {
  const online = Boolean(dev?.online);
  const emu = Boolean(dev?.isEmulator);
  if (online && !emu) return 3;
  if (online && emu) return 2;
  if (!online && !emu) return 1;
  return 0;
}

function compareUnifiedDevices(a, b) {
  const tierDiff = mobileDeviceTier(b) - mobileDeviceTier(a);
  if (tierDiff !== 0) return tierDiff;
  const prefDiff = Number(Boolean(b?.preferred)) - Number(Boolean(a?.preferred));
  if (prefDiff !== 0) return prefDiff;
  const streamDiff = Number(Boolean(b?.streaming)) - Number(Boolean(a?.streaming));
  if (streamDiff !== 0) return streamDiff;
  const pollDiff = Number(Boolean(b?.polling)) - Number(Boolean(a?.polling));
  if (pollDiff !== 0) return pollDiff;
  const msDiff = parseIsoTimeMs(b?.lastSeenAt) - parseIsoTimeMs(a?.lastSeenAt);
  if (msDiff !== 0) return msDiff;
  return String(b?.lastSeenAt || "").localeCompare(String(a?.lastSeenAt || ""));
}

function normalizeKnownDeviceRecord(raw, { fromLegacy = false } = {}) {
  const deviceId = String(raw?.deviceId || raw?.id || "").trim();
  if (!deviceId) return null;
  const deviceName = String(raw?.deviceName || raw?.name || raw?.host || deviceId).trim() || deviceId;
  const online = Boolean(raw?.online || raw?.connected || raw?.streaming || raw?.polling);
  const streaming = Boolean(raw?.streaming || raw?.connected);
  const polling = Boolean(raw?.polling);
  const transport = String(raw?.transport || (streaming ? "e2ee_stream" : (fromLegacy ? "legacy_lan" : "remote_e2ee"))).trim();
  const isEmulator = raw?.isEmulator === true || isEmulatorDeviceHint(deviceName, deviceId);
  return {
    deviceId,
    deviceName,
    ...(raw?.appVersion ? { appVersion: String(raw.appVersion).trim() } : {}),
    isEmulator,
    online,
    transport,
    lastSeenAt: String(raw?.lastSeenAt || "").trim(),
    preferred: Boolean(raw?.preferred),
    streaming,
    polling,
    pendingCommands: Number(raw?.pendingCommands || 0),
    ...(fromLegacy ? { legacy: true } : {}),
  };
}

function mergeUnifiedMobileDevices({ unifiedDevices = [], relayDevices = [], streamDevices = [], legacyDevices = [] } = {}) {
  const byId = new Map();
  const upsert = (raw, opts = {}) => {
    const rec = normalizeKnownDeviceRecord(raw, opts);
    if (!rec) return;
    const prev = byId.get(rec.deviceId);
    if (!prev) {
      byId.set(rec.deviceId, rec);
      return;
    }
    if (opts.fromLegacy) {
      if (rec.deviceName !== rec.deviceId && prev.deviceName === prev.deviceId) {
        prev.deviceName = rec.deviceName;
        prev.isEmulator = Boolean(prev.isEmulator || isEmulatorDeviceHint(prev.deviceName, prev.deviceId));
      }
      if (rec.online && !prev.online) {
        prev.online = true;
        prev.transport = "legacy_lan";
      }
      return;
    }
    if (rec.deviceName !== rec.deviceId && (prev.deviceName === prev.deviceId || prev.legacy)) {
      prev.deviceName = rec.deviceName;
    }
    if (rec.appVersion && !prev.appVersion) prev.appVersion = rec.appVersion;
    if (rec.streaming) {
      prev.streaming = true;
      prev.online = true;
      prev.transport = "e2ee_stream";
    } else if (rec.online) {
      prev.online = true;
    }
    if (rec.polling) prev.polling = true;
    if (rec.preferred) prev.preferred = true;
    if (parseIsoTimeMs(rec.lastSeenAt) > parseIsoTimeMs(prev.lastSeenAt)) {
      prev.lastSeenAt = rec.lastSeenAt;
    }
    prev.isEmulator = Boolean(prev.isEmulator || rec.isEmulator || isEmulatorDeviceHint(prev.deviceName, prev.deviceId));
    delete prev.legacy;
  };

  for (const d of unifiedDevices) upsert(d, { fromLegacy: d?.legacy === true });
  for (const d of relayDevices) upsert(d, { fromLegacy: false });
  for (const d of streamDevices) {
    upsert({
      deviceId: d?.deviceId,
      deviceName: d?.deviceName || d?.deviceId,
      appVersion: d?.appVersion,
      connected: d?.connected === true,
      online: d?.connected === true,
      streaming: d?.connected === true,
      transport: "e2ee_stream",
      lastSeenAt: d?.lastSeenAt || "",
    }, { fromLegacy: false });
  }
  for (const d of legacyDevices) upsert(d, { fromLegacy: true });
  return [...byId.values()].sort(compareUnifiedDevices);
}

async function fetchUnifiedMobileView({ refresh = false, includeLegacyState = false } = {}) {
  const statusPath = refresh ? "/api/exoskeleton/mobile/status?refresh=1" : "/api/exoskeleton/mobile/status";
  const [mobileStatus, relayStatus, streamStatus, frpStatus, legacyState] = await Promise.all([
    daemonFetch(statusPath, { method: "GET", timeoutMs: 5000 }).catch(() => null),
    daemonFetch("/api/exoskeleton/mobile/relay/status", { method: "GET", timeoutMs: 4000 }).catch(() => null),
    daemonFetch("/api/exoskeleton/e2ee/stream/status", { method: "GET", timeoutMs: 4000 }).catch(() => null),
    daemonFetch("/api/exoskeleton/remote/frp/config", { method: "GET", timeoutMs: 4000 }).catch(() => null),
    includeLegacyState ? daemonFetch("/state", { method: "GET", timeoutMs: 3000 }).catch(() => null) : Promise.resolve(null),
  ]);

  const legacyMc = legacyState?.mobileCompanion && typeof legacyState.mobileCompanion === "object" ? legacyState.mobileCompanion : null;
  const legacyDevices = [];
  if (Array.isArray(legacyMc?.knownDevices)) legacyDevices.push(...legacyMc.knownDevices);
  const legDev = legacyMc?.mobileDevice && typeof legacyMc.mobileDevice === "object" ? legacyMc.mobileDevice : null;
  const legLink = legacyMc?.companionLinkState && typeof legacyMc.companionLinkState === "object" ? legacyMc.companionLinkState : null;
  if (legLink?.deviceId || legDev?.deviceId) {
    legacyDevices.push({
      deviceId: legLink?.deviceId || legDev?.deviceId,
      deviceName: legLink?.deviceName || legDev?.deviceName || legLink?.deviceId || legDev?.deviceId,
      online: legLink?.status === "connected" || Boolean(legDev?.online),
      lastSeenAt: legDev?.lastSeenAt || "",
    });
  }

  const backendUnified = mobileStatus?.unifiedMobile && typeof mobileStatus.unifiedMobile === "object"
    ? mobileStatus.unifiedMobile
    : null;
  const devices = mergeUnifiedMobileDevices({
    unifiedDevices: Array.isArray(backendUnified?.devices) ? backendUnified.devices : [],
    relayDevices: Array.isArray(relayStatus?.devices) ? relayStatus.devices : [],
    streamDevices: Array.isArray(streamStatus?.devices) ? streamStatus.devices : [],
    legacyDevices,
  });
  const onlineDevices = devices.filter((d) => d.online);
  const activeDevice = onlineDevices[0] || null;
  const realDeviceOnlineCount = onlineDevices.filter((d) => !d.isEmulator).length;
  const offlineEmulatorCount = devices.filter((d) => !d.online && d.isEmulator).length;

  const frpRunning = Boolean(frpStatus?.frpc?.running || backendUnified?.tunnel?.frp?.running);
  const frpPublicUrl = String(frpStatus?.config?.publicBaseUrl || backendUnified?.tunnel?.frp?.publicBaseUrl || "").trim();
  const tunnel = backendUnified?.tunnel || {
    running: frpRunning || Boolean(mobileStatus?.remote?.cloudflareRunning),
    mode: frpRunning ? (frpStatus?.frpc?.mode || "frp") : (mobileStatus?.remote?.cloudflareRunning ? "cloudflare" : "none"),
    publicUrl: frpPublicUrl || (Array.isArray(mobileStatus?.remote?.remoteUrls) ? String(mobileStatus.remote.remoteUrls[0] || "") : ""),
    ingressListening: Boolean(frpStatus?.ingress?.listening),
    ingressPort: Number(frpStatus?.ingress?.port || 0),
    localIngressAlive: Boolean(frpStatus?.ingress?.listening),
    frp: {
      configured: Boolean(frpStatus?.configured?.configured || frpStatus?.config?.enabled),
      running: frpRunning,
      mode: String(frpStatus?.frpc?.mode || "none"),
      publicBaseUrl: frpPublicUrl,
      ingressListening: Boolean(frpStatus?.ingress?.listening),
      ingressPort: Number(frpStatus?.ingress?.port || 0),
      probeOk: Boolean(frpStatus?.probe?.ok || frpStatus?.lastReachable?.reachable),
      lastError: String(frpStatus?.frpc?.error || frpStatus?.ingress?.error || ""),
    },
    remoteUrls: Array.isArray(mobileStatus?.remote?.remoteUrls) ? mobileStatus.remote.remoteUrls : [],
  };

  let diagnosis = typeof backendUnified?.diagnosis === "string" && backendUnified.diagnosis.trim() ? backendUnified.diagnosis.trim() : "";
  if (activeDevice && !activeDevice.isEmulator && (!diagnosis || /未连上|暂无在线/.test(diagnosis))) {
    diagnosis = activeDevice.streaming || activeDevice.transport === "e2ee_stream"
      ? `手机真机（${activeDevice.deviceName}）已通过 4G/加密长连接在线，可直接操控`
      : `手机真机（${activeDevice.deviceName}）已通过统一通道在线，可直接操控`;
  } else if (!diagnosis) {
    if (activeDevice && activeDevice.isEmulator) {
      diagnosis = `当前仅安卓模拟器（${activeDevice.deviceName}）在线，真机尚未连接`;
    } else if (tunnel.running || tunnel.ingressListening) {
      diagnosis = `公网隧道运行正常${tunnel.publicUrl ? `（${tunnel.publicUrl}）` : ""}，但手机当前未连上加密长连接，请在手机打开 ShellMind 前台恢复连接`;
    } else {
      diagnosis = "当前暂无在线手机设备，且未启用公网加密隧道；请在手机 ShellMind 输入配对码或扫码连接";
    }
  }

  const legacyOnline = Boolean(
    legacyMc && (legacyMc.companionLinkState?.status === "connected" || legacyMc.mobileDevice?.online === true),
  );
  const pendingPairRequests = Array.isArray(legacyMc?.pendingPairRequests) ? legacyMc.pendingPairRequests.slice(0, 8) : [];

  return {
    online: onlineDevices.length > 0,
    onlineCount: onlineDevices.length,
    realDeviceOnlineCount,
    offlineEmulatorCount,
    transport: activeDevice ? activeDevice.transport : (tunnel.running ? tunnel.mode : "offline"),
    activeDevice,
    devices,
    tunnel,
    diagnosis,
    legacyOnline,
    legacyMounted: Boolean(legacyMc || (Array.isArray(legacyState?.tools) && legacyState.tools.some((t) => t?.name === "wb_mobile"))),
    legacyLanListening: Boolean(legacyMc?.lanListening),
    legacyLanPort: Number(legacyMc?.lanPort || 0),
    pendingPairRequests,
    mobileStatus,
    relayStatus,
    streamStatus,
    frpStatus,
    legacyState,
  };
}

function formatDeviceBriefLine(d) {
  const kind = d.isEmulator ? "模拟器" : "真机";
  const status = d.online ? "在线" : "离线";
  const pref = d.preferred ? " [首选]" : "";
  const seen = d.lastSeenAt ? ` · 最近活跃 ${d.lastSeenAt}` : "";
  return `- ${d.deviceName} (${d.deviceId})｜${kind}｜${status}${pref}｜通道 ${d.transport || "unknown"}${seen}`;
}

function extractImagesFromMobilePayload(raw) {
  const collected = [];
  const seenB64 = new Set();
  const pushImg = (b64, mimeType = "image/jpeg") => {
    if (typeof b64 !== "string") return;
    const clean = b64.trim();
    if (!clean || seenB64.has(clean)) return;
    seenB64.add(clean);
    collected.push({ mimeType: mimeType || "image/jpeg", base64: clean });
  };
  const stripObj = (obj) => {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return obj;
    const out = {};
    for (const [k, v] of Object.entries(obj)) {
      if (k === "images" && Array.isArray(v)) {
        for (const img of v) {
          if (img && typeof img.base64 === "string" && img.base64) pushImg(img.base64, img.mimeType || "image/jpeg");
        }
        continue;
      }
      if ((k === "screenshotJpegB64" || k === "imageJpegB64" || k === "jpegBase64" || k === "screenshotBase64" || k === "imageBase64") && typeof v === "string" && v.trim()) {
        pushImg(v, "image/jpeg");
        continue;
      }
      if (k === "_mcpImages") continue;
      if (k === "result" && v && typeof v === "object" && !Array.isArray(v)) {
        out[k] = stripObj(v);
      } else {
        out[k] = v;
      }
    }
    return out;
  };
  const cleanData = stripObj(raw);
  const extraBlocks = collected.slice(0, 3).map((img) => ({ type: "image", data: img.base64, mimeType: img.mimeType }));
  if (extraBlocks.length > 0 && cleanData && typeof cleanData === "object" && !Array.isArray(cleanData)) {
    cleanData.imageCount = collected.length;
  }
  return { cleanData, extraBlocks };
}

async function fetchPendingCompanionAnnotations(workspaceDir = "") {
  try {
    const qs = new URLSearchParams({ unreadOnly: "1" });
    if (workspaceDir) {
      qs.set("workspaceDir", workspaceDir);
      qs.set("includeGlobal", "1");
    }
    const res = await daemonFetch(`/api/exoskeleton/companion/annotations?${qs.toString()}`, {
      method: "GET",
      timeoutMs: 2500,
    });
    return Array.isArray(res?.annotations) ? res.annotations : [];
  } catch {
    return [];
  }
}

function formatCompanionAnnotationBanner(annotations) {
  if (!Array.isArray(annotations) || annotations.length === 0) return "";
  const latest = annotations[0];
  const src = String(latest?.source || "companion");
  const ref = latest?.targetRef ? ` @ ${latest.targetRef}` : "";
  const preview = String(latest?.note || "").replace(/\s+/g, " ").trim().slice(0, 120);
  return `【外部伴生画布批注提醒】存在 ${annotations.length} 条未读人类批注（最新来自 ${src}${ref}：「${preview}」），请优先处理后再继续。`;
}

function summarizeMobile(state, mobilePass = null, remoteStatus = null, unifiedMobile = null) {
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
  const unifiedOnline = Boolean(unifiedMobile?.online);
  const unifiedActive = unifiedMobile?.activeDevice || null;
  const unifiedDevices = Array.isArray(unifiedMobile?.devices) ? unifiedMobile.devices : [];
  const unifiedDiagnosis = typeof unifiedMobile?.diagnosis === "string" ? unifiedMobile.diagnosis : "";
  if (!mc || typeof mc !== "object") {
    return {
      mounted: unifiedOnline || unifiedDevices.length > 0,
      status: unifiedOnline ? "connected" : "uninstalled",
      statusLabel: unifiedOnline ? "已连接在线" : "待启用手机连接",
      deviceName: unifiedActive?.deviceName || "",
      deviceId: unifiedActive?.deviceId || "",
      online: unifiedOnline,
      transport: unifiedMobile?.transport || "offline",
      lanListening: false,
      lanPort: 0,
      candidateUrls: [],
      hostName,
      lanUrl,
      remoteWebUrl,
      remote: remoteSummary,
      knownDevices: unifiedDevices,
      pendingPairRequests: [],
      hasActivePairingCode: Boolean(precomputedPairCode),
      pairingCodeExpiresAt: precomputedExpiresAt,
      precomputedPairCode,
      precomputedExpiresAt,
      summary: unifiedDiagnosis || "复制一码全包配对链接或输入 6 位连接码，即可局域网、热点与加密远程直连电脑外骨骼。",
      diagnosis: unifiedDiagnosis,
      tunnel: unifiedMobile?.tunnel || null,
      recentApps: [],
      savedRecipes: [],
    };
  }
  const link = mc.companionLinkState && typeof mc.companionLinkState === "object" ? mc.companionLinkState : {};
  const dev = mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : {};
  const legacyOnline = link.status === "connected" || Boolean(dev.online);
  const online = unifiedOnline || legacyOnline;
  const status = online ? "connected" : String(link.status || "unpaired");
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
  const knownDevices = unifiedDevices.length > 0
    ? unifiedDevices
    : (Array.isArray(mc.knownDevices)
      ? mc.knownDevices.slice(0, 8).map((d) => normalizeKnownDeviceRecord(d, { fromLegacy: true })).filter(Boolean).sort(compareUnifiedDevices)
      : []);
  return {
    mounted: true,
    status,
    statusLabel: statusMap[status] || status,
    online,
    transport: unifiedActive?.transport || (legacyOnline ? "legacy_lan" : (unifiedMobile?.transport || "offline")),
    deviceName: unifiedActive?.deviceName || link.deviceName || dev.deviceName || manifest.name || "",
    deviceId: unifiedActive?.deviceId || link.deviceId || dev.deviceId || "",
    lanListening: Boolean(mc.lanListening),
    lanPort: Number(mc.lanPort || 0),
    candidateUrls: Array.isArray(mc.candidateUrls) ? mc.candidateUrls.slice(0, 6) : [],
    hostName,
    lanUrl,
    remoteWebUrl,
    remote: remoteSummary,
    knownDevices,
    pendingPairRequests: Array.isArray(mc.pendingPairRequests) ? mc.pendingPairRequests.slice(0, 6) : [],
    hasActivePairingCode: Boolean(mc.hasActivePairingCode || precomputedPairCode),
    pairingCodeExpiresAt: mc.pairingCodeExpiresAt || precomputedExpiresAt,
    precomputedPairCode,
    precomputedExpiresAt,
    summary: unifiedDiagnosis || (typeof mc.companionSummary === "string" ? mc.companionSummary : ""),
    diagnosis: unifiedDiagnosis,
    tunnel: unifiedMobile?.tunnel || null,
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

  const [health, caps, state, parts, mobilePass, cortexCards, surfaceState, remoteStatus, mobileHostsRes, mobileStatusRes, pairUriRes, memorySync, safetyStatus, blindReviewState] = await Promise.all([
    daemonFetch("/health", { method: "GET", timeoutMs: 2000 }).catch(() => ({ ok: true, pid: daemon.pid, version: daemon.version })),
    daemonFetch("/capabilities", { method: "GET", timeoutMs: 2500 }).catch(() => ({ ok: true, connectedShells: [], effectiveCapabilities: [] })),
    statePromise,
    daemonFetch(`/parts${wsParam}`, { method: "GET", timeoutMs: 3000 }).catch(() => ([])),
    daemonFetch("/mobile/precomputed-pass", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/memory/cards", { method: "GET", timeoutMs: 3000 }).catch(() => null),
    daemonFetch(`/api/exoskeleton/surface/state${wsParam}`, { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/remote/status", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/mobile/hosts", { method: "GET", timeoutMs: 2500 }).catch(() => null),
    daemonFetch("/api/exoskeleton/mobile/status", { method: "GET", timeoutMs: 2500 }).catch(() => null),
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
  const mobileSummary = summarizeMobile(state, mobilePass, remoteStatus, mobileStatusRes?.unifiedMobile || null);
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
      "直连本机无向量三轨记忆与统一知识源引擎：支持盲审与多扩词混合搜索(search)、只读历史钻取(probe)、按行精读(read，支持外骨骼记忆与 external/* 只读外部知识源)、目录树(tree)、增量演进/提案(propose)、标过时归档(mark_stale)、只读外部知识源统一管理(sources/discover_sources/mount_source/toggle_source/remove_source)、长期偏好可查可撤回(save_preference/list_preferences/revoke_preference)、单次任务事实隔离(save_ephemeral)与「照上次的来」安全复现(recall_recipe)、上下文减脂/切窗(hygiene/handoff)及换机同步(sync)，并兼容旧 catalog/save。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["search", "probe", "read", "tree", "propose", "mark_stale", "sources", "discover_sources", "mount_source", "toggle_source", "remove_source", "save_preference", "list_preferences", "revoke_preference", "save_ephemeral", "recall_recipe", "sync", "hygiene", "handoff", "catalog", "save"],
          description:
            "操作类型：search（三轨搜索返线索卡，覆盖外骨骼记忆与已接入外部知识源）| probe（隔离只读历史钻取）| read（强制行号区间精读，支持 external/<sourceId>/...）| tree（浏览结构与时间目录树）| propose（增量演进正面认知或提交 canon 提案）| mark_stale（显式标过时移入 archive）| sources（列出已接入的本机只读知识源与自有记忆汇总）| discover_sources（全机扫描本地知识库、AI 技能与规则目录）| mount_source（以只读方式接入外部文件夹）| toggle_source（启用或停用已接入知识源）| remove_source（移出搜索索引，不删原文件）| save_preference/list_preferences/revoke_preference（长期偏好管理）| save_ephemeral（单次任务事实隔离）| recall_recipe（安全复现偏好）| sync（换机同步）| hygiene/handoff（上下文减脂与切窗）| catalog/save（兼容旧资料库操作）。",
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
        appliesTo: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "op=save_preference 时的适用范围（默认全局 *；也支持中文场景词或项目名，如 \"写报告\" 或 [\"论文\", \"PPT\"]）。" },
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
        sourceId: { type: "string", description: "外部知识源 ID（op=toggle_source / remove_source / read 时使用，也兼容 id）。" },
        origin: {
          type: "string",
          enum: ["external_source", "vault_mount"],
          description: "可选：显式指定来源命名空间（external_source 只读外部知识源 | vault_mount 旧资料库），避免同名 ID 混淆。",
        },
        label: { type: "string", description: "外部知识源显示名称（op=mount_source 时可选）。" },
        kind: {
          type: "string",
          enum: ["kb_dir", "skills_dir", "rules_dir", "custom"],
          description: "外部知识源分类（op=mount_source 时可选：kb_dir | skills_dir | rules_dir | custom）。",
        },
        enabled: { type: "boolean", description: "是否启用外部知识源（op=toggle_source / mount_source 时使用）。" },
        extraSearchRoots: {
          type: "array",
          items: { type: "string" },
          description: "可选：附加扫描根目录列表（op=discover_sources 时使用）。",
        },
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
          description: "op=undo 时的子动作：list（查看可撤回快照/提交，默认）| snapshot（改前留底快照，支持 Word/PDF/PPT/文本等 <=20MB 常规文件，直接传绝对 filePath 可自动定位所在目录）| revert（无损撤回）。",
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
        deviceId: { type: "string", description: "可选：op=mobile 指定目标手机设备 ID，或 op=mobile_pair(remove/select) 指定要移除/设为首选的设备 ID。" },
        pairAction: {
          type: "string",
          enum: ["code", "list", "approve", "reject", "ticket", "discover", "prune_emulators", "remove", "select"],
          description: "op=mobile_pair 时的子动作：code(生成 6 位配对码，默认) | list(列出全部已知设备明细与待审请求) | prune_emulators(一键清理离线僵尸模拟器) | remove(按 deviceId 移除设备) | select(按 deviceId 设首选真机) | discover(优先返回统一通道在线设备与真机) | approve/reject/ticket。",
        },
        requestId: { type:"string", description:"保存请求号，或手机配对审批的原请求号（可选）。" },
        expectedVersion: { type:"string",description:"原先核对的 currentVersionId（可选，建议配合 expectedSha256 防覆盖手改）。" },
        expectedSha256:{type:"string",description:"原先核对的完整 currentSha256（可选，建议传入防覆盖手改）。"},
        content:{type:"string",description:"artifact_write 的完整 UTF-8 正文（最多 1 MiB）；op=preview 且 previewOp=register 时也可作 html 别名直出网页预览（<=512KB）。"},
        previewOp: {
          type: "string",
          enum: ["list", "register", "switch", "approve", "remove", "prune"],
          description: "op=preview 时的子动作，默认 list（支持 remove / prune 精简登记列表，绝不删除磁盘源文件）。",
        },
        html: { type: "string", description: "op=preview 且 previewOp=register 时可直接传入完整 HTML 字符串（<=512KB），自动落盘到 .workbench/preview/quick-*.html 并默认切换返回预览 URL。" },
        autoSwitch: { type: "boolean", description: "op=preview 且 previewOp=register 直传 html/content 时是否自动切换为当前预览，默认 true。" },
        filePath: { type: "string", description: "op=undo(snapshot) 可直接传本机绝对路径或工作区相对路径（支持 Word/PDF/PPT/图片/文本，单文件 <=20MB）；预览登记可传待预览文件或图集目录；成品守卫用项目相对路径。" },
        versionId: { type: "string", description: "预览版本 ID（previewOp=register 时可省略自动生成；switch|approve 时必填）。" },
        versionIds: { type: "array", items: { type: "string" }, description: "op=preview 且 previewOp=remove 时要批量移出列表的版本 ID（不删磁盘原件）。" },
        keepVersionIds: { type: "array", items: { type: "string" }, description: "op=preview 且 previewOp=prune 时要显式保留的版本 ID。" },
        keepLatest: { type: "number", description: "op=preview 且 previewOp=prune 时保留最新 N 条登记预览（默认保留已定稿项）。" },
        dedupeByLabel: { type: "boolean", description: "op=preview 且 previewOp=prune 时按同名标签去重仅留最新。" },
        includeApproved: { type: "boolean", description: "op=preview 且 previewOp=prune 时是否连同已定稿项一并裁剪，默认 false。" },
        replaceSameLabel: { type: "boolean", description: "op=preview 且 previewOp=register 时若存在同名 label 条目是否原地更新替代。" },
        label: { type: "string", description: "预览标题标签（previewOp=register）。" },
        kind: { type: "string", enum: ["web", "html", "images", "markdown", "table"], description: "可选预览类型。" },
        items: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", properties: { path: { type: "string" }, label: { type: "string" } } }] }, description: "可选多图预览列表：路径字符串数组，或 { path, label } 对象数组。" },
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
      "外骨骼总线：全知目录与资产盘点(manifest/assets/status/capabilities/directory)、跨宿主借力(borrow)、跨软件搜会话与传话唤醒(sessions 优先传 query/keyword 筛选，勿传 full=true；send_session 传 targetSessionId+wake=\"existing\" 默认直达已有会话不新建窗口，目标忙时安全排队不打断，唯一 targetSessionId 可自动匹配 targetHostId；session_status/read_delivery/ack_delivery)、脱敏交接包与完工卡(handoff_pack/handoff_ready)、远程手机中转与隧道(mobile_relay/frp_status)、工作区快照与策略边界(overview/snooze_question/policies/set_policy/check_policy/notify_policy/quiet_digest)、时间线与离线交接便笺(sync/timeline/handoff/handoff_status/inbox/ack_handoff；handoff 仅留离线便笺，即时唤醒传话请用 send_session)。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["manifest", "assets", "status", "capabilities", "directory", "borrow", "sessions", "send_session", "session_status", "read_delivery", "ack_delivery", "handoff_pack", "handoff_ready", "mobile_relay", "frp_status", "overview", "snooze_question", "policies", "set_policy", "check_policy", "notify_policy", "quiet_digest", "sync", "timeline", "handoff", "handoff_status", "inbox", "ack_handoff"],
          description:
            "操作：manifest(紧凑全知目录) | assets(本机资产，refresh=true重扫) | status/capabilities/directory(中枢状态、能力与可借地图) | borrow(跨宿主借力) | sessions(找在线会话，优先传 query/keyword 过滤，勿传 full=true) | send_session(传话并唤醒已有会话，带 targetSessionId+wake=\"existing\" 默认不建新窗) / session_status / read_delivery / ack_delivery | handoff_pack/handoff_ready(脱敏交接包/完工卡) | mobile_relay/frp_status(公网手机/隧道) | overview(工作区快照) | snooze_question(待决暂收) | policies/set_policy/check_policy/notify_policy/quiet_digest(调度与边界策略) | sync/timeline(同步与时间线) | handoff/handoff_status/inbox/ack_handoff(仅留离线交接便笺)。",
        },
        capability: { type: "string", description: "borrow 借用能力 ID（如 host.delegate）。" },
        targetHostId: { type: "string", description: "borrow / send_session / sessions 目标宿主 ID（send_session 传唯一 targetSessionId 时可省略由中枢自动匹配）。" },
        hostId: { type: "string", description: "sessions / session_status / read_delivery 宿主筛选。" },
        limit: { type: "number", description: "sessions 返回条数上限（紧凑模式默认 20，最大 200；全量模式可选截断）。" },
        query: { type: "string", description: "sessions 模糊筛选关键词（按标题、项目名、工作区路径、会话 ID 大小写不敏感匹配，找会话首选）。" },
        keyword: { type: "string", description: "sessions query 的别名，大小写不敏感模糊过滤。" },
        fromSessionId: { type: "string", description: "send_session 原发件会话 ID（默认自动附带当前 ANTIGRAVITY_CONVERSATION_ID，环境缺失时可显式传入以支持按投递编号定向回信）。" },
        mode: { type: "string", enum: ["existing", "new", "auto"], description: "send_session 模式：传了 targetSessionId 时默认走 existing 不新建窗口，可省略。" },
        wake: { type: "string", enum: ["existing", "queue"], description: "发往反重力已有会话：existing 直接唤醒（需 UUID 与稳定 idempotencyKey，对方正在忙也会安全排队不打断），queue 仅留信。" },
        model: { type: "string", description: "send_session(new) 可选模型。" },
        provider: { type: "string", description: "send_session 可选提供方。" },
        projectId: { type: "string", description: "send_session 新建 Antigravity 会话时的项目 ID。" },
        waitForReply: { type: "boolean", description: "send_session 是否等待回复。" },
        deliveryId: { type: "string", description: "session_status / read_delivery / ack_delivery 投递编号。" },
        forHost: { type: "string", description: "read_delivery 宿主筛选，默认 antigravity。" },
        forSessionId: { type: "string", description: "read_delivery 会话筛选（按 deliveryId 可读已签收原件）。" },
        status: { type: "string", enum: ["acknowledged", "in_progress", "done"], description: "ack_delivery 签收状态。" },
        summary: { type: "string", description: "ack_delivery 签收摘要。" },
        evidence: { type: "string", description: "ack_delivery 签收证据。" },
        messageSha256: { type: "string", description: "ack_delivery 可选正文 SHA-256。" },
        conversationId: { type: "string", description: "send_session / session_status 目标对话 ID。" },
        tryLiveWake: { type: "boolean", description: "handoff 是否直达原会话，只留便笺传 false。" },
        targetWorkspaceDir: { type: "string", description: "handoff 目标项目路径（只读不改文件）。" },
        targetSessionId: { type: "string", description: "send_session / session_status / handoff 目标会话 ID。" },
        title: { type: "string", description: "handoff 标题。" },
        attachments: { type: "array", items: { type: "string" }, description: "handoff 参考文件路径列表。" },
        idempotencyKey: { type: "string", description: "send_session / handoff 稳定请求号，重试沿用原号。" },
        noteId: { type: "string", description: "inbox / handoff_status / ack_handoff 便笺 ID。" },
        reply: { type: "string", description: "ack_handoff 签收回执。" },
        task: { type: "string", description: "borrow 任务说明。" },
        action: { type: "string", description: "borrow(rpc) 动作名，默认 run。" },
        args: { type: "object", additionalProperties: true, description: "borrow(rpc) 结构化参数。" },
        dryRun: { type: "boolean", description: "borrow 设为 true 仅预检不执行。" },
        idempotent: { type: "boolean", description: "borrow 是否只读可重放，默认 false。" },
        timeoutMs: { type: "number", description: "borrow 超时毫秒（默认 15000，上限 45000）。" },
        to: { type: "string", description: "sync 接收者（@coordinator / @human / broadcast）。" },
        topic: { type: "string", description: "sync 主题键。" },
        message: { type: "string", description: "sync / send_session / handoff 正文。" },
        ticketId: { type: "string", description: "可选关联工单号。" },
        urgent: { type: "boolean", description: "可选是否紧急。" },
        needDecision: { type: "boolean", description: "可选是否登记待拍板。" },
        options: { type: "array", items: { type: "string" }, description: "待拍板候选方案。" },
        focus: { type: "string", description: "handoff_pack 关注重点。" },
        maxDiffLines: { type: "number", description: "handoff_pack diff 最大行数。" },
        projectName: { type: "string", description: "handoff_pack / handoff_ready 项目名。" },
        handoffId: { type: "string", description: "handoff_ready 交接编号。" },
        summaryLines: { type: "array", items: { type: "string" }, description: "handoff_ready 完工要点。" },
        changedFilesCount: { type: "number", description: "handoff_ready 改动文件数。" },
        testSummary: { type: "string", description: "handoff_ready 验证结论。" },
        ack: { type: "boolean", description: "handoff_ready 传 true 消解已读交接。" },
        deviceId: { type: "string", description: "mobile_relay 手机设备 ID。" },
        commandType: { type: "string", description: "mobile_relay 指令类型。" },
        payload: { type: "object", additionalProperties: true, description: "mobile_relay 指令参数。" },
        waitForResult: { type: "boolean", description: "mobile_relay 是否等待回执。" },
        questionId: { type: "string", description: "snooze_question / notify_policy 问题 ID。" },
        snoozed: { type: "boolean", description: "snooze_question 暂收或恢复。" },
        until: { type: "string", description: "snooze_question 暂收截止 ISO 时间。" },
        untilIso: { type: "string", description: "until 别名。" },
        policy: { type: "object", additionalProperties: true, description: "set_policy 策略配置。" },
        rule: { type: "object", additionalProperties: true, description: "set_policy 调度规则。" },
        ruleId: { type: "string", description: "set_policy 规则 ID。" },
        quietWindow: { type: "object", additionalProperties: true, description: "set_policy 免打扰时段。" },
        resourceBounds: { type: "object", additionalProperties: true, description: "set_policy 费用/外发边界。" },
        project: { type: "string", description: "check_policy / notify_policy 项目名。" },
        extraCost: { type: "boolean", description: "check_policy 是否产生额外费用。" },
        priceUnknown: { type: "boolean", description: "check_policy 费用是否未知。" },
        isExternalShare: { type: "boolean", description: "check_policy 是否对外共享。" },
        modelUnavailable: { type: "boolean", description: "check_policy 指定模型是否不可用。" },
        fallbackModel: { type: "string", description: "check_policy 备选模型。" },
        kind: { type: "string", description: "notify_policy 提醒类型。" },
        consume: { type: "boolean", description: "quiet_digest 是否消费清空。" },
        includeAcked: { type: "boolean", description: "inbox / read_delivery / handoff_ready 是否含已签收。" },
        markRead: { type: "boolean", description: "inbox 是否标读。" },
        refresh: { type: "boolean", description: "assets 传 true 重新盘点。" },
        workspaceDir: { type: "string", description: "项目绝对路径（不按插件或当前目录推断）。" },
        sessionId: { type: "string", description: "send_session / session_status 目标会话或 read_delivery 筛选。" },
        full: { type: "boolean", description: "manifest / sessions / assets 传 true 返回全量（找单个会话请用 query 而非 full=true）。" },
      },
      required: ["op"],
      additionalProperties: true,
    },
  },
  {
    name: "exo_organ",
    title: "外骨骼零件、跨端协作、讨论原话、团队群与扩展插槽",
    description:
      "外骨骼器官与扩展插槽（传 op 或直接传 organId 自动视作 op=\"call\"）：调用(call) 内核工具(wb_plan 含 toc/quick/annotate/cleanup_drafts、wb_ticket 含 list/retire、wb_submit、wb_review，均支持顶层平铺传参)、项目群聊与跨端协作(project-team，支持 room_send 按名点名 to、autoReplyTarget、纯附件 attachments 与首次自动定号 requestId)、私聊讨论原话(thought 含 discuss/transcript/reply/stop)、多人跨电脑团队群(team-swarm 含 list/read/reply/task/pr/review)与工作流(workflow-loop/war-room/adaptive-swarm)；面板进度装配(assemble/pin/surface_state)；跨宿主盲审与定案(review_dispatch/review_compare)；清单与扩展热插拔/整页视图替换(list/extensions/register_extension/unregister_extension/replace_view/extension_health/adapter_spec)。",
    inputSchema: {
      type: "object",
      properties: {
        op: {
          type: "string",
          enum: ["list", "call", "adapter_spec", "assemble", "pin", "surface_state", "review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension", "replace_view", "extension_health"],
          description:
            "操作（传了 organId 时可省略，自动视作 call）：call(调用器官/内核/扩展工具) | assemble/pin/surface_state(面板装配、固定与任务进度) | review_dispatch(多宿主盲审，dryRun=true预检) | review_compare(分歧对照，action=resolve定案) | list(零件与成熟度清单) | extensions/register_extension/unregister_extension/replace_view/extension_health(扩展热插拔、默认视图替换与探活) | adapter_spec(宿主契约)。",
        },
        sessionId: { type: "string", description: "project-team 原会话身份由宿主自动注入，勿手填；缺会话身份时先调 status 查 projectAccess.client。" },
        organId: { type: "string", description: "call 目标器官/内核工具 ID（wb_plan / wb_ticket / wb_submit / wb_review / project-team / thought / team-swarm / workflow-loop / war-room / adaptive-swarm 或已注册扩展）。" },
        action: { type: "string", description: "call 子动作或 review_compare 定案(resolve)。" },
        args: { type: "object", additionalProperties: true, description: "可选嵌套业务参数（wb_plan/wb_ticket/wb_submit/wb_review/thought/team-swarm 与 project-team 常用字段也支持直接放顶层平铺；顶层与 args 同名不同值会报冲突）。project-team 群点名可直接用 to（同伴名/成员编号）、autoReplyTarget:true 或纯附件 attachments，requestId 可省略自动定号。" },
        payload: { type: "object", additionalProperties: true, description: "兼容别名，等同于 args（二选一）。" },
        task: { type: "string", description: "call 走总线借力时的任务说明。" },
        topic: { type: "string", description: "review_compare / review_dispatch 主题，或 wb_plan 草稿主题。" },
        compareId: { type: "string", description: "review_compare(resolve) 必填复核 ID。" },
        choice: { type: "string", enum: ["adopt_a", "adopt_b", "accept_partial", "merge_compromise", "request_more_evidence", "dismiss", "retry"], description: "review_compare(resolve) 定案选项。" },
        note: { type: "string", description: "review_compare(resolve) 定案说明。" },
        dryRun: { type: "boolean", description: "review_dispatch 传 true 仅做零外发预检。" },
        reviews: {
          type: "array",
          items: { type: "object", additionalProperties: true },
          description: "review_compare 多方复核列表。",
        },
        targets: {
          type: "array",
          items: {
            type: "object",
            properties: {
              hostId: { type: "string", description: "目标宿主 ID（如 dsh / antigravity / codex）。" },
              organId: { type: "string", description: "目标扩展器官 ID。" },
              model: { type: "string", description: "可选模型 ID。" },
              provider: { type: "string", description: "可选模型提供方。" },
              reviewerId: { type: "string", description: "可选评审员标识。" },
              mode: { type: "string", enum: ["new", "existing", "auto"] },
              action: { type: "string" },
            },
            additionalProperties: true,
          },
          description: "review_dispatch 独立评审目标（至少 2 个）。",
        },
        prompt: { type: "string", description: "review_dispatch 审阅提示。" },
        content: { type: "string", description: "review_dispatch 待审正文或 wb_plan 章节正文。" },
        title: { type: "string", description: "wb_plan 标题。" },
        summary: { type: "string", description: "wb_plan 摘要或草稿。" },
        text: { type: "string", description: "wb_plan(annotate) 批注正文。" },
        sectionId: { type: "string", description: "wb_plan(quick/commit) 章节 ID。" },
        previewBindings: {
          anyOf: [
            { type: "object", additionalProperties: true },
            { type: "array", items: { type: "object", additionalProperties: true } },
          ],
          description: "review_compare 预览绑定（对象或数组）。",
        },
        previewHtml: { type: "string", description: "wb_plan(quick) 完整 HTML 预览（<=512KB）。" },
        previewLabel: { type: "string", description: "wb_plan(quick) 预览标题。" },
        draftNote: { type: "string", description: "wb_plan(quick) 草稿备注。" },
        autoShow: { type: "boolean", description: "wb_plan(quick) 是否自动展开预览，默认 true。" },
        artifactPaths: { type: "array", items: { type: "string" }, description: "review_dispatch 待审成品路径。" },
        fields: { type: "array", items: { type: "string" }, description: "review_dispatch 对齐字段清单。" },
        requireIndependentModels: { type: "boolean", description: "review_dispatch 是否强制异构模型。" },
        id: { type: "string", description: "register_extension / unregister_extension / extension_health 扩展 ID，或 wb_plan 章节 ID。" },
        extensionId: { type: "string", description: "replace_view / extension_health 目标扩展 ID。" },
        name: { type: "string", description: "register_extension 显示名。" },
        description: { type: "string", description: "register_extension 扩展说明。" },
        slot: { type: "string", enum: ["view", "organ", "tool", "panel_widget"], description: "扩展插槽类型。" },
        slotType: { type: "string", enum: ["stage_tab", "side_widget", "ai_tool"], description: "extensions 按三级槽位筛选。" },
        slotTypes: { type: "array", items: { type: "string", enum: ["stage_tab", "side_widget", "ai_tool"] }, description: "register_extension 三级平权槽位数组。" },
        hostKind: { type: "string", enum: ["local_web", "mcp_app", "micro_html"], description: "register_extension 宿主承载方式。" },
        url: { type: "string", description: "register_extension(view|panel_widget) 回环 URL。" },
        endpoint: { type: "string", description: "register_extension(organ|tool) 回环 RPC 端点。" },
        healthUrl: { type: "string", description: "register_extension 可选回环探活 URL。" },
        htmlPath: { type: "string", description: "register_extension(micro_html) 本地单文件 HTML 路径。" },
        boundWorkspaces: { type: "array", items: { type: "string" }, description: "register_extension 绑定工作区绝对路径列表。" },
        replacesDefaultView: { type: "string", enum: ["blueprint", "preview", "progress", "vault", "memory", ""], description: "register_extension 替代的内置默认视图。" },
        whenToUse: { type: "string", description: "register_extension 触发时机说明。" },
        mcpApp: { type: "object", additionalProperties: true, description: "register_extension(mcp_app) 原生生态元数据。" },
        replaces: { type: "string", description: "register_extension(view) 替代的内置视图（兼容别名）。" },
        view: { type: "string", description: "replace_view 目标默认视图（blueprint|preview|progress|vault|memory 或 snapshots/files/history）。" },
        viewKey: { type: "string", description: "replace_view 目标默认视图兼容别名。" },
        restoreBuiltin: { type: "boolean", description: "replace_view 传 true 一键切回内置视图。" },
        persist: { type: "boolean", description: "register_extension 是否持久化。" },
        capabilities: { type: "array", items: { type: "string" }, description: "register_extension 能力标识列表。" },
        includeBuiltin: { type: "boolean", description: "extensions 传 true 返回内置成熟度清单。" },
        includeDisabled: { type: "boolean", description: "extensions 传 true 返回包含已停用扩展的列表。" },
        idempotent: { type: "boolean", description: "call 是否只读幂等，默认 false。" },
        timeoutMs: { type: "number", description: "call 超时毫秒。" },
        moduleId: { type: "string", description: "pin 目标界面模块 ID。" },
        pinned: { type: "boolean", description: "pin 是否固定。" },
        pin: {
          anyOf: [
            { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } },
            { type: "array", items: { type: "object", properties: { moduleId: { type: "string" }, pinned: { type: "boolean" } } } },
          ],
          description: "assemble 顺带固定或取消固定模块。",
        },
        modules: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet", "blueprint", "decision", "rooms", "assets"] },
          description: "assemble 要显示的模块 ID 列表。",
        },
        dismiss: {
          type: "array",
          items: { type: "string", enum: ["glass", "mobile", "memory", "preview", "undo", "fleet", "blueprint", "decision", "rooms", "assets"] },
          description: "assemble 要收起的临时模块 ID 列表（不收起用户固定模块）。",
        },
        customCards: {
          type: "array",
          items: { type: "object" },
          description: "assemble 自定义情景卡片列表。",
        },
        dismissCards: {
          type: "array",
          items: { type: "string" },
          description: "assemble 要收起的自定义卡片 ID 列表。",
        },
        reason: { type: "string", description: "本次更新原因简述。" },
        trigger: { type: "string", enum: ["agent", "auto", "human"], description: "触发来源，默认 agent。" },
        goal: { type: "string", description: "任务进度标题。" },
        attentionState: {
          type: "string",
          enum: ["idle", "hands_off", "need_human", "stalled", "done"],
          description: "任务进度状态。",
        },
        attentionText: { type: "string", description: "自定义简短状态说明。" },
        lastActionSummary: { type: "string", description: "刚完成的动作摘要（支持单独增量热更新）。" },
        stepUpdate: {
          type: "object",
          properties: {
            title: { type: "string" },
            status: { type: "string", enum: ["done", "in_progress", "pending"] },
            detail: { type: "string" },
            elapsedSec: { type: "number" },
          },
          required: ["title", "status"],
          description: "assemble 按 title 增量更新或追加单步进度。",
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
          description: "大阶段进度列表。",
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
          description: "多路并行分路状态。",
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
          description: "半成品痕迹（文件/测试/预览）。",
        },
        taskGlass: { type: "object", description: "可选嵌套 taskGlass 对象。", additionalProperties: true },
        ticketId: { type: "string", description: "wb_ticket / wb_submit / wb_review 顶层平铺工单号。" },
        ticketIds: { type: "array", items: { type: "string" }, description: "wb_ticket(retire) 批量退役工单号列表。" },
        columns: { type: "array", items: { type: "string" }, description: "wb_ticket(retire) 按列筛选退役。" },
        olderThanIso: { type: "string" }, supersededBy: { type: "string" },
        nodeId: { type: "string" }, draftId: { type: "string" }, draftIds: { type: "array", items: { type: "string" } },
        all: { type: "boolean", description: "wb_plan(cleanup_drafts) 传 true 清空全部未决草稿。" }, beforeIso: { type: "string" },
        usageGuide: { type: "string" }, deliverables: { type: "array", items: { type: "string" } },
        deliveryVersion: { type: "string" }, verdict: { type: "string" }, report: { type: "string" },
        roomId: { type: "string", description: "team-swarm 目标群 ID。" },
        groupId: { type: "string", description: "project-team 自建群 ID。" }, global: { type: "boolean" },
        to: { anyOf: [{ type: "string" }, { type: "array", items: { type: "string" } }], description: "群聊点名或 thought 讨论同伴（本群唯一名字或成员编号，1~4 人）。" },
        from: { type: "string", description: "thought(discuss) 起点几字原话。" },
        mentionTargets: { type: "array", items: { type: "string" } }, autoReplyTarget: { type: "boolean" },
        attachments: { type: "array", items: { anyOf: [{ type: "string" }, { type: "object", additionalProperties: true }] } },
        detail: { type: "string" }, keepWorking: { type: "boolean" }, done: { type: "boolean" },
        requestId: { type: "string" }, replyTo: { type: "string" },
        scope: { type: "string", description: "thought(stop) 传 sharing 仅停共享不停整帖。" },
        tail: { type: "number" }, budgetChars: { type: "number" },
        alias: { type: "string" }, mentions: { type: "array", items: { type: "string" } },
        owner: { type: "string" }, assignee: { type: "string" }, reviewer: { type: "string" }, branch: { type: "string" },
        blocked: { type: "boolean" }, taskId: { type: "string" }, commitSha: { type: "string" }, commit: { type: "string" },
        testedCommitSha: { type: "string" }, untestedScope: { type: "string" }, comment: { type: "string" },
        eventId: { type: "string" }, bindingId: { type: "string" }, deliveryId: { type: "string" }, prId: { type: "string" },
        workspaceDir: { type: "string", description: "项目绝对路径。" },
      },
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
            "daemon_subpage",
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
    for (const k of ["domain", "sourceId", "query", "includeArchive", "includeTape", "topK", "blindReview"]) {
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

async function runLocalCortexSourcesFallback(op, args) {
  const locator = findDaemonLocator();
  if (!locator.serverScript) return null;
  const repoRoot = resolve(dirname(locator.serverScript), "..");
  const cortexEntry = join(repoRoot, "cortex", "index.mjs");
  if (!existsSync(cortexEntry)) return null;
  const mod = await import(pathToFileURL(cortexEntry).href);
  if (typeof mod?.createExocortex !== "function") return null;
  const localCortex = mod.createExocortex({ homeDir: resolveExoHome() });
  try {
    if (op === "sources") return localCortex.listSources();
    if (op === "discover_sources") {
      return localCortex.discoverSources({
        ...(typeof args.userHome === "string" && args.userHome.trim() ? { userHome: args.userHome.trim() } : {}),
        ...(Array.isArray(args.extraSearchRoots) ? { extraSearchRoots: args.extraSearchRoots } : {}),
      });
    }
    if (op === "mount_source") {
      if (Array.isArray(args.items) && args.items.length > 0) {
        return localCortex.mountDiscoveredSources(args.items);
      }
      return localCortex.addSource({
        path: args.path,
        label: args.label,
        kind: args.kind,
        enabled: args.enabled !== false,
        id: args.sourceId || args.id,
      });
    }
    if (op === "toggle_source") {
      const targetId = String(args.sourceId || args.id || "").trim();
      return localCortex.toggleSource(targetId, args.enabled);
    }
    if (op === "remove_source") {
      const targetId = String(args.sourceId || args.id || "").trim();
      return localCortex.removeSource(targetId);
    }
    return null;
  } finally {
    try { localCortex.close(); } catch { /* ignore */ }
  }
}

async function handleExoMemorySourcesOp(op, args) {
  const targetId = String(args.sourceId || args.id || "").trim();
  if ((op === "toggle_source" || op === "remove_source") && !targetId) {
    return errorResult(`exo_memory(${op}) 需要提供有效的 sourceId 或 id`);
  }
  if (op === "mount_source" && !Array.isArray(args.items) && !(typeof args.path === "string" && args.path.trim())) {
    return errorResult("exo_memory(mount_source) 需要提供本地文件夹 path（或批量 items 列表）");
  }

  let data = null;
  let backend = "cortex_rest";
  try {
    if (op === "sources") {
      data = await daemonFetch("/api/exoskeleton/memory/sources", { method: "GET", timeoutMs: 8000 });
    } else if (op === "discover_sources") {
      data = await daemonFetch("/api/exoskeleton/memory/sources/discover", {
        method: "POST",
        timeoutMs: 15000,
        body: {
          ...(typeof args.userHome === "string" && args.userHome.trim() ? { userHome: args.userHome.trim() } : {}),
          ...(Array.isArray(args.extraSearchRoots) ? { extraSearchRoots: args.extraSearchRoots } : {}),
        },
      });
    } else if (op === "mount_source") {
      const body = Array.isArray(args.items) && args.items.length > 0
        ? { action: "mount_batch", items: args.items }
        : {
            action: "add",
            path: String(args.path || "").trim(),
            ...(typeof args.label === "string" && args.label.trim() ? { label: args.label.trim() } : {}),
            ...(typeof args.kind === "string" && args.kind.trim() ? { kind: args.kind.trim() } : {}),
            enabled: args.enabled !== false,
            ...(targetId ? { id: targetId } : {}),
          };
      data = await daemonFetch("/api/exoskeleton/memory/sources", { method: "POST", timeoutMs: 15000, body });
    } else if (op === "toggle_source") {
      data = await daemonFetch("/api/exoskeleton/memory/sources", {
        method: "POST",
        timeoutMs: 12000,
        body: { action: "toggle", id: targetId, ...(typeof args.enabled === "boolean" ? { enabled: args.enabled } : {}) },
      });
    } else if (op === "remove_source") {
      data = await daemonFetch("/api/exoskeleton/memory/sources", {
        method: "POST",
        timeoutMs: 12000,
        body: { action: "remove", id: targetId },
      });
    }
  } catch (err) {
    if (!isNotFoundError(err)) throw err;
    data = await runLocalCortexSourcesFallback(op, args);
    backend = "cortex_local_fallback";
    if (!data) throw err;
  }

  let headline = "";
  if (op === "sources") {
    const t = data?.totals || {};
    const sourcesList = Array.isArray(data?.sources) ? data.sources : [];
    const mountsList = Array.isArray(data?.mounts) ? data.mounts : sourcesList;
    headline = `统一知识库：外骨骼记忆 ${t.cortexFiles ?? 0} 份 · 已接入外部知识源 ${t.mountedCount ?? sourcesList.length} 个（启用 ${t.enabledMountedCount ?? 0} 个，共 ${t.mountedDocCount ?? 0} 份文档）。`;
    return okResult(`${headline}\n${clipText(JSON.stringify(data, null, 2), 14000)}`, {
      ok: true,
      op,
      backend,
      count: Number(data?.count ?? mountsList.length),
      mounts: mountsList,
      sources: sourcesList,
      totals: t,
      cortexSummary: data?.cortexSummary || null,
      data,
    });
  } else if (op === "discover_sources") {
    const t = data?.totals || {};
    headline = `本机知识扫描完成：外骨骼记忆 ${t.cortexFiles ?? 0} 份 · 已接入 ${t.mountedCount ?? 0} 个 · 新发现候选知识源 ${t.candidateCount ?? 0} 个（共 ${t.candidateDocCount ?? 0} 份文档）。`;
  } else if (op === "mount_source") {
    headline = Array.isArray(args.items)
      ? `已批量接入 ${data?.addedCount ?? 0} 个外部知识源（跳过 ${data?.skippedCount ?? 0} 个）。`
      : `已以只读方式接入知识源：${data?.source?.label || args.path}（${data?.source?.fileCount ?? 0} 份文档）。`;
  } else if (op === "toggle_source") {
    headline = `知识源「${data?.source?.label || targetId}」已${data?.source?.enabled ? "启用并纳入搜索" : "停用并移出搜索索引"}。`;
  } else if (op === "remove_source") {
    headline = `已将知识源「${data?.removed?.label || targetId}」移出搜索索引（未删除原文件）。`;
  }
  return okResult(`${headline}\n${clipText(JSON.stringify(data, null, 2), 14000)}`, { ok: true, op, backend, data });
}

const EXTERNAL_SOURCE_READONLY_MSG = "该文档来自只读外部知识源，不能直接改写；请去原文件夹修改，或在「外骨骼记忆」里另存一条补充说明。";

async function fetchExternalSourcesListSafe(args = {}) {
  try {
    return await daemonFetch("/api/exoskeleton/memory/sources", { method: "GET", timeoutMs: 8000 });
  } catch (err) {
    if (isNotFoundError(err)) {
      return await runLocalCortexSourcesFallback("sources", args).catch(() => null);
    }
    return null;
  }
}

async function handleExoMemory(args = {}) {
  const op = String(args.op || "tree").trim().toLowerCase();
  if (op === "sources" || op === "discover_sources" || op === "mount_source" || op === "toggle_source" || op === "remove_source") {
    return await handleExoMemorySourcesOp(op, args);
  }
  const wsDir = typeof args.workspaceDir === "string" ? args.workspaceDir : undefined;
  const rawMountId = typeof args.mountId === "string" ? args.mountId.trim() : "";
  const rawSourceId = typeof args.sourceId === "string" ? args.sourceId.trim() : "";
  const rawOrigin = typeof args.origin === "string" ? args.origin.trim().toLowerCase() : "";
  const normInputPath = typeof args.path === "string" ? args.path.trim().replace(/\\/g, "/").replace(/^\/+/, "") : "";
  const isExternalVirtualPath = normInputPath === "external" || normInputPath.startsWith("external/");
  const explicitlyTargetsExternal = isExternalVirtualPath || rawOrigin === "external_source" || (Boolean(rawSourceId) && rawOrigin !== "vault_mount");
  const isExternalVaultMount = Boolean(
    rawMountId &&
    rawMountId !== "builtin.memory" &&
    rawMountId !== "cortex" &&
    !explicitlyTargetsExternal,
  );

  // Hard read-only fence: never route external read-only sources into any write/save/archive path
  if ((op === "save" || op === "propose" || op === "mark_stale") && explicitlyTargetsExternal) {
    return errorResult(EXTERNAL_SOURCE_READONLY_MSG, {
      ok: false,
      blocked: true,
      readOnly: true,
      origin: "external_source",
      reason: "external_readonly",
    });
  }

  if (op === "catalog") {
    const [vaultData, sourcesData] = await Promise.all([
      invokeDaemonTool("wb_vault", { action: "catalog", ...(rawMountId ? { mountId: rawMountId } : {}) }, { workspaceDir: wsDir }).catch(() => null),
      fetchExternalSourcesListSafe(args),
    ]);
    const vaultMounts = Array.isArray(vaultData?.mounts)
      ? vaultData.mounts.map((m) => ({
          ...m,
          origin: "vault_mount",
        }))
      : [];
    const vaultIdSet = new Set(vaultMounts.map((m) => String(m?.id || "").trim()).filter(Boolean));
    const normalizeExtEntry = (item) => {
      const sid = String(item?.sourceId || item?.id || "").trim();
      const collision = Boolean(sid && vaultIdSet.has(sid));
      return {
        ...item,
        id: sid,
        sourceId: sid,
        origin: "external_source",
        external: true,
        readOnly: true,
        virtualPrefix: item?.virtualPrefix || (sid ? `external/${sid}/` : ""),
        ...(collision ? { idCollisionWithVault: true } : {}),
      };
    };
    const extSources = Array.isArray(sourcesData?.sources)
      ? sourcesData.sources.map(normalizeExtEntry)
      : [];
    const extMounts = Array.isArray(sourcesData?.mounts)
      ? sourcesData.mounts.map(normalizeExtEntry)
      : extSources;
    // Keep both origins intact without swallowing colliding IDs across namespaces
    const mergedMounts = [...vaultMounts, ...extMounts];
    const totals = sourcesData?.totals || {
      cortexFiles: sourcesData?.cortexSummary?.activeFiles ?? 0,
      mountedCount: extSources.length,
      enabledMountedCount: extSources.filter((s) => s.enabled !== false).length,
      mountedDocCount: extSources.filter((s) => s.enabled !== false).reduce((acc, s) => acc + Number(s.fileCount || 0), 0),
    };
    const cortexSummary = sourcesData?.cortexSummary || null;
    const mergedPayload = {
      ok: true,
      count: mergedMounts.length,
      mounts: mergedMounts,
      sources: extSources,
      totals,
      cortexSummary,
      ...(vaultData ? { vault: vaultData } : {}),
    };
    const summaryText = `统一资料目录共 ${mergedMounts.length} 项（旧资料库 ${vaultMounts.length} 项，只读外部知识源 ${extSources.length} 个，外骨骼记忆 ${totals.cortexFiles ?? 0} 份）。`;
    return okResult(`${summaryText}\n${clipText(JSON.stringify(mergedPayload, null, 2), 14000)}`, {
      ok: true,
      op,
      backend: "unified",
      ...mergedPayload,
      data: mergedPayload,
    });
  }
  if (op === "search") {
    const query = typeof args.query === "string" ? args.query.trim() : "";
    const queries = Array.isArray(args.queries) ? args.queries.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim()) : [];
    if (!query && queries.length === 0) return errorResult("exo_memory(search) 需要提供非空的 query 或 queries 检索词");
    if ((args.sourceGroup || isExternalVaultMount) && !explicitlyTargetsExternal) {
      const q = query || queries[0];
      const data = await invokeDaemonTool("wb_vault", { action: "search", query: q, ...(typeof args.topK === "number" ? { topK: args.topK } : {}), ...(args.sourceGroup ? { sourceGroup: String(args.sourceGroup).trim() } : {}) }, { workspaceDir: wsDir });
      return okResult(`检索「${q}」命中 ${data?.count ?? 0} 条结果：\n${clipText(JSON.stringify(data, null, 2), 14000)}`, { ok: true, op, backend: "wb_vault", data });
    }
  }
  if (op === "read" && explicitlyTargetsExternal) {
    const extReadPath = isExternalVirtualPath
      ? normInputPath
      : (rawSourceId && normInputPath ? `external/${rawSourceId}/${normInputPath}` : normInputPath);
    if (!extReadPath || !extReadPath.startsWith("external/")) {
      return errorResult("读取只读外部知识源文档时，请提供完整路径 external/<sourceId>/<relPath>");
    }
    const readArgs = { ...args, path: extReadPath };
    return await fallbackCortexRest("read", readArgs);
  }
  if (op === "read" && isExternalVaultMount) {
    const data = await invokeDaemonTool("wb_vault", { action: "read", mountId: rawMountId, ...(args.path ? { path: String(args.path).trim() } : {}), ...(typeof args.maxChars === "number" ? { maxChars: args.maxChars } : {}) }, { workspaceDir: wsDir });
    return okResult(clipText(typeof data?.content === "string" ? data.content : JSON.stringify(data, null, 2), 24000), { ok: true, op, backend: "wb_vault", data });
  }
  if (op === "save" && isExternalVaultMount && typeof args.path === "string" && args.path.trim()) {
    // Disambiguation guard: block writes if mountId collides with a read-only external source unless caller explicitly pins origin="vault_mount"
    if (rawOrigin !== "vault_mount") {
      const sourcesData = await fetchExternalSourcesListSafe(args);
      const extList = Array.isArray(sourcesData?.sources) ? sourcesData.sources : [];
      if (extList.some((s) => String(s?.id || s?.sourceId || "") === rawMountId)) {
        return errorResult(
          `${EXTERNAL_SOURCE_READONLY_MSG}（检测到 ID「${rawMountId}」对应只读外部知识源；如确需写入同名旧资料库，请显式传入 origin="vault_mount"。）`,
          { ok: false, blocked: true, readOnly: true, origin: "external_source", reason: "external_source_id_collision" },
        );
      }
    }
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
    const [snap, pendingCompanionAnnotations] = await Promise.all([
      buildUiSnapshot({ workspaceDir: wsDir, sessionId: sid, strictWorkspace: Boolean(wsDir || sid) }),
      fetchPendingCompanionAnnotations(wsDir || ""),
    ]);
    const hitWs = snap.workspace.dir || wsDir || "";
    const banner = formatCompanionAnnotationBanner(pendingCompanionAnnotations);
    const lines = [
      ...(banner ? [banner] : []),
      `中枢在线（端口 ${snap.daemon.port}），工作区：${hitWs}（${snap.workspace.name}），手机：${snap.mobile.statusLabel}${snap.mobile.deviceName ? `（${snap.mobile.deviceName}）` : ""}，预览 ${snap.previews.count} 项，工单 ${snap.tickets.total} 个。`,
    ];
    return okResult(
      lines.join("\n"),
      {
        ...snap,
        workspaceDir: hitWs,
        pendingCompanionAnnotations,
        pendingCompanionAnnotationCount: pendingCompanionAnnotations.length,
      },
    );
  }

  if (op === "mobile_status") {
    const view = await fetchUnifiedMobileView({ refresh: true, includeLegacyState: true });
    const tunnelDesc = view.tunnel?.running
      ? `运行正常（模式：${view.tunnel.mode || "tunnel"}${view.tunnel.publicUrl ? `，地址：${view.tunnel.publicUrl}` : ""}${view.tunnel.ingressListening ? `，本机入口 127.0.0.1:${view.tunnel.ingressPort} ${view.tunnel.localIngressAlive ? "探活正常" : "监听中"}` : ""}）`
      : (view.tunnel?.frp?.configured
        ? `未运行（${view.tunnel.frp.lastError || "请检查隧道进程"}）`
        : "未启用");
    const lines = [
      `手机连接状态：${view.online ? "在线" : "离线"}（在线 ${view.onlineCount} 台，真机在线 ${view.realDeviceOnlineCount} 台）`,
      `首选目标设备：${view.activeDevice ? `${view.activeDevice.deviceName} (${view.activeDevice.deviceId})｜${view.activeDevice.isEmulator ? "模拟器" : "真机"}｜通道 ${view.activeDevice.transport}` : "暂无在线设备"}`,
      `公网加密隧道：${tunnelDesc}`,
      `一体化诊断：${view.diagnosis}`,
      view.devices.length > 0
        ? `已知设备清单（共 ${view.devices.length} 台，真机优先）：\n${view.devices.map(formatDeviceBriefLine).join("\n")}`
        : "已知设备清单：暂无已登记设备",
    ];
    const mobileCompat = {
      mounted: view.online || view.devices.length > 0 || view.legacyMounted,
      online: view.online,
      status: view.online ? "connected" : "offline",
      statusLabel: view.online ? "已连接在线" : "当前离线",
      transport: view.transport,
      deviceId: view.activeDevice?.deviceId || "",
      deviceName: view.activeDevice?.deviceName || "",
      isEmulator: Boolean(view.activeDevice?.isEmulator),
      lanListening: view.legacyLanListening,
      lanPort: view.legacyLanPort,
      knownDevices: view.devices,
      pendingPairRequests: view.pendingPairRequests,
      tunnel: view.tunnel,
      diagnosis: view.diagnosis,
      summary: view.diagnosis,
    };
    return okResult(lines.join("\n"), {
      ok: true,
      op,
      online: view.online,
      onlineCount: view.onlineCount,
      realDeviceOnlineCount: view.realDeviceOnlineCount,
      offlineEmulatorCount: view.offlineEmulatorCount,
      activeDevice: view.activeDevice,
      tunnel: view.tunnel,
      diagnosis: view.diagnosis,
      devices: view.devices,
      knownDevices: view.devices,
      mounted: mobileCompat.mounted,
      mobile: mobileCompat,
      relay: view.relayStatus,
      e2eeStream: view.streamStatus,
      frp: view.frpStatus,
    });
  }

  if (op === "mobile_pair") {
    const pairAction = String(args.pairAction || "code").trim().toLowerCase();

    if (pairAction === "prune_emulators") {
      const data = await daemonFetch("/api/exoskeleton/mobile/relay/devices/prune", { method: "POST", body: {}, timeoutMs: 8000 });
      const devices = Array.isArray(data?.devices) ? data.devices : [];
      const removedCount = Number(data?.removedCount || 0);
      const removedIds = Array.isArray(data?.removedIds) ? data.removedIds : [];
      const text = removedCount > 0
        ? `已清理 ${removedCount} 台离线僵尸模拟器（${removedIds.join("、")}）。剩余已知设备 ${devices.length} 台：\n${devices.map(formatDeviceBriefLine).join("\n") || "（空）"}`
        : `当前没有需要清理的离线模拟器。已知设备共 ${devices.length} 台。`;
      return okResult(text, {
        ok: true,
        op,
        pairAction,
        removedCount,
        removedIds,
        knownDevices: devices,
        devices,
        data: { ...data, knownDevices: devices },
      });
    }

    if (pairAction === "remove") {
      const targetDeviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
      if (!targetDeviceId) return errorResult("exo_exec(mobile_pair, remove) 需要提供 deviceId");
      const data = await daemonFetch("/api/exoskeleton/mobile/relay/devices/remove", {
        method: "POST",
        body: { deviceId: targetDeviceId },
        timeoutMs: 8000,
      });
      const devices = Array.isArray(data?.devices) ? data.devices : [];
      return okResult(
        data?.removed ? `已移除设备 ${targetDeviceId}，剩余已知设备 ${devices.length} 台。` : `未在设备台账中找到 ${targetDeviceId}。`,
        { ok: true, op, pairAction, deviceId: targetDeviceId, removed: Boolean(data?.removed), knownDevices: devices, devices, data: { ...data, knownDevices: devices } },
      );
    }

    if (pairAction === "select") {
      const targetDeviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
      if (!targetDeviceId) return errorResult("exo_exec(mobile_pair, select) 需要提供 deviceId");
      const data = await daemonFetch("/api/exoskeleton/mobile/relay/devices/select", {
        method: "POST",
        body: { deviceId: targetDeviceId },
        timeoutMs: 8000,
      });
      const devices = Array.isArray(data?.devices) ? data.devices : [];
      return okResult(
        `已将 ${data?.device?.deviceName || targetDeviceId} (${targetDeviceId}) 设为默认首选手机目标。`,
        { ok: true, op, pairAction, preferredDeviceId: targetDeviceId, device: data?.device || null, knownDevices: devices, devices, data: { ...data, knownDevices: devices } },
      );
    }

    if (pairAction === "list") {
      const view = await fetchUnifiedMobileView({ refresh: false, includeLegacyState: true });
      const knownDevices = view.devices.map((d) => ({
        deviceId: d.deviceId,
        deviceName: d.deviceName,
        isEmulator: Boolean(d.isEmulator),
        online: Boolean(d.online),
        transport: d.transport,
        lastSeenAt: d.lastSeenAt || "",
        preferred: Boolean(d.preferred),
        ...(d.appVersion ? { appVersion: d.appVersion } : {}),
      }));
      const lines = [
        `待审批配对请求 ${view.pendingPairRequests.length} 条，已知设备 ${knownDevices.length} 台（在线 ${view.onlineCount} 台，真机在线 ${view.realDeviceOnlineCount} 台）。`,
        `一体化诊断：${view.diagnosis}`,
        ...(knownDevices.length > 0 ? knownDevices.map(formatDeviceBriefLine) : ["- 暂无已知手机设备"]),
      ];
      return okResult(
        lines.join("\n"),
        {
          ok: true,
          op,
          pairAction,
          pendingPairRequests: view.pendingPairRequests,
          knownDevices,
          devices: knownDevices,
          diagnosis: view.diagnosis,
          data: { pendingPairRequests: view.pendingPairRequests, knownDevices },
        },
      );
    }

    if (pairAction === "discover") {
      const [view, legacyDisc] = await Promise.all([
        fetchUnifiedMobileView({ refresh: true, includeLegacyState: true }),
        daemonFetch("/remote/mobile/discover", { method: "POST", body: {}, timeoutMs: 6000 }).catch(() => null),
      ]);
      const legacyFound = Array.isArray(legacyDisc?.devices) ? legacyDisc.devices : [];
      const merged = mergeUnifiedMobileDevices({
        unifiedDevices: view.devices,
        legacyDevices: legacyFound,
      });
      const lines = [
        `统一手机发现结果（共 ${merged.length} 台，优先在线真机）：`,
        `一体化诊断：${view.diagnosis}`,
        ...(merged.length > 0 ? merged.map(formatDeviceBriefLine) : ["- 暂未发现手机设备"]),
      ];
      return okResult(lines.join("\n"), {
        ok: true,
        op,
        pairAction,
        activeDevice: merged.find((d) => d.online) || null,
        knownDevices: merged,
        devices: merged,
        diagnosis: view.diagnosis,
        data: { knownDevices: merged, activeDevice: merged.find((d) => d.online) || null, legacyDiscover: legacyDisc },
      });
    }

    if (pairAction === "code") {
      const pairBundle = await daemonFetch("/mobile/pair-uri", { method: "GET", timeoutMs: 6000 }).catch(() => null);
      if (pairBundle?.pairCode || pairBundle?.pairUri) {
        const code = String(pairBundle.pairCode || "");
        const uri = String(pairBundle.pairUri || "");
        return okResult(
          [
            code ? `6 位手机连接码：${code}` : "",
            uri ? `一码全包配对链接：${uri}` : "",
            "在手机 ShellMind 中粘贴配对链接或输入连接码即可接入本机外骨骼（支持 4G/Wi-Fi 加密直连）。",
          ].filter(Boolean).join("\n"),
          { ok: true, op, pairAction, data: pairBundle },
        );
      }
      await ensureMobileCompanionReady();
      const data = await daemonFetch("/remote/mobile/pair/code/generate", { method: "POST", body: {}, timeoutMs: 8000 });
      const code = data?.code || data?.pairingCode || "";
      return okResult(
        code
          ? `已生成 6 位手机配对码：${code}（有效期约 5 分钟）。在手机 ShellMind 中输入该配对码即可连上本机外骨骼中枢。`
          : JSON.stringify(data, null, 2),
        { ok: true, op, pairAction, data },
      );
    }

    await ensureMobileCompanionReady();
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

    return errorResult(`未知的 pairAction：${pairAction}`);
  }

  if (op === "mobile") {
    const mobileOp = typeof args.mobileOp === "string" && args.mobileOp.trim()
      ? args.mobileOp.trim()
      : (typeof args.action === "string" && args.action.trim() ? args.action.trim() : "bg_catalog");

    const passThrough = {};
    for (const key of [
      "goal", "app", "preferFallbackFlash", "packageName", "steps", "recipeId",
      "reason", "ticketId", "readOnly", "includeScreenshot", "registerPreview",
      "previewLabel", "timeoutMs", "allowQueueOffline", "query", "text", "url",
      "uri", "direction", "maxPages", "stopKeywords", "forceOcr", "imageBase64",
    ]) {
      if (args[key] !== undefined) passThrough[key] = args[key];
    }
    if (args.extra && typeof args.extra === "object" && !Array.isArray(args.extra)) {
      Object.assign(passThrough, args.extra);
    }

    const view = await fetchUnifiedMobileView({ refresh: false, includeLegacyState: true });
    const requestedDeviceId = typeof args.deviceId === "string" ? args.deviceId.trim() : "";
    const relayOnlineDevices = view.devices.filter((d) => d.online && !d.legacy);
    let targetRelayDevice = null;
    if (requestedDeviceId && requestedDeviceId.toLowerCase() !== "auto") {
      targetRelayDevice = relayOnlineDevices.find((d) => d.deviceId === requestedDeviceId)
        || (args.allowQueueOffline === true ? { deviceId: requestedDeviceId, deviceName: requestedDeviceId, transport: "remote_e2ee" } : null);
    } else {
      targetRelayDevice = relayOnlineDevices[0] || null;
    }

    const effectiveTimeoutMs = Math.min(55000, Math.max(5000, Number(args.timeoutMs) || 35000));

    // Primary unified path: dispatch via mobileRelay (full-duplex E2EE stream or encrypted long-poll)
    if (targetRelayDevice) {
      const lowerOp = mobileOp.toLowerCase();
      const commandType = DIRECT_RELAY_CMD_TYPES.has(lowerOp) ? lowerOp : "background_task";
      const payload = DIRECT_RELAY_CMD_TYPES.has(lowerOp)
        ? { ...passThrough }
        : { op: mobileOp, ...passThrough };

      const relayRes = await daemonFetch("/api/exoskeleton/mobile/relay/dispatch", {
        method: "POST",
        timeoutMs: effectiveTimeoutMs + 5000,
        body: {
          deviceId: targetRelayDevice.deviceId,
          commandType,
          payload,
          waitForResult: true,
          timeoutMs: effectiveTimeoutMs,
        },
      });

      const { cleanData, extraBlocks } = extractImagesFromMobilePayload(relayRes);
      const failed = !cleanData || cleanData.ok === false || cleanData.timedOut === true || cleanData.blockedBySafetyGuard === true;
      const summaryText = failed
        ? `手机执行 ${mobileOp} 未成功（设备：${targetRelayDevice.deviceName}，通道：${cleanData?.transport || targetRelayDevice.transport}）：${cleanData?.error || cleanData?.status || JSON.stringify(cleanData)}`
        : `手机执行 ${mobileOp} 完成（设备：${targetRelayDevice.deviceName}，通道：${cleanData?.transport || targetRelayDevice.transport}）：\n${clipText(JSON.stringify(cleanData, null, 2), 14000)}`;
      if (failed) {
        return {
          isError: true,
          content: [{ type: "text", text: summaryText }, ...extraBlocks],
          structuredContent: {
            ok: false,
            op,
            mobileOp,
            transport: cleanData?.transport || targetRelayDevice.transport || "mobile_relay",
            deviceId: targetRelayDevice.deviceId,
            deviceName: targetRelayDevice.deviceName,
            data: cleanData,
          },
        };
      }
      return okResult(
        summaryText,
        {
          ok: true,
          op,
          mobileOp,
          transport: cleanData?.transport || targetRelayDevice.transport || "mobile_relay",
          deviceId: targetRelayDevice.deviceId,
          deviceName: targetRelayDevice.deviceName,
          data: cleanData,
        },
        extraBlocks,
      );
    }

    // Transparent fallback: only use legacy LAN wb_mobile when legacy LAN companion is actually online
    if (view.legacyOnline && view.legacyMounted) {
      const data = await invokeDaemonTool(
        "wb_mobile",
        { op: mobileOp, ...passThrough },
        { workspaceDir: wsDir, timeoutMs: Math.min(50000, Math.max(15000, effectiveTimeoutMs)) },
      );
      const { cleanData, extraBlocks } = extractImagesFromMobilePayload(data);
      const failed = cleanData && typeof cleanData === "object" && cleanData.ok === false;
      const summaryText = failed
        ? `手机执行 ${mobileOp} 未成功（旧局域网通道）：${cleanData.error || cleanData.message || JSON.stringify(cleanData)}`
        : `手机执行 ${mobileOp} 完成（旧局域网通道）：\n${clipText(JSON.stringify(cleanData, null, 2), 14000)}`;
      if (failed) {
        return {
          isError: true,
          content: [{ type: "text", text: summaryText }, ...extraBlocks],
          structuredContent: { ok: false, op, mobileOp, transport: "legacy_lan", data: cleanData },
        };
      }
      return okResult(summaryText, { ok: true, op, mobileOp, transport: "legacy_lan", data: cleanData }, extraBlocks);
    }

    return errorResult(
      `当前无在线手机设备，无法执行 ${mobileOp}。诊断：${view.diagnosis}`,
      {
        op,
        mobileOp,
        online: false,
        diagnosis: view.diagnosis,
        tunnel: view.tunnel,
        knownDevices: view.devices,
      },
    );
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
    if (["register", "switch", "approve", "remove", "prune"].includes(previewOp)) {
      const isGuardedPreview = previewOp === "remove" || previewOp === "prune";
      const effectivePrevReqId = isGuardedPreview && args.requestId === undefined
        ? `exo-prev-${randomUUID().replace(/-/g, "").slice(0, 12)}`
        : args.requestId;
      if (isGuardedPreview) {
        return callCoreMcp(
          "exo_exec",
          {
            ...args,
            op: "preview",
            previewOp,
            ...(effectivePrevReqId !== undefined ? { requestId: effectivePrevReqId } : {}),
            ...(wsDir ? { workspaceDir: wsDir } : {}),
          },
          12000,
        );
      }
      let data = await invokeDaemonTool(
        "wb_plan",
        {
          action: "preview",
          op: previewOp,
          ...(args.filePath ? { filePath: String(args.filePath) } : {}),
          ...(typeof args.html === "string" ? { html: args.html } : {}),
          ...(typeof args.content === "string" ? { content: args.content } : {}),
          ...(typeof args.autoSwitch === "boolean" ? { autoSwitch: args.autoSwitch } : {}),
          ...(args.versionId ? { versionId: String(args.versionId) } : {}),
          ...(Array.isArray(args.versionIds) ? { versionIds: args.versionIds } : {}),
          ...(Array.isArray(args.keepVersionIds) ? { keepVersionIds: args.keepVersionIds } : {}),
          ...(typeof args.keepLatest === "number" ? { keepLatest: args.keepLatest } : {}),
          ...(args.dedupeByLabel === true ? { dedupeByLabel: true } : {}),
          ...(args.includeApproved === true ? { includeApproved: true } : {}),
          ...(args.replaceSameLabel === true ? { replaceSameLabel: true } : {}),
          ...(args.reason ? { reason: String(args.reason) } : {}),
          ...(args.label ? { label: String(args.label) } : {}),
          ...(args.kind ? { kind: String(args.kind) } : {}),
          ...(Array.isArray(args.items) ? { items: args.items } : {}),
        },
        { workspaceDir: wsDir, sessionId: sid },
      );
      if (previewOp === "register" && args.autoSwitch !== false && data?.autoSwitched !== true && data?.versionId) {
        const sw = await invokeDaemonTool(
          "wb_plan",
          { action: "preview", op: "switch", versionId: data.versionId },
          { workspaceDir: data.workspaceDir || wsDir, sessionId: sid },
        ).catch(() => null);
        if (sw && sw.ok !== false) {
          data = { ...data, currentVersionId: sw.currentVersionId || data.versionId, autoSwitched: true };
        }
      }
      const hitWs = String(data?.workspaceDir || wsDir || "");
      return okResult(`工作区：${hitWs}\n预览操作 ${previewOp} 已完成：\n${clipText(JSON.stringify(data, null, 2), 8000)}`, { ok: true, op, previewOp, workspaceDir: hitWs, data });
    }
    return errorResult(`未知的 previewOp：${previewOp}`);
  }

  if (op === "undo" || op === "artifact_track" || op === "artifact_check" || op === "artifact_write" || op === "project_resume" || op === "usb_ignite" || op === "list_files") {
    const undoOpLow = String(args.undoOp || args.action || "list").trim().toLowerCase();
    const needsAutoUndoReq = op === "undo" && (undoOpLow === "revert" || undoOpLow === "snapshot") && args.requestId === undefined;
    const autoReqId = needsAutoUndoReq ? `exo-undo-${randomUUID().replace(/-/g, "").slice(0, 12)}` : undefined;
    return callCoreMcp(
      "exo_exec",
      {
        ...args,
        op,
        ...(autoReqId ? { requestId: autoReqId } : {}),
        ...(wsDir ? { workspaceDir: wsDir } : {}),
      },
      op === "usb_ignite" ? 25000 : 12000,
    );
  }

  return errorResult(`未知的 exo_exec 操作类型：${op}`);
}

async function handleExoBus(args = {}) {
  const rawOp = typeof args.op === "string" ? args.op.trim().toLowerCase() : "";
  if (!rawOp) {
    const actionableKeys = [
      "targetSessionId", "conversationId", "message", "deliveryId", "query", "keyword",
      "noteId", "capability", "task", "commandType", "policy", "rule", "questionId", "topic",
    ];
    if (actionableKeys.some((k) => args[k] !== undefined && args[k] !== "")) {
      const guess = args.targetSessionId || args.message
        ? '（例如传话请显式传 op: "send_session"）'
        : (args.query || args.keyword ? '（例如找会话请显式传 op: "sessions"）' : '（例如 manifest | sessions | send_session | directory | borrow）');
      return errorResult(`exo_bus 缺少必填参数 op，拒绝静默回落到 status${guess}`, { reason: "missing_op" });
    }
  }
  const op = rawOp || "status";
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
    const [snap, pendingCompanionAnnotations] = await Promise.all([
      buildUiSnapshot({ workspaceDir: wsDir }),
      fetchPendingCompanionAnnotations(wsDir || ""),
    ]);
    const hostList = snap.shells.map((s) => s.hostName || s.hostId).join("、") || "无";
    const banner = formatCompanionAnnotationBanner(pendingCompanionAnnotations);
    const lines = [
      ...(banner ? [banner] : []),
      `外骨骼中枢在线（PID ${snap.daemon.pid}，端口 ${snap.daemon.port}，已运行 ${snap.daemon.uptimeSec}s）。`,
      `已连接宿主：${hostList}`,
      `独立网页地址：${snap.daemon.uiUrl}`,
    ];
    return okResult(
      lines.join("\n"),
      {
        ok: true,
        daemon: snap.daemon,
        workspace: snap.workspace,
        shells: snap.shells,
        effectiveCapabilities: snap.effectiveCapabilities,
        pendingCompanionAnnotations,
        pendingCompanionAnnotationCount: pendingCompanionAnnotations.length,
      },
    );
  }
  if (op === "sessions") {
    const qs = new URLSearchParams();
    const filterHost = String(args.hostId || args.targetHostId || "").trim();
    if (filterHost) qs.set("hostId", filterHost);
    if (wsDir) qs.set("workspaceDir", wsDir);
    const raw = await daemonFetch(`/api/exoskeleton/sessions${qs.toString() ? `?${qs.toString()}` : ""}`, {
      method: "GET",
      timeoutMs: 12000,
    });
    if (!raw || raw.ok === false) {
      return errorResult(raw?.error || "查询会话列表失败", raw || {});
    }
    const rawSessions = Array.isArray(raw.sessions) ? raw.sessions : [];
    const rawHosts = Array.isArray(raw.hosts) ? raw.hosts : [];
    const rawQuery = typeof args.query === "string" && args.query.trim()
      ? args.query.trim()
      : (typeof args.keyword === "string" ? args.keyword.trim() : "");
    const terms = rawQuery ? rawQuery.toLowerCase().split(/\s+/).filter(Boolean) : [];
    const isFull = args.full === true;
    const explicitLimit = typeof args.limit === "number" && Number.isFinite(args.limit) && args.limit > 0
      ? Math.min(200, Math.floor(args.limit))
      : 0;
    const effectiveLimit = isFull ? (explicitLimit || rawSessions.length) : (explicitLimit || 20);

    const runStateRank = (runState) => {
      const upper = String(runState || "").trim().toUpperCase();
      if (upper === "RUN_STATE_RUNNING" || upper === "RUNNING" || upper === "WORKING" || upper === "BUSY") return 2;
      if (upper === "RUN_STATE_WAITING" || upper === "WAITING" || upper === "ACTIVE") return 1;
      return 0;
    };
    const trimStr = (v, max = 140) => {
      const s = typeof v === "string" ? v.trim() : "";
      return s.length > max ? `${s.slice(0, max - 1)}…` : s;
    };
    const matchesTerms = (s) => {
      if (terms.length === 0) return true;
      const ws = String(s?.workspaceDir || s?.cwd || "");
      const proj = String(s?.projectName || (ws ? basename(ws) : ""));
      const hay = [
        s?.title, proj, ws, s?.id, s?.sessionId, s?.hostId, s?.hostName, s?.lastMessagePreview,
      ].filter(Boolean).join(" ").toLowerCase();
      return terms.every((t) => hay.includes(t));
    };

    const sortedMatched = rawSessions
      .filter(matchesTerms)
      .slice()
      .sort((a, b) => {
        const rankDiff = runStateRank(b?.runState) - runStateRank(a?.runState);
        if (rankDiff !== 0) return rankDiff;
        const timeDiff = parseIsoTimeMs(b?.updatedAt || b?.updateTime) - parseIsoTimeMs(a?.updatedAt || a?.updateTime);
        if (timeDiff !== 0) return timeDiff;
        return String(b?.updatedAt || "").localeCompare(String(a?.updatedAt || ""));
      });

    const sliced = sortedMatched.slice(0, Math.max(0, effectiveLimit));
    const sessionsOut = isFull
      ? sliced
      : sliced.map((s) => {
          const ws = trimStr(s?.workspaceDir || s?.cwd, 180);
          const proj = trimStr(s?.projectName || (ws ? basename(ws) : ""), 60);
          const preview = trimStr(s?.lastMessagePreview, 80);
          return {
            hostId: trimStr(s?.hostId, 40),
            id: trimStr(s?.id || s?.sessionId, 80),
            title: trimStr(s?.title, 80),
            ...(proj ? { projectName: proj } : {}),
            runState: trimStr(s?.runState || "RUN_STATE_IDLE", 32),
            workspaceDir: ws,
            updatedAt: trimStr(s?.updatedAt || s?.updateTime, 48),
            ...(preview ? { lastMessagePreview: preview } : {}),
          };
        });

    const hostsOut = isFull
      ? rawHosts
      : rawHosts.map((h) => ({
          hostId: trimStr(h?.hostId, 40),
          hostName: trimStr(h?.hostName || h?.hostId, 60),
          online: Boolean(h?.online),
          callable: Boolean(h?.callable),
          sessionCount: Number(h?.sessionCount ?? (Array.isArray(h?.sessions) ? h.sessions.length : 0)),
        }));

    const out = {
      ok: true,
      compact: !isFull,
      hostCount: hostsOut.length,
      sessionCount: sortedMatched.length,
      totalSessionCount: rawSessions.length,
      returnedSessions: sessionsOut.length,
      ...(rawQuery ? { query: rawQuery } : {}),
      limit: effectiveLimit,
      truncated: sortedMatched.length > sessionsOut.length,
      hosts: hostsOut,
      sessions: sessionsOut,
    };
    return okResult(JSON.stringify(out, null, 2), out);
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
    const envSid = resolveTrustedSessionId();
    const ack = op === "ack_delivery";
    // For send_session, hostId and sessionId name the recipient. Only fromSessionId names the sender.
    const actors = ack ? [...PROJECT_TEAM_ACTOR_KEYS, "ackedBy"] : ["actor", "actorHost", "fromHost"];
    const sessions = ack ? [...PROJECT_TEAM_SESSION_KEYS, "conversationId"] : ["fromSessionId", "actorSessionId"];
    if (ack || envSid) {
      const mismatch = callerMismatch(args, envSid, actors, sessions);
      if (mismatch) return mismatch;
    } else {
      const actorMismatch = callerMismatch(args, envSid, actors, []);
      if (actorMismatch) return actorMismatch;
    }
    if (ack && !envSid) return errorResult(SESSION_HELP, { reason: "session_required" });
    const rawExplicitFrom = !ack && typeof args.fromSessionId === "string" ? args.fromSessionId.trim() : "";
    if (!ack && !envSid && rawExplicitFrom && (rawExplicitFrom.length > 160 || /[\r\n\0]/.test(rawExplicitFrom))) {
      return errorResult("fromSessionId 格式无效（长度超限或包含非法控制字符）", { reason: "invalid_from_session_id" });
    }
    const effectiveFromSid = envSid || rawExplicitFrom;
    const body = { ...args, op };
    for (const key of [...actors, ...sessions]) delete body[key];
    if (ack) return callCoreMcp("exo_bus", { ...body, actor: HOST_ID, sessionId: envSid }, 12000);
    const autoKey = body.idempotencyKey === undefined ? `exo-send-${randomUUID().slice(0, 12)}` : "";
    const result = await callCoreMcp(
      "exo_bus",
      {
        ...body,
        ...(autoKey ? { idempotencyKey: autoKey } : {}),
        fromHost: HOST_ID,
        ...(effectiveFromSid ? { fromSessionId: effectiveFromSid } : {}),
      },
      Math.min(60000, Math.max(5000, reqTimeout + 5000)),
    );
    const effectiveKey = body.idempotencyKey || autoKey || result?.structuredContent?.idempotencyKey || "";
    const withKey = effectiveKey && result?.structuredContent && !result.structuredContent.idempotencyKey
      ? { ...result, structuredContent: { ...result.structuredContent, idempotencyKey: effectiveKey } }
      : result;
    if (effectiveFromSid || withKey.isError || withKey.structuredContent?.replyHint) return withKey;
    const replyHint = "未取得原发件会话地址，无法按投递编号定向回信。请核对原投递，不要重复发送。";
    return { ...withKey, content: [...withKey.content, { type: "text", text: replyHint }],
      structuredContent: { ...withKey.structuredContent, replyHint } };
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
  if (selectors.some(has)) throw new Error("点名未发送。请直接用 to（同伴名或成员编号）、mentionTargets、autoReplyTarget:true，或将 room_history 返回的 participants[].address 放入 notify.recipients 并设 notify.mode=insert。");
  if (action==="room_send" && !has("text") && !has("attachments")) throw new Error("room_send 需提供 text 或 attachments。正文写名字不会点名。");
  if (has("roomId")) throw new Error("project-team 自建群请用 args.groupId，未打开默认群。");
  if (has("args") || has("payload") || (action==="room_history" && has("requestId")))
    throw new Error("群参数放在一层 args。按本人原请求号查询请传 sentRequestId。");
  const fields={
    ...(action==="room_send"&&String(params.detail??"").trim()?{detail:"roomDetail"}:{}),
    ...(action==="room_send"&&has("to")?{to:"to"}:{}),
    ...(action==="room_send"&&has("mentionTargets")?{mentionTargets:"mentionTargets"}:{}),
    ...(action==="room_send"&&params.autoReplyTarget===true?{autoReplyTarget:"autoReplyTarget"}:{}),
    ...(action==="room_send"&&has("attachments")?{attachments:"attachments"}:{}),
    ...(action==="room_send"&&params.keepWorking===true?{keepWorking:"keepWorking"}:{}),
    ...(action==="room_send"&&params.done===true?{done:"done"}:{}),
    ...(action==="room_history"?{threadId:"threadHistory",participantsOnly:"participantsOnly"}:{}),
    groupId:"customGroupId",sentRequestId:"sentRequestId",notify:"projectAddresses",
  };
  const keys=Object.keys(fields).filter(has);
  if (!keys.length) return;
  const protocol=(await help())?.roomProtocol;
  for(const k of keys) if(protocol?.[fields[k]]!==true)
    throw new Error(k==="detail"?"当前项目通道未确认支持技术明细。正文和明细尚未送出，请先更新中枢。":
      k==="to"?"当前中枢版本未声明支持群聊按名字直接点名（to），本次未发出（绝不会降级为普通发群）。请先更新中枢或改用 notify。":
      "中枢未声明支持 "+k+"，本次未读取或发送群消息。请核对当前中枢版本。");
}

function confirmSentOriginal(action, params, data) {
  if (action==="room_send" && typeof params.detail==="string" && params.detail.trim() && data?.room?.message?.detail!==params.detail)
    throw new Error("群消息已有回执，技术明细未核对一致。请用 sentRequestId 查原号，勿重发。");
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
      "to","mentionTargets","autoReplyTarget","attachments","detail","keepWorking","done",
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

  const AUTO_REQ_ACTIONS = new Set([
    "room_send", "room_ack", "room_status", "send", "reply", "align",
    "discuss", "propose", "respond", "claim", "release", "invite", "finding", "wake",
  ]);
  const autoReqId = AUTO_REQ_ACTIONS.has(actionLower) && cleanInnerArgs.requestId === undefined
    ? `exo-req-${randomUUID().slice(0, 12)}`
    : "";
  if (autoReqId) cleanInnerArgs.requestId = autoReqId;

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
    const status = err && typeof err === "object" && typeof err.status === "number" ? err.status : 0;
    const msg = (errData && typeof errData.error === "string" && errData.error.trim())
      ? errData.error.trim()
      : (err instanceof Error ? err.message : String(err));
    const isClientReject = status >= 400 && status < 500;
    const cands = Array.isArray(errData?.candidates) ? errData.candidates : (Array.isArray(errData?.data?.candidates) ? errData.data.candidates : null);
    const candLine = cands && cands.length
      ? `\n可选成员：${cands.map((c) => `${c.name || c.label || c.id} (${c.id || c.to || ""})`).join("、")}`
      : "";
    const reqHint = !isClientReject && cleanInnerArgs.requestId ? `（requestId=${cleanInnerArgs.requestId}）` : "";
    return errorResult(
      isClientReject ? `${msg}${candLine}` : `${msg}${reqHint}（本次请求结果未知，请先查询原件确认当前状态后再决定是否重试）`,
      { ...(errData || { ok: false, error: msg }), ...(cleanInnerArgs.requestId ? { requestId: cleanInnerArgs.requestId } : {}) },
    );
  }

  if (resp?.ok !== true || resp.data?.ok === false) {
    const msg = resp?.error || resp?.data?.error || "project-team 调用失败";
    const status = Number(resp?.status || resp?.data?.status || 0);
    const isClientReject = status >= 400 && status < 500;
    const cands = Array.isArray(resp?.candidates) ? resp.candidates : (Array.isArray(resp?.data?.candidates) ? resp.data.candidates : null);
    const candLine = cands && cands.length
      ? `\n可选成员：${cands.map((c) => `${c.name || c.label || c.id} (${c.id || c.to || ""})`).join("、")}`
      : "";
    return errorResult(
      isClientReject ? `${msg}${candLine}` : `${msg}（如已触发写入，请先查询原件确认状态再决定是否重试）`,
      { ...resp, ...(cleanInnerArgs.requestId ? { requestId: cleanInnerArgs.requestId } : {}), ok: false },
    );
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
  const validOps = ["list", "call", "adapter_spec", "assemble", "pin", "surface_state", "review_compare", "review_dispatch", "extensions", "register_extension", "unregister_extension", "replace_view", "extension_health"];
  const rawOp = String(args.op || "").trim().toLowerCase();
  const op = !rawOp && typeof args.organId === "string" && args.organId.trim() ? "call" : rawOp;
  if (!op) {
    return errorResult(
      `exo_organ 必须显式指定 op 参数（合法值：${validOps.join(" | ")}），拒绝静默回落到 list`,
      { validOps },
    );
  }
  if (op === "call" && !String(args.organId || "").trim()) {
    return errorResult("exo_organ(call) 需要提供非空的 organId");
  }
  const organIdLower = String(args.organId || "").trim().toLowerCase();
  if (op === "call" && organIdLower === "project-team") {
    return handleProjectTeamOrganCall(args);
  }
  if (op === "call" && organIdLower === "team-swarm") {
    const rawAction = String(args.action || args.args?.action || args.payload?.action || "list").trim();
    const inner = args.args && typeof args.args === "object" && !Array.isArray(args.args)
      ? { ...args.args }
      : (args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? { ...args.payload } : {});
    const swarmKeys = [
      "roomId", "text", "alias", "mentions", "title", "status", "owner", "assignee", "reviewer", "branch", "blocked",
      "taskId", "url", "commitSha", "commit", "testedCommitSha", "untestedScope", "summary", "verdict", "note", "comment",
      "prId", "eventId", "requestId", "bindingId", "inviteUri", "displayName",
      "includeSessions", "hostId", "sessionId", "skipBind", "announce", "deliveryId",
    ];
    for (const k of swarmKeys) {
      if (args[k] === undefined) continue;
      if (inner[k] !== undefined && JSON.stringify(inner[k]) !== JSON.stringify(args[k])) {
        return errorResult(`参数 ${k} 在顶层与 args 中同时提供且值不一致，请只保留一份。`, { reason: "arg_conflict" });
      }
      if (inner[k] === undefined) inner[k] = args[k];
    }
    const swarmWriteActions = new Set(["reply", "send", "ai_reply", "task", "pr", "review"]);
    let outReqId = "";
    if (swarmWriteActions.has(rawAction.toLowerCase())) {
      const explicitEv = typeof inner.eventId === "string" && inner.eventId.trim() ? inner.eventId.trim() : "";
      const explicitReq = typeof inner.requestId === "string" && inner.requestId.trim() ? inner.requestId.trim() : "";
      if (explicitEv && explicitReq && explicitEv !== explicitReq) {
        return errorResult("参数 eventId 与兼容别名 requestId 同时传入且值不一致，请只保留一份。", { reason: "arg_conflict", ok: false });
      }
      if (explicitEv) {
        outReqId = explicitEv;
      } else if (explicitReq) {
        outReqId = explicitReq;
      } else if (inner.eventId === undefined && inner.requestId === undefined) {
        outReqId = `swarm-${randomUUID().slice(0, 12)}`;
        inner.requestId = outReqId;
      }
    }
    const envSid = resolveTrustedSessionId();
    let resp;
    try {
      resp = await daemonFetch("/api/exoskeleton/organ/call", {
        method: "POST",
        timeoutMs: 20000,
        body: {
          organId: "team-swarm",
          action: rawAction,
          actor: HOST_ID,
          ...(envSid ? { sessionId: envSid } : {}),
          ...(typeof args.workspaceDir === "string" && args.workspaceDir.trim() ? { workspaceDir: args.workspaceDir.trim() } : {}),
          args: inner,
        },
      });
    } catch (err) {
      const errData = err && typeof err === "object" && err.data && typeof err.data === "object" ? err.data : undefined;
      const msg = (errData && typeof errData.error === "string" && errData.error.trim())
        ? errData.error.trim()
        : (err instanceof Error ? err.message : String(err));
      return errorResult(msg, {
        ...(errData || { error: msg }),
        ...(outReqId ? { requestId: outReqId } : {}),
        ok: false,
      });
    }
    if (!resp || resp.ok !== true) {
      return errorResult(resp?.error || "team-swarm 调用失败", {
        ...(resp || {}),
        ...(outReqId ? { requestId: outReqId } : {}),
        ok: false,
      });
    }
    const resolvedReqId = outReqId || (typeof resp.requestId === "string" && resp.requestId.trim() ? resp.requestId.trim() : "");
    const outResp = resolvedReqId ? { ...resp, requestId: resolvedReqId } : resp;
    return okResult(JSON.stringify(resp.data ?? outResp, null, 2), outResp);
  }
  if (op === "call" && organIdLower === "thought") {
    const rawAction = String(args.action || args.args?.action || args.payload?.action || "").trim();
    if (!rawAction) {
      return errorResult("exo_organ(thought) 需要提供 action（如 discuss / transcript / reply / stop / help）");
    }
    const inner = args.args && typeof args.args === "object" && !Array.isArray(args.args)
      ? { ...args.args }
      : (args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? { ...args.payload } : {});
    for (const k of ["to", "from", "question", "text", "scope", "topicId", "postRef", "find", "tail", "limit", "budgetChars", "beforeSeq", "afterSeq", "throughSeq", "next", "requestId", "full"]) {
      if (args[k] === undefined) continue;
      if (inner[k] !== undefined && JSON.stringify(inner[k]) !== JSON.stringify(args[k])) {
        return errorResult(`参数 ${k} 在顶层与 args 中同时提供且值不一致，请只保留一份。`, { reason: "arg_conflict" });
      }
      if (inner[k] === undefined) inner[k] = args[k];
    }
    const thoughtWriteActions = new Set(["discuss", "reply", "post", "stop", "stop_sharing", "create", "conclude"]);
    if (thoughtWriteActions.has(rawAction.toLowerCase()) && inner.requestId === undefined) {
      inner.requestId = `thought-${randomUUID().slice(0, 12)}`;
    }
    const envSid = resolveTrustedSessionId();
    if (rawAction !== "help" && !envSid) {
      const helpInfo = await daemonFetch("/api/exoskeleton/organ/call", {
        method: "POST",
        timeoutMs: 6000,
        body: { organId: "project-team", action: "help", actor: HOST_ID, args: {} },
      }).catch(() => null);
      const rawThought = helpInfo?.data?.projectAccess?.thought;
      const thoughtScript = typeof rawThought === "string"
        ? rawThought
        : (Array.isArray(rawThought?.args) && typeof rawThought.args[0] === "string" ? rawThought.args[0] : "");
      const samplePayload = JSON.stringify(inner);
      const tip = thoughtScript
        ? `当前反重力长驻插件进程未注入单会话 ID；请在原会话终端用 UTF-8 标准输入执行：'${samplePayload.replace(/'/g, "''")}' | node "${thoughtScript}" ${rawAction}`
        : '当前反重力长驻插件进程未注入单会话 ID；请先调 exo_organ({ op: "call", organId: "project-team", action: "help" }) 从 projectAccess.thought.args[0] 取脚本绝对路径后在原会话终端用 UTF-8 JSON 标准输入执行。';
      return errorResult(tip, { reason: "session_required", thoughtScript });
    }
    let resp;
    try {
      resp = await daemonFetch("/api/exoskeleton/organ/call", {
        method: "POST",
        timeoutMs: 25000,
        body: {
          organId: "thought",
          action: rawAction,
          actor: HOST_ID,
          ...(envSid ? { sessionId: envSid } : {}),
          ...(typeof args.workspaceDir === "string" && args.workspaceDir.trim() ? { workspaceDir: args.workspaceDir.trim() } : {}),
          args: inner,
        },
      });
    } catch (err) {
      const errData = err && typeof err === "object" && err.data && typeof err.data === "object" ? err.data : undefined;
      const cands = Array.isArray(errData?.candidates)
        ? errData.candidates
        : (Array.isArray(errData?.data?.candidates) ? errData.data.candidates : undefined);
      const msg = (errData && typeof errData.error === "string" && errData.error.trim())
        ? errData.error.trim()
        : (err instanceof Error ? err.message : String(err));
      return errorResult(msg, {
        ...(errData || { error: msg }),
        ...(cands ? { candidates: cands } : {}),
        ...(inner.requestId ? { requestId: inner.requestId } : {}),
        ok: false,
      });
    }
    if (!resp || resp.ok !== true) {
      const cands = Array.isArray(resp?.candidates)
        ? resp.candidates
        : (Array.isArray(resp?.data?.candidates) ? resp.data.candidates : undefined);
      return errorResult(resp?.error || "thought 调用失败", {
        ...(resp || {}),
        ...(cands ? { candidates: cands } : {}),
        ...(inner.requestId ? { requestId: inner.requestId } : {}),
        ok: false,
      });
    }
    const thoughtOut = inner.requestId && !resp.requestId ? { ...resp, requestId: inner.requestId } : resp;
    return okResult(JSON.stringify(resp.data ?? thoughtOut, null, 2), thoughtOut);
  }
  const normalizedArgs = args.args && typeof args.args === "object" && !Array.isArray(args.args)
    ? { ...args.args }
    : (args.payload && typeof args.payload === "object" && !Array.isArray(args.payload) ? { ...args.payload } : undefined);
  const actLow = String(args.action || normalizedArgs?.action || "").trim().toLowerCase();
  const prevOpLow = String(normalizedArgs?.op || args.previewOp || "").trim().toLowerCase();
  const needsAutoOrganWriteReq = op === "call" && (
    (organIdLower === "wb_plan" && (["cleanup_drafts", "discard_drafts", "discard_draft"].includes(actLow) || (actLow === "preview" && ["remove", "prune"].includes(prevOpLow))))
    || (organIdLower === "wb_ticket" && ["retire", "archive", "close"].includes(actLow))
  );
  const autoOrganReqId = needsAutoOrganWriteReq && args.requestId === undefined && normalizedArgs?.requestId === undefined
    ? `exo-w-${randomUUID().replace(/-/g, "").slice(0, 12)}`
    : undefined;
  const res = await callCoreMcp(
    "exo_organ",
    {
      ...args,
      op,
      ...(autoOrganReqId ? { requestId: autoOrganReqId } : {}),
      ...(normalizedArgs !== undefined ? { args: normalizedArgs } : {}),
      ...(op === "assemble" && !args.trigger ? { trigger: "agent" } : {}),
    },
    op === "call" || op === "review_dispatch" ? Math.min(65000, Math.max(5000, Number(args.timeoutMs) ? Number(args.timeoutMs) + 5000 : 30000)) : 10000,
  );
  if (op === "list" && res && Array.isArray(res.content)) {
    res.content = res.content.map((blk) => (
      blk?.type === "text" && typeof blk.text === "string"
        ? { ...blk, text: blk.text.replace(/详见\s*builtinMaturity\s*字段/g, '详见 builtinCapabilities 字段（或调用 exo_organ(op="extensions", includeBuiltin=true) 查看）') }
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

  // Allowlisted same-origin subpage / preview HTML / text / image pass-through for SEP-1865 sandbox srcdoc rendering.
  if (action === "daemon_subpage") {
    const method = String(args.method || "GET").trim().toUpperCase();
    if (method !== "GET") {
      return errorResult(`daemon_subpage 仅支持只读 GET 方法，不支持：${method}`, { blocked: true });
    }
    const check = validateDaemonSubpagePath(args.path);
    if (!check.ok) {
      return errorResult(check.error, { path: String(args.path ?? ""), blocked: true });
    }
    const timeoutMs = typeof args.timeoutMs === "number" && Number.isFinite(args.timeoutMs)
      ? Math.min(20000, Math.max(500, Math.floor(args.timeoutMs)))
      : 8000;
    const maxBytes = typeof args.maxBytes === "number" && Number.isFinite(args.maxBytes)
      ? Math.min(MAX_SUBPAGE_BYTES, Math.max(16 * 1024, Math.floor(args.maxBytes)))
      : MAX_SUBPAGE_BYTES;
    const fetchOnce = async (forceReconnect = false) => {
      const daemon = await ensureDaemonAndRegister(forceReconnect, { allowSpawn: cachedDaemon === null });
      const resp = await httpRequestBuffer(`${daemon.origin}${check.path}`, {
        timeoutMs,
        maxBytes,
        headers: {
          accept: "text/html,application/xhtml+xml,image/*,application/pdf,text/plain,*/*;q=0.5",
        },
      });
      return { daemon, resp };
    };
    let fetched;
    try {
      fetched = await fetchOnce(false);
    } catch (err) {
      if (err && typeof err === "object" && err.code === "ECONNREFUSED") {
        fetched = await fetchOnce(true);
      } else {
        throw err;
      }
    }
    const { daemon, resp } = fetched;
    const status = resp.status || 502;
    const httpOk = status >= 200 && status < 300;
    const contentType = String(resp.headers?.["content-type"] || "application/octet-stream");
    const mimeType = contentType.split(";")[0].trim().toLowerCase() || "application/octet-stream";
    const isTextLike =
      mimeType.startsWith("text/") ||
      mimeType === "application/json" ||
      mimeType === "application/javascript" ||
      mimeType === "application/xhtml+xml" ||
      mimeType === "application/xml" ||
      mimeType === "image/svg+xml";
    const isImageBinary = mimeType.startsWith("image/") && !isTextLike;
    const isEmbeddableBinary = isImageBinary || mimeType === "application/pdf";

    if (isTextLike) {
      const text = resp.buffer.toString("utf8");
      return okResult("ok", {
        ok: httpOk,
        status,
        __httpStatus: status,
        __httpOk: httpOk,
        contentType,
        mimeType,
        encoding: "utf8",
        text,
        bytes: resp.bytes,
        path: check.path,
        uiUrl: daemon.uiUrl,
      });
    }
    if (isEmbeddableBinary || resp.bytes <= 512 * 1024) {
      const dataUri = `data:${mimeType};base64,${resp.buffer.toString("base64")}`;
      return okResult("ok", {
        ok: httpOk,
        status,
        __httpStatus: status,
        __httpOk: httpOk,
        contentType,
        mimeType,
        encoding: "data_uri",
        dataUri,
        bytes: resp.bytes,
        path: check.path,
        uiUrl: daemon.uiUrl,
      });
    }
    return okResult("ok", {
      ok: false,
      status,
      __httpStatus: status,
      __httpOk: false,
      contentType,
      mimeType,
      encoding: "unsupported_binary",
      bytes: resp.bytes,
      path: check.path,
      uiUrl: daemon.uiUrl,
      error: `资源类型 ${mimeType}（${resp.bytes} 字节）不支持在沙箱内联渲染，请在独立桌面外骨骼中查看。`,
    });
  }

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
            experimental: { "exoskeleton/roomProtocol": { preflight: 1 } },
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
                ui: {
                  prefersBorder: false,
                  csp: {
                    connectDomains: [],
                    resourceDomains: [],
                    frameDomains: [],
                  },
                },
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
                ui: {
                  prefersBorder: false,
                  csp: {
                    connectDomains: [],
                    resourceDomains: [],
                    frameDomains: [],
                  },
                },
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
