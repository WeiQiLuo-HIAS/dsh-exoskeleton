/**
 * Multi-Person Swarm Channel Adapter Layer (`daemon/swarm-channel-adapter.mjs`).
 *
 * Unifies three interchangeable transports behind one minimal contract (`list`, `append`, `subscribe`, `close`):
 *   1. `local`      — Zero-setup on-device SQLite room for instant single-PC practice & testing.
 *   2. `cloud_e2ee` — Self-hosted cloud relay (`scripts/swarm-relay-server.mjs`) with mandatory client-side
 *                     AES-256-GCM E2EE (reusing `exo-e2ee-v1` envelope format). Server never sees plaintext.
 *   3. `qq_bridge`  — Optional OneBot v11 / QQ Group fallback channel adapter for users without a cloud VPS.
 *
 * Also handles single-line shareable invite links (`exo-swarm://join?v=1&d=...`).
 */
import { randomBytes, randomUUID } from "node:crypto";
import { join } from "node:path";
import { computeKeyId, decryptE2eeEnvelope, encryptE2eeEnvelope } from "./e2ee-codec.mjs";
import { openSwarmRelayStore } from "../scripts/swarm-relay-server.mjs";

export const SWARM_INVITE_PROTOCOL = "exo-swarm:";

export function generateRoomCredentials({ roomName = "多人协作群", relayUrl = "", mode = "cloud_e2ee" } = {}) {
  const roomId = `swarm-${randomBytes(6).toString("hex")}`;
  const roomToken = randomBytes(24).toString("base64url");
  const roomKey = randomBytes(32).toString("base64");
  return {
    v: 1,
    mode,
    roomId,
    roomName: String(roomName || "多人协作群").trim().slice(0, 80) || "多人协作群",
    relayUrl: String(relayUrl || "").trim().replace(/\/+$/, ""),
    roomToken,
    roomKey,
  };
}

export function encodeSwarmInviteUri(config) {
  const payload = {
    v: 1,
    mode: config.mode || "cloud_e2ee",
    roomId: String(config.roomId || "").trim(),
    roomName: String(config.roomName || "").trim(),
    relayUrl: String(config.relayUrl || "").trim().replace(/\/+$/, ""),
    roomToken: String(config.roomToken || "").trim(),
    roomKey: String(config.roomKey || "").trim(),
  };
  if (!payload.roomId || !payload.roomToken || !payload.roomKey) {
    throw new Error("生成邀请链接缺少 roomId / roomToken / roomKey");
  }
  return `exo-swarm://join?v=1&d=${Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")}`;
}

export function decodeSwarmInviteUri(rawUri) {
  const text = String(rawUri || "").trim();
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    throw new Error("邀请链接格式无效，请完整复制 exo-swarm://join?... 链接");
  }
  if (parsed.protocol !== SWARM_INVITE_PROTOCOL || parsed.hostname !== "join") {
    throw new Error("不是有效的多人协作邀请链接（需以 exo-swarm://join 开头）");
  }
  const d = parsed.searchParams.get("d") || "";
  if (!d) throw new Error("邀请链接缺少房间参数");
  let data;
  try {
    data = JSON.parse(Buffer.from(d, "base64url").toString("utf8"));
  } catch {
    throw new Error("邀请链接内容损坏，请让房主重新复制");
  }
  if (!data || typeof data !== "object" || !data.roomId || !data.roomToken || !data.roomKey) {
    throw new Error("邀请链接缺少必要房间凭据");
  }
  const keyBuf = Buffer.from(String(data.roomKey), "base64");
  if (keyBuf.length !== 32) throw new Error("邀请链接加密密钥长度无效");
  const relayUrl = String(data.relayUrl || "").trim().replace(/\/+$/, "");
  if (relayUrl) {
    let u;
    try { u = new URL(relayUrl); } catch { throw new Error("邀请链接中的中继地址无效"); }
    if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("中继地址仅支持 http 或 https");
  }
  return {
    v: 1,
    mode: data.mode === "local" ? "local" : data.mode === "qq_bridge" ? "qq_bridge" : "cloud_e2ee",
    roomId: String(data.roomId).trim(),
    roomName: String(data.roomName || data.roomId).trim().slice(0, 80),
    relayUrl,
    roomToken: String(data.roomToken).trim(),
    roomKey: String(data.roomKey).trim(),
  };
}

function keyPair(roomKeyBase64) {
  const keyBuf = Buffer.from(String(roomKeyBase64 || ""), "base64");
  if (keyBuf.length !== 32) throw new Error("房间加密密钥必须为 32 字节");
  return { keyBuf, keyId: computeKeyId(keyBuf) };
}

export function encryptSwarmPayload(roomKeyBase64, plaintextObj, eventId) {
  const { keyBuf, keyId } = keyPair(roomKeyBase64);
  return encryptE2eeEnvelope({
    keyBuf,
    keyId,
    plaintextObj,
    ts: Date.now(),
    nonce: String(eventId || randomUUID()),
  });
}

export function decryptSwarmPayload(roomKeyBase64, cipherEnvelope) {
  const { keyBuf, keyId } = keyPair(roomKeyBase64);
  return decryptE2eeEnvelope({ keyBuf, keyId, envelope: cipherEnvelope });
}

function hydrateDecrypted(rawEvent, roomKey) {
  let payload = null;
  let decryptError = "";
  try {
    payload = decryptSwarmPayload(roomKey, rawEvent.cipher);
  } catch (err) {
    decryptError = err instanceof Error ? err.message : "密文解密失败";
  }
  return {
    roomId: rawEvent.roomId,
    seq: rawEvent.seq,
    eventId: rawEvent.eventId,
    kind: rawEvent.kind,
    senderId: rawEvent.senderId,
    senderName: rawEvent.senderName,
    senderKind: rawEvent.senderKind,
    mentions: Array.isArray(rawEvent.mentions) ? rawEvent.mentions : [],
    at: rawEvent.at,
    payload: payload || { text: "[无法解密的消息]" },
    ...(decryptError ? { decryptError } : {}),
  };
}

/**
 * 1. Local on-device SQLite channel (instant single-PC practice / zero network dependency).
 */
export function createLocalSwarmChannel({ exoHome, roomId, roomToken, roomKey, roomName = "本机演练群" }) {
  const dbPath = exoHome ? join(exoHome, "team-swarm", "local-rooms.sqlite") : ":memory:";
  const store = openSwarmRelayStore(dbPath);
  store.ensureRoom({ roomId, roomToken, roomName });
  const listeners = new Set();

  return {
    mode: "local",
    roomId,
    async ensureReady() {
      return { ok: true, mode: "local", roomId };
    },
    async list(after = 0, limit = 200) {
      const res = store.listEvents(roomId, roomToken, after, limit);
      return {
        roomId: res.roomId,
        roomName: res.roomName,
        latestSeq: res.latestSeq,
        events: res.events.map((ev) => hydrateDecrypted(ev, roomKey)),
      };
    },
    async append({ eventId = randomUUID(), kind, senderId, senderName, senderKind = "human", mentions = [], payload }) {
      const cipher = encryptSwarmPayload(roomKey, payload, eventId);
      const { event, replay } = store.appendEvent(roomId, roomToken, {
        eventId,
        kind,
        senderId,
        senderName,
        senderKind,
        mentions,
        cipher,
      });
      const hydrated = hydrateDecrypted(event, roomKey);
      if (!replay) {
        for (const fn of [...listeners]) {
          try { fn(hydrated); } catch {}
        }
      }
      return { replay, event: hydrated };
    },
    subscribe(onEvent) {
      listeners.add(onEvent);
      return () => listeners.delete(onEvent);
    },
    async close() {
      listeners.clear();
      store.close();
    },
  };
}

/**
 * 2. Self-hosted Cloud E2EE Relay channel (Aliyun ECS / LAN / any HTTPS relay).
 */
export function createCloudE2eeSwarmChannel({
  relayUrl,
  roomId,
  roomToken,
  roomKey,
  roomName = "",
  adminToken = "",
  fetchFn = globalThis.fetch,
}) {
  const baseUrl = String(relayUrl || "").trim().replace(/\/+$/, "");
  if (!baseUrl) throw new Error("缺少云中继地址 (relayUrl)");
  const headers = {
    "content-type": "application/json; charset=utf-8",
    authorization: `Bearer ${roomToken}`,
    ...(adminToken ? { "x-swarm-admin": adminToken } : {}),
  };

  async function reqJson(method, path, body, timeoutMs = 12_000) {
    const res = await fetchFn(`${baseUrl}${path}`, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data?.ok === false) {
      throw new Error(data?.error || `中继请求失败 (HTTP ${res.status})`);
    }
    return data;
  }

  return {
    mode: "cloud_e2ee",
    roomId,
    relayUrl: baseUrl,
    async ensureReady({ createIfMissing = false } = {}) {
      if (createIfMissing) {
        return reqJson("POST", "/api/swarm/rooms", { roomId, roomToken, roomName });
      }
      await reqJson("GET", `/api/swarm/events?roomId=${encodeURIComponent(roomId)}&after=0&limit=1`);
      return { ok: true, mode: "cloud_e2ee", roomId };
    },
    async list(after = 0, limit = 200) {
      const data = await reqJson(
        "GET",
        `/api/swarm/events?roomId=${encodeURIComponent(roomId)}&after=${Math.max(0, after)}&limit=${limit}`,
      );
      return {
        roomId: data.roomId || roomId,
        roomName: data.roomName || roomName,
        latestSeq: Number(data.latestSeq || 0),
        events: (Array.isArray(data.events) ? data.events : []).map((ev) => hydrateDecrypted(ev, roomKey)),
      };
    },
    async append({ eventId = randomUUID(), kind, senderId, senderName, senderKind = "human", mentions = [], payload }) {
      const cipher = encryptSwarmPayload(roomKey, payload, eventId);
      const data = await reqJson("POST", "/api/swarm/events", {
        roomId,
        eventId,
        kind,
        senderId,
        senderName,
        senderKind,
        mentions,
        cipher,
      });
      return {
        replay: Boolean(data.replay),
        event: hydrateDecrypted(data.event, roomKey),
      };
    },
    subscribe(onEvent, { onStatus } = {}) {
      let closed = false;
      let abort = null;
      let reconnectTimer = null;

      async function pump() {
        while (!closed) {
          abort = new AbortController();
          try {
            const url = `${baseUrl}/api/swarm/stream?roomId=${encodeURIComponent(roomId)}`;
            const res = await fetchFn(url, {
              method: "GET",
              headers: { authorization: `Bearer ${roomToken}`, accept: "text/event-stream" },
              signal: abort.signal,
            });
            if (!res.ok || !res.body) throw new Error(`SSE HTTP ${res.status}`);
            onStatus?.("connected");
            const reader = res.body.getReader();
            const decoder = new TextDecoder();
            let buf = "";
            while (!closed) {
              const { done, value } = await reader.read();
              if (done) break;
              buf += decoder.decode(value, { stream: true });
              let idx;
              while ((idx = buf.indexOf("\n\n")) >= 0) {
                const chunk = buf.slice(0, idx);
                buf = buf.slice(idx + 2);
                const dataLine = chunk.split(/\r?\n/).find((l) => l.startsWith("data:"));
                if (!dataLine) continue;
                try {
                  const parsed = JSON.parse(dataLine.slice(5).trim());
                  if (parsed?.eventId && parsed?.cipher) {
                    onEvent(hydrateDecrypted(parsed, roomKey));
                  }
                } catch {}
              }
            }
          } catch {
            if (!closed) onStatus?.("reconnecting");
          }
          if (closed) break;
          await new Promise((r) => {
            reconnectTimer = setTimeout(r, 2500);
            reconnectTimer.unref?.();
          });
        }
      }

      void pump();
      return () => {
        closed = true;
        try { abort?.abort(); } catch {}
        if (reconnectTimer) clearTimeout(reconnectTimer);
      };
    },
    async close() {},
  };
}

/**
 * 3. Optional QQ / OneBot v11 Fallback Channel Adapter (zero-cost public fallback).
 * Mirrors room events into a local SQLite log while bridging outbound messages to an
 * OneBot v11 HTTP endpoint (`POST /send_group_msg`) and accepting inbound OneBot webhook events.
 */
export function createQqOneBotSwarmChannel({
  exoHome,
  roomId,
  roomToken,
  roomKey,
  roomName = "QQ 群保底通道",
  oneBotHttpUrl = "",
  qqGroupId = "",
  oneBotAccessToken = "",
  fetchFn = globalThis.fetch,
}) {
  const local = createLocalSwarmChannel({ exoHome, roomId, roomToken, roomKey, roomName });
  const baseUrl = String(oneBotHttpUrl || "").trim().replace(/\/+$/, "");
  const numericGroup = Number.parseInt(String(qqGroupId || "").trim(), 10);

  async function mirrorToQq(senderName, text) {
    if (!baseUrl || !Number.isSafeInteger(numericGroup) || numericGroup <= 0) return { mirrored: false, reason: "qq_unconfigured" };
    const headers = {
      "content-type": "application/json; charset=utf-8",
      ...(oneBotAccessToken ? { authorization: `Bearer ${oneBotAccessToken}` } : {}),
    };
    const res = await fetchFn(`${baseUrl}/send_group_msg`, {
      method: "POST",
      headers,
      body: JSON.stringify({ group_id: numericGroup, message: `[${senderName}] ${text}` }),
      signal: AbortSignal.timeout(8000),
    });
    return { mirrored: res.ok, status: res.status };
  }

  return {
    mode: "qq_bridge",
    roomId,
    qqGroupId: Number.isSafeInteger(numericGroup) ? String(numericGroup) : "",
    configured: Boolean(baseUrl && Number.isSafeInteger(numericGroup) && numericGroup > 0),
    async ensureReady() {
      return {
        ok: true,
        mode: "qq_bridge",
        roomId,
        configured: Boolean(baseUrl && Number.isSafeInteger(numericGroup) && numericGroup > 0),
      };
    },
    list: (after, limit) => local.list(after, limit),
    async append(input) {
      const saved = await local.append(input);
      if (!saved.replay && input?.payload?.text && !input?.payload?.fromQqWebhook) {
        try {
          await mirrorToQq(input.senderName || input.senderId, String(input.payload.text).slice(0, 1500));
        } catch {}
      }
      return saved;
    },
    async ingestOneBotEvent(oneBotPayload) {
      if (!oneBotPayload || oneBotPayload.post_type !== "message" || oneBotPayload.message_type !== "group") {
        return { ignored: true };
      }
      if (Number.isSafeInteger(numericGroup) && Number(oneBotPayload.group_id) !== numericGroup) {
        return { ignored: true };
      }
      const rawText = String(oneBotPayload.raw_message || oneBotPayload.message || "").trim();
      if (!rawText) return { ignored: true };
      const senderId = `qq:${String(oneBotPayload.user_id || "unknown")}`;
      const senderName = String(oneBotPayload.sender?.card || oneBotPayload.sender?.nickname || senderId).trim();
      const mentions = [];
      for (const m of rawText.matchAll(/@([^\s@，。,！!？?：:]{1,32})/g)) {
        mentions.push(m[1]);
      }
      const eventId = `qq-${oneBotPayload.message_id || randomUUID()}`;
      return local.append({
        eventId,
        kind: "chat",
        senderId,
        senderName,
        senderKind: "human",
        mentions,
        payload: { text: rawText, fromQqWebhook: true },
      });
    },
    subscribe: (onEvent) => local.subscribe(onEvent),
    close: () => local.close(),
  };
}
