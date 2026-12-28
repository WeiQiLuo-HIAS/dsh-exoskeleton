// Ruthless, deterministic, fully isolated Codex reconnect & concurrency stress tests.
// Uses temp exoHome + loopback ephemeral TCP ports only; NEVER touches ~/.exoskeleton,
// real Codex Desktop, or port 18956.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { codexLocal, deliverCodex } from "./codex-local-client.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import { createCodexReconnectWatcher } from "./codex-reconnect-watcher.mjs";
import { dispatchRoom } from "./project-room-delivery.mjs";
import {
  claimLedgerPath,
  listClaimableIds,
  markConsumedByRoom,
  readClaimRecord,
  reserveClaim,
  transitionClaim,
} from "../shells/codex/delivery-claim.mjs";
import { liveSteer } from "../shells/codex/hooks/live-steer.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const DELIVERY_CLAIM_URL = pathToFileURL(
  join(fileURLToPath(new URL("..", import.meta.url)), "shells", "codex", "delivery-claim.mjs"),
).href;

/**
 * Real loopback TCP mock Codex Mux Bridge implementing the exact NDJSON protocol
 * consumed by `daemon/codex-local-client.mjs`:
 *   auth -> auth_result
 *   initialize -> result (+ initialized notification)
 *   thread/read, thread/turns/list, thread/resume, turn/start, turn/steer
 */
async function startMockCodexMuxBridge({
  token = randomBytes(24).toString("hex"),
  threads = new Map(),
  getThreadState = () => ({ statusType: "idle", activeTurnId: "" }),
  rpcDelayMs = 0,
} = {}) {
  const deliveries = [];
  const rpcLog = [];
  const sockets = new Set();
  let turnSeq = 0;

  const server = createServer((socket) => {
    sockets.add(socket);
    socket.setNoDelay(true);
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => {});

    let authed = false;
    let buf = "";

    const writeLine = (obj) => {
      if (socket.destroyed || socket.writableEnded) return;
      socket.write(`${JSON.stringify(obj)}\n`);
    };

    const handleLine = async (line) => {
      if (!line) return;
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        socket.destroy();
        return;
      }

      if (!authed) {
        if (msg.type === "auth" && msg.token === token) {
          authed = true;
          writeLine({ type: "auth_result", ok: true });
        } else {
          writeLine({ type: "auth_result", ok: false, error: "unauthorized" });
          socket.end();
        }
        return;
      }

      if (msg.type === "subscribe") {
        writeLine({ type: "subscribed", ok: true });
        return;
      }

      const { id, method, params } = msg;
      if (id === undefined || id === null) return; // notification (e.g. "initialized")

      rpcLog.push({ method, params });

      if (method === "initialize") {
        writeLine({ id, result: { serverInfo: { name: "mock-codex-mux", version: "1.0.0" } } });
        return;
      }

      if (method === "thread/list") {
        writeLine({ id, result: { data: [...threads.values()], nextCursor: null } });
        return;
      }

      if (method === "thread/read") {
        const base = threads.get(params?.threadId);
        if (!base) {
          writeLine({ id, error: { code: -32004, message: "thread not found" } });
          return;
        }
        const st = getThreadState(params.threadId, deliveries.length);
        writeLine({
          id,
          result: {
            thread: {
              ...base,
              canAcceptDirectInput: true,
              status: { type: st.statusType || "idle" },
            },
          },
        });
        return;
      }

      if (method === "thread/turns/list") {
        const st = getThreadState(params?.threadId, deliveries.length);
        const data = st.statusType === "active" && st.activeTurnId
          ? [{ id: st.activeTurnId, status: "inProgress" }]
          : [];
        writeLine({ id, result: { data } });
        return;
      }

      if (method === "thread/resume") {
        if (!threads.has(params?.threadId)) {
          writeLine({ id, error: { code: -32004, message: "thread not found" } });
          return;
        }
        writeLine({ id, result: { thread: { id: params.threadId } } });
        return;
      }

      if (method === "turn/start") {
        if (rpcDelayMs > 0) await delay(rpcDelayMs);
        const turnId = `mock-turn-${++turnSeq}`;
        deliveries.push({
          method: "turn/start",
          threadId: params.threadId,
          turnId,
          text: params?.input?.[0]?.text || "",
          clientUserMessageId: params?.clientUserMessageId || "",
        });
        writeLine({ id, result: { turn: { id: turnId } } });
        return;
      }

      if (method === "turn/steer") {
        if (rpcDelayMs > 0) await delay(rpcDelayMs);
        const st = getThreadState(params?.threadId, deliveries.length);
        const activeTurnId = st.activeTurnId || params.expectedTurnId;
        if (params.expectedTurnId !== activeTurnId) {
          writeLine({
            id,
            error: {
              code: -32600,
              message: `expected active turn id ${params.expectedTurnId} but found ${activeTurnId}`,
            },
          });
          return;
        }
        deliveries.push({
          method: "turn/steer",
          threadId: params.threadId,
          turnId: activeTurnId,
          text: params?.input?.[0]?.text || "",
          clientUserMessageId: params?.clientUserMessageId || "",
        });
        writeLine({ id, result: { turnId: activeTurnId } });
        return;
      }

      writeLine({ id, error: { code: -32601, message: `unsupported method: ${method}` } });
    };

    let chain = Promise.resolve();
    socket.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const line = buf.slice(0, nl).replace(/\r$/, "");
        buf = buf.slice(nl + 1);
        chain = chain.then(() => handleLine(line)).catch(() => {});
      }
    });
  });

  await new Promise((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;

  return {
    host: "127.0.0.1",
    port,
    token,
    deliveries,
    rpcLog,
    async writeBridgeMeta(exoHome) {
      const runtimeDir = join(exoHome, "runtime");
      await mkdir(runtimeDir, { recursive: true });
      const meta = {
        version: 1,
        pid: process.pid,
        codexPid: process.pid,
        host: "127.0.0.1",
        port,
        token,
        codexBin: join(exoHome, "fake-codex.exe"),
        startedAt: new Date().toISOString(),
      };
      const metaPath = join(runtimeDir, "codex-bridge.json");
      await writeFile(metaPath, JSON.stringify(meta, null, 2), "utf8");
      return metaPath;
    },
    async close() {
      for (const s of sockets) {
        try { s.destroy(); } catch {}
      }
      await new Promise((resolveClose) => server.close(() => resolveClose()));
    },
  };
}

/**
 * Build a real `createCodexMobile` instance backed by real `deliverCodex` + real `codexLocal`
 * (real TCP Mux Bridge when online; offline proxy spawn trap never launches any real binary,
 * and native `codex queue` spawn trap strictly tracks `nativeWrites`).
 */
function createRealTcpCodexFixture({ exoHome, ws, sid, threads }) {
  const file = join(exoHome, "synthetic-codex-never-spawn.exe");
  const nativeWrites = [];
  let proxyFallbackAttempts = 0;

  const failSpawnChild = (bin, args) => {
    const child = Object.assign(new EventEmitter(), {
      stdout: new PassThrough(),
      stderr: new PassThrough(),
      stdin: new PassThrough(),
      exitCode: null,
      kill() { this.exitCode = 1; },
    });
    if (args?.[0] === "queue") {
      nativeWrites.push({ bin, args });
    } else {
      proxyFallbackAttempts += 1;
    }
    queueMicrotask(() => {
      const err = Object.assign(new Error("connect ECONNREFUSED 127.0.0.1"), { code: "ECONNREFUSED" });
      child.emit("error", err);
    });
    return child;
  };

  const api = createCodexMobile({
    exoHome,
    file,
    allowed: (dir) => dir === ws,
    // Metadata lookup returns the test's known session directory cleanly.
    call: async (_bin, run) => run(async (method) => {
      if (method === "thread/list") return { data: [...threads.values()] };
      throw new Error(`unexpected metadata rpc: ${method}`);
    }),
    // Actual delivery uses real `deliverCodex` -> real `codexLocal` -> real TCP `codexMuxCall`!
    deliver: (bin, params) => deliverCodex(bin, params, {
      exoHome,
      preferMux: true,
      call: (f, op, opts) => codexLocal(f, op, {
        ...opts,
        exoHome,
        preferMux: true,
        spawnChild: failSpawnChild,
      }),
      spawnChild: failSpawnChild,
      openDeepLink: async () => true,
    }),
    read: async () => ({ state: "pending", reason: "prompt_not_seen" }),
  });

  return {
    api,
    file,
    nativeWrites,
    getProxyFallbackAttempts: () => proxyFallbackAttempts,
  };
}

function extractIndexedHitsFromText(text, prefix, idByIndex) {
  const found = [];
  const re = new RegExp(`${prefix} #(\\d+)(?!\\d)`, "g");
  let m;
  while ((m = re.exec(String(text || ""))) !== null) {
    const id = idByIndex[Number(m[1])];
    if (id) found.push(id);
  }
  return found;
}

test("Test 1A — Real Loopback TCP Mux Bridge Offline -> Online Auto-Reconnect Flush (20 msgs via checkAndFlush, turn/start + turn/steer)", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-stress-t1a-"));
  const ws = join(exoHome, "proj-alpha");
  const sid = randomUUID();
  const activeTurnId = `active-turn-${randomUUID().slice(0, 8)}`;
  const threads = new Map([
    [sid, { id: sid, cwd: ws, name: "codex-stress-1", source: "vscode", updatedAt: 1700000000, status: { type: "idle" } }],
  ]);

  // First 10 flushed deliveries see thread idle (thread/resume + turn/start);
  // Next 10 flushed deliveries see thread active (thread/turns/list + turn/steer).
  const bridge = await startMockCodexMuxBridge({
    threads,
    getThreadState: (_threadId, deliveredCount) => (
      deliveredCount < 10
        ? { statusType: "idle", activeTurnId: "" }
        : { statusType: "active", activeTurnId }
    ),
  });

  const fixture = createRealTcpCodexFixture({ exoHome, ws, sid, threads });
  const participant = { hostId: "codex", id: "p-codex-1", sid, canSend: true, nativeDir: ws, workspaceDir: ws };
  const events = [];
  const watcher = createCodexReconnectWatcher({
    exoHome,
    codexMobile: fixture.api,
    emitEvent: (ev, payload) => events.push({ ev, payload }),
    pollIntervalMs: 0,
    enableWatch: false,
  });

  try {
    // Phase A: Bridge offline (no codex-bridge.json) -> dispatch 20 distinct room messages
    const msgIds = [];
    const deliveryIds = [];
    for (let i = 0; i < 20; i += 1) {
      const msgId = `room-t1a-${String(i).padStart(2, "0")}-${randomUUID().slice(0, 6)}`;
      msgIds.push(msgId);
      const receipt = await dispatchRoom(
        participant,
        { ws, request: `req-t1a-${i}`, message: { id: msgId, text: `离线积压消息 #${i}` }, snapshot: "" },
        { allowed: () => true, getCodex: () => fixture.api, scriptPath: join(ws, "exo-room.mjs") },
      );
      assert.equal(receipt.status, "等待原会话接入", `msg ${i} should wait for host`);
      assert.equal(receipt.deliveryState, "waiting_host");
      assert.ok(receipt.deliveryId, `msg ${i} must have a deliveryId`);
      deliveryIds.push(receipt.deliveryId);
    }

    assert.equal(fixture.nativeWrites.length, 0, "Phase A must have zero native queue writes");
    assert.equal(bridge.deliveries.length, 0, "Phase A must not hit TCP bridge while codex-bridge.json is absent");

    const ledgerRaw = JSON.parse(await readFile(claimLedgerPath(exoHome), "utf8"));
    for (const did of deliveryIds) {
      assert.equal(ledgerRaw.entries[did]?.state, "claimable", `claim ${did} must be claimable`);
    }
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, 20);

    const offlineCheck = await watcher.checkAndFlush("phase_a_offline");
    assert.equal(offlineCheck.bridgeOnline, false);
    assert.equal(bridge.deliveries.length, 0);

    // Phase B: Bridge comes online -> write valid codex-bridge.json with process.pid, loopback port, auth token
    await bridge.writeBridgeMeta(exoHome);

    const flushRes = await watcher.checkAndFlush("phase_b_online");
    assert.equal(flushRes.checked, true);
    assert.equal(flushRes.bridgeOnline, true);
    assert.equal(flushRes.cameOnline, true);
    assert.equal(flushRes.pending, 20);
    assert.ok(flushRes.flushed, "flush result must be returned");
    assert.equal(flushRes.flushed.attempted, 20);
    assert.equal(flushRes.flushed.handedOff, 20);
    assert.equal(flushRes.flushed.stillWaiting, 0);
    assert.equal(flushRes.flushed.unconfirmed, 0);
    assert.equal(fixture.nativeWrites.length, 0, "Phase B must keep nativeWrites === 0");

    // Verify all 20 items arrived over real TCP (10 via turn/start + 10 via turn/steer) with 0 duplicates
    assert.equal(bridge.deliveries.length, 20);
    const startCount = bridge.deliveries.filter((d) => d.method === "turn/start").length;
    const steerCount = bridge.deliveries.filter((d) => d.method === "turn/steer").length;
    assert.equal(startCount, 10, "first 10 idle messages must flush via thread/resume + turn/start");
    assert.equal(steerCount, 10, "next 10 active messages must flush via thread/turns/list + turn/steer");

    const deliveryIdToMsgId = new Map(deliveryIds.map((did, idx) => [did, msgIds[idx]]));
    const deliveredMsgCounts = new Map(msgIds.map((id) => [id, 0]));
    for (const d of bridge.deliveries) {
      const hits = extractIndexedHitsFromText(d.text, "离线积压消息", msgIds);
      assert.equal(hits.length, 1, `each TCP delivery must carry exactly 1 room message, got ${hits.length}`);
      assert.equal(deliveryIdToMsgId.get(d.clientUserMessageId), hits[0], "clientUserMessageId must bind exact delivery");
      assert.ok(!d.text.includes(`| ${hits[0]}]`), "human-facing delivery text must not leak raw room-UUID headers");
      deliveredMsgCounts.set(hits[0], deliveredMsgCounts.get(hits[0]) + 1);
    }
    for (const [id, count] of deliveredMsgCounts) {
      assert.equal(count, 1, `message ${id} must be delivered over TCP exactly once (got ${count})`);
    }

    // Verify room.updated & shell.updated emitted
    assert.ok(
      events.some((e) => e.ev === "shell.updated" && e.payload?.hostId === "codex" && e.payload?.bridgeOnline === true),
      "shell.updated(bridgeOnline: true) must be emitted",
    );
    assert.ok(
      events.some((e) => e.ev === "room.updated" && e.payload?.reason === "codex_reconnect_flush" && e.payload?.handedOff === 20),
      "room.updated(codex_reconnect_flush, handedOff: 20) must be emitted",
    );

    // Verify claim ledger records are all handed_off and 0 remain claimable
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, 0);
    for (const did of deliveryIds) {
      assert.equal(readClaimRecord(exoHome, did)?.state, "handed_off");
    }

    // Subsequent liveSteer hooks must receive 0 duplicates
    const hookDir = join(exoHome, "hook-t1a");
    for (const hookEvent of ["PreToolUse", "PostToolUse"]) {
      const hookRes = await liveSteer(
        { session_id: sid, hook_event_name: hookEvent },
        { api: async () => ({ deliveries: [] }), dataDir: hookDir, exoHome, pollIntervalMs: 0 },
      );
      assert.deepEqual(hookRes, {}, `subsequent ${hookEvent} hook must receive 0 duplicates`);
    }
  } finally {
    watcher.dispose();
    await bridge.close();
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("Test 1B — Real Loopback TCP Mux Bridge Auto-Reconnect via fs.watch (zero manual checkAndFlush)", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-stress-t1b-"));
  const ws = join(exoHome, "proj-watch");
  const sid = randomUUID();
  const activeTurnId = `watch-turn-${randomUUID().slice(0, 8)}`;
  const threads = new Map([
    [sid, { id: sid, cwd: ws, name: "codex-watch", source: "vscode", updatedAt: 1700000000, status: { type: "active" } }],
  ]);

  const bridge = await startMockCodexMuxBridge({
    threads,
    getThreadState: () => ({ statusType: "active", activeTurnId }),
  });
  const fixture = createRealTcpCodexFixture({ exoHome, ws, sid, threads });
  const participant = { hostId: "codex", id: "p-watch", sid, canSend: true, nativeDir: ws, workspaceDir: ws };
  const events = [];

  // pollIntervalMs: 0 ensures ONLY the fs.watch listener can trigger the reconnect flush.
  const watcher = createCodexReconnectWatcher({
    exoHome,
    codexMobile: fixture.api,
    emitEvent: (ev, payload) => events.push({ ev, payload }),
    pollIntervalMs: 0,
    enableWatch: true,
  });

  try {
    // Allow initial boot debounced check (150ms) to settle while offline.
    await delay(260);
    assert.equal(watcher.isBridgeOnline(), false);

    const msgIds = [];
    for (let i = 0; i < 6; i += 1) {
      const msgId = `room-watch-${i}-${randomUUID().slice(0, 6)}`;
      msgIds.push(msgId);
      const r = await dispatchRoom(
        participant,
        { ws, request: `req-watch-${i}`, message: { id: msgId, text: `fs.watch 自动重连消息 #${i}` }, snapshot: "" },
        { allowed: () => true, getCodex: () => fixture.api, scriptPath: join(ws, "exo-room.mjs") },
      );
      assert.equal(r.status, "等待原会话接入");
    }
    assert.equal(fixture.nativeWrites.length, 0);
    assert.equal(bridge.deliveries.length, 0);

    // Bridge comes online on disk -> fs.watch detects codex-bridge.json and flushes automatically
    await bridge.writeBridgeMeta(exoHome);

    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      if (
        bridge.deliveries.length === 6 &&
        events.some((e) => e.ev === "room.updated" && e.payload?.reason === "codex_reconnect_flush")
      ) {
        break;
      }
      await delay(30);
    }

    assert.equal(bridge.deliveries.length, 6, "fs.watch must automatically flush all 6 pending items over real TCP");
    assert.equal(fixture.nativeWrites.length, 0);
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, 0);
    assert.ok(
      events.some((e) => e.ev === "room.updated" && e.payload?.reason === "codex_reconnect_flush" && e.payload?.handedOff === 6),
      "fs.watch flush must emit room.updated with handedOff === 6",
    );

    const hookAfter = await liveSteer(
      { session_id: sid, hook_event_name: "PreToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: join(exoHome, "hook-watch"), exoHome, pollIntervalMs: 0 },
    );
    assert.deepEqual(hookAfter, {});
  } finally {
    watcher.dispose();
    await bridge.close();
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("Test 2 — High-Concurrency Race Torture (60 msgs + 6 parallel liveSteer Hooks + markConsumedByRoom + Reconnect Flush)", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-stress-t2-"));
  const ws = join(exoHome, "proj-race");
  const sid = randomUUID();
  const activeTurnId = `race-turn-${randomUUID().slice(0, 8)}`;
  const threads = new Map([
    [sid, { id: sid, cwd: ws, name: "codex-race", source: "vscode", updatedAt: 1700000000, status: { type: "active" } }],
  ]);

  // Small 3ms TCP RPC delay forces real interleaving between reconnect flush, parallel hooks, and room reads/replies.
  const bridge = await startMockCodexMuxBridge({
    threads,
    getThreadState: () => ({ statusType: "active", activeTurnId }),
    rpcDelayMs: 3,
  });
  const fixture = createRealTcpCodexFixture({ exoHome, ws, sid, threads });
  const participant = { hostId: "codex", id: "p-race", sid, canSend: true, nativeDir: ws, workspaceDir: ws };

  try {
    const TOTAL = 60;
    const items = [];
    for (let i = 0; i < TOTAL; i += 1) {
      const msgId = `room-race-${String(i).padStart(2, "0")}-${randomUUID().slice(0, 6)}`;
      const receipt = await dispatchRoom(
        participant,
        { ws, request: `req-race-${i}`, message: { id: msgId, text: `并发竞态消息 #${i}` }, snapshot: "" },
        { allowed: () => true, getCodex: () => fixture.api, scriptPath: join(ws, "exo-room.mjs") },
      );
      assert.equal(receipt.status, "等待原会话接入");
      items.push({ index: i, msgId, deliveryId: receipt.deliveryId });
    }

    assert.equal(fixture.nativeWrites.length, 0);
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, TOTAL);

    // Bring real TCP bridge online right before the thundering herd
    await bridge.writeBridgeMeta(exoHome);

    // Choose distinct subsets for room history reads (indices 25..34) and room replies (indices 35..44)
    // so they race live against 6 parallel hooks and reconnect flush!
    const roomReadSubset = items.slice(25, 35);
    const roomReplySubset = items.slice(35, 45);
    const allMsgIds = items.map((x) => x.msgId);

    const hookDataDir = join(exoHome, "hook-race");
    const hookPromises = Array.from({ length: 6 }, (_, idx) =>
      liveSteer(
        { session_id: sid, hook_event_name: idx % 2 === 0 ? "PreToolUse" : "PostToolUse" },
        { api: async () => ({ deliveries: [] }), dataDir: hookDataDir, exoHome, pollIntervalMs: 0 },
      ),
    );

    const roomReadPromise = (async () => {
      await delay(2);
      return markConsumedByRoom(exoHome, {
        sessionId: sid,
        deliveryIds: roomReadSubset.map((x) => x.deliveryId),
        eventIds: roomReadSubset.map((x) => x.msgId),
        roomId: ws,
        state: "claimed",
        by: "room:history",
      });
    })();

    const roomReplyPromise = (async () => {
      await delay(2);
      return markConsumedByRoom(exoHome, {
        sessionId: sid,
        deliveryIds: roomReplySubset.map((x) => x.deliveryId),
        eventIds: roomReplySubset.map((x) => x.msgId),
        roomId: ws,
        state: "replied",
        by: "room:reply",
      });
    })();

    const reconnectPromise = fixture.api.flushClaimableRoomDeliveries({ sessionId: sid });

    const [flushResult, roomReadRes, roomReplyRes, ...hookResults] = await Promise.all([
      reconnectPromise,
      roomReadPromise,
      roomReplyPromise,
      ...hookPromises,
    ]);

    assert.equal(fixture.nativeWrites.length, 0, "zero native queue writes under concurrency");
    assert.equal(flushResult.stillWaiting, 0, "no message should still be waiting after online flush");
    assert.equal(flushResult.unconfirmed, 0, "no message should be unconfirmed on healthy loopback bridge");

    // Count actual deliveries per channel for every single one of the 60 message IDs
    const deliveryToMsgId = new Map(items.map((x) => [x.deliveryId, x.msgId]));
    const directCounts = new Map(allMsgIds.map((id) => [id, 0]));
    for (const d of bridge.deliveries) {
      const hits = extractIndexedHitsFromText(d.text, "并发竞态消息", allMsgIds);
      assert.equal(hits.length, 1);
      assert.equal(deliveryToMsgId.get(d.clientUserMessageId), hits[0]);
      directCounts.set(hits[0], directCounts.get(hits[0]) + 1);
    }

    const hookCounts = new Map(allMsgIds.map((id) => [id, 0]));
    for (const hr of hookResults) {
      const ctx = hr?.hookSpecificOutput?.additionalContext || "";
      if (!ctx) continue;
      for (const id of extractIndexedHitsFromText(ctx, "并发竞态消息", allMsgIds)) {
        hookCounts.set(id, hookCounts.get(id) + 1);
      }
    }

    // Room read / room reply consumption (sole owner when neither direct nor hook claimed it first)
    const roomReadIds = new Set();
    const roomReplyIds = new Set();
    const ledger = JSON.parse(await readFile(claimLedgerPath(exoHome), "utf8"));
    for (const item of items) {
      const rec = ledger.entries[item.deliveryId];
      assert.ok(rec, `missing ledger record for ${item.deliveryId}`);
      if (rec.claimedBy === "room:history") roomReadIds.add(item.msgId);
      if (rec.claimedBy === "room:reply") roomReplyIds.add(item.msgId);
    }

    // Exact single-delivery invariant across all 60 messages:
    // 1. Direct TCP + Hook must be AT MOST 1 for every single message (zero double-pushes!)
    // 2. Across { directReconnect, hook, roomRead, roomReply }, EVERY message is owned by EXACTLY 1 channel!
    // 3. Zero silent losses (totalDeliveredOrConsumed === 60) and 0 remaining claimable!
    let totalDirect = 0;
    let totalHook = 0;
    let totalRoomRead = 0;
    let totalRoomReply = 0;

    for (const item of items) {
      const d = directCounts.get(item.msgId);
      const h = hookCounts.get(item.msgId);
      const r = roomReadIds.has(item.msgId) ? 1 : 0;
      const p = roomReplyIds.has(item.msgId) ? 1 : 0;

      assert.ok(d <= 1, `msg ${item.msgId} delivered ${d} times over directReconnect`);
      assert.ok(h <= 1, `msg ${item.msgId} delivered ${h} times via hooks`);
      assert.ok(d + h <= 1, `msg ${item.msgId} double-pushed (direct=${d}, hook=${h})`);
      assert.equal(
        d + h + r + p,
        1,
        `msg ${item.msgId} violated single-delivery invariant: direct=${d}, hook=${h}, roomRead=${r}, roomReply=${p}, ledger=${JSON.stringify(ledger.entries[item.deliveryId])}`,
      );

      totalDirect += d;
      totalHook += h;
      totalRoomRead += r;
      totalRoomReply += p;
    }

    const totalDeliveredOrConsumed = totalDirect + totalHook + totalRoomRead + totalRoomReply;
    assert.equal(totalDeliveredOrConsumed, TOTAL, "all 60 messages must be delivered or consumed with zero silent loss");
    assert.ok(totalDirect > 0, `expected directReconnect to deliver >0 messages, got ${totalDirect}`);
    assert.ok(totalHook > 0, `expected concurrent hooks to claim >0 messages, got ${totalHook}`);
    assert.ok(totalRoomRead > 0, `expected room history read to consume >0 messages, got ${totalRoomRead}`);
    assert.ok(totalRoomReply > 0, `expected room reply to consume >0 messages, got ${totalRoomReply}`);
    assert.ok(roomReadRes.updated > 0 && roomReplyRes.updated > 0);
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, 0, "zero messages left claimable");

    // Lockfile must be cleanly removed after the storm
    const lockPath = join(exoHome, "tape", "codex-handoff-claims.lock");
    assert.equal(existsSync(lockPath), false, "claim lockfile must not leak after concurrent storm");

    // Follow-up hook receives 0 duplicates
    const postHook = await liveSteer(
      { session_id: sid, hook_event_name: "PostToolUse" },
      { api: async () => ({ deliveries: [] }), dataDir: hookDataDir, exoHome, pollIntervalMs: 0 },
    );
    assert.deepEqual(postHook, {}, "post-storm hook must receive nothing");
  } finally {
    await bridge.close();
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("Test 3 — Multi-process Contention (4 concurrent forked Node workers hammering claimPendingForHook on 40 claimable items)", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-stress-t3-"));
  const sid = randomUUID();
  const TOTAL = 40;
  const WORKERS = 4;

  try {
    const candidates = [];
    for (let i = 0; i < TOTAL; i += 1) {
      const deliveryId = `SD-mp-${String(i).padStart(2, "0")}-${randomBytes(4).toString("hex")}`;
      const eventId = `room-mp-${i}`;
      const res = reserveClaim(exoHome, { deliveryId, sessionId: sid, roomId: "group-mp", eventId });
      assert.equal(res.reserved, true);
      transitionClaim(exoHome, deliveryId, { state: "claimable", sessionId: sid, reason: "offline" });
      candidates.push({ id: deliveryId, source: "codex-room-or-mobile", text: `跨进程竞争消息 #${i}`, claimableIfUnlisted: false });
    }
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, TOTAL);

    // Stage an ephemeral worker script inside the temp directory (never leaves files in the repo)
    const workerScriptPath = join(exoHome, "claim-hammer-worker.mjs");
    const workerCode = `
import { claimPendingForHook } from ${JSON.stringify(DELIVERY_CLAIM_URL)};

const exoHome = process.env.TEST_EXO_HOME;
const sessionId = process.env.TEST_SESSION_ID;
const workerId = process.env.TEST_WORKER_ID;
const candidates = JSON.parse(process.env.TEST_CANDIDATES);

process.on("message", (msg) => {
  if (!msg || msg.type !== "go") return;
  const claimed = [];
  const errors = [];
  let rounds = 0;
  while (rounds < 80) {
    rounds += 1;
    try {
      const res = claimPendingForHook(exoHome, {
        sessionId,
        candidates,
        claimer: "hook:mp-" + workerId,
        maxItems: 2,
        maxChars: 5000,
      });
      if (!res.delivered.length) break;
      for (const item of res.delivered) claimed.push(item.id);
    } catch (err) {
      errors.push({ code: err?.code || "", message: err?.message || String(err) });
      break;
    }
  }
  process.send({ type: "done", workerId, claimed, errors, rounds });
});

process.send({ type: "ready", workerId });
`;
    await writeFile(workerScriptPath, workerCode, "utf8");

    // Fork 4 workers and synchronize start via IPC barrier so all 4 hit the lock simultaneously
    const children = [];
    const readyPromises = [];
    const donePromises = [];

    for (let w = 0; w < WORKERS; w += 1) {
      const child = fork(workerScriptPath, [], {
        execArgv: [],
        env: {
          ...process.env,
          TEST_EXO_HOME: exoHome,
          TEST_SESSION_ID: sid,
          TEST_WORKER_ID: String(w),
          TEST_CANDIDATES: JSON.stringify(candidates),
        },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      children.push(child);

      let stderr = "";
      child.stderr?.on("data", (d) => { stderr += d.toString("utf8"); });

      readyPromises.push(new Promise((resolveReady, rejectReady) => {
        const onMsg = (m) => {
          if (m?.type === "ready") {
            child.off("message", onMsg);
            resolveReady();
          }
        };
        child.on("message", onMsg);
        child.once("error", rejectReady);
        child.once("exit", (code) => rejectReady(new Error(`worker ${w} exited before ready (code=${code}): ${stderr}`)));
      }));

      donePromises.push(new Promise((resolveDone, rejectDone) => {
        let result = null;
        child.on("message", (m) => {
          if (m?.type === "done") {
            result = m;
            child.disconnect();
          }
        });
        child.once("error", rejectDone);
        child.once("exit", (code) => {
          if (code !== 0 || !result) {
            return rejectDone(new Error(`worker ${w} failed (code=${code}): ${stderr}`));
          }
          resolveDone(result);
        });
      }));
    }

    await Promise.all(readyPromises);
    for (const child of children) {
      child.send({ type: "go" });
    }
    const results = await Promise.all(donePromises);

    const allErrors = results.flatMap((r) => r.errors.map((e) => ({ workerId: r.workerId, ...e })));
    assert.deepEqual(allErrors, [], `multi-process workers hit lock/FS errors: ${JSON.stringify(allErrors)}`);

    const claimCounts = new Map(candidates.map((c) => [c.id, []]));
    let totalClaimed = 0;
    for (const r of results) {
      for (const id of r.claimed) {
        totalClaimed += 1;
        assert.ok(claimCounts.has(id), `worker ${r.workerId} claimed unknown id ${id}`);
        claimCounts.get(id).push(r.workerId);
      }
    }

    const duplicates = [...claimCounts.entries()].filter(([, owners]) => owners.length > 1);
    const lost = [...claimCounts.entries()].filter(([, owners]) => owners.length === 0);

    assert.deepEqual(duplicates, [], `duplicate cross-process claims detected: ${JSON.stringify(duplicates)}`);
    assert.deepEqual(lost, [], `lost items under multi-process contention: ${JSON.stringify(lost)}`);
    assert.equal(totalClaimed, TOTAL, `expected exactly ${TOTAL} claims across ${WORKERS} workers`);

    // Verify ledger JSON integrity & clean lockfile cleanup
    const rawText = await readFile(claimLedgerPath(exoHome), "utf8");
    const parsed = JSON.parse(rawText);
    assert.equal(parsed.version, 1);
    for (const c of candidates) {
      assert.equal(parsed.entries[c.id]?.state, "claimed", `${c.id} must be persisted as claimed`);
      assert.match(parsed.entries[c.id]?.claimedBy || "", /^hook:mp-\d+$/);
    }
    assert.equal(listClaimableIds(exoHome, { sessionId: sid }).length, 0);
    assert.equal(existsSync(join(exoHome, "tape", "codex-handoff-claims.lock")), false, "lockfile must be removed");
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});
