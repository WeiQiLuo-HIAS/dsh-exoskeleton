import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

      // 3. Dirty worktree safe undo (git stash push -u) + explicit commit revert protection
      writeFileSync(noteFile, "v2 dirty unsaved work\n", "utf8");
      const untrackedFile = join(repoDir, "scratch.tmp.txt");
      writeFileSync(untrackedFile, "ai temp draft\n", "utf8");

      const dirtyListRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/list`);
      expect(dirtyListRes.status).toBe(200);
      const dirtyList = (await dirtyListRes.json()) as {
        clean: boolean;
        canUndo: boolean;
        undoKind: string;
        dirtyCount: number;
        dirtyFiles: string[];
      };
      expect(dirtyList.clean).toBe(false);
      expect(dirtyList.canUndo).toBe(true);
      expect(dirtyList.undoKind).toBe("worktree_dirty");
      expect(dirtyList.dirtyCount).toBe(2);
      expect(dirtyList.dirtyFiles).toEqual(expect.arrayContaining(["plan.txt", "scratch.tmp.txt"]));

      // Explicit hash revert while dirty still refuses to silently overwrite
      const dirtyHashRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/revert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hash: targetHash }),
      });
      expect(dirtyHashRes.status).toBe(409);
      const dirtyHashBody = (await dirtyHashRes.json()) as { ok: boolean; code: string; error: string };
      expect(dirtyHashBody.ok).toBe(false);
      expect(dirtyHashBody.code).toBe("DIRTY_WORKTREE");

      // One-click dirty worktree undo safely stashes both tracked and untracked edits & restores clean tree
      const stashUndoRes = await fetch(`${srvGit.origin}/api/exoskeleton/undo/revert`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "worktree_dirty" }),
      });
      expect(stashUndoRes.status).toBe(200);
      const stashUndoBody = (await stashUndoRes.json()) as {
        ok: boolean;
        undoKind: string;
        stashRef: string;
        stashMessage: string;
        dirtyCount: number;
      };
      expect(stashUndoBody.ok).toBe(true);
      expect(stashUndoBody.undoKind).toBe("worktree_dirty");
      expect(stashUndoBody.stashMessage).toContain("exoskeleton-auto-backup-");
      expect(stashUndoBody.dirtyCount).toBe(2);
      expect(readFileSync(noteFile, "utf8").replace(/\r\n/g, "\n")).toBe("v2 updated pricing\n");
      const stashListOut = runGitSync(repoDir, ["stash", "list"]);
      expect(stashListOut).toContain("exoskeleton-auto-backup-");

      // 4. Clean worktree: lossless git revert succeeds even without repo user.name/email configured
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
      version: "0.7.0",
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
    expect(html).toContain('id="pairCodeVal"');
    expect(html).toContain('id="remoteWebUrlInput"');
    expect(html).toContain("/mobile/precomputed-pass");
    expect(html).toContain("/mobile/remote-web-url");

    // Backward compatibility with existing daemon/server.test.ts assertions
    expect(html).toContain("/api/workbench-v2/client-bundle.js");
    expect(html).toContain("/vendor/react.production.min.js");
    expect(html).toContain("/vendor/react-dom.production.min.js");
    expect(html).toContain("sidebarRight");
    expect(html).toContain("sidebarRightTabs");
    expect(html).toContain("sidebar.right.pane.tab");
  });

  it("enforces Poka-Yoke disabled gates for undo safety net, remote URL validation, cortex proposals, and offline mobile controls", () => {
    const html = renderStandaloneConsoleHtml({
      version: "0.7.0",
      apiPrefix: "/api/workbench-v2",
      workspaceDir: "C:\\demo\\workspace",
      port: 49152,
    });

    // Extract inline controller script and ensure it parses cleanly with zero syntax errors
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const code of scripts) {
      expect(() => new Function(code)).not.toThrow();
    }

    // 1. Undo safety net & AI handoff for non-Git directories
    expect(html).toContain('id="previewRevertBtn"');
    expect(html).toMatch(/id="previewRevertBtn"[^>]*disabled/);
    expect(html).toContain("当前目录未启用 Git");
    expect(html).toContain("工作区干净，暂无可撤回改动");
    expect(html).toContain("function getUndoAvailability()");
    expect(html).toContain("state.reverting");
    expect(html).toContain("让 AI 帮我开启备份");
    expect(html).toContain('data-ask-ai="enable-git-backup"');

    // 2. Real-time remoteWebUrl https:// validation gate + cortex proposal decision anti-double-submit gate
    expect(html).toContain("function validateRemoteWebUrlInput(");
    expect(html).toContain("function syncRemoteWebUrlGate(");
    expect(html).toContain("仅支持 https:// 安全网址");
    expect(html).toContain("/api/exoskeleton/memory/proposals/decide");
    expect(html).toContain("data-decide-proposal=");
    expect(html).toContain("decidingProposalIds");

    // 3. Mobile pairing card & desktop hiding of ShellMind deep link
    expect(html).toMatch(/id="starterMobileCard"[^>]*disabled/);
    expect(html).toContain("手机连上同一 Wi-Fi 后自动亮起");
    expect(html).toContain("function isMobileBrowser()");
    expect(html).toContain("复制配对链接");
    expect(html).toContain("复制连接码");
    expect(html).toContain("precomputedPairCode");
    expect(html).toContain('id="pairMobileControls"');

    // 4. Unified single-source Antigravity MCP App panel HTML & thin SEP-1865 bridge enforce zero second UI & zero colored emoji
    const agyUiSrcDir = join(process.cwd(), "shells", "antigravity", "ui-src");
    expect(existsSync(join(agyUiSrcDir, "app.js"))).toBe(false);
    expect(existsSync(join(agyUiSrcDir, "template.html"))).toBe(false);
    const agyBridgeSrc = readFileSync(join(agyUiSrcDir, "bridge.js"), "utf8");
    const agyAppHtml = readFileSync(join(process.cwd(), "shells", "antigravity", "ui", "app.html"), "utf8");
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u231A-\u231B\u23E9-\u23FA\u25AA-\u25FE\u2934-\u2935\u2B05-\u2B55]/u;
    const coloredEmojiRe = /[\u{1F300}-\u{1FAFF}\u{1F1E6}-\u{1F1FF}]/u;
    expect(agyBridgeSrc.split(/\r?\n/).length).toBeLessThanOrEqual(240);
    expect(agyBridgeSrc).toContain("__EXO_HOST_SEND_MESSAGE__");
    expect(agyBridgeSrc).toContain("app.sendMessage");
    expect(agyBridgeSrc.match(emojiRe)).toBeNull();
    expect(agyAppHtml.match(coloredEmojiRe)).toBeNull();
    expect(agyAppHtml).toContain('data-exoskeleton-standalone="true"');
    expect(agyAppHtml).toContain('data-embedded-host="antigravity"');
    expect(agyAppHtml).toContain('id="openStandaloneBtn"');
    expect(agyAppHtml).toContain('id="composerDock"');
    expect(agyAppHtml).toContain('id="pendingDecisionsCard"');
    expect(agyAppHtml).toContain('class="remote-host-card hidden"');
    expect(agyAppHtml).toContain("daemon_http");
    expect(agyAppHtml).toContain("__EXO_HOST_SEND_MESSAGE__");
    expect(agyAppHtml).toContain("让左边的 AI 带我试一次");
    expect(agyAppHtml).toContain("外骨骼安静待命中 · 有进度、待拍板或改动时会自动亮出");
    expect(agyAppHtml).toContain("让 AI 帮我开启备份");
    expect(agyAppHtml).not.toContain('id="monitorModeBanner"');
    expect(agyAppHtml).not.toContain("localStorage");
    expect(agyAppHtml).not.toContain("去独立台撤回");
    expect(agyAppHtml).not.toContain("让 AI 查一下手机状态");

    // 5. Cockpit de-faking, zero static cold-water cards, POST /memory/search, canon/playbook mapping & confirm gate
    expect(html).not.toContain('id="topStopBtn"');
    expect(html).not.toContain('id="liveStopBtn"');
    expect(html).not.toContain('id="previewApproveBtn"');
    expect(html).not.toContain("approve-deliverable");
    expect(html).not.toContain('id="swarmPill"');
    expect(html).not.toContain('id="swarmToggle"');
    expect(html).not.toContain("findRelevantMemories");
    expect(html).not.toContain('id="monitorModeBanner"');
    expect(html).toContain('id="composerDock"');
    expect(html).toContain('id="pendingDecisionsCard"');
    expect(html).toContain('id="firstRunPlateau"');
    expect(html).toContain('id="veteranIdleState"');
    expect(html).toContain("让左边的 AI 带我试一次");
    expect(html).toContain("熟手可随时点右上角「功能面板」按需自选");
    expect(html).toContain("buildMemoryRefsHtml");
    expect(html).toContain("data-mark-ref-stale");
    expect(html).toContain('id="memSyncCard"');
    expect(html).toContain("/api/exoskeleton/memory/sync");
    expect(html).toContain("/api/exoskeleton/cockpit/dispatch");
    expect(html).not.toContain("/api/exoskeleton/memory/search?q=");
    expect(html).toContain('"/api/exoskeleton/memory/search"');
    expect(html).toContain('rawCat === "canon"');
    expect(html).toContain('rawCat === "playbook"');
    expect(html).toContain("window.confirm");
    expect(html).toContain("pSlice.versions");
    expect(html).toContain("worktree_dirty");

    // 6. Mobile portrait self-adaptive layout, host-neutral command/approval card & conditional exo:// ShellMind handoff
    expect(html).toContain("@media (max-width: 600px)");
    expect(html).toContain("min-height: 44px");
    expect(html).toContain('id="remoteHostCard"');
    expect(html).toContain('id="hostTargetSelect"');
    expect(html).toContain("/api/exoskeleton/mobile/hosts");
    expect(html).toContain("/api/exoskeleton/mobile/chat");
    expect(html).toContain("/api/exoskeleton/mobile/approve");
    expect(html).toContain("在本机 ShellMind 中打开并导入");
    expect(html).toContain("data-open-shellmind");

    expect(agyAppHtml).toContain("@media (max-width: 600px)");
    expect(agyAppHtml).toContain("给在线 AI 软件发指令");
    expect(agyAppHtml).toContain("屏蔽旧思路");
    expect(agyAppHtml).toContain("整理最近记录");
    expect(agyAppHtml).not.toContain("洁净盲审");
    expect(html).toContain("屏蔽旧思路");
    expect(html).toContain("整理最近记录");
    expect(html).not.toContain("洁净盲审");
    expect(agyAppHtml).toContain("/api/exoskeleton/mobile/hosts");
    expect(agyAppHtml).toContain("/api/exoskeleton/mobile/chat");
    expect(agyAppHtml).toContain("/api/exoskeleton/mobile/approve");
    expect(agyAppHtml).toContain("换机与备份同步");
    expect(agyAppHtml).toContain("/api/exoskeleton/memory/sync");
    expect(agyAppHtml).toContain("/api/exoskeleton/memory/mark-stale");
  });

  it("aligns vitals & onboarding fields with real kernel snapshot shapes (tickets.columns, timelineTail, mobileCompanion)", async () => {
    const webServer = createHttpWebServerAdapter();
    const dispose = mountVitalsRoutes(webServer, {
      startedAtMs: Date.now() - 2000,
      getPort: () => 49152,
      getConnectedShells: () => [],
      getStateSnapshot: () => ({
        tickets: {
          columns: {
            inProgress: [{ ticketId: "T-101", title: "真内核工单" }, { ticketId: "T-102", title: "第二项" }],
          },
          counts: { inProgress: 2 },
        },
        timelineTail: [
          {
            eventId: "ev-tail-1",
            kind: "system",
            topic: "mobile",
            actor: "mobile-companion",
            summary: "手机伴侣已上线",
            at: new Date().toISOString(),
          },
        ],
        mobileCompanion: {
          companionLinkState: { status: "connected", deviceName: "Test-Phone" },
          mobileDevice: { online: true, deviceName: "Test-Phone" },
          knownDevices: [{ deviceId: "dev-1", deviceName: "Test-Phone", online: true, paired: true }],
        },
      }),
      detectEnv: {
        homeDir: "/isolated/fields-check",
        env: {},
        pathExists: () => false,
        which: () => false,
      },
    });
    const { origin } = await startTestHttpServer(webServer);
    try {
      const vRes = await fetch(`${origin}/api/exoskeleton/vitals`);
      expect(vRes.status).toBe(200);
      const vBody = (await vRes.json()) as {
        status: string;
        activeTasksCount: number;
        recentEvents: Array<{ title: string }>;
      };
      expect(vBody.status).toBe("active");
      expect(vBody.activeTasksCount).toBe(2);
      expect(vBody.recentEvents.some((e) => e.title.includes("手机伴侣已上线"))).toBe(true);

      const dRes = await fetch(`${origin}/api/exoskeleton/onboarding/detect`);
      expect(dRes.status).toBe(200);
      const dBody = (await dRes.json()) as { items: Array<{ id: string; detected: boolean; connected: boolean }> };
      const mobileItem = dBody.items.find((x) => x.id === "shellmind");
      expect(mobileItem?.detected).toBe(true);
      expect(mobileItem?.connected).toBe(true);
    } finally {
      dispose();
    }
  });
});
