import { testHostEnv } from "../../scripts/test-support/host-env.mjs";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "./adapter.mjs";
import { connect, workspace } from "./runtime.mjs";
import { hint } from "./hooks/direction.mjs";
import { openClient } from "./client.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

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

test("常驻 MCP 进程缺少 CODEX_THREAD_ID 时 catchup 走共享只读接班，不报原会话身份不可用", () => fixture(async cwd => {
  const prevThread = process.env.CODEX_THREAD_ID;
  const prevAg = process.env.ANTIGRAVITY_CONVERSATION_ID;
  delete process.env.CODEX_THREAD_ID;
  delete process.env.ANTIGRAVITY_CONVERSATION_ID;
  const seen = [];
  const api = async (path, body) => {
    seen.push({ path, body });
    if (path === "/api/exoskeleton/organ/call" && body.action === "discover") {
      return {
        ok: true,
        via: "hot_organ",
        organId: "project-team",
        action: "discover",
        data: { workspaces: [{ name: "demo", workspaceDir: cwd }] },
      };
    }
    if (path === "/api/exoskeleton/organ/call" && body.action === "resume") {
      const scope = body.sessionId ? "session" : "host";
      return {
        ok: true,
        via: "hot_organ",
        organId: "project-team",
        action: "resume",
        workspaceDir: cwd,
        data: {
          ok: true,
          workspaceDir: cwd,
          actor: "codex",
          alignmentScope: scope,
          directionRef: "d".repeat(24),
          aligned: true,
          needsAlignment: false,
          directions: [],
          unread: [],
          unreadCount: 0,
        },
      };
    }
    return { ok: true };
  };
  try {
    const listed = await call("exo_state", { view: "catchup" }, api);
    assert.equal(listed.phase, "select");
    assert.equal(listed.projects.length, 1);
    const key = listed.projects[0].projectKey;

    const shared = await call("exo_state", { view: "catchup", projectKey: key }, api);
    assert.equal(shared.phase, "ready");
    assert.equal(shared.actor, "codex");
    assert.equal(shared.alignmentScope, "host");
    assert.equal(shared.sessionIdentity, "shared_mcp_host");
    assert.equal(seen.some(x => x.path === "/api/exoskeleton/organ/call" && x.body.action === "resume" && x.body.actor === "codex" && !x.body.sessionId), true);

    const sid = "11111111-2222-4333-8444-555555555555";
    const scoped = await call("exo_state", { view: "catchup", projectKey: key, sessionId: sid }, api);
    assert.equal(scoped.phase, "ready");
    assert.equal(scoped.alignmentScope, "session");
    assert.equal(scoped.sessionIdentity, "session");
    assert.equal(seen.some(x => x.path === "/api/exoskeleton/organ/call" && x.body.action === "resume" && x.body.sessionId === sid), true);
  } finally {
    if (prevThread === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = prevThread;
    if (prevAg === undefined) delete process.env.ANTIGRAVITY_CONVERSATION_ID;
    else process.env.ANTIGRAVITY_CONVERSATION_ID = prevAg;
  }
}));

test("离线仍能握手和列能力，不将主机能力清单冒充联机成功", () => fixture(async cwd=>{
  const env=testHostEnv(cwd,{EXOSKELETON_RUNTIME_FILE:join(cwd,"absent.json")});
  const client=await openClient({cwd,env});
  try{
    assert.equal(client.tools.length,9);
    assert.ok(client.tools.some(t=>t.name==="exo_assist"));
    assert.ok(client.tools.some(t=>t.name==="open_exoskeleton"));
    assert.ok(client.tools.every(t=>t.inputSchema.additionalProperties===false));
    await assert.rejects(client.invoke("exo_state",{view:"discover"}),/离线/);
    assert.deepEqual(await client.rpc("ping"),{});
    await assert.rejects(client.invoke("not_a_tool"),/未知工具/);
  } finally { await client.close(); }
}));
