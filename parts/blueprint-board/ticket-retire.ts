import { existsSync, mkdirSync, readdirSync, renameSync, statSync } from "node:fs";
import { join } from "node:path";
import type { BoardHelpers } from "./ticket-actions.ts";
import {
  assertTicketId,
  SAFE_ID,
  writeMetaAtomic,
  type RetireTicketsInput,
  type RetireTicketsResult,
  type TicketColumn,
  type TicketMeta,
} from "./ticket-packet.ts";
import { projectPendingQuestions, resolveQuestion } from "./ticket-questions.ts";

const RETIRABLE_COLUMNS: readonly TicketColumn[] = ["backlog", "in-progress", "in-review"];
const RETIRABLE_SET = new Set<TicketColumn>(RETIRABLE_COLUMNS);
const DEFAULT_RETIRE_REASON = "负责项目的 Agent 确认已解决或已由新方案取代，归档清理";

function renameDirWithRetry(from: string, to: string, maxAttempts = 5): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      renameSync(from, to);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code || "";
      if (attempt >= maxAttempts || !["EPERM", "EBUSY", "EACCES"].includes(code)) throw err;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Math.min(20 * 2 ** attempt, 300));
    }
  }
}

function ticketTimestampMs(dir: string, meta: TicketMeta): number {
  const parsed = typeof meta.createdAt === "string" && meta.createdAt.trim() ? Date.parse(meta.createdAt) : Number.NaN;
  if (Number.isFinite(parsed)) return parsed;
  try {
    return statSync(dir).mtimeMs;
  } catch {
    return Number.NaN;
  }
}

/**
 * Retire/archive stale or superseded non-done tickets into `.workbench/tickets/archived/<ticketId>`.
 * Strictly preserves `done/` independent verification semantics and never moves tickets into `done/`.
 */
export function retireTickets(h: BoardHelpers, input: RetireTicketsInput): RetireTicketsResult {
  const actor = input?.actor?.trim() || "coordinator";
  const reason = input?.reason?.trim() || DEFAULT_RETIRE_REASON;
  const supersededBy = typeof input?.supersededBy === "string" && input.supersededBy.trim()
    ? input.supersededBy.trim()
    : undefined;
  const rawOlderThan = typeof input?.olderThanIso === "string" ? input.olderThanIso.trim() : "";
  const cutoffMs = rawOlderThan ? Date.parse(rawOlderThan) : Number.NaN;
  if (rawOlderThan && !Number.isFinite(cutoffMs)) {
    throw new Error(`无效的 olderThanIso 时间格式：${rawOlderThan}`);
  }

  const explicitIds: string[] = [];
  const seenExplicit = new Set<string>();
  const pushExplicit = (rawId: unknown) => {
    if (typeof rawId !== "string" || !rawId.trim()) return;
    const id = assertTicketId(rawId.trim());
    if (!seenExplicit.has(id)) {
      seenExplicit.add(id);
      explicitIds.push(id);
    }
  };
  pushExplicit(input?.ticketId);
  if (Array.isArray(input?.ticketIds)) {
    for (const rawId of input.ticketIds) pushExplicit(rawId);
  }

  let targetColumns: TicketColumn[] | undefined;
  if (Array.isArray(input?.columns) && input.columns.length > 0) {
    const colList: TicketColumn[] = [];
    const seenCols = new Set<TicketColumn>();
    for (const rawCol of input.columns) {
      const col = typeof rawCol === "string" ? rawCol.trim() : "";
      if (col === "done") {
        throw new Error("retire 仅允许清理 backlog / in-progress / in-review 列，不能动 done 列");
      }
      if (!RETIRABLE_SET.has(col as TicketColumn)) {
        throw new Error(`非法的 retire 列名：${String(rawCol)}（仅支持 backlog | in-progress | in-review）`);
      }
      if (!seenCols.has(col as TicketColumn)) {
        seenCols.add(col as TicketColumn);
        colList.push(col as TicketColumn);
      }
    }
    targetColumns = colList;
  }

  if (explicitIds.length === 0 && !targetColumns && !rawOlderThan) {
    throw new Error("retire 需要指定 ticketId / ticketIds，或提供 columns / olderThanIso 筛选条件");
  }

  const archivedRoot = join(h.ticketsRoot, "archived");
  const candidates: Array<{ ticketId: string; column: TicketColumn; dir: string }> = [];
  const skipped: Array<{ ticketId: string; reason: string }> = [];

  if (explicitIds.length > 0) {
    const allowedCols = targetColumns ? new Set<TicketColumn>(targetColumns) : RETIRABLE_SET;
    for (const id of explicitIds) {
      const doneDir = join(h.ticketsRoot, "done", id);
      if (existsSync(doneDir) && statSync(doneDir).isDirectory()) {
        throw new Error(`工单 ${id} 已位于 done 列（独立验收终态），不允许通过 retire 移动`);
      }
      let matched: { column: TicketColumn; dir: string } | undefined;
      for (const col of RETIRABLE_COLUMNS) {
        const dir = join(h.ticketsRoot, col, id);
        if (existsSync(dir) && statSync(dir).isDirectory()) {
          matched = { column: col, dir };
          break;
        }
      }
      if (!matched) {
        const alreadyArchived = join(archivedRoot, id);
        if (existsSync(alreadyArchived) && statSync(alreadyArchived).isDirectory()) {
          skipped.push({ ticketId: id, reason: "already_archived" });
          continue;
        }
        throw new Error(`未知工单：${id}`);
      }
      if (!allowedCols.has(matched.column)) {
        skipped.push({ ticketId: id, reason: `not_in_columns:${matched.column}` });
        continue;
      }
      if (rawOlderThan) {
        const meta = h.readMeta(matched.dir, id);
        const ts = ticketTimestampMs(matched.dir, meta);
        if (!Number.isFinite(ts) || ts >= cutoffMs) {
          skipped.push({ ticketId: id, reason: "newer_than_cutoff" });
          continue;
        }
      }
      candidates.push({ ticketId: id, column: matched.column, dir: matched.dir });
    }
  } else {
    const scanCols = targetColumns ?? [...RETIRABLE_COLUMNS];
    for (const col of scanCols) {
      const colDir = join(h.ticketsRoot, col);
      if (!existsSync(colDir)) continue;
      const names = readdirSync(colDir)
        .filter((name) => SAFE_ID.test(name) && statSync(join(colDir, name)).isDirectory())
        .sort();
      for (const id of names) {
        const dir = join(colDir, id);
        if (rawOlderThan) {
          const meta = h.readMeta(dir, id);
          const ts = ticketTimestampMs(dir, meta);
          if (!Number.isFinite(ts) || ts >= cutoffMs) continue;
        }
        candidates.push({ ticketId: id, column: col, dir });
      }
    }
  }

  const at = new Date().toISOString();
  const retired: string[] = [];

  if (candidates.length > 0) {
    mkdirSync(archivedRoot, { recursive: true });
    for (const item of candidates) {
      const target = join(archivedRoot, item.ticketId);
      if (existsSync(target)) {
        throw new Error(`归档目录中已存在工单 ${item.ticketId}，无法覆盖`);
      }
    }
    for (const item of candidates) {
      const target = join(archivedRoot, item.ticketId);
      renameDirWithRetry(item.dir, target);
      const meta = h.readMeta(target, item.ticketId);
      meta.retiredAt = at;
      meta.retiredBy = actor;
      meta.retiredReason = reason;
      meta.retiredFrom = item.column;
      if (supersededBy) meta.supersededBy = supersededBy;
      meta.ticketPath = h.rel(join(target, "ticket.md"));
      writeMetaAtomic(join(target, "meta.json"), meta);
      retired.push(item.ticketId);
      h.log(
        "retire",
        item.ticketId,
        actor,
        `归档退役工单 ${item.ticketId}（原列：${item.column}）：${reason}`,
        meta.roleId,
        {
          fromColumn: item.column,
          retiredAt: at,
          retiredBy: actor,
          reason,
          ...(supersededBy ? { supersededBy } : {}),
          archivedPath: h.rel(target),
        },
      );
    }
  }

  const resolvedQuestionIds: string[] = [];
  if (retired.length > 0) {
    const retiredSet = new Set(retired);
    const pendingQuestions = projectPendingQuestions(h.timeline);
    for (const q of pendingQuestions) {
      if (!q.ticketId || !retiredSet.has(q.ticketId)) continue;
      const res = resolveQuestion(h.timeline, h.emit, {
        questionId: q.questionId,
        answer: `关联工单已归档收口：${reason}`,
        actor,
        workspaceDir: h.workspaceDir,
        confirmVersionChange: true,
      });
      if (res.resolved) resolvedQuestionIds.push(q.questionId);
    }
    h.emit("ticket.retired", {
      ticketIds: retired,
      reason,
      actor,
      at,
      ...(supersededBy ? { supersededBy } : {}),
      resolvedQuestionIds,
    });
  }

  return {
    ok: true,
    retired,
    retiredCount: retired.length,
    ...(skipped.length > 0 ? { skipped } : {}),
    resolvedQuestionIds,
    archivedDir: h.rel(archivedRoot),
    reason,
    at,
  };
}
