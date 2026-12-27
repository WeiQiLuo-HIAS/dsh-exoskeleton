/** Blueprint schema types, node validation/sanitization, and atomic JSON helpers. */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { PreviewItem, PreviewKind } from "./preview-gallery.ts";

export interface BlueprintNote { id: string; text: string; author?: string; at: string; }
export interface BlueprintNode {
  id: string;
  title: string;
  parentId?: string;
  summary?: string;
  form?: string;
  scenario?: string;
  capability?: string;
  previewVersionId?: string;
  dependsOn?: string[];
  notes?: BlueprintNote[];
}
export interface Blueprint {
  version: number;
  updatedAt: string;
  title?: string;
  overview?: string;
  principles?: string[];
  previewVersionId?: string;
  nodes: BlueprintNode[];
}
export interface SetOverviewInput { title?: string; overview?: string; principles?: string[]; previewVersionId?: string; }
export interface AdoptDraftInput { draftId: string; nodeId?: string; mode?: "merge" | "note" | "new"; title?: string; actor?: string; }
export interface CommitDraftInput { draftId?: string; closeDraftIds?: string[]; node: BlueprintNode; whyChanged: string; actor: string; }
export interface PreviewVersion { versionId: string; filePath: string; label: string; registeredAt: string; approvedAt?: string; kind?: PreviewKind; items?: PreviewItem[]; }
export interface PreviewState { currentVersionId: string | null; approvedVersionId: string | null; versions: PreviewVersion[]; }
export type PreviewOp = "register" | "switch" | "approve";
export interface ManagePreviewInput { op: PreviewOp; versionId?: string; filePath?: string; label?: string; kind?: PreviewKind; items?: Array<string | PreviewItem>; }
export interface BlueprintStoreOptions { workspaceDir?: string; root?: string; blueprintPath?: string; filePath?: string; }

export const NODE_FIELDS = ["id", "title", "form", "scenario", "capability"] as const;
const TEXT_OPT_FIELDS = ["parentId", "summary", "form", "scenario", "capability", "previewVersionId"] as const;
const DESC_FIELDS = ["summary", "form", "scenario", "capability"] as const;

export function sanitizeNotes(rawNotes: unknown): BlueprintNote[] | undefined {
  if (!Array.isArray(rawNotes) || rawNotes.length === 0) return undefined;
  const out: BlueprintNote[] = [];
  for (const item of rawNotes) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const text = typeof rec.text === "string" ? rec.text.trim() : "";
    if (!text) continue;
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `N-${out.length + 1}`;
    const at = typeof rec.at === "string" && rec.at.trim() ? rec.at.trim() : new Date().toISOString();
    const author = typeof rec.author === "string" && rec.author.trim() ? rec.author.trim() : undefined;
    out.push({ id, text, ...(author ? { author } : {}), at });
  }
  return out.length > 0 ? out : undefined;
}

export function sanitizeStringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    const s = typeof item === "string" ? item.trim() : "";
    if (s && !seen.has(s)) { seen.add(s); out.push(s); }
  }
  return out.length > 0 ? out : undefined;
}

/** Validate a blueprint section; omits empty/unknown keys (`status` is never persisted). */
export function validateNode(value: unknown): BlueprintNode {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new TypeError("蓝图节点必须是 JSON 对象");
  }
  const raw = value as Record<string, unknown>;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const title = typeof raw.title === "string" ? raw.title.trim() : "";
  if (!id) throw new Error('蓝图节点缺少非空字段 "id"');
  if (!title) throw new Error('蓝图节点缺少非空字段 "title"');
  const node: BlueprintNode = { id, title };
  for (const field of TEXT_OPT_FIELDS) {
    const text = raw[field];
    if (typeof text === "string" && text.trim().length > 0) {
      node[field] = field === "parentId" || field === "previewVersionId" ? text.trim() : text;
    }
  }
  if (!DESC_FIELDS.some((f) => typeof node[f] === "string" && node[f]!.trim().length > 0)) {
    const displayId = JSON.stringify(id.length > 80 ? id.slice(0, 79) + "…" : id);
    throw new Error("蓝图节点缺少描述内容（至少填写 summary 或 form/scenario/capability 之一）。请补齐节点 " +
      displayId + " 的正文，仅改标题无效。");
  }
  const deps = sanitizeStringList(raw.dependsOn);
  if (deps) node.dependsOn = deps.filter((d) => d !== id);
  if (node.dependsOn && node.dependsOn.length === 0) delete node.dependsOn;
  const notes = sanitizeNotes(raw.notes);
  if (notes) node.notes = notes;
  return node;
}

export function writeJsonAtomic(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, "utf8");
  renameSync(temp, path);
}

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as unknown;
  } catch {
    return undefined;
  }
}
