/**
 * Controlled Read-Only Desktop File Share for ShellMind (`daemon/mobile-file-share.mjs`).
 * Enables any user (over LAN, USB, or E2EE remote relay) to browse and download recent desktop
 * files (images, PDFs, Office/Markdown documents, spreadsheets, and workspace artifacts) from
 * standard user folders and active workspaces without exposing arbitrary system paths.
 * Pure Node ESM, zero external dependencies.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep as PATH_SEP } from "node:path";
import { resolveHumanProjectName } from "./workspace-display.mjs";

const MAX_FILE_BYTES = 12 * 1024 * 1024; // 12 MiB cap for E2EE base64 delivery
const MAX_INLINE_IMAGE_BYTES = 4 * 1024 * 1024; // 4 MiB per inlined preview image
const MAX_INLINE_CSS_BYTES = 1 * 1024 * 1024; // 1 MiB per inlined preview stylesheet
const MAX_VERSIONS_JSON_BYTES = 2 * 1024 * 1024; // 2 MiB safety cap for versions.json
const MAX_PREVIEW_LEDGER_ENTRIES = 64;
const MAX_PREVIEW_LEDGER_BYTES = 256 * 1024;
const MAX_SESSION_CACHE_BYTES = 256 * 1024;
const MAX_REGISTERED_SESSION_WORKSPACES = 128;
const MAX_SIBLING_SCAN_ENTRIES = 200;
const MAX_PREVIEW_FILES_PER_VERSION = 40;
const MAX_PREVIEW_LIMIT = 60;
const DEFAULT_PREVIEW_LIMIT = 24;
const MAX_SCAN_DEPTH = 4;
const MAX_ENTRIES_PER_ROOT = 600;
const MAX_DIRS_PER_ROOT = 105;
const MAX_FILES_PER_DIR_ROOT = 240;
const MAX_FILES_PER_DIR_SUB = 120;
const MAX_SCAN_MS_PER_ROOT = 450;
const SCAN_LEVEL_CAPS = Object.freeze([1, 32, 32, 24, 16]);
const WIN_USER_SHELL_FOLDERS_KEY = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";
const WIN_SHELL_FOLDERS_CACHE_TTL_MS = 60_000;
const WIN_SHELL_FOLDERS_FAIL_TTL_MS = 10_000;
const WIN_SHELL_FOLDER_VALUE_MAP = Object.freeze({
  desktop: { category: "desktop", rank: 0 },
  "{754ac886-df64-4cba-86b5-f7fbf4fbcef5}": { category: "desktop", rank: 1 },
  "{374de290-123f-4565-9164-39c4925e467b}": { category: "downloads", rank: 0 },
  "{7d83ee9b-2244-4e70-b1f5-5393042af1e4}": { category: "downloads", rank: 1 },
  personal: { category: "documents", rank: 0 },
  "{f42ee2d3-909f-4907-8871-4c22fc0bf756}": { category: "documents", rank: 1 },
});
const SENSITIVE_PERSONAL_DIR_RE = /\/(?:appdata|programdata|\.ssh|\.gnupg|\.aws|\.kube|\.docker|\.exoskeleton|\.gemini)(?:\/|$)/i;

const ALLOWED_EXT_MIME = Object.freeze({
  ".pdf": "application/pdf",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".md": "text/markdown",
  ".txt": "text/plain",
  ".log": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".rtf": "application/rtf",
  ".html": "text/html",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".cdxml": "chemical/x-cdxml",
});

const PREVIEW_EXT_MIME = Object.freeze({
  ...ALLOWED_EXT_MIME,
  ".htm": "text/html",
  ".markdown": "text/markdown",
  ".tsv": "text/tab-separated-values",
});

const INLINE_IMAGE_EXT_MIME = Object.freeze({
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
});

const ALLOWED_WORKBENCH_PREVIEW_PREFIXES = Object.freeze([
  ".workbench/preview/",
  ".workbench/previews/",
  ".workbench/sandbox/",
]);

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif"]);
const PREVIEW_IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const HTML_EXTS = new Set([".html", ".htm"]);
const MARKDOWN_EXTS = new Set([".md", ".markdown", ".txt"]);
const TABLE_EXTS = new Set([".csv", ".tsv", ".json"]);
const VALID_PREVIEW_KINDS = new Set(["web", "images", "markdown", "table", "pdf"]);
const SKIP_DIR_NAMES = new Set([
  "node_modules", "build", "dist", ".git", ".gradle", ".idea", ".vscode",
  "__pycache__", "venv", ".venv", "target", "out", "coverage",
  "My Music", "My Pictures", "My Videos",
  "$RECYCLE.BIN", "System Volume Information",
]);

function naturalSort(a, b) {
  return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
}

function safeRealpath(p) {
  try {
    return realpathSync(p);
  } catch {
    return resolve(p);
  }
}

function normCompare(p) {
  const s = safeRealpath(p).replace(/[\\/]+$/, "");
  return process.platform === "win32" ? s.toLowerCase() : s;
}

function isInsideRoot(filePath, rootPath) {
  const f = normCompare(filePath);
  const r = normCompare(rootPath);
  if (!f || !r) return false;
  if (f === r) return true;
  const sep = process.platform === "win32" ? "\\" : "/";
  return f.startsWith(`${r}${sep}`);
}

function makeFileId(realPath) {
  return `f_${createHash("sha256").update(normCompare(realPath), "utf8").digest("hex").slice(0, 14)}`;
}

export function makePreviewFileId(realPath) {
  return `pv-${createHash("sha256").update(normCompare(realPath), "utf8").digest("hex").slice(0, 14)}`;
}

function hasUnsafeRawPath(raw) {
  if (typeof raw !== "string") return true;
  const s = raw.trim();
  if (!s || s.includes("\0")) return true;
  if (/^(?:https?:|data:|blob:|file:|javascript:)/i.test(s)) return true;
  if (/^\\\\/.test(s) || /^\/\//.test(s)) return true;
  return false;
}

function isSensitivePreviewRel(relPosix) {
  const low = String(relPosix || "").replace(/\\/g, "/").toLowerCase();
  if (!low || low === ".." || low.startsWith("../")) return true;
  if (low === ".git" || low.startsWith(".git/")) return true;
  if (low === ".env" || /(^|\/)\.env($|\.)/.test(low)) return true;
  if (
    low === ".workbench"
    || (low.startsWith(".workbench/") && !ALLOWED_WORKBENCH_PREVIEW_PREFIXES.some((pre) => low.startsWith(pre)))
  ) {
    return true;
  }
  return false;
}

function isAllowedWorkbenchPreviewSubdirRel(relPosix) {
  const low = String(relPosix || "").replace(/\\/g, "/").toLowerCase();
  if (!low || low === ".." || low.startsWith("../")) return false;
  return ALLOWED_WORKBENCH_PREVIEW_PREFIXES.some((pre) => low.startsWith(pre));
}

function resolveContainedNoSymlink(workspaceDir, rawTarget, { requireWorkbenchPreviewDir = false, allowDirectory = false } = {}) {
  if (!workspaceDir || typeof workspaceDir !== "string" || hasUnsafeRawPath(rawTarget)) return null;
  let realWs;
  try {
    const wsLstat = lstatSync(workspaceDir);
    if (!wsLstat.isDirectory()) return null;
    realWs = realpathSync(workspaceDir);
  } catch {
    return null;
  }

  const clean = rawTarget.trim();
  const abs = isAbsolute(clean) ? resolve(clean) : resolve(realWs, clean);
  const relNative = relative(realWs, abs);
  if (relNative === ".." || relNative.startsWith(`..${PATH_SEP}`) || isAbsolute(relNative)) {
    return null;
  }

  // Verify every path segment below realWs is free of symlinks.
  const segments = relNative ? relNative.split(/[\\/]+/).filter(Boolean) : [];
  let cur = realWs;
  for (const seg of segments) {
    if (seg === "." || seg === "..") return null;
    cur = join(cur, seg);
    let st;
    try {
      st = lstatSync(cur);
    } catch {
      return null;
    }
    if (st.isSymbolicLink()) return null;
  }

  let finalStat;
  let realTarget;
  try {
    finalStat = lstatSync(abs);
    if (finalStat.isSymbolicLink()) return null;
    if (allowDirectory ? (!finalStat.isFile() && !finalStat.isDirectory()) : !finalStat.isFile()) {
      return null;
    }
    realTarget = realpathSync(abs);
  } catch {
    return null;
  }

  if (!isInsideRoot(realTarget, realWs)) return null;
  const relPosix = relative(realWs, realTarget).replace(/\\/g, "/");
  if (!relPosix || relPosix === ".." || relPosix.startsWith("../") || isAbsolute(relPosix)) return null;
  if (isSensitivePreviewRel(relPosix)) return null;
  if (requireWorkbenchPreviewDir && !isAllowedWorkbenchPreviewSubdirRel(relPosix)) return null;

  return { realWs, realPath: realTarget, relPosix, stat: finalStat };
}

function readWorkspaceVersionsManifest(workspaceDir) {
  const checked = resolveContainedNoSymlink(workspaceDir, ".workbench/preview/versions.json", {
    requireWorkbenchPreviewDir: true,
    allowDirectory: false,
  });
  if (!checked || checked.stat.size <= 0 || checked.stat.size > MAX_VERSIONS_JSON_BYTES) return null;
  let parsed;
  try {
    parsed = JSON.parse(readFileSync(checked.realPath, "utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
  const versions = Array.isArray(parsed.versions) ? parsed.versions : [];
  return {
    realWs: checked.realWs,
    currentVersionId: typeof parsed.currentVersionId === "string" ? parsed.currentVersionId.trim() : "",
    approvedVersionId: typeof parsed.approvedVersionId === "string" ? parsed.approvedVersionId.trim() : "",
    versions,
  };
}

function inferPreviewKind(rawKind, filePath, files) {
  const cleanKind = typeof rawKind === "string" ? rawKind.trim().toLowerCase() : "";
  if (VALID_PREVIEW_KINDS.has(cleanKind)) return cleanKind;
  if (Array.isArray(files) && files.length > 0) {
    if (files.every((f) => f.isPdf)) return "pdf";
    if (files.every((f) => f.isImage)) return "images";
    if (files[0].isHtml) return "web";
  }
  const ext = extname(String(filePath || "").trim()).toLowerCase();
  if (ext === ".pdf") return "pdf";
  if (PREVIEW_IMAGE_EXTS.has(ext)) return "images";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (TABLE_EXTS.has(ext)) return "table";
  return "web";
}

function buildPreviewFileEntry(realPath, statObj, explicitLabel = "") {
  const ext = extname(realPath).toLowerCase();
  const mime = PREVIEW_EXT_MIME[ext];
  if (!mime) return null;
  if (!statObj || !statObj.isFile() || statObj.size <= 0 || statObj.size > MAX_FILE_BYTES) return null;
  const name = basename(realPath);
  const label = (typeof explicitLabel === "string" && explicitLabel.trim()) ? explicitLabel.trim().slice(0, 160) : name;
  return {
    fileId: makePreviewFileId(realPath),
    name,
    label,
    mime,
    size: statObj.size,
    isImage: PREVIEW_IMAGE_EXTS.has(ext),
    isPdf: ext === ".pdf",
    isHtml: HTML_EXTS.has(ext),
    realPath,
    mtimeIso: statObj.mtime.toISOString(),
  };
}

function resolveVersionPreviewFiles(realWs, version) {
  if (!version || typeof version !== "object") return [];
  const rawFilePath = typeof version.filePath === "string" ? version.filePath.trim() : "";
  const rawItems = Array.isArray(version.items) ? version.items : [];
  const rawKind = typeof version.kind === "string" ? version.kind.trim().toLowerCase() : "";
  const out = [];
  const seen = new Set();
  const pushResolved = (checked, label) => {
    if (!checked || !checked.stat.isFile()) return;
    const key = normCompare(checked.realPath);
    if (seen.has(key)) return;
    const item = buildPreviewFileEntry(checked.realPath, checked.stat, label);
    if (!item) return;
    seen.add(key);
    out.push(item);
  };

  if (rawItems.length > 0) {
    for (const raw of rawItems) {
      if (out.length >= MAX_PREVIEW_FILES_PER_VERSION) break;
      const itemPath = typeof raw === "string" ? raw : (raw && typeof raw.path === "string" ? raw.path : "");
      if (!itemPath || hasUnsafeRawPath(itemPath)) continue;
      const checked = resolveContainedNoSymlink(realWs, itemPath, { allowDirectory: false });
      const label = (raw && typeof raw === "object" && typeof raw.label === "string") ? raw.label : "";
      pushResolved(checked, label);
    }
    if (out.length > 0) return out;
  }

  if (!rawFilePath || hasUnsafeRawPath(rawFilePath)) return out;
  const entry = resolveContainedNoSymlink(realWs, rawFilePath, { allowDirectory: true });
  if (!entry) return out;

  if (entry.stat.isDirectory()) {
    let dirEntries;
    try {
      dirEntries = readdirSync(entry.realPath, { withFileTypes: true });
    } catch {
      return out;
    }
    if (rawKind === "web") {
      for (const idxName of ["index.html", "index.htm"]) {
        const hit = resolveContainedNoSymlink(realWs, join(entry.realPath, idxName), { allowDirectory: false });
        if (hit) {
          pushResolved(hit, typeof version.label === "string" ? version.label : idxName);
          return out;
        }
      }
    }
    const imgNames = dirEntries
      .filter((d) => d && !d.isSymbolicLink() && d.isFile() && PREVIEW_IMAGE_EXTS.has(extname(d.name).toLowerCase()))
      .map((d) => d.name)
      .sort(naturalSort)
      .slice(0, MAX_PREVIEW_FILES_PER_VERSION);
    for (const name of imgNames) {
      const child = resolveContainedNoSymlink(realWs, join(entry.realPath, name), { allowDirectory: false });
      pushResolved(child, name);
    }
    if (out.length === 0) {
      for (const idxName of ["index.html", "index.htm"]) {
        const hit = resolveContainedNoSymlink(realWs, join(entry.realPath, idxName), { allowDirectory: false });
        if (hit) {
          pushResolved(hit, typeof version.label === "string" ? version.label : idxName);
          break;
        }
      }
    }
    return out;
  }

  const label = typeof version.label === "string" && version.label.trim() ? version.label.trim() : basename(entry.realPath);
  pushResolved(entry, label);
  return out;
}

function decodeHtmlAttrEntities(raw) {
  return String(raw || "")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function stripUrlQueryAndHash(raw) {
  return String(raw || "").split("#")[0].split("?")[0].trim();
}

function resolveInlineAssetPath(realWs, baseDir, rawRef, allowedExtMime, maxBytes) {
  if (typeof rawRef !== "string") return null;
  const decoded = decodeHtmlAttrEntities(rawRef).trim();
  if (!decoded || decoded.startsWith("#") || hasUnsafeRawPath(decoded)) return null;
  const pathOnly = stripUrlQueryAndHash(decoded);
  if (!pathOnly || pathOnly.startsWith("/") || pathOnly.startsWith("\\")) return null;
  let safeRel = pathOnly;
  try {
    safeRel = decodeURIComponent(pathOnly);
  } catch {
    return null;
  }
  if (!safeRel || hasUnsafeRawPath(safeRel) || isAbsolute(safeRel)) return null;

  const ext = extname(safeRel).toLowerCase();
  const mime = allowedExtMime[ext];
  if (!mime) return null;

  const candidates = [resolve(baseDir, safeRel)];
  if (/^\.workbench[\\/]/i.test(safeRel)) {
    candidates.push(resolve(realWs, safeRel));
  }
  for (const cand of candidates) {
    const checked = resolveContainedNoSymlink(realWs, cand, {
      requireWorkbenchPreviewDir: true,
      allowDirectory: false,
    });
    if (!checked) continue;
    if (checked.stat.size <= 0 || checked.stat.size > maxBytes) return null;
    return { ...checked, ext, mime };
  }
  return null;
}

function parseDesktopPreviewRef(rawUrl, currentRealWs) {
  const decoded = decodeHtmlAttrEntities(rawUrl).trim();
  const m = /^(?:\.?\/)?(?:api\/workbench-v2\/)?preview\?(.+)$/i.exec(decoded);
  if (!m) return null;
  let sp;
  try {
    sp = new URLSearchParams(m[1]);
  } catch {
    return null;
  }
  const versionId = (sp.get("versionId") || "").trim();
  if (!versionId) return null;
  const wsParam = (sp.get("workspaceDir") || "").trim();
  if (wsParam) {
    if (wsParam.includes("\0") || normCompare(wsParam) !== normCompare(currentRealWs)) {
      return null;
    }
  }
  const rawItem = sp.get("item");
  const itemIndex = rawItem !== null && rawItem !== "" ? Number(rawItem) : 0;
  if (!Number.isInteger(itemIndex) || itemIndex < 0) return null;
  return { versionId, itemIndex };
}

/**
 * Safely inline local relative images/stylesheets and same-workspace preview image links inside a
 * pushed HTML preview gallery so ShellMind WebView renders offline/4G with zero broken images.
 * Strictly allows only regular non-symlink files inside `.workbench/preview/`,
 * `.workbench/previews/`, or `.workbench/sandbox/` of the same workspace.
 */
export function inlineHtmlPreviewAssets(htmlInput, opts = {}) {
  const rawStr = Buffer.isBuffer(htmlInput) ? htmlInput.toString("utf8") : String(htmlInput || "");
  const htmlRealPath = typeof opts.htmlRealPath === "string" ? opts.htmlRealPath.trim() : "";
  const workspaceDir = typeof opts.workspaceDir === "string" ? opts.workspaceDir.trim() : "";
  const maxImageBytes = Number.isFinite(Number(opts.maxImageBytes)) && Number(opts.maxImageBytes) > 0
    ? Math.min(MAX_INLINE_IMAGE_BYTES, Math.floor(Number(opts.maxImageBytes)))
    : MAX_INLINE_IMAGE_BYTES;
  const maxTotalBytes = Number.isFinite(Number(opts.maxTotalBytes)) && Number(opts.maxTotalBytes) > 0
    ? Math.min(MAX_FILE_BYTES, Math.floor(Number(opts.maxTotalBytes)))
    : MAX_FILE_BYTES;

  if (!rawStr || !htmlRealPath || !workspaceDir) {
    const buf = Buffer.from(rawStr, "utf8");
    return { html: rawStr, buffer: buf, inlinedCount: 0, skippedCount: 0 };
  }

  let realWs;
  try {
    realWs = realpathSync(workspaceDir);
  } catch {
    const buf = Buffer.from(rawStr, "utf8");
    return { html: rawStr, buffer: buf, inlinedCount: 0, skippedCount: 0 };
  }
  const htmlDir = dirname(safeRealpath(htmlRealPath));
  if (!isInsideRoot(htmlDir, realWs)) {
    const buf = Buffer.from(rawStr, "utf8");
    return { html: rawStr, buffer: buf, inlinedCount: 0, skippedCount: 0 };
  }

  let currentBytes = Buffer.byteLength(rawStr, "utf8");
  let inlinedCount = 0;
  let skippedCount = 0;
  const dataUriCache = new Map();

  // Lazily load same-workspace versions.json to resolve `preview?workspaceDir=...&versionId=...` links.
  let manifestLoaded = false;
  let versionImagesById = new Map();
  const ensureVersionImages = () => {
    if (manifestLoaded) return versionImagesById;
    manifestLoaded = true;
    const manifest = readWorkspaceVersionsManifest(realWs);
    if (!manifest) return versionImagesById;
    for (const v of manifest.versions) {
      const vid = typeof v?.versionId === "string" ? v.versionId.trim() : "";
      if (!vid) continue;
      const files = resolveVersionPreviewFiles(realWs, v).filter((f) => f.isImage);
      const safeImgs = [];
      for (const f of files) {
        const checked = resolveContainedNoSymlink(realWs, f.realPath, {
          requireWorkbenchPreviewDir: true,
          allowDirectory: false,
        });
        if (!checked || checked.stat.size <= 0 || checked.stat.size > maxImageBytes) continue;
        const ext = extname(checked.realPath).toLowerCase();
        const mime = INLINE_IMAGE_EXT_MIME[ext];
        if (!mime) continue;
        safeImgs.push({ realPath: checked.realPath, mime, size: checked.stat.size });
      }
      if (safeImgs.length > 0) versionImagesById.set(vid, safeImgs);
    }
    return versionImagesById;
  };

  const readImageDataUri = (realPath, mime) => {
    const key = normCompare(realPath);
    if (dataUriCache.has(key)) return dataUriCache.get(key);
    try {
      const st = lstatSync(realPath);
      if (st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > maxImageBytes) {
        dataUriCache.set(key, null);
        return null;
      }
      const buf = readFileSync(realPath);
      if (buf.length <= 0 || buf.length > maxImageBytes) {
        dataUriCache.set(key, null);
        return null;
      }
      const uri = `data:${mime};base64,${buf.toString("base64")}`;
      dataUriCache.set(key, uri);
      return uri;
    } catch {
      dataUriCache.set(key, null);
      return null;
    }
  };

  const tryBudgetReplace = (origText, nextText) => {
    const delta = Buffer.byteLength(nextText, "utf8") - Buffer.byteLength(origText, "utf8");
    if (currentBytes + delta > maxTotalBytes) {
      skippedCount += 1;
      return origText;
    }
    currentBytes += delta;
    inlinedCount += 1;
    return nextText;
  };

  const resolveImageRefToDataUri = (rawRef, baseDir) => {
    const pvRef = parseDesktopPreviewRef(rawRef, realWs);
    if (pvRef) {
      const imgs = ensureVersionImages().get(pvRef.versionId);
      const target = imgs && imgs[pvRef.itemIndex];
      if (!target) return null;
      return readImageDataUri(target.realPath, target.mime);
    }
    const checked = resolveInlineAssetPath(realWs, baseDir, rawRef, INLINE_IMAGE_EXT_MIME, maxImageBytes);
    if (!checked) return null;
    return readImageDataUri(checked.realPath, checked.mime);
  };

  const inlineCssUrls = (cssText, baseDir) =>
    cssText.replace(/url\(\s*(?:"([^"\r\n]+)"|'([^'\r\n]+)'|([^)'"\s\r\n]+))\s*\)/gi, (full, q1, q2, bare) => {
      const rawRef = q1 ?? q2 ?? bare ?? "";
      const uri = resolveImageRefToDataUri(rawRef, baseDir);
      if (!uri) return full;
      return tryBudgetReplace(full, `url("${uri}")`);
    });

  let html = rawStr;

  // 1. Inline local relative `<link rel="stylesheet" href="...">` within allowed preview dirs.
  html = html.replace(/<link\b[^>]*>/gi, (tag) => {
    const relMatch = /\brel\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const relVal = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    if (!relVal.split(/\s+/).includes("stylesheet")) return tag;
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "";
    const cssChecked = resolveInlineAssetPath(realWs, htmlDir, rawHref, { ".css": "text/css" }, MAX_INLINE_CSS_BYTES);
    if (!cssChecked) return tag;
    let cssText;
    try {
      cssText = readFileSync(cssChecked.realPath, "utf8");
    } catch {
      return tag;
    }
    const inlinedCss = inlineCssUrls(cssText, dirname(cssChecked.realPath)).replace(/<\/style/gi, "<\\/style");
    const replacement = `<style>${inlinedCss}</style>`;
    return tryBudgetReplace(tag, replacement);
  });

  // 2. Inline CSS `url(...)` inside `<style>` blocks and inline `style="..."` attributes.
  html = html.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi, (_full, open, body, close) =>
    `${open}${inlineCssUrls(body, htmlDir)}${close}`,
  );
  html = html.replace(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi, (full, dq, sq) => {
    const quote = dq !== undefined ? '"' : "'";
    const body = dq !== undefined ? dq : sq;
    if (!/url\(/i.test(body)) return full;
    const updated = inlineCssUrls(body, htmlDir);
    if (updated === body) return full;
    const safeBody = quote === '"' ? updated.replace(/"/g, "'") : updated.replace(/'/g, '"');
    return `style=${quote}${safeBody}${quote}`;
  });

  // 3. Inline `<img ... src="...">` and `<video ... poster="...">` attributes.
  html = html.replace(/<(img|source|video)\b([^>]*)>/gi, (fullTag, tagName, attrs) => {
    const nextAttrs = attrs.replace(
      /\b(src|poster)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
      (attrFull, attrName, dq, sq, bare) => {
        const rawRef = dq ?? sq ?? bare ?? "";
        const uri = resolveImageRefToDataUri(rawRef, htmlDir);
        if (!uri) return attrFull;
        const quote = sq !== undefined ? "'" : '"';
        return tryBudgetReplace(attrFull, `${attrName}=${quote}${uri}${quote}`);
      },
    );
    return nextAttrs === attrs ? fullTag : `<${tagName}${nextAttrs}>`;
  });

  // 4. Inline relative image string literals inside inline `<script>` blocks, and collect
  //    dynamic `preview?...versionId=` references (e.g. interactive mode-switching galleries).
  let hasDynamicPreviewQuery = false;
  html = html.replace(/(<script\b([^>]*)>)([\s\S]*?)(<\/script>)/gi, (fullBlock, open, attrs, body, close) => {
    if (/\bsrc\s*=/i.test(attrs)) return fullBlock;
    if (/preview\?[^'"`\r\n]*versionId=/i.test(body) || (/\bversionId\s*=/.test(body) && /preview\?/i.test(body))) {
      hasDynamicPreviewQuery = true;
    }
    const nextBody = body.replace(
      /(['"`])([^'"`\r\n${}]+?\.(?:png|jpe?g|webp|gif|svg)(?:[?#][^'"`\r\n${}]*)?)\1/gi,
      (litFull, quote, rawRef) => {
        const uri = resolveImageRefToDataUri(rawRef, htmlDir);
        if (!uri) return litFull;
        return tryBudgetReplace(litFull, `${quote}${uri}${quote}`);
      },
    );
    return nextBody === body ? fullBlock : `${open}${nextBody}${close}`;
  });

  // 5. If the HTML dynamically constructs `preview?...versionId=<id>` URLs (or has `<a href="preview?...">`),
  //    inject a compact self-contained offline resolver shim for all referenced same-workspace image versions.
  const hasPreviewAnchor = /<a\b[^>]*\bhref\s*=\s*["'][^"']*preview\?[^"']*versionId=/i.test(html);
  if (hasDynamicPreviewQuery || hasPreviewAnchor) {
    const imgMap = ensureVersionImages();
    if (imgMap.size > 0) {
      const referencedMap = Object.create(null);
      let shimAddedBytes = 640; // Reserve overhead for the tiny interceptor wrapper
      let refCount = 0;
      for (const [vid, imgs] of imgMap.entries()) {
        if (!html.includes(vid)) continue;
        const primary = imgs[0];
        if (!primary) continue;
        const uri = readImageDataUri(primary.realPath, primary.mime);
        if (!uri) continue;
        const entryCost = Buffer.byteLength(JSON.stringify(vid) + ":" + JSON.stringify(uri) + ",", "utf8");
        if (currentBytes + shimAddedBytes + entryCost > maxTotalBytes) {
          skippedCount += 1;
          continue;
        }
        referencedMap[vid] = uri;
        shimAddedBytes += entryCost;
        refCount += 1;
      }
      if (refCount > 0) {
        const serializedMap = JSON.stringify(referencedMap).replace(/</g, "\\u003c").replace(/>/g, "\\u003e");
        const shim = `<script>(function(){var m=${serializedMap};function r(u){if(typeof u!=="string"||u.indexOf("versionId=")<0)return u;var q=u.indexOf("?");if(q<0)return u;try{var p=new URLSearchParams(u.slice(q+1));var v=p.get("versionId");if(v&&Object.prototype.hasOwnProperty.call(m,v))return m[v];}catch(_e){}return u;}function k(o,n){var d=o&&Object.getOwnPropertyDescriptor(o,n);if(!d||!d.set)return;Object.defineProperty(o,n,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){d.set.call(this,r(v));}});}k(window.HTMLImageElement&&HTMLImageElement.prototype,"src");k(window.HTMLAnchorElement&&HTMLAnchorElement.prototype,"href");var s=Element.prototype.setAttribute;if(s){Element.prototype.setAttribute=function(a,v){var l=String(a||"").toLowerCase();if((l==="src"||l==="href")&&typeof v==="string")v=r(v);return s.call(this,a,v);};}document.addEventListener("DOMContentLoaded",function(){document.querySelectorAll('a[href*="versionId="]').forEach(function(el){var h=el.getAttribute("href");var n=r(h);if(n!==h)el.setAttribute("href",n);});});})();</script>`;
        const shimBytes = Buffer.byteLength(shim, "utf8");
        if (currentBytes + shimBytes <= maxTotalBytes) {
          if (/<\/head>/i.test(html)) {
            html = html.replace(/<\/head>/i, `${shim}</head>`);
          } else if (/<body\b[^>]*>/i.test(html)) {
            html = html.replace(/<body\b[^>]*>/i, (m) => `${m}${shim}`);
          } else {
            html = `${shim}${html}`;
          }
          currentBytes += shimBytes;
          inlinedCount += refCount;
        }
      }
    }
  }

  const outBuf = Buffer.from(html, "utf8");
  return { html, buffer: outBuf, inlinedCount, skippedCount };
}

const WIN_FORBIDDEN_SYSTEM_DIR_RE = /^[a-z]:\/(?:windows|program files|program files \(x86\)|programdata|system volume information|\$recycle\.bin)(?:\/|$)/i;
const POSIX_FORBIDDEN_SYSTEM_DIR_RE = /^\/(?:etc|usr|bin|sbin|var|dev|proc|sys|boot|lib|lib64|root|system|library)(?:\/|$)/i;
const FORBIDDEN_SIBLING_PARENT_RE = /^(?:[a-z]:\/users|\/home|\/users)$/i;

// Process-scoped session workspace registry partitioned by resolved exoHome so tests remain isolated.
const sessionWorkspacesByExoHome = new Map();

export function resolvePreviewLedgerExoHome(opts = {}) {
  if (typeof opts?.exoHome === "string" && opts.exoHome.trim()) {
    return resolve(opts.exoHome.trim());
  }
  if (typeof opts?.homeDir === "string" && opts.homeDir.trim()) {
    const customHome = resolve(opts.homeDir.trim());
    if (normCompare(customHome) !== normCompare(homedir())) {
      return join(customHome, ".exoskeleton");
    }
  }
  const envHome = typeof process.env.EXOSKELETON_HOME === "string" ? process.env.EXOSKELETON_HOME.trim() : "";
  if (envHome) return resolve(envHome);
  return join(homedir(), ".exoskeleton");
}

function isForbiddenSystemOrRootDir(realDir) {
  if (!realDir || typeof realDir !== "string") return true;
  if (dirname(realDir) === realDir) return true; // filesystem root: "/", "C:\"
  const posix = realDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (!posix || posix === "/" || /^[a-z]:$/i.test(posix)) return true;
  if (WIN_FORBIDDEN_SYSTEM_DIR_RE.test(posix) || POSIX_FORBIDDEN_SYSTEM_DIR_RE.test(posix)) return true;
  return false;
}

function isSafePreviewWorkspaceDir(rawDir) {
  if (typeof rawDir !== "string") return "";
  const trimmed = rawDir.trim();
  if (!trimmed || trimmed.includes("\0")) return "";
  if (/^\\\\/.test(trimmed) || /^\/\//.test(trimmed)) return "";
  if (trimmed.split(/[\\/]+/).includes("..")) return "";
  if (/^\/(?:dev|proc|sys)(?:\/|$)/i.test(trimmed)) return "";
  if (!existsSync(trimmed)) return "";
  let real;
  try {
    const st = lstatSync(trimmed);
    if (st.isSymbolicLink() || !st.isDirectory()) return "";
    real = realpathSync(trimmed);
  } catch {
    return "";
  }
  if (isForbiddenSystemOrRootDir(real)) return "";
  return real;
}

function normalizeWorkspaceDirList(rawDirs) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(rawDirs) ? rawDirs : []) {
    const real = isSafePreviewWorkspaceDir(raw);
    if (!real) continue;
    const key = normCompare(real);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(real);
  }
  return out;
}

function readSafeJsonFile(filePath, maxBytes) {
  try {
    if (!filePath || !existsSync(filePath)) return null;
    const st = lstatSync(filePath);
    if (st.isSymbolicLink() || !st.isFile() || st.size <= 0 || st.size > maxBytes) return null;
    const parsed = JSON.parse(readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function getPreviewWorkspacesLedgerPath(opts = {}) {
  return join(resolvePreviewLedgerExoHome(opts), "preview-workspaces.json");
}

/**
 * Persist a workspace that legitimately registered/switched an Exoskeleton preview into
 * `<exoHome>/preview-workspaces.json` (most-recent-first, capped at 64 entries).
 */
export function recordPreviewWorkspace(workspaceDir, opts = {}) {
  const realWs = isSafePreviewWorkspaceDir(workspaceDir);
  if (!realWs) return { ok: false, reason: "invalid_workspace" };
  const ledgerPath = getPreviewWorkspacesLedgerPath(opts);
  const existing = readSafeJsonFile(ledgerPath, MAX_PREVIEW_LEDGER_BYTES);
  const rawList = Array.isArray(existing?.workspaces) ? existing.workspaces : [];
  const nowIso = new Date().toISOString();
  const next = [{ workspaceDir: realWs, registeredAt: nowIso }];
  const seen = new Set([normCompare(realWs)]);
  for (const item of rawList) {
    if (next.length >= MAX_PREVIEW_LEDGER_ENTRIES) break;
    const dir = typeof item === "string" ? item : (typeof item?.workspaceDir === "string" ? item.workspaceDir : "");
    const safe = isSafePreviewWorkspaceDir(dir);
    if (!safe) continue;
    const key = normCompare(safe);
    if (seen.has(key)) continue;
    seen.add(key);
    next.push({
      workspaceDir: safe,
      registeredAt: typeof item?.registeredAt === "string" && item.registeredAt.trim() ? item.registeredAt.trim() : nowIso,
    });
  }
  const payload = `${JSON.stringify({ schemaVersion: 1, updatedAt: nowIso, workspaces: next }, null, 2)}\n`;
  try {
    mkdirSync(dirname(ledgerPath), { recursive: true });
    const tmpPath = `${ledgerPath}.${process.pid}.${Date.now()}.tmp`;
    writeFileSync(tmpPath, payload, "utf8");
    try {
      renameSync(tmpPath, ledgerPath);
    } catch {
      try {
        writeFileSync(ledgerPath, payload, "utf8");
      } finally {
        try { rmSync(tmpPath, { force: true }); } catch { /* ignore */ }
      }
    }
    return { ok: true, workspaceDir: realWs, path: ledgerPath, count: next.length };
  } catch {
    return { ok: false, reason: "write_failed" };
  }
}

export function readPreviewWorkspacesLedger(opts = {}) {
  const ledgerPath = getPreviewWorkspacesLedgerPath(opts);
  const parsed = readSafeJsonFile(ledgerPath, MAX_PREVIEW_LEDGER_BYTES);
  const rawList = Array.isArray(parsed?.workspaces) ? parsed.workspaces : [];
  const out = [];
  for (const item of rawList.slice(0, MAX_PREVIEW_LEDGER_ENTRIES)) {
    const dir = typeof item === "string" ? item : (typeof item?.workspaceDir === "string" ? item.workspaceDir : "");
    if (dir && dir.trim()) out.push(dir.trim());
  }
  return out;
}

function readCachedSessionWorkspaces(exoHome) {
  if (!exoHome) return [];
  const parsed = readSafeJsonFile(join(exoHome, "cache", "antigravity-titles.json"), MAX_SESSION_CACHE_BYTES);
  if (!parsed) return [];
  const list = Array.isArray(parsed.entries) ? parsed.entries : (Array.isArray(parsed.sessions) ? parsed.sessions : []);
  const out = [];
  for (const entry of list) {
    if (typeof entry?.workspaceDir === "string" && entry.workspaceDir.trim()) {
      out.push(entry.workspaceDir.trim());
    }
  }
  return out;
}

export function registerSessionPreviewWorkspaces(dirs, opts = {}) {
  if (!Array.isArray(dirs) || dirs.length === 0) return;
  const nsKey = normCompare(resolvePreviewLedgerExoHome(opts));
  let bucket = sessionWorkspacesByExoHome.get(nsKey);
  if (!bucket) {
    if (sessionWorkspacesByExoHome.size > 32) {
      const oldest = sessionWorkspacesByExoHome.keys().next().value;
      if (oldest !== undefined) sessionWorkspacesByExoHome.delete(oldest);
    }
    bucket = new Map();
    sessionWorkspacesByExoHome.set(nsKey, bucket);
  }
  for (const raw of dirs) {
    if (typeof raw !== "string" || !raw.trim() || raw.includes("\0")) continue;
    const trimmed = raw.trim();
    const key = normCompare(trimmed);
    if (!key) continue;
    if (bucket.has(key)) bucket.delete(key);
    bucket.set(key, trimmed);
    if (bucket.size > MAX_REGISTERED_SESSION_WORKSPACES) {
      const oldest = bucket.keys().next().value;
      if (oldest !== undefined) bucket.delete(oldest);
    }
  }
}

export function getRegisteredSessionWorkspaces(opts = {}) {
  const nsKey = normCompare(resolvePreviewLedgerExoHome(opts));
  const bucket = sessionWorkspacesByExoHome.get(nsKey);
  return bucket ? [...bucket.values()] : [];
}

function isAllowedSiblingScanParent(parentDir) {
  if (!parentDir || typeof parentDir !== "string") return false;
  let realParent;
  try {
    const st = lstatSync(parentDir);
    if (st.isSymbolicLink() || !st.isDirectory()) return false;
    realParent = realpathSync(parentDir);
  } catch {
    return false;
  }
  if (isForbiddenSystemOrRootDir(realParent)) return false;
  const posix = realParent.replace(/\\/g, "/").replace(/\/+$/, "");
  if (FORBIDDEN_SIBLING_PARENT_RE.test(posix)) return false;
  // Never scan the OS temp root itself (avoids leaking unrelated temp directories across tests/processes).
  try {
    if (normCompare(realParent) === normCompare(tmpdir())) return false;
  } catch { /* ignore */ }
  return true;
}

function discoverSiblingPreviewWorkspaces(mountedRealDirs) {
  const out = [];
  const scannedParents = new Set();
  for (const mDir of mountedRealDirs) {
    const parentDir = dirname(mDir);
    if (!parentDir || parentDir === mDir) continue;
    const pKey = normCompare(parentDir);
    if (scannedParents.has(pKey)) continue;
    scannedParents.add(pKey);
    if (!isAllowedSiblingScanParent(parentDir)) continue;
    let entries;
    try {
      entries = readdirSync(parentDir, { withFileTypes: true });
    } catch {
      continue;
    }
    let inspected = 0;
    for (const ent of entries) {
      if (inspected >= MAX_SIBLING_SCAN_ENTRIES) break;
      inspected += 1;
      const name = ent?.name || "";
      if (!name || name.startsWith(".") || SKIP_DIR_NAMES.has(name)) continue;
      if (ent.isSymbolicLink() || !ent.isDirectory()) continue;
      const childPath = join(parentDir, name);
      if (!existsSync(join(childPath, ".workbench", "preview", "versions.json"))) continue;
      const safeChild = isSafePreviewWorkspaceDir(childPath);
      if (!safeChild) continue;
      if (readWorkspaceVersionsManifest(safeChild)) {
        out.push(safeChild);
      }
    }
  }
  return out;
}

/**
 * Single authoritative resolver for workspaces allowed to expose read-only `.workbench/preview/`
 * artifacts to ShellMind (shared by `/api/exoskeleton/mobile/previews`, `/files/download` for
 * `pv-...`, and `e2ee-stream-handlers` `preview.updated` pushes):
 *   (a) Mounted workspaces (`workspaceDirs`)
 *   (b) Persistent preview registration ledger (`<exoHome>/preview-workspaces.json`) — must have valid `versions.json`
 *   (c) Active/known AI session workspaces (explicit + process registry + `<exoHome>/cache/antigravity-titles.json`) — must have valid `versions.json`
 *   (d) Direct single-level siblings of mounted workspaces that contain a valid `.workbench/preview/versions.json`
 */
export function resolveAuthorizedPreviewWorkspaces({
  workspaceDirs = [],
  sessionWorkspaceDirs = [],
  exoHome = "",
  homeDir = "",
  includeLedger = true,
  includeSessionCache = true,
  includeSiblings = true,
} = {}) {
  const resolvedExoHome = resolvePreviewLedgerExoHome({ exoHome, homeDir });
  const authorized = [];
  const seen = new Set();
  const addDir = (realDir) => {
    if (!realDir) return;
    const key = normCompare(realDir);
    if (seen.has(key)) return;
    seen.add(key);
    authorized.push(realDir);
  };

  // (a) Explicitly mounted workspaces
  const mountedRealDirs = normalizeWorkspaceDirList(workspaceDirs);
  for (const d of mountedRealDirs) addDir(d);

  const addIfManifestPresent = (rawCandidates) => {
    for (const raw of rawCandidates) {
      const safe = isSafePreviewWorkspaceDir(raw);
      if (!safe) continue;
      const key = normCompare(safe);
      if (seen.has(key)) continue;
      if (!readWorkspaceVersionsManifest(safe)) continue;
      seen.add(key);
      authorized.push(safe);
    }
  };

  // (b) Persistent preview registration ledger
  if (includeLedger !== false) {
    addIfManifestPresent(readPreviewWorkspacesLedger({ exoHome: resolvedExoHome }));
  }

  // (c) Known / online AI session workspaces
  const sessionCandidates = [
    ...(Array.isArray(sessionWorkspaceDirs) ? sessionWorkspaceDirs : []),
    ...getRegisteredSessionWorkspaces({ exoHome: resolvedExoHome }),
    ...(includeSessionCache !== false ? readCachedSessionWorkspaces(resolvedExoHome) : []),
  ];
  addIfManifestPresent(sessionCandidates);

  // (d) Generic single-level sibling discovery from mounted workspaces' direct parent directories
  if (includeSiblings !== false && mountedRealDirs.length > 0) {
    for (const sib of discoverSiblingPreviewWorkspaces(mountedRealDirs)) {
      addDir(sib);
    }
  }

  return authorized;
}

export function isAuthorizedPreviewWorkspace(rawWsDir, opts = {}) {
  if (typeof rawWsDir !== "string") return "";
  const reqWs = rawWsDir.trim();
  if (!reqWs || reqWs.includes("\0") || /^\\\\/.test(reqWs) || /^\/\//.test(reqWs) || reqWs.split(/[\\/]+/).includes("..")) {
    return "";
  }
  const allowedDirs = resolveAuthorizedPreviewWorkspaces(opts);
  const reqKey = normCompare(reqWs);
  return allowedDirs.find((d) => normCompare(d) === reqKey) || "";
}

function parseRegisteredMs(rawIso, fallbackIso) {
  const tryParse = (s) => {
    if (typeof s !== "string" || !s.trim()) return 0;
    const ms = Date.parse(s.trim());
    return Number.isFinite(ms) ? ms : 0;
  };
  return tryParse(rawIso) || tryParse(fallbackIso) || 0;
}

/**
 * Scan one or all authorized workspaces' `.workbench/preview/versions.json` safely (no traversal,
 * no symlinks, strict workspace containment) and return structured pushed preview artifacts
 * whose `fileId` (`pv-...`) downloads directly via `/api/exoskeleton/mobile/files/download`.
 */
export function listPushedPreviews({
  workspaceDirs = [],
  sessionWorkspaceDirs = [],
  workspaceDir = "",
  limit = DEFAULT_PREVIEW_LIMIT,
  exoHome = "",
  homeDir = "",
  includeLedger = true,
  includeSessionCache = true,
  includeSiblings = true,
  onFileIndexed = null,
} = {}) {
  const allowedDirs = resolveAuthorizedPreviewWorkspaces({
    workspaceDirs,
    sessionWorkspaceDirs,
    exoHome,
    homeDir,
    includeLedger,
    includeSessionCache,
    includeSiblings,
  });
  const reqWs = typeof workspaceDir === "string" ? workspaceDir.trim() : "";

  let targetDirs = allowedDirs;
  let matchedWorkspaceDir = "";
  if (reqWs) {
    if (reqWs.includes("\0") || /^\\\\/.test(reqWs) || /^\/\//.test(reqWs) || reqWs.split(/[\\/]+/).includes("..")) {
      return { ok: false, status: 403, reason: "workspace_not_allowed", error: "所选工作区路径不合法或不在已授权项目范围内" };
    }
    const reqKey = normCompare(reqWs);
    const hit = allowedDirs.find((d) => normCompare(d) === reqKey);
    if (!hit) {
      return { ok: false, status: 403, reason: "workspace_not_allowed", error: "所选工作区不在电脑当前已授权预览项目范围内" };
    }
    targetDirs = [hit];
    matchedWorkspaceDir = hit;
  }

  const collected = [];
  for (let wsIdx = 0; wsIdx < targetDirs.length; wsIdx += 1) {
    const wsDir = targetDirs[wsIdx];
    const manifest = readWorkspaceVersionsManifest(wsDir);
    if (!manifest) continue;
    const workspaceName = resolveHumanProjectName(wsDir, { exoHome });
    for (let idx = 0; idx < manifest.versions.length; idx += 1) {
      const v = manifest.versions[idx];
      const versionId = typeof v?.versionId === "string" ? v.versionId.trim() : "";
      if (!versionId) continue;
      const resolvedFiles = resolveVersionPreviewFiles(manifest.realWs, v);
      if (resolvedFiles.length === 0) continue;

      const kind = inferPreviewKind(v.kind, v.filePath, resolvedFiles);
      const primary = resolvedFiles[0];
      const label = (typeof v.label === "string" && v.label.trim()) ? v.label.trim().slice(0, 160) : primary.label;
      let latestFileMtimeIso = primary.mtimeIso;
      let latestFileMtimeMs = parseRegisteredMs(primary.mtimeIso, "");
      for (let fi = 1; fi < resolvedFiles.length; fi += 1) {
        const ms = parseRegisteredMs(resolvedFiles[fi].mtimeIso, "");
        if (ms > latestFileMtimeMs) {
          latestFileMtimeMs = ms;
          latestFileMtimeIso = resolvedFiles[fi].mtimeIso;
        }
      }
      const rawRegisteredCandidates = [v.registeredAt, v.createdAt, v.updatedAt];
      let registeredAt = "";
      let registeredMs = 0;
      for (const cand of rawRegisteredCandidates) {
        const ms = parseRegisteredMs(cand, "");
        if (ms > 0) {
          registeredAt = String(cand).trim();
          registeredMs = ms;
          break;
        }
      }
      if (!registeredAt) {
        registeredAt = latestFileMtimeIso;
        registeredMs = latestFileMtimeMs;
      }

      if (typeof onFileIndexed === "function") {
        for (const f of resolvedFiles) {
          onFileIndexed({
            fileId: f.fileId,
            realPath: f.realPath,
            workspaceDir: manifest.realWs,
            workspaceName,
            versionId,
            kind,
            label: f.label,
          });
        }
      }

      collected.push({
        versionId,
        label,
        kind,
        workspaceDir: manifest.realWs,
        workspaceName,
        registeredAt,
        isCurrent: Boolean(manifest.currentVersionId && versionId === manifest.currentVersionId),
        isApproved: Boolean(manifest.approvedVersionId && versionId === manifest.approvedVersionId),
        primaryFileId: primary.fileId,
        primaryName: primary.name,
        primaryMime: primary.mime,
        primarySize: primary.size,
        isHtml: primary.isHtml,
        isImage: primary.isImage,
        isPdf: primary.isPdf,
        files: resolvedFiles.map(({ realPath: _r, mtimeIso: _m, ...publicFile }) => publicFile),
        _registeredMs: registeredMs,
        _wsOrder: wsIdx,
        _order: idx,
      });
    }
  }

  collected.sort((a, b) => {
    if (b._registeredMs !== a._registeredMs) return b._registeredMs - a._registeredMs;
    if (b.isCurrent !== a.isCurrent) return b.isCurrent ? 1 : -1;
    if (b.isApproved !== a.isApproved) return b.isApproved ? 1 : -1;
    if (a._wsOrder === b._wsOrder) return b._order - a._order;
    return a._wsOrder - b._wsOrder;
  });

  const max = Math.min(MAX_PREVIEW_LIMIT, Math.max(1, Math.floor(Number(limit)) || DEFAULT_PREVIEW_LIMIT));
  return {
    ok: true,
    workspaceDir: matchedWorkspaceDir,
    items: collected.slice(0, max).map(({ _registeredMs: _t, _wsOrder: _w, _order: _o, ...rest }) => rest),
  };
}

let winShellFoldersCache = { expiresAt: 0, value: null };

function lookupEnvCaseInsensitive(env, varName) {
  if (!env || typeof env !== "object") return undefined;
  if (typeof env[varName] === "string") return env[varName];
  const target = String(varName).toLowerCase();
  for (const [k, v] of Object.entries(env)) {
    if (k.toLowerCase() === target && typeof v === "string") return v;
  }
  return undefined;
}

function expandWindowsEnvVars(rawPath, env = process.env) {
  if (typeof rawPath !== "string") return "";
  const trimmed = rawPath.trim().replace(/^"+|"+$/g, "");
  if (!trimmed) return "";
  const expanded = trimmed.replace(/%([^%]+)%/g, (full, name) => {
    const val = lookupEnvCaseInsensitive(env, name);
    return typeof val === "string" && val.length > 0 ? val : full;
  });
  // Unresolved %VAR% placeholder means the path cannot be safely resolved
  if (/%[^%]+%/.test(expanded)) return "";
  return expanded;
}

export function parseWindowsUserShellFolders(rawOutput, env = process.env) {
  const buckets = { desktop: [], downloads: [], documents: [] };
  if (typeof rawOutput !== "string" || !rawOutput.trim()) return buckets;

  const ranked = { desktop: [], downloads: [], documents: [] };
  for (const rawLine of rawOutput.split(/\r?\n/)) {
    const match = /^\s+(.+?)\s+REG_(?:EXPAND_)?SZ\s+(.+?)\s*$/i.exec(rawLine);
    if (!match) continue;
    const keyName = match[1].trim().toLowerCase();
    const spec = WIN_SHELL_FOLDER_VALUE_MAP[keyName];
    if (!spec) continue;
    const expanded = expandWindowsEnvVars(match[2], env);
    if (!expanded) continue;
    ranked[spec.category].push({ rank: spec.rank, dir: expanded });
  }

  for (const category of Object.keys(buckets)) {
    ranked[category].sort((a, b) => a.rank - b.rank);
    const seen = new Set();
    for (const item of ranked[category]) {
      const key = item.dir.replace(/[\\/]+$/, "").toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      buckets[category].push(item.dir);
    }
  }
  return buckets;
}

function decodeRegQueryBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length === 0) return "";
  const utf8 = buf.toString("utf8");
  if (!utf8.includes("\uFFFD")) return utf8;
  try {
    return new TextDecoder("gb18030").decode(buf);
  } catch {
    return utf8;
  }
}

export function readWindowsUserShellFolders({ env = process.env, forceRefresh = false } = {}) {
  const empty = { desktop: [], downloads: [], documents: [] };
  if (process.platform !== "win32") return empty;
  const now = Date.now();
  if (!forceRefresh && winShellFoldersCache.value && now < winShellFoldersCache.expiresAt) {
    return winShellFoldersCache.value;
  }

  let rawOutput = "";
  try {
    const comSpec = (typeof process.env.ComSpec === "string" && process.env.ComSpec.trim())
      ? process.env.ComSpec.trim()
      : "cmd.exe";
    rawOutput = execFileSync(
      comSpec,
      ["/d", "/c", `chcp 65001 >nul 2>nul & reg query "${WIN_USER_SHELL_FOLDERS_KEY}"`],
      {
        encoding: "utf8",
        windowsHide: true,
        windowsVerbatimArguments: true,
        timeout: 2500,
        maxBuffer: 256 * 1024,
      },
    );
  } catch {
    try {
      const buf = execFileSync(
        "reg.exe",
        ["query", WIN_USER_SHELL_FOLDERS_KEY],
        { windowsHide: true, timeout: 2500, maxBuffer: 256 * 1024 },
      );
      rawOutput = decodeRegQueryBuffer(buf);
    } catch {
      winShellFoldersCache = { expiresAt: now + WIN_SHELL_FOLDERS_FAIL_TTL_MS, value: empty };
      return empty;
    }
  }

  const parsed = parseWindowsUserShellFolders(rawOutput, env);
  winShellFoldersCache = { expiresAt: now + WIN_SHELL_FOLDERS_CACHE_TTL_MS, value: parsed };
  return parsed;
}

function isSafePersonalShellDir(rawDir, homeDir, { allowInsideTempForTest = false } = {}) {
  if (typeof rawDir !== "string") return "";
  const trimmed = rawDir.trim();
  if (!trimmed || trimmed.includes("\0")) return "";
  if (/^\\\\/.test(trimmed) || /^\/\//.test(trimmed)) return "";
  if (trimmed.split(/[\\/]+/).includes("..")) return "";
  if (!isAbsolute(trimmed)) return "";
  if (!existsSync(trimmed)) return "";
  let real;
  try {
    const st = lstatSync(trimmed);
    if (st.isSymbolicLink() || !st.isDirectory()) return "";
    real = realpathSync(trimmed);
  } catch {
    return "";
  }
  if (isForbiddenSystemOrRootDir(real)) return "";
  const posix = real.replace(/\\/g, "/").replace(/\/+$/, "");
  if (FORBIDDEN_SIBLING_PARENT_RE.test(posix)) return "";
  if (homeDir && normCompare(real) === normCompare(homeDir)) return "";
  let realTmp = "";
  try {
    realTmp = safeRealpath(tmpdir());
  } catch { /* ignore */ }
  if (realTmp && normCompare(real) === normCompare(realTmp)) return "";

  const insideTmp = Boolean(realTmp && isInsideRoot(real, realTmp));
  if (insideTmp) {
    if (!allowInsideTempForTest) return "";
    // Still enforce sensitive-segment filtering on the path relative to OS temp root.
    const relFromTmp = `/${relative(realTmp, real).replace(/\\/g, "/")}`;
    if (SENSITIVE_PERSONAL_DIR_RE.test(relFromTmp)) return "";
  } else if (SENSITIVE_PERSONAL_DIR_RE.test(posix)) {
    return "";
  }
  return real;
}

export function resolveApprovedRoots({
  workspaceDirs = [],
  extraRoots = [],
  homeDir = "",
  platform = process.platform,
  readWindowsShellFolders = null,
  env = process.env,
} = {}) {
  const explicitHomeDir = typeof homeDir === "string" && homeDir.trim() ? resolve(homeDir.trim()) : "";
  const home = explicitHomeDir || homedir();

  let redirected = { desktop: [], downloads: [], documents: [] };
  const hasCustomReader = typeof readWindowsShellFolders === "function";
  const shouldProbeHostWinShell = platform === "win32"
    && (!explicitHomeDir || normCompare(explicitHomeDir) === normCompare(homedir()));
  if (hasCustomReader) {
    try {
      const probed = readWindowsShellFolders({ homeDir: home, env });
      if (probed && typeof probed === "object") {
        redirected = {
          desktop: Array.isArray(probed.desktop) ? probed.desktop : [],
          downloads: Array.isArray(probed.downloads) ? probed.downloads : [],
          documents: Array.isArray(probed.documents) ? probed.documents : [],
        };
      }
    } catch { /* graceful fallback */ }
  } else if (shouldProbeHostWinShell) {
    redirected = readWindowsUserShellFolders({ env });
  }

  const safeRedirected = (dirs, label, priority) => {
    const valid = [];
    for (const d of Array.isArray(dirs) ? dirs : []) {
      const safe = isSafePersonalShellDir(d, home, { allowInsideTempForTest: hasCustomReader });
      if (safe) valid.push({ dir: safe, label, priority });
    }
    return valid;
  };

  const raw = [
    ...(Array.isArray(workspaceDirs) ? workspaceDirs : []).map((d) => ({
      dir: String(d || ""),
      label: `项目 · ${basename(String(d || "")) || "工作区"}`,
      priority: 1,
    })),
    ...(Array.isArray(extraRoots) ? extraRoots : []).map((d, i) => {
      const dir = typeof d === "string" ? d : String(d?.dir || "");
      const label = (d && typeof d === "object" && typeof d.label === "string" && d.label.trim())
        ? d.label.trim()
        : (basename(dir) || "目录");
      return { dir, label, priority: 2 + i };
    }),
    ...safeRedirected(redirected.desktop, "桌面", 3),
    { dir: join(home, "Desktop"), label: "桌面", priority: 3 },
    ...safeRedirected(redirected.downloads, "下载", 4),
    { dir: join(home, "Downloads"), label: "下载", priority: 4 },
    ...safeRedirected(redirected.documents, "文档", 5),
    { dir: join(home, "Documents"), label: "文档", priority: 5 },
  ];

  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (!item.dir || !existsSync(item.dir)) continue;
    const real = safeRealpath(item.dir);
    const key = normCompare(real);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ dir: real, label: item.label, priority: item.priority });
  }
  return out;
}

export function createMobileFileShare(opts = {}) {
  const getWorkspaceDirs = typeof opts.getWorkspaceDirs === "function" ? opts.getWorkspaceDirs : () => [];
  const explicitHomeDir = typeof opts.homeDir === "string" && opts.homeDir.trim() ? resolve(opts.homeDir.trim()) : "";
  const home = explicitHomeDir || homedir();
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? opts.exoHome.trim() : "";
  const resolvedPreviewExoHome = resolvePreviewLedgerExoHome({ exoHome, homeDir: explicitHomeDir });
  const extraRoots = Array.isArray(opts.extraRoots) ? opts.extraRoots : [];
  const platform = typeof opts.platform === "string" && opts.platform ? opts.platform : process.platform;
  const readWindowsShellFolders = typeof opts.readWindowsShellFolders === "function" ? opts.readWindowsShellFolders : null;
  const maxScanMsPerRoot = Number.isFinite(Number(opts.maxScanMsPerRoot)) && Number(opts.maxScanMsPerRoot) > 0
    ? Math.floor(Number(opts.maxScanMsPerRoot))
    : MAX_SCAN_MS_PER_ROOT;
  const idToPath = new Map();
  const previewIdToEntry = new Map();

  function getNormalizedWorkspaceDirs() {
    const raw = getWorkspaceDirs();
    return normalizeWorkspaceDirList(Array.isArray(raw) ? raw : []);
  }

  function getAuthorizedPreviewDirs() {
    return resolveAuthorizedPreviewWorkspaces({
      workspaceDirs: getNormalizedWorkspaceDirs(),
      exoHome: resolvedPreviewExoHome,
    });
  }

  function indexPreviewEntry(entry) {
    if (!entry?.fileId || !entry?.realPath) return;
    if (previewIdToEntry.size > 4096) {
      const oldest = previewIdToEntry.keys().next().value;
      if (oldest) previewIdToEntry.delete(oldest);
    }
    previewIdToEntry.set(entry.fileId, entry);
  }

  function listPushedPreviewsForMobile({ workspaceDir = "", limit = DEFAULT_PREVIEW_LIMIT } = {}) {
    return listPushedPreviews({
      workspaceDirs: getNormalizedWorkspaceDirs(),
      workspaceDir,
      limit,
      exoHome: resolvedPreviewExoHome,
      onFileIndexed: indexPreviewEntry,
    });
  }

  function readPreviewFileForMobile(cleanId) {
    const allowedDirs = getAuthorizedPreviewDirs();
    const allowedKeySet = new Set(allowedDirs.map((d) => normCompare(d)));
    let entry = previewIdToEntry.get(cleanId);
    if (!entry || !allowedKeySet.has(normCompare(entry.workspaceDir))) {
      // Rebuild index from all authorized preview workspaces (handles restarts and cross-route calls).
      listPushedPreviews({
        workspaceDirs: allowedDirs,
        limit: MAX_PREVIEW_LIMIT,
        exoHome: resolvedPreviewExoHome,
        includeLedger: false,
        includeSessionCache: false,
        includeSiblings: false,
        onFileIndexed: indexPreviewEntry,
      });
      entry = previewIdToEntry.get(cleanId);
    }
    if (!entry || !allowedKeySet.has(normCompare(entry.workspaceDir))) {
      return { ok: false, status: 404, reason: "file_not_found", error: "未找到该预览成品文件，请先刷新电脑推送列表" };
    }

    const checked = resolveContainedNoSymlink(entry.workspaceDir, entry.realPath, { allowDirectory: false });
    if (!checked) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "该预览文件路径不在允许读取的目录范围内" };
    }
    const ext = extname(checked.realPath).toLowerCase();
    const mime = PREVIEW_EXT_MIME[ext];
    if (!mime) {
      return { ok: false, status: 403, reason: "unsupported_file_type", error: `暂不支持经手机直传该预览文件类型：${ext || "(无后缀)"}` };
    }
    if (checked.stat.size > MAX_FILE_BYTES) {
      return {
        ok: false,
        status: 413,
        reason: "file_too_large",
        error: `预览文件体积 ${(checked.stat.size / (1024 * 1024)).toFixed(1)} MB 超出单次加密传输上限 12 MB`,
      };
    }

    let outBuf = readFileSync(checked.realPath);
    let inlinedAssetCount;
    const isHtml = HTML_EXTS.has(ext);
    if (isHtml) {
      const inlined = inlineHtmlPreviewAssets(outBuf, {
        htmlRealPath: checked.realPath,
        workspaceDir: entry.workspaceDir,
        maxImageBytes: MAX_INLINE_IMAGE_BYTES,
        maxTotalBytes: MAX_FILE_BYTES,
      });
      outBuf = inlined.buffer;
      inlinedAssetCount = inlined.inlinedCount;
    }
    if (outBuf.length > MAX_FILE_BYTES) {
      return {
        ok: false,
        status: 413,
        reason: "file_too_large",
        error: `内联后的预览体积 ${(outBuf.length / (1024 * 1024)).toFixed(1)} MB 超出单次加密传输上限 12 MB`,
      };
    }

    const sha256 = createHash("sha256").update(outBuf).digest("hex");
    return {
      ok: true,
      fileId: cleanId,
      name: basename(checked.realPath),
      ext,
      mime,
      size: outBuf.length,
      sha256,
      folderLabel: `项目 · ${entry.workspaceName || basename(entry.workspaceDir) || "工作区"}`,
      workspaceDir: entry.workspaceDir,
      versionId: entry.versionId,
      modifiedAt: checked.stat.mtime.toISOString(),
      isImage: PREVIEW_IMAGE_EXTS.has(ext),
      isPdf: ext === ".pdf",
      isHtml,
      ...(inlinedAssetCount !== undefined ? { inlinedAssetCount } : {}),
      dataB64: outBuf.toString("base64"),
    };
  }

  function getApprovedRoots() {
    return resolveApprovedRoots({
      workspaceDirs: Array.isArray(getWorkspaceDirs()) ? getWorkspaceDirs() : [],
      extraRoots,
      homeDir: explicitHomeDir,
      platform,
      readWindowsShellFolders,
    });
  }

  function scanRoot(rootObj, results, seenPaths) {
    let dirsVisited = 0;
    const rootResults = [];
    const startedAt = Date.now();
    const rootNorm = normCompare(rootObj.dir);
    const sep = process.platform === "win32" ? "\\" : "/";
    const isInsideNorm = (candNorm) => Boolean(candNorm && rootNorm && (candNorm === rootNorm || candNorm.startsWith(`${rootNorm}${sep}`)));

    // Layered breadth-first scan with global per-level recency sorting:
    // ensures recently modified files 2~4 levels deep (even under older top-level folders,
    // since Windows does not propagate child mtimes upward) surface before stale archives
    // while keeping directory count and wall-clock time strictly bounded.
    let currentLevel = [{ dir: rootObj.dir, depth: 0, dirMtime: Infinity }];
    while (currentLevel.length > 0 && dirsVisited < MAX_DIRS_PER_ROOT) {
      const nextLevel = [];
      for (const node of currentLevel) {
        if (dirsVisited >= MAX_DIRS_PER_ROOT) break;
        if (dirsVisited >= 8 && Date.now() - startedAt >= maxScanMsPerRoot) break;
        dirsVisited += 1;

        let entries;
        try {
          entries = readdirSync(node.dir, { withFileTypes: true });
        } catch {
          continue;
        }
        const localSubdirs = [];
        const maxFilesHere = node.depth === 0 ? MAX_FILES_PER_DIR_ROOT : MAX_FILES_PER_DIR_SUB;
        let filesInDir = 0;
        for (const ent of entries) {
          const name = ent.name;
          if (!name || name.startsWith(".") || SKIP_DIR_NAMES.has(name)) {
            continue;
          }
          if (ent.isSymbolicLink()) continue;
          const full = join(node.dir, name);
          if (ent.isDirectory()) {
            if (node.depth < MAX_SCAN_DEPTH) {
              let dirMtime = 0;
              try { dirMtime = statSync(full).mtimeMs || 0; } catch {}
              localSubdirs.push({ dir: full, depth: node.depth + 1, dirMtime });
            }
            continue;
          }
          if (!ent.isFile() || filesInDir >= maxFilesHere) continue;
          const ext = extname(name).toLowerCase();
          const mime = ALLOWED_EXT_MIME[ext];
          if (!mime) continue;
          let st;
          try {
            st = statSync(full);
          } catch {
            continue;
          }
          if (!st.isFile() || st.size <= 0 || st.size > MAX_FILE_BYTES) continue;
          const real = resolve(full);
          const normKey = process.platform === "win32" ? real.replace(/[\\/]+$/, "").toLowerCase() : real.replace(/[\\/]+$/, "");
          if (!isInsideNorm(normKey)) continue;
          if (seenPaths.has(normKey)) continue;
          seenPaths.add(normKey);
          filesInDir += 1;
          const fileId = makeFileId(real);
          idToPath.set(fileId, real);
          const isImage = IMAGE_EXTS.has(ext);
          const isPdf = ext === ".pdf";
          const isDoc = !isImage && !isPdf;
          const parentName = basename(node.dir);
          const displayFolder = node.depth > 0 && parentName && parentName !== rootObj.label
            ? `${rootObj.label} / ${parentName}`
            : rootObj.label;
          rootResults.push({
            fileId,
            name,
            ext,
            mime,
            size: st.size,
            modifiedAt: st.mtime.toISOString(),
            modifiedMs: st.mtimeMs,
            folderLabel: displayFolder,
            priority: rootObj.priority,
            isImage,
            isPdf,
            isDoc,
            previewable: isImage || isPdf || ext === ".md" || ext === ".txt" || ext === ".csv" || ext === ".json" || ext === ".log",
          });
        }

        if (localSubdirs.length > 0) {
          localSubdirs.sort((a, b) => b.dirMtime - a.dirMtime);
          const maxBranch = node.depth === 0 ? 32 : 16;
          for (const sd of localSubdirs.slice(0, maxBranch)) {
            nextLevel.push(sd);
          }
        }
      }

      if (dirsVisited >= 8 && Date.now() - startedAt >= maxScanMsPerRoot) break;
      if (nextLevel.length === 0) break;
      nextLevel.sort((a, b) => b.dirMtime - a.dirMtime);
      const nextDepth = nextLevel[0].depth;
      const levelCap = SCAN_LEVEL_CAPS[nextDepth] ?? 16;
      currentLevel = nextLevel.slice(0, levelCap);
    }

    if (rootResults.length > MAX_ENTRIES_PER_ROOT) {
      rootResults.sort((a, b) => b.modifiedMs - a.modifiedMs);
      for (const item of rootResults.slice(0, MAX_ENTRIES_PER_ROOT)) results.push(item);
    } else {
      for (const item of rootResults) results.push(item);
    }
  }

  function listRecentFiles({ query = "", limit = 24, kind = "" } = {}) {
    const roots = getApprovedRoots();
    const results = [];
    const seenPaths = new Set();
    for (const r of roots) scanRoot(r, results, seenPaths);

    const q = String(query || "").trim().toLowerCase();
    const k = String(kind || "").trim().toLowerCase();
    let filtered = results;
    if (q) {
      filtered = filtered.filter(
        (f) => f.name.toLowerCase().includes(q) || f.folderLabel.toLowerCase().includes(q) || f.ext.includes(q),
      );
    }
    if (k === "pdf") filtered = filtered.filter((f) => f.isPdf);
    else if (k === "image") filtered = filtered.filter((f) => f.isImage);
    else if (k === "doc" || k === "document") filtered = filtered.filter((f) => f.isDoc);
    else if (k === "chemsmith") filtered = filtered.filter((f) => f.folderLabel.toLowerCase().includes("chemsmith") || f.name.toLowerCase().includes("chem") || f.name.toLowerCase().includes("scheme"));

    filtered.sort((a, b) => {
      const timeDiff = b.modifiedMs - a.modifiedMs;
      if (Math.abs(timeDiff) > 60_000) return timeDiff;
      return a.priority - b.priority;
    });

    const max = Math.min(50, Math.max(1, Number(limit) || 24));
    return {
      ok: true,
      count: Math.min(max, filtered.length),
      totalMatched: filtered.length,
      files: filtered.slice(0, max).map(({ modifiedMs: _m, priority: _p, ...rest }) => rest),
    };
  }

  function readFileForMobile({ fileId = "", filePath = "" } = {}) {
    const cleanId = String(fileId || "").trim();
    const rawPath = String(filePath || "").trim();

    if (cleanId && cleanId.startsWith("pv-")) {
      return readPreviewFileForMobile(cleanId);
    }

    const roots = getApprovedRoots();
    let resolvedPath = "";
    if (cleanId) {
      if (!idToPath.has(cleanId)) {
        // Refresh index once in case server restarted
        listRecentFiles({ limit: 50 });
      }
      resolvedPath = idToPath.get(cleanId) || "";
      if (!resolvedPath) {
        return { ok: false, status: 404, reason: "file_not_found", error: "未找到该文件，请先刷新电脑文件列表" };
      }
    } else if (rawPath) {
      resolvedPath = safeRealpath(rawPath);
    } else {
      return { ok: false, status: 400, reason: "missing_file_id", error: "请提供 fileId 或文件路径" };
    }

    const allowedRoot = roots.find((r) => isInsideRoot(resolvedPath, r.dir));
    if (!allowedRoot) {
      return { ok: false, status: 403, reason: "path_not_allowed", error: "该文件路径不在允许共享的目录范围内" };
    }
    if (!existsSync(resolvedPath)) {
      return { ok: false, status: 404, reason: "file_not_found", error: "目标文件不存在或已移动" };
    }
    const ext = extname(resolvedPath).toLowerCase();
    const mime = ALLOWED_EXT_MIME[ext];
    if (!mime) {
      return { ok: false, status: 403, reason: "unsupported_file_type", error: `暂不支持经手机直传该文件类型：${ext || "(无后缀)"}` };
    }
    let st;
    try {
      st = statSync(resolvedPath);
    } catch {
      return { ok: false, status: 404, reason: "stat_failed", error: "无法读取文件信息" };
    }
    if (!st.isFile()) {
      return { ok: false, status: 400, reason: "not_a_file", error: "目标不是普通文件" };
    }
    if (st.size > MAX_FILE_BYTES) {
      return {
        ok: false,
        status: 413,
        reason: "file_too_large",
        error: `文件体积 ${(st.size / (1024 * 1024)).toFixed(1)} MB 超出单次加密传输上限 12 MB`,
      };
    }

    const buf = readFileSync(resolvedPath);
    const sha256 = createHash("sha256").update(buf).digest("hex");
    const fid = makeFileId(resolvedPath);
    idToPath.set(fid, resolvedPath);

    return {
      ok: true,
      fileId: fid,
      name: basename(resolvedPath),
      ext,
      mime,
      size: buf.length,
      sha256,
      folderLabel: allowedRoot.label,
      modifiedAt: st.mtime.toISOString(),
      isImage: IMAGE_EXTS.has(ext),
      isPdf: ext === ".pdf",
      isHtml: HTML_EXTS.has(ext),
      dataB64: buf.toString("base64"),
    };
  }

  return { listRecentFiles, listPushedPreviews: listPushedPreviewsForMobile, readFileForMobile, getApprovedRoots };
}

export function mountMobileFileShareRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountMobileFileShareRoutes requires WebServer.register()");
  }
  const { checkAccess = () => ({ ok: true, status: 200 }), readJsonBody, sendJson } = opts;
  const service = createMobileFileShare(opts);

  const reg = (path, methods, handler) => webServer.register({
    kind: "exact",
    path,
    methods,
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error }); return; }
      return handler(req, res);
    },
  });

  const disposers = [
    reg("/api/exoskeleton/mobile/files/recent", ["GET", "POST"], async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      let body = {};
      if ((req.method || "GET").toUpperCase() === "POST" && readJsonBody) {
        body = await readJsonBody(req).catch(() => ({}));
      }
      const filters = {
        query: body?.query ?? sp.get("q") ?? "",
        kind: body?.kind ?? sp.get("kind") ?? "",
        limit: body?.limit ?? sp.get("limit") ?? 24,
      };
      const out = service.listRecentFiles(filters);
      if (req.method === "POST" && opts.firstUpgrade && opts.pairedEnvelope?.(req)) {
        await opts.firstUpgrade.include(out, filters);
      }
      sendJson(res, 200, out);
    }),
    reg("/api/exoskeleton/mobile/files/download", ["GET", "POST"], async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      let body = {};
      if ((req.method || "GET").toUpperCase() === "POST" && readJsonBody) {
        body = await readJsonBody(req).catch(() => ({}));
      }
      if (typeof body?.fileId === "string" && body.fileId.startsWith("sm-upgrade-")) {
        if (req.method !== "POST" || !opts.firstUpgrade || !opts.pairedEnvelope?.(req)) {
          sendJson(res, 403, { ok: false, error: "首次更新仅对已配对的加密手机开放。" }); return;
        }
        const result = await opts.firstUpgrade.download(body);
        sendJson(res, result.ok ? 200 : result.status, result); return;
      }
      const out = service.readFileForMobile({
        fileId: body.fileId ?? body.id ?? sp.get("fileId") ?? sp.get("id") ?? "",
        filePath: body.filePath ?? body.path ?? "",
      });
      sendJson(res, out.ok ? 200 : (out.status || 400), out);
    }),
  ];

  return {
    ...service,
    dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch {} } },
  };
}
