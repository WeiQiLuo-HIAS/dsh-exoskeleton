import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startBorrowBridge } from "../shells/examples/borrow-bridge-template.mjs";
import { computeResourceConcurrencyCap } from "./safety-and-assist-routes.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function gitSync(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_EDITOR: "true" },
  }).trim();
}

function initTempGitRepo(prefix = "exo-swarm-git-"): string {
  const dir = makeTempDir(prefix);
  gitSync(dir, ["init", "-b", "main"]);
  gitSync(dir, ["config", "user.name", "ExoTest"]);
  gitSync(dir, ["config", "user.email", "test@exoskeleton.local"]);
  writeFileSync(join(dir, "shared.txt"), "line-1: baseline\nline-2: stable\n", "utf8");
  writeFileSync(join(dir, "readme.md"), "# Temp Git Repo\n", "utf8");
  gitSync(dir, ["add", "."]);
  gitSync(dir, ["commit", "-m", "init baseline"]);
  return dir;
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) { try { await fn(); } catch { /* ignore */ } }
  }
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
});

describe("Wave 2 Safety, Smart-Search & Hot-Pluggable Organs (war-room + adaptive-swarm)", () => {
  it("enforces Global Emergency Stop (<1s, SSE broadcast, blocks non-readonly borrow/organ), hard budget circuit-breaker, resource cap & smart-search expansion", async () => {
    const root = makeTempDir("exo-safety-test-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });

    let mockedMetrics = { cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 10 * 1024 ** 3 };
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      systemMetricsFn: () => mockedMetrics,
      fetchFn: async (_url: string, init?: { body?: string }) => {
        const payload = JSON.parse(String(init?.body || "{}")) as { model?: string };
        expect(payload.model).toBe("mock-fast-mini");
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: '["端到端加密", "远程直连", "Cloudflare 隧道"]' } }],
          }),
        };
      },
    });
    liveDaemons.push(daemon);

    // Register a callable borrow bridge to verify borrow blocking during emergency stop
    const bridge = await startBorrowBridge({
      hostId: "safety-echo-bridge",
      hostName: "急停测试桥",
      capabilityId: "safety.echo",
      runtimeFilePath: daemon.runtimeFilePath,
    });
    cleanups.push(() => bridge.stop());

    // Attach SSE listener
    const sseChunks: string[] = [];
    const sseReq = http.get(`${daemon.apiBase}/events`);
    await new Promise<void>((res, rej) => {
      sseReq.on("error", rej);
      sseReq.on("response", (r) => {
        r.setEncoding("utf8");
        r.on("data", (c) => sseChunks.push(String(c)));
        res();
      });
    });
    cleanups.push(() => { sseReq.destroy(); });

    // Create a war-room before stop so we can verify abort hook pauses it
    const roomCreate = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "war-room",
      action: "create_room",
      args: { roomId: "stop-check-room", seats: ["coord", "worker-a"] },
    });
    expect(roomCreate.data.ok).toBe(true);

    // 1. Trigger Emergency Stop -> < 1s, SSE event emitted, abort hooks executed
    const t0 = performance.now();
    const stopRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/stop`, { reason: "测试一键刹车", actor: "human" });
    const stopElapsed = performance.now() - t0;
    expect(stopRes.status).toBe(200);
    expect(stopElapsed).toBeLessThan(1000);
    expect(stopRes.data.halted).toBe(true);
    expect(stopRes.data.executionAllowed).toBe(false);
    expect((stopRes.data.concurrency as { recommended: number }).recommended).toBe(0);

    await new Promise((r) => setTimeout(r, 60));
    expect(sseChunks.join("")).toContain("safety.emergency_stop");

    // Non-readonly borrow & organ/call are blocked while halted
    const blockedBorrow = await postJson(`${daemon.apiBase}/bus/borrow`, {
      capability: "safety.echo",
      action: "mutate",
      task: "急停时禁止执行",
      fromHost: "test",
    });
    expect(blockedBorrow.data.ok).toBe(false);
    expect(blockedBorrow.data.blocked).toBe(true);
    expect(blockedBorrow.data.reason).toBe("emergency_stop");

    const blockedOrgan = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "war-room",
      action: "create_room",
      args: { roomId: "should-block" },
    });
    expect(blockedOrgan.data.ok).toBe(false);
    expect(blockedOrgan.data.blocked).toBe(true);
    expect(blockedOrgan.data.reason).toBe("emergency_stop");

    // Readonly status query still succeeds and shows war-room paused by abort hook
    const roStatus = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "war-room",
      action: "status",
      args: { roomId: "stop-check-room" },
    });
    expect(roStatus.data.ok).toBe(true);
    expect((roStatus.data.data as { room: { paused: boolean } }).room.paused).toBe(true);

    // Resume lifts emergency stop
    const resumeRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/resume`, { actor: "human" });
    expect(resumeRes.data.halted).toBe(false);
    expect(resumeRes.data.executionAllowed).toBe(true);

    // 2. Hard budget circuit-breaker + dynamic resource concurrency cap
    const realCap = computeResourceConcurrencyCap();
    expect(Number.isFinite(realCap.freeMemMb) && realCap.freeMemMb >= 0).toBe(true);
    expect(Number.isFinite(realCap.totalMemMb) && realCap.totalMemMb > 0).toBe(true);
    expect(Number.isFinite(realCap.freeRatio) && realCap.freeRatio >= 0 && realCap.freeRatio <= 1).toBe(true);
    const healthyCap = computeResourceConcurrencyCap({ cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 10 * 1024 ** 3 });
    const tightCap = computeResourceConcurrencyCap({ cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 1 * 1024 ** 3 });
    expect(healthyCap.recommended).toBe(8);
    expect(tightCap.level).toBe("critical");
    expect(tightCap.recommended).toBeLessThanOrEqual(2);

    // Tighten live metrics and set token budget
    mockedMetrics = { cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 1 * 1024 ** 3 };
    const budgetRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/budget`, {
      maxSessionTokens: 1000,
      maxRounds: 10,
      smartSearch: { apiBase: "http://127.0.0.1:11434/v1", apiKey: "dummy-test-token", model: "mock-fast-mini" },
    });
    expect(budgetRes.data.ok).toBe(true);
    expect((budgetRes.data.concurrency as { recommended: number }).recommended).toBeLessThanOrEqual(2);
    // Secret key is never leaked in status response
    expect(JSON.stringify(budgetRes.data)).not.toContain("dummy-test-token");
    expect((budgetRes.data.smartSearch as { hasApiKey: boolean }).hasApiKey).toBe(true);

    // Report telemetry exceeding 1000 tokens -> triggers budget circuit breaker
    await postJson(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      source: "test-host",
      newInputTokens: 700,
      outputTokens: 450,
    });
    const budgetStatus = (await (await fetch(`${daemon.origin}/api/exoskeleton/safety/status`)).json()) as {
      budgetTripped: boolean;
      executionAllowed: boolean;
      budgetReason: string;
    };
    expect(budgetStatus.budgetTripped).toBe(true);
    expect(budgetStatus.executionAllowed).toBe(false);
    expect(budgetStatus.budgetReason).toContain("1000");

    const blockedByBudget = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "war-room",
      action: "create_room",
      args: { roomId: "blocked-budget" },
    });
    expect(blockedByBudget.data.ok).toBe(false);
    expect(blockedByBudget.data.reason).toBe("budget_exceeded");

    // Resume with resetSessionBudget clears session trip
    const resetRes = await postJson(`${daemon.origin}/api/exoskeleton/safety/resume`, { resetSessionBudget: true });
    expect(resetRes.data.budgetTripped).toBe(false);
    expect(resetRes.data.executionAllowed).toBe(true);

    // 3. Fuzzy smart-search: fast_model expansion & local_fallback
    await postJson(`${daemon.origin}/api/exoskeleton/memory/propose`, {
      path: "domains/remote-e2ee.md",
      content: "# 出门远程直连\n\n采用端到端加密协议和 Cloudflare 隧道安全连接电脑。",
    });
    await postJson(`${daemon.origin}/api/exoskeleton/memory/propose`, {
      path: "domains/mobile-link.md",
      content: "# 手机无线配对\n\n使用 ShellMind 6 位配对码直连局域网伴侣。",
    });

    const fastRes = await postJson(`${daemon.origin}/api/exoskeleton/memory/smart-search`, {
      query: "在外面怎么安全连回家里电脑",
      forceExpand: true,
    });
    expect(fastRes.data.ok).toBe(true);
    expect(fastRes.data.mode).toBe("fast_model");
    expect((fastRes.data.expandedKeywords as string[]).length).toBeGreaterThanOrEqual(3);
    expect((fastRes.data.count as number)).toBeGreaterThanOrEqual(1);

    // Clear fast model config -> honest local_fallback expansion finds mobile doc via bilingual synonym
    await postJson(`${daemon.origin}/api/exoskeleton/safety/budget`, {
      smartSearch: { apiBase: "", apiKey: "", model: "" },
    });
    const localRes = await postJson(`${daemon.origin}/api/exoskeleton/memory/smart-search`, {
      query: "手机怎么绑定",
      forceExpand: true,
    });
    expect(localRes.data.ok).toBe(true);
    expect(localRes.data.mode).toBe("local_fallback");
    expect((localRes.data.expandedKeywords as string[]).length).toBeGreaterThanOrEqual(2);
    expect((localRes.data.count as number)).toBeGreaterThanOrEqual(1);
  }, 20_000);

  it("exposes hot-pluggable war-room organ in parts/list & exo_organ(call) with all 4 safety & routing mechanisms", async () => {
    const root = makeTempDir("exo-warroom-test-");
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

    // Both hot organs visible in /parts (used by exo_organ(op="list"))
    const parts = (await (await fetch(`${daemon.apiBase}/parts`)).json()) as Array<{ id: string }>;
    expect(parts.some((p) => p.id === "war-room")).toBe(true);
    expect(parts.some((p) => p.id === "adaptive-swarm")).toBe(true);

    const callWarRoom = async (action: string, args: Record<string, unknown> = {}) => {
      const r = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, { organId: "war-room", action, args });
      return (r.data.data ?? r.data) as Record<string, unknown>;
    };

    // 1. Create room (default observe mode, allowedChannels=["feishu","local"], maxHops=4)
    const created = await callWarRoom("create_room", {
      roomId: "alpha-room",
      selfId: "exo-self",
      coordinatorSeatId: "coord",
      allowedChannels: ["feishu", "local"],
      maxHops: 4,
      seats: ["coord", "coder-a", "coder-b"],
    });
    expect(created.ok).toBe(true);
    expect((created.room as { mode: string }).mode).toBe("observe");

    // Fast Path: disallowed channel / self-echo / duplicate drop
    const badChan = await callWarRoom("ingest_event", { roomId: "alpha-room", channel: "unknown-chat", senderId: "u1", text: "你好" });
    expect(badChan.dropped).toBe(true);
    expect(badChan.reason).toBe("channel_not_allowed");

    const echoEv = await callWarRoom("ingest_event", { roomId: "alpha-room", channel: "local", senderId: "exo-self", text: "回声" });
    expect(echoEv.dropped).toBe(true);
    expect(echoEv.reason).toBe("self_echo");

    // Slow Path: observe yields suggested_only (not dispatched)
    const obsEv = await callWarRoom("ingest_event", { roomId: "alpha-room", channel: "local", senderId: "human-1", eventId: "ev-1", text: "分析模块 A" });
    expect(obsEv.execution).toBe("suggested_only");
    expect(obsEv.dispatched).toBe(false);

    // Duplicate event within short window dropped
    const dupEv = await callWarRoom("ingest_event", { roomId: "alpha-room", channel: "local", senderId: "human-1", eventId: "ev-1", text: "分析模块 A" });
    expect(dupEv.dropped).toBe(true);
    expect(dupEv.reason).toBe("duplicate_event");

    // Escalate observe -> auto requires explicit confirmed: true
    const deniedMode = await callWarRoom("set_mode", { roomId: "alpha-room", mode: "auto" });
    expect(deniedMode.ok).toBe(false);
    expect(deniedMode.reason).toBe("human_confirmation_required");

    const okMode = await callWarRoom("set_mode", { roomId: "alpha-room", mode: "auto", confirmed: true, actor: "human" });
    expect(okMode.ok).toBe(true);
    expect(okMode.mode).toBe("auto");

    // 2. Subscription Bypass + allowedScope guard
    const subRes = await callWarRoom("subscribe_thread", {
      roomId: "alpha-room",
      threadId: "th-docs",
      assigneeHostId: "coder-a",
      allowedScope: ["docs/", "README.md"],
    });
    expect(subRes.ok).toBe(true);

    // Out-of-scope request blocked physically
    const scopeFail = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-docs",
      senderId: "human-1",
      eventId: "ev-scope-bad",
      text: "顺便改一下密钥",
      requestedScope: ["secrets/prod.env"],
    });
    expect(scopeFail.ok).toBe(false);
    expect(scopeFail.blocked).toBe(true);
    expect(scopeFail.reason).toBe("scope_violation");

    // In-scope follow-up bypasses coordinator straight to coder-a (hop 2)
    const bypassOk = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-docs",
      senderId: "human-1",
      eventId: "ev-scope-ok",
      text: "更新架构文档",
      requestedScope: ["docs/ARCHITECTURE_MAP.md"],
    });
    expect(bypassOk.ok).toBe(true);
    expect(bypassOk.dispatched).toBe(true);
    expect(bypassOk.bypassedCoordinator).toBe(true);
    expect(bypassOk.targetSeatId).toBe("coder-a");

    // 3. Four Anti-Loop Valves:
    // (a) Explicit SILENT / PASS converges without adding hop
    const silentRes = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-docs",
      senderId: "coder-a",
      eventId: "ev-silent",
      text: "PASS 已核对无需补充",
    });
    expect(silentRes.converged).toBe(true);
    expect(silentRes.dispatched).toBe(false);
    expect(silentRes.reason).toBe("explicit_silent");

    // (b) Seat Sleep failover: put coder-a to sleep -> follow-up reroutes to healthy seat without crashing
    const sleepRes = await callWarRoom("mark_seat_sleep", { roomId: "alpha-room", seatId: "coder-a", reason: "触发 429 限流" });
    expect(sleepRes.ok).toBe(true);
    expect(sleepRes.fallbackSeatId).toBeTruthy();

    const rerouted = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-docs",
      senderId: "human-1",
      eventId: "ev-reroute",
      text: "继续修订文档",
      requestedScope: ["docs/guide.md"],
    });
    expect(rerouted.ok).toBe(true);
    expect(rerouted.dispatched).toBe(true);
    expect(rerouted.reroutedFrom).toBe("coder-a");
    expect(rerouted.targetSeatId).not.toBe("coder-a");

    const wakeRes = await callWarRoom("wake_seat", { roomId: "alpha-room", seatId: "coder-a" });
    expect(wakeRes.ok).toBe(true);

    // (c) Stagnation fingerprint breaker (2 consecutive identical error fingerprints)
    const fp1 = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-bug",
      senderId: "human-1",
      eventId: "ev-fp-1",
      text: "重试构建 1",
      error: "TS2307 cannot find module foo",
    });
    expect(fp1.dispatched).toBe(true); // hop 4 reached here
    const fp2 = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-bug",
      senderId: "human-1",
      eventId: "ev-fp-2",
      text: "重试构建 2",
      error: "TS2307 cannot find module foo",
    });
    expect(fp2.circuitTripped).toBe(true);
    expect(fp2.converged).toBe(true);
    expect(fp2.reason).toBe("stagnation_fingerprint");

    // (d) Max hops (4) reached -> forced convergence on new non-stagnant event
    const capRes = await callWarRoom("ingest_event", {
      roomId: "alpha-room",
      channel: "local",
      threadId: "th-new",
      senderId: "human-1",
      eventId: "ev-over-cap",
      text: "第五跳应该收敛",
    });
    expect(capRes.converged).toBe(true);
    expect(capRes.dispatched).toBe(false);
    expect(capRes.reason).toBe("max_hops_reached");
  }, 20_000);

  it("exercises adaptive-swarm organ on a REAL temporary Git repo: worktree pool, zero-collision dynamic ports, TTL soft-lease, serial preview-merge (clean + conflict git merge --abort), non-Git shadow-dir & best_of_n", async () => {
    const root = makeTempDir("exo-swarm-e2e-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    const nonGitDir = makeTempDir("exo-swarm-nongit-");
    writeFileSync(join(nonGitDir, "notes.txt"), "plain directory", "utf8");
    mkdirSync(wsDir, { recursive: true });

    const gitRepo = initTempGitRepo("exo-swarm-realgit-");
    const mainHeadBefore = gitSync(gitRepo, ["rev-parse", "HEAD"]);
    const mainSharedBefore = readFileSync(join(gitRepo, "shared.txt"), "utf8");

    // Create a clean feature branch (adds a new file)
    gitSync(gitRepo, ["checkout", "-b", "feat-clean"]);
    writeFileSync(join(gitRepo, "clean-addition.txt"), "clean feature file\n", "utf8");
    gitSync(gitRepo, ["add", "clean-addition.txt"]);
    gitSync(gitRepo, ["commit", "-m", "add clean file"]);

    // Return to main and advance shared.txt, then create a conflicting branch from original main
    gitSync(gitRepo, ["checkout", "main"]);
    gitSync(gitRepo, ["checkout", "-b", "feat-conflict", mainHeadBefore]);
    writeFileSync(join(gitRepo, "shared.txt"), "line-1: CONFLICT FROM BRANCH\nline-2: branch change\n", "utf8");
    gitSync(gitRepo, ["add", "shared.txt"]);
    gitSync(gitRepo, ["commit", "-m", "conflict change on branch"]);

    gitSync(gitRepo, ["checkout", "main"]);
    writeFileSync(join(gitRepo, "shared.txt"), "line-1: MAINLINE UPDATE\nline-2: stable\n", "utf8");
    gitSync(gitRepo, ["add", "shared.txt"]);
    gitSync(gitRepo, ["commit", "-m", "mainline update"]);
    const mainHeadLatest = gitSync(gitRepo, ["rev-parse", "HEAD"]);
    const mainSharedLatest = readFileSync(join(gitRepo, "shared.txt"), "utf8");
    expect(mainSharedLatest).not.toBe(mainSharedBefore);

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      systemMetricsFn: () => ({ cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 10 * 1024 ** 3 }),
    });
    liveDaemons.push(daemon);

    const callSwarm = async (action: string, args: Record<string, unknown> = {}) => {
      const r = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, { organId: "adaptive-swarm", action, args });
      return (r.data.data ?? r.data) as Record<string, unknown>;
    };

    // 1. Three-tier planning
    const soloPlan = await callSwarm("plan_tier", { shards: 1 });
    expect(soloPlan.tier).toBe("solo");
    const consultPlan = await callSwarm("plan_tier", { needConsult: true });
    expect(consultPlan.tier).toBe("consult");
    const burstPlan = await callSwarm("plan_tier", { shards: 4 });
    expect(burstPlan.tier).toBe("burst");
    expect((burstPlan.allocatedSlots as number)).toBeGreaterThanOrEqual(3);

    // 2. Pre-warm real Git worktree pool & acquire 2 concurrent slots with distinct live-probed ports & tmpDirs
    const warm = await callSwarm("warmup_pool", { repoDir: gitRepo, size: 2 });
    expect(warm.ok).toBe(true);
    expect(warm.mode).toBe("git-worktree");
    expect(warm.size).toBe(2);

    const slotA = await callSwarm("acquire_slot", { repoDir: gitRepo, slotId: "branch-alpha" });
    const slotB = await callSwarm("acquire_slot", { repoDir: gitRepo, slotId: "branch-beta" });
    expect(slotA.ok).toBe(true);
    expect(slotB.ok).toBe(true);
    const sA = slotA.slot as { mode: string; port: number; workDir: string; tmpDir: string; reused: boolean };
    const sB = slotB.slot as { mode: string; port: number; workDir: string; tmpDir: string; reused: boolean };
    expect(sA.mode).toBe("git-worktree");
    expect(sA.reused).toBe(true);
    expect(sB.reused).toBe(true);
    expect(sA.port).toBeGreaterThanOrEqual(20000);
    expect(sA.port).toBeLessThan(49000);
    expect(sB.port).toBeGreaterThanOrEqual(20000);
    expect(sB.port).toBeLessThan(49000);
    expect(sA.port).not.toBe(sB.port);
    expect(sA.workDir).not.toBe(sB.workDir);
    expect(existsSync(join(sA.workDir, "readme.md"))).toBe(true);
    expect(existsSync(sA.tmpDir)).toBe(true);

    // Non-Git directory gracefully degrades to shadow-dir
    const shadowSlot = await callSwarm("acquire_slot", { repoDir: nonGitDir, slotId: "shadow-1" });
    expect(shadowSlot.ok).toBe(true);
    expect((shadowSlot.slot as { mode: string; workDir: string }).mode).toBe("shadow-dir");
    expect(existsSync(join((shadowSlot.slot as { workDir: string }).workDir, "notes.txt"))).toBe(true);

    // 3. Declarative TTL soft-leases: warns on overlapping path without deadlocking
    const lease1 = await callSwarm("acquire_lease", { holder: "worker-1", paths: ["daemon/server.mjs", "organs/"], ttlMs: 60_000 });
    expect(lease1.granted).toBe(true);

    const leaseConflict = await callSwarm("acquire_lease", { holder: "worker-2", paths: ["organs/war-room.mjs"], ttlMs: 60_000 });
    expect(leaseConflict.ok).toBe(true);
    expect(leaseConflict.granted).toBe(false);
    expect(leaseConflict.warning).toBe(true);
    expect(leaseConflict.deadlockFree).toBe(true);
    expect((leaseConflict.conflicts as Array<{ heldBy: string }>)[0].heldBy).toBe("worker-1");

    const relLease = await callSwarm("release_lease", { leaseId: lease1.leaseId });
    expect(relLease.removed).toBe(1);
    const leaseAfterRelease = await callSwarm("acquire_lease", { holder: "worker-2", paths: ["organs/war-room.mjs"] });
    expect(leaseAfterRelease.granted).toBe(true);

    // 4. Serial preview-merge queue: clean merge succeeds & real conflict aborts with ZERO pollution on main
    const [cleanMerge, conflictMerge] = await Promise.all([
      callSwarm("preview_merge", { repoDir: gitRepo, targetRef: "feat-clean" }),
      callSwarm("preview_merge", { repoDir: gitRepo, targetRef: "feat-conflict" }),
    ]);
    expect(cleanMerge.ok).toBe(true);
    expect(cleanMerge.merged).toBe(true);
    expect(cleanMerge.clean).toBe(true);
    expect(cleanMerge.mainBranchUntouched).toBe(true);
    expect(cleanMerge.changedFiles).toContain("clean-addition.txt");

    expect(conflictMerge.ok).toBe(false);
    expect(conflictMerge.conflicted).toBe(true);
    expect(conflictMerge.aborted).toBe(true);
    expect(conflictMerge.mainBranchUntouched).toBe(true);
    expect(conflictMerge.conflictFiles).toContain("shared.txt");

    // Main branch HEAD, working tree status, and shared.txt must remain 100% untouched
    expect(gitSync(gitRepo, ["rev-parse", "HEAD"])).toBe(mainHeadLatest);
    expect(gitSync(gitRepo, ["status", "--porcelain"])).toBe("");
    expect(readFileSync(join(gitRepo, "shared.txt"), "utf8")).toBe(mainSharedLatest);

    // Release slots back to pool
    expect((await callSwarm("release_slot", { slotId: "branch-alpha" })).released).toBe(true);
    expect((await callSwarm("release_slot", { slotId: "branch-beta" })).released).toBe(true);
    expect((await callSwarm("release_slot", { slotId: "shadow-1", destroy: true })).released).toBe(true);

    // 5. best_of_n blind scoring selects the cleanest passing candidate
    const best = await callSwarm("best_of_n", {
      candidates: [
        { id: "cand-verbose", checksPassed: true, testsPassed: 10, testsTotal: 10, errors: 0, diffLines: 650 },
        { id: "cand-failing", checksPassed: false, testsPassed: 7, testsTotal: 10, errors: 2, diffLines: 120 },
        { id: "cand-clean", checksPassed: true, testsPassed: 10, testsTotal: 10, errors: 0, diffLines: 90 },
      ],
    });
    expect(best.ok).toBe(true);
    expect(best.blindMode).toBe(true);
    expect((best.winner as { candidateId: string }).candidateId).toBe("cand-clean");
  }, 40_000);
});
