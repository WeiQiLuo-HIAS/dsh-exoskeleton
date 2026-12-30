// Actual service, temporary receipt store, fully injected client and transport.
import { randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createCodexMobile } from "./codex-mobile.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const sid = randomUUID(), other = randomUUID();
const deviceId = "phone-a", workspaceDir = join(tmpdir(), "样例", "同名项目");
const otherDir = join(tmpdir(), "其他", "同名项目");
const selected = { deviceId, sessionId: sid, workspaceDir };
const input = { ...selected, requestId: "request-b", text: "交付\n\n    const result = 2;" };
const thread = { id: sid, cwd: workspaceDir, status: { type: "notLoaded" }, updatedAt: 1700000000,
  name: "甲", source: "vscode", preview: "private" };

function scenario(name, check) {
  test(name, async () => {
    const exoHome = await mkdtemp(join(tmpdir(), "exo-codex-mobile-"));
    const calls = [], sent = [], read = [], pages = [];
    const file = join(exoHome, "not-an-executable.exe");
    const options = {
      exoHome, file,
      allowed: dir => dir === workspaceDir,
      call: async (bin, operation) => {
        assert.equal(bin, file);
        return operation(async (method, params) => {
          assert.equal(method, "thread/list");
          calls.push(params);
          return { data: [thread] };
        });
      },
      deliver: async (bin, d) => { sent.push(d); return { state: "queued", reason: "resume_requested" }; },
      read: async (bin, d) => { read.push(d); return { state: "pending", reason: "awaiting_reply", turnStatus: "inProgress" }; },
      readHistory: async (bin, d) => { pages.push(d); return { ok: true,
        messages: [{ id: "one", role: "assistant", phase: "final_answer", text: "正文\n    代码" }], nextCursor: "two" }; },
    };
    const make = change => createCodexMobile({ ...options, ...change });
    try { await check({ make, calls, sent, read, pages, db: join(exoHome, "tape", "mobile-codex-receipts.json"), exoHome }); }
    finally { await rm(exoHome, { recursive: true, force: true, maxRetries: 3 }); }
  });
}

scenario("移动列表放开本机所有未归档会话，未加载不可标为空闲，子任务、临时会话及不可直投目标不出现", async ({ make, calls }) => {
  const { sessions } = await make().listCodexMobile({ workspaceDir });
  assert.equal(calls[0].currentAccountOnly, false);
  assert.equal(calls[0].archived, false);
  assert.equal(calls[0].cwd, workspaceDir);
  assert.equal(sessions[0].runState, "RUN_STATE_UNKNOWN");
  assert.ok(!JSON.stringify(sessions).includes("private"));
  const data = [
    ...["active", "idle", "systemError"].map(type => ({ ...thread, id: randomUUID(), status: { type } })),
    ...[{ parentThreadId: other }, { attachedToThreadId: other }, { ephemeral: true }, { canAcceptDirectInput: false },
      { source: { subAgent: {} } }, { source: "subAgent" }, { cwd: otherDir }, { id: "" }].map(delta => ({ ...thread, ...delta })),
  ];
  const api = make({ call: () => ({ data }) });
  assert.deepEqual((await api.listCodexMobile({ workspaceDir })).sessions.map(s => s.runState),
    ["RUN_STATE_RUNNING", "RUN_STATE_IDLE", "RUN_STATE_ERROR"]);
  assert.equal((await make({file: null}).listCodexMobile()).ok, false);
});

scenario("手机按 UUID 与绝对项目定位，历史、发送与回执均不得改投同名项目或其他线程", async ({ make, calls, sent, pages, read }) => {
  const api = make();
  for (const delta of [{ sessionId: "" }, { sessionId: other }, { workspaceDir: otherDir }, { workspaceDir: "." }, { deviceId: "" }]) {
    const d = { ...input, ...delta };
    assert.equal((await api.sendCodexMobile(d)).ok, false);
    assert.equal((await api.historyCodexMobile(d)).ok, false);
    assert.equal((await api.readCodexMobile(d)).ok, false);
  }
  assert.equal(sent.length + pages.length + read.length, 0);
  const r = await api.historyCodexMobile({ ...selected, cursor: "first" });
  assert.equal(r.messages[0].text, "正文\n    代码");
  assert.equal(r.nextCursor, "two");
  assert.deepEqual(pages, [{ targetSessionId: sid, cursor: "first" }]);
  assert.ok(calls.every(c => c.includedThreadIds?.length === 1 && c.limit === 1 && c.currentAccountOnly === false && !c.archived));
});

scenario("发送保留原提示整段、代码换行和稳定投递号，设备隔离与重启后幂等", async ({ make, sent, read, db }) => {
  const api = make();
  const one = await api.sendCodexMobile(input);
  assert.ok(one.ok && one.queued && !one.completed);
  assert.deepEqual(sent, [{ sessionId: sid, mode: "insert", text: sent[0].text }]); assert.match(sent[0].text,/^来自手机 · /); assert.equal(sent[0].text.split("\n").slice(1).join("\n"),input.text); assert.ok(!sent[0].text.includes(one.deliveryId));
  assert.ok(!(await readFile(db, "utf8")).includes(deviceId));
  const retry = await make().sendCodexMobile(input);
  assert.equal(retry.deliveryId, one.deliveryId);
  assert.equal(retry.deliveryStatus, "in_progress");
  assert.deepEqual(read, [{ targetSessionId: sid, promptFormat:"dated", expectedPrompt: sent[0].text, deliveryId: one.deliveryId }]);
  assert.equal((await api.sendCodexMobile({ ...input, text: "改变内容" })).reason, "request_conflict");
  assert.equal((await api.readCodexMobile({ ...selected, deviceId: "phone-b" })).ok, false);
  assert.equal((await api.readCodexMobile({ ...selected, deliveryId: "not-mine" })).ok, false);
  assert.equal((await api.readCodexMobile({ ...selected, requestId: "different" })).ok, false);
  assert.equal(read.length, 1);
  assert.equal(sent.length, 1);
});

scenario("暂停不发送，重复与并发保留原号，不以提醒成功冒充签收或答复", async ({ make, sent }) => {
  assert.equal((await make({ allowed: () => false }).sendCodexMobile(input)).reason, "paused");
  let release, started;
  const ready = new Promise(r => { started = r; });
  const api = make({ deliver: (file, p) => {
    sent.push(p);
    started();
    return new Promise(r => { release = r; });
  } });
  const first = api.sendCodexMobile(input);
  await ready;
  const second = await api.sendCodexMobile(input);
  assert.equal(second.completed, false);
  assert.equal((await api.sendCodexMobile({ ...input, requestId: "other" })).reason, "busy");
  release({ state: "queued_warning" });
  const weak = await first;
  assert.equal(weak.deliveryId, second.deliveryId);
  assert.ok(!weak.completed && weak.queued && weak.reply.includes("未确认"));
  assert.equal(sent.length, 1);
});

scenario("取回临时进度、可见正式答复、失败与认证异常均不重发", async ({ make, sent }) => {
  const first = await make().sendCodexMobile(input);
  for (const [status, answer, complete, partial] of [
    ["pending", "", false, false], ["pending", "中间进度", false, true],
    ["replied", "正式答复", true, false], ["pending", "", true, false], ["failed", "", true, false],
  ]) {
    const api = make({ read: async () => ({ state: status, partial, reply: answer }) });
    const r = await api.readCodexMobile({ ...selected, deliveryId: first.deliveryId });
    assert.equal(r.completed, complete);
    assert.equal(r.partial, partial);
    if (answer) assert.equal(r.reply, answer);
    if (complete) {
      assert.equal(r.ok, true);
      assert.equal(r.deliveryStatus, "replied");
      assert.equal(r.queued, false);
      if (!answer) assert.equal(r.replyUnavailable, true);
    }
  }
  const broken = make({ call: () => { throw Error("private"); } });
  assert.equal((await broken.historyCodexMobile(selected)).ok, false);
  assert.equal((await broken.sendCodexMobile(input)).ok, false);
  assert.equal(sent.length, 1);
  const other = await make().sendCodexMobile({ ...input, requestId: "another-request" });
  const failed = await make({ read: async () => ({ state: "failed" }) })
    .readCodexMobile({ ...selected, deliveryId: other.deliveryId });
  assert.equal(failed.ok, false);
  assert.equal(failed.completed, false);
  assert.equal(sent.length, 2);
});

scenario("中断保留预占号，重启不自动再发，损坏的收据不能被重建覆盖", async ({ make, db, exoHome, sent }) => {
  const original = make({ deliver: () => { throw Error("private"); } });
  const r = await original.sendCodexMobile(input);
  assert.equal(r.completed, false);
  assert.equal(r.deliveryStatus, "unconfirmed");
  assert.equal((await make().sendCodexMobile(input)).deliveryId, r.deliveryId);
  await mkdir(join(exoHome, "tape"), { recursive: true });
  await writeFile(db, "bad");
  const blocked = await make().sendCodexMobile(input);
  assert.equal(blocked.ok, false);
  assert.equal(await readFile(db, "utf8"), "bad");
  assert.equal(sent.length, 0);
});

scenario("当 Codex app-server 忽略 includedThreadIds 且返回 nextCursor 时，继续翻页命中目标会话并读取历史", async ({ make, pages }) => {
  const newest = { ...thread, id: other, cwd: otherDir, name: "最新会话" };
  const rpcCalls = [];
  const api = make({
    call: async (_bin, operation) => operation(async (method, params) => {
      assert.equal(method, "thread/list");
      rpcCalls.push(params);
      if (!params.cursor) return { data: [newest], nextCursor: "page-2" };
      return { data: [thread], nextCursor: null };
    }),
  });
  const r = await api.historyCodexMobile({ deviceId, sessionId: sid, workspaceDir: "" });
  assert.equal(r.ok, true);
  assert.equal(r.sessionId, sid);
  assert.equal(r.workspaceDir, workspaceDir);
  assert.equal(r.messages[0].text, "正文\n    代码");
  assert.equal(rpcCalls.length, 2);
  assert.equal(rpcCalls[0].limit, 1);
  assert.equal(rpcCalls[1].limit, 80);
  assert.equal(rpcCalls[1].cursor, "page-2");
  assert.deepEqual(pages, [{ targetSessionId: sid, cursor: undefined }]);
});

scenario("当 thread/list 未命中指定 UUID 时，自动 fallback 调 thread/read 放行有效会话并拦截归档与子代理", async ({ make, sent, pages }) => {
  const legacyId = randomUUID();
  const archivedId = randomUUID();
  const subAgentId = randomUUID();
  const rpcTrace = [];
  const byId = new Map([
    [legacyId, { id: legacyId, cwd: workspaceDir, status: { type: "idle" }, updatedAt: 1700000100, name: "示例历史工作会话", source: "vscode" }],
    [archivedId, { id: archivedId, cwd: workspaceDir, status: { type: "idle" }, updatedAt: 1700000100, name: "已归档", archived: true }],
    [subAgentId, { id: subAgentId, cwd: workspaceDir, status: { type: "active" }, updatedAt: 1700000100, name: "子代理", source: { subAgent: {} } }],
  ]);
  const api = make({
    call: async (_bin, operation) => operation(async (method, params) => {
      rpcTrace.push({ method, params });
      if (method === "thread/list") return { data: [], nextCursor: null };
      if (method === "thread/read") {
        assert.equal(params.includeTurns, false);
        const found = byId.get(params.threadId);
        return found ? { thread: found } : { thread: null };
      }
      throw Error("unexpected method: " + method);
    }),
  });
  const hist = await api.historyCodexMobile({ deviceId, sessionId: legacyId, workspaceDir: "" });
  assert.equal(hist.ok, true);
  assert.equal(hist.sessionId, legacyId);
  assert.equal(hist.workspaceDir, workspaceDir);
  assert.deepEqual(pages, [{ targetSessionId: legacyId, cursor: undefined }]);
  assert.equal(rpcTrace.some(x => x.method === "thread/read" && x.params.threadId === legacyId), true);

  const delivered = await api.sendCodexMobile({ deviceId, sessionId: legacyId, workspaceDir, requestId: "req-legacy", text: "你好老会话" });
  assert.equal(delivered.ok, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].sessionId, legacyId);

  assert.equal((await api.historyCodexMobile({ deviceId, sessionId: archivedId, workspaceDir })).ok, false);
  assert.equal((await api.historyCodexMobile({ deviceId, sessionId: subAgentId, workspaceDir })).ok, false);
  assert.equal((await api.historyCodexMobile({ deviceId, sessionId: legacyId, workspaceDir: otherDir })).ok, false);
});
