import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliveryReceipt, invitedTopicId } from "./thought-invitation.mjs";
import { storeRoomAttachmentBuffer } from "./project-room.mjs";
import { createThoughtRuntime, invokeThought } from "./thought-routes.mjs";
import { topicStore } from "./thought-store.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const creator = { hostId:"codex", sessionId:"creator-private" };
const peer = { hostId:"antigravity", sessionId:"recipient-private" };
const addr = ({hostId,sessionId})=>hostId+":"+sessionId;
const roomId = "group-private";
const member = { kind:"existing_session", hostId:peer.hostId, participantId:"member-private" };
const question = { action:"create", title:"同名讨论", anonymous:true, origin:{roomId},
  participants:[member], question:"只在打开时读取的正文", autoRun:true };
const ok = async promise=>{
  const data=await promise;
  assert.equal(data.ok,true,data.error);
  return data;
};
function fromText(message) {
  const refs=[...message.matchAll(/「((?:正式|试用)第 [1-9]\d* 帖)」/gu)];
  assert.equal(refs.length,1);
  return refs[0][1];
}

test("投递编号与同名写入请求分开。旧邀请不被另一帖覆盖，回滚也不会留下索引",()=>{
  const home=mkdtempSync(join(tmpdir(),"thought-receipt-"));
  const store=topicStore(home);
  const key=addr(peer), id="SD-same", first="topic-one", second="topic-two";
  const save=(topicId,request)=>store.transact(topicId,()=>({topic:{id:topicId}}),request);
  try {
    assert.equal(deliveryReceipt("human",id,first),undefined);
    assert.equal(deliveryReceipt(key,undefined,first),undefined);
    save(second,{author:key,key:id,digest:"user-request"});
    assert.equal(invitedTopicId(store,key,id),undefined);
    save(first,deliveryReceipt(key,id,first));
    assert.equal(save(first,deliveryReceipt(key,id,first)).replay,true);
    assert.throws(()=>save(second,deliveryReceipt(key,id,second)),{errorCode:"request_conflict"});
    assert.throws(()=>store.transact(second,()=>{throw Error("中断");},deliveryReceipt(key,"SD-other",second)),/中断/);
    assert.equal(invitedTopicId(store,key,"SD-other"),undefined);
    assert.equal(invitedTopicId(store,key,id),first);
    assert.equal(store.receipt(key,id).topic,second);
    assert.equal(invitedTopicId(store,addr(creator),id),undefined);
    assert.equal(invitedTopicId(store,"codex:"+peer.sessionId,id),undefined);
  } finally {
    store.close();
    rmSync(home,{recursive:true,force:true,maxRetries:3});
  }
});

// The production routes, service, actor projection and SQLite transaction
// are exercised together. Neither a running daemon nor a model is used.
function fixture(work,{thoughtTrial=false}={}) {
  return async()=>{
    const exoHome=mkdtempSync(join(tmpdir(),"thought-invite-"));
    const letters=[];
    let active=true;
    const relay={ async sendToSession(args) {
      const deliveryId="SD-test-"+(letters.length+1);
      letters.push({...args,deliveryId});
      return {ok:true,delivery:{deliveryId,targetHostId:args.targetHostId,
        targetSessionId:args.targetSessionId,deliveryStatus:"queued_for_hook_inject"}};
    }};
    const open=()=>createThoughtRuntime({exoHome,thoughtTrial,hosts:new Map(),relay,
      resolveParticipant:async info=>active&&info.roomId===roomId&&info.participantId===member.participantId
        ? {...peer,label:"真实名字"} : undefined});
    let service=open();
    const run=(args,who=creator)=>invokeThought(service,args,who);
    const send=async (requestId,overrides={},who=creator)=>{
      const result=await ok(run({...question,...overrides,requestId},who));
      await service.settle(result.topicId);
      return result.topicId;
    };
    const locate=async (deliveryId,who=peer)=>{
      const result=await ok(run({action:"locate",deliveryId},who));
      assert.equal(result.byDelivery,true);
      assert.doesNotMatch(JSON.stringify(result),/正文|真实名字|member-private|group-private|recipient-private|creator-private/);
      return result.topics.map(t=>t.topicId);
    };
    try {
      await work({run,send,locate,letters,relay,exoHome,leave:()=>{active=false;},
        restart:()=>{service.close();service=open();}});
    } finally {
      service.close();
      rmSync(exoHome,{recursive:true,force:true,maxRetries:3});
    }
  };
}

test("两道同名匿名题用各自的邀请找回。重开后仍能定位列表以外的旧题，不读正文，退群后不可查",
  fixture(async({run,send,locate,letters,exoHome,restart,leave})=>{
    const first=await send("first"), second=await send("second");
    assert.notEqual(first,second);
    assert.equal(letters.length,2);
    const [a,b]=letters;
    assert.notEqual(fromText(a.message),fromText(b.message));
    for(const message of [a.message,b.message]) {
      for(const forbidden of [first,second,a.deliveryId,b.deliveryId,question.title,question.question,"真实名字","member-private","creator-private"])
        assert.equal(message.includes(forbidden),false);
    }
    for(let i=0;i<101;i++)
      await ok(run({...question,requestId:"later-"+i,autoRun:false,participants:[peer]}));
    restart();
    const normal=await ok(run({action:"list"},peer));
    assert.equal(normal.topics.length,100);
    assert.equal(normal.topics.some(t=>t.topicId===first),false);
    assert.deepEqual(await locate(a.deliveryId),[first]);
    assert.deepEqual(await locate(b.deliveryId),[second]);
    const byPost={action:"locate",postRef:fromText(a.message)};
    assert.deepEqual((await ok(run(byPost,peer))).topics.map(t=>t.topicId),[first]);
    assert.equal((await run(byPost,{})).ok,false);
    assert.equal((await run({...byPost,deliveryId:b.deliveryId},peer)).ok,false);
    assert.equal((await run({...byPost,topicId:second},peer)).ok,false);
    assert.deepEqual(await locate(a.deliveryId,creator),[]);
    assert.deepEqual(await locate("SD-unrelated"),[]);
    const store=topicStore(exoHome);
    try { assert.equal(store.read(first).seats[0].seen,undefined); }
    finally { store.close(); }
    const detail=await ok(run({action:"read",topicId:first},peer));
    assert.equal(detail.floors[0].text,question.question);
    assert.equal(JSON.stringify(detail).includes(a.deliveryId),false);
    assert.equal(detail.participants[0].invitation,"queued");
    leave();
    assert.deepEqual(await locate(a.deliveryId),[]);
    assert.deepEqual((await ok(run(byPost,peer))).topics,[]);
    assert.equal(letters.length,2);
  }));

test("试用服务的模拟来信保留试用标识，正式同号帖不能在试用服务冒领",
  fixture(async({run,send,letters,restart})=>{
    const topicId=await send("trial");
    const postRef=fromText(letters[0].message);
    assert.equal(postRef,"试用第 1 帖");
    restart();
    const find=async ref=>(await ok(run({action:"locate",postRef:ref},peer))).topics.map(t=>t.topicId);
    assert.deepEqual(await find(postRef),[topicId]);
    assert.deepEqual(await find("正式第 1 帖"),[]);
    assert.deepEqual(await find("第 1 帖"),[]);
    assert.equal(letters.length,1);
  },{thoughtTrial:true}));

test("机主从工作台送回原会话的结论，只有实际收件方能按回信找回，邀请依然有效",
  fixture(async({run,send,locate,letters,restart})=>{
    const topicId=await send("first");
    await ok(run({action:"conclude",topicId,requestId:"manual",summary:"简短结论",readUpToSeq:1}));
    const sendBack={action:"return",topicId,requestId:"return"};
    await ok(run(sendBack,{}));
    restart();
    assert.equal((await ok(run(sendBack,{}))).replay,true);
    assert.equal(letters.length,2);
    const [invitation,returned]=letters;
    assert.equal(returned.targetSessionId,creator.sessionId);
    const postRef=fromText(returned.message);
    assert.equal(postRef,fromText(invitation.message));
    assert.match(returned.message,/简短结论$/);
    assert.doesNotMatch(returned.message,/同名讨论|正文|SD-test-|creator-private|recipient-private/);
    assert.deepEqual((await ok(run({action:"locate",postRef},creator))).topics.map(t=>t.topicId),[topicId]);
    assert.deepEqual(await locate(returned.deliveryId,creator),[topicId]);
    assert.deepEqual(await locate(returned.deliveryId,peer),[]);
    assert.deepEqual(await locate(invitation.deliveryId,peer),[topicId]);
    assert.equal(letters.length,2);
  }));

test("原 Codex 会话只收中文正文。两道同题同文件名的匿名邀请能在回执前和重启后分别找回原图",
  fixture(async({run,send,letters,relay,exoHome,restart})=>{
    const images=[
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=",
    ].map(data=>{
      const result=storeRoomAttachmentBuffer({exoHome,buf:Buffer.from(data,"base64"),name:"私密图.png",ext:".png"});
      assert.equal(result.ok,true,result.error);
      const {name,url,sha256}=result.attachment;
      return {name,url,sha256};
    });
    const recipient=creator, ids=[], early=[];
    const locate=(message,who=recipient)=>run({action:"locate",postRef:fromText(message)},who);
    const deliver=relay.sendToSession;
    relay.sendToSession=async args=>{
      early.push(await locate(args.message));
      return deliver(args);
    };
    for(const image of images)ids.push(await send("image-"+ids.length,{
      participants:[recipient],title:undefined,attachments:[image],
    },peer));
    assert.notEqual(images[0].sha256,images[1].sha256);
    assert.deepEqual(early.map(r=>r.topics?.[0]?.topicId),ids);
    assert.equal(letters.length,2);
    assert.notEqual(fromText(letters[0].message),fromText(letters[1].message));
    restart();
    for(const i of [1,0]) {
      const {message,targetHostId}=letters[i];
      assert.equal(targetHostId,"codex");
      assert.doesNotMatch(message,/[a-z]|正文|私密图|真实名字/iu);
      const match=await ok(locate(message));
      assert.equal(match.byPost,true);
      assert.equal(match.postRef,fromText(message));
      assert.deepEqual(match.topics.map(t=>t.topicId),[ids[i]]);
      assert.doesNotMatch(JSON.stringify(match),/正文|私密图|cover|attachment|sha256|creator-private|recipient-private/);
      for(const wrong of [{...recipient,sessionId:"other"},{...recipient,hostId:"antigravity"}])
        assert.deepEqual((await ok(locate(message,wrong))).topics,[]);
      const detail=await ok(run({action:"read",topicId:ids[i]},recipient));
      assert.equal(detail.floors[0].attachments[0].sha256,images[i].sha256);
    }
    assert.equal(letters.length,2);
  }));

test("邀请确认晚于暂停。按来信或回执仍能找回，暂停不被撤销，不自动再叫一次",
  fixture(async({run,letters,relay,restart,leave})=>{
    const sent=Promise.withResolvers(),allow=Promise.withResolvers();
    const deliver=relay.sendToSession;
    relay.sendToSession=async args=>{
      const result=await deliver(args);
      sent.resolve(args.message);
      await allow.promise;
      return result;
    };
    const {topicId}=await ok(run({...question,title:undefined,requestId:"late"}));
    const postRef=fromText(await sent.promise);
    const locate=async args=>(await ok(run({action:"locate",...args},peer))).topics;
    assert.equal((await locate({postRef}))[0].topicId,topicId);
    const deliveryId=letters[0].deliveryId;
    assert.deepEqual(await locate({deliveryId}),[]);
    const paused=await ok(run({action:"pause",topicId,requestId:"pause"}));
    assert.equal(paused.topic.state,"paused");
    allow.resolve();
    await new Promise(resolve=>setImmediate(resolve));
    restart();
    for(const addr of [{postRef},{deliveryId}]) {
      const found=await locate(addr);
      assert.equal(found[0].topicId,topicId);
      assert.equal(found[0].state,"paused");
      assert.doesNotMatch(JSON.stringify(found),/正文|creator-private|member-private/);
    }
    const check=await ok(run({action:"read",topicId}));
    assert.equal(check.topic.calls,1);
    assert.equal(check.topic.rounds,1);
    assert.equal(check.topic.state,"paused");
    assert.equal(letters.length,1);
    leave();
    assert.deepEqual(await locate({deliveryId}),[]);
    assert.deepEqual(await locate({postRef}),[]);
  }));

test("邀请尚未确认或实际收件人与原定不符，不建立错误的投递索引",
  fixture(async({send,locate,relay})=>{
    for(const delivery of [
      {deliveryId:"SD-failed",deliveryStatus:"failed"},
      {deliveryId:"SD-unconfirmed",deliveryStatus:"unconfirmed"},
      {deliveryId:"SD-another",targetSessionId:"other"},
    ]) {
      relay.sendToSession=async()=>({ok:true,targetHostId:peer.hostId,targetSessionId:peer.sessionId,...delivery});
      await send("attempt-"+delivery.deliveryId);
      assert.deepEqual(await locate(delivery.deliveryId),[]);
    }
  }));
