// Real CLI, original-session binding and SQLite store. There are no host
// drivers, no notification transports and no real workspaces in this fixture.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { listenIsolatedHttp } from "../daemon/isolated-http.mjs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createThoughtService } from "../daemon/thought-service.mjs";
import { createThoughtRuntime, invokeThought, thoughtPath } from "../daemon/thought-routes.mjs";
import { storeRoomAttachmentBuffer } from "../daemon/project-room.mjs";
import { concise } from "./exo-thought.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const script = fileURLToPath(new URL("./exo-thought.mjs", import.meta.url));
const codex = { CODEX_THREAD_ID: randomUUID() }, ag = { ANTIGRAVITY_CONVERSATION_ID: randomUUID() };

async function fixture(work, {legacy=false,relay}={}) {
  const home = await mkdtemp(join(tmpdir(), "thought-cli-"));
  const service = relay ? createThoughtRuntime({exoHome:home,hosts:new Map(),relay})
    : createThoughtService({ exoHome: home });
  const calls = [];
  let origin, dropNext = false, thoughtTrial = false;
  const server = createServer(async (req,res) => {
    const send = value => res.end(JSON.stringify(value));
    if (req.url === "/health") return send({ ok:true, pid:process.pid, origin, thoughtTrial });
    if (req.method !== "POST" || req.url !== thoughtPath) return send({ ok:false, error:"路径不匹配" });
    let json = "";
    req.setEncoding("utf8");
    for await (const chunk of req) json += chunk;
    const input = JSON.parse(json);
    calls.push(input);
    const result = await invokeThought(service,input);
    if (legacy === "initialMaterials" && input.action==="help") {
      delete result.repeatMaterials;
    } else if (legacy && input.action==="help") {
      delete result.conditionSeqs;
      delete result.materials;
      delete result.retryReport;
    }
    if (dropNext) {
      dropNext = false;
      return req.socket.destroy();
    }
    res.statusCode=result.httpStatus || 200;
    send(result);
  });
  try {
    await listenIsolatedHttp(server);
    assert.ok(server.address().port>=49152,"use a disposable port supported by Fetch");
    origin = "http://127.0.0.1:" + server.address().port;
    const runtime = join(home,"runtime.json");
    await writeFile(runtime,JSON.stringify({ pid:process.pid, origin }));
    const cli = (action,input = {},identity = codex,entry = script) => new Promise((resolve,reject) => {
      const env = { HOME:home, USERPROFILE:home, EXOSKELETON_HOME:home,
        EXOSKELETON_RUNTIME_FILE:runtime, ...identity };
      for (const k of ["SystemRoot", "COMSPEC", "Path", "TEMP", "TMP"]) if (process.env[k]) env[k]=process.env[k];
      const child = spawn(process.execPath,[entry,action],{
        cwd:home, env, windowsHide:true, shell:false, stdio:["pipe","pipe","pipe"],
      });
      let out = "", err = "";
      child.stdout.setEncoding("utf8").on("data",c=>{out+=c;});
      child.stderr.setEncoding("utf8").on("data",c=>{err+=c;});
      child.stdin.on("error",()=>{});
      child.on("error",reject);
      child.on("close",code=>resolve({ code, out, err }));
      child.stdin.end("\uFEFF"+JSON.stringify(input));
    });
    await work({ cli, calls, home, runtime, settle:service.settle, loseReply:()=>{dropNext=true;},
      enableTrial:()=>{thoughtTrial=true;}, trialRuntime:{pid:process.pid,origin,thoughtTrial:true} });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    service.close();
    await rm(home,{recursive:true,force:true,maxRetries:3});
  }
}
async function success(call) {
  const result = await call;
  assert.equal(result.code,0,result.err);
  return JSON.parse(result.out);
}

test("无身份也可发现功能，但不能冒充原会话或覆盖回传地址",()=>fixture(async ({cli,calls})=>{
  const help=await success(cli("help",{},{}));
  assert.ok(help.actions.includes("return") && help.actions.includes("locate"));
  assert.match(help.recover,/postRef.*正式第 12 帖/);
  assert.match(help.followUp,/previousMaterials.*repeatMaterials/);
  for (const env of [{},{...codex,...ag},{CODEX_THREAD_ID:"bad"}])
    assert.notEqual((await cli("list",{},env)).code,0);
  for (const input of [{ actor:"human" },{ sessionId:randomUUID() },{ url:"http://invalid.test" },
    { useBootstrap:"false" },{ origin:{sessionId:randomUUID()} }])
    assert.notEqual((await cli("create",{question:"本题不能发出",...input})).code,0);
  assert.equal(calls.length,0);
}));

test("两个原会话在同帖盲写、增量回查、查证与汇报，摘要不重复原文",()=>fixture(async ({cli,calls})=>{
  const reporterSessionId = ag.ANTIGRAVITY_CONVERSATION_ID;
  const created = await success(cli("create",{
    question:"临时讨论\n先看哪一版 🧪", title:"独立复核", anonymous:true, blindFirstRound:true, reporterSessionId,
    participants:[{kind:"existing_session",hostId:"antigravity",sessionId:reporterSessionId}],
  }));
  const topicId = created.topicId;
  assert.ok(created.requestId);
  assert.equal(created.seq,1);
  assert.equal(calls[0].sessionId,codex.CODEX_THREAD_ID);
  assert.equal(calls[0].actor,"codex");
  const response = await success(cli("post",{topicId,text:"这版还缺反例",replySeq:1,baseCutoffSeq:1},ag));
  assert.equal(response.seq,2);
  assert.equal(calls[1].actor,"antigravity");
  assert.equal(calls[1].sessionId,reporterSessionId);
  const delta = await success(cli("read",{topicId,afterSeq:1}));
  assert.equal(delta.floors.length,1);
  assert.equal(delta.floors[0].parentSeq,1);
  assert.equal(delta.next.afterSeq,2);
  assert.deepEqual((await success(cli("read",delta.next))).floors,[]);
  assert.equal(JSON.stringify(delta).split("这版还缺反例").length,2);
  const check = await success(cli("verify",{topicId,summary:"复核反例"},ag));
  const verificationId = check.pendingVerifications[0].id;
  await success(cli("post",{topicId,text:"反例成立",verificationId},ag));
  const concluded = await success(cli("conclude",{topicId,summary:"保留第二版",readUpToSeq:3},ag));
  assert.equal(concluded.state,"concluded");
  const final = await success(cli("read",{topicId}));
  assert.equal(JSON.stringify(final).split("保留第二版").length,2);
  const raw = await success(cli("read",{topicId,full:true}));
  assert.equal(raw.topic.origin.sessionId,codex.CODEX_THREAD_ID);
  assert.equal(raw.topic.posts.length,4);
  assert.equal(calls.at(-1).full,undefined);
}));

test("写后丢回执只用原号核对，原呼叫者与其他会话分开",()=>fixture(async ({cli,calls,loseReply})=>{
  loseReply();
  const lost = await cli("create",{question:"只写一份"});
  assert.notEqual(lost.code,0);
  const requestId = calls[0].requestId;
  assert.ok(lost.err.includes(requestId) && lost.err.includes("check"));
  const found = await success(cli("check",{requestId}));
  assert.equal(found.recorded,true);
  assert.equal(found.seq,1);
  assert.equal((await success(cli("check",{requestId},ag))).recorded,false);
  assert.deepEqual(calls.map(c=>c.action),["create","check","check"]);
}));

async function isolatedCli(home) {
  // Exercise the actual trial lookup in a temporary copy, never read or
  // overwrite the developer's own .workbench runtime.
  const copy = join(home,"scripts","exo-thought.mjs");
  await mkdir(join(home,"scripts"));
  await mkdir(join(home,"shells","codex"),{recursive:true});
  await copyFile(script,copy);
  for (const file of ["runtime.mjs","diagnostics.mjs","assist-local.mjs","assist-protocol.mjs"])
    await copyFile(new URL("../shells/codex/"+file,import.meta.url),join(home,"shells","codex",file));
  await mkdir(join(home,"daemon"));
  await copyFile(new URL("../daemon/thought-locator.mjs",import.meta.url),join(home,"daemon","thought-locator.mjs"));
  return copy;
}

test("试用入口丢失不转发。按原号找回试用帖只查标题，确认后从原处读",()=>fixture(async ({cli,calls,home,runtime,enableTrial,trialRuntime})=>{
  const copy=await isolatedCli(home);
  const trial = {useBootstrap:true,question:"仅在试用实例"};
  assert.notEqual((await cli("create",trial,codex,copy)).code,0);
  assert.equal(calls.length,0);
  const dir = join(home,".workbench","thought-trial");
  await mkdir(dir,{recursive:true});
  await copyFile(runtime,join(dir,"runtime.json"));
  assert.notEqual((await cli("create",trial,codex,copy)).code,0);
  await writeFile(join(dir,"runtime.json"),JSON.stringify(trialRuntime));
  assert.notEqual((await cli("create",trial,codex,copy)).code,0);
  assert.equal(calls.length,0);
  enableTrial();
  const created = await success(cli("create",trial,codex,copy));
  assert.equal(created.next.useBootstrap,true);
  assert.equal(calls.length,1);
  assert.equal(calls[0].useBootstrap,undefined);
  // Only the copied resolver sees this temporary trial. Do not search
  // the repo's live trial, even when the primary daemon is offline.
  const absent={...codex,EXOSKELETON_RUNTIME_FILE:join(home,"absent-main.json")};
  const lookup=await success(cli("locate",{topicId:created.topicId},absent,copy));
  assert.deepEqual(calls.map(c=>c.action),["create","list"]);
  assert.equal(calls[1].actor,"codex");
  assert.equal(calls[1].sessionId,codex.CODEX_THREAD_ID);
  assert.equal(lookup.unavailable[0].useBootstrap,false);
  assert.equal(lookup.topics.length,1);
  assert.equal(lookup.topics[0].useBootstrap,true);
  assert.equal(lookup.topics[0].floors,undefined);
  const fromTrial=await success(cli("read",lookup.topics[0].read,absent,copy));
  assert.equal(fromTrial.floors[0].text,trial.question);
  assert.deepEqual(calls.map(c=>c.action),["create","list","read"]);
}));

test("原会话用两封同名邀请并发找回两帖，发件方用同一投递号查不到收件人的入口",async()=>{
  const letters=[],addresses=[];
  const relay={async sendToSession({targetHostId,targetSessionId,message}){
    assert.equal(targetHostId,"antigravity");
    assert.equal(targetSessionId,ag.ANTIGRAVITY_CONVERSATION_ID);
    const deliveryId="SD-cli-"+(letters.length+1);
    letters.push(deliveryId);
    addresses.push(message.match(/正式第 \d+ 帖/u)?.[0]);
    return {ok:true,deliveryId,targetHostId,targetSessionId,deliveryStatus:"queued_for_hook_inject"};
  }};
  await fixture(async({cli,calls,home,settle})=>{
    const copy=await isolatedCli(home);
    const topics=[];
    for (const question of ["只核对左上角","只核对右下角"]) {
      const item=await success(cli("create",{question,title:"同名讨论",anonymous:true,autoRun:true,
        participants:[{hostId:"antigravity",sessionId:ag.ANTIGRAVITY_CONVERSATION_ID}]},codex,copy));
      await settle(item.topicId);
      topics.push(item.topicId);
    }
    assert.equal(letters.length,2);
    const locate=(deliveryId,who=ag)=>success(cli("locate",{deliveryId},who,copy));
    const [b,a,other]=await Promise.all([locate(letters[1]),locate(letters[0]),locate(letters[1],codex)]);
    assert.deepEqual(other.topics,[]);
    assert.deepEqual([a,b].map(d=>d.topics[0].read.topicId),topics);
    assert.deepEqual([a,b].map(d=>d.topics[0].read.useBootstrap),[false,false]);
    assert.doesNotMatch(JSON.stringify([a,b]),/左上角|右下角/);
    assert.deepEqual(calls.map(c=>c.action),["create","create","locate","locate","locate"]);
    const opened=await Promise.all([a,b].map(d=>success(cli("read",d.topics[0].read,ag,copy))));
    assert.deepEqual(opened.map(d=>d.floors[0].text),["只核对左上角","只核对右下角"]);
    assert.deepEqual(addresses,["正式第 1 帖","正式第 2 帖"]);
    const fromText=await Promise.all([addresses[1],addresses[0]].map(postRef=>success(cli("locate",{postRef},ag,copy))));
    assert.deepEqual(fromText.map(d=>d.topics[0].read.topicId),[topics[1],topics[0]]);
    assert.doesNotMatch(JSON.stringify(fromText),/同名讨论|左上角|右下角/);
    const again=await Promise.all(fromText.map(d=>success(cli("read",d.topics[0].read,ag,copy))));
    assert.deepEqual(again.map(d=>d.floors[0].text),["只核对右下角","只核对左上角"]);
    assert.equal(letters.length,2);
  },{relay});
});

test("明确拒绝与未知写入分开，误传空附件列表时不发出请求",()=>fixture(async ({cli,calls})=>{
  const rejected=await cli("create",{question:""});
  assert.notEqual(rejected.code,0);
  assert.match(rejected.err,/问题/);
  assert.doesNotMatch(rejected.err,/待确认|check/);
  assert.notEqual((await cli("post",{topicId:"x",text:"内容",attachments:[]})).code,0);
  assert.equal(calls.length,1);
}));

test("命令行先核对真实上传文件版本和本次参加者，预览不会通知原会话或占用额度",()=>fixture(async ({cli,calls,home})=>{
  const {attachment:{name,url,sha256}}=storeRoomAttachmentBuffer({
    exoHome:home,buf:Buffer.from("本次原文"),name:"条件.txt",ext:".txt",
  });
  const {topicId}=await success(cli("create",{
    question:"直接读本次要求", attachments:[{name,url,sha256}],
    participants:[{kind:"existing_session",hostId:"antigravity",sessionId:ag.ANTIGRAVITY_CONVERSATION_ID}],
  }));
  const {preview}=await success(cli("preview",{topicId,mode:"run"}));
  assert.deepEqual(preview.inputSeqs,[1]);
  assert.equal(preview.materials[0].versionId,sha256);
  assert.equal(preview.materials[0].kind,"text");
  assert.equal(preview.seats[0].existing,true);
  const after=await success(cli("read",{topicId}));
  assert.equal(after.calls,0);
  assert.equal(after.rounds,0);
  assert.deepEqual(calls.map(c=>c.action),["help","create","preview","read"]);
}));

test("旧服务不识别所选附件、补看或续汇总时，只核对能力，不按旧动作误发",()=>fixture(async ({cli,calls})=>{
  for (const [action,args] of [
    ["create",{question:"请读图",attachments:[{name:"图.png",url:"旧入口不应收到这条"}]}],
    ["rethink",{topicId:"old",reviewSeq:2}],
    ["retry_report",{topicId:"old",reviewedUpToSeq:2,readUpToSeq:4}],
  ]) {
    const answer=await cli(action,args);
    assert.notEqual(answer.code,0);
    assert.match(answer.err,/未发出/);
  }
  assert.deepEqual(calls.map(c=>c.action),["help","help","help"]);
},{legacy:true}));

test("有附件能力却不能重带指定旧原件的旧服务，不吞掉选择悄悄改成文字",()=>fixture(async ({cli,calls})=>{
  for(const action of ["preview","rethink"]) {
    const result=await cli(action,{topicId:"old",reviewSeq:2,conditionSeqs:[4],repeatMaterials:[{seq:1,index:0}]});
    assert.notEqual(result.code,0);
    assert.match(result.err,/不能按选择补发原件/);
  }
  assert.deepEqual(calls.map(c=>c.action),["help","help"]);
},{legacy:"initialMaterials"}));

test("只保留一份投影且保住唯一的姓名和状态，游标止于可见连续楼层",()=>{
  const result=concise("read",{topicId:"t",latestSeq:9,topic:{blindPending:true},
    floors:[{seq:3,authorLabel:"同伴",replySeq:1},{seq:6,alias:"同伴二",parentSeq:2}],
    participants:[{id:"a",status:"waiting"}]}, {afterSeq:2}, true);
  assert.equal(result.floors[0].authorLabel,"同伴");
  assert.equal(result.floors[0].replySeq,1);
  assert.deepEqual(result.participants[0],{id:"a",status:"waiting"});
  assert.equal(result.next.afterSeq,3);
  assert.equal(result.blindPending,true);
});

test("普通发言回执说明如何按楼号补条件，独立复核参数到达原帖",()=>fixture(async({cli,calls})=>{
  const {topicId}=await success(cli("create",{question:"预算原为 80 元",participants:[{host:"sandbox",model:"low"}]}));
  const posted=await success(cli("post",{topicId,text:"预算改为 60 元"}));
  assert.deepEqual(posted.rethinkBasis,{inputSeqs:[1],optionalSeqs:[2]});
  assert.match(posted.rethinkHint,/conditionSeqs:\[2\]/);
  assert.match(posted.stateHint,/尚未保存结论/);
  const missingHost=await cli("rethink",{topicId,conditionSeqs:[2]});
  assert.match(missingHost.err,/暂未接入/);
  assert.deepEqual(calls.at(-1).conditionSeqs,[2]);
  const saved=await success(cli("conclude",{topicId,readUpToSeq:2,summary:"还需询价"}));
  assert.equal(saved.state,"concluded");
  assert.match(saved.stateHint,/已保存在第 3 楼/);
  assert.equal(saved.rethinkHint,undefined);
  const late=await success(cli("post",{topicId,text:"费用待核实",fact:true}));
  assert.match(late.stateHint,/未纳入上次结论/);
}));

test("明确排队与调用进度，答复注明实际带入的楼号",()=>{
  const progress={action:"rethink",phase:"rethink",waiting:1,running:1,inputSeqs:[1,4]};
  const active=concise("read",{topicId:"a",state:"discussing",topic:{progress}}, {},false);
  assert.deepEqual(active.progress,progress);
  assert.match(active.stateHint,/1 位排队，1 位已开始调用/);
  assert.match(active.stateHint,/无需再次发起/);
  const returned=concise("read",{topicId:"a",state:"open",topic:{},
    floors:[{seq:6,kind:"rethink",baseCutoffSeq:5,inputSeqs:[1,4]}]}, {afterSeq:5},false);
  assert.deepEqual(returned.floors[0].inputSeqs,[1,4]);
  assert.match(returned.inputHint,/实际带入/);
  assert.match(returned.stateHint,/尚未保存结论/);
});

test("旧中枢不能带入指定楼层时不发起复核，常规请求不增加查询",()=>fixture(async({cli,calls})=>{
  const {topicId}=await success(cli("create",{question:"只用题面"}));
  await success(cli("post",{topicId,text:"补充预算"}));
  const attempt=await cli("rethink",{topicId,conditionSeqs:[2]});
  assert.match(attempt.err,/不能按楼号.*未发起复核/);
  assert.deepEqual(calls.map(p=>p.action),["create","post","help"]);
},{legacy:true}));
