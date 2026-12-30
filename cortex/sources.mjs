/**
 * Read-only external knowledge source registry & generic whole-machine discovery (`cortex/sources.mjs`).
 *
 * Pure Node ESM, zero external dependencies, zero hardcoded personal names/paths:
 *  - Persists mounted sources in `<homeDir>/cortex/sources.json` (schemaVersion: 1)
 *  - Enforces read-only hygiene fence (Markdown only, <= 512 KB, <= 400 files/source, secret & noisy dir exclusions)
 *  - Discovers local AI skills/rules/KBs generically from `os.homedir()`, `SKILL.md` references, and shallow workspace scan
 *  - Detects potential overlaps with existing `<homeDir>/cortex/domains` & `playbooks`
 */
import { existsSync, openSync, closeSync, readSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { isPathWithin } from "../core/shared-text-ws.mjs";
import { parseFrontmatter } from "./chunker.mjs";
import { atomicWriteJson, listFilesRecursive, normalizeRelativePath, sha256 } from "./fs-utils.mjs";

export const SOURCES_SCHEMA_VERSION = 1;
export const MAX_EXTERNAL_FILE_BYTES = 512 * 1024;
export const MAX_FILES_PER_SOURCE = 400;

export const SOURCE_KIND_LABELS = Object.freeze({
  kb_dir: "知识库目录",
  skills_dir: "AI 技能目录",
  rules_dir: "规则与说明",
  custom: "自定义文件夹",
});

export const SOURCE_KIND_SHORT_LABELS = Object.freeze({
  kb_dir: "知识库",
  skills_dir: "AI 技能",
  rules_dir: "规则文档",
  custom: "自定义",
});

const VALID_KINDS = new Set(Object.keys(SOURCE_KIND_LABELS));

export const EXCLUDED_DIR_SEGMENTS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  ".staged",
  ".venv",
  "venv",
  "__pycache__",
  ".system_generated",
  ".user_uploaded",
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".docker",
  "secrets",
  "credentials",
  ".exoskeleton",
  "cache",
  "qa-artifacts",
  ".worktrees",
]);

const SENSITIVE_DIR_NAMES = new Set([
  ".ssh",
  ".gnupg",
  ".aws",
  ".kube",
  ".docker",
  "secrets",
  "credentials",
]);

const MD_EXT_RE = /\.(md|markdown)$/i;
const KB_DIR_NAME_RE = /(?:^|[_-])kb$/i;
const KB_LONG_NAME_RE = /knowledge[_-]?base/i;
const OVERVIEW_FILE_RE = /^00_.*(?:总览|index|overview).*\.md$/i;

/** Reject `.env*`, `*secret*`, `*token*`, `*credential*`, `*.key`, `*.pem`, `auth.json`, `runtime.json`. */
export function isSecretFilename(fileName) {
  const base = basename(String(fileName || "")).trim().toLowerCase();
  if (!base) return true;
  if (base === ".env" || base.startsWith(".env.")) return true;
  if (base === "auth.json" || base === "runtime.json") return true;
  if (/\.(key|pem|p12|pfx)$/i.test(base)) return true;
  if (/secret|token|credential/i.test(base)) return true;
  return false;
}

export function hasExcludedPathSegment(relPath) {
  const parts = String(relPath || "").replace(/\\/g, "/").split("/").filter(Boolean);
  for (let i = 0; i < parts.length - 1; i += 1) {
    if (EXCLUDED_DIR_SEGMENTS.has(parts[i].toLowerCase())) return true;
  }
  return false;
}

export function normalizeRealPath(rawPath) {
  const abs = resolve(String(rawPath || ""));
  try {
    return realpathSync(abs);
  } catch {
    return abs;
  }
}

export function canonicalPathKey(rawPath) {
  const rp = normalizeRealPath(rawPath);
  return process.platform === "win32" ? rp.toLowerCase() : rp;
}

function isSameOrInside(parentDir, targetDir) {
  const pReal = normalizeRealPath(parentDir);
  const tReal = normalizeRealPath(targetDir);
  return isPathWithin(pReal, tReal);
}

export function normalizeSourceKind(rawKind, fallbackPath = "") {
  const clean = typeof rawKind === "string" ? rawKind.trim().toLowerCase() : "";
  if (VALID_KINDS.has(clean)) return clean;
  const pLow = String(fallbackPath || "").replace(/\\/g, "/").toLowerCase();
  if (/\/skills(?:\/|$)/.test(pLow)) return "skills_dir";
  if (/\/(?:rules|commands)(?:\/|$)/.test(pLow)) return "rules_dir";
  const base = basename(pLow);
  if (KB_DIR_NAME_RE.test(base) || KB_LONG_NAME_RE.test(base) || /\/knowledge(?:\/|$)/.test(pLow)) {
    return "kb_dir";
  }
  return "custom";
}

function slugifySourceId(rawSeed, fallbackPath, existingIds = new Set()) {
  const sanitize = (s) =>
    String(s || "")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48);

  let base = sanitize(rawSeed);
  if (!base && fallbackPath) {
    base = sanitize(basename(fallbackPath));
  }
  if (!base || !/^[a-z0-9]/.test(base)) {
    const hash = sha256(`${fallbackPath || rawSeed || Date.now()}`).slice(0, 8);
    base = `src-${hash}`;
  }
  if (!existingIds.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const cand = `${base.slice(0, 42)}-${i}`;
    if (!existingIds.has(cand)) return cand;
  }
  return `src-${sha256(`${base}-${Date.now()}-${Math.random()}`).slice(0, 10)}`;
}

/** Parse a virtual external path `external/<sourceId>/<subRel>` safely. */
export function parseExternalPath(rawPath) {
  if (typeof rawPath !== "string") return null;
  const trimmed = rawPath.trim().replace(/\\/g, "/").replace(/^\/+/, "");
  if (!trimmed.startsWith("external/")) return null;
  const rest = trimmed.slice("external/".length);
  const slashIdx = rest.indexOf("/");
  if (slashIdx <= 0) return null;
  const sourceId = rest.slice(0, slashIdx).trim();
  const rawSub = rest.slice(slashIdx + 1);
  if (!sourceId || !/^[a-z0-9][a-z0-9_-]{0,63}$/i.test(sourceId)) return null;
  let cleanSub;
  try {
    cleanSub = normalizeRelativePath(rawSub);
  } catch {
    return null;
  }
  return {
    sourceId,
    subRel: cleanSub,
    virtualPath: `external/${sourceId}/${cleanSub}`,
  };
}

/** Read the first meaningful `# Heading` or frontmatter title from the head of a Markdown file. */
function readQuickMarkdownTitle(absPath, fallbackName = "") {
  let fd = null;
  let snippet = "";
  try {
    fd = openSync(absPath, "r");
    const buf = Buffer.allocUnsafe(2048);
    const bytes = readSync(fd, buf, 0, 2048, 0);
    snippet = buf.subarray(0, bytes).toString("utf8");
  } catch {
    return fallbackName;
  } finally {
    if (fd !== null) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
  const { meta, body } = parseFrontmatter(snippet);
  if (typeof meta?.title === "string" && meta.title.trim()) {
    return meta.title.trim().slice(0, 80);
  }
  for (const rawLine of body.replace(/\r\n/g, "\n").split("\n")) {
    const s = rawLine.trim();
    if (!s || s === "---") continue;
    const h = s.match(/^#{1,3}\s+(.+?)\s*#*\s*$/);
    if (h && h[1].trim()) return h[1].trim().slice(0, 80);
  }
  return fallbackName;
}

/**
 * Safely scan readable Markdown files under an external source directory.
 * Applies strict size (<= 512 KB), count (<= 400), symlink-loop, noisy-dir, and secret-file fences.
 */
export function scanExternalSourceFiles(sourceDir, opts = {}) {
  const result = { files: [], totalMatched: 0, truncated: false };
  if (!sourceDir || typeof sourceDir !== "string" || !existsSync(sourceDir)) {
    return result;
  }
  const rootAbs = resolve(sourceDir);
  let rootStat;
  try {
    rootStat = statSync(rootAbs);
  } catch {
    return result;
  }
  if (!rootStat.isDirectory()) return result;

  const maxFiles = Math.max(1, Math.min(MAX_FILES_PER_SOURCE, Number(opts.maxFiles) || MAX_FILES_PER_SOURCE));
  const maxBytes = Math.max(1024, Math.min(MAX_EXTERNAL_FILE_BYTES, Number(opts.maxBytes) || MAX_EXTERNAL_FILE_BYTES));
  const maxDepth = Math.max(0, Math.min(20, Number(opts.maxDepth) ?? 12));
  const nonRecursive = opts.nonRecursive === true;
  const visitedDirs = new Set();

  const walk = (dir, depth) => {
    const dirKey = canonicalPathKey(dir);
    if (visitedDirs.has(dirKey)) return;
    visitedDirs.add(dirKey);

    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      const name = entry.name;
      const lower = name.toLowerCase();
      const full = join(dir, name);

      let isDir = entry.isDirectory();
      let isFile = entry.isFile();
      if (entry.isSymbolicLink()) {
        try {
          const lst = statSync(full);
          isDir = lst.isDirectory();
          isFile = lst.isFile();
        } catch {
          continue;
        }
      }

      if (isDir) {
        if (nonRecursive || depth >= maxDepth) continue;
        if (EXCLUDED_DIR_SEGMENTS.has(lower)) continue;
        walk(full, depth + 1);
        continue;
      }

      if (!isFile) continue;
      if (!MD_EXT_RE.test(name)) continue;
      if (isSecretFilename(name)) continue;

      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (!st.isFile() || st.size > maxBytes) continue;

      result.totalMatched += 1;
      if (result.files.length >= maxFiles) {
        result.truncated = true;
        continue;
      }
      const rel = relative(rootAbs, full).replace(/\\/g, "/");
      result.files.push({
        relPath: rel,
        absPath: full,
        mtimeMs: Math.floor(st.mtimeMs),
        sizeBytes: st.size,
      });
    }
  };

  walk(rootAbs, 0);
  result.files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return result;
}

export function sourcesFilePath(homeDir) {
  return join(resolve(homeDir), "cortex", "sources.json");
}

/** Validate that an external path exists, is a directory, is safe, and cannot self-loop `cortex/`. */
export function validateExternalSourcePath(homeDir, rawPath) {
  if (typeof rawPath !== "string" || !rawPath.trim()) {
    throw new Error("请填写需要接入的本地文件夹路径。");
  }
  const trimmed = rawPath.trim();
  if (/[\0\r\n]/.test(trimmed)) {
    throw new Error("文件夹路径包含非法控制字符。");
  }
  const expanded = trimmed.startsWith("~/") || trimmed.startsWith("~\\")
    ? join(homedir(), trimmed.slice(2))
    : trimmed;
  const absPath = resolve(expanded);
  if (!existsSync(absPath)) {
    throw new Error(`找不到该文件夹：${absPath}`);
  }
  let st;
  try {
    st = statSync(absPath);
  } catch {
    throw new Error(`无法访问该文件夹：${absPath}`);
  }
  if (!st.isDirectory()) {
    throw new Error(`该路径不是文件夹，请选择一个目录：${absPath}`);
  }

  const realPath = normalizeRealPath(absPath);
  const baseLow = basename(realPath).toLowerCase();
  if (SENSITIVE_DIR_NAMES.has(baseLow)) {
    throw new Error(`不能接入敏感系统目录（${basename(realPath)}）。`);
  }

  const homeReal = normalizeRealPath(homeDir);
  const cortexReal = normalizeRealPath(join(resolve(homeDir), "cortex"));
  if (isSameOrInside(cortexReal, realPath) || isSameOrInside(realPath, cortexReal) || isSameOrInside(homeReal, realPath)) {
    throw new Error("不能将外骨骼自身记忆目录（或其包含目录）作为外部知识源接入，以免重复索引。");
  }

  return { absPath, realPath };
}

/** Load persisted external sources from `<homeDir>/cortex/sources.json`. */
export function loadSources(homeDir) {
  if (!homeDir || typeof homeDir !== "string") return [];
  const filePath = sourcesFilePath(homeDir);
  if (!existsSync(filePath)) return [];
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return [];
  }
  const rawList = Array.isArray(parsed?.sources) ? parsed.sources : (Array.isArray(parsed) ? parsed : []);
  const cortexReal = normalizeRealPath(join(resolve(homeDir), "cortex"));
  const homeReal = normalizeRealPath(homeDir);
  const seenIds = new Set();
  const seenPaths = new Set();
  const out = [];

  for (const item of rawList) {
    if (!item || typeof item !== "object") continue;
    const rawPath = typeof item.path === "string" ? item.path.trim() : "";
    if (!rawPath) continue;
    const absPath = resolve(rawPath);
    const pKey = canonicalPathKey(absPath);
    if (seenPaths.has(pKey)) continue;
    // Hard fence against manually tampered sources.json pointing into cortex/
    if (isSameOrInside(cortexReal, absPath) || isSameOrInside(absPath, cortexReal) || isSameOrInside(homeReal, absPath)) {
      continue;
    }
    const id = slugifySourceId(item.id, absPath, seenIds);
    seenIds.add(id);
    seenPaths.add(pKey);
    const kind = normalizeSourceKind(item.kind, absPath);
    out.push({
      id,
      label: typeof item.label === "string" && item.label.trim() ? item.label.trim().slice(0, 80) : basename(absPath),
      path: absPath,
      kind,
      enabled: item.enabled !== false,
      autoDiscovered: item.autoDiscovered === true,
      addedAt: typeof item.addedAt === "string" && item.addedAt.trim() ? item.addedAt.trim() : new Date().toISOString(),
    });
  }
  return out;
}

/** Atomically persist external source registry to `<homeDir>/cortex/sources.json`. */
export function saveSources(homeDir, sources) {
  const filePath = sourcesFilePath(homeDir);
  const payload = {
    schemaVersion: SOURCES_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    sources: Array.isArray(sources) ? sources : [],
  };
  atomicWriteJson(filePath, payload);
  return payload;
}

/** Summarize Exoskeleton's own `<homeDir>/cortex/*.md` files for unified overview & overlap checks. */
export function summarizeCortexOwnFiles(homeDir) {
  const cortexDir = join(resolve(homeDir), "cortex");
  const mdFiles = listFilesRecursive(cortexDir, (rel) => /\.md$/i.test(rel) && rel !== "00_INDEX.md");
  let canon = 0;
  let domains = 0;
  let playbooks = 0;
  let archive = 0;
  let other = 0;
  const files = [];

  for (const f of mdFiles) {
    let bucket = "other";
    if (f.relPath.startsWith("canon/")) { canon += 1; bucket = "canon"; }
    else if (f.relPath.startsWith("domains/")) { domains += 1; bucket = "domains"; }
    else if (f.relPath.startsWith("playbooks/")) { playbooks += 1; bucket = "playbooks"; }
    else if (f.relPath.startsWith("archive/")) { archive += 1; bucket = "archive"; }
    else { other += 1; }

    const stem = basename(f.relPath).replace(MD_EXT_RE, "");
    const title = readQuickMarkdownTitle(f.absPath, stem);
    files.push({
      path: `cortex/${f.relPath}`,
      relPath: f.relPath,
      bucket,
      stem,
      title,
      sizeBytes: f.sizeBytes,
      mtimeMs: f.mtimeMs,
    });
  }

  return {
    totalFiles: files.length,
    activeFiles: files.length - archive,
    canon,
    domains,
    playbooks,
    archive,
    other,
    files,
  };
}

function normalizeMatchToken(s) {
  return String(s || "")
    .toLowerCase()
    .replace(MD_EXT_RE, "")
    .replace(/^[0-9]{2,3}[_-]+/, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "")
    .trim();
}

/** Detect potential duplicate/manual-copy overlaps between an external source and cortex domains/playbooks. */
function detectPossibleOverlaps(sourceMeta, scannedFiles, cortexSummary) {
  const ownDocs = (cortexSummary?.files || []).filter((f) => f.bucket === "domains" || f.bucket === "playbooks");
  if (ownDocs.length === 0) return [];

  const ownTokens = ownDocs.map((d) => ({
    doc: d,
    stemTok: normalizeMatchToken(d.stem),
    titleTok: normalizeMatchToken(d.title),
  }));

  const matches = [];
  const seenCortexPaths = new Set();

  const pushMatch = (ownDoc, matchedName, reason) => {
    if (seenCortexPaths.has(ownDoc.path) || matches.length >= 5) return;
    seenCortexPaths.add(ownDoc.path);
    matches.push({
      cortexPath: ownDoc.path,
      cortexTitle: ownDoc.title,
      matchedName,
      note: reason,
    });
  };

  // 1. Source directory/label match against cortex domain/playbook stem or title
  const srcDirTok = normalizeMatchToken(basename(sourceMeta.path || ""));
  const srcLabelTok = normalizeMatchToken(sourceMeta.label || "");
  for (const own of ownTokens) {
    if (
      (srcDirTok.length >= 4 && (own.stemTok === srcDirTok || own.titleTok === srcDirTok)) ||
      (srcLabelTok.length >= 4 && (own.stemTok === srcLabelTok || own.titleTok === srcLabelTok))
    ) {
      pushMatch(
        own.doc,
        sourceMeta.label || basename(sourceMeta.path),
        `外骨骼记忆已有同名或对应文档（${own.doc.path}），接入此外部源后可按需清理重复副本。`,
      );
    }
  }

  // 2. Individual file stems / parent skill folder names / Markdown titles match
  const genericStems = new Set(["readme", "index", "skill", "changelog", "notes", "todo", "overview", "总览"]);
  for (let i = 0; i < Math.min(scannedFiles.length, 120); i += 1) {
    const f = scannedFiles[i];
    const rawStem = basename(f.relPath).replace(MD_EXT_RE, "");
    let fTok = normalizeMatchToken(rawStem);
    // For `<skillName>/SKILL.md`, use the skill folder name as the logical stem
    if (fTok === "skill" && f.relPath.includes("/")) {
      fTok = normalizeMatchToken(basename(dirname(f.relPath)));
    }
    const fTitle = i < 40 ? readQuickMarkdownTitle(f.absPath, "") : "";
    const fTitleTok = normalizeMatchToken(fTitle.replace(/[（(][^）)]{4,}[）)]/g, ""));

    for (const own of ownTokens) {
      const ownMainTitleTok = normalizeMatchToken(own.doc.title.replace(/[（(][^）)]{4,}[）)]/g, ""));
      const stemHit = fTok.length >= 4 && !genericStems.has(fTok) && own.stemTok.length >= 4 && own.stemTok === fTok;
      const titleHit =
        fTitleTok.length >= 8 &&
        ownMainTitleTok.length >= 8 &&
        (fTitleTok === ownMainTitleTok ||
          fTitleTok.includes(ownMainTitleTok) ||
          ownMainTitleTok.includes(fTitleTok));
      if (stemHit || titleHit) {
        pushMatch(
          own.doc,
          f.relPath,
          `文档「${f.relPath}」与外骨骼记忆「${own.doc.path}」内容主题高度重合，可能存在手动副本。`,
        );
      }
    }
    if (matches.length >= 5) break;
  }

  return matches;
}

function enrichSourceRecord(source, cortexSummary) {
  const exists = existsSync(source.path);
  const scan = exists ? scanExternalSourceFiles(source.path) : { files: [], totalMatched: 0, truncated: false };
  const sampleFiles = scan.files.slice(0, 5).map((f) => f.relPath);
  const possibleOverlap = exists ? detectPossibleOverlaps(source, scan.files, cortexSummary) : [];
  return {
    ...source,
    sourceId: source.id,
    name: source.label,
    origin: "external_source",
    exists,
    external: true,
    readOnly: true,
    virtualPrefix: `external/${source.id}/`,
    kindLabel: SOURCE_KIND_LABELS[source.kind] || SOURCE_KIND_LABELS.custom,
    kindShortLabel: SOURCE_KIND_SHORT_LABELS[source.kind] || SOURCE_KIND_SHORT_LABELS.custom,
    fileCount: scan.files.length,
    totalMatchedFiles: scan.totalMatched,
    truncated: scan.truncated,
    sampleFiles,
    possibleOverlap,
  };
}

/** List all mounted external sources enriched with live doc counts + Exoskeleton own memory summary. */
export function listMountedSourcesWithSummary(homeDir) {
  const cortexSummary = summarizeCortexOwnFiles(homeDir);
  const rawSources = loadSources(homeDir);
  const sources = rawSources.map((s) => enrichSourceRecord(s, cortexSummary));
  const enabledSources = sources.filter((s) => s.enabled !== false);
  const mounts = sources.map((s) => ({
    id: s.id,
    sourceId: s.id,
    name: s.label,
    label: s.label,
    origin: "external_source",
    path: s.path,
    kind: s.kind,
    kindLabel: s.kindLabel,
    kindShortLabel: s.kindShortLabel,
    enabled: s.enabled,
    external: true,
    readOnly: true,
    virtualPrefix: s.virtualPrefix,
    fileCount: s.fileCount,
    sampleFiles: s.sampleFiles,
    possibleOverlap: s.possibleOverlap,
    addedAt: s.addedAt,
  }));
  return {
    ok: true,
    count: sources.length,
    mounts,
    sources,
    cortexSummary,
    totals: {
      cortexFiles: cortexSummary.activeFiles,
      cortexTotalFiles: cortexSummary.totalFiles,
      mountedCount: sources.length,
      enabledMountedCount: enabledSources.length,
      mountedDocCount: enabledSources.reduce((sum, s) => sum + s.fileCount, 0),
    },
  };
}

/** Add (or idempotently re-enable) an external read-only knowledge source. */
export function addExternalSource(homeDir, opts = {}) {
  const { absPath } = validateExternalSourcePath(homeDir, opts.path);
  const sources = loadSources(homeDir);
  const key = canonicalPathKey(absPath);
  const existing = sources.find((s) => canonicalPathKey(s.path) === key);
  const cortexSummary = summarizeCortexOwnFiles(homeDir);

  if (existing) {
    let changed = false;
    if (opts.enabled !== false && !existing.enabled) {
      existing.enabled = true;
      changed = true;
    }
    if (typeof opts.label === "string" && opts.label.trim() && opts.label.trim() !== existing.label) {
      existing.label = opts.label.trim().slice(0, 80);
      changed = true;
    }
    if (typeof opts.kind === "string" && VALID_KINDS.has(opts.kind.trim().toLowerCase()) && opts.kind.trim().toLowerCase() !== existing.kind) {
      existing.kind = opts.kind.trim().toLowerCase();
      changed = true;
    }
    if (changed) saveSources(homeDir, sources);
    return {
      ok: true,
      alreadyExists: true,
      changed,
      source: enrichSourceRecord(existing, cortexSummary),
    };
  }

  const existingIds = new Set(sources.map((s) => s.id));
  const kind = normalizeSourceKind(opts.kind, absPath);
  const label = typeof opts.label === "string" && opts.label.trim()
    ? opts.label.trim().slice(0, 80)
    : inferFriendlyFolderLabel(absPath);
  const id = slugifySourceId(opts.id || basename(absPath) || label, absPath, existingIds);

  const next = {
    id,
    label,
    path: absPath,
    kind,
    enabled: opts.enabled !== false,
    autoDiscovered: opts.autoDiscovered === true,
    addedAt: new Date().toISOString(),
  };
  sources.push(next);
  saveSources(homeDir, sources);
  return {
    ok: true,
    alreadyExists: false,
    changed: true,
    source: enrichSourceRecord(next, cortexSummary),
  };
}

/** Enable or disable a mounted external source without removing it from registry. */
export function toggleExternalSource(homeDir, id, enabled) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) throw new Error("source id is required");
  const sources = loadSources(homeDir);
  const target = sources.find((s) => s.id === cleanId);
  if (!target) throw new Error(`External source not found: ${cleanId}`);
  const nextEnabled = enabled === undefined ? !target.enabled : Boolean(enabled);
  target.enabled = nextEnabled;
  saveSources(homeDir, sources);
  const cortexSummary = summarizeCortexOwnFiles(homeDir);
  return {
    ok: true,
    source: enrichSourceRecord(target, cortexSummary),
  };
}

/** Remove an external source from the search index registry (NEVER deletes original files on disk). */
export function removeExternalSource(homeDir, id) {
  const cleanId = typeof id === "string" ? id.trim() : "";
  if (!cleanId) throw new Error("source id is required");
  const sources = loadSources(homeDir);
  const idx = sources.findIndex((s) => s.id === cleanId);
  if (idx < 0) throw new Error(`External source not found: ${cleanId}`);
  const [removed] = sources.splice(idx, 1);
  saveSources(homeDir, sources);
  return {
    ok: true,
    removed,
    note: "已从搜索索引中移除该知识源，原文件夹与文档未被修改或删除。",
  };
}

/** Batch-mount discovered candidate sources safely. */
export function mountDiscoveredBatch(homeDir, items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error("items must be a non-empty array");
  }
  const added = [];
  const skipped = [];
  const failed = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || typeof item.path !== "string") continue;
    try {
      const res = addExternalSource(homeDir, {
        path: item.path,
        label: item.label,
        kind: item.kind,
        enabled: true,
        autoDiscovered: true,
      });
      if (res.alreadyExists && !res.changed) skipped.push(res.source);
      else added.push(res.source);
    } catch (err) {
      failed.push({
        path: item.path,
        label: item.label || basename(item.path),
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }
  const summary = listMountedSourcesWithSummary(homeDir);
  return {
    ok: true,
    addedCount: added.length,
    skippedCount: skipped.length,
    failedCount: failed.length,
    added,
    skipped,
    failed,
    sources: summary.sources,
    totals: summary.totals,
  };
}

/** List Markdown documents inside a mounted source for read-only browsing in UI / tools. */
export function listExternalSourceFiles(homeDir, sourceId) {
  const cleanId = typeof sourceId === "string" ? sourceId.trim() : "";
  if (!cleanId) throw new Error("source id is required");
  const sources = loadSources(homeDir);
  const source = sources.find((s) => s.id === cleanId);
  if (!source) throw new Error(`External source not found: ${cleanId}`);
  const scan = scanExternalSourceFiles(source.path);
  const files = scan.files.map((f) => {
    const stem = basename(f.relPath).replace(MD_EXT_RE, "");
    return {
      relPath: f.relPath,
      virtualPath: `external/${source.id}/${f.relPath}`,
      title: readQuickMarkdownTitle(f.absPath, stem),
      sizeBytes: f.sizeBytes,
      mtimeMs: f.mtimeMs,
    };
  });
  return {
    ok: true,
    source: {
      ...source,
      readOnly: true,
      kindLabel: SOURCE_KIND_LABELS[source.kind] || SOURCE_KIND_LABELS.custom,
      kindShortLabel: SOURCE_KIND_SHORT_LABELS[source.kind] || SOURCE_KIND_SHORT_LABELS.custom,
      fileCount: files.length,
    },
    files,
    truncated: scan.truncated,
  };
}

function inferFriendlyFolderLabel(dirPath) {
  const fallback = basename(dirPath) || dirPath;
  try {
    const entries = readdirSync(dirPath, { withFileTypes: true });
    const overview = entries.find((e) => e.isFile() && OVERVIEW_FILE_RE.test(e.name));
    if (overview) {
      let title = readQuickMarkdownTitle(join(dirPath, overview.name), "");
      title = title.replace(/[\s·•—\-：:]+(?:总览|目录|overview|index)$/i, "").trim();
      if (title.length > 34) {
        const stripped = title.replace(/\s*[（(][^）)]+[）)]\s*$/g, "").trim();
        if (stripped.length >= 8) title = stripped;
      }
      if (title && title.length >= 2) {
        return title.slice(0, 56);
      }
    }
  } catch { /* ignore */ }
  return fallback;
}

/** Extract local KB directory candidates referenced inside `SKILL.md` files (zero hardcoded paths). */
function extractKbDirsFromSkillMarkdown(rawText, userHome) {
  const found = new Set();
  const text = String(rawText || "");
  if (!text) return [];

  const pathPatterns = [
    // Windows absolute paths: C:\foo\bar or C:/foo/bar
    /[A-Za-z]:[\\/][^\s`"'<>|()*?,\];，。、；：！？（）【】《》「」『』]+/g,
    // Home-relative paths: ~/foo/bar
    /~[\\/][^\s`"'<>|()*?,\];，。、；：！？（）【】《》「」『』]+/g,
    // POSIX absolute paths: /Users/... or /home/... or /opt/...
    /(?:^|[\s`"'(\[])(\/(?:Users|home|opt|srv|mnt|Volumes)\/[^\s`"'<>|()*?,\];，。、；：！？（）【】《》「」『』]+)/gm,
  ];

  const pushPath = (rawToken) => {
    let clean = String(rawToken || "").trim().replace(/[.,;:'"`)\]}，。、；：！？（）【】《》「」『』]+$/g, "");
    if (!clean || clean.includes("...") || clean.includes("<") || clean.includes(">")) return;
    if (clean.startsWith("~/") || clean.startsWith("~\\")) {
      clean = join(userHome, clean.slice(2));
    }
    if (!isAbsolute(clean)) return;
    let abs = resolve(clean);
    if (!existsSync(abs)) return;
    let st;
    try { st = statSync(abs); } catch { return; }
    if (st.isFile()) {
      if (!MD_EXT_RE.test(abs)) return;
      abs = dirname(abs);
      try { st = statSync(abs); } catch { return; }
    }
    if (!st.isDirectory()) return;

    const base = basename(abs);
    const low = abs.replace(/\\/g, "/").toLowerCase();
    // Only pick directories that clearly look like a knowledge base (avoid random code repos/binaries)
    let looksLikeKb = KB_DIR_NAME_RE.test(base) || KB_LONG_NAME_RE.test(base) || /\/(?:knowledge|kb|vault|obsidian)(?:\/|$)/i.test(low);
    if (!looksLikeKb) {
      try {
        const entries = readdirSync(abs, { withFileTypes: true });
        looksLikeKb = entries.some((e) => e.isFile() && OVERVIEW_FILE_RE.test(e.name));
      } catch {
        looksLikeKb = false;
      }
    }
    if (looksLikeKb) found.add(abs);
  };

  for (const re of pathPatterns) {
    for (const m of text.matchAll(re)) {
      pushPath(m[1] || m[0]);
    }
  }
  return [...found];
}

/** Shallowly scan root directories (max depth 3) for standalone KB folders or Obsidian vaults. */
function shallowDiscoverKbDirs(searchRoots, maxDepth = 3) {
  const discovered = [];
  const visited = new Set();

  const walk = (dir, depth) => {
    if (!dir || !existsSync(dir)) return;
    const key = canonicalPathKey(dir);
    if (visited.has(key)) return;
    visited.add(key);

    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    const base = basename(dir);
    const hasOverviewMd = entries.some((e) => e.isFile() && OVERVIEW_FILE_RE.test(e.name));
    const hasObsidianDir = entries.some((e) => e.isDirectory() && e.name.toLowerCase() === ".obsidian");
    const nameLooksLikeKb = depth > 0 && (KB_DIR_NAME_RE.test(base) || KB_LONG_NAME_RE.test(base));

    if (depth > 0 && (nameLooksLikeKb || hasOverviewMd || hasObsidianDir)) {
      discovered.push({
        path: resolve(dir),
        label: inferFriendlyFolderLabel(dir),
        kind: "kb_dir",
        discoveredVia: hasObsidianDir ? "obsidian_vault" : "workspace_scan",
      });
      // Do not descend into sub-chapters of an already recognized KB root
      return;
    }

    if (depth >= maxDepth) return;
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const lower = entry.name.toLowerCase();
      if (EXCLUDED_DIR_SEGMENTS.has(lower) || lower.startsWith(".")) continue;
      walk(join(dir, entry.name), depth + 1);
    }
  };

  for (const root of searchRoots) {
    if (typeof root === "string" && root.trim() && existsSync(root.trim())) {
      walk(resolve(root.trim()), 0);
    }
  }
  return discovered;
}

/**
 * Generic whole-machine knowledge discovery (zero hardcoded usernames or personal repos).
 * Scans standard AI skill/knowledge/rule dirs, extracts KB dirs referenced in SKILL.md,
 * shallowly scans standard local roots, deduplicates by realpath, and checks overlaps with `cortex/`.
 */
export function discoverLocalKnowledgeSources({
  homeDir,
  userHome = homedir(),
  extraSearchRoots = [],
} = {}) {
  if (!homeDir || typeof homeDir !== "string") {
    throw new Error("discoverLocalKnowledgeSources requires homeDir");
  }
  const uHome = resolve(String(userHome || homedir()));
  const cortexReal = normalizeRealPath(join(resolve(homeDir), "cortex"));
  const homeReal = normalizeRealPath(homeDir);
  const cortexSummary = summarizeCortexOwnFiles(homeDir);
  const rawMounted = loadSources(homeDir);
  const mountedSources = rawMounted.map((s) => enrichSourceRecord(s, cortexSummary));
  const mountedByKey = new Map(mountedSources.map((s) => [canonicalPathKey(s.path), s]));

  const candidateMap = new Map();
  const skillMdFiles = [];

  const registerCandidate = (dirPath, { label, kind, discoveredVia = "standard_location" }) => {
    if (!dirPath || !existsSync(dirPath)) return null;
    let abs;
    try {
      abs = resolve(dirPath);
      if (!statSync(abs).isDirectory()) return null;
    } catch {
      return null;
    }
    const real = normalizeRealPath(abs);
    if (SENSITIVE_DIR_NAMES.has(basename(real).toLowerCase())) return null;
    if (isSameOrInside(cortexReal, real) || isSameOrInside(real, cortexReal) || isSameOrInside(homeReal, real)) {
      return null;
    }

    const key = canonicalPathKey(real);
    if (candidateMap.has(key)) return candidateMap.get(key);

    const scan = scanExternalSourceFiles(abs);
    if (scan.files.length === 0) return null;

    for (const f of scan.files) {
      if (basename(f.relPath).toLowerCase() === "skill.md") {
        skillMdFiles.push(f.absPath);
      }
    }

    const finalKind = normalizeSourceKind(kind, abs);
    const finalLabel = (typeof label === "string" && label.trim() ? label.trim() : inferFriendlyFolderLabel(abs)).slice(0, 80);
    const rec = {
      path: abs,
      realPath: real,
      label: finalLabel,
      kind: finalKind,
      kindLabel: SOURCE_KIND_LABELS[finalKind] || SOURCE_KIND_LABELS.custom,
      kindShortLabel: SOURCE_KIND_SHORT_LABELS[finalKind] || SOURCE_KIND_SHORT_LABELS.custom,
      discoveredVia,
      fileCount: scan.files.length,
      totalMatchedFiles: scan.totalMatched,
      truncated: scan.truncated,
      sampleFiles: scan.files.slice(0, 5).map((f) => f.relPath),
      possibleOverlap: detectPossibleOverlaps({ path: abs, label: finalLabel }, scan.files, cortexSummary),
      alreadyMounted: mountedByKey.has(key),
      mountedId: mountedByKey.get(key)?.id || null,
    };
    candidateMap.set(key, rec);
    return rec;
  };

  // Stage 1: Standard AI client skills / knowledge / rules locations (derived purely from userHome)
  const standardTargets = [
    { path: join(uHome, ".gemini", "config", "skills"), label: "Antigravity 全局技能", kind: "skills_dir" },
    { path: join(uHome, ".gemini", "antigravity", "knowledge"), label: "Antigravity 知识库", kind: "kb_dir" },
    { path: join(uHome, ".codex", "skills"), label: "Codex 技能", kind: "skills_dir" },
    { path: join(uHome, ".codex", "rules"), label: "Codex 规则", kind: "rules_dir" },
    { path: join(uHome, ".claude", "skills"), label: "Claude 技能", kind: "skills_dir" },
    { path: join(uHome, ".claude", "commands"), label: "Claude 命令与规则", kind: "rules_dir" },
    { path: join(uHome, ".cursor", "rules"), label: "Cursor 规则", kind: "rules_dir" },
  ];
  for (const t of standardTargets) {
    registerCandidate(t.path, { label: t.label, kind: t.kind, discoveredVia: "standard_location" });
  }

  // Stage 1b: Installed Antigravity plugins' skills & rules (`~/.gemini/config/plugins/*/skills`)
  const pluginsRoot = join(uHome, ".gemini", "config", "plugins");
  if (existsSync(pluginsRoot)) {
    try {
      const pluginDirs = readdirSync(pluginsRoot, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !d.name.startsWith("."))
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const pd of pluginDirs) {
        registerCandidate(join(pluginsRoot, pd.name, "skills"), {
          label: `${pd.name} 插件技能`,
          kind: "skills_dir",
          discoveredVia: "plugin_skills",
        });
        registerCandidate(join(pluginsRoot, pd.name, "rules"), {
          label: `${pd.name} 插件规则`,
          kind: "rules_dir",
          discoveredVia: "plugin_rules",
        });
      }
    } catch { /* ignore unreadable plugins dir */ }
  }

  // Also include SKILL.md files inside already-mounted skills directories so KB refs stay discoverable
  for (const ms of mountedSources) {
    if (ms.kind === "skills_dir" && ms.exists) {
      const s = scanExternalSourceFiles(ms.path);
      for (const f of s.files) {
        if (basename(f.relPath).toLowerCase() === "skill.md") skillMdFiles.push(f.absPath);
      }
    }
  }

  // Stage 2: Smart KB root extraction from discovered SKILL.md files
  const uniqueSkillFiles = [...new Set(skillMdFiles)];
  for (const sf of uniqueSkillFiles) {
    let raw = "";
    try { raw = readFileSync(sf, "utf8"); } catch { continue; }
    for (const refDir of extractKbDirsFromSkillMarkdown(raw, uHome)) {
      registerCandidate(refDir, {
        label: inferFriendlyFolderLabel(refDir),
        kind: "kb_dir",
        discoveredVia: "skill_reference",
      });
    }
  }

  // Stage 3: Shallow scan of standard local scratch/workspace roots (max depth 3)
  const searchRoots = [
    join(uHome, ".gemini", "antigravity", "scratch"),
    ...(Array.isArray(extraSearchRoots) ? extraSearchRoots : []),
  ];
  const shallowHits = shallowDiscoverKbDirs(searchRoots, 3);
  for (const hit of shallowHits) {
    registerCandidate(hit.path, {
      label: hit.label,
      kind: hit.kind,
      discoveredVia: hit.discoveredVia,
    });
  }

  // Stage 4: Filter out already-mounted entries & nested children covered by an already-mounted/discovered parent
  const allDiscovered = [...candidateMap.values()];
  const candidates = [];
  for (const cand of allDiscovered) {
    if (cand.alreadyMounted) continue;
    const coveredByMounted = mountedSources.find((m) => m.enabled && isSameOrInside(m.path, cand.realPath));
    if (coveredByMounted) continue;
    const coveredByParentCandidate = allDiscovered.find(
      (other) => other !== cand && !other.alreadyMounted && isSameOrInside(other.realPath, cand.realPath),
    );
    if (coveredByParentCandidate) continue;
    candidates.push({
      label: cand.label,
      path: cand.path,
      kind: cand.kind,
      kindLabel: cand.kindLabel,
      kindShortLabel: cand.kindShortLabel,
      discoveredVia: cand.discoveredVia,
      fileCount: cand.fileCount,
      totalMatchedFiles: cand.totalMatchedFiles,
      truncated: cand.truncated,
      sampleFiles: cand.sampleFiles,
      possibleOverlap: [...cand.possibleOverlap],
    });
  }

  // Disambiguate duplicate candidate labels & flag mirror directories with identical sample files
  const byLabel = new Map();
  for (const c of candidates) {
    const arr = byLabel.get(c.label) || [];
    arr.push(c);
    byLabel.set(c.label, arr);
  }
  for (const [dupLabel, group] of byLabel.entries()) {
    if (group.length < 2) continue;
    const first = group[0];
    const firstSig = `${first.fileCount}:${first.sampleFiles.join("|")}`;
    for (let i = 0; i < group.length; i += 1) {
      const item = group[i];
      const suffix = basename(item.path);
      item.label = `${dupLabel}（${suffix}）`;
      if (i > 0 && `${item.fileCount}:${item.sampleFiles.join("|")}` === firstSig) {
        item.possibleOverlap.push({
          cortexPath: first.path,
          cortexTitle: first.label,
          matchedName: suffix,
          note: `与另一候选目录「${basename(first.path)}」包含相同文档，建议按需只接入主目录以免搜索重复。`,
        });
      }
    }
  }

  const kindOrder = { kb_dir: 0, skills_dir: 1, rules_dir: 2, custom: 3 };
  candidates.sort((a, b) => {
    const ko = (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
    if (ko !== 0) return ko;
    return b.fileCount - a.fileCount || a.label.localeCompare(b.label);
  });

  const enabledMounted = mountedSources.filter((s) => s.enabled !== false);
  return {
    ok: true,
    scannedAt: new Date().toISOString(),
    cortexSummary,
    mountedSources,
    candidates,
    totals: {
      cortexFiles: cortexSummary.activeFiles,
      cortexTotalFiles: cortexSummary.totalFiles,
      mountedCount: mountedSources.length,
      enabledMountedCount: enabledMounted.length,
      mountedDocCount: enabledMounted.reduce((sum, s) => sum + s.fileCount, 0),
      candidateCount: candidates.length,
      candidateDocCount: candidates.reduce((sum, c) => sum + c.fileCount, 0),
    },
  };
}
