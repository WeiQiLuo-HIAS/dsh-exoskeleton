// Bound to the authenticated phone namespace supplied by the two transports.
// Keep the reservation small: public response text stays in the normal relay.
import { createHash, randomUUID } from "node:crypto";
import { isAbsolute, join, resolve } from "node:path";
import { mkdirSync, readFileSync, writeFileSync, lstatSync, renameSync, realpathSync, unlinkSync } from "node:fs";
import { dshEvidence } from "./dsh-delivery.mjs";
import { standaloneAg } from "./mobile-session-target.mjs";

const hash = v => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const plain = (s,n) => typeof s === "string" && !!s && s.length <= n && s.trim() === s && !/[\u0000-\u001f\u007f]/.test(s);
const hex = s=>typeof s === "string" && /^[a-f0-9]{64}$/.test(s);
const norm = dir => process.platform === "win32" ? resolve(dir).toLowerCase() : resolve(dir);
const validWs = dir => plain(dir,400) && isAbsolute(dir) && !dir.split(/[\\/]/).includes("..");
// A standalone Antigravity UUID has an explicitly empty project. Never turn
// the empty value into the daemon's current directory, even after a restart.
const workspace = (host, sid, dir) => validWs(dir) ? norm(dir) :
  standaloneAg(host,sid,dir) ? "" : null;

// Only verified project references and material receipts belong in the
// reservation. The relay already stores the text and the actual reply.
export function mobileDelegateFields(value) {
  if (value === undefined) return;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fields = {};
  for (const key of ["refMessageId", "refVersionId", "uploadId"]) {
    if (value[key] === undefined) continue;
    if (!plain(value[key],120)) return null;
    fields[key] = value[key];
  }
  if (fields.refVersionId && !fields.refMessageId) return null;
  if (fields.uploadId || value.attachmentsAccepted != null || value.acceptedAttachmentCount != null) {
    if (!fields.uploadId || value.attachmentsAccepted !== true || !Number.isSafeInteger(value.acceptedAttachmentCount) ||
        value.acceptedAttachmentCount < 1 || value.acceptedAttachmentCount > 8) return null;
    fields.attachmentsAccepted = true;
    fields.acceptedAttachmentCount = value.acceptedAttachmentCount;
  }
  return Object.keys(fields).length ? fields : null;
}

const fail = (status,reason,error) => ({ok:false,status,reason,error});
const invalid = ()=>fail(400,"invalid_target","请从原手机选择原项目和原会话，保留本次请求号。");
const missing = ()=>fail(404,"not_found","在该设备和原会话没有核对到这条投递。不会自动重发。");
const uncertain = ()=>fail(503,"unconfirmed","尚未确认本次投递的结果，请按原号查收，不要重发。");
const conflict = ()=>fail(409,"request_conflict","这个编号已用于不同的消息、方式或目标。请查原投递。");
const selectionFailure = reason => ({
  ...fail(409,reason,reason==="selection_mismatch" ?
    "原会话的型号或供应商与选择不符，未更改设置或发送。" :
    "当前无法按指定型号和供应商投递到原会话，未发送。"),
  state:"failed",promptSent:false,completed:false,readConfirmed:false,
});
// Rebuild from the verified fields. A model shown on a selected conversation
// does not supply a per-task model, effort, or host execution receipt.
export function mobileDshEvidence(e) {
  const choice=e?.selection;
  if (choice?.verified!==true || choice.scope!=="existing" || !plain(choice.model,100) || !plain(choice.provider,80) ||
      (!e.requestedModel && !e.requestedProvider) ||
      (e.requestedModel!=null && e.requestedModel!==choice.model) ||
      (e.requestedProvider!=null && e.requestedProvider!==choice.provider)) return;
  return dshEvidence(e.requestedModel,e.requestedProvider,choice);
}
const receipt = (r,caller) => {
  const {hostId,sessionId,workspaceDir = "",requestId} = caller;
  const base = {hostId,sessionId,conversationId:sessionId,targetHostId:hostId,targetSessionId:sessionId,
    workspaceDir,requestId,receiptSupported:true,deliveryId:r.deliveryId};
  const signed = !!(["acknowledged","in_progress","done"].includes(r.ackStatus) &&
    Number.isFinite(Date.parse(r.ackedAt)) && (!r.createdAt || Date.parse(r.ackedAt)>=Date.parse(r.createdAt)) && r.ackEvidence?.trim() && r.ackedBy === hostId && r.ackedSessionId === sessionId &&
    (!r.deliveredToSessionId || r.deliveredToSessionId === sessionId));
  const direct = !!(hostId === "dsh" && r.mobileDirect === true && r.transportStatus === "sent_live");
  const execution = hostId==="dsh" && r.transportStatus==="sent_live" && mobileDshEvidence(r.execution);
  const reply = (direct || (signed && r.mobileReply?.id)) && typeof r.reply === "string" ? r.reply.trim() : "";
  const status = r.deliveryStatus;
  const state = reply ? "replied" : signed ? (["done","in_progress"].includes(r.ackStatus) ? r.ackStatus : "acknowledged") :
    hostId==="antigravity" && r.wake?.state==="accepted" && !r.pulledAt ? "accepted" :
    r.deliveredAt || r.pulledAt || status === "sent_live" ? "delivered" :
    r.wake?.state === "accepted" ? "accepted" : status?.startsWith("queued_") ? "queued" : "unknown";
  const wake = r.wake && {state:r.wake.state,reason:r.wake.reason,...(r.wake.detail?{detail:r.wake.detail}:{})};
  return {ok:true,...base,deliveryStatus:status,state,completed:state==="replied",readConfirmed:signed,
    ...(execution ? {execution} : {}),
    queued:!!(status?.startsWith("queued_") && !signed && !reply),partial:false,
    ackStatus:signed ? r.ackStatus : "unacked",...(signed ? {ackedAt:r.ackedAt,
      autoRead:r.autoRead===true || (r.autoRead!==false && r.ackEvidence==="已送入对话上下文自动已读")} : {}),
    ...(wake ? {wake} : {}),...(reply ? {reply} : {}),...(r.mobileReply?.id ? {replyDeliveryId:r.mobileReply.id} : {})};
};

function storage(home) {
  const dir = join(home,"tape","mobile-turn-ids");
  function path(key,create=false) {
    if (!hex(key)) throw Error("invalid turn");
    if (create) mkdirSync(dir,{recursive:true,mode:0o700});
    if (!lstatSync(dir).isDirectory() || norm(realpathSync.native(dir))!==norm(dir)) throw Error("invalid store");
    return join(dir,key+".json");
  }
  return {
    get(key) {
      try {
        const name = path(key), stat=lstatSync(name);
        if (!stat.isFile() || stat.nlink!==1 || stat.size>4096) throw Error("invalid reservation");
        const row=JSON.parse(readFileSync(name,"utf8"));
        if (row.v!==1 || row.token!==key || !hex(row.fp) || !hex(row.target) || !plain(row.id,100) ||
            !["reserved","sent","failed","unknown"].includes(row.status)) throw Error("invalid reservation");
        if (row.delegateReceipt !== undefined) {
          row.delegateReceipt = mobileDelegateFields(row.delegateReceipt);
          if (!row.delegateReceipt) throw Error("invalid delegation receipt");
        }
        return row;
      } catch(e) { if(e.code==="ENOENT") return null; throw e; }
    },
    reserve(row) {
      writeFileSync(path(row.token,true),JSON.stringify(row),{flag:"wx",mode:0o600});
    },
    finish(row,status) {
      const file=path(row.token), tmp=file+"."+randomUUID()+".tmp";
      writeFileSync(tmp,JSON.stringify({...row,status}),{flag:"wx",mode:0o600});
      try { renameSync(tmp,file); } catch(e) { try {unlinkSync(tmp);} catch {} throw e; }
    }
  };
}
function identity({hostId,sessionId,workspaceDir,requestId,deviceId}) {
  const dir = workspace(hostId, sessionId, workspaceDir);
  if (!["antigravity","dsh"].includes(hostId) || !plain(sessionId,120) || /^(ws:|strm_)/i.test(sessionId) ||
      dir === null || !plain(requestId,120) || !plain(deviceId,256)) return null;
  return {token:hash(["paired-turn-v1",deviceId,requestId]),target:hash([hostId,sessionId,dir])};
}

export function createMobileTurns({exoHome, records, dispatch, save, permitted}) {
  const db=storage(exoHome);
  const busy=new Map();
  function readMobile(input={}) {
    const id=identity(input);
    if (!id || input.deliveryId != null && input.deliveryId!=="" && !plain(input.deliveryId,100)) return invalid();
    let row;
    try { row=db.get(id.token); } catch { return uncertain(); }
    if (!row || row.target!==id.target || input.deliveryId && input.deliveryId!==row.id) return missing();
    const live=records().find(r=>r.deliveryId===row.id && r.mobileTurn===row.token);
    if (!live) {
      if (row.status==="failed" && input.hostId==="dsh" && ["selection_mismatch","selection_unsupported"].includes(row.selectionReason))
        return selectionFailure(row.selectionReason);
      if (row.status==="failed" || row.status==="sent") return fail(409,row.status==="failed"?"not_sent":"expired_receipt",
        row.status==="failed"?"本次投递未获接受，请核对原项目及会话。":"原回执已超出近期记录范围，请回看原会话。不会重新投递。");
      return uncertain();
    }
    if (live.targetHostId!==input.hostId || live.targetSessionId!==input.sessionId || live.fromHost!=="shellmind" ||
        workspace(live.targetHostId,live.targetSessionId,live.workspaceDir)!==workspace(input.hostId,input.sessionId,input.workspaceDir) ||
        (live.idempotencyKey && live.idempotencyKey!=="phone-"+row.token) ||
        (row.delegateReceipt?.refVersionId && live.artifactVersion!==row.delegateReceipt.refVersionId) ||
        !plain(live.deliveryStatus,64) || live.deliveryStatus.startsWith("created_")) return missing();
    const result=receipt(live,input);
    if (row.delegateReceipt) result.delegateReceipt=row.delegateReceipt;
    return result;
  }

  async function sendMobile(body={},deviceId) {
    const hostId=body.targetHostId,sessionId=body.sessionId,requestId=body.idempotencyKey ?? body.requestId;
    const {workspaceDir,model,provider}=body;
    const input={hostId,sessionId,workspaceDir,deviceId,requestId},id=identity(input);
    if (!id || body.mode!=="existing" || (body.requestId && body.requestId!==requestId) ||
        (body.conversationId && body.conversationId!==sessionId) || (body.targetSessionId && body.targetSessionId!==sessionId) ||
        (body.hostId && body.hostId!==hostId) || (
          typeof body.message!=="string" || !body.message.trim() || body.message.length>100000 || body.message.includes("\0"))) return invalid();
    const text=body.message.trim(), queueOnly=body.queueOnly===true, activate=!queueOnly && body.autoActivateIdle!==false;
    const delegateReceipt=mobileDelegateFields(body.delegateReceipt);
    if (delegateReceipt===null) return invalid();
    // Do not change the fingerprint of an existing ordinary mobile chat.
    const fp=hash([id.target,text,queueOnly,activate,model||"",provider||"",...(delegateReceipt?[delegateReceipt]:[])]);
    const current=busy.get(id.token);
    if (current) {
      if (current.fp!==fp) return conflict();
      await current.job;
      return {...readMobile(input),idempotent:true};
    }
    let prior;
    try { prior=db.get(id.token); } catch { return uncertain(); }
    if (prior) return prior.fp===fp ? {...readMobile(input),idempotent:true} : conflict();
    // Older transports did not persist a verified namespace with the delivery.
    // Never resend an ambiguous legacy request under a new namespace.
    if (records().some(d=>!d.mobileTurn && d.idempotencyKey===requestId && /^shellmind(?::|$)/.test(d.fromHost))) return conflict();
    if (permitted && !permitted()) return fail(403,"paused","电脑已暂停接收发信操作，未发送。");
    const row={v:1,...id,id:"SD-"+Date.now().toString(36)+"-"+randomUUID().replaceAll("-","").slice(0,12),
      fp,status:"reserved",at:Date.now(),...(delegateReceipt?{delegateReceipt}:{})};
    try { db.reserve(row); } catch { return uncertain(); }
    const payload={targetHostId:hostId,sessionId,workspaceDir,mode:"existing",message:text,
      waitForReply:true,autoActivateIdle:activate,queueOnly,fromHost:"shellmind",
      ...(delegateReceipt?.refVersionId?{artifactVersion:delegateReceipt.refVersionId}:{}),
      ...(model?{model}:{}),...(provider?{provider}:{}),timeoutMs:body.timeoutMs,
      idempotencyKey:"phone-"+id.token};
    const job=Promise.resolve().then(async()=>{
      try {
        const result=await dispatch(payload,row);
        if (result?.ok!==true) {
          const rejected = result?.promptSent===false && result.targetHostId==="dsh" &&
            result.deliveryId===row.id && result.deliveryStatus==="selection_rejected";
          const unsupported = ["selection_unsupported","selection_queue_conflict"].includes(result?.reason) &&
            [400,422].includes(result.status) && !result.deliveryId;
          if (hostId==="dsh" && (model || provider) && (rejected || unsupported)) {
            // Preserve just the bounded reason for a subsequent same-phone lookup.
            const selectionReason = result.reason==="selection_mismatch" ? result.reason : "selection_unsupported";
            db.finish({...row,selectionReason},"failed");
            return selectionFailure(selectionReason);
          }
          const definite=result?.blocked || result?.status===403 || result?.reason==="missing_message" ||
            result?.reason==="inbox_unavailable" || result?.reason==="target_mismatch";
          db.finish(row,definite?"failed":"unknown");
          if (!definite) return uncertain();
          return fail(result.status>=400?result.status:409,"not_sent","电脑未获准向所选目标发送。请查原项目。");
        }
        if (result.deliveryId!==row.id || result.targetSessionId!==sessionId ||
            result.targetHostId!==hostId) return uncertain();
        db.finish(row,"sent");
        return {...readMobile(input),idempotent:false};
      } catch { return uncertain(); }
    });
    busy.set(id.token,{fp,job});
    try { return await job; } finally { busy.delete(id.token); }
  }

  function replyMobile(rec,{actor,sessionId,workspaceDir,requestId,message,wake}) {
    const dir=workspace(actor,sessionId,workspaceDir);
    if (!hex(rec.mobileTurn) || rec.fromHost!=="shellmind" || dir===null ||
        dir!==workspace(rec.targetHostId,rec.targetSessionId,rec.workspaceDir) || !["dsh","antigravity"].includes(actor) ||
        !plain(sessionId,120) || rec.targetSessionId!==sessionId || rec.targetHostId!==actor || rec.ackedBy!==actor ||
        rec.ackedSessionId!==sessionId || !rec.ackedAt || !rec.ackEvidence?.trim() ||
        rec.deliveredToSessionId && rec.deliveredToSessionId!==sessionId || rec.mobileDirect) {
      return fail(403,"not_recipient","仅原收件会话本人在签收后可以回复这条手机消息。");
    }
    if (wake!=="queue" || typeof requestId!=="string" || !/^[a-zA-Z0-9._-]{1,100}$/.test(requestId) ||
        typeof message!=="string" || !message.trim() || message.length>8000 || message.includes("\0"))
      return fail(400,"invalid_reply","手机回信请保留默认排队，提供稳定请求号和不超过 8000 字的正文。");
    let row;
    try { row=db.get(rec.mobileTurn); } catch { return uncertain(); }
    if (row?.id!==rec.deliveryId || row?.target!==hash([actor,sessionId,dir])) return missing();
    const body=message.trim(),fingerprint=hash([requestId,body]), prior=rec.mobileReply;
    if (prior && (prior.fp!==fingerprint || body!==rec.reply)) return conflict();
    if (!prior) {
      if (rec.reply || permitted && !permitted()) return fail(409,"reply_unavailable","原信已有答复或电脑暂停了发送。");
      const reply={id:"MR-"+randomUUID(),fp:fingerprint,at:new Date().toISOString()};
      rec.mobileReply=reply;
      rec.reply=body;
      try { save(); } catch {
        delete rec.reply;delete rec.mobileReply;
        return uncertain();
      }
    }
    return {ok:true,deliveryId:rec.mobileReply.id,replyTo:rec.deliveryId,deliveryStatus:"available_on_phone_refresh",
      channel:"paired_mobile",wake:{state:"not_requested",mode:"queue"},replay:!!prior,readConfirmed:false};
  }
  return {sendMobile,readMobile,replyMobile};
}
