import { createHash } from "node:crypto";
import { redactRoomPaths } from "../core/room-public.mjs";
import { basename } from "node:path";
import { inProject, roomRecords } from "./project-room-records.mjs";
export const uid = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i;
export const validRoomAddress = (hostId,sid) => typeof sid === "string" && (hostId === "dsh"
  ? /^[a-zA-Z0-9_.:@-]{1,120}$/.test(sid) && !/^(?:ws:|strm_)/.test(sid)
  : ["antigravity","codex"].includes(hostId) && uid.test(sid));
export const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
export const keyOf = (host, sid) => "p-" + hash([host, sid || ""]).slice(0,22);
export const protocol = "exo.project-room.v1";
const hostName = host => ({codex:"Codex",antigravity:"反重力",dsh:"DSH",shellmind:"ShellMind",human:"机主"})[host] || host || "参与者";
const activeAt = at => !!at && Date.now() - Date.parse(at) < 15*60*1000;
const short = sid => sid ? sid.slice(0,8) + "…" + sid.slice(-4) : "";
const clean = s => typeof s === "string" ? s.trim() : "";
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
    p.title = clean(title).slice(0,100) || p.title;
    p.name = hostName(hostId) + " · " + (p.title || short(sid));
    p.canSend = p.canSend === true || hostId === "codex" || hostId === "antigravity";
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
    if (d.fromHost === "project-room" || !inProject(dir,d)) continue;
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

export function makeFeed({events,letters,people,roomEvents,workspaceDir}) {
  const isVirtualRoom = workspaceDir === "@all" || /^group-[a-z0-9]{4,32}$/i.test(String(workspaceDir || ""));
  events=events.filter(e=>inProject(workspaceDir,e));
  letters=letters.filter(d=>isVirtualRoom ? d.fromHost==="project-room" && !d.mobileTurn : inProject(workspaceDir,d));
  const records=roomRecords(events);
  const feed=[], index=new Map();
  const label = (host,sid) => people.map.get(keyOf(host,sid))?.name || hostName(host)+(sid?" · "+short(sid):"");
  const push = m => { if (m?.id && m.text && !index.has(m.id)) { feed.push(m); index.set(m.id,m); } };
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
      kind="sync"; title=e.topic==="dialogue.chat"?"角色对话":"项目同步";body=e.summary;to=e.to;ticketId=d.ticketId;
    } else continue;
    const broadcast=!to || ["@all","broadcast","all"].includes(to);
    push({id:e.id,at:e.recordedAt,from:label(e.actor,sid),fromId:keyOf(e.actor,sid),kind,title,text:redactRoomPaths(String(body||"")),
      ...(entry?{record:entry.record}:{}),ticketId,replyTo,broadcast,targets:broadcast ? [] : [{id:String(to),name:hostName(to),status:"已发布，未确认签收"}]});
  }
  const letterById = new Map(letters.map(d=>[d.deliveryId,d]));
  for (const d of letters) {
    if (!d.message || d.fromHost==="project-room" || d.fromHost==="room") continue;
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
  }
  // A room log is already in append order. UUIDs are random, so an id tie-break
  // can put a reply before its parent. Stable sorting retains the source order
  // for equal timestamps, with project events, letters, then room entries.
  return feed.sort((a,b)=>a.at.localeCompare(b.at));
}
