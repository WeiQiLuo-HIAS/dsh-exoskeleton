// Strictly in-process and isolated. Never touches host Codex registry or live Desktop.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  codexLocal,
  deliverCodex,
  interruptCodexTurn,
  pauseCodexGoal,
  subscribeCodexMuxEvents,
} from "./codex-local-client.mjs";
import { insertProjectCodex } from "./codex-return.mjs";
import { projectKey } from "../shells/codex/runtime.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const file = join(tmpdir(), "synthetic-client-never-launch");
const row = {
  fromHost: "antigravity",
  fromSessionId: randomUUID(),
  targetHostId: "codex",
  targetSessionId: randomUUID(),
  projectDispatch: true,
  workspaceDir: join(tmpdir(), "模拟项目"),
  deliveryId: "SD-example1-1234",
  message: "机密正文",
};

function makeRpcRejected(message, code = -32600) {
  return Object.assign(Error("rpc_rejected"), { code, rpcMessage: message });
}

function environment(change = {}) {
  const commands = [], requests = [], deepLinks = [];
  let killed = 0;
  let steerAttempts = 0;

  const call = async (target, run, options) => {
    if (target !== null) assert.equal(target, file);
    assert.equal(options.live, true);
    if (change.callError) throw Error(change.callError);
    const transport = change.transport || "proxy";
    return run(async (method, args) => {
      requests.push({ method, args });
      if (method === "thread/read") {
        return { thread: { id: row.targetSessionId, status: { type: change.state || "active" }, ...change.thread } };
      }
      if (method === "thread/turns/list") {
        return { data: change.turns !== undefined ? change.turns : [{ status: "inProgress", id: "active-turn" }] };
      }
      if (method === "turn/steer") {
        steerAttempts += 1;
        if (change.steerMismatchThenMatch && steerAttempts === 1) {
          throw makeRpcRejected(`expected active turn id ${args.expectedTurnId} but found ${change.steerMismatchThenMatch}`);
        }
        if (change.error) throw Error(change.error);
        if (change.steerError) throw change.steerError;
        return { turnId: change.turnId || args.expectedTurnId || "active-turn" };
      }
      if (method === "thread/resume") {
        if (change.allowLiveResume) return { thread: { id: row.targetSessionId } };
        throw Error("rpc_rejected");
      }
      if (method === "turn/start") {
        if (change.startError) throw Error(change.startError);
        return change.startResult !== undefined ? change.startResult : { turn: { id: "started-turn" } };
      }
      if (method === "turn/interrupt") {
        if (change.interruptError) throw change.interruptError;
        return { status: "interrupted", turnId: args.turnId };
      }
      if (method === "thread/goal/set") {
        if (change.goalError) throw change.goalError;
        return { ok: true, status: args.status };
      }
      throw Error(`unexpected command: ${method}`);
    }, { transport });
  };

  const spawnChild = (bin, args, options) => {
    commands.push({ bin, args, options });
    const child = new EventEmitter();
    child.kill = () => ++killed;
    for (const side of ["stdout", "stderr"]) {
      child[side] = new EventEmitter();
      child[side].setEncoding = () => {};
    }
    queueMicrotask(() => {
      child.emit("spawn");
      for (const s of change.warnings || []) child.stderr.emit("data", s);
      if (!change.hang) child.emit("close", change.code || 0);
    });
    return child;
  };

  const openDeepLink = async (url) => {
    deepLinks.push(url);
    if (change.deepLinkFail) return { ok: false };
    return { ok: true };
  };

  const deliver = (bin, params) => deliverCodex(bin, params, {
    call,
    spawnChild,
    queueTimeout: 30,
    openDeepLink: change.useRawDeepLink ? undefined : openDeepLink,
    platform: change.platform || "win32",
  });

  return {
    commands,
    requests,
    deepLinks,
    deliver,
    call,
    killed: () => killed,
    send: (letter = row, opts = {}) => insertProjectCodex(file, letter, deliver, opts),
  };
}

test("Tier 1/2：原会话活跃时直调 turn/steer，精确回执 turnId；遇 expected active turn id 竞态禁止盲目重投并诚实报 turn_changed", async () => {
  for (const transport of ["mux", "proxy"]) {
    const expectedReason = transport === "mux" ? "mux_turn_steer" : "turn_steer";
    for (const d of [row, { ...row, fromHost: "codex" }, { ...row, projectDispatch: false, replyTo: "SD-example2-5678" }]) {
      const c = environment({ transport });
      assert.deepEqual(await c.send(d), { state: "inserted", reason: expectedReason, turnId: "active-turn" });
      assert.deepEqual(c.requests.map((x) => x.method), ["thread/read", "thread/turns/list", "turn/steer"]);
      assert.equal(c.commands.length, 0);
      assert.equal(c.deepLinks.length, 0);
      for (const x of c.requests) assert.equal(x.args.threadId, d.targetSessionId);
      const steer = c.requests.at(-1).args;
      assert.equal(steer.expectedTurnId, "active-turn");
      const [{ text }] = steer.input;
      for (const v of [d.deliveryId, projectKey(d.workspaceDir), d.replyTo].filter(Boolean)) assert.ok(text.includes(v));
      for (const v of [d.message, d.workspaceDir, d.fromHost]) assert.ok(text.includes(v));
      assert.ok(!text.includes(d.fromSessionId));
    }
  }

  // Steer race (-32600 expected active turn id mismatch): NEVER blindly retry into the new turn; honestly report turn_changed
  const mismatched = environment({ transport: "mux", steerMismatchThenMatch: "active-turn-v2" });
  assert.deepEqual(await mismatched.send(), {
    state: "unknown",
    reason: "turn_changed",
    expectedTurnId: "active-turn",
    activeTurnId: "active-turn-v2",
  });
  const steerCalls = mismatched.requests.filter((r) => r.method === "turn/steer");
  assert.equal(steerCalls.length, 1);
  assert.equal(steerCalls[0].args.expectedTurnId, "active-turn");
  assert.equal(mismatched.commands.length, 0);
});

test("Tier 1/2：空闲或无活跃轮次时直调 thread/resume + turn/start，透传 effort 且严格校验官方 turnId", async () => {
  for (const cfg of [
    { state: "idle", allowLiveResume: true, transport: "mux" },
    { state: "active", turns: [], allowLiveResume: true, transport: "proxy" },
  ]) {
    const c = environment(cfg);
    const res = await c.deliver(file, { sessionId: row.targetSessionId, text: "持续运行排查", mode: "insert", effort: "persistent" });
    assert.deepEqual(res, {
      state: "inserted",
      reason: cfg.transport === "mux" ? "mux_turn_start" : "turn_start",
      turnId: "started-turn",
    });
    assert.equal(c.commands.length, 0);
    assert.ok(c.requests.some((x) => x.method === "thread/resume" && x.args.threadId === row.targetSessionId && x.args.excludeTurns === true));
    const startReq = c.requests.find((x) => x.method === "turn/start");
    assert.ok(startReq);
    assert.equal(startReq.args.threadId, row.targetSessionId);
    assert.equal(startReq.args.effort, "persistent");
    assert.equal(startReq.args.input[0].text, "持续运行排查");
    assert.ok(!startReq.args.input[0].text.includes("/goal"));
  }

  // turn/start without official turnId must NOT claim inserted
  const noTurnId = environment({ state: "idle", allowLiveResume: true, transport: "mux", startResult: { ok: true } });
  assert.deepEqual(await noTurnId.send(), { state: "unknown", reason: "turn_start_unconfirmed" });
  assert.equal(noTurnId.commands.length, 0);

  // turn/start already sent -> never fall back to queue on disconnect/rejection
  for (const [startError, expectedState] of [["disconnected", "unknown"], ["rpc_rejected", "rejected"]]) {
    const c = environment({ state: "idle", allowLiveResume: true, startError });
    assert.equal((await c.send()).state, expectedState);
    assert.equal(c.commands.length, 0);
  }
});

test("Tier 3 零配置深链兜底：彻底切断 exec resume 假已插入，显式 legacy/insert 走 codex queue + codex://threads/wake/<id> 并诚实返回 queued", async () => {
  const offline = environment({ callError: "disconnected: failed to connect app-server-control.sock (os error 10050)" });
  const res = await offline.send(row, { allowLegacyQueue: true });
  assert.deepEqual(res, {
    state: "queued",
    reason: "wake_deeplink_requested",
    steerFallbackReason: "codex_control_socket_offline",
  });
  // Strictly zero `codex exec resume` spawns!
  assert.equal(offline.commands.length, 1);
  assert.equal(offline.commands[0].bin, file);
  assert.deepEqual(offline.commands[0].args, [
    "queue",
    "--thread",
    row.targetSessionId,
    "--message",
    offline.commands[0].args[4],
    "--resume",
  ]);
  assert.equal(offline.commands[0].options.windowsHide, true);
  assert.equal(offline.commands[0].options.shell, false);
  assert.ok(offline.commands[0].args[4].includes(row.deliveryId) && !offline.commands[0].args[4].includes(row.fromSessionId));
  assert.deepEqual(offline.deepLinks, [`codex://threads/wake/${row.targetSessionId}`]);

  // If deep link dispatch fails, still honestly returns queued (resume_requested), never inserted
  const dlFail = environment({ state: "idle", deepLinkFail: true });
  assert.deepEqual(await dlFail.send(row, { allowLegacyQueue: true }), {
    state: "queued",
    reason: "resume_requested",
    steerFallbackReason: "thread_not_active",
  });
  assert.equal(dlFail.commands.length, 1);
  assert.equal(dlFail.commands[0].args[0], "queue");
  assert.equal(dlFail.deepLinks.length, 1);

  // Explicit mode="queue" skips live RPC and skips wake deep link
  const normal = environment();
  const text = "只排队的合成提示";
  assert.deepEqual(await normal.deliver(file, { text, sessionId: row.targetSessionId, mode: "queue" }), {
    state: "queued",
    reason: "queue_only",
  });
  assert.equal(normal.requests.length, 0);
  assert.equal(normal.commands.length, 1);
  assert.equal(normal.deepLinks.length, 0);
  assert.deepEqual(normal.commands[0].args, ["queue", "--thread", row.targetSessionId, "--message", text]);

  const warned = environment({ warnings: ["warning: queue state unknown"] });
  assert.deepEqual(await warned.deliver(file, { text, sessionId: row.targetSessionId, mode: "queue" }), {
    state: "queued_warning",
    reason: "queue_unconfirmed",
  });
});

test("插入已尝试后无确认、轮次改变、宿主拒绝，均不重复降级排队", async () => {
  for (const [options, state] of [
    [{ error: "disconnected" }, "unknown"],
    [{ error: "rpc_rejected" }, "rejected"],
    [{ turnId: "another" }, "unknown"],
    [{ thread: { id: randomUUID() } }, "rejected"],
    [{ thread: { canAcceptDirectInput: false } }, "rejected"],
  ]) {
    const c = environment(options);
    assert.equal((await c.send()).state, state);
    assert.equal(c.commands.length, 0);
    assert.equal(c.deepLinks.length, 0);
    assert.equal(c.requests.filter((r) => r.method === "turn/steer").length, options.thread ? 0 : 1);
  }
});

test("非法原件、缺少原会话、非法 effort 或调换宿主在接入客户端前拒绝（放行合法同宿主协作）", async () => {
  const c = environment();
  for (const change of [
    { fromHost: "" },
    { targetHostId: "other" },
    { fromSessionId: "" },
    { targetSessionId: "" },
    { workspaceDir: "relative" },
    { projectDispatch: false },
    { deliveryId: "wrong" },
    { replyTo: "invalid" },
  ]) {
    assert.equal((await c.send({ ...row, ...change })).state, "rejected");
  }
  assert.equal((await c.deliver(file, { sessionId: row.targetSessionId, text: "hi", effort: "bad effort!" })).state, "rejected");
  assert.equal((await insertProjectCodex(null, row, c.deliver)).state, "unavailable");
  assert.equal(c.commands.length + c.requests.length, 0);
  assert.equal((await c.send({ ...row, fromHost: "codex" })).state, "inserted");
});

test("退化到 queue 排入原会话时区分「官方确认已入队但 resume 失败（触发一次无正文深链唤醒，不重复入队）」与「入队本身不明的警告（不唤醒）」", async () => {
  // 1. Official Codex CLI output: explicitly confirms message was queued, only CLI resume failed -> fire one body-less wake deeplink
  const confirmedResumeWarn = environment({
    state: "idle",
    warnings: ["Warning: message was queued, but could not resume thread " + row.targetSessionId + ": os error 10050\n"],
  });
  assert.deepEqual(await confirmedResumeWarn.send(row, { allowLegacyQueue: true }), {
    state: "queued",
    reason: "wake_deeplink_requested_after_resume_warning",
    resumeWarning: true,
    steerFallbackReason: "thread_not_active",
  });
  assert.equal(confirmedResumeWarn.commands.length, 1);
  assert.equal(confirmedResumeWarn.commands[0].args[0], "queue");
  assert.deepEqual(confirmedResumeWarn.deepLinks, [`codex://threads/wake/${row.targetSessionId}`]);

  // If wake deeplink itself fails after confirmed queue + resume warning -> honestly report queued_warning / resume_unconfirmed
  const confirmedDlFail = environment({
    state: "idle",
    warnings: ["Warning: message was queued, but could not resume thread " + row.targetSessionId + ": offline\n"],
    deepLinkFail: true,
  });
  assert.deepEqual(await confirmedDlFail.send(row, { allowLegacyQueue: true }), {
    state: "queued_warning",
    reason: "resume_unconfirmed",
    steerFallbackReason: "thread_not_active",
  });
  assert.equal(confirmedDlFail.commands.length, 1);
  assert.equal(confirmedDlFail.deepLinks.length, 1);

  // 1c. Explicit echoed thread UUID mismatch -> reject wake and report queue_target_mismatch honestly
  const otherId = randomUUID();
  const mismatchEcho = environment({
    state: "idle",
    warnings: [`Queued message m1 for thread ${otherId}.\nWarning: message was queued, but could not resume thread ${otherId}: offline\n`],
  });
  assert.deepEqual(await mismatchEcho.send(row, { allowLegacyQueue: true }), {
    state: "unknown",
    reason: "queue_target_mismatch",
    steerFallbackReason: "thread_not_active",
  });
  assert.equal(mismatchEcho.commands.length, 1);
  assert.equal(mismatchEcho.deepLinks.length, 0);

  // 2. Ambiguous warnings without explicit enqueue confirmation -> NEVER trigger wake deeplink
  for (const warnings of [["warning"], ["could ", "not resume"], ["恢复失败"], ["Resume unsuccessful"], ["Resume unavailable"], ["failed to queue: message was queued? no"]]) {
    const c = environment({ state: "idle", warnings });
    assert.deepEqual(await c.send(row, { allowLegacyQueue: true }), {
      state: "queued_warning",
      reason: "resume_unconfirmed",
      steerFallbackReason: "thread_not_active",
    });
    assert.equal(c.commands.length, 1);
    assert.equal(c.commands[0].args[0], "queue");
    assert.equal(c.deepLinks.length, 0);
  }
  const slow = environment({ state: "idle", hang: true });
  assert.equal((await slow.send(row, { allowLegacyQueue: true })).reason, "queue_timeout");
  assert.equal(slow.killed(), 1);
  assert.equal(slow.deepLinks.length, 0);

  const rejected = environment({ state: "idle", code: 1 });
  assert.equal((await rejected.send(row, { allowLegacyQueue: true })).state, "unknown");
  assert.equal(rejected.deepLinks.length, 0);
});

test("新原语：interruptCodexTurn 直调 turn/interrupt 并支持可选 thread/goal/set(paused)", async () => {
  const c = environment({ transport: "mux" });
  const res = await interruptCodexTurn(
    { sessionId: row.targetSessionId, pauseGoal: true },
    { call: c.call },
  );
  assert.equal(res.ok, true);
  assert.equal(res.state, "interrupted");
  assert.equal(res.reason, "mux_turn_interrupt");
  assert.equal(res.turnId, "active-turn");
  assert.equal(res.goalPaused, true);
  assert.deepEqual(c.requests.map((r) => r.method), ["thread/turns/list", "turn/interrupt", "thread/goal/set"]);
  assert.deepEqual(c.requests[2].args, { threadId: row.targetSessionId, status: "paused", origin: "user" });

  // Explicit turnId skips thread/turns/list
  const c2 = environment({ transport: "mux" });
  const res2 = await interruptCodexTurn(
    { sessionId: row.targetSessionId, turnId: "explicit-turn-9", pauseGoal: false },
    { call: c2.call },
  );
  assert.equal(res2.ok, true);
  assert.equal(res2.turnId, "explicit-turn-9");
  assert.deepEqual(c2.requests.map((r) => r.method), ["turn/interrupt"]);

  // Standalone pauseCodexGoal separates goal pause from turn/interrupt
  const c3 = environment({ transport: "mux" });
  const res3 = await pauseCodexGoal(
    { sessionId: row.targetSessionId, status: "paused" },
    { call: c3.call },
  );
  assert.equal(res3.ok, true);
  assert.equal(res3.state, "paused");
  assert.equal(res3.reason, "mux_goal_set");
  assert.deepEqual(c3.requests.map((r) => r.method), ["thread/goal/set"]);
});

test("Tier 1 真实回环 TCP Mux Bridge：codexLocal 1ms 直连免冷启，subscribeCodexMuxEvents 实时收流", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-codex-mux-client-"));
  const token = randomBytes(32).toString("hex");
  const sockets = new Set();

  const server = createServer((socket) => {
    sockets.add(socket);
    let authed = false;
    let buf = "";
    socket.setEncoding("utf8");
    socket.on("data", (chunk) => {
      buf += chunk;
      let nl;
      while ((nl = buf.indexOf("\n")) !== -1) {
        const msg = JSON.parse(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
        if (!authed) {
          assert.equal(msg.type, "auth");
          assert.equal(msg.token, token);
          authed = true;
          socket.write(`${JSON.stringify({ type: "auth_result", ok: true, pid: process.pid, codexPid: 99999 })}\n`);
          continue;
        }
        if (msg.type === "subscribe") {
          socket.write(`${JSON.stringify({ type: "subscribed", ok: true })}\n`);
          socket.write(`${JSON.stringify({ method: "turn/started", params: { threadId: row.targetSessionId, turn: { id: "mux-live-1" } } })}\n`);
          continue;
        }
        if (msg.method === "initialize") {
          socket.write(`${JSON.stringify({ id: msg.id, result: { userAgent: "fake-mux/1.0" } })}\n`);
        } else if (msg.method === "thread/loaded/list") {
          socket.write(`${JSON.stringify({ id: msg.id, result: { data: [row.targetSessionId] } })}\n`);
        }
      }
    });
    socket.once("close", () => sockets.delete(socket));
  });

  try {
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address();
    await mkdir(join(root, "runtime"), { recursive: true });
    await writeFile(
      join(root, "runtime", "codex-bridge.json"),
      JSON.stringify({
        version: 1,
        pid: process.pid,
        codexPid: 99999,
        host: "127.0.0.1",
        port,
        token,
        codexBin: file,
        startedAt: new Date().toISOString(),
      }),
      "utf8",
    );

    // codexLocal hits Mux Bridge without ever spawning codex.exe!
    let seenTransport = "";
    const loaded = await codexLocal(
      file,
      async (rpc, ctx) => {
        seenTransport = ctx?.transport;
        return rpc("thread/loaded/list", {});
      },
      {
        exoHome: root,
        spawnChild: () => { throw Error("must_not_spawn_when_mux_online"); },
      },
    );
    assert.equal(seenTransport, "mux");
    assert.deepEqual(loaded, { data: [row.targetSessionId] });

    // subscribeCodexMuxEvents receives real-time mirrored notifications
    const events = [];
    const gotEvent = new Promise((resolve) => {
      subscribeCodexMuxEvents({
        exoHome: root,
        onEvent: (ev) => {
          events.push(ev);
          resolve(ev);
        },
      }).then((sub) => {
        setTimeout(() => sub.close(), 150).unref?.();
      });
    });
    const ev = await gotEvent;
    assert.equal(ev.method, "turn/started");
    assert.equal(ev.params.turn.id, "mux-live-1");
    assert.equal(events.length, 1);
  } finally {
    for (const s of sockets) s.destroy();
    await new Promise((r) => server.close(() => r()));
    await rm(root, { recursive: true, force: true });
  }
});
