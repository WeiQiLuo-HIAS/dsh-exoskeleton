// Only synthetic turns and an in-memory stdio peer. Never start Codex.
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { readCodexHistory, readCodexMobile } from "./codex-mobile-read.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const file = join(tmpdir(), "非实际程序", "codex.exe");
const deliveryId = "SD-example5-abc";
const expectedPrompt = "【ShellMind 手机来信 " + deliveryId + "】\n只核对这个结果";
const d = { deliveryId, expectedPrompt, targetSessionId: randomUUID() };
const turnId = randomUUID(), otherId = randomUUID();
const agent = (text, phase = "final_answer", extra = {}) => ({ type: "agentMessage", phase, text, ...extra });
const user = (text = expectedPrompt) => ({ type: "userMessage", content: [{ type: "text", text }] });
const row = (item, id = turnId) => ({ turnId: id, item });
const page = (...items) => items.map(item => row(item));

test("纯正文同文直插按原号、轮次与全文核对，不能串回执", async () => {
  const text = "请继续，原话 SD-123 保留";
  const input = {...d, expectedPrompt:text, promptFormat:"plain",expectedTurnId:turnId};
  const read = (extra, change={}) => peer({pages:[page(agent("收到"),{...user(text),...extra})]}).read({...input,...change});
  assert.equal((await read({clientUserMessageId:deliveryId})).reply,"收到");
  for (const mismatch of [{},{clientUserMessageId:"other"},{clientUserMessageId:deliveryId,content:user("别的").content}])
    assert.equal((await read(mismatch)).state,"pending");
  assert.equal((await read({id:deliveryId},{expectedTurnId:otherId})).state,"pending");
  assert.equal((await read({},{startsTurn:true})).reply,"收到");
  const duplicate = peer({pages:[page(agent("后一次回答"),user(text)),page(agent("原回答"),user(text))]});
  assert.equal((await duplicate.read({...input,startsTurn:true})).reply,"原回答");
});

function peer(options = {}) {
  const writes = [], calls = [];
  let ended = false;
  const fake = (...args) => {
    calls.push(args);
    if (options.fail === "spawn") throw Error("private");
    const proc = new EventEmitter();
    proc.stdin = new EventEmitter();
    proc.stdout = new EventEmitter();
    proc.stdout.setEncoding = enc => assert.equal(enc, "utf8");
    proc.stdin.end = () => { ended = true; queueMicrotask(() => proc.emit("close", 0)); };
    proc.stdin.write = line => {
      const r = JSON.parse(line);
      writes.push(r);
      if (r.method === "initialized") return;
      queueMicrotask(() => {
        const emit = str => proc.stdout.emit("data", str);
        if (options.fail === "close") return proc.emit("close", 1);
        if (options.fail === "hang") return;
        if (options.fail === "invalid") return emit("private!\n");
        if (options.fail === "oversize") return emit("x".repeat(13 * 1024 * 1024));
        if (options.fail === r.method) return emit(JSON.stringify({ id: r.id, error: { code: -32601, message: "private" } }) + "\n");
        const pageNo = r.params.cursor?.startsWith("opaque-") ? Number(r.params.cursor.substring(7)) : 0;
        let result;
        if (r.method === "initialize") result = {};
        if (r.method === "thread/read") result = { thread: {
          id: options.wrong ? randomUUID() : d.targetSessionId, status: { type: options.threadStatus || "notLoaded" },
          preview: "private", turns: [{ private: "private" }],
        } };
        if (r.method === "thread/turns/list") result = { data: options.headers || [
          { id: turnId, status: options.status || "completed", completedAt: options.completedAt ?? null },
        ] };
        if (r.method === "thread/items/list") {
          const pages = options.pages || [page(agent("可见答复"), user())];
          result = { data: pages[pageNo] || [], nextCursor: options.loop ? "loop" :
            pageNo + 1 < pages.length ? "opaque-" + String(pageNo + 1) : null };
        }
        const payload = JSON.stringify({ id: r.id, result });
        emit('{"method":"notification","params":{"text":"private"}}\n' + payload.slice(0, 10));
        emit(payload.slice(10) + "\r\n");
      });
    };
    return proc;
  };
  return {
    calls, writes, ended: () => ended,
    read: (data = d, path = file) => readCodexMobile(path, data, fake, options.fail === "hang" ? 4 : 3000),
    history: (data = d, path = file) => readCodexHistory(path, data, fake, options.fail === "hang" ? 4 : 3000),
  };
}

test("Codex 手机收据只请求指定线程的头与分页条目，不传正文、提示、项目、其他线程或凭据", async () => {
  const p = peer({ pages: [page(agent("    本次答复\n", "final_answer", { delivery: "async" })),
    page({ type: "reasoning", text: "private" }, user("\n" + expectedPrompt.replace("\n", "\r\n") + "\n"))] });
  const result = await p.read();
  assert.deepEqual(result, { state: "replied", reason: "final_answer", reply: "    本次答复\n",
    threadStatus: "notLoaded", turnStatus: "completed", latestTurnStatus: "completed" });
  assert.equal(p.calls.length, 1);
  assert.deepEqual(p.calls[0], [file, ["app-server", "--stdio"], { windowsHide: true, shell: false, stdio: ["pipe", "pipe", "ignore"] }]);
  assert.deepEqual(p.writes.map(r => r.method), ["initialize", "initialized", "thread/read", "thread/turns/list", "thread/items/list", "thread/items/list"]);
  assert.ok(p.writes.slice(2).every(r => r.params.threadId === d.targetSessionId));
  assert.equal(p.writes[2].params.includeTurns, false);
  assert.equal(p.writes[3].params.itemsView, "notLoaded");
  assert.equal(p.writes.at(-1).params.cursor, "opaque-1");
  assert.ok(!JSON.stringify(p.writes).includes(deliveryId));
  assert.ok(p.ended());
});

test("UUID 错误、缺少完整提示、投递号不同和本机程序不可用均不启动", async () => {
  const p = peer();
  for (const delta of [{ expectedPrompt: "" }, { expectedPrompt: "其他" }, { deliveryId: "SD-" }, { targetSessionId: "x" }]) {
    assert.equal((await p.read({ ...d, ...delta })).state, "rejected");
  }
  assert.equal((await p.read(d, "codex")).state, "unavailable");
  assert.equal(p.calls.length, 0);
  const wrong = peer({ wrong: true });
  assert.equal((await wrong.read()).reason, "wrong_thread");
  assert.equal(wrong.writes.length, 3);
});

test("匹配整段提示，下一次用户输入、上一轮、工具条目和推理均不可作为答复", async () => {
  for (const data of [
    page(agent("private"), user("引用 " + expectedPrompt)),
    page(agent("private"), user(expectedPrompt + " 补充")),
    page(agent("private"), user("新任务"), user()),
    page(user(), agent("private")),
    [row(agent("private"), otherId), row(user())],
    page({ type: "reasoning", text: "private" }, { type: "functionCallOutput", text: "private" }, user()),
    page(agent("private"), { ...user(), content: [...user().content, { type: "image", url: "private" }] }),
  ]) {
    const r = await peer({ pages: [data] }).read();
    assert.equal(r.state, "pending");
    assert.ok(!r.reply && !JSON.stringify(r).includes("private"));
  }
});

test("只取该轮同一消息段的最后一条可见进度，并明确标为未完成", async () => {
  const r = await peer({ status: "inProgress", threadStatus: "active", pages: [
    page(agent("private"), user("另一个问题"), agent("最近进度", "commentary"), agent("更早", "partial_answer"), user()),
  ] }).read();
  assert.equal(r.reply, "最近进度");
  assert.equal(r.partial, true);
  assert.equal(r.state, "pending");
  const noFinal = await peer({ pages: [page(agent("进度", "commentary"), user())] }).read();
  assert.equal(noFinal.state, "pending");
  assert.ok(!noFinal.reply);
});

test("桌面并行运行时未加载进程的 interrupted 空完成时间不推断真实失败，正式异步回复仍可读", async () => {
  const r = await peer({ status: "interrupted", pages: [page(agent("已答", "final_answer", { delivery: "async" }), user())] }).read();
  assert.equal(r.state, "replied");
  assert.equal(r.reply, "已答");
  const waiting = await peer({ status: "interrupted", pages: [page(user())] }).read();
  assert.equal(waiting.state, "pending");
  assert.equal(waiting.reason, "turn_unconfirmed");
  for (const status of ["interrupted", "failed"]) {
    const stop = await peer({ status, completedAt: 1700000000 }).read();
    assert.equal(stop.state, "failed");
    assert.ok(!stop.reply);
  }
});

test("按目标轮次独立判断，同时保留最新轮次状态，不泄露隐藏文本", async () => {
  const headers = [{ id: otherId, status: "inProgress" }, { id: turnId, status: "completed" }];
  const r = await peer({ headers }).read();
  assert.equal(r.turnStatus, "completed");
  assert.equal(r.latestTurnStatus, "inProgress");
  assert.equal(r.state, "replied");
  for (const extra of [{ moderation: { moderated: true } }, { moderation: { display: { mode: "hide" } } },
    { moderation: { display: { mode: "block" } } }, { phase: "private" }, { delivery: "unknown" }]) {
    const p = peer({ pages: [page(agent("private", "final_answer", extra), agent("更早"), user())] });
    const out = await p.read();
    assert.equal(out.reason, "reply_not_visible");
    assert.ok(!out.reply && !JSON.stringify(out).includes("private"));
  }
});

test("未找到、游标循环、超量、超时、协议缺失和进程关闭不展示原始错误且不发信", async () => {
  for (const fail of ["spawn", "close", "invalid", "oversize", "hang", "thread/items/list", "thread/turns/list", "thread/read"]) {
    const p = peer({ fail });
    const r = await p.read();
    assert.equal(r.state, "unavailable", fail);
    assert.ok(!JSON.stringify(r).includes("private"));
    if (fail !== "spawn" && fail !== "close") assert.ok(p.ended());
  }
  const loop = await peer({ pages: [[]], loop: true }).read();
  assert.equal(loop.reason, "history_limit");
  const large = await peer({ pages: [page(agent("字".repeat(64001)), user())] }).read();
  assert.equal(large.reason, "reply_too_large");
});

const msg = (item, id = randomUUID()) => row({ ...item, id });

test("手机历史保留用户、进度、异步正式答复的换行和完整代码块，忽略隐藏、内部及附件来源", async () => {
  const text = "  Markdown\n\n```js\n  const example = 2;\n```\n\n";
  const input = user("用户原始问题");
  input.content.push({ type: "image", path: "private" });
  const p = peer({ pages: [[
    msg(agent("private", "final_answer", { moderation: { display: { mode: "hide" } } })),
    msg(agent("private", "final_answer", { moderation: { moderated: true } })),
    msg(agent(text, "final_answer", { delivery: "async", fileEnvironment: { path: "private" } })),
    msg(agent("partial", "partial_answer")),
    msg(agent("进度", "commentary")),
    msg({ type: "reasoning", text: "private" }), msg({ type: "functionCallOutput", text: "private" }),
    msg({ type: "hookPrompt", text: "private" }), msg({ type: "userMessage", content: [{ type: "audio", url: "private" }] }),
    msg(input),
  ]] });
  const r = await p.history();
  assert.equal(r.ok, true);
  assert.deepEqual(r.messages.map(m => [m.role, m.phase, m.text]), [
    ["user", "user", "用户原始问题"], ["assistant", "commentary", "进度"],
    ["assistant", "commentary", "partial"], ["assistant", "final_answer", text],
  ]);
  assert.ok(r.messages.every(m => typeof m.id === "string" && Object.keys(m).length === 4));
  assert.equal(new Set(r.messages.map(m => m.id)).size, 4);
  assert.ok(!JSON.stringify(r).includes("private"));
  assert.equal(r.nextCursor, undefined);
  assert.deepEqual(p.writes.map(r => r.method), ["initialize", "initialized", "thread/read", "thread/items/list"]);
});

test("历史分页含多段旧工具输出，游标跨服务调用 24、24、3 条，不串同名会话，不漏不重", async () => {
  const rows = Array.from({ length: 51 }, (_, k) => msg(agent("可见 " + (51 - k))));
  const options = { pages: [rows.slice(0, 17), [msg({ type: "reasoning", text: "private" })], rows.slice(17)] };
  const query = cursor => peer(options).history({ targetSessionId: d.targetSessionId, cursor });
  const first = await query();
  assert.ok(first.nextCursor && !first.nextCursor.includes("opaque-"));
  const bad = peer(options);
  assert.equal((await bad.history({ targetSessionId: randomUUID(), cursor: first.nextCursor })).reason, "invalid_cursor");
  assert.equal((await bad.history({ targetSessionId: d.targetSessionId, cursor: "opaque-1" })).reason, "invalid_cursor");
  assert.equal(bad.calls.length, 0);
  const second = await query(first.nextCursor);
  const last = await query(second.nextCursor);
  assert.deepEqual((await query(first.nextCursor)).messages, second.messages);
  assert.deepEqual([first.messages.length, second.messages.length, last.messages.length], [24, 24, 3]);
  assert.ok(!last.nextCursor);
  assert.deepEqual([...last.messages, ...second.messages, ...first.messages].map(m => m.text),
    rows.map(r => r.item.text).reverse());
});

test("历史长消息保持整条不截断，锚点改变不跳至另一段，失效时明确返回失败", async () => {
  const text = "中文".repeat(40000);
  const items = [msg(agent(text)), msg(agent(text + "\n二"))];
  const first = await peer({ pages: [items] }).history();
  assert.equal(first.messages.length, 1);
  assert.equal(first.messages[0].text, text);
  const query = { targetSessionId: d.targetSessionId, cursor: first.nextCursor };
  const second = await peer({ pages: [items] }).history(query);
  assert.equal(second.messages[0].text, text + "\n二");
  const invalid = await peer({ pages: [[msg(agent("private"))]] }).history(query);
  assert.deepEqual(invalid, { ok: false, messages: [], reason: "stale_cursor" });
  for (const options of [{ wrong: true }, { fail: "invalid" }, { fail: "hang" }, { fail: "thread/items/list" }]) {
    const r = await peer(options).history();
    assert.equal(r.ok, false);
    assert.deepEqual(r.messages, []);
  }
});
