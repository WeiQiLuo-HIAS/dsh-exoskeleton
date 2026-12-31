// Synthetic project-team identities, exact local recipients and an ephemeral
// timeline. No native host, installed client, user data or external service.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { participantChannel } from "../organs/team/channels.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf } from "./project-room-feed.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const old="2000-01-01T00:00:00.000Z";
const active=()=>new Date().toISOString();
const notify=(...rows)=>({mode:"insert",recipients:rows.map(p=>p.address||p)});
const actorKey=(host,id)=>JSON.stringify([host,id]);
const peer=(list,who)=>list.participants.find(p=>p.id===who.id);
const sid=()=>randomUUID();
const row=(id,dir,hostId="codex")=>({id,sessionId:id,workspaceDir:dir,hostId,
  title:"私人标题",updatedAt:old,runState:"RUN_STATE_IDLE"});
const group=(name,fn)=>test(name,async()=>{
  const home=mkdtempSync(join(tmpdir(),"room-address-"));
  const a=join(home,"甲","同名"),b=join(home,"乙","同名");
  for (const d of [a,b]) mkdirSync(d,{recursive:true});
  const f={home,a,b,rows:[],sent:[],events:new Map([[a,[]],[b,[]]]),letters:new Map([[a,[]],[b,[]]]),
    direction:"direction-1",confirmed:new Set(),incomplete:false};
  f.identity=(actor,sessionId,dir=a)=>{
    f.rows.push(row(sessionId,dir,actor));
    f.confirmed.add(actorKey(actor,sessionId));
    return {actor,sessionId,id:keyOf(actor,sessionId)};
  };
  f.me=f.identity("antigravity",sid());
  f.co=f.identity("codex",sid());
  f.other=f.identity("codex",sid(),b);
  f.ds=f.identity("dsh","sample-dsh");
  f.record=(who,dir=a,action="align")=>{
    const {actor,sessionId}=who;
    f.events.get(dir).push({id:sid(),workspaceDir:dir,actor,kind:"sync",recordedAt:active(),
      data:{protocol:"exo.project-team.v1",participantSessionId:sessionId,team:{action,note:"本人确认项目"}}});
  };
  const relay={
    listAllSessions:async({hostId})=>({sessions:f.rows.filter(r=>r.hostId===hostId)}),
    roomLetters:ws=>f.letters.get(ws),
    sendToSession:async input=>{
      f.sent.push(input);
      assert.equal(input.targetHostId,"dsh");
      const deliveryId="DS-"+sid();
      return {ok:true,targetHostId:"dsh",targetSessionId:input.targetSessionId,deliveryId,deliveryStatus:"sent_live",
        roomReceipt:{deliveryId,state:"acknowledged",sessionId:input.targetSessionId,summary:"已收，不回复"}};
    }
  };
  const codex={
    listCodexMobile:async()=>{
      f.onRead?.();
      return {ok:true,directoryComplete:!f.incomplete,sessions:f.rows.filter(r=>r.hostId==="codex")};
    },
    sendCodexMobile:async input=>{
      f.sent.push(input);
      await f.onSend?.();
      return {ok:true,sessionId:input.sessionId,hostId:"codex",deliveryId:"CO-"+sid(),wakeState:"inserted"};
    }
  };
  f.restart=()=>{f.room=createProjectRoom({exoHome:home,scriptPath:join(home,"exo-room.mjs"),
    workspaces:()=>({workspaces:[a,b].map(workspaceDir=>({workspaceDir,name:"同名"}))}),
    resolveProject:async workspaceDir=>{
      const list=f.events.get(workspaceDir);
      const timeline={readAll:()=>structuredClone(list),append:data=>{
        list.push(structuredClone({...data,id:sid(),recordedAt:active(),workspaceDir}));
      }};
      return {ok:true,workspaceDir,kernel:{getState:()=>({workspaceDir}),getChassis:()=>({timeline})}};
    },getRelay:()=>relay,getCodex:()=>codex,allowed:()=>!f.paused});};
  f.restart();
  f.run=(action,extra={},paired={})=>f.room.run({action,workspaceDir:a,...extra},paired);
  f.channel=async(who,action,args={},ws=a)=>{
    const original=f.direction;
    const api={actor:who.actor,sessionId:who.sessionId,ws,directionRef:original,team:{latest:true,confirmedSessions:f.confirmed},
      assertCurrent:()=>assert.equal(f.direction,original,"方向已变化")};
    return (await participantChannel(api,action,args,{room:input=>f.room.run(input)})).room;
  };
  f.read=(who=f.me,ws=a)=>f.channel(who,"room_history",{},ws);
  f.send=(notify,extra={},sender=f.me,ws=a)=>f.channel(sender,"room_send",
    {text:"原会话共享的原文",requestId:"one",...(notify?{notify}:{}),...extra},ws);
  try { await fn(f); }
  finally { rmSync(home,{recursive:true,force:true}); }
});

group("共享讨论默认不唤醒。机主、配对设备、总群和未受邀会话不能偷用同伴身份",async f=>{
  const root=await f.read(),dest=peer(root,f.co);
  assert.equal(root.contact.choices,2);assert.equal(peer(root,f.me).address,undefined);
  assert.ok(dest.address);assert.equal(peer(root,f.other),undefined);
  assert.doesNotMatch(JSON.stringify(root.participants),/私人标题/);
  const r=await f.send();
  assert.equal(r.deliveryMode,"shared");assert.equal(r.recipientCount,0);
  const global=await f.channel(f.me,"room_history",{global:true});
  assert.ok(global.participants.every(p=>!p.address));
  const owner=await f.run("history");
  assert.ok(owner.participants.every(p=>!p.address));
  await assert.rejects(f.read(f.other));
  await assert.rejects(f.send(notify(dest),{global:true}));
  await assert.rejects(f.send(notify(dest),{actor:"human"}));
  const forged={actor:f.me.actor,sessionId:f.me.sessionId,requestId:"fake",text:"未授权",targets:[f.co.id]};
  assert.equal((await f.run("send",forged)).ok,false);
  assert.equal((await f.run("send",forged,{deviceId:"test"})).ok,false);
  assert.equal((await f.run("send",{...forged,notify:notify(dest)})).ok,false);
  assert.equal(f.sent.length,0);
});

group("点两人不暴露私聊标题，签收和静默跟帖不打扰，普通回复只提醒原作者",async f=>{
  const list=await f.read(),n=notify(peer(list,f.co),peer(list,f.ds));
  const first=await f.send(n),m=first.message;
  assert.equal(first.deliveryMode,"addressed");assert.equal(first.recipientCount,2);
  assert.equal(f.sent.length,2);assert.equal(m.fromId,f.me.id);
  assert.doesNotMatch(JSON.stringify(first),/私人标题/);
  for(const req of f.sent){
    const body=req.text||req.message;
    assert.equal(req.roomMessageId,m.id);
    assert.ok(body.includes(m.text)&&body.includes(m.from));
    assert.match(body,new RegExp(`^【@你】${m.from} 在「.+」点名向你等 2 人发来消息：\\n`));
    assert.doesNotMatch(body,/\[外骨骼群聊|【机主群消息】|exo-room\.mjs/);
    assert.ok(!body.includes(m.id));
  }
  assert.equal(m.targets.find(t=>t.id===f.co.id).readConfirmed,true);
  assert.equal(m.targets.find(t=>t.id===f.ds.id).readConfirmed,true);
  f.restart();
  const replay=await f.send(n);
  assert.ok(replay.replay);assert.equal(replay.message.id,m.id);
  assert.doesNotMatch(JSON.stringify(replay),/私人标题/);
  await assert.rejects(f.send(n,{text:"换过正文"}));
  await assert.rejects(f.send(notify(peer(list,f.ds))));
  const receipt={messageId:m.id,requestId:"seen",summary:"已核对，不需作答"};
  await assert.rejects(f.channel(f.me,"room_ack",receipt));
  assert.ok((await f.channel(f.co,"room_ack",receipt)).acknowledged);
  const owner=await f.run("history",{messageId:m.id});
  assert.ok(owner.messages[0].targets.every(t=>t.readConfirmed));
  assert.equal((await f.run("history")).messages.length,1);
  const reply=await f.send(null,{replyTo:m.id,requestId:"quiet",autoReplyTarget:false},f.co);
  assert.equal(reply.deliveryMode,"shared");assert.equal(f.sent.length,2);
  const addressed=await f.send(null,{replyTo:m.id,requestId:"target"},f.co);
  assert.equal(addressed.deliveryMode,"addressed");
  assert.deepEqual(addressed.message.targets.map(t=>t.id),[f.me.id]);
  assert.equal(f.sent.length,3);
});

group("选择须明示 insert、一至四位不同的当前同伴，不能借用他人的选择或改作群发",async f=>{
  const more=Array.from({length:3},()=>f.identity("codex",sid()));
  const list=await f.read(),dest=peer(list,f.co),dsh=peer(list,f.ds),additional=more.map(x=>peer(list,x));
  const select=notify(dest);
  for (const invalid of [null,false,[],{...select,mode:"queue"},
      notify(),notify(dest,dest),notify({...dest.address,id:f.me.id}),notify({...dest.address,id:f.other.id}),
      notify(dest,dsh,...additional)]) {
    await assert.rejects(f.channel(f.me,"room_send",{requestId:sid(),text:"不可发",notify:invalid}));
  }
  await assert.rejects(f.send(select,{},f.ds));
  // Never accept a different or ignored recipient alongside an address.
  await assert.rejects(f.send(select,{broadcast:true,targets:[f.ds.id]}));
  assert.equal(f.sent.length,0);
  assert.equal((await f.send(select)).recipientCount,1);
  assert.equal(f.sent.length,1);
  const ok=await f.send(notify(dest,dsh,additional[0],additional[1]),{requestId:sid()});
  assert.equal(ok.recipientCount,4);assert.equal(f.sent.length,5);
});

group("已在项目的原会话不用手动对齐，旧地址与真实成员编号均可点名",async f=>{
  const n=notify(peer(await f.read(),f.co));
  f.confirmed.delete(actorKey(f.me.actor,f.me.sessionId));
  const first=await f.send(n,{requestId:"no-manual-align"});
  assert.equal(first.recipientCount,1);
  assert.equal(f.sent[0].sessionId,f.co.sessionId);
  for(const row of [{id:f.co.id},f.co.id]) {
    const r=await f.send(notify(row),{requestId:sid()});
    assert.equal(r.message.targets[0].id,f.co.id);
  }
  for(const row of [{id:f.other.id},{id:f.me.id},{id:f.co.id,ref:""},{id:f.co.id,ref:"0".repeat(32)}])
    await assert.rejects(f.send(notify(row),{requestId:sid()}));
  assert.equal(f.sent.length,3);
});

group("方向、成员、原生目录与发送策略仍在投递前核对",async f=>{
  const list=await f.read(),dest=peer(list,f.co),n=notify(dest);
  f.onRead=()=>{f.direction="direction-2";};
  await assert.rejects(f.send(n),/方向已变化/);
  f.onRead=null;
  await assert.rejects(f.send(n));
  const current=notify(peer(await f.read(),f.co));
  f.paused=true;await assert.rejects(f.send(current));f.paused=false;
  f.incomplete=true;
  assert.equal((await f.read()).contact.choices,0);
  await assert.rejects(f.send(current));f.incomplete=false;
  f.rows.find(r=>r.id===f.co.sessionId).workspaceDir=f.b;
  await assert.rejects(f.send(current));
  assert.equal(peer(await f.read(),f.co),undefined);
  f.record(f.co);
  const moved=peer(await f.read(),f.co);
  assert.ok(moved.address);assert.notEqual(moved.address.ref,current.recipients[0].ref);
  await assert.rejects(f.send(current));assert.equal(f.sent.length,0);
  assert.equal((await f.send(notify(moved))).recipientCount,1);
  assert.equal(f.sent[0].workspaceDir,f.b);
});

group("历史误提、单向未读投递与他人签收不授予项目群。原收件人读过或签收后可选",async f=>{
  const outsider=f.other;
  f.events.get(f.a).push({actor:outsider.actor,recordedAt:active(),kind:"sync",topic:"unbinding",
    id:sid(),data:{participantSessionId:outsider.sessionId}});
  assert.equal(peer(await f.read(),outsider),undefined);
  const receipt={workspaceDir:f.a,deliveryId:"SD-test",message:"仅核对本人来信",createdAt:active(),
    fromHost:f.me.actor,fromSessionId:f.me.sessionId,targetHostId:outsider.actor,targetSessionId:outsider.sessionId};
  f.letters.get(f.a).push(receipt);
  for(const state of [{},{ackedBy:"codex",ackedSessionId:f.co.sessionId,ackedAt:active(),ackEvidence:"认错人"}]){
    Object.assign(receipt,state);
    assert.equal(peer(await f.read(),outsider),undefined);
    await assert.rejects(f.read(outsider));
  }
  receipt.ackedSessionId=outsider.sessionId;
  const allowed=peer(await f.read(),outsider);
  assert.ok(allowed.address);
  assert.equal((await f.send(notify(allowed))).recipientCount,1);
  assert.equal(f.sent[0].sessionId,outsider.sessionId);
  assert.ok(peer(await f.read(outsider),f.me).address);
});
group("同一收件人在同名项目中的选择不可串用，原生目录在项目外时仍支持有据参与",async f=>{
  for (const who of [f.me,f.co])f.record(who,f.b);
  const a=peer(await f.read(),f.co), b=peer(await f.read(f.me,f.b),f.co);
  assert.ok(a.address&&b.address);assert.notEqual(a.address.ref,b.address.ref);
  await assert.rejects(f.send(notify(a),{},f.me,f.b));
  await assert.rejects(f.send(notify(b),{},f.me,f.a));
  assert.equal(f.sent.length,0);
  assert.equal((await f.send(notify(b),{},f.me,f.b)).recipientCount,1);
  assert.equal((await f.send(notify(a),{},f.me,f.a)).recipientCount,1);
  assert.equal(f.sent.length,2);
});
group("DSH 本人已签收的项目关系保留，切换原生工作目录需重新选择",async f=>{
  const p=peer(await f.read(),f.ds);
  const sent=await f.send(notify(p));
  assert.equal(sent.message.targets[0].readConfirmed,true);
  f.rows.find(r=>r.id===f.ds.sessionId).workspaceDir=f.b;
  f.restart();
  const after=peer(await f.read(),f.ds);
  assert.ok(after?.address);assert.notEqual(after.address.ref,p.address.ref);
  await assert.rejects(f.send(notify(p),{requestId:"moved"}));
  assert.equal(f.sent.length,1);
  assert.equal((await f.send(notify(after),{requestId:"moved"})).recipientCount,1);
  assert.equal(f.sent[1].workspaceDir,f.b);
});
group("同号并发只有一份原件，不因无关成员加入作废已选对象",async f=>{
  const dest=peer(await f.read(),f.co);
  f.identity("codex",sid());
  let finish,started;
  const wait=new Promise(r=>finish=r), entered=new Promise(r=>started=r);
  f.onSend=()=>{started();return wait;};
  const original=f.send(notify(dest));
  await entered;
  try {
    const repeat=await f.send(notify(dest));
    assert.equal(repeat.replay,true);
    assert.equal(repeat.message.targets[0].readConfirmed,false);
    assert.equal(f.sent.length,1);
  } finally {finish();}
  assert.ok((await original).message.targets[0].deliveryId);
  assert.equal((await f.run("history")).messages.length,1);
  assert.equal(f.sent.length,1);
});

group("普通文本不点名，不能签收共享讨论，按原请求号只查本人的群原件",async f=>{
  const plain=await f.send(null,{text:"@Codex 请看看",requestId:"shared"});
  assert.equal(plain.deliveryMode,"shared");
  assert.match(plain.deliveryNote,/未主动唤醒.*to/);
  assert.equal(f.sent.length,0);
  await assert.rejects(f.channel(f.co,"room_ack",{messageId:plain.message.id,requestId:"seen",summary:"已看"}),/普通群讨论.*reply/);
  const read=(who,args={})=>f.channel(who,"room_history",{sentRequestId:"shared",...args});
  const result=await read(f.me);
  assert.equal(result.sentRequestId,"shared");
  assert.deepEqual(result.messages.map(m=>[m.id,m.self]),[[plain.message.id,true]]);
  assert.deepEqual(result.participants,[]);
  await assert.rejects(read(f.co));
  await assert.rejects(f.channel(f.me,"room_history",{requestId:"shared"}),/sentRequestId/);
  await assert.rejects(read(f.me,{messageId:plain.message.id}));
  await assert.rejects(read(f.me,{cursor:"wrong"}));
  const address=peer(await f.read(),f.co).address;
  for (const key of ["actor","sessionId","actorSessionId","participantSessionId","targetSessionId","workspaceDir"]) {
    await assert.rejects(f.send(notify(address),{[key]:f.co.sessionId}));
    await assert.rejects(f.send(notify({...address,[key]:f.co.sessionId})));
  }
  const api={actor:f.me.actor,sessionId:f.me.sessionId,ws:f.a,team:{latest:false},assertCurrent:()=>{}};
  await assert.rejects(participantChannel(api,"room_send",{requestId:"lost",text:"不可退为共享讨论",notify:notify(address)},
    {room:input=>f.room.run(JSON.parse(JSON.stringify(input)))}),/未发送/);
  assert.deepEqual((await f.read()).messages.map(m=>m.id),[plain.message.id]);
  assert.equal(f.sent.length,0);
});

group("自建群地址绑定项目、群、本人和方向，移出或借用另一群时不得提醒",async f=>{
  const create=async()=>(await f.run("create_group",{title:"合成自建群",memberIds:[f.me.id,f.co.id]})).workspaceDir;
  const groupId=await create(), second=await create();
  const history=(who=f.me,extra={},ws=f.a)=>f.channel(who,"room_history",{groupId,...extra},ws);
  const read=await history();
  assert.ok(read.isCustomGroup);
  assert.equal(read.contact.choices,1);
  const dest=peer(read,f.co);
  assert.ok(dest.address);
  assert.ok(peer(read,f.me).self);
  assert.doesNotMatch(JSON.stringify(read),/私人标题/);
  const n=notify(dest);
  await assert.rejects(history(f.ds));
  await assert.rejects(history(f.me,{global:true}));
  await assert.rejects(history(f.me,{},f.b));
  await assert.rejects(f.send(n,{}));
  await assert.rejects(f.send(n,{groupId:second}));
  await assert.rejects(f.send(n,{groupId},f.co));
  await assert.rejects(f.send(notify(peer(await f.read(),f.co)),{groupId}));
  f.record(f.me,f.b);
  await assert.rejects(f.send(n,{groupId},f.me,f.b));
  f.confirmed.delete(actorKey(f.me.actor,f.me.sessionId));
  assert.equal(f.sent.length,0);
  const sent=await f.send(n,{groupId});
  assert.equal(f.confirmed.has(actorKey(f.me.actor,f.me.sessionId)),false);
  assert.equal(sent.deliveryMode,"addressed");
  assert.equal(f.sent[0].sessionId,f.co.sessionId);
  assert.equal(f.sent[0].roomId,groupId);
  assert.ok(f.sent[0].text.includes("合成自建群"));
  assert.ok(!f.sent[0].text.includes(groupId));
  assert.doesNotMatch(f.sent[0].text,/私人标题|本人确认项目/);
  f.restart();
  assert.ok((await f.send(n,{groupId})).replay);
  const exact=await history(f.me,{sentRequestId:"one"});
  assert.deepEqual(exact.messages.map(m=>m.id),[sent.message.id]);
  await assert.rejects(history(f.co,{sentRequestId:"one"}));
  await assert.rejects(history(f.me,{groupId:second,sentRequestId:"one"}));
  assert.ok((await f.run("kick",{workspaceDir:groupId,participantId:f.co.id})).ok);
  await assert.rejects(f.send(n,{groupId,requestId:"later"}));
  await assert.rejects(history(f.co));
  assert.equal(f.sent.length,1);
});
