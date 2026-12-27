/**
 * Open-Source 4-Verb Pluggable External IM Bridge Protocol (`exo-im-bridge-v1`)
 * (`daemon/im-bridge-adapter.mjs`).
 *
 * Pure Node 24 ESM, zero third-party dependencies, zero platform lock-in.
 * Core never hardcodes QQ, Feishu, DingTalk, Discord, Slack, or Telegram.
 *
 * 4-verb contract for any external IM bridge adapter:
 *   1. `verifyInbound(req, rawBody)` -> `{ ok, error? }`
 *   2. `parseIncoming(body, headers)` -> `null | { externalRoomId, externalMsgId, senderId, senderName, text, mentions, mentionSource?, attachments?, at }`
 *   3. `sendOutgoing(target, msg)` -> `Promise<{ ok, externalMsgId?, error? }>`
 *   4. `capabilities()` -> `{ supportsMentions, supportsAttachments, supportsThread, ... }`
 *
 * Three explicit trust tiers (with honest plaintext boundary copy):
 *   - `native_e2ee`         — Native end-to-end encrypted room (zero-knowledge relay)
 *   - `opaque_transport`    — Ciphertext-wrapped transport (external relay sees opaque payload only)
 *   - `plaintext_im_bridge` — External IM platform sees plaintext (honest warning enforced)
 *
 * Deterministic 2-layer anti-echo loop guard + anti-false-wakeup:
 *   Layer 1: Register `(roomId, eventId, adapterId)` + content fingerprints BEFORE outbound send,
 *            then backfill `externalMsgId` after send; matching echoes ONLY update delivery receipts
 *            and NEVER re-emit into room or re-broadcast.
 *   Layer 2: Every inbound message is tagged `origin: "im:<adapterId>"`, and outgoing broadcast
 *            strictly skips the originating `adapterId`.
 *   Anti-false-wakeup: Structured platform mentions take precedence; casual plaintext `@all`
 *            copied into prose is never promoted to a strong wakeup mention.
 */
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteJson, readJsonSafe } from "../core/shared-fs.mjs";

export const IM_BRIDGE_PROTOCOL = "exo-im-bridge-v1";

export const TRUST_MODES = Object.freeze([
  "native_e2ee",
  "opaque_transport",
  "plaintext_im_bridge",
]);

export const TRUST_MODE_NOTICES = Object.freeze({
  native_e2ee: "原生端到端加密通道：房间密钥仅保存在成员本地，服务器看不到任何聊天明文与元数据。",
  opaque_transport: "不透明密文中转通道：外骨骼先在本地加密再经外部通道搬运，传输层看不到业务明文。",
  plaintext_im_bridge: "消息将经由外部聊天平台转发，外部平台服务器可见聊天明文，请勿在此群发送密码、密钥或机密原文。",
});

export const PLAINTEXT_IM_HONEST_NOTICE = TRUST_MODE_NOTICES.plaintext_im_bridge;

const SAFE_ADAPTER_ID_RE = /^[a-z0-9][a-z0-9._-]{1,63}$/;
const DEFAULT_ECHO_TTL_MS = 120_000;
const DEFAULT_MAX_DEDUP_ENTRIES = 2000;
const BROADCAST_MENTION_WORDS = new Set([
  "all",
  "everyone",
  "here",
  "channel",
  "所有人",
  "全体",
  "全体成员",
  "全员",
  "全员ai",
]);

export function normalizeTrustMode(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "native_e2ee") return "native_e2ee";
  if (s === "opaque_transport" || s === "e2ee_wrapped") return "opaque_transport";
  if (s === "plaintext_im_bridge" || s === "plaintext_external_im") return "plaintext_im_bridge";
  throw new TypeError(`无效的信任标签 trustMode：${raw || "(空)"}（仅支持 ${TRUST_MODES.join(" / ")}）`);
}

function sha256Hex(v) {
  return createHash("sha256").update(String(v || ""), "utf8").digest("hex");
}

function safeEqualStr(a, b) {
  const sa = String(a || "");
  const sb = String(b || "");
  if (!sa || sa.length !== sb.length) return false;
  try {
    return timingSafeEqual(Buffer.from(sa, "utf8"), Buffer.from(sb, "utf8"));
  } catch {
    return false;
  }
}

function headerValue(headers, name) {
  if (!headers || typeof headers !== "object") return "";
  const wanted = String(name || "").toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== wanted) continue;
    return Array.isArray(v) ? String(v[0] || "").trim() : String(v || "").trim();
  }
  return "";
}

function normalizeEchoText(text) {
  return String(text || "")
    .replace(/\r\n/g, "\n")
    .replace(/\s+/g, " ")
    .trim();
}

function stripLeadingSenderPrefix(text) {
  // Common bridge formatting like `[Alice] hello` or `Alice: hello`
  return normalizeEchoText(text)
    .replace(/^\[[^\]]{1,48}\]\s*/, "")
    .replace(/^[^:\n]{1,32}[:：]\s*/, "")
    .trim();
}

function redactSummaryText(text, maxLen = 180) {
  const clean = String(text || "")
    .replace(/\b(?:sk-[a-zA-Z0-9_-]{12,}|ghp_[a-zA-Z0-9]{16,}|Bearer\s+[a-zA-Z0-9._-]{16,})\b/gi, "[已脱敏凭据]")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}

/**
 * Resolve mentions with strict anti-false-wakeup semantics:
 * - Structured platform mentions always take precedence.
 * - Casual plaintext `@all` / `@everyone` / `@所有人` copied in prose is NEVER promoted to wakeup.
 */
export function resolveBridgeMentions({
  structuredMentions = null,
  text = "",
  allowPlaintextMentions = false,
} = {}) {
  const ignoredPlaintextBroadcastMentions = [];
  if (Array.isArray(structuredMentions)) {
    const cleaned = [...new Set(
      structuredMentions.map((m) => String(m || "").trim().replace(/^@+/, "")).filter(Boolean),
    )].slice(0, 32);
    return {
      mentions: cleaned,
      mentionSource: cleaned.length > 0 ? "structured" : "none",
      ignoredPlaintextBroadcastMentions,
    };
  }

  const found = [];
  for (const m of String(text || "").matchAll(/(?:^|[\s(（\[【])@([^\s@，。,！!？?：:()（）\[\]【】]{1,32})/g)) {
    const target = m[1].trim();
    if (!target) continue;
    if (BROADCAST_MENTION_WORDS.has(target.toLowerCase())) {
      ignoredPlaintextBroadcastMentions.push(target);
      continue;
    }
    if (allowPlaintextMentions) found.push(target);
  }
  const unique = [...new Set(found)].slice(0, 32);
  return {
    mentions: unique,
    mentionSource: unique.length > 0 ? "text" : "none",
    ignoredPlaintextBroadcastMentions: [...new Set(ignoredPlaintextBroadcastMentions)],
  };
}

export function validateImBridgeAdapter(adapter) {
  if (!adapter || typeof adapter !== "object") {
    throw new TypeError("IM 桥适配器必须是对象");
  }
  const id = String(adapter.id || "").trim();
  if (!SAFE_ADAPTER_ID_RE.test(id)) {
    throw new TypeError(`IM 桥适配器 id 无效：${id || "(空)"}`);
  }
  if (typeof adapter.name !== "string" || !adapter.name.trim()) {
    throw new TypeError(`IM 桥适配器 ${id} 缺少 name`);
  }
  const trustMode = normalizeTrustMode(adapter.trustMode);
  for (const verb of ["verifyInbound", "parseIncoming", "sendOutgoing", "capabilities"]) {
    if (typeof adapter[verb] !== "function") {
      throw new TypeError(`IM 桥适配器 ${id} 缺少标准 4 动词之一：${verb}()`);
    }
  }
  return { adapter, trustMode };
}

// ==================== ImBridgeRegistry ====================

export class ImBridgeRegistry {
  constructor() {
    this._adapters = new Map();
  }

  register(adapter, { override = false } = {}) {
    const { trustMode } = validateImBridgeAdapter(adapter);
    if (!override && this._adapters.has(adapter.id)) {
      throw new Error(`IM 桥适配器已注册：${adapter.id}`);
    }
    const wrapped = {
      ...adapter,
      trustMode,
      honestNotice: adapter.honestNotice || TRUST_MODE_NOTICES[trustMode],
    };
    this._adapters.set(adapter.id, wrapped);
    return wrapped;
  }

  unregister(id) {
    return this._adapters.delete(String(id || "").trim());
  }

  get(id) {
    return this._adapters.get(String(id || "").trim()) || null;
  }

  list() {
    return [...this._adapters.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((a) => ({
        id: a.id,
        name: a.name,
        protocol: IM_BRIDGE_PROTOCOL,
        trustMode: a.trustMode,
        honestNotice: a.honestNotice,
        capabilities: a.capabilities(),
      }));
  }
}

export function createImBridgeRegistry() {
  return new ImBridgeRegistry();
}

// ==================== Zero-Code Community JSON Webhook Bridge ====================

function getPathValue(obj, dottedPath) {
  if (!obj || typeof obj !== "object" || !dottedPath) return undefined;
  let cur = obj;
  for (const seg of String(dottedPath).split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = cur[seg];
  }
  return cur;
}

function renderTemplate(template, vars) {
  if (typeof template === "string") {
    return template.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k) => (vars[k] !== undefined ? String(vars[k]) : ""));
  }
  if (Array.isArray(template)) return template.map((item) => renderTemplate(item, vars));
  if (template && typeof template === "object") {
    const out = {};
    for (const [k, v] of Object.entries(template)) out[k] = renderTemplate(v, vars);
    return out;
  }
  return template;
}

export function createCustomWebhookBridgeAdapter(manifest, { fetchFn = globalThis.fetch } = {}) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("社区 IM 桥清单必须是 JSON 对象");
  }
  const id = String(manifest.id || "").trim();
  if (!SAFE_ADAPTER_ID_RE.test(id)) throw new Error(`社区 IM 桥 id 无效：${id || "(空)"}`);
  const name = String(manifest.name || id).trim().slice(0, 80);
  const trustMode = normalizeTrustMode(manifest.trustMode || "plaintext_im_bridge");
  const outboundUrl = String(manifest.outboundUrl || manifest.webhookUrl || "").trim();
  if (outboundUrl) {
    let u;
    try { u = new URL(outboundUrl); } catch { throw new Error(`社区 IM 桥 ${id} 的 outboundUrl 无效`); }
    if (u.protocol !== "http:" && u.protocol !== "https:") {
      throw new Error(`社区 IM 桥 ${id} 的 outboundUrl 仅支持 http/https`);
    }
  }
  const secret = String(manifest.secret || manifest.webhookSecret || "").trim();
  const secretHeader = String(manifest.secretHeader || "x-bridge-secret").toLowerCase();
  const signatureMode = String(manifest.signatureMode || "token").toLowerCase(); // "token" | "hmac-sha256" | "hmac-sha1"
  const outboundHeaders = manifest.headers && typeof manifest.headers === "object" ? manifest.headers : {};
  const fields = manifest.fields && typeof manifest.fields === "object" ? manifest.fields : {};

  return {
    id,
    name,
    trustMode,
    honestNotice: manifest.honestNotice || TRUST_MODE_NOTICES[trustMode],
    verifyInbound(req, rawBody = "") {
      if (!secret) return { ok: true };
      const headers = req?.headers || {};
      const bearer = headerValue(headers, "authorization").replace(/^Bearer\s+/i, "").trim();
      const hdrVal = headerValue(headers, secretHeader) || bearer;

      if (signatureMode === "hmac-sha256" || signatureMode === "hmac-sha1") {
        const algo = signatureMode === "hmac-sha1" ? "sha1" : "sha256";
        const sigHdr = headerValue(headers, manifest.signatureHeader || (algo === "sha1" ? "x-signature" : "x-bridge-signature"));
        const rawHex = sigHdr.replace(/^(?:sha1|sha256)=/i, "").trim();
        const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
        const expected = createHmac(algo, secret).update(rawBuf).digest("hex");
        if (!safeEqualStr(rawHex.toLowerCase(), expected.toLowerCase())) {
          return { ok: false, error: `外部 IM Webhook ${algo.toUpperCase()} 签名校验失败` };
        }
        return { ok: true };
      }

      if (!safeEqualStr(hdrVal, secret)) {
        return { ok: false, error: "外部 IM Webhook 访问密钥无效" };
      }
      return { ok: true };
    },
    parseIncoming(body) {
      if (!body || typeof body !== "object") return null;
      const text = String(getPathValue(body, fields.text || "text") ?? body.content ?? body.message ?? "").trim();
      if (!text) return null;
      const externalRoomId = String(getPathValue(body, fields.roomId || "roomId") ?? body.chatId ?? body.groupId ?? "").trim();
      const externalMsgId = String(getPathValue(body, fields.msgId || "msgId") ?? body.messageId ?? body.id ?? "").trim() || randomUUID();
      const senderId = String(getPathValue(body, fields.senderId || "senderId") ?? body.userId ?? "external").trim();
      const senderName = String(getPathValue(body, fields.senderName || "senderName") ?? body.userName ?? senderId).trim();
      const rawMentions = getPathValue(body, fields.mentions || "mentions");
      const structuredMentions = Array.isArray(rawMentions)
        ? rawMentions.map((m) => (typeof m === "string" ? m : String(m?.name || m?.username || m?.id || "")))
        : null;
      const { mentions, mentionSource } = resolveBridgeMentions({
        structuredMentions,
        text,
        allowPlaintextMentions: Boolean(manifest.allowPlaintextMentions),
      });
      return {
        externalRoomId,
        externalMsgId,
        senderId,
        senderName,
        text,
        mentions,
        mentionSource,
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        at: typeof body.at === "string" ? body.at : new Date().toISOString(),
      };
    },
    async sendOutgoing(target, msg) {
      if (!outboundUrl) {
        return { ok: false, error: `社区 IM 桥 ${id} 未配置 outboundUrl` };
      }
      const vars = {
        externalRoomId: target?.externalRoomId || "",
        eventId: msg?.eventId || "",
        senderName: msg?.senderName || "",
        text: msg?.text || "",
        formattedText: msg?.senderName ? `[${msg.senderName}] ${msg.text || ""}` : String(msg?.text || ""),
      };
      const payload = manifest.payloadTemplate
        ? renderTemplate(manifest.payloadTemplate, vars)
        : {
          roomId: vars.externalRoomId,
          eventId: vars.eventId,
          senderName: vars.senderName,
          text: vars.formattedText,
        };
      const res = await fetchFn(outboundUrl, {
        method: String(manifest.method || "POST").toUpperCase(),
        headers: {
          "content-type": "application/json; charset=utf-8",
          ...outboundHeaders,
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(Number(manifest.timeoutMs) || 8000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        return { ok: false, error: data?.error || `外发 Webhook 返回 HTTP ${res.status}` };
      }
      const externalMsgId = String(
        getPathValue(data, fields.responseMsgId || "externalMsgId")
        ?? data?.messageId
        ?? data?.data?.message_id
        ?? data?.id
        ?? "",
      ).trim();
      return { ok: true, ...(externalMsgId ? { externalMsgId } : {}) };
    },
    capabilities() {
      return {
        supportsMentions: manifest.supportsMentions !== false,
        supportsAttachments: Boolean(manifest.supportsAttachments),
        supportsThread: Boolean(manifest.supportsThread),
        trustMode,
        honestNotice: manifest.honestNotice || TRUST_MODE_NOTICES[trustMode],
      };
    },
  };
}

// ==================== ImBridgeHub (Persistent Dedup + Anti-Echo + Multi-Bridge Router) ====================

function makeExternalDedupKey(adapterId, externalRoomId, externalMsgId) {
  return `${String(adapterId || "").trim()}\0${String(externalRoomId || "").trim()}\0${String(externalMsgId || "").trim()}`;
}

function makeRoomExternalFallbackKey(roomId, adapterId, externalMsgId) {
  return `${String(roomId || "").trim()}\0${String(adapterId || "").trim()}\0${String(externalMsgId || "").trim()}`;
}

function createPersistentDedupStore({ dedupPath = "", maxEntries = DEFAULT_MAX_DEDUP_ENTRIES } = {}) {
  const limit = Number.isInteger(maxEntries) && maxEntries > 0 ? maxEntries : DEFAULT_MAX_DEDUP_ENTRIES;
  // Ordered FIFO array of records:
  // { adapterId, externalRoomId, externalMsgId, roomId, eventId, direction, status, createdAt, sentAt, echoConfirmedAt }
  const entries = [];
  const byExternalKey = new Map();
  const byRoomExternalKey = new Map();
  const byEventKey = new Map();

  function indexEntry(rec) {
    if (rec.roomId && rec.adapterId && rec.eventId) {
      byEventKey.set(`${rec.roomId}\0${rec.adapterId}\0${rec.eventId}`, rec);
    }
    if (rec.externalMsgId) {
      if (rec.externalRoomId) {
        byExternalKey.set(makeExternalDedupKey(rec.adapterId, rec.externalRoomId, rec.externalMsgId), rec);
      }
      if (rec.roomId) {
        byRoomExternalKey.set(makeRoomExternalFallbackKey(rec.roomId, rec.adapterId, rec.externalMsgId), rec);
      }
    }
  }

  function unindexEntry(rec) {
    if (rec.roomId && rec.adapterId && rec.eventId) {
      const k = `${rec.roomId}\0${rec.adapterId}\0${rec.eventId}`;
      if (byEventKey.get(k) === rec) byEventKey.delete(k);
    }
    if (rec.externalMsgId) {
      if (rec.externalRoomId) {
        const k = makeExternalDedupKey(rec.adapterId, rec.externalRoomId, rec.externalMsgId);
        if (byExternalKey.get(k) === rec) byExternalKey.delete(k);
      }
      if (rec.roomId) {
        const k = makeRoomExternalFallbackKey(rec.roomId, rec.adapterId, rec.externalMsgId);
        if (byRoomExternalKey.get(k) === rec) byRoomExternalKey.delete(k);
      }
    }
  }

  function persist() {
    if (!dedupPath) return;
    try {
      atomicWriteJson(dedupPath, {
        version: 1,
        maxEntries: limit,
        updatedAt: new Date().toISOString(),
        entries,
      });
    } catch {
      // Never crash message handling on transient disk write failure
    }
  }

  function trimFifo() {
    while (entries.length > limit) {
      const oldest = entries.shift();
      if (oldest) unindexEntry(oldest);
    }
  }

  // Hydrate persisted mapping on startup (survives daemon restarts and >120s delayed platform retries)
  if (dedupPath) {
    const saved = readJsonSafe(dedupPath, null);
    if (saved && Array.isArray(saved.entries)) {
      for (const raw of saved.entries.slice(-limit)) {
        if (!raw || typeof raw !== "object") continue;
        const rec = {
          adapterId: String(raw.adapterId || "").trim(),
          externalRoomId: String(raw.externalRoomId || "").trim(),
          externalMsgId: String(raw.externalMsgId || "").trim(),
          roomId: String(raw.roomId || "").trim(),
          eventId: String(raw.eventId || "").trim(),
          direction: raw.direction === "inbound" ? "inbound" : "outbound",
          status: String(raw.status || "sent"),
          createdAt: Number(raw.createdAt) || 0,
          sentAt: Number(raw.sentAt) || 0,
          echoConfirmedAt: Number(raw.echoConfirmedAt) || 0,
        };
        if (!rec.adapterId || (!rec.externalMsgId && !rec.eventId)) continue;
        entries.push(rec);
        indexEntry(rec);
      }
    }
  }

  return {
    dedupPath,
    size: () => entries.length,
    findByExternal({ adapterId, externalRoomId = "", externalMsgId = "", roomId = "" }) {
      const cleanMsg = String(externalMsgId || "").trim();
      if (!cleanMsg) return null;
      const cleanRoom = String(externalRoomId || "").trim();
      if (cleanRoom) {
        const exact = byExternalKey.get(makeExternalDedupKey(adapterId, cleanRoom, cleanMsg));
        if (exact) return exact;
      }
      if (roomId) {
        return byRoomExternalKey.get(makeRoomExternalFallbackKey(roomId, adapterId, cleanMsg)) || null;
      }
      return null;
    },
    findByEvent(roomId, adapterId, eventId) {
      return byEventKey.get(`${String(roomId || "").trim()}\0${String(adapterId || "").trim()}\0${String(eventId || "").trim()}`) || null;
    },
    upsert(record) {
      let existing = null;
      if (record.roomId && record.adapterId && record.eventId) {
        existing = this.findByEvent(record.roomId, record.adapterId, record.eventId);
      }
      if (!existing && record.externalMsgId) {
        existing = this.findByExternal(record);
      }
      if (existing) {
        if (record.externalRoomId && !existing.externalRoomId) existing.externalRoomId = String(record.externalRoomId).trim();
        if (record.externalMsgId && !existing.externalMsgId) existing.externalMsgId = String(record.externalMsgId).trim();
        if (record.status) existing.status = record.status;
        if (record.sentAt) existing.sentAt = record.sentAt;
        if (record.echoConfirmedAt) existing.echoConfirmedAt = record.echoConfirmedAt;
        indexEntry(existing);
        persist();
        return existing;
      }
      const fresh = {
        adapterId: String(record.adapterId || "").trim(),
        externalRoomId: String(record.externalRoomId || "").trim(),
        externalMsgId: String(record.externalMsgId || "").trim(),
        roomId: String(record.roomId || "").trim(),
        eventId: String(record.eventId || "").trim(),
        direction: record.direction === "inbound" ? "inbound" : "outbound",
        status: String(record.status || "pending"),
        createdAt: Number(record.createdAt) || Date.now(),
        sentAt: Number(record.sentAt) || 0,
        echoConfirmedAt: Number(record.echoConfirmedAt) || 0,
      };
      entries.push(fresh);
      indexEntry(fresh);
      trimFifo();
      persist();
      return fresh;
    },
    bindExternalId(record, externalMsgId, externalRoomId = "") {
      const cleanId = String(externalMsgId || "").trim();
      if (!cleanId) return record;
      record.externalMsgId = cleanId;
      if (externalRoomId && !record.externalRoomId) {
        record.externalRoomId = String(externalRoomId).trim();
      }
      indexEntry(record);
      persist();
      return record;
    },
    markUpdated() {
      persist();
    },
  };
}

export function createImBridgeHub(options = {}) {
  const registry = options.registry || createImBridgeRegistry();
  const echoTtlMs = Number(options.echoTtlMs) > 0 ? Number(options.echoTtlMs) : DEFAULT_ECHO_TTL_MS;
  const maxDedupEntries = Number(options.maxDedupEntries) > 0 ? Number(options.maxDedupEntries) : DEFAULT_MAX_DEDUP_ENTRIES;
  const nowFn = typeof options.nowFn === "function" ? options.nowFn : () => Date.now();
  const fetchFn = options.fetchFn || globalThis.fetch;
  const onRoomMessage = typeof options.onRoomMessage === "function" ? options.onRoomMessage : null;
  const onDeliveryReceipt = typeof options.onDeliveryReceipt === "function" ? options.onDeliveryReceipt : null;
  const dedupPath = typeof options.dedupPath === "string" && options.dedupPath.trim()
    ? options.dedupPath.trim()
    : (typeof options.exoHome === "string" && options.exoHome.trim() ? join(options.exoHome.trim(), "im-bridges", "dedup-map.json") : "");

  // Persistent FIFO dedup mapping: (adapterId + externalRoomId + externalMsgId) <-> (roomId + eventId)
  // Survives daemon restarts and platform out-of-order/delayed webhook deliveries beyond 120s.
  const dedupStore = createPersistentDedupStore({ dedupPath, maxEntries: maxDedupEntries });

  // roomId -> Map<adapterId, { roomId, adapterId, externalRoomId, syncMode, enabled, boundAt }>
  const roomBindings = new Map();

  // Short-term content-fingerprint sliding window (catches echoes even when platform mutates externalMsgId)
  const outboundByFingerprint = new Map(); // `${roomId}\0${adapterId}\0${fp}` -> record

  function pruneExpired() {
    const cutoff = nowFn() - echoTtlMs;
    for (const [k, v] of outboundByFingerprint.entries()) {
      const ts = v.createdAt ?? 0;
      if (ts < cutoff) outboundByFingerprint.delete(k);
    }
  }

  function makeFingerprints(roomId, adapterId, text, senderName = "") {
    const fps = new Set();
    const norm = normalizeEchoText(text);
    if (!norm) return [];
    fps.add(sha256Hex(`${roomId}\0${adapterId}\0${norm}`));
    const stripped = stripLeadingSenderPrefix(norm);
    if (stripped && stripped !== norm) {
      fps.add(sha256Hex(`${roomId}\0${adapterId}\0${stripped}`));
    }
    if (senderName) {
      const prefixed = normalizeEchoText(`[${senderName}] ${norm}`);
      fps.add(sha256Hex(`${roomId}\0${adapterId}\0${prefixed}`));
      const colonPrefixed = normalizeEchoText(`${senderName}: ${norm}`);
      fps.add(sha256Hex(`${roomId}\0${adapterId}\0${colonPrefixed}`));
    }
    return [...fps];
  }

  function bindRoom({ roomId, adapterId, externalRoomId = "", syncMode = "full", enabled = true }) {
    const cleanRoom = String(roomId || "").trim();
    const cleanAdapter = String(adapterId || "").trim();
    if (!cleanRoom) throw new Error("绑定 IM 桥缺少 roomId");
    const adapter = registry.get(cleanAdapter);
    if (!adapter) throw new Error(`未注册的 IM 桥适配器：${cleanAdapter}`);
    const safeSyncMode = syncMode === "summary_only" ? "summary_only" : "full";
    let map = roomBindings.get(cleanRoom);
    if (!map) {
      map = new Map();
      roomBindings.set(cleanRoom, map);
    }
    const entry = {
      roomId: cleanRoom,
      adapterId: cleanAdapter,
      externalRoomId: String(externalRoomId || "").trim(),
      syncMode: safeSyncMode,
      enabled: Boolean(enabled),
      trustMode: adapter.trustMode,
      honestNotice: adapter.honestNotice,
      boundAt: new Date(nowFn()).toISOString(),
    };
    map.set(cleanAdapter, entry);
    return entry;
  }

  function unbindRoom(roomId, adapterId) {
    const map = roomBindings.get(String(roomId || "").trim());
    if (!map) return false;
    const removed = map.delete(String(adapterId || "").trim());
    if (map.size === 0) roomBindings.delete(String(roomId || "").trim());
    return removed;
  }

  function listRoomBindings(roomId) {
    if (roomId !== undefined) {
      const map = roomBindings.get(String(roomId || "").trim());
      return map ? [...map.values()] : [];
    }
    const all = [];
    for (const map of roomBindings.values()) all.push(...map.values());
    return all;
  }

  async function broadcastOutgoing(roomId, msg = {}) {
    pruneExpired();
    const cleanRoom = String(roomId || "").trim();
    const bindings = listRoomBindings(cleanRoom).filter((b) => b.enabled);
    const origin = String(msg.origin || "").trim();
    const skipSet = new Set(Array.isArray(msg.skipAdapters) ? msg.skipAdapters.map(String) : []);
    const eventId = String(msg.eventId || randomUUID()).trim();
    const senderName = String(msg.senderName || "外骨骼").trim();
    const rawText = String(msg.text || "");
    const results = [];

    for (const binding of bindings) {
      const adapterId = binding.adapterId;
      // Layer 2 anti-echo guard: NEVER reflect back to the originating IM adapter
      if (origin === `im:${adapterId}` || skipSet.has(adapterId)) {
        results.push({ adapterId, ok: true, skipped: true, reason: "same_origin_loop_guard" });
        continue;
      }
      const adapter = registry.get(adapterId);
      if (!adapter) {
        results.push({ adapterId, ok: false, error: "适配器未注册" });
        continue;
      }

      const outgoingText = binding.syncMode === "summary_only" ? redactSummaryText(rawText) : rawText;

      // Layer 1 anti-echo guard (Step A): persist & register BEFORE async send so even out-of-order immediate callbacks are caught
      const record = dedupStore.upsert({
        roomId: cleanRoom,
        eventId,
        adapterId,
        externalRoomId: binding.externalRoomId,
        externalMsgId: "",
        direction: "outbound",
        status: "pending",
        createdAt: nowFn(),
        sentAt: 0,
        echoConfirmedAt: 0,
      });
      const fps = makeFingerprints(cleanRoom, adapterId, outgoingText, senderName);
      for (const fp of fps) {
        outboundByFingerprint.set(`${cleanRoom}\0${adapterId}\0${fp}`, record);
      }

      try {
        const res = await adapter.sendOutgoing(
          { externalRoomId: binding.externalRoomId, roomId: cleanRoom },
          {
            eventId,
            senderName,
            text: outgoingText,
            replyToExternalMsgId: msg.replyToExternalMsgId,
            mentions: Array.isArray(msg.mentions) ? msg.mentions : [],
          },
        );
        if (res?.ok) {
          record.status = "sent";
          record.sentAt = nowFn();
          const extId = String(res.externalMsgId || "").trim();
          if (extId) {
            dedupStore.bindExternalId(record, extId, binding.externalRoomId);
          } else {
            dedupStore.markUpdated();
          }
          results.push({ adapterId, ok: true, eventId, ...(extId ? { externalMsgId: extId } : {}) });
        } else {
          record.status = "failed";
          dedupStore.markUpdated();
          results.push({ adapterId, ok: false, eventId, error: res?.error || "外部 IM 发送失败" });
        }
      } catch (err) {
        record.status = "failed";
        dedupStore.markUpdated();
        results.push({ adapterId, ok: false, eventId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    return { ok: true, roomId: cleanRoom, eventId, results };
  }

  async function handleInboundWebhook({ roomId, adapterId, req, body, rawBody = "" }) {
    pruneExpired();
    const cleanRoom = String(roomId || "").trim();
    const cleanAdapter = String(adapterId || "").trim();
    const adapter = registry.get(cleanAdapter);
    if (!adapter) {
      return { ok: false, status: 404, error: `未找到 IM 桥适配器：${cleanAdapter}` };
    }
    const bindingsMap = roomBindings.get(cleanRoom);
    const binding = bindingsMap?.get(cleanAdapter) || null;
    if (binding && !binding.enabled) {
      return { ok: true, status: 200, ignored: true, reason: "bridge_disabled" };
    }

    const verified = await adapter.verifyInbound(req || { headers: {} }, rawBody);
    if (!verified || verified.ok !== true) {
      return { ok: false, status: 401, error: verified?.error || "Webhook 鉴权未通过" };
    }

    const parsed = await adapter.parseIncoming(body, req?.headers || {});
    if (!parsed) {
      return { ok: true, status: 200, ignored: true, reason: "not_a_message" };
    }

    if (binding?.externalRoomId && parsed.externalRoomId && String(binding.externalRoomId) !== String(parsed.externalRoomId)) {
      return { ok: true, status: 200, ignored: true, reason: "external_room_mismatch" };
    }

    const externalMsgId = String(parsed.externalMsgId || "").trim();
    const externalRoomId = String(parsed.externalRoomId || binding?.externalRoomId || "").trim();
    const text = String(parsed.text || "");

    // Persistent + sliding-window dedup check:
    // 1. Check persisted `(adapterId, externalRoomId, externalMsgId)` first (survives restarts & >120s retries)
    const persistedHit = externalMsgId
      ? dedupStore.findByExternal({
        adapterId: cleanAdapter,
        externalRoomId,
        externalMsgId,
        roomId: cleanRoom,
      })
      : null;

    if (persistedHit && persistedHit.direction === "inbound") {
      return {
        ok: true,
        status: 200,
        ignored: true,
        duplicate: true,
        matchedEventId: persistedHit.eventId,
      };
    }

    // 2. Check outbound echo match by persisted externalMsgId OR short-term content fingerprint
    let echoHit = persistedHit && persistedHit.direction === "outbound" ? persistedHit : null;
    if (!echoHit && text) {
      for (const fp of makeFingerprints(cleanRoom, cleanAdapter, text)) {
        const hit = outboundByFingerprint.get(`${cleanRoom}\0${cleanAdapter}\0${fp}`);
        if (hit) { echoHit = hit; break; }
      }
    }

    if (echoHit) {
      const confirmedAt = nowFn();
      echoHit.echoConfirmedAt = confirmedAt;
      if (externalMsgId && !echoHit.externalMsgId) {
        dedupStore.bindExternalId(echoHit, externalMsgId, externalRoomId);
      } else {
        dedupStore.markUpdated();
      }
      onDeliveryReceipt?.({
        roomId: cleanRoom,
        adapterId: cleanAdapter,
        eventId: echoHit.eventId,
        externalMsgId: externalMsgId || echoHit.externalMsgId,
        confirmedAt: new Date(confirmedAt).toISOString(),
      });
      return {
        ok: true,
        status: 200,
        ignored: true,
        echoBlocked: true,
        receiptUpdated: true,
        matchedEventId: echoHit.eventId,
      };
    }

    const inboundEventId = `im-${cleanAdapter}-${externalMsgId || randomUUID()}`;
    const resolvedExternalMsgId = externalMsgId || randomUUID();

    // Persist inbound mapping immediately so restarts or platform retries never duplicate room events
    dedupStore.upsert({
      adapterId: cleanAdapter,
      externalRoomId,
      externalMsgId: resolvedExternalMsgId,
      roomId: cleanRoom,
      eventId: inboundEventId,
      direction: "inbound",
      status: "received",
      createdAt: nowFn(),
    });

    const roomMessage = {
      roomId: cleanRoom,
      eventId: inboundEventId,
      adapterId: cleanAdapter,
      origin: `im:${cleanAdapter}`,
      trustMode: adapter.trustMode,
      honestNotice: adapter.honestNotice,
      externalRoomId,
      externalMsgId: resolvedExternalMsgId,
      senderId: String(parsed.senderId || "external"),
      senderName: String(parsed.senderName || parsed.senderId || "外部成员"),
      text,
      mentions: Array.isArray(parsed.mentions) ? parsed.mentions : [],
      mentionSource: parsed.mentionSource || (parsed.mentions?.length ? "structured" : "none"),
      attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
      at: parsed.at || new Date(nowFn()).toISOString(),
    };

    if (onRoomMessage) {
      await onRoomMessage(roomMessage);
    }
    return { ok: true, status: 200, accepted: true, message: roomMessage };
  }

  function loadCommunityBridges(exoHome) {
    const loaded = [];
    const errors = [];
    if (!exoHome || typeof exoHome !== "string") return { loaded, errors };
    const dir = join(exoHome, "im-bridges");
    if (!existsSync(dir)) return { loaded, errors };

    let files = [];
    try {
      files = readdirSync(dir)
        .filter((f) => {
          const lower = f.toLowerCase();
          return lower.endsWith(".json") && lower !== "dedup-map.json";
        })
        .sort();
    } catch (err) {
      errors.push({ file: dir, error: err instanceof Error ? err.message : String(err) });
      return { loaded, errors };
    }

    for (const file of files) {
      const fullPath = join(dir, file);
      try {
        const manifest = JSON.parse(readFileSync(fullPath, "utf8"));
        const adapter = createCustomWebhookBridgeAdapter(manifest, { fetchFn });
        registry.register(adapter, { override: true });
        loaded.push({ id: adapter.id, name: adapter.name, trustMode: adapter.trustMode, manifestPath: fullPath });
      } catch (err) {
        errors.push({ file: fullPath, error: err instanceof Error ? err.message : String(err) });
      }
    }
    return { loaded, errors };
  }

  if (options.exoHome) {
    loadCommunityBridges(options.exoHome);
  }

  return {
    protocol: IM_BRIDGE_PROTOCOL,
    registry,
    bindRoom,
    unbindRoom,
    listRoomBindings,
    broadcastOutgoing,
    handleInboundWebhook,
    loadCommunityBridges,
    getDeliveryRecord(roomId, adapterId, eventId) {
      return dedupStore.findByEvent(roomId, adapterId, eventId);
    },
    getDedupEntry({ adapterId, externalRoomId = "", externalMsgId = "", roomId = "" } = {}) {
      return dedupStore.findByExternal({ adapterId, externalRoomId, externalMsgId, roomId });
    },
    getDedupPath() {
      return dedupStore.dedupPath;
    },
    getDedupSize() {
      return dedupStore.size();
    },
  };
}

// ==================== Unified HTTP Webhook Route Factory ====================

async function readRawRequestBuffer(req, maxBytes = 512 * 1024) {
  if (Buffer.isBuffer(req?.rawBody)) return req.rawBody;
  if (typeof req?.rawBody === "string") return Buffer.from(req.rawBody, "utf8");
  if (req?.body !== undefined && typeof req.body === "object") {
    return Buffer.from(JSON.stringify(req.body), "utf8");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) throw Object.assign(new Error("Webhook 请求体过大"), { status: 413 });
    chunks.push(buf);
  }
  return total > 0 ? Buffer.concat(chunks, total) : Buffer.alloc(0);
}

function defaultSendJson(res, status, data) {
  if (!res || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(data), "utf8");
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(body.length),
    "cache-control": "no-store",
  });
  res.end(body);
}

export function createImBridgeRequestHandler({
  hub,
  sendJson = defaultSendJson,
  checkLocalAccess = () => ({ ok: true, status: 200, error: "" }),
} = {}) {
  if (!hub) throw new TypeError("createImBridgeRequestHandler requires hub");

  return async function handleImBridgeHttp(req, res) {
    let pathname = "/";
    try {
      pathname = new URL(req.url || "/", `http://${req.headers?.host || "127.0.0.1"}`).pathname;
    } catch {
      return false;
    }
    const method = (req.method || "GET").toUpperCase();

    // 1. GET /api/exoskeleton/im-bridges
    if (pathname === "/api/exoskeleton/im-bridges") {
      const guard = checkLocalAccess(req);
      if (!guard.ok) { sendJson(res, guard.status, { ok: false, error: guard.error }); return true; }
      if (method !== "GET") { sendJson(res, 405, { ok: false, error: "仅支持 GET" }); return true; }
      sendJson(res, 200, {
        ok: true,
        protocol: IM_BRIDGE_PROTOCOL,
        trustModes: TRUST_MODES,
        trustNotices: TRUST_MODE_NOTICES,
        adapters: hub.registry.list(),
        bindings: hub.listRoomBindings(),
      });
      return true;
    }

    // 2. POST /api/exoskeleton/rooms/:roomId/im-bridge/:adapterId/webhook
    const webhookMatch = /^\/api\/exoskeleton\/rooms\/([^/]+)\/im-bridge\/([^/]+)\/webhook$/.exec(pathname);
    if (webhookMatch) {
      if (method !== "POST") { sendJson(res, 405, { ok: false, error: "仅支持 POST" }); return true; }
      const roomId = decodeURIComponent(webhookMatch[1]);
      const adapterId = decodeURIComponent(webhookMatch[2]);
      try {
        const rawBuf = await readRawRequestBuffer(req);
        const rawText = rawBuf.toString("utf8").trim();
        let body = {};
        if (rawText) {
          try { body = JSON.parse(rawText); }
          catch { sendJson(res, 400, { ok: false, error: "Webhook 请求体不是合法 JSON" }); return true; }
        }
        const out = await hub.handleInboundWebhook({ roomId, adapterId, req, body, rawBody: rawBuf });
        sendJson(res, out.status || (out.ok ? 200 : 400), out);
      } catch (err) {
        sendJson(res, Number(err?.status) || 500, { ok: false, error: err instanceof Error ? err.message : "Webhook 处理异常" });
      }
      return true;
    }

    // 3. POST / DELETE /api/exoskeleton/rooms/:roomId/im-bridge/:adapterId/bind
    const bindMatch = /^\/api\/exoskeleton\/rooms\/([^/]+)\/im-bridge\/([^/]+)\/bind$/.exec(pathname);
    if (bindMatch) {
      const guard = checkLocalAccess(req);
      if (!guard.ok) { sendJson(res, guard.status, { ok: false, error: guard.error }); return true; }
      const roomId = decodeURIComponent(bindMatch[1]);
      const adapterId = decodeURIComponent(bindMatch[2]);
      if (method === "DELETE") {
        const removed = hub.unbindRoom(roomId, adapterId);
        sendJson(res, 200, { ok: true, removed });
        return true;
      }
      if (method === "POST") {
        try {
          const rawBuf = await readRawRequestBuffer(req);
          const body = rawBuf.length > 0 ? JSON.parse(rawBuf.toString("utf8")) : {};
          const binding = hub.bindRoom({
            roomId,
            adapterId,
            externalRoomId: body.externalRoomId,
            syncMode: body.syncMode,
            enabled: body.enabled !== false,
          });
          sendJson(res, 200, { ok: true, binding });
        } catch (err) {
          sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : "绑定失败" });
        }
        return true;
      }
      sendJson(res, 405, { ok: false, error: "仅支持 POST 或 DELETE" });
      return true;
    }

    return false;
  };
}

export function mountImBridgeRoutes(webServer, opts = {}) {
  const handler = createImBridgeRequestHandler(opts);
  if (webServer && typeof webServer.register === "function") {
    const disposers = [
      webServer.register({
        kind: "exact",
        path: "/api/exoskeleton/im-bridges",
        auth: "anonymous",
        handler: (req, res) => handler(req, res),
      }),
      webServer.register({
        kind: "prefix",
        path: "/api/exoskeleton/rooms/",
        auth: "anonymous",
        handler: async (req, res) => {
          const handled = await handler(req, res);
          if (!handled) {
            (opts.sendJson || defaultSendJson)(res, 404, { ok: false, error: "未找到 IM 桥路由" });
          }
        },
      }),
    ];
    return {
      handler,
      dispose() {
        while (disposers.length) {
          try { disposers.pop()?.(); } catch {}
        }
      },
    };
  }
  return { handler, dispose() {} };
}
