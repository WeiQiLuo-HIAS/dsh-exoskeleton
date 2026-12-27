// Real stdio CLI + Codex adapter. A local stub records calls without any desktop delivery.
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {randomUUID} from "node:crypto";
import {createServer} from "node:http";
import {once} from "node:events";
import {mkdir, mkdtemp, readdir, realpath, rm, writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {projectAccessHint} from "../daemon/project-access.mjs";
import {projectKey} from "../shells/codex/runtime.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const script=fileURLToPath(new URL("./exo-team.mjs",import.meta.url));

test("old shell firstRead selects only the exact original session, direction and checked delivery",async()=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),"exo-catchup-"))), runtime=join(home,"runtime.json");
  const cwd=join(home,"生成的工作目录"), a=join(home,"甲","同名"), b=join(home,"乙","同名");
  for (const path of [cwd,a,b]) await mkdir(path,{recursive:true});
  const hint=projectAccessHint(script), {args,stdin,program,readOnly}=hint.firstRead;
  assert.equal(program,"node");assert.equal(readOnly,true);
  assert.deepEqual(args,[script,"catchup"]);assert.deepEqual(stdin,{});
  const actor=randomUUID(), seen=[], ticketId="T-0001";
  let origin,mode="";
  const server=createServer(async(req,res)=>{
    const send=(data,status=200)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(data));};
    if (req.url==="/health"&&req.method==="GET") return send({ok:true,origin,pid:process.pid});
    if (req.url!=="/api/exoskeleton/organ/call"||req.method!=="POST") return send({ok:false},403);
    let raw="";req.setEncoding("utf8");for await(const chunk of req)raw+=chunk;
    const d=JSON.parse(raw);seen.push(d);
    const reply=data=>send({ok:true,via:"hot_organ",organId:"project-team",action:d.action,workspaceDir:d.workspaceDir,data});
    if (d.action==="discover") {
      const workspaces=(mode==="duplicate"?[a,a]:[a,b]).map(workspaceDir=>({name:"同名",workspaceDir,projectKey:projectKey(workspaceDir)}));
      if (mode==="mismatch") workspaces[1].projectKey=projectKey(a);
      if (mode==="empty") workspaces[1].projectKey="";
      if (mode==="omitted") delete workspaces[1].projectKey;
      return reply({workspaces});
    }
    if(mode==="capture" && ["reply","ack","discuss"].includes(d.action)) {
      if(d.args.directionRef==="stale") return send({ok:false,error:"中枢拒绝过期版本"},409);
      return reply({workspaceDir:d.workspaceDir,recorded:true});
    }
    if(d.action!=="resume"||mode==="denied") return send({ok:false,error:"未获许可"},403);
    const deliveryVersion="r2", phase="原件状态未确认",next="先核对原件。";
    const directions=[6,2,3,4,5].map(n=>({key:n===6?"更正":"其他"+n,id:"ev-"+n,summary:"要求"+n,at:new Date(n).toISOString()}));
    return reply({actor:"codex",alignmentScope:"session",workspaceDir:d.workspaceDir,
      ...(mode==="failed"?{ok:false}:{}),
      directionRef:"a".repeat(24),directions,attention:{directionId:"ev-6"},unreadCount:1,
      unread:[{deliveryId:"only",fromHost:"antigravity",message:"不可复制私信原文"}],
      ticket:{ticketId,column:"in-review",integrity:"changed",currentPass:false,meta:{deliveryVersion}},
      handover:{ticketId,deliveryVersion,phase,next,blocked:true},
      handoverSummary:{activeTicketId:ticketId,deliveryVersion,phase:"待独立验收",blocked:false,
        candidates:[{ticketId,phase:"待独立验收"}],pendingReviews:[{ticketId,version:deliveryVersion,blocked:false}]}
    });
  });
  const env={USERPROFILE:home,HOME:home,EXOSKELETON_HOME:home,CODEX_HOME:home,APPDATA:home,LOCALAPPDATA:home,
    EXOSKELETON_RUNTIME_FILE:runtime,TEMP:home,TMP:home,EXOSKELETON_NO_AUTO_START:"1",
    EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1"};
  for(const k of ["SystemRoot","ComSpec","Path","PATH","PATHEXT"]) if(process.env[k])env[k]=process.env[k];
  const run=(input,sid=actor,action=args[1])=>new Promise((ok,no)=>{
    const c=spawn(process.execPath,[script,action],{cwd,env:{...env,...(sid?{CODEX_THREAD_ID:sid}:{})},windowsHide:true,shell:false,
      stdio:["pipe","pipe","pipe"]});
    const timer=setTimeout(()=>c.kill(),12000);
    let out="",err="";c.stdout.setEncoding("utf8");c.stderr.setEncoding("utf8");
    c.stdout.on("data",s=>out+=s);c.stderr.on("data",s=>err+=s);
    c.on("error",no);c.on("close",code=>{clearTimeout(timer);if(code)return no(Error(err));
      try{ok(JSON.parse(out));}catch(e){no(e);}});
    c.stdin.on("error",()=>{});c.stdin.end(JSON.stringify(input));
  });
  try {
    server.listen(0,"127.0.0.1");await once(server,"listening");origin="http://127.0.0.1:"+server.address().port;
    await writeFile(runtime,JSON.stringify({origin,pid:process.pid}));
    const list=await run(stdin);
    assert.equal(list.phase,"select");assert.deepEqual(list.projects.map(p=>p.workspaceDir),[a,b]);
    assert.equal(seen.length,1);assert.equal(seen[0].workspaceDir,undefined);
    const request={projectKey:list.projects[1].projectKey,ticketId};
    const current=await run(request);
    assert.deepEqual(seen.map(x=>x.action),["discover","discover","resume"]);
    assert.equal(seen[2].sessionId,actor);assert.equal(seen[2].workspaceDir,b);
    assert.deepEqual(seen[2].args,{ticketId});
    assert.equal(current.phase,"ready");assert.equal(current.workspaceDir,b);
    assert.equal(current.directionCount,5);assert.equal(current.directions.at(-1).id,"ev-6");
    assert.equal(current.handoverSummary.phase,"原件状态未确认");
    assert.equal(current.handoverSummary.next,"先核对原件。");
    assert.equal(current.handoverSummary.pendingReviews[0].blocked,true);
    assert.equal(current.handoverSummary.candidates[0].phase,current.handoverSummary.phase);
    assert.equal(current.unread[0].deliveryId,"only");assert.equal(current.unread[0].message,undefined);
    assert.deepEqual(current.next.stdin,{workspaceDir:b,ticketId});
    await assert.rejects(run(request,""),/身份/);
    await assert.rejects(run({workspaceDir:cwd}),/只接收/);
    for (mode of ["mismatch","empty"]) {
      const n=seen.length;
      await assert.rejects(run(request),/指纹不一致/);
      assert.deepEqual(seen.slice(n).map(d=>d.action),["discover"]);
    }
    mode="omitted";assert.equal((await run({})).projects[1].projectKey,request.projectKey);
    mode="duplicate";await assert.rejects(run({...request,projectKey:projectKey(a)}),/不唯一/);
    mode="denied";await assert.rejects(run(request),/未获许可/);
    mode="failed";await assert.rejects(run(request),/未核对/);
    assert.ok(seen.every(d=>d.actor==="codex"&&d.organId==="project-team"&&
      (d.action==="discover"?!d.workspaceDir:d.action==="resume"&&d.workspaceDir===b)));
    mode="capture";
    const before=seen.length, ack={workspaceDir:b,deliveryId:"SD-example1-123"};
    assert.equal((await run(ack,actor,"ack")).recorded,true);
    assert.equal((await run({...ack,message:"仅排队",wake:"queue",requestId:"reply1"},actor,"reply")).recorded,true);
    await assert.rejects(run({workspaceDir:b,directionRef:"stale",requestId:"old",note:"原版"},actor,"discuss"),/中枢拒绝过期版本/);
    await assert.rejects(run(ack,"","ack"),/会话上下文/);
    for(const action of ["wake","artifact_track","artifact_check","artifact_write"])
      await assert.rejects(run(ack,actor,action),/directionRef/);
    assert.deepEqual(seen.slice(before).map(d=>d.action),["ack","reply","discuss"]);
    assert.ok(seen.slice(before).every(d=>d.sessionId===actor&&d.workspaceDir===b));
    assert.deepEqual(seen[before].args,{deliveryId:ack.deliveryId});
    assert.deepEqual(seen[before+1].args,{deliveryId:ack.deliveryId,message:"仅排队",wake:"queue",requestId:"reply1"});
    assert.equal(seen[before+2].args.directionRef,"stale");
    assert.deepEqual(await readdir(cwd),[]);
  } finally {
    const closed=once(server,"close");server.close();server.closeAllConnections();await closed;
    await rm(home,{recursive:true,force:true,maxRetries:3});
  }
},35000);
