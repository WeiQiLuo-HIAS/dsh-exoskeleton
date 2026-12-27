const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { Readable } from "node:stream";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";

async function lab(t) {
  const base=await mkdtemp(join(tmpdir(),"active-telemetry-"));
  const home=join(base,"hub"),root=join(base,".gemini");
  const ws=join(base,"甲","同名 课题"),other=join(base,"乙","同名 课题"),cwd=join(ws,"文稿"),sid="synthetic-1";
  for(const d of [home,root,other,cwd])await mkdir(d,{recursive:true});
  const mounts=[ws,other],calls=[],events=[];
  const boot=()=>createAgVisibleSource({root,exoHome:home,workspaces:()=>mounts});
  const source=boot();
  const target={hostId:"antigravity",sessionId:sid,workspaceDir:ws};
  const metadata={source:"antigravity",hookEvent:"PreToolUse",conversationId:sid,cwd,
    historyRef:{product:"antigravity-ide",sessionId:sid,workspaceDir:ws}};
  let endpoint;
  const dispose=mountVitalsRoutes({register(r){
    if(r.path.endsWith("/vitals/telemetry")) endpoint=r.handler;
    return ()=>{};
  }},{observeHistory(d){calls.push(d);return source.observe(d);},onTelemetry(v){events.push(v);}});
  const cleanup=async()=>{dispose();await rm(base,{recursive:true,force:true,maxRetries:3});};
  if(t.after)t.after(cleanup);else t.onTestFinished(cleanup);
  async function send(chunks) {
    const req=Object.assign(Readable.from(chunks),{socket:{remoteAddress:"127.0.0.1"},headers:{host:"localhost"},method:"POST"});
    const res={end(data){this.payload=JSON.parse(data);}};
    await endpoint(req,res);
    return {status:res.statusCode,body:res.payload};
  }
  return {ws,other,cwd,metadata,target,source,boot,mounts,send,endpoint,dispose,calls,events,
    index:()=>readFile(join(home,"tape","ag-visible-sessions-v1.json"),"utf8")};
}

test("real loopback request registers in memory without writing ag-visible-sessions-v1.json quarantine db",async t=>{
  const f=await lab(t),start=f.dispose.getVitalsSnapshot(),server=createServer(f.endpoint);
  server.listen(0,"127.0.0.1");await once(server,"listening");
  const post=async metadata=>{
    const r=await fetch("http://127.0.0.1:"+server.address().port+"/api/exoskeleton/vitals/telemetry",
      {method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(metadata)});
    return {status:r.status,body:await r.json()};
  };
  try{
    const expected={status:200,body:{ok:true,historyBinding:{state:"registered"}}};
    assert.deepEqual(await post(f.metadata),expected);
    await assert.rejects(f.index());
    assert.deepEqual(f.dispose.getVitalsSnapshot(),start);
    assert.deepEqual(f.events,[]);
    assert.equal(f.source.describe(f.target).state,"registered");
  }finally{
    const closed=once(server,"close");server.close();server.closeAllConnections();await closed;
  }
});
test("Chinese cwd and historyRef survive arbitrary UTF-8 chunk boundaries",async t=>{
  const f=await lab(t),bytes=Buffer.from(JSON.stringify(f.metadata));
  const cuts=[bytes.indexOf(Buffer.from("课"))+1,bytes.lastIndexOf(Buffer.from("课"))+2];
  const result=await f.send([bytes.subarray(0,cuts[0]),bytes.subarray(cuts[0],cuts[1]),bytes.subarray(cuts[1])]);
  assert.equal(result.status,200);
  assert.deepEqual(f.calls,[f.metadata]);
  assert.deepEqual(f.events,[]);
});
test("ordinary telemetry works independently without quarantining workspace switches",async t=>{
  const f=await lab(t);
  const send=d=>f.send([Buffer.from(JSON.stringify(d))]);
  assert.equal((await send(f.metadata)).status,200);
  const notice={...f.metadata,hookEvent:"Stop",historyNotice:"transcript_mismatch",stepCount:2};
  delete notice.historyRef;
  assert.equal((await send(notice)).status,200);
  assert.equal(f.events.length,1);
  assert.equal(f.dispose.getVitalsSnapshot().heartbeat.stepCount,2);
  const other={...f.metadata,cwd:f.other,historyRef:{...f.metadata.historyRef,workspaceDir:f.other}};
  assert.equal((await send(other)).status,200);
  assert.equal(f.source.describe({...f.target,workspaceDir:f.other}).state,"registered");
});
test("extra arguments and invalid identifiers are rejected on strict PreToolUse route",async t=>{
  const f=await lab(t),send=d=>f.send([JSON.stringify(d)]);
  assert.equal((await send(f.metadata)).status,200);
  for(const extra of [{parentId:"parent"},{agentId:"child"},{toolName:"run_command"},
    {historyRef:{...f.metadata.historyRef,sessionId:"sibling"}},{cwd:f.other},{conversationId:"strm_1"},
    {source:"antigravity-ide"},{historyNotice:"transcript_missing"}]){
    assert.equal((await send({...f.metadata,...extra})).status,400);
  }
  assert.equal(f.calls.length,1);assert.equal(f.events.length,0);
});
test("raw UTF-8 limits are enforced before the observer or legacy telemetry sees an incomplete request",async t=>{
  const f=await lab(t), input=Buffer.from(JSON.stringify(f.metadata));
  const start=f.dispose.getVitalsSnapshot();
  const half=input.indexOf(Buffer.from("课"));
  const invalid=Buffer.concat([input.subarray(0,half),Buffer.from([0xe4]),input.subarray(half+3)]);
  const over=[input,Buffer.alloc(512*1024-input.length+1,32)];
  assert.equal((await f.send([invalid])).status,400);
  const err=await f.send(over);
  assert.equal(err.status,400);assert.match(err.body.error,/大小限制/);
  assert.equal(f.calls.length,0);assert.equal(f.events.length,0);
  assert.equal((await f.send([input,Buffer.alloc(512*1024-input.length,32)])).status,200);
  assert.deepEqual(f.calls,[f.metadata]);assert.deepEqual(f.dispose.getVitalsSnapshot(),start);
});