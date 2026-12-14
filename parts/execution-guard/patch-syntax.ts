/**
 * Helper for extracting target paths and resulting file contents from `apply_patch`,
 * `str_replace_editor`, and standard `write`/`edit` tool inputs for pre-write checks.
 */
import { readFileSync } from "node:fs";
import { extname, isAbsolute, resolve } from "node:path";

export interface WriteSyntaxTarget {
  path: string;
  ext: string;
  content: string;
}

const CODE_EXTS = new Set([".json", ".js", ".mjs", ".cjs", ".py"]);

function resolveTargetPath(raw: string, baseDir: string): string {
  const clean = raw.trim();
  return isAbsolute(clean) ? clean : resolve(baseDir, clean);
}

function readPatchInput(args: Record<string, unknown>): string {
  for (const key of ["input", "patch", "patchText", "content"]) {
    if (typeof args[key] === "string" && args[key].trim()) return args[key] as string;
  }
  return "";
}

/** Extract every file path referenced by an `apply_patch` payload (for QA boundary & path checks). */
export function extractApplyPatchPaths(args: Record<string, unknown>): string[] {
  const text = readPatchInput(args);
  if (!text) return [];
  const paths: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const m = /^\*\*\*\s+(?:Add File|Update File|Delete File|Move to):\s*(.+?)\s*$/.exec(line);
    if (m && m[1]) paths.push(m[1].trim());
  }
  return paths;
}

function applyHunksInMemory(before: string, hunkLines: string[]): string | null {
  const fileLines = before.split(/\r?\n/);
  const hunks: Array<{ oldLines: string[]; newLines: string[] }> = [];
  let cur: { oldLines: string[]; newLines: string[] } | null = null;
  for (const line of hunkLines) {
    if (line.startsWith("@@")) {
      cur = { oldLines: [], newLines: [] };
      hunks.push(cur);
      continue;
    }
    if (line === "*** End of File") continue;
    if (!cur) continue;
    const prefix = line[0];
    const body = line.slice(1);
    if (prefix === " ") { cur.oldLines.push(body); cur.newLines.push(body); }
    else if (prefix === "-") cur.oldLines.push(body);
    else if (prefix === "+") cur.newLines.push(body);
  }
  if (hunks.length === 0) return null;
  let cursor = 0;
  for (const hunk of hunks) {
    if (hunk.oldLines.length === 0) {
      fileLines.splice(cursor, 0, ...hunk.newLines);
      cursor += hunk.newLines.length;
      continue;
    }
    let hit = -1;
    for (let i = cursor; i <= fileLines.length - hunk.oldLines.length; i += 1) {
      let ok = true;
      for (let j = 0; j < hunk.oldLines.length; j += 1) {
        if (fileLines[i + j] !== hunk.oldLines[j]) { ok = false; break; }
      }
      if (ok) { hit = i; break; }
    }
    if (hit < 0) return null;
    fileLines.splice(hit, hunk.oldLines.length, ...hunk.newLines);
    cursor = hit + hunk.newLines.length;
  }
  return fileLines.join("\n");
}

function collectApplyPatchTargets(args: Record<string, unknown>, baseDir: string): WriteSyntaxTarget[] {
  const text = readPatchInput(args);
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const targets: WriteSyntaxTarget[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const addM = /^\*\*\*\s+Add File:\s*(.+?)\s*$/.exec(line);
    if (addM) {
      const fp = resolveTargetPath(addM[1], baseDir);
      const ext = extname(fp).toLowerCase();
      const body: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("*** ")) {
        if (lines[i].startsWith("+")) body.push(lines[i].slice(1));
        i += 1;
      }
      if (CODE_EXTS.has(ext)) targets.push({ path: fp, ext, content: body.join("\n") });
      continue;
    }
    const updM = /^\*\*\*\s+Update File:\s*(.+?)\s*$/.exec(line);
    if (updM) {
      const srcFp = resolveTargetPath(updM[1], baseDir);
      let dstFp = srcFp;
      i += 1;
      const moveM = i < lines.length ? /^\*\*\*\s+Move to:\s*(.+?)\s*$/.exec(lines[i]) : null;
      if (moveM) {
        dstFp = resolveTargetPath(moveM[1], baseDir);
        i += 1;
      }
      const hunkLines: string[] = [];
      while (i < lines.length && (!lines[i].startsWith("*** ") || lines[i] === "*** End of File")) {
        hunkLines.push(lines[i]);
        i += 1;
      }
      const ext = extname(dstFp).toLowerCase();
      if (!CODE_EXTS.has(ext)) continue;
      try {
        const before = readFileSync(srcFp, "utf8");
        const next = applyHunksInMemory(before, hunkLines);
        if (next !== null) targets.push({ path: dstFp, ext, content: next });
      } catch { /* missing file: let host apply_patch report missing file */ }
      continue;
    }
    i += 1;
  }
  return targets;
}

/** Collect resulting file contents for any supported write/edit/patch tool call. */
export function collectWriteSyntaxTargets(
  toolName: string,
  args: Record<string, unknown>,
  baseDir: string,
): WriteSyntaxTarget[] {
  if (toolName === "apply_patch") return collectApplyPatchTargets(args, baseDir);
  const rawFp = String(args.file_path ?? args.path ?? args.Path ?? "");
  const ext = extname(rawFp).toLowerCase();
  if (!rawFp || !CODE_EXTS.has(ext)) return [];
  const fp = resolveTargetPath(rawFp, baseDir);

  let content: string | null = null;
  if (toolName === "str_replace_editor") {
    const cmd = String(args.command ?? "").trim();
    if (cmd === "view") return [];
    if (cmd === "create" && typeof args.file_text === "string") {
      content = args.file_text;
    } else if (cmd === "str_replace" && typeof args.old_str === "string") {
      try {
        const before = readFileSync(fp, "utf8");
        if (!before.includes(args.old_str)) return [];
        const replacement = typeof args.new_str === "string" ? args.new_str : "";
        content = before.replace(args.old_str, () => replacement);
      } catch { return []; }
    } else if (cmd === "insert" && typeof args.new_str === "string" && typeof args.insert_line === "number") {
      try {
        const lines = readFileSync(fp, "utf8").split(/\r?\n/);
        const idx = Math.max(0, Math.min(lines.length, Math.floor(args.insert_line)));
        lines.splice(idx, 0, args.new_str);
        content = lines.join("\n");
      } catch { return []; }
    }
  } else if (typeof args.content === "string") content = args.content;
  else if (typeof args.Content === "string") content = args.Content;
  else if (typeof args.file_text === "string") content = args.file_text;
  else if (typeof args.old_string === "string" && typeof args.new_string === "string") {
    try {
      const before = readFileSync(fp, "utf8");
      if (!before.includes(args.old_string)) return [];
      content = args.replace_all === true
        ? before.split(args.old_string).join(args.new_string)
        : before.replace(args.old_string, () => args.new_string as string);
    } catch { return []; }
  }
  return content === null ? [] : [{ path: fp, ext, content }];
}
