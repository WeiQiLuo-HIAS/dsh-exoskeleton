// A topic has one durable transcript. Only project() builds client-visible
// floors. The private seat directory and unreleased first answers stay here.
import { randomInt } from "node:crypto";
import { uid, now, clean, fingerprint, requireThat as check } from "./thought-store.mjs";
import { reportContinuation } from "./thought-continuation.mjs";

export const owner="human";
export const isManager=(t,key)=>key===owner||t.creator===key;
export const canRead=(t,key)=>!!t && (isManager(t,key)||t.seats.some(s=>s.key===key));
export const presenter=(t,key)=>t.seats.find(s=>s.key===key);
export const running=t=>!!t.job;
export const sealedRound=t=>t.blind&&!t.opened;
export const requestRef=(key,rid)=>fingerprint([key,rid]);
export function returnTargetKindOf(origin) {
  if(!origin||typeof origin!=="object")return "";
  if(origin.hostId&&origin.sessionId)return "session";
  if(origin.roomId)return "room";
  return "";
}
const number=(n,def)=>n==null?def:Number.isSafeInteger(n)&&n>0?n:0;

// Only published floor bodies are eligible. Sealed answers, notes, profiles,
// earlier model drafts and conclusions never enter a fresh review.
export function rethinkBasis(t) {
  const inputSeqs=[1], optionalSeqs=[];
  for(const p of t.posts) {
    if(p.kind==="fact"||p.kind==="direction")inputSeqs.push(p.seq);
    if(p.kind==="post"||p.kind==="evidence")optionalSeqs.push(p.seq);
  }
  return {inputSeqs,optionalSeqs};
}

export function selectedPair(models) {
  const viable=models.filter(r=>r.host&&r.model);
  const pairs=[];
  for(const host of new Set(viable.map(r=>r.host))) {
    const choices=viable.filter(r=>r.host===host);
    pairs.push(choices.find(r=>r.isDefault)||choices.find(r=>r.effort==="medium")||choices[0]);
  }
  if(pairs.length===1) {
    const other=viable.find(r=>r.model!==pairs[0].model);
    if(other)pairs.push(other);
  }
  check(pairs.length>=2,"暂时没有两种可用模型。可以先只发帖，或手动挑选参与者。","not_enough_models",409);
  return pairs.slice(0,2).map(({host,model,effort})=>({host,model,effort}));
}
export async function roster(input,roomId,callerKey,resolveParticipant) {
  const items=input.participants??input.seats;
  check(items==null||Array.isArray(items),"参与者需要按列表给出。");
  if(!items?.some(item=>item?.participantId))return items;
  check(resolveParticipant,"请从原群选择参与者，或使用已知原会话。","room_unavailable",409);
  return Promise.all(items.map(async item=>{
    if(!item?.participantId)return item;
    check(!item.sessionId&&!item.model,"请选择群成员或指定原会话其中一种。");
    const participantId=clean(item.participantId,"群成员",180);
    const hostId=clean(item.hostId||item.host,"参与端",80);
    // Two colleagues may know the caller from different rooms. The roster
    // identifies them, it never makes either room the destination.
    const via=input.action==="discuss"&&item.roomId ? clean(item.roomId,"共同群",2048) : roomId;
    check(via,"请从原群选择参与者，或使用已知原会话。","room_unavailable",409);
    const member=await resolveParticipant({roomId:via,hostId,participantId,callerKey});
    check(member?.hostId===hostId&&member.sessionId,"没有在原群核对到该成员，未改投其他人。","member_not_found",409);
    return {kind:"existing_session",hostId,participantId,sessionId:member.sessionId,label:member.label,
      ...(input.action==="discuss"?{roomId:via}:{})};
  }));
}

export function makeTopic(id,input,key) {
  const question=clean(input.question||(input.attachments?.length?"请看这份材料。":""),"问题",24000);
  const origin=input.origin||{}, budget=input.budget||{};
  const t={id,question,creator:key,title:input.title?clean(input.title,"标题",180):question.split("\n")[0].slice(0,60),
    createdAt:now(),state:"open",posts:[],seats:[],aliases:{},pendingVerifications:[],runs:[],
    origin:Object.fromEntries(["clientKind","hostId","sessionId","roomId","messageId","versionId"].filter(k=>origin[k])
        .map(k=>[k,clean(origin[k],"来源",k==="roomId"?2048:300)])),
    workspaceDir:input.workspaceDir?clean(input.workspaceDir,"工作目录",2048):"",
    anonymous:input.anonymous===true,blind:Boolean(input.blindFirstRound??input.blind),revealed:false,
    redlines:input.redlines?clean(input.redlines,"约束",5000):"",
    budget:{maxCalls:number(budget.maxCalls,48),maxRounds:number(budget.maxRounds,10),
      timeoutSec:number(budget.timeoutSec,300)},calls:0,rounds:0};
  check(t.budget.maxCalls&&t.budget.maxRounds&&t.budget.timeoutSec&&t.budget.timeoutSec<=86400,
    "请用正整数填写轮数、调用次数与时限，单次时限最长一天。");
  addSeats(t,input.seats??input.participants??[]);
  append(t,{text:question,kind:"question",alias:"楼主",anonymous:t.anonymous,
    ...(input.attachments?.length?{attachments:input.attachments}:{})});
  return t;
}
export function aliasFor(t,key) {
  if(!Object.hasOwn(t.aliases,key)) {
    let a;
    do {a="同伴 "+randomInt(100,10000);} while(Object.values(t.aliases).includes(a));
    t.aliases[key]=a;
  }
  return t.aliases[key];
}
export function addSeats(t,items) {
  check(Array.isArray(items),"参与者需要按列表给出。");
  check(items.length+t.seats.length<=128,"单帖最多同时登记 128 位参与者。");
  for(const item of items) {
    const host=clean(item?.hostId||item?.host,"参与端",80);
    const existing=item.kind==="existing_session"||!!item.sessionId;
    const sessionId=existing?clean(item.sessionId,"受邀原会话",180):"";
    const key=existing?host+":"+sessionId:undefined;
    if(existing&&t.seats.some(s=>s.key===key))continue;
    const model=existing?"":clean(item.model,"型号",160);
    const id=uid(),effort=item.effort?clean(item.effort,"档位",40):"";
    const label=existing?(item.label?clean(item.label,"会话名称",100):host+" 同伴"):model+(effort?" · "+effort:"");
    const held=existing&&t.observers?.find(p=>p.key===key);
    if(held)t.observers=t.observers.filter(p=>p!==held);
    const angle=item.perspective||item.personaHint;
    t.seats.push({host,id,key,model,effort,sessionId,label,
      ...(existing&&item.participantId?{participantId:item.participantId,...(item.roomId?{roomId:item.roomId}:{})}:{}),
      perspective:angle&&![host,model,label,item.label].includes(angle)?clean(angle,"视角",1200):"",
      alias:aliasFor(t,key||id),state:"idle",kind:existing?"existing_session":"spawn_model",
      ...(held?{sealed:held.sealed,state:"answered"}:{})});
  }
}
// In old records a manual conclusion did not clear the previous timeout.
// A later failed run can leave the same conclusion in place. Its cutoff
// includes the conclusion, so that failure still belongs to the present.
export const needsNoticeMigration=t=>t.state==="concluded"&&t.conclusion&&!t.conclusion.noticesResolved&&
  !stale(t)&&(t.runs?.at(-1)?.cutoff??0)<t.conclusion.seq;
// A finished report supersedes the failed attempt. Move it once, otherwise
// one more reply would make an old timeout look like a new failure.
export function retireNotice(t) {
  if(t.lastNotice){t.historyNotice=t.lastNotice;delete t.lastNotice;}
  for(const s of t.seats){
    if(s.error){s.historyNotice=s.error;delete s.error;delete s.failureCode;}
    if(s.state==="failed"||s.state==="stopped"){
      s.historyState=s.state;
      s.state="idle";
    }
  }
}
export function append(t,fields) {
  if(needsNoticeMigration(t))retireNotice(t);
  const p={seq:t.posts.length+1,createdAt:now(),...fields};
  t.posts.push(p);
  if(t.state==="concluded" && fields.kind!=="conclusion")t.state="open";
  return p;
}
export function seatName(t,s) {return t.anonymous?s.alias:s.label}
export function addPost(t,key,input) {
  const reply=input.parentSeq??input.replySeq;
  if(reply!==undefined)check(Number.isSafeInteger(reply)&&reply>0&&reply<=t.posts.length,"请引用本帖已经公开的楼层。");
  const human=key===owner;
  check([input.asOwner,input.fact,input.anonymous].every(flag=>flag===undefined||typeof flag==="boolean"),
    "机主要求、事实和匿名选项只接受明确的开关。");
  check(!input.asOwner||human,"只有机主可以明确改变要求。");
  check(!(input.asOwner&&input.anonymous),"机主要求会公开标明身份，如需匿名请作为普通发言提交。");
  if(input.fact===true)check(isManager(t,key)&&!input.verificationId,"请由发起人单独附上复核材料。");
  const s=presenter(t,key);
  const anonymous=!input.asOwner&&(input.anonymous===true||t.anonymous);
  const alias=anonymous?aliasFor(t,key):(human?"机主":s?.label||"发起人");
  const base=input.baseCutoffSeq??s?.seen??t.posts.length;
  check(Number.isSafeInteger(base)&&base>=0&&base<=t.posts.length,"请核对写作依据的楼层。");
  const p={alias,text:clean(input.text||(input.attachments?.length?"附上原件。":""),"发言"),kind:input.asOwner?"direction":input.fact===true?"fact":"post",
    ...(input.attachments?.length?{attachments:input.attachments}:{}),
    anonymous,isOwner:human&&!anonymous,baseCutoffSeq:base,...(reply?{parentSeq:reply}:{}),
    ...(input.detail?{detail:clean(input.detail,"明细",24000)}:{})};
  if(input.verificationId) {
    const item=t.pendingVerifications.find(v=>v.id===input.verificationId&&v.key===key);
    check(item,"请从本人原查证项回复。");
    t.pendingVerifications=t.pendingVerifications.filter(v=>v!==item);
    p.kind="evidence";
  }
  // A change of question is public immediately. An author's own first answer
  // is still sealed, even if they did not reserve a seat for themselves.
  if(["fact","direction"].includes(p.kind))return {seq:append(t,p).seq};
  if(s&&(!anonymous||t.anonymous||sealedRound(t))){
    s.state="answered";
    delete s.answerFor;
  }
  if(sealedRound(t)) {
    const author=s||t.observers?.find(o=>o.key===key)||{key};
    check(!author.sealed,"已收到你的独立首答，等其他人写完即可继续。");
    if(!s)(t.observers??=[]).push(author);
    author.sealed={...p,receipt:requestRef(key,input.requestId)};
    publishFirst(t);
    return {seq:author.firstSeq};
  }
  return {seq:append(t,p).seq};
}
export function publishFirst(t,force=false) {
  if(!sealedRound(t)||t.job)return;
  if(!force&&(!t.seats.length||t.seats.some(s=>!s.sealed&&s.state!=="passed")))return;
  const answers=[...t.seats,...(t.observers||[])].filter(s=>s.sealed);
  while(answers.length) {
    const s=answers.splice(randomInt(answers.length),1)[0];
    s.firstSeq=append(t,s.sealed).seq;
    delete s.sealed;
  }
  delete t.observers;
  t.opened=true;
}
export function summarize(t,text,cutoff,alias,extra={}) {
  check(Number.isSafeInteger(cutoff)&&cutoff>0&&cutoff<=t.posts.length,"请给出本次实际读到的最后一楼。");
  check(Array.isArray(extra.unresolvedItems??[]),"未决项需按列表给出。");
  const summary=clean(text,"结论",24000);
  retireNotice(t);
  const p=append(t,{kind:"conclusion",alias,text:summary,baseCutoffSeq:cutoff,anonymous:t.anonymous,
    ...(extra.review?{review:extra.review}:{}),...(extra.inputSeqs?{inputSeqs:extra.inputSeqs}:{}),
    ...(extra.proof?{proof:extra.proof}:{})});
  t.conclusion={readUpToSeq:cutoff,summary,reporterAlias:alias,createdAt:p.createdAt,seq:p.seq,noticesResolved:true,
    ...(extra.counterEvidence?{counterEvidence:clean(extra.counterEvidence,"反证",12000)}:{}),
    unresolvedItems:[...new Set([...(extra.unresolvedItems||[]).map(x=>clean(x,"未决项",1600)),
      ...t.pendingVerifications.map(v=>v.summary)])]};
  t.state=cutoff===p.seq-1?"concluded":"open";
  if(t.state==="concluded")stopFollowing(t);
  return p.seq;
}
export function stopFollowing(t,sourceId) {
  if(!sourceId)for(const seat of t.seats)delete seat.answerFor;
  for(const d of t.dialogues||[]) {
    if(sourceId && d.id!==sourceId)continue;
    d.following=false;
    delete d.generation;
    delete d.cursor;
    delete d.notice;
  }
}
export const stale=t=>!!t.conclusion &&
  (t.conclusion.stale===true || t.conclusion.seq<t.posts.length || t.conclusion.readUpToSeq<t.conclusion.seq-1);
export function brief(t) {
  return {id:t.id,topicId:t.id,title:t.title,state:t.state,status:t.state,latestSeq:t.posts.length,
    createdAt:t.createdAt,updatedAt:t.updatedAt,anonymous:t.anonymous,blind:t.blind,blindFirstRound:t.blind,
    ...(t.conclusion?{conclusion:{seq:t.conclusion.seq,stale:stale(t)}}:{}),
    revealed:t.revealed,anonymousSupported:true,openUrl:"/rooms#thought="+encodeURIComponent(t.id)};
}
export function project(t,key,after=0) {
  const show=!t.anonymous||t.revealed;
  const manager=isManager(t,key);
  const resolved=!!needsNoticeMigration(t);
  const basis=manager&&!sealedRound(t)?rethinkBasis(t):undefined;
  const continuation=manager?reportContinuation(t):undefined;
  const seats=t.seats.map(s=>{
    const self=s.key===key;
    const retired=resolved&&["failed","stopped"].includes(s.state);
    const state=retired?"idle":s.state;
    return {id:s.id,seatId:s.id,alias:seatName(t,s),state,status:state,
      ...(retired||s.historyState?{historyState:retired?s.state:s.historyState}:{}),
      ...(show||manager||self?{kind:s.kind}:{}),...(self?{self:true}:{}),
      ...((show||self)&&s.seen?{readUpToSeq:s.seen}:{}),
      ...(s.sealed?{submitted:true}:{}),...(s.error&&!resolved?{notice:s.error}:{}),
      ...(s.error&&resolved||s.historyNotice?{historyNotice:resolved&&s.error||s.historyNotice}:{}),
      ...(s.review&&(manager||self||show)&&!sealedRound(t)?{review:s.review}:{}),
      ...(s.invitation&&(show||manager||self)?{invitation:s.invitation}:{}),
      ...(show?{label:s.label,host:s.host,model:s.model,effort:s.effort,evidence:s.evidence}:{})};
  });
  // Anonymous seats must not be linkable to the user-specified roster order.
  if(t.anonymous)seats.sort((a,b)=>a.alias.localeCompare(b.alias));
  const revisited=new Set(t.posts.map(p=>p.reviewSeq).filter(Boolean));
  function followOptions(seq,seen) {
    if(revisited.has(seq))return {canFollowUp:false};
    const covered=new Set(seen);
    const optional=basis.optionalSeqs.filter(n=>!covered.has(n));
    return {canAskAgain:true,canFollowUp:basis.inputSeqs.some(n=>!covered.has(n)),
      ...(optional.length?{followUpOptionalSeqs:optional}:{})};
  }
  const floors=t.posts.slice(after).map(({receipt,proof,reviewSeat,reviewedSeqs,...p})=>({...p,authorLabel:p.alias,replySeq:p.parentSeq,
    ...(p.attachments&&!manager?{attachments:p.attachments.map(({sourceMessageId,anchorId,...a})=>a)}:{}),
    ...(reviewSeat&&basis?followOptions(p.seq,reviewedSeqs||p.inputSeqs):{}),
    ...(show&&proof?{evidence:proof}:{})}));
  const pending=t.pendingVerifications.filter(v=>!sealedRound(t)||v.key===key).map(({key,...v})=>v);
  const conclusion=t.conclusion?{...t.conclusion,stale:stale(t)}:undefined;
  if(conclusion)delete conclusion.noticesResolved;
  const info=brief(t);
  const progress=t.job && {
    action:t.job.action,phase:t.job.phase,startedAt:t.job.startedAt,
    waiting:seats.filter(s=>s.state==="waiting").length,
    running:seats.filter(s=>s.state==="running").length,
    ...(t.job.inputSeqs?{inputSeqs:t.job.inputSeqs}:{})
  };
  const returnTargetKind=returnTargetKindOf(t.origin);
  const topic={...info,question:t.question,redlines:t.redlines,posts:floors,seats,participants:seats,
    ...(progress?{progress}:{}),
    ...(basis?{rethinkBasis:basis}:{}),...(continuation?{reportContinuation:continuation}:{}),
    ...(manager?{canManage:true,returnAvailable:!!returnTargetKind,...(returnTargetKind?{returnTargetKind}:{})}:{}),
    ...(manager&&sealedRound(t)&&(t.seats.some(s=>s.sealed)||t.observers?.some(s=>s.sealed))?{hasSealedAnswers:true}:{}),
    ...(manager&&(show||t.creator===key)?{origin:t.origin,workspaceDir:t.workspaceDir}:{}),
    ...(manager&&conclusion?{delivery:Object.values(t.delivery||{}).findLast(r=>r.seq===conclusion.seq)?.state}:{}),
    ...(t.lastNotice&&!resolved?{notice:t.lastNotice}:{}),
    ...((resolved&&t.lastNotice)||t.historyNotice?{historyNotice:resolved&&t.lastNotice||t.historyNotice}:{}),
    pendingVerifications:pending,conclusion,blindPending:sealedRound(t),budget:t.budget,calls:t.calls,rounds:t.rounds};
  return {ok:true,...info,participants:seats,topic,floors,pendingVerifications:pending,conclusion};
}
