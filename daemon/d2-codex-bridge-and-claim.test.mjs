// Dedicated package D2 verification tests:
// 1. Multi-instance bridge registry (17:10:32 incident fix), primary pointer protection,
//    dead-PID pruning, pendingExoRequests timeout cleanup, session routing, and 4-layer status.
// 2. Zero cross-session head-of-line blocking, watcher liveness probe + exponential backoff,
//    reserveClaim guard, and retryable `turn_changed` rollback.
// 3. `live-steer` two-phase lease commit (claiming -> stdout flush -> claimed),
//    `res.pointers` + `res.deliveries` compatibility, pre-connect local throttle & offline fast-exit.
// 4. `withClaimLock` multi-process mutual exclusion + stale-lock TOCTOU safety,
//    and `codex-return` default `direct_only` queue block.
import assert from "node:assert/strict";
import { fork, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { existsSync, writeFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  bridgeInstanceMetaPath,
  bridgeMetaPath,
  bridgeRegistryDir,
  createLineFramer,
  startCodexMuxBridge,
} from "../shells/codex/codex-mux-bridge.mjs";
import { getMuxBridgeStatus } from "../shells/codex/codex-mux-setup.mjs";
import {
  listClaimableIds,
  readClaimRecord,
  reserveClaim,
  transitionClaim,
  withClaimLock,
} from "../shells/codex/delivery-claim.mjs";
import { connectFast, isDirectMain, liveSteer } from "../shells/codex/hooks/live-steer.mjs";
import {
  codexLocal,
  deliverCodex,
  listCodexBridgeMetas,
  probeCodexBridgeMeta,
  selectHealthyCodexBridge,
} from "./codex-local-client.mjs";
import { createCodexMobile } from "./codex-mobile.mjs";
import {
  createCodexReconnectWatcher,
  mountCodexBackgroundReceiveRoutes,
} from "./codex-reconnect-watcher.mjs";
import { insertProjectCodex, queueCodex } from "./codex-return.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));
const DELIVERY_CLAIM_URL = pathToFileURL(join(REPO_ROOT, "shells", "codex", "delivery-claim.mjs")).href;
const LIVE_STEER_SCRIPT = join(REPO_ROOT, "shells", "codex", "hooks", "live-steer.mjs");

const FAKE_SERVER_JS = `
const knownThreads = new Set(JSON.parse(process.env.FAKE_THREADS || "[]"));
const hangMethods = new Set(JSON.parse(process.env.FAKE_HANG_METHODS || "[]"));
const serverTag = process.env.FAKE_TAG || "server";
let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let nl;
  while ((nl = buf.indexOf(0x0a)) !== -1) {
    const line = buf.subarray(0, nl).toString("utf8").trim();
    buf = buf.subarray(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    const { id, method, params = {} } = msg;
    if (method === "initialized") continue;
    if (hangMethods.has(method)) continue;
    if (method === "initialize") {
      process.stdout.write(JSON.stringify({ id, result: { tag: serverTag, pid: process.pid } }) + "\\n");
    } else if (method === "thread/read") {
      if (knownThreads.size === 0 || knownThreads.has(params.threadId)) {
        process.stdout.write(JSON.stringify({
          id,
          result: { thread: { id: params.threadId, canAcceptDirectInput: true, status: { type: "idle" }, tag: serverTag } },
        }) + "\\n");
      } else {
        process.stdout.write(JSON.stringify({ id, error: { code: -32004, message: "thread not found" } }) + "\\n");
      }
    } else if (method === "test/whoami") {
      process.stdout.write(JSON.stringify({ id, result: { tag: serverTag, pid: process.pid } }) + "\\n");
    } else {
      process.stdout.write(JSON.stringify({ id, result: { ok: true, tag: serverTag } }) + "\\n");
    }
  }
});
`;

async function spawnSecondaryBridgeWorker({ exoHome, fakeServerScript, bridgeScriptPath }) {
  const workerScript = join(exoHome, `secondary-bridge-${randomBytes(4).toString("hex")}.mjs`);
  const bridgeUrl = pathToFileURL(bridgeScriptPath).href;
  await writeFile(
    workerScript,
    `
import { PassThrough } from "node:stream";
import { startCodexMuxBridge } from ${JSON.stringify(bridgeUrl)};

const bridge = await startCodexMuxBridge({
  codexBin: process.execPath,
  argv: [${JSON.stringify(fakeServerScript)}],
  exoHome: ${JSON.stringify(exoHome)},
  env: { ...process.env, FAKE_TAG: "secondary-B" },
  hostInput: new PassThrough(),
  hostOutput: new PassThrough(),
  hostError: new PassThrough(),
  role: "secondary",
  kind: "ephemeral",
});
process.send({
  type: "ready",
  pid: process.pid,
  port: bridge.meta.port,
  token: bridge.meta.token,
  instanceMetaFile: bridge.instanceMetaFile,
});
process.on("message", async (m) => {
  if (m?.type === "stop") {
    await bridge.close();
    process.send({ type: "stopped" });
    process.exit(0);
  }
});
`,
    "utf8",
  );

  const child = fork(workerScript, [], { stdio: ["ignore", "pipe", "pipe", "ipc"] });
  let stderr = "";
  child.stderr?.on("data", (d) => { stderr += d.toString("utf8"); });

  const ready = await new Promise((resolve, reject) => {
    child.on("message", (m) => {
      if (m?.type === "ready") resolve(m);
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(new Error(`secondary bridge exited early (${code}): ${stderr}`)));
  });

  return {
    ...ready,
    async stop() {
      const done = new Promise((resolve) => child.once("exit", () => resolve()));
      child.send({ type: "stop" });
      await done;
    },
  };
}

test("D2-1：多实例桥实测（主桥 A 注册 -> 次级桥 B 启动并退出 -> A 的注册文件与主指针完好健康；A 退出时主指针切换到存活 B）", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-d2-multibridge-"));
  const fakeScript = join(exoHome, "fake-server.mjs");
  await writeFile(fakeScript, FAKE_SERVER_JS, "utf8");
  const bridgeScriptPath = join(REPO_ROOT, "shells", "codex", "codex-mux-bridge.mjs");
  const sidA = randomUUID();
  const sidB = randomUUID();

  // Seed a dead-PID stale file in codex-bridges/ to verify automatic pruning
  await mkdir(bridgeRegistryDir(exoHome), { recursive: true });
  const stalePath = bridgeInstanceMetaPath(exoHome, 999999);
  await writeFile(
    stalePath,
    JSON.stringify({
      version: 1,
      pid: 999999,
      host: "127.0.0.1",
      port: 65000,
      token: "a".repeat(64),
      startedAt: "2025-01-01T00:00:00.000Z",
    }),
    "utf8",
  );

  const bridgeA = await startCodexMuxBridge({
    codexBin: process.execPath,
    argv: [fakeScript],
    exoHome,
    env: { ...process.env, FAKE_TAG: "primary-A", FAKE_THREADS: JSON.stringify([sidA]) },
    hostInput: new PassThrough(),
    hostOutput: new PassThrough(),
    hostError: new PassThrough(),
    role: "primary",
    kind: "desktop",
    activeSessionIds: [sidA],
  });

  let workerB = null;
  try {
    // 1. Primary bridge A created both its own `bridge-<pidA>.json` and primary pointer `codex-bridge.json`
    assert.equal(existsSync(bridgeA.instanceMetaFile), true);
    assert.equal(existsSync(bridgeA.metaFile), true);
    const ptrBeforeB = JSON.parse(await readFile(bridgeA.metaFile, "utf8"));
    assert.equal(ptrBeforeB.pid, process.pid);
    assert.equal(ptrBeforeB.port, bridgeA.meta.port);

    // 2. Ephemeral secondary bridge B starts in a real separate process
    workerB = await spawnSecondaryBridgeWorker({ exoHome, fakeServerScript: fakeScript, bridgeScriptPath });
    assert.notEqual(workerB.pid, process.pid);
    assert.equal(existsSync(workerB.instanceMetaFile), true);

    // Primary pointer MUST still point to healthy primary bridge A (never overwritten by B!)
    const ptrDuringB = JSON.parse(await readFile(bridgeA.metaFile, "utf8"));
    assert.equal(ptrDuringB.pid, process.pid);
    assert.equal(ptrDuringB.port, bridgeA.meta.port);
    assert.equal(ptrDuringB.token, bridgeA.meta.token);

    // Scanning discovers both live bridges and prunes the dead-PID file
    const liveList = listCodexBridgeMetas(exoHome, { pruneStale: true });
    assert.equal(liveList.length, 2);
    assert.equal(existsSync(stalePath), false, "stale dead-PID registry file must be pruned");
    assert.equal(liveList[0].pid, process.pid, "primary bridge A must rank first");

    // 3. Secondary bridge B exits -> removes ONLY its own `bridge-<pidB>.json`, leaves A untouched!
    await workerB.stop();
    workerB = null;
    assert.equal(existsSync(bridgeInstanceMetaPath(exoHome, 999999)), false);
    assert.equal(existsSync(bridgeA.instanceMetaFile), true, "A instance file must survive B exit");
    assert.equal(existsSync(bridgeA.metaFile), true, "primary codex-bridge.json must survive B exit");

    const ptrAfterB = JSON.parse(await readFile(bridgeA.metaFile, "utf8"));
    assert.equal(ptrAfterB.pid, process.pid);
    assert.equal(ptrAfterB.port, bridgeA.meta.port);
    assert.equal(ptrAfterB.token, bridgeA.meta.token);

    // Real TCP + auth + JSON-RPC probe confirms A is healthy and serving
    const probe = await probeCodexBridgeMeta(ptrAfterB);
    assert.equal(probe.ok, true);
    const { selected } = await selectHealthyCodexBridge(exoHome);
    assert.equal(selected?.pid, process.pid);
    assert.equal(selected?.port, bridgeA.meta.port);

    const rpcAns = await codexLocal(
      process.execPath,
      async (rpc, ctx) => {
        assert.equal(ctx.transport, "mux");
        return rpc("test/whoami", {});
      },
      { exoHome, spawnChild: () => { throw Error("must_not_spawn"); } },
    );
    assert.equal(rpcAns.tag, "primary-A");

    // 4. Verify 4-layer status separation in getMuxBridgeStatus & HTTP endpoint
    const mockEnv = new Map([["CODEX_CLI_PATH", join(exoHome, "bin", "exo-codex-bridge.exe")]]);
    await mkdir(join(exoHome, "bin"), { recursive: true });
    await writeFile(join(exoHome, "bin", "exo-codex-bridge.exe"), "stub", "utf8");

    const statusReachable = await getMuxBridgeStatus({
      exoHome,
      env: { ...process.env, EXO_REAL_CODEX_BIN: process.execPath },
      readUserEnv: (k) => mockEnv.get(k) ?? null,
      sessionId: sidA,
    });
    assert.equal(statusReachable.configured, true);
    assert.equal(statusReachable.bridgeOnline, true);
    assert.equal(statusReachable.targetReachable, true);
    assert.equal(statusReachable.deliveryState, "idle");
    assert.deepEqual(statusReachable.layers, {
      configured: true,
      bridgeOnline: true,
      targetReachable: true,
      deliveryState: "idle",
    });

    const statusUnreachableTarget = await getMuxBridgeStatus({
      exoHome,
      env: { ...process.env, EXO_REAL_CODEX_BIN: process.execPath },
      readUserEnv: (k) => mockEnv.get(k) ?? null,
      sessionId: sidB,
    });
    assert.equal(statusUnreachableTarget.configured, true);
    assert.equal(statusUnreachableTarget.bridgeOnline, true);
    assert.equal(statusUnreachableTarget.targetReachable, false);

    // 5. Verify primary pointer failover when primary A closes while another healthy bridge B is alive
    workerB = await spawnSecondaryBridgeWorker({ exoHome, fakeServerScript: fakeScript, bridgeScriptPath });
    await bridgeA.close();
    assert.equal(existsSync(bridgeA.instanceMetaFile), false);
    assert.equal(existsSync(bridgeMetaPath(exoHome)), true, "primary pointer should promote to surviving healthy bridge B");
    const promotedPtr = JSON.parse(await readFile(bridgeMetaPath(exoHome), "utf8"));
    assert.equal(promotedPtr.pid, workerB.pid);
    assert.equal(promotedPtr.port, workerB.port);
  } finally {
    if (workerB) await workerB.stop();
    await bridgeA.close();
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("D2-1B：pendingExoRequests 超时清理防内存泄漏且迟到回包不泄露给 Desktop", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-d2-req-timeout-"));
  const fakeScript = join(exoHome, "fake-hang.mjs");
  await writeFile(fakeScript, FAKE_SERVER_JS, "utf8");

  const hostInput = new PassThrough();
  const hostOutput = new PassThrough();
  const desktopLines = [];
  const desktopFramer = createLineFramer((b) => desktopLines.push(JSON.parse(b.toString("utf8"))));
  hostOutput.on("data", (c) => desktopFramer.push(c));

  const bridge = await startCodexMuxBridge({
    codexBin: process.execPath,
    argv: [fakeScript],
    exoHome,
    env: { ...process.env, FAKE_HANG_METHODS: JSON.stringify(["test/hang"]) },
    hostInput,
    hostOutput,
    hostError: new PassThrough(),
    exoRequestTimeoutMs: 120,
  });

  try {
    const socket = createConnection({ host: "127.0.0.1", port: bridge.meta.port });
    const frames = [];
    const framer = createLineFramer((b) => frames.push(JSON.parse(b.toString("utf8"))));
    socket.on("data", (c) => framer.push(c));
    await new Promise((r) => socket.once("connect", r));
    socket.write(`${JSON.stringify({ type: "auth", token: bridge.meta.token })}\n`);
    await new Promise((r) => setTimeout(r, 30));

    // Send a request that never receives a response from child
    socket.write(`${JSON.stringify({ id: 77, method: "test/hang", params: {} })}\n`);
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(bridge.getPendingExoRequestCount(), 1);

    // Wait past exoRequestTimeoutMs (120ms) -> cleared automatically and client receives timeout error
    await new Promise((r) => setTimeout(r, 180));
    assert.equal(bridge.getPendingExoRequestCount(), 0, "timed-out pendingExoRequests entry must be cleaned up");
    const errFrame = frames.find((f) => f.id === 77 && f.error);
    assert.ok(errFrame, "client must receive exo_request_timeout JSON-RPC error");
    assert.equal(errFrame.error.message, "exo_request_timeout");
    assert.equal(desktopLines.length, 0, "no exo error may leak to Desktop stdout");
    socket.destroy();
  } finally {
    await bridge.close();
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("D2-2：跨会话无队头阻塞（会话 A 持续 waiting_host 时同轮会话 B 正常投递）+ watcher 轻量探活与指数退避 + turn_changed 安全回退重排", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-d2-no-hol-"));
  const ws = join(exoHome, "proj");
  const sidA = randomUUID();
  const sidB = randomUUID();
  const file = join(exoHome, "fake-codex.exe");
  const threads = [
    { id: sidA, cwd: ws, name: "sess-A", source: "vscode", updatedAt: 1700000000, status: { type: "active" } },
    { id: sidB, cwd: ws, name: "sess-B", source: "vscode", updatedAt: 1700000000, status: { type: "active" } },
  ];

  let sessionAMode = "waiting_host"; // waiting_host -> turn_changed -> ok
  let sessionBMode = "waiting_host";
  const deliveredCalls = [];

  const api = createCodexMobile({
    exoHome,
    file,
    allowed: (d) => d === ws,
    call: async (_bin, run) => run(async (method) => {
      if (method === "thread/list") return { data: threads };
      throw Error(`unexpected ${method}`);
    }),
    deliver: async (_bin, params) => {
      deliveredCalls.push({ sid: params.sessionId, text: params.text });
      if (params.sessionId === sidA) {
        if (sessionAMode === "waiting_host") {
          return { state: "waiting_host", reason: "thread_not_ready" };
        }
        if (sessionAMode === "turn_changed") {
          return {
            state: "unknown",
            reason: "turn_changed",
            expectedTurnId: "turn-old",
            activeTurnId: "turn-new",
            clientUserMessageId: params.clientUserMessageId,
          };
        }
        return { state: "inserted", reason: "mux_turn_steer", turnId: "turn-A-ok" };
      }
      if (params.sessionId === sidB) {
        if (sessionBMode === "waiting_host") {
          return { state: "waiting_host", reason: "thread_not_ready" };
        }
        return { state: "inserted", reason: "mux_turn_steer", turnId: "turn-B-ok" };
      }
      return { state: "waiting_host", reason: "unknown_sid" };
    },
    read: async () => ({ state: "pending", reason: "prompt_not_seen" }),
  });

  try {
    // Seed 2 pending items for A (FIFO) and 2 pending items for B
    const a1 = await api.deliverCodexRoom({ deviceId: "room:a", sessionId: sidA, workspaceDir: ws, requestId: "r-a1", text: "A-1", roomId: ws, roomMessageId: "m-a1", timeoutMs: 0 });
    const a2 = await api.deliverCodexRoom({ deviceId: "room:a", sessionId: sidA, workspaceDir: ws, requestId: "r-a2", text: "A-2", roomId: ws, roomMessageId: "m-a2", timeoutMs: 0 });
    const b1 = await api.deliverCodexRoom({ deviceId: "room:b", sessionId: sidB, workspaceDir: ws, requestId: "r-b1", text: "B-1", roomId: ws, roomMessageId: "m-b1", timeoutMs: 0 });
    const b2 = await api.deliverCodexRoom({ deviceId: "room:b", sessionId: sidB, workspaceDir: ws, requestId: "r-b2", text: "B-2", roomId: ws, roomMessageId: "m-b2", timeoutMs: 0 });
    assert.equal(a1.deliveryStatus, "waiting_host");
    assert.equal(a2.deliveryStatus, "waiting_host");
    assert.equal(b1.deliveryStatus, "waiting_host");
    assert.equal(b2.deliveryStatus, "waiting_host");

    // Now B becomes reachable while A stays waiting_host -> same flush pass MUST deliver B-1 & B-2!
    sessionBMode = "ok";
    deliveredCalls.length = 0;
    const flush1 = await api.flushClaimableRoomDeliveries();
    assert.equal(flush1.handedOff, 2, "session B's 2 items must succeed even when session A is waiting_host");
    assert.equal(flush1.stillWaiting, 1, "only A-1 should be attempted for session A; A-2 skipped in-order");
    assert.equal(flush1.bridgeOffline, false);
    assert.deepEqual(flush1.waitingSessionIds, [sidA]);
    assert.deepEqual(flush1.handedOffSessionIds, [sidB]);
    assert.equal(deliveredCalls.filter((c) => c.sid === sidA).length, 1, "A-2 must NOT overtake A-1");
    assert.equal(deliveredCalls.filter((c) => c.sid === sidB).length, 2);
    assert.equal(readClaimRecord(exoHome, b1.deliveryId)?.state, "handed_off");
    assert.equal(readClaimRecord(exoHome, b2.deliveryId)?.state, "handed_off");
    assert.equal(readClaimRecord(exoHome, a1.deliveryId)?.state, "claimable");
    assert.equal(readClaimRecord(exoHome, a2.deliveryId)?.state, "claimable");

    // Explicit `turn_changed` rejection rolls back cleanly to `claimable` (NEVER locked in `unconfirmed`)
    sessionAMode = "turn_changed";
    const flushTurnChange = await api.flushClaimableRoomDeliveries({ sessionId: sidA });
    assert.equal(flushTurnChange.unconfirmed, 0, "explicit turn_changed must not lock in unconfirmed");
    assert.equal(flushTurnChange.stillWaiting, 1);
    assert.equal(readClaimRecord(exoHome, a1.deliveryId)?.state, "claimable");

    // Verify reconnect watcher: liveness probe blocks offline claim + exponential backoff prevents 150ms loop
    let fakeNow = 10_000;
    let probeResult = false;
    let flushCount = 0;
    const watcher = createCodexReconnectWatcher({
      exoHome,
      codexMobile: {
        flushClaimableRoomDeliveries: async () => {
          flushCount += 1;
          return {
            attempted: 1,
            handedOff: 0,
            stillWaiting: 1,
            unconfirmed: 0,
            waitingSessionIds: [sidA],
            handedOffSessionIds: [],
            bridgeOffline: false,
          };
        },
      },
      readMeta: () => ({ pid: process.pid, port: 43210, startedAt: "2026-12-28T10:00:00.000Z" }),
      probeBridge: async () => probeResult,
      backoffStepsMs: [1000, 2000, 4000, 8000, 15000],
      nowFn: () => fakeNow,
      pollIntervalMs: 0,
      enableWatch: false,
    });
    try {
      // Probe offline -> ZERO flush attempts
      const offRes = await watcher.checkAndFlush("poll");
      assert.equal(offRes.bridgeOnline, false);
      assert.equal(flushCount, 0);

      // Probe comes online -> first attempt runs and fails -> backs off 1000ms
      probeResult = true;
      const fail1 = await watcher.checkAndFlush("poll");
      assert.equal(flushCount, 1);
      assert.equal(fail1.backoffMs, 1000);

      // 150ms later -> strictly backed off (zero self-excitation loop!)
      fakeNow += 150;
      const blocked = await watcher.checkAndFlush("rescan_after_flush");
      assert.equal(blocked.backedOff, true);
      assert.equal(flushCount, 1);

      // Past 1000ms -> second attempt fails -> backs off 2000ms
      fakeNow += 1000;
      const fail2 = await watcher.checkAndFlush("poll");
      assert.equal(flushCount, 2);
      assert.equal(fail2.backoffMs, 2000);

      // Past 2000ms -> third attempt fails -> backs off 4000ms
      fakeNow += 2000;
      const fail3 = await watcher.checkAndFlush("poll");
      assert.equal(flushCount, 3);
      assert.equal(fail3.backoffMs, 4000);
    } finally {
      watcher.dispose();
    }

    // Finally session A recovers and drains both A-1 and A-2 cleanly in FIFO order
    sessionAMode = "ok";
    const flushOk = await api.flushClaimableRoomDeliveries({ sessionId: sidA });
    assert.equal(flushOk.handedOff, 2);
    assert.equal(readClaimRecord(exoHome, a1.deliveryId)?.state, "handed_off");
    assert.equal(readClaimRecord(exoHome, a2.deliveryId)?.state, "handed_off");
    assert.deepEqual(listClaimableIds(exoHome), []);

    // Verify reserveClaim guard: if another process already claimed the stable (roomId, eventId, sessionId),
    // sendCodexMobile/deliverCodexRoom MUST NOT push a second copy!
    const preClaimedDid = `SD-preclaimed-${randomBytes(3).toString("hex")}`;
    const rPre = reserveClaim(exoHome, {
      deliveryId: preClaimedDid,
      sessionId: sidB,
      roomId: ws,
      eventId: "m-preclaimed-evt",
    });
    assert.equal(rPre.reserved, true);
    const callsBeforeDup = deliveredCalls.length;
    const dupRes = await api.deliverCodexRoom({
      deviceId: "room:b",
      sessionId: sidB,
      workspaceDir: ws,
      requestId: "r-dup-new-key",
      text: "重复投递测试",
      roomId: ws,
      roomMessageId: "m-preclaimed-evt",
      timeoutMs: 0,
    });
    assert.equal(dupRes.ok, false);
    assert.equal(dupRes.reason, "duplicate_delivery_claimed");
    assert.equal(deliveredCalls.length, callsBeforeDup, "must NEVER push when reserveClaim returns reserved=false");
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});

test("D2-3：live-steer 仅在输出 flush 成功后提交 claimed（输出前中止留 claiming 可回收）、兼容 res.pointers/deliveries、节流零 connect 与离线零卡顿", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-d2-livesteer-"));
  const exoHome = join(root, "exo");
  const dataDir = join(root, "plugin-data");
  const sid = randomUUID();
  const baseNow = 1_700_000_000_000;

  try {
    await mkdir(join(exoHome, "tape"), { recursive: true });
    await writeFile(
      join(exoHome, "tape", "mobile-codex-receipts.json"),
      JSON.stringify({
        version: 2,
        rows: [
          {
            id: "SD-abort-001",
            sid,
            prompt: "【外骨骼群消息 SD-abort-001】\n输出前崩溃不可永久吞信",
            at: new Date(baseNow - 2000).toISOString(),
            outcome: "waiting_host",
          },
        ],
      }),
      "utf8",
    );

    // 1. Simulate crash/abort BEFORE stdout flush completes -> record stays `claiming` (NOT `claimed`)
    await assert.rejects(
      liveSteer(
        { hook_event_name: "PreToolUse", session_id: sid },
        {
          api: async () => ({ ok: true, pointers: [] }),
          dataDir,
          exoHome,
          nowMs: baseNow,
          pollIntervalMs: 4000,
          writeOutput: async () => {
            // During writeOutput, ledger MUST still be `claiming`, NEVER `claimed`!
            assert.equal(readClaimRecord(exoHome, "SD-abort-001")?.state, "claiming");
            throw new Error("simulated_process_abort_before_flush");
          },
        },
      ),
      /simulated_process_abort_before_flush/,
    );
    assert.equal(readClaimRecord(exoHome, "SD-abort-001")?.state, "claiming", "aborted write must NOT commit claimed");

    // 2. After stale claiming TTL expires, next callback reclaims it, flushes stdout, AND commits `claimed`
    const flushedPayloads = [];
    const pointerApiCalls = [];
    const apiWithPointers = async (path) => {
      pointerApiCalls.push(path);
      if (path.includes("deliveryId=SD-ptr-002")) {
        return {
          ok: true,
          delivery: {
            deliveryId: "SD-ptr-002",
            targetSessionId: sid,
            fromHost: "antigravity",
            title: "Pointer 正文",
            message: "从 res.pointers 拉取到的完整正文",
            deliveryStatus: "waiting_host",
            createdAt: new Date(baseNow + 60_000).toISOString(),
          },
        };
      }
      return {
        ok: true,
        pointers: [
          {
            deliveryId: "SD-ptr-002",
            fromHost: "antigravity",
            targetSessionId: sid,
            deliveryStatus: "waiting_host",
            ackStatus: "unacked",
            summary: "指针摘要",
            updatedAt: new Date(baseNow + 60_000).toISOString(),
          },
        ],
        deliveries: [
          {
            deliveryId: "SD-deliv-003",
            fromHost: "dsh",
            targetSessionId: sid,
            message: "从 res.deliveries 兼容读取的正文",
            createdAt: new Date(baseNow + 60_500).toISOString(),
          },
        ],
      };
    };

    const afterTtl = baseNow + 65_000;
    const out2 = await liveSteer(
      { hook_event_name: "PostToolUse", session_id: sid },
      {
        api: apiWithPointers,
        dataDir,
        exoHome,
        nowMs: afterTtl,
        pollIntervalMs: 4000,
        writeOutput: async (payload) => {
          // Verify state is STILL `claiming` before flush finishes
          assert.equal(readClaimRecord(exoHome, "SD-abort-001")?.state, "claiming");
          assert.equal(readClaimRecord(exoHome, "SD-ptr-002")?.state, "claiming");
          assert.equal(readClaimRecord(exoHome, "SD-deliv-003")?.state, "claiming");
          flushedPayloads.push(payload);
          return true;
        },
      },
    );
    const ctx2 = out2?.hookSpecificOutput?.additionalContext || "";
    assert.equal(flushedPayloads.length, 1);
    assert.match(ctx2, /输出前崩溃不可永久吞信/);
    assert.doesNotMatch(ctx2, /SD-abort-001|SD-ptr-002/);
    assert.match(ctx2, /从 res\.pointers 拉取到的完整正文/);
    assert.doesNotMatch(ctx2, /SD-deliv-003/);
    assert.match(ctx2, /从 res\.deliveries 兼容读取的正文/);

    // Only AFTER writeOutput flushed are all 3 committed to `claimed`
    assert.equal(readClaimRecord(exoHome, "SD-abort-001")?.state, "claimed");
    assert.equal(readClaimRecord(exoHome, "SD-ptr-002")?.state, "claimed");
    assert.equal(readClaimRecord(exoHome, "SD-deliv-003")?.state, "claimed");

    // 3. Within throttle window -> connectApi MUST NOT be called (zero connect stall!)
    let connectCalls = 0;
    const throttled = await liveSteer(
      { hook_event_name: "PreToolUse", session_id: sid },
      {
        connectApi: async () => {
          connectCalls += 1;
          return apiWithPointers;
        },
        dataDir,
        exoHome,
        nowMs: afterTtl + 1000,
        pollIntervalMs: 4000,
      },
    );
    assert.deepEqual(throttled, {});
    assert.equal(connectCalls, 0, "connectApi must never be called inside throttle window");

    // 4. Offline fast exit: missing runtime.json returns null in <50ms without calling connectFn
    const t0 = Date.now();
    let innerConnectCalled = 0;
    const offlineApi = await connectFast({
      exoHome,
      connectFn: async () => {
        innerConnectCalled += 1;
        return () => {};
      },
    });
    const elapsed = Date.now() - t0;
    assert.equal(offlineApi, null);
    assert.equal(innerConnectCalled, 0);
    assert.ok(elapsed < 100, `offline connectFast must be near-instant, took ${elapsed}ms`);

    // 5. Node 20/22 compatible entrypoint detection + real CLI subprocess execution
    assert.equal(isDirectMain(pathToFileURL(LIVE_STEER_SCRIPT).href, LIVE_STEER_SCRIPT), true);
    assert.equal(isDirectMain(pathToFileURL(LIVE_STEER_SCRIPT).href, join(root, "other.mjs")), false);

    // Seed one new waiting item and invoke live-steer.mjs as a real CLI child process
    const sidCli = randomUUID();
    await writeFile(
      join(exoHome, "tape", "mobile-codex-receipts.json"),
      JSON.stringify({
        version: 2,
        rows: [
          {
            id: "SD-cli-flush-01",
            sid: sidCli,
            prompt: "【外骨骼群消息 SD-cli-flush-01】\nCLI 实跑写入确认",
            at: new Date().toISOString(),
            outcome: "waiting_host",
          },
        ],
      }),
      "utf8",
    );
    const cliOut = await new Promise((resolveCli, rejectCli) => {
      const child = spawn(process.execPath, [LIVE_STEER_SCRIPT], {
        env: { ...process.env, EXOSKELETON_HOME: exoHome, PLUGIN_DATA: dataDir },
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
      });
      let stdout = "";
      let stderr = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (d) => { stdout += d; });
      child.stderr.on("data", (d) => { stderr += d; });
      child.once("error", rejectCli);
      child.once("close", (code) => resolveCli({ code, stdout, stderr }));
      child.stdin.end(JSON.stringify({ hook_event_name: "PreToolUse", session_id: sidCli }));
    });
    assert.equal(cliOut.code, 0, cliOut.stderr);
    const parsedCli = JSON.parse(cliOut.stdout.trim());
    assert.match(parsedCli?.hookSpecificOutput?.additionalContext || "", /CLI 实跑写入确认/);
    assert.equal(readClaimRecord(exoHome, "SD-cli-flush-01")?.state, "claimed");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("D2-4：withClaimLock 跨进程并发互斥 + 过时锁无 TOCTOU 误删 + codex-return 默认禁止旁路写原生 queue", async () => {
  const exoHome = await mkdtemp(join(tmpdir(), "exo-d2-lock-return-"));
  const counterFile = join(exoHome, "counter.txt");
  const lockPath = join(exoHome, "tape", "codex-handoff-claims.lock");

  try {
    // 1. Multi-process mutual exclusion hammer on withClaimLock (4 workers x 20 increments = exact 80)
    await writeFile(counterFile, "0", "utf8");
    const workerPath = join(exoHome, "lock-worker.mjs");
    await writeFile(
      workerPath,
      `
import { readFileSync, writeFileSync } from "node:fs";
import { withClaimLock } from ${JSON.stringify(DELIVERY_CLAIM_URL)};

const exoHome = process.env.LOCK_EXO_HOME;
const counterFile = process.env.LOCK_COUNTER_FILE;
const rounds = Number(process.env.LOCK_ROUNDS || 20);

process.on("message", (m) => {
  if (m?.type !== "go") return;
  for (let i = 0; i < rounds; i++) {
    withClaimLock(exoHome, () => {
      const cur = Number(readFileSync(counterFile, "utf8").trim() || "0");
      writeFileSync(counterFile, String(cur + 1), "utf8");
    }, { waitLimitMs: 8000 });
  }
  process.send({ type: "done" });
  process.exit(0);
});
process.send({ type: "ready" });
`,
      "utf8",
    );

    const WORKERS = 4;
    const ROUNDS = 20;
    const children = [];
    const readyList = [];
    const doneList = [];
    for (let i = 0; i < WORKERS; i++) {
      const c = fork(workerPath, [], {
        env: { ...process.env, LOCK_EXO_HOME: exoHome, LOCK_COUNTER_FILE: counterFile, LOCK_ROUNDS: String(ROUNDS) },
        stdio: ["ignore", "pipe", "pipe", "ipc"],
      });
      children.push(c);
      readyList.push(new Promise((res, rej) => {
        c.on("message", (m) => { if (m?.type === "ready") res(); });
        c.once("error", rej);
      }));
      doneList.push(new Promise((res, rej) => {
        c.once("exit", (code) => (code === 0 ? res() : rej(new Error(`lock worker exited ${code}`))));
      }));
    }
    await Promise.all(readyList);
    for (const c of children) c.send({ type: "go" });
    await Promise.all(doneList);

    const finalCount = Number((await readFile(counterFile, "utf8")).trim());
    assert.equal(finalCount, WORKERS * ROUNDS, "withClaimLock must guarantee exact mutual exclusion with zero lost updates");
    assert.equal(existsSync(lockPath), false, "lock file must be cleanly removed after all workers finish");

    // 2. Stale dead-PID lock is reclaimed cleanly, AND an old holder NEVER deletes another holder's newer lock
    await mkdir(join(exoHome, "tape"), { recursive: true });
    await writeFile(lockPath, JSON.stringify({ pid: 999998, token: "dead-owner", at: Date.now() - 20_000 }), "utf8");
    const oldTime = new Date(Date.now() - 20_000);
    await utimes(lockPath, oldTime, oldTime);

    let enteredAfterReclaim = false;
    withClaimLock(exoHome, () => {
      enteredAfterReclaim = true;
      // Simulate lock being replaced by another live holder while we are inside critical section
      writeFileSync(lockPath, JSON.stringify({ pid: process.pid, token: "newer-other-owner", at: Date.now() }));
    });
    assert.equal(enteredAfterReclaim, true);
    assert.equal(existsSync(lockPath), true, "releasing old holder MUST NOT unlink a newer owner's lock");
    const survivingLock = JSON.parse(await readFile(lockPath, "utf8"));
    assert.equal(survivingLock.token, "newer-other-owner");
    await rm(lockPath, { force: true });

    // 3. `codex-return.mjs` defaults to `direct_only`: zero native `codex queue` spawns!
    const fakeCodexBin = join(exoHome, "fake-codex.exe");
    const sample = {
      deliveryId: "SD-ret001-abcd",
      targetSessionId: randomUUID(),
      targetHostId: "codex",
      fromHost: "antigravity",
      fromSessionId: randomUUID(),
      projectDispatch: true,
      workspaceDir: join(exoHome, "ws"),
      message: "测试默认禁止原生排队",
    };

    let spawnCount = 0;
    const trackingSpawn = () => {
      spawnCount += 1;
      const p = new EventEmitter();
      p.kill = () => {};
      p.stdout = new EventEmitter();
      p.stderr = new EventEmitter();
      queueMicrotask(() => {
        p.emit("spawn");
        p.emit("close", 0, null);
      });
      return p;
    };

    // Default `queueCodex` blocks native queue write without spawning
    const blockedQueue = await queueCodex(fakeCodexBin, sample, trackingSpawn, 100);
    assert.deepEqual(blockedQueue, { state: "waiting_host", reason: "direct_only_queue_blocked" });
    assert.equal(spawnCount, 0, "default queueCodex must NEVER spawn native codex queue");

    // Default `insertProjectCodex` uses `mode: "direct"` and never drops to `codex queue` when offline
    let seenMode = "";
    const directRes = await insertProjectCodex(
      fakeCodexBin,
      sample,
      (bin, params) => {
        seenMode = params.mode;
        return deliverCodex(bin, params, {
          exoHome,
          call: async () => { throw Error("ECONNREFUSED"); },
          spawnChild: trackingSpawn,
        });
      },
    );
    assert.equal(seenMode, "direct", "insertProjectCodex must default to direct_only mode");
    assert.equal(directRes.state, "waiting_host");
    assert.equal(spawnCount, 0, "default insertProjectCodex must NEVER fall back to native codex queue");

    // Explicit legacy switch allows opt-in old queue path
    const legacyQueue = await queueCodex(fakeCodexBin, sample, trackingSpawn, 100, { allowLegacyQueue: true });
    assert.deepEqual(legacyQueue, { state: "queued", reason: "queue_exit_0" });
    assert.equal(spawnCount, 1);

    // 4. Verify HTTP `/api/exoskeleton/codex/background-receive` returns explicit 4-layer fields
    let handler = null;
    const routes = mountCodexBackgroundReceiveRoutes(
      { register: (def) => { handler = def.handler; return () => {}; } },
      {
        exoHome,
        codexMobile: null,
        watcher: null,
        checkLocalAccess: () => ({ ok: true }),
        readJsonBody: async () => ({}),
        sendJson: (_res, status, payload) => ({ status, payload }),
      },
    );
    try {
      const resp = await handler({ method: "GET", url: "/api/exoskeleton/codex/background-receive" }, {});
      assert.equal(resp.status, 200);
      assert.equal(typeof resp.payload.configured, "boolean");
      assert.equal(typeof resp.payload.bridgeOnline, "boolean");
      assert.ok("targetReachable" in resp.payload);
      assert.equal(typeof resp.payload.deliveryState, "string");
      assert.ok(resp.payload.layers && typeof resp.payload.layers === "object");
    } finally {
      routes.dispose();
    }
  } finally {
    await rm(exoHome, { recursive: true, force: true });
  }
});
