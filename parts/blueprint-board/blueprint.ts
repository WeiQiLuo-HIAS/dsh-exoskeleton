import { existsSync } from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import {
  WORKBENCH_DIR_NAME,
  resolveBlueprintPath,
  resolvePreviewIndexPath,
  type TimelineEvent,
  type TimelineReaderWriter,
} from "../../core/contracts.ts";
import { adoptDraftIntoStore, collectClosedDraftIds, discardDraftInTimeline, listOpenDraftsForTopic, unadoptDraftInStore } from "./blueprint-drafts.ts";
import {
  NODE_FIELDS,
  readJson,
  sanitizeStringList,
  validateNode,
  type AdoptDraftInput,
  type Blueprint,
  type BlueprintNode,
  type BlueprintNote,
  type BlueprintStoreOptions,
  type CommitDraftInput,
  type ManagePreviewInput,
  type PreviewOp,
  type PreviewState,
  type PreviewVersion,
  type SetOverviewInput,
} from "./blueprint-helpers.ts";
import { createRotatingBackupGuard, type BackupRecord, type RotatingBackupGuard } from "./blueprint-backup.ts";
import { buildDefaultPreviewVersionId, preparePreviewRegistration } from "./preview-gallery.ts";

export {
  NODE_FIELDS,
  validateNode,
  type AdoptDraftInput,
  type Blueprint,
  type BlueprintNode,
  type BlueprintNote,
  type BlueprintStoreOptions,
  type CommitDraftInput,
  type ManagePreviewInput,
  type PreviewOp,
  type PreviewState,
  type PreviewVersion,
  type SetOverviewInput,
};

/**
 * Living sectioned design blueprint (overview, principles, sections, notes).
 * Progress is never stored here: `.workbench/tickets/` directories remain the single status source.
 */
export class BlueprintStore {
  readonly workspaceDir: string;
  readonly blueprintPath: string;
  readonly previewPath: string;
  private readonly backupGuard: RotatingBackupGuard;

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
    this.backupGuard = createRotatingBackupGuard({ maxBackups: 8 });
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

  private save(next: Blueprint, options?: { allowRegression?: boolean; reason?: string }): Blueprint {
    this.backupGuard.writeJsonGuarded(this.blueprintPath, next, options);
    return next;
  }

  listBackups(target: "blueprint" | "preview" = "blueprint"): BackupRecord[] {
    return this.backupGuard.listBackups(target === "preview" ? this.previewPath : this.blueprintPath);
  }

  getNode(nodeId: string): BlueprintNode | undefined {
    return this.load().nodes.find((node) => node.id === nodeId);
  }

  setOverview(input: SetOverviewInput): Blueprint {
    const cur = this.load();
    const next: Blueprint = { ...cur, version: cur.version + 1, updatedAt: new Date().toISOString() };
    if (input.title !== undefined) {
      const t = typeof input.title === "string" ? input.title.trim() : "";
      if (t) next.title = t; else delete next.title;
    }
    if (input.overview !== undefined) {
      const o = typeof input.overview === "string" ? input.overview.trim() : "";
      if (o) next.overview = o; else delete next.overview;
    }
    if (input.principles !== undefined) {
      const p = sanitizeStringList(input.principles);
      if (p) next.principles = p; else delete next.principles;
    }
    if (input.previewVersionId !== undefined) {
      const pv = typeof input.previewVersionId === "string" ? input.previewVersionId.trim() : "";
      if (pv) next.previewVersionId = pv; else delete next.previewVersionId;
    }
    return this.save(next);
  }

  /** Upsert one section in-place, preserving existing inline notes if omitted. */
  addNode(value: BlueprintNode): Blueprint {
    const rawHasNotes = Boolean(value && typeof value === "object" && "notes" in value && value.notes !== undefined);
    const node = validateNode(value);
    const current = this.load();
    const idx = current.nodes.findIndex((existing) => existing.id === node.id);
    const existing = idx >= 0 ? current.nodes[idx] : undefined;
    if (!rawHasNotes && existing?.notes?.length) node.notes = existing.notes;
    const nodes = [...current.nodes];
    if (idx >= 0) nodes[idx] = node;
    else nodes.push(node);
    return this.save({ ...current, version: current.version + 1, updatedAt: new Date().toISOString(), nodes });
  }

  removeNode(nodeId: string): { removed: boolean; blueprint: Blueprint } {
    const id = typeof nodeId === "string" ? nodeId.trim() : "";
    if (!id) throw new Error("removeNode 需要非空的 nodeId");
    const current = this.load();
    const filtered = current.nodes.filter((n) => n.id !== id).map((n) => {
      if (n.parentId !== id) return n;
      const copy = { ...n };
      delete copy.parentId;
      return copy;
    });
    if (filtered.length === current.nodes.length) return { removed: false, blueprint: current };
    const next = this.save(
      { ...current, version: current.version + 1, updatedAt: new Date().toISOString(), nodes: filtered },
      { allowRegression: true, reason: `显式移除单个蓝图节点 ${id}` },
    );
    return { removed: true, blueprint: next };
  }

  annotateNode(nodeId: string, text: string, author = "human"): { node: BlueprintNode; note: BlueprintNote } {
    const id = typeof nodeId === "string" ? nodeId.trim() : "";
    const clean = typeof text === "string" ? text.trim() : "";
    if (!id) throw new Error("annotateNode 需要非空的 nodeId");
    if (!clean) throw new Error("批注内容不能为空，请传 text 字段");
    const current = this.load();
    const idx = current.nodes.findIndex((n) => n.id === id);
    if (idx < 0) throw new Error(`未知的蓝图节点：${id}`);
    const note: BlueprintNote = {
      id: `N-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      text: clean,
      author: author.trim() || "human",
      at: new Date().toISOString(),
    };
    const prev = current.nodes[idx];
    const updated: BlueprintNode = { ...prev, notes: [...(prev.notes ?? []), note] };
    const nodes = [...current.nodes];
    nodes[idx] = updated;
    this.save({ ...current, version: current.version + 1, updatedAt: new Date().toISOString(), nodes });
    return { node: updated, note };
  }

  removeNote(nodeId: string, noteId?: string, textFallback?: string): BlueprintNode | undefined {
    const id = typeof nodeId === "string" ? nodeId.trim() : "";
    if (!id) return undefined;
    const current = this.load();
    const idx = current.nodes.findIndex((n) => n.id === id);
    if (idx < 0) return undefined;
    const prev = current.nodes[idx];
    const notes = prev.notes ?? [];
    let removed = false;
    const nextNotes = notes.filter((n) => {
      if (!removed && noteId && n.id === noteId) { removed = true; return false; }
      if (!removed && !noteId && textFallback && n.text.trim() === textFallback.trim()) { removed = true; return false; }
      return true;
    });
    if (!removed) return prev;
    const updated: BlueprintNode = { ...prev };
    if (nextNotes.length > 0) updated.notes = nextNotes;
    else delete updated.notes;
    const nodes = [...current.nodes];
    nodes[idx] = updated;
    this.save({ ...current, version: current.version + 1, updatedAt: new Date().toISOString(), nodes });
    return updated;
  }

  /** Commit a blueprint section revision without closing unrelated open drafts sharing the same topic. */
  commitDraft(timeline: TimelineReaderWriter, input: CommitDraftInput): TimelineEvent {
    const node = validateNode(input.node);
    this.addNode(node);
    const whyChanged = typeof input.whyChanged === "string" ? input.whyChanged.trim() : "";
    const explicitDraftId = typeof input.draftId === "string" && input.draftId.trim() ? input.draftId.trim() : undefined;
    const explicitCloseIds = Array.isArray(input.closeDraftIds)
      ? input.closeDraftIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim())
      : [];
    const requestedCloseSet = new Set<string>([...(explicitDraftId ? [explicitDraftId] : []), ...explicitCloseIds]);
    const events = timeline.readView?.() ?? timeline.readAll();
    const closed = collectClosedDraftIds(events);
    const closingIds = requestedCloseSet.size > 0
      ? events
          .filter((ev) => ev.kind === "draft" && !closed.has(ev.id) && requestedCloseSet.has(ev.id))
          .map((ev) => ev.id)
      : [];
    const draftId = explicitDraftId ?? (closingIds.length === 1 ? closingIds[0] : undefined);
    return timeline.append({
      kind: "decision",
      topic: node.id,
      actor: input.actor?.trim() || "coordinator",
      summary: whyChanged ? `更新蓝图「${node.title}」：${whyChanged}` : `更新蓝图「${node.title}」`,
      ...(draftId ? { supersedes: draftId } : {}),
      ...(whyChanged ? { whyChanged } : {}),
      data: {
        nodeId: node.id,
        title: node.title,
        ...(node.summary ? { summary: node.summary } : {}),
        ...(node.previewVersionId ? { previewVersionId: node.previewVersionId } : {}),
        ...(closingIds.length > 0 ? { closedDraftIds: closingIds } : {}),
      },
    });
  }

  listOpenDraftsForNode(timeline: TimelineReaderWriter, nodeId: string): TimelineEvent[] {
    const events = timeline.readView?.() ?? timeline.readAll();
    const rows = listOpenDraftsForTopic(events, nodeId);
    return Object.isFrozen(events) ? structuredClone(rows) : rows;
  }

  adoptDraft(
    timeline: TimelineReaderWriter,
    input: AdoptDraftInput,
  ): { node: BlueprintNode; draftId: string; mode: "merge" | "note" | "new"; event: TimelineEvent } {
    return adoptDraftIntoStore(this, timeline, input);
  }

  unadoptDraft(
    timeline: TimelineReaderWriter,
    input: { draftId: string; actor?: string; reopenOnly?: boolean },
  ): ReturnType<typeof unadoptDraftInStore> {
    return unadoptDraftInStore(this, timeline, input);
  }

  discardDraft(timeline: TimelineReaderWriter, draftId: string, actor = "human"): { discarded: true; draftId: string; event: TimelineEvent } {
    return discardDraftInTimeline(timeline, draftId, actor);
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

  /** Register, switch, or approve a prototype preview version. */
  managePreview(input: ManagePreviewInput): PreviewState {
    const rawVersionId = typeof input?.versionId === "string" ? input.versionId.trim() : "";
    const versionId = rawVersionId || (input?.op === "register" ? buildDefaultPreviewVersionId(input.filePath) : "");
    if (!versionId) throw new Error("managePreview 需要非空的 versionId");
    const state = this.loadPreview();
    const existing = state.versions.find((version) => version.versionId === versionId);
    const now = new Date().toISOString();
    if (input.op === "register") {
      const rawFile = (input.filePath?.trim() || existing?.filePath || "").trim();
      const reg = preparePreviewRegistration(this.workspaceDir, rawFile, input.kind, input.items);
      if (existing) {
        existing.filePath = reg.filePath;
        existing.kind = reg.kind;
        if (reg.items) existing.items = reg.items; else delete existing.items;
        if (input.label?.trim()) existing.label = input.label.trim();
      } else {
        state.versions.push({
          versionId, filePath: reg.filePath, label: input.label?.trim() || versionId,
          registeredAt: now, kind: reg.kind, ...(reg.items ? { items: reg.items } : {}),
        });
      }
    } else if (input.op === "switch") {
      if (!existing) throw new Error(`未知的预览版本：${versionId}`);
      state.currentVersionId = versionId;
    } else if (input.op === "approve") {
      if (!existing) throw new Error(`未知的预览版本：${versionId}`);
      state.currentVersionId = versionId;
      state.approvedVersionId = versionId;
      existing.approvedAt = now;
    } else {
      throw new Error(`未知的预览操作：${String(input.op)}`);
    }
    this.backupGuard.writeJsonGuarded(this.previewPath, state);
    return state;
  }
}
