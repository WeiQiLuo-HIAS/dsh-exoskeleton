/**
 * Workspace pool resolution, multi-workspace payload projections, enhanced kernel
 * WebServer handlers, and cross-workspace question resolution (`daemon/server-workspace-helpers.mjs`).
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { createWebServerHandlers } from "../loader/web-handlers.js";
import {
  isPluginInstallDir,
  normalizeWorkspaceKey,
  resolveMainWorkspace,
} from "../loader/workspace-pool.js";
import { mobileWorkspaceState } from "./mobile-workspace-read.mjs";
import { readTicketDetail } from "./ticket-detail.mjs";
import { executeEnhancedWbPlan } from "./plan-shortcuts.mjs";
import {
  filterHumanVisibleWorkspaces,
  pickPreferredActiveWorkspace,
  readProjectAliases,
  resolveHumanProjectName,
} from "./workspace-display.mjs";
import {
  API_PREFIX,
  BOOT_SHELL_HASH,
  LOADER_DIR,
  PKG_ROOT,
  createStandaloneHostBridge,
  headerValue,
  isSameFsPath,
  sendJson,
} from "./server-helpers.mjs";

const PREVIEW_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const PREVIEW_MARKDOWN_EXTS = new Set([".md", ".markdown", ".txt"]);
const PREVIEW_TABLE_EXTS = new Set([".csv", ".tsv", ".json"]);
const MAX_GALLERY_PREVIEW_ITEMS = 40;
const NATURAL_SORT = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

function normalizeSlashPath(dir) {
  if (typeof dir !== "string") return "";
  const trimmed = dir.trim();
  if (!trimmed) return "";
  let slash = trimmed.replace(/\\/g, "/").replace(/\/+/g, "/");
  if (slash.length > 1 && !/^[A-Za-z]:\/$/.test(slash)) {
    slash = slash.replace(/\/+$/, "");
  }
  return slash;
}

/**
 * Unified internal/plugin workspace exclusion predicate shared across daemon boot,
 * workspace routes, runtime persistence, and recent preview discovery.
 *
 * Strictly excludes:
 *  - `/.gemini/config/plugins/**` (e.g. exoskeleton-shell, workbench-ui)
 *  - `/shells/antigravity/sidecars/**` & `/shells/antigravity`
 *  - `/plugins/exoskeleton-shell/**` & `isPluginInstallDir(dir)`
 *  - `/.gemini/antigravity/brain/**` (including `/.gemini/antigravity/brain/<uuid>/scratch`)
 *  - `/.exoskeleton/(tape|cortex|cache|extensions|workbench-v2|worktrees)/**`
 *
 * Deliberately preserves legitimate user project directories such as
 * `/.gemini/antigravity/scratch/<project>` and isolated unit-test temp workspaces.
 */
export function isInternalExcludedWorkspaceDir(dir) {
  if (typeof dir !== "string" || !dir.trim()) return true;
  const raw = dir.trim();
  const norm = normalizeSlashPath(raw);
  const lower = norm.toLowerCase();

  if (/(?:^|\/)\.gemini\/config\/plugins(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)shells\/antigravity\/sidecars(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)shells\/antigravity(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)plugins\/exoskeleton-shell(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)sidecars\/workbench-ui(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)resources\/core(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)apps\/desktop\/(?:\.staged|dist)(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)win-unpacked(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)\.gemini\/antigravity\/brain(?:\/|$)/i.test(lower)) return true;
  if (/(?:^|\/)\.exoskeleton\/(?:tape|cortex|cache|extensions|workbench-v2|worktrees)(?:\/|$)/i.test(lower)) return true;
  if (isPluginInstallDir(raw)) return true;
  return false;
}

function isPlaceholderDefaultWorkspace(dir, exoHome = "") {
  const lower = normalizeSlashPath(dir).toLowerCase();
  if (!lower) return false;
  if (/(?:^|\/)\.exoskeleton\/default-workspace$/i.test(lower)) return true;
  if (typeof exoHome === "string" && exoHome.trim()) {
    const target = normalizeSlashPath(join(resolve(exoHome.trim()), "default-workspace")).toLowerCase();
    if (lower === target) return true;
  }
  return false;
}

function scoreExistingRealWorkspace(dir) {
  let score = 0;
  let mtimeMs = 0;
  try {
    const st = statSync(dir);
    if (!st.isDirectory()) return null;
    mtimeMs = st.mtimeMs || 0;
    const versionsPath = join(dir, ".workbench", "preview", "versions.json");
    if (existsSync(versionsPath)) {
      score += 30;
      try { mtimeMs = Math.max(mtimeMs, statSync(versionsPath).mtimeMs || 0); } catch {}
    }
    const bpPath = join(dir, ".workbench", "blueprint.json");
    if (existsSync(bpPath)) {
      score += 20;
      try { mtimeMs = Math.max(mtimeMs, statSync(bpPath).mtimeMs || 0); } catch {}
    }
    if (existsSync(join(dir, ".git"))) score += 10;
  } catch {
    return null;
  }
  return { dir, score, mtimeMs };
}

/**
 * Resolve a safe initial workspace on daemon boot. If the requested/default directory
 * falls inside an excluded internal plugin/cache directory, fall back to the most recently
 * active known real project directory, or mark `placeholderOnly: true` so the UI project
 * rail stays clean instead of surfacing `workbench-ui`.
 */
export function resolveSafeInitialWorkspaceDir(rawDir, opts = {}) {
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? resolve(opts.exoHome.trim()) : "";
  const candidateResolved = typeof rawDir === "string" && rawDir.trim() ? resolve(rawDir.trim()) : "";
  if (candidateResolved && !isInternalExcludedWorkspaceDir(candidateResolved)) {
    return {
      workspaceDir: candidateResolved,
      excludedInput: false,
      placeholderOnly: false,
    };
  }

  const candidatePool = [];
  const pushCandidate = (d) => {
    if (typeof d !== "string" || !d.trim()) return;
    const abs = resolveMainWorkspace(d.trim());
    if (!abs || isInternalExcludedWorkspaceDir(abs) || isPlaceholderDefaultWorkspace(abs, exoHome)) return;
    candidatePool.push(abs);
  };

  if (Array.isArray(opts.candidateDirs)) {
    for (const d of opts.candidateDirs) pushCandidate(d);
  }
  if (typeof opts.userCfgWorkspaceDir === "string") {
    pushCandidate(opts.userCfgWorkspaceDir);
  }
  if (typeof opts.runtimeFilePath === "string" && opts.runtimeFilePath.trim() && existsSync(opts.runtimeFilePath)) {
    try {
      const rt = JSON.parse(readFileSync(opts.runtimeFilePath, "utf8"));
      if (typeof rt?.activeWorkspaceDir === "string") pushCandidate(rt.activeWorkspaceDir);
      if (Array.isArray(rt?.workspaces)) {
        for (const w of rt.workspaces) pushCandidate(typeof w === "string" ? w : w?.workspaceDir);
      }
    } catch { /* ignore malformed runtime.json */ }
  }
  if (exoHome) {
    try {
      const aliases = readProjectAliases(exoHome);
      for (const key of Object.keys(aliases)) pushCandidate(key);
    } catch { /* ignore */ }
  }

  const seen = new Set();
  const scored = [];
  for (const dir of candidatePool) {
    const key = normalizeWorkspaceKey(dir);
    if (seen.has(key)) continue;
    seen.add(key);
    const info = scoreExistingRealWorkspace(dir);
    if (info) scored.push(info);
  }
  scored.sort((a, b) => (b.mtimeMs - a.mtimeMs) || (b.score - a.score));
  if (scored.length > 0) {
    return {
      workspaceDir: scored[0].dir,
      excludedInput: true,
      placeholderOnly: false,
    };
  }

  const safeFallbackDir = exoHome ? resolve(join(exoHome, "default-workspace")) : resolve(join(PKG_ROOT, ".workbench-empty"));
  mkdirSync(safeFallbackDir, { recursive: true });
  return {
    workspaceDir: safeFallbackDir,
    excludedInput: true,
    placeholderOnly: true,
  };
}

export function makeWorkspaceError(message, status = 400, reason = "invalid_workspace") {
  const err = new Error(message);
  err.status = status;
  err.reason = reason;
  return err;
}

export function validateExplicitWorkspacePath(rawWs) {
  const targetWs = resolveMainWorkspace(rawWs);
  let isDir = false;
  try {
    isDir = Boolean(targetWs) && existsSync(targetWs) && statSync(targetWs).isDirectory();
  } catch {
    isDir = false;
  }
  if (!isDir) {
    throw makeWorkspaceError(`工作区目录不存在或不是有效目录：${rawWs}`, 400, "invalid_workspace");
  }
  if (isPluginInstallDir(targetWs)) {
    throw makeWorkspaceError(`禁止将外骨骼插件安装目录作为业务工作区：${targetWs}`, 400, "plugin_install_dir_forbidden");
  }
  if (isInternalExcludedWorkspaceDir(targetWs)) {
    throw makeWorkspaceError(`禁止将内部插件或缓存目录作为业务工作区：${targetWs}`, 400, "internal_workspace_excluded");
  }
  return targetWs;
}

function isContainedPath(rootDir, candidatePath) {
  const root = resolve(rootDir);
  const full = resolve(candidatePath);
  const normRoot = process.platform === "win32" ? root.toLowerCase() : root;
  const normFull = process.platform === "win32" ? full.toLowerCase() : full;
  if (normFull === normRoot) return true;
  const prefix = normRoot.endsWith(sep) ? normRoot : `${normRoot}${sep}`;
  return normFull.startsWith(prefix);
}

function isSensitivePreviewRel(relPosix) {
  const low = String(relPosix || "").toLowerCase();
  if (!low || low === ".." || low.startsWith("../")) return true;
  if (low === ".git" || low.startsWith(".git/") || low === ".env" || /(^|\/)\.env($|\.)/.test(low)) return true;
  if (low === ".workbench") return true;
  if (
    low.startsWith(".workbench/")
    && !low.startsWith(".workbench/preview/")
    && !low.startsWith(".workbench/previews/")
    && !low.startsWith(".workbench/sandbox/")
  ) {
    return true;
  }
  return false;
}

function resolveSafePreviewItems(workspaceDir, version) {
  if (!workspaceDir || !version || typeof version !== "object") return [];
  let realWs;
  try {
    realWs = realpathSync(workspaceDir);
  } catch {
    return [];
  }
  const verifyFile = (rawPath) => {
    const clean = typeof rawPath === "string" ? rawPath.trim() : "";
    if (!clean || /^https?:\/\//i.test(clean) || clean.includes("\0")) return null;
    const abs = isAbsolute(clean) ? resolve(clean) : resolve(workspaceDir, clean);
    if (!isContainedPath(workspaceDir, abs) || !existsSync(abs)) return null;
    let realAbs;
    try {
      realAbs = realpathSync(abs);
      if (!statSync(realAbs).isFile()) return null;
    } catch {
      return null;
    }
    if (!isContainedPath(realWs, realAbs)) return null;
    const rel = relative(realWs, realAbs).replaceAll("\\", "/");
    if (isSensitivePreviewRel(rel)) return null;
    return { abs: realAbs, rel };
  };

  if (Array.isArray(version.items) && version.items.length > 0) {
    const out = [];
    for (const rawItem of version.items) {
      if (out.length >= MAX_GALLERY_PREVIEW_ITEMS) break;
      const p = typeof rawItem === "string" ? rawItem : (typeof rawItem?.path === "string" ? rawItem.path : "");
      const checked = verifyFile(p);
      if (!checked) continue;
      const label = typeof rawItem === "object" && typeof rawItem?.label === "string" && rawItem.label.trim()
        ? rawItem.label.trim()
        : basename(checked.rel);
      out.push({ index: out.length, path: checked.rel, label });
    }
    if (out.length > 0) return out;
  }

  const rawFile = typeof version.filePath === "string" ? version.filePath.trim() : "";
  if (!rawFile || /^https?:\/\//i.test(rawFile) || rawFile.includes("\0")) return [];
  const entryAbs = isAbsolute(rawFile) ? resolve(rawFile) : resolve(workspaceDir, rawFile);
  if (!isContainedPath(workspaceDir, entryAbs) || !existsSync(entryAbs)) return [];
  try {
    const realEntry = realpathSync(entryAbs);
    if (!isContainedPath(realWs, realEntry)) return [];
    const st = statSync(realEntry);
    if (st.isDirectory()) {
      const names = readdirSync(realEntry)
        .filter((n) => PREVIEW_IMAGE_EXTS.has(extname(n).toLowerCase()))
        .sort(NATURAL_SORT)
        .slice(0, MAX_GALLERY_PREVIEW_ITEMS);
      const out = [];
      for (const name of names) {
        const checked = verifyFile(join(realEntry, name));
        if (checked) out.push({ index: out.length, path: checked.rel, label: name });
      }
      return out;
    }
    if (st.isFile() && PREVIEW_IMAGE_EXTS.has(extname(realEntry).toLowerCase())) {
      const checked = verifyFile(realEntry);
      if (checked) return [{ index: 0, path: checked.rel, label: basename(checked.rel) }];
    }
  } catch { /* ignore */ }
  return [];
}

function inferPreviewKindFromVersion(workspaceDir, version) {
  if (version?.kind && ["web", "images", "markdown", "table"].includes(String(version.kind))) {
    return String(version.kind);
  }
  if (Array.isArray(version?.items) && version.items.some((it) => PREVIEW_IMAGE_EXTS.has(extname(String(it?.path || it || "")).toLowerCase()))) {
    return "images";
  }
  const fp = typeof version?.filePath === "string" ? version.filePath.trim() : "";
  if (!fp || /^https?:\/\//i.test(fp)) return "web";
  const ext = extname(fp).toLowerCase();
  if (PREVIEW_IMAGE_EXTS.has(ext)) return "images";
  if (PREVIEW_MARKDOWN_EXTS.has(ext)) return "markdown";
  if (PREVIEW_TABLE_EXTS.has(ext)) return "table";
  if (workspaceDir) {
    const abs = isAbsolute(fp) ? resolve(fp) : resolve(workspaceDir, fp);
    if (isContainedPath(workspaceDir, abs) && existsSync(abs)) {
      try {
        if (statSync(abs).isDirectory() && readdirSync(abs).some((n) => PREVIEW_IMAGE_EXTS.has(extname(n).toLowerCase()))) {
          return "images";
        }
      } catch { /* ignore */ }
    }
  }
  return "web";
}

function loadWorkspacePreviewManifest(workspaceDir, kernelState = null) {
  const filePath = join(workspaceDir, ".workbench", "preview", "versions.json");
  let diskData = null;
  let fallbackIso = "";
  if (existsSync(filePath)) {
    try {
      const st = statSync(filePath);
      if (st.isFile()) {
        fallbackIso = new Date(st.mtimeMs || Date.now()).toISOString();
        const parsed = JSON.parse(readFileSync(filePath, "utf8").replace(/^\uFEFF/, ""));
        if (parsed && typeof parsed === "object") diskData = parsed;
      }
    } catch { /* ignore malformed versions.json */ }
  }
  const src = diskData || (kernelState?.previews && typeof kernelState.previews === "object" ? kernelState.previews : null);
  if (!src) return null;
  const versions = Array.isArray(src.versions) ? src.versions.filter((v) => v && typeof v === "object" && v.versionId) : [];
  return {
    versions,
    currentVersionId: typeof src.currentVersionId === "string" ? src.currentVersionId : "",
    approvedVersionId: typeof src.approvedVersionId === "string" ? src.approvedVersionId : "",
    fallbackIso,
  };
}

function escapeHtmlAttr(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function safeInlineJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

const IMAGE_GALLERY_CSP =
  "default-src 'none'; img-src 'self' data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";

/**
 * Render a zero-dependency professional image / NMR-spectrum gallery viewer HTML page:
 *  - Fit-to-viewport by default (never overflows at 1:1 2267px)
 *  - Smooth cursor-centered wheel zoom (25%-800%), drag-to-pan, double-click Fit/100%/200%
 *  - Keyboard navigation (Left/Right, +/-, 0 reset, 1 1:1, 2 compare)
 *  - Single / side-by-side synchronized compare view & original download
 *  - Bottom HD thumbnail strip for multi-image sets + expandable feedback bar via postMessage
 */
export function renderImageGalleryHtml({
  versionId,
  label,
  workspaceDir = "",
  items = [],
  theme = "",
  initialIndex = 0,
}) {
  const safeVersionId = String(versionId || "");
  const safeLabel = String(label || safeVersionId || "图集预览");
  const safeItems = Array.isArray(items)
    ? items.map((it, idx) => {
        const qs = new URLSearchParams();
        if (workspaceDir) qs.set("workspaceDir", workspaceDir);
        if (safeVersionId) qs.set("versionId", safeVersionId);
        qs.set("raw", "1");
        qs.set("itemIndex", String(idx));
        const rawUrl = `${API_PREFIX}/preview?${qs.toString()}`;
        const itemLabel = String(it?.label || basename(String(it?.path || "")) || `图 ${idx + 1}`);
        return {
          index: idx,
          label: itemLabel,
          rawUrl,
          downloadName: itemLabel,
        };
      })
    : [];
  const startIdx = Math.max(0, Math.min(Math.max(0, safeItems.length - 1), Math.floor(Number(initialIndex) || 0)));
  const initTheme = theme === "light" ? "light" : (theme === "dark" ? "dark" : "auto");
  const bootstrapJson = safeInlineJson({
    versionId: safeVersionId,
    label: safeLabel,
    workspaceDir,
    items: safeItems,
    initialIndex: startIdx,
    theme: initTheme,
  });

  return `<!doctype html>
<html lang="zh-CN" data-theme="${escapeHtmlAttr(initTheme)}">
<head>
<meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${escapeHtmlAttr(safeLabel)} · 图集预览</title>
<style>
:root{
  --bg:#0d1015;
  --stage-bg:#11151d;
  --grid-dot:rgba(255,255,255,.06);
  --surface:rgba(20,24,33,.82);
  --surface-strong:rgba(24,29,40,.94);
  --border:rgba(255,255,255,.11);
  --fg:#eef2f7;
  --muted:#9aa5b5;
  --accent:#2dd4bf;
  --accent-bg:rgba(45,212,191,.16);
  --shadow:0 10px 30px rgba(0,0,0,.38);
}
html[data-theme="light"]{
  --bg:#f4f5f7;
  --stage-bg:#eceff3;
  --grid-dot:rgba(15,23,42,.08);
  --surface:rgba(255,255,255,.86);
  --surface-strong:rgba(255,255,255,.96);
  --border:rgba(15,23,42,.12);
  --fg:#141923;
  --muted:#5c6676;
  --accent:#1f6f5b;
  --accent-bg:rgba(31,111,91,.12);
  --shadow:0 8px 24px rgba(15,23,42,.12);
}
*{box-sizing:border-box}
html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--fg);font-family:"Segoe UI","Microsoft YaHei UI",system-ui,-apple-system,sans-serif;-webkit-font-smoothing:antialiased;user-select:none}
.app{position:relative;width:100%;height:100%;display:flex;flex-direction:column;overflow:hidden}
.topbar{
  position:absolute;top:12px;left:12px;right:12px;z-index:20;
  display:flex;align-items:center;justify-content:space-between;gap:10px;
  padding:7px 12px;border-radius:12px;
  background:var(--surface);border:1px solid var(--border);
  backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);
  box-shadow:var(--shadow);
}
.tb-left{display:flex;align-items:center;gap:8px;min-width:0;flex:1}
.badge-idx{font-size:12px;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--accent-bg);color:var(--accent);white-space:nowrap;font-variant-numeric:tabular-nums}
.title-wrap{min-width:0;display:flex;flex-direction:column;gap:1px}
.item-title{font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ver-sub{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tb-center,.tb-right{display:flex;align-items:center;gap:4px;flex-shrink:0}
.btn{
  appearance:none;border:1px solid transparent;background:transparent;color:var(--fg);
  font:inherit;font-size:12px;font-weight:500;line-height:1;
  padding:6px 9px;border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;gap:5px;
  text-decoration:none;transition:background .14s ease,border-color .14s ease,color .14s ease;white-space:nowrap;
}
.btn:hover{background:rgba(127,127,127,.14);border-color:var(--border)}
.btn:active{transform:translateY(.5px)}
.btn.active{background:var(--accent-bg);color:var(--accent);border-color:rgba(45,212,191,.35)}
.btn.icon{padding:6px 8px;font-size:14px;font-weight:600}
.zoom-readout{min-width:48px;text-align:center;font-size:12px;font-variant-numeric:tabular-nums;color:var(--fg);font-weight:600}
.sep{width:1px;height:16px;background:var(--border);margin:0 3px}
.stage{
  flex:1;position:relative;width:100%;height:100%;overflow:hidden;
  background-color:var(--stage-bg);
  background-image:radial-gradient(var(--grid-dot) 1px,transparent 1px);
  background-size:20px 20px;
  display:flex;
}
.pane{
  position:relative;flex:1;min-width:0;height:100%;overflow:hidden;
  cursor:grab;touch-action:none;
}
.pane.dragging{cursor:grabbing}
.pane + .pane{border-left:1px solid var(--border)}
.pane.hidden{display:none}
.pane-img{
  position:absolute;top:50%;left:50%;
  transform-origin:center center;
  max-width:none;max-height:none;
  pointer-events:none;will-change:transform;
  box-shadow:0 8px 36px rgba(0,0,0,.35);
  border-radius:3px;background:#fff;
}
.pane-tag{
  position:absolute;top:64px;left:14px;z-index:10;
  display:none;align-items:center;gap:6px;
  padding:4px 9px;border-radius:8px;font-size:11px;font-weight:600;
  background:var(--surface);border:1px solid var(--border);color:var(--fg);
  backdrop-filter:blur(10px);
}
.compare-on .pane-tag{display:inline-flex}
.compare-select{
  background:var(--surface-strong);color:var(--fg);border:1px solid var(--border);
  border-radius:6px;padding:2px 6px;font:inherit;font-size:11px;max-width:210px;
}
.nav-arrow{
  position:absolute;top:50%;transform:translateY(-50%);z-index:12;
  width:38px;height:52px;border-radius:10px;border:1px solid var(--border);
  background:var(--surface);color:var(--fg);font-size:20px;cursor:pointer;
  display:flex;align-items:center;justify-content:center;
  backdrop-filter:blur(10px);opacity:.78;transition:opacity .15s,background .15s;
}
.nav-arrow:hover{opacity:1;background:var(--surface-strong)}
.nav-arrow.prev{left:14px}
.nav-arrow.next{right:14px}
.nav-arrow.hidden{display:none}
.loading-pill{
  position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);z-index:8;
  padding:8px 14px;border-radius:999px;font-size:12px;color:var(--muted);
  background:var(--surface);border:1px solid var(--border);pointer-events:none;
}
.loading-pill.hidden{display:none}
.bottom-dock{
  position:absolute;left:12px;right:12px;bottom:12px;z-index:20;
  display:flex;flex-direction:column;align-items:center;gap:8px;pointer-events:none;
}
.feedback-wrap{
  pointer-events:auto;width:min(760px,100%);
  display:flex;flex-direction:column;align-items:center;gap:6px;
}
.feedback-toggle{
  background:var(--surface);border:1px solid var(--border);color:var(--fg);
  border-radius:999px;padding:6px 14px;font:inherit;font-size:12px;font-weight:500;
  cursor:pointer;box-shadow:var(--shadow);backdrop-filter:blur(12px);
}
.feedback-toggle:hover{border-color:var(--accent);color:var(--accent)}
.feedback-panel{
  width:100%;display:none;align-items:center;gap:8px;
  padding:8px 10px;border-radius:12px;
  background:var(--surface-strong);border:1px solid var(--border);
  box-shadow:var(--shadow);backdrop-filter:blur(14px);
}
.feedback-panel.open{display:flex}
.feedback-input{
  flex:1;min-width:0;border:1px solid var(--border);background:transparent;color:var(--fg);
  border-radius:8px;padding:7px 10px;font:inherit;font-size:13px;outline:none;user-select:text;
}
.feedback-input:focus{border-color:var(--accent)}
.feedback-send{
  border:none;background:var(--accent);color:#081214;font:inherit;font-size:12px;font-weight:600;
  padding:8px 14px;border-radius:8px;cursor:pointer;white-space:nowrap;
}
html[data-theme="light"] .feedback-send{color:#fff}
.feedback-send:disabled{opacity:.45;cursor:default}
.thumbs{
  pointer-events:auto;max-width:100%;display:flex;align-items:center;gap:8px;
  padding:6px 8px;border-radius:12px;overflow-x:auto;scrollbar-width:thin;
  background:var(--surface);border:1px solid var(--border);
  backdrop-filter:blur(14px);box-shadow:var(--shadow);
}
.thumbs.hidden{display:none}
.thumb{
  position:relative;flex:0 0 auto;width:86px;padding:3px;border-radius:8px;
  border:2px solid transparent;background:rgba(127,127,127,.1);cursor:pointer;
  display:flex;flex-direction:column;gap:3px;align-items:center;color:var(--muted);
  transition:border-color .14s,transform .14s,color .14s;
}
.thumb:hover{border-color:rgba(127,127,127,.45);color:var(--fg)}
.thumb.active{border-color:var(--accent);color:var(--fg);background:var(--accent-bg)}
.thumb img{width:76px;height:48px;object-fit:cover;border-radius:5px;background:#fff;display:block}
.thumb-lbl{width:100%;font-size:10px;line-height:1.2;text-align:center;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.thumb-num{position:absolute;top:5px;left:5px;font-size:10px;font-weight:700;padding:1px 5px;border-radius:999px;background:rgba(0,0,0,.66);color:#fff}
.toast{
  position:absolute;top:64px;left:50%;transform:translateX(-50%);z-index:30;
  padding:7px 14px;border-radius:999px;font-size:12px;font-weight:500;
  background:var(--surface-strong);border:1px solid var(--accent);color:var(--fg);
  box-shadow:var(--shadow);opacity:0;pointer-events:none;transition:opacity .18s;
}
.toast.show{opacity:1}
@media (max-width:720px){
  .topbar{flex-wrap:wrap;gap:6px;padding:6px 8px}
  .ver-sub{display:none}
}
</style>
</head>
<body>
<div class="app" id="appRoot">
  <header class="topbar" role="toolbar" aria-label="图集控制栏">
    <div class="tb-left">
      <span class="badge-idx" id="idxBadge">1 / 1</span>
      <div class="title-wrap">
        <div class="item-title" id="itemTitle">${escapeHtmlAttr(safeItems[startIdx]?.label || safeLabel)}</div>
        <div class="ver-sub" id="verSub">${escapeHtmlAttr(safeLabel)}</div>
      </div>
    </div>
    <div class="tb-center">
      <button type="button" class="btn icon" id="zoomOutBtn" title="缩小 (-)">&minus;</button>
      <span class="zoom-readout" id="zoomReadout">适应</span>
      <button type="button" class="btn icon" id="zoomInBtn" title="放大 (+)">+</button>
      <span class="sep"></span>
      <button type="button" class="btn active" id="fitBtn" title="适应窗口 (0)">适应</button>
      <button type="button" class="btn" id="oneToOneBtn" title="原始尺寸 100% (1)">1:1</button>
    </div>
    <div class="tb-right">
      <button type="button" class="btn" id="compareBtn" title="单图 / 双图左右并排同步缩放对比 (2)">双图对比</button>
      <button type="button" class="btn" id="bgToggleBtn" title="切换浅色 / 深色画布背景">画布色</button>
      <a class="btn" id="downloadBtn" href="${escapeHtmlAttr(safeItems[startIdx]?.rawUrl || "#")}" download="${escapeHtmlAttr(safeItems[startIdx]?.downloadName || "image.png")}" title="下载原图">原图下载</a>
    </div>
  </header>

  <main class="stage" id="stage">
    <button type="button" class="nav-arrow prev hidden" id="prevBtn" title="上一张 (←)" aria-label="上一张">&#8249;</button>
    <button type="button" class="nav-arrow next hidden" id="nextBtn" title="下一张 (→)" aria-label="下一张">&#8250;</button>
    <div class="pane" id="panePrimary">
      <div class="pane-tag" id="primaryTag">主图</div>
      <div class="loading-pill" id="loadingPrimary">正在加载高清图像…</div>
      <img class="pane-img" id="imgPrimary" alt=""/>
    </div>
    <div class="pane hidden" id="paneCompare">
      <div class="pane-tag">
        <span>对比</span>
        <select class="compare-select" id="compareSelect" aria-label="选择右侧对比图"></select>
      </div>
      <div class="loading-pill hidden" id="loadingCompare">正在加载对比图…</div>
      <img class="pane-img" id="imgCompare" alt=""/>
    </div>
  </main>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>

  <footer class="bottom-dock">
    <div class="feedback-wrap">
      <button type="button" class="feedback-toggle" id="feedbackToggle">对当前图提修改意见</button>
      <form class="feedback-panel" id="feedbackForm">
        <input type="text" class="feedback-input" id="feedbackInput" placeholder="输入针对当前图的修改意见（回车或点击发送给当前会话）…" maxlength="2000"/>
        <button type="submit" class="feedback-send" id="feedbackSend">发送意见</button>
        <button type="button" class="btn" id="feedbackClose" title="收起 (Esc)">收起</button>
      </form>
    </div>
    <div class="thumbs hidden" id="thumbBar" role="listbox" aria-label="图集缩略图"></div>
  </footer>
</div>
<script>
(() => {
  const DATA = ${bootstrapJson};
  const MIN_SCALE = 0.25;
  const MAX_SCALE = 8.0;
  const items = Array.isArray(DATA.items) ? DATA.items : [];
  const state = {
    index: Math.max(0, Math.min(Math.max(0, items.length - 1), Number(DATA.initialIndex) || 0)),
    compareIndex: items.length > 1 ? ((Number(DATA.initialIndex) || 0) + 1) % items.length : 0,
    compareMode: false,
    mode: "fit", // "fit" | "manual"
    scale: 1,
    fitScale: 1,
    panX: 0,
    panY: 0,
    natW: 0,
    natH: 0,
  };

  const $ = (id) => document.getElementById(id);
  const root = $("appRoot");
  const stage = $("stage");
  const panePrimary = $("panePrimary");
  const paneCompare = $("paneCompare");
  const imgPrimary = $("imgPrimary");
  const imgCompare = $("imgCompare");
  const loadingPrimary = $("loadingPrimary");
  const loadingCompare = $("loadingCompare");
  const idxBadge = $("idxBadge");
  const itemTitle = $("itemTitle");
  const primaryTag = $("primaryTag");
  const zoomReadout = $("zoomReadout");
  const fitBtn = $("fitBtn");
  const oneToOneBtn = $("oneToOneBtn");
  const compareBtn = $("compareBtn");
  const compareSelect = $("compareSelect");
  const downloadBtn = $("downloadBtn");
  const prevBtn = $("prevBtn");
  const nextBtn = $("nextBtn");
  const thumbBar = $("thumbBar");
  const feedbackToggle = $("feedbackToggle");
  const feedbackForm = $("feedbackForm");
  const feedbackInput = $("feedbackInput");
  const feedbackClose = $("feedbackClose");
  const toastEl = $("toast");

  // Resolve initial theme cleanly
  const htmlEl = document.documentElement;
  if (DATA.theme === "auto") {
    const prefersLight = window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches;
    htmlEl.setAttribute("data-theme", prefersLight ? "light" : "dark");
  }

  let toastTimer = null;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2200);
  }

  function clampScale(s) {
    return Math.max(MIN_SCALE, Math.min(MAX_SCALE, s));
  }

  function computeFitScale(imgEl, paneEl) {
    const nw = imgEl.naturalWidth || 0;
    const nh = imgEl.naturalHeight || 0;
    if (!nw || !nh) return 1;
    const rect = paneEl.getBoundingClientRect();
    const padTop = 72;
    const padBottom = items.length > 1 ? 132 : 76;
    const padX = 48;
    const availW = Math.max(120, rect.width - padX);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    const rawFit = Math.min(availW / nw, availH / nh);
    return clampScale(Math.min(rawFit, 1.0));
  }

  function applyTransform() {
    const tf = "translate(-50%, -50%) translate3d(" + state.panX.toFixed(1) + "px, " + state.panY.toFixed(1) + "px, 0) scale(" + state.scale.toFixed(4) + ")";
    imgPrimary.style.transform = tf;
    if (state.compareMode) {
      imgCompare.style.transform = tf;
    }
    const pct = Math.round(state.scale * 100);
    zoomReadout.textContent = pct + "%";
    fitBtn.classList.toggle("active", state.mode === "fit");
    oneToOneBtn.classList.toggle("active", state.mode === "manual" && Math.abs(state.scale - 1) < 0.015);
  }

  function resetToFit() {
    state.fitScale = computeFitScale(imgPrimary, panePrimary);
    state.scale = state.fitScale;
    state.panX = 0;
    state.panY = items.length > 1 ? -22 : -4;
    state.mode = "fit";
    applyTransform();
  }

  function zoomAt(nextScale, clientX, clientY, paneEl) {
    const clamped = clampScale(nextScale);
    if (Math.abs(clamped - state.scale) < 0.0005) return;
    const targetPane = paneEl || panePrimary;
    const rect = targetPane.getBoundingClientRect();
    const cx = typeof clientX === "number" ? clientX - (rect.left + rect.width / 2) : 0;
    const cy = typeof clientY === "number" ? clientY - (rect.top + rect.height / 2) : 0;
    const ratio = clamped / state.scale;
    state.panX = cx - (cx - state.panX) * ratio;
    state.panY = cy - (cy - state.panY) * ratio;
    state.scale = clamped;
    state.mode = "manual";
    applyTransform();
  }

  function setScaleCentered(nextScale) {
    const clamped = clampScale(nextScale);
    state.scale = clamped;
    state.panX = 0;
    state.panY = items.length > 1 ? -22 : -4;
    state.mode = "manual";
    applyTransform();
  }

  function preloadNeighbors(idx) {
    for (const d of [-1, 1]) {
      const ni = idx + d;
      if (ni >= 0 && ni < items.length) {
        const pre = new Image();
        pre.src = items[ni].rawUrl;
      }
    }
  }

  function updateHeaderAndThumbs() {
    const cur = items[state.index];
    if (!cur) return;
    idxBadge.textContent = (state.index + 1) + " / " + items.length;
    itemTitle.textContent = cur.label;
    itemTitle.title = cur.label;
    primaryTag.textContent = "左图 · #" + (state.index + 1) + " " + cur.label;
    downloadBtn.href = cur.rawUrl;
    downloadBtn.download = cur.downloadName || cur.label || "image.png";

    const multi = items.length > 1;
    prevBtn.classList.toggle("hidden", !multi);
    nextBtn.classList.toggle("hidden", !multi);
    thumbBar.classList.toggle("hidden", !multi);
    compareBtn.style.display = multi ? "inline-flex" : "none";

    const thumbs = thumbBar.querySelectorAll(".thumb");
    thumbs.forEach((el, i) => {
      const active = i === state.index;
      el.classList.toggle("active", active);
      el.setAttribute("aria-selected", active ? "true" : "false");
      if (active) el.scrollIntoView({ block: "nearest", inline: "center", behavior: "smooth" });
    });
  }

  function loadPrimary(idx, preserveZoom) {
    if (!items.length) return;
    const bounded = ((idx % items.length) + items.length) % items.length;
    state.index = bounded;
    if (state.compareMode && items.length > 1 && state.compareIndex === bounded) {
      state.compareIndex = (bounded + 1) % items.length;
      compareSelect.value = String(state.compareIndex);
      loadCompare(state.compareIndex);
    }
    const cur = items[bounded];
    loadingPrimary.classList.remove("hidden");
    updateHeaderAndThumbs();
    imgPrimary.onload = () => {
      loadingPrimary.classList.add("hidden");
      state.natW = imgPrimary.naturalWidth;
      state.natH = imgPrimary.naturalHeight;
      if (!preserveZoom || state.mode === "fit") resetToFit();
      else applyTransform();
      preloadNeighbors(bounded);
    };
    imgPrimary.onerror = () => {
      loadingPrimary.textContent = "图片加载失败，请检查文件状态";
    };
    imgPrimary.src = cur.rawUrl;
    imgPrimary.alt = cur.label;
  }

  function loadCompare(idx) {
    if (!items.length) return;
    const bounded = ((idx % items.length) + items.length) % items.length;
    state.compareIndex = bounded;
    const cur = items[bounded];
    loadingCompare.classList.remove("hidden");
    imgCompare.onload = () => {
      loadingCompare.classList.add("hidden");
      applyTransform();
    };
    imgCompare.onerror = () => {
      loadingCompare.textContent = "对比图加载失败";
    };
    imgCompare.src = cur.rawUrl;
    imgCompare.alt = cur.label;
  }

  function toggleCompareMode(force) {
    if (items.length < 2) return;
    const next = typeof force === "boolean" ? force : !state.compareMode;
    state.compareMode = next;
    root.classList.toggle("compare-on", next);
    paneCompare.classList.toggle("hidden", !next);
    compareBtn.classList.toggle("active", next);
    compareBtn.textContent = next ? "退出对比" : "双图对比";
    if (next) {
      if (state.compareIndex === state.index) {
        state.compareIndex = (state.index + 1) % items.length;
      }
      compareSelect.value = String(state.compareIndex);
      loadCompare(state.compareIndex);
    }
    requestAnimationFrame(() => resetToFit());
  }

  // Build thumbnails & compare options
  if (items.length > 1) {
    items.forEach((it, i) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "thumb";
      btn.setAttribute("role", "option");
      btn.title = it.label;
      btn.innerHTML =
        '<span class="thumb-num">' + (i + 1) + '</span>' +
        '<img loading="lazy" alt="" src="' + it.rawUrl.replace(/"/g, "&quot;") + '"/>' +
        '<span class="thumb-lbl"></span>';
      btn.querySelector(".thumb-lbl").textContent = it.label;
      btn.addEventListener("click", () => loadPrimary(i, false));
      thumbBar.appendChild(btn);

      const opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = "#" + (i + 1) + " " + it.label;
      compareSelect.appendChild(opt);
    });
  }

  // Interactive pan & cursor-centered wheel zoom on both panes (synchronized!)
  function wirePaneInteractions(paneEl) {
    paneEl.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = Math.exp(-e.deltaY * 0.0016);
      zoomAt(state.scale * factor, e.clientX, e.clientY, paneEl);
    }, { passive: false });

    let dragging = false;
    let startX = 0;
    let startY = 0;
    let originPanX = 0;
    let originPanY = 0;

    paneEl.addEventListener("pointerdown", (e) => {
      if (e.button !== 0) return;
      if (e.target && e.target.closest && e.target.closest("select,button,input")) return;
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      originPanX = state.panX;
      originPanY = state.panY;
      paneEl.classList.add("dragging");
      try { paneEl.setPointerCapture(e.pointerId); } catch {}
    });

    paneEl.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      state.panX = originPanX + (e.clientX - startX);
      state.panY = originPanY + (e.clientY - startY);
      state.mode = "manual";
      applyTransform();
    });

    const endDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      paneEl.classList.remove("dragging");
      try { paneEl.releasePointerCapture(e.pointerId); } catch {}
    };
    paneEl.addEventListener("pointerup", endDrag);
    paneEl.addEventListener("pointercancel", endDrag);

    paneEl.addEventListener("dblclick", (e) => {
      if (e.target && e.target.closest && e.target.closest("select,button,input")) return;
      e.preventDefault();
      if (state.mode === "fit") {
        zoomAt(1.0, e.clientX, e.clientY, paneEl);
      } else if (state.scale < 1.85) {
        zoomAt(2.0, e.clientX, e.clientY, paneEl);
      } else {
        resetToFit();
      }
    });
  }

  wirePaneInteractions(panePrimary);
  wirePaneInteractions(paneCompare);

  $("zoomInBtn").addEventListener("click", () => zoomAt(state.scale * 1.25, null, null, panePrimary));
  $("zoomOutBtn").addEventListener("click", () => zoomAt(state.scale / 1.25, null, null, panePrimary));
  fitBtn.addEventListener("click", () => resetToFit());
  oneToOneBtn.addEventListener("click", () => setScaleCentered(1.0));
  compareBtn.addEventListener("click", () => toggleCompareMode());
  compareSelect.addEventListener("change", () => loadCompare(Number(compareSelect.value) || 0));
  prevBtn.addEventListener("click", () => loadPrimary(state.index - 1, false));
  nextBtn.addEventListener("click", () => loadPrimary(state.index + 1, false));
  $("bgToggleBtn").addEventListener("click", () => {
    const next = htmlEl.getAttribute("data-theme") === "light" ? "dark" : "light";
    htmlEl.setAttribute("data-theme", next);
  });

  // Expandable feedback bar -> parent workbench postMessage
  function setFeedbackOpen(open) {
    feedbackForm.classList.toggle("open", open);
    feedbackToggle.style.display = open ? "none" : "inline-flex";
    if (open) setTimeout(() => feedbackInput.focus(), 20);
  }
  feedbackToggle.addEventListener("click", () => setFeedbackOpen(true));
  feedbackClose.addEventListener("click", () => setFeedbackOpen(false));
  feedbackForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const text = feedbackInput.value.trim();
    if (!text) return;
    const cur = items[state.index] || { label: DATA.label, index: state.index };
    const payload = {
      type: "exo:preview-feedback",
      versionId: DATA.versionId,
      itemLabel: cur.label,
      itemIndex: state.index,
      text,
    };
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(payload, "*");
      } else {
        window.postMessage(payload, "*");
      }
    } catch {}
    feedbackInput.value = "";
    setFeedbackOpen(false);
    showToast("已将修改意见发送给当前项目会话");
  });

  // Keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    const tag = (e.target && e.target.tagName || "").toUpperCase();
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      if (e.key === "Escape") {
        setFeedbackOpen(false);
        e.target.blur();
      }
      return;
    }
    if (e.key === "ArrowLeft" && items.length > 1) {
      e.preventDefault();
      loadPrimary(state.index - 1, false);
    } else if (e.key === "ArrowRight" && items.length > 1) {
      e.preventDefault();
      loadPrimary(state.index + 1, false);
    } else if (e.key === "+" || e.key === "=") {
      e.preventDefault();
      zoomAt(state.scale * 1.2, null, null, panePrimary);
    } else if (e.key === "-" || e.key === "_") {
      e.preventDefault();
      zoomAt(state.scale / 1.2, null, null, panePrimary);
    } else if (e.key === "0") {
      e.preventDefault();
      resetToFit();
    } else if (e.key === "1") {
      e.preventDefault();
      setScaleCentered(1.0);
    } else if (e.key === "2" && items.length > 1) {
      e.preventDefault();
      toggleCompareMode();
    }
  });

  window.addEventListener("resize", () => {
    if (state.mode === "fit") resetToFit();
  });

  if (items.length > 0) {
    loadPrimary(state.index, false);
  } else {
    loadingPrimary.textContent = "当前版本暂无可展示图片";
  }
})();
</script>
</body>
</html>`;
}

function parsePreviewTailVersion(pathname, versions) {
  const idx = pathname.indexOf("/preview");
  if (idx < 0) return {};
  const tail = pathname.slice(idx + "/preview".length);
  if (!tail || tail === "/") return {};
  const segments = tail.slice(1).split("/").filter(Boolean);
  if (segments.length === 0) return {};
  const decoded = [];
  for (const seg of segments) {
    try {
      const val = decodeURIComponent(seg);
      if (val.includes("\0") || val.includes("\\") || val.split("/").includes("..")) {
        return { traversal: true };
      }
      decoded.push(val);
    } catch {
      return { malformed: true };
    }
  }
  if (versions.some((v) => v.versionId === decoded[0])) {
    return {
      pathVersionId: decoded[0],
      ...(decoded.length > 1 ? { pathAsset: decoded.slice(1).join("/") } : {}),
    };
  }
  return { pathAsset: decoded.join("/") };
}

function shouldReturnRawImageForRequest(req, url) {
  const sp = url?.searchParams;
  if (!sp) return false;
  if (sp.get("raw") === "1" || sp.get("raw") === "true") return true;
  if (sp.get("meta") === "1") return true;
  if (sp.has("item") || sp.has("itemIndex") || sp.has("asset") || sp.has("file")) return true;
  if (sp.get("view") === "gallery" || sp.get("gallery") === "1") return false;
  const fetchDest = headerValue(req, "sec-fetch-dest").toLowerCase();
  if (fetchDest === "image") return true;
  const accept = headerValue(req, "accept").toLowerCase();
  if (accept && accept.includes("image/") && !accept.includes("text/html")) return true;
  return false;
}

/**
 * Scan all registered real project workspaces' `.workbench/preview/versions.json`
 * and return a globally sorted recent preview index (descending by `registeredAt`).
 */
export function collectRecentPreviews({
  pool,
  exoHome = "",
  activeWorkspaceDir = "",
  limit = 15,
} = {}) {
  const maxItems = Math.max(1, Math.min(50, Math.floor(Number(limit) || 15)));
  const rawDirs = [];
  const pushDir = (d) => {
    if (typeof d !== "string" || !d.trim()) return;
    const abs = resolveMainWorkspace(d.trim());
    if (!abs || isInternalExcludedWorkspaceDir(abs)) return;
    rawDirs.push(abs);
  };

  for (const d of pool?.listWorkspaces?.() ?? []) pushDir(d);
  if (exoHome) {
    try {
      const aliases = readProjectAliases(exoHome);
      for (const k of Object.keys(aliases)) pushDir(k);
    } catch { /* ignore */ }
  }

  const deduped = [];
  const seenWs = new Set();
  for (const d of rawDirs) {
    const key = normalizeWorkspaceKey(d);
    if (seenWs.has(key)) continue;
    seenWs.add(key);
    try {
      if (existsSync(d) && statSync(d).isDirectory()) deduped.push(d);
    } catch { /* ignore */ }
  }

  const visibleDirs = filterHumanVisibleWorkspaces(deduped, { exoHome });
  const scanDirs = visibleDirs.length > 0 ? visibleDirs : deduped.filter((d) => !isPlaceholderDefaultWorkspace(d, exoHome));

  const records = [];
  for (const wsDir of scanDirs) {
    let kernelState = null;
    try {
      const key = normalizeWorkspaceKey(wsDir);
      const poolList = pool?.listWorkspaces?.() ?? [];
      if (poolList.some((p) => normalizeWorkspaceKey(p) === key)) {
        kernelState = pool.resolveEntry({ workspaceDir: wsDir })?.loader?.getKernel?.()?.getState?.() ?? null;
      }
    } catch { /* ignore */ }

    const manifest = loadWorkspacePreviewManifest(wsDir, kernelState);
    if (!manifest || manifest.versions.length === 0) continue;

    const projectName = resolveHumanProjectName(wsDir, { exoHome, blueprint: kernelState?.blueprint });
    const latestId = manifest.currentVersionId || manifest.approvedVersionId || manifest.versions.at(-1)?.versionId || "";
    const isActiveWs = Boolean(activeWorkspaceDir && isSameFsPath(wsDir, activeWorkspaceDir));

    for (const v of manifest.versions) {
      const versionId = String(v.versionId || "").trim();
      if (!versionId) continue;
      const kind = inferPreviewKindFromVersion(wsDir, v);
      let itemCount = 1;
      if (kind === "images") {
        const items = resolveSafePreviewItems(wsDir, v);
        itemCount = items.length;
      } else if (Array.isArray(v.items) && v.items.length > 0) {
        itemCount = v.items.length;
      }
      const registeredAt = String(v.registeredAt || v.createdAt || v.updatedAt || manifest.fallbackIso || "");
      const sortTs = Date.parse(registeredAt) || 0;
      const label = String(v.label || v.title || versionId).trim() || versionId;
      const qs = new URLSearchParams({ workspaceDir: wsDir, versionId });
      records.push({
        workspaceDir: wsDir,
        projectName,
        versionId,
        label,
        kind,
        itemCount,
        registeredAt,
        isCurrent: versionId === latestId,
        isActiveWorkspace: isActiveWs,
        previewUrl: `${API_PREFIX}/preview?${qs.toString()}`,
        _sortTs: sortTs,
      });
    }
  }

  records.sort((a, b) => (b._sortTs - a._sortTs) || (Number(b.isActiveWorkspace) - Number(a.isActiveWorkspace)) || a.versionId.localeCompare(b.versionId));
  return records.slice(0, maxItems).map(({ _sortTs, ...item }) => item);
}

export function createWorkspaceHelpers(ctx) {
  const {
    exoHome,
    initialWorkspaceDir,
    initialPlaceholderOnly = false,
    configPath,
    getPool,
    getSurface,
    getHotOrgans,
    getWorkflowLoopOrgan,
    projectAccess,
    buildBootOpts,
    resolveApiBase,
    syncRuntimeFiles,
    daemonEventListeners,
    getLastSessionId,
    setLastSessionId,
  } = ctx;

  function resolveWorkspaceEntrySync(hint = {}) {
    const pool = getPool();
    const normalizedHint = typeof hint === "string"
      ? { workspaceDir: hint }
      : (hint && typeof hint === "object" ? hint : {});
    const rawWs = typeof normalizedHint.workspaceDir === "string" ? normalizedHint.workspaceDir.trim() : "";
    const rawSid = typeof normalizedHint.sessionId === "string" ? normalizedHint.sessionId.trim() : "";

    if (rawWs) {
      const targetWs = validateExplicitWorkspacePath(rawWs);
      if (rawSid && pool?.hasSessionBinding?.(rawSid)) {
        const boundWs = pool.workspaceForSession(rawSid);
        if (boundWs && normalizeWorkspaceKey(boundWs) !== normalizeWorkspaceKey(targetWs)) {
          throw makeWorkspaceError(
            `工作区冲突：sessionId(${rawSid}) 已绑定 ${boundWs}，与显式传入的 workspaceDir(${targetWs}) 不一致，拒绝静默回退`,
            409,
            "workspace_session_conflict",
          );
        }
      }
      return pool.resolveEntry({ workspaceDir: targetWs });
    }
    if (rawSid && pool?.hasSessionBinding?.(rawSid)) {
      return pool.resolveEntry({ sessionId: rawSid });
    }
    return pool.resolveEntry({});
  }

  async function resolveWorkspaceEntry(hint = {}) {
    try {
      const entry = resolveWorkspaceEntrySync(hint);
      if (entry?.startPromise) await entry.startPromise;
      const kernel = entry?.loader?.getKernel?.() ?? null;
      return { ok: true, entry, kernel, workspaceDir: entry.workspaceDir };
    } catch (err) {
      return {
        ok: false,
        status: typeof err?.status === "number" ? err.status : 400,
        reason: typeof err?.reason === "string" && err.reason ? err.reason : "invalid_workspace",
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  function mobileWorkspaceRows(view) {
    const pool = getPool();
    const rows = [];
    const primary = pool?.primary?.workspaceDir || initialWorkspaceDir;
    for (const dir of pool?.listWorkspaces?.() ?? [initialWorkspaceDir]) {
      try {
        const entry = pool.resolveEntry({ workspaceDir: dir });
        const workspaceDir = entry?.workspaceDir || dir;
        const state = mobileWorkspaceState(entry?.loader?.getKernel?.(), workspaceDir, view);
        if (state) {
          rows.push({
            workspaceDir,
            state,
            primary: normalizeWorkspaceKey(workspaceDir) === normalizeWorkspaceKey(primary),
          });
        }
      } catch { /* An unavailable project does not hide other projects' questions. */ }
    }
    return rows;
  }

  function buildWorkspacesPayload(snapshotRows) {
    const pool = getPool();
    const rawPoolDirs = (pool?.listWorkspaces?.() ?? [initialWorkspaceDir]).filter((d) => !isInternalExcludedWorkspaceDir(d));
    const hasRealNonPlaceholder = rawPoolDirs.some((d) => !isPlaceholderDefaultWorkspace(d, exoHome));
    const filteredPoolDirs = initialPlaceholderOnly && !hasRealNonPlaceholder
      ? []
      : rawPoolDirs;
    const visibleDirs = filterHumanVisibleWorkspaces(filteredPoolDirs, { exoHome });
    const rawActiveDir = pool?.getActiveWorkspaceDir?.() || initialWorkspaceDir;
    const safeRawActive = isInternalExcludedWorkspaceDir(rawActiveDir)
      || (initialPlaceholderOnly && !hasRealNonPlaceholder && isPlaceholderDefaultWorkspace(rawActiveDir, exoHome))
      ? ""
      : rawActiveDir;
    const activeDir = visibleDirs.length > 0
      ? (pickPreferredActiveWorkspace(visibleDirs, safeRawActive, { exoHome }) || visibleDirs[0])
      : safeRawActive;
    const rawPrimaryDir = pool?.primary?.workspaceDir || initialWorkspaceDir;
    const primaryDir = isInternalExcludedWorkspaceDir(rawPrimaryDir)
      || (initialPlaceholderOnly && !hasRealNonPlaceholder && isPlaceholderDefaultWorkspace(rawPrimaryDir, exoHome))
      ? activeDir
      : rawPrimaryDir;
    const fromRows = Array.isArray(snapshotRows)
      ? new Map(snapshotRows.map((r) => [normalizeWorkspaceKey(r.workspaceDir), r.state]))
      : null;
    const items = visibleDirs.map((dir) => {
      const snap = fromRows
        ? fromRows.get(normalizeWorkspaceKey(dir))
        : pool.resolveEntry({ workspaceDir: dir })?.loader?.getKernel?.()?.getState?.() ?? null;
      const nodes = Array.isArray(snap?.blueprint?.nodes) ? snap.blueprint.nodes : [];
      const previews = Array.isArray(snap?.previews?.versions) ? snap.previews.versions : [];
      const cols = snap?.tickets?.columns && typeof snap.tickets.columns === "object" ? snap.tickets.columns : {};
      let ticketCount = 0;
      for (const list of Object.values(cols)) {
        if (Array.isArray(list)) ticketCount += list.length;
      }
      const displayName = resolveHumanProjectName(dir, { exoHome, blueprint: snap?.blueprint });
      return {
        workspaceDir: dir,
        name: displayName,
        projectName: displayName,
        isActive: isSameFsPath(dir, activeDir),
        isPrimary: isSameFsPath(dir, primaryDir),
        isGitRepo: existsSync(join(dir, ".git")),
        blueprintNodeCount: nodes.length,
        previewCount: previews.length,
        ticketCount,
      };
    });
    return {
      ok: true,
      activeWorkspaceDir: activeDir,
      primaryWorkspaceDir: primaryDir,
      workspaces: items,
    };
  }

  async function invokeKernelToolWithShortcuts(kernel, workspaceDir, name, args, callCtx = {}) {
    if (name === "wb_plan") {
      return executeEnhancedWbPlan({ kernel, workspaceDir, args, callCtx, surface: getSurface() });
    }
    return kernel.handleTool(name, args, callCtx);
  }

  function createEnhancedWebServerHandlers() {
    const baseHandlers = createWebServerHandlers({
      pool: {
        get primary() { return getPool().primary; },
        resolveEntry: (h) => resolveWorkspaceEntrySync(h),
        resolveEntryForUrl: (u) => resolveWorkspaceEntrySync({
          workspaceDir: u?.searchParams?.get?.("workspaceDir")?.trim() || undefined,
          sessionId: u?.searchParams?.get?.("sessionId")?.trim() || undefined,
        }),
        getActiveWorkspaceDir: () => getPool().getActiveWorkspaceDir(),
        setActiveWorkspaceDir: (d) => getPool().setActiveWorkspaceDir(validateExplicitWorkspacePath(d)),
        ensureWorkspace: (d) => getPool().ensureWorkspace(d),
        bindSessionWorkspace: (s, d) => getPool().bindSessionWorkspace(s, d),
        listWorkspaces: () => getPool().listWorkspaces(),
        reloadAll: (fn) => getPool().reloadAll(fn),
        setActiveClients: (c) => getPool().setActiveClients(c),
        subscribeAllEvents: (l) => getPool().subscribeAllEvents(l),
        emitAll: (event, payload) => getPool().emitAll(event, payload),
      },
      config: {},
      configPath,
      pkgRoot: PKG_ROOT,
      loaderDir: LOADER_DIR,
      bootShellHash: BOOT_SHELL_HASH,
      buildBootOpts,
      resolveApiBase,
      syncRuntimeEndpoint: syncRuntimeFiles,
      resolveSessionRuntime: () => null,
      hostBridge: createStandaloneHostBridge(),
      llmAdapterHandles: new Map(),
      getLastHostSessionId: getLastSessionId,
      setLastHostSessionId: setLastSessionId,
      hostCtx: null,
    });

    return {
      ...baseHandlers,
      invokeTool: async (body, req, url) => {
        const name = typeof body?.name === "string" && body.name.trim()
          ? body.name.trim()
          : (typeof body?.tool === "string" ? body.tool.trim() : "");
        if (name !== "wb_plan") {
          return baseHandlers.invokeTool(body, req, url);
        }
        const wsDir = typeof body.workspaceDir === "string" ? body.workspaceDir : url?.searchParams?.get("workspaceDir") || undefined;
        const sid = typeof body.sessionId === "string" ? body.sessionId : url?.searchParams?.get("sessionId") || undefined;
        const target = resolveWorkspaceEntrySync({ workspaceDir: wsDir, sessionId: sid });
        if (target?.startPromise) await target.startPromise;
        const k = target.loader.getKernel?.();
        const rawArgs = body.args && typeof body.args === "object" && !Array.isArray(body.args)
          ? body.args
          : (body.payload && typeof body.payload === "object" && !Array.isArray(body.payload) ? body.payload : {});
        const actor = typeof body.actor === "string" ? body.actor : "external";
        const boundRole = sid && typeof k?.resolveRoleForSession === "function" ? k.resolveRoleForSession(sid) : undefined;
        let role;
        let roleId;
        if (boundRole) {
          role = boundRole.category;
          roleId = boundRole.id;
        } else if (body.role !== undefined || body.roleId !== undefined) {
          role = typeof body.role === "string" ? body.role.trim() : "";
          roleId = typeof body.roleId === "string" && body.roleId.trim() ? body.roleId.trim() : undefined;
        } else {
          role = "coordinator";
        }
        return {
          ok: true,
          workspaceDir: target.workspaceDir,
          data: await executeEnhancedWbPlan({
            kernel: k,
            workspaceDir: target.workspaceDir,
            args: rawArgs,
            callCtx: { actor, role, ...(roleId ? { roleId } : {}), ...(sid ? { sessionId: sid } : {}) },
            surface: getSurface(),
          }),
        };
      },
      getState: async (req, url) => {
        const state = await baseHandlers.getState(req, url);
        const access = projectAccess();
        if (!access || !state?.previews) return state;
        return { ...state, previews: { ...state.previews, projectAccess: access } };
      },
      listParts: async (req, url) => {
        const baseList = await baseHandlers.listParts(req, url);
        const list = Array.isArray(baseList) ? baseList.slice() : [];
        const existingIds = new Set(list.map((p) => p?.id).filter(Boolean));
        for (const organ of getHotOrgans().values()) {
          if (organ?.meta?.id && !existingIds.has(organ.meta.id)) {
            list.push({ ...organ.meta });
          }
        }
        return list;
      },
      extraRoutes: () => {
        const baseRoutes = typeof baseHandlers.extraRoutes === "function" ? baseHandlers.extraRoutes() : [];
        return baseRoutes.map((route) => {
          if (route?.suffix === "/ticket") return {
            ...route,
            handler: async (call) => {
              const { req, res, url } = call;
              const sp = url.searchParams;
              // The kernel still owns the flat workspaceDir/sessionId response
              // used by project-team and cursors. Never fall back after a miss.
              if (!sp.has("workspace")) return route.handler(call);
              if (req.method !== "GET") {
                res.setHeader("allow", "GET");
                return sendJson(res, 405, { ok: false, error: "工单详情仅支持 GET。" });
              }
              if (sp.getAll("workspace").length !== 1 || sp.getAll("ticketId").length !== 1 ||
                  sp.getAll("workspaceDir").length > 1 || sp.has("sessionId")) {
                return sendJson(res, 400, { ok: false, error: "请指定一个项目目录 workspace 和一个工单号 ticketId。" });
              }
              const result = await readTicketDetail({
                pool: {
                  listWorkspaces: () => getPool().listWorkspaces(),
                  resolveEntry: ctx.resolveMountedEntry ?? (hint => getPool().resolveEntry(hint)),
                },
                workspace: sp.get("workspace"), workspaceDir: sp.get("workspaceDir") ?? undefined,
                ticketId: sp.get("ticketId"),
              });
              sendJson(res, result.status ?? 200, result);
            },
          };
          if (!route || route.suffix !== "/preview" || typeof route.handler !== "function") return route;
          return {
            ...route,
            handler: async (routeCtx) => {
              const { req, res, url } = routeCtx;
              const method = String(req?.method || "GET").toUpperCase();
              if (method !== "GET" && method !== "HEAD") {
                return route.handler(routeCtx);
              }
              const sp = url?.searchParams;
              const rawItemIndex = sp?.get("itemIndex")?.trim() ?? "";
              if (rawItemIndex !== "") {
                if (!/^\d+$/.test(rawItemIndex)) {
                  res.statusCode = 400;
                  res.setHeader?.("content-type", "application/json; charset=utf-8");
                  res.setHeader?.("cache-control", "no-store");
                  res.end?.(JSON.stringify({ ok: false, error: `无效的图片序号 itemIndex：${rawItemIndex}` }));
                  return;
                }
                const forwardedUrl = new URL(url.toString());
                if (!forwardedUrl.searchParams.has("item")) {
                  forwardedUrl.searchParams.set("item", rawItemIndex);
                }
                return route.handler({ ...routeCtx, url: forwardedUrl });
              }

              if (shouldReturnRawImageForRequest(req, url)) {
                return route.handler(routeCtx);
              }

              let entry;
              try {
                entry = resolveWorkspaceEntrySync({
                  workspaceDir: sp?.get("workspaceDir")?.trim() || undefined,
                  sessionId: sp?.get("sessionId")?.trim() || undefined,
                });
              } catch {
                return route.handler(routeCtx);
              }
              if (entry?.startPromise) {
                try { await entry.startPromise; } catch { /* fall through */ }
              }
              const wsDir = entry?.workspaceDir || "";
              const kernelState = entry?.loader?.getKernel?.()?.getState?.() ?? null;
              const manifest = wsDir ? loadWorkspacePreviewManifest(wsDir, kernelState) : null;
              if (!manifest || manifest.versions.length === 0) {
                return route.handler(routeCtx);
              }
              const tail = parsePreviewTailVersion(url.pathname, manifest.versions);
              if (tail.traversal || tail.malformed || tail.pathAsset) {
                return route.handler(routeCtx);
              }
              const requestedId = sp?.get("versionId")?.trim() || tail.pathVersionId || "";
              const targetId = requestedId
                || manifest.approvedVersionId
                || manifest.currentVersionId
                || manifest.versions.at(-1)?.versionId
                || "";
              const version = targetId ? manifest.versions.find((v) => v.versionId === targetId) : null;
              if (!version) {
                return route.handler(routeCtx);
              }
              const kind = inferPreviewKindFromVersion(wsDir, version);
              if (kind !== "images") {
                return route.handler(routeCtx);
              }
              const items = resolveSafePreviewItems(wsDir, version);
              if (items.length === 0) {
                return route.handler(routeCtx);
              }
              const theme = (sp?.get("theme") || "").trim().toLowerCase();
              const html = renderImageGalleryHtml({
                versionId: version.versionId,
                label: version.label || version.title || version.versionId,
                workspaceDir: sp?.get("workspaceDir")?.trim() ? wsDir : "",
                items,
                theme,
              });
              res.statusCode = 200;
              res.setHeader?.("content-type", "text/html; charset=utf-8");
              res.setHeader?.("cache-control", "no-store");
              res.setHeader?.("x-content-type-options", "nosniff");
              res.setHeader?.("content-security-policy", IMAGE_GALLERY_CSP);
              res.end?.(method === "HEAD" ? undefined : html);
            },
          };
        });
      },
      onEvent: (listener) => {
        const offPool = baseHandlers.onEvent(listener);
        daemonEventListeners.add(listener);
        return () => {
          daemonEventListeners.delete(listener);
          if (typeof offPool === "function") offPool();
        };
      },
    };
  }

  async function resolveQuestionAcrossWorkspaces({
    questionId,
    answer,
    workspaceDir,
    actor,
    override,
    currentArtifactVersion,
    seenArtifactVersion,
    confirmVersionChange,
    note,
  }) {
    const callArgs = {
      action: "resolve_question",
      questionId,
      answer,
      ...(override ? { override: true } : {}),
      ...(currentArtifactVersion ? { currentArtifactVersion } : {}),
      ...(seenArtifactVersion ? { seenArtifactVersion } : {}),
      ...(confirmVersionChange ? { confirmVersionChange: true } : {}),
      ...(note ? { note } : {}),
    };
    const callCtx = { actor: actor || "human:mobile", role: "coordinator" };
    const isNotFoundErr = (err) => {
      if (!err || typeof err !== "object") return false;
      if (err.code === "QUESTION_NOT_FOUND" || err.status === 404) return true;
      return /未找到待裁决问题|question not found/i.test(String(err.message || ""));
    };
    const tryEntry = async (entry) => {
      const kernel = entry?.loader?.getKernel?.();
      if (!kernel) return null;
      try {
        const res = await kernel.handleTool("wb_ticket", callArgs, callCtx);
        if (res && typeof res === "object") {
          const ws = String(res.workspaceDir || entry.workspaceDir || "");
          const wfOrgan = getWorkflowLoopOrgan();
          if (res.resolved && !res.idempotent && res.runId && wfOrgan) {
            try {
              await wfOrgan.invoke("submit_human_feedback", {
                runId: res.runId,
                questionId: res.questionId,
                choice: answer,
                feedback: note || answer,
                actor: actor || "human:mobile",
                override: override === true,
                confirmVersionChange: confirmVersionChange === true,
                skipKernelResolve: true,
              });
            } catch { /* non-fatal workflow mirror */ }
          }
          return { ...res, workspaceDir: ws };
        }
      } catch (err) {
        if (!isNotFoundErr(err)) throw err;
      }
      return null;
    };

    if (typeof workspaceDir === "string" && workspaceDir.trim()) {
      const resolved = await resolveWorkspaceEntry({ workspaceDir: workspaceDir.trim() });
      if (resolved?.ok && resolved.entry) {
        const r = await tryEntry(resolved.entry);
        if (r) return r;
      }
      // An explicit project is authoritative, even for historical retries.
      return {
        conflict: true,
        resolved: false,
        reason: "workspace_mismatch",
        workspaceDir: workspaceDir.trim(),
        hint: "所选项目里没有这项待决，未提交决定。请刷新并核对项目。",
      };
    }

    const pool = getPool();
    const dirs = pool?.listWorkspaces?.() ?? [initialWorkspaceDir];
    const entries = dirs.map((d) => {
      try { return pool?.resolveEntry?.({ workspaceDir: d }); } catch { return null; }
    }).filter(Boolean);

    // 1. Prefer the workspace currently holding this open question
    for (const entry of entries) {
      const qs = entry?.loader?.getKernel?.()?.getState?.()?.questions;
      if (Array.isArray(qs) && qs.some((q) => q?.questionId === questionId || q?.eventId === questionId)) {
        const r = await tryEntry(entry);
        if (r) return r;
      }
    }
    // 2. Otherwise search historical decisions across loaded workspaces for idempotency / override
    for (const entry of entries) {
      const r = await tryEntry(entry);
      if (r) return r;
    }
    return null;
  }

  return {
    resolveWorkspaceEntrySync,
    resolveWorkspaceEntry,
    mobileWorkspaceRows,
    buildWorkspacesPayload,
    invokeKernelToolWithShortcuts,
    createEnhancedWebServerHandlers,
    resolveQuestionAcrossWorkspaces,
  };
}
