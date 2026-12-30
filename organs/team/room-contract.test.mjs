import assert from "node:assert/strict";
import { participantChannel, verifyRoomProtocol } from "./channels.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const api = {actor:"codex",sessionId:"synthetic",ws:"project-one",assertCurrent() {}};
const groupId = "group-1234";
const notify = {mode:"insert",recipients:[{id:"p-"+"a".repeat(22),ref:"f".repeat(32)}]};

test("错误群地址、混用原件号、错误动作下的点名都在打开群之前拒绝",async()=>{
  const calls=[];
  const room=input=>{ calls.push(input); return {ok:true}; };
  const send={text:"讨论",requestId:"r1"};
  for (const [action,params] of [
    ["room_history",{roomId:groupId}], ["room_send",{...send,roomId:groupId}],
    ["room_send",{...send,groupId,roomId:groupId}], ["room_send",{...send,groupId,global:true}],
    ["room_send",{...send,action:"join"}], ["room_send",{...send,payload:{notify}}],
    ["room_send",{...send,sentRequestId:"r2"}], ["room_send",{...send,messageId:"m1"}],
    ["room_history",{notify}], ["room_ack",{messageId:"m1",requestId:"r3",summary:"已核对",notify}],
    ["room_context",{sentRequestId:"r2"}], ["room_history",{requestId:"r2"}],
    ["room_history",{sentRequestId:"r2",cursor:"c1"}], ["room_history",{messageId:"m1",cursor:"c1"}],
    ["room_history",{cursor:null}], ["room_history",{sentRequestId:""}], ["room_send",{...send,replyTo:""}],
  ]) await assert.rejects(participantChannel(api,action,params,{room}));
  assert.equal(calls.length,0);

  await participantChannel(api,"room_history",{groupId,sentRequestId:"r1",clientNote:"允许扩展"},{room});
  assert.equal(calls.length,1);
  assert.equal(calls[0].workspaceDir,groupId);
  assert.equal(calls[0].sentRequestId,"r1");
  assert.equal(Object.hasOwn(calls[0],"clientNote"),false);
  for (const scope of [{},{groupId},{global:true}]) {
    const msg=await participantChannel(api,"room_send",{...send,...scope},{room});
    assert.deepEqual(msg.room.roomLookup,{action:"room_history",args:{...scope,sentRequestId:"r1"}});
  }
});

test("不同群能力分别核对，组合请求只读一次 help，普通讨论不探测",async()=>{
  let probes=0;
  const getHelp=async()=>{ probes++; return {roomProtocol:{customGroupId:true,projectAddresses:true}}; };
  await verifyRoomProtocol("room_send",{text:"普通讨论",requestId:"r1"},getHelp);
  assert.equal(probes,0);
  await verifyRoomProtocol("room_send",{groupId,notify,text:"单独提醒",requestId:"r2"},getHelp);
  assert.equal(probes,1);
  await assert.rejects(verifyRoomProtocol("room_history",{groupId,sentRequestId:"r2"},getHelp),/sentRequestId/);
  assert.equal(probes,2);
});

test("常驻 Codex 公开记录只读，不能参与点名和签收",async()=>{
  const host={...api,sessionId:""};
  let calls=0;
  const room=(query,channel)=>{
    assert.equal(channel?.trustedReadOnlyObserver,true);
    assert.equal(query.action,"history");
    calls++;return {ok:true,participants:[],messages:[]};
  };
  await participantChannel(host,"room_history",{},{room});
  await assert.rejects(participantChannel(host,"room_ack",{messageId:"x",requestId:"m1",summary:"无身份"},{room}));
  assert.equal(calls,1);
});

test("只查成员与按题翻页保留选择范围，旧中枢不退回整页已读",async()=>{
  const calls=[];
  const room=input=>{calls.push(input);return {ok:true,participants:[],messages:[]};};
  for (const query of [{participantsOnly:true},{threadId:"topic-a",cursor:"prev"}]){
    await assert.rejects(verifyRoomProtocol("room_history",query,async()=>({roomProtocol:{}})),/未声明/);
    await verifyRoomProtocol("room_history",query,async()=>({roomProtocol:{participantsOnly:true,threadHistory:true}}));
    await participantChannel(api,"room_history",query,{room});
    for(const [k,v] of Object.entries(query)) assert.equal(calls.at(-1)[k],v);
  }
  for(const query of [{participantsOnly:true,threadId:"a"},{threadId:"a",messageId:"m"},{participantsOnly:false}]){
    await assert.rejects(participantChannel(api,"room_history",query,{room}));
  }
  assert.equal(calls.length,2);
});
