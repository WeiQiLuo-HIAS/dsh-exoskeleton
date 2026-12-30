/** Read the same project files for the blueprint editor and independent review. */
import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import { WORKBENCH_DIR_NAME, resolveBlueprintPath, resolvePreviewIndexPath } from "./contracts.ts";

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
export type PreviewKind = "web" | "images" | "markdown" | "table";
export interface PreviewItem { path: string; label?: string; }
export interface PreviewVersion { versionId: string; filePath: string; label: string; registeredAt: string; approvedAt?: string; kind?: PreviewKind; items?: PreviewItem[]; }
export interface PreviewState { currentVersionId: string | null; approvedVersionId: string | null; versions: PreviewVersion[]; }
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

export function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8").replace(/^\uFEFF/, "")) as unknown;
  } catch {
    return undefined;
  }
}

export class BlueprintReader {
  readonly workspaceDir: string;
  readonly blueprintPath: string;
  readonly previewPath: string;

  constructor(source: string | BlueprintStoreOptions = process.cwd()) {
    const opts: BlueprintStoreOptions =
      typeof source === "string"
        ? source.endsWith(".json")
          ? { blueprintPath: source }
          : { workspaceDir: source }
        : source;
    const explicit = opts.blueprintPath ?? opts.filePath;
    const workspace = opts.workspaceDir ?? opts.root;
    const resolvedExplicit = explicit ? resolve(explicit) : undefined;
    const inferredWorkspace = resolvedExplicit
      ? (basename(dirname(resolvedExplicit)) === WORKBENCH_DIR_NAME
          ? dirname(dirname(resolvedExplicit))
          : dirname(resolvedExplicit))
      : process.cwd();
    this.workspaceDir = resolve(workspace ?? inferredWorkspace);
    this.blueprintPath = resolvedExplicit ?? resolveBlueprintPath(this.workspaceDir);
    this.previewPath = resolvePreviewIndexPath(this.workspaceDir);
  }

  /** Read living blueprint truth. A missing file is a valid empty blueprint. */
  load(): Blueprint {
    if (!existsSync(this.blueprintPath)) return { version: 1, updatedAt: "", nodes: [] };
    const raw = readJson(this.blueprintPath);
    const obj = raw && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
    const nodes = (Array.isArray(raw) ? raw : obj.nodes) as unknown;
    const bp: Blueprint = {
      version: typeof obj.version === "number" ? obj.version : 1,
      updatedAt: typeof obj.updatedAt === "string" ? obj.updatedAt : "",
      nodes: Array.isArray(nodes) ? nodes.map(validateNode) : [],
    };
    if (typeof obj.title === "string" && obj.title.trim()) bp.title = obj.title.trim();
    if (typeof obj.overview === "string" && obj.overview.trim()) bp.overview = obj.overview.trim();
    const principles = sanitizeStringList(obj.principles);
    if (principles) bp.principles = principles;
    if (typeof obj.previewVersionId === "string" && obj.previewVersionId.trim()) bp.previewVersionId = obj.previewVersionId.trim();
    return bp;
  }

  getNode(nodeId: string): BlueprintNode | undefined {
    return this.load().nodes.find((node) => node.id === nodeId);
  }

  loadPreview(): PreviewState {
    if (!existsSync(this.previewPath)) return { currentVersionId: null, approvedVersionId: null, versions: [] };
    const raw = (readJson(this.previewPath) ?? {}) as Partial<PreviewState>;
    return {
      currentVersionId: typeof raw.currentVersionId === "string" ? raw.currentVersionId : null,
      approvedVersionId: typeof raw.approvedVersionId === "string" ? raw.approvedVersionId : null,
      versions: Array.isArray(raw.versions) ? raw.versions : [],
    };
  }

  /** Read preview state filtered to entries whose local target file/dir exists on disk. */
  loadLivePreview(): PreviewState {
    const raw = this.loadPreview();
    const liveVersions = raw.versions.filter((v) => {
      const rawPath = typeof v?.filePath === "string" ? v.filePath.trim() : "";
      if (!rawPath) return false;
      if (/^https?:\/\//i.test(rawPath)) return true;
      const target = isAbsolute(rawPath) ? resolve(rawPath) : resolve(this.workspaceDir, rawPath);
      return existsSync(target);
    });
    const liveIds = new Set(liveVersions.map((v) => v.versionId));
    const currentVersionId = raw.currentVersionId && liveIds.has(raw.currentVersionId)
      ? raw.currentVersionId
      : (liveVersions.at(-1)?.versionId ?? null);
    const approvedVersionId = raw.approvedVersionId && liveIds.has(raw.approvedVersionId)
      ? raw.approvedVersionId
      : null;
    return { currentVersionId, approvedVersionId, versions: liveVersions };
  }
}
