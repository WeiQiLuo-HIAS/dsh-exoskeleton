import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import { listenIsolatedHttp } from "../daemon/isolated-http.mjs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keyOf } from "../daemon/project-room-feed.mjs";
import { isAllowedE2eeInnerPath } from "../daemon/remote-tunnel.mjs";
import { createThoughtParticipantResolver, thoughtPath } from "../daemon/thought-routes.mjs";
import { createThoughtService } from "../daemon/thought-service.mjs";
import { createHttpWebServerAdapter } from "../daemon/server-helpers.mjs";
import { createOrganDispatcher, mountOrganCallRoute } from "../daemon/server-organ-dispatcher.mjs";
import { startThoughtTrial } from "./exo-thought-trial.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const roomId="group-0000test";
const person=hostId=>{
  const sid=randomUUID();
  return {hostId,sid,id:keyOf(hostId,sid),name:"同名",status:"active"};
};
const actor=m=>({actor:m.hostId,sessionId:m.sid});
const seat=({hostId,id})=>({kind:"existing_session",hostId,participantId:id});

async function fixture(work) {
  const dir=await mkdtemp(join(tmpdir(),"thought-real-routes-"));
  const rosterHome=join(dir,"separate-membership-store");
  const groupsFile=join(rosterHome,"tape","rooms-registry.json");
  await mkdir(join(rosterHome,"tape"),{recursive:true});
  const first=person("codex"), second=person("antigravity"), third=person("antigravity");
  const save=members=>writeFile(groupsFile,JSON.stringify({customGroups:[{id:roomId,members}]}));
  await save([first,second,third]);
  const opts={dir,roomId,rosterHome,hosts:new Map()};
  let trial;
  async function open() {
    trial=await startThoughtTrial(opts);
    return trial;
  }
  async function call(action,fields={},who=first,extraHeaders={}) {
    const result=await fetch(trial.origin+thoughtPath,{method:"POST",
      headers:{"Content-Type":"application/json",...extraHeaders},
      body:JSON.stringify({action,...fields,...(who&&actor(who))})});
    return {code:result.status,...await result.json()};
  }
  try {
    await work({dir,first,second,third,trial:await open(),open,call,save,groupsFile});
  } finally {
    await trial?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
}

test("正式群页、回环健康、手机路径、原帖接力与重启回查共用生产入口",()=>fixture(async({
  dir,trial,first,second,third,open,call,groupsFile,
})=>{
  const snapshot=await readFile(groupsFile,"utf8");
  const base=trial.origin;
  assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(new URL(base).port,"18956");
  assert.ok(Number(new URL(base).port)>=49152,"use a disposable port supported by Fetch");
  const health=await (await fetch(base+"/health")).json();
  assert.equal(health.thoughtTrial,true);
  assert.equal(health.origin,base);
  assert.equal(health.shutdown,undefined);
  assert.equal((await fetch(base+"/trial/stop",{method:"POST"})).status,403);
  await assert.rejects(startThoughtTrial({dir,hosts:new Map()}),/已在运行/);
  const page=await fetch(base+"/rooms");
  assert.equal(page.status,200);
  assert.match(await page.text(),/thoughtPanel/);
  assert.ok(isAllowedE2eeInnerPath(thoughtPath));
  assert.equal((await call("list",{},first,{origin:base})).code,403);
  assert.equal((await call("list",{},first,{"x-exo-via":"remote-e2ee"})).code,403);
  assert.equal((await call("list",{},null,{"x-exo-via":"remote-e2ee"})).code,200);
  const question="仅在临时目录做本地讨论";
  const create={question,requestId:randomUUID(),origin:{roomId},participants:[seat(second)],reporterSeat:second.id};
  const created=await call("create",create);
  assert.equal(created.code,200,created.error);
  const {topicId}=created;
  assert.ok(topicId);
  assert.equal(JSON.stringify(created).includes(second.sid),false);
  assert.equal((await call("read",{topicId},third)).code,404);
  const received=await call("read",{topicId},second);
  assert.equal(received.floors[0].text,question);
  const post={topicId,text:"我在原题跟帖",replySeq:1,requestId:randomUUID()};
  assert.equal((await call("post",post,second)).seq,2);
  assert.equal((await call("conclude",{topicId,summary:"已核对原题",readUpToSeq:2,requestId:randomUUID()},second)).state,"concluded");
  assert.equal((await call("return",{topicId,requestId:randomUUID()})).ok,false);
  assert.equal((await fetch(base+"/api/exoskeleton/sessions/send",{method:"POST"})).status,404);
  assert.equal(await readFile(groupsFile,"utf8"),snapshot);
  await trial.close();
  await assert.rejects(readFile(join(dir,"runtime.json")),{code:"ENOENT"});
  await open();
  assert.equal((await call("check",{requestId:post.requestId},second)).seq,2);
  assert.equal((await call("read",{topicId})).conclusion.summary,"已核对原题");
  const journal=await readFile(join(dir,"actions.jsonl"),"utf8");
  assert.ok(journal.split("\n").filter(Boolean).map(s=>JSON.parse(s)).some(r=>r.seq===2&&r.host==="antigravity"));
  for(const value of [first.sid,second.sid,question,post.text])assert.equal(journal.includes(value),false);
}));

test("成员从同一群验证，重名、错群、过期地址与退出后都不会改投他人",()=>fixture(async({
  first,second,third,save,call,
})=>{
  const draft={question:"只邀请这一位",origin:{roomId},participants:[seat(second)]};
  const create=(change={},caller=first)=>call("create",{...draft,...change,requestId:randomUUID()},caller);
  // A roster conflict must not look like a missing API to older phones.
  function changed(result) {
    assert.equal(result.code,409);
    assert.equal(result.errorCode,"member_not_found");
  }
  changed(await create({origin:{roomId:"group-another"}}));
  changed(await create({participants:[{...seat(second),hostId:"codex"}]}));
  changed(await create({},person("codex")));
  const created=await create();
  assert.equal(created.code,200,created.error);
  const topicId=created.topicId;
  for(const old of [{...second,status:"kicked"},{...second,status:"left"},{...second,sid:third.sid}]){
    await save([first,old,third]);
    changed(await create());
    assert.equal((await call("read",{topicId},second)).code,404);
    changed(await call("invite",{topicId,participants:[seat(second)],requestId:randomUUID()}));
  }
}));

test("正式项目或总群按公开成员和实时目录交集选人，不按名字、会话尾号或展示顺序",async()=>{
  const a=person("codex"), b=person("antigravity"), c=person("antigravity");
  const roster=[a,b].map(({id,name,hostId})=>({id,name,hostId}));
  const resolver=createThoughtParticipantResolver({
    group:{run:async input=>input.participantsOnly&&input.workspaceDir==="@all"?{ok:true,participants:roster}:{ok:false}},
    relay:{listAllSessions:async()=>({sessions:[c,b].map(m=>({sessionId:m.sid,hostId:m.hostId}))})},
  });
  const query={roomId:"@all",hostId:b.hostId,callerKey:a.hostId+":"+a.sid,participantId:b.id};
  assert.equal((await resolver(query)).sessionId,b.sid);
  assert.equal(await resolver({...query,participantId:c.id}),undefined);
  roster.pop();
  assert.equal(await resolver(query),undefined);
});

test("备用器官按宿主会话隔离，嵌套参数、浏览器与无身份入口不能读取别人的议题",async()=>{
  const dir=await mkdtemp(join(tmpdir(),"thought-organ-"));
  const web=createHttpWebServerAdapter(), server=createServer(web.dispatch);
  const service=createThoughtService({exoHome:dir});
  const route=mountOrganCallRoute(web,createOrganDispatcher({organsRegistry:{},thoughts:service}));
  try {
    await listenIsolatedHttp(server);
    const origin="http://127.0.0.1:"+server.address().port;
    async function call(action,who={},args={},headers={}) {
      const response=await fetch(origin+"/api/exoskeleton/organ/call",{
        method:"POST",headers:{"Content-Type":"application/json",...headers},
        body:JSON.stringify({organId:"thought",action,...who,args}),
      });
      return {code:response.status,...await response.json()};
    }
    const a=actor(person("codex")), b=actor(person("antigravity"));
    assert.equal((await call("help")).code,200);
    const created=await call("create",a,{question:"只有第一位能看",requestId:randomUUID()});
    assert.equal(created.code,200,created.error);
    assert.equal((await call("list",a)).data.topics.length,1);
    assert.equal((await call("list",b,a)).data.topics.length,0);
    assert.equal((await call("read",b,{...a,topicId:created.data.topicId})).code,404);
    for(const who of [{},{actor:"codex"},{sessionId:a.sessionId},{...a,actor:"mcp-http"}]) {
      assert.equal((await call("list",who,a)).code,403);
      assert.equal((await call("create",who,{question:"未授权",requestId:randomUUID()})).code,403);
    }
    assert.equal((await call("list",a,{},{origin})).code,403);
    assert.equal((await call("list",a,{},{"x-exo-via":"remote-e2ee"})).code,403);
    assert.equal((await call("list",a)).data.topics.length,1);
  } finally {
    route.dispose();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    service.close();
    await rm(dir,{recursive:true,force:true,maxRetries:3});
  }
});
