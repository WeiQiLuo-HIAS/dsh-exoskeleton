// Single-delivery architecture tests covering all 5 failure scenarios from
// docs/design/room-single-delivery-20261228.md. Pure isolated temp fixtures.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deliverCodex, deliverCodexDirect } from "./codex-local-client.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import { dispatchRoom } from "./project-room-delivery.mjs";
import { liveSteer } from "../shells/codex/hooks/live-steer.mjs";
import {
  listClaimableIds,
  markConsumedByRoom,
  readClaimRecord,
  reclaimStaleClaiming,
  reserveClaim,
  STALE_CLAIMING_TTL_MS,
  transitionClaim,
  tryBeginReconnectClaim,
} from "../shells/codex/delivery-claim.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

function makeFixture({ exoHome, sids, sid, ws, modeRef, nativeQueue, accepted, readMock }) {
  const sidList = Array.isArray(sids) && sids.length ? sids : [sid];
  const sidSet = new Set(sidList);
  const threads = sidList.map((id, idx) => ({
    id,
    cwd: ws,
    name: "fixture-" + idx,
    source: "vscode",
    updatedAt: 1700000000,
    status: { type: "active" },
  }));
  const turnId = randomUUID();
  const file = join(exoHome, "fake-codex.exe");
  const transport = {
    exoHome,
    call: async (_bin, run) => {
      const mode = modeRef.current;
      if (mode === "unreachable") throw Error("ECONNREFUSED");
      return run(async (method, args) => {
        assert.ok(sidSet.has(args.threadId), `unexpected threadId ${args.threadId}`);
        const thread = threads.find((t) => t.id === args.threadId);
        if (method === "thread/read") {
          return { thread: { ...thread, status: { type: mode === "idle_online" ? "idle" : "active" } } };
        }
        if (method === "thread/turns/list") {
          return { data: mode === "idle_online" ? [] : [{ id: turnId, status: "inProgress" }] };
        }
        if (method === "thread/resume") {
          if (mode === "idle_online") return { thread: { id: args.threadId } };
          throw Error("rpc_rejected");
        }
        if (method === "turn/start") {
          accepted.push({ method, threadId: args.threadId, text: args.input[0].text, clientUserMessageId: args.clientUserMessageId });
          return { turn: { id: "started-" + randomUUID().slice(0, 8) } };
        }
        assert.equal(method, "turn/steer");
        accepted.push({ method, threadId: args.threadId, text: args.input[0].text, clientUserMessageId: args.clientUserMessageId });
        if (mode === "replyLost") throw Error("timeout");
        return { turnId };
      }, { transport: "mux" });
    },
    spawnChild: (_bin, args) => {
      nativeQueue.push(args);
      const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
      queueMicrotask(() => {
        child.emit("spawn");
        child.stdout.end(`Queued message ${randomUUID()} for thread ${sidList[0]}.`);
        setImmediate(() => child.emit("close", 0));
      });
      return child;
    },
    openDeepLink: async () => true,
  };
  const api = createCodexMobile({
    exoHome,
    file,
    allowed: (d) => d === ws,
    call: async (_bin, run) => run(async (method) => {
      if (method === "thread/list") return { data: threads };
      throw Error("unexpected " + method);
    }),
    deliver: (bin, params) => deliverCodex(bin, params, transport),
    read: readMock || (async () => ({ state: "pending", reason: "prompt_not_seen" })),
  });
  return { api, file, transport, threads, turnId };
}

test("结构边界：deliverCodexDirect 永远拿不到 codex queue 能力，显式 mode=queue 保持不变", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-direct-boundary-"));
  try {
    const sid = randomUUID();
    const file = join(exoHome, "fake-codex.exe");
    let queueCalls = 0;
    const spawnChild = () => {
      queueCalls++;
      const c = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
      queueMicrotask(() => { c.emit("spawn"); c.stdout.end("Queued"); setImmediate(() => c.emit("close", 0)); });
      return c;
    };
    const directRes = await deliverCodexDirect(file, { sessionId: sid, text: "自动点名正文" }, {
      exoHome,
      call: async () => { throw Error("ECONNREFUSED"); },
      spawnChild,
    });
    assert.equal(directRes.state, "waiting_host");
    assert.equal(queueCalls, 0);

    const manualQueueRes = await deliverCodex(file, { sessionId: sid, text: "机主手写排队", mode: "queue" }, {
      exoHome,
      spawnChild,
    });
    assert.equal(manualQueueRes.state, "queued");
    assert.equal(queueCalls, 1);
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("场景1/4/5：读群、Hook、回复共享单份领取状态；两成员互不覆盖；两条同文独立消息各自跟踪且零原生排队", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-single-claim-"));
  const ws = join(exoHome, "proj");
  const sidA = randomUUID();
  const sidB = randomUUID();
  const modeRef = { current: "unreachable" };
  const nativeQueue = [];
  const accepted = [];
  try {
    const fix = makeFixture({ exoHome, sids: [sidA, sidB], ws, modeRef, nativeQueue, accepted });
    const pA = { hostId: "codex", id: "p-a", sid: sidA, canSend: true, nativeDir: ws, workspaceDir: ws };
    const pB = { hostId: "codex", id: "p-b", sid: sidB, canSend: true, nativeDir: ws, workspaceDir: ws };

    // Send 4 independent messages (including 2 with identical text!) to A, plus 1 shared message to B
    const msgIds = ["room-e1", "room-e2", "room-e3", "room-e4"];
    const resA = [];
    for (let i = 0; i < msgIds.length; i++) {
      const r = await dispatchRoom(
        pA,
        { ws, request: "req-a-" + i, message: { id: msgIds[i], text: i < 2 ? "同文不合并测试" : "消息 " + i }, snapshot: "ctx" },
        { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
      );
      resA.push(r);
      assert.equal(r.status, "等待原会话接入");
      assert.equal(r.deliveryState, "waiting_host");
    }
    const resB = await dispatchRoom(
      pB,
      { ws, request: "req-b-0", message: { id: "room-e1", text: "同文不合并测试" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(nativeQueue.length, 0);
    // Identical text with distinct event IDs produces distinct deliveries
    assert.notEqual(resA[0].deliveryId, resA[1].deliveryId);
    assert.notEqual(resA[0].deliveryId, resB.deliveryId);

    // A replies to room-e1 and reads room-e2 directly in room history -> both immediately stop Hook pickup for A,
    // while B's claim for room-e1 remains untouched and claimable!
    markConsumedByRoom(exoHome, { sessionId: sidA, deliveryIds: [resA[0].deliveryId], eventIds: ["room-e1"], roomId: ws, state: "replied", by: "room:reply" });
    markConsumedByRoom(exoHome, { sessionId: sidA, deliveryIds: [resA[1].deliveryId], eventIds: ["room-e2"], roomId: ws, state: "claimed", by: "room:history" });

    assert.equal(readClaimRecord(exoHome, resA[0].deliveryId).state, "replied");
    assert.equal(readClaimRecord(exoHome, resA[1].deliveryId).state, "claimed");
    assert.equal(readClaimRecord(exoHome, resB.deliveryId).state, "claimable");

    // Hook fires for A: must receive ONLY room-e3 and room-e4 (never room-e1 or room-e2)
    const hookA = await liveSteer(
      { session_id: sidA, hook_event_name: "PreToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: join(exoHome, "hookA"), exoHome, pollIntervalMs: 0 },
    );
    const ctxA = hookA?.hookSpecificOutput?.additionalContext || "";
    assert.doesNotMatch(ctxA, /同文不合并测试|room-e1|room-e2|room-e3|room-e4/);
    assert.match(ctxA, /消息 2/);
    assert.match(ctxA, /消息 3/);

    // Subsequent Hook for A gets nothing
    const hookA2 = await liveSteer(
      { session_id: sidA, hook_event_name: "PostToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: join(exoHome, "hookA"), exoHome, pollIntervalMs: 0 },
    );
    assert.deepEqual(hookA2, {});

    // Hook fires for B: still independently receives room-e1
    const hookB = await liveSteer(
      { session_id: sidB, hook_event_name: "PreToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: join(exoHome, "hookB"), exoHome, pollIntervalMs: 0 },
    );
    assert.match(hookB?.hookSpecificOutput?.additionalContext || "", /同文不合并测试/);
    assert.doesNotMatch(hookB?.hookSpecificOutput?.additionalContext || "", /room-e1/);
    assert.equal(nativeQueue.length, 0);
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("场景2/3：响应丢失重启回查不二次开轮；宿主离线后重连自动接手未领待办且不切窗零排队", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-reconnect-reconcile-"));
  const ws = join(exoHome, "proj");
  const sid = randomUUID();
  const modeRef = { current: "replyLost" };
  const nativeQueue = [];
  const accepted = [];
  let seenInThread = false;
  try {
    const fix = makeFixture({
      exoHome,
      sid,
      ws,
      modeRef,
      nativeQueue,
      accepted,
      readMock: async () => seenInThread
        ? { state: "pending", reason: "awaiting_reply", turnStatus: "inProgress" }
        : { state: "pending", reason: "prompt_not_seen" },
    });
    const p = { hostId: "codex", id: "p-r", sid, canSend: true, nativeDir: ws, workspaceDir: ws };

    // 1. Reply-lost delivery -> marked unconfirmed, zero native queue, Hook does NOT re-send
    const lost = await dispatchRoom(
      p,
      { ws, request: "req-lost", message: { id: "room-lost-1", text: "丢包测试" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(lost.status, "未确认");
    assert.equal(lost.deliveryState, "unconfirmed");
    assert.equal(accepted.length, 1);
    assert.equal(readClaimRecord(exoHome, lost.deliveryId).state, "unconfirmed");

    // Re-dispatching the same stable event after restart reuses the original delivery and NEVER starts a second turn
    const retry = await dispatchRoom(
      p,
      { ws, request: "req-lost-retry-new-key", message: { id: "room-lost-1", text: "丢包测试" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(retry.deliveryId, lost.deliveryId);
    assert.equal(accepted.length, 1);

    // Once host readback confirms the prompt is in the thread, check() reconciles unconfirmed -> handed_off
    seenInThread = true;
    const reconciled = await fix.api.readCodexMobile({ deviceId: "room:" + "x", sessionId: sid, workspaceDir: ws, deliveryId: lost.deliveryId });
    assert.equal(reconciled.ok, false); // wrong deviceId rejected cleanly
    const reconciledRetry = await dispatchRoom(
      p,
      { ws, request: "req-lost", message: { id: "room-lost-1", text: "丢包测试" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(reconciledRetry.deliveryId, lost.deliveryId);
    assert.equal(readClaimRecord(exoHome, lost.deliveryId).state, "handed_off");
    assert.equal(accepted.length, 1);

    // 2. Offline waiting_host delivery -> later host comes back online (idle_online) -> flushClaimableRoomDeliveries hands off cleanly via thread/resume + turn/start
    modeRef.current = "unreachable";
    const offline = await dispatchRoom(
      p,
      { ws, request: "req-off", message: { id: "room-off-1", text: "离线后重连测试" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => fix.api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(offline.status, "等待原会话接入");
    assert.equal(readClaimRecord(exoHome, offline.deliveryId).state, "claimable");

    modeRef.current = "idle_online";
    const flushed = await fix.api.flushClaimableRoomDeliveries({ sessionId: sid });
    assert.equal(flushed.attempted, 1);
    assert.equal(flushed.handedOff, 1);
    assert.equal(readClaimRecord(exoHome, offline.deliveryId).state, "handed_off");
    assert.equal(accepted.length, 2);
    assert.equal(accepted[1].method, "turn/start");
    assert.equal(nativeQueue.length, 0);

    // Hook after reconnect handoff must NOT re-deliver
    const hookAfter = await liveSteer(
      { session_id: sid, hook_event_name: "PreToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: join(exoHome, "hookR"), exoHome, pollIntervalMs: 0 },
    );
    assert.deepEqual(hookAfter, {});
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("任务2回归：桥接超时离线时 flushClaimableRoomDeliveries 100% 回滚回 claimable（绝不留 claiming 僵尸态），恢复后完整补投", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-claiming-rollback-"));
  const ws = join(exoHome, "proj");
  const sid = randomUUID();
  const modeRef = { current: "unreachable" };
  const nativeQueue = [];
  const accepted = [];
  let throwOfflineError = false;
  try {
    const baseFix = makeFixture({ exoHome, sid, ws, modeRef, nativeQueue, accepted });
    const api = createCodexMobile({
      exoHome,
      file: baseFix.file,
      allowed: (d) => d === ws,
      call: async (_bin, run) => run(async (method) => {
        if (method === "thread/list") return { data: baseFix.threads };
        throw Error("unexpected " + method);
      }),
      deliver: async (bin, params) => {
        if (throwOfflineError) {
          throw Object.assign(Error("mux_connect_timeout: codex_control_socket_offline"), { muxConnectFailure: true });
        }
        return deliverCodex(bin, params, baseFix.transport);
      },
      read: async () => ({ state: "pending", reason: "prompt_not_seen" }),
    });
    const p = { hostId: "codex", id: "p-rb", sid, canSend: true, nativeDir: ws, workspaceDir: ws };

    // 1. Initial offline dispatch -> claimable
    const r1 = await dispatchRoom(
      p,
      { ws, request: "req-rb-1", message: { id: "room-rb-1", text: "离线消息一" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(r1.status, "等待原会话接入");
    assert.equal(readClaimRecord(exoHome, r1.deliveryId)?.state, "claimable");
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid }), [r1.deliveryId]);

    // 2. Reconnect flush while bridge still returns waiting_host (codex_control_socket_offline)
    const flushStillOff = await api.flushClaimableRoomDeliveries({ sessionId: sid });
    assert.equal(flushStillOff.attempted, 1);
    assert.equal(flushStillOff.stillWaiting, 1);
    const recAfterOff = readClaimRecord(exoHome, r1.deliveryId);
    assert.equal(recAfterOff?.state, "claimable", "offline waiting_host must roll back to claimable, never stay claiming");
    assert.equal(recAfterOff?.claimedBy, "", "claimedBy must be cleared on rollback");
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid }), [r1.deliveryId]);

    // 3. Reconnect flush when deliver throws a pre-submit timeout/offline exception -> must ALSO roll back to claimable!
    throwOfflineError = true;
    const flushThrow = await api.flushClaimableRoomDeliveries({ sessionId: sid });
    assert.equal(flushThrow.attempted, 1);
    assert.equal(flushThrow.stillWaiting, 1);
    assert.equal(flushThrow.unconfirmed, 0);
    const recAfterThrow = readClaimRecord(exoHome, r1.deliveryId);
    assert.equal(recAfterThrow?.state, "claimable", "pre-submit timeout throw must roll back to claimable");
    assert.equal(recAfterThrow?.claimedBy, "");
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid }), [r1.deliveryId]);

    // 4. Direct room dispatch when deliver throws pre-submit offline timeout -> rolls back to claimable
    const r2 = await dispatchRoom(
      p,
      { ws, request: "req-rb-2", message: { id: "room-rb-2", text: "离线消息二" }, snapshot: "ctx" },
      { allowed: () => true, getCodex: () => api, scriptPath: join(ws, "exo-room.mjs") },
    );
    assert.equal(r2.deliveryState, "waiting_host");
    assert.equal(readClaimRecord(exoHome, r2.deliveryId)?.state, "claimable");
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid }), [r1.deliveryId, r2.deliveryId]);

    // 5. Bridge recovers -> flush hands off both cleanly in FIFO order with 0 native queue writes
    throwOfflineError = false;
    modeRef.current = "idle_online";
    const flushRecovered = await api.flushClaimableRoomDeliveries({ sessionId: sid });
    assert.equal(flushRecovered.attempted, 2);
    assert.equal(flushRecovered.handedOff, 2);
    assert.equal(flushRecovered.stillWaiting, 0);
    assert.equal(readClaimRecord(exoHome, r1.deliveryId)?.state, "handed_off");
    assert.equal(readClaimRecord(exoHome, r2.deliveryId)?.state, "handed_off");
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid }), []);
    assert.equal(nativeQueue.length, 0);
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("任务2自愈：进程崩溃遗留的僵死 claiming 超过 60s 租约后自动回收为 claimable，绝不触碰已交接/已领/已回/未确认条目", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-claiming-stale-heal-"));
  const ws = join(exoHome, "proj");
  const sid = randomUUID();
  const baseTs = 1_700_000_000_000;
  try {
    // Seed a crashed-process zombie `claiming` item matching real-world incident shape
    reserveClaim(exoHome, { deliveryId: "SD-zombie-0001", sessionId: sid, roomId: ws, eventId: "evt-z1", nowMs: baseTs });
    transitionClaim(exoHome, "SD-zombie-0001", {
      state: "claimable",
      reason: "codex_control_socket_offline",
      sessionId: sid,
      nowMs: baseTs,
    });
    assert.equal(
      tryBeginReconnectClaim(exoHome, "SD-zombie-0001", { sessionId: sid, by: "direct:reconnect", nowMs: baseTs }),
      true,
    );
    assert.equal(readClaimRecord(exoHome, "SD-zombie-0001")?.state, "claiming");
    assert.equal(readClaimRecord(exoHome, "SD-zombie-0001")?.claimedBy, "direct:reconnect");

    // Seed protected terminal / in-doubt records that MUST NEVER be reclaimed even days later
    const protectedCases = [
      ["SD-prot-handed", "handed_off", "direct:mux_turn_steer"],
      ["SD-prot-claimed", "claimed", "hook:PreToolUse"],
      ["SD-prot-replied", "replied", "room:reply"],
      ["SD-prot-unconf", "unconfirmed", "direct:steer_unconfirmed"],
    ];
    for (const [id, st, by] of protectedCases) {
      reserveClaim(exoHome, { deliveryId: id, sessionId: sid, roomId: ws, eventId: "evt-" + id, nowMs: baseTs });
      transitionClaim(exoHome, id, { state: st, claimedBy: by, sessionId: sid, nowMs: baseTs });
    }

    // Before 60s TTL (+30s): active claiming lease is NOT reclaimed (preserves concurrency safety)
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid, nowMs: baseTs + 30_000 }), []);
    assert.equal(readClaimRecord(exoHome, "SD-zombie-0001")?.state, "claiming");

    // Past 60s TTL (+61s): zombie claiming is automatically reclaimed back to claimable with cleared claimedBy
    const recoveredIds = listClaimableIds(exoHome, { sessionId: sid, nowMs: baseTs + STALE_CLAIMING_TTL_MS + 1000 });
    assert.deepEqual(recoveredIds, ["SD-zombie-0001"]);
    const healed = readClaimRecord(exoHome, "SD-zombie-0001");
    assert.equal(healed?.state, "claimable");
    assert.equal(healed?.claimedBy, "");

    // Even 10 days later, explicit reclaimStaleClaiming & listClaimableIds NEVER touch protected states
    const tenDaysLater = baseTs + 10 * 24 * 60 * 60 * 1000;
    const reclaimRes = reclaimStaleClaiming(exoHome, { sessionId: sid, nowMs: tenDaysLater });
    assert.equal(reclaimRes.reclaimed, 0);
    assert.deepEqual(listClaimableIds(exoHome, { sessionId: sid, nowMs: tenDaysLater }), ["SD-zombie-0001"]);
    for (const [id, st] of protectedCases) {
      assert.equal(readClaimRecord(exoHome, id)?.state, st, `protected state ${st} must never be altered`);
    }
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});
