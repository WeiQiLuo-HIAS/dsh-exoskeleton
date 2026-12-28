// No host command is run. Emulate the CLI and handoff inbox with in-process fixtures.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { projectKey } from "../shells/codex/runtime.mjs";
import { describeCodexReturn, queueCodex, replyPermit } from "./codex-return.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const body = { deliveryId: "SD-example1-123", replyTo: "SD-example2-456", targetSessionId: randomUUID(),
  targetHostId: "codex", fromHost: "antigravity", workspaceDir: join(tmpdir(), "私有 路径"), message: "私人正文" };

function simulate({ stdout = [], stderr = [], code = 0, signal = null, fail = "", hang = false, allowLegacyQueue = true } = {}) {
  const calls = [];
  let killed = 0;
  return {
    calls, killed: () => killed,
    async queue(data = body, file = join(tmpdir(), "not-a-command"), opts = { allowLegacyQueue }) {
      return queueCodex(file, data, (...args) => {
        calls.push(args);
        if (fail === "throw") throw Error("cannot start");
        const p = new EventEmitter();
        p.kill = () => { killed++; };
        p.stdout = new EventEmitter();
        p.stderr = new EventEmitter();
        queueMicrotask(() => {
          if (fail === "start") return p.emit("error", Error("spawn failed"));
          p.emit("spawn");
          if (fail === "later") return p.emit("error", Error("pipe closed"));
          for (const chunk of stdout) p.stdout.emit("data", chunk);
          for (const chunk of stderr) p.stderr.emit("data", chunk);
          if (!hang) p.emit("close", code, signal);
        });
        return p;
      }, 20, opts);
    },
  };
}

test("模拟 Codex 进程经 shell:false 透传正文、工作区、投递和项目指纹，超长时截断至 4000 字并提示查原文", async () => {
  const fake = simulate();
  assert.equal((await fake.queue(body, "")).state, "unavailable");
  for (const change of [{ fromHost: "" }, { targetHostId: "other" }, { targetSessionId: "" },
    { deliveryId: "wrong" }, { replyTo: "bad-id" }, { workspaceDir: "." }]) {
    assert.equal((await fake.queue({ ...body, ...change })).state, "rejected");
  }
  assert.equal(fake.calls.length, 0);
  assert.deepEqual(await fake.queue(), { state: "queued", reason: "queue_exit_0" });
  assert.equal(fake.calls.length, 1);
  const [, args, opts] = fake.calls[0];
  assert.deepEqual(args, ["queue", "--thread", body.targetSessionId, "--message", args[4]]);
  assert.equal(opts.windowsHide, true);
  assert.equal(opts.shell, false);
  for (const field of [body.deliveryId, body.replyTo, projectKey(body.workspaceDir), body.workspaceDir, body.message]) {
    assert.ok(args[4].includes(field), "missing field in wake message: " + field);
  }
  // A truncated message must point to the full original through tools available in Codex.
  const longMsg = "长正文".repeat(2000);
  const longFake = simulate();
  assert.deepEqual(await longFake.queue({ ...body, message: longMsg }), { state: "queued", reason: "queue_exit_0" });
  const longArg = longFake.calls[0][1][4];
  for (const field of [body.deliveryId, "exo_inbox", "project-team inbox", String(longMsg.length), longMsg.slice(0, 4000)]) {
    assert.ok(longArg.includes(field));
  }
  assert.ok(!longArg.includes("exo_bus"));
  assert.ok(!longArg.includes(longMsg));
});

test("模拟 CLI 正常退出但原会话未恢复时只认排队警告，含跨块和长输出", async () => {
  for (const options of [
    { stderr: ["warning: resume failed"] },
    { stdout: ["could ", "not resume"] },
    { stderr: ["警告：无法恢复会话", "x".repeat(10000)] },
    { stdout: ["Queued. Thread was not resumed."] },
    { stderr: ["Resume unsuccessful"] },
  ]) {
    const fake = simulate(options);
    assert.deepEqual(await fake.queue(), { state: "queued_warning", reason: "queue_unconfirmed" });
    assert.equal(fake.calls.length, 1);
  }
});

test("超时、非零码、信号、异常和启动失败均不误报成功，不自动重试", async () => {
  for (const [options, reason] of [
    [{ hang: true }, "queue_timeout"], [{ code: 2 }, "queue_nonzero"], [{ signal: "SIGTERM" }, "queue_interrupted"],
    [{ fail: "throw" }, "cannot_start"], [{ fail: "start" }, "cannot_start"], [{ fail: "later" }, "queue_interrupted"],
  ]) {
    const fake = simulate(options);
    const result = await fake.queue();
    assert.equal(result.reason, reason);
    assert.equal(fake.calls.length, 1);
    assert.equal(fake.killed(), options.hang ? 1 : 0);
  }
});

async function isolated(verify) {
  const root = await realpath(tmpdir()), home = await mkdtemp(join(root, "exo-reply-"));
  const workspaceDir = join(home, "work"), sid = randomUUID(), sender = randomUUID();
  const c = { home, sender, sid, workspaceDir, calls: [], modes: [], inbox: [], paused: false, policy: true,
    respond: () => ({ state: "queued", reason: "queue_exit_0" }) };
  const opts = {
    exoHome: home, codexReturnEnabled: false, queueReturn: async (d, mode) => {
      c.modes.push(mode); c.calls.push(d); return c.respond(d);
    },
    allowWake: () => ({ allowed: !c.paused }), evaluatePolicy: () => ({ allowed: c.policy }),
    handoffInbox: { sendHandoff: async note => {
      c.inbox.push(note);
      if (note.fromHost === "antigravity") await c.onReturn?.();
      return { ok: true, noteId: "note-" + c.inbox.length };
    } },
  };
  c.restart = () => {
    c.relay?.dispose();
    c.relay = mountSessionRelayRoutes({ register: () => () => {} }, opts);
  };
  c.restart();
  const originalEnv = process.env.CODEX_THREAD_ID;
  try {
    await mkdir(workspaceDir);
    const original = { fromHost: "codex", fromSessionId: sender, targetHostId: "antigravity", targetSessionId: sid,
      workspaceDir, idempotencyKey: "consent-1", allowReply: true, message: "合成核对邀请", wake: "queue" };
    // No .request permit file required anymore; replyPermit is a compatibility no-op returning true
    assert.equal(replyPermit(home, original), true);
    const result = await c.relay.sendToSession(original);
    assert.equal(result.ok, true);
    const deliveryId = result.deliveryId;
    c.original = result.delivery;
    c.request = { actor: "antigravity", sessionId: sid, deliveryId, workspaceDir, wake: "existing",
      message: "只应出现在项目收件箱的回信", requestId: "result" };
    c.reply = (overrides = {}) => c.relay.replyDelivery({ ...c.request, ...overrides });
    await verify(c);
  } finally {
    if (originalEnv === undefined) delete process.env.CODEX_THREAD_ID;
    else process.env.CODEX_THREAD_ID = originalEnv;
    c.relay.dispose();
    if (dirname(home) === root) await rm(home, { recursive: true, force: true, maxRetries: 3 });
  }
}

test("桌面回信统一直接插入唤醒、旧 queue 传参自动升级为直插、无需先 ack、支持多次新 requestId 回信且同号同参幂等不重复", () => isolated(async c => {
  const first = await c.reply({ wake: undefined });
  assert.equal(first.wake.mode, "existing");
  assert.equal(describeCodexReturn("installed").replyDefault, first.wake.mode);
  assert.deepEqual(describeCodexReturn("installed").replyChoices, ["existing"]);
  assert.equal(first.wake.state, "queued");
  assert.equal(first.readConfirmed, false);
  assert.deepEqual(c.modes, ["existing"]);
  c.restart();
  const repeat = await c.reply({ wake: "existing" });
  assert.equal(repeat.replay, true);
  assert.equal(repeat.deliveryId, first.deliveryId);
  // Legacy wake="queue" normalizes to direct-insert ("existing"); different message still conflicts
  const normalizedReplay = await c.reply({ wake: "queue" });
  assert.equal(normalizedReplay.ok, true);
  assert.equal(normalizedReplay.replay, true);
  assert.equal(normalizedReplay.deliveryId, first.deliveryId);
  assert.equal((await c.reply({ message: "篡改内容" })).ok, false);
  const followUp = await c.reply({ requestId: "result-2", wake: "queue", message: "补充第二条回信" });
  assert.equal(followUp.ok, true);
  assert.equal(followUp.wake.mode, "existing");
  assert.notEqual(followUp.deliveryId, first.deliveryId);
  assert.deepEqual(c.modes, ["existing", "existing"]);
}));

test("同一原信同号并发回传、排队警告、异步完成再重启均只有一份，换新 requestId 允许追加回信", () => isolated(async c => {
  const entered = Promise.withResolvers(), unblock = Promise.withResolvers();
  c.respond = () => { entered.resolve(); return unblock.promise; };
  const first = c.reply();
  const concurrent = c.reply();
  const result = await concurrent;
  assert.ok(!result.ok || result.replay);
  await entered.promise;
  const repeat = await c.reply();
  assert.equal(repeat.replay, true);
  assert.equal(repeat.readConfirmed, false);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].targetSessionId, c.sender);
  assert.deepEqual(c.modes, ["existing"]);
  assert.equal(c.calls[0].replyTo, c.original.deliveryId);
  assert.equal(c.inbox.filter(n => n.fromHost === "antigravity").length, 1);
  unblock.resolve({ state: "queued_warning", reason: "resume_unconfirmed" });
  const response = await first;
  assert.equal(response.wake.state, "queued_warning");
  assert.equal(response.deliveryId, repeat.deliveryId);
  c.restart();
  assert.equal((await c.reply()).deliveryId, response.deliveryId);
  assert.equal(c.calls.length, 1);
  const file = join(c.home, "tape", "session-deliveries.json");
  const records = JSON.parse(await readFile(file, "utf8"));
  records.deliveries.find(d => d.deliveryId === response.deliveryId).wake.state = "attempting";
  await writeFile(file, JSON.stringify(records));
  c.restart();
  assert.equal((await c.reply()).wake.state, "unknown");
  assert.equal(c.calls.length, 1);
}));

test("定向桌面回信缺少原会话或项目时，不能借原信补齐调用者身份", () => isolated(async c => {
  for (const bad of [{ sessionId: undefined }, { sessionId: "" }, { workspaceDir: undefined }, { workspaceDir: "" }]) {
    assert.equal((await c.reply(bad)).ok, false);
  }
  assert.equal(c.calls.length, 0);
  assert.equal(c.inbox.length, 1);
  assert.equal(c.original.replyDeliveryId, undefined);
}));

test("配对手机原信须本人先签收，默认仅排队，同一回信可回读但不能追加第二份", () => isolated(async c => {
  const deviceId = randomUUID();
  const who = { actor: "antigravity", sessionId: c.sid, workspaceDir: c.workspaceDir };
  const request = { targetHostId: who.actor, sessionId: c.sid, workspaceDir: c.workspaceDir,
    idempotencyKey: "phone-1", message: "合成手机来信", mode: "existing", queueOnly: true };
  const original = await c.relay.sendMobile(request, deviceId);
  assert.equal(original.ok, true);
  assert.equal(original.readConfirmed, false);
  const { deliveryId } = original;
  const reply = { ...who, deliveryId, message: "合成手机答复", requestId: "result" };
  assert.equal((await c.relay.replyDelivery(reply)).ok, false);
  assert.equal(c.relay.ackDelivery({ ...who, deliveryId, summary: "已核对合成手机原信" }).ok, true);
  assert.equal((await c.relay.replyDelivery({ ...reply, wake: "existing" })).ok, false);
  const saved = await c.relay.replyDelivery(reply);
  assert.equal(saved.channel, "paired_mobile");
  assert.equal(saved.wake.mode, "queue");
  assert.equal(saved.wake.state, "not_requested");
  assert.equal(saved.readConfirmed, false);
  const replay = await c.relay.replyDelivery({ ...reply, wake: "queue" });
  assert.ok(replay.replay);
  assert.equal(replay.deliveryId, saved.deliveryId);
  assert.equal((await c.relay.replyDelivery({ ...reply, requestId: "another", message: "补充" })).ok, false);
  const read = c.relay.readMobile({ hostId: who.actor, sessionId: c.sid, workspaceDir: c.workspaceDir,
    requestId: request.idempotencyKey, deviceId, deliveryId });
  assert.equal(read.state, "replied");
  assert.equal(read.reply, reply.message);
  assert.equal(c.calls.length, 0);
}));

test("暂停、策略、原项目和换号拦截，回信入箱后临时暂停也不启动命令", () => isolated(async c => {
  for (const d of [{ actor: "codex" }, { sessionId: randomUUID() }, { workspaceDir: c.home },
    { wake: "new" }, { message: " " }, { requestId: " " }]) assert.equal((await c.reply(d)).ok, false);
  c.paused = true;
  assert.equal((await c.reply()).ok, false);
  c.paused = false;
  c.policy = false;
  assert.equal((await c.reply()).ok, false);
  c.policy = true;
  c.onReturn = () => { c.paused = true; };
  const r = await c.reply();
  assert.equal(r.wake.state, "skipped");
  assert.equal(c.calls.length, 0);
  assert.equal(c.inbox.length, 2);
}));

test("假进程中断后保留可读原信，重启只回放已有记录", () => isolated(async c => {
  c.respond = () => { throw Error("interrupted"); };
  const r = await c.reply();
  assert.equal(r.wake.state, "unknown");
  c.restart();
  const repeat = await c.reply();
  assert.equal(repeat.replay, true);
  assert.equal(c.calls.length, 1);
  const list = c.relay.projectInbox({ workspaceDir: c.workspaceDir, actor: "codex", sessionId: c.sender });
  assert.equal(list.length, 1);
  assert.equal(list[0].replyTo, c.original.deliveryId);
}));

test("回信与项目发信走 Codex 直接唤醒路径（inserted / exec_resume_started），不强行降级 queueOnly", () => isolated(async c => {
  c.respond = () => ({ state: "inserted", reason: "exec_resume_started", steerFallbackReason: "codex_control_socket_offline" });
  const r = await c.reply({ requestId: "direct-exec-resume", message: "直接通过 exec resume 唤醒原会话" });
  assert.equal(r.ok, true);
  assert.equal(r.wake.mode, "existing");
  assert.equal(r.wake.state, "inserted");
  assert.equal(r.wake.reason, "exec_resume_started");
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].targetHostId, "codex");
  assert.equal(c.calls[0].targetSessionId, c.sender);
}));
