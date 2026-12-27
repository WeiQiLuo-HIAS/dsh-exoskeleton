// End-to-end isolated tests for the transparent Codex Stdio JSON-RPC Mux Bridge
// and Windows native C# launcher (`exo-codex-bridge.exe`).
// Strictly isolated in temporary directories; never touches host registry or live Codex Desktop.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createConnection } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import {
  bridgeMetaPath,
  createLineFramer,
  resolveRealCodexBin,
  runPassthrough,
  shouldEnableMux,
  startCodexMuxBridge,
} from "./codex-mux-bridge.mjs";
import {
  buildBridgeLauncher,
  disableMuxBridge,
  enableMuxBridge,
  findCscExe,
  getMuxBridgeStatus,
} from "./codex-mux-setup.mjs";
import {
  codexLocal,
  deliverCodex,
  interruptCodexTurn,
  subscribeCodexMuxEvents,
} from "../../daemon/codex-local-client.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const FAKE_APP_SERVER_SOURCE = `
import { randomUUID } from "node:crypto";

const state = {
  pid: process.pid,
  initialized: false,
  initCount: 0,
  threads: new Map(),
};

function writeObj(obj) {
  process.stdout.write(JSON.stringify(obj) + "\\n");
}

function writeUtf8SplitNotification(obj, onDone) {
  // Intentionally split a multi-byte Chinese UTF-8 character across two Buffer chunks
  const raw = Buffer.from(JSON.stringify(obj) + "\\n", "utf8");
  const idx = raw.indexOf(Buffer.from("中", "utf8"));
  if (idx > 0) {
    process.stdout.write(raw.subarray(0, idx + 1));
    setTimeout(() => {
      process.stdout.write(raw.subarray(idx + 1));
      onDone?.();
    }, 5);
  } else {
    process.stdout.write(raw);
    onDone?.();
  }
}

function ensureThread(threadId) {
  let t = state.threads.get(threadId);
  if (!t) {
    t = {
      id: threadId,
      status: { type: "idle" },
      canAcceptDirectInput: true,
      turns: [],
      goalStatus: "active",
      steers: [],
      lastEffort: null,
    };
    state.threads.set(threadId, t);
  }
  return t;
}

let buf = Buffer.alloc(0);
process.stdin.on("data", (chunk) => {
  buf = Buffer.concat([buf, chunk]);
  let nl;
  while ((nl = buf.indexOf(0x0a)) !== -1) {
    const line = buf.subarray(0, nl).toString("utf8").trim();
    buf = buf.subarray(nl + 1);
    if (!line) continue;
    const msg = JSON.parse(line);
    handle(msg);
  }
});

function handle(msg) {
  const { id, method, params = {} } = msg;
  if (method === "initialize") {
    state.initCount += 1;
    if (state.initialized) {
      return writeObj({ id, error: { code: -32600, message: "Already initialized" } });
    }
    state.initialized = true;
    return writeObj({
      id,
      result: { userAgent: "fake-codex-app-server/0.180", serverPid: process.pid, initCount: state.initCount },
    });
  }
  if (method === "initialized") return;

  if (method === "test/ping") {
    const delayMs = Number(params.delayMs || 0);
    const reply = () => writeObj({
      id,
      result: { tag: params.tag, serverPid: process.pid, seenRawId: id },
    });
    if (delayMs > 0) setTimeout(reply, delayMs);
    else reply();
    return;
  }

  if (method === "test/emitServerRequest") {
    writeObj({
      id: params.serverReqId || "srv-approval-1",
      method: "item/commandExecution/requestApproval",
      params: { command: "git status", threadId: params.threadId || "t-1" },
    });
    return writeObj({ id, result: { emitted: true } });
  }

  if (method === "test/emitSplitUtf8") {
    writeUtf8SplitNotification(
      {
        method: "item/agentMessage/delta",
        params: { threadId: params.threadId, delta: "多字节中文不乱码🚀" },
      },
      () => writeObj({ id, result: { emitted: true } }),
    );
    return;
  }

  if (method === "thread/read") {
    const t = ensureThread(params.threadId);
    return writeObj({
      id,
      result: {
        thread: {
          id: t.id,
          status: t.status,
          canAcceptDirectInput: t.canAcceptDirectInput,
          serverPid: process.pid,
        },
      },
    });
  }

  if (method === "thread/resume") {
    const t = ensureThread(params.threadId);
    return writeObj({ id, result: { thread: { id: t.id, status: t.status } } });
  }

  if (method === "thread/turns/list") {
    const t = ensureThread(params.threadId);
    return writeObj({ id, result: { data: [...t.turns].reverse() } });
  }

  if (method === "turn/start") {
    const t = ensureThread(params.threadId);
    const turnId = "turn-" + randomUUID().slice(0, 12);
    const turn = { id: turnId, status: "inProgress", effort: params.effort || null };
    t.turns.push(turn);
    t.status = { type: "active" };
    t.lastEffort = params.effort || null;
    writeObj({ method: "thread/status/changed", params: { threadId: t.id, status: { type: "active" } } });
    writeObj({ method: "turn/started", params: { threadId: t.id, turn: { id: turnId, status: "inProgress" } } });
    return writeObj({ id, result: { turn, turnId, serverPid: process.pid } });
  }

  if (method === "turn/steer") {
    const t = ensureThread(params.threadId);
    const active = [...t.turns].reverse().find((x) => x.status === "inProgress");
    if (!active) {
      return writeObj({ id, error: { code: -32600, message: "no active turn" } });
    }
    if (params.expectedTurnId !== active.id) {
      return writeObj({
        id,
        error: {
          code: -32600,
          message: "expected active turn id " + params.expectedTurnId + " but found " + active.id,
        },
      });
    }
    const text = params.input?.[0]?.text || "";
    t.steers.push({ turnId: active.id, text });
    writeObj({
      method: "item/agentMessage/delta",
      params: { threadId: t.id, turnId: active.id, delta: "steered:" + text },
    });
    return writeObj({ id, result: { turnId: active.id, serverPid: process.pid } });
  }

  if (method === "turn/interrupt") {
    const t = ensureThread(params.threadId);
    const active = [...t.turns].reverse().find((x) => x.status === "inProgress");
    if (!active) {
      return writeObj({ id, error: { code: -32600, message: "no active turn" } });
    }
    if (params.turnId && params.turnId !== active.id) {
      return writeObj({
        id,
        error: {
          code: -32600,
          message: "expected active turn id " + params.turnId + " but found " + active.id,
        },
      });
    }
    active.status = "interrupted";
    t.status = { type: "idle" };
    writeObj({
      method: "turn/completed",
      params: { threadId: t.id, turn: { id: active.id, status: "interrupted" } },
    });
    writeObj({ method: "thread/status/changed", params: { threadId: t.id, status: { type: "idle" } } });
    return writeObj({ id, result: { status: "interrupted", turnId: active.id, serverPid: process.pid } });
  }

  if (method === "thread/goal/set") {
    const t = ensureThread(params.threadId);
    t.goalStatus = params.status;
    writeObj({ method: "thread/goal/updated", params: { threadId: t.id, status: params.status, origin: params.origin } });
    return writeObj({ id, result: { ok: true, status: params.status } });
  }

  return writeObj({ id, error: { code: -32601, message: "unknown method: " + method } });
}
`;

function createDesktopStdioHarness(hostInput, hostOutput) {
  let seq = 0;
  const pending = new Map();
  const notifications = [];
  const serverRequests = [];
  const rawResponses = [];

  const framer = createLineFramer((lineBuf) => {
    const msg = JSON.parse(lineBuf.toString("utf8"));
    const hasId = Object.prototype.hasOwnProperty.call(msg, "id") && msg.id !== undefined && msg.id !== null;
    const hasMethod = typeof msg.method === "string" && msg.method.length > 0;
    if (hasId && hasMethod) {
      serverRequests.push(msg);
      return;
    }
    if (!hasId && hasMethod) {
      notifications.push(msg);
      return;
    }
    if (hasId && !hasMethod) {
      rawResponses.push(msg);
      const job = pending.get(msg.id);
      if (job) {
        pending.delete(msg.id);
        if (msg.error) job.reject(Object.assign(Error(msg.error.message || "rpc_error"), { error: msg.error }));
        else job.resolve(msg.result);
      }
    }
  });

  hostOutput.on("data", (chunk) => framer.push(chunk));

  const rpc = (method, params, explicitId) => new Promise((resolve, reject) => {
    const id = explicitId !== undefined ? explicitId : ++seq;
    pending.set(id, { resolve, reject });
    hostInput.write(`${JSON.stringify({ id, method, params })}\n`);
  });

  const notify = (method, params) => {
    hostInput.write(`${JSON.stringify({ method, params })}\n`);
  };

  return { rpc, notify, notifications, serverRequests, rawResponses };
}

async function waitFor(predicate, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error("waitFor timeout");
}

function connectRawMuxClient(port) {
  return new Promise((resolve, reject) => {
    const socket = createConnection({ host: "127.0.0.1", port });
    const frames = [];
    let closed = false;
    const framer = createLineFramer((lineBuf) => {
      frames.push(JSON.parse(lineBuf.toString("utf8")));
    });
    socket.on("data", (chunk) => framer.push(chunk));
    socket.once("close", () => { closed = true; });
    socket.once("error", reject);
    socket.once("connect", () => {
      resolve({
        socket,
        frames,
        isClosed: () => closed,
        send: (obj) => socket.write(`${JSON.stringify(obj)}\n`),
        close: () => socket.destroy(),
      });
    });
  });
}

test("端到端同 app-server 实证：Desktop 与外骨骼观测完全一致的活跃 turnId，命中 turn/steer 与 turn/interrupt(interrupted)", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-mux-same-turn-"));
  const fakeScript = join(root, "fake-app-server.mjs");
  await writeFile(fakeScript, FAKE_APP_SERVER_SOURCE, "utf8");

  const hostInput = new PassThrough();
  const hostOutput = new PassThrough();
  const hostError = new PassThrough();
  const desktop = createDesktopStdioHarness(hostInput, hostOutput);

  const bridge = await startCodexMuxBridge({
    codexBin: process.execPath,
    argv: [fakeScript],
    exoHome: root,
    hostInput,
    hostOutput,
    hostError,
  });

  const exoEvents = [];
  let sub = null;
  try {
    assert.ok(existsSync(bridge.metaFile), "codex-bridge.json must be written on start");
    const savedMeta = JSON.parse(await readFile(bridge.metaFile, "utf8"));
    assert.equal(savedMeta.version, 1);
    assert.equal(savedMeta.pid, process.pid);
    assert.equal(savedMeta.port, bridge.meta.port);
    assert.equal(savedMeta.token, bridge.meta.token);

    // 1. Desktop initializes the single app-server process and starts an active turn
    const initRes = await desktop.rpc("initialize", { clientInfo: { name: "codex-desktop" } });
    desktop.notify("initialized", {});
    const appServerPid = initRes.serverPid;
    assert.equal(appServerPid, bridge.child.pid);

    const threadId = randomUUID();
    sub = await subscribeCodexMuxEvents({
      exoHome: root,
      onEvent: (ev) => exoEvents.push(ev),
    });

    const startRes = await desktop.rpc("turn/start", {
      threadId,
      input: [{ type: "text", text: "桌面端发起任务" }],
    });
    const desktopTurnId = startRes.turnId;
    assert.ok(desktopTurnId && desktopTurnId.startsWith("turn-"));

    // Both Desktop and Exoskeleton subscriber observe the exact same turn/started notification
    const desktopStartedEv = await waitFor(() =>
      desktop.notifications.find((n) => n.method === "turn/started" && n.params?.turn?.id === desktopTurnId),
    );
    const exoStartedEv = await waitFor(() =>
      exoEvents.find((n) => n.method === "turn/started" && n.params?.turn?.id === desktopTurnId),
    );
    assert.equal(desktopStartedEv.params.turn.id, desktopTurnId);
    assert.equal(exoStartedEv.params.turn.id, desktopTurnId);

    // 2. Exoskeleton queries the SAME app-server via codexLocal (Tier 1 Mux) -> identical active turnId & PID
    const exoRead = await codexLocal(
      process.execPath,
      async (rpc, ctx) => {
        assert.equal(ctx.transport, "mux");
        const rThread = await rpc("thread/read", { threadId, includeTurns: false });
        const rTurns = await rpc("thread/turns/list", { threadId, sortDirection: "desc", limit: 1 });
        return { rThread, rTurns };
      },
      { exoHome: root, spawnChild: () => { throw Error("must_not_spawn_codex"); } },
    );
    const exoTurnId = exoRead.rTurns.data[0].id;
    assert.equal(exoRead.rThread.thread.serverPid, appServerPid);
    assert.equal(exoTurnId, desktopTurnId);

    // 3. Exoskeleton calls deliverCodex(mode="insert") -> Tier 1 Mux turn/steer hits the exact same turnId!
    const steerRes = await deliverCodex(
      process.execPath,
      { sessionId: threadId, text: "外骨骼实时插话", mode: "insert" },
      { exoHome: root, spawnChild: () => { throw Error("must_not_fallback_to_queue"); } },
    );
    assert.deepEqual(steerRes, {
      state: "inserted",
      reason: "mux_turn_steer",
      turnId: desktopTurnId,
    });

    // Both Desktop and Exoskeleton observe the steered delta notification
    await waitFor(() => desktop.notifications.some((n) => n.method === "item/agentMessage/delta" && n.params?.turnId === desktopTurnId));
    await waitFor(() => exoEvents.some((n) => n.method === "item/agentMessage/delta" && n.params?.turnId === desktopTurnId));

    // 4. Exoskeleton calls interruptCodexTurn(threadId, turnId, pauseGoal=true) -> receives interrupted + paused goal
    const intRes = await interruptCodexTurn({
      sessionId: threadId,
      turnId: exoTurnId,
      pauseGoal: true,
      exoHome: root,
    });
    assert.equal(intRes.ok, true);
    assert.equal(intRes.state, "interrupted");
    assert.equal(intRes.reason, "mux_turn_interrupt");
    assert.equal(intRes.turnId, desktopTurnId);
    assert.equal(intRes.goalPaused, true);
    assert.equal(intRes.result?.status, "interrupted");

    // Both Desktop and Exoskeleton receive turn/completed(status=interrupted) & thread/goal/updated(paused)
    const desktopCompleted = await waitFor(() =>
      desktop.notifications.find((n) => n.method === "turn/completed" && n.params?.turn?.id === desktopTurnId),
    );
    const exoCompleted = await waitFor(() =>
      exoEvents.find((n) => n.method === "turn/completed" && n.params?.turn?.id === desktopTurnId),
    );
    assert.equal(desktopCompleted.params.turn.status, "interrupted");
    assert.equal(exoCompleted.params.turn.status, "interrupted");
    await waitFor(() => exoEvents.some((n) => n.method === "thread/goal/updated" && n.params?.status === "paused"));

    // Print explicit same-turnId proof line for verification logs
    console.log(
      `[MUX_SAME_TURN_PROOF] appServerPid=${appServerPid} desktopTurnId=${desktopTurnId} exoTurnId=${exoTurnId} steerTurnId=${steerRes.turnId} interruptTurnId=${intRes.turnId} interruptStatus=${intRes.state} goalPaused=${intRes.goalPaused}`,
    );

    // 5. Idle thread now accepts Exoskeleton turn/start with effort="persistent"
    const restartRes = await deliverCodex(
      process.execPath,
      { sessionId: threadId, text: "重新拉起持续模式", mode: "insert", effort: "persistent" },
      { exoHome: root, spawnChild: () => { throw Error("must_not_fallback_to_queue"); } },
    );
    assert.equal(restartRes.state, "inserted");
    assert.equal(restartRes.reason, "mux_turn_start");
    assert.ok(restartRes.turnId && restartRes.turnId !== desktopTurnId);
  } finally {
    sub?.close();
    await bridge.close();
    assert.equal(existsSync(bridge.metaFile), false, "codex-bridge.json must be cleaned up on exit");
    await rm(root, { recursive: true, force: true });
  }
});

test("ID 命名空间隔离、零响应泄露、Notification 双发、ServerRequest 唯一归 Desktop、UTF-8 跨分片无损与错 token 拒连", async () => {
  const root = await mkdtemp(join(tmpdir(), "exo-mux-isolation-"));
  const fakeScript = join(root, "fake-app-server.mjs");
  await writeFile(fakeScript, FAKE_APP_SERVER_SOURCE, "utf8");

  const hostInput = new PassThrough();
  const hostOutput = new PassThrough();
  const hostError = new PassThrough();
  const desktop = createDesktopStdioHarness(hostInput, hostOutput);

  const bridge = await startCodexMuxBridge({
    codexBin: process.execPath,
    argv: [fakeScript],
    exoHome: root,
    hostInput,
    hostOutput,
    hostError,
  });

  try {
    await desktop.rpc("initialize", { clientInfo: { name: "codex-desktop" } }, 1);
    desktop.notify("initialized", {});

    // 1. Bad token is immediately rejected and disconnected
    const badClient = await connectRawMuxClient(bridge.meta.port);
    badClient.send({ type: "auth", token: "0".repeat(64) });
    await waitFor(() => badClient.frames.length >= 1 && badClient.isClosed());
    assert.equal(badClient.frames[0].type, "auth_result");
    assert.equal(badClient.frames[0].ok, false);
    assert.equal(badClient.frames[0].error, "unauthorized");

    // 2. Two authenticated Exoskeleton clients + Desktop all send colliding `id: 1` concurrently
    const exo1 = await connectRawMuxClient(bridge.meta.port);
    const exo2 = await connectRawMuxClient(bridge.meta.port);
    exo1.send({ type: "auth", token: bridge.meta.token, subscribe: true });
    exo2.send({ type: "auth", token: bridge.meta.token, subscribe: true });
    await waitFor(() => exo1.frames.some((f) => f.type === "auth_result" && f.ok === true));
    await waitFor(() => exo2.frames.some((f) => f.type === "auth_result" && f.ok === true));

    const desktopRespCountBefore = desktop.rawResponses.length;
    const pDesktop = desktop.rpc("test/ping", { tag: "desktop-1", delayMs: 20 }, 1);
    exo1.send({ id: 1, method: "test/ping", params: { tag: "exo1-1", delayMs: 10 } });
    exo2.send({ id: 1, method: "test/ping", params: { tag: "exo2-1", delayMs: 5 } });

    // Disconnect an extra client mid-flight: its late response must NEVER leak to Desktop
    const exoDrop = await connectRawMuxClient(bridge.meta.port);
    exoDrop.send({ type: "auth", token: bridge.meta.token });
    await waitFor(() => exoDrop.frames.some((f) => f.type === "auth_result" && f.ok === true));
    exoDrop.send({ id: 99, method: "test/ping", params: { tag: "dropped-client", delayMs: 40 } });
    setTimeout(() => exoDrop.close(), 5);

    const desktopRes = await pDesktop;
    const exo1Res = await waitFor(() => exo1.frames.find((f) => f.id === 1 && f.result));
    const exo2Res = await waitFor(() => exo2.frames.find((f) => f.id === 1 && f.result));
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(desktopRes.tag, "desktop-1");
    assert.equal(desktopRes.seenRawId, 1);
    assert.equal(exo1Res.result.tag, "exo1-1");
    assert.match(String(exo1Res.result.seenRawId), /^exo_mux_/);
    assert.equal(exo2Res.result.tag, "exo2-1");
    assert.match(String(exo2Res.result.seenRawId), /^exo_mux_/);
    assert.notEqual(exo1Res.result.seenRawId, exo2Res.result.seenRawId);
    // Desktop must have received ONLY its own 1 response, zero Exoskeleton or dropped responses
    assert.equal(desktop.rawResponses.length - desktopRespCountBefore, 1);

    // 3. ServerRequest (`id` + `method`) routes EXCLUSIVELY to Desktop, NEVER to Exoskeleton subscribers
    await desktop.rpc("test/emitServerRequest", { serverReqId: "srv-req-42", threadId: "t-approval" }, 2);
    const srvReq = await waitFor(() => desktop.serverRequests.find((r) => r.id === "srv-req-42"));
    assert.equal(srvReq.method, "item/commandExecution/requestApproval");
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(exo1.frames.some((f) => f.method === "item/commandExecution/requestApproval"), false);
    assert.equal(exo2.frames.some((f) => f.method === "item/commandExecution/requestApproval"), false);

    // 4. Multi-byte UTF-8 notification split across chunks arrives intact on both Desktop & Exoskeleton
    await desktop.rpc("test/emitSplitUtf8", { threadId: "t-utf8" }, 3);
    const desktopUtf8 = await waitFor(() =>
      desktop.notifications.find((n) => n.method === "item/agentMessage/delta" && n.params?.threadId === "t-utf8"),
    );
    const exoUtf8 = await waitFor(() =>
      exo1.frames.find((n) => n.method === "item/agentMessage/delta" && n.params?.threadId === "t-utf8"),
    );
    assert.equal(desktopUtf8.params.delta, "多字节中文不乱码🚀");
    assert.equal(exoUtf8.params.delta, "多字节中文不乱码🚀");

    exo1.close();
    exo2.close();
  } finally {
    await bridge.close();
    await rm(root, { recursive: true, force: true });
  }
});

test("精准路由 shouldEnableMux、防递归 resolveRealCodexBin、非 app-server 纯透传退出码与归属清理保护", async () => {
  // 1. Routing rules
  assert.equal(shouldEnableMux(["app-server"]), true);
  assert.equal(shouldEnableMux(["app-server", "--stdio"]), true);
  assert.equal(shouldEnableMux(["app-server", "--listen", "stdio://"]), true);
  assert.equal(shouldEnableMux([
    "-c", "features.code_mode_host=true",
    "app-server", "--analytics-default-enabled",
    "-c", "features.prefer_mxc=true",
    "--plugin-mcp-launch-cwd", "unified-computer-use@openai-bundled", "cua_repl", "C:\\Users\\hp\\.codex",
    "--mcp-launch-cwd", "node_repl", "C:\\node_repl.exe", "C:\\Users\\hp\\.codex",
  ]), true);

  for (const args of [
    [],
    ["--version"],
    ["-V"],
    ["exec-server", "--concurrent-requests", "32"],
    ["queue", "--thread", randomUUID(), "--message", "hi"],
    ["doctor"],
    ["git-credential", "get"],
    ["app-server", "proxy"],
    ["app-server", "daemon", "version"],
    ["app-server", "--help"],
    ["app-server", "--listen", "ws://127.0.0.1:8765"],
    ["app-server", "--listen=unix://foo.sock"],
    ["app-server", "--listen", "off"],
  ]) {
    assert.equal(shouldEnableMux(args), false, `should not mux: ${JSON.stringify(args)}`);
  }

  // 2. Recursion guard on resolveRealCodexBin
  const root = await mkdtemp(join(tmpdir(), "exo-mux-resolve-"));
  try {
    const fakeSelf = join(root, "exo-codex-bridge.exe");
    const fakeReal = join(root, "codex.exe");
    await writeFile(fakeSelf, "self", "utf8");
    await writeFile(fakeReal, "real", "utf8");
    assert.throws(() => resolveRealCodexBin({ env: { EXO_REAL_CODEX_BIN: fakeSelf } }), /codex-mux-bridge itself/);
    assert.equal(resolveRealCodexBin({ env: { EXO_REAL_CODEX_BIN: fakeReal } }), fakeReal);

    // 3. Non-app-server passthrough preserves exact exit code
    const exitCode = await runPassthrough(process.execPath, ["-e", "process.exit(42)"]);
    assert.equal(exitCode, 42);

    // 4. Bridge cleanup must NOT delete codex-bridge.json if overwritten by a newer bridge PID
    const fakeScript = join(root, "fake-app-server.mjs");
    await writeFile(fakeScript, FAKE_APP_SERVER_SOURCE, "utf8");
    const hostInput = new PassThrough();
    const hostOutput = new PassThrough();
    const bridge = await startCodexMuxBridge({
      codexBin: process.execPath,
      argv: [fakeScript],
      exoHome: root,
      hostInput,
      hostOutput,
      hostError: new PassThrough(),
    });
    const newerMeta = { version: 1, pid: process.pid + 99999, port: 12345, token: "f".repeat(64) };
    await writeFile(bridge.metaFile, JSON.stringify(newerMeta), "utf8");
    await bridge.close();
    assert.equal(existsSync(bridge.metaFile), true, "newer bridge meta must not be deleted by older instance");
    const surviving = JSON.parse(await readFile(bridge.metaFile, "utf8"));
    assert.equal(surviving.pid, newerMeta.pid);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("真机 Windows csc.exe 隔离编译 exo-codex-bridge.exe 并实测跑穿一轮 JSON-RPC 往返 + 启停 API（零触碰真实注册表）", { timeout: 25000 }, async (t) => {
  const cscPath = findCscExe();
  if (process.platform !== "win32" || !cscPath) {
    t.skip("Windows csc.exe unavailable");
    return;
  }

  const root = await mkdtemp(join(tmpdir(), "exo-mux-csc-e2e-"));
  const tmpExoHome = join(root, "exo-home");
  const fakeBinDir = join(root, "fake-codex-bin");
  await mkdir(fakeBinDir, { recursive: true });

  const fakeAppScript = join(fakeBinDir, "fake-app-server.mjs");
  await writeFile(fakeAppScript, FAKE_APP_SERVER_SOURCE, "utf8");

  // Compile a tiny Win32 fake-codex.exe that runs `node fake-app-server.mjs` for `app-server`
  // and prints `codex-cli 0.180-fake` + exit 7 for `--version`.
  const fakeCodexExe = join(fakeBinDir, "codex.exe");
  const fakeCodexCs = join(fakeBinDir, "fake-codex.cs");
  const esc = (s) => s.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  await writeFile(
    fakeCodexCs,
    `using System;
using System.Runtime.InteropServices;
using System.Text;
internal static class FakeCodex {
  private const int STD_INPUT_HANDLE = -10, STD_OUTPUT_HANDLE = -11, STD_ERROR_HANDLE = -12;
  private const int STARTF_USESTDHANDLES = 0x00000100;
  private const uint CREATE_NO_WINDOW = 0x08000000, CREATE_UNICODE_ENVIRONMENT = 0x00000400, HANDLE_FLAG_INHERIT = 1, INFINITE = 0xFFFFFFFF;
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  private struct STARTUPINFO {
    public int cb; public string lpReserved, lpDesktop, lpTitle;
    public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags;
    public short wShowWindow, cbReserved2;
    public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError;
  }
  [StructLayout(LayoutKind.Sequential)]
  private struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [DllImport("kernel32.dll", SetLastError = true)] private static extern IntPtr GetStdHandle(int n);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern bool SetHandleInformation(IntPtr h, uint m, uint f);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern bool CreateProcessW(string app, StringBuilder cmd, IntPtr pa, IntPtr ta, bool inh, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll", SetLastError = true)] private static extern bool CloseHandle(IntPtr h);
  private static int Main(string[] args) {
    if (args.Length > 0 && args[0] == "--version") {
      Console.WriteLine("codex-cli 0.180-fake");
      return 7;
    }
    var hIn = GetStdHandle(STD_INPUT_HANDLE); var hOut = GetStdHandle(STD_OUTPUT_HANDLE); var hErr = GetStdHandle(STD_ERROR_HANDLE);
    if (hIn != IntPtr.Zero && hIn != new IntPtr(-1)) SetHandleInformation(hIn, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    if (hOut != IntPtr.Zero && hOut != new IntPtr(-1)) SetHandleInformation(hOut, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    if (hErr != IntPtr.Zero && hErr != new IntPtr(-1)) SetHandleInformation(hErr, HANDLE_FLAG_INHERIT, HANDLE_FLAG_INHERIT);
    var si = new STARTUPINFO { cb = Marshal.SizeOf(typeof(STARTUPINFO)), dwFlags = STARTF_USESTDHANDLES, hStdInput = hIn, hStdOutput = hOut, hStdError = hErr };
    var cmd = new StringBuilder("\\"${esc(process.execPath)}\\" \\"${esc(fakeAppScript)}\\"");
    PROCESS_INFORMATION pi;
    if (!CreateProcessW("${esc(process.execPath)}", cmd, IntPtr.Zero, IntPtr.Zero, true, CREATE_UNICODE_ENVIRONMENT | CREATE_NO_WINDOW, IntPtr.Zero, null, ref si, out pi)) return 1;
    try { WaitForSingleObject(pi.hProcess, INFINITE); uint c = 0; GetExitCodeProcess(pi.hProcess, out c); return unchecked((int)c); }
    finally { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
  }
}
`,
    "utf8",
  );
  const compileFake = spawnSync(
    cscPath,
    ["/nologo", "/optimize+", "/target:exe", `/out:${fakeCodexExe}`, fakeCodexCs],
    { windowsHide: true, shell: false, encoding: "utf8", timeout: 20000 },
  );
  assert.equal(compileFake.status, 0, `fake-codex.exe compile failed: ${compileFake.stdout} ${compileFake.stderr}`);

  let launcherProc = null;
  try {
    // 1. Build real exo-codex-bridge.exe via codex-mux-setup.mjs into isolated temp exoHome
    const built = buildBridgeLauncher({ exoHome: tmpExoHome });
    assert.equal(built.ok, true, built.error || "buildBridgeLauncher failed");
    assert.equal(existsSync(built.launcherPath), true);

    const isolatedEnv = {
      ...process.env,
      EXOSKELETON_HOME: tmpExoHome,
      EXO_REAL_CODEX_BIN: fakeCodexExe,
    };

    // 2. Non-app-server invocation via compiled exo-codex-bridge.exe -> pure passthrough + exit code 7
    const verRes = spawnSync(built.launcherPath, ["--version"], {
      env: isolatedEnv,
      windowsHide: true,
      shell: false,
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(verRes.status, 7);
    assert.match(verRes.stdout || "", /codex-cli 0\.180-fake/);

    // 3. Start `exo-codex-bridge.exe app-server` as a real Win32 child process and run a full JSON-RPC roundtrip
    launcherProc = spawn(built.launcherPath, ["app-server"], {
      env: isolatedEnv,
      windowsHide: true,
      shell: false,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const desktop = createDesktopStdioHarness(launcherProc.stdin, launcherProc.stdout);

    // Wait for codex-bridge.json written by the bridge child process
    const metaPath = bridgeMetaPath(tmpExoHome);
    await waitFor(() => existsSync(metaPath), 8000);

    // Desktop side JSON-RPC over exo-codex-bridge.exe stdio
    const initRes = await desktop.rpc("initialize", { clientInfo: { name: "desktop-via-exe" } });
    desktop.notify("initialized", {});
    assert.equal(initRes.userAgent, "fake-codex-app-server/0.180");

    const threadId = randomUUID();
    const startRes = await desktop.rpc("turn/start", { threadId, input: [{ type: "text", text: "exe e2e" }] });
    assert.ok(startRes.turnId);

    // Exoskeleton side JSON-RPC over loopback TCP to the SAME app-server via codexLocal
    const exoTurns = await codexLocal(
      fakeCodexExe,
      async (rpc, ctx) => {
        assert.equal(ctx.transport, "mux");
        return rpc("thread/turns/list", { threadId, sortDirection: "desc", limit: 1 });
      },
      { exoHome: tmpExoHome, spawnChild: () => { throw Error("must_not_spawn"); } },
    );
    assert.equal(exoTurns.data[0].id, startRes.turnId);

    // 4. Verify enable / status / disable APIs using in-memory mocked env store (NEVER touches real registry)
    const mockUserEnv = new Map();
    const readUserEnv = (k) => mockUserEnv.get(k) ?? null;
    const writeUserEnv = (k, v) => {
      if (v === null) mockUserEnv.delete(k);
      else mockUserEnv.set(k, v);
    };

    const enabled = await enableMuxBridge({
      exoHome: tmpExoHome,
      env: isolatedEnv,
      readUserEnv,
      writeUserEnv,
    });
    assert.equal(enabled.ok, true);
    assert.equal(mockUserEnv.get("CODEX_CLI_PATH"), built.launcherPath);

    const statusOn = await getMuxBridgeStatus({
      exoHome: tmpExoHome,
      env: isolatedEnv,
      readUserEnv,
    });
    assert.equal(statusOn.enabled, true);
    assert.equal(statusOn.runtime.running, true);
    assert.equal(statusOn.realCodexBin, fakeCodexExe);

    const disabled = await disableMuxBridge({
      exoHome: tmpExoHome,
      readUserEnv,
      writeUserEnv,
    });
    assert.equal(disabled.ok, true);
    assert.equal(disabled.changed, true);
    assert.equal(mockUserEnv.has("CODEX_CLI_PATH"), false);

    // Close Desktop stdio pipe -> exo-codex-bridge.exe shuts down and removes codex-bridge.json
    const exitDone = new Promise((res) => launcherProc.once("exit", (code) => res(code)));
    launcherProc.stdin.end();
    await exitDone;
    launcherProc = null;
    await waitFor(() => !existsSync(metaPath), 4000);
  } finally {
    if (launcherProc && launcherProc.exitCode === null) {
      try { launcherProc.kill(); } catch {}
      await new Promise((r) => setTimeout(r, 150));
    }
    await rm(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});
