/**
 * Core HTTP/FS/Isolation helpers, WebServer adapter & CLI arg parser
 * extracted from `daemon/server.mjs` (`daemon/server-helpers.mjs`).
 */
import { timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { computeShellHash, resolveWorkbenchHome } from "../loader/host-config.js";

export const API_PREFIX = "/api/workbench-v2";
export const DEFAULT_PRODUCTION_PORT = 18956;
export const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
export const PKG_ROOT = resolve(DAEMON_DIR, "..");
export const LOADER_DIR = join(PKG_ROOT, "loader");
export const BOOT_SHELL_HASH = computeShellHash(LOADER_DIR);
export const MAX_JSON_BODY_BYTES = 2 * 1024 * 1024;

export const VENDOR_MIME = {
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
};

export function readPackageVersion() {
  try {
    const raw = JSON.parse(readFileSync(join(PKG_ROOT, "package.json"), "utf8"));
    return typeof raw?.version === "string" && raw.version.trim() ? raw.version.trim() : "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function isSameFsPath(a, b) {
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
  let exoHome = defaultExoHome;
  if (isIsolated) {
    if (hasNonDefaultHome) {
      exoHome = explicitHome;
    } else if (hasNonDefaultRuntime && !isSameFsPath(dirname(explicitRuntime), defaultExoHome)) {
      exoHome = dirname(explicitRuntime);
    } else if (hasNonDefaultEnvHome) {
      exoHome = envHome;
    } else {
      exoHome = resolve(mkdtempSync(join(tmpdir(), "exo-isolated-")));
    }
  }
  const runtimeFilePath = isIsolated
    ? (hasNonDefaultRuntime ? explicitRuntime : join(exoHome, "runtime.json"))
    : defaultRuntimeFile;
  const workbenchHome = isIsolated ? join(exoHome, "workbench-v2") : resolveWorkbenchHome(undefined, env);
  return { isIsolated, exoHome, runtimeFilePath, workbenchHome };
}

export function resolveDefaultDaemonPort(options = {}, env = process.env, isIsolated = false) {
  if (typeof options?.port === "number" && Number.isInteger(options.port) && options.port >= 0) {
    return { port: options.port, fallbackToEphemeral: options.allowPortFallback === true && options.port > 0 };
  }
  const rawEnv = typeof env?.EXOSKELETON_PORT === "string" ? env.EXOSKELETON_PORT.trim() : "";
  if (rawEnv) {
    const parsed = Number(rawEnv);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return { port: parsed, fallbackToEphemeral: false };
    }
  }
  if (isIsolated) {
    return { port: 0, fallbackToEphemeral: false };
  }
  const preferred =
    typeof options?.defaultProductionPort === "number" &&
    Number.isInteger(options.defaultProductionPort) &&
    options.defaultProductionPort > 0
      ? options.defaultProductionPort
      : DEFAULT_PRODUCTION_PORT;
  return { port: preferred, fallbackToEphemeral: true };
}

export function sendJson(res, status, body) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

export function sendHtml(res, status, html) {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("content-type", "text/html; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(html);
}

export function headerValue(req, name) {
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

export function isLoopbackAddress(rawAddr) {
  const clean = String(rawAddr || "").trim().replace(/^::ffff:/i, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "::1";
}

export function isPrivateLanOrLoopbackAddress(rawAddr) {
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

export function createRemoteTokenReader(workbenchHome) {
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

export function resolveLoopbackCommandUrl(rawCallbackUrl) {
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

export function postLocalCommand(targetUrl, payload, token = "", timeoutMs = 20000) {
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

export function isLoopbackHostHeader(hostHeader) {
  if (!hostHeader) return true;
  const lower = hostHeader.trim().toLowerCase();
  if (lower.startsWith("[::1]")) {
    const rest = lower.slice(5);
    return rest === "" || /^:\d+$/.test(rest);
  }
  const hostname = lower.split(":")[0] ?? "";
  return hostname === "127.0.0.1" || hostname === "localhost";
}

export function checkLocalDaemonAccess(req) {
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

export function createCortexAccessChecker(remoteTokenReader) {
  return (req) => {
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
}

export async function readJsonBody(req, limit = MAX_JSON_BODY_BYTES) {
  if (req?.body !== undefined) {
    const parsed = typeof req.body === "string" ? (req.body.trim() ? JSON.parse(req.body) : {}) : req.body;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Request body must be a JSON object");
    }
    return parsed;
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let text = "";
  let bytes = 0;
  for await (const chunk of req) {
    const buffer = typeof chunk === "string" ? Buffer.from(chunk, "utf8") : chunk;
    bytes += buffer.length;
    if (bytes > limit) throw new Error("Request body too large");
    text += decoder.decode(buffer, { stream: true });
  }
  text += decoder.decode();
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

export function normalizeCapabilities(raw) {
  if (!Array.isArray(raw)) return [];
  const out = new Set();
  for (const item of raw) {
    if (typeof item === "string" && item.trim()) out.add(item.trim());
  }
  return [...out].sort();
}

let atomicSeq = 0;
export function atomicWriteJson(filePath, data) {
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

export function createInternalJsonDispatcher(webServer) {
  async function dispatchInternalJson(method, path, body) {
    let status = 200;
    const chunks = [];
    const synReq = {
      method,
      url: path,
      headers: { host: "127.0.0.1", ...(body !== undefined ? { "content-type": "application/json" } : {}) },
      socket: { remoteAddress: "127.0.0.1" },
      ...(body !== undefined ? { body } : {}),
    };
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
  return {
    dispatchInternalJson,
    dispatchInternalPostJson: (path, body) => dispatchInternalJson("POST", path, body),
    dispatchInternalGetJson: (path) => dispatchInternalJson("GET", path, undefined),
  };
}

export function createStandaloneHostBridge() {
  return {
    resolveLlmService: () => null,
    resolveModelController: () => null,
    resolveSessionController: () => null,
    getLastLlmSyncErrors: () => [],
    findLiveAgent: () => null,
    applyConfinementOnce: () => ({ applied: false, alreadyConfined: false, denied: [], skipped: [] }),
  };
}

export function resolveVendorFile(fileName) {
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

export function parseCliArgs(argv) {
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
