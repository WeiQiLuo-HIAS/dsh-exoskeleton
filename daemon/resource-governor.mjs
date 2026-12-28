/**
 * Cross-Harness Resource & Live Agent Topology Board (`daemon/resource-governor.mjs`).
 * Lazy `os.cpus()` sampler + non-blocking `/announce` presence board + optional `/acquire` queue.
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { constants as osConstants, cpus, freemem, setPriority, totalmem } from "node:os";

const MIN_CONCURRENCY = 1, MAX_CONCURRENCY = 8, CONCURRENCY_KIT_PATH = "shells/CONCURRENCY_KIT.md";
const DEFAULT_SAMPLE_MIN_GAP_MS = 1500, DEFAULT_SLOT_TTL_MS = 120_000, MAX_SLOT_TTL_MS = 900_000;
const DEFAULT_WAIT_TIMEOUT_MS = 15_000, DEFAULT_AGING_BOOST_MS = 30_000;
const VALID_WORKLOADS = new Set(["network_wait", "cpu_heavy", "mem_heavy", "io_heavy", "mixed", "heavy"]);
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
  let prevTicks = readRawCpuTicks(cpusFn), prevAt = nowFn();
  const estPhys = (n) => Math.max(1, n >= 4 ? Math.floor(n / 2) : n || 2);
  let lastSample = { logicalCores: Math.max(1, prevTicks.length || 2), physicalCoresEst: estPhys(prevTicks.length), cpuBusyPct: null, sysPct: null, perCorePeakPct: null, sampledAt: prevAt };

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
  return { VITEST_MAX_WORKERS: w, RAYON_NUM_THREADS: w, CARGO_BUILD_JOBS: w, OMP_NUM_THREADS: w, CMAKE_BUILD_PARALLEL_LEVEL: w, UV_THREADPOOL_SIZE: w === "1" ? "2" : "4" };
}

/** Advisory concurrency reference from hardware + live CPU/memory/load. */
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
    reasons.push(`已有 ${activeHeavySlots} 路重活在跑`);
  }

  recommended = blocked ? 0 : Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, recommended));
  const suggestedWorkers = blocked ? 0 : (level === "critical" || level === "tight" ? 1 : level === "warm" ? 2 : Math.min(4, Math.max(2, Math.floor(physicalCoresEst / 2))));
  const pressureNotice = !blocked && (level === "tight" || level === "critical")
    ? `[外骨骼本机实盘提醒] 当前水位 ${level}（${reasons.join("，") || "硬件吃紧"}，${physicalCoresEst} 物理核，可用内存 ${(freeMemMb / 1024).toFixed(1)} GB）：纯网络等待/调研型子体可自由并发；CPU/内存重活建议自主错峰或限 --maxWorkers=${suggestedWorkers}（全景查 /api/exoskeleton/resources/status，思路见 ${CONCURRENCY_KIT_PATH}）。`
    : "";

  return {
    mode: "advisory", cpuCount, physicalCoresEst, freeMemMb, totalMemMb, freeRatio, cpuBusyPct, sysPct,
    activeHeavySlots, activeSessions, level, recommended, suggestedWorkers,
    min: MIN_CONCURRENCY, max: MAX_CONCURRENCY, envShaping: buildWorkerEnvShaping(suggestedWorkers), pressureNotice,
  };
}

/** Lower priority of an exoskeleton-owned child process (pure Node stdlib). */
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
  const getLiveTopology = typeof opts.getLiveTopology === "function" ? opts.getLiveTopology : null;
  const customMetricsFn = typeof opts.systemMetricsFn === "function" ? opts.systemMetricsFn : null;
  const cpuSampler = opts.cpuSampler || createCpuSampler({ nowFn });

  const slots = new Map();
  const announcements = new Map();
  const waiters = [];
  let seq = 0;

  function pruneMap(map, now) {
    for (const [id, item] of map.entries()) {
      if (now >= item.expiresAtMs || (item.pid > 0 && !isPidAlive(item.pid))) map.delete(id);
    }
  }
  const pruneAll = (now = nowFn()) => { pruneMap(slots, now); pruneMap(announcements, now); };

  function snapshotMetrics(forceCpu = false) {
    pruneAll();
    const activeSessions = Math.max(0, Number(getActiveSessionsCount()) || 0);
    let heavyAnnounced = 0;
    for (const a of announcements.values()) if (a.workload !== "network_wait") heavyAnnounced += 1;
    const activeHeavySlots = slots.size + heavyAnnounced;
    if (customMetricsFn) {
      const m = customMetricsFn() || {};
      return { ...m, activeHeavySlots: m.activeHeavySlots ?? activeHeavySlots, activeSessions: m.activeSessions ?? activeSessions };
    }
    const cpu = cpuSampler.sample(forceCpu);
    return {
      cpuCount: cpu.logicalCores, physicalCoresEst: cpu.physicalCoresEst,
      totalMemBytes: totalmem(), freeMemBytes: freemem(),
      cpuBusyPct: cpu.cpuBusyPct, sysPct: cpu.sysPct, activeHeavySlots, activeSessions,
    };
  }

  function buildTopology() {
    const raw = getLiveTopology ? (getLiveTopology() || {}) : {};
    const byHarness = new Map();
    const ensureRow = (id, name = id, connected = true, activeSessions = 0) => {
      if (!byHarness.has(id)) byHarness.set(id, { hostId: id, hostName: cleanStr(name || id, 48), connected, activeSessions, reportedSubagents: 0, heavyTasks: 0 });
      return byHarness.get(id);
    };
    for (const h of Array.isArray(raw.hosts) ? raw.hosts : []) {
      const k = cleanStr(h?.hostId, 48).toLowerCase();
      if (k) ensureRow(k, h.hostName || h.hostId, h.connected !== false, Math.max(0, Number(h.activeSessions) || 0));
    }
    const items = [];
    let reportedSubagents = 0;
    for (const a of announcements.values()) {
      reportedSubagents += a.subagents;
      const row = ensureRow(a.harness);
      row.reportedSubagents += a.subagents;
      if (a.workload !== "network_wait") row.heavyTasks += 1;
      items.push({ slotId: a.slotId, harness: a.harness, sessionId: a.sessionId, subagents: a.subagents, workload: a.workload, label: a.label, pid: a.pid, announcedAt: a.announcedAt, expiresAt: a.expiresAt });
    }
    for (const s of slots.values()) ensureRow(s.harness).heavyTasks += 1;
    return { byHarness: [...byHarness.values()], reportedSubagents, activeSwarmSlots: Math.max(0, Number(raw.activeSwarmSlots) || 0), announcements: items };
  }

  function getStatus({ blocked = false, forceCpu = false } = {}) {
    const cap = evaluateResourceCap(snapshotMetrics(forceCpu), blocked);
    const topology = buildTopology();
    return {
      ok: true, guide: CONCURRENCY_KIT_PATH, cap, topology, queueDepth: waiters.length,
      activeSlots: [...slots.values()].map(({ slotId, harness, kind, pid, priority, weight, acquiredAt, expiresAt }) =>
        ({ slotId, harness, kind, pid, priority, weight, acquiredAt, expiresAt })),
    };
  }

  /** Advisory non-blocking presence announcement so peers in the room/system can self-coordinate. */
  function announce(req = {}) {
    const now = nowFn();
    pruneAll(now);
    const harness = cleanStr(req.harness || req.hostId || "local", 48).toLowerCase() || "local";
    const sessionId = cleanStr(req.sessionId, 64);
    const subagents = Math.max(0, Math.min(64, Math.floor(Number(req.subagents ?? req.workers ?? 1))));
    const rawWl = cleanStr(req.workload || req.kind || "mixed", 32).toLowerCase();
    const workload = VALID_WORKLOADS.has(rawWl) ? rawWl : "mixed";
    const label = cleanStr(req.label || req.task || "", 120);
    const pid = Number.isInteger(Number(req.pid)) && Number(req.pid) > 0 ? Number(req.pid) : 0;
    const ttlMs = clampNum(Number(req.ttlMs), 5000, MAX_SLOT_TTL_MS, DEFAULT_SLOT_TTL_MS);
    const slotId = cleanStr(req.slotId, 80) || `ann-${now}-${++seq}`;
    announcements.set(slotId, { slotId, harness, sessionId, subagents, workload, label, pid, announcedAt: new Date(now).toISOString(), expiresAtMs: now + ttlMs, expiresAt: new Date(now + ttlMs).toISOString() });
    const status = getStatus();
    return { ok: true, advisory: true, granted: true, slotId, harness, subagents, workload, label, cap: status.cap, topology: status.topology, guide: CONCURRENCY_KIT_PATH };
  }

  function formatRoomBrief() {
    const { cap, topology } = getStatus();
    const cpuPart = cap.cpuBusyPct !== null ? `CPU ${cap.cpuBusyPct}%${cap.sysPct !== null ? `（内核 ${cap.sysPct}%）` : ""}` : "CPU 采样待热身";
    const memPart = `可用内存 ${(cap.freeMemMb / 1024).toFixed(1)} / ${(cap.totalMemMb / 1024).toFixed(1)} GB`;
    const l1 = `硬件实盘：${cap.physicalCoresEst} 物理核/${cap.cpuCount} 线程 · ${cpuPart} · ${memPart} · 参考水位 ${cap.level}`;
    const hostParts = topology.byHarness.map((h) => {
      const details = [h.activeSessions > 0 ? `会话 ${h.activeSessions}` : "在线", ...(h.reportedSubagents > 0 ? [`子体 ${h.reportedSubagents}`] : []), ...(h.heavyTasks > 0 ? [`重活 ${h.heavyTasks}`] : [])];
      return `${h.hostName}（${details.join("，")}）`;
    });
    const l2 = hostParts.length > 0 ? `各家实况：${hostParts.join(" ｜ ")}` : "各家实况：暂无在线宿主登记";
    const taskList = topology.announcements.slice(0, 4).map((a) => `[${a.harness}] ${a.label || `${a.subagents}路子体`}(${a.workload})`).join(" · ");
    const l3 = taskList ? `共享黑板：${taskList}` : "";
    const l4 = `自主调度：无硬上限，请按任务类型（等待型 vs 吃核/内存型）自定并发；详见 ${CONCURRENCY_KIT_PATH}，重活可调 /api/exoskeleton/resources/announce 报备。`;
    return [l1, l2, l3, l4].filter(Boolean).join("\n");
  }

  const sumWeight = (filterHarness = "") => { let w = 0; for (const s of slots.values()) if (!filterHarness || s.harness === filterHarness) w += s.weight; return w; };

  function canGrant({ harness, weight, priority }, cap) {
    const limit = Math.max(1, cap.recommended || 1);
    if (sumWeight() + weight > limit) return { ok: false, reason: "global_cap_reached" };
    const hasOther = waiters.some((w) => w.harness !== harness) || [...slots.values()].some((s) => s.harness !== harness);
    if (limit >= 2 && hasOther && priority > 0 && sumWeight(harness) + weight > Math.max(1, limit - 1)) return { ok: false, reason: "harness_fair_share" };
    return { ok: true, reason: "" };
  }

  function tryAcquire(req = {}) {
    if (req.advisory === true) return announce(req);
    const now = nowFn(); pruneAll(now);
    const harness = cleanStr(req.harness || req.hostId || "local", 48).toLowerCase() || "local";
    const kind = cleanStr(req.kind || "heavy", 32).toLowerCase() || "heavy";
    const pid = Number.isInteger(Number(req.pid)) && Number(req.pid) > 0 ? Number(req.pid) : 0;
    const priority = Math.max(0, Math.min(2, Math.floor(Number(req.priority ?? 1))));
    const weight = Math.max(1, Math.min(2, Math.floor(Number(req.weight ?? 1))));
    const ttlMs = clampNum(Number(req.ttlMs), 2000, MAX_SLOT_TTL_MS, DEFAULT_SLOT_TTL_MS);
    const cap = evaluateResourceCap(snapshotMetrics(false), false);
    const slotId = cleanStr(req.slotId, 80) || `rg-${now}-${++seq}`;
    if (slots.has(slotId)) {
      const ex = slots.get(slotId); ex.expiresAtMs = now + ttlMs; ex.expiresAt = new Date(ex.expiresAtMs).toISOString();
      return { ok: true, granted: true, renewed: true, slotId, harness: ex.harness, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
    }
    const check = canGrant({ harness, weight, priority }, cap);
    if (!check.ok) return { ok: true, granted: false, reason: check.reason, activeCount: slots.size, limit: cap.recommended, queueDepth: waiters.length, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
    slots.set(slotId, { slotId, harness, kind, pid, priority, weight, acquiredAt: new Date(now).toISOString(), expiresAtMs: now + ttlMs, expiresAt: new Date(now + ttlMs).toISOString() });
    return { ok: true, granted: true, slotId, harness, kind, pid, suggestedWorkers: cap.suggestedWorkers, envShaping: cap.envShaping, cap };
  }

  function pumpWaiters() {
    if (waiters.length === 0) return;
    const now = nowFn(); pruneAll(now);
    waiters.sort((a, b) => (a.priority - Math.floor((now - a.enqueuedAt) / DEFAULT_AGING_BOOST_MS)) - (b.priority - Math.floor((now - b.enqueuedAt) / DEFAULT_AGING_BOOST_MS)) || a.enqueuedAt - b.enqueuedAt);
    for (let i = 0; i < waiters.length; ) {
      const res = tryAcquire(waiters[i].req);
      if (res.granted) { const w = waiters.splice(i, 1)[0]; clearTimeout(w.timer); w.resolve(res); } else i += 1;
    }
  }

  function releaseSlot(slotId) {
    const key = cleanStr(slotId, 80);
    const existed = slots.delete(key) || announcements.delete(key);
    pumpWaiters();
    return { ok: true, released: existed, slotId: key, activeCount: slots.size + announcements.size };
  }

  function waitForSlot(req = {}) {
    const immediate = tryAcquire(req);
    if (immediate.granted) return Promise.resolve(immediate);
    const timeoutMs = clampNum(Number(req.timeoutMs), 50, 60_000, DEFAULT_WAIT_TIMEOUT_MS);
    return new Promise((resolveDone) => {
      const entry = { req, harness: cleanStr(req.harness || req.hostId || "local", 48).toLowerCase() || "local", priority: Math.max(0, Math.min(2, Math.floor(Number(req.priority ?? 1)))), enqueuedAt: nowFn(), resolve: resolveDone, timer: null };
      entry.timer = setTimeout(() => {
        const idx = waiters.indexOf(entry); if (idx >= 0) waiters.splice(idx, 1);
        resolveDone({ ok: true, granted: false, degraded: true, reason: "wait_timeout_degraded", priorityHint: "below_normal", suggestedWorkers: 1, envShaping: buildWorkerEnvShaping(1), cap: evaluateResourceCap(snapshotMetrics(false), false) });
      }, timeoutMs);
      entry.timer.unref?.();
      waiters.push(entry);
    });
  }

  async function runStaggered(items, workerFn, runOpts = {}) {
    const list = Array.isArray(items) ? items : [];
    if (list.length === 0) return [];
    const cap = evaluateResourceCap(snapshotMetrics(false), false);
    const maxPar = Math.max(1, Math.min(list.length, Number(runOpts.maxConcurrency) || cap.recommended || 1));
    const staggerMs = runOpts.staggerMs !== undefined ? Math.max(0, Number(runOpts.staggerMs) || 0) : (cap.level === "critical" ? 500 : cap.level === "tight" ? 300 : cap.level === "warm" ? 120 : 0);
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
      reg("/api/exoskeleton/resources/announce", "POST", async (req, res) => sendJson(res, 200, announce(await readJsonBody(req)))),
      reg("/api/exoskeleton/resources/acquire", "POST", async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, b.wait === true ? await waitForSlot(b) : tryAcquire(b)); }),
      reg("/api/exoskeleton/resources/release", "POST", async (req, res) => sendJson(res, 200, releaseSlot((await readJsonBody(req)).slotId))),
    ];
    return () => { while (disposers.length) { try { disposers.pop()?.(); } catch {} } };
  }
  function dispose() {
    while (waiters.length) { const w = waiters.pop(); clearTimeout(w.timer); w.resolve({ ok: false, granted: false, reason: "disposed" }); }
    slots.clear(); announcements.clear();
  }
  return { snapshotMetrics, getStatus, announce, formatRoomBrief, acquire: tryAcquire, waitForSlot, release: releaseSlot, runStaggered, lowerProcessPriority, mountRoutes, dispose };
}
