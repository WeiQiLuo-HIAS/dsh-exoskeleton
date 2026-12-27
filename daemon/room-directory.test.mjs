// Only metadata fixtures, synthetic exact recipients and an ephemeral home.
// No client process, credential, chat database or real recipient is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createCodexMobile } from "./codex-mobile.mjs";
import { listMobileCodex } from "./mobile-codex-target.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");

const active = "RUN_STATE_RUNNING", idle = "RUN_STATE_IDLE";
const old = "2001-01-01T00:00:00.000Z";
const uid = id => keyOf("codex",id);
function sample(title, body) {
  test(title, async () => {
    const home=mkdtempSync(join(tmpdir(),"room-directory-"));
    const a=join(home,"甲","同名"), b=join(home,"乙","同名");
    for(const p of [a,b]) mkdirSync(p,{recursive:true});
    const root=randomUUID(),guest=randomUUID(),ag=randomUUID();
    const row=(id,dir=a,runState=active)=>({id,sessionId:id,title:"原会话私有标题",hostId:"codex",
      workspaceDir:dir,runState,updatedAt:old});
    const thread=(id,dir=a,type="active")=>({id,cwd:dir,name:"样张",status:{type},updatedAt:1,preview:"PRIVATE_PREVIEW"});
    const f={home,a,b,root,guest,ag,row,thread,calls:[],pushed:[],connections:0,agRows:[],
      catalog:{ok:true,sessions:[row(root),row(guest,b)]},mobile:null};
    f.api=emit=>createCodexMobile({exoHome:home,file:"fixture",allowed:()=>true,
      call:async(file,operation)=>{
        assert.equal(file,"fixture");f.connections++;
        return operation(async(method,args)=>{
          assert.equal(method,"thread/list");
          assert.equal(args.currentAccountOnly,false);
          assert.equal(args.archived,false);
          f.calls.push(args);
          return emit(args,f.calls.length);
        });
      },deliver:async(_,entry)=>{f.pushed.push(entry);return {state:"inserted"}},
      read:async()=>({state:"pending"}),readHistory:async()=>({ok:false})});
    const fake={
      listCodexMobile:async()=>f.catalog,
      sendCodexMobile:async input=>{
        f.pushed.push(input);
        if (f.reject) return {ok:false,reason:"paused"};
        return f.queuedOnly
          ? {ok:true,sessionId:input.sessionId,hostId:"codex",deliveryId:"SD-"+randomUUID(),queued:true}
          : {ok:true,sessionId:input.sessionId,hostId:"codex",deliveryId:"SD-"+randomUUID(),wakeState:"inserted"};
      }
    };
    const relay=mountSessionRelayRoutes({register:()=>()=>{}},{exoHome:home,allowWake:()=>({allowed:false}),
      getAntigravityApi:()=>null,codexReturnEnabled:false});
    const host={
      listAllSessions:async({hostId})=>hostId==="antigravity"?{ok:true,sessions:f.agRows}:
        f.dsh||{ok:true,sessions:[]},
      roomLetters:dir=>relay.roomLetters(dir),
      sendToSession:args=>relay.sendToSession({...args,wake:"queue"}),
      getFullDelivery:args=>{
        const result=structuredClone(relay.getFullDelivery(args));f.change?.(result.delivery);return result;
      },
      ackDelivery:args=>relay.ackDelivery(args),
    };
    const timeline={readAll:()=>[],append(){throw Error("unexpected project write")}};
    f.restart=()=>{f.room=createProjectRoom({exoHome:home,scriptPath:join(home,"exo-room.mjs"),
      workspaces:()=>({workspaces:[a,b].map(workspaceDir=>({workspaceDir,name:"同名"}))}),
      resolveProject:async workspaceDir=>({ok:true,workspaceDir,kernel:{getState:()=>({workspaceDir}),getChassis:()=>({timeline})}}),
      getCodex:()=>f.mobile||fake,getRelay:()=>host,allowed:()=>true});};
    f.restart();
    f.run=(action,extra={})=>f.room.run({workspaceDir:"@all",action,...extra});
    f.me=(action,x={},sessionId=root,actor="codex")=>f.run(action,{...x,actor,sessionId});
    f.post=(extra={})=>f.run("send",{text:"收件原文",requestId:randomUUID(),targets:[uid(root)],...extra});
    f.ack=(messageId,extra={},...identity)=>f.me("ack",{messageId,requestId:"ack-original",summary:"只读不回",...extra},...identity);
    f.slot=async messageId=>(await f.run("history",{messageId})).messages[0]?.targets.find(t=>t.id===uid(root));
    f.log=join(home,"tape","all-room.jsonl");
    try { await body(f); }
    finally {relay.dispose();rmSync(home,{recursive:true,force:true});}
  });
}

sample("同一连接跨页读取 28 个活跃和 17 个闲置，剔除归档、子会话和重复项",async f=>{
  const rows=Array.from({length:45},(_,i)=>f.thread(randomUUID(),i<28?f.a:f.b,i<28?"active":"idle"));
  const excluded=[{archived:true},{ephemeral:true},{parentThreadId:f.guest},{attachedToThreadId:f.guest},
    {source:{subAgent:{}}},{source:"subAgent"},{canAcceptDirectInput:false}].map(x=>({...f.thread(randomUUID()),...x}));
  const pages={start:{data:rows.slice(0,23),nextCursor:"甲"},甲:{data:[rows[0],...excluded],nextCursor:"乙"},
    乙:{data:rows.slice(23),nextCursor:null}};
  f.mobile=f.api(q=>pages[q.cursor||"start"]);
  const list=await f.run("history");
  assert.equal(f.connections,1);
  assert.deepEqual(f.calls.map(q=>q.cursor),[undefined,"甲","乙"]);
  assert.equal(list.directoryWarning,undefined);
  assert.equal(list.participants.length,28);
  assert.equal(list.candidates.length,17);
  const phone=await listMobileCodex(f.mobile);
  assert.equal(phone.sessions.length,45);
  assert.doesNotMatch(JSON.stringify(phone),/PRIVATE_PREVIEW/);
  const selected=rows.at(-1);
  f.mobile=f.api(q=>{assert.deepEqual(q.includedThreadIds,[selected.id]);return {data:[selected],nextCursor:"ignore"}});
  const sent=await f.mobile.sendCodexMobile({deviceId:"simulated",sessionId:selected.id,workspaceDir:f.b,
    requestId:"only",text:"仅给明确选中者",timeoutMs:0});
  assert.equal(sent.ok,true);assert.equal(f.pushed.length,1);
  assert.equal(f.calls.at(-1).limit,1);
  assert.equal(f.calls.length,7);
});

sample("原会话同号异项目不能混合，必须提示目录缺项",async f=>{
  const duplicate=f.thread(f.root,f.b);
  const api=f.api(q=>q.cursor?{data:[duplicate,f.thread(f.guest,f.a)]}:{data:[f.thread(f.root)],nextCursor:"next"});
  const result=await api.listCodexMobile();
  assert.equal(result.directoryComplete,false);
  assert.deepEqual(result.sessions.map(r=>r.id),[f.guest]);
  const direct=f.api(()=>({data:[f.thread(f.root),duplicate]}));
  const sent=await direct.sendCodexMobile({deviceId:"simulated",sessionId:f.root,workspaceDir:f.a,
    requestId:"ambiguous",text:"同名项目",timeoutMs:0});
  assert.equal(sent.ok,false);assert.equal(f.pushed.length,0);
});

sample("无效游标、循环游标、超长目录、翻页中断均保留已核实名单并阻止全群",async f=>{
  for(const bad of ["",false,123," ","bad".repeat(2800),{},["cursor"]]){
    const api=f.api(()=>({data:[f.thread(f.root)],nextCursor:bad}));
    const rows=await api.listCodexMobile();
    assert.equal(rows.directoryComplete,false);assert.equal(rows.sessions.length,1);
  }
  for(const mode of ["cycle","error","bad-data","too-many-pages"]){
    let n=0;
    f.mobile=f.api(q=>{
      n++;
      if(q.cursor && mode==="error")throw Error("no more");
      if(q.cursor && mode==="bad-data")return {data:null};
      return {data:[f.thread(f.root)],nextCursor:mode==="cycle"?"same":String(n)};
    });
    f.restart();
    const list=await f.run("history");
    assert.ok(list.directoryWarning);assert.equal(list.participants.length,1);
    assert.equal(n,mode==="too-many-pages"?64:2);
    const failed=await f.post({broadcast:true});
    assert.equal(failed.ok,false);assert.equal(failed.status,409);
    assert.equal(f.pushed.length,0);
  }
});

sample("首屏错误、格式残缺与被发现宿主的显式失败均不能被当作完整空目录",async f=>{
  for(const data of [{ok:false},{ok:false,sessions:[]},{ok:true},{ok:true,sessions:null},{ok:true,sessions:[null,f.row(f.root)]}]){
    f.catalog=data;f.restart();
    const list=await f.run("history");
    assert.match(list.directoryWarning||"",/Codex/);
  }
  const partial=await f.api(()=>({data:[null,f.thread(f.root)]})).listCodexMobile();
  assert.equal(partial.directoryComplete,false);assert.equal(partial.sessions.length,1);
  f.catalog={ok:true,sessions:[f.row(f.root)]};
  f.dsh={ok:true,sessions:[],hosts:[{hostId:"dsh",warning:"未取得列表"}]};f.restart();
  assert.match((await f.run("history")).directoryWarning||"",/DSH/);
  assert.equal((await f.post({broadcast:true})).ok,false);
  assert.equal(f.pushed.length,0);
  assert.equal((await f.post()).ok,true);
  assert.equal(f.pushed.length,1);
});

sample("缺失提示不缓存到下一次主动刷新，手机与桌面均能立即复查",async f=>{
  let incomplete=true;
  f.mobile=f.api(()=>({data:[f.thread(f.root)],nextCursor:incomplete?"":null}));
  const first=await f.run("history"),mobile=await listMobileCodex(f.mobile);
  assert.ok(first.directoryWarning);assert.equal(mobile.directoryComplete,false);
  incomplete=false;
  assert.equal((await f.run("history")).directoryWarning,undefined);
  assert.notEqual((await listMobileCodex(f.mobile)).directoryComplete,false);
});

sample("已确认过的原号重放不重发；新请求不能使用缺失名单",async f=>{
  const group={broadcast:true,requestId:"initial",targets:[uid(f.root),uid(f.guest)]};
  const first=await f.post(group);
  assert.ok(first.ok);assert.equal(f.pushed.length,2);
  f.catalog={directoryComplete:false,sessions:[f.row(f.root)]};
  const again=await f.post(group);
  assert.ok(again.replay);assert.equal(again.message.id,first.message.id);
  assert.equal(again.message.targets.length,2);
  assert.equal((await f.post({...group,text:"另一个内容"})).ok,false);
  assert.equal((await f.post({...group,requestId:"other"})).ok,false);
  assert.equal(f.pushed.length,2);
});

sample("总群原收件人失活只能查本人一条原件、打开即自动已读，显式签收幂等重放，不因签收回群",async f=>{
  f.queuedOnly=true;
  const first=await f.post({targets:[uid(f.root),uid(f.guest)],broadcast:true});
  const mid=first.message.id;
  const second=await f.post({targets:[uid(f.guest)],text:"无关新消息"});
  f.catalog={sessions:[f.row(f.root,f.a,idle),f.row(f.guest,f.b)]};
  f.restart();
  assert.equal((await f.slot(mid)).readConfirmed,false);
  const open=await f.me("history",{messageId:mid});
  assert.equal(open.detached,true);
  assert.deepEqual(open.participants,[]);assert.deepEqual(open.candidates,[]);
  assert.equal(open.messages.length,1);assert.equal(open.messages[0].text,"收件原文");
  assert.deepEqual(open.messages[0].targets.map(t=>t.id),[uid(f.root)]);
  assert.doesNotMatch(JSON.stringify(open),/无关新消息|原会话私有标题/);
  assert.equal((await f.slot(mid)).readConfirmed,true);
  for(const [action,args] of [["history",{}],["context",{}],["history",{messageId:second.message.id}],
    ["send",{text:"不在群中",replyTo:mid,requestId:"x"}],["join",{participantId:uid(f.guest),requestId:"new"}]]) {
    assert.equal((await f.me(action,args)).ok,false,action);
  }
  assert.equal((await f.ack(mid,{},f.root,"antigravity")).ok,false);
  assert.equal((await f.ack(mid,{workspaceDir:f.b})).ok,false);
  assert.equal((await f.ack(second.message.id)).ok,false);
  assert.equal((await f.ack(mid)).acknowledged,true);
  f.restart();
  assert.equal((await f.ack(mid)).replay,true);
  assert.equal((await f.ack(mid,{summary:"同号不同意图"})).ok,false);
  assert.equal((await f.slot(mid)).readConfirmed,true);
  assert.equal((await f.me("history",{messageId:mid})).messages[0].targets[0].readConfirmed,true);
  assert.equal((await f.me("history")).ok,false);
  assert.equal((await f.run("history")).participants.some(p=>p.id===uid(f.root)),false);
  assert.equal(f.pushed.length,3);
  f.catalog={sessions:[f.row(f.root),f.row(f.guest)]};
  assert.equal((await f.me("history")).ok,true);
  f.catalog={sessions:[f.row(f.root,f.a,idle),f.row(f.guest)]};
  assert.equal((await f.run("join",{participantId:uid(f.root),requestId:"owner-invite"})).ok,true);
  assert.equal((await f.me("history")).ok,true);
});
sample("失活后，名单上的明确投递失败不授予补读和补签",async f=>{
  f.reject=true;
  const r=await f.post();
  assert.equal(r.partial,true);
  assert.equal(r.message.targets[0].deliveryId,undefined);
  f.catalog={sessions:[]};f.restart();
  const messageId=r.message.id;
  assert.equal((await f.me("history",{messageId})).ok,false);
  assert.equal((await f.ack(messageId)).ok,false);
  assert.equal((await f.slot(messageId)).readConfirmed,false);
});
sample("迟签核对反重力收件人、投递原件与会话号，同号的其他软件不可签收",async f=>{
  f.agRows=[{...f.row(f.root),hostId:"antigravity"}];
  const key=keyOf("antigravity",f.root);
  const r=await f.post({targets:[key]});
  assert.ok(r.message.targets[0].deliveryId);
  f.agRows=[];f.catalog={sessions:[]};f.restart();
  const messageId=r.message.id;
  assert.equal((await f.ack(messageId)).ok,false);
  for(const change of [{targetSessionId:f.guest},{fromHost:"another"},{message:"这封已更改"},{idempotencyKey:"other"}]){
    f.change=d=>Object.assign(d,change);
    assert.equal((await f.me("history",{messageId},f.root,"antigravity")).ok,false);
    assert.equal((await f.ack(messageId,{},f.root,"antigravity")).ok,false);
  }
  f.change=null;
  assert.equal((await f.ack(messageId,{},f.root,"antigravity")).ok,true);
  assert.equal((await f.me("history",{messageId},f.root,"antigravity")).messages[0].targets[0].readConfirmed,true);
  assert.equal((await f.me("history",{},f.root,"antigravity")).ok,false);
});
sample("独立原件的收件证明不可挪给另一封同内容或同名收件人",async f=>{
  f.queuedOnly=true;
  const first=await f.post(), second=await f.post();
  f.catalog={sessions:[]};
  const a=first.message.id,b=second.message.id;
  const data=readFileSync(f.log,"utf8").trim().split(/\r?\n/).map(JSON.parse);
  const receipts=data.map(d=>d.data).filter(d=>d.receipt?.deliveryId);
  assert.equal(receipts.length,2);
  receipts[0].receipt.deliveryId=receipts[1].receipt.deliveryId;
  writeFileSync(f.log,data.map(e=>JSON.stringify(e)).join("\n")+"\n");
  f.restart();
  assert.equal((await f.ack(a)).ok,false);
  assert.equal((await f.ack(b)).ok,true);
  assert.equal((await f.slot(a)).readConfirmed,false);
});


sample("未安装 Codex 可继续群发给其他宿主，入口查询失败不能冒作未安装",async f=>{
  f.agRows=[{...f.row(f.ag),hostId:"antigravity"}];
  const target=keyOf("antigravity",f.ag);
  f.mobile=createCodexMobile({exoHome:f.home,file:null,allowed:()=>true,
    call(){throw Error("must not open absent entry")}});
  const list=await f.run("history");
  assert.equal(list.directoryWarning,undefined);
  assert.match(list.directoryNote||"",/未发现 Codex/);
  assert.deepEqual(list.participants.map(x=>x.id),[target]);
  const sent=await f.post({broadcast:true,targets:[target]});
  assert.ok(sent.ok);assert.ok(sent.message.targets[0].deliveryId);
  assert.equal(sent.message.targets[0].readConfirmed,false);
  f.mobile=f.api(()=>{throw Error("temporarily unavailable")});f.restart();
  const bad=await f.run("history");
  assert.equal(bad.directoryNote,undefined);
  assert.match(bad.directoryWarning||"",/Codex/);
  assert.equal((await f.post({broadcast:true,targets:[target]})).ok,false);
  assert.equal((await f.run("history")).messages.length,1);
});

sample("旧版总群实交原件无新增字段也可迟签，不能把旧收据转授相同内容的第二条",async f=>{
  f.queuedOnly=true;
  const first=await f.post(),second=await f.post();
  f.catalog={sessions:[]};
  const data=readFileSync(f.log,"utf8").trim().split(/\r?\n/).map(JSON.parse);
  for(const x of data)delete x.data.recipientProof;
  writeFileSync(f.log,data.map(e=>JSON.stringify(e)).join("\n")+"\n");
  f.restart();
  assert.equal((await f.ack(first.message.id)).ok,true);
  assert.equal((await f.ack(second.message.id)).ok,false);
  assert.equal((await f.slot(first.message.id)).readConfirmed,true);
  assert.equal((await f.slot(second.message.id)).readConfirmed,false);
  assert.equal((await f.me("context")).ok,false);
  assert.equal((await f.me("history")).ok,false);
  assert.equal(f.pushed.length,2);
});

sample("末页第十七个闲置会话只能由机主按原号单独邀请，重复不重发",async f=>{
  const rows=Array.from({length:45},(_,i)=>f.thread(randomUUID(),i<28?f.a:f.b,i<28?"active":"idle"));
  const last=rows.at(-1);
  f.mobile=f.api(q=>q.includedThreadIds?{data:rows.filter(row=>q.includedThreadIds.includes(row.id))}:
    q.cursor?{data:rows.slice(28)}:{data:rows.slice(0,28),nextCursor:"last"});
  const list=await f.run("history"),choice=list.candidates.find(p=>p.id===uid(last.id));
  assert.equal(list.candidates.length,17);assert.ok(choice);
  const args={requestId:"owner-17",participantId:choice.id};
  assert.equal((await f.me("join",args,rows[0].id)).ok,false);
  assert.equal(f.pushed.length,0);
  const sent=await f.run("join",args);
  assert.ok(sent.ok);
  assert.ok(sent.message.targets[0].deliveryId);
  assert.equal(sent.message.targets[0].status,"已送达待读");
  assert.equal(sent.message.targets[0].readConfirmed,false);
  assert.equal((await f.run("join",args)).replay,true);
  assert.equal(f.pushed.length,1);
  assert.equal(f.pushed[0].sessionId,last.id);
  const joined=await f.run("history");
  assert.ok(joined.participants.some(p=>p.id===choice.id));
  assert.equal(joined.candidates.length,16);
});
