import { MERGE_PENDING } from "../../core/ticket-finality.ts";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, isAbsolute, join, relative, resolve } from "node:path";
import {
  WORKBENCH_DIR_NAME,
  resolveTicketsRoot,
  type PartDefinition,
  type PartEnv,
} from "../../core/contracts.ts";
import {
  WB_REVIEW_PARAMETERS,
  buildFullReviewReport,
  formatReviewMarkdown,
  normalizeEvidenceImages,
  parseReviewMarkdown,
  readTicketMeta,
  renameWithRetry,
  requireBlueprintCheckWhenCommitted,
  validateVerdict,
  type BlackboxReview,
  type BlackboxReviewInput,
  type Verdict,
} from "./validator.ts";
import {
  cleanStringList,
  recordAndEmitReview,
  unlockDependentBacklogTickets,
  writeMetaAtomicRaw,
  type SubmitBlackboxReviewInput,
  type SubmitBlackboxReviewResult,
  type VerificationSlotRecord,
} from "./review-helpers.ts";
import { handleAutoReworkOrEscalate, runFinalizeHooks } from "./review-rework.ts";

export {
  formatReviewMarkdown,
  parseReviewMarkdown,
  validateVerdict,
  type BlackboxReview,
  type BlackboxReviewInput,
  type Verdict,
};
export type {
  SubmitBlackboxReviewInput,
  SubmitBlackboxReviewResult,
  VerificationSlotRecord,
};

export async function submitBlackboxReview(
  input: SubmitBlackboxReviewInput,
): Promise<SubmitBlackboxReviewResult> {
  if (!input || typeof input !== "object") throw new Error("submitBlackboxReview requires an input object.");
  if (!input.timeline || typeof input.timeline.append !== "function") throw new Error("timeline must provide append().");
  if (typeof input.emit !== "function") throw new Error("emit must be a function.");
  if (typeof input.ticketsRoot !== "string" || input.ticketsRoot.trim().length === 0) {
    throw new Error("ticketsRoot must be a non-empty path.");
  }
  const ticketId = typeof input.ticketId === "string" ? input.ticketId.trim() : "";
  if (!ticketId || ticketId === "." || ticketId === ".." || /[\\/]/.test(ticketId) || ticketId.includes("\0")) {
    throw new Error(`Invalid ticketId ${JSON.stringify(input.ticketId)}: expected a single directory name.`);
  }
  const baseReview = validateVerdict(input);
  const blueprintCheck = typeof input.blueprintCheck === "string" ? input.blueprintCheck.trim() : "";
  const evidenceImages = normalizeEvidenceImages(input.evidenceImages);
  const fullReport = buildFullReviewReport(baseReview.report, blueprintCheck, evidenceImages);
  const review: BlackboxReview = { ...baseReview, report: fullReport };

  const ticketsRoot = resolve(input.ticketsRoot);
  const inReviewRoot = join(ticketsRoot, "in-review");
  const doneRoot = join(ticketsRoot, "done");
  const sourceDir = join(inReviewRoot, ticketId);
  const doneDir = join(doneRoot, ticketId);
  if (!existsSync(sourceDir) || !statSync(sourceDir).isDirectory()) {
    throw new Error(`Ticket "${ticketId}" not found in ${inReviewRoot}.`);
  }

  const shouldMove = review.verdict === "pass";
  if (shouldMove && existsSync(doneDir)) {
    throw new Error(`Cannot move ticket "${ticketId}" to ${doneRoot}: destination already exists.`);
  }

  const ticketsParent = resolve(ticketsRoot, "..");
  const inferredWorkspace = basename(ticketsParent) === WORKBENCH_DIR_NAME
    ? resolve(ticketsParent, "..")
    : ticketsParent;
  const workspaceDir = input.workspaceDir ? resolve(input.workspaceDir) : inferredWorkspace;
  const meta = readTicketMeta(sourceDir);
  const actor = typeof input.actor === "string" && input.actor.trim() ? input.actor.trim() : "qa";
  const deliveredBy = typeof meta?.deliveredBy === "string" ? meta.deliveredBy.trim() : "";
  const currentDeliveryVersion = typeof meta?.deliveryVersion === "string" && meta.deliveryVersion.trim()
    ? meta.deliveryVersion.trim()
    : "v1";
  const requestedTestedVersion = typeof input.testedVersion === "string" && input.testedVersion.trim()
    ? input.testedVersion.trim()
    : currentDeliveryVersion;

  // Hard separation of duties: developer cannot self-sign their own delivery as "pass"
  if (review.verdict === "pass" && deliveredBy && deliveredBy.toLowerCase() === actor.toLowerCase()) {
    throw new Error(
      `开发交付者 "${deliveredBy}" 不能为自己提交的版本（${currentDeliveryVersion}）自签验收通过，请由独立验收者从用户入口实操核验。`,
    );
  }
  // Version binding: old-version pass cannot silently verify a newer delivery
  if (review.verdict === "pass" && meta?.deliveryVersion && requestedTestedVersion !== currentDeliveryVersion) {
    throw new Error(
      `验收针对的版本 "${requestedTestedVersion}" 与当前交付版本 "${currentDeliveryVersion}" 不一致，旧版验收凭据不能直接放行新版。`,
    );
  }

  requireBlueprintCheckWhenCommitted(workspaceDir, meta, review.verdict, blueprintCheck);

  const environment = typeof input.environment === "string" && input.environment.trim() ? input.environment.trim() : undefined;
  const coveredScope = cleanStringList(input.coveredScope);
  const uncoveredScope = cleanStringList(input.uncoveredScope) ?? (review.missingBlocks.length > 0 ? [...review.missingBlocks] : undefined);
  const operations = cleanStringList(input.operations);
  if (shouldMove && uncoveredScope?.length) throw new Error("尚有未覆盖范围，不可通过。");
  let restoreAfterPass: (() => void) | undefined;
  if (shouldMove && meta?.executionMode === "participants") {
    // Direct wb_review and project-team must gate the same delivery before any
    // review file, board column, finalize hook or downstream task is touched.
    const { checkParticipantPass } = await import("../../core/participant-review/pass.mjs");
    const { restoreRecord } = await import("../../core/participant-review/records.mjs");
    const { readTicketSource, ticketReference } = await import("../../core/participant-review/ticket.mjs");
    const { BlueprintReader } = await import("../../core/blueprint-reader.ts");
    const board = new BlueprintReader({ workspaceDir });
    const guidePath = join(sourceDir, "usage-guide.md");
    const usageGuideMd = readFileSync(guidePath, "utf8");
    const currentRef = () => ticketReference(workspaceDir, readTicketSource(sourceDir, ticketId, "in-review"));
    const ticketRef = currentRef();
    const recovered = await checkParticipantPass({
      workspaceDir, board, timeline: input.timeline, ticketId, ticketRef, meta, usageGuideMd, actor,
      testedVersion: input.testedVersion?.trim(), environment, operations, coveredScope, blueprintCheck,
    });
    // Manifest and preview inspection yield to other writers.
    if (JSON.stringify(readTicketMeta(sourceDir)) !== JSON.stringify(meta) ||
        readFileSync(guidePath, "utf8") !== usageGuideMd || (recovered && currentRef() !== ticketRef)) {
      throw new Error("核对期间工单或使用说明已变更，请重新读取当前交付。");
    }
    if (recovered) restoreAfterPass = () => restoreRecord({ actor, timeline: input.timeline }, recovered);
  }

  const markdown = formatReviewMarkdown(review);
  const sourceReviewPath = join(sourceDir, "review.md");
  const prevReview = existsSync(sourceReviewPath) ? readFileSync(sourceReviewPath, "utf8") : undefined;
  writeFileSync(sourceReviewPath, markdown, "utf8");

  const nowIso = new Date().toISOString();

  let ticketDir = sourceDir;
  let autoReworkHandled = false;
  let autoReworked = false;
  let reworkCount = typeof meta?.reworkCount === "number" ? meta.reworkCount : 0;
  let remainingReworkRounds: number | undefined;
  let escalatedToHuman = false;
  let stalledNoNewEvidence: boolean | undefined;
  let escalationQuestionId: string | undefined;

  if (shouldMove) {
    mkdirSync(doneRoot, { recursive: true });
    // Publish the marker with the rename. Interrupted finalization must fail closed for dependants.
    writeFileSync(join(sourceDir, MERGE_PENDING), nowIso, "utf8");
    renameWithRetry(sourceDir, doneDir);
    ticketDir = doneDir;
  }

  const verificationRecord: VerificationSlotRecord = {
    id: `V-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    testedVersion: requestedTestedVersion,
    verdict: review.verdict,
    actor,
    ...(environment ? { environment } : {}),
    ...(coveredScope ? { coveredScope } : {}),
    ...(uncoveredScope ? { uncoveredScope } : {}),
    ...(operations ? { operations } : {}),
    ...(evidenceImages.length > 0 ? { evidenceImages } : {}),
    reviewPath: relative(workspaceDir, join(ticketDir, "review.md")).replaceAll("\\", "/"),
    reportSummary: review.report.trim().slice(0, 320),
    staleForCurrentVersion: Boolean(meta?.deliveryVersion && requestedTestedVersion !== currentDeliveryVersion),
    at: nowIso,
  };

  if (meta && existsSync(join(ticketDir, "meta.json"))) {
    const prevList = Array.isArray(meta.verifications) ? (meta.verifications as VerificationSlotRecord[]) : [];
    const updatedMeta: Record<string, unknown> = {
      ...meta,
      lastVerification: verificationRecord,
      verifications: [...prevList, verificationRecord].slice(-20),
    };
    writeMetaAtomicRaw(join(ticketDir, "meta.json"), updatedMeta);
  }

  let merged = false;
  let mergeDetail: string | undefined;
  if (shouldMove) {
    const hookOutcome = await runFinalizeHooks({
      input, ticketId, actor, workspaceDir, sourceDir, doneDir, ticketDir, sourceReviewPath,
      prevReview, meta, review, blueprintCheck, evidenceImages, requestedTestedVersion, verificationRecord,
    });
    if (hookOutcome.blockedResult) {
      rmSync(join(sourceDir, MERGE_PENDING), { force: true });
      return hookOutcome.blockedResult;
    }
    rmSync(join(doneDir, MERGE_PENDING), { force: true });
    merged = hookOutcome.merged;
    mergeDetail = hookOutcome.mergeDetail;
    restoreAfterPass?.();
  }

  let unlockedNextTickets: string[] = [];
  const nextHints: string[] = [];

  if (review.verdict === "fail" && meta?.autoReworkOnFail === true) {
    const outcome = handleAutoReworkOrEscalate({
      input, ticketsRoot, workspaceDir, sourceDir, ticketId, actor, nowIso,
      meta, review, requestedTestedVersion, verificationRecord, reworkCount,
    });
    autoReworkHandled = true;
    ticketDir = outcome.ticketDir;
    autoReworked = outcome.autoReworked;
    reworkCount = outcome.reworkCount;
    remainingReworkRounds = outcome.remainingReworkRounds;
    escalatedToHuman = outcome.escalatedToHuman;
    stalledNoNewEvidence = outcome.stalledNoNewEvidence;
    escalationQuestionId = outcome.escalationQuestionId;
    nextHints.push(outcome.hint);
  } else if (shouldMove) {
    unlockedNextTickets = unlockDependentBacklogTickets(
      ticketsRoot,
      ticketId,
      meta?.autoContinueOnPass === true,
      input.timeline,
      input.emit,
      actor,
    );
    if (unlockedNextTickets.length > 0) {
      nextHints.push(`独立验收已通过，并按授权自动解锁下一项：${unlockedNextTickets.join(", ")}。`);
    }
    if (meta?.requireHumanDecision === true) {
      nextHints.push(`客观功能验收已通过，但本事项仍标记需要人类本人作主观决定，不可由验收替代个人结论。`);
    }
  } else if (review.verdict === "unverified" || review.verdict === "blocked") {
    nextHints.push("当前受限于环境或材料未能验证，已记为未通过放行，不代表功能通过或失败。");
  }

  return recordAndEmitReview({
    input,
    ticketId,
    actor,
    verdict: review.verdict,
    missingBlocks: review.missingBlocks,
    report: review.report,
    reviewMarkdown: markdown,
    reviewPath: join(ticketDir, "review.md"),
    ticketDir,
    moved: shouldMove,
    merged,
    mergeDetail,
    blueprintCheck: blueprintCheck || undefined,
    evidenceImages: evidenceImages.length > 0 ? evidenceImages : undefined,
    testedVersion: requestedTestedVersion,
    verification: verificationRecord,
    ...(autoReworkHandled
      ? {
          autoReworked,
          reworkCount,
          ...(remainingReworkRounds !== undefined ? { remainingReworkRounds } : {}),
          escalatedToHuman,
          ...(stalledNoNewEvidence !== undefined ? { stalledNoNewEvidence } : {}),
          ...(escalationQuestionId ? { escalationQuestionId } : {}),
        }
      : {}),
    ...(unlockedNextTickets.length > 0 ? { unlockedNextTickets } : {}),
    ...(nextHints.length > 0 ? { nextHints } : {}),
  });
}

function ticketsRootFor(env: PartEnv): string {
  const configured = env.config.ticketsRoot;
  if (typeof configured === "string" && configured.trim()) {
    return isAbsolute(configured) ? configured : resolve(env.workspaceDir, configured);
  }
  return resolveTicketsRoot(env.workspaceDir);
}

export const blackboxQaPart: PartDefinition = {
  id: "blackbox-qa",
  name: "黑盒 QA 验收",
  summary:
    "独立黑盒验收把关：不看源码只从真实用户体验出发实测功能，对照蓝图核查是否偷工减料，验收通过后自动合入主工作区。",
  requires: [],
  provides: ["tool:wb_review", "qa:blackbox-review"],
  standalone: true,
  mount(chassis, env) {
    const ticketsRoot = ticketsRootFor(env);
    chassis.registerTool({
      name: "wb_review",
      description:
        "黑盒 QA 验收代理的唯一出口：在隔离环境中以真实用户视角实测后提交完整验收报告。须回答三件事：① 真机可用性结论（verdict）；② 用户视角体验与复现步骤（report）；③ 对照定稿蓝图核查是否滑坡降级及尚缺拼图（blueprintCheck）。仅靠 Mock 替身或存在未测核心路径时严禁判 pass。",
      roles: ["qa"],
      parameters: WB_REVIEW_PARAMETERS,
      async execute(args, callCtx) {
        const ctxActor = typeof callCtx.actor === "string" ? callCtx.actor.trim() : "";
        const argActor = typeof args.actor === "string" ? args.actor.trim() : "";
        const effectiveActor = (ctxActor && ctxActor !== "exo_organ" && ctxActor !== "mcp-http" && ctxActor !== "coordinator")
          ? ctxActor
          : (argActor || ctxActor || "qa");
        return submitBlackboxReview({
          ticketsRoot,
          workspaceDir: callCtx.workspaceDir,
          timeline: chassis.timeline,
          emit: chassis.emit,
          finalizeHooks: chassis.getFinalizeTicketHooks?.(),
          ticketId: args.ticketId as string,
          verdict: args.verdict as Verdict,
          missingBlocks: args.missingBlocks as string[] | undefined,
          report: args.report as string,
          testedVersion: typeof args.testedVersion === "string" ? args.testedVersion : undefined,
          environment: typeof args.environment === "string" ? args.environment : undefined,
          coveredScope: Array.isArray(args.coveredScope) ? (args.coveredScope as string[]) : undefined,
          uncoveredScope: Array.isArray(args.uncoveredScope) ? (args.uncoveredScope as string[]) : undefined,
          operations: Array.isArray(args.operations) ? (args.operations as string[]) : undefined,
          blueprintCheck: args.blueprintCheck as string | undefined,
          evidenceImages: args.evidenceImages as string[] | undefined,
          lesson: args.lesson as string | undefined,
          actor: effectiveActor,
        });
      },
    });
  },
};
