/**
 * PC-Side Outbound Reverse Tunnel Client for the Unified Cloud Relay
 * (`daemon/unified-relay-client.mjs`).
 *
 * Pure Node 24 ESM, zero third-party dependencies (uses Node 24 native global `WebSocket`
 * and `node:http`).
 *
 * Key guarantees:
 * 1. Outbound-only connection to `ws(s)://<relay>/tunnel/host/:hostId` (no frpc.exe, no ssh.exe,
 *    no home public IP required).
 * 2. Strict remote provenance headers (`X-Exo-Via-Unified-Relay: 1`, `X-Exo-Via: unified-relay`,
 *    `X-Forwarded-For`) are ALWAYS forced on every forwarded request to `127.0.0.1:<localPort>`,
 *    so local `remote-tunnel.mjs` 426 plaintext guard ALWAYS fires and public traffic is never
 *    mistaken for trusted loopback.
 * 3. Two-lane concurrent execution: every `http_req` runs concurrently without serial head-of-line
 *    blocking, and priority control requests (`/safety/stop`, `/mobile/approve`, `/e2ee/ping`, or
 *    `X-Exo-Priority: high`) bypass bulk concurrency limits and jump to the front of WS replies.
 * 4. Exponential reconnect backoff (`1s -> 2s -> 5s -> 15s`) and graceful shutdown.
 */
import { randomBytes } from "node:crypto";
import http from "node:http";
import { computeWsAccept, createWsFrameParser, E2EE_STREAM_PATH, encodeWsClose, encodeWsFrame } from "./e2ee-stream.mjs";

const DEFAULT_RECONNECT_DELAYS_MS = [1000, 2000, 5000, 15000];
const DEFAULT_PING_INTERVAL_MS = 25_000;
const DEFAULT_PONG_TIMEOUT_MS = 65_000;
const DEFAULT_LOCAL_TIMEOUT_MS = 40_000;
const DEFAULT_MAX_BULK_CONCURRENCY = 6;
const DEFAULT_MAX_WS_STREAM_BYTES = 1024 * 1024;
const HOST_ID_RE = /^[a-zA-Z0-9._-]{3,64}$/;

const HOP_BY_HOP_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "proxy-connection",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

const PRIORITY_CONTROL_PATHS = new Set([
  "/api/exoskeleton/v1/e2ee/ping",
  "/api/exoskeleton/safety/stop",
  "/api/exoskeleton/safety/resume",
  "/api/exoskeleton/mobile/approve",
]);

export const ALLOWED_TUNNEL_METHODS = Object.freeze(["GET", "POST", "PUT", "DELETE", "OPTIONS"]);
const ALLOWED_TUNNEL_METHOD_SET = new Set(ALLOWED_TUNNEL_METHODS);
export const ALLOWED_TUNNEL_PATH_PREFIXES = Object.freeze([
  "/api/exoskeleton/",
  "/api/workbench-v2/",
]);

export function isAllowedTunnelMethod(method) {
  return ALLOWED_TUNNEL_METHOD_SET.has(String(method || "").toUpperCase());
}

export function isAllowedTunnelPath(rawPath) {
  if (typeof rawPath !== "string" || !rawPath.startsWith("/") || rawPath.startsWith("//")) return false;
  if (/[\0\r\n\\]|%2e|%2f|%5c/i.test(rawPath) || rawPath.includes("..")) return false;
  let parsed;
  try {
    parsed = new URL(rawPath, "http://127.0.0.1");
  } catch {
    return false;
  }
  if (parsed.origin !== "http://127.0.0.1") return false;
  return ALLOWED_TUNNEL_PATH_PREFIXES.some((prefix) => parsed.pathname.startsWith(prefix));
}

function normalizeHttpRelayUrl(rawUrl) {
  const s = String(rawUrl || "").trim().replace(/\/+$/, "");
  if (!s) throw new Error("缺少云节点地址 (relayUrl)");
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error("云节点地址格式无效");
  }
  if (u.protocol === "ws:") u.protocol = "http:";
  else if (u.protocol === "wss:") u.protocol = "https:";
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    throw new Error("云节点地址仅支持 http(s):// 或 ws(s)://");
  }
  return u.toString().replace(/\/+$/, "");
}

function toWsHostUrl(httpRelayBase, hostId) {
  const u = new URL(httpRelayBase);
  u.protocol = u.protocol === "https:" ? "wss:" : "ws:";
  const basePath = u.pathname === "/" ? "" : u.pathname.replace(/\/+$/, "");
  u.pathname = `${basePath}/tunnel/host/${encodeURIComponent(hostId)}`;
  u.search = "";
  u.hash = "";
  return u.toString();
}

function normalizeLocalTarget({ localBaseUrl, localPort }) {
  if (localBaseUrl) {
    const u = new URL(String(localBaseUrl).trim());
    if (u.protocol !== "http:") throw new Error("localBaseUrl 仅支持本机 http:// 地址");
    return { hostname: u.hostname, port: Number(u.port || 80) };
  }
  const port = Number(localPort);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("localPort 必须是 1-65535 之间的整数");
  }
  return { hostname: "127.0.0.1", port };
}

function isSafeRelativePath(rawPath) {
  return isAllowedTunnelPath(rawPath);
}

function isPriorityFrame(frame) {
  if (frame?.priority === true) return true;
  const headers = frame?.headers && typeof frame.headers === "object" ? frame.headers : {};
  const prio = String(headers["x-exo-priority"] || "").toLowerCase();
  const lane = String(headers["x-exo-lane"] || "").toLowerCase();
  if (prio === "high" || prio === "critical" || lane === "control" || lane === "priority") return true;
  let pathname = "/";
  try {
    pathname = new URL(frame?.path || "/", "http://127.0.0.1").pathname;
  } catch {
    pathname = String(frame?.path || "/").split("?")[0];
  }
  return PRIORITY_CONTROL_PATHS.has(pathname)
    || pathname.endsWith("/safety/stop")
    || pathname.endsWith("/safety/resume")
    || pathname.endsWith("/mobile/approve")
    || pathname.endsWith("/e2ee/ping");
}

function buildLocalForwardHeaders(rawHeaders, clientIp, localHostHeader) {
  const out = {};
  if (rawHeaders && typeof rawHeaders === "object") {
    for (const [k, v] of Object.entries(rawHeaders)) {
      const key = String(k || "").toLowerCase().trim();
      if (!key || HOP_BY_HOP_HEADERS.has(key)) continue;
      if (v === undefined || v === null) continue;
      out[key] = Array.isArray(v) ? v.map(String).join(", ") : String(v);
    }
  }
  out.host = localHostHeader;
  // Unforgeable remote provenance markers: NEVER treat tunnel traffic as trusted loopback!
  out["x-exo-via-unified-relay"] = "1";
  out["x-exo-via"] = "unified-relay";
  const priorXff = typeof out["x-forwarded-for"] === "string" ? out["x-forwarded-for"].trim() : "";
  out["x-forwarded-for"] = priorXff || (clientIp ? String(clientIp) : "unified-relay");
  return out;
}

function sanitizeResponseHeaders(rawHeaders = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    const key = String(k || "").toLowerCase().trim();
    if (!key || HOP_BY_HOP_HEADERS.has(key)) continue;
    if (v === undefined || v === null) continue;
    out[key] = Array.isArray(v) ? v.map(String).join(", ") : String(v);
  }
  return out;
}

function callLocalDaemon({ hostname, port, method, path, headers, bodyBuf, timeoutMs }) {
  return new Promise((resolveCall, rejectCall) => {
    const reqHeaders = { ...headers };
    if (bodyBuf.length > 0 || (method !== "GET" && method !== "HEAD")) {
      reqHeaders["content-length"] = String(bodyBuf.length);
    }
    const req = http.request(
      {
        hostname,
        port,
        path,
        method,
        headers: reqHeaders,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        res.on("end", () => {
          clearTimeout(timer);
          resolveCall({
            status: res.statusCode || 502,
            headers: sanitizeResponseHeaders(res.headers),
            bodyBuf: chunks.length > 0 ? Buffer.concat(chunks) : Buffer.alloc(0),
          });
        });
        res.on("error", (err) => {
          clearTimeout(timer);
          rejectCall(err);
        });
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      rejectCall(Object.assign(new Error("本地外骨骼响应超时"), { status: 504 }));
    }, timeoutMs);
    timer.unref?.();
    req.on("error", (err) => {
      clearTimeout(timer);
      rejectCall(err);
    });
    if (bodyBuf.length > 0) req.write(bodyBuf);
    req.end();
  });
}

export function createUnifiedRelayClient(options = {}) {
  const httpRelayUrl = normalizeHttpRelayUrl(options.relayUrl);
  const hostId = String(options.hostId || "").trim();
  if (!HOST_ID_RE.test(hostId)) throw new Error("hostId 格式无效（3-64 位字母数字点横杠下划线）");
  const hostToken = String(options.hostToken || "").trim();
  if (hostToken.length < 16) throw new Error("hostToken 至少需要 16 位");

  const localTarget = normalizeLocalTarget({
    localBaseUrl: options.localBaseUrl,
    localPort: options.localPort,
  });
  const wsUrl = toWsHostUrl(httpRelayUrl, hostId);
  const publicBaseUrl = `${httpRelayUrl}/tunnel/call/${encodeURIComponent(hostId)}`;
  const reconnectDelaysMs = Array.isArray(options.reconnectDelaysMs) && options.reconnectDelaysMs.length > 0
    ? options.reconnectDelaysMs.map((n) => Math.max(20, Number(n) || 1000))
    : DEFAULT_RECONNECT_DELAYS_MS;
  const pingIntervalMs = Number(options.pingIntervalMs) > 0 ? Number(options.pingIntervalMs) : DEFAULT_PING_INTERVAL_MS;
  const pongTimeoutMs = Number(options.pongTimeoutMs) > 0
    ? Math.max(20, Number(options.pongTimeoutMs))
    : Math.max(DEFAULT_PONG_TIMEOUT_MS, pingIntervalMs * 2 + 5_000);
  const localTimeoutMs = Number(options.requestTimeoutMs) > 0 ? Number(options.requestTimeoutMs) : DEFAULT_LOCAL_TIMEOUT_MS;
  const maxBulkConcurrency = Number(options.maxBulkConcurrency) > 0 ? Number(options.maxBulkConcurrency) : DEFAULT_MAX_BULK_CONCURRENCY;
  const WebSocketCtor = options.WebSocketImpl || globalThis.WebSocket;
  if (typeof WebSocketCtor !== "function") {
    throw new Error("当前 Node 运行时缺少原生 WebSocket 支持（需要 Node 24+）");
  }
  const onStatus = typeof options.onStatus === "function" ? options.onStatus : null;
  const onRequest = typeof options.onRequest === "function" ? options.onRequest : null;

  let ws = null;
  let running = false;
  let connected = false;
  let stopping = false;
  let reconnectAttempt = 0;
  let reconnectTimer = null;
  let pingTimer = null;
  let pongTimer = null;
  let lastPongAtMs = 0;
  let heartbeatTimeouts = 0;
  let lastError = "";
  let connectedAt = "";
  let requestsHandled = 0;
  let priorityRequestsHandled = 0;
  const localWsStreams = new Map(); // streamId -> { req, socket, closed }

  // Bulk concurrency limiter (priority requests bypass this completely)
  let bulkInFlight = 0;
  const bulkWaiters = [];

  // Outbound reply queue: priority frames always flush before bulk frames
  const highOutQueue = [];
  const bulkOutQueue = [];
  let flushScheduled = false;

  const connectedWaiters = new Set();

  function notifyStatus(state) {
    onStatus?.({
      state,
      running,
      connected,
      hostId,
      relayUrl: httpRelayUrl,
      publicBaseUrl,
      reconnectAttempt,
      lastError,
      connectedAt,
    });
  }

  function resolveConnectedWaiters(err = null) {
    for (const w of [...connectedWaiters]) {
      connectedWaiters.delete(w);
      clearTimeout(w.timer);
      if (err) w.reject(err);
      else w.resolve();
    }
  }

  function flushOutQueues() {
    flushScheduled = false;
    if (!ws || ws.readyState !== WebSocketCtor.OPEN) return;
    while (highOutQueue.length > 0 || bulkOutQueue.length > 0) {
      const next = highOutQueue.length > 0 ? highOutQueue.shift() : bulkOutQueue.shift();
      try {
        ws.send(next);
      } catch {
        break;
      }
    }
  }

  function sendFrame(obj, { priority = false } = {}) {
    if (!ws || ws.readyState !== WebSocketCtor.OPEN) return false;
    const raw = JSON.stringify(obj);
    if (priority) highOutQueue.push(raw);
    else bulkOutQueue.push(raw);
    if (!flushScheduled) {
      flushScheduled = true;
      queueMicrotask(flushOutQueues);
    }
    return true;
  }

  function acquireBulkSlot() {
    if (bulkInFlight < maxBulkConcurrency) {
      bulkInFlight += 1;
      return Promise.resolve(releaseBulkSlot);
    }
    return new Promise((resolveSlot) => {
      bulkWaiters.push(() => {
        bulkInFlight += 1;
        resolveSlot(releaseBulkSlot);
      });
    });
  }

  function releaseBulkSlot() {
    bulkInFlight = Math.max(0, bulkInFlight - 1);
    const next = bulkWaiters.shift();
    if (next) next();
  }

  async function handleIncomingHttpReq(frame) {
    const reqId = String(frame.reqId || "").trim();
    if (!reqId) return;
    const priority = isPriorityFrame(frame);
    const path = String(frame.path || "/");

    const method = String(frame.method || "GET").toUpperCase();
    if (!isAllowedTunnelMethod(method)) {
      sendFrame({
        type: "http_res",
        reqId,
        status: 405,
        headers: { "content-type": "application/json; charset=utf-8", allow: ALLOWED_TUNNEL_METHODS.join(", ") },
        bodyB64: Buffer.from(JSON.stringify({
          ok: false,
          code: "TUNNEL_METHOD_NOT_ALLOWED",
          error: `本地隧道客户端拒绝方法 ${method}`,
        }), "utf8").toString("base64"),
      }, { priority });
      return;
    }

    if (!isSafeRelativePath(path)) {
      sendFrame({
        type: "http_res",
        reqId,
        status: 403,
        headers: { "content-type": "application/json; charset=utf-8" },
        bodyB64: Buffer.from(JSON.stringify({
          ok: false,
          code: "TUNNEL_PATH_FORBIDDEN",
          error: "本地隧道客户端仅允许访问 /api/exoskeleton/ 与 /api/workbench-v2/ 路径",
        }), "utf8").toString("base64"),
      }, { priority });
      return;
    }

    let release = null;
    if (!priority) {
      release = await acquireBulkSlot();
    }
    try {
      const bodyBuf = typeof frame.bodyB64 === "string" && frame.bodyB64.length > 0
        ? Buffer.from(frame.bodyB64, "base64")
        : Buffer.alloc(0);
      const localHostHeader = `${localTarget.hostname}:${localTarget.port}`;
      const forwardHeaders = buildLocalForwardHeaders(frame.headers, frame.clientIp, localHostHeader);
      onRequest?.({ reqId, method, path, priority });

      const resp = await callLocalDaemon({
        hostname: localTarget.hostname,
        port: localTarget.port,
        method,
        path,
        headers: forwardHeaders,
        bodyBuf,
        timeoutMs: localTimeoutMs,
      });

      requestsHandled += 1;
      if (priority) priorityRequestsHandled += 1;

      sendFrame({
        type: "http_res",
        reqId,
        status: resp.status,
        headers: resp.headers,
        bodyB64: resp.bodyBuf.length > 0 ? resp.bodyBuf.toString("base64") : "",
      }, { priority });
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 502;
      const errBody = JSON.stringify({
        ok: false,
        error: `本地外骨骼转发失败：${err instanceof Error ? err.message : String(err)}`,
      });
      sendFrame({
        type: "http_res",
        reqId,
        status,
        headers: { "content-type": "application/json; charset=utf-8" },
        bodyB64: Buffer.from(errBody, "utf8").toString("base64"),
      }, { priority });
    } finally {
      if (release) release();
    }
  }

  function closeLocalWsStream(streamId, { notifyRelay = false, code = 1000, reason = "" } = {}) {
    const entry = localWsStreams.get(streamId);
    if (!entry) return;
    localWsStreams.delete(streamId);
    if (entry.closed) return;
    entry.closed = true;
    if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
    if (entry.socket) {
      try {
        if (!entry.socket.destroyed) entry.socket.write(encodeWsClose(code, reason, { mask: true }));
      } catch {}
      try { entry.socket.end(); } catch {}
      try { entry.socket.destroy(); } catch {}
    } else if (entry.req) {
      try { entry.req.destroy(); } catch {}
    }
    if (notifyRelay) {
      sendFrame({ type: "ws_close", streamId, code, reason }, { priority: true });
    }
  }

  function closeAllLocalWsStreams(code = 1001, reason = "tunnel_disconnected") {
    for (const streamId of [...localWsStreams.keys()]) {
      closeLocalWsStream(streamId, { notifyRelay: false, code, reason });
    }
  }

  function handleIncomingWsOpen(frame) {
    const streamId = String(frame.streamId || "").trim();
    if (!streamId) return;
    const rawPath = String(frame.path || "/");
    let pathname = "/";
    try { pathname = new URL(rawPath, "http://127.0.0.1").pathname; } catch { pathname = ""; }
    if (!isSafeRelativePath(rawPath) || pathname !== E2EE_STREAM_PATH) {
      sendFrame({
        type: "ws_open_err",
        streamId,
        status: 403,
        error: "本地隧道客户端仅允许升级 /api/exoskeleton/v1/e2ee/stream 通道",
      }, { priority: true });
      return;
    }

    closeLocalWsStream(streamId, { notifyRelay: false, code: 1000, reason: "replaced" });
    const localHostHeader = `${localTarget.hostname}:${localTarget.port}`;
    const wsKey = randomBytes(16).toString("base64");
    const forwardHeaders = buildLocalForwardHeaders(frame.headers, frame.clientIp, localHostHeader);
    forwardHeaders.upgrade = "websocket";
    forwardHeaders.connection = "Upgrade";
    forwardHeaders["sec-websocket-version"] = "13";
    forwardHeaders["sec-websocket-key"] = wsKey;

    const entry = { req: null, socket: null, closed: false, timer: null };
    localWsStreams.set(streamId, entry);

    const req = http.request({
      hostname: localTarget.hostname,
      port: localTarget.port,
      path: rawPath,
      method: "GET",
      headers: forwardHeaders,
    });
    entry.req = req;

    const failOpen = (status, error) => {
      if (entry.closed) return;
      entry.closed = true;
      localWsStreams.delete(streamId);
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
      try { req.destroy(); } catch {}
      sendFrame({ type: "ws_open_err", streamId, status, error }, { priority: true });
    };

    entry.timer = setTimeout(() => {
      failOpen(504, "本地实时流握手超时");
    }, Math.min(15_000, localTimeoutMs));
    entry.timer.unref?.();

    req.on("error", (err) => {
      failOpen(502, `本地实时流连接失败：${err instanceof Error ? err.message : String(err)}`);
    });

    req.on("response", (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8").trim();
        failOpen(res.statusCode || 502, text || `本地实时流拒绝升级（HTTP ${res.statusCode || 502}）`);
      });
      res.on("error", () => failOpen(res.statusCode || 502, "本地实时流握手响应异常"));
    });

    req.on("upgrade", (res, localSocket, head) => {
      if (entry.closed) {
        try { localSocket.destroy(); } catch {}
        return;
      }
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
      const expectedAccept = computeWsAccept(wsKey);
      const gotAccept = String(res.headers["sec-websocket-accept"] || "").trim();
      if (gotAccept !== expectedAccept) {
        try { localSocket.destroy(); } catch {}
        failOpen(502, "本地实时流 WebSocket Accept 校验失败");
        return;
      }

      entry.socket = localSocket;
      localSocket.setNoDelay?.(true);
      sendFrame({ type: "ws_open_ok", streamId }, { priority: true });

      const parser = createWsFrameParser({
        maxFrameBytes: DEFAULT_MAX_WS_STREAM_BYTES,
        requireMask: false,
        onProtocolError(code, reason) {
          closeLocalWsStream(streamId, { notifyRelay: true, code, reason });
        },
        onFrame({ opcode, payload }) {
          if (entry.closed) return;
          if (opcode === 0x8) {
            let code = 1000;
            let reason = "";
            if (payload.length >= 2) {
              code = payload.readUInt16BE(0);
              reason = payload.subarray(2).toString("utf8");
            }
            closeLocalWsStream(streamId, { notifyRelay: true, code, reason });
            return;
          }
          if (opcode === 0x9) {
            try {
              if (!localSocket.destroyed) localSocket.write(encodeWsFrame(0xA, payload, { mask: true }));
            } catch {}
            return;
          }
          if (opcode === 0xA) return;
          if (opcode === 0x1 || opcode === 0x2) {
            sendFrame({
              type: "ws_frame",
              streamId,
              opcode,
              payloadB64: payload.length > 0 ? payload.toString("base64") : "",
            }, { priority: true });
          }
        },
      });

      localSocket.on("data", (chunk) => { if (!entry.closed) parser(chunk); });
      localSocket.on("close", () => closeLocalWsStream(streamId, { notifyRelay: true, code: 1000, reason: "local_closed" }));
      localSocket.on("end", () => closeLocalWsStream(streamId, { notifyRelay: true, code: 1000, reason: "local_ended" }));
      localSocket.on("error", () => closeLocalWsStream(streamId, { notifyRelay: true, code: 1006, reason: "local_error" }));
      if (head && head.length > 0) parser(head);
    });

    req.end();
  }

  function handleIncomingWsFrame(frame) {
    const streamId = String(frame.streamId || "").trim();
    const entry = localWsStreams.get(streamId);
    if (!entry || entry.closed || !entry.socket || entry.socket.destroyed) {
      if (streamId) {
        sendFrame({ type: "ws_close", streamId, code: 1001, reason: "unknown_stream" }, { priority: true });
      }
      return;
    }
    const opcode = Number(frame.opcode);
    if (opcode !== 0x1 && opcode !== 0x2) return;
    const payload = typeof frame.payloadB64 === "string" && frame.payloadB64.length > 0
      ? Buffer.from(frame.payloadB64, "base64")
      : Buffer.alloc(0);
    try {
      entry.socket.write(encodeWsFrame(opcode, payload, { mask: true }));
    } catch {
      closeLocalWsStream(streamId, { notifyRelay: true, code: 1006, reason: "local_write_failed" });
    }
  }

  function clearTimers() {
    if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
  }

  function clearHeartbeatTimers() {
    if (pingTimer) { clearInterval(pingTimer); pingTimer = null; }
    if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
  }

  function handleHeartbeatTimeout(socket) {
    if (ws !== socket || stopping || !running) return;
    heartbeatTimeouts += 1;
    lastError = `云节点心跳超时（>${pongTimeoutMs}ms 未收到 pong），正在自动重连`;
    ws = null;
    connected = false;
    clearHeartbeatTimers();
    closeAllLocalWsStreams(1001, "heartbeat_timeout");
    try { socket.terminate?.(); } catch {}
    try { socket.close(4000, "heartbeat_timeout"); } catch {}
    scheduleReconnect();
  }

  function scheduleReconnect() {
    if (stopping || !running) return;
    if (reconnectTimer) return;
    const delay = reconnectDelaysMs[Math.min(reconnectAttempt, reconnectDelaysMs.length - 1)];
    reconnectAttempt += 1;
    notifyStatus("reconnecting");
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!stopping && running) connectOnce();
    }, delay);
    reconnectTimer.unref?.();
  }

  function connectOnce() {
    if (stopping || !running) return;
    if (ws) {
      try { ws.close(); } catch {}
      ws = null;
    }

    let socket;
    try {
      socket = new WebSocketCtor(wsUrl, {
        headers: {
          Authorization: `Bearer ${hostToken}`,
          "X-Relay-Host-Token": hostToken,
        },
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      scheduleReconnect();
      return;
    }

    ws = socket;

    socket.addEventListener("open", () => {
      if (ws !== socket) return;
      connected = true;
      lastError = "";
      reconnectAttempt = 0;
      connectedAt = new Date().toISOString();
      lastPongAtMs = Date.now();
      highOutQueue.length = 0;
      bulkOutQueue.length = 0;

      clearHeartbeatTimers();
      pingTimer = setInterval(() => {
        if (ws !== socket || stopping || !running) return;
        const elapsed = Date.now() - lastPongAtMs;
        if (elapsed >= pongTimeoutMs) {
          handleHeartbeatTimeout(socket);
          return;
        }
        if (socket.readyState === WebSocketCtor.OPEN) {
          sendFrame({ type: "ping", ts: Date.now() }, { priority: true });
          if (!pongTimer) {
            const remainMs = Math.max(10, pongTimeoutMs - elapsed);
            pongTimer = setTimeout(() => {
              pongTimer = null;
              if (ws === socket && !stopping && running && Date.now() - lastPongAtMs >= pongTimeoutMs) {
                handleHeartbeatTimeout(socket);
              }
            }, remainMs);
            pongTimer.unref?.();
          }
        }
      }, pingIntervalMs);
      pingTimer.unref?.();

      notifyStatus("connected");
      resolveConnectedWaiters();
    });

    socket.addEventListener("message", (event) => {
      if (ws !== socket) return;
      lastPongAtMs = Date.now();
      if (pongTimer) { clearTimeout(pongTimer); pongTimer = null; }
      const raw = typeof event.data === "string"
        ? event.data
        : Buffer.isBuffer(event.data)
          ? event.data.toString("utf8")
          : event.data instanceof ArrayBuffer
            ? Buffer.from(event.data).toString("utf8")
            : String(event.data || "");
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "http_req") {
        // Non-blocking concurrent dispatch — never await sequentially!
        void handleIncomingHttpReq(msg);
      } else if (msg.type === "ws_open") {
        handleIncomingWsOpen(msg);
      } else if (msg.type === "ws_frame") {
        handleIncomingWsFrame(msg);
      } else if (msg.type === "ws_close") {
        const sid = String(msg.streamId || "").trim();
        if (sid) closeLocalWsStream(sid, { notifyRelay: false, code: Number(msg.code) || 1000, reason: String(msg.reason || "") });
      } else if (msg.type === "ping") {
        sendFrame({ type: "pong", ts: Date.now() }, { priority: true });
      } else if (msg.type === "pong") {
        lastPongAtMs = Date.now();
      }
    });

    socket.addEventListener("error", (event) => {
      if (ws !== socket) return;
      lastError = event?.message || event?.error?.message || "云节点连接发生错误";
    });

    socket.addEventListener("close", (event) => {
      if (ws !== socket) return;
      ws = null;
      connected = false;
      clearHeartbeatTimers();
      closeAllLocalWsStreams(1001, "tunnel_closed");
      const code = Number(event?.code || 0);
      if (code === 4001 || code === 4003) {
        lastError = `主机令牌认证被拒绝（关闭码 ${code}）`;
        running = false;
        notifyStatus("auth_failed");
        resolveConnectedWaiters(new Error(lastError));
        return;
      }
      if (!stopping && running) {
        scheduleReconnect();
      } else {
        notifyStatus("stopped");
      }
    });
  }

  return {
    hostId,
    relayUrl: httpRelayUrl,
    wsUrl,
    publicBaseUrl,
    start() {
      if (running) return;
      stopping = false;
      running = true;
      reconnectAttempt = 0;
      notifyStatus("connecting");
      connectOnce();
    },
    waitUntilConnected(timeoutMs = 10_000) {
      if (connected) return Promise.resolve();
      return new Promise((resolveWait, rejectWait) => {
        const entry = {
          resolve: resolveWait,
          reject: rejectWait,
          timer: setTimeout(() => {
            connectedWaiters.delete(entry);
            rejectWait(new Error(`连接云节点超时（${timeoutMs}ms）${lastError ? `：${lastError}` : ""}`));
          }, timeoutMs),
        };
        entry.timer.unref?.();
        connectedWaiters.add(entry);
      });
    },
    async stop() {
      stopping = true;
      running = false;
      connected = false;
      clearTimers();
      closeAllLocalWsStreams(1001, "client_shutdown");
      resolveConnectedWaiters(new Error("客户端已停止"));
      const cur = ws;
      ws = null;
      if (cur) {
        await new Promise((done) => {
          const t = setTimeout(done, 400);
          t.unref?.();
          try {
            cur.addEventListener("close", () => { clearTimeout(t); done(); }, { once: true });
            cur.close(1000, "client_shutdown");
          } catch {
            clearTimeout(t);
            done();
          }
        });
      }
      notifyStatus("stopped");
    },
    status() {
      return {
        running,
        connected,
        hostId,
        relayUrl: httpRelayUrl,
        wsUrl,
        publicBaseUrl,
        connectedAt,
        lastPongAt: lastPongAtMs > 0 ? new Date(lastPongAtMs).toISOString() : "",
        pongTimeoutMs,
        heartbeatTimeouts,
        reconnectAttempt,
        lastError,
        requestsHandled,
        priorityRequestsHandled,
        activeWsStreams: localWsStreams.size,
      };
    },
  };
}
