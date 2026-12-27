// Isolated persistence and HTTP boundaries. No installed app, no user profile.
import assert from "node:assert/strict";
import {mkdtempSync,readFileSync,mkdirSync,writeFileSync,rmSync} from "node:fs";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {EventEmitter} from "node:events";
import {mountSessionRelayRoutes} from "./session-relay.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

function exercise(name,run) {
  const job=async()=>{
    const home=mkdtempSync(join(tmpdir(),"relay-restart-"));
    const file=join(home,"tape","session-deliveries.json"),routes=new Map(),events=[];
    const sid=randomUUID(),from=randomUUID();
    const s={home,file,sid,from,events,routes,opts:{}};
    s.boot=()=>{
      s.relay?.dispose();
      s.relay=mountSessionRelayRoutes({register(r){routes.set(r.path,r.handler);return ()=>routes.delete(r.path)}},
        {exoHome:home,allowWake:()=>({allowed:true}),readJsonBody:async req=>req.body,
          sendJson:(res,status,data)=>Object.assign(res,{status,data}),emitEvent:(event)=>events.push(event),
          ...s.opts});
    };
    s.send=(id,extra={})=>s.relay.sendToSession({targetHostId:"antigravity",targetSessionId:sid,
      workspaceDir:home,fromHost:"codex",fromSessionId:from,message:"文档核对 "+id,idempotencyKey:id,
      mode:"existing",queueOnly:true,...extra});
    try {mkdirSync(join(home,"tape"));await run(s);}
    finally {s.relay?.dispose();rmSync(home,{recursive:true,force:true,maxRetries:4});}
  };
  return process.env.VITEST?test(name,job,45000):test(name,{timeout:45000},job);
}

exercise("第 241 条后重启保留第一封未读，已完结原号不能再发",async s=>{
  s.boot();
  const first=await s.send("unread"), closed=await s.send("closed");
  assert.equal(first.ok,true);
  assert.equal(s.relay.ackDelivery({deliveryId:closed.deliveryId,actor:"antigravity",sessionId:s.sid,
    status:"done",summary:"本人读完并处理该条"}).ok,true);
  for(let i=0;i<241;i++)assert.equal((await s.send("p"+i)).ok,true);
  s.boot();
  assert.equal(s.relay.projectInbox({actor:"antigravity",sessionId:s.sid,workspaceDir:s.home,
    deliveryId:first.deliveryId})[0]?.message,"文档核对 unread");
  const retry=await s.send("unread");
  assert.equal(retry.deliveryId,first.deliveryId);
  assert.equal(retry.idempotent,true);
  const after=await s.send("closed");
  assert.equal(after.reason,"receipt_expired");
  assert.equal(after.ok,false);
  assert.equal(JSON.parse(readFileSync(s.file)).deliveries.length,242);
});

exercise("损坏的存档不被空库覆盖，原信和手机直发都不触达宿主",async s=>{
  let calls=0;
  s.opts.codexMobile={sendCodexMobile:async()=>{calls++;}};
  for(const broken of ["{","{}",'{"deliveries":[null]}','{"deliveries":[],"retired":["broken"]}']){
    writeFileSync(s.file,broken);s.boot();
    const r=await s.send("offline",{targetHostId:"codex",queueOnly:false});
    assert.equal(r.reason,"delivery_store_unavailable");
    assert.equal(s.relay.getFullDelivery({}).reason,r.reason);
    assert.equal((await s.relay.sendMobile({})).reason,r.reason);
    assert.equal(readFileSync(s.file,"utf8"),broken);
  }
  assert.equal(calls,0);
});

exercise("普通 DSH 已收到指令后断开回包，重启原号不重投，空响应也不能冒充送达",async s=>{
  const received=[];
  const server=createServer(async(req,res)=>{
    let data="";for await (const b of req)data+=b;
    received.push(JSON.parse(data));
    if(received.length===1){req.socket.destroy();return;}
    res.writeHead(200,{"content-type":"application/json"});res.end("{}");
  });
  await new Promise((resolve,reject)=>{server.on("error",reject);server.listen(0,"127.0.0.1",resolve);});
  try{
    const endpoint="http://127.0.0.1:"+server.address().port+"/send";
    s.opts.getConnectedShells=()=>[{hostId:"dsh",connected:true,provides:[{id:"session.sendMessage",endpoint}]}];
    s.boot();
    const extra={queueOnly:false,targetHostId:"dsh"};
    for(const key of ["lost","empty"]){
      const first=await s.send(key,extra);
      assert.equal(first.reason,"dsh_unconfirmed",JSON.stringify(first));
      assert.equal(first.deliveryId,received.at(-1).deliveryId);
      s.boot();
      const again=await s.send(key,extra);
      assert.equal(again.reason,first.reason);
      assert.equal(again.deliveryId,first.deliveryId);
      assert.equal(again.idempotent,true);
      assert.equal((await s.send(key,{...extra,message:"改写"})).ok,false);
    }
    assert.equal(received.length,2);
  }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});

exercise("Codex 未确认的投递首次和重启回查都不宣称排队或成功",async s=>{
  let calls=0;
  s.opts.codexMobile={sendCodexMobile:async a=>{calls++;return {ok:true,sessionId:a.sessionId,hostId:"codex",
    workspaceDir:join(s.home,"native"),projectWorkspaceDir:a.projectWorkspaceDir,requestId:a.requestId,
    deliveryId:"SD-unknown1-abcd",wakeState:"unknown",deliveryStatus:"unconfirmed",queued:false};}};
  for(let i=0;i<2;i++){
    s.boot();const out=await s.send("codex",{queueOnly:false,targetHostId:"codex"});
    assert.equal(out.deliveryStatus,"unconfirmed");
    assert.equal(out.queued,false);
    assert.doesNotMatch(out.message,/已投递|已发送|已排队/);
    assert.match(out.message,/尚未/);
  }
  assert.equal(calls,1);
});

exercise("旧拉信中断后能重取，完整回包只证实取走，认领与提升进度须原会话",async s=>{
  s.boot();const letter=await s.send("legacy");
  const identity={sessionId:s.sid,hostId:"antigravity",workspaceDir:s.home};
  const pull=async()=>{const res=new EventEmitter();
    await s.routes.get("/api/exoskeleton/sessions/pull")({body:identity,method:"POST"},res);
    assert.equal(res.status,200);assert.equal(res.data.count,1);return res;};
  (await pull()).emit("close");
  const row=()=>s.relay.getFullDelivery({deliveryId:letter.deliveryId}).delivery;
  assert.equal(row().deliveryStatus,"queued_for_hook_inject");
  (await pull()).emit("finish");s.boot();
  assert.equal(row().transportStatus,"legacy_hook_pickup");
  assert.ok(!row().ackedAt && !row().deliveredToSessionId);
  assert.ok(!s.events.includes("session.message_injected"));
  const a={deliveryId:letter.deliveryId,actor:"antigravity",summary:"已读原信"};
  for(const change of [{},{sessionId:randomUUID()},{sessionId:s.sid,ackedBy:"codex"}])
    assert.equal(s.relay.ackDelivery({...a,...change}).ok,false);
  assert.equal(s.relay.ackDelivery({...a,sessionId:s.sid}).ok,true);
  assert.equal(s.relay.ackDelivery({...a,status:"done"}).ok,false);
  assert.equal(row().ackStatus,"acknowledged");
});
