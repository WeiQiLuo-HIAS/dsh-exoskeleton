import assert from "node:assert/strict";
import { confirmResponse } from "./response.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const threadId = "original";
const priorTurnId = "prior";
const requestId = "request-01";
const newTurn = "new-turn";
const idle = { id: threadId, status: { type: "idle" } };
const history = { data: [{ id: priorTurnId, status: "completed" }] };
const start = { turn: { id: newTurn, status: "inProgress" } };
const event = (method, params) => ({ method, params: { threadId, ...params } });
const item = (data, method = "item/completed") => event(method, { turnId: newTurn, item: data });
const done = (props = {}) => event("turn/completed", {
  turn: { id: newTurn, status: "completed", items: [], ...props },
});
const input = (params, props = {}) => ({
  type: "userMessage", id: "user-item", clientUserMessageId: requestId, content: params.input, ...props,
});
const answer = (props = {}) => ({
  type: "agentMessage", id: "reply-item", phase: "final_answer", text: "模拟回复不保存", ...props,
});
const normal = params => [item(input(params)), item(answer()), done()];

// No process, host, storage or network. Each instance has exactly one simulated subscription.
function fixture(options = {}) {
  let listener, reads = 0, closed = 0;
  const calls = [], turns = [];
  const emit = e => listener?.(e);
  const run = (overrides = {}) => confirmResponse({
    threadId, priorTurnId, requestId, networkPassed: true, timeoutMs: 1000,
    onTurn: id => turns.push(id),
    subscribe(fn) {
      listener = fn;
      return () => { listener = undefined; closed++; };
    },
    async rpc(method, params) {
      calls.push({ method, params });
      if (options.reject === method) throw new Error("私有报错不可回显");
      if (method === "thread/read") {
        reads++;
        return { thread: reads > 1 ? options.second ?? idle : options.original ?? idle };
      }
      if (method === "thread/resume") return { thread: options.resumed ?? idle };
      if (method === "thread/turns/list") {
        options.beforeSend?.(emit);
        return options.history ?? history;
      }
      if (method === "turn/start") {
        (options.events ?? normal)(params).forEach(emit);
        return options.start ?? start;
      }
      throw new Error("意外方法");
    },
    ...overrides,
  });
  return {
    run, emit, calls, turns, closed: () => closed, methods: () => calls.map(c => c.method),
    attempts: () => calls.filter(c => c.method === "turn/start"),
  };
}

test("同桥先订阅，乱序早到的完整回证须等 turn/start 确认，只留轮号", async () => {
  const f = fixture({ events: p => [
    event("turn/started", { turn: { id: newTurn } }),
    event("thread/status/changed", { status: { type: "active", activeFlags: [] } }),
    item(input(p), "item/started"), item(input(p)), item(answer({ phase: "commentary" })),
    item(answer()), done({ items: [input(p), answer()] }),
  ] });
  const result = await f.run();
  assert.deepEqual(result, { ok: true, threadRestored: true, attempted: true, turnId: newTurn });
  assert.deepEqual(f.methods(), ["thread/read", "thread/turns/list", "turn/start"]);
  assert.deepEqual(f.calls[0].params, { threadId, includeTurns: false });
  assert.deepEqual(f.calls[1].params, { threadId, limit: 1, sortDirection: "desc", itemsView: "notLoaded" });
  const sent = f.attempts()[0].params;
  assert.equal(sent.threadId, threadId);
  assert.equal(sent.clientUserMessageId, requestId);
  assert.equal(sent.input.length, 1);
  assert.match(sent.input[0].text, /已重开 Codex.*新后台.*独立网络诊断的长连接握手已通过（HTTP 101）.*一句话.*原会话已能回复.*不调用工具.*不再重启/);
  assert.deepEqual(f.turns, [newTurn]);
  assert.equal(f.closed(), 1);
});

test("未载入仅原号恢复一次并复读，空历史允许新轮，诊断未通过不报通过", async () => {
  const f = fixture({
    original: { id: threadId, status: { type: "notLoaded" } }, history: { data: [] },
    events: p => [item(answer()), done({ items: [input(p, { clientUserMessageId: undefined }), answer()] })],
  });
  const result = await f.run({ priorTurnId: null, networkPassed: false });
  assert.equal(result.ok, true);
  assert.deepEqual(f.methods(), ["thread/read", "thread/resume", "thread/read", "thread/turns/list", "turn/start"]);
  assert.deepEqual(f.calls[1].params, { threadId, excludeTurns: true });
  assert.match(f.attempts()[0].params.input[0].text, /独立网络诊断的长连接握手未获确认/);
  assert.doesNotMatch(f.attempts()[0].params.input[0].text, /HTTP 101|代理/);
});

test("有结束时间的中断可接回，回执后仅观察原会话对应的回复", async () => {
  const f = fixture({
    history: { data: [{ id: priorTurnId, status: "interrupted", completedAt: 10 }] },
    events: () => [],
  });
  const result = await f.run({ onTurn(id) {
    f.turns.push(id);
    f.emit({ method: "turn/completed", params: { threadId: "unrelated", turn: { id: "other" } } });
    normal(f.attempts()[0].params).forEach(f.emit);
  } });
  assert.deepEqual(f.turns, [newTurn]);
  assert.equal(result.ok, true);
  assert.equal(f.closed(), 1);
});

test("活跃、等待审批、系统错误、身份异常、不接受输入和恢复漂移均不发", async () => {
  const unloaded = { id: threadId, status: { type: "notLoaded" } };
  const wrong = { ...idle, id: "other" };
  for (const options of [
    { original: wrong }, { original: { ...idle, canAcceptDirectInput: false } },
    { original: { ...idle, status: { type: "systemError" } } },
    { original: { ...idle, status: { type: "active" } } },
    { original: { ...idle, status: { type: "active", activeFlags: ["waitingOnApproval"] } } },
    { original: unloaded, resumed: wrong }, { original: unloaded, second: wrong },
    { original: unloaded, second: unloaded }, { original: unloaded, reject: "thread/resume" },
  ]) {
    const f = fixture(options);
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(result.attempted, false);
    assert.equal(f.attempts().length, 0);
    assert.equal(f.closed(), 1);
    assert.doesNotMatch(result.reason, /私有报错/);
  }
});

test("最新轮变动、缺失、未结束或仅推断中断均不发", async () => {
  for (const rows of [
    [], null, [{ id: "changed", status: "completed" }],
    [{ id: priorTurnId, status: "inProgress" }], [{ id: priorTurnId, status: "interrupted" }],
    [{ id: priorTurnId, status: "interrupted", completedAt: 0 }],
    [{ id: priorTurnId, status: "failed" }], [{ id: priorTurnId, status: "completed", error: {} }],
  ]) {
    const f = fixture({ history: { data: rows } });
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(result.attempted, false);
    assert.deepEqual(f.methods(), ["thread/read", "thread/turns/list"]);
  }
});

test("读取间有插话、活跃变化或观察丢失，拒绝进入发送", async () => {
  for (const e of [null, { method: "mux/closed" }, event("thread/closed"),
    event("thread/status/changed", { status: { type: "active" } }),
    event("turn/started", { turn: { id: "other" } }), item({ type: "userMessage" })]) {
    const f = fixture({ beforeSend: emit => emit(e) });
    assert.equal((await f.run()).ok, false);
    assert.equal(f.attempts().length, 0);
    assert.equal(f.closed(), 1);
  }
});

test("同轮混入其他输入、错误归属、旧轮和错误启动回执拒绝认领，不重试", async () => {
  for (const events of [
    p => [item(input(p, { clientUserMessageId: "other" })), item(answer()), done()],
    p => [item(input(p, { content: [{ type: "text", text: "无关消息" }] })), item(answer()), done()],
    p => [item(input(p)), item(input(p, { id: "second" })), item(answer()), done()],
    p => [item(input(p)), item(answer()), done({ items: [input(p), input(p)] })],
    p => [done({ items: [answer(), input(p)] })],
    p => [item(input(p)), item(answer()), done({ id: priorTurnId })],
    p => [item(input(p)), item(answer()), done({ id: "another" })],
    () => [item(answer()), done()],
  ]) {
    const f = fixture({ events });
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(result.attempted, true);
    assert.equal(f.attempts().length, 1);
    assert.doesNotMatch(JSON.stringify(result), /模拟回复|无关消息/);
  }
  for (const response of [{}, { turn: { id: "another" } }, { turn: { id: priorTurnId } }]) {
    const f = fixture({ start: response });
    assert.equal((await f.run()).ok, false);
    assert.deepEqual(f.turns, []);
    assert.equal(f.attempts().length, 1);
  }
});

test("进度、隐藏回复、异步消息、空文本、工具操作、失败轮或断桥均不能证明回复", async () => {
  for (const e of [
    item(answer({ phase: "commentary" })), item(answer({ text: "  " })),
    item(answer({ moderation: { moderated: true } })), item(answer({ moderation: { display: { mode: "hide" } } })),
    item(answer({ delivery: "async" })), item({ type: "commandExecution" }),
    done({ status: "failed" }), done({ status: "interrupted" }), done({ error: {} }),
    { method: "mux/error" }, null,
  ]) {
    const f = fixture({ events: p => [item(input(p)), e, done()] });
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(f.attempts().length, 1);
    assert.equal(f.closed(), 1);
    assert.doesNotMatch(JSON.stringify(result), /模拟回复/);
  }
});

test("调用失败、启动回执丢失和观察超时均不重发", async () => {
  for (const options of [{ reject: "turn/start" }, { events: () => [] }, { events: () => [item(answer())] }]) {
    const f = fixture(options);
    const result = await f.run({ timeoutMs: 30 });
    assert.equal(result.ok, false);
    assert.equal(result.attempted, true);
    assert.equal(f.attempts().length, 1);
    assert.equal(f.closed(), 1);
    assert.doesNotMatch(result.reason, /私有报错/);
  }
});

test("超时使检查永久停止，即使迟到的读取恢复也不继续调用", async () => {
  const f = fixture();
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const methods = [];
  const result = await f.run({ timeoutMs: 20, rpc: name => { methods.push(name); return pending; } });
  finish({ thread: idle });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(result.ok, false);
  assert.equal(result.attempted, false);
  assert.deepEqual(methods, ["thread/read"]);
  assert.equal(f.closed(), 1);
});

test("先验信息或订阅条件不足时没有任何宿主操作", async () => {
  for (const args of [{ requestId: "" }, { threadId: "" }, { priorTurnId: {} },
    { subscribe: () => undefined }, { timeoutMs: -1 }]) {
    const f = fixture();
    const result = await f.run(args);
    assert.equal(result.ok, false);
    assert.deepEqual(f.methods(), []);
  }
});
