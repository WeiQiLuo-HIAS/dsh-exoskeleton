import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { locateTopic } from "./thought-locator.mjs";
import { createThoughtService } from "./thought-service.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const identity = { actor: "codex", sessionId: randomUUID() };
const query = { ...identity, topicId: randomUUID() };

test("同名试用帖按原编号找回，正式列表不混入，不标已读，未获邀请的会话仍查不到", async () => {
  // Use the real list and membership implementation with two private stores.
  // Never resolve the user's runtime.json or the repository's trial runtime.
  const dir = mkdtempSync(join(tmpdir(), "exo-locate-"));
  const primary = createThoughtService({ exoHome: join(dir, "main") });
  const trial = createThoughtService({ exoHome: join(dir, "trial") });
  const calls = [];
  const connect = async options => async (path, request) => {
    calls.push({ options, path, request });
    const { actor, sessionId, ...input } = request;
    return (options?.thoughtTrial ? trial : primary).run(input, { hostId: actor, sessionId });
  };
  try {
    const input = { action: "create", title: "同名讨论", question: "不应在查询时取得的原文",
      requestId: "create", participants: [{ host: identity.actor, sessionId: identity.sessionId }] };
    const a = await primary.run(input);
    const b = await trial.run(input);
    assert.equal(a.ok && b.ok, true);
    assert.notEqual(a.topicId, b.topicId);
    const invitation = { ...identity, topicId: b.topicId };
    const found = await locateTopic(invitation, connect);
    assert.equal(found.ok, true);
    assert.deepEqual(found.unavailable, []);
    assert.equal(found.topics.length, 1);
    assert.equal(found.topics[0].title, input.title);
    assert.deepEqual(found.topics[0].read, { action: "read", topicId: b.topicId, useBootstrap: true });
    for (const omitted of [a.topicId, input.question, identity.sessionId])
      assert.equal(JSON.stringify(found).includes(omitted), false);
    assert.deepEqual(calls.map(c => c.options), [undefined, { thoughtTrial: true }]);
    for (const { path, request } of calls) {
      assert.equal(path, "/api/exoskeleton/thought");
      assert.deepEqual(request, { action: "list", ...invitation, limit: 1000 });
    }
    const owner = await trial.run({ action: "read", topicId: b.topicId });
    assert.equal(owner.participants[0].readUpToSeq, undefined);
    const outsider = await locateTopic({ ...invitation, sessionId: randomUUID() }, connect);
    assert.equal(outsider.ok, true);
    assert.deepEqual(outsider.topics, []);
    const regular = await primary.run({ action: "list" });
    assert.deepEqual(regular.topics.map(t => t.topicId), [a.topicId]);
  } finally {
    primary.close();
    trial.close();
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
});

test("旧服务忽略过滤时只返回同号简讯，两个服务均有原件则分别给出入口", async () => {
  const result = await locateTopic(query, async options => async () => ({
    ok: true, topics: [
      { topicId: "wrong", title: "旁边的讨论" },
      { id: query.topicId, title: options?.thoughtTrial ? "乙" : "甲", status: "open", body: "不应返回" },
    ],
  }));
  assert.deepEqual(result.topics.map(t => [t.title, t.state, t.read.useBootstrap]),
    [["甲", "open", false], ["乙", "open", true]]);
  assert.doesNotMatch(JSON.stringify(result), /旁边的讨论|不应返回/);
});

test("一端连接失败仍能找到另一端，两端失败不误报帖子不存在，不回显运行路径", async () => {
  const refuse = () => { throw Object.assign(Error("不应回显的本机路径"), {
    structuredContent: { reason: "identity_mismatch" },
  }); };
  const partial = await locateTopic(query, async options => options?.thoughtTrial
    ? async () => ({ ok: true, topics: [{ topicId: query.topicId, title: "旧帖" }] })
    : refuse());
  assert.equal(partial.ok, true);
  assert.equal(partial.topics[0].useBootstrap, true);
  assert.equal(partial.unavailable[0].useBootstrap, false);
  assert.equal(partial.unavailable[0].reason, "identity_mismatch");
  const failed = await locateTopic(query, refuse);
  assert.equal(failed.ok, false);
  assert.equal(failed.errorCode, "lookup_unavailable");
  assert.equal(failed.unavailable.length, 2);
  assert.doesNotMatch(JSON.stringify([failed, partial]), /不应回显的本机路径|原帖不存在/);
});

test("列表已截断时仍属未核对，缺失原身份或原题时不发起任何查询", async () => {
  const old = await locateTopic(query, async options => async () => ({
    ok: true, topics: options?.thoughtTrial ? Array(1000).fill({ topicId: "older" }) : [],
  }));
  assert.deepEqual(old.topics, []);
  assert.equal(old.unavailable.length, 1);
  assert.equal(old.unavailable[0].reason, "truncated");
  let calls = 0;
  for (const key of ["actor", "sessionId", "topicId"]) {
    await assert.rejects(locateTopic({ ...query, [key]: "" }, () => { calls++; }));
  }
  assert.equal(calls, 0);
});

test("两个服务的投递编号相撞，仅返回各自可用的入口，不替原会话选服务、读正文或回帖", async () => {
  const byLetter = { ...identity, deliveryId:"SD-duplicate" };
  const calls = [];
  const result = await locateTopic(byLetter, async options => async (path, input) => {
    calls.push({ path, input });
    return {ok:true, byDelivery:true, topics:[{
      topicId:options?.thoughtTrial ? "trial" : "main", title:"一模一样", question:"不该拿到的题干",
      actor:input.actor, sessionId:input.sessionId, deliveryId:input.deliveryId,
    }]};
  });
  assert.equal(result.ok, true);
  assert.deepEqual(result.topics.map(t=>t.read),[
    {action:"read",topicId:"main",useBootstrap:false},
    {action:"read",topicId:"trial",useBootstrap:true},
  ]);
  assert.equal(calls.length,2);
  for (const {path,input} of calls) {
    assert.equal(path,"/api/exoskeleton/thought");
    assert.deepEqual(input,{action:"locate",...byLetter});
  }
  assert.doesNotMatch(JSON.stringify(result),/不该拿到的题干|SD-duplicate/);
  assert.equal(JSON.stringify(result).includes(identity.sessionId),false);
});

test("旧服务返回唯一同名帖也不能当作已按投递号匹配，服务拒绝或返回多条都保留未确认",async()=>{
  const byLetter={...identity,deliveryId:"SD-unknown"};
  const other={topicId:"wrong",title:"同名旧帖"};
  const result=await locateTopic(byLetter,async options=>async()=>{
    if(options?.thoughtTrial)throw Object.assign(Error(),{structuredContent:{reason:"rejected"}});
    return {ok:true,topics:[other]};
  });
  assert.equal(result.ok,false);
  assert.equal(result.errorCode,"lookup_unavailable");
  assert.deepEqual(result.topics,[]);
  assert.deepEqual(result.unavailable.map(s=>s.reason),["unsupported","rejected"]);
  const mixed=await locateTopic(byLetter,async options=>async()=>({
    ok:true,byDelivery:true,topics:options?.thoughtTrial?[other,other]:[],
  }));
  assert.equal(mixed.ok,true);
  assert.deepEqual(mixed.topics,[]);
  assert.deepEqual(mixed.unavailable.map(s=>s.reason),["unavailable"]);
  assert.doesNotMatch(JSON.stringify([result,mixed]),/wrong|同名旧帖/);
  let calls=0;
  for(const args of [{...byLetter,topicId:query.topicId},{...byLetter,deliveryId:" "},identity])
    await assert.rejects(locateTopic(args,()=>{calls++;}));
  assert.equal(calls,0);
});

test("正式和试用各有第 1 帖。只问原服务，旧试用离线也绝不改查正式同号帖",async()=>{
  const home=mkdtempSync(join(tmpdir(),"thought-post-locate-"));
  const calls=[];
  const services=[false,true].map(thoughtTrial=>createThoughtService({
    exoHome:join(home,thoughtTrial?"trial":"main"),thoughtTrial,
  }));
  let offline=false;
  const connect=async options=>{
    const trial=!!options?.thoughtTrial;
    calls.push(trial);
    if(trial&&offline)throw Object.assign(Error(),{structuredContent:{reason:"missing_runtime"}});
    return async (path,request)=>{
      const {actor,sessionId,...args}=request;
      assert.equal(path,"/api/exoskeleton/thought");
      assert.equal(args.action,"locate");
      return services[Number(trial)].run(args,{hostId:actor,sessionId});
    };
  };
  try {
    const args={action:"create",requestId:"same",question:"题干可能就是标题",anonymous:true,
      participants:[{hostId:identity.actor,sessionId:identity.sessionId}]};
    const [a,b]=await Promise.all(services.map(s=>s.run(args)));
    assert.equal(a.ok&&b.ok,true);
    assert.notEqual(a.topicId,b.topicId);
    const formal={...identity,postRef:"正式第 1 帖"};
    const trial={...identity,postRef:"试用第1帖"};
    const found=await locateTopic(trial,connect);
    assert.deepEqual(found.topics.map(t=>t.read),[{action:"read",topicId:b.topicId,useBootstrap:true}]);
    assert.equal(found.topics[0].postRef,"试用第 1 帖");
    assert.doesNotMatch(JSON.stringify(found),/题干|标题|cover|attachment|postedBy/);
    const main=await locateTopic(formal,connect);
    assert.deepEqual(main.topics.map(t=>t.read),[{action:"read",topicId:a.topicId,useBootstrap:false}]);
    assert.deepEqual((await locateTopic({...formal,sessionId:randomUUID()},connect)).topics,[]);
    assert.deepEqual((await locateTopic({...formal,postRef:"正式第 2 帖"},connect)).topics,[]);
    offline=true;
    const failed=await locateTopic(trial,connect);
    assert.equal(failed.ok,false);
    assert.deepEqual(failed.topics,[]);
    assert.deepEqual(failed.unavailable.map(t=>t.reason),["missing_runtime"]);
    assert.doesNotMatch(failed.error,/两处|正式/);
    assert.deepEqual(calls,[true,false,false,false,true]);
  } finally {
    for(const service of services)service.close();
    rmSync(home,{recursive:true,force:true,maxRetries:3});
  }
});

test("没有完整的服务和帖号不查询。旧版列表、错误帖号、多个匹配都不能作为回执",async()=>{
  const postRef="正式第 12 帖";
  const byPost={...identity,postRef};
  let calls=0;
  const wrong={topicId:"wrong",title:"错误题目"};
  for(const args of [
    {...byPost,actor:""},{...byPost,sessionId:""},{...byPost,deliveryId:"SD-12"},{...byPost,topicId:query.topicId},
    ...[12,"12","第 12 帖","正式第 12 楼","试用第 012 帖","正式第 12 帖和试用第 12 帖","正式第 9007199254740992 帖"]
      .map(postRef=>({...identity,postRef})),
  ])await assert.rejects(locateTopic(args,()=>{calls++;}));
  assert.equal(calls,0);
  for(const override of [
    {byPost:undefined},{postRef:undefined},{postRef:"试用第 12 帖"},{postRef:"正式第 13 帖"},
    {topics:[wrong,wrong]},
  ]) {
    const answer=await locateTopic(byPost,async()=>async()=>{
      calls++;
      return {ok:true,byPost:true,postRef,topics:[wrong],...override};
    });
    assert.equal(answer.ok,false);
    assert.deepEqual(answer.topics,[]);
    assert.doesNotMatch(JSON.stringify(answer),/错误题目|wrong/);
  }
  assert.equal(calls,5);
});
