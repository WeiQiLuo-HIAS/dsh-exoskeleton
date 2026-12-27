// The only host is a pure function. HTTP dispatch below is in-process; no discovery, sockets or commands.
const {test} = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {mkdtempSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {mountMobileHostRoutes, requestAntigravityCreation, sendMobileCreation} from "./mobile-host-routes.mjs";
import {mountSessionRelayRoutes} from "./session-relay.mjs";

const ag = "antigravity";
const submit = {text:"fixture request", targetHostId:ag, mode:"new", requestId:"same-no", model:"sample-high"};
const fakeResult = (id,runState="RUN_STATE_IDLE") => ({status:200,data:{conversation:{
  id, state:{runState,summary:"summary-marker"}, annotations:{title:"fixture"},
  model:"other-low", tier:"unproven-tier", reply:"reply-marker", readConfirmed:true, completed:true,
}}});
function noAnswer(r) {
  assert.equal(r.completed,false);
  assert.equal(r.readConfirmed,false);
  for (const field of ["reply","model","data","conversation","summary"]) assert.ok(!(field in r),field);
  assert.doesNotMatch(JSON.stringify(r),/summary-marker|reply-marker|other-low|unproven-tier/);
}
function chatHarness(answer) {
  const history=[];
  let chat;
  const api=mountMobileHostRoutes({
    register(r){if(r.path.endsWith("/mobile/chat"))chat=r.handler;return ()=>{};},
    async dispatch(req,res) {
      history.push({path:req.url,body:req.body});
      const data=req.url==="/api/exoskeleton/sessions" ? {sessions:[]} : answer;
      res.end(JSON.stringify(data || {}));
    },
  },{
    disableHostProcessDiscovery:true,readJsonBody:req=>req.body,
    sendJson:(res,status,data)=>Object.assign(res,{status,data}),
    invokeKernelTool:async name=>{history.push({path:name});return {ok:true};},
    searchMemory:()=>{history.push({path:"memory"});return [];},
  });
  const run=async body=>{const out={};await chat({method:"POST",body},out);return out;};
  return {run,api,history};
}

test("native creation uses one command and projects no summary, polling result, task completion or execution claim", async()=>{
  for (const state of ["RUN_STATE_RUNNING","RUN_STATE_IDLE",""]) {
    const calls=[];
    const r=await requestAntigravityCreation({prompt:"text",waitForReply:true,timeoutMs:30000,model:submit.model},
      (...args)=>{calls.push(args);return fakeResult("first",state);});
    assert.deepEqual(calls,[["CreateConversation",{prompt:[{text:"text"}],model:submit.model},15000]]);
    assert.equal(r.ok,true);
    assert.equal(r.conversationId,"first");
    assert.equal(r.ackStatus,"unacked");
    assert.equal(r.runState,state || "RUN_STATE_UNKNOWN");
    assert.equal(r.execution.requestedModel,submit.model);
    assert.equal(r.execution.actualModel,null);
    assert.equal(r.execution.actualEffort,null);
    noAnswer(r);
  }
});
test("missing, oversized, conflicting or unrelated host IDs never produce a created receipt",async()=>{
  for(const data of [{},{id:" "},{id:"x".repeat(121)},{id:"ws:connection"},
    {id:"other",conversation:{id:"first"}},{conversationId:"other",conversation:{id:"first"}},
    {conversation:{id:"first",sessionId:"other"}},{id:"one",ok:false},{error:"bad",id:"one"}]) {
    const r=await requestAntigravityCreation({prompt:"test"},()=>({status:200,data}));
    assert.equal(r.reason,"creation_unconfirmed");
    assert.ok(!r.conversationId);noAnswer(r);
  }
});
test("HTTP rejects unsupported explicit selectors on NEW creations, while existing sessions ignore extra model/effort hints",async()=>{
  const {api,run,history}=chatHarness();
  const patches=[{tier:"high"},{effort:"low"},{modelReasoningEffort:"high"},{thinking_level:"low"},
    {reasoning:{effort:"high"}},{"service-tier":"low"},{modelId:"other"},{model:"x".repeat(81)},
    {targetHostId:"auto"},{targetHostId:"dsh"},
    {targetHostId:"codex"},{provider:"other"},{profile:"high"},{generationConfig:{thinkingConfig:{budget:5}}},
    {modelProfile:"high"},{requestId:undefined}];
  for(const patch of patches){
    const result=await run({...submit,...patch});
    assert.ok([400,422].includes(result.status),JSON.stringify(patch));
    assert.equal(result.data.ok,false);
  }
  assert.deepEqual(history,[]);
  assert.equal(api.isLiveHostDiscoveryBlocked(),true);
  assert.equal((await api.antigravityApi.createConversation({prompt:"test"})).reason,"live_host_discovery_disabled");
  api.dispose();
});
test("the offline route never queues an explicitly selected or numbered creation",async()=>{
  const {api,run,history}=chatHarness();
  for (const model of ["selected",undefined]) {
    const {status,data}=await run({...submit,model});
    assert.equal(status,503);assert.equal(data.reason,"creation_unavailable");noAnswer(data);
  }
  assert.ok(!history.some(r=>r.path==="wb_sync"));
  const old=await run({targetHostId:ag,text:"ordinary task"});
  assert.equal(old.data.queued,true);assert.equal(old.data.deliveryStatus,"queued_timeline");
  noAnswer(old.data);
  assert.equal(history.filter(r=>r.path==="wb_sync").length,1);
  api.dispose();
});
test("an unnumbered legacy request creates only once and never infers a reply from the returned object",async()=>{
  let calls=0;
  const create=async req=>{calls++;assert.equal(req.model,undefined);return {
    ok:true,conversationId:"original",title:"fixture",runState:"RUN_STATE_IDLE",reply:"reply-marker",
    summary:"summary-marker",actualModel:"other-low",readConfirmed:true,completed:true};};
  const r=await sendMobileCreation({text:"fixture"},{create});
  assert.equal(r.ok,true);assert.equal(r.conversationId,"original");
  assert.equal(r.execution.requestedModel,null);assert.ok(!r.requestId);noAnswer(r);
  for (const patch of [{model:"given"},{reasoningEffort:"medium"},{requestId:"q",idempotencyKey:"q2"},
    {requestId:" "},{queueOnly:true},{targetHostId:"dsh"},{sessionId:"chosen"},{mode:"existing"}]) {
    const bad=await sendMobileCreation({text:"fixture",...patch},{create});
    assert.equal(bad.ok,false);
  }
  assert.equal(calls,1);
});
test("the old borrow wrapper cannot promote a summary or default text to a DSH answer",async()=>{
  for(const answer of [{summary:"summary-marker"},{message:"summary-marker"},{reply:"reply-marker",private:true},
      {reply:"reply-marker",summaryOnly:true},{reply:"reply-marker",completed:false},
      {reply:"reply-marker",pending:true},{reply:"reply-marker",state:"in_progress"},{}]) {
    const {api,run}=chatHarness({provider:{hostId:"dsh"},ok:true,reply:"summary-marker",data:answer});
    const r=await run({text:"test",targetHostId:"dsh"});
    assert.equal(r.data.ok,true);noAnswer(r.data);api.dispose();
  }
  const {api,run}=chatHarness({provider:{hostId:"dsh"},ok:true,data:{ok:true,reply:"direct reply"}});
  const out=await run({text:"test",targetHostId:"dsh"});
  assert.equal(out.data.reply,"direct reply");assert.equal(out.data.readConfirmed,false);api.dispose();
});
test("explicit original-session delivery remains bound and preserves the old queued explanation",async()=>{
  const record={ok:true,targetSessionId:"chosen",targetHostId:ag,deliveryId:"SD-fixture",
    deliveryStatus:"queued_for_hook_inject",ackStatus:"unacked",wake:{state:"accepted"}};
  const {api,run,history}=chatHarness(record);
  const r=await run({text:"test",targetHostId:ag,sessionId:"chosen",mode:"existing",
    workspaceDir:"fixture",requestId:"old"});
  assert.equal(r.data.queued,true);assert.equal(r.data.sessionId,"chosen");assert.match(r.data.reply,/SD-fixture/);
  const sent=history.filter(row=>row.path.endsWith("/sessions/send"));
  assert.equal(sent.length,1);assert.equal(sent[0].body.mode,"existing");assert.equal(sent[0].body.idempotencyKey,"old");
  api.dispose();
});

function relayHarness(t, result) {
  const home=mkdtempSync(join(tmpdir(),"synthetic-mobile-create-"));
  const calls=[],submitted=[];
  let route,relay;
  const start=()=>{
    relay?.dispose();
    relay=mountSessionRelayRoutes({register(r){if(r.path.endsWith("/sessions/send"))route=r.handler;return ()=>{};}},{
      exoHome:home,readJsonBody:req=>req.body,sendJson:(out,status,data)=>Object.assign(out,{status,data}),
      getAntigravityApi:()=>({
        hasCredentials:()=>true,
        createConversation:(input)=>requestAntigravityCreation(input,(method,body)=>{
          calls.push({method,body});return result ? result(calls.length) : fakeResult("created-"+calls.length);
        }),
      }),
    });
  };
  start();
  const cleanup=()=>{relay.dispose();rmSync(home,{recursive:true,force:true,maxRetries:3});};
  if(t.after)t.after(cleanup);else t.onTestFinished(cleanup);
  const send=async(path,body)=>{
    assert.equal(path,"/api/exoskeleton/sessions/send");
    submitted.push(body);
    const out={};
    await route({method:"POST",url:path,body},out);
    return out;
  };
  const run=(patch={},deviceId="phone-a")=>sendMobileCreation({...submit,workspaceDir:home,...patch},
    {deviceId,send,timeoutMs:2500});
  return {calls,submitted,start,run,send,home,ack:body=>relay.ackDelivery(body)};
}
test("real in-process sessions/send retains the exact model, binding, request and receipt on restart",async t=>{
  const c=relayHarness(t);
  const r=await c.run();
  assert.equal(r.ok,true);assert.equal(r.deliveryStatus,"created_live");
  assert.ok(r.deliveryId);assert.equal(r.requestId,submit.requestId);
  assert.equal(r.execution.requestedModel,submit.model);assert.equal(r.execution.actualModel,null);
  assert.equal(c.submitted[0].requireNativeCreation,true);
  assert.equal(c.calls[0].body.model,submit.model);
  assert.equal(r.conversationId,"created-1");noAnswer(r);
  c.start();
  const repeated=await c.run();assert.equal(repeated.deliveryId,r.deliveryId);assert.equal(repeated.idempotent,true);
  assert.equal((await c.run({model:"other"})).ok,false);
  assert.equal((await c.run({text:"different"})).ok,false);
  assert.equal(c.calls.length,1);
  const other=await c.run({},"phone-b");
  assert.notEqual(other.deliveryId,r.deliveryId);assert.equal(other.conversationId,"created-2");
  assert.equal(c.calls.length,2);assert.doesNotMatch(JSON.stringify(other),/phone-(?:a|b)/);
});
test("signed creation after replay shows read confirmation and never invents a final answer",async t=>{
  const c=relayHarness(t),r=await c.run({model:undefined});
  assert.equal(r.ok,true);assert.equal(c.calls[0].body.model,undefined);
  const receipt={deliveryId:r.deliveryId,actor:ag,sessionId:r.sessionId,summary:"summary-marker",workspaceDir:c.home};
  assert.equal((await c.ack({...receipt,sessionId:"another"})).ok,false);
  assert.equal((await c.run({model:undefined})).readConfirmed,false);
  assert.equal((await c.ack(receipt)).ok,true);
  c.start();
  const replay=await c.run({model:undefined});
  assert.equal(replay.readConfirmed,true);assert.equal(replay.completed,false);
  assert.equal(replay.ackStatus,"acknowledged");
  assert.ok(!replay.reply);assert.equal(c.calls.length,1);
  assert.doesNotMatch(JSON.stringify(replay),/summary-marker/);
});
test("concurrent retries and an ambiguous failure do not relaunch, change target or produce an answer", async t=>{
  let finish;
  const waiting=new Promise(resolve=>{finish=resolve;});
  const c=relayHarness(t,()=>waiting);
  const first=c.run();
  await new Promise(resolve=>setImmediate(resolve));
  const second=await c.run();
  assert.equal(second.reason,"creation_unconfirmed");
  finish({status:200,data:{id:"one",conversation:{id:"two"}}});
  const r=await first;
  assert.equal(r.reason,"creation_unconfirmed");assert.equal(r.deliveryId,second.deliveryId);noAnswer(r);
  c.start();const retry=await c.run();
  assert.equal(retry.reason,"creation_unconfirmed");assert.equal(retry.deliveryId,r.deliveryId);
  assert.equal(c.calls.length,1);
});
test("reject a receipt for another phone, turn, host, transport or model, even with a plausible reply", async t=>{
  const c=relayHarness(t);
  for(const patch of [{idempotencyKey:"wrong"},{deliveryId:"wrong"},{targetSessionId:"wrong"},
      {targetHostId:"dsh"},{transportStatus:"queued_for_hook_inject"},{deliveryStatus:"failed"},{message:"different"},
      {execution:{requestedModel:"wrong"}}]){
    const r=await sendMobileCreation(submit,{deviceId:"phone-a",send:async (path,body)=>{
      const res=await c.send(path,body);
      res.data.delivery={...res.data.delivery, ...patch};
      return res;
    }});
    assert.equal(r.reason,"creation_unconfirmed",JSON.stringify(patch));noAnswer(r);
  }
  assert.equal(c.calls.length,1);
});

test("transport status text alone cannot become the selected original conversation's answer", async()=>{
  const receipt={ok:true,targetSessionId:"chosen",targetHostId:"dsh",deliveryId:"SD-original",
    deliveryStatus:"sent_live",message:"just accepted"};
  for(const patch of [{},{reply:"reply-marker",summaryOnly:true},{reply:"reply-marker",partial:true},
      {reply:"reply-marker",completed:false},{reply:"reply-marker",internal:true},{reply:"recipient text"}]) {
    const {api,run}=chatHarness({...receipt,...patch});
    const r=await run({text:"old request",targetHostId:"dsh",sessionId:"chosen",mode:"existing",requestId:"r"});
    assert.equal(r.data.ok,true);
    if(patch.reply==="recipient text")assert.equal(r.data.reply,patch.reply);
    else {assert.ok(!r.data.reply);assert.doesNotMatch(JSON.stringify(r.data),/reply-marker/);}
    api.dispose();
  }
});
test("timeout, failed response, missing result and malformed IDs are terminal for legacy requests",async()=>{
  let outbound=0;
  for(const response of [undefined,{data:{id:"first"}},{status:503,data:{id:"first"}},
      {status:200,data:{}},{status:200,data:{id:"first",sessionId:"other"}}]){
    const r=await sendMobileCreation({text:"fixture"}, {
      create:input=>requestAntigravityCreation(input,()=>{outbound++;if(!response)throw Error("synthetic timeout");return response;}),
      send:()=>assert.fail("no retries via the other route"),
    });
    assert.equal(r.reason,"creation_unconfirmed");assert.equal(r.queued,false);noAnswer(r);
  }
  assert.equal(outbound,5);
});
test("a spoofed ack, a summary, or a per-turn status mislabel cannot prove read or completion",async t=>{
  const c=relayHarness(t);
  for(const patch of [{ackedBy:"dsh"},{ackedSessionId:"some-other-session"},{ackEvidence:""},{ackedAt:""}]){
    const r=await sendMobileCreation(submit,{deviceId:"phone-a",send:async (path,body)=>{
      const res=await c.send(path,body);
      const record=res.data.delivery;
      res.data.deliveryStatus="done";
      res.data.delivery={...record,deliveryStatus:"done",ackStatus:"done",ackedAt:"2026-01-02T00:00:00.000Z",ackEvidence:"marker",
        ackedBy:ag,ackedSessionId:record.targetSessionId,reply:"reply-marker", ...patch};
      return res;
    }});
    assert.equal(r.ok,true);assert.equal(r.ackStatus,"unacked");noAnswer(r);
  }
});
test("unsupported native options are rejected before invoking the creation callback",async()=>{
  let calls=0;
  for(const patch of [{model:"changed "},{serviceTier:"premium"},{model:"a".repeat(81)},
      {reasoning_effort:"low"},{thinkingConfig:{budget:1}},{model:{name:"fake"}}]){
    const r=await requestAntigravityCreation({prompt:"test",...patch},()=>{calls++;return fakeResult("created");});
    assert.equal(r.ok,false);
  }
  assert.equal(calls,0);
  const {api,run}=chatHarness();
  for(const patch of [{sessionMode:"persistent"},{accountScope:"current"}]){
    const out=await run({...submit,...patch});
    assert.equal(out.data.reason,"use_verified_open");
  }
  api.dispose();
});

