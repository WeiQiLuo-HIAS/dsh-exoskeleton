import { check, connect, only, same, text, workspace } from "./runtime.mjs";
import { uuid } from "./assist-protocol.mjs";

// These are calls a participant may make from an existing Codex conversation.
// Never forward arbitrary client keys to the desktop's owner endpoint.
const send = "text detail replyTo attachments to mentionTargets autoReplyTarget keepWorking done needsHuman milestone threadId refMessageId refVersionId placement nextWork";
const fields = {
  help:"", projects:"", pending:"limit", context:"",
  history:"messageId cursor sentRequestId threadId participantsOnly",
  send, reply:send+" quiet index", ack:"messageId summary", status:"task scope etaMinutes etaText",
  doing:"task eta etaMinutes etaText scope", done:"replyTo text detail attachments quiet",
  pass:"messageId to note", discuss:"to topic detail quote attachments", ask:"replyTo text detail milestone",
  thread_view:"rootMessageId includeSubReplies title", thread_list:"",
  thread_include:"rootMessageId messageId note title", thread_exclude:"rootMessageId messageId",
  thread_mainline:"rootMessageId kind summary summaryMessageId title",
  claim_create:"kind targets messageId quote charStart charEnd attachmentId attachmentIndex fileName name sha256 url mime size region caption filePath version lineStart lineEnd excerpt topicKey label supersedesAnchorIds artifacts effectiveAt",
  claim_note:"anchorId type text sourceMessageId attachmentRef artifacts effectiveAt supersedesPrevious supersedesAnchorIds",
  claim_list:"kind topicKey messageId attachmentId sha256 filePath version",
  claim_cite:"consumerKind consumerId consumerLabel sectionKey anchorId citedAtNoteSeq citedAt effectiveContext",
  claim_affected:"anchorId consumerKind consumerId sectionKey", claim_ack:"citationId reviewedUpToSeq reviewNote",
  requirement_snapshot:"topicKey asOf",
};
export const roomActions=Object.keys(fields);
const read=new Set(["help","projects","pending","history","context","thread_view","thread_list","claim_list","claim_affected","requirement_snapshot"]);
export const roomWrites=action=>Object.hasOwn(fields,action) && !read.has(action);
export const roomFields=Object.fromEntries(Object.values(fields).join(" ").split(/\s+/).filter(Boolean).map(k=>[k,{}]));
const group=ws=>ws==="@all" || /^group-[a-z0-9]{4,32}$/.test(ws);
const scope=async ws=>group(ws)?ws:workspace(ws);
const equal=(a,b)=>same(a,b) || (group(a) && a===b);

function progress({task,eta,etaText,etaMinutes,scope,requestId}) {
  text(task,"task");
  check(eta===undefined || etaMinutes===undefined,"eta 和 etaMinutes 只需填一个。");
  if (typeof eta==="number") etaMinutes=eta;
  else if (eta!==undefined) etaText=text(eta,"eta",40);
  if (etaMinutes!==undefined) check(typeof etaMinutes==="number" && etaMinutes>0 && etaMinutes<=720,"etaMinutes 应为 0 到 720 之间的分钟数。");
  const duration=scope ?? (etaMinutes<=2?"short":etaMinutes>10?"long":"medium");
  check(["short","medium","long"].includes(duration),"doing 只用于报告进行中的工作。");
  return {task,etaMinutes,etaText,scope:duration,requestId};
}

// Once a pending item is selected a retry must not pick the next item.
const pinned=new Map();
async function pendingTarget(direct, sessionId, ws, {index=1,requestId}) {
  check(Number.isSafeInteger(index) && index>=1 && index<=100,"请按 pending 列表从 1 开始选择。");
  const key=JSON.stringify([sessionId,requestId]);
  if (pinned.has(key)) {
    const target=pinned.get(key);
    check(target.index===index && target.ws===ws,"这个原号已对应另一封来信。");
    return target;
  }
  const item=(await direct("pending",{limit:Math.max(20,index)})).items?.[index-1];
  check(item?.messageId && item.workspaceDir,"没有对应的待回复群消息。请用 pending 查看或指定 replyTo。");
  const target={index,ws,replyTo:item.messageId,room:await scope(item.workspaceDir)};
  check(!ws || equal(ws,target.room),"来信不属于当前群。");
  // Another call may have selected a letter while the inbox was loading.
  const selected=pinned.get(key);
  if (selected) {
    check(selected.index===index && selected.ws===ws,"这个原号已对应另一封来信。");
    return selected;
  }
  pinned.set(key,target);
  if (pinned.size>256) pinned.delete(pinned.keys().next().value);
  return target;
}

export async function roomCall({action,args,workspaceDir}, api, {projectCall,confirmRoomRoute,confirmSentOriginal}) {
  check(Object.hasOwn(fields,action),"未知群聊动作，请用 project-room 的 help。");
  only(args,(fields[action]+(roomWrites(action)?" requestId":"")).split(" ").filter(Boolean));
  if (action==="help") return {ok:true,
    guide:"原群回话用 reply 加 text，留群消息用 send 加 workspaceDir 和 text 或 attachments。to 按本群唯一名字点人。discuss 是群内公开讨论，私聊原话用 thought。按原号查本人消息用 history 加 sentRequestId。",
    actions:fields};
  const sessionId=process.env.CODEX_THREAD_ID?.trim();
  check(uuid(sessionId) && !process.env.ANTIGRAVITY_CONVERSATION_ID?.trim(),"请从发言的 Codex 原会话操作，不能代填身份。");
  let ws=workspaceDir!==undefined?await scope(workspaceDir):undefined;
  api??=await connect();
  const direct=async(verb,data)=>{
    const r=await api("/api/exoskeleton/project-room",{...data,action:verb,actor:"codex",sessionId,...(ws && {workspaceDir:ws})});
    check(r?.ok===true,r?.error || "群聊尚未确认本次操作。");
    check(!ws || !r.workspaceDir || equal(ws,r.workspaceDir),"群聊返回了另一工作区。");
    return r;
  };
  const run=async(verb,data)=>{
    const channel="room_"+verb;
    if (ws && !group(ws)) return (await projectCall(api,ws,channel,data,false)).room;
    await confirmRoomRoute(channel,data,()=>projectCall(api,undefined,"help",{},false));
    const result=await direct(verb,data);
    confirmSentOriginal(channel,data,{room:result});
    return result;
  };
  if (action==="projects" || action==="pending") return direct(action,args);
  if (action==="history" && args.messageId && !ws) return run("history",args);
  check(ws || (action==="reply" || (action==="pass" && args.messageId) ||
    (["done","ask","send"].includes(action) && args.replyTo)), "请指定群所在的 workspaceDir 或原消息。");
  if (["history","context","ack","status"].includes(action)) return run(action,args);
  if (action.startsWith("thread_") || action.startsWith("claim_") || action==="requirement_snapshot")
    return direct(action,args);
  if (action==="doing") return run("status",progress(args));
  let {index,quiet,requestId,...body}=args;
  if (quiet!==undefined) check(typeof quiet==="boolean","quiet 应为布尔值。");
  if (action==="reply" && !body.replyTo) {
    const target=await pendingTarget(direct,sessionId,ws,{index,requestId});
    ws=target.room;
    body.replyTo=target.replyTo;
  } else check(index===undefined,"replyTo 和 index 只能选一个。");
  if (action==="ask") body={...body,needsHuman:true,keepWorking:true,autoReplyTarget:false};
  if (action==="done") {
    if (!body.text?.trim() && !body.attachments?.length) {
      check(!body.detail,"有明细请同时写一句正文。");
      if (body.replyTo) {
        const h=await run("history",{messageId:body.replyTo});
        check(h.messages?.[0]?.id===body.replyTo,"请核对原群消息。");
        ws??=await scope(h.workspaceDir);
      }
      return run("status",{scope:"done",requestId});
    }
    body.done=true;
  }
  if (action==="discuss") {
    const {topic,quote,detail,to,attachments}=body;
    check(to,"请指定本群里的收件人。");
    body={to,text:[quote,text(topic,"topic")].filter(Boolean).join("\n"),...(detail!==undefined&&{detail}),
      ...(attachments!==undefined&&{attachments}),keepWorking:true};
  }
  if (action==="pass") {
    const {messageId,note,to}=body;
    text(messageId,"messageId",180);
    check(to,"请指定本群里的收件人。");
    const h=await run("history",{messageId}), message=h.messages?.[0];
    check(h.messages?.length===1 && message?.id===messageId,"没有找到对应的群消息。");
    ws??=await scope(h.workspaceDir);
    body={replyTo:messageId,to,text:note || "请接着看这条原话。",keepWorking:true,
      ...(message.attachments?.length && {attachments:message.attachments})};
  }
  const addressed=Object.hasOwn(body,"to") || Object.hasOwn(body,"mentionTargets");
  check(!(quiet && (addressed || body.autoReplyTarget)),"静默回复不能同时点人。");
  if (body.replyTo && !addressed) body.autoReplyTarget??=!quiet;
  if (action==="reply" && !body.done && !body.nextWork) body.keepWorking??=true;
  check(!(addressed && body.autoReplyTarget || body.to && body.mentionTargets),"请只选择一种收件方式。");
  check(ws!=="@all" || !addressed,"总群只允许按原话回复，不代机主广播。");
  return run("send",{...body,requestId});
}
