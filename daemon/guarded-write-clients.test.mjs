// Public stdio entry points, real local daemon, temporary files only.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { openClient } from "../shells/codex/client.mjs";
import { startExoskeletonDaemon } from "./server.mjs";
const {test,beforeAll,before,afterAll,after}=process.env.VITEST?await import("vitest"):await import("node:test");

const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const hash=text=>createHash("sha256").update(text).digest("hex");
const temp=await realpath(tmpdir()),root=await mkdtemp(join(temp,"exo-save-"));
const home=join(root,"home"),exo=join(root,"exo"),ws=join(root,"项目"),dist=join(root,"dist"),runtime=join(exo,"runtime.json");
const env={EXOSKELETON_HOME:exo,EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:ws,
  EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",EXOSKELETON_NO_AUTO_START:"1",
  HOME:home,USERPROFILE:home,CODEX_HOME:join(home,".codex"),COUNTRY:"test",APPDATA:join(home,"app"),LOCALAPPDATA:join(home,"local"),
  TMPDIR:root,TEMP:root,TMP:root};
for(const [k,v] of Object.entries(process.env))if(/^(SystemRoot|SystemDrive|ComSpec|Path|PATHEXT|windir)$/i.test(k))env[k]=v;
const identities={CODEX_THREAD_ID:randomUUID(),ANTIGRAVITY_CONVERSATION_ID:randomUUID()};
let core,ag,codex,bridge;
const clients=[];
const close=async()=>{
  await Promise.allSettled(clients.splice(0).map(c=>c.close()));await core?.close();
};
const boot=async()=>{
  core=await startExoskeletonDaemon({host:"127.0.0.1",port:0,homeDir:exo,runtimeFilePath:runtime,
    workspaceDir:ws,distDir:dist,isolated:true,legacyEndpointPath:null,discoveryPort:null,
    disableHostProcessDiscovery:true,allowLiveHostDiscovery:false,findCloudflaredFn:()=>null});
  assert.ok(core.isIsolated&&core.liveHostDiscoveryBlocked);
  const open=async(entry,vars)=>{const c=await openClient({cwd:root,env:{...env,...vars},...(entry?{args:[file(entry)]}:{})});
    clients.push(c);return c;};
  bridge=await open("scripts/mcp-bridge.mjs");
  ag=await open("shells/antigravity/server/mcp-server.mjs",{ANTIGRAVITY_CONVERSATION_ID:identities.ANTIGRAVITY_CONVERSATION_ID});
  codex=await open(null,{CODEX_THREAD_ID:identities.CODEX_THREAD_ID});
};
(beforeAll??before)(async()=>{
  await Promise.all([ws,exo,home].map(path=>mkdir(path)));
  await build({entryPoints:[file("core/entry.ts")],bundle:true,platform:"node",format:"esm",target:"node24",
    external:["node:*"],outfile:join(dist,"kernel.mjs")});
  await boot();
},30000);
(afterAll??after)(async()=>{await close();if(dirname(root)===temp)await rm(root,{recursive:true,force:true,maxRetries:3});});

const team=(action,args={})=>({op:"call",organId:"project-team",workspaceDir:ws,action,args});
const unwrap=r=>r?.via==="hot_organ"?r.data:r;
const direct=(c,action,args={})=>c.invoke("exo_exec",{op:action,workspaceDir:ws,...args});
const project=async(c,action,args={})=>unwrap(await c.invoke("exo_organ",team(action,args)));
const version=r=>({expectedVersion:r.currentVersionId,expectedSha256:r.currentSha256});
const original="合成初稿\n第二行",current="人工新稿\r\n保留本行",content="本次成品\n✓";

for(const [label,client,program] of [["普通客户端",()=>bridge,false],["反重力通用工具",()=>ag,false],
  ["Codex 项目",()=>codex,true],["反重力项目",()=>ag,true]]){
  test(label+"正常保存、原号、检查后手改、冲突字段与下一步",async()=>{
    const c=client(),filePath=label+".md",path=join(ws,filePath);
    await writeFile(path,original);
    const directionRef=(await project(codex,"status")).directionRef;
    const invoke=async(op,args={})=>program?(await project(c,op,{directionRef,filePath,...args})).artifact:
      direct(c,op,{filePath,...args});
    if(!program){
      const schema=c.tools.find(t=>t.name==="exo_exec").inputSchema.properties;
      for(const key of ["workspaceDir","filePath","expectedVersion","expectedSha256","requestId","content"])assert.ok(schema[key],key);
      for(const op of ["artifact_track","artifact_check","artifact_write"])assert.ok(schema.op.enum.includes(op),op);
    }
    const first=(await invoke("artifact_track")).artifact;
    assert.equal(first.currentSha256,hash(original));assert.equal(first.currentVersionId,"v1");
    assert.equal((await invoke("artifact_check",version(first))).overwriteBlocked,false);
    const request={...version(first),requestId:randomUUID(),content};
    const saved=await invoke("artifact_write",request);
    assert.ok(saved.written&&saved.current&&!saved.replay);
    assert.equal(saved.savedSha256,hash(content));assert.equal(saved.savedVersionId,"v2");
    assert.equal(await readFile(path,"utf8"),content);
    assert.ok((await invoke("artifact_write",request)).replay);
    await assert.rejects(invoke("artifact_write",{...request,content:"同号换稿"}));
    assert.equal((await invoke("artifact_check",version(saved))).overwriteBlocked,false);
    await writeFile(path,current);
    const stale={...version(saved),requestId:randomUUID(),content:"旧稿覆盖",filePath};
    const raw=await c.rpc("tools/call",program?{name:"exo_organ",arguments:team("artifact_write",{directionRef,...stale})}
      :{name:"exo_exec",arguments:{op:"artifact_write",workspaceDir:ws,...stale}});
    assert.equal(raw.isError,true);
    const detail=unwrap(raw.structuredContent),guard=program?(detail?.artifact||detail?.data?.artifact||detail):detail;
    assert.equal(guard?.written,false,"冲突仍须保留 written=false，实际字段 "+Object.keys(detail||{}).join(","));
    assert.equal(guard.reason,"artifact_version_changed");assert.equal(guard.overwriteBlocked,true);
    assert.equal(guard.currentVersionId,"v3");assert.equal(guard.currentSha256,hash(current));assert.equal(guard.humanModified,true);
    const hint=raw.content[0].text;
    assert.match(hint,/回读/);assert.match(hint,/v3/);assert.ok(hint.includes(hash(current)));
    assert.equal(await readFile(path,"utf8"),current);
    const replay=await invoke("artifact_write",request);
    assert.ok(replay.replay&&!replay.current&&replay.written);
    assert.equal(replay.currentSha256,hash(current));assert.equal(await readFile(path,"utf8"),current);
  });
}
test("项目方向省略时自动采用最新方向、忽略多余参数，显式传旧方向仍阻拦",async()=>{
  const filePath="direction.md";await writeFile(join(ws,filePath),original);
  const directionRef=(await project(codex,"status")).directionRef;
  const base=(await project(codex,"artifact_track",{filePath,directionRef})).artifact.artifact;
  const args={filePath,...version(base),requestId:randomUUID(),content};
  const updated=await project(codex,"direction",{directionRef,source:"direct-user",quote:"测试范围",key:"scope",
    summary:"仅限合成项目",requestId:randomUUID()});
  assert.notEqual(updated.directionRef,directionRef);
  // Stale explicit directionRef is still rejected
  await assert.rejects(project(ag,"artifact_write",{...args,directionRef}));
  assert.equal(await readFile(join(ws,filePath),"utf8"),original);
  // Omitting directionRef and passing extra unknown keys succeeds cleanly
  const okRes=await project(codex,"artifact_write",{...args,unrelated:1});
  assert.equal(okRes.artifact.written,true);
  assert.equal(await readFile(join(ws,filePath),"utf8"),content);
});
test("公开 stdio 入口 1 MiB 指完整文本字节，不包含 JSON 传输开销",async()=>{
  const filePath="limit.md",path=join(ws,filePath);await writeFile(path,original);
  const base=(await direct(bridge,"artifact_track",{filePath})).artifact;
  const text="字".repeat(349525)+"x";
  const args={filePath,...version(base),requestId:randomUUID(),content:text};
  const saved=await direct(bridge,"artifact_write",args);
  assert.equal(saved.savedSha256,hash(text));assert.equal(await readFile(path,"utf8"),text);
  await assert.rejects(direct(bridge,"artifact_write",{filePath,...version(saved),requestId:randomUUID(),content:text+"x"}));
  assert.equal(await readFile(path,"utf8"),text);
});
test("保存本身不能替未打开的工作区建立写入资格",async()=>{
  const workspaceDir=join(root,"第二项目"),filePath="independent.md",path=join(workspaceDir,filePath);
  await mkdir(workspaceDir);await writeFile(path,original);
  // Register a previous local baseline without opening the second project in this daemon.
  const response=await fetch(core.origin+"/api/exoskeleton/artifact/track",{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({workspaceDir,filePath}),redirect:"error"});
  assert.equal(response.status,200);
  const base=(await response.json()).artifact;
  const args={workspaceDir,filePath,...version(base),requestId:randomUUID(),content};
  const directionRef=(await project(codex,"status")).directionRef;
  for(const c of [codex,ag]){
    const attempted={...team("artifact_write",{...args,workspaceDir:undefined,directionRef}),workspaceDir};
    await assert.rejects(c.invoke("exo_organ",attempted),/打开项目/);
  }
  await assert.rejects(direct(bridge,"artifact_write",args),/打开项目/);
  assert.equal(await readFile(path,"utf8"),original);
  const status=await direct(bridge,"state",{workspaceDir});
  assert.equal(status.workspaceDir,workspaceDir);
  assert.equal((await direct(bridge,"artifact_write",args)).written,true);
  assert.equal(await readFile(path,"utf8"),content);
});
test("并发冲突、进程内原号回放、再次保存和急停不改稿",async()=>{
  const filePath="replay.md",path=join(ws,filePath);await writeFile(path,original);
  const base=(await direct(bridge,"artifact_track",{filePath})).artifact;
  const req={filePath,...version(base),requestId:randomUUID(),content};
  const save=()=>direct(bridge,"artifact_write",req);
  const [a,b]=await Promise.all([save(),save()]);
  assert.equal([a,b].filter(r=>r.replay).length,1);
  assert.ok((await save()).replay);
  const requests=["候选甲","候选乙"].map(text=>({...version(a),filePath,content:text,requestId:randomUUID()}));
  const statuses=await Promise.allSettled(requests.map(r=>direct(bridge,"artifact_write",r)));
  assert.equal(statuses.filter(r=>r.status==="fulfilled").length,1);
  const winner=statuses.find(r=>r.status==="fulfilled").value;
  assert.equal(winner.currentVersionId,"v3");
  const actual=await readFile(path,"utf8");assert.equal(winner.currentSha256,hash(actual));
  const changed=await save();assert.ok(changed.replay&&!changed.current);
  assert.equal(changed.currentSha256,winner.currentSha256);
  await core.safety.stop({reason:"isolated check"});
  await assert.rejects(direct(bridge,"artifact_write",{filePath,...version(winner),requestId:randomUUID(),content:"急停后"}));
  assert.equal(await readFile(path,"utf8"),actual);
});
