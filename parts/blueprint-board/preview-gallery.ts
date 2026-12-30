import { createHash } from "node:crypto";
import { closeSync, existsSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { open } from "node:fs/promises";
import { basename, extname, isAbsolute, relative, resolve, sep } from "node:path";
import type { PreviewItem, PreviewKind } from "../../core/blueprint-reader.ts";

export type { PreviewItem, PreviewKind };

export function buildDefaultPreviewVersionId(filePath?: string): string {
  const clean = typeof filePath === "string" ? filePath.trim() : "";
  const rawName = clean ? basename(clean.replace(/[\\/]+$/, "")) : "";
  const ext = rawName ? extname(rawName) : "";
  const base = ext && rawName.length > ext.length ? rawName.slice(0, -ext.length) : rawName;
  const stem = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28) || "preview";
  const ts = Date.now().toString(36);
  const hash = createHash("sha1")
    .update(`${clean}|${Date.now()}|${Math.random()}`)
    .digest("hex")
    .slice(0, 6);
  return `${stem}-${ts}-${hash}`;
}

const IMAGE_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"]);
const MARKDOWN_EXTS = new Set([".md", ".markdown", ".txt"]);
const TABLE_EXTS = new Set([".csv", ".tsv", ".json"]);
const VALID_KINDS = new Set<PreviewKind>(["web", "images", "markdown", "table"]);
export const MAX_GALLERY_ITEMS = 40;
const MAX_TEXT_BYTES = 65_536, MAX_TABLE_ROWS = 200, MAX_TABLE_COLS = 30;
const naturalSort = (a: string, b: string): number => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

function isContained(rootDir: string, targetPath: string): boolean {
  const a = (process.platform === "win32" ? resolve(rootDir).toLowerCase() : resolve(rootDir));
  const b = (process.platform === "win32" ? resolve(targetPath).toLowerCase() : resolve(targetPath));
  return a === b || b.startsWith(a.endsWith(sep) ? a : `${a}${sep}`);
}

const ALLOWED_WORKBENCH_PREVIEW_PREFIXES = [
  ".workbench/preview/",
  ".workbench/previews/",
  ".workbench/sandbox/",
];

function isSensitiveRel(relPosix: string): boolean {
  const low = relPosix.toLowerCase();
  if (!low || low === ".." || low.startsWith("../")) return true;
  if (low === ".git" || low.startsWith(".git/") || low === ".env" || /(^|\/)\.env($|\.)/.test(low)) return true;
  return low === ".workbench" || (
    low.startsWith(".workbench/")
    && !ALLOWED_WORKBENCH_PREVIEW_PREFIXES.some((prefix) => low.startsWith(prefix))
  );
}

function safeWorkspaceFile(workspaceDir: string, rawPath: string): { abs: string; rel: string } {
  const clean = rawPath.trim();
  const abs = isAbsolute(clean) ? resolve(clean) : resolve(workspaceDir, clean);
  if (!isContained(workspaceDir, abs)) throw new Error(`预览文件路径越出工作区边界：${rawPath}`);
  if (!existsSync(abs)) throw new Error(`预览文件不存在：${rawPath}`);
  const realWs = realpathSync(workspaceDir), realAbs = realpathSync(abs);
  if (!isContained(realWs, realAbs)) throw new Error(`预览文件通过链接越出工作区边界：${rawPath}`);
  const rel = relative(realWs, realAbs).replaceAll("\\", "/");
  if (isSensitiveRel(rel)) throw new Error(`禁止预览敏感路径：${rawPath}`);
  return { abs: realAbs, rel };
}

export function inferPreviewKind(entry: string, items?: PreviewItem[], workspaceDir?: string): PreviewKind {
  if (Array.isArray(items) && items.some((it) => IMAGE_EXTS.has(extname(String(it?.path || "")).toLowerCase()))) return "images";
  const clean = String(entry || "").trim();
  if (!clean || /^https?:\/\//i.test(clean)) return "web";
  const ext = extname(clean).toLowerCase();
  if (IMAGE_EXTS.has(ext)) return "images";
  if (MARKDOWN_EXTS.has(ext)) return "markdown";
  if (TABLE_EXTS.has(ext)) return "table";
  if (workspaceDir) {
    const abs = isAbsolute(clean) ? resolve(clean) : resolve(workspaceDir, clean);
    if (isContained(workspaceDir, abs) && existsSync(abs) && statSync(abs).isDirectory()) {
      if (readdirSync(abs).some((f) => IMAGE_EXTS.has(extname(f).toLowerCase()))) return "images";
    }
  }
  return "web";
}

export function collectPreviewItems(
  workspaceDir: string,
  entry: string,
  explicitItems?: Array<string | PreviewItem>,
): PreviewItem[] | undefined {
  if (Array.isArray(explicitItems) && explicitItems.length > 0) {
    const out: PreviewItem[] = [];
    for (const raw of explicitItems) {
      if (out.length >= MAX_GALLERY_ITEMS) break;
      const rawPath = typeof raw === "string" ? raw : (raw && typeof raw.path === "string" ? raw.path : "");
      if (!rawPath.trim()) continue;
      const checked = safeWorkspaceFile(workspaceDir, rawPath);
      if (!statSync(checked.abs).isFile()) continue;
      const label = typeof raw === "object" && typeof raw?.label === "string" && raw.label.trim() ? raw.label.trim() : basename(checked.rel);
      out.push({ path: checked.rel, label });
    }
    return out.length > 0 ? out : undefined;
  }
  const clean = String(entry || "").trim();
  if (!clean || /^https?:\/\//i.test(clean)) return undefined;
  const checked = safeWorkspaceFile(workspaceDir, clean), st = statSync(checked.abs);
  if (st.isDirectory()) {
    const out: PreviewItem[] = [];
    for (const name of readdirSync(checked.abs).filter((n) => IMAGE_EXTS.has(extname(n).toLowerCase())).sort(naturalSort).slice(0, MAX_GALLERY_ITEMS)) {
      const childAbs = resolve(checked.abs, name);
      if (!statSync(childAbs).isFile()) continue;
      out.push({ path: safeWorkspaceFile(workspaceDir, childAbs).rel, label: name });
    }
    return out.length > 0 ? out : undefined;
  }
  return st.isFile() && IMAGE_EXTS.has(extname(checked.abs).toLowerCase()) ? [{ path: checked.rel, label: basename(checked.rel) }] : undefined;
}

export function preparePreviewRegistration(
  workspaceDir: string,
  rawFile: string,
  rawKind?: string,
  explicitItems?: Array<string | PreviewItem>,
): { filePath: string; kind: PreviewKind; items?: PreviewItem[] } {
  const cleanFile = rawFile.trim();
  if (!cleanFile) throw new Error("注册预览必须提供有效的 filePath");
  if (!/^https?:\/\//i.test(cleanFile)) safeWorkspaceFile(workspaceDir, cleanFile);
  const items = collectPreviewItems(workspaceDir, cleanFile, explicitItems);
  const cleanKind = typeof rawKind === "string" ? rawKind.trim() : "";
  const kind: PreviewKind = VALID_KINDS.has(cleanKind as PreviewKind) ? (cleanKind as PreviewKind) : inferPreviewKind(cleanFile, items, workspaceDir);
  return { filePath: cleanFile, kind, ...(items ? { items } : {}) };
}

function parseDelimited(text: string, sepChar: string): { columns: string[]; rows: string[][]; totalRows: number; truncated: boolean } {
  const allRows: string[][] = [];
  let row: string[] = [], cell = "", inQuote = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuote) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') inQuote = false;
      else cell += ch;
    } else if (ch === '"') inQuote = true;
    else if (ch === sepChar) { row.push(cell.trim()); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      row.push(cell.trim()); cell = "";
      if (row.some((c) => c.length > 0)) allRows.push(row);
      row = [];
    } else cell += ch;
  }
  if (inQuote) throw new Error("未闭合的表格引号");
  if (cell.length > 0 || row.length > 0) { row.push(cell.trim()); if (row.some((c) => c.length > 0)) allRows.push(row); }
  const header = (allRows[0] ?? []).slice(0, MAX_TABLE_COLS), body = allRows.slice(1);
  return { columns: header, rows: body.slice(0, MAX_TABLE_ROWS).map((r) => header.map((_, idx) => r[idx] ?? "")),
    totalRows: body.length, truncated: body.length > MAX_TABLE_ROWS || allRows.some(r => r.length > header.length) };
}

function parseJsonTable(text: string): { columns: string[]; rows: string[][]; totalRows: number; truncated: boolean } {
  const parsed = JSON.parse(text) as unknown;
  const fmt = (v: unknown): string => (v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));
  if (Array.isArray(parsed)) {
    const slice = parsed.slice(0, MAX_TABLE_ROWS);
    const colSet = new Set<string>();
    if (slice.some((r) => r && typeof r === "object" && !Array.isArray(r))) {
      for (const r of slice) if (r && typeof r === "object" && !Array.isArray(r)) for (const k of Object.keys(r as Record<string, unknown>)) colSet.add(k);
      const columns = [...colSet].slice(0, MAX_TABLE_COLS);
      return {
        columns,
        rows: slice.map((r) => columns.map((c) => (r && typeof r === "object" ? fmt((r as Record<string, unknown>)[c]) : fmt(r)))),
        totalRows: parsed.length,
        truncated: parsed.length > MAX_TABLE_ROWS || colSet.size > MAX_TABLE_COLS,
      };
    }
    return { columns: ["序号", "内容"], rows: slice.map((v, i) => [String(i + 1), fmt(v)]), totalRows: parsed.length, truncated: parsed.length > MAX_TABLE_ROWS };
  }
  if (parsed && typeof parsed === "object") {
    const entries = Object.entries(parsed as Record<string, unknown>);
    return { columns: ["项目", "内容"], rows: entries.slice(0, MAX_TABLE_ROWS).map(([k, v]) => [k, fmt(v)]), totalRows: entries.length, truncated: entries.length > MAX_TABLE_ROWS };
  }
  return { columns: ["值"], rows: [[fmt(parsed)]], totalRows: 1, truncated: false };
}

type MetaVersion = { versionId: string; filePath: string; label: string; kind?: PreviewKind; items?: PreviewItem[] };

function describePreview(workspaceDir: string, version: MetaVersion) {
  const kind = version.kind ?? inferPreviewKind(version.filePath, version.items, workspaceDir);
  const base = { ok: true, versionId: version.versionId, label: version.label, kind, filePath: version.filePath };
  if (kind === "images") {
    const items = (version.items?.length ? version.items : collectPreviewItems(workspaceDir, version.filePath)) ?? [];
    return { base: { ...base, items: items.map((it, index) => ({ index, path: it.path, label: it.label || basename(it.path) })) } };
  }
  const path = (kind === "markdown" || kind === "table") ? safeWorkspaceFile(workspaceDir, version.filePath).abs : undefined;
  return { base, path };
}

function textMetadata(base: Record<string, unknown>, path: string, buf: Buffer): Record<string, unknown> {
  const truncated = buf.length > MAX_TEXT_BYTES;
  // A cut may land in the middle of a multibyte character. Omit that partial character.
  const text = new TextDecoder().decode(buf.subarray(0, MAX_TEXT_BYTES), { stream: truncated });
  const prefix = { ...base, kind: "markdown", text, truncated: true, reason: "byte_limit", notice: "仅展示文件开头，完整内容请查原件。" };
  if (base.kind === "markdown") return truncated ? prefix : { ...base, text, truncated };
  const ext = extname(path).toLowerCase();
  if (truncated && ext === ".json") return prefix;
  try {
    const table = ext === ".json" ? parseJsonTable(text) : parseDelimited(text, ext === ".tsv" ? "\t" : ",");
    return { ...base, ...table, ...(truncated ? { truncated: true, reason: "byte_limit", notice: "行数只统计已读取的部分。" } : {}) };
  } catch {
    return truncated ? prefix : { ...prefix, reason: "invalid_format", notice: "表格格式异常，仅展示原文，无法确认完整表格。" };
  }
}

export async function buildHttpPreviewMeta(workspaceDir: string, version: MetaVersion, head: boolean): Promise<Record<string, unknown>> {
  const { base, path } = describePreview(workspaceDir, version);
  if (!path || head) return base;
  const file = await open(path, "r");
  try {
    const buf = Buffer.allocUnsafe(MAX_TEXT_BYTES + 1);
    let used = 0;
    while (used < buf.length) {
      const { bytesRead } = await file.read(buf, used, buf.length - used, used);
      if (!bytesRead) break;
      used += bytesRead;
    }
    return textMetadata(base, path, buf.subarray(0, used));
  } finally {
    await file.close();
  }
}

// Existing local consumers need a synchronous result. HTTP always uses buildHttpPreviewMeta.
export function buildPreviewMetaPayload(workspaceDir: string, version: MetaVersion): Record<string, unknown> {
  const { base, path } = describePreview(workspaceDir, version);
  if (!path) return base;
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.allocUnsafe(MAX_TEXT_BYTES + 1);
    let used = 0;
    while (used < buf.length) {
      const n = readSync(fd, buf, used, buf.length - used, used);
      if (!n) break;
      used += n;
    }
    return textMetadata(base, path, buf.subarray(0, used));
  } finally {
    closeSync(fd);
  }
}
