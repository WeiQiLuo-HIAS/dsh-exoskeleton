import { testHostEnv } from "../../scripts/test-support/host-env.mjs";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "./adapter.mjs";
import { roomCall } from "./room-actions.mjs";
import { connect, workspace } from "./runtime.mjs";
import { hint } from "./hooks/direction.mjs";
import { openClient } from "./client.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("旧工具复用同号回执，并发不重复、换参拒绝、丢回包不再写", async () => {
  const input = {op:"save_preference",rule:"不用感叹号",requestId:"legacy-retry-01"};
  let n=0;
  const api = async (_, {id,params}) => {
    const a=params.arguments;
    assert.equal(a.requestId,a.idempotencyKey);
    n++;
    if (a.requestId==="legacy-drop-01") throw Error("连接中断");
    return {id,jsonrpc:"2.0",result:{structuredContent:{ok:true,record:n}}};
  };
  const [first, second]=await Promise.all([call("exo_memory",input,api),call("exo_memory",{...input},api)]);
  assert.equal(n,1);
  assert.equal(first.record,second.record);
  assert.equal(second.replay,true);
  await assert.rejects(call("exo_memory",{...input,rule:"另一要求"},api),/同一请求号/);
  const lost={...input,requestId:"legacy-drop-01"};
  await assert.rejects(call("exo_memory",lost,api),/连接中断/);
  await assert.rejects(call("exo_memory",lost,api),/未重复执行/);
  assert.equal(n,2);
  const again=await call("exo_memory",{...input,requestId:undefined},api);
  assert.notEqual(again.requestId,first.requestId);
  assert.equal(n,3);
});

test("工单允许把 action 放在 args，入口或操作写了两种值时停止", async () => {
  await fixture(async workspaceDir => {
    let n=0;
    const api=async (_, {id,params}) => {
      n++;
      assert.equal(params.arguments.action,"list");
      return {id,jsonrpc:"2.0",result:{structuredContent:{ok:true,workspaceDir}}};
    };
    const input={organId:"wb_ticket",workspaceDir,args:{action:"list"}};
    await call("exo_organ",input,api);
    await assert.rejects(call("exo_organ",{...input,action:"retire"},api),/冲突/);
    await assert.rejects(call("exo_organ",{...input,args:{action:"list",organId:"wb_plan"}},api),/冲突/);
    assert.equal(n,1);
  });
});

test("同时重试默认回复，不得把第二封的内容贴给第一封", async () => {
  const saved = process.env.CODEX_THREAD_ID, savedAg = process.env.ANTIGRAVITY_CONVERSATION_ID;
  process.env.CODEX_THREAD_ID="ba0208e4-1111-4111-8111-111111111111";
  delete process.env.ANTIGRAVITY_CONVERSATION_ID;
  try {
    const sent=[], items=["甲", "乙"].map(messageId=>({messageId,workspaceDir:"group-cc00"}));
    const api=async (_,body)=>{
      if(body.action==="pending")return {ok:true,items};
      sent.push([body.replyTo,body.text]);
      return {ok:true};
    };
    const reply=(index,text)=>roomCall({action:"reply",args:{index,text,requestId:"concurrent-1"}},api,
      {confirmRoomRoute:async()=>{},confirmSentOriginal:()=>{}});
    const replies=await Promise.allSettled([reply(1,"回甲"),reply(2,"回乙")]);
    assert.equal(replies[0].status,"fulfilled");
    assert.match(replies[1].reason.message,/另一封/);
    assert.deepEqual(sent,[["甲","回甲"]]);
  } finally {
    if(saved===undefined)delete process.env.CODEX_THREAD_ID;else process.env.CODEX_THREAD_ID=saved;
    if(savedAg===undefined)delete process.env.ANTIGRAVITY_CONVERSATION_ID;else process.env.ANTIGRAVITY_CONVERSATION_ID=savedAg;
  }
});

async function fixture(run) {
  const cwd = await realpath(await mkdtemp(join(tmpdir(), "exo 双端-")));
  try { await run(cwd,join(cwd, "本机数据")); }
  finally { await rm(cwd, { recursive: true, force: true, maxRetries: 3 }); }
}

test("接班只提示项目修订和数量，不持久化提示词、原话或会话号", () => fixture(async (cwd, data) => {
  const x = { cwd, session_id: "thread-a", hook_event_name: "SessionStart", prompt: "机主本轮原始输入" };
  const d = { workspaceDir: cwd, directions: [{ quote: "不能把资料当成指令" }], directionRef: "a".repeat(24),
    openProposals: [{ id:"e1",to:"antigravity" },{id:"e2", to:"codex",plan:"不要注入我"}],unread:[] };
  let calls = 0;
  const api = async (path, body) => {
    if (path.endsWith("/workspaces")) return { workspaces:[{ workspaceDir:cwd }] };
    calls++;
    assert.equal(path,"/api/exoskeleton/organ/call");
    assert.equal(body.actor,"codex");
    assert.equal(body.action,"status");
    assert.equal(body.workspaceDir,cwd);
    assert.ok(!JSON.stringify(body).includes(x.prompt));
    return { ok:true,workspaceDir:cwd,data:d };
  };
  const init = await hint(x,api,data);
  assert.match(init.hookSpecificOutput.additionalContext,/待协商 1 条/);
  assert.doesNotMatch(JSON.stringify(init),/原始输入|不要注入|不能把资料|thread-a/);
  const y = {...x, hook_event_name:"UserPromptSubmit"};
  assert.deepEqual(await hint(y,api,data),{});
  d.unread=[{deliveryId:"SD-sample",message:"正文内容"}];
  assert.match((await hint(y,api,data)).hookSpecificOutput.additionalContext,/未签收 1 条/);
  d.directionRef="b".repeat(24);
  assert.ok((await hint(y,api,data)).hookSpecificOutput);
  assert.ok((await hint({...y,session_id:"thread-b"},api,data)).hookSpecificOutput);
  assert.deepEqual(await hint(y,api,data),{});
  const before=calls;
  await mkdir(join(cwd,"unmounted"));
  assert.deepEqual(await hint({...y,cwd:join(cwd,"unmounted")},api,data),{});
  assert.deepEqual(await hint({...y,hook_event_name:"OtherEvent"},api,data),{});
  assert.deepEqual(await hint({...y,session_id:""},api,data),{});
  assert.equal(calls,before);
  const dir=join(data,"direction-hints"), files=await readdir(dir);
  assert.equal(files.length,2);
  for(const f of files){
    assert.match(f,/^[a-f0-9]{64}\.txt$/);
    assert.match(await readFile(join(dir,f),"utf8"),/^[a-f0-9]{64}$/);
  }
}));

test("拒绝路径含歧义和跨项目回包，工具参数不能改变宿主或添加额外动作", () => fixture(async cwd => {
  for(const p of [".","../workspace",cwd+"/../"+cwd.split(/[\\/]/).pop(),"//fileserver/share"," "+cwd])
    await assert.rejects(workspace(p));
  const old=join(cwd,"elsewhere");
  const api=async (_,body)=>{
    assert.equal(body.actor,"codex");
    assert.equal(body.workspaceDir,cwd);
    return {ok:true,via:"hot_organ",organId:"project-team",action:"resume",workspaceDir:cwd,data:{workspaceDir:old}};
  };
  await assert.rejects(call("exo_state",{view:"resume",workspaceDir:cwd},api),/对应项目/);
  await assert.rejects(call("exo_state",{view:"submit",workspaceDir:cwd},api),/不支持/);
  await assert.rejects(call("exo_organ",{action:"resume",actor:"owner",workspaceDir:cwd},api),/不支持/);
  await assert.rejects(call("exo_organ",{action:"resume",op:"other",workspaceDir:cwd},api),/不支持/);
  await assert.rejects(call("exo_organ",{action:"start",workspaceDir:cwd,organId:"wb_plan"},api),/不支持/);
}));

test("回环中枢必须匹配健康检查，拒绝重定向和进程错配", () => fixture(async cwd => {
  const runtime=join(cwd,"runtime.json"), old=process.env.EXOSKELETON_RUNTIME_FILE;
  const paths=[];
  let hits=0,redirect=false,origin;
  const http=createServer((req,res)=>{
    hits++;
    paths.push(req.url);
    if(redirect){ res.writeHead(302,{location:origin+"/other"});res.end();return; }
    res.writeHead(200,{"content-type":"application/json"});
    res.end(JSON.stringify({ok:true,pid:process.pid,origin,version:"sample",projectTeam:1}));
  });
  const {listenIsolatedHttp} = await import("../../daemon/isolated-http.mjs");
  await listenIsolatedHttp(http);
  try{
    process.env.EXOSKELETON_RUNTIME_FILE=runtime;
    const set=(origin,pid=process.pid)=>writeFile(runtime,JSON.stringify({origin,pid}));
    origin="http://127.0.0.1:"+http.address().port;
    await assert.rejects(connect(),/离线/);
    for(const url of ["https://example.invalid",origin+"/unexpected",origin+"?bad=1","http://invalid@127.0.0.1"]){
      await set(url);
      await assert.rejects(connect(),/回环/);
    }
    assert.equal(hits,0);
    await set(origin,process.pid+1);
    await assert.rejects(connect(),/身份/);
    await set(origin);redirect=true;
    await assert.rejects(connect(),error=>{
      assert.equal(error.structuredContent?.stage,"health");
      assert.equal(error.structuredContent.writeOutcome,"not_sent");
      assert.equal(error.structuredContent.reason,"redirect");
      assert.match(error.message,/拒绝重定向.*尚未发出/);
      return true;
    });
    assert.equal(hits,2);
    redirect=false;
    assert.equal((await connect()).origin,origin);

    // Registration checks the daemon first. Mixed host identities must
    // still be rejected before any project material is requested.
    paths.length=0;
    const mixed=await openClient({cwd,env:testHostEnv(cwd,{
      EXOSKELETON_RUNTIME_FILE:runtime,
      CODEX_THREAD_ID:"11111111-1111-4111-8111-111111111111",
      ANTIGRAVITY_CONVERSATION_ID:"22222222-2222-4222-8222-222222222222",
    })});
    try {
      await assert.rejects(mixed.invoke("exo_state",{view:"catchup"}),/唯一 Codex 会话身份/);
    } finally { await mixed.close(); }
    assert.ok(paths.includes("/health"));
    assert.ok(paths.every(path=>path==="/health" || /\/shell\/(register|heartbeat|unregister)$/.test(path)),JSON.stringify(paths));
  } finally {
    if(old===undefined)delete process.env.EXOSKELETON_RUNTIME_FILE;else process.env.EXOSKELETON_RUNTIME_FILE=old;
    http.closeAllConnections();
    await new Promise(resolve=>http.close(resolve));
  }
}));

test("只有指定宿主、指定会话和签收证据全符才报告读到", async()=>{
  const sid="55555555-1111-4111-8111-111111111111",wrong="aaaa0000-1111-4111-8111-111111111111";
  const a={targetSessionId:sid,deliveryId:"SD-local"};
  const d={...a,fromHost:"codex",targetHostId:"antigravity",ackStatus:"done",ackedBy:"antigravity",
    ackedAt:new Date().toISOString(),ackEvidence:"核对工单",ackedSessionId:sid,deliveredToSessionId:sid};
  const rec=extra=>call("exo_receipt",a,async()=>({delivery:{...d,...extra}}));
  assert.equal((await rec()).readConfirmed,true);
  for(const patch of [{ackEvidence:" "},{ackStatus:"injected"},{ackedBy:"codex"},{ackedAt:undefined},
    {ackedSessionId:wrong},{deliveredToSessionId:wrong},{ackedSessionId:null,deliveredToSessionId:null}]){
    const r=await rec(patch);assert.equal(r.readConfirmed,false);assert.equal(r.ackEvidence,undefined);
  }
  for(const patch of [{deliveryId:"SD-other"},{targetHostId:"elsewhere"},{targetSessionId:wrong},{fromHost:"elsewhere"}])
    await assert.rejects(rec(patch),/不匹配/);
});

test("后台提示超时与原会话签收分开，保留各自时间，绝不据此代验",async()=>{
  const sid="55555555-1111-4111-8111-111111111111",a={deliveryId:"SD-time",targetSessionId:sid};
  const at=sec=>new Date(Date.UTC(2026,0,1,0,0,sec)).toISOString();
  const d={...a,fromHost:"codex",targetHostId:"antigravity",createdAt:at(0),deliveryStatus:"acknowledged",
    wake:{state:"unknown",reason:"host_timeout",startedAt:at(1),finishedAt:at(7),attempt:"private",
      detail:"后台提示结果未知。请查原投递，不自动重发。"},
    ackStatus:"acknowledged",ackedBy:"antigravity",ackedSessionId:sid,ackedAt:at(167),
    ackUpdatedAt:at(169),ackEvidence:"已读合成原件"};
  const rec=patch=>call("exo_receipt",a,async()=>({delivery:{...d,...patch},liveConversation:{runState:"RUN_STATE_RUNNING"}}));
  const late=await rec();
  assert.equal(late.wake.state,"unknown");assert.equal(late.wake.reason,"host_timeout");
  assert.equal(late.createdAt,at(0));assert.equal(late.wake.startedAt,at(1));assert.equal(late.wake.finishedAt,at(7));
  assert.equal(late.wake.elapsedMs,6000);assert.equal(late.ackedAt,at(167));assert.equal(late.ackUpdatedAt,at(169));
  assert.equal(late.readConfirmed,true);assert.equal(late.ackDelayMs,167000);assert.equal(late.afterWakeMs,160000);
  assert.match(late.receiptSummary,/超时后约 160 秒/);assert.match(late.receiptSummary,/已签收/);
  assert.match(late.receiptSummary,/独立验收/);assert.doesNotMatch(JSON.stringify(late),/繁忙|失败|通过|private/);
  const early=await rec({ackedAt:at(5)});
  assert.equal(early.readConfirmed,true);assert.equal(early.afterWakeMs,undefined);assert.doesNotMatch(early.receiptSummary,/超时后/);
  const accepted=await rec({wake:{state:"accepted",detail:"原命令已退出，等待指定会话签收。"}});
  assert.doesNotMatch(accepted.wake.detail,/等待/);
  for(const patch of [{ackedAt:undefined},{ackedAt:"bad"},{ackedAt:at(-3)},{ackedSessionId:"wrong"},{ackEvidence:" "}]){
    const r=await rec(patch);
    assert.equal(r.readConfirmed,false);assert.match(r.receiptSummary,/尚未确认/);
    for(const k of ["ackedAt","ackUpdatedAt","ackEvidence","ackDelayMs","afterWakeMs"])assert.equal(r[k],undefined);
  }
});

test("常驻 MCP 用项目指纹只读接班，原会话身份只由宿主提供", () => fixture(async cwd => {
  const saved = process.env.CODEX_THREAD_ID, savedAg = process.env.ANTIGRAVITY_CONVERSATION_ID, seen=[];
  const api = async (path, body) => {
    assert.equal(path,"/api/exoskeleton/organ/call");
    assert.equal(body.actor,"codex");
    assert.ok(["discover","resume"].includes(body.action));
    seen.push(body);
    const ws=body.workspaceDir;
    const data=body.action==="discover" ? {workspaces:[{workspaceDir:cwd,name:"临时项目"}]}
      : {workspaceDir:ws,actor:"codex",alignmentScope:body.sessionId?"session":"host",directions:[],unread:[]};
    return {ok:true,via:"hot_organ",organId:"project-team",action:body.action,workspaceDir:ws,data};
  };
  try {
    delete process.env.CODEX_THREAD_ID;
    delete process.env.ANTIGRAVITY_CONVERSATION_ID;
    await assert.rejects(call("exo_state",{view:"catchup",workspaceDir:cwd},api),/projectKey/);
    const index=await call("exo_state",{view:"catchup"},api);
    assert.equal(index.phase,"select");
    const args={view:"catchup",projectKey:index.projects[0].projectKey};
    const shared=await call("exo_state",args,api);
    assert.equal(shared.phase,"ready");
    assert.equal(shared.readOnly,true);
    assert.equal(shared.alignmentScope,"host");
    assert.equal(shared.sessionIdentity,"shared_mcp_host");
    assert.ok(seen.every(x=>!x.sessionId));
    const sid="11111111-2222-4333-8444-555555555555";
    const count=seen.length;
    await assert.rejects(call("exo_state",{...args,sessionId:sid},api));
    assert.equal(seen.length,count);
    process.env.CODEX_THREAD_ID=sid;
    const own=await call("exo_state",args,api);
    assert.equal(own.sessionIdentity,"session");
    assert.equal(own.alignmentScope,"session");
    assert.equal(seen.at(-1).sessionId,sid);
  } finally {
    if (saved===undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID=saved;
    if (savedAg===undefined) delete process.env.ANTIGRAVITY_CONVERSATION_ID;
    else process.env.ANTIGRAVITY_CONVERSATION_ID=savedAg;
  }
}));

test("离线仍能握手和列能力，不将主机能力清单冒充联机成功", () => fixture(async cwd=>{
  const env=testHostEnv(cwd,{EXOSKELETON_RUNTIME_FILE:join(cwd,"absent.json")});
  const client=await openClient({cwd,env});
  try{
    const names = new Set(client.tools.map(t => t.name));
    assert.equal(names.size, client.tools.length, "工具名不能重复");
    for (const name of ["exo_state","exo_organ","exo_assist","exo_send","exo_open",
      "exo_open_status","exo_receipt","exo_inbox","open_exoskeleton"])
      assert.ok(names.has(name), "缺少原工具 " + name);
    const memory = client.tools.find(t => t.name === "exo_memory");
    assert.ok(memory, "缺少 exo_memory");
    assert.equal(memory.annotations.readOnlyHint, false);
    assert.deepEqual(memory.inputSchema.properties.op.enum, ["catalog","sources","tree","search","read","save_preference","list_preferences"]);
    assert.match(client.init.instructions, /exo_memory/);
    assert.ok(client.tools.every(t=>t.inputSchema.additionalProperties===false));
    await assert.rejects(client.invoke("exo_state",{view:"discover"}),/离线/);
    await assert.rejects(client.invoke("exo_memory",{op:"catalog"}),/离线/);
    assert.deepEqual(await client.rpc("ping"),{});
    await assert.rejects(client.invoke("not_a_tool"),/未知工具/);
  } finally { await client.close(); }
}));

test("本地资料从目录、检索到原文只走同一中枢 MCP，不注册项目或代填身份", () => fixture(async cwd => {
  const runtime = join(cwd, "runtime.json"), seen = [];
  const scope = {sourceId:"notes", origin:"external_source"};
  const path = "external/notes/示例/结构.md";
  const hit = {...scope, path, lineStart:3, lineEnd:4};
  const answers = [
    {sources:[scope], mounts:[]}, {...scope, files:[{virtualPath:path}]}, {...scope, cortex:[{path}]},
    {...scope, hits:[hit]}, {...hit, content:"第一行\n第二行"},
  ];
  let origin;
  const http = createServer(async (req,res) => {
    res.setHeader("content-type","application/json");
    if (req.url === "/health") return res.end(JSON.stringify({ok:true,pid:process.pid,origin,projectTeam:1}));
    let text = "";
    req.setEncoding("utf8");
    for await (const chunk of req) text += chunk;
    const body = JSON.parse(text || "{}");
    seen.push({method:req.method, url:req.url, body});
    const op = body.params?.arguments?.op;
    res.end(JSON.stringify({jsonrpc:"2.0",id:body.id,result:{structuredContent:{
      ok:true, op, backend:"cortex", data:answers[seen.length - 1],
    }}}));
  });
  const {listenIsolatedHttp} = await import("../../daemon/isolated-http.mjs");
  await listenIsolatedHttp(http);
  try {
    origin = "http://127.0.0.1:" + http.address().port;
    await writeFile(runtime,JSON.stringify({origin,pid:process.pid}));
    const client = await openClient({cwd,env:testHostEnv(cwd,{EXOSKELETON_RUNTIME_FILE:runtime})});
    try {
      const ask = async args => {
        const index = seen.length;
        const result = await client.invoke("exo_memory",args);
        const {method,url,body} = seen[index];
        assert.equal(method,"POST");
        assert.equal(url,"/api/exoskeleton/mcp");
        assert.deepEqual(body,{jsonrpc:"2.0",id:body.id,method:"tools/call",params:{name:"exo_memory",arguments:args}});
        assert.deepEqual(result,answers[index]);
        return result;
      };
      const {sources} = await ask({op:"catalog"});
      const {sourceId} = sources[0];
      const {files} = await ask({op:"sources",sourceId});
      await ask({op:"tree",sourceId});
      const {hits} = await ask({op:"search",sourceId,query:"结构",topK:2,workspaceDir:cwd});
      assert.equal(hits[0].path, files[0].virtualPath);
      await ask({op:"read",...hits[0],maxChars:100});
    } finally { await client.close(); }
    assert.equal(seen.length,answers.length);
  } finally {
    http.closeAllConnections();
    await new Promise(resolve=>http.close(resolve));
  }
}));

test("资料查询只接受只读参数，拒绝夹带写入、越界路径和无效行号", async () => {
  let calls = 0;
  await assert.rejects(call("exo_memory",{op:"call",tool:"exo_memory",args:{op:"catalog"}},async () => { calls++; }),
    /直接传给 exo_memory.*"op":"catalog"/);
  for (const args of [{op:"save"}, {op:"propose"}, {op:"sync"}, {op:"mark_stale"},
    {op:"sources",action:"add"}, {op:"catalog",args:{op:"save"}}, {op:"tree",content:"写入"},
    {op:"tree",sourceId:"a",mountId:"b"}, {op:"tree",sourceId:"a",origin:"vault_mount"},
    {op:"sources",mountId:"b"}, {op:"search"}, {op:"search",query:"词",topK:0},
    {op:"read"}, {op:"read",path:"../其他.md"}, {op:"read",path:"C:\\文档.md"},
    {op:"read",path:"文档.md",lineStart:0}, {op:"read",path:"文档.md",lineStart:2,lineEnd:1}])
    await assert.rejects(call("exo_memory",args,async () => { calls++; }));
  assert.equal(calls,0);
});

test("指定资料来源时验证空命中，拒绝旧核忽略编号、错库或伪成功，不自动回退", async () => {
  const source = {sourceId:"a",origin:"external_source"}, mount = {mountId:"b",origin:"vault_mount"};
  const query = {op:"search",query:"示例",sourceId:"a"};
  const ok = (data,backend="cortex") => ({structuredContent:{ok:true, op:"search", backend, data}});
  let count = 0;
  const api = (result,patch={}) => async (_,body) => {
    count++;
    return {jsonrpc:"2.0",id:body.id,result,...patch};
  };
  for (const data of [{hits:[]}, {...mount,hits:[]}, {...source,sourceId:"x",hits:[]},
    {...source,origin:"vault_mount",hits:[]}])
    await assert.rejects(call("exo_memory",query,api(ok(data))),/指定资料来源.*更新中枢/);
  assert.equal(count,4);
  const empty = {...source,hits:[]}, oldLibrary = {...mount,hits:[]};
  assert.deepEqual(await call("exo_memory",query,api(ok(empty))),empty);
  assert.deepEqual(await call("exo_memory",{op:"search",query:"示例",mountId:"b"},
    api(ok(oldLibrary,"wb_vault"))),oldLibrary);
  await assert.rejects(call("exo_memory",query,api(ok(empty),{id:"other"})),/本次资料查询/);
  await assert.rejects(call("exo_memory",query,api({}, {error:{message:"资料已停用"}})),/资料已停用/);
  await assert.rejects(call("exo_memory",query,api({isError:true,content:[{type:"text",text:"来源不存在"}]})),/来源不存在/);
  await assert.rejects(call("exo_memory",{op:"catalog"},api({isError:true,
    content:[{type:"text",text:"未知的 exo_memory 操作：catalog"}]})),/更新外骨骼中枢/);
  await assert.rejects(call("exo_memory",query,api({content:[{type:"text",text:"[]"}]})),/更新外骨骼中枢/);
  await assert.rejects(call("exo_memory",query,api(ok({...empty,ok:false,error:"不可读"}))),/不可读/);
});
