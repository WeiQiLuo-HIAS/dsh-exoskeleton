// Routing evidence for DSH is separate from model execution evidence.
import { isAbsolute } from "node:path";
import { requestedExecution, validateStreamSelection } from "./host-execution.mjs";

const text=(s,n)=>typeof s==="string" && s.length>0 && s.length<=n && s.trim()===s && !/[\0-\x1f\x7f]/.test(s);
const validId=s=>text(s,120) && /^[a-zA-Z0-9_.:@-]+$/.test(s) && !/^(?:ws:|strm_)/i.test(s);
const error=(reason,msg,status=400)=>({ok:false,status,reason,error:msg});

export function validateDshIntent(body,{targetSessionId,workspaceDir,idemKey}) {
  const selection=validateStreamSelection(body,{hostId:"dsh",sessionId:targetSessionId});
  if (selection) return selection;
  const supplied=v=>v!==undefined && v!==null && v!=="";
  const conflicts=(values,expected)=>values.some(v=>supplied(v) && v!==expected);
  if (conflicts([body.targetHostId,body.hostId],"dsh") ||
      conflicts([body.targetSessionId,body.sessionId,body.conversationId],targetSessionId) ||
      conflicts([body.workspaceDir,body.targetWorkspaceDir],workspaceDir) ||
      conflicts([body.idempotencyKey],idemKey) ||
      targetSessionId && !validId(targetSessionId) ||
      workspaceDir && (!text(workspaceDir,400) || !isAbsolute(workspaceDir)) ||
      body.mode && !["existing","new","auto"].includes(body.mode) ||
      [body.fromSessionId,body.projectId,body.fromHost,body.actor].some(v=>supplied(v) && !text(v,120)) ||
      [body.fromHost,body.actor].some(v=>supplied(v) && !text(v,80)))
    return error("invalid_target","请核对目标会话、项目、来源及编号，未截断或猜测。");
  if (body.provider && !targetSessionId && !body.model) return error("model_required","新建时请同时指定型号。");
  if (body.queueOnly && (body.model || body.provider))
    return error("selection_queue_conflict","仅排队无法保证选型，未转投。");
  return null;
}
export function dshEvidence(model,provider,selection) {
  return {...requestedExecution(model),requestedProvider:provider || null,
    ...(selection?{selection:{model:selection.model,provider:selection.provider,scope:selection.scope,verified:true}}:{}),
    note:selection ? "已核对当前会话的型号和供应商。实际推理所用型号与档位缺少本轮凭据。" :
      "尚未核实选型或实际推理结果。"};
}
export function confirmedDsh(d,{targetSessionId,workspaceDir,model,provider,deliveryId,normWs}) {
  const choice=d?.selection;
  return d?.ok===true && d.hostId==="dsh" && d.deliveryId===deliveryId && validId(d.sessionId) &&
    d.created===!targetSessionId && (!targetSessionId || d.sessionId===targetSessionId) &&
    (!d.targetSessionId || d.sessionId===d.targetSessionId) && (!d.conversationId || d.sessionId===d.conversationId) &&
    text(d.workspaceDir,400) && isAbsolute(d.workspaceDir) && (!workspaceDir || normWs(d.workspaceDir)===normWs(workspaceDir)) &&
    choice?.verified===true && choice.scope===(targetSessionId?"existing":"new") &&
    text(choice.model,100) && text(choice.provider,80) && (!model || model===choice.model) && (!provider || provider===choice.provider);
}
const reasons={
  session_mismatch:"请核对会话和项目，未发送。",
  selection_mismatch:"原会话当前型号或供应商无法与指定选择对应，未改设置、未发送。",
  model_unavailable:"当前目录找不到所选供应商与型号的精确组合，未新建。",
  ambiguous_model:"多家供应商提供同一型号，请同时指定供应商，未新建。",
  selection_unavailable:"宿主缺少选型接口，未创建。",
  selection_failed:"宿主选型失败，未投递正文。",
  selection_unconfirmed:"无法确认项目和选型，未投递正文。",
  sessions_unavailable:"无法核对原会话，未发送。",
  workspace_required:"需要明确的项目目录，未新建。",
  controller_changed:"宿主已切换，未发送。",
  session_controller_unavailable:"宿主没有就绪，未发送。",
};
export function dshAttempt(d) {
  return d?.targetHostId==="dsh" && ["selection_unconfirmed","selection_rejected","dsh_unconfirmed"].includes(d.deliveryStatus);
}
export function rejectDsh(pending,d) {
  if (d?.ok!==false || d.promptSent!==false || d.hostId!=="dsh" || d.deliveryId!==pending.deliveryId ||
      !Object.hasOwn(reasons,d.reason)) return;
  pending.deliveryStatus=pending.transportStatus="selection_rejected";
  pending.selectionReason=d.reason;
  if (d.created===true && validId(d.sessionId) && ["selection_failed","selection_unconfirmed"].includes(d.reason))
    pending.createdSessionId=d.sessionId;
}
export function dshFailure(pending,replay=true) {
  const stopped=pending.deliveryStatus==="selection_rejected";
  return {ok:false,status:409,reason:pending.selectionReason || (pending.deliveryStatus==="dsh_unconfirmed" ? "dsh_unconfirmed" : "selection_unconfirmed"),
    deliveryStatus:pending.deliveryStatus,deliveryId:pending.deliveryId,idempotent:replay,
    targetHostId:"dsh",execution:pending.execution,readConfirmed:false,
    ...(pending.createdSessionId?{createdSessionId:pending.createdSessionId}:{}),
    ...(stopped?{promptSent:false}:{}),
    error:stopped ? (reasons[pending.selectionReason] || "选型未完成，未投递正文。") +
      (pending.createdSessionId?" 已创建空会话 "+pending.createdSessionId+"，请查原会话，勿重复新建。":"") :
      "未核实本次投递结果，请保留原编号核对会话，未重投。"};
}
