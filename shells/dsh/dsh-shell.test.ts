import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startExoskeletonDaemon } from "../../daemon/server.mjs";
import { apply as applyDshPlugin } from "../../loader/index.js";
import {
  DSH_HOST_ID,
  DSH_HOST_NAME,
  DSH_SHELL_CAPABILITIES,
  createDshShellBridge,
} from "./index.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];
const liveBridges: Array<{ dispose: () => Promise<unknown> }> = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function allocateClosedPort(): Promise<number> {
  const srv = http.createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    srv.once("error", rejectListen);
    srv.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = srv.address();
  const port = typeof addr === "object" && addr ? addr.port : 0;
  await new Promise<void>((resolveClose) => srv.close(() => resolveClose()));
  return port;
}

async function waitUntil(predicate: () => Promise<boolean> | boolean, timeoutMs = 4000, stepMs = 40): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  return Boolean(await predicate());
}

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();
    if (fn) {
      try {
        await fn();
      } catch { /* ignore cleanup error */ }
    }
  }
  while (liveBridges.length > 0) {
    const bridge = liveBridges.pop();
    if (bridge) await bridge.dispose().catch(() => {});
  }
  while (liveDaemons.length > 0) {
    const daemon = liveDaemons.pop();
    if (daemon) await daemon.close().catch(() => {});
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

describe("DSH L1 thin-shell adapter (shells/dsh)", () => {
  it("exports the 6 frozen DSH L1 privilege capabilities", () => {
    expect(DSH_HOST_ID).toBe("dsh");
    expect(DSH_HOST_NAME).toBe("DeepSeek Harness");
    expect(Object.isFrozen(DSH_SHELL_CAPABILITIES)).toBe(true);
    expect([...DSH_SHELL_CAPABILITIES]).toEqual([
      "ui.embedPane",
      "ui.inputDock",
      "hook.observeTurn",
      "session.wake",
      "guard.confineTools",
      "guard.cuaGuard",
    ]);
  });

  it("silently degrades with zero errors and zero disk side effects when no daemon is running", async () => {
    const root = makeTempDir("dsh-shell-nodaemon-");
    const runtimeFilePath = join(root, "exo-home", "runtime.json");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });

    const bridge = createDshShellBridge({
      workspaceDir,
      version: "0.4.5-test",
      runtimeFilePath,
      autoStartDaemon: false,
    });
    liveBridges.push(bridge);

    const startRes = await bridge.start();
    expect(startRes.ok).toBe(false);
    expect(startRes.connected).toBe(false);
    expect(startRes.degraded).toBe(true);
    expect(startRes.reason).toBe("daemon-not-found");
    // Must never create runtime.json or directories in non-intrusive mode.
    expect(existsSync(join(root, "exo-home"))).toBe(false);

    const wsRes = await bridge.updateWorkspace(join(root, "workspace-2"));
    expect(wsRes.connected).toBe(false);

    const unregRes = await bridge.unregister();
    expect(unregRes.ok).toBe(true);
    expect(unregRes.skipped).toBe(true);

    const disposeRes = await bridge.dispose();
    expect(disposeRes.ok).toBe(true);
    expect(bridge.getState().disposed).toBe(true);
  });

  it("honestly degrades on a stale runtime.json pointing at an unreachable port (no fake green)", async () => {
    const root = makeTempDir("dsh-shell-stale-");
    const exoHome = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(workspaceDir, { recursive: true });

    const deadPort = await allocateClosedPort();
    const runtimeFilePath = join(exoHome, "runtime.json");
    writeFileSync(
      runtimeFilePath,
      JSON.stringify({
        version: 1,
        pid: 999999,
        host: "127.0.0.1",
        port: deadPort,
        origin: `http://127.0.0.1:${deadPort}`,
        apiBase: `http://127.0.0.1:${deadPort}/api/workbench-v2`,
        uiUrl: `http://127.0.0.1:${deadPort}/`,
      }),
      "utf8",
    );

    const bridge = createDshShellBridge({
      workspaceDir,
      runtimeFilePath,
      autoStartDaemon: false,
      healthTimeoutMs: 250,
    });
    liveBridges.push(bridge);

    const res = await bridge.start();
    expect(res.ok).toBe(false);
    expect(res.connected).toBe(false);
    expect(res.degraded).toBe(true);
    expect(res.reason).toBe("daemon-unreachable");
    expect(bridge.getState().connected).toBe(false);
  });

  it("respects EXOSKELETON_DAEMON=1 env flag and explicit autoStartDaemon overrides", () => {
    const fromEnv = createDshShellBridge({ env: { EXOSKELETON_DAEMON: "1" } });
    expect(fromEnv.getState().autoStartDaemon).toBe(true);

    const explicitFalse = createDshShellBridge({
      autoStartDaemon: false,
      env: { EXOSKELETON_DAEMON: "1" },
    });
    expect(explicitFalse.getState().autoStartDaemon).toBe(false);

    const defaultOff = createDshShellBridge({ env: {} });
    expect(defaultOff.getState().autoStartDaemon).toBe(false);
  });

  it("registers DSH capabilities against a real isolated daemon, aggregates with sibling shells, updates metadata, and unregisters cleanly", async () => {
    const root = makeTempDir("dsh-shell-live-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace-a");
    const workspaceDirB = join(root, "workspace-b");
    mkdirSync(workspaceDir, { recursive: true });
    mkdirSync(workspaceDirB, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    const bridge = createDshShellBridge({
      workspaceDir,
      version: "0.4.5-test",
      runtimeFilePath,
      callbackUrl: "http://127.0.0.1:43210/api/workbench-v2",
      autoStartDaemon: false,
    });
    liveBridges.push(bridge);

    // 1. Register DSH shell
    const reg = await bridge.start();
    expect(reg.ok).toBe(true);
    expect(reg.connected).toBe(true);
    expect(reg.degraded).toBe(false);
    expect(reg.daemon?.origin).toBe(daemon.origin);
    expect(reg.daemon?.apiBase).toBe(daemon.apiBase);

    const sortedDshCaps = [...DSH_SHELL_CAPABILITIES].sort();
    expect(reg.effectiveCapabilities).toEqual(sortedDshCaps);

    // Verify daemon /capabilities & persisted runtime.json
    const capRes = await fetch(`${daemon.apiBase}/capabilities`);
    expect(capRes.status).toBe(200);
    const capBody = (await capRes.json()) as {
      ok: boolean;
      connectedShells: Array<{ hostId: string; hostName: string; capabilities: string[]; callbackUrl?: string }>;
      effectiveCapabilities: string[];
    };
    expect(capBody.ok).toBe(true);
    expect(capBody.connectedShells).toHaveLength(1);
    expect(capBody.connectedShells[0].hostId).toBe("dsh");
    expect(capBody.connectedShells[0].hostName).toBe("DeepSeek Harness");
    expect(capBody.connectedShells[0].capabilities).toEqual(sortedDshCaps);
    expect(capBody.connectedShells[0].callbackUrl).toBe("http://127.0.0.1:43210/api/workbench-v2");
    expect(capBody.effectiveCapabilities).toEqual(sortedDshCaps);

    const runtimeJson = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as {
      shells: Record<string, { connected: boolean; capabilities: string[]; callbackUrl?: string }>;
    };
    expect(runtimeJson.shells.dsh?.connected).toBe(true);
    expect(runtimeJson.shells.dsh?.capabilities).toEqual(sortedDshCaps);
    expect(runtimeJson.shells.dsh?.callbackUrl).toBe("http://127.0.0.1:43210/api/workbench-v2");

    // 2. Sibling shell (antigravity) joins the same daemon -> capabilities union
    const siblingRes = await fetch(`${daemon.apiBase}/shell/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        hostId: "antigravity",
        hostName: "Antigravity",
        pid: process.pid,
        capabilities: ["ui.embedPane", "chat.sendMessage", "chat.attachContext"],
      }),
    });
    expect(siblingRes.status).toBe(200);

    const mergedCap = (await (await fetch(`${daemon.apiBase}/capabilities`)).json()) as {
      connectedShells: Array<{ hostId: string }>;
      effectiveCapabilities: string[];
    };
    expect(mergedCap.connectedShells.map((s) => s.hostId)).toEqual(["antigravity", "dsh"]);
    expect(mergedCap.effectiveCapabilities).toEqual(
      [...new Set([...DSH_SHELL_CAPABILITIES, "chat.sendMessage", "chat.attachContext"])].sort(),
    );

    // 3. Workspace + callbackUrl sync updates daemon metadata cleanly
    const syncRes = await bridge.sync({
      workspaceDir: workspaceDirB,
      callbackUrl: "http://127.0.0.1:43211/api/workbench-v2",
    });
    expect(syncRes.ok).toBe(true);
    expect(bridge.getState().workspaceDir).toBe(workspaceDirB);
    expect(bridge.getState().callbackUrl).toBe("http://127.0.0.1:43211/api/workbench-v2");

    const runtimeAfterSync = JSON.parse(readFileSync(runtimeFilePath, "utf8")) as {
      shells: Record<string, { callbackUrl?: string }>;
    };
    expect(runtimeAfterSync.shells.dsh?.callbackUrl).toBe("http://127.0.0.1:43211/api/workbench-v2");

    // 4. autoStartDaemon: true reuses the already-live daemon without spawning a second process
    const reuseBridge = createDshShellBridge({
      hostId: "dsh-reuse-check",
      workspaceDir,
      runtimeFilePath,
      autoStartDaemon: true,
    });
    liveBridges.push(reuseBridge);
    const reuseRes = await reuseBridge.start();
    expect(reuseRes.ok).toBe(true);
    expect(reuseRes.daemon?.reused).toBe(true);
    expect(reuseRes.daemon?.pid).toBe(process.pid);
    await reuseBridge.dispose();

    // 5. Dispose unregisters DSH while leaving sibling shell intact
    const disposed = await bridge.dispose();
    expect(disposed.ok).toBe(true);
    expect(disposed.unregistered).toBe(true);
    expect(bridge.getState().connected).toBe(false);
    expect(bridge.getState().disposed).toBe(true);

    const afterCap = (await (await fetch(`${daemon.apiBase}/capabilities`)).json()) as {
      connectedShells: Array<{ hostId: string }>;
      effectiveCapabilities: string[];
    };
    expect(afterCap.connectedShells.map((s) => s.hostId)).toEqual(["antigravity"]);
    expect(afterCap.effectiveCapabilities).toEqual(["chat.attachContext", "chat.sendMessage", "ui.embedPane"]);

    // Subsequent start/dispose calls after disposal are safe no-ops
    const restartAfterDispose = await bridge.start();
    expect(restartAfterDispose.ok).toBe(false);
    expect(restartAfterDispose.reason).toBe("disposed");

    const secondDispose = await bridge.dispose();
    expect(secondDispose.ok).toBe(true);
    expect(secondDispose.skipped).toBe(true);
  });

  it("integrates non-intrusively into loader/index.js mount & dispose lifecycle without touching real ~/.exoskeleton", async () => {
    const root = makeTempDir("dsh-loader-bridge-");
    const exoHome = join(root, "exo-home");
    const wbHome = join(root, "wb-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(wbHome, { recursive: true });
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(exoHome, "runtime.json");
    const endpointFile = join(wbHome, "runtime-endpoint.json");

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir,
      runtimeFilePath,
    });
    liveDaemons.push(daemon);

    const listeners = new Map<string, Array<(...args: unknown[]) => unknown>>();
    const mockCtx = {
      on(event: string, fn: (...args: unknown[]) => unknown) {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
        return () => {
          const idx = list.indexOf(fn);
          if (idx >= 0) list.splice(idx, 1);
        };
      },
      inject() {
        // Minimal mock Cordis ctx without host services
      },
    };

    const primaryLoader = applyDshPlugin(mockCtx, {
      homeDir: wbHome,
      workspaceDir,
      runtimeEndpointPath: endpointFile,
      exoskeletonRuntimeFile: runtimeFilePath,
      exoskeletonDaemon: false,
    });
    expect(primaryLoader).toBeTruthy();
    expect(typeof primaryLoader.start).toBe("function");

    cleanups.push(async () => {
      for (const fn of listeners.get("dispose") ?? []) fn();
      await primaryLoader.stop?.().catch?.(() => {});
    });

    // Wait for non-blocking registration fired by loader/index.js
    const registered = await waitUntil(async () => {
      const res = await fetch(`${daemon.apiBase}/capabilities`);
      const data = (await res.json()) as { connectedShells: Array<{ hostId: string }> };
      return data.connectedShells.some((s) => s.hostId === "dsh");
    }, 5000);
    expect(registered).toBe(true);

    const capDuring = (await (await fetch(`${daemon.apiBase}/capabilities`)).json()) as {
      effectiveCapabilities: string[];
    };
    expect(capDuring.effectiveCapabilities).toEqual([...DSH_SHELL_CAPABILITIES].sort());

    // Trigger Cordis dispose -> DSH shell unregisters cleanly
    for (const fn of listeners.get("dispose") ?? []) fn();
    listeners.delete("dispose");

    const unregistered = await waitUntil(async () => {
      const res = await fetch(`${daemon.apiBase}/capabilities`);
      const data = (await res.json()) as { connectedShells: Array<{ hostId: string }> };
      return !data.connectedShells.some((s) => s.hostId === "dsh");
    }, 5000);
    expect(unregistered).toBe(true);

    await primaryLoader.stop?.().catch?.(() => {});
  });

  it("stays completely idle in test environments when no explicit exoskeletonRuntimeFile is passed to loader/index.js", async () => {
    const root = makeTempDir("dsh-loader-test-guard-");
    const wbHome = join(root, "wb-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(wbHome, { recursive: true });
    mkdirSync(workspaceDir, { recursive: true });

    const disposeFns: Array<() => void> = [];
    const mockCtx = {
      on(event: string, fn: () => void) {
        if (event === "dispose") disposeFns.push(fn);
      },
      inject() {},
    };

    const primaryLoader = applyDshPlugin(mockCtx, {
      homeDir: wbHome,
      workspaceDir,
      runtimeEndpointPath: join(wbHome, "runtime-endpoint.json"),
    });
    expect(primaryLoader).toBeTruthy();

    for (const fn of disposeFns) fn();
    await primaryLoader.stop?.().catch?.(() => {});
  });

  it("auto-reconnects when daemon starts later or restarts on a new port, and sync() registers when initially disconnected", async () => {
    const root = makeTempDir("dsh-shell-reconnect-");
    const homeDir = join(root, "exo-home");
    const workspaceDir = join(root, "workspace");
    mkdirSync(workspaceDir, { recursive: true });
    const runtimeFilePath = join(homeDir, "runtime.json");

    const bridge = createDshShellBridge({
      workspaceDir,
      runtimeFilePath,
      callbackUrl: "http://127.0.0.1:43250/api/workbench-v2",
      autoStartDaemon: false,
      enableReconnect: true,
      reconnectIntervalMs: 80,
    });
    liveBridges.push(bridge);

    // 1. DSH starts before daemon -> honestly disconnected, zero disk writes
    const first = await bridge.start();
    expect(first.connected).toBe(false);
    expect(existsSync(homeDir)).toBe(false);

    // 2. Daemon #1 boots -> reconnect watcher auto-registers DSH
    const daemon1 = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
    });
    liveDaemons.push(daemon1);

    const linked1 = await waitUntil(async () => {
      const st = bridge.getState();
      return st.connected && st.daemon?.origin === daemon1.origin;
    }, 4000);
    expect(linked1).toBe(true);

    // 3. Daemon #1 stops and Daemon #2 boots on a fresh port -> auto-reconnects to new origin
    await daemon1.close();
    const daemon2 = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir,
      workspaceDir,
      runtimeFilePath,
      legacyEndpointPath: null,
      registerSignalHandlers: false,
    });
    liveDaemons.push(daemon2);
    expect(daemon2.origin).not.toBe(daemon1.origin);

    const linked2 = await waitUntil(async () => {
      const st = bridge.getState();
      return st.connected && st.daemon?.origin === daemon2.origin;
    }, 4000);
    expect(linked2).toBe(true);

    const cap2 = (await (await fetch(`${daemon2.apiBase}/capabilities`)).json()) as {
      connectedShells: Array<{ hostId: string; callbackUrl?: string }>;
    };
    const dsh2 = cap2.connectedShells.find((s) => s.hostId === "dsh");
    expect(dsh2?.callbackUrl).toBe("http://127.0.0.1:43250/api/workbench-v2");

    await bridge.dispose();
  });
});
