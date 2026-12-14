/** Plain-text USER.md + journal.jsonl boot snapshot & append-only log helpers. */
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { clipText, MEMORY_SOURCE, readTextFile } from "./vault-docs.ts";

const DEFAULT_USER_MAX = 4_000, DEFAULT_JOURNAL_MAX = 8_000, DEFAULT_WINDOW_HOURS = 48;

export interface BootSnapshotOptions {
  now?: Date; userMaxChars?: number; journalMaxChars?: number;
  windowHours?: number; workspaceDir?: string; workspaceKey?: string;
}
export interface JournalInput { topic: string; summary: string; tags?: string[]; recordedAt?: string; workspaceKey?: string }
export interface JournalEntry { topic: string; summary: string; tags: string[]; recordedAt: string; workspaceKey?: string }
export interface DocRow { group: string; title: string; body: string; locator: string }

export function normalizeVaultWorkspaceKey(dir?: string): string | undefined {
  if (typeof dir !== "string" || !dir.trim()) return undefined;
  const normalized = resolve(dir.trim()).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

export function pushJsonlDocs(memoryDir: string, out: DocRow[], fileName: string): void {
  const raw = readTextFile(join(memoryDir, fileName));
  for (const [index, line] of (raw ?? "").split(/\r?\n/).entries()) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as Record<string, unknown>;
      if (!rec || typeof rec !== "object" || Array.isArray(rec)) continue;
      const topic = typeof rec.topic === "string" ? rec.topic : "";
      const summary = typeof rec.summary === "string" ? rec.summary : "";
      const tags = Array.isArray(rec.tags) ? rec.tags.filter((tag): tag is string => typeof tag === "string") : [];
      out.push({
        group: MEMORY_SOURCE,
        title: topic || `${fileName} line ${index + 1}`,
        body: [topic, summary, tags.join(" ")].filter(Boolean).join(" · "),
        locator: `${fileName}:${index + 1}`,
      });
    } catch { /* ignore */ }
  }
}

export function readBootSnapshot(
  memoryDir: string,
  defaultWorkspaceKey: string | undefined,
  snapOpts: BootSnapshotOptions = {},
): { userMd: string; recentJournal: string; totalChars: number } {
  const now = (snapOpts.now ?? new Date()).getTime();
  const windowHours = snapOpts.windowHours ?? DEFAULT_WINDOW_HOURS;
  const targetWsKey = normalizeVaultWorkspaceKey(snapOpts.workspaceKey ?? snapOpts.workspaceDir) ?? defaultWorkspaceKey;
  const userMd = clipText(readTextFile(join(memoryDir, "USER.md")) ?? "", snapOpts.userMaxChars ?? DEFAULT_USER_MAX);
  const cutoff = now - windowHours * 3_600_000;
  const entries: JournalEntry[] = [];
  for (const line of (readTextFile(join(memoryDir, "journal.jsonl")) ?? "").split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line) as JournalEntry;
      if (!rec || typeof rec !== "object" || typeof rec.recordedAt !== "string") continue;
      const recorded = Date.parse(rec.recordedAt);
      if (!Number.isFinite(recorded) || recorded < cutoff) continue;
      const entryWsKey = typeof rec.workspaceKey === "string" ? normalizeVaultWorkspaceKey(rec.workspaceKey) : undefined;
      if (targetWsKey && entryWsKey && entryWsKey !== targetWsKey) continue;
      entries.push({
        topic: String(rec.topic ?? ""), summary: String(rec.summary ?? ""),
        tags: Array.isArray(rec.tags) ? rec.tags.map(String) : [], recordedAt: rec.recordedAt,
        ...(entryWsKey ? { workspaceKey: entryWsKey } : {}),
      });
    } catch { /* skip malformed historical lines */ }
  }
  entries.sort((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt));
  const picked: string[] = [];
  let budget = snapOpts.journalMaxChars ?? DEFAULT_JOURNAL_MAX;
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const line = JSON.stringify(entries[i]);
    const cost = line.length + (picked.length > 0 ? 1 : 0);
    if (cost <= budget) { picked.push(line); budget -= cost; }
    else { if (picked.length === 0 && budget > 0) picked.push(clipText(line, budget)); break; }
  }
  const recentJournal = picked.reverse().join("\n");
  return { userMd, recentJournal, totalChars: userMd.length + recentJournal.length };
}

export function appendJournalEntry(
  memoryDir: string,
  defaultWorkspaceKey: string | undefined,
  entry: JournalInput,
): JournalEntry {
  if (!entry || typeof entry.topic !== "string" || typeof entry.summary !== "string") {
    throw new TypeError("appendJournal requires topic and summary strings");
  }
  const wsKey = normalizeVaultWorkspaceKey(entry.workspaceKey) ?? defaultWorkspaceKey;
  const record: JournalEntry = {
    topic: entry.topic, summary: entry.summary,
    tags: Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === "string") : [],
    recordedAt: entry.recordedAt ?? new Date().toISOString(),
    ...(wsKey ? { workspaceKey: wsKey } : {}),
  };
  mkdirSync(memoryDir, { recursive: true });
  const file = join(memoryDir, "journal.jsonl");
  let needsNewline = false;
  try {
    const size = statSync(file).size;
    if (size > 0) {
      const fd = openSync(file, "r");
      try { const buf = Buffer.alloc(1); readSync(fd, buf, 0, 1, size - 1); needsNewline = buf[0] !== 0x0a; }
      finally { closeSync(fd); }
    }
  } catch { /* first entry */ }
  appendFileSync(file, `${needsNewline ? "\n" : ""}${JSON.stringify(record)}\n`, "utf8");
  return record;
}
