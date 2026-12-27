// Registered in-process routes. Only the temporary AG receiver uses IPC.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { mountBorrowRoutes } from "./borrow-routes.mjs";
import { mountHandoffInboxRoutes } from "./handoff-inbox.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function scene(name, fn) {
  test(name, async () => {
    const dir=realpathSync(tmpdir()), home=mkdtempSync(join(dir,"wire-letter-"));
    const native=join(home,"native"),project=join(home,"design"),alice=randomUUID(),bob=randomUUID();
    mkdirSync(project);mkdirSync(native);
    const ag=[], codex=[], s={home,project,native,alice,bob,ag,codex};
    const web={register:()=>()=>{}};
    let receiver;
    const boot=()=>{
      s.relay?.dispose();
      s.inbox?.dispose();
      s.inbox=mountHandoffInboxRoutes(web,{exoHome:home,
        tryLiveDeliver:note=>s.relay.sendHandoffToSession(note)});
      s.relay=mountSessionRelayRoutes(web,{exoHome:home,handoffInbox:s.inbox,
        codexReturnEnabled:false, allowWake:()=>({allowed:!s.paused}),
        getAntigravityApi:()=>({listSessions:async()=>({sessions:[{id:bob},...(s.clash?[{id:alice}]:[])]})}),
        codexMobile:{
          listCodexMobile:async()=>({ok:true,sessions:[{id:alice,sessionId:alice,workspaceDir:native}]}),
          sendCodexMobile:async input=>{
            codex.push(input);
            return {ok:true,hostId:"codex",sessionId:alice,requestId:input.requestId,deliveryId:"SD-"+randomUUID(),
              workspaceDir:native,projectWorkspaceDir:input.projectWorkspaceDir,wakeState:"inserted",...s.override};
          }
        }});
    };
    s.boot=boot;
    try {
      receiver=await startReceiver({home,command:join(home,"not-executed"),
        deliver:async(_,letter)=>{ag.push(letter);return {state:"accepted",reason:"agentapi_exit_0"}}});
      boot();
      s.note={fromHost:"codex",fromSessionId:alice,targetWorkspaceDir:project,targetHostId:"antigravity",
        targetSessionId:bob,requestId:"one",title:"交接",message:"原点用蓝色"};
      await fn(s);
    } finally {
      s.relay?.dispose();s.inbox?.dispose();receiver?.close();
      assert.equal(dirname(home),dir);
      rmSync(home,{recursive:true,force:true,maxRetries:4});
    }
  });
}
scene("one targeted AG note, one IPC submission, one durable envelope and separate signature", async s=>{
  const first=await s.inbox.sendHandoff(s.note);
  assert.equal(first.ok,true,first.error);
  assert.equal(first.liveDeliveryState,"accepted");
  assert.equal(first.deliveryStatus,"queued_in_inbox");
  assert.equal(s.ag.length,1);
  assert.equal(s.ag[0].targetSessionId,s.bob);
  assert.equal(s.ag[0].deliveryId,first.note.liveDeliveryId);
  assert.ok(s.ag[0].message.includes(s.note.message));
  s.boot();
  const query={workspaceDir:s.project,sessionId:s.bob,hostId:"antigravity",markRead:false,includeAcked:true};
  assert.equal(s.inbox.listInbox(query).count,1);
  assert.equal(s.inbox.listInbox({...query,hostId:"codex"}).count,0);
  const letter=s.relay.projectInbox({...query,actor:"antigravity",deliveryId:first.note.liveDeliveryId})[0];
  assert.equal(letter.message,first.copyableSummary);
  assert.equal((await s.inbox.sendHandoff(s.note)).noteId,first.noteId);
  assert.equal(s.inbox.ackHandoff({...query,noteId:first.noteId,hostId:"codex"}).ok,false);
  assert.equal(s.inbox.ackHandoff({...query,noteId:first.noteId,actor:"codex"}).reason,"recipient_mismatch");
  assert.equal(s.inbox.listInbox({...query,markRead:true}).unreadCount,1);
  assert.equal(s.relay.ackDelivery({...query,actor:"antigravity",deliveryId:letter.deliveryId,summary:"已看"}).ok,true);
  s.boot();
  const replay=await s.inbox.sendHandoff(s.note);
  assert.equal(replay.note.ackReply,"已看");
  assert.equal(replay.note.ackedBy,"antigravity");
  assert.equal(replay.note.ackedSessionId,s.bob);
  assert.equal(replay.deliveryStatus,"acked");
  assert.equal(s.ag.length,1);
  assert.equal(s.codex.length,0);
});
scene("legacy selected UUID routes only to its unique host, preserves actual project and current pause", async s=>{
  const note={...s.note,fromHost:"antigravity",fromSessionId:s.bob,targetHostId:undefined,targetSessionId:s.alice};
  const first=await s.inbox.sendHandoff(note);
  assert.equal(first.deliveryStatus,"delivered_live",first.liveDeliveryReason);
  assert.equal(first.note.liveDeliveryTarget,"codex");
  assert.equal(s.codex[0].sessionId,s.alice);
  assert.equal(s.codex[0].projectWorkspaceDir,s.project);
  assert.equal(s.ag.length,0);
  s.boot();
  assert.equal((await s.inbox.sendHandoff(note)).noteId,first.noteId);
  const legacy={workspaceDir:s.project,sessionId:s.alice,noteId:first.noteId,hostId:"codex"};
  assert.equal(s.inbox.listInbox({...legacy,markRead:true}).notes[0].deliveryStatus,"read");
  assert.equal(s.inbox.ackHandoff({...legacy,actor:"codex"}).note.ackedBy,"codex");
  s.clash=true;
  for (const add of [{targetSessionId:""},{targetSessionId:s.alice},{targetSessionId:randomUUID()}]) {
    const kept=await s.inbox.sendHandoff({...note,...add,requestId:randomUUID()});
    assert.equal(kept.deliveryStatus,"queued_in_inbox");
    assert.equal(kept.liveDeliveryState,"not_confirmed");
  }
  const ambiguous=await s.relay.sendToSession({message:"不会寄出",targetSessionId:s.alice,workspaceDir:s.project});
  assert.equal(ambiguous.reason,"target_host_required");
  s.paused=true;
  const paused=await s.inbox.sendHandoff({...s.note,requestId:"paused"});
  assert.equal(paused.liveDeliveryState,"not_confirmed");
  assert.equal(s.codex.length,1);
  assert.equal(s.ag.length,0);
});
scene("a partial response or a status label alone cannot finish the Codex turn", async s=>{
  const req={targetHostId:"codex",targetSessionId:s.alice,fromHost:"antigravity",fromSessionId:s.bob,
    workspaceDir:s.project,message:"请核对"};
  for(const patch of [{completed:true,reply:" "},{completed:true,partial:true,reply:"还在看"},{deliveryStatus:"replied"}]){
    s.override=patch;
    const a=await s.relay.sendToSession({...req,idempotencyKey:randomUUID()});
    assert.equal(a.ok,true,a.error);
    assert.equal(a.completed,false);
    assert.notEqual(a.deliveryStatus,"replied");
    assert.equal(a.partial,!!patch.partial);
  }
});
test("an idempotent message is still a write, and command-only borrow cannot drop the target",async()=>{
  for (const mode of ["rpc","command"]) {
    const gates=[],sends=[],url="http://127.0.0.1:35001/unused",capability="session.sendMessage";
    let borrow;
    const api=mountBorrowRoutes({register:route=>{
      if (route.path.endsWith("/bus/borrow")) borrow=route.handler;
      return ()=>{};
    }},{
      getConnectedShells:()=>[{hostId:"sample",connected:true,callbackUrl:url,
        capabilities:[capability],provides:[{id:capability,mode,endpoint:url}]}],
      readJsonBody:async req=>req.body,sendJson:(res,status,body)=>Object.assign(res,{status,body}),
      checkExecutionAllowed:r=>{gates.push(r);return {allowed:r.readOnly,reason:"paused"}},
      resolveLoopbackCommandUrl:()=>url,postLocalCommand:async(...a)=>{sends.push(a);return {status:200,data:{ok:true}}}
    });
    try {
      const res={};
      await borrow({method:"POST",body:{targetHostId:"sample",capability,task:"only one",idempotent:true,
        args:{sessionId:"exact"}}},res);
      assert.equal(res.body.ok,false);
      assert.equal(res.body.reason,mode==="rpc"?"paused":"target_not_forwardable");
      assert.deepEqual(gates,mode==="rpc"?[{readOnly:false}]:[]);
      assert.equal(sends.length,0);
    } finally {api.dispose();}
  }
});
