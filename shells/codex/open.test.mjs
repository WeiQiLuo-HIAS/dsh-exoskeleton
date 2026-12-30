import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { call, tools } from "./adapter.mjs";

// Runs standalone in the thin shell and in the repository's Vitest suite.
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const query = {
  workspaceDir: resolve(fileURLToPath(new URL(".", import.meta.url))),
  targetHostId: "gptwork",
  model: "GPT-6.3 Astra",
  sessionMode: "persistent",
  requestId: "handoff-1",
};
const create = { ...query, message: "读完交接后说出下一步。", title: "交接" };
const ack = { ...query, ok: true, accountScope: "current", state: "pending", ready: false };
const ready = {
  ...ack, state: "ready", ready: true, sessionId: "session-1",
  firstReply: "先在隔离工作区回放项目切换。", nativeVisible: true, inputReady: true, contextAccepted: true,
};

test("同一交接从创建到就绪只投递一次正文，状态查询不重发", async () => {
  const requests = [];
  const api = async (path, body) => {
    requests.push({ path, body });
    return requests.length === 1 ? ack : { ...ready, message: "不应回显的交接正文" };
  };
  const first = await call("exo_open", create, api);
  assert.equal(first.ready, false);
  const final = await call("exo_open_status", query, api);
  assert.equal(final.ready, true);
  assert.equal(final.firstReply, ready.firstReply);
  assert.equal(final.sessionId, ready.sessionId);
  assert.equal("message" in final, false);
  const fixed = { accountScope: "current", fromHost: "codex" };
  assert.deepEqual(requests, [
    { path: "/api/exoskeleton/sessions/open", body: { ...create, ...fixed } },
    { path: "/api/exoskeleton/sessions/open-status", body: { ...query, ...fixed } },
  ]);
});

test("宿主不支持和结果不确定时不改投、不报就绪", async () => {
  const paths = [];
  await assert.rejects(call("exo_open", create, async (path) => {
    paths.push(path);
    return { ok: false, error: "目标宿主不支持新建" };
  }), /不支持新建/);
  assert.deepEqual(paths, ["/api/exoskeleton/sessions/open"]);
  const result = await call("exo_open_status", query, async () => ({
    ...ack, state: "uncertain", reason: "timeout", firstReply: "未经核实",
  }));
  assert.equal(result.ready, false);
  assert.equal(result.reason, "timeout");
  assert.equal("firstReply" in result, false);
});

test("拒绝错项目、错账号、错目标、错误模式及缺少实证的回执", async () => {
  for (const invalid of [
    { workspaceDir: resolve(query.workspaceDir, "..") }, { accountScope: "other" },
    { targetHostId: "dsh" }, { model: "another" }, { sessionMode: "default" },
    { requestId: "handoff-2" }, { ready: false }, { state: "unknown" }, { sessionId: " " },
    { nativeVisible: false }, { inputReady: false }, { contextAccepted: undefined }, { firstReply: "\n" },
  ]) {
    await assert.rejects(call("exo_open_status", query, async () => ({ ...ready, ...invalid })));
  }
});

test("无效字段、指定其他账号、向只读入口传写参数均在请求前拒绝", async () => {
  let calls = 0;
  const api = async () => { calls++; return ready; };
  for (const invalid of [
    { workspaceDir: "." }, { workspaceDir: fileURLToPath(import.meta.url) },
    { accountScope: "other" }, { requestId: "no space" }, { requestId: "a".repeat(101) },
    { targetHostId: "GPT" }, { model: "x".repeat(101) }, { sessionMode: " " },
    { message: "x".repeat(16001) }, { title: "x".repeat(141) }, { targetSessionId: "old" },
  ]) {
    await assert.rejects(call("exo_open", { ...create, ...invalid }, api));
  }
  await assert.rejects(call("exo_open_status", create, api));
  await assert.rejects(call("exo_state", { workspaceDir: query.workspaceDir, action: "commit" }, api));
  assert.equal(calls, 0);
});

test("只有资料、状态和回执查询带只读标记，蓝图保留旧调用方式", async () => {
  assert.deepEqual(tools.filter((t) => t.annotations?.readOnlyHint).map((t) => t.name).sort(),
    ["exo_inbox", "exo_memory", "exo_open_status", "exo_receipt", "exo_state"]);
  const { workspaceDir } = query;
  const api = async (path, body) => {
    assert.equal(body, undefined);
    assert.equal(path, "/api/workbench-v2/state?workspaceDir=" + encodeURIComponent(workspaceDir));
    return { workspaceDir, tools: [{ name: "wb_plan" }], blueprint: { version: 1 }, previews: {} };
  };
  const current = await call("exo_state", { workspaceDir }, api);
  assert.deepEqual(current, await call("exo_organ", { workspaceDir, action: "state" }, api));
  assert.equal(current.blueprint.version, 1);
});

test("旧留信接口不吞掉新建或模式参数", async () => {
  let calls = 0;
  await assert.rejects(call("exo_send", { ...create, targetSessionId: "11111111-1111-4111-8111-111111111111" },
    () => { calls++; }), /exo_open/);
  assert.equal(calls, 0);
});
