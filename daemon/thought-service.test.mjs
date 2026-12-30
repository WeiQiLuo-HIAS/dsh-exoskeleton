import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createThoughtService } from "./thought-service.mjs";
import { createThoughtRuntime, invokeThought } from "./thought-routes.mjs";
import { topicStore } from "./thought-store.mjs";
import { thoughtViewHtml } from "./thought-view.mjs";
import { Script } from "node:vm";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const source={hostId:"codex",sessionId:"creator-private"};
const first={hostId:"other",sessionId:"session-one-private"};
const second={hostId:"other",sessionId:"session-two-private"};
const team=[first,second].map(p=>({...p,kind:"existing_session",label:"同名"}));
const base={action:"create",question:"谁能接着复核？",requestId:"open"};
const read=topicId=>({action:"read",topicId});
const ok=async result=>{
  const answer=await result;
  assert.equal(answer.ok,true,answer.error);
  return answer;
};
const fixture=async work=>{
  const exoHome=mkdtempSync(join(tmpdir(),"exo-thought-store-"));
  const opened=[];
  const open=options=>{
    const s=createThoughtService({exoHome,...options});
    opened.push(s);return s;
  };
  try{await work(open,exoHome);}
  finally{
    for(const s of opened)s.close();
    rmSync(exoHome,{recursive:true,force:true,maxRetries:3});
  }
};

test("未占席发起者也先封存。查证摘要、身份、原地址不会从读写响应漏出",()=>fixture(async open=>{
  const {run}=open();
  const created=await ok(run({...base,participants:team,anonymous:true,blindFirstRound:true,
    reporterSessionId:second.sessionId,origin:{hostId:"forged",sessionId:"wrong"}},source));
  const {topicId}=created;
  const post={action:"post",topicId,text:"尚未公开的预案",requestId:"sealed"};
  assert.equal(created.topic.origin.sessionId,source.sessionId);
  assert.equal((await ok(run(post,source))).seq,undefined);
  await ok(run({action:"verify",topicId,summary:"核对隐含假设",requestId:"verify"},source));
  const write=await ok(run({...post,text:"我的首答"},first));
  const publicReads=[write,await ok(run(read(topicId),second)),await ok(run(read(topicId)))];
  for(const record of publicReads){
    assert.equal(record.topic.blindPending,true);
    assert.equal(record.latestSeq,1);
    assert.doesNotMatch(JSON.stringify(record),/我的首答|尚未公开的预案|核对隐含假设|private|同名/);
  }
  assert.equal((await run({...post,requestId:"second-try"},first)).ok,false);
  assert.equal((await run({action:"rethink",topicId,requestId:"peek"},source)).errorCode,"blind_pending");
  assert.equal((await run({action:"reveal",topicId,requestId:"reveal"},source)).ok,false);
  const opened=await ok(run({action:"pass",topicId,requestId:"no-idea"},second));
  assert.equal(opened.topic.blindPending,false);
  assert.equal(opened.pendingVerifications[0].summary,"核对隐含假设");
  const recovered=await ok(run({action:"check",requestId:"sealed"},source));
  assert.equal(opened.floors[recovered.seq-1].text,post.text);
  assert.equal((await ok(run(post,source))).seq,recovered.seq);
  const conclusion={action:"conclude",topicId,requestId:"report",summary:"按现场记录试验",readUpToSeq:3};
  assert.equal((await run(conclusion,first)).errorCode,"not_manager");
  const final=await ok(run(conclusion,second));
  assert.deepEqual(final.conclusion.unresolvedItems,["核对隐含假设"]);
  assert.equal(final.status,"concluded");
  assert.equal(final.topic.origin,undefined);
  const reveal=await ok(run({action:"reveal",topicId,requestId:"reveal"},source));
  assert.ok(reveal.participants.every(p=>p.label==="同名"));
  assert.doesNotMatch(JSON.stringify(await ok(run(read(topicId),first))),/private/);
}));

test("同题同号重试、不同会话同号、临时断开后回查均分清作者与原楼",()=>fixture(async open=>{
  const a=open(), b=open();
  const question={...base,participants:team};
  const two=await Promise.all([ok(a.run(question,source)),ok(b.run(question,source))]);
  assert.equal(two[0].topicId,two[1].topicId);
  assert.equal(two.filter(r=>r.replay).length,1);
  const topicId=two[0].topicId;
  const payload={topicId,action:"post",text:"一楼的重新判断",requestId:"first",replySeq:1};
  const posts=await Promise.all([ok(a.run(payload,first)),ok(b.run(payload,first)),ok(a.run(payload,second))]);
  assert.deepEqual(posts.map(p=>p.seq),[2,2,3]);
  assert.equal((await a.run({...payload,text:"不同文字"},first)).errorCode,"request_conflict");
  const stranger={hostId:"codex",sessionId:first.sessionId};
  assert.equal((await a.run(read(topicId),stranger)).errorCode,"not_found");
  assert.equal((await a.run(read(topicId),{sessionId:first.sessionId})).errorCode,"identity_required");
  assert.equal((await ok(a.run({action:"check",requestId:"first"},stranger))).recorded,false);
  a.close();b.close();
  const c=open();
  assert.equal((await ok(c.run({action:"check",requestId:"first"},first))).seq,2);
  assert.deepEqual((await ok(c.run({...read(topicId),afterSeq:2},second))).floors.map(p=>p.seq),[3]);
  const topics=await ok(c.run({action:"list",originSessionId:source.sessionId},source));
  assert.equal(topics.topics.length,1);
  assert.equal((await ok(c.run({action:"list",originSessionId:source.sessionId},first))).topics.length,0);
  assert.equal((await ok(c.run(payload,first))).floor.replySeq,1);
}));

test("无目录也能由群成员地址邀请，退群、改投和重放均不再叫醒",()=>fixture(async open=>{
  let active=true;
  const sent=[],resolutions=[];
  const options={resolveParticipant:async info=>{
    resolutions.push(info);
    if(active&&info.roomId==="group-real"&&info.participantId==="member-only")return {...first,label:"同名"};
  },deliver:async info=>{sent.push(info.seat.sessionId);return {ok:true,deliveryPending:true};}};
  const s=open(options);
  const member={kind:"existing_session",participantId:"member-only",hostId:first.hostId};
  const request={...base,origin:{roomId:"group-real"},participants:[member],reporterSeat:"member-only",
    autoRun:true,anonymous:true};
  const {topicId}=await ok(s.run(request,source));
  await s.settle(topicId);
  assert.deepEqual(sent,[first.sessionId]);
  assert.ok(resolutions.length>=2);
  const detail=await ok(s.run(read(topicId),source));
  assert.equal(detail.participants[0].invitation,"queued");
  assert.doesNotMatch(JSON.stringify(detail.participants),/member-only|session-one-private|同名/);
  await ok(s.run({topicId,action:"post",text:"可以先做甲",requestId:"one"},first));
  await ok(s.run({topicId,action:"conclude",summary:"先做甲",readUpToSeq:2,requestId:"result"},first));
  active=false;
  const denied=await s.run(read(topicId),first);
  assert.deepEqual([denied.errorCode,denied.httpStatus],["not_found",404]);
  assert.equal((await ok(s.run({action:"list"},first))).topics.length,0);
  assert.equal((await ok(s.run(request,source))).replay,true);
  await ok(s.run({action:"run",topicId,requestId:"ask-again"},source));
  await s.settle(topicId);
  const after=await ok(s.run(read(topicId),source));
  assert.equal(after.participants[0].state,"failed");
  assert.equal(after.topic.calls,1);
  assert.deepEqual(sent,[first.sessionId]);
  for(const change of [{...request,requestId:"two"},{action:"invite",topicId,participants:[member],requestId:"more"}]) {
    const rejected=await s.run(change,source);
    assert.deepEqual([rejected.errorCode,rejected.httpStatus],["member_not_found",409]);
  }
  assert.equal((await s.run({...request,origin:{},requestId:"three"},source)).errorCode,"room_unavailable");
}));

test("另邀一人只通知新成员，拒绝空名单或其他人的管理动作",()=>fixture(async open=>{
  const sent=[];
  const s=open({deliver:async ({seat})=>{sent.push(seat.sessionId);return {ok:true,readConfirmed:true};}});
  const {topicId}=await ok(s.run({...base,participants:[first]},source));
  await ok(s.run({action:"invite",topicId,participants:team,autoRun:true,requestId:"invite"},source));
  await s.settle(topicId);
  const view=await ok(s.run(read(topicId),source));
  assert.equal(view.participants[1].invitation,"read");
  const noNew=await ok(s.run({action:"invite",topicId,participants:team,autoRun:true,requestId:"repeat"},source));
  assert.equal(noNew.topic.calls,1);
  await ok(s.run({action:"post",topicId,text:"我已回应。",requestId:"answer"},second));
  const repeat=await ok(s.run({action:"notify",topicId,seatIds:[view.participants[1].id],requestId:"again"},source));
  assert.equal(repeat.topic.calls,1);
  assert.equal(repeat.topic.rounds,1);
  for(const action of ["notify","run"])assert.equal((await s.run({action,topicId,seatIds:[],requestId:action},source)).ok,false);
  assert.equal((await s.run({action:"conclude",topicId,summary:"假报告",requestId:"fake",readUpToSeq:1},first)).errorCode,"not_manager");
  assert.equal((await s.run({action:"post",topicId,text:"改方向",asOwner:true,requestId:"dir"},first)).ok,false);
  assert.deepEqual(sent,[second.sessionId]);
}));

test("无回执与排队分开。重启、同号查询、换号回传都不会重复投递旧结论",()=>fixture(async open=>{
  let attempts=0;
  const options={deliver:async ({topic})=>{
    assert.equal(topic.origin.sessionId,source.sessionId);
    if(++attempts===1)throw Error("lost");
    return {ok:true,deliveryPending:true};
  }};
  const a=open(options);
  const {topicId}=await ok(a.run(base,source));
  const answer={action:"conclude",topicId,requestId:"answer",summary:"旧选择",readUpToSeq:1};
  await ok(a.run(answer,source));
  const send={action:"return",topicId,requestId:"send"};
  assert.equal((await ok(a.run(send,source))).delivery,"unknown");
  a.close();
  const b=open(options);
  assert.equal((await ok(b.run(send,source))).delivery,"unknown");
  assert.equal((await b.run({...send,requestId:"again"},source)).errorCode,"already_returned");
  const add=await ok(b.run({action:"post",topicId,requestId:"condition",text:"预算降到五百元",fact:true},source));
  assert.equal(add.conclusion.stale,true);
  assert.equal((await b.run({...send,requestId:"new"},source)).ok,false);
  assert.equal((await b.run({...answer,requestId:"answer-new"},source)).errorCode,"new_posts");
  await ok(b.run({...answer,requestId:"answer-new",summary:"新选择",readUpToSeq:add.latestSeq},source));
  assert.equal((await ok(b.run({...send,requestId:"new"},source))).delivery,"queued");
  assert.equal((await ok(b.run({action:"check",requestId:"send"},source))).delivery,"unknown");
  assert.equal(attempts,2);
}));

test("进程中断保留原件，恢复只核对，不把旧调用重投",()=>fixture(async (open,dir)=>{
  const s=open();
  const {topicId}=await ok(s.run(base,source));
  s.close();
  const store=topicStore(dir);
  try{
    store.transact(topicId,t=>{
      t.state="discussing";
      t.job={pid:0,id:"lost",action:"run"};
      return {topic:t};
    });
  }finally{store.close();}
  const b=open();
  assert.equal((await ok(b.run({action:"list"},source))).topics[0].state,"paused");
  assert.equal((await ok(b.run(base,source))).replay,true);
  const resumed=await ok(b.run({action:"resume",topicId,requestId:"resume"},source));
  assert.equal(resumed.topic.calls,0);
  assert.equal(resumed.state,"open");
}));

test("文件名和本机路径不能替代已上传的附件，拒绝后不占请求号或新增楼层",()=>fixture(async open=>{
  const {run}=open();
  for(const attachments of [["image.png"],{path:"x"}]) {
    assert.equal((await run({...base,attachments})).errorCode,"attachments_unsupported");
    assert.equal((await ok(run({action:"check",requestId:base.requestId}))).recorded,false);
  }
  const {topicId}=await ok(run(base));
  const sent=await run({action:"post",topicId,text:"带图",requestId:"pic",attachments:["x"]});
  assert.equal(sent.errorCode,"attachments_unsupported");
  assert.equal((await ok(run(read(topicId)))).latestSeq,1);
}));

test("无新增楼层时，早前已读游标仍能在公开后拿到待核项，不能重复邀请本人",()=>fixture(async open=>{
  const sent=[];
  const s=open({deliver:async msg=>{sent.push(msg);return {ok:true};}});
  const {topicId,participants}=await ok(s.run({...base,participants:[source,first],blindFirstRound:true},source));
  const ask={action:"notify",topicId,seatIds:[participants[0].id],requestId:"self"};
  assert.equal((await ok(s.run(ask,source))).topic.calls,0);
  await ok(s.run({action:"verify",topicId,requestId:"v",summary:"现场还缺路由回执"},source));
  const before=await ok(s.run(read(topicId),first));
  assert.deepEqual(before.pendingVerifications,[]);
  await ok(s.run({action:"pass",topicId,requestId:"pass-a"},source));
  await ok(s.run({action:"pass",topicId,requestId:"pass-b"},first));
  const after=await ok(s.run({...read(topicId),afterSeq:before.latestSeq},first));
  assert.equal(after.topic.blindPending,false);
  assert.equal(after.latestSeq,before.latestSeq);
  assert.deepEqual(after.floors,[]);
  assert.equal(after.pendingVerifications[0].summary,"现场还缺路由回执");
  assert.equal(sent.length,0);
}));

test("P1-3: 群聊发起的专题讨论暴露 returnAvailable/returnTargetKind='room'，可将结论静默发回原群且防重复回传",()=>fixture(async(_open,exoHome)=>{
  const groupCalls=[];
  let failMissingReplyOnce=false;
  const group={
    async run(payload){
      groupCalls.push(payload);
      if(payload.action==="send"){
        if(failMissingReplyOnce&&payload.replyTo){
          failMissingReplyOnce=false;
          return {ok:false,error:"请回复本群已有消息。"};
        }
        return {ok:true,message:{id:"room-ret-"+groupCalls.length,text:payload.text,replyTo:payload.replyTo}};
      }
      return {ok:true,participants:[]};
    },
  };
  const openRuntime=()=>createThoughtRuntime({exoHome,hosts:new Map(),group});
  let rt=openRuntime();
  try{
    const created=await ok(invokeThought(rt,{
      action:"create",
      question:"群聊方案怎么定？",
      title:"方案讨论",
      origin:{clientKind:"room",roomId:"group-demo",messageId:"room-orig-1"},
      requestId:"room-create-1",
    }));
    assert.equal(created.topic.returnAvailable,true);
    assert.equal(created.topic.returnTargetKind,"room");

    const {topicId}=created;
    const concluded=await ok(invokeThought(rt,{
      action:"conclude",
      topicId,
      summary:"采用方案 B，先补齐测试再发版。",
      unresolvedItems:["确认回滚脚本"],
      readUpToSeq:1,
      requestId:"room-conclude-1",
    }));
    assert.equal(concluded.topic.returnAvailable,true);
    assert.equal(concluded.topic.returnTargetKind,"room");

    // Non-owner cannot return room-originated topic back to room
    const denied=await invokeThought(rt,{action:"return",topicId,requestId:"room-return-denied"},first);
    assert.equal(denied.ok,false);

    // Owner returns conclusion back to origin room silently (no broadcast, no targets)
    const returned=await ok(invokeThought(rt,{action:"return",topicId,requestId:"room-return-1"}));
    assert.equal(returned.delivery,"sent");
    assert.equal(groupCalls.length,1);
    assert.equal(groupCalls[0].action,"send");
    assert.equal(groupCalls[0].workspaceDir,"group-demo");
    assert.equal(groupCalls[0].replyTo,"room-orig-1");
    assert.equal(groupCalls[0].broadcast,undefined);
    assert.equal(groupCalls[0].targets,undefined);
    assert.match(groupCalls[0].text,/一起想想结论.*采用方案 B.*确认回滚脚本/s);

    // Reopen runtime: same requestId replays idempotently, new requestId rejects as already_returned
    rt.close();
    rt=openRuntime();
    const replayed=await ok(invokeThought(rt,{action:"return",topicId,requestId:"room-return-1"}));
    assert.equal(replayed.replay,true);
    assert.equal(replayed.delivery,"sent");
    assert.equal(groupCalls.length,1);
    const dup=await invokeThought(rt,{action:"return",topicId,requestId:"room-return-dup"});
    assert.equal(dup.errorCode,"already_returned");
    assert.equal(groupCalls.length,1);

    // Fallback when origin.messageId no longer exists in room: cleanly retries without replyTo
    failMissingReplyOnce=true;
    const created2=await ok(invokeThought(rt,{
      action:"create",
      question:"第二轮讨论",
      origin:{clientKind:"room",roomId:"group-demo",messageId:"room-pruned-msg"},
      requestId:"room-create-2",
    }));
    await ok(invokeThought(rt,{
      action:"conclude",
      topicId:created2.topicId,
      summary:"精简方案已拍板。",
      readUpToSeq:1,
      requestId:"room-conclude-2",
    }));
    const ret2=await ok(invokeThought(rt,{action:"return",topicId:created2.topicId,requestId:"room-return-2"}));
    assert.equal(ret2.delivery,"sent");
    assert.equal(groupCalls.length,3);
    assert.equal(groupCalls[1].replyTo,"room-pruned-msg");
    assert.equal(groupCalls[2].replyTo,undefined);
    assert.equal(groupCalls[2].workspaceDir,"group-demo");
  }finally{
    rt.close();
  }
}));

test("P1-3: thought-view 在 returnTargetKind='room' 时显示「将结论发回原群」并在回传后更新状态",async()=>{
  class El {
    constructor(tag){this.tag=tag;this.children=[];this.value="";this.checked=false;this.hidden=false;this.open=false;this.text="";this.attributes={};this.scrollHeight=400;}
    get textContent(){return this.text+this.children.map(c=>c.textContent).join("");}
    set textContent(t){this.children=[];this.text=t;}
    get childElementCount(){return this.children.length;}
    get firstChild(){return this.children[0];}
    setAttribute(k,v){this.attributes[k]=v;}
    append(...nodes){for(const n of nodes){n.remove();n.parent=this;this.children.push(n);}}
    after(item){this.parent?.append(item);}
    remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);this.parent=null;}
    replaceChildren(...nodes){this.textContent="";this.append(...nodes);}
    querySelector(tag){return this.children.find(c=>c.tag===tag);}
    closest(){return null;}
    click(){if(!this.disabled)this.onclick?.();}
    focus(){this.focused=true;}
    scrollIntoView(){}
    showModal(){this.open=true;}
    close(){this.open=false;this.onclose?.();}
  }
  const html=thoughtViewHtml();
  const nodes=new Map();
  for(const m of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"/g)) nodes.set(m[2],new El(m[1]));
  const $=id=>nodes.get(id), calls=[], listeners={};
  const win={addEventListener:(n,cb)=>{listeners[n]=cb;},dispatchEvent:ev=>listeners[ev.type]?.(ev)};
  const location={href:"http://localhost/rooms?workspaceDir=group-demo",hash:""};
  let delivery="";
  const script=html.match(/<script data-thought-client>([\s\S]*?)<\/script>/)[1];
  new Script(script).runInNewContext({
    document:{getElementById:$,createElement:t=>new El(t),body:new El("body")},
    location,history:{replaceState(){}},window:win,URL,URLSearchParams,AbortSignal,Event,
    crypto:{randomUUID:()=>"00000000-0000-4000-8000-000000000001"},
    Option:class extends El{constructor(l,v){super("option");this.textContent=l;this.value=v;}},
    async fetch(_path,opts){
      const q=JSON.parse(opts.body);
      calls.push(q);
      if(q.action==="return") delivery="sent";
      return {ok:true,json:async()=>({ok:true,topic:{
        id:"room-topic-1",title:"方案讨论",state:"concluded",question:"群聊方案怎么定？",
        canManage:true,returnAvailable:true,returnTargetKind:"room",
        origin:{clientKind:"room",roomId:"group-demo",messageId:"room-orig-1"},
        delivery:delivery||undefined,
        posts:[{seq:1,kind:"question",text:"群聊方案怎么定？"}],
        seats:[],
        conclusion:{summary:"采用方案 B",seq:2,readUpToSeq:1,stale:false},
      }})};
    },
  });
  win.openThoughtTopic("room-topic-1");
  await new Promise(r=>setImmediate(r));
  const btn=$("thResult").querySelector("button");
  assert.ok(btn,"should render return-to-room button");
  assert.equal(btn.textContent,"将结论发回原群");
  btn.click();
  await new Promise(r=>setImmediate(r));
  assert.equal(calls.at(-1).action,"return");
  assert.equal($("thResult").querySelector("button"),undefined);
  assert.match($("thResult").textContent,/已发回原群/);
});
