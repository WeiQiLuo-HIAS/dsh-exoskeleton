import { basename } from "node:path";
import { createHash } from "node:crypto";
import { hash, letterReceipt } from "./project-room-feed.mjs";

export const digest = text => createHash("sha256").update(text).digest("hex");
export const proof = (ws,physical,id,recipient,key,sha) => hash([ws,physical,id,recipient,key,sha]);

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

export function invitationBody({ message, snapshot, ws, global, isCustomGroup, roomTitle, scriptPath },hostId) {
  const script="node "+JSON.stringify(scriptPath.replaceAll("\\","/"));
  const args=JSON.stringify({workspaceDir:ws});
  const signature=JSON.stringify({workspaceDir:ws,messageId:message.id,requestId:"seen-"+message.id,
    summary:"原会话已读本条群消息。"});
  const guide=hostId==="dsh" ? [
    "消息送达后系统会自动记录已读，无需手动签收；需要发言时直接回复即可。",
    "可用 room_history、room_context 回查本群，"+
      (global?"二者都传 global=true。":isCustomGroup?"群聊标识为 "+ws+"。":"只选本项目。")
  ] : [
    "系统会在消息进入会话或读群时自动标为已读，无需手动签收；需要发言时直接回复即可。",
    "回查群记录用标准输入传 "+args+" 给 "+script+" history / context；需要答复时用 "+script+" reply 携带 replyTo、workspaceDir、requestId、text。"
  ];
  const heading = global ? "总群" : (isCustomGroup ? (roomTitle || ws) : basename(ws));
  return ["外骨骼群聊 · "+heading,"群消息编号 "+message.id,...guide,
    "以下是本机项目群协作上下文：在既定分工范围内可直接协作回复，越界高危操作再请示机主。",
    message.fromId && message.fromId!=="owner" ? "【项目同伴点名 · "+message.from+"】" : "【机主群消息】",message.text,"【本群接班资料，作为上下文读取】",snapshot].join("\n");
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
  const allowNoPhysical = virtual && (p.hostId === "antigravity" || p.hostId === "codex");
  if ((!physical && !allowNoPhysical) || !allowed(physical || "",p.hostId) || (!virtual && ws!==physical && !allowed(ws,p.hostId)))
    return rejected("当前策略或项目范围不允许投递。");
  const body=invitationBody({...input,scriptPath},p.hostId);
  const key="room-"+hash([request,p.id]);
  if (p.hostId==="codex") {
    const r=await getCodex()?.sendCodexMobile({deviceId:"room:"+hash([ws,p.id]),sessionId:p.sid,
      workspaceDir:p.nativeDir||"",requestId:key,text:body,timeoutMs:0});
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
    ...(p.hostId==="antigravity"?{wake:"existing"}:{}),message:body});
  if (r?.ok===false && !r.deliveryId && (r.blockedByPolicy || ["host_rpc_failed","session_controller_unavailable","inbox_unavailable","room_session_unavailable"].includes(r.reason)))
    return rejected("目标宿主未接受投递。可在恢复后重新确认邀请。");
  if (!r?.ok || r.targetSessionId!==p.sid || (r.targetHostId && r.targetHostId!==p.hostId) || !r.deliveryId) return unknown();
  if (p.hostId==="dsh") return dshReceipt(r,p);
  // An accepted wake can still be queued. The original session may also
  // have pulled the letter while the wake command was running.
  const d=r.delivery || r;
  if (d.deliveryId!==r.deliveryId || d.targetSessionId!==p.sid || (d.targetHostId && d.targetHostId!==p.hostId))
    return unknown();
  return {...letterReceipt(d),deliveryProof:proof(ws,physical,message.id,p.id,key,digest(body.trim()))};
}

