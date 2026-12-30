import { createHash } from "node:crypto";
import { redactRoomPaths } from "../core/room-public.mjs";
import { basename } from "node:path";
import { inProject, roomRecords } from "./project-room-records.mjs";
export const uid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const validRoomAddress = (hostId,sid) => typeof sid === "string" && (hostId === "dsh"
  ? /^[a-zA-Z0-9_.:@-]{1,120}$/.test(sid) && !/^(?:ws:|strm_)/.test(sid)
  : ["antigravity","codex","api-observer"].includes(hostId) && uid.test(sid));
export const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const keyOf = (host, sid) => "p-" + hash([host, sid || ""]).slice(0,22);
export const protocol = "exo.project-room.v1";
export const ANONYMOUS_ID_RE = /^anon-\d{4}$/;
export const isAnonymousId = id => typeof id === "string" && ANONYMOUS_ID_RE.test(id);
export const isAnonymousMessage = m => Boolean(
  m && typeof m === "object" && (m.anonymous === true || isAnonymousId(m.fromId) || isAnonymousId(m.anonymousId)),
);
export function roomAnonymousIdentity(ws, salt = "") {
  const raw = typeof ws === "string" ? ws.trim() : "";
  const norm = (raw === "@all" || /^group-[a-z0-9]{4,32}$/i.test(raw))
    ? raw
    : (raw ? raw.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() : "@all");
  const digestHex = hash(["room-anon-v1", String(salt || ""), norm]);
  const code = String((Number.parseInt(digestHex.slice(0, 8), 16) % 9000) + 1000);
  return {
    anonymousId: `anon-${code}`,
    anonymousAlias: `同伴 ${code}`,
  };
}
export function anonymousIdOf(m, fallbackWs = "", salt = "") {
  if (isAnonymousId(m?.anonymousId)) return m.anonymousId;
  if (isAnonymousId(m?.fromId)) return m.fromId;
  return roomAnonymousIdentity(fallbackWs, salt).anonymousId;
}
export function anonymousAliasOf(m, fallbackWs = "", salt = "") {
  const alias = clean(m?.anonymousAlias || "");
  if (alias && !/(?:机主|老板|管理员|owner|admin|human|匿名)/i.test(alias)) return alias;
  const id = isAnonymousId(m?.anonymousId) ? m.anonymousId : (isAnonymousId(m?.fromId) ? m.fromId : "");
  if (id) return `同伴 ${id.slice(5)}`;
  return roomAnonymousIdentity(fallbackWs, salt).anonymousAlias;
}
export const hostName = host => ({codex:"Codex",antigravity:"反重力",dsh:"DSH","api-observer":"API 观察员",shellmind:"ShellMind",human:"机主",owner:"机主"})[host] || host || "参与者";
const activeAt = at => !!at && Date.now() - Date.parse(at) < 15*60*1000;
const short = sid => sid ? sid.slice(0,8) + "…" + sid.slice(-4) : "";
const clean = s => typeof s === "string" ? s.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";

const SHORT_HEX_TOKEN_RE = /^(?:[a-f0-9]{6,}[…\.]{1,3}[a-f0-9]{2,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-z0-9_.:@-]{4,}…[a-z0-9_.:@-]{2,})$/i;
const PLACEHOLDER_TITLE_RE = /^(?:default-workspace|desktop|scratch|workspace|默认工作区|临时草稿|未命名对话|未命名会话|未命名|会话|heartbeat|no_tool_call|反重力(?:活跃)?对话(?:\s*[（(]#[a-f0-9]+[）)])?|codex\s*对话(?:\s*[（(]#[a-f0-9]+[）)])?|dsh\s*(?:主)?对话(?:\s*[（(]#[a-f0-9]+[）)])?|.+?\s*活跃对话\s*[（(]#[a-f0-9]+[）)])$/i;
const LEGACY_HOST_HEX_RE = /^(Codex|反重力|DSH|ShellMind|参与者|成员)\s*[·•]\s*(?:[a-f0-9]{6,}[…\.]{1,3}[a-f0-9]{2,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-z0-9_.:@-]{4,}…[a-z0-9_.:@-]{2,})$/i;
const LEGACY_HOST_TAG_RE = /^(Codex|反重力|DSH|ShellMind)\s*(?:活跃)?对话\s*[（(]#[a-f0-9]{3,12}[）)]$/i;
const TRAILING_HEX_SEGMENT_RE = /\s*[·•]\s*(?:[a-f0-9]{6,}[…\.]{1,3}[a-f0-9]{2,}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}|[a-z0-9_.:@-]{4,}…[a-z0-9_.:@-]{2,})$/i;
const SYSTEM_KICK_TEXT_RE = /^已将\s+(.+?)\s+移出群聊$/;
const SYSTEM_JOIN_TEXT_RE = /^邀请\s+.+?\s+加入本群，并交接当前上下文。$/;
const SYSTEM_APPROVAL_TOPICS = new Set([
  "mobile-approval",
  "mobile.approval",
  "desktop-approval",
  "desktop.approval",
  "remote-approval",
  "remote.approval",
  "approval",
  "approval.requested",
  "approval.resolved",
  "question.opened",
  "question.resolved",
  "question.snoozed",
  "workflow-approval",
  "workflow.approval",
  "workflow-gate",
  "workflow.gate",
]);
const SYSTEM_APPROVAL_SUMMARY_RE = /^(?:手机审批|桌面审批|工作台审批|远程审批|人工审批|自动审批|工作流审批|工作流确认|工作流拍板)(?:[\s:：]|$)/;
const WORKFLOW_TOPIC_PREFIX_RE = /^workflow:[a-z0-9_.-]+(?:\s*[:：]|$)/i;
const WORKFLOW_WAKEUP_HOSTS = new Set(["exoskeleton-workflow", "workflow", "workflow-loop"]);
const WORKFLOW_WAKEUP_KEY_RE = /^(?:wf|workflow)[-_]wakeup[-_]/i;
const WORKFLOW_WAKEUP_TEXT_RE = /^【工作流(?:人类|人工)?(?:拍板|确认|审批|唤醒)通知[】\s:：]?/;
const WORKFLOW_WAKEUP_TITLE_RE = /^(?:【)?工作流(?:人类|人工)?(?:拍板|确认|审批|唤醒)通知/;
const WORKFLOW_WAKEUP_KIND_RE = /^workflow[_-]?(?:wakeup|gate|approval|confirm)$/i;

export function isSystemApprovalSyncEvent(e) {
  if (!e || typeof e !== "object" || e.kind !== "sync") return false;
  const d = e.data && typeof e.data === "object" ? e.data : {};
  if (d.protocol) return false;
  const topic = String(e.topic || "").trim().toLowerCase();
  if (topic && (SYSTEM_APPROVAL_TOPICS.has(topic) || topic.startsWith("workflow:"))) return true;
  const evKind = String(d.kind || d.eventName || d.type || "").trim().toLowerCase();
  if (evKind && (SYSTEM_APPROVAL_TOPICS.has(evKind) || evKind === "remote_approval" || evKind === "mobile_approval" || evKind === "desktop_approval")) {
    return true;
  }
  if (d.approvalId || d.questionId || d.resolvedVia === "pending_approval" || d.resolvedVia === "ticket_question") {
    return true;
  }
  const summary = String(e.summary || "").trim();
  if (summary && (SYSTEM_APPROVAL_SUMMARY_RE.test(summary) || WORKFLOW_TOPIC_PREFIX_RE.test(summary))) {
    return true;
  }
  return false;
}

export function isWorkflowWakeupLetter(d) {
  if (!d || typeof d !== "object") return false;
  const fromHost = String(d.fromHost || "").trim().toLowerCase();
  if (fromHost && WORKFLOW_WAKEUP_HOSTS.has(fromHost)) return true;
  if (typeof d.idempotencyKey === "string" && WORKFLOW_WAKEUP_KEY_RE.test(d.idempotencyKey.trim())) return true;
  const meta = d.metadata && typeof d.metadata === "object" ? d.metadata : {};
  if (d.workflowWakeup === true || d.workflowGate === true || meta.workflowWakeup === true || meta.workflowGate === true) {
    return true;
  }
  const kind = String(d.kind || meta.kind || "").trim();
  if (kind && WORKFLOW_WAKEUP_KIND_RE.test(kind)) return true;
  const msg = String(d.message || "").trimStart();
  if (msg && WORKFLOW_WAKEUP_TEXT_RE.test(msg)) return true;
  const title = String(d.title || "").trim();
  if (title && WORKFLOW_WAKEUP_TITLE_RE.test(title)) return true;
  return false;
}

export function isMachinePlaceholderLabel(raw) {
  const s = clean(raw);
  if (!s) return true;
  if (SHORT_HEX_TOKEN_RE.test(s) || PLACEHOLDER_TITLE_RE.test(s)) return true;
  if (LEGACY_HOST_HEX_RE.test(s) || LEGACY_HOST_TAG_RE.test(s)) return true;
  return false;
}

export function compactDisplayLabel(raw, maxLen = 18) {
  const s = clean(raw);
  if (!s) return "";
  const isPureAscii = /^[\x20-\x7E]+$/.test(s);
  const capLen = isPureAscii ? Math.max(maxLen, 22) : maxLen;
  if (s.length <= capLen) return s;
  const cut = s.slice(0, Math.max(1, capLen - 1)).replace(/[\uD800-\uDBFF]$/, "");
  const spaceIdx = isPureAscii ? cut.lastIndexOf(" ") : -1;
  return `${(spaceIdx >= 4 ? cut.slice(0, spaceIdx) : cut).trimEnd()}…`;
}

export function cleanLegacyParticipantName(rawName, { hostIdHint = "", historicalFallback = true } = {}) {
  const s = clean(rawName);
  if (!s) return hostIdHint ? hostName(hostIdHint) : "成员";
  const hostHex = LEGACY_HOST_HEX_RE.exec(s);
  if (hostHex) {
    return historicalFallback ? `${hostHex[1]}（历史会话）` : hostHex[1];
  }
  const hostTag = LEGACY_HOST_TAG_RE.exec(s);
  if (hostTag) {
    return historicalFallback ? `${hostTag[1]}（历史会话）` : hostTag[1];
  }
  if (SHORT_HEX_TOKEN_RE.test(s)) {
    const label = hostIdHint ? hostName(hostIdHint) : "成员";
    return historicalFallback ? `${label}（历史会话）` : label;
  }
  const stripped = clean(s.replace(TRAILING_HEX_SEGMENT_RE, ""));
  if (stripped) return stripped;
  return hostIdHint ? hostName(hostIdHint) : "成员";
}

function startsWithHost(text, host) {
  if (!text || !host) return false;
  return text.toLowerCase().startsWith(host.toLowerCase());
}

function stripHostPrefix(text, host) {
  const s = clean(text);
  if (!s || !host) return s;
  const esc = host.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`^${esc}\\s*[·•]\\s*(.+)$`, "i").exec(s);
  return m ? clean(m[1]) : s;
}

export function formatReadableMemberName({ hostId, title = "", projectName = "" } = {}) {
  const host = hostName(hostId);
  const rawTitle = clean(title).replace(TRAILING_HEX_SEGMENT_RE, "").trim();
  if (rawTitle && !isMachinePlaceholderLabel(rawTitle)) {
    const withoutPrefix = stripHostPrefix(rawTitle, host);
    if (withoutPrefix && withoutPrefix !== rawTitle) {
      if (!isMachinePlaceholderLabel(withoutPrefix)) {
        return `${host} · ${compactDisplayLabel(withoutPrefix, 18)}`;
      }
    } else if (startsWithHost(rawTitle, host)) {
      return compactDisplayLabel(rawTitle, 18);
    } else {
      return `${host} · ${compactDisplayLabel(rawTitle, 18)}`;
    }
  }
  const rawProject = clean(projectName).replace(TRAILING_HEX_SEGMENT_RE, "").trim();
  if (rawProject && !isMachinePlaceholderLabel(rawProject)) {
    if (startsWithHost(rawProject, host)) {
      return compactDisplayLabel(rawProject, 18);
    }
    return `${host} · ${compactDisplayLabel(rawProject, 18)}`;
  }
  return host;
}

export function buildDisambiguatedNames(members, { mode = "owner" } = {}) {
  const list = Array.isArray(members) ? members.filter(p => p && typeof p.id === "string" && p.id) : [];
  const sorted = [...list].sort((a, b) => a.id.localeCompare(b.id));
  const baseById = new Map();
  for (const p of sorted) {
    const base = mode === "shared"
      ? hostName(p.hostId)
      : formatReadableMemberName({ hostId: p.hostId, title: p.title, projectName: p.projectName });
    baseById.set(p.id, base);
  }
  const buckets = new Map();
  for (const p of sorted) {
    const base = baseById.get(p.id);
    let arr = buckets.get(base);
    if (!arr) { arr = []; buckets.set(base, arr); }
    arr.push(p);
  }
  // Pass 1 (owner mode only): if collided members belong to distinct readable projects,
  // append concise project name before falling back to numeric suffixes.
  if (mode === "owner") {
    for (const [base, group] of buckets.entries()) {
      if (group.length < 2) continue;
      const projLabels = group.map(p => {
        const proj = clean(p.projectName);
        if (!proj || isMachinePlaceholderLabel(proj) || base.includes(proj)) return "";
        return compactDisplayLabel(proj, 12);
      });
      const distinct = new Set(projLabels.filter(Boolean));
      if (distinct.size >= 2) {
        for (let i = 0; i < group.length; i += 1) {
          if (projLabels[i]) {
            baseById.set(group[i].id, `${base}（${projLabels[i]}）`);
          }
        }
      }
    }
  }
  // Pass 2: deterministic numeric disambiguation for any remaining collisions.
  const finalMap = new Map();
  const usedNames = new Set();
  const finalBuckets = new Map();
  for (const p of sorted) {
    const name = baseById.get(p.id);
    let arr = finalBuckets.get(name);
    if (!arr) { arr = []; finalBuckets.set(name, arr); }
    arr.push(p);
  }
  for (const [name, group] of finalBuckets.entries()) {
    if (group.length === 1 && !usedNames.has(name)) {
      finalMap.set(group[0].id, name);
      usedNames.add(name);
      continue;
    }
    for (let i = 0; i < group.length; i += 1) {
      let candidate = i === 0 ? name : `${name} (${i + 1})`;
      let seq = i + 1;
      while (usedNames.has(candidate)) {
        seq += 1;
        candidate = `${name} (${seq})`;
      }
      finalMap.set(group[i].id, candidate);
      usedNames.add(candidate);
    }
  }
  return finalMap;
}

export const person = p => ({id:p.id,hostId:p.hostId,name:p.name,sessionHint:short(p.sid),active:p.active===true,
  canSend:p.canSend===true,projectName:p.projectName || ""});
export function makePeople() {
  const map = new Map();
  const add = (hostId, sid, workspaceDir, at, title, online=false) => {
    if (!validRoomAddress(hostId,sid)) return;
    const id=keyOf(hostId,sid);
    const p=map.get(id) || {id,hostId,sid,dirs:new Set(),active:false};
    if (workspaceDir) {
      p.dirs.add(workspaceDir);
      p.workspaceDir ||= workspaceDir;
      p.projectName ||= basename(workspaceDir);
    }
    p.active ||= activeAt(at) || online;
    if (!p.last || at > p.last) p.last = at;
    const cleanedTitle = clean(title).slice(0,100);
    if (cleanedTitle && !isMachinePlaceholderLabel(cleanedTitle)) {
      p.title = cleanedTitle;
    }
    p.name = formatReadableMemberName({ hostId, title: p.title, projectName: p.projectName });
    p.canSend = p.canSend === true || hostId === "codex" || hostId === "antigravity" || hostId === "api-observer";
    map.set(id,p);
    return p;
  };
  return {map,add};
}
export function indexProject(dir,events,letters,people) {
  for (const e of events) {
    const d=e.data || {};
    if (d.protocol===protocol || !inProject(dir,e)) continue;
    const sid=d.participantSessionId || d.fromSessionId;
    if (sid) people.add(e.actor,sid,dir,e.recordedAt);
  }
  for (const d of letters) {
    if (d.fromHost === "project-room" || !inProject(dir,d) || isWorkflowWakeupLetter(d)) continue;
    people.add(d.fromHost,d.fromSessionId,dir,d.createdAt);
    people.add(d.targetHostId,d.targetSessionId,dir,d.ackedAt || d.pulledAt);
  }
}
const automaticReads = new Set(["已送入对话上下文自动已读","打开群聊自动已读","原会话已自动读过本条群消息"]);
export function letterReceipt(d) {
  let status = "已排队";
  const signed = d.ackedBy===d.targetHostId && d.ackedAt && d.ackEvidence?.trim() &&
    d.targetSessionId && (d.ackedSessionId || d.deliveredToSessionId)===d.targetSessionId &&
    (!d.deliveredToSessionId || d.deliveredToSessionId===d.targetSessionId);
  const sessionMatches = (!d.deliveredToSessionId || d.deliveredToSessionId === d.targetSessionId)
    && (!d.ackedSessionId || d.ackedSessionId === d.targetSessionId);
  const autoRead = Boolean(
    !signed && d.targetSessionId && sessionMatches && (
      (d.deliveredToSessionId===d.targetSessionId && (d.pulledAt || d.deliveryStatus==="injected_via_hook"))
      || (d.targetHostId === "codex" && d.wake?.state === "inserted")
    ),
  );
  const automatic = d.autoRead===true || (d.autoRead!==false && automaticReads.has(d.ackEvidence));
  if (signed) status=d.replyDeliveryId?"已回复": d.ackStatus==="done"?"已完成":d.ackStatus==="in_progress"?"处理中":automatic?"已读":"已签收";
  else if (autoRead) status="已读";
  else if (["unknown","unavailable","rejected","skipped"].includes(d.wake?.state)) status="已排队，未确认唤醒";
  else if (d.deliveryStatus==="sent_live") status="已送达";
  const readConfirmed = Boolean(signed || autoRead);
  return {status,readConfirmed,deliveryId:d.deliveryId,
    ...(d.wake?.state ? {wakeState:d.wake.state,...(d.wake.reason ? {wakeReason:d.wake.reason} : {})} : {}),
    ...(readConfirmed && {at:d.ackUpdatedAt || d.ackedAt || d.pulledAt || d.wake?.finishedAt || d.deliveredAt || d.createdAt}),
    ...(readConfirmed && {autoRead:status==="已读"}),
    ...(signed && !automatic && {ackSummary:d.ackEvidence})};
}
const kinds = {direction:"机主方向",align:"对齐方向",claim:"认领",release:"交还",propose:"提议",respond:"答复",discuss:"讨论"};
// The original recipient may finish before the transport returns its first receipt.
function mergeReceipt(slot, receipt) {
  if (!slot || !receipt) return;
  const rank = r => !r.readConfirmed ? 0 : ({ "已读":1, "已签收":2, "处理中":3, "已完成":4, "已回复":5 })[r.status] || 1;
  if (rank(slot) > rank(receipt)) {
    if (!slot.deliveryId && receipt.deliveryId) slot.deliveryId = receipt.deliveryId;
    return;
  }
  Object.assign(slot, receipt);
  if (slot.readConfirmed) {
    delete slot.error;
    // This flag describes current evidence. Earlier reads remain in the timeline.
    if (rank(slot)>1) slot.autoRead=false;
  }
}

export function makeFeed({events,letters,people,roomEvents,workspaceDir,displayNames}) {
  const isVirtualRoom = workspaceDir === "@all" || /^group-[a-z0-9]{4,32}$/i.test(String(workspaceDir || ""));
  events=events.filter(e=>inProject(workspaceDir,e));
  letters=letters.filter(d=>isVirtualRoom ? d.fromHost==="project-room" && !d.mobileTurn : inProject(workspaceDir,d));
  const records=roomRecords(events);
  const feed=[], index=new Map();
  const resolveDisplay = (id, fallbackLabel = "", hostIdHint = "") => {
    if (id === "owner") return "机主";
    if (id === "system") return "系统";
    if (displayNames instanceof Map && displayNames.has(id)) return displayNames.get(id);
    if (people?.map?.has(id)) return people.map.get(id).name;
    return cleanLegacyParticipantName(fallbackLabel, { hostIdHint, historicalFallback: true });
  };
  const label = (host,sid) => {
    const id = keyOf(host, sid);
    if (displayNames instanceof Map && displayNames.has(id)) return displayNames.get(id);
    if (people?.map?.has(id)) return people.map.get(id).name;
    return sid ? `${hostName(host)}（历史会话）` : hostName(host);
  };
  const push = m => {
    if (m?.id && (m.text || (Array.isArray(m.attachments) && m.attachments.length)) && !index.has(m.id)) {
      feed.push(m);
      index.set(m.id, m);
    }
  };
  for (const e of events) {
    const d=e.data||{},t=d.team,f=d.finding, sid=d.participantSessionId||d.fromSessionId;
    if (d.protocol===protocol) continue;
    let body,kind,title="",replyTo,ticketId,to;
    const entry=records.get(e);
    if (t?.action && d.protocol==="exo.project-team.v1") {
      kind=t.action; title=kinds[kind]||"协作";
      body=t.quote||t.note||t.plan||t.summary||e.summary;
      if (t.scope) body=t.scope+"\n"+body;
      if (t.response) body=(t.response==="accept"?"接受":"未接受")+"\n"+body;
      replyTo=t.inReplyTo||t.proposalId; ticketId=t.ticketId; to=t.to;
    } else if (f?.summary) {
      kind="finding";title="复验发现 · "+f.stage;body=f.summary;ticketId=f.ticketId;replyTo=f.deliveryId;
    } else if (entry) {
      kind=entry.type;title=entry.title;body=entry.body;ticketId=e.topic;
    } else if (e.kind==="sync" && !d.protocol && (e.to || e.topic==="dialogue.chat")) {
      if (isSystemApprovalSyncEvent(e)) continue;
      kind="sync"; title=e.topic==="dialogue.chat"?"角色对话":"项目同步";body=e.summary;to=e.to;ticketId=d.ticketId;
    } else continue;
    const broadcast=!to || ["@all","broadcast","all"].includes(to);
    push({id:e.id,at:e.recordedAt,from:label(e.actor,sid),fromId:keyOf(e.actor,sid),kind,title,text:redactRoomPaths(String(body||"")),
      ...(entry?{record:entry.record}:{}),ticketId,replyTo,broadcast,targets:broadcast ? [] : [{id:String(to),name:hostName(to),status:"已发布，未确认签收"}]});
  }
  const letterById = new Map(letters.map(d=>[d.deliveryId,d]));
  for (const d of letters) {
    if (!d.message || d.fromHost==="project-room" || d.fromHost==="room" || isWorkflowWakeupLetter(d)) continue;
    const a=d.targetHostId,b=d.targetSessionId;
    push({id:d.deliveryId,at:d.createdAt,from:label(d.fromHost,d.fromSessionId),fromId:keyOf(d.fromHost,d.fromSessionId),
      kind:d.replyTo?"reply":"letter",title:redactRoomPaths(d.title)||"跨端投递",text:redactRoomPaths(d.message),ticketId:d.ticketLink?.ticketId,
      replyTo:d.replyTo,broadcast:false,targets:[{id:keyOf(a,b),name:label(a,b),...letterReceipt(d)}]});
  }
  for (const data of roomEvents) {
    if (data.message) push(structuredClone(data.message));
    const source=index.get(data.messageId);
    const slot=source?.targets.find(x=>x.id===data.participantId);
    const receipt=data.receipt;
    // Older dispatchers called a successful wake a read. Correct only the
    // original transport event, before merging any independent open or reply.
    const d=data.deliveryProof && receipt?.deliveryId && letterById.get(receipt.deliveryId);
    if (slot && d?.fromHost==="project-room" && d.targetHostId==="antigravity" &&
        d.targetSessionId && keyOf(d.targetHostId,d.targetSessionId)===slot.id &&
        receipt.readConfirmed===true && receipt.status==="已读" && !receipt.autoRead && !receipt.ackSummary && !receipt.reply &&
        d.wake?.state==="accepted" && d.deliveryStatus==="queued_for_hook_inject" && d.ackStatus==="unacked" &&
        !d.ackedAt && !d.ackEvidence && !d.replyDeliveryId && !d.pulledAt && !d.deliveredToSessionId) {
      mergeReceipt(slot,letterReceipt(d));
    } else mergeReceipt(slot,receipt);
  }
  for (const m of feed) {
    if (m.kind==="group" || m.kind==="join") {
      for (const t of m.targets) {
        const d=letterById.get(t.deliveryId);
        if (d && d.fromHost==="project-room" && keyOf(d.targetHostId,d.targetSessionId)===t.id) {
          const proof=letterReceipt(d);
          if (d.targetHostId !== "dsh" || proof.readConfirmed || !t.status || t.status === "投递中") mergeReceipt(t,proof);
        }
      }
    }
    if (m.replyTo && m.kind==="group") {
      const slot=index.get(m.replyTo)?.targets?.find(t=>t.id===m.fromId);
      mergeReceipt(slot,{status:"已回复",readConfirmed:true,at:m.at,reply:m.text});
    }
    // Dynamic readable identity projection for historical & live room messages.
    if (isAnonymousMessage(m)) {
      const anonId = anonymousIdOf(m, workspaceDir);
      const anonAlias = anonymousAliasOf(m, workspaceDir);
      m.fromId = anonId;
      m.from = anonAlias;
      m.anonymous = true;
      m.anonymousId = anonId;
      m.anonymousAlias = anonAlias;
    } else if (m.fromId) {
      m.from = resolveDisplay(m.fromId, m.from);
    } else if (m.from) {
      m.from = cleanLegacyParticipantName(m.from, { historicalFallback: true });
    }
    if (Array.isArray(m.targets)) {
      for (const t of m.targets) {
        if (!t || typeof t !== "object") continue;
        if (isAnonymousId(t.id)) {
          t.name = anonymousAliasOf({ anonymousId: t.id, anonymousAlias: t.name }, workspaceDir);
        } else if (t.id && t.id.startsWith("p-")) {
          t.name = resolveDisplay(t.id, t.name);
        } else if (t.name) {
          t.name = cleanLegacyParticipantName(t.name, { historicalFallback: true });
        }
      }
    }
    if (m.kind === "join" && m.targets?.[0]?.name && SYSTEM_JOIN_TEXT_RE.test(String(m.text || ""))) {
      m.text = "邀请 " + m.targets[0].name + " 加入本群，并交接当前上下文。";
    }
    if (m.kind === "system" && m.title === "成员变动") {
      const kickMatch = SYSTEM_KICK_TEXT_RE.exec(String(m.text || "").trim());
      if (kickMatch && isMachinePlaceholderLabel(kickMatch[1])) {
        m.text = "已将 " + cleanLegacyParticipantName(kickMatch[1], { historicalFallback: true }) + " 移出群聊";
      }
    }
  }
  // A room log is already in append order. UUIDs are random, so an id tie-break
  // can put a reply before its parent. Stable sorting retains the source order
  // for equal timestamps, with project events, letters, then room entries.
  return feed.sort((a,b)=>a.at.localeCompare(b.at));
}
