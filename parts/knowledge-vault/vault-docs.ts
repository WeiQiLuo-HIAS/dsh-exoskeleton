/** Safe whole-document file listing, reading, and distillation I/O for knowledge-vault mounts. */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve } from "node:path";

export const MEMORY_SOURCE = "builtin.memory";
export interface VaultFileEntry { path: string; title: string; ext: string; size: number }
export interface VaultDocResult { mountId: string; path: string; title: string; content: string; truncated: boolean; totalChars: number }
export interface VaultSaveResult { mountId: string; path: string; fullPath: string; title: string; bytes: number }
export interface VaultDirMountLike { id: string; name: string; dir: string; overviewFile?: string; enabled?: boolean }

const LIST_EXT_RE = /\.(md|txt|json|csv|png|jpe?g|webp)$/i;
const BINARY_EXT_RE = /\.(png|jpe?g|webp)$/i;
const SAVE_EXT_RE = /\.(md|txt)$/i;
const SKIP_DIRS = new Set(["node_modules", ".git"]);

export const clipText = (text: string, max: number): string =>
  max <= 0 ? "" : text.length <= max ? text : max === 1 ? "…" : `${text.slice(0, max - 1)}…`;

export function readTextFile(path: string): string | undefined {
  try { return readFileSync(path, "utf8").replace(/^\uFEFF/, ""); } catch { return undefined; }
}

export function extractDocTitle(text: string, fallback: string): string {
  const first = text.split(/\r?\n/, 1)[0]?.trim() ?? "";
  return first.startsWith("#") ? first.replace(/^#+\s*/, "").trim() || fallback : fallback;
}

export function walkFiles(dir: string, visit: (full: string, rel: string) => boolean | void, rel = ""): boolean {
  try {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.isDirectory() && SKIP_DIRS.has(entry.name)) continue;
      const full = join(dir, entry.name);
      const next = rel ? `${rel}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { if (walkFiles(full, visit, next) === false) return false; }
      else if (entry.isFile() && visit(full, next) === false) return false;
    }
  } catch { /* missing directory */ }
  return true;
}

export function detectOverviewFile(dir: string, explicit?: string): string | undefined {
  if (typeof explicit === "string" && explicit.trim()) return explicit.trim().replace(/\\/g, "/");
  try {
    const files = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort((a, b) => a.localeCompare(b));
    return files.find((f) => /^00_.*\.md$/i.test(f)) ?? files.find((f) => /^readme\.md$/i.test(f)) ?? files.find((f) => /^index\.md$/i.test(f));
  } catch { return undefined; }
}

function resolveSafeInside(baseDir: string, relPath: string): { full: string; rel: string; realRel: string } {
  const raw = relPath.trim().replace(/\\/g, "/");
  if (!raw || raw.includes("\0") || raw.startsWith("/") || /^[a-zA-Z]:/.test(raw) || isAbsolute(raw)) {
    throw new Error(`路径越界或非法相对路径：${relPath}`);
  }
  const base = resolve(baseDir), full = resolve(base, raw);
  const rel = relative(base, full).replace(/\\/g, "/");
  if (!rel || rel === "." || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) throw new Error(`路径逃逸被拒绝：${relPath}`);
  let realRel = rel;
  if (existsSync(base) && existsSync(full)) {
    realRel = relative(realpathSync(base), realpathSync(full)).replace(/\\/g, "/");
    if (!realRel || realRel === ".." || realRel.startsWith("../") || isAbsolute(realRel)) throw new Error(`符号链接路径逃逸被拒绝：${relPath}`);
  }
  return { full, rel, realRel };
}

export function listVaultFiles(mount: { dir: string }, maxFiles = 60): VaultFileEntry[] {
  const limit = Math.max(1, Math.floor(maxFiles) || 60);
  const out: VaultFileEntry[] = [];
  walkFiles(mount.dir, (full, rel) => {
    if (out.length >= limit) return false;
    if (!LIST_EXT_RE.test(rel)) return;
    const ext = extname(rel).toLowerCase();
    let size = 0;
    try { size = statSync(full).size; } catch { /* ignore */ }
    const fallback = basename(rel, ext);
    out.push({ path: rel, title: ext === ".md" ? extractDocTitle(readTextFile(full) ?? "", fallback) : fallback, ext, size });
    return out.length < limit;
  });
  return out;
}

export function listBuiltinMemoryFiles(memoryDir: string, maxFiles = 60): VaultFileEntry[] {
  const out: VaultFileEntry[] = [];
  const userPath = join(memoryDir, "USER.md");
  if (existsSync(userPath)) {
    try {
      out.push({ path: "USER.md", title: extractDocTitle(readTextFile(userPath) ?? "", "USER"), ext: ".md", size: statSync(userPath).size });
    } catch { /* ignore */ }
  }
  for (const sub of ["wiki", "lessons"] as const) {
    if (out.length >= maxFiles) break;
    for (const f of listVaultFiles({ dir: join(memoryDir, sub) }, maxFiles - out.length)) {
      out.push({ ...f, path: `${sub}/${f.path}` });
    }
  }
  return out.slice(0, maxFiles);
}

export function readVaultDoc(
  mounts: readonly VaultDirMountLike[],
  memoryDir: string,
  mountId: string,
  relPath?: string,
  maxChars = 24_000,
): VaultDocResult {
  const cleanId = (mountId || "").trim();
  if (!cleanId) throw new Error("readVaultDoc 需要提供 mountId");
  const limit = Math.max(256, Math.floor(maxChars) || 24_000);
  let baseDir: string;
  let targetRel = (relPath ?? "").trim().replace(/\\/g, "/");
  if (cleanId === MEMORY_SOURCE) {
    baseDir = memoryDir;
    if (!targetRel) {
      const firstWiki = listVaultFiles({ dir: join(memoryDir, "wiki") }, 1)[0];
      targetRel = existsSync(join(memoryDir, "USER.md")) ? "USER.md" : (firstWiki ? `wiki/${firstWiki.path}` : "USER.md");
    }
  } else {
    const mount = mounts.find((m) => m.id === cleanId);
    if (!mount) throw new Error(`未找到知识或资产挂载项：${cleanId}`);
    if (mount.enabled === false) throw new Error(`知识或资产挂载项已停用：${cleanId}`);
    baseDir = mount.dir;
    if (!targetRel) {
      targetRel = detectOverviewFile(mount.dir, mount.overviewFile)
        ?? listVaultFiles(mount, 30).find((f) => /\.(md|txt)$/i.test(f.path))?.path ?? "";
      if (!targetRel) throw new Error(`挂载目录「${mount.name}」下未找到可读取的总览或文本文档`);
    }
  }
  if (targetRel.includes(":") || targetRel.split("/").some(part => /^\.\.\s*$/.test(part))) {
    throw new Error("路径越界或非法相对路径");
  }
  const { full, rel, realRel } = resolveSafeInside(baseDir, targetRel);
  if (cleanId === MEMORY_SOURCE && ![rel, realRel].every(p => /^(?:USER\.md|(?:wiki|lessons)\/.+)$/.test(p))) {
    throw new Error("builtin.memory 仅允许读取 USER.md、wiki/* 或 lessons/*");
  }
  if (!existsSync(full) || !statSync(full).isFile()) throw new Error(`文档不存在：${cleanId}/${rel}`);
  if (BINARY_EXT_RE.test(full)) {
    return { mountId: cleanId, path: rel, title: basename(full), content: `[图片资产文件：${rel}，大小 ${statSync(full).size} 字节]`, truncated: false, totalChars: 0 };
  }
  let raw: string;
  try { raw = new TextDecoder("utf-8", { fatal: true }).decode(readFileSync(full)); }
  catch { throw new Error(`无法读取 UTF-8 文档：${cleanId}/${rel}`); }
  const title = extractDocTitle(raw, basename(full).replace(/\.[^.]+$/, ""));
  const truncated = raw.length > limit;
  const content = truncated ? raw.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") : raw;
  return { mountId: cleanId, path: rel, title, content, truncated, totalChars: raw.length };
}

export function saveVaultDoc(
  mounts: readonly VaultDirMountLike[],
  memoryDir: string,
  mountId: string,
  relPath: string,
  content: string,
): VaultSaveResult {
  const cleanId = (mountId || MEMORY_SOURCE).trim() || MEMORY_SOURCE;
  const rawPath = (relPath || "").trim().replace(/\\/g, "/");
  if (!rawPath || !SAVE_EXT_RE.test(rawPath)) throw new Error("沉淀文档仅支持 .md 或 .txt 相对路径");
  if (typeof content !== "string" || !content.trim()) throw new Error("沉淀文档内容 content 不能为空");
  let baseDir: string, innerRel = rawPath, prefix = "";
  if (cleanId === MEMORY_SOURCE) {
    baseDir = join(memoryDir, "wiki"); innerRel = rawPath.replace(/^wiki\//i, ""); prefix = "wiki/";
  } else {
    const mount = mounts.find((m) => m.id === cleanId);
    if (!mount) throw new Error(`未找到目标挂载项：${cleanId}`);
    baseDir = mount.dir;
  }
  const { full, rel } = resolveSafeInside(baseDir, innerRel);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content, "utf8");
  return { mountId: cleanId, path: `${prefix}${rel}`, fullPath: full, title: extractDocTitle(content, basename(full).replace(/\.[^.]+$/, "")), bytes: Buffer.byteLength(content, "utf8") };
}
