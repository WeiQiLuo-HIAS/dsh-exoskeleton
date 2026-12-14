/** Three-track local folder mount registry (asset-card / knowledge / exemplar) and thin boot directory card. */
import { existsSync, mkdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import type { CorpusDirRef } from "./fts.ts";
import { clipText, detectOverviewFile, readTextFile } from "./vault-docs.ts";

export {
  clipText, detectOverviewFile, extractDocTitle, listBuiltinMemoryFiles, listVaultFiles,
  MEMORY_SOURCE, readTextFile, readVaultDoc, saveVaultDoc, walkFiles,
  type VaultDocResult, type VaultFileEntry, type VaultSaveResult,
} from "./vault-docs.ts";

export type VaultKind = "asset-card" | "knowledge" | "exemplar";
export interface VaultMount {
  id: string; name: string; dir: string; kind: VaultKind; summary: string;
  overviewFile?: string; enabled: boolean; source?: "config" | "user" | "auto";
}
export interface SaveVaultMountInput {
  id?: string; name?: string; dir: string; kind?: VaultKind;
  summary?: string; overviewFile?: string; enabled?: boolean;
}
interface StoredMountFile { mounts: VaultMount[]; dismissed: string[] }

export const VAULT_MOUNTS_FILE = "vault-mounts.json";
export const VAULT_KINDS: ReadonlyArray<{ id: VaultKind; label: string; icon: string }> = [
  { id: "asset-card", label: "能力资产卡", icon: "🧩" },
  { id: "knowledge", label: "思维知识库", icon: "📖" },
  { id: "exemplar", label: "原典样板库", icon: "🗂️" },
];

const AUTO_CANDIDATES: ReadonlyArray<{ rel: string; id: string; name: string; kind: VaultKind; summary: string }> = [
  { rel: "docs/assets", id: "auto.docs-assets", name: "项目能力资产卡", kind: "asset-card", summary: "项目内置能力与组件清单，动工改架构前先查卡复用" },
  { rel: ".workbench/assets", id: "auto.workbench-assets", name: "工作台能力资产卡", kind: "asset-card", summary: "工作台内置能力资产卡，动手前核对已有积木" },
  { rel: "docs/knowledge_base", id: "auto.docs-knowledge-base", name: "项目思维知识库", kind: "knowledge", summary: "项目沉淀的设计哲学、实证坑位与方法论知识库" },
];

export function normalizeCorpusDirs(value: unknown): CorpusDirRef[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: CorpusDirRef[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") continue;
    const raw = item as Record<string, unknown>;
    if (typeof raw.id !== "string" || !raw.id || typeof raw.dir !== "string" || !raw.dir || seen.has(raw.id)) continue;
    seen.add(raw.id);
    out.push({ id: raw.id, name: typeof raw.name === "string" && raw.name ? raw.name : raw.id, dir: raw.dir });
  }
  return out;
}

const normPathKey = (dir: string): string => {
  const n = resolve(dir.trim()).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? n.toLowerCase() : n;
};
const normalizeKind = (raw: unknown): VaultKind =>
  raw === "asset-card" || raw === "exemplar" || raw === "knowledge" ? raw : "knowledge";

function slugId(input: string, existing: Set<string>): string {
  const base = input.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "vault";
  if (!existing.has(base)) return base;
  for (let i = 2; i < 999; i += 1) if (!existing.has(`${base}-${i}`)) return `${base}-${i}`;
  return `${base}-${Date.now()}`;
}

function readStoredMounts(memoryDir: string): StoredMountFile {
  const raw = readTextFile(join(memoryDir, VAULT_MOUNTS_FILE));
  if (!raw) return { mounts: [], dismissed: [] };
  try {
    const parsed = JSON.parse(raw) as unknown;
    const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
    const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(obj?.mounts) ? obj.mounts : []);
    const dismissed = Array.isArray(obj?.dismissed)
      ? obj.dismissed.filter((x): x is string => typeof x === "string" && Boolean(x.trim())) : [];
    const mounts: VaultMount[] = [];
    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const r = item as Record<string, unknown>;
      const id = typeof r.id === "string" ? r.id.trim() : "";
      const dir = typeof r.dir === "string" ? r.dir.trim() : "";
      if (!id || !dir) continue;
      const ov = typeof r.overviewFile === "string" && r.overviewFile.trim() ? r.overviewFile.trim().replace(/\\/g, "/") : undefined;
      mounts.push({
        id, name: typeof r.name === "string" && r.name.trim() ? r.name.trim() : basename(dir) || id,
        dir, kind: normalizeKind(r.kind), summary: typeof r.summary === "string" ? r.summary.trim() : "",
        ...(ov ? { overviewFile: ov } : {}), enabled: r.enabled !== false,
        source: r.source === "config" || r.source === "auto" ? r.source : "user",
      });
    }
    return { mounts, dismissed };
  } catch { return { mounts: [], dismissed: [] }; }
}

function writeStoredMounts(memoryDir: string, data: StoredMountFile): void {
  mkdirSync(memoryDir, { recursive: true });
  const target = join(memoryDir, VAULT_MOUNTS_FILE);
  const tmp = `${target}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version: 1, mounts: data.mounts, dismissed: data.dismissed }, null, 2) + "\n", "utf8");
  renameSync(tmp, target);
}

export function loadVaultMounts(
  memoryDir: string,
  corpusDirs: readonly CorpusDirRef[] = [],
  workspaceDir?: string,
): VaultMount[] {
  const stored = readStoredMounts(memoryDir);
  const dismissed = new Set(stored.dismissed);
  const seenIds = new Set<string>(), seenDirs = new Set<string>();
  const out: VaultMount[] = [];
  const push = (m: VaultMount) => {
    const key = normPathKey(m.dir);
    if (seenIds.has(m.id) || seenDirs.has(key)) return;
    seenIds.add(m.id); seenDirs.add(key); out.push(m);
  };
  for (const m of stored.mounts) push(m);
  for (const c of corpusDirs) {
    if (!c.id || !c.dir || dismissed.has(c.id)) continue;
    push({ id: c.id, name: c.name || c.id, dir: c.dir, kind: "knowledge", summary: "配置挂载的本地语料目录", enabled: true, source: "config" });
  }
  if (typeof workspaceDir === "string" && workspaceDir.trim()) {
    for (const cand of AUTO_CANDIDATES) {
      if (dismissed.has(cand.id)) continue;
      const full = join(workspaceDir.trim(), cand.rel);
      try {
        if (existsSync(full) && statSync(full).isDirectory()) {
          push({ id: cand.id, name: cand.name, dir: full, kind: cand.kind, summary: cand.summary, enabled: true, source: "auto" });
        }
      } catch { /* ignore unreadable path */ }
    }
  }
  return out;
}

export function saveVaultMount(
  memoryDir: string,
  input: SaveVaultMountInput,
  opts: { corpusDirs?: readonly CorpusDirRef[]; workspaceDir?: string } = {},
): VaultMount {
  const dir = typeof input.dir === "string" ? input.dir.trim() : "";
  if (!dir) throw new Error("挂载本地文件夹需要提供非空的 dir 路径");
  const stored = readStoredMounts(memoryDir);
  const merged = loadVaultMounts(memoryDir, opts.corpusDirs, opts.workspaceDir);
  const rawId = typeof input.id === "string" ? input.id.trim() : "";
  const id = rawId || slugId(input.name?.trim() || basename(dir) || "vault", new Set(merged.map((m) => m.id)));
  const ov = typeof input.overviewFile === "string" && input.overviewFile.trim() ? input.overviewFile.trim().replace(/\\/g, "/") : undefined;
  const saved: VaultMount = {
    id, name: typeof input.name === "string" && input.name.trim() ? input.name.trim() : basename(dir) || id,
    dir, kind: normalizeKind(input.kind), summary: typeof input.summary === "string" ? input.summary.trim() : "",
    ...(ov ? { overviewFile: ov } : {}), enabled: input.enabled !== false, source: "user",
  };
  const idx = stored.mounts.findIndex((m) => m.id === id);
  if (idx >= 0) stored.mounts[idx] = saved; else stored.mounts.push(saved);
  stored.dismissed = stored.dismissed.filter((d) => d !== id);
  writeStoredMounts(memoryDir, stored);
  return saved;
}

export function toggleVaultMount(
  memoryDir: string,
  id: string,
  enabled: boolean,
  opts: { corpusDirs?: readonly CorpusDirRef[]; workspaceDir?: string } = {},
): VaultMount | undefined {
  const cleanId = id.trim();
  if (!cleanId) return undefined;
  const stored = readStoredMounts(memoryDir);
  const idx = stored.mounts.findIndex((m) => m.id === cleanId);
  if (idx >= 0) {
    stored.mounts[idx] = { ...stored.mounts[idx], enabled };
    writeStoredMounts(memoryDir, stored);
    return stored.mounts[idx];
  }
  const found = loadVaultMounts(memoryDir, opts.corpusDirs, opts.workspaceDir).find((m) => m.id === cleanId);
  if (!found) return undefined;
  const updated: VaultMount = { ...found, enabled };
  stored.mounts.push(updated);
  writeStoredMounts(memoryDir, stored);
  return updated;
}

export function removeVaultMount(
  memoryDir: string,
  id: string,
  opts: { corpusDirs?: readonly CorpusDirRef[]; workspaceDir?: string } = {},
): boolean {
  const cleanId = id.trim();
  if (!cleanId) return false;
  const stored = readStoredMounts(memoryDir);
  const target = loadVaultMounts(memoryDir, opts.corpusDirs, opts.workspaceDir).find((m) => m.id === cleanId);
  const before = stored.mounts.length;
  stored.mounts = stored.mounts.filter((m) => m.id !== cleanId);
  const isExternal = Boolean(target && (target.source === "auto" || target.source === "config"));
  if (stored.mounts.length === before && !isExternal) return false;
  if (isExternal && !stored.dismissed.includes(cleanId)) stored.dismissed.push(cleanId);
  writeStoredMounts(memoryDir, stored);
  return true;
}

export function buildBootDirectoryCard(mounts: readonly VaultMount[], maxChars = 1_400): string {
  const active = mounts.filter((m) => m.enabled);
  if (active.length === 0) return "";
  const lines: string[] = ["[外骨骼知识与资产目录名片]"];
  for (const kind of VAULT_KINDS) {
    const group = active.filter((m) => m.kind === kind.id);
    if (group.length === 0) continue;
    lines.push(`${kind.icon} ${kind.label}：`);
    for (const m of group) {
      const entry = detectOverviewFile(m.dir, m.overviewFile);
      lines.push(`- [${m.id}] ${m.name} — ${m.summary || "本地资料库"}${entry ? `（入口: ${entry}）` : ""}`);
    }
  }
  lines.push("提示：命中场景请用 wb_vault(action='read') 整篇通读，大语料定位再用 search。");
  return clipText(lines.join("\n"), maxChars);
}
