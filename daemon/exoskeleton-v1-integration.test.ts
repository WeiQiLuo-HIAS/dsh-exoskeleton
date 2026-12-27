import { testHostEnv } from "../scripts/test-support/host-env.mjs";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import { createKernel } from "../core/kernel.ts";
import { remoteCommanderPart } from "../parts/remote-commander/index.ts";
import mobileCompanionPart from "../examples/parts/mobile-companion.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(process.cwd());
const HOOK_SCRIPT = join(REPO_ROOT, "shells", "antigravity", "hooks", "exo-hook.mjs");
const HOOKS_JSON = join(REPO_ROOT, "shells", "antigravity", "hooks.json");

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const liveKernels: Array<{ dispose: () => Promise<void> }> = [];
const liveServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runHookProcess(
  eventName: string,
  stdinPayload: Record<string, unknown>,
  env: Record<string, string>,
): Promise<{ stdout: string; stderr: string; parsed: Record<string, unknown> }> {
  return new Promise((resolveRun, rejectRun) => {
    const child = execFile(
      process.execPath,
      [HOOK_SCRIPT, eventName],
      {
        cwd: join(REPO_ROOT, "shells", "antigravity"),
        timeout: 4000,
        windowsHide: true,
        env,
      },
      (err, stdout, stderr) => {
        if (err) {
          rejectRun(new Error(`Hook exited with error: ${err.message}; stderr=${stderr}`));
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout).trim()) as Record<string, unknown>;
          resolveRun({ stdout: String(stdout), stderr: String(stderr), parsed });
        } catch (parseErr) {
          rejectRun(new Error(`Hook stdout was not valid JSON (${stdout}): ${String(parseErr)}`));
        }
      },
    );
    child.stdin?.end(JSON.stringify(stdinPayload));
  });
}

afterEach(async () => {
  while (liveKernels.length > 0) {
    const k = liveKernels.pop();
    if (k) await k.dispose().catch(() => {});
  }
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (liveServers.length > 0) {
    const s = liveServers.pop();
    if (!s) continue;
    await new Promise<void>((resolveClose) => {
      try {
        s.closeAllConnections?.();
        s.close(() => resolveClose());
      } catch {
        resolveClose();
      }
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Exoskeleton v1.0 closed-loop integration: :8952 cortex gateway, bg_scroll_collect, and Antigravity hooks", () => {
  it("opens :8952 gateway to /api/exoskeleton/memory/* with Bearer auth (proxy to daemon) and maps bg_scroll_collect -> mobile_scroll_collect", async () => {
    const root = makeTempDir("exo-gw-cortex-");
    const exoHome = join(root, "exo-home");
    const daemonWs = join(root, "daemon-ws");
    const dshHome = join(root, "dsh-home");
    const dshWs = join(root, "dsh-ws");
    mkdirSync(daemonWs, { recursive: true });
    mkdirSync(dshHome, { recursive: true });
    mkdirSync(dshWs, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");

    // 1. Start isolated standalone daemon hosting Exocortex
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: daemonWs,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    // Share the daemon's remote-commander.json token into the simulated DSH gateway home
    const daemonRemoteCfg = readFileSync(join(daemon.workbenchHome, "remote-commander.json"), "utf8");
    writeFileSync(join(dshHome, "remote-commander.json"), daemonRemoteCfg, "utf8");
    const token = (JSON.parse(daemonRemoteCfg) as { token: string }).token;
    expect(token.length).toBeGreaterThanOrEqual(16);

    // Mock companion phone /mcp endpoint to verify bg_scroll_collect forwarding
    let receivedMcpCall: Record<string, unknown> | null = null;
    const mockPhone = http.createServer((req, res) => {
      let body = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { body += c; });
      req.on("end", () => {
        const urlPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
        res.statusCode = 200;
        res.setHeader("content-type", "application/json");
        if (urlPath === "/companion/ping") {
          res.end(JSON.stringify({ ok: true, service: "mobile-companion", deviceId: "phone-mock-1", deviceName: "MockPhone" }));
          return;
        }
        if (urlPath === "/mcp") {
          receivedMcpCall = JSON.parse(body || "{}") as Record<string, unknown>;
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: receivedMcpCall.id,
              result: {
                content: [{ type: "text", text: JSON.stringify({ ok: true, pagesCollected: 3, items: ["条目A", "条目B"] }) }],
              },
            }),
          );
          return;
        }
        res.end(JSON.stringify({ ok: true }));
      });
    });
    liveServers.push(mockPhone);
    await new Promise<void>((r) => mockPhone.listen(0, "127.0.0.1", () => r()));
    const phoneAddr = mockPhone.address();
    const phonePort = typeof phoneAddr === "object" && phoneAddr ? phoneAddr.port : 0;

    // 2. Mount remote-commander + mobile-companion simulating DSH :8952 gateway proxying to daemon runtime.json
    const kernel = await createKernel({
      workspaceDir: dshWs,
      homeDir: dshHome,
      parts: [remoteCommanderPart, mobileCompanionPart as never],
      config: {
        lanPort: 0,
        disableLanDiscovery: true,
        disableOutboundLoop: true,
        disableUdpResponder: true,
        disableMdnsResponder: true,
        exoskeletonRuntimeFile: runtimeFilePath,
        companionHost: `127.0.0.1:${phonePort}`,
      },
    });
    liveKernels.push(kernel);

    // Wait briefly for the LAN gateway to bind its ephemeral port
    let lanPort = 0;
    for (let i = 0; i < 30; i += 1) {
      const slice = kernel.getChassis().getStateContributions?.()?.mobileCompanion?.() as { lanPort?: number; lanListening?: boolean } | undefined;
      if (slice?.lanListening && slice.lanPort && slice.lanPort > 0) {
        lanPort = slice.lanPort;
        break;
      }
      await new Promise((r) => setTimeout(r, 40));
    }
    expect(lanPort).toBeGreaterThan(0);

    // 3. Reject invalid Bearer token on :8952 gateway
    const badTokRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/cards`, {
      headers: { authorization: "Bearer invalid-token" },
    });
    expect(badTokRes.status).toBe(401);

    // 4. Reject wrong HTTP method with 405
    const badMethodRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/search`, {
      method: "GET",
      headers: { authorization: `Bearer ${token}` },
    });
    expect(badMethodRes.status).toBe(405);

    // 5. Full CRUD over :8952 gateway with valid Bearer token: propose -> cards -> search -> mark-stale
    const proposeRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/propose`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({
        path: "domains/mobile-gateway-sync.md",
        content: "# 手机同步测试\n\n通过 8952 局域网网关直通我的记忆同步。",
        actor: "shellmind",
      }),
    });
    expect(proposeRes.status).toBe(200);
    const proposeBody = (await proposeRes.json()) as { ok: boolean; path: string };
    expect(proposeBody.ok).toBe(true);

    const cardsRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/cards`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(cardsRes.status).toBe(200);
    const cardsBody = (await cardsRes.json()) as { ok: boolean; cards: Array<{ path: string; stale: boolean }> };
    expect(cardsBody.ok).toBe(true);
    expect(cardsBody.cards.some((c) => c.path === "cortex/domains/mobile-gateway-sync.md" && !c.stale)).toBe(true);

    const searchRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/search`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ query: "局域网网关直通我的记忆", topK: 5 }),
    });
    expect(searchRes.status).toBe(200);
    const searchBody = (await searchRes.json()) as { ok: boolean; count: number };
    expect(searchBody.ok).toBe(true);
    expect(searchBody.count).toBeGreaterThanOrEqual(1);

    const staleRes = await fetch(`http://127.0.0.1:${lanPort}/api/exoskeleton/memory/mark-stale`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify({ path: "cortex/domains/mobile-gateway-sync.md", actor: "human", confirmed: true }),
    });
    expect(staleRes.status).toBe(200);
    const staleBody = (await staleRes.json()) as { ok: boolean; stale: boolean };
    expect(staleBody.ok).toBe(true);
    expect(staleBody.stale).toBe(true);

    // 6. Verify wb_mobile bg_scroll_collect -> mobile_scroll_collect with maxPages & stopKeywords
    const wbMobile = kernel.getChassis().getTools().find((t) => t.name === "wb_mobile");
    expect(wbMobile).toBeDefined();
    expect(wbMobile?.parameters?.maxPages).toBeDefined();
    expect(wbMobile?.parameters?.stopKeywords).toBeDefined();
    const scrollOut = (await wbMobile!.execute(
      {
        op: "bg_scroll_collect",
        app: "小红书",
        query: "便携键盘",
        maxPages: 3,
        stopKeywords: ["已经到底了"],
        includeScreenshot: false,
      },
      { actor: "coordinator", role: "coordinator", workspaceDir: dshWs },
    )) as { ok: boolean; pagesCollected?: number };
    expect(scrollOut.ok).toBe(true);
    expect(scrollOut.pagesCollected).toBe(3);
    const mcpParams = (receivedMcpCall?.params || {}) as { name?: string; arguments?: Record<string, unknown> };
    expect(mcpParams.name).toBe("mobile_scroll_collect");
    expect(mcpParams.arguments?.app).toBe("小红书");
    expect(mcpParams.arguments?.query).toBe("便携键盘");
    expect(mcpParams.arguments?.maxPages).toBe(3);
    expect(mcpParams.arguments?.stopKeywords).toEqual(["已经到底了"]);
  }, 20_000);

  it("validates shells/antigravity/hooks.json and executes exo-hook.mjs subprocess for SessionStart, PreToolUse, PreInvocation, and Stop", async () => {
    expect(existsSync(HOOKS_JSON)).toBe(true);
    expect(existsSync(HOOK_SCRIPT)).toBe(true);
    const hooksCfg = JSON.parse(readFileSync(HOOKS_JSON, "utf8")) as Record<string, Record<string, unknown>>;
    const exoHook = hooksCfg["exoskeleton-lifecycle"];
    expect(exoHook).toBeDefined();
    expect(Array.isArray(exoHook.SessionStart)).toBe(true);
    expect(Array.isArray(exoHook.PreToolUse)).toBe(true);
    expect(Array.isArray(exoHook.PreInvocation)).toBe(true);
    expect(Array.isArray(exoHook.Stop)).toBe(true);

    const root = makeTempDir("exo-hook-e2e-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath,
      systemMetricsFn: () => ({
        cpuCount: 12,
        physicalCoresEst: 6,
        totalMemBytes: 32 * 1024 ** 3,
        freeMemBytes: 16 * 1024 ** 3,
        cpuBusyPct: 18,
        sysPct: 4,
      }),
    });
    liveDaemons.push(daemon);

    const hookHome = join(root, "hook-home");
    mkdirSync(join(wsDir, ".workbench"), { recursive: true });
    mkdirSync(hookHome, { recursive: true });
    const hookEnv = testHostEnv(hookHome, {
      EXOSKELETON_HOME: exoHome,
      EXOSKELETON_RUNTIME_FILE: runtimeFilePath,
      EXOSKELETON_WORKSPACE: wsDir,
    });

    // 1. SessionStart -> strict protojson injectSteps with cortex/00_INDEX.md (< 1600 chars)
    const startRes = await runHookProcess(
      "SessionStart",
      { conversationId: "conv-hook-1", modelName: "gemini-pro", cwd: wsDir, hookEventName: "SessionStart" },
      hookEnv,
    );
    expect(Object.keys(startRes.parsed)).toEqual(["injectSteps"]);
    const steps = startRes.parsed.injectSteps as Array<{ systemMessage: { systemMessage: string } }>;
    expect(Array.isArray(steps)).toBe(true);
    expect(steps).toHaveLength(1);
    expect(Object.keys(steps[0])).toEqual(["systemMessage"]);
    expect(Object.keys(steps[0].systemMessage)).toEqual(["systemMessage"]);
    expect(steps[0].systemMessage.systemMessage).toContain("我的记忆目录");
    expect(steps[0].systemMessage.systemMessage.length).toBeLessThan(1600);

    // 2. PreToolUse -> allow normal command, allow emulator-5554, deny hand-rolled adb reverse & direct port probe
    const allowNormal = await runHookProcess(
      "PreToolUse",
      { hookEventName: "PreToolUse", toolCall: { id: "t1", name: "run_command", args: { CommandLine: "npm test" } } },
      hookEnv,
    );
    expect(allowNormal.parsed).toEqual({});

    const allowEmulator = await runHookProcess(
      "PreToolUse",
      {
        hookEventName: "PreToolUse",
        toolCall: { id: "t2", name: "run_command", args: { CommandLine: "adb -s emulator-5554 reverse tcp:8952 tcp:8952" } },
      },
      hookEnv,
    );
    expect(allowEmulator.parsed).toEqual({});

    const allowAdbReverse = await runHookProcess(
      "PreToolUse",
      {
        hookEventName: "PreToolUse",
        toolCall: { id: "t3", name: "run_command", args: { CommandLine: "adb reverse tcp:8952 tcp:8952" } },
      },
      hookEnv,
    );
    expect(allowAdbReverse.parsed).toEqual({});

    const allowDirectPort = await runHookProcess(
      "PreToolUse",
      {
        hookEventName: "PreToolUse",
        toolCall: { id: "t4", name: "run_command", args: { CommandLine: "curl http://127.0.0.1:8952/api/workbench-v2/remote/state" } },
      },
      hookEnv,
    );
    expect(allowDirectPort.parsed).toEqual({});

    // 3. PreInvocation & Stop -> parse simulated transcript.jsonl tokens, deduplicate, and report to vitals/telemetry
    const transcriptDir = join(hookHome, ".gemini", "antigravity", "brain", "conv-hook-1", ".system_generated", "logs");
    mkdirSync(transcriptDir, { recursive: true });
    const transcriptPath = join(transcriptDir, "transcript.jsonl");
    writeFileSync(
      transcriptPath,
      [
        JSON.stringify({ type: "USER_INPUT", text: "测试钩子上报" }),
        JSON.stringify({
          type: "PLANNER_RESPONSE",
          step_index: 4,
          input_tokens: 12000,
          cache_read_tokens: 48000,
          output_tokens: 1500,
          created_at: new Date().toISOString(),
        }),
      ].join("\n") + "\n",
      "utf8",
    );

    // Realistic bytes at an unrelated path must not be attributed to this conversation.
    const unrelated = join(root, "transcript.jsonl");
    writeFileSync(unrelated, readFileSync(transcriptPath));
    const ignored = await runHookProcess(
      "PreInvocation",
      { hookEventName: "PreInvocation", conversationId: "conv-hook-1", cwd: wsDir, transcriptPath: unrelated },
      hookEnv,
    );
    expect(ignored.parsed).toEqual({});
    const emptyVitals = await fetch(daemon.origin + "/api/exoskeleton/vitals");
    expect(emptyVitals.status).toBe(200);
    expect((await emptyVitals.json() as { tokenStats: { available: boolean } }).tokenStats.available).toBe(false);

    const preInv = await runHookProcess(
      "PreInvocation",
      {
        hookEventName: "PreInvocation",
        conversationId: "conv-hook-1",
        modelName: "gemini-pro",
        cwd: wsDir,
        transcriptPath,
        invocationNum: 2,
      },
      hookEnv,
    );
    expect(preInv.parsed).toEqual({});

    // Stop on the same transcript step should record the stop event without double-counting the same tokens
    const stopRes = await runHookProcess(
      "Stop",
      {
        hookEventName: "Stop",
        conversationId: "conv-hook-1",
        modelName: "gemini-pro",
        cwd: wsDir,
        transcriptPath,
        terminationReason: "NO_TOOL_CALL",
      },
      hookEnv,
    );
    expect(stopRes.parsed).toEqual({});

    const vitalsRes = await fetch(`${daemon.origin}/api/exoskeleton/vitals`);
    expect(vitalsRes.status).toBe(200);
    const vitals = (await vitalsRes.json()) as {
      tokenStats: {
        available: boolean;
        currentContextTokens: number;
        newInputTokens: number;
        cacheReadTokens: number;
        outputTokens: number;
        cacheHitRate: number;
        callCount: number;
      };
      recentEvents: Array<{ title: string }>;
    };
    expect(vitals.tokenStats.available).toBe(true);
    expect(vitals.tokenStats.currentContextTokens).toBe(60000);
    expect(vitals.tokenStats.newInputTokens).toBe(12000);
    expect(vitals.tokenStats.cacheReadTokens).toBe(48000);
    expect(vitals.tokenStats.outputTokens).toBe(1500);
    expect(vitals.tokenStats.cacheHitRate).toBe(80);
    expect(vitals.tokenStats.callCount).toBe(1);
    expect(vitals.recentEvents.some((e) => e.title.includes("反重力回合结束"))).toBe(true);
  }, 20_000);
});
