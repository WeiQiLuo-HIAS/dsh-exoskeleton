const {test} = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import {tmpdir} from "node:os";
import {mkdtemp, mkdir, writeFile, readFile, rm} from "node:fs/promises";
import {join, resolve} from "node:path";
import {createAgVisibleSource} from "./ag-visible-source.mjs";
import {describeDshHistory, historyAvailability, mountHistoryAvailability} from "./history-availability.mjs";
import {getSessionHistory} from "./session-visible-history.mjs";

const cleanup = (t, fn) => t.after ? t.after(fn) : t.onTestFinished(fn);
const onlyStatus = (value,expected) => {
  assert.equal(value.state,expected);
  assert.deepEqual(Object.keys(value).sort(),value.observedAt?["detail","observedAt","state"]:["detail","state"]);
  assert.equal(value.detail,historyAvailability(expected).detail);
  assert.doesNotMatch(value.detail,/未安装|未加载插件|synthetic-secret/);
};
async function fixture(t) {
  const base=await mkdtemp(join(tmpdir(),"t35-"));
  cleanup(t,()=>rm(base,{recursive:true,force:true,maxRetries:3}));
  const exoHome=join(base,"exo"),root=join(base,".gemini"),ws=join(base,"A","same"),other=join(base,"B","same");
  const sid="conv-root-001",product="antigravity",hostId="antigravity";
  const target={hostId,sessionId:sid,workspaceDir:ws};
  const binding={conversationId:sid,hookEvent:"PreInvocation",cwd:ws,historyRef:{sessionId:sid,product,workspaceDir:ws}};
  const logDir=join(root,product,"brain",sid,".system_generated","logs"),path=join(logDir,"transcript.jsonl");
  for(const dir of [exoHome,ws,other,logDir])await mkdir(dir,{recursive:true});
  const dirs=[ws,other],build=()=>createAgVisibleSource({exoHome,root,workspaces:()=>dirs}),source=build();
  const read=(s=source,input=target)=>getSessionHistory(input,{dirs,readAgHistory:s.read,describeHistory:s.describe});
  return {exoHome,root,ws,other,sid,dirs,target,binding,logDir,path,build,source,read};
}

test("AG status supports direct transcript read without permanent quarantine and projects finite vocabulary",async t=>{
  const {source:p,target,binding,other,path,read,exoHome,build}=await fixture(t);
  const beat={...binding,historyRef:undefined};
  onlyStatus(p.describe(target),"unobserved");
  onlyStatus(p.observe({...beat,cwd:undefined}),"heartbeat_only");
  onlyStatus(p.describe(target),"unobserved");
  onlyStatus(p.observe(beat),"registered");
  onlyStatus(p.describe(target),"registered");
  onlyStatus(p.observe({...binding,historyRef:{...binding.historyRef,sessionId:"other"}}),"invalid_reference");
  onlyStatus(p.observe(binding),"registered");
  assert.equal(p.remember(binding),true);
  onlyStatus(p.describe(target),"registered");
  onlyStatus((await read()).historyAccess,"waiting");
  for(const [file,state] of [["","no_public_text"],['{"type":"TOOL_CALL","body":"synthetic-secret"}',"no_public_text"],["{invalid","partial_source"]]){
    await writeFile(path,file);
    const page=await read();
    assert.equal(page.scope,"relay");
    assert.deepEqual(page.messages,[]);
    onlyStatus(page.historyAccess,state);
  }
  const visible=[{type:"USER_INPUT",source:"USER_EXPLICIT",content:"问题"},
    {type:"PLANNER_RESPONSE",source:"MODEL",response:"答复",thinking:"synthetic-secret"}];
  await writeFile(path,visible.map(x=>JSON.stringify(x)).join("\n"));
  const page=await read(build());
  assert.equal(page.scope,"native");
  assert.deepEqual(page.messages.map(m=>m.text),["问题","答复"]);
  onlyStatus(page.historyAccess,"native");
  onlyStatus(build().describe(target),"registered");
  await assert.rejects(readFile(join(exoHome,"tape","ag-visible-sessions-v1.json"),"utf8"));
});

test("switching workspace or remounting never leaves a stale quarantine lock",async t=>{
  const {dirs,ws,other,source:p,target,binding,path,read,build}=await fixture(t);
  await writeFile(path,JSON.stringify({type:"PLANNER_RESPONSE",source:"MODEL",response:"正常回复"}));
  assert.equal(p.remember(binding),true);
  onlyStatus(p.observe({...binding,cwd:other,historyRef:{...binding.historyRef,workspaceDir:other}}),"registered");
  for (const service of [p,build()]) {
    onlyStatus(service.describe(target),"registered");
    const page=await read(service);
    assert.equal(page.ok,true);
    assert.deepEqual(page.messages.map(m=>m.text),["正常回复"]);
    assert.equal(service.remember(binding),true);
  }
  dirs.shift();
  assert.equal((await read()).reason,"unknown_workspace");
  dirs.unshift(ws);
  onlyStatus((await read()).historyAccess,"native");
});

test("disabled reading and rejected identifiers remain distinct; no absolute path in diagnostics",async t=>{
  const {exoHome,source:p,binding,dirs,target}=await fixture(t);
  const off=createAgVisibleSource({exoHome,root:null,workspaces:()=>dirs});
  onlyStatus(off.observe(binding),"disabled");
  onlyStatus(off.describe(target),"disabled");
  for (const sessionId of ["../abc","CON","com2","aux.test","name.","UPPER","strm_123","ws:1"]) {
    onlyStatus(p.describe({...target,sessionId}),"invalid_reference");
    assert.equal(p.remember({...binding,conversationId:sessionId,historyRef:{...binding.historyRef,sessionId}}),false);
  }
});

const dsh={hostId:"dsh",sessionId:"demo:a",workspaceDir:resolve("fixtures/demo")};
const declared={hostId:"dsh",connected:true,provides:[{id:"session.list",endpoint:"http://127.0.0.1:1/list"},
  {id:"session.history",endpoint:"http://127.0.0.1:1/list/history"}]};
const dshPage=(shells,reader)=>getSessionHistory(dsh,{dirs:[dsh.workspaceDir],
  describeHistory:()=>describeDshHistory(shells),sessionRelay:{readDshHistory:reader}});

test("DSH distinguishes unsupported, duplicate sources, lost connection, empty visible page and wrong session", async()=>{
  onlyStatus(describeDshHistory([]),"dsh_unavailable");
  onlyStatus(describeDshHistory([{hostId:"dsh",connected:true}]),"dsh_unsupported");
  onlyStatus(describeDshHistory([declared,declared]),"dsh_ambiguous");
  onlyStatus(describeDshHistory([declared,{...declared,connected:false}]),"dsh_declared");
  const none=await dshPage([declared],async()=>null);
  onlyStatus(none.historyAccess,"dsh_unavailable");
  assert.equal(none.scope,"relay");
  onlyStatus((await dshPage([declared],async()=>({ok:true,...dsh,rows:[]}))).historyAccess,"no_public_text");
  const denied=await dshPage([declared],async()=>({ok:false,reason:"session_mismatch"}));
  assert.equal(denied.ok,false);
  onlyStatus(denied.historyAccess,"source_changed");
});

test("metadata status accepts one local mounted target and always projects only the finite vocabulary",async()=>{
  let route,calls=0;
  mountHistoryAvailability({register:r=>{route=r;}},{
    checkAccess:req=>({ok:!req.denied}),readJsonBody:req=>req.input,
    hasWorkspace:dir=>dir===dsh.workspaceDir,
    describe:target=>{calls++;assert.deepEqual(target,dsh);return {...historyAvailability("dsh_declared",123456789),
      detail:"synthetic-secret",raw:"synthetic-secret",messages:["synthetic-secret"]};},
    sendJson:(res,status,data)=>{res.status=status;res.data=data;},
  });
  const call=async(input,patch={})=>{
    const res={setHeader(k,v){this[k]=v;}};
    await route.handler({method:"POST",headers:{"content-type":"application/json"},input,...patch},res);
    assert.equal(res["Cache-Control"],"no-store");
    return res;
  };
  for(const [patch,status] of [[{denied:true},403],[{exoAuthenticatedEnvelope:true},403],[{exoRestrictedIngress:true},403],
    [{method:"GET"},405],[{headers:{}},415]])assert.equal((await call(dsh,patch)).status,status);
  for(const invalid of [null,[],{...dsh,extra:true},{...dsh,hostId:"other"},{...dsh,sessionId:""},{...dsh,workspaceDir:"other"}])
    assert.equal((await call(invalid)).status,400);
  assert.equal(calls,0);
  const res=await call(dsh);
  assert.equal(res.status,200);
  assert.equal(calls,1);
  assert.deepEqual(res.data,{ok:true,historyAccess:historyAvailability("dsh_declared",123456789),contentRead:false});
});

test("direct transcript read remains available across notices and product/workspace switches",async t=>{
  const {binding,source:p,target,other,path,read,build}=await fixture(t);
  const {historyRef,...event}=binding;
  await writeFile(path,JSON.stringify({type:"PLANNER_RESPONSE",source:"MODEL",response:"真实聊天回复"}));
  assert.equal(p.remember(binding),true);
  onlyStatus(p.observe({...event,historyNotice:"transcript_mismatch",cwd:other}),"registered");
  onlyStatus(p.observe({...binding,historyRef:{...historyRef,product:"antigravity-ide"}}),"registered");
  const page=await read(build());
  assert.equal(page.scope,"native");
  assert.deepEqual(page.messages.map(m=>m.text),["真实聊天回复"]);
});
