import { basename, join } from "node:path";
import { readFile } from "node:fs/promises";
import { checkLocalDaemonAccess, readJsonBody, sendJson, headerValue } from "./server-helpers.mjs";
import { createThoughtService } from "./thought-service.mjs";
import { createCodexThoughtHost } from "./thought-codex.mjs";
import { createAntigravityThoughtHost } from "./thought-antigravity.mjs";
import { hash, hostName, keyOf, validRoomAddress } from "./project-room-feed.mjs";
import { owner } from "./thought-topic.mjs";
import { invitationMessage, discussionInvitation } from "./thought-invitation.mjs";
import { chooseRecipient, clean, fingerprint, requireThat as check } from "./thought-store.mjs";

export const thoughtPath="/api/exoskeleton/thought";
export const thoughtHelp={
  discuss:"在原会话用 discuss，to 写同伴名、会话或多人列表。from 写起点的几字原话，省略则带上全部可见问答。后续问答继续入帖。",
  transcript:"回看原话。find 查改口，beforeSeq 往前找。tail:20 先看原题和近 20 楼。limit 按楼数、budgetChars 按原文字数分段，照回传的 next 续读。支持 afterSeq 与 throughSeq，不传读全帖。",
  reply:"用 reply 加 text 跟帖，追问另带 to。多帖用来信中的 postRef 或 topicId。",
  stop:"只停止原私聊共享用 stop_sharing，讨论和在途答复保留。stop 会停止整帖。",
  sharing:true,stopSharing:true,
  dialogue:"可以直接从已有私聊请人一起聊。给已有帖子补资料时仍可挑选个别问答。",
  conditionSeqs:true,materials:true,repeatMaterials:true,retryReport:true,preciseList:true,byDelivery:true,byPost:true,
  materialHelp:"从原群带 origin.roomId 和选中原件 attachments:[{messageId,url,name,sha256,index?,region?}]。index 从 0 起，含前面的文件。region 是相对原图的 x、y、width、height。新材料用上传结果。交出附件前先 preview，mode 支持 run、rethink、conclude、retry_report，确认后用同一动作和选项传 reviewRef。只补看新条件加 reviewSeq（原独立回答楼号），旧附件默认不重发。需要旧原件时从 previousMaterials 选取 repeatMaterials:[{seq,index}]，重新预览。只缺汇总用 retry_report。",
  purpose:"直接提问、邀请不同助手、独立复核和在同一帖给出结论。没有项目也能用。普通跟帖不会唤醒全部人。",
  create:"create 带 question，preset:'pair'、blindFirstRound:true、autoRun:true 可请两位分别想。自选用 participants:[{host,model,effort,perspective}]。models 查可用档位。",
  sessions:"从原群带 origin.roomId 和 participants:[{kind:'existing_session',hostId,participantId}]，用 reporterSeat 选其中的成员汇报。也可直接指定真实 sessionId 和 reporterSessionId。运行时定向通知。",
  read:"用 transcript 回看原话。read 传 topicId 取附件和进展。旧信只有投递号时用 locate 传 deliveryId 找回。post 传 text，可选 replySeq、anonymous、fact。查证用 verify(summary)，交回时 post 带 verificationId。",
  next:"run 邀请选中的参与者继续。rethink 只向独立席位展示原题、机主约束与明确事实。conclude 收束，或由受邀汇报者提交 summary、readUpToSeq。stop 暂停调用不删原话。写带 requestId，结果未知用 check 传原号。"
};
// Keep native session IDs inside the daemon. Unlike a display name, the
// opaque participant ID is derived from the exact host and native session.
// Always use fresh membership, including before a later notification.
export function createThoughtParticipantResolver({exoHome,group,relay,onlyRoom}) {
  // One roster/directory read per concurrent set of seats, no retained cache.
  const pending=new Map();
  const once=(key,read)=>{
    if(!pending.has(key))pending.set(key,Promise.resolve().then(read).finally(()=>pending.delete(key)));
    return pending.get(key);
  };
  return async({roomId,hostId,participantId,callerKey})=>{
    if(!roomId||!hostId||!participantId||(onlyRoom&&roomId!==onlyRoom))return;
    try {
      if(roomId.startsWith("group-")){
        const members=await once(roomId,async()=>{
          const registry=JSON.parse(await readFile(join(exoHome,"tape","rooms-registry.json"),"utf8"));
          const rooms=registry.customGroups.filter(g=>g.id===roomId&&!g.dissolved);
          return rooms.length===1?rooms[0].members:[];
        });
        const valid=m=>m?.status==="active"&&validRoomAddress(m.hostId,m.sid)&&m.id===keyOf(m.hostId,m.sid);
        if(callerKey!==owner&&!members.some(m=>valid(m)&&m.hostId+":"+m.sid===callerKey))return;
        const hits=members.filter(m=>m?.id===participantId);
        const m=hits[0];
        if(hits.length===1&&valid(m)&&m.hostId===hostId)
          return {hostId,sessionId:m.sid,label:m.name};
        return;
      }
      if(!group||!relay)return;
      const roster=await once("members:"+roomId,()=>group.run({action:"history",workspaceDir:roomId,participantsOnly:true}));
      if(!roster?.ok)return;
      const split=callerKey.indexOf(":");
      if(callerKey!==owner&&!roster.participants.some(p=>p.id===keyOf(callerKey.slice(0,split),callerKey.slice(split+1))))return;
      const member=roster.participants.find(p=>p.id===participantId&&p.hostId===hostId);
      if(!member)return;
      const directory=await once("host:"+hostId,()=>relay.listAllSessions({hostId,roomLookup:true}));
      const hits=directory.sessions.filter(s=>s.hostId===hostId&&validRoomAddress(hostId,s.sessionId)&&keyOf(hostId,s.sessionId)===participantId);
      if(hits.length===1)return {hostId,sessionId:hits[0].sessionId,label:member.name};
    } catch { /* Missing or unreadable roster is not permission to guess. */ }
  };
}
// Only look at membership. Looking up a colleague must not mark any messages
// read, publish the source conversation to a room or depend on its title.
export async function discussionRecipients(group, to, actor, sessionId) {
  const people=new Map(), self=keyOf(actor,sessionId);
  const requested=Array.isArray(to)?to:[to];
  let directory, incomplete=false;
  for(const target of requested) {
    if(typeof target!=="string"){
      const hostId=clean(target?.hostId,"同伴来源",80),sid=clean(target.sessionId,"同伴会话",180);
      const id=keyOf(hostId,sid);
      if(id!==self&&!people.has(id))people.set(id,{hostId,sessionId:sid,...(target.label?{label:target.label}:{})});
      continue;
    }
    const name=clean(target,"同伴名字").replace(/^@/,"").trim().toLowerCase();
    if(!directory) {
      const list=await group?.run({action:"projects",actor,sessionId});
      check(list?.ok&&Array.isArray(list.projects),"暂时没找到共同群，也可以直接请一位已知的同伴。","room_unavailable");
      directory=[];
      for(const room of list.projects) {
        const res=await group.run({action:"history",actor,sessionId,workspaceDir:room.workspaceDir,participantsOnly:true});
        if(!res?.ok||!res.participantsOnly||!Array.isArray(res.participants)){incomplete=true;continue;}
        for(const p of res.participants)if(p.id!==self&&!p.self)
          directory.push({id:p.id,name:p.name||p.hostId,hostId:p.hostId,roomId:room.workspaceDir,title:res.title||room.title});
      }
    }
    const unique=rows=>{
      const found=new Map();
      for(const item of rows)if(!found.has(item.id)||found.get(item.id).roomId==="@all")found.set(item.id,item);
      return [...found.values()];
    };
    const exact=directory.find(p=>p.id===name);
    const matches=exact?[exact]:unique(directory.filter(p=>p.name.toLowerCase()===name||
      p.hostId===name||hostName(p.hostId).toLowerCase()===name));
    if(!exact&&(matches.length!==1||incomplete)) {
      const options=(matches.length?matches:unique(directory)).map(p=>({label:p.name,roomTitle:p.title||"",to:p.id}));
      const why=incomplete?"有群的名单暂时读不到，请指定同伴。":matches.length?"有多位同名同伴。":"没有找到「"+target+"」。";
      chooseRecipient(why,options);
    }
    const p=matches[0];
    if(!people.has(p.id))people.set(p.id,{kind:"existing_session",hostId:p.hostId,participantId:p.id,roomId:p.roomId});
  }
  check(people.size,"请再选一位同伴。","missing_seats");
  return [...people.values()];
}

export function createThoughtRuntime({exoHome,thoughtTrial=false,safety,policy,relay,group,emit,capacity,hosts,deliver,readSessionHistory,
  resolveParticipant=createThoughtParticipantResolver({exoHome,group,relay})}) {
  const drivers=hosts||new Map([["codex",createCodexThoughtHost()],["antigravity",createAntigravityThoughtHost()]]);
  const service=createThoughtService({exoHome,thoughtTrial,hosts:drivers,emit,capacity,resolveParticipant,readSessionHistory,
    recipients:(to,actor,sid)=>discussionRecipients(group,to,actor,sid),
    lookupMessage:group&& (async({key,roomId,messageId})=>{
      const n=key.indexOf(":");
      const reply=await group.run({action:"history",workspaceDir:roomId,messageId,
        ...(key!==owner?{actor:key.slice(0,n),sessionId:key.slice(n+1)}:{})});
      return reply?.ok?reply.messages?.find(m=>m.id===messageId):undefined;
    }),
    allow(t,seat){
      const gate=safety?.checkExecutionAllowed({readOnly:false});
      if(gate?.allowed===false)return gate;
      return policy?.checkAction({project:t.workspaceDir?basename(t.workspaceDir):"",provider:seat?.host||"",model:seat?.model||""});
    },
    deliver:deliver||((relay||group)?async({topic,seat,action,requestId,postRef,notifyAll})=>{
      if(action==="return"&&!seat&&!(topic.origin?.hostId&&topic.origin?.sessionId)&&topic.origin?.roomId){
        if(!group)return {ok:false};
        const titlePart=topic.title?`「${topic.title}」`:"";
        const header=postRef?`【一起想想结论 · ${postRef}】${titlePart}`:`【一起想想结论】${titlePart}`;
        const unresolved=Array.isArray(topic.conclusion?.unresolvedItems)&&topic.conclusion.unresolvedItems.length
          ?"\n\n待核事项：\n"+topic.conclusion.unresolvedItems.map(item=>"- "+item).join("\n")
          :"";
        const rawText=`${header}\n${topic.conclusion.summary}${unresolved}`;
        const text=rawText.length>5950?rawText.slice(0,5949)+"…":rawText;
        let broadcastFields={};
        if(notifyAll===true){
          const rosterRes=await group.run({action:"history",workspaceDir:topic.origin.roomId,participantsOnly:true}).catch(()=>null);
          const ids=Array.isArray(rosterRes?.participants)?rosterRes.participants.map(p=>p?.id).filter(Boolean):[];
          if(ids.length)broadcastFields={broadcast:true,targets:ids};
        }
        const sendPayload={
          action:"send",
          workspaceDir:topic.origin.roomId,
          requestId:"thought-return-"+hash([topic.id,topic.conclusion.seq,requestId]),
          text,
          ...(topic.origin.messageId?{replyTo:topic.origin.messageId}:{}),
          ...broadcastFields,
        };
        let res=await group.run(sendPayload);
        if(!res?.ok&&sendPayload.replyTo&&/已有消息/.test(String(res?.error||""))){
          const {replyTo:_ignored,...withoutReply}=sendPayload;
          res=await group.run({
            ...withoutReply,
            requestId:"thought-return-plain-"+hash([topic.id,topic.conclusion.seq,requestId]),
          });
        }
        if(!res?.ok||!res?.message?.id)return {ok:false};
        return {ok:true,messageId:res.message.id,readConfirmed:false,deliveryPending:false};
      }
      if(!relay)return {ok:false};
      const host=seat?.host||topic.origin.hostId, sid=seat?.sessionId||topic.origin.sessionId;
      const note=action==="notify" && seat?.key ? discussionInvitation(topic,postRef,host)
        : invitationMessage(postRef,action==="return"?topic.conclusion.summary:undefined);
      const result=await relay.sendToSession({targetHostId:host,targetSessionId:sid,
        ...(topic.workspaceDir?{workspaceDir:topic.workspaceDir}:{}),fromHost:"project-room",mode:"existing",
        idempotencyKey:"thought-"+hash([topic.id,host,sid,action,requestId]),...(host==="antigravity"?{wake:"existing"}:{}),
        title:"一起想想",message:note});
      const d=result?.delivery||result;
      if(!result?.ok||d?.targetSessionId!==sid||d.targetHostId!==host||!d.deliveryId)return {ok:false};
      if(["unconfirmed","failed"].includes(d.deliveryStatus))return {ok:false};
      return {ok:true,deliveryId:d.deliveryId,readConfirmed:d.readConfirmed===true||result.readConfirmed===true,
        ...(action==="notify"&&topic.discussion?{invitationHash:fingerprint(note.replace(/\r\n/g,"\n").trim())}:{}),
        deliveryPending:!!(d.queued||result.queued||d.deliveryPending||result.deliveryPending||d.deliveryStatus?.startsWith("queued"))};
    }:undefined)});
  safety?.registerAbortHook?.("thought",()=>service.stopAll());
  return service;
}
export async function invokeThought(service,input,identity) {
  if(input?.action==="help")return {ok:true,...thoughtHelp};
  if(!service)return {ok:false,error:"本机议题服务尚未启动。",httpStatus:503};
  if(!input||typeof input!=="object"||Array.isArray(input))return {ok:false,httpStatus:400,error:"请提供议题操作。"};
  const {actor,sessionId,...data}=input;
  const caller=identity||((actor||sessionId)?{hostId:actor,sessionId}:{});
  if((caller.hostId||caller.sessionId)&&(!caller.hostId||!caller.sessionId))
    return {ok:false,httpStatus:403,error:"请从原会话打开议题。"};
  if(data.attachment!==undefined){
    if(data.attachments!==undefined)return {ok:false,httpStatus:400,error:"请只传一份附件列表。"};
    data.attachments=[data.attachment];delete data.attachment;
  }
  if(data.action==="reply")data.action="post";
  if(data.action==="stop" && data.scope!==undefined) {
    if(data.scope!=="sharing")return {ok:false,httpStatus:400,errorCode:"unknown_stop_scope",error:"仅停止共享请指定 sharing。"};
    data.action="stop_sharing";
  }
  if(data.action==="create"||data.action==="discuss") {
    const {clientKind,roomId,messageId,versionId}=data.origin||{};
    data.origin={clientKind,roomId,messageId,versionId,
      ...(caller.sessionId?{clientKind:"agent_tool",hostId:caller.hostId,sessionId:caller.sessionId}:{})};
  }
  return service.run(data,caller);
}
export function mountThoughtRoutes(webServer,service) {
  return webServer.register({kind:"exact",path:thoughtPath,auth:"anonymous",async handler(req,res){
    res.setHeader("Cache-Control","no-store");
    const gate=checkLocalDaemonAccess(req);
    if(!gate.ok)return sendJson(res,gate.status,{ok:false,error:gate.error});
    if(req.method!=="POST")return sendJson(res,405,{ok:false,error:"请使用 POST。"});
    if(!/^application\/json(?:\s*;|$)/i.test(headerValue(req,"content-type")||""))
      return sendJson(res,415,{ok:false,error:"请发送 JSON 议题请求。"});
    let input;
    try{input=await readJsonBody(req);}catch{return sendJson(res,400,{ok:false,error:"无法读取本次操作。"});}
    if((headerValue(req,"origin")||headerValue(req,"sec-fetch-site")||headerValue(req,"x-exo-via")) &&
      (input?.actor!==undefined||input?.sessionId!==undefined))
      return sendJson(res,403,{ok:false,error:"只能由原会话提供自己的身份。"});
    const result=await invokeThought(service,input);
    return sendJson(res,result.ok?200:result.httpStatus||400,result);
  }});
}
