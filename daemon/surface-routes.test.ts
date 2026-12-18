import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter, startExoskeletonDaemon } from "./server.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";

const tempDirs: string[] = [];
const liveServers: http.Server[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTestServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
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

describe("Magnetic Snap-In surface routes & 4-element Task Glass truth", () => {
  it("handles /surface/state, /surface/assemble, /surface/pin persistence, lane priority, and honest >60s stalled derivation", async () => {
    const exoHome = makeTempDir("exo-surface-unit-");
    const wsDir = join(exoHome, "ws");
    mkdirSync(join(wsDir, ".git"), { recursive: true });

    let fakeNow = Date.parse("2026-12-18T04:00:00.000Z");
    let mobileOnline = false;
    const emitted: Array<{ name: string; payload: unknown }> = [];

    const webServer = createHttpWebServerAdapter();
    const surface = mountSurfaceRoutes(webServer, {
      exoHome,
      nowFn: () => fakeNow,
      emitEvent: (name: string, payload: unknown) => emitted.push({ name, payload }),
      getStateSnapshot: () => ({
        mobileCompanion: {
          companionLinkState: { status: mobileOnline ? "connected" : "offline" },
          mobileDevice: { online: mobileOnline },
        },
      }),
      getWorkspaceDir: () => wsDir,
    });
    const { origin } = await startTestServer(webServer);

    try {
      // 1. Initial GET /surface/state: 6 modules, mobile locked while offline, undo available in git ws
      const initRes = await fetch(`${origin}/api/exoskeleton/surface/state`);
      expect(initRes.status).toBe(200);
      const initData = (await initRes.json()) as {
        ok: boolean;
        assembled: unknown[];
        catalog: Array<{ id: string; available: boolean; lockedReason: string }>;
        taskGlass: { attentionState: string; stalled: boolean };
      };
      expect(initData.ok).toBe(true);
      expect(initData.assembled).toEqual([]);
      expect(initData.catalog).toHaveLength(6);
      const mobileCat = initData.catalog.find((c) => c.id === "mobile");
      expect(mobileCat?.available).toBe(false);
      expect(mobileCat?.lockedReason).toContain("Wi-Fi");
      const undoCat = initData.catalog.find((c) => c.id === "undo");
      expect(undoCat?.available).toBe(true);
      expect(initData.taskGlass.attentionState).toBe("idle");

      // 2. POST /surface/assemble: mount glass + undo + mobile with 4-element taskGlass
      const asmRes = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          modules: ["glass", "undo", "mobile"],
          reason: "多步骤重构并开启撤销修改",
          trigger: "agent",
          taskGlass: {
            attentionState: "hands_off",
            goal: "落地全端功能面板与任务进度",
            lastActionSummary: "正在运行后端单测",
            steps: [
              { title: "中枢单一面板路由", status: "done", detail: "surface-routes.mjs", elapsedSec: 18 },
              { title: "打通反重力 MCP 与 Hook", status: "done", detail: "exo_organ + exo-hook", elapsedSec: 14 },
              { title: "三端前端面板落地", status: "in_progress", detail: "桌面/反重力/DSH" },
              { title: "全量测试与实拍验收", status: "pending" },
            ],
            lanes: [
              { id: "l-run", name: "后端子体", status: "running", step: "校验 SSE 广播" },
              { id: "l-wait", name: "审批子体", status: "waiting", step: "等待确认配色方案" },
            ],
            artifacts: [
              { kind: "file", label: "daemon/surface-routes.mjs", detail: "+338 行" },
              { kind: "test", label: "Vitest 套件", detail: "准备执行" },
            ],
          },
        }),
      });
      expect(asmRes.status).toBe(200);
      const asmData = (await asmRes.json()) as {
        ok: boolean;
        assembled: Array<{ id: string; trigger: string; pinned: boolean }>;
        taskGlass: {
          attentionState: string;
          attentionText: string;
          secondsSinceLastAction: number;
          stalled: boolean;
          lanes: Array<{ id: string; status: string }>;
          artifacts: Array<{ kind: string; label: string }>;
        };
      };
      expect(asmData.ok).toBe(true);
      expect(asmData.assembled.map((m) => m.id)).toEqual(["glass", "undo", "mobile"]);
      expect(asmData.taskGlass.attentionState).toBe("hands_off");
      expect(asmData.taskGlass.secondsSinceLastAction).toBe(0);
      expect(asmData.taskGlass.stalled).toBe(false);
      // Waiting lane automatically promoted ahead of running lane
      expect(asmData.taskGlass.lanes[0]?.id).toBe("l-wait");
      expect(asmData.taskGlass.artifacts).toHaveLength(2);
      expect(emitted.some((e) => e.name === "surface.updated")).toBe(true);

      // 3. Honest >60s stalled derivation (never fakes spinning!)
      fakeNow += 65_000;
      const staleRes = await fetch(`${origin}/api/exoskeleton/surface/state`);
      const staleData = (await staleRes.json()) as {
        taskGlass: {
          attentionState: string;
          attentionText: string;
          secondsSinceLastAction: number;
          stalled: boolean;
          lanes: Array<{ id: string; status: string }>;
        };
      };
      expect(staleData.taskGlass.attentionState).toBe("stalled");
      expect(staleData.taskGlass.stalled).toBe(true);
      expect(staleData.taskGlass.attentionText).toContain("已停顿");
      expect(staleData.taskGlass.secondsSinceLastAction).toBe(65);
      // Running lane with >60s silence also honestly derives stalled
      expect(staleData.taskGlass.lanes.find((l) => l.id === "l-run")?.status).toBe("stalled");

      // 4. Pin persistence to surface-prefs.json & agent cannot force-dismiss pinned module
      const pinRes = await fetch(`${origin}/api/exoskeleton/surface/pin`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ moduleId: "undo", pinned: true }),
      });
      expect(pinRes.status).toBe(200);
      const prefsFile = join(exoHome, "surface-prefs.json");
      expect(existsSync(prefsFile)).toBe(true);
      const prefsDisk = JSON.parse(readFileSync(prefsFile, "utf8")) as { pinned: string[] };
      expect(prefsDisk.pinned).toContain("undo");

      const agentDismiss = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ dismiss: ["undo", "mobile"], trigger: "agent" }),
      });
      const afterDismiss = (await agentDismiss.json()) as { assembled: Array<{ id: string }> };
      expect(afterDismiss.assembled.some((m) => m.id === "undo")).toBe(true);
      expect(afterDismiss.assembled.some((m) => m.id === "mobile")).toBe(false);

      // Reloading a fresh surface instance restores pinned modules from surface-prefs.json
      const webServer2 = createHttpWebServerAdapter();
      const restored = mountSurfaceRoutes(webServer2, { exoHome, getWorkspaceDir: () => wsDir });
      try {
        const restoredState = restored.getState();
        expect(restoredState.assembled.some((m: { id: string; pinned: boolean }) => m.id === "undo" && m.pinned)).toBe(true);
      } finally {
        restored.dispose();
      }
    } finally {
      surface.dispose();
    }
  });

  it("auto-pulses taskGlass and broadcasts SSE surface.updated when vitals/telemetry receives hook events on live daemon", async () => {
    const root = makeTempDir("exo-surface-sse-");
    const exoHome = join(root, "home");
    const wsDir = join(root, "ws");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
    });
    liveDaemons.push(daemon);

    // Subscribe to live SSE stream on the daemon
    const receivedSse = new Promise<Record<string, unknown>>((resolveSse, rejectSse) => {
      const req = http.get(`${daemon.apiBase}/events`, (res) => {
        let buf = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          buf += chunk;
          const blocks = buf.split("\n\n");
          buf = blocks.pop() || "";
          for (const block of blocks) {
            if (!block.includes("event: surface.updated")) continue;
            const dataLine = block.split("\n").find((l) => l.startsWith("data:"));
            if (!dataLine) continue;
            try {
              const parsed = JSON.parse(dataLine.slice(5).trim()) as Record<string, unknown>;
              req.destroy();
              resolveSse(parsed);
              return;
            } catch { /* wait next */ }
          }
        });
      });
      req.on("error", (err) => rejectSse(err));
      const t = setTimeout(() => {
        req.destroy();
        rejectSse(new Error("Timed out waiting for surface.updated SSE event"));
      }, 6000);
      t.unref?.();
    });

    await new Promise((r) => setTimeout(r, 120));

    // Trigger real telemetry event (as exo-hook.mjs does on PreInvocation)
    const telRes = await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        source: "antigravity",
        hookEvent: "PreInvocation",
        step: 4,
        event: { title: "反重力推理心跳 · 第 4 轮", detail: "gemini-pro", kind: "info" },
      }),
    });
    expect(telRes.status).toBe(200);

    const ssePayload = await receivedSse;
    const tg = ssePayload.taskGlass as { attentionState: string; lastActionSummary: string; lastActionAt: string };
    expect(tg.attentionState).toBe("hands_off");
    expect(tg.lastActionSummary).toContain("第 4 轮");
    expect(typeof tg.lastActionAt).toBe("string");

    // Verify /api/exoskeleton/surface/state reflects the same truth
    const stateRes = await fetch(`${daemon.origin}/api/exoskeleton/surface/state`);
    expect(stateRes.status).toBe(200);
    const stateBody = (await stateRes.json()) as { ok: boolean; taskGlass: { lastActionSummary: string } };
    expect(stateBody.ok).toBe(true);
    expect(stateBody.taskGlass.lastActionSummary).toContain("第 4 轮");
  }, 15_000);
});
