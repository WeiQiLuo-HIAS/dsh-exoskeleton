// Let the isolated daemon finish an addressed post, then close only the
// client's loopback socket. No live workspace, user or host is involved.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {writeFile} from "node:fs/promises";
import {join} from "node:path";
import {listenIsolatedHttp} from "../../daemon/isolated-http.mjs";
import {openClient} from "../../shells/codex/client.mjs";
import {testHostEnv} from "../../scripts/test-support/host-env.mjs";
import {withRoomClients} from "./room-stdio-fixture.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

async function run(){
  await withRoomClients(async({home,a,daemon,attempts,from,to})=>{
    await from("discuss",{note:"临时测试"});
    await to("discuss",{note:"临时校对"});
    assert.equal(new URL(daemon.origin).hostname,"127.0.0.1");
    const writes=[];
    let client,first,runtime;
    const proxy=createServer(async(req,res)=>{
      try {
        if(req.url==="/health")return res.end(JSON.stringify({...runtime,ok:true,projectTeam:1}));
        assert.equal(req.url,"/api/exoskeleton/organ/call");
        let raw="";
        req.setEncoding("utf8");
        for await (const piece of req)raw+=piece;
        const body=JSON.parse(raw);
        const response=await fetch(daemon.origin+req.url,{method:"POST",headers:{"content-type":"application/json"},body:raw,redirect:"error"});
        const data=await response.json();
        if(body.action==="room_send"){
          writes.push(body.args.requestId);
          if(writes.length===1 && data.ok && data.data?.room?.message?.id){
            first=data.data.room.message.id;
            return res.destroy();
          }
        }
        res.writeHead(response.status).end(JSON.stringify(data));
      }catch(e){res.writeHead(500).end(JSON.stringify({ok:false,error:e.message}));}
    });
    try {
      await listenIsolatedHttp(proxy);
      runtime={origin:"http://127.0.0.1:"+proxy.address().port,pid:process.pid};
      const runtimePath=join(home,"proxy-runtime.json");
      await writeFile(runtimePath,JSON.stringify(runtime));
      client=await openClient({cwd:home,env:testHostEnv(home,{CODEX_THREAD_ID:from.sid,EXOSKELETON_RUNTIME_FILE:runtimePath})});
      const send=extra=>client.invoke("exo_organ",{organId:"project-team",action:"room_send",workspaceDir:a,
        to:to.id,text:"同文的第一条已落盘，刚才没拿到回执",...extra});
      const lost=await send({}).then(()=>assert.fail("断开连接应提示未确认"),e=>e);
      const requestId=lost.structuredContent?.requestId;
      assert.ok(requestId && first,lost.message);
      assert.ok(lost.message.includes(requestId));
      assert.deepEqual(writes,[requestId]);
      const status=await from("room_history",{sentRequestId:requestId});
      assert.equal(status.room.message.id,first);
      const retry=await send({idempotencyKey:requestId});
      assert.equal(retry.requestId,requestId);
      assert.equal(retry.room.message.id,first);
      assert.equal(retry.room.replay,true);
      assert.equal(attempts.length,1);
      await assert.rejects(send({requestId,keepWorking:true}),/请求号/);
      await assert.rejects(send({requestId,idempotencyKey:"different"}),/冲突/);
      assert.equal(attempts.length,1);
      const other=await send({});
      assert.notEqual(other.requestId,requestId);
      assert.notEqual(other.room.message.id,first);
      assert.equal(attempts.length,2);
      assert.deepEqual(writes,[requestId,requestId,requestId,other.requestId]);
    }finally{
      await client?.close();
      proxy.closeAllConnections();
      await new Promise(resolve=>proxy.close(resolve));
    }
  });
}
const title="群消息落盘后真的断开连接，Codex 能带原号核对与重试，同文另发不被吞";
if(process.env.VITEST)test(title,run,45000);
else test(title,{timeout:45000},run);
