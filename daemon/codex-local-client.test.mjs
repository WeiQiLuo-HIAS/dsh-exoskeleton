// Strictly in-process. The file name below does not name an executable.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { deliverCodex } from "./codex-local-client.mjs";
import { insertProjectCodex } from "./codex-return.mjs";
import { projectKey } from "../shells/codex/runtime.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

const file=join(tmpdir(),"synthetic-client-never-launch");
const row={fromHost:"antigravity",fromSessionId:randomUUID(),targetHostId:"codex",targetSessionId:randomUUID(),
  projectDispatch:true,workspaceDir:join(tmpdir(),"模拟项目"),deliveryId:"SD-example1-1234",message:"机密正文"};
function environment(change={}){
  const commands=[],requests=[];
  let killed=0;
  const call=async (target,run,options)=>{
    assert.equal(target,file);
    assert.equal(options.live,true);
    return run(async(method,args)=>{
      requests.push({method,args});
      if(method==="thread/read") return {thread:{id:row.targetSessionId,status:{type:change.state||"active"},...change.thread}};
      if(method==="thread/turns/list") return {data:[{status:"inProgress",id:"active-turn"}]};
      if(method==="turn/steer"){
        if(change.error) throw Error(change.error);
        return {turnId:change.turnId||"active-turn"};
      }
      throw Error("unexpected command");
    });
  };
  const spawnChild=(bin,args,options)=>{
    commands.push({bin,args,options});
    const child=new EventEmitter();
    child.kill=()=>++killed;
    for(const side of ["stdout","stderr"]){
      child[side]=new EventEmitter();
      child[side].setEncoding=()=>{};
    }
    queueMicrotask(()=>{
      child.emit("spawn");
      for(const s of change.warnings||[]) child.stderr.emit("data",s);
      if(!change.hang) child.emit("close",change.code||0);
    });
    return child;
  };
  const deliver=(bin,params)=>deliverCodex(bin,params,{call,spawnChild,queueTimeout:30});
  return {commands,requests,deliver,killed:()=>killed,
    send:(letter=row)=>insertProjectCodex(file,letter,deliver)};
}
test("原会话活跃时向当前轮插入项目原话及回读编号，不带对端会话 UUID，支持同宿主跨会话",async()=>{
  for(const d of [row,{...row,fromHost:"codex"},{...row,projectDispatch:false,replyTo:"SD-example2-5678"}]){
    const c=environment();
    assert.deepEqual(await c.send(d),{state:"inserted",reason:"turn_steer"});
    assert.deepEqual(c.requests.map(x=>x.method),["thread/read","thread/turns/list","turn/steer"]);
    assert.equal(c.commands.length,0);
    for(const x of c.requests) assert.equal(x.args.threadId,d.targetSessionId);
    const steer=c.requests.at(-1).args;
    assert.equal(steer.expectedTurnId,"active-turn");
    const [{text}]=steer.input;
    for(const v of [d.deliveryId,projectKey(d.workspaceDir),d.replyTo].filter(Boolean)) assert.ok(text.includes(v));
    for(const v of [d.message,d.workspaceDir,d.fromHost]) assert.ok(text.includes(v));
    assert.ok(!text.includes(d.fromSessionId));
  }
});
test("原会话空闲时插入只排入同一会话并请求继续，并如实标注回退原因，普通 queue 不尝试恢复",async()=>{
  const c=environment({state:"idle"});
  assert.deepEqual(await c.send(),{state:"queued",reason:"resume_requested",steerFallbackReason:"thread_not_active"});
  assert.deepEqual(c.requests.map(x=>x.method),["thread/read"]);
  assert.equal(c.commands.length,1);
  const [{args,options,bin}]=c.commands;
  assert.equal(bin,file);
  assert.equal(options.windowsHide,true);
  assert.equal(options.shell,false);
  assert.deepEqual(args,["queue","--thread",row.targetSessionId,"--message",args[4],"--resume"]);
  assert.ok(args[4].includes(row.deliveryId)&&args[4].includes(row.message)&&args[4].includes(row.workspaceDir)&&!args[4].includes(row.fromSessionId));
  const normal=environment();
  const text="只排队的合成提示";
  assert.deepEqual(await normal.deliver(file,{text,sessionId:row.targetSessionId,mode:"queue"}),{state:"queued",reason:"queue_only"});
  assert.equal(normal.requests.length,0);
  assert.deepEqual(normal.commands[0].args,["queue","--thread",row.targetSessionId,"--message",text]);
  const warned=environment({warnings:["warning: queue state unknown"]});
  assert.deepEqual(await warned.deliver(file,{text,sessionId:row.targetSessionId,mode:"queue"}),
    {state:"queued_warning",reason:"queue_unconfirmed"});
});
test("插入已尝试后无确认、轮次改变、宿主拒绝，均不重复启动队列或改投",async()=>{
  for(const [options,state] of [[{error:"disconnected"},"unknown"],[{error:"rpc_rejected"},"rejected"],
    [{turnId:"another"},"unknown"],[{thread:{id:randomUUID()}},"rejected"],[{thread:{canAcceptDirectInput:false}},"rejected"]]){
    const c=environment(options);
    assert.equal((await c.send()).state,state);
    assert.equal(c.commands.length,0);
    assert.equal(c.requests.filter(r=>r.method==="turn/steer").length,options.thread?0:1);
  }
});
test("非法原件、缺少原会话、调换宿主等在接入原生客户端前拒绝（放行合法同宿主协作）",async()=>{
  const c=environment();
  for(const change of [{fromHost:""},{targetHostId:"other"},{fromSessionId:""},{targetSessionId:""},
    {workspaceDir:"relative"},{projectDispatch:false},{deliveryId:"wrong"},{replyTo:"invalid"}]){
    assert.equal((await c.send({...row,...change})).state,"rejected");
  }
  assert.equal((await insertProjectCodex(null,row,c.deliver)).state,"unavailable");
  assert.equal(c.commands.length+c.requests.length,0);
  assert.equal((await c.send({...row,fromHost:"codex"})).state,"inserted");
});
test("空闲排入原会话时遇到恢复警告、失败或超时不能冒报插入",async()=>{
  for(const warnings of [["warning"],["could ","not resume"],["恢复失败"],["Resume unsuccessful"],["Resume unavailable"]]){
    const c=environment({state:"idle",warnings});
    assert.deepEqual(await c.send(),{state:"queued_warning",reason:"resume_unconfirmed",steerFallbackReason:"thread_not_active"});
    assert.equal(c.commands.length,1);
  }
  const slow=environment({state:"idle",hang:true});
  assert.equal((await slow.send()).reason,"queue_timeout");
  assert.equal(slow.killed(),1);
  const rejected=environment({state:"idle",code:1});
  assert.equal((await rejected.send()).state,"unknown");
});
