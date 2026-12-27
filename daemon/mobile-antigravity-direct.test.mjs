// Regression tests for the two straight-line mobile <-> Antigravity channels:
// 1. Direct transcript.jsonl history reads regardless of workspace context (standalone, mounted, or arbitrary).
// 2. Direct sidecar delivery via ANTIGRAVITY_AGENTAPI_EXE (`language_server.exe agentapi send-message --as-user`)
//    with full UTF-8 / multiline / quoted content and honest `sent_live` + `activatedLive: true` receipts.
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { getSessionHistory } from "./session-visible-history.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { findAgentapiExe, invocation, notify, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";

const cleanup = (t, fn) => (t.after ? t.after(fn) : t.onTestFinished(fn));
const userRow = (content, extra = {}) => ({ type: "USER_INPUT", source: "USER_EXPLICIT", content, ...extra });
const modelRow = (response, extra = {}) => ({ type: "PLANNER_RESPONSE", source: "MODEL", response, ...extra });

test("straight-line history: reads transcript.jsonl directly across standalone, mounted, and arbitrary workspace contexts with exact workspaceDir echo and paging", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-ag-direct-hist-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const root = join(base, ".gemini");
  const exoHome = join(base, "hub");
  const mountedA = join(base, "proj-a");
  const mountedB = join(base, "proj-b");
  const arbitraryC = join(base, "proj-unmounted");
  const sid = randomUUID();
  const logDir = join(root, "antigravity", "brain", sid, ".system_generated", "logs");
  for (const d of [exoHome, mountedA, mountedB, arbitraryC, logDir]) await mkdir(d, { recursive: true });

  // Mix rows carrying different workspaceDir metadata — direct mode must NOT drop any real dialogue rows for this session
  const rows = [];
  for (let i = 0; i < 30; i++) {
    if (i % 2 === 0) {
      rows.push(userRow(`<USER_REQUEST>\n第 ${i} 轮中文提问\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\ntime\n</ADDITIONAL_METADATA>`, {
        workspaceDir: i % 4 === 0 ? mountedA : mountedB,
      }));
    } else {
      rows.push(modelRow(`第 ${i} 轮完整答复`, {
        thinking: "internal-hidden-thought",
        workspacePaths: [mountedB],
      }));
    }
  }
  await writeFile(join(logDir, "transcript.jsonl"), rows.map(r => JSON.stringify(r)).join("\n") + "\n", "utf8");

  const source = createAgVisibleSource({
    exoHome,
    root,
    workspaces: () => [mountedA, mountedB],
    isKnownSession: async id => id === sid,
  });

  // Even if the session was previously bound to mountedA in ag-visible-sessions-v1.json,
  // querying with "", mountedB, or an arbitrary unmounted path must all succeed directly.
  assert.equal(source.remember({
    conversationId: sid,
    hookEvent: "SessionStart",
    cwd: mountedA,
    historyRef: { product: "antigravity", sessionId: sid, workspaceDir: mountedA },
  }), true);

  for (const requestedWs of ["", mountedA, mountedB, arbitraryC]) {
    const page1 = await getSessionHistory(
      { hostId: "antigravity", sessionId: sid, workspaceDir: requestedWs },
      {
        dirs: [mountedA, mountedB],
        readAgHistory: source.read,
        describeHistory: source.describe,
        isKnownAntigravitySession: async id => id === sid,
      },
    );
    assert.equal(page1.ok, true, `expected ok for ws=${requestedWs}`);
    assert.equal(page1.hostId, "antigravity");
    assert.equal(page1.sessionId, sid);
    assert.equal(page1.workspaceDir, requestedWs);
    assert.equal(page1.scope, "native");
    assert.equal(page1.notice, "反重力 · 原会话实时记录");
    assert.equal(page1.messages.length, 24);
    assert.equal(page1.messages.at(-1).text, "第 29 轮完整答复");
    assert.ok(page1.nextCursor);
    assert.equal(JSON.stringify(page1).includes("internal-hidden-thought"), false);
    assert.equal(JSON.stringify(page1).includes("宿主未提供完整对话记录"), false);

    // Pagination must also preserve requested workspaceDir verbatim and fetch remaining 6 messages
    const page2 = await getSessionHistory(
      { hostId: "antigravity", sessionId: sid, workspaceDir: requestedWs, cursor: page1.nextCursor },
      {
        dirs: [mountedA, mountedB],
        readAgHistory: source.read,
        describeHistory: source.describe,
        isKnownAntigravitySession: async id => id === sid,
      },
    );
    assert.equal(page2.ok, true);
    assert.equal(page2.workspaceDir, requestedWs);
    assert.equal(page2.scope, "native");
    assert.equal(page2.messages.length, 6);
    assert.equal(page2.messages[0].text, "第 0 轮中文提问");
    assert.equal(page2.nextCursor, undefined);
  }
});

test("straight-line send: receiver uses ANTIGRAVITY_AGENTAPI_EXE with --as-user for multiline Chinese text, falls back gracefully if --as-user exits nonzero, and never splices text into .bat", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-ag-direct-exe-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const fakeExe = join(base, "language_server.exe");
  await writeFile(fakeExe, "stub", "utf8");

  assert.equal(findAgentapiExe({ ANTIGRAVITY_AGENTAPI_EXE: fakeExe }), fakeExe);
  assert.equal(findAgentapiExe({ ANTIGRAVITY_AGENTAPI_EXE: "relative/language_server.exe" }), "");

  const sid = randomUUID();
  const multilineChinese = "第一行：请检查 \"引号\" 和 %PATH%\n第二行：中文与特殊符号 & | > <";
  const delivery = {
    deliveryId: "SD-direct01-abcd",
    targetSessionId: sid,
    directAsUser: true,
    message: multilineChinese,
    model: "flash",
  };

  // 1. Official language_server.exe invocation includes `agentapi send-message --as-user --model flash <sid> <content>` with shell: false
  const spec = invocation(fakeExe, delivery);
  assert.deepEqual(spec, {
    file: fakeExe,
    args: ["agentapi", "send-message", "--as-user", "--model", "flash", sid, multilineChinese],
    verbatim: false,
    directAsUser: true,
    asUser: true,
  });

  // Invalid model injection is dropped cleanly
  const badModelSpec = invocation(fakeExe, { ...delivery, model: "flash && calc" });
  assert.deepEqual(badModelSpec.args, ["agentapi", "send-message", "--as-user", sid, multilineChinese]);

  // 2. Fallback when `--as-user` exits non-zero (e.g. non-sidecar environment): retries once without `--as-user`
  const calls = [];
  const fakeSpawn = (file, args, opts) => {
    calls.push({ file, args, opts });
    const child = new EventEmitter();
    child.kill = () => {};
    queueMicrotask(() => {
      child.emit("spawn");
      child.emit("exit", calls.length === 1 ? 1 : 0, null);
    });
    return child;
  };
  const outcome = await notify(fakeExe, delivery, fakeSpawn, 2000);
  assert.deepEqual(outcome, { state: "accepted", reason: "agentapi_exit_0" });
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].args, ["agentapi", "send-message", "--as-user", "--model", "flash", sid, multilineChinese]);
  assert.equal(calls[0].opts.shell, false);
  assert.deepEqual(calls[1].args, ["agentapi", "send-message", sid, multilineChinese]);
  assert.equal(calls[1].opts.shell, false);

  // 3. Windows .bat fallback NEVER splices user message text into cmd.exe
  if (process.platform === "win32") {
    const bat = join(base, "agentapi.bat");
    const batSpec = invocation(bat, delivery);
    assert.ok(batSpec && batSpec.verbatim === true);
    assert.equal(batSpec.args.at(-1).includes("第一行"), false);
    assert.equal(batSpec.args.at(-1).includes(delivery.deliveryId), true);
  }
});

test("end-to-end mobile HTTP & E2EE stream direct send to both standalone and workspace Antigravity sessions returns sent_live, activatedLive=true, queued=false and aligns ShellMind receipt contract", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-ag-direct-e2e-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const home = join(base, "hub");
  const ws = join(base, "project");
  const fakeExe = join(base, "language_server.exe");
  await mkdir(home, { recursive: true });
  await mkdir(ws, { recursive: true });
  await writeFile(fakeExe, "stub", "utf8");

  const sidStandalone = randomUUID();
  const sidMounted = randomUUID();
  const spawnedCalls = [];
  const receiver = await startReceiver({
    home,
    command: fakeExe,
    deliver: (cmd, d) => notify(cmd, d, (file, args, opts) => {
      spawnedCalls.push({ file, args, opts });
      const child = new EventEmitter();
      child.kill = () => {};
      queueMicrotask(() => {
        child.emit("spawn");
        child.emit("exit", 0, null);
      });
      return child;
    }),
  });
  cleanup(t, () => receiver.close());

  const sessions = [
    { id: sidStandalone, sessionId: sidStandalone, hostId: "antigravity", title: "独立主会话", workspaceDir: "" },
    { id: sidMounted, sessionId: sidMounted, hostId: "antigravity", title: "项目主会话", workspaceDir: ws },
  ];
  const relayRoutes = new Map();
  const relay = mountSessionRelayRoutes(
    { register: r => { relayRoutes.set(r.path, r.handler); return () => {}; } },
    {
      exoHome: home,
      codexReturnEnabled: false,
      allowWake: () => ({ allowed: true }),
      getConnectedShells: () => [],
      getAntigravityApi: () => ({
        hasCredentials: () => false,
        listSessions: async () => ({ hostId: "antigravity", hostName: "Antigravity", source: "brain_live", hasLsCredentials: false, sessions }),
      }),
      readJsonBody: async req => req.body,
      sendJson: (res, code, body) => { res.statusCode = code; res.end(JSON.stringify(body)); },
    },
  );
  cleanup(t, () => relay.dispose());

  const mobileRoutes = new Map();
  const mobileHost = mountMobileHostRoutes(
    {
      register: r => { mobileRoutes.set(r.path, r.handler); return () => {}; },
      async dispatch(req, res) {
        const handler = relayRoutes.get(req.url.split("?")[0]);
        if (!handler) { res.statusCode = 404; res.end("{}"); return; }
        await handler(req, res);
      },
    },
    {
      exoHome: home,
      disableHostProcessDiscovery: true,
      allowLiveHostDiscovery: false,
      getSessionRelay: () => relay,
      projectReceiver: async () => ({ ready: true, sessions }),
      checkAccess: () => ({ ok: true }),
      readJsonBody: async req => req.body,
      sendJson: (res, status, body) => Object.assign(res, { status, body }),
    },
  );
  cleanup(t, () => mobileHost.dispose());

  const scope = "c".repeat(64);
  const postChat = async body => {
    const res = {};
    await mobileRoutes.get("/api/exoskeleton/mobile/chat")(
      { method: "POST", url: "/api/exoskeleton/mobile/chat", headers: { authorization: "Bearer phone-pair-1" }, exoAuthenticatedEnvelope: true, body },
      res,
    );
    return res;
  };

  // 1. Standalone Antigravity session (workspaceDir: "") via paired HTTP with receiptScope
  const standaloneMsg = "手机远程指令：\n请直接汇报进度";
  const rStandalone = await postChat({
    targetHostId: "antigravity",
    sessionId: sidStandalone,
    workspaceDir: "",
    mode: "existing",
    requestId: "req-standalone-live-1",
    idempotencyKey: "req-standalone-live-1",
    autoActivateIdle: true,
    text: standaloneMsg,
    receiptScope: scope,
  });
  assert.equal(rStandalone.status, 200, JSON.stringify(rStandalone.body));
  assert.equal(rStandalone.body.ok, true);
  assert.equal(rStandalone.body.hostId, "antigravity");
  assert.equal(rStandalone.body.sessionId, sidStandalone);
  assert.equal(rStandalone.body.conversationId, sidStandalone);
  assert.equal(rStandalone.body.workspaceDir, "");
  assert.equal(rStandalone.body.deliveryStatus, "sent_live");
  assert.equal(rStandalone.body.activatedLive, true);
  assert.equal(rStandalone.body.queued, false);
  assert.equal(rStandalone.body.receiptSupported, true);
  assert.equal(rStandalone.body.state, "accepted");
  assert.equal(rStandalone.body.readConfirmed, false);
  assert.equal(rStandalone.body.wake.state, "accepted");
  assert.deepEqual(spawnedCalls[0].args, ["agentapi", "send-message", "--as-user", sidStandalone, standaloneMsg]);

  // Follow-up receipt poll for the standalone session also satisfies ShellMind RemoteCodexChat.readRelay()
  const rStandalonePoll = await postChat({
    action: "receipt",
    targetHostId: "antigravity",
    sessionId: sidStandalone,
    workspaceDir: "",
    requestId: "req-standalone-live-1",
    deliveryId: rStandalone.body.deliveryId,
    receiptScope: scope,
  });
  assert.equal(rStandalonePoll.status, 200, JSON.stringify(rStandalonePoll.body));
  assert.equal(rStandalonePoll.body.ok, true);
  assert.equal(rStandalonePoll.body.workspaceDir, "");
  assert.equal(rStandalonePoll.body.deliveryStatus, "sent_live");
  assert.equal(rStandalonePoll.body.state, "accepted");
  assert.equal(rStandalonePoll.body.readConfirmed, false);
  assert.equal(rStandalonePoll.body.receiptSupported, true);

  const standaloneReceipt={action:"receipt",targetHostId:"antigravity",sessionId:sidStandalone,
    requestId:"req-standalone-live-1",workspaceDir:"",receiptScope:scope};
  const byRequest=await postChat(standaloneReceipt);
  assert.equal(byRequest.body.deliveryId,rStandalone.body.deliveryId);
  assert.equal(byRequest.body.state,"accepted");
  assert.equal((await postChat({...standaloneReceipt,receiptScope:"d".repeat(64)})).body.ok,false);
  assert.equal((await postChat({...standaloneReceipt,workspaceDir:ws})).body.ok,false);
  assert.equal(spawnedCalls.length,1);

  // 2. Mounted workspace Antigravity session via paired HTTP (mobile-turns path)
  const mountedMsg = "项目会话指令：直接跑完验证";
  const rMounted = await postChat({
    targetHostId: "antigravity",
    sessionId: sidMounted,
    workspaceDir: ws,
    mode: "existing",
    requestId: "req-mounted-live-1",
    idempotencyKey: "req-mounted-live-1",
    autoActivateIdle: true,
    text: mountedMsg,
    receiptScope: scope,
  });
  assert.equal(rMounted.status, 200, JSON.stringify(rMounted.body));
  assert.equal(rMounted.body.ok, true);
  assert.equal(rMounted.body.hostId, "antigravity");
  assert.equal(rMounted.body.sessionId, sidMounted);
  assert.equal(rMounted.body.workspaceDir, ws);
  assert.equal(rMounted.body.deliveryStatus, "sent_live");
  assert.equal(rMounted.body.activatedLive, true);
  assert.equal(rMounted.body.queued, false);
  assert.equal(rMounted.body.state, "accepted");
  assert.equal(rMounted.body.readConfirmed, false);
  assert.equal(rMounted.body.receiptSupported, true);
  assert.deepEqual(spawnedCalls[1].args, ["agentapi", "send-message", "--as-user", sidMounted, mountedMsg]);

  // 3. E2EE WS stream send to standalone Antigravity session
  const stream = createE2eeStreamHandlers({
    exoHome: home,
    sessionRelay: relay,
    projectReceiver: async () => ({ ready: true, sessions }),
    getActiveWorkspaceDir: () => ws,
  });
  const wsRes = await stream.onSessionSend({
    deviceId: "phone-ws-1",
    paired: true,
    requestId: "req-ws-standalone-1",
    hostId: "antigravity",
    sessionId: sidStandalone,
    workspaceDir: "",
    text: "WS 通道直发原文",
    emitDelta: () => {},
  });
  assert.equal(wsRes.ok, true);
  assert.equal(wsRes.hostId, "antigravity");
  assert.equal(wsRes.sessionId, sidStandalone);
  assert.equal(wsRes.workspaceDir, "");
  assert.equal(wsRes.deliveryStatus, "sent_live");
  assert.equal(wsRes.activatedLive, true);
  assert.equal(wsRes.queued, false);
  assert.deepEqual(spawnedCalls[2].args, ["agentapi", "send-message", "--as-user", sidStandalone, "WS 通道直发原文"]);

  // 4. Honest fallback when sidecar receiver is closed/unavailable -> keeps queued_for_hook_inject
  receiver.close();
  const offlineRes = await postChat({
    targetHostId: "antigravity",
    sessionId: sidStandalone,
    workspaceDir: "",
    mode: "existing",
    requestId: "req-offline-1",
    idempotencyKey: "req-offline-1",
    autoActivateIdle: true,
    text: "侧车离线时的消息",
    receiptScope: scope,
  });
  assert.equal(offlineRes.status, 200);
  assert.equal(offlineRes.body.ok, true);
  assert.equal(offlineRes.body.deliveryStatus, "queued_for_hook_inject");
  assert.equal(offlineRes.body.queued, true);
  assert.equal(offlineRes.body.activatedLive, false);
  assert.equal(offlineRes.body.wake.reason, "receiver_not_loaded");
});
