import type { RotatingBackupGuard } from "./blueprint-backup.ts";
import type { ManagePreviewInput, PreviewState } from "./blueprint-helpers.ts";
import { buildDefaultPreviewVersionId, preparePreviewRegistration } from "./preview-gallery.ts";

export interface PreviewManageContext {
  workspaceDir: string;
  previewPath: string;
  loadPreview: () => PreviewState;
  backupGuard: RotatingBackupGuard;
}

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

/** Register, switch, approve, remove, or prune prototype preview manifest entries (never deletes source files). */
export function managePreviewState(ctx: PreviewManageContext, input: ManagePreviewInput): PreviewState {
  const rawVersionId = typeof input?.versionId === "string" ? input.versionId.trim() : "";
  const hasExplicitVersionId = rawVersionId.length > 0;
  const state = ctx.loadPreview();
  const now = new Date().toISOString();

  if (input.op === "register") {
    const existingById = hasExplicitVersionId
      ? state.versions.find((version) => version.versionId === rawVersionId)
      : undefined;
    const rawFile = (input.filePath?.trim() || existingById?.filePath || "").trim();
    const reg = preparePreviewRegistration(ctx.workspaceDir, rawFile, input.kind, input.items);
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
    ctx.backupGuard.writeJsonGuarded(ctx.previewPath, state);
    return state;
  }

  if (input.op === "switch") {
    if (!rawVersionId) throw new Error("managePreview 需要非空的 versionId");
    const existing = state.versions.find((version) => version.versionId === rawVersionId);
    if (!existing) throw new Error(`未知的预览版本：${rawVersionId}`);
    state.currentVersionId = rawVersionId;
    ctx.backupGuard.writeJsonGuarded(ctx.previewPath, state);
    return state;
  }

  if (input.op === "approve") {
    if (!rawVersionId) throw new Error("managePreview 需要非空的 versionId");
    const existing = state.versions.find((version) => version.versionId === rawVersionId);
    if (!existing) throw new Error(`未知的预览版本：${rawVersionId}`);
    state.currentVersionId = rawVersionId;
    state.approvedVersionId = rawVersionId;
    existing.approvedAt = now;
    ctx.backupGuard.writeJsonGuarded(ctx.previewPath, state);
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
    ctx.backupGuard.writeJsonGuarded(ctx.previewPath, state, {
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
    ctx.backupGuard.writeJsonGuarded(ctx.previewPath, state, {
      allowRegression: true,
      reason: input.reason?.trim() || "按策略精简历史预览列表",
    });
    return state;
  }

  throw new Error(`未知的预览操作：${String(input.op)}`);
}
