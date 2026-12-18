#!/usr/bin/env node
/**
 * Thin L2 stdio JSON-RPC 2.0 MCP bridge (`scripts/mcp-bridge.mjs`).
 *
 * Pure Node ESM, zero external dependencies (<= 250 LOC).
 * Discovers (or lazily starts via `daemon/ensure-daemon.mjs`) the single local
 * Exoskeleton Core Daemon (`~/.exoskeleton/runtime.json` + `GET /health`) and
 * forwards `initialize` / `tools/list` / `tools/call` directly to
 * `POST /api/exoskeleton/mcp` (exposing the 4 orthogonal core primitives).
 */
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath, pathToFileURL } from "node:url";

const ENSURE_DAEMON_SCRIPT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "daemon", "ensure-daemon.mjs");
const HEALTH_TIMEOUT_MS = 350, START_TIMEOUT_MS = 6000, REQUEST_TIMEOUT_MS = 45000;

let cachedMcpUrl = "";
let resolveInFlight = null;
let mcpSessionId = "";

const isLoopbackHost = (h) => {
  const clean = String(h || "").replace(/^\[|\]$/g, "").toLowerCase();
  return clean === "127.0.0.1" || clean === "localhost" || clean === "::1";
};

function parseLoopbackUrl(raw, fallbackPath = "") {
  const clean = typeof raw === "string" ? raw.trim() : "";
  if (!clean) return "";
  let parsed;
  try { parsed = new URL(clean); } catch { throw new Error(`无效的本地外骨骼中枢地址：${clean}`); }
  if (parsed.protocol !== "http:" || !isLoopbackHost(parsed.hostname)) {
    throw new Error(`仅允许连接本机回环外骨骼中枢地址：${clean}`);
  }
  return fallbackPath ? `${parsed.origin}${fallbackPath}` : parsed.href;
}

const resolveExoHome = () => (process.env.EXOSKELETON_HOME?.trim() ? resolve(process.env.EXOSKELETON_HOME.trim()) : join(homedir(), ".exoskeleton"));
const resolveRuntimeFilePath = () => (process.env.EXOSKELETON_RUNTIME_FILE?.trim() ? resolve(process.env.EXOSKELETON_RUNTIME_FILE.trim()) : join(resolveExoHome(), "runtime.json"));
const resolveWorkspaceDir = () => process.env.EXOSKELETON_WORKSPACE?.trim() || process.env.DSH_WORKBENCH_WORKSPACE?.trim() || "";
const isAutoStartDisabled = () => /^(1|true|yes)$/i.test(String(process.env.EXOSKELETON_NO_AUTO_START || "").trim());

function readOriginFromRuntime(runtimeFilePath) {
  if (!existsSync(runtimeFilePath)) return "";
  try {
    const raw = JSON.parse(readFileSync(runtimeFilePath, "utf8"));
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return "";
    const candidate = typeof raw.origin === "string" && raw.origin.trim() ? raw.origin.trim() : String(raw.apiBase || "").trim();
    return candidate ? new URL(parseLoopbackUrl(candidate)).origin : "";
  } catch { return ""; }
}

function httpJsonRequest(targetUrl, { method = "GET", body, headers = {}, timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const parsed = new URL(targetUrl);
  const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
  const reqHeaders = {
    accept: "application/json",
    ...(payload ? { "content-type": "application/json; charset=utf-8", "content-length": String(payload.byteLength) } : {}),
    ...headers,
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
      { protocol: parsed.protocol, hostname: parsed.hostname, port: parsed.port || 80, path: `${parsed.pathname}${parsed.search}`, method, headers: reqHeaders },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          if (raw.length > 16 * 1024 * 1024) { req.destroy(); done(new Error("外骨骼中枢返回数据过大（超过 16 MiB）")); }
        });
        res.on("end", () => {
          let data = null;
          if (raw.trim()) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
          done(null, { status: res.statusCode || 0, headers: res.headers, data });
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      const err = new Error(`请求本机外骨骼中枢超时（${timeoutMs}ms）`);
      err.code = "ETIMEDOUT";
      done(err);
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => done(err));
    if (payload) req.write(payload);
    req.end();
  });
}

async function probeHealth(origin) {
  if (!origin) return false;
  try {
    const res = await httpJsonRequest(`${origin}/health`, { method: "GET", timeoutMs: HEALTH_TIMEOUT_MS });
    return res.status === 200 && res.data?.ok === true;
  } catch { return false; }
}

async function resolveCoreMcpUrl(forceRefresh = false) {
  if (cachedMcpUrl && !forceRefresh) return cachedMcpUrl;
  if (resolveInFlight && !forceRefresh) return resolveInFlight;

  const task = (async () => {
    const explicitMcp = process.env.EXOSKELETON_MCP_URL?.trim();
    if (explicitMcp) return (cachedMcpUrl = parseLoopbackUrl(explicitMcp));
    const explicitBase = process.env.EXOSKELETON_ORIGIN?.trim() || process.env.DSH_WORKBENCH_API?.trim();
    if (explicitBase) return (cachedMcpUrl = parseLoopbackUrl(explicitBase, "/api/exoskeleton/mcp"));

    const runtimeFilePath = resolveRuntimeFilePath();
    const origin = readOriginFromRuntime(runtimeFilePath);
    if (origin && (await probeHealth(origin))) return (cachedMcpUrl = `${origin}/api/exoskeleton/mcp`);

    if (!isAutoStartDisabled() && existsSync(ENSURE_DAEMON_SCRIPT)) {
      const mod = await import(pathToFileURL(ENSURE_DAEMON_SCRIPT).href);
      if (typeof mod?.ensureExoskeletonDaemon === "function") {
        const explicitHome = process.env.EXOSKELETON_HOME?.trim();
        const workspaceDir = resolveWorkspaceDir();
        const info = await mod.ensureExoskeletonDaemon({
          runtimeFilePath,
          ...(explicitHome ? { homeDir: resolve(explicitHome), legacyEndpointPath: null } : {}),
          ...(workspaceDir ? { workspaceDir: resolve(workspaceDir) } : {}),
          healthTimeoutMs: HEALTH_TIMEOUT_MS,
          startTimeoutMs: START_TIMEOUT_MS,
        });
        if (info?.origin) return (cachedMcpUrl = parseLoopbackUrl(info.origin, "/api/exoskeleton/mcp"));
      }
    }
    throw new Error("未检测到运行中的外骨骼独立中枢，请先启动外骨骼中枢或检查 ~/.exoskeleton/runtime.json。");
  })();

  resolveInFlight = task;
  try { return await task; } finally { if (resolveInFlight === task) resolveInFlight = null; }
}

const sendJsonRpc = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);

function enrichCallPayload(req) {
  if (req?.method !== "tools/call") return req;
  const wsDir = resolveWorkspaceDir();
  const params = req.params && typeof req.params === "object" && !Array.isArray(req.params) ? req.params : {};
  const args = params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments) ? { ...params.arguments } : {};
  if (wsDir && args.workspaceDir === undefined) args.workspaceDir = wsDir;
  return { ...req, params: { ...params, arguments: args } };
}

async function forwardToCoreMcp(req, retryOnce = true) {
  const url = await resolveCoreMcpUrl(!retryOnce);
  const headers = mcpSessionId ? { "mcp-session-id": mcpSessionId } : {};
  try {
    const res = await httpJsonRequest(url, { method: "POST", body: enrichCallPayload(req), headers });
    const nextSid = res.headers?.["mcp-session-id"];
    if (typeof nextSid === "string" && nextSid.trim()) mcpSessionId = nextSid.trim();
    if (res.status === 202) return null;
    if (res.status < 200 || res.status >= 300) {
      throw new Error(String(res.data?.error?.message || res.data?.error || `外骨骼独立中枢返回 HTTP ${res.status}（${url}）`));
    }
    return res.data;
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    if (retryOnce && (code === "ECONNREFUSED" || code === "ECONNRESET")) {
      cachedMcpUrl = "";
      return forwardToCoreMcp(req, false);
    }
    if (code === "ECONNREFUSED") throw new Error(`无法连接本机外骨骼独立中枢（${url}），请确认独立中枢已启动。`);
    throw err;
  }
}

async function handleMessage(req) {
  if (!req || typeof req !== "object" || Array.isArray(req)) return;
  const { id, method } = req;
  const hasId = id !== undefined && id !== null;
  if (method === "notifications/initialized" || method === "notifications/cancelled") return;
  if (method === "ping") { if (hasId) sendJsonRpc({ jsonrpc: "2.0", id, result: {} }); return; }
  const reply = await forwardToCoreMcp(req);
  if (hasId && reply && typeof reply === "object") {
    sendJsonRpc({ jsonrpc: "2.0", id, ...(reply.error ? { error: reply.error } : { result: reply.result }) });
  }
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
let pending = 0, stdinClosed = false;
const maybeExit = () => { if (stdinClosed && pending === 0) process.exit(0); };

rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let req;
  try { req = JSON.parse(trimmed); } catch { return; }
  pending += 1;
  void handleMessage(req)
    .catch((err) => {
      if (req?.id !== undefined && req?.id !== null) {
        sendJsonRpc({ jsonrpc: "2.0", id: req.id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } });
      }
    })
    .finally(() => { pending -= 1; maybeExit(); });
});

rl.on("close", () => { stdinClosed = true; maybeExit(); });
