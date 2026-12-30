import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordFor, untilReady, readStatus } from "./records.mjs";
import { requestRestart } from "./handoff.mjs";
import { hostCommand } from "./cli.mjs";
import { acquireSingleInstanceGate } from "../single-instance-gate.mjs";
import { readActivity } from "./activity.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

async function isolate(fn) {
  const home = mkdtempSync(join(tmpdir(), "exo-0086-"));
  try {
    const opts = { home, host: "codex", requestId: "TEST-1", threadId: "me", task: "只在测试里交接" };
    await fn(opts, recordFor(opts));
  } finally { rmSync(home, { recursive: true, force: true }); }
}
const pre = (extra = {}) => ({ open: async () => ({
  activity: async () => ({ threadId: "me", turnId: "turn", loaded: 3, cwd: "test-folder", ...extra }),
  inspect: async () => ({ windowReady: true }), dispose() {},
}) });
test("只读 help、无原号、冲突操作、未知宿主和拼错参数不会写入或调宿主", () => isolate(async opts => {
  const env = { EXOSKELETON_HOME: opts.home };
  assert.ok((await hostCommand(["restart", "--help"], env)).help.includes("只读预检"));
  for (const args of [
    ["restart", "codex", "--execute", "--dry-run"], ["restart", "codex", "--exceute"],
    ["restart", "all"], ["status", "codex", "--request-id", "../unsafe"],
    ["status", "codex", "--execute"], ["status", "codex", "--request-id", opts.requestId],
  ]) await assert.rejects(hostCommand(args, env));
  assert.deepEqual(readdirSync(opts.home), []);
}));

test("当前回合可交接，原号只启动一次，进程结束后仍能离线回查", () => isolate(async (opts, record) => {
  let starts = 0, child;
  async function run(input) {
    assert.deepEqual(Object.keys(input).sort(), ["home", "host", "requestId"]);
    starts++;
    const job = record.read();
    assert.equal(job.task, opts.task);
    assert.equal(job.workspaceDir, "test-folder");
    assert.equal(job.threadId, "me");
    assert.equal(job.turnId, "turn");
    record.update(job, { phase: "ready", workerPid: 901 });
    child = untilReady(() => record.approved(901)).then(() =>
      record.update(job, { phase: "verified", ok: true, finishedAt: Date.now() }));
    return 901;
  }
  const result = await requestRestart(pre({ callerActive: true }), opts, run);
  await child;
  assert.equal(result.ok, true);
  assert.equal((await requestRestart(pre(), opts, run)).replay, true);
  await assert.rejects(requestRestart(pre(), { ...opts, threadId: "other" }, run), /其他任务/);
  await assert.rejects(requestRestart(pre(), { ...opts, task: "changed" }, run), /其他任务/);
  assert.equal(starts, 1);
  assert.deepEqual(await hostCommand(["status", opts.host, "--request-id", opts.requestId],
    { EXOSKELETON_HOME: opts.home }), result);
}));

test("两个同时发起的同号最多创一份任务；接手进程错配没有执行许可", () => isolate(async (opts, record) => {
  let starts = 0;
  const go = () => requestRestart(pre(), opts, async () => {
    starts++;
    record.update(record.read(), { phase: "ready", workerPid: 901 });
    return 900;
  });
  await Promise.allSettled([go(), go()]);
  assert.equal(starts, 1);
  assert.equal(record.approved(901), false);
  assert.equal(record.approved(900), false);
  assert.equal((await readStatus(opts)).phase, "incomplete");
  assert.equal(record.read().phase, "ready");
}));

test("接手程序启动失败不可重放，也不向失联的旧程序补授权", () => isolate(async (opts, record) => {
  let calls = 0;
  const request = () => requestRestart(pre(), opts, () => { calls++; throw Error("not started"); });
  await assert.rejects(request(), /not started/);
  assert.equal((await request()).phase, "stopped");
  assert.equal(calls, 1);
  assert.equal(record.approved(900), false);
}));

test("临时助手与其他任务忙的情况不能交出许可，不写任务", () => isolate(async opts => {
  let called = false;
  for (const state of [{ callerProblem: "助手" }, { busyOthers: 2 }, { unverified: 1 }, { turnId: "" }]) {
    await assert.rejects(requestRestart(pre(state), opts, () => { called = true; }));
  }
  assert.deepEqual(readdirSync(opts.home), []);
  assert.equal(called, false);
}));

test("同一宿主在不同请求号之间互斥，异常退出不把历史状态当进行中", () => isolate(async (opts, record) => {
  record.create({ task: opts.task });
  record.update(record.read(), { phase: "waiting_idle", workerPid: process.pid });
  const gate = await acquireSingleInstanceGate({ exoHome: record.root, getInfo: () => ({ pid: process.pid, requestId: opts.requestId }) });
  try {
    assert.equal((await readStatus(opts)).phase, "waiting_idle");
    await assert.rejects(acquireSingleInstanceGate({ exoHome: record.root }), { code: "EEXOSKELETON_ALREADY_RUNNING" });
  } finally { await gate.release(); }
  assert.equal((await readStatus(opts)).phase, "incomplete");
}));

function paged({ extra, page, preferred } = {}) {
  let visits = 0;
  return async (method, p) => {
    if (method === "thread/loaded/list") {
      if (!p.cursor) return { data: ["me"], nextCursor: "next" };
      return page?.(++visits) || { data: ["peer", "child"] };
    }
    if (method === "thread/read") {
      assert.equal(p.includeTurns, false);
      return { thread: { id: p.threadId, path: "persisted", status: { type: "idle" },
        ...(p.threadId === "child" ? extra : p.threadId === "me" ? preferred : {}) } };
    }
    assert.equal(method, "thread/turns/list");
    assert.equal(p.itemsView, "notLoaded");
    return { data: [{ id: "caller", status: "completed" }] };
  };
}
test("核对已载入的所有页，其他项目和子助手都计入，状态未知不得判闲", async () => {
  const child = { status: { type: "active" }, canAcceptDirectInput: false };
  const info = await readActivity(paged({ extra: child }), "me");
  assert.equal(info.loaded, 3);
  assert.equal(info.busyOthers, 1);
  assert.equal((await readActivity(paged({ extra: { status: { type: "notLoaded" } } }), "me")).unverified, 1);
  const tmp = await readActivity(paged({ extra: child, preferred: { ephemeral: true } }), "me");
  assert.equal(tmp.busyOthers, 1);
  assert.match(tmp.callerProblem, /临时助手/);
  assert.match((await readActivity(paged(), "")).callerProblem, /原会话/);
});
test("翻页卡住、重复、会话临时变动均中止", async () => {
  for (const page of [
    () => ({ data: [], nextCursor: "next" }), () => ({ data: ["me"] }), () => ({}),
    visit => visit === 1 ? { data: ["peer"] } : { data: ["child"] },
  ]) await assert.rejects(readActivity(paged({ page }), "me"));
});
