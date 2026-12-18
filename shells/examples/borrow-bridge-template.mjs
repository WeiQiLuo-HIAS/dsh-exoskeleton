#!/usr/bin/env node
/**
 * Zero-dependency loopback borrow bridge template (`shells/examples/borrow-bridge-template.mjs`).
 * Pure Node ESM (<= 200 LOC). Expose any existing local CLI/script on the Exoskeleton borrow bus.
 */
import { existsSync, readFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MAX_BODY_BYTES = 1024 * 1024;
const isLoopbackRemote = (addr) => {
  const c = String(addr || "").trim().replace(/^::ffff:/i, "").toLowerCase();
  return c === "127.0.0.1" || c === "::1";
};

function normalizeLoopbackUrl(rawUrl) {
  const clean = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!clean) return "";
  try {
    const u = new URL(clean);
    const h = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (u.protocol !== "http:" || (h !== "127.0.0.1" && h !== "localhost" && h !== "::1")) return "";
    return u.toString().replace(/\/+$/, "");
  } catch { return ""; }
}

function requestJson(urlString, { method = "GET", body, timeoutMs = 4000 } = {}) {
  const safe = normalizeLoopbackUrl(urlString);
  if (!safe) return Promise.reject(new Error("仅允许访问本机回环 http 地址"));
  const u = new URL(safe);
  const buf = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
  const headers = {
    accept: "application/json",
    ...(buf ? { "content-type": "application/json; charset=utf-8", "content-length": String(buf.byteLength) } : {}),
  };
  return new Promise((resolveReq, rejectReq) => {
    let done = false;
    const finish = (err, val) => { if (!done) { done = true; clearTimeout(timer); err ? rejectReq(err) : resolveReq(val); } };
    const req = http.request(
      { protocol: u.protocol, hostname: u.hostname, port: u.port || 80, path: `${u.pathname}${u.search}`, method, headers },
      (res) => {
        let raw = "";
        res.setEncoding("utf8");
        res.on("data", (c) => { raw += c; });
        res.on("end", () => {
          let data = {};
          try { data = raw.trim() ? JSON.parse(raw) : {}; } catch { data = { rawText: raw }; }
          const st = res.statusCode || 0;
          st < 200 || st >= 300 ? finish(new Error(data?.error || `HTTP ${st}`)) : finish(null, data);
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); finish(new Error(`请求超时（${timeoutMs}ms）`)); }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => finish(err));
    if (buf) req.write(buf);
    req.end();
  });
}

async function discoverApiBase({ daemonApiBase, runtimeFilePath, homeDir } = {}) {
  if (daemonApiBase) {
    const safe = normalizeLoopbackUrl(daemonApiBase);
    if (!safe) throw new Error("daemonApiBase 必须是本机回环 http 地址");
    return safe;
  }
  const baseHome = homeDir || process.env.EXOSKELETON_HOME?.trim() || join(homedir(), ".exoskeleton");
  const rtFile = runtimeFilePath || process.env.EXOSKELETON_RUNTIME_FILE?.trim() || join(baseHome, "runtime.json");
  if (!existsSync(rtFile)) throw new Error(`未找到外骨骼运行信息文件：${rtFile}`);
  const info = JSON.parse(readFileSync(rtFile, "utf8"));
  const origin = normalizeLoopbackUrl(info?.origin);
  if (!origin) throw new Error("runtime.json 中的中枢地址无效");
  const health = await requestJson(`${origin}/health`, { method: "GET", timeoutMs: 800 });
  if (health?.ok !== true) throw new Error("外骨骼中枢探活失败");
  return normalizeLoopbackUrl(info?.apiBase) || `${origin}/api/workbench-v2`;
}

async function readBody(req) {
  let text = "", bytes = 0;
  for await (const chunk of req) {
    const s = typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
    if ((bytes += Buffer.byteLength(s, "utf8")) > MAX_BODY_BYTES) throw new Error("请求体过大");
    text += s;
  }
  const parsed = text.trim() ? JSON.parse(text) : {};
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("请求体必须是 JSON 对象");
  return parsed;
}

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(body));
}

function defaultHandler({ capability, action, args, task, fromHost }) {
  if (action === "ping") return { ok: true, reply: "pong", data: { capability, action, fromHost } };
  const preview = task || JSON.stringify(args || {});
  return {
    ok: true,
    reply: `示范薄桥已处理动作 ${action || "run"}（来自 ${fromHost || "unknown"}）：${preview}`,
    data: { echoed: true, capability, action: action || "run", args: args || {}, task: task || "", fromHost: fromHost || "" },
  };
}

/** Start a loopback-only RPC bridge and register it with the running Exoskeleton daemon. */
export async function startBorrowBridge(options = {}) {
  const hostId = String(options.hostId || "demo-cli-bridge").trim();
  const hostName = String(options.hostName || "本地示范工具薄桥").trim();
  const capabilityId = String(options.capabilityId || "demo.echo").trim();
  const capabilityLabel = String(options.capabilityLabel || "本地示范工具回声").trim();
  const capabilityDescription = String(options.capabilityDescription || "示范如何把本机命令行或脚本挂上外骨骼总线。").trim();
  const handler = typeof options.handler === "function" ? options.handler : defaultHandler;

  const server = http.createServer(async (req, res) => {
    if (!isLoopbackRemote(req.socket?.remoteAddress) || req.headers["x-forwarded-for"] || req.headers["x-real-ip"] || req.headers.forwarded) {
      sendJson(res, 403, { ok: false, error: "仅允许本机回环直连" });
      return;
    }
    const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    if (req.method === "GET" && pathname === "/health") { sendJson(res, 200, { ok: true, hostId, capabilityId }); return; }
    if (req.method === "POST" && pathname === "/borrow") {
      try {
        const result = await handler(await readBody(req));
        sendJson(res, 200, result && typeof result === "object" ? result : { ok: true, reply: String(result ?? "") });
      } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }
    sendJson(res, 404, { ok: false, error: "Not found" });
  });

  await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", () => ok()); });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  const endpoint = `http://127.0.0.1:${port}/borrow`;

  let apiBase = "";
  try {
    apiBase = await discoverApiBase(options);
    await requestJson(`${apiBase}/shell/register`, {
      method: "POST",
      body: {
        hostId, hostName, pid: process.pid, capabilities: ["bridge.rpc"],
        provides: [{ id: capabilityId, label: capabilityLabel, description: capabilityDescription, mode: "rpc", endpoint }],
      },
    });
  } catch (err) {
    await new Promise((r) => server.close(() => r()));
    throw err;
  }

  let stopped = false;
  const onSignal = () => { void stop().finally(() => process.exit(0)); };
  if (options.registerSignalHandlers === true) { process.once("SIGINT", onSignal); process.once("SIGTERM", onSignal); }

  async function stop() {
    if (stopped) return;
    stopped = true;
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    try { await requestJson(`${apiBase}/shell/unregister`, { method: "POST", body: { hostId }, timeoutMs: 1200 }); } catch {}
    await new Promise((r) => { server.closeIdleConnections?.(); server.closeAllConnections?.(); server.close(() => r()); });
  }
  return { hostId, hostName, capabilityId, port, endpoint, apiBase, stop };
}

const isDirectRun = () => {
  if (!process.argv[1]) return false;
  const a = resolve(process.argv[1]), b = resolve(fileURLToPath(import.meta.url));
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
};

if (isDirectRun()) {
  const argv = process.argv.slice(2);
  const flag = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : undefined; };
  startBorrowBridge({
    hostId: flag("host-id"), hostName: flag("host-name"), capabilityId: flag("capability"),
    runtimeFilePath: flag("runtime-file"), homeDir: flag("home-dir"), daemonApiBase: flag("api-base"),
    registerSignalHandlers: true,
  })
    .then((b) => console.log(`[borrow-bridge] registered ${b.hostId} (${b.capabilityId}) at ${b.endpoint}`))
    .catch((err) => { console.error("[borrow-bridge] failed:", err instanceof Error ? err.message : String(err)); process.exit(1); });
}
