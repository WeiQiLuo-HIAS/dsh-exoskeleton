/**
 * Open-Source Reference IM Bridge Plugin: OneBot v11 / v12 (QQ Group)
 * (`shells/examples/im-bridges/onebot-qq.mjs`).
 *
 * Compatible with NapCat / Lagrange / LLOneBot. Pure Node 24 ESM, zero third-party deps.
 * Lives outside core so core stays 100% platform-agnostic and implements `exo-im-bridge-v1`.
 *
 * Features:
 * - Optional HMAC-SHA1 (`X-Signature: sha1=...`) & Bearer / `X-Access-Token` verification
 * - Bidirectional `[CQ:at,qq=...]` <-> `@alias` conversion via `aliasMap`
 * - Anti-false-wakeup: only structured QQ `@` (`[CQ:at,qq=...]` / v12 `mention` segment)
 *   becomes a wakeup mention; plain text `@all` pasted into prose is never treated as a wakeup.
 * - Honest `plaintext_im_bridge` trust disclosure.
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { TRUST_MODE_NOTICES } from "../../../daemon/im-bridge-adapter.mjs";

const CQ_AT_RE = /\[CQ:at,[^\]]*qq=([^,\]]+)[^\]]*\]/gi;
const CQ_MEDIA_RE = /\[CQ:(image|file|record|video),([^\]]+)\]/gi;

function safeEqual(a, b) {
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
  const wanted = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() !== wanted) continue;
    return Array.isArray(v) ? String(v[0] || "").trim() : String(v || "").trim();
  }
  return "";
}

function parseCqParams(paramStr) {
  const out = {};
  for (const part of String(paramStr || "").split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    out[part.slice(0, idx).trim()] = part.slice(idx + 1).trim();
  }
  return out;
}

/**
 * Convert OneBot v11 `[CQ:at,qq=...]` tags into readable `@alias` text and extract structured mentions.
 * Plaintext `@all` in normal prose is intentionally NOT promoted to a mention.
 */
export function parseCqAtToMentions(rawMessage, aliasMap = {}) {
  const structuredMentions = [];
  const attachments = [];
  let text = String(rawMessage || "");

  text = text.replace(CQ_AT_RE, (_, rawQq) => {
    const qq = String(rawQq || "").trim();
    if (!qq) return "";
    if (qq.toLowerCase() === "all") {
      structuredMentions.push("all");
      return "@全体成员";
    }
    const alias = aliasMap[qq] ? String(aliasMap[qq]).trim() : qq;
    structuredMentions.push(alias);
    return `@${alias}`;
  });

  text = text.replace(CQ_MEDIA_RE, (_, kind, paramsStr) => {
    const params = parseCqParams(paramsStr);
    attachments.push({
      kind: kind.toLowerCase(),
      ...(params.url ? { url: params.url } : {}),
      ...(params.file ? { name: params.file } : {}),
    });
    return "";
  });

  return {
    text: text.replace(/\s+/g, " ").trim(),
    mentions: [...new Set(structuredMentions)],
    attachments,
  };
}

/**
 * Convert `@alias` in outbound text back into OneBot v11 `[CQ:at,qq=...]` using `aliasMap` (`{ qq: alias }`).
 */
export function formatMentionsToCqAt(text, aliasMap = {}) {
  const reverseMap = new Map();
  for (const [qq, alias] of Object.entries(aliasMap || {})) {
    const cleanAlias = String(alias || "").trim();
    const cleanQq = String(qq || "").trim();
    if (cleanAlias && cleanQq) reverseMap.set(cleanAlias.toLowerCase(), cleanQq);
  }
  if (reverseMap.size === 0) return String(text || "");

  return String(text || "").replace(/@([^\s@，。,！!？?：:]{1,32})/g, (full, name) => {
    const qq = reverseMap.get(String(name).trim().toLowerCase());
    return qq ? `[CQ:at,qq=${qq}]` : full;
  });
}

function parseSegmentArray(segments, aliasMap = {}) {
  const parts = [];
  const mentions = [];
  const attachments = [];
  for (const seg of segments) {
    if (!seg || typeof seg !== "object") continue;
    const type = String(seg.type || "").toLowerCase();
    const data = seg.data && typeof seg.data === "object" ? seg.data : {};
    if (type === "text") {
      parts.push(String(data.text || ""));
    } else if (type === "at" || type === "mention") {
      const qq = String(data.qq || data.user_id || "").trim();
      if (qq) {
        const alias = qq.toLowerCase() === "all" ? "all" : (aliasMap[qq] ? String(aliasMap[qq]).trim() : qq);
        mentions.push(alias);
        parts.push(alias === "all" ? "@全体成员" : `@${alias}`);
      }
    } else if (type === "mention_all") {
      mentions.push("all");
      parts.push("@全体成员");
    } else if (type === "image" || type === "file" || type === "audio" || type === "video") {
      attachments.push({
        kind: type,
        ...(data.url ? { url: String(data.url) } : {}),
        ...(data.file || data.name ? { name: String(data.file || data.name) } : {}),
      });
    }
  }
  return {
    text: parts.join("").replace(/\s+/g, " ").trim(),
    mentions: [...new Set(mentions)],
    attachments,
  };
}

/**
 * Create an `exo-im-bridge-v1` adapter for OneBot v11 / v12 (QQ groups).
 *
 * @param {object} options
 * @param {string} [options.id="onebot-qq"]
 * @param {string} [options.name="QQ 群（OneBot 开源桥）"]
 * @param {string} options.apiBaseUrl      OneBot HTTP API base URL (e.g. "http://127.0.0.1:3000")
 * @param {string} [options.accessToken]   Bearer / X-Access-Token for API & webhook auth
 * @param {string} [options.webhookSecret] Optional HMAC-SHA1 secret for `X-Signature` verification
 * @param {string|number} [options.groupId] Default QQ group id
 * @param {string|number} [options.botSelfId] Bot QQ number to ignore self-posted messages
 * @param {"v11"|"v12"} [options.oneBotVersion="v11"]
 * @param {Record<string, string>} [options.aliasMap] `{ "<qq>": "<alias>" }` for `@` conversion
 * @param {typeof fetch} [options.fetchFn]
 */
export function createOneBotQqBridge(options = {}) {
  const id = String(options.id || "onebot-qq").trim();
  const name = String(options.name || "QQ 群（OneBot 开源桥）").trim();
  const apiBaseUrl = String(options.apiBaseUrl || "").trim().replace(/\/+$/, "");
  const accessToken = String(options.accessToken || "").trim();
  const webhookSecret = String(options.webhookSecret || "").trim();
  const defaultGroupId = options.groupId !== undefined && options.groupId !== null ? String(options.groupId).trim() : "";
  const botSelfId = options.botSelfId !== undefined && options.botSelfId !== null ? String(options.botSelfId).trim() : "";
  const oneBotVersion = options.oneBotVersion === "v12" ? "v12" : "v11";
  const aliasMap = options.aliasMap && typeof options.aliasMap === "object" ? options.aliasMap : {};
  const fetchFn = options.fetchFn || globalThis.fetch;

  return {
    id,
    name,
    trustMode: "plaintext_im_bridge",
    honestNotice: TRUST_MODE_NOTICES.plaintext_im_bridge,

    verifyInbound(req, rawBody = "") {
      const headers = req?.headers || {};
      if (webhookSecret) {
        const sig = headerValue(headers, "x-signature");
        if (!sig) return { ok: false, error: "缺少 OneBot X-Signature 签名头" };
        const gotHex = sig.replace(/^sha1=/i, "").trim().toLowerCase();
        const rawBuf = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
        const expected = createHmac("sha1", webhookSecret).update(rawBuf).digest("hex").toLowerCase();
        if (!safeEqual(gotHex, expected)) {
          return { ok: false, error: "OneBot HMAC-SHA1 签名校验失败" };
        }
      }
      if (accessToken) {
        const bearer = headerValue(headers, "authorization").replace(/^Bearer\s+/i, "").trim();
        const alt = headerValue(headers, "x-access-token");
        const got = bearer || alt;
        if (!safeEqual(got, accessToken)) {
          return { ok: false, error: "OneBot Access Token 校验失败" };
        }
      }
      return { ok: true };
    },

    parseIncoming(body) {
      if (!body || typeof body !== "object") return null;

      // OneBot v12 group message
      if (body.type === "message" && body.detail_type === "group") {
        const userId = String(body.user_id || "").trim();
        if (botSelfId && userId === botSelfId) return null;
        const parsed = Array.isArray(body.message)
          ? parseSegmentArray(body.message, aliasMap)
          : parseCqAtToMentions(body.alt_message || "", aliasMap);
        if (!parsed.text && parsed.attachments.length === 0) return null;
        return {
          externalRoomId: String(body.group_id || defaultGroupId),
          externalMsgId: String(body.message_id || randomUUID()),
          senderId: `qq:${userId || "unknown"}`,
          senderName: String(body.sender?.card || body.sender?.nickname || aliasMap[userId] || `QQ:${userId}`).trim(),
          text: parsed.text,
          mentions: parsed.mentions,
          mentionSource: parsed.mentions.length > 0 ? "structured" : "none",
          attachments: parsed.attachments,
          at: body.time ? new Date(Number(body.time) * 1000).toISOString() : new Date().toISOString(),
        };
      }

      // OneBot v11 group message
      if (body.post_type === "message" && body.message_type === "group") {
        const userId = String(body.user_id || "").trim();
        const selfId = botSelfId || (body.self_id !== undefined ? String(body.self_id) : "");
        if (selfId && userId === selfId) return null;

        const parsed = Array.isArray(body.message)
          ? parseSegmentArray(body.message, aliasMap)
          : parseCqAtToMentions(body.raw_message || body.message || "", aliasMap);
        if (!parsed.text && parsed.attachments.length === 0) return null;

        return {
          externalRoomId: String(body.group_id || defaultGroupId),
          externalMsgId: String(body.message_id ?? randomUUID()),
          senderId: `qq:${userId || "unknown"}`,
          senderName: String(body.sender?.card || body.sender?.nickname || aliasMap[userId] || `QQ:${userId}`).trim(),
          text: parsed.text,
          mentions: parsed.mentions,
          mentionSource: parsed.mentions.length > 0 ? "structured" : "none",
          attachments: parsed.attachments,
          at: body.time ? new Date(Number(body.time) * 1000).toISOString() : new Date().toISOString(),
        };
      }

      return null;
    },

    async sendOutgoing(target, msg) {
      if (!apiBaseUrl) {
        return { ok: false, error: "OneBot 适配器未配置 apiBaseUrl" };
      }
      const groupIdStr = String(target?.externalRoomId || defaultGroupId).trim();
      if (!groupIdStr) {
        return { ok: false, error: "缺少目标 QQ 群号 (externalRoomId)" };
      }
      const cqText = formatMentionsToCqAt(msg?.text || "", aliasMap);
      const formatted = msg?.senderName ? `[${msg.senderName}] ${cqText}` : cqText;
      const headers = {
        "content-type": "application/json; charset=utf-8",
        ...(accessToken ? { authorization: `Bearer ${accessToken}` } : {}),
      };

      const url = oneBotVersion === "v12" ? `${apiBaseUrl}/` : `${apiBaseUrl}/send_group_msg`;
      const payload = oneBotVersion === "v12"
        ? {
          action: "send_message",
          params: {
            detail_type: "group",
            group_id: groupIdStr,
            message: [{ type: "text", data: { text: formatted } }],
          },
        }
        : {
          group_id: /^\d+$/.test(groupIdStr) ? Number(groupIdStr) : groupIdStr,
          message: formatted,
        };

      const res = await fetchFn(url, {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data?.status === "failed") {
        return { ok: false, error: data?.message || data?.wording || `OneBot 发送失败（HTTP ${res.status}）` };
      }
      const externalMsgId = String(data?.data?.message_id ?? data?.message_id ?? "").trim();
      return { ok: true, ...(externalMsgId ? { externalMsgId } : {}) };
    },

    capabilities() {
      return {
        supportsMentions: true,
        supportsAttachments: true,
        supportsThread: false,
        oneBotVersion,
        trustMode: "plaintext_im_bridge",
        honestNotice: TRUST_MODE_NOTICES.plaintext_im_bridge,
      };
    },
  };
}
