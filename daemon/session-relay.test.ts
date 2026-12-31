import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import http from "node:http";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter, startExoskeletonDaemon } from "./server.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function getJson(url: string) {
  const res = await fetch(url);
  return { status: res.status, data: await res.json() };
}

async function mcpCall(origin: string, name: string, args: Record<string, unknown>) {
  const { data } = await postJson(`${origin}/api/exoskeleton/mcp`, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return data?.result;
}

async function startMockServer(handler: (req: http.IncomingMessage, res: http.ServerResponse, body: any) => void) {
  const server = http.createServer((req, res) => {
    let raw = "";
    req.setEncoding("utf8");
    req.on("data", (c) => { raw += c; });
    req.on("end", () => {
      let body: any = {};
      try { body = raw.trim() ? JSON.parse(raw) : {}; } catch { body = {}; }
      handler(req, res, body);
    });
  });
  await new Promise<void>((resolveListen) => server.listen(0, "127.0.0.1", () => resolveListen()));
  const addr = server.address() as { port: number };
  const origin = `http://127.0.0.1:${addr.port}`;
  cleanups.push(() => new Promise<void>((r) => { (server as any).closeAllConnections?.(); server.close(() => r()); }));
  return { origin, port: addr.port };
}

function runHookAsync(hookScript: string, eventName: string, payload: unknown, env: NodeJS.ProcessEnv): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [hookScript, eventName], { env, stdio: ["pipe", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", (c) => { stdout += c; });
    child.stderr.on("data", (c) => { stderr += c; });
    child.on("error", rejectRun);
    child.on("close", (code) => resolveRun({ status: code ?? 1, stdout, stderr }));
    child.stdin.end(JSON.stringify(payload));
  });
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try { await cleanups.pop()!(); } catch {}
  }
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch {}
  }
});

describe("Cross-Harness Session Directory, Targeted Messaging, Model Routing, and Hook Injection", () => {
  it("lists real sessions across DSH & Antigravity, messages existing & new DSH sessions (with DS Flash), and injects into existing Antigravity session via real exo-hook.mjs", async () => {
    const root = makeTemp("exo-relay-");
    const home = join(root, "home");
    const ws = join(root, "Project-Chem");
    mkdirSync(home, { recursive: true });
    mkdirSync(ws, { recursive: true });
    const runtimeFile = join(home, "runtime.json");

    // 1. Real loopback mock DSH host server exposing `session.list` & `session.sendMessage`
    const dshReceived: any[] = [];
    const mockDsh = await startMockServer((req, res, body) => {
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.url === "/api/workbench-v2/host/sessions" && req.method === "GET") {
        res.end(JSON.stringify({
          ok: true,
          hostId: "dsh",
          sessions: [
            { id: "dsh-sess-chem-01", title: "化学引擎分析会话", workspaceDir: ws, model: "deepseek-chat", runState: "RUN_STATE_IDLE" },
          ],
          models: [
            { provider: "deepseek", id: "deepseek-flash", label: "DeepSeek Flash" },
            { provider: "deepseek", id: "deepseek-reasoner", label: "DeepSeek R1" },
          ],
        }));
        return;
      }
      if (req.url === "/api/workbench-v2/host/sessions/send" && req.method === "POST") {
        dshReceived.push(body);
        const created = body.mode === "new" || !body.sessionId;
        const sid = created ? "dsh-sess-flash-new" : body.sessionId;
        res.end(JSON.stringify({
          ok: true,
          created,
          sessionId: sid,
          model: body.model || "deepseek-flash",
          hostId:"dsh",deliveryId:body.deliveryId,workspaceDir:ws,
          selection:{scope:created?"new":"existing",verified:true,model:"deepseek-flash",provider:"deepseek"},
          reply: created
            ? `DS Flash 新会话回复：已收到「${body.message}」`
            : `既有会话 ${sid} 已收到来自 ${body.fromHost} 的消息：${body.message}`,
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });

    // 2. Real loopback mock Antigravity ConversationService (official Connect HTTP+JSON contract)
    const agyCreated: any[] = [];
    const mockAgy = await startMockServer((req, res, body) => {
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.headers["x-antigravity-csrf-token"] !== "test-csrf-token") {
        res.statusCode = 403;
        res.end(JSON.stringify({ error: "bad csrf" }));
        return;
      }
      if (req.url === "/product.v1.ConversationService/ListConversations") {
        res.end(JSON.stringify({
          conversations: [
            {
              id: "conv-existing-chemsmith",
              annotations: { title: "ChemSmith 化学引擎排查" },
              state: { summary: "排查结构渲染与手改保留", runState: "RUN_STATE_IDLE", updateTime: "2026-12-23T04:00:00Z" },
            },
          ],
        }));
        return;
      }
      if (req.url === "/product.v1.ConversationService/CreateConversation") {
        agyCreated.push(body);
        res.end(JSON.stringify({
          conversation: {
            id: "conv-new-live-01",
            annotations: { title: body.title || "新对话" },
            state: { summary: "已收到跨软件任务并开始执行", runState: "RUN_STATE_IDLE" },
          },
        }));
        return;
      }
      if (req.url === "/product.v1.ConversationService/GetConversation") {
        res.end(JSON.stringify({
          id: body.conversationId,
          annotations: { title: "新对话" },
          state: { summary: "已完成跨软件核对", runState: "RUN_STATE_IDLE" },
        }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
      workspaceDir: ws,
      runtimeFilePath: runtimeFile,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: true,
    });
    cleanups.push(() => daemon.close());
    const origin = daemon.origin;

    // Register DSH with standard session.list + session.sendMessage RPC endpoints
    await postJson(`${origin}/api/workbench-v2/shell/register`, {
      hostId: "dsh",
      hostName: "DeepSeek Harness",
      pid: process.pid,
      callbackUrl: `${mockDsh.origin}/api/workbench-v2`,
      provides: [
        { id: "session.list", mode: "rpc", endpoint: `${mockDsh.origin}/api/workbench-v2/host/sessions` },
        { id: "session.sendMessage", mode: "rpc", endpoint: `${mockDsh.origin}/api/workbench-v2/host/sessions/send` },
        { id: "session.sendSelected", mode: "rpc", endpoint: `${mockDsh.origin}/api/workbench-v2/host/sessions/send` },
      ],
    });
    // Register Antigravity + report memory-only agyChannel via telemetry
    await postJson(`${origin}/api/workbench-v2/shell/register`, {
      hostId: "antigravity",
      hostName: "Antigravity",
      pid: process.pid,
      capabilities: ["mcp.tools", "session.sendMessage", "ui.embedPane"],
    });
    await postJson(`${origin}/api/exoskeleton/vitals/telemetry`, {
      source: "antigravity",
      hookEvent: "SessionStart",
      conversationId: "conv-existing-chemsmith",
      cwd: ws,
      agyChannel: { lsAddress: `127.0.0.1:${mockAgy.port}`, csrfToken: "test-csrf-token" },
    });

    // A. Unified session directory lists BOTH DSH and Antigravity real sessions + models
    const listRes = (await mcpCall(origin, "exo_bus", { op: "sessions" })).structuredContent;
    expect(listRes.ok).toBe(true);
    expect(listRes.sessions.some((s: any) => s.id === "dsh-sess-chem-01" && s.hostId === "dsh")).toBe(true);
    expect(listRes.sessions.some((s: any) => s.id === "conv-existing-chemsmith" && s.hostId === "antigravity")).toBe(true);
    const dshHost = listRes.hosts.find((h: any) => h.hostId === "dsh");
    expect(dshHost.models.some((m: any) => m.id === "deepseek-flash")).toBe(true);

    // B. Send message to EXISTING DSH session and get real reply (+ idempotency check)
    const sendExistingDsh = (await mcpCall(origin, "exo_bus", {
      op: "send_session",
      targetHostId: "dsh",
      sessionId: "dsh-sess-chem-01",
      fromHost: "antigravity",
      message: "请顺手核对一下自制化合物登记表",
      waitForReply: true,
      idempotencyKey: "dsh-msg-1",
    })).structuredContent;
    expect(sendExistingDsh.ok).toBe(true);
    expect(sendExistingDsh.deliveryStatus).toBe("sent_live");
    expect(sendExistingDsh.reply).toContain("既有会话 dsh-sess-chem-01 已收到");

    const dupDsh = (await mcpCall(origin, "exo_bus", {
      op: "send_session",
      targetHostId: "dsh",
      sessionId: "dsh-sess-chem-01",
      fromHost: "antigravity",
      message: "请顺手核对一下自制化合物登记表",
      idempotencyKey: "dsh-msg-1",
    })).structuredContent;
    expect(dupDsh.idempotent).toBe(true);
    expect(dshReceived).toHaveLength(1);

    // C. Borrow DS Flash in a NEW DSH session directly from Antigravity/Codex
    const borrowFlash = (await mcpCall(origin, "exo_bus", {
      op: "send_session",
      targetHostId: "dsh",
      mode: "new",
      model: "deepseek-flash",
      fromHost: "antigravity",
      message: "用 DS Flash 帮我快速列 3 条配色建议",
      waitForReply: true,
    })).structuredContent;
    expect(borrowFlash.ok).toBe(true);
    expect(borrowFlash.deliveryStatus).toBe("created_live");
    expect(borrowFlash.model).toBe("deepseek-flash");
    expect(borrowFlash.reply).toContain("DS Flash 新会话回复");

    // D. Send message to EXISTING Antigravity conversation -> real exo-hook.mjs PreInvocation injects via official `injectSteps` and marks delivered_via_hook (zero duplicate on 2nd run)
    const toExistingAgy = (await mcpCall(origin, "exo_bus", {
      op: "send_session",
      targetHostId: "antigravity",
      sessionId: "conv-existing-chemsmith",
      workspaceDir: ws,
      fromHost: "codex-gpt",
      title: "ChemSmith 同步提醒",
      message: "请保留用户手改分子编号，不要覆盖原图。",
    })).structuredContent;
    expect(toExistingAgy.ok).toBe(true);
    expect(toExistingAgy.deliveryStatus).toBe("queued_for_hook_inject");

    const hookScript = join(process.cwd(), "shells", "antigravity", "hooks", "exo-hook.mjs");
    const hookEnv = testHostEnv(home, {
      EXOSKELETON_RUNTIME_FILE: runtimeFile,
      EXOSKELETON_WORKSPACE: ws,
    });
    // A child identity must not consume the pending letter before the root.
    const childHook = await runHookAsync(
      hookScript, "PreInvocation",
      { hookEventName: "PreInvocation", conversationId: "conv-existing-chemsmith", cwd: ws },
      { ...hookEnv, ANTIGRAVITY_PARENT_CONVERSATION_ID: "parent-fixture" },
    );
    expect(childHook.status).toBe(0);
    expect(JSON.parse(childHook.stdout.trim()).injectSteps).toBeUndefined();
    const pending = (await mcpCall(origin, "exo_bus", {
      op: "session_status", deliveryId: toExistingAgy.deliveryId,
    })).structuredContent;
    expect(pending.deliveryStatus).toBe("queued_for_hook_inject");
    expect(pending.delivery?.ackStatus).toBe("unacked");
    const hookRun1 = await runHookAsync(
      hookScript,
      "PreInvocation",
      { hookEventName: "PreInvocation", conversationId: "conv-existing-chemsmith", cwd: ws },
      hookEnv,
    );
    expect(hookRun1.status).toBe(0);
    const hookOut1 = JSON.parse(hookRun1.stdout.trim());
    expect(hookOut1.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("请保留用户手改分子编号");
    expect(hookOut1.injectSteps?.[0]?.systemMessage?.systemMessage).toContain("codex-gpt");

    const stAfterHook = (await mcpCall(origin, "exo_bus", { op: "session_status", deliveryId: toExistingAgy.deliveryId })).structuredContent;
    expect(stAfterHook.deliveryStatus).toBe("injected_via_hook");
    // Hook injection auto-marks read so agents never need a redundant manual read-receipt step
    expect(stAfterHook.delivery?.ackStatus).toBe("acknowledged");

    // The original session can add evidence. A host label alone cannot sign.
    const ack = {
      op: "ack_delivery", deliveryId: toExistingAgy.deliveryId, status: "acknowledged",
      actor: "antigravity", summary: "已收到并保留用户手改分子编号",
    };
    for (const absentOrOther of [{},{sessionId:"conv-unrelated"}]) {
      const denied = await mcpCall(origin,"exo_bus",{...ack,...absentOrOther});
      expect(denied.isError).toBe(true);
      expect(denied.structuredContent?.ok).toBe(false);
    }
    const ackRes=(await mcpCall(origin,"exo_bus",{...ack,sessionId:"conv-existing-chemsmith"})).structuredContent;
    expect(ackRes.ok).toBe(true);
    expect(ackRes.ackStatus).toBe("acknowledged");
    const checked=(await mcpCall(origin,"exo_bus",{op:"session_status",deliveryId:ack.deliveryId})).structuredContent;
    expect(checked.delivery?.ackEvidence).toBe(ack.summary);
    expect(checked.delivery?.ackedSessionId).toBe("conv-existing-chemsmith");

    // 2nd PreInvocation hook MUST NOT duplicate the already-injected message
    const hookRun2 = await runHookAsync(
      hookScript,
      "PreInvocation",
      { hookEventName: "PreInvocation", conversationId: "conv-existing-chemsmith", cwd: ws },
      hookEnv,
    );
    const hookOut2 = JSON.parse(hookRun2.stdout.trim());
    expect(hookOut2.injectSteps).toBeUndefined();

    // E. Create a live NEW Antigravity conversation directly via official ConversationService
    const newAgy = (await mcpCall(origin, "exo_bus", {
      op: "send_session",
      targetHostId: "antigravity",
      mode: "new",
      model: "flash",
      title: "独立验收复核",
      fromHost: "codex-gpt",
      message: "请立即检查海报时间地点是否一致",
      waitForReply: true,
    })).structuredContent;
    expect(newAgy.ok).toBe(true);
    expect(newAgy.deliveryStatus).toBe("created_live");
    expect(newAgy.targetSessionId).toBe("conv-new-live-01");
    expect(agyCreated).toHaveLength(1);
    expect(agyCreated[0].model).toBe("flash");
  }, 20_000);

  it("merges live Codex threads into GET /api/exoskeleton/sessions alongside Antigravity & DSH, sanitizes noisy titles, and relays existing Codex turns honestly", async () => {
    const root = makeTemp("exo-relay-codex-");
    const exoHome = join(root, "exo-home");
    const wsExo = join(root, "dsh-workbench-v2");
    mkdirSync(join(wsExo, ".workbench"), { recursive: true });
    writeFileSync(
      join(wsExo, ".workbench", "blueprint.json"),
      JSON.stringify({ title: "外骨骼（Exoskeleton + Exocortex）全景架构与双端自举蓝图" }),
      "utf8",
    );
    mkdirSync(exoHome, { recursive: true });

    const codexSid = randomUUID();
    const agySid = randomUUID();
    const codexSent: any[] = [];
    let codexFailNext = false;

    const mockDsh = await startMockServer((req, res) => {
      res.setHeader("content-type", "application/json; charset=utf-8");
      if (req.url === "/host/sessions" && req.method === "GET") {
        res.end(JSON.stringify({
          ok: true,
          hostId: "dsh",
          sessions: [
            {
              id: "dsh-desktop-01",
              title: "desktop",
              workspaceDir: "C:\\Users\\alice\\.dsh\\profiles\\desktop",
              runState: "RUN_STATE_IDLE",
            },
          ],
          models: [{ provider: "deepseek", id: "deepseek-chat", label: "DeepSeek Chat" }],
        }));
        return;
      }
      res.statusCode = 404;
      res.end(JSON.stringify({ ok: false }));
    });

    const mockCodexMobile = {
      entryAvailable: true,
      listCodexMobile: async ({ workspaceDir = "" } = {}) => ({
        ok: true,
        directoryComplete: true,
        sessions: [
          {
            hostId: "codex",
            id: codexSid,
            sessionId: codexSid,
            workspaceDir: wsExo,
            title: codexSid, // raw UUID should be sanitized into readable human title
            runState: "RUN_STATE_RUNNING",
            updatedAt: "2026-12-25T08:00:00.000Z",
          },
        ].filter((s) => !workspaceDir || s.workspaceDir.toLowerCase() === workspaceDir.toLowerCase()),
      }),
      sendCodexMobile: async (args: any) => {
        codexSent.push(args);
        if (codexFailNext) {
          return { ok: false, status: 503, reason: "codex_unavailable", error: "Codex 客户端暂未响应" };
        }
        return {
          ok: true,
          hostId: "codex",
          sessionId: args.sessionId,
          workspaceDir: wsExo,
          requestId: args.requestId,
          deliveryId: "SD-codex-live-01",
          wakeState: "inserted",
          completed: true,
          queued: false,
          deliveryStatus: "replied",
          reply: `Codex 已收到并处理：${args.text}`,
        };
      },
    };

    const webServer = createHttpWebServerAdapter();
    const relay = mountSessionRelayRoutes(webServer, {
      exoHome,
      codexMobile: mockCodexMobile,
      allowWake: () => ({ allowed: true }),
      getConnectedShells: () => [
        {
          hostId: "antigravity",
          hostName: "Antigravity",
          connected: true,
          callable: true,
          provides: [],
        },
        {
          hostId: "dsh",
          hostName: "DeepSeek Harness",
          connected: true,
          callable: true,
          provides: [
            { id: "session.list", mode: "rpc", endpoint: `${mockDsh.origin}/host/sessions` },
            { id: "session.sendMessage", mode: "rpc", endpoint: `${mockDsh.origin}/host/sessions/send` },
          ],
        },
      ],
      getAntigravityApi: () => ({
        hasCredentials: () => true,
        listSessions: async () => ({
          hostId: "antigravity",
          hostName: "Antigravity",
          source: "conversation_service",
          hasLsCredentials: true,
          sessions: [
            {
              id: agySid,
              hostId: "antigravity",
              title: "反重力推理心跳 · 第 9 轮",
              workspaceDir: wsExo,
              runState: "RUN_STATE_RUNNING",
              updatedAt: "2026-12-25T08:05:00.000Z",
            },
          ],
        }),
      }),
      readJsonBody: async (req: any) => {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        return raw.trim() ? JSON.parse(raw) : {};
      },
      sendJson: (res: any, status: number, body: any) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(body));
      },
    });
    cleanups.push(() => relay.dispose());

    const srv = http.createServer((req, res) => { void webServer.dispatch(req, res); });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;
    cleanups.push(() => new Promise<void>((r) => { (srv as any).closeAllConnections?.(); srv.close(() => r()); }));

    // 1. Unified GET /api/exoskeleton/sessions returns Codex + Antigravity + DSH with consistent host fields & sanitized titles
    const { status, data } = await getJson(`${origin}/api/exoskeleton/sessions`);
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.hostCount).toBe(3);
    expect(data.sessionCount).toBe(3);

    const codexHost = data.hosts.find((h: any) => h.hostId === "codex");
    const agyHost = data.hosts.find((h: any) => h.hostId === "antigravity");
    const dshHost = data.hosts.find((h: any) => h.hostId === "dsh");

    expect(codexHost).toMatchObject({
      hostId: "codex",
      hostName: "Codex",
      online: true,
      callable: true,
      supportsCreateLive: false,
      supportsExistingDirect: true,
      sessionCount: 1,
    });
    expect(agyHost).toMatchObject({ hostId: "antigravity", online: true, callable: true, sessionCount: 1 });
    expect(dshHost).toMatchObject({ hostId: "dsh", online: true, callable: true, sessionCount: 1 });

    // Titles sanitized: no raw UUID, no heartbeat label, no bare "desktop"
    const codexSession = data.sessions.find((s: any) => s.hostId === "codex");
    const agySession = data.sessions.find((s: any) => s.hostId === "antigravity");
    const dshSession = data.sessions.find((s: any) => s.hostId === "dsh");

    expect(codexSession.id).toBe(codexSid);
    expect(codexSession.sessionId).toBe(codexSid);
    expect(codexSession.projectName).toBe("外骨骼");
    expect(codexSession.title).not.toBe(codexSid);
    expect(codexSession.title).toContain("Codex");

    expect(agySession.id).toBe(agySid);
    expect(agySession.projectName).toBe("外骨骼");
    expect(agySession.title).not.toContain("推理心跳");
    expect(agySession.title).toContain("反重力");

    expect(dshSession.id).toBe("dsh-desktop-01");
    expect(dshSession.title).toBe("DSH 主对话");
    expect(dshSession.projectName).toBe("DSH 主窗口");

    // 2. Host filter ?hostId=codex returns only Codex
    const codexOnly = await getJson(`${origin}/api/exoskeleton/sessions?hostId=codex`);
    expect(codexOnly.data.hosts).toHaveLength(1);
    expect(codexOnly.data.hosts[0].hostId).toBe("codex");

    // 3. POST /api/exoskeleton/sessions/send -> existing Codex thread delegates to codexMobile.sendCodexMobile with real receipt & idempotency
    const sendOk = await postJson(`${origin}/api/exoskeleton/sessions/send`, {
      targetHostId: "codex",
      targetSessionId: codexSid,
      workspaceDir: wsExo,
      fromHost: "desktop-workbench",
      message: "请核对统一工作区命名改动",
      waitForReply: true,
      idempotencyKey: "codex-relay-001",
    });
    expect(sendOk.status).toBe(200);
    expect(sendOk.data.ok).toBe(true);
    expect(sendOk.data.targetHostId).toBe("codex");
    expect(sendOk.data.targetSessionId).toBe(codexSid);
    expect(sendOk.data.deliveryId).toBe("SD-codex-live-01");
    expect(sendOk.data.deliveryStatus).toBe("replied");
    expect(sendOk.data.reply).toContain("Codex 已收到并处理：请核对统一工作区命名改动");
    expect(codexSent).toHaveLength(1);
    expect(codexSent[0].deviceId).toBe("desktop:peek");
    expect(codexSent[0].sessionId).toBe(codexSid);

    // Idempotent retry returns the same receipt without re-invoking codexMobile
    const sendDup = await postJson(`${origin}/api/exoskeleton/sessions/send`, {
      targetHostId: "codex",
      targetSessionId: codexSid,
      workspaceDir: wsExo,
      fromHost: "desktop-workbench",
      message: "请核对统一工作区命名改动",
      idempotencyKey: "codex-relay-001",
    });
    expect(sendDup.status).toBe(200);
    expect(sendDup.data.idempotent).toBe(true);
    expect(sendDup.data.deliveryId).toBe("SD-codex-live-01");
    expect(codexSent).toHaveLength(1);

    // 4. Attempting to create a NEW Codex session fails honestly (422 codex_create_unsupported)
    const createCodex = await postJson(`${origin}/api/exoskeleton/sessions/send`, {
      targetHostId: "codex",
      mode: "new",
      message: "尝试新建 Codex 会话",
    });
    expect(createCodex.status).toBe(422);
    expect(createCodex.data.ok).toBe(false);
    expect(createCodex.data.reason).toBe("codex_create_unsupported");

    // 5. Upstream Codex failure is reported honestly (never fakes success)
    codexFailNext = true;
    const sendFail = await postJson(`${origin}/api/exoskeleton/sessions/send`, {
      targetHostId: "codex",
      targetSessionId: codexSid,
      workspaceDir: wsExo,
      message: "测试失败透传",
      idempotencyKey: "codex-relay-fail",
    });
    expect(sendFail.status).toBe(503);
    expect(sendFail.data.ok).toBe(false);
    expect(sendFail.data.reason).toBe("codex_unavailable");
  });

  it("replaces stale-idle DSH clock-echo updatedAt with real session file mtime and suppresses generic clock-echo", async () => {
    const tmp = mkdtempSync(join(tmpdir(), "exo-relay-mtime-"));
    cleanups.push(() => rmSync(tmp, { recursive: true, force: true }));
    const dshRoot = join(tmp, ".dsh");
    const bucketDir = join(dshRoot, "sessions", "--demo-ws--", "dsh-old-sess");
    mkdirSync(bucketDir, { recursive: true });
    const logFile = join(bucketDir, "session.v4.jsonl.zstd");
    writeFileSync(logFile, Buffer.from("demo-log"));
    const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 3600 * 1000);
    const { utimesSync } = await import("node:fs");
    const { createServer } = await import("node:http");
    utimesSync(logFile, fiveDaysAgo, fiveDaysAgo);

    const mockRpc = createServer((req, res) => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        ok: true,
        sessions: [
          {
            id: "dsh-old-sess",
            title: "老 DSH 对话",
            workspaceDir: tmp,
            running: false,
            runState: "RUN_STATE_IDLE",
            updatedAt: new Date().toISOString(),
          },
        ],
      }));
    });
    await new Promise<void>((resolve) => mockRpc.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => mockRpc.close(() => resolve())));
    const rpcAddr = mockRpc.address() as { port: number };
    const ep = `http://127.0.0.1:${rpcAddr.port}/sessions`;

    const { mountSessionRelayRoutes } = await import("./session-relay.mjs");
    const relay = mountSessionRelayRoutes({ register: () => () => {} }, {
      exoHome: join(tmp, ".exo"),
      dshRoot,
      getConnectedShells: () => [
        { hostId: "dsh", hostName: "DSH", provides: [{ id: "session.list", mode: "rpc", endpoint: ep }] },
        { hostId: "third-party", hostName: "3P", provides: [{ id: "session.list", mode: "rpc", endpoint: ep }] },
      ],
    });

    const res1 = await relay.listAllSessions({ hostId: "dsh" });
    const dshSess = res1.sessions.find((s: { id: string }) => s.id === "dsh-old-sess");
    expect(dshSess).toBeTruthy();
    expect(Math.abs(Date.parse(dshSess.updatedAt) - fiveDaysAgo.getTime())).toBeLessThan(2000);

    // 第三方空闲 host_rpc 连续两次回吐当下时间 -> 第 2 次自动拦截，不再虚报「刚刚」
    await relay.listAllSessions({ hostId: "third-party" });
    await new Promise((r) => setTimeout(r, 350));
    const res3p2 = await relay.listAllSessions({ hostId: "third-party" });
    const tpSess = res3p2.sessions.find((s: { id: string }) => s.id === "dsh-old-sess");
    expect(tpSess).toBeTruthy();
    expect(tpSess.updatedAt).toBeUndefined();
  });
});
