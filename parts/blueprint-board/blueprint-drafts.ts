import { createHash } from "node:crypto";
import type { TimelineEvent, TimelineReaderWriter } from "../../core/contracts.ts";
import type { AdoptDraftInput, BlueprintNode, BlueprintStore } from "./blueprint.ts";

function buildDraftNewNodeId(rawTarget: string, rawTitle: string, draftSummary: string): string {
  const seed = (rawTarget && rawTarget !== "scratchpad" ? rawTarget : "") || rawTitle || draftSummary || `${Date.now()}`;
  const hasNonAscii = /[^\x00-\x7f]/.test(seed);
  const asciiSlug = seed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (!hasNonAscii && asciiSlug.length >= 3) {
    return asciiSlug.slice(0, 48).replace(/-+$/g, "") || `draft-${createHash("sha256").update(seed).digest("hex").slice(0, 8)}`;
  }
  const hash8 = createHash("sha256").update(seed).digest("hex").slice(0, 8);
  const prefix = asciiSlug.slice(0, 20).replace(/-+$/g, "");
  return prefix ? `draft-${prefix}-${hash8}` : `draft-${hash8}`;
}

export function collectClosedDraftIds(events: readonly TimelineEvent[]): Set<string> {
  const closed = new Set<string>();
  for (const ev of events) {
    if (ev.supersedes) closed.add(ev.supersedes);
    const single = ev.data?.closedDraftId;
    if (typeof single === "string" && single) closed.add(single);
    const multi = ev.data?.closedDraftIds;
    if (Array.isArray(multi)) {
      for (const id of multi) if (typeof id === "string" && id) closed.add(id);
    }
    const reopenedSingle = ev.data?.reopenedDraftId;
    if (typeof reopenedSingle === "string" && reopenedSingle) closed.delete(reopenedSingle);
    const reopenedMulti = ev.data?.reopenedDraftIds;
    if (Array.isArray(reopenedMulti)) {
      for (const id of reopenedMulti) if (typeof id === "string" && id) closed.delete(id);
    }
  }
  return closed;
}

export function listOpenDraftsForTopic(events: readonly TimelineEvent[], topic: string): TimelineEvent[] {
  const key = topic.trim();
  if (!key) return [];
  const closed = collectClosedDraftIds(events);
  return events.filter((ev) => ev.kind === "draft" && ev.topic === key && !closed.has(ev.id));
}

function findOpenDraft(events: readonly TimelineEvent[], draftId: string): TimelineEvent {
  const closed = collectClosedDraftIds(events);
  const draft = events.find((ev) => ev.id === draftId && ev.kind === "draft");
  if (!draft) throw new Error(`未找到草稿：${draftId}`);
  if (closed.has(draft.id)) throw new Error(`草稿已关闭：${draftId}`);
  return draft;
}

export function adoptDraftIntoStore(
  store: BlueprintStore,
  timeline: TimelineReaderWriter,
  input: AdoptDraftInput,
): { node: BlueprintNode; draftId: string; mode: "merge" | "note" | "new"; event: TimelineEvent } {
  const draftId = typeof input?.draftId === "string" ? input.draftId.trim() : "";
  if (!draftId) throw new Error("adoptDraft 需要非空的 draftId");
  const draft = findOpenDraft(timeline.readView?.() ?? timeline.readAll(), draftId);

  const mode = input.mode ?? "merge";
  const actor = input.actor?.trim() || "human";
  const rawTarget = (input.nodeId?.trim() || draft.topic?.trim() || "").trim();
  const cur = store.load();
  let targetNode: BlueprintNode;
  let previousSummary: string | undefined;
  let adoptedSummary: string | undefined;
  let adoptedTitle: string | undefined;
  let addedLine: string | undefined;
  let addedLines: string[] = [];
  let actualChanged = true;
  let noOpChange = false;
  let initialNoteCount = 0;
  let noteId: string | undefined;
  let createdNewNode = false;

  if (mode === "note") {
    if (!rawTarget) throw new Error("留作批注需要指定目标蓝图节点 nodeId");
    const annotated = store.annotateNode(rawTarget, draft.summary, actor);
    targetNode = annotated.node;
    noteId = annotated.note.id;
    adoptedSummary = targetNode.summary ?? "";
    adoptedTitle = targetNode.title;
  } else if (mode === "new") {
    const baseSlug = buildDraftNewNodeId(rawTarget, input.title?.trim() || "", draft.summary);
    let newId = baseSlug;
    let seq = 2;
    while (cur.nodes.some((n) => n.id === newId)) { newId = `${baseSlug}-${seq}`; seq += 1; }
    const title = input.title?.trim() || (rawTarget && rawTarget !== "scratchpad" ? rawTarget : "新增蓝图章节");
    store.addNode({ id: newId, title, summary: draft.summary });
    targetNode = store.getNode(newId)!;
    createdNewNode = true;
    adoptedSummary = targetNode.summary ?? "";
    adoptedTitle = targetNode.title;
    initialNoteCount = targetNode.notes?.length ?? 0;
  } else {
    const existing = rawTarget ? cur.nodes.find((n) => n.id === rawTarget) : undefined;
    if (existing) {
      previousSummary = existing.summary ?? "";
      const candidateLine = previousSummary.trim() ? `- ${draft.summary}` : draft.summary;
      const existingLines = previousSummary.trim() ? previousSummary.trim().split(/\r?\n/) : [];
      const alreadyPresent = existingLines.some(
        (line) => line.trim() === `- ${draft.summary}`.trim() || line.trim() === draft.summary.trim(),
      );
      if (alreadyPresent) {
        actualChanged = false;
        noOpChange = true;
        addedLines = [];
        adoptedSummary = previousSummary;
        targetNode = existing;
      } else {
        addedLine = candidateLine;
        addedLines = [candidateLine];
        const mergedSummary = previousSummary.trim()
          ? `${previousSummary.trim()}\n${candidateLine}`
          : draft.summary;
        store.addNode({ ...existing, summary: mergedSummary });
        targetNode = store.getNode(existing.id)!;
        adoptedSummary = targetNode.summary ?? mergedSummary;
      }
      adoptedTitle = targetNode.title;
    } else {
      const newId = rawTarget && rawTarget !== "scratchpad" ? rawTarget : `sec-${Date.now().toString(36)}`;
      const title = input.title?.trim() || (rawTarget && rawTarget !== "scratchpad" ? rawTarget : "新增蓝图章节");
      store.addNode({ id: newId, title, summary: draft.summary });
      targetNode = store.getNode(newId)!;
      createdNewNode = true;
      adoptedSummary = targetNode.summary ?? "";
      adoptedTitle = targetNode.title;
      initialNoteCount = targetNode.notes?.length ?? 0;
    }
  }

  const event = timeline.append({
    kind: "decision",
    topic: targetNode.id,
    actor,
    supersedes: draft.id,
    summary: `${mode === "note" ? "草稿转为批注" : mode === "new" ? "草稿建为新章节" : "草稿并入蓝图"}「${targetNode.title}」`,
    data: {
      closedDraftId: draft.id,
      adoptedMode: mode,
      nodeId: targetNode.id,
      actualChanged,
      ...(noOpChange ? { noOpChange: true } : {}),
      ...(previousSummary !== undefined ? { previousSummary } : {}),
      ...(adoptedSummary !== undefined ? { adoptedSummary } : {}),
      ...(adoptedTitle !== undefined ? { adoptedTitle } : {}),
      ...(addedLine ? { addedLine } : {}),
      addedLines,
      ...(noteId ? { noteId } : {}),
      ...(createdNewNode ? { createdNewNode: true, initialNoteCount } : {}),
    },
  });
  return { node: targetNode, draftId: draft.id, mode, event };
}

function countMatchingLines(summary: string, targetLine: string): number {
  const needle = targetLine.trim();
  if (!needle) return 0;
  return summary.split(/\r?\n/).filter((l) => l.trim() === needle).length;
}

function removeLastExactLine(summary: string, targetLine: string): { changed: boolean; summary: string } {
  const needle = targetLine.trim();
  if (!needle) return { changed: false, summary };
  const lines = summary.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (lines[i].trim() === needle) {
      lines.splice(i, 1);
      return { changed: true, summary: lines.join("\n").trim() };
    }
  }
  return { changed: false, summary };
}

export function unadoptDraftInStore(
  store: BlueprintStore,
  timeline: TimelineReaderWriter,
  input: { draftId: string; actor?: string; reopenOnly?: boolean },
): {
  reopened: true;
  draftId: string;
  mode: string;
  nodeId?: string;
  node?: BlueprintNode;
  conflict?: boolean;
  reopenOnly?: boolean;
  preservedCurrentText?: boolean;
  preservedCurrentNode?: boolean;
  reason?: string;
  preview?: {
    previousSummary?: string;
    adoptedSummary?: string;
    currentSummary?: string;
  };
  event: TimelineEvent;
} {
  const draftId = typeof input?.draftId === "string" ? input.draftId.trim() : "";
  if (!draftId) throw new Error("unadoptDraft 需要非空的 draftId");
  const events = timeline.readView?.() ?? timeline.readAll();
  const draft = events.find((ev) => ev.id === draftId && ev.kind === "draft");
  if (!draft) throw new Error(`未找到草稿：${draftId}`);
  const closed = collectClosedDraftIds(events);
  if (!closed.has(draft.id)) throw new Error(`草稿当前处于待讨论状态，无需撤回：${draftId}`);

  // Find latest closing decision for this draft
  let lastClose: TimelineEvent | undefined;
  for (const ev of events) {
    if (ev.kind !== "decision") continue;
    const closedMulti = Array.isArray(ev.data?.closedDraftIds) ? ev.data.closedDraftIds : [];
    if (ev.data?.closedDraftId === draft.id || ev.supersedes === draft.id || closedMulti.includes(draft.id)) {
      lastClose = ev;
    }
  }
  const actor = input.actor?.trim() || "human";
  const mode = typeof lastClose?.data?.adoptedMode === "string"
    ? lastClose.data.adoptedMode
    : (lastClose?.data?.discarded === true ? "discard" : "commit");
  const nodeId = typeof lastClose?.data?.nodeId === "string" && lastClose.data.nodeId.trim()
    ? lastClose.data.nodeId.trim()
    : undefined;
  let updatedNode: BlueprintNode | undefined;
  let conflict = false;
  let reopenOnly = input.reopenOnly === true;
  let preservedCurrentText = false;
  let preservedCurrentNode = false;
  let reason: string | undefined;
  let preview: { previousSummary?: string; adoptedSummary?: string; currentSummary?: string } | undefined;

  const noOpChange = lastClose?.data?.noOpChange === true || lastClose?.data?.actualChanged === false;
  const prevSummary = typeof lastClose?.data?.previousSummary === "string" ? lastClose.data.previousSummary : undefined;
  const adoptedSummary = typeof lastClose?.data?.adoptedSummary === "string" ? lastClose.data.adoptedSummary : undefined;
  const adoptedTitle = typeof lastClose?.data?.adoptedTitle === "string" ? lastClose.data.adoptedTitle : undefined;
  const initialNoteCount = typeof lastClose?.data?.initialNoteCount === "number" ? lastClose.data.initialNoteCount : 0;

  if (nodeId && !reopenOnly && !noOpChange) {
    if (lastClose?.data?.createdNewNode === true || mode === "new") {
      const bp = store.load();
      const existing = bp.nodes.find((n) => n.id === nodeId);
      if (existing) {
        const expectedSummary = adoptedSummary ?? draft.summary;
        const summaryEdited = (existing.summary ?? "").trim() !== expectedSummary.trim();
        const titleEdited = adoptedTitle !== undefined && existing.title.trim() !== adoptedTitle.trim();
        const hasNewNotes = (existing.notes?.length ?? 0) > initialNoteCount;
        const hasChildren = bp.nodes.some((n) => n.parentId === nodeId);
        if (summaryEdited || titleEdited || hasNewNotes || hasChildren) {
          conflict = true; reopenOnly = true; preservedCurrentNode = true; updatedNode = existing;
          reason = hasChildren ? "node_has_children_after_adopt" : (hasNewNotes ? "node_has_notes_after_adopt" : "node_modified_after_adopt");
          preview = { adoptedSummary: expectedSummary, currentSummary: existing.summary ?? "" };
        } else {
          store.removeNode(nodeId);
        }
      }
    } else if (mode === "note") {
      const noteId = typeof lastClose?.data?.noteId === "string" ? lastClose.data.noteId : undefined;
      updatedNode = store.removeNote(nodeId, noteId, draft.summary);
    } else if (mode === "merge") {
      const existing = store.getNode(nodeId);
      if (existing) {
        const curSummary = existing.summary ?? "";
        const recordedLines = Array.isArray(lastClose?.data?.addedLines)
          ? lastClose.data.addedLines.filter((x): x is string => typeof x === "string" && x.trim().length > 0)
          : (typeof lastClose?.data?.addedLine === "string" && lastClose.data.addedLine.trim() ? [lastClose.data.addedLine] : []);
        if (recordedLines.length === 0) {
          updatedNode = existing; preservedCurrentText = true;
        } else if (adoptedSummary !== undefined && curSummary.trim() === adoptedSummary.trim()) {
          const nextSummary = prevSummary !== undefined
            ? prevSummary
            : recordedLines.reduce((acc, line) => removeLastExactLine(acc, line).summary, curSummary);
          store.addNode({ ...existing, summary: nextSummary });
          updatedNode = store.getNode(nodeId);
        } else {
          const prevText = prevSummary ?? "";
          const canSafelyStripAll = recordedLines.every((line) => countMatchingLines(curSummary, line) > countMatchingLines(prevText, line));
          if (canSafelyStripAll) {
            const nextSummary = recordedLines.reduce((acc, line) => removeLastExactLine(acc, line).summary, curSummary);
            store.addNode({ ...existing, summary: nextSummary });
            updatedNode = store.getNode(nodeId);
          } else {
            conflict = true; reopenOnly = true; preservedCurrentText = true; updatedNode = existing;
            reason = "summary_modified_after_adopt";
            preview = {
              ...(prevSummary !== undefined ? { previousSummary: prevSummary } : {}),
              ...(adoptedSummary !== undefined ? { adoptedSummary } : {}),
              currentSummary: curSummary,
            };
          }
        }
      }
    }
  } else if (nodeId) {
    updatedNode = store.getNode(nodeId);
    if (noOpChange || reopenOnly) preservedCurrentText = true;
  }

  const event = timeline.append({
    kind: "decision",
    topic: nodeId || draft.topic,
    actor,
    summary: conflict
      ? `检测到后续手改，已保留当前蓝图正文并重开草稿「${draft.summary.slice(0, 60)}」待讨论`
      : `撤回草稿处理「${draft.summary.slice(0, 60)}」，恢复为待讨论`,
    data: {
      reopenedDraftId: draft.id, unadoptMode: mode,
      ...(reopenOnly ? { reopenOnly: true } : {}),
      ...(conflict ? { conflict: true, reason } : {}),
      ...(nodeId ? { nodeId } : {}),
    },
  });
  return {
    reopened: true, draftId: draft.id, mode, event,
    ...(nodeId ? { nodeId } : {}), ...(updatedNode ? { node: updatedNode } : {}),
    ...(conflict ? { conflict: true } : {}), ...(reopenOnly ? { reopenOnly: true } : {}),
    ...(preservedCurrentText ? { preservedCurrentText: true } : {}),
    ...(preservedCurrentNode ? { preservedCurrentNode: true } : {}),
    ...(reason ? { reason } : {}), ...(preview ? { preview } : {}),
  };
}

export interface CleanupDraftsInput {
  draftIds?: string[];
  topic?: string;
  beforeIso?: string;
  all?: boolean;
  reason?: string;
  actor?: string;
}

export interface CleanupDraftsResult {
  ok: true;
  closedCount: number;
  closedDraftIds: string[];
  remainingOpenCount: number;
  event?: TimelineEvent;
}

export function discardDraftInTimeline(
  timeline: TimelineReaderWriter,
  draftId: string,
  actor = "human",
): { discarded: true; draftId: string; event: TimelineEvent } {
  const id = typeof draftId === "string" ? draftId.trim() : "";
  if (!id) throw new Error("discardDraft 需要非空的 draftId");
  const draft = findOpenDraft(timeline.readView?.() ?? timeline.readAll(), id);
  const event = timeline.append({
    kind: "decision",
    topic: draft.topic,
    actor: actor.trim() || "human",
    supersedes: draft.id,
    summary: `丢弃草稿：${draft.summary.slice(0, 60)}`,
    data: { discarded: true, closedDraftId: draft.id },
  });
  return { discarded: true, draftId: draft.id, event };
}

/**
 * Batch-close open scratchpad drafts with a single auditable `decision` event.
 * Preserves timeline traceability and individual `unadopt_draft` reopen support.
 */
export function cleanupDraftsInTimeline(
  timeline: TimelineReaderWriter,
  input: CleanupDraftsInput,
): CleanupDraftsResult {
  const requestedIds: string[] = [];
  const seenIds = new Set<string>();
  if (Array.isArray(input?.draftIds)) {
    for (const rawId of input.draftIds) {
      const id = typeof rawId === "string" ? rawId.trim() : "";
      if (id && !seenIds.has(id)) {
        seenIds.add(id);
        requestedIds.push(id);
      }
    }
  }
  const topic = typeof input?.topic === "string" ? input.topic.trim() : "";
  const beforeIso = typeof input?.beforeIso === "string" ? input.beforeIso.trim() : "";
  const all = input?.all === true;
  const reason = typeof input?.reason === "string" ? input.reason.trim() : "";
  const actor = input?.actor?.trim() || "coordinator";

  if (requestedIds.length === 0 && !topic && !beforeIso && !all) {
    throw new Error("cleanup_drafts 必须至少提供 draftIds / topic / beforeIso 之一或显式传 all: true，防止误清空草稿");
  }

  const cutoffMs = beforeIso ? Date.parse(beforeIso) : Number.NaN;
  if (beforeIso && !Number.isFinite(cutoffMs)) {
    throw new Error(`无效的 beforeIso 时间格式：${beforeIso}`);
  }

  const events = timeline.readView?.() ?? timeline.readAll();
  const closed = collectClosedDraftIds(events);
  const openDrafts = events.filter((ev) => ev.kind === "draft" && !closed.has(ev.id));

  let targets = openDrafts;
  if (requestedIds.length > 0) {
    const idSet = new Set(requestedIds);
    targets = targets.filter((d) => idSet.has(d.id));
  }
  if (topic) {
    targets = targets.filter((d) => d.topic === topic);
  }
  if (beforeIso) {
    targets = targets.filter((d) => {
      const ts = Date.parse(d.recordedAt);
      return Number.isFinite(ts) && ts < cutoffMs;
    });
  }

  const targetIds = targets.map((d) => d.id);
  if (targetIds.length === 0) {
    return {
      ok: true,
      closedCount: 0,
      closedDraftIds: [],
      remainingOpenCount: openDrafts.length,
    };
  }

  const uniqueTopics = new Set(targets.map((d) => d.topic).filter(Boolean));
  const eventTopic = topic || (uniqueTopics.size === 1 ? [...uniqueTopics][0] : "scratchpad");
  const event = timeline.append({
    kind: "decision",
    topic: eventTopic,
    actor,
    summary: reason
      ? `批量清理 ${targetIds.length} 条草稿：${reason}`
      : `批量清理 ${targetIds.length} 条草稿`,
    data: {
      discarded: true,
      batchCleanup: true,
      closedDraftIds: targetIds,
      ...(reason ? { reason } : {}),
    },
  });

  return {
    ok: true,
    closedCount: targetIds.length,
    closedDraftIds: targetIds,
    remainingOpenCount: openDrafts.length - targetIds.length,
    event,
  };
}
