/** Shared private-turn boundary. Queries never call a host or enumerate sessions. */
import { createHash } from "node:crypto";
import { mobileReceipt, resolveMobileTarget, sameProject, standaloneAg } from "./mobile-session-target.mjs";
import { mobileDshEvidence } from "./mobile-turns.mjs";

const turnHosts = new Set(["antigravity", "dsh"]);
const states = new Set(["queued","accepted","delivered","acknowledged","in_progress","done","replied","failed","unknown"]);
const fail = (status,reason,error) => ({ok:false,status,reason,error,completed:false,queued:false});
const value = v => typeof v === "string" ? v.trim() : "";
const id = v => value(v) && v === value(v) && v.length <= 120 && !/[\x00-\x1f\x7f]/.test(v);
export const supportsMobileTurns = (relay,hostId) => turnHosts.has(hostId) &&
  typeof relay?.sendMobile === "function" && typeof relay?.readMobile === "function";

// Scope separates installations using the same pairing. It never authenticates
// a request, and is never placed in a relay payload, response or diagnostic.
export function mobileTurnIdentity(phone, encrypted, hostId, scope) {
  if (scope === undefined) return {ok:true,deviceId:phone?.deviceId || "",scoped:false};
  if (!phone?.deviceId || encrypted !== true)
    return fail(403,"pair_required","请通过已配对的加密通道查收或发送。");
  if (!turnHosts.has(hostId) || typeof scope !== "string" || !/^[a-f0-9]{64}$/.test(scope))
    return fail(400,"invalid_receipt_scope","本机查收标识无效，请刷新原会话。");
  return {ok:true,scoped:true,deviceId:"mobile:"+createHash("sha256")
    .update(JSON.stringify([phone.deviceId,scope])).digest("hex")};
}

export const unavailableTurn = () => fail(409,"receipt_unsupported","当前中枢不支持按号查收，请查看原会话历史。");
const mismatch = () => fail(502,"target_receipt_mismatch","回执与所选项目、会话或请求号不一致，请按原号复查。");

// Do not pass device identifiers or the caller's request numbers through to
// native readers. Only the relay projection needs a lazy local ownership check.
export function historyTurnReader(read,relay,identity,requestIds) {
  if (requestIds===undefined) return {ok:true,read};
  if (!identity.scoped || !Array.isArray(requestIds) || requestIds.length>20 || !requestIds.every(id))
    return fail(400,"invalid_history_requests","请用已配对设备核对本会话至多 20 条原请求号。");
  if (typeof read!=="function" || !requestIds.length) return {ok:true,read};
  const ids=[...new Set(requestIds)];
  return {ok:true,read:target=>read({...target,verifiedMobileDeliveries:async()=>{
    const verified=new Set();
    for (const requestId of ids) {
      const r=await readMobileTurn(relay,identity.deviceId,{...target,requestId});
      if (r.ok && r.deliveryId) verified.add(r.deliveryId);
    }
    return verified;
  }})};
}

function publicTurn(r,target,requestId,deliveryId,legacyHint) {
  const {hostId,sessionId,workspaceDir} = target;
  const identity = {hostId,sessionId,conversationId:sessionId,workspaceDir,requestId,receiptSupported:true};
  const invalid = () => ({...identity,...mismatch(),state:"unknown"});
  if (!r || typeof r !== "object") return invalid();
  if (r.ok !== true && !r.deliveryId) {
    return {...identity,...fail(Number.isInteger(r.status) && r.status>=400 && r.status<600?r.status:409,
      value(r.reason)||"receipt_unknown",value(r.error)||"尚未查到本次投递，请稍后按原号复查。"),
      state:r.state==="failed" || r.reason==="not_sent" ? "failed":"unknown",
      ...(r.state==="failed" && r.promptSent===false ? {promptSent:false,readConfirmed:false} : {})};
  }
  if ((r.hostId || r.targetHostId)!==hostId || (r.sessionId || r.targetSessionId)!==sessionId ||
      (r.targetHostId && r.targetHostId!==hostId) || (r.targetSessionId && r.targetSessionId!==sessionId) ||
      (r.conversationId && r.conversationId!==sessionId) || r.requestId!==requestId ||
      !id(r.deliveryId) || (deliveryId && r.deliveryId!==deliveryId) || !value(r.deliveryStatus) ||
      r.deliveryStatus.startsWith("created_") || !(sameProject(workspaceDir,r.workspaceDir || r.delivery?.workspaceDir) ||
      (standaloneAg(hostId,sessionId,workspaceDir) && standaloneAg(hostId,sessionId,r.workspaceDir) &&
       standaloneAg(hostId,sessionId,r.delivery?.workspaceDir))) ||
      (r.delivery?.workspaceDir && !sameProject(workspaceDir,r.delivery.workspaceDir)) || !states.has(r.state)) return invalid();
  const completed = r.ok===true && r.state==="replied" && r.completed===true && !!value(r.reply);
  if (r.state==="replied" && !completed) return invalid();
  // Legacy clients display a queue explanation in reply. Never expose a
  // private delivery object or turn a host summary into a formal answer.
  const execution=hostId==="dsh" ? mobileDshEvidence(r.execution) : undefined;
  const { detail,reply:hint } = mobileReceipt({...r,execution,reply:"",message:""});
  if (completed) delete detail.note;
  const queued = !completed && (typeof r.queued==="boolean" ? r.queued : r.state==="queued");
  return {
    ...identity, ...detail, ok:r.ok===true, state:r.state, queued, completed, partial:false,
    readConfirmed:r.readConfirmed===true,
    ...(r.readConfirmed && value(r.ackedAt) ? {ackedAt:r.ackedAt,autoRead:r.autoRead===true} : {}),
    ...(completed && id(r.replyDeliveryId) ? {replyDeliveryId:r.replyDeliveryId} : {}),
    ...(typeof r.idempotent==="boolean" ? {idempotent:r.idempotent} : {}),
    ...(completed ? {reply:r.reply} : legacyHint && queued && hint ? {reply:hint} : {}),
    ...(r.replay===true ? {replay:true} : {}),
    ...(r.ok===false ? {status:Number.isInteger(r.status) && r.status>=400 && r.status<600?r.status:409,
      error:value(r.error)||"本次投递未确认，请按原号查收。"} : {}),
  };
}

export async function readMobileTurn(relay,deviceId,input) {
  if (!deviceId) return fail(403,"pair_required","请使用已配对的手机查收。");
  if (!supportsMobileTurns(relay,input.hostId)) return unavailableTurn();
  const target=resolveMobileTarget(input);
  if (!target.ok) return target;
  const {hostId,sessionId,workspaceDir}=target;
  const {requestId,deliveryId}=input;
  if (!sessionId || (!workspaceDir && !standaloneAg(hostId,sessionId,workspaceDir)) || !id(requestId) ||
      (deliveryId!=null && deliveryId!=="" && !id(deliveryId)) ||
      (input.idempotencyKey!=null && input.idempotencyKey!==requestId) ||
      (input.text!=null && input.text!=="") || input.uploadId!=null ||
      (input.attachments!=null && (!Array.isArray(input.attachments)||input.attachments.length))) {
    return fail(400,"invalid_receipt_query","查收只需原项目、宿主、会话、请求号和已知的投递号。");
  }
  try {
    const row=await relay.readMobile({deviceId,hostId,sessionId,workspaceDir,requestId,...(deliveryId?{deliveryId}:{})});
    return publicTurn(row,target,requestId,deliveryId,false);
  } catch {
    return fail(503,"receipt_unavailable","暂时不能查收，请保留原请求号，未重新投递。");
  }
}

export async function sendMobileTurn(relay,deviceId,target,payload,{legacyHint=false,material}={}) {
  if (!deviceId) return fail(403,"pair_required","请使用已配对的手机投递。");
  if (!supportsMobileTurns(relay,target.hostId)) return unavailableTurn();
  const requestId=payload.idempotencyKey;
  if (!target.sessionId || (!target.workspaceDir && !standaloneAg(target.hostId,target.sessionId,target.workspaceDir)) || !id(requestId))
    return fail(400,"invalid_turn_target","请明确指定项目、原会话和请求编号。");
  try {
    const row=await relay.sendMobile(payload,deviceId);
    const result=publicTurn(row,target,requestId,null,legacyHint);
    return result.ok && material ? {...material.receipt,...result} : result;
  } catch {
    return {...fail(503,"delivery_unknown","本次投递结果未确认，请按原请求号查收，勿换号重发。"),
      hostId:target.hostId,sessionId:target.sessionId,conversationId:target.sessionId,workspaceDir:target.workspaceDir,
      requestId,state:"unknown",receiptSupported:true};
  }
}
