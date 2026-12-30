#!/usr/bin/env node
// Isolated workspace. No session relay, no live daemon discovery or writes.
// Use the real CLI from each invited host, with useBootstrap:true.
import { randomUUID } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { listenIsolatedHttp } from "../daemon/isolated-http.mjs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { checkLocalDaemonAccess, createHttpWebServerAdapter, resolveDaemonIsolation, sendJson } from "../daemon/server-helpers.mjs";
import { mountProjectRoomRoutes } from "../daemon/server-routes-ui.mjs";
import { createProjectRoom } from "../daemon/project-room.mjs";
import { createThoughtRuntime, createThoughtParticipantResolver, mountThoughtRoutes } from "../daemon/thought-routes.mjs";
import { createResourceGovernor } from "../daemon/resource-governor.mjs";
import { connect } from "../shells/codex/runtime.mjs";

const home = fileURLToPath(new URL("../.workbench/thought-trial/", import.meta.url));
const runtimeFile = dir => join(dir,"runtime.json");
const ip = "127.0.0.1";

function current(dir) {
  try { return JSON.parse(readFileSync(runtimeFile(dir),"utf8")); }
  catch (e) { if (e.code==="ENOENT") return null; throw e; }
}

function prepare(dir) {
  mkdirSync(dir,{recursive:true,mode:0o700});
  if (relative(realpathSync(dir),dir)) throw Error("试用目录不能经过链接。");
  const prev = current(dir);
  if (!prev) return;
  if (!prev.thoughtTrial || !Number.isSafeInteger(prev.pid) || prev.pid<=0) throw Error("请核对试用目录内已有的运行记录。");
  try { process.kill(prev.pid,0); }
  catch (e) {
    if (e.code==="ESRCH" && current(dir)?.shutdown===prev.shutdown) {
      unlinkSync(runtimeFile(dir));
      return;
    }
    throw e;
  }
  throw Error("试用服务已在运行。用 status 查看，退出用 stop。");
}

// The journal lists actions and the resulting visible post numbers, never
// account/session IDs, prompt contents or hidden answers. Read public answers
// using the real topic API. Driver evidence follows the normal unseal rules.
function observed(service,dir) {
  const path=join(dir,"actions.jsonl");
  return {async run(input,who) {
    const result=await service.run(input,who);
    const row={at:new Date().toISOString(),host:who.hostId||"owner",action:input.action,
      topicId:result.topicId||input.topicId,requestId:input.requestId,ok:result.ok,
      errorCode:result.errorCode,state:result.state,seq:result.seq,latestSeq:result.latestSeq,
      afterSeq:input.afterSeq,replySeq:input.replySeq??input.parentSeq,readUpToSeq:input.readUpToSeq,
      replay:result.replay};
    try { appendFileSync(path,JSON.stringify(row)+"\n",{mode:0o600}); }
    catch { console.error("试用操作记录写入失败，请通过原号核对本帖。"); }
    return result;
  }};
}

export async function startThoughtTrial({dir=home, hosts, roomId, rosterHome}={}) {
  if (roomId!==undefined && !/^group-[a-z0-9]{4,32}$/.test(roomId)) throw Error("请指定单个已有自建群。");
  prepare(dir);
  const web=createHttpWebServerAdapter(), streams=new Set(), shutdown=randomUUID();
  const governor=createResourceGovernor();
  function emit(name,payload) {
    const event="event: "+name+"\ndata: "+JSON.stringify(payload)+"\n\n";
    for (const res of streams) res.write(event);
  }
  // One explicitly selected group can supply membership. The resolver never
  // loads messages, copies a roster, connects to a daemon or sends a letter.
  const resolveParticipant=roomId?createThoughtParticipantResolver({
    exoHome:rosterHome||resolveDaemonIsolation().exoHome,onlyRoom:roomId,
  }):null;
  const service=createThoughtRuntime({exoHome:dir,thoughtTrial:true,hosts,emit,resolveParticipant,
    capacity:()=>Math.min(3,governor.getStatus().cap.recommended)});
  const disposeThought=mountThoughtRoutes(web,observed(service,dir));
  const offlineDirectory={listAllSessions:async()=>({sessions:[]})};
  const rooms=createProjectRoom({exoHome:dir,workspaces:()=>({workspaces:[]}),
    getRelay:()=>offlineDirectory,getCodex:()=>null,allowed:()=>false,
    resolveProject:async()=>({ok:false,error:"试用实例不挂载项目。"})});
  const roomRoutes=mountProjectRoomRoutes(web,{exoHome:dir,group:{
    run(input) {
      if (!["projects","history","context"].includes(input?.action) ||
          (input.workspaceDir && input.workspaceDir!=="@all") || (input.roomId && input.roomId!=="@all"))
        return {ok:false,status:403,error:"试用实例仅支持议题，不连接正式群聊。"};
      return rooms.run(input);
    },
  }});
  const server=createServer(web.dispatch);
  let closing;
  function close() {
    if (closing) return closing;
    closing=(async()=>{
      for (const res of streams) res.end();
      const done=new Promise(resolve=>server.close(resolve));
      server.closeAllConnections();
      disposeThought();
      roomRoutes.dispose();
      service.close();
      governor.dispose();
      await done;
      if (current(dir)?.shutdown===shutdown) unlinkSync(runtimeFile(dir));
    })();
    return closing;
  }
  function route(path,method,handle) {
    web.register({kind:"exact",path,handler(req,res) {
      res.setHeader("Cache-Control","no-store");
      const gate=checkLocalDaemonAccess(req);
      if(!gate.ok)return sendJson(res,gate.status,{ok:false,error:gate.error});
      if(req.method!==method)return sendJson(res,405,{ok:false});
      return handle(req,res);
    }});
  }
  const identity=()=>({ok:true,thoughtTrial:true,pid:process.pid,origin:web.getOrigin(),roomId});
  route("/health","GET",(_req,res)=>sendJson(res,200,identity()));
  route("/api/workbench-v2/events","GET",(_req,res)=>{
    res.writeHead(200,{"Content-Type":"text/event-stream","Cache-Control":"no-store"});
    res.write(": connected\n\n");
    streams.add(res);
    res.on("close",()=>streams.delete(res));
  });
  route("/trial/stop","POST",(req,res)=>{
    if (req.headers["x-trial-stop"]!==shutdown) return sendJson(res,403,{ok:false});
    res.once("finish",()=>setImmediate(close));
    sendJson(res,200,{ok:true,stopping:true});
  });
  try {
    await listenIsolatedHttp(server,ip);
    const {port}=server.address();
    if(port===18956)throw Error("本次未取得独立试用端口。");
    web.setAddress(ip,port);
    writeFileSync(runtimeFile(dir),JSON.stringify({...identity(),shutdown}),{flag:"wx",mode:0o600});
    return {...identity(),close};
  } catch(e) {
    await close();
    throw e;
  }
}

function describe({pid,origin,roomId}) {
  return {ok:true,pid,origin,rooms:origin+"/rooms",home,actions:join(home,"actions.jsonl"),
    topicStore:join(home,"thought","topics.sqlite"),roomId,useBootstrap:true,liveRelay:false};
}
async function main(action) {
  if (action==="start") {
    const args=process.argv.slice(3);
    if(args.length&&(args.length!==2||args[0]!=="--room"))throw Error("可选参数为 --room 自建群编号。");
    const instance=await startThoughtTrial({roomId:args[1]});
    for (const sig of ["SIGINT","SIGTERM"]) process.once(sig,()=>instance.close());
    return describe(instance);
  }
  if(action==="status"||action==="stop") {
    const api=await connect({thoughtTrial:true});
    const record=current(home);
    if(record?.origin!==api.origin||record.pid!==api.pid||!record.shutdown)
      throw Error("试用服务已切换，请重新核对。");
    if (action==="status") return describe(record);
    const result=await fetch(api.origin+"/trial/stop",{method:"POST",redirect:"error",signal:AbortSignal.timeout(3000),
      headers:{"x-trial-stop":record.shutdown}});
    if (!result.ok) throw Error("试用服务拒绝退出请求。");
    return result.json();
  }
  return {usage:"node scripts/exo-thought-trial.mjs start [--room group-...] | status | stop",
    note:"只绑定本机随机端口。每个原会话用 exo-thought.mjs 传 useBootstrap=true 进入同帖。试用不投递正式会话，仅按明确请求调用独立模型。"};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {console.log(JSON.stringify(await main(process.argv[2])));}
  catch(e) { console.error(e.message); process.exitCode=1; }
}
