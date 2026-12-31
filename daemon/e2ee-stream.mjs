/**
 * Full-duplex encrypted realtime WebSocket stream (`WS /api/exoskeleton/v1/e2ee/stream`)
 * (`daemon/e2ee-stream.mjs`).
 *
 * Pure Node ESM, zero external dependencies:
 * - RFC 6455 WebSocket upgrade, masked client decoding, fragmentation, Ping/Pong, 1 MB DoS cap
 * - HKDF-SHA256 directional session keys (`c2sKey` / `s2cKey`) + HMAC-SHA256 server `hello_ok` auth
 * - Per-frame AES-256-GCM (`{ s, iv, ct, tag }`) with AAD `direction|seq|deviceId` & strict monotonic `seq`
 * - 256-frame per-device RingBuffer for zero-drop Wi-Fi <-> 5G reconnect resume (`resumeFromSeq`)
 * - 5-way multiplexed frames: session.*, decision.*, relay.*, control.*, ping/pong
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { computeKeyId, headerValue } from "./e2ee-codec.mjs";
import { standaloneAg, sameProject } from "./mobile-session-target.mjs";
import { validateStreamSelection, explicitHostReply, selectionNote } from "./host-execution.mjs";
import { receiveInstallation } from "./installed-release.mjs";
import { createUnrefInterval } from "../core/shared-runtime.mjs";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";

export const E2EE_STREAM_PATH = "/api/exoskeleton/v1/e2ee/stream";
export const HKDF_INFO_C2S = "exo-e2ee-stream-c2s-v1";
export const HKDF_INFO_S2C = "exo-e2ee-stream-s2c-v1";
export const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

const DEFAULT_MAX_FRAME_BYTES = 1024 * 1024; // 1 MiB
const MAX_SOCKET_BACKPRESSURE_BYTES = 4 * 1024 * 1024; // 4 MiB write buffer ceiling
const DEFAULT_RING_SIZE = 256;
const DEFAULT_PING_INTERVAL_MS = 25_000;
const DEFAULT_PONG_TIMEOUT_MS = 60_000;
const DEFAULT_HELLO_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_ACTIVE_CONNS = 64;
const DEFAULT_RELAY_TIMEOUT_MS = 15_000;
const MAX_DEVICES = 32;
const SAFE_ID_RE = /^[a-zA-Z0-9._:@-]{1,80}$/;

const cleanStr = (v, max = 160) => cleanStrShared(v, max);

// ==================== 1. Cryptographic Primitives (Node <-> Java 17 byte-identical) ====================

export function deriveStreamKeys({ keyBuf, clientNonce, serverNonce }) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) throw new Error("e2eeKey must be 32 bytes");
  const cn = Buffer.isBuffer(clientNonce) ? clientNonce : Buffer.from(String(clientNonce || ""), "base64");
  const sn = Buffer.isBuffer(serverNonce) ? serverNonce : Buffer.from(String(serverNonce || ""), "base64");
  if (cn.length < 16 || cn.length > 64) throw new Error("clientNonce must be 16..64 bytes");
  if (sn.length < 16 || sn.length > 64) throw new Error("serverNonce must be 16..64 bytes");
  const salt = Buffer.concat([cn, sn]);
  const c2sKey = Buffer.from(hkdfSync("sha256", keyBuf, salt, Buffer.from(HKDF_INFO_C2S, "utf8"), 32));
  const s2cKey = Buffer.from(hkdfSync("sha256", keyBuf, salt, Buffer.from(HKDF_INFO_S2C, "utf8"), 32));
  return { c2sKey, s2cKey };
}

export function computeHelloOkAuthTag({ s2cKey, clientNonceB64, serverNonceB64, deviceId }) {
  const msg = `hello_ok|${clientNonceB64}|${serverNonceB64}|${deviceId}`;
  return createHmac("sha256", s2cKey).update(msg, "utf8").digest("base64");
}

export function verifyHelloOkAuthTag({ s2cKey, clientNonceB64, serverNonceB64, deviceId, authTagB64 }) {
  const expected = Buffer.from(computeHelloOkAuthTag({ s2cKey, clientNonceB64, serverNonceB64, deviceId }), "base64");
  const actual = Buffer.from(String(authTagB64 || ""), "base64");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function computeClientHelloAuthTag({ keyBuf, clientNonceB64, deviceId }) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) throw new Error("e2eeKey must be 32 bytes");
  return createHmac("sha256", keyBuf).update(`hello|${clientNonceB64}|${deviceId}`, "utf8").digest("base64");
}

export function verifyClientHelloAuthTag({ keyBuf, clientNonceB64, deviceId, clientAuthTagB64 }) {
  const expected = Buffer.from(computeClientHelloAuthTag({ keyBuf, clientNonceB64, deviceId }), "base64");
  const actual = Buffer.from(String(clientAuthTagB64 || ""), "base64");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function encryptStreamFrame({ keyBuf, direction, seq, deviceId, payloadObj, ivBuf }) {
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) throw new Error("stream key must be 32 bytes");
  if (direction !== "c2s" && direction !== "s2c") throw new Error("direction must be c2s or s2c");
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error("seq must be a positive safe integer");
  const iv = ivBuf ? Buffer.from(ivBuf) : randomBytes(12);
  if (iv.length !== 12) throw new Error("GCM IV must be 12 bytes");
  const aad = Buffer.from(`${direction}|${seq}|${deviceId}`, "utf8");
  const cipher = createCipheriv("aes-256-gcm", keyBuf, iv);
  cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(Buffer.from(JSON.stringify(payloadObj), "utf8")), cipher.final()]);
  const tag = cipher.getAuthTag();
  return { s: seq, iv: iv.toString("base64"), ct: ct.toString("base64"), tag: tag.toString("base64") };
}

export function decryptStreamFrame({ keyBuf, direction, deviceId, envelope }) {
  if (!envelope || typeof envelope !== "object" || Array.isArray(envelope)) throw new Error("加密帧必须是 JSON 对象");
  const seq = envelope.s;
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error("无效的帧序号 s");
  const iv = Buffer.from(String(envelope.iv || ""), "base64");
  const ct = Buffer.from(String(envelope.ct || ""), "base64");
  const tag = Buffer.from(String(envelope.tag || ""), "base64");
  if (iv.length !== 12 || tag.length !== 16) throw new Error("加密帧 IV 或 GCM Tag 长度无效");
  const aad = Buffer.from(`${direction}|${seq}|${deviceId}`, "utf8");
  const decipher = createDecipheriv("aes-256-gcm", keyBuf, iv);
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  const raw = Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
  const payload = JSON.parse(raw);
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("解密业务帧不是有效 JSON 对象");
  return { seq, payload };
}

// ==================== 2. Zero-Dependency RFC 6455 Frame Codec ====================

export function computeWsAccept(secWebsocketKey) {
  return createHash("sha1").update(`${String(secWebsocketKey || "").trim()}${WS_GUID}`, "utf8").digest("base64");
}

export function encodeWsFrame(opcode, payloadBuf = Buffer.alloc(0), { mask = false, fin = true } = {}) {
  const data = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(String(payloadBuf), "utf8");
  const len = data.length;
  const firstByte = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const maskBit = mask ? 0x80 : 0x00;
  let header;
  if (len <= 125) {
    header = Buffer.from([firstByte, maskBit | len]);
  } else if (len <= 65535) {
    header = Buffer.allocUnsafe(4);
    header[0] = firstByte; header[1] = maskBit | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.allocUnsafe(10);
    header[0] = firstByte; header[1] = maskBit | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  if (!mask) return Buffer.concat([header, data]);
  const maskKey = randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i += 1) masked[i] = data[i] ^ maskKey[i & 3];
  return Buffer.concat([header, maskKey, masked]);
}

export function encodeWsClose(code = 1000, reason = "", { mask = false } = {}) {
  const reasonBuf = Buffer.from(String(reason || "").slice(0, 120), "utf8");
  const body = Buffer.allocUnsafe(2 + reasonBuf.length);
  body.writeUInt16BE(code, 0);
  reasonBuf.copy(body, 2);
  return encodeWsFrame(0x8, body, { mask });
}

export function createWsFrameParser({ maxFrameBytes = DEFAULT_MAX_FRAME_BYTES, requireMask = true, onFrame, onProtocolError }) {
  let buf = Buffer.alloc(0);
  let fragOpcode = 0;
  let fragChunks = [];
  let fragBytes = 0;

  function fail(code, reason) {
    buf = Buffer.alloc(0);
    fragOpcode = 0; fragChunks = []; fragBytes = 0;
    onProtocolError?.(code, reason);
  }

  return function feed(chunk) {
    if (!chunk || chunk.length === 0) return;
    buf = buf.length === 0 ? Buffer.from(chunk) : Buffer.concat([buf, chunk]);
    while (buf.length >= 2) {
      const b0 = buf[0], b1 = buf[1];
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
          fragOpcode = 0; fragChunks = []; fragBytes = 0;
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

// ==================== 3. Full-Duplex Encrypted Stream Server ====================

function rejectHttpUpgrade(socket, statusCode, statusText, body = "") {
  try {
    const payload = Buffer.from(body, "utf8");
    socket.end(
      `HTTP/1.1 ${statusCode} ${statusText}\r\nConnection: close\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: ${payload.length}\r\n\r\n${body}`,
    );
  } catch {}
  try { socket.destroy(); } catch {}
}

// Only project a confirmed handler result. Delivery, read, progress and final
// answers are separate, including for older phones that display a queue hint.
export function streamSendAck(res,{requestId,hostId,sessionId,workspaceDir}) {
  if ((hostId && hostId !== "auto" && res?.hostId && res.hostId !== hostId) ||
      (res?.requestId && res.requestId !== requestId) ||
      (workspaceDir && res?.workspaceDir && !sameProject(workspaceDir,res.workspaceDir)) ||
      (sessionId && [res?.sessionId,res?.conversationId].some(id => id && id !== sessionId)))
    return {type:"session.send_ack",requestId,hostId,sessionId,ok:false,completed:false,
      reason:"target_receipt_mismatch",error:"未核实所选会话的回执，请按原编号核对。"};
  if (!res || typeof res.ok !== "boolean" || res.internal || res.private || res.hidden || res.visible === false)
    return {type:"session.send_ack",requestId,hostId,sessionId,ok:false,completed:false,
      reason:"missing_receipt",error:"未收到可公开的投递回执，请按原编号核对。"};
  const finalReply = explicitHostReply(res);
  const legacyHint = (res.queued || res.partial) && !res.summaryOnly && typeof res.reply === "string" && res.reply;
  const reply = res.ok && (finalReply || legacyHint);
  const completed = !!(res.ok && res.completed && finalReply);
  return {
    type: "session.send_ack", requestId, ok: res.ok,
    ...(res?.ok && res.attachmentsAccepted === true ? { attachmentsAccepted: true,
      acceptedAttachmentCount: res.acceptedAttachmentCount, readConfirmed: res.readConfirmed === true } : {}),
    hostId: res?.hostId || hostId, sessionId: res?.sessionId || sessionId,
    ...(res?.receiptSupported===true ? {receiptSupported:true,workspaceDir:res.workspaceDir,
      conversationId:res.conversationId,readConfirmed:res.readConfirmed===true,
      ...(res.ackedAt ? {ackedAt:res.ackedAt,autoRead:res.autoRead===true} : {}),...(res.replyDeliveryId ? {replyDeliveryId:res.replyDeliveryId} : {})} : {}),
    ...(res?.ok && res.attachmentsAccepted === true ? { workspaceDir:res.workspaceDir || workspaceDir } : {}),
    ...(res?.deliveryStatus ? { deliveryStatus: res.deliveryStatus, queued: res.queued === true } : {}),
    ...(res?.deliveryId ? { deliveryId: res.deliveryId } : {}),
    ...(typeof res?.completed === "boolean" ? { completed, partial: !!res.partial, state: res.completed && !completed ? "unknown" : res.state } : {}),
    ...(res?.ackStatus ? { ackStatus: res.ackStatus } : {}),
    ...(res?.wake ? { wake: res.wake } : {}),
    ...(res?.reason ? { reason: res.reason } : {}),
    ...(res?.execution ? {execution:res.execution} : {}),
    ...(res?.selectionNote ? {selectionNote:res.selectionNote} : {}),
    ...(res?.note ? {note:res.note} : {}),
    ...(reply ? { reply } : {}),
    ...(res?.error ? { error: res.error } : {}),
  };
}

export function createE2eeStreamServer(opts = {}) {
  const getKeyMeta = typeof opts.getKeyMeta === "function" ? opts.getKeyMeta : () => null;
  const verifyBearerToken = typeof opts.verifyBearerToken === "function" ? opts.verifyBearerToken : null;
  const maxFrameBytes = Math.max(4096, Math.min(8 * 1024 * 1024, Number(opts.maxFrameBytes) || DEFAULT_MAX_FRAME_BYTES));
  const ringSize = Math.max(8, Math.min(2048, Number(opts.ringSize) || DEFAULT_RING_SIZE));
  const pingIntervalMs = opts.pingIntervalMs !== undefined ? Math.max(0, Number(opts.pingIntervalMs)) : DEFAULT_PING_INTERVAL_MS;
  const pongTimeoutMs = Math.max(1000, Number(opts.pongTimeoutMs) || DEFAULT_PONG_TIMEOUT_MS);
  const helloTimeoutMs = opts.helloTimeoutMs !== undefined ? Math.max(0, Number(opts.helloTimeoutMs)) : DEFAULT_HELLO_TIMEOUT_MS;
  const maxActiveConns = Math.max(1, Math.min(1024, Number(opts.maxActiveConns) || DEFAULT_MAX_ACTIVE_CONNS));
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const touchActivity = typeof opts.touchActivity === "function" ? opts.touchActivity : () => {};
  const onSessionAttach = typeof opts.onSessionAttach === "function" ? opts.onSessionAttach : null;
  const onSessionSend = typeof opts.onSessionSend === "function" ? opts.onSessionSend : null;
  const onSessionCreate = typeof opts.onSessionCreate === "function" ? opts.onSessionCreate : null;
  const onDecisionResolve = typeof opts.onDecisionResolve === "function" ? opts.onDecisionResolve : null;
  const onControlAction = typeof opts.onControlAction === "function" ? opts.onControlAction : null;
  const onRelayAck = typeof opts.onRelayAck === "function" ? opts.onRelayAck : null;
  const onRelayResult = typeof opts.onRelayResult === "function" ? opts.onRelayResult : null;
  const onE2eeVerified = typeof opts.onE2eeVerified === "function" ? opts.onE2eeVerified : null;
  const streamPath = typeof opts.path === "string" && opts.path.trim() ? opts.path.trim() : E2EE_STREAM_PATH;

  let disposed = false;
  // deviceId -> { deviceId, sessionId, serverSeq, ring: [{ seq, payload }], conn, lastSeenMs, attachedSession }
  const deviceStates = new Map();
  // Active socket connections (including pre-hello)
  const activeConns = new Set();
  // commandId -> { deviceId, commandType, acked, ackResolve, ackTimer, resultResolve, resultTimer, createdMs }
  const pendingRelays = new Map();
  const attachedServers = new Set();

  function resolveHostKey() {
    const meta = getKeyMeta();
    if (!meta) return null;
    const keyBuf = Buffer.isBuffer(meta.keyBuf) ? meta.keyBuf : Buffer.from(String(meta.e2eeKey || ""), "base64");
    if (keyBuf.length !== 32) return null;
    const keyId = cleanStr(meta.keyId, 32) || computeKeyId(keyBuf);
    return { keyBuf, keyId };
  }

  function ensureDeviceState(deviceId) {
    let st = deviceStates.get(deviceId);
    if (!st) {
      if (deviceStates.size >= MAX_DEVICES) {
        let oldestKey = "", oldestTime = Infinity;
        for (const [k, v] of deviceStates) {
          if (!v.conn && v.lastSeenMs < oldestTime) { oldestTime = v.lastSeenMs; oldestKey = k; }
        }
        if (oldestKey) deviceStates.delete(oldestKey);
      }
      st = {
        deviceId,
        sessionId: `strm_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
        serverSeq: 0,
        ring: [],
        conn: null,
        lastSeenMs: nowFn(),
        attachedSession: null,
      };
      deviceStates.set(deviceId, st);
    }
    return st;
  }

  function rememberVerifiedStream(st, conn) {
    if (st.conn !== conn || !conn.authenticated || !conn.bearerVerified || conn.closed) return;
    st.lastVerifiedAt = new Date(nowFn()).toISOString();
    st.lastVerifiedEntry = conn.entry;
    try {
      onE2eeVerified?.({
        via: conn.entry === "restricted" ? "frp-stream" : "stream",
        deviceId: st.deviceId,
        keyId: resolveHostKey()?.keyId || "",
        verifiedAt: st.lastVerifiedAt,
      });
    } catch {}
  }

  function sendEncryptedOnConn(conn, seq, payloadObj) {
    if (!conn || conn.closed || !conn.authenticated) return false;
    const env = encryptStreamFrame({ keyBuf: conn.s2cKey, direction: "s2c", seq, deviceId: conn.deviceId, payloadObj });
    const ok = conn.sendText(JSON.stringify(env));
    if (!ok && !conn.closed) closeConn(conn, 1006, "write_failed");
    return ok;
  }

  function recordAndSend(st, payloadObj, { storeInRing = true } = {}) {
    st.serverSeq += 1;
    const seq = st.serverSeq;
    if (storeInRing) {
      st.ring.push({ seq, payload: payloadObj });
      if (st.ring.length > ringSize) st.ring.shift();
    }
    const delivered = Boolean(st.conn && st.conn.authenticated && sendEncryptedOnConn(st.conn, seq, payloadObj));
    return { seq, delivered };
  }

  function closeConn(conn, code = 1000, reason = "") {
    if (!conn || conn.closed) return;
    conn.closed = true;
    activeConns.delete(conn);
    if (conn.helloTimer) { clearTimeout(conn.helloTimer); conn.helloTimer = null; }
    if (conn.pingTimer) { clearInterval(conn.pingTimer); conn.pingTimer = null; }
    if (conn.deviceId) {
      const st = deviceStates.get(conn.deviceId);
      if (st && st.conn === conn) st.conn = null;
    }
    try { if (!conn.socket.destroyed) conn.socket.write(encodeWsClose(code, reason)); } catch {}
    try { conn.socket.end(); } catch {}
    try { conn.socket.destroy(); } catch {}
    if (conn.authenticated) emitEvent("e2ee.stream.disconnected", { deviceId: conn.deviceId, code, reason });
  }

  async function handleBusinessFrame(conn, st, msg) {
    const type = cleanStr(msg.type, 48);
    st.lastSeenMs = nowFn();
    touchActivity();

    if (type === "ping") {
      recordAndSend(st, { type: "pong", ts: msg.ts ?? nowFn(), serverTime: new Date(nowFn()).toISOString() }, { storeInRing: false });
      return;
    }

    if (type==="mobile.installed_package") {
      if (conn!==st.conn || !isPairedDevice(st.deviceId)) return;
      let ok=false;
      try { ok=receiveInstallation({msg,conn,deviceId:st.deviceId,record:opts.onMobileInstallation}); }
      catch { /* never acknowledge a failed store */ }
      if (conn===st.conn && isPairedDevice(st.deviceId))
        recordAndSend(st,{type:"mobile.installed_package_ack",ok},{storeInRing:false});
      return;
    }

    if (type === "mobile.capabilities" || type === "mobile.report_opened") {
      if (conn !== st.conn || !isPairedDevice(st.deviceId)) return;
      const caps = type === "mobile.capabilities";
      const reportId = typeof msg.reportId === "string" && SAFE_ID_RE.test(msg.reportId) && msg.reportId.length <= 80 ? msg.reportId : "";
      let ok = false;
      try {
        if (caps && msg.progressReport === true && typeof msg.appVersion === "string" &&
            /^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(msg.appVersion) && typeof opts.onMobileCapabilities === "function") {
          if (conn.appVersion && conn.appVersion!==msg.appVersion) throw new Error("connection version changed");
          conn.appVersion = msg.appVersion;
          opts.onMobileCapabilities(st.deviceId, msg.appVersion);
          conn.packageReceipt=msg.packageReceipt===true && typeof opts.onMobileInstallation==="function";
          ok = true;
        } else if (!caps && reportId && typeof opts.onMobileReportOpened === "function") {
          ok = (await opts.onMobileReportOpened(st.deviceId, reportId)) === true;
        }
      } catch { /* never confirm an unrecorded receipt */ }
      if (conn === st.conn && isPairedDevice(st.deviceId)) recordAndSend(st, caps
        ? { type: "mobile.capabilities_ack", ok, ...(ok && conn.packageReceipt ? {packageReceipt:true} : {}) }
        : { type: "mobile.report_ack", reportId, ok }, { storeInRing: false });
      return;
    }

    if (type === "session.attach" || type === "session.send") {
      const invalid = (key, max) => msg[key] != null && (typeof msg[key] !== "string"
        || msg[key].trim().length > max || (msg[key] !== "" && !msg[key].trim()));
      if (invalid("hostId", 80) || invalid("sessionId", 120) || invalid("workspaceDir", 400)
          || invalid("requestId", 80) || invalid("mode", 24)) {
        recordAndSend(st, { type: type === "session.send" ? "session.send_ack" : "error", ok: false,
          requestId: cleanStr(msg.requestId, 80), reason: "invalid_target", error: "对话编号、请求号或项目路径无效，未发送。" },
        { storeInRing: false });
        return;
      }
    }
    if (type === "session.attach") {
      const hostId = cleanStr(msg.hostId, 80) || "auto";
      const sessionId = cleanStr(msg.sessionId, 120);
      const workspaceDir = cleanStr(msg.workspaceDir, 400);
      const tailLimit = Math.max(1, Math.min(200, Number(msg.tailLimit) || 40));
      const revision = st.attachRevision = (st.attachRevision || 0) + 1;
      st.attachedSession = null;
      let mirror = { hostId, sessionId, workspaceDir, title: "", runState: "RUN_STATE_IDLE", messages: [] };
      if (onSessionAttach) {
        try {
          const out = await onSessionAttach({ deviceId: st.deviceId, paired: conn.bearerVerified && conn.authenticated, hostId, sessionId, workspaceDir, tailLimit });
          if (out && typeof out === "object") mirror = { ...mirror, ...out };
        } catch (err) {
          recordAndSend(st, { type: "error", code: "session_attach_failed", error: err instanceof Error ? err.message : String(err), requestId: cleanStr(msg.requestId, 80) }, { storeInRing: false });
          return;
        }
      }
      if (revision !== st.attachRevision) return;
      // A default mirror is a preview. Only an explicitly selected session may be inherited.
      st.attachedSession = { hostId: sessionId ? (mirror.hostId || hostId) : hostId,
        sessionId, workspaceDir: sessionId ? (mirror.workspaceDir || workspaceDir) : workspaceDir };
      recordAndSend(st, { type: "session.mirror", ...mirror, attachedAt: new Date(nowFn()).toISOString() });
      return;
    }

    if (type === "session.send") {
      const requestId = cleanStr(msg.requestId, 80) || `req_${randomUUID().slice(0, 12)}`;
      const text = typeof msg.text === "string" ? msg.text.trim() : "";
      const hostId = cleanStr(msg.hostId || st.attachedSession?.hostId || "auto", 80);
      const attached = msg.mode!=="new" && st.attachedSession?.hostId === hostId ? st.attachedSession : null;
      const sessionId = cleanStr(msg.sessionId ?? attached?.sessionId ?? "", 120);
      const sameSelection = sessionId && sessionId === attached?.sessionId;
      const workspaceDir = cleanStr(msg.workspaceDir ?? (sameSelection ? attached.workspaceDir : ""), 400);
      const problem=validateStreamSelection(msg,{hostId,sessionId,requestId});
      if (problem) {
        recordAndSend(st,{type:"session.send_ack",requestId,...problem},{storeInRing:false});
        return;
      }
      const model = cleanStr(msg.model, 100);
      const provider = cleanStr(msg.provider, 80);
      const mode = cleanStr(msg.mode, 24);
      const inputMode = msg.inputMode === "voice" ? "voice" : "text";
      const read = msg.action === "receipt";
      const explicitTarget = !!msg.hostId && !!msg.sessionId && msg.hostId===hostId && msg.sessionId===sessionId;
      const conflict = (msg.targetHostId!=null && msg.targetHostId!==hostId) ||
        (msg.targetSessionId!=null && msg.targetSessionId!==sessionId) ||
        (msg.conversationId!=null && msg.conversationId!==sessionId) ||
        (msg.idempotencyKey!=null && msg.idempotencyKey!==requestId);
      if ((msg.action!=null && !["","send","receipt"].includes(msg.action)) || msg.receiptScope!=null || conflict ||
          (read && (!explicitTarget || msg.autoActivateIdle===true || msg.queueOnly===true || msg.mode || (!msg.workspaceDir && !standaloneAg(hostId, sessionId, workspaceDir) && hostId !== "codex") || (msg.workspaceDir??"")!==workspaceDir ||
          msg.requestId!==requestId || msg.uploadId!=null || (msg.text!=null && msg.text!=="") ||
          msg.attachments?.length || !onSessionSend?.supportsMobileReceipts))) {
        recordAndSend(st,{type:"session.send_ack",requestId,ok:false,reason:"invalid_turn",
          error:"请按原项目、原会话和请求号单独查收，未发送。"}, {storeInRing:false});
        return;
      }
      if (msg.attachments != null && (!Array.isArray(msg.attachments) || msg.attachments.length > 8)) {
        recordAndSend(st, { type: "session.send_ack", requestId, ok: false, error: "一次最多选择八个附件，未发送。" }, { storeInRing: false });
        return;
      }
      const attachments = msg.attachments || [];
      if (attachments.length && (!msg.requestId || !msg.hostId || !msg.sessionId ||
          msg.hostId !== hostId || msg.sessionId !== sessionId || msg.requestId !== requestId ||
          (mode && mode !== "existing") || (msg.targetHostId != null && msg.targetHostId !== hostId) ||
          (msg.targetSessionId != null && msg.targetSessionId !== sessionId) ||
          (msg.conversationId != null && msg.conversationId !== sessionId) ||
          (msg.idempotencyKey != null && msg.idempotencyKey !== requestId))) {
        recordAndSend(st, { type:"session.send_ack", requestId, ok:false, error:"请明确指定接收附件的原会话和本次请求号。" }, {storeInRing:false});
        return;
      }
      if (!read && !text && attachments.length === 0) {
        recordAndSend(st, { type: "session.send_ack", requestId, ok: false, error: "发送内容不能为空" }, { storeInRing: false });
        return;
      }
      const emitDelta = (delta) => recordAndSend(st, {
        type: "session.delta", hostId, sessionId, requestId, ...delta, ts: nowFn(),
      });
      if (!onSessionSend) {
        recordAndSend(st, { type: "session.send_ack", requestId, ok: false, error: "电脑端尚未挂载会话发送处理器" }, { storeInRing: false });
        return;
      }
      try {
        const res = await onSessionSend({ deviceId: st.deviceId, paired: conn.bearerVerified && conn.authenticated, requestId, hostId, sessionId, workspaceDir, text, inputMode, attachments, model, provider, mode, autoActivateIdle: msg.autoActivateIdle !== false,
          queueOnly: msg.queueOnly === true, ...(typeof msg.timeoutMs === "number" && Number.isFinite(msg.timeoutMs) ? { timeoutMs: msg.timeoutMs } : {}), emitDelta, explicitTarget, action:msg.action, deliveryId:msg.deliveryId, selectionNote:selectionNote(msg,hostId,sessionId) });
        recordAndSend(st, streamSendAck(res,{requestId,hostId,sessionId,workspaceDir}));
      } catch (err) {
        recordAndSend(st, { type: "session.send_ack", requestId, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (type === "session.create") {
      const requestId = cleanStr(msg.requestId || msg.idempotencyKey, 120) || `crt_${randomUUID().slice(0, 12)}`;
      if (!onSessionCreate) {
        recordAndSend(st, {
          type: "session.create_ack",
          requestId,
          ok: false,
          reason: "create_unavailable",
          error: "电脑端尚未挂载新建会话处理器",
        }, { storeInRing: false });
        return;
      }
      try {
        const { type: _frameType, ...bodyFields } = msg;
        const res = await onSessionCreate({
          deviceId: st.deviceId,
          paired: conn.bearerVerified && conn.authenticated,
          requestId,
          ...bodyFields,
        });
        const ok = Boolean(res && res.ok === true);
        recordAndSend(st, {
          ...(res && typeof res === "object" ? res : {}),
          type: "session.create_ack",
          ok,
          requestId: cleanStr(res?.requestId, 120) || requestId,
        });
      } catch (err) {
        recordAndSend(st, {
          type: "session.create_ack",
          requestId,
          ok: false,
          reason: "create_failed",
          error: err instanceof Error ? err.message : String(err),
        }, { storeInRing: false });
      }
      return;
    }

    if (type === "decision.resolve") {
      const requestId = cleanStr(msg.requestId, 80) || `dec_${randomUUID().slice(0, 12)}`;
      const questionId = cleanStr(msg.questionId, 100), choice = cleanStr(msg.choice, 120), note = cleanStr(msg.note, 300);
      if (!questionId || !choice) {
        recordAndSend(st, { type: "decision.resolve_ack", requestId, ok: false, error: "缺少 questionId 或 choice" }, { storeInRing: false });
        return;
      }
      try {
        const res = onDecisionResolve
          ? await onDecisionResolve({
            deviceId: st.deviceId,
            questionId,
            choice,
            note,
            workspaceDir: cleanStr(msg.workspaceDir, 400),
            override: msg.override === true,
            currentArtifactVersion: cleanStr(msg.currentArtifactVersion, 80),
            seenArtifactVersion: cleanStr(msg.seenArtifactVersion || msg.expectedArtifactVersion || msg.artifactVersion, 80),
            confirmVersionChange: msg.confirmVersionChange === true,
          })
          : { ok: true, status: "applied", resolved: true, matched: true, questionId, choice };
        const ok = onDecisionResolve
          ? Boolean(res && res.ok === true && res.resolved !== false && res.matched !== false)
          : true;
        const resolved = ok && (res?.resolved !== false);
        const matched = Boolean(res?.matched !== undefined ? res.matched : ok);
        const status = cleanStr(res?.status, 40) || (ok ? "applied" : "error");
        recordAndSend(st, {
          type: "decision.resolve_ack",
          requestId,
          ok,
          status,
          resolved,
          matched,
          ...(typeof res?.httpStatus === "number" ? { httpStatus: res.httpStatus } : {}),
          questionId,
          choice,
          ...(res && typeof res === "object" ? { result: res } : {}),
          ...(res?.error || (!ok && res?.message) ? { error: res.error || res.message } : {}),
        });
        if (ok && resolved) pushDecisionSync("*", { action: "resolved", questionId, choice, status, resolved: true, matched: true,
          ...(res?.workspaceDir ? {workspaceDir:cleanStr(res.workspaceDir,400)} : {}), resolvedBy: `mobile:${st.deviceId}` });
      } catch (err) {
        recordAndSend(st, { type: "decision.resolve_ack", requestId, ok: false, status: "error", resolved: false, matched: false, questionId, choice, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    if (type === "relay.ack") {
      const commandId = cleanStr(msg.commandId, 80);
      const claimedDev = cleanStr(msg.deviceId, 80);
      if (claimedDev && claimedDev !== st.deviceId) return;
      const pending = pendingRelays.get(commandId);
      const ackedAt = new Date(nowFn()).toISOString();
      if (pending && pending.deviceId === st.deviceId) {
        pending.acked = true;
        pending.ackedAt = ackedAt;
        if (pending.ackTimer) { clearTimeout(pending.ackTimer); pending.ackTimer = null; }
        if (!pending.waitForResult) pendingRelays.delete(commandId);
        if (pending.ackResolve) { const fn = pending.ackResolve; pending.ackResolve = null; fn({ ok: true, acked: true, commandId, deviceId: st.deviceId, ackedAt }); }
        if (onRelayAck) try { onRelayAck({ deviceId: st.deviceId, commandId, commandType: pending.commandType, ackedAt }); } catch {}
        emitEvent("e2ee.stream.relay.ack", { deviceId: st.deviceId, commandId, commandType: pending.commandType, ackedAt });
      } else if (commandId && onRelayAck) {
        try { onRelayAck({ deviceId: st.deviceId, commandId, ackedAt }); } catch {}
      }
      return;
    }

    if (type === "relay.result") {
      const commandId = cleanStr(msg.commandId, 80);
      const claimedDev = cleanStr(msg.deviceId, 80);
      if (claimedDev && claimedDev !== st.deviceId) return;
      const pending = pendingRelays.get(commandId);
      const blockedBySafetyGuard = msg.blockedBySafetyGuard === true;
      const isUnknownInterrupted = cleanStr(msg.status, 40).toLowerCase() === "unknown_interrupted";
      const ok = !blockedBySafetyGuard && !isUnknownInterrupted && msg.ok === true;
      const completedAt = new Date(nowFn()).toISOString();
      const status = isUnknownInterrupted ? "unknown_interrupted" : (blockedBySafetyGuard ? "blocked" : (ok ? "completed" : "failed"));
      const error = cleanStr(msg.error, 400) || (blockedBySafetyGuard ? "触发手机端安全/支付红线守卫，已拦截执行" : (isUnknownInterrupted ? "手机执行途中进程中断，结局未知，请人工确认" : ""));
      if (pending && pending.deviceId === st.deviceId) {
        pendingRelays.delete(commandId);
        if (pending.ackTimer) clearTimeout(pending.ackTimer);
        if (pending.resultTimer) clearTimeout(pending.resultTimer);
        const receipt = {
          ok, acked: true, delivered: true, completed: !isUnknownInterrupted, commandId, deviceId: st.deviceId, commandType: pending.commandType,
          status,
          ...(msg.result !== undefined ? { result: msg.result } : {}), ...(error ? { error } : {}),
          blockedBySafetyGuard, completedAt, elapsedMs: Math.max(0, nowFn() - pending.createdMs),
        };
        if (pending.ackResolve) pending.ackResolve({ ok: true, acked: true, commandId, deviceId: st.deviceId });
        if (pending.resultResolve) pending.resultResolve(receipt);
        if (onRelayResult) try { onRelayResult(receipt); } catch {}
        emitEvent("e2ee.stream.relay.result", receipt);
      } else if (commandId) {
        const lateReceipt = {
          ok, acked: true, delivered: true, completed: !isUnknownInterrupted, commandId, deviceId: st.deviceId,
          status,
          ...(msg.result !== undefined ? { result: msg.result } : {}), ...(error ? { error } : {}),
          blockedBySafetyGuard, completedAt,
        };
        if (onRelayResult) try { onRelayResult(lateReceipt); } catch {}
        emitEvent("e2ee.stream.relay.result", lateReceipt);
      }
      return;
    }

    if (type === "control.action") {
      const requestId = cleanStr(msg.requestId, 80) || `ctl_${randomUUID().slice(0, 12)}`;
      const action = cleanStr(msg.action, 64);
      const payload = (msg.payload && typeof msg.payload === "object" && !Array.isArray(msg.payload))
        ? msg.payload
        : ((msg.params && typeof msg.params === "object" && !Array.isArray(msg.params)) ? msg.params : {});
      if (!action) { recordAndSend(st, { type: "control.ack", requestId, action: "", ok: false, error: "缺少 action" }, { storeInRing: false }); return; }
      try {
        const res = onControlAction ? await onControlAction({ deviceId: st.deviceId, requestId, action, payload }) : { ok: true, action };
        recordAndSend(st, { type: "control.ack", requestId, action, ok: res?.ok !== false, ...(res && typeof res === "object" ? { result: res } : {}), ...(res?.error ? { error: res.error } : {}) });
      } catch (err) {
        recordAndSend(st, { type: "control.ack", requestId, action, ok: false, error: err instanceof Error ? err.message : String(err) });
      }
      return;
    }

    recordAndSend(st, { type: "error", code: "unsupported_frame_type", error: `不支持的帧类型：${type || "(空)"}` }, { storeInRing: false });
  }

  function handleHelloFrame(conn, rawText) {
    let hello;
    try { hello = JSON.parse(rawText); } catch { closeConn(conn, 1002, "invalid_hello_json"); return; }
    if (!hello || typeof hello !== "object" || hello.type !== "hello" || hello.v !== 1) { closeConn(conn, 1002, "expected_hello_v1"); return; }
    const deviceId = cleanStr(hello.deviceId, 80);
    const keyId = cleanStr(hello.keyId, 32);
    const clientNonceB64 = cleanStr(hello.clientNonceB64, 128);
    if (!deviceId || !SAFE_ID_RE.test(deviceId)) { closeConn(conn, 1008, "invalid_device_id"); return; }
    const hostKey = resolveHostKey();
    if (!hostKey || keyId !== hostKey.keyId) { closeConn(conn, 1008, "key_id_mismatch"); return; }

    const clientAuthTagB64 = cleanStr(hello.clientAuthTagB64, 128);
    let clientKeyProven = false;
    if (clientAuthTagB64) {
      if (!verifyClientHelloAuthTag({ keyBuf: hostKey.keyBuf, clientNonceB64, deviceId, clientAuthTagB64 })) {
        closeConn(conn, 1008, "invalid_client_auth_tag");
        return;
      }
      clientKeyProven = true;
    }

    const serverNonce = randomBytes(32);
    const serverNonceB64 = serverNonce.toString("base64");
    let keys;
    try { keys = deriveStreamKeys({ keyBuf: hostKey.keyBuf, clientNonce: clientNonceB64, serverNonce }); }
    catch { closeConn(conn, 1008, "invalid_client_nonce"); return; }

    const st = ensureDeviceState(deviceId);
    const hasLiveExisting = Boolean(st.conn && st.conn !== conn && !st.conn.closed);
    const canTakeoverNow = !hasLiveExisting || conn.bearerVerified || clientKeyProven;
    if (hasLiveExisting && canTakeoverNow) closeConn(st.conn, 1000, "superseded_by_reconnect");

    if (conn.helloTimer) { clearTimeout(conn.helloTimer); conn.helloTimer = null; }
    conn.authenticated = true;
    conn.deviceId = deviceId;
    conn.c2sKey = keys.c2sKey;
    conn.s2cKey = keys.s2cKey;
    conn.lastClientSeq = 0;
    conn.awaitingProofToTakeover = !canTakeoverNow;
    if (canTakeoverNow) {
      st.conn = conn;
      st.lastSeenMs = nowFn();
      if (clientKeyProven) rememberVerifiedStream(st, conn);
    }
    else if (helloTimeoutMs > 0) {
      // Unproven contender when an active session exists must prove key possession via first GCM frame before timeout
      conn.helloTimer = setTimeout(() => { if (conn.awaitingProofToTakeover) closeConn(conn, 1008, "takeover_proof_timeout"); }, helloTimeoutMs);
      conn.helloTimer.unref?.();
    }

    const authTagB64 = computeHelloOkAuthTag({ s2cKey: keys.s2cKey, clientNonceB64, serverNonceB64, deviceId });
    const reqResumeRaw = hello.resumeFromSeq;
    const wantsResume = typeof reqResumeRaw === "number" && Number.isSafeInteger(reqResumeRaw) && reqResumeRaw > 0;
    const reqSessionId = cleanStr(hello.sessionId, 80);

    const initialPlan = computeResumePlan(st, { wantsResume, reqResumeRaw, reqSessionId });

    conn.sendText(JSON.stringify({
      type: "hello_ok", v: 1, serverNonceB64, sessionId: st.sessionId,
      resumedCount: initialPlan.replayFrames.length, latestSeq: st.serverSeq, authTagB64,
    }));

    if (canTakeoverNow) {
      for (const entry of initialPlan.replayFrames) sendEncryptedOnConn(conn, entry.seq, entry.payload);
      if (initialPlan.needsResync) {
        recordAndSend(st, { type: "resync_required", earliestSeq: st.ring[0]?.seq ?? 0, latestSeq: st.serverSeq, reason: initialPlan.resyncReason }, { storeInRing: false });
      }
      emitEvent("e2ee.stream.connected", { deviceId, sessionId: st.sessionId, resumedCount: initialPlan.replayFrames.length, needsResync: initialPlan.needsResync });
    } else {
      // Do not freeze replayFrames here: frames produced during the takeover proof window
      // must be recomputed live from st.ring at the exact moment takeover succeeds.
      conn.pendingResume = { wantsResume, reqResumeRaw, reqSessionId, helloLatestSeq: st.serverSeq };
    }
  }

  function computeResumePlan(st, { wantsResume, reqResumeRaw, reqSessionId }) {
    const sessionMatches = !reqSessionId || reqSessionId === st.sessionId;
    const earliestSeq = st.ring.length > 0 ? st.ring[0].seq : (st.serverSeq > 0 ? st.serverSeq + 1 : 0);
    let replayFrames = [];
    let needsResync = false;
    let resyncReason = "";
    if (wantsResume) {
      if (!sessionMatches || reqResumeRaw > st.serverSeq) {
        needsResync = true; resyncReason = "session_reset";
      } else if (reqResumeRaw === st.serverSeq) {
        replayFrames = [];
      } else if (st.ring.length > 0 && reqResumeRaw >= earliestSeq - 1) {
        replayFrames = st.ring.filter((entry) => entry.seq > reqResumeRaw);
      } else {
        needsResync = true; resyncReason = "window_overflow";
      }
    }
    return { replayFrames, needsResync, resyncReason };
  }

  function handleUpgrade(req, socket, head) {
    let pathname = "/";
    try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch {}
    if (pathname !== streamPath) return false;
    if (disposed) { rejectHttpUpgrade(socket, 503, "Service Unavailable", "stream_disposed"); return true; }
    if (activeConns.size >= maxActiveConns) { rejectHttpUpgrade(socket, 503, "Service Unavailable", "too_many_connections"); return true; }
    if ((req.method || "GET").toUpperCase() !== "GET") { rejectHttpUpgrade(socket, 405, "Method Not Allowed"); return true; }
    if (headerValue(req, "upgrade").toLowerCase() !== "websocket") { rejectHttpUpgrade(socket, 426, "Upgrade Required", "websocket_required"); return true; }
    const wsKey = headerValue(req, "sec-websocket-key");
    if (!wsKey) { rejectHttpUpgrade(socket, 400, "Bad Request", "missing_sec_websocket_key"); return true; }
    let bearerVerified = false;
    if (verifyBearerToken) {
      const auth = headerValue(req, "authorization");
      if (!/^Bearer\s+/i.test(auth) || !verifyBearerToken(auth.replace(/^Bearer\s+/i, "").trim())) {
        rejectHttpUpgrade(socket, 401, "Unauthorized", "invalid_bearer_token");
        return true;
      }
      bearerVerified = true;
    }

    const accept = computeWsAccept(wsKey);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    socket.setNoDelay?.(true);

    const conn = {
      socket, authenticated: false, bearerVerified, awaitingProofToTakeover: false, closed: false, deviceId: "",
      entry: req.exoRestrictedIngress === true ? "restricted" : "direct",
      c2sKey: null, s2cKey: null, lastClientSeq: 0, lastPongMs: nowFn(), helloTimer: null, pingTimer: null,
      sendText(text) {
        if (this.closed || this.socket.destroyed || this.socket.writableEnded || this.socket.writable === false) return false;
        if (typeof this.socket.writableLength === "number" && this.socket.writableLength > MAX_SOCKET_BACKPRESSURE_BYTES) {
          closeConn(this, 1006, "write_backpressure_overflow");
          return false;
        }
        try {
          this.socket.write(encodeWsFrame(0x1, Buffer.from(text, "utf8")), (err) => {
            if (err && !this.closed) closeConn(this, 1006, "write_failed");
          });
          return true;
        } catch {
          closeConn(this, 1006, "write_failed");
          return false;
        }
      },
    };
    activeConns.add(conn);

    if (helloTimeoutMs > 0) {
      conn.helloTimer = setTimeout(() => { if (!conn.authenticated) closeConn(conn, 1008, "hello_timeout"); }, helloTimeoutMs);
      conn.helloTimer.unref?.();
    }

    if (pingIntervalMs > 0) {
      conn.pingTimer = createUnrefInterval(() => {
        if (conn.closed) return;
        if (nowFn() - conn.lastPongMs > pongTimeoutMs) { closeConn(conn, 1001, "pong_timeout"); return; }
        try { conn.socket.write(encodeWsFrame(0x9, Buffer.from("exo", "utf8"))); } catch { closeConn(conn, 1006, "ping_write_failed"); }
      }, pingIntervalMs);
    }

    const parser = createWsFrameParser({
      maxFrameBytes, requireMask: true,
      onProtocolError: (code, reason) => closeConn(conn, code, reason),
      onFrame: ({ opcode, payload }) => {
        if (conn.closed) return;
        conn.lastPongMs = nowFn();
        if (opcode === 0x8) { closeConn(conn, 1000, "client_close"); return; }
        if (opcode === 0x9) { try { conn.socket.write(encodeWsFrame(0xa, payload)); } catch {} return; }
        if (opcode === 0xa) return;
        if (opcode !== 0x1) { closeConn(conn, 1003, "text_frames_only"); return; }

        const text = payload.toString("utf8");
        if (!conn.authenticated) { handleHelloFrame(conn, text); return; }

        let env;
        try { env = JSON.parse(text); } catch { closeConn(conn, 1008, "invalid_envelope_json"); return; }
        if (!env || typeof env.s !== "number" || !Number.isSafeInteger(env.s) || env.s <= conn.lastClientSeq) {
          closeConn(conn, 1008, "replay_or_out_of_order_seq");
          return;
        }
        let dec;
        try { dec = decryptStreamFrame({ keyBuf: conn.c2sKey, direction: "c2s", deviceId: conn.deviceId, envelope: env }); }
        catch { closeConn(conn, 1008, "gcm_decrypt_failed"); return; }

        conn.lastClientSeq = dec.seq;
        const st = deviceStates.get(conn.deviceId);
        if (!st) { closeConn(conn, 1011, "missing_device_state"); return; }
        if (conn.awaitingProofToTakeover) {
          conn.awaitingProofToTakeover = false;
          if (conn.helloTimer) { clearTimeout(conn.helloTimer); conn.helloTimer = null; }
          if (st.conn && st.conn !== conn) closeConn(st.conn, 1000, "superseded_by_reconnect");
          st.conn = conn;
          st.lastSeenMs = nowFn();
          const pr = conn.pendingResume;
          conn.pendingResume = null;
          let resumedCount = 0;
          let needsResync = false;
          if (pr) {
            const plan = pr.wantsResume
              ? computeResumePlan(st, { wantsResume: true, reqResumeRaw: pr.reqResumeRaw, reqSessionId: pr.reqSessionId })
              : (st.serverSeq > pr.helloLatestSeq
                ? computeResumePlan(st, { wantsResume: true, reqResumeRaw: pr.helloLatestSeq, reqSessionId: st.sessionId })
                : { replayFrames: [], needsResync: false, resyncReason: "" });
            resumedCount = plan.replayFrames.length;
            needsResync = plan.needsResync;
            for (const entry of plan.replayFrames) sendEncryptedOnConn(conn, entry.seq, entry.payload);
            if (plan.needsResync) recordAndSend(st, { type: "resync_required", earliestSeq: st.ring[0]?.seq ?? 0, latestSeq: st.serverSeq, reason: plan.resyncReason }, { storeInRing: false });
          }
          emitEvent("e2ee.stream.connected", { deviceId: st.deviceId, sessionId: st.sessionId, resumedCount, needsResync });
        }
        rememberVerifiedStream(st, conn);
        void handleBusinessFrame(conn, st, dec.payload);
      },
    });

    socket.on("data", (chunk) => { if (!conn.closed) parser(chunk); });
    socket.on("end", () => closeConn(conn, 1000, "peer_ended"));
    socket.on("error", () => closeConn(conn, 1006, "socket_error"));
    socket.on("close", () => {
      if (conn.closed) return;
      conn.closed = true;
      activeConns.delete(conn);
      if (conn.helloTimer) { clearTimeout(conn.helloTimer); conn.helloTimer = null; }
      if (conn.pingTimer) { clearInterval(conn.pingTimer); conn.pingTimer = null; }
      if (conn.deviceId) { const st = deviceStates.get(conn.deviceId); if (st && st.conn === conn) st.conn = null; }
      if (conn.authenticated) emitEvent("e2ee.stream.disconnected", { deviceId: conn.deviceId, code: 1006, reason: "socket_closed" });
    });
    if (head && head.length > 0) parser(head);
    return true;
  }

  function resolveTargets(target) {
    if (target === "*" || target === "all") return [...deviceStates.values()];
    if (typeof target === "string" && target.trim()) {
      const st = deviceStates.get(target.trim());
      return st ? [st] : [];
    }
    if (target && typeof target === "object" && target.sessionId) {
      return [...deviceStates.values()].filter((st) => st.attachedSession?.sessionId === target.sessionId);
    }
    return [];
  }

  function pushSessionDelta(target, delta = {}) {
    const sent = [];
    for (const st of resolveTargets(target)) {
      const r = recordAndSend(st, { type: "session.delta", ...delta, ts: delta.ts ?? nowFn() });
      sent.push({ deviceId: st.deviceId, ...r });
    }
    return sent;
  }

  function pushDecisionSync(target, syncPayload = {}) {
    const sent = [];
    for (const st of resolveTargets(target)) {
      const r = recordAndSend(st, { type: "decision.sync", ...syncPayload, ts: syncPayload.ts ?? nowFn() });
      sent.push({ deviceId: st.deviceId, ...r });
    }
    return sent;
  }

  async function sendRelayCommand(deviceId, command = {}, callOpts = {}) {
    if (disposed) return { ok: false, acked: false, completed: false, error: "实时流已关闭" };
    let targetId = cleanStr(deviceId, 80);
    if (!targetId || targetId.toLowerCase() === "auto") {
      const online = [...deviceStates.values()].filter((s) => s.conn && s.conn.authenticated).sort((a, b) => b.lastSeenMs - a.lastSeenMs);
      if (online.length === 0) throw new Error("当前没有通过加密实时流在线的手机设备");
      targetId = online[0].deviceId;
    }
    const st = deviceStates.get(targetId);
    if (!st) throw new Error(`未找到已连接的手机设备：${targetId}`);
    const commandType = cleanStr(command.commandType || command.type, 48);
    if (!commandType) throw new Error("缺少 commandType");
    const commandId = cleanStr(command.commandId, 80) || `scmd_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
    const timeoutMs = Math.max(200, Math.min(60_000, Number(callOpts.timeoutMs ?? command.timeoutMs) || DEFAULT_RELAY_TIMEOUT_MS));
    const ackTimeoutMs = Math.max(100, Math.min(timeoutMs, Number(callOpts.ackTimeoutMs) || 3000));
    const waitForResult = Boolean(callOpts.waitForResult ?? command.waitForResult);
    const waitForAck = callOpts.waitForAck !== undefined ? Boolean(callOpts.waitForAck) : !waitForResult;
    const now = nowFn();
    const wire = {
      type: "relay.command", commandId, commandType,
      payload: command.payload && typeof command.payload === "object" && !Array.isArray(command.payload) ? command.payload : {},
      timeoutMs, createdAt: new Date(now).toISOString(),
    };

    if (!waitForResult && !waitForAck) {
      const { seq, delivered } = recordAndSend(st, wire);
      return { ok: true, commandId, deviceId: targetId, seq, delivered, acked: false };
    }

    const entry = { deviceId: targetId, commandType, waitForResult, acked: false, ackResolve: null, ackTimer: null, resultResolve: null, resultTimer: null, createdMs: now };
    pendingRelays.set(commandId, entry);
    const { seq, delivered } = recordAndSend(st, wire);

    if (!waitForResult && waitForAck) {
      return new Promise((resolveAck) => {
        entry.ackResolve = (ackRes) => resolveAck({ ...ackRes, seq, delivered });
        entry.ackTimer = setTimeout(() => {
          pendingRelays.delete(commandId);
          entry.ackResolve = null;
          resolveAck({ ok: false, acked: false, commandId, deviceId: targetId, seq, delivered, timedOut: true, error: "等待手机 relay.ack 超时" });
        }, ackTimeoutMs);
        entry.ackTimer.unref?.();
      });
    }

    return new Promise((resolveResult) => {
      entry.resultResolve = resolveResult;
      entry.resultTimer = setTimeout(() => {
        pendingRelays.delete(commandId);
        if (entry.ackTimer) clearTimeout(entry.ackTimer);
        resolveResult({
          ok: false, acked: entry.acked, delivered, completed: false, timedOut: true,
          commandId, deviceId: targetId, commandType, elapsedMs: Math.max(0, nowFn() - now), error: "等待手机 relay.result 超时",
        });
      }, timeoutMs);
      entry.resultTimer.unref?.();
    });
  }

  function attachUpgradeHandler(httpServer) {
    if (!httpServer || typeof httpServer.on !== "function") throw new TypeError("attachUpgradeHandler requires an http.Server");
    const listener = (req, socket, head) => { handleUpgrade(req, socket, head); };
    httpServer.on("upgrade", listener);
    const detach = () => { try { httpServer.off?.("upgrade", listener); } catch {} };
    attachedServers.add(detach);
    return detach;
  }

  function isPairedDevice(deviceId) {
    const conn = deviceStates.get(deviceId)?.conn;
    return Boolean(conn?.authenticated && conn.bearerVerified && !conn.closed &&
      !conn.socket?.destroyed && !conn.socket?.readableEnded &&
      (!pingIntervalMs || nowFn() - conn.lastPongMs <= pongTimeoutMs));
  }
  function getStatus() {
    const devices = [...deviceStates.values()].map((st) => ({
      deviceId: st.deviceId, sessionId: st.sessionId,
      paired: isPairedDevice(st.deviceId),
      entry: st.conn?.entry || st.lastVerifiedEntry || "",
      lastVerifiedAt: st.lastVerifiedAt || "",
      lastVerifiedEntry: st.lastVerifiedEntry || "",
      connected: Boolean(st.conn && st.conn.authenticated && !st.conn.closed && !st.conn.socket?.readableEnded &&
        !st.conn.socket?.destroyed && (!pingIntervalMs || nowFn() - st.conn.lastPongMs <= pongTimeoutMs)),
      ...(st.conn?.appVersion ? { appVersion: st.conn.appVersion } : {}),
      latestSeq: st.serverSeq, bufferedFrames: st.ring.length,
      attachedSession: st.attachedSession ? { ...st.attachedSession } : null,
      lastSeenAt: new Date(Math.max(st.lastSeenMs, st.conn?.lastPongMs || 0)).toISOString(),
    }));
    return {
      ok: true, path: streamPath, connectedCount: devices.filter((d) => d.connected).length,
      devices, pendingRelayCount: pendingRelays.size,
    };
  }

  function dispose() {
    disposed = true;
    for (const detach of [...attachedServers]) { detach(); attachedServers.delete(detach); }
    for (const conn of [...activeConns]) closeConn(conn, 1001, "server_disposing");
    for (const [cmdId, entry] of [...pendingRelays.entries()]) {
      pendingRelays.delete(cmdId);
      if (entry.ackTimer) clearTimeout(entry.ackTimer);
      if (entry.resultTimer) clearTimeout(entry.resultTimer);
      if (entry.ackResolve) entry.ackResolve({ ok: false, acked: false, commandId: cmdId, error: "实时流已关闭" });
      if (entry.resultResolve) entry.resultResolve({ ok: false, acked: entry.acked, completed: false, commandId: cmdId, error: "实时流已关闭" });
    }
    deviceStates.clear();
  }

  return {
    handleUpgrade, attachUpgradeHandler,
    pushSessionDelta, pushDecisionSync, sendRelayCommand, isPairedDevice,
    currentInstallation: id=>isPairedDevice(id) ? deviceStates.get(id)?.conn?.installation : undefined,
    getStatus, dispose,
  };
}
