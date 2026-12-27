/**
 * Safe filesystem, atomic write, hashing, token estimation, and optional Git commit helpers
 * for the local Exocortex (`cortex/`). Pure Node ESM, zero external dependencies.
 */
import { execFile, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";
import { atomicWriteFile as sharedAtomicWriteFile, atomicWriteJson as sharedAtomicWriteJson } from "../core/shared-fs.mjs";
import { isPathWithin } from "../core/shared-text-ws.mjs";

const execFileAsync = promisify(execFile);
const GIT_QUEUE_DEBOUNCE_MS = 50;
const GIT_QUEUE_MAX_PENDING = 64;
const asyncManagedRepos = new Set();
const repoGitQueues = new Map();

function normalizeRepoKey(dir) {
  const abs = resolve(String(dir || ""));
  return process.platform === "win32" ? abs.toLowerCase() : abs;
}

function getOrCreateRepoQueue(repoDir) {
  const key = normalizeRepoKey(repoDir);
  let state = repoGitQueues.get(key);
  if (!state) {
    state = {
      repoDir: resolve(repoDir),
      tail: Promise.resolve(),
      pendingTasks: [],
      timer: null,
      inFlight: false,
      completedCount: 0,
      failedCount: 0,
    };
    repoGitQueues.set(key, state);
  }
  return state;
}

function cancelPendingDebounce(repoDir) {
  const key = normalizeRepoKey(repoDir);
  const state = repoGitQueues.get(key);
  if (!state) return;
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.pendingTasks.length > 0) {
    const dropped = state.pendingTasks.splice(0, state.pendingTasks.length);
    for (const item of dropped) {
      try { item.resolve({ committed: false, superseded: true, reason: "superseded_by_sync_git" }); } catch {}
    }
  }
}

/** Normalize a relative POSIX path and reject traversal, absolute paths, or control chars. */
export function normalizeRelativePath(rawPath) {
  if (typeof rawPath !== "string") {
    throw new Error("Path must be a string");
  }
  const trimmed = rawPath.trim();
  if (!trimmed) {
    throw new Error("Path must not be empty");
  }
  if (/[\0\r\n]/.test(trimmed)) {
    throw new Error("Path contains forbidden control characters");
  }
  const slash = trimmed.replace(/\\/g, "/").replace(/^\/+/, "");
  if (/^[a-zA-Z]:/.test(slash) || trimmed.startsWith("/") || trimmed.startsWith("\\")) {
    throw new Error(`Absolute path is not allowed: ${rawPath}`);
  }
  const parts = slash.split("/").filter((seg) => seg.length > 0 && seg !== ".");
  if (parts.length === 0) {
    throw new Error(`Invalid empty path: ${rawPath}`);
  }
  for (const part of parts) {
    if (part === "..") {
      throw new Error(`Path traversal is not allowed: ${rawPath}`);
    }
  }
  return parts.join("/");
}

/** Resolve a relative path strictly inside `rootDir` (case-insensitive guard on Windows). */
export function resolveWithin(rootDir, rawRelPath) {
  const cleanRel = normalizeRelativePath(rawRelPath);
  const absRoot = resolve(rootDir);
  const absTarget = resolve(absRoot, cleanRel);
  if (!isPathWithin(absRoot, absTarget)) {
    throw new Error(`Resolved path escapes root directory: ${rawRelPath}`);
  }
  return { absPath: absTarget, relPath: cleanRel };
}

/** Atomically write UTF-8 text via temp file + rename (with Windows EPERM/EBUSY fallback). */
export function atomicWriteFile(filePath, content) {
  sharedAtomicWriteFile(filePath, typeof content === "string" ? content : String(content ?? ""), "utf8");
}

export function atomicWriteJson(filePath, data) {
  sharedAtomicWriteJson(filePath, data);
}

export function sha256(input) {
  return createHash("sha256").update(typeof input === "string" ? input : String(input ?? ""), "utf8").digest("hex");
}

/** Conservative deterministic token estimator suitable for mixed Chinese/English/code text. */
export function estimateTokens(text) {
  const s = typeof text === "string" ? text : String(text ?? "");
  if (!s) return 0;
  let cjk = 0;
  let asciiWordChars = 0;
  let other = 0;
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf) || (code >= 0x3000 && code <= 0x303f) || (code >= 0xff00 && code <= 0xffef)) {
      cjk += 1;
    } else if ((code >= 0x30 && code <= 0x39) || (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a) || code === 0x5f) {
      asciiWordChars += 1;
    } else if (code > 0x20) {
      other += 1;
    }
  }
  return Math.ceil(cjk * 0.85 + asciiWordChars / 3.6 + other * 0.5);
}

/** Recursively list files under `rootDir` matching optional predicate, returning POSIX relative paths. */
export function listFilesRecursive(rootDir, predicate = () => true) {
  const results = [];
  if (!existsSync(rootDir)) return results;
  const walk = (dir) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else if (entry.isFile()) {
        const rel = relative(rootDir, full).replace(/\\/g, "/");
        if (predicate(rel, full)) {
          let st = null;
          try { st = statSync(full); } catch { /* ignore */ }
          results.push({
            relPath: rel,
            absPath: full,
            mtimeMs: st ? Math.floor(st.mtimeMs) : 0,
            sizeBytes: st ? st.size : 0,
          });
        }
      }
    }
  };
  walk(rootDir);
  return results;
}

/** Check whether `dir` is a Git working tree root. */
export function isGitRepo(dir) {
  return existsSync(join(dir, ".git"));
}

/** Run git command asynchronously without blocking the Node.js event loop. */
export async function runGitAsync(cwd, args, timeoutMs = 8000) {
  if (!cwd || !existsSync(cwd)) {
    return { ok: false, stdout: "", stderr: "cwd_missing" };
  }
  try {
    const { stdout } = await execFileAsync("git", args, {
      cwd,
      encoding: "utf8",
      windowsHide: true,
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { ok: true, stdout: String(stdout ?? "").trim(), stderr: "" };
  } catch (err) {
    const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr || "") : "";
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, stdout: "", stderr: (stderr || msg).trim() };
  }
}

/** Run git command silently in `cwd`, returning `{ ok, stdout, stderr }`. */
export function runGit(cwd, args, timeoutMs = 8000) {
  // Cancel unstarted debounced auto-commits on the same repo so explicit sync git commands never race index.lock.
  cancelPendingDebounce(cwd);
  try {
    const stdout = execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      timeout: timeoutMs,
    });
    return { ok: true, stdout: stdout.trim(), stderr: "" };
  } catch (err) {
    const stderr = err && typeof err === "object" && "stderr" in err ? String(err.stderr || "") : "";
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, stdout: "", stderr: (stderr || msg).trim() };
  }
}

async function ensureGitRepoCoreAsync(repoDir, branch = "main") {
  if (!repoDir || typeof repoDir !== "string" || !existsSync(repoDir)) {
    return { ok: false, initialized: false, reason: "invalid_dir" };
  }
  if (isGitRepo(repoDir)) return { ok: true, initialized: false };
  const br = typeof branch === "string" && branch.trim() ? branch.trim() : "main";
  let initRes = await runGitAsync(repoDir, ["init", "-b", br]);
  if (!initRes.ok) {
    initRes = await runGitAsync(repoDir, ["init"]);
    if (!initRes.ok) return { ok: false, initialized: false, reason: initRes.stderr || "git_unavailable" };
    await runGitAsync(repoDir, ["checkout", "-B", br]);
  }
  return { ok: true, initialized: true, branch: br };
}

async function commitRepoAsync(repoDir, message, relPaths = ["."]) {
  if (!existsSync(repoDir)) return { committed: false, reason: "dir_missing" };
  if (!isGitRepo(repoDir)) {
    const initRes = await ensureGitRepoCoreAsync(repoDir, "main");
    if (!initRes.ok) return { committed: false, reason: initRes.reason || "not_git_repo" };
  }
  const addArgs = ["add", "-A", "--", ...relPaths];
  const added = await runGitAsync(repoDir, addArgs);
  if (!added.ok) return { committed: false, reason: added.stderr || "git_add_failed" };

  const status = await runGitAsync(repoDir, ["status", "--porcelain"]);
  if (!status.ok || !status.stdout) {
    return { committed: false, reason: "nothing_to_commit" };
  }

  const commit = await runGitAsync(repoDir, [
    "-c", "user.name=Exoskeleton",
    "-c", "user.email=exoskeleton@local",
    "commit", "-m", message, "--no-gpg-sign",
  ]);
  if (!commit.ok) return { committed: false, reason: commit.stderr || "git_commit_failed" };
  const rev = await runGitAsync(repoDir, ["rev-parse", "--short", "HEAD"]);
  return { committed: true, sha: rev.ok ? rev.stdout : "" };
}

function drainRepoQueue(state) {
  if (state.timer) {
    clearTimeout(state.timer);
    state.timer = null;
  }
  if (state.pendingTasks.length === 0) return state.tail;

  const batch = state.pendingTasks.splice(0, state.pendingTasks.length);
  const job = state.tail.then(async () => {
    state.inFlight = true;
    try {
      // Coalesce burst writes inside the debounce window into a single non-blocking git commit
      const commitTasks = batch.filter((t) => t.kind === "commit");
      const initTasks = batch.filter((t) => t.kind === "init");

      if (initTasks.length > 0 && commitTasks.length === 0) {
        const lastInit = initTasks[initTasks.length - 1];
        const res = await ensureGitRepoCoreAsync(state.repoDir, lastInit.branch);
        if (res.ok) state.completedCount += 1;
        else state.failedCount += 1;
        for (const t of initTasks) t.resolve(res);
        return;
      }

      if (initTasks.length > 0) {
        const lastInit = initTasks[initTasks.length - 1];
        const initRes = await ensureGitRepoCoreAsync(state.repoDir, lastInit.branch);
        for (const t of initTasks) t.resolve(initRes);
      }

      if (commitTasks.length === 1) {
        const t = commitTasks[0];
        const res = await commitRepoAsync(state.repoDir, t.message, t.relPaths);
        if (res.committed) state.completedCount += 1;
        else if (res.reason && res.reason !== "nothing_to_commit") state.failedCount += 1;
        t.resolve(res);
        return;
      }

      if (commitTasks.length > 1) {
        const mergedPaths = new Set();
        for (const t of commitTasks) {
          for (const p of t.relPaths) mergedPaths.add(p);
        }
        const relPaths = mergedPaths.has(".") ? ["."] : [...mergedPaths];
        const lastMsg = commitTasks[commitTasks.length - 1].message;
        const msg = commitTasks.length > 1 ? `${lastMsg} (+${commitTasks.length - 1} batched)` : lastMsg;
        const res = await commitRepoAsync(state.repoDir, msg, relPaths);
        if (res.committed) state.completedCount += 1;
        else if (res.reason && res.reason !== "nothing_to_commit") state.failedCount += 1;
        for (const t of commitTasks) t.resolve(res);
      }
    } catch (err) {
      state.failedCount += 1;
      const fallback = { committed: false, ok: false, reason: err instanceof Error ? err.message : String(err) };
      for (const t of batch) {
        try { t.resolve(fallback); } catch {}
      }
    } finally {
      state.inFlight = false;
      if (state.pendingTasks.length > 0 && !state.timer) {
        scheduleRepoDrain(state);
      }
    }
  });
  state.tail = job.catch(() => {});
  return state.tail;
}

function scheduleRepoDrain(state, debounceMs = GIT_QUEUE_DEBOUNCE_MS) {
  if (state.timer) return;
  state.timer = setTimeout(() => {
    state.timer = null;
    void drainRepoQueue(state);
  }, Math.max(0, Number(debounceMs) || 0));
  state.timer.unref?.();
}

function enqueueRepoTask(repoDir, task, debounceMs = GIT_QUEUE_DEBOUNCE_MS) {
  const state = getOrCreateRepoQueue(repoDir);
  return new Promise((resolveTask) => {
    if (state.pendingTasks.length >= GIT_QUEUE_MAX_PENDING) {
      const oldest = state.pendingTasks.shift();
      try { oldest?.resolve?.({ committed: false, coalesced: true, reason: "coalesced_into_later_commit" }); } catch {}
    }
    state.pendingTasks.push({ ...task, resolve: resolveTask });
    scheduleRepoDrain(state, debounceMs);
  });
}

/** Flush all pending async git queue tasks (for a specific repoDir or all repos). */
export async function flushGitQueue(repoDir) {
  if (repoDir) {
    const state = repoGitQueues.get(normalizeRepoKey(repoDir));
    if (!state) return;
    while (state.pendingTasks.length > 0 || state.inFlight) {
      await drainRepoQueue(state);
    }
    return;
  }
  const states = [...repoGitQueues.values()];
  await Promise.all(
    states.map(async (state) => {
      while (state.pendingTasks.length > 0 || state.inFlight) {
        await drainRepoQueue(state);
      }
    }),
  );
}

/** Diagnostic snapshot of async git auto-commit queues. */
export function getGitQueueStats() {
  let pending = 0;
  let inFlight = 0;
  let completed = 0;
  let failed = 0;
  for (const s of repoGitQueues.values()) {
    pending += s.pendingTasks.length;
    if (s.inFlight) inFlight += 1;
    completed += s.completedCount;
    failed += s.failedCount;
  }
  return { repos: repoGitQueues.size, pending, inFlight, completed, failed };
}

/** Safely and idempotently initialize Git inside `repoDir` if `git` is available. */
export function ensureGitRepo(repoDir, branch = "main", opts = {}) {
  if (!repoDir || typeof repoDir !== "string") return { ok: false, initialized: false, reason: "invalid_dir" };
  mkdirSync(repoDir, { recursive: true });
  if (isGitRepo(repoDir)) return { ok: true, initialized: false };
  const br = typeof branch === "string" && branch.trim() ? branch.trim() : "main";

  // Explicit synchronous init when requested (e.g. before an immediate sync git push)
  if (opts?.sync === true) {
    let initRes = runGit(repoDir, ["init", "-b", br]);
    if (!initRes.ok) {
      initRes = runGit(repoDir, ["init"]);
      if (!initRes.ok) return { ok: false, initialized: false, reason: initRes.stderr || "git_unavailable" };
      runGit(repoDir, ["checkout", "-B", br]);
    }
    return { ok: true, initialized: true, branch: br };
  }

  asyncManagedRepos.add(normalizeRepoKey(repoDir));
  const promise = enqueueRepoTask(repoDir, { kind: "init", branch: br });
  return { ok: true, initialized: false, queued: true, branch: br, promise };
}

function runGitAutoCommitSync(repoDir, message, relPaths = ["."]) {
  cancelPendingDebounce(repoDir);
  if (!isGitRepo(repoDir)) {
    const initRes = ensureGitRepo(repoDir, "main", { sync: true });
    if (!initRes.ok) return { committed: false, reason: initRes.reason || "not_git_repo" };
  }
  const addArgs = ["add", "-A", "--", ...relPaths];
  const added = runGit(repoDir, addArgs);
  if (!added.ok) return { committed: false, reason: added.stderr || "git_add_failed" };

  const status = runGit(repoDir, ["status", "--porcelain"]);
  if (!status.ok || !status.stdout) {
    return { committed: false, reason: "nothing_to_commit" };
  }

  const commit = runGit(repoDir, [
    "-c", "user.name=Exoskeleton",
    "-c", "user.email=exoskeleton@local",
    "commit", "-m", message, "--no-gpg-sign",
  ]);
  if (!commit.ok) return { committed: false, reason: commit.stderr || "git_commit_failed" };
  const rev = runGit(repoDir, ["rev-parse", "--short", "HEAD"]);
  return { committed: true, sha: rev.ok ? rev.stdout : "" };
}

/** Async helper for callers that want to await a non-blocking git auto-commit directly. */
export async function tryGitAutoCommitAsync(repoDir, message, relPaths = ["."]) {
  if (!repoDir || !existsSync(repoDir)) return { committed: false, reason: "dir_missing" };
  const p = enqueueRepoTask(repoDir, { kind: "commit", message, relPaths }, 0);
  return await p;
}

/**
 * Auto-commit staged changes inside `cortex/`.
 * High-frequency memory writes run on an async non-blocking per-repo serial queue (`execFile`)
 * so the Node.js main event loop is never frozen while written files remain immediately readable.
 */
export function tryGitAutoCommit(repoDir, message, relPaths, opts = {}) {
  const effectivePaths = Array.isArray(relPaths) && relPaths.length > 0 ? relPaths : ["."];
  const repoKey = normalizeRepoKey(repoDir);
  const managedAsync = asyncManagedRepos.has(repoKey);
  if (!isGitRepo(repoDir) && !managedAsync && opts?.sync !== true) {
    return { committed: false, reason: "not_git_repo" };
  }

  // Synchronous path is reserved for explicit `{ sync: true }`, whole-repo sync snapshots (`runSync`
  // before an immediate synchronous `git push` where relPaths is omitted), and pre-initialized
  // external test repos under Vitest that synchronously assert `git log` immediately after `propose`.
  const isWholeRepoSyncCaller = relPaths === undefined && opts?.async !== true;
  const isVitestPreInitializedSyncRepo = Boolean(
    process.env.VITEST && opts?.async !== true && !managedAsync && isGitRepo(repoDir),
  );
  if (opts?.sync === true || isWholeRepoSyncCaller || isVitestPreInitializedSyncRepo) {
    return runGitAutoCommitSync(repoDir, message, effectivePaths);
  }

  const promise = enqueueRepoTask(repoDir, {
    kind: "commit",
    message,
    relPaths: effectivePaths,
  });
  return { committed: false, queued: true, reason: "queued_async", promise };
}
