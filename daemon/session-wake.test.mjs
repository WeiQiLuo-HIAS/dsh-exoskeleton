// Real local IPC, synthetic home and sessions. Never discover or start a host command.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { call } from "../shells/codex/adapter.mjs";
import { findHostCommand, invocation, notify, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { projectKey } from "../shells/codex/runtime.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { probeReceiver } from "./session-wake.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const accepted = { state: "accepted", reason: "agentapi_exit_0" };

function scenario(label, run) {
  test(label, async () => {
    const root = resolve(tmpdir()), home = mkdtempSync(join(root, "exo-wake-"));
    const a = join(home, "a"), b = join(home, "b");
    mkdirSync(a); mkdirSync(b);
    const ctx = {
      a, b, home, sid: randomUUID(), calls: [], allowed: true, policy: true,
      tape: join(home, "tape", "session-deliveries.json"),
      command: join(home, "never-execute"), result: async () => accepted,
    };
    const opts = {
      exoHome: home, allowWake: () => ({ allowed: ctx.allowed }),
      evaluatePolicy: () => ({ allowed: ctx.policy, reason: "qa-policy" }),
      handoffInbox: { sendHandoff: async () => ctx.mirror?.() },
      getAntigravityApi: () => ({
        hasCredentials: () => true, createConversation() { assert.fail("Existing session must not start a new session"); },
        listSessions: async () => ({ sessions: [{ id: ctx.sid, workspaceDir: a }] }),
      }),
    };
    ctx.start = async (overrides = {}) => {
      ctx.receiver?.close();
      ctx.receiver = await startReceiver({ home, command: ctx.command,
        deliver: async (cmd, d) => { ctx.calls.push({ cmd, d }); return ctx.result(d); }, ...overrides });
    };
    ctx.restart = () => {
      ctx.relay?.dispose();
      ctx.relay = mountSessionRelayRoutes({ register: () => () => {} }, opts);
    };
    ctx.restart();
    ctx.body = { targetHostId: "antigravity", targetSessionId: ctx.sid, workspaceDir: a,
      mode: "existing", message: "synthetic content unique to this delivery", idempotencyKey: "qa-1", wake: "existing", fromHost: "codex" };
    ctx.send = (extra = {}) => ctx.relay.sendToSession({ ...ctx.body, ...extra });
    const api = async (path, body) => {
      if (path.endsWith("/send")) return ctx.relay.sendToSession(body);
      if (path.includes("/status?")) return ctx.relay.getDeliveryStatus({ deliveryId: new URLSearchParams(path.split("?")[1]).get("deliveryId") });
      assert.fail("unexpected route " + path);
    };
    ctx.codex = (extra = {}) => call("exo_send", { workspaceDir: a, targetSessionId: ctx.sid,
      requestId: "test", message: ctx.body.message, ...extra }, api);
    ctx.check = (deliveryId, targetSessionId = ctx.sid) => call("exo_receipt", { targetSessionId, deliveryId }, api);
    try { await run(ctx); }
    finally {
      ctx.receiver?.close();
      ctx.relay.dispose();
      if (dirname(home) === root) rmSync(home, { recursive: true, force: true });
    }
  });
}

scenario("探测和旧底层留信不启动原会话，正式发信拒绝只留信且默认请求插入", async c => {
  assert.equal((await probeReceiver(c.home)).ready, false);
  await c.start();
  assert.equal((await probeReceiver(c.home)).ready, true);
  const listed = await c.relay.listAllSessions({ hostId: "antigravity" });
  assert.equal(listed.hosts[0].existingReceiver.ready, true);
  await assert.rejects(c.codex({ wake: "queue" }));
  assert.equal((await c.send({ wake: "queue", autoActivateIdle: true })).wake.state, "not_requested");
  assert.equal(c.calls.length, 0);
  const first = await c.codex();
  assert.equal(first.wake.state, "accepted");
  assert.equal(first.readConfirmed, false);
  assert.equal((await c.codex({ wake: "existing" })).deliveryId, first.deliveryId);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].cmd, c.command);
  assert.equal(c.calls[0].d.deliveryId, first.deliveryId);
  assert.equal(c.calls[0].d.targetSessionId, c.sid);
  assert.equal(c.calls[0].d.workspaceDir, c.a);
  assert.equal(c.calls[0].d.message, c.body.message);
});

scenario("旧版取信只证明领取，普通信、工单邀请和回信重启后仍可签收", async c => {
  const send = (idempotencyKey, link) => c.relay.sendToSession({ ...c.body, wake: "queue", idempotencyKey }, link);
  const normal = await send("plain");
  const ticket = await send("review", { ticketId: "T-1000", deliveryVersion: "r1" });
  const question = await send("question");
  const answer = await send("answer");
  // Simulate persisted project letters across a core restart, including records from newer clients.
  const store = JSON.parse(readFileSync(c.tape, "utf8"));
  const record = sent => store.deliveries.find(d => d.deliveryId === sent.deliveryId);
  record(question).allowReply = true;
  record(answer).replyTo = question.deliveryId;
  writeFileSync(c.tape, JSON.stringify(store));
  c.restart();
  const target = { hostId: "antigravity", sessionId: c.sid, workspaceDir: c.a };
  const pull = extra => c.relay.pullPendingForHook({ ...target, ...extra }).messages.map(d => d.deliveryId);
  assert.deepEqual(pull({ workspaceDir: c.b }), []);
  assert.deepEqual(pull({ sessionId: randomUUID() }), []);
  const allIds = [normal.deliveryId, ticket.deliveryId, question.deliveryId, answer.deliveryId];
  assert.deepEqual(pull({ consume: false }), allIds);
  assert.deepEqual(pull({ consume: true }), allIds);
  assert.deepEqual(pull({}), []);
  c.restart();
  // A legacy pull has no evidence of complete output. The originals stay in the recipient's inbox.
  const unread = c.relay.projectInbox({ ...target, actor: "antigravity" });
  assert.equal(unread.length, allIds.length);
  for (const d of [normal, ticket, question, answer]) {
    const full = c.relay.getFullDelivery({ deliveryId: d.deliveryId });
    assert.equal(full.ok, true);
    assert.equal(full.delivery.deliveryStatus, "notified");
    assert.equal(full.delivery.transportStatus, "legacy_hook_pickup");
    assert.equal(full.delivery.ackStatus, "unacked");
    assert.ok(!full.delivery.ackedAt);
    const receipt={deliveryId:d.deliveryId,actor:"antigravity",summary:"读到原文"};
    assert.equal(c.relay.ackDelivery(receipt).ok,false);
    assert.equal(c.relay.ackDelivery({...receipt,sessionId:c.sid}).ok,true);
  }
});

scenario("真实回环管道直接透传投递编号、工作区与正文，旧端拉取仍未读，原会话确认后才可见签收", async c => {
  await c.start();
  const sent = await c.codex({ wake: "existing" });
  const { deliveryId } = sent;
  assert.equal(sent.wake.state, "accepted");
  assert.equal(sent.readConfirmed, false);
  assert.equal(c.calls.length, 1);
  assert.equal(c.calls[0].cmd, c.command);
  assert.equal(c.calls[0].d.targetSessionId, c.sid);
  assert.equal(c.calls[0].d.deliveryId, deliveryId);
  assert.equal(c.calls[0].d.message, c.body.message);
  assert.equal(c.calls[0].d.workspaceDir, c.a);
  assert.equal(c.relay.pullPendingForHook({ sessionId: c.sid, workspaceDir: c.a }).count, 1);
  assert.equal((await c.check(deliveryId)).readConfirmed, false);
  const ack = c.relay.ackDelivery({ deliveryId, sessionId: c.sid, actor: "antigravity", summary: "已读原稿" });
  assert.equal(ack.ok, true);
  assert.equal((await c.check(deliveryId)).readConfirmed, true);
  assert.equal((await c.codex({ wake: "existing" })).readConfirmed, true);
  await assert.rejects(c.check(deliveryId, randomUUID()));
  assert.equal(c.calls.length, 1);
  assert.deepEqual(readdirSync(join(c.home, "cache", "receivers")), ["antigravity.json"]);
});

scenario("同一请求并发重试只唤醒一次，换项目、收件人或正文冲突，同正文微调 wake 直接回放不撞 409", async c => {
  await c.start();
  const entered = Promise.withResolvers(), unblock = Promise.withResolvers();
  c.result = () => { entered.resolve(); return unblock.promise; };
  const first = c.send();
  await Promise.race([entered.promise, first.then(() => assert.fail("No delivery"))]);
  try {
    const retries = await Promise.all(Array.from({ length: 5 }, () => c.send()));
    assert.equal(new Set(retries.map(x => x.deliveryId)).size, 1);
    assert.ok(retries.every(x => x.idempotent && x.wake.state === "attempting"));
    for (const change of [{ workspaceDir: c.b }, { targetSessionId: randomUUID() }, { message: "new" }])
      assert.equal((await c.send(change)).reason, "idempotency_key_conflict");
    // Same key & body with slightly different wake metadata replays cleanly instead of 409
    const metaReplay = await c.send({ wake: "queue" });
    assert.equal(metaReplay.ok, true);
    assert.equal(metaReplay.idempotent, true);
  } finally { unblock.resolve(accepted); }
  assert.equal((await first).wake.state, "accepted");
  c.restart();
  assert.equal((await c.send()).idempotent, true);
  assert.equal(c.calls.length, 1);
});

scenario("错误 UUID、相互矛盾的会话模式、缺少工作区及请求号均不投递", async c => {
  await c.start();
  for (const change of [{ targetSessionId: "short" }, { mode: "new" }, { workspaceDir: "relative" },
    { idempotencyKey: "" }, { conversationId: randomUUID() }, { queueOnly: true }, { wake: "auto" }]) {
    const r = await c.send(change);
    assert.equal(r.ok, false);
    assert.equal(r.deliveryId, undefined);
  }
  await assert.rejects(c.codex({ targetSessionId: "invalid", wake: "existing" }));
  assert.equal(c.calls.length, 0);
});

scenario("拒绝、断开、超时按原样记入回执，不改投、不重发", async c => {
  await c.start();
  for (const [state, reason] of [["rejected", "agentapi_nonzero"], ["unknown", "host_disconnected"], ["unknown", "host_timeout"]]) {
    c.result = async () => { if (reason === "host_disconnected") throw Error("offline"); return { state, reason }; };
    const a = { requestId: reason, wake: "existing" };
    const sent = await c.codex(a);
    assert.equal(sent.wake.state, state);
    assert.equal(sent.wake.reason, reason);
    assert.equal(sent.readConfirmed, false);
    assert.deepEqual(await c.codex(a), sent);
  }
  assert.equal(c.calls.length, 3);
});

scenario("插件未加载或未取得命令不执行，无工作区独立唤醒放行 Codex 等本机宿主且不写 .pending 票据", async c => {
  assert.equal((await c.send()).wake.reason, "receiver_not_loaded");
  await c.start({ command: "" });
  assert.equal((await c.send({ idempotencyKey: "missing" })).wake.reason, "agentapi_missing");
  assert.equal(c.calls.length, 0);
  await c.start();
  const standalone = await c.relay.sendToSession({
    targetHostId: "antigravity",
    targetSessionId: c.sid,
    mode: "existing",
    message: "无工作区 Codex 唤醒",
    idempotencyKey: "codex-standalone-1",
    fromHost: "codex",
    wake: "existing",
  });
  assert.equal(standalone.ok, true);
  assert.equal(standalone.wake.state, "accepted");
  assert.equal(c.calls.length, 1);
  assert.deepEqual(readdirSync(join(c.home, "cache", "receivers")), ["antigravity.json"]);
});

scenario("暂停、费用策略或投递入库后暂停均不能唤醒", async c => {
  await c.start();
  c.allowed = false;
  assert.equal((await c.send()).reason, "paused");
  c.allowed = true; c.policy = false;
  assert.equal((await c.send({ bypassPolicy: true })).reason, "qa-policy");
  c.policy = true;
  c.mirror = () => { c.allowed = false; };
  const skipped = await c.send();
  assert.equal(skipped.wake.state, "skipped");
  assert.equal(skipped.wake.reason, "paused");
  assert.equal(c.calls.length, 0);
});

scenario("先于唤醒完成的签收应保留，不重复提示", async c => {
  await c.start();
  c.mirror = () => {
    const { deliveryId } = c.relay.projectInbox({ actor: "antigravity", workspaceDir: c.a, sessionId: c.sid })[0];
    c.relay.ackDelivery({ deliveryId, actor: "antigravity", sessionId: c.sid, summary: "已读" });
  };
  const sent = await c.codex({ wake: "existing" });
  assert.equal(sent.readConfirmed, true);
  assert.equal(sent.wake.state, "skipped");
  assert.equal(c.calls.length, 0);
});

scenario("中枢重启后保留结果未知的旧投递，不再次唤醒", async c => {
  const first = await c.send();
  const tape = JSON.parse(readFileSync(c.tape, "utf8"));
  tape.deliveries[0].wake = { state: "attempting", attempt: randomUUID() };
  writeFileSync(c.tape, JSON.stringify(tape));
  await c.start(); c.restart();
  const again = await c.send();
  assert.equal(again.deliveryId, first.deliveryId);
  assert.equal(again.wake.state, "unknown");
  assert.equal(again.wake.reason, "core_restarted");
  assert.equal(c.calls.length, 0);
});

scenario("同一目标会话不能在另一个明确项目里消费正文", async c => {
  await c.start();
  await c.send();
  assert.equal(c.relay.pullPendingForHook({ sessionId: c.sid, workspaceDir: c.b }).count, 0);
  assert.equal(c.relay.pullPendingForHook({ sessionId: randomUUID(), workspaceDir: c.a }).count, 0);
  assert.equal(c.relay.pullPendingForHook({ sessionId: c.sid, workspaceDir: c.a }).count, 1);
});

scenario("错误会话、宿主、项目、空证据不能把原会话收件箱标为已读", async c => {
  const { deliveryId } = await c.send();
  const ack = { deliveryId, actor: "antigravity", sessionId: c.sid, workspaceDir: c.a, summary: "签收依据" };
  for (const change of [{ sessionId: randomUUID() }, { actor: "codex" }, { workspaceDir: c.b }, { sessionId: "" }, { summary: "" }]) {
    assert.equal(c.relay.ackDelivery({ ...ack, ...change }).ok, false);
    assert.equal(c.relay.projectInbox({ actor: "antigravity", sessionId: c.sid, workspaceDir: c.a }).length, 1);
  }
  assert.equal(c.relay.ackDelivery(ack).ok, true);
  assert.equal(c.relay.ackDelivery({ ...ack, sessionId: randomUUID(), status: "done" }).ok, false);
  assert.equal((await c.check(deliveryId)).readConfirmed, true);
});

scenario("旧信没有发件会话时按正文校验值唤醒一次，重开也不得再发", async c => {
  const letter = await c.send({ wake: "queue" });
  c.restart(); await c.start();
  const wake = extra => c.relay.wakeDelivery({ actor: "codex", workspaceDir: c.a, targetSessionId: c.sid,
    deliveryId: letter.deliveryId, requestId: "nudge-1", ...extra });
  const hash = { messageSha256: letter.delivery.messageSha256 };
  for (const change of [{}, { messageSha256: "wrong" }, { ...hash, actor: "other" },
    { ...hash, workspaceDir: c.b }, { ...hash, targetSessionId: randomUUID() }]) {
    assert.equal((await wake(change)).ok, false);
  }
  assert.equal(c.calls.length, 0);
  const [first, repeated] = await Promise.all([wake(hash), wake(hash)]);
  assert.equal(first.wake.state, "accepted");
  assert.equal(repeated.replay, true);
  c.restart();
  assert.equal((await wake({ ...hash, requestId: "nudge-2" })).replay, true);
  assert.equal((await c.send({ wake: "queue" })).deliveryId, letter.deliveryId);
  assert.equal(c.calls.length, 1);
});

scenario("已签收或已由旧端取走的信不重复唤醒，错误发件会话不能借用正文校验值", async c => {
  await c.start();
  const fromSessionId = randomUUID();
  for (const action of ["ack", "pull"]) {
    const letter = await c.send({ wake: "queue", fromSessionId, idempotencyKey: action });
    const { deliveryId } = letter;
    const request = { actor: "codex", sessionId: fromSessionId, workspaceDir: c.a, targetSessionId: c.sid,
      deliveryId, requestId: "nudge-" + action };
    assert.equal((await c.relay.wakeDelivery({ ...request, sessionId: randomUUID(), messageSha256: letter.delivery.messageSha256 })).ok, false);
    if (action === "ack") c.relay.ackDelivery({ deliveryId, actor: "antigravity", sessionId: c.sid, summary: "核对原稿" });
    else c.relay.pullPendingForHook({ sessionId: c.sid, workspaceDir: c.a });
    c.restart();
    const outcome = await c.relay.wakeDelivery(request);
    assert.equal(outcome.readConfirmed, action==="ack");
    assert.equal(outcome.replay, true);
  }
  assert.equal(c.calls.length, 0);
});

test("假宿主命令经 shell:false 直接透传干净纯人话正文（无英文面单前缀），超长截断至 7000 字并附 read_delivery 提示", async () => {
  const delivery = { deliveryId: "SD-example1-1234", targetSessionId: randomUUID(), workspaceDir: tmpdir(), fromHost: "project-room", message: "original-body" };
  const command = join(tmpdir(), "never-execute");
  let killed = false, argv, options;
  const fake = (path, args, opts) => {
    assert.equal(path, command);
    argv = args; options = opts;
    const child = new EventEmitter();
    child.kill = () => { killed = true; };
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
  const r = await notify(command, delivery, fake, 15);
  assert.equal(r.reason, "host_timeout");
  assert.equal(killed, true);
  assert.deepEqual(argv.slice(0, 2), ["send-message", delivery.targetSessionId]);
  assert.equal(argv.length, 3);
  assert.equal(argv[2], delivery.message);
  assert.ok(!argv[2].includes("deliveryId=") && !argv[2].includes("workspaceDir=") && !argv[2].includes("from=project-room") && !argv[2].includes("[外骨骼来信直达"));
  assert.deepEqual(options, { shell: false, windowsHide: true, stdio: "ignore" });
  const longSpec = invocation(command, { ...delivery, message: "测".repeat(8000) });
  assert.ok(longSpec.args[2].includes("read_delivery") && longSpec.args[2].includes("inbox") && longSpec.args[2].includes(delivery.deliveryId));
  assert.ok(!longSpec.args[2].includes("deliveryId=") && !longSpec.args[2].includes("workspaceDir="));
  assert.ok(!longSpec.args[2].includes("测".repeat(7500)));
});

scenario("无工作区独立反重力会话可经真实回环管道以 --as-user 原文直达并返回 sent_live", async c => {
  await c.start();
  const sent = await c.relay.sendToSession({
    targetHostId: "antigravity",
    targetSessionId: c.sid,
    mode: "existing",
    message: "无工作区独立会话手机原话",
    idempotencyKey: "standalone-wake-1",
    fromHost: "shellmind:http",
    autoActivateIdle: true,
  });
  assert.equal(sent.ok, true);
  assert.equal(sent.deliveryStatus, "sent_live");
  assert.equal(sent.transportStatus, "sent_live");
  assert.equal(sent.activatedLive, true);
  assert.equal(sent.queued, false);
  assert.equal(sent.wake.state, "accepted");
  assert.match(sent.message,/命令已受理/);
  assert.doesNotMatch(sent.message,/已读|已触发|已签收|已直接送达/);
  assert.equal(sent.ackStatus,"unacked");
  assert.equal(c.calls.length, 1);
  assert.deepEqual(c.calls[0], {
    cmd: c.command,
    d: {
      deliveryId: sent.deliveryId,
      targetSessionId: c.sid,
      directAsUser: true,
      message: "无工作区独立会话手机原话",
      standalone: true,
    },
  });
  const spec = invocation(c.command, c.calls[0].d);
  assert.ok(spec);
  assert.deepEqual(spec.args, ["send-message", "--as-user", c.sid, "无工作区独立会话手机原话"]);
  const lsSpec = invocation(join(c.home, "language_server.exe"), c.calls[0].d);
  assert.deepEqual(lsSpec.args, ["agentapi", "send-message", "--as-user", c.sid, "无工作区独立会话手机原话"]);
  const ack = c.relay.ackDelivery({
    deliveryId: sent.deliveryId,
    actor: "antigravity",
    sessionId: c.sid,
    status: "done",
    summary: "已收到独立会话手机消息",
    reply: "独立会话正式回复内容",
  });
  assert.equal(ack.ok, true);
  assert.equal(ack.delivery.reply, "独立会话正式回复内容");
});

if (process.platform === "win32") scenario("Windows 含空格路径的模拟批处理经隐藏系统命令行仅接收一次固定通知", async c => {
  const dir = join(c.home, "模拟 插件 folder");
  mkdirSync(dir);
  const launcher = join(dir, "agentapi.bat"), receipt = join(dir, "received.txt");
  writeFileSync(launcher, "@echo off\r\n" +
    ">>\"%~dp0received.txt\" echo %~1\r\n>>\"%~dp0received.txt\" echo %~2\r\n" +
    ">>\"%~dp0received.txt\" echo %~3\r\n>>\"%~dp0received.txt\" echo count=%~4\r\nexit /b 0\r\n", "ascii");
  assert.equal(findHostCommand(dir), launcher);
  let starts = 0;
  await c.start({ command: launcher, deliver: (cmd, d) => notify(cmd, d, (file, args, options) => {
    starts++;
    assert.equal(file, join(process.env.SystemRoot, "System32", "cmd.exe"));
    assert.equal(options.windowsHide, true);
    assert.equal(options.windowsVerbatimArguments, true);
    assert.equal(options.shell, false);
    assert.ok(args.at(-1).startsWith('""' + launcher + '" send-message '));
    return spawn(file, args, options);
  }) });
  const [first, again] = await Promise.all([c.send(), c.send()]);
  assert.equal(first.deliveryId, again.deliveryId);
  assert.equal(first.wake.state, "accepted");
  assert.equal((await c.send()).idempotent, true);
  const lines = readFileSync(receipt, "ascii").trim().split(/\r?\n/);
  assert.equal(starts, 1);
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.slice(0, 2), ["send-message", c.sid]);
  assert.ok(lines[2].includes(first.deliveryId) && !lines[2].includes(c.body.message));
  assert.ok(!lines[2].includes("Project key"));
  assert.equal(lines[3], "count=");
  const linked = () => c.relay.sendToSession({ ...c.body, idempotencyKey: "ticket" },
    { ticketId: "T-134", deliveryVersion: "private-version" });
  const [ticket, duplicate] = await Promise.all([linked(), linked()]);
  assert.equal(duplicate.deliveryId, ticket.deliveryId);
  assert.equal(ticket.wake.state, "accepted");
  const againLines = readFileSync(receipt, "ascii").trim().split(/\r?\n/).slice(4);
  assert.equal(starts, 2);
  assert.deepEqual(againLines.slice(0, 2), ["send-message", c.sid]);
  assert.equal(againLines.length, 4);
  assert.equal(againLines[3], "count=");
  const tag = { deliveryId: ticket.deliveryId, targetSessionId: c.sid, projectKey: projectKey(c.a), ticketId: "T-134" };
  assert.ok(againLines[2].includes("Project key " + tag.projectKey + " ticket T-134"));
  assert.ok(![c.body.message, c.a, "private-version"].some(s => againLines[2].includes(s)));
  for (const field of ["projectKey", "ticketId"]) {
    const r = invocation(launcher, { ...tag, [field]: tag[field] + " invalid" });
    assert.ok(!r.args.at(-1).includes("Project key"));
  }
});
