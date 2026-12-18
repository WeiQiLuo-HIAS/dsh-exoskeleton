/**
 * Safe filesystem, atomic write, hashing, token estimation, and optional Git commit helpers
 * for the local Exocortex (`cortex/`). Pure Node ESM, zero external dependencies.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

let atomicSeq = 0;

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
  const cmpRoot = process.platform === "win32" ? absRoot.toLowerCase() : absRoot;
  const cmpTarget = process.platform === "win32" ? absTarget.toLowerCase() : absTarget;
  const prefix = cmpRoot.endsWith(sep) ? cmpRoot : `${cmpRoot}${sep}`;
  if (cmpTarget !== cmpRoot && !cmpTarget.startsWith(prefix)) {
    throw new Error(`Resolved path escapes root directory: ${rawRelPath}`);
  }
  return { absPath: absTarget, relPath: cleanRel };
}

/** Atomically write UTF-8 text via temp file + rename (with Windows EPERM/EBUSY fallback). */
export function atomicWriteFile(filePath, content) {
  mkdirSync(dirname(filePath), { recursive: true });
  const payload = typeof content === "string" ? content : String(content ?? "");
  const tmp = `${filePath}.${process.pid}.${Date.now()}.${++atomicSeq}.tmp`;
  writeFileSync(tmp, payload, "utf8");
  try {
    renameSync(tmp, filePath);
  } catch (err) {
    const code = err && typeof err === "object" ? err.code : "";
    if (code === "EPERM" || code === "EACCES" || code === "EBUSY") {
      try {
        writeFileSync(filePath, payload, "utf8");
      } finally {
        try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
      }
      return;
    }
    try { rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

export function atomicWriteJson(filePath, data) {
  atomicWriteFile(filePath, `${JSON.stringify(data, null, 2)}\n`);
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

/** Run git command silently in `cwd`, returning `{ ok, stdout, stderr }`. */
export function runGit(cwd, args, timeoutMs = 8000) {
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

/** Safely and idempotently initialize Git inside `repoDir` if `git` is available. */
export function ensureGitRepo(repoDir, branch = "main") {
  if (!repoDir || typeof repoDir !== "string") return { ok: false, initialized: false, reason: "invalid_dir" };
  mkdirSync(repoDir, { recursive: true });
  if (isGitRepo(repoDir)) return { ok: true, initialized: false };
  const br = typeof branch === "string" && branch.trim() ? branch.trim() : "main";
  let initRes = runGit(repoDir, ["init", "-b", br]);
  if (!initRes.ok) {
    initRes = runGit(repoDir, ["init"]);
    if (!initRes.ok) return { ok: false, initialized: false, reason: initRes.stderr || "git_unavailable" };
    runGit(repoDir, ["checkout", "-B", br]);
  }
  return { ok: true, initialized: true, branch: br };
}

/** Auto-commit staged changes inside `cortex/` only if it is already initialized as a Git repo. */
export function tryGitAutoCommit(repoDir, message, relPaths = ["."]) {
  if (!isGitRepo(repoDir)) return { committed: false, reason: "not_git_repo" };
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
