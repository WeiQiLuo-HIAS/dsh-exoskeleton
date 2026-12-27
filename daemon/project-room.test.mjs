// The real relay store is private to this fixture. No host or agent program runs.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
  const pulled=c.relay.pullPendingForHook({...identity,consume:true}).messages;
  assert.equal(pulled.length,1);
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

example("群内回复仅确认该目标所获原信，不影响另一人的阅读状态",async c=>{
  await c.join();
  const second=keyOf(ag,c.other);
  const {message:m}=await c.send({targets:[c.guest,second]});
  assert.ok((await c.member("send",{requestId:"read",replyTo:m.id,text:"核实完毕"})).ok);
  const slots=(await c.run("history")).messages.find(x=>x.id===m.id).targets;
  assert.equal(slots.find(t=>t.id===c.guest).status,"已回复");
  assert.equal(slots.find(t=>t.id===second).readConfirmed,false);
  assert.ok(c.acks.some(a=>a.deliveryId===slots[0].deliveryId));
  assert.equal(c.acks.some(a=>a.deliveryId===slots[1].deliveryId),false);
  assert.equal(c.inbox().length,0);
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
    const m=(await c.member("history")).messages.find(x=>x.kind==="join");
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
  for(const cmd of ["history / context","reply"])
    assert.ok(c.requests[0].message.includes("node "+JSON.stringify(c.requests[0].message.match(/node "([^"]+)" history/)[1])+" "+cmd));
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

example("同项目未登记新会话在项目群发言自动入群，被机主踢出的成员依然 403 不可发言",async c=>{
  const freshSid=randomUUID(), freshId=keyOf(ag,freshSid);
  const posted=await c.run("send",{actor:ag,sessionId:freshSid,requestId:"auto-join-1",text:"同项目新会话首次在项目群发言"});
  assert.equal(posted.ok,true);
  assert.equal(posted.message.fromId,freshId);
  const after=await c.run("history");
  assert.ok(after.participants.some(p=>p.id===freshId));
  const kicked=await c.run("kick",{participantId:freshId});
  assert.equal(kicked.ok,true);
  const blocked=await c.run("send",{actor:ag,sessionId:freshSid,requestId:"auto-join-2",text:"被踢后尝试发言"});
  assert.equal(blocked.status,403);
});
