import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter } from "./server.mjs";
import { renderStandaloneConsoleHtml, renderStandaloneHtml } from "./standalone-ui.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";

const tempDirs: string[] = [];
const liveServers: http.Server[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function runGitSync(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      GIT_TERMINAL_PROMPT: "0",
      GIT_EDITOR: "true",
    },
  });
}

async function startTestHttpServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
  const server = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  liveServers.push(server);
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  webServer.setAddress("127.0.0.1", port);
  return { server, port, origin: `http://127.0.0.1:${port}` };
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const s = liveServers.pop();
    if (!s) continue;
    await new Promise<void>((resolveClose) => {
      try {
        if (typeof s.closeAllConnections === "function") s.closeAllConnections();
        s.close(() => resolveClose());
      } catch {
        resolveClose();
      }
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (!dir) continue;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch { /* ignore transient Windows file lock */ }
  }
});

describe("Human Cockpit v1: vitals, onboarding auto-detect, safe Git undo, and standalone UI", () => {
  it("serves real vitals without fabricating green status or fake token numbers, records live loopback probes, and aggregates telemetry", async () => {
    const webServer = createHttpWebServerAdapter();
    let healthStatusCode = 200;
    let activeTickets: Array<{ status: string }> = [];

    webServer.register({
      kind: "exact",
      path: "/health",
      handler: (_req: unknown, res: http.ServerResponse) => {
        res.statusCode = healthStatusCode;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ ok: healthStatusCode === 200 }));
      },
    });

    let serverPort = 0;
    const dispose = mountVitalsRoutes(webServer, {
      startedAtMs: Date.now() - 5000,
      getPort: () => serverPort,
      getConnectedShells: () => [
        { hostId: "antigravity", hostName: "Antigravity", connected: true, capabilities: ["ui.sidePane"] },
      ],
      getStateSnapshot: () => ({
        tickets: activeTickets,
        timeline: [
          { id: "ev-1", title: "工作区加载完成", detail: "已同步 16 个零件", at: new Date().toISOString(), kind: "info" },
        ],
      }),
      workspaceDir: "",
    });

    const { port, origin } = await startTestHttpServer(webServer);
    serverPort = port;

    try {
      // 1. Initial GET /api/exoskeleton/vitals -> honest idle state, empty latencyHistory, unavailable tokenStats
      const initRes = await fetch(`${origin}/api/exoskeleton/vitals`);
      expect(initRes.status).toBe(200);
      const initBody = (await initRes.json()) as Record<string, unknown>;
      expect(initBody.ok).toBe(true);
      expect(initBody.status).toBe("idle");
      expect(initBody.port).toBe(port);
      expect(typeof initBody.uptimeSec).toBe("number");
      expect((initBody.uptimeSec as number)).toBeGreaterThanOrEqual(4);
      expect(typeof initBody.memoryMb).toBe("number");
      expect((initBody.memoryMb as number)).toBeGreaterThan(0);
      expect(initBody.activeTasksCount).toBe(0);
      expect(initBody.latencyHistory).toEqual([]);
      const initTok = initBody.tokenStats as Record<string, unknown>;
      expect(initTok.available).toBe(false);
      expect(initTok.message).toContain("等待客户端上报");
      expect(initTok.sessionTotalTokens).toBeNull();

      // 2. Real loopback probe via POST /api/exoskeleton/vitals/probe
      const probeRes = await fetch(`${origin}/api/exoskeleton/vitals/probe`, { method: "POST" });
      expect(probeRes.status).toBe(200);
      const probeBody = (await probeRes.json()) as {
        ok: boolean;
        sample: { ok: boolean; ms: number; statusCode: number };
        latencyHistory: Array<{ ok: boolean; ms: number }>;
        latencySummary: { currentMs: number; avgMs: number; availabilityPct: number; sampleCount: number };
      };
      expect(probeBody.ok).toBe(true);
      expect(probeBody.sample.ok).toBe(true);
      expect(probeBody.sample.statusCode).toBe(200);
      expect(probeBody.sample.ms).toBeGreaterThan(0);
      expect(probeBody.latencyHistory).toHaveLength(1);
      expect(probeBody.latencySummary.availabilityPct).toBe(100);
      expect(probeBody.latencySummary.sampleCount).toBe(1);

      // 3. Real active task switches status from idle -> active
      activeTickets = [{ status: "in_progress" }, { status: "running" }];
      const activeRes = await fetch(`${origin}/api/exoskeleton/vitals`);
      const activeBody = (await activeRes.json()) as { status: string; activeTasksCount: number };
      expect(activeBody.status).toBe("active");
      expect(activeBody.activeTasksCount).toBe(2);

      // 4. Failed health probe switches status -> degraded (never fabricates green!)
      healthStatusCode = 503;
      const failProbeRes = await fetch(`${origin}/api/exoskeleton/vitals/probe`, { method: "POST" });
      const failProbeBody = (await failProbeRes.json()) as {
        sample: { ok: boolean; statusCode: number };
        vitals: { status: string; latencySummary: { availabilityPct: number } };
      };
      expect(failProbeBody.sample.ok).toBe(false);
      expect(failProbeBody.sample.statusCode).toBe(503);
      expect(failProbeBody.vitals.status).toBe("degraded");
      expect(failProbeBody.vitals.latencySummary.availabilityPct).toBe(50);

      // 5. Telemetry reporting turns tokenStats.available -> true with accurate cache hit calculation
      const telRes = await fetch(`${origin}/api/exoskeleton/vitals/telemetry`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          source: "antigravity",
          contextTokens: 42800,
          cacheReadTokens: 90000,
          newInputTokens: 10000,
          outputTokens: 5000,
          step: 12,
        }),
      });
      expect(telRes.status).toBe(200);
      const telBody = (await telRes.json()) as {
        ok: boolean;
        tokenStats: {
          available: boolean;
          currentContextTokens: number;
          sessionTotalTokens: number;
          todayTotalTokens: number;
          cacheHitRate: number;
          callCount: number;
        };
      };
      expect(telBody.ok).toBe(true);
      expect(telBody.tokenStats.available).toBe(true);
      expect(telBody.tokenStats.currentContextTokens).toBe(42800);
      expect(telBody.tokenStats.sessionTotalTokens).toBe(105000);
      expect(telBody.tokenStats.todayTotalTokens).toBe(105000);
      expect(telBody.tokenStats.cacheHitRate).toBe(90);
      expect(telBody.tokenStats.callCount).toBe(1);
    } finally {
      dispose();
    }
  });

  it("caps latencyHistory at 20 samples on repeated probes", async () => {
    const webServer = createHttpWebServerAdapter();
    let seq = 0;
    const dispose = mountVitalsRoutes(webServer, {
      startedAtMs: Date.now(),
      getPort: () => 12345,
      runProbeFn: async () => ({ ok: true, ms: 10 + (++seq), statusCode: 200 }),
    });
    const { origin } = await startTestHttpServer(webServer);
    try {
      let lastHistoryLen = 0;
      for (let i = 0; i < 24; i += 1) {
        const res = await fetch(`${origin}/api/exoskeleton/vitals/probe`, { method: "POST" });
        const body = (await res.json()) as { latencyHistory: Array<{ ms: number }> };
        lastHistoryLen = body.latencyHistory.length;
      }
      expect(lastHistoryLen).toBe(20);
    } finally {
      dispose();
    }
  });

  it("auto-detects local AI tools in an isolated detectEnv without scanning user files", async () => {
    const webServer = createHttpWebServerAdapter();
    const fakeHome = "/isolated/home";
    const agyPluginPath = join(fakeHome, ".gemini", "config", "plugins", "exoskeleton-shell", "plugin.json");

    const dispose = mountVitalsRoutes(webServer, {
      getConnectedShells: () => [{ hostId: "dsh", hostName: "DeepSeek Harness", connected: true }],
      detectEnv: {
        homeDir: fakeHome,
        env: {},
        pathExists: (p: string) => p === agyPluginPath,
        which: (cmd: string) => cmd === "claude",
        mobilePeers: [{ id: "phone-1", name: "ShellMind", online: true }],
      },
    });
    const { origin } = await startTestHttpServer(webServer);

    try {
      const res = await fetch(`${origin}/api/exoskeleton/onboarding/detect`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as {
        ok: boolean;
        totalDetected: number;
        totalConnected: number;
        summary: string;
        items: Array<{ id: string; detected: boolean; connected: boolean; pluginReady: boolean; tier: string }>;
      };
      expect(body.ok).toBe(true);
      expect(body.totalDetected).toBe(4);
      expect(body.totalConnected).toBe(2); // dsh + mobile online
      expect(body.summary).toContain("4");

      const byId = Object.fromEntries(body.items.map((x) => [x.id, x]));
      expect(byId.antigravity.detected).toBe(true);
      expect(byId.antigravity.pluginReady).toBe(true);
      expect(byId.antigravity.tier).toBe("L1");
      expect(byId.dsh.connected).toBe(true);
      expect(byId["claude-code"].detected).toBe(true);
      expect(byId["claude-code"].tier).toBe("L2");
      expect(byId.codex.detected).toBe(false);
      expect(byId.shellmind.detected).toBe(true);
      expect(byId.shellmind.connected).toBe(true);
    } finally {
      dispose();
    }
  });

  it("reports zero detected tools honestly in an empty isolated environment", async () => {
    const webServer = createHttpWebServerAdapter();
    const dispose = mountVitalsRoutes(webServer, {
      getConnectedShells: () => [],
      detectEnv: {
        homeDir: "/empty/home",
        env: {},
        pathExists: () => false,
        which: () => false,
        mobilePeers: [],
      },
    });
    const { origin } = await startTestHttpServer(webServer);
    try {
      const res = await fetch(`${origin}/api/exoskeleton/onboarding/detect`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; totalDetected: number; totalConnected: number; items: Array<{ detected: boolean }> };
      expect(body.ok).toBe(true);
      expect(body.totalDetected).toBe(0);
      expect(body.totalConnected).toBe(0);
      expect(body.items.every((i) => i.detected === false)).toBe(true);
    } finally {
      dispose();
    }
  });

  it("handles non-Git workspace gracefully and performs safe Git undo with dirty-worktree protection", async () => {
    // Part A: Non-Git temp directory
    const plainDir = makeTempDir("exo-undo-nongit-");
    const wsPlain = createHttpWebServerAdapter();
    const disposePlain = mountVitalsRoutes(wsPlain, { workspaceDir: plainDir });
    const srvPlain = await startTestHttpServer(wsPlain);
    try {
      const res = await fetch(`${srvPlain.origin}/api/exoskeleton/undo/list`);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { ok: boolean; isGitRepo: boolean; commits: unknown[] };
      expect(body.ok).toBe(true);
      expect(body.isGitRepo).toBe(false);
      expect(body.commits).toEqual([]);
    } finally {
      disposePlain();
    }

    // Part B: Real isolated Git repo
    const repoDir = makeTempDir("exo-undo-git-");
    runGitSync(repoDir, ["init"]);
    runGitSync(repoDir, ["config", "user.name", "Exo Tester"]);
    runGitSync(repoDir, ["config", "user.email", "tester@local.invalid"]);
    runGitSync(repoDir, ["config", "core.autocrlf", "false"]);

    const noteFile = join(repoDir, "plan.txt");
    writeFileSync(noteFile, "v1 initial content\n", "utf8");
    runGitSync(repoDir, ["add", "plan.txt"]);
    runGitSync(repoDir, ["commit", "-m", "初始建档"]);

    writeFileSync(noteFile, "v2 updated pricing\n", "utf8");
    runGitSync(repoDir, ["add", "plan.txt"]);
    runGitSync(repoDir, ["commit", "-m", "更新西湖报价方案"]);

    const wsGit = createHttpWebServerAdapter();
    const disposeGit = mountVitalsRoutes(wsGit, { workspaceDir: repoDir });
    const srvGit = await startTestHttpServer(wsGit);

    try {
      // 1. List commits
      const listRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/list`);
      expect(listRes.status).toBe(200);
      const listBody = (await listRes.json()) as {
        ok: boolean;
        isGitRepo: boolean;
        clean: boolean;
        commits: Array<{ hash: string; title: string; filesChanged: number; canRevert: boolean }>;
      };
      expect(listBody.ok).toBe(true);
      expect(listBody.isGitRepo).toBe(true);
      expect(listBody.clean).toBe(true);
      expect(listBody.commits).toHaveLength(2);
      expect(listBody.commits[0].title).toBe("更新西湖报价方案");
      expect(listBody.commits[0].filesChanged).toBe(1);
      expect(listBody.commits[0].canRevert).toBe(true);
      const targetHash = listBody.commits[0].hash;

      // 2. Reject invalid hash injection
      const badHashRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/revert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hash: "abc; echo hacked" }),
      });
      expect(badHashRes.status).toBe(400);

      // 3. Dirty worktree protection: refuse to overwrite uncommitted edits
      writeFileSync(noteFile, "v2 dirty unsaved work\n", "utf8");
      const dirtyRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/revert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hash: targetHash }),
      });
      expect(dirtyRes.status).toBe(409);
      const dirtyBody = (await dirtyRes.json()) as { ok: boolean; code: string; error: string };
      expect(dirtyBody.ok).toBe(false);
      expect(dirtyBody.code).toBe("DIRTY_WORKTREE");
      expect(dirtyBody.error).toContain("未保存");
      expect(readFileSync(noteFile, "utf8")).toBe("v2 dirty unsaved work\n");

      // 4. Clean worktree: lossless git revert succeeds and creates a new commit
      writeFileSync(noteFile, "v2 updated pricing\n", "utf8");
      const revertRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/revert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hash: targetHash }),
      });
      expect(revertRes.status).toBe(200);
      const revertBody = (await revertRes.json()) as {
        ok: boolean;
        revertedHash: string;
        newCommitHash: string;
        message: string;
      };
      expect(revertBody.ok).toBe(true);
      expect(revertBody.revertedHash).toBe(targetHash);
      expect(revertBody.newCommitHash.length).toBeGreaterThanOrEqual(7);
      expect(revertBody.message).toContain("无损撤回");
      expect(readFileSync(noteFile, "utf8").replace(/\r\n/g, "\n")).toBe("v1 initial content\n");

      // Reject spoofed proxy headers (security gate)
      const proxyRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/list`, {
        headers: { "x-forwarded-for": "8.8.8.8" },
      });
      expect(proxyRes.status).toBe(403);

      // Verify git history now has 3 commits (original + update + revert)
      const afterList = (await (await fetch(`${srvGit.origin}/api/exoskeleton/undo/list`)).json()) as {
        commits: Array<{ title: string }>;
      };
      expect(afterList.commits).toHaveLength(3);
    } finally {
      disposeGit();
    }
  }, 20_000);

  it("renders Human Cockpit v1 HTML with zero colored emoji, zero external CDN, hidden ports by default, and full server.test.ts compatibility", () => {
    expect(renderStandaloneConsoleHtml).toBe(renderStandaloneHtml);

    const html = renderStandaloneConsoleHtml({
      version: "0.6.0",
      apiPrefix: "/api/workbench-v2",
      workspaceDir: "C:\\demo\\workspace",
      port: 49152,
    });

    // Zero colored emoji or miscellaneous pictographs
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u231A-\u231B\u23E9-\u23FA\u25AA-\u25FE\u2934-\u2935\u2B05-\u2B55]/u;
    expect(html.match(emojiRe)).toBeNull();

    // Zero external CDN script/stylesheet links
    expect(html).not.toMatch(/<(script|link)[^>]+https?:\/\//i);

    // Human Cockpit v1 structural markers
    expect(html).toContain("桌面外骨骼");
    expect(html).toContain('class="right-panel closed"');
    expect(html).toContain('id="onboardingView"');
    expect(html).toContain('id="viewMonitor"');
    expect(html).toContain('id="viewPreview"');
    expect(html).toContain('id="viewMemory"');
    expect(html).toContain('id="previewFrame"');
    expect(html).toContain('class="sm-stack-row adv-only"');
    expect(html).toContain("/api/exoskeleton/vitals");
    expect(html).toContain("/api/exoskeleton/onboarding/detect");
    expect(html).toContain("/api/exoskeleton/undo/revert");
    expect(html).toContain("/api/exoskeleton/memory/cards");
    expect(html).toContain("/api/exoskeleton/memory/mark-stale");

    // Backward compatibility with existing daemon/server.test.ts assertions
    expect(html).toContain("/api/workbench-v2/client-bundle.js");
    expect(html).toContain("/vendor/react.production.min.js");
    expect(html).toContain("/vendor/react-dom.production.min.js");
    expect(html).toContain("sidebarRight");
    expect(html).toContain("sidebarRightTabs");
    expect(html).toContain("sidebar.right.pane.tab");
  });
});
