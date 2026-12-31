import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {priorContacts,inboxPointers} from "../organs/team/room-attention.mjs";
import {forParticipant} from "../organs/team/room-address.mjs";
import {participantChannel} from "../organs/team/channels.mjs";
import {createProjectRoom} from "./project-room.mjs";
import {keyOf,protocol,hash} from "./project-room-feed.mjs";
import {digest,proof} from "./project-room-delivery.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const ws=join(tmpdir(),"A","同名"),other=join(tmpdir(),"B","同名");
const who=(actor,sessionId=randomUUID())=>({actor,sessionId,id:keyOf(actor,sessionId)});
const from=who("codex"),to=who("antigravity"),peer=who("codex",to.sessionId),extra=who("dsh","demo:peer");
const clock=()=>new Date().toISOString();
const roomId=()=>"room-"+randomUUID();
const event=(actor,data)=>({kind:"sync",actor,recordedAt:clock(),topic:"project-room",data:{protocol,...data}});
function notice(actor=from,recipients=[to]){
  const id=roomId();
  return event(actor.actor,{request:hash([actor.id,"",ws,randomUUID()]),fingerprint:hash(id),
    message:{id,kind:"group",fromId:actor.id,at:clock(),text:"private-body",title:"同伴点名",broadcast:false,
      targets:recipients.map(t=>({id:t.id,status:"投递中",readConfirmed:false}))}});
}
const api=(events,user,letters=[])=>({...user,ws,directionRef:"a",team:{},timeline:{readAll:()=>events},
  relay:{roomLetters:dir=>{assert.equal(dir,ws);return letters;}}});
const inbox=(rows,user=to,letters=[])=>inboxPointers(api(rows,user,letters));
const prior=(rows,user=from,letters=[])=>priorContacts(api(rows,user,letters));
const message=m=>m.data.message;
const ack=(m,t=to)=>event(t.actor,{messageId:message(m).id,participantId:t.id,
  receipt:{status:"已签收",readConfirmed:true,at:clock(),ackSummary:"private-confirm"}});
const reply=(m,t=to)=>event(t.actor,{message:{id:roomId(),kind:"group",replyTo:message(m).id,
  fromId:t.id,text:"private-reply",at:clock(),targets:[]}});
function linked(m){
  const id=message(m).id,key="room-"+hash([m.data.request,to.id]);
  const text="隔离群正文 "+id,deliveryId="SD-"+randomUUID(),messageSha256=digest(text);
  const receipt=event(from.actor,{messageId:id,participantId:to.id,
    receipt:{deliveryId,status:"已受理，未签收"},deliveryProof:proof(ws,ws,id,to.id,key,messageSha256)});
  const letter={deliveryId,workspaceDir:ws,fromHost:"project-room",targetHostId:to.actor,targetSessionId:to.sessionId,
    message:text,messageSha256,idempotencyKey:key,ackedBy:to.actor,ackedAt:clock(),ackedSessionId:to.sessionId,
    deliveredToSessionId:to.sessionId,ackEvidence:"private-evidence",ackStatus:"acknowledged"};
  return {receipt,letter};
}

test("只列本人原件并逐收件人独立计数，先签后送、不同顺序与回复均不复活旧提醒",()=>{
  const a=notice(from,[to,extra]),b=notice(),c=notice(peer),otherProject=notice();
  otherProject.workspaceDir=other;
  const list=[a,b,c,otherProject],latest=message(b).id;
  assert.deepEqual(inbox(list).messageIds,[a,b,c].map(m=>message(m).id));
  assert.equal(prior(list).get(to.id),latest);
  assert.equal(prior(list,peer).get(to.id),message(c).id);
  assert.equal(inbox(list,extra).count,1);
  assert.equal(inbox(list,peer).count,0);
  for(const receipt of [ack(b),reply(b)]){
    const rows=[...list,receipt,linked(b).receipt];
    assert.equal(prior(rows).get(to.id),message(a).id);
    assert.equal(prior([...rows,ack(a)]).has(to.id),false);
    assert.equal(inbox([...rows,ack(a)]).count,1);
    assert.equal(inbox([...rows,ack(a)],extra).count,1);
    assert.equal(inbox([...rows,ack(a),reply(c)]).count,0);
  }
  const none=inbox(list,{...to,sessionId:""});
  assert.equal(none.count,0);
  const many=inbox(Array.from({length:17},()=>notice()));
  assert.equal(many.count,17);assert.equal(many.messageIds.length,12);
  assert.doesNotMatch(JSON.stringify(many),/private-|messageSha|sessionId|workspaceDir/);
});

test("仅提示最近十五分钟未确认的同一发送会话，过期后仍能核对本人旧原件",()=>{
  const m=notice(),msg=message(m);
  msg.at=new Date(Date.now()-14*60000).toISOString();
  assert.equal(prior([m]).get(to.id),msg.id);
  msg.at=new Date(Date.now()-16*60000).toISOString();
  assert.equal(prior([m]).size,0);
  assert.equal(inbox([m]).count,1);
  for(const time of ["bad",false,12345,null,{},["2029-01-01"],new Date(Date.now()+3600000).toISOString()]){
    msg.at=time;
    assert.equal(prior([m]).size,0,JSON.stringify(time));
  }
  const owner=notice({actor:"human",id:"owner"});
  assert.equal(inbox([owner]).count,1);
  assert.equal(prior([owner]).size,0);
});

test("显式私有和跨项目的原件、收件项、回复或确认不能贡献指针也不能清除旧件",()=>{
  for(const delta of [{private:true},{hidden:true},{visible:false},{internal:true},{metadata:{private:true}},
    {workspaceDir:other},{replyChannel:"paired_mobile"},{mobileTurn:true},{visibility:"private"},{isThinking:true}]){
    for(const level of ["event","data","message","target"]){
      const m=notice();
      Object.assign(level==="event"?m:level==="data"?m.data:level==="message"?message(m):message(m).targets[0],delta);
      assert.equal(inbox([m]).count,0,level+JSON.stringify(delta));
      assert.equal(prior([m]).size,0,level+JSON.stringify(delta));
    }
    const m=notice(),receipt=ack(m),r=reply(m);
    Object.assign(receipt.data.receipt,delta);Object.assign(message(r),delta);
    assert.equal(inbox([m,receipt,r]).count,1);
    assert.equal(prior([m,receipt,r]).get(to.id),message(m).id);
  }
});

test("只认对应群原件的本人签收，不能用其他投递或未核对的正文清除提醒",()=>{
  const m=notice(),{receipt,letter}=linked(m),events=[m,receipt];
  assert.equal(inbox(events,to,[letter]).count,0);
  assert.equal(prior(events,from,[letter]).size,0);
  for(const delta of [{targetHostId:"codex"},{targetSessionId:from.sessionId},{workspaceDir:other},{workspaceDir:undefined},
    {message:"别的正文"},{messageSha256:digest("other")},{idempotencyKey:"another"},{deliveryId:"other"},
    {fromHost:"other"},{ackedBy:"codex"},{ackedSessionId:wrong()},{deliveredToSessionId:wrong()},
    {ackEvidence:" "},{ackedAt:"bad"},{visibility:"private"}]){
    const changed={...letter,...delta};
    assert.equal(inbox(events,to,[changed]).count,1,JSON.stringify(delta));
    assert.equal(prior(events,from,[changed]).size,1);
  }
  function wrong(){return randomUUID();}
  assert.equal(inbox([m,{...receipt,data:{...receipt.data,deliveryProof:"bad"}}],to,[letter]).count,1);
});

test("畸形消息号、特殊值和不属于本人的回复不能消除保护，明确投递失败才放行",()=>{
  const m=notice();
  for(const id of ["room-"+"-".repeat(36),"room-"+"a".repeat(36),"room-0","",{},false]){
    assert.throws(()=>forParticipant(api([],from),"room_send",false,{mode:"insert",
      recipients:[{id:to.id,ref:"1".repeat(32),confirmAfter:id}]}));
  }
  for(const key of ["readConfirmed","retryAllowed"]){
    const broken=notice();message(broken).targets[0][key]="false";
    assert.equal(inbox([broken]).count,1);
  }
  const response=reply(m);
  for(const field of [{id:"invalid"},{kind:"join"},{fromId:extra.id},{text:""}]){
    const bad=structuredClone(response);Object.assign(message(bad),field);
    assert.equal(inbox([m,bad]).count,1);
  }
  const missing=notice();delete message(missing).fromId;
  assert.equal(inbox([missing]).count,0);
  for(const failed of [true,false]){
    const rec=linked(m).receipt;
    rec.data.receipt={status:failed?"发送失败":"未确认",retryAllowed:failed};
    assert.equal(inbox([m,rec]).count,failed?0:1);
  }
});

// No host process or filesystem events. The synthetic native directory
// changes state between calls and lets a reader acknowledge during delivery.
function roomFixture(){
  const f={events:[],attempts:[],busy:true,workspaceDir:ws};
  const roster=(person,state)=>({id:person.sessionId,hostId:person.actor,workspaceDir:ws,
    runState:state,title:"private-title",updatedAt:clock()});
  const timeline={readAll:()=>structuredClone(f.events),append:e=>{
    f.events.push(structuredClone({...e,id:randomUUID(),workspaceDir:ws,recordedAt:clock()}));
  }};
  const relay={
    roomLetters:()=>[],
    listAllSessions:async({hostId})=>({sessions:hostId==="antigravity"?
      [roster(to,f.busy?"RUN_STATE_RUNNING":"RUN_STATE_IDLE")]:[]}),
    sendToSession:async body=>{
      assert.equal(body.targetSessionId,to.sessionId);
      assert.equal(body.wake,"existing");
      f.attempts.push(body);
      await f.during?.();
      if(f.outcome==="fail")return {ok:false,reason:"inbox_unavailable"};
      if(f.outcome==="timeout")throw Error("fixture-timeout");
      return {ok:true,targetHostId:"antigravity",targetSessionId:to.sessionId,deliveryId:"SD-"+randomUUID(),
        wake:{state:"accepted"}};
    }
  };
  const codex={listCodexMobile:async()=>({sessions:[roster(from,"idle"),roster(peer,"idle")]})};
  const room=createProjectRoom({exoHome:join(tmpdir(),"fake-room-"+randomUUID()),
    scriptPath:join(ws,"exo-room.mjs"),allowed:()=>true,getRelay:()=>relay,getCodex:()=>codex,
    workspaces:()=>({workspaces:[{workspaceDir:ws,name:"测试"}]}),resolveProject:async()=>({ok:true,workspaceDir:ws,
      kernel:{getChassis:()=>({timeline}),getState:()=>({workspaceDir:ws})}})});
  const run=async(who,action,args={})=>(await participantChannel({...api(f.events,who),timeline,relay,
    assertCurrent:()=>{}},action,args,{room:room.run})).room;
  f.owner=(action,args={})=>room.run({action,workspaceDir:ws,...args});
  f.read=(user=from)=>run(user,"room_history");
  f.context=(user=from)=>run(user,"room_context");
  f.to=async(user=from)=>(await f.read(user)).participants.find(p=>p.id===to.id);
  f.send=(requestId,choice,user=from)=>run(user,"room_send",{requestId,text:"合成正文",
    notify:{mode:"insert",recipients:[choice]}});
  f.ack=(messageId,user=to)=>run(user,"room_ack",{messageId,summary:"本人确认",requestId:"seen-"+messageId});
  return f;
}

test("忙态不代签，投递未返回时同号查回、异号软提醒，先签的原件不再出现",async()=>{
  const f=roomFixture();
  const target=await f.to();
  assert.equal(target.busy,true);assert.ok(target.address);
  assert.doesNotMatch(JSON.stringify(target),/private-title/);
  let entered,finish;
  const pending=new Promise(r=>entered=r),resume=new Promise(r=>finish=r);
  f.during=()=>{entered();return resume;};
  const first=f.send("first",target.address);
  await pending;
  try{
    const original=message(f.events[0]).id;
    assert.equal((await f.to()).recentUnconfirmed,original);
    assert.equal((await f.send("first",target.address)).replay,true);
    f.during=null;
    const next=await f.send("independent",target.address);
    assert.equal(next.unconfirmedWarning[0].previousMessageId,original);
    assert.equal(next.unconfirmedWarning[0].participantId,to.id);
    assert.equal(f.attempts.length,2);
    await assert.rejects(f.ack(original,peer));
    await f.ack(next.message.id);
    assert.equal((await f.to()).recentUnconfirmed,original);
    await f.ack(original);
    assert.equal((await f.to()).recentUnconfirmed,undefined);
  }finally{finish();}
  const final=await first;
  assert.equal(final.message.targets[0].readConfirmed,true);
  assert.equal((await f.to()).recentUnconfirmed,undefined);
  assert.equal(inbox(f.events).count,0);
  f.busy=false;f.during=null;
  const idle=await f.to();assert.equal(idle.busy,undefined);
  assert.deepEqual(idle.address,target.address);
  f.outcome="fail";
  assert.equal((await f.send("new",idle.address)).message.targets[0].retryAllowed,true);
  assert.equal((await f.to()).recentUnconfirmed,undefined);
  f.outcome="timeout";
  const unknown=await f.send("retry",idle.address);
  assert.equal((await f.to()).recentUnconfirmed,unknown.message.id);
  const another=await f.send("next",idle.address);
  assert.equal(another.unconfirmedWarning[0].previousMessageId,unknown.message.id);
  assert.equal(f.attempts.length,5);
});

test("旧请求号原样回读，提醒仅所属发送者能看见，机主主动发送不受代改",async()=>{
  const f=roomFixture(),target=await f.to(),m=notice();
  m.data.request=hash([from.id,"",ws,"old"]);
  message(m).text="合成正文";
  message(m).from="发送者";
  m.data.fingerprint=hash(["send","合成正文",undefined,undefined,undefined,undefined,undefined,undefined,[target.address]]);
  f.events.push(m);
  assert.equal((await f.send("old",target.address)).message.id,message(m).id);
  assert.equal(f.attempts.length,0);
  assert.equal((await f.to()).recentUnconfirmed,message(m).id);
  assert.equal((await f.to(peer)).recentUnconfirmed,undefined);
  const next=await f.send("new",target.address);
  assert.equal(next.unconfirmedWarning[0].previousMessageId,message(m).id);
  assert.equal((await f.to(peer)).recentUnconfirmed,undefined);
  const owner=await f.owner("history");
  assert.equal(owner.recipientRefsSupported,true);
  const address=owner.participants.find(p=>p.id===to.id);
  const sent=await f.owner("send",{requestId:"old",text:"机主主动选择",targets:[to.id],
    recipientRefs:{[to.id]:address.recipientRef}});
  assert.equal(sent.ok,true);
  assert.equal(f.attempts.length,2);
  assert.equal((await f.to()).recentUnconfirmed,next.message.id);
});

test("被排除的私有原件也不能从共享群历史或上下文中旁路显示",async()=>{
  const f=roomFixture();
  for(const key of ["private","hidden","internal"]){
    const m=notice();message(m)[key]=true;f.events.push(m);
  }
  const history=await f.read();
  assert.equal(history.messages.length,0);
  assert.doesNotMatch(JSON.stringify(history),/private-body/);
  assert.doesNotMatch((await f.context()).context,/private-body/);
});
