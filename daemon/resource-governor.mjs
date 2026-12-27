/**
 * Cross-Harness Resource Governor (`daemon/resource-governor.mjs`).
 *
 * First-principles, minimum-energy concurrency & pressure coordination across
 * heterogeneous local AI harnesses (Antigravity, Codex, DSH, CLI workers):
 * - Zero-spawn lazy `os.cpus()` delta sampler (no WMI/PowerShell/setInterval).
 * - PID-liveness-checked cross-harness slot leases (prevents Windows semaphore leaks).
 * - Per-harness fair share, aging queue, and timeout degradation (never deadlocks callers).
 * - Staggered batch dispatch & pure-Node `os.setPriority(BELOW_NORMAL)` for own child tasks.
 *
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { constants as osConstants, cpus, freemem, setPriority, totalmem } from "node:os";

const MIN_CONCURRENCY = 1, MAX_CONCURRENCY = 8;
const DEFAULT_SAMPLE_MIN_GAP_MS = 1500, DEFAULT_SLOT_TTL_MS = 120_000, MAX_SLOT_TTL_MS = 900_000;
const DEFAULT_WAIT_TIMEOUT_MS = 15_000, DEFAULT_AGING_BOOST_MS = 30_000;

const cleanStr = (v, max = 80) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const clampNum = (v, lo, hi, fb) => (typeof v === "number" && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : fb);

function readRawCpuTicks(cpusFn = cpus) {
  const list = Array.isArray(cpusFn?.()) ? cpusFn() : [];
  return list.map((c) => {
    const t = c?.times || {};
    const idle = Number(t.idle) || 0, sys = Number(t.sys) || 0;
    return { idle, sys, total: idle + sys + (Number(t.user) || 0) + (Number(t.nice) || 0) + (Number(t.irq) || 0) };
  });
}

/** Lazy, zero-timer two-point `os.cpus()` sampler. */
export function createCpuSampler({ cpusFn = cpus, nowFn = () => Date.now(), minGapMs = DEFAULT_SAMPLE_MIN_GAP_MS } = {}) {
  let prevTicks = readRawCpuTicks(cpusFn);
  let prevAt = nowFn();
  const estPhys = (n) => Math.max(1, n >= 4 ? Math.floor(n / 2) : n || 2);
  let lastSample = {
    logicalCores: Math.max(1, prevTicks.length || 2),
    physicalCoresEst: estPhys(prevTicks.length),
    cpuBusyPct: null, sysPct: null, perCorePeakPct: null, sampledAt: prevAt,
  };

  function sample(force = false) {
    const now = nowFn();
    if (!force && lastSample.cpuBusyPct !== null && now - prevAt < minGapMs) return { ...lastSample };
    const nextTicks = readRawCpuTicks(cpusFn);
    const count = Math.min(prevTicks.length, nextTicks.length);
    if (count > 0 && now > prevAt) {
      let dTotal = 0, dIdle = 0, dSys = 0, peak = 0;
      for (let i = 0; i < count; i += 1) {
        const dt = Math.max(0, nextTicks[i].total - prevTicks[i].total);
        const di = Math.max(0, nextTicks[i].idle - prevTicks[i].idle);
        const ds = Math.max(0, nextTicks[i].sys - prevTicks[i].sys);
        dTotal += dt; dIdle += di; dSys += ds;
        if (dt > 0) peak = Math.max(peak, ((dt - di) / dt) * 100);
      }
      if (dTotal > 0) {
        lastSample = {
          logicalCores: Math.max(1, nextTicks.length), physicalCoresEst: estPhys(nextTicks.length),
          cpuBusyPct: Number((((dTotal - dIdle) / dTotal) * 100).toFixed(1)),
          sysPct: Number(((dSys / dTotal) * 100).toFixed(1)),
          perCorePeakPct: Number(peak.toFixed(1)), sampledAt: now,
        };
        prevTicks = nextTicks; prevAt = now;
      }
    }
    return { ...lastSample };
  }
  return { sample };
}

export function buildWorkerEnvShaping(suggestedWorkers = 2) {
  const w = String(Math.max(1, Math.min(4, Math.floor(Number(suggestedWorkers) || 1))));
  return {
    VITEST_MAX_WORKERS: w, RAYON_NUM_THREADS: w, CARGO_BUILD_JOBS: w,
    OMP_NUM_THREADS: w, CMAKE_BUILD_PARALLEL_LEVEL: w, UV_THREADPOOL_SIZE: w === "1" ? "2" : "4",
  };
}

/**
 * Compute dynamic concurrency cap from memory + optional live CPU & active load.
 * Fully backward-compatible when callers only pass `{ cpuCount, totalMemBytes, freeMemBytes }`.
 */
export function evaluateResourceCap(metrics = null, blocked = false) {
  const cpuCount = Math.max(1, Number(metrics?.cpuCount ?? metrics?.logicalCores) || cpus().length || 2);
  const physicalCoresEst = Math.max(1, Number(metrics?.physicalCoresEst) || (cpuCount >= 4 ? Math.floor(cpuCount / 2) : cpuCount));
  const totalBytes = Math.max(1, Number(metrics?.totalMemBytes) || totalmem());
  const freeBytes = Math.max(0, typeof metrics?.freeMemBytes === "number" && Number.isFinite(metrics.freeMemBytes) ? metrics.freeMemBytes : freemem());
  const totalMemMb = Math.round(totalBytes / 1048576), freeMemMb = Math.round(freeBytes / 1048576);
  const freeRatio = Number((freeBytes / totalBytes).toFixed(3));
  const cpuBusyPct = typeof metrics?.cpuBusyPct === "number" && Number.isFinite(metrics.cpuBusyPct) ? Number(metrics.cpuBusyPct.toFixed(1)) : null;
  const sysPct = typeof metrics?.sysPct === "number" && Number.isFinite(metrics.sysPct) ? Number(metrics.sysPct.toFixed(1)) : null;
  const activeHeavySlots = Math.max(0, Math.floor(Number(metrics?.activeHeavySlots) || 0));
  const activeSessions = Math.max(0, Math.floor(Number(metrics?.activeSessions) || 0));

  let recommended = Math.max(4, Math.min(MAX_CONCURRENCY, Math.floor(cpuCount / 2) || 4));
  let level = "healthy";
  const reasons = [];

  if (freeRatio < 0.15 || freeMemMb < 1536) {
    recommended = Math.min(recommended, 2); level = "critical"; reasons.push(`可用内存仅 ${freeMemMb} MB`);
  } else if (freeRatio < 0.25 || freeMemMb < 3072) {
    recommended = Math.min(recommended, 4); level = "tight"; reasons.push(`可用内存偏紧 ${freeMemMb} MB`);
  }

  if (cpuBusyPct !== null) {
    if (cpuBusyPct >= 88 || (sysPct !== null && sysPct >= 35)) {
      recommended = Math.min(recommended, 1); level = "critical";
      reasons.push(`CPU ${cpuBusyPct}%${sysPct !== null ? ` (内核态 ${sysPct}%)` : ""}`);
    } else if (cpuBusyPct >= 72 || (sysPct !== null && sysPct >= 25)) {
      recommended = Math.min(recommended, 2); if (level !== "critical") level = "tight";
      reasons.push(`CPU ${cpuBusyPct}%`);
    } else if (cpuBusyPct >= 55 || activeSessions >= 3) {
      recommended = Math.min(recommended, Math.max(2, Math.min(3, physicalCoresEst)));
      if (level === "healthy") level = "warm";
    }
  } else if (activeSessions >= 4 && level === "healthy") {
    recommended = Math.min(recommended, Math.max(2, Math.min(4, physicalCoresEst))); level = "warm";
  }

  if (activeHeavySlots >= Math.max(2, physicalCoresEst)) {
    recommended = Math.min(recommended, 1);
    if (level === "healthy" || level === "warm") level = "tight";
    reasons.push(`已有 ${activeHeavySlots} 路重活占用`);
  }

  recommended = blocked ? 0 : Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, recommended));
  const suggestedWorkers = blocked ? 0 : (level === "critical" || level === "tight" ? 1 : level === "warm" ? 2 : Math.min(4, Math.max(2, Math.floor(physicalCoresEst / 2))));
  const pressureNotice = !blocked && (level === "tight" || level === "critical")
    ? `[外骨骼本机负载提醒] 当前水位 ${level}（${reasons.join("，") || "CPU 紧张"}，${physicalCoresEst} 物理核）：建议重型测试/构建串行执行并限 --maxWorkers=${suggestedWorkers}，避开多宿主同时齐射。`
    : "";

  return {
    cpuCount, physicalCoresEst, freeMemMb, totalMemMb, freeRatio, cpuBusyPct, sysPct,
    activeHeavySlots, activeSessions, level, recommended, suggestedWorkers,
    min: MIN_CONCURRENCY, max: MAX_CONCURRENCY, envShaping: buildWorkerEnvShaping(suggestedWorkers), pressureNotice,
  };
}

/** Lower priority of an exoskeleton-owned child process using pure Node stdlib (no admin required). */
export function lowerProcessPriority(pid) {
  if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return false;
  try { setPriority(pid, osConstants?.priority?.PRIORITY_BELOW_NORMAL ?? 10); return true; } catch { return false; }
}

export function createResourceGovernor(opts = {}) {
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const isPidAlive = typeof opts.isPidAlive === "function" ? opts.isPidAlive : (pid) => {
    if (typeof pid !== "number" || !Number.isInteger(pid) || pid <= 0) return true;
    try { process.kill(pid, 0); return true; } catch (err) { return err?.code !== "ESRCH"; }
  };
  const getActiveSessionsCount = typeof opts.getActiveSessionsCount === "function" ? opts.getActiveSessionsCount : () => 0;
  const customMetricsFn = typeof opts.systemMetricsFn === "function" ? opts.systemMetricsFn : null;
  const cpuSampler = opts.cpuSampler || createCpuSampler({ nowFn });

  const slots = new Map();
  const waiters = [];
  let seq = 0;

  function pruneDeadSlots(now = nowFn()) {
    let pruned = 0;
    for (const [id, slot] of slots.entries()) {
      if (now >= slot.expiresAtMs || (slot.pid > 0 && !isPidAlive(slot.pid))) { slots.delete(id); pruned += 1; }
    }
    return pruned;
  }

  function snapshotMetrics(forceCpu = false) {
    pruneDeadSlots();
    const activeSessions = Math.max(0, Number(getActiveSessionsCount()) || 0);
    if (customMetricsFn) {
      const m = customMetricsFn() || {};
      return { ...m, activeHeavySlots: m.activeHeavySlots ?? slots.size, activeSessions: m.activeSessions ?? activeSessions };
    }
    const cpu = cpuSampler.sample(forceCpu);
    return {
      cpuCount: cpu.logicalCores, physicalCoresEst: cpu.physicalCoresEst,
      totalMemBytes: totalmem(), freeMemBytes: freemem(),
      cpuBusyPct: cpu.cpuBusyPct, sysPct: cpu.sysPct, activeHeavySlots: slots.size, activeSessions,
    };
  }

  function getStatus({ blocked = false, forceCpu = false } = {}) {
    const cap = evaluateResourceCap(snapshotMetrics(forceCpu), blocked);
    return {
      ok: true, cap, queueDepth: waiters.length,
      activeSlots: [...slots.values()].map(({ slotId, harness, kind, pid, priority, weight, acquiredAt, expiresAt }) =>
        ({ slotId, harness, kind, pid, priority, weight, acquiredAt, expiresAt })),
    };
  }

  const sumWeight = (filterHarness = "") => {
    let w = 0;
    for (const s of slots.values()) if (!filterHarness || s.harness === filterHarness) w += s.weight;
    return w;
  };

  function canGrant({ harness, weight, priority }, cap) {
    const limit = Math.max(1, cap.recommended || 1);
    if (sumWeight() + weight > limit) return { ok: false, reason: "global_cap_reached" };
    const hasOther = waiters.some((w) => w.harness !== harness) || [...slots.values()].some((s) => s.harness !== harness);
    if (limit >= 2 && hasOther && priority > 0 && sumWeight(harness) + weight > Math.max(1, limit - 1)) {
      return { ok: false, reason: "harness_fair_share" };
    }
    return { ok: true, reason: "" };
  }

  function tryAcquire(req = {}) {
    const now = nowFn();
    pruneDeadSlots(now);
    const harness = cleanStr(req.harness || req.hostId || "local", 48).toLowerCase() || "local";
    const kind = cleanStr(req.kind || "heavy", 32).toLowerCase() || "heavy";
    const pid = Number.isInteger(Number(req.pid)) && Number(req.pid) > 0 ? Number(req.pid) : 0;
    const priority = Math.max(0, Math.min(2, Math.floor(Number(req.priority ?? 1))));
    const weight = Math.max(1, Math.min(2, Math.floor(Number(req.weight ?? 1))));
    const ttlMs = clampNum(Number(req.ttlMs), 2000, MAX_SLOT_TTL_MS, DEFAULT_SLOT_TTL_MS);
    const cap = evaluateResourceCap(snapshotMetrics(false), false);

    const check = canGrant({ harness, weight, priority }, cap);
    if (!check.ok) {
      return { ok: true, granted: false, reason: check.reason, activeCount: slots.size, limit: cap.recommended, queueDepth: waiters.length, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
    }
    const slotId = cleanStr(req.slotId, 80) || `rg-${now}-${++seq}`;
    if (slots.has(slotId)) {
      const ex = slots.get(slotId);
      ex.expiresAtMs = now + ttlMs; ex.expiresAt = new Date(ex.expiresAtMs).toISOString();
      return { ok: true, granted: true, renewed: true, slotId, harness: ex.harness, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
    }
    slots.set(slotId, { slotId, harness, kind, pid, priority, weight, acquiredAt: new Date(now).toISOString(), expiresAtMs: now + ttlMs, expiresAt: new Date(now + ttlMs).toISOString() });
    return { ok: true, granted: true, slotId, harness, kind, pid, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
  }

  function pumpWaiters() {
    if (waiters.length === 0) return;
    const now = nowFn();
    pruneDeadSlots(now);
    waiters.sort((a, b) => (a.priority - Math.floor((now - a.enqueuedAt) / DEFAULT_AGING_BOOST_MS)) - (b.priority - Math.floor((now - b.enqueuedAt) / DEFAULT_AGING_BOOST_MS)) || a.enqueuedAt - b.enqueuedAt);
    for (let i = 0; i < waiters.length; ) {
      const w = waiters[i];
      const res = tryAcquire(w.req);
      if (res.granted) { waiters.splice(i, 1); clearTimeout(w.timer); w.resolve(res); } else i += 1;
    }
  }

  function releaseSlot(slotId) {
    const key = cleanStr(slotId, 80);
    const existed = slots.delete(key);
    pumpWaiters();
    return { ok: true, released: existed, slotId: key, activeCount: slots.size };
  }

  function waitForSlot(req = {}) {
    const immediate = tryAcquire(req);
    if (immediate.granted) return Promise.resolve(immediate);
    const timeoutMs = clampNum(Number(req.timeoutMs), 50, 60_000, DEFAULT_WAIT_TIMEOUT_MS);
    return new Promise((resolveDone) => {
      const entry = {
        req, harness: cleanStr(req.harness || req.hostId || "local", 48).toLowerCase() || "local",
        priority: Math.max(0, Math.min(2, Math.floor(Number(req.priority ?? 1)))),
        enqueuedAt: nowFn(), resolve: resolveDone, timer: null,
      };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry);
        if (idx >= 0) waiters.splice(idx, 1);
        const cap = evaluateResourceCap(snapshotMetrics(false), false);
        resolveDone({ ok: true, granted: false, degraded: true, reason: "wait_timeout_degraded", priorityHint: "below_normal", suggestedWorkers: 1, envShaping: buildWorkerEnvShaping(1), cap });
      }, timeoutMs);
      entry.timer.unref?.();
      waiters.push(entry);
    });
  }

  /** Staggered cross-harness batch runner governed by live resource cap. */
  async function runStaggered(items, workerFn, runOpts = {}) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return [];
    const cap = evaluateResourceCap(snapshotMetrics(false), false);
    const maxPar = Math.max(1, Math.min(list.length, Number(runOpts.maxConcurrency) || cap.recommended || 1));
    const staggerMs = runOpts.staggerMs !== undefined
      ? Math.max(0, Number(runOpts.staggerMs) || 0)
      : (cap.level === "critical" ? 500 : cap.level === "tight" ? 300 : cap.level === "warm" ? 120 : 0);
    const results = new Array(list.length);
    let cursor = 0;
    async function worker(slotIdx) {
      if (staggerMs > 0 && slotIdx > 0) await new Promise((r) => setTimeout(r, staggerMs * slotIdx));
      while (cursor < list.length) { const idx = cursor++; results[idx] = await workerFn(list[idx], idx, cap); }
    }
    await Promise.all(Array.from({ length: maxPar }, (_, i) => worker(i)));
    return results;
  }

  function mountRoutes(webServer, routeOpts = {}) {
    if (!webServer || typeof webServer.register !== "function") return () => {};
    const checkAccess = typeof routeOpts.checkAccess === "function" ? routeOpts.checkAccess : () => ({ ok: true, status: 200, error: "" });
    const { readJsonBody, sendJson } = routeOpts;
    const reg = (path, method, handler) => webServer.register({
      kind: "exact", path, auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        if (String(req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `Method ${req.method} not allowed` }); return; }
        try { await handler(req, res); } catch (err) { sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) }); }
      },
    });
    const disposers = [
      reg("/api/exoskeleton/resources/status", "GET", (_req, res) => sendJson(res, 200, getStatus())),
      reg("/api/exoskeleton/resources/acquire", "POST", async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, b.wait === true ? await waitForSlot(b) : tryAcquire(b)); }),
      reg("/api/exoskeleton/resources/release", "POST", async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, releaseSlot(b.slotId)); }),
    ];
    return () => { while (disposers.length) { try { disposers.pop()?.(); } catch { /* ignore */ } } };
  }

  function dispose() {
    while (waiters.length) { const w = waiters.pop(); clearTimeout(w.timer); w.resolve({ ok: false, granted: false, reason: "disposed" }); }
    slots.clear();
  }

  return { snapshotMetrics, getStatus, acquire: tryAcquire, waitForSlot, release: releaseSlot, runStaggered, lowerProcessPriority, mountRoutes, dispose };
}
