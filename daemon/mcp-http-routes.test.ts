import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startBorrowBridge } from "../shells/examples/borrow-bridge-template.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const REPO_ROOT = resolve(process.cwd());
const EXO_CLI = join(REPO_ROOT, "bin", "exo.mjs");

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runExoCli(home: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [EXO_CLI, ...args],
      { cwd: REPO_ROOT, timeout: 10_000, windowsHide: true, env: testHostEnv(home) },
      (err, stdout, stderr) => {
        done({ code: err ? Number((err as { code?: number }).code || 1) : 0, stdout: String(stdout || ""), stderr: String(stderr || "") });
      },
    );
  });
}

function spawnKillableProcess(): { pid: number; killAndWait: () => Promise<void> } {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 10000)"], { stdio: "ignore", windowsHide: true });
  const pid = child.pid ?? 0;
  return {
    pid,
    killAndWait: () => new Promise<void>((resolveExit) => {
      if (child.exitCode !== null || child.killed) { resolveExit(); return; }
      child.once("exit", () => resolveExit());
      try { child.kill("SIGKILL"); } catch { resolveExit(); }
    }),
  };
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

describe("Wave 1 closure: F4 dead PID pruning, B1 4-stage hygiene, B3 auto-git, B7 organ/call + HTTP MCP + exo CLI + borrow retrySafe guard", () => {
  it("prunes dead shell PIDs (ESRCH) from capabilities/directory/mobile/hosts and runtime.json while keeping live PIDs", async () => {
    const root = makeTempDir("exo-f4-pid-");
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

    const victim = spawnKillableProcess();
    cleanups.push(() => victim.killAndWait());
    expect(victim.pid).toBeGreaterThan(0);

    // Attach SSE listener to assert pruned shell.updated event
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

    // Register one live shell (current PID) and one initially alive shell that will be force-killed
    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hostId: "live-shell", hostName: "Live Shell", pid: process.pid, capabilities: ["mcp.tools"] }),
    });
    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hostId: "zombie-shell", hostName: "Zombie Shell", pid: victim.pid, capabilities: ["ui.sidePane"] }),
    });

    const beforeCaps = (await (await fetch(`${daemon.apiBase}/capabilities`)).json()) as { connectedShells: Array<{ hostId: string }> };
    expect(beforeCaps.connectedShells.some((s) => s.hostId === "zombie-shell")).toBe(true);

    // Force-kill victim process (simulating Windows hard kill without graceful unregister)
    await victim.killAndWait();

    // Trigger PID liveness sweep via GET /capabilities
    const capsRes = await fetch(`${daemon.apiBase}/capabilities`);
    const caps = (await capsRes.json()) as { connectedShells: Array<{ hostId: string }> };
    expect(caps.connectedShells.some((s) => s.hostId === "live-shell")).toBe(true);
    expect(caps.connectedShells.some((s) => s.hostId === "zombie-shell")).toBe(false);

    // Verify /capabilities/directory, /mobile/hosts, and runtime.json all reflect pruned state
    const dir = (await (await fetch(`${daemon.apiBase}/capabilities/directory`)).json()) as { hosts: Array<{ hostId: string }> };
    expect(dir.hosts.some((h) => h.hostId === "zombie-shell")).toBe(false);

    const mobHosts = (await (await fetch(`${daemon.origin}/api/exoskeleton/mobile/hosts`)).json()) as { hosts: Array<{ hostId: string }> };
    expect(mobHosts.hosts.some((h) => h.hostId === "zombie-shell")).toBe(false);

    const runtimeJson = JSON.parse(readFileSync(daemon.runtimeFilePath, "utf8")) as { shells: Record<string, unknown> };
    expect(runtimeJson.shells["live-shell"]).toBeTruthy();
    expect(runtimeJson.shells["zombie-shell"]).toBeUndefined();

    await new Promise((r) => setTimeout(r, 60));
    expect(sseChunks.join("")).toContain('"action":"pruned"');
  }, 20_000);

  it("executes 4-stage context hygiene (/memory/hygiene, /memory/handoff, /memory/blobs/:id) and auto-initializes cortex Git on write", async () => {
    const root = makeTempDir("exo-b1-b3-");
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

    // B3: Writing to cortex/ safely auto-initializes Git inside isolated cortexDir
    const propRes = await fetch(`${daemon.origin}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        path: "domains/b3-git-check.md",
        content: "# 自动 Git 留档核验\n\n写入即幂等初始化隔离目录 Git 仓库并提交。",
      }),
    });
    expect(propRes.status).toBe(200);
    const propBody = (await propRes.json()) as { ok: boolean; git?: { committed?: boolean; queued?: boolean } };
    expect(propBody.ok).toBe(true);
    expect(Boolean(propBody.git?.committed || propBody.git?.queued)).toBe(true);
    const gitDir = join(exoHome, "cortex", ".git");
    const deadline = Date.now() + 5000;
    while (!existsSync(gitDir) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 60));
    }
    expect(existsSync(gitDir)).toBe(true);

    // B1: POST /api/exoskeleton/memory/hygiene exercises Stage 1 + Stage 2 + Stage 3
    const hugeToolText = Array.from({ length: 180 }, (_, i) => `line-${i + 1}: 详细编译输出日志内容示例 payload_token_${i}`).join("\n");
    const hygieneRes = await fetch(`${daemon.origin}/api/exoskeleton/memory/hygiene`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        externalizeThresholdChars: 1000,
        keepRecentTurns: 2,
        minBatchTokens: 100,
        minMessageTokens: 40,
        includePrefixEnvelope: true,
        invariants: ["禁止修改生产主目录"],
        messages: [
          { role: "tool", toolName: "build_log", content: hugeToolText },
          { role: "assistant", thinking: "这是一段很长的历史思考链需要被 Stage 2 清理掉".repeat(20), content: "<thinking>旧内联思考</thinking>保留的正式结论" },
          { role: "tool", toolName: "old_grep", content: "历史搜索命中内容片段 ".repeat(90) },
          { role: "assistant", thinking: "最近一轮思考必须保留", content: "最新回复内容" },
          { role: "user", content: "继续下一步" },
        ],
      }),
    });
    expect(hygieneRes.status).toBe(200);
    const hyg = (await hygieneRes.json()) as {
      ok: boolean;
      stage1: { externalizedCount: number; blobs: Array<{ fileId: string; path: string }> };
      stage2: { cleared: boolean; clearedCount: number; savedTokens: number };
      stage3: { masked: boolean; maskedCount: number; savedTokens: number };
      totalSavedTokens: number;
      messages: Array<{ content?: string; thinking?: string; masked?: boolean; thinkingCleared?: boolean }>;
      prefixEnvelope?: { withinBudget: boolean };
    };
    expect(hyg.ok).toBe(true);
    expect(hyg.stage1.externalizedCount).toBe(1);
    expect(hyg.stage2.cleared).toBe(true);
    expect(hyg.stage2.clearedCount).toBe(1);
    expect(hyg.stage3.masked).toBe(true);
    expect(hyg.totalSavedTokens).toBeGreaterThan(200);
    expect(hyg.messages[1].thinking).toBeUndefined();
    expect(hyg.messages[1].content).toBe("保留的正式结论");
    expect(hyg.messages[3].thinking).toBe("最近一轮思考必须保留");
    expect(hyg.prefixEnvelope?.withinBudget).toBe(true);

    // Read externalized blob safely via GET /api/exoskeleton/memory/blobs/:id
    const blobId = hyg.stage1.blobs[0].fileId;
    const blobRes = await fetch(`${daemon.origin}/api/exoskeleton/memory/blobs/${encodeURIComponent(blobId)}?lineStart=1&lineEnd=5`);
    expect(blobRes.status).toBe(200);
    const blobBody = (await blobRes.json()) as { ok: boolean; fileId: string; content: string; totalLines: number };
    expect(blobBody.ok).toBe(true);
    expect(blobBody.fileId).toBe(blobId);
    expect(blobBody.totalLines).toBe(180);
    expect(blobBody.content).toContain("line-1:");
    expect(blobBody.content).toContain("line-5:");

    const badBlobRes = await fetch(`${daemon.origin}/api/exoskeleton/memory/blobs/..%2Fsecret`);
    expect(badBlobRes.status).toBe(400);

    // Stage 4: POST /api/exoskeleton/memory/handoff creates clean-loop packet & writes real tape anchor
    const handoffRes = await fetch(`${daemon.origin}/api/exoskeleton/memory/handoff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        goal: "完成第一波清虫与接线验收",
        invariants: ["严格隔离测试目录"],
        confirmedFacts: ["F3/F4/F5/F6 已修复"],
        nextActions: ["运行全量单测", "活体同步重启"],
        domain: "exoskeleton",
      }),
    });
    expect(handoffRes.status).toBe(200);
    const handoff = (await handoffRes.json()) as {
      ok: boolean;
      handoffId: string;
      tapeAnchor: { eventId: string; tapeFile: string };
      handoffPrompt: string;
    };
    expect(handoff.ok).toBe(true);
    expect(handoff.handoffId).toMatch(/^handoff-/);
    expect(handoff.tapeAnchor?.eventId).toBe(handoff.handoffId);
    expect(handoff.handoffPrompt).toContain("完成第一波清虫与接线验收");
    expect(handoff.handoffPrompt).toContain(handoff.tapeAnchor.eventId);
  }, 20_000);

  it("exposes L2 Streamable-HTTP MCP (/api/exoskeleton/mcp), exo_organ(call), L3 exo CLI, and borrow retrySafe idempotency guard", async () => {
    const root = makeTempDir("exo-b7-mcp-cli-");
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

    // 1. L2 Streamable-HTTP MCP: initialize -> tools/list (strictly 4 primitives) -> tools/call
    const initRes = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
    });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get("mcp-session-id")).toBeTruthy();
    const initJson = (await initRes.json()) as { result: { protocolVersion: string; serverInfo: { name: string } } };
    expect(initJson.result.protocolVersion).toBe("2025-03-26");
    expect(initJson.result.serverInfo.name).toBe("exoskeleton-core-mcp");

    const listRes = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }),
    });
    const listJson = (await listRes.json()) as { result: { tools: Array<{ name: string }> } };
    expect(listJson.result.tools.map((t) => t.name)).toEqual(["exo_memory", "exo_exec", "exo_bus", "exo_organ"]);

    // Call exo_memory(propose + search) over HTTP MCP
    const mcpPropose = (await (await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 3, method: "tools/call",
        params: { name: "exo_memory", arguments: { op: "propose", path: "domains/mcp-l2.md", content: "# L2 接入验证\n\n支持任意 MCP 客户端一行 URL 直连。" } },
      }),
    })).json()) as { result: { structuredContent: { ok: boolean } } };
    expect(mcpPropose.result.structuredContent.ok).toBe(true);

    const mcpSearch = (await (await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 4, method: "tools/call",
        params: { name: "exo_memory", arguments: { op: "search", query: "一行 URL 直连" } },
      }),
    })).json()) as { result: { structuredContent: { data: { count: number } } } };
    expect(mcpSearch.result.structuredContent.data.count).toBeGreaterThanOrEqual(1);

    // 2. exo_organ(op="call") dispatches both kernel tool/part and external borrow-bus organ
    const kernelOrganCall = (await (await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 5, method: "tools/call",
        params: { name: "exo_organ", arguments: { op: "call", organId: "wb_ticket", action: "snapshot", args: {} } },
      }),
    })).json()) as { result: { isError?: boolean; structuredContent: { ok: boolean; via: string } } };
    expect(kernelOrganCall.result.isError).not.toBe(true);
    expect(kernelOrganCall.result.structuredContent.ok).toBe(true);
    expect(kernelOrganCall.result.structuredContent.via).toBe("kernel_organ");

    const bridge = await startBorrowBridge({
      hostId: "organ-echo-bridge",
      hostName: "扩展器官回声桥",
      capabilityId: "organ.echo",
      runtimeFilePath: daemon.runtimeFilePath,
    });
    cleanups.push(() => bridge.stop());

    const busOrganCall = (await (await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0", id: 6, method: "tools/call",
        params: { name: "exo_organ", arguments: { op: "call", organId: "organ.echo", action: "echo", args: { ping: "pong" }, task: "器官总线直呼" } },
      }),
    })).json()) as { result: { isError?: boolean; structuredContent: { ok: boolean; via: string; borrowed: boolean; reply: string } } };
    expect(busOrganCall.result.isError).not.toBe(true);
    expect(busOrganCall.result.structuredContent.ok).toBe(true);
    expect(busOrganCall.result.structuredContent.via).toBe("borrow_bus");
    expect(busOrganCall.result.structuredContent.borrowed).toBe(true);
    expect(busOrganCall.result.structuredContent.reply).toContain("器官总线直呼");

    // 3. Borrow idempotency guard: hanging/broken provider returns retrySafe=false for side-effect requests and retrySafe=true for idempotent=true
    const flakyServer = http.createServer((_req, res) => {
      res.destroy();
    });
    await new Promise<void>((r) => flakyServer.listen(0, "127.0.0.1", () => r()));
    cleanups.push(() => new Promise<void>((r) => flakyServer.close(() => r())));
    const flakyPort = (flakyServer.address() as { port: number }).port;

    await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "flaky-organ",
        hostName: "断连测试桥",
        provides: [{ id: "flaky.write", mode: "rpc", endpoint: `http://127.0.0.1:${flakyPort}/rpc` }],
      }),
    });

    const sideEffectBorrow = (await (await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "flaky.write", action: "mutate", fromHost: "test" }),
    })).json()) as { ok: boolean; retrySafe: boolean; idempotent: boolean; error: string };
    expect(sideEffectBorrow.ok).toBe(false);
    expect(sideEffectBorrow.idempotent).toBe(false);
    expect(sideEffectBorrow.retrySafe).toBe(false);
    expect(sideEffectBorrow.error).toContain("retrySafe=false");

    const idempotentBorrow = (await (await fetch(`${daemon.apiBase}/bus/borrow`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ capability: "flaky.write", action: "read", idempotent: true, fromHost: "test" }),
    })).json()) as { ok: boolean; retrySafe: boolean; idempotent: boolean };
    expect(idempotentBorrow.ok).toBe(false);
    expect(idempotentBorrow.idempotent).toBe(true);
    expect(idempotentBorrow.retrySafe).toBe(true);

    // 4. L3 bin/exo.mjs CLI roundtrip against isolated runtime.json
    const cliStatus = await runExoCli(exoHome, ["status", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliStatus.code).toBe(0);
    expect((JSON.parse(cliStatus.stdout) as { ok: boolean; health: { port: number } }).health.port).toBe(daemon.port);

    const cliSearch = await runExoCli(exoHome, ["memory", "search", "一行 URL 直连", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliSearch.code).toBe(0);
    expect((JSON.parse(cliSearch.stdout) as { count: number }).count).toBeGreaterThanOrEqual(1);

    const cliDir = await runExoCli(exoHome, ["bus", "directory", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliDir.code).toBe(0);
    expect((JSON.parse(cliDir.stdout) as { borrowable: Array<{ capability: string }> }).borrowable.some((b) => b.capability === "organ.echo")).toBe(true);

    const cliBorrow = await runExoCli(exoHome, ["bus", "borrow", "organ.echo", "--dry-run", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliBorrow.code).toBe(0);
    expect((JSON.parse(cliBorrow.stdout) as { ok: boolean; dryRun: boolean }).dryRun).toBe(true);

    const cliPair = await runExoCli(exoHome, ["pair", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliPair.code).toBe(0);
    const pairOut = JSON.parse(cliPair.stdout) as { ok: boolean; pairUri: string; usbUrl: string };
    expect(pairOut.ok).toBe(true);
    expect(pairOut.pairUri.startsWith("exo://pair?")).toBe(true);
    expect(pairOut.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
  }, 20_000);

  it("wires exo_exec(undo), exo_bus(assets & compact sessions), 1-field save_preference visibility, and project-team host observers without guessing session identity", async () => {
    const root = makeTempDir("exo-p04-p15-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws-ergo");
    mkdirSync(wsDir, { recursive: true });
    writeFileSync(join(wsDir, "notes.txt"), "version-one\n", "utf8");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      disableHostProcessDiscovery: true,
    });
    liveDaemons.push(daemon);

    const mcpCall = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: Math.floor(Math.random() * 100000), method: "tools/call", params: { name, arguments: args } }),
      });
      return ((await res.json()) as { result: { isError?: boolean; content?: Array<{ text?: string }>; structuredContent: any } }).result;
    };

    // 1. exo_exec(op="undo") non-Git snapshot -> mutate -> list -> revert roundtrip
    const snap = await mcpCall("exo_exec", {
      op: "undo",
      undoOp: "snapshot",
      workspaceDir: wsDir,
      filePath: "notes.txt",
      note: "修改前留底",
    });
    expect(snap.isError).not.toBe(true);
    expect(snap.structuredContent.ok).toBe(true);
    const snapId = snap.structuredContent.snapshot?.snapshotId;
    expect(snapId).toBeTruthy();

    writeFileSync(join(wsDir, "notes.txt"), "version-two-corrupted\n", "utf8");
    const undoList = await mcpCall("exo_exec", { op: "undo", undoOp: "list", workspaceDir: wsDir });
    expect(undoList.isError).not.toBe(true);
    expect(undoList.structuredContent.canUndo).toBe(true);
    expect(undoList.structuredContent.snapshots.some((s: any) => s.snapshotId === snapId)).toBe(true);

    const reverted = await mcpCall("exo_exec", { op: "undo", undoOp: "revert", workspaceDir: wsDir, snapshotId: snapId });
    expect(reverted.isError).not.toBe(true);
    expect(reverted.structuredContent.ok).toBe(true);
    expect(readFileSync(join(wsDir, "notes.txt"), "utf8")).toBe("version-one\n");

    // 2. exo_bus(op="assets") compact default + refresh=true
    const assetsCompact = await mcpCall("exo_bus", { op: "assets" });
    expect(assetsCompact.isError).not.toBe(true);
    expect(assetsCompact.structuredContent.ok).toBe(true);
    expect(assetsCompact.structuredContent.compact).toBe(true);

    const assetsRefreshed = await mcpCall("exo_bus", { op: "assets", refresh: true });
    expect(assetsRefreshed.isError).not.toBe(true);
    expect(assetsRefreshed.structuredContent.ok).toBe(true);
    expect(assetsRefreshed.structuredContent.refreshed).toBe(true);

    // 3. exo_bus(op="sessions") compact default (< 4 KB) vs full=true
    const sessionsCompact = await mcpCall("exo_bus", { op: "sessions" });
    expect(sessionsCompact.isError).not.toBe(true);
    expect(sessionsCompact.structuredContent.compact).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(sessionsCompact.structuredContent), "utf8")).toBeLessThan(4096);
    const sessionsQueried = await mcpCall("exo_bus", { op: "sessions", query: "not-matching-anything-xyz", limit: 5 });
    expect(sessionsQueried.isError).not.toBe(true);
    expect(sessionsQueried.structuredContent.compact).toBe(true);
    expect(sessionsQueried.structuredContent.query).toBe("not-matching-anything-xyz");
    expect(Array.isArray(sessionsQueried.structuredContent.sessions)).toBe(true);
    expect(sessionsQueried.structuredContent.sessions.length).toBe(0);
    for (const h of sessionsQueried.structuredContent.hosts || []) {
      expect(h.models).toBeUndefined();
    }
    expect(Buffer.byteLength(JSON.stringify(sessionsQueried.structuredContent), "utf8")).toBeLessThan(1200);
    const sessionsFull = await mcpCall("exo_bus", { op: "sessions", full: true });
    expect(sessionsFull.isError).not.toBe(true);
    expect(sessionsFull.structuredContent.compact).toBeUndefined();

    // 4. P1-5: 1-field save_preference (auto title + dedup) visible in project_resume & manifest?compact=1
    const pref1 = await mcpCall("exo_memory", {
      op: "save_preference",
      rule: "中文沟通一律平实直接，不用感叹号，也不要堆砌工程黑话术语",
    });
    expect(pref1.isError).not.toBe(true);
    expect(pref1.structuredContent.ok).toBe(true);
    expect(pref1.structuredContent.preference.title).toBe("中文沟通一律平实直接，不用感叹号，也不要堆砌工程");
    const prefId1 = pref1.structuredContent.id;

    const prefDup = await mcpCall("exo_memory", {
      op: "save_preference",
      rule: "中文沟通一律平实直接，不用感叹号，也不要堆砌工程黑话术语",
    });
    expect(prefDup.isError).not.toBe(true);
    expect(prefDup.structuredContent.id).toBe(prefId1);
    expect(prefDup.structuredContent.deduplicated).toBe(true);

    const resumeRes = await mcpCall("exo_exec", { op: "project_resume", workspaceDir: wsDir });
    expect(resumeRes.isError).not.toBe(true);
    expect(resumeRes.structuredContent.activePreferences.some((p: any) => p.id === prefId1)).toBe(true);

    const compactManifest = await (await fetch(`${daemon.origin}/api/exoskeleton/agent/manifest?compact=1&workspaceDir=${encodeURIComponent(wsDir)}`)).json() as any;
    expect(compactManifest.ok).toBe(true);
    expect(compactManifest.compact).toBe(true);
    expect(compactManifest.liveSnapshot.activePreferences.some((p: any) => p.id === prefId1)).toBe(true);

    // 5. P0-1: report_devices allowed read-only without sessionId, duplicate matching action stripped,
    // and unique active Antigravity root session auto-resolved (while >1 active sessions cleanly rejected 409)
    const devRead = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "report_devices",
        workspaceDir: wsDir,
        actor: "antigravity",
        args: { action: "report_devices" },
      }),
    });
    expect(devRead.status).toBe(200);
    const devBody = (await devRead.json()) as any;
    expect(devBody.ok).toBe(true);
    expect(Array.isArray(devBody.data?.report?.devices)).toBe(true);

    // Telemetry is not a caller identity, even if exactly one host thread is active.
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: "11111111-1111-4111-8111-111111111111",
        cwd: wsDir,
      }),
    });
    const statusRes = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "status",
        workspaceDir: wsDir,
        actor: "antigravity",
        args: { action: "status" },
      }),
    });
    const statusJson = (await statusRes.json()) as any;
    expect(statusJson.ok).toBe(true);
    expect(statusJson.data.alignmentScope).toBe("host");
    const dirRef = statusJson.data.directionRef;

    const alignAuto = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "align",
        workspaceDir: wsDir,
        actor: "antigravity",
        args: { directionRef: dirRef, requestId: "req-auto-sid-1", note: "宿主级对齐不自动归入遥测会话" },
      }),
    });
    expect(alignAuto.status).toBe(200);
    expect((await alignAuto.json() as any).ok).toBe(true);

    // A second active root also has no effect on a host-level observer.
    await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        conversationId: "22222222-2222-4222-8222-222222222222",
        cwd: wsDir,
      }),
    });
    const ambiguousRoom = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        organId: "project-team",
        action: "room_history",
        workspaceDir: wsDir,
        actor: "antigravity",
        args: {},
      }),
    });
    expect(ambiguousRoom.status).toBe(200);
    const ambBody = (await ambiguousRoom.json()) as any;
    expect(ambBody.ok).toBe(true);
    expect(ambBody.candidateSessionIds).toBeUndefined();
    expect(ambBody.data.room.messages).toEqual([expect.objectContaining({
      kind:"align", self:false, targets:[], text:"宿主级对齐不自动归入遥测会话"
    })]);
    expect(JSON.stringify(ambBody)).not.toContain("22222222-2222-4222-8222-222222222222");
    expect(ambBody.data.room.participants?.some((p:any) => p.self || p.address)).toBeFalsy();
    const unsigned = await fetch(`${daemon.origin}/api/exoskeleton/organ/call`, {
      method:"POST", headers:{"content-type":"application/json"},
      body:JSON.stringify({organId:"project-team", action:"room_send",workspaceDir:wsDir,
        actor:"antigravity", args:{requestId:"without-origin",text:"must not deliver"}})
    });
    const unsignedBody = await unsigned.json() as any;
    expect(unsignedBody.ok).toBe(false);
    expect(unsignedBody.candidateSessionIds).toBeUndefined();
  }, 25_000);

  it("supports debureaucratized ergonomic MCP shortcuts, strict conflict checks, team-swarm MCP, and snapshot root guard", async () => {
    const root = makeTempDir("exo-ergo-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws-ergo");
    const plainDesktopDir = join(root, "plain-desktop");
    mkdirSync(wsDir, { recursive: true });
    mkdirSync(plainDesktopDir, { recursive: true });
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
    });
    liveDaemons.push(daemon);

    let seq = 1;
    const mcpCall = async (name: string, args: Record<string, unknown>) => {
      const r = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: seq++, method: "tools/call", params: { name, arguments: args } }),
      });
      return ((await r.json()) as { result: any }).result;
    };

    // 1. undo(snapshot) auto-infers workspaceDir from absolute filePath (including binary .docx)
    const reportPath = join(plainDesktopDir, "报告.docx");
    writeFileSync(reportPath, Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x06, 0x00]));
    const autoSnap = await mcpCall("exo_exec", { op: "undo", undoOp: "snapshot", filePath: reportPath, note: "桌面改前留底" });
    expect(autoSnap.isError).not.toBe(true);
    expect(autoSnap.structuredContent.ok).toBe(true);

    // System root guard blocks auto-inferring protected OS paths
    const blockedRoot = await mcpCall("exo_exec", { op: "undo", undoOp: "snapshot", filePath: "C:\\Windows\\win.ini" });
    expect(blockedRoot.isError).toBe(true);
    expect(blockedRoot.content[0].text).toContain("拒绝自动定位");

    // 2. exo_organ infers op="call" from organId, wb_ticket accepts list, wb_plan(annotate) accepts content, wb_submit flat keys work
    const ticketList = await mcpCall("exo_organ", { organId: "wb_ticket", action: "list", workspaceDir: wsDir });
    expect(ticketList.isError).not.toBe(true);
    expect(ticketList.structuredContent.ok).toBe(true);

    await mcpCall("exo_organ", { organId: "wb_plan", action: "commit", workspaceDir: wsDir, id: "sec-ergo", title: "易用性验证节", summary: "验证宽容别名" });
    const ann = await mcpCall("exo_organ", { organId: "wb_plan", action: "annotate", workspaceDir: wsDir, nodeId: "sec-ergo", content: "传 content 也能记批注" });
    expect(ann.isError).not.toBe(true);

    // Top-level vs args conflict must reject loudly rather than silently overwriting
    const conflictAnn = await mcpCall("exo_organ", {
      organId: "wb_plan",
      action: "annotate",
      workspaceDir: wsDir,
      nodeId: "sec-ergo",
      text: "顶层正文",
      args: { text: "内层不同正文" },
    });
    expect(conflictAnn.isError).toBe(true);
    expect(conflictAnn.content[0].text).toContain("值不一致");

    const qTick = await mcpCall("exo_organ", { organId: "wb_ticket", action: "quick", workspaceDir: wsDir, title: "验证平铺交卷", goal: "检查 wb_submit 顶层平铺参数" });
    const qTid = qTick.structuredContent.data?.ticketId;
    expect(qTid).toBeTruthy();
    await mcpCall("exo_organ", { organId: "wb_ticket", action: "start", workspaceDir: wsDir, ticketId: qTid });
    const flatSub = await mcpCall("exo_organ", { organId: "wb_submit", workspaceDir: wsDir, ticketId: qTid, usageGuide: "平铺提交的使用说明" });
    expect(flatSub.isError).not.toBe(true);

    // 3. exo_bus missing op with actionable fields returns clear error instead of silent status
    const missingBusOp = await mcpCall("exo_bus", { targetSessionId: "00000000-0000-4000-8000-000000000001", message: "测试漏传 op" });
    expect(missingBusOp.isError).toBe(true);
    expect(missingBusOp.content[0].text).toContain("send_session");

    // 4. team-swarm directly callable via exo_organ(organId="team-swarm", action="list")
    const swarmList = await mcpCall("exo_organ", { organId: "team-swarm", action: "list" });
    expect(swarmList.isError).not.toBe(true);
    expect(swarmList.structuredContent.ok).toBe(true);
    expect(Array.isArray(swarmList.structuredContent.data?.rooms)).toBe(true);

    // 5. Symmetric undo(list) via absolute filePath + multi-image preview via items[] without primary filePath + autoSwitch
    const autoList = await mcpCall("exo_exec", { op: "undo", undoOp: "list", filePath: reportPath });
    expect(autoList.isError).not.toBe(true);
    expect(autoList.structuredContent.ok).toBe(true);

    const fig1 = join(wsDir, "fig1.png");
    const fig2 = join(wsDir, "fig2.png");
    const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=", "base64");
    writeFileSync(fig1, tinyPng);
    writeFileSync(fig2, tinyPng);
    const itemsPreview = await mcpCall("exo_exec", {
      op: "preview",
      previewOp: "register",
      workspaceDir: wsDir,
      label: "多图直出验证",
      items: [{ path: fig1, label: "图1" }, { path: "fig2.png", label: "图2" }],
    });
    expect(itemsPreview.isError).not.toBe(true);
    expect(itemsPreview.structuredContent.data?.autoSwitched).toBe(true);
    expect(itemsPreview.structuredContent.data?.currentVersionId).toBe(itemsPreview.structuredContent.data?.versionId);

    // 6. tools/list schema for exo_organ omits required:["op"] and exposes flat properties (ticketId, draftId, to, roomId)
    const listResp = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: seq++, method: "tools/list", params: {} }),
    });
    const toolsList = ((await listResp.json()) as any).result.tools as Array<any>;
    const organTool = toolsList.find((t) => t.name === "exo_organ");
    expect(organTool.inputSchema.required).toBeUndefined();
    expect(organTool.inputSchema.properties.ticketId).toBeTruthy();
    expect(organTool.inputSchema.properties.draftId).toBeTruthy();
    expect(organTool.inputSchema.properties.to).toBeTruthy();
    expect(organTool.inputSchema.properties.roomId).toBeTruthy();
  }, 20_000);
});
