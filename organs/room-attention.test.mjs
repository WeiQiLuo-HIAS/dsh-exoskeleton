import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {withRoomClients} from "./team/room-stdio-fixture.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const address=(p,confirmAfter)=>({...p.address,...(confirmAfter!==undefined?{confirmAfter}:{})});
const notify=(...recipients)=>({mode:"insert",recipients});
async function exercise(){
  return withRoomClients(async({a,b,attempts,receiverState,from,peer,to,third})=>{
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
    for(const val of [false,null,"",[],"room-"+"-".repeat(36)])
      await assert.rejects(send(from,"two",address(dest,val)));
    await assert.rejects(ack(third,first));
    assert.equal(attempts.length,1);
    // Only a full original, not the attention summary, marks the first one read.
    receiverState.timeout=true;
    const confirmed=await send(from,"two",firstAddress);
    assert.equal(confirmed.unconfirmedWarning[0].previousMessageId,first);
    assert.equal(confirmed.unconfirmedWarning[0].participantId,to.id);
    const second=confirmed.message.id;
    assert.equal(attempts.length,2);
    assert.equal(confirmed.message.targets[0].readConfirmed,false);
    assert.equal((await pick()).recentUnconfirmed,second);
    const legacy=await send(from,"legacy",address(dest,first));
    assert.equal(legacy.unconfirmedWarning[0].previousMessageId,second);
    await assertWaiting(to,[first,second,legacy.message.id]);
    await ack(to,legacy.message.id);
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
    receiverState.timeout=false;
    assert.equal((await ack(to,first)).acknowledged,true);
    const manual=await firstReceipt();
    assert.equal(manual.status,"已签收");
    assert.equal(manual.ackSummary,"本人已查原文");
    assert.equal(manual.autoRead,false);
    await assertWaiting(to,[second]);
    assert.equal((await pick()).recentUnconfirmed,second);
    const answer=await send(to,"quiet",null,a,{replyTo:second,text:"仅在项目群作答"});
    assert.equal(answer.deliveryMode,"shared");
    assert.equal(attempts.length,3);
    await assertWaiting(to,[]);
    assert.equal((await pick()).recentUnconfirmed,undefined);
    assert.equal((await send(from,"two",firstAddress)).replay,true);
    assert.equal((await send(from,"legacy",address(dest,first))).replay,true);
    const follow=await send(from,"three",address(dest,second));
    assert.equal(follow.unconfirmedWarning,undefined);
    const fromPeer=await send(peer,"three",address(await pick(peer),"room-"+randomUUID()));
    assert.equal(fromPeer.unconfirmedWarning,undefined);
    const forThird=await send(from,"four",address(await pick(from,third)));
    const inOther=await send(from,"three",address(await pick(from,to,b)),b);
    assert.equal(attempts.length,7);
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
    const otherHint=await send(from,"five",address(dest,inOther.message.id));
    assert.equal(otherHint.unconfirmedWarning[0].previousMessageId,follow.message.id);
    assert.deepEqual(otherHint.message.targets.map(t=>t.id),[to.id]);
    await ack(to,otherHint.message.id);
    await assertWaiting(to,[follow.message.id]);
    await assertWaiting(to,[inOther.message.id],b);
    assert.equal(attempts.length,8);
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
    assert.equal(attempts.length,8);
  });
}
const label="双端临时项目按原号查回、再次点名软提醒、超时与签收、默认安静回复及跨项目双会话隔离";
if(process.env.VITEST)test(label,exercise,100000);
else test(label,{timeout:100000},exercise);
