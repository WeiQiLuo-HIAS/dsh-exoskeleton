/**
 * 50 行极简通用外部 IM Webhook 桥模板（`shells/examples/im-bridges/webhook-generic.mjs`）
 *
 * 怎么零改动对接任意聊天平台（飞书 / 钉钉 / Telegram / Discord / Slack）：
 * - 飞书群机器人：把 `webhookUrl` 换成飞书自定义机器人地址，`formatOutbound` 返回 `{ msg_type: "text", content: { text } }`。
 * - 钉钉群机器人：把 `webhookUrl` 换成钉钉 Webhook，`formatOutbound` 返回 `{ msgtype: "text", text: { content: text } }`。
 * - Discord Webhook：把 `webhookUrl` 换成频道 Webhook，`formatOutbound` 返回 `{ content: text, username: msg.senderName }`。
 * - Telegram Bot：把 `webhookUrl` 换成 `https://api.telegram.org/bot<TOKEN>/sendMessage`，`formatOutbound` 返回 `{ chat_id, text }`。
 *
 * 严格遵循 `exo-im-bridge-v1` 4 动词契约，内置诚实明文边界提示与结构化提及优先（不把正文普通 `@all` 当强唤醒）。
 */
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { normalizeTrustMode, resolveBridgeMentions, TRUST_MODE_NOTICES } from "../../../daemon/im-bridge-adapter.mjs";

const safeEq = (a, b) => a.length > 0 && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
const readHdr = (h, k) => String(Object.entries(h || {}).find(([x]) => x.toLowerCase() === k.toLowerCase())?.[1] || "").trim();

export function createGenericWebhookBridge(options = {}) {
  const id = String(options.id || "webhook-generic").trim();
  const name = String(options.name || "通用 Webhook 群桥").trim();
  const trustMode = normalizeTrustMode(options.trustMode || "plaintext_im_bridge");
  const webhookUrl = String(options.webhookUrl || "").trim();
  const webhookSecret = String(options.webhookSecret || "").trim();
  const secretHeader = String(options.secretHeader || "x-webhook-secret");
  const signatureMode = String(options.signatureMode || "token").toLowerCase(); // "token" | "hmac-sha256"
  const fetchFn = options.fetchFn || globalThis.fetch;

  return {
    id,
    name,
    trustMode,
    honestNotice: TRUST_MODE_NOTICES[trustMode],

    // 动词 1：验证入站 Webhook 来源是否合法（支持密钥头 / Bearer / HMAC-SHA256）
    verifyInbound(req, rawBody = "") {
      if (!webhookSecret) return { ok: true };
      const headers = req?.headers || {};
      if (signatureMode === "hmac-sha256") {
        const got = readHdr(headers, options.signatureHeader || "x-webhook-signature").replace(/^sha256=/i, "").toLowerCase();
        const raw = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(String(rawBody || ""), "utf8");
        const exp = createHmac("sha256", webhookSecret).update(raw).digest("hex").toLowerCase();
        return safeEq(got, exp) ? { ok: true } : { ok: false, error: "Webhook HMAC-SHA256 验签失败" };
      }
      const token = readHdr(headers, secretHeader) || readHdr(headers, "authorization").replace(/^Bearer\s+/i, "").trim();
      return safeEq(token, webhookSecret) ? { ok: true } : { ok: false, error: "Webhook 密钥校验失败" };
    },

    // 动词 2：把外部平台推送解析成标准消息（优先读取结构化 mentions，拒绝把正文普通 @all 当唤醒）
    parseIncoming(body) {
      if (!body || typeof body !== "object") return null;
      if (typeof options.parseInbound === "function") return options.parseInbound(body);
      const text = String(body.text?.content ?? body.text ?? body.content ?? body.message?.text ?? "").trim();
      if (!text) return null;
      const rawMentions = Array.isArray(body.mentions) ? body.mentions : Array.isArray(body.atUsers) ? body.atUsers : null;
      const structured = rawMentions ? rawMentions.map((m) => (typeof m === "string" ? m : String(m?.name || m?.username || m?.dingtalkId || m?.id || ""))) : null;
      const { mentions, mentionSource } = resolveBridgeMentions({ structuredMentions: structured, text });
      return {
        externalRoomId: String(body.externalRoomId || body.roomId || body.chat_id || body.channel_id || body.conversationId || ""),
        externalMsgId: String(body.externalMsgId || body.messageId || body.msgId || body.id || randomUUID()),
        senderId: String(body.senderId || body.userId || body.author?.id || body.from?.id || "webhook-user"),
        senderName: String(body.senderName || body.senderNick || body.author?.username || body.from?.first_name || "外部成员"),
        text,
        mentions,
        mentionSource,
        attachments: Array.isArray(body.attachments) ? body.attachments : [],
        at: typeof body.at === "string" ? body.at : new Date().toISOString(),
      };
    },

    // 动词 3：把外骨骼群消息外发到目标平台的 Webhook 地址
    async sendOutgoing(target, msg) {
      if (!webhookUrl) return { ok: false, error: "未配置外发 webhookUrl" };
      const text = msg?.senderName ? `[${msg.senderName}] ${msg.text || ""}` : String(msg?.text || "");
      const payload = typeof options.formatOutbound === "function"
        ? options.formatOutbound(target, msg, text)
        : { roomId: target?.externalRoomId || "", eventId: msg?.eventId || "", senderName: msg?.senderName || "", text };
      const res = await fetchFn(webhookUrl, {
        method: "POST",
        headers: { "content-type": "application/json; charset=utf-8", ...(options.headers || {}) },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) return { ok: false, error: data?.error || `Webhook 发送失败（HTTP ${res.status}）` };
      const externalMsgId = String(data?.externalMsgId || data?.messageId || data?.id || "").trim();
      return { ok: true, ...(externalMsgId ? { externalMsgId } : {}) };
    },

    // 动词 4：声明桥接能力与诚实信任边界
    capabilities: () => ({
      supportsMentions: true,
      supportsAttachments: false,
      supportsThread: false,
      trustMode,
      honestNotice: TRUST_MODE_NOTICES[trustMode],
    }),
  };
}
