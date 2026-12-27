import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildHandoffPack,
  classifyPushCandidate,
  isResolutionEvent,
  mountHandoffPackRoutes,
  redactSensitiveText,
} from "./handoff-pack.mjs";
import { createHttpWebServerAdapter } from "./server.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGit(args: string[], cwd: string) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function startHttpServer(handler: http.RequestListener) {
  const server = http.createServer(handler);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address() as { port: number };
  cleanups.push(
    () =>
      new Promise<void>((resolveClose) => {
        try {
          (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
          server.close(() => resolveClose());
        } catch {
          resolveClose();
        }
      }),
  );
  return { server, port: addr.port, origin: `http://127.0.0.1:${addr.port}` };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()!();
    } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    try {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
});

describe("External-AI Handoff Pack & High-Signal Classifier (daemon/handoff-pack.mjs)", () => {
  it("redacts API keys, Bearer/JWT tokens, passwords, private keys, and URL credentials without leaking originals", () => {
    const fakeKey = "sk-proj-AbCdEf1234567890XyZ987654";
    const fakeGh = "ghp_1234567890abcdefABCDEF123456";
    const fakeJwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1c2VyMTIzIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6y";
    const fakePem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEpAIBAAKCAQEAsecretline\n-----END RSA PRIVATE KEY-----";
    const input = [
      `OPENAI_API_KEY=${fakeKey}`,
      `Authorization: Bearer super_secret_bearer_token_999`,
      `github_token: "${fakeGh}"`,
      `jwt=${fakeJwt}`,
      `password = "MyS3cretP@ss!"`,
      `db = postgres://admin:TopSecretDb99@10.0.0.5:5432/prod`,
      fakePem,
      `path: C:\\Users\\alice\\project\\src\\app.ts`,
    ].join("\n");

    const res = redactSensitiveText(input, { sanitizeUserPaths: true });
    expect(res.redactedCount).toBeGreaterThanOrEqual(6);
    expect(res.text).not.toContain(fakeKey);
    expect(res.text).not.toContain(fakeGh);
    expect(res.text).not.toContain(fakeJwt);
    expect(res.text).not.toContain("super_secret_bearer_token_999");
    expect(res.text).not.toContain("MyS3cretP@ss!");
    expect(res.text).not.toContain("TopSecretDb99");
    expect(res.text).not.toContain("MIIEpAIBAAKCAQEAsecretline");
    expect(res.text).not.toContain("C:\\Users\\alice\\");
    expect(res.text).toContain("[REDACTED_PRIVATE_KEY]");
    expect(res.text).toContain("[REDACTED_KEY]");
    expect(res.text).toContain("[REDACTED_TOKEN]");
    expect(res.text).toContain("[REDACTED_JWT]");
    expect(res.text).toContain("postgres://[REDACTED_CRED]@10.0.0.5:5432/prod");
    expect(res.text).toContain("C:\\Users\\<user>\\");
  });

  it("collects real git changes, bounds oversized diffs, skips lockfiles, and bundles blueprint/verification/blockers", () => {
    const repoDir = makeTempDir("exo-handoff-git-");
    runGit(["init"], repoDir);
    runGit(["config", "user.email", "dev@example.com"], repoDir);
    runGit(["config", "user.name", "Exo Dev"], repoDir);

    mkdirSync(join(repoDir, "src"), { recursive: true });
    writeFileSync(join(repoDir, "src", "engine.js"), "export function calc(x) {\n  return x + 1;\n}\n", "utf8");
    writeFileSync(join(repoDir, "package-lock.json"), "{\"lockfileVersion\":3}\n", "utf8");
    runGit(["add", "."], repoDir);
    runGit(["commit", "-m", "init engine"], repoDir);

    // Modify code file with a large diff + secret line, plus lockfile noise
    const bigLines = ["export function calc(x) {", '  const apiKey = "sk-live-secret1234567890abcdef";'];
    for (let i = 0; i < 600; i += 1) {
      bigLines.push(`  const step_${i} = x + ${i};`);
    }
    bigLines.push("  return x + 2;", "}");
    writeFileSync(join(repoDir, "src", "engine.js"), bigLines.join("\n") + "\n", "utf8");
    writeFileSync(join(repoDir, "package-lock.json"), "{\"lockfileVersion\":3,\"noise\":true}\n", "utf8");
    writeFileSync(join(repoDir, "src", "new-helper.js"), "export const helper = true;\n", "utf8");

    const pack = buildHandoffPack({
      workspaceDir: repoDir,
      projectName: "demo-engine",
      maxDiffLines: 45,
      maxCopyChars: 5000,
      focusHint: "核查 calc 边界条件",
      stateSnapshot: {
        blueprint: {
          title: "核心引擎重构",
          overview: "拆分调度与状态机",
          nodes: [
            { id: "n1", title: "状态机解耦", status: "done", updatedAt: "2026-12-23T08:00:00Z" },
            { id: "n2", title: "交接包导出", status: "in_progress", updatedAt: "2026-12-23T09:00:00Z" },
          ],
          scratchpad: [{ id: "d1", text: "待确认是否加缓存" }],
        },
        tickets: {
          columns: {
            done: [
              {
                ticketId: "T-10",
                title: "重构调度循环",
                deliveryVersion: "v2",
                lastVerification: {
                  verdict: "pass",
                  testedVersion: "v2",
                  reportSummary: "36/36 用例全部通过",
                  at: "2026-12-23T09:05:00Z",
                },
              },
            ],
            inProgress: [],
            inReview: [],
          },
        },
        questions: [
          {
            questionId: "Q-42",
            topic: "重试退避策略",
            question: "超时后采用指数退避还是固定 3 秒重试？",
            options: ["指数退避", "固定 3 秒"],
          },
        ],
      },
    });

    expect(pack.ok).toBe(true);
    expect(pack.git.isGitRepo).toBe(true);
    expect(pack.git.changedFilesCount).toBe(3);
    expect(pack.git.diffSource).toBe("working_tree");
    expect(pack.git.diffTruncated).toBe(true);
    expect(pack.git.diffSnippet).not.toContain("package-lock.json");
    expect(pack.git.diffSnippet).not.toContain("sk-live-secret1234567890abcdef");
    expect(pack.redactedCount).toBeGreaterThanOrEqual(1);
    expect(pack.copyText.length).toBeLessThanOrEqual(5000);
    expect(pack.copyText).toContain("# 改动交接包 · demo-engine");
    expect(pack.copyText).toContain("src/engine.js");
    expect(pack.copyText).toContain("核心引擎重构");
    expect(pack.copyText).toContain("36/36 用例全部通过");
    expect(pack.copyText).toContain("重试退避策略");
    expect(pack.copyText).not.toContain("sk-live-secret1234567890abcdef");
  });

  it("handles non-git workspace directories gracefully without throwing", () => {
    const plainDir = makeTempDir("exo-handoff-plain-");
    writeFileSync(join(plainDir, "notes.txt"), "hello", "utf8");
    const pack = buildHandoffPack({ workspaceDir: plainDir });
    expect(pack.ok).toBe(true);
    expect(pack.git.isGitRepo).toBe(false);
    expect(pack.copyText).toContain("非 Git 目录");
  });

  it("strictly enforces 99%-noise suppression and only passes blocking_decision and batch_handoff_ready", () => {
    // 1. High-signal blocking_decision cases (blockingCompute: true)
    const qRes = classifyPushCandidate({
      event: "question.opened",
      payload: {
        questionId: "q-101",
        projectName: "thesis",
        topic: "表格排版二选一",
        question: "第三章筛选表采用独立表还是合并主表？",
        options: ["独立表", "合并主表"],
        waitingSeconds: 195,
      },
    });
    expect(qRes.shouldPush).toBe(true);
    expect(qRes.category).toBe("blocking_decision");
    expect(qRes.blockingCompute).toBe(true);
    expect(qRes.card?.statusLine).toContain("3 分钟");
    expect(qRes.card?.summaryLines.length).toBeLessThanOrEqual(2);

    const conflictRes = classifyPushCandidate({
      event: "review.compared",
      payload: {
        compareId: "cmp-9",
        projectName: "dsh-workbench-v2",
        topic: "协议字段兼容",
        needsHumanDecision: true,
        conflicts: [{ field: "timeout", summary: "模型 A 主张 25s，模型 B 主张 10s" }],
      },
    });
    expect(conflictRes.shouldPush).toBe(true);
    expect(conflictRes.category).toBe("blocking_decision");
    expect(conflictRes.blockingCompute).toBe(true);

    // 2. High-signal batch_handoff_ready case (blockingCompute: false)
    const handoffRes = classifyPushCandidate({
      event: "task.handoff_ready",
      payload: {
        handoffId: "HF-1",
        projectName: "dsh-workbench-v2",
        title: "浮岛与交接包完成",
        summaryLines: ["改动 5 个文件，零侵入现有侧边条", "Vitest 与桌面冒烟全部通过", "多出的第三行会被裁掉"],
        changedFilesCount: 5,
        testSummary: "36/36 过关",
      },
    });
    expect(handoffRes.shouldPush).toBe(true);
    expect(handoffRes.category).toBe("batch_handoff_ready");
    expect(handoffRes.blockingCompute).toBe(false);
    expect(handoffRes.card?.summaryLines).toHaveLength(2);
    expect(handoffRes.card?.statusLine).toBe("已完成 · 36/36 过关");

    // 3. All routine noise MUST be dropped
    const noisyEvents = [
      { event: "heartbeat", payload: { ok: true } },
      { event: "task.progress", payload: { step: "3/10" } },
      { event: "ticket.started", payload: { ticketId: "T-1" } },
      { event: "ticket.completed", payload: { ticketId: "T-1", autoContinued: true } },
      { event: "verification.passed", payload: { verdict: "pass" } },
      { event: "preview.approved", payload: { label: "v2" } },
      { event: "review.compared", payload: { compareId: "cmp-ok", needsHumanDecision: false, conflicts: [] } },
      { event: "review.dispatched", payload: { reviewId: "rev-ok", needsHumanDecision: false } },
      { event: "surface.updated", payload: { taskGlass: {} } },
      { event: "question.opened", payload: { questionId: "q-snoozed", snoozed: true, topic: "t", question: "q" } },
    ];
    for (const ev of noisyEvents) {
      const r = classifyPushCandidate(ev);
      expect(r.shouldPush, `expected noise event to be dropped: ${JSON.stringify(ev)}`).toBe(false);
      expect(r.category).toBe("ignored");
    }

    // 4. Resolution events recognized cleanly & A1 guard against unmatched/conflicted approvals
    expect(isResolutionEvent({ event: "question.resolved", payload: { questionId: "q-101" } })).toMatchObject({
      resolved: true,
      ids: ["q:q-101", "q-101"],
    });
    expect(isResolutionEvent({
      event: "mobile.approval",
      payload: { questionId: "q-101", status: "applied", resolved: true, matched: true },
    })).toMatchObject({
      resolved: true,
      ids: ["q:q-101", "q-101"],
    });
    expect(isResolutionEvent({
      event: "mobile.approval",
      payload: { questionId: "q-101", status: "already_resolved", resolved: true, matched: true },
    })).toMatchObject({
      resolved: true,
      ids: ["q:q-101", "q-101"],
    });
    // A1 regression: unmatched / conflicted / errored / unconfirmed mobile.approval MUST NOT dismiss cards
    for (const badApproval of [
      { event: "mobile.approval", payload: { questionId: "review-q", matched: false, resolved: false, status: "not_found" } },
      { event: "mobile.approval", payload: { questionId: "review-q", matched: false } },
      { event: "mobile.approval", payload: { questionId: "review-q", conflict: true, resolved: false, status: "conflict" } },
      { event: "mobile.approval", payload: { questionId: "review-q", ok: false, resolved: false, status: "error" } },
      { event: "mobile.approval", payload: { questionId: "review-q" } },
      { event: "question.resolved", payload: { questionId: "review-q", resolved: false, conflict: true } },
    ]) {
      expect(isResolutionEvent(badApproval), `must reject unconfirmed resolution: ${JSON.stringify(badApproval)}`).toEqual({
        resolved: false,
        ids: [],
        kind: "",
      });
    }
    expect(isResolutionEvent({ event: "task.handoff_acked", payload: { handoffId: "HF-1" } })).toMatchObject({
      resolved: true,
      ids: ["hf:HF-1", "HF-1"],
    });
  });

  it("mounts HTTP routes for GET /pack, POST /emit-ready, GET /ready, and POST /ack-ready", async () => {
    const exoHome = makeTempDir("exo-handoff-home-");
    const wsDir = makeTempDir("exo-handoff-ws-");
    writeFileSync(join(wsDir, "README.md"), "# Test Project\n", "utf8");

    const emitted: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const webServer = createHttpWebServerAdapter();
    const api = mountHandoffPackRoutes(webServer, {
      exoHome,
      getActiveWorkspaceDir: () => wsDir,
      emitEvent: (name: string, payload: Record<string, unknown>) => emitted.push({ name, payload }),
    });
    cleanups.push(() => api.dispose());

    const srv = await startHttpServer((req, res) => void webServer.dispatch(req, res));

    // GET /api/exoskeleton/handoff/pack
    const packResp = await fetch(`${srv.origin}/api/exoskeleton/handoff/pack?workspaceDir=${encodeURIComponent(wsDir)}`);
    expect(packResp.status).toBe(200);
    const packJson = await packResp.json() as Record<string, unknown>;
    expect(packJson.ok).toBe(true);
    expect(typeof packJson.copyText).toBe("string");
    expect((packJson.copyText as string)).toContain("# 改动交接包");

    // POST /api/exoskeleton/handoff/emit-ready
    const emitResp = await fetch(`${srv.origin}/api/exoskeleton/handoff/emit-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectName: "dsh-workbench-v2",
        title: "批处理重构完工",
        summaryLines: [
          "修改 4 个模块并补齐边界单测",
          "已清洗 token=abcdef1234567890 后待交接外部 AI",
          "多余第三行自动丢弃",
        ],
        workspaceDir: wsDir,
        changedFilesCount: 4,
        testSummary: "24/24 过关",
      }),
    });
    expect(emitResp.status).toBe(200);
    const emitJson = await emitResp.json() as {
      ok: boolean;
      event: string;
      handoffId: string;
      payload: { summaryLines: string[]; changedFilesCount: number; testSummary: string };
      pushDecision: { shouldPush: boolean; category: string };
    };
    expect(emitJson.ok).toBe(true);
    expect(emitJson.event).toBe("task.handoff_ready");
    expect(emitJson.payload.summaryLines).toHaveLength(2);
    expect(emitJson.payload.summaryLines[1]).not.toContain("abcdef1234567890");
    expect(emitJson.pushDecision.shouldPush).toBe(true);
    expect(emitJson.pushDecision.category).toBe("batch_handoff_ready");
    expect(emitted.some((e) => e.name === "task.handoff_ready")).toBe(true);

    // GET /api/exoskeleton/handoff/ready lists unacked item
    const listResp = await fetch(`${srv.origin}/api/exoskeleton/handoff/ready`);
    expect(listResp.status).toBe(200);
    const listJson = await listResp.json() as { ok: boolean; count: number; items: Array<{ handoffId: string }> };
    expect(listJson.ok).toBe(true);
    expect(listJson.count).toBe(1);
    expect(listJson.items[0].handoffId).toBe(emitJson.handoffId);

    // POST /api/exoskeleton/handoff/ack-ready marks item acked & emits task.handoff_acked
    const ackResp = await fetch(`${srv.origin}/api/exoskeleton/handoff/ack-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffId: emitJson.handoffId }),
    });
    expect(ackResp.status).toBe(200);
    expect(emitted.some((e) => e.name === "task.handoff_acked")).toBe(true);

    const listAfter = await (await fetch(`${srv.origin}/api/exoskeleton/handoff/ready`)).json() as { count: number };
    expect(listAfter.count).toBe(0);

    // Validation & method guard
    const badMethod = await fetch(`${srv.origin}/api/exoskeleton/handoff/emit-ready`);
    expect(badMethod.status).toBe(405);
    const emptyBody = await fetch(`${srv.origin}/api/exoskeleton/handoff/emit-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(emptyBody.status).toBe(400);
  });
});
