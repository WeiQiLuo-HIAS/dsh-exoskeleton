// Mobile delegation uses the same durable receipt source on send and on read.
// Never substitute a thread's most recent activity for a particular request.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";
import { HARNESS_V2_ROUTES } from "../core/harness-v2-contracts.mjs";
import { sameProject } from "./mobile-session-target.mjs";
import { mobileTurnIdentity, supportsMobileTurns } from "./mobile-turn-route.mjs";
import { mobileDelegateFields } from "./mobile-turns.mjs";
import { bindVersionLockedReference } from "./room-thread-contract.mjs";
import { headerValue, readJsonBody, sendJson } from "./server-helpers.mjs";

const text = value => typeof value === "string" ? value.trim() : "";
const hash = value => createHash("sha256").update(value).digest("hex");
const fail = (status, reason, error) => ({ ok: false, status, reason, error });
const mismatch = () => fail(409, "target_receipt_mismatch", "回执与项目、会话或原编号不一致。请核对原件，勿重新投递。");
const badInput = () => fail(400, "invalid_delegate", "请核对目标宿主、原会话和原请求号或投递号。");

function field(input, keys, lower = false) {
  const seen = new Set();
  for (const key of keys) {
    const values = input instanceof URLSearchParams ? input.getAll(key) : [input[key]];
    for (const value of values) {
      if (value == null || value === "") continue;
      if (!text(value) || /[\x00-\x1f\x7f]/.test(value)) throw Error();
      seen.add(lower ? value.trim().toLowerCase() : value.trim());
    }
  }
  if (seen.size > 1) throw Error();
  return [...seen][0] || "";
}

// Match the identity used to stage /mobile/material. A client-supplied label
// cannot select another pairing or the desktop/room receipt namespace.
const namespace = (paired, label) => "delegate:" + hash(JSON.stringify([paired, label]));
function owner(req, label) {
  const auth = headerValue(req, "authorization");
  const paired = /^Bearer\s+\S+$/i.test(auth) ? "http:" + hash(auth.replace(/^Bearer\s+/i, "")) : "";
  return { paired, deviceId: !paired && !label ? "mobile-delegate" : namespace(paired, label) };
}

// Project history returns one exact owner-visible item. Walk only the specific
// reply chain, never a newer submission with a similar title or version.
async function reference(projectRoom, workspaceDir, refMessageId, refVersionId) {
  if (!refMessageId || !workspaceDir || !projectRoom) return null;
  const seen = new Set();
  let id = refMessageId;
  while (id && !seen.has(id)) {
    seen.add(id);
    const page = await projectRoom({ action: "history", workspaceDir, messageId: id });
    const m = page?.messages?.length === 1 && page.messages[0];
    if (!page?.ok || page.workspaceDir !== workspaceDir || m?.id !== id) return null;
    if (!refVersionId) return { refMessageId };
    if (m.kind === "submit" && m.record?.type === "submit" && ["event", "excerpt"].includes(m.record.origin)) {
      if (m.record.version !== refVersionId) return null;
      try {
        bindVersionLockedReference({ messageId: id, versionId: refVersionId, requireVerified: true,
          versions: [{ messageId: id, versionId: m.record.version }] });
      } catch { return null; }
      return { refMessageId, refVersionId };
    }
    if (m.kind !== "group" || m.refVersionId !== refVersionId) return null;
    id = m.replyTo;
  }
  return null;
}

function codexReceipt(row, target, requested) {
  if (row?.ok === false) return row;
  const { sessionId, workspaceDir, requestId, deliveryId } = target;
  const nativeWorkspaceDir = row?.nativeWorkspaceDir || row?.workspaceDir;
  if (!row?.ok || row.hostId !== "codex" || row.sessionId !== sessionId ||
      !text(nativeWorkspaceDir) || !isAbsolute(nativeWorkspaceDir) ||
      !row.requestId || !row.deliveryId || (requestId && row.requestId !== requestId) ||
      (deliveryId && row.deliveryId !== deliveryId) ||
      (workspaceDir && !sameProject(row.projectWorkspaceDir, workspaceDir))) return mismatch();
  const saved = {};
  for (const key of ["refMessageId", "refVersionId", "uploadId", "attachmentsAccepted", "acceptedAttachmentCount"]) {
    if (row.delegateReceipt?.[key] != null) saved[key] = row.delegateReceipt[key];
  }
  for (const [key, value] of Object.entries(requested)) if (saved[key] !== value) return mismatch();
  const completed = row.completed === true && !!text(row.reply) && !row.partial;
  const working = row.partial === true || row.deliveryStatus === "in_progress";
  const state = completed ? "replied" : working ? "in_progress" :
    row.wakeState === "inserted" ? "accepted" : row.queued ? "queued" : "pending";
  return { ...row, targetHostId: "codex", targetSessionId: sessionId,
    workspaceDir: workspaceDir || row.projectWorkspaceDir || "", nativeWorkspaceDir,
    ...saved, completed, state, readConfirmed: row.readConfirmed === true,
    replyPreview: completed || row.partial ? row.reply : "" };
}

// The Java client may only know the request ID after a lost response. The
// authenticated turn, not the retried GET parameters, supplies its evidence.
function phoneReceipt(row, hostId, target, requested) {
  if (row?.ok === false) return fail(Number.isInteger(row.status) && row.status >= 400 && row.status < 600 ? row.status : 409,
    row.reason || "unconfirmed", row.error || "未核实委派结果，请按原编号查收。");
  const { sessionId, workspaceDir, requestId, deliveryId } = target;
  const saved = mobileDelegateFields(row?.delegateReceipt);
  if (row?.ok !== true || row.hostId !== hostId || row.sessionId !== sessionId ||
      (row.targetHostId && row.targetHostId !== hostId) || (row.targetSessionId && row.targetSessionId !== sessionId) ||
      (row.conversationId && row.conversationId !== sessionId) ||
      (workspaceDir ? !sameProject(row.workspaceDir, workspaceDir) : row.workspaceDir !== "") ||
      row.requestId !== requestId || !text(row.deliveryId) || (deliveryId && row.deliveryId !== deliveryId) ||
      !text(row.deliveryStatus) || row.deliveryStatus.startsWith("created_") || saved === null ||
      Object.entries(requested).some(([key, value]) => saved?.[key] !== value)) return mismatch();
  const signed = row.readConfirmed === true && Number.isFinite(Date.parse(row.ackedAt)) &&
    ["acknowledged", "in_progress", "done"].includes(row.ackStatus);
  const completed = row.state === "replied" && row.completed === true && !row.partial && !!text(row.reply);
  if (((row.state === "replied" || row.completed) && !completed) ||
      (completed && hostId === "antigravity" && (!signed || !text(row.replyDeliveryId))) ||
      (["acknowledged", "in_progress", "done"].includes(row.state) && !signed)) return mismatch();
  const accepted = hostId === "antigravity" && row.wake?.state === "accepted" && !signed && !completed;
  const state = accepted ? "accepted" : row.state === "unknown" ? "pending" : row.state;
  if (!["pending", "queued", "accepted", "delivered", "acknowledged", "in_progress", "done", "replied"].includes(state))
    return mismatch();
  return { ok: true, hostId, targetHostId: hostId, sessionId, targetSessionId: sessionId, conversationId: sessionId,
    workspaceDir, requestId, deliveryId: row.deliveryId, deliveryStatus: row.deliveryStatus, ...saved,
    receiptSupported: true, state, completed, partial: false, queued: row.queued === true, readConfirmed: signed,
    ackStatus: signed ? row.ackStatus : "unacked", ...(signed && { ackedAt: row.ackedAt, autoRead:row.autoRead===true }),
    ...(row.wake && { wake: row.wake }), ...(row.idempotent != null && { idempotent: row.idempotent }),
    replyPreview: completed ? row.reply : "", ...(completed && { reply: row.reply }),
    ...(completed && row.replyDeliveryId && { replyDeliveryId: row.replyDeliveryId }) };
}

async function delegate(input, read, req, { codexMobile, getRelay, projectRoom, materialStore }) {
  let hostId, sessionId, workspaceDir, requestId, deliveryId, device, refMessageId, refVersionId, uploadId;
  try {
    hostId = field(input, ["targetHostId", "hostId"], true);
    sessionId = field(input, ["targetSessionId", "sessionId", "conversationId"]);
    workspaceDir = field(input, ["workspaceDir"]);
    requestId = field(input, ["requestId", "idempotencyKey"]);
    deliveryId = field(input, ["deliveryId"]);
    const label = field(input, ["deviceId"]);
    device = owner(req, label);
    if (hostId === "antigravity" || hostId === "dsh") {
      if (!device.paired) return fail(403, "pair_required", "请使用已配对的手机委派和查收。");
      const scope = field(input, ["receiptScope"]);
      if (scope) {
        const identity = mobileTurnIdentity({ deviceId: device.paired }, req.exoAuthenticatedEnvelope, hostId, scope);
        if (!identity.ok) return identity;
        device = { paired: identity.deviceId, deviceId: namespace(identity.deviceId, label) };
      }
    }
    refMessageId = field(input, ["refMessageId"]);
    refVersionId = field(input, ["refVersionId"]);
    if (read && (hostId === "antigravity" || hostId === "dsh")) uploadId = field(input, ["uploadId"]);
  } catch { return badInput(); }
  if (!hostId || !sessionId || (workspaceDir && !isAbsolute(workspaceDir)) ||
      hostId.length > 80 || sessionId.length > 120 || workspaceDir.length > 400 ||
      requestId.length > 120 || deliveryId.length > 100 || refMessageId.length > 120 ||
      refVersionId.length > (["codex", "antigravity", "dsh"].includes(hostId) ? 120 : 80) ||
      (read ? !requestId && !deliveryId : !requestId || deliveryId)) return badInput();
  const target = { sessionId, workspaceDir, requestId, deliveryId };
  const binding = { ...(refMessageId && { refMessageId }), ...(refVersionId && { refVersionId }) };
  if (uploadId) binding.uploadId = uploadId;
  let message = text(input.instruction || input.text || input.message);
  if (!read) {
    if (!message || (input.action && input.action !== "send")) return badInput();
    if ((input.strictVersionBinding || input.versionLock) && !refVersionId) return badInput();
    if (refMessageId || refVersionId) {
      const ref = await reference(projectRoom, workspaceDir, refMessageId, refVersionId);
      if (!ref) return fail(409, "reference_mismatch", "未核实本项目的原消息和所引用版本，未投递。");
      message = "【本项目指定引用 " + JSON.stringify({ workspaceDir, ...ref }) + "，请按原件核对】\n" + message;
    }
    if (input.attachmentUris != null && (!Array.isArray(input.attachmentUris) || input.attachmentUris.length))
      return fail(400, "upload_required", "请先上传附件并提交原批次清单。");
    if (input.uploadId != null || (input.attachments != null && (!Array.isArray(input.attachments) || input.attachments.length))) {
      if (!device.paired || req.exoAuthenticatedEnvelope !== true || !materialStore) {
        return fail(403, "pair_required", "请通过已配对的加密通道交付附件。");
      }
      if (!input.uploadId || !Array.isArray(input.attachments) || !input.attachments.length ||
          !input.attachments.every((item, i) => item?.slot === i)) return badInput();
      try {
        const material = materialStore.prepare({ hostId, sessionId, workspaceDir, requestId,
          deviceId: device.paired, uploadId: input.uploadId, attachments: input.attachments, text: message });
        const receipt = material.receipt;
        if (receipt?.attachmentsAccepted !== true || receipt.uploadId !== input.uploadId ||
            receipt.acceptedAttachmentCount !== input.attachments.length || !text(material.message)) return mismatch();
        Object.assign(binding, { uploadId: receipt.uploadId, attachmentsAccepted: true,
          acceptedAttachmentCount: receipt.acceptedAttachmentCount });
        message = material.message;
      } catch { return fail(409, "upload_mismatch", "附件与本次委派未能核对，未投递。"); }
    }
  }
  if (hostId === "codex") {
    const api = codexMobile;
    if (typeof api?.[read ? "readCodexMobile" : "sendCodexMobile"] !== "function") {
      return fail(503, "codex_unavailable", "Codex 委派入口暂不可用，未改投。");
    }
    const original = { deviceId: device.deviceId, sessionId, projectWorkspaceDir: workspaceDir, requestId };
    const row = read
      ? await api.readCodexMobile({ ...original, deliveryId })
      : await api.sendCodexMobile({ ...original, workspaceDir: "", text: message,
          ...(Object.keys(binding).length && { delegateReceipt: binding }), timeoutMs: input.waitForReply ? 15000 : 0 });
    return codexReceipt(row, target, binding);
  }

  const relay = getRelay();
  if (hostId === "antigravity" || hostId === "dsh") {
    if (!requestId) return fail(400, "missing_request_id", "请带上原手机的请求号查收。");
    if (!supportsMobileTurns(relay, hostId))
      return fail(503, "receipt_unsupported", "当前中枢不能按原号核实手机委派，未改投。");
    const row = read
      ? await relay.readMobile({ ...target, deviceId: device.deviceId, hostId })
      : await relay.sendMobile({ targetHostId: hostId, sessionId, workspaceDir, mode: "existing",
          idempotencyKey: requestId, message, ...(Object.keys(binding).length && { delegateReceipt: binding }) },
          device.deviceId);
    return phoneReceipt(row, hostId, target, binding);
  }
  if (read && !deliveryId) return badInput();
  const out = read
    ? await relay.getDeliveryStatus({ deliveryId, conversationId: sessionId, hostId })
    : await relay.sendToSession({ targetHostId: hostId, targetSessionId: sessionId, workspaceDir: workspaceDir || undefined,
        fromHost: "shellmind", mode: "existing",
        idempotencyKey: requestId, title: "手机跨端委派", message, ...(refVersionId && { artifactVersion: refVersionId }) });
  if (out?.ok === false) return out;
  const d = out?.delivery;
  if (!d || d.targetHostId !== hostId || d.targetSessionId !== sessionId || d.fromHost !== "shellmind" ||
      (deliveryId && deliveryId !== d.deliveryId) || (requestId && requestId !== d.idempotencyKey) ||
      (workspaceDir && !sameProject(workspaceDir, d.workspaceDir)) ||
      (refVersionId && refVersionId !== d.artifactVersion)) return mismatch();
  const readConfirmed = Boolean(d.ackedAt && text(d.ackEvidence) && d.ackedBy === hostId &&
    d.ackedSessionId === sessionId && (!d.deliveredToSessionId || d.deliveredToSessionId === sessionId));
  const state = text(d.reply) ? "replied" : readConfirmed ?
    (["in_progress", "done"].includes(d.ackStatus) ? d.ackStatus : "acknowledged") :
    d.wake?.state === "accepted" ? "accepted" : d.deliveryStatus === "sent_live" ? "delivered" : "queued";
  return { ...out, ...(!read && binding), requestId: d.idempotencyKey, deliveryId: d.deliveryId,
    state, readConfirmed, ...(d.reply && { reply: d.reply }) };
}

export function mountMobileDelegateRoute(webServer, options) {
  return webServer.register({ kind: "exact", path: HARNESS_V2_ROUTES.MOBILE_DELEGATE, auth: "anonymous",
    async handler(req, res) {
      const gate = options.checkAccess(req);
      if (!gate.ok) return sendJson(res, gate.status, { ok: false, error: gate.error });
      const method = (req.method || "GET").toUpperCase();
      if (method !== "GET" && method !== "POST") {
        res.setHeader("allow", "GET, POST");
        return sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST" });
      }
      let input;
      try { input = method === "GET" ? new URL(req.url, "http://127.0.0.1").searchParams : await readJsonBody(req); }
      catch { return sendJson(res, 400, badInput()); }
      const read = method === "GET" || text(input.action).toLowerCase() === "receipt";
      let result;
      try { result = await delegate(input, read, req, options); }
      catch { result = fail(503, "delegate_unconfirmed", "暂时无法核实委派结果，请按原号查收，勿重发。"); }
      sendJson(res, result.ok ? 200 : result.status || 409, result);
    } });
}
