// Exercise the paired-phone API and its real receipt files. Only the app-server
// stdio peer and delivery transport are synthetic. No listener or child process.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createCodexMobile } from "../../daemon/codex-mobile.mjs";
import { closeCodexReadChannels, readCodexMobile } from "../../daemon/codex-mobile-read.mjs";
import { mobileCodexHistory, mobileCodexTurn } from "../../daemon/mobile-codex-target.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const user = text => ({ type: "userMessage", id: randomUUID(), content: [{ type: "text", text }] });
const answer = (text, phase = "final_answer") => ({ type: "agentMessage", id: randomUUID(), phase, text });
const progress = text => answer(text, "commentary");
const turn = (status, ...items) => ({ id: randomUUID(), status, items });
const dated = "来自手机 · 2026/12/30 12:52:32\nHi Codex";

function scenario(name, run) {
  test(name, async () => {
    const parent = realpathSync(tmpdir());
    const exoHome = mkdtempSync(join(parent, "exo-mobile-ux-"));
    const file = join(exoHome, "never-run.exe"), workspaceDir = join(exoHome, "books");
    const sessionId = randomUUID(), selected = { workspaceDir, sessionId, deviceId: "sample-phone" };
    const state = { turns: [], timeout: false, sent: [], reads: [] };
    const spawnChild = (binary, args) => {
      assert.equal(binary, file);
      assert.deepEqual(args, ["app-server", "--stdio"]);
      const child = new EventEmitter();
      child.stdin = new EventEmitter();
      child.stdout = new EventEmitter();
      child.stdout.setEncoding = encoding => assert.equal(encoding, "utf8");
      let watchdog;
      child.stdin.end = () => {
        clearTimeout(watchdog);
        queueMicrotask(() => child.emit("close", 0));
      };
      child.stdin.write = line => {
        const { method, id, params } = JSON.parse(line);
        if (method === "initialized") return;
        const turns = [...state.turns].reverse();
        const thread = { id: sessionId, cwd: workspaceDir, source: "vscode", name: "书目",
          status: { type: state.directoryStatus || (turns[0]?.status === "inProgress" ? "active" : "idle") } };
        let result;
        if (method === "initialize") result = {};
        else if (method === "thread/list") result = { data: [thread] };
        else {
          assert.equal(params.threadId, sessionId);
          if (method === "thread/read") result = { thread: state.independentStatus
            ? { ...thread, status: { type: state.independentStatus } } : thread };
          else if (method === "thread/turns/list") {
            result = { data: turns.map(({ id, status, completedAt }) => ({ id, status, completedAt })) };
          } else {
            assert.equal(method, "thread/items/list");
            if (state.timeout) {
              // Hold the synthetic pipe open past the reader's unref'ed deadline.
              watchdog = setTimeout(() => child.emit("close", 1), 1000);
              return;
            }
            result = { data: turns.flatMap(t => [...t.items].reverse().map(item => ({ turnId: t.id, item }))) };
          }
        }
        queueMicrotask(() => child.stdout.emit("data", JSON.stringify({ id, result }) + "\n"));
      };
      return child;
    };
    const read = async (binary, receipt) => {
      const result = await readCodexMobile(binary, receipt, spawnChild, state.timeout ? 40 : 3000);
      state.reads.push(result);
      return result;
    };
    const open = () => createCodexMobile({
      exoHome, file, spawnChild, read, allowed: dir => dir === workspaceDir,
      deliver: async (binary, input) => {
        assert.equal(binary, file);
        assert.equal(input.sessionId, sessionId);
        state.sent.push(input.text);
        return { state: "inserted", reason: "turn_steer" };
      },
    });
    try {
      mkdirSync(workspaceDir);
      let api = open();
      const send = async text => {
        const requestId = randomUUID();
        const receipt = await api.sendCodexMobile({ ...selected, text, requestId });
        assert.equal(receipt.ok, true);
        assert.ok(receipt.deliveryId);
        return { requestId, deliveryId: receipt.deliveryId, prompt: state.sent.at(-1) };
      };
      const check = ({ deliveryId, requestId }) => api.readCodexMobile({ ...selected, deliveryId, requestId });
      const history = async () => {
        const page = await api.historyCodexMobile(selected);
        assert.equal(page.ok, true);
        return page.messages;
      };
      const lookup = prompt => read(file, {
        targetSessionId: sessionId, deliveryId: "SD-mobileux-abc", expectedPrompt: prompt, promptFormat: "dated",
      });
      const restart = () => { closeCodexReadChannels(file, spawnChild); api = open(); };
      const current = () => api.historyCodexMobile(selected);
      const phone = {
        history: () => mobileCodexHistory(api, selected),
        check: ({ deliveryId, requestId }) => mobileCodexTurn(api, { ...selected, deliveryId, requestId, read: true }),
      };
      await run({ state, send, check, history, lookup, restart, current, phone });
    } finally {
      closeCodexReadChannels(file, spawnChild);
      const target = realpathSync(exoHome);
      assert.ok(target === exoHome && dirname(target) === parent);
      rmSync(target, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

function terminal(r, deliveryStatus) {
  assert.equal(r.ok, true);
  assert.equal(r.deliveryStatus, deliveryStatus);
  assert.equal(r.completed, true);
  assert.equal(r.queued, false);
  assert.ok(!r.partial);
}

scenario("已答后读超时，同进程可看答复，重开仍保留原号和终态", async ({ state, send, check, restart, phone }) => {
  const receipt = await send("校对完了吗");
  state.turns = [turn("completed", user(receipt.prompt), answer("第二页少一个字。"))];
  const first = await check(receipt);
  terminal(first, "replied");
  assert.equal(first.reply, "第二页少一个字。");
  state.timeout = true;
  const again = await check(receipt);
  terminal(again, "replied");
  assert.equal(again.reply, first.reply);
  restart();
  const reopened = await check(receipt);
  terminal(reopened, "replied");
  assert.equal(reopened.deliveryId, receipt.deliveryId);
  assert.equal(reopened.requestId, receipt.requestId);
  if (!reopened.reply) assert.equal(reopened.replyUnavailable, true);
  else assert.equal(reopened.reply, first.reply);
  assert.ok(state.reads.some(r => r.reason === "read_timeout"));
  const offline = await phone.check(receipt);
  terminal(offline, "replied");
  assert.equal(offline.replyUnavailable, true);
  assert.equal(offline.reply, "");
  state.timeout = false;
  const restored = await phone.check(receipt);
  terminal(restored, "replied");
  assert.equal(restored.reply, first.reply);
  assert.equal(restored.deliveryId, receipt.deliveryId);
  assert.ok(!restored.replyUnavailable);
  assert.equal(state.sent.length, 1);
});

for (const later of [false, true]) {
  scenario(later ? "同轮后续输入的答复不算前一条的回复" : "已结束但只有过程说明，手机不再一直等答复",
    async ({ state, send, check }) => {
      const receipt = await send("校对封面");
      state.turns = [turn("completed", user(receipt.prompt),
        ...(later ? [user("改看封底"), answer("封底已核对")] : [progress("正在核对")]))];
      const result = await check(receipt);
      const raw = state.reads.at(-1);
      assert.equal(raw.state, "completed");
      assert.equal(raw.reason, later ? "later_input" : "no_final_answer");
      assert.equal(raw.noReply, true);
      assert.ok(!raw.reply && !raw.partial);
      terminal(result, "completed_no_reply");
      assert.equal(result.noReply, true);
      assert.equal(result.reply, "");
    });
}

scenario("较早一轮已结束，最新一轮仍忙，分别看两张回执", async ({ state, send, check }) => {
  const older = await send("查目录"), latest = await send("查正文");
  state.turns = [turn("completed", user(older.prompt), answer("目录已核对。")),
    turn("inProgress", user(latest.prompt), progress("核对第三页"))];
  const done = await check(older);
  terminal(done, "replied");
  assert.equal(done.runState, "RUN_STATE_RUNNING");
  assert.equal(done.reply, "目录已核对。");
  assert.equal(state.reads.at(-1).turnStatus, "completed");
  assert.equal(state.reads.at(-1).latestTurnStatus, "inProgress");
  const busy = await check(latest);
  assert.equal(busy.deliveryStatus, "in_progress");
  assert.equal(busy.completed, false);
  assert.equal(busy.partial, true);
  assert.equal(busy.queued, false);
  assert.equal(busy.reply, "核对第三页");
});

scenario("目录仍报运行，历史按最新轮状态显示，手机收件端保留原号和来源", async ({ state, send, phone, current }) => {
  state.directoryStatus = "active";
  const sent = await send("看下这份报告");
  const pending = (await phone.history()).messages;
  assert.equal(pending.length, 1);
  assert.equal(pending[0].pendingSync, true);
  assert.equal(pending[0].origin, "mobile");
  state.turns = [turn("completed", user(sent.prompt), progress("正在查看"))];
  const done = await phone.check(sent);
  terminal(done, "completed_no_reply");
  assert.equal(done.reply, "");
  assert.equal(done.noReply, true);
  assert.equal((await current()).runState, "RUN_STATE_IDLE");
  const after = (await phone.history()).messages.filter(m => m.role === "user");
  assert.equal(after.length, 1);
  assert.equal(after[0].deliveryId, sent.deliveryId);
  assert.equal(after[0].requestId, sent.requestId);
  assert.equal(after[0].text, "看下这份报告");
  assert.equal(after[0].origin, "mobile");
  assert.ok(!after[0].pendingSync);
  state.directoryStatus = "idle";
  state.turns.push(turn("inProgress", user("下一件")));
  assert.equal((await current()).runState, "RUN_STATE_RUNNING");
});

scenario("独立读取未加载的桌面会话，目录可证实仍在运行，明确结束时以本轮为准", async ({ state, send, check, current, phone }) => {
  state.directoryStatus = "active";
  state.independentStatus = "notLoaded";
  const sent = await send("帮我看下第三页");
  state.turns = [turn("interrupted", user(sent.prompt), progress("正在查看"))];
  assert.equal((await current()).runState, "RUN_STATE_RUNNING");
  const working = await check(sent);
  assert.equal(working.runState, "RUN_STATE_RUNNING");
  assert.equal(working.completed, false);
  assert.equal(working.latestTurnStatus, undefined);
  assert.equal((await phone.history()).runState, "RUN_STATE_RUNNING");
  state.directoryStatus = "idle";
  assert.equal((await current()).runState, "RUN_STATE_UNKNOWN");
  state.directoryStatus = "active";
  state.turns[0].completedAt = 1700000000;
  assert.equal((await current()).runState, "RUN_STATE_IDLE");
  assert.equal((await check(sent)).runState, "RUN_STATE_IDLE");
  state.turns[0].status = "failed";
  assert.equal((await current()).runState, "RUN_STATE_ERROR");
  state.turns[0].status = "completed";
  assert.equal((await current()).runState, "RUN_STATE_IDLE");
});

for (const [status, notice, runState] of [
  ["interrupted", "本轮已停止", "RUN_STATE_IDLE"],
  ["failed", "本轮执行失败", "RUN_STATE_ERROR"],
]) {
  scenario(notice + "，不误报未送达，重启超时和下一轮都不改变原号", async ({ state, send, check, current, restart, phone }) => {
    state.directoryStatus = "active";
    state.independentStatus = "notLoaded";
    const sent = await send("请核对第五页");
    const original = turn("inProgress", user(sent.prompt), progress("正在检查第五页"));
    state.turns = [original];
    assert.equal((await check(sent)).deliveryStatus, "in_progress");
    Object.assign(original, {status, completedAt: 1700000000});
    for (const page of [await current(), await phone.history()]) {
      assert.equal(page.runState, runState);
      assert.equal(page.statusText, notice);
      assert.equal(page.messages.at(-1).text, "正在检查第五页");
    }
    const verify = receipt => {
      assert.equal(receipt.deliveryId, sent.deliveryId);
      assert.equal(receipt.requestId, sent.requestId);
      assert.equal(receipt.ok, false);
      assert.equal(receipt.reason, "turn_" + status);
      assert.equal(receipt.deliveryStatus, "failed");
      assert.equal(receipt.statusText, notice);
      assert.equal(receipt.queued, false);
      assert.equal(receipt.completed, false);
      assert.equal(receipt.partial, false);
    };
    verify(await check(sent));
    const transferred = await phone.check(sent);
    assert.equal(transferred.ok, true);
    assert.equal(transferred.deliveryId, sent.deliveryId);
    assert.equal(transferred.requestId, sent.requestId);
    assert.equal(transferred.state, "failed");
    assert.equal(transferred.completed, false);
    assert.equal(transferred.reply, "");
    assert.equal(transferred.statusText, notice);
    restart();
    state.timeout = true;
    verify(await check(sent));
    state.timeout = false;
    restart();
    state.turns.push(turn("inProgress", user("请核对第六页")));
    const page = await current();
    assert.equal(page.runState, "RUN_STATE_RUNNING");
    assert.equal(page.statusText, undefined);
    const old = await check(sent);
    verify(old);
    assert.equal(old.runState, "RUN_STATE_RUNNING");
    const prior = await phone.check(sent);
    assert.equal(prior.runState, "RUN_STATE_RUNNING");
    assert.equal(prior.statusText, notice);
    assert.equal(prior.state, "failed");
    assert.equal(prior.queued, false);
    assert.equal(state.sent.length, 1);
  });
}

scenario("尚未出现的新问题不能被过去同文或共享开头的气泡代领", async ({ state, send, history }) => {
  const text = "不要弄丢第几版。".repeat(8);
  const pending = await send(text);
  state.turns = [turn("completed", user(text), user(text + "另一版"), answer("旧答案"))];
  const users = (await history()).filter(m => m.role === "user");
  assert.equal(users.length, 3);
  assert.ok(users.slice(0, 2).every(m => !m.deliveryId));
  assert.equal(users[2].deliveryId, pending.deliveryId);
  assert.equal(users[2].pendingSync, true);
});

scenario("手机时间只从展示中去掉，回执仍须逐字核对原来信", async ({ state, history, lookup }) => {
  state.turns = [turn("completed", user(dated), answer("Hello"))];
  const [message] = await history();
  assert.equal(message.text, "Hi Codex");
  assert.equal(message.role, "user");
  assert.equal(message.origin, "mobile");
  assert.equal((await lookup(dated)).reply, "Hello");
  const wrong = await lookup(dated.replace("12:52:32", "12:52:33"));
  assert.ok(!wrong.reply && !wrong.noReply);
});

scenario("手机连发两条同文，原生历史各有一条，原号与答复不能互换", async ({ state, send, history, check }) => {
  const a = await send("再看一次"), b = await send("再看一次");
  assert.notEqual(a.prompt, b.prompt);
  state.turns = [turn("completed", user(a.prompt), answer("第一遍")), turn("completed", user(b.prompt), answer("第二遍"))];
  const users = (await history()).filter(m => m.role === "user");
  assert.deepEqual(users.map(m => [m.text, m.deliveryId, m.requestId]), [a, b].map(r => ["再看一次", r.deliveryId, r.requestId]));
  assert.ok(users.every(m => !m.pendingSync));
  assert.equal((await check(a)).reply, "第一遍");
  assert.equal((await check(b)).reply, "第二遍");
});

scenario("标准协作信只留正文和来源，普通引用与非日期行完整保留", async ({ state, history, phone, send }) => {
  const envelope = "外骨骼项目 29b1cf9436a30398（C:\\offline\\books）收到来自 antigravity 的协作消息 SD-my9ofere-v46n。\n\n" +
    "消息正文：\n请核对附录。\n\n请按 deliveryId=SD-my9ofere-v46n 核对并签收；属于当前项目已定分工且在项目目录安全范围内的协作任务请直接接力执行（涉及对外发布、付费或高危系统改动再请示机主），完成后用 reply 直接插入唤醒原会话（不排队）。";
  const quote = "举个原文例子\n" + envelope, prose = "来自手机 · 一篇随笔\n保留开头";
  state.turns = [turn("completed", user(envelope), user(quote), user(prose))];
  const messages = await history();
  assert.equal(messages.length, 3);
  const [relay] = messages;
  assert.equal(relay.text, "请核对附录。");
  assert.equal(relay.origin, "collaboration");
  assert.equal(relay.sourceLabel, "反重力");
  assert.equal(relay.role, "assistant");
  assert.equal(relay.phase, "commentary");
  const adapted = (await phone.history()).messages[0];
  assert.equal(adapted.relayMeta.deliveryId, "SD-my9ofere-v46n");
  assert.equal(adapted.relayMeta.senderName, "反重力");
  assert.equal(adapted.text, relay.text);
  assert.deepEqual(messages.filter(m => m.role === "user").map(m => m.text), [quote, prose]);

  // The relay looks like commentary in the UI, but is a separate input.
  const first = await send("只看第 1 页。");
  state.turns = [turn("completed", user(first.prompt), progress("在看"), user(envelope), answer(relay.text))];
  const reply = await phone.check(first);
  terminal(reply, "completed_no_reply");
  assert.equal(reply.reply, "");
  const view = (await phone.history()).messages;
  assert.deepEqual(view.filter(m => m.text === relay.text).map(m => [m.phase, !!m.relayMeta]), [
    ["commentary", true], ["final_answer", false],
  ]);
});

scenario("同轮重复过程稿让位给终稿，独立进度和另一轮同文仍可见", async ({ state, history }) => {
  state.turns = [
    turn("completed", user("第一轮"), progress("已校对标题。"), progress("一共两项。"), answer("一共两项。")),
    turn("completed", user("再来一次"), answer("一共两项。")),
  ];
  assert.deepEqual((await history()).filter(m => m.role === "assistant").map(m => [m.phase, m.text]), [
    ["commentary", "已校对标题。"], ["final_answer", "一共两项。"], ["final_answer", "一共两项。"],
  ]);
});
