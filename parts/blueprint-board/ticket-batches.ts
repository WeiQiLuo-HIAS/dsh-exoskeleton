import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { WORKBENCH_DIR_NAME } from "../../core/contracts.ts";
import { assertTicketId, readTicketMeta, writeMetaAtomic, type TicketColumn } from "./ticket-packet.ts";

export type TicketBatchStatus = "pending" | "done" | "failed";

export interface TicketBatch {
  id: string;
  label: string;
  items?: string[];
  status: TicketBatchStatus;
  artifactPath?: string;
  note?: string;
  updatedAt?: string;
}

export interface TicketBatchProgress {
  done: number;
  total: number;
}

export interface TicketBatchResult {
  ticketId: string;
  column: TicketColumn;
  batches: TicketBatch[];
  doneCount: number;
  totalCount: number;
  nextPending: TicketBatch | null;
}

const ACTIVE_COLUMNS: readonly TicketColumn[] = ["backlog", "in-progress", "in-review"];
const VALID_BATCH_STATUS = new Set<TicketBatchStatus>(["pending", "done", "failed"]);

function resolveTicketsRootDir(boardDir: string): string {
  const directActive = ACTIVE_COLUMNS.some((col) => existsSync(join(boardDir, col))) || existsSync(join(boardDir, "done"));
  if (directActive) return boardDir;
  const nested = join(boardDir, WORKBENCH_DIR_NAME, "tickets");
  if (existsSync(nested)) return nested;
  return boardDir;
}

function locateWritableTicket(boardDir: string, ticketId: string): { column: TicketColumn; dir: string } {
  const root = resolveTicketsRootDir(boardDir);
  for (const column of ACTIVE_COLUMNS) {
    const dir = join(root, column, ticketId);
    if (existsSync(dir) && statSync(dir).isDirectory()) return { column, dir };
  }
  const doneDir = join(root, "done", ticketId);
  if (existsSync(doneDir) && statSync(doneDir).isDirectory()) {
    throw new Error(`工单 ${ticketId} 已完成，无法再更新分批存档`);
  }
  throw new Error(`未知工单：${ticketId}`);
}

function cleanItems(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const entry of raw) {
    const text = typeof entry === "string" ? entry.trim() : "";
    if (text) out.push(text);
  }
  return out.length > 0 ? out : undefined;
}

function normalizeBatchStatus(raw: unknown, fallback: TicketBatchStatus = "pending"): TicketBatchStatus {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const s = typeof raw === "string" ? raw.trim() : "";
  if (VALID_BATCH_STATUS.has(s as TicketBatchStatus)) return s as TicketBatchStatus;
  throw new Error(`非法的批次状态 "${String(raw)}"，仅支持 pending / done / failed`);
}

function normalizeBatchList(rawBatches: unknown): TicketBatch[] {
  if (!Array.isArray(rawBatches) || rawBatches.length === 0) {
    throw new Error("batch_plan 需要非空的 batches 批次列表");
  }
  const seen = new Set<string>();
  const now = new Date().toISOString();
  const out: TicketBatch[] = [];
  for (let i = 0; i < rawBatches.length; i += 1) {
    const raw = rawBatches[i];
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      throw new Error(`第 ${i + 1} 个批次必须是对象`);
    }
    const rec = raw as Record<string, unknown>;
    const id = typeof rec.id === "string" && rec.id.trim() ? rec.id.trim() : `B${i + 1}`;
    if (seen.has(id)) throw new Error(`批次编号重复：${id}`);
    seen.add(id);
    const label = typeof rec.label === "string" ? rec.label.trim() : "";
    if (!label) throw new Error(`批次 ${id} 缺少标题 label`);
    const items = cleanItems(rec.items);
    const status = normalizeBatchStatus(rec.status, "pending");
    const artifactPath = typeof rec.artifactPath === "string" && rec.artifactPath.trim() ? rec.artifactPath.trim() : undefined;
    const note = typeof rec.note === "string" && rec.note.trim() ? rec.note.trim() : undefined;
    const updatedAt = typeof rec.updatedAt === "string" && rec.updatedAt.trim() ? rec.updatedAt.trim() : now;
    out.push({
      id,
      label,
      ...(items ? { items } : {}),
      status,
      ...(artifactPath ? { artifactPath } : {}),
      ...(note ? { note } : {}),
      updatedAt,
    });
  }
  return out;
}

function buildResult(ticketId: string, column: TicketColumn, batches: TicketBatch[]): TicketBatchResult {
  const doneCount = batches.filter((b) => b.status === "done").length;
  const nextPending = batches.find((b) => b.status === "pending") ?? null;
  return { ticketId, column, batches, doneCount, totalCount: batches.length, nextPending };
}

export function summarizeBatchProgress(batches: unknown): TicketBatchProgress | undefined {
  if (!Array.isArray(batches) || batches.length === 0) return undefined;
  let done = 0;
  for (const item of batches) {
    if (item && typeof item === "object" && (item as { status?: unknown }).status === "done") done += 1;
  }
  return { done, total: batches.length };
}

/** Write micro-batch plan into ticket meta.json atomically without touching other fields. */
export function planTicketBatches(
  boardDir: string,
  ticketId: string,
  rawBatches: unknown,
): TicketBatchResult {
  const id = assertTicketId(ticketId);
  const found = locateWritableTicket(boardDir, id);
  const batches = normalizeBatchList(rawBatches);
  const meta = readTicketMeta(found.dir, id, `.workbench/tickets/${found.column}/${id}/ticket.md`);
  writeMetaAtomic(join(found.dir, "meta.json"), { ...meta, batches });
  return buildResult(id, found.column, batches);
}

/** Record completion/failure of a single micro-batch with its on-disk artifact path and return nextPending. */
export function checkpointTicketBatch(
  boardDir: string,
  ticketId: string,
  batchId: string,
  status: TicketBatchStatus,
  artifactPath?: string,
  note?: string,
): TicketBatchResult {
  const id = assertTicketId(ticketId);
  const bid = typeof batchId === "string" ? batchId.trim() : "";
  if (!bid) throw new Error("batch_checkpoint 需要非空的 batchId");
  const nextStatus = normalizeBatchStatus(status);
  const found = locateWritableTicket(boardDir, id);
  const meta = readTicketMeta(found.dir, id, `.workbench/tickets/${found.column}/${id}/ticket.md`);
  const existing = Array.isArray(meta.batches) ? meta.batches : [];
  const idx = existing.findIndex((b) => b && b.id === bid);
  if (idx < 0) throw new Error(`工单 ${id} 中未找到批次 ${bid}`);
  const prev = existing[idx];
  const cleanArtifact = typeof artifactPath === "string" && artifactPath.trim() ? artifactPath.trim() : prev.artifactPath;
  const cleanNote = typeof note === "string" && note.trim() ? note.trim() : prev.note;
  const updatedBatch: TicketBatch = {
    ...prev,
    status: nextStatus,
    ...(cleanArtifact ? { artifactPath: cleanArtifact } : {}),
    ...(cleanNote ? { note: cleanNote } : {}),
    updatedAt: new Date().toISOString(),
  };
  const nextBatches = existing.map((b, i) => (i === idx ? updatedBatch : b));
  writeMetaAtomic(join(found.dir, "meta.json"), { ...meta, batches: nextBatches });
  return buildResult(id, found.column, nextBatches);
}
