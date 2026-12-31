import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter } from "./server.mjs";
import {
  classifyReviewCompareCard,
  computeHomeDecisionGate,
  renderCockpitScript,
  renderReviewCompareCardHtml,
  resolvePreviewViewSelection,
} from "./cockpit-script.mjs";
import { renderStandaloneConsoleHtml, renderStandaloneHtml } from "./standalone-ui.mjs";
import { mountVitalsRoutes } from "./vitals-routes.mjs";
import { DESKTOP_PAIR_ADVANCED_LABEL } from "./product-truth.mjs";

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

  it("renders Next-Gen Exoskeleton Hub HTML with Porcelain/Obsidian dual tokens, zero emoji, zero CDN, zero setInterval polling, zero roleplay fluff, and full server.test.ts compatibility", () => {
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

    // Zero setInterval polling anywhere in generated frontend
    expect(html).not.toContain("setInterval(");

    // Zero cheesy roleplay fluff or fake decoration copy
    for (const forbidden of ["主人客厅", "茶几托盘", "下午好去弹琴", "透明玻璃门", "目前不用你操心", "洁净盲审", "全项目汇总", "DS Flash", "winget install"]) {
      expect(html).not.toContain(forbidden);
    }

    // Warm Paper + Deep Ink Night Design Tokens v3.0 + 6-role identity palette
    expect(html).toContain("--exo-bg-canvas: #F8F7F4");
    expect(html).toContain("--exo-bg-shell: #F2F0EB");
    expect(html).toContain("--exo-bg-canvas: #121311");
    expect(html).toContain("--exo-role-host:");
    expect(html).toContain("--exo-role-fast:");
    expect(html).toContain("--exo-role-critic:");
    expect(html).toContain("--exo-role-mobile:");
    expect(html).toContain("--exo-role-tool:");
    expect(html).toContain("@container");

    // Next-Gen Hub & Artifact Workbench structural markers (unified single-place workbench)
    expect(html).toContain("桌面外骨骼");
    expect(html).toContain('id="brandHomeBtn" title="回到全部项目"');
    expect(html).toContain('<span class="brand-title">外骨骼</span>');
    expect(html).toContain('data-cockpit-version="v2"');
    expect(html).not.toContain('id="btnNewTopic"');
    expect(html).not.toContain('id="composerDock"');
    expect(html).toContain('id="hostCapsules"');
    expect(html).toContain('id="hostStatusPopover"');
    expect(html).toContain('id="wsGlobalBadge"');
    expect(html).toContain('id="cmdkModal"');
    expect(html).toContain('id="sentinelTabs"');
    expect(html).toContain('id="viewHome"');
    expect(html).toContain('id="viewRooms"');
    expect(html).toContain('id="roomsEmbeddedFrame"');
    expect(html).toContain('id="viewBlueprint"');
    expect(html).toContain('id="viewPreview"');
    expect(html).toContain('id="viewCollab"');
    expect(html).toContain('id="viewMemory"');
    expect(html).toContain('id="viewVault"');
    expect(html).toContain('id="viewLocalApps"');
    expect(html).toContain('id="sidePeek"');
    expect(html).toContain('class="side-peek closed"');
    expect(html).toContain('id="previewFrame"');
    expect(html).toContain('id="previewSwitcherBtn"');
    expect(html).toContain('id="frpRelayCard"');

    // Exclusive sidebar global nav + single All Features drawer + zero duplicate banners
    for (const navLabel of ["全部项目", "群聊", "项目", "本机软件", "设置", "全部功能"]) {
      expect(html).toContain(navLabel);
    }
    expect(html).toContain('data-view="rooms"');
    expect(html).toContain('data-view="local_apps"');
    expect(html).toContain('data-stage-view="rooms"');
    expect(html).toContain('data-sentinel-tab="rooms"');
    expect(html).toContain("&#8592; 返回");
    expect(html).toContain("exo:theme");
    expect(html).toContain("exo:selectRoom");
    expect(html).toContain("role-codex");
    expect(html).toContain("界面已有新版 · 点击刷新");
    expect(html).toContain("全部项目");
    expect(html).toContain('id="navTasksItem" data-view="blueprint"');
    expect(html).toContain('id="navTasksBadge"');
    expect(html).toContain("任务面板");
    expect(html).toContain("任务与方案");
    expect(html).toContain("打开任务面板");
    expect(html).toContain("改适用范围");
    expect(html).toContain("领域知识");
    expect(html).toContain("待定草稿");
    expect(html).toContain("/api/exoskeleton/assets");
    for (const removedJargon of ["现在需要我吗", "并发工作区实况", "切入现场", "看蓝图与草稿", "独立待定草稿列", "复制改动包给外部 AI"]) {
      expect(html).not.toContain(removedJargon);
    }
    expect(html).toContain("/api/exoskeleton/vitals");
    expect(html).toContain("/api/exoskeleton/onboarding/detect");
    expect(html).toContain("/api/exoskeleton/workspaces/overview");
    expect(html).toContain("/api/exoskeleton/handoff/pack");
    expect(html).toContain("/api/exoskeleton/remote/frp/config");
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

  it("enforces Poka-Yoke disabled gates, single-source Antigravity side-pane build, and zero-interval / zero-localStorage sandbox hygiene", () => {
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
    expect(html).toContain("已开启本地轻量备份（暂无可恢复版本）");
    expect(html).toContain("当前无未保存改动，暂无可恢复版本");
    expect(html).toContain("function getUndoAvailability()");
    expect(html).toContain("state.reverting");
    expect(html).toContain("开启完整版本库");
    expect(html).toContain('data-ask-ai="enable-git-backup"');

    // 2. Real-time remoteWebUrl https:// validation gate + cortex proposal anti-double-submit gate
    expect(html).toContain("function validateRemoteWebUrlInput(");
    expect(html).toContain("function syncRemoteWebUrlGate(");
    expect(html).toContain("仅支持 https:// 安全网址");
    expect(html).toContain("/api/exoskeleton/memory/proposals/decide");
    expect(html).toContain("data-decide-proposal=");
    expect(html).toContain("decidingProposalIds");

    // 3. Mobile pairing card, FRP relay config & desktop hiding of ShellMind deep link
    expect(html).toContain('id="pairMobileSub">手机通过局域网、USB 或公网中转连上后自动亮起');
    expect(html).toContain("function isMobileBrowser()");
    expect(html).toContain("复制配对链接");
    expect(html).toContain("复制连接码");
    expect(html).toContain("precomputedPairCode");
    expect(html).toContain('id="pairMobileControls"');
    expect(html).toMatch(/<button\b[^>]*id="openPairQuickBtn"[^>]*title="连接手机与远程中转"/);
    expect(html).toContain('$("openPairQuickBtn").addEventListener("click", function () { openModal("pairModal");');
    const panel = html.match(/id="pairModal"[^>]*role="dialog"[\s\S]*?<details\b[^>]*id="pairAdvancedRelayDetails"[^>]*>([\s\S]*?)<\/details>/)?.[1] || "";
    expect(panel.match(/<summary[^>]*>([^<]*)<\/summary>/)?.[1]).toBe(DESKTOP_PAIR_ADVANCED_LABEL);
    expect(panel).toContain('id="frpSaveBtn">保存配置</button>');
    expect(panel).toContain('id="frpToggleBtn" disabled>启动中转程序</button>');
    expect(panel).toContain('id="frpProbeBtn">手动探测公网</button>');
    expect(html).toContain('$("frpProbeBtn").addEventListener("click"');

    // 4. Unified single-source Antigravity live thin-shell HTML & SEP-1865 bridge (static 1MB ui/app.html retired)
    const agyUiSrcDir = join(process.cwd(), "shells", "antigravity", "ui-src");
    expect(existsSync(join(agyUiSrcDir, "app.js"))).toBe(false);
    expect(existsSync(join(agyUiSrcDir, "template.html"))).toBe(false);
    expect(existsSync(join(process.cwd(), "shells", "antigravity", "ui", "app.html"))).toBe(false);
    const agyBridgeSrc = readFileSync(join(agyUiSrcDir, "bridge.js"), "utf8");
    const agyBridgeBundle = readFileSync(join(process.cwd(), "shells", "antigravity", "ui", "bridge.bundle.js"), "utf8");
    const agyAppHtml = renderStandaloneHtml({
      version: "0.7.0",
      buildId: "live-test",
      apiPrefix: "/api/workbench-v2",
      embeddedHost: "antigravity",
      bridgeScriptCode: agyBridgeBundle,
    });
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
    expect(agyAppHtml).toContain('id="pendingDecisionsCard"');
    expect(agyAppHtml).toContain('id="sentinelTabs"');
    expect(agyAppHtml).toContain('id="viewRooms"');
    expect(agyAppHtml).toContain('id="roomsEmbeddedFrame"');
    expect(agyAppHtml).toContain('data-sentinel-tab="rooms"');
    expect(agyAppHtml).toContain("daemon_http");
    expect(agyAppHtml).toContain("__EXO_HOST_SEND_MESSAGE__");
    expect(agyAppHtml).not.toContain("localStorage");
    expect(agyAppHtml).not.toContain("setInterval(");

    // 5. Real backend wiring, memory search POST, canon/playbook mapping & confirm gate
    expect(html).toContain('id="pendingDecisionsCard"');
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

    // 6. Responsive 4-tier layout, cross-harness session relay, extension slots & pure gate exports
    expect(html).toContain("@media (max-width: 600px)");
    expect(html).toContain("@media (max-width: 520px)");
    expect(html).toContain("min-height: 44px");
    expect(html).toContain("/api/exoskeleton/mobile/hosts");
    expect(html).toContain("/api/exoskeleton/mobile/chat");
    expect(html).toContain("/api/exoskeleton/mobile/approve");
    expect(html).toContain("/api/exoskeleton/sessions/send");
    expect(html).toContain("在本机 ShellMind 中打开并导入");
    expect(html).toContain("data-open-shellmind");
    expect(html).toContain("独立复查模式");
    expect(html).toContain("整理最近记录");
    expect(html).toContain('id="settingsPolicyBox"');
    expect(html).toContain('id="extOfflineBanner"');
    expect(html).toContain('id="extWidgetsHost"');
    expect(html).toContain("function computeHomeDecisionGate");
    expect(html).toContain("function resolvePreviewViewSelection");
    expect(agyAppHtml).toContain("function computeHomeDecisionGate");
    expect(agyAppHtml).toContain("function resolvePreviewViewSelection");
    expect(agyAppHtml).toContain("独立复查模式");
    expect(agyAppHtml).toContain("整理最近记录");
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

  it("enforces zero-pixel home decision gate so extreme-condition policies, non-conflict reviews, and routine progress never hijack routine attention", () => {
    // 1. Pure idle -> 0px hidden
    const idle = computeHomeDecisionGate({});
    expect(idle.visible).toBe(false);
    expect(idle.kickerText).toBe("");

    // 2. Non-conflict reviews + active schedule rules + noExtraCost + quietWindow with 0 held -> still 0px hidden
    const routineWithPolicies = computeHomeDecisionGate({
      reviewCompares: [
        { compareId: "cmp-ok", topic: "一致复核", needsHumanDecision: false, conflicts: [] },
      ],
      policies: {
        scheduleRules: [{ id: "r1", project: "项目A", text: "跑完这一步先停" }],
        resourceBounds: { noExtraCost: true },
        quietWindow: { currentlyActive: true, label: "专注写作", heldCount: 0 },
      },
    });
    expect(routineWithPolicies.visible).toBe(false);
    expect(routineWithPolicies.conflictCompares).toEqual([]);
    expect(routineWithPolicies.showQuietHeldHint).toBe(false);
    expect(routineWithPolicies.kickerText).toBe("");

    // 3. Only snoozed questions -> 0px hidden on home screen (recoverable in settings)
    const allSnoozed = computeHomeDecisionGate({
      questions: [{ questionId: "q-1", topic: "建表字段" }],
      snoozedIds: { "q-1": true },
    });
    expect(allSnoozed.visible).toBe(false);
    expect(allSnoozed.activeQuestions).toHaveLength(0);
    expect(allSnoozed.snoozedQuestions).toHaveLength(1);

    // 4. Real conflict review surfaces ONLY the conflict item and ignores clean reviews
    const realConflict = computeHomeDecisionGate({
      reviewCompares: [
        { compareId: "cmp-ok", topic: "一致复核", needsHumanDecision: false, conflicts: [] },
        { compareId: "cmp-diff", topic: "时间地点冲突", needsHumanDecision: true, conflicts: [{ field: "时间", positions: [] }] },
      ],
    });
    expect(realConflict.visible).toBe(true);
    expect(realConflict.needHumanCount).toBe(1);
    expect(realConflict.conflictCompares.map((c: any) => c.compareId)).toEqual(["cmp-diff"]);
    expect(realConflict.kickerText).toContain("现在需要你决定（1 项）");

    // 5. Active quiet window with heldCount > 0 surfaces a lightweight hint only
    const quietHeld = computeHomeDecisionGate({
      policies: {
        quietWindow: { currentlyActive: true, label: "专注时段", heldCount: 2 },
      },
    });
    expect(quietHeld.visible).toBe(true);
    expect(quietHeld.showQuietHeldHint).toBe(true);
    expect(quietHeld.kickerText).toContain("专注时段暂存了 2 条提醒");

    // 6. AI-to-AI internal handoff notes stay silent on human Home stage; mobile photo notes surface cleanly
    const internalHandoffOnly = computeHomeDecisionGate({
      handoffs: [{ noteId: "h-1", title: "实验补充", fromHost: "dsh" }],
    });
    expect(internalHandoffOnly.visible).toBe(false);
    expect(internalHandoffOnly.handoffs.length).toBe(0);
    const mobilePhotoHandoff = computeHomeDecisionGate({
      handoffs: [{ noteId: "h-2", title: "手机传图", fromHost: "shellmind:dev1", images: [{ name: "a.jpg" }] }],
    });
    expect(mobilePhotoHandoff.visible).toBe(true);
    expect(mobilePhotoHandoff.kickerText).toContain("1 条手机传图");
    expect(mobilePhotoHandoff.kickerText).not.toContain("目前不用你操心");
  });

  it("prioritizes replaces:'preview' view extensions automatically while allowing one-click fallback to built-in preview", () => {
    const extList = [
      { id: "side-notes", slot: "view", url: "http://127.0.0.1:4180/", enabled: true },
      { id: "realtime-3d-explorer", slot: "view", replaces: "preview", url: "http://127.0.0.1:4179/", enabled: true },
      { id: "live-clock", slot: "panel_widget", url: "http://127.0.0.1:4181/", enabled: true },
    ];

    // 1. Default open: replaces:"preview" automatically takes over
    const autoSel = resolvePreviewViewSelection(extList, "", false);
    expect(autoSel.mode).toBe("extension");
    expect(autoSel.activeExtId).toBe("realtime-3d-explorer");
    expect(autoSel.autoReplaced).toBe(true);
    expect(autoSel.views).toHaveLength(2);

    // 2. User explicitly clicks one-click fallback back to built-in preview
    const builtinSel = resolvePreviewViewSelection(extList, "", true);
    expect(builtinSel.mode).toBe("builtin");
    expect(builtinSel.activeExtId).toBe("");
    expect(builtinSel.defaultReplacement?.id).toBe("realtime-3d-explorer");

    // 3. User switches to another view extension
    const otherSel = resolvePreviewViewSelection(extList, "side-notes", false);
    expect(otherSel.mode).toBe("extension");
    expect(otherSel.activeExtId).toBe("side-notes");

    // 4. No view extensions -> built-in cleanly
    const emptySel = resolvePreviewViewSelection([{ id: "w", slot: "panel_widget", url: "http://127.0.0.1:4181/" }], "", false);
    expect(emptySel.mode).toBe("builtin");
    expect(emptySel.views).toHaveLength(0);
  });

  it("renders three honest review-compare card types accurately and wires real backend resolution without fake local dismissal", () => {
    // (a) Dual-model true conflict: displays both models, conclusions, citations, focus field, and adopt_a / adopt_b actions
    const trueConflict = {
      compareId: "RC-conflict-1",
      topic: "发布窗口核对",
      workspaceDir: "C:/proj/demo",
      needsHumanDecision: true,
      decisionReason: "conflicts_detected",
      conflicts: [
        {
          field: "发布时间",
          positions: [
            { reviewerId: "rev-g", model: "gemini-2.5-pro", value: "12月25日 14:00", citation: "poster.md:2" },
            { reviewerId: "rev-d", model: "deepseek-r1", value: "12月26日 14:00", citation: "form.md:5" },
          ],
        },
      ],
      incompleteReviewers: [],
      reviews: [],
    };
    expect(classifyReviewCompareCard(trueConflict).kind).toBe("conflict");
    const conflictHtml = renderReviewCompareCardHtml(trueConflict, { projectName: "demo", workspaceDir: "C:/proj/demo" });
    expect(conflictHtml).toContain("双模型真分歧");
    expect(conflictHtml).toContain("焦点：发布时间");
    expect(conflictHtml).toContain("gemini-2.5-pro");
    expect(conflictHtml).toContain("deepseek-r1");
    expect(conflictHtml).toContain("12月25日 14:00");
    expect(conflictHtml).toContain("12月26日 14:00");
    expect(conflictHtml).toContain("poster.md:2");
    expect(conflictHtml).toContain("form.md:5");
    expect(conflictHtml).toContain("展开完整依据与对比再决定");
    expect(conflictHtml).toContain('data-open-compare="RC-conflict-1"');
    expect(conflictHtml).not.toContain('data-choice="adopt_a"');
    expect(conflictHtml).not.toContain("采纳意见 A");
    expect(conflictHtml).not.toContain('data-choice="adopt_b"');
    expect(conflictHtml).not.toContain("采纳意见 B");
    expect(conflictHtml).not.toContain("复制改动包给外部 AI");

    // (b) Timed-out / insufficient effective reviewers: MUST NOT say "双模型真分歧", "存在真实分歧", or show "采纳意见 A/B"
    const timedOutCompare = {
      compareId: "RC-timeout-1",
      topic: "上线前安全核查",
      workspaceDir: "C:/proj/demo",
      needsHumanDecision: true,
      decisionReason: "insufficient_effective_reviewers",
      completedCount: 1,
      honestyNotice: "有 1 位复核者未响应或未完成，当前仅剩 1 方有效返回，不补造多方一致。",
      incompleteReviewers: [
        { reviewerId: "rev-slow", model: "gpt-5", status: "timeout", error: "单路盲审超时（超过 25000ms 未返回）" },
      ],
      conflicts: [],
      reviews: [
        { reviewerId: "rev-fast", model: "deepseek-r1", status: "completed", verdict: "approve", summary: "所有接口均已限制本机回环访问。" },
        { reviewerId: "rev-slow", model: "gpt-5", status: "timeout", error: "单路盲审超时（超过 25000ms 未返回）", summary: "" },
      ],
    };
    expect(classifyReviewCompareCard(timedOutCompare).kind).toBe("incomplete");
    const timeoutHtml = renderReviewCompareCardHtml(timedOutCompare, { projectName: "demo", workspaceDir: "C:/proj/demo" });
    expect(timeoutHtml).toContain("复核未完成");
    expect(timeoutHtml).toContain("有 1 位复核者未响应或未完成");
    expect(timeoutHtml).toContain("gpt-5");
    expect(timeoutHtml).toContain("所有接口均已限制本机回环访问。");
    expect(timeoutHtml).toContain('data-choice="accept_partial"');
    expect(timeoutHtml).toContain("直接结束");
    expect(timeoutHtml).toContain('data-choice="dismiss"');
    expect(timeoutHtml).toContain("归档移除");
    expect(timeoutHtml).not.toContain("复制改动包给外部 AI");
    expect(timeoutHtml).not.toContain("双模型真分歧");
    expect(timeoutHtml).not.toContain("存在真实分歧");
    expect(timeoutHtml).not.toContain("采纳意见 A");
    expect(timeoutHtml).not.toContain("采纳意见 B");

    // Also: a malformed record with conflicts_detected but < 2 positions must honestly degrade to incomplete
    const partialConflict = {
      compareId: "RC-partial-1",
      topic: "缺立场记录",
      needsHumanDecision: true,
      decisionReason: "conflicts_detected",
      conflicts: [{ field: "时间", positions: [{ model: "deepseek-r1", value: "明天" }] }],
      honestyNotice: "仅收到单方立场。",
    };
    expect(classifyReviewCompareCard(partialConflict).kind).toBe("incomplete");
    const partialHtml = renderReviewCompareCardHtml(partialConflict, { projectName: "demo" });
    expect(partialHtml).toContain("复核未完成");
    expect(partialHtml).not.toContain("双模型真分歧");
    expect(partialHtml).not.toContain("采纳意见 A");

    // (c) Same-model multi-pass notice
    const sameModelCompare = {
      compareId: "RC-same-1",
      topic: "异构模型门禁复查",
      needsHumanDecision: true,
      decisionReason: "independent_models_required",
      distinctModels: ["deepseek-chat"],
      honestyNotice: "本次 2 次审阅来自同一模型（deepseek-chat），属于同模型复查，不能冒充不同模型的独立复核。",
      conflicts: [],
      reviews: [
        { reviewerId: "p1", model: "deepseek-chat", status: "completed", verdict: "approve", summary: "逻辑无异常" },
      ],
    };
    expect(classifyReviewCompareCard(sameModelCompare).kind).toBe("same_model");
    const sameModelHtml = renderReviewCompareCardHtml(sameModelCompare, { projectName: "demo" });
    expect(sameModelHtml).toContain("同模型复查");
    expect(sameModelHtml).toContain("属于同模型复查");
    expect(sameModelHtml).toContain("逻辑无异常");
    expect(sameModelHtml).toContain("确认完成");
    expect(sameModelHtml).toContain("归档移除");
    expect(sameModelHtml).not.toContain("双模型真分歧");
    expect(sameModelHtml).not.toContain("采纳意见 A");
    expect(sameModelHtml).not.toContain("采纳意见 B");

    // Resolved record must be excluded from computeHomeDecisionGate even if legacy fields linger
    const gateAfterResolve = computeHomeDecisionGate({
      reviewCompares: [
        { ...trueConflict, needsHumanDecision: false, resolution: { choice: "adopt_a", note: "", resolvedAt: "2026-12-25T00:00:00.000Z" } },
      ],
    });
    expect(gateAfterResolve.visible).toBe(false);
    expect(gateAfterResolve.conflictCompares).toEqual([]);

    // Generated browser cockpit script compiles cleanly and calls real resolve API
    const scriptText = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
    expect(() => new Function(scriptText)).not.toThrow();
    expect(scriptText).toContain("/api/exoskeleton/review-compares/");
    expect(scriptText).toContain("/resolve");
    expect(scriptText).toContain("review.resolved");
    expect(scriptText).not.toContain("已记录仲裁倾向");
    expect(scriptText).toContain("function switchView(");
    expect(scriptText).toContain("function ensureRoomsFrameLoaded(");
    expect(scriptText).toContain("function sanitizeSessionDisplayTitle(");
    expect(scriptText).toContain("function cleanHumanWorkspaceName(");
    expect(scriptText).toContain("function syncUiUpdateBanner(");
    expect(scriptText).toContain("advDetails.open = true");
    expect(scriptText).toContain('role-codex');
  });

  it("sanitizes UUID/default-workspace/heartbeat noise names and elevates Codex alongside Antigravity/DSH/ShellMind at runtime", async () => {
    const { renderCockpitViewHelpers } = await import("./cockpit-script-views.mjs");
    const helpersCode = renderCockpitViewHelpers();
    const factory = new Function(
      "state",
      "sameWorkspace",
      "currentMobileConnection",
      `${helpersCode}
      return {
        resolveRoleTheme,
        friendlyHostName,
        cleanHumanWorkspaceName,
        workspaceBaseName,
        sanitizeSessionDisplayTitle,
        isHeartbeatSessionTitle,
        getUnifiedHostsList,
      };`,
    );
    const mockState = {
      workspaces: [
        { workspaceDir: "C:\\work\\dsh-workbench-v2", projectName: "外骨骼", name: "dsh-workbench-v2" },
        { workspaceDir: "C:\\Users\\alice\\.exoskeleton\\default-workspace", name: "default-workspace", isNoise: true },
      ],
      workspacesOverview: {
        projects: [
          { workspaceDir: "C:\\work\\dsh-workbench-v2", projectName: "外骨骼" },
        ],
      },
      capabilities: { connectedShells: [{ hostId: "antigravity", hostName: "Antigravity", connected: true }] },
      sessionHosts: [
        { hostId: "antigravity", hostName: "Antigravity", connected: true, sessions: [{ sessionId: "ag-1", title: "反重力推理心跳 · 第 3 轮" }] },
        { hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [{ sessionId: "cx-1", title: "架构复核", workspaceDir: "C:\\work\\dsh-workbench-v2" }] },
        { hostId: "dsh", hostName: "DSH", connected: true, sessions: [{ sessionId: "dsh-1", title: "desktop", workspaceDir: "C:\\Users\\alice\\.dsh\\profiles\\desktop" }] },
      ],
      mobileHosts: [],
      mobileStatus: { online: true },
      onboarding: { items: [] },
    };
    const sameWs = (a: string, b: string) => String(a || "").toLowerCase() === String(b || "").toLowerCase();
    const api = factory(mockState, sameWs, () => ({ deviceId: "phone-1", lost: false }));

    // 1. Codex role theme & badge
    expect(api.resolveRoleTheme("codex", "host")).toEqual({ cls: "role-codex", chip: "codex", abbr: "C", isOrgan: false });
    expect(api.friendlyHostName("codex", "")).toBe("Codex");

    // 2. Unified hosts list contains Antigravity, Codex, DSH, ShellMind in clean order
    const hosts = api.getUnifiedHostsList();
    expect(hosts.map((h: any) => h.hostId)).toEqual(["antigravity", "codex", "dsh", "shellmind"]);
    const codexHost = hosts.find((h: any) => h.hostId === "codex");
    expect(codexHost.online).toBe(true);
    expect(codexHost.sessionCount).toBe(1);

    // 3. Frontend fallback sanitizes UUID/scratch, default-workspace, DSH desktop, and heartbeat titles
    expect(api.workspaceBaseName("C:\\work\\dsh-workbench-v2")).toBe("外骨骼");
    expect(api.cleanHumanWorkspaceName("default-workspace", "C:\\Users\\alice\\.exoskeleton\\default-workspace")).toBe("默认工作区");
    expect(api.cleanHumanWorkspaceName("bc24855a-96e7-40bd-b379-99c998a40832 / scratch", "C:\\Users\\alice\\.gemini\\antigravity\\brain\\bc24855a-96e7-40bd-b379-99c998a40832\\scratch")).toBe("临时草稿");
    expect(api.cleanHumanWorkspaceName("", "C:\\Users\\alice\\.dsh\\profiles\\desktop")).toBe("DSH 主窗口");
    expect(api.isHeartbeatSessionTitle("反重力推理心跳 · 第 12 轮")).toBe(true);
    expect(api.isHeartbeatSessionTitle("反重力回合结束 · NO_TOOL_CALL")).toBe(true);
    expect(api.sanitizeSessionDisplayTitle("反重力推理心跳 · 第 12 轮", "antigravity", { workspaceDir: "C:\\work\\dsh-workbench-v2" })).toBe("反重力 · 外骨骼");
    expect(api.sanitizeSessionDisplayTitle("反重力回合结束 · NO_TOOL_CALL", "antigravity", { workspaceDir: "C:\\work\\dsh-workbench-v2" })).toBe("反重力 · 外骨骼");
    expect(api.sanitizeSessionDisplayTitle("desktop", "dsh", { workspaceDir: "C:\\Users\\alice\\.dsh\\profiles\\desktop" })).toBe("DSH 主对话");
    expect(api.sanitizeSessionDisplayTitle("修复登录弹窗", "codex", {})).toBe("修复登录弹窗");
  });

  it("delivers M2 Warm-Paper/Forest-Teal desktop overhaul: resizable panes, spaces/recipes, side workbench, compare arena, extension parity, capability catalog, web-ai bridge, and zero-AI honest portal", async () => {
    const html = renderStandaloneConsoleHtml({
      version: "0.7.0",
      apiPrefix: "/api/workbench-v2",
      workspaceDir: "C:\\demo\\workspace",
      port: 49152,
    });

    // 1. Warm Paper + Forest Teal theme tokens
    for (const token of [
      "--exo-bg-canvas: #F8F7F4",
      "--exo-bg-shell: #F2F0EB",
      "--exo-bg-surface: #FFFFFF",
      "--exo-border-hairline: rgba(28, 27, 24, 0.09)",
      "--exo-brand-accent: #1E6B52",
      "--exo-brand-accent-soft: rgba(30, 107, 82, 0.10)",
      "--exo-brand-accent-ink: #175742",
      "--exo-amber: #B4690E",
      "--exo-alert: #C43E35",
    ]) {
      expect(html).toContain(token);
    }

    // 2. Resizable split panes, 52px rail, per-space tabs, collapsible side workbench, extension & compare stages, empty stage
    for (const marker of [
      'id="leftPaneResizer"',
      'id="rightPaneResizer"',
      'class="pane-resizer"',
      ".sidebar.is-rail",
      'id="sidebarSpacesSection"',
      'id="openCreateSpaceBtn"',
      'id="spaceTabsBar"',
      'id="sideWorkbenchPane"',
      'id="workbenchScrim"',
      'id="workbenchWidgetsBox"',
      'class="space-tabs-scroll"',
      'class="space-tabs-badge"',
      'is-drawer-open',
      'normalizeCompareMetrics',
      'humanWhenToUse',
      'workbenchCollapsedBeforeCompare',
      'workbenchCollapsedBeforePeek',
      'id="viewExtensionStage"',
      'id="viewCompareStage"',
      'id="viewEmptyStage"',
      'id="openCatalogBtn"',
      'id="createSpaceModal"',
      'id="catalogModal"',
      'id="webAiModal"',
    ]) {
      expect(html).toContain(marker);
    }

    // 3. Real backend API wiring (zero fake shells) + same-origin extension bridge
    for (const endpoint of [
      "/api/exoskeleton/spaces",
      "/api/exoskeleton/spaces/recipe",
      "/api/exoskeleton/capabilities/catalog",
      "/api/exoskeleton/extensions/view",
      "/api/exoskeleton/extensions/replace-view",
      "/api/exoskeleton/web-ai/status",
      "/api/exoskeleton/web-ai/connect",
      "/api/exoskeleton/web-ai/send",
      "/api/exoskeleton/web-ai/disconnect",
      "/api/exoskeleton/workspaces/alias",
      "exo.extension.bridge",
      "merge_compromise",
      "request_more_evidence",
      "已检测到本项目专属画板",
      "外骨骼是你现有 AI 软件的共享工作台与手机端连接枢纽",
      "效果预览",
      "进原会话追问",
    ]) {
      expect(html).toContain(endpoint);
    }

    // 4. Compact narrow-rail decisions card MUST NEVER render blind adopt A/B buttons
    const sampleConflict = {
      compareId: "RC-compact-check",
      topic: "分子结构优化策略分歧",
      workspaceDir: "C:/proj/demo",
      needsHumanDecision: true,
      decisionReason: "conflicts_detected",
      affectedFiles: ["src/solver.ts", "src/ui.ts"],
      conflicts: [
        {
          field: "迭代步长",
          positions: [
            { reviewerId: "r-a", model: "codex-5", value: "步长 0.05", citation: "solver.ts:18" },
            { reviewerId: "r-b", model: "gemini-2.5-pro", value: "步长 0.02", citation: "solver.ts:44" },
          ],
        },
      ],
    };
    const compactHtml = renderReviewCompareCardHtml(sampleConflict, { compact: true, projectName: "demo" });
    expect(compactHtml).toContain("双模型真分歧");
    expect(compactHtml).toContain("查看详细对比再决定");
    expect(compactHtml).toContain('data-open-compare="RC-compact-check"');
    expect(compactHtml).not.toContain("采纳意见 A");
    expect(compactHtml).not.toContain("采纳意见 B");
    expect(compactHtml).not.toContain('data-choice="adopt_a"');
    expect(compactHtml).not.toContain('data-choice="adopt_b"');

    // 5. Web-AI browser partner appears alongside Antigravity/Codex/DSH/ShellMind when webAiStatus is loaded
    const { renderCockpitViewHelpers } = await import("./cockpit-script-views.mjs");
    const factory = new Function(
      "state",
      "sameWorkspace",
      "currentMobileConnection",
      `${renderCockpitViewHelpers()}
      return { getUnifiedHostsList, resolveRoleTheme, friendlyHostName };`,
    );
    const webApi = factory(
      {
        workspaces: [],
        workspacesOverview: null,
        capabilities: { connectedShells: [{ hostId: "antigravity", hostName: "Antigravity", connected: true }] },
        sessionHosts: [{ hostId: "codex", hostName: "Codex", online: true, connected: true, sessions: [] }],
        mobileHosts: [],
        mobileStatus: { online: false },
        onboarding: { items: [] },
        webAiStatus: {
          ok: true,
          readyCount: 1,
          sessions: [{ sessionId: "webai-deepseek-1", providerId: "deepseek", providerName: "DeepSeek 网页版", label: "DeepSeek 网页版", status: "ready" }],
        },
      },
      (a: string, b: string) => a === b,
      () => ({ deviceId: "", lost: false }),
    );
    expect(webApi.resolveRoleTheme("web-ai", "host").cls).toBe("role-webai");
    expect(webApi.friendlyHostName("web-ai", "")).toBe("网页 AI（浏览器）");
    const unified = webApi.getUnifiedHostsList();
    const webEntry = unified.find((h: any) => h.hostId === "web-ai");
    expect(webEntry).toBeDefined();
    expect(webEntry.online).toBe(true);
    expect(webEntry.sessionCount).toBe(1);
  });

  it("verifies Wave-2 14-scenario polish: unified tokens, clean copy, blueprint TOC, preview selector, memory/local-apps/modals fixes", async () => {
    const html = renderStandaloneConsoleHtml({
      version: "0.7.0",
      apiPrefix: "/api/workbench-v2",
      workspaceDir: "C:\\demo\\workspace",
      port: 49152,
    });

    // 1. Topbar status button no duplicate count + dynamic popover anchor
    expect(html).not.toContain('class="host-status-count exo-num"');
    expect(html).toContain("function positionHostStatusPopover()");

    // 2. All Features drawer dedup, watchdog removal, sessions route fix, restrained chips
    expect(html).toContain("isBannedWatchdogCatalogItem");
    expect(html).toContain("CATALOG_CATEGORY_CANON");
    expect(html).toContain('data-catalog-open-sessions="1"');
    expect(html).toContain("filter-chip soft-chip");

    // 3. Blueprint TOC, sort, collapse, slug hidden, sticky/narrow top drafts
    expect(html).toContain('id="bpTocBar"');
    expect(html).toContain('data-bp-sort="newest"');
    expect(html).toContain('data-bp-sort="outline"');
    expect(html).toContain('id="bpToggleAllBtn"');
    expect(html).not.toContain('class="bp-node-id"');
    expect(html).toContain("function formatBlueprintBodyHtml(");
    expect(html).toContain("position: sticky;");

    // 4. Preview latest currentVersionId & dropdown selector & 420px wrap
    expect(html).toContain("function resolveLatestPreviewVersionId()");
    expect(html).toContain('id="previewVersionSelect"');
    expect(html).toContain("preview-ver-select");

    // 5. Vault anti-clipping, settings quiet window toggle, kits markdown renderer, toast close, subtle buildId
    expect(html).toContain("MATURITY_HUMAN_OVERRIDES");
    expect(html).toContain('id="settingsOpenMemSyncBtn"');
    expect(html).toContain('id="toggleQuietWindowBtn"');
    expect(html).toContain("function renderKitInlineMarkdown(");
    expect(html).toContain("function hideToast()");
    expect(html).toContain("ui-build-subtle");
    expect(html).toContain("加密通道就绪");
    expect(html).toContain("开启临时通道");
    expect(html).toContain("刷新状态");

    // 6. Runtime helper checks for copy sanitization, host names, project stacks, pref titles & scopes
    const { renderCockpitViewHelpers } = await import("./cockpit-script-views.mjs");
    const factory = new Function(
      "state",
      "sameWorkspace",
      "currentMobileConnection",
      "escapeHtml",
      `${renderCockpitViewHelpers()}
      return {
        sanitizePlainCopy,
        friendlyHostName,
        formatProjectStackLabel,
        shouldShowPrefTitle,
        formatMemoryScopeLabel,
        isBannedWatchdogCatalogItem,
        formatBlueprintBodyHtml,
      };`,
    );
    const helpers = factory(
      { memories: [], preferences: [], memFilter: "all" },
      (a: string, b: string) => a === b,
      () => ({ deviceId: "", lost: false }),
      (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"),
    );

    expect(helpers.sanitizePlainCopy("普通文件夹无需 Git 也能留底，零 Token、与可借模型、零 API Key、建立 SHA-256、精简 Diff、TLS+E2EE、本地 Web 插件、分歧拍板"))
      .toBe("普通文件夹也能留底，不消耗额度、与可用模型、免填接口密钥、建立文件校验值、精简改动摘要、双重加密通道、本地网页扩展、分歧确认");
    expect(helpers.sanitizePlainCopy("一空间一配方与纯话题搭子空间；生活/养搭子空间；右侧随行卡；精简 Diff 供外部；自建公网 TLS+E2EE 双向隧道"))
      .toBe("一空间一配方与纯话题空间；生活/日常话题空间；右侧卡片；精简改动摘要供外部；自建公网双重加密通道");
    expect(helpers.friendlyHostName("browser-cdp", "")).toBe("Edge & Chrome 浏览器");
    expect(helpers.friendlyHostName("workbuddy", "")).toBe("WorkBuddy 助手");
    expect(helpers.friendlyHostName("vscode", "")).toBe("VS Code 编辑器");
    expect(helpers.friendlyHostName("shellmind-mobile", "")).toBe("ShellMind 手机");
    expect(helpers.formatProjectStackLabel("python")).toBe("科研脚本与工具项目");
    expect(helpers.formatProjectStackLabel("node")).toBe("桌面与网页服务项目");
    expect(helpers.formatProjectStackLabel("android-gradle")).toBe("安卓应用项目");
    expect(helpers.formatProjectStackLabel("docs-or-other")).toBe("文档与综合项目");
    expect(helpers.shouldShowPrefTitle("汇报先说结论与下一步…", "汇报先说结论与下一步，少说套话")).toBe(false);
    expect(helpers.shouldShowPrefTitle("汇报风格", "先说结论与下一步，少说套话")).toBe(true);
    expect(helpers.formatMemoryScopeLabel({ scope: "global" })).toBe("适用：全部项目");
    expect(helpers.formatMemoryScopeLabel({ appliesTo: ["*"] })).toBe("适用：全部项目");
    expect(helpers.formatMemoryScopeLabel({ appliesTo: ["核磁", "SI制图"] })).toBe("适用：核磁 · SI制图");
    expect(helpers.isBannedWatchdogCatalogItem({ id: "stall_watchdog", title: "静默失速看门狗与自动叫醒" })).toBe(true);
    expect(helpers.formatBlueprintBodyHtml("总览说明\n1. 第一步\n2. 第二步")).toContain('<ul class="bp-list">');

    // 7. Standalone /team and /peek also inject shared --exo-* design tokens and zero forbidden JSON jargon
    const { renderTeamPage } = await import("./team-page.mjs");
    const { renderPeekHtml } = await import("./peek-ui.mjs");
    expect(renderTeamPage()).toContain("--exo-bg-canvas: #F8F7F4");
    expect(renderTeamPage()).toContain("--exo-bg-canvas: #121311");
    expect(renderPeekHtml()).toContain("--exo-bg-canvas: #F8F7F4");
    expect(renderPeekHtml()).toContain("--exo-bg-canvas: #121311");
    expect(renderPeekHtml()).toContain("工作流");
    expect(renderPeekHtml()).not.toContain("JSON 流程");

    // 8. Main sidebar surfaces custom room groups directly beneath 全员群聊 and switches to rooms view
    expect(html).toContain("function refreshCustomRoomGroups()");
    expect(html).toContain("function selectCustomRoomGroup(");
    expect(html).toContain("data-select-custom-group");
    expect(html).toContain('switchView("rooms", { workspaceDir: gid })');

    const sidebarViewCode = readFileSync(join(process.cwd(), "daemon", "cockpit-client", "40-view-workbench-and-stages.js"), "utf8");
    const boxDom = { innerHTML: "" };
    const sidebarRunner = new Function(
      "state",
      "$",
      "escapeHtml",
      "sanitizePlainCopy",
      "cleanHumanWorkspaceName",
      "getTargetWorkspaceDir",
      "sameWorkspace",
      "workspaceBaseName",
      `${sidebarViewCode}
      renderSidebarSpaces();
      return { html: $("sidebarSpacesBox").innerHTML, active: getActiveSpaceObject() };`,
    );
    const sidebarRes = sidebarRunner(
      {
        activeSpaceId: "group-abcd1234",
        spaces: [{ spaceId: "sp-1", displayName: "外骨骼", workspaceDir: "C:/demo/exo", templateId: "research_dev" }],
        customRoomGroups: [
          { workspaceDir: "group-abcd1234", title: "外骨骼 + ChemSmith 四方开发群", isCustomGroup: true, kind: "custom" },
        ],
      },
      (id: string) => (id === "sidebarSpacesBox" ? boxDom : null),
      (s: string) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
      (s: string) => String(s ?? ""),
      (n: string) => String(n ?? ""),
      () => "",
      (a: string, b: string) => a === b,
      (p: string) => p,
    );
    const allIdx = sidebarRes.html.indexOf('data-select-space="@all"');
    const customIdx = sidebarRes.html.indexOf('data-select-custom-group="group-abcd1234"');
    const spaceIdx = sidebarRes.html.indexOf('data-select-space="sp-1"');
    expect(allIdx).toBeGreaterThan(-1);
    expect(customIdx).toBeGreaterThan(allIdx);
    expect(spaceIdx).toBeGreaterThan(customIdx);
    expect(sidebarRes.html).toContain("外骨骼 + ChemSmith 四方开发群");
    expect(sidebarRes.html).toContain("自建群");
    expect(sidebarRes.active.spaceId).toBe("group-abcd1234");
    expect(sidebarRes.active.displayName).toBe("外骨骼 + ChemSmith 四方开发群");
  });
});
