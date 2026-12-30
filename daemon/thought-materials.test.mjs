import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storeRoomAttachmentBuffer } from "./project-room.mjs";
import { createThoughtRuntime, invokeThought } from "./thought-routes.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const pictures = [
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9xkAAAAASUVORK5CYII=",
].map(s => Buffer.from(s,"base64"));
const original = { hostId:"codex", sessionId:"original-session" };
const visitor = { hostId:"antigravity", sessionId:"other-session" };
const roomId = "group-personal", messageId = "room-original";
const region = { x:0.125, y:0.25, width:0.5, height:0.375 };
const first = { host:"A", model:"alpha", effort:"low" };
const second = { host:"B", model:"beta", effort:"low" };
const ref = ({ url, name, sha256 }) => ({ url, name, sha256 });
const open = { action:"create", requestId:"create", question:"请独立核对这张图。", participants:[first] };
const ok = async request => {
  const result = await request;
  assert.equal(result.ok,true,result.error);
  return result;
};

// Real uploads, local storage, access checks and round dispatch. The only
// stand-ins are the room's original response and the two native applications.
function fixture(work) {
  return async () => {
    const exoHome = mkdtempSync(join(tmpdir(),"thought-materials-"));
    const calls = [], lookups = [];
    function upload(name,ext,buf) {
      const result = storeRoomAttachmentBuffer({exoHome,name,ext,buf});
      assert.equal(result.ok,true,result.error);
      return result.attachment;
    }
    const images = pictures.map(buf=>upload("compare_final.png",".png",buf));
    const room = {id:messageId,attachments:images.map(ref)};
    const group = {async run(request) {
      lookups.push(request);
      return request.workspaceDir===roomId && request.messageId===messageId &&
          request.actor===original.hostId && request.sessionId===original.sessionId
        ? {ok:true,messages:[room]} : {ok:false,status:403};
    }};
    const hosts = new Map([first,second].map(({host,model,effort})=>[host,{
      capabilities:async()=>({images:host==="A",tools:host==="B"}),
      async ask(request) {
        calls.push({...request,host});
        return {model,effort,text:host+" 的回答 "+calls.length,
          receivedImageHashes:request.images?.map(i=>i.sha256)};
      },
    }]));
    const service = createThoughtRuntime({exoHome,group,hosts,capacity:()=>1});
    const run = (args,who=original)=>invokeThought(service,args,who);
    const read = async topicId => {
      await service.settle(topicId);
      return ok(run({action:"read",topicId}));
    };
    try { await work({run,read,hosts,images,room,lookups,calls,upload}); }
    finally { service.close();rmSync(exoHome,{recursive:true,force:true,maxRetries:3}); }
  };
}

test("两张同名图只选第二张。旧版短摘要与完整摘要都对应群内第二张，圈选位置随原图交给复核者",
  fixture(async ({run,read,images,room,lookups,calls})=>{
    const source = images[1], short = source.sha256.slice(0,24);
    const selected = {...ref(source),messageId,index:1,region,anchorId:"selected-area"};
    room.attachments[1].sha256 = short;
    const args = {...open,origin:{roomId,messageId},anonymous:true,participants:[first,visitor],
      attachments:[selected]};
    const {topicId,floors} = await ok(run(args));
    const [frozen] = floors[0].attachments;
    assert.equal(frozen.sha256,source.sha256);
    assert.equal(frozen.versionId,source.sha256);
    assert.equal(frozen.sourceIndex,1);
    assert.equal(frozen.sourceMessageId,messageId);
    assert.equal(frozen.anchorId,selected.anchorId);
    assert.equal(frozen.path,undefined);
    assert.deepEqual(lookups,[{action:"history",workspaceDir:roomId,messageId,
      actor:original.hostId,sessionId:original.sessionId}]);
    const peer = await ok(run({action:"read",topicId},visitor));
    assert.doesNotMatch(JSON.stringify(peer),/room-original|selected-area|original-session|group-personal/);
    assert.equal(peer.floors[0].attachments[0].versionId,source.sha256);
    room.attachments[1].sha256 = source.sha256;
    const old = await ok(run({...args,requestId:"old",attachments:[{...selected,sha256:short}]}));
    assert.equal(old.floors[0].attachments[0].versionId,source.sha256);

    const {preview} = await ok(run({action:"preview",topicId}));
    assert.equal(calls.length,0);
    const request = {action:"rethink",topicId,reviewRef:preview.reviewRef,requestId:"send"};
    await ok(run(request));
    const result = await read(topicId);
    assert.equal(calls.length,1);
    assert.equal(calls[0].images.length,1);
    assert.deepEqual(calls[0].images[0].data,pictures[1]);
    assert.match(calls[0].question,/12\.5%.*25%.*50%.*37\.5%/);
    assert.doesNotMatch(calls[0].question,/room-original|selected-area|original-session|group-personal/);
    const review = result.floors.at(-1).review;
    for(const list of [preview.materials,review.materials]) {
      assert.equal(list.length,1);
      assert.equal(list[0].sourceIndex,1);
      assert.equal(list[0].index,0);
      assert.equal(list[0].versionId,source.sha256);
      assert.deepEqual(list[0].region,region);
    }
    assert.equal(review.materials[0].state,"sent");
  }));

test("无权看原群、同名图错版、文件路径和越界圈选都不能借另一个附件顶替，也不占请求号",
  fixture(async ({run,images,room,calls})=>{
    const [a,b] = images;
    const pick = {...ref(b),messageId,index:1};
    const create = (item,who)=>run({...open,origin:{roomId,messageId},attachments:[item]},who);
    assert.equal((await create(pick,visitor)).ok,false);
    room.attachments.pop();
    assert.equal((await create(pick)).errorCode,"source_mismatch");
    room.attachments.push({...ref(b),versionId:b.sha256});
    for (const extra of [{sha256:a.sha256},{sha256:a.sha256.slice(0,24)},{versionId:a.sha256}])
      assert.equal((await create({...pick,...extra})).errorCode,"material_changed");
    for (const item of [{path:a.path},{url:a.path},{url:"https://example.invalid/test.png"}])
      assert.equal((await create(item)).errorCode,"attachments_unsupported");
    for (const wrong of [{...region,x:-0.1},{...region,width:0},{...region,y:0.9}])
      assert.equal((await create({...pick,region:wrong})).errorCode,"invalid_region");
    assert.equal((await ok(run({action:"check",requestId:open.requestId}))).recorded,false);
    await ok(create(pick));
    assert.equal(calls.length,0);
  }));

test("预览后原文件被换掉，按版本核对失败，不向助手派发错误原图",
  fixture(async ({run,read,images,calls})=>{
    const {topicId} = await ok(run({...open,attachments:[ref(images[0])]}));
    const {preview} = await ok(run({action:"preview",topicId}));
    writeFileSync(images[0].path,pictures[1]);
    const result = await run({topicId,action:"rethink",reviewRef:preview.reviewRef,requestId:"send"});
    const after = await read(topicId);
    if (result.ok) {
      assert.equal(after.participants[0].state,"failed");
      assert.equal(after.participants[0].review.materials[0].state,"failed");
      assert.match(after.participants[0].notice,/版本|材料/);
    } else assert.equal(result.errorCode,"material_changed");
    assert.equal(after.latestSeq,1);
    assert.equal(after.topic.calls,0);
    assert.equal(calls.length,0);
  }));

test("看图能力、工具能力与每一项实际交出的材料分开记录。缺第二张回执不算已送入",
  fixture(async ({run,read,hosts,images,upload,calls})=>{
    const note = upload("注释.txt",".txt",Buffer.from("这份图的原话"));
    const pdf = upload("历史.pdf",".pdf",Buffer.from("%PDF-1.7\n旧文件内容"));
    const request = {...open,participants:[first,second],attachments:[images[0],note,images[1],pdf].map(ref)};
    const {topicId} = await ok(run(request));
    const {preview} = await ok(run({topicId,action:"preview"}));
    assert.deepEqual(preview.seats.map(s=>[s.images,s.tools]),[[true,false],[false,true]]);
    const vision = hosts.get("A"), ask = vision.ask;
    vision.ask = async input=>{
      const answer = await ask(input);
      answer.receivedImageHashes.pop();
      return answer;
    };
    await ok(run({topicId,action:"rethink",requestId:"send",reviewRef:preview.reviewRef}));
    const result = await read(topicId);
    assert.deepEqual(calls[0].images.map(img=>img.sha256),images.map(img=>img.sha256));
    assert.equal(calls[1].images,undefined);
    for (const {question} of calls) {
      assert.match(question,/这份图的原话/);
      assert.doesNotMatch(question,/旧文件内容|room-uploads/);
    }
    const sent = result.floors.slice(1).map(p=>p.review);
    assert.deepEqual(sent.map(s=>[s.images,s.tools]),[[true,false],[false,true]]);
    assert.deepEqual(sent.map(s=>s.materials.map(m=>m.state)),[
      ["sent","sent","unknown","unsupported"],
      ["unsupported","sent","unsupported","unsupported"],
    ]);
  }));

test("原图重复出现时保留人点的那一份。旧入口缺序号且不能唯一判断时，请他重选",
  fixture(async ({run,room,images,calls})=>{
    const f=ref(images[1]);
    room.attachments.push(f);
    const create=(extra={})=>run({...open,origin:{roomId,messageId},attachments:[{...f,messageId,...extra}]});
    assert.equal((await create()).errorCode,"source_mismatch");
    assert.equal((await create({index:0})).errorCode,"source_mismatch");
    const selected=await ok(create({index:2}));
    assert.equal(selected.floors[0].attachments[0].sourceIndex,2);
    assert.equal(calls.length,0);
  }));

test("按原件字节和本次收图者的上限预检。只接文字的人及不收旧图的补看不占用这份额度",
  fixture(async ({run,hosts,images,calls,read})=>{
    const {topicId,participants}=await ok(run({...open,participants:[first,second],attachments:images.map(ref)}));
    const inspect={action:"preview",topicId};
    const tooMuch={singleBytes:pictures[0].length,totalBytes:pictures[0].length};
    const canSee=hosts.get("A"),text=hosts.get("B");
    text.imageLimits=tooMuch;
    canSee.imageLimits=tooMuch;
    assert.equal((await run(inspect)).errorCode,"image_too_large");
    const separate=await ok(run({...inspect,seatIds:[participants[1].id]}));
    assert.equal(separate.preview.seats[0].images,false);
    canSee.imageLimits={totalBytes:pictures.reduce((n,b)=>n+b.length,0)};
    const initial=await ok(run(inspect));
    assert.equal(calls.length,0);
    await ok(run({action:"rethink",topicId,reviewRef:initial.preview.reviewRef,requestId:"check-size"}));
    const result=await read(topicId);
    assert.equal(calls.length,2);
    await ok(run({action:"post",topicId,requestId:"delta",text:"只答数字",fact:true}));
    canSee.imageLimits={totalBytes:1};
    canSee.capabilities=async({needsImages})=>({images:needsImages?true:null,tools:false});
    const {preview}=await ok(run({...inspect,reviewSeq:result.floors[1].seq}));
    assert.equal(preview.materials.length,0);
    assert.equal(preview.seats[0].images,null);
    await ok(run({action:"rethink",topicId,reviewSeq:result.floors[1].seq,reviewRef:preview.reviewRef,requestId:"text-follow"}));
    const next=await read(topicId);
    assert.equal(calls.length,3);
    assert.equal(calls[2].images,undefined);
    assert.equal(next.floors[1].review.materials.filter(m=>m.state==="sent").length,2);
    assert.deepEqual(next.floors.at(-1).review.materials,[]);
    assert.equal(next.floors.at(-1).review.tools,false);
  }));

test("看图题不用先写提案和反例。框线按相对位置说明，答复未确认时保留发送不确定性",
  fixture(async ({run,hosts,images,calls,read})=>{
    const {topicId}=await ok(run({...open,question:"只说圈选处的数字。",blindFirstRound:true,attachments:[{...ref(images[0]),region}]}));
    hosts.get("A").ask=async request=>{
      calls.push(request);throw Object.assign(new Error("private error"),{code:"image_answer_unconfirmed"});
    };
    const {preview}=await ok(run({topicId,action:"preview",mode:"run"}));
    await ok(run({action:"run",topicId,requestId:"image-check",reviewRef:preview.reviewRef}));
    const after=await read(topicId);
    assert.equal(calls.length,1);
    assert.match(calls[0].question,/只说圈选处的数字。/);
    assert.match(calls[0].question,/框线不在原图像素里/);
    assert.doesNotMatch(calls[0].question,/反例|落地的建议/);
    assert.match(after.topic.notice,/图文可能已发送/);
    assert.doesNotMatch(JSON.stringify(after),/private error/);
  }));

test("原话旁的无关发言不改变盲审。新增事实使旧预览失效，同号确认只送一份",
  fixture(async ({run,read,images,calls})=>{
    const {topicId} = await ok(run(open));
    const preview = async ()=>(await ok(run({topicId,action:"preview"}))).preview.reviewRef;
    const request = {action:"rethink",topicId,requestId:"send",reviewRef:await preview()};
    const post = (requestId,text,extra)=>ok(run({action:"post",topicId,requestId,text,...extra}));
    await post("answer","请提前准备样稿",{attachments:[ref(images[0])]});
    assert.equal(await preview(),request.reviewRef);
    await post("fact","现场从白纸开始",{fact:true,attachments:[ref(images[1])]});
    assert.equal((await run(request)).errorCode,"review_changed");
    assert.equal(calls.length,0);
    assert.equal((await ok(run({action:"check",requestId:"send"}))).recorded,false);
    const updated = {...request,reviewRef:await preview()};
    await ok(run(updated));
    const firstResult = await read(topicId);
    assert.deepEqual(firstResult.floors.at(-1).inputSeqs,[1,3]);
    assert.match(calls[0].question,/现场从白纸开始/);
    assert.doesNotMatch(calls[0].question,/提前准备样稿/);
    assert.deepEqual(calls[0].images.map(i=>i.sha256),[images[1].sha256]);
    await post("last","可以延期",{fact:true});
    assert.equal((await ok(run(updated))).replay,true);
    assert.equal((await run(request)).errorCode,"request_conflict");
    assert.equal(calls.length,1);
  }));

test("只给原回答者补新条件和新附件。旧回答不再重复消费，下一次从补充后的回答继续",
  fixture(async ({run,read,images,calls})=>{
    const {topicId} = await ok(run({...open,participants:[first,second],attachments:[ref(images[0])]}));
    await ok(run({action:"post",topicId,text:"上一版条件",fact:true,requestId:"old"}));
    const start=await ok(run({topicId,action:"preview"}));
    await ok(run({topicId,action:"rethink",requestId:"begin",reviewRef:start.preview.reviewRef}));
    const before = await read(topicId);
    const [a,b] = before.floors.slice(-2);
    const fact = (requestId,text,attachments)=>ok(run({action:"post",topicId,requestId,text,fact:true,attachments}));
    const change = await fact("new","第一条新条件",[ref(images[1])]);
    const follow = {action:"rethink",topicId,reviewSeq:a.seq,requestId:"follow"};
    const {preview} = await ok(run({topicId,action:"preview",reviewSeq:a.seq}));
    assert.deepEqual(preview.inputSeqs,[1,a.seq,change.seq]);
    assert.deepEqual(preview.newInputSeqs,[change.seq]);
    assert.deepEqual(preview.materials.map(m=>m.versionId),[images[1].sha256]);
    await ok(run({...follow,reviewRef:preview.reviewRef}));
    const after = await read(topicId);
    const next = after.floors.at(-1);
    assert.equal(calls.length,3);
    assert.equal(calls[2].host,calls[0].host);
    assert.deepEqual(calls[2].images.map(i=>i.sha256),[images[1].sha256]);
    assert.ok(calls[2].question.includes(a.text));
    assert.ok(!calls[2].question.includes(b.text));
    assert.match(calls[2].question,/第一条新条件/);
    assert.doesNotMatch(calls[2].question,/上一版条件/);
    assert.equal(next.reviewSeq,a.seq);
    assert.deepEqual(after.floors.filter(p=>p.canFollowUp).map(p=>p.seq),[b.seq]);
    assert.equal((await run({...follow,requestId:"repeat"})).ok,false);
    const extra = await fact("extra","第二条新条件");
    assert.deepEqual(extra.floors.filter(p=>p.canFollowUp).map(p=>p.seq),[b.seq,next.seq]);
    assert.equal((await run({...follow,requestId:"repeat-after-more"})).ok,false);
    assert.equal(calls.length,3);
    await ok(run({...follow,reviewSeq:next.seq,requestId:"latest"}));
    const final = await read(topicId);
    assert.deepEqual(final.floors.at(-1).newInputSeqs,[extra.seq]);
    assert.equal(calls.length,4);
    assert.equal(calls[3].images,undefined);
    assert.ok(calls[3].question.includes(next.text));
    assert.ok(!calls[3].question.includes(a.text));
    assert.doesNotMatch(calls[3].question,/上一版条件|第一条新条件/);
  }));

test("旧页面确认前才出现新图，服务拒绝把图顺带发出。预览后可沿用请求号且仅发一次",
  fixture(async ({run,read,calls,images})=>{
    const {topicId}=await ok(run(open));
    const act={action:"rethink",topicId,requestId:"from-text-screen"};
    await ok(run({topicId,action:"post",text:"请核对新图",attachments:[ref(images[1])],fact:true,requestId:"from-phone"}));
    assert.equal((await run(act)).errorCode,"review_required");
    const before=await read(topicId);
    assert.equal(before.topic.calls,0);
    assert.equal(before.topic.rounds,0);
    assert.equal(calls.length,0);
    const {preview}=await ok(run({topicId,action:"preview"}));
    assert.deepEqual(preview.materials.map(m=>m.versionId),[images[1].sha256]);
    const accepted={...act,reviewRef:preview.reviewRef};
    await ok(run(accepted));
    await read(topicId);
    assert.equal((await ok(run(accepted))).replay,true);
    assert.equal(calls.length,1);
    assert.deepEqual(calls[0].images.map(a=>a.sha256),[images[1].sha256]);
  }));

test("带图直接召集只存原帖，按本轮预览确认后再调用。交完独立回答才能接着问",
  fixture(async ({run,read,calls,images})=>{
    const create={...open,blindFirstRound:true,autoRun:true,attachments:[ref(images[0])]};
    const {topicId}=await ok(run(create));
    const pending=await read(topicId);
    assert.equal(pending.floors.length,1);
    assert.match(pending.topic.notice,/尚未请人作答/);
    assert.equal(calls.length,0);
    assert.equal((await ok(run(create))).replay,true);
    const mode="run";
    const {preview}=await ok(run({topicId,action:"preview",mode}));
    await ok(run({topicId,action:mode,reviewRef:preview.reviewRef,requestId:"go"}));
    const ready=await read(topicId);
    assert.equal(calls.length,1);
    assert.equal(ready.floors[0].canAskAgain,undefined);
    assert.equal(ready.floors[1].canAskAgain,true);
    assert.equal(ready.floors[1].canFollowUp,false);
  }));

test("跟帖不等于补答。只勾回一张同名原件时复核清单同步变化，仅原答者再收到该图和该条回复",
  fixture(async ({run,read,images,calls})=>{
    const {topicId}=await ok(run({...open,participants:[first,second],attachments:images.map(ref)}));
    const firstPlan=await ok(run({topicId,action:"preview"}));
    await ok(run({topicId,action:"rethink",reviewRef:firstPlan.preview.reviewRef,requestId:"first"}));
    const answers=await read(topicId);
    const [a,b]=answers.floors.slice(1);
    assert.equal(calls.length,2);
    const other=await ok(run({topicId,action:"post",text:"另一件事不带入",parentSeq:b.seq,requestId:"other"}));
    const reply=await ok(run({topicId,action:"post",text:"请对照第二张重读",parentSeq:a.seq,requestId:"reply"}));
    assert.deepEqual(reply.floors.find(p=>p.seq===a.seq).followUpOptionalSeqs,[other.seq,reply.seq]);
    assert.equal(calls.length,2);
    const ask={topicId,reviewSeq:a.seq,conditionSeqs:[reply.seq]};
    const inspect={...ask,action:"preview",mode:"rethink"};
    const {preview:base}=await ok(run(inspect));
    assert.deepEqual(base.inputSeqs,[1,a.seq,reply.seq]);
    assert.deepEqual(base.previousMaterials.map(i=>i.versionId),images.map(i=>i.sha256));
    assert.deepEqual(base.materials,[]);
    const repeatMaterials=[{seq:1,index:1}];
    for(const invalid of [[{seq:reply.seq,index:0}],[{seq:1,index:2}],[...repeatMaterials,...repeatMaterials]]){
      assert.equal((await run({...inspect,repeatMaterials:invalid})).errorCode,"invalid_material");
    }
    const {preview:again}=await ok(run({...inspect,repeatMaterials}));
    assert.notEqual(base.reviewRef,again.reviewRef);
    assert.deepEqual(again.materials.map(a=>a.versionId),[images[1].sha256]);
    const send={...ask,action:"rethink",requestId:"confirm",repeatMaterials};
    assert.equal((await run({...send,reviewRef:base.reviewRef})).errorCode,"review_changed");
    assert.equal((await run(send)).errorCode,"review_required");
    assert.equal(calls.length,2);
    await ok(run({...send,reviewRef:again.reviewRef}));
    const latest=await read(topicId);
    assert.equal(calls.length,3);
    assert.equal(calls[2].host,calls[0].host);
    assert.deepEqual(calls[2].images.map(i=>i.data),[pictures[1]]);
    assert.match(calls[2].question,/请对照第二张重读/);
    assert.doesNotMatch(calls[2].question,/另一件事不带入|旧附件未重发/);
    assert.ok(calls[2].question.includes(a.text)&&!calls[2].question.includes(b.text));
    assert.equal(latest.floors.find(p=>p.seq===a.seq).canAskAgain,undefined);
    assert.equal(latest.floors.at(-1).canAskAgain,true);
    assert.equal(latest.floors.at(-1).reviewSeq,a.seq);
    assert.equal(latest.floors.at(-1).review.materials[0].state,"sent");
  }));

test("手工补完结论再跟帖，曾经超时的汇报不会重新变成当前故障",
  fixture(async ({run,read,hosts,calls})=>{
    const {topicId} = await ok(run(open));
    const host = hosts.get("A"), ask = host.ask;
    host.ask = async input=>{
      const response = await ask(input);
      if (calls.length===2) throw Object.assign(new Error(),{name:"TimeoutError"});
      return response;
    };
    await ok(run({action:"conclude",topicId,requestId:"auto"}));
    const timed = await read(topicId);
    assert.match(timed.topic.notice,/超时/);
    assert.equal(timed.topic.reportContinuation.available,true);
    const saved = await ok(run({action:"conclude",topicId,requestId:"manual",summary:"人工汇总",readUpToSeq:timed.latestSeq}));
    const follow = await ok(run({action:"post",topicId,requestId:"follow",text:"继续讨论"}));
    for (const result of [saved,follow]) {
      assert.equal(result.topic.notice,undefined);
      assert.match(result.topic.historyNotice,/超时/);
      assert.equal(result.topic.reportContinuation,undefined);
      assert.equal(result.participants[0].notice,undefined);
      assert.match(result.participants[0].historyNotice,/超时/);
      assert.equal(result.participants[0].state,"idle");
    }
    assert.equal(calls.length,2);
  }));

test("两位复核者答完之前插入新图。先保留两份原答，重新核对材料后只向汇报者补发一次",
  fixture(async ({run,read,hosts,images,calls})=>{
    const {topicId}=await ok(run({...open,participants:[first,second],
      budget:{maxCalls:3,maxRounds:1},attachments:[ref(images[0])]}));
    const other=hosts.get("B"), ask=other.ask;
    other.capabilities=async()=>({images:true,tools:false});
    let added;
    other.ask=async input=>{
      // The second reviewer has received the original material but hasn't
      // returned its answer. Insert a fact at this exact point, without sleeps.
      const answer=await ask(input);
      added=await ok(run({action:"post",topicId,requestId:"late",text:"另有一张新图",fact:true,
        attachments:[ref(images[1])]}));
      return answer;
    };
    const firstPass=await ok(run({action:"preview",mode:"conclude",topicId}));
    assert.deepEqual(firstPass.preview.materials.map(m=>m.versionId),[images[0].sha256]);
    await ok(run({action:"conclude",topicId,reviewRef:firstPass.preview.reviewRef,requestId:"start"}));
    const waiting=await read(topicId);
    assert.equal(added.seq,3);
    assert.equal(added.topic.progress.phase,"challenge");
    assert.equal(waiting.conclusion,undefined);
    assert.equal(waiting.topic.calls,2);
    assert.deepEqual(calls.map(c=>c.images.map(i=>i.sha256)),[[images[0].sha256],[images[0].sha256]]);
    const challenges=waiting.floors.filter(p=>p.kind==="challenge");
    assert.deepEqual(challenges.map(p=>[p.seq,p.inputSeqs]),[[2,[1]],[4,[1]]]);
    const next=waiting.topic.reportContinuation;
    assert.equal(next.available,true);
    assert.equal(next.hasNewInputAfterReview,true);
    assert.equal(next.reviewCount,2);
    const {reviewedUpToSeq,readUpToSeq}=next;
    assert.deepEqual([reviewedUpToSeq,readUpToSeq],[1,4]);
    const scope={topicId,reviewedUpToSeq,readUpToSeq};
    const retry={...scope,action:"retry_report",requestId:"report"};
    const mismatch=await run({...retry,reviewRef:firstPass.preview.reviewRef});
    assert.equal(mismatch.errorCode,"review_changed");
    assert.equal((await ok(run({action:"check",requestId:"report"}))).recorded,false);
    const {preview}=await ok(run({...scope,action:"preview",mode:"retry_report"}));
    assert.equal(preview.seats.length,1);
    assert.deepEqual(preview.materials.map(m=>m.versionId),images.map(m=>m.sha256));
    assert.equal(calls.length,2);
    const accepted={...retry,reviewRef:preview.reviewRef};
    await ok(run(accepted));
    const final=await read(topicId);
    assert.equal((await ok(run(accepted))).replay,true);
    assert.equal((await run({...accepted,requestId:"repeat"})).errorCode,"no_pending_report");
    assert.equal(final.topic.rounds,1);
    assert.equal(final.topic.calls,3);
    assert.equal(calls.length,3);
    assert.equal(calls[2].host,first.host);
    assert.deepEqual(calls[2].images.map(i=>i.sha256),images.map(i=>i.sha256));
    assert.match(calls[2].question,/另有一张新图/);
    for(const earlier of challenges)assert.ok(calls[2].question.includes(earlier.text));
    assert.equal(final.conclusion.readUpToSeq,4);
    assert.equal(final.conclusion.reviewedUpToSeq,1);
    assert.equal(final.conclusion.hasNewInputAfterReview,true);
    assert.equal(final.topic.reportContinuation,undefined);
    assert.deepEqual(final.floors.at(-1).review.materials.map(m=>m.state),["sent","sent"]);
  }));
