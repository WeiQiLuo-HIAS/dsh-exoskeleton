import type { PartEnv, WorkbenchChassis, WorkbenchToolDef } from "../../core/contracts.ts";
import type { BlueprintNode, BlueprintStore } from "./blueprint.ts";
import { buildPlanDirectUrls, executePlanPreviewAction } from "./plan-preview-action.ts";

const VALID_PLAN_ACTIONS = [
  "overview", "draft", "commit", "remove", "annotate", "adopt_draft", "unadopt_draft", "discard_draft", "cleanup_drafts", "preview",
] as const;

export function text(args: Record<string, unknown>, key: string): string {
  const value = args[key];
  return typeof value === "string" ? value.trim() : "";
}

export function optional(args: Record<string, unknown>, key: string): string | undefined {
  return text(args, key) || undefined;
}

export function raw(args: Record<string, unknown>, key: string): string {
  return typeof args[key] === "string" ? (args[key] as string) : "";
}

function stringArray(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  if (typeof value === "string" && value.trim()) {
    return value.split(/\r?\n|\|/).map((s) => s.trim()).filter(Boolean);
  }
  return undefined;
}

export function nodeArg(args: Record<string, unknown>): BlueprintNode {
  const base = args.node && typeof args.node === "object"
    ? { ...(args.node as Record<string, unknown>) }
    : typeof args.node === "string"
      ? (JSON.parse(args.node) as Record<string, unknown>)
      : {
          id: text(args, "id") || text(args, "nodeId") || text(args, "topic"),
          title: text(args, "title"),
          parentId: optional(args, "parentId"),
          summary: raw(args, "summary") || raw(args, "content") || undefined,
          form: raw(args, "form") || undefined,
          scenario: raw(args, "scenario") || undefined,
          capability: raw(args, "capability") || undefined,
          dependsOn: Array.isArray(args.dependsOn) ? (args.dependsOn as string[]) : undefined,
        };
  for (const [k, v] of [["previewVersionId", optional(args, "previewVersionId")], ["parentId", optional(args, "parentId")]] as const) {
    if (v && (typeof base[k] !== "string" || !String(base[k]).trim())) base[k] = v;
  }
  return base as unknown as BlueprintNode;
}

export async function executePlanAction(
  chassis: WorkbenchChassis,
  blueprint: BlueprintStore,
  args: Record<string, unknown>,
  callCtx: Parameters<WorkbenchToolDef["execute"]>[1],
  env?: PartEnv,
): Promise<unknown> {
  const action = text(args, "action");
  const actor = callCtx.actor?.trim() || text(args, "actor") || "coordinator";

  if (action === "overview") {
    const bp = blueprint.setOverview({
      ...(args.title !== undefined ? { title: raw(args, "title") } : {}),
      ...(args.overview !== undefined || args.summary !== undefined
        ? { overview: args.overview !== undefined ? raw(args, "overview") : raw(args, "summary") }
        : {}),
      ...(args.principles !== undefined ? { principles: stringArray(args.principles) ?? [] } : {}),
      ...(args.previewVersionId !== undefined ? { previewVersionId: raw(args, "previewVersionId") } : {}),
    });
    chassis.emit("blueprint.updated", {
      event: "blueprint.updated",
      kind: "overview",
      title: bp.title,
      actor,
      at: bp.updatedAt || new Date().toISOString(),
    });
    const { nodes: _omitNodes, ...bpMeta } = bp;
    return {
      ok: true,
      action: "overview",
      ...bpMeta,
      nodeCount: bp.nodes.length,
      ...buildPlanDirectUrls(blueprint.workspaceDir, env, bp.previewVersionId),
    };
  }

  if (action === "draft") {
    const summary = raw(args, "summary") || raw(args, "content") || raw(args, "text");
    if (!summary.trim()) throw new Error("wb_plan(draft) 需要非空的 summary");
    const ev = chassis.timeline.append({ kind: "draft", topic: text(args, "topic") || text(args, "nodeId") || "scratchpad", actor, summary });
    chassis.emit("plan.drafted", {
      event: "plan.drafted",
      draftId: ev.id,
      topic: ev.topic,
      summary: ev.summary,
      actor,
      at: ev.recordedAt,
    });
    return ev;
  }

  if (action === "commit") {
    const node = nodeArg(args);
    const closeDraftIds = Array.isArray(args.closeDraftIds)
      ? args.closeDraftIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
      : undefined;
    const event = blueprint.commitDraft(chassis.timeline, {
      draftId: optional(args, "draftId"),
      ...(closeDraftIds?.length ? { closeDraftIds } : {}),
      node,
      whyChanged: text(args, "whyChanged") || text(args, "reason"),
      actor,
    });
    const saved = blueprint.getNode(node.id);
    const openDraftsForNode = blueprint.listOpenDraftsForNode(chassis.timeline, node.id).map((d) => ({
      draftId: d.id,
      topic: d.topic,
      summary: d.summary,
      createdAt: d.recordedAt,
    }));
    chassis.emit("blueprint.updated", {
      event: "blueprint.updated",
      nodeId: node.id,
      title: saved?.title ?? node.title,
      ...(saved?.previewVersionId ? { previewVersionId: saved.previewVersionId } : {}),
      summary: event.summary,
      openDraftCount: openDraftsForNode.length,
      actor,
      at: event.recordedAt,
    });
    return {
      node: saved,
      event,
      openDraftsForNode,
      ...(openDraftsForNode.length > 0
        ? {
            nextHints: [
              `本节「${saved?.title ?? node.id}」仍有 ${openDraftsForNode.length} 条未决草稿保留为待讨论；如需显式收纳某条，请调 wb_plan(action="adopt_draft", draftId="${openDraftsForNode[0].draftId}", nodeId="${node.id}")。`,
            ],
          }
        : {}),
      ...buildPlanDirectUrls(blueprint.workspaceDir, env, saved?.previewVersionId),
    };
  }

  if (action === "remove") {
    const id = text(args, "id") || text(args, "nodeId");
    const res = blueprint.removeNode(id);
    if (res.removed) {
      chassis.emit("blueprint.updated", {
        event: "blueprint.updated",
        kind: "remove",
        nodeId: id,
        summary: `移除蓝图章节 ${id}`,
        actor,
        at: new Date().toISOString(),
      });
    }
    return {
      ok: true,
      action: "remove",
      removed: res.removed,
      removedId: id,
      version: res.blueprint.version,
      updatedAt: res.blueprint.updatedAt,
      nodeCount: res.blueprint.nodes.length,
    };
  }

  if (action === "annotate") {
    const nodeId = text(args, "nodeId") || text(args, "id");
    const noteText = raw(args, "text") || raw(args, "content") || raw(args, "note") || raw(args, "summary");
    if (!noteText.trim()) {
      throw new Error("wb_plan(annotate) 缺少批注正文，请传 text 字段");
    }
    const res = blueprint.annotateNode(nodeId, noteText, actor);
    chassis.emit("blueprint.updated", {
      event: "blueprint.updated",
      kind: "annotate",
      nodeId,
      summary: `为蓝图「${res.node.title}」添加批注`,
      actor,
      at: res.note.at,
    });
    return res;
  }

  if (action === "adopt_draft") {
    const rawMode = optional(args, "mode");
    const mode = rawMode === "note" || rawMode === "new" ? rawMode : "merge";
    const res = blueprint.adoptDraft(chassis.timeline, {
      draftId: text(args, "draftId"),
      nodeId: optional(args, "nodeId") || optional(args, "id"),
      mode,
      title: optional(args, "title"),
      actor,
    });
    chassis.emit("blueprint.updated", {
      event: "blueprint.updated",
      kind: "adopt_draft",
      nodeId: res.node.id,
      draftId: res.draftId,
      summary: res.event.summary,
      actor,
      at: res.event.recordedAt,
    });
    return res;
  }

  if (action === "unadopt_draft" || action === "reopen_draft") {
    const res = blueprint.unadoptDraft(chassis.timeline, {
      draftId: text(args, "draftId"),
      actor,
      reopenOnly: args.reopenOnly === true || action === "reopen_draft",
    });
    chassis.emit("blueprint.updated", {
      event: "blueprint.updated",
      kind: "unadopt_draft",
      ...(res.nodeId ? { nodeId: res.nodeId } : {}),
      draftId: res.draftId,
      summary: res.event.summary,
      actor,
      at: res.event.recordedAt,
    });
    return res;
  }

  if (action === "cleanup_drafts" || action === "discard_drafts") {
    const draftIds = Array.isArray(args.draftIds)
      ? args.draftIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : undefined;
    const res = blueprint.cleanupDrafts(chassis.timeline, {
      ...(draftIds?.length ? { draftIds } : {}),
      topic: optional(args, "topic") || optional(args, "nodeId"),
      beforeIso: optional(args, "beforeIso"),
      all: args.all === true,
      reason: optional(args, "reason") || optional(args, "whyChanged"),
      actor,
    });
    if (res.closedCount > 0) {
      chassis.emit("plan.drafted", {
        event: "plan.drafted",
        kind: "cleanup",
        closedCount: res.closedCount,
        closedDraftIds: res.closedDraftIds,
        remainingOpenCount: res.remainingOpenCount,
        summary: res.event?.summary ?? `批量清理 ${res.closedCount} 条草稿`,
        actor,
        at: res.event?.recordedAt ?? new Date().toISOString(),
      });
    }
    return res;
  }

  if (action === "discard_draft") {
    const batchIds = Array.isArray(args.draftIds)
      ? args.draftIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : [];
    const singleId = text(args, "draftId");
    if (batchIds.length > 0) {
      const mergedIds = singleId && !batchIds.includes(singleId) ? [singleId, ...batchIds] : batchIds;
      const res = blueprint.cleanupDrafts(chassis.timeline, {
        draftIds: mergedIds,
        reason: optional(args, "reason") || optional(args, "whyChanged"),
        actor,
      });
      if (res.closedCount > 0) {
        chassis.emit("plan.drafted", {
          event: "plan.drafted",
          kind: "cleanup",
          closedCount: res.closedCount,
          closedDraftIds: res.closedDraftIds,
          remainingOpenCount: res.remainingOpenCount,
          summary: res.event?.summary ?? `批量清理 ${res.closedCount} 条草稿`,
          actor,
          at: res.event?.recordedAt ?? new Date().toISOString(),
        });
      }
      return res;
    }
    const res = blueprint.discardDraft(chassis.timeline, singleId, actor);
    chassis.emit("plan.drafted", {
      event: "plan.drafted",
      kind: "discard",
      draftId: res.draftId,
      summary: res.event.summary,
      actor,
      at: res.event.recordedAt,
    });
    return res;
  }

  if (action === "preview") {
    return executePlanPreviewAction(chassis, blueprint, args, actor, env);
  }

  throw new Error(`未知的 wb_plan 操作：${action || "(空)"}（合法 action：${VALID_PLAN_ACTIONS.join(" | ")}）`);
}
