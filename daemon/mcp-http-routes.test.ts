import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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

function runExoCli(args: string[], env: Record<string, string> = {}): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((done) => {
    execFile(
      process.execPath,
      [EXO_CLI, ...args],
      { cwd: REPO_ROOT, timeout: 10_000, windowsHide: true, env: { ...process.env, ...env } },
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
    const propBody = (await propRes.json()) as { ok: boolean; git?: { committed?: boolean } };
    expect(propBody.ok).toBe(true);
    expect(existsSync(join(exoHome, "cortex", ".git"))).toBe(true);
    expect(propBody.git?.committed).toBe(true);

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
    const cliStatus = await runExoCli(["status", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliStatus.code).toBe(0);
    expect((JSON.parse(cliStatus.stdout) as { ok: boolean; health: { port: number } }).health.port).toBe(daemon.port);

    const cliSearch = await runExoCli(["memory", "search", "一行 URL 直连", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliSearch.code).toBe(0);
    expect((JSON.parse(cliSearch.stdout) as { count: number }).count).toBeGreaterThanOrEqual(1);

    const cliDir = await runExoCli(["bus", "directory", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliDir.code).toBe(0);
    expect((JSON.parse(cliDir.stdout) as { borrowable: Array<{ capability: string }> }).borrowable.some((b) => b.capability === "organ.echo")).toBe(true);

    const cliBorrow = await runExoCli(["bus", "borrow", "organ.echo", "--dry-run", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliBorrow.code).toBe(0);
    expect((JSON.parse(cliBorrow.stdout) as { ok: boolean; dryRun: boolean }).dryRun).toBe(true);

    const cliPair = await runExoCli(["pair", "--json", "--runtime-file", daemon.runtimeFilePath]);
    expect(cliPair.code).toBe(0);
    const pairOut = JSON.parse(cliPair.stdout) as { ok: boolean; pairUri: string; usbUrl: string };
    expect(pairOut.ok).toBe(true);
    expect(pairOut.pairUri.startsWith("exo://pair?")).toBe(true);
    expect(pairOut.usbUrl).toBe(`http://127.0.0.1:${daemon.port}`);
  }, 20_000);
});
