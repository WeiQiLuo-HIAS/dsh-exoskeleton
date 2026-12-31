// Real project-team and war-room with an in-memory relay and a temporary
// workspace. No host, subscription, conversation or user project is opened.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtemp,realpath,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createProjectTeamOrgan} from "../project-team.mjs";
import {createWarRoomOrgan} from "../war-room.mjs";
import {digest} from "./common.mjs";
import {projectParticipantId} from "./room-attention.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const scenario=(name,run)=>test(name,async()=>{
  const ws=await realpath(await mkdtemp(join(tmpdir(),"exo-seats-")));
  const targetSessionId=randomUUID(), targetHostId="antigravity";
  const args={roomId:"team",seatId:"layout",targetHostId,targetSessionId,message:"复核第一页"};
  const meta={ticketId:"T-1",title:"内部样例",createdAt:new Date().toISOString(),deliveryVersion:"v1"};
  const rows=[],sent=[],queries=[];
  const f={ws,args,meta,rows,sent,queries,allowed:true,war:createWarRoomOrgan()};
  const timeline={readAll:()=>rows,append:event=>{
    if (f.interrupt && event.data.action==="sent") throw Error("模拟落盘中断");
    const row={...structuredClone(event),id:randomUUID(),workspaceDir:ws,seq:rows.length+1};
    rows.push(row);
    if (event.data.action==="plan") f.afterPlan?.();
    return row;
  }};
  f.member=timeline.append({actor:targetHostId,data:{protocol:"exo.project-team.v1",
    participantSessionId:targetSessionId,team:{action:"discuss",note:"已有项目会话"}}});
  const relay={
    projectInbox:()=>[],
    projectOriginal:({idempotencyKey,deliveryId})=>sent.find(d=>deliveryId?d.deliveryId===deliveryId:
      idempotencyKey && d.idempotencyKey===idempotencyKey),
    sendProject:async(body,ticket,seatPlanId)=>{
      assert.equal(body.mode,"existing");
      assert.equal(body.workspaceDir,ws);
      assert.equal(body.targetHostId,targetHostId);
      assert.equal(body.targetSessionId,targetSessionId);
      assert.equal(ticket,null);
      assert.match(seatPlanId,/^seat-[0-9a-f]{64}$/);
      assert.equal(sent.some(d=>d.idempotencyKey===body.idempotencyKey),false);
      const delivery={...body,seatPlanId,deliveryId:randomUUID(),messageSha256:digest(body.message),
        deliveryStatus:"queued",createdAt:new Date().toISOString()};
      sent.push(delivery);
      return {ok:true,delivery,deliveryId:delivery.deliveryId};
    },
  };
  const kernel={getChassis:()=>({timeline}),getState:()=>({workspaceDir:ws,tickets:{columns:{backlog:[meta]}}})};
  const ctx={kernel,requestedWs:ws,workspaceDir:ws,actor:"codex",sessionId:randomUUID()};
  const team=createProjectTeamOrgan({getOrigin:()=>"",getRelay:()=>relay,allowWrite:()=>({allowed:f.allowed}),war:f.war,
    room:async input=>{ queries.push(input);return f.roster || {ok:false}; },
    get:async()=>({status:200,data:{...meta,workspaceDir:ws,column:"backlog",meta:{...meta}}})});
  f.call=(action,input,extra={})=>team.invoke(action,input,{...ctx,...extra});
  f.send=(extra={})=>f.call("seat_send",{...args,...extra});
  try {await run(f);} finally {await rm(ws,{recursive:true,force:true});}
});

scenario("同项目分工一次完成，自动生成原号可复用，回查只显示一笔投递",async f=>{
  const first=await f.send();
  assert.ok(first.requestId && first.planId && first.deliveryId && first.dispatched);
  assert.equal(first.readConfirmed,false);
  assert.equal(f.queries.length,0);
  const {requestId,deliveryId}=first;
  const replay=await f.send({requestId});
  assert.equal(replay.replay,true);
  assert.equal(replay.deliveryId,deliveryId);
  assert.equal((await f.call("seat_receipt",{deliveryId})).planId,first.planId);
  const status=await f.call("request_status",{requestId});
  assert.equal(status.confirmed,true);
  assert.deepEqual(status.receipts.map(r=>[r.operation,r.deliveryId]),[["seat_send",deliveryId]]);
  for (const change of [{message:"另一个任务"},{targetSessionId:randomUUID()},{requestedScope:["src"]},{allowReply:true}])
    await assert.rejects(f.send({requestId,...change}),/分工/);
  await assert.rejects(f.call("seat_receipt",{deliveryId},{sessionId:randomUUID()}));
  assert.equal(f.sent.length,1);
});

scenario("无项目发言也可用本项目现有会话，目录只查成员，拒绝跨项目、同名和不可收信对象",async f=>{
  f.member.workspaceDir=join(f.ws,"another");
  const {targetHostId:hostId,targetSessionId:sid}=f.args;
  const member={hostId,id:projectParticipantId(hostId,sid),canSend:true};
  const roster={ok:true,workspaceDir:f.ws,participantsOnly:true,participants:[member]};
  for(const bad of [{workspaceDir:f.member.workspaceDir},{participantsOnly:false},{participants:[]},
    {participants:[{...member,id:projectParticipantId(hostId,randomUUID())}]},{participants:[{...member,canSend:false}]}]) {
    f.roster={...roster,...bad};
    await assert.rejects(f.send(),/本项目/);
  }
  assert.equal(f.sent.length,0);
  assert.equal(f.rows.length,1);
  f.roster=roster;
  assert.ok((await f.send()).dispatched);
  assert.equal(f.queries.length,6);
  for(const q of f.queries) {
    assert.equal(q.action,"history");
    assert.equal(q.participantsOnly,true);
    assert.equal(q.workspaceDir,f.ws);
  }
});

scenario("投递前复核工单版本、策略和席位绑定，拒绝改投、开窗和执行方式覆盖",async f=>{
  for(const bad of [{mode:"new"},{wake:"queue"},{confirmed:false},{actor:"human"},{workspaceDir:join(f.ws,"x")},
    {bypassPolicy:true},{requestedScope:["../outside"]},{ticketId:"T-1",deliveryVersion:"old"},
    {ticketId:"T-1",ticketRef:"old"}]) await assert.rejects(f.send(bad));
  assert.equal(f.rows.length,1);
  f.afterPlan=()=>{ f.meta.deliveryVersion="v2"; };
  await assert.rejects(f.send({ticketId:"T-1",deliveryVersion:"v1"}),/工单已更新/);
  f.afterPlan=()=>{ f.allowed=false; };
  await assert.rejects(f.send(),/暂停/);
  f.allowed=true;
  f.afterPlan=()=>f.war.invoke("mark_seat_sleep",{workspaceDir:f.ws,roomId:f.args.roomId,seatId:f.args.seatId});
  await assert.rejects(f.send(),/休眠/);
  assert.equal(f.sent.length,0);
});

scenario("原投递已保存但记录中断时按原号恢复，不会再次执行",async f=>{
  const requestId="after-crash";
  f.interrupt=true;
  await assert.rejects(f.send({requestId}),/模拟落盘中断/);
  assert.equal(f.sent.length,1);
  f.interrupt=false;
  const repaired=await f.send({requestId});
  assert.equal(repaired.replay,true);
  assert.equal(repaired.deliveryId,f.sent[0].deliveryId);
  assert.equal(f.rows.filter(r=>r.data.action==="sent").length,1);
  assert.equal(f.sent.length,1);
});

scenario("手动预览不会被同号直接发送意外执行，旧确认仍需核对原计划与目标",async f=>{
  await f.call("direction",{source:"direct-user",key:"测试",quote:"本地样例",summary:"临时方向"});
  const preview=await f.call("seat_plan",f.args);
  assert.equal(preview.previewOnly,true);
  await assert.rejects(f.send({requestId:preview.requestId}),/预览/);
  await assert.rejects(f.call("seat_send",preview.next.args),/明确确认/);
  await assert.rejects(f.call("seat_send",{...preview.next.args,confirmed:true,targetSessionId:randomUUID()}),/原收件人/);
  assert.equal(f.sent.length,0);
  const delivered=await f.call("seat_send",{...preview.next.args,confirmed:true});
  assert.equal(delivered.planId,preview.planId);
  assert.equal(f.sent.length,1);
});
