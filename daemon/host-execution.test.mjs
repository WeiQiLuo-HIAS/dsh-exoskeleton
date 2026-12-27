const { test }=process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { confirmedNewReply, publicExecution, hasSelection, validateHostSelection } from "./host-execution.mjs";

function setup(t,response) {
  const home=mkdtempSync(join(tmpdir(),"exo-execution-"));
  const clean=()=>rmSync(home,{recursive:true,force:true,maxRetries:3});
  if(t.after)t.after(clean);else t.onTestFinished(clean);
  const calls=[];
  const server={register(){return ()=>{};}};
  const api={hasCredentials:()=>true,createConversation:async input=>{
    calls.push(input);
    return response ? response(input) : {ok:true,conversationId:"synthetic",model:"another",tier:"other",
      runState:"RUN_STATE_IDLE",summary:"unrelated summary",reply:"unverified candidate"};
  }};
  const start=()=>mountSessionRelayRoutes(server,{exoHome:home,getAntigravityApi:()=>api});
  return {home,calls,start,api};
}

const message={targetHostId:"antigravity",mode:"new",fromHost:"codex",fromSessionId:"operator",
  idempotencyKey:"example-create",model:"one",message:"synthetic job",title:"Synthetic"};

test("an explicit unsupported selector does not create a task or fall back to a different host",async t=>{
  const {start,calls}=setup(t), c=start();
  const keys=["effort","tier","reasoningEffort","thinking_level","thinkingBudget","service_tier","modelReasoningEffort"];
  for(const k of keys){
    assert.ok(hasSelection({[k]:"low"}));
    const r=await c.sendToSession({...message,[k]:"low"});
    assert.equal(r.reason,"effort_unsupported",k);
  }
  for(const patch of [{model:"too long".repeat(14)},{model:" extra "},{modelId:"not-an-alias"},
      {requireNativeCreation:true,idempotencyKey:""}])
    assert.equal((await c.sendToSession({...message,...patch})).ok,false);
  assert.equal(calls.length,0);
  // Existing sessions ignore extra model/provider/effort hints and continue delivery (never 422)
  assert.equal(validateHostSelection({model:"one",provider:"custom",effort:"high"},{hostId:"antigravity",sessionId:"same"}),null);
  assert.equal(validateHostSelection({model:"direct"},{hostId:"dsh",sessionId:"a"}),null);
  const existingOk=await c.sendToSession({...message,mode:"existing",targetSessionId:"same",model:"one",provider:"custom",effort:"high",idempotencyKey:"existing-extra"});
  assert.equal(existingOk.ok,true);
});
test("a new ID, requested model, model echo, IDLE and host summary do not prove execution, read or reply", async t=>{
  const {start,calls}=setup(t);
  const c=start(), r=await c.sendToSession(message);
  assert.equal(r.ok,true);
  assert.equal(r.deliveryStatus,"created_live");
  assert.equal(calls[0].model,"one");
  assert.equal(r.execution.requestedModel,"one");
  assert.equal(r.execution.actualModel,null);
  assert.equal(r.execution.actualEffort,null);
  assert.equal(r.delivery.model,undefined);
  assert.equal(r.reply,undefined);
  assert.equal(r.delivery.reply,undefined);
  assert.equal(r.delivery.ackStatus,"unacked");
  assert.equal(r.readConfirmed,false);
  assert.equal(r.completed,false);
  // Changing requested model on the same new-creation idempotency key still conflicts 409,
  // while slight metadata tweaks (title/projectId/fromSessionId) replay cleanly.
  assert.equal((await c.sendToSession({...message,model:"different"})).status,409);
  assert.equal((await c.sendToSession({...message,title:"different"})).idempotent,true);
  const after=start();
  assert.equal((await after.sendToSession(message)).idempotent,true);
  const read=await after.getDeliveryStatus({deliveryId:r.deliveryId});
  assert.equal(read.delivery.ackStatus,"unacked");
  assert.equal(read.delivery.execution.requestedModel,"one");
  assert.equal((await after.getDeliveryStatus({deliveryId:r.deliveryId,conversationId:"another"})).ok,false);
  assert.equal(calls.length,1);
});
test("a second concurrent request, restart or lost reply never launches the same creation twice",async t=>{
  let release;
  const wait=new Promise(ok=>release=ok);
  const {start,calls}=setup(t,async()=>{await wait;throw Error("no response");});
  const a=start(), one=a.sendToSession(message);
  try{
    const two=await a.sendToSession(message);
    assert.equal(two.reason,"creation_unconfirmed");
    assert.ok(two.deliveryId);
    assert.equal((await start().sendToSession(message)).deliveryId,two.deliveryId);
    assert.equal((await a.sendToSession({...message,model:"different"})).status,409);
  }finally{release();}
  const first=await one;
  const retry=await start().sendToSession(message);
  assert.equal(retry.deliveryId,first.deliveryId);
  assert.equal(first.ok,false);
  assert.equal(retry.ok,false);
  assert.equal(calls.length,1);
});
test("new native creation is explicitly selected and cannot become an unbound hook message",async t=>{
  const {start,calls,api}=setup(t);
  const c=start();
  api.hasCredentials=()=>false;
  const r=await c.sendToSession({...message,model:undefined,requireNativeCreation:true});
  assert.equal(r.ok,false);assert.equal(r.reason,"creation_unavailable");
  assert.equal(c.getFullDelivery({forHost:"antigravity"}).count,0);
  api.hasCredentials=()=>true;
  const accepted=await c.sendToSession({...message,model:undefined,requireNativeCreation:true});
  assert.equal(accepted.deliveryStatus,"created_live");
  assert.equal(accepted.execution.requestedModel,null);
  assert.equal(calls.length,1);
});
test("legacy claims are scoped on display without re-writing the archived record",()=>{
  const old={targetHostId:"antigravity",targetSessionId:"one",model:"old",reply:"old summary",
    transportStatus:"created_live",ackStatus:"acknowledged"};
  const view=publicExecution(old);
  assert.equal(view.reply,undefined);assert.equal(view.model,undefined);
  assert.equal(view.ackStatus,"unacked");assert.equal(view.execution.verification,"legacy_unverified");
  assert.equal(old.model,"old");assert.equal(old.reply,"old summary");
  const other={...old,targetHostId:"dsh"};
  assert.equal(publicExecution(other),other);
});
test("only the exact adapter delivery with an explicitly final public result can supply a direct reply",()=>{
  const row={hostId:"antigravity",created:true,deliveryId:"d",sessionId:"s",ok:true,completed:true,state:"replied",reply:"result"};
  assert.equal(confirmedNewReply(row,"d","s"),"result");
  for(const patch of [{deliveryId:"other"},{sessionId:"other"},{conversationId:"other"},{state:"summary"},{internal:true},
    {completed:false},{hidden:true},{partial:true},{queued:true},{visible:false},{summaryOnly:true},{private:true}])
    assert.equal(confirmedNewReply({...row,...patch},"d","s"),"");
});
