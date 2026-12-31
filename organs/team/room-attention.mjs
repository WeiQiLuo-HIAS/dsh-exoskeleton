// Project handover exposes only pointers. Opening the original still requires
// room_history with the selected participant and workspace.
import { digest, same } from "./common.mjs";
const hash=value=>digest(JSON.stringify(value));
const id=(host,session)=>"p-"+hash([host,session]).slice(0,22);
export {id as projectParticipantId};
export const roomMessageId=x=>typeof x==="string"&&/^room-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x);
const valid=x=>typeof x==="string"&&/^p-[0-9a-f]{22}$/.test(x);
const anon=x=>typeof x==="string"&&/^anon-\d{4}$/.test(x);
const text=x=>typeof x==="string" && !!x.trim() && !x.includes("\0");
const stamp=x=>typeof x==="string" && Number.isFinite(Date.parse(x)) && new Date(x).toISOString()===x;
function sharedFields(row,ws) {
  return row && typeof row==="object" && !Array.isArray(row) && !row.private && !row.hidden &&
    !row.internal && row.visible!==false && !row.isThinking && !row.isReasoning && !row.mobileTurn &&
    !row.pairedMobileTurn && !row.mobileDirect && !row.mobileReply && row.replyChannel!=="paired_mobile" &&
    (row.visibility==null || ["project","public","shared"].includes(row.visibility)) &&
    (row.workspaceDir==null || row.workspaceDir===ws ||
      (text(row.workspaceDir) && same(ws,row.workspaceDir)));
}
export const sharedRoomRow=(row,ws)=>sharedFields(row,ws) && (row.metadata==null || sharedFields(row.metadata,ws));
// The project timeline contains sender hashes, never the sender's raw request ID.
// Reading these pointers must not open a conversation or mark a peer's post read.
export function roomRequestIndex({actor,sessionId,ws}, groups) {
  const me=id(actor,sessionId);
  const byKey=new Map(Array.from(groups,([key,rows])=>[hash([me,"",ws,key]),rows]));
  return event=>{
    const d=event.data, m=d?.message;
    const rows=byKey.get(d?.request);
    if (!rows || d.protocol!=="exo.project-room.v1" || event.actor!==actor ||
        d.sender?.hostId!==actor || d.sender.sid!==sessionId || d.sender.id!==me ||
        m?.kind!=="group" || m.fromId!==me || !roomMessageId(m.id) ||
        ![event,d,m].every(row=>sharedRoomRow(row,ws))) return;
    rows.push({kind:"room",operation:"room_send",receiptId:m.id,messageId:m.id,at:m.at});
  };
}
const closed=t=>t.readConfirmed===true || (t.retryAllowed===true && t.status==="发送失败");

// A signed, injected AG letter may precede its room acknowledgement. Match
// the same sender request, delivery link, physical project and exact body.
function signedLetter(d,v,ws) {
  if(!sharedRoomRow(d,ws) || d.fromHost!=="project-room" || d.targetHostId!=="antigravity" ||
      d.workspaceDir!==ws || !stamp(d.ackedAt) || !text(d.ackEvidence) || !text(d.targetSessionId) ||
      id(d.targetHostId,d.targetSessionId)!==v.pid || d.ackedBy!==d.targetHostId ||
      (d.ackedSessionId || d.deliveredToSessionId)!==d.targetSessionId ||
      (d.deliveredToSessionId && d.deliveredToSessionId!==d.targetSessionId) ||
      !text(v.request) || !text(d.message) || digest(d.message)!==d.messageSha256)return false;
  const key="room-"+hash([v.request,v.pid]);
  return d.idempotencyKey===key && hash([ws,d.workspaceDir,v.messageId,v.pid,key,d.messageSha256])===v.deliveryProof;
}

function collect(api,fromSelf) {
  if(!text(api.sessionId) || !api.ws || api.ws==="@all" || !["antigravity","codex","dsh"].includes(api.actor))return [];
  const me=id(api.actor,api.sessionId),waiting=new Map(),now=Date.now();
  const bySlot=(mid,pid)=>mid+"."+pid;
  for(const e of api.timeline?.readAll?.()||[]) {
    const d=e?.data;
    if(d?.protocol!=="exo.project-room.v1" || (e.topic && e.topic!=="project-room") ||
        !sharedRoomRow(e,api.ws) || !sharedRoomRow(d,api.ws))continue;
    const m=d.message;
    if(sharedRoomRow(m,api.ws) && roomMessageId(m.id) && text(m.text) &&
        ["group","join"].includes(m.kind) && (m.fromId==="owner" || valid(m.fromId) || anon(m.fromId)) && Array.isArray(m.targets)){
      if(m.kind==="group" && roomMessageId(m.replyTo) && valid(m.fromId))waiting.delete(bySlot(m.replyTo,m.fromId));
      const age=stamp(m.at)?now-Date.parse(m.at):NaN;
      if(!fromSelf || (m.fromId===me && e.actor===api.actor && age>=0 && age<15*60*1000)) {
        for(const t of m.targets){
          if(!sharedRoomRow(t,api.ws) || !valid(t.id) || (!fromSelf && t.id!==me) || t.id===m.fromId || closed(t))continue;
          waiting.set(bySlot(m.id,t.id),{messageId:m.id,pid:t.id,request:d.request});
        }
      }
    }
    if(roomMessageId(d.messageId) && valid(d.participantId) && sharedRoomRow(d.receipt,api.ws)){
      const k=bySlot(d.messageId,d.participantId),prev=waiting.get(k);
      if(closed(d.receipt))waiting.delete(k);
      else if(prev && text(d.receipt.deliveryId) && text(d.deliveryProof)){
        prev.deliveryId=d.receipt.deliveryId;
        prev.deliveryProof=d.deliveryProof;
      }
    }
  }
  const addressed=new Map([...waiting.values()].filter(v=>v.deliveryId).map(v=>[v.deliveryId,v]));
  if(addressed.size){
    for(const d of api.relay?.roomLetters?.(api.ws)||[]) {
      const v=addressed.get(d?.deliveryId);
      if(v && signedLetter(d,v,api.ws))waiting.delete(bySlot(v.messageId,v.pid));
    }
  }
  return [...waiting.values()];
}
export function inboxPointers(api) {
  try {
    const items=collect(api,false);
    return {count:items.length,messageIds:items.slice(0,12).map(v=>v.messageId),
      ...(items.length?{action:"room_history",next:"按 messageId 核对本人的项目群原件，读完可用 room_ack 签收，无需回复。"}:{})};
  } catch { return {count:null,messageIds:[],unavailable:true} }
}
export function priorContacts(api,exceptMessageId) {
  const map=new Map();
  for(const row of collect(api,true))if(row.messageId!==exceptMessageId)map.set(row.pid,row.messageId);
  return map;
}
// One optional hint per actual recipient. Never turn a missing hint into a
// failure after the room has already recorded a message.
export function contactAdvice(api,message) {
  if (!message?.targets?.length || !roomMessageId(message.id)) return {};
  try {
    const prior=priorContacts(api,message.id);
    const unconfirmedWarning=message.targets.filter(t=>prior.has(t.id))
      .map(t=>({participantId:t.id,name:t.name || t.id,previousMessageId:prior.get(t.id),
        hint:"上次点名尚未签收，可用 room_history 按 messageId 查看。"}));
    return unconfirmedWarning.length ? {unconfirmedWarning} : {};
  } catch { return {}; }
}
