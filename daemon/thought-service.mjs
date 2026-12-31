import { topicStore, now, uid, fingerprint, chooseRecipient, clean, requireThat as check } from "./thought-store.mjs";
import { owner, makeTopic, addPost, addSeats, publishFirst, project, summarize, sealedRound,
  brief, canRead, isManager, presenter, seatName, retireNotice, stale, requestRef, selectedPair, roster,
  needsNoticeMigration, returnTargetKindOf } from "./thought-topic.mjs";
import { createSlots, prepareRound, playRound, stopJob } from "./thought-round.mjs";
import { prepareReport } from "./thought-continuation.mjs";
import { previewOf, confirmPreview } from "./thought-review.mjs";
import { freezeMaterials } from "./thought-materials.mjs";
import { deliveryReceipt, locateInvitation } from "./thought-invitation.mjs";
import { conversation, createDialogueSync, dialogueControls, dialogueWrite, planDialogue, sharingLinks, startDiscussion } from "./thought-dialogue.mjs";
import { findOriginal, markRead, transcript } from "./thought-transcript.mjs";

const writable=new Set(["create","discuss","post","invite","run","rethink","conclude","pause","resume",
  "stop","reveal","unseal","pass","verify","notify","return","retry_report"]);
const interactive=new Set(["post","pass","verify"]);
const withOriginals=new Set(["read","transcript","preview","run","notify","conclude","return","retry_report","rethink","invite","post","verify"]);
function ensureAccess(t,key) {check(canRead(t,key),"当前会话没有这条讨论，请从邀请原处打开。","not_found",404);}
function followUpRecipients(t,key,data) {
  if(data.askSeats===undefined&&data.to===undefined)return;
  check(t.discussion && isManager(t,key),"请从发起讨论的原处追问。","not_manager",403);
  const peers=t.seats.filter(s=>s.key&&s.key!==key);
  if(data.to!==undefined){
    const who=clean(data.to,"同伴名",180).replace(/^@/,"").toLowerCase();
    const matches=peers.filter(s=>seatName(t,s).toLowerCase()===who||s.id===who);
    if(matches.length!==1||data.askSeats)chooseRecipient("请在本帖选一位同伴。",(matches.length?matches:peers)
      .map(s=>({label:seatName(t,s),roomTitle:t.title,to:s.id})));
    return [matches[0].id];
  }
  check(Array.isArray(data.askSeats)&&data.askSeats.length&&data.askSeats.every(id=>peers.some(s=>s.id===id)),
    "请在原帖中选好要追问的同伴。","invalid_recipient",409);
  return data.askSeats;
}
function operation(t,key,rid,seq) {
  const ref=requestRef(key,rid);
  const op={seq:seq??t.posts.find(p=>p.receipt===ref)?.seq,delivery:t.delivery?.[ref]?.state};
  if(seq===1 && t.opening && isManager(t,key)) {
    const {first,count,seats,incomplete}=t.opening;
    op.sharedCount=count;
    op.fromPreview=Array.from(t.posts[first-1].text).slice(0,30).join("");
    op.invitedLabels=t.seats.slice(0,seats).map(s=>seatName(t,s));
    op.incomplete=incomplete;
  }
  return op;
}
function response(t,key,seq,replay,rid,action){
  const data=project(t,key),op=operation(t,key,rid,seq);
  if(action==="stop_sharing"||action==="dialogue_stop") op.sharingStopped=true;
  return {...data,...op,floor:op.seq?data.floors[op.seq-1]:undefined,requestId:rid,replay:!!replay};
}
function alive(pid) {
  if(!Number.isSafeInteger(pid)||pid<1)return false;
  try {process.kill(pid,0);return true;}catch(e){return e.code!=="ESRCH";}
}
export function createThoughtService({exoHome,thoughtTrial=false,hosts=new Map(),emit=()=>{},capacity=()=>2,readSessionHistory,
  allow=()=>({allowed:true}),deliver,resolveParticipant,lookupMessage,recipients}={}) {
  const store=topicStore(exoHome,{thoughtTrial}),controllers=new Map(),slot=createSlots(capacity);
  const pendingReturns=new Map();
  async function currentMember(t,key,s=presenter(t,key)) {
    if(!s?.participantId)return true;
    try {
      const found=await resolveParticipant?.({roomId:s.roomId||t.origin.roomId,hostId:s.host,
        participantId:s.participantId,callerKey:key});
      return found?.hostId===s.host&&found.sessionId===s.sessionId;
    }catch{return false;}
  }
  async function accessible(t,key) {
    return canRead(t,key)&&(isManager(t,key)||await currentMember(t,key));
  }
  async function requireAccess(t,key) {
    check(await accessible(t,key),"当前会话没有这条讨论，请从邀请原处打开。","not_found",404);
  }
  async function currentDiscussion(key,word,stopSharing,beforeSeq) {
    const found=[];
    for(const t of store.all()) {
      if(stopSharing) {
        if(t.creator!==key || !t.dialogues?.some(d=>d.live && d.following))continue;
      } else if(!(word || t.discussion && ["open","discussing"].includes(t.state)))continue;
      if(await accessible(t,key) && (!word || findOriginal(t,word,{beforeSeq})))found.push(t);
    }
    check(found.length,word?"在你参与的讨论里没找到这句话。":"这条会话没有正在进行的讨论。可用来信里的帖号读原文。","not_found",404);
    check(found.length===1,"请用 postRef 选一帖。"+found.map(t=>store.postRef(t)+"「"+t.title+"」").join("、"),
      "multiple_discussions",409);
    return found[0].id;
  }
  const notify=id=>{try{emit("thought.updated",{topicId:id});}catch{}};
  let closed=false;
  const dialogue=createDialogueSync({store,reader:readSessionHistory,notify,closed:()=>closed,currentMember});
  function visible(data,t,key) {
    if(t.discussion) data.postRef=store.postRef(t);
    if(readSessionHistory && key===owner)data.topic.dialogue=dialogueControls(t);
    dialogue.watch(t);
    return data;
  }
  function stopAll(reason="已停止本轮，不会自动重新调用。") {
    for(const [id,work] of controllers) {
      work.controller.abort();
      const stopped=store.transact(id,t=>{
        if(t?.job?.id!==work.runId)return {topic:t,unchanged:true};
        stopJob(t);t.lastNotice=reason;
        return {topic:t};
      });
      dialogue.watch(stopped.topic);
      notify(id);
    }
  }
  // A dead process is not proof that a host never received a request.
  function recover(t) {
    const abandoned=row=>row?.job&&!alive(row.job.pid);
    const lost=d=>d.state==="pending"&&!alive(d.pid);
    if(!abandoned(t)&&!Object.values(t.delivery||{}).some(lost))return t;
    return store.transact(t.id,row=>{
      if(abandoned(row)) {
        stopJob(row,"paused");
        row.lastNotice="上次讨论被中断。已保留收到的原文，未重新调用模型。";
      }
      for(const d of Object.values(row.delivery||{}))if(lost(d))d.state="unknown";
      return {topic:row};
    }).topic;
  }
  async function models(){
    const found=await Promise.all([...hosts].map(async ([host,driver])=>{
      try{return {host,rows:(await driver.models()).map(r=>({...r,host}))};}
      catch{return {host,rows:[],unavailable:true};}
    }));
    return {ok:true,models:found.flatMap(p=>p.rows),unavailable:found.filter(p=>p.unavailable).map(p=>p.host)};
  }
  function start(t,key) {
    const controller=new AbortController(),job=t.job;
    const entry={runId:job.id,controller};
    controllers.set(t.id,entry);
    const update=(edit,receipt)=>{
      if(closed||(controller.signal.aborted&&!receipt))return false;
      const changed=store.transact(t.id,row=>{
        // A letter may arrive after timeout. Keep only its lookup index.
        if(controller.signal.aborted||row.job?.id!==job.id)return {topic:row,unchanged:true};
        return {topic:row,unchanged:edit(row)===false};
      },receipt);
      if(!changed.unchanged){dialogue.watch(changed.topic);notify(t.id);}
      return !changed.unchanged;
    };
    const canInvite=async(topic,s)=>!!deliver&&await currentMember(topic,key,s);
    const invite=(topic,s,j,signal)=>deliver({topic,seat:s,author:key,postRef:store.postRef(topic),
      requestId:j.id+"-"+s.id,signal,action:"notify"});
    const expired=setTimeout(()=>{
      try {update(row=>{stopJob(row,"paused");row.lastNotice="已达本轮时限，保留已收到的发言，不会自动重试。";});}
      finally {controller.abort();}
    },Math.max(1,t.budget.timeoutSec*1000-(Date.now()-Date.parse(job.startedAt))));
    const stopped=new Promise(resolve=>controller.signal.addEventListener("abort",()=>resolve(),{once:true}));
    // Only an explicit command starts a round. Ordinary posts do not wake anyone.
    const work=Promise.resolve().then(()=>playRound({job,topicId:t.id,store,hosts,
      signal:controller.signal,slot,update,canInvite,invite,allow,exoHome})).catch(()=>{
      update(row=>{stopJob(row,"paused");row.lastNotice="上次讨论中断，请核对已收到的原文。";});
    });
    entry.done=Promise.race([work,stopped]).finally(()=>{
      clearTimeout(expired);
      if(controllers.get(t.id)===entry)controllers.delete(t.id);
    });
  }
  async function planFor(t,key,input,mode){
    check(t&&["run","rethink","conclude","retry_report"].includes(mode),"请预览独立复核、本轮讨论或汇总。","invalid_preview");
    check(isManager(t,key),"请由发起人核对交出的材料。","not_manager",403);
    const copy=structuredClone(t);
    const job=mode==="retry_report"?prepareReport(copy,input,hosts):
      prepareRound(copy,mode,{...input,callerKey:key},hosts);
    return previewOf(copy,job,hosts);
  }
  async function run(input={},identity={}) {
    try {
      check(!closed,"议题服务已关闭。");
      check(!!identity.hostId===!!identity.sessionId,"请从原会话打开议题。","identity_required",403);
      const host=identity.hostId?clean(identity.hostId,"宿主",80):"";
      const sid=host?clean(identity.sessionId,"原会话",180):"";
      const key=host?host+":"+sid:owner;
      const action=input.action;
      const mode=action==="preview"?input.mode??"rethink":action;
      check(input.repeatMaterials===undefined||(mode==="rethink"&&input.reviewSeq!==undefined),
        "要重新附上原件，请先指定原回答。","invalid_material");
      check(mode==="rethink"||input.conditionSeqs===undefined&&input.reviewSeq===undefined,
        "指定发言或补看条件请用 rethink。","invalid_condition");
      check(!input.attachments?.length||action==="create"||action==="post","请先将附件放在原题或补充发言里。","attachments_unsupported");
      if(action==="models")return await models();
      if(action==="conversation")return await conversation(input,key,readSessionHistory);
      if(action==="sharing")return sharingLinks(store,key,input.source);
      if(action==="locate")return await locateInvitation(store,key,input,accessible);
      const word=(action==="list"||action==="transcript")&&input.find!==undefined?
        clean(input.find,"想找的原话",500).toLowerCase():"";
      if(action==="list") {
        const topics=[];
        const items=input.topicId===undefined?store.all():[store.read(clean(input.topicId,"原议题",120))].filter(Boolean);
        for(const item of items) {
          if(!await accessible(item,key))continue;
          if(input.workspaceDir&&item.workspaceDir!==input.workspaceDir)continue;
          if(input.originSessionId&&(!isManager(item,key)||item.origin.sessionId!==input.originSessionId))continue;
          const t=recover(item);
          if(input.status&&input.status!==t.state)continue;
          const match=findOriginal(t,word,{beforeSeq:input.beforeSeq});
          if(word&&!match)continue;
          const photo=t.posts[0]?.attachments?.find(a=>a.kind==="image");
          const cover=photo&&{url:photo.url,sourceIndex:photo.sourceIndex,region:photo.region};
          topics.push({...brief(t),...(match?{match}:{}),...(cover?{cover}:{})});
          if(topics.length>=Math.min(input.limit||100,1000))break;
        }
        return {ok:true,topics};
      }
      if(action==="check"){
        const rid=clean(input.requestId,"原请求号",200),entry=store.receipt(key,rid);
        if(!entry)return {ok:true,recorded:false};
        const t=recover(store.read(entry.topic));await requireAccess(t,key);
        return {ok:true,recorded:true,...brief(t),...operation(t,key,rid,entry.seq)};
      }
      const discuss=action==="discuss", creating=action==="create"||discuss;
      const direct=["transcript","post","stop","stop_sharing"].includes(action);
      const byPost=direct&&input.postRef!==undefined;
      if(byPost)check(input.topicId===undefined,"请只提供帖号或议题编号中的一个。","invalid_locator");
      const here=(host||word)&&input.topicId===undefined&&!byPost&&direct;
      const previous=here&&action!=="transcript"&&input.requestId&&store.receipt(key,input.requestId);
      const id=creating?uid():byPost?store.postId(clean(input.postRef,"帖号",40)):
        here?previous?.topic??await currentDiscussion(key,word,action==="stop_sharing",input.beforeSeq):clean(input.topicId,"议题",120);
      let original;
      if(!creating) {
        const found=id&&store.read(id);
        await requireAccess(found,key);
        original=recover(found);
        if(action==="dialogue_preview")return await planDialogue(original,key,input,readSessionHistory);
        if(withOriginals.has(action)&&(original.discussion||original.dialogues?.some(d=>d.following))) {
          original=await dialogue.refresh(original);
          await requireAccess(original,key);
        }
        if(action==="preview") {
          const {preview}=await planFor(original,key,input,mode);
          return {ok:true,topicId:id,preview};
        }
        if(action==="read"||action==="transcript") {
          const after=input.afterSeq??0;
          check(Number.isSafeInteger(after)&&after>=0&&after<=original.posts.length,"请核对已读楼层。");
          const s=presenter(original,key);
          const view=action==="transcript"?transcript(original,input):null;
          if(view&&word)view.match=findOriginal({...original,posts:original.posts.slice(0,view.throughSeq)},word,{beforeSeq:input.beforeSeq});
          const through=view?.throughSeq??original.posts.length;
          if(s&&through>(s.seen||0)) {
            store.transact(id,row=>{
              const person=presenter(row,key);
              const changed=person&&markRead(person,view,after,through);
              if(person)s.seen=person.seen;
              return {topic:row,touch:false,unchanged:!changed};
            });
          }
          return view?(original.discussion?{...view,postRef:store.postRef(original)}:view):visible(project(original,key,after),original,key);
        }
      }
      check(writable.has(action)||dialogueWrite(action),"请使用议题支持的操作。");
      const rid=clean(input.requestId,"本次请求号",200);
      const request={author:key,key:rid,digest:fingerprint(input)};
      const seen=store.receipt(key,rid);
      if(seen) {
        check(seen.digest===request.digest,"这个请求号已用于不同内容，请按原号核对。","request_conflict",409);
        const t=recover(store.read(seen.topic));await requireAccess(t,key);
        return visible(response(t,key,seen.seq,true,rid,action),t,key);
      }
      const data={...input,requestId:rid};
      let exchange;
      if(discuss) {
        check(!data.blindFirstRound&&!data.blind,"一起聊会看到原话。独立作答请另起一题。");
        if(data.to!==undefined) {
          check(host&&recipients&&!data.participants&&!data.seats&&!data.preset,"请从原会话直接指定要找的同伴。");
          data.participants=await recipients(data.to,host,sid);
        }
        exchange=await conversation(input,key,readSessionHistory);
        // A native first question can be longer than the manual entry box.
        // startDiscussion uses its complete original, including whitespace.
        data.question=exchange.useOriginal?exchange.question.trim().slice(0,24000):exchange.question;
        data.autoRun=true;
      }
      const record=dialogueWrite(action)?await planDialogue(original,key,input,readSessionHistory):null;
      if(creating||action==="post")data.attachments=await freezeMaterials({home:exoHome,refs:input.attachments,
        roomId:creating?data.origin?.roomId:original.origin.roomId,key,lookup:lookupMessage});
      const plan=input.reviewRef===undefined?null:await planFor(original,key,input,mode);
      const manual=action==="conclude"&&Object.hasOwn(input,"summary");
      if(creating&&host)data.origin={...input.origin,clientKind:"agent_tool",hostId:host,sessionId:sid};
      if(input.preset!=null) {
        if(original)check(isManager(original,key),"请由发起人邀请参与者。","not_manager",403);
        check(input.preset==="pair" && (creating||action==="invite") &&
          !input.seats?.length&&!input.participants?.length,"请选择默认双人或自选参与者其中一种。");
        data.seats=selectedPair((await models()).models);
      }else if(creating||action==="invite") {
        if(original)check(isManager(original,key),"请由发起人邀请参与者。","not_manager",403);
        check(!(input.seats?.length&&input.participants?.length),"请只提供一份参与者名单。");
        data.seats=await roster(data,creating?data.origin?.roomId:original.origin.roomId,key,resolveParticipant);
      }
      let creator=key;
      if(discuss) {
        const {hostId,sessionId}=exchange.source;
        creator=hostId+":"+sessionId;
        data.origin={clientKind:host?"agent_tool":"desktop",hostId,sessionId};
        data.seats=(data.seats||[]).filter(s=>(s.hostId||s.host)+":"+s.sessionId!==creator);
        check(data.seats.length,"请再选一位同伴一起聊。","missing_seats");
      }
      check(!closed,"议题服务已关闭。");
      const result=store.transact(id,current=>{
        const t=creating?makeTopic(id,data,creator):current;
        if(exchange) startDiscussion(t,exchange);
        ensureAccess(t,key);
        if(needsNoticeMigration(t)){retireNotice(t);t.conclusion.noticesResolved=true;}
        if(!interactive.has(action))check(isManager(t,key)||
          (manual&&t.reporter&&presenter(t,key)?.id===t.reporter),
          "请由发起人或指定汇报者操作。","not_manager",403);
        if(["paused","stopped"].includes(t.state))
          check(["stop","pause","resume","retry_report","dialogue_stop","stop_sharing"].includes(action),"请先恢复这条讨论。");
        let seq,dispatch=false;
        function authorize() {
          const gate=allow(t);
          check(gate?.allowed!==false,gate?.message||"当前暂停执行。","blocked",409);
        }
        function begin(mode,seatIds=data.seatIds) {
          authorize();
          if(t.lastNotice)t.historyNotice=t.lastNotice;
          const job=mode==="retry_report"?prepareReport(t,data,hosts):
            prepareRound(t,mode,{...data,seatIds,callerKey:key},hosts);
          confirmPreview(t,job,input.reviewRef,plan);
          job.pid=process.pid;
          dispatch=true;
        }
        if(creating||action==="invite") {
          const count=t.seats.length;
          if(!creating){
            check(!t.job,"本轮结束后可以加人。");
            addSeats(t,data.seats);
          }
          if(data.reporterSeat||data.reporterSessionId) {
            const matches=t.seats.filter(s=>data.reporterSeat?s.id===data.reporterSeat||s.participantId===data.reporterSeat:
              s.sessionId===data.reporterSessionId);
            check(matches.length===1,"请指定本帖唯一的汇报者。");t.reporter=matches[0].id;
          }
          if(data.autoRun===true){
            const added=creating?t.seats:t.seats.slice(count);
            if((!creating||added.length)&&added.every(s=>s.key===key))
              t.lastNotice="没有新增需要通知的同伴，未重复发出邀请。";
            else if(added.some(s=>!s.key)&&t.posts.some(p=>p.attachments?.length))
              t.lastNotice="这次有附件，已保存到原帖。请核对材料后发送，尚未请人作答。";
            else begin("run",creating?undefined:added.map(s=>s.id));
          }
          if(creating)seq=1;
        }else if(record){
          seq=record(t);
        }else if(action==="post"){
          ({seq}=addPost(t,key,data));
          const follow=followUpRecipients(t,key,data);
          if(follow){
            // One deliberate follow-up, recorded and dispatched together. A
            // normal answer or a new line from the source never wakes anyone.
            check(!t.seats.some(s=>follow.includes(s.id)&&s.state==="invited"),
              "还在等上一次答复，可以先留一句话在帖里。","awaiting_answer",409);
            begin("run",follow);
          }
        }else if(action==="pass"){
          const s=presenter(t,key);
          check(s&&!s.sealed,"只能跳过本人尚未提交的发言。");
          s.state="passed";delete s.answerFor;publishFirst(t);
        }else if(action==="verify"){
          const s=presenter(t,key);
          t.pendingVerifications.push({id:uid(),key,seatAlias:s?seatName(t,s):"发起人",
            summary:clean(data.summary,"待核事项",1600),startedAt:now(),status:"pending"});
          if(t.conclusion){t.conclusion.stale=true;if(t.state==="concluded")t.state="open";}
        }else if(action==="unseal"){
          check(sealedRound(t)&&!t.job,"本轮仍在进行或已经公开。");
          publishFirst(t,true);
        }else if(manual) {
          check(!t.job&&!sealedRound(t),"请先完成当前轮次并公开独立发言。");
          check(data.readUpToSeq===t.posts.length,"讨论已有新发言，请先读取新增内容。","new_posts",409);
          const s=presenter(t,key);
          seq=summarize(t,data.summary,data.readUpToSeq,s?seatName(t,s):"发起人",
            {counterEvidence:data.counterEvidence,unresolvedItems:data.unresolvedItems});
        }else if(action==="notify"){
          const ids=data.seatIds??t.seats.filter(s=>s.key).map(s=>s.id);
          check(Array.isArray(ids)&&ids.length&&ids.every(id=>t.seats.some(s=>s.key&&s.id===id)),"请选择本帖的原会话。");
          // notify is an invitation, not another discussion round. A later
          // explicit run can ask people who have already answered to revisit.
          const fresh=t.seats.filter(s=>ids.includes(s.id)&&s.key!==key&&!s.sealed&&!s.invitation&&
            !["answered","invited","passed"].includes(s.state));
          if(fresh.length)begin("run",fresh.map(s=>s.id));
          else t.lastNotice="此前已发出邀请或对方已回应，未重复通知。";
        }else if(["run","rethink","conclude","retry_report"].includes(action)){
          begin(action);
        }else if(action==="reveal"){
          check(t.state==="concluded"&&!stale(t),"请在结贴后再揭晓。");
          t.revealed=true;
        }else if(action==="resume"){
          check(!t.job,"当前仍在讨论。");
          if(["paused","stopped"].includes(t.state))t.state=t.conclusion&&!stale(t)?"concluded":"open";
        }else if(action==="stop"||action==="pause"){
          stopJob(t,action==="stop"?"stopped":"paused");
        }else if(action==="return"){
          authorize();
          const returnTargetKind=returnTargetKindOf(t.origin);
          check(t.state==="concluded"&&t.conclusion&&!stale(t)&&deliver&&returnTargetKind,
            returnTargetKind==="room"?"当前还没有可发回原群的最新结论。":"当前还没有可送回原会话的最新结论。");
          if(returnTargetKind==="session"){
            check(t.origin.hostId+":"+t.origin.sessionId===key||key===owner,"只能回到已核对的发起处。");
          }else{
            check(key===owner,"只能由机主将结论发回原群。","not_manager",403);
          }
          check(!Object.values(t.delivery||{}).some(d=>d.seq===t.conclusion.seq),"已处理过本版回传，请查看原处，勿重复发送。","already_returned",409);
          t.delivery??={};
          t.delivery[requestRef(key,rid)]={state:"pending",seq:t.conclusion.seq,pid:process.pid,targetKind:returnTargetKind};
        }
        return {topic:t,seq,dispatch};
      },request);
      let t=result.topic;
      if(!result.replay){
        if(action==="pause"||action==="stop")controllers.get(id)?.controller.abort();
        if(result.dispatch)start(t,key);
        notify(id);
        if(action==="return"){
          const ref=requestRef(key,rid);
          const returnTargetKind=returnTargetKindOf(t.origin);
          let ack;
          pendingReturns.set(ref,id);
          try {ack=await deliver({topic:t,action,author:key,requestId:rid,postRef:store.postRef(t),
            returnTargetKind,notifyAll:data.notifyAll===true});}catch{}
          finally {pendingReturns.delete(ref);}
          const state=!ack?.ok?"unknown":ack.readConfirmed?"read":ack.deliveryPending?"queued":"sent";
          if(closed)t.delivery[ref].state="unknown";
          else {
            const receipt=(ack?.ok&&returnTargetKind==="session")
              ?deliveryReceipt(t.origin.hostId+":"+t.origin.sessionId,ack.deliveryId,id)
              :undefined;
            t=store.transact(id,row=>{
              row.delivery[ref].state=state;
              if(ack?.messageId)row.delivery[ref].messageId=ack.messageId;
              return {topic:row};
            },receipt).topic;
            notify(id);
          }
        }
      }
      return visible(response(t,key,result.seq,result.replay,rid,action),t,key);
    }catch(e){
      return {ok:false,errorCode:e.errorCode||"store_error",error:e.errorCode?e.message:"未确认议题操作，请按原请求号查回。",httpStatus:e.httpStatus||503,
        ...(e.errorCode==="choose_recipient"&&{candidates:e.candidates})};
    }
  }
  return {run,stopAll,sessionChanged:dialogue.sessionChanged,settle:async id=>{await controllers.get(id)?.done;},
    close(){
      if(closed)return;
      stopAll();closed=true;
      for(const [ref,id] of pendingReturns)store.transact(id,t=>{
        t.delivery[ref].state="unknown";return {topic:t};
      });
      store.close();
    }};
}
