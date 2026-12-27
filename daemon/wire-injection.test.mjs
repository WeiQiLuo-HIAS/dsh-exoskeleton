// Real local HTTP, stdio Hook and named-pipe receiver. No installed hosts.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdtempSync,writeFileSync,mkdirSync,readFileSync,rmSync} from "node:fs";
import {createServer} from "node:http";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";
import {spawn} from "node:child_process";
import {mountSessionRelayRoutes} from "./session-relay.mjs";
import {startReceiver, invocation} from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import {testHostEnv} from "../scripts/test-support/host-env.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const hook=fileURLToPath(new URL("../shells/antigravity/hooks/exo-hook.mjs",import.meta.url));
const ag="antigravity";

function scenario(label,run) {
  const exercise=async()=>{
    const home=mkdtempSync(join(tmpdir(),"wire-hook-")),ws=join(home,"project"),native=join(home,"new-chat");
    const sid=randomUUID(),sender=randomUUID(),runtime=join(home,"runtime.json");
    mkdirSync(ws);mkdirSync(native);
    const routes=new Map(),requests=[],wake=[],s={home,ws,sid,sender,native,requests,wake};
    let core,receiver;
    const route="/api/exoskeleton/sessions/";
    const json=(res,status,data)=>{res.writeHead(status,{"content-type":"application/json"});res.end(JSON.stringify(data))};
    const server=createServer(async(req,res)=>{
      const name=new URL(req.url,"http://127.0.0.1").pathname;
      const fn=routes.get(name);
      if (!fn) return json(res,200,{ok:true});
      let body="";
      for await(const c of req) body+=c.toString();
      req.body=body?JSON.parse(body):{};
      if(name===route+"pull") {
        requests.push(req.body);
        if(s.dropOnce){s.dropOnce=false;const finish=res.end.bind(res);
          res.end=arg=>finish(String(arg).slice(0,50));}
      }
      await fn(req,res);
    });
    const boot=()=>{
      core?.dispose();
      core=mountSessionRelayRoutes({register(d){routes.set(d.path,d.handler);return ()=>routes.delete(d.path)}},
        {exoHome:home,readJsonBody:async req=>req.body,sendJson:json,codexReturnEnabled:false,
          allowWake:()=>({allowed:true}),getAntigravityApi:()=>null,
          handoffInbox:{sendHandoff:async()=>({ok:true,noteId:randomUUID()})},queueReturn:async(rec,mode)=>{
            const store=JSON.parse(readFileSync(join(home,"tape","session-deliveries.json")));
            s.checkpoint=store;s.notified=(s.notified||0)+1;return {state:"queued",mode};
          }});
      s.core=core;
    };
    try {
      await new Promise((resolve,reject)=>{server.on("error",reject);server.listen(0,"127.0.0.1",resolve)});
      const origin="http://127.0.0.1:"+server.address().port;
      s.get=async(action,params)=>{
        const res=await fetch(origin+route+action+"?"+new URLSearchParams(params));
        return {status:res.status,data:await res.json()};
      };
      writeFileSync(runtime,JSON.stringify({pid:process.pid,origin}));
      boot();s.boot=boot;
      s.receive=async()=>{
        receiver=await startReceiver({home,command:join(home,"fake.exe"),deliver:async(cmd,d)=>{
          wake.push({d,spec:invocation(cmd,d)});
          return {state:"accepted",reason:"agentapi_exit_0"};
        }});
      };
      s.send=async(message,change={})=>{
        const r=await core.sendToSession({fromHost:"codex",fromSessionId:sender,targetHostId:ag,targetSessionId:sid,
          workspaceDir:ws,idempotencyKey:randomUUID(),message,queueOnly:true,...change});
        assert.equal(r.ok,true,r.error);
        return r.deliveryId;
      };
      s.row=id=>core.getFullDelivery({deliveryId:id}).delivery;
      s.hook=async(event="PreInvocation",cwd=ws,thread=sid)=>{
        const env=testHostEnv(home,{EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_HOME:home,EXOSKELETON_WORKSPACE:cwd,
          ANTIGRAVITY_CONVERSATION_ID:thread});
        const out=await new Promise((resolve,reject)=>{
          const child=spawn(process.execPath,[hook,event],{env,cwd,windowsHide:true,timeout:8500,stdio:["pipe","pipe","pipe"]});
          let raw="",err="";
          child.on("error",reject);
          child.stdout.setEncoding("utf8");child.stdout.on("data",c=>raw+=c);
          child.stderr.setEncoding("utf8");child.stderr.on("data",c=>err+=c);
          child.on("close",c=>c===0?resolve(raw):reject(Error("hook "+c+" "+err.slice(0,500))));
          child.stdin.end(JSON.stringify({hookEventName:event,conversationId:thread,cwd}));
        });
        return (JSON.parse(out.trim()).injectSteps||[]).map(s=>s.systemMessage?.systemMessage).join("\n");
      };
      await run(s);
    } finally {
      core?.dispose();receiver?.close();
      server.closeAllConnections();
      await new Promise(resolve=>server.close(resolve));
      rmSync(home,{recursive:true,force:true,maxRetries:4});
    }
  };
  return process.env.VITEST?test(label,exercise,30000):test(label,{timeout:30000},exercise);
}

scenario("截断 HTTP 回包不能造成批量假已读，下一次原会话可继续",async s=>{
  const id=await s.send("请保留第9版");
  s.dropOnce=true;
  const first=await s.hook();
  assert.ok(!first.includes("请保留第9版"));
  assert.ok(!s.row(id).ackedAt,"响应未读完就标读");
  s.boot();
  const second=await s.hook();
  assert.ok(second.includes("请保留第9版"));
  assert.equal(s.row(id).ackedSessionId,s.sid);
  assert.equal(s.row(id).autoRead,true);
  assert.ok(!(await s.hook()).includes(id));
});
scenario("首轮地图折叠不能剪掉正文，队列按真实输出推进，跨目录只匹配精确原会话",async s=>{
  mkdirSync(join(s.home,"cortex"));
  writeFileSync(join(s.home,"cortex","00_INDEX.md"),"地图".repeat(9100));
  const messages=Array.from({length:5},(_,i)=>"首_"+i+"甲".repeat(3200)+"尾_"+i);
  const ids=[];
  for(const text of messages) ids.push(await s.send(text));
  assert.ok(!(await s.hook("PreInvocation",s.ws,randomUUID())).includes("首_"));
  let count=0;
  for(let round=0; round<5&&count<5; ++round) {
    const before=ids.map(id=>!!s.row(id).ackedAt);
    const text=await s.hook(round?"PreInvocation":"SessionStart",s.native);
    assert.ok(text.length<=12000);
    for(let i=0;i<ids.length;i++) {
      const actual=text.includes(messages[i]);
      if(before[i]) assert.equal(actual,false);
      assert.equal(Boolean(s.row(ids[i]).ackedAt),before[i]||actual);
      if(actual) count++;
    }
    if(!round) s.boot();
  }
  assert.equal(count,5);
});
scenario("中文长文积压超过旧 HTTP 限额，只有提示时保留原件，不签收未显示的中段",async s=>{
  const ids=[];
  for(let i=0;i<8;i++)ids.push(await s.send("前文"+i+"字".repeat(20000)+"此处改为暂停"+i+"尾"));
  const first=await s.hook("SessionStart");
  assert.ok(first.includes(ids[0]) && first.includes("read_delivery"),"没有可回查的长文入口");
  assert.ok(!ids.some(id=>s.row(id).ackedAt),"截断原件不可标注本人签收");
  assert.equal(s.row(ids[0]).message.length,("前文0"+"字".repeat(20000)+"此处改为暂停0尾").length);
  assert.ok(s.row(ids[0]).message.includes("此处改为暂停0"));
  s.boot();
  assert.ok(!(await s.hook()).includes(ids[0]));
});
scenario("原生手机直投允许 4200 字以外的内容，超出单次承载只投原件入口",async s=>{
  await s.receive();
  const body="用户说明"+"路线".repeat(3000)+"末尾决定为暂停";
  const send=message=>s.send(message,{fromHost:"shellmind",fromSessionId:"",queueOnly:false,wake:"existing"});
  const first=await send(body);
  assert.equal(s.wake[0].spec.args.at(-1).length,body.length);
  assert.ok(s.wake[0].spec.args.at(-1).endsWith("末尾决定为暂停"));
  assert.equal(s.row(first).ackedAt,null);
  const second=await send("禁止按开头行事"+"测".repeat(65000)+"末尾取消");
  const prompt=s.wake[1].spec.args.at(-1);
  assert.ok(prompt.includes(second)&&prompt.includes("read_delivery")&&!prompt.includes("禁止按开头行事"));
  assert.ok(!s.row(second).ackedAt&&!s.row(second).deliveredAt);
  assert.ok(s.row(second).message.endsWith("末尾取消"));
});
scenario("先按原会话及宿主筛选后分页，按原编号查错项目、宿主不返回成功",async s=>{
  const own=await s.send("只给本会话的原件");
  const noise=randomUUID();
  for(let i=0;i<18;i++) await s.send("其他人"+i,{targetSessionId:noise});
  const self=await s.get("delivery",{forSessionId:s.sid,forHost:ag,workspaceDir:s.ws});
  assert.deepEqual(self.data.pointers.map(p=>p.deliveryId),[own]);
  for(const query of [{targetSessionId:noise},{workspaceDir:s.native},{targetHostId:"codex"}]){
    const bad=await s.get("status",{...query,deliveryId:own});
    assert.equal(bad.status,409);assert.equal(bad.data.delivery,undefined);
  }
  assert.equal((await s.get("delivery",{forSessionId:s.sid,forHost:"codex"})).data.count,0);
  assert.equal((await s.get("delivery",{forSessionId:s.sender,forHost:"codex"})).data.count,19);
  assert.ok(s.core.ackDelivery({deliveryId:own,sessionId:s.sid,actor:ag,summary:"已核对"}).ok);
  assert.equal((await s.get("delivery",{forSessionId:s.sid,forHost:ag,includeAcked:"false"})).data.count,0);
  assert.equal((await s.get("delivery",{forSessionId:s.sid,deliveryId:own})).data.delivery.message,"只给本会话的原件");
});
scenario("旧 queue 回信仅落第一份存档后升级，省略 wake 仍按原号读，不再次通知",async s=>{
  const original=await s.send("请查图");
  const params={actor:ag,sessionId:s.sid,workspaceDir:s.ws,deliveryId:original,message:"保留原图",requestId:"first-return"};
  const sent=await s.core.replyDelivery({...params,wake:"queue"});
  assert.equal(sent.ok,true,sent.error);
  assert.equal(s.notified,1);
  const file=join(s.home,"tape","session-deliveries.json");
  const table=s.checkpoint;
  const row=table.deliveries.find(d=>d.deliveryId===sent.deliveryId);
  assert.equal(row.replyRequestId,params.requestId);
  delete row.replyRequestId;delete row.replyKey;delete row.wake;
  delete table.deliveries.find(d=>d.deliveryId===original).replyDeliveryId;
  writeFileSync(file,JSON.stringify(table));
  s.boot();
  const retry=await s.core.replyDelivery(params);
  assert.ok(retry.replay);
  assert.equal(retry.deliveryId,sent.deliveryId);
  assert.equal(s.notified,1);
  const explicitRetry=await s.core.replyDelivery({...params,wake:"existing"});
  assert.equal(explicitRetry.ok,true);
  assert.equal(explicitRetry.replay,true);
  assert.equal(explicitRetry.deliveryId,sent.deliveryId);
  assert.equal(s.notified,1);
  assert.equal((await s.core.replyDelivery({...params,wake:"new"})).ok,false);
  assert.equal((await s.core.replyDelivery({...params,sessionId:randomUUID()})).ok,false);
});
