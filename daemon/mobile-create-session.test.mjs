/**
 * Unit tests for mobile session creation (`POST /api/exoskeleton/mobile/sessions/create`),
 * extended `GET /api/exoskeleton/mobile/sessions` capabilities/models/workspaces,
 * E2EE stream `session.create` & tunnel allowlist, and title/summary hygiene fixes.
 * Pure in-process / loopback mock tests; never touches ambient Antigravity LS or real disk state.
 */
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { mergeMobileSessions } from "./mobile-project-receiver.mjs";
import { isAllowedE2eeInnerPath } from "./remote-tunnel.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { createE2eeStreamServer, deriveStreamKeys, encryptStreamFrame, decryptStreamFrame, encodeWsFrame, createWsFrameParser } from "./e2ee-stream.mjs";
import { randomBytes } from "node:crypto";
import { createDshSessionRuntime } from "../loader/host-config.js";
import { sendDshRelayTurn } from "../loader/dsh-mobile-turn.js";

function cleanupAfter(t, fn) {
  if (typeof t?.after === "function") t.after(fn);
  else if (typeof t?.onTestFinished === "function") t.onTestFinished(fn);
}

function createRouter() {
  const routes = new Map();
  return {
    register(r) {
      routes.set(r.path, r.handler);
      return () => routes.delete(r.path);
    },
    async dispatch(req, res) {
      const pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      const handler = routes.get(pathname);
      if (!handler) {
        res.statusCode = 404;
        res.end(JSON.stringify({ ok: false, error: "not_found" }));
        return;
      }
      await handler(req, res);
    },
    getHandler(path) {
      return routes.get(path);
    },
  };
}

async function callRoute(router, { method = "GET", url, body, bearer = "paired-phone-token" } = {}) {
  let status = 200;
  const chunks = [];
  const req = {
    method,
    url,
    headers: {
      host: "127.0.0.1",
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
    },
    socket: { remoteAddress: "127.0.0.1" },
    ...(body !== undefined ? { body } : {}),
  };
  const res = {
    statusCode: 200,
    setHeader() {},
    write(c) {
      if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8"));
    },
    end(c) {
      if (c !== undefined) this.write(c);
      status = this.statusCode || 200;
    },
  };
  await router.dispatch(req, res);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  return { status, data: raw ? JSON.parse(raw) : {} };
}

function sendJsonAdapter(res, status, data) {
  res.statusCode = status;
  res.end(JSON.stringify(data));
}

async function startMockAgyServer(handler) {
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      const body = raw.trim() ? JSON.parse(raw) : {};
      const method = String(req.url || "").split("/").pop();
      const out = handler({ method, headers: req.headers, body });
      res.statusCode = out?.status || 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(out?.data || {}));
    });
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const addr = srv.address();
  return {
    lsAddress: `127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => srv.close(() => resolve())),
  };
}

test("unpaired request to POST /api/exoskeleton/mobile/sessions/create returns 403 pair_required", async (t) => {
  const router = createRouter();
  const mobile = mountMobileHostRoutes(router, {
    disableHostProcessDiscovery: true,
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => mobile.dispose());

  const res = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    bearer: "",
    body: { hostId: "antigravity", text: "你好" },
  });
  assert.equal(res.status, 403);
  assert.equal(res.data.ok, false);
  assert.equal(res.data.reason, "pair_required");
});

test("POST /api/exoskeleton/mobile/sessions/create validates hostId, text, title, workspaceDir, requestId and rejects unsupported tier/effort fields", async (t) => {
  const router = createRouter();
  const mobile = mountMobileHostRoutes(router, {
    disableHostProcessDiscovery: true,
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => mobile.dispose());

  const invalidBodies = [
    { text: "hello" }, // missing hostId
    { hostId: "auto", text: "hello" }, // auto forbidden
    { hostId: "antigravity", targetHostId: "dsh", text: "hello" }, // conflicting hostId
    { hostId: "antigravity", text: "   " }, // empty text
    { hostId: "antigravity", text: "x".repeat(20001) }, // text > 20000
    { hostId: "antigravity", text: "hello", title: "t".repeat(121) }, // title > 120
    { hostId: "antigravity", text: "hello", workspaceDir: "relative/path" }, // non-absolute ws
    { hostId: "antigravity", text: "hello", workspaceDir: "C:\\work\\..\\escape" }, // traversal
    { hostId: "antigravity", text: "hello", workspaceDir: "C:\\work\\bad\0dir" }, // NUL byte
    { hostId: "antigravity", text: "hello", model: "m".repeat(81) }, // model > 80
    { hostId: "antigravity", text: "hello", provider: "p".repeat(81) }, // provider > 80
    { hostId: "antigravity", text: "hello", requestId: "r1", idempotencyKey: "r2" }, // conflicting reqId
    { hostId: "antigravity", text: "hello", tier: "high" },
    { hostId: "antigravity", text: "hello", effort: "high" },
    { hostId: "antigravity", text: "hello", reasoningEffort: "medium" },
    { hostId: "antigravity", text: "hello", modelReasoningEffort: "high" },
    { hostId: "antigravity", text: "hello", thinking_level: "high" },
    { hostId: "antigravity", text: "hello", sessionMode: "sandbox" },
    { hostId: "antigravity", text: "hello", accountScope: "work" },
  ];

  for (const body of invalidBodies) {
    const res = await callRoute(router, {
      method: "POST",
      url: "/api/exoskeleton/mobile/sessions/create",
      body,
    });
    assert.equal(res.status, 400, `Expected 400 for ${JSON.stringify(body)}, got ${res.status}: ${JSON.stringify(res.data)}`);
    assert.equal(res.data.ok, false);
  }
});

test("GET /api/exoskeleton/mobile/sessions exposes supportsCreateLive, models, createUnavailableReason and deduplicated filtered workspaces", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "mobile-create-list-"));
  const realWsA = process.platform === "win32" ? "D:\\Projects\\AlphaChem" : "/workspace/AlphaChem";
  const realWsB = process.platform === "win32" ? "D:\\Projects\\BetaLab" : "/workspace/BetaLab";
  const noiseTempWs = join(tmpdir(), "exo-test-noise-dir");
  const brainScratchWs = join(home, ".gemini", "antigravity", "brain", "11111111-2222-3333-4444-555555555555", "scratch");

  const agyServer = await startMockAgyServer(({ method }) => {
    if (method === "ListConversations") {
      return {
        status: 200,
        data: {
          conversations: [
            {
              id: "ag-conv-1",
              workspaceDir: realWsB,
              annotations: { title: "真实反重力会话" },
              state: { runState: "RUN_STATE_IDLE", summary: "E:\\360MoveData\\Users\\hp\\Desktop\\化学论文" },
            },
            {
              id: "ag-conv-2",
              workspaceDir: realWsA,
              annotations: { title: "自然语言摘要会话" },
              state: { runState: "RUN_STATE_IDLE", summary: "E:\\proj 修复了登录鉴权问题" },
            },
            {
              id: "ag-conv-3",
              workspaceDir: realWsA,
              annotations: { title: "POSIX路径摘要会话" },
              state: { runState: "RUN_STATE_IDLE", summary: "/Users/alice/projects/demo" },
            },
          ],
        },
      };
    }
    return { status: 404, data: {} };
  });

  const router = createRouter();
  router.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions",
    handler: async (_req, res) => {
      sendJsonAdapter(res, 200, {
        ok: true,
        hosts: [
          {
            hostId: "dsh",
            hostName: "DeepSeek Harness",
            supportsCreateLive: true,
            models: [
              { id: "deepseek-chat", label: "DeepSeek V3", provider: "deepseek" },
              { id: "deepseek-chat", label: "Duplicate Ignored", provider: "deepseek" },
              { id: "", label: "Invalid Empty" },
              { id: "claude-sonnet-4", label: "Claude Sonnet 4", provider: "anthropic" },
            ],
          },
        ],
        sessions: [
          { id: "dsh-sess-1", hostId: "dsh", title: "DSH 活跃会话", workspaceDir: realWsA, runState: "RUN_STATE_IDLE" },
        ],
      });
    },
  });

  const mobile = mountMobileHostRoutes(router, {
    exoHome: home,
    allowLiveHostDiscovery: true,
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    getConnectedShells: () => [
      {
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        connected: true,
        callable: true,
        provides: [{ id: "session.sendMessage", mode: "rpc", endpoint: "http://127.0.0.1:49000/send" }],
      },
      {
        hostId: "custom-readonly",
        hostName: "只读桥接",
        connected: true,
        callable: false,
        provides: [],
      },
    ],
    codexMobile: {
      listCodexMobile: async () => ({
        ok: true,
        sessions: [{ hostId: "codex", id: "cx-1", title: "Codex 已有线程", workspaceDir: realWsA, runState: "RUN_STATE_IDLE" }],
      }),
    },
    getWorkspacesPayload: () => ({
      activeWorkspaceDir: realWsA,
      workspaces: [
        { workspaceDir: realWsA, isActive: true },
        { workspaceDir: realWsA.toLowerCase(), isActive: false }, // duplicate case
        { workspaceDir: noiseTempWs, isActive: false }, // noise temp dir
        { workspaceDir: brainScratchWs, isActive: false }, // brain scratch noise
      ],
    }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });

  cleanupAfter(t, async () => {
    mobile.dispose();
    await agyServer.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });

  // Before LS creds -> antigravity supportsCreateLive: false
  const before = await callRoute(router, { url: "/api/exoskeleton/mobile/sessions" });
  assert.equal(before.status, 200);
  assert.equal(before.data.ok, true);
  const agBefore = before.data.groups.find((g) => g.hostId === "antigravity");
  assert.equal(agBefore.supportsCreateLive, false);
  assert.equal(agBefore.models.length, 5);
  assert.deepEqual(
    agBefore.models.map((m) => m.id),
    ["flash_lite", "flash", "pro", "gemini-4-hydrogen-high", "gemini-4-neon-high"],
  );
  assert.match(agBefore.createUnavailableReason, /反重力直连通道/);

  const dshGroup = before.data.groups.find((g) => g.hostId === "dsh");
  assert.equal(dshGroup.supportsCreateLive, true);
  assert.equal(dshGroup.createUnavailableReason, "");
  assert.deepEqual(dshGroup.models, [
    { id: "deepseek-chat", label: "DeepSeek V3", provider: "deepseek" },
    { id: "claude-sonnet-4", label: "Claude Sonnet 4", provider: "anthropic" },
  ]);

  const codexGroup = before.data.groups.find((g) => g.hostId === "codex");
  assert.equal(codexGroup.supportsCreateLive, false);
  assert.deepEqual(codexGroup.models, []);
  assert.match(codexGroup.createUnavailableReason, /Codex/);

  const customGroup = before.data.groups.find((g) => g.hostId === "custom-readonly");
  assert.equal(customGroup.supportsCreateLive, false);
  assert.ok(customGroup.createUnavailableReason.length > 0);

  // Register memory-only LS creds -> antigravity supportsCreateLive becomes true
  mobile.recordAntigravityTelemetry({
    agyChannel: { lsAddress: agyServer.lsAddress, csrfToken: "synthetic-csrf-token-1" },
  });
  const after = await callRoute(router, { url: "/api/exoskeleton/mobile/sessions?refresh=1" });
  assert.equal(after.status, 200);
  const agAfter = after.data.groups.find((g) => g.hostId === "antigravity");
  assert.equal(agAfter.supportsCreateLive, true);
  assert.equal(agAfter.createUnavailableReason, "");

  // Bare disk path summaries cleaned while natural-language summary preserved
  const sBareWin = after.data.sessions.find((s) => s.id === "ag-conv-1");
  const sNatural = after.data.sessions.find((s) => s.id === "ag-conv-2");
  const sBarePosix = after.data.sessions.find((s) => s.id === "ag-conv-3");
  assert.equal(sBareWin.summary, "");
  assert.equal(sNatural.summary, "E:\\proj 修复了登录鉴权问题");
  assert.equal(sBarePosix.summary, "");

  // Top-level workspaces deduplicated and noise filtered (contains realWsA and realWsB, drops temp & brain scratch)
  assert.ok(Array.isArray(after.data.workspaces));
  const wsDirs = after.data.workspaces.map((w) => w.workspaceDir);
  assert.ok(wsDirs.includes(realWsA));
  assert.ok(wsDirs.includes(realWsB));
  assert.equal(wsDirs.length, 2);
  assert.equal(after.data.workspaces.find((w) => w.workspaceDir === realWsA).active, true);
  assert.equal(after.data.workspaces.find((w) => w.workspaceDir === realWsB).active, false);

  // Stop mock LS server -> network error makes hasLsCredentials=false & supportsCreateLive=false (no false positive!)
  await agyServer.close();
  const afterDown = await callRoute(router, { url: "/api/exoskeleton/mobile/sessions?refresh=1" });
  const agDown = afterDown.data.groups.find((g) => g.hostId === "antigravity");
  assert.equal(agDown.hasLsCredentials, false);
  assert.equal(agDown.supportsCreateLive, false);
  assert.ok(agDown.createUnavailableReason.length > 0);
});

test("POST /api/exoskeleton/mobile/sessions/create creates Antigravity session with title/model/workspace, enforces idempotency, refreshes cache, and returns 503 when offline", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "mobile-create-ag-"));
  const ws = join(home, "ChemProject");
  mkdirSync(ws, { recursive: true });

  const agyCalls = [];
  const liveConvs = [];
  const agyServer = await startMockAgyServer(({ method, body }) => {
    agyCalls.push({ method, body });
    if (method === "CreateConversation") {
      const id = `ag-new-${liveConvs.length + 1}`;
      const conv = {
        id,
        annotations: { title: body.title || "自动标题" },
        state: { runState: "RUN_STATE_RUNNING", summary: "" },
      };
      liveConvs.push({ ...conv, workspaceDir: ws });
      return { status: 200, data: { conversation: conv } };
    }
    if (method === "ListConversations") {
      return { status: 200, data: { conversations: liveConvs } };
    }
    return { status: 404, data: {} };
  });

  const router = createRouter();
  let mobile;
  const relay = mountSessionRelayRoutes(router, {
    exoHome: home,
    getConnectedShells: () => [],
    getAntigravityApi: () => mobile.antigravityApi,
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  mobile = mountMobileHostRoutes(router, {
    exoHome: home,
    allowLiveHostDiscovery: true,
    getSessionRelay: () => relay,
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, async () => {
    mobile.dispose();
    relay.dispose();
    await agyServer.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });

  // 1. Offline -> 503 creation_unavailable
  const offlineRes = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "antigravity", text: "请帮我写脚本", requestId: "req-ag-offline" },
  });
  assert.equal(offlineRes.status, 503);
  assert.equal(offlineRes.data.ok, false);
  assert.equal(offlineRes.data.reason, "creation_unavailable");

  // 2. Register memory-only LS creds -> create succeeds with title, model, workspaceDir
  mobile.recordAntigravityTelemetry({
    agyChannel: { lsAddress: agyServer.lsAddress, csrfToken: "synthetic-csrf-token-2" },
  });
  const created = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    bearer: "phone-alpha",
    body: {
      hostId: "antigravity",
      text: "请核对今日实验投料单",
      title: "实验投料核对",
      model: "pro",
      workspaceDir: ws,
      requestId: "req-ag-1",
    },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.ok, true);
  assert.equal(created.data.hostId, "antigravity");
  assert.equal(created.data.hostName, "Antigravity");
  assert.equal(created.data.sessionId, "ag-new-1");
  assert.equal(created.data.conversationId, "ag-new-1");
  assert.equal(created.data.title, "实验投料核对");
  assert.equal(created.data.workspaceDir, ws);
  assert.equal(created.data.deliveryStatus, "created_live");
  assert.equal(created.data.completed, false);
  assert.equal(created.data.idempotent, false);
  assert.equal(created.data.requestId, "req-ag-1");
  assert.ok(created.data.deliveryId);
  assert.equal(agyCalls[0].method, "CreateConversation");
  assert.equal(agyCalls[0].body.title, "实验投料核对");
  assert.equal(agyCalls[0].body.model, "pro");

  // 3. Same phone + same requestId -> idempotent replay, zero duplicate CreateConversation
  const replay = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    bearer: "phone-alpha",
    body: {
      hostId: "antigravity",
      text: "请核对今日实验投料单",
      title: "实验投料核对",
      model: "pro",
      workspaceDir: ws,
      requestId: "req-ag-1",
    },
  });
  assert.equal(replay.status, 200);
  assert.equal(replay.data.sessionId, "ag-new-1");
  assert.equal(replay.data.deliveryId, created.data.deliveryId);
  assert.equal(replay.data.idempotent, true);
  assert.equal(agyCalls.filter((c) => c.method === "CreateConversation").length, 1);

  // 4. Refreshing GET /mobile/sessions immediately sees the created session
  const listed = await callRoute(router, { url: "/api/exoskeleton/mobile/sessions?hostId=antigravity" });
  assert.equal(listed.status, 200);
  const hit = listed.data.sessions.find((s) => s.id === "ag-new-1");
  assert.ok(hit);
  assert.equal(hit.title, "实验投料核对");
});

test("POST /api/exoskeleton/mobile/sessions/create creates DSH sessions (default model, unique auto-resolved provider, and rejects ambiguous multi-provider models)", async (t) => {
  const home = mkdtempSync(join(tmpdir(), "mobile-create-dsh-"));
  const ws = join(home, "DshProject");
  mkdirSync(ws, { recursive: true });

  const endpoint = "http://127.0.0.1:41999/host/sessions/send";
  const rows = [];
  const createdIds = [];
  const selectedCalls = [];
  const availableModelGroups = [
    {
      provider: "deepseek",
      models: [
        { id: "deepseek-chat", name: "DeepSeek V3" },
        { id: "shared-model", name: "Shared Model" },
      ],
    },
    {
      provider: "openrouter",
      models: [
        { id: "shared-model", name: "Shared Model" },
      ],
    },
  ];
  const sc = {
    async create({ cwd }) {
      const id = `dsh-new-${createdIds.length + 1}`;
      createdIds.push(id);
      rows.push({ session: { id, cwd, model: { provider: "deepseek", model: "deepseek-chat" } } });
      return { sessionId: id };
    },
    async selectModel(input) {
      selectedCalls.push(input);
      const hit = rows.find((x) => x.session.id === input.sessionId);
      if (hit) hit.session.model = { model: input.model, provider: input.provider };
      return { ok: true, ...input };
    },
    async prompt(input) {
      return { ok: true, sessionId: input.sessionId, requestId: input.requestId, completed: true, reply: `DSH 已回复：${input.sessionId}` };
    },
  };
  const dshDeps = {
    controller: () => sc,
    agents: () => ({ list: () => rows }),
    getConfig: async () => ({ availableModelGroups }),
    spawn: (params) => createDshSessionRuntime(sc).spawn(params),
    defaultWorkspace: () => ws,
  };

  function syntheticRequest(opts, receive) {
    const req = new EventEmitter();
    req.destroy = () => {};
    req.end = (bytes) => queueMicrotask(async () => {
      try {
        const path = opts.path;
        const body = bytes ? JSON.parse(Buffer.from(bytes).toString("utf8")) : {};
        let data;
        if (path === "/host/sessions") {
          data = {
            ok: true,
            hostId: "dsh",
            sessions: rows.map((r) => ({ id: r.session.id, workspaceDir: r.session.cwd, title: r.session.id })),
            models: [
              { id: "deepseek-chat", label: "DeepSeek V3", provider: "deepseek" },
              { id: "shared-model", label: "Shared (DS)", provider: "deepseek" },
              { id: "shared-model", label: "Shared (OR)", provider: "openrouter" },
            ],
          };
        } else if (path === "/host/sessions/send") {
          const r = await sendDshRelayTurn(body, dshDeps);
          data = r.ok ? r : { ...r, hostId: "dsh", deliveryId: body.deliveryId };
        } else {
          throw new Error(`unexpected path: ${path}`);
        }
        const res = new EventEmitter();
        res.statusCode = data.ok === false ? 409 : 200;
        res.setEncoding = () => {};
        receive(res);
        res.emit("data", JSON.stringify(data));
        res.emit("end");
      } catch (err) {
        req.emit("error", err);
      }
    });
    return req;
  }

  let vitestSpy = null;
  if (process.env.VITEST) {
    const { vi } = await import("vitest");
    vitestSpy = vi.spyOn(http, "request").mockImplementation(syntheticRequest);
  } else {
    t.mock.method(http, "request", syntheticRequest);
  }

  const dshShell = {
    hostId: "dsh",
    hostName: "DeepSeek Harness",
    connected: true,
    callable: true,
    provides: [
      { id: "session.list", mode: "rpc", endpoint: endpoint.replace("/send", "") },
      { id: "session.sendMessage", mode: "rpc", endpoint },
      { id: "session.sendSelected", mode: "rpc", endpoint },
    ],
  };

  const router = createRouter();
  const relay = mountSessionRelayRoutes(router, {
    exoHome: home,
    getConnectedShells: () => [dshShell],
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  const mobile = mountMobileHostRoutes(router, {
    exoHome: home,
    disableHostProcessDiscovery: true,
    getConnectedShells: () => [dshShell],
    getWorkspaceDir: () => ws,
    getSessionRelay: () => relay,
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => {
    mobile.dispose();
    relay.dispose();
    vitestSpy?.mockRestore();
    rmSync(home, { recursive: true, force: true, maxRetries: 3 });
  });

  // 1. Default model creation
  const rDefault = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "dsh", text: "默认模型启动测试", title: "DSH 默认测试", requestId: "dsh-req-1" },
  });
  assert.equal(rDefault.status, 200, JSON.stringify(rDefault.data));
  assert.equal(rDefault.data.ok, true);
  assert.equal(rDefault.data.hostId, "dsh");
  assert.equal(rDefault.data.sessionId, "dsh-new-1");
  assert.equal(rDefault.data.conversationId, "dsh-new-1");
  assert.equal(rDefault.data.completed, true);
  assert.equal(rDefault.data.runState, "RUN_STATE_IDLE");
  assert.equal(rDefault.data.reply, "DSH 已回复：dsh-new-1");
  assert.equal(rDefault.data.workspaceDir, ws);

  // 2. Model without provider -> auto-resolves unique provider ("deepseek")
  const rAutoProv = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "dsh", text: "唯一供应商模型启动", model: "deepseek-chat", workspaceDir: ws, requestId: "dsh-req-2" },
  });
  assert.equal(rAutoProv.status, 200, JSON.stringify(rAutoProv.data));
  assert.equal(rAutoProv.data.ok, true);
  assert.equal(rAutoProv.data.sessionId, "dsh-new-2");
  assert.equal(rAutoProv.data.model, "deepseek-chat");
  assert.equal(rAutoProv.data.completed, true);
  assert.equal(selectedCalls.length, 1);
  assert.equal(selectedCalls[0].provider, "deepseek");
  assert.equal(selectedCalls[0].model, "deepseek-chat");

  // 3. Ambiguous model across 2 providers without explicit provider -> 400
  const rAmbig = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "dsh", text: "同名模型冲突测试", model: "shared-model", workspaceDir: ws, requestId: "dsh-req-3" },
  });
  assert.equal(rAmbig.status, 400);
  assert.equal(rAmbig.data.ok, false);
  assert.equal(rAmbig.data.reason, "ambiguous_model");
  assert.deepEqual(rAmbig.data.providers, ["deepseek", "openrouter"]);
  assert.equal(createdIds.length, 2); // never created a 3rd window
});

test("POST /api/exoskeleton/mobile/sessions/create returns 422 for Codex without createCodexMobile and works when createCodexMobile is injected", async (t) => {
  // Without createCodexMobile
  const router1 = createRouter();
  const mobile1 = mountMobileHostRoutes(router1, {
    disableHostProcessDiscovery: true,
    codexMobile: { listCodexMobile: async () => ({ ok: true, sessions: [] }) },
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => mobile1.dispose());

  const unsupported = await callRoute(router1, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "codex", text: "新建 Codex 会话" },
  });
  assert.equal(unsupported.status, 422);
  assert.equal(unsupported.data.ok, false);
  assert.equal(unsupported.data.reason, "codex_create_unsupported");

  // With injected mock createCodexMobile (read-only capability detection)
  const received = [];
  const ws = process.platform === "win32" ? "D:\\Projects\\CodexDemo" : "/workspace/CodexDemo";
  const router2 = createRouter();
  const mobile2 = mountMobileHostRoutes(router2, {
    disableHostProcessDiscovery: true,
    codexMobile: {
      models: [{ id: "gpt-5.4", label: "GPT-5.4" }],
      listCodexMobile: async () => ({ ok: true, sessions: [] }),
      createCodexMobile: async (args) => {
        received.push(args);
        return {
          ok: true,
          sessionId: "codex-thread-99",
          workspaceDir: args.workspaceDir,
          title: args.title || "新 Codex 会话",
          deliveryId: "CDX-99",
          requestId: args.requestId,
          deliveryStatus: "created_live",
          completed: true,
          reply: "Codex 首条回复完成",
        };
      },
    },
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => mobile2.dispose());

  const listRes = await callRoute(router2, { url: "/api/exoskeleton/mobile/sessions?hostId=codex" });
  assert.equal(listRes.status, 200);
  const cxGroup = listRes.data.groups.find((g) => g.hostId === "codex");
  assert.equal(cxGroup.supportsCreateLive, true);
  assert.equal(cxGroup.createUnavailableReason, "");
  assert.deepEqual(cxGroup.models, [{ id: "gpt-5.4", label: "GPT-5.4" }]);

  const created = await callRoute(router2, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "codex", text: "帮我检查测试", title: "测试排查", workspaceDir: ws, requestId: "cx-req-1" },
  });
  assert.equal(created.status, 200, JSON.stringify(created.data));
  assert.equal(created.data.ok, true);
  assert.equal(created.data.hostId, "codex");
  assert.equal(created.data.sessionId, "codex-thread-99");
  assert.equal(created.data.conversationId, "codex-thread-99");
  assert.equal(created.data.completed, true);
  assert.equal(created.data.reply, "Codex 首条回复完成");
  assert.equal(received.length, 1);
  assert.equal(received[0].text, "帮我检查测试");
});

test("E2EE tunnel allowlist includes /api/exoskeleton/mobile/sessions/create and stream handler forwards session.create with pairing guard", async () => {
  assert.equal(isAllowedE2eeInnerPath("/api/exoskeleton/mobile/sessions/create"), "/api/exoskeleton/mobile/sessions/create");

  const calls = [];
  const handlers = createE2eeStreamHandlers({
    createMobileSession: async (body, sender) => {
      calls.push({ body, sender });
      return { ok: true, status: 200, hostId: body.hostId, sessionId: "stream-created-1", conversationId: "stream-created-1" };
    },
  });

  const denied = await handlers.onSessionCreate({ deviceId: "dev-1", paired: false, hostId: "antigravity", text: "hi" });
  assert.equal(denied.ok, false);
  assert.equal(denied.status, 403);
  assert.equal(denied.reason, "pair_required");
  assert.equal(calls.length, 0);

  const ok = await handlers.onSessionCreate({ deviceId: "dev-1", paired: true, hostId: "antigravity", text: "hi", requestId: "st-1" });
  assert.equal(ok.ok, true);
  assert.equal(ok.sessionId, "stream-created-1");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].sender.deviceId, "dev-1");
});

test("mergeMobileSessions lets brain_live real titles override generic '反重力 · 外骨骼' placeholder without overriding authoritative real titles", () => {
  const receiver = {
    ready: true,
    sessions: [
      { id: "s1", sessionId: "s1", hostId: "antigravity", title: "反重力 · 外骨骼", workspaceDir: "C:\\work\\exo", updatedAt: "2026-12-30T10:00:00Z", runState: "RUN_STATE_IDLE", source: "project_receiver" },
      { id: "s2", sessionId: "s2", hostId: "antigravity", title: "反重力 · 外骨骼", workspaceDir: "C:\\work\\exo", updatedAt: "2026-12-30T10:01:00Z", runState: "RUN_STATE_IDLE", source: "project_receiver" },
      { id: "s3", sessionId: "s3", hostId: "antigravity", title: "已有真实标题", workspaceDir: "C:\\work\\exo", updatedAt: "2026-12-30T10:02:00Z", runState: "RUN_STATE_IDLE", source: "project_receiver" },
    ],
  };

  const merged = mergeMobileSessions([
    // brain_live overrides generic placeholder '反重力 · 外骨骼'
    { id: "s1", sessionId: "s1", hostId: "antigravity", title: "排查手机端会话标题重复问题", source: "brain_live", updatedAt: "2026-12-30T10:05:00Z", runState: "RUN_STATE_IDLE" },
    // conversation_service wins over brain_live even if brain_live arrives after
    { id: "s2", sessionId: "s2", hostId: "antigravity", title: "正式 LS 会话标题", source: "conversation_service", updatedAt: "2026-12-30T10:04:00Z", runState: "RUN_STATE_IDLE" },
    { id: "s2", sessionId: "s2", hostId: "antigravity", title: "较低优先级的首句标题", source: "brain_live", updatedAt: "2026-12-30T10:06:00Z", runState: "RUN_STATE_IDLE" },
    // placeholder title from brain_live must NOT override existing real title
    { id: "s3", sessionId: "s3", hostId: "antigravity", title: "反重力 · 外骨骼", source: "brain_live", updatedAt: "2026-12-30T10:06:00Z", runState: "RUN_STATE_IDLE" },
  ], receiver);

  const byId = new Map(merged.map((s) => [s.id, s]));
  assert.equal(byId.get("s1").title, "排查手机端会话标题重复问题");
  assert.equal(byId.get("s2").title, "正式 LS 会话标题");
  assert.equal(byId.get("s3").title, "已有真实标题");
});

test("POST /api/exoskeleton/mobile/sessions/create supports 3rd-party bridge with session.sendMessage and returns 422 for unsupported hosts", async (t) => {
  const router = createRouter();
  const sentPayloads = [];
  router.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions",
    handler: async (_req, res) => {
      sendJsonAdapter(res, 200, {
        ok: true,
        hosts: [{ hostId: "bridge-x", hostName: "Bridge X", supportsCreateLive: true, models: [] }],
        sessions: [],
      });
    },
  });
  router.register({
    kind: "exact",
    path: "/api/exoskeleton/sessions/send",
    handler: async (req, res) => {
      sentPayloads.push(req.body);
      sendJsonAdapter(res, 200, {
        ok: true,
        targetHostId: req.body.targetHostId,
        targetSessionId: "bridge-sess-7",
        deliveryId: "SD-bridge-7",
        deliveryStatus: "created_live",
        completed: true,
        reply: "Bridge X 首条答复",
        delivery: { title: req.body.title || "Bridge X 会话", workspaceDir: req.body.workspaceDir || "" },
      });
    },
  });
  const mobile = mountMobileHostRoutes(router, {
    disableHostProcessDiscovery: true,
    getConnectedShells: () => [
      {
        hostId: "bridge-x",
        hostName: "Bridge X",
        connected: true,
        callable: true,
        supportsCreateLive: true,
        provides: [{ id: "session.sendMessage", mode: "rpc", endpoint: "http://127.0.0.1:49010/send" }],
      },
      {
        hostId: "readonly-bridge",
        hostName: "Readonly Bridge",
        connected: true,
        callable: false,
        provides: [],
      },
    ],
    checkAccess: () => ({ ok: true, status: 200, error: "" }),
    readJsonBody: async (req) => req.body,
    sendJson: sendJsonAdapter,
  });
  cleanupAfter(t, () => mobile.dispose());

  const okRes = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "bridge-x", text: "测试第三方桥接新建", title: "第三方测试", requestId: "br-1" },
  });
  assert.equal(okRes.status, 200, JSON.stringify(okRes.data));
  assert.equal(okRes.data.ok, true);
  assert.equal(okRes.data.hostId, "bridge-x");
  assert.equal(okRes.data.sessionId, "bridge-sess-7");
  assert.equal(okRes.data.reply, "Bridge X 首条答复");
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].mode, "new");

  const denied = await callRoute(router, {
    method: "POST",
    url: "/api/exoskeleton/mobile/sessions/create",
    body: { hostId: "readonly-bridge", text: "不应允许" },
  });
  assert.equal(denied.status, 422);
  assert.equal(denied.data.ok, false);
  assert.equal(denied.data.reason, "create_unsupported");
});

test("createE2eeStreamServer handles session.create frame and emits encrypted session.create_ack", async (t) => {
  const keyBuf = randomBytes(32);
  const keyId = "kid-create-test";
  const server = createE2eeStreamServer({
    getKeyMeta: () => ({ keyBuf, keyId }),
    verifyBearerToken: (tok) => tok === "valid-bearer",
    pingIntervalMs: 0,
    helloTimeoutMs: 0,
    onSessionCreate: async (input) => ({
      ok: true,
      hostId: input.hostId,
      sessionId: "ws-created-1",
      conversationId: "ws-created-1",
      requestId: input.requestId,
      deliveryStatus: "created_live",
      completed: false,
    }),
  });
  cleanupAfter(t, () => server.dispose());

  const written = [];
  const serverFrames = [];
  const sock = new EventEmitter();
  sock.destroyed = false;
  sock.writableEnded = false;
  sock.writable = true;
  sock.writableLength = 0;
  sock.setNoDelay = () => {};
  sock.end = () => { sock.writableEnded = true; };
  sock.destroy = () => { sock.destroyed = true; };
  let parser;
  let httpUpgraded = false;
  sock.write = (chunk, cb) => {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    written.push(buf);
    if (!httpUpgraded) {
      const idx = buf.indexOf("\r\n\r\n");
      if (idx >= 0) {
        httpUpgraded = true;
        const rest = buf.subarray(idx + 4);
        if (rest.length > 0) parser(rest);
      }
    } else {
      parser(buf);
    }
    cb?.();
    return true;
  };
  parser = createWsFrameParser({
    requireMask: false,
    onFrame: ({ opcode, payload }) => {
      if (opcode === 0x1) serverFrames.push(JSON.parse(payload.toString("utf8")));
    },
  });

  const upgraded = server.handleUpgrade({
    method: "GET",
    url: "/api/exoskeleton/v1/e2ee/stream",
    headers: {
      upgrade: "websocket",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      authorization: "Bearer valid-bearer",
    },
  }, sock, Buffer.alloc(0));
  assert.equal(upgraded, true);

  const clientNonceB64 = randomBytes(24).toString("base64");
  sock.emit("data", encodeWsFrame(0x1, Buffer.from(JSON.stringify({
    type: "hello",
    v: 1,
    deviceId: "phone-stream-1",
    keyId,
    clientNonceB64,
  }), "utf8"), { mask: true }));

  assert.equal(serverFrames.length, 1);
  assert.equal(serverFrames[0].type, "hello_ok");
  const { c2sKey, s2cKey } = deriveStreamKeys({
    keyBuf,
    clientNonce: clientNonceB64,
    serverNonce: serverFrames[0].serverNonceB64,
  });

  const encCreate = encryptStreamFrame({
    keyBuf: c2sKey,
    direction: "c2s",
    seq: 1,
    deviceId: "phone-stream-1",
    payloadObj: {
      type: "session.create",
      requestId: "stream-crt-1",
      hostId: "antigravity",
      text: "你好，通过实时流新建会话",
    },
  });
  sock.emit("data", encodeWsFrame(0x1, Buffer.from(JSON.stringify(encCreate), "utf8"), { mask: true }));
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(serverFrames.length, 2);
  const dec = decryptStreamFrame({
    keyBuf: s2cKey,
    direction: "s2c",
    deviceId: "phone-stream-1",
    envelope: serverFrames[1],
  });
  assert.equal(dec.payload.type, "session.create_ack");
  assert.equal(dec.payload.ok, true);
  assert.equal(dec.payload.sessionId, "ws-created-1");
  assert.equal(dec.payload.requestId, "stream-crt-1");
});
