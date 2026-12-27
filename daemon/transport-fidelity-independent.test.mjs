// In-memory transport checks only. No host process, socket, pairing credential, or user workspace is used.
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { streamSendAck } from "./e2ee-stream.mjs";
import { checkMobileReceipt } from "./mobile-session-target.mjs";
import { createMaterialStore } from "./session-material.mjs";
import { mountBorrowRoutes } from "./borrow-routes.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const dsh="dsh",ag="antigravity",ws="fixture-ws";
const turn={deviceId:"device-one",requestId:"binding-1",hostId:dsh,sessionId:"existing",workspaceDir:ws,mode:"existing",paired:true,text:"fixture"};
const accepted={ok:true,targetHostId:dsh,targetSessionId:"existing",deliveryId:"SD-test",deliveryStatus:"sent_live"};
function fixture(send) {
  const sent=[],deltas=[],prepared=[],other=[];
  const handlers=createE2eeStreamHandlers({
    materialStore:{prepare(req){
      prepared.push(req);
      return {message:"fixture and materials",saved:[{savedPath:"unique-fixture-reference"}],
        receipt:{attachmentsAccepted:true,acceptedAttachmentCount:req.attachments.length,readConfirmed:false}};
    }},
    sessionRelay:{
      listAllSessions:async()=>({sessions:[{id:turn.sessionId,hostId:dsh,workspaceDir:ws}],
        hosts:[{hostId:dsh,supportsExistingDirect:true},{hostId:ag,supportsCreateLive:true}]}),
      sendToSession:async p=>{sent.push(p);return send?send(p):accepted;},
    },
    dispatchInternalPostJson:async(...args)=>{other.push(args);return {status:200,data:{ok:true}};},
    resolveWorkspaceEntry:async()=>({ok:true,kernel:{getState:()=>({previews:{versions:[{versionId:"artifact-marker"}]}})}}),
  });
  const run=patch=>handlers.onSessionSend({...turn,emitDelta:d=>deltas.push(d),...patch});
  return {run,sent,deltas,prepared,other};
}
test("explicit DSH original model, provider, mixed attachments and request reach the same selected session",async()=>{
  const h=fixture(),files=[{name:"doc.txt",content:"one"},{name:"photo.png",mimeType:"image/png"}];
  const result=await h.run({attachments:files,model:"specified",provider:"fixture-provider"});
  assert.equal(result.ok,true,result.error);
  assert.equal(result.attachmentsAccepted,true);
  assert.equal(result.acceptedAttachmentCount,2);
  assert.equal(result.completed,false);
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].message,"fixture and materials");
  assert.equal(h.sent[0].model,"specified");
  assert.equal(h.sent[0].provider,"fixture-provider");
  assert.equal(h.sent[0].sessionId,turn.sessionId);
  assert.equal(h.sent[0].idempotencyKey,turn.requestId);
  assert.equal(h.prepared[0].text,turn.text);
  assert.equal(h.other.length,0);
});
test("existing DSH receipts disclose unsupported effort hints without rejecting a usable session",async()=>{
  for (const patch of [{serviceTier:"high"},{reasoning_level:"low"}]) {
    const h=fixture(), r=await h.run({...patch,attachments:[{name:"fixture.txt",content:"one"}]});
    assert.equal(r.ok,true,r.error);
    assert.equal(h.sent.length,1);
    assert.equal(h.sent[0].sessionId,turn.sessionId);
    assert.equal(h.sent[0].serviceTier,undefined);
    assert.equal(h.sent[0].reasoning_level,undefined);
    assert.match(streamSendAck(r,turn).selectionNote,/未应用/);
    assert.equal(r.completed,false);
  }
});
test("invalid selections and a mismatched destination stop before staging attachments",async()=>{
  for(const patch of [{model:{name:"one"}},
      {model:"q".repeat(101)},{provider:"q".repeat(81)},{hostId:ag,model:"do-not-change"}]){
    const h=fixture(),r=await h.run({...patch,attachments:[{name:"fixture.txt",content:"one"}]});
    assert.equal(r.ok,false);
    assert.deepEqual([h.sent.length,h.other.length,h.prepared.length,h.deltas.length],[0,0,0,0]);
  }
});
test("a queue-only message cannot start a fresh Antigravity or DSH conversation",async()=>{
  for(const hostId of [ag,dsh]) {
    const h=fixture(),r=await h.run({hostId,sessionId:"",queueOnly:true,mode:"new"});
    assert.equal(r.ok,false);
    assert.equal(h.sent.length,0);assert.equal(h.other.length,0);
  }
  const h=fixture(p=>({...accepted,targetHostId:ag,targetSessionId:"chosen",deliveryStatus:"queued_for_hook_inject",ackStatus:"unacked"}));
  const q=await h.run({hostId:ag,sessionId:"chosen",queueOnly:true});
  assert.equal(q.queued,true);
  assert.equal(h.sent.length,1);
  assert.equal(h.sent[0].queueOnly,true);assert.equal(h.sent[0].autoActivateIdle,false);
});
test("conflicting returned host, workspace, delivery or session cannot become an answer",async()=>{
  for(const patch of [{hostId:"elsewhere"},{conversationId:"different"},{sessionId:"another"},
    {workspaceDir:"other"},{delivery:{targetSessionId:"different"}},{delivery:{targetHostId:ag}},
    {delivery:{deliveryId:"SD-other"}}]){
    const r=checkMobileReceipt({...accepted,reply:"not-for-me",...patch},turn);
    assert.equal(r.ok,false,JSON.stringify(patch));
    assert.ok(!r.reply);
  }
  const h=fixture(()=>({...accepted,reply:"whoops",deliveryStatus:"created_live"}));
  const res=await h.run({hostId:ag,mode:"new",sessionId:"",model:"selected"});
  assert.equal(res.ok,false);assert.ok(!res.reply);assert.ok(h.deltas.every(d=>!d.artifact && d.kind!=="token"));
});
test("existing-session continuity does not associate a different session's response with the previous one",async()=>{
  let n=0;
  const h=fixture(()=>n++?{...accepted,targetSessionId:"different",reply:"wrong"}:{...accepted,deliveryStatus:"created_live"});
  assert.equal((await h.run({sessionId:"",mode:"new"})).ok,true);
  const r=await h.run({sessionId:"",mode:"auto",requestId:"next"});
  assert.equal(h.sent[1].sessionId,"existing");
  assert.equal(r.ok,false);
  assert.ok(!r.reply);
});
test("a private, pending or queued result emits no public answer, completion or generated artifact",async()=>{
  for(const patch of [{private:true},{internal:true},{visible:false},{hidden:true},{summaryOnly:true},
      {pending:true},{completed:false},{queued:true},{state:"failed"},{ackStatus:"in_progress"}]){
    const h=fixture(()=>({...accepted,reply:"non-final",...patch})),res=await h.run({});
    assert.equal(res.completed,false);
    assert.ok(!res.reply);assert.ok(h.deltas.every(d=>!d.artifact && d.kind!=="token"));
    assert.equal(h.deltas.at(-1).stage,"accepted");
  }
  const answered=fixture(()=>({...accepted,reply:"public",completed:true,state:"replied"}));
  const r=await answered.run({});
  assert.equal(r.reply,"public");assert.ok(answered.deltas.some(d=>d.kind==="token"));
  assert.equal(answered.deltas.at(-1).stage,"completed");
});
function nativeRoute(t) {
  const home=mkdtempSync(join(tmpdir(),"transport-fixture-")),calls=[],queued=[];
  const relay=mountSessionRelayRoutes({register:()=>()=>{}},{
    exoHome:home,getAntigravityApi:()=>({hasCredentials:()=>true,createConversation:async input=>{
      calls.push(input);return {ok:true,conversationId:"new",runState:"RUN_STATE_IDLE"};}}),
    handoffInbox:{sendHandoff:async input=>{queued.push(input);return {ok:true,noteId:"N-test"};}},
  });
  const close=()=>{relay.dispose();rmSync(home,{recursive:true,force:true,maxRetries:3});};
  if(t.after)t.after(close);else t.onTestFinished(close);
  const send=patch=>relay.sendToSession({targetHostId:ag,message:"fixture",workspaceDir:home,mode:"new",idempotencyKey:"K",...patch});
  return {send,calls,queued};
}
test("a native relay cannot convert queue-only into a live create or degrade selected DSH into a mailbox note",async t=>{
  const h=nativeRoute(t);
  const only=await h.send({queueOnly:true});
  assert.equal(only.ok,false);
  assert.equal(h.calls.length,0);
  const selected=await h.send({targetHostId:dsh,model:"explicit",provider:"provider",idempotencyKey:"K2"});
  assert.equal(selected.ok,false);
  assert.equal(h.queued.length,0);
  const ordinary=await h.send({targetHostId:dsh,idempotencyKey:"K3"});
  assert.equal(ordinary.ok,true);assert.equal(ordinary.deliveryStatus,"queued_in_inbox");
});

function borrow(mode) {
  const calls=[],url="http://127.0.0.1:44321/synthetic";
  const capability=mode==="rpc"?"synthetic.hello":"host.delegate";
  let handler,payload;
  mountBorrowRoutes({register(r){if(r.path.endsWith("/bus/borrow"))handler=r.handler;return ()=>{};}},{
    getConnectedShells:()=>[{hostId:"fake",hostName:"fixture",connected:true,callbackUrl:url,
      capabilities:[capability],provides:[{id:capability,mode,endpoint:url}]}],
    resolveLoopbackCommandUrl:()=>url,readJsonBody:async req=>req.body,
    sendJson:(res,status,body)=>Object.assign(res,{status,body}),
    postLocalCommand:async(u,body)=>{calls.push(body);return {status:200,data:payload};},
  });
  return {calls,run:async(value,patch={})=>{
    payload=value;
    const out={};
    await handler({method:"POST",body:{capability,task:"fixture",targetHostId:"fake",...patch}},out);
    return out.body;
  }};
}
test("borrowed private responses do not expose reply, raw content or summary through data",async()=>{
  for(const mode of ["command","rpc"]){
    const h=borrow(mode);
    for(const visibility of [{hidden:true},{internal:true},{private:true},{visible:false},{data:{private:true,reply:"marker"}}]) {
      const result=await h.run({ok:true,reply:"marker",summary:"marker",message:"marker",data:{body:"marker"},...visibility});
      assert.equal(result.ok,true);
      assert.equal(result.replyConfirmed,false);
      assert.doesNotMatch(JSON.stringify(result),/marker/);
    }
    const publicResult=await h.run({ok:true,data:{answer:42},message:"accepted"});
    assert.equal(publicResult.data.data.answer,42);
    assert.equal(publicResult.replyConfirmed,false);
    const explicit=await h.run({ok:true,reply:"public"});
    assert.equal(explicit.reply,"public");assert.equal(explicit.replyConfirmed,true);
  }
});
test("borrow selection is denied for command args but preserved in the declared RPC arguments",async()=>{
  const cmd=borrow("command"),rpc=borrow("rpc"),args={model:"known",serviceTier:"low"};
  assert.equal((await cmd.run({ok:true},{args})).ok,false);assert.equal(cmd.calls.length,0);
  assert.equal((await rpc.run({ok:true},{args})).ok,true);assert.deepEqual(rpc.calls[0].args,args);
});
test("wire receipt denies absent results, keeps legacy progress distinct, and preserves final transcript formatting",()=>{
  for(const res of [undefined,null,{},false,{ok:1},{ok:true,private:true,reply:"private-marker"},
      {ok:true,visible:false,reply:"private-marker"},{ok:false,completed:true,reply:"private-marker"}]){
    const frame=streamSendAck(res,turn);
    assert.equal(frame.type,"session.send_ack");assert.equal(frame.ok,false);
    assert.ok(!frame.completed);assert.ok(!frame.reply);
  }
  const partial=streamSendAck({ok:true,completed:false,partial:true,state:"in_progress",reply:"visible progress"},turn);
  assert.equal(partial.completed,false);assert.equal(partial.reply,"visible progress");
  const executed={requestedModel:"fixture",actualModel:null,actualEffort:null};
  const create=streamSendAck({ok:true,completed:false,execution:executed,sessionId:"created",state:"accepted"},{...turn,sessionId:""});
  assert.equal(create.reply,undefined);assert.deepEqual(create.execution,executed);
  const result=streamSendAck({ok:true,deliveryId:"SD-turn",receiptSupported:true,readConfirmed:true,completed:true,
    state:"replied",reply:"a\n\n    code",replyDeliveryId:"SD-reply"},turn);
  assert.equal(result.reply,"a\n\n    code");assert.equal(result.completed,true);assert.equal(result.readConfirmed,true);
  assert.equal(result.replyDeliveryId,"SD-reply");assert.equal(result.requestId,turn.requestId);
  for (const patch of [{hostId:ag},{sessionId:"another"},{conversationId:"other"}]){
    const wrong=streamSendAck({ok:true,reply:"wrong",completed:true,...patch},turn);
    assert.equal(wrong.ok,false);assert.equal(wrong.reason,"target_receipt_mismatch");assert.ok(!wrong.reply);
  }
});
test("the real material store commits a tiny PNG and text together and the stream preserves model and request",async t=>{
  const home=mkdtempSync(join(tmpdir(),"t44-real-material-")), sent=[];
  const dispose=()=>rmSync(home,{recursive:true,force:true,maxRetries:3});
  if(t.after)t.after(dispose);else t.onTestFinished(dispose);
  const store=createMaterialStore({exoHome:home});
  let saved;
  const h=createE2eeStreamHandlers({
    exoHome:home,materialStore:{prepare(payload){const result=store.prepare(payload);saved=result.saved;return result;}},
    sessionRelay:{
      listAllSessions:async()=>({sessions:[{hostId:dsh,id:turn.sessionId,workspaceDir:home}],hosts:[{hostId:dsh,supportsExistingDirect:true}]}),
      sendToSession:async p=>{sent.push(p);return accepted;},
    },
  });
  const png="iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
  const payload={...turn,workspaceDir:home,model:"selected",provider:"fixture",
    attachments:[{name:"pixel.png",mimeType:"image/png",dataB64:png},{name:"task.md",content:"fixed fixture"}]};
  const sentResult=await h.onSessionSend(payload);
  assert.equal(sentResult.ok,true,sentResult.error);
  const frame=streamSendAck(sentResult,payload);
  assert.equal(frame.acceptedAttachmentCount,2);assert.equal(frame.readConfirmed,false);
  assert.equal(frame.workspaceDir,home);assert.equal(frame.deliveryId,"SD-test");
  assert.equal(sent.length,1);assert.equal(sent[0].model,payload.model);assert.equal(sent[0].provider,payload.provider);
  assert.equal(sent[0].idempotencyKey,turn.requestId);
  assert.deepEqual(readFileSync(saved[0].savedPath),Buffer.from(png,"base64"));
  assert.equal(readFileSync(saved[1].savedPath,"utf8"),"fixed fixture");
  assert.ok(saved.every(item=>sent[0].message.includes(item.savedPath)));
  assert.ok(saved.every(s=>!JSON.stringify(frame).includes(JSON.stringify(s.savedPath))));
  assert.doesNotMatch(JSON.stringify(frame),/pixel\.png|task\.md|fixed fixture/);
  const fake=await h.onSessionSend({...payload,requestId:"other",
    attachments:[{name:"fake.png",mimeType:"image/png",dataB64:Buffer.from("fake").toString("base64")}]});
  assert.equal(fake.ok,false);assert.equal(sent.length,1);
});


