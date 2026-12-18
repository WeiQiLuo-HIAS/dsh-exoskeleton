import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  computeDaemonIsolation,
  ensureExoskeletonDaemon,
  probeDaemonHealth,
  readRuntimeInfo,
} from "./ensure-daemon.mjs";
import { resolveDaemonIsolation, startExoskeletonDaemon } from "./server.mjs";
import { ALREADY_RUNNING_CODE, querySingleInstanceGate } from "./single-instance-gate.mjs";
import { resolveWorkbenchHome } from "../loader/host-config.js";
import { homedir } from "node:os";

const SERVER_SCRIPT = fileURLToPath(new URL("./server.mjs", import.meta.url));

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const spawnedPids = new Set<number>();

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return Boolean(err && typeof err === "object" && (err as { code?: string }).code === "EPERM");
  }
}

async function waitForPidExit(pid: number, timeoutMs = 3000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 60));
  }
  return !isPidAlive(pid);
}

async function killSpawnedPid(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  if (!isPidAlive(pid)) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch { /* ignore */ }
  const exited = await waitForPidExit(pid, 2000);
  if (!exited) {
    try {
      process.kill(pid, "SIGKILL");
    } catch { /* ignore */ }
    await waitForPidExit(pid, 1500);
  }
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  for (const pid of [...spawnedPids]) {
    await killSpawnedPid(pid);
    spawnedPids.delete(pid);
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch { /* ignore transient Windows file lock */ }
    }
  }
});

describe("Exoskeleton Core Daemon (standalone)", () => {
  it("boots independently without DSH and serves health, standalone UI, offline vendor, state, and client bundle", async () => {
    const root = makeTempDir("exo-daemon-core-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    expect(daemon.port).toBeGreaterThan(0);
    expect(daemon.origin).toBe(`http://127.0.0.1:${daemon.port}`);
    expect(daemon.apiBase).toBe(`${daemon.origin}/api/workbench-v2`);
    expect(daemon.uiUrl).toBe(`${daemon.origin}/`);

    // 1. GET /health
    const healthRes = await fetch(`${daemon.origin}/health`);
    expect(healthRes.status).toBe(200);
    const health = (await healthRes.json()) as Record<string, unknown>;
    expect(health.ok).toBe(true);
    expect(health.standalone).toBe(true);
    expect(health.pid).toBe(process.pid);
    expect(health.port).toBe(daemon.port);
    expect(health.origin).toBe(daemon.origin);
    expect(health.apiBase).toBe(daemon.apiBase);
    expect(health.uiUrl).toBe(daemon.uiUrl);
    expect(typeof health.version).toBe("string");
    expect(typeof health.uptimeSec).toBe("number");

    // 2. GET / (standalone console HTML with native sidebar host shim & client bundle)
    const uiRes = await fetch(`${daemon.origin}/`);
    expect(uiRes.status).toBe(200);
    expect(uiRes.headers.get("content-type")).toContain("text/html");
    const html = await uiRes.text();
    expect(html).toContain("/api/workbench-v2/client-bundle.js");
    expect(html).toContain("/vendor/react.production.min.js");
    expect(html).toContain("/vendor/react-dom.production.min.js");
    expect(html).toContain("sidebarRight");
    expect(html).toContain("sidebarRightTabs");
    expect(html).toContain("sidebar.right.pane.tab");

    // 3. GET /vendor/* offline React assets + traversal guard
    const reactRes = await fetch(`${daemon.origin}/vendor/react.production.min.js`);
    expect(reactRes.status).toBe(200);
    expect(reactRes.headers.get("content-type")).toContain("javascript");
    const reactSrc = await reactRes.text();
    expect(reactSrc.length).toBeGreaterThan(5000);
    expect(reactSrc).toContain("React");

    const reactDomRes = await fetch(`${daemon.origin}/vendor/react-dom.production.min.js`);
    expect(reactDomRes.status).toBe(200);
    expect((await reactDomRes.text()).length).toBeGreaterThan(50000);

    const traversalRes = await fetch(`${daemon.origin}/vendor/..%2F..%2Fpackage.json`);
    expect(traversalRes.status).toBe(404);

    // 4. GET /api/workbench-v2/state
    const stateRes = await fetch(`${daemon.apiBase}/state`);
    expect(stateRes.status).toBe(200);
    const state = (await stateRes.json()) as Record<string, unknown>;
    expect(state.workspaceDir).toBe(workspaceDir);
    expect(Array.isArray(state.parts)).toBe(true);
    expect((state.parts as unknown[]).length).toBeGreaterThanOrEqual(16);
    expect(Array.isArray(state.panels)).toBe(true);
    expect(Array.isArray(state.tools)).toBe(true);

    // 5. GET /api/workbench-v2/client-bundle.js
    const bundleRes = await fetch(`${daemon.apiBase}/client-bundle.js`);
    expect(bundleRes.status).toBe(200);
    expect(bundleRes.headers.get("content-type")).toContain("javascript");
    const bundleText = await bundleRes.text();
    expect(bundleText).toContain("__ModuleLoader__");

    // 5b. Core workbench routes (/parts & POST /tool) work end-to-end without DSH
    const partsRes = await fetch(`${daemon.apiBase}/parts`);
    expect(partsRes.status).toBe(200);
    const partsList = (await partsRes.json()) as unknown[];
    expect(Array.isArray(partsList)).toBe(true);
    expect(partsList.length).toBeGreaterThanOrEqual(16);

    const toolRes = await fetch(`${daemon.apiBase}/tool`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "wb_surface", args: { action: "catalog" }, actor: "standalone-test" }),
    });
    expect(toolRes.status).toBe(200);
    const toolBody = (await toolRes.json()) as { ok: boolean; data?: Record<string, unknown> };
    expect(toolBody.ok).toBe(true);
    expect(toolBody.data).toBeTruthy();

    // 6. runtime.json persisted with full discovery metadata and cleaned up on close()
    expect(existsSync(runtimeFilePath)).toBe(true);
    const persisted = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as Record<string, unknown>;
    expect(persisted.version).toBe(1);
    expect(persisted.pid).toBe(process.pid);
    expect(persisted.port).toBe(daemon.port);
    expect(persisted.origin).toBe(daemon.origin);
    expect(persisted.apiBase).toBe(daemon.apiBase);
    expect(persisted.uiUrl).toBe(daemon.uiUrl);
    expect(persisted.activeWorkspaceDir).toBe(workspaceDir);
    expect(Array.isArray(persisted.workspaces)).toBe(true);

    await daemon.close();
    liveDaemons.pop();
    expect(existsSync(runtimeFilePath)).toBe(false);
  });

  it("does not remove runtime.json on close if another pid took ownership", async () => {
    const root = makeTempDir("exo-daemon-owner-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    // Simulate a newer process taking over runtime.json.
    writeFileSync(
      runtimeFilePath,
      JSON.stringify({ version: 1, pid: process.pid + 99999, port: 59999, origin: "http://127.0.0.1:59999" }),
      "utf8",
    );

    await daemon.close();
    liveDaemons.pop();
    expect(existsSync(runtimeFilePath)).toBe(true);
    const after = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as { pid: number };
    expect(after.pid).toBe(process.pid + 99999);
  });

  it("negotiates capabilities across dsh and antigravity shells, updates runtime.json, broadcasts SSE, and serves adapter-spec", async () => {
    const root = makeTempDir("exo-daemon-shells-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    // Connect a real SSE client to verify `shell.updated` push.
    const sseChunks: string[] = [];
    const sseReq = http.get(`${daemon.apiBase}/events`);
    await new Promise<void>((resolveConnected, rejectConnected) => {
      sseReq.on("error", rejectConnected);
      sseReq.on("response", (res) => {
        res.setEncoding("utf8");
        res.on("data", (chunk) => sseChunks.push(String(chunk)));
        resolveConnected();
      });
    });

    try {
      // Initial capabilities: standalone only, no shells yet
      const initCapRes = await fetch(`${daemon.apiBase}/capabilities`);
      expect(initCapRes.status).toBe(200);
      const initCap = (await initCapRes.json()) as {
        ok: boolean;
        standalone: boolean;
        connectedShells: unknown[];
        effectiveCapabilities: string[];
      };
      expect(initCap.ok).toBe(true);
      expect(initCap.standalone).toBe(true);
      expect(initCap.connectedShells).toEqual([]);
      expect(initCap.effectiveCapabilities).toEqual([]);

      // Register DSH shell
      const dshRegRes = await fetch(`${daemon.apiBase}/shell/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostId: "dsh",
          hostName: "DeepSeek Harness",
          pid: process.pid,
          capabilities: [
            "ui.sidePane",
            "ui.inputDock",
            "host.spawnSession",
            "host.confineTools",
            "host.cuaGuard",
          ],
        }),
      });
      expect(dshRegRes.status).toBe(200);
      const dshReg = (await dshRegRes.json()) as {
        ok: boolean;
        shell: { hostId: string; capabilities: string[] };
        effectiveCapabilities: string[];
      };
      expect(dshReg.ok).toBe(true);
      expect(dshReg.shell.hostId).toBe("dsh");
      expect(dshReg.effectiveCapabilities).toEqual([
        "host.confineTools",
        "host.cuaGuard",
        "host.spawnSession",
        "ui.inputDock",
        "ui.sidePane",
      ]);

      // Register Antigravity shell
      const agyRegRes = await fetch(`${daemon.apiBase}/shell/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostId: "antigravity",
          hostName: "Antigravity",
          pid: process.pid,
          capabilities: ["ui.sidePane", "chat.sendMessage", "chat.attachContext"],
          callbackUrl: "http://127.0.0.1:0/callback",
        }),
      });
      expect(agyRegRes.status).toBe(200);

      // Combined capabilities across both shells
      const bothCapRes = await fetch(`${daemon.apiBase}/capabilities`);
      expect(bothCapRes.status).toBe(200);
      const bothCap = (await bothCapRes.json()) as {
        ok: boolean;
        standalone: boolean;
        connectedShells: Array<{ hostId: string }>;
        effectiveCapabilities: string[];
      };
      expect(bothCap.ok).toBe(true);
      expect(bothCap.standalone).toBe(true);
      expect(bothCap.connectedShells.map((s) => s.hostId)).toEqual(["antigravity", "dsh"]);
      expect(bothCap.effectiveCapabilities).toEqual([
        "chat.attachContext",
        "chat.sendMessage",
        "host.confineTools",
        "host.cuaGuard",
        "host.spawnSession",
        "ui.inputDock",
        "ui.sidePane",
      ]);

      // runtime.json reflects merged shells
      const runtimeAfterBoth = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as {
        shells: Record<string, { connected: boolean; capabilities: string[] }>;
      };
      expect(runtimeAfterBoth.shells.dsh?.connected).toBe(true);
      expect(runtimeAfterBoth.shells.antigravity?.connected).toBe(true);

      // Unregister DSH shell -> capabilities contract cleanly to Antigravity only
      const unregRes = await fetch(`${daemon.apiBase}/shell/unregister`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ hostId: "dsh" }),
      });
      expect(unregRes.status).toBe(200);
      const unreg = (await unregRes.json()) as { ok: boolean; removed: boolean; effectiveCapabilities: string[] };
      expect(unreg.ok).toBe(true);
      expect(unreg.removed).toBe(true);
      expect(unreg.effectiveCapabilities).toEqual(["chat.attachContext", "chat.sendMessage", "ui.sidePane"]);

      const afterCapRes = await fetch(`${daemon.apiBase}/capabilities`);
      const afterCap = (await afterCapRes.json()) as {
        connectedShells: Array<{ hostId: string }>;
        effectiveCapabilities: string[];
      };
      expect(afterCap.connectedShells.map((s) => s.hostId)).toEqual(["antigravity"]);
      expect(afterCap.effectiveCapabilities).toEqual(["chat.attachContext", "chat.sendMessage", "ui.sidePane"]);

      const runtimeAfterUnreg = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as {
        shells: Record<string, unknown>;
      };
      expect(runtimeAfterUnreg.shells.dsh).toBeUndefined();
      expect(runtimeAfterUnreg.shells.antigravity).toBeDefined();

      // SSE stream received shell.updated broadcast
      await new Promise((r) => setTimeout(r, 40));
      expect(sseChunks.join("")).toContain("event: shell.updated");

      // GET /api/workbench-v2/adapter-spec
      const specRes = await fetch(`${daemon.apiBase}/adapter-spec`);
      expect(specRes.status).toBe(200);
      const spec = (await specRes.json()) as {
        ok: boolean;
        standalone: boolean;
        seams: Array<{ id: string }>;
        supportedCapabilities: Array<{ id: string }>;
        endpoints: Record<string, string>;
        referenceShells: { dsh: { path: string }; antigravity: { path: string } };
      };
      expect(spec.ok).toBe(true);
      expect(spec.standalone).toBe(true);
      expect(spec.seams).toHaveLength(4);
      expect(spec.supportedCapabilities.map((c) => c.id)).toEqual(
        expect.arrayContaining([
          "ui.sidePane",
          "ui.inputDock",
          "chat.sendMessage",
          "chat.attachContext",
          "host.spawnSession",
          "host.confineTools",
          "host.cuaGuard",
        ]),
      );
      expect(spec.endpoints.shellRegister).toContain("/api/workbench-v2/shell/register");
      expect(spec.endpoints.capabilities).toContain("/api/workbench-v2/capabilities");
      expect(spec.endpoints.tool).toContain("/api/workbench-v2/tool");
      expect(spec.referenceShells.dsh.path).toBe("shells/dsh/");
      expect(spec.referenceShells.antigravity.path).toBe("shells/antigravity/");
    } finally {
      sseReq.destroy();
    }
  });

  it("ensureExoskeletonDaemon spawns once, reuses across sequential and concurrent calls, and leaves zero zombie processes", async () => {
    const root = makeTempDir("exo-ensure-e2e-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    expect(readRuntimeInfo({ runtimeFilePath })).toBeNull();

    // 1. Cold start -> spawns detached child process and returns reused: false
    const first = await ensureExoskeletonDaemon({
      homeDir,
      workspaceDir,
      runtimeFilePath,
      startTimeoutMs: 8000,
    });
    spawnedPids.add(first.pid);

    expect(first.ok).toBe(true);
    expect(first.reused).toBe(false);
    expect(first.pid).toBeGreaterThan(0);
    expect(first.pid).not.toBe(process.pid);
    expect(first.port).toBeGreaterThan(0);

    const probed = await probeDaemonHealth(first.origin, 500);
    expect(probed?.ok).toBe(true);
    expect(probed?.pid).toBe(first.pid);

    // 2. Second sequential call -> reuses the same instance
    const second = await ensureExoskeletonDaemon({
      homeDir,
      workspaceDir,
      runtimeFilePath,
    });
    expect(second.reused).toBe(true);
    expect(second.pid).toBe(first.pid);
    expect(second.port).toBe(first.port);

    // 3. Concurrent Promise.all while alive -> both reuse the same pid/port
    const [warmA, warmB] = await Promise.all([
      ensureExoskeletonDaemon({ homeDir, workspaceDir, runtimeFilePath }),
      ensureExoskeletonDaemon({ homeDir, workspaceDir, runtimeFilePath }),
    ]);
    expect(warmA.reused).toBe(true);
    expect(warmB.reused).toBe(true);
    expect(warmA.pid).toBe(first.pid);
    expect(warmB.pid).toBe(first.pid);
    expect(warmA.port).toBe(first.port);
    expect(warmB.port).toBe(first.port);

    // Terminate the first child and confirm clean exit
    await killSpawnedPid(first.pid);
    spawnedPids.delete(first.pid);
    expect(isPidAlive(first.pid)).toBe(false);
  }, 20_000);

  it("atomic lock prevents duplicate spawns on cold concurrent Promise.all and recovers stale >5s locks", async () => {
    // Part A: cold concurrent Promise.all
    const coldRoot = makeTempDir("exo-ensure-race-");
    const coldHome = join(coldRoot, "exo-home");
    const coldWs = join(coldRoot, "workspace");
    mkdirSync(coldWs, { recursive: true });
    const coldRuntime = join(coldHome, "runtime.json");

    const [r1, r2] = await Promise.all([
      ensureExoskeletonDaemon({ homeDir: coldHome, workspaceDir: coldWs, runtimeFilePath: coldRuntime, startTimeoutMs: 8000 }),
      ensureExoskeletonDaemon({ homeDir: coldHome, workspaceDir: coldWs, runtimeFilePath: coldRuntime, startTimeoutMs: 8000 }),
    ]);
    spawnedPids.add(r1.pid);
    spawnedPids.add(r2.pid);

    expect(r1.pid).toBe(r2.pid);
    expect(r1.port).toBe(r2.port);
    expect([r1.reused, r2.reused].sort()).toEqual([false, true]);

    await killSpawnedPid(r1.pid);
    spawnedPids.delete(r1.pid);
    expect(isPidAlive(r1.pid)).toBe(false);

    // Part B: stale lock (>5s) recovery
    const staleRoot = makeTempDir("exo-ensure-stale-");
    const staleHome = join(staleRoot, "exo-home");
    const staleWs = join(staleRoot, "workspace");
    mkdirSync(staleHome, { recursive: true });
    mkdirSync(staleWs, { recursive: true });
    const staleRuntime = join(staleHome, "runtime.json");
    const staleLock = join(staleHome, "daemon.lock");
    const oldMs = Date.now() - 10_000;
    writeFileSync(staleLock, JSON.stringify({ pid: 999999, token: "stale", createdAt: oldMs }), "utf8");
    const oldDate = new Date(oldMs);
    utimesSync(staleLock, oldDate, oldDate);

    const recovered = await ensureExoskeletonDaemon({
      homeDir: staleHome,
      workspaceDir: staleWs,
      runtimeFilePath: staleRuntime,
      lockFilePath: staleLock,
      startTimeoutMs: 8000,
    });
    spawnedPids.add(recovered.pid);

    expect(recovered.ok).toBe(true);
    expect(recovered.reused).toBe(false);
    expect(recovered.pid).not.toBe(process.pid);

    await killSpawnedPid(recovered.pid);
    spawnedPids.delete(recovered.pid);
    expect(isPidAlive(recovered.pid)).toBe(false);
  }, 25_000);

  it("never misclassifies default ~/.exoskeleton/runtime.json as isolated and forwards cockpit/dispatch to online DSH host", async () => {
    const defaultExoHome = join(homedir(), ".exoskeleton");
    const defaultRuntimeFile = join(defaultExoHome, "runtime.json");

    // 1. Default runtime path must NOT trigger isolation (shares ~/.dsh/workbench-v2 with DSH)
    const defIso = resolveDaemonIsolation({ runtimeFilePath: defaultRuntimeFile }, {});
    expect(defIso.isIsolated).toBe(false);
    expect(defIso.workbenchHome).toBe(resolveWorkbenchHome(undefined, {}));

    const defEnsureIso = computeDaemonIsolation({ runtimeFilePath: defaultRuntimeFile }, {});
    expect(defEnsureIso.isIsolated).toBe(false);

    // 2. Non-default homeDir / runtimeFile / isolated flag / env MUST isolate
    const customRoot = makeTempDir("exo-iso-check-");
    expect(resolveDaemonIsolation({ homeDir: customRoot }, {}).isIsolated).toBe(true);
    expect(resolveDaemonIsolation({ runtimeFilePath: join(customRoot, "runtime.json") }, {}).isIsolated).toBe(true);
    expect(resolveDaemonIsolation({ isolated: true }, {}).isIsolated).toBe(true);
    expect(resolveDaemonIsolation({}, { EXOSKELETON_HOME: customRoot }).isIsolated).toBe(true);
    expect(computeDaemonIsolation({ homeDir: customRoot }, {}).isIsolated).toBe(true);

    // 3. Cockpit dispatch: honest monitor_only when no host callbackUrl, real forwarding when DSH callbackUrl registered
    const homeDir = join(customRoot, "exo-home");
    const wsDir = join(customRoot, "workspace");
    mkdirSync(wsDir, { recursive: true });
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir: wsDir,
      runtimeFilePath: join(homeDir, "runtime.json"),
    });
    liveDaemons.push(daemon);
    expect(daemon.isIsolated).toBe(true);

    const noHostRes = await fetch(`${daemon.origin}/api/exoskeleton/cockpit/dispatch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "查一下当前状态" }),
    });
    expect(noHostRes.status).toBe(200);
    const noHostBody = (await noHostRes.json()) as { ok: boolean; forwarded: boolean; reason: string; mode: string; message: string };
    expect(noHostBody.ok).toBe(false);
    expect(noHostBody.forwarded).toBe(false);
    expect(noHostBody.reason).toBe("no_host");
    expect(noHostBody.mode).toBe("monitor_only");
    expect(noHostBody.message).toContain("监控与记忆台");

    // Spin up a mock local DSH host endpoint and register its callbackUrl
    let capturedAuth = "";
    let capturedBody: Record<string, unknown> = {};
    const mockDsh = http.createServer((req, res) => {
      capturedAuth = String(req.headers.authorization || "");
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        capturedBody = raw ? (JSON.parse(raw) as Record<string, unknown>) : {};
        res.statusCode = 200;
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: true, reply: "DSH 真实回复：已收到并处理。" }));
      });
    });
    await new Promise<void>((resolveListen) => mockDsh.listen(0, "127.0.0.1", () => resolveListen()));
    const dshAddr = mockDsh.address();
    const dshPort = typeof dshAddr === "object" && dshAddr ? dshAddr.port : 0;

    try {
      const regRes = await fetch(`${daemon.apiBase}/shell/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          hostId: "dsh",
          hostName: "DeepSeek Harness",
          capabilities: ["ui.sidePane"],
          callbackUrl: `http://127.0.0.1:${dshPort}/api/workbench-v2`,
        }),
      });
      expect(regRes.status).toBe(200);

      const fwdRes = await fetch(`${daemon.origin}/api/exoskeleton/cockpit/dispatch`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text: "进度" }),
      });
      expect(fwdRes.status).toBe(200);
      const fwdBody = (await fwdRes.json()) as { ok: boolean; forwarded: boolean; hostId: string; reply: string };
      expect(fwdBody.ok).toBe(true);
      expect(fwdBody.forwarded).toBe(true);
      expect(fwdBody.hostId).toBe("dsh");
      expect(fwdBody.reply).toBe("DSH 真实回复：已收到并处理。");
      expect(capturedBody.text).toBe("进度");
      expect(capturedAuth).toMatch(/^Bearer\s+[a-f0-9]{16,}$/i);
    } finally {
      await new Promise<void>((resolveClose) => mockDsh.close(() => resolveClose()));
    }
  });

  it("OS-kernel single-instance gate physically blocks duplicate starts and survives 20-way concurrent spawn storm with exactly 1 survivor", async () => {
    // Part A: in-process duplicate start for same homeDir is immediately rejected by OS gate
    const dupRoot = makeTempDir("exo-gate-dup-");
    const dupHome = join(dupRoot, "exo-home");
    const dupWs = join(dupRoot, "workspace");
    mkdirSync(dupWs, { recursive: true });
    const first = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: dupHome,
      workspaceDir: dupWs,
      runtimeFilePath: join(dupHome, "runtime.json"),
    });
    liveDaemons.push(first);

    let caughtCode = "";
    try {
      const second = await startExoskeletonDaemon({
        host: "127.0.0.1",
        port: 0,
        homeDir: dupHome,
        workspaceDir: dupWs,
        runtimeFilePath: join(dupHome, "runtime.json"),
      });
      liveDaemons.push(second);
    } catch (err) {
      caughtCode = err && typeof err === "object" ? String((err as { code?: unknown }).code || "") : "";
    }
    expect(caughtCode).toBe(ALREADY_RUNNING_CODE);
    const gateInfo = await querySingleInstanceGate(dupHome, 500);
    expect(gateInfo?.ok).toBe(true);
    expect(gateInfo?.pid).toBe(process.pid);
    expect(gateInfo?.port).toBe(first.port);
    await first.close();
    liveDaemons.pop();

    // Part B: 20 simultaneous real OS processes race for the same exoHome — kernel allows strictly 1 survivor
    const stormRoot = makeTempDir("exo-gate-storm-");
    const stormHome = join(stormRoot, "exo-home");
    const stormWs = join(stormRoot, "workspace");
    mkdirSync(stormWs, { recursive: true });

    const TOTAL = 20;
    const children: Array<{ pid: number; exited: boolean; exitCode: number | null; stderr: string; child: ReturnType<typeof spawn> }> = [];
    for (let i = 0; i < TOTAL; i += 1) {
      const child = spawn(
        process.execPath,
        [SERVER_SCRIPT, "--home-dir", stormHome, "--workspace-dir", stormWs, "--isolated", "--no-legacy-endpoint"],
        { stdio: ["ignore", "ignore", "pipe"], windowsHide: true },
      );
      const rec = { pid: child.pid || 0, exited: false, exitCode: null as number | null, stderr: "", child };
      if (rec.pid > 0) spawnedPids.add(rec.pid);
      child.stderr?.on("data", (d) => { rec.stderr += String(d); });
      child.on("exit", (code) => {
        rec.exited = true;
        rec.exitCode = code;
      });
      children.push(rec);
    }

    // Wait until 19 losers exit cleanly and the single winner is healthy on the OS gate
    const deadline = Date.now() + 15_000;
    let liveGate: Record<string, unknown> | null = null;
    while (Date.now() < deadline) {
      const exitedCount = children.filter((c) => c.exited).length;
      if (!liveGate) {
        const q = await querySingleInstanceGate(stormHome, 350);
        if (q && q.ok === true && typeof q.origin === "string") liveGate = q;
      }
      if (exitedCount >= TOTAL - 1 && liveGate) break;
      await new Promise((r) => setTimeout(r, 120));
    }

    const survivors = children.filter((c) => !c.exited && isPidAlive(c.pid));
    const losers = children.filter((c) => c.exited);
    expect(survivors.length).toBe(1);
    expect(losers.length).toBe(TOTAL - 1);
    const badLosers = losers.filter((c) => c.exitCode !== 0).map((c) => ({ code: c.exitCode, err: c.stderr.trim().slice(0, 260) }));
    expect(badLosers).toEqual([]);
    expect(liveGate?.ok).toBe(true);
    expect(liveGate?.pid).toBe(survivors[0].pid);

    const health = await probeDaemonHealth(String(liveGate?.origin || ""), 1500);
    expect(health?.ok).toBe(true);
    expect(health?.pid).toBe(survivors[0].pid);

    await killSpawnedPid(survivors[0].pid);
    spawnedPids.delete(survivors[0].pid);
    expect(isPidAlive(survivors[0].pid)).toBe(false);
    // Kernel reclaims pipe immediately once the winner exits
    expect(await querySingleInstanceGate(stormHome, 300)).toBeNull();
  }, 25_000);
});
