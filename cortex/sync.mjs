/**
 * Exocortex private backup, sync, and machine-migration restore helper (`cortex/sync.mjs`).
 *
 * Supports two zero-cloud-vendor modes for `~/.exoskeleton/cortex/`:
 *  1. `local-dir`: mirror ground-truth Markdown tree to any user-chosen sync folder (OneDrive/iCloud/NAS/USB).
 *  2. `git`: bind a private Git remote repository, auto-commit changes, push, and pull/restore on a new machine.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { atomicWriteJson, ensureGitRepo, isGitRepo, listFilesRecursive, runGit, sha256, tryGitAutoCommit } from "./fs-utils.mjs";

function syncConfigPath(homeDir) {
  return join(homeDir, "sync.json");
}

function readSyncConfig(homeDir) {
  const cfgPath = syncConfigPath(homeDir);
  if (!existsSync(cfgPath)) {
    return {
      configured: false,
      mode: "none",
      targetDir: "",
      remoteUrl: "",
      branch: "main",
      lastSyncedAt: "",
      lastStatus: "unconfigured",
    };
  }
  try {
    const raw = JSON.parse(readFileSync(cfgPath, "utf8"));
    return {
      configured: Boolean(raw?.mode && raw.mode !== "none"),
      mode: raw?.mode || "none",
      targetDir: raw?.targetDir || "",
      remoteUrl: raw?.remoteUrl || "",
      branch: raw?.branch || "main",
      lastSyncedAt: raw?.lastSyncedAt || "",
      lastStatus: raw?.lastStatus || "configured",
      lastSummary: raw?.lastSummary || "",
    };
  } catch {
    return {
      configured: false,
      mode: "none",
      targetDir: "",
      remoteUrl: "",
      branch: "main",
      lastSyncedAt: "",
      lastStatus: "invalid_config",
    };
  }
}

/** Read current Exocortex sync configuration & Git status. */
export function getSyncStatus(homeDir) {
  const cortexDir = join(homeDir, "cortex");
  const cfg = readSyncConfig(homeDir);
  const gitInitialized = isGitRepo(cortexDir);
  let gitBranch = "";
  let gitHead = "";
  let gitDirty = false;
  if (gitInitialized) {
    const br = runGit(cortexDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
    if (br.ok) gitBranch = br.stdout;
    const hd = runGit(cortexDir, ["rev-parse", "--short", "HEAD"]);
    if (hd.ok) gitHead = hd.stdout;
    const st = runGit(cortexDir, ["status", "--porcelain"]);
    gitDirty = Boolean(st.ok && st.stdout);
  }
  return {
    ok: true,
    ...cfg,
    cortexDir,
    gitInitialized,
    gitBranch,
    gitHead,
    gitDirty,
  };
}

/** Bind Exocortex to a local sync directory or a private Git repository. */
export function configureSync(homeDir, options = {}) {
  const cortexDir = join(homeDir, "cortex");
  mkdirSync(cortexDir, { recursive: true });
  const mode = options.mode === "git" ? "git" : options.mode === "local-dir" ? "local-dir" : "";
  if (!mode) {
    throw new Error("sync mode must be 'local-dir' or 'git'");
  }

  const prev = readSyncConfig(homeDir);
  const next = {
    configured: true,
    mode,
    targetDir: "",
    remoteUrl: "",
    branch: typeof options.branch === "string" && options.branch.trim() ? options.branch.trim() : (prev.branch || "main"),
    lastSyncedAt: prev.lastSyncedAt || "",
    lastStatus: "configured",
    lastSummary: "",
  };

  if (mode === "local-dir") {
    const rawDir = typeof options.targetDir === "string" && options.targetDir.trim()
      ? options.targetDir.trim()
      : (typeof options.target === "string" && options.target.trim() ? options.target.trim() : "");
    const targetDir = rawDir ? resolve(rawDir) : "";
    if (!targetDir) throw new Error("targetDir is required for local-dir sync");
    mkdirSync(targetDir, { recursive: true });
    next.targetDir = targetDir;
  } else {
    const rawRemote = typeof options.remoteUrl === "string" && options.remoteUrl.trim()
      ? options.remoteUrl.trim()
      : (typeof options.target === "string" && options.target.trim() ? options.target.trim() : "");
    const remoteUrl = rawRemote;
    if (!remoteUrl) throw new Error("remoteUrl is required for git sync");
    next.remoteUrl = remoteUrl;
    if (!isGitRepo(cortexDir)) {
      const initRes = runGit(cortexDir, ["init", "-b", next.branch]);
      if (!initRes.ok) {
        // Fallback for older git without -b
        const fallback = runGit(cortexDir, ["init"]);
        if (!fallback.ok) throw new Error(`git init failed: ${fallback.stderr}`);
        runGit(cortexDir, ["checkout", "-B", next.branch]);
      }
    }
    const checkRemote = runGit(cortexDir, ["remote", "get-url", "origin"]);
    if (checkRemote.ok) {
      runGit(cortexDir, ["remote", "set-url", "origin", remoteUrl]);
    } else {
      const addRes = runGit(cortexDir, ["remote", "add", "origin", remoteUrl]);
      if (!addRes.ok) throw new Error(`git remote add failed: ${addRes.stderr}`);
    }
  }

  atomicWriteJson(syncConfigPath(homeDir), next);
  return getSyncStatus(homeDir);
}

function mirrorDirectory(srcRoot, dstRoot) {
  mkdirSync(dstRoot, { recursive: true });
  const srcFiles = listFilesRecursive(srcRoot, (rel) => !rel.startsWith(".git/"));
  const dstFiles = listFilesRecursive(dstRoot, (rel) => rel !== "sync-manifest.json" && !rel.startsWith(".git/"));
  const srcSet = new Set(srcFiles.map((f) => f.relPath));

  let copied = 0;
  let skipped = 0;
  let removed = 0;

  for (const f of srcFiles) {
    const target = join(dstRoot, f.relPath);
    if (existsSync(target)) {
      try {
        const srcHash = sha256(readFileSync(f.absPath, "utf8"));
        const dstHash = sha256(readFileSync(target, "utf8"));
        if (srcHash === dstHash) {
          skipped += 1;
          continue;
        }
      } catch { /* re-copy */ }
    }
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(f.absPath, target);
    copied += 1;
  }

  for (const df of dstFiles) {
    if (!srcSet.has(df.relPath)) {
      rmSync(df.absPath, { force: true });
      removed += 1;
    }
  }

  return { copied, skipped, removed, totalFiles: srcFiles.length };
}

/** Export / push current `cortex/` ground truth to the configured sync destination. */
export function runSync(homeDir, opts = {}) {
  const cortexDir = join(homeDir, "cortex");
  const cfg = readSyncConfig(homeDir);
  if (!cfg.configured || cfg.mode === "none") {
    return { ok: false, error: "尚未配置同步目标，请先绑定本地同步目录或私有 Git 仓库。" };
  }

  const now = new Date().toISOString();
  if (cfg.mode === "local-dir") {
    ensureGitRepo(cortexDir);
    tryGitAutoCommit(cortexDir, `exocortex: snapshot ${now}`);
    const targetCortex = join(cfg.targetDir, "cortex");
    const stats = mirrorDirectory(cortexDir, targetCortex);
    atomicWriteJson(join(cfg.targetDir, "sync-manifest.json"), {
      schemaVersion: 1,
      syncedAt: now,
      mode: "local-dir",
      ...stats,
    });
    const updated = {
      ...cfg,
      lastSyncedAt: now,
      lastStatus: "ok",
      lastSummary: `已镜像同步 ${stats.totalFiles} 个文件（更新 ${stats.copied}、跳过 ${stats.skipped}、清理 ${stats.removed}）`,
    };
    atomicWriteJson(syncConfigPath(homeDir), updated);
    return { ok: true, mode: "local-dir", syncedAt: now, targetDir: cfg.targetDir, ...stats };
  }

  if (cfg.mode === "git") {
    ensureGitRepo(cortexDir, cfg.branch || "main");
    const commitMsg = typeof opts.message === "string" && opts.message.trim()
      ? opts.message.trim()
      : `exocortex: sync ${now}`;
    const commitRes = tryGitAutoCommit(cortexDir, commitMsg);
    const branch = cfg.branch || "main";
    const pushRes = runGit(cortexDir, ["push", "-u", "origin", `HEAD:${branch}`], 15000);
    const updated = {
      ...cfg,
      lastSyncedAt: now,
      lastStatus: pushRes.ok ? "ok" : "push_failed",
      lastSummary: pushRes.ok
        ? `已同步至私有仓库分支 ${branch}${commitRes.sha ? ` (${commitRes.sha})` : ""}`
        : `本地已提交但远端推送失败：${pushRes.stderr}`,
    };
    atomicWriteJson(syncConfigPath(homeDir), updated);
    if (!pushRes.ok) {
      return { ok: false, mode: "git", committed: commitRes.committed, error: pushRes.stderr, branch };
    }
    return { ok: true, mode: "git", syncedAt: now, committed: commitRes.committed, sha: commitRes.sha || "", branch };
  }

  return { ok: false, error: `不支持的同步模式：${cfg.mode}` };
}

/** Restore `cortex/` ground truth onto a fresh machine from the configured sync target. */
export function restoreFromSync(homeDir, opts = {}) {
  const cortexDir = join(homeDir, "cortex");
  mkdirSync(cortexDir, { recursive: true });
  const cfg = opts.mode ? { ...readSyncConfig(homeDir), ...opts, configured: true } : readSyncConfig(homeDir);
  if (!cfg.configured || cfg.mode === "none") {
    return { ok: false, error: "尚未配置同步源，无法拉取复活。" };
  }

  if (cfg.mode === "local-dir") {
    const sourceDir = join(resolve(cfg.targetDir), "cortex");
    if (!existsSync(sourceDir)) {
      return { ok: false, error: `同步目录中未找到 cortex/ 快照：${sourceDir}` };
    }
    const stats = mirrorDirectory(sourceDir, cortexDir);
    return { ok: true, mode: "local-dir", restoredFrom: sourceDir, ...stats };
  }

  if (cfg.mode === "git") {
    const branch = cfg.branch || "main";
    if (!isGitRepo(cortexDir)) {
      configureSync(homeDir, { mode: "git", remoteUrl: cfg.remoteUrl, branch });
    }
    const fetchRes = runGit(cortexDir, ["fetch", "origin", branch], 15000);
    if (!fetchRes.ok) {
      return { ok: false, mode: "git", error: `git fetch 失败：${fetchRes.stderr}` };
    }
    const resetRes = runGit(cortexDir, ["checkout", "-f", "-B", branch, `origin/${branch}`], 15000);
    if (!resetRes.ok) {
      return { ok: false, mode: "git", error: `git checkout 失败：${resetRes.stderr}` };
    }
    const files = listFilesRecursive(cortexDir, (rel) => /\.md$/i.test(rel));
    return { ok: true, mode: "git", branch, restoredFiles: files.length };
  }

  return { ok: false, error: `不支持的同步模式：${cfg.mode}` };
}
