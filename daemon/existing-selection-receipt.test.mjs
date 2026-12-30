import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtempSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {mountSessionRelayRoutes} from "./session-relay.mjs";
import {existingSelectionReceipt} from "./host-execution.mjs";
const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");

test("existing adapters distinguish unverified requests from unsupported hints",()=>{
  const hints={model:"one",reasoning_effort:"high"};
  assert.deepEqual(existingSelectionReceipt(hints,""),{});
  assert.deepEqual(existingSelectionReceipt({model:"one"},"sid","dsh"),{});
  for(const route of ["direct_ag","rpc","dsh"]){
    const r=existingSelectionReceipt(hints,"sid",route);
    assert.equal(r.selectionApplied,null);
    assert.match(r.selectionNote,/未应用额外/);
    if(route!=="dsh") assert.match(r.selectionNote,/待宿主确认/);
  }
  assert.equal(existingSelectionReceipt({provider:"other"},"sid","direct_ag").selectionApplied,false);
});

test("existing Codex and queued Antigravity disclose ignored choices without blocking or resending",async()=>{
  const home=mkdtempSync(join(tmpdir(),"relay-choice-"));
  const calls=[];
  const boot=()=>mountSessionRelayRoutes({register(){return ()=>{};}},{exoHome:home,
    codexMobile:{sendCodexMobile:async a=>{
      calls.push(a);
      return {ok:true,sessionId:a.sessionId,hostId:"codex",workspaceDir:home,projectWorkspaceDir:a.projectWorkspaceDir,
        requestId:a.requestId,deliveryId:"SD-choice1-abcd",wakeState:"inserted",deliveryStatus:"inserted"};
    }}});
  let relay=boot();
  try {
    for(const host of ["codex","antigravity"]){
      const input={targetHostId:host,targetSessionId:randomUUID(),fromHost:"codex",mode:"existing",
        workspaceDir:home,queueOnly:host==="antigravity",idempotencyKey:"existing-"+host,message:"read this"};
      const result=await relay.sendToSession({...input,model:"one",effort:"high"});
      assert.equal(result.ok,true);
      assert.equal(result.selectionApplied,false);
      assert.match(result.message,/未应用/);
      assert.equal(result.delivery.selectionNote,result.selectionNote);
      assert.equal(result.delivery.message,input.message);
      relay.dispose();
      relay=boot();
      const replay=await relay.sendToSession(input);
      assert.equal(replay.idempotent,true);
      assert.equal(replay.selectionApplied,false);
      const status=await relay.getDeliveryStatus({deliveryId:result.deliveryId});
      assert.equal(status.delivery.selectionNote,result.selectionNote);
      assert.equal(status.delivery.selectionApplied,false);
    }
    assert.equal(calls.length,1);
    assert.equal(calls[0].model,undefined);
    assert.equal(calls[0].effort,undefined);
  } finally {
    relay.dispose();
    rmSync(home,{recursive:true,force:true,maxRetries:3});
  }
});
