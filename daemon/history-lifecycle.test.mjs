const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {once} from "node:events";
import {spawn} from "node:child_process";
import {createServer} from "node:http";
import {randomUUID} from "node:crypto";
import {mkdtemp,mkdir,rm,readFile,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join,dirname,relative} from "node:path";
import {fileURLToPath} from "node:url";
import {mountVitalsRoutes} from "./vitals-routes.mjs";
import {mountHistoryAvailability,historyAvailability} from "./history-availability.mjs";
import {createAgVisibleSource} from "./ag-visible-source.mjs";
import {getSessionHistory} from "./session-visible-history.mjs";

const hook=fileURLToPath(new URL("../shells/antigravity/hooks/exo-hook.mjs",import.meta.url));
const cli=fileURLToPath(new URL("../scripts/exo-history-status.mjs",import.meta.url));
const telemetry="/api/exoskeleton/vitals/telemetry",status="/api/exoskeleton/session/history-status";
const cleanup=(t,fn)=>t.after?t.after(fn):t.onTestFinished(fn);
const sendJson=(res,code,value)=>{
  res.statusCode=code;res.setHeader("content-type","application/json");res.end(JSON.stringify(value));
};
const parse=async req=>{let text="";for await(const b of req)text+=b;return JSON.parse(text);};

async function fixture(t) {
  const base=await mkdtemp(join(tmpdir(),"exo-lifecycle-"));
  cleanup(t,()=>rm(base,{recursive:true,force:true,maxRetries:3}));
  const home=join(base,"home"),root=join(home,".gemini"),exoHome=join(base,"hub"),runtime=join(exoHome,"runtime.json");
  const ws=join(root,"antigravity","scratch","合成 项目"),other=join(base,"other","合成 项目");
  for (const dir of [exoHome,join(ws,".workbench"),other,join(base,"temp")]) await mkdir(dir,{recursive:true});
  const dirs=[ws],routes=new Map(),seen=[],inputs=[],calls=[],responses=[];
  const source=createAgVisibleSource({root,exoHome,workspaces:()=>dirs});
  const server={register(route) {routes.set(route.path,route.handler);return ()=>routes.delete(route.path);}};
  const flags={};
  const unmount=mountVitalsRoutes(server,{workspaceDir:ws,
    onTelemetry(data){seen.push(data);if(flags.throwTelemetry)throw Error("test-only");},
    observeHistory(input){
      inputs.push(input);
      if(flags.throwObserver)throw Error("test-only");
      if(flags.badState)return {state:"synthetic_secret",message:"synthetic-secret"};
      return source.observe(input);
    }
  });
  const unmountStatus=mountHistoryAvailability(server,{
    checkAccess:req=>({ok:req.socket.remoteAddress==="127.0.0.1"}),readJsonBody:parse,sendJson,
    describe:source.describe,hasWorkspace:dir=>dirs.some(d=>!relative(d,dir))
  });
  const http=createServer(async(req,res)=>{
    calls.push(req.url);
    if(req.url==="/health")return sendJson(res,200,{ok:true,pid:process.pid,origin});
    if(req.url===status && flags.extra)return sendJson(res,200,{ok:true,contentRead:false,
      historyAccess:{state:"registered",detail:"synthetic-secret",raw:"synthetic-secret"},messages:["synthetic-secret"]});
    if(req.url===telemetry){
      if(flags.unavailable)return sendJson(res,503,{ok:false});
      const end=res.end.bind(res);
      res.end=(body,...args)=>{responses.push(JSON.parse(body));return end(body,...args);};
    }
    if (routes.has(req.url))return routes.get(req.url)(req,res);
    // Never touch the local app. Delivery and project lookups get only a fake empty response.
    req.resume();sendJson(res,200,{ok:true,messages:[],data:{directionRef:"ref",unreadCount:0,unread:[]}});
  });
  http.listen(0,"127.0.0.1");await once(http,"listening");
  cleanup(t,async()=>{
    const closed=once(http,"close");http.close();http.closeAllConnections();await closed;unmountStatus();unmount();
  });
  const origin="http://127.0.0.1:"+http.address().port;
  await writeFile(runtime,JSON.stringify({pid:process.pid,origin}));
  const env={HOME:home,USERPROFILE:home,EXOSKELETON_HOME:exoHome,EXOSKELETON_RUNTIME_FILE:runtime,
    CODEX_HOME:join(home,".codex"),APPDATA:join(home,"app"),LOCALAPPDATA:join(home,"local"),TMP:join(base,"temp"),
    TEMP:join(base,"temp"),TMPDIR:join(base,"temp"),EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",EXOSKELETON_HOOK_TIMEOUT_MS:"1400"};
  for (const k of ["SystemRoot","windir","SystemDrive"])if(process.env[k])env[k]=process.env[k];
  const run=async(args,payload,patch={})=>{
    const cp=spawn(process.execPath,args,{cwd:ws,windowsHide:true,timeout:7000,env:{...env,...patch}});
    let out="",err="";cp.stdout.on("data",b=>out+=b);cp.stderr.on("data",b=>err+=b);
    cp.stdin.end(JSON.stringify(payload));
    const [code]=await once(cp,"close");
    return {code,out,err};
  };
  const post=async(path,input)=>{
    const r=await fetch(origin+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(input)});
    return {code:r.status,...await r.json()};
  };
  const session=async(sid=randomUUID(),text="")=>{
    const path=join(root,"antigravity","brain",sid,".system_generated","logs","transcript.jsonl");
    await mkdir(dirname(path),{recursive:true});
    if(text)await writeFile(path,JSON.stringify({type:"PLANNER_RESPONSE",source:"MODEL",response:text,input_tokens:1}));
    const target={hostId:"antigravity",sessionId:sid,workspaceDir:ws};
    const payload={conversationId:sid,cwd:ws,workspacePaths:[ws],transcriptPath:path};
    const invoke=async(patch={},event="PreInvocation",env={})=>{
      const n=responses.length;
      const result=await run([hook,event],{...payload,...patch},env);
      assert.equal(result.code,0,result.err);
      return responses[n];
    };
    const metadata=async()=>post(status,target);
    const page=()=>getSessionHistory(target,{dirs,readAgHistory:source.read,describeHistory:source.describe});
    return {sid,path,target,payload,invoke,metadata,page};
  };
  return {dirs,ws,other,source,session,post,run,inputs,seen,calls,flags,base};
}

test("a lone PreInvocation binds without usage metrics; checking metadata never requests a transcript, delivery or any other host",async t=>{
  const {session,calls,run,inputs,seen}=await fixture(t);
  const c=await session("conv-root-001");
  assert.equal((await c.metadata()).historyAccess.state,"unobserved");
  const event=await c.invoke();
  assert.equal(event.accepted,false);
  assert.deepEqual(event.historyBinding,{state:"registered"});
  assert.equal(seen.length,1);
  assert.deepEqual(Object.keys(inputs[0].historyRef).sort(),["product","sessionId","workspaceDir"]);
  assert.doesNotMatch(JSON.stringify(inputs[0]),/transcript\.jsonl/);
  assert.equal((await c.page()).historyAccess.state,"waiting");
  await writeFile(c.path,JSON.stringify({type:"USER_INPUT",source:"USER_EXPLICIT",content:"synthetic-secret"}));
  calls.length=0;
  const result=await run([cli],c.target);
  assert.equal(result.code,0,result.err);
  assert.deepEqual(calls,["/health",status]);
  assert.doesNotMatch(result.out,/synthetic-secret|transcript\.jsonl|conv-root-001/);
  const data=JSON.parse(result.out);
  assert.equal(data.contentRead,false);
  assert.equal(data.historyAccess.state,"registered");
  const got=await c.page();
  assert.equal(got.scope,"native");
  assert.equal(got.messages[0].text,"synthetic-secret");
  assert.equal((await c.metadata()).historyAccess.state,"registered");
},15000);

test("legacy, child, conflicting alias and ambiguous project heartbeats do not block direct transcript read",async t=>{
  const {session,ws,other,flags,base,post}=await fixture(t);
  const legacy=await session(undefined,"真实可见正文");
  const ack=await post(telemetry,{source:"antigravity",conversationId:legacy.sid,hookEvent:"PreInvocation",cwd:ws});
  assert.deepEqual(ack.historyBinding,{state:"registered"});
  assert.equal((await legacy.metadata()).historyAccess.state,"registered");
  assert.deepEqual((await legacy.page()).messages.map(m=>m.text),["真实可见正文"]);
  const unidentified=await session();
  assert.equal((await unidentified.invoke({conversationId:undefined})).historyBinding.state,"invalid_reference");
  assert.equal((await unidentified.metadata()).historyAccess.state,"unobserved");
  const absent=await session();
  assert.equal(await absent.invoke({},"PreInvocation",{EXOSKELETON_RUNTIME_FILE:join(base,"absent")}),undefined);
  flags.unavailable=true;
  assert.equal(await absent.invoke(),undefined);
  assert.equal((await absent.metadata()).historyAccess.state,"unobserved");
},25000);

test("project association stays clean across unmount, alias-only ID, hidden-only file and workspace switch",async t=>{
  const {session,dirs,ws,other}=await fixture(t);
  const c=await session();
  dirs.pop();
  assert.equal((await c.metadata()).code,400);
  dirs.push(ws);
  assert.equal((await c.invoke({conversationId:undefined,session_id:c.sid,cwd:undefined})).historyBinding.state,"registered");
  await writeFile(c.path,JSON.stringify({type:"TOOL_CALL",arguments:"synthetic-secret"}));
  assert.equal((await c.page()).historyAccess.state,"no_public_text");
  assert.equal((await c.invoke({cwd:other})).historyBinding.state,"registered");
  assert.equal((await c.invoke({workspacePaths:undefined},"Stop")).historyBinding.state,"registered");
  const second=await session();
  assert.equal((await second.invoke({},"SessionStart")).historyBinding.state,"registered");
},18000);

test("telemetry and source callbacks are independent; outside the public vocabulary, nothing arbitrary is reflected",async t=>{
  const {session,flags,post,inputs,seen}=await fixture(t);
  const c=await session();
  const input={source:"antigravity",conversationId:c.sid,hookEvent:"PreInvocation",cwd:c.target.workspaceDir};
  flags.throwTelemetry=true;
  assert.deepEqual((await post(telemetry,input)).historyBinding,{state:"registered"});
  flags.throwTelemetry=false;
  flags.throwObserver=true;
  assert.deepEqual((await post(telemetry,input)).historyBinding,{state:"unverified"});
  flags.throwObserver=false;
  assert.equal(seen.length,2);
  assert.deepEqual((await post(telemetry,{...input,historyRef:{raw:"synthetic-secret"}})).historyBinding,{state:"invalid_reference"});
  assert.equal(JSON.stringify(inputs.at(-1)).includes("synthetic-secret"),false);
  assert.equal((await post(telemetry,{...input,source:"dsh"})).historyBinding,undefined);
  assert.equal(inputs.length,3);
  flags.badState=true;
  assert.deepEqual((await post(telemetry,input)).historyBinding,{state:"unverified"});
});

test("CLI refuses extra input and projects only canonical metadata even for an older daemon response",async t=>{
  const {session,run,flags,calls}=await fixture(t);
  const c=await session();
  assert.notEqual((await run([cli],{...c.target,raw:"synthetic-secret"})).code,0);
  assert.deepEqual(calls,[]);
  flags.extra=true;
  const result=await run([cli],c.target);
  assert.equal(result.code,0,result.err);
  assert.deepEqual(JSON.parse(result.out),{ok:true,historyAccess:historyAvailability("registered"),contentRead:false});
},15000);

test("isolated server metadata does not mount a project or call DSH; re-registration updates the visible status",async t=>{
  const {startExoskeletonDaemon}=await import("./server.mjs");
  const {base,ws,dirs,other,calls,run,session}=await fixture(t);
  const home=join(base,"server"),runtime=join(home,"runtime.json");
  await mkdir(home);
  const daemon=await startExoskeletonDaemon({host:"127.0.0.1",port:0,isolated:true,homeDir:home,workspaceDir:ws,
    runtimeFilePath:runtime,discoveryPort:null,legacyEndpointPath:null,allowLiveHostDiscovery:false,
    disableHostProcessDiscovery:true,findCloudflaredFn:()=>null});
  cleanup(t,()=>daemon.close());
  assert.ok(daemon.liveHostDiscoveryBlocked && daemon.isIsolated);
  const post=async(path,body)=>{
    const r=await fetch(daemon.origin+path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});
    return {status:r.status,...await r.json()};
  };
  const t1=(await session()).target, dsh={...t1,hostId:"dsh"};
  assert.equal((await post(status,t1)).historyAccess.state,"disabled");
  assert.equal((await post(status,{...t1,workspaceDir:other})).status,400);
  assert.equal((await post(status,{...t1,workspaceDir:other})).status,400);
  if(process.platform==="win32")assert.equal((await post(status,{...t1,workspaceDir:ws.toUpperCase()})).historyAccess.state,"disabled");
  assert.equal((await post(telemetry,{source:"antigravity",conversationId:t1.sessionId,hookEvent:"PreInvocation",
    cwd:dirs[0]})).historyBinding.state,"disabled");
  const shell=(verb,provides)=>post("/api/workbench-v2/shell/"+verb,{hostId:"dsh",pid:process.pid,provides});
  assert.equal((await post(status,dsh)).historyAccess.state,"dsh_unavailable");
  assert.ok((await shell("register",[])).ok);
  assert.equal((await post(status,dsh)).historyAccess.state,"dsh_unsupported");
  const endpoint=JSON.parse(await readFile(join(base,"hub","runtime.json"),"utf8")).origin+"/demo";
  assert.ok((await shell("register",[{id:"session.list",endpoint},{id:"session.history",endpoint:endpoint+"/history"}])).ok);
  assert.equal((await post(status,dsh)).historyAccess.state,"dsh_declared");
  const result=await run([cli],dsh,{EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_HOME:home});
  assert.equal(result.code,0,result.err);
  assert.deepEqual(JSON.parse(result.out),{ok:true,historyAccess:historyAvailability("dsh_declared"),contentRead:false});
  assert.deepEqual(calls,[]);
  assert.ok((await shell("unregister")).removed);
  assert.equal((await post(status,dsh)).historyAccess.state,"dsh_unavailable");
},20000);

test("T38 telemetry and the selected-session API never expose private paths and never quarantine direct transcript reads",async t=>{
  const {session,post,ws,other,dirs}=await fixture(t);
  const c=await session("conv-root-001","真实聊天记录");
  const base={source:"antigravity",conversationId:c.sid,hookEvent:"PreInvocation",cwd:ws};
  const historyRef={product:"antigravity",sessionId:c.sid,workspaceDir:ws};
  dirs.push(other);
  const ack=await post(telemetry,{...base,historyRef});
  assert.deepEqual(ack.historyBinding,{state:"registered"});
  assert.doesNotMatch(JSON.stringify(ack.historyBinding),/真实聊天记录|transcript\.jsonl/);
  const meta=await c.metadata();
  assert.equal(meta.contentRead,false);
  assert.equal(meta.historyAccess.state,"registered");
  assert.doesNotMatch(JSON.stringify(meta),/真实聊天记录|transcript\.jsonl|conv-root-001/);
  assert.equal((await c.page()).scope,"native");
  // Even after notices or workspace changes, real history remains readable
  await post(telemetry,{...base,historyNotice:"transcript_mismatch"});
  assert.equal((await c.page()).scope,"native");
  assert.deepEqual((await c.page()).messages.map(m=>m.text),["真实聊天记录"]);
});
