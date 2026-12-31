import type { TimelineEvent, TimelineReaderWriter } from "../../core/contracts.ts";
import { BlueprintReader } from "../../core/blueprint-reader.ts";
import {
  adoptDraftIntoStore,
  cleanupDraftsInTimeline,
  collectClosedDraftIds,
  discardDraftInTimeline,
  listOpenDraftsForTopic,
  unadoptDraftInStore,
  type CleanupDraftsInput,
  type CleanupDraftsResult,
} from "./blueprint-drafts.ts";
import {
  NODE_FIELDS,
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
  type CleanupDraftsInput,
  type CleanupDraftsResult,
  type CommitDraftInput,
  type ManagePreviewInput,
  type PreviewOp,
  type PreviewState,
  type PreviewVersion,
  type SetOverviewInput,
};

function normalizePreviewFilePath(filePath: string): string {
  const clean = filePath.trim();
  if (/^https?:\/\//i.test(clean)) return clean;
  const posix = clean.replaceAll("\\", "/").replace(/^\.\//, "").replace(/\/+$/, "");
  return process.platform === "win32" ? posix.toLowerCase() : posix;
}

function reconcilePreviewPointers(state: PreviewState): void {
  const remainingIds = new Set(state.versions.map((v) => v.versionId));
  if (state.approvedVersionId && !remainingIds.has(state.approvedVersionId)) {
    state.approvedVersionId = null;
  }
  if (state.currentVersionId && !remainingIds.has(state.currentVersionId)) {
    state.currentVersionId = state.approvedVersionId ?? state.versions.at(-1)?.versionId ?? null;
  }
}

/**
 * Living sectioned design blueprint (overview, principles, sections, notes).
 * Progress is never stored here: `.workbench/tickets/` directories remain the single status source.
 */
export class BlueprintStore extends BlueprintReader {
  private readonly backupGuard: RotatingBackupGuard = createRotatingBackupGuard({ maxBackups: 8 });

  private save(next: Blueprint, options?: { allowRegression?: boolean; reason?: string }): Blueprint {
    this.backupGuard.writeJsonGuarded(this.blueprintPath, next, options);
    return next;
  }

  listBackups(target: "blueprint" | "preview" = "blueprint"): BackupRecord[] {
    return this.backupGuard.listBackups(target === "preview" ? this.previewPath : this.blueprintPath);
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

  cleanupDrafts(timeline: TimelineReaderWriter, input: CleanupDraftsInput): CleanupDraftsResult {
    return cleanupDraftsInTimeline(timeline, input);
  }

  /** Register, switch, approve, remove, or prune prototype preview manifest entries (never deletes source files). */
  managePreview(input: ManagePreviewInput): PreviewState {
    const rawVersionId = typeof input?.versionId === "string" ? input.versionId.trim() : "";
    const hasExplicitVersionId = rawVersionId.length > 0;
    const state = this.loadPreview();
    const now = new Date().toISOString();

    if (input.op === "register") {
      const existingById = hasExplicitVersionId
        ? state.versions.find((version) => version.versionId === rawVersionId)
        : undefined;
      const rawFile = (input.filePath?.trim() || existingById?.filePath || "").trim();
      const reg = preparePreviewRegistration(this.workspaceDir, rawFile, input.kind, input.items);
      const incomingLabel = input.label?.trim() || "";

      if (existingById) {
        existingById.filePath = reg.filePath;
        existingById.kind = reg.kind;
        if (reg.items) existingById.items = reg.items; else delete existingById.items;
        if (incomingLabel) existingById.label = incomingLabel;
        if (input.replaceSameLabel === true) {
          existingById.registeredAt = now;
          const idx = state.versions.indexOf(existingById);
          if (idx >= 0 && idx < state.versions.length - 1) {
            state.versions.splice(idx, 1);
            state.versions.push(existingById);
          }
        }
      } else {
        let dupIdx = -1;
        if (input.replaceSameLabel === true && incomingLabel) {
          for (let i = state.versions.length - 1; i >= 0; i -= 1) {
            if (state.versions[i].label.trim() === incomingLabel) {
              dupIdx = i;
              break;
            }
          }
        } else if (!hasExplicitVersionId) {
          const normIncomingPath = normalizePreviewFilePath(reg.filePath);
          for (let i = state.versions.length - 1; i >= 0; i -= 1) {
            const candidate = state.versions[i];
            const samePath = normalizePreviewFilePath(candidate.filePath) === normIncomingPath;
            const sameLabel = incomingLabel ? candidate.label.trim() === incomingLabel : true;
            if (samePath && sameLabel) {
              dupIdx = i;
              break;
            }
          }
        }

        if (dupIdx >= 0) {
          const [target] = state.versions.splice(dupIdx, 1);
          const oldId = target.versionId;
          if (hasExplicitVersionId && input.replaceSameLabel === true && rawVersionId !== oldId) {
            target.versionId = rawVersionId;
            if (state.currentVersionId === oldId) state.currentVersionId = rawVersionId;
            if (state.approvedVersionId === oldId) state.approvedVersionId = rawVersionId;
          }
          target.filePath = reg.filePath;
          target.kind = reg.kind;
          target.registeredAt = now;
          if (reg.items) target.items = reg.items; else delete target.items;
          if (incomingLabel) target.label = incomingLabel;
          state.versions.push(target);
        } else {
          const versionId = hasExplicitVersionId ? rawVersionId : buildDefaultPreviewVersionId(reg.filePath);
          state.versions.push({
            versionId,
            filePath: reg.filePath,
            label: incomingLabel || versionId,
            registeredAt: now,
            kind: reg.kind,
            ...(reg.items ? { items: reg.items } : {}),
          });
        }
      }
      this.backupGuard.writeJsonGuarded(this.previewPath, state);
      return state;
    }

    if (input.op === "switch") {
      if (!rawVersionId) throw new Error("managePreview 需要非空的 versionId");
      const existing = state.versions.find((version) => version.versionId === rawVersionId);
      if (!existing) throw new Error(`未知的预览版本：${rawVersionId}`);
      state.currentVersionId = rawVersionId;
      this.backupGuard.writeJsonGuarded(this.previewPath, state);
      return state;
    }

    if (input.op === "approve") {
      if (!rawVersionId) throw new Error("managePreview 需要非空的 versionId");
      const existing = state.versions.find((version) => version.versionId === rawVersionId);
      if (!existing) throw new Error(`未知的预览版本：${rawVersionId}`);
      state.currentVersionId = rawVersionId;
      state.approvedVersionId = rawVersionId;
      existing.approvedAt = now;
      this.backupGuard.writeJsonGuarded(this.previewPath, state);
      return state;
    }

    if (input.op === "remove") {
      const removeIds = new Set<string>();
      if (rawVersionId) removeIds.add(rawVersionId);
      if (Array.isArray(input.versionIds)) {
        for (const id of input.versionIds) {
          if (typeof id === "string" && id.trim()) removeIds.add(id.trim());
        }
      }
      if (removeIds.size === 0) throw new Error("managePreview(remove) 需要提供 versionId 或 versionIds");
      state.versions = state.versions.filter((v) => !removeIds.has(v.versionId));
      reconcilePreviewPointers(state);
      this.backupGuard.writeJsonGuarded(this.previewPath, state, {
        allowRegression: true,
        reason: input.reason?.trim() || "清理冗余或过时预览登记",
      });
      return state;
    }

    if (input.op === "prune") {
      const hasDedupe = input.dedupeByLabel === true;
      const hasKeepIds = Array.isArray(input.keepVersionIds);
      const hasKeepLatest = input.keepLatest !== undefined;
      if (!hasDedupe && !hasKeepIds && !hasKeepLatest) {
        throw new Error("managePreview(prune) 需要至少提供 dedupeByLabel、keepVersionIds 或 keepLatest 之一");
      }
      if (hasKeepLatest && (!Number.isInteger(input.keepLatest) || (input.keepLatest as number) < 0)) {
        throw new Error(`keepLatest 必须为大于等于 0 的整数，收到：${String(input.keepLatest)}`);
      }
      const includeApproved = input.includeApproved === true;
      let candidates = [...state.versions];

      if (hasDedupe) {
        const chosenIndexByLabel = new Map<string, number>();
        for (let i = 0; i < candidates.length; i += 1) {
          const key = candidates[i].label.trim();
          if (!key) continue;
          const prevIdx = chosenIndexByLabel.get(key);
          if (
            prevIdx !== undefined
            && !includeApproved
            && state.approvedVersionId
            && candidates[prevIdx].versionId === state.approvedVersionId
          ) {
            // Preserve the approved entry for this label unless includeApproved is explicitly enabled
            continue;
          }
          chosenIndexByLabel.set(key, i);
        }
        candidates = candidates.filter((v, idx) => {
          const key = v.label.trim();
          return !key || chosenIndexByLabel.get(key) === idx;
        });
      }

      if (hasKeepIds || hasKeepLatest) {
        const keepSet = new Set<string>();
        if (hasKeepIds) {
          for (const id of input.keepVersionIds!) {
            if (typeof id === "string" && id.trim()) keepSet.add(id.trim());
          }
        }
        if (hasKeepLatest) {
          const n = input.keepLatest as number;
          if (n > 0) {
            for (const v of candidates.slice(-n)) keepSet.add(v.versionId);
          }
        }
        if (!includeApproved && state.approvedVersionId) {
          keepSet.add(state.approvedVersionId);
        }
        candidates = candidates.filter((v) => keepSet.has(v.versionId));
      }

      state.versions = candidates;
      reconcilePreviewPointers(state);
      this.backupGuard.writeJsonGuarded(this.previewPath, state, {
        allowRegression: true,
        reason: input.reason?.trim() || "按策略精简历史预览列表",
      });
      return state;
    }

    throw new Error(`未知的预览操作：${String(input.op)}`);
  }
}
