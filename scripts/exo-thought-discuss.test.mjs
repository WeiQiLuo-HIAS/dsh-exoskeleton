import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { listenIsolatedHttp } from "../daemon/isolated-http.mjs";
import { createThoughtRuntime, discussionRecipients, invokeThought } from "../daemon/thought-routes.mjs";
import { participantKey } from "./exo-room.mjs";
import { run } from "./exo-thought.mjs";
import { testHostEnv } from "./test-support/host-env.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const entry = fileURLToPath(new URL("./exo-thought.mjs", import.meta.url));
const sessionId = randomUUID(), peerId = randomUUID(), postRef = "正式第 8 帖";
const self = { id:participantKey("codex",sessionId), name:"本人", hostId:"codex" };
const peer = { id:participantKey("antigravity",peerId), name:"小林", hostId:"antigravity" };
const sameName = { id:"p-other", name:"小林", hostId:"codex" };
const third = { id:"p-reader", name:"小陈", hostId:"codex" };

// Only the disposable loopback fixture is visible to the CLI. Service tests
// use synthetic sessions and fake delivery, with no host drivers.
async function fixture(groups, work, options) {
  const home = await mkdtemp(join(tmpdir(), "thought-discuss-"));
  const rooms = [], writes = [];
  const group = {async run(body) {
    rooms.push(body);
    if(body.action==="projects")return {ok:true,projects:Object.keys(groups).map(workspaceDir=>({workspaceDir,title:"设计组"}))};
    if(body.action==="history" && body.participantsOnly && groups[body.workspaceDir])
      return {ok:true,workspaceDir:body.workspaceDir,participantsOnly:true,participants:[self,...groups[body.workspaceDir]]};
    return {ok:false};
  }};
  const service = options && createThoughtRuntime({exoHome:home,hosts:new Map(),group,...options});
  let runtime;
  const server = createServer(async (req, res) => {
    const send = value => res.end(JSON.stringify(value));
    if (req.url === "/health") return send({ ok:true, ...runtime });
    let raw = "";
    req.setEncoding("utf8");
    for await (const part of req) raw += part;
    const body = JSON.parse(raw);
    if (req.url !== "/api/exoskeleton/thought") return res.writeHead(404).end();
    if (!service && body.action==="discuss") {
      try {
        body.participants = await discussionRecipients(group, body.to, body.actor, body.sessionId);
        delete body.to;
      } catch (error) {
        res.statusCode = error.httpStatus || 400;
        return send({ok:false,error:error.message,candidates:error.candidates});
      }
    }
    writes.push(body);
    if (service) {
      const result = await invokeThought(service,body);
      res.statusCode = result.httpStatus || 200;
      return send(result);
    }
    if (body.from === "不存在的起点") {
      res.statusCode = 409;
      return send({ ok:false, error:"找不到起点，未邀请。" });
    }
    if (body.action === "stop_sharing") {
      res.statusCode = 400;
      return send({ok:false,error:"旧服务不支持该动作。"});
    }
    send({ ok:true, topicId:"topic", postRef, latestSeq:3, state:"open", seq:3,
      topic:{ notice:"附加状态" }, floors:[{text:"很长的原文"}], entries:[{text:"原件"}] });
  });
  try {
    await listenIsolatedHttp(server);
    runtime = { pid:process.pid, origin:"http://127.0.0.1:" + server.address().port };
    let script = entry;
    if (options?.thoughtTrial) {
      // Trial discovery is relative to the script. Leave the main runtime absent.
      script = join(home, "scripts", "exo-thought.mjs");
      for (const file of ["scripts/exo-thought.mjs", ...["runtime","diagnostics","assist-local","assist-protocol"]
        .map(name=>"shells/codex/"+name+".mjs")]) {
        await mkdir(dirname(join(home,file)),{recursive:true});
        await copyFile(new URL("../"+file, import.meta.url),join(home,file));
      }
      runtime.thoughtTrial = true;
      const trial = join(home,".workbench","thought-trial");
      await mkdir(trial,{recursive:true});
      await writeFile(join(trial,"runtime.json"),JSON.stringify(runtime));
    } else await writeFile(join(home,"runtime.json"),JSON.stringify(runtime));
    const cli = (action, args, who = { CODEX_THREAD_ID:sessionId }, executable = script) => new Promise((resolve,reject) => {
      const child = spawn(process.execPath,[executable,action],{cwd:home,env:testHostEnv(home,who),windowsHide:true});
      let out="", err="";
      child.stdout.setEncoding("utf8").on("data",part=>{out+=part;});
      child.stderr.setEncoding("utf8").on("data",part=>{err+=part;});
      child.on("error",reject);
      child.on("close",code=>code ? reject(Object.assign(Error(err),{code,out})) : resolve(JSON.parse(out)));
      child.stdin.on("error",()=>{});
      child.stdin.end(JSON.stringify(args));
    });
    await work({ cli, rooms, writes, service });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    service?.close();
    await rm(home,{recursive:true,force:true,maxRetries:3});
  }
}

test("帮助先给普通讨论四步，旧动作仍可发现，团队入口也指明停共享", () =>
  fixture({}, async ({cli,writes})=>{
    const help = await cli("help",{},{}), keys = Object.keys(help);
    assert.deepEqual(keys.slice(0,5),["usage","discuss","transcript","reply","stop"]);
    assert.match(help.reply,/直接回答/);
    assert.match(help.stop,/scope.*sharing.*整个帖子/);
    assert.match(help.transcript,/tail.*budgetChars.*next/);
    assert.match(help.paging,/limit.*find.*beforeSeq/);
    assert.match(help.shared,/incomplete.*sharingStopped/);
    for (const action of ["create","rethink","return","locate"]) assert.ok(help.actions.includes(action));
    assert.deepEqual(await run("--help"),help);
    const team = await cli("help",{},{},fileURLToPath(new URL("./exo-team.mjs",import.meta.url)));
    assert.match(team.thought,/discuss.*transcript.*直接回答.*reply.*stop.*scope.*sharing/);
    assert.deepEqual(writes,[]);
  }));

test("一次开聊按人去重，只查各群成员，原话范围和真实发起会话直达议题服务", {timeout:20000}, async () => {
  const help = await run("help");
  assert.match(help.discuss,/to.*from.*stop/);
  assert.match(help.reply,/text.*transcript/);
  await fixture({"@all":[peer],"group-alpha":[peer],"group-bravo":[peer,third]},async ({cli, rooms, writes}) => {
    const direct = { hostId:"codex", sessionId:randomUUID(), label:"同事" };
    const to = ["小林","小陈",peer.id,{hostId:peer.hostId,sessionId:peerId},direct];
    const args = { from:"我想先问", question:"哪种更好？", requestId:"new-1" };
    const out = await cli("discuss",{to, ...args});
    assert.deepEqual(rooms.map(r=>r.action),["projects","history","history","history"]);
    assert.ok(rooms.slice(1).every(r=>r.participantsOnly===true && r.sessionId===sessionId));
    assert.deepEqual(writes,[{ action:"discuss", ...args, actor:"codex", sessionId, participants:[
      {kind:"existing_session",hostId:peer.hostId,participantId:peer.id,roomId:"group-alpha"},
      {kind:"existing_session",hostId:third.hostId,participantId:third.id,roomId:"group-bravo"}, direct,
    ] }]);
    assert.deepEqual(out.next,{action:"reply",postRef});
    assert.equal(out.postRef, postRef);
    assert.doesNotMatch(JSON.stringify(out),/很长的原文|附加状态|原件/);
  });
});

test("重名时一次列齐候选，按成员号直达，起点不匹配时不扩大范围或重发", {timeout:20000}, () =>
  fixture({"group-alpha":[peer,sameName]}, async ({cli, writes}) => {
    await assert.rejects(cli("discuss",{to:"小林"}), error =>
      error.message.includes(peer.id) && error.message.includes(sameName.id) && error.message.includes("小林"));
    await assert.rejects(cli("discuss",{to:"本人"}));
    await assert.rejects(cli("discuss",{to:[],from:"原问"}));
    await assert.rejects(cli("discuss",{to:peer.id,sessionId:"伪造"}));
    await assert.rejects(cli("discuss",{to:peer.id,from:""}));
    assert.equal(writes.length,0);
    await cli("discuss",{to:sameName.id});
    assert.equal(writes[0].participants[0].participantId,sameName.id);
    assert.equal(writes[0].from,undefined);
    await assert.rejects(cli("discuss",{to:peer.id,from:"不存在的起点"}),/找不到起点/);
    assert.equal(writes.length,2);
  }));

test("同一宿主有多位助手，或另一个群的名单没读到，不把第一条结果当成唯一人选",async () => {
  const groups={one:[{...peer,name:"反重力"},{...peer,name:"反重力 (2)",id:"p-2"}],two:null};
  const group={async run(input){
    if(input.action==="projects")return {ok:true,projects:Object.keys(groups).map(workspaceDir=>({workspaceDir}))};
    const roster=groups[input.workspaceDir];
    return {ok:!!roster,participantsOnly:true,participants:roster};
  }};
  const resolve=target=>discussionRecipients(group,target,"codex",sessionId);
  await assert.rejects(resolve("反重力 (2)"),/名单暂时读不到/);
  assert.equal((await resolve("p-2"))[0].participantId,"p-2");
  groups.two=[];
  await assert.rejects(resolve("反重力"),/多位同名/);
  assert.equal((await resolve("反重力 (2)"))[0].participantId,"p-2");
});

test("按原会话开聊无需群名录。直接回复、原文回看与停跟都在原帖完成", {timeout:20000}, () =>
  fixture({}, async ({cli, rooms, writes}) => {
    const target = {hostId:"antigravity",sessionId:peerId};
    await cli("discuss",{to:target});
    assert.deepEqual(writes[0].participants,[target]);
    assert.ok(writes[0].requestId);
    const ag = { ANTIGRAVITY_CONVERSATION_ID:peerId };
    const replied = await cli("reply",{text:"我的意见", requestId:"reply-1"},ag);
    assert.deepEqual(writes[1],{action:"post",actor:"antigravity",sessionId:peerId,text:"我的意见",requestId:"reply-1"});
    assert.deepEqual(replied.next,{action:"reply",postRef});
    assert.equal(replied.floors,undefined);
    assert.equal((await cli("transcript",{},ag)).entries[0].text,"原件");
    assert.deepEqual(writes[2],{action:"transcript",actor:"antigravity",sessionId:peerId,limit:40,budgetChars:6000});
    await cli("post",{postRef:"正式第8帖",text:"按帖号引用",replySeq:2},ag);
    await cli("reply",{topicId:"topic",text:"按旧编号回复"},ag);
    await cli("stop",{postRef});
    assert.deepEqual(writes.slice(3).map(w=>[w.action,w.postRef,w.topicId,w.replySeq]),[
      ["post",postRef,undefined,2],["post",undefined,"topic",undefined],["stop",postRef,undefined,undefined],
    ]);
    await assert.rejects(cli("reply",{postRef,topicId:"topic",text:"双地址"}));
    await assert.rejects(cli("reply",{postRef:"试用第 8 帖",useBootstrap:false,text:"冲突"}));
    assert.equal(writes.length,6);
    assert.deepEqual(rooms,[]);
  }));

test("只停共享不向旧服务发送整帖 stop，错误的 scope 在发送前拒绝", () =>
  fixture({},async ({cli,writes})=>{
    for (const scope of [null,"","all",false])
      await assert.rejects(cli("stop",{scope}),/scope/);
    await assert.rejects(cli("stop",{postRef,scope:"sharing",requestId:"private"}),/旧服务不支持/);
    assert.deepEqual(writes,[{action:"stop_sharing",postRef,actor:"codex",sessionId,requestId:"private"}]);
  }));

test("试用帖分段续读沿用原服务，前后翻页、同一句向前找均可直接复用结果", {timeout:20000}, () =>
  fixture({},async ({cli,service,writes})=>{
    const {topicId} = await service.run({action:"create",requestId:"start",question:"题",
      participants:[{host:"codex",sessionId,label:"来宾"}]});
    for (const text of ["最初的线索","最近的线索"]) {
      const result = await service.run({action:"post",topicId,requestId:randomUUID(),text});
      assert.equal(result.ok,true,result.error);
    }
    const first = await cli("transcript",{postRef:"试用第 1 帖",limit:1,budgetChars:4});
    assert.equal(first.next.useBootstrap,true);
    assert.equal(first.next.offsetSeq,2);
    const second = await cli("transcript",first.next);
    assert.equal(first.entries[0].text+second.entries[0].text,"最初的线索");
    const recent = await cli("transcript",{topicId,useBootstrap:true,tail:1,find:"线索"});
    assert.equal(recent.match.seq,3);
    assert.equal(recent.match.matchCount,2);
    assert.equal(recent.next.useBootstrap,true);
    assert.equal((await cli("transcript",recent.next)).entries[0].seq,2);
    const earlier = await cli("transcript",{topicId,useBootstrap:true,find:"线索",beforeSeq:recent.match.seq});
    assert.equal(earlier.match.seq,2);
    for(let index=4;index<=48;index++) {
      const post=await service.run({action:"post",topicId,requestId:randomUUID(),text:"原话 "+index});
      assert.equal(post.ok,true,post.error);
    }
    const plain=await cli("transcript",{postRef:"试用第 1 帖"});
    assert.equal(plain.hasMore,true);
    assert.equal(plain.entries.length,40);
    assert.ok(JSON.stringify(plain).indexOf('"next"')<JSON.stringify(plain).indexOf('"question"'));
    assert.equal(plain.next.throughSeq,48);
    const last=await cli("transcript",plain.next);
    assert.equal(last.hasMore,false);
    const all=await cli("transcript",{postRef:"试用第 1 帖",full:true});
    assert.deepEqual(plain.entries.concat(last.entries),all.entries);
    assert.ok(writes.every(w=>w.action==="transcript" && !Object.hasOwn(w,"useBootstrap")));
  },{thoughtTrial:true}));

test("真实议题入口按成员号邀请，双方不抄帖号接话，停止后不再带入私聊", {timeout:20000}, async () => {
  const mail = [], ag = { ANTIGRAVITY_CONVERSATION_ID:peerId };
  const q = (turnId, text) => ({id:"q"+turnId,turnId,role:"user",phase:"user",text});
  const a = (turnId, text) => ({id:"a"+turnId,turnId,role:"assistant",phase:"final_answer",text});
  const messages = [q("1","前一个话题"),a("1","前一答"),q("2","颜色怎么改？"),
    {role:"tool",text:"工具输出"},a("2","试试蓝色。"),
    {...q("3","协作转发"),origin:"collaboration"},a("3","协作回复")];
  await fixture({"group-alpha":[peer,sameName]}, async ({cli,service}) => {
    let selected;
    await assert.rejects(cli("discuss",{to:"小林",from:"颜色怎么改"}),error=>{
      assert.equal(error.code,1);
      assert.match(error.message,/小林/);
      const report = JSON.parse(error.out);
      assert.equal(report.status,409);
      assert.deepEqual(report.candidates,[peer,sameName].map(p=>({label:p.name,roomTitle:"设计组",to:p.id})));
      selected = report.candidates[0].to;
      return true;
    });
    const request = {to:selected,from:"颜色怎么改",requestId:"choose-blue"};
    await assert.rejects(cli("discuss",{...request,from:"不存在的原话"}));
    assert.equal(mail.length,0);
    const created = await cli("discuss",request);
    assert.equal(created.sharedCount,2);
    assert.equal(created.fromPreview,"颜色怎么改？");
    assert.deepEqual(created.invitedLabels,["小林"]);
    assert.equal(created.incomplete,false);
    assert.doesNotMatch(JSON.stringify(created),/前一答|试试蓝色|工具输出/);
    await service.settle(created.topicId);
    assert.equal((await cli("discuss",request)).replay,true);
    assert.equal(mail.length,1);
    assert.equal(mail[0].targetSessionId,peerId);
    assert.match(mail[0].message,/颜色怎么改？.*试试蓝色。/s);
    assert.doesNotMatch(mail[0].message,/前一个话题|前一答|工具输出|协作转发|协作回复/);
    const reply = await cli("reply",{text:"我同意，换蓝色。",replySeq:2},ag);
    assert.equal(reply.postRef,created.postRef);
    const history = await cli("transcript",{});
    assert.equal(history.question,"颜色怎么改？");
    assert.deepEqual(history.entries.map(p=>p.text),["试试蓝色。","我同意，换蓝色。"]);
    messages.push(q("4","还有字体呢？"),a("4","改大。"));
    const follow = await cli("transcript",{},ag);
    assert.deepEqual(follow.entries.slice(-2).map(p=>p.text),["还有字体呢？","改大。"]);
    let followUp;
    await assert.rejects(cli("reply",{to:"没参加",text:"这句不该出现在帖里"}),error=>{
      assert.equal(error.code,1);
      assert.match(error.message,/选一位同伴/);
      const report = JSON.parse(error.out);
      assert.equal(report.status,409);
      assert.equal(report.candidates.length,1);
      const [candidate] = report.candidates;
      assert.deepEqual(Object.keys(candidate).sort(),["label","roomTitle","to"]);
      assert.equal(candidate.label,"小林");
      assert.equal(typeof candidate.roomTitle,"string");
      assert.equal(typeof candidate.to,"string");
      followUp = candidate.to;
      return true;
    });
    const ask={to:"小林",text:"图二也改吗？",requestId:"one-more"};
    const again=await cli("reply",ask);
    await service.settle(again.topicId);
    assert.equal(again.topicId,created.topicId);
    assert.equal((await cli("reply",ask)).replay,true);
    assert.equal(mail.length,2);
    assert.match(mail[1].message,/还有字体呢？.*改大。.*图二也改吗？/s);
    assert.doesNotMatch(mail[1].message,/这句不该/);
    const close = {postRef:created.postRef,scope:"sharing",requestId:"end-sharing"};
    const shared = await cli("stop",close);
    assert.equal(shared.sharingStopped,true);
    assert.equal(shared.state,"open");
    assert.equal((await cli("stop",close)).replay,true);
    messages.push(q("5","新话题"),a("5","不再跟进。"));
    const stopped=await cli("transcript",{postRef:created.postRef},ag);
    assert.equal(stopped.entries.at(-1).text,ask.text);
    assert.deepEqual(stopped.entries.slice(0,-1),follow.entries);
    await cli("reply",{text:"仍能正常跟帖。"},ag);
    const extra = await cli("reply",{to:followUp,text:"请确认第二张图。"});
    await service.settle(extra.topicId);
    assert.equal(extra.topicId,created.topicId);
    assert.equal(mail.length,3);
    assert.equal(mail[2].targetSessionId,peerId);
    assert.match(mail[2].message,/请确认第二张图/);
    assert.doesNotMatch(mail[2].message,/新话题|不再跟进|这句不该/);
    await cli("stop",{postRef:created.postRef});
    const byPhrase=await cli("transcript",{find:"还有字体"},ag);
    assert.equal(byPhrase.match.seq,4);
    assert.equal(byPhrase.question,"颜色怎么改？");
    assert.equal((await cli("list",{find:"还有字体"},ag)).topics[0].match.seq,4);
    await assert.rejects(cli("transcript",{find:"前一个话题"},ag));
    await assert.rejects(cli("transcript",{find:"还有字体"},{CODEX_THREAD_ID:randomUUID()}));
  }, {
    readSessionHistory:async ({hostId,sessionId:sid}) => ({
      ok:hostId==="codex" && sid===sessionId,hostId,sessionId:sid,messages:[...messages],
    }),
    resolveParticipant:async ({roomId,hostId,participantId}) =>
      roomId==="group-alpha" && hostId===peer.hostId && participantId===peer.id
        ? {hostId,sessionId:peerId,label:peer.name} : undefined,
    relay:{async sendToSession(input) {
      mail.push(input);
      return {ok:true,targetHostId:input.targetHostId,targetSessionId:input.targetSessionId,deliveryId:randomUUID()};
    }},
  });
});
