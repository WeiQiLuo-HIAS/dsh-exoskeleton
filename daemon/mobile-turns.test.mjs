// Disposable core, real project-team calls and a local named pipe with an injected recipient.
// No account, host CLI, project credentials, external service or mobile device is used.
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdtemp, mkdir, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { once } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { TimelineStore } from "../core/timeline.ts";
import { createProjectTeamOrgan } from "../organs/project-team.mjs";
import { invocation, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

async function fixture(run) {
  const home=await realpath(await mkdtemp(join(tmpdir(),"exo-mobile-turn-")));
  const ws=join(home,"a","same"), other=join(home,"b","same");
  const sid=randomUUID(), deviceId=randomUUID(), foreign=randomUUID();
  const frame={ home,ws,other,sid,deviceId,foreign,wakes:[],rpc:[],shells:[] };
  let receiver,server;
  const key="phone-"+randomUUID();
  const body={targetHostId:"antigravity",sessionId:sid,mode:"existing",workspaceDir:ws,
    idempotencyKey:key,message:"逐条核对，保留完整原文",autoActivateIdle:true,waitForReply:true};
  const query={deviceId,hostId:body.targetHostId,sessionId:sid,workspaceDir:ws,requestId:key};
  try {
    for(const dir of [ws,other])await mkdir(dir,{recursive:true});
    const timelines=new Map([ws,other].map(d=>[d,new TimelineStore(join(d,".workbench","timeline.jsonl"))]));
    const opts={exoHome:home,codexReturnEnabled:false,allowWake:()=>({allowed:true}),
      getConnectedShells:()=>frame.shells,
      getAntigravityApi:()=>({hasCredentials:()=>true,listSessions:async()=>({sessions:[{id:sid,workspaceDir:ws}]}),
        createConversation(){assert.fail("must not create a session");}})};
    frame.restart=()=>{
      frame.relay?.dispose();
      frame.relay=mountSessionRelayRoutes({register:()=>()=>{}},opts);
    };
    frame.restart();
    Object.assign(frame,{body,query,
      send: (patch={}, device=deviceId)=>frame.relay.sendMobile({...body,...patch},device),
      read: (patch={})=>frame.relay.readMobile({...query,...patch}),
      receive: async (result={state:"accepted",reason:"agentapi_exit_0"})=>{
        receiver=await startReceiver({home,command:join(home,"synthetic-never-run"),
          deliver:async(_cmd,d)=>{frame.wakes.push(d);return typeof result === "function" ? await result() : result;}});
      },
      makeDsh: async fn=>{
        server=createServer(async(req,res)=>{
          let raw="";req.setEncoding("utf8");
          for await (const chunk of req)raw+=chunk;
          const payload=JSON.parse(raw);
          frame.rpc.push(payload);
          const result=await fn(payload,req);
          res.setHeader("content-type","application/json");res.end(JSON.stringify(result));
        });
        server.listen(0,"127.0.0.1");await once(server,"listening");
        const endpoint="http://127.0.0.1:"+server.address().port+"/host/sessions/send";
        frame.shells=[{hostId:"dsh",connected:true,provides:[{id:"session.sendMessage",mode:"rpc",endpoint}]}];
        body.targetHostId=query.hostId="dsh";
        body.sessionId=query.sessionId="dsh:synthetic.1";
      },
    });
    const organ=createProjectTeamOrgan({version:"test", getOrigin:()=>"http://127.0.0.1:1",getRelay:()=>frame.relay,
      get:()=>assert.fail("history transport should not fetch a live project"),emit:()=>{},allowWrite:()=>({allowed:true})});
    frame.team=(action,args={}, {sessionId=sid,actor="antigravity",workspaceDir=ws}={})=>
      organ.invoke(action,args,{workspaceDir,requestedWs:workspaceDir,sessionId,actor,
        kernel:{getChassis:()=>({timeline:timelines.get(workspaceDir)}),getState:()=>({workspaceDir,blueprint:{nodes:[]}})}});
    await run(frame);
  }finally{
    frame.relay?.dispose();receiver?.close();
    if (server){const closed=once(server,"close");server.close();server.closeAllConnections();await closed;}
    await rm(home,{recursive:true,force:true});
  }
}
const receipt = (r,c,id) => {
  assert.equal(r.ok,true);
  assert.equal(r.hostId,c.query.hostId);
  assert.equal(r.sessionId,c.query.sessionId);
  assert.equal(r.conversationId,c.query.sessionId);
  assert.equal(r.workspaceDir,c.ws);
  assert.equal(r.requestId,c.query.requestId);
  assert.ok(r.deliveryId && r.deliveryStatus);
  if(id) assert.equal(r.deliveryId,id);
};
const denied = r => { assert.equal(r.ok,false);assert.ok(!r.reply && !r.completed); };
const pending = (r,state) => { if(state)assert.equal(r.state,state);assert.equal(r.completed,false);assert.ok(!r.reply); };

test("a mobile original is delivered once, signed by its target, answered once, and recovered by the same paired device",()=>fixture(async c=>{
  await c.receive();
  const sent=await c.send();
  receipt(sent,c);
  const {deliveryId}=sent;
  pending(sent);
  assert.equal(sent.readConfirmed,false);
  assert.equal(c.wakes.length,1);
  c.restart();
  const recovered=await c.read();
  receipt(recovered,c,deliveryId);
  pending(recovered);
  assert.equal(recovered.wake.state,"accepted");
  const {delivery,directionRef}=await c.team("inbox",{deliveryId});
  assert.equal(delivery.message,c.body.message);
  assert.equal(delivery.messageSha256,createHash("sha256").update(c.body.message).digest("hex"));
  const reply={deliveryId,directionRef,message:"确认收到。\n\n    精确代码\n末行",requestId:"reply-1"};
  await assert.rejects(c.team("reply",reply));
  const ack={deliveryId,directionRef,messageSha256:delivery.messageSha256,summary:"仅确认已收到"};
  await assert.rejects(c.team("ack",{...ack,messageSha256:"0".repeat(64)}));
  await assert.rejects(c.team("ack",ack,{sessionId:c.foreign}));
  await assert.rejects(c.team("ack",ack,{workspaceDir:c.other}));
  await assert.rejects(c.team("ack",ack,{actor:"codex"}));
  assert.ok((await c.team("ack",ack)).acknowledged);
  const signed=await c.read({deliveryId});
  pending(signed,"acknowledged");
  assert.equal(signed.readConfirmed,true);
  await assert.rejects(c.team("reply",reply,{sessionId:c.foreign}));
  await assert.rejects(c.team("reply",reply,{workspaceDir:c.other}));
  await assert.rejects(c.team("reply",{...reply,wake:"existing"}));
  await c.team("reply",reply);
  await c.team("reply",reply);
  await assert.rejects(c.team("reply",{...reply,requestId:"reply-2",message:"另一份答复"}));
  await assert.rejects(c.team("reply",{...reply,message:"原号改写"}));
  c.restart();
  for(const result of [await c.read(),await c.read({deliveryId}),await c.send()]){
    receipt(result,c,deliveryId);
    assert.equal(result.state,"replied");
    assert.equal(result.completed,true);
    assert.equal(result.reply,reply.message);
    assert.equal(result.readConfirmed,true);
  }
  assert.equal(c.wakes.length,1);
}));

test("a host timeout, signed progress or a done marker is never an explicit reply",()=>fixture(async c=>{
  await c.receive({state:"unknown",reason:"host_timeout"});
  const sent=await c.send();
  receipt(sent,c);
  const {deliveryId}=sent;
  for (const state of ["acknowledged","in_progress","done"]) {
    const ack=c.relay.ackDelivery({actor:"antigravity",sessionId:c.sid,workspaceDir:c.ws,deliveryId,
      status:state,summary:"进度说明不是答复"});
    assert.ok(ack.ok);
    const checked=await c.read({deliveryId});
    pending(checked,state);
    assert.equal(checked.wake.reason,"host_timeout");
    assert.equal(checked.readConfirmed,true);
  }
  assert.equal(c.wakes.length,1);
}));

test("request and delivery lookups are bound to paired device, workspace, host, target, and original body",()=>fixture(async c=>{
  await c.receive();
  const sent=await c.send();
  receipt(sent,c);
  const {deliveryId}=sent;
  for(const patch of [{deviceId:""},{deviceId:c.foreign},{workspaceDir:c.other},{sessionId:c.foreign},
    {hostId:"dsh"},{requestId:"not-the-request"},{deliveryId:"SD-different"}]){
    denied(await c.read({deliveryId,...patch}));
  }
  for(const patch of [{targetHostId:"dsh"},{workspaceDir:c.other},{sessionId:c.foreign},{message:"changed"}]) {
    denied(await c.send(patch));
  }
  denied(await c.send({},""));
  assert.equal(c.wakes.length,1);
  const other=await c.send({message:"另外一条消息",idempotencyKey:"distinct"});
  assert.notEqual(other.deliveryId,deliveryId);
  denied(await c.read({deliveryId:other.deliveryId}));
  const receipt1=await c.read();
  receipt(receipt1,c,deliveryId);pending(receipt1);
  assert.equal(c.wakes.length,2);
}));

test("DSH synchronous reply stays on the original, preserved through a reconnect and retry",()=>fixture(async c=>{
  const reply="本条回复\n\n    value = 1\n结束";
  await c.makeDsh(async({sessionId})=>({ok:true,sessionId,reply}));
  const r=await c.send();
  receipt(r,c);
  c.restart();
  for (const result of [r,await c.read(),await c.send()]) {
    receipt(result,c,r.deliveryId);
    assert.equal(result.state,"replied");
    assert.equal(result.completed,true);
    assert.equal(result.reply,reply);
  }
  assert.equal(c.rpc.length,1);
  assert.equal(c.rpc[0].sessionId,c.query.sessionId);
  assert.equal(c.rpc[0].waitForReply,true);
  denied(await c.read({deviceId:c.foreign}));
}));

test("the private phone original stays out of project-room groups while direct hook pull marks delivered cleanly",()=>fixture(async c=>{
  await c.receive();
  const {deliveryId}=await c.send();
  const spec=invocation(join(c.home,"synthetic-never-run"),c.wakes[0]);
  assert.deepEqual(spec.args,["send-message","--as-user",c.sid,c.body.message]);
  assert.equal(spec.directAsUser,true);
  const group=()=>c.relay.roomLetterGroups([c.ws,c.other]);
  assert.deepEqual([...group().values()],[[],[]]);
  const {delivery,directionRef}=await c.team("inbox",{deliveryId});
  assert.equal(delivery.allowReply,true);
  assert.equal(delivery.replyChannel,"paired_mobile");
  assert.match(delivery.replyGuide,/ack.*reply/);
  const ack={deliveryId,actor:"antigravity",sessionId:c.sid,workspaceDir:c.ws,summary:"已读"};
  for (const patch of [{actor:""},{sessionId:""},{summary:""},{reply:"代填答复"},{workspaceDir:c.other}]){
    denied(c.relay.ackDelivery({...ack,...patch}));
  }
  assert.equal((await c.read()).readConfirmed,false);
  assert.equal(c.relay.ackDelivery(ack).ok,true);
  await c.team("reply",{deliveryId,directionRef,requestId:"my-response",message:"给原设备的单条回答"});
  assert.deepEqual([...group().values()],[[],[]]);
  assert.equal(c.wakes.length,1);
}));

test("concurrent same-device requests wake once, the two paired namespaces remain distinct",()=>fixture(async c=>{
  await c.receive();
  const pending=c.send(), retry=c.send();
  denied(await c.send({message:"替换正文"}));
  const a=await pending, b=await retry;
  receipt(a,c);receipt(b,c,a.deliveryId);
  assert.equal(c.wakes.length,1);
  const second=await c.send({message:"另一台设备的本条正文"},c.foreign);
  receipt(second,c);
  assert.notEqual(second.deliveryId,a.deliveryId);
  assert.equal(c.wakes.length,2);
  denied(await c.read({deliveryId:a.deliveryId,deviceId:c.foreign}));
  denied(await c.read({deliveryId:second.deliveryId}));
  c.restart();
  receipt(await c.read(),c,a.deliveryId);
  receipt(await c.read({deviceId:c.foreign}),c,second.deliveryId);
  assert.equal(c.wakes.length,2);
}));

test("no older anonymous letter is converted to a paired-device receipt",()=>fixture(async c=>{
  const legacy=await c.relay.sendToSession({...c.body,fromHost:"shellmind",queueOnly:true,autoActivateIdle:false});
  assert.ok(legacy.deliveryId);
  await c.receive();
  denied(await c.read());
  denied(await c.read({deliveryId:legacy.deliveryId}));
  denied(await c.send());
  assert.equal(c.wakes.length,0);
}));

test("DSH omitted or wrong identity, a partial answer, or a summary never completes the original",()=>fixture(async c=>{
  let outcome;
  await c.makeDsh(async({sessionId})=>({ok:true,sessionId,reply:"excluded",...outcome}));
  const tests=[{sessionId:undefined},{sessionId:c.foreign},{workspaceDir:c.other},{hostId:"antigravity"},
    {deliveryId:"other"},{created:true},{partial:true},{queued:true},{completed:false},{summaryOnly:true},
    {state:"in_progress"},{conversationId:c.foreign},{ackStatus:"in_progress"},{state:"unknown"},{private:true}];
  for (const [i,patch] of tests.entries()) {
    outcome=patch;
    const idempotencyKey="check-dsh-"+i;
    for(const result of [await c.send({idempotencyKey}),await c.read({requestId:idempotencyKey}),await c.send({idempotencyKey})]){
      assert.ok(!result.completed && !result.reply, "did not reject DSH outcome "+JSON.stringify(patch));
      assert.ok(!JSON.stringify(result).includes("excluded"));
    }
    assert.equal(c.rpc.length,i+1);
  }
}));
