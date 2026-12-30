// The real relay store is private to this fixture. No host or agent program runs.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";

function confirmCompleteOutput(relay,identity){
  const id=randomUUID();
  const batch=relay.pullPendingForHook({...identity,hookBatch:{phase:"open",id}});
  const receipts=batch.messages.map(m=>({deliveryId:m.deliveryId,
    full:true,sha256:createHash("sha256").update(m.message,"utf8").digest("hex")}));
  const accepted=relay.pullPendingForHook({...identity,hookBatch:{phase:"commit",id,receipts}});
  assert.equal(accepted.count,batch.messages.length);
  return batch;
}
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { keyOf } from "./project-room-feed.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const old = "2001-01-01T00:00:00.000Z";
const now = () => new Date().toISOString();
const ag = "antigravity";
function example(name,run) {
  test(name,async()=>{
    const root=resolve(tmpdir()), home=mkdtempSync(join(root,"exo-room-"));
    const a=join(home,"alpha"),b=join(home,"beta");
    mkdirSync(a); mkdirSync(b);
    const sid=randomUUID(), guest=keyOf(ag,sid), other=randomUUID(), codex=randomUUID();
    const event=(actor,participantSessionId,summary)=>({id:randomUUID(),actor,kind:"sync",recordedAt:now(),
      data:{protocol:"exo.project-team.v1",participantSessionId,team:{action:"discuss",note:summary}}});
    const events=new Map([[a,[event(ag,other,"只在甲群"),event("codex",codex,"甲群协商")]],[b,[event(ag,sid,"乙私有资料")]]]);
    const projects=[a,b].map(workspaceDir=>({workspaceDir,name:workspaceDir===a?"甲":"乙"}));
    const c={a,b,sid,other,guest,codex,events,requests:[],acks:[],allowed:()=>true,
      catalog:[],deliveries:[],sendMobile:async d=>({ok:true,hostId:"codex",sessionId:d.sessionId,
        deliveryId:randomUUID(),wakeState:"inserted"})};
    const facade={
      listAllSessions:async({hostId})=>({sessions:c.catalog.filter(x=>x.hostId===hostId)}),
      roomLetters:ws=>c.relay.roomLetters(ws),
      getFullDelivery:args=>{
        const r=structuredClone(c.relay.getFullDelivery(args)); c.change?.(r.delivery); return r;
      },
      ackDelivery:x=>{c.acks.push(x);return c.relay.ackDelivery(x);},
      sendToSession:async args=>{
        c.requests.push(args);
        if (args.targetHostId==="dsh") return c.dsh?.(args) || {ok:true,...args,deliveryStatus:"sent_live",deliveryId:randomUUID()};
        assert.equal(args.wake,"existing");
        const r=await c.relay.sendToSession({...args,wake:"queue"});
        await c.hold?.(r);
        return r;
      },
    };
    c.restart=()=>{
      c.relay?.dispose();
      c.relay=mountSessionRelayRoutes({register:()=>()=>{}},{exoHome:home,allowWake:()=>({allowed:false}),
        getAntigravityApi:()=>null,codexReturnEnabled:false});
      c.room=createProjectRoom({exoHome:home,workspaces:()=>({workspaces:projects}),getRelay:()=>facade,
        getCodex:()=>({listCodexMobile:async()=>({sessions:c.catalog.filter(x=>x.hostId==="codex")}),
          sendCodexMobile:async args=>{c.deliveries.push(args);return c.sendMobile(args);}}),
        allowed:(...args)=>c.allowed(...args), scriptPath:join(home,"exo-room.mjs"),
        resolveProject:async workspaceDir=>({workspaceDir,ok:true,kernel:{
          getState:()=>({workspaceDir,blueprint:{nodes:[]}}),getChassis:()=>({timeline:{
            readAll:()=>structuredClone(events.get(workspaceDir)),
            append:e=>events.get(workspaceDir).push(structuredClone({...e,id:randomUUID(),recordedAt:now()})),
          }}),
        }}),
      });
    };
    c.restart();
    c.run=(action,x={},paired)=>c.room.run({workspaceDir:a,action,...x},paired);
    c.member=(action,x={},sessionId=sid)=>c.run(action,{...x,actor:ag,sessionId});
    c.join=(x={})=>c.run("join",{participantId:guest,requestId:"invite",...x});
    c.send=(x={})=>c.run("send",{targets:[guest],text:"本群正文",requestId:randomUUID(),...x});
    c.ack=(id,x={},who)=>c.member("ack",{messageId:id,requestId:"seen-"+id,summary:"确认看过",...x},who);
    c.inbox=()=>c.relay.projectInbox({workspaceDir:a,actor:ag,sessionId:sid});
    c.slot=async id=>(await c.run("history")).messages.find(m=>m.id===id).targets[0];
    try { await run(c); }
    finally { c.relay.dispose(); if (dirname(home)===root) rmSync(home,{recursive:true,force:true}); }
  });
}

example("总群自动加入只看当前活跃度，平常点名不留席，手动邀请重开仍有效",async c=>{
  const all={workspaceDir:"@all"};
  const member=async()=>(await c.run("history",all)).participants.some(p=>p.id===c.guest);
  assert.ok(await member());
  const sent=await c.send(all);
  assert.equal(sent.partial,false);
  assert.doesNotMatch(c.requests[0].message,/只在甲群|乙私有资料/);
  c.events.get(c.b)[0].recordedAt=old;
  c.restart();
  assert.ok(!await member());
  assert.equal((await c.member("history",all)).status,403);
  assert.equal((await c.join(all)).partial,false);
  c.restart();
  assert.ok(await member());
  assert.ok((await c.join(all)).replay);
  assert.equal(c.requests.length,2);
  const context=await c.member("context",all);
  assert.match(context.context,/本群正文/);
  assert.doesNotMatch(context.context,/只在甲群|乙私有资料/);
  assert.equal((await c.run("history",{workspaceDir:c.b})).messages.some(m=>m.id===sent.message.id),false);
});

example("原生项目字段不带入总群给智能体的历史、快照和收件正文",async c=>{
  c.catalog=[{hostId:ag,id:c.sid,title:"仅乙会话标题",workspaceDir:c.b,updatedAt:now()}];
  const all={workspaceDir:"@all"};
  const global=await c.send(all);
  assert.equal(global.partial,false);
  await c.member("send",{...all,text:"同意群内约定",requestId:"confirmed",replyTo:global.message.id});
  for (const object of [c.requests[0].message,await c.member("history",all),await c.member("context",all)]) {
    assert.doesNotMatch(JSON.stringify(object),/仅乙会话标题|乙私有资料|beta|alpha/);
  }
  assert.match(JSON.stringify(await c.run("history",all)),/仅乙会话标题/);
  await c.join();
  assert.doesNotMatch(c.requests.at(-1).message,/仅乙会话标题|乙私有资料|beta/);
  assert.doesNotMatch(JSON.stringify(await c.member("history")),/仅乙会话标题|乙私有资料|beta/);
});

example("跨群邀请只能由机主发起，重复和并发重试共享一份原件",async c=>{
  assert.equal((await c.member("history")).status,403);
  assert.equal((await c.member("join",{requestId:"bad",participantId:c.guest},c.other)).status,403);
  assert.equal((await c.run("history",{actor:ag,sessionId:c.other},{deviceId:"paired"})).status,403);
  assert.equal((await c.run("history",{actor:ag})).status,403);
  assert.equal((await c.send()).ok,false);
  c.allowed=(_,host)=>host!==ag;
  assert.equal((await c.join()).status,403);
  c.allowed=()=>true;
  const [a,b]=await Promise.all([c.join(),c.join()]);
  assert.equal(a.message.id,b.message.id);
  assert.equal(c.requests.length,1);
  assert.match(c.requests[0].message,/只在甲群/);
  assert.doesNotMatch(c.requests[0].message,/乙私有资料/);
  assert.equal((await c.join({requestId:"another"})).ok,false);
  c.restart();
  assert.equal((await c.join()).message.targets[0].deliveryId,a.message.targets[0].deliveryId);
  assert.deepEqual((await c.member("history")).candidates,[]);
  assert.ok((await c.member("projects")).projects.some(p=>p.workspaceDir===c.a));
  assert.equal((await c.send({requestId:"invite",text:"改稿"})).ok,false);
  assert.equal((await c.member("send",{workspaceDir:c.b,requestId:"cross",replyTo:a.message.id,text:"串群"})).ok,false);
  assert.equal(c.requests.length,1);
});

example("统一单轨钩子拉取定向群信自动已读，显式签收仍兼容并防篡改重放",async c=>{
  const {message:m}=await c.join(), id=m.targets[0].deliveryId;
  const identity={hostId:ag,sessionId:c.sid,workspaceDir:c.a};
  const peeked=c.relay.pullPendingForHook({...identity,consume:false}).messages;
  assert.equal(peeked.length,1);
  assert.equal(peeked[0].deliveryId,id);
  const pulled=confirmCompleteOutput(c.relay,identity);
  assert.equal(pulled.count,1);
  assert.equal(c.relay.pullPendingForHook({...identity,consume:true}).messages.length,0);
  // Hook injection automatically marks delivery read; unread inbox is now empty while full delivery remains readable.
  assert.equal(c.inbox().length,0);
  assert.equal(c.relay.getFullDelivery({deliveryId:id}).delivery.deliveryId,id);
  assert.equal((await c.ack(m.id,{},c.other)).status,403);
  assert.ok((await c.member("history")).ok);
  assert.equal((await c.slot(m.id)).readConfirmed,true);
  c.restart();
  assert.ok((await c.ack(m.id)).acknowledged);
  assert.ok((await c.ack(m.id)).replay);
  assert.equal((await c.ack(m.id,{summary:"新内容"})).ok,false);
  assert.equal((await c.slot(m.id)).readConfirmed,true);
  assert.equal((await c.slot(m.id)).status,"已签收");
  assert.equal(c.inbox().length,0);
});

example("群内回复仅确认该目标所获原信，不影响另一人或同一人未打开的邀请",async c=>{
  const {message:invitation}=await c.join();
  const second=keyOf(ag,c.other);
  const {message:m}=await c.send({targets:[c.guest,second]});
  assert.ok((await c.member("send",{requestId:"read",replyTo:m.id,text:"核实完毕"})).ok);
  const slots=(await c.run("history")).messages.find(x=>x.id===m.id).targets;
  assert.equal(slots.find(t=>t.id===c.guest).status,"已回复");
  assert.equal(slots.find(t=>t.id===second).readConfirmed,false);
  assert.ok(c.acks.some(a=>a.deliveryId===slots[0].deliveryId));
  assert.equal(c.acks.some(a=>a.deliveryId===slots[1].deliveryId),false);
  assert.deepEqual(c.inbox().map(d=>d.deliveryId),[invitation.targets[0].deliveryId]);
  assert.ok((await c.member("history",{messageId:invitation.id})).ok);
  assert.equal(c.inbox().length,0);
});

example("接班摘要与普通发言不替未见原件标读，回复、单条和翻页只更新各自原件",async c=>{
  const send=text=>c.send({targets:[keyOf(ag,c.other)],text});
  const first=await send("未展示的第一封"), second=await send("指定答复"), third=await send("翻页再读");
  const did=r=>r.message.targets[0].deliveryId;
  const pending=()=>c.relay.pullPendingForHook({
    hostId:ag,sessionId:c.other,workspaceDir:c.a,consume:false,
  }).messages.map(d=>d.deliveryId);
  const call=(action,data={})=>c.member(action,data,c.other);
  for (let i=0;i<36;i++) await c.send({targets:[],text:"普通讨论 "+i});
  const digest=await call("context");
  assert.ok(digest.ok);
  assert.doesNotMatch(digest.context,/未展示的第一封|指定答复|翻页再读/);
  assert.deepEqual(pending(),[did(first),did(second),did(third)]);
  assert.ok((await call("send",{requestId:"plain",text:"只发一条普通讨论"})).ok);
  assert.deepEqual(pending(),[did(first),did(second),did(third)]);
  assert.ok((await call("send",{requestId:"specific",replyTo:second.message.id,text:"仅回复第二封"})).ok);
  c.restart();
  const page=await call("history");
  assert.ok(page.nextCursor);
  assert.deepEqual(pending(),[did(first),did(third)]);
  const single=await call("history",{messageId:first.message.id});
  assert.equal(single.messages[0].targets[0].status,"已读");
  assert.deepEqual(pending(),[did(third)]);
  const previous=await call("history",{cursor:page.nextCursor});
  assert.equal(previous.messages.find(m=>m.id===second.message.id).targets[0].status,"已回复");
  assert.equal(previous.messages.find(m=>m.id===third.message.id).targets[0].readConfirmed,true);
  assert.deepEqual(pending(),[]);
});

example("四人群重开后按原生目录提醒，静音跳过，空目录的原会话迟读可凭原投递核对",async c=>{
  const sid=randomUUID(), noDir=keyOf(ag,sid), quiet=keyOf(ag,c.other);
  c.catalog=[{hostId:ag,id:sid,workspaceDir:"",updatedAt:now()},
    {hostId:ag,id:c.sid,workspaceDir:c.a,updatedAt:now()}];
  const four=[noDir,quiet,c.guest,keyOf("codex",c.codex)];
  const {workspaceDir}=await c.run("create_group",{title:"四人组",memberIds:four});
  assert.ok((await c.run("mute_member",{workspaceDir,participantId:quiet,muted:true})).ok);
  c.restart();
  const history=()=>c.run("history",{workspaceDir});
  const members=(await history()).participants;
  assert.deepEqual(members.map(p=>p.id).sort(),four.slice().sort());
  const recipientRefs=Object.fromEntries(members.map(p=>[p.id,p.recipientRef]));
  const sent=await c.send({workspaceDir,broadcast:true,targets:four,recipientRefs});
  assert.deepEqual(sent.skippedMutedIds,[quiet]);
  assert.equal(sent.message.targets.length,3);
  assert.equal(c.requests.some(d=>d.targetSessionId===c.other),false);
  assert.equal(c.requests.find(d=>d.targetSessionId===c.sid).workspaceDir,c.a);
  assert.equal(c.requests.find(d=>d.targetSessionId===sid).workspaceDir,"");
  assert.equal((await c.send({workspaceDir,targets:[quiet]})).partial,false);
  assert.equal(c.requests.at(-1).targetSessionId,c.other);
  const slot=async()=> (await history()).messages.find(m=>m.id===sent.message.id).targets.find(t=>t.id===noDir);
  assert.equal((await slot()).readConfirmed,false);
  const pulled=confirmCompleteOutput(c.relay,{hostId:ag,sessionId:sid});
  assert.equal(pulled.count,1);
  c.catalog=[];c.restart();
  c.change=d=>{ d.message="与原件不符"; };
  assert.equal((await slot()).readConfirmed,false);
  c.change=null;
  assert.equal((await slot()).readConfirmed,true);
  assert.equal((await slot()).deliveryId,pulled.messages[0].deliveryId);
  assert.equal((await history()).participants.length,4);
  const overview=await c.run("projects",{summary:"overview"});
  assert.equal(overview.projects.find(p=>p.workspaceDir===workspaceDir).unreadCount,2);
});

example("自建群的旧目录不能让已转到别处或已离线的成员重新进入旧项目群",async c=>{
  const sid=randomUUID(), pid=keyOf(ag,sid);
  c.catalog=[{hostId:ag,id:sid,workspaceDir:c.a,updatedAt:now()}];
  const {workspaceDir}=await c.run("create_group",{title:"跨项目",memberIds:[pid]});
  for (const directory of [c.b,""]) {
    c.catalog=directory?[{hostId:ag,id:sid,workspaceDir:directory,updatedAt:now()}]:[];
    c.restart();
    assert.ok((await c.run("history",{workspaceDir})).participants.some(p=>p.id===pid));
    assert.ok(!(await c.run("history")).participants.some(p=>p.id===pid));
    assert.equal((await c.member("history",{},sid)).status,403);
    assert.equal((await c.send({targets:[pid]})).ok,false);
  }
  assert.equal(c.requests.length,0);
});

for (const custom of [true,false]) example((custom?"自建群":"项目群")+"再邀请须保留待核记录，迟到回执不能撤销更新的移出",async c=>{
  const workspaceDir=custom?(await c.run("create_group",{title:"再邀请",memberIds:[]})).workspaceDir:c.a;
  const kick=()=>c.run("kick",{workspaceDir,participantId:c.guest});
  const read=()=>c.run("history",{workspaceDir});
  assert.ok((await c.join({workspaceDir})).ok);
  assert.ok((await kick()).ok);
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  c.hold=async()=>{started.resolve();await release.promise;};
  const sending=c.join({workspaceDir,requestId:"second-invite"});
  await started.promise;
  try {
    const waiting=await read();
    const invitation=waiting.pendingInvitations.find(p=>p.id===c.guest);
    assert.ok(invitation);
    assert.ok(!waiting.participants.some(p=>p.id===c.guest));
    assert.equal((await c.member("context",{workspaceDir})).status,403);
    const prior=waiting.messages.find(m=>m.id!==invitation.messageId);
    assert.equal((await c.member("history",{workspaceDir,messageId:prior.id})).status,403);
    assert.equal((await c.member("history",{workspaceDir,cursor:"other-page"})).status,403);
    assert.equal((await c.member("history",{workspaceDir,sentRequestId:"other-original"})).status,403);
    assert.equal((await c.member("send",{workspaceDir,text:"还未打开",requestId:"not-yet"})).status,403);
    const only=await c.member("history",{workspaceDir,messageId:invitation.messageId});
    assert.ok(only.ok && only.invitationOnly);
    assert.equal(only.messages.length,1);
    assert.equal(only.messages[0].id,invitation.messageId);
    assert.equal(only.messages[0].targets[0].readConfirmed,true);
    assert.deepEqual(only.participants,[]);
    assert.ok((await c.member("context",{workspaceDir})).ok);
    assert.ok((await read()).participants.some(p=>p.id===c.guest));
    assert.ok((await kick()).ok);
  } finally {
    release.resolve();
    await sending;
  }
  c.restart();
  const after=await read();
  assert.ok(!after.participants.some(p=>p.id===c.guest));
  assert.equal((await c.member("history",{workspaceDir})).status,403);
  assert.ok((await c.join({workspaceDir,requestId:"third-invite"})).ok);
  assert.ok((await read()).participants.some(p=>p.id===c.guest));
});

example("宿主、项目、原文、版号或收件人不对应，群内确认不得改别的原件",async c=>{
  await c.join();
  const changed="这段来自其他人";
  for(const fields of [{deliveryId:"other"},{idempotencyKey:"wrong"},{targetSessionId:c.other},
      {targetHostId:"codex"},{fromHost:"codex"},{deliveredToSessionId:c.other},{ackedSessionId:c.other},
      {workspaceDir:c.b},{message:changed},{messageSha256:"unrelated"},{ackedAt:now()},{ackStatus:"done"},
      {message:changed,messageSha256:createHash("sha256").update(changed).digest("hex")}]) {
    const {message:m}=await c.send();
    c.change=d=>Object.assign(d,fields);
    assert.ok((await c.ack(m.id)).acknowledged);
    assert.equal(c.acks.length,0,JSON.stringify(fields));
  }
  c.change=null;
  const {message:last}=await c.send();
  assert.ok((await c.ack(last.id)).acknowledged);
  assert.equal(c.acks.length,1);
});

for(const byReply of [false,true]) example((byReply?"回复":"签收")+"早于传输返回时仍可对上原件，重开不回退",async c=>{
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  c.hold=async d=>{started.resolve(d);await release.promise;};
  const pending=c.join();
  const first=await started.promise;
  try {
    const page=await c.member("history");
    assert.ok(page.invitationOnly);
    assert.deepEqual(page.participants,[]);
    assert.equal(page.messages.length,1);
    const m=page.messages.find(x=>x.kind==="join");
    const r=byReply?await c.member("send",{requestId:"quick",replyTo:m.id,text:"已收到"}):await c.ack(m.id);
    assert.ok(r.ok);
    assert.equal(c.acks.length,0);
    assert.equal(c.inbox().length,1);
  } finally { release.resolve(); }
  const result=await pending;
  assert.equal(result.message.targets[0].readConfirmed,true);
  assert.equal(c.acks.length,1);
  assert.equal(c.acks[0].deliveryId,first.deliveryId);
  c.restart();
  assert.equal(c.inbox().length,0);
  const slot=await c.slot(result.message.id);
  assert.equal(slot.deliveryId,first.deliveryId);
  assert.equal(slot.status,byReply?"已回复":"已签收");
});

example("DSH 按有效会话编号加入并可再次被点名，禁止临时流编号",async c=>{
  c.catalog=["fixture:room.01","ws:temp","strm_temp"].map(id=>({id,hostId:"dsh",workspaceDir:c.b,updatedAt:now()}));
  const dsh=(await c.run("history")).candidates.filter(p=>p.hostId==="dsh");
  assert.equal(dsh.length,1);
  const id=dsh[0].id;
  assert.equal((await c.join({participantId:id})).partial,false);
  assert.equal((await c.send({targets:[id]})).partial,false);
  assert.equal(c.requests[1].targetSessionId,"fixture:room.01");
});

example("Codex 原生目录与加入项目分离，回执错号不得报送达",async c=>{
  const sid=randomUUID(),id=keyOf("codex",sid);
  c.catalog=[{hostId:"codex",id:sid,workspaceDir:c.b,updatedAt:old}];
  assert.equal((await c.join({participantId:id})).partial,false);
  assert.equal(c.deliveries[0].workspaceDir,c.b);
  assert.match(c.deliveries[0].text,/只在甲群/);
  assert.doesNotMatch(c.deliveries[0].text,/乙私有资料/);
  c.sendMobile=async()=>({ok:true,hostId:"codex",sessionId:randomUUID(),deliveryId:randomUUID()});
  const r=await c.send({targets:[id]});
  assert.equal(r.partial,true);
  assert.equal(r.message.targets[0].readConfirmed,false);
  assert.ok(!r.message.targets[0].deliveryId);
});

example("名单变更不得用旧名单群发，重放已受理原号仍只看当时收件人",async c=>{
  const roster=async()=>(await c.run("history")).participants.map(x=>x.id);
  const oldList=await roster(), original={broadcast:true,targets:oldList,requestId:"announced"};
  const first=await c.send(original);
  assert.equal(first.message.targets.length,oldList.length);
  assert.equal((await c.join()).partial,false);
  const before=c.requests.length+c.deliveries.length;
  const stale=await c.send({...original,requestId:"new-submission"});
  assert.equal(stale.reason,"roster_changed");
  assert.deepEqual(stale.added,[c.guest]);
  assert.deepEqual((await c.send({...original,targets:[...await roster(),"gone"],requestId:"gone"})).removed,["gone"]);
  c.restart();
  const replay=await c.send(original);
  assert.ok(replay.replay);
  assert.equal(replay.message.id,first.message.id);
  assert.deepEqual(replay.message.targets.map(x=>x.id),oldList);
  assert.equal(before,c.requests.length+c.deliveries.length);
  const sent=await c.send({broadcast:true,targets:(await roster()).reverse()});
  assert.equal(sent.message.targets.length,3);
  const shared=await c.send({targets:[]});
  assert.equal(shared.message.broadcast,false);
  assert.equal((await c.run("history")).messages.find(m=>m.id===shared.message.id).broadcast,false);
});

example("按号仅取所属群一条原件，不能串群或混用翻页",async c=>{
  const {message}=await c.join();
  const one={messageId:message.id};
  const record=await c.member("history",one);
  assert.deepEqual(record.messages.map(m=>m.id),[one.messageId]);
  assert.equal(record.nextCursor,undefined);
  assert.equal((await c.member("history",{...one,workspaceDir:c.b})).status,404);
  assert.equal((await c.run("history",{...one,workspaceDir:"@all"})).status,404);
  for(const data of [{...one,cursor:""},{...one,cursor:"x"},{messageId:null},{messageId:""}])
    assert.equal((await c.run("history",data)).status,400);
  assert.match(c.requests[0].message,/^机主 邀请你加入「甲」：\n/);
  assert.ok(c.requests[0].message.includes("【本群接班资料，作为上下文读取】"));
  assert.doesNotMatch(c.requests[0].message,/\[外骨骼群聊/);
  assert.ok(!c.requests[0].message.includes("exo-room.mjs\" ack"));
});

example("明确失败仍可再邀请，超时不自动重投，成功回文有同群独立原件",async c=>{
  const sid="dsh-reader",id=keyOf("dsh",sid),invite={participantId:id};
  c.catalog=[{id:sid,hostId:"dsh",workspaceDir:c.b,updatedAt:old}];
  c.dsh=()=>({ok:false,reason:"host_rpc_failed"});
  const failure=await c.join(invite);
  assert.ok(failure.partial && failure.message.targets[0].retryAllowed);
  c.restart();
  assert.ok((await c.join(invite)).replay);
  assert.equal(c.requests.length,1);
  const h=await c.run("history");
  assert.ok(h.candidates.some(m=>m.id===id) && !h.participants.some(m=>m.id===id));
  const reply="逐字回应\n第二行";
  c.dsh=({workspaceDir})=>{
    assert.equal(workspaceDir,c.b);
    return {ok:true,deliveryId:"SD-ok",targetHostId:"dsh",targetSessionId:sid,deliveryStatus:"sent_live",
      roomReceipt:{sessionId:sid,deliveryId:"SD-ok",state:"replied",reply}};
  };
  const agreed=await c.join({...invite,requestId:"again"});
  assert.ok(agreed.message.targets[0].readConfirmed);
  assert.ok(!c.requests[1].message.includes("exo-room.mjs\" ack"));
  c.restart();
  const rows=(await c.run("history")).messages;
  assert.equal(rows.filter(m=>m.fromId===id && m.replyTo===agreed.message.id && m.text===reply).length,1);
  assert.equal(rows.find(m=>m.id===failure.message.id).targets[0].readConfirmed,false);
  assert.equal((await c.slot(agreed.message.id)).status,"已回复");
  c.dsh=()=>({ok:false,reason:"host_rpc_error"});
  const all={...invite,workspaceDir:"@all",requestId:"delay"};
  const another="another-shell";
  c.catalog.push({id:another,hostId:"dsh",workspaceDir:c.b,updatedAt:old});
  all.participantId=keyOf("dsh",another);
  assert.equal((await c.join(all)).message.targets[0].retryAllowed,false);
  c.restart();
  const waiting=await c.run("history",{workspaceDir:"@all"});
  assert.ok(waiting.pendingInvitations.some(p=>p.id===all.participantId));
  assert.ok(!waiting.participants.concat(waiting.candidates).some(p=>p.id===all.participantId));
  assert.equal((await c.join({...all,requestId:"again"})).ok,false);
  assert.equal(c.requests.length,3);
});

example("迟到原会话打开邀请原件即自动已读入群，此前未读前不可绕过邀请",async c=>{
  const sid=randomUUID(),participantId=keyOf("codex",sid);
  c.catalog=[{hostId:"codex",id:sid,workspaceDir:c.b,updatedAt:old}];
  c.sendMobile=async()=>({ok:false,reason:"unconfirmed"});
  const {message}=await c.join({participantId});
  c.restart();
  const actor={actor:"codex",sessionId:sid};
  const h=await c.run("history");
  assert.equal(h.pendingInvitations[0].messageId,message.id);
  assert.ok(!h.participants.some(p=>p.id===participantId));
  // Before reading its own invitation, sending a regular non-reply message is still blocked.
  assert.equal((await c.run("send",{...actor,requestId:"post-before-read",text:"未读邀请前发言"})).status,403);
  // Opening the invitation via history automatically marks it read and completes joining.
  assert.equal((await c.run("history",{...actor,messageId:message.id})).messages.length,1);
  assert.equal((await c.run("ack",{...actor,requestId:"check",summary:"已看到邀请",messageId:message.id})).acknowledged,true);
  const joined=await c.run("history");
  assert.equal(joined.pendingInvitations.length,0);
  assert.ok(joined.participants.some(p=>p.id===participantId));
  assert.equal(c.deliveries.length,1);
});

example("Codex 插入对话即自动已读，排队中保持未读；指定原会话签一封不影响同文第二封",async c=>{
  const sid=randomUUID(),id=keyOf("codex",sid);
  c.catalog=[{hostId:"codex",id:sid,workspaceDir:c.b,updatedAt:old}];
  const insertedInvite=await c.join({participantId:id});
  assert.equal(insertedInvite.message.targets[0].readConfirmed,true);
  assert.equal(insertedInvite.message.targets[0].status,"已读");
  c.sendMobile=async d=>({ok:true,hostId:"codex",sessionId:d.sessionId,deliveryId:randomUUID(),queued:true});
  const send=()=>c.send({targets:[id],text:"重复的正文"});
  const first=await send(),second=await send();
  assert.equal(first.message.targets[0].readConfirmed,false);
  assert.equal(second.message.targets[0].readConfirmed,false);
  const data={actor:"codex",sessionId:sid,messageId:second.message.id,requestId:"ack-copy",summary:"本人已读后发的一封"};
  assert.equal((await c.run("ack",{...data,sessionId:c.codex})).ok,false);
  assert.equal((await c.run("ack",data)).acknowledged,true);
  c.restart();
  assert.equal((await c.slot(first.message.id)).readConfirmed,false);
  assert.equal((await c.slot(second.message.id)).readConfirmed,true);
});

example("空项目不靠发言自授成员，原会话对齐后直接接班，移出后不能自行重进",async c=>{
  const freshSid=randomUUID(), freshId=keyOf(ag,freshSid);
  const from=(action,extra={})=>c.member(action,extra,freshSid);
  c.events.set(c.a,[]);
  const post={requestId:"no-self-enrollment",text:"这句话不应成为成员证明"};
  for (const [action,args] of [["history"],["context"],["send",post]]) {
    const r=await from(action,args);
    assert.equal(r.status,403); assert.match(r.error,/align/);
  }
  assert.deepEqual(c.events.get(c.a),[]);
  assert.match((await from("projects")).guide,/align/);
  const enter=()=>c.events.get(c.a).push({actor:ag,id:randomUUID(),recordedAt:now(),kind:"sync",
    data:{protocol:"exo.project-team.v1",participantSessionId:freshSid,team:{action:"align",note:"本人核对项目"}}});
  enter();
  c.restart();
  const after=await from("history");
  assert.ok(after.participants.some(p=>p.id===freshId));
  assert.deepEqual(after.messages.map(m=>m.kind),["align"]);
  assert.match((await from("context")).context,/本人核对项目/);
  assert.equal(c.events.get(c.a).length,1);
  assert.equal((await from("history",{workspaceDir:c.b})).status,403);
  assert.equal((await c.run("history",{actor:"codex",sessionId:freshSid})).status,403);
  const kicked=await c.run("kick",{participantId:freshId});
  assert.equal(kicked.ok,true);
  enter();
  c.restart();
  for (const [action,args] of [["history"],["context"],["send",post]]) {
    const r=await from(action,args);
    assert.equal(r.status,403); assert.match(r.error,/机主邀请/);
  }
  assert.equal(c.requests.length,0);
});

example("移出后不能借总群迟到回执重读，旧通知中的私人标题不进入群历史与接班资料",async c=>{
  const workspaceDir="@all";
  c.catalog=[{hostId:ag,id:c.sid,title:"绝不转入群聊的私人标题",workspaceDir:c.b,updatedAt:now()}];
  const sent=await c.send({workspaceDir});
  const kicked=await c.run("kick",{workspaceDir,participantId:c.guest});
  assert.ok(kicked.ok);
  assert.doesNotMatch(kicked.message.text,/私人标题/);
  const messageId=sent.message.id;
  assert.equal((await c.member("history",{workspaceDir,messageId})).status,403);
  assert.equal((await c.ack(messageId,{workspaceDir})).status,403);
  c.events.get(c.a).push({actor:"human",id:randomUUID(),recordedAt:now(),kind:"sync",topic:"project-room",
    data:{protocol:"exo.project-room.v1",message:{id:"room-"+randomUUID(),at:now(),kind:"system",title:"成员变动",
      from:"系统",fromId:"system",text:"已将 绝不转入群聊的私人标题 移出群聊",targets:[]}}});
  for (const action of ["history","context"]) {
    const r=await c.member(action,{},c.other);
    assert.ok(r.ok); assert.doesNotMatch(JSON.stringify(r),/私人标题/);
  }
});

for(const observer of ["antigravity","codex","mcp-http"]) example(observer+" 无会话观察者只见项目公开记录，不借宿主名进入群聊和私信",async c=>{
  const {message}=await c.send({targets:[],text:"仅群成员可见"});
  const observe=(action,args={})=>c.run(action,{actor:observer,...args},{trustedReadOnlyObserver:true});
  assert.equal((await c.run("history",{actor:observer})).ok,false);
  assert.equal((await observe("ack",{requestId:"observer-"+observer,messageId:message.id,summary:"不应签收"})).ok,false);
  const page=await observe("history");
  assert.ok(page.ok); assert.ok(page.messages.some(m=>m.kind==="discuss"));
  assert.deepEqual(page.participants,[]);
  assert.doesNotMatch(JSON.stringify(page),/仅群成员可见/);
  assert.doesNotMatch((await observe("context")).context,/仅群成员可见/);
  assert.equal((await observe("history",{messageId:message.id})).ok,false);
  assert.equal((await observe("history",{workspaceDir:"@all"})).status,403);
  assert.equal((await observe("history",{sentRequestId:"x"})).status,403);
});

example("隐式 1 人空项目群默认从 projects 总览隐藏，审批同步与工作流唤醒不污染群流，陈旧处理中回执按实时运行态自动收口",async c=>{
  // Workspace b has only 1 active session, 0 real group messages, plus approval sync + workflow wakeup letter noise
  c.events.set(c.b, [
    {
      id: randomUUID(),
      actor: "human:mobile",
      kind: "sync",
      topic: "mobile-approval",
      to: "broadcast",
      recordedAt: now(),
      summary: "手机审批 Q-mya2l67u-16t4: 审核通过，放行纯净 Bruker 交付并归档正面案例",
      data: { detail: "审核通过" },
    },
  ]);
  c.catalog = [
    { hostId: ag, id: c.sid, title: "Resume DSH", workspaceDir: c.b, updatedAt: now(), runState: "RUN_STATE_IDLE" },
  ];
  await c.relay.sendToSession({
    targetHostId: ag,
    targetSessionId: c.sid,
    workspaceDir: c.b,
    fromHost: "exoskeleton-workflow",
    idempotencyKey: "wf-wakeup-nmr-r1",
    mode: "existing",
    wake: "queue",
    message: "【工作流人工拍板通知】审核通过放行（approve_finish）",
  });

  // Create a custom group with 0 messages to confirm custom groups are ALWAYS preserved
  const custom = await c.run("create_group", { title: "保留的自建空群", memberIds: [c.guest], requestId: "cg-keep-1" });
  assert.equal(custom.ok, true);

  // Default overview hides implicit 1-person empty workspace b, while keeping @all, custom groups, and 2-member workspace a
  const ov = await c.run("projects", { summary: "overview" });
  assert.equal(ov.ok, true);
  assert.ok(ov.projects.some(p => p.workspaceDir === "@all"));
  assert.ok(ov.projects.some(p => p.workspaceDir === custom.workspaceDir));
  assert.ok(ov.projects.some(p => p.workspaceDir === c.a), "workspace a has 2 members and must stay visible");
  assert.equal(ov.projects.some(p => p.workspaceDir === c.b), false, "1-person empty workspace b must be hidden by default");
  assert.ok(ov.directory.some(p => p.id === c.guest), "directory still exposes the 1-on-1 session");

  // Explicit includeImplicitSingle: true reveals workspace b with accurate metadata
  const ovAll = await c.run("projects", { summary: "overview", includeImplicitSingle: true });
  const rowB = ovAll.projects.find(p => p.workspaceDir === c.b);
  assert.ok(rowB);
  assert.equal(rowB.memberCount, 1);
  assert.equal(rowB.realGroupMessageCount, 0);
  assert.equal(rowB.implicitSingleRoom, true);

  // Workspace b feed contains NEITHER the mobile approval sync NOR the workflow wakeup letter
  const histB = await c.run("history", { workspaceDir: c.b });
  assert.equal(histB.messages.length, 0);

  // Once a real group message is sent to workspace b, it becomes visible in default overview
  const realSent = await c.send({ workspaceDir: c.b, targets: [c.guest], text: "正式拉起一条群讨论" });
  assert.equal(realSent.ok, true);
  const ovAfterSend = await c.run("projects", { summary: "overview" });
  const visibleB = ovAfterSend.projects.find(p => p.workspaceDir === c.b);
  assert.ok(visibleB);
  assert.equal(visibleB.realGroupMessageCount, 1);
  assert.equal(visibleB.implicitSingleRoom, false);

  // Stale "处理中" receipt from 87 minutes ago reconciles to "已读" + liveThinking=false when recipient is IDLE or stale
  const staleAt = new Date(Date.now() - 87 * 60 * 1000).toISOString();
  const staleMsgId = "room-stale-thinking-1";
  c.events.get(c.b).push({
    id: randomUUID(),
    actor: "human",
    kind: "sync",
    topic: "project-room",
    recordedAt: staleAt,
    summary: "旧消息",
    data: {
      protocol: "exo.project-room.v1",
      message: {
        id: staleMsgId,
        at: staleAt,
        from: "机主",
        fromId: "owner",
        self: true,
        kind: "group",
        title: "群消息",
        text: "87分钟前的消息",
        broadcast: false,
        targets: [{ id: c.guest, name: "反重力 · Resume DSH", status: "处理中", readConfirmed: true, at: staleAt }],
      },
    },
  });
  c.restart();
  const histIdle = await c.run("history", { workspaceDir: c.b });
  const staleSlotIdle = histIdle.messages.find(m => m.id === staleMsgId)?.targets?.[0];
  assert.equal(staleSlotIdle?.status, "已读");
  assert.equal(staleSlotIdle?.liveThinking, false);

  // Even if recipient happens to be RUN_STATE_RUNNING now (on another task), an 87-min-old message without workDeclaration stays liveThinking=false
  c.catalog = [
    { hostId: ag, id: c.sid, title: "Resume DSH", workspaceDir: c.b, updatedAt: now(), runState: "RUN_STATE_RUNNING" },
  ];
  c.restart();
  const histRunning = await c.run("history", { workspaceDir: c.b });
  const staleSlotRunning = histRunning.messages.find(m => m.id === staleMsgId)?.targets?.[0];
  assert.equal(staleSlotRunning?.status, "已读");
  assert.equal(staleSlotRunning?.liveThinking, false);

  // Fresh message (< 2 min) with RUN_STATE_RUNNING recipient genuinely reports liveThinking=true
  const freshSlotRunning = histRunning.messages.find(m => m.id === realSent.message.id)?.targets?.[0];
  assert.equal(freshSlotRunning?.liveThinking, true);
});
