// Exercise the actual registered routes, Codex directory adapter and two durable stores.
// No actual Codex process, AG endpoint or real conversation is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync,rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { randomUUID } from "node:crypto";
import { createCodexMobile } from "./codex-mobile.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
function scene(name,fn) {
  test(name,async()=>{
    const home=mkdtempSync(join(tmpdir(),"wire-roundtrip-"));
    const project=join(home,"workbench"),native=join(home,"new-chat"),other=join(home,"else","workbench");
    const thread=randomUUID(),sender=randomUUID();
    const t={id:thread,name:"导览",cwd:native,status:{type:"idle"}};
    let core;
    const state={project,native,other,thread,sender,placed:[],reads:[],checks:[],block:"",returning:[],
      request:{targetHostId:"codex",targetSessionId:thread,fromHost:"antigravity",fromSessionId:sender,
        message:"第七版还差什么？",workspaceDir:project,idempotencyKey:"wire-1"}};
    function boot(){
      core?.dispose();
      const routes=new Map();
      const codex=createCodexMobile({exoHome:home,file:join(home,"fake.exe"),
        allowed:ws=>{state.checks.push(ws);return ws!==state.block},
        call:async(_,work)=>work(async(method,q)=>{
          if(method==="thread/read")return {thread:t};
          assert.equal(method,"thread/list");
          return {data:q.cwd&&q.cwd!==native?[]:[t]};
        }),
        deliver:async(_,input)=>{state.placed.push(input);return {state:"queued",reason:"resume_requested"}},
        read:async(_,input)=>{state.reads.push(input);return state.answer||{state:"pending",reason:"prompt_not_found"}},
        readHistory:async()=>({ok:true,messages:[]})});
      const web={register(route){routes.set(route.path,route.handler);return ()=>routes.delete(route.path)}};
      core=mountSessionRelayRoutes(web,{exoHome:home,codexMobile:codex,allowWake:()=>({allowed:true}),
        codexReturnEnabled:false,getAntigravityApi:()=>null,readJsonBody:async req=>req.body,
        sendJson:(res,status,body)=>Object.assign(res,{status,body})});
      state.http=async(action,body,query="")=>{
        const path="/api/exoskeleton/sessions/"+action;
        const res={};await routes.get(path)({url:path+query,method:body?"POST":"GET",body},res);
        return res.body;
      };
      state.core=core;state.codex=codex;
    }
    state.boot=boot;
    try {boot();await fn(state)}finally{core?.dispose();rmSync(home,{recursive:true,force:true,maxRetries:3})}
  })
}
scene("named Codex thread keeps the project and its native directory through restart and explicit recipient ack",async s=>{
  const a=await s.http("send",s.request);
  assert.equal(a.ok,true,a.error);
  assert.equal(a.workspaceDir,s.project);
  assert.equal(a.delivery.nativeWorkspaceDir,s.native);
  assert.equal(a.delivery.deliveredAt,undefined);
  assert.equal(s.placed.length,1);
  assert.equal(s.placed[0].sessionId,s.thread);
  assert.ok(s.checks.includes(s.native)&&s.checks.includes(s.project));
  s.boot();
  const retry=await s.http("send",s.request);
  assert.equal(retry.deliveryId,a.deliveryId);
  assert.equal(retry.idempotent,true);
  for (const k of ["workspaceDir","nativeWorkspaceDir","queued","completed","partial","targetSessionId","deliveryStatus"])
    assert.equal(retry[k],a[k],k);
  assert.equal(retry.workspaceDir,s.project);
  assert.equal(retry.nativeWorkspaceDir,s.native);
  assert.equal(s.placed.length,1);
  assert.equal((await s.http("send",{...s.request,workspaceDir:s.other})).ok,false);
  const who={actor:"codex",sessionId:s.thread,workspaceDir:s.project,deliveryId:a.deliveryId};
  assert.equal(s.core.projectInbox(who)[0].message,s.request.message);
  assert.equal(s.core.projectInbox({...who,workspaceDir:s.native}).length,0);
  assert.equal(s.core.projectInbox({...who,sessionId:randomUUID()}).length,0);
  const ack={...who,summary:"本会话已核对第七版。",messageSha256:a.delivery.messageSha256};
  assert.equal((await s.http("ack",{...ack,sessionId:randomUUID()})).ok,false);
  assert.equal((await s.http("ack",ack)).ok,true);
  s.boot();
  const after=await s.http("delivery",null,"?deliveryId="+a.deliveryId);
  assert.equal(after.delivery.ackedSessionId,s.thread);
  assert.equal(after.ackStatus,"acknowledged");
});
scene("native history stays strict and neither policy is bypassed",async s=>{
  const where={sessionId:s.thread,workspaceDir:s.project,deviceId:"phone"};
  const view=await s.codex.historyCodexMobile(where);
  assert.equal(view.ok,false);
  assert.equal(view.reason,"codex_workspace_mismatch");
  assert.equal((await s.codex.historyCodexMobile({...where,workspaceDir:s.native})).ok,true);
  assert.equal((await s.codex.listCodexMobile({workspaceDir:s.project})).sessions.length,0);
  for(const block of [s.project,s.native]){
    s.block=block;
    assert.equal((await s.http("send",s.request)).reason,"paused");
  }
  assert.equal(s.placed.length,0);
});
scene("an ID lookup can discover a later answer and never resubmits or counts queue text as a reply",async s=>{
  const a=await s.http("send",{...s.request,workspaceDir:s.native});
  assert.equal(a.ok,true,a.error);
  assert.equal(a.delivery.reply,undefined);
  s.boot();
  const status=()=>s.http("status",null,"?deliveryId="+a.deliveryId+"&hostId=codex&conversationId="+s.thread);
  s.answer={state:"pending",partial:true,reply:"正在比较"};
  const b=await status();
  assert.equal(b.delivery.reply,"正在比较");
  assert.notEqual(b.deliveryStatus,"replied");
  const retry=()=>s.http("send",{...s.request,workspaceDir:s.native});
  const partial=await retry();
  assert.equal(partial.partial,true);
  assert.equal(partial.completed,false);
  s.answer={state:"replied",reply:"请补北门。"};
  const final=await status();
  assert.equal(final.delivery.reply,"请补北门。");
  assert.equal(final.deliveryStatus,"replied");
  assert.equal(final.delivery.ackedAt,undefined);
  assert.equal(s.placed.length,1);
  assert.ok(s.reads.every(r=>r.deliveryId===a.deliveryId && r.expectedPrompt===s.placed[0].text));
  s.boot();
  assert.equal((await s.http("delivery",null,"?deliveryId="+a.deliveryId)).delivery.reply,"请补北门。");
  const later=await s.http("ack",{actor:"codex",sessionId:s.thread,workspaceDir:s.native,
    deliveryId:a.deliveryId,summary:"原会话确认收到。"});
  assert.equal(later.ackStatus,"acknowledged");
  s.answer={state:"pending",partial:true,reply:"旧的中间结果"};
  s.boot();
  assert.equal((await status()).deliveryStatus,"replied");
  const replay=await retry();
  assert.equal(replay.completed,true);
  assert.equal(replay.partial,false);
  assert.equal(replay.queued,false);
  assert.equal(replay.reply,"请补北门。");
  assert.equal(s.placed.length,1);
});
scene("project-scoped receipt retains only verified delegation metadata and stays in that project",async s=>{
  const data={deviceId:"mobile-delegate",sessionId:s.thread,projectWorkspaceDir:s.project,
    text:"核对版本",requestId:"test-project-1",delegateReceipt:{refMessageId:"m2",refVersionId:"v5",junk:"untrusted"}};
  const first=await s.codex.sendCodexMobile(data);
  assert.equal(first.projectWorkspaceDir,s.project);
  assert.equal(first.workspaceDir,s.native);
  s.boot();
  const result=await s.codex.readCodexMobile({...data,deliveryId:first.deliveryId});
  assert.deepEqual(result.delegateReceipt,{refMessageId:"m2",refVersionId:"v5"});
  assert.equal((await s.codex.readCodexMobile({...data,projectWorkspaceDir:s.other})).ok,false);
  assert.equal((await s.codex.sendCodexMobile({...data,projectWorkspaceDir:s.other})).ok,false);
  assert.equal((await s.codex.sendCodexMobile({...data,delegateReceipt:{refMessageId:"m2",refVersionId:"v6"}})).ok,false);
  assert.equal(s.placed.length,1);
});
