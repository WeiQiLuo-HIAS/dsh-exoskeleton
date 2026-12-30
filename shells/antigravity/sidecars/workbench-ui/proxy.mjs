#!/usr/bin/env node
/**
 * Antigravity Native Sidecar Same-Origin Reverse Proxy (`shells/antigravity/sidecars/workbench-ui/proxy.mjs`).
 *
 * Pure Node ESM, zero external dependencies.
 *
 * Responsibilities:
 *  1. Bind strictly on loopback `127.0.0.1:${ANTIGRAVITY_SIDECAR_WEB_PORT || 0}`.
 *  2. Enforce loopback Host whitelist, reject external Origin / cross-site requests, and validate
 *     `ANTIGRAVITY_SIDECAR_UI_TOKEN` via `X-Sidecar-Token` header or `?token=` query param
 *     (only bypassed in standalone unit-test mode when no env token is configured).
 *  3. Load Antigravity `sidecar_sdk` (package import with fallback to
 *     `~/.gemini/antigravity/lib/node_modules/sidecar_sdk/index.mjs`; gracefully degrades when absent)
 *     to serve `/preload.js` and `/_sidecar/*` Agent API bridge routes.
 *  4. Serve `/_exo_sidecar_adapter.js` to sync light/dark theme from host CSS `--background`,
 *     sync workspace via `window.sidecar.onWorkspaceChange`, attach `X-Sidecar-Token` to same-origin
 *     `fetch` and `?token=` to same-origin `EventSource`, pause SSE while hidden & reconnect on
 *     foreground to avoid exhausting the 6-connection slot pool, and bridge `sendMessage`/`openExternal`.
 *  5. Dynamically read `~/.exoskeleton/runtime.json` for the live Exoskeleton daemon `origin`
 *     (silently starting daemon when offline or serving a lightweight retry page), live-fetch
 *     `/api/exoskeleton/ui/shell-html?host=antigravity` on `/` & `/index.html` replacing
 *     `<!--EXOSKELETON_BRIDGE_SLOT-->` with `<script src="/preload.js"></script><script src="/_exo_sidecar_adapter.js"></script>`,
 *     and stream-proxy `/api/*`, `/health`, `/rooms`, `/team`, etc. with sanitized headers and
 *     immediate upstream teardown on SSE client disconnect.
 */
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SIDECAR_DIR = dirname(fileURLToPath(import.meta.url));
const PLUGIN_ROOT = resolve(SIDECAR_DIR, "..", "..");

const LIVE_SHELL_ROUTE_PATH = "/api/exoskeleton/ui/shell-html";
const LIVE_SHELL_BRIDGE_ANCHOR = "<!--EXOSKELETON_BRIDGE_SLOT-->";
const SIDECAR_BRIDGE_INJECT_HTML =
  '<script src="/preload.js"></script><script src="/_exo_sidecar_adapter.js"></script>';

const MAX_SHELL_HTML_BYTES = 10 * 1024 * 1024;
const MAX_SUBPAGE_HTML_BYTES = 5 * 1024 * 1024;
const MAX_SIDECAR_BODY_BYTES = 1 * 1024 * 1024;
const SHELL_FETCH_TIMEOUT_MS = 5000;
const HEALTH_TIMEOUT_MS = 1200;
const DEFAULT_START_TIMEOUT_MS = 4000;
const SPAWN_COOLDOWN_MS = 15000;

const LOOPBACK_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;
const LOOPBACK_ORIGIN_RE = /^https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::(\d{1,5}))?$/i;
const SAFE_APP_ORIGIN_RE = /^(?:plugin|vscode-webview|antigravity|antigravity-webview|agy-webview|electron|app|chrome-extension|file):/i;

export function isPluginOrSidecarDir(dir) {
  if (typeof dir !== "string" || !dir.trim()) return false;
  const norm = resolve(dir.trim()).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const pluginNorm = PLUGIN_ROOT.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const sidecarNorm = SIDECAR_DIR.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  if (norm === pluginNorm || norm.startsWith(`${pluginNorm}/`)) return true;
  if (norm === sidecarNorm || norm.startsWith(`${sidecarNorm}/`)) return true;
  return (
    /(^|\/)plugins\/exoskeleton-shell(\/|$)/.test(norm) ||
    /(^|\/)sidecars\/workbench-ui(\/|$)/.test(norm) ||
    /(^|\/)shells\/antigravity(\/|$)/.test(norm)
  );
}

export function resolveSafeDaemonCwd() {
  const home = homedir();
  return home && !isPluginOrSidecarDir(home) ? resolve(home) : resolve(home || ".");
}

export function buildSafeDaemonEnv(baseEnv = process.env) {
  const nextEnv = { ...baseEnv, ELECTRON_RUN_AS_NODE: "1" };
  for (const key of ["EXOSKELETON_WORKSPACE", "PWD", "INIT_CWD"]) {
    if (typeof nextEnv[key] === "string" && isPluginOrSidecarDir(nextEnv[key])) {
      delete nextEnv[key];
    }
  }
  return nextEnv;
}

const TOKEN_EXEMPT_GET_PATHS = new Set([
  "/",
  "/index.html",
  "/preload.js",
  "/_exo_sidecar_adapter.js",
  "/favicon.ico",
  "/rooms",
  "/team",
  "/swarm",
  "/swarm/",
  "/peek",
]);

const SUBPAGE_INJECT_PATHS = new Set(["/rooms", "/team", "/swarm", "/swarm/", "/peek"]);

const STRIP_REQUEST_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "x-forwarded-for",
  "x-forwarded-host",
  "x-forwarded-proto",
  "x-forwarded-port",
  "x-real-ip",
  "forwarded",
  "cf-connecting-ip",
  "x-exo-via",
  "x-sidecar-token",
  "host",
  "origin",
  "referer",
  "sec-fetch-site",
  "accept-encoding",
]);

const STRIP_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const BASE_SECURITY_HEADERS = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
});

const FALLBACK_PRELOAD_JS =
  "/* Antigravity sidecar_sdk preload unavailable in standalone mode */\n";

function getHeader(req, name) {
  const val = req?.headers?.[name.toLowerCase()];
  return Array.isArray(val) ? val[0] : val;
}

function safeTokenEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

export function isAllowedHost(req) {
  const host = getHeader(req, "host");
  if (typeof host !== "string" || !host.trim()) return false;
  const m = LOOPBACK_HOST_RE.exec(host.trim());
  if (!m) return false;
  if (m[2] !== undefined) {
    const port = Number(m[2]);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return false;
  }
  return true;
}

export function isAllowedOrigin(req) {
  const origin = getHeader(req, "origin");
  if (origin === undefined || origin === "") return true;
  if (typeof origin !== "string") return false;
  const trimmed = origin.trim();
  if (!trimmed || trimmed === "null") return false;
  const m = LOOPBACK_ORIGIN_RE.exec(trimmed);
  if (m) {
    if (m[1] !== undefined) {
      const port = Number(m[1]);
      return Number.isInteger(port) && port >= 1 && port <= 65535;
    }
    return true;
  }
  return SAFE_APP_ORIGIN_RE.test(trimmed);
}

function isHostFrameNavigationRequest(req, pathname) {
  const method = String(req?.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  if (!TOKEN_EXEMPT_GET_PATHS.has(pathname)) return false;
  const dest = String(getHeader(req, "sec-fetch-dest") || "").trim().toLowerCase();
  const mode = String(getHeader(req, "sec-fetch-mode") || "").trim().toLowerCase();
  if (mode === "navigate") return true;
  return dest === "iframe" || dest === "document" || dest === "script" || dest === "image";
}

function verifyRequestSecurity(req, url, expectedToken) {
  if (!isAllowedHost(req)) {
    return { ok: false, status: 403, error: "Forbidden host" };
  }
  if (!isAllowedOrigin(req)) {
    return { ok: false, status: 403, error: "Forbidden origin" };
  }
  const fetchSite = String(getHeader(req, "sec-fetch-site") || "").trim().toLowerCase();
  if (fetchSite === "cross-site" && !isHostFrameNavigationRequest(req, url.pathname)) {
    return { ok: false, status: 403, error: "Forbidden cross-site request" };
  }

  if (expectedToken) {
    const headerToken = getHeader(req, "x-sidecar-token");
    const queryToken = url.searchParams.get("token");
    const provided =
      typeof headerToken === "string" && headerToken !== ""
        ? headerToken
        : (typeof queryToken === "string" ? queryToken : "");
    const method = String(req.method || "GET").toUpperCase();
    const isExemptShellGet =
      (method === "GET" || method === "HEAD") && TOKEN_EXEMPT_GET_PATHS.has(url.pathname);

    if (isExemptShellGet) {
      if (provided && !safeTokenEqual(provided, expectedToken)) {
        return { ok: false, status: 403, error: "Invalid X-Sidecar-Token" };
      }
    } else if (!provided || !safeTokenEqual(provided, expectedToken)) {
      return { ok: false, status: 403, error: "Invalid or missing X-Sidecar-Token" };
    }
  }

  return { ok: true };
}

function isLoopbackHostname(hostname) {
  const clean = String(hostname || "").trim().replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
}

function validateLoopbackOrigin(rawOrigin) {
  if (typeof rawOrigin !== "string" || !rawOrigin.trim()) return "";
  try {
    const parsed = new URL(rawOrigin.trim());
    if (parsed.protocol !== "http:" || !isLoopbackHostname(parsed.hostname)) return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

function resolveExoHome(overrideHome) {
  const explicit = (overrideHome || process.env.EXOSKELETON_HOME || "").trim();
  if (explicit) return resolve(explicit);
  return join(homedir(), ".exoskeleton");
}

function resolveRuntimeFilePath(options = {}) {
  const explicit = (options.runtimeFilePath || process.env.EXOSKELETON_RUNTIME_FILE || "").trim();
  if (explicit) return resolve(explicit);
  return join(resolveExoHome(options.homeDir), "runtime.json");
}

function readRuntimeFile(runtimeFilePath) {
  if (!runtimeFilePath || !existsSync(runtimeFilePath)) return null;
  try {
    const raw = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    let candidate = typeof raw.origin === "string" ? raw.origin.trim().replace(/\/+$/, "") : "";
    if (!candidate && typeof raw.apiBase === "string" && raw.apiBase.trim()) {
      try {
        candidate = new URL(raw.apiBase.trim()).origin;
      } catch {
        candidate = "";
      }
    }
    const origin = validateLoopbackOrigin(candidate);
    if (!origin) return null;
    return {
      ...raw,
      origin,
      runtimeFilePath,
    };
  } catch {
    return null;
  }
}

function findDaemonLocator(exoHome) {
  const explicitScript = String(process.env.EXOSKELETON_DAEMON_SCRIPT || "").trim();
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
  pushRoot(process.env.EXOSKELETON_REPO_ROOT);
  const pointerFile = join(exoHome, "repo-root.txt");
  if (existsSync(pointerFile)) {
    try {
      pushRoot(readFileSync(pointerFile, "utf8").trim());
    } catch {
      /* ignore */
    }
  }
  // Running inside `<repo>/shells/antigravity/sidecars/workbench-ui`
  pushRoot(resolve(PLUGIN_ROOT, "..", ".."));
  // Installed inside `~/.gemini/config/plugins/exoskeleton-shell/sidecars/workbench-ui`
  pushRoot(resolve(PLUGIN_ROOT, "..", "..", "..", "antigravity", "scratch", "dsh-workbench-v2"));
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

function probeDaemonHealth(origin, timeoutMs = HEALTH_TIMEOUT_MS) {
  const safeOrigin = validateLoopbackOrigin(origin);
  if (!safeOrigin) return Promise.resolve(false);
  const parsed = new URL(`${safeOrigin}/health`);
  return new Promise((resolveProbe) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolveProbe(ok);
    };
    const req = http.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || 80,
        path: "/health",
        method: "GET",
        headers: {
          host: parsed.host,
          accept: "application/json",
          "x-workbench-client": "1",
        },
      },
      (res) => {
        res.resume();
        res.on("end", () => finish(res.statusCode >= 200 && res.statusCode < 300));
        res.on("error", () => finish(false));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(false);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", () => finish(false));
    req.end();
  });
}

function resolveFallbackSdkDir(appDataDir) {
  return join(
    appDataDir || process.env.ANTIGRAVITY_APP_DATA_DIR || join(homedir(), ".gemini", "antigravity"),
    "lib",
    "node_modules",
    "sidecar_sdk",
  );
}

async function loadSdkModule(fallbackSdkDir, skipPackageImport = false) {
  if (!skipPackageImport) {
    try {
      return await import("sidecar_sdk");
    } catch {
      /* fallback below */
    }
  }
  const fallbackEntry = join(fallbackSdkDir, "index.mjs");
  if (existsSync(fallbackEntry)) {
    try {
      return await import(pathToFileURL(fallbackEntry).href);
    } catch {
      return null;
    }
  }
  return null;
}

function loadPreloadContent(fallbackSdkDir, skipPackageImport = false) {
  const candidates = [];
  if (!skipPackageImport) {
    try {
      const resolved = import.meta.resolve("sidecar_sdk/preload.js");
      candidates.push(fileURLToPath(resolved));
    } catch {
      /* ignore */
    }
  }
  candidates.push(join(fallbackSdkDir, "preload.js"));
  if (!skipPackageImport) {
    try {
      const resolvedIndex = import.meta.resolve("sidecar_sdk");
      candidates.push(join(dirname(fileURLToPath(resolvedIndex)), "preload.js"));
    } catch {
      /* ignore */
    }
  }
  for (const p of candidates) {
    try {
      if (p && existsSync(p)) {
        return readFileSync(p, "utf8");
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

export async function createSdkBridge(options = {}) {
  const fallbackSdkDir = resolveFallbackSdkDir(options.appDataDir);
  const skipPackageImport = Boolean(options.skipPackageImport);
  const sdkMod = await loadSdkModule(fallbackSdkDir, skipPackageImport);
  const preloadJs = loadPreloadContent(fallbackSdkDir, skipPackageImport);
  let sdkApp = null;

  if (sdkMod?.SidecarApp) {
    try {
      sdkApp = new sdkMod.SidecarApp();
    } catch {
      sdkApp = null;
    }
  }

  const metadataCache = new Map();

  async function handleSidecarRoute(pathname, body = {}) {
    if (!sdkApp) {
      return {
        status: 503,
        data: { ok: false, error: "sidecar_sdk agent bridge unavailable in standalone mode" },
      };
    }
    try {
      if (pathname === "/_sidecar/get-conversation-metadata") {
        const convId = typeof body?.conversationId === "string" ? body.conversationId : "";
        const cached = convId ? metadataCache.get(convId) : null;
        if (cached && Date.now() - cached.ts < 60_000) {
          return { status: 200, data: cached.value };
        }
        const value = sdkApp.getConversationMetadata(convId);
        if (convId && value && !value.error) {
          if (metadataCache.size > 50) metadataCache.clear();
          metadataCache.set(convId, { ts: Date.now(), value });
        }
        return { status: 200, data: value };
      }
      if (pathname === "/_sidecar/send-message") {
        const value = sdkApp.sendMessage(body?.conversationId, body?.message, {
          title: body?.title,
          projectId: body?.projectId,
        });
        return { status: 200, data: value };
      }
      if (pathname === "/_sidecar/new-conversation") {
        const value = sdkApp.startConversation(body?.message, {
          model: body?.model,
          projectId: body?.projectId,
        });
        return { status: 200, data: value };
      }
      return { status: 404, data: { ok: false, error: "Unknown sidecar route" } };
    } catch (err) {
      return {
        status: 500,
        data: { ok: false, error: err instanceof Error ? err.message : String(err || "AgentAPI error") },
      };
    }
  }

  return {
    getPreloadJs: () => preloadJs || FALLBACK_PRELOAD_JS,
    hasRealPreload: () => Boolean(preloadJs),
    isSdkReady: () => Boolean(sdkApp),
    config: sdkApp?.config || { projectId: null, conversationId: null },
    handleSidecarRoute,
  };
}

export function renderSidecarAdapterScript() {
  return `(function () {
  if (window.__EXO_SIDECAR_ADAPTER_INSTALLED__) return;
  window.__EXO_SIDECAR_ADAPTER_INSTALLED__ = true;

  function resolveSidecarToken() {
    try {
      var injected =
        typeof window.__ANTIGRAVITY_SIDECAR_CONFIG__ === "object" &&
        window.__ANTIGRAVITY_SIDECAR_CONFIG__ !== null
          ? window.__ANTIGRAVITY_SIDECAR_CONFIG__
          : null;
      if (injected && typeof injected.token === "string" && injected.token) {
        return injected.token;
      }
    } catch (e) {}
    try {
      var rawSearch =
        typeof window.__ANTIGRAVITY_SIDECAR_SEARCH__ === "string" &&
        window.__ANTIGRAVITY_SIDECAR_SEARCH__
          ? window.__ANTIGRAVITY_SIDECAR_SEARCH__
          : (window.location && window.location.search) || "";
      var q = rawSearch && rawSearch.charAt(0) !== "?" ? "?" + rawSearch : rawSearch;
      var fromUrl = new URLSearchParams(q).get("token");
      if (fromUrl) return fromUrl;
    } catch (e) {}
    try {
      if (window.parent && window.parent !== window && typeof window.parent.__EXO_SIDECAR_TOKEN__ === "string") {
        return window.parent.__EXO_SIDECAR_TOKEN__;
      }
    } catch (e) {}
    return "";
  }

  var sidecarToken = resolveSidecarToken();
  try {
    Object.defineProperty(window, "__EXO_SIDECAR_TOKEN__", {
      value: sidecarToken,
      writable: false,
      enumerable: false,
      configurable: true,
    });
  } catch (e) {
    window.__EXO_SIDECAR_TOKEN__ = sidecarToken;
  }

  window.__EXO_HOST_READY__ = Promise.resolve(true);

  /* 0. Safe persistent local draft storage bridge for Antigravity Aux Pane */
  if (!window.__EXO_DRAFT_STORAGE__) {
    window.__EXO_DRAFT_STORAGE__ = {
      getItem: function (key) {
        try { return window.localStorage ? window.localStorage.getItem(String(key)) : null; } catch (e) { return null; }
      },
      setItem: function (key, value) {
        try { if (window.localStorage) window.localStorage.setItem(String(key), String(value)); } catch (e) {}
      },
      removeItem: function (key) {
        try { if (window.localStorage) window.localStorage.removeItem(String(key)); } catch (e) {}
      },
    };
  }

  function parseSameOriginUrl(rawUrl) {
    try {
      var base = (window.location && window.location.href) || "http://127.0.0.1/";
      var parsed = new URL(String(rawUrl || ""), base);
      if (window.location && parsed.origin === window.location.origin) {
        return parsed;
      }
    } catch (e) {}
    return null;
  }

  /* 1. Same-origin fetch: automatically attach X-Sidecar-Token */
  if (typeof window.fetch === "function") {
    var nativeFetch = window.fetch.bind(window);
    window.fetch = function exoSidecarFetch(input, init) {
      var rawUrl = typeof input === "string" ? input : (input && typeof input.url === "string" ? input.url : "");
      var sameOrigin = parseSameOriginUrl(rawUrl);
      if (!sameOrigin) {
        return nativeFetch(input, init);
      }
      var nextInit = init ? Object.assign({}, init) : {};
      var baseHeaders = nextInit.headers || (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined);
      var headers = new Headers(baseHeaders || undefined);
      if (sidecarToken && !headers.has("X-Sidecar-Token")) {
        headers.set("X-Sidecar-Token", sidecarToken);
      }
      nextInit.headers = headers;
      if (
        !nextInit.cache &&
        (sameOrigin.pathname === "/health" || sameOrigin.pathname.indexOf("/api/") === 0)
      ) {
        nextInit.cache = "no-store";
      }
      if (typeof Request !== "undefined" && input instanceof Request) {
        return nativeFetch(new Request(input, nextInit));
      }
      return nativeFetch(input, nextInit);
    };
  }

  /* 2. Same-origin EventSource: attach ?token= + pause on hidden + reconnect on visible */
  var NativeEventSource = typeof window.EventSource === "function" ? window.EventSource : null;
  var activeSseWrappers = new Set();

  function buildTokenizedSseUrl(rawUrl) {
    var parsed = parseSameOriginUrl(rawUrl);
    if (!parsed) return String(rawUrl || "");
    if (sidecarToken && !parsed.searchParams.has("token")) {
      parsed.searchParams.set("token", sidecarToken);
    }
    return parsed.href;
  }

  if (NativeEventSource) {
    function ManagedEventSource(url, eventSourceInitDict) {
      this._rawUrl = String(url || "");
      this._connectUrl = buildTokenizedSseUrl(this._rawUrl);
      this._initDict = eventSourceInitDict;
      this._closed = false;
      this._native = null;
      this._listeners = [];
      this._onopen = null;
      this._onmessage = null;
      this._onerror = null;
      this.withCredentials = Boolean(eventSourceInitDict && eventSourceInitDict.withCredentials);
      activeSseWrappers.add(this);
      if (!document.hidden) {
        this._openNative();
      }
    }

    ManagedEventSource.CONNECTING = 0;
    ManagedEventSource.OPEN = 1;
    ManagedEventSource.CLOSED = 2;
    ManagedEventSource.prototype.CONNECTING = 0;
    ManagedEventSource.prototype.OPEN = 1;
    ManagedEventSource.prototype.CLOSED = 2;

    Object.defineProperty(ManagedEventSource.prototype, "url", {
      get: function () {
        return this._native ? this._native.url : this._connectUrl;
      },
    });
    Object.defineProperty(ManagedEventSource.prototype, "readyState", {
      get: function () {
        if (this._closed) return 2;
        return this._native ? this._native.readyState : 0;
      },
    });
    Object.defineProperty(ManagedEventSource.prototype, "onopen", {
      get: function () { return this._onopen; },
      set: function (fn) {
        this._onopen = typeof fn === "function" ? fn : null;
        if (this._native) this._native.onopen = this._onopen;
      },
    });
    Object.defineProperty(ManagedEventSource.prototype, "onmessage", {
      get: function () { return this._onmessage; },
      set: function (fn) {
        this._onmessage = typeof fn === "function" ? fn : null;
        if (this._native) this._native.onmessage = this._onmessage;
      },
    });
    Object.defineProperty(ManagedEventSource.prototype, "onerror", {
      get: function () { return this._onerror; },
      set: function (fn) {
        this._onerror = typeof fn === "function" ? fn : null;
        if (this._native) this._native.onerror = this._onerror;
      },
    });

    ManagedEventSource.prototype._openNative = function () {
      if (this._closed || this._native) return;
      var es = this._initDict !== undefined
        ? new NativeEventSource(this._connectUrl, this._initDict)
        : new NativeEventSource(this._connectUrl);
      this._native = es;
      if (this._onopen) es.onopen = this._onopen;
      if (this._onmessage) es.onmessage = this._onmessage;
      if (this._onerror) es.onerror = this._onerror;
      for (var i = 0; i < this._listeners.length; i += 1) {
        var entry = this._listeners[i];
        es.addEventListener(entry.type, entry.listener, entry.options);
      }
    };

    ManagedEventSource.prototype._pauseNative = function () {
      if (!this._native) return;
      try { this._native.close(); } catch (e) {}
      this._native = null;
    };

    ManagedEventSource.prototype.addEventListener = function (type, listener, options) {
      if (typeof listener !== "function" && !(listener && typeof listener.handleEvent === "function")) return;
      this._listeners.push({ type: type, listener: listener, options: options });
      if (this._native) this._native.addEventListener(type, listener, options);
    };

    ManagedEventSource.prototype.removeEventListener = function (type, listener, options) {
      this._listeners = this._listeners.filter(function (entry) {
        return !(entry.type === type && entry.listener === listener);
      });
      if (this._native) this._native.removeEventListener(type, listener, options);
    };

    ManagedEventSource.prototype.dispatchEvent = function (ev) {
      return this._native ? this._native.dispatchEvent(ev) : false;
    };

    ManagedEventSource.prototype.close = function () {
      this._closed = true;
      activeSseWrappers.delete(this);
      this._pauseNative();
    };

    window.EventSource = ManagedEventSource;

    document.addEventListener("visibilitychange", function () {
      if (document.visibilityState === "hidden") {
        activeSseWrappers.forEach(function (wrapper) { wrapper._pauseNative(); });
      } else {
        activeSseWrappers.forEach(function (wrapper) { wrapper._openNative(); });
        if (typeof window.__EXO_TRIGGER_REFRESH__ === "function") {
          try { void window.__EXO_TRIGGER_REFRESH__(); } catch (e) {}
        }
      }
    });

    var closeAllOnUnload = function () {
      activeSseWrappers.forEach(function (wrapper) { wrapper._pauseNative(); });
      activeSseWrappers.clear();
    };
    window.addEventListener("pagehide", closeAllOnUnload);
    window.addEventListener("beforeunload", closeAllOnUnload);
  }

  /* 3. Host CSS --background luminance observer -> live light/dark theme sync */
  var lastSyncedTheme = "";

  function computeThemeFromBackgroundColor(bgValue) {
    if (!bgValue) return "";
    try {
      var probe = document.createElement("span");
      probe.style.position = "fixed";
      probe.style.visibility = "hidden";
      probe.style.pointerEvents = "none";
      probe.style.color = bgValue;
      (document.documentElement || document.body).appendChild(probe);
      var computed = getComputedStyle(probe).color || "";
      probe.remove();
      var nums = (computed.match(/[\\d.]+/g) || []).map(Number);
      if (nums.length >= 3) {
        var scale = computed.indexOf("color(") === 0 ? 1 : 255;
        var r = nums[0] / scale;
        var g = nums[1] / scale;
        var b = nums[2] / scale;
        var lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return lum < 0.5 ? "dark" : "light";
      }
    } catch (e) {}
    return "";
  }

  function syncThemeFromHostCss() {
    var root = document.documentElement;
    if (!root) return;
    var hostBg = (root.style && root.style.getPropertyValue("--background") || "").trim();
    if (!hostBg) return;
    var nextTheme = computeThemeFromBackgroundColor(hostBg);
    if (!nextTheme) return;
    var currentAttr = root.getAttribute("data-theme");
    if (nextTheme !== lastSyncedTheme || currentAttr !== nextTheme) {
      lastSyncedTheme = nextTheme;
      root.setAttribute("data-theme", nextTheme);
      window.dispatchEvent(new CustomEvent("exo-host-theme", { detail: { theme: nextTheme } }));
    }
  }

  if (typeof MutationObserver === "function" && document.documentElement) {
    new MutationObserver(function () {
      syncThemeFromHostCss();
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
  }
  window.addEventListener("message", function (ev) {
    if (ev && ev.data && ev.data.type === "theme-change") {
      queueMicrotask(syncThemeFromHostCss);
    }
  });
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncThemeFromHostCss, { once: true });
  } else {
    syncThemeFromHostCss();
  }

  /* 4. Host workspace sync via window.sidecar.onWorkspaceChange */
  function fileUriToPath(rawUri) {
    var s = String(rawUri || "").trim();
    if (!s) return "";
    if (!/^file:/i.test(s)) return s;
    try {
      var u = new URL(s);
      var decoded = decodeURIComponent(u.pathname || "");
      if (u.host && u.host !== "localhost") {
        return "\\\\\\\\" + u.host + decoded.replace(/\\//g, "\\\\");
      }
      if (/^\\/[A-Za-z]:\\//.test(decoded)) {
        return decoded.slice(1).replace(/\\//g, "\\\\");
      }
      return decoded;
    } catch (e) {
      return s;
    }
  }

  function sameWorkspacePath(a, b) {
    var na = String(a || "").trim().replace(/[\\\\/]+$/, "").replace(/\\\\/g, "/").toLowerCase();
    var nb = String(b || "").trim().replace(/[\\\\/]+$/, "").replace(/\\\\/g, "/").toLowerCase();
    return Boolean(na && nb && na === nb);
  }

  var pendingWorkspaceDir = "";

  function applyWorkspaceToUi(wsDir) {
    if (!wsDir) return;
    pendingWorkspaceDir = wsDir;
    window.__EXO_HOST_WORKSPACE_DIR__ = wsDir;
    if (window.__EXOSKELETON_STANDALONE__ && typeof window.__EXOSKELETON_STANDALONE__ === "object") {
      if (!window.__EXOSKELETON_STANDALONE__.workspaceDir) {
        window.__EXOSKELETON_STANDALONE__.workspaceDir = wsDir;
      }
    }
    var sel = document.getElementById("workspaceSelect");
    if (sel && sel.tagName === "SELECT") {
      var matchedVal = "";
      for (var i = 0; i < sel.options.length; i += 1) {
        var optVal = sel.options[i].value || "";
        if (sameWorkspacePath(optVal, wsDir)) {
          matchedVal = optVal;
          break;
        }
      }
      if (!matchedVal) {
        var opt = document.createElement("option");
        opt.value = wsDir;
        var segs = wsDir.replace(/\\\\/g, "/").split("/").filter(Boolean);
        opt.textContent = segs[segs.length - 1] || wsDir;
        sel.appendChild(opt);
        matchedVal = wsDir;
      }
      if (!sameWorkspacePath(sel.value, matchedVal)) {
        sel.value = matchedVal;
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      }
    }
    window.dispatchEvent(
      new CustomEvent("exo-host-workspace", { detail: { workspaceDir: wsDir } }),
    );
  }

  if (window.sidecar && typeof window.sidecar.onWorkspaceChange === "function") {
    try {
      window.sidecar.onWorkspaceChange(function (uris) {
        if (!Array.isArray(uris) || uris.length === 0) return;
        var wsDir = fileUriToPath(uris[0]);
        if (wsDir) applyWorkspaceToUi(wsDir);
      });
    } catch (e) {}
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () {
      if (pendingWorkspaceDir) applyWorkspaceToUi(pendingWorkspaceDir);
    }, { once: true });
  }

  /* 5. Bridge sendMessage and openExternal to Antigravity sidecar preload */
  window.__EXO_HOST_SEND_MESSAGE__ = async function (text) {
    var clean = String(text || "").trim();
    if (!clean) return { ok: false, reason: "empty" };
    if (window.sidecar && window.sidecar.agent && typeof window.sidecar.agent.sendMessage === "function") {
      try {
        var result = await window.sidecar.agent.sendMessage(clean);
        if (result && result.error) return { ok: false, reason: String(result.error) };
        return { ok: true, mode: "sent", result: result };
      } catch (err) {
        return { ok: false, reason: err && err.message ? err.message : String(err || "error") };
      }
    }
    return { ok: false, reason: "unsupported" };
  };

  window.__EXO_HOST_OPEN_LINK__ = async function (url) {
    var raw = String(url || "").trim();
    if (!raw) return false;
    var target = raw;
    try {
      if (raw.charAt(0) === "/") {
        target = new URL(raw, window.location.href).href;
      }
    } catch (e) {}
    if (
      /^https?:\\/\\//i.test(target) &&
      window.sidecar &&
      window.sidecar.ui &&
      typeof window.sidecar.ui.openExternal === "function"
    ) {
      try {
        window.sidecar.ui.openExternal(target);
        return true;
      } catch (e) {}
    }
    try {
      if (target.indexOf("exo://") === 0) {
        window.location.href = target;
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
      return true;
    } catch (e) {
      return false;
    }
  };
})();
`;
}

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function renderOfflineRetryHtml(reason = "") {
  const detail = escapeHtml(reason || "本机外骨骼独立中枢尚未就绪，正在等待连接。");
  return `<!doctype html>
<html lang="zh-CN" data-theme="light" data-exoskeleton-offline-retry="1">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>外骨骼 · 等待中枢连接</title>
${SIDECAR_BRIDGE_INJECT_HTML}
<style>
  :root { color-scheme: light dark; }
  html[data-theme="dark"] { --exo-bg: #15171a; --exo-card: #1d2126; --exo-ink: #e8ecef; --exo-sub: #98a2ad; --exo-line: #2d343d; --exo-btn: #256f5c; --exo-btn-ink: #fff; }
  html[data-theme="light"] { --exo-bg: #f6f7f8; --exo-card: #ffffff; --exo-ink: #1f2428; --exo-sub: #5b6570; --exo-line: #dde2e7; --exo-btn: #155d4a; --exo-btn-ink: #fff; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px; background: var(--exo-bg); color: var(--exo-ink); font: 14px/1.6 -apple-system, BlinkMacSystemFont, "Segoe UI", "Microsoft YaHei UI", sans-serif; box-sizing: border-box; }
  .card { width: min(420px, 100%); background: var(--exo-card); border: 1px solid var(--exo-line); border-radius: 14px; padding: 20px; }
  h1 { margin: 0 0 8px; font-size: 16px; font-weight: 600; }
  p { margin: 0 0 14px; color: var(--exo-sub); word-break: break-word; }
  .row { display: flex; align-items: center; gap: 10px; }
  button { border: 0; border-radius: 8px; padding: 8px 14px; background: var(--exo-btn); color: var(--exo-btn-ink); font: inherit; cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: progress; }
  #status { font-size: 12px; color: var(--exo-sub); }
</style>
</head>
<body>
  <main class="card">
    <h1>本机外骨骼中枢暂未响应</h1>
    <p>${detail}</p>
    <div class="row">
      <button type="button" id="retryBtn">重试连接</button>
      <span id="status">等待重试…</span>
    </div>
  </main>
  <script>
  (function () {
    var btn = document.getElementById("retryBtn");
    var st = document.getElementById("status");
    var checking = false;
    function checkNow() {
      if (checking) return;
      checking = true;
      if (btn) btn.disabled = true;
      if (st) st.textContent = "正在探测本机中枢…";
      fetch("/health", { cache: "no-store" })
        .then(function (r) {
          if (r && r.ok) {
            window.location.reload();
            return;
          }
          if (st) st.textContent = "中枢暂未就绪，稍后将自动重试。";
        })
        .catch(function () {
          if (st) st.textContent = "中枢仍离线，请启动本机外骨骼后点击重试。";
        })
        .finally(function () {
          checking = false;
          if (btn) btn.disabled = false;
        });
    }
    if (btn) btn.addEventListener("click", checkNow);
    var timer = setInterval(function () {
      if (!document.hidden) checkNow();
    }, 3000);
    window.addEventListener("beforeunload", function () { clearInterval(timer); });
  })();
  </script>
</body>
</html>
`;
}

function sendJson(res, status, data) {
  if (res.writableEnded) return;
  const body = JSON.stringify(data);
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Length": String(Buffer.byteLength(body, "utf8")),
  });
  res.end(body);
}

function sendText(res, status, contentType, text, extraHeaders = {}, method = "GET") {
  if (res.writableEnded) return;
  const buf = Buffer.from(text, "utf8");
  res.writeHead(status, {
    ...BASE_SECURITY_HEADERS,
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "Content-Length": String(buf.byteLength),
    ...extraHeaders,
  });
  res.end(method === "HEAD" ? undefined : buf);
}

function readJsonBody(req, limit = MAX_SIDECAR_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.byteLength;
      if (total > limit) {
        const err = new Error("Request body too large");
        err.status = 413;
        req.destroy();
        rejectBody(err);
        return;
      }
      chunks.push(buf);
    });
    req.on("end", () => {
      const raw = Buffer.concat(chunks, total).toString("utf8").trim();
      if (!raw) {
        resolveBody({});
        return;
      }
      try {
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          const err = new Error("Request body must be a JSON object");
          err.status = 400;
          rejectBody(err);
          return;
        }
        resolveBody(parsed);
      } catch {
        const err = new Error("Invalid JSON body");
        err.status = 400;
        rejectBody(err);
      }
    });
    req.on("error", (err) => rejectBody(err));
  });
}

function injectSidecarScriptsIntoShellHtml(html) {
  if (html.includes(LIVE_SHELL_BRIDGE_ANCHOR)) {
    return html.replace(LIVE_SHELL_BRIDGE_ANCHOR, () => SIDECAR_BRIDGE_INJECT_HTML);
  }
  const headCloseIdx = html.search(/<\/head>/i);
  if (headCloseIdx >= 0) {
    return `${html.slice(0, headCloseIdx)}${SIDECAR_BRIDGE_INJECT_HTML}\n${html.slice(headCloseIdx)}`;
  }
  return `${SIDECAR_BRIDGE_INJECT_HTML}\n${html}`;
}

function injectAdapterIntoSubpageHtml(html) {
  const tag = '<script src="/_exo_sidecar_adapter.js"></script>';
  if (html.includes("/_exo_sidecar_adapter.js")) return html;
  const headCloseIdx = html.search(/<\/head>/i);
  if (headCloseIdx >= 0) {
    return `${html.slice(0, headCloseIdx)}${tag}${html.slice(headCloseIdx)}`;
  }
  return `${tag}\n${html}`;
}

function relaxSubpageCspForSelfScript(cspValue) {
  if (typeof cspValue !== "string" || !cspValue.trim()) return cspValue;
  return cspValue.replace(/(script-src\s+)([^;]*)/i, (_m, prefix, directives) => {
    if (/'self'/i.test(directives)) return `${prefix}${directives}`;
    return `${prefix}'self' ${directives}`;
  });
}

function buildSanitizedUpstreamPath(url) {
  const clean = new URL(url.href);
  clean.searchParams.delete("token");
  return `${clean.pathname}${clean.search}`;
}

function buildSanitizedUpstreamHeaders(req, upstreamOriginUrl) {
  const out = {};
  for (const [rawKey, rawVal] of Object.entries(req.headers || {})) {
    if (rawVal === undefined) continue;
    const key = rawKey.toLowerCase();
    if (STRIP_REQUEST_HEADERS.has(key) || key.startsWith("x-forwarded-")) {
      continue;
    }
    out[key] = rawVal;
  }

  out.host = upstreamOriginUrl.host;
  out["accept-encoding"] = "identity";

  if (getHeader(req, "origin")) {
    out.origin = upstreamOriginUrl.origin;
  }

  const rawReferer = getHeader(req, "referer");
  if (typeof rawReferer === "string" && rawReferer.trim()) {
    try {
      const refUrl = new URL(rawReferer.trim());
      refUrl.searchParams.delete("token");
      out.referer = `${upstreamOriginUrl.origin}${refUrl.pathname}${refUrl.search}`;
    } catch {
      /* drop malformed referer */
    }
  }

  if (getHeader(req, "sec-fetch-site")) {
    out["sec-fetch-site"] = "same-origin";
  }

  return out;
}

function fetchUpstreamText(targetUrl, { timeoutMs = SHELL_FETCH_TIMEOUT_MS, maxBytes = MAX_SHELL_HTML_BYTES } = {}) {
  const parsed = new URL(targetUrl);
  if (parsed.protocol !== "http:" || !isLoopbackHostname(parsed.hostname)) {
    return Promise.reject(new Error(`Refusing non-loopback upstream: ${targetUrl}`));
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
          host: parsed.host,
          accept: "text/html, */*;q=0.1",
          "accept-encoding": "identity",
          "x-workbench-client": "1",
        },
      },
      (res) => {
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.byteLength;
          if (total > maxBytes) {
            req.destroy();
            const err = new Error(`Upstream HTML exceeds ${maxBytes} bytes`);
            err.code = "EXCEEDS_MAX_BYTES";
            done(err);
            return;
          }
          chunks.push(buf);
        });
        res.on("end", () => {
          done(null, {
            status: res.statusCode || 0,
            headers: res.headers || {},
            text: Buffer.concat(chunks, total).toString("utf8"),
          });
        });
        res.on("error", (err) => done(err));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`Upstream request timed out (${timeoutMs}ms)`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => done(err));
    req.end();
  });
}

export async function createWorkbenchProxyServer(options = {}) {
  const exoHome = resolveExoHome(options.homeDir);
  const runtimeFilePath = resolveRuntimeFilePath(options);
  const expectedToken =
    options.uiToken !== undefined
      ? String(options.uiToken || "").trim()
      : String(process.env.ANTIGRAVITY_SIDECAR_UI_TOKEN || "").trim();
  const allowAutoStart =
    options.allowAutoStart !== undefined
      ? Boolean(options.allowAutoStart)
      : String(process.env.EXOSKELETON_NO_AUTO_START || "").trim() !== "1";
  const startTimeoutMs =
    typeof options.startTimeoutMs === "number" && options.startTimeoutMs > 0
      ? options.startTimeoutMs
      : DEFAULT_START_TIMEOUT_MS;

  const sdkBridge =
    options.sdkBridgeImpl ||
    (await createSdkBridge({
      appDataDir: options.appDataDir,
      skipPackageImport: options.skipPackageImport,
    }));

  const adapterJs = renderSidecarAdapterScript();
  const activeUpstreamRequests = new Set();
  let lastSpawnAttemptAt = 0;
  let startInFlight = null;

  async function tryAutoStartDaemon() {
    if (!allowAutoStart) return null;
    const now = Date.now();
    if (lastSpawnAttemptAt > 0 && now - lastSpawnAttemptAt < SPAWN_COOLDOWN_MS) {
      return null;
    }
    if (startInFlight) return startInFlight;

    startInFlight = (async () => {
      lastSpawnAttemptAt = Date.now();
      const locator = findDaemonLocator(exoHome);
      if (!locator.serverScript) return null;
      const safeCwd = resolveSafeDaemonCwd();
      const safeEnv = buildSafeDaemonEnv(process.env);
      try {
        if (isPluginOrSidecarDir(process.cwd())) {
          process.chdir(safeCwd);
        }
      } catch {
        /* ignore chdir failure */
      }

      try {
        if (locator.ensureScript) {
          const mod = await import(pathToFileURL(locator.ensureScript).href);
          if (typeof mod?.ensureExoskeletonDaemon === "function") {
            const info = await mod.ensureExoskeletonDaemon({
              runtimeFilePath,
              cwd: safeCwd,
              ...(options.homeDir ? { homeDir: resolve(options.homeDir), legacyEndpointPath: null } : {}),
              serverScript: locator.serverScript,
              healthTimeoutMs: HEALTH_TIMEOUT_MS,
              startTimeoutMs,
            });
            const origin = validateLoopbackOrigin(info?.origin);
            if (origin) return origin;
          }
        }

        const args = [locator.serverScript, "--runtime-file", runtimeFilePath];
        if (options.homeDir) {
          args.push("--home-dir", resolve(options.homeDir), "--no-legacy-endpoint");
        }
        const child = spawn(process.execPath, args, {
          cwd: safeCwd,
          detached: true,
          stdio: "ignore",
          windowsHide: true,
          env: safeEnv,
        });
        child.unref();

        const deadline = Date.now() + startTimeoutMs;
        while (Date.now() < deadline) {
          await sleep(150);
          const disk = readRuntimeFile(runtimeFilePath);
          if (disk?.origin && (await probeDaemonHealth(disk.origin, HEALTH_TIMEOUT_MS))) {
            return disk.origin;
          }
        }
        if (child.pid && isPidAlive(child.pid)) {
          try {
            process.kill(child.pid, "SIGTERM");
          } catch {
            /* ignore */
          }
        }
      } catch {
        return null;
      }
      return null;
    })().finally(() => {
      startInFlight = null;
    });

    return startInFlight;
  }

  async function resolveLiveDaemonOrigin({ attemptStart = false } = {}) {
    const disk = readRuntimeFile(runtimeFilePath);
    if (disk?.origin) {
      return disk.origin;
    }
    if (attemptStart) {
      return await tryAutoStartDaemon();
    }
    return "";
  }

  async function handleShellHome(req, res, url) {
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "GET" && method !== "HEAD") {
      res.setHeader("Allow", "GET, HEAD");
      sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` });
      return;
    }

    const fetchShellFromOrigin = async (origin) => {
      const qs = new URLSearchParams();
      qs.set("host", "antigravity");
      for (const [k, v] of url.searchParams.entries()) {
        if (k.toLowerCase() === "token" || k.toLowerCase() === "host") continue;
        qs.append(k, v);
      }
      const targetUrl = `${origin}${LIVE_SHELL_ROUTE_PATH}?${qs.toString()}`;
      return fetchUpstreamText(targetUrl, {
        timeoutMs: SHELL_FETCH_TIMEOUT_MS,
        maxBytes: MAX_SHELL_HTML_BYTES,
      });
    };

    let origin = await resolveLiveDaemonOrigin({ attemptStart: true });
    let lastError = "";
    let upstreamResp = null;

    if (origin) {
      try {
        upstreamResp = await fetchShellFromOrigin(origin);
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err);
        // Runtime file may have pointed to a stale port; re-read or trigger auto-start once.
        const freshOrigin = (readRuntimeFile(runtimeFilePath)?.origin) || "";
        if (freshOrigin && freshOrigin !== origin) {
          origin = freshOrigin;
          try {
            upstreamResp = await fetchShellFromOrigin(origin);
            lastError = "";
          } catch (retryErr) {
            lastError = retryErr instanceof Error ? retryErr.message : String(retryErr);
          }
        } else {
          const startedOrigin = await tryAutoStartDaemon();
          if (startedOrigin) {
            origin = startedOrigin;
            try {
              upstreamResp = await fetchShellFromOrigin(origin);
              lastError = "";
            } catch (retryErr) {
              lastError = retryErr instanceof Error ? retryErr.message : String(retryErr);
            }
          }
        }
      }
    }

    if (!upstreamResp || upstreamResp.status !== 200 || !/<(?:!doctype|html|head|body)\b/i.test(upstreamResp.text)) {
      const reason =
        lastError ||
        (upstreamResp ? `中枢实时薄壳返回 HTTP ${upstreamResp.status}` : "未检测到运行中的本机外骨骼中枢");
      sendText(
        res,
        200,
        "text/html; charset=utf-8",
        renderOfflineRetryHtml(reason),
        { "X-Exoskeleton-Proxy-Status": "daemon-offline" },
        method,
      );
      return;
    }

    const injectedHtml = injectSidecarScriptsIntoShellHtml(upstreamResp.text);
    const extraHeaders = {};
    const buildId = upstreamResp.headers["x-exoskeleton-ui-build"];
    if (typeof buildId === "string" && buildId.trim()) {
      extraHeaders["X-Exoskeleton-Ui-Build"] = buildId.trim();
    }
    sendText(res, 200, "text/html; charset=utf-8", injectedHtml, extraHeaders, method);
  }

  async function handleSidecarAgentApi(req, res, url) {
    const method = String(req.method || "GET").toUpperCase();
    if (method !== "POST") {
      res.setHeader("Allow", "POST");
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
      return;
    }
    try {
      const body = await readJsonBody(req);
      const result = await sdkBridge.handleSidecarRoute(url.pathname, body);
      sendJson(res, result.status, result.data);
    } catch (err) {
      sendJson(res, err?.status || 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err || "Bad Request"),
      });
    }
  }

  async function handleReverseProxy(req, res, url) {
    const origin = await resolveLiveDaemonOrigin({ attemptStart: false });
    if (!origin) {
      sendJson(res, 503, {
        ok: false,
        code: "EXO_DAEMON_OFFLINE",
        error: "本机外骨骼独立中枢当前离线，请启动后重试",
      });
      return;
    }

    const upstreamOriginUrl = new URL(origin);
    const upstreamPath = buildSanitizedUpstreamPath(url);
    const upstreamHeaders = buildSanitizedUpstreamHeaders(req, upstreamOriginUrl);
    const isSubpageHtmlCandidate =
      (req.method === "GET" || req.method === "HEAD") && SUBPAGE_INJECT_PATHS.has(url.pathname);

    let upstreamResRef = null;
    let tornDown = false;

    const upstreamReq = http.request({
      protocol: upstreamOriginUrl.protocol,
      hostname: upstreamOriginUrl.hostname,
      port: upstreamOriginUrl.port || 80,
      path: upstreamPath,
      method: req.method,
      headers: upstreamHeaders,
    });

    activeUpstreamRequests.add(upstreamReq);

    const teardownUpstream = () => {
      if (tornDown) return;
      tornDown = true;
      activeUpstreamRequests.delete(upstreamReq);
      try {
        upstreamResRef?.destroy();
      } catch {
        /* ignore */
      }
      try {
        upstreamReq.destroy();
      } catch {
        /* ignore */
      }
    };

    req.on("aborted", teardownUpstream);
    res.on("close", () => {
      if (!res.writableEnded) {
        teardownUpstream();
      }
    });
    req.on("close", () => {
      if (!req.complete || (!res.writableEnded && Boolean(req.socket?.destroyed))) {
        teardownUpstream();
      }
    });

    upstreamReq.on("response", (upstreamRes) => {
      upstreamResRef = upstreamRes;
      const status = upstreamRes.statusCode || 502;
      const contentType = String(upstreamRes.headers["content-type"] || "");
      const isSse = contentType.toLowerCase().includes("text/event-stream");

      const outHeaders = { ...BASE_SECURITY_HEADERS };
      for (const [rawKey, rawVal] of Object.entries(upstreamRes.headers || {})) {
        if (rawVal === undefined) continue;
        const key = rawKey.toLowerCase();
        if (STRIP_RESPONSE_HEADERS.has(key)) continue;
        outHeaders[key] = rawVal;
      }

      if (isSubpageHtmlCandidate && status === 200 && contentType.toLowerCase().includes("text/html")) {
        const chunks = [];
        let total = 0;
        upstreamRes.on("data", (chunk) => {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          total += buf.byteLength;
          if (total > MAX_SUBPAGE_HTML_BYTES) {
            teardownUpstream();
            if (!res.headersSent) {
              sendJson(res, 502, { ok: false, error: "Upstream HTML subpage too large" });
            }
            return;
          }
          chunks.push(buf);
        });
        upstreamRes.on("end", () => {
          activeUpstreamRequests.delete(upstreamReq);
          if (res.writableEnded) return;
          const injected = injectAdapterIntoSubpageHtml(Buffer.concat(chunks, total).toString("utf8"));
          const buf = Buffer.from(injected, "utf8");
          delete outHeaders["content-encoding"];
          outHeaders["content-length"] = String(buf.byteLength);
          outHeaders["cache-control"] = "no-store";
          if (typeof outHeaders["content-security-policy"] === "string") {
            outHeaders["content-security-policy"] = relaxSubpageCspForSelfScript(
              outHeaders["content-security-policy"],
            );
          }
          res.writeHead(status, outHeaders);
          res.end(req.method === "HEAD" ? undefined : buf);
        });
        upstreamRes.on("error", () => {
          activeUpstreamRequests.delete(upstreamReq);
          if (!res.writableEnded) res.end();
        });
        return;
      }

      if (isSse) {
        delete outHeaders["content-length"];
        delete outHeaders["content-encoding"];
        outHeaders["cache-control"] = "no-cache, no-store, no-transform";
        outHeaders["x-accel-buffering"] = "no";
        outHeaders["connection"] = "keep-alive";
        res.writeHead(status, outHeaders);
        res.flushHeaders?.();
        upstreamRes.on("data", (chunk) => {
          if (res.writableEnded || res.destroyed) {
            teardownUpstream();
            return;
          }
          const ok = res.write(chunk);
          if (!ok) {
            upstreamRes.pause();
            res.once("drain", () => {
              if (!tornDown) upstreamRes.resume();
            });
          }
        });
        upstreamRes.on("end", () => {
          activeUpstreamRequests.delete(upstreamReq);
          if (!res.writableEnded) res.end();
        });
        upstreamRes.on("error", () => {
          activeUpstreamRequests.delete(upstreamReq);
          if (!res.writableEnded) res.end();
        });
        return;
      }

      res.writeHead(status, outHeaders);
      upstreamRes.pipe(res);
      upstreamRes.on("end", () => {
        activeUpstreamRequests.delete(upstreamReq);
      });
      upstreamRes.on("error", () => {
        activeUpstreamRequests.delete(upstreamReq);
        if (!res.writableEnded) res.end();
      });
    });

    upstreamReq.on("error", (err) => {
      activeUpstreamRequests.delete(upstreamReq);
      if (tornDown || res.writableEnded) return;
      if (!res.headersSent) {
        sendJson(res, 502, {
          ok: false,
          code: "EXO_UPSTREAM_ERROR",
          error: `无法连接本机外骨骼中枢：${err?.message || "upstream error"}`,
        });
      } else {
        try {
          res.end();
        } catch {
          /* ignore */
        }
      }
    });

    if (req.method === "GET" || req.method === "HEAD") {
      upstreamReq.end();
    } else {
      req.pipe(upstreamReq);
    }
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      sendJson(res, 400, { ok: false, error: "Invalid request URL" });
      return;
    }

    const sec = verifyRequestSecurity(req, url, expectedToken);
    if (!sec.ok) {
      sendJson(res, sec.status, { ok: false, error: sec.error });
      return;
    }

    const method = String(req.method || "GET").toUpperCase();

    if (url.pathname === "/preload.js") {
      if (method !== "GET" && method !== "HEAD") {
        res.setHeader("Allow", "GET, HEAD");
        sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
        return;
      }
      sendText(res, 200, "application/javascript; charset=utf-8", sdkBridge.getPreloadJs(), {}, method);
      return;
    }

    if (url.pathname === "/_exo_sidecar_adapter.js") {
      if (method !== "GET" && method !== "HEAD") {
        res.setHeader("Allow", "GET, HEAD");
        sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
        return;
      }
      sendText(res, 200, "application/javascript; charset=utf-8", adapterJs, {}, method);
      return;
    }

    if (url.pathname === "/favicon.ico") {
      res.writeHead(204, BASE_SECURITY_HEADERS);
      res.end();
      return;
    }

    if (url.pathname.startsWith("/_sidecar/")) {
      await handleSidecarAgentApi(req, res, url);
      return;
    }

    if (url.pathname === "/" || url.pathname === "/index.html") {
      await handleShellHome(req, res, url);
      return;
    }

    await handleReverseProxy(req, res, url);
  });

  function listen(port = 0, host = "127.0.0.1") {
    return new Promise((resolveListen, rejectListen) => {
      server.once("error", rejectListen);
      server.listen(port, host, () => {
        server.off("error", rejectListen);
        const addr = server.address();
        resolveListen(typeof addr === "object" && addr ? addr.port : port);
      });
    });
  }

  function stop() {
    for (const upReq of activeUpstreamRequests) {
      try {
        upReq.destroy();
      } catch {
        /* ignore */
      }
    }
    activeUpstreamRequests.clear();
    return new Promise((resolveClose) => {
      if (!server.listening) {
        resolveClose();
        return;
      }
      server.closeAllConnections?.();
      server.close(() => resolveClose());
    });
  }

  return {
    server,
    listen,
    stop,
    sdkBridge,
    hasUiToken: Boolean(expectedToken),
  };
}

function isSameModulePath(a, b) {
  if (!a || !b) return false;
  const pa = resolve(a);
  const pb = resolve(b);
  return process.platform === "win32" ? pa.toLowerCase() === pb.toLowerCase() : pa === pb;
}

const isMain = isSameModulePath(process.argv[1], fileURLToPath(import.meta.url));

if (isMain) {
  try {
    if (isPluginOrSidecarDir(process.cwd())) {
      process.chdir(resolveSafeDaemonCwd());
    }
  } catch {
    /* ignore chdir failure */
  }
  const app = await createWorkbenchProxyServer();
  const shutdown = () => {
    void app.stop().finally(() => process.exit(0));
  };
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(sig, shutdown);
  }
  const port = Number(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT || 0);
  const actualPort = await app.listen(port, "127.0.0.1");
  process.stderr.write(`[exoskeleton-workbench-ui] sidecar proxy listening on http://127.0.0.1:${actualPort}\n`);
}
