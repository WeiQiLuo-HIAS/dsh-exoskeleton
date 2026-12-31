import { isAbsolute, relative, resolve, sep } from "node:path";
import type { PartEnv, WorkbenchChassis } from "../../core/contracts.ts";
import type { BlueprintStore, PreviewOp } from "./blueprint.ts";
import type { PreviewItem, PreviewKind } from "./preview-gallery.ts";

function trimmed(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

function optionalTrimmed(args: Record<string, unknown>, key: string): string | undefined {
  return trimmed(args, key) || undefined;
}

export function buildPlanDirectUrls(
  workspaceDir: string,
  env?: PartEnv,
  previewVersionId?: string,
): { workspaceDir: string; workbenchUrl: string; previewUrl?: string } {
  const getApiBase = typeof env?.config?.getApiBase === "function"
    ? (env.config.getApiBase as () => string | null | undefined)
    : null;
  const rawApiBase = typeof getApiBase === "function" ? String(getApiBase() || "").trim().replace(/\/+$/, "") : "";
  let origin = "";
  if (rawApiBase) {
    try { origin = new URL(rawApiBase).origin; } catch { origin = ""; }
  }
  const wsParam = `workspaceDir=${encodeURIComponent(workspaceDir)}`;
  const workbenchUrl = origin ? `${origin}/?${wsParam}` : `/?${wsParam}`;
  const cleanVid = typeof previewVersionId === "string" ? previewVersionId.trim() : "";
  if (!cleanVid) return { workspaceDir, workbenchUrl };
  const previewBase = rawApiBase ? `${rawApiBase}/preview` : "/api/workbench-v2/preview";
  return {
    workspaceDir,
    workbenchUrl,
    previewUrl: `${previewBase}?${wsParam}&versionId=${encodeURIComponent(cleanVid)}`,
  };
}

export function executePlanPreviewAction(
  chassis: WorkbenchChassis,
  blueprint: BlueprintStore,
  args: Record<string, unknown>,
  actor: string,
  env?: PartEnv,
): unknown {
  const rawOp = (trimmed(args, "op") || trimmed(args, "previewOp") || "register").toLowerCase();
  if (rawOp === "list") {
    const state = blueprint.loadPreview();
    const activeId = state.currentVersionId || state.approvedVersionId || state.versions.at(-1)?.versionId;
    return { ...state, ...buildPlanDirectUrls(blueprint.workspaceDir, env, activeId) };
  }
  const op = rawOp as PreviewOp;
  const beforeCount = blueprint.loadPreview().versions.length;
  const normalizeWsPath = (p: string | undefined): string | undefined => {
    if (!p) return p;
    const clean = p.trim();
    if (!clean) return undefined;
    if (isAbsolute(clean) && blueprint.workspaceDir) {
      const rel = relative(resolve(blueprint.workspaceDir), resolve(clean));
      if (rel && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)) {
        return rel.split(sep).join("/");
      }
    }
    return clean;
  };
  const rawItems = Array.isArray(args.items) ? (args.items as Array<string | PreviewItem>) : undefined;
  const items = rawItems?.map((it) => {
    if (typeof it === "string") return normalizeWsPath(it) || it;
    if (it && typeof it === "object" && typeof it.path === "string") {
      return { ...it, path: normalizeWsPath(it.path) || it.path };
    }
    return it;
  });
  const firstItemPath = items && items.length > 0
    ? (typeof items[0] === "string" ? items[0] : (items[0] && typeof items[0] === "object" ? items[0].path : undefined))
    : undefined;
  const filePath = normalizeWsPath(optionalTrimmed(args, "filePath") || optionalTrimmed(args, "entryFile") || firstItemPath);
  const explicitVersionId = optionalTrimmed(args, "versionId");
  const kind = optionalTrimmed(args, "kind") as PreviewKind | undefined;
  const versionIds = Array.isArray(args.versionIds)
    ? args.versionIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : undefined;
  const keepVersionIds = Array.isArray(args.keepVersionIds)
    ? args.keepVersionIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
    : undefined;
  const keepLatest = typeof args.keepLatest === "number" ? args.keepLatest : undefined;
  const state = blueprint.managePreview({
    op,
    ...(explicitVersionId ? { versionId: explicitVersionId } : {}),
    ...(versionIds ? { versionIds } : {}),
    filePath,
    label: optionalTrimmed(args, "label"),
    ...(kind ? { kind } : {}),
    ...(items ? { items } : {}),
    ...(keepVersionIds ? { keepVersionIds } : {}),
    ...(keepLatest !== undefined ? { keepLatest } : {}),
    ...(args.dedupeByLabel === true ? { dedupeByLabel: true } : {}),
    ...(args.includeApproved === true ? { includeApproved: true } : {}),
    ...(args.replaceSameLabel === true ? { replaceSameLabel: true } : {}),
    ...(optionalTrimmed(args, "reason") ? { reason: optionalTrimmed(args, "reason") } : {}),
  });
  const removedCount = Math.max(0, beforeCount - state.versions.length);
  const resolvedVersionId = op === "register"
    ? (explicitVersionId && state.versions.some((v) => v.versionId === explicitVersionId)
      ? explicitVersionId
      : (state.versions.at(-1)?.versionId ?? ""))
    : (op === "switch" || op === "approve"
      ? (explicitVersionId ?? "")
      : (state.currentVersionId ?? state.approvedVersionId ?? ""));
  if (op === "approve") {
    chassis.emit("preview.approved", {
      event: "preview.approved",
      versionId: resolvedVersionId,
      approvedVersionId: state.approvedVersionId,
      actor,
      at: new Date().toISOString(),
    });
  } else {
    chassis.emit("preview.updated", {
      event: "preview.updated",
      op,
      versionId: resolvedVersionId,
      currentVersionId: state.currentVersionId,
      approvedVersionId: state.approvedVersionId,
      removedCount,
      totalVersions: state.versions.length,
      actor,
      at: new Date().toISOString(),
    });
  }
  const focusVersionId = resolvedVersionId || state.currentVersionId || state.approvedVersionId || undefined;
  return {
    ok: true,
    action: op,
    versionId: resolvedVersionId,
    currentVersionId: state.currentVersionId,
    approvedVersionId: state.approvedVersionId,
    removedCount,
    totalVersions: state.versions.length,
    autoSwitched: op === "switch" || op === "approve",
    ...buildPlanDirectUrls(blueprint.workspaceDir, env, focusVersionId),
  };
}
