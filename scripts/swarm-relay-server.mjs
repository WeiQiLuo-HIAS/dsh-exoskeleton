#!/usr/bin/env node
/**
 * Standalone Multi-Person E2EE Swarm Relay Server (`scripts/swarm-relay-server.mjs`).
 *
 * Pure Node 24 ESM, zero third-party dependencies (`node:http` + `node:sqlite` + `node:crypto`).
 * Can run standalone on any self-hosted cloud server (e.g. Aliyun ECS):
 *   node scripts/swarm-relay-server.mjs --host 0.0.0.0 --port 18960 --data ./swarm-data
 * Or be embedded in-process via `startSwarmRelayServer(...)`.
 *
 * Zero-knowledge design: the relay stores only ciphertext envelopes + minimal routing headers
 * (`seq`, `eventId`, `roomId`, `kind`, `senderId`, `senderName`, `senderKind`, `mentions`, `at`).
 * All chat prose, task details, and PR notes are encrypted client-side with AES-256-GCM.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";

const MAX_BODY_BYTES = 128 * 1024;
const MAX_EVENTS_PER_ROOM = 10_000;
const ROOM_ID_RE = /^[a-zA-Z0-9._-]{4,64}$/;
const EVENT_ID_RE = /^[a-zA-Z0-9._:-]{4,128}$/;
const ALLOWED_KINDS = new Set([
  "chat",       // Human discussion (0 AI trigger unless mentions non-empty)
  "ai_reply",   // Real local AI response posted back to room
  "member",     // Member/AI binding presence announcement
  "task",       // Lightweight task / owner / reviewer / branch card
  "pr",         // GitHub PR registration with commit SHA & scope
  "review",     // Cross-review verdict (pass / changes_requested / note)
  "stop",       // Human emergency brake for current relay chain
]);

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

function sendJson(res, status, data) {
  if (res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(data), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.length),
    "cache-control": "no-store",
  });
  res.end(body);
}

function readJson(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolveBody, rejectBody) => {
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (status, message) => {
      if (settled) return;
      settled = true;
      rejectBody(Object.assign(new Error(message), { status }));
    };
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > limit) {
        req.destroy();
        fail(413, "请求体过大");
        return;
      }
      chunks.push(chunk);
    });
    req.on("error", () => fail(400, "读取请求失败"));
    req.on("end", () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        const obj = raw ? JSON.parse(raw) : {};
        if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
          rejectBody(Object.assign(new Error("需要 JSON 对象"), { status: 400 }));
          return;
        }
        resolveBody(obj);
      } catch {
        rejectBody(Object.assign(new Error("JSON 格式无效"), { status: 400 }));
      }
    });
  });
}

function extractBearer(req) {
  const raw = String(req.headers?.authorization || "").trim();
  if (/^Bearer\s+/i.test(raw)) return raw.replace(/^Bearer\s+/i, "").trim();
  const alt = String(req.headers?.["x-swarm-token"] || "").trim();
  return alt;
}

export function openSwarmRelayStore(dbPath) {
  if (dbPath !== ":memory:") {
    mkdirSync(dirname(dbPath), { recursive: true });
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
  `);

  const stmtGetRoom = db.prepare("SELECT room_id, token_hash, room_name, created_at FROM rooms WHERE room_id = ?");
  const stmtCreateRoom = db.prepare("INSERT INTO rooms (room_id, token_hash, room_name, created_at) VALUES (?, ?, ?, ?)");
  const stmtFindEvent = db.prepare("SELECT * FROM events WHERE room_id = ? AND event_id = ?");
  const stmtMaxSeq = db.prepare("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM events WHERE room_id = ?");
  const stmtListEvents = db.prepare("SELECT * FROM events WHERE room_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?");
  const stmtInsertEvent = db.prepare(`
    INSERT INTO events (room_id, seq, event_id, kind, sender_id, sender_name, sender_kind, mentions_json, cipher_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  function hydrateRow(row) {
    if (!row) return null;
    return {
      roomId: row.room_id,
      seq: row.seq,
      eventId: row.event_id,
      kind: row.kind,
      senderId: row.sender_id,
      senderName: row.sender_name,
      senderKind: row.sender_kind,
      mentions: JSON.parse(row.mentions_json),
      cipher: JSON.parse(row.cipher_json),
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
    const kind = cleanStr(payload?.kind, 32);
    if (!ALLOWED_KINDS.has(kind)) throw Object.assign(new Error(`不支持的事件类型: ${kind}`), { status: 400 });
    const senderId = cleanStr(payload?.senderId, 80);
    const senderName = cleanStr(payload?.senderName, 80) || senderId;
    const senderKind = payload?.senderKind === "ai" ? "ai" : "human";
    if (!senderId) throw Object.assign(new Error("缺少 senderId"), { status: 400 });
    const mentions = Array.isArray(payload?.mentions)
      ? [...new Set(payload.mentions.map((m) => cleanStr(String(m || ""), 80)).filter(Boolean))].slice(0, 32)
      : [];
    const cipher = payload?.cipher;
    if (!cipher || typeof cipher !== "object" || Array.isArray(cipher) || cipher.v !== 1 || !cipher.iv || !cipher.ct) {
      throw Object.assign(new Error("缺少有效的端到端加密信封 (cipher)"), { status: 400 });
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
      const cipherJson = JSON.stringify({
        v: 1,
        iv: String(cipher.iv),
        ct: String(cipher.ct),
        ts: Number(cipher.ts) || Date.now(),
        nonce: cleanStr(cipher.nonce, 128),
      });
      stmtInsertEvent.run(roomId, nextSeq, eventId, kind, senderId, senderName, senderKind, mentionsJson, cipherJson, createdAt);
      db.exec("COMMIT");
      return {
        event: {
          roomId,
          seq: nextSeq,
          eventId,
          kind,
          senderId,
          senderName,
          senderKind,
          mentions,
          cipher: JSON.parse(cipherJson),
          at: createdAt,
        },
        replay: false,
      };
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
    close: () => db.close(),
  };
}

export async function startSwarmRelayServer(options = {}) {
  const host = options.host || "127.0.0.1";
  const port = Number.isInteger(options.port) ? options.port : 18960;
  const dataDir = options.dataDir ? resolve(options.dataDir) : "";
  const dbPath = options.dbPath || (dataDir ? join(dataDir, "swarm-relay.sqlite") : ":memory:");
  const adminToken = cleanStr(options.adminToken || "", 256);

  const store = openSwarmRelayStore(dbPath);
  const sseClientsByRoom = new Map();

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
  }, 25_000);
  heartbeat.unref?.();

  const server = createServer(async (req, res) => {
    try {
      const parsed = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
      const pathname = parsed.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (method === "GET" && pathname === "/health") {
        sendJson(res, 200, { ok: true, service: "exo-swarm-relay", e2ee: "aes-256-gcm-v1", version: 1 });
        return;
      }

      if (method === "POST" && pathname === "/api/swarm/rooms") {
        const body = await readJson(req);
        if (adminToken) {
          const got = cleanStr(req.headers["x-swarm-admin"] || body.adminToken || "", 256);
          if (!safeEqualHex(sha256Hex(got), sha256Hex(adminToken))) {
            sendJson(res, 403, { ok: false, error: "需要管理员口令才能在该中继建房" });
            return;
          }
        }
        const room = store.ensureRoom({
          roomId: cleanStr(body.roomId, 64),
          roomToken: cleanStr(body.roomToken || extractBearer(req), 256),
          roomName: cleanStr(body.roomName, 120),
        });
        sendJson(res, 200, { ok: true, ...room });
        return;
      }

      if (method === "GET" && pathname === "/api/swarm/events") {
        const roomId = cleanStr(parsed.searchParams.get("roomId") || "", 64);
        const after = Number.parseInt(parsed.searchParams.get("after") || "0", 10) || 0;
        const limit = Number.parseInt(parsed.searchParams.get("limit") || "200", 10) || 200;
        const token = extractBearer(req);
        const data = store.listEvents(roomId, token, after, limit);
        sendJson(res, 200, { ok: true, ...data });
        return;
      }

      if (method === "POST" && pathname === "/api/swarm/events") {
        const body = await readJson(req);
        const roomId = cleanStr(body.roomId || parsed.searchParams.get("roomId") || "", 64);
        const token = extractBearer(req);
        const { event, replay } = store.appendEvent(roomId, token, body);
        if (!replay) broadcastSse(roomId, event);
        sendJson(res, 200, { ok: true, replay, event });
        return;
      }

      if (method === "GET" && pathname === "/api/swarm/stream") {
        const roomId = cleanStr(parsed.searchParams.get("roomId") || "", 64);
        const token = extractBearer(req) || cleanStr(parsed.searchParams.get("token") || "", 256);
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
      sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : "中继服务异常" });
    }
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
    close: async () => {
      clearInterval(heartbeat);
      for (const clients of sseClientsByRoom.values()) {
        for (const r of clients) {
          try { r.end(); } catch {}
        }
      }
      sseClientsByRoom.clear();
      await new Promise((done) => server.close(() => done()));
      store.close();
    },
  };
}

// Standalone CLI execution (e.g. on Aliyun ECS)
const isMain = process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url));
if (isMain) {
  const args = process.argv.slice(2);
  const readFlag = (name, fallback) => {
    const idx = args.indexOf(name);
    return idx >= 0 && args[idx + 1] ? args[idx + 1] : fallback;
  };
  const host = readFlag("--host", process.env.SWARM_RELAY_HOST || "0.0.0.0");
  const port = Number.parseInt(readFlag("--port", process.env.SWARM_RELAY_PORT || "18960"), 10) || 18960;
  const dataDir = readFlag("--data", process.env.SWARM_RELAY_DATA || join(process.cwd(), "swarm-relay-data"));
  const adminToken = readFlag("--admin-token", process.env.SWARM_RELAY_ADMIN_TOKEN || "");

  const relay = await startSwarmRelayServer({ host, port, dataDir, adminToken });
  console.log(`[exo-swarm-relay] listening on http://${host}:${relay.port} (data=${resolve(dataDir)}, e2ee=aes-256-gcm-v1)`);
  const shutdown = async () => {
    await relay.close().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}
