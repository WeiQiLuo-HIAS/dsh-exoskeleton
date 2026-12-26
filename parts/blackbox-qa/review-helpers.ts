/** Review types, atomic metadata helpers, backlog auto-continue unlocking, and timeline/event recording. */
import { isFinalTicket } from "../../core/ticket-finality.ts";
import { reviewRecord } from "../../core/room-record.ts";
import { existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type {
  TicketFinalizeHook,
  TimelineEvent,
  TimelineReaderWriter,
} from "../../core/contracts.ts";
import {
  readTicketMeta,
  renameWithRetry,
  type BlackboxReviewInput,
  type Verdict,
} from "./validator.ts";

export interface SubmitBlackboxReviewInput extends BlackboxReviewInput {
  ticketsRoot: string;
  timeline: TimelineReaderWriter;
  emit: (event: string, payload: unknown) => void;
  ticketId: string;
  lesson?: string;
  actor?: string;
  workspaceDir?: string;
  finalizeHooks?: TicketFinalizeHook[];
}

export interface VerificationSlotRecord {
  id: string;
  testedVersion: string;
  verdict: Verdict;
  actor: string;
  environment?: string;
  coveredScope?: string[];
  uncoveredScope?: string[];
  operations?: string[];
  evidenceImages?: string[];
  reviewPath?: string;
  reportSummary: string;
  staleForCurrentVersion?: boolean;
  at: string;
}

export interface SubmitBlackboxReviewResult {
  ticketId: string;
  verdict: Verdict;
  missingBlocks: string[];
  report: string;
  reviewMarkdown: string;
  reviewPath: string;
  moved: boolean;
  merged: boolean;
  conflict?: boolean;
  mergeDetail?: string;
  blueprintCheck?: string;
  evidenceImages?: string[];
  testedVersion?: string;
  verification?: VerificationSlotRecord;
  autoReworked?: boolean;
  reworkCount?: number;
  remainingReworkRounds?: number;
  escalatedToHuman?: boolean;
  stalledNoNewEvidence?: boolean;
  escalationQuestionId?: string;
  unlockedNextTickets?: string[];
  nextHints?: string[];
  ticketDir: string;
  ticketEvent: TimelineEvent;
  lessonEvent?: TimelineEvent;
}

export interface OutcomeInput {
  input: SubmitBlackboxReviewInput;
  ticketId: string;
  actor: string;
  verdict: Verdict;
  requestedVerdict?: Verdict;
  missingBlocks: string[];
  report: string;
  reviewMarkdown: string;
  reviewPath: string;
  ticketDir: string;
  moved: boolean;
  merged: boolean;
  conflict?: boolean;
  mergeDetail?: string;
  blueprintCheck?: string;
  evidenceImages?: string[];
  testedVersion?: string;
  verification?: VerificationSlotRecord;
  autoReworked?: boolean;
  reworkCount?: number;
  remainingReworkRounds?: number;
  escalatedToHuman?: boolean;
  stalledNoNewEvidence?: boolean;
  escalationQuestionId?: string;
  unlockedNextTickets?: string[];
  nextHints?: string[];
}

export function cleanStringList(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out = raw.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim());
  return out.length > 0 ? out : undefined;
}

export function writeMetaAtomicRaw(metaPath: string, meta: Record<string, unknown>): void {
  const clean = { ...meta };
  delete clean.status;
  const tmp = `${metaPath}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(clean, null, 2)}\n`, "utf8");
  renameWithRetry(tmp, metaPath);
}

export function unlockDependentBacklogTickets(
  ticketsRoot: string,
  completedTicketId: string,
  completedAutoContinue: boolean,
  timeline: TimelineReaderWriter,
  emit: (event: string, payload: unknown) => void,
  actor: string,
): string[] {
  const backlogRoot = join(ticketsRoot, "backlog");
  const doneRoot = join(ticketsRoot, "done");
  if (!existsSync(backlogRoot)) return [];
  const doneIds = new Set<string>(
    existsSync(doneRoot)
      ? readdirSync(doneRoot).filter((n) => isFinalTicket(join(doneRoot, n)))
      : [],
  );
  doneIds.add(completedTicketId);
  const unlocked: string[] = [];
  for (const name of readdirSync(backlogRoot).sort()) {
    const dir = join(backlogRoot, name);
    if (!statSync(dir).isDirectory()) continue;
    const meta = readTicketMeta(dir);
    if (!meta) continue;
    const deps = Array.isArray(meta.dependsOn) ? meta.dependsOn.filter((d): d is string => typeof d === "string") : [];
    if (!deps.includes(completedTicketId)) continue;
    if (!deps.every((d) => doneIds.has(d))) continue;
    const allowAuto = completedAutoContinue || meta.autoContinueOnPass === true;
    if (!allowAuto) continue;
    if (meta.held) {
      delete meta.held;
      writeMetaAtomicRaw(join(dir, "meta.json"), meta);
    }
    unlocked.push(name);
  }
  if (unlocked.length > 0) {
    timeline.append({
      kind: "ticket",
      topic: completedTicketId,
      actor,
      summary: `独立验收通过 ${completedTicketId}，按授权自动解锁下一项：${unlocked.join(", ")}`,
      data: { action: "auto_continue", fromTicketId: completedTicketId, unlockedNextTickets: unlocked },
    });
    emit("ticket.auto_continued", {
      event: "ticket.auto_continued",
      fromTicketId: completedTicketId,
      unlockedTicketIds: unlocked,
      actor,
      at: new Date().toISOString(),
    });
  }
  return unlocked;
}

export function recordAndEmitReview(p: OutcomeInput): SubmitBlackboxReviewResult {
  const {
    input, ticketId, actor, verdict, requestedVerdict, missingBlocks, report, reviewMarkdown, reviewPath, ticketDir,
    moved, merged, conflict, mergeDetail, blueprintCheck, evidenceImages, testedVersion, verification,
    autoReworked, reworkCount, remainingReworkRounds, escalatedToHuman, stalledNoNewEvidence, escalationQuestionId, unlockedNextTickets, nextHints,
  } = p;
  const hasEvidence = Array.isArray(evidenceImages) && evidenceImages.length > 0;
  const summary = conflict !== undefined && verdict === "blocked" && requestedVerdict === "pass"
    ? `QA pass blocked on merge: ${ticketId} kept in in-review`
    : autoReworked
      ? `QA fail -> auto rework #${reworkCount}: ${ticketId} moved back to in-progress`
      : escalatedToHuman
        ? `QA fail -> escalated to human (${escalationQuestionId}): ${ticketId}`
        : `QA ${verdict}: ${ticketId}${moved ? " moved to done" : " kept in in-review"}`;
  const ticketEvent = input.timeline.append({
    kind: "ticket",
    topic: ticketId,
    actor,
    summary,
    data: {
      ticketId,
      verdict,
      ...(requestedVerdict && requestedVerdict !== verdict ? { requestedVerdict } : {}),
      ...(testedVersion ? { testedVersion } : {}),
      ...reviewRecord(testedVersion, report, missingBlocks, blueprintCheck, verification),
      missingBlocks,
      moved,
      merged,
      ...(conflict !== undefined ? { conflict } : {}),
      ...(mergeDetail ? { mergeDetail } : {}),
      reviewPath,
      ...(blueprintCheck ? { blueprintCheck } : {}),
      ...(hasEvidence ? { evidenceImages } : {}),
      ...(autoReworked !== undefined ? { autoReworked } : {}),
      ...(reworkCount !== undefined ? { reworkCount } : {}),
      ...(remainingReworkRounds !== undefined ? { remainingReworkRounds } : {}),
      ...(escalatedToHuman !== undefined ? { escalatedToHuman } : {}),
      ...(stalledNoNewEvidence !== undefined ? { stalledNoNewEvidence } : {}),
      ...(escalationQuestionId ? { escalationQuestionId } : {}),
      ...(unlockedNextTickets?.length ? { unlockedNextTickets } : {}),
    },
  });
  const lesson = input.lesson?.trim();
  const lessonEvent = lesson
    ? input.timeline.append({
        kind: "lesson",
        topic: ticketId,
        actor,
        summary: lesson,
        data: { ticketId, verdict, ...(conflict ? { conflict: true } : {}), source: "blackbox-qa" },
      })
    : undefined;
  input.emit("qa.reviewed", {
    ...ticketEvent,
    ticketId,
    verdict,
    ...(requestedVerdict && requestedVerdict !== verdict ? { requestedVerdict } : {}),
    ...(testedVersion ? { testedVersion } : {}),
    ...(verification ? { verification } : {}),
    missingBlocks,
    report,
    ...(blueprintCheck ? { blueprintCheck } : {}),
    ...(hasEvidence ? { evidenceImages } : {}),
    moved,
    merged,
    ...(conflict !== undefined ? { conflict } : {}),
    ...(mergeDetail ? { mergeDetail } : {}),
    ...(autoReworked !== undefined ? { autoReworked } : {}),
    ...(reworkCount !== undefined ? { reworkCount } : {}),
    ...(remainingReworkRounds !== undefined ? { remainingReworkRounds } : {}),
    ...(escalatedToHuman !== undefined ? { escalatedToHuman } : {}),
    ...(stalledNoNewEvidence !== undefined ? { stalledNoNewEvidence } : {}),
    ...(escalationQuestionId ? { escalationQuestionId } : {}),
    ...(unlockedNextTickets?.length ? { unlockedNextTickets } : {}),
    reviewPath,
    event: ticketEvent,
    ...(lessonEvent ? { lessonEvent } : {}),
  });
  return {
    ticketId,
    verdict,
    missingBlocks,
    report,
    reviewMarkdown,
    reviewPath,
    moved,
    merged,
    ...(conflict !== undefined ? { conflict } : {}),
    ...(mergeDetail ? { mergeDetail } : {}),
    ...(blueprintCheck ? { blueprintCheck } : {}),
    ...(hasEvidence ? { evidenceImages } : {}),
    ...(testedVersion ? { testedVersion } : {}),
    ...(verification ? { verification } : {}),
    ...(autoReworked !== undefined ? { autoReworked } : {}),
    ...(reworkCount !== undefined ? { reworkCount } : {}),
    ...(remainingReworkRounds !== undefined ? { remainingReworkRounds } : {}),
    ...(escalatedToHuman !== undefined ? { escalatedToHuman } : {}),
    ...(stalledNoNewEvidence !== undefined ? { stalledNoNewEvidence } : {}),
    ...(escalationQuestionId ? { escalationQuestionId } : {}),
    ...(unlockedNextTickets?.length ? { unlockedNextTickets } : {}),
    ...(nextHints?.length ? { nextHints } : {}),
    ticketDir,
    ticketEvent,
    ...(lessonEvent ? { lessonEvent } : {}),
  };
}
