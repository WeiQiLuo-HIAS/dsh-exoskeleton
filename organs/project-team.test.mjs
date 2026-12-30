import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, mkdir, writeFile, readFile, realpath, symlink, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { openClient } from "../shells/codex/client.mjs";
import { version as adapterVersion } from "../shells/codex/adapter.mjs";
import { startExoskeletonDaemon } from "../daemon/server.mjs";
const { test, before, after, beforeAll, afterAll } = process.env.VITEST ? await import("vitest") : await import("node:test");
const start = beforeAll ?? before, end = afterAll ?? after;
const box = await realpath(await mkdtemp(join(tmpdir(), "exo-team-suite-")));
const home = join(box, "home"), a = join(box, "a", "演练"), b = join(box, "b", "演练");
const runtime = join(home, "runtime.json");
const profile = testHostEnv(home, { EXOSKELETON_RUNTIME_FILE: runtime, EXOSKELETON_WORKSPACE: a });
const env = { ...profile, CODEX_THREAD_ID: "11111111-1111-4111-8111-111111111111" };
const agEnv = { ...profile, ANTIGRAVITY_CONVERSATION_ID: "22222222-2222-4222-8222-222222222222" };
const agEntry = fileURLToPath(new URL("../shells/antigravity/server/mcp-server.mjs", import.meta.url));
const distDir = join(box, "dist");
const boot = () => startExoskeletonDaemon({ host: "127.0.0.1", port: 0, isolated: true, distDir,
  homeDir: home, runtimeFilePath: runtime, workspaceDir: a, legacyEndpointPath: null });
let core, gpt, ag, other, tick = 0;
const clients = [];
async function client(isAg = false) {
  const c = await openClient({ env: isAg ? agEnv : env, cwd: box, ...(isAg ? { args: [agEntry] } : {}) });
  clients.push(c);
  return c;
}
async function call(c, ws, action, args = {}) {
  const result = await c.invoke("exo_organ", { op: "call", organId: "project-team", action, ...(ws ? { workspaceDir: ws } : {}), args });
  return result?.via === "hot_organ" ? result.data : result;
}
const snap = (c, ws = a, filters) => call(c, ws, "resume", filters);
const write = async (c, ws, action, args) =>
  call(c, ws, action, { directionRef: (await call(c, ws, "status")).directionRef, ...args });
const say = (c, ws, action, args) => write(c, ws, action, { requestId: "msg-" + (++tick), ...args });
const step = (c, ws, t, action, args) => write(c, ws, action, { ticketId: t.ticketId, ticketRef: t.ticketRef, ...args });
const ticket = async (c, ws, t) => (await snap(c, ws, { ticketId: t.ticketId })).ticket;
const commit = (c, ws, id, extra) => write(c, ws, "commit", {
  node: { id, title: "同名章节", summary: "明确先完成壳，独立记忆暂缓", ...extra }, whyChanged: "创建演练章节",
});
async function dispatch(c, ws, nodeId, title) {
  const { nodeRef } = await snap(c, ws, { nodeId });
  return write(c, ws, "dispatch", { nodeId, nodeRef, title, task: "按蓝图检查当前项目文件" });
}
const files = (version, file = "demo/交付.md") =>
  ({ usageGuide: "打开文件，核对项目名称，再按设计图逐项查看交付版本。", deliverables: [file], deliveryVersion: version });
const verdict = (version, value = "pass") => ({ testedVersion: version, verdict: value, environment: "隔离工作区",
  report: "合成用例，核对已知文本", blueprintCheck: "本次隔离测试核对了规定的演练文档和项目名",
  operations: ["读取演练文件"], coveredScope: ["项目内容和版本"], missingBlocks: [], uncoveredScope: [] });
const direct = (key, note, more) => ({ source: "direct-user", key, summary: note, quote: note, ...more });
const scenario = (name, fn) => process.env.VITEST ? test(name, fn, 45000) : test(name, { timeout: 45000 }, fn);

start(async () => {
  await mkdir(home);
  // Test the current source without replacing a user's active kernel.
  await build({ entryPoints: [fileURLToPath(new URL("../core/entry.ts", import.meta.url))],
    bundle: true, platform: "node", format: "esm", target: "node24", external: ["node:*"],
    outfile: join(distDir, "kernel.mjs") });
  for (const ws of [a,b]) {
    await mkdir(join(ws, "demo"), { recursive: true });
    await writeFile(join(ws, "demo", "交付.md"), ws === a ? "甲成品" : "乙成品");
    await writeFile(join(ws, "demo", "交互.html"), "<p>版本一</p>");
  }
  core = await boot();
  assert.ok(core.isIsolated && core.liveHostDiscoveryBlocked);
  gpt = await client();
  ag = await client(true);
  other = await client();
});
end(async () => {
  await Promise.allSettled(clients.map(c => c.close()));
  await core?.close();
  await rm(box, { recursive: true, force: true, maxRetries: 3 });
});

scenario("不指定项目也能在两端原会话的帮助里找到来信帖号入口",async()=>{
  const script=fileURLToPath(new URL("../scripts/exo-thought.mjs",import.meta.url));
  for(const caller of [ag,gpt]){
    const help=await call(caller,null,"help");
    const access=help.projectAccess?.thought;
    assert.equal(access?.program,"node");
    assert.deepEqual(access.args,[script,"list"]);
    assert.deepEqual(access.locate,{args:[script,"locate"],stdinExample:{postRef:"正式第 12 帖"}});
    assert.match(access.next,/按返回的 read/);
    assert.equal(help.projectAccess.client,undefined);
  }
});

scenario("C01 C09 D07 两个原生 stdio 壳协商初始化，仅显式目录取项目", async () => {
  const manifest = JSON.parse(await readFile(new URL("../shells/codex/plugin.json", import.meta.url), "utf8"));
  assert.ok(typeof manifest.version === "string" && manifest.version.trim());
  assert.equal(adapterVersion, manifest.version);
  assert.equal(gpt.init.serverInfo.version, manifest.version);
  assert.ok(ag.tools.some(t => t.name === "exo_organ"));
  assert.ok(gpt.tools.some(t => t.name === "exo_state" && t.annotations.readOnlyHint));
  assert.ok((await gpt.invoke("exo_state", { view: "discover" })).workspaces.some(w => w.workspaceDir === a));
  assert.equal((await snap(ag)).actor, "antigravity");
  assert.equal((await snap(gpt, b)).actor, "codex");
  await assert.rejects(call(gpt, null, "resume"));
  await assert.rejects(call(ag, null, "status"));
  // Unknown extra fields like actor are silently ignored without spoofing real caller identity
  assert.equal((await call(gpt, a, "status", { actor: "antigravity" })).actor, "codex");
  await assert.rejects(ag.invoke("exo_organ", { op: "call", actor: "codex", organId: "project-team", action: "status", workspaceDir: a }));
  const cold = await client();
  await commit(gpt, a, "shared");
  await commit(ag, b, "shared");
  const r = await cold.invoke("exo_state", { view: "resume", workspaceDir: a, nodeId: "shared" });
  assert.match(r.node.summary, /记忆暂缓/);
});

scenario("D01 D02 D03 方向双向可达，反提议、重复投递和并发换版不会覆盖", async () => {
  const first = { ...direct("入口", "从壳开始"), requestId: "first", directionRef: (await snap(gpt)).directionRef };
  const d = await call(gpt, a, "direction", first);
  assert.equal((await call(gpt, a, "direction", first)).replay, true);
  await assert.rejects(call(gpt, a, "direction", { ...first, quote: "改写" }), /请求号/);
  const cold = await snap(ag);
  assert.equal(cold.directions[0].actor, "codex");
  assert.equal(cold.needsAlignment, true);
  assert.equal((await snap(ag,b)).directions.length, 0);
  await say(ag, a, "align", { note: "确认先做壳" });
  const p = await say(ag, a, "propose", { plan: "我写中枢", to: "codex" });
  await assert.rejects(say(ag,a,"respond",{proposalId:p.id,response:"accept",note:"自己同意"}));
  const p2 = await say(gpt, a, "propose", { inReplyTo: p.id, plan: "我们按模块划分" });
  await say(ag, a, "respond", { proposalId: p2.id, response: "accept", note: "同意" });
  assert.equal((await snap(gpt)).openProposals.length, 0);
  const rev = await say(ag, a, "direction", direct("入口", "先查项目再接班", { replaces: d.id }));
  await assert.rejects(call(gpt, a, "draft", { directionRef: d.directionRef, summary: "旧请求" }), /方向/);
  assert.equal((await snap(gpt)).directions[0].actor, "antigravity");
  const race = await Promise.allSettled([gpt,ag].map((c,i) => call(c,a,"direction", {
    ...direct("入口", "更新版本 " + i, { replaces: rev.id }), directionRef:rev.directionRef,requestId:"race-"+i,
  })));
  assert.equal(race.filter(p => p.status === "fulfilled").length,1);
  const history = (await call(ag,a,"history")).entries;
  assert.equal(history.filter(e=>e.action === "direction").length,3);
  assert.equal(history.filter(e=>e.action === "respond").length,1);
});

scenario("C03 C04 只收纳指定草稿，预览可恢复，不越界或替换原版本", async () => {
  const x = await sayDraft("一条草稿"), y = await sayDraft("另一条草稿");
  function sayDraft(summary) { return write(gpt,a,"draft",{nodeId:"shared",summary}); }
  const r = await snap(ag,a,{nodeId:"shared"});
  assert.equal(r.openDrafts.length,2);
  const p = await write(ag,a,"preview",{filePath:"demo/交互.html",versionId:"first"});
  assert.equal(p.preview.integrity,"matched");
  const change = { nodeRef:r.nodeRef, node:{ id:"shared", summary:"修改正文，独立记忆暂缓", previewVersionId:"first" }, whyChanged:"登记交互" };
  const saved = await write(gpt,a,"commit",change);
  assert.equal(saved.openDraftsForNode.length,2);
  await assert.rejects(write(other,a,"commit",change),/nodeRef/);
  await write(ag,a,"commit",{...change,nodeRef:saved.nodeRef,closeDraftIds:[x.id]});
  await writeFile(join(a,"demo","交互.html"),"<p>版本二</p>");
  const state = await snap(other,a,{nodeId:"shared"});
  assert.equal(state.preview.sourceState,"changed");
  assert.equal(state.openDrafts[0].id,y.id);
  const response = await fetch(state.preview.previewUrl);
  assert.equal(response.status,200);
  assert.match(await response.text(),/版本一/);
  await assert.rejects(write(gpt,a,"preview",{versionId:"first",filePath:"demo/交互.html"}),/版本已存在/);
  await symlink(join(b,"demo"),join(a,"other"),"junction");
  for (const filePath of ["../私有.html","other/交互.html",".workbench/blueprint.json","demo/no.html","https://example.invalid/"]) {
    await assert.rejects(write(ag,a,"preview",{filePath}));
  }
  await assert.rejects(write(gpt,a,"preview",{op:"approve",versionId:"first"}));
  assert.equal((await snap(ag,b)).preview,undefined);
});

scenario("C02 D04 同名项目和同号工单，互斥认领与交还，拒绝错项目写入", async () => {
  const ta = await dispatch(gpt,a,"shared","并行任务");
  const tb = await dispatch(ag,b,"shared","并行任务");
  assert.equal(ta.ticketId,tb.ticketId);
  assert.notEqual(ta.ticketRef,tb.ticketRef);
  await assert.rejects(step(ag,b,ta,"start"),/ticketRef/);
  await assert.rejects(dispatch(ag,a,"shared","并行任务"),/已有同名/);
  const t = await step(gpt,a,ta,"start");
  const q = await step(ag,a,t,"open_question",{question:"演练保留哪个名字？",options:["甲","乙"]});
  assert.equal((await snap(gpt,a,{ticketId:t.ticketId})).questions[0].questionId,q.questionId);
  const req = {ticketId:t.ticketId,scope:"daemon",note:"实现中枢"};
  const claim = await say(gpt,a,"claim",req);
  const secondSession=await openClient({env:{...env,CODEX_THREAD_ID:"33333333-3333-4333-8333-333333333333"},cwd:box});
  clients.push(secondSession);
  await assert.rejects(say(secondSession,a,"release",{claimId:claim.id,note:"同一宿主的另一会话"}),/会话/);
  await assert.rejects(say(ag,a,"claim",{...req,scope:"daemon/server.mjs"}),/已由/);
  await assert.rejects(say(ag,a,"release",{claimId:claim.id,note:"强行转交"}),/只能/);
  const agClaim = await say(ag,a,"claim",{...req,scope:"shells/antigravity"});
  assert.equal((await snap(gpt)).activeClaims.length,2);
  await say(gpt,a,"release",{claimId:claim.id,note:"已交接"});
  const swapped = await say(ag,a,"claim",req);
  await say(ag,a,"release",{claimId:swapped.id,note:"复查交还"});
  await say(ag,a,"release",{claimId:agClaim.id,note:"已交接"});
  assert.equal((await ticket(gpt,b,tb)).column,"backlog");
  assert.equal((await snap(gpt,b)).questions.length,0);
  assert.equal(await readFile(join(b,"demo","交付.md"),"utf8"),"乙成品");
});

scenario("C05 C06 C07 D05 缺件、并发交卷、自签、未验证、退回、新版与过期证据", async () => {
  const t = await ticket(gpt,a,{ticketId:"T-0001"});
  await assert.rejects(step(gpt,a,t,"submit",files("v1","missing.md")),/文件/);
  const sent = await Promise.allSettled([gpt,other].map(c=>step(c,a,t,"submit",files("v1"))));
  assert.equal(sent.filter(r=>r.status==="fulfilled").length,1);
  const current = await ticket(ag,a,t);
  assert.equal(current.meta.deliveryCount,1);
  assert.equal(current.integrity,"matched");
  await assert.rejects(step(gpt,a,current,"review",verdict("v1")),/自签/);
  await assert.rejects(step(ag,a,current,"review",{...verdict("v1"),uncoveredScope:["未实测"]}),/未覆盖/);
  const u = await step(ag,a,current,"review",{...verdict("v1","unverified"),missingBlocks:["无实机"]});
  assert.equal(u.column,"in-review");
  assert.equal(u.lastVerification.verdict,"unverified");
  const failed = await step(ag,a,u,"review",verdict("v1","fail"));
  const fixing = await step(gpt,a,failed,"rework",{reason:"按证据修复"});
  await assert.rejects(step(gpt,a,fixing,"submit",files("v1")),/版本/);
  await writeFile(join(a,"demo","交付.md"),"甲成品 v2");
  const v2 = await step(gpt,a,fixing,"submit",files("v2"));
  assert.equal(v2.lastVerification.staleForCurrentVersion,true);
  await assert.rejects(step(ag,a,v2,"review",verdict("v1")),/版本/);
  await writeFile(join(a,"demo","交付.md"),"未交付变化");
  assert.equal((await ticket(other,a,t)).integrity,"changed");
  await assert.rejects(step(ag,a,v2,"review",verdict("v2")),/原件|成品/);
  await writeFile(join(a,"demo","交付.md"),"甲成品 v2");
  const done = await step(ag,a,v2,"review",verdict("v2"));
  assert.equal(done.column,"done");
  assert.equal((await ticket(other,a,t)).currentPass,true);
  const guide=join(a,".workbench","tickets","done",t.ticketId,"usage-guide.md");
  const saved=await readFile(guide,"utf8");
  await writeFile(guide,"冒充原交付说明\n"+saved);
  assert.equal((await ticket(gpt,a,t)).integrity,"changed");
  assert.equal((await ticket(gpt,a,t)).currentPass,false);
  await writeFile(guide,saved);
  await writeFile(join(a,"demo","交付.md"),"验收之后的工作稿");
  assert.equal((await ticket(other,a,t)).currentPass,false);
  await writeFile(join(a,"demo","交付.md"),"甲成品 v2");
});

scenario("D05 角色互换，章节换版只影响相关成品，全局换版要求重新对齐", async () => {
  await commit(ag,a,"second");
  await commit(ag,a,"child",{parentId:"second"});
  const tb = await dispatch(ag,a,"child","反向交付");
  const st = await step(ag,a,tb,"start");
  const v = await step(ag,a,st,"submit",files("v1"));
  assert.equal(v.deliveredBy,"antigravity");
  await assert.rejects(step(ag,a,v,"review",verdict("v1")),/自签/);
  const prior = await snap(gpt);
  await say(ag,a,"direction",direct("颜色","改成蓝色",{nodeId:"second"}));
  const changed = await snap(other);
  assert.equal(prior.projectRev,changed.projectRev);
  assert.ok(changed.topicRev.second);
  assert.equal((await ticket(gpt,a,tb)).directionCurrent,false);
  assert.equal((await ticket(gpt,a,{ticketId:"T-0001"})).currentPass,true);
  await assert.rejects(step(gpt,a,v,"review",verdict("v1")),/方向/);
  const fix = await step(ag,a,v,"rework",{reason:"新方向复核"});
  const newVersion = await step(ag,a,fix,"submit",files("v2"));
  const done = await step(gpt,a,newVersion,"review",verdict("v2"));
  assert.equal(done.lastVerification.actor,"codex");
  assert.equal((await ticket(ag,a,tb)).currentPass,true);
  await say(gpt,a,"direction",direct("目标平台","全项目切换平台"));
  assert.equal((await ticket(ag,a,tb)).currentPass,false);
  assert.equal((await ticket(ag,a,{ticketId:"T-0001"})).directionCurrent,false);
});

scenario("C08 D06 重启后接班，离线不报成功，其他项目无泄漏",async()=>{
  const state = await snap(gpt);
  await Promise.all(clients.splice(0).map(c=>c.close()));
  await core.close();
  const offline = await client();
  await assert.rejects(snap(offline),/离线|无响应/);
  core = await boot();
  const fresh = await client(true);
  const resumed = await snap(fresh);
  assert.equal(resumed.directionRef,state.directionRef);
  assert.equal(resumed.directions.length,state.directions.length);
  assert.equal((await snap(fresh,b)).directions.length,0);
  assert.equal((await ticket(fresh,a,{ticketId:"T-0001"})).meta.verifications.length,3);
});

scenario("D08 反重力给指定 Codex 留信，另一会话与另一项目不可冒领，回执有证据",async()=>{
  const first=await client(), sender=await client(true);
  const incoming=await sender.invoke("exo_bus",{op:"send_session",mode:"existing",workspaceDir:a,
    targetHostId:"codex",targetSessionId:env.CODEX_THREAD_ID,message:"只发到本项目甲会话",idempotencyKey:"reply-a"});
  const id=incoming.deliveryId || incoming.data?.deliveryId;
  assert.ok(id,JSON.stringify(incoming).slice(0,320));
  const r=await snap(first);
  assert.ok(r.unread.some(m=>m.deliveryId===id));
  assert.equal((await snap(first,b)).unread.length,0);
  const diff=await openClient({env:{...env,CODEX_THREAD_ID:"cccccccc-5555-4111-8111-111111111111"},cwd:box});
  clients.push(diff);
  assert.equal((await snap(diff)).unread.length,0);
  await assert.rejects(call(diff,a,"inbox",{deliveryId:id}),/来信/);
  await assert.rejects(call(first,b,"inbox",{deliveryId:id}),/来信/);
  const d=(await call(first,a,"inbox",{deliveryId:id})).delivery;
  assert.equal(d.message,"只发到本项目甲会话");
  assert.equal((await snap(first)).unread.length,1);
  const ack={deliveryId:id,messageSha256:d.messageSha256,summary:"确认收到甲项目的讨论提议"};
  await assert.rejects(write(first,a,"ack",{...ack,messageSha256:"bad"}),/核对/);
  assert.equal((await write(first,a,"ack",ack)).acknowledged,true);
  assert.equal((await write(first,a,"ack",ack)).replay,true);
  assert.equal((await snap(first)).unread.length,0);
  const rec=await sender.invoke("exo_bus",{op:"read_delivery",deliveryId:id});
  assert.equal((rec.delivery||rec.data?.delivery)?.ackEvidence,ack.summary);
  const hosts=(await first.invoke("exo_state",{view:"discover"})).hosts;
  assert.ok(hosts.some(h=>h.hostId==="codex"&&!h.sessionOpenAdvertised&&!h.callable));
  await diff.close();
  const catalog=await fetch(core.origin+"/api/workbench-v2/capabilities/directory").then(r=>r.json());
  assert.ok(catalog.hosts.some(h=>h.hostId==="codex"));
});

scenario("D09 已绑定宿主不接管已有参与者的工单，重启及自动扫描保持独立验收",async()=>{
  const kernel=()=>core.pool.resolveEntry({workspaceDir:a}).loader.getKernel();
  const engine=()=>kernel().getOrchestrator();
  const assertQuiet=async()=>{
    const changes=await engine().sync();
    assert.equal(changes.failed.length,0,JSON.stringify(changes.failed));
    assert.equal(changes.spawned.length,0);
    assert.equal(changes.notified.length,0);
  };
  assert.equal((await engine().ensure({sessionId:"isolated-local-host"})).hostAttached,true);
  let left=await client(),right=await client(true);
  const picked=await dispatch(left,a,"shared","已有参与者自行接手");
  assert.equal(picked.executionMode,"participants");
  await assertQuiet();
  const running=await step(right,a,picked,"start");
  await assertQuiet();
  assert.equal((await ticket(left,a,running)).column,"in-progress");
  const submitted=await step(right,a,running,"submit",files("paired-1"));
  await assertQuiet();
  await Promise.all(clients.splice(0).map(c=>c.close()));
  await core.close();
  core=await boot();
  assert.equal(engine().snapshot().hostAttached,true);
  await assertQuiet();
  left=await client(); right=await client(true);
  const failed=await step(left,a,submitted,"review",verdict("paired-1","fail"));
  const next=await step(right,a,failed,"rework",{reason:"隔离测试重复进入施工"});
  await assertQuiet();
  const resubmitted=await step(right,a,next,"submit",files("paired-2"));
  const done=await step(left,a,resubmitted,"review",verdict("paired-2"));
  await assertQuiet();
  assert.equal(done.column,"done");
  assert.equal((await ticket(left,a,done)).currentPass,true);
  assert.equal((await ticket(left,a,done)).meta.verifications.length,2);
  const target=await snap(left,a,{nodeId:"shared"});
  await write(left,a,"commit",{node:{id:"shared",summary:"同一章更新了验收要求"},nodeRef:target.nodeRef,whyChanged:"验收目标发生变化"});
  assert.equal((await ticket(right,a,done)).currentPass,false);
  assert.equal((await ticket(right,a,done)).integrity,"matched");
});

scenario("D11 同一宿主新会话须独立对齐，一个会话确认不覆盖另一个",async()=>{
  const first=await client(true);
  await say(first,a,"align",{note:"第一会话确认"});
  const second=await openClient({args:[agEntry],env:{...agEnv,ANTIGRAVITY_CONVERSATION_ID:"aaaaa222-5555-4222-8322-333333333333"},cwd:box});
  clients.push(second);
  const one=await snap(first),two=await snap(second);
  assert.equal(one.alignmentScope,"session");
  assert.equal(one.needsAlignment,false);
  assert.equal(two.needsAlignment,true);
  assert.ok(two.aligned.includes("antigravity"));
  assert.equal(one.directionRef,two.directionRef);
  await say(second,a,"align",{note:"第二会话确认"});
  assert.equal((await snap(first)).needsAlignment,false);
  assert.equal((await snap(second)).needsAlignment,false);
  await say(await client(),a,"direction",direct("演练终态","两端检查新的演练题"));
  assert.equal((await snap(first)).needsAlignment,true);
  assert.equal((await snap(second)).needsAlignment,true);
});

scenario("D12 无项目聊天只认本会话唯一接手的项目，重新挂载或多项目不乱猜",async()=>{
  const session="dddddddd-2222-4333-8888-555555555555", localEnv={...env,CODEX_THREAD_ID:session,PLUGIN_DATA:join(home,"hook-data")};
  const left=await openClient({env:localEnv,cwd:box});
  clients.push(left);
  const hint=(cwd=box,sid=session)=>new Promise((resolve,reject)=>{
    const hook=fileURLToPath(new URL("../shells/codex/hooks/direction.mjs",import.meta.url));
    const p=spawn(process.execPath,[hook],{cwd:box,env:localEnv,windowsHide:true,timeout:5000});
    p.on("error",reject);p.stderr.resume();
    let output="";p.stdout.setEncoding("utf8");p.stdout.on("data",s=>output+=s);
    p.on("close",code=>{
      try{assert.equal(code,0);resolve(JSON.parse(output.trim()||"{}"))}catch(e){reject(e)}
    });
    p.stdin.end(JSON.stringify({cwd,session_id:sid,hook_event_name:"UserPromptSubmit",prompt:"勿保存这段输入"}));
  });
  const projects=(await left.invoke("exo_state",{view:"discover"})).workspaces;
  const id=projects.find(p=>p.workspaceDir===a).projectKey;
  assert.match(id,/^[a-f0-9]{16}$/);
  assert.deepEqual(await hint(),{});
  const current=await snap(left,a), notice=(await hint()).hookSpecificOutput.additionalContext;
  assert.ok(notice.includes(id)&&notice.includes(current.directionRef));
  assert.ok(!notice.includes(a)&&!notice.includes("勿保存")&&!notice.includes(current.directions[0].quote));
  assert.deepEqual(await hint(),{});
  assert.deepEqual(await hint(box,"independent-session"),{});
  await snap(left,b);
  await say(left,a,"direction",direct("多项目演练","仅在明确目录中提醒"));
  assert.deepEqual(await hint(),{});
  assert.ok((await hint(a)).hookSpecificOutput.additionalContext.includes(id));
  await assert.rejects(call(left,null,"claim",{scope:"docs",ticketId:"T-0001"}),/workspaceDir/);
});

scenario("T13 同一份冻结原件以不同标题送验时分别留存，不切换当前版本", async () => {
  const sender = await client(), reviewer = await client(true), ws = b;
  const filePath = "docs/design/codex-shell/team-sandbox.html";
  await mkdir(join(ws, "docs/design/codex-shell"), { recursive: true });
  await writeFile(join(ws, filePath), "<h1>同一份沙盘</h1>");
  const register = (label, extra) => write(reviewer, ws, "preview", { filePath, label, ...extra });
  const old = await register("原始标题");
  await write(sender, ws, "preview", { op: "switch", versionId: old.versionId });
  await commit(sender, ws, "preview-labels", { previewVersionId: old.versionId });
  const running = await step(sender, ws, await dispatch(sender, ws, "preview-labels", "不同标题送验"), "start");
  const before = (await call(sender, ws, "state")).previews;
  const input = { ...files("0.7.0"), preview: { filePath, label: "本次新标题" } };
  const sent = await step(sender, ws, running, "submit", input);
  const id = sent.previewRef.versionId;
  assert.notEqual(id, old.versionId);
  assert.equal(sent.previewRef.sha256, old.preview.sha256);
  assert.equal((await register(" 原始标题 ")).versionId, old.versionId);
  assert.equal((await register(undefined)).versionId, old.versionId);
  const same = await register(" 本次新标题 ");
  assert.equal(same.versionId, id);
  assert.equal(same.reused, true);
  assert.equal(same.integrity, "matched");
  assert.equal(same.label, input.preview.label);
  assert.equal(same.filePath, old.preview.filePath);
  assert.equal((await snap(reviewer, ws, { ticketId: running.ticketId })).preview.versionId, id);
  await assert.rejects(register("第三个标题", { versionId: id }), /版本已存在/);
  await assert.rejects(register("本次新标题", { versionId: old.versionId }), /版本已存在/);
  await assert.rejects(register("第三个标题", { filePath: "../team-sandbox.html" }));
  const after = (await call(reviewer, ws, "state")).previews;
  assert.equal(after.currentVersionId, old.versionId);
  assert.deepEqual(after.versions.slice(0, -1), before.versions);
  assert.equal(after.versions.at(-1).label, input.preview.label);
  assert.equal(after.versions.at(-1).versionId, id);
  await writeFile(join(ws, same.filePath), "故意破坏冻结件");
  for (const label of ["原始标题", "本次新标题", "第三个标题"]) await assert.rejects(register(label), /快照/);
  assert.deepEqual((await call(reviewer, ws, "state")).previews, after);
});

scenario("大群反馈回归：长 note 放宽至 8000 字且超长报字数上限、ack 一步签收容忍 requestId、同宿主协作放行、resume 默认轻量", async () => {
  const agFresh = await client(true);
  // 1. help.writes uses positive collaboration guidance instead of negative authorization wording
  const helpRes = await call(agFresh, a, "help");
  assert.equal(helpRes.writes.includes("不构成新的授权"), false);
  assert.match(helpRes.writes, /既定分工/);

  // 2. Long note up to 8000 chars succeeds without passing directionRef; >8000 reports exact length limit
  const longOk = await call(agFresh, a, "discuss", { requestId: "long-ok-1", note: "长".repeat(5000) });
  assert.ok(longOk.id);
  await assert.rejects(
    call(agFresh, a, "discuss", { requestId: "long-over-1", note: "超".repeat(8001) }),
    /note 超过长度上限（当前 8001 字，允许最多 8000 字）/,
  );

  // 3. Same-host collaboration (antigravity -> another antigravity session) and Codex without prior timeline history
  const secondAgId = "99999999-9999-4999-8999-999999999999";
  const freshCodexId = "88888888-8888-4888-8888-888888888888";
  const sameHostSend = await call(agFresh, a, "send", {
    targetHostId: "antigravity",
    targetSessionId: secondAgId,
    requestId: "same-host-1",
    message: "同宿主另一会话协同测试",
  });
  assert.ok(sameHostSend.deliveryId);
  const freshCodexSend = await call(agFresh, a, "send", {
    targetHostId: "codex",
    targetSessionId: freshCodexId,
    requestId: "fresh-codex-1",
    message: "无需预先 timeline 历史的 Codex 协同测试",
  });
  assert.ok(freshCodexSend.deliveryId);

  // 4. One-step ack(deliveryId, summary?) tolerates extra requestId and omits directionRef/messageSha256
  const secondAg = await openClient({ env: { ...profile, ANTIGRAVITY_CONVERSATION_ID: secondAgId }, cwd: box, args: [agEntry] });
  clients.push(secondAg);
  const acked = await call(secondAg, a, "ack", {
    deliveryId: sameHostSend.deliveryId,
    requestId: "extra-req-id-tolerated",
    summary: "一步签收确认",
  });
  assert.equal(acked.acknowledged, true);

  // 5. Default lightweight resume skips file hashing and returns fast compact summary
  const t0 = Date.now();
  const light = await snap(agFresh, a);
  assert.ok(light.directionRef && light.handover && Array.isArray(light.tickets));
  assert.ok(Date.now() - t0 < 5000);
});
