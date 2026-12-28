#!/usr/bin/env node
/**
 * Single-Port Dual-Channel Zero-Dependency Unified Cloud Relay Server
 * (`scripts/unified-relay-server.mjs`).
 *
 * Pure Node 24 ESM, zero third-party npm dependencies (`node:http`, `node:crypto`, `node:sqlite`).
 * One port (80 / 443 / custom), two strictly isolated zero-knowledge channels:
 *   1. Personal PC <-> Mobile 5G Encrypted Reverse Tunnel:
 *      - Outbound host registration: `WS /tunnel/host/:hostId` (plus HTTP long-poll fallback
 *        `POST /tunnel/host/:hostId/poll` & `/reply` for proxies that strip WebSocket upgrades).
 *      - Mobile invocation: `ALL /tunnel/call/:hostId/*` (verbatim header/body passthrough,
 *        zero decryption, two-lane scheduling so priority control/stop calls bypass bulk payloads).
 *   2. Multi-Person E2EE Swarm Relay:
 *      - 100% compatible with `scripts/swarm-relay-server.mjs` (`/api/swarm/rooms`,
 *        `/api/swarm/events`, `/api/swarm/stream`) for v1 clients.
 *      - True Zero-Knowledge v2 envelope mode: stores only opaque `(roomId, seq, eventId, cipher)`
 *        so sender names, kinds, and `@mentions` never touch SQLite in plaintext.
 */
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { openSwarmRelayStore } from "./swarm-relay-server.mjs";

export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
export const UNIFIED_RELAY_SERVICE = "exo-unified-relay";
export const UNIFIED_RELAY_VERSION = 2;

const DEFAULT_MAX_TUNNEL_BODY_BYTES = 25 * 1024 * 1024; // 25 MiB (images / PDFs / APK chunks)
const DEFAULT_MAX_WS_FRAME_BYTES = 40 * 1024 * 1024; // Accommodates 25 MiB base64 JSON envelope
const DEFAULT_MAX_SWARM_BODY_BYTES = 256 * 1024;
const DEFAULT_TUNNEL_TIMEOUT_MS = 45_000;
const DEFAULT_WS_PING_INTERVAL_MS = 25_000;
const DEFAULT_WS_PONG_TIMEOUT_MS = 65_000;
const DEFAULT_POLL_WAIT_MS = 25_000;
const DEFAULT_MAX_BULK_CONCURRENCY = 6;
const DEFAULT_WS_STREAM_OPEN_TIMEOUT_MS = 12_000;
const ALLOWED_TUNNEL_WS_STREAM_PATH = "/api/exoskeleton/v1/e2ee/stream";
const MAX_EVENTS_PER_ROOM = 10_000;

const HOST_ID_RE = /^[a-zA-Z0-9._-]{3,64}$/;
const ROOM_ID_RE = /^[a-zA-Z0-9._-]{4,64}$/;
const EVENT_ID_RE = /^[a-zA-Z0-9._:-]{4,128}$/;

const ALLOWED_V1_KINDS = new Set([
  "chat",
  "ai_reply",
  "member",
  "task",
  "pr",
  "review",
  "stop",
]);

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

/**
 * Strictly validate an inner tunnel path before forwarding across the relay.
 * Allows only `/api/exoskeleton/*` and `/api/workbench-v2/*`; rejects traversal (`..`, `%2e`, `%2f`, `%5c`)
 * and arbitrary local paths like `/` or `/api/internal`.
 */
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
  const pathname = parsed.pathname;
  return ALLOWED_TUNNEL_PATH_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

function sha256Hex(v) {
  return createHash("sha256").update(String(v || ""), "utf8").digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length || !a.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, "utf8"), Buffer.from(b, "utf8"));
  } catch {
    return false;
  }
}

function cleanStr(v, max = 160) {
  if (typeof v !== "string") return "";
  return v.trim().replace(/[\0-\x08\x0b\x0c\x0e-\x1f\x7f]/g, "").slice(0, max);
}

function headerStr(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const raw = headers[name.toLowerCase()];
  if (Array.isArray(raw)) return String(raw[0] || "").trim();
  return typeof raw === "string" ? raw.trim() : "";
}

function extractToken(req, altHeaders = []) {
  const auth = headerStr(req.headers, "authorization");
  if (/^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, "").trim();
  for (const h of altHeaders) {
    const val = headerStr(req.headers, h);
    if (val) return val;
  }
  return "";
}

function sendJson(res, status, data) {
  if (!res || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(data), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.length),
    "cache-control": "no-store",
  });
  res.end(body);
}

function readBuffer(req, limit) {
  return new Promise((resolveBuf, rejectBuf) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      rejectBuf(Object.assign(new Error(message), { status }));
    };
    req.on("data", (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total > limit) {
        req.resume?.();
        fail(413, `请求体超过上限（${Math.round(limit / (1024 * 1024))}MB）`);
        return;
      }
      chunks.push(buf);
    });
    req.on("error", () => fail(400, "读取请求失败"));
    req.on("end", () => {
      if (settled) return;
      settled = true;
      resolveBuf(total > 0 ? Buffer.concat(chunks, total) : Buffer.alloc(0));
    });
  });
}

async function readJson(req, limit = DEFAULT_MAX_SWARM_BODY_BYTES) {
  const buf = await readBuffer(req, limit);
  const raw = buf.toString("utf8").trim();
  let obj;
  try {
    obj = raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error("JSON 格式无效"), { status: 400 });
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
    throw Object.assign(new Error("需要 JSON 对象"), { status: 400 });
  }
  return obj;
}

export function isPriorityControlRequest(innerPath, headers = {}) {
  const prio = headerStr(headers, "x-exo-priority").toLowerCase();
  const lane = headerStr(headers, "x-exo-lane").toLowerCase();
  if (prio === "high" || prio === "critical" || lane === "control" || lane === "priority") return true;
  let pathname = "/";
  try {
    pathname = new URL(innerPath || "/", "http://127.0.0.1").pathname;
  } catch {
    pathname = String(innerPath || "/").split("?")[0];
  }
  if (PRIORITY_CONTROL_PATHS.has(pathname)) return true;
  return pathname.endsWith("/safety/stop")
    || pathname.endsWith("/safety/resume")
    || pathname.endsWith("/mobile/approve")
    || pathname.endsWith("/e2ee/ping");
}

function sanitizeForwardedHeaders(rawHeaders = {}) {
  const out = {};
  for (const [k, v] of Object.entries(rawHeaders)) {
    const key = String(k || "").toLowerCase().trim();
    if (!key || HOP_BY_HOP_HEADERS.has(key)) continue;
    if (v === undefined || v === null) continue;
    out[key] = Array.isArray(v) ? v.map((item) => String(item)).join(", ") : String(v);
  }
  return out;
}

function writeHttpReject(socket, status, reason, bodyObj) {
  const body = Buffer.from(JSON.stringify(bodyObj), "utf8");
  const head = [
    `HTTP/1.1 ${status} ${reason}`,
    "Content-Type: application/json; charset=utf-8",
    `Content-Length: ${body.length}`,
    "Connection: close",
    "",
    "",
  ].join("\r\n");
  try {
    socket.write(head);
    socket.end(body);
  } catch {
    try { socket.destroy(); } catch {}
  }
}

// ==================== 1. Zero-Dependency RFC 6455 Codec ====================

export function computeWsAccept(secWebsocketKey) {
  return createHash("sha1").update(`${String(secWebsocketKey || "").trim()}${WS_GUID}`, "utf8").digest("base64");
}

export function encodeWsFrame(opcode, payloadBuf = Buffer.alloc(0), { fin = true } = {}) {
  const data = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), "utf8");
  const len = data.length;
  const b0 = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  let header;
  if (len <= 125) {
    header = Buffer.from([b0, len]);
  } else if (len <= 65535) {
    header = Buffer.allocUnsafe(4);
    header[0] = b0;
    header[1] = 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = b0;
    header[1] = 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([header, data]);
}

export function encodeWsClose(code = 1000, reason = "") {
  const reasonBuf = Buffer.from(String(reason || "").slice(0, 120), "utf8");
  const body = Buffer.allocUnsafe(2 + reasonBuf.length);
  body.writeUInt16BE(code, 0);
  reasonBuf.copy(body, 2);
  return encodeWsFrame(0x8, body);
}

export function createWsFrameParser({
  maxFrameBytes = DEFAULT_MAX_WS_FRAME_BYTES,
  requireMask = true,
  onFrame,
  onProtocolError,
}) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];
  let fragBytes = 0;

  function fail(code, reason) {
    buf = Buffer.alloc(0);
    fragOpcode = 0;
    fragChunks = [];
    fragBytes = 0;
    onProtocolError?.(code, reason);
  }

  return function feed(chunk) {
    if (!chunk || chunk.length === 0) return;
    buf = buf.length === 0 ? Buffer.from(chunk) : Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0];
      const b1 = buf[1];
      if ((b0 & 0x70) !== 0) { fail(1002, "unexpected_rsv_bits"); return; }
      const fin = (b0 & 0x80) !== 0;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      if (requireMask && !masked) { fail(1002, "client_frame_must_be_masked"); return; }
      if (!requireMask && masked) { fail(1002, "server_frame_must_not_be_masked"); return; }

      let offset = 2;
      let payloadLen = b1 & 0x7f;
      if (payloadLen === 126) {
        if (buf.length < 4) return;
        payloadLen = buf.readUInt16BE(2);
        offset = 4;
      } else if (payloadLen === 127) {
        if (buf.length < 10) return;
        const bigLen = buf.readBigUInt64BE(2);
        if (bigLen > BigInt(maxFrameBytes)) { fail(1009, "frame_too_large"); return; }
        payloadLen = Number(bigLen);
        offset = 10;
      }
      if (payloadLen > maxFrameBytes) { fail(1009, "frame_too_large"); return; }
      const isControl = (opcode & 0x08) !== 0;
      if (isControl && (!fin || payloadLen > 125)) { fail(1002, "invalid_control_frame"); return; }

      const totalNeeded = offset + (masked ? 4 : 0) + payloadLen;
      if (buf.length < totalNeeded) return;

      let payload;
      if (masked) {
        const maskKey = buf.subarray(offset, offset + 4);
        const raw = buf.subarray(offset + 4, totalNeeded);
        payload = Buffer.allocUnsafe(payloadLen);
        for (let i = 0; i < payloadLen; i += 1) payload[i] = raw[i] ^ maskKey[i & 3];
      } else {
        payload = Buffer.from(buf.subarray(offset, totalNeeded));
      }
      buf = buf.subarray(totalNeeded);

      if (isControl) { onFrame({ opcode, payload }); continue; }
      if (opcode === 0x0) {
        if (!fragOpcode) { fail(1002, "unexpected_continuation"); return; }
        fragBytes += payload.length;
        if (fragBytes > maxFrameBytes) { fail(1009, "message_too_large"); return; }
        fragChunks.push(payload);
        if (fin) {
          const full = Buffer.concat(fragChunks);
          const op = fragOpcode;
          fragOpcode = 0;
          fragChunks = [];
          fragBytes = 0;
          onFrame({ opcode: op, payload: full });
        }
      } else if (opcode === 0x1 || opcode === 0x2) {
        if (fragOpcode) { fail(1002, "interleaved_data_frame"); return; }
        if (fin) { onFrame({ opcode, payload }); }
        else { fragOpcode = opcode; fragChunks = [payload]; fragBytes = payload.length; }
      } else {
        fail(1002, "unsupported_opcode");
        return;
      }
    }
  };
}

// ==================== 2. Swarm Store (v1 Compatible + True Zero-Knowledge v2) ====================

export function openUnifiedSwarmStore(dbPath) {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
    // Keep 100% schema parity with scripts/swarm-relay-server.mjs
    const bootstrap = openSwarmRelayStore(dbPath);
    bootstrap.close();
  }
  const db = new DatabaseSync(dbPath);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    CREATE TABLE IF NOT EXISTS rooms (
      room_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      room_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS events (
      room_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      event_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_kind TEXT NOT NULL,
      mentions_json TEXT NOT NULL,
      cipher_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (room_id, seq),
      UNIQUE (room_id, event_id)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS host_bindings (
      host_id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL,
      bound_at TEXT NOT NULL
    ) STRICT;
  `);

  const cols = db.prepare("PRAGMA table_info(events)").all().map((c) => c.name);
  if (!cols.includes("envelope_version")) {
    db.exec("ALTER TABLE events ADD COLUMN envelope_version INTEGER NOT NULL DEFAULT 1");
  }

  const stmtListHostBindings = db.prepare("SELECT host_id, token_hash FROM host_bindings");
  const stmtUpsertHostBinding = db.prepare("INSERT OR IGNORE INTO host_bindings (host_id, token_hash, bound_at) VALUES (?, ?, ?)");
  const stmtGetRoom = db.prepare("SELECT room_id, token_hash, room_name, created_at FROM rooms WHERE room_id = ?");
  const stmtCreateRoom = db.prepare("INSERT INTO rooms (room_id, token_hash, room_name, created_at) VALUES (?, ?, ?, ?)");
  const stmtFindEvent = db.prepare("SELECT * FROM events WHERE room_id = ? AND event_id = ?");
  const stmtMaxSeq = db.prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events WHERE room_id = ?");
  const stmtListEvents = db.prepare("SELECT * FROM events WHERE room_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?");
  const stmtInsertEvent = db.prepare(`
    INSERT INTO events (
      room_id, seq, event_id, kind, sender_id, sender_name, sender_kind,
      mentions_json, cipher_json, created_at, envelope_version
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  function hydrateRow(row) {
    if (!row) return null;
    const envelopeVersion = Number(row.envelope_version || 1);
    const cipher = JSON.parse(row.cipher_json);
    if (envelopeVersion >= 2 || row.kind === "opaque") {
      return {
        roomId: row.room_id,
        seq: row.seq,
        eventId: row.event_id,
        envelopeVersion: 2,
        opaque: true,
        cipher,
        at: row.created_at,
      };
    }
    return {
      roomId: row.room_id,
      seq: row.seq,
      eventId: row.event_id,
      envelopeVersion: 1,
      kind: row.kind,
      senderId: row.sender_id,
      senderName: row.sender_name,
      senderKind: row.sender_kind,
      mentions: JSON.parse(row.mentions_json),
      cipher,
      at: row.created_at,
    };
  }

  function ensureRoom({ roomId, roomToken, roomName = "" }) {
    if (!ROOM_ID_RE.test(roomId)) throw Object.assign(new Error("房间号格式无效"), { status: 400 });
    const cleanToken = cleanStr(roomToken, 256);
    if (cleanToken.length < 16) throw Object.assign(new Error("房间口令至少 16 位"), { status: 400 });
    const tokenHash = sha256Hex(cleanToken);
    const existing = stmtGetRoom.get(roomId);
    if (existing) {
      if (!safeEqualHex(existing.token_hash, tokenHash)) {
        throw Object.assign(new Error("房间口令不正确或该房间号已被占用"), { status: 403 });
      }
      return { roomId: existing.room_id, roomName: existing.room_name, createdAt: existing.created_at, created: false };
    }
    const createdAt = new Date().toISOString();
    const safeName = cleanStr(roomName, 120) || roomId;
    stmtCreateRoom.run(roomId, tokenHash, safeName, createdAt);
    return { roomId, roomName: safeName, createdAt, created: true };
  }

  function authorizeRoom(roomId, roomToken) {
    if (!ROOM_ID_RE.test(roomId)) throw Object.assign(new Error("房间号格式无效"), { status: 400 });
    const existing = stmtGetRoom.get(roomId);
    if (!existing) throw Object.assign(new Error("房间不存在，请核对邀请链接"), { status: 404 });
    if (!safeEqualHex(existing.token_hash, sha256Hex(cleanStr(roomToken, 256)))) {
      throw Object.assign(new Error("房间口令无效"), { status: 403 });
    }
    return existing;
  }

  function appendEvent(roomId, roomToken, payload) {
    authorizeRoom(roomId, roomToken);
    const eventId = cleanStr(payload?.eventId, 128);
    if (!EVENT_ID_RE.test(eventId)) throw Object.assign(new Error("缺少有效 eventId"), { status: 400 });

    const cipher = payload?.cipher;
    const cipherVer = Number(cipher?.v || 1);
    if (!cipher || typeof cipher !== "object" || Array.isArray(cipher) || (cipherVer !== 1 && cipherVer !== 2) || !cipher.iv || !cipher.ct) {
      throw Object.assign(new Error("缺少有效的端到端加密信封 (cipher)"), { status: 400 });
    }

    const isV2 = payload?.envelopeVersion === 2
      || payload?.v === 2
      || payload?.opaque === true
      || cipherVer === 2
      || (!payload?.kind && !payload?.senderId);

    let kind = "opaque";
    let senderId = "opaque";
    let senderName = "";
    let senderKind = "opaque";
    let mentions = [];
    let envelopeVersion = 2;

    if (!isV2) {
      envelopeVersion = 1;
      kind = cleanStr(payload?.kind, 32);
      if (!ALLOWED_V1_KINDS.has(kind)) throw Object.assign(new Error(`不支持的事件类型: ${kind}`), { status: 400 });
      senderId = cleanStr(payload?.senderId, 80);
      if (!senderId) throw Object.assign(new Error("缺少 senderId"), { status: 400 });
      senderName = cleanStr(payload?.senderName, 80) || senderId;
      senderKind = payload?.senderKind === "ai" ? "ai" : "human";
      mentions = Array.isArray(payload?.mentions)
        ? [...new Set(payload.mentions.map((m) => cleanStr(String(m || ""), 80)).filter(Boolean))].slice(0, 32)
        : [];
    }

    db.exec("BEGIN IMMEDIATE");
    try {
      const dup = stmtFindEvent.get(roomId, eventId);
      if (dup) {
        db.exec("COMMIT");
        return { event: hydrateRow(dup), replay: true };
      }
      const nextSeq = Number(stmtMaxSeq.get(roomId)?.max_seq || 0) + 1;
      if (nextSeq > MAX_EVENTS_PER_ROOM) {
        throw Object.assign(new Error("该房间记录已达上限，请新建房间继续协作"), { status: 507 });
      }
      const createdAt = new Date().toISOString();
      const mentionsJson = JSON.stringify(mentions);
      const cipherObj = {
        v: cipherVer,
        iv: String(cipher.iv),
        ct: String(cipher.ct),
        ts: Number(cipher.ts) || Date.now(),
        nonce: cleanStr(cipher.nonce, 128),
        ...(typeof cipher.keyId === "string" && cipher.keyId.trim() ? { keyId: cleanStr(cipher.keyId, 32) } : {}),
      };
      const cipherJson = JSON.stringify(cipherObj);
      stmtInsertEvent.run(
        roomId, nextSeq, eventId, kind, senderId, senderName, senderKind,
        mentionsJson, cipherJson, createdAt, envelopeVersion,
      );
      db.exec("COMMIT");
      const saved = {
        room_id: roomId,
        seq: nextSeq,
        event_id: eventId,
        kind,
        sender_id: senderId,
        sender_name: senderName,
        sender_kind: senderKind,
        mentions_json: mentionsJson,
        cipher_json: cipherJson,
        created_at: createdAt,
        envelope_version: envelopeVersion,
      };
      return { event: hydrateRow(saved), replay: false };
    } catch (err) {
      try { db.exec("ROLLBACK"); } catch {}
      throw err;
    }
  }

  function listEvents(roomId, roomToken, after = 0, limit = 200) {
    const room = authorizeRoom(roomId, roomToken);
    const safeAfter = Number.isSafeInteger(after) && after >= 0 ? after : 0;
    const safeLimit = Number.isSafeInteger(limit) && limit > 0 ? Math.min(limit, 500) : 200;
    const rows = stmtListEvents.all(roomId, safeAfter, safeLimit).map(hydrateRow);
    const maxSeq = Number(stmtMaxSeq.get(roomId)?.max_seq || 0);
    return {
      roomId: room.room_id,
      roomName: room.room_name,
      latestSeq: maxSeq,
      events: rows,
    };
  }

  return {
    ensureRoom,
    authorizeRoom,
    appendEvent,
    listEvents,
    listHostBindings: () => stmtListHostBindings.all(),
    saveHostBinding: (hostId, tokenHash) => stmtUpsertHostBinding.run(hostId, tokenHash, new Date().toISOString()),
    close: () => db.close(),
  };
}

// ==================== 3. Unified Single-Port Relay Server ====================

export async function startUnifiedRelayServer(options = {}) {
  const host = options.host || "127.0.0.1";
  const port = Number.isInteger(options.port) ? options.port : 18960;
  const dataDir = options.dataDir ? resolve(options.dataDir) : "";
  const dbPath = options.dbPath || (dataDir ? join(dataDir, "unified-relay.sqlite") : ":memory:");
  const adminToken = cleanStr(options.adminToken || "", 256);
  const globalHostToken = cleanStr(options.relayHostToken || "", 256);
  const isLoopbackBind = host === "127.0.0.1" || host === "::1" || host === "localhost";
  const allowOpenTofu = options.allowOpenTofu !== undefined ? Boolean(options.allowOpenTofu) : isLoopbackBind;
  const maxTunnelBodyBytes = Number(options.maxTunnelBodyBytes) > 0 ? Number(options.maxTunnelBodyBytes) : DEFAULT_MAX_TUNNEL_BODY_BYTES;
  const maxWsFrameBytes = Number(options.maxWsFrameBytes) > 0
    ? Number(options.maxWsFrameBytes)
    : Math.max(DEFAULT_MAX_WS_FRAME_BYTES, Math.ceil(maxTunnelBodyBytes * 1.45) + 65536);
  const tunnelTimeoutMs = Number(options.tunnelTimeoutMs) > 0 ? Number(options.tunnelTimeoutMs) : DEFAULT_TUNNEL_TIMEOUT_MS;
  const wsPingIntervalMs = Number(options.wsPingIntervalMs) > 0 ? Number(options.wsPingIntervalMs) : DEFAULT_WS_PING_INTERVAL_MS;
  const wsPongTimeoutMs = Number(options.wsPongTimeoutMs) > 0 ? Number(options.wsPongTimeoutMs) : DEFAULT_WS_PONG_TIMEOUT_MS;
  const maxBulkConcurrency = Number(options.maxBulkConcurrency) > 0 ? Number(options.maxBulkConcurrency) : DEFAULT_MAX_BULK_CONCURRENCY;
  const onTunnelFrame = typeof options.onTunnelFrame === "function" ? options.onTunnelFrame : null;

  const presetHostTokenHashes = new Map();
  if (options.hostTokens instanceof Map) {
    for (const [hid, tok] of options.hostTokens.entries()) {
      if (HOST_ID_RE.test(hid) && cleanStr(tok, 256).length >= 16) {
        presetHostTokenHashes.set(hid, sha256Hex(cleanStr(tok, 256)));
      }
    }
  } else if (options.hostTokens && typeof options.hostTokens === "object") {
    for (const [hid, tok] of Object.entries(options.hostTokens)) {
      if (HOST_ID_RE.test(hid) && cleanStr(tok, 256).length >= 16) {
        presetHostTokenHashes.set(hid, sha256Hex(cleanStr(tok, 256)));
      }
    }
  }

  const store = openUnifiedSwarmStore(dbPath);
  const sseClientsByRoom = new Map();

  // Channel 1 state
  const hostTokenHashes = new Map(presetHostTokenHashes);
  for (const row of store.listHostBindings()) {
    if (HOST_ID_RE.test(row.host_id) && typeof row.token_hash === "string" && row.token_hash.length === 64 && !hostTokenHashes.has(row.host_id)) {
      hostTokenHashes.set(row.host_id, row.token_hash);
    }
  }
  const knownHosts = new Set(hostTokenHashes.keys());
  const activeHosts = new Map(); // hostId -> session
  const pendingRequests = new Map(); // reqId -> { hostId, priority, resolve, reject, timer }
  const activeWsStreams = new Map(); // streamId -> { hostId, socket, wsKey, head, opened, closed, timer }

  function verifyOrBindHostToken(hostId, token) {
    if (!HOST_ID_RE.test(hostId)) return { ok: false, status: 400, error: "主机 ID 格式无效" };
    const cleanTok = cleanStr(token, 256);
    if (cleanTok.length < 16) return { ok: false, status: 401, error: "缺少有效主机令牌（至少 16 位）" };
    const gotHash = sha256Hex(cleanTok);

    if (presetHostTokenHashes.has(hostId)) {
      if (!safeEqualHex(presetHostTokenHashes.get(hostId), gotHash)) {
        return { ok: false, status: 403, error: "主机令牌认证失败" };
      }
      knownHosts.add(hostId);
      return { ok: true };
    }
    if (globalHostToken) {
      if (!safeEqualHex(sha256Hex(globalHostToken), gotHash)) {
        return { ok: false, status: 403, error: "云节点主机访问令牌认证失败" };
      }
      knownHosts.add(hostId);
      return { ok: true };
    }
    const existingHash = hostTokenHashes.get(hostId);
    if (existingHash) {
      if (!safeEqualHex(existingHash, gotHash)) {
        return { ok: false, status: 403, error: "主机 ID 已绑定其他令牌，拒绝冒用替换" };
      }
      knownHosts.add(hostId);
      return { ok: true };
    }
    if (!allowOpenTofu) {
      return {
        ok: false,
        status: 403,
        error: "中继服务未配置主机访问令牌（UNIFIED_RELAY_HOST_TOKEN / hostTokens），已禁用不安全的开放抢注",
      };
    }
    hostTokenHashes.set(hostId, gotHash);
    try { store.saveHostBinding(hostId, gotHash); } catch {}
    knownHosts.add(hostId);
    return { ok: true };
  }

  function closeWsStream(streamId, { notifyHost = false, code = 1000, reason = "", httpStatus = 502, httpError = "隧道实时流已断开" } = {}) {
    const stream = activeWsStreams.get(streamId);
    if (!stream) return;
    activeWsStreams.delete(streamId);
    if (stream.closed) return;
    stream.closed = true;
    if (stream.timer) { clearTimeout(stream.timer); stream.timer = null; }
    if (notifyHost) {
      const hostSession = activeHosts.get(stream.hostId);
      if (hostSession && !hostSession.isClosed()) {
        hostSession.enqueueFrame({ type: "ws_close", streamId, code, reason }, { priority: true });
      }
    }
    if (stream.opened) {
      try { if (!stream.socket.destroyed) stream.socket.end(encodeWsClose(code, reason)); } catch {}
      try { stream.socket.destroy(); } catch {}
    } else {
      const reasonText = httpStatus === 401 ? "Unauthorized" : httpStatus === 403 ? "Forbidden" : httpStatus === 404 ? "Not Found" : httpStatus === 426 ? "Upgrade Required" : httpStatus === 504 ? "Gateway Timeout" : "Bad Gateway";
      writeHttpReject(stream.socket, httpStatus, reasonText, { ok: false, error: httpError });
    }
  }

  function closeWsStreamsForHost(hostId, { code = 1001, reason = "host_disconnected", httpStatus = 502, httpError = "目标电脑隧道已断开" } = {}) {
    for (const [streamId, stream] of [...activeWsStreams.entries()]) {
      if (stream.hostId !== hostId) continue;
      closeWsStream(streamId, { notifyHost: false, code, reason, httpStatus, httpError });
    }
  }

  function failPendingForHost(hostId, reason) {
    for (const [reqId, pending] of [...pendingRequests.entries()]) {
      if (pending.hostId !== hostId) continue;
      pendingRequests.delete(reqId);
      clearTimeout(pending.timer);
      pending.onRelease?.();
      pending.reject(Object.assign(new Error(reason), { status: 502, code: "HOST_DISCONNECTED" }));
    }
    closeWsStreamsForHost(hostId, { code: 1001, reason: "host_disconnected", httpStatus: 502, httpError: reason });
  }

  function handleHostWsControlFrame(hostId, msg) {
    const streamId = cleanStr(msg?.streamId, 128);
    if (!streamId) return;
    const stream = activeWsStreams.get(streamId);
    if (!stream || stream.hostId !== hostId || stream.closed) return;

    if (msg.type === "ws_open_err") {
      const status = Number.isInteger(msg.status) && msg.status >= 400 && msg.status <= 599 ? msg.status : 502;
      closeWsStream(streamId, { notifyHost: false, httpStatus: status, httpError: cleanStr(msg.error, 400) || "主机拒绝实时流升级" });
      return;
    }

    if (msg.type === "ws_open_ok") {
      if (stream.opened) return;
      if (stream.timer) { clearTimeout(stream.timer); stream.timer = null; }
      stream.opened = true;
      const accept = computeWsAccept(stream.wsKey);
      stream.socket.setNoDelay?.(true);
      try {
        stream.socket.write([
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${accept}`,
          "",
          "",
        ].join("\r\n"));
      } catch {
        closeWsStream(streamId, { notifyHost: true, code: 1006, reason: "client_write_failed" });
        return;
      }

      const clientParser = createWsFrameParser({
        maxFrameBytes: maxWsFrameBytes,
        requireMask: true,
        onProtocolError(code, reason) {
          closeWsStream(streamId, { notifyHost: true, code, reason });
        },
        onFrame({ opcode, payload }) {
          if (stream.closed) return;
          if (opcode === 0x8) {
            let code = 1000;
            let reason = "";
            if (payload.length >= 2) {
              code = payload.readUInt16BE(0);
              reason = payload.subarray(2).toString("utf8");
            }
            closeWsStream(streamId, { notifyHost: true, code, reason });
            return;
          }
          if (opcode === 0x9) {
            try { if (!stream.socket.destroyed) stream.socket.write(encodeWsFrame(0xA, payload)); } catch {}
            return;
          }
          if (opcode === 0xA) return;
          if (opcode === 0x1 || opcode === 0x2) {
            const hostSession = activeHosts.get(hostId);
            if (!hostSession || hostSession.isClosed()) {
              closeWsStream(streamId, { notifyHost: false, code: 1001, reason: "host_offline" });
              return;
            }
            hostSession.enqueueFrame({
              type: "ws_frame",
              streamId,
              opcode,
              payloadB64: payload.length > 0 ? payload.toString("base64") : "",
            }, { priority: true });
          }
        },
      });

      stream.socket.on("data", (chunk) => { if (!stream.closed) clientParser(chunk); });
      if (stream.head && stream.head.length > 0) {
        const pendingHead = stream.head;
        stream.head = null;
        clientParser(pendingHead);
      }
      return;
    }

    if (msg.type === "ws_frame") {
      if (!stream.opened || stream.socket.destroyed) return;
      const opcode = Number(msg.opcode);
      if (opcode !== 0x1 && opcode !== 0x2) return;
      const payload = typeof msg.payloadB64 === "string" && msg.payloadB64.length > 0
        ? Buffer.from(msg.payloadB64, "base64")
        : Buffer.alloc(0);
      onTunnelFrame?.({ direction: "host_to_relay", hostId, frame: msg });
      try {
        stream.socket.write(encodeWsFrame(opcode, payload));
      } catch {
        closeWsStream(streamId, { notifyHost: true, code: 1006, reason: "client_write_failed" });
      }
      return;
    }

    if (msg.type === "ws_close") {
      closeWsStream(streamId, {
        notifyHost: false,
        code: Number(msg.code) || 1000,
        reason: cleanStr(msg.reason, 120),
      });
    }
  }

  function completePendingResponse(hostId, frame) {
    const reqId = cleanStr(frame?.reqId, 128);
    if (!reqId) return false;
    const pending = pendingRequests.get(reqId);
    if (!pending || pending.hostId !== hostId) return false;
    pendingRequests.delete(reqId);
    clearTimeout(pending.timer);
    pending.onRelease?.();
    onTunnelFrame?.({ direction: "host_to_relay", hostId, frame });
    pending.resolve(frame);
    return true;
  }

  function createWsHostSession(hostId, socket) {
    const highQueue = [];
    const bulkQueue = [];
    let flushing = false;
    let bulkInFlight = 0;
    const bulkWaiters = [];
    let closed = false;

    const session = {
      kind: "ws",
      hostId,
      socket,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      isClosed: () => closed || socket.destroyed,
      enqueueFrame(obj, { priority = false } = {}) {
        if (closed || socket.destroyed) return false;
        onTunnelFrame?.({ direction: "relay_to_host", hostId, frame: obj });
        const raw = encodeWsFrame(0x1, Buffer.from(JSON.stringify(obj), "utf8"));
        if (priority) highQueue.push(raw);
        else bulkQueue.push(raw);
        drainQueues();
        return true;
      },
      sendControl(opcode, payloadBuf) {
        if (closed || socket.destroyed) return;
        highQueue.unshift(encodeWsFrame(opcode, payloadBuf));
        drainQueues();
      },
      acquireLane(priority) {
        if (priority) return Promise.resolve(() => {});
        if (bulkInFlight < maxBulkConcurrency) {
          bulkInFlight += 1;
          let released = false;
          return Promise.resolve(() => {
            if (released) return;
            released = true;
            bulkInFlight = Math.max(0, bulkInFlight - 1);
            const next = bulkWaiters.shift();
            if (next) next();
          });
        }
        return new Promise((resolveAcquire) => {
          bulkWaiters.push(() => {
            bulkInFlight += 1;
            let released = false;
            resolveAcquire(() => {
              if (released) return;
              released = true;
              bulkInFlight = Math.max(0, bulkInFlight - 1);
              const next = bulkWaiters.shift();
              if (next) next();
            });
          });
        });
      },
      close(code = 1000, reason = "closing") {
        if (closed) return;
        closed = true;
        try {
          if (!socket.destroyed) socket.end(encodeWsClose(code, reason));
        } catch {}
        try { socket.destroy(); } catch {}
        while (bulkWaiters.length) {
          const w = bulkWaiters.shift();
          try { w(); } catch {}
        }
      },
    };

    function drainQueues() {
      if (flushing || closed || socket.destroyed) return;
      flushing = true;
      try {
        while (!closed && !socket.destroyed) {
          const nextBuf = highQueue.length > 0 ? highQueue.shift() : bulkQueue.shift();
          if (!nextBuf) break;
          const ok = socket.write(nextBuf);
          if (!ok) {
            socket.once("drain", () => {
              flushing = false;
              drainQueues();
            });
            return;
          }
        }
      } catch {
        session.close(1011, "write_error");
      }
      flushing = false;
    }

    return session;
  }

  function createPollHostSession(hostId) {
    const highQueue = [];
    const bulkQueue = [];
    const pollWaiters = [];
    let closed = false;
    let bulkInFlight = 0;
    const bulkWaiters = [];

    function flushWaiters() {
      while (pollWaiters.length > 0 && (highQueue.length > 0 || bulkQueue.length > 0)) {
        const frames = [];
        while (highQueue.length > 0 && frames.length < 16) frames.push(highQueue.shift());
        while (bulkQueue.length > 0 && frames.length < 16) frames.push(bulkQueue.shift());
        const waiter = pollWaiters.shift();
        waiter?.(frames);
      }
    }

    return {
      kind: "poll",
      hostId,
      connectedAt: Date.now(),
      lastSeenAt: Date.now(),
      isClosed: () => closed,
      enqueueFrame(obj, { priority = false } = {}) {
        if (closed) return false;
        onTunnelFrame?.({ direction: "relay_to_host", hostId, frame: obj });
        if (priority) highQueue.push(obj);
        else bulkQueue.push(obj);
        flushWaiters();
        return true;
      },
      waitFrames(timeoutMs = DEFAULT_POLL_WAIT_MS) {
        this.lastSeenAt = Date.now();
        if (highQueue.length > 0 || bulkQueue.length > 0) {
          const frames = [];
          while (highQueue.length > 0 && frames.length < 16) frames.push(highQueue.shift());
          while (bulkQueue.length > 0 && frames.length < 16) frames.push(bulkQueue.shift());
          return Promise.resolve(frames);
        }
        return new Promise((resolvePoll) => {
          let settled = false;
          const finish = (frames) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const idx = pollWaiters.indexOf(finish);
            if (idx >= 0) pollWaiters.splice(idx, 1);
            resolvePoll(frames);
          };
          const timer = setTimeout(() => finish([]), Math.max(500, Math.min(60_000, timeoutMs)));
          timer.unref?.();
          pollWaiters.push(finish);
        });
      },
      acquireLane(priority) {
        if (priority) return Promise.resolve(() => {});
        if (bulkInFlight < maxBulkConcurrency) {
          bulkInFlight += 1;
          let released = false;
          return Promise.resolve(() => {
            if (released) return;
            released = true;
            bulkInFlight = Math.max(0, bulkInFlight - 1);
            const next = bulkWaiters.shift();
            if (next) next();
          });
        }
        return new Promise((resolveAcquire) => {
          bulkWaiters.push(() => {
            bulkInFlight += 1;
            let released = false;
            resolveAcquire(() => {
              if (released) return;
              released = true;
              bulkInFlight = Math.max(0, bulkInFlight - 1);
              const next = bulkWaiters.shift();
              if (next) next();
            });
          });
        });
      },
      close() {
        if (closed) return;
        closed = true;
        while (pollWaiters.length) pollWaiters.shift()?.([]);
        while (bulkWaiters.length) {
          const w = bulkWaiters.shift();
          try { w(); } catch {}
        }
      },
    };
  }

  function broadcastSse(roomId, event) {
    const clients = sseClientsByRoom.get(roomId);
    if (!clients || clients.size === 0) return;
    const frame = `event: swarm_event\ndata: ${JSON.stringify(event)}\n\n`;
    for (const res of [...clients]) {
      try {
        if (!res.writableEnded) res.write(frame);
        else clients.delete(res);
      } catch {
        clients.delete(res);
      }
    }
  }

  const heartbeat = setInterval(() => {
    const now = Date.now();
    // SSE keepalive
    for (const clients of sseClientsByRoom.values()) {
      for (const res of [...clients]) {
        try {
          if (!res.writableEnded) res.write(": keepalive\n\n");
          else clients.delete(res);
        } catch {
          clients.delete(res);
        }
      }
    }
    // Host WS heartbeat & stale poll cleanup
    for (const [hostId, session] of [...activeHosts.entries()]) {
      if (session.isClosed()) {
        activeHosts.delete(hostId);
        failPendingForHost(hostId, "目标电脑隧道已断开");
        continue;
      }
      if (now - session.lastSeenAt > wsPongTimeoutMs) {
        activeHosts.delete(hostId);
        session.close(1001, "heartbeat_timeout");
        failPendingForHost(hostId, "目标电脑心跳超时已离线");
        continue;
      }
      if (session.kind === "ws") {
        session.sendControl(0x9, Buffer.from("exo-ping", "utf8"));
      }
    }
  }, wsPingIntervalMs);
  heartbeat.unref?.();

  async function handleTunnelCall(req, res, parsed) {
    const rawUrlStr = String(req.url || "/");
    const qIdx = rawUrlStr.indexOf("?");
    const rawPathname = qIdx >= 0 ? rawUrlStr.slice(0, qIdx) : rawUrlStr;
    const rawSearch = qIdx >= 0 ? rawUrlStr.slice(qIdx) : "";
    const rawRest = rawPathname.startsWith("/tunnel/call/")
      ? rawPathname.slice("/tunnel/call/".length)
      : parsed.pathname.slice("/tunnel/call/".length);
    const slashIdx = rawRest.indexOf("/");
    let hostId = "";
    try {
      hostId = decodeURIComponent(slashIdx >= 0 ? rawRest.slice(0, slashIdx) : rawRest);
    } catch {
      sendJson(res, 400, { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 编码无效" });
      return;
    }
    const rawInnerPathname = slashIdx >= 0 ? rawRest.slice(slashIdx) : "/";
    const innerPath = `${rawInnerPathname}${rawSearch}`;
    const method = (req.method || "GET").toUpperCase();

    if (!HOST_ID_RE.test(hostId)) {
      sendJson(res, 400, { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 格式无效" });
      return;
    }

    if (!isAllowedTunnelMethod(method)) {
      res.setHeader?.("allow", ALLOWED_TUNNEL_METHODS.join(", "));
      sendJson(res, 405, {
        ok: false,
        code: "TUNNEL_METHOD_NOT_ALLOWED",
        error: `隧道不支持 HTTP 方法 ${method}（仅允许 ${ALLOWED_TUNNEL_METHODS.join(" / ")}）`,
      });
      return;
    }

    if (!isAllowedTunnelPath(innerPath)) {
      sendJson(res, 403, {
        ok: false,
        code: "TUNNEL_PATH_FORBIDDEN",
        error: "隧道仅允许访问受控的外骨骼接口前缀（/api/exoskeleton/ 与 /api/workbench-v2/）",
      });
      return;
    }

    const session = activeHosts.get(hostId);
    if (!session || session.isClosed()) {
      if (knownHosts.has(hostId)) {
        sendJson(res, 502, {
          ok: false,
          code: "HOST_OFFLINE",
          hostId,
          error: "目标电脑当前离线，请确认电脑端外骨骼正在运行并已连接云节点",
        });
      } else {
        sendJson(res, 404, {
          ok: false,
          code: "HOST_NOT_FOUND",
          hostId,
          error: "未找到该电脑节点，请核对主机 ID 或重新配对",
        });
      }
      return;
    }

    const rawBody = await readBuffer(req, maxTunnelBodyBytes);
    const forwardedHeaders = sanitizeForwardedHeaders(req.headers);
    const priority = isPriorityControlRequest(innerPath, forwardedHeaders);
    const clientIp = headerStr(req.headers, "x-forwarded-for")
      || headerStr(req.headers, "x-real-ip")
      || String(req.socket?.remoteAddress || "").replace(/^::ffff:/i, "");

    const releaseLane = await session.acquireLane(priority);
    if (session.isClosed()) {
      releaseLane();
      sendJson(res, 502, { ok: false, code: "HOST_OFFLINE", hostId, error: "目标电脑连接刚断开" });
      return;
    }

    const reqId = randomUUID();
    const frame = {
      type: "http_req",
      reqId,
      method: (req.method || "GET").toUpperCase(),
      path: innerPath,
      headers: forwardedHeaders,
      bodyB64: rawBody.length > 0 ? rawBody.toString("base64") : "",
      priority,
      ...(clientIp ? { clientIp } : {}),
    };

    const responsePromise = new Promise((resolveResp, rejectResp) => {
      const timer = setTimeout(() => {
        pendingRequests.delete(reqId);
        releaseLane();
        rejectResp(Object.assign(new Error("等待目标电脑响应超时"), { status: 504, code: "TUNNEL_TIMEOUT" }));
      }, tunnelTimeoutMs);
      timer.unref?.();
      pendingRequests.set(reqId, {
        hostId,
        priority,
        resolve: resolveResp,
        reject: rejectResp,
        timer,
        onRelease: releaseLane,
      });
    });

    const sent = session.enqueueFrame(frame, { priority });
    if (!sent) {
      const p = pendingRequests.get(reqId);
      if (p) {
        pendingRequests.delete(reqId);
        clearTimeout(p.timer);
      }
      releaseLane();
      sendJson(res, 502, { ok: false, code: "HOST_OFFLINE", hostId, error: "向电脑端投递隧道帧失败" });
      return;
    }

    const respFrame = await responsePromise;
    const statusCode = Number.isInteger(respFrame?.status) && respFrame.status >= 100 && respFrame.status <= 599
      ? respFrame.status
      : 502;
    const respBody = typeof respFrame?.bodyB64 === "string" && respFrame.bodyB64.length > 0
      ? Buffer.from(respFrame.bodyB64, "base64")
      : Buffer.alloc(0);
    const outHeaders = sanitizeForwardedHeaders(respFrame?.headers || {});
    outHeaders["content-length"] = String(respBody.length);
    if (!res.writableEnded) {
      res.writeHead(statusCode, outHeaders);
      res.end(respBody);
    }
  }

  const server = createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = parsed.pathname;
      const method = (req.method || "GET").toUpperCase();

      // 0. Public health & capability probe (zero host/room disclosure)
      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, {
          ok: true,
          service: UNIFIED_RELAY_SERVICE,
          version: UNIFIED_RELAY_VERSION,
          capabilities: ["host_e2ee_tunnel", "swarm_e2ee_rooms"],
          e2ee: "aes-256-gcm-v1",
        });
        return;
      }

      // 1A. Mobile -> PC encrypted tunnel invocation
      if (pathname.startsWith("/tunnel/call/")) {
        await handleTunnelCall(req, res, parsed);
        return;
      }

      // 1B. Optional HTTP long-poll fallback for proxies that strip WebSocket upgrades
      const pollMatch = /^\/tunnel\/host\/([^/]+)\/(poll|reply)$/.exec(pathname);
      if (pollMatch && method === "POST") {
        let hostId = "";
        try { hostId = decodeURIComponent(pollMatch[1]); } catch {
          sendJson(res, 400, { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 编码无效" });
          return;
        }
        const action = pollMatch[2];
        const token = extractToken(req, ["x-relay-host-token"]);
        const auth = verifyOrBindHostToken(hostId, token);
        if (!auth.ok) {
          sendJson(res, auth.status, { ok: false, error: auth.error });
          return;
        }
        if (action === "poll") {
          let session = activeHosts.get(hostId);
          if (!session || session.kind !== "poll" || session.isClosed()) {
            if (session && session.kind === "ws") {
              closeWsStreamsForHost(hostId, { code: 1001, reason: "replaced_by_poll", httpStatus: 502, httpError: "主机已切换为长轮询模式，请重连实时流" });
              session.close(1000, "replaced_by_poll");
            }
            session = createPollHostSession(hostId);
            activeHosts.set(hostId, session);
          }
          const waitMs = Number.parseInt(parsed.searchParams.get("waitMs") || String(DEFAULT_POLL_WAIT_MS), 10) || DEFAULT_POLL_WAIT_MS;
          const frames = await session.waitFrames(waitMs);
          sendJson(res, 200, { ok: true, hostId, frames });
          return;
        }
        const body = await readJson(req, maxWsFrameBytes);
        const matched = completePendingResponse(hostId, body);
        sendJson(res, 200, { ok: true, matched });
        return;
      }

      // 2. Channel 2: Multi-person E2EE Swarm Relay (v1 + true zero-knowledge v2)
      if (method === "POST" && pathname === "/api/swarm/rooms") {
        const body = await readJson(req, DEFAULT_MAX_SWARM_BODY_BYTES);
        if (adminToken) {
          const got = cleanStr(req.headers["x-swarm-admin"] || body.adminToken || "", 256);
          if (!safeEqualHex(sha256Hex(got), sha256Hex(adminToken))) {
            sendJson(res, 403, { ok: false, error: "需要管理员口令才能在该中继建房" });
            return;
          }
        }
        const room = store.ensureRoom({
          roomId: cleanStr(body.roomId, 64),
          roomToken: cleanStr(body.roomToken || extractToken(req, ["x-swarm-token"]), 256),
          roomName: cleanStr(body.roomName, 120),
        });
        sendJson(res, 200, { ok: true, ...room });
        return;
      }

      if (method === "GET" && pathname === "/api/swarm/events") {
        const roomId = cleanStr(parsed.searchParams.get("roomId") || "", 64);
        const after = Number.parseInt(parsed.searchParams.get("after") || "0", 10) || 0;
        const limit = Number.parseInt(parsed.searchParams.get("limit") || "200", 10) || 200;
        const token = extractToken(req, ["x-swarm-token"]);
        const data = store.listEvents(roomId, token, after, limit);
        sendJson(res, 200, { ok: true, ...data });
        return;
      }

      if (method === "POST" && pathname === "/api/swarm/events") {
        const body = await readJson(req, DEFAULT_MAX_SWARM_BODY_BYTES);
        const roomId = cleanStr(body.roomId || parsed.searchParams.get("roomId") || "", 64);
        const token = extractToken(req, ["x-swarm-token"]);
        const { event, replay } = store.appendEvent(roomId, token, body);
        if (!replay) broadcastSse(roomId, event);
        sendJson(res, 200, { ok: true, replay, event });
        return;
      }

      if (method === "GET" && pathname === "/api/swarm/stream") {
        const roomId = cleanStr(parsed.searchParams.get("roomId") || "", 64);
        const token = extractToken(req, ["x-swarm-token"]) || cleanStr(parsed.searchParams.get("token") || "", 256);
        store.authorizeRoom(roomId, token);
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-cache, no-transform",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write(`event: ready\ndata: ${JSON.stringify({ ok: true, roomId })}\n\n`);
        let set = sseClientsByRoom.get(roomId);
        if (!set) {
          set = new Set();
          sseClientsByRoom.set(roomId, set);
        }
        set.add(res);
        req.on("close", () => {
          set.delete(res);
          if (set.size === 0) sseClientsByRoom.delete(roomId);
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: "未找到中继接口" });
    } catch (err) {
      const status = Number.isInteger(err?.status) ? err.status : 500;
      const code = typeof err?.code === "string" ? err.code : undefined;
      sendJson(res, status, {
        ok: false,
        ...(code ? { code } : {}),
        error: err instanceof Error ? err.message : "中继服务异常",
      });
    }
  });

  // Channel 1 WebSocket Upgrade:
  //   A. Host registration: WS /tunnel/host/:hostId
  //   B. Mobile E2EE realtime stream passthrough: WS /tunnel/call/:hostId/api/exoskeleton/v1/e2ee/stream
  server.on("upgrade", (req, socket, head) => {
    let parsed;
    try {
      parsed = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    } catch {
      writeHttpReject(socket, 400, "Bad Request", { ok: false, error: "请求地址无效" });
      return;
    }

    const callMatch = /^\/tunnel\/call\/([^/]+)(\/.*)$/.exec(parsed.pathname);
    if (callMatch) {
      const upgradeHdr = headerStr(req.headers, "upgrade").toLowerCase();
      const wsKey = headerStr(req.headers, "sec-websocket-key");
      if (upgradeHdr !== "websocket" || !wsKey) {
        writeHttpReject(socket, 400, "Bad Request", { ok: false, error: "缺少有效 WebSocket 握手头" });
        return;
      }
      let hostId = "";
      try { hostId = decodeURIComponent(callMatch[1]); } catch {
        writeHttpReject(socket, 400, "Bad Request", { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 编码无效" });
        return;
      }
      if (!HOST_ID_RE.test(hostId)) {
        writeHttpReject(socket, 400, "Bad Request", { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 格式无效" });
        return;
      }
      const rawUrlStr = String(req.url || "/");
      const qIdx = rawUrlStr.indexOf("?");
      const rawPathname = qIdx >= 0 ? rawUrlStr.slice(0, qIdx) : rawUrlStr;
      const rawSearch = qIdx >= 0 ? rawUrlStr.slice(qIdx) : "";
      const rawRest = rawPathname.startsWith("/tunnel/call/")
        ? rawPathname.slice("/tunnel/call/".length)
        : parsed.pathname.slice("/tunnel/call/".length);
      const slashIdx = rawRest.indexOf("/");
      const rawInnerPathname = slashIdx >= 0 ? rawRest.slice(slashIdx) : "/";
      const innerPath = `${rawInnerPathname}${rawSearch}`;
      if (!isAllowedTunnelPath(innerPath) || rawInnerPathname !== ALLOWED_TUNNEL_WS_STREAM_PATH) {
        writeHttpReject(socket, 403, "Forbidden", {
          ok: false,
          code: "TUNNEL_WS_PATH_FORBIDDEN",
          error: `隧道 WebSocket 仅允许升级 ${ALLOWED_TUNNEL_WS_STREAM_PATH}`,
        });
        return;
      }
      const session = activeHosts.get(hostId);
      if (!session || session.isClosed()) {
        if (knownHosts.has(hostId)) {
          writeHttpReject(socket, 502, "Bad Gateway", { ok: false, code: "HOST_OFFLINE", hostId, error: "目标电脑当前离线" });
        } else {
          writeHttpReject(socket, 404, "Not Found", { ok: false, code: "HOST_NOT_FOUND", hostId, error: "未找到该电脑节点" });
        }
        return;
      }
      if (session.kind !== "ws") {
        writeHttpReject(socket, 501, "Not Implemented", { ok: false, code: "HOST_WS_STREAM_UNSUPPORTED", error: "当前主机长轮询模式暂不支持 WebSocket 实时流" });
        return;
      }

      const streamId = randomUUID();
      const forwardedHeaders = sanitizeForwardedHeaders(req.headers);
      const clientIp = headerStr(req.headers, "x-forwarded-for")
        || headerStr(req.headers, "x-real-ip")
        || String(req.socket?.remoteAddress || "").replace(/^::ffff:/i, "");
      const streamEntry = {
        streamId,
        hostId,
        socket,
        wsKey,
        head: head && head.length > 0 ? Buffer.from(head) : null,
        opened: false,
        closed: false,
        timer: setTimeout(() => {
          closeWsStream(streamId, { notifyHost: true, httpStatus: 504, httpError: "等待目标电脑实时流握手超时" });
        }, Math.min(tunnelTimeoutMs, DEFAULT_WS_STREAM_OPEN_TIMEOUT_MS)),
      };
      streamEntry.timer.unref?.();
      activeWsStreams.set(streamId, streamEntry);

      const onClientDrop = () => {
        closeWsStream(streamId, { notifyHost: true, code: 1000, reason: "client_disconnected" });
      };
      socket.on("close", onClientDrop);
      socket.on("end", onClientDrop);
      socket.on("error", onClientDrop);

      const sent = session.enqueueFrame({
        type: "ws_open",
        streamId,
        path: innerPath,
        headers: forwardedHeaders,
        ...(clientIp ? { clientIp } : {}),
      }, { priority: true });
      if (!sent) {
        closeWsStream(streamId, { notifyHost: false, httpStatus: 502, httpError: "向电脑端投递实时流握手帧失败" });
      }
      return;
    }

    const match = /^\/tunnel\/host\/([^/]+)$/.exec(parsed.pathname);
    if (!match) {
      writeHttpReject(socket, 404, "Not Found", { ok: false, error: "未找到 WebSocket 通道" });
      return;
    }

    const upgradeHdr = headerStr(req.headers, "upgrade").toLowerCase();
    const wsKey = headerStr(req.headers, "sec-websocket-key");
    if (upgradeHdr !== "websocket" || !wsKey) {
      writeHttpReject(socket, 400, "Bad Request", { ok: false, error: "缺少有效 WebSocket 握手头" });
      return;
    }

    let hostId = "";
    try {
      hostId = decodeURIComponent(match[1]);
    } catch {
      writeHttpReject(socket, 400, "Bad Request", { ok: false, code: "INVALID_HOST_ID", error: "主机 ID 编码无效" });
      return;
    }
    const token = extractToken(req, ["x-relay-host-token"]);
    const auth = verifyOrBindHostToken(hostId, token);
    if (!auth.ok) {
      writeHttpReject(socket, auth.status, auth.status === 403 ? "Forbidden" : auth.status === 401 ? "Unauthorized" : "Bad Request", {
        ok: false,
        error: auth.error,
      });
      return;
    }

    const accept = computeWsAccept(wsKey);
    socket.setNoDelay?.(true);
    socket.write([
      "HTTP/1.1 101 Switching Protocols",
      "Upgrade: websocket",
      "Connection: Upgrade",
      `Sec-WebSocket-Accept: ${accept}`,
      "",
      "",
    ].join("\r\n"));

    const prevSession = activeHosts.get(hostId);
    const session = createWsHostSession(hostId, socket);
    activeHosts.set(hostId, session);
    if (prevSession && prevSession !== session) {
      closeWsStreamsForHost(hostId, { code: 1001, reason: "host_reconnected", httpStatus: 502, httpError: "目标电脑已重连，请重新建立实时流" });
      prevSession.close(1000, "replaced_by_new_connection");
    }

    const parser = createWsFrameParser({
      maxFrameBytes: maxWsFrameBytes,
      requireMask: true,
      onProtocolError(code, reason) {
        session.close(code, reason);
      },
      onFrame({ opcode, payload }) {
        session.lastSeenAt = Date.now();
        if (opcode === 0x8) {
          session.close(1000, "client_close");
          return;
        }
        if (opcode === 0x9) {
          session.sendControl(0xA, payload);
          return;
        }
        if (opcode === 0xA) {
          return;
        }
        if (opcode === 0x1 || opcode === 0x2) {
          let msg;
          try {
            msg = JSON.parse(payload.toString("utf8"));
          } catch {
            return;
          }
          if (!msg || typeof msg !== "object") return;
          if (msg.type === "http_res") {
            completePendingResponse(hostId, msg);
          } else if (msg.type === "ws_open_ok" || msg.type === "ws_open_err" || msg.type === "ws_frame" || msg.type === "ws_close") {
            handleHostWsControlFrame(hostId, msg);
          } else if (msg.type === "ping") {
            session.enqueueFrame({ type: "pong", ts: Date.now() }, { priority: true });
          } else if (msg.type === "pong") {
            session.lastSeenAt = Date.now();
          }
        }
      },
    });

    const cleanup = () => {
      if (activeHosts.get(hostId) === session) {
        activeHosts.delete(hostId);
        failPendingForHost(hostId, "目标电脑连接已断开");
      }
      session.close(1000, "closed");
    };

    socket.on("data", (chunk) => parser(chunk));
    socket.on("close", cleanup);
    socket.on("end", cleanup);
    socket.on("error", cleanup);

    if (head && head.length > 0) parser(head);
    session.enqueueFrame({
      type: "host_ready",
      hostId,
      protocol: "exo-unified-relay-v2",
      serverTime: new Date().toISOString(),
    }, { priority: true });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => {
      server.removeListener("error", rejectListen);
      resolveListen();
    });
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  const connectHost = host === "0.0.0.0" || host === "::" ? "127.0.0.1" : host;
  const url = `http://${connectHost}:${actualPort}`;

  return {
    host,
    port: actualPort,
    url,
    /** Internal helper for tests & diagnostics (never exposed on /health). */
    disconnectHost(hostId, code = 1012, reason = "forced_disconnect") {
      const session = activeHosts.get(hostId);
      if (!session) return false;
      activeHosts.delete(hostId);
      session.close(code, reason);
      failPendingForHost(hostId, reason);
      return true;
    },
    isHostOnline(hostId) {
      const s = activeHosts.get(hostId);
      return Boolean(s && !s.isClosed());
    },
    close: async () => {
      clearInterval(heartbeat);
      for (const [hostId, session] of [...activeHosts.entries()]) {
        activeHosts.delete(hostId);
        session.close(1001, "server_shutdown");
        failPendingForHost(hostId, "云节点正在关闭");
      }
      for (const streamId of [...activeWsStreams.keys()]) {
        closeWsStream(streamId, { notifyHost: false, code: 1001, reason: "server_shutdown", httpStatus: 503, httpError: "云节点正在关闭" });
      }
      for (const clients of sseClientsByRoom.values()) {
        for (const r of clients) {
          try { r.end(); } catch {}
        }
      }
      sseClientsByRoom.clear();
      await new Promise((done) => {
        server.closeIdleConnections?.();
        server.closeAllConnections?.();
        server.close(() => done());
      });
      store.close();
    },
  };
}

// Standalone CLI execution (single-port cloud node)
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const readFlag = (name, fallback) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const host = readFlag("--host", process.env.UNIFIED_RELAY_HOST || "0.0.0.0");
  const port = Number.parseInt(readFlag("--port", process.env.UNIFIED_RELAY_PORT || "18960"), 10) || 18960;
  const dataDir = readFlag("--data", process.env.UNIFIED_RELAY_DATA || join(process.cwd(), "unified-relay-data"));
  const adminToken = readFlag("--admin-token", process.env.UNIFIED_RELAY_ADMIN_TOKEN || "");
  const relayHostToken = readFlag("--host-token", process.env.UNIFIED_RELAY_HOST_TOKEN || "");
  const allowOpenTofu = args.includes("--allow-open-tofu") || process.env.UNIFIED_RELAY_ALLOW_OPEN_TOFU === "1" ? true : undefined;

  const relay = await startUnifiedRelayServer({ host, port, dataDir, adminToken, relayHostToken, allowOpenTofu });
  console.log(`[exo-unified-relay] listening on http://${host}:${relay.port} (data=${resolve(dataDir)}, capabilities=host_e2ee_tunnel+swarm_e2ee_rooms)`);
  const shutdown = async () => {
    await relay.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
