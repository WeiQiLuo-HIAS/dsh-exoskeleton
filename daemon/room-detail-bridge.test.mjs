// Isolated CLI -> MCP -> project-team -> custom room -> second CLI.
// Both identities, the host catalog and the timeline are disposable.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { createProjectTeamOrgan } from "../organs/project-team.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const cliRoot=fileURLToPath(new URL("../scripts/",import.meta.url));
const one=randomUUID(),two=randomUUID();
const stamp=()=>new Date().toISOString();

async function fixture(work){
  const home=await mkdtemp(join(await realpath(tmpdir()),"room-detail-test-"));
  const workspaceDir=join(home,"project"),runtime=join(home,"runtime.json");
  await mkdir(workspaceDir);
  const sessions=[one,two].map(sessionId=>({id:sessionId,sessionId,hostId:"codex",workspaceDir,
    updatedAt:stamp(),title:"同名私聊",runState:"RUN_STATE_RUNNING"}));
  const events=sessions.map(s=>({id:randomUUID(),workspaceDir,actor:s.hostId,kind:"sync",recordedAt:stamp(),
    data:{protocol:"exo.project-team.v1",participantSessionId:s.id,team:{action:"align",note:"确认"}}}));
  const timeline={readAll:()=>structuredClone(events),append:e=>events.push({...structuredClone(e),
    id:randomUUID(),workspaceDir,recordedAt:stamp()})};
  const kernel={getState:()=>({workspaceDir}),getChassis:()=>({timeline})};
  const sent=[],calls=[],mode={};
  const codex={
    listCodexMobile:async()=>({ok:true,sessions}),
    deliverCodexRoom:async msg=>{
      sent.push(msg);
      return {ok:true,hostId:"codex",sessionId:msg.sessionId,deliveryId:"co-"+randomUUID(),
        wakeState:"inserted",readConfirmed:true};
    },
  };
  const relay={
    listAllSessions:async()=>({ok:true,sessions:[]}),
    projectInbox:()=>[],projectLetters:()=>[],roomLetters:()=>[],
  };
  const openRoom=()=>createProjectRoom({exoHome:home,getRelay:()=>relay,getCodex:()=>codex,
    workspaces:()=>({workspaces:[{workspaceDir,name:"临时项目"}]}),allowed:()=>true,
    resolveProject:async()=>({ok:true,workspaceDir,kernel}),scriptPath:join(cliRoot,"exo-room.mjs")});
  let room=openRoom(),origin="";
  const team=createProjectTeamOrgan({getOrigin:()=>origin,getRelay:()=>relay,
    allowWrite:()=>({allowed:true}),room:(input,meta)=>room.run(input,meta)});
  const invoke=(action,args,sessionId=one)=>team.invoke(action,args,{actor:"codex",
    sessionId,workspaceDir,requestedWs:workspaceDir,kernel});
  const server=createServer(async(req,res)=>{
    const reply=(data,status=200)=>{
      res.writeHead(status,{"content-type":"application/json"});
      res.end(JSON.stringify(data));
    };
    if(req.url==="/health")return reply({ok:true,pid:process.pid,origin});
    try{
      let raw="";
      req.setEncoding("utf8");
      for await(const chunk of req)raw+=chunk;
      const body=JSON.parse(raw);
      calls.push(body);
      if(req.url==="/api/exoskeleton/project-room"){
        const direct=await room.run(body);
        if(mode.lostDetail&&body.action==="send"&&direct.message)delete direct.message.detail;
        return reply(direct);
      }
      if(req.url!=="/api/exoskeleton/organ/call"||body.organId!=="project-team")
        return reply({ok:false,error:"错误地址"},404);
      const data=structuredClone(await invoke(body.action,body.args,body.sessionId));
      if(mode.legacy&&body.action==="help")delete data.roomProtocol.roomDetail;
      if(mode.lostDetail&&body.action==="room_send")delete data.room.message.detail;
      return reply({ok:true,via:"hot_organ",organId:body.organId,action:body.action,workspaceDir,data});
    }catch(e){reply({ok:false,error:e.message},409);}
  });
  try{
    await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
    origin="http://127.0.0.1:"+server.address().port;
    await writeFile(runtime,JSON.stringify({pid:process.pid,origin}));
    const cli=(entry,action,args,sessionId=one)=>new Promise((resolve,reject)=>{
      const env={HOME:home,USERPROFILE:home,EXOSKELETON_HOME:home,EXOSKELETON_RUNTIME_FILE:runtime,
        CODEX_THREAD_ID:sessionId,EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1"};
      for(const k of ["SystemRoot","COMSPEC","Path","TEMP","TMP"])if(process.env[k])env[k]=process.env[k];
      const child=spawn(process.execPath,[join(cliRoot,entry+".mjs"),action],{
        env,cwd:home,windowsHide:true,shell:false,stdio:["pipe","pipe","pipe"]
      });
      let output="",error="";
      child.stdout.setEncoding("utf8").on("data",c=>{output+=c;});
      child.stderr.setEncoding("utf8").on("data",c=>{error+=c;});
      child.on("error",reject);
      child.on("close",code=>resolve({code,error,output}));
      child.stdin.end(JSON.stringify(args));
    });
    const created=await room.run({action:"create_group",title:"隔离群",memberIds:sessions.map(s=>keyOf(s.hostId,s.id))});
    assert.equal(created.ok,true,created.error);
    await work({cli,invoke,sent,calls,mode,workspaceDir,groupId:created.workspaceDir,
      restart:async()=>{await room.awaitDeliveries();room=openRoom();}});
  }finally{
    await room.awaitDeliveries();
    server.closeAllConnections();
    await new Promise(resolve=>server.close(resolve));
    await rm(home,{recursive:true,force:true,maxRetries:3});
  }
}
async function result(response){
  const value=await response;
  assert.equal(value.code,0,value.error);
  return JSON.parse(value.output);
}

test("项目通道点名发长明细，重建群服务后另一位用单条原件号与作者用原请求号各自读回全文",()=>fixture(
  async({cli,invoke,sent,calls,workspaceDir,groupId,restart})=>{
    const roster=await invoke("room_history",{groupId});
    const recipient=roster.room.participants.find(p=>p.id===keyOf("codex",two));
    assert.ok(recipient?.address);
    const notify={mode:"insert",recipients:[recipient.address]};
    const text="主结论，先看一条。",detail="\n  现场记录\n"+"一二三四五六七八九十".repeat(500)+"\n最后一行。  \r\n";
    const requestId="detail-one";
    const reply=await result(cli("exo-team","room_send",{workspaceDir,groupId,requestId,text,detail,notify}));
    assert.equal(calls.filter(c=>c.action==="help").length,1);
    assert.equal(calls.find(c=>c.action==="room_send").args.detail,detail);
    assert.equal(reply.room.message.detail,detail);
    const messageId=reply.room.message.id;
    await restart();
    assert.equal(sent.length,1);
    assert.equal(sent[0].sessionId,two);
    assert.ok(sent[0].text.includes("另附技术明细"));
    assert.ok(!sent[0].text.includes("最后一行"));
    assert.equal(sent[0].detail,detail);
    const original=await result(cli("exo-room","history",{messageId},two));
    assert.equal(original.messages[0].text,text);
    assert.equal(original.messages[0].detail,detail);
    const check=await result(cli("exo-team","room_history",{workspaceDir,groupId,sentRequestId:requestId}));
    assert.equal(check.room.messages[0].detail,detail);
    assert.equal(check.room.messages[0].id,messageId);
    assert.equal(sent.length,1);
  }));

test("新客户端遇未声明明细的旧通道，在发正文前拦下；不影响普通发群和老客户端传参",()=>fixture(
  async({cli,invoke,calls,mode,workspaceDir,groupId})=>{
    mode.legacy=true;
    const message={text:"此处不应只有正文",detail:"还需核对时间",requestId:"before"};
    const project=await cli("exo-team","room_send",{workspaceDir,groupId,...message});
    const group=await cli("exo-room","send",{workspaceDir:groupId,projectDir:workspaceDir,...message});
    for(const reply of [project,group]){
      assert.notEqual(reply.code,0);
      assert.match(reply.error,/明细尚未送出/);
    }
    assert.equal(calls.filter(c=>c.action==="room_send"||c.action==="send").length,0);
    const plain=await result(cli("exo-team","room_send",{workspaceDir,groupId,text:"普通讨论",requestId:"text"}));
    assert.equal(plain.room.message.text,"普通讨论");
    const before=calls.length;
    const simple=await result(cli("exo-team","room_send",{workspaceDir,text:"普通项目群发言",requestId:"plain"}));
    assert.equal(simple.room.message.text,"普通项目群发言");
    assert.deepEqual(calls.slice(before).map(c=>c.action),["room_send"]);
    // A legacy client sends the old envelope without a capability probe.
    const old=await invoke("room_send",{groupId,...message});
    const found=await result(cli("exo-room","history",{messageId:old.room.message.id},two));
    assert.equal(found.messages[0].detail,message.detail);
  }));

test("新通道已声明明细但回执缺字段，客户端只能提示核对原号，直连与插件均不补发",()=>fixture(
  async({cli,invoke,calls,mode,workspaceDir,groupId})=>{
    mode.lostDetail=true;
    for(const [entry,action,args] of [
      ["exo-team","room_send",{workspaceDir,groupId}],
      ["exo-room","send",{workspaceDir:groupId}],
    ]){
      const requestId="lost-"+entry,detail="单条原件保留此行："+entry;
      const sent=await cli(entry,action,{...args,text:"正文仍在",detail,requestId});
      assert.notEqual(sent.code,0);
      assert.match(sent.error,/明细未核对一致.*勿重发/);
      const found=await invoke("room_history",{groupId,sentRequestId:requestId});
      assert.equal(found.room.message.detail,detail);
    }
    assert.equal(calls.filter(c=>c.action==="room_send"||c.action==="send").length,2);
  }));
