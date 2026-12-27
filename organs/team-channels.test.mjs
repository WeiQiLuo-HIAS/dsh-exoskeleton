// Isolated CLI and stdio regression. A temporary HOME contains a fresh copy
// of the Antigravity stdio adapter, never a real profile or live command.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import { build } from "esbuild";
import { openClient } from "../shells/codex/client.mjs";
import { startExoskeletonDaemon } from "../daemon/server.mjs";
import { createReportDesk } from "../daemon/mobile-report-desk.mjs";

const {test,before,after,beforeAll,afterAll}=process.env.VITEST?await import("vitest"):await import("node:test");
const scenario=(name,run)=>process.env.VITEST?test(name,run,45000):test(name,{timeout:45000},run);
const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const parent=await realpath(tmpdir()), root=await mkdtemp(join(parent,"exo-long-"));
const home=join(root,"home"), exo=join(root,"exo"), dist=join(root,"dist"), runtime=join(exo,"runtime.json");
const entry=join(home,".gemini/config/plugins/exoskeleton-shell/server/mcp-server.mjs");
const a=join(root,"a","同名"), b=join(root,"b","同名");
const clients=[],env={EXOSKELETON_HOME:exo,EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:a,
  EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",EXOSKELETON_NO_AUTO_START:"1",
  HOME:home,USERPROFILE:home,CODEX_HOME:join(home,".codex"),APPDATA:join(home,"app"),LOCALAPPDATA:join(home,"local"),
  TMPDIR:root,TEMP:root,TMP:root};
for (const [k,v] of Object.entries(process.env)) if(/^(SystemRoot|SystemDrive|ComSpec|Path|PATHEXT|windir)$/i.test(k)) env[k]=v;
const identity=(ag,sid=randomUUID())=>({...env,[ag?"ANTIGRAVITY_CONVERSATION_ID":"CODEX_THREAD_ID"]:sid});
const cenv=identity(false),aenv=identity(true);
let core,codex,ag,another,anonymous;
const boot=()=>startExoskeletonDaemon({host:"127.0.0.1",port:0,homeDir:exo,runtimeFilePath:runtime,
  workspaceDir:a,distDir:dist,isolated:true,legacyEndpointPath:null,discoveryPort:null,
  disableHostProcessDiscovery:true,allowLiveHostDiscovery:false,findCloudflaredFn:()=>null});
async function client(vars,isAg=false){
  const c=await openClient({cwd:root,env:vars,...(isAg?{args:[entry]}:{})});
  clients.push(c);
  return c;
}
(beforeAll??before)(async()=>{
  await Promise.all([a,b,exo,dirname(entry)].map(path=>mkdir(path,{recursive:true})));
  await copyFile(file("shells/antigravity/server/mcp-server.mjs"),entry);
  await build({entryPoints:[file("core/entry.ts")],bundle:true,platform:"node",format:"esm",target:"node24",
    external:["node:*"],outfile:join(dist,"kernel.mjs")});
  // Two synthetic references used strictly offline. No real pairing, transport
  // credentials, connection, notifications or device access are involved.
  const remembered=["synthetic-device-one","synthetic-device-two"];
  const fake={isPairedDevice:id=>remembered.includes(id), getStatus:()=>({
    devices:remembered.map(deviceId=>({deviceId,appVersion:"4.3.0",connected:false}))})};
  const desk=createReportDesk({exoHome:exo,getE2eeStream:()=>fake});
  remembered.forEach(id=>desk.remember(id,"4.3.0"));
  core=await boot();
  assert.ok(core.isIsolated&&core.liveHostDiscoveryBlocked);
  codex=await client(cenv);
  ag=await client(aenv,true);
  another=await client(identity(false));
  anonymous=await client(env);
});
(afterAll??after)(async()=>{
  await Promise.allSettled(clients.map(c=>c.close()));
  await core?.close();
  if(dirname(root)===parent) await rm(root,{recursive:true,force:true,maxRetries:3});
});
async function team(c,dir,action,args={}){
  const r=await c.invoke("exo_organ",{op:"call",organId:"project-team",workspaceDir:dir,action,args});
  return r.via==="hot_organ"?r.data:r;
}
const cli=(vars,action,args)=>new Promise((resolve,reject)=>{
  const p=spawn(process.execPath,[file("scripts/exo-team.mjs"),action],
    {cwd:root,env:vars,stdio:["pipe","pipe","pipe"],windowsHide:true,timeout:12000});
  let out="",error="";
  p.stdout.setEncoding("utf8"); p.stderr.setEncoding("utf8");
  p.stdout.on("data",s=>out+=s); p.stderr.on("data",s=>error+=s);
  p.stdin.on("error",()=>{});p.on("error",reject);
  p.on("close",code=>resolve({code,out,error}));
  p.stdin.end(JSON.stringify(args));
});

async function owner(action,params={}){
  assert.equal(new URL(core.origin).hostname,"127.0.0.1");
  const response=await fetch(core.origin+"/api/exoskeleton/project-room",{method:"POST",redirect:"error",
    headers:{"content-type":"application/json"},body:JSON.stringify({action,workspaceDir:a,...params})});
  const value=await response.json();
  assert.ok(response.ok&&value.ok,value.error);
  return value;
}
async function command(vars,action,args={}){
  const r=await cli(vars,action,{workspaceDir:a,...args});
  assert.equal(r.code,0,r.error);
  return JSON.parse(r.out);
}
async function ref(client,dir=a){return (await team(client,dir,"status")).directionRef;}
async function prepare(client,dir=a){
  const directionRef=await ref(client,dir);
  await team(client,dir,"align",{directionRef,requestId:randomUUID(),note:"合成会话已确认项目"});
  return directionRef;
}

scenario("两个项目群从正式项目工具和旧 CLI 读回，只有被点名者能签收并核对原件",async()=>{
  const directionRef=await prepare(codex);
  await prepare(ag);
  const fields=["room_history","room_context","room_send","room_ack","report_devices","report_status","report","report_cancel"];
  const actions=codex.tools.find(t=>t.name==="exo_organ").inputSchema.properties.action.enum;
  for(const action of fields) assert.ok(actions.includes(action));
  await assert.rejects(team(another,a,"room_history"));
  const shared=await team(anonymous,a,"room_history");
  assert.deepEqual(shared.room.participants,[]);
  assert.equal(shared.room.messages.some(m=>m.kind==="group" || m.kind==="letter"),false);
  await assert.rejects(team(anonymous,a,"room_history",{global:true}));
  for(const [client,other,vars,hostId] of [[ag,codex,aenv,"antigravity"],[codex,ag,cenv,"codex"]]){
    const target=(await owner("history")).participants.find(p=>p.hostId===hostId);
    assert.ok(target);
    const {message}=await owner("send",{targets:[target.id],requestId:randomUUID(),text:"合成甲群消息 "+hostId});
    const checkReceipt=async()=>(await owner("history")).messages.find(m=>m.id===message.id).targets[0];
    await assert.rejects(team(anonymous,a,"room_history",{messageId:message.id}));
    await assert.rejects(team(anonymous,a,"room_ack",{directionRef,messageId:message.id,requestId:randomUUID(),summary:"无原会话"}));
    assert.doesNotMatch(JSON.stringify((await team(anonymous,a,"room_history")).room),/合成甲群消息/);
    assert.equal((await checkReceipt()).readConfirmed,false);
    await command(vars,"room_context");
    assert.equal((await checkReceipt()).readConfirmed,false);
    const history=(await team(client,a,"room_history")).room;
    assert.ok(history.ok&&history.messages.some(m=>m.id===message.id));
    assert.deepEqual(history.candidates,[]);
    assert.match((await command(vars,"room_context")).room.context,/合成甲群消息/);
    const ack={directionRef,messageId:message.id,summary:"看过原件",requestId:randomUUID()};
    await assert.rejects(team(other,a,"room_ack",ack));
    await assert.rejects(team(client,a,"room_ack",{...ack,global:true}));
    await assert.rejects(team(client,a,"room_ack",{...ack,directionRef:"stale"}));
    const slot=checkReceipt;
    assert.equal((await slot()).readConfirmed,true);
    assert.equal((await slot()).status,"已读");
    assert.ok((await team(client,a,"room_ack",ack)).room.acknowledged);
    assert.ok((await command(vars,"room_ack",ack)).room.replay);
    assert.equal((await slot()).readConfirmed,true);
    if(hostId==="antigravity"){
      const {delivery}=await team(client,a,"inbox",{deliveryId:message.targets[0].deliveryId});
      assert.equal(delivery.ackStatus,"acknowledged");
      assert.equal(delivery.ackEvidence,ack.summary);
    }
    const reply={directionRef,replyTo:message.id,text:"来自旧聊天的回复",requestId:randomUUID()};
    const sent=(await command(vars,"room_send",reply)).room;
    assert.equal(sent.message.replyTo,message.id);
    assert.ok((await team(client,a,"room_send",reply)).room.replay);
    assert.equal((await slot()).status,"已回复");
    // An explicit recipient must not silently become an ordinary group post.
    await assert.rejects(team(client,a,"room_send",{...reply,requestId:randomUUID(),global:"true"}));
    const beforeBad=(await owner("history")).messages.length;
    await assert.rejects(team(client,a,"room_send",{...reply,requestId:randomUUID(),targets:[target.id],broadcast:true}));
    assert.equal((await owner("history")).messages.length,beforeBad);
    const global={directionRef,global:true,text:"只在总群 "+hostId,requestId:randomUUID()};
    assert.ok((await team(client,a,"room_send",global)).room.ok);
    const context=(await team(client,a,"room_context",{global:true})).room.context;
    assert.match(context,/只在总群/);
    assert.doesNotMatch(context,/合成甲群消息/);
    assert.doesNotMatch(JSON.stringify((await command(vars,"room_history")).room.messages),/只在总群/);
  }
});

scenario("同项目并行读写群聊、接班与协商不相互等锁，急停只允许读取",async()=>{
  const directionRef=await prepare(codex);
  await prepare(ag);
  const tasks=[];
  for(let n=0;n<6;n++){
    const client=n%2===0?codex:ag;
    tasks.push(team(client,a,"room_send",{directionRef,text:"并发讨论"+n,requestId:"topic-"+n}),
      team(client,a,"discuss",{directionRef,note:"另项协商"+n,requestId:"parallel-"+n}),
      team(client,a,"room_history"),team(client,a,"resume"));
  }
  const all=await Promise.all(tasks);
  assert.equal(all.length,24);
  const messages=(await team(ag,a,"room_history")).room.messages;
  assert.equal(messages.filter(m=>m.text.startsWith("并发讨论")).length,6);
  assert.equal(messages.filter(m=>m.text.startsWith("另项协商")).length,6);
  await core.safety.stop({reason:"isolated check"});
  try {
    assert.ok((await team(codex,a,"room_context")).room.ok);
    assert.ok((await team(ag,a,"report_devices")).report.ok);
    await assert.rejects(team(ag,a,"room_send",{directionRef,text:"不应写入",requestId:"pause"}),/急停|暂停|isolated/);
  } finally {core.safety.resume();}
  assert.ok((await team(ag,a,"room_send",{directionRef,text:"恢复讨论",requestId:"pause"})).room.ok);
});

scenario("离线汇报按项目、实际会话和指定设备隔离，另一来源不能冒认或取消",async()=>{
  for(const [client,vars,other] of [[codex,cenv,ag],[ag,aenv,codex]]){
    const directionRef=await prepare(client);
    const available=(await team(client,a,"report_devices")).report;
    assert.equal(available.devices.length,2);
    assert.ok(available.devices.every(d=>d.verified&&!d.connected&&!d.canReport));
    assert.doesNotMatch(JSON.stringify(available),/synthetic-device/);
    const [one,two]=available.devices;
    const query={deviceId:one.deviceId,reportId:randomUUID()};
    const req={...query,directionRef,title:"合成汇报",text:"保留在临时离线队列的正文"};
    for(const extra of [{deviceId:"auto"},{deviceId:"missing"},{directionRef:"stale"},
      {url:"https://example.invalid/fake.apk"},{update:{version:"other"}}]){
      await assert.rejects(team(client,a,"report",{...req,...extra}));
    }
    await assert.rejects(team(anonymous,a,"report",req));
    const queued=(await team(client,a,"report",req)).report;
    assert.ok(queued.queued&&queued.canCancel&&!queued.received&&!queued.readConfirmed);
    assert.equal(queued.status,"queued");
    assert.equal(queued.deviceId,one.deviceId);
    assert.deepEqual((await command(vars,"report_devices")).report.devices,available.devices);
    const current=(await command(vars,"report_status",query)).report;
    assert.ok(current.queued&&!current.received);
    assert.doesNotMatch(JSON.stringify(current),/临时离线|synthetic-device/);
    assert.ok((await command(vars,"report",req)).report.replay);
    await assert.rejects(team(client,a,"report",{...req,deviceId:two.deviceId}));
    await assert.rejects(team(client,a,"report",{...req,text:"改稿"}));
    for(const [reader,dir,deviceId] of [[client,a,two.deviceId],[client,b,one.deviceId],
        [other,a,one.deviceId],[another,a,one.deviceId],[anonymous,a,one.deviceId]]){
      const q={...query,deviceId};
      await assert.rejects(team(reader,dir,"report_status",q));
      await assert.rejects(team(reader,dir,"report_cancel",{...q,directionRef:await ref(reader,dir)}));
    }
    assert.ok((await team(client,a,"report_status",query)).report.queued);
    const cancel={directionRef,...query};
    assert.equal((await command(vars,"report_cancel",cancel)).report.status,"cancelled");
    assert.equal((await team(client,a,"report_cancel",cancel)).report.replay,true);
    assert.equal((await team(client,a,"report_status",query)).report.status,"cancelled");
    assert.equal((await team(client,a,"report",req)).report.status,"cancelled");
  }
});
