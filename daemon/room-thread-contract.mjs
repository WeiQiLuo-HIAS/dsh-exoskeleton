// One ordered room record drives both the timeline and the detail view.
import {
  DELIVERY_CHANNELS,
  HARNESS_V2_PROTOCOL,
  LIVE_STATES,
  MESSAGE_VISIBILITY,
  normalizeCatchupBrief,
  normalizeDualSpeedMessage,
} from "../core/harness-v2-contracts.mjs";

export {
  DELIVERY_CHANNELS,
  HARNESS_V2_PROTOCOL,
  LIVE_STATES,
  MESSAGE_VISIBILITY,
  normalizeCatchupBrief,
  normalizeDualSpeedMessage,
};

export const VERSION_LOCKED_ACTIONS = Object.freeze({
  CITE: "cite",
  USE_THIS: "use_this",
  APPROVE: "approve",
  COMPARE: "compare",
});

export const DEFAULT_ACTIVE_WINDOW_MS = 5 * 60 * 1000;

function cleanStr(value, maxLen = 512) {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return trimmed.length > maxLen ? trimmed.slice(0, maxLen) : trimmed;
}


const validId = x => typeof x === "string" && x.trim().length <= 128 ? x.trim() : "";
const time = x => typeof x === "number" ? x : Date.parse(x || "") || 0;
const mainKinds = new Set(["decision", "reversal", "blocker", "disagreement", "deliverable", "approval", "correction", "failure"]);

// Only the addressed recipients of this message count. Membership, a transport receipt,
// a status label and a summary by another model are not read receipts.
export function roomReceipts(targets) {
  if (!Array.isArray(targets)) return [];
  const recipients = new Map();
  for (const t of targets) {
    if (!t || typeof t !== "object") continue;
    const id=validId(t.id);
    if (!id) continue;
    const name=cleanStr(t.name,100) || "群成员";
    if (recipients.has(id)) {
      recipients.set(id,{id,name,readConfirmed:false,status:"记录冲突，待核对"});
      continue;
    }
    const readConfirmed=t.readConfirmed===true;
    const pending=cleanStr(t.status,80);
    // Legacy feeds put the acknowledgement text into reply, including for
    // automatic reads. Only a response has a verbatim reply to display.
    const progress=["已读","已签收","处理中","已完成"].includes(pending);
    const reply=readConfirmed && !progress && typeof t.reply==="string" && t.reply.trim() ? t.reply : "";
    const summary=readConfirmed ? cleanStr(t.ackSummary || (progress && pending!=="已读" ? t.reply : ""),500) : "";
    const status=readConfirmed ? (progress ? pending : reply ? "已回复" : "已签收") :
      ["已排队","已插入，未签收","已受理，未签收","已送达宿主，原会话未确认","已发布，未确认签收","投递中",
       "已排队，未确认已读","已送达，未签收","已送达","未确认","未投递","投递失败","发送失败","被拒绝","离线"].includes(pending)
        ? pending : "未确认";
    recipients.set(id,{id,name,readConfirmed,status,
      ...(validId(t.deliveryId) && {deliveryId:validId(t.deliveryId)}),
      ...(readConfirmed && cleanStr(t.at,64) && {at:cleanStr(t.at,64)}),
      ...(summary && {ackSummary:summary}), ...(reply && {reply})});
  }
  return [...recipients.values()];
}

export function roomMessage(raw) {
  const human = ["user", "human", "owner"].includes(raw.role) || raw.fromId === "owner";
  const role = human ? "user" : raw.role;
  const actor = cleanStr(raw.actor || raw.from || raw.displayName, 64) || (human ? "机主" : "未署名成员");
  const flags = ["isDecision", "isReversal", "isBlocker", "isDisagreement", "isDeliverable", "needsHuman"];
  const surface = flags.some(k => raw[k] === true) || mainKinds.has(raw.kind) ||
    raw.inlineApproval || raw.approvalRequest || raw.inlineApprovalRequest || raw.approval || raw.isCorrection;
  const msg = normalizeDualSpeedMessage({
    ...raw, role, actor, id: validId(raw.id ?? raw.messageId),
    threadId: validId(raw.threadId), refMessageId: validId(raw.refMessageId ?? raw.replyTo),
    refVersionId: validId(raw.refVersionId ?? raw.versionId), createdAt: raw.createdAt || raw.at,
    visibility: surface ? MESSAGE_VISIBILITY.MAIN : raw.visibility,
  });
  // Unknown timestamps must not create artificial activity on each refresh.
  msg.createdAt = cleanStr(raw.createdAt || raw.at, 64);
  if (!msg.text.trim() && !msg.attachments?.length) msg.missingText = true;
  const targets = roomReceipts(raw.targets);
  if (targets.length) {
    msg.targets=targets;
    msg.readCount=targets.filter(t=>t.readConfirmed).length;
    msg.recipientCount=targets.length;
    msg.broadcast=raw.broadcast===true;
  }
  if (!Object.values(LIVE_STATES).includes(raw.liveState) &&
      (targets.length || human || msg.missingText || raw.kind==="group")) msg.liveState=LIVE_STATES.WAITING;
  for (const k of [...flags, "kind", "isCorrection", "inlineApproval", "approvalRequest", "inlineApprovalRequest",
    "contextualCards", "actionCards", "contextualActionCards", "actions", "approval", "evidenceId"]) {
    if (Object.hasOwn(raw,k) && raw[k] != null) msg[k] = raw[k];
  }
  return msg;
}

export function projectDualSpeedTimeline(rawMessages, opts = {}) {
  const expanded = new Set(Array.from(opts.expandedThreadIds instanceof Set || Array.isArray(opts.expandedThreadIds)
    ? opts.expandedThreadIds : [], validId));
  const expandAll = opts.expandAll === true;
  const now = Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const windowMs = opts.activeWindowMs > 0 ? opts.activeWindowMs : DEFAULT_ACTIVE_WINDOW_MS;
  const recent = ts => ts > 0 && ts <= now && now - ts <= windowMs;
  const threadsById = Object.create(null), messageIndex = Object.create(null);
  const flatAll = [], mainItems = [], speakers = new Map();
  let run, anchor = validId(opts.anchorMessageId);
  function closeRun() {
    if (!run) return;
    const entries = run.messages, last = entries.at(-1);
    run.actors = [...new Set(entries.map(x => x.actor))]; // first appearance, stable under append
    run.count = entries.length;
    run.latestAt = last.createdAt;
    run.preview = cleanStr(last.text, 160) || (last.missingText ? "（原文缺失）" : "附件 " + last.attachments.length + " 项");
    if (!run.expanded) delete run.messages;
    run = null;
  }
  for (const raw of Array.isArray(rawMessages) ? rawMessages : []) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const m = roomMessage(raw), tid = m.threadId;
    const working = m.liveState === LIVE_STATES.WORKING || raw.runState === "RUN_STATE_RUNNING";
    const heartbeat = raw.heartbeatAt ?? raw.heartbeatMs ?? raw.lastHeartbeatAt ?? raw.activeTurn?.heartbeatAt ??
      opts.heartbeats?.[m.sessionId] ?? opts.heartbeats?.[tid];
    const active = m.liveState !== LIVE_STATES.OFFLINE && recent(time(working && heartbeat != null ? heartbeat : m.createdAt));
    if (working) m.liveState = active ? LIVE_STATES.WORKING : LIVE_STATES.WAITING;
    const flatIndex = flatAll.push(m) - 1;
    const threaded = tid && m.visibility === MESSAGE_VISIBILITY.THREAD;
    if (!threaded || run?.threadId !== tid) closeRun();
    if (tid) {
      if (!threadsById[tid]) {
        threadsById[tid] = { threadId: tid, count: 0, actors: [], messages: [], firstAt: m.createdAt,
          active: false, segments: [], anchorMessageId: m.refMessageId || anchor || (!threaded ? m.id : "") };
        speakers.set(tid, new Set());
      }
      const bucket = threadsById[tid];
      bucket.count = bucket.messages.push(m);
      bucket.lastAt = m.createdAt;
      bucket.active ||= active;
      if (!speakers.get(tid).has(m.actor)) {
        speakers.get(tid).add(m.actor);
        bucket.actors.push(m.actor);
      }
      if (threaded && !run) {
        const segmentId = JSON.stringify([tid, m.id || flatIndex]);
        run = { kind: "thread_summary", threadId: tid, segmentId, anchorMessageId: m.refMessageId || anchor,
          firstAt: m.createdAt, messageIds: [], messages: [], active: false, expanded: expanded.has(tid) };
        bucket.segments.push({ segmentId, anchorMessageId: run.anchorMessageId, firstMessageId: m.id });
        if (!expandAll) mainItems.push(run);
      }
    }
    if (threaded) {
      run.active ||= active;
      run.messages.push(m);
      if (m.id) run.messageIds.push(m.id);
    } else if (m.id) anchor = m.id;
    if (!threaded || expandAll) mainItems.push({ kind: "message", message: m });
    if (m.id) messageIndex[m.id] = { flatIndex, mainIndex: mainItems.length - 1,
      ...(tid && { threadId: tid }), ...(run && { segmentId: run.segmentId }) };
  }
  closeRun();
  return { protocol: HARNESS_V2_PROTOCOL, expandAll, mainItems, threadsById, messageIndex, flatAll };
}

function compareVersions(before, after) {
  if (!before || !after) return [];
  const changes = [];
  for (const [key, label] of [["label","名称"],["title","标题"],["summary","说明"],["filePath","预览文件"],
    ["previewVersionId","绑定的预览"],["sha256","文件内容"]]) {
    if ((before[key] ?? "") !== (after[key] ?? "")) changes.push(label + "已变更");
  }
  if (Array.isArray(before.nodes) && Array.isArray(after.nodes)) {
    const ids = new Map(before.nodes.map(n => [n.id, n]));
    let added = 0, changed = 0;
    for (const n of after.nodes) {
      if (!ids.has(n.id)) added++;
      else if (JSON.stringify(ids.get(n.id)) !== JSON.stringify(n)) changed++;
      ids.delete(n.id);
    }
    if (added || changed || ids.size) changes.push("新增 " + added + " 节，修改 " + changed + " 节，移除 " + ids.size + " 节");
  }
  return changes;
}

// The caller supplies the registry for the viewed artifact, not a room-wide pool of version names.
export function bindVersionLockedReference(input = {}) {
  const refMessageId = validId(input?.messageId), refVersionId = validId(input?.versionId);
  if (!refMessageId) throw Error("需要有效的 messageId");
  if (!refVersionId) throw Error("需要有效的 versionId");
  const actionKind = input.actionKind ?? VERSION_LOCKED_ACTIONS.CITE;
  if (!Object.values(VERSION_LOCKED_ACTIONS).includes(actionKind)) throw Error("不支持这项版本操作");
  const rows = input.versions ?? input.previewState?.versions;
  const versions = new Map((Array.isArray(rows) ? rows : []).filter(Boolean).map(x => [x.versionId ?? x.id,x]));
  const lookup = id => input.lookupVersion ? input.lookupVersion(id) : versions.get(id);
  const source = lookup(refVersionId), list = input.availableVersionIds;
  if (list != null && (!(Array.isArray(list) || list instanceof Set) || !new Set(list).has(refVersionId)))
    throw Error("所引用的版本不存在，请重新查看原件");
  if ((rows != null || input.lookupVersion) && (!source || typeof source!=="object" || source.then || (source.versionId ?? source.id) !== refVersionId
    || (source.messageId && source.messageId !== refMessageId))) throw Error("无法核对原消息的版本");
  const verified = Boolean(list || source);
  if (!verified && (input.requireVerified || ["approve","use_this"].includes(actionKind)))
    throw Error("请先读取该成果的版本清单再确认");
  const latest = validId(input.latestVersionId || input.previewState?.currentVersionId);
  const drift = latest && latest !== refVersionId;
  const changes = drift ? compareVersions(source, lookup(latest)) : [];
  const note = cleanStr(input.note, 512);
  return Object.freeze({ protocol: HARNESS_V2_PROTOCOL, immutable: true, refMessageId, refVersionId,
    actionKind, versionVerified: verified, lockedAt: new Date().toISOString(), ...(note && {note}),
    ...(drift && {comparisonHint: Object.freeze({ referencedVersionId: refVersionId, latestVersionId: latest,
      versionDrifted: true, changes: Object.freeze(changes),
      summary: "正在引用 " + refVersionId + "。最新版本为 " + latest + "。" + (changes.length ? changes.join("，") + "。" : "") })}) });
}

// Delivery and wake are separate. A confirmed read can arrive after an unconfirmed host timeout.
export function classifyDeliveryEvidence(input = {}) {
  const r = input && typeof input === "object" ? input : {};
  const v = r.roomReceipt || {}, d = r.delivery || {};
  const norm = x => cleanStr(x, 100).toLowerCase();
  const state = norm(r.wake?.state ?? r.wakeState ?? (typeof r.wake==="string" ? r.wake : r.state));
  const reason = norm(r.wake?.reason ?? r.wakeReason ?? r.reason);
  const status = norm(r.deliveryStatus || d.deliveryStatus || r.transportStatus);
  const receipt = norm(v.state);
  const { DIRECT_AS_USER: direct, FALLBACK_PLAIN: plain, QUEUED_NOTIFY: queue, FAILED: fail } = DELIVERY_CHANNELS;
  const { WAITING: waiting, WORKING: working, REPLIED: replied, OFFLINE: offline } = LIVE_STATES;
  const result = (channel,liveState,delivered,confirmed,evidence) =>
    Object.freeze({channel,liveState,delivered,confirmed,reason: reason || status || state || evidence,evidence});
  const mismatch = (a,b) => a && b && a !== b;
  const deliveryId = r.deliveryId || d.deliveryId, sid = r.targetSessionId || r.sessionId || d.targetSessionId;
  if (receipt === "unverified" || mismatch(deliveryId,v.deliveryId) || mismatch(sid,v.sessionId)
      || mismatch(deliveryId,d.deliveryId) || mismatch(sid,d.targetSessionId)
      || (r.roomReceipt && ((deliveryId && !v.deliveryId) || (sid && !v.sessionId))))
    return result(fail,waiting,false,false,"unverified_receipt");
  const fallback = r.fallbackPlain === true || norm(r.transport) === "plain_fallback" ||
    norm(r.deliveryChannel || r.channel) === plain;
  const text = cleanStr(v.reply || r.reply || d.reply);
  const hasReply = Boolean(text && (receipt === "replied" || r.replied === true || status === "replied"
      || status === "sent_live" || r.readConfirmed === true));
  const signed = r.readConfirmed === true || status === "acknowledged" || r.ackStatus === "acknowledged"
    || d.ackStatus === "acknowledged" || (receipt === "acknowledged" && !!cleanStr(v.summary));
  const running = r.runState === "RUN_STATE_RUNNING" || r.working === true;
  const channel = fallback ? plain : direct;
  if (hasReply || signed) return result(channel, hasReply ? replied : running ? working : waiting,
    true,true,hasReply ? "session_reply" : "session_ack");
  if (r.offline === true || state === "unavailable" || ["receiver_offline","receiver_not_loaded","agentapi_missing",
      "cannot_start","session_controller_unavailable"].includes(reason) || (r.ready === false && !status && !running))
    return result(fail,offline,false,false,"host_unavailable");
  if (r.ok === false || r.error || r.deliveryChannel === fail || r.channel === fail ||
      ["rejected","failed"].includes(state) || ["failed","conflict","not_queued"].includes(status)
      || ["agentapi_nonzero","unverified_delivery","invalid_target","codex_rejected"].includes(reason))
    return result(fail,waiting,false,false,"rejected_or_unverified");
  const delivered = ["sent_live","injected_via_hook","delivered"].includes(status) ||
    r.directInjected === true || state === "inserted" || r.delivered === true || r.fallbackPlain === true;
  if (delivered) return result(channel, running ? working : waiting,true,false,
    fallback ? "fallback_delivered" : "host_delivered");
  return result(queue,running ? working : waiting,false,false,
    state === "accepted" ? "wake_accepted" : running ? "running_only" : "intent_or_queued_only");
}
