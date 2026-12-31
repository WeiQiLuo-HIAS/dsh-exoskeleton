// Only synthetic sessions. The local receiver is real IPC but command
// execution is replaced, and the isolated core has no Codex executable.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { openClient } from "../shells/codex/client.mjs";
import { startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { startExoskeletonDaemon } from "./server.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const scenario=(name,run)=>process.env.VITEST?test(name,run,60000):test(name,{timeout:60000},run);
const file=name=>fileURLToPath(new URL("../"+name,import.meta.url));
const project=(name,check)=>scenario(name,async()=>{
  const parent=await realpath(tmpdir()), root=await mkdtemp(join(parent,"exo-letters-"));
  const home=join(root,"home"), exo=join(root,"exo"), dist=join(root,"dist"), runtime=join(exo,"runtime.json");
  const a=join(root,"a"),b=join(root,"b"),calls=[],clients=[];
  const env={EXOSKELETON_HOME:exo,EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:a,
    EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",EXOSKELETON_NO_AUTO_START:"1",
    HOME:home,USERPROFILE:home,CODEX_HOME:join(home,".codex"),APPDATA:join(home,"app"),LOCALAPPDATA:join(home,"local"),
    TMPDIR:root,TEMP:root,TMP:root};
  for(const [k,v] of Object.entries(process.env)) if(/^(SystemRoot|SystemDrive|ComSpec|Path|PATHEXT|windir)$/i.test(k)) env[k]=v;
  const alice=randomUUID(),bob=randomUUID();
  let core,receiver,outcome={state:"accepted",reason:"agentapi_exit_0"};
  const boot=async()=>{
    await core?.close();
    core=await startExoskeletonDaemon({host:"127.0.0.1",port:0,homeDir:exo,runtimeFilePath:runtime,
      workspaceDir:a,distDir:dist,isolated:true,legacyEndpointPath:null,discoveryPort:null,
      disableHostProcessDiscovery:true,allowLiveHostDiscovery:false,findCloudflaredFn:()=>null});
    assert.ok(core.isIsolated&&core.liveHostDiscoveryBlocked);
  };
  const open=async (host,id)=>{
    const ag=host==="antigravity";
    const c=await openClient({cwd:root,env:{...env,[ag?"ANTIGRAVITY_CONVERSATION_ID":"CODEX_THREAD_ID"]:id||""},
      ...(ag?{args:[file("shells/antigravity/server/mcp-server.mjs")]}:{})});
    clients.push(c);
    return c;
  };
  const team=async(c,action,args={},dir=a)=>{
    const r=await c.invoke("exo_organ",{op:"call",organId:"project-team",workspaceDir:dir,action,args});
    return r.via==="hot_organ"?r.data:r;
  };
  try {
    await Promise.all([a,b,home,exo].map(path=>mkdir(path)));
    await build({entryPoints:[file("core/entry.ts")],bundle:true,platform:"node",format:"esm",target:"node24",
      external:["node:*"],outfile:join(dist,"kernel.mjs")});
    await boot();
    receiver=await startReceiver({home:exo,command:join(exo,"never-execute"),deliver:async(_cmd,d)=>{
      calls.push(d);
      return outcome;
    }});
    const c=await open("codex",alice),ag=await open("antigravity",bob);
    const directionRef=(await team(c,"status")).directionRef;
    const write=(client,action,args)=>team(client,action,{directionRef,...args});
    const ack=async(client,deliveryId)=>{
      const {delivery:d}=await team(client,"inbox",{deliveryId});
      const request={deliveryId,messageSha256:d.messageSha256,summary:"确认合成原件"};
      assert.ok((await write(client,"ack",request)).acknowledged);
      assert.ok((await write(client,"ack",request)).replay);
      return d;
    };
    const align=client=>write(client,"align",{note:"仅在合成项目协同",requestId:randomUUID()});
    await check({a,b,c,ag,alice,bob,team,write,align,ack,open,boot,calls,setOutcome:r=>{outcome=r;},
      permits:async()=>readdir(join(exo,"cache","codex-return")).catch(e=>{if(e.code==="ENOENT")return [];throw e;})});
  } finally {
    receiver?.close();
    await Promise.allSettled(clients.map(c=>c.close()));
    await core?.close();
    if(dirname(root)===parent) await rm(root,{recursive:true,force:true,maxRetries:3});
  }
});

// A named first contact must work even when the native Codex cwd is a different project.
project("指定原会话首次加入无需旧参与记录，立项前后只读到对应项目的一封原信",async x=>{
  const {c,ag,alice,b,team,write,align}=x;
  const agToC={targetHostId:"codex",targetSessionId:alice,requestId:"ag-first",message:"交给甲",allowReply:true};
  await align(ag);
  const first=await write(ag,"send",agToC);
  assert.ok(first.deliveryId);
  assert.equal(first.targetSessionId,alice);
  assert.equal(first.wake.state,"unavailable");
  assert.equal(first.readConfirmed,false);
  await team(c,"align",{note:"仅乙",requestId:"other",directionRef:(await team(c,"status",{},b)).directionRef},b);
  await assert.rejects(team(c,"inbox",{deliveryId:first.deliveryId},b));
  const again=await write(ag,"send",agToC);
  assert.equal(again.replay,true);
  assert.equal(again.deliveryId,first.deliveryId);
  const got=(await team(c,"inbox",{deliveryId:first.deliveryId})).delivery;
  assert.equal(got.message,agToC.message);
  assert.equal(got.targetSessionId,alice);
  await assert.rejects(write(ag,"send",{...agToC,targetSessionId:"not-a-uuid"}));
});

project("桌面双端只能按原会话、原项目回信，回复成功仅签收对应原信，回信本身仍待对方签收",async x=>{
  const {c,ag,alice,bob,b,team,write,align,ack,open,calls}=x;
  const ca=await open("codex",randomUUID()),ab=await open("antigravity",randomUUID());
  const agToC={targetHostId:"codex",targetSessionId:alice,requestId:"ag-first",message:"交给甲",allowReply:true};
  const workspaceDir=(await team(c,"status")).workspaceDir;
  const checkWake=(deliveryId,message)=>{
    const d=calls.at(-1);
    assert.equal(d.deliveryId,deliveryId);
    assert.equal(d.targetSessionId,bob);
    assert.equal(d.fromHost,"codex");
    assert.equal(d.workspaceDir,workspaceDir);
    assert.equal(d.message,message);
    assert.equal(d.messageLength,message.length);
  };
  await align(ag);
  await align(c);
  assert.ok(c.tools.find(t=>t.name==="exo_organ").inputSchema.properties.action.enum.includes("send"));
  assert.deepEqual(c.tools.find(t=>t.name==="exo_send").inputSchema.properties.wake.enum,["existing"]);
  for(const [sender,target,other,req] of [[ag,c,ca,agToC],
    [c,ag,ab,{targetHostId:"antigravity",targetSessionId:bob,requestId:"c-first",message:"交给乙",allowReply:true}]]){
    const toAg=sender===c;
    const count=calls.length;
    await assert.rejects(write(sender,"send",{...req,wake:"queue"}));
    await assert.rejects(write(target,"send",req));
    await assert.rejects(write(sender,"send",{...req,directionRef:"wrong"}));
    await assert.rejects(write(sender,"send",{...req,targetSessionId:"invalid"}));
    await assert.rejects(write(await open(toAg?"codex":"antigravity"),"send",req));
    assert.equal(calls.length,count);
    const initial=await write(sender,"send",req);
    const {deliveryId}=initial;
    assert.ok(deliveryId&&initial.allowReply&&!initial.readConfirmed);
    assert.equal(initial.wake.state,toAg?"accepted":"unavailable");
    if(toAg) checkWake(deliveryId,req.message);
    const replay=await write(sender,"send",{...req,wake:"existing"});
    assert.ok(replay.replay);
    assert.equal(replay.deliveryId,deliveryId);
    for(const change of [{message:"另一正文"},{targetSessionId:randomUUID()}]) await assert.rejects(write(sender,"send",{...req,...change}));
    const same=await write(sender,"send",{...req,allowReply:false});
    assert.ok(same.replay&&same.allowReply);
    assert.equal(same.deliveryId,deliveryId);
    assert.equal(calls.length,count+Number(toAg));
    const reply={deliveryId,message:"回复工程进展",requestId:"reply-1"};
    await assert.rejects(team(other,"inbox",{deliveryId}));
    await assert.rejects(team(target,"inbox",{deliveryId},b));
    await assert.rejects(write(other,"reply",reply));
    await assert.rejects(team(target,"reply",reply,b));
    await assert.rejects(write(target,"reply",{...reply,directionRef:"wrong"}));
    assert.equal(calls.length,count+Number(toAg));
    assert.equal((await write(sender,"send",req)).readConfirmed,false);
    const answer=await team(target,"reply",reply);
    assert.equal(answer.acknowledgedDeliveryId,deliveryId);
    assert.equal(answer.replyTo,deliveryId);
    assert.equal(answer.wake.mode,"existing");
    assert.equal(answer.wake.state,toAg?"unavailable":"accepted");
    assert.equal(answer.readConfirmed,false);
    if(!toAg) checkWake(answer.deliveryId,reply.message);
    assert.equal((await write(sender,"send",req)).readConfirmed,true);
    const received=await ack(target,deliveryId);
    assert.equal(received.message,req.message);
    assert.equal(received.fromSessionId,toAg?alice:bob);
    assert.equal((await write(sender,"send",req)).readConfirmed,true);
    for(const change of [{message:"改了正文"},{wake:"new"}]){
      await assert.rejects(write(target,"reply",{...reply,...change}));
    }
    const retry=await write(target,"reply",{...reply,wake:"existing"});
    assert.ok(retry.replay);
    assert.equal(retry.deliveryId,answer.deliveryId);
    assert.equal(retry.readConfirmed,false);
    assert.equal(calls.length,count+1);
    const saved=await ack(sender,answer.deliveryId);
    assert.equal(saved.message,reply.message);
    assert.equal(saved.replyTo,deliveryId);
    assert.ok(!saved.allowReply);
    assert.ok((await write(target,"reply",reply)).readConfirmed);
    const extra=await write(target,"reply",{...reply,message:"补充进展",requestId:"reply-2",wake:"queue"});
    assert.notEqual(extra.deliveryId,answer.deliveryId);
    assert.equal(extra.replyTo,deliveryId);
    assert.equal(extra.wake.mode,"existing");
    assert.equal(extra.wake.state,toAg?"unavailable":"accepted");
    assert.equal(extra.readConfirmed,false);
    assert.equal((await ack(sender,extra.deliveryId)).message,"补充进展");
    const back=await write(sender,"reply",{...reply,deliveryId:answer.deliveryId,message:"收到补充",wake:"queue"});
    assert.equal(back.replyTo,answer.deliveryId);
    assert.equal(back.wake.mode,"existing");
    assert.equal((await ack(target,back.deliveryId)).message,"收到补充");
    const optional=await write(sender,"send",{...req,requestId:"no-reply",allowReply:false});
    assert.equal(optional.allowReply,false);
    await ack(target,optional.deliveryId);
    const plain=await write(target,"reply",{...reply,deliveryId:optional.deliveryId,wake:"queue"});
    assert.equal(plain.replyTo,optional.deliveryId);
    assert.equal(plain.wake.mode,"existing");
    assert.equal(calls.length,count+3);
  }
  const initial=await write(ag,"send",{...agToC,requestId:"allow-insert"});
  await ack(c,initial.deliveryId);
  const count=calls.length;
  const request={deliveryId:initial.deliveryId,requestId:"once",message:"授权立即送达",wake:"existing"};
  const inserted=await write(c,"reply",request);
  assert.equal(inserted.wake.state,"accepted");
  assert.equal(inserted.readConfirmed,false);
  checkWake(inserted.deliveryId,request.message);
  await x.boot();
  const fresh=await open("codex",alice);
  assert.equal((await write(fresh,"reply",request)).deliveryId,inserted.deliveryId);
  assert.ok((await write(fresh,"reply",request)).replay);
  assert.equal(calls.length,count+1);
});

project("双向正式邀请默认指定原会话，queue 在交卷前拒绝，原件与回执须绑定工单版本",async x=>{
  const {a,c,ag,alice,bob,team,write,align,ack,calls}=x;
  await align(c);await align(ag);
  const {nodeRef}=await write(c,"commit",{node:{id:"sample",title:"验收样本",summary:"核对文件"},whyChanged:"临时演练"});
  await writeFile(join(a,"report.md"),"交付说明");
  for(const [from,target,host,sid] of [[c,ag,"antigravity",bob],[ag,c,"codex",alice]]){
    const ticket=await write(c,"dispatch",{nodeRef,nodeId:"sample",title:"核对 "+host,task:"核对文件"});
    const ticketId=ticket.ticketId;
    const start=await write(from,"start",{ticketId,ticketRef:ticket.ticketRef});
    const invite={targetHostId:host,targetSessionId:sid,requestId:"invite-"+host,message:"实测交付",allowReply:true};
    const fields={ticketId,ticketRef:start.ticketRef,deliverables:["report.md"],deliveryVersion:"r1",
      usageGuide:"核对交付说明",requestId:"submit-"+host,invite};
    const before=calls.length;
    await assert.rejects(write(from,"submit",{...fields,invite:{...invite,wake:"queue"}}));
    assert.equal((await team(c,"resume",{ticketId})).ticket.column,"in-progress");
    assert.equal(calls.length,before);
    const submitted=await write(from,"submit",fields);
    const r=submitted.invitation;
    assert.ok(r.recorded&&!r.readConfirmed,JSON.stringify(r));
    assert.equal(r.ticketId,ticketId);
    assert.equal(r.deliveryVersion,"r1");
    assert.equal(r.wake.state,host==="codex"?"unavailable":"accepted");
    assert.equal(r.targetSessionId,sid);
    const same=await write(from,"submit",fields);
    assert.ok(same.replay);
    assert.equal(same.invitation.deliveryId,r.deliveryId);
    assert.deepEqual(await x.permits(),[],"首次交卷与重放都无需旧回信许可文件");
    const follow={...invite,ticketId,ticketRef:submitted.ticketRef};
    await assert.rejects(write(from,"invite",{...follow,wake:"queue"}));
    await assert.rejects(write(from,"invite",{...follow,message:"改稿"}));
    const again=await write(from,"invite",follow);
    assert.equal(again.deliveryId,r.deliveryId);
    assert.ok(again.replay);
    assert.equal(calls.length,before+Number(host==="antigravity"));
    const response={deliveryId:r.deliveryId,message:"已核对文件，尚未正式验收",requestId:"answer-"+host,wake:"queue"};
    const queued=await write(target,"reply",response);
    assert.equal(queued.wake.mode,"existing");
    assert.equal(queued.readConfirmed,false);
    assert.equal(queued.acknowledgedDeliveryId,r.deliveryId);
    assert.equal((await write(from,"invite",follow)).readConfirmed,true);
    const original=await ack(target,r.deliveryId);
    assert.equal(original.ticketId,ticketId);
    assert.equal(original.deliveryVersion,"r1");
    assert.equal(original.allowReply,true);
    assert.ok((await write(from,"invite",follow)).readConfirmed);
    const result=await write(target,"reply",response);
    assert.ok(result.replay);
    assert.equal(result.deliveryId,queued.deliveryId);
    assert.equal(result.wake.mode,"existing");
    assert.equal(result.replyTo,r.deliveryId);
    assert.equal((await team(from,"resume",{ticketId})).ticket.currentPass,false);
    assert.deepEqual(await x.permits(),[]);
    const retried=await write(from,"submit",fields);
    assert.ok(retried.replay);
    assert.equal(retried.invitation.deliveryId,r.deliveryId);
    assert.deepEqual(await x.permits(),[],"回信后重试既有交卷也不生成旧回信许可文件");
    assert.equal(calls.length,before+1);
  }
});

project("后台提示超时后本人签收，重启后 exo_receipt 与工单都保留原时间、原原因和待验收状态",async x=>{
  const {a,c,ag,alice,bob,team,write,ack,calls}=x;
  x.setOutcome({state:"unknown",reason:"host_timeout"});
  const {nodeRef}=await write(c,"commit",{node:{id:"receipt",title:"核对回执",summary:"仅合成演练"},whyChanged:"复验"});
  const {ticketId,ticketRef}=await write(c,"dispatch",{nodeRef,nodeId:"receipt",title:"核对时间",task:"核对时间"});
  const start=await write(c,"start",{ticketId,ticketRef});
  await writeFile(join(a,"report.md"),"合成记录");
  const {invitation:r}=await write(c,"submit",{ticketId,ticketRef:start.ticketRef,deliverables:["report.md"],
    deliveryVersion:"r1",usageGuide:"核对说明",requestId:"submit",invite:{targetHostId:"antigravity",targetSessionId:bob,
      requestId:"invite",message:"合成邀请"}});
  const receipt=client=>client.invoke("exo_receipt",{deliveryId:r.deliveryId,targetSessionId:bob});
  const pending=await receipt(c);
  assert.equal(pending.readConfirmed,false);assert.match(pending.receiptSummary,/超时/);
  assert.equal((await team(c,"resume",{ticketId})).handover.phase,"邀请待签收");
  await ack(ag,r.deliveryId);
  const signed=await receipt(c);
  assert.equal(signed.readConfirmed,true);assert.equal(signed.wake.reason,"host_timeout");
  assert.equal(signed.wake.state,"unknown");assert.deepEqual(signed.wake,pending.wake);
  assert.ok(signed.wake.startedAt&&signed.wake.finishedAt&&signed.createdAt&&signed.ackedAt&&signed.ackUpdatedAt);
  await x.boot();
  const fresh=await x.open("codex",alice);
  assert.deepEqual(await receipt(fresh),signed);
  const {ticket,handover}=await team(fresh,"resume",{ticketId});
  assert.equal(handover.phase,"已签收，待验收");assert.equal(ticket.currentPass,false);
  const d=handover.deliveries.at(-1);
  assert.equal(d.readConfirmed,true);assert.equal(d.deliveryId,r.deliveryId);
  assert.equal(d.wake,"unknown");assert.equal(d.wakeReason,"host_timeout");
  assert.equal(d.wakeStartedAt,signed.wake.startedAt);assert.equal(d.wakeFinishedAt,signed.wake.finishedAt);
  for(const key of ["createdAt","ackedAt","ackUpdatedAt"]) assert.equal(d[key],signed[key]);
  assert.equal(calls.length,1);
});

scenario("模拟 Codex 首发插入只一次，暂停、存储失败和通信中断不伪造受理或签收",async()=>{
  const parent=await realpath(tmpdir()), home=await mkdtemp(join(parent,"exo-first-"));
  const workspaceDir=join(home,"sample");
  let relay,paused=false,policy=true,broken=false,interrupt=true,pauseAfter=false;
  const inserts=[],inbox=[];
  const boot=()=>{
    relay?.dispose();
    relay=mountSessionRelayRoutes({register:()=>()=>{}},{exoHome:home,codexReturnEnabled:false,
      allowWake:()=>({allowed:!paused}),evaluatePolicy:()=>({allowed:policy}),
      handoffInbox:{sendHandoff:async d=>{
        assert.equal(d.tryLiveWake,false);
        if(broken) throw Error("synthetic storage failure");
        inbox.push(d);
        if(pauseAfter) paused=true;
        return {ok:true,noteId:"note-"+inbox.length};
      }},
      insertProjectCodex:async d=>{
        inserts.push(structuredClone(d));
        if(interrupt) throw Error("lost");
        return {state:"inserted",reason:"turn_steer"};
      },
    });
  };
  try {
    await mkdir(workspaceDir); boot();
    const args={fromHost:"antigravity",fromSessionId:randomUUID(),targetHostId:"codex",targetSessionId:randomUUID(),
      workspaceDir,mode:"existing",message:"合成原件",idempotencyKey:"test-dispatch"};
    const send=(extra={})=>relay.sendProject({...args,...extra});
    paused=true;
    assert.equal((await send()).ok,false);
    paused=false;policy=false;
    assert.equal((await send()).ok,false);
    policy=true;broken=true;
    assert.equal((await send()).ok,false);
    assert.equal(inserts.length+inbox.length,0);
    broken=false;
    const r=await send();
    assert.ok(r.ok);
    assert.equal(r.wake.state,"unknown");
    assert.equal(r.ackStatus,"unacked");
    assert.equal(inserts.length,1);
    assert.equal(inserts[0].projectDispatch,true);
    assert.equal(inserts[0].deliveryId,r.deliveryId);
    assert.equal(inserts[0].targetSessionId,args.targetSessionId);
    boot();
    assert.equal((await send()).deliveryId,r.deliveryId);
    const same=await send({allowReply:true});
    assert.ok(same.idempotent);
    assert.equal(same.deliveryId,r.deliveryId);
    assert.equal(same.delivery.allowReply,false);
    for (const change of [{fromSessionId:randomUUID()},{targetSessionId:randomUUID()},
        {message:"改文"},{workspaceDir:home}]) assert.equal((await send(change)).ok,false);
    assert.equal((await relay.sendToSession(args)).ok,false);
    assert.equal(inserts.length,1);
    assert.equal(inbox.length,1);
    pauseAfter=true;
    const held=await send({idempotencyKey:"later"});
    assert.equal(held.wake.state,"skipped");
    assert.equal(inserts.length,1);
    pauseAfter=false; paused=false; interrupt=false;
    const [first,second]=await Promise.all([send({idempotencyKey:"pair"}),send({idempotencyKey:"pair"})]);
    assert.ok(first.ok&&(!second.ok||second.idempotent));
    assert.equal(first.wake.state,"inserted");
    assert.equal(first.ackStatus,"unacked");
    assert.equal(inserts.length,2);
    assert.equal(inbox.length,3);
  } finally {
    relay?.dispose();
    if(dirname(home)===parent) await rm(home,{recursive:true,force:true,maxRetries:3});
  }
});
