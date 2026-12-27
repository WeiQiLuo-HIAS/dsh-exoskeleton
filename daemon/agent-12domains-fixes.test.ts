import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";
import { startExoskeletonDaemon } from "./server.mjs";
import { dispatchBlindReview, evaluateReviewCompare } from "./review-dispatch.mjs";
import { buildCompactAssetSummary } from "./harness-asset-card.mjs";
import { buildHandoffPack } from "./handoff-pack.mjs";
import { MCP_HTTP_TOOLS } from "./mcp-http-routes.mjs";
import { createWorkflowLoopOrgan } from "../organs/workflow-loop.mjs";
import { analyzeText } from "../shells/examples/academic-writing-kit/scripts/check-ai-slop.mjs";
import { createPreferenceStore } from "../cortex/preferences.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTemp(prefix = "exo-12dom-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

function runGit(args: string[], cwd: string): string {
  return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
}

async function mcpCall(origin: string, name: string, args: Record<string, unknown>, id = 1) {
  const res = await fetch(`${origin}/api/exoskeleton/mcp`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } }),
  });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { result: { isError?: boolean; content?: Array<{ text: string }>; structuredContent?: any } };
  return body.result;
}

async function bootIsolatedDaemon(wsDir: string, exoHome: string) {
  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    runtimeFilePath: join(exoHome, "runtime.json"),
    legacyEndpointPath: null,
    discoveryPort: null,
    isolated: true,
    disableHostProcessDiscovery: true,
    allowLiveHostDiscovery: false,
    findCloudflaredFn: () => null,
  });
  liveDaemons.push(daemon);
  return daemon;
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    try { await liveDaemons.pop()!.close(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Backend Agent 12-Domain Remediation Regression Suite (P0 + P1 + P2)", () => {
  it("P0-1: review_dispatch dryRun=true performs read-only preflight with zero outbound dispatch and detects sameModelMultiPass & ambiguousModel", async () => {
    let dispatchCalls = 0;
    let organCalls = 0;
    let compareCalls = 0;

    const mockDeps = {
      dispatchToHost: async () => { dispatchCalls++; return { ok: true }; },
      invokeOrgan: async () => { organCalls++; return { ok: true }; },
      recordReviewCompare: () => { compareCalls++; return { ok: true }; },
      listAllSessions: async () => ({
        ok: true,
        hosts: [
          {
            hostId: "dsh",
            online: true,
            callable: true,
            models: [
              { id: "deepseek-chat", provider: "deepseek" },
              { id: "deepseek-chat", provider: "siliconflow" },
            ],
          },
        ],
      }),
      getConnectedShells: () => [{ hostId: "dsh", callable: true }],
    };

    // Case A: 2 targets pointing to same model -> sameModelMultiPass=true, ambiguousModel on provider-less target
    const drySame = await dispatchBlindReview(
      {
        topic: "接口安全预检-同模型",
        prompt: "请审核这份设计稿的并发竞态风险",
        dryRun: true,
        targets: [
          { hostId: "dsh", model: "deepseek-chat" },
          { hostId: "dsh", model: "deepseek-chat", provider: "deepseek" },
        ],
      },
      mockDeps,
    );
    expect(drySame.ok).toBe(true);
    expect(drySame.dryRun).toBe(true);
    expect(drySame.dispatched).toBe(false);
    expect(drySame.sameModelMultiPass).toBe(true);
    expect(drySame.plannedTargets.length).toBe(2);
    expect(drySame.plannedTargets[0].ambiguousModel).toBe(true);
    expect(drySame.plannedTargets[1].ambiguousModel).toBeUndefined();
    expect(drySame.plannedTargets[1].status).toBe("ready");
    expect(drySame.warnings.some((w: string) => w.includes("sameModelMultiPass"))).toBe(true);
    expect(drySame.warnings.some((w: string) => w.includes("ambiguous_model"))).toBe(true);

    // Case B: offline host warning
    const dryOffline = await dispatchBlindReview(
      {
        topic: "离线目标预检",
        prompt: "核查离线宿主检测",
        dryRun: true,
        targets: [
          { hostId: "dsh", model: "deepseek-chat", provider: "deepseek" },
          { hostId: "offline-host", model: "gpt-5" },
        ],
      },
      mockDeps,
    );
    expect(dryOffline.ok).toBe(true);
    expect(dryOffline.dryRun).toBe(true);
    expect(dryOffline.dispatched).toBe(false);
    expect(dryOffline.sameModelMultiPass).toBe(false);
    expect(dryOffline.plannedTargets[1].online).toBe(false);
    expect(dryOffline.plannedTargets[1].status).toBe("offline");

    // Strict zero outbound calls guarantee across both dry runs
    expect(dispatchCalls).toBe(0);
    expect(organCalls).toBe(0);
    expect(compareCalls).toBe(0);

    // Schema check: exo_organ exposes dryRun and detailed targets item properties
    const exoOrganSchema = MCP_HTTP_TOOLS.find((t) => t.name === "exo_organ")!.inputSchema.properties as Record<string, any>;
    expect(exoOrganSchema.dryRun?.type).toBe("boolean");
    expect(exoOrganSchema.targets?.items?.properties).toMatchObject({
      hostId: { type: "string" },
      organId: { type: "string" },
      model: { type: "string" },
      provider: { type: "string" },
    });
  });

  it("P0-2: review_compare supports object & array previewBindings, preserves reviewer/hostId, drops duplicate opinions, and resolves via MCP", async () => {
    const objRes = evaluateReviewCompare({
      topic: "双方案对比-对象绑定",
      previewBindings: { A: "ver-a", B: "ver-b" },
      reviews: [
        { reviewer: "模型甲", hostId: "dsh", verdict: "approve", summary: "建议采用方案 A", model: "deepseek-r1" },
        { reviewer: "模型乙", hostId: "antigravity", verdict: "revise", summary: "建议补充方案 B 的边界保护", model: "gemini-2.5-pro" },
      ],
    });
    expect(objRes.ok).toBe(true);
    const objEval = objRes.compare;
    expect(objEval.hasSideBySidePreview).toBe(true);
    expect(objEval.reviews[0].reviewer).toBe("模型甲");
    expect(objEval.reviews[0].hostId).toBe("dsh");
    expect(objEval.reviews[0].previewVersionId).toBe("ver-a");
    expect(objEval.reviews[1].reviewer).toBe("模型乙");
    expect(objEval.reviews[1].hostId).toBe("antigravity");
    expect(objEval.reviews[1].previewVersionId).toBe("ver-b");
    expect((objEval as any).opinions).toBeUndefined();

    const arrRes = evaluateReviewCompare({
      topic: "双方案对比-数组绑定",
      previewBindings: [
        { label: "方案A", versionId: "v1" },
        { label: "方案B", versionId: "v2" },
      ],
      reviews: [
        { reviewer: "方案A", hostId: "codex", verdict: "approve", summary: "推荐 A" },
        { reviewer: "方案B", hostId: "dsh", verdict: "reject", summary: "反对 A" },
      ],
    });
    expect(arrRes.ok).toBe(true);
    expect(arrRes.compare.hasSideBySidePreview).toBe(true);
    expect(arrRes.compare.reviews.map((r: any) => r.previewVersionId)).toEqual(["v1", "v2"]);

    // End-to-end MCP review_compare + action="resolve"
    const root = makeTemp("exo-p02-");
    const ws = join(root, "ws");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });
    const daemon = await bootIsolatedDaemon(ws, home);

    const cmpRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "review_compare",
      workspaceDir: ws,
      topic: "MCP 盲审对比与直接定案",
      previewBindings: { A: "ver-1", B: "ver-2" },
      reviews: [
        { reviewer: "reviewer-alpha", hostId: "dsh", verdict: "approve", summary: "赞成版本 1" },
        { reviewer: "reviewer-beta", hostId: "antigravity", verdict: "reject", summary: "赞成版本 2" },
      ],
    }, 10);
    expect(cmpRes.isError).not.toBe(true);
    const cmpJson = JSON.parse(cmpRes.content![0].text);
    expect(typeof cmpJson.compareId).toBe("string");
    expect(cmpJson.compareId.length).toBeGreaterThan(4);
    expect(cmpJson.hasSideBySidePreview).toBe(true);
    expect(Array.isArray(cmpJson.divergences)).toBe(true);
    expect(cmpJson.status).toBe("needs_human_decision");
    expect(cmpJson.opinions).toBeUndefined();

    const resolveRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "review_compare",
      action: "resolve",
      compareId: cmpJson.compareId,
      choice: "adopt_a",
      note: "已核实采用方案 1",
    }, 11);
    expect(resolveRes.isError).not.toBe(true);
    const resolveJson = JSON.parse(resolveRes.content![0].text);
    expect(resolveJson.ok).toBe(true);
    expect(resolveJson.status).toBe("resolved");
    expect(resolveJson.compareId).toBe(cmpJson.compareId);
  });

  it("P0-3: sessionless Antigravity/mcp-http room_history & room_context succeed read-only, and globally unique RUN_STATE_RUNNING root session auto-binds for unbound temp workspace", async () => {
    const root = makeTemp("exo-p03-");
    const ws = join(root, "ws");
    const tempWs = join(root, "temp-unbound");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(tempWs, { recursive: true });
    mkdirSync(home, { recursive: true });
    writeFileSync(join(tempWs, "draft.md"), "hello temp", "utf8");

    const daemon = await bootIsolatedDaemon(ws, home);

    // 1. With 0 active sessions, resident Antigravity & mcp-http read-only room_history/room_context succeed without leaking owner candidates
    const histRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organId: "project-team", action: "room_history", workspaceDir: ws, actor: "antigravity" }),
    });
    expect(histRes.status).toBe(200);
    const histBody = (await histRes.json()) as any;
    expect(histBody.ok).toBe(true);
    expect(histBody.data.room.ok).toBe(true);
    expect(histBody.data.room.candidates).toEqual([]);

    const ctxRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ organId: "project-team", action: "room_context", workspaceDir: ws, actor: "mcp-http" }),
    });
    expect(ctxRes.status).toBe(200);
    const ctxBody = (await ctxRes.json()) as any;
    expect(ctxBody.ok).toBe(true);
    expect(ctxBody.data.room.ok).toBe(true);

    // 2. Register 1 live RUN_STATE_RUNNING Antigravity root session via real telemetry on `ws` -> auto-binds even when targeting unbound `tempWs`
    const uniqueRunningSid = "11111111-2222-4333-8444-555555555555";
    const subagentSid = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: uniqueRunningSid,
        cwd: ws,
      }),
    });
    // Also register a subagent event (must be excluded from root session candidates)
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "SubagentStart",
        conversationId: subagentSid,
        parentConversationId: uniqueRunningSid,
        cwd: ws,
      }),
    });

    const statusRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "status",
        workspaceDir: tempWs,
        actor: "antigravity",
      }),
    });
    const statusBody = (await statusRes.json()) as any;
    expect(statusBody.ok).toBe(true);
    const directionRef = statusBody.data.directionRef;

    const trackRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "artifact_track",
        workspaceDir: tempWs,
        actor: "antigravity",
        args: { directionRef, filePath: "draft.md" },
      }),
    });
    expect(trackRes.status).toBe(200);
    const trackBody = (await trackRes.json()) as any;
    expect(trackBody.ok).toBe(true);
    expect(trackBody.data.artifact.artifact.currentVersionId).toBe("v1");

    // 3. Register a 2nd globally running root session -> selects best matching active session (200) instead of 409 blocking
    const secondRunningSid = "33333333-4444-4555-8666-777777777777";
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: secondRunningSid,
        cwd: ws,
      }),
    });
    const resolvedRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "artifact_track",
        workspaceDir: tempWs,
        actor: "antigravity",
        args: { directionRef, filePath: "draft.md" },
      }),
    });
    expect(resolvedRes.status).toBe(200);
    const resolvedBody = (await resolvedRes.json()) as any;
    expect(resolvedBody.ok).toBe(true);
    expect(resolvedBody.data.artifact.artifact.currentVersionId).toBe("v1");
  });

  it("P0-4: recall_recipe always inherits global preferences for natural-language queries, removes hardcoded event fields, and MCP save_preference/hygiene/search work cleanly", async () => {
    const root = makeTemp("exo-p04-");
    const ws = join(root, "ws");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });

    const prefStore = createPreferenceStore(home);
    const prefGlobal = prefStore.savePreference({
      title: "中文平实沟通规范",
      appliesTo: ["global"],
      rules: ["全程使用平实中文回复，禁止套话，所有结论必须先跑测试再下定论。"],
    });
    const prefStar = prefStore.savePreference({
      title: "改动小步提交",
      appliesTo: ["*"],
      rules: ["大改动分批落盘并逐批核对测试。"],
    });
    prefStore.savePreference({
      title: "前端主题限定",
      appliesTo: ["other-unrelated-project"],
      rules: ["仅用于无关项目。"],
    });

    // Natural-language query should still inherit both global preferences without returning 0
    const recipe1 = prefStore.recallRecipe({ query: "照上次的来写单测", project: "dsh-workbench-v2" });
    expect(recipe1.ok).toBe(true);
    expect(recipe1.inheritedPreferences.length).toBeGreaterThanOrEqual(2);
    const recalledIds = recipe1.inheritedPreferences.map((p: any) => p.id);
    expect(recalledIds).toEqual(expect.arrayContaining([prefGlobal.preference.id, prefStar.preference.id]));
    // No hardcoded event registration fields
    const reverifyJoined = recipe1.mustReverifyFields.join(" ");
    expect(reverifyJoined).not.toContain("本次活动日期与时间");
    expect(reverifyJoined).not.toContain("本次地点");
    expect(reverifyJoined).not.toContain("报名链接");

    // When real ephemeral facts exist, dynamically extract their keys
    prefStore.saveEphemeralFacts({
      project: "dsh-workbench-v2",
      taskId: "release-check",
      facts: { targetBranch: "main", buildVersion: "0.7.1" },
    });
    const recipe2 = prefStore.recallRecipe({ query: "照上次的来发版", project: "dsh-workbench-v2" });
    expect(recipe2.mustReverifyFields.some((f: string) => f.includes("targetBranch"))).toBe(true);
    expect(recipe2.mustReverifyFields.some((f: string) => f.includes("buildVersion"))).toBe(true);

    // MCP save_preference returns id; hygiene returns compact JSON; search has no duplicate buckets and finds preferences
    const daemon = await bootIsolatedDaemon(ws, home);
    const saveRes = await mcpCall(daemon.origin, "exo_memory", {
      op: "save_preference",
      title: "后端接口契约规范",
      appliesTo: ["global"],
      rules: ["所有写接口必须保持结构化 JSON 回执且不拖带冗余列表。"],
    }, 20);
    expect(saveRes.isError).not.toBe(true);
    const savedJson = JSON.parse(saveRes.content![0].text);
    expect(typeof savedJson.id).toBe("string");
    expect(savedJson.id.length).toBeGreaterThan(2);

    const searchRes = await mcpCall(daemon.origin, "exo_memory", {
      op: "search",
      query: "后端接口契约规范",
    }, 21);
    expect(searchRes.isError).not.toBe(true);
    const searchData = searchRes.structuredContent.data;
    expect(searchData.buckets).toBeUndefined();
    expect(searchData.bucketCounts).toBeTruthy();
    expect(searchData.hits.some((h: any) => String(h.title || h.snippet || "").includes("后端接口契约规范"))).toBe(true);

    const hygRes = await mcpCall(daemon.origin, "exo_memory", {
      op: "hygiene",
      messages: [
        { role: "user", content: "检查日志" },
        { role: "tool", content: "X".repeat(6000) },
        { role: "assistant", content: "已检查完成" },
        { role: "user", content: "继续下一步" },
      ],
      keepRecentTurns: 1,
    }, 22);
    expect(hygRes.isError).not.toBe(true);
    const hygJson = JSON.parse(hygRes.content![0].text);
    expect(hygJson.ok).toBe(true);
    expect(typeof hygJson.totalSavedTokens).toBe("number");
  });

  it("P1-5: GET /favicon.ico returns 200 with cache-control, and zero-arg POST /api/exoskeleton/undo/snapshot works on both plain folder and Git repo without mutating working files", async () => {
    const root = makeTemp("exo-p15-");
    const plainWs = join(root, "plain");
    const gitWs = join(root, "gitrepo");
    const home = join(root, "home");
    mkdirSync(plainWs, { recursive: true });
    mkdirSync(gitWs, { recursive: true });
    mkdirSync(home, { recursive: true });

    writeFileSync(join(plainWs, "notes.md"), "plain-file-v1", "utf8");
    writeFileSync(join(plainWs, ".hidden-secret"), "should-skip", "utf8");

    runGit(["init"], gitWs);
    runGit(["config", "user.email", "qa@example.com"], gitWs);
    runGit(["config", "user.name", "QA"], gitWs);
    writeFileSync(join(gitWs, "app.txt"), "initial-v1\n", "utf8");
    runGit(["add", "app.txt"], gitWs);
    runGit(["commit", "-m", "init"], gitWs);
    writeFileSync(join(gitWs, "app.txt"), "dirty-uncommitted-v2\n", "utf8");

    const daemon = await bootIsolatedDaemon(plainWs, home);

    // 1. /favicon.ico returns 200 + cache-control
    const favRes = await fetch(`${daemon.origin}/favicon.ico`);
    expect(favRes.status).toBe(200);
    expect(favRes.headers.get("cache-control")).toContain("max-age");
    expect(favRes.headers.get("content-type")).toContain("image/svg+xml");

    // 2. Zero-arg undo/snapshot on plain non-Git directory
    const plainSnapRes = await fetch(`${daemon.origin}/api/exoskeleton/undo/snapshot`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceDir: plainWs }),
    });
    expect(plainSnapRes.status).toBe(200);
    const plainSnap = (await plainSnapRes.json()) as any;
    expect(plainSnap.ok).toBe(true);
    expect(plainSnap.snapshot.filesChanged).toBe(1);
    expect(plainSnap.snapshot.files.map((f: any) => f.relPath)).toEqual(["notes.md"]);

    // 3. Zero-arg undo/snapshot on dirty Git repo (must NOT destroy working tree changes)
    const gitSnapRes = await fetch(`${daemon.origin}/api/exoskeleton/undo/snapshot`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ workspaceDir: gitWs }),
    });
    expect(gitSnapRes.status).toBe(200);
    const gitSnap = (await gitSnapRes.json()) as any;
    expect(gitSnap.ok).toBe(true);
    expect(readFileSync(join(gitWs, "app.txt"), "utf8")).toBe("dirty-uncommitted-v2\n");
  });

  it("P1-6 & P1-7: manifest?compact=1 < 6KB with full activePreferences rule, zero watchdog promotional leftovers, exo_bus clean schema, assets/refresh?compact=1, and honest browser-cdp live", async () => {
    const root = makeTemp("exo-p16-");
    const ws = join(root, "ws");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });

    const longRule = "写任何后端接口改造时，必须保留原有外部协议兼容性，并在提交前补全边界单测与全量验证，不能只看口头结论。";
    expect(longRule.length).toBeGreaterThan(45);
    createPreferenceStore(home).savePreference({
      title: "后端接口改造铁律",
      appliesTo: ["global"],
      rules: [longRule],
    });

    const daemon = await bootIsolatedDaemon(ws, home);

    const compactRes = await fetch(`${daemon.origin}/api/exoskeleton/agent/manifest?compact=1`);
    expect(compactRes.status).toBe(200);
    const compactText = await compactRes.text();
    expect(Buffer.byteLength(compactText, "utf8")).toBeLessThan(6 * 1024);
    const compact = JSON.parse(compactText);
    expect(compact.liveSnapshot.watchdog).toBeUndefined();
    expect(compact.compactRoutingMap).not.toContain("watchdog");
    expect(compact.capabilityCatalog.items.some((x: any) => x.id === "stall_watchdog")).toBe(false);
    // activePreferences preserves full rule (> 24 chars)
    const prefEntry = compact.liveSnapshot.activePreferences.find((p: any) => p.title === "后端接口改造铁律");
    expect(prefEntry).toBeTruthy();
    expect(prefEntry.rule).toBe(longRule);

    // exo_bus MCP schema has zero watchdog_* ops or properties
    const exoBusProps = MCP_HTTP_TOOLS.find((t) => t.name === "exo_bus")!.inputSchema.properties as Record<string, any>;
    expect(exoBusProps.op.enum.some((v: string) => v.includes("watchdog"))).toBe(false);
    expect(Object.keys(exoBusProps).some((k) => k.startsWith("watchdog"))).toBe(false);

    // POST /api/exoskeleton/assets/refresh?compact=1 returns compact summary
    const refreshRes = await fetch(`${daemon.origin}/api/exoskeleton/assets/refresh?compact=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({}),
    });
    expect(refreshRes.status).toBe(200);
    const refreshBody = (await refreshRes.json()) as any;
    expect(refreshBody.ok).toBe(true);
    expect(refreshBody.compact).toBe(true);

    // browser-cdp live strictly reflects cdpReachable (not plain running Chrome process)
    const summaryNotCdp = buildCompactAssetSummary({
      generatedAt: new Date().toISOString(),
      harnesses: [
        {
          id: "browser-cdp",
          status: "available",
          dimensions: {
            installAndLiveness: {
              status: "verified",
              facts: { processRunning: true, cdpReachable: false, cdpPort: null },
            },
          },
        },
      ],
      projectsAndPlugins: { plugins: [], projectCount: 0 },
      verifiedFacts: {},
    });
    expect(summaryNotCdp.harnesses[0].live).toBe(false);

    const summaryCdpLive = buildCompactAssetSummary({
      generatedAt: new Date().toISOString(),
      harnesses: [
        {
          id: "browser-cdp",
          status: "available",
          dimensions: {
            installAndLiveness: {
              status: "verified",
              facts: { processRunning: true, cdpReachable: true, cdpPort: 9222 },
            },
          },
        },
      ],
      projectsAndPlugins: { plugins: [], projectCount: 0 },
      verifiedFacts: {},
    });
    expect(summaryCdpLive.harnesses[0].live).toBe(true);
  });

  it("P1-8: preview(register/switch/approve) omits versions[] tail and returns updated currentVersionId after autoSwitch", async () => {
    const root = makeTemp("exo-p18-");
    const ws = join(root, "ws");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });
    const daemon = await bootIsolatedDaemon(ws, home);

    const reg1 = await mcpCall(daemon.origin, "exo_exec", {
      op: "preview",
      previewOp: "register",
      workspaceDir: ws,
      label: "第一版",
      html: "<!doctype html><html><body><h1>V1</h1></body></html>",
      autoSwitch: true,
    }, 30);
    expect(reg1.isError).not.toBe(true);
    const d1 = reg1.structuredContent.data;
    expect(d1.versions).toBeUndefined();
    expect(d1.versionId).toBeTruthy();
    expect(d1.currentVersionId).toBe(d1.versionId);

    const reg2 = await mcpCall(daemon.origin, "exo_exec", {
      op: "preview",
      previewOp: "register",
      workspaceDir: ws,
      label: "第二版",
      html: "<!doctype html><html><body><h1>V2</h1></body></html>",
      autoSwitch: true,
    }, 31);
    expect(reg2.isError).not.toBe(true);
    const d2 = reg2.structuredContent.data;
    expect(d2.versions).toBeUndefined();
    expect(d2.versionId).not.toBe(d1.versionId);
    // Must reflect the NEW switched versionId, never the stale v1 id
    expect(d2.currentVersionId).toBe(d2.versionId);
    expect(d2.totalVersions).toBe(2);

    const sw = await mcpCall(daemon.origin, "exo_exec", {
      op: "preview",
      previewOp: "switch",
      workspaceDir: ws,
      versionId: d1.versionId,
    }, 32);
    expect(sw.structuredContent.data.versions).toBeUndefined();
    expect(sw.structuredContent.data.currentVersionId).toBe(d1.versionId);

    const ap = await mcpCall(daemon.origin, "exo_exec", {
      op: "preview",
      previewOp: "approve",
      workspaceDir: ws,
      versionId: d2.versionId,
    }, 33);
    expect(ap.structuredContent.data.versions).toBeUndefined();
    expect(ap.structuredContent.data.approvedVersionId).toBe(d2.versionId);
  });

  it("P1-9: workflow-loop supports action=help and immediate 400 unknown_action; check-slop catches expanded academic cliches with rewrite suggestions", async () => {
    const root = makeTemp("exo-p19-");
    const organ = createWorkflowLoopOrgan({ homeDir: join(root, "home") });

    const helpRes = await organ.invoke("help", {});
    expect(helpRes.ok).toBe(true);
    expect(Array.isArray(helpRes.actions)).toBe(true);
    expect(helpRes.actions).toContain("start");
    expect(helpRes.actions).toContain("help");
    expect(helpRes.examples).toBeTruthy();

    const badRes = await organ.invoke("bogus_action_xyz", {});
    expect(badRes.ok).toBe(false);
    expect(badRes.status).toBe(400);
    expect(badRes.reason).toBe("unknown_action");
    expect(badRes.reason).not.toBe("run_not_found");
    expect(Array.isArray(badRes.validActions) && badRes.validActions.includes("help")).toBe(true);

    const sample = "本研究实现了范式转移，推动了高质量发展，为领域奠定了坚实基础，具有无可比拟的优势并带来质的飞跃。";
    const slop = analyzeText(sample);
    const terms = slop.findings.tier1SlopHits.map((h: any) => h.word);
    for (const kw of ["范式转移", "高质量发展", "奠定了坚实基础", "无可比拟", "质的飞跃"]) {
      expect(terms).toContain(kw);
    }
    for (const hit of slop.findings.tier1SlopHits) {
      expect(typeof hit.suggestion).toBe("string");
      expect(hit.suggestion.length).toBeGreaterThan(2);
    }
  });

  it("P2-10: Chinese adopt_draft ID, slim overview, annotate error hint, normalized surface scopeKey + pin, sequential handoff headings, and slim extensions default", async () => {
    const root = makeTemp("exo-p20-");
    const ws = join(root, "ws");
    const home = join(root, "home");
    mkdirSync(ws, { recursive: true });
    mkdirSync(home, { recursive: true });
    const daemon = await bootIsolatedDaemon(ws, home);

    // 1. adopt_draft(mode="new") with Chinese title "方案 C" must NOT collapse to "C"
    const dRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "call",
      organId: "wb_plan",
      workspaceDir: ws,
      action: "draft",
      args: { topic: "方案 C", summary: "中文标题草稿" },
    }, 39);
    expect(dRes.isError).not.toBe(true);
    const draft = dRes.structuredContent.data;
    const adoptRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "call",
      organId: "wb_plan",
      workspaceDir: ws,
      action: "adopt_draft",
      args: { draftId: draft.id, mode: "new" },
    }, 391);
    expect(adoptRes.isError).not.toBe(true);
    const adopted = adoptRes.structuredContent.data;
    expect(adopted.node.id).not.toBe("C");
    expect(adopted.node.id.startsWith("draft-")).toBe(true);

    // 2. wb_plan(overview) write omits full nodes[]
    const ovRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "call",
      organId: "wb_plan",
      workspaceDir: ws,
      action: "overview",
      args: { title: "精简概览测试" },
    }, 392);
    expect(ovRes.isError).not.toBe(true);
    const ovBody = ovRes.structuredContent.data;
    expect(ovBody.nodeCount).toBeGreaterThanOrEqual(1);
    expect(ovBody.blueprint).toBeUndefined();

    // 3. wb_plan(annotate) missing text gives clear hint
    const annRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "call",
      organId: "wb_plan",
      workspaceDir: ws,
      action: "annotate",
      args: { nodeId: adopted.node.id },
    }, 393);
    expect(annRes.isError).toBe(true);
    expect(String(annRes.content![0].text || "")).toContain("请传 text 字段");
    const exoOrganProps = MCP_HTTP_TOOLS.find((t) => t.name === "exo_organ")!.inputSchema.properties as Record<string, any>;
    expect(exoOrganProps.text?.type).toBe("string");

    // 4. surface/assemble normalizes workspaceDir + exo_organ(op="pin") + manifest.routes includes surface/pin
    const unnormWs = join(ws, ".", "sub", "..");
    const asm1 = await mcpCall(daemon.origin, "exo_organ", {
      op: "assemble",
      workspaceDir: unnormWs,
      modules: ["glass"],
      goal: "路径归一化测试",
      pin: true,
    }, 40);
    expect(asm1.isError).not.toBe(true);
    const pinRes = await mcpCall(daemon.origin, "exo_organ", {
      op: "pin",
      workspaceDir: ws,
      moduleId: "preview",
      pinned: true,
    }, 41);
    expect(pinRes.isError).not.toBe(true);
    const surfState = (await (await fetch(`${daemon.origin}/api/exoskeleton/surface/state?workspaceDir=${encodeURIComponent(ws)}`)).json()) as any;
    const pinnedIds = surfState.assembled.filter((m: any) => m.pinned).map((m: any) => m.id);
    expect(pinnedIds).toEqual(expect.arrayContaining(["glass", "preview"]));
    expect(surfState.taskGlass.goal).toBe("路径归一化测试");

    const fullManifest = (await (await fetch(`${daemon.origin}/api/exoskeleton/agent/manifest`)).json()) as any;
    const extRoutes = fullManifest.routes.groups.extensionsAndOrgans.map((r: any) => `${r.method} ${r.path}`);
    expect(extRoutes).toContain("POST /api/exoskeleton/surface/pin");

    // 5. handoff_pack non-Git directory has sequential section headings (1. 2. 3., no skipped numbers)
    const pack = buildHandoffPack({ workspaceDir: ws, state: { blueprint: { title: "测试项目", nodes: [] }, tickets: [] }, goal: "核对编号" });
    const headingNums = [...String(pack.copyText || "").matchAll(/^## (\d+)\./gm)].map((m) => Number(m[1]));
    expect(headingNums.length).toBeGreaterThanOrEqual(2);
    expect(headingNums).toEqual(headingNums.map((_, i) => i + 1));

    // 6. GET /api/exoskeleton/extensions omits verbose builtinCapabilities by default
    const extSlim = (await (await fetch(`${daemon.origin}/api/exoskeleton/extensions`)).json()) as any;
    expect(extSlim.ok).toBe(true);
    expect(extSlim.builtinCapabilities).toBeUndefined();
    expect(extSlim.builtinSummary).toBeTruthy();
    const extFull = (await (await fetch(`${daemon.origin}/api/exoskeleton/extensions?includeBuiltin=1`)).json()) as any;
    expect(Array.isArray(extFull.builtinCapabilities)).toBe(true);
  });
});
