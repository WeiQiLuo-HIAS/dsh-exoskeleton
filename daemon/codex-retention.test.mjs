// All callers, including the app-server transport, are in-process fixtures.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCodexMobile } from "./codex-mobile.mjs";
import { readCodexMobile } from "./codex-mobile-read.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const hash = s => createHash("sha256").update(s).digest("hex");

function isolated(name, run) {
  test(name, async () => {
    const home = mkdtempSync(join(tmpdir(),"codex-retention-"));
    const db = join(home,"tape","mobile-codex-receipts.json");
    const file = join(home,"fake.exe"), workspaceDir = join(home,"native"), sessionId = randomUUID();
    const q = {sessionId,workspaceDir,projectWorkspaceDir:join(home,"project"),
      deviceId:"phone",requestId:"first",text:"正文\r\n    保留最后一行"};
    const sent = [], reads = [];
    const boot = (options={}) => createCodexMobile({
      exoHome:home, file, allowed:()=>true,
      call:async()=>({data:[{id:sessionId,cwd:workspaceDir,status:{type:"idle"}}]}),
      deliver:async(_,d)=>{ sent.push(d); return {state:"queued"}; },
      read:async(_,d)=>{ reads.push(d); return {state:"pending"}; },
      ...options,
    });
    try {
      mkdirSync(join(home,"tape"));
      await run({boot,db,file,q,sent,reads});
    } finally { rmSync(home,{recursive:true,force:true,maxRetries:3}); }
  });
}

// Emit an exact final answer in a synthetic thread, with a split user item.
function peer(sessionId, input) {
  return () => {
    const proc = new EventEmitter(), turnId=randomUUID();
    proc.stdout = new EventEmitter();
    proc.stdout.setEncoding = () => {};
    proc.stdin = new EventEmitter();
    proc.stdin.end = () => queueMicrotask(()=>proc.emit("close",0));
    proc.stdin.write = line => {
      const {id,method}=JSON.parse(line);
      if (method==="initialized") return;
      const result = {
        initialize:{},
        "thread/read":{thread:{id:sessionId,status:{type:"idle"}}},
        "thread/turns/list":{data:[{id:turnId,status:"completed"}]},
        "thread/items/list":{data:[
          {turnId,item:{type:"agentMessage",phase:"final_answer",text:"已核对最后一行"}},
          {turnId,item:{type:"userMessage",content:[input.slice(0,10),input.slice(10)].map(text=>({type:"text",text}))}},
        ]},
      }[method];
      queueMicrotask(()=>proc.stdout.emit("data",JSON.stringify({id,result})+"\n"));
    };
    return proc;
  };
}

isolated("129 次手机直发后重启，断线首号只读，整段提示一致才接收迟到答复",async ({boot,db,file,q,sent,reads})=>{
  const api=boot({deliver:async(_,d)=>{
    sent.push(d);
    if (sent.length===1) throw Error("lost response");
    return {state:"queued"};
  }});
  const a=await api.sendCodexMobile(q);
  assert.equal(a.deliveryStatus,"unconfirmed");
  for (let n=1;n<=128;n++)
    assert.equal((await api.sendCodexMobile({...q,requestId:"later-"+n,text:"后来 "+n})).ok,true);
  const raw=readFileSync(db,"utf8");
  assert.ok(!raw.includes("保留最后一行"));
  assert.equal(JSON.parse(raw).rows.filter(x=>x.prompt).length,128);
  const other=boot();
  const replay=await other.sendCodexMobile(q);
  assert.equal(replay.deliveryId,a.deliveryId);
  assert.equal(replay.completed,false);
  assert.equal((await other.sendCodexMobile({...q,text:q.text+"改动"})).reason,"request_conflict");
  assert.equal((await other.sendCodexMobile({...q,projectWorkspaceDir:q.workspaceDir})).reason,"request_conflict");
  assert.equal((await other.readCodexMobile({...q,deviceId:"other"})).reason,"not_found");
  const original=sent[0].text.replace(/\r\n/g,"\n");
  const lookup=reads[0];
  assert.equal(lookup.expectedPrompt,undefined);
  assert.equal(lookup.expectedPromptDigest,hash(JSON.stringify(original)));
  for (const wrong of [original.slice(0,-1),original+"!",original.replace(a.deliveryId,"SD-other000-aa")]) {
    const v=await readCodexMobile(file,lookup,peer(q.sessionId,wrong));
    assert.equal(v.state,"pending");
    assert.ok(!v.reply);
  }
  const now=boot({read:(bin,d)=>readCodexMobile(bin,d,peer(q.sessionId,original))});
  const late=await now.readCodexMobile({...q,deliveryId:a.deliveryId});
  assert.equal(late.reply,"已核对最后一行");
  assert.equal(late.completed,true);
  assert.equal((await boot().sendCodexMobile(q)).deliveryId,a.deliveryId);
  assert.equal(sent.length,129);
});

isolated("已结案回执过期仍按设备、项目、版本和正文判重，进度不会被当成结束",async ({boot,q,sent,reads})=>{
  const api=boot({read:async(_,d)=>d.expectedPrompt.endsWith("进行中")
    ? {state:"pending",partial:true,reply:"准备中"} : {state:"replied",reply:"完成"}});
  const first={...q,delegateReceipt:{refMessageId:"m",refVersionId:"v1"}};
  const a=await api.sendCodexMobile(first);
  assert.equal((await api.readCodexMobile(q)).completed,true);
  const partial={...q,text:"进行中",requestId:"progress"};
  const b=await api.sendCodexMobile(partial);
  assert.equal((await api.readCodexMobile(partial)).partial,true);
  for (let n=1;n<=128;n++) {
    const next={...q,requestId:"done-"+n};
    assert.equal((await api.sendCodexMobile(next)).ok,true);
    assert.equal((await api.readCodexMobile(next)).completed,true);
  }
  const other=boot();
  for (const r of [await other.sendCodexMobile(first),
    await other.readCodexMobile({...q,requestId:"",deliveryId:a.deliveryId})]) {
    assert.equal(r.reason,"expired_receipt");
    assert.equal(r.deliveryId,a.deliveryId);
    assert.match(r.error,/不要重发/);
    assert.ok(!r.ok && !r.completed && !r.reply);
  }
  assert.equal((await other.sendCodexMobile({...first,delegateReceipt:{refMessageId:"m",refVersionId:"v2"}})).reason,"request_conflict");
  assert.equal((await other.sendCodexMobile({...first,text:"changed"})).reason,"request_conflict");
  assert.equal((await other.readCodexMobile({...q,projectWorkspaceDir:q.workspaceDir})).reason,"not_found");
  assert.equal(reads.length,0);
  assert.equal((await other.sendCodexMobile(partial)).deliveryId,b.deliveryId);
  assert.equal(reads.length,1);
  assert.equal(sent.length,130);
});

isolated("原版预占在首次有效写入时升级，坏档和重复绑定均不覆盖、不提交",async ({boot,db,q,sent})=>{
  const id="SD-legacy00-a123", row={id,key:q.requestId,sid:q.sessionId,dir:q.workspaceDir,
    project:q.projectWorkspaceDir,device:hash("shellmind:codex:"+q.deviceId),
    fp:hash(JSON.stringify([q.sessionId,q.workspaceDir,q.text])),
    prompt:"【ShellMind 手机来信 "+id+"】\n"+q.text,outcome:"attempting",at:new Date().toISOString()};
  const legacy=JSON.stringify({version:1,rows:[row]});
  writeFileSync(db,legacy);
  const api=boot();
  assert.equal((await api.sendCodexMobile(q)).deliveryId,id);
  assert.equal(readFileSync(db,"utf8"),legacy);
  assert.equal((await api.sendCodexMobile({...q,requestId:"other"})).ok,true);
  const saved=JSON.parse(readFileSync(db,"utf8"));
  assert.equal(saved.version,2);
  assert.equal((await boot().sendCodexMobile(q)).deliveryId,id);
  for (const data of ["{",JSON.stringify({...saved,rows:saved.rows.slice(1)}),
    JSON.stringify({version:1,rows:[row,row]}),JSON.stringify({version:1,rows:[{...row,prompt:id}]})]) {
    writeFileSync(db,data);
    assert.equal((await boot().sendCodexMobile(q)).reason,"receipt_store_unavailable");
    assert.equal(readFileSync(db,"utf8"),data);
  }
  assert.equal(sent.length,1);
});

isolated("预占写入失败不会提交或留下可被误认的内存回执",async ({boot,db,q,sent,reads})=>{
  const api=boot();
  mkdirSync(db);
  for (let attempt=0; attempt<2; attempt++)
    assert.equal((await api.sendCodexMobile(q)).reason,"receipt_store_unavailable");
  assert.equal((await api.readCodexMobile(q)).reason,"not_found");
  assert.equal(sent.length+reads.length,0);
});
