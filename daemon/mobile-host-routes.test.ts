import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import { execFile, spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMobileApprovalRequest, listPendingMobileApprovals } from "../core/remote-approval.ts";
import { decryptE2eeEnvelope, encryptE2eeEnvelope } from "./remote-tunnel.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { createHttpWebServerAdapter, startExoskeletonDaemon } from "./server.mjs";

const REPO_ROOT = resolve(process.cwd());
const HOOK_SCRIPT = join(REPO_ROOT, "shells", "antigravity", "hooks", "exo-hook.mjs");

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const liveServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function collectAllFilesText(dir: string): string {
  let out = "";
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) out += collectAllFilesText(full);
    else if (st.size < 256 * 1024) {
      try { out += readFileSync(full, "utf8"); } catch { /* ignore binary */ }
    }
  }
  return out;
}

function runHookProcess(
  eventName: string,
  stdinPayload: Record<string, unknown>,
  env: Record<string, string>,
): Promise<Record<string, unknown>> {
  return new Promise((resolveRun, rejectRun) => {
    const child = execFile(
      process.execPath,
      [HOOK_SCRIPT, eventName],
      { cwd: join(REPO_ROOT, "shells", "antigravity"), timeout: 4000, windowsHide: true, env },
      (err, stdout, stderr) => {
        if (err) { rejectRun(new Error(`Hook error: ${err.message}; stderr=${stderr}`)); return; }
        resolveRun(JSON.parse(String(stdout).trim()) as Record<string, unknown>);
      },
    );
    child.stdin?.end(JSON.stringify(stdinPayload));
  });
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (liveServers.length > 0) {
    const s = liveServers.pop();
    if (!s) continue;
    await new Promise<void>((done) => {
      try { s.closeAllConnections?.(); s.close(() => done()); } catch { done(); }
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
});

describe("host-neutral mobile routes: status, hosts, sessions, chat (DSH + Antigravity LS), and approve", () => {
  it("dispatches mobile/chat to callable DSH host, queries & creates real Antigravity ConversationService conversations with memory-only creds, and resolves approvals", async () => {
    const root = makeTempDir("exo-mobile-host-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");

    // 1. Mock DSH loopback command server
    const receivedDshCmds: Array<Record<string, unknown>> = [];
    const mockDsh = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = raw.trim() ? JSON.parse(raw) as Record<string, unknown> : {};
        receivedDshCmds.push(body);
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: true, reply: `DSH 已收到并执行：${String(body.text || "")}`, mode: "coordinator" }));
      });
    });
    liveServers.push(mockDsh);
    await new Promise<void>((r) => mockDsh.listen(0, "127.0.0.1", () => r()));
    const dshPort = (mockDsh.address() as { port: number }).port;

    // 2. Mock Antigravity official ConversationService server
    const TEST_CSRF = "mem-only-csrf-token-secret-9981";
    const receivedAgyCalls: Array<{ path: string; csrf: string; connectVer: string; body: Record<string, unknown> }> = [];
    const mockAgyLs = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = raw.trim() ? JSON.parse(raw) as Record<string, unknown> : {};
        const csrf = String(req.headers["x-antigravity-csrf-token"] || "");
        const connectVer = String(req.headers["connect-protocol-version"] || "");
        receivedAgyCalls.push({ path: req.url || "", csrf, connectVer, body });
        if (csrf !== TEST_CSRF || connectVer !== "1") {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        if (req.url === "/product.v1.ConversationService/ListConversations") {
          res.end(JSON.stringify({
            conversations: [
              {
                id: "agy-conv-101",
                annotations: { title: "端到端加密协议重构" },
                state: { summary: "正在验收 E2EE 路由", runState: "RUN_STATE_RUNNING", updateTime: "2026-12-18T10:30:00Z" },
              },
            ],
          }));
          return;
        }
        if (req.url === "/product.v1.ConversationService/CreateConversation") {
          res.end(JSON.stringify({
            conversation: {
              id: "agy-conv-202",
              annotations: { title: String(body.title || "手机远程任务") },
              state: { summary: "已由手机发起", runState: "RUN_STATE_RUNNING" },
            },
          }));
          return;
        }
        res.statusCode = 404;
        res.end(JSON.stringify({ error: "not found" }));
      });
    });
    liveServers.push(mockAgyLs);
    await new Promise<void>((r) => mockAgyLs.listen(0, "127.0.0.1", () => r()));
    const agyLsPort = (mockAgyLs.address() as { port: number }).port;

    // 3. Start isolated daemon (opt-in allowLiveHostDiscovery ONLY for this local mock ConversationService test)
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: true,
    });
    liveDaemons.push(daemon);

    // 4. Before Antigravity credentials arrive: honest fallback (no fabricated conversations)
    const beforeSessRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
    expect(beforeSessRes.status).toBe(200);
    const beforeSess = (await beforeSessRes.json()) as { groups: Array<{ source: string; hasLsCredentials: boolean; sessions: unknown[] }> };
    expect(beforeSess.groups[0].source).toBe("hook_telemetry");
    expect(beforeSess.groups[0].hasLsCredentials).toBe(false);
    expect(beforeSess.groups[0].sessions).toEqual([]);

    const queuedChatRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "antigravity", text: "帮我检查一下构建产物" }),
    });
    expect(queuedChatRes.status).toBe(200);
    const queuedChat = (await queuedChatRes.json()) as { ok: boolean; queued: boolean; hostId: string };
    expect(queuedChat.ok).toBe(true);
    expect(queuedChat.queued).toBe(true);
    expect(queuedChat).toMatchObject({ deliveryStatus: "queued_timeline" });
    expect(queuedChat.hostId).toBe("antigravity");

    // 5. A conflicting host identity must not register even this mock channel.
    const hookInput = {
      conversationId: "agy-conv-101", modelName: "gemini-pro", cwd: wsDir,
      invocationNum: 0, hookEventName: "PreInvocation",
    };
    const hookEnv = testHostEnv(exoHome, {
      EXOSKELETON_RUNTIME_FILE: runtimeFilePath,
      EXOSKELETON_WORKSPACE: wsDir,
      EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "",
      ANTIGRAVITY_LS_ADDRESS: "127.0.0.1:" + agyLsPort,
      ANTIGRAVITY_CSRF_TOKEN: TEST_CSRF,
    });
    await runHookProcess("PreInvocation", hookInput, {
      ...hookEnv, ANTIGRAVITY_CONVERSATION_ID: "other-fixture-session",
    });
    const mismatch = await fetch(daemon.origin + "/api/exoskeleton/mobile/sessions?hostId=antigravity");
    expect(mismatch.status).toBe(200);
    expect((await mismatch.json() as { groups: unknown[] }).groups[0]).toMatchObject({
      source: "hook_telemetry", hasLsCredentials: false,
    });
    expect(receivedAgyCalls).toHaveLength(0);
    await runHookProcess("PreInvocation", hookInput, hookEnv);

    // Memory-only guarantee: csrfToken MUST NOT appear anywhere on disk inside exoHome!
    expect(collectAllFilesText(exoHome)).not.toContain(TEST_CSRF);

    // Register DSH callable shell
    await fetch(`${daemon.origin}/api/workbench-v2/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "dsh",
        hostName: "DeepSeek Harness",
        capabilities: ["ui.sidePane", "host.cuaGuard"],
        callbackUrl: `http://127.0.0.1:${dshPort}`,
      }),
    });

    // 6. GET /mobile/hosts & /mobile/status list both DSH & Antigravity
    const hostsRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/hosts`);
    const hostsBody = (await hostsRes.json()) as { ok: boolean; hosts: Array<{ hostId: string; callable: boolean; mode: string }> };
    expect(hostsBody.ok).toBe(true);
    expect(hostsBody.hosts.find((h) => h.hostId === "dsh")?.callable).toBe(true);
    expect(hostsBody.hosts.find((h) => h.hostId === "antigravity")?.mode).toBe("conversation_service");

    // 7. GET /mobile/sessions?hostId=antigravity invokes real ConversationService/ListConversations
    const agySessRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
    const agySess = (await agySessRes.json()) as {
      ok: boolean;
      groups: Array<{ source: string; hasLsCredentials: boolean; sessions: Array<{ id: string; title: string; runState: string }> }>;
    };
    expect(agySess.ok).toBe(true);
    expect(agySess.groups[0].source).toBe("conversation_service");
    expect(agySess.groups[0].sessions[0]).toMatchObject({ id: "agy-conv-101", title: "端到端加密协议重构", runState: "RUN_STATE_RUNNING" });

    // 8. POST /mobile/chat -> auto routes to callable DSH; explicit antigravity invokes CreateConversation
    const autoChatRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "auto", text: "帮我查一下当前进度" }),
    });
    const autoChat = (await autoChatRes.json()) as { ok: boolean; hostId: string; reply: string };
    expect(autoChat.ok).toBe(true);
    expect(autoChat.hostId).toBe("dsh");
    expect(autoChat.reply).toContain("DSH 已收到并执行：帮我查一下当前进度");
    expect(receivedDshCmds.length).toBe(1);

    const agyChatRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "antigravity", text: "跑一遍全量单测并总结" }),
    });
    const agyChat = (await agyChatRes.json()) as { ok: boolean; hostId: string; conversationId: string; reply: string };
    expect(agyChat.ok).toBe(true);
    expect(agyChat.hostId).toBe("antigravity");
    expect(agyChat.conversationId).toBe("agy-conv-202");
    expect(agyChat).toMatchObject({deliveryStatus:"created_live", completed:false, readConfirmed:false,
      ackStatus:"unacked", execution:{requestedModel:null, actualModel:null, actualEffort:null, verification:"not_reported"}});
    expect(agyChat).not.toHaveProperty("reply");
    expect(receivedAgyCalls.some(c => c.path.endsWith("/GetConversation"))).toBe(false);
    expect(receivedAgyCalls.some((c) => c.path === "/product.v1.ConversationService/CreateConversation")).toBe(true);

    // 9. POST /mobile/approve resolves real pending approval & handles unknown ID gracefully
    const pending = createMobileApprovalRequest({
      sessionId: "sess-mob-1",
      toolName: "wb_plan",
      reason: "确认是否继续发布",
      workspaceDir: wsDir,
      timeoutMs: 10_000,
    });
    const aprRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: pending.approvalId, choice: "同意", note: "准了" }),
    });
    const aprBody = (await aprRes.json()) as { ok: boolean; matched: boolean; decision: string };
    expect(aprBody.ok).toBe(true);
    expect(aprBody.matched).toBe(true);
    expect(aprBody.decision).toBe("approved");
    expect(await pending.promise).toBe("approved");

    const missAprRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: "q-nonexistent-9", choice: "继续执行" }),
    });
    expect(missAprRes.status).toBe(404);
    const missApr = (await missAprRes.json()) as { ok: boolean; status: string; matched: boolean; resolved: boolean; recorded: boolean };
    expect(missApr.ok).toBe(false);
    expect(missApr.status).toBe("not_found");
    expect(missApr.matched).toBe(false);
    expect(missApr.resolved).toBe(false);
    expect(missApr.recorded).toBe(false);

    // 10. Full E2EE -> mobile/chat roundtrip
    const pairBody = (await (await fetch(`${daemon.origin}/api/workbench-v2/mobile/pair-uri`)).json()) as {
      token: string;
      e2eeKey: string;
      keyId: string;
    };
    const keyBuf = Buffer.from(pairBody.e2eeKey, "base64");
    const envReq = encryptE2eeEnvelope({
      keyBuf,
      keyId: pairBody.keyId,
      plaintextObj: { method: "POST", path: "/api/exoskeleton/mobile/chat", body: { targetHostId: "dsh", text: "加密通道测试指令" } },
      ts: Date.now(),
      nonce: "e2ee-chat-1",
    });
    const encChatRes = await fetch(`${daemon.origin}/api/exoskeleton/v1/e2ee`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${pairBody.token}`,
        "x-exo-enc": "aes-256-gcm-v1",
        "x-exo-key-id": pairBody.keyId,
        "cf-connecting-ip": "203.0.113.55",
      },
      body: JSON.stringify(envReq),
    });
    expect(encChatRes.status).toBe(200);
    const encChatPlain = decryptE2eeEnvelope({
      keyBuf,
      keyId: pairBody.keyId,
      envelope: (await encChatRes.json()) as Record<string, unknown>,
      isResponse: true,
    }) as { status: number; data: { ok: boolean; reply: string } };
    expect(encChatPlain.status).toBe(200);
    expect(encChatPlain.data.ok).toBe(true);
    expect(encChatPlain.data.reply).toContain("加密通道测试指令");
  }, 20_000);

  it("closes wb_ticket(defer) questions via /mobile/approve, records real wb_sync timelineTail entries, preserves empty-workspaceDir approvals & recentlyResolvedApprovals, and returns real memoryRefs", async () => {
    const root = makeTempDir("exo-f3-f5-b6-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);

    // 1. Seed a real active cortex memory doc for B6 memoryRefs matching
    daemon.cortex.propose({
      path: "domains/glycosylation.md",
      domain: "chemistry",
      content: "# 糖基化低温条件\n\n采用三氟甲磺酸催化时反应体系需控温至零下四十度并严格无水。",
      mode: "upsert",
    });

    const chatRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "auto", text: "帮我查一下三氟甲磺酸糖基化低温条件" }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as {
      ok: boolean;
      memoryRefs: Array<{ path: string; title: string; lineStart: number; lineEnd: number }>;
    };
    expect(chatBody.ok).toBe(true);
    expect(Array.isArray(chatBody.memoryRefs)).toBe(true);
    expect(chatBody.memoryRefs.length).toBeGreaterThanOrEqual(1);
    expect(chatBody.memoryRefs[0].path).toBe("cortex/domains/glycosylation.md");
    expect(chatBody.memoryRefs[0].lineStart).toBeGreaterThanOrEqual(1);

    // 2. F5: global approval without workspaceDir MUST be preserved when filtering by workspaceDir
    const globalApr = createMobileApprovalRequest({
      sessionId: "sess-global-f5",
      toolName: "wb_mobile",
      reason: "全局跨工作区敏感确认",
      timeoutMs: 10_000,
    });
    const visible = listPendingMobileApprovals(wsDir);
    expect(visible.some((a) => a.approvalId === globalApr.approvalId)).toBe(true);

    // A project-specific tap must not consume an unscoped global approval with the same id.
    const wrongProject = await fetch(daemon.origin + "/api/exoskeleton/mobile/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: globalApr.approvalId, workspaceDir: wsDir, choice: "同意" }),
    });
    expect(wrongProject.status).toBe(409);
    expect(await wrongProject.json()).toMatchObject({
      reason: "workspace_mismatch", resolved: false, recorded: false,
    });
    expect(listPendingMobileApprovals(wsDir).some(a => a.approvalId === globalApr.approvalId)).toBe(true);

    // Resolve global approval via mobile/approve and check recentlyResolvedApprovals
    const resolveGlobalRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: globalApr.approvalId, choice: "同意", note: "允许全局执行" }),
    });
    const resolveGlobal = (await resolveGlobalRes.json()) as { ok: boolean; matched: boolean; resolvedVia?: string };
    expect(resolveGlobal.ok).toBe(true);
    expect(resolveGlobal.matched).toBe(true);
    expect(resolveGlobal.resolvedVia).toBe("pending_approval");
    expect(await globalApr.promise).toBe("approved");

    // 3. F3: defer a real wb_ticket question, resolve via /mobile/approve -> closes question & appends real timelineTail
    const deferRes = await fetch(`${daemon.apiBase}/tool`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "wb_ticket",
        args: {
          action: "defer",
          topic: "deploy-channel",
          question: "本次打包选择哪条发布通道？",
          options: ["内测通道", "正式通道"],
        },
        actor: "coordinator",
        role: "coordinator",
      }),
    });
    expect(deferRes.status).toBe(200);
    const deferBody = (await deferRes.json()) as { data?: { questionId?: string }; questionId?: string };
    const qid = String(deferBody.data?.questionId || deferBody.questionId || "");
    expect(qid).toMatch(/^Q-/);

    const statusBefore = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`)).json()) as {
      questions: Array<{ questionId: string }>;
    };
    expect(statusBefore.questions.some((q) => q.questionId === qid)).toBe(true);

    const staleTap = await fetch(daemon.origin + "/api/exoskeleton/mobile/approve", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: qid, workspaceDir: wsDir + "/stale", choice: "正式通道" }),
    });
    expect(staleTap.status).toBe(409);
    expect(await staleTap.json()).toMatchObject({ reason: "workspace_mismatch", resolved: false });
    const approveTicketRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: qid, choice: "内测通道", note: "先发内测", workspaceDir: wsDir }),
    });
    expect(approveTicketRes.status).toBe(200);
    const approveTicket = (await approveTicketRes.json()) as { ok: boolean; matched: boolean; resolvedVia?: string };
    expect(approveTicket.ok).toBe(true);
    expect(approveTicket.matched).toBe(true);
    expect(approveTicket.resolvedVia).toBe("ticket_question");

    // Verify question is completely closed in both /state and /mobile/status, and timelineTail recorded wb_sync
    const stateAfter = (await (await fetch(`${daemon.apiBase}/state`)).json()) as {
      questions: Array<{ questionId: string }>;
      timelineTail: Array<{ topic?: string; summary?: string }>;
    };
    expect(stateAfter.questions.some((q) => q.questionId === qid)).toBe(false);
    const entries = stateAfter.timelineTail.filter(ev => ev.topic === "mobile-approval" && String(ev.summary || "").includes(qid));
    expect(entries).toHaveLength(1);
    expect(entries[0].summary).toContain("手机审批");

    const statusAfter = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`)).json()) as {
      questions: Array<{ questionId: string }>;
      recentlyResolvedApprovals: Array<{ questionId: string; choice: string; resolvedAt: string; resolvedBy: string }>;
    };
    expect(statusAfter.questions.some((q) => q.questionId === qid)).toBe(false);
    expect(statusAfter.recentlyResolvedApprovals.some((r) => r.questionId === qid && r.choice === "内测通道")).toBe(true);
    expect(statusAfter.recentlyResolvedApprovals.some((r) => r.questionId === globalApr.approvalId)).toBe(true);
  }, 20_000);

  it("physically blocks live Antigravity LS credentials and ConversationService calls by default in test environments", async () => {
    const root = makeTempDir("exo-live-host-gate-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });

    let externalCalls = 0;
    const mockRealLs = http.createServer((_req, res) => {
      externalCalls += 1;
      res.statusCode = 200;
      res.end(JSON.stringify({ conversation: { id: "should-never-be-created" } }));
    });
    liveServers.push(mockRealLs);
    await new Promise<void>((r) => mockRealLs.listen(0, "127.0.0.1", () => r()));
    const port = (mockRealLs.address() as { port: number }).port;

    // Default test daemon (under VITEST, without allowLiveHostDiscovery) must block live host discovery
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);
    expect(daemon.liveHostDiscoveryBlocked).toBe(true);

    // Attempt to inject agyChannel via telemetry -> must be ignored by hard gate
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "McpBootstrap",
        agyChannel: { lsAddress: `127.0.0.1:${port}`, csrfToken: "leaked-real-csrf" },
      }),
    });
    expect(daemon.mobileHost.hasAntigravityCredentials()).toBe(false);

    // Calling mobile/chat auto or antigravity must fall back to local queue with ZERO outbound LS requests
    const chatRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: "antigravity", text: "不应触发真实 Antigravity 会话" }),
    });
    expect(chatRes.status).toBe(200);
    const chatBody = (await chatRes.json()) as { ok: boolean; queued: boolean; conversationId?: string };
    expect(chatBody.ok).toBe(true);
    expect(chatBody.queued).toBe(true);
    expect(chatBody.conversationId).toBeUndefined();
    expect(externalCalls).toBe(0);
  }, 15_000);

  it("enforces strict A1 approval state machine (404 not_found with zero SSE broadcast, 200 applied, 200 already_resolved, 409 conflict, 500 kernel error, and answer-field compat)", async () => {
    const root = makeTempDir("exo-a1-strict-approve-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);

    // Subscribe to real SSE events to verify mobile.approval is NEVER emitted on unmatched/conflict
    const sseEvents: Array<{ event: string; data: Record<string, unknown> }> = [];
    const sseReq = http.get(`${daemon.apiBase}/events`);
    await new Promise<void>((resolveConn, rejectConn) => {
      sseReq.on("error", rejectConn);
      sseReq.on("response", (res) => {
        res.setEncoding("utf8");
        let buf = "";
        res.on("data", (chunk) => {
          buf += String(chunk);
          const blocks = buf.split("\n\n");
          buf = blocks.pop() || "";
          for (const b of blocks) {
            let ev = "";
            let dataRaw = "";
            for (const line of b.split("\n")) {
              if (line.startsWith("event:")) ev = line.slice(6).trim();
              else if (line.startsWith("data:")) dataRaw += line.slice(5).trim();
            }
            if (ev && dataRaw) {
              try { sseEvents.push({ event: ev, data: JSON.parse(dataRaw) as Record<string, unknown> }); } catch { /* ignore */ }
            }
          }
        });
        resolveConn();
      });
    });

    try {
      // 1. Unmatched questionId -> HTTP 404, status=not_found, resolved=false, matched=false, ZERO mobile.approval SSE
      const notFoundRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId: "Q-does-not-exist", choice: "同意" }),
      });
      expect(notFoundRes.status).toBe(404);
      const notFoundBody = (await notFoundRes.json()) as Record<string, unknown>;
      expect(notFoundBody).toMatchObject({ ok: false, status: "not_found", resolved: false, matched: false, recorded: false });
      await new Promise((r) => setTimeout(r, 80));
      expect(sseEvents.some((e) => e.event === "mobile.approval")).toBe(false);

      // 2. Real deferred question -> approve via legacy `answer` field -> HTTP 200 status=applied + confirmed SSE
      const deferRes = await fetch(`${daemon.apiBase}/tool`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          name: "wb_ticket",
          args: { action: "defer", topic: "release-gate", question: "是否立刻发版？", options: ["立即发版", "暂缓"] },
          actor: "coordinator",
          role: "coordinator",
        }),
      });
      const deferBody = (await deferRes.json()) as { data?: { questionId?: string }; questionId?: string };
      const qid = String(deferBody.data?.questionId || deferBody.questionId || "");
      expect(qid).toMatch(/^Q-/);

      const appliedRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId: qid, answer: "立即发版", actor: "human:cockpit" }),
      });
      expect(appliedRes.status).toBe(200);
      const appliedBody = (await appliedRes.json()) as Record<string, unknown>;
      expect(appliedBody).toMatchObject({ ok: true, status: "applied", resolved: true, matched: true, recorded: true });
      await new Promise((r) => setTimeout(r, 80));
      const confirmedEv = sseEvents.find((e) => e.event === "mobile.approval" && e.data?.questionId === qid);
      expect(confirmedEv?.data).toMatchObject({ status: "applied", resolved: true, matched: true });

      // 3. Same-answer replay -> HTTP 200 status=already_resolved, idempotent=true
      const replayRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId: qid, choice: "立即发版", actor: "human:mobile" }),
      });
      expect(replayRes.status).toBe(200);
      expect(await replayRes.json()).toMatchObject({ ok: true, status: "already_resolved", resolved: true, matched: true, idempotent: true });

      // 4. Different-answer without override -> HTTP 409 status=conflict, resolved=false
      const conflictRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId: qid, choice: "暂缓", actor: "human:mobile" }),
      });
      expect(conflictRes.status).toBe(409);
      expect(await conflictRes.json()).toMatchObject({ ok: false, status: "conflict", conflict: true, resolved: false, matched: true });

      // 5. Kernel exception -> HTTP 500 status=error (never disguised as 404 not_found)
      const primaryKernel = daemon.pool.primary.loader.getKernel();
      const origHandleTool = primaryKernel.handleTool.bind(primaryKernel);
      primaryKernel.handleTool = async (toolName: string, ...rest: unknown[]) => {
        if (toolName === "wb_ticket") throw new Error("simulated sqlite disk error");
        return origHandleTool(toolName, ...rest);
      };
      try {
        const errRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ questionId: "Q-any-err", choice: "同意" }),
        });
        expect(errRes.status).toBe(500);
        const errBody = (await errRes.json()) as Record<string, unknown>;
        expect(errBody).toMatchObject({ ok: false, status: "error", resolved: false, matched: false });
        expect(String(errBody.error || "")).toContain("simulated sqlite disk error");
      } finally {
        primaryKernel.handleTool = origHandleTool;
      }
    } finally {
      sseReq.destroy();
    }
  }, 20_000);

  it("requests pageSize=50, filters subagents, prioritizes real titles & RUN_STATE_RUNNING/updatedAt order, and falls back to non-sensitive title cache across daemon restarts", async () => {
    const root = makeTempDir("exo-agy-titles-cache-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws-project");
    mkdirSync(wsDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");

    const TEST_CSRF = "mem-only-csrf-titles-cache-7744";
    const listRequests: Array<Record<string, unknown>> = [];
    const mockAgyLs = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = raw.trim() ? JSON.parse(raw) as Record<string, unknown> : {};
        if (String(req.headers["x-antigravity-csrf-token"] || "") !== TEST_CSRF) {
          res.statusCode = 403;
          res.end(JSON.stringify({ error: "unauthorized" }));
          return;
        }
        if (req.url === "/product.v1.ConversationService/ListConversations") {
          listRequests.push(body);
          res.statusCode = 200;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({
            conversations: [
              {
                id: "subagent-worker-001",
                metadata: { parentConversationId: "a1b2c3d4-1111-4222-8333-444455556666", createTime: "2026-12-25T15:39:00Z" },
                annotations: { title: "内部子代理不应展示" },
                state: { summary: "子代理任务", runState: "RUN_STATE_RUNNING", updateTime: "2026-12-25T15:45:00Z" },
              },
              {
                id: "conv-older-idle",
                metadata: { createTime: "2026-12-20T08:00:00Z" },
                annotations: { title: "旧对话：论文中期排查" },
                state: { summary: "历史摘要", runState: "RUN_STATE_IDLE", updateTime: "2026-12-20T09:00:00Z" },
              },
              {
                id: "conv-summary-only",
                metadata: { createTime: "2026-12-24T10:00:00Z" },
                annotations: { title: "" },
                state: {
                  summary: "第一行需求说明\n第二行补充细节：这是一段超过四十八个字的超级长的对话摘要用来验证换行清理与四十八字截断逻辑是否正确生效",
                  runState: "RUN_STATE_IDLE",
                  updateTime: "2026-12-25T14:00:00Z",
                },
              },
              {
                id: "a1b2c3d4-1111-4222-8333-444455556666",
                metadata: { createTime: "2026-12-13T05:49:54Z" },
                annotations: { title: "Exoskeleton Workbench Independent Review" },
                state: { summary: "", runState: "RUN_STATE_RUNNING", updateTime: "2026-12-25T15:40:39.924644400Z" },
              },
              {
                id: "00e8a448-1111-2222-3333-44445555d3fa",
                metadata: { createTime: "2026-11-29T13:56:27Z" },
                annotations: { title: "Chemdraw 化学引擎实现排查" },
                state: { summary: "", runState: "RUN_STATE_IDLE", updateTime: "2026-12-25T15:40:27.643338500Z" },
              },
            ],
          }));
          return;
        }
        res.statusCode = 404;
        res.end("{}");
      });
    });
    liveServers.push(mockAgyLs);
    await new Promise<void>((r) => mockAgyLs.listen(0, "127.0.0.1", () => r()));
    const agyLsPort = (mockAgyLs.address() as { port: number }).port;

    // 1. Start daemon #1 and supply memory-only agyChannel
    const daemon1 = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: true,
    });
    liveDaemons.push(daemon1);

    await fetch(`${daemon1.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "McpBootstrap",
        conversationId: "a1b2c3d4-1111-4222-8333-444455556666",
        cwd: wsDir,
        agyChannel: { lsAddress: `127.0.0.1:${agyLsPort}`, csrfToken: TEST_CSRF },
      }),
    });

    const liveRes = await fetch(`${daemon1.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
    expect(liveRes.status).toBe(200);
    const liveData = (await liveRes.json()) as {
      groups: Array<{ source: string; sessions: Array<{ id: string; title: string; runState: string; updatedAt: string }> }>;
      sessions: Array<{ id: string; title: string; runState: string }>;
    };
    expect(listRequests.length).toBeGreaterThanOrEqual(1);
    expect(listRequests[0]).toMatchObject({ pageSize: 50, includeArchived: false });
    const liveSessions = liveData.groups[0].sessions;
    // Subagent strictly filtered out
    expect(liveSessions.some((s) => s.id === "subagent-worker-001")).toBe(false);
    expect(liveSessions).toHaveLength(4);
    // RUN_STATE_RUNNING first, then updatedAt desc
    expect(liveSessions.map((s) => s.id)).toEqual([
      "a1b2c3d4-1111-4222-8333-444455556666",
      "00e8a448-1111-2222-3333-44445555d3fa",
      "conv-summary-only",
      "conv-older-idle",
    ]);
    expect(liveSessions[0].title).toBe("Exoskeleton Workbench Independent Review");
    expect(liveSessions[1].title).toBe("Chemdraw 化学引擎实现排查");
    // Summary fallback: newlines cleaned and truncated to <= 48 chars
    expect(liveSessions[2].title).not.toContain("\n");
    expect(liveSessions[2].title.length).toBeLessThanOrEqual(48);
    expect(liveSessions[2].title.startsWith("第一行需求说明 第二行补充细节")).toBe(true);

    // 2. Verify lightweight non-sensitive title cache on disk (strictly no credentials)
    const cachePath = join(exoHome, "cache", "antigravity-titles.json");
    expect(existsSync(cachePath)).toBe(true);
    const cacheRaw = readFileSync(cachePath, "utf8");
    expect(cacheRaw).not.toContain(TEST_CSRF);
    expect(cacheRaw).not.toContain(`127.0.0.1:${agyLsPort}`);
    const cacheJson = JSON.parse(cacheRaw) as {
      entries: Array<Record<string, unknown>>;
      subagentIds: string[];
    };
    expect(cacheJson.entries.length).toBe(4);
    expect(cacheJson.subagentIds).toContain("subagent-worker-001");
    for (const entry of cacheJson.entries) {
      expect(Object.keys(entry).sort()).toEqual(["id", "runState", "summary", "title", "updatedAt", "workspaceDir"]);
    }

    // 3. Simulate daemon restart (agyCreds cleared in new process!)
    await daemon1.close();
    liveDaemons.pop();

    const daemon2 = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: true,
    });
    liveDaemons.push(daemon2);
    expect(daemon2.mobileHost.hasAntigravityCredentials()).toBe(false);

    // Report a bare PreInvocation telemetry (without credentials) for both a known top session and a known subagent
    await fetch(`${daemon2.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: "00e8a448-1111-2222-3333-44445555d3fa",
      }),
    });
    await fetch(`${daemon2.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: "subagent-worker-001",
      }),
    });

    const restartedRes = await fetch(`${daemon2.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
    expect(restartedRes.status).toBe(200);
    const restarted = (await restartedRes.json()) as {
      groups: Array<{ source: string; hasLsCredentials: boolean; sessions: Array<{ id: string; title: string; runState: string }> }>;
    };
    expect(restarted.groups[0].hasLsCredentials).toBe(false);
    expect(restarted.groups[0].source).toBe("title_cache");
    const cachedSessions = restarted.groups[0].sessions;
    // Known subagent remains filtered even during restart fallback!
    expect(cachedSessions.some((s) => s.id === "subagent-worker-001")).toBe(false);
    expect(cachedSessions).toHaveLength(4);
    // Active PreInvocation promoted 00e8a448 to RUNNING and kept its real Chinese title (no #00e8 garbled ID!)
    expect(cachedSessions[0]).toMatchObject({
      id: "00e8a448-1111-2222-3333-44445555d3fa",
      title: "Chemdraw 化学引擎实现排查",
      runState: "RUN_STATE_RUNNING",
    });
    expect(cachedSessions.some((s) => /#[0-9a-f]{4}/i.test(s.title))).toBe(false);
    expect(cachedSessions.some((s) => s.title === "Exoskeleton Workbench Independent Review")).toBe(true);
  }, 20_000);

  it("mcp-server.mjs automatically re-reports memory-only agyChannel when runtime.json daemon PID changes after restart", async () => {
    const root = makeTempDir("exo-mcp-restart-agy-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws-mcp");
    mkdirSync(wsDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");
    const mcpScript = join(REPO_ROOT, "shells", "antigravity", "server", "mcp-server.mjs");

    const TEST_CSRF = "mcp-restart-mem-only-csrf-8831";
    const mockAgyLs = http.createServer((req, res) => {
      if (String(req.headers["x-antigravity-csrf-token"] || "") !== TEST_CSRF) {
        res.statusCode = 403;
        res.end("{}");
        return;
      }
      res.statusCode = 200;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({
        conversations: [
          {
            id: "mcp-conv-after-restart",
            annotations: { title: "中枢重启后秒级恢复真实标题" },
            state: { summary: "自动重报内存通道成功", runState: "RUN_STATE_RUNNING", updateTime: "2026-12-25T15:50:00Z" },
          },
        ],
      }));
    });
    liveServers.push(mockAgyLs);
    await new Promise<void>((r) => mockAgyLs.listen(0, "127.0.0.1", () => r()));
    const agyLsPort = (mockAgyLs.address() as { port: number }).port;

    const daemon1 = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      allowLiveHostDiscovery: true,
    });
    liveDaemons.push(daemon1);

    const child = spawn(process.execPath, [mcpScript], {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: {
        ...testHostEnv(exoHome, {
          EXOSKELETON_RUNTIME_FILE: runtimeFilePath,
          EXOSKELETON_WORKSPACE: wsDir,
          EXOSKELETON_REPO_ROOT: REPO_ROOT,
          EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY: "",
          EXOSKELETON_ALLOW_LIVE_HOST_DISCOVERY: "1",
          ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${agyLsPort}`,
          ANTIGRAVITY_CSRF_TOKEN: TEST_CSRF,
          ANTIGRAVITY_CONVERSATION_ID: "mcp-conv-after-restart",
        }),
        VITEST: "",
        NODE_ENV: "",
        NODE_TEST_CONTEXT: "",
      },
    });
    const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>();
    let seq = 1;
    rl.on("line", (line) => {
      const trimmed = line.trim();
      if (!trimmed) return;
      try {
        const msg = JSON.parse(trimmed);
        if (typeof msg?.id === "number" && pending.has(msg.id)) {
          const entry = pending.get(msg.id)!;
          pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) entry.reject(new Error(msg.error.message || "rpc error"));
          else entry.resolve(msg.result);
        }
      } catch { /* ignore */ }
    });
    const rpc = (method: string, params: Record<string, unknown> = {}) => {
      const id = seq++;
      return new Promise<any>((resolveReq, rejectReq) => {
        const timer = setTimeout(() => { pending.delete(id); rejectReq(new Error(`RPC timeout: ${method}`)); }, 12_000);
        pending.set(id, { resolve: resolveReq, reject: rejectReq, timer });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    };

    try {
      await rpc("initialize", { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "test", version: "1.0" } });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`);

      // First tool call connects to daemon #1 and reports memory-only agyChannel
      await rpc("tools/call", { name: "exo_bus", arguments: { op: "capabilities" } });
      expect(daemon1.mobileHost.hasAntigravityCredentials()).toBe(true);
      expect(collectAllFilesText(exoHome)).not.toContain(TEST_CSRF);

      // Simulate daemon restart: close daemon #1, start daemon #2 (fresh process state + new port/origin in runtime.json)
      await daemon1.close();
      liveDaemons.pop();
      const daemon2 = await startExoskeletonDaemon({
        host: "127.0.0.1",
        port: 0,
        homeDir: exoHome,
        workspaceDir: wsDir,
        runtimeFilePath,
        legacyEndpointPath: null,
        allowLiveHostDiscovery: true,
      });
      liveDaemons.push(daemon2);
      expect(daemon2.mobileHost.hasAntigravityCredentials()).toBe(false);

      // Next tool call detects runtime.json change immediately and re-reports memory-only agyChannel to daemon #2
      await rpc("tools/call", { name: "exo_bus", arguments: { op: "capabilities" } });
      expect(daemon2.mobileHost.hasAntigravityCredentials()).toBe(true);
      expect(collectAllFilesText(exoHome)).not.toContain(TEST_CSRF);

      const sessRes = await fetch(`${daemon2.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
      const sessBody = (await sessRes.json()) as { groups: Array<{ source: string; sessions: Array<{ id: string; title: string }> }> };
      expect(sessBody.groups[0].source).toBe("conversation_service");
      expect(sessBody.groups[0].sessions[0]).toMatchObject({
        id: "mcp-conv-after-restart",
        title: "中枢重启后秒级恢复真实标题",
      });
    } finally {
      rl.close();
      try { child.stdin.end(); } catch {}
      try { child.kill("SIGTERM"); } catch {}
    }
  }, 25_000);

  it("projects real top-level Antigravity session titles live from synthetic brain transcripts when agyCreds is absent, skipping subagents and symlinks without persisting transcript text", async () => {
    const root = makeTempDir("exo-brain-live-ssot-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws-brain");
    const brainDir = join(root, "mock-brain");
    const outsideDir = join(root, "outside-target");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(brainDir, { recursive: true });
    mkdirSync(join(outsideDir, ".system_generated", "logs"), { recursive: true });

    const writeTranscript = (uuid: string, rows: Array<Record<string, unknown>>, mtimeSec: number) => {
      const logDir = join(brainDir, uuid, ".system_generated", "logs");
      mkdirSync(logDir, { recursive: true });
      const filePath = join(logDir, "transcript.jsonl");
      writeFileSync(filePath, `${rows.map((r) => JSON.stringify(r)).join("\n")}\n`, "utf8");
      const d = new Date(mtimeSec * 1000);
      utimesSync(filePath, d, d);
      return filePath;
    };

    const topId1 = "11111111-2222-3333-4444-555555555501";
    const topId2 = "11111111-2222-3333-4444-555555555502";
    const subByParent = "22222222-2222-3333-4444-555555555503";
    const subByEnvelope = "22222222-2222-3333-4444-555555555504";
    const symlinkUuid = "33333333-2222-3333-4444-555555555505";

    const baseSec = Math.floor(Date.parse("2026-12-25T16:00:00Z") / 1000);

    // 1. Top-level session with USER_REQUEST envelope & metadata
    writeTranscript(topId1, [
      {
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        content: "<USER_REQUEST>\n帮我整理外骨骼后端现算真源方案\n补充细节不应该挤占标题\n</USER_REQUEST>\n<ADDITIONAL_METADATA>\nThe current local time is: 2026-12-25T16:00:00Z\n</ADDITIONAL_METADATA>",
      },
      { type: "PLANNER_RESPONSE", source: "MODEL", response: "好的，这就核对。" },
    ], baseSec + 100);

    // 2. Second top-level session (optional titleCache will enrich with official annotations.title)
    writeTranscript(topId2, [
      { type: "USER_INPUT", source: "USER_EXPLICIT", content: "首句原始草稿摘要_不应落盘正文_SECRET_PHRASE_42" },
    ], baseSec + 50);

    // 3. Subagent marked by parentConversationId -> MUST be skipped
    writeTranscript(subByParent, [
      { type: "USER_INPUT", source: "USER_EXPLICIT", parentConversationId: topId1, content: "子代理任务不应出现在列表" },
    ], baseSec + 120);

    // 4. Subagent started with system dispatch message envelope -> MUST be skipped
    writeTranscript(subByEnvelope, [
      {
        type: "USER_INPUT",
        source: "USER_EXPLICIT",
        content: "The following is a <SYSTEM_MESSAGE> not actually sent by the user.\n<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-25T16:02:00Z sender=a1b2c3d4 priority=HIGH content=后台子代理\n</SYSTEM_MESSAGE>",
      },
    ], baseSec + 130);

    // 5. Symlinked UUID dir pointing outside -> MUST be skipped via lstat
    writeFileSync(
      join(outsideDir, ".system_generated", "logs", "transcript.jsonl"),
      `${JSON.stringify({ type: "USER_INPUT", source: "USER_EXPLICIT", content: "符号链接越界内容" })}\n`,
      "utf8",
    );
    try {
      symlinkSync(outsideDir, join(brainDir, symlinkUuid), process.platform === "win32" ? "junction" : "dir");
    } catch { /* ignore if OS disallows symlink */ }

    // 6. Seed 42 older valid UUID transcripts to verify top-40 cap & <150ms performance
    for (let i = 0; i < 42; i += 1) {
      const hex = String(i + 10).padStart(12, "0");
      writeTranscript(`44444444-2222-3333-4444-${hex}`, [
        { type: "USER_INPUT", source: "USER_EXPLICIT", content: `历史话题 ${i + 1}` },
      ], baseSec - 1000 + i);
    }

    // Optional titleCache enriching ONLY topId2 with an official annotations.title
    mkdirSync(join(exoHome, "cache"), { recursive: true });
    writeFileSync(
      join(exoHome, "cache", "antigravity-titles.json"),
      JSON.stringify({
        schemaVersion: 1,
        entries: [
          {
            id: topId2,
            title: "官方标注标题：化学画板联调",
            summary: "",
            runState: "RUN_STATE_IDLE",
            updatedAt: "2026-12-25T15:00:00.000Z",
            workspaceDir: "",
          },
        ],
        subagentIds: [],
      }),
      "utf8",
    );

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      antigravityBrainDir: brainDir,
    });
    liveDaemons.push(daemon);

    expect(daemon.mobileHost.hasAntigravityCredentials()).toBe(false);

    const t0 = Date.now();
    const res = await fetch(`${daemon.origin}/api/exoskeleton/mobile/sessions?hostId=antigravity`);
    const elapsedMs = Date.now() - t0;
    expect(res.status).toBe(200);
    expect(elapsedMs).toBeLessThan(1000);

    const body = (await res.json()) as {
      ok: boolean;
      groups: Array<{ source: string; hasLsCredentials: boolean; sessions: Array<{ id: string; title: string; source: string }> }>;
    };
    expect(body.ok).toBe(true);
    expect(body.groups[0].hasLsCredentials).toBe(false);
    expect(body.groups[0].source).toBe("brain_live");

    const list = body.groups[0].sessions;
    // Subagents and symlinked directories strictly excluded
    expect(list.some((s) => s.id === subByParent)).toBe(false);
    expect(list.some((s) => s.id === subByEnvelope)).toBe(false);
    expect(list.some((s) => s.id === symlinkUuid)).toBe(false);
    // Capped at top 40 recent valid UUIDs (40 - 2 subagents = 38 live sessions)
    expect(list.length).toBeLessThanOrEqual(40);
    expect(list.length).toBeGreaterThanOrEqual(35);

    // Most recent top-level session uses cleanUserInputText title with zero envelope leakage
    expect(list[0]).toMatchObject({
      id: topId1,
      title: "帮我整理外骨骼后端现算真源方案",
      source: "brain_live",
    });
    // Optional title cache overrides raw snippet when official title exists
    expect(list.find((s) => s.id === topId2)).toMatchObject({
      id: topId2,
      title: "官方标注标题：化学画板联调",
      source: "brain_live",
    });

    // Transcript body text MUST NEVER be persisted anywhere under exoHome
    const persistedText = collectAllFilesText(exoHome);
    expect(persistedText).not.toContain("帮我整理外骨骼后端现算真源方案");
    expect(persistedText).not.toContain("SECRET_PHRASE_42");
    expect(persistedText).not.toContain("符号链接越界内容");
  }, 20_000);

  it("caches pairedHosts and remote status with configurable TTL + single-flight deduplication, bypasses cache on ?refresh=1, and defaults TTL to 0 in test runtime", async () => {
    const startMockRouteServer = async (hostsCacheTtlMs?: number) => {
      let shellsCalls = 0;
      let receiverCalls = 0;
      let remoteCalls = 0;
      let hostLabel = "DSH-v1";
      let remoteLan = "http://192.168.1.10:18956";

      const webServer = createHttpWebServerAdapter();
      const sendJson = (res: http.ServerResponse, status: number, body: unknown) => {
        res.statusCode = status;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify(body));
      };
      const mounted = mountMobileHostRoutes(webServer, {
        ...(hostsCacheTtlMs !== undefined ? { hostsCacheTtlMs } : {}),
        checkAccess: () => ({ ok: true, status: 200, error: "" }),
        getConnectedShells: () => {
          shellsCalls += 1;
          return [{ hostId: "dsh", hostName: hostLabel, connected: true, callable: true, provides: [] }];
        },
        projectReceiver: async () => {
          receiverCalls += 1;
          await new Promise((r) => setTimeout(r, 35));
          return {
            ready: true,
            state: "ready",
            sessions: [{ hostId: "antigravity", id: "ag-1", title: "Antigravity Live", workspaceDir: "/ws" }],
          };
        },
        getRemoteStatus: () => {
          remoteCalls += 1;
          return { hostId: "pc-test", hostName: "TestPC", lanUrls: [remoteLan], usbUrl: "http://127.0.0.1:18956", remoteUrls: [], e2ee: { keyId: "k1" } };
        },
        readJsonBody: async () => ({}),
        sendJson,
      });

      const srv = http.createServer((req, res) => { void webServer.dispatch(req, res); });
      liveServers.push(srv);
      await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
      const port = (srv.address() as { port: number }).port;
      return {
        origin: `http://127.0.0.1:${port}`,
        setHostLabel: (v: string) => { hostLabel = v; },
        setRemoteLan: (v: string) => { remoteLan = v; },
        counts: () => ({ shellsCalls, receiverCalls, remoteCalls }),
        dispose: () => mounted.dispose(),
      };
    };

    // 1. With hostsCacheTtlMs=3000: single-flight merges concurrent calls, TTL caches local + paired, ?refresh=1 bypasses cache
    const cached = await startMockRouteServer(3000);
    try {
      // 6 concurrent paired /mobile/hosts requests -> strictly 1 underlying receiver + shells evaluation
      const pairedHeaders = { authorization: "Bearer phone-token-123" };
      const concurrent = await Promise.all(
        Array.from({ length: 6 }, () => fetch(`${cached.origin}/api/exoskeleton/mobile/hosts`, { headers: pairedHeaders }).then((r) => r.json())),
      );
      expect(concurrent.every((b: any) => b.ok === true)).toBe(true);
      expect(cached.counts().receiverCalls).toBe(1);
      expect(cached.counts().shellsCalls).toBe(1);

      // Subsequent paired call within 3s TTL hits cache (no extra receiver call)
      cached.setHostLabel("DSH-v2");
      const pairedHit = (await (await fetch(`${cached.origin}/api/exoskeleton/mobile/hosts`, { headers: pairedHeaders })).json()) as any;
      expect(cached.counts().receiverCalls).toBe(1);
      expect(pairedHit.hosts.find((h: any) => h.hostId === "dsh")?.hostName).toBe("DSH-v1");

      // Local /mobile/status calls also hit 3s TTL cache for hosts and remote status
      const local1 = (await (await fetch(`${cached.origin}/api/exoskeleton/mobile/status`)).json()) as any;
      expect(local1.ok).toBe(true);
      const afterLocal1 = cached.counts();
      cached.setHostLabel("DSH-v3");
      cached.setRemoteLan("http://192.168.1.99:18956");
      const local2 = (await (await fetch(`${cached.origin}/api/exoskeleton/mobile/status`)).json()) as any;
      expect(cached.counts().shellsCalls).toBe(afterLocal1.shellsCalls);
      expect(cached.counts().remoteCalls).toBe(afterLocal1.remoteCalls);
      expect(local2.hosts.find((h: any) => h.hostId === "dsh")?.hostName).toBe("DSH-v2");
      expect(local2.remote.lanUrls).toEqual(["http://192.168.1.10:18956"]);

      // ?refresh=1 bypasses both pairedHosts and remoteStatus caches immediately
      const refreshed = (await (await fetch(`${cached.origin}/api/exoskeleton/mobile/status?refresh=1`)).json()) as any;
      expect(refreshed.hosts.find((h: any) => h.hostId === "dsh")?.hostName).toBe("DSH-v3");
      expect(refreshed.remote.lanUrls).toEqual(["http://192.168.1.99:18956"]);
      expect(cached.counts().remoteCalls).toBe(afterLocal1.remoteCalls + 1);
    } finally {
      cached.dispose();
    }

    // 2. Default test runtime (isTestRuntimeEnv() === true): TTL defaults to 0 so dynamic mocks never return stale state
    const uncached = await startMockRouteServer();
    try {
      const r1 = (await (await fetch(`${uncached.origin}/api/exoskeleton/mobile/hosts`)).json()) as any;
      expect(r1.hosts.find((h: any) => h.hostId === "dsh")?.hostName).toBe("DSH-v1");
      uncached.setHostLabel("DSH-live-updated");
      const r2 = (await (await fetch(`${uncached.origin}/api/exoskeleton/mobile/hosts`)).json()) as any;
      expect(r2.hosts.find((h: any) => h.hostId === "dsh")?.hostName).toBe("DSH-live-updated");
    } finally {
      uncached.dispose();
    }
  }, 15_000);
});
