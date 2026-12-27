const { test: register } = process.env.VITEST ? await import("vitest") : await import("node:test");
const test = process.env.VITEST
  ? (name, run) => register(name, ctx => run({ after: fn => ctx.onTestFinished(fn) }))
  : register;
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";

const scope = "a".repeat(64), other = "b".repeat(64);
const digest=s=>createHash("sha256").update(s).digest("hex");
function fixture(t,{legacy=false}={}) {
  const home=mkdtempSync(join(tmpdir(),"phone-turn-")), ws=join(home,"project"), b=join(home,"else","project");
  for(const dir of [ws,b])mkdirSync(dir,{recursive:true});
  const sessions=["antigravity","dsh"].map(hostId=>({hostId,id:randomUUID(),workspaceDir:ws}));
  const [ag,dsh]=sessions, sent=[], reads=[], old=[], turns=new Map(), routes=new Map(), deltas=[];
  const oldSend=payload=>{
    old.push(payload);
    return {ok:true,targetHostId:payload.targetHostId,targetSessionId:payload.sessionId,deliveryId:"old-1",
      deliveryStatus:"queued_in_inbox",delivery:{workspaceDir:payload.workspaceDir}};
  };
  const relay={
    async listAllSessions(){return {sessions,hosts:[]};},sendToSession:oldSend,
    async sendMobile(payload,deviceId){
      sent.push({payload,deviceId});
      const key=deviceId+"|"+payload.idempotencyKey;
      if(!turns.has(key)) turns.set(key,{ok:true,receiptSupported:true,hostId:payload.targetHostId,
        targetHostId:payload.targetHostId,targetSessionId:payload.sessionId,sessionId:payload.sessionId,
        conversationId:payload.sessionId,workspaceDir:payload.workspaceDir,requestId:payload.idempotencyKey,
        deliveryId:randomUUID(),deliveryStatus:"queued_in_inbox",state:"queued",completed:false,
        reply:"internal-no-answer",message:"internal-no-answer",deviceId,privateField:"private",
        delivery:{workspaceDir:payload.workspaceDir,message:payload.message}});
      return turns.get(key);
    },
    async readMobile(input){
      reads.push(input);
      return turns.get(input.deviceId+"|"+input.requestId)||{ok:false,status:404,reason:"not_found",error:"查无原件"};
    },
  };
  if (legacy) {delete relay.readMobile;delete relay.sendMobile;}
  const deps={exoHome:home,projectReceiver:async()=>({ready:true,sessions:[ag]}),getSessionRelay:()=>relay,
    sessionRelay:relay,getConnectedShells:()=>[{hostId:"dsh"}],sessionHistory:async input=>({...input,ok:true,messages:[]}),
    disableHostProcessDiscovery:true,allowLiveHostDiscovery:false,
    readJsonBody:async req=>req.body,sendJson:(r,status,body)=>Object.assign(r,{status,body}),
    checkAccess:req=>req.headers.authorization==="Bearer invalid"?{ok:false,status:401}:{ok:true},
  };
  const host=mountMobileHostRoutes({register:r=>{routes.set(r.path,r.handler);return ()=>{};},
    dispatch:async(req,res)=>res.end(JSON.stringify(req.url.endsWith("/send")?oldSend(req.body):{sessions}))},deps);
  const stream=createE2eeStreamHandlers(deps);
  const send=(row=ag)=>({targetHostId:row.hostId,sessionId:row.id,workspaceDir:row.workspaceDir,
    requestId:"req-01",mode:"existing",action:"send",text:"synthetic",receiptScope:scope});
  const receipt=(row=ag)=>({...send(row),action:"receipt",text:undefined});
  async function http(body, options={}) {
    const name=options.name||"chat",url="/api/exoskeleton/mobile/"+name, res={};
    const token=options.token??"pair-a";
    const headers=token?{authorization:"Bearer "+token}:{};
    await routes.get(url.split("?")[0])({url,headers,exoAuthenticatedEnvelope:options.encrypted!==false,body,
      method:name.startsWith("sessions")?"GET":"POST"},res);
    return res;
  }
  const wsSend=input=>stream.onSessionSend({paired:true,deviceId:"phone-stream",hostId:dsh.hostId,
    sessionId:dsh.id,workspaceDir:ws,requestId:"req-01",mode:"existing",emitDelta:d=>deltas.push(d),...input});
  t.after(()=>{host.dispose();rmSync(home,{recursive:true,force:true});});
  return {home,ws,b,ag,dsh,send,receipt,http,wsSend,sent,reads,old,turns,relay,deltas,deps};
}
test("both paired lists and histories advertise real receipt support",async t=>{
  const {http,ag,dsh,send}=fixture(t);
  for(const row of [ag,dsh]){
    const r=await http(null,{name:"sessions?hostId="+row.hostId});
    assert.equal(r.body.receiptSupported,true);
    const history=await http({...send(row),text:undefined,receiptScope:undefined,action:"history"});
    assert.equal(history.body.receiptSupported,true);
    assert.equal((await http(null,{name:"sessions?hostId="+row.hostId,token:""})).body.receiptSupported,undefined);
  }
});
test("paired HTTP recovers by original request, replies only on verified completed results, and never resends",async t=>{
  const {http,ag,send,receipt,turns,sent,old}=fixture(t);
  const r=await http({...send(),deviceId:"untrusted"});
  assert.equal(r.status,200);
  assert.equal(r.body.receiptSupported,true);assert.equal(r.body.conversationId,ag.id);
  assert.equal(r.body.state,"queued");assert.equal(r.body.completed,false);assert.ok(!r.body.reply);
  assert.equal(sent[0].deviceId,"mobile:"+digest(JSON.stringify(["http:"+digest("pair-a"),scope])));
  assert.ok(!JSON.stringify(sent).includes(scope));assert.ok(!JSON.stringify(r).includes(scope));
  const row=[...turns.values()][0];
  for(const state of ["accepted","delivered","acknowledged","in_progress","done","unknown","failed"]){
    Object.assign(row,{state,completed:false,readConfirmed:["acknowledged","in_progress","done"].includes(state)});
    const {body}=await http(receipt());
    assert.equal(body.state,state);assert.equal(body.readConfirmed,row.readConfirmed);
    assert.equal(body.completed,false);assert.ok(!body.reply);
    assert.ok(!JSON.stringify(body).includes("internal-no-answer"));assert.ok(!JSON.stringify(body).includes("private"));
  }
  Object.assign(row,{state:"replied",completed:true,reply:"正式答复\n"+"长".repeat(9000)});
  const {body}=await http({...receipt(),deliveryId:r.body.deliveryId});
  assert.equal(body.reply,row.reply);assert.equal(body.completed,true);
  assert.equal(body.deliveryId,r.body.deliveryId);assert.equal(sent.length,1);assert.equal(old.length,0);
});
test("two phones with one HTTP pairing and the same number retain separate receipts",async t=>{
  const {http,dsh,send,receipt,old,turns}=fixture(t);
  const a=await http(send(dsh)),b=await http({...send(dsh),receiptScope:other});
  assert.equal(turns.size,2);assert.notEqual(a.body.deliveryId,b.body.deliveryId);
  assert.equal((await http(receipt(dsh))).body.deliveryId,a.body.deliveryId);
  assert.equal((await http({...receipt(dsh),receiptScope:other})).body.deliveryId,b.body.deliveryId);
  assert.equal((await http({...receipt(dsh),deliveryId:b.body.deliveryId})).body.ok,false);
  assert.equal((await http(receipt(dsh),{token:"pair-b"})).body.ok,false);
  assert.equal(old.length,0);
});
test("an invalid query cannot become a send, a forged scope cannot alter authority",async t=>{
  const {http,b,send,receipt,reads,sent,old}=fixture(t);
  for(const bad of [{text:"do not send"},{attachments:[{}]},{uploadId:"invalid"},{targetHostId:"auto"},
    {requestId:""},{workspaceDir:"",targetHostId:"dsh"},{workspaceDir:"",sessionId:"invalid-empty-project"},{sessionId:""},{mode:"new"},{idempotencyKey:"another"},{receiptScope:"x"},
    {conversationId:"other"},{action:"recepit",text:"do not send"}]){
    const r=await http({...receipt(),...bad});assert.ok(r.status>=400,JSON.stringify(bad));
  }
  assert.equal((await http(send(),{encrypted:false})).body.ok,false);
  assert.equal((await http(receipt(),{token:""})).status,403);
  assert.equal((await http(receipt(),{token:"invalid"})).status,401);
  assert.equal(reads.length,0);assert.equal(sent.length,0);assert.equal(old.length,0);
  await http(send());const r=await http({...receipt(),workspaceDir:b});
  assert.equal(r.body.ok,false);assert.ok(!r.body.reply);
});
test("WS tracks only the authenticated connection and never turns a receipt query into text",async t=>{
  const {http,dsh,wsSend,receipt,sent,reads,turns,deltas}=fixture(t);
  const send=await wsSend({text:"demo"});
  assert.equal(send.receiptSupported,true);assert.equal(sent[0].deviceId,"phone-stream");
  assert.equal(send.conversationId,dsh.id);
  assert.ok(!deltas.some(d=>d.stage==="completed"||d.stage==="reply"));
  const read={action:"receipt",deliveryId:send.deliveryId};
  assert.equal((await wsSend({...read,paired:false})).ok,false);
  assert.equal((await wsSend({...read,text:"not a query"})).ok,false);
  assert.equal(reads.length,0);
  assert.equal((await wsSend({...read,deviceId:"other"})).ok,false);
  assert.equal((await http(receipt(dsh))).body.ok,false);
  Object.assign([...turns.values()][0],{state:"replied",completed:true,reply:"from this session"});
  assert.equal((await wsSend(read)).reply,"from this session");
  assert.equal(sent.length,1);
});
test("legacy providers preserve old sends and reject read requests without invoking a send",async t=>{
  const {http,wsSend,send,receipt,old}=fixture(t,{legacy:true});
  const r=await http({...send(),receiptScope:undefined});
  assert.equal(r.body.deliveryId,"old-1");assert.match(r.body.reply,/排队/);
  assert.equal((await http({...receipt(),receiptScope:undefined})).body.ok,false);
  assert.equal((await wsSend({action:"receipt"})).ok,false);
  assert.equal(old.length,1);
});

test("AG read, progress, late reply and restart use one exact original, with no delivery marker on other phones",async t=>{
  const {home,ws,ag,http,send,receipt,deps}=fixture(t);
  const mount=()=>mountSessionRelayRoutes({register:()=>()=>{}},{exoHome:home,getAntigravityApi:()=>null,
    codexReturnEnabled:false,allowWake:()=>({allowed:true}),getConnectedShells:()=>[]});
  let relay=mount();
  t.after(()=>relay.dispose());
  deps.getSessionRelay=()=>relay;
  deps.sessionHistory=input=>getSessionHistory(input,{dirs:[ws],sessionRelay:relay,getAntigravityApi:()=>null});
  const plan={...send(),queueOnly:true};
  const [first,retry]=await Promise.all([http(plan),http(plan)]);
  assert.equal(first.status,200,first.body.error);
  const {deliveryId,requestId}=first.body;
  assert.ok(deliveryId);assert.equal(retry.body.deliveryId,deliveryId);
  assert.equal(first.body.state,"queued");assert.equal(first.body.completed,false);
  const history={targetHostId:"antigravity",sessionId:ag.id,workspaceDir:ws,action:"history",
    receiptScope:scope,requestIds:[requestId,requestId]};
  const visible=async changes=>{
    const response=await http({...history,...changes});
    assert.equal(response.status,200,response.body.error);
    assert.ok(!JSON.stringify(response.body).includes(scope));
    return response.body.messages;
  };
  assert.deepEqual((await visible()).map(m=>m.deliveryId),[deliveryId]);
  for (const change of [{receiptScope:other},{requestIds:[]},{requestIds:["other"]},
    {requestIds:undefined,receiptScope:undefined}]) {
    const messages=await visible(change);
    assert.ok(messages[0].text.includes(plan.text));
    assert.ok(messages.every(m=>!("deliveryId" in m)));
  }
  assert.equal((await http({...history,requestIds:Array(21).fill(requestId)})).status,400);
  const second=await http({...plan,receiptScope:other});
  assert.notEqual(second.body.deliveryId,deliveryId);
  assert.deepEqual((await visible({receiptScope:other})).filter(m=>m.deliveryId).map(m=>m.deliveryId),[second.body.deliveryId]);
  assert.deepEqual((await visible()).filter(m=>m.deliveryId).map(m=>m.deliveryId),[deliveryId]);
  assert.equal(relay.roomLetterGroups([ws]).get(ws).length,0);
  assert.equal(relay.roomLetters(ws).length,2);
  const envelope=relay.roomLetters(ws).find(d=>d.deliveryId===deliveryId);
  const target={deliveryId,actor:"antigravity",sessionId:ag.id,workspaceDir:ws};
  const ack={...target,requireSessionId:true,messageSha256:envelope.messageSha256,summary:"已确认收到"};
  assert.equal(relay.ackDelivery({...ack,sessionId:randomUUID()}).ok,false);
  for(const status of ["acknowledged","in_progress","done"]){
    assert.equal(relay.ackDelivery({...ack,status}).ok,true);
    const r=await http(receipt());
    assert.equal(r.body.state,status);
    assert.equal(r.body.readConfirmed,true);assert.equal(r.body.completed,false);assert.ok(!r.body.reply);
  }
  relay.dispose();relay=mount();
  const resumed=await http(receipt());
  assert.equal(resumed.body.deliveryId,deliveryId);
  assert.equal(resumed.body.state,"done");
  const reply={...target,message:"正式原文\n"+"甲".repeat(7400),requestId:"return-1",wake:"queue"};
  const result=await relay.replyDelivery(reply);
  assert.equal(result.ok,true,result.error);
  const answer=await http({...receipt(),deliveryId});
  assert.equal(answer.body.state,"replied");assert.equal(answer.body.completed,true);
  assert.equal(answer.body.reply,reply.message);assert.equal(answer.body.replyDeliveryId,result.deliveryId);
  assert.equal((await http({...receipt(),receiptScope:other})).body.state,"queued");
  assert.equal((await http(plan)).body.deliveryId,deliveryId);
  assert.equal(relay.roomLetters(ws).length,2);
});
