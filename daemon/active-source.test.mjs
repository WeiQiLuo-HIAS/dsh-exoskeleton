const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {mkdtemp,mkdir,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {randomUUID} from "node:crypto";
import {createAgVisibleSource} from "./ag-visible-source.mjs";
import {mountVitalsRoutes} from "./vitals-routes.mjs";

async function setup(t) {
  const base=await mkdtemp(join(tmpdir(),"source-synthetic-"));
  const clear=()=>rm(base,{recursive:true,force:true});
  if (t.after)t.after(clear);else t.onTestFinished(clear);
  const exoHome=join(base,"hub"),root=join(base,".gemini"),workspaceDir=join(base,"a","sample"),other=join(base,"b","sample");
  for(const entry of [exoHome,root,workspaceDir,other])await mkdir(entry,{recursive:true});
  const live=[workspaceDir,other];
  const sid=randomUUID();
  const boot=()=>createAgVisibleSource({root,exoHome,workspaces:()=>live});
  const source=boot();
  const metadata={source:"antigravity",hookEvent:"PreToolUse",conversationId:sid,cwd:workspaceDir,
    historyRef:{product:"antigravity",sessionId:sid,workspaceDir}};
  const target={hostId:"antigravity",sessionId:sid,workspaceDir};
  const calls=[],events=[];
  let endpoint;
  const close=mountVitalsRoutes({register:r=>{
    if(r.path.endsWith("/vitals/telemetry")) endpoint=r.handler;
    return ()=>{};
  }},{checkAccess:()=>({ok:true}),
    observeHistory:data=>{calls.push(data);return source.observe(data);},onTelemetry:data=>events.push(data)});
  if(t.after)t.after(close);else t.onTestFinished(close);
  const send=async (data,extra={})=>{
    const res={end(text){this.value=JSON.parse(text);}};
    await endpoint({socket:{remoteAddress:"127.0.0.1"},method:"POST",headers:{host:"localhost"},body:data,...extra},res);
    return {code:res.statusCode,value:res.value};
  };
  return {root,other,live,exoHome,source,metadata,target,boot,events,calls,close,send};
}

test("active hook registers in memory without emitting a new turn or token estimate",async t=>{
  const {target,metadata,send,source,close,events,root}=await setup(t);
  const before=close.getVitalsSnapshot();
  assert.equal(source.describe(target).state,"unobserved");
  const hit=await send(metadata);
  assert.deepEqual(hit,{code:200,value:{ok:true,historyBinding:{state:"registered"}}});
  assert.equal(source.describe(target).state,"registered");
  for(let i=0;i<3;i++)assert.equal((await send(metadata)).code,200);
  assert.deepEqual(events,[]);
  assert.deepEqual(close.getVitalsSnapshot(),before);
  // No transcript existed at registration. Direct read returns public message once transcript exists.
  const log=join(root,"antigravity","brain",target.sessionId,".system_generated","logs");
  await mkdir(log,{recursive:true});
  const path=join(log,"transcript.jsonl");
  await writeFile(path,JSON.stringify({type:"USER_INPUT",source:"USER_EXPLICIT",content:"test user"}));
  const result=await source.read(target);
  assert.match(JSON.stringify(result),/test user/);
  assert.doesNotMatch(JSON.stringify(hit),/test user|brain|transcript\.jsonl/);
});
test("only the expected local five-field signal may reach the recorder",async t=>{
  const {metadata:b,send,source,calls,events,target}=await setup(t);
  for (const extra of [{toolCall:{}},{args:"redacted"},{modelName:"x"},{event:{title:"extra"}},
      {source:"other"},{historyNotice:"workspace_uncertain"},{conversationId:"wrong"},
      {historyRef:{...b.historyRef,transcriptPath:"no"}},{historyRef:null},{cwd:"."},
      {currentContextTokens:12},{hookEvent:" PreToolUse "},{hookEvent:"pretooluse"}]) {
    const reply=await send({...b,...extra});
    assert.equal(reply.code,400,JSON.stringify(extra));
  }
  assert.equal((await send(b,{socket:{remoteAddress:"192.0.2.10"}})).code,403);
  assert.equal((await send(b,{headers:{forwarded:"not-local"}})).code,403);
  assert.equal(calls.length,0);
  assert.equal(events.length,0);
  assert.equal(source.describe(target).state,"unobserved");
});
test("switching workspace or product via active hook updates smoothly without permanent blacklisting",async t=>{
  const {metadata:b,send,source,target,other}=await setup(t);
  assert.equal((await send(b)).code,200);
  const different={...b,cwd:other,historyRef:{...b.historyRef,workspaceDir:other}};
  assert.equal((await send(different)).code,200);
  assert.equal((await send({...b,historyRef:{...b.historyRef,product:"antigravity-cli"}})).code,200);
  assert.equal(source.describe({...target,workspaceDir:other}).state,"registered");
});
test("ordinary lifecycle hooks never permanently quarantine active signals",async t=>{
  const {metadata:b,send,source,target,other}=await setup(t);
  assert.equal(source.observe({...b,hookEvent:"SessionStart"}).state,"registered");
  assert.equal(source.observe({...b,hookEvent:"Stop",cwd:other}).state,"registered");
  assert.equal((await send(b)).code,200);
  assert.equal(source.describe(target).state,"registered");
});
