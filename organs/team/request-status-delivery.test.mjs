import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mountSessionRelayRoutes } from "../../daemon/session-relay.mjs";
import { createProjectTeamOrgan } from "../project-team.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const ag = {actor:"antigravity",sessionId:randomUUID()}, codex = {actor:"codex",sessionId:randomUUID()};
// Real project actions and durable relay records, synthetic endpoints only.
async function fixture(run) {
  const parent = realpathSync(tmpdir()), root = mkdtempSync(join(parent,"exo-request-delivery-"));
  const workspace = join(root,"a"), other = join(root,"b"), home = join(root,"home");
  const file = join(home,"tape","session-deliveries.json"), events = [];
  let relay, effects = 0;
  const effect = () => { effects++; return {allowed:true}; };
  function restart(change) {
    relay?.dispose();
    if (change) {
      const store = JSON.parse(readFileSync(file,"utf8"));
      change(store.deliveries);
      writeFileSync(file,JSON.stringify(store));
    }
    relay = mountSessionRelayRoutes({register:() => () => {}},{
      exoHome:home,codexReturnEnabled:false,allowWake:effect,emitEvent:effect,
      insertProjectCodex:async () => { effect(); return {state:"inserted",reason:"turn_steer",detail:"private-detail"}; },
      handoffInbox:{sendHandoff:async () => { effect(); return {ok:true,noteId:randomUUID()}; }},
    });
  }
  try {
    for (const dir of [workspace,other,home]) mkdirSync(dir);
    restart();
    const organ = createProjectTeamOrgan({getOrigin:() => "",getRelay:() => relay,allowWrite:effect,emit:effect});
    const invoke = (who,action,input,ws=workspace) => organ.invoke(action,input,{...who,workspaceDir:ws,requestedWs:ws,
      kernel:{getChassis:() => ({timeline:{readAll:() => events}}),getState:() => assert.fail("unrelated project read")}});
    const send = (requestId,who=ag,to=codex) => invoke(who,"send",{requestId,message:"private-body",
      targetHostId:to.actor,targetSessionId:to.sessionId});
    const reply = (deliveryId,requestId) => invoke(codex,"reply",{deliveryId,requestId,message:"private-reply",wake:"queue"});
    const ack = (who,deliveryId) => invoke(who,"ack",{deliveryId,summary:"private-evidence"});
    const query = async (who,args,ws) => {
      const before = readFileSync(file), count = effects;
      try {
        const result = await invoke(who,"request_status",args,ws);
        assert.equal(result.historyOnly,true);
        assert.doesNotMatch(JSON.stringify(result),/private-|ackEvidence|replyKey|idempotencyKey|messageSha256/);
        return result;
      } finally {
        assert.equal(effects,count);
        assert.deepEqual(readFileSync(file),before);
      }
    };
    await run({send,reply,ack,query,restart,events,workspace,other});
  } finally {
    relay?.dispose();
    assert.equal(dirname(root),parent);
    rmSync(root,{recursive:true,force:true,maxRetries:3});
  }
}

test("same-number send and reply lookup survives restart without reading, acknowledging or retransmitting", () =>
  fixture(async ({send,reply,ack,query,restart,workspace,other}) => {
    const s = await send("s");
    restart();
    const pending = await query(ag,{requestId:"s"});
    assert.equal(pending.confirmed,true);
    assert.equal(pending.receipts[0].wake.state,"inserted");
    assert.equal(pending.receipts[0].readConfirmed,false);
    await ack(codex,s.deliveryId);
    const r = await reply(s.deliveryId,"r");
    restart();
    const queued = (await query(codex,{requestId:"r",operation:"reply"})).receipts[0];
    assert.equal(queued.wake.mode,"existing");
    assert.equal(queued.readConfirmed,false);
    await ack(ag,r.deliveryId);
    restart();
    for (const [who,requestId,operation,id] of [[ag,"s","send",s.deliveryId],[codex,"r","reply",r.deliveryId]]) {
      const result = await query(who,{requestId});
      assert.equal(result.receiptState,"recorded");
      assert.equal(result.confirmed,true);
      const [row] = result.receipts;
      assert.deepEqual([row.kind,row.operation,row.receiptId,row.deliveryId],["delivery",operation,id,id]);
      assert.equal(row.readConfirmed,true);
      assert.equal(row.autoRead,false);
      if (operation === "send") assert.equal(row.replyDeliveryId,r.deliveryId);
      else assert.equal(row.replyTo,s.deliveryId);
      const forged = {requestId,operation,...who,workspaceDir:workspace};
      for (const q of [await query({...who,sessionId:randomUUID()},forged),await query(who,forged,other),
        await query({...who,actor:"dsh"},forged),await query(who,{requestId,operation:"commit"})]) {
        assert.equal(q.receiptState,"unknown");
        assert.deepEqual(q.receipts,[]);
      }
      await assert.rejects(query({...who,sessionId:""},forged),/原写入会话/);
    }
  }));

test("reply acknowledges just its own verified original and a retry cannot acknowledge a neighbour", () =>
  fixture(async ({send,reply,query,restart})=>{
    const mine=await send("first");
    const other=await send("second");
    await assert.rejects(reply("missing-origin","no-such-letter"));
    const answered=await reply(mine.deliveryId,"reply-current");
    assert.equal(answered.acknowledgedDeliveryId,mine.deliveryId);
    restart();
    const replay=await reply(mine.deliveryId,"reply-current");
    assert.equal(replay.deliveryId,answered.deliveryId);
    const current=(await query(ag,{requestId:"first"})).receipts[0];
    const untouched=(await query(ag,{requestId:"second"})).receipts[0];
    assert.equal(current.readConfirmed,true);
    assert.equal(current.autoRead,true);
    assert.equal(current.replyDeliveryId,answered.deliveryId);
    assert.equal(untouched.deliveryId,other.deliveryId);
    assert.equal(untouched.readConfirmed,false);
  }));

test("same ID in a plan, a send and two distinct reply threads requires disambiguation even after restart", () =>
  fixture(async ({send,reply,query,restart,events}) => {
    const first = await send("a"), second = await send("b");
    const sent = await send("shared",codex,{actor:"codex",sessionId:randomUUID()});
    for (const original of [first,second]) await reply(original.deliveryId,"shared");
    events.push({id:"ev-1",actor:codex.actor,data:{protocol:"exo.plan-receipt.v1",operation:"commit",
      participantSessionId:codex.sessionId,requestId:"shared",result:{nodeId:"n1"}}});
    restart();
    const {results} = await query(codex,{requestIds:["shared","missing","shared"]});
    assert.deepEqual(results.map(r => r.receiptState),["ambiguous","unknown"]);
    assert.deepEqual(results[0].receipts.map(r => r.operation).sort(),["commit","reply","reply","send"]);
    const find = operation => query(codex,{requestId:"shared",operation});
    assert.equal((await find("commit")).receipts[0].nodeId,"n1");
    assert.equal((await find("send")).receipts[0].deliveryId,sent.deliveryId);
    const replies = await find("reply");
    assert.equal(replies.confirmed,false);
    assert.equal(replies.receiptState,"ambiguous");
    assert.deepEqual(replies.receipts.map(r => r.replyTo).sort(),[first.deliveryId,second.deliveryId].sort());
  }));

test("legacy return key, automatic read and inconsistent evidence stay distinct from explicit receipt", () =>
  fixture(async ({send,reply,query,ack,restart}) => {
    const s = await send("letter"), r = await reply(s.deliveryId,"old");
    await ack(codex,s.deliveryId);
    await ack(ag,r.deliveryId);
    restart(records => {
      const a = records.find(d => d.deliveryId === s.deliveryId), b = records.find(d => d.deliveryId === r.deliveryId);
      a.deliveredToSessionId = randomUUID();
      delete b.replyRequestId;
      delete b.replyKey;
      b.ackEvidence = "已送入对话上下文自动已读";
      delete b.autoRead;
    });
    assert.equal((await query(ag,{requestId:"letter"})).receipts[0].readConfirmed,false);
    const [row] = (await query(codex,{requestId:"old"})).receipts;
    assert.equal(row.deliveryId,r.deliveryId);
    assert.equal(row.readConfirmed,true);
    assert.equal(row.autoRead,true);
    assert.equal((await query(codex,{requestId:"new",operation:"reply"})).receiptState,"unknown");
  }));

test("seat_send and its legacy marker cannot be mistaken for an ordinary send with a seat- prefix", () =>
  fixture(async ({send,query,restart,events,workspace}) => {
    const marked = await send("seat-new"), legacy = await send("seat-old"), ordinary = await send("seat-normal");
    restart(records => { records.find(d => d.deliveryId === marked.deliveryId).seatPlanId = "plan-new"; });
    events.push({id:"ev-2",actor:ag.actor,data:{protocol:"exo.seat.v1",action:"sent",participantSessionId:ag.sessionId,
      workspaceDir:workspace,requestId:"old",deliveryId:legacy.deliveryId,planId:"plan-old"}});
    const {results} = await query(ag,{operation:"send",requestIds:["seat-new","seat-old","seat-normal"]});
    assert.deepEqual(results.map(r => r.receiptState),["unknown","unknown","recorded"]);
    assert.equal(results[2].receipts[0].deliveryId,ordinary.deliveryId);
    assert.equal((await query(ag,{requestId:"old",operation:"seat_send"})).receipts[0].deliveryId,legacy.deliveryId);
  }));
