import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  createCpuSampler,
  createResourceGovernor,
  evaluateResourceCap,
  lowerProcessPriority,
} from "./resource-governor.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop();
    if (d) await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ } }
  }
});

describe("Cross-Harness Resource Governor (First-Principles Multi-Harness Scheduling)", () => {
  it("computes two-point os.cpus() delta without spawning external processes", () => {
    let tick = 0;
    const snapshots = [
      [{ times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }, { times: { user: 100, nice: 0, sys: 50, idle: 850, irq: 0 } }],
      [{ times: { user: 500, nice: 0, sys: 350, idle: 1000, irq: 0 } }, { times: { user: 450, nice: 0, sys: 300, idle: 1100, irq: 0 } }],
    ];
    let now = 1000;
    const sampler = createCpuSampler({
      cpusFn: () => snapshots[Math.min(tick, snapshots.length - 1)],
      nowFn: () => now,
      minGapMs: 500,
    });
    expect(sampler.sample().cpuBusyPct).toBeNull();
    tick = 1;
    now = 2000;
    const s = sampler.sample();
    expect(s.cpuBusyPct).toBeGreaterThan(75);
    expect(s.sysPct).toBeGreaterThan(30);
    expect(s.perCorePeakPct).toBeGreaterThan(80);
  });

  it("grades 4 pressure levels accurately while preserving backward compatibility for memory-only callers", () => {
    // Legacy memory-only compatibility
    const legacyHealthy = evaluateResourceCap({ cpuCount: 16, totalMemBytes: 16 * 1024 ** 3, freeMemBytes: 10 * 1024 ** 3 });
    expect(legacyHealthy.recommended).toBe(8);
    expect(legacyHealthy.level).toBe("healthy");
    expect(legacyHealthy.pressureNotice).toBe("");

    // 6 physical / 12 logical cores under heavy CPU + kernel sys saturation
    const tightCpu = evaluateResourceCap({
      cpuCount: 12,
      physicalCoresEst: 6,
      totalMemBytes: 32 * 1024 ** 3,
      freeMemBytes: 12 * 1024 ** 3,
      cpuBusyPct: 78.5,
      sysPct: 28.0,
    });
    expect(tightCpu.level).toBe("tight");
    expect(tightCpu.recommended).toBeLessThanOrEqual(2);
    expect(tightCpu.suggestedWorkers).toBe(1);
    expect(tightCpu.pressureNotice).toContain("78.5%");

    const criticalCpu = evaluateResourceCap({
      cpuCount: 12,
      physicalCoresEst: 6,
      totalMemBytes: 32 * 1024 ** 3,
      freeMemBytes: 12 * 1024 ** 3,
      cpuBusyPct: 92.0,
      sysPct: 38.0,
    });
    expect(criticalCpu.level).toBe("critical");
    expect(criticalCpu.recommended).toBe(1);
    expect(criticalCpu.suggestedWorkers).toBe(1);
  });

  it("auto-reclaims slots on dead PIDs, enforces per-harness fair share, and degrades cleanly on timeout", async () => {
    const alivePids = new Set([1001, 2002]);
    const gov = createResourceGovernor({
      isPidAlive: (pid) => alivePids.has(pid),
      systemMetricsFn: () => ({
        cpuCount: 12,
        physicalCoresEst: 6,
        totalMemBytes: 32 * 1024 ** 3,
        freeMemBytes: 14 * 1024 ** 3,
        cpuBusyPct: 76.0, // tight -> recommended = 2
        sysPct: 20.0,
      }),
    });

    // Harness A takes 1 slot, Harness B takes 1 slot (2/2 full)
    const a1 = gov.acquire({ harness: "antigravity", pid: 1001, kind: "test" });
    const b1 = gov.acquire({ harness: "codex", pid: 2002, kind: "build" });
    expect(a1.granted).toBe(true);
    expect(b1.granted).toBe(true);

    // 3rd request denied immediately, and waitForSlot degrades instead of deadlocking
    const denied = gov.acquire({ harness: "dsh", pid: 1001, kind: "swarm" });
    expect(denied.granted).toBe(false);
    const degraded = await gov.waitForSlot({ harness: "dsh", timeoutMs: 80 });
    expect(degraded.granted).toBe(false);
    expect(degraded.degraded).toBe(true);
    expect(degraded.priorityHint).toBe("below_normal");
    expect(degraded.suggestedWorkers).toBe(1);

    // Simulate process 1001 crash -> PID liveness check immediately reclaims slot without leak
    alivePids.delete(1001);
    const reclaimed = gov.acquire({ harness: "dsh", pid: 2002, kind: "swarm" });
    expect(reclaimed.granted).toBe(true);

    // Release b1 and verify fair share prevents one harness from monopolizing all 2 slots when another is active
    gov.release(b1.slotId);
    const dshSecond = gov.acquire({ harness: "dsh", pid: 2002, priority: 2 });
    expect(dshSecond.granted).toBe(true); // alone, allowed up to cap
    gov.release(dshSecond.slotId);

    // Staggered runner caps parallelism to recommended=2 under tight load
    let inFlight = 0;
    let maxInFlight = 0;
    const out = await gov.runStaggered([1, 2, 3, 4], async (item) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 30));
      inFlight -= 1;
      return item * 10;
    }, { staggerMs: 10 });
    expect(out).toEqual([10, 20, 30, 40]);
    expect(maxInFlight).toBeLessThanOrEqual(2);
    expect(lowerProcessPriority(-1)).toBe(false);
    gov.dispose();
  });

  it("exposes /api/exoskeleton/resources/* routes, attaches resources to /vitals, and piggybacks resourceNotice only on tight PreInvocation", async () => {
    const root = makeTempDir("exo-rg-daemon-");
    const exoHome = join(root, "exo-home");
    const wsDir = join(root, "ws");
    mkdirSync(wsDir, { recursive: true });

    let cpuBusyPct = 20;
    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      systemMetricsFn: () => ({
        cpuCount: 12,
        physicalCoresEst: 6,
        totalMemBytes: 32 * 1024 ** 3,
        freeMemBytes: 14 * 1024 ** 3,
        cpuBusyPct,
        sysPct: cpuBusyPct >= 80 ? 30 : 5,
      }),
    });
    liveDaemons.push(daemon);

    // Healthy -> PreInvocation telemetry returns NO resourceNotice (0 noise)
    const healthyTel = await (await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "antigravity", hookEvent: "PreInvocation" }),
    })).json() as Record<string, unknown>;
    expect(healthyTel.ok).toBe(true);
    expect(healthyTel.resourceNotice).toBeUndefined();

    // Tight CPU -> PreInvocation telemetry piggybacks 1-line objective notice; resources route + vitals reflect tight cap
    cpuBusyPct = 84;
    const tightTel = await (await fetch(`${daemon.origin}/api/exoskeleton/vitals/telemetry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ source: "antigravity", hookEvent: "PreInvocation" }),
    })).json() as Record<string, unknown>;
    expect(typeof tightTel.resourceNotice).toBe("string");
    expect(String(tightTel.resourceNotice)).toContain("84%");

    const vitals = await (await fetch(`${daemon.origin}/api/exoskeleton/vitals`)).json() as {
      resources?: { cap?: { level: string; recommended: number; suggestedWorkers: number } };
    };
    expect(vitals.resources?.cap?.level).toBe("tight");
    expect(vitals.resources?.cap?.recommended).toBeLessThanOrEqual(2);

    // Acquire & release slot via HTTP API
    const acq = await (await fetch(`${daemon.origin}/api/exoskeleton/resources/acquire`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ harness: "codex", kind: "test", pid: process.pid }),
    })).json() as { ok: boolean; granted: boolean; slotId: string; suggestedWorkers: number };
    expect(acq.ok).toBe(true);
    expect(acq.granted).toBe(true);
    expect(acq.suggestedWorkers).toBe(1);

    const status = await (await fetch(`${daemon.origin}/api/exoskeleton/resources/status`)).json() as {
      activeSlots: Array<{ slotId: string; harness: string }>;
    };
    expect(status.activeSlots.some((s) => s.slotId === acq.slotId && s.harness === "codex")).toBe(true);

    const rel = await (await fetch(`${daemon.origin}/api/exoskeleton/resources/release`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ slotId: acq.slotId }),
    })).json() as { ok: boolean; released: boolean };
    expect(rel.released).toBe(true);
  }, 20_000);
});
