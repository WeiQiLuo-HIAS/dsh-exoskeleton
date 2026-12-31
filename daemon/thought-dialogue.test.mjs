import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createThoughtRuntime, invokeThought } from "./thought-routes.mjs";
import { topicStore } from "./thought-store.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const source={hostId:"codex",sessionId:"native-private",label:"私人标题"};
const reader={hostId:"antigravity",sessionId:"viewer-private"};
const peer={...reader,kind:"existing_session",label:"北风"};
const q=(id,text)=>({id:"q"+id,text,role:"user",phase:"user",turnId:String(id)});
const a=(id,text)=>({id:"a"+id,text,role:"assistant",phase:"final_answer",turnId:String(id)});
const ok=async p=>{const r=await p;assert.equal(r.ok,true,r.error);return r;};
const base={action:"create",requestId:"create",question:"怎样把图改好？",redlines:"只改第三张",participants:[peer]};
const inHome=fn=>async()=>{
  const home=mkdtempSync(join(tmpdir(),"exo-dialogue-"));
  let service, reads=0, calls=0, sent=0;
  const messages=[q(1,"未分享的私事"),a(1,"无关答复"),q(2,"换个颜色？"),a(2,"先试红色")];
  const page=()=>({ok:true,hostId:source.hostId,sessionId:source.sessionId,messages:[...messages]});
  let fetch=page;
  const open=(cfg={})=>{
    service?.close();
    service=createThoughtRuntime({exoHome:home,thoughtTrial:true,
      readSessionHistory:async input=>{reads++;return fetch(input);},
      deliver:async()=>{sent++;return {ok:true};},
      hosts:new Map([["neutral",{async ask(){calls++;return {text:"收到"};}}]]),...cfg});
    return service;
  };
  const run=(input,who)=>invokeThought(service,input,who);
  const preview=(topicId,more={})=>run({action:"dialogue_preview",topicId,source,...more});
  const share=async(topicId,extra={})=>{
    const p=await ok(preview(topicId));
    return run({action:"dialogue_share",topicId,source,previewRef:p.previewRef,
      turnIds:[p.turns.at(-1).id],requestId:"share",...extra});
  };
  const read=(topicId,who,extra={})=>run({action:"transcript",topicId,...extra},who);
  try {
    open();
    await fn({home,open,run,preview,share,read,messages,page,setFetch:r=>{fetch=r;},
      stats:()=>({reads,calls,sent}),get:()=>service});
  } finally {service?.close();rmSync(home,{recursive:true,force:true,maxRetries:3});}
};

test("只有本人选择才读。原帖七人按帖号一次看完原问原答，协作消息、工具和未选私事不入帖",inHome(
  async({run,messages,preview,stats,home})=>{
    const others=Array.from({length:6},(_,n)=>({...peer,sessionId:"also-"+n,label:"同伴 "+n}));
    const {topicId}=await ok(run({...base,participants:[peer,...others]}));
    messages.push(q("3","红色不行，换蓝色"),{role:"tool",text:"工具日志"},
      {id:"p",role:"assistant",phase:"commentary",text:"准备中"},a("3","  蓝色\n并保留图注。  "));
    assert.deepEqual(stats(),{reads:0,calls:0,sent:0});
    const r=await ok(preview(topicId));
    assert.equal(r.audience.length,7);
    assert.deepEqual(r.turns.at(-1).inputs,[{text:"红色不行，换蓝色"}]);
    assert.equal(r.turns.at(-1).answer.text,"  蓝色\n并保留图注。  ");
    const message={action:"dialogue_share",topicId,source,requestId:"same",previewRef:r.previewRef,
      turnIds:r.turns.slice(1).map(t=>t.id),text:"不采纳浏览器伪造的正文"};
    const shared=await ok(run(message));
    assert.equal(shared.seq,2);
    assert.equal(shared.latestSeq,5);
    assert.equal((await ok(run(message))).replay,true);
    assert.equal((await ok(run({...message,requestId:"second"}))).latestSeq,5);
    assert.equal((await run({...message,turnIds:[]})).errorCode,"request_conflict");
    for (const who of [reader,...others]) {
      const result=await ok(run({action:"transcript",postRef:"试用第 1 帖"},who));
      assert.deepEqual(result.entries.map(x=>[x.seq,x.text,x.replySeq]),[
        [2,"换个颜色？",undefined],[3,"先试红色",2],[4,"红色不行，换蓝色",undefined],[5,"  蓝色\n并保留图注。  ",4]]);
      assert.equal(result.redlines,base.redlines);
      assert.doesNotMatch(JSON.stringify(result),/工具日志|未分享|私人标题|private|准备中|伪造|无关答复/);
    }
    const store=topicStore(home,{thoughtTrial:true});
    try {assert.doesNotMatch(JSON.stringify(store.read(topicId)),/未分享的私事|不采纳浏览器|无关答复|准备中|工具日志/);}
    finally {store.close();}
    assert.equal(stats().calls+stats().sent,0);
  }));

test("在原帖续记直到停止，跨服务重开、并发读、重问原话、引用旧答都保留且不发群",inHome(
  async({open,run,share,read,messages,stats})=>{
    const {topicId}=await ok(run(base));
    const start=await ok(share(topicId,{follow:true}));
    const sourceId=start.topic.dialogue.sources[0].id;
    const second=await ok(run({...base,requestId:"same-goal"}));
    open();
    messages.push(q(3,"换个颜色？"),a(3,"先试红色"),q(4,"仍然不行"),a(4,"只改第三张的图注"));
    const reads=await Promise.all(Array.from({length:12},()=>ok(read(topicId,reader))));
    assert.equal(reads.every(r=>r.latestSeq===7),true);
    assert.equal(stats().reads,3);
    assert.deepEqual(reads[0].entries.map(x=>x.text),["换个颜色？","先试红色","换个颜色？","先试红色","仍然不行","只改第三张的图注"]);
    assert.equal((await ok(read(second.topicId,reader))).entries.length,0);
    await ok(run({action:"post",topicId,requestId:"p",replySeq:3,text:"我反对这句"},reader));
    const tail=await ok(read(topicId,reader,{afterSeq:7}));
    assert.equal(tail.question,base.question);
    assert.equal(tail.entries[0].replySeq,3);
    await ok(run({action:"dialogue_stop",topicId,sourceId,requestId:"end"}));
    const before=stats().reads;
    messages.push(q(5,"仅自己看"),a(5,"另聊一事"));
    open();
    assert.equal((await ok(read(topicId,reader))).latestSeq,8);
    assert.deepEqual(stats(),{reads:before,calls:0,sent:0});
  }));

test("可只共享下一轮，结帖或暂停关闭续记，原稿不可读也能回看已分享的原话",inHome(
  async({run,share,read,messages,setFetch})=>{
    for(const action of ["conclude","pause","stop"]) {
      const {topicId}=await ok(run({...base,requestId:"c"+action}));
      const initial=await ok(share(topicId,{follow:true,turnIds:[],requestId:"s"+action}));
      assert.equal(initial.latestSeq,1);
      messages.push(q(action,"后问"+action),a(action,"后答"+action));
      assert.equal((await ok(read(topicId,reader))).latestSeq,3);
      const end=await ok(run({action,topicId,summary:"结论",readUpToSeq:3,requestId:"e"+action}));
      assert.equal(end.topic.dialogue.sources[0].following,false);
      messages.push(q("next"+action,"另一件事"),a("next"+action,"不公开"));
      const result=await ok(read(topicId,reader));
      assert.doesNotMatch(JSON.stringify(result),/另一件事|不公开|换个颜色/);
      if(action==="stop"){
        setFetch(()=>{throw Error("来源离线");});
        assert.deepEqual((await ok(read(topicId,reader))).entries,result.entries);
      }
    }
  }));

test("匿名署名仍同帖稳定。受邀者、发起会话、外人均不能借帖子翻私聊或冒贴",inHome(
  async({run,preview,share,read,stats})=>{
    const {topicId}=await ok(run({...base,anonymous:true,participants:[peer,source]},reader));
    for (const who of [reader,source,{hostId:"other",sessionId:"other"}]) {
      for(const action of ["dialogue_preview","dialogue_share","dialogue_stop"]) {
        const result=await run({action,topicId,source,requestId:action,turnIds:["fake"]},who);
        assert.equal(result.ok,false);
        assert.doesNotMatch(JSON.stringify(result),/私人标题|native-private|未分享|换个颜色/);
      }
    }
    assert.equal(stats().reads,0);
    const result=await ok(share(topicId));
    assert.equal(result.topic.dialogue.sources[0].label,result.floors[2].alias);
    assert.doesNotMatch(JSON.stringify((await ok(run({action:"read",topicId},reader)))),/native-private|私人标题|未分享的私事|北风|dialogues/);
    const transcript=await ok(read(topicId,source));
    assert.match(transcript.entries[1].authorLabel,/同伴/);
    assert.doesNotMatch(JSON.stringify(transcript),/机主|codex|antigravity|private|北风|私人标题/);
    assert.equal((await ok(preview(topicId))).turns.at(-1).shared,true);
    const blind=await ok(run({...base,requestId:"blind",blindFirstRound:true}));
    assert.equal((await preview(blind.topicId)).errorCode,"blind_pending");
  }));

test("参与人或已勾选原话变化时旧预览不能越权写入。缺少衔接点不把历史当增量",inHome(
  async({run,preview,share,read,messages})=>{
    const {topicId}=await ok(run(base));
    const draft=await ok(preview(topicId));
    const input={action:"dialogue_share",topicId,source,previewRef:draft.previewRef,
      turnIds:[draft.turns.at(-1).id],requestId:"write"};
    await ok(run({action:"invite",topicId,participants:[source],requestId:"invite"}));
    assert.equal((await run(input)).errorCode,"dialogue_changed");
    const next=await ok(preview(topicId));
    messages.at(-1).text="原文被改";
    assert.equal((await run({...input,previewRef:next.previewRef})).errorCode,"dialogue_source_changed");
    await ok(share(topicId,{follow:true}));
    messages.splice(0,messages.length,q(5,"线程重置"),a(5,"别的信息"));
    const old=await ok(read(topicId,reader));
    assert.equal(old.latestSeq,3);
    const state=await ok(run({action:"read",topicId}));
    assert.match(state.topic.dialogue.sources[0].notice,/无法连续/);
    assert.doesNotMatch(JSON.stringify(old),/线程重置|别的信息/);
  }));

test("停止后迟到的原会话读取不会穿过停止边界。会话事件不触发其它会话读取",inHome(
  async({run,share,read,messages,setFetch,page,get,stats})=>{
    const {topicId}=await ok(run(base));
    const initial=await ok(share(topicId,{follow:true}));
    const {id:sourceId}=initial.topic.dialogue.sources[0];
    const gate=Promise.withResolvers(), entered=Promise.withResolvers();
    messages.push(q(3,"未提交"),a(3,"晚到"));
    setFetch(async()=>{entered.resolve();await gate.promise;return page();});
    get().sessionChanged(source.hostId,"different");
    assert.equal(stats().reads,2);
    get().sessionChanged(source.hostId,source.sessionId);
    await entered.promise;
    await ok(run({action:"dialogue_stop",topicId,sourceId,requestId:"stop"}));
    gate.resolve();
    await new Promise(r=>setImmediate(r));
    assert.equal((await ok(read(topicId,reader))).latestSeq,3);
  }));

test("读取旧页途中有新答复，连续多次同号提示只补读一次，不靠下一次用户点开",inHome(
  async({run,share,messages,setFetch,page,get,stats,home})=>{
    const {topicId}=await ok(run(base));
    await ok(share(topicId,{follow:true}));
    const gate=Promise.withResolvers(), entered=Promise.withResolvers();
    setFetch(async()=>{
      const snapshot=page();
      entered.resolve();await gate.promise;
      return snapshot;
    });
    const change=id=>get().sessionChanged(source.hostId,source.sessionId,id);
    change("old");await entered.promise;
    messages.push(q(4,"想改哪？"),a(4,"把右边的绿线换掉。"));
    for(let i=0;i<25;i++)change("new");
    gate.resolve();
    await new Promise(done=>setImmediate(done));
    assert.equal(stats().reads,4);
    const store=topicStore(home,{thoughtTrial:true});
    try {
      const {posts}=store.read(topicId);
      assert.equal(posts.length,5);
      assert.equal(posts.at(-1).text,"把右边的绿线换掉。");
      assert.equal(posts.at(-1).alias,"Codex");
    } finally { store.close(); }
    assert.equal((await ok(run({action:"read",topicId}))).topic.dialogue.sources[0].lastQuestionSeq,4);
  }));

test("原会话只有在受邀讨论时直接收到选中的原话。超出信件容量时只按帖号完整回看，不拆信或广播",inHome(
  async({open,run,share,messages})=>{
    const letters=[],rooms=[];
    const s=open({deliver:undefined,group:{async run(input){rooms.push(input);}},
      relay:{async sendToSession(input){
        letters.push(input);
        return {ok:true,delivery:{deliveryId:"letter-"+letters.length,
          targetSessionId:input.targetSessionId,targetHostId:input.targetHostId,deliveryStatus:"sent"}};
      }}});
    for(const many of [false,true]) {
      const {topicId}=await ok(run({...base,anonymous:true,requestId:"start-"+many}));
      const answer=many?"长答开始"+"毫".repeat(4010)+"长答结束":"先试红色";
      if(many)messages.push(q(7,"补问"),a(7,answer));
      await ok(share(topicId,{requestId:"copy-"+many}));
      assert.equal(letters.length,Number(many));
      await ok(run({action:"run",topicId,requestId:"run-"+many}));
      await s.settle(topicId);
      assert.equal(letters.length,1+Number(many));
      const {message,targetSessionId,targetHostId}=letters.at(-1);
      assert.equal(targetSessionId,peer.sessionId);
      assert.equal(targetHostId,peer.hostId);
      assert.doesNotMatch(message,/私人标题|未分享|无关答复|native-private|真实名字|北风|sessionId|题外/);
      assert.ok(message.length<=4000);
      const postRef=message.match(/「(试用第 \d+ 帖)」/)[1];
      const text=await ok(run({action:"transcript",postRef},reader));
      assert.equal(text.entries.at(-1).text,answer);
      if(many) {
        assert.match(message,/原文较长/);
        assert.doesNotMatch(message,/长答开始|长答结束|补问/);
      } else {
        assert.ok(message.includes(base.question)&&message.includes(base.redlines));
        assert.match(message,/私聊原问.*换个颜色？[\s\S]*回应 #2.*私聊原答.*先试红色/);
      }
    }
    assert.deepEqual(rooms,[]);
  }));

test("普通参与者收到完整长原话一次，独立复核不偷带上次原答，未指定的私聊不入提示",inHome(
  async({open,run,share,messages})=>{
    const prompts=[];
    const s=open({hosts:new Map([["model",{ask:async({question})=>{prompts.push(question);return {text:"试做"};}}]])});
    const {topicId}=await ok(run({...base,participants:[{host:"model",model:"test"}]}));
    const long="保留开头"+"图".repeat(160000)+"保留结尾";
    messages.push(q(3,"只谈选中的草稿"),a(3,long));
    await ok(share(topicId));
    for(const action of ["run","rethink"]) {
      await ok(run({action,topicId,requestId:action}));
      await s.settle(topicId);
    }
    assert.equal(prompts.length,2);
    assert.equal(prompts[0].includes(long),true);
    assert.equal(prompts[0].split("保留开头").length,2);
    assert.doesNotMatch(prompts[0],/未分享的私事|换个颜色|私人标题/);
    assert.doesNotMatch(prompts[1],/保留开头|保留结尾|只谈选中的草稿/);
    assert.ok(prompts.every(x=>x.includes(base.question)&&x.includes(base.redlines)));
  }));
