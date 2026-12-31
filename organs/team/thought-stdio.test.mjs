// Two real stdio adapters, one isolated daemon. The Codex history and send
// endpoint are synthetic. The AG adapter reads a disposable native-format log
// and its IPC receiver records invitations without starting any host.
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {mkdir,appendFile} from "node:fs/promises";
import {join} from "node:path";
import {setTimeout as delay} from "node:timers/promises";
import {withRoomClients} from "./room-stdio-fixture.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

async function thought(user,action,args={}) {
  const out=await user.client.invoke("exo_organ",{op:"call",organId:"thought",action,args});
  return out.via==="hot_organ"?out.data:out;
}
const texts=view=>[view.question,...view.entries.map(e=>e.text)];

function fakeCodex(history,received) {
  return {
    historyCodexMobile:async({sessionId})=>({ok:true,scope:"native",hostId:"codex",sessionId,
      messages:structuredClone(history.get(sessionId) || [])}),
    listCodexMobile:async()=>({ok:true,sessions:[]}),
    sendCodexMobile:async body=>{
      received.push(body);
      return {ok:true,hostId:"codex",sessionId:body.sessionId,requestId:body.requestId,
        deliveryId:"SD-"+randomUUID(),wakeState:"inserted"};
    },
  };
}

async function verify() {
  const history=new Map(),received=[];
  const codexMobile=fakeCodex(history,received);
  return withRoomClients(async({from,peer,to,third,attempts,home})=>{
    const log=join(home,".gemini","antigravity","brain",to.sid,".system_generated","logs");
    await mkdir(log,{recursive:true});
    const rows=[];
    history.set(from.sid,rows);
    const appendCodex=async(question,answer)=>{
      const turnId=randomUUID();
      const line=(role,phase,text)=>({id:randomUUID(),turnId,turnStatus:"completed",role,phase,text});
      rows.push(line("user","user",question),line("assistant","commentary","测试内部进度"),
        line("tool","tool","测试工具输出"),line("assistant","final_answer",answer));
    };
    let step=0;
    const appendAg=async(question,answer)=>{
      const next=[
        {type:"USER_INPUT",source:"USER_EXPLICIT",content:"<USER_REQUEST>"+question+"</USER_REQUEST>"},
        {type:"TOOL_CALL",source:"MODEL",input:"测试工具输出"},
        {type:"PLANNER_RESPONSE",source:"MODEL",response:answer},
      ];
      await appendFile(join(log,"transcript.jsonl"),next.map(r=>JSON.stringify({...r,step_index:++step})).join("\n")+"\n");
    };
    for(const user of [from,peer,to,third]) await user("discuss",{note:"临时校对项目"});
    const roomIds=async()=>(await from("room_history")).room.messages.map(m=>m.id);
    const before=await roomIds();
    for(const [source,guest,hostId,append] of [
      [from,to,"antigravity",appendCodex],[to,from,"codex",appendAg],
    ]) {
      const label=hostId==="codex"?"甲方校对":"乙方校对";
      const question="把标题放大一点，图注要换行吗？";
      const answer="保留两行。\n第二行用原字号。";
      await append("更早的私聊","无关的私答");
      await append(question,answer);
      const invite={to:{hostId,sessionId:guest.sid,label},from:"把标题放大一点"};
      const deliveries=()=>attempts.length+received.length;
      const count=deliveries();
      const made=await thought(source,"discuss",invite);
      assert.ok(made.ok && made.requestId && made.topicId && made.postRef);
      assert.equal(made.sharedCount,2);
      assert.equal(made.fromPreview,question);
      assert.deepEqual(made.invitedLabels,[label]);
      assert.equal(made.incomplete,false);
      // discuss commits the post before the async invitation reaches the receiver.
      for(let i=0;i<200 && deliveries()===count;i++)await delay(25);
      assert.equal(deliveries(),count+1);
      const letter=hostId==="codex"?received[0].text:attempts[0].message;
      for(const part of [made.postRef,question,answer])assert.ok(letter.includes(part));
      assert.doesNotMatch(letter,/更早的私聊|无关的私答|测试内部进度|测试工具输出/);
      const locator={postRef:made.postRef};
      const read=who=>thought(who,"transcript",locator);
      assert.deepEqual(texts(await read(guest)),[question,answer]);
      // peer has the same native session ID as to, under the other host.
      for(const other of [peer,third])await assert.rejects(read(other));
      const replay=await thought(source,"discuss",{...invite,requestId:made.requestId});
      assert.ok(replay.replay && replay.topicId===made.topicId);
      const note={...locator,text:"我建议保持两行。"};
      const reply=await thought(guest,"reply",note);
      assert.ok(reply.requestId && reply.topicId===made.topicId);
      assert.ok((await thought(guest,"reply",{...note,requestId:reply.requestId})).replay);
      const initial=[question,answer,"我建议保持两行。"];
      assert.deepEqual(texts(await read(source)),initial);
      await append("继续用原来的行距吗？","行距改为一点五倍。");
      const continued=[...initial,"继续用原来的行距吗？","行距改为一点五倍。"];
      assert.deepEqual(texts(await read(guest)),continued);
      let next={...locator,limit:1};
      for(const expected of continued.slice(1)){
        assert.ok(next);
        const page=await thought(guest,"transcript",next);
        assert.deepEqual(page.entries.map(e=>e.text),[expected]);
        next=page.next;
      }
      assert.equal(next,null);
      const stop={...locator,scope:"sharing"};
      await assert.rejects(thought(guest,"stop",stop));
      const stopped=await thought(source,"stop",stop);
      assert.ok(stopped.sharingStopped && stopped.requestId);
      assert.ok((await thought(source,"stop",{...stop,requestId:stopped.requestId})).replay);
      await append("停止后的私聊","只在原会话回答。");
      assert.deepEqual(texts(await read(guest)),continued);
      await thought(guest,"reply",{...locator,text:"仍能跟帖。"});
      assert.deepEqual(texts(await read(source)),[...continued,"仍能跟帖。"]);
    }
    assert.deepEqual(attempts.map(d=>d.targetSessionId),[to.sid]);
    assert.deepEqual(received.map(d=>d.sessionId),[from.sid]);
    assert.equal(received[0].deliveryPolicy,"direct_only");
    assert.deepEqual(await roomIds(),before);
  },{codexMobile});
}

async function ambiguous() {
  const received=[];
  return withRoomClients(async({from,peer,to,third,attempts})=>{
    for(const user of [from,peer,to,third]) await user("discuss",{note:"临时同名项目"});
    for(const [source,name,expected] of [[from,"antigravity",[to.id,third.id]],[to,"codex",[from.id,peer.id]]]){
      await assert.rejects(thought(source,"discuss",{to:name,from:"把标题放大一点"}),err=>{
        assert.match(err.message,/同名|候选|多位/);
        const problem=err.structuredContent;
        assert.ok(problem?.requestId, "拒绝同名请求也要能核对首次请求号");
        const options=problem.candidates;
        assert.deepEqual(options?.map(c=>c.to).sort(),expected.sort(),JSON.stringify(problem));
        return true;
      });
    }
    assert.equal(attempts.length+received.length,0);
  },{codexMobile:fakeCodex(new Map(),received)});
}
for(const [title,run] of [
  ["双端从原话发起私聊讨论，受邀者读回及跟帖，停共享后不再带入私聊且保留原帖",verify],
  ["双端邀请同名讨论对象时返回可点选的候选编号，不投递",ambiguous],
]){
  if(process.env.VITEST)test(title,run,100000);
  else test(title,{timeout:100000},run);
}
