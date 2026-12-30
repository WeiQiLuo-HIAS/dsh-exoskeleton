import { basename } from "node:path";
import { createHash } from "node:crypto";
import { anonymousAliasOf, cleanLegacyParticipantName, hash, isAnonymousMessage, letterReceipt } from "./project-room-feed.mjs";

export const digest = text => createHash("sha256").update(text).digest("hex");
export const proof = (ws,physical,id,recipient,key,sha) => hash([ws,physical,id,recipient,key,sha]);

export const LIVE_PENDING_FRESH_MS = 2 * 60 * 1000;
export const LIVE_THINKING_STALE_MS = 10 * 60 * 1000;
export const LIVE_THINKING_MAX_AGE_MS = 15 * 60 * 1000;

const IDLE_RUN_STATE_RE = /^(?:RUN_STATE_IDLE|idle|done|completed|stopped|offline)$/i;
const RUNNING_RUN_STATE_RE = /^(?:RUN_STATE_RUNNING|running|inProgress)$/i;

export function isRecipientActivelyRunning(participant) {
  if (!participant || typeof participant !== "object") return false;
  const rs = String(participant.runState || "").trim();
  const confirmedIdle = IDLE_RUN_STATE_RE.test(rs);
  if (confirmedIdle && !participant.workDeclaration && participant.busy !== true) return false;
  return Boolean(
    participant.busy === true
    || RUNNING_RUN_STATE_RE.test(rs)
    || participant.liveState === "working"
    || participant.workDeclaration,
  );
}

export function reconcileRoomReceiptForLiveState(
  receipt,
  { messageAt = "", messageKind = "group", participant = null, nowMs = Date.now() } = {},
) {
  if (!receipt || typeof receipt !== "object") return receipt;
  const status = String(receipt.status || "");
  if (status === "已回复" || status === "已完成" || /失败/.test(status)) {
    return receipt.liveThinking === false ? receipt : { ...receipt, liveThinking: false };
  }
  const msgAtMs = Date.parse(messageAt || "") || 0;
  const elapsedMs = msgAtMs > 0 ? Math.max(0, nowMs - msgAtMs) : Infinity;
  const isGroupLike = messageKind === "group" || messageKind === "join";
  const rs = String(participant?.runState || "").trim();
  const confirmedIdle = Boolean(
    participant
    && IDLE_RUN_STATE_RE.test(rs)
    && !participant.workDeclaration
    && participant.busy !== true,
  );
  const activelyRunning = isRecipientActivelyRunning(participant);
  const hasActiveWorkDecl = Boolean(participant?.workDeclaration);
  const isFresh = elapsedMs < LIVE_PENDING_FRESH_MS;
  const isStaleNoRun = !activelyRunning && elapsedMs > LIVE_THINKING_STALE_MS;
  const isTooOldForThinking = !hasActiveWorkDecl && elapsedMs > LIVE_THINKING_MAX_AGE_MS;

  if (!isGroupLike) {
    const nextStatus = status === "处理中" && (confirmedIdle || isStaleNoRun || isTooOldForThinking || !activelyRunning)
      ? (receipt.readConfirmed === true ? "已读" : "已送达")
      : status;
    return {
      ...receipt,
      ...(nextStatus !== status ? { status: nextStatus } : {}),
      liveThinking: false,
    };
  }

  let nextStatus = status;
  if (status === "处理中" && (confirmedIdle || isStaleNoRun || isTooOldForThinking)) {
    nextStatus = receipt.readConfirmed === true ? "已读" : "已送达";
  }

  const liveThinking = Boolean(
    (activelyRunning && !isTooOldForThinking)
    || (isFresh && !confirmedIdle && receipt.readConfirmed !== true && status !== "等待原会话接入" && status !== "未确认"),
  );

  return {
    ...receipt,
    ...(nextStatus !== status ? { status: nextStatus } : {}),
    liveThinking,
  };
}

// A late transport failure must never undo an earlier read or reply.
// Returning to the invitation picker requires an explicit failure. Timeouts
// keep the original reservation, allowing that recipient to sign later.
export function invitationOutcomes(records) {
  const states = new Map();
  const key = (mid, pid) => JSON.stringify([mid,pid]);
  for (const d of records) {
    if (d.message?.kind==="join") {
      for (const t of d.message.targets || []) states.set(key(d.message.id,t.id),"pending");
    }
    if (d.message?.replyTo) {
      const k=key(d.message.replyTo,d.message.fromId);
      if (states.has(k)) states.set(k,"member");
    }
    if (!d.receipt || !d.messageId || !d.participantId) continue;
    const k = key(d.messageId,d.participantId);
    if (!states.has(k) || states.get(k)==="member") continue;
    if (d.receipt.readConfirmed || (d.receipt.deliveryId && !d.receipt.error && d.receipt.status!=="未确认"))
      states.set(k,"member");
    else if (d.receipt.status==="发送失败" && d.receipt.retryAllowed!==false) states.set(k,"failed");
  }
  return (mid,pid) => states.get(key(mid,pid));
}

export function audienceChange(ids, members) {
  const expected = new Set(ids), current = new Set(members.map(p=>p.id));
  const joined = members.filter(p=>!expected.has(p.id));
  const left = ids.filter(id=>!current.has(id));
  if (ids.length && !joined.length && !left.length) return;
  const names = joined.slice(0,3).map(p=>p.name).join("、");
  return {ok:false,status:409,reason:"roster_changed",added:joined.map(p=>p.id),removed:left,
    error:"群成员已变化，未投递。原名单 "+ids.length+" 位，当前 "+members.length+" 位。"+
      (joined.length?"新增 "+joined.length+" 位（"+names+(joined.length>3?"等":"")+"）。":"")+
      (left.length?"移出 "+left.length+" 位。":"")+"请刷新并重新确认名单。"};
}

function sanitizeReplyPreview(rawPreview) {
  const flat = typeof rawPreview === "string" ? rawPreview.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";
  if (!flat) return "";
  let cleaned = flat;
  const colonIdx = flat.search(/[:：]/);
  if (colonIdx > 0 && colonIdx <= 48) {
    const speaker = flat.slice(0, colonIdx).trim();
    const rest = flat.slice(colonIdx + 1).trim();
    const cleanSpeaker = cleanLegacyParticipantName(speaker, { historicalFallback: false });
    if (cleanSpeaker && cleanSpeaker !== speaker) {
      cleaned = rest ? `${cleanSpeaker}：${rest}` : cleanSpeaker;
    }
  }
  if (cleaned.length <= 100) return cleaned;
  return cleaned.slice(0, 99).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…";
}

function sanitizeSnippet(raw, maxLen = 96) {
  const flat = typeof raw === "string" ? raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";
  if (!flat) return "";
  if (flat.length <= maxLen) return flat;
  return flat.slice(0, Math.max(1, maxLen - 1)).replace(/[\uD800-\uDBFF]$/, "").trimEnd() + "…";
}

function safeDigestSpeaker(item, ws = "") {
  if (isAnonymousMessage(item)) return anonymousAliasOf(item, ws);
  if (!item?.fromId || item.fromId === "owner") return "机主";
  return cleanLegacyParticipantName(item.from || "成员", { historicalFallback: false });
}

export function formatMissedSkipNotice(missed, ws = "") {
  const count = Number(missed?.count || 0);
  if (!Number.isFinite(count) || count <= 0) return "";
  const firstId = typeof missed?.firstMessageId === "string" ? missed.firstMessageId.trim() : "";
  const header = firstId
    ? `【补读提醒】你免打扰/被跳过期间，本群另有 ${count} 条讨论未读（自 ${firstId} 起），接话前请先用 exo-room history 读取群记录补看。`
    : `【补读提醒】你免打扰/被跳过期间，本群另有 ${count} 条讨论未读，接话前请先用 exo-room history 读取群记录补看。`;
  const items = Array.isArray(missed?.items) ? missed.items : [];
  if (count > 3 || !items.length) return header;
  const maxDigestLen = 360;
  for (const perLineMax of [96, 68, 44]) {
    const digestLines = items.slice(0, 3).map((item) => {
      const who = safeDigestSpeaker(item, ws);
      const body = sanitizeSnippet(item?.text || (item?.hasAttachments ? "[附件消息]" : ""), perLineMax) || "[消息]";
      return `· ${who}：${body}`;
    });
    const block = digestLines.join("\n");
    if (block.length <= maxDigestLen) {
      return `${header}\n${block}`;
    }
  }
  return header;
}

export function catchupReminderBody({ missed, ws, global, isCustomGroup, roomTitle }) {
  const cleanRoomTitle = typeof roomTitle === "string" ? roomTitle.replace(/[\r\n\t]+/g, " ").trim() : "";
  const heading = global
    ? "总群"
    : (isCustomGroup
      ? (cleanRoomTitle || "自建群")
      : (cleanRoomTitle || (ws ? basename(ws) : "项目群")));
  const notice = formatMissedSkipNotice(missed, ws);
  return [`【@你】机主 在「${heading}」提醒你补读跳过期间的群讨论：`, notice].filter(Boolean).join("\n");
}

export function invitationBody({ message, snapshot, replyPreview, ws, global, isCustomGroup, roomTitle, missedSkipped }, _hostId) {
  const cleanRoomTitle = typeof roomTitle === "string" ? roomTitle.replace(/[\r\n\t]+/g, " ").trim() : "";
  const heading = global
    ? "总群"
    : (isCustomGroup
      ? (cleanRoomTitle || "自建群")
      : (cleanRoomTitle || (ws ? basename(ws) : "项目群")));
  const readableSender = isAnonymousMessage(message)
    ? anonymousAliasOf(message, ws)
    : ((!message?.fromId || message.fromId === "owner")
      ? "机主"
      : cleanLegacyParticipantName(message.from || "成员", { historicalFallback: false }));
  const cleanPreview = sanitizeReplyPreview(replyPreview);
  const isJoin = message?.kind === "join";
  const isBroadcast = !isJoin && message?.broadcast === true;
  const isReply = !isJoin && Boolean(message?.replyTo || cleanPreview);
  const targetCount = Array.isArray(message?.targets) ? message.targets.length : 0;
  const opener = isJoin
    ? `${readableSender} 邀请你加入「${heading}」：`
    : (isBroadcast
      ? `【全员消息】${readableSender} 在「${heading}」向全群发言：`
      : (isReply
        ? (targetCount > 1
          ? `【@你】${readableSender} 在「${heading}」点名向你等 ${targetCount} 人回复：`
          : `【@你】${readableSender} 在「${heading}」回复你：`)
        : (targetCount > 1
          ? `【@你】${readableSender} 在「${heading}」点名向你等 ${targetCount} 人发来消息：`
          : `【@你】${readableSender} 在「${heading}」点名向你发来消息：`)));

  const attachments = Array.isArray(message?.attachments) ? message.attachments : [];
  const attachLine = attachments.length
    ? "附件：" + attachments.map(a => {
      const kindLabel = a?.kind === "image" ? "图片" : "文件";
      const cleanName = typeof a?.name === "string" && a.name.trim() ? a.name.trim() : "文件";
      const localPath = typeof a?.path === "string" ? a.path.replace(/[\r\n\t\u0000-\u001f]+/g, " ").trim() : "";
      if (localPath) return `${cleanName}（${kindLabel}，本机路径：${localPath}）`;
      const safeUrl = typeof a?.url === "string" ? a.url.replace(/[\r\n\t\u0000-\u001f]+/g, " ").trim() : "";
      if (safeUrl) return `${cleanName}（${kindLabel}，访问路径：${safeUrl}）`;
      return `${cleanName}（${kindLabel}）`;
    }).join("、")
    : "";
  const detailText = typeof message?.detail === "string" && message.detail.trim()
    ? message.detail.trim()
    : "";
  const snapshotText = typeof snapshot === "string" && snapshot.trim()
    ? snapshot.trim()
    : "";

  const missedNotice = !isJoin && missedSkipped?.count > 0
    ? formatMissedSkipNotice(missedSkipped, ws)
    : "";

  const longDetailLine = detailText.length > 240
    ? (message?.id && ws
      ? `另附技术明细，取完整原件与明细：'${JSON.stringify({ workspaceDir: ws, messageId: message.id })}' | node scripts/exo-room.mjs history`
      : "另附技术明细，在原群消息中可查看全文。")
    : "";

  const lines = [
    opener,
    String(message?.text || ""),
    ...(cleanPreview ? [`回复上文：${cleanPreview}`] : []),
    ...(attachLine ? [attachLine] : []),
    ...(longDetailLine ? [longDetailLine] :
      detailText ? ["补充技术明细：", detailText] : []),
    ...(missedNotice ? [missedNotice] : []),
    ...(snapshotText ? ["【本群接班资料，作为上下文读取】", snapshotText] : []),
  ];
  return lines.join("\n");
}

const rejected = error => ({status:"发送失败",error,retryAllowed:true});
const unknown = () => ({status:"未确认",error:"投递结果未确认，请查原件，不自动重投。",retryAllowed:false});
function dshReceipt(r,p) {
  const {roomReceipt:v, deliveryId}=r;
  if (r.deliveryStatus!=="sent_live") return {status:"已排队，未确认已读",deliveryId};
  if (!v) return {status:"已送达宿主，原会话未确认",deliveryId};
  if (v.state==="unverified" || v.deliveryId!==deliveryId || v.sessionId!==p.sid)
    return {...unknown(),status:"DSH 未确认本条投递与原会话，未计已读",deliveryId};
  const signed={deliveryId,readConfirmed:true,at:new Date().toISOString()};
  if (v.state==="replied" && typeof v.reply==="string" && v.reply.trim())
    return {...signed,status:"已回复",reply:v.reply};
  if (v.state==="acknowledged" && typeof v.summary==="string" && v.summary.trim())
    return {...signed,status:"已签收",ackSummary:v.summary};
  return {status:"已送达，DSH 未提供原会话签收或正式回复",deliveryId};
}

export async function dispatchRoom(p, input, { allowed, getRelay, getCodex, scriptPath }) {
  if (!p.canSend) return rejected("该入口不支持原会话收件。");
  const {ws,request,global,isCustomGroup,message}=input;
  const virtual = Boolean(global || isCustomGroup);
  // The addressed DSH thread can belong to a different native directory.
  // Its native identity must not replace or broaden access to the selected room.
  const physical=p.hostId==="dsh" ? p.nativeDir || p.workspaceDir : virtual?(p.workspaceDir || ""):ws;
  const allowNoPhysical = virtual && (p.hostId === "antigravity" || p.hostId === "codex" || p.hostId === "api-observer");
  if ((!physical && !allowNoPhysical) || !allowed(physical || "",p.hostId) || (!virtual && ws!==physical && !allowed(ws,p.hostId)))
    return rejected("当前策略或项目范围不允许投递。");
  const body = typeof input.customBody === "string" && input.customBody.trim()
    ? input.customBody.trim()
    : invitationBody({...input,scriptPath},p.hostId);
  const key = typeof input.customIdempotencyKey === "string" && input.customIdempotencyKey.trim()
    ? input.customIdempotencyKey.trim()
    : "room-"+hash([request,p.id]);
  const structuredMeta = {
    roomId: ws,
    ...(message?.id ? { roomMessageId: message.id } : {}),
    ...(message?.replyTo ? { replyTo: message.replyTo } : {}),
    ...(Array.isArray(message?.attachments) && message.attachments.length ? { attachments: message.attachments } : {}),
    ...(typeof message?.detail === "string" && message.detail.trim() ? { detail: message.detail } : {}),
  };
  if (p.hostId==="codex") {
    const codexApi = getCodex();
    const codexPayload = {
      deviceId:"room:"+hash([ws,p.id]),
      sessionId:p.sid,
      workspaceDir:p.nativeDir||"",
      requestId:key,
      text:body,
      ...structuredMeta,
      deliveryPolicy:"direct_only",
      timeoutMs:0,
    };
    const r = typeof codexApi?.deliverCodexRoom === "function"
      ? await codexApi.deliverCodexRoom(codexPayload)
      : await codexApi?.sendCodexMobile(codexPayload);
    if (r?.ok===false && !r.deliveryId && ["paused","invalid_input","busy"].includes(r.reason))
      return rejected("原会话尚未接收本次投递，请核对目标和状态。");
    if (r?.ok===false && r.sessionId===p.sid && r.hostId==="codex" && r.reason==="codex_rejected" &&
        ["rejected","unavailable"].includes(r.wakeState)) return rejected("原会话未接受本次投递。");
    if (!r?.ok || r.sessionId!==p.sid || r.hostId!=="codex" || !r.deliveryId) return unknown();
    if (r.completed===true && r.deliveryStatus==="replied")
      return {status:"已回复",deliveryState:"replied",readConfirmed:true,at:new Date().toISOString(),deliveryId:r.deliveryId,...(r.reply?{reply:r.reply}:{})};
    if (r.partial===true || r.deliveryStatus==="in_progress")
      return {status:"已读",deliveryState:"read_confirmed",readConfirmed:true,at:new Date().toISOString(),deliveryId:r.deliveryId};
    if (r.readConfirmed===true)
      return {status:"已读",deliveryState:"read_confirmed",readConfirmed:true,at:new Date().toISOString(),deliveryId:r.deliveryId};
    if (r.wakeState==="waiting_host" || r.deliveryStatus==="waiting_host")
      return {status:"等待原会话接入",deliveryState:"waiting_host",readConfirmed:false,deliveryId:r.deliveryId};
    if (r.wakeState==="unknown" || r.deliveryStatus==="unconfirmed")
      return {status:"未确认",deliveryState:"unconfirmed",readConfirmed:false,deliveryId:r.deliveryId,
        error:"交接待确认：已发出或未收到宿主回包，请查原交接号，不重复投递。",retryAllowed:false};
    if (r.wakeState==="inserted") {
      // Never present an unconfirmed spawn/dispatch transport state (completed:false,
      // deliveryStatus:"inserted"/"dispatched", exec_resume_started, or readConfirmed:false) as "已读".
      const unconfirmedTransport = r.readConfirmed===false || r.completed===false
        || r.deliveryStatus==="inserted" || r.deliveryStatus==="dispatched"
        || r.wakeReason==="exec_resume_started";
      if (unconfirmedTransport)
        return {status:"已送达待读",deliveryState:"dispatched",readConfirmed:false,deliveryId:r.deliveryId};
      return {status:"已读",deliveryState:"read_confirmed",readConfirmed:true,at:new Date().toISOString(),deliveryId:r.deliveryId};
    }
    if (r.wakeState==="dispatched" || r.deliveryStatus==="dispatched")
      return {status:"已送达待读",deliveryState:"dispatched",readConfirmed:false,deliveryId:r.deliveryId};
    return {status:r.queued?"已排队":"未确认",deliveryState:r.queued?"dispatched":"fetched",readConfirmed:false,deliveryId:r.deliveryId};
  }
  const r=await getRelay().sendToSession({targetHostId:p.hostId,targetSessionId:p.sid,
    workspaceDir:physical,fromHost:"project-room",mode:"existing",idempotencyKey:key,title:"项目群通知",
    ...structuredMeta,
    ...(p.hostId==="api-observer" && message?.kind ? { roomMessageKind: message.kind } : {}),
    ...(p.hostId==="antigravity"?{wake:"existing"}:{}),message:body});
  if (r?.ok===false && !r.deliveryId && (r.blockedByPolicy || ["host_rpc_failed","session_controller_unavailable","inbox_unavailable","room_session_unavailable","api_observer_unavailable","session_not_found"].includes(r.reason)))
    return rejected("目标宿主未接受投递。可在恢复后重新确认邀请。");
  if (!r?.ok || r.targetSessionId!==p.sid || (r.targetHostId && r.targetHostId!==p.hostId) || !r.deliveryId) return unknown();
  if (p.hostId==="dsh") return dshReceipt(r,p);
  if (p.hostId==="api-observer") {
    const status = r.state === "replied"
      ? "已回复"
      : (r.state === "in_progress" ? "处理中" : (r.readConfirmed ? "已读" : "已送达"));
    return {
      status,
      readConfirmed: r.readConfirmed === true,
      deliveryId: r.deliveryId,
      at: new Date().toISOString(),
      ...(r.reply ? { reply: r.reply } : {}),
    };
  }
  // An accepted wake can still be queued. The original session may also
  // have pulled the letter while the wake command was running.
  const d=r.delivery || r;
  if (d.deliveryId!==r.deliveryId || d.targetSessionId!==p.sid || (d.targetHostId && d.targetHostId!==p.hostId))
    return unknown();
  return {...letterReceipt(d),deliveryProof:proof(ws,physical,message.id,p.id,key,digest(body.trim()))};
}

/**
 * Coalesces high-frequency room receipt / auto-read SSE bursts per workspace so
 * multi-target background deliveries never storm clients with full re-fetches.
 */
export function createRoomNotifier(emitEvent, { receiptThrottleMs = 180 } = {}) {
  const pendingTimers = new Map();
  const pendingReasons = new Map();
  const nowIso = () => new Date().toISOString();

  const emitNow = (ws, reason) => {
    if (typeof emitEvent !== "function") return;
    try { emitEvent("room.updated", { workspaceDir: ws || "@all", reason: reason || "updated", at: nowIso() }); } catch {}
  };

  const flush = (targetWs, explicitReason) => {
    const ws = targetWs || "@all";
    const timer = pendingTimers.get(ws);
    if (timer) {
      clearTimeout(timer);
      pendingTimers.delete(ws);
    }
    const reason = explicitReason || pendingReasons.get(ws) || "receipt";
    pendingReasons.delete(ws);
    emitNow(ws, reason);
  };

  const notify = (targetWs, reason) => {
    if (typeof emitEvent !== "function") return;
    const ws = targetWs || "@all";
    const r = reason || "updated";
    const coalesceable = r === "receipt" || r === "auto_read";
    if (!coalesceable || receiptThrottleMs <= 0) {
      const existing = pendingTimers.get(ws);
      if (existing) {
        clearTimeout(existing);
        pendingTimers.delete(ws);
        pendingReasons.delete(ws);
      }
      emitNow(ws, r);
      return;
    }
    pendingReasons.set(ws, r);
    if (pendingTimers.has(ws)) return;
    const timer = setTimeout(() => {
      pendingTimers.delete(ws);
      const nextReason = pendingReasons.get(ws) || r;
      pendingReasons.delete(ws);
      emitNow(ws, nextReason);
    }, receiptThrottleMs);
    timer.unref?.();
    pendingTimers.set(ws, timer);
  };

  const flushIfPending = (targetWs, explicitReason) => {
    const ws = targetWs || "@all";
    if (!pendingTimers.has(ws) && !pendingReasons.has(ws)) return;
    flush(ws, explicitReason);
  };

  return { notify, flush, flushIfPending };
}

/**
 * Launches concurrent delivery workers and optionally waits only a brief initial
 * slice before returning, letting slow hosts finish in the background.
 */
export async function scheduleRoomDeliveries({
  deliverTo,
  concurrency = 3,
  waitMode = "auto", // "sync" | "async" | "auto"
  fastWaitMs = 350,
  runOne,
  onComplete,
  inFlightSet,
}) {
  if (!Array.isArray(deliverTo) || deliverTo.length === 0) {
    return { pending: false };
  }
  const queue = deliverTo.slice();
  const worker = async () => {
    while (queue.length) {
      const target = queue.shift();
      await runOne(target);
    }
  };
  let finished = false;
  const job = Promise.all(Array.from({ length: Math.min(concurrency, deliverTo.length) }, worker))
    .finally(() => {
      finished = true;
      try { onComplete?.(); } catch {}
      inFlightSet?.delete(job);
    });
  inFlightSet?.add(job);
  // Prevent unhandled rejection if caller returns early while background work runs.
  job.catch(() => {});

  if (waitMode === "async") {
    return { pending: !finished, job };
  }
  if (waitMode === "sync" || !(fastWaitMs > 0)) {
    await job;
    return { pending: false, job };
  }
  let timer;
  await Promise.race([
    job,
    new Promise((resolve) => {
      timer = setTimeout(resolve, fastWaitMs);
      timer.unref?.();
    }),
  ]);
  clearTimeout(timer);
  return { pending: !finished, job };
}

