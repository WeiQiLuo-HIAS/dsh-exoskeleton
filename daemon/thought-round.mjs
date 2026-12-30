import { uid, now, clean, requireThat as check } from "./thought-store.mjs";
import { append, seatName, sealedRound, publishFirst, summarize, stale } from "./thought-topic.mjs";
import { capabilitiesFor, independentInputs, followUp, fileInputs, included } from "./thought-review.mjs";
import { packetFor, receivedMaterials, materialPlan } from "./thought-materials.mjs";
import { deliveryReceipt } from "./thought-invitation.mjs";

// A job owns a fixed input edition even when only one host can run at a
// time. No second opinion, blind answer or independent reviewer reads the
// preceding seat's draft, hidden metadata or a later verification request.
function edition(t) {
  return {cutoff:t.posts.length,pending:t.pendingVerifications.map(v=>v.summary)};
}
export function promptFor(t,seat,job,phase) {
  const fresh=phase==="rethink" || (phase==="run" && sealedRound(t));
  const posts=fresh ? job.inputSeqs.slice(1).map(seq=>t.posts[seq-1]) : t.posts.slice(1,job.cutoff);
  const task={
    run:fresh?"独立回答原题。":"接着讨论，回应原题。没有新增内容时可以只回复 PASS。",
    rethink:"独立重新核对原题和给定事实，勿猜测别人的答案。",
    challenge:"独立审阅。优先指出最可能推翻主案的证据或漏掉的前提，给出你的选择与待查项，不把票数当证据。",
    report:"请给提问者一份直接可用的简短结论。指出建议、依据、哪项反例改变了选择、尚存分歧和待核实处。标明独立审阅后新增的条件，不将它们算作已复核。先检查是否共享了同一个错误前提，不以一致代替实证。"
  }[phase];
  const content=[
    "原题："+t.question,t.redlines&&"要求："+t.redlines,
    job.reviewSeq&&("这是对你上一次回答的补充。只核对新增条件会改变哪些判断。"+
      (job.repeatMaterials?.length?"只重新附上了本轮明确选中的旧材料，范围见下方清单。":"旧附件未重发，不要假定仍能看到原图。")),
    phase==="report"&&job.reviewedUpToSeq&&"独立审阅时截止第 "+job.reviewedUpToSeq+" 楼，此后新增的条件尚未经过该轮审阅。",
    ...posts.map(p=>fresh?(p.seq===job.reviewSeq?"你上次的回答：":p.kind==="direction"?"机主约束：":p.kind==="fact"?"补充材料：":"发起人本次选入的条件：")+p.text:
      "#"+p.seq+(p.parentSeq?" 回应 #"+p.parentSeq:"")+
      (p.kind==="challenge"?"（独立审阅至 #"+p.baseCutoffSeq+"）":"")+" "+p.alias+"："+p.text+(p.detail?"\n"+p.detail:"")),
    !fresh&&job.pending?.length?"待核实："+job.pending.join("；"):"",
    phase==="run"&&seat.perspective?"本次关注："+seat.perspective:"",
    (job.reviewSeq?"按补充条件更新自己的答案。":task)+
      " 只给公开答复，不自报身份。按提问者指定的范围、格式和长度回答，没要求的内容不另加。"+
      (phase==="challenge"||phase==="report"?"":"未指定时，简短直答，不能确定的地方说清楚。"),
  ].filter(Boolean).join("\n\n");
  check(content.length<=140000,"讨论超过本轮可完整阅读的范围，请聚焦需要复核的原题与事实。","context_full");
  return content;
}
export function prepareRound(t,action,input,hosts) {
  check(!t.job,"上一轮已受理，仍在排队或作答。请用 read 查看进度，无需重复发起。","in_progress",409);
  const previous=input.reviewSeq===undefined?null:followUp(t,input.reviewSeq);
  check(input.reviewSeq===undefined||(action==="rethink"&&previous),"请选择本帖已有的独立回答。","invalid_review");
  const ids=input.seatIds??input.summarizerSeats??(previous?[previous.seat.id]:undefined);
  check(ids===undefined || (Array.isArray(ids)&&ids.length),"请选择至少一个席位，或省略名单使用默认人选。");
  const wanted=ids?[...new Set(ids)].map(id=>t.seats.find(s=>s.id===id)):t.seats.slice();
  check(wanted.every(Boolean),"参与者不在本帖。");
  const isFinal=action==="conclude";
  if(isFinal||action==="rethink")
    check(!sealedRound(t),"独立首答还未公开，请先等其他人交卷，或明确选择提前公开。","blind_pending",409);
  let seats=wanted.filter(s=>!s.key && !s.sealed);
  if(isFinal&&!ids)seats=seats.slice(0,2);
  const invited=action==="run"?wanted.filter(s=>s.key&&!s.sealed&&s.state!=="invited"&&s.key!==input.callerKey&&
    !(sealedRound(t)&&s.state==="passed")):[];
  check(seats.length||invited.length,"请先选择参与者，或请原会话直接提交结论。","missing_seats");
  for(const s of seats)check(hosts.has(s.host),"本机暂未接入所选运行端。","unavailable");
  const reporterId=input.reporterSeat||t.reporter;
  const reporter=isFinal?(reporterId?seats.find(s=>s.id===reporterId):seats[0]):null;
  if(isFinal)check(reporter,"请由指定的原会话提交结论，或另选本轮实际参与的模型汇报。");
  const cost=seats.length+(isFinal?1:0)+invited.length;
  check(t.calls+cost<=t.budget.maxCalls && t.rounds<t.budget.maxRounds,
    "本帖剩余额度不足以完成这次安排。原帖仍可继续讨论。","budget_exhausted",409);
  const job={id:uid(),action,startedAt:now(),...edition(t),
    seats:seats.map(s=>s.id),invited:invited.map(s=>s.id),reporter:reporter?.id,
    phase:isFinal?"challenge":action};
  // Freeze the exact inputs when the round is accepted. A later post, even
  // one explicitly marked as a condition, belongs to the next round.
  if(action==="rethink" || (action==="run"&&sealedRound(t))) {
    independentInputs(t,job,input);
  }
  t.state=isFinal?"concluding":"discussing";
  t.rounds++;t.lastNotice="";t.job=job;
  for(const s of [...seats,...invited]){
    s.state="waiting";delete s.error;delete s.failureCode;delete s.review;
    if(s.key)delete s.invitation;
    else delete s.evidence;
  }
  return job;
}
function record(t,state) {
  const {pending,...job}=t.job;
  t.runs.push({...job,pendingCount:pending?.length,state,endedAt:now()});
  delete t.job;
}
export function stopJob(t,state="stopped") {
  for(const seat of t.seats)if(["running","waiting"].includes(seat.state))seat.state="stopped";
  t.state=state;
  if(t.job)record(t,state);
}

// Slots are shared. A paused job leaves the queue even if another host hangs.
export function createSlots(capacity) {
  let inUse=0;
  const queue=[];
  function drain(){
    const slots=Math.max(1,Math.floor(Number(capacity())||1));
    while(queue.length&&inUse<slots){
      const e=queue.shift();
      e.signal.removeEventListener("abort",e.cancel);
      if(e.signal.aborted){e.resolve();continue;}
      inUse++;
      Promise.resolve().then(e.work).then(e.resolve,e.reject).finally(()=>{inUse--;drain();});
    }
  }
  return (signal,work)=>new Promise((resolve,reject)=>{
    if(signal.aborted)return resolve();
    const e={signal,work,resolve,reject,cancel(){
      const at=queue.indexOf(e);
      if(at!==-1)queue.splice(at,1);
      resolve();
    }};
    signal.addEventListener("abort",e.cancel,{once:true});
    queue.push(e);drain();
  });
}
function evidence(result,seat) {
  const proof=result.proof||{};
  const verified=result.verified===true && result.model===seat.model && !!seat.effort && result.effort===seat.effort;
  return {model:result.model||"",effort:result.effort||"",verified,executionVerified:verified,
    ...(proof.runRef?{runRef:proof.runRef}:{}),
    ...(proof.selectedModel?{selectedModel:proof.selectedModel}:{}),
    ...(proof.selectedEffort?{selectedEffort:proof.selectedEffort}:{}),
    ...(proof.selectionVerified===true?{selectionVerified:true}:{})};
}
export async function playRound({job,topicId,store,hosts,signal,slot,update,canInvite,invite,allow,exoHome}) {
  const live=()=>{
    if(signal.aborted)return;
    const t=store.read(topicId);
    return t?.job?.id===job.id?t:null;
  };
  const runOne=async(id,phase)=>{
    const t=live();
    if(!t)return;
    const seat=t.seats.find(s=>s.id===id);
    const cutoff=t.job.cutoff;
    let packet,caps,submitted=false;
    try {
      const permission=allow(t,seat);
      check(permission?.allowed!==false,permission?.message||"当前已暂停调用。","blocked");
      if(seat.key)check(await canInvite(t,seat),"未确认原群成员。","member_not_found",404);
      let question=seat.key?null:promptFor(t,seat,t.job,phase);
      if(!seat.key){
        const rows=fileInputs(t,t.job);
        if(rows.length){
          const needsImages=rows.some(a=>a.kind==="image");
          caps=t.job.capabilities?.[id]||await capabilitiesFor(hosts.get(seat.host),seat,needsImages);
          packet=await packetFor(exoHome,t,rows,caps);
          question+=packet.context;
          check(question.length<=140000,"选中材料超过本轮可完整阅读的范围，请减少附件或单独核对。","context_full");
        }
      }
      const active=update(p=>{
        const s=p.seats.find(s=>s.id===id);
        if(seat.key&&(s.sealed||s.state==="passed"||s.state==="answered"))return false;
        s.state="running";p.calls++;
        if(packet)s.review=packet.review;
      });
      if(!active||signal.aborted)return;
      if(seat.key) {
        const result=await invite(t,seat,job,signal);
        check(result?.ok,"邀请未确认，保留原号查证。","invitation_unknown");
        update(p=>{
          const s=p.seats.find(s=>s.id===id);
          s.invitation=result.readConfirmed?"read":result.deliveryPending?"queued":"sent";
          if(s.state==="running")s.state="invited";
        },deliveryReceipt(seat.key,result.deliveryId,topicId));
        return;
      }
      submitted=true;
      const result=await hosts.get(seat.host).ask({model:seat.model,effort:seat.effort||undefined,
        ...(packet?.images.length?{images:packet.images}:{}),
        question,signal,timeoutMs:Math.max(1,t.budget.timeoutSec*1000-(Date.now()-Date.parse(job.startedAt)))});
      if(signal.aborted)return;
      const text=clean(result.text,"公开回答",24000);
      const proof=evidence(result,seat);
      if((result.model&&result.model!==seat.model)||(seat.effort&&result.effort&&result.effort!==seat.effort)
        ||(proof.selectedModel&&proof.selectedModel!==seat.model)||(seat.effort&&proof.selectedEffort&&proof.selectedEffort!==seat.effort))
        throw Object.assign(new Error("席位与实际模型不符。"),{errorCode:"model_changed",proof});
      check(phase!=="report"||text!=="PASS","尚未收到结论。","no_summary");
      update(p=>{
        const s=p.seats.find(s=>s.id===id);
        s.evidence=proof;s.state="answered";
        const alias=seatName(p,s);
        // Explicitly record a text-only follow-up. A missing receipt on an old
        // answer means unknown, not that it was sent the first answer's files.
        const review=packet?receivedMaterials(packet.review,result):
          p.job.reviewSeq?materialPlan([],p.job.capabilities?.[id]):undefined;
        if(review)s.review=review;
        const selection={...(review&&{review}),inputSeqs:included(p,p.job)};
        if(phase==="report"){
          summarize(p,text,cutoff,alias,{proof,...selection});
          p.conclusion.reviewedUpToSeq=p.job.reviewedUpToSeq;
          p.conclusion.hasNewInputAfterReview=p.job.hasNewInputAfterReview;
          if(p.pendingVerifications.length!==p.job.pending.length) {
            p.conclusion.stale=true;p.state="open";
          }
          return;
        }
        if(text==="PASS"){s.state="passed";return;}
        const fields={alias,text,proof,kind:phase==="run"?"opinion":phase,anonymous:p.anonymous,baseCutoffSeq:cutoff,...selection,
          ...(phase==="run"?{blindAnswer:!!p.job.inputSeqs}:{}),
          ...(p.job.inputSeqs?{reviewSeat:id}:{}),...(p.job.reviewSeq?{parentSeq:p.job.reviewSeq,
          reviewSeq:p.job.reviewSeq,newInputSeqs:p.job.newInputSeqs,reviewedSeqs:p.job.reviewedSeqs}:{})};
        if(sealedRound(p))s.sealed=fields;
        else append(p,fields);
        p.job.answers=(p.job.answers||0)+1;
      });
    } catch(error) {
      if(signal.aborted)return;
      update(p=>{
        const s=p.seats.find(s=>s.id===id);
        if(seat.key&&s.state==="answered")return;
        s.state="failed";
        const code=error.errorCode||error.code;
        if(caps&&(!submitted||["images_unsupported","image_changed","invalid_image","unavailable"].includes(code))){
          const attempted=packet?.review||materialPlan(fileInputs(t,t.job),caps);
          s.review={...attempted,materials:attempted.materials.map(a=>a.state==="unsupported"?a:{...a,state:"failed"})};
        }
        if(error.proof)s.evidence=error.proof;
        s.error=error.errorCode==="blocked"?"当前设置已暂停执行。":
          error.name==="TimeoutError"||error.code==="timeout"?"等待超时，未重复发起。":
          ["context_full","material_missing","material_changed"].includes(error.errorCode)?error.message:
          code==="images_unsupported"?"这位参与者当前无法接图，未改发纯文字。":
          code==="image_answer_unconfirmed"?"图文可能已发送，尚未确认独立助手的答复，未重复发起。":
          code==="invalid_image"?"图片不完整或超过本次接图上限，未发送。":
          code==="image_changed"?"原图与所选版本不符，未发送。":
          error.errorCode==="model_changed"?"实际型号或档位与所选不符，未代为署名。":
          error.errorCode==="no_summary"?"汇报者没有提交结论。":
          seat.key?"原会话邀请未确认。":"未取得公开回答，未改用其他模型。";
        p.job.failures=(p.job.failures||0)+1;
        p.lastNotice=s.error;
        s.failureCode=error.errorCode||error.code||"host_unconfirmed";
      });
    }
  };
  await Promise.all([...job.seats,...job.invited].map(id=>slot(signal,()=>runOne(id,job.phase))));
  const topic=live();
  if(!topic)return;
  if(job.action==="conclude") {
    if(topic.job.answers&&!topic.job.failures) {
      update(t=>{
        t.job.reviewedUpToSeq=t.job.cutoff;
        t.job.hasNewInputAfterReview=t.posts.slice(t.job.cutoff).some(p=>p.kind!=="challenge")||
          t.job.pending.length!==t.pendingVerifications.length||
          t.job.pending.some((item,i)=>item!==t.pendingVerifications[i].summary);
        // Confirming the first list authorizes its materials and the replies
        // from this review. An unrelated new upload needs its own preview.
        if(t.job.hasNewInputAfterReview&&(t.job.capabilities||t.posts.slice(t.job.cutoff).some(p=>p.attachments?.length))){
          t.lastNotice="审阅期间有新材料或发言。原答已保留，请核对新增内容后只补汇总。";
          t.job.failures=1;
        }
        t.job.phase="report";Object.assign(t.job,edition(t));
      });
      if(!live()?.job.failures)await slot(signal,()=>runOne(job.reporter,"report"));
    }else update(t=>{t.lastNotice="独立复核尚未取得完整答复，已保留收到的意见，未自动提交结论。";});
  }
  update(t=>{
    record(t,t.job.failures?"partial":"done");
    if(["discussing","concluding"].includes(t.state))t.state=t.conclusion&&!stale(t)?"concluded":"open";
    publishFirst(t);
  });
}
