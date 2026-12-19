#!/usr/bin/env node
/**
 * Standalone Exoskeleton Core Daemon (`daemon/server.mjs`).
 *
 * Pure Node ESM server (zero added external dependencies) that:
 *  - Hosts the existing compiled workbench kernel & 16 parts via a minimal WebServer adapter
 *  - Serves a zero-CDN standalone browser console (`GET /`) and offline React vendor assets (`GET /vendor/*`)
 *  - Manages single-instance discovery (`~/.exoskeleton/runtime.json`) and optional legacy endpoint sync
 *  - Provides shell registration & capability negotiation (`/api/workbench-v2/shell/*`, `/capabilities`, `/adapter-spec`)
 */
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createBootloader } from "../loader/bootloader.js";
import {
  computeShellHash,
  persistRuntimeEndpoint,
  readUserConfig,
  removeRuntimeEndpoint,
  resolveWorkbenchHome,
} from "../loader/host-config.js";
import { createWebServerHandlers } from "../loader/web-handlers.js";
import { createWorkspacePool } from "../loader/workspace-pool.js";
import { createExocortex } from "../cortex/store.mjs";
import { mountAiDiscoveryRoutes } from "./ai-discovery-routes.mjs";
import { mountBuiltinKitsRoutes } from "./builtin-kits-routes.mjs";
import {
  isShellCallable,
  mountBorrowRoutes,
  normalizeLoopbackUrl,
  normalizeProvides,
} from "./borrow-routes.mjs";
import { mountCortexRoutes } from "./cortex-routes.mjs";
import { mountMcpHttpRoutes } from "./mcp-http-routes.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { renderCornerDecisionHtml, renderPeekHtml } from "./peek-ui.mjs";
import { mountRemoteTunnelRoutes } from "./remote-tunnel.mjs";
import { mountSafetyAndAssistRoutes } from "./safety-and-assist-routes.mjs";
import { ALREADY_RUNNING_CODE, acquireSingleInstanceGate } from "./single-instance-gate.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";
import { createAdaptiveSwarmOrgan } from "../organs/adaptive-swarm.mjs";
import { createWarRoomOrgan } from "../organs/war-room.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";

const API_PREFIX = "/api/workbench-v2";
const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(DAEMON_DIR, "..");
const LOADER_DIR = join(PKG_ROOT, "loader");
const BOOT_SHELL_HASH = computeShellHash(LOADER_DIR);
const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export const CORE_CAPABILITIES = [
  "preview.multiType",
  "vault.threeTrack",
  "exocortex.threeTrack",
  "cockpit.vitals",
  "blueprint.board",
  "worktree.isolation",
  "python.runtime",
  "dropin.parts",
  "mobile.companion",
  "offpeak.gate",
  "plain.guide",
];

export const SUPPORTED_SHELL_CAPABILITIES = [
  {
    id: "ui.sidePane",
    description: "宿主原生右侧栏内嵌展示",
    dsh: "sidebarRightTabs",
    antigravity: "MCP App aux_pane + global",
    browser: "独立浏览器整页展示",
  },
  {
    id: "ui.inputDock",
    description: "对话输入框上方 0 像素轻提示条",
    dsh: "conversation.input.dock",
    antigravity: "暂不申报（走侧栏面板/胶囊）",
    browser: "页面内提示条",
  },
  {
    id: "chat.sendMessage",
    description: "从外骨骼面板向主对话发送消息",
    dsh: "sessions.sendMessage",
    antigravity: "app.sendMessage",
    browser: "复制提示或独立对话",
  },
  {
    id: "chat.attachContext",
    description: "向用户下一句对话贴上下文胶囊",
    dsh: "systemPrompt.section",
    antigravity: "app.updateModelContext",
    browser: "无",
  },
  {
    id: "host.spawnSession",
    description: "拉起宿主原生多代理子会话",
    dsh: "sessions.create",
    antigravity: "target: new 后台对话",
    browser: "外部 ACP / 独立执行",
  },
  {
    id: "host.confineTools",
    description: "物理收口子会话工具可见面",
    dsh: "tools.restrict",
    antigravity: "暂不申报（优雅降级）",
    browser: "无",
  },
  {
    id: "host.cuaGuard",
    description: "拦截宿主桌面自动操作鼠键冲突",
    dsh: "cua/operation-submit",
    antigravity: "暂不申报（优雅降级）",
    browser: "无",
  },
];

const VENDOR_MIME = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

function readPackageVersion() {
  try {
    const raw = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));
    return typeof raw?.version === "string" && raw.version.trim() ? raw.version.trim() : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

function isSameFsPath(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a.trim() || !b.trim()) return false;
  const na = resolve(a.trim()).replace(/[\\/]+$/, "");
  const nb = resolve(b.trim()).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? na.toLowerCase() === nb.toLowerCase() : na === nb;
}

export function resolveExoskeletonHome(explicitHome, env = process.env) {
  if (typeof explicitHome === "string" && explicitHome.trim()) return resolve(explicitHome.trim());
  const fromEnv = env?.EXOSKELETON_HOME?.trim();
  if (fromEnv) return resolve(fromEnv);
  return resolve(join(homedir(), ".exoskeleton"));
}

export function resolveDaemonIsolation(options = {}, env = process.env) {
  const defaultExoHome = resolve(join(homedir(), ".exoskeleton"));
  const defaultRuntimeFile = resolve(join(defaultExoHome, "runtime.json"));
  const explicitHome =
    typeof options?.homeDir === "string" && options.homeDir.trim() ? resolve(options.homeDir.trim()) : "";
  const explicitRuntime =
    typeof options?.runtimeFilePath === "string" && options.runtimeFilePath.trim()
      ? resolve(options.runtimeFilePath.trim())
      : "";
  const envHome = typeof env?.EXOSKELETON_HOME === "string" && env.EXOSKELETON_HOME.trim()
    ? resolve(env.EXOSKELETON_HOME.trim())
    : "";
  const hasNonDefaultHome = Boolean(explicitHome && !isSameFsPath(explicitHome, defaultExoHome));
  const hasNonDefaultRuntime = Boolean(explicitRuntime && !isSameFsPath(explicitRuntime, defaultRuntimeFile));
  const hasNonDefaultEnvHome = Boolean(envHome && !isSameFsPath(envHome, defaultExoHome));
  const isIsolated = Boolean(
    options?.isolated === true || hasNonDefaultHome || hasNonDefaultRuntime || hasNonDefaultEnvHome,
  );
  const exoHome = isIsolated
    ? (explicitHome || (explicitRuntime ? dirname(explicitRuntime) : (envHome || defaultExoHome)))
    : defaultExoHome;
  const runtimeFilePath = isIsolated
    ? (explicitRuntime || join(exoHome, "runtime.json"))
    : defaultRuntimeFile;
  const workbenchHome = isIsolated ? join(exoHome, "workbench-v2") : resolveWorkbenchHome(undefined, env);
  return { isIsolated, exoHome, runtimeFilePath, workbenchHome };
}

function sendJson(res, status, body) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function sendHtml(res, status, html) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(html);
}

function headerValue(req, name) {
  const headers = req?.headers ?? {};
  const wanted = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== wanted) continue;
    const raw = headers[key];
    const val = Array.isArray(raw) ? raw[0] : raw;
    return typeof val === "string" ? val.trim() : "";
  }
  return "";
}

function isLoopbackAddress(rawAddr) {
  const clean = String(rawAddr || "").trim().replace(/^::ffff:/i, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "::1";
}

function isPrivateLanOrLoopbackAddress(rawAddr) {
  const clean = String(rawAddr || "").trim().replace(/%\S+$/, "").replace(/^::ffff:/i, "").toLowerCase();
  if (!clean) return false;
  if (clean === "127.0.0.1" || clean === "::1" || clean.startsWith("fe80:") || clean.startsWith("fc") || clean.startsWith("fd")) {
    return true;
  }
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(clean);
  if (!m) return false;
  const [a, b, c, d] = m.slice(1).map(Number);
  if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
  if (a === 127 || a === 10 || (a === 192 && b === 168)) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return a === 169 && b === 254;
}

function createRemoteTokenReader(workbenchHome) {
  const filePath = join(workbenchHome, "remote-commander.json");
  let cachedMtime = -1;
  let cachedToken = "";
  const readToken = () => {
    if (!existsSync(filePath)) return "";
    try {
      const mtime = statSync(filePath).mtimeMs;
      if (mtime !== cachedMtime) {
        cachedMtime = mtime;
        const parsed = JSON.parse(readFileSync(filePath, "utf8"));
        cachedToken = typeof parsed?.token === "string" ? parsed.token.trim() : "";
      }
    } catch { /* keep last known token */ }
    return cachedToken;
  };
  return {
    getToken: readToken,
    verifyToken(candidate) {
      const expected = readToken();
      const clean = String(candidate || "").trim();
      if (!clean || !expected) return false;
      const a = Buffer.from(clean, "utf8");
      const b = Buffer.from(expected, "utf8");
      return a.length === b.length && timingSafeEqual(a, b);
    },
  };
}

function resolveLoopbackCommandUrl(rawCallbackUrl) {
  const clean = typeof rawCallbackUrl === "string" ? rawCallbackUrl.trim().replace(/\/+$/, "") : "";
  if (!clean) return "";
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    return "";
  }
  if (parsed.protocol !== "http:") return "";
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host !== "127.0.0.1" && host !== "localhost" && host !== "::1") return "";
  const pathname = parsed.pathname.replace(/\/+$/, "");
  if (pathname.endsWith("/remote/command")) return `${parsed.origin}${pathname}`;
  if (pathname.endsWith(API_PREFIX)) return `${parsed.origin}${pathname}/remote/command`;
  if (!pathname || pathname === "/") return `${parsed.origin}${API_PREFIX}/remote/command`;
  return `${parsed.origin}${pathname}/remote/command`;
}

function postLocalCommand(targetUrl, payload, token = "", timeoutMs = 20000) {
  return new Promise((resolvePost, rejectPost) => {
    let parsed;
    try {
      parsed = new URL(targetUrl);
    } catch (err) {
      rejectPost(err);
      return;
    }
    const bodyBuf = Buffer.from(JSON.stringify(payload ?? {}), "utf8");
    const headers = {
      accept: "application/json",
      "content-type": "application/json; charset=utf-8",
      "content-length": String(bodyBuf.byteLength),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    };
    let settled = false;
    const done = (err, val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (err) rejectPost(err);
      else resolvePost(val);
    };
    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: `${parsed.pathname}${parsed.search}`,
        method: "POST",
        headers,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          text += chunk;
          if (text.length > MAX_JSON_BODY_BYTES) {
            req.destroy();
            done(new Error("宿主返回体过大"));
          }
        });
        res.on("end", () => {
          let data = {};
          try { data = text.trim() ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
          done(null, { status: res.statusCode || 0, data });
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      done(new Error("转发指令给宿主超时"));
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => done(err));
    req.end(bodyBuf);
  });
}

function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader) return true;
  const lower = hostHeader.trim().toLowerCase();
  if (lower.startsWith("[::1]")) {
    const rest = lower.slice(5);
    return rest === "" || /^:\d+$/.test(rest);
  }
  const hostname = lower.split(":")[0] ?? "";
  return hostname === "127.0.0.1" || hostname === "localhost";
}

function checkLocalDaemonAccess(req) {
  if (req?.socket === undefined && req?.connection === undefined && req?.headers === undefined) {
    return { ok: true, status: 200, error: "" };
  }
  const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
  if (!isLoopbackAddress(rawAddr)) {
    return { ok: false, status: 403, error: "仅允许本机回环地址访问独立中枢控制接口" };
  }
  for (const proxy of ["x-forwarded-for", "x-real-ip", "forwarded"]) {
    if (headerValue(req, proxy)) {
      return { ok: false, status: 403, error: `禁止通过代理头 (${proxy}) 访问独立中枢接口` };
    }
  }
  const host = headerValue(req, "host");
  if (host && !isLoopbackHostHeader(host)) {
    return { ok: false, status: 403, error: "非法 Host 请求头" };
  }
  const origin = headerValue(req, "origin");
  if (origin) {
    if (origin === "null") {
      return { ok: false, status: 403, error: "禁止来自 null 来源的请求" };
    }
    let parsed;
    try {
      parsed = new URL(origin);
    } catch {
      return { ok: false, status: 403, error: "非法 Origin 请求头" };
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, status: 403, error: "不支持的 Origin 协议" };
    }
    if (host && parsed.host.toLowerCase() !== host.toLowerCase()) {
      return { ok: false, status: 403, error: "跨源请求已被独立中枢安全网关拦截" };
    }
    if (!host && !isLoopbackHostHeader(parsed.host)) {
      return { ok: false, status: 403, error: "非本机来源请求已被拦截" };
    }
  }
  return { ok: true, status: 200, error: "" };
}

async function readJsonBody(req) {
  if (req?.body !== undefined) {
    const parsed = typeof req.body === "string" ? (req.body.trim() ? JSON.parse(req.body) : {}) : req.body;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Request body must be a JSON object");
    }
    return parsed;
  }
  let text = "";
  let bytes = 0;
  for await (const chunk of req) {
    const part = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    bytes += Buffer.byteLength(part, "utf8");
    if (bytes > MAX_JSON_BODY_BYTES) throw new Error("Request body too large");
    text += part;
  }
  let parsed = {};
  try {
    parsed = text.trim() ? JSON.parse(text) : {};
  } catch {
    throw new Error("Invalid JSON body");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Request body must be a JSON object");
  }
  return parsed;
}

function normalizeCapabilities(raw) {
  if (!Array.isArray(raw)) return [];
  const out = new Set();
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) out.add(item.trim());
  }
  return [...out].sort();
}

let atomicSeq = 0;
function atomicWriteJson(filePath, data) {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = JSON.stringify(data, null, 2) + "\n";
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${++atomicSeq}.tmp`;
  writeFileSync(tmp, payload, "utf8");
  try {
    renameSync(tmp, filePath);
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    if (code === "EPERM" || code === "EACCES" || code === "EBUSY") {
      try {
        writeFileSync(filePath, payload, "utf8");
      } finally {
        try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      }
      return;
    }
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

function matchPrefix(pathname, routePath) {
  if (routePath === "/") return pathname.startsWith("/");
  if (routePath.endsWith("/")) {
    return pathname.startsWith(routePath) || pathname === routePath.slice(0, -1);
  }
  return pathname === routePath || pathname.startsWith(`${routePath}/`);
}

/**
 * Minimal WebServer adapter implementing `mountWebServerBridge`'s contract:
 *   `register({ kind: "exact" | "prefix", path, auth, handler }) => dispose`
 * Dispatches exact routes first, then longest matching prefix route.
 */
export function createHttpWebServerAdapter() {
  const exactRoutes = [];
  const prefixRoutes = [];
  let origin = "";
  let host = "127.0.0.1";
  let port = 0;

  function register(route) {
    if (!route || typeof route.path !== "string" || typeof route.handler !== "function") {
      throw new TypeError("WebServer.register requires { kind, path, handler }");
    }
    const kind = route.kind === "prefix" ? "prefix" : "exact";
    const entry = {
      kind,
      path: route.path,
      auth: route.auth ?? "anonymous",
      handler: route.handler,
    };
    const bucket = kind === "prefix" ? prefixRoutes : exactRoutes;
    bucket.push(entry);
    let disposed = false;
    return () => {
      if (disposed) return;
      disposed = true;
      const idx = bucket.indexOf(entry);
      if (idx >= 0) bucket.splice(idx, 1);
    };
  }

  function match(pathname) {
    for (let i = exactRoutes.length - 1; i >= 0; i -= 1) {
      if (exactRoutes[i].path === pathname) return exactRoutes[i];
    }
    let best = null;
    for (let i = prefixRoutes.length - 1; i >= 0; i -= 1) {
      const candidate = prefixRoutes[i];
      if (!matchPrefix(pathname, candidate.path)) continue;
      if (!best || candidate.path.length > best.path.length) best = candidate;
    }
    return best;
  }

  async function dispatch(req, res) {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {
      pathname = "/";
    }
    const matched = match(pathname);
    if (!matched) {
      sendJson(res, 404, { ok: false, error: `Not found: ${pathname}` });
      return;
    }
    try {
      await matched.handler(req, res);
    } catch (err) {
      if (!res.headersSent && !res.writableEnded) {
        sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  }

  return {
    register,
    dispatch,
    getOrigin: () => origin,
    setAddress(nextHost, nextPort) {
      host = nextHost;
      port = nextPort;
      const displayHost = nextHost === "0.0.0.0" || nextHost === "::" ? "127.0.0.1" : nextHost;
      origin = `http://${displayHost}:${nextPort}`;
    },
    get host() { return host; },
    get port() { return port; },
  };
}

/** Build the structured self-adaptation specification returned by `GET /api/workbench-v2/adapter-spec`. */
export function buildAdapterSpec(meta = {}) {
  const origin = String(meta.origin || "");
  const apiBase = String(meta.apiBase || (origin ? `${origin}${API_PREFIX}` : API_PREFIX));
  const uiUrl = String(meta.uiUrl || (origin ? `${origin}/` : "/"));
  const healthUrl = origin ? `${origin}/health` : "/health";

  return {
    ok: true,
    schemaVersion: 1,
    name: "exoskeleton-core-daemon",
    version: String(meta.version || readPackageVersion()),
    standalone: true,
    runtime: {
      origin,
      apiBase,
      uiUrl,
      healthUrl,
      runtimeFile: "~/.exoskeleton/runtime.json",
    },
    seams: [
      {
        order: 1,
        id: "discover_or_start",
        title: "发现或静默拉起单实例独立中枢",
        description: "调用 daemon/ensure-daemon.mjs（或读取 ~/.exoskeleton/runtime.json 并探活 GET /health）拿到唯一 apiBase 与 uiUrl。",
        action: "import { ensureExoskeletonDaemon } from \"./daemon/ensure-daemon.mjs\"",
      },
      {
        order: 2,
        id: "register_shell",
        title: "申报宿主能力清单（能力协商）",
        description: "宿主薄壳启动时调用 POST /api/workbench-v2/shell/register 申报真实支持的能力，优雅退出时调用 POST /api/workbench-v2/shell/unregister。",
        action: "POST /api/workbench-v2/shell/register",
      },
      {
        order: 3,
        id: "bridge_tools",
        title: "薄转发工具调用至中枢",
        description: "将宿主原生工具注册机制（Plugin Tool / Extension Command / 轻 MCP）转发到 POST /api/workbench-v2/tool。",
        action: "POST /api/workbench-v2/tool",
      },
      {
        order: 4,
        id: "embed_ui",
        title: "嵌入外骨骼界面（可选）",
        description: "若宿主支持侧边栏 Webview / Iframe / MCP App，直接接入 uiUrl 或通过 MCP 工具渲染；无侧栏宿主直接浏览器打开 uiUrl。",
        action: "GET /",
      },
    ],
    coreCapabilities: CORE_CAPABILITIES,
    supportedCapabilities: SUPPORTED_SHELL_CAPABILITIES,
    endpoints: {
      health: "GET /health",
      ui: "GET /",
      peek: "GET /peek",
      cornerDecision: "GET /corner-decision",
      vendor: "GET /vendor/:file",
      desktopDiscoverAis: "GET /api/exoskeleton/desktop/discover-ais",
      desktopConnectAi: "POST /api/exoskeleton/desktop/connect-ai",
      desktopDisconnectAi: "POST /api/exoskeleton/desktop/disconnect-ai",
      desktopDirectBrain: "GET|POST /api/exoskeleton/desktop/direct-brain",
      desktopDirectChat: "POST /api/exoskeleton/desktop/direct-chat",
      state: `GET ${API_PREFIX}/state`,
      events: `GET ${API_PREFIX}/events`,
      parts: `GET ${API_PREFIX}/parts`,
      config: `GET|POST ${API_PREFIX}/config`,
      tool: `POST ${API_PREFIX}/tool`,
      surface: `POST ${API_PREFIX}/surface`,
      surfaceState: "GET /api/exoskeleton/surface/state",
      surfaceAssemble: "POST /api/exoskeleton/surface/assemble",
      surfacePin: "POST /api/exoskeleton/surface/pin",
      surfacePulse: "POST /api/exoskeleton/surface/pulse",
      clientBundle: `GET ${API_PREFIX}/client-bundle.js`,
      shellRegister: `POST ${API_PREFIX}/shell/register`,
      shellUnregister: `POST ${API_PREFIX}/shell/unregister`,
      capabilities: `GET ${API_PREFIX}/capabilities`,
      capabilitiesDirectory: `GET ${API_PREFIX}/capabilities/directory`,
      busBorrow: `POST ${API_PREFIX}/bus/borrow`,
      e2ee: "POST /api/exoskeleton/v1/e2ee",
      remoteStatus: "GET /api/exoskeleton/remote/status",
      remoteTunnel: "POST /api/exoskeleton/remote/tunnel",
      mobilePairUri: `GET ${API_PREFIX}/mobile/pair-uri`,
      mobileStatus: "GET /api/exoskeleton/mobile/status",
      mobileHosts: "GET /api/exoskeleton/mobile/hosts",
      mobileSessions: "GET /api/exoskeleton/mobile/sessions",
      mobileChat: "POST /api/exoskeleton/mobile/chat",
      mobileApprove: "POST /api/exoskeleton/mobile/approve",
      organCall: "POST /api/exoskeleton/organ/call",
      mcpHttp: "POST /api/exoskeleton/mcp",
      memoryHygiene: "POST /api/exoskeleton/memory/hygiene",
      memoryHandoff: "POST /api/exoskeleton/memory/handoff",
      memoryBlobRead: "GET /api/exoskeleton/memory/blobs/:id",
      memoryCompile: "POST /api/exoskeleton/memory/compile",
      memoryCompiledView: "GET /api/exoskeleton/memory/compiled-view",
      memoryBlindReview: "GET|POST /api/exoskeleton/memory/blind-review",
      memoryProbe: "POST /api/exoskeleton/memory/probe",
      memorySmartSearch: "POST /api/exoskeleton/memory/smart-search",
      safetyStatus: "GET /api/exoskeleton/safety/status",
      safetyStop: "POST /api/exoskeleton/safety/stop",
      safetyResume: "POST /api/exoskeleton/safety/resume",
      safetyBudget: "POST /api/exoskeleton/safety/budget",
      adapterSpec: `GET ${API_PREFIX}/adapter-spec`,
    },
    referenceShells: {
      dsh: {
        hostId: "dsh",
        path: "shells/dsh/",
        description: "DSH 原生薄壳教具（Cordis 右侧栏、输入框 0px 提示条、子会话与工具收口、桌面 CUA 护栏）。",
      },
      antigravity: {
        hostId: "antigravity",
        path: "shells/antigravity/",
        description: "Antigravity 原生薄壳教具（Plugin + MCP App aux_pane/global + 零绕道手机/预览/资料库工具）。",
      },
      adapterKit: {
        path: "shells/ADAPTER_KIT.md",
        description: "面向第三方 Harness Agent 的 4 焊点自适配指南。",
      },
      ecosystemReuseKit: {
        path: "shells/ECOSYSTEM_REUSE_KIT.md",
        description: "借现有生态插件、跨宿主借力与 30 行工具薄桥活教具。",
      },
      borrowBridgeTemplate: {
        path: "shells/examples/borrow-bridge-template.mjs",
        description: "将任意本机现成 CLI/工具挂上外骨骼总线的零依赖示范薄桥。",
      },
      workflowKit: {
        path: "shells/WORKFLOW_KIT.md",
        description: "通用循环工作流活教具与公开示范模板（自动快照回滚、跨端人类验收门禁与正面结论归档）。",
      },
    },
  };
}

function createStandaloneHostBridge() {
  return {
    resolveLlmService: () => null,
    resolveModelController: () => null,
    resolveSessionController: () => null,
    getLastLlmSyncErrors: () => [],
    findLiveAgent: () => null,
    applyConfinementOnce: () => ({ applied: false, alreadyConfined: false, denied: [], skipped: [] }),
  };
}

function resolveVendorFile(fileName) {
  const clean = String(fileName || "").trim();
  if (!clean || clean === "." || clean === ".." || /[\\/\0]/.test(clean)) return null;
  const candidates = [
    join(PKG_ROOT, "docs", "demo", "vendor", clean),
    join(DAEMON_DIR, "vendor", clean),
  ];
  for (const full of candidates) {
    if (existsSync(full)) return full;
  }
  return null;
}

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
  const requestedPort =
    typeof options.port === "number" && Number.isInteger(options.port) && options.port >= 0
      ? options.port
      : 0;

  const { isIsolated, exoHome, runtimeFilePath, workbenchHome } = resolveDaemonIsolation(options, process.env);
  const version = readPackageVersion();
  const startedAtMs = Date.now();
  const startedAt = new Date(startedAtMs).toISOString();
  let gateInfo = { ok: false, starting: true, pid: process.pid, version, startedAt, runtimeFilePath };
  const instanceGate = await acquireSingleInstanceGate({
    exoHome,
    getInfo: () => gateInfo,
  });
  let gateReleased = false;
  const releaseGateSafe = async () => {
    if (gateReleased) return;
    gateReleased = true;
    await instanceGate.release().catch(() => {});
  };
  try {
  const configPath = join(workbenchHome, "config.json");
  const remoteTokenReader = createRemoteTokenReader(workbenchHome);

  const checkCortexAccess = (req) => {
    for (const proxy of ["x-forwarded-for", "x-real-ip", "forwarded"]) {
      if (headerValue(req, proxy)) {
        return { ok: false, status: 403, error: `禁止通过代理头 (${proxy}) 访问本地记忆接口` };
      }
    }
    const auth = headerValue(req, "authorization");
    if (/^Bearer\s+/i.test(auth)) {
      const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
      if (rawAddr && !isPrivateLanOrLoopbackAddress(rawAddr)) {
        return { ok: false, status: 403, error: "仅允许本机或局域网私有网段访问本地记忆接口" };
      }
      const token = auth.replace(/^Bearer\s+/i, "").trim();
      if (remoteTokenReader.verifyToken(token)) {
        return { ok: true, status: 200, error: "" };
      }
      return { ok: false, status: 401, error: "访问密钥无效，请重新配对后再同步记忆" };
    }
    return checkLocalDaemonAccess(req);
  };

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
  const initialWorkspaceDir = resolve(
    (typeof options.workspaceDir === "string" && options.workspaceDir.trim()) ||
      process.env.EXOSKELETON_WORKSPACE?.trim() ||
      process.env.DSH_WORKBENCH_WORKSPACE?.trim() ||
      userCfg.workspaceDir ||
      process.cwd(),
  );

  const webServer = createHttpWebServerAdapter();
  const daemonEventListeners = new Set();
  const shellsMap = new Map();
  let lastSessionId = null;
  let actualPort = requestedPort;
  let actualHost = host;
  let origin = "";
  let apiBase = "";
  let uiUrl = "";
  let pool = null;
  let remoteTunnel = null;
  let mobileHost = null;
  let safety = null;
  let hotOrgans = new Map();
  let closed = false;

  const reloadHub = { controller: null };
  const resolveApiBase = () => apiBase || null;

  function emitDaemonEvent(eventName, payload) {
    for (const listener of daemonEventListeners) {
      try {
        listener(eventName, payload, "");
      } catch { /* isolate listener failure */ }
    }
    try {
      pool?.emitAll?.(eventName, payload);
    } catch { /* ignore */ }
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
          // On Windows/POSIX, EPERM means the process is alive without signal permission; only ESRCH means dead.
          return code !== "ESRCH";
        }
      };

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

  function syncRuntimeFiles(precomputedSnap = null) {
    if (!origin || !apiBase || closed) return;
    const snap = precomputedSnap || snapshotShells({ skipSync: true });
    const workspaces = pool?.listWorkspaces?.() ?? [initialWorkspaceDir];
    const activeWorkspaceDir = pool?.getActiveWorkspaceDir?.() ?? initialWorkspaceDir;
    const runtimePayload = {
      version: 1,
      pid: process.pid,
      host: actualHost,
      port: actualPort,
      origin,
      apiBase,
      uiUrl,
      startedAt,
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
        return pool.reloadAll((targetWs) => buildBootOpts(targetWs, diskCfg, targetWs === pool.primary.workspaceDir));
      },
      hostFacts: readHostFacts,
      getShellDirty: () => false,
      getBusySnapshot: () => ({ sessionsBusy: 0, hostBusy: 0, jobsBusy: 0 }),
      getTicketBusy: () => ({ inProgress: 0, inReview: 0 }),
      reloadHub,
      emitWorkbenchEvent: (event, payload) => {
        try {
          pool?.emitAll?.(event, payload);
        } catch { /* ignore */ }
      },
      exocortexDispatch: (req, res) => webServer.dispatch(req, res),
      getRemotePairMeta: () => remoteTunnel?.getPairMeta?.() || null,
      getWorkspaceDir: () => (isPrimary ? (pool?.getActiveWorkspaceDir?.() || wsDir) : wsDir),
    },
  });

  const baseHandlers = createWebServerHandlers({
    pool: {
      get primary() { return pool.primary; },
      resolveEntry: (h) => pool.resolveEntry(h),
      resolveEntryForUrl: (u) => pool.resolveEntryForUrl(u),
      getActiveWorkspaceDir: () => pool.getActiveWorkspaceDir(),
      setActiveWorkspaceDir: (d) => pool.setActiveWorkspaceDir(d),
      ensureWorkspace: (d) => pool.ensureWorkspace(d),
      bindSessionWorkspace: (s, d) => pool.bindSessionWorkspace(s, d),
      listWorkspaces: () => pool.listWorkspaces(),
      reloadAll: (fn) => pool.reloadAll(fn),
      setActiveClients: (c) => pool.setActiveClients(c),
      subscribeAllEvents: (l) => pool.subscribeAllEvents(l),
      emitAll: (event, payload) => pool.emitAll(event, payload),
    },
    config: {},
    configPath,
    pkgRoot: PKG_ROOT,
    loaderDir: LOADER_DIR,
    bootShellHash: BOOT_SHELL_HASH,
    buildBootOpts,
    resolveApiBase,
    syncRuntimeEndpoint: syncRuntimeFiles,
    resolveSessionRuntime: () => null,
    hostBridge: createStandaloneHostBridge(),
    llmAdapterHandles: new Map(),
    getLastHostSessionId: () => lastSessionId,
    setLastHostSessionId: (sid) => { lastSessionId = sid; },
    hostCtx: null,
  });

  const webServerHandlers = {
    ...baseHandlers,
    listParts: async (req, url) => {
      const baseList = await baseHandlers.listParts(req, url);
      const list = Array.isArray(baseList) ? baseList.slice() : [];
      const existingIds = new Set(list.map((p) => p?.id).filter(Boolean));
      for (const organ of hotOrgans.values()) {
        if (organ?.meta?.id && !existingIds.has(organ.meta.id)) {
          list.push({ ...organ.meta });
        }
      }
      return list;
    },
    onEvent: (listener) => {
      const offPool = baseHandlers.onEvent(listener);
      daemonEventListeners.add(listener);
      return () => {
        daemonEventListeners.delete(listener);
        if (typeof offPool === "function") offPool();
      };
    },
  };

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

  // Register daemon-native endpoints before mounting the kernel bridge.
  // Exact routes always take precedence over prefix `/api/workbench-v2/`.
  const daemonDisposers = [];

  daemonDisposers.push(
    webServer.register({
      kind: "exact",
      path: "/health",
      auth: "anonymous",
      handler: (req, res) => {
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader("allow", "GET");
          sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
          return;
        }
        sendJson(res, 200, {
          ok: true,
          pid: process.pid,
          version,
          uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
          host: actualHost,
          port: actualPort,
          origin,
          apiBase,
          uiUrl,
          standalone: true,
        });
      },
    }),
  );

  const renderUiHandler = (req, res) => {
    if ((req.method || "GET").toUpperCase() !== "GET") {
      res.setHeader("allow", "GET");
      sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
      return;
    }
    const html = renderStandaloneHtml({
      version,
      apiPrefix: API_PREFIX,
      workspaceDir: pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      port: actualPort,
    });
    sendHtml(res, 200, html);
  };
  daemonDisposers.push(webServer.register({ kind: "exact", path: "/", auth: "anonymous", handler: renderUiHandler }));
  daemonDisposers.push(webServer.register({ kind: "exact", path: "/index.html", auth: "anonymous", handler: renderUiHandler }));
  daemonDisposers.push(webServer.register({
    kind: "exact",
    path: "/peek",
    auth: "anonymous",
    handler: (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "GET") {
        res.setHeader("allow", "GET");
        sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
        return;
      }
      sendHtml(res, 200, renderPeekHtml({ version, apiPrefix: API_PREFIX }));
    },
  }));
  daemonDisposers.push(webServer.register({
    kind: "exact",
    path: "/corner-decision",
    auth: "anonymous",
    handler: (req, res) => {
      const gate = checkLocalDaemonAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== "GET") {
        res.setHeader("allow", "GET");
        sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` });
        return;
      }
      sendHtml(res, 200, renderCornerDecisionHtml({ version, apiPrefix: API_PREFIX }));
    },
  }));

  daemonDisposers.push(
    webServer.register({
      kind: "prefix",
      path: "/vendor/",
      auth: "anonymous",
      handler: (req, res) => {
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "HEAD") {
          res.setHeader("allow", "GET, HEAD");
          sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
          return;
        }
        const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
        const fileName = decodeURIComponent(pathname.slice("/vendor/".length));
        const fullPath = resolveVendorFile(fileName);
        if (!fullPath) {
          sendJson(res, 404, { ok: false, error: `Vendor asset not found: ${fileName}` });
          return;
        }
        const buf = readFileSync(fullPath);
        const mime = VENDOR_MIME[extname(fullPath).toLowerCase()] || "application/octet-stream";
        res.statusCode = 200;
        res.setHeader("content-type", mime);
        res.setHeader("cache-control", "public, max-age=86400");
        res.setHeader("content-length", String(buf.byteLength));
        res.end(method === "HEAD" ? undefined : buf);
      },
    }),
  );

  daemonDisposers.push(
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
        try {
          body = await readJsonBody(req);
        } catch (err) {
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
        sendJson(res, 200, {
          ok: true,
          shell,
          connectedShells: snap.connectedShells,
          effectiveCapabilities: snap.effectiveCapabilities,
        });
      },
    }),
  );

  daemonDisposers.push(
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
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const hostId = typeof body.hostId === "string" ? body.hostId.trim() : "";
        if (!hostId) {
          sendJson(res, 400, { ok: false, error: "hostId is required" });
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

  daemonDisposers.push(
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

  daemonDisposers.push(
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
        sendJson(res, 200, buildAdapterSpec({ version, origin, apiBase, uiUrl }));
      },
    }),
  );

  const borrow = mountBorrowRoutes(webServer, {
    checkAccess: checkLocalDaemonAccess,
    getConnectedShells: () => snapshotShells().connectedShells,
    resolveLoopbackCommandUrl,
    postLocalCommand,
    getRemoteToken: () => remoteTokenReader.getToken(),
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => (safety ? safety.checkExecutionAllowed(o) : { allowed: true, reason: "", message: "" }),
    readJsonBody,
    sendJson,
  });
  daemonDisposers.push(() => borrow.dispose());

  const surface = mountSurfaceRoutes(webServer, {
    exoHome,
    emitEvent: emitDaemonEvent,
    getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
    getWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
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

  const aiDiscovery = mountAiDiscoveryRoutes(webServer, {
    exoHome,
    pkgRoot: PKG_ROOT,
    runtimeFilePath,
    getOrigin: () => webServer.getOrigin(),
    ...(options.aiDiscoveryOpts && typeof options.aiDiscoveryOpts === "object" ? options.aiDiscoveryOpts : {}),
    ...(typeof options.fetchFn === "function" ? { fetchFn: options.fetchFn } : {}),
    checkAccess: checkLocalDaemonAccess,
    getConnectedShells: () => snapshotShells().connectedShells,
    cortex,
    surface,
    readJsonBody,
    sendJson,
  });
  daemonDisposers.push(() => aiDiscovery.dispose());
  daemonDisposers.push(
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
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
          return;
        }
        const text = typeof body.text === "string" ? body.text.trim() : "";
        if (!text) {
          sendJson(res, 400, { ok: false, error: "请输入需要发送的内容" });
          return;
        }
        const memoryRefs = mobileHost?.matchMemoryRefs?.(text) || [];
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
  const vitalsDispose = mountVitalsRoutes(webServer, {
      startedAtMs,
      getPort: () => actualPort,
      getConnectedShells: () => snapshotShells().connectedShells,
      getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
      workspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
      checkAccess: checkLocalDaemonAccess,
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

  const warRoomOrgan = createWarRoomOrgan({
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
  });
  const adaptiveSwarmOrgan = createAdaptiveSwarmOrgan({
    exoHome,
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
    getConcurrencyCap: () => safety.computeConcurrencyCap(),
  });
  const workflowLoopOrgan = createWorkflowLoopOrgan({
    exoHome,
    getWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
    emitEvent: emitDaemonEvent,
    checkExecutionAllowed: (o) => safety.checkExecutionAllowed(o),
    dispatchBorrow: async (borrowBody) => (await dispatchInternalPostJson(`${API_PREFIX}/bus/borrow`, borrowBody)).data,
    openHumanGate: async ({ topic, question, options, actor }) =>
      pool?.primary?.loader?.getKernel?.()?.handleTool?.("wb_ticket", { action: "defer", topic, question, options }, { actor: actor || "workflow-loop", role: "coordinator" }),
    resolveHumanGate: async ({ questionId, answer, actor }) =>
      pool?.primary?.loader?.getKernel?.()?.handleTool?.("wb_ticket", { action: "resolve_question", questionId, answer }, { actor: actor || "human", role: "coordinator" }),
    writeMemory: (memOpts) => cortex.propose(memOpts),
  });
  hotOrgans = new Map([
    [warRoomOrgan.meta.id, warRoomOrgan],
    [adaptiveSwarmOrgan.meta.id, adaptiveSwarmOrgan],
    [workflowLoopOrgan.meta.id, workflowLoopOrgan],
  ]);
  safety.registerAbortHook("war-room", ({ reason }) => warRoomOrgan.stopAll(reason));
  safety.registerAbortHook("adaptive-swarm", ({ reason }) => adaptiveSwarmOrgan.stopAll(reason));
  safety.registerAbortHook("workflow-loop", ({ reason }) => workflowLoopOrgan.stopAll(reason));
  daemonDisposers.push(() => { try { adaptiveSwarmOrgan.cleanupAll(); } catch { /* ignore */ } });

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
          choice: String(payload.answer || "resolved"),
          resolvedAt: String(payload.at || new Date().toISOString()),
          resolvedBy: String(payload.actor || "desktop"),
        });
      }
    } else if (eventName === "ticket.started" || eventName === "ticket.submitted") {
      surface.recordAutoPulse({
        autoModule: "fleet",
        actionSummary: typeof payload?.title === "string" && payload.title.trim() ? payload.title.trim() : "协作工单状态更新",
        reason: "多代理协作活跃",
      });
    }
  });
  daemonDisposers.push(() => { if (typeof offSurfaceSense === "function") offSurfaceSense(); });

  // Boot primary workspace kernel and attach the WebServer bridge.
  pool.primary.loader.attachWebServer(webServer);
  pool.primary.startPromise = pool.primary.loader.start();
  const bootResult = await pool.primary.startPromise;
  if (!bootResult?.ok && !pool.primary.loader.getKernel()) {
    await pool.stopAll().catch(() => {});
    throw new Error(bootResult?.error || "Failed to boot Exoskeleton workbench kernel");
  }

  // Mount E2EE tunnel & host-neutral mobile routes AFTER kernel boot so exact routes
  // cleanly supersede kernel defaults (e.g. enriched /api/workbench-v2/mobile/bootstrap-bundle).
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

  mobileHost = mountMobileHostRoutes(webServer, {
    checkAccess: checkCortexAccess,
    getConnectedShells: () => snapshotShells().connectedShells,
    getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
    getTaskGlass: () => surface.getState().taskGlass,
    getRemoteStatus: () => remoteTunnel.getRemoteStatus(),
    getWorkspaceDir: () => pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir,
    invokeKernelTool: (name, args, ctx) => pool?.primary?.loader?.getKernel?.()?.handleTool?.(name, args, ctx),
    searchMemory: (query) => cortex.search({ query, includeArchive: false, includeTape: false, topK: 4 }),
    emitEvent: emitDaemonEvent,
    touchActivity: () => remoteTunnel.touchActivity(),
    startedAtMs,
    version,
    readJsonBody,
    sendJson,
  });
  daemonDisposers.push(() => mobileHost.dispose());

  async function dispatchInternalPostJson(path, body) {
    let status = 200;
    const chunks = [];
    const synReq = { method: "POST", url: path, headers: { host: "127.0.0.1", "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" }, body };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(c) { if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8")); },
      end(c) { if (c !== undefined) this.write(c); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  const READ_ONLY_ORGAN_ACTIONS = new Set(["status", "list", "list_definitions", "list_runs", "snapshot", "plan_tier", "best_of_n", "stop_all"]);

  async function invokeOrganCall(input = {}) {
    const organId = typeof input.organId === "string" ? input.organId.trim() : "";
    const action = typeof input.action === "string" ? input.action.trim() : "";
    const args = input.args && typeof input.args === "object" && !Array.isArray(input.args) ? { ...input.args } : {};
    if (!organId) return { ok: false, reason: "invalid_organ_id", error: "请提供非空的 organId（零件 ID、工具名或总线能力 ID）" };

    const effectiveAction = action || (hotOrgans.has(organId) ? "status" : "");
    const isReadOnly = input.idempotent === true || READ_ONLY_ORGAN_ACTIONS.has(effectiveAction.toLowerCase());
    if (safety) {
      const gate = safety.checkExecutionAllowed({ readOnly: isReadOnly });
      if (!gate.allowed) {
        return { ok: false, blocked: true, reason: gate.reason, organId, action: effectiveAction || undefined, error: gate.message };
      }
    }

    // 0. Hot-pluggable first-class organs (`war-room`, `adaptive-swarm`)
    const hotOrgan = hotOrgans.get(organId);
    if (hotOrgan) {
      const data = await Promise.resolve(hotOrgan.invoke(effectiveAction, args));
      return {
        ok: data?.ok !== false,
        via: "hot_organ",
        organId,
        action: effectiveAction,
        data,
        ...(data?.blocked ? { blocked: true } : {}),
        ...(data?.reason ? { reason: data.reason } : {}),
        ...(data?.ok === false && data?.error ? { error: data.error } : {}),
      };
    }

    // 1. Try mounted kernel tool directly or via mounted part -> provided tool
    const wsEntry = typeof input.workspaceDir === "string" && input.workspaceDir.trim()
      ? (pool?.resolveEntry?.(input.workspaceDir.trim()) || pool?.primary)
      : pool?.primary;
    const kernel = wsEntry?.loader?.getKernel?.();
    if (kernel && typeof kernel.handleTool === "function") {
      const stateSnap = typeof kernel.getState === "function" ? kernel.getState() : null;
      const mountedTools = Array.isArray(stateSnap?.tools) ? stateSnap.tools : [];
      const mountedParts = Array.isArray(stateSnap?.parts) ? stateSnap.parts : [];
      let targetToolName = mountedTools.some((t) => t?.name === organId) ? organId : "";
      if (!targetToolName) {
        const matchedPart = mountedParts.find((p) => p?.id === organId && p.enabled !== false && p.status !== "disabled");
        if (matchedPart) {
          const provTools = (Array.isArray(matchedPart.provides) ? matchedPart.provides : [])
            .filter((x) => typeof x === "string" && x.startsWith("tool:"))
            .map((x) => x.slice(5));
          if (action && provTools.includes(action)) targetToolName = action;
          else if (provTools.length > 0) targetToolName = provTools[0];
        }
      }
      if (targetToolName) {
        const toolArgs = { ...args };
        if (action && action !== targetToolName && toolArgs.action === undefined && toolArgs.op === undefined) {
          toolArgs.action = action;
          toolArgs.op = action;
        }
        const data = await kernel.handleTool(targetToolName, toolArgs, { actor: "exo_organ", role: "coordinator" });
        return { ok: data?.ok !== false, via: "kernel_organ", organId, toolName: targetToolName, action: action || undefined, data };
      }
    }

    // 2. Fall back to cross-host / external organ borrow bus (matches capability ID or targetHostId)
    const connected = snapshotShells().connectedShells;
    const matchedHost = connected.find((s) => s.hostId === organId);
    const hasCap = connected.some((s) => Array.isArray(s.provides) && s.provides.some((p) => p?.id === organId));
    if (matchedHost || hasCap) {
      const borrowBody = {
        ...(hasCap ? { capability: organId } : { targetHostId: organId }),
        ...(action ? { action } : {}),
        args,
        ...(typeof input.task === "string" && input.task.trim() ? { task: input.task.trim() } : (action ? { task: action } : {})),
        ...(input.idempotent === true ? { idempotent: true } : {}),
        ...(typeof input.timeoutMs === "number" ? { timeoutMs: input.timeoutMs } : {}),
        fromHost: "exo_organ",
      };
      const borrowed = await dispatchInternalPostJson(`${API_PREFIX}/bus/borrow`, borrowBody);
      const d = borrowed.data || {};
      return { ...d, via: "borrow_bus", organId, action: action || undefined };
    }

    return { ok: false, reason: "organ_not_found", organId, error: `未找到已挂载的扩展器官或总线能力：${organId}` };
  }

  daemonDisposers.push(
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/organ/call",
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
        try {
          const result = await invokeOrganCall(body);
          sendJson(res, result.reason === "invalid_organ_id" ? 400 : 200, result);
        } catch (err) {
          sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
        }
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

  const mcpHttp = mountMcpHttpRoutes(webServer, {
    checkAccess: checkLocalDaemonAccess,
    cortex,
    invokeKernelTool: (name, args, ctx) => pool?.primary?.loader?.getKernel?.()?.handleTool?.(name, args, ctx),
    callOrgan: invokeOrganCall,
    getCapabilities: getCapabilitiesPayload,
    getAdapterSpec: () => buildAdapterSpec({ version, origin, apiBase, uiUrl }),
    getStateSnapshot: () => pool?.primary?.loader?.getKernel?.()?.getState?.() ?? null,
    version,
    readJsonBody,
    sendJson,
  });
  daemonDisposers.push(() => mcpHttp.dispose());

  const server = http.createServer((req, res) => {
    if (remoteTunnel.enforceRemoteE2eeGuard(req, res)) return;
    void webServer.dispatch(req, res);
  });

  await new Promise((resolveListen, rejectListen) => {
    const onError = (err) => {
      server.off("listening", onListening);
      rejectListen(err);
    };
    const onListening = () => {
      server.off("error", onError);
      resolveListen();
    };
    server.once("error", onError);
    server.once("listening", onListening);
    server.listen(requestedPort, host);
  });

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
    host: actualHost,
    port: actualPort,
    origin,
    apiBase,
    uiUrl,
    startedAt,
    runtimeFilePath,
  };

  syncRuntimeFiles();

  let cleanupRuntimeFile = () => {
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
  const onSignal = () => {
    void close().finally(() => {
      process.exit(0);
    });
  };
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
        try { dispose(); } catch { /* ignore */ }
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
    host: actualHost,
    port: actualPort,
    origin,
    apiBase,
    uiUrl,
    startedAt,
    runtimeFilePath,
    legacyEndpointPath,
    isIsolated,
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
    mobileHost,
    getCapabilities: getCapabilitiesPayload,
    close,
  };
  } catch (bootErr) {
    await releaseGateSafe();
    throw bootErr;
  }
}

function parseCliArgs(argv) {
  const opts = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    if (token === "--no-legacy-endpoint") {
      opts.legacyEndpointPath = null;
      continue;
    }
    if (token === "--isolated") {
      opts.isolated = true;
      continue;
    }
    const eq = token.indexOf("=");
    const key = eq >= 0 ? token.slice(2, eq) : token.slice(2);
    const val = eq >= 0 ? token.slice(eq + 1) : argv[++i];
    if (val === undefined) continue;
    switch (key) {
      case "host":
        opts.host = val;
        break;
      case "port": {
        const parsed = Number(val);
        if (Number.isInteger(parsed) && parsed >= 0) opts.port = parsed;
        break;
      }
      case "home":
      case "home-dir":
        opts.homeDir = val;
        break;
      case "workspace-dir":
        opts.workspaceDir = val;
        break;
      case "runtime-file":
        opts.runtimeFilePath = val;
        break;
      case "legacy-endpoint":
        opts.legacyEndpointPath = val;
        break;
      case "dist-dir":
        opts.distDir = val;
        break;
      default:
        break;
    }
  }
  return opts;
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
    port: cliOpts.port ?? (Number.isInteger(envPort) && envPort >= 0 ? envPort : 0),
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
