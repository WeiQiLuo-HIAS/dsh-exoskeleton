import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createProjectTeamOrgan } from "../project-team.mjs";
import { exclusive, projectBusy } from "./common.mjs";
import { readProjectBoard } from "./project-read.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function setup() {
  const ws = mkdtempSync(join(realpathSync(tmpdir()), "exo-handover-"));
  const events = [];
  const counts = {};
  const board = { blueprint: { version:1, nodes:[{ id:"one", title:"原章", summary:"已确认" }] },
    tickets:{columns:{inProgress:[{title:"当前事项",ticketId:"T-0002",nodeId:"one",executionMode:"participants"}]}},
    questions:[], previews:{currentVersionId:"p1",versions:[]} };
  const bump = key => {counts[key]=(counts[key] || 0)+1;};
  const getters = Object.fromEntries(Object.keys(board).map(key=>[key,()=>{ bump(key); return board[key]; }]));
  getters.unrelated = () => assert.fail("Unexpected unrelated projection");
  const tools = [{name:"wb_plan"}];
  const timeline = {readView(){bump("timeline");return events;},append(){assert.fail("No writes");}};
  const chassis = {getStateContributions:()=>getters,timeline,getTools:()=>tools};
  const kernel = {workspaceDir:ws, getChassis:()=>chassis,
    getState(){bump("full");return {...board,workspaceDir:ws,tools,timelineTail:events.slice(-40)};}};
  const relay = {projectInbox:({summaryOnly})=>summaryOnly?{unreadCount:0,directed:[]}:[],projectLetters:()=>[]};
  const organ = createProjectTeamOrgan({getOrigin:()=>"",getRelay:()=>relay,
    allowWrite:()=>assert.fail("Write gate must not be invoked"),get:()=>assert.fail("Unexpected HTTP")});
  const invoke = (action,input={},extra={}) => organ.invoke(action,input,{
    kernel,actor:"codex",sessionId:"owner-session",requestedWs:ws,workspaceDir:ws,...extra});
  return {ws,board,events,counts,getters,chassis,kernel,tools,invoke};
}
const fixture = async run => {
  const f=setup();
  try { await run(f); } finally { rmdirSync(f.ws); }
};

test("handover reads the current board once per call, preserves new data, and ignores unrelated parts", () => fixture(async f => {
  const a = await f.invoke("status");
  const b = await f.invoke("resume");
  assert.equal(a.handoverSummary.activeTicketId,"T-0002");
  assert.equal(b.project.version,1);
  assert.equal(a.activityRef,b.activityRef);
  assert.equal(b.tickets[0].ticketId,"T-0002");
  assert.equal(f.counts.full,undefined);
  for(const key of Object.keys(f.board)) assert.equal(f.counts[key],2);
  f.board.blueprint={...f.board.blueprint,version:2,overview:"刚刚确认"};
  f.board.previews.currentVersionId="p2";
  const c=await f.invoke("resume");
  assert.equal(c.project.overview,"刚刚确认");
  assert.equal(c.project.currentPreview,"p2");
  assert.notEqual(c.activityRef,b.activityRef);
}));

test("older kernels use full state, wrong workspaces and missing plan tool stay rejected",()=>fixture(async f=>{
  const legacy={getChassis:()=>({timeline:f.chassis.timeline}),getState:f.kernel.getState};
  const a = await f.invoke("resume");
  const b = await f.invoke("resume",{},{kernel:legacy});
  assert.deepEqual(a,b);
  assert.equal(f.counts.full,1);
  assert.throws(()=>readProjectBoard(f.kernel,join(f.ws,"unrelated")),/工作区/);
  assert.throws(()=>readProjectBoard(legacy,join(f.ws,"unrelated")),/工作区/);
  f.tools.length=0;
  await assert.rejects(f.invoke("resume"), /蓝图能力/);
  await assert.rejects(f.invoke("resume",{},{kernel:legacy}), /蓝图能力/);
}));

test("an unreadable source identifies the project object, never a fabricated empty board",()=>fixture(async f=>{
  f.getters.blueprint=()=>{throw Error("蓝图节点缺少描述内容，请补齐节点 one");};
  await assert.rejects(f.invoke("resume"),/当前项目的蓝图.*节点 one/);
  f.getters.tickets=()=>{throw Error("private details");};
  await assert.rejects(f.invoke("status"),e=>/工单/.test(e.message) && !e.message.includes("private details"));
  const old={getChassis:()=>({timeline:f.chassis.timeline}),getState:()=>({workspaceDir:f.ws,tools:f.tools})};
  await assert.rejects(f.invoke("resume",{},{kernel:old}), /无法读取当前项目的蓝图/);
}));

test("receipt projection can read while a job waits, but never confirms an unfinished or another session's operation",()=>fixture(async f=>{
  const record = requestId => ({ actor:"codex",id:requestId,recordedAt:"2026-12-26T10:00:00.000Z",
    data:{requestId,protocol:"exo.ticket-receipt.v1",operation:"submit",participantSessionId:"owner-session",
      result:{ticketId:"T-0002",column:"in-review",deliveryVersion:"v1"}} });
  f.events.push(record("earlier"));
  const hold=Promise.withResolvers();
  const pending=exclusive(f.ws,async()=>{await hold.promise; f.events.push(record("waiting"));});
  let watchdog;
  try {
    const ask=(requestId,extra)=>f.invoke("request_status",{operation:"submit",requestId},extra);
    assert.equal(projectBusy(f.ws),true);
    const race = new Promise((_,reject)=>{watchdog=setTimeout(()=>reject(Error("Receipt blocked by project job")),5000);});
    const before = f.counts.timeline??0;
    const found=await Promise.race([ask("earlier"),race]);
    assert.equal(found.receiptState,"recorded");
    assert.equal(found.projectBusy,true);
    assert.equal(found.historyOnly,true);
    assert.equal(f.counts.timeline-before,1);
    const later=await ask("waiting");
    assert.equal(later.receiptState,"unknown");
    assert.equal(later.confirmed,false);
    assert.match(later.next,/仍有操作未返回.*勿重发/);
    assert.match(later.next,/前序操作返回后再按原号查一次.*waiting/);
    assert.deepEqual(later.lookup,{action:"request_status",args:{requestId:"waiting",operation:"submit"}});
    assert.equal(found.lookup,undefined);
    const first=f.counts.timeline;
    const batch=await f.invoke("request_status",{requestIds:["earlier","waiting","earlier"],operation:"submit"});
    assert.equal(f.counts.timeline-first,1);
    assert.equal(batch.projectBusy,true);
    assert.equal(batch.confirmed,undefined);
    assert.deepEqual(batch.results.map(r=>[r.requestId,r.confirmed]),[["earlier",true],["waiting",false]]);
    assert.deepEqual(batch.lookup,{action:"request_status",args:{requestIds:["waiting"],operation:"submit"}});
    assert.match(batch.next,/未查到不等于失败.*勿重发/);
    const wrong=await ask("earlier",{sessionId:"different-session"});
    assert.equal(wrong.receiptState,"unknown");
    assert.deepEqual(wrong.receipts,[]);
    await assert.rejects(ask("earlier",{sessionId:""}),/原写入会话/);
    assert.equal(f.counts.full,undefined);
    assert.equal(f.counts.tickets,undefined);
    hold.resolve();
    await pending;
    const done=await ask("waiting");
    const after=await f.invoke(batch.lookup.action,batch.lookup.args);
    assert.equal(after.lookup,undefined);
    assert.equal(after.projectBusy,false);
    assert.equal(after.results.length,1);
    assert.deepEqual(after.results[0].receipts,done.receipts);
    assert.equal(done.projectBusy,false);
    assert.equal(done.receiptState,"recorded");
    assert.equal(done.lookup,undefined);
    assert.equal(done.receipts[0].deliveryVersion,"v1");
  } finally {clearTimeout(watchdog);hold.resolve();await pending;}
}));

test("batch receipts keep identity and operation boundaries and never collapse ambiguous history",()=>fixture(async f=>{
  const add=(requestId,operation,props={},actor="codex")=>f.events.push({
    actor,id:"r"+f.events.length,data:{requestId,operation,protocol:"exo.ticket-receipt.v1",
      participantSessionId:"owner-session",result:{ticketId:"T-0040",report:"not public"},...props}});
  add("mixed","submit"); add("mixed","start");
  add("legacy",null);
  add("foreign","submit",{participantSessionId:"somebody-else"});
  add("foreign","submit",{},"antigravity");
  add("foreign","submit",{workspaceDir:join(f.ws,"other")});
  add("foreign","sent",{protocol:"exo.seat.v1",action:"sent"});
  add("__proto__","submit");
  const requestIds=["legacy","foreign","mixed","missing","__proto__","legacy"];
  const mixed=await f.invoke("request_status",{requestIds,actor:"antigravity",sessionId:"somebody-else"});
  assert.deepEqual(mixed.results.map(r=>r.receiptState),["legacy","unknown","ambiguous","unknown","recorded"]);
  assert.deepEqual(mixed.results.map(r=>r.requestId),requestIds.slice(0,-1));
  assert.equal(mixed.results[2].receipts.length,2);
  assert.equal(mixed.historyOnly,true);
  assert.doesNotMatch(JSON.stringify(mixed),/not public/);
  const filtered=await f.invoke("request_status",{requestIds,operation:"start"});
  assert.deepEqual(filtered.results.map(r=>r.receiptState),["legacy","unknown","recorded","unknown","unknown"]);
  for(const row of filtered.results) {
    const {workspaceDir,actor,directionRef,projectBusy,...single}=await f.invoke("request_status",{requestId:row.requestId,operation:"start"});
    assert.deepEqual(single,row);
  }
  await assert.rejects(f.invoke("request_status",{requestIds},{sessionId:""}),/原写入会话/);
  assert.equal(f.counts.full,undefined);
  assert.equal(f.counts.tickets,undefined);
}));

test("batch help explains the alternate input and rejects a malformed or mixed query",()=>fixture(async f=>{
  assert.match((await f.invoke("help")).request_status,/requestIds.*results/);
  for(const requestIds of [[],null,"a",["a",""],[false],["a","b b"],[{requestId:"a"}],Array(1)]) {
    await assert.rejects(f.invoke("request_status",{requestIds}),/原请求号.*requestIds/);
  }
  await assert.rejects(f.invoke("request_status",{requestIds:["a"],requestId:"b"}),/只传一个/);
  await assert.rejects(f.invoke("request_status",{requestIds:["a"],operation:"bad op"}),/原动作名/);
}));
