import assert from "node:assert/strict";
import {join} from "node:path";
import {readFile,writeFile} from "node:fs/promises";
import {withRoomClients} from "./room-stdio-fixture.mjs";

const {test}=process.env.VITEST?await import("vitest"):await import("node:test");
const scenario=(name,run)=>process.env.VITEST ?
  test(name,()=>withRoomClients(run),45000) : test(name,{timeout:45000},()=>withRoomClients(run));

scenario("手改后不覆盖，另一位读到的新版本也不能作为本会话的保存依据",async({a,b,from,peer})=>{
  const filePath="report.md",path=join(a,filePath);
  await writeFile(path,"初稿");
  await writeFile(join(b,filePath),"另一项目");
  const save={filePath,content:"助手修改"};
  await from("artifact_track",{filePath});
  await assert.rejects(peer("artifact_write",save),/原稿|读取/);
  await assert.rejects(from("artifact_write",save,b),/工作区/);
  await from("resume",{},b);
  await assert.rejects(from("artifact_write",save,b),/原稿|读取/);
  await writeFile(path,"人刚写入的图注");
  await peer("artifact_track",{filePath});
  await from("artifact_check",{filePath});
  const error=await from("artifact_write",save).then(()=>assert.fail("旧稿覆盖了手改"),e=>e);
  assert.ok(error.structuredContent?.requestId);
  assert.equal(await readFile(path,"utf8"),"人刚写入的图注");
  await from("artifact_track",{filePath});
  await assert.rejects(from("artifact_write",{...save,requestId:error.structuredContent.requestId}));
  await assert.rejects(from("artifact_write",{...save,expectedSha256:""}));
  const success=await from("artifact_write",{filePath,content:"人刚写入的图注\n助手修改"});
  assert.ok(success.requestId && success.artifact.written);
  const retry=await from("artifact_write",{filePath,content:"人刚写入的图注\n助手修改",requestId:success.requestId});
  assert.ok(retry.artifact.replay);
  assert.equal(await readFile(path,"utf8"),"人刚写入的图注\n助手修改");
  assert.equal(await readFile(join(b,filePath),"utf8"),"另一项目");
});

const verdict=(ticketId,testedVersion,value="pass")=>({ticketId,testedVersion,verdict:value,environment:"隔离项目",
  operations:["打开报告并确认标题和图注"],report:"实际核对报告内容和版本",blueprintCheck:"核对本次交付的演练报告",
  coveredScope:["报告内容"],uncoveredScope:[],missingBlocks:[]});
const submission=(ticketId,deliveryVersion)=>({ticketId,deliveryVersion,deliverables:["report.md"],
  usageGuide:"打开 report.md，逐行检查标题、图注与本次交付版本是否匹配。"});
const chapter={node:{id:"daily",title:"报告修订",summary:"按原稿核对图注和标题"},whyChanged:"记录人机协作中的手改"};
const order={nodeId:"daily",title:"核对报告",task:"检查报告内容，按现场意见更正图注。"};

scenario("读过的章节与工单可直接接着做，重试不重建，验旧版不签新版，验收成功才签收对应邀请",async({a,from,peer,to,third})=>{
  const file=join(a,"report.md");
  await writeFile(file,"演练版本一");
  const original=await from("commit",chapter);
  assert.ok(original.requestId && original.nodeRef);
  const seen=await peer("resume",{nodeId:order.nodeId});
  assert.equal(seen.nodeRef,original.nodeRef);
  const next=await from("commit",{...chapter,node:{...chapter.node,summary:"检查人手改过的图注"}});
  assert.notEqual(next.nodeRef,original.nodeRef);
  await assert.rejects(peer("dispatch",order),/章节|nodeRef/);
  const created=await from("dispatch",order);
  const {ticketId}=created;
  assert.ok(ticketId && created.requestId);
  const duplicate=await from("dispatch",{...order,requestId:created.requestId});
  assert.equal(duplicate.ticketId,ticketId);
  assert.equal(duplicate.replay,true);
  await assert.rejects(from("dispatch",{...order,title:"另一份",requestId:created.requestId}),/请求号/);
  await assert.rejects(peer("start",{ticketId}),/ticketRef|工单/);
  assert.equal((await from("start",{ticketId})).column,"in-progress");
  await assert.rejects(from("submit",{...submission(ticketId,"v1"),deliverables:["missing.md"]}),/文件/);
  const v1=await from("submit",submission(ticketId,"v1"));
  assert.equal(v1.column,"in-review");
  await assert.rejects(from("review",verdict(ticketId,"v1")),/自签/);
  await to("resume",{ticketId});
  await third("resume",{ticketId});
  await third("review",verdict(ticketId,"v1","fail"));
  await from("resume",{ticketId});
  await from("rework",{ticketId,reason:"调整图注"});
  await writeFile(file,"演练版本二");
  const second=await from("submit",{...submission(ticketId,"v2"),
    invite:{targetHostId:"antigravity",targetSessionId:to.sid}});
  const deliveryId=second.invitation?.deliveryId;
  assert.ok(deliveryId,JSON.stringify(second.invitation));
  await assert.rejects(to("review",verdict(ticketId,"v1")),/版本|ticketRef/);
  await assert.rejects(to("review",verdict(ticketId,"v2")),/ticketRef/);
  await third("resume",{ticketId});
  await assert.rejects(third("review",verdict(ticketId,"v2")),/原收件|邀请/);
  const current=await to("resume",{ticketId});
  assert.equal(current.ticket.column,"in-review");
  assert.ok(current.unread.some(d=>d.deliveryId===deliveryId));
  const passed=await to("review",verdict(ticketId,"v2"));
  assert.equal(passed.column,"done");
  assert.equal(passed.acknowledgedDeliveryId,deliveryId);
  assert.equal((await to("resume",{ticketId})).unread.some(d=>d.deliveryId===deliveryId),false);
});
