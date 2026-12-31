// Run alone with node --test organs/team/room-stdio.test.mjs. Both adapters
// speak stdio to an isolated loopback daemon and a recording IPC receiver.
import assert from "node:assert/strict";
import {join} from "node:path";
import {writeFile} from "node:fs/promises";
import {withRoomClients} from "./room-stdio-fixture.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

async function verify() {
  return withRoomClients(async({a,b,from,peer,to,third,attempts})=>{
    for(const user of [from,peer,to,third]) await user("discuss",{note:"临时项目校对"});
    const read=async()=>(await from("room_history")).room;
    // Both shells must return actionable candidates even with a detail field.
    // No rejected send may reach the fake receiver or become a shared post.
    const beforeAmbiguity=(await read()).messages.map(m=>m.id);
    for(const [sender,name,expected] of [[from,"反重力",[to.id,third.id]],[to,"Codex",[from.id,peer.id]]]){
      const rejected=await sender("room_send",{to:name,text:"有同名成员时先确认",detail:"不要把拒绝当作缺少明细"})
        .then(()=>assert.fail("重名不得发送"),e=>e);
      assert.doesNotMatch(rejected.message,/群消息已有回执|结果未知|已触发写入/);
      const problem=rejected.structuredContent;
      assert.ok(problem?.ok===false && problem.requestId,rejected.message);
      const choices=problem.candidates || problem.data?.candidates;
      assert.equal(problem.status || problem.data?.status,409);
      assert.equal(problem.code || problem.data?.reason || problem.reason,"ambiguous_recipient");
      assert.deepEqual(choices?.map(c=>c.id).sort(),expected.sort(),rejected.message);
      assert.ok(choices.every(c=>c.name && c.hostId && typeof c.canSend==="boolean" && !c.sessionId && !c.workspaceDir),
        JSON.stringify({name,choices}));
      assert.equal((await sender("request_status",{requestId:problem.requestId,operation:"room_send"})).confirmed,false);
    }
    await assert.rejects(from("room_send",{to:"@all",text:"禁止广播"}));
    await assert.rejects(to("room_send",{broadcast:true,text:"禁止广播"}));
    assert.equal(attempts.length,0);
    assert.deepEqual((await read()).messages.map(m=>m.id),beforeAmbiguity);

    const expectedPosts=[];
    const noteFile=join(a,"review-note.md");
    await writeFile(noteFile,"临时附件，只测试收件。");
    for(const sender of [from,to]) {
      const body={to:third.id,attachments:[{path:noteFile}],detail:"附件补充说明",keepWorking:true};
      const post=await sender("room_send",body);
      const item=post.room.message;
      expectedPosts.push(item.id);
      assert.ok(post.requestId);
      assert.equal(post.room.roomLookup.args.sentRequestId,post.requestId);
      assert.deepEqual(item.targets.map(t=>t.id),[third.id]);
      assert.equal(item.detail,body.detail);
      assert.equal(item.keepWorking,true);
      assert.equal(item.attachments[0].name,"review-note.md");
      assert.equal((await sender("room_send",{...body,requestId:post.requestId})).room.replay,true);
    }
    assert.deepEqual(attempts.map(r=>r.targetSessionId),[third.sid,third.sid]);

    for(const user of [from,to]) {
      const body={to:third.id,text:"相同正文，分别提交"};
      const first=await user("room_send",body);
      const second=await user("room_send",body);
      assert.notEqual(first.requestId,second.requestId);
      assert.notEqual(first.room.message.id,second.room.message.id);
      for(const post of [first,second]){
        const replay=await user("room_send",{...body,requestId:post.requestId});
        assert.equal(replay.room.replay,true);
        assert.equal(replay.room.message.id,post.room.message.id);
        expectedPosts.push(post.room.message.id);
      }
      await assert.rejects(user("room_send",{...body,to:peer.id,requestId:first.requestId}),/请求号/);
    }
    const posts=(await read()).messages.filter(m=>m.kind==="group");
    assert.deepEqual(posts.map(m=>m.id).sort(),expectedPosts.sort());
    for(const m of posts) {
      assert.equal(m.broadcast,false);
      assert.deepEqual(m.targets.map(t=>t.id),[third.id]);
    }
    assert.deepEqual(attempts.map(r=>r.targetSessionId),Array(6).fill(third.sid));

    const task={roomId:"temporary",seatId:"check",targetHostId:"antigravity",
      targetSessionId:to.sid,message:"核对临时样例"};
    await assert.rejects(from("seat_send",task,b),/本项目/);
    const dispatch=await from("seat_send",task);
    assert.ok(dispatch.dispatched && dispatch.requestId && dispatch.deliveryId);
    const repeat=await from("seat_send",{...task,requestId:dispatch.requestId});
    assert.equal(repeat.replay,true);
    assert.equal(repeat.deliveryId,dispatch.deliveryId);
    assert.equal((await from("request_status",{requestId:dispatch.requestId})).confirmed,true);
    assert.equal((await from("seat_receipt",{deliveryId:dispatch.deliveryId})).planId,dispatch.planId);
    assert.equal(attempts.length,7);
    assert.equal(attempts.at(-1).targetSessionId,to.sid);
    assert.equal(attempts.at(-1).deliveryId,dispatch.deliveryId);
  });
}
const title="双端临时群验证重名零发送、纯附件、同号重试、同文两发、禁止广播及同项目一次分工";
if (process.env.VITEST) test(title,verify,100000);
else test(title,{timeout:100000},verify);
