import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTick } from "node:timers/promises";
import { createThoughtRuntime, invokeThought } from "./thought-routes.mjs";
import { topicStore } from "./thought-store.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const q=(turnId,text,extra={})=>({id:"q-"+turnId,turnId,role:"user",phase:"user",text,...extra});
const a=(turnId,text,extra={})=>({id:"a-"+turnId,turnId,role:"assistant",phase:"final_answer",text,...extra});
const progress=turn=>a(turn,"内部进度",{id:"progress-"+turn,phase:"commentary"});
const tool={role:"tool",text:"内部工具结果",toolCallId:"tool"};
const ok=async promise=>{const v=await promise;assert.equal(v.ok,true,v.error);return v;};
const texts=view=>[view.question,...view.entries.map(e=>e.text)];
const transcript={action:"transcript"};
const codex="codex", ag="antigravity";

// Keep the real routes, delivery formatter, round controller and SQLite store.
// The only hosts here are in-memory histories and a synthetic direct relay.
function isolated(sourceHost,body) {
  return async()=>{
    const home=mkdtempSync(join(tmpdir(),"exo-native-discussion-"));
    const source={hostId:sourceHost,sessionId:"test-source"};
    const peer={hostId:sourceHost===codex?ag:codex,sessionId:"test-peer",label:"小北"};
    const other={hostId:peer.hostId,sessionId:"test-other",label:"小南"};
    const original=[], invited=[], otherLog=[], sent=[], reads=[], violations=[];
    const base={action:"discuss",to:peer,requestId:"start"};
    let runtime, gate;
    function rows(host,sid) {
      if(host===source.hostId && sid===source.sessionId)return original;
      if(host===peer.hostId && sid===peer.sessionId)return invited;
      if(host===other.hostId && sid===other.sessionId)return otherLog;
      violations.push({host,sid});
      throw Error("Unexpected session");
    }
    const relay={async sendToSession(packet){
      const {targetHostId:host,targetSessionId:sid,message}=packet;
      const log=rows(host,sid);
      sent.push(packet);
      const number=sent.length;
      log.push(q("delivery-"+number,message.replace(/\r?\n/g,"\r\n")));
      return {ok:true,delivery:{targetHostId:host,targetSessionId:sid,deliveryId:"SD-trial-"+number,
        deliveryStatus:"sent_live",readConfirmed:false}};
    }};
    const open=()=>{
      runtime?.close();
      runtime=createThoughtRuntime({exoHome:home,thoughtTrial:true,hosts:new Map(),relay,
        readSessionHistory:async({hostId,sessionId})=>{
          reads.push(sessionId);
          const messages=structuredClone(rows(hostId,sessionId));
          if(hostId===ag)for(const item of messages)delete item.turnId;
          const wait=gate;
          if(wait?.sessionId===sessionId){
            gate=undefined;
            wait.enter.resolve();
            await wait.release.promise;
          }
          return {ok:true,scope:"native",hostId,sessionId,messages};
        }});
    };
    const hold=who=>gate={sessionId:who.sessionId,enter:Promise.withResolvers(),release:Promise.withResolvers()};
    const run=(input,who=source)=>invokeThought(runtime,input,who);
    const start=async(extra={})=>{
      const made=await ok(run({...base,...extra}));
      await runtime.settle(made.topicId);
      return made;
    };
    const saved=topicId=>{
      const db=topicStore(home,{thoughtTrial:true});
      try{return db.read(topicId);}finally{db.close();}
    };
    const signal=(who,id)=>{
      for(let i=0;i<12;i++)runtime.sessionChanged(who.hostId,who.sessionId,id);
    };
    try {
      open();
      await body({original,invited,otherLog,source,peer,other,sent,reads,base,run,start,open,saved,hold,signal,
        settle:id=>runtime.settle(id)});
      assert.deepEqual(violations,[]);
    } finally {
      runtime?.close();
      rmSync(home,{recursive:true,force:true,maxRetries:3});
    }
  };
}

test("220 楼原话：先看末尾不标全读，中段改口找得回，停止共享时同伴迟答仍归原帖",isolated(codex,
  async({original,invited,source,peer,sent,base,run,start,saved,open})=>{
    const lines=Array.from({length:220},(_,i)=>"第"+(i+1)+"句，当天的色板和字号都请保留原样。");
    lines[0]="海报用蓝色，周一展厅开放吗？";
    lines[106]="刚核实，周一展厅闭馆，改周二再去。";
    lines[173]="已把周一展厅的安排改到周二。";
    lines[218]="有人还拿着周一展厅的旧提议。";
    for(let i=0;i<lines.length;i+=2)
      original.push(q(i,lines[i]),progress(i),tool,a(i,lines[i+1]));
    const result=await start(), {topicId,postRef}=result;
    const receipt=reply=>{
      assert.equal(reply.sharedCount,220);
      assert.equal(reply.fromPreview,lines[0]);
      assert.equal(reply.incomplete,false);
      assert.deepEqual(reply.invitedLabels,[peer.label]);
    };
    receipt(result);
    const letter=sent[0].message;
    assert.ok(letter.length<4000);
    const args=JSON.parse(letter.match(/transcript (\{[^\n]+?\})/)[1]);
    assert.equal(args.throughSeq,220);
    assert.equal(args.postRef,postRef);
    const links=async()=> (await ok(run({action:"sharing",source},{}))).links;
    assert.equal((await links())[0].topicId,topicId);
    assert.equal((await run({action:"sharing",source},peer)).httpStatus,403);
    const page=async extra=>ok(run({...transcript,...extra},peer));
    const tail=await page({postRef,tail:20});
    assert.deepEqual(texts(tail),[lines[0],...lines.slice(200)]);
    assert.equal(saved(topicId).seats[0].seen,1);
    const hit=await page({postRef,tail:1,find:"周一展厅"});
    assert.equal(hit.match.matchCount,4);
    assert.deepEqual(hit.match.recentSeqs,[219,174,107]);
    const older=await page({postRef,limit:1,find:"周一展厅",beforeSeq:107});
    assert.equal(older.match.seq,1);
    assert.equal(saved(topicId).seats[0].seen,2);
    original.push(q("amend","周二见。"),a("amend","日期已更新。"));
    open();
    const back=[];
    let part=tail;
    for(let count=0;part && count<20;count++){
      assert.equal(part.throughSeq,220);
      back.unshift(...part.entries.map(e=>e.text));
      part=part.next?await page(part.next):null;
    }
    assert.deepEqual(back,lines.slice(1));
    assert.equal(saved(topicId).seats[0].seen,220);
    assert.equal(saved(topicId).seats[0].readRanges,undefined);
    assert.equal((await page(args)).latestSeq,222);
    const stop={action:"stop",scope:"sharing",requestId:"stop-only"};
    assert.equal((await run({...stop,scope:"typo",postRef})).ok,false);
    assert.equal((await run({...stop,postRef},peer)).ok,false);
    assert.equal((await ok(run(stop))).sharingStopped,true);
    assert.deepEqual(await links(),[]);
    original.push(q("new","这句是其他私事。"),a("new","以后再说。"));
    invited.push(a("delivery-1","我当时只看到了旧的安排。"));
    open();
    const retry=await ok(run(stop));
    assert.ok(retry.sharingStopped && retry.replay);
    const latest=await page({postRef,afterSeq:220});
    assert.deepEqual(latest.entries.map(e=>e.text),["周二见。","日期已更新。","我当时只看到了旧的安排。"]);
    assert.equal(latest.entries.at(-1).invitationThroughSeq,220);
    receipt(await ok(run(base)));
    receipt(await ok(run({action:"check",requestId:base.requestId})));
    assert.equal((await ok(run({action:"reply",postRef,text:"请以周二为准。",requestId:"confirm"},peer))).seq,224);
    assert.doesNotMatch(JSON.stringify(saved(topicId)),/其他私事|以后再说|内部工具|内部进度/);
    assert.equal(sent.length,1);
  }));

test("同一私聊分享给两帖只停指定帖，自定题目也保留真实起点",isolated(ag,
  async({original,other,source,start,run})=>{
    original.push(q("first","请看原图"),a("first","看到了。"));
    const a1=await start({question:"第一份校对意见"});
    const a2=await start({question:"第二份校对意见",to:other,requestId:"second"});
    assert.equal(a2.sharedCount,2);
    assert.equal(a2.fromPreview,"请看原图");
    const list=async()=> (await ok(run({action:"sharing",source},{}))).links;
    assert.equal((await list()).length,2);
    assert.equal((await run({action:"stop_sharing",requestId:"ambiguous"})).errorCode,"multiple_discussions");
    const first=(await list()).find(x=>x.topicId===a1.topicId);
    assert.equal((await ok(run({action:"dialogue_stop",...first,requestId:"single"},{}))).sharingStopped,true);
    assert.deepEqual((await list()).map(x=>x.topicId),[a2.topicId]);
    original.push(q("next","只有第二帖能看到的后文。"));
    assert.equal((await ok(run({...transcript,postRef:a1.postRef}))).latestSeq,3);
    assert.equal((await ok(run({...transcript,postRef:a2.postRef}))).latestSeq,4);
    assert.equal((await ok(run({action:"stop_sharing",requestId:"last"}))).sharingStopped,true);
    assert.deepEqual(await list(),[]);
  }));

for(const host of [codex,ag]){
  const route=host===codex?"Codex → 反重力":"反重力 → Codex";
  test(route+"：未答就能请人，来信原答和源会话补答只记一次，重开后按原号核对与停止",isolated(host,
    async({original,invited,source,peer,sent,reads,base,run,start,open,saved,signal})=>{
      const question="把左边那张放大一点，行吗？", opinion="  可以。\n\n    注意留白。\n";
      original.push(q("old","私事甲"),a("old","私答甲"),
        q("first",question,{turnStatus:"inProgress"}),progress("first"),tool);
      invited.push(q("own","私事乙"),a("own","私答乙"));
      const options={from:"左边那张"};
      const {topicId,postRef}=await start(options);
      assert.equal(sent.length,1);
      const letter=sent[0];
      assert.equal(letter.targetHostId,peer.hostId);
      assert.equal(letter.targetSessionId,peer.sessionId);
      assert.equal(letter.mode,"existing");
      assert(letter.message.includes(postRef));
      assert.equal(letter.message.split(question).length,2);
      assert.doesNotMatch(letter.message,/私事|私答|内部/);
      assert.deepEqual(texts(await ok(run(transcript,peer))),[question]);
      assert.equal(saved(topicId).seats[0].state,"invited");
      open();
      const replay=await ok(run({...base,...options}));
      assert.equal(replay.replay,true);
      assert.equal(replay.topicId,topicId);
      assert.equal(replay.postRef,postRef);
      assert.equal((await ok(run({action:"check",requestId:base.requestId}))).topicId,topicId);
      assert.equal((await run({...base,from:"私事甲"})).errorCode,"request_conflict");
      assert.equal(sent.length,1);

      // Signals alone must commit the recipient's reply, before a later read
      // could hide a missing watcher by refreshing the topic on demand.
      invited.push(progress("delivery-1"),tool,a("delivery-1",opinion,{turnStatus:"completed"}),
        q("private","私事丙"),a("private","私答丙"));
      signal(peer,"native-answer");
      await nextTick();
      const record=saved(topicId);
      assert.deepEqual(record.posts.map(p=>p.text),[question,opinion]);
      assert.equal(record.seats[0].state,"answered");
      assert.equal(record.posts[1].alias,peer.label);
      const peerReads=reads.filter(id=>id===peer.sessionId).length;
      original.find(m=>m.id==="q-first").turnStatus="completed";
      original.push(a("first","原会话的答复"),q("edit","我改主意了，放大右边。"),a("edit","只放大右边。"));
      signal(source,"source-edited");
      signal(peer,"private");
      const views=await Promise.all(Array.from({length:12},()=>ok(run({...transcript,postRef},peer))));
      for(const view of views) {
        assert.deepEqual(texts(view),[question,opinion,"原会话的答复","我改主意了，放大右边。","只放大右边。"]);
        assert.equal(view.entries[1].replySeq,1);
        assert.equal(view.entries[3].replySeq,4);
        assert.doesNotMatch(JSON.stringify(view),/私事|私答|内部|test-source|test-peer|invitationHash/);
      }
      assert.equal(reads.filter(id=>id===peer.sessionId).length,peerReads);
      assert.doesNotMatch(JSON.stringify(saved(topicId)),/私事|私答|内部/);
      const stop={action:"stop",requestId:"end"};
      assert.equal((await ok(run(stop))).state,"stopped");
      assert.equal((await ok(run(stop))).replay,true);
      original.push(q("after","停跟后的私事"),a("after","不再进入帖子"));
      const before=reads.length;
      signal(source,"after-stop");
      await nextTick();
      open();
      assert.deepEqual((await ok(run({...transcript,postRef},peer))).entries,views[0].entries);
      assert.equal(reads.length,before);
      assert.equal(sent.filter(s=>s.targetSessionId===peer.sessionId).length,1);
    }));

  test(route+"：超长首问和原答留在原帖，投递一次且按帖号逐字读回",isolated(host,
    async({original,peer,run,sent,start,open})=>{
      const question="  这份超长原问\n"+"甲".repeat(25000)+"\n原问结尾  ";
      const answer="\n    原答开头\n"+"乙".repeat(18000)+"\n中间的校验句\n"+"丙".repeat(17000)+"\n";
      original.push(q("long",question),a("long",answer));
      const {postRef,topicId}=await start();
      assert.equal(sent.length,1);
      assert(sent[0].message.includes(postRef));
      assert(sent[0].message.length<4000);
      assert.doesNotMatch(sent[0].message,/甲{10}|原问结尾|原答开头|校验句|丙{10}/);
      open();
      const full=await ok(run({...transcript,postRef},peer));
      assert.equal(full.topicId,topicId);
      assert.deepEqual(texts(full),[question,answer]);
      assert.equal(full.entries[0].replySeq,1);
      const other={hostId:peer.hostId,sessionId:"not-invited"};
      assert.equal((await run({...transcript,postRef},other)).errorCode,"not_found");
      assert.equal(sent.length,1);
    }));
}

test("同帖只追问其中一位，原号不重复投递；另一位的首答仍归原轮，普通发言不再唤醒",isolated(ag,
  async({original,invited,otherLog,peer,other,sent,run,start,settle,saved,signal})=>{
    original.push(q("one","哪张图该放大？"),a("one","左边。"));
    const {topicId,postRef,participants}=await start({to:[peer,other]});
    assert.deepEqual(sent.map(p=>p.targetSessionId).sort(),[peer.sessionId,other.sessionId].sort());
    const seat=participants.find(p=>p.label===peer.label);
    const otherTurn=otherLog.at(-1).turnId;
    invited.push(a(invited.at(-1).turnId,"右边更清楚。"));
    signal(peer,"first-opinion");
    await nextTick();
    assert.deepEqual(saved(topicId).posts.map(p=>p.text),["哪张图该放大？","左边。","右边更清楚。"]);
    const owner={};
    const ask={action:"post",topicId,requestId:"ask-north",text:"为什么选右边？",askSeats:[seat.id]};
    const result=await ok(run(ask,owner));
    await settle(topicId);
    assert.equal(result.seq,4);
    assert.equal((await ok(run(ask,owner))).replay,true);
    assert.equal(sent.length,3);
    assert.equal(sent.at(-1).targetSessionId,peer.sessionId);
    assert(sent.at(-1).message.includes(postRef));
    assert(sent.at(-1).message.includes(ask.text));
    assert.doesNotMatch(sent.at(-1).message,/私聊原问|私聊原答/);
    assert.equal(otherLog.length,1);
    const note={action:"post",topicId,requestId:"note",text:"我会再看一眼。"};
    await ok(run(note,owner));
    await settle(topicId);
    assert.equal(sent.length,3);
    const followTurn=invited.at(-1).turnId;
    invited.push(a(followTurn,"右边的字更清晰。"));
    signal(peer,"follow-up");
    await nextTick();
    otherLog.push(a(otherTurn,"两张都该放大。"));
    signal(other,"late-first");
    await nextTick();
    const record=saved(topicId);
    assert.deepEqual(record.posts.slice(5).map(p=>[p.alias,p.text,p.baseCutoffSeq]),[
      [peer.label,"右边的字更清晰。",4],[other.label,"两张都该放大。",2]
    ]);
    assert.deepEqual(texts(await ok(run({...transcript,postRef},peer))),[
      "哪张图该放大？","左边。","右边更清楚。",ask.text,note.text,"右边的字更清晰。","两张都该放大。"
    ]);
    assert.equal(sent.length,3);
  }));

test("同轮插进私问、群信或新转发时不认领后续原答，受邀者仍能显式回复",isolated(ag,
  async({original,invited,peer,run,start,sent,saved})=>{
    original.push(q("one","要改哪里？"));
    for(const [i,text] of ["自己的另一件私事","【@你】小陈 在「美术群」回复你：\n群信","<codex_delegation>另一个任务"].entries()){
      const {topicId,postRef}=await start({requestId:"topic-"+i});
      const turn=invited.at(-1).turnId;
      invited.push(q(turn,text,{id:"inserted-"+i}),a(turn,"另一个任务的答复"));
      assert.equal((await ok(run({...transcript,postRef},peer))).entries.length,0);
      const answer={action:"reply",postRef,text:"这条专门答原题",requestId:"reply-"+i};
      await ok(run(answer,peer));
      assert.equal((await ok(run(answer,peer))).replay,true);
      assert.deepEqual(texts(await ok(run({...transcript,postRef}))),["要改哪里？",answer.text]);
      assert.doesNotMatch(JSON.stringify(saved(topicId)),/另一个任务|群信|另一件私事/);
    }
    assert.equal(sent.filter(s=>s.targetSessionId===peer.sessionId).length,3);
  }));

test("旧快照还在读取时收到新信号，补读一次；停止时尚未写入的迟到答复不能穿过停止边界",isolated(codex,
  async({original,invited,source,peer,hold,signal,run,start,saved})=>{
    original.push(q("one","从这里开始"));
    const {topicId}=await start();
    const old=hold(source);
    const reading=ok(run({...transcript,topicId},peer));
    await Promise.race([old.enter.promise,reading.then(()=>assert.fail("没有读取来源"))]);
    original.push(a("one","新到的原答"));
    signal(source,"new");
    await nextTick();
    old.release.resolve();
    assert.deepEqual(texts(await reading),["从这里开始","新到的原答"]);
    invited.push(a("delivery-1","对方迟到的答复"));
    const late=hold(peer);
    const receiving=ok(run({...transcript,topicId}));
    await Promise.race([late.enter.promise,receiving.then(()=>assert.fail("没有读取受邀原会话"))]);
    try { await ok(run({action:"stop",topicId,requestId:"stop-now"})); }
    finally { late.release.resolve(); }
    await receiving;
    assert.deepEqual(saved(topicId).posts.map(p=>p.text),["从这里开始","新到的原答"]);
  }));

test("起点和来源不得回退，重复请求不得生成两个帖子；同一原问的后续更正保留引用",isolated(codex,
  async({original,peer,run,base,sent,settle})=>{
    original.push(q("one","更早的同轮私事"),q("one","只看这句",{id:"more"}),a("one","第一答"));
    assert.equal((await run({...base,source:peer})).errorCode,"own_session");
    assert.equal((await run({...base,from:"没有这句话"})).errorCode,"dialogue_not_found");
    assert.equal(sent.length,0);
    const attempt=()=>ok(run({...base,messageId:"more"}));
    const results=await Promise.all([attempt(),attempt(),attempt()]);
    const {topicId}=results[0];
    await settle(topicId);
    assert.equal(new Set(results.map(t=>t.topicId)).size,1);
    assert.equal(results.filter(t=>!t.replay).length,1);
    assert.equal(sent.length,1);
    assert.doesNotMatch(sent[0].message,/同轮私事/);
    original.push(a("one","我更正一下",{id:"fix"}));
    const view=await ok(run({...transcript,topicId},peer));
    assert.deepEqual(texts(view),["只看这句","第一答","我更正一下"]);
    assert.deepEqual(view.entries.map(e=>e.replySeq),[1,1]);
  }));
