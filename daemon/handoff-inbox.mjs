/**
 * A handoff is durable before any host call. Reusing its key reads the same
 * note, even when host confirmation was interrupted. Only recipients sign.
 */
import { createHash, randomUUID } from "node:crypto";
import { listedImages, readHandoffImage } from "./handoff-images.mjs";
import { mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { normalizeWorkspaceKey } from "../core/shared-text-ws.mjs";

const MAX_NOTES = 200;
const MAX_FULL_MESSAGE_CHARS = 100_000;
const sha256Hex = (s) => createHash("sha256").update(s, "utf8").digest("hex");
const clean = v => typeof v === "string" ? v.trim() : "";
const normWs = p => clean(p) ? normalizeWorkspaceKey(resolve(p.trim())) : "";
const fail = (status, reason, error) => ({ ok: false, status, reason, error });
const storageError = () => fail(503, "inbox_unavailable", "未能核对或保存交接记录，未再次直投。请保留原编号核对。");
const unknown = "直投结果尚未核实。请按原编号查收，勿重发。";
const saveWarning = "原便笺已入箱，直投回执尚未写入磁盘，请保留原编号核对。";

function readInbox(file) {
  try {
    const data = JSON.parse(readFileSync(file, "utf8"));
    if ((data.schemaVersion ?? 1) !== 1 || !Array.isArray(data.notes) ||
        (data.retired && (typeof data.retired !== "object" || Array.isArray(data.retired)))) return null;
    // Older files may contain null placeholders. Never publish or drop an
    // incomplete object that could still own a request key.
    data.notes = data.notes.filter(n => n != null);
    if (data.notes.some(n => !clean(n.noteId) || !clean(n.targetWorkspaceDir) || !clean(n.message) ||
        (n.idempotencyKey != null && typeof n.idempotencyKey !== "string"))) return null;
    return data;
  } catch (e) { return e.code === "ENOENT" ? { notes: [] } : null; }
}

// The shared writer can fall back to overwriting a locked file in place.
// Here a failed rename must leave the last durable reservation intact.
function replaceInbox(file, data) {
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(tmp, JSON.stringify(data) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, file);
    return true;
  } catch {
    try { unlinkSync(tmp); } catch {}
    return false;
  }
}

function fingerprint(n) {
  return sha256Hex(JSON.stringify([normWs(n.targetWorkspaceDir), n.targetSessionId || "", n.targetRole || "",
    n.targetHostId || "", n.artifactVersion || "", n.fromHost || "agent", n.fromSessionId || "",
    n.title || "来自 " + (n.fromHost || "agent") + " 的交接便笺", n.attachments || [], sha256Hex(n.message)]));
}

function receipt(note, idempotent = false) {
  const { noteId, deliveryStatus, copyableSummary, liveDeliveryReason, liveDeliveryState } = note;
  const status = deliveryStatus === "acked" ? "已签收" : deliveryStatus === "read" ? "已打开" :
    deliveryStatus === "delivered_live" ? "已送达，待签收" : "已入箱，待签收";
  return { ok: true, idempotent, note: structuredClone(note), noteId, deliveryStatus, liveDeliveryReason,
    liveDeliveryState, touchedTargetFiles: false, copyableSummary,
    message: "交接便笺 " + noteId + " " + status + "。" + (idempotent ? "返回原回执，未重复投递。" : "") +
      (deliveryStatus === "queued_in_inbox" ? liveDeliveryReason || "" : "") };
}

function outcome(note, live) {
  const host = clean(live?.hostId || live?.target);
  const sid = clean(live?.sessionId || live?.targetSessionId);
  const ws = normWs(live?.workspaceDir || live?.targetWorkspaceDir);
  const evidence = { ...(host && { liveDeliveryTarget: host }), ...(sid && { liveDeliverySessionId: sid }),
    ...(clean(live?.deliveryId) && { liveDeliveryId: clean(live.deliveryId) }) };
  if (live?.ok === false) return { ...evidence, liveDeliveryState: "not_confirmed",
    liveDeliveryReason: clean(live.error || live.reason) || unknown };
  if ((note.targetHostId && host && host !== note.targetHostId) ||
      (sid && note.targetSessionId && sid !== note.targetSessionId) ||
      (live?.sessionId && live.targetSessionId && live.sessionId !== live.targetSessionId) ||
      (ws && ws !== normWs(note.targetWorkspaceDir)) || (live?.noteId && live.noteId !== note.noteId) || live?.created === true)
    return { ...evidence, liveDeliveryState: "unknown", liveDeliveryReason: "直投回执与目标不符，请核对原便笺，勿重发。" };
  if (live?.delivered === true && (!note.targetHostId || host === note.targetHostId) &&
      (note.targetSessionId ? sid === note.targetSessionId : Boolean(ws || live.noteId === note.noteId)))
    return { ...evidence, liveDeliveryState: "delivered", liveDeliveryReason: clean(live.reason) || "目标已确认送达。" };
  if (live?.delivered === true || live?.accepted === true)
    return { ...evidence, liveDeliveryState: "accepted", liveDeliveryReason: "宿主已受理，尚无目标会话送达凭据。" };
  return { ...evidence, liveDeliveryState: live?.delivered === false ? "not_confirmed" : "unknown",
    liveDeliveryReason: clean(live?.reason || live?.error) || unknown };
}

export function mountHandoffInboxRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountHandoffInboxRoutes requires WebServer.register()");
  }
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? resolve(opts.exoHome.trim()) : process.cwd();
  const inboxPath = join(exoHome, "tape", "handoff-inbox.json");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const resolveWorkspace = typeof opts.resolveWorkspace === "function" ? opts.resolveWorkspace : null;
  const tryLiveDeliver = typeof opts.tryLiveDeliver === "function" ? opts.tryLiveDeliver : null;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const { readJsonBody, sendJson } = opts;

  let store = readInbox(inboxPath);
  let notes = store?.notes || [];
  const active = new Set();
  let pendingSave = false, disposed = false;
  const notify = (type, payload) => {
    try { Promise.resolve(emitEvent(type, payload)).catch(() => {}); } catch {}
  };
  // Keep outstanding notes even across long-running projects. Once an old
  // signed note ages out, its compact key still prevents another live send.
  function save(rows) {
    if (disposed || !store) return false;
    const retired = { ...store.retired };
    const old = rows.filter(n => n.deliveryStatus === "acked" && !active.has(n.noteId))
      .sort((a, b) => String(b.ackedAt || "").localeCompare(String(a.ackedAt || ""))).slice(MAX_NOTES);
    const next = rows.filter(n => {
      if (!old.includes(n)) return true;
      if (n.idempotencyKey) retired[sha256Hex(n.idempotencyKey)] = n.noteId;
      return false;
    });
    const data = { ...store, schemaVersion: 1, updatedAt: new Date().toISOString(), notes: next, retired };
    if (!replaceInbox(inboxPath, data)) return false;
    store = data;
    notes = next;
    pendingSave = false;
    return true;
  }

  function prior(draft) {
    const key = draft.idempotencyKey;
    if (!key) return;
    // Previous builds shortened long keys. An ambiguous prefix is not a new request.
    const legacy = key.length > 120 ? key.slice(0, 119) + "…" : "";
    const expired = store.retired?.[sha256Hex(key)] || (legacy && store.retired?.[sha256Hex(legacy)]);
    if (expired) return { ...fail(409, "expired_receipt", "原便笺已签收并移出近期列表，未重发。"), existingNoteId: expired };
    const matches = notes.filter(n => n.idempotencyKey === key || (legacy && n.idempotencyKey === legacy));
    if (!matches.length) return;
    const n = matches[0];
    if (matches.length !== 1 || n.idempotencyKey !== key || fingerprint(n) !== fingerprint(draft))
      return { ...fail(409, "idempotency_key_conflict", "编号与原交接记录不一致，请核对原件，未重发。"),
        conflict: true, idempotent: false, idempotencyKey: key, existingNoteId: n.noteId };
    if (pendingSave) save(notes);
    return { ...receipt(n, true), ...(pendingSave && { liveReceiptPersisted: false, warning: saveWarning }) };
  }
  async function sendHandoff(body = {}) {
    if (!store) return storageError();
    const raw = clean(body.targetWorkspaceDir || body.workspaceDir);
    const message = clean(body.message) || clean(body.summary);
    if (!raw || !normWs(raw)) return fail(400, "missing_workspace", "请提供有效的目标项目目录。");
    if (!message) return fail(400, "missing_message", "请提供需要转达的交接内容。");
    if (message.length > MAX_FULL_MESSAGE_CHARS) return fail(413, "message_too_large", "交接正文超过十万字，未投递。");
    const fields = ["fromHost", "actor", "fromSessionId", "targetHostId", "targetSessionId", "targetRole",
      "artifactVersion", "title", "idempotencyKey", "requestId"];
    if (fields.some(k => body[k] != null && (typeof body[k] !== "string" || body[k].includes("\0"))) ||
        (body.idempotencyKey && body.requestId && clean(body.idempotencyKey) !== clean(body.requestId)) ||
        (body.tryLiveWake != null && typeof body.tryLiveWake !== "boolean"))
      return fail(400, "invalid_handoff", "请核对发件方、目标、原编号与直投选项。");
    if (body.attachments != null && (!Array.isArray(body.attachments) || body.attachments.length > 12 ||
        body.attachments.some(a => !clean(a) || a.includes("\0"))))
      return fail(400, "invalid_attachments", "请提供最多 12 份有效的参考资料路径，未投递。");

    const fromHost = clean(body.fromHost || body.actor) || "agent";
    const title = clean(body.title) || "来自 " + fromHost + " 的交接便笺";
    const attachments = (body.attachments || []).map(clean);
    const draft = { targetWorkspaceDir: resolve(raw), fromHost, title, message, messageSha256: sha256Hex(message),
      ...(attachments.length && { attachments }) };
    for (const k of ["targetSessionId", "targetHostId", "targetRole", "artifactVersion", "fromSessionId"])
      if (clean(body[k])) draft[k] = clean(body[k]);
    // Retain the v1 dedupe key so an old note can be found after an upgrade.
    const key = clean(body.idempotencyKey || body.requestId);
    if ((body.idempotencyKey || body.requestId) && !key) return fail(400, "invalid_key", "原请求号不能为空白。");
    if (key) draft.idempotencyKey = key;
    else if (body.dedupe === true) draft.idempotencyKey = sha256Hex([normWs(raw), draft.targetSessionId || "",
      draft.targetRole || "", draft.artifactVersion || "", draft.messageSha256].join("|")).slice(0, 16);

    // Replays remain readable even if the workspace is now offline. A resolver
    // can yield, so recheck the key immediately before the synchronous commit.
    const previous = prior(draft);
    if (previous) return previous;
    if (resolveWorkspace) {
      const ws = await resolveWorkspace({ workspaceDir: raw });
      if (ws?.ok === false) return fail(ws.status || 400, ws.reason || "invalid_workspace", ws.error || "目标工作区无效");
      if (ws?.workspaceDir) draft.targetWorkspaceDir = ws.workspaceDir;
      const concurrent = prior(draft);
      if (concurrent) return concurrent;
    }
    const { targetWorkspaceDir, fromSessionId } = draft;
    const targetProject = basename(targetWorkspaceDir) || targetWorkspaceDir;
    const noteId = "H-" + randomUUID();
    const createdAt = new Date().toISOString();
    const copyableSummary = ["【交接便笺 · " + title + "】",
      "发件方：" + fromHost + (fromSessionId ? " (" + fromSessionId + ")" : "") + " → 目标项目：" + targetProject,
      message, ...(attachments.length ? ["参考资料（只读）：" + attachments.join(" ; ")] : [])].join("\n");
    const attempt = tryLiveDeliver && body.tryLiveWake !== false && body.queueOnly !== true && body.wake !== "queue";
    const note = { ...draft, noteId, targetProject, messageLength: message.length, contentVersion: 1,
      intentFingerprint: fingerprint(draft), copyableSummary, deliveryStatus: "queued_in_inbox",
      liveDeliveryState: attempt ? "unknown" : "not_requested",
      liveDeliveryReason: attempt ? unknown : "本次只留便笺，未直投。",
      touchedTargetFiles: false, createdAt, readAt: null, ackedAt: null, ackedBy: null, ackedSessionId: null, ackReply: null };
    if (!save([...notes, note])) return storageError();

    if (attempt) {
      active.add(noteId);
      let result;
      try { result = outcome(note, await tryLiveDeliver(structuredClone(note))); }
      catch (err) { result = { liveDeliveryState: "unknown", liveDeliveryReason: clean(err?.message) || unknown }; }
      active.delete(noteId);
      // A read or signature may have arrived during the host call. Only update
      // the transport evidence and never regress either recipient state.
      Object.assign(note, result);
      if (result.liveDeliveryState === "delivered" && note.deliveryStatus === "queued_in_inbox")
        note.deliveryStatus = "delivered_live";
      if (!save(notes)) pendingSave = true;
    }
    if (!disposed && !note.ackedAt) notify(note.liveDeliveryState === "delivered" ? "handoff.delivered" : "handoff.queued",
      { noteId, title, fromHost, targetWorkspaceDir, targetProject, deliveryStatus: note.deliveryStatus, at: createdAt });
    return { ...receipt(note), ...(pendingSave && { liveReceiptPersisted: false, warning: saveWarning }) };
  }

  // Sender lookup has no delivery side effects and never opens the recipient's inbox.
  function handoffStatus(query) {
    if (!store) return storageError();
    const host=clean(query.fromHost), sender=clean(query.fromSessionId);
    const id=clean(query.noteId), key=clean(query.idempotencyKey);
    if (!host || !sender || !(id || key))
      return fail(400,"sender_required","请在原发件会话提供 noteId 或 idempotencyKey，仅读回执。");
    const hits=notes.filter(n=>n.fromHost===host && n.fromSessionId===sender &&
      (!id || n.noteId===id) && (!key || n.idempotencyKey===key) &&
      (!query.workspaceDir || normWs(query.workspaceDir)===normWs(n.targetWorkspaceDir)));
    if (hits.length!==1)
      return fail(404,"note_not_found","未匹配本会话发出的便笺，请核对原编号和目标项目。未再次投递。");
    const n=hits[0];
    const result={ok:true,noteId:n.noteId,deliveryStatus:n.deliveryStatus,
      opened:!!n.readAt,acknowledged:!!n.ackedAt,
      ...(pendingSave ? {liveReceiptPersisted:false,warning:saveWarning} : {})};
    for(const k of ["idempotencyKey","createdAt","readAt","ackedAt","ackedBy","ackedSessionId",
      "ackReply","liveDeliveryId","liveDeliveryState","liveDeliveryReason"]) if(n[k]) result[k]=n[k];
    return result;
  }

  function listInbox(query = {}) {
    if (!store) return { ...storageError(), notes: [] };
    const wsNorm = normWs(query.workspaceDir), sid = clean(query.sessionId), host = clean(query.hostId);
    const includeAcked = [true, "true", "1"].includes(query.includeAcked);
    // Legacy lists and workspace summaries are previews, even with markRead=true.
    const markRead = (wsNorm || sid) && clean(query.noteId) && [true, "true", "1"].includes(query.markRead);
    const matched = notes.filter(n => (!wsNorm || normWs(n.targetWorkspaceDir) === wsNorm) &&
      (!host || !n.targetHostId || n.targetHostId === host) &&
      (wsNorm || !sid || n.targetSessionId === sid) &&
      (!n.targetSessionId || n.targetSessionId === sid) && (includeAcked || n.deliveryStatus !== "acked") &&
      (!query.noteId || n.noteId === query.noteId));
    if (markRead && matched.length === 1) {
      const note = matched[0];
      if (note.targetHostId && host !== note.targetHostId)
        return { ...fail(409, "recipient_mismatch", "请从原收件宿主打开这份便笺。"), notes: [] };
      if (!note.readAt && ["queued_in_inbox", "delivered_live"].includes(note.deliveryStatus)) {
        const before = note.deliveryStatus;
        note.readAt = new Date().toISOString();
        note.deliveryStatus = "read";
        if (!save(notes)) {
          note.readAt = null;
          note.deliveryStatus = before;
          return { ...storageError(), notes: [] };
        }
      }
    }
    matched.sort((a, b) => String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    return { ok: true, count: matched.length, unreadCount: matched.filter(n => !n.readAt && !n.ackedAt).length,
      unackedCount: matched.filter(n => n.deliveryStatus !== "acked").length, notes: structuredClone(matched),
      ...(pendingSave && { liveReceiptPersisted: false, warning: saveWarning }) };
  }

  function ackHandoff(body = {}) {
    if (!store) return storageError();
    const noteId = clean(body.noteId || body.id);
    if (!noteId) return fail(400, "missing_note_id", "请提供需要签收的 noteId。");
    const target = notes.find(n => n.noteId === noteId);
    if (!target) return fail(404, "note_not_found", "未找到交接便笺，请核对原编号。");
    const hosts = [body.actor, body.ackedBy, body.hostId].map(clean).filter(Boolean);
    if ((body.workspaceDir && normWs(body.workspaceDir) !== normWs(target.targetWorkspaceDir)) ||
        (target.targetHostId && (!hosts.length || hosts.some(host => host !== target.targetHostId))) ||
        (target.targetSessionId && clean(body.sessionId) !== target.targetSessionId))
      return fail(409, "recipient_mismatch", "请在原收件宿主和指定会话内签收便笺，并核对项目目录。");
    if (target.deliveryStatus === "acked") return { ...receipt(target, true), alreadyAcked: true };
    const reply = clean(body.reply || body.note);
    if (reply.length > MAX_FULL_MESSAGE_CHARS) return fail(413, "reply_too_large", "签收回复超过十万字，未签收。");
    const nowIso = new Date().toISOString(), before = { ...target };
    Object.assign(target, { deliveryStatus: "acked", readAt: target.readAt || nowIso, ackedAt: nowIso,
      ackedBy: hosts[0] || "recipient", ackedSessionId: clean(body.sessionId) || null,
      ackReply: reply || null });
    if (!save(notes)) {
      for (const key of Object.keys(target)) if (!Object.hasOwn(before, key)) delete target[key];
      Object.assign(target, before);
      return storageError();
    }
    notify("handoff.acked", { noteId, targetWorkspaceDir: target.targetWorkspaceDir, ackedBy: target.ackedBy, at: nowIso });
    return receipt(target);
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact",
    path,
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) {
        res.setHeader?.("allow", method);
        sendJson(res, 405, { ok: false, error: `仅支持 ${method}` });
        return;
      }
      await fn(req, res);
    },
  });

  const disposers = [
    reg("/api/exoskeleton/bus/handoff", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      const r = await sendHandoff(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/bus/handoff/status", "GET", (req,res)=>{
      const q=new URL(req.url||"/","http://127.0.0.1").searchParams;
      if (Array.from(q.keys()).some(k=>q.getAll(k).length>1))
        return sendJson(res,400,fail(400,"invalid_query","每项回执条件只能指定一次。"));
      const r=handoffStatus(Object.fromEntries(q));
      sendJson(res,r.ok?200:r.status,r);
    }),
    reg("/api/exoskeleton/bus/inbox", "GET", (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const r = listInbox({
        workspaceDir: sp.get("workspaceDir") || "",
        noteId: sp.get("noteId") || "",
        hostId: sp.get("hostId") || "",
        sessionId: sp.get("sessionId") || "",
        includeAcked: sp.get("includeAcked") || "",
        markRead: sp.get("markRead") || "false",
      });
      if (r.ok && sp.get("noteId") && r.count !== 1) {
        const error = r.count ? fail(409, "note_mismatch", "该编号对应多份便笺，请核对原收件项目和会话。")
          : fail(404, "note_not_found", "未匹配到这份便笺，请核对原编号、项目目录、收件宿主和会话。已签收的便笺请加 includeAcked=true 回读。");
        return sendJson(res, error.status, { ...error, count: 0, notes: [] });
      }
      sendJson(res, r.ok ? 200 : r.status, { ...r, notes: r.notes.map((note) => {
        const images = listedImages(note, exoHome);
        return images.length ? { ...note, images } : note;
      }) });
    }),
    reg("/api/exoskeleton/bus/handoff/image", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch { sendJson(res, 400, { ok: false, error: "图片请求格式有误" }); return; }
      const image = readHandoffImage(notes, exoHome, body);
      res.setHeader?.("cache-control", "no-store");
      sendJson(res, image.ok ? 200 : image.status, image);
    }),
    reg("/api/exoskeleton/bus/handoff/ack", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) { sendJson(res, 400, { ok: false, error: err.message }); return; }
      const r = ackHandoff(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
  ];

  return {
    sendHandoff,
    handoffStatus,
    listInbox,
    ackHandoff,
    getUnreadForWorkspace: (workspaceDir, sessionId = "") =>
      listInbox({ workspaceDir, sessionId, includeAcked: false, markRead: false }).notes,
    dispose() { disposed = true; while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
