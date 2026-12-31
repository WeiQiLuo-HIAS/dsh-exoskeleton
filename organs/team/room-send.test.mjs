// Synthetic sessions only. Exercise the same project and room entry points as
// both shells, with a temporary directory, timeline and recording transports.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,mkdtemp,realpath,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createProjectTeamOrgan} from "../project-team.mjs";
import {createProjectRoom} from "../../daemon/project-room.mjs";
import {keyOf} from "../../daemon/project-room-feed.mjs";
import {checkRoomIntent,verifyRoomProtocol} from "./channels.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

test("旧通道不能吞掉点名、纯附件或回复状态，复合请求只查一次能力",async()=>{
  const {roomProtocol}=await createProjectTeamOrgan({}).invoke("help",{}, {});
  const payloads={
    to:{to:"小周"},mentionTargets:{mentionTargets:[keyOf("codex",randomUUID())]},
    autoReplyTarget:{replyTo:"room-"+randomUUID(),autoReplyTarget:true},
    attachments:{attachments:[{path:"note.md"}]},keepWorking:{keepWorking:true},
    done:{done:true},roomDetail:{detail:"供核对的原文"},
  };
  for (const [flag,body] of Object.entries(payloads)) {
    const args={...(flag==="attachments"?{}:{text:"请看"}),...body};
    let count=0;
    await assert.rejects(verifyRoomProtocol("room_send",args,async()=>({roomProtocol:{...roomProtocol,[flag]:false}})),
      /未声明|未确认支持/);
    await verifyRoomProtocol("room_send",{...args,groupId:"group-1234"},async()=>{count++;return {roomProtocol};});
    assert.equal(count,1);
  }
  for(const bad of [{to:""},{to:[]},{to:[null]},{to:["1","2","3","4","5"]},{to:"甲",global:true},
    {global:true,mentionTargets:[keyOf("codex",randomUUID())]},{global:true,refMessageId:"m1",autoReplyTarget:true},
    {to:"甲",broadcast:true},{to:"甲",notify:{}},{to:"甲",mentionTargets:[]},{to:"甲",autoReplyTarget:true,replyTo:"m1"},
    {to:"甲",actor:"human"},{to:"甲",sessionId:"spoof"},{to:"甲",targetSessionId:randomUUID()},
    {autoReplyTarget:true},{done:"true"},{text:"",attachments:[]},{text:"",attachments:"x"}]) {
    assert.throws(()=>checkRoomIntent("room_send",{text:"草稿",...bad}));
  }
  assert.throws(()=>checkRoomIntent("room_history",{to:"小周"}));
  assert.doesNotThrow(()=>checkRoomIntent("room_send",{global:true,replyTo:"m1",autoReplyTarget:true,text:"已看"}));
});

test("群内名字、唯一编号与数组交给中枢解析，重名只返回候选，支持纯附件和回复原作者",async()=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),"exo-room-to-")));
  const ws=join(home,"project"),file=join(ws,"note.md");
  const actor="codex",sessionId=randomUUID(),ag=randomUUID(),peer=randomUUID(),other=randomUUID();
  const agId=keyOf("antigravity",ag),peerId=keyOf("codex",peer),otherId=keyOf("codex",other);
  const rows=[],attempts=[];
  const timeline={readAll:()=>structuredClone(rows),append:event=>{
    const row=structuredClone({...event,id:randomUUID(),seq:rows.length+1,workspaceDir:ws,recordedAt:new Date().toISOString()});
    rows.push(row);
    return row;
  }};
  const person=(id,hostId="codex")=>({id,sessionId:id,hostId,workspaceDir:ws,title:"测试私有标题",updatedAt:new Date().toISOString()});
  const kernel={getState:()=>({workspaceDir:ws}),getChassis:()=>({timeline})};
  const relay={
    roomLetters:()=>[],projectInbox:()=>[],
    listAllSessions:async({hostId})=>({sessions:hostId==="antigravity"?[person(ag,hostId)]:[]}),
    sendToSession:async body=>{
      attempts.push(body.targetSessionId);
      assert.equal(body.wake,"existing");
      return {ok:true,deliveryId:randomUUID(),targetHostId:"antigravity",targetSessionId:body.targetSessionId,wake:{state:"accepted"}};
    },
  };
  const codex={listCodexMobile:async()=>({ok:true,sessions:[sessionId,peer,other].map(id=>person(id))}),
    sendCodexMobile:async body=>{
      attempts.push(body.sessionId);
      return {ok:true,deliveryId:randomUUID(),hostId:"codex",sessionId:body.sessionId,wakeState:"inserted"};
    }};
  try {
    await mkdir(ws);
    await writeFile(file,"附件样例");
    const service=createProjectRoom({exoHome:home,scriptPath:join(home,"fixture.mjs"),allowed:()=>true,
      workspaces:()=>({workspaces:[{workspaceDir:ws,name:"临时项目"}]}),
      getRelay:()=>relay,getCodex:()=>codex,resolveProject:async()=>({ok:true,workspaceDir:ws,kernel})});
    const team=createProjectTeamOrgan({getOrigin:()=>"",getRelay:()=>relay,allowWrite:()=>({allowed:true}),
      room:input=>service.run({...input,waitForDeliveries:true})});
    const call=(action,args,who={})=>team.invoke(action,args,{actor,sessionId,kernel,workspaceDir:ws,requestedWs:ws,...who});
    const send=(args,who)=>call("room_send",args,who);
    const draft={text:"请查阅",detail:"项目内样例"};
    const ambiguous=await send({...draft,to:"Codex"});
    assert.equal(ambiguous.ok,false);
    assert.equal(ambiguous.reason,"ambiguous_recipient");
    assert.deepEqual(ambiguous.candidates.map(p=>p.id).sort(),[peerId,otherId].sort());
    assert.doesNotMatch(JSON.stringify(ambiguous.candidates),/测试私有标题|sessionId|workspaceDir/);
    const missing=await send({...draft,to:["反重力","不存在的同伴"]});
    assert.equal(missing.ok,false);
    assert.equal(missing.reason,"recipient_not_found");
    await assert.rejects(send({...draft,to:"@all"}),/广播/);
    assert.equal(rows.length,0);
    assert.equal(attempts.length,0);
    const first=await send({...draft,to:"反重力",keepWorking:true});
    assert.equal(first.room.message.targets[0].id,agId);
    assert.equal(first.room.message.keepWorking,true);
    assert.equal(first.room.message.detail,draft.detail);
    assert.equal(first.room.roomLookup.args.sentRequestId,first.requestId);
    assert.equal((await send({...draft,to:"反重力",keepWorking:true,requestId:first.requestId})).room.replay,true);
    await assert.rejects(send({...draft,to:peerId,keepWorking:true,requestId:first.requestId}),/请求号/);
    assert.deepEqual(attempts,[ag]);
    const original=await call(first.room.roomLookup.action,first.room.roomLookup.args);
    assert.equal(original.room.message.id,first.room.message.id);
    const second=await send({to:[peerId,"反重力"],attachments:[{path:file}]});
    assert.equal(second.room.recipientCount,2);
    assert.equal(second.room.message.attachments[0].name,"note.md");
    assert.match(second.room.message.text,/note.md/);
    assert.deepEqual(attempts.slice(1).sort(),[peer,ag].sort());
    const reply=await send({text:"已看",replyTo:first.room.message.id,done:true},
      {actor:"antigravity",sessionId:ag});
    assert.equal(reply.room.message.done,true);
    assert.equal(reply.room.message.targets[0].id,keyOf(actor,sessionId));
    assert.equal(attempts.at(-1),sessionId);
    const direct=await send({text:"请看",mentionTargets:[otherId]});
    assert.equal(direct.room.message.targets[0].id,otherId);
    assert.equal(attempts.at(-1),other);
    const quiet=await send({text:"只留记录",replyTo:first.room.message.id,autoReplyTarget:false});
    assert.equal(quiet.room.recipientCount,0);
    assert.equal(attempts.length,5);
    const author={actor:"antigravity",sessionId:ag};
    const publicPost=await send({global:true,text:"总群原话"},author);
    const globalReply={global:true,text:"回复总群原话",replyTo:publicPost.room.message.id,autoReplyTarget:true};
    await assert.rejects(send({...globalReply,to:peerId}));
    await assert.rejects(send({...globalReply,replyTo:first.room.message.id}));
    const answered=await send(globalReply);
    assert.deepEqual(answered.room.message.targets.map(t=>t.id),[agId]);
    assert.equal(attempts.length,6);
    assert.equal(attempts.at(-1),ag);
    assert.equal((await send({...globalReply,text:"原作者补充"},author)).room.recipientCount,0);
    const group=await service.run({action:"create_group",workspaceDir:ws,title:"临时校对群",
      memberIds:[keyOf(actor,sessionId),peerId]});
    const groupId=group.workspaceDir;
    assert.match(groupId,/^group-/);
    const groupResult=await send({groupId,to:"Codex",text:"校对群内只有一名其他 Codex"});
    assert.deepEqual(groupResult.room.message.targets.map(t=>t.id),[peerId]);
    assert.equal(groupResult.room.roomLookup.args.groupId,groupId);
    assert.equal((await send({groupId,to:otherId,text:"该同伴不在自建群"})).ok,false);
    await assert.rejects(send({groupId,to:peerId,text:"发件人不在自建群"},author));
    assert.equal(attempts.length,7);
  } finally {await rm(home,{recursive:true,force:true});}
});
