import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { listenIsolatedHttp } from "../../daemon/isolated-http.mjs";
import { testHostEnv } from "../../scripts/test-support/host-env.mjs";
import { openClient } from "./client.mjs";
import { call } from "./adapter.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const sessionId = randomUUID(), postRef = "正式第 12 帖";
const thread = { CODEX_THREAD_ID:sessionId };
const transcript = { ok:true,topicId:"t",postRef,question:"题面原话",entries:[{seq:2,text:"答复原话"}] };
const opening = {sharedCount:2, fromPreview:"开头几字", invitedLabels:["小林"], incomplete:false};
const candidates = [{label:"小林",roomTitle:"设计组",to:"p-1"},{label:"小林",roomTitle:"讨论组",to:"p-2"}];
const continuation = {topicId:"t",throughSeq:2,tail:1,beforeSeq:3,budgetChars:6,offsetSeq:2,offset:2};

// Real MCP handshake and tool dispatch, isolated addresses and synthetic data.
async function fixture(env, run, {trial = false} = {}) {
  const home = await mkdtemp(join(tmpdir(),"thought-mcp-"));
  const seen = [];
  let runtime, client;
  const server = createServer(async (req,res) => {
    const send = value => res.end(JSON.stringify(value));
    if (req.url === "/health") return send({ok:true,...runtime,projectTeam:1});
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) raw += part;
    const body = JSON.parse(raw || "{}");
    seen.push({url:req.url,body});
    if (req.method !== "POST" || req.url !== "/api/exoskeleton/thought") return res.writeHead(404).end();
    if (body.requestId === "lost") return req.socket.destroy();
    if (body.requestId === "unsupported") {
      res.statusCode = 400;
      return send({ok:false,error:"旧服务未识别此动作。"});
    }
    if (body.to === "同名") {
      res.statusCode = 409;
      return send({ok:false,error:"请选一位。",candidates:candidates.map(c=>({...c,sessionId:"保密"}))});
    }
    if (body.from === "找不到") {
      res.statusCode = 409;
      return send({ok:false,error:"找不到原话，未邀请。"});
    }
    if (body.action === "transcript") {
      if (!body.tail) return send(transcript);
      const first = body.offset === undefined;
      return send({...transcript,postRef:trial ? "试用第 12 帖" : postRef,
        entries:[{seq:2,text:first ? "答复" : "原话"}],hasMore:first,next:first ? continuation : null});
    }
    send({ok:true,postRef,topicId:"t",seq:3,latestSeq:3,state:"open",delivery:"queued",
      ...(body.action==="discuss" && (body.requestId==="both"
        ? {...opening,invitedLabels:["小陈","小周"],incomplete:true} : opening)),
      ...(body.action==="stop_sharing" && body.requestId!=="unconfirmed" && {sharingStopped:true}),
      floors:transcript.entries,topic:{posts:transcript.entries}});
  });
  try {
    await listenIsolatedHttp(server);
    runtime = {origin:"http://127.0.0.1:"+server.address().port,pid:process.pid};
    let args;
    if (trial) {
      // Load a private copy to keep repo-relative trial discovery inside home.
      const dir = join(home,"shells","codex"), trialDir = join(home,".workbench","thought-trial");
      await mkdir(dir,{recursive:true});
      await mkdir(trialDir,{recursive:true});
      for (const file of ["index","adapter","daily","room-actions","runtime","diagnostics","catchup",
        "assist-local","assist-entry","assist-host","assist-protocol"])
        await copyFile(new URL("./"+file+".mjs", import.meta.url),join(dir,file+".mjs"));
      args = [join(dir,"index.mjs")];
      runtime.thoughtTrial = true;
      await writeFile(join(trialDir,"runtime.json"),JSON.stringify(runtime));
    } else await writeFile(join(home,"runtime.json"),JSON.stringify(runtime));
    client = await openClient({cwd:home,env:testHostEnv(home,env),args});
    const thought = (action,args) => client.invoke("exo_organ",{op:"call",organId:"thought",action,args});
    await run({client,thought,seen});
  } finally {
    await client?.close();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(home,{recursive:true,force:true,maxRetries:3});
  }
}

test("陌生 Codex 从工具说明直接开聊，回复和回看均不用项目目录或复制帖号", () =>
  fixture(thread, async ({client,thought,seen}) => {
    const tool = client.tools.find(t=>t.name==="exo_organ");
    assert.match(client.init.instructions,/thought.*discuss/);
    assert.match(tool.description,/thought.*discuss.*to.*from.*reply.*transcript/);
    assert.match(tool.description,/直接回答.*stop.*scope.*sharing/);
    const help = await thought("help");
    assert.match(help.guide,/budgetChars.*next/);
    assert.match(help.to,/candidates/);
    assert.match(help.transcript,/limit.*tail.*find.*beforeSeq/);
    assert.match(help.shared,/incomplete.*sharingStopped/);
    assert.ok(tool.inputSchema.properties.organId.enum.includes("thought"));
    for (const action of ["discuss","transcript","reply","stop"])
      assert.ok(tool.inputSchema.properties.action.enum.includes(action));
    const args = {to:"小林",from:"开头几字",question:"这件事怎么看？"};
    const opened = await client.invoke("exo_organ",{organId:"thought",action:"discuss",args});
    assert.ok(opened.requestId);
    assert.equal(opened.postRef,postRef);
    for (const [key,value] of Object.entries(opening)) assert.deepEqual(opened[key],value);
    assert.doesNotMatch(JSON.stringify(opened),/题面原话|答复原话/);
    assert.deepEqual(await thought("transcript"),transcript);
    assert.deepEqual(await thought("transcript",{full:true}),transcript);
    const reply = await thought("reply",{text:"我的意见",replySeq:2,requestId:"r1"});
    assert.equal(reply.delivery,"queued");
    assert.equal(reply.floors,undefined);
    await thought("stop",{postRef,requestId:"end"});
    const direct = {hostId:"antigravity",sessionId:randomUUID(),label:"小陈"};
    const partial = await thought("discuss",{to:[direct,"小周"],requestId:"both"});
    assert.equal(partial.incomplete,true);
    assert.deepEqual(partial.invitedLabels,["小陈","小周"]);
    assert.deepEqual(seen,[
      {action:"discuss",...args,requestId:opened.requestId},
      {action:"transcript",limit:40,budgetChars:6000},
      {action:"transcript"},
      {action:"reply",text:"我的意见",replySeq:2,requestId:"r1"},
      {action:"stop",postRef,requestId:"end"},
      {action:"discuss",to:[direct,"小周"],requestId:"both"},
    ].map(body=>({url:"/api/exoskeleton/thought",body:{...body,actor:"codex",sessionId}})));
  }));

test("同名时只返回可复用的候选字段，原话和跟帖均可把选中的 to 直接传回", () =>
  fixture(thread, async ({thought,seen})=>{
    for (const [action,args] of [["discuss",{from:"原问"}],["reply",{text:"请补充一下"}]]) {
      let target;
      await assert.rejects(thought(action,{...args,to:"同名"}),err=>{
        assert.equal(err.message,"请选一位。");
        assert.equal(err.structuredContent.status,409);
        assert.deepEqual(err.structuredContent.candidates,candidates);
        target = err.structuredContent.candidates[1].to;
        return true;
      });
      await thought(action,{...args,to:target});
    }
    assert.deepEqual(seen.map(r=>r.body.to),["同名","p-2","同名","p-2"]);
  }));

test("停止共享只发独立动作，旧服务和缺失的确认都不能退回整帖 stop", () =>
  fixture(thread, async ({thought,seen})=>{
    for (const args of [{scope:null},{scope:""},{scope:"all"},{scope:"sharing",postRef,useBootstrap:true}])
      await assert.rejects(thought("stop",args));
    assert.deepEqual(seen,[]);
    const stop = requestId=>thought("stop",{scope:"sharing",postRef,requestId});
    await assert.rejects(stop("unsupported"),/旧服务未识别/);
    await assert.rejects(stop("unconfirmed"),/check.*unconfirmed/);
    const confirmed = await stop("confirmed");
    assert.equal(confirmed.sharingStopped,true);
    assert.equal(confirmed.state,"open");
    assert.equal(confirmed.requestId,"confirmed");
    assert.equal(confirmed.floors,undefined);
    assert.deepEqual(seen.map(r=>r.body),["unsupported","unconfirmed","confirmed"].map(requestId=>({
      action:"stop_sharing",actor:"codex",sessionId,postRef,requestId,
    })));
  }));

test("两种服务的 transcript 分段 next 可直接续读，试用帖不会切回正式服务", async () => {
  for (const trial of [false,true])
    await fixture(thread,async ({thought,seen})=>{
      const args = {postRef:trial ? "试用第 12 帖" : postRef,tail:1,budgetChars:6};
      const first = await thought("transcript",args);
      assert.deepEqual(first.next,{...continuation,...(trial && {useBootstrap:true})});
      const last = await thought("transcript",first.next);
      assert.equal(first.entries[0].text+last.entries[0].text,"答复原话");
      assert.equal(last.next,null);
      const find = {topicId:"t",find:"原话",beforeSeq:3,limit:2,afterSeq:0,throughSeq:2};
      await thought("transcript",{...find,useBootstrap:trial});
      assert.deepEqual(seen.map(r=>r.body),[args,continuation,{...find,budgetChars:6000}].map(input=>({
        action:"transcript",actor:"codex",sessionId,...input,
      })));
    },{trial});
});

test("共享入口或两个身份不能访问原话，提示从原会话进入", async () => {
  for (const env of [{},{CODEX_THREAD_ID:"invalid"},{...thread,ANTIGRAVITY_CONVERSATION_ID:randomUUID()}])
    await fixture(env, async ({thought,seen})=>{
      assert.match((await thought("help")).guide,/discuss/);
      await assert.rejects(thought("transcript"),/projectAccess\.thought/);
      await assert.rejects(thought("discuss",{to:"小林"}),/projectAccess\.thought/);
      assert.deepEqual(seen,[]);
    });
});

test("既有 project-team 和省略 organId 的 discuss、reply 仍走原项目通道", async () => {
  const workspaceDir = await realpath(tmpdir()), seen = [];
  const api = async (url,body) => {
    const {organId,action,args} = body;
    seen.push({url,organId,action,args});
    return {ok:true,via:"hot_organ",organId,action,workspaceDir,data:{workspaceDir,action}};
  };
  for (const action of ["discuss","reply"]) {
    const args = {requestId:"old-"+action,summary:"项目内协作"};
    await call("exo_organ",{workspaceDir,action,args,organId:"project-team"},api);
    await call("exo_organ",{workspaceDir,action,args},api);
    assert.deepEqual(seen.splice(0),Array(2).fill({url:"/api/exoskeleton/organ/call",organId:"project-team",action,args}));
  }
  for (const action of ["stop","transcript"])
    await assert.rejects(call("exo_organ",{workspaceDir,organId:"project-team",action},api),/thought/);
  assert.deepEqual(seen,[]);
});

test("不代填身份，不把议题动作发到项目，明确拒绝与丢回执分开处理", () =>
  fixture(thread, async ({thought,seen})=>{
    for (const extra of [{actor:"human"},{sessionId:"伪造"},{source:{sessionId}},{from:""},{to:[]},
      {to:{hostId:"codex",sessionId,model:"new"}},{action:"create"}])
      await assert.rejects(thought("discuss",{to:"小林",...extra}));
    await assert.rejects(thought("reply",{postRef,topicId:"t",text:"冲突"}));
    await assert.rejects(thought("room_send",{text:"勿发群"}));
    assert.deepEqual(seen,[]);
    await assert.rejects(thought("discuss",{to:"小林",from:"找不到"}),/找不到原话/);
    await assert.rejects(thought("reply",{text:"不重复发送",requestId:"lost"}),/check.*lost/);
    assert.equal(seen.length,2);
  }));
