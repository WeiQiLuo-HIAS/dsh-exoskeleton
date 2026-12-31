import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDialogue, readDiscussion, readInvitedReply } from "./thought-dialogue-source.mjs";
import { fingerprint } from "./thought-store.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import { closeCodexReadChannels } from "./codex-mobile-read.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const target = {hostId:"codex",sessionId:randomUUID()};
const question = (id,text,extra={}) => ({id,text,role:"user",phase:"user",...extra});
const reply = (id,text,extra={}) => ({id,text,role:"assistant",phase:"final_answer",...extra});
const room = "【@你】同事 在「讨论群」回复你：\n这是群消息";
const readRows = (rows,size=2) => async ({cursor}) => {
  const end=cursor?Number(cursor):rows.length, start=Math.max(0,end-size);
  return {ok:true,...target,messages:rows.slice(start,end),...(start?{nextCursor:String(start)}:{})};
};
const code = errorCode => ({errorCode});
async function isolated(t) {
  const base = await mkdtemp(join(tmpdir(),"exo-discussion-visible-"));
  const cleanup=()=>rm(base,{recursive:true,force:true});
  if(t.after)t.after(cleanup);else t.onTestFinished(cleanup);
  return base;
}

test("受邀会话核对逐字邀请和同轮终答，跨页也认直插原文与宿主已剥掉的投递信封",async()=>{
  const text="邀请你参与讨论。外骨骼「一起想想」的「试用第 1 帖」，截至第 2 楼。\n原题原答";
  const query={...target,invitationHash:fingerprint(text)};
  const turn={turnId:"t",turnStatus:"completed"};
  const direct=question("in",text,turn);
  const rendered=reply("in",text,{...turn,phase:"commentary",origin:"collaboration",relayMeta:{isInternalRelay:true}});
  const wrapped=question("in","外骨骼项目 29b1cf9436a30398（测试）收到来自 codex 的协作消息 SD-example5-abc。\n\n消息正文：\n"+text,turn);
  const windows=question("in","  "+text.replace(/\n/g,"\r\n")+"\r\n",turn);
  const progress=reply("p","进度",{...turn,phase:"commentary"});
  const tool={role:"tool",text:"工具结果",toolCallId:"call",turnId:"t"};
  const final=reply("a","  给发帖人的终答\n    格式保留\n",turn);
  for (const invitation of [direct,rendered,wrapped,windows]) {
    const read=readRows([question("old","更早私聊"),invitation,progress,tool,final],4);
    let calls=0;
    assert.deepEqual(await readInvitedReply(query,q=>{calls++;return read(q);}),{text:final.text});
    assert.equal(calls,1);
  }
  const winHash=fingerprint(text.replace(/\n/g,"\r\n"));
  assert.deepEqual(await readInvitedReply({...query,invitationHash:winHash},readRows([direct,final])),{text:final.text});
  const ag={hostId:"antigravity",sessionId:randomUUID()};
  assert.deepEqual(await readInvitedReply({...query,...ag},async()=>({...ag,ok:true,scope:"native",
    messages:[question("in",text),reply("a","对应原答")]})),{text:"对应原答"});
  const later=[question("next","私聊新题",{turnId:"new"}),reply("n","只回复私聊",{turnId:"new"})];
  assert.deepEqual(await readInvitedReply(query,readRows([direct,final,...later],4)),{text:final.text});
  const rows=[direct,progress,final];
  let calls=0;
  assert.deepEqual(await readInvitedReply(query,q=>{calls++;return readRows(rows,2)(q);}),{text:final.text});
  assert.equal(calls,2);
  const many=[direct,...Array.from({length:25},(_,i)=>({...progress,id:"progress"+i})),final];
  assert.deepEqual(await readInvitedReply(query,readRows(many,4)),{text:final.text});
  many.splice(3,0,question("x","这是另一件事",turn));
  assert.equal(await readInvitedReply(query,readRows(many,4)),undefined);
});

test("邀请未核实或后面插进其他信息时不取私聊终答，Codex 缺少同轮凭据不能带回",async()=>{
  const text="邀请你参与讨论。请在当前会话按帖号打开外骨骼「一起想想」的「试用第 9 帖」。";
  const query={...target,invitationHash:fingerprint(text)};
  const invitation=question("in",text,{turnId:"t"});
  const answer=reply("a","不应带回",{turnId:"t",turnStatus:"completed"});
  const interlopers=[question("q","另一个问题",{turnId:"t"}),question("r",room,{turnId:"t"}),question("x","<codex_delegation>转发"),
    {role:"tool",text:"转交同事",origin:"relay"},reply("p","转发",{phase:"commentary",origin:"collaboration"}),
    question("other","外骨骼「一起想想」的「试用第 3 帖」有了新回复。\n正文")];
  for (const row of interlopers)
    assert.equal(await readInvitedReply(query,readRows([invitation,row,answer],3)),undefined);
  for (const rows of [
    [invitation,{...answer,turnId:"other"}],[question("in",text),reply("a","缺少轮次")],
    [{...invitation,text:text+"额外转述"},answer],[{...invitation,pendingSync:true},answer],
    [invitation,{...answer,turnStatus:"inProgress"}],[invitation,{...answer,turnStatus:"interrupted"}],
    [invitation,{...answer,hidden:true}],[invitation,{...answer,truncated:true}],
    [invitation,{...answer,phase:"commentary"}],[invitation,answer,{...invitation,id:"again"}]
  ]) assert.equal(await readInvitedReply(query,readRows(rows,4)),undefined);
  const native=readRows([invitation,answer]);
  for (const invalid of [{sessionId:"other"},{scope:"relay"},{incomplete:true}])
    assert.equal(await readInvitedReply(query,async q=>({...await native(q),...invalid})),undefined);
  assert.equal(await readInvitedReply(query,async()=>{throw Error("unavailable");}),undefined);
});

test("已入账的问题立即可读，跨页补充、迟到终答和更正各接一次，沿用原问编号",async()=>{
  const rows=[question("q","原问",{turnId:"one",turnStatus:"inProgress"}),
    reply("progress","进度",{phase:"commentary",turnId:"one"}),
    reply("unfinished","还在写",{turnId:"one",turnStatus:"inProgress"})];
  const run=after=>readDiscussion({...target,after},readRows(rows,1));
  const {lines:[q]}=await run();
  assert.deepEqual((await run()).lines,[{id:q.id,text:"原问",user:true}]);
  assert.deepEqual((await readDialogue(target,readRows(rows))).turns,[]);
  assert.deepEqual(await run(q.id),{lines:[]});
  rows.pop();
  rows.push(question("more","补充",{turnId:"one",turnStatus:"inProgress"}));
  const {lines:[more]}=await run(q.id);
  assert.deepEqual(more,{id:more.id,text:"补充",user:true,parentId:q.id});
  for (const row of rows) row.turnStatus="completed";
  rows.push(reply("a","原答",{turnId:"one",turnStatus:"completed"}));
  const {lines:[a]}=await run(more.id);
  assert.deepEqual(a,{id:a.id,text:"原答",user:false,parentId:more.id});
  assert.deepEqual(await run(),{lines:[q,more,a]});
  assert.deepEqual(await run(q.id),{lines:[more,a]});
  rows.push(reply("fix","更正",{turnId:"one"}),question("again","原问",{turnId:"two"}),
    reply("again-a","原答",{turnId:"two"}));
  const {lines:delta}=await run(a.id);
  assert.deepEqual(delta.map(m=>m.text),["更正","原问","原答"]);
  assert.equal(delta[0].parentId,more.id);
  assert.notEqual(delta[1].id,q.id);
  assert.equal(delta[1].parentId,undefined);
  assert.equal(delta[2].parentId,delta[1].id);
  assert.deepEqual(await run(delta[2].id),{lines:[]});
  assert.deepEqual((await run()).lines,[q,more,a,...delta]);
});

test("整条会话不受预览限制，按原问或原答定位时只回到最近一问，不带同轮早先的内容",async()=>{
  const rows=Array.from({length:16},(_,i)=>[question("q"+i,"同问 "+i),reply("a"+i,"同答 "+i)]).flat();
  rows.splice(-1,0,question("more","末轮补充"));
  const run=options=>readDiscussion({...target,...options},readRows(rows,3));
  const {lines}=await run();
  assert.equal(lines.length,33);
  assert.deepEqual(await run({preview:true}),{lines:lines.slice(16),hasEarlier:true});
  assert.deepEqual(await run({from:"同问"}),{lines:lines.slice(-3)});
  assert.deepEqual(await run({from:"同答 14"}),{lines:lines.slice(28)});
  const {parentId,...more}=lines.at(-2);
  assert.equal(parentId,lines.at(-3).id);
  for (const options of [{from:"末轮补充"},{from:"同答 15"},{messageId:"more"},
    {messageId:"a15"},{messageId:lines.at(-1).id}])
    assert.deepEqual(await run(options),{lines:[more,lines.at(-1)]});
  assert.deepEqual(await run({messageId:lines[5].id}),{lines:lines.slice(4)});
  assert.deepEqual(await run({after:lines[0].id}),{lines:lines.slice(1)});
  for (const options of [{from:"找不到的原句"},{messageId:"不存在"}])
    await assert.rejects(run(options),code("dialogue_not_found"));
  await assert.rejects(run({from:"同问",messageId:"a1"}),code("invalid_input"));
  rows.at(-1).text="原文被替换";
  await assert.rejects(run({after:lines.at(-1).id}),code("dialogue_source_changed"));
});

test("只读真实输入和对应的公开终答，协作回执、工具、未送达和中止残答都不能接在原问下",async()=>{
  const rows=[
    question("q","先问",{turnId:"one"}),question("g",room,{turnId:"one"}),
    reply("ack","群答",{turnId:"one"}),question("e","<codex_delegation>协作转发"),
    reply("r","同事回执"),question("c","另一封",{origin:"collaboration"}),reply("ca","回信"),
    question("notice","外骨骼「一起想想」的「正式第 6 帖」有了新回复。\n普通正文"),reply("ack2","回执"),
    question("no","未入账",{pendingSync:true}),reply("noa","未同步"),
    question("failed","未送达",{failedSend:true}),reply("failed-a","错误"),
    question("hidden","不可见",{visible:false}),reply("hidden-a","错误"),
    question("stop","已问后中止",{turnId:"two",turnStatus:"interrupted"}),
    reply("interrupted","残答",{turnId:"two",turnStatus:"interrupted"}),
    reply("orphan","异轮答",{turnId:"another"}),
    question("last","继续"),{role:"tool",text:"日志"},reply("p","过程",{phase:"commentary"}),
    reply("a","  对机主的原答\n\n    缩进\n")
  ];
  const reader=readRows(rows,1);
  const {lines}=await readDiscussion(target,reader);
  assert.deepEqual(lines.map(l=>l.text),["先问","已问后中止","继续",rows.at(-1).text]);
  assert.equal(lines.at(-1).parentId,lines[2].id);
  for (const options of [{messageId:"ack"},{from:"同事回执"},{messageId:"p"}])
    await assert.rejects(readDiscussion({...target,...options},reader),code("dialogue_not_found"));
  rows.push(question("new","缺失",{truncated:true}));
  assert.deepEqual(await readDiscussion({...target,after:lines.at(-1).id},reader),{lines:[],incomplete:true});
  await assert.rejects(readDiscussion(target,async q=>({...await reader(q),scope:"relay"})),code("dialogue_unavailable"));
});

test("缺口两边保留能核对的原话，不跨缺口挂答，不把找不到的起点改为整条会话",async()=>{
  const rows=[question("q","开头"),reply("a","第一答"),question("broken","无法还原",{truncated:true}),
    reply("orphan","不能孤立导入"),question("later","新问题"),reply("last","新答")];
  const reader=readRows(rows,2);
  const {lines,incomplete}=await readDiscussion(target,reader);
  assert.equal(incomplete,true);
  assert.deepEqual(lines.map(l=>l.text),["开头","第一答","新问题","新答"]);
  assert.deepEqual(await readDiscussion({...target,after:lines[1].id},reader),{lines:lines.slice(2),incomplete:true});
  for (const options of [{messageId:"broken"},{from:"无法还原"}])
    await assert.rejects(readDiscussion({...target,...options},reader),code("dialogue_not_found"));
  const lostPage=async q=>q.cursor?{ok:false,reason:"temporary_failure"}:reader(q);
  assert.deepEqual(await readDiscussion(target,lostPage),{lines:lines.slice(2),incomplete:true});
  assert.deepEqual(await readDiscussion({...target,from:"新答"},lostPage),{lines:lines.slice(2)});
  await assert.rejects(readDiscussion({...target,from:"开头"},lostPage),code("dialogue_unavailable"));
  await assert.rejects(readDiscussion(target,async q=>q.cursor?{ok:false,reason:"stale_cursor"}:reader(q)),
    code("dialogue_source_changed"));
});

test("不同轮次的同一句原话各留一份，同轮补充和终答跨页保留，不带协作、进度与工具",async()=>{
  const rows=[
    question("0","无答被中断",{turnId:"old"}), reply("1","孤立回答",{turnId:"other"}),
    question("2","再想想"),reply("p","内部进展",{phase:"commentary"}),
    {role:"tool",text:"命令执行日志"},{role:"system",text:"同事指令"},
    question("3","先别预设结论"),reply("4","  原答\n\n    代码缩进\n",{attachments:[{path:"机密"}]}),
    question("5","再想想"),reply("6","  原答\n\n    代码缩进\n"),
    question("7","不归到下一答"),question("8",room),reply("9","群回信"),
    question("10","工作台提示",{relayMeta:{isInternalRelay:true}}),reply("11","回执"),
    question("12","隐藏",{hidden:true}),reply("13","隐藏回答"),
    question("14","隐私",{private:true}),reply("15","隐私回答"),
    question("16","协作",{origin:"collaboration"}),reply("17","协作回答"),
    question("18","停止",{turnStatus:"interrupted"}),reply("19","半截",{turnStatus:"interrupted"}),
    question("20","只发未落盘",{pendingSync:true}),reply("21","未落盘"),
    question("22","刚提问"),reply("23","仍在写",{phase:"commentary"}),
  ];
  const {turns}=await readDialogue(target,readRows(rows,1));
  assert.equal(turns.length,2);
  assert.deepEqual(turns[0].inputs,[{id:"2",text:"再想想"},{id:"3",text:"先别预设结论"}]);
  assert.deepEqual(turns[1].inputs,[{id:"5",text:"再想想"}]);
  assert.deepEqual(turns[0].answer,{id:"4",text:"  原答\n\n    代码缩进\n"});
  assert.equal(turns[0].answer.text,turns[1].answer.text);
  assert.notEqual(turns[0].id,turns[1].id);
  assert.deepEqual((await readDialogue(target,readRows(rows,24))).turns,turns);
});

test("翻早前原话、重新核对所选轮、再读新增，跨页不依赖上次游标或正文",async()=>{
  const rows=Array.from({length:41},(_,i)=>[question("q"+i,"同问"),reply("a"+i,"同答")]).flat();
  const run=args=>readDialogue({...target,...args},readRows(rows,5));
  const first=await run({});
  assert.equal(first.turns.length,8);
  assert.equal(first.nextBeforeId,first.turns[0].id);
  assert.equal(first.turns[0].answer.id,"a33");
  const before=await run({beforeId:first.nextBeforeId,limit:33});
  assert.equal(before.nextBeforeId,undefined);
  assert.equal(before.turns.at(-1).answer.id,"a32");
  assert.equal(before.turns[0].answer.id,"a0");
  const oldest=before.turns[0].id;
  assert.equal((await run({afterId:oldest,limit:1})).turns.length,40);
  assert.equal((await run({throughId:oldest})).turns.length,41);
  assert.deepEqual((await run({afterId:first.turns.at(-1).id})).turns,[]);
  rows.push(question("next","临时补问"));
  assert.deepEqual((await run({afterId:first.turns.at(-1).id})).turns,[]);
  rows.push(reply("next-a","补答"));
  assert.equal((await run({afterId:first.turns.at(-1).id})).turns[0].answer.text,"补答");
  rows[1].text="已变更";
  for(const key of ["beforeId","afterId","throughId"])
    await assert.rejects(run({[key]:oldest}),code("dialogue_source_changed"));
  await assert.rejects(run({beforeId:oldest,afterId:oldest}),code("invalid_input"));
});

test("来源变更、冒用转发记录、含截断正文时均不会静默当成本轮完整问答",async()=>{
  const rows=[question("q","原题"),reply("a","原答")], read=readRows(rows);
  const anchor=(await readDialogue(target,read)).turns[0].id;
  rows.push(question("q2","节选"),reply("a2","仅为头尾",{truncated:true}),
    question("q3","新问题"),reply("a3","新答"));
  const latest=await readDialogue(target,read);
  assert.ok(latest.incomplete);
  assert.deepEqual(latest.turns.map(t=>t.answer.text),["原答","新答"]);
  await assert.rejects(readDialogue({...target,afterId:anchor},read),code("dialogue_incomplete"));
  await assert.rejects(readDialogue(target,async query=>({...await read(query),scope:"relay"})),code("dialogue_unavailable"));
  await assert.rejects(readDialogue(target,async query=>({...await read(query),sessionId:"another"})),code("dialogue_source_changed"));
  await assert.rejects(readDialogue(target,async query=>({...await read(query),nextCursor:"2"})),code("dialogue_source_changed"));
  await assert.rejects(readDialogue(target,async()=>{throw Error("内部路径");}),code("dialogue_unavailable"));
});

test("一轮输入连遇多封协作来信。孤立回执不串给机主，机主主动引用原话逐字保留",async()=>{
  const rows=[
    question("q","第一句",{turnId:"one"}),
    reply("peer","转发的正文",{turnId:"one",phase:"commentary",origin:"collaboration"}),
    reply("notice","另一封",{turnId:"one",phase:"commentary",relayMeta:{isInternalRelay:true}}),
    reply("ack","同伴收到",{turnId:"one"}),
    question("q2","反重力 在「设计」回复你：\n这段话怎么看？",{turnId:"two"}),
    question("q3",room,{origin:"mobile",turnId:"two"}),reply("a","我的答复",{turnId:"two"})
  ];
  const {turns}=await readDialogue(target,readRows(rows,1));
  assert.equal(turns.length,1);
  assert.deepEqual(turns[0].inputs.map(m=>m.text),[rows[4].text,room]);
  assert.equal(turns[0].answer.text,"我的答复");
});

test("反重力截断提示不会因回执增强丢失，遇到宿主跳行不自动分享",async()=>{
  const workspaceDir=tmpdir(),sessionId=randomUUID(),hostId="antigravity";
  const scope={workspaceDir,hostId,sessionId};
  let skipped=false;
  const reader=query=>getSessionHistory(query,{dirs:[workspaceDir],readAgHistory:async()=>({
    ok:true,...scope,skipped,rows:[{...question("q","头一问"),pos:1},{...reply("a","头一答"),pos:2},
      {...question("q","外骨骼项目 29b1cf9436a30398（测试）收到来自 codex 的协作消息 SD-example5-abc。\n\n消息正文：\n内部文字"),pos:3},
      {...reply("a","只回同伴"),pos:4}]
  })});
  const original=await readDialogue(scope,reader);
  assert.equal(original.turns.length,1);
  assert.deepEqual((await readDiscussion(scope,reader)).lines.map(l=>l.text),["头一问","头一答"]);
  skipped=true;
  const preview=await readDialogue(scope,reader);
  assert.ok(preview.incomplete);
  assert(!JSON.stringify(preview).includes("内部文字"));
  await assert.rejects(readDialogue({...scope,afterId:original.turns[0].id},reader),code("dialogue_incomplete"));
  const partial=await readDiscussion(scope,reader);
  assert.equal(partial.incomplete,true);
  assert.deepEqual(partial.lines.map(l=>l.text),["头一问","头一答"]);
});

test("同一原件的短期图片令牌改变，问答编号不变。手机展示分段跨页不会污染原文",async()=>{
  const workspaceDir=tmpdir(),sessionId=randomUUID(),hostId="dsh";
  const scope={workspaceDir,hostId,sessionId};
  let token="0";
  const long="【分段 2/3】\n正文🙂\n".repeat(17500);
  const reader=query=>getSessionHistory(query,{dirs:[workspaceDir],sessionRelay:{readDshHistory:async({through})=>({
    ok:true,...scope,sourceRef:"same-source",rows:[
      {...question("q","题面"),pos:1,attachments:[{name:"图.png",kind:"image",mediaToken:"sm_"+token.repeat(32)}]},
      {...reply("a",long),pos:2}
    ].filter(r=>through==null||r.pos<=through)
  })}});
  const turns=(await readDialogue(scope,reader)).turns;
  assert.equal(turns.length,1);
  assert.equal(turns[0].answer.text,long);
  assert.equal(turns[0].inputs[0].text,"题面");
  assert(!JSON.stringify(turns).includes("sm_"));
  const page=await reader(scope);
  assert(page.nextCursor && page.messages.length>1);
  const messageId=page.messages[0].id;
  const discussion=await readDiscussion({...scope,messageId},reader);
  assert.deepEqual(discussion.lines.map(l=>l.text),["题面",long]);
  assert(!JSON.stringify(discussion).includes("sm_"));
  token="1";
  assert.deepEqual((await readDialogue(scope,reader)).turns,turns);
  assert.deepEqual(await readDiscussion(scope,reader),discussion);
  assert.deepEqual(await readDiscussion({...scope,after:discussion.lines[0].id},reader),
    {lines:discussion.lines.slice(1)});
});

test("反重力按完整可见行保留超出手机上限的原文，避开进度、工具、中断、无原文的节选",async t=>{
  const base=await isolated(t), workspaceDir=join(base,"work"), exoHome=join(base,"hub"), root=join(base,".gemini");
  const hostId="antigravity",sessionId=randomUUID(),scope={sessionId,hostId,workspaceDir};
  const log=join(root,hostId,"brain",sessionId,".system_generated","logs");
  for(const dir of [workspaceDir,exoHome,log])await mkdir(dir,{recursive:true});
  const line=(type,body,extra={})=>(type==="ask" ? {type:"USER_INPUT",source:"USER_EXPLICIT",content:body,...extra}
    : {type:"PLANNER_RESPONSE",source:"MODEL",response:body,...extra});
  const long="全文开头\n"+"上".repeat(45000)+"要保留的中间段"+"下".repeat(45000)+"\n全文结束";
  const rows=[line("ask","<USER_REQUEST>真实问题</USER_REQUEST>",{step_index:1}),
    line("answer","过程",{status:"RUNNING",step_index:2}),
    {type:"TOOL_CALL",source:"MODEL",input:"内部",step_index:3},
    line("answer","短节选",{step_index:4,truncated_fields:["response"]}),
    line("ask","中止的问题"),line("answer","中断后的尾巴",{status:"INTERRUPTED"}),
    line("ask",room),line("answer","协作回执"),line("ask","后来补问"),line("answer","短答原文")];
  const persist=async(name,records)=>writeFile(join(log,name),records.map(r=>JSON.stringify(r)).join("\n")+"\n");
  await persist("transcript.jsonl",rows);
  const source=createAgVisibleSource({root,exoHome,workspaces:()=>[workspaceDir]});
  const reader=q=>getSessionHistory(q,{dirs:[workspaceDir],readAgHistory:source.read});
  const partial=await readDialogue(scope,reader);
  assert.ok(partial.incomplete);
  assert.deepEqual(partial.turns.map(t=>t.answer.text),["短答原文"]);
  await persist("transcript_full.jsonl",rows.map((row,i)=>i===3?line("answer",long,{step_index:4}):row));
  const page=await reader(scope);
  assert(!JSON.stringify(page).includes("要保留的中间段"));
  const {turns}=await readDialogue(scope,reader);
  assert.equal(turns.length,2);
  assert.equal(turns[0].inputs[0].text,"真实问题");
  assert.equal(turns[0].answer.text,long);
  assert.equal(turns[1].inputs[0].text,"后来补问");
  assert.equal(turns[1].answer.text,"短答原文");
  assert.deepEqual((await readDiscussion(scope,reader)).lines.map(l=>l.text),
    ["真实问题",long,"中止的问题","后来补问","短答原文"]);
});

test("模拟真实 Codex 只读协议，跨 24 条保留同轮补问和超长原文，过滤停止、执行中与异轮答复",async t=>{
  const exoHome=await isolated(t),file=join(exoHome,"fake-codex.exe");
  const rows=[], headers=[], calls=[];
  const input=text=>({type:"userMessage",content:[{type:"text",text}]});
  const output=(text,phase="final_answer")=>({type:"agentMessage",text,phase});
  const add=(status,...items)=>{
    const turnId=randomUUID();
    headers.unshift({id:turnId,status,completedAt:status==="inProgress"?null:1});
    for(const item of items)rows.unshift({turnId,item:{...item,id:randomUUID()}});
  };
  const long="开头"+"上".repeat(143000)+"真实中段"+"下".repeat(143000)+"结尾";
  add("completed",input("问题一"),...Array.from({length:27},()=>output("进度","commentary")),input("补充"),output(long));
  add("interrupted",input("已停止"),output("停止后不带入"));
  add("completed",input("不能配下一答"));
  add("completed",output("孤立的答复"));
  add("completed",input(room),output("不要入帖"));
  add("completed",input("来自手机 · 2026/12/30 12:52:32\n实际问题"),output("已完成"));
  add("inProgress",input("未完"),output("未完成的文本"));
  function spawn() {
    const proc=new EventEmitter();
    proc.stdin=new EventEmitter();
    proc.stdout=new EventEmitter();
    proc.stdout.setEncoding=()=>{};
    proc.stdin.end=()=>queueMicrotask(()=>proc.emit("close",0));
    proc.stdin.write=msg=>{
      const {method,id,params}=JSON.parse(msg);
      calls.push(method);
      if(method==="initialized")return;
      const result=method==="thread/read"?{thread:{id:target.sessionId,status:{type:"active"}}}:
        method==="thread/turns/list"?{data:headers.slice(0,params.limit)}:
        method==="thread/items/list"?{data:rows}:{};
      queueMicrotask(()=>proc.stdout.emit("data",JSON.stringify({id,result})+"\n"));
    };
    return proc;
  }
  const mobile=createCodexMobile({exoHome,file,spawnChild:spawn,allowed:()=>true,
    call:async()=>({data:[{id:target.sessionId,cwd:exoHome}]})});
  const reader=query=>mobile.historyCodexMobile({...query,deviceId:"desktop:workbench"});
  try {
    const result=await readDialogue(target,reader);
    assert.equal(calls.filter(name=>name==="thread/turns/list").length,1);
    assert.equal(result.turns.length,2);
    assert.deepEqual(result.turns[0].inputs.map(q=>q.text),["问题一","补充"]);
    assert.equal(result.turns[0].answer.text,long);
    assert.equal(result.turns[1].inputs[0].text,"实际问题");
    assert.equal(result.turns[1].answer.text,"已完成");
    const mobilePage=await reader(target);
    assert(!JSON.stringify(mobilePage).includes("真实中段"));
    assert(!JSON.stringify(mobilePage).includes(headers[0].id));
    const live=await readDiscussion(target,reader);
    assert.deepEqual(live.lines.map(l=>l.text),
      ["问题一","补充",long,"已停止","不能配下一答","实际问题","已完成","未完"]);
    const pending=live.lines.at(-1);
    const after=pending.id;
    headers[0].status="interrupted";
    assert.deepEqual(await readDiscussion({...target,after},reader),{lines:[]});
    headers[0].status="completed";
    headers[0].completedAt=1;
    rows[0].item.text="终答原文";
    const delta=await readDiscussion({...target,after},reader);
    assert.deepEqual(delta.lines.map(l=>[l.user,l.text,l.parentId]),[[false,"终答原文",after]]);
    assert.deepEqual((await readDiscussion({...target,messageId:mobilePage.messages.at(-1).id},reader)).lines,
      [pending,...delta.lines]);
    headers[0].status="inProgress";
    headers[0].completedAt=null;
    headers.splice(1,1);
    const partial=await readDialogue(target,reader);
    assert.ok(partial.incomplete);
    assert.equal(partial.turns.length,1);
    await assert.rejects(readDialogue({...target,afterId:result.turns[0].id},reader),code("dialogue_incomplete"));
    const invitation="邀请你参与讨论。外骨骼「一起想想」的「试用第 6 帖」，截至第 3 楼。";
    add("completed",input(invitation),output("正在核对","commentary"),{type:"toolCall"},output("直接回应"));
    const query={...target,invitationHash:fingerprint(invitation)};
    assert.deepEqual(await readInvitedReply(query,reader),{text:"直接回应"});
    add("completed",input(invitation),input("同一轮的其他问题"),output("后一个回答"));
    assert.equal(await readInvitedReply(query,reader),undefined);
  } finally {closeCodexReadChannels(file,spawn);}
});
