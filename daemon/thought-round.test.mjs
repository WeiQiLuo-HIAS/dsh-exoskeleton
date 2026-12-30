import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createThoughtService } from "./thought-service.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const ok=async result=>{
  const answer=await result;
  assert.equal(answer.ok,true,answer.error);
  return answer;
};
const first={host:"x",model:"alpha",effort:"low"};
const second={host:"y",model:"beta",effort:"high"};
const create={action:"create",question:"在外面怎么打开家里的文件？",requestId:"open"};
const read=topicId=>({action:"read",topicId});
function fixture(job,work,extra={}) {
  return async()=>{
    const exoHome=mkdtempSync(join(tmpdir(),"exo-thought-job-"));
    const calls=[];
    const drivers=[first,second].map(({host,model,effort})=>[host,{
      models:async()=>[{model,effort,label:"型号 "+model}],
      ask:async args=>{
        calls.push(args);
        const result=await job(args,calls.length);
        return {model,effort,proof:{runRef:"receipt-"+calls.length,selectionVerified:true},...result};
      },
    }]);
    const service=createThoughtService({exoHome,hosts:new Map(drivers),...extra});
    try{await work(service,calls);}
    finally{service.close();rmSync(exoHome,{recursive:true,force:true,maxRetries:3});}
  };
}

test("匿名首轮两份盲写并发交回，重试不重复分派，揭盲后才能对应型号与回执",async()=>{
  const started=Promise.withResolvers(),late=Promise.withResolvers();
  await fixture(async ({model})=>{
    if(model==="beta"){started.resolve();await late.promise;}
    return {text:model==="alpha"?"先看局域网":"查最近配对的电脑"};
  },async (s,calls)=>{
    const input={...create,preset:"pair",autoRun:true,anonymous:true,blindFirstRound:true};
    const results=await Promise.all([ok(s.run(input)),ok(s.run(input))]);
    const {topicId}=results[0];
    assert.equal(results[1].topicId,topicId);
    await started.promise;
    const waiting=await ok(s.run(read(topicId)));
    assert.equal(waiting.latestSeq,1);
    assert.equal(waiting.topic.rethinkBasis,undefined);
    assert.deepEqual(waiting.topic.progress.inputSeqs,[1]);
    assert.doesNotMatch(JSON.stringify(waiting),/先看局域网|alpha|beta|receipt-/);
    assert.equal((await s.run({action:"run",topicId,requestId:"extra"})).errorCode,"in_progress");
    late.resolve();await s.settle(topicId);
    const after=await ok(s.run(read(topicId)));
    assert.equal(after.topic.blindPending,false);
    assert.equal(after.latestSeq,3);
    assert.equal(after.topic.calls,2);
    assert.deepEqual(new Set(after.floors.slice(1).map(p=>p.text)),new Set(["先看局域网","查最近配对的电脑"]));
    assert.deepEqual(after.floors.slice(1).map(p=>p.inputSeqs),[[1],[1]]);
    assert.doesNotMatch(JSON.stringify(after),/alpha|beta|receipt-/);
    await ok(s.run({action:"conclude",topicId,requestId:"c",summary:"核对电脑",readUpToSeq:3}));
    const revealed=await ok(s.run({action:"reveal",topicId,requestId:"show"}));
    assert.deepEqual(new Set(revealed.floors.slice(1,3).map(p=>p.evidence.model)),new Set(["alpha","beta"]));
    assert.ok(revealed.participants.every(p=>p.evidence.selectionVerified&&!p.evidence.executionVerified));
    assert.equal(calls.length,2);
  })();
});

test("复核仅取原题、约束与明确事实。旧视角、依据明细、待核、发言、初判及前次结论不进入新上下文",
  fixture(async()=>({text:"从配对端只读响应开始"}),async(s,calls)=>{
    const input={...create,redlines:"仅限已配对设备",participants:[{...first,perspective:"旧角色立场"}]};
    const {topicId}=await ok(s.run(input));
    await ok(s.run({topicId,action:"post",requestId:"initial",text:"偏见初判"}));
    await ok(s.run({topicId,action:"post",requestId:"fact",text:"设备刚换网",detail:"隐藏观点",fact:true}));
    await ok(s.run({topicId,action:"post",requestId:"note",text:"保留旧文件",asOwner:true}));
    await ok(s.run({topicId,action:"verify",requestId:"verify",summary:"未证实猜想"}));
    await ok(s.run({topicId,action:"conclude",summary:"先前结论",readUpToSeq:4,requestId:"previous"}));
    await ok(s.run({topicId,action:"rethink",requestId:"again"}));
    await s.settle(topicId);
    assert.equal(calls.length,1);
    const {question}=calls[0];
    for(const text of [input.question,input.redlines,"设备刚换网","保留旧文件"])assert.ok(question.includes(text));
    assert.doesNotMatch(question,/偏见初判|旧角色立场|隐藏观点|未证实猜想|先前结论|alpha|#\d/);
    const result=await ok(s.run(read(topicId)));
    assert.equal(result.floors.at(-1).kind,"rethink");
    assert.equal(result.floors.at(-1).baseCutoffSeq,5);
    assert.deepEqual(result.floors.at(-1).inputSeqs,[1,3,4]);
    assert.deepEqual(result.topic.rethinkBasis,{inputSeqs:[1,3,4],optionalSeqs:[2]});
    assert.equal(result.conclusion.stale,true);
  }));

test("两个审阅者串行也只看同一版，汇报期间追加的新条件使本次结论过期",async()=>{
  const reviewer=Promise.withResolvers(),next=Promise.withResolvers();
  const reporting=Promise.withResolvers(),finish=Promise.withResolvers();
  await fixture(async (_args,n)=>{
    if(n===1){reviewer.resolve();await next.promise;}
    if(n===3){reporting.resolve();await finish.promise;}
    return {text:["设备必须开机","旧配对信息已失效","先核对配对"][n-1]};
  },async(s,calls)=>{
    const {topicId,participants}=await ok(s.run({...create,participants:[first,{...second,perspective:"旧观点"}]}));
    await ok(s.run({action:"post",topicId,requestId:"fact",text:"现场已连接",fact:true}));
    await ok(s.run({action:"conclude",topicId,reporterSeat:participants[1].id,requestId:"report"}));
    await reviewer.promise;
    await ok(s.run({action:"verify",topicId,summary:"新核对项",requestId:"verify"}));
    next.resolve();await reporting.promise;
    assert.equal(calls[0].question,calls[1].question);
    assert.doesNotMatch(calls[1].question,/旧观点|设备必须开机|新核对项/);
    assert.equal(calls[2].model,second.model);
    for(const term of ["设备必须开机","旧配对信息已失效","新核对项"])assert.ok(calls[2].question.includes(term));
    await ok(s.run({action:"post",topicId,requestId:"late",text:"电脑实际已关机",asOwner:true}));
    finish.resolve();await s.settle(topicId);
    const final=await ok(s.run(read(topicId)));
    assert.equal(final.conclusion.readUpToSeq,4);
    assert.equal(final.conclusion.stale,true);
    assert.equal(final.state,"open");
    assert.deepEqual(final.conclusion.unresolvedItems,["新核对项"]);
    assert.equal(final.topic.calls,3);
    assert.equal((await s.run({topicId,action:"return",requestId:"send"})).ok,false);
  },{capacity:()=>1})();
});

test("只承认实际返回的席位。错误型号或空白答卷不会冒充完整双人意见",
  fixture(async ({model})=>model==="alpha"?{text:"可以试试查配对"}:{model:"wrong",text:"误代答",verified:true},
    async(s,calls)=>{
      const {topicId}=await ok(s.run({...create,participants:[first,second]}));
      await ok(s.run({action:"conclude",topicId,requestId:"synthesize"}));
      await s.settle(topicId);
      const final=await ok(s.run(read(topicId)));
      assert.equal(calls.length,2);
      assert.equal(final.state,"open");
      assert.equal(final.conclusion,undefined);
      assert.equal(final.participants[1].state,"failed");
      assert.equal(final.participants[1].evidence.verified,false);
      assert.doesNotMatch(JSON.stringify(final),/误代答/);
    }));

test("限额按实际调用计算。额度不够时不会先发出半轮，不得把空人工结论当成自动派活",
  fixture(async()=>({text:"PASS"}),async(s,calls)=>{
    const budget={maxCalls:2,maxRounds:1,timeoutSec:30};
    const {topicId}=await ok(s.run({...create,participants:[first,second],budget}));
    const summarize={topicId,action:"conclude",requestId:"go"};
    assert.equal((await s.run(summarize)).errorCode,"budget_exhausted");
    assert.equal((await s.run({...summarize,summary:"",readUpToSeq:1})).errorCode,"invalid_input");
    assert.equal(calls.length,0);
    await ok(s.run({action:"run",topicId,requestId:"begin"}));
    await s.settle(topicId);
    const result=await ok(s.run(read(topicId)));
    assert.equal(result.latestSeq,1);
    assert.equal(result.topic.rounds,1);
    assert.equal(result.topic.calls,2);
    assert.equal((await s.run({action:"run",topicId,requestId:"over"})).errorCode,"budget_exhausted");
    assert.equal(calls.length,2);
  }));

test("暂停撤销排队席位，等待中的旧模型晚答不会覆盖恢复后的新楼",async()=>{
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  await fixture(async ({signal},n)=>{
    if(n===1){started.resolve();await finish.promise;assert.equal(signal.aborted,true);}
    return {text:n===1?"丢弃的迟答":"新的选择"};
  },async (s,calls)=>{
    const {topicId,participants}=await ok(s.run({...create,participants:[first,second],autoRun:true}));
    await started.promise;
    const stopped=await ok(s.run({topicId,action:"pause",requestId:"pause"}));
    assert.equal(stopped.state,"paused");
    assert.equal(stopped.topic.calls,1);
    assert.equal(calls[0].signal.aborted,true);
    await ok(s.run({topicId,action:"resume",requestId:"resume"}));
    await ok(s.run({topicId,action:"run",seatIds:[participants[1].id],requestId:"next"}));
    finish.resolve();
    await s.settle(topicId);
    const answer=await ok(s.run(read(topicId)));
    assert.deepEqual(answer.floors.map(p=>p.text),[create.question,"新的选择"]);
    assert.equal(calls.length,2);
    assert.equal(calls[1].model,second.model);
  },{capacity:()=>1})();
});

test("第一席没有按时完成也不会继续占用下一席的额度。恢复后须主动再请",
  fixture(async ({signal})=>{
    await new Promise(resolve=>signal.addEventListener("abort",resolve,{once:true}));
    return {text:"不应显示"};
  },async(s,calls)=>{
    const {topicId}=await ok(s.run({...create,budget:{timeoutSec:1},autoRun:true,participants:[first,second]}));
    await s.settle(topicId);
    const timed=await ok(s.run(read(topicId)));
    assert.equal(timed.state,"paused");
    assert.equal(timed.latestSeq,1);
    assert.equal(calls.length,1);
    await ok(s.run({topicId,action:"resume",requestId:"resume"}));
    assert.equal(calls.length,1);
  },{capacity:()=>1}));

test("盲写与匿名可分别使用。执行被拒不会自动公开另一位的首答",
  fixture(async()=>({text:"待公开"}),async (s,calls)=>{
    const {topicId}=await ok(s.run({...create,autoRun:true,blindFirstRound:true,participants:[first,second]}));
    await s.settle(topicId);
    const before=await ok(s.run(read(topicId)));
    assert.equal(before.topic.anonymous,false);
    assert.equal(before.topic.blindPending,true);
    assert.equal(before.participants[0].model,"alpha");
    assert.doesNotMatch(JSON.stringify(before),/待公开/);
    const opened=await ok(s.run({action:"unseal",topicId,requestId:"done"}));
    assert.equal(opened.floors[1].text,"待公开");
    assert.equal(calls.length,1);
  },{allow:(_t,s)=>({allowed:s?.host!=="y"})}));

test("匿名发言不能凭文字或自选 kind 冒充题面事实；只有发起人明确附上的事实才参与独立重审",
  fixture(async()=>({text:"只核对这条事实"}),async(s,calls)=>{
    const visitor={hostId:"host",sessionId:"somebody"};
    const {topicId}=await ok(s.run({...create,anonymous:true,participants:[first,visitor]}));
    const message={action:"post",topicId,text:"事实：他一定关机了",requestId:"guess",kind:"fact",anonymous:true};
    const opinion=await ok(s.run(message,visitor));
    assert.equal(opinion.floor.kind,"post");
    assert.equal((await s.run({...message,fact:true,requestId:"guess-2"},visitor)).ok,false);
    assert.equal((await s.run({...message,fact:"false",requestId:"guess-3"})).ok,false);
    await ok(s.run({...message,fact:true,text:"刚刚切换到蜂窝网",requestId:"fact"}));
    await ok(s.run({action:"rethink",topicId,requestId:"independent"}));
    await s.settle(topicId);
    assert.match(calls[0].question,/刚刚切换到蜂窝网/);
    assert.doesNotMatch(calls[0].question,/他一定关机了|somebody/);
  }));

test("首位审阅已交后补充条件，最终汇报看到新条件但不会把它计入两位独立审阅范围",async()=>{
  const secondThinking=Promise.withResolvers(),release=Promise.withResolvers();
  await fixture(async(_args,n)=>{
    if(n===2){secondThinking.resolve();await release.promise;}
    return {text:["先查屏幕","先查网络","新条件需另验"][n-1]};
  },async(s,calls)=>{
    const {topicId}=await ok(s.run({...create,participants:[first,second]}));
    await ok(s.run({action:"conclude",topicId,requestId:"review"}));
    await secondThinking.promise;
    const update=await ok(s.run({action:"post",topicId,text:"屏幕已经熄灭",fact:true,requestId:"revision"}));
    assert.equal(update.seq,3);
    release.resolve();await s.settle(topicId);
    const report=await ok(s.run(read(topicId)));
    assert.equal(calls[0].question,calls[1].question);
    assert.ok(calls[2].question.includes("屏幕已经熄灭"));
    assert.equal(calls[2].question.split("独立审阅至 #1").length,3);
    assert.deepEqual(report.floors.filter(p=>p.kind==="challenge").map(p=>p.baseCutoffSeq),[1,1]);
    assert.equal(report.conclusion.reviewedUpToSeq,1);
    assert.equal(report.conclusion.hasNewInputAfterReview,true);
    assert.equal(report.conclusion.readUpToSeq,4);
    assert.equal(report.conclusion.stale,false);
  },{capacity:()=>1})();
});

test("只有选中的预算变更进入本次复核，两位排队者与回复均锁定同一份材料",async()=>{
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  await fixture(async(_args,n)=>{
    if(n===3){started.resolve();await finish.promise;}
    return {text:n<=2?"旧建议选 A":"重新估算"};
  },async(s,calls)=>{
    const {topicId}=await ok(s.run({...create,question:"预算 80 元，室内场地如何选？",
      participants:[first,second],autoRun:true,blindFirstRound:true,anonymous:true}));
    await s.settle(topicId);
    for(const item of calls)assert.doesNotMatch(item.question,/60 元/);
    const changed=await ok(s.run({action:"post",topicId,requestId:"budget",
      text:"现在最多 60 元",detail:"最好仍选 A"}));
    assert.equal(changed.seq,4);
    await ok(s.run({action:"post",topicId,requestId:"opinion",text:"我想改去公园"}));
    const before=await ok(s.run(read(topicId)));
    assert.deepEqual(before.topic.rethinkBasis,{inputSeqs:[1],optionalSeqs:[4,5]});
    const request={action:"rethink",topicId,conditionSeqs:[4,4],requestId:"choose"};
    const accepted=await ok(s.run(request));
    assert.deepEqual(accepted.topic.progress.inputSeqs,[1,4]);
    assert.equal(accepted.topic.progress.waiting,2);
    await started.promise;
    try {
      const live=await ok(s.run(read(topicId)));
      assert.equal(live.topic.progress.waiting,1);
      assert.equal(live.topic.progress.running,1);
      await ok(s.run({action:"post",topicId,requestId:"late",text:"临时又降至 50 元",fact:true}));
      assert.equal((await ok(s.run(request))).replay,true);
    } finally {finish.resolve();}
    await s.settle(topicId);
    assert.equal(calls.length,4);
    assert.equal(calls[2].question,calls[3].question);
    assert.equal(calls[2].question.split("现在最多 60 元").length,2);
    assert.doesNotMatch(calls[2].question,/旧建议|最好仍选|公园|50 元|同伴/);
    const after=await ok(s.run({...read(topicId),afterSeq:6}));
    assert.equal(after.topic.progress,undefined);
    assert.deepEqual(after.floors.map(p=>[p.baseCutoffSeq,p.inputSeqs]),[[5,[1,4]],[5,[1,4]]]);
    assert.deepEqual(after.topic.rethinkBasis,{inputSeqs:[1,6],optionalSeqs:[4,5]});
    await ok(s.run({action:"rethink",topicId,requestId:"default",seatIds:[after.participants[0].id]}));
    await s.settle(topicId);
    assert.doesNotMatch(calls[4].question,/60 元/);
    assert.match(calls[4].question,/50 元/);
  },{capacity:()=>1})();
});

test("普通参与者、未公开楼号、模型旧稿及错动作不能更改独立复核材料",
  fixture(async()=>({text:"首答"}),async(s,calls)=>{
    const peer={hostId:"visitor",sessionId:"first"};
    const {topicId}=await ok(s.run({...create,participants:[first,peer]}));
    const post=await ok(s.run({action:"post",topicId,requestId:"a",text:"补充"}));
    const target=post.participants[0].id;
    await ok(s.run({topicId,action:"run",seatIds:[target],requestId:"run"}));
    await s.settle(topicId);
    const request={topicId,action:"rethink",conditionSeqs:[2],requestId:"pick"};
    assert.equal((await s.run(request,peer)).errorCode,"not_manager");
    for(const conditionSeqs of [[3],[99],[0],["2"],true,null])
      assert.equal((await s.run({...request,conditionSeqs})).errorCode,"invalid_condition");
    assert.equal((await s.run({...request,action:"run"})).errorCode,"invalid_condition");
    assert.equal((await ok(s.run(read(topicId)))).topic.calls,1);
    assert.equal(calls.length,1);
  }));
