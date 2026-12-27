/**
 * Organ B: Adaptive Swarm Concurrency Anti-Collision & Scheduling (`organs/adaptive-swarm.mjs`).
 *
 * Hot-pluggable organ invoked via `exo_organ(op="call", organId="adaptive-swarm", action=...)`.
 * Implements: three tiers (`solo`/`consult`/`burst`) + `best_of_n` blind scoring, pre-warmed
 * Git worktree pool (auto non-Git `shadow-dir` fallback), branch-hash dynamic port (`20000–49000`
 * live-probed) & isolated `tmpDir`, declarative TTL soft-leases (conflict warning, deadlock-free),
 * and serial preview-merge queue with `git merge --abort` protecting the main branch.
 *
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cleanStr as cleanStrShared } from "../core/shared-text-ws.mjs";

const PORT_MIN = 20000;
const PORT_SPAN = 29000;
const DEFAULT_LEASE_TTL_MS = 120_000;

export const ADAPTIVE_SWARM_META = Object.freeze({
  id: "adaptive-swarm",
  name: "弹性并发协作蜂群",
  summary: "热插拔三档弹性蜂群：Worktree 缓冲池、哈希动态端口、TTL 软租约防撞、串行预演合并与盲赛择优。",
  kind: "organ",
  enabled: true,
  status: "ready",
  provides: ["organ:adaptive-swarm"],
  actions: ["plan_tier", "warmup_pool", "acquire_slot", "release_slot", "acquire_lease", "release_lease", "preview_merge", "best_of_n", "status", "stop_all"],
});

const cleanStr = (v, max = 140) => cleanStrShared(v, max);
const shortHash = (input) => createHash("sha256").update(String(input || ""), "utf8").digest("hex").slice(0, 12);

function runGit(cwd, args, timeoutMs = 12000) {
  try {
    const stdout = execFileSync("git", args, {
      cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], windowsHide: true, timeout: timeoutMs,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" },
    });
    return { ok: true, stdout: stdout.trim(), stderr: "" };
  } catch (err) {
    const stdout = err && typeof err === "object" && "stdout" in err ? String(err.stdout || "") : "";
    const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr || "") : "";
    return { ok: false, stdout: stdout.trim(), stderr: (stderr || (err instanceof Error ? err.message : String(err))).trim() };
  }
}

function isRealGitRepo(repoDir) {
  if (!repoDir || !existsSync(repoDir)) return false;
  const inside = runGit(repoDir, ["rev-parse", "--is-inside-work-tree"]);
  return inside.ok && inside.stdout === "true" && runGit(repoDir, ["rev-parse", "--verify", "HEAD"]).ok;
}

function probePortFree(port) {
  return new Promise((done) => {
    const srv = net.createServer();
    srv.unref();
    srv.once("error", () => done(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => done(true)));
  });
}

async function allocateSlotPort(slotId, reservedPorts) {
  const startOffset = parseInt(createHash("sha256").update(String(slotId), "utf8").digest("hex").slice(0, 8), 16) % PORT_SPAN;
  for (let step = 0; step < 64; step += 1) {
    const candidate = PORT_MIN + ((startOffset + step) % PORT_SPAN);
    if (reservedPorts.has(candidate)) continue;
    if (await probePortFree(candidate)) { reservedPorts.add(candidate); return candidate; }
  }
  throw new Error("未能在安全端口区间找到可用空闲端口");
}

const normalizeLeasePath = (raw) => {
  const clean = String(raw || "").trim().replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/+$/, "");
  return !clean || clean.includes("..") ? "" : clean;
};
const pathsOverlap = (a, b) => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);

function populateShadowDir(sourceDir, shadowDir) {
  mkdirSync(shadowDir, { recursive: true });
  if (!sourceDir || !existsSync(sourceDir)) return;
  try {
    for (const ent of readdirSync(sourceDir, { withFileTypes: true }).slice(0, 40)) {
      if (ent.name === ".git" || ent.name === "node_modules" || !ent.isFile()) continue;
      const src = join(sourceDir, ent.name);
      if (statSync(src).size <= 262144) copyFileSync(src, join(shadowDir, ent.name));
    }
  } catch { /* best-effort lightweight copy */ }
}

function removeWorktreeSafe(repoDir, wtPath) {
  if (repoDir && isRealGitRepo(repoDir)) {
    runGit(repoDir, ["worktree", "remove", "--force", wtPath]);
    runGit(repoDir, ["worktree", "prune"]);
  }
  try { rmSync(wtPath, { recursive: true, force: true }); } catch { /* ignore */ }
}

export function createAdaptiveSwarmOrgan(opts = {}) {
  const exoHome = opts.exoHome ? resolve(opts.exoHome) : join(tmpdir(), "exo-swarm");
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const checkAllowed = typeof opts.checkExecutionAllowed === "function" ? opts.checkExecutionAllowed : () => ({ allowed: true, reason: "", message: "" });
  const getConcurrencyCap = typeof opts.getConcurrencyCap === "function" ? opts.getConcurrencyCap : () => ({ recommended: 4, level: "healthy", min: 1, max: 8 });
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();

  const pools = new Map();
  const activeSlots = new Map();
  const leases = new Map();
  const reservedPorts = new Set();
  let mergeChain = Promise.resolve();
  let mergeQueueDepth = 0;

  const pruneExpiredLeases = (now) => { for (const [id, l] of leases.entries()) if (now >= l.expiresAtMs) leases.delete(id); };
  const resolvePoolRoot = (repoDir, explicitRoot) =>
    typeof explicitRoot === "string" && explicitRoot.trim() ? resolve(explicitRoot.trim()) : join(exoHome, "swarm-pool", shortHash(resolve(repoDir || "default")));

  function createWarmEntry(repoDir, poolRoot, idx) {
    const id = `wt-${shortHash(`${repoDir}-${Date.now()}-${idx}`)}`;
    const workDir = join(poolRoot, "worktrees", id);
    mkdirSync(join(poolRoot, "worktrees"), { recursive: true });
    if (isRealGitRepo(repoDir)) {
      const add = runGit(repoDir, ["worktree", "add", "--detach", workDir, "HEAD"]);
      if (!add.ok) throw new Error(`预热隔离工作树失败：${add.stderr}`);
      return { id, mode: "git-worktree", repoDir: resolve(repoDir), workDir, busy: false, createdAt: new Date(nowFn()).toISOString() };
    }
    populateShadowDir(repoDir, workDir);
    return { id, mode: "shadow-dir", repoDir: resolve(repoDir || poolRoot), workDir, busy: false, createdAt: new Date(nowFn()).toISOString() };
  }

  function planTier(args = {}) {
    const cap = getConcurrencyCap();
    const maxSafe = Math.max(0, Number(cap?.recommended ?? 4));
    const reqTier = cleanStr(args.tier, 24).toLowerCase();
    const shards = Math.max(1, Math.floor(Number(args.shards || args.taskCount || 1)));
    const bestOfN = Math.max(0, Math.floor(Number(args.bestOfN || 0)));
    let tier = "solo";
    let desiredSlots = 1;
    let reason = "日常单兵任务，保持轻量低开销。";
    if (reqTier === "burst" || shards >= 3 || bestOfN >= 2) {
      tier = "burst"; desiredSlots = Math.max(shards, bestOfN || 3);
      reason = bestOfN >= 2 ? "同题多方案盲赛择优，按本机资源水位上限并行调度。" : "多路分片并行加速，受资源水位动态封顶。";
    } else if (reqTier === "consult" || args.needConsult === true || args.heterogeneous === true || shards === 2) {
      tier = "consult"; desiredSlots = Math.max(2, Math.min(3, shards === 2 ? 2 : 3));
      reason = "多席位异构会诊，2–3 路交叉验证。";
    }
    const allocatedSlots = maxSafe === 0 ? 0 : Math.min(desiredSlots, maxSafe);
    if (allocatedSlots <= 1 && tier !== "solo" && maxSafe <= 1) { tier = "solo"; reason = "当前资源或保护水位吃紧，已自动降级为单路模式。"; }
    return { ok: true, tier, desiredSlots, allocatedSlots, suggestedWorkers: cap?.suggestedWorkers ?? 2, ...(cap?.envShaping ? { envShaping: cap.envShaping } : {}), concurrencyCap: cap, reason };
  }

  async function runPreviewMerge(args = {}) {
    const repoDir = resolve(cleanStr(args.repoDir, 400) || args.workspaceDir || ".");
    const targetRef = cleanStr(args.targetRef || args.branch || args.ref, 120);
    if (!repoDir || !isRealGitRepo(repoDir)) return { ok: false, reason: "not_git_repo", error: "预演合并需要有效的 Git 仓库路径 repoDir" };
    if (!targetRef) return { ok: false, reason: "invalid_ref", error: "预演合并需要提供待合入分支或提交 targetRef" };

    mergeQueueDepth += 1;
    const execOne = async () => {
      const baseHead = runGit(repoDir, ["rev-parse", "HEAD"]).stdout;
      const baseBranch = runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]).stdout;
      const mergeRoot = join(resolvePoolRoot(repoDir, args.poolRoot), "merge-preview");
      const tempDir = join(mergeRoot, `m-${Date.now()}-${shortHash(targetRef)}`);
      mkdirSync(mergeRoot, { recursive: true });
      const add = runGit(repoDir, ["worktree", "add", "--detach", tempDir, baseHead]);
      if (!add.ok) { mergeQueueDepth = Math.max(0, mergeQueueDepth - 1); return { ok: false, reason: "worktree_create_failed", error: add.stderr }; }
      try {
        const merged = runGit(tempDir, ["merge", "--no-commit", "--no-ff", targetRef]);
        if (merged.ok) {
          const diff = runGit(tempDir, ["diff", "--cached", "--name-only"]);
          const changedFiles = diff.stdout ? diff.stdout.split(/\r?\n/).filter(Boolean) : [];
          runGit(tempDir, ["reset", "--hard", "HEAD"]);
          return { ok: true, merged: true, clean: true, conflicted: false, baseBranch, baseHead, targetRef, changedFiles, mainBranchUntouched: true };
        }
        const conflictOut = runGit(tempDir, ["diff", "--name-only", "--diff-filter=U"]);
        const conflictFiles = conflictOut.stdout ? conflictOut.stdout.split(/\r?\n/).filter(Boolean) : [];
        const abortRes = runGit(tempDir, ["merge", "--abort"]);
        return {
          ok: false, merged: false, clean: false, conflicted: true, aborted: abortRes.ok, conflictFiles,
          baseBranch, baseHead, targetRef, mainBranchUntouched: true,
          error: `预演合入 ${targetRef} 检测到冲突，已执行 git merge --abort 保护主干零污染。`,
        };
      } finally {
        removeWorktreeSafe(repoDir, tempDir);
        mergeQueueDepth = Math.max(0, mergeQueueDepth - 1);
      }
    };
    const next = mergeChain.then(execOne, execOne);
    mergeChain = next.then(() => {}, () => {});
    return next;
  }

  function scoreBestOfN(args = {}) {
    const raw = Array.isArray(args.candidates) ? args.candidates : [];
    if (raw.length === 0) return { ok: false, reason: "empty_candidates", error: "请提供至少 1 个候选方案 candidates" };
    const scored = raw.map((c, idx) => {
      const checksPassed = c?.checksPassed !== false ? 1 : 0;
      const testsPassed = Number.isFinite(Number(c?.testsPassed)) ? Number(c.testsPassed) : 0;
      const testsTotal = Math.max(testsPassed, Number.isFinite(Number(c?.testsTotal)) ? Number(c.testsTotal) : testsPassed);
      const passRate = testsTotal > 0 ? testsPassed / testsTotal : checksPassed;
      const errors = Math.max(0, Number(c?.errors) || 0);
      const diffLines = Math.max(0, Number(c?.diffLines) || 0);
      const manualScore = Number.isFinite(Number(c?.score)) ? Number(c.score) : 0;
      const compactness = diffLines > 0 ? Math.max(0, 1 - Math.min(diffLines, 1000) / 2000) : 0.5;
      const totalScore = Number((checksPassed * 35 + passRate * 45 + compactness * 10 + manualScore * 0.1 - errors * 25).toFixed(2));
      return { blindId: `方案-${idx + 1}`, candidateId: cleanStr(c?.id || `cand-${idx + 1}`, 80), totalScore, checksPassed: Boolean(checksPassed), passRate: Number(passRate.toFixed(3)), errors, diffLines };
    });
    scored.sort((a, b) => b.totalScore - a.totalScore || a.errors - b.errors || a.diffLines - b.diffLines);
    return { ok: true, blindMode: true, winner: scored[0], ranking: scored };
  }

  async function handleAction(actionRaw, args = {}) {
    const action = cleanStr(actionRaw, 48).toLowerCase();
    const now = nowFn();
    const workspaceDir = resolve(args.workspaceDir || ".");
    const scope = process.platform === "win32" ? workspaceDir.toLowerCase() : workspaceDir;
    const inProject = entry => entry.scope === scope;
    const slotKey = id => scope + "\0" + id;
    pruneExpiredLeases(now);

    if (action === "status") {
      return {
        ok: true, organId: ADAPTIVE_SWARM_META.id, concurrencyCap: getConcurrencyCap(), poolCount: pools.size, mergeQueueDepth,
        activeSlots: [...activeSlots.values()].filter(inProject).map((s) => ({ slotId: s.slotId, mode: s.mode, port: s.port, workDir: s.workDir, tmpDir: s.tmpDir })),
        activeLeases: [...leases.values()].filter(inProject).map((l) => ({ leaseId: l.leaseId, holder: l.holder, paths: l.paths, expiresAt: l.expiresAt })),
      };
    }
    if (action === "plan_tier") return planTier(args);
    if (action === "best_of_n") return scoreBestOfN(args);

    if (action === "stop_all") {
      const releasedSlots = activeSlots.size;
      const releasedLeases = leases.size;
      for (const slot of activeSlots.values()) { reservedPorts.delete(slot.port); if (slot.poolEntry) slot.poolEntry.busy = false; }
      activeSlots.clear(); leases.clear();
      emitEvent("adaptive_swarm.stopped", { releasedSlots, releasedLeases, reason: cleanStr(args.reason, 160), at: new Date(now).toISOString() });
      return { ok: true, stoppedAll: true, releasedSlots, releasedLeases };
    }

    const gate = checkAllowed({ readOnly: false });
    if (!gate.allowed) return { ok: false, blocked: true, reason: gate.reason, error: gate.message };

    if (action === "warmup_pool") {
      const repoDir = resolve(cleanStr(args.repoDir, 400) || workspaceDir);
      const targetSize = Math.max(1, Math.min(Math.max(1, getConcurrencyCap().recommended || 4), Math.floor(Number(args.size) || 2)));
      const poolRoot = resolvePoolRoot(repoDir, args.poolRoot);
      let pool = pools.get(repoDir);
      if (!pool) { pool = { repoDir, poolRoot, entries: [] }; pools.set(repoDir, pool); }
      while (pool.entries.length < targetSize) pool.entries.push(createWarmEntry(repoDir, poolRoot, pool.entries.length));
      return { ok: true, repoDir, poolRoot, mode: pool.entries[0]?.mode || "shadow-dir", size: pool.entries.length, idleCount: pool.entries.filter((e) => !e.busy).length };
    }

    if (action === "acquire_slot") {
      const cap = getConcurrencyCap();
      if (activeSlots.size >= Math.max(1, cap.recommended || 1)) {
        return { ok: false, reason: "concurrency_limit_reached", activeCount: activeSlots.size, limit: cap.recommended, error: "当前已达本机安全并发上限，请等待空闲槽位释放。" };
      }
      const repoDir = resolve(cleanStr(args.repoDir, 400) || workspaceDir);
      const slotId = cleanStr(args.slotId, 80) || `slot-${now}-${activeSlots.size + 1}`;
      if (activeSlots.has(slotKey(slotId))) return { ok: false, reason: "slot_busy", error: "此槽位已在使用，请更换编号或先释放。" };
      const poolRoot = resolvePoolRoot(repoDir, args.poolRoot);
      let pool = pools.get(repoDir);
      if (!pool) { pool = { repoDir, poolRoot, entries: [] }; pools.set(repoDir, pool); }
      let entry = pool.entries.find((e) => !e.busy);
      let reused = true;
      if (!entry) { entry = createWarmEntry(repoDir, poolRoot, pool.entries.length); pool.entries.push(entry); reused = false; }
      entry.busy = true;
      const port = await allocateSlotPort(slotId, reservedPorts);
      const tmpDir = join(poolRoot, "tmp", shortHash(slotKey(slotId)));
      mkdirSync(tmpDir, { recursive: true });
      const slot = { slotId, mode: entry.mode, repoDir, workDir: entry.workDir, tmpDir, port, reused, poolEntry: entry, acquiredAt: new Date(now).toISOString() };
      activeSlots.set(slotKey(slotId), { ...slot, scope });
      return { ok: true, slot: { slotId, mode: slot.mode, workDir: slot.workDir, tmpDir, port, reused, acquiredAt: slot.acquiredAt, suggestedWorkers: cap?.suggestedWorkers ?? 2, ...(cap?.envShaping ? { envShaping: cap.envShaping } : {}) } };
    }

    if (action === "release_slot") {
      const slotId = cleanStr(args.slotId, 80);
      const slot = activeSlots.get(slotKey(slotId));
      if (!slot) return { ok: false, reason: "slot_not_found", error: `未找到活跃槽位：${slotId}` };
      activeSlots.delete(slotKey(slotId)); reservedPorts.delete(slot.port);
      if (args.destroy === true) {
        const pool = pools.get(slot.repoDir);
        if (pool) pool.entries = pool.entries.filter((e) => e !== slot.poolEntry);
        removeWorktreeSafe(slot.repoDir, slot.workDir);
      } else if (slot.poolEntry) slot.poolEntry.busy = false;
      try { rmSync(slot.tmpDir, { recursive: true, force: true }); } catch { /* ignore */ }
      return { ok: true, released: true, slotId, destroyed: args.destroy === true };
    }

    if (action === "acquire_lease") {
      const holder = cleanStr(args.holder, 80);
      const paths = (Array.isArray(args.paths) ? args.paths : [args.path]).map(normalizeLeasePath).filter(Boolean);
      if (!holder || paths.length === 0) return { ok: false, reason: "invalid_lease", error: "acquire_lease 需要提供 holder 与非空 paths" };
      const ttlMs = Math.max(1000, Math.min(3_600_000, Math.floor(Number(args.ttlMs) || DEFAULT_LEASE_TTL_MS)));
      const conflicts = [];
      for (const ex of leases.values()) {
        if (!inProject(ex) || ex.holder === holder) continue;
        for (const p of paths) for (const ep of ex.paths) {
          if (pathsOverlap(p, ep)) conflicts.push({ path: p, conflictingPath: ep, heldBy: ex.holder, leaseId: ex.leaseId, expiresAt: ex.expiresAt });
        }
      }
      if (conflicts.length > 0 && args.force !== true) {
        return { ok: true, granted: false, warning: true, deadlockFree: true, conflicts, message: `路径正由其他任务声明编辑（${conflicts.map((c) => `${c.path} <- ${c.heldBy}`).join("；")}），已发出冲突预警。` };
      }
      const leaseId = `lease-${now}-${shortHash(`${scope}:${holder}:${paths.join(",")}`)}`;
      const expiresAtMs = now + ttlMs;
      const lease = { leaseId, holder, paths, ttlMs, expiresAtMs, expiresAt: new Date(expiresAtMs).toISOString() };
      leases.set(leaseId, { ...lease, scope });
      return { ok: true, granted: true, warning: conflicts.length > 0, conflicts, leaseId, holder, paths, expiresAt: lease.expiresAt };
    }

    if (action === "release_lease") {
      const leaseId = cleanStr(args.leaseId, 100);
      const holder = cleanStr(args.holder, 80);
      let removed = 0;
      for (const [id, l] of leases.entries()) if (inProject(l) && (leaseId || holder) &&
        (!leaseId || leaseId === id) && (!holder || l.holder === holder)) { leases.delete(id); removed += 1; }
      return { ok: true, removed };
    }

    if (action === "preview_merge") return runPreviewMerge(args);
    return { ok: false, reason: "unknown_action", error: `弹性蜂群不支持动作：${action}` };
  }

  return {
    meta: ADAPTIVE_SWARM_META,
    invoke: handleAction,
    stopAll: (reason) => handleAction("stop_all", { reason }),
    cleanupAll() {
      for (const pool of pools.values()) for (const e of pool.entries) removeWorktreeSafe(pool.repoDir, e.workDir);
      pools.clear(); activeSlots.clear(); leases.clear(); reservedPorts.clear();
    },
  };
}
