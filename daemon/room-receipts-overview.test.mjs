// In-memory transport results only. No daemon, native host or session is contacted.
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { dispatchRoom } from "./project-room-delivery.mjs";
import { keyOf, letterReceipt, makeFeed, makePeople } from "./project-room-feed.mjs";
import { roomReceipts } from "./room-thread-contract.mjs";
import { buildSessionsOverview } from "./room-summary-route.mjs";

const sid="a12489e0-4220-4389-a1a4-d19d0ac42dab", hostId="antigravity";
const person={hostId,sid,id:keyOf(hostId,sid),canSend:true};
const at="2026-12-26T12:00:00.000Z";
const message={id:"m",at,fromId:"owner",kind:"group",text:"确认一下",targets:[
  {id:person.id,name:"乙",status:"投递中",readConfirmed:false},
]};
const queued={deliveryId:"d",fromHost:"project-room",targetHostId:hostId,targetSessionId:sid,
  deliveryStatus:"queued_for_hook_inject",ackStatus:"unacked",wake:{state:"accepted",reason:"agentapi_exit_0"}};
const event = receipt => ({messageId:message.id,participantId:person.id,receipt});
const readBack = (records,letters=[queued]) => makeFeed({workspaceDir:"@all",events:[],letters,
  people:makePeople(),roomEvents:[{message},...records]})[0].targets[0];
const dispatch = d => dispatchRoom(person,{message,snapshot:"",ws:"@all",global:true,request:"fixture"},{
  allowed:()=>true,scriptPath:"fixture.mjs",getRelay:()=>({sendToSession:async input=>{
    assert.equal(input.wake,"existing");
    assert.equal(input.targetSessionId,sid);
    return {ok:true,deliveryId:d.deliveryId,targetHostId:hostId,targetSessionId:sid,
      deliveryStatus:d.deliveryStatus,wake:d.wake,delivery:d};
  }}),
});

test("反重力群投递只受理唤醒时，首次返回和历史都仍在排队",async()=>{
  const {deliveryProof,...receipt}=await dispatch(queued);
  assert.ok(deliveryProof);
  assert.deepEqual(receipt,{status:"已排队",readConfirmed:false,deliveryId:"d",wakeState:"accepted",wakeReason:"agentapi_exit_0"});
  const target=readBack([{...event(receipt),deliveryProof}]);
  assert.equal(target.readConfirmed,false);
  assert.equal(target.status,"已排队");
  assert.equal(target.wakeState,"accepted");
  assert.equal((await dispatch({...queued,deliveryStatus:"sent_live"})).readConfirmed,false);
});

test("仅纠正可核对的旧受理回条，实际打开、签收、回复与历史原件均保留",async()=>{
  const {deliveryProof}=await dispatch(queued);
  const legacy={...event({deliveryId:"d",status:"已读",at,readConfirmed:true}),deliveryProof};
  const original=structuredClone(legacy);
  const repaired=readBack([legacy]);
  assert.equal(repaired.readConfirmed,false);
  assert.equal(repaired.status,"已排队");
  assert.equal(repaired.at,undefined);
  assert.deepEqual(legacy,original);
  assert.equal(readBack([legacy],[]).readConfirmed,true);
  assert.equal(readBack([legacy],[{...queued,targetSessionId:"other"}]).readConfirmed,true);
  assert.equal(readBack([legacy],[{...queued,deliveryId:"other"}]).readConfirmed,true);
  assert.equal(readBack([legacy],[{...queued,wake:{state:"unknown"}}]).readConfirmed,true);
  assert.equal(readBack([event(legacy.receipt)]).readConfirmed,true);
  const opened=event({at,readConfirmed:true,status:"已读",autoRead:true});
  const signed=event({at,readConfirmed:true,status:"已签收",ackSummary:"收到"});
  for (const rows of [[opened,legacy],[legacy,opened]]) {
    assert.equal(readBack(rows).status,"已读");
    assert.equal(readBack(rows).readConfirmed,true);
  }
  assert.equal(readBack([signed,legacy]).ackSummary,"收到");
  const reply={message:{id:"reply",at,kind:"group",fromId:person.id,replyTo:message.id,text:"结果\n原话",targets:[]}};
  const [result]=roomReceipts([readBack([legacy,reply])]);
  assert.equal(result.status,"已回复");
  assert.equal(result.reply,reply.message.text);
});

test("原会话在唤醒期间拉取后即已读，自动已读说明没有变成回复",async()=>{
  const injected={...queued,deliveryStatus:"injected_via_hook",deliveredToSessionId:sid,pulledAt:at,
    ackedBy:hostId,ackedSessionId:sid,ackedAt:at,ackStatus:"acknowledged",ackEvidence:"已送入对话上下文自动已读"};
  const {deliveryProof,...receipt}=await dispatch(injected);
  assert.equal(receipt.readConfirmed,true);
  assert.equal(receipt.status,"已读");
  const [target]=roomReceipts([readBack([{...event(receipt),deliveryProof}],[injected])]);
  assert.equal(target.status,"已读");
  assert.equal(target.reply,undefined);
  const [old]=roomReceipts([{id:person.id,readConfirmed:true,status:"已读",reply:injected.ackEvidence}]);
  assert.equal(old.status,"已读");
  assert.equal(old.reply,undefined);
  assert.equal(letterReceipt({...injected,deliveredToSessionId:"other"}).readConfirmed,false);
  assert.equal(letterReceipt({...injected,ackEvidence:"打开群聊自动已读"}).status,"已读");
  assert.equal(letterReceipt({...queued,targetHostId:"codex",wake:{state:"inserted"}}).readConfirmed,true);
});

test("已签收、处理中和已完成各自保留说明，兼容旧版放在 reply 里的说明",()=>{
  for(const [ackStatus,status] of [["acknowledged","已签收"],["in_progress","处理中"],["done","已完成"]]) {
    const d={...queued,ackStatus,deliveryStatus:ackStatus,ackedSessionId:sid,ackedAt:at,ackedBy:hostId,ackEvidence:"进度说明"};
    const target=readBack([event({deliveryId:"d",status:"已排队",readConfirmed:false})],[d]);
    for(const value of [target,{id:person.id,status,readConfirmed:true,reply:d.ackEvidence}]) {
      const [out]=roomReceipts([value]);
      assert.equal(out.status,status);
      assert.equal(out.ackSummary,d.ackEvidence);
      assert.equal(out.reply,undefined);
    }
  }
});

test("同会话按最近有效运行状态显示，更新的未知状态只补充元数据",()=>{
  const base={hostId:"a",id:"s"};
  const latest={...base,lastActiveMs:30,runState:"RUN_STATE_UNKNOWN",title:"新标题"};
  const idle={...base,lastActiveMs:20,runState:"RUN_STATE_IDLE"};
  for (const flag of [{working:true},{liveState:"working"},{offline:true},{ready:false},{runState:"RUN_STATE_RUNNING"}]) {
    const old={...base,lastActiveMs:10,...flag};
    for (const rows of [[old,idle,latest],[latest,old,idle],[latest,idle,old]]) {
      const [s]=buildSessionsOverview(rows);
      assert.equal(s.title,"新标题");
      assert.equal(s.lastActiveMs,30);
      assert.equal(s.liveState,"waiting");
      assert.equal(s.working,false);
    }
  }
  const human={...base,runState:"RUN_STATE_WAITING_HUMAN",lastActiveMs:25};
  const [first,second]=buildSessionsOverview([latest,idle,human,{...base,id:"other",runState:"RUN_STATE_RUNNING"}]);
  assert.equal(first.id,"s");
  assert.equal(first.needsHuman,true);
  assert.equal(first.working,false);
  assert.equal(second.working,true);
  assert.equal(buildSessionsOverview([human,{...idle,lastActiveMs:26}])[0].needsHuman,false);
  const stopped=buildSessionsOverview([{...idle,lastSeq:3},{...base,lastActiveMs:20,lastSeq:2,working:true}]);
  assert.equal(stopped[0].working,false);
});
