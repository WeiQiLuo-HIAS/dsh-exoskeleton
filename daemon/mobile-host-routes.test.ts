import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createMobileApprovalRequest, listPendingMobileApprovals } from "../core/remote-approval.ts";
import { decryptE2eeEnvelope, encryptE2eeEnvelope } from "./remote-tunnel.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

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
      { cwd: join(REPO_ROOT, "shells", "antigravity"), timeout: 4000, windowsHide: true, env: { ...process.env, ...env } },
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

    // 3. Start isolated daemon
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      legacyEndpointPath: null,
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
    expect(queuedChat.hostId).toBe("antigravity");

    // 5. Run real exo-hook.mjs subprocess with ANTIGRAVITY_LS_ADDRESS + ANTIGRAVITY_CSRF_TOKEN
    await runHookProcess(
      "PreInvocation",
      { conversationId: "agy-conv-101", modelName: "gemini-pro", cwd: wsDir, invocationNum: 0, hookEventName: "PreInvocation" },
      {
        EXOSKELETON_HOME: exoHome,
        EXOSKELETON_RUNTIME_FILE: runtimeFilePath,
        ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${agyLsPort}`,
        ANTIGRAVITY_CSRF_TOKEN: TEST_CSRF,
      },
    );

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
    expect(agyChat.reply).toContain("已在 Antigravity 发起新任务");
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
    const missApr = (await missAprRes.json()) as { ok: boolean; matched: boolean; recorded: boolean };
    expect(missApr.ok).toBe(true);
    expect(missApr.matched).toBe(false);
    expect(missApr.recorded).toBe(true);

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

    const approveTicketRes = await fetch(`${daemon.origin}/api/exoskeleton/mobile/approve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: qid, choice: "内测通道", note: "先发内测" }),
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
    expect(stateAfter.timelineTail.some((ev) => ev.topic === "mobile-approval" && String(ev.summary || "").includes(qid))).toBe(true);

    const statusAfter = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/status`)).json()) as {
      questions: Array<{ questionId: string }>;
      recentlyResolvedApprovals: Array<{ questionId: string; choice: string; resolvedAt: string; resolvedBy: string }>;
    };
    expect(statusAfter.questions.some((q) => q.questionId === qid)).toBe(false);
    expect(statusAfter.recentlyResolvedApprovals.some((r) => r.questionId === qid && r.choice === "内测通道")).toBe(true);
    expect(statusAfter.recentlyResolvedApprovals.some((r) => r.questionId === globalApr.approvalId)).toBe(true);
  }, 20_000);
});
