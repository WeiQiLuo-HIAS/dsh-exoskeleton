// Isolated project and real stdio/IPC. The receiver records attempts only.
// No installed host, plugin, desktop, network service or model is used.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { openClient } from "../shells/codex/client.mjs";
import { startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { startExoskeletonDaemon } from "../daemon/server.mjs";
import { keyOf } from "../daemon/project-room-feed.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const file=rel=>fileURLToPath(new URL("../"+rel,import.meta.url));
const address=(p,confirmAfter)=>({...p.address,...(confirmAfter!==undefined?{confirmAfter}:{})});
const notify=(...recipients)=>({mode:"insert",recipients});
async function exercise(){
  const root=await realpath(await mkdtemp(join(tmpdir(),"exo-room-attn-")));
  const home=join(root,"home"),a=join(root,"A","同名"),b=join(root,"B","同名");
  const runtime=join(home,"runtime.json"),distDir=join(root,"dist");
  const clients=[],attempts=[],shared=randomUUID(),id=randomUUID();
  let daemon,receiver,timeout=false;
  try{
    for(const dir of [a,b,home])await mkdir(dir,{recursive:true});
    await build({entryPoints:[file("core/entry.ts")],outfile:join(distDir,"kernel.mjs"),bundle:true,
      target:"node24",platform:"node",format:"esm",external:["node:*"]});
    const boot=()=>startExoskeletonDaemon({host:"127.0.0.1",port:0,isolated:true,homeDir:home,workspaceDir:a,distDir,
      runtimeFilePath:runtime,legacyEndpointPath:null,discoveryPort:null,allowLiveHostDiscovery:false,
      disableHostProcessDiscovery:true,findCloudflaredFn:()=>null,frpOptions:{findFrpcFn:()=>""}});
    daemon=await boot();
    assert.ok(daemon.isIsolated && daemon.liveHostDiscoveryBlocked);
    assert.equal(new URL(daemon.origin).hostname,"127.0.0.1");
    receiver=await startReceiver({home,command:join(home,"never-run-this-fixture"),
      deliver:async(_,record)=>{
        attempts.push(record);
        return timeout?{state:"unknown",reason:"host_timeout"}:{state:"accepted",reason:"agentapi_exit_0"};
      }});
    async function participant(actor,sid){
      const ag=actor==="antigravity";
      const env={[ag?"ANTIGRAVITY_CONVERSATION_ID":"CODEX_THREAD_ID"]:sid,EXOSKELETON_HOME:home,
        EXOSKELETON_RUNTIME_FILE:runtime,EXOSKELETON_WORKSPACE:a,EXOSKELETON_NO_AUTO_START:"1",
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY:"1",EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY:"0",
        HOME:home,USERPROFILE:home,APPDATA:home,LOCALAPPDATA:home,CODEX_HOME:join(home,".codex"),
        TMP:root,TEMP:root,TMPDIR:root,NODE_ENV:"test"};
      for(const k of ["windir","SystemRoot","SystemDrive","COMSPEC","PATHEXT"])if(process.env[k])env[k]=process.env[k];
      const c=await openClient({cwd:root,env,...(ag?{args:[file("shells/antigravity/server/mcp-server.mjs")]}:{})});
      clients.push(c);
      const run=async(action,args={},workspaceDir=a)=>{
        const result=await c.invoke("exo_organ",{op:"call",organId:"project-team",workspaceDir,action,args});
        return result.via==="hot_organ"?result.data:result;
      };
      return Object.assign(run,{id:keyOf(actor,sid)});
    }
    const from=await participant("codex",id),peer=await participant("codex",shared);
    const to=await participant("antigravity",shared),third=await participant("antigravity",randomUUID());
    const refs=new Map();
    for(const ws of [a,b]){
      const before=await from("status",{},ws);
      await from("direction",{directionRef:before.directionRef,requestId:"chosen",source:"direct-user",
        key:"验收",quote:"临时项目",summary:"临时项目"},ws);
      const directionRef=(await from("status",{},ws)).directionRef;
      refs.set(ws,directionRef);
      for(const p of [to,peer,third])await p("align",{requestId:"align-"+p.id,directionRef,note:"同意验收"},ws);
    }
    const read=async(user=from,ws=a)=>(await user("room_history",{},ws)).room;
    const pick=async(user=from,who=to,ws=a)=>(await read(user,ws)).participants.find(x=>x.id===who.id);
    const send=async(user,requestId,row,ws=a,extra={})=>(await user("room_send",
      {directionRef:refs.get(ws),requestId,text:"合成点名 "+requestId,...(row?{notify:notify(row)}:{}),...extra},ws)).room;
    const ack=async(who,messageId,ws=a)=>(await who("room_ack",{directionRef:refs.get(ws),
      requestId:"ack-"+messageId,messageId,summary:"本人已查原文"},ws)).room;
    const assertWaiting=async(user,ids,ws=a)=>{
      for(const action of ["status","resume"]){
        const {attention}=await user(action,{},ws);
        assert.equal(attention.roomInbox.count,ids.length);
        assert.deepEqual([...attention.roomInbox.messageIds].sort(),[...ids].sort());
        assert.doesNotMatch(JSON.stringify(attention.roomInbox),/合成点名|合成隐私|attention-test/);
        if(ids.length){
          assert.equal(attention.roomInbox.action,"room_history");
          assert.ok(attention.summary.includes(ids[0]));
        }
      }
    };
    const dest=await pick();
    assert.ok(dest?.address);
    const firstAddress=address(dest);
    const initial=await send(from,"one",firstAddress);
    const first=initial.message.id;
    assert.equal(initial.deliveryMode,"addressed");
    assert.equal(initial.message.targets[0].readConfirmed,false);
    assert.equal(attempts.length,1);
    assert.equal(initial.message.targets[0].status,"已排队");
    assert.equal(initial.message.targets[0].wakeState,"accepted");
    const sent=await from("request_status",{requestId:"one"});
    assert.equal(sent.confirmed,true);
    assert.equal(sent.receipts[0].operation,"room_send");
    assert.equal(sent.receipts[0].messageId,first);
    assert.deepEqual(sent.roomLookup,{action:"room_history",args:{sentRequestId:"one"}});
    assert.deepEqual(initial.roomLookup,sent.roomLookup);
    assert.doesNotMatch(JSON.stringify(sent),/合成点名|deliveryId|readConfirmed/);
    assert.equal((await from("request_status",{requestId:"one",operation:"send"})).confirmed,false);
    assert.equal((await from("request_status",{requestId:"one"},b)).confirmed,false);
    assert.equal((await to("request_status",{requestId:"one"})).confirmed,false);
    const multi=await from("request_status",{requestIds:["one","unused"],operation:"room_send"});
    assert.equal(multi.results[0].receipts[0].messageId,first);
    assert.equal(multi.results[1].confirmed,false);
    assert.equal(attempts.length,1);
    assert.equal((await pick()).recentUnconfirmed,first);
    assert.equal((await pick(peer)).recentUnconfirmed,undefined);
    await assertWaiting(to,[first]);
    for(const p of [from,peer,third])await assertWaiting(p,[]);
    await assertWaiting(to,[],b);
    const replay=await send(from,"one",firstAddress);
    assert.equal(replay.replay,true);
    assert.equal(replay.message.id,first);
    await assert.rejects(send(from,"one",firstAddress,a,{text:"不同的正文"}),/请求号/);
    await assert.rejects(send(from,"two",firstAddress),new RegExp(first));
    for(const val of [false,null,"",[],"room-"+"-".repeat(36),"room-"+randomUUID()])
      await assert.rejects(send(from,"two",address(dest,val)));
    await assert.rejects(ack(third,first));
    assert.equal(attempts.length,1);
    // Only a full original, not the attention summary, marks the first one read.
    timeout=true;
    const confirmed=await send(from,"two",address(dest,first));
    const second=confirmed.message.id;
    assert.equal(attempts.length,2);
    assert.equal(confirmed.message.targets[0].readConfirmed,false);
    assert.equal((await pick()).recentUnconfirmed,second);
    await assert.rejects(send(from,"three",address(dest,first)),new RegExp(second));
    await assertWaiting(to,[first,second]);
    const original=(await to("room_history",{messageId:first})).room.messages[0];
    assert.equal(original.id,first);
    assert.equal(original.text,"合成点名 one");
    assert.equal(original.targets[0].readConfirmed,true);
    assert.equal(original.targets[0].autoRead,true);
    const firstReceipt=async()=>(await from(sent.roomLookup.action,sent.roomLookup.args)).room.messages[0].targets[0];
    assert.equal((await firstReceipt()).autoRead,true);
    assert.equal(confirmed.message.targets[0].wakeState,"unknown");
    assert.equal(confirmed.message.targets[0].wakeReason,"host_timeout");
    await assertWaiting(to,[second]);
    timeout=false;
    assert.equal((await ack(to,first)).acknowledged,true);
    const manual=await firstReceipt();
    assert.equal(manual.status,"已签收");
    assert.equal(manual.ackSummary,"本人已查原文");
    assert.equal(manual.autoRead,false);
    await assertWaiting(to,[second]);
    assert.equal((await pick()).recentUnconfirmed,second);
    const answer=await send(to,"quiet",null,a,{replyTo:second,text:"仅在项目群作答"});
    assert.equal(answer.deliveryMode,"shared");
    assert.equal(attempts.length,2);
    await assertWaiting(to,[]);
    assert.equal((await pick()).recentUnconfirmed,undefined);
    assert.equal((await send(from,"two",address(dest,first))).replay,true);
    await assert.rejects(send(from,"three",address(dest,second)),/状态已变化/);
    const follow=await send(from,"three",firstAddress);
    const fromPeer=await send(peer,"three",address(await pick(peer)));
    const forThird=await send(from,"four",address(await pick(from,third)));
    const inOther=await send(from,"three",address(await pick(from,to,b)),b);
    assert.equal(attempts.length,6);
    assert.equal(new Set([follow,fromPeer,forThird,inOther].map(r=>r.message.id)).size,4);
    await assertWaiting(to,[follow.message.id,fromPeer.message.id]);
    await assertWaiting(third,[forThird.message.id]);
    await assertWaiting(to,[inOther.message.id],b);
    assert.equal((await pick(peer)).recentUnconfirmed,fromPeer.message.id);
    assert.equal((await pick()).recentUnconfirmed,follow.message.id);
    await ack(to,fromPeer.message.id);
    await assertWaiting(to,[follow.message.id]);
    assert.equal((await pick(peer)).recentUnconfirmed,undefined);
    assert.equal((await pick()).recentUnconfirmed,follow.message.id);
    await assert.rejects(send(from,"five",address(dest,inOther.message.id)));
    assert.equal(attempts.length,6);
    const deliveryId=follow.message.targets[0].deliveryId;
    const {delivery}=await to("inbox",{deliveryId});
    assert.ok(delivery.message.includes("three"), "inbox delivery must retain complete message text");
    assert.ok(!delivery.message.includes(follow.message.id), "human-facing message text must not leak raw room-UUID header");
    await to("ack",{directionRef:refs.get(a),deliveryId,messageSha256:delivery.messageSha256,
      summary:"已从原信入口核对本条群原件"});
    await assertWaiting(to,[]);
    assert.equal((await pick()).recentUnconfirmed,undefined);
    await assertWaiting(third,[forThird.message.id]);
    await assertWaiting(to,[inOther.message.id],b);
    assert.equal(attempts.length,6);
  }finally{
    for(const c of clients)await c.close();
    receiver?.close();
    await daemon?.close();
    await rm(root,{recursive:true,force:true,maxRetries:3});
  }
}
const label="双端真实临时项目按原号查回、确认再次插入、超时与签收、默认安静回复及跨项目双会话隔离";
if(process.env.VITEST)test(label,exercise,100000);
else test(label,{timeout:100000},exercise);
