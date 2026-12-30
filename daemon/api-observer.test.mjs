// Comprehensive unit & end-to-end integration tests for Open Standalone API Observer
// (`daemon/api-observer.mjs`), open-api self-describing catalog, and `scripts/exo-api-observer.mjs`.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  API_OBSERVER_HOST_ID,
  createApiObserverManager,
  detectCodexBinary,
  maskApiKey,
} from "./api-observer.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const execFileAsync = promisify(execFile);
const PKG_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

function makeNonTempTestDir(prefix) {
  // Never put isolated CODEX_HOME under %TEMP% so real codex.exe runs cleanly on Windows.
  const base = mkdtempSync(join(homedir(), `.${prefix}-`));
  const home = join(base, "exo-home");
  const ws = join(base, "workspace");
  mkdirSync(home, { recursive: true });
  mkdirSync(ws, { recursive: true });
  return {
    base,
    home,
    ws,
    cleanup() {
      rmSync(base, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    },
  };
}

async function waitFor(predicate, timeoutMs = 15_000, stepMs = 40) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const val = await predicate();
    if (val) return val;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return await predicate();
}

function startMockOpenAiServer({
  expectedKey = "sk-live-secret-9876543210",
  models = ["gpt-5.4-mini", "gpt-5.4", "o4-mini"],
  replyBuilder = ({ turnIndex, bodyText }) => `观察员第 ${turnIndex} 轮已核查：收到 ${bodyText.length} 字节请求。`,
  errorStatus = 0,
  errorBody = "",
} = {}) {
  const requests = [];
  let turnIndex = 0;

  const server = http.createServer((req, res) => {
    let rawBody = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => { rawBody += chunk; });
    req.on("end", () => {
      const auth = String(req.headers.authorization || "");
      requests.push({
        method: req.method,
        url: req.url,
        authorization: auth,
        body: rawBody,
      });

      if (errorStatus > 0) {
        res.writeHead(errorStatus, { "content-type": "application/json; charset=utf-8" });
        res.end(errorBody || JSON.stringify({ error: { message: `Unauthorized with key ${expectedKey}` } }));
        return;
      }

      if (expectedKey && auth !== `Bearer ${expectedKey}`) {
        res.writeHead(401, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({ error: { message: `Invalid API key: ${auth.replace(/^Bearer\s+/i, "")}` } }));
        return;
      }

      if (req.method === "GET" && req.url?.endsWith("/models")) {
        res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
        res.end(JSON.stringify({
          object: "list",
          data: models.map((id) => ({ id, object: "model", owned_by: "mock-openai" })),
        }));
        return;
      }

      if (req.method === "POST" && req.url?.endsWith("/responses")) {
        turnIndex += 1;
        let parsed = {};
        try { parsed = JSON.parse(rawBody); } catch {}
        const replyText = replyBuilder({ turnIndex, bodyText: rawBody, parsed });
        const respId = `resp_mock_${turnIndex}`;
        const itemId = `msg_mock_${turnIndex}`;
        res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });
        const sendEv = (ev, obj) => res.write(`event: ${ev}\ndata: ${JSON.stringify(obj)}\n\n`);
        sendEv("response.created", {
          type: "response.created",
          response: { id: respId, object: "response", status: "in_progress", model: parsed.model || "gpt-5.4-mini", output: [] },
        });
        sendEv("response.output_item.added", {
          type: "response.output_item.added",
          output_index: 0,
          item: { id: itemId, type: "message", status: "in_progress", role: "assistant", content: [] },
        });
        sendEv("response.content_part.added", {
          type: "response.content_part.added",
          item_id: itemId,
          output_index: 0,
          content_index: 0,
          part: { type: "output_text", text: "", annotations: [] },
        });
        sendEv("response.output_text.delta", {
          type: "response.output_text.delta",
          item_id: itemId,
          output_index: 0,
          content_index: 0,
          delta: replyText,
        });
        sendEv("response.output_text.done", {
          type: "response.output_text.done",
          item_id: itemId,
          output_index: 0,
          content_index: 0,
          text: replyText,
        });
        sendEv("response.content_part.done", {
          type: "response.content_part.done",
          item_id: itemId,
          output_index: 0,
          content_index: 0,
          part: { type: "output_text", text: replyText, annotations: [] },
        });
        sendEv("response.output_item.done", {
          type: "response.output_item.done",
          output_index: 0,
          item: {
            id: itemId,
            type: "message",
            status: "completed",
            role: "assistant",
            content: [{ type: "output_text", text: replyText, annotations: [] }],
          },
        });
        sendEv("response.completed", {
          type: "response.completed",
          response: {
            id: respId,
            object: "response",
            status: "completed",
            model: parsed.model || "gpt-5.4-mini",
            output: [{
              id: itemId,
              type: "message",
              status: "completed",
              role: "assistant",
              content: [{ type: "output_text", text: replyText, annotations: [] }],
            }],
            usage: { input_tokens: 15, output_tokens: 20, total_tokens: 35 },
          },
        });
        res.end();
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "not found" } }));
    });
  });

  return new Promise((resolveServer) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
      resolveServer({
        server,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        requests,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

async function httpJson(origin, path, { method = "GET", body = undefined } = {}) {
  const res = await fetch(`${origin}${path}`, {
    method,
    headers: {
      accept: "application/json",
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let data = {};
  try { data = text.trim() ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
  return { status: res.status, data, rawText: text };
}

// =============================================================================
// 1. Profile CRUD, strict secret non-leakage, isolated CODEX_HOME config/auth
// =============================================================================
test("1. Profile 增删改查、密钥零泄露、生成隔离 CODEX_HOME 且不触碰 ~/.codex", () => {
  const envDir = makeNonTempTestDir("exo-obs-crud");
  const userCodexConfig = join(homedir(), ".codex", "config.toml");
  const beforeUserCodexMtime = existsSync(userCodexConfig) ? statSync(userCodexConfig).mtimeMs : null;

  try {
    const secretKey = "sk-super-secret-value-9876543210";
    const mgr = createApiObserverManager({ exoHome: envDir.home });

    // Create without apiKey must fail
    const missingKey = mgr.saveProfile({ name: "缺密钥" });
    assert.equal(missingKey.ok, false);
    assert.equal(missingKey.status, 400);

    // Invalid protocol rejected
    const badUrl = mgr.saveProfile({ name: "非法协议", apiKey: secretKey, baseUrl: "ftp://example.com/v1" });
    assert.equal(badUrl.ok, false);

    // Create valid profile
    const created = mgr.saveProfile({
      name: "GPT API 观察员",
      apiKey: secretKey,
      baseUrl: "https://relay.example.com/v1///",
      model: "gpt-5.4-mini",
      wireApi: "responses",
      sandbox: "read-only",
      rolePrompt: "你是独立代码复审观察员。",
    });
    assert.equal(created.ok, true);
    const prof = created.profile;
    assert.ok(prof.id.startsWith("prof-"));
    assert.equal(prof.baseUrl, "https://relay.example.com/v1");
    assert.equal(prof.hasApiKey, true);
    assert.equal(prof.apiKeyHint, maskApiKey(secretKey));
    assert.equal(prof.apiKeyHint, "sk-...3210");
    assert.equal("apiKey" in prof, false);
    assert.equal(JSON.stringify(created).includes(secretKey), false);

    // Check status response has no plaintext secret
    const status = mgr.getStatus();
    assert.equal(status.ok, true);
    assert.equal(status.hostId, API_OBSERVER_HOST_ID);
    assert.equal(status.profiles.length, 1);
    assert.equal(JSON.stringify(status).includes(secretKey), false);

    // Check profiles.json on disk has no plaintext secret
    const profilesJsonRaw = readFileSync(join(envDir.home, "api-profiles", "profiles.json"), "utf8");
    assert.equal(profilesJsonRaw.includes(secretKey), false);

    // Check secret.json and isolated codex-home/{config.toml,auth.json}
    const profDir = join(envDir.home, "api-profiles", prof.id);
    const codexHome = join(profDir, "codex-home");
    assert.equal(codexHome.toLowerCase().startsWith(tmpdir().toLowerCase()), false, "CODEX_HOME must never be inside %TEMP%");
    const secretDisk = JSON.parse(readFileSync(join(profDir, "secret.json"), "utf8"));
    assert.equal(secretDisk.apiKey, secretKey);

    const authDisk = JSON.parse(readFileSync(join(codexHome, "auth.json"), "utf8"));
    assert.equal(authDisk.OPENAI_API_KEY, secretKey);

    const tomlDisk = readFileSync(join(codexHome, "config.toml"), "utf8");
    assert.match(tomlDisk, /^model = "gpt-5\.4-mini"/m);
    assert.match(tomlDisk, /^model_provider = "openai_custom"/m);
    assert.match(tomlDisk, /^check_for_update_on_startup = false/m);
    assert.match(tomlDisk, /\[analytics\]\s*\nenabled = false/);
    assert.match(tomlDisk, /\[model_providers\.openai_custom\]/);
    assert.match(tomlDisk, /base_url = "https:\/\/relay\.example\.com\/v1"/);
    assert.match(tomlDisk, /env_key = "OPENAI_API_KEY"/);
    assert.match(tomlDisk, /wire_api = "responses"/);
    assert.equal(tomlDisk.includes(secretKey), false);

    // Update profile with empty apiKey must preserve original key & support wireApi: "chat"
    const updated = mgr.saveProfile({
      id: prof.id,
      name: "GPT 观察员（兼容中转）",
      apiKey: "",
      wireApi: "chat",
      sandbox: "workspace-write",
    });
    assert.equal(updated.ok, true);
    assert.equal(updated.profile.name, "GPT 观察员（兼容中转）");
    assert.equal(updated.profile.wireApi, "chat");
    assert.equal(updated.profile.sandbox, "workspace-write");
    assert.equal(updated.profile.apiKeyHint, "sk-...3210");
    assert.equal(JSON.stringify(updated).includes(secretKey), false);
    const updatedToml = readFileSync(join(codexHome, "config.toml"), "utf8");
    assert.match(updatedToml, /wire_api = "chat"/);
    assert.equal(JSON.parse(readFileSync(join(profDir, "secret.json"), "utf8")).apiKey, secretKey);

    // Delete profile removes directory, secret and config
    const deleted = mgr.deleteProfile(prof.id);
    assert.equal(deleted.ok, true);
    assert.equal(deleted.deletedId, prof.id);
    assert.equal(existsSync(profDir), false);
    assert.equal(mgr.getStatus().profiles.length, 0);

    // Confirm ~/.codex was never touched
    if (beforeUserCodexMtime !== null) {
      assert.equal(statSync(userCodexConfig).mtimeMs, beforeUserCodexMtime);
    }
    mgr.dispose();
  } finally {
    envDir.cleanup();
  }
});

// =============================================================================
// 2. testProfile real HTTP against local mock /v1/models (auth header & redaction)
// =============================================================================
test("2. testProfile 真实 HTTP 命中 /v1/models，校验 Bearer 头、模型匹配与异常脱敏", async () => {
  const envDir = makeNonTempTestDir("exo-obs-test-endpoint");
  const secretKey = "sk-test-models-secret-445566";
  const mockOk = await startMockOpenAiServer({
    expectedKey: secretKey,
    models: ["gpt-5.4-mini", "gpt-5.4", "deepseek-chat"],
  });
  const mockErr = await startMockOpenAiServer({
    expectedKey: secretKey,
    errorStatus: 401,
    errorBody: JSON.stringify({ error: { message: `Incorrect API key provided: ${secretKey}` } }),
  });

  try {
    const mgr = createApiObserverManager({ exoHome: envDir.home });
    const saved = mgr.saveProfile({
      name: "探活测试",
      apiKey: secretKey,
      baseUrl: mockOk.baseUrl,
      model: "gpt-5.4-mini",
    });
    assert.equal(saved.ok, true);

    // Test by profileId only (reads secret from secret.json)
    const okRes = await mgr.testProfile({ profileId: saved.profile.id });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.modelFound, true);
    assert.deepEqual(okRes.models, ["gpt-5.4-mini", "gpt-5.4", "deepseek-chat"]);
    assert.ok(Number.isFinite(okRes.latencyMs) && okRes.latencyMs >= 0);
    assert.equal(mockOk.requests.length, 1);
    assert.equal(mockOk.requests[0].authorization, `Bearer ${secretKey}`);
    assert.equal(JSON.stringify(okRes).includes(secretKey), false);

    // Test model not in list still succeeds with modelFound: false
    const missModel = await mgr.testProfile({ profileId: saved.profile.id, model: "custom-unlisted-model" });
    assert.equal(missModel.ok, true);
    assert.equal(missModel.modelFound, false);

    // Test remote 401 error echoing apiKey MUST redact secret completely
    const errRes = await mgr.testProfile({
      apiKey: secretKey,
      baseUrl: mockErr.baseUrl,
      model: "gpt-5.4-mini",
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.status, 401);
    assert.equal(JSON.stringify(errRes).includes(secretKey), false, "error response must never leak apiKey");
    assert.match(errRes.error || "", /\[REDACTED\]/);

    mgr.dispose();
  } finally {
    await mockOk.close();
    await mockErr.close();
    envDir.cleanup();
  }
});

// =============================================================================
// 3. End-to-end real codex.exe app-server: launch -> send -> idle shutdown -> resume -> history -> stop
// =============================================================================
const realCodexBin = detectCodexBinary();

test("3. 真实本机 codex.exe 端到端：launch -> send -> 空闲回收 -> 透明 thread/resume 复活 -> history -> stop", { timeout: 60_000 }, async (t) => {
  if (!realCodexBin) {
    t.skip("本机未安装 codex.exe，跳过真实二进制端到端用例");
    return;
  }
  const envDir = makeNonTempTestDir("exo-obs-real-codex");
  const secretKey = "sk-e2e-real-codex-key-778899";
  const mockAi = await startMockOpenAiServer({
    expectedKey: secretKey,
    replyBuilder: ({ turnIndex }) => (turnIndex === 1
      ? "第一轮观察结论：配置隔离生效，未发现高危改动。"
      : "第二轮续聊结论：已沿用上文上下文并完成复查。"),
  });

  const mgr = createApiObserverManager({
    exoHome: envDir.home,
    codexBin: realCodexBin,
    idleTimeoutMs: 700,
    rpcTimeoutMs: 25_000,
    turnTimeoutMs: 30_000,
  });

  try {
    const saved = mgr.saveProfile({
      name: "真实 Codex API 观察员",
      apiKey: secretKey,
      baseUrl: mockAi.baseUrl,
      model: "gpt-5.4-mini",
      sandbox: "read-only",
      rolePrompt: "你是独立的代码与架构观察员。",
    });
    assert.equal(saved.ok, true);

    // 1) Launch real codex.exe app-server and obtain real UUID thread.id
    const launched = await mgr.launchSession({
      profileId: saved.profile.id,
      workspaceDir: envDir.ws,
      title: "真机观察员测试",
    });
    assert.equal(launched.ok, true, launched.error || "launch failed");
    const sid = launched.session.sessionId;
    assert.match(sid, /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i);
    assert.equal(mgr.isProcessAlive(sid), true);

    // 2) Turn 1 via real codex.exe -> local mock /v1/responses
    const turn1 = await mgr.sendMessage({
      sessionId: sid,
      text: "请输出第一轮核查结论。",
      waitForReply: true,
    });
    assert.equal(turn1.ok, true, turn1.error || "turn1 failed");
    assert.equal(turn1.state, "replied");
    assert.match(turn1.reply, /第一轮观察结论/);
    assert.equal(mockAi.requests.filter((r) => r.url?.endsWith("/responses")).length, 1);

    // 3) Wait for idle auto-shutdown (idleTimeoutMs = 700ms)
    const wentIdle = await waitFor(() => !mgr.isProcessAlive(sid), 5_000, 50);
    assert.equal(wentIdle, true, "resident codex.exe process should auto-close after idle timeout");

    // 4) Turn 2 should transparently respawn codex.exe and execute thread/resume
    const turn2 = await mgr.sendMessage({
      sessionId: sid,
      text: "继续第二轮复查并引用第一轮上下文。",
      waitForReply: true,
    });
    assert.equal(turn2.ok, true, turn2.error || "turn2 resume failed");
    assert.match(turn2.reply, /第二轮续聊结论/);
    assert.equal(mgr.isProcessAlive(sid), true);

    const responseReqs = mockAi.requests.filter((r) => r.url?.endsWith("/responses"));
    assert.equal(responseReqs.length, 2);
    // Second request to /v1/responses should carry first-turn history via thread/resume
    assert.ok(
      responseReqs[1].body.includes("第一轮观察结论") || responseReqs[1].body.includes("第一轮核查结论"),
      "resumed thread should preserve multi-turn conversation context",
    );

    // 5) History should contain all 4 messages (2 user + 2 assistant) with zero secret leakage
    const hist = mgr.getHistory({ sessionId: sid, limit: 20 });
    assert.equal(hist.ok, true);
    assert.equal(hist.messages.length, 4);
    assert.equal(hist.messages[0].role, "user");
    assert.equal(hist.messages[1].role, "assistant");
    assert.equal(hist.messages[2].role, "user");
    assert.equal(hist.messages[3].role, "assistant");
    assert.equal(JSON.stringify(hist).includes(secretKey), false);

    // 6) Stop and remove
    const stopped = mgr.stopSession({ sessionId: sid, remove: true });
    assert.equal(stopped.ok, true);
    assert.equal(mgr.isProcessAlive(sid), false);
    assert.equal(mgr.getHistory({ sessionId: sid }).ok, false);
  } finally {
    mgr.dispose();
    await mockAi.close();
    envDir.cleanup();
  }
});

// =============================================================================
// 4. Full Daemon integration: auto-join project room, @mention wake, async reply back to room,
//    unified sessions list/history/send, /api/exoskeleton/open-api & CLI verification
// =============================================================================
test("4. 完整守护进程闭环：观察员入群、@点名异步回群、统一会话接口、open-api 目录与 CLI 工具", { timeout: 60_000 }, async (t) => {
  if (!realCodexBin) {
    t.skip("本机未安装 codex.exe，跳过完整守护进程端到端用例");
    return;
  }
  const envDir = makeNonTempTestDir("exo-obs-daemon-e2e");
  const secretKey = "sk-daemon-room-secret-11223344";
  const mockAi = await startMockOpenAiServer({
    expectedKey: secretKey,
    replyBuilder: ({ turnIndex }) => `【独立观察员回复 #${turnIndex}】已收到群内点名，核查通过，无阻塞问题。`,
  });

  const runtimeFile = join(envDir.home, "runtime.json");
  let daemon = null;

  try {
    daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      isolated: true,
      homeDir: envDir.home,
      workspaceDir: envDir.ws,
      runtimeFilePath: runtimeFile,
      discoveryPort: null,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: false,
      disableHostProcessDiscovery: true,
      findCloudflaredFn: () => null,
      apiObserverOpts: {
        codexBin: realCodexBin,
        idleTimeoutMs: 60_000,
      },
    });
    const origin = daemon.origin;

    // A. Open self-describing API catalog on both routes
    for (const openPath of ["/api/exoskeleton/open-api", "/api/workbench-v2/open-api"]) {
      const cat = await httpJson(origin, openPath);
      assert.equal(cat.status, 200);
      assert.equal(cat.data.ok, true);
      assert.equal(cat.data.schema, "exoskeleton.open-api.v1");
      assert.ok(Array.isArray(cat.data.endpoints) && cat.data.endpoints.some((e) => e.path === "/api/exoskeleton/api-observers/launch"));
      assert.ok(Array.isArray(cat.data.cliTools) && cat.data.cliTools.some((c) => c.relPath === "scripts/exo-api-observer.mjs"));
      assert.ok(Array.isArray(cat.data.mcpTools?.tools) && cat.data.mcpTools.tools.length >= 4);
      assert.ok(Array.isArray(cat.data.examples) && cat.data.examples.length >= 2);
    }

    // B. Save profile via /api/workbench-v2/api-observers/profiles & verify dual alias /api/exoskeleton/api-observers
    const saveRes = await httpJson(origin, "/api/workbench-v2/api-observers/profiles", {
      method: "POST",
      body: {
        name: "群聊独立观察员",
        apiKey: secretKey,
        baseUrl: mockAi.baseUrl,
        model: "gpt-5.4-mini",
        sandbox: "read-only",
        rolePrompt: "你在项目群里担任独立观察员。",
      },
    });
    assert.equal(saveRes.status, 200);
    assert.equal(saveRes.data.ok, true);
    assert.equal(saveRes.rawText.includes(secretKey), false);
    const profileId = saveRes.data.profile.id;

    const statusViaExo = await httpJson(origin, "/api/exoskeleton/api-observers");
    assert.equal(statusViaExo.status, 200);
    assert.equal(statusViaExo.data.codexAvailable, true);
    assert.equal(statusViaExo.data.profiles.length, 1);
    assert.equal(statusViaExo.rawText.includes(secretKey), false);

    // C. Launch observer and auto-join project room
    const launchRes = await httpJson(origin, "/api/workbench-v2/api-observers/launch", {
      method: "POST",
      body: {
        profileId,
        workspaceDir: envDir.ws,
        roomId: envDir.ws,
        title: "API 观察员 · gpt-5.4-mini",
      },
    });
    assert.equal(launchRes.status, 200, JSON.stringify(launchRes.data));
    assert.equal(launchRes.data.ok, true);
    assert.equal(launchRes.data.joinedRoom, true);
    const sessionId = launchRes.data.session.sessionId;
    const participantId = launchRes.data.participantId;
    assert.ok(participantId.startsWith("p-"));

    // D. Observer appears in unified sessions directory and room participants
    const sessionsList = await httpJson(origin, "/api/workbench-v2/sessions");
    assert.equal(sessionsList.status, 200);
    const obsHost = sessionsList.data.hosts.find((h) => h.hostId === "api-observer");
    assert.ok(obsHost, "api-observer host should appear in /sessions");
    assert.ok(obsHost.sessions.some((s) => s.sessionId === sessionId));

    const roomHistBefore = await httpJson(origin, "/api/exoskeleton/project-room", {
      method: "POST",
      body: { action: "history", workspaceDir: envDir.ws },
    });
    assert.equal(roomHistBefore.status, 200);
    assert.equal(roomHistBefore.data.ok, true);
    const obsMember = roomHistBefore.data.participants.find((p) => p.id === participantId);
    assert.ok(obsMember, "launched observer must appear in project room participants");
    assert.equal(obsMember.canSend, true);

    // E. @mention observer in project room: HTTP returns fast, async reply lands back in room
    const t0 = Date.now();
    const roomSend = await httpJson(origin, "/api/exoskeleton/project-room", {
      method: "POST",
      body: {
        action: "send",
        workspaceDir: envDir.ws,
        targets: [participantId],
        text: "@API 观察员 请快速复核当前仓库状态。",
        requestId: "obs-room-ping-1",
      },
    });
    const sendElapsed = Date.now() - t0;
    assert.equal(roomSend.status, 200, JSON.stringify(roomSend.data));
    assert.equal(roomSend.data.ok, true);
    assert.ok(sendElapsed < 5000, `room send should not hang synchronously on LLM turn (took ${sendElapsed}ms)`);
    const pingMsgId = roomSend.data.message.id;

    // Wait for async reply posted back into project room by the observer
    const replyMsg = await waitFor(async () => {
      const h = await httpJson(origin, "/api/exoskeleton/project-room", {
        method: "POST",
        body: { action: "history", workspaceDir: envDir.ws },
      });
      const msgs = Array.isArray(h.data?.messages) ? h.data.messages : [];
      return msgs.find((m) => m.fromId === participantId && m.replyTo === pingMsgId) || null;
    }, 25_000, 100);
    assert.ok(replyMsg, "observer must post async reply back to project room");
    assert.match(replyMsg.text, /独立观察员回复/);
    assert.equal(replyMsg.text.includes(secretKey), false);

    // Original ping message slot should now be marked 已回复 / readConfirmed: true
    const roomHistAfter = await httpJson(origin, "/api/exoskeleton/project-room", {
      method: "POST",
      body: { action: "history", workspaceDir: envDir.ws },
    });
    const pingRecord = roomHistAfter.data.messages.find((m) => m.id === pingMsgId);
    const targetSlot = pingRecord?.targets?.find((t) => t.id === participantId);
    assert.equal(targetSlot?.status, "已回复");
    assert.equal(targetSlot?.readConfirmed, true);

    // F. Desktop unified /api/workbench-v2/sessions/send & /sessions/history work seamlessly
    const desktopSend = await httpJson(origin, "/api/workbench-v2/sessions/send", {
      method: "POST",
      body: {
        hostId: "api-observer",
        sessionId,
        text: "桌面端侧边栏直发测试消息。",
      },
    });
    assert.equal(desktopSend.status, 200, JSON.stringify(desktopSend.data));
    assert.equal(desktopSend.data.ok, true);
    assert.equal(desktopSend.data.deliveryStatus, "sent_live");

    const desktopHist = await waitFor(async () => {
      const h = await httpJson(origin, `/api/workbench-v2/sessions/history?hostId=api-observer&sessionId=${encodeURIComponent(sessionId)}&limit=20`);
      const msgs = Array.isArray(h.data?.messages) ? h.data.messages : [];
      return msgs.length >= 4 ? h.data : null;
    }, 25_000, 100);
    assert.ok(desktopHist, "desktop unified /sessions/history should include direct send & async reply");
    assert.equal(desktopHist.ok, true);
    assert.equal(desktopHist.hostId, "api-observer");
    assert.match(desktopHist.messages.at(-1).text, /独立观察员回复/);

    // G. CLI tool (`scripts/exo-api-observer.mjs`): --help, open-api, status, history
    const cliPath = join(PKG_ROOT, "scripts", "exo-api-observer.mjs");
    const helpOut = await execFileAsync(process.execPath, [cliPath, "--help"], { cwd: PKG_ROOT });
    assert.match(helpOut.stdout, /外骨骼开放式 API 观察员命令行工具/);
    assert.match(helpOut.stdout, /open-api/);

    const cliOpenApi = await execFileAsync(process.execPath, [cliPath, "open-api", "--origin", origin], { cwd: PKG_ROOT });
    const parsedOpenApi = JSON.parse(cliOpenApi.stdout);
    assert.equal(parsedOpenApi.ok, true);
    assert.equal(parsedOpenApi.schema, "exoskeleton.open-api.v1");

    const cliStatus = await execFileAsync(process.execPath, [cliPath, "status", "--origin", origin], { cwd: PKG_ROOT });
    const parsedStatus = JSON.parse(cliStatus.stdout);
    assert.equal(parsedStatus.ok, true);
    assert.equal(parsedStatus.sessions.length, 1);
    assert.equal(cliStatus.stdout.includes(secretKey), false);

    // H. Custom group (`group-*`) auto-join flow via launch + @mention async reply
    const createGroupRes = await httpJson(origin, "/api/exoskeleton/project-room", {
      method: "POST",
      body: { action: "create_group", title: "观察员自建群", memberIds: [], requestId: "obs-cg-1" },
    });
    assert.equal(createGroupRes.status, 200);
    assert.equal(createGroupRes.data.ok, true);
    const customGroupId = createGroupRes.data.workspaceDir;
    assert.match(customGroupId, /^group-/);

    const launchCustomRes = await httpJson(origin, "/api/workbench-v2/api-observers/launch", {
      method: "POST",
      body: {
        profileId,
        workspaceDir: envDir.ws,
        roomId: customGroupId,
        title: "API 观察员 · 自建群",
      },
    });
    assert.equal(launchCustomRes.status, 200, JSON.stringify(launchCustomRes.data));
    assert.equal(launchCustomRes.data.ok, true);
    assert.equal(launchCustomRes.data.joinedRoom, true);
    const customSid = launchCustomRes.data.session.sessionId;
    const customPid = launchCustomRes.data.participantId;

    const customRoomHist = await httpJson(origin, "/api/exoskeleton/project-room", {
      method: "POST",
      body: { action: "history", workspaceDir: customGroupId },
    });
    assert.equal(customRoomHist.status, 200);
    assert.ok(customRoomHist.data.participants.some((p) => p.id === customPid), "observer must become active member of custom group");

    // I. Stop sessions via HTTP and verify DELETE /profiles compatibility
    const stopCustomRes = await httpJson(origin, "/api/exoskeleton/api-observers/stop", {
      method: "POST",
      body: { sessionId: customSid, remove: true },
    });
    assert.equal(stopCustomRes.status, 200);
    assert.equal(stopCustomRes.data.ok, true);

    const stopRes = await httpJson(origin, "/api/exoskeleton/api-observers/stop", {
      method: "POST",
      body: { sessionId, remove: true },
    });
    assert.equal(stopRes.status, 200);
    assert.equal(stopRes.data.ok, true);

    const delRes = await httpJson(origin, `/api/exoskeleton/api-observers/profiles?id=${encodeURIComponent(profileId)}`, {
      method: "DELETE",
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.ok, true);
    assert.equal(delRes.data.deletedId, profileId);
  } finally {
    await daemon?.close().catch(() => {});
    await mockAi.close();
    envDir.cleanup();
  }
});
