import fs from "node:fs";
import { createServer } from "node:http";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import {
  DELIVERY_CHANNELS,
  HARNESS_V2_PROTOCOL,
  HARNESS_V2_ROUTES,
  LIVE_STATES,
  MESSAGE_VISIBILITY,
  SPACE_KINDS,
  normalizeDualSpeedMessage,
} from "../core/harness-v2-contracts.mjs";
import {
  VERSION_LOCKED_ACTIONS,
  bindVersionLockedReference,
  classifyDeliveryEvidence,
  projectDualSpeedTimeline,
} from "./room-thread-contract.mjs";
import {
  buildDeterministicCatchup,
  buildSessionsOverview,
  createRoomSummaryHandlers,
  sortOverviewEntries,
} from "./room-summary-route.mjs";
import {
  BlueprintRegressionError,
  DEFAULT_MAX_BACKUPS,
  createRotatingBackupGuard,
  resolveBackupDir,
} from "../parts/blueprint-board/blueprint-backup.ts";

function makeMockRes() {
  const state = { status: 0, headers: {}, bodyText: "", json: null };
  return {
    state,
    writableEnded: false,
    get statusCode() {
      return state.status;
    },
    set statusCode(code) {
      state.status = code;
    },
    setHeader(name, value) {
      state.headers[String(name).toLowerCase()] = value;
    },
    writeHead(status, headers = {}) {
      state.status = status;
      for (const [k, v] of Object.entries(headers)) {
        state.headers[String(k).toLowerCase()] = v;
      }
    },
    end(chunk = "") {
      this.writableEnded = true;
      state.bodyText += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      try {
        state.json = state.bodyText ? JSON.parse(state.bodyText) : null;
      } catch {
        state.json = null;
      }
    },
  };
}

describe("F1 contract exports completeness", () => {
  it("exports all required functions, classes, and constants", () => {
    assert.equal(typeof projectDualSpeedTimeline, "function");
    assert.equal(typeof bindVersionLockedReference, "function");
    assert.equal(typeof classifyDeliveryEvidence, "function");
    assert.equal(typeof createRoomSummaryHandlers, "function");
    assert.equal(typeof buildDeterministicCatchup, "function");
    assert.equal(typeof sortOverviewEntries, "function");
    assert.equal(typeof createRotatingBackupGuard, "function");
    assert.equal(typeof resolveBackupDir, "function");
    assert.equal(typeof BlueprintRegressionError, "function");
    assert.equal(DEFAULT_MAX_BACKUPS, 8);
    assert.equal(VERSION_LOCKED_ACTIONS.USE_THIS, "use_this");
  });
});

describe("normalizeDualSpeedMessage invariants", () => {
  it("forces human, decision, blocker, reversal, and attachment messages onto main timeline", () => {
    const human = normalizeDualSpeedMessage({
      id: "m1",
      role: "user",
      text: "按方案二继续",
      visibility: "thread",
      threadId: "t-1",
    });
    assert.equal(human.visibility, MESSAGE_VISIBILITY.MAIN);

    const decision = normalizeDualSpeedMessage({
      id: "m2",
      role: "assistant",
      text: "已拍板采用 v2 接口",
      visibility: "thread",
      threadId: "t-1",
      isDecision: true,
      refVersionId: "v2",
    });
    assert.equal(decision.visibility, MESSAGE_VISIBILITY.MAIN);
    assert.equal(decision.refVersionId, "v2");

    const attachment = normalizeDualSpeedMessage({
      id: "m3",
      role: "assistant",
      text: "新预览图已出",
      visibility: "thread",
      threadId: "t-1",
      attachments: [{ id: "att-1", name: "preview-v2.png" }],
    });
    assert.equal(attachment.visibility, MESSAGE_VISIBILITY.MAIN);

    const noThreadId = normalizeDualSpeedMessage({
      id: "m4",
      role: "assistant",
      text: "没有 threadId 的消息不能藏进折叠线程",
      visibility: "thread",
    });
    assert.equal(noThreadId.visibility, MESSAGE_VISIBILITY.MAIN);
  });

  it("keeps routine AI follow-ups with explicit threadId inside thread visibility", () => {
    const msg = normalizeDualSpeedMessage({
      id: "m5",
      role: "assistant",
      actor: "codex",
      text: "补充检查了边界条件",
      visibility: "thread",
      threadId: "t-review-1",
    });
    assert.equal(msg.visibility, MESSAGE_VISIBILITY.THREAD);
    assert.equal(msg.threadId, "t-review-1");
  });
});

describe("projectDualSpeedTimeline", () => {
  const sampleMessages = [
    { id: "m1", role: "user", actor: "owner", text: "对比一下 v2 和 v3", createdAt: "2026-12-26T07:00:00Z" },
    {
      id: "m2",
      role: "assistant",
      actor: "codex",
      text: "先看 v2 内存开销",
      visibility: "thread",
      threadId: "th-compare",
      createdAt: "2026-12-26T07:00:10Z",
    },
    {
      id: "m3",
      role: "assistant",
      actor: "antigravity",
      text: "v2 协议更干净",
      visibility: "thread",
      threadId: "th-compare",
      liveState: LIVE_STATES.WORKING,
      createdAt: "2026-12-26T07:00:20Z",
    },
    {
      id: "m4",
      role: "assistant",
      actor: "codex",
      text: "结论：采用 v2",
      visibility: "thread",
      threadId: "th-compare",
      isDecision: true,
      createdAt: "2026-12-26T07:00:30Z",
    },
  ];

  it("collapses consecutive thread messages into a ThreadSummaryLine while keeping main messages", () => {
    const result = projectDualSpeedTimeline(sampleMessages, { nowMs: Date.parse("2026-12-26T07:01:00Z") });
    assert.equal(result.protocol, HARNESS_V2_PROTOCOL);
    assert.equal(result.expandAll, false);
    assert.equal(result.flatAll.length, 4);
    assert.equal(result.mainItems.length, 3);
    assert.equal(result.mainItems[0].kind, "message");
    assert.equal(result.mainItems[0].message.id, "m1");
    assert.equal(result.mainItems[1].kind, "thread_summary");
    assert.equal(result.mainItems[1].threadId, "th-compare");
    assert.equal(result.mainItems[1].count, 2);
    assert.deepEqual(result.mainItems[1].actors, ["codex", "antigravity"]);
    assert.equal(result.mainItems[1].active, true);
    assert.equal(result.mainItems[2].kind, "message");
    assert.equal(result.mainItems[2].message.id, "m4");
    assert.equal(result.threadsById["th-compare"].count, 3);
  });

  it("returns flat timeline when expandAll is true and supports single-thread expansion", () => {
    const expandedAll = projectDualSpeedTimeline(sampleMessages, { expandAll: true });
    assert.equal(expandedAll.expandAll, true);
    assert.equal(expandedAll.mainItems.length, 4);
    assert.ok(expandedAll.mainItems.every((item) => item.kind === "message"));

    const focused = projectDualSpeedTimeline(sampleMessages, { expandedThreadIds: ["th-compare"] });
    assert.equal(focused.mainItems[1].kind, "thread_summary");
    assert.equal(focused.mainItems[1].expanded, true);
    assert.equal(focused.mainItems[1].messages.length, 2);
  });
});

describe("bindVersionLockedReference", () => {
  it("locks refVersionId immutably and surfaces drift hint when latest moved ahead", () => {
    const locked = bindVersionLockedReference({
      messageId: "msg-20",
      versionId: "v2",
      actionKind: VERSION_LOCKED_ACTIONS.USE_THIS,
      note: "就用这个版本",
      latestVersionId: "v4",
      availableVersionIds: ["v2","v4"],
    });
    assert.equal(Object.isFrozen(locked), true);
    assert.equal(locked.refMessageId, "msg-20");
    assert.equal(locked.refVersionId, "v2");
    assert.equal(locked.actionKind, "use_this");
    assert.equal(locked.comparisonHint?.versionDrifted, true);
    assert.equal(locked.comparisonHint?.referencedVersionId, "v2");
    assert.equal(locked.comparisonHint?.latestVersionId, "v4");
    assert.throws(() => {
      locked.refVersionId = "v4";
    }, TypeError);
  });

  it("rejects missing messageId or versionId", () => {
    assert.throws(() => bindVersionLockedReference({ messageId: "", versionId: "v2" }), /messageId/);
    assert.throws(() => bindVersionLockedReference({ messageId: "m1", versionId: "" }), /versionId/);
  });
});

describe("classifyDeliveryEvidence", () => {
  it("never reports send intent or queued notification as direct delivery or replied", () => {
    const attempting = classifyDeliveryEvidence({ state: "attempting" });
    assert.equal(attempting.channel, DELIVERY_CHANNELS.QUEUED_NOTIFY);
    assert.equal(attempting.liveState, LIVE_STATES.WAITING);
    assert.equal(attempting.delivered, false);

    const timedOut = classifyDeliveryEvidence({ state: "unknown", reason: "host_timeout" });
    assert.equal(timedOut.channel, DELIVERY_CHANNELS.QUEUED_NOTIFY);
    assert.equal(timedOut.liveState, LIVE_STATES.WAITING);
    assert.equal(timedOut.delivered, false);
  });

  it("maps direct acceptance, replies, fallback_plain, and offline failures honestly", () => {
    const accepted = classifyDeliveryEvidence({ state: "accepted", reason: "agentapi_exit_0" });
    // A command exit code confirms only the wake, never delivery or processing.
    assert.equal(accepted.channel, DELIVERY_CHANNELS.QUEUED_NOTIFY);
    assert.equal(accepted.liveState, LIVE_STATES.WAITING);
    assert.equal(accepted.delivered, false);

    const replied = classifyDeliveryEvidence({
      deliveryStatus: "sent_live",
      roomReceipt: { state: "replied" },
      reply: "已处理完成",
    });
    assert.equal(replied.channel, DELIVERY_CHANNELS.DIRECT_AS_USER);
    assert.equal(replied.liveState, LIVE_STATES.REPLIED);
    assert.equal(replied.confirmed, true);

    const fallback = classifyDeliveryEvidence({ fallbackPlain: true });
    assert.equal(fallback.channel, DELIVERY_CHANNELS.FALLBACK_PLAIN);
    assert.equal(fallback.liveState, LIVE_STATES.WAITING);
    assert.equal(fallback.delivered, true);
    assert.equal(fallback.confirmed, false);

    const offline = classifyDeliveryEvidence({ state: "unavailable", reason: "receiver_offline" });
    assert.equal(offline.channel, DELIVERY_CHANNELS.FAILED);
    assert.equal(offline.liveState, LIVE_STATES.OFFLINE);
    assert.equal(offline.delivered, false);
  });
});

describe("createRoomSummaryHandlers routes", () => {
  it("computes live sessions overview sorted by needsHuman > working > lastActiveAt", async () => {
    const handlers = createRoomSummaryHandlers({
      getSessions: async () => [
        {
          id: "s-idle",
          hostId: "codex",
          title: "已回复会话",
          liveState: LIVE_STATES.REPLIED,
          lastActiveAt: "2026-12-26T07:10:00Z",
        },
        {
          id: "s-work",
          hostId: "antigravity",
          title: "运行中会话",
          liveState: LIVE_STATES.WORKING,
          lastActiveAt: "2026-12-26T07:05:00Z",
        },
      ],
      getRooms: async () => [
        {
          id: "room-main",
          spaceKind: SPACE_KINDS.PROJECT_ROOM,
          title: "外骨骼项目群",
          needsHuman: true,
          liveState: LIVE_STATES.WAITING,
          lastActiveAt: "2026-12-26T07:01:00Z",
        },
      ],
      pairedPhone: { paired: true },
    });

    assert.equal(handlers.routes.SESSIONS_OVERVIEW, HARNESS_V2_ROUTES.SESSIONS_OVERVIEW);
    assert.equal(handlers.routes.ROOM_TIMELINE_V2, HARNESS_V2_ROUTES.ROOM_TIMELINE_V2);
    assert.equal(handlers.routes.ROOM_CATCHUP, HARNESS_V2_ROUTES.ROOM_CATCHUP);

    const res = makeMockRes();
    await handlers.handleSessionsOverview({ method: "GET", url: HARNESS_V2_ROUTES.SESSIONS_OVERVIEW }, res);
    assert.equal(res.state.status, 200);
    assert.equal(res.state.json.ok, true);
    assert.equal(res.state.json.cached, false);
    assert.deepEqual(
      res.state.json.items.map((x) => x.id),
      ["room-main", "s-work", "s-idle"],
    );
  });

  it("serves dual-speed room timeline and deterministic <=3-line catchup fallback on Flash failure", async () => {
    const roomMsgs = [
      { id: "m0", role: "user", text: "之前已读消息" },
      { id: "m1", role: "assistant", text: "新出的原型图", isDeliverable: true, refVersionId: "v3" },
      { id: "m2", role: "assistant", text: "发现接口权限阻塞，待你拍板", isBlocker: true },
      { id: "m3", role: "assistant", text: "改用双速度时间线方案", isDecision: true, refVersionId: "v3" },
      { id: "m4", role: "assistant", text: "顺手清理了一点注释", visibility: "thread", threadId: "t-clean" },
    ];

    const handlers = createRoomSummaryHandlers({
      getRoomMessages: async () => roomMsgs,
      summarizeWithFlash: async () => {
        throw new Error("flash_unavailable");
      },
    });

    const timelineRes = makeMockRes();
    await handlers.handleRoomTimelineV2(
      { method: "GET", url: `${HARNESS_V2_ROUTES.ROOM_TIMELINE_V2}?roomId=room-1&threadId=t-clean` },
      timelineRes,
    );
    assert.equal(timelineRes.state.status, 200);
    assert.equal(timelineRes.state.json.ok, true);
    assert.equal(timelineRes.state.json.focusedThread.threadId, "t-clean");

    const catchupRes = makeMockRes();
    await handlers.handleRoomCatchup(
      {
        method: "POST",
        url: HARNESS_V2_ROUTES.ROOM_CATCHUP,
        body: { roomId: "room-1", sinceMessageId: "m0" },
      },
      catchupRes,
    );
    assert.equal(catchupRes.state.status, 200);
    assert.equal(catchupRes.state.json.ok, true);
    assert.equal(catchupRes.state.json.source, "deterministic");
    assert.equal(catchupRes.state.json.fallbackReason, "flash_unavailable");
    assert.equal(catchupRes.state.json.bullets.length, 3);
    assert.deepEqual(
      catchupRes.state.json.bullets.map((b) => b.kind),
      ["decision", "blocker", "deliverable"],
    );
  });
});

describe("createRotatingBackupGuard anti-regression contract", () => {
  it("blocks version regression (v141 -> v63) and >50% node drop unless allowRegression is true", () => {
    const guard = createRotatingBackupGuard();

    assert.throws(
      () => guard.checkMonotonicRegression({ version: 141, nodeCount: 12 }, { version: 63, nodeCount: 12 }),
      (err) => err instanceof BlueprintRegressionError && err.code === "BLUEPRINT_VERSION_REGRESSION",
    );

    assert.throws(
      () => guard.checkMonotonicRegression({ version: 141, nodeCount: 10 }, { version: 142, nodeCount: 4 }),
      (err) => err instanceof BlueprintRegressionError && err.code === "BLUEPRINT_NODE_DROP_REGRESSION",
    );

    const allowed = guard.checkMonotonicRegression(
      { version: 141, nodeCount: 10 },
      { version: 63, nodeCount: 4, allowRegression: true, reason: "人工确认回滚到稳定版" },
    );
    assert.equal(allowed.ok, true);
    assert.equal(allowed.bypassed, true);
  });

  it("rotates backups under .workbench/.backup and restores strictly to an isolated path", () => {
    const root = mkdtempSync(join(tmpdir(), "exo-bp-backup-"));
    try {
      const wbDir = join(root, ".workbench");
      mkdirSync(wbDir, { recursive: true });
      const bpFile = join(wbDir, "blueprint.json");
      const guard = createRotatingBackupGuard({ maxBackups: 3 });

      assert.equal(resolveBackupDir(bpFile), join(wbDir, ".backup"));
      assert.equal(guard.backupBeforeWrite(bpFile), null);

      for (let v = 1; v <= 5; v += 1) {
        if (v > 1) {
          guard.backupBeforeWrite(bpFile, { version: v, nodeCount: 4 });
        }
        writeFileSync(
          bpFile,
          JSON.stringify({ version: v, updatedAt: new Date().toISOString(), nodes: ["a","b","c","d"].map(id => ({id,title:id,summary:"实际章节"})) }),
          "utf8",
        );
      }

      const backups = guard.listBackups(bpFile);
      assert.equal(backups.length, 3);
      assert.equal(backups[0].version, 4);

      const isolatedTarget = join(root, "isolated-restore", "blueprint.restored.json");
      const restored = guard.restoreBackupToIsolated(backups[0].backupPath, isolatedTarget);
      assert.equal(restored.restoredPath, isolatedTarget);
      assert.equal(JSON.parse(readFileSync(isolatedTarget, "utf8")).version, 4);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});


describe("F1 · 两条路线、插话与真实回执",()=>{
  const msg=(id,extra={})=>({id,threadId:"route",visibility:"thread",actor:"Gemini",text:id,...extra});
  it("keeps a complete cross-index and explicit gap across an interruption",()=>{
    const list=[{id:"m0",fromId:"owner",from:"我",text:"去看展"},
      msg("a",{actor:"",text:"  "}),msg("b"),msg("c",{role:"user",text:"行李可以先放朋友家"}),
      msg("d"),msg("e",{kind:"disagreement"}),msg("f",{threadId:"__proto__"})];
    const p=projectDualSpeedTimeline(list);
    assert.equal(p.flatAll[1].missingText,true);
    assert.deepEqual(p.mainItems[1].actors,["未署名成员","Gemini"]);
    assert.equal(p.threadsById.route.segments.length,2);
    assert.equal(p.mainItems[1].anchorMessageId,"m0");
    assert.equal(p.mainItems[3].anchorMessageId,"c");
    assert.notEqual(p.mainItems[1].segmentId,p.mainItems[3].segmentId);
    assert.equal(p.messageIndex.d.mainIndex,3);
    assert.equal(p.mainItems[4].message.id,"e");
    assert.equal(p.threadsById.__proto__.count,1);
    assert.deepEqual(projectDualSpeedTimeline(list,{expandAll:true}).flatAll,p.flatAll);
  });
  it("expires stale heartbeats, preserves missing timestamps and is stable for large rooms",()=>{
    const nowMs=Date.parse("2026-01-16T10:00:00Z");
    for (const [at,want] of [[nowMs-100,true],[nowMs-301000,false],[nowMs+100,false],[null,false]]) {
      const p=projectDualSpeedTimeline([msg("x",{heartbeatMs:at,liveState:"working"})],{nowMs});
      assert.equal(p.mainItems[0].active,want);
      assert.equal(p.flatAll[0].createdAt,"");
    }
    const many=Array.from({length:5000},(_,i)=>msg("msg"+i,{actor:"speaker"+(i%7)}));
    const p=projectDualSpeedTimeline(many);
    assert.equal(p.threadsById.route.actors.length,7);
    assert.equal(p.mainItems[0].count,5000);
    assert.equal(p.messageIndex.msg4999.flatIndex,4999);
  });
  it("rejects missing, swapped and overlong source identities, reports concrete changes",()=>{
    const input={messageId:"m2",versionId:"v2",latestVersionId:"v4",actionKind:"approve"};
    for (const patch of [{},{availableVersionIds:[]},{versions:[{versionId:"v2",messageId:"other"}]},
      {versionId:"x".repeat(129),availableVersionIds:["x".repeat(128)]}])
      assert.throws(()=>bindVersionLockedReference({...input,...patch}));
    const r=bindVersionLockedReference({...input,versions:[
      {versionId:"v2",label:"第二稿",nodes:[{id:"a"},{id:"b"}]},
      {versionId:"v4",label:"第四稿",nodes:[{id:"b",title:"乙"},{id:"c"}]}]});
    assert.match(r.comparisonHint.summary,/新增 1 节，修改 1 节，移除 1 节/);
    assert.equal(r.versionVerified,true);
  });
  it("maps host outcomes without treating observation of a running session as delivery",()=>{
    for(const [state,reasons] of Object.entries({
      ready:["agentapi_present"],accepted:["agentapi_exit_0"],attempting:[""],
      unknown:["host_timeout","host_disconnected"],unavailable:["agentapi_missing","cannot_start","receiver_offline","receiver_not_loaded"],
      rejected:["agentapi_nonzero","invalid_target","unverified_delivery"]})){
      for(const reason of reasons) {
        const r=classifyDeliveryEvidence({wake:{state,reason}});
        assert.equal(r.delivered,false); assert.equal(r.confirmed,false);
        assert.equal(r.channel,["rejected","unavailable"].includes(state)?"failed":"queued_notify");
      }
    }
    const check=classifyDeliveryEvidence;
    assert.equal(check({ready:true,runState:"RUN_STATE_RUNNING"}).liveState,"working");
    assert.equal(check({ready:true,runState:"RUN_STATE_UNKNOWN"}).liveState,"waiting");
    assert.equal(check({ready:false}).liveState,"offline");
    assert.equal(check({channel:"direct_as_user"}).delivered,false);
    assert.equal(check({wakeState:"inserted"}).delivered,true);
    assert.equal(check({deliveryStatus:"sent_live"}).confirmed,false);
    assert.equal(check({deliveryStatus:"queued_in_inbox",wake:{state:"accepted"}}).delivered,false);
    assert.equal(check({deliveryStatus:"acknowledged",readConfirmed:true,wake:{state:"unknown",reason:"host_timeout"}}).confirmed,true);
    assert.equal(check({error:"投递结果未确认",retryAllowed:false}).confirmed,false);
    const src={deliveryStatus:"sent_live",deliveryId:"d",targetSessionId:"s"};
    for(const state of ["acknowledged","replied","unverified","pending"]) {
      const receipt={state,sessionId:"s",deliveryId:"d",summary:"收到",reply:state==="replied"?"结果":""};
      assert.equal(check({...src,roomReceipt:receipt}).confirmed,["acknowledged","replied"].includes(state));
      assert.equal(check({...src,roomReceipt:{...receipt,sessionId:"other"}}).confirmed,false);
    }
  });
});

async function call(route,q,body) {
  const res=makeMockRes();
  await route({method:body===undefined?"GET":"POST",url:"/?"+new URLSearchParams(q),body},res);
  return {status:res.state.status,...res.state.json};
}
describe("F1 · live routes",()=>{
  it("deduplicates hosts independently and reads fresh device watermarks",async()=>{
    let seen=2;
    const h=createRoomSummaryHandlers({
      getSessions:()=>[{hostId:"codex",id:"s",title:"私聊",lastSeq:9},
        {hostId:"antigravity",sessionId:"s",runState:"RUN_STATE_RUNNING",source:"project_receiver"},
        {hostId:"antigravity",id:"s",title:"旅行",source:"conversation_service",runState:"RUN_STATE_UNKNOWN"},
        {hostId:"dsh",id:"s",pendingApproval:true}],
      getRooms:()=>[{id:"s",needsHuman:true,messages:[{id:"x"},{id:"y"}],lastReadMessageId:"x"}],
      pairedPhone:()=>({paired:true,token:"hidden",readWatermarks:{"codex/s":seen}})});
    for (const diff of [7,3]) {
      const v=await call(h.handleSessionsOverview,{});
      assert.equal(v.counts.total,4); assert.equal(v.counts.working,1);
      assert.equal(v.items.find(x=>x.hostId==="antigravity").title,"旅行");
      assert.equal(v.items.find(x=>x.hostId==="codex").unreadCount,diff);
      assert.equal(v.items.find(x=>!x.hostId).unreadCount,1);
      assert.equal(v.counts.needsHuman,2);
      assert.deepEqual(v.pairedPhone,{paired:true}); seen=6;
    }
  });
  it("keeps cursors stable on append and checks room identity, method and limits",async()=>{
    const data=Array.from({length:6},(_,i)=>({id:"m"+i,threadId:"t",roomId:"room",text:String(i),visibility:"thread"}));
    const h=createRoomSummaryHandlers({getRooms:()=>[{id:"room",workspaceDir:"a"},{id:"other"}],
      getRoomMessages:()=>[...data,{roomId:"private",id:"forbidden",text:"private"}]});
    const q=(opts={})=>call(h.handleRoomTimelineV2,{roomId:"room",limit:2,...opts});
    const page=await q();
    assert.deepEqual(page.flatAll.map(m=>m.id),["m4","m5"]);
    assert.equal(page.continuesBefore,true); data.push({id:"m6",roomId:"room"});
    const more=await q({cursor:page.nextCursor});
    assert.deepEqual(more.flatAll.map(m=>m.id),["m2","m3"]);
    assert.equal((await q({roomId:"other",cursor:page.nextCursor})).status,400);
    assert.equal((await q({roomId:"absent"})).status,403);
    assert.equal((await q({workspaceDir:"b"})).status,403);
    for(const bad of [{roomId:" "},{limit:0},{limit:201},{limit:"1.5"},{cursor:"!"},{expandAll:"falsish"}])
      assert.equal((await q(bad)).status,400);
    assert.equal((await call(h.handleRoomTimelineV2,{roomId:"room"},{})).status,405);
    assert.equal((await call(h.handleRoomCatchup,{},"{")).status,400);
    assert.equal((await call(h.handleRoomCatchup,{roomId:"room",sinceMessageId:"wrong"})).status,409);
  });
  it("preserves priority, scope and honest anchors during timeout, open circuit and invalid model output",async()=>{
    const messages=[{id:"0",text:"原来"},{id:"1",text:"未解决的分歧",kind:"disagreement"},
      {id:"2",text:"附件",attachments:[{name:"a"}]},{id:"3",text:"决定改走东站",isReversal:true,refVersionId:"v2"},
      {id:"4",text:"补充".repeat(100),threadId:"t"},{id:"5",text:"已更正",isReversal:true,refVersionId:"v2"}];
    const cfg={getRoomMessages:()=>messages};
    const q={roomId:"r",sinceMessageId:"0"};
    let calls=0,aborts=0;
    const h=createRoomSummaryHandlers({...cfg,flashTimeoutMs:14,summarizeWithFlash:({signal})=>{
      calls++;signal.addEventListener("abort",()=>aborts++);return new Promise(()=>{});
    }});
    for(const reason of ["flash_catchup_timeout","flash_catchup_timeout","flash_circuit_open"]){
      const v=await call(h.handleRoomCatchup,q);
      assert.equal(v.fallbackReason,reason);
      assert.deepEqual(v.bullets.map(x=>x.targetMessageId),["5","1","2"]);
    }
    assert.equal(calls,2);assert.equal(aborts,2);
    for (const patch of [{targetMessageId:"0"},{targetVersionId:"v4"},{threadId:"other"},{kind:"update"},{}]){
      const test=createRoomSummaryHandlers({...cfg,summarizeWithFlash:({candidates})=>({bullets:
        candidates.map((b,i)=>i ? b : {...b,...patch})})});
      assert.equal((await call(test.handleRoomCatchup,q)).source,Object.keys(patch).length?"deterministic":"flash_model");
    }
    assert.equal((await call(h.handleRoomCatchup,{}, {...q,useFlash:"false"})).fallbackReason,undefined);
    assert.deepEqual(buildDeterministicCatchup("r",messages,{sinceMessageId:"5"}).bullets,[]);
  });
  it("carries the actual change and its limits past the first sentence without losing the anchor",()=>{
    const rows=[
      {id:"b1",text:"集合时间改了。周四 18:00 在南门见。",threadId:"trip",refVersionId:"v3"},
      {id:"b2",text:"页面已交付。暂不能发布，等客户复查。",threadId:"print",refVersionId:"v1"},
      {id:"b3",text:"小陈负责拿钥匙。",threadId:"trip"},
      {id:"b4",text:"要不要改到周五？",threadId:"trip"},
      {id:"b5",text:"收到，谢谢大家！"}
    ];
    const b=buildDeterministicCatchup("r",rows).bullets;
    assert.deepEqual(b.map(item=>[item.targetMessageId,item.kind]),[["b1","decision"],["b2","blocker"],["b3","update"]]);
    assert.equal(b[0].text,"集合时间改了，周四 18:00 在南门见。");
    assert.equal(b[0].targetVersionId,"v3");
    assert.equal(b[0].threadId,"trip");
    assert.match(b[1].text,/暂不能发布/);
    assert.equal(rows[0].text,"集合时间改了。周四 18:00 在南门见。");
  });
  it("distinguishes tentative or quoted words from a decision and limits withdrawal to the relevant thread",()=>{
    const cases=["建议改用第二版。","他说的原话是“已决定打印”。","要不要取消演示？","尚未决定采用哪份。"];
    for (const text of cases) {
      const b=buildDeterministicCatchup("r",[{id:"one",text}]).bullets;
      assert.equal(b.length,1);
      assert.notEqual(b[0].kind,"decision");
    }
    const rows=[{id:"x",threadId:"a",text:"已决定发布。",refVersionId:"v2"},
      {id:"y",threadId:"b",text:"已决定内部试用。",refVersionId:"v2"},
      {id:"z",threadId:"a",text:"刚才的决定撤回。新的时间还没定。"}];
    assert.deepEqual(buildDeterministicCatchup("r",rows).bullets.map(b=>b.targetMessageId),["z","y"]);
    assert.deepEqual(buildDeterministicCatchup("r",[{id:"o",roomId:"other",text:"不属于本群"},...rows],
      {sinceMessageId:"o"}).bullets,[]);
  });
  it("does not displace a deliverable with repeated reports of the same blocker",()=>{
    const b=buildDeterministicCatchup("r",[
      {id:"m1",text:"已提交测试版"},{id:"m2",text:"旧分歧",threadId:"review"},
      {id:"m3",text:"决定改为蓝色。无需重复"},{id:"m4",text:"等待确认",threadId:"review"},
      {id:"m5",text:"状态更新"}]).bullets;
    assert.deepEqual(b.map(item=>item.targetMessageId),["m3","m4","m1"]);
  });
  it("keeps the later correction in a long update and never splits a surrogate pair",()=>{
    const rows=[{id:"m",text:"上月的安排".repeat(40)+"。更正，暂缓执行，等新通知。"},
      {id:"n",text:"𠀀".repeat(100)}];
    const b=buildDeterministicCatchup("r",rows).bullets;
    assert.match(b[0].text,/暂缓执行/);
    assert.ok(b.every(v=>Array.from(v.text).length<=80 && v.text.isWellFormed()));
  });
  it("does not replace a matching anchor with a lost condition, changed time or assumed consent",async()=>{
    for(const [original,proposal] of [
      ["已交付。暂不能发布，等复核。","可以发布了。"],
      ["明天交第二稿吗？","明天交第二稿。"],
      ["周四 10:20 北门见。","周四 10:30 北门见。"],
      ["先考虑第二稿。","已决定采用第二稿。"],
      ["已取消原安排。","原安排继续执行。"],
      ["请小林在河畔入口等我。","请小周在湖边入口等我。"],
      ["这次由田恬负责，美华复核。","这次由美华负责，田恬复核。"],
      ["Meet Anna at the west gate.","Meet Ana at the east gate."],
      ["核对 v12 的结果。","核对 v13 的结果。"]
    ]){
      const h=createRoomSummaryHandlers({getRoomMessages:()=>[{id:"m",text:original}],
        summarizeWithFlash:({candidates})=>({bullets:[{...candidates[0],text:proposal}]})});
      const brief=await call(h.handleRoomCatchup,{roomId:"r"});
      assert.equal(brief.source,"deterministic");
      assert.equal(brief.fallbackReason,"flash_changed_facts");
      assert.equal(brief.bullets[0].targetMessageId,"m");
      assert.equal(brief.bullets[0].text,original.replace(/。(?=.)/gu,"，"));
    }
  });
  it("actually mounts HTTP handlers, calls the model adapter with a synthetic response and removes routes",async()=>{
    const routes=new Map(); let calls=0;
    const h=createRoomSummaryHandlers({getRoomMessages:()=>[{id:"m",text:"新版已就绪。"}],
      checkAccess:req=>({ok:req.headers.test==="ok"}),flashConfig:{provider:"gemini",model:"test-flash",apiKey:"placeholder",baseUrl:"https://example.invalid"},
      fetchFn:async (url,req)=>{
        calls++; assert.match(url,/test-flash/); assert.match(req.body,/新版已就绪/);
        const text=JSON.stringify({bullets:[{targetMessageId:"m",text:"新版可以看了。"}]});
        return {ok:true,json:async()=>({candidates:[{content:{parts:[{text}]}}]})};
      }});
    const unmount=h.mount({register:r=>{routes.set(r.path,r.handler);return ()=>routes.delete(r.path);}},"anonymous");
    const server=createServer((req,res)=>routes.get(req.url.split("?")[0])(req,res)).listen(0,"127.0.0.1");
    await once(server,"listening");
    try{
      const url="http://127.0.0.1:"+server.address().port+h.routes.ROOM_CATCHUP+"?roomId=demo";
      assert.equal((await fetch(url)).status,403);
      const res=await fetch(url,{headers:{test:"ok"}});
      assert.equal((await res.json()).source,"flash_model");assert.equal(calls,1);
    } finally {server.close();server.closeAllConnections();unmount();}
    assert.equal(routes.size,0);
  });
});

describe("F1 · rotating backups",()=>{
  function sandbox(t) {
    const root=mkdtempSync(join(tmpdir(),"exo-rotate-"));
    t.after(()=>rmSync(root,{recursive:true,force:true}));
    const bp=join(root,".workbench","blueprint.json"), versions=join(root,".workbench","preview","versions.json");
    return {root,bp,versions};
  }
  const doc=version=>({version,nodes:[{id:"a",title:"活动",summary:"文字"}]});
  it("rejects invalid JSON and invalid or duplicate nodes and never overwrites live data",t=>{
    const {root,bp}=sandbox(t),g=createRotatingBackupGuard();
    g.writeJsonGuarded(bp,doc(141));
    assert.throws(()=>g.writeJsonGuarded(bp,doc(63)),/倒退/);
    assert.throws(()=>g.writeJsonGuarded(bp,{version:142,nodes:[{},{}]}),/节点/);
    assert.throws(()=>g.writeJsonGuarded(bp,{version:142,nodes:[...doc(1).nodes,...doc(1).nodes]}),/重复/);
    const backup=g.writeJsonGuarded(bp,doc(142));
    for (const target of [bp,backup.backupPath,join(root,".workbench","preview","versions.json")])
      assert.throws(()=>g.restoreBackupToIsolated(backup.backupPath,target),/隔离/);
    const trial=join(root,"check.json");
    writeFileSync(backup.backupPath,"{", "utf8");
    assert.throws(()=>g.restoreBackupToIsolated(backup.backupPath,trial),/JSON/);
    writeFileSync(backup.backupPath,JSON.stringify({version:141,nodes:[{id:"a"}]}));
    assert.throws(()=>g.restoreBackupToIsolated(backup.backupPath,trial),/title/);
    assert.equal(fs.existsSync(trial),false);
    assert.equal(JSON.parse(readFileSync(bp)).version,142);
  });
  it("keeps preview and blueprint snapshots separate and audits intentional drops",t=>{
    const {versions,bp}=sandbox(t), events=[];
    const g=createRotatingBackupGuard({onAudit:e=>events.push(e)});
    const v=n=>({currentVersionId:"v0",versions:Array.from({length:n},(_,i)=>({versionId:"v"+i,filePath:i+".html"}))});
    assert.equal(resolveBackupDir(versions),resolveBackupDir(bp));
    g.writeJsonGuarded(versions,v(76));
    assert.throws(()=>g.writeJsonGuarded(versions,v(35)),e=>e.code==="PREVIEW_VERSION_DROP_REGRESSION");
    assert.equal(g.checkMonotonicRegression({versionCount:76},{versionCount:38}).ok,true);
    const saved=g.writeJsonGuarded(versions,v(35),{allowRegression:true,reason:"明确选择删减"});
    assert.equal(events[0].codes[0],"PREVIEW_VERSION_DROP_REGRESSION");
    assert.equal(JSON.parse(readFileSync(saved.backupPath)).versions.length,76);
    assert.equal(g.listBackups(bp).length,0);
    assert.equal(g.listBackups(versions).length,1);
    assert.throws(()=>g.writeJsonGuarded(versions,{...v(3),approvedVersionId:"v5"}),/不存在/);
  });
  it("retries the actual rename for EPERM, EACCES and EBUSY, retains the old file and cleans up after failure",t=>{
    const {bp}=sandbox(t),g=createRotatingBackupGuard({retryDelayMs:0,retryAttempts:3,maxBackups:2});
    g.writeJsonGuarded(bp,doc(9));
    const rename=fs.renameSync, errors=["EPERM","EACCES","EBUSY"];
    const mock=t.mock.method(fs,"renameSync",(a,b)=>{
      if (errors.length) throw Object.assign(Error("file busy"),{code:errors.shift()});
      return rename(a,b);
    });
    g.writeJsonGuarded(bp,doc(10));
    assert.equal(mock.mock.callCount(),5);
    g.writeJsonGuarded(bp,doc(11));
    assert.deepEqual(g.listBackups(bp).map(x=>x.version),[10,9]);
    errors.push("EBUSY","EBUSY","EBUSY","EBUSY");
    assert.throws(()=>g.writeJsonGuarded(bp,doc(12)),/busy/);
    assert.equal(JSON.parse(readFileSync(bp)).version,11);
    assert.equal(fs.readdirSync(resolveBackupDir(bp)).filter(k=>k.endsWith(".tmp")).length,0);
  });
});

describe("F1 · 总群真消息在测试中的同形样本与低档试用复验",()=>{
  it("按点名对象逐一保留已读、签收与原话，不把群成员数计成收件人数",async()=>{
    const raw={id:"room-one",at:"2026-12-26T11:23:13.992Z",fromId:"owner",from:"机主",kind:"group",broadcast:false,
      text:"各自汇报",targets:[
        {id:"c",name:"甲",readConfirmed:true,status:"已签收",ackSummary:"已读本条",privateField:"discard-me"},
        {id:"a",name:"乙",readConfirmed:true,status:"已回复",reply:"原话\n请保留"},
        {id:"q",name:"丙",status:"未确认",readConfirmed:false,reply:"冒名回复"},
      ]};
    const h=createRoomSummaryHandlers({getRooms:()=>({ok:true,projects:[{workspaceDir:"@all",memberCount:6,unreadCount:1}]}),
      getRoomMessages:()=>({ok:true,workspaceDir:"@all",messages:[raw]})});
    const v=await call(h.handleRoomTimelineV2,{roomId:"@all"});
    const item=v.flatAll[0];
    assert.equal(item.spaceKind,SPACE_KINDS.GLOBAL_ROOM);
    assert.equal(item.roomId,"@all");
    assert.equal(item.liveState,"waiting");
    assert.equal(item.readCount,2); assert.equal(item.recipientCount,3);
    assert.equal(item.targets[1].reply,"原话\n请保留");
    assert.equal(item.targets[0].ackSummary,"已读本条");
    assert.doesNotMatch(JSON.stringify(v),/discard-me|冒名回复/);
    assert.equal(v.mainItems[0].message.readCount,2);
    const overview=await call(h.handleSessionsOverview,{});
    assert.equal(overview.items[0].unreadCount,0);
    assert.equal(overview.items[0].pendingReceipts,1);
  });
  it("文案、字符串真假值和同编号冲突不能把人标成已读",()=>{
    const v=projectDualSpeedTimeline([{id:"m",text:"进展",targets:[
      {id:"1",status:"已签收",readConfirmed:"true"},{id:"2",readConfirmed:true,reply:"先到"},
      {id:"2",readConfirmed:false},{id:"3",status:"已受理，未签收"}]}]).flatAll[0];
    assert.equal(v.readCount,0); assert.equal(v.recipientCount,3);
    assert.deepEqual(v.targets.map(t=>t.status),["未确认","记录冲突，待核对","已受理，未签收"]);
    assert.equal(v.targets[1].reply,undefined);
  });
  it("直接汇总两位同名会话与同源重复，时间与序列号不倒退",()=>{
    const same={id:"same-name",title:"看展"};
    const entries=[{...same,hostId:"a",lastSeq:9,readWatermark:7},
      {...same,hostId:"b",lastSeq:12,readWatermark:12,working:true},
      {...same,hostId:"a",lastSeq:4,readWatermark:1}];
    assert.equal(sortOverviewEntries(entries).length,3);
    const rows=buildSessionsOverview(entries);
    assert.deepEqual(rows.map(x=>[x.hostId,x.unreadCount]),[["b",0],["a",2]]);
    const timed=buildSessionsOverview({hosts:[{hostId:"a",sessions:[
      {...same,lastActiveAt:"2026-01-01",title:"旧"},{...same,lastActiveMs:Date.parse("2026-02-01"),title:"新"},
      {...same,lastActiveAt:"2026-01-15",title:"中间"}]}]});
    assert.equal(timed.length,1);
    assert.equal(timed[0].title,"新");
  });
  it("低档模型初次构造的 label 节点应明确指出索引和最小示例",t=>{
    const dir=mkdtempSync(join(tmpdir(),"exo-bp-luna-"));
    t.after(()=>rmSync(dir,{recursive:true,force:true}));
    const bp=join(dir,"blueprint.json"),guard=createRotatingBackupGuard();
    assert.throws(()=>guard.writeJsonGuarded(bp,{version:141,nodes:[{id:"x",label:"内容"}]}),/第 1 个节点.*title.*summary/);
    assert.equal(fs.existsSync(bp),false);
    guard.writeJsonGuarded(bp,{version:141,nodes:[{id:"x",title:"路线",summary:"比较两个方案"}]});
    assert.throws(()=>guard.writeJsonGuarded(bp,{version:63,nodes:[]}),/v141 → v63/);
    assert.equal(JSON.parse(readFileSync(bp,"utf8")).version,141);
  });
});
