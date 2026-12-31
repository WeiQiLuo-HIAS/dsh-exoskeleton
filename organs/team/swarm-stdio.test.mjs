// A fresh local room, not a cloud relay. No host sessions or external PRs are opened.
import assert from "node:assert/strict";
import {withRoomClients} from "./room-stdio-fixture.mjs";
const {test}=process.env.VITEST ? await import("vitest") : await import("node:test");

async function verify(){
  return withRoomClients(async({from,to,daemon,a})=>{
    const local=async body=>{
      assert.ok(daemon.isIsolated && daemon.liveHostDiscoveryBlocked);
      const response=await fetch(daemon.origin+"/api/exoskeleton/team-swarm",{
        method:"POST",headers:{"content-type":"application/json"},redirect:"error",body:JSON.stringify(body),
      });
      const data=await response.json();
      assert.ok(response.ok && data.ok!==false,data?.error);
      return data;
    };
    const roomId=(await local({action:"create",mode:"local",roomName:"验收用的临时群"})).room.roomId;
    for(const [who,hostId,alias] of [[from,"codex","校对者"],[to,"antigravity","插图者"]])
      await local({action:"bind_ai",roomId,hostId,sessionId:who.sid,alias,workspaceDir:a,autoWake:false});
    const call=(who,action,fields={})=>who.client.invoke("exo_organ",{organId:"team-swarm",workspaceDir:a,action,roomId,...fields});
    const state=async()=>await local({action:"sync",roomId});
    const message={text:"原稿已看过。"};
    const first=await call(from,"reply",message);
    assert.ok(first.requestId);
    assert.equal(first.event.senderKind,"ai");
    assert.equal(first.event.senderName,"校对者");
    await call(from,"send",{...message,requestId:first.requestId});
    assert.equal((await state()).events.filter(e=>e.kind==="ai_reply").length,1);
    await assert.rejects(call(from,"send",{alias:"插图者",text:"此条必须被拒绝"}));
    await assert.rejects(call(from,"ack",{alias:"校对者"}));
    await assert.rejects(call(from,"task",{assignee:"甲",owner:"乙",title:"未确认负责人"}));
    await assert.rejects(call(from,"reply",{text:"冒名",args:{callerSessionId:to.sid}}));
    const task=await call(from,"task",{title:"核对图注",assignee:"小周",comment:"只改图三",commit:"abc1234"});
    const url="https://github.com/example/example/pull/1";
    const pr=await call(from,"pr",{url,commit:"abc1234",summary:"图三已完成"});
    const review=await call(from,"review",{prId:url,verdict:"comment",comment:"保留图注",commit:"abc1234"});
    const events=(await state()).events;
    const event=(r,kind)=>{
      const found=events.filter(x=>x.eventId===r.requestId);
      assert.equal(found.length,1);
      assert.equal(found[0].kind,kind);
      assert.equal(found[0].senderKind,"ai");
      assert.equal(found[0].senderName,"校对者");
      return found[0].payload;
    };
    assert.equal(event(task,"task").owner,"小周");
    assert.equal(event(task,"task").note,"只改图三");
    assert.equal(event(task,"task").commitSha,"abc1234");
    assert.equal(event(pr,"pr").commitSha,"abc1234");
    assert.equal(event(review,"review").testedCommitSha,"abc1234");
    assert.equal(event(review,"review").note,"保留图注");
    assert.equal(events.filter(e=>e.kind==="ai_reply").length,1);
    const read=await call(from,"read");
    assert.equal(read.room.roomId,roomId);
    assert.ok(read.events.some(e=>e.eventId===first.requestId));
    const other=await call(to,"reply",{text:"插图复核完成。"});
    assert.ok(other.requestId);
    const replay=await call(to,"send",{text:"插图复核完成。",eventId:other.requestId});
    assert.equal(replay.requestId,other.requestId);
    const incoming=(await state()).events.filter(e=>e.eventId===other.requestId);
    assert.equal(incoming.length,1);
    assert.equal(incoming[0].senderKind,"ai");
    assert.equal(incoming[0].senderName,"插图者");
    await assert.rejects(call(to,"reply",{alias:"校对者",text:"这条也必须拒绝"}),e=>{
      assert.ok(e.structuredContent?.requestId);
      return true;
    });
    await assert.rejects(call(to,"ack",{alias:"插图者"}));
    assert.equal((await state()).events.filter(e=>e.kind==="ai_reply").length,2);
  });
}
const title="团队群经双端真实插件署名回复，核对任务、评语与版本，重试不重复，助手不显示成机主";
if(process.env.VITEST)test(title,verify,45000);
else test(title,{timeout:45000},verify);
