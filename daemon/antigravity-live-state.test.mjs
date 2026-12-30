import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { mkdir, mkdtemp, rm, stat, utimes, writeFile } from "node:fs/promises";
import http from "node:http";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  inspectBrainTranscriptLiveState,
  mountMobileHostRoutes,
  scanAntigravityBrainSessions,
} from "./mobile-host-routes.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const HOOK_SCRIPT = join(REPO_ROOT, "shells", "antigravity", "hooks", "exo-hook.mjs");

test("inspectBrainTranscriptLiveState：细粒度阶段解析、5 分钟长思考宽限、>100KB 超大单行指数扩窗与多目录兼容扫描", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-agy-live-state-"));
  const brainA = join(root, "antigravity", "brain");
  const brainIde = join(root, "antigravity-ide", "brain");
  const brainCli = join(root, "antigravity-cli", "brain");
  const sid = "00e8a448-c559-476b-b87d-788fa365d3fa";
  const sidIde = "11e8a448-c559-476b-b87d-788fa365d3fb";
  const sidCli = "22e8a448-c559-476b-b87d-788fa365d3fc";
  const logsDir = join(brainA, sid, ".system_generated", "logs");
  const file = join(logsDir, "transcript.jsonl");
  await mkdir(logsDir, { recursive: true });

  const writeLines = async (target, rows) => {
    await mkdir(dirname(target), { recursive: true });
    const body = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    await writeFile(target, body, "utf8");
    return stat(target);
  };

  try {
    // 1. After USER_INPUT or SYSTEM_MESSAGE -> waiting_llm + 正在深度思考
    let st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 1, content: "检查化学引擎并复刻论文图", status: "DONE" },
      { type: "SYSTEM_MESSAGE", step_index: 2, content: "外骨骼来信直达", status: "DONE" },
    ]);
    let res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 1_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "waiting_llm");
    assert.equal(res.statusText, "正在深度思考");
    assert.equal(res.stepIndex, 2);

    // 2. 长思考 180 秒（>90s 且 <300s）仍稳稳保持 RUN_STATE_RUNNING；超过 300s 才回落 IDLE
    const res180s = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 180_000);
    assert.equal(res180s.runState, "RUN_STATE_RUNNING");
    assert.equal(res180s.phase, "waiting_llm");
    assert.equal(res180s.statusText, "正在深度思考");

    const res305s = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 305_000);
    assert.equal(res305s.runState, "RUN_STATE_IDLE");
    assert.equal(res305s.phase, "idle");

    // 3. PLANNER_RESPONSE with tool_calls -> running_tool + toolName + 正在执行工具：xxx
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 3, content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 4, status: "DONE", tool_calls: [{ name: "run_command" }] },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 1_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "running_tool");
    assert.equal(res.toolName, "run_command");
    assert.equal(res.statusText, "正在执行工具：run_command");
    assert.equal(res.stepIndex, 4);

    // 4. Parallel tools partially completed -> running_tool + 正在并行执行工具
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 5, content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 6, status: "DONE", tool_calls: [{ name: "read_file" }, { name: "run_command" }] },
      { type: "GENERIC", step_index: 7, status: "DONE", content: "file content" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 1_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "running_tool");
    assert.match(res.statusText, /正在并行执行工具/);
    assert.match(res.toolName, /read_file/);

    // 5. ERROR_MESSAGE -> api_retry + 模型连接重试中 + latestError
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 8, content: "继续分析", status: "DONE" },
      { type: "ERROR_MESSAGE", step_index: 9, error: "attempt 2: wsasend: An existing connection was forcibly closed" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 2_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "api_retry");
    assert.match(res.statusText, /模型连接重试中/);
    assert.match(res.latestError, /重置/);

    // 6. Final PLANNER_RESPONSE DONE with no tool_calls and no running bg task -> RUN_STATE_IDLE / 待命中
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 10, content: "检查化学引擎", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 11, status: "DONE", content: "全部完成。" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 1_000);
    assert.equal(res.runState, "RUN_STATE_IDLE");
    assert.equal(res.phase, "idle");
    assert.equal(res.statusText, "待命中");

    // 7. >100KB 超大单行（如 160KB 工具结果/大响应）夹杂在尾部时，指数扩窗成功解析工具名与活跃状态
    const bigPayload = "X".repeat(160 * 1024);
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 20, content: "超大日志测试任务", status: "DONE" },
      {
        type: "PLANNER_RESPONSE",
        step_index: 21,
        status: "DONE",
        tool_calls: [{ name: "read_file" }, { name: "run_command" }],
        thought: bigPayload.slice(0, 80 * 1024),
      },
      { type: "GENERIC", step_index: 22, status: "DONE", content: bigPayload },
    ]);
    assert.ok(st.size > 200 * 1024, "synthetic transcript must exceed 64KB fixed window");
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 2_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "running_tool");
    assert.equal(res.toolName, "read_file, run_command");
    assert.match(res.statusText, /read_file/);

    // 8. Final PLANNER_RESPONSE DONE while a background task has not yet finished -> background_task
    st = await writeLines(file, [
      { type: "USER_INPUT", step_index: 30, content: "跑长任务", status: "DONE" },
      { type: "GENERIC", step_index: 31, status: "RUNNING", content: "Tool is running as a background task with task id: conv/task-99" },
      { type: "PLANNER_RESPONSE", step_index: 32, status: "DONE", content: "后台已在跑，等待唤醒。" },
    ]);
    res = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs, st.mtimeMs + 1_000);
    assert.equal(res.runState, "RUN_STATE_RUNNING");
    assert.equal(res.phase, "background_task");
    assert.equal(res.statusText, "后台任务/子助手运行中");

    // 9. 多目录扫描兼容 antigravity / antigravity-ide / antigravity-cli
    await writeLines(join(brainIde, sidIde, ".system_generated", "logs", "transcript.jsonl"), [
      { type: "USER_INPUT", step_index: 1, content: "IDE 端会话标题", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 2, status: "DONE", tool_calls: [{ name: "edit_file" }] },
    ]);
    await writeLines(join(brainCli, sidCli, ".system_generated", "logs", "transcript.jsonl"), [
      { type: "USER_INPUT", step_index: 1, content: "CLI 端会话标题", status: "DONE" },
    ]);
    const scanned = scanAntigravityBrainSessions([brainA, brainIde, brainCli]);
    assert.equal(scanned.scanned, true);
    assert.equal(scanned.sessions.length, 3);
    const sA = scanned.sessions.find((s) => s.id === sid);
    const sIde = scanned.sessions.find((s) => s.id === sidIde);
    const sCli = scanned.sessions.find((s) => s.id === sidCli);
    assert.equal(sA?.phase, "background_task");
    assert.equal(sIde?.phase, "running_tool");
    assert.equal(sIde?.toolName, "edit_file");
    assert.equal(sIde?.statusText, "正在执行工具：edit_file");
    assert.equal(sCli?.phase, "waiting_llm");
    assert.equal(sCli?.statusText, "正在深度思考");

    // 10. Stale transcript (> 15 min old) safely decays to RUN_STATE_IDLE
    const staleRes = inspectBrainTranscriptLiveState(file, st.size, st.mtimeMs - 20 * 60 * 1000, Date.now());
    assert.equal(staleRes.runState, "RUN_STATE_IDLE");
    assert.equal(staleRes.phase, "idle");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("mobile-host-routes 活态状态机：180s 长思考不掉线、Stop(fullyIdle:false) 保持后台运行、真 Stop 3 秒防抖屏蔽旧日志抖动及阶段变化实时推事件", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-agy-fsm-"));
  const brainDir = join(root, "brain");
  const sid = "33e8a448-c559-476b-b87d-788fa365d3fd";
  const txFile = join(brainDir, sid, ".system_generated", "logs", "transcript.jsonl");
  await mkdir(dirname(txFile), { recursive: true });

  let fakeNow = Date.now();
  const emitted = [];
  const stateNotifications = [];
  const fakeWeb = { register: () => () => {} };

  const host = mountMobileHostRoutes(fakeWeb, {
    exoHome: join(root, "exo"),
    antigravityBrainDir: brainDir,
    hostsCacheTtlMs: 3000,
    nowFn: () => fakeNow,
    emitEvent: (ev, data) => emitted.push({ ev, data }),
    onSessionStateChange: (info) => stateNotifications.push(info),
    readJsonBody: async () => ({}),
    sendJson: () => {},
  });

  const writeTranscriptAt = async (rows, tsMs) => {
    await writeFile(txFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n", "utf8");
    const dt = new Date(tsMs);
    await utimes(txFile, dt, dt);
  };

  try {
    // Seed an idle transcript
    await writeTranscriptAt([
      { type: "USER_INPUT", step_index: 1, content: "反重力活态状态机验证", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 2, status: "DONE", content: "上一轮已完成" },
    ], fakeNow - 5_000);

    // 1. PreInvocation starts deep thinking -> RUN_STATE_RUNNING + waiting_llm + shell.updated + stateChange
    host.recordAntigravityTelemetry({
      conversationId: sid,
      hookEvent: "PreInvocation",
      invocationNum: 1,
      stepIdx: 3,
      modelName: "gemini-pro",
    });
    assert.equal(host.getLiveRunningSessionCount(), 1);
    assert.ok(stateNotifications.length >= 1);
    assert.equal(emitted.at(-1)?.ev, "shell.updated");
    assert.equal(emitted.at(-1)?.data?.phase, "waiting_llm");

    // Advance 180 seconds (>90s, <300s) -> STILL RUN_STATE_RUNNING!
    fakeNow += 180_000;
    let listed = await host.antigravityApi.listSessions({ forceRefresh: true });
    let item = listed.sessions.find((s) => s.id === sid);
    assert.equal(item?.runState, "RUN_STATE_RUNNING");
    assert.equal(item?.phase, "waiting_llm");
    assert.equal(item?.statusText, "正在深度思考");
    assert.equal(host.getLiveRunningSessionCount(), 1);

    // 2. Stop(fullyIdle: false) -> stays RUN_STATE_RUNNING + phase: "background_task" + 后台任务/子助手运行中 + pushes shell.updated on phase change
    fakeNow += 1_000;
    const prevEmitCount = emitted.length;
    host.recordAntigravityTelemetry({
      conversationId: sid,
      hookEvent: "Stop",
      fullyIdle: false,
      terminationReason: "NO_TOOL_CALL",
    });
    assert.equal(emitted.length, prevEmitCount + 1, "phase transition waiting_llm -> background_task must emit shell.updated");
    assert.equal(emitted.at(-1)?.data?.phase, "background_task");
    listed = await host.antigravityApi.listSessions();
    item = listed.sessions.find((s) => s.id === sid);
    assert.equal(item?.runState, "RUN_STATE_RUNNING");
    assert.equal(item?.phase, "background_task");
    assert.equal(item?.statusText, "后台任务/子助手运行中");
    assert.equal(host.getLiveRunningSessionCount(), 1);

    // 3. Stop(fullyIdle: true) -> immediately flips to RUN_STATE_IDLE + 待命中, and ignores stale transcript write jitter within 3s!
    fakeNow += 2_000;
    host.recordAntigravityTelemetry({
      conversationId: sid,
      hookEvent: "Stop",
      fullyIdle: true,
      terminationReason: "DONE",
    });
    assert.equal(host.getLiveRunningSessionCount(), 0);
    // Simulate a late file flush 1s after Stop(fullyIdle: true) with an active-looking row
    fakeNow += 1_000;
    await writeTranscriptAt([
      { type: "USER_INPUT", step_index: 1, content: "反重力活态状态机验证", status: "DONE" },
      { type: "USER_INPUT", step_index: 4, content: "延迟落盘抖动", status: "DONE" },
    ], fakeNow);
    listed = await host.antigravityApi.listSessions({ forceRefresh: true });
    item = listed.sessions.find((s) => s.id === sid);
    assert.equal(item?.runState, "RUN_STATE_IDLE", "stale write within 3s of true Stop must NOT bounce back to RUNNING");
    assert.equal(item?.phase, "idle");

    // 4. After >3s, a genuinely new transcript write (or new PreInvocation) transitions cleanly back to RUNNING
    fakeNow += 4_000;
    await writeTranscriptAt([
      { type: "USER_INPUT", step_index: 1, content: "反重力活态状态机验证", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 5, status: "DONE", tool_calls: [{ name: "run_command" }] },
    ], fakeNow);
    listed = await host.antigravityApi.listSessions({ forceRefresh: true });
    item = listed.sessions.find((s) => s.id === sid);
    assert.equal(item?.runState, "RUN_STATE_RUNNING");
    assert.equal(item?.phase, "running_tool");
    assert.equal(item?.toolName, "run_command");
    assert.equal(item?.statusText, "正在执行工具：run_command");
  } finally {
    host.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("exo-hook.mjs 完整透传 fullyIdle / stepIdx / invocationNum / modelName / toolName / terminationReason / error（且不破坏 PreToolUse 红线）", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-hook-fields-"));
  const fakeHome = join(root, "home");
  const exoHome = join(root, "exo");
  const wsDir = join(root, "proj");
  await mkdir(join(wsDir, ".workbench"), { recursive: true });
  await mkdir(fakeHome, { recursive: true });
  await mkdir(exoHome, { recursive: true });

  const posts = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const urlPath = (req.url || "/").split("?")[0];
      if (urlPath === "/api/exoskeleton/vitals/telemetry") {
        posts.push(JSON.parse(raw));
      }
      res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ ok: true, messages: [] }));
    });
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const runtimeFile = join(exoHome, "runtime.json");
  await writeFile(runtimeFile, JSON.stringify({ origin: `http://127.0.0.1:${port}`, port, pid: process.pid }), "utf8");

  const runHook = (eventName, payload) => new Promise((res, rej) => {
    const child = spawn(process.execPath, [HOOK_SCRIPT, eventName], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...process.env,
        HOME: fakeHome,
        USERPROFILE: fakeHome,
        EXOSKELETON_HOME: exoHome,
        EXOSKELETON_RUNTIME_FILE: runtimeFile,
        EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "1",
        ANTIGRAVITY_CONVERSATION_ID: "",
        ANTIGRAVITY_IS_SUBAGENT: "",
        ANTIGRAVITY_PARENT_CONVERSATION_ID: "",
      },
    });
    let stdout = "";
    child.stdout.on("data", (c) => { stdout += String(c); });
    child.on("error", rej);
    child.on("close", (code) => res({ code, output: JSON.parse(stdout.trim() || "{}") }));
    child.stdin.end(JSON.stringify({ hookEventName: eventName, ...payload }));
  });

  try {
    const sid = "44e8a448-c559-476b-b87d-788fa365d3fe";
    await runHook("Stop", {
      conversationId: sid,
      cwd: wsDir,
      fullyIdle: false,
      stepIdx: 12,
      invocationNum: 5,
      modelName: "gemini-4-pro",
      terminationReason: "NO_TOOL_CALL",
    });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].fullyIdle, false);
    assert.equal(posts[0].stepIdx, 12);
    assert.equal(posts[0].invocationNum, 5);
    assert.equal(posts[0].modelName, "gemini-4-pro");
    assert.equal(posts[0].terminationReason, "NO_TOOL_CALL");

    posts.length = 0;
    await runHook("Stop", {
      conversationId: sid,
      cwd: wsDir,
      fullyIdle: true,
      stepIdx: 14,
      invocationNum: 6,
      modelName: "gemini-4-pro",
      terminationReason: "ERROR",
      error: "upstream rate limit",
    });
    assert.equal(posts.length, 1);
    assert.equal(posts[0].fullyIdle, true);
    assert.equal(posts[0].error, "upstream rate limit");
    assert.equal(posts[0].hasError, true);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(root, { recursive: true, force: true });
  }
});

test("queryAntigravitySessionsUncached 性能与语义回归：未变超长日志缓存过期 0 重读、5m/15m 时钟推进零 I/O 重算回落、追加刷新与 forceRefresh 绕过缓存", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-agy-cache-perf-"));
  const brainDir = join(root, "brain");
  const exoHome = join(root, "exo");
  const sidRunning = "77e8a448-c559-476b-b87d-788fa365d3f7";
  const sidThinking = "88e8a448-c559-476b-b87d-788fa365d3f8";
  const fileRunning = join(brainDir, sidRunning, ".system_generated", "logs", "transcript.jsonl");
  const fileThinking = join(brainDir, sidThinking, ".system_generated", "logs", "transcript.jsonl");
  await mkdir(dirname(fileRunning), { recursive: true });
  await mkdir(dirname(fileThinking), { recursive: true });
  await mkdir(exoHome, { recursive: true });

  const trackedFiles = new Set([fileRunning, fileThinking]);
  const origOpenSync = fs.openSync;
  const origReadSync = fs.readSync;
  const origCloseSync = fs.closeSync;
  const trackedFds = new Set();
  const io = { opens: 0, reads: 0, bytes: 0 };
  const resetIo = () => { io.opens = 0; io.reads = 0; io.bytes = 0; };

  fs.openSync = (p, ...args) => {
    const fd = origOpenSync(p, ...args);
    if (trackedFiles.has(p)) {
      trackedFds.add(fd);
      io.opens += 1;
    }
    return fd;
  };
  fs.readSync = (fd, ...args) => {
    const n = origReadSync(fd, ...args);
    if (trackedFds.has(fd)) {
      io.reads += 1;
      io.bytes += n;
    }
    return n;
  };
  fs.closeSync = (fd) => {
    trackedFds.delete(fd);
    return origCloseSync(fd);
  };
  syncBuiltinESMExports();

  // Synthetic loopback ConversationService mock (always returns RUN_STATE_IDLE so transcript tail decides liveness)
  const lsServer = http.createServer((req, res) => {
    req.resume();
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({
      conversations: [
        { id: sidRunning, annotations: { title: "5MB 大日志任务" }, state: { runState: "RUN_STATE_IDLE" } },
        { id: sidThinking, annotations: { title: "思考窗口衰减验证" }, state: { runState: "RUN_STATE_IDLE" } },
      ],
    }));
  });
  await new Promise((r) => lsServer.listen(0, "127.0.0.1", r));
  const { port } = lsServer.address();

  let clock = Date.now();
  const host = mountMobileHostRoutes({ register: () => () => {} }, {
    isolated: true,
    isIsolated: true,
    allowLiveHostDiscovery: true,
    exoHome,
    antigravityBrainDir: brainDir,
    hostsCacheTtlMs: 3000,
    nowFn: () => clock,
    sendJson: () => {},
    readJsonBody: async () => ({}),
  });
  host.recordAntigravityTelemetry({
    conversationId: "synthetic-ls-reg",
    hookEvent: "SessionStart",
    agyChannel: { lsAddress: `127.0.0.1:${port}`, csrfToken: "synthetic-token-perf-test" },
  });

  const writeRowsAt = async (target, rows, tsMs) => {
    const body = rows.map((r) => JSON.stringify(r)).join("\n") + "\n";
    await writeFile(target, body, "utf8");
    const dt = new Date(tsMs);
    await utimes(target, dt, dt);
    return Buffer.byteLength(body, "utf8");
  };

  try {
    const largeSize = await writeRowsAt(fileRunning, [
      { type: "USER_INPUT", step_index: 1, content: "超大单行测试", status: "DONE" },
      { type: "GENERIC", step_index: 2, status: "RUNNING", content: "x".repeat(5 * 1024 * 1024) },
    ], clock);
    const thinkSize = await writeRowsAt(fileThinking, [
      { type: "USER_INPUT", step_index: 1, content: "深度思考会话", status: "DONE" },
    ], clock);

    // 1. Cold miss: reads each file at most 1.0x (zero byte overlap amplification) and reports both RUNNING
    resetIo();
    let res = await host.antigravityApi.listSessions();
    assert.equal(res.source, "conversation_service");
    assert.equal(res.sessions.find((s) => s.id === sidRunning)?.runState, "RUN_STATE_RUNNING");
    assert.equal(res.sessions.find((s) => s.id === sidThinking)?.runState, "RUN_STATE_RUNNING");
    assert.equal(io.opens, 2);
    assert.ok(io.bytes <= largeSize + thinkSize, `cold read must not re-read overlapping bytes (read=${io.bytes}, total=${largeSize + thinkSize})`);

    // 2. Directory cache expires (+3.5s), files UNCHANGED -> ZERO opens/reads/bytes while still RUNNING
    clock += 3_500;
    resetIo();
    res = await host.antigravityApi.listSessions();
    assert.equal(res.source, "conversation_service");
    assert.equal(io.opens, 0, "expired-unchanged must NOT re-open unchanged transcript files");
    assert.equal(io.reads, 0, "expired-unchanged must NOT re-read unchanged transcript files");
    assert.equal(io.bytes, 0);
    assert.equal(res.sessions.find((s) => s.id === sidRunning)?.runState, "RUN_STATE_RUNNING");
    assert.equal(res.sessions.find((s) => s.id === sidThinking)?.runState, "RUN_STATE_RUNNING");

    // 3. Advance clock by +6 min (> 5m thinking window, < 15m running window) -> ZERO I/O, thinking decays to IDLE while GENERIC(RUNNING) stays RUNNING!
    clock += 6 * 60 * 1000;
    resetIo();
    res = await host.antigravityApi.listSessions();
    assert.equal(io.opens, 0);
    assert.equal(io.reads, 0);
    assert.equal(res.sessions.find((s) => s.id === sidThinking)?.runState, "RUN_STATE_IDLE", "thinking window (>5m) must recompute to IDLE without re-reading file");
    assert.equal(res.sessions.find((s) => s.id === sidRunning)?.runState, "RUN_STATE_RUNNING", "GENERIC(RUNNING) stays RUNNING within 15m");

    // 4. Advance clock past 15m total (+10 min more -> 16 min total) -> ZERO I/O, GENERIC(RUNNING) decays cleanly to IDLE!
    clock += 10 * 60 * 1000;
    resetIo();
    res = await host.antigravityApi.listSessions();
    assert.equal(io.opens, 0);
    assert.equal(io.reads, 0);
    assert.equal(res.sessions.find((s) => s.id === sidRunning)?.runState, "RUN_STATE_IDLE", "stale-over-15m must recompute to IDLE with 0 file I/O");

    // 5. Append new active tool call to fileRunning -> size/mtime changed -> immediately re-reads & flips to running_tool
    clock += 5_000;
    await writeRowsAt(fileRunning, [
      { type: "USER_INPUT", step_index: 1, content: "超大单行测试", status: "DONE" },
      { type: "PLANNER_RESPONSE", step_index: 3, status: "DONE", tool_calls: [{ name: "run_command" }] },
    ], clock);
    resetIo();
    res = await host.antigravityApi.listSessions();
    assert.equal(io.opens, 1, "only the modified transcript should be re-opened");
    const updated = res.sessions.find((s) => s.id === sidRunning);
    assert.equal(updated?.runState, "RUN_STATE_RUNNING");
    assert.equal(updated?.phase, "running_tool");
    assert.equal(updated?.toolName, "run_command");

    // 6. Explicit forceRefresh: true bypasses transcript cache even when files are unchanged
    resetIo();
    res = await host.antigravityApi.listSessions({ forceRefresh: true });
    assert.equal(io.opens, 2, "forceRefresh must bypass cached file facts and re-read transcripts");
    assert.equal(res.sessions.find((s) => s.id === sidRunning)?.toolName, "run_command");
  } finally {
    fs.openSync = origOpenSync;
    fs.readSync = origReadSync;
    fs.closeSync = origCloseSync;
    syncBuiltinESMExports();
    host.dispose();
    await new Promise((r) => lsServer.close(r));
    await rm(root, { recursive: true, force: true });
  }
});
