import assert from "node:assert/strict";
import {withRoomClients} from "./room-stdio-fixture.mjs";
const {test}=process.env.VITEST?await import("vitest"):await import("node:test");

async function run(){
  await withRoomClients(async({from,to,a,third,attempts})=>{
    for(const user of [from,to,third])await user("discuss",{note:"本期报告校对"});
    const room=(action,fields={})=>from.client.invoke("exo_organ",{organId:"project-room",workspaceDir:a,action,...fields});
    const root=await room("discuss",{to:to.id,topic:"正文换成中文。"});
    const rootMessageId=root.message.id;
    assert.equal(root.message.text,"正文换成中文。");
    assert.deepEqual(root.message.targets.map(t=>t.id),[to.id]);
    const side=await room("send",{text:"图三文字要清晰。"});
    const messageId=side.message.id;
    await room("thread_include",{rootMessageId,messageId,title:"报告要求"});
    const linked=await room("thread_view",{rootMessageId});
    assert.deepEqual(linked.messageIds,[rootMessageId,messageId]);
    const claim=await room("claim_create",{messageId,kind:"message_quote",quote:"图三文字要清晰。"});
    assert.ok(claim.anchorId);
    const note=await room("claim_note",{anchorId:claim.anchorId,type:"evidence",text:"第三页的说明已经改为中文"});
    assert.ok(note.ok);
    assert.equal(attempts.length,1);
    const passed=await room("pass",{messageId,to:third.id,note:"请只核对图三。"});
    assert.equal(passed.message.replyTo,messageId);
    assert.deepEqual(passed.message.targets.map(t=>t.id),[third.id]);
    await room("doing",{task:"核对图注",etaMinutes:3});
    const question=await room("ask",{replyTo:rootMessageId,text:"改成深蓝色可以吗？"});
    assert.equal(question.message.needsHuman,true);
    const reply=await room("reply",{replyTo:rootMessageId,text:"我继续看。",quiet:true});
    assert.equal(reply.message.targets.length,0);
    const done=await room("done",{text:"图注已核对。",replyTo:rootMessageId,quiet:true});
    assert.ok(done.message.id);
    assert.equal(attempts.length,2);
    await assert.rejects(room("send",{to:"@all",text:"不代机主广播"}));
    await assert.rejects(room("send",{to:to.id,args:{to:third.id},text:"冲突"}),/冲突/);
    await assert.rejects(room("reply",{args:{actor:"owner"},text:"不代机主"}),/身份/);
    assert.equal(attempts.length,2);
  });
}
const title="日常群聊动作与原话查证只调用真实原群，归集和补证据不重复点人";
if(process.env.VITEST)test(title,run,45000);
else test(title,{timeout:45000},run);
