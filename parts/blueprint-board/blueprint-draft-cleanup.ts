import type { TimelineEvent, TimelineReaderWriter } from "../../core/contracts.ts";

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

export function findOpenDraft(events: readonly TimelineEvent[], draftId: string): TimelineEvent {
  const closed = collectClosedDraftIds(events);
  const draft = events.find((ev) => ev.id === draftId && ev.kind === "draft");
  if (!draft) throw new Error(`未找到草稿：${draftId}`);
  if (closed.has(draft.id)) throw new Error(`草稿已关闭：${draftId}`);
  return draft;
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
