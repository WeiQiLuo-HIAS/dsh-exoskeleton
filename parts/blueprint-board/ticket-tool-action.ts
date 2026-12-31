import type { PartEnv, WorkbenchChassis, WorkbenchToolDef } from "../../core/contracts.ts";
import type { BlueprintStore } from "./blueprint.ts";
import { optional, raw, text } from "./plan-actions.ts";
import { checkpointTicketBatch, planTicketBatches, type TicketBatchStatus } from "./ticket-batches.ts";
import { deferQuestion, findQuestionHistory, resolveQuestion } from "./ticket-questions.ts";
import type { TicketBoard, TicketColumn } from "./tickets.ts";

export async function executeTicketToolAction(
  chassis: WorkbenchChassis,
  blueprint: BlueprintStore,
  board: TicketBoard,
  args: Record<string, unknown>,
  callCtx: Parameters<WorkbenchToolDef["execute"]>[1],
  env: PartEnv,
): Promise<unknown> {
  const action = text(args, "action");
  const actor = callCtx.actor?.trim() || text(args, "actor") || "coordinator";
  const deps = Array.isArray(args.dependsOn) ? (args.dependsOn as string[]) : undefined;
  if (action === "dispatch") {
    return board.dispatch({
      nodeId: text(args, "nodeId"),
      ...(args.executionMode === "participants" ? { executionMode: "participants" as const } : {}),
      roleId: optional(args, "roleId") || "worker.dev",
      title: optional(args, "title"),
      task: raw(args, "task") || undefined,
      extraNote: raw(args, "extraNote") || undefined,
      reuseFrom: optional(args, "reuseFrom"),
      hold: args.hold === true,
      urgent: args.urgent === true,
      ...(typeof args.skipQa === "boolean" ? { skipQa: args.skipQa } : {}),
      ...(args.tier === "errand_no_qa" ? { tier: "errand_no_qa" as const } : {}),
      dependsOn: deps,
      ...(args.autoReworkOnFail === true ? { autoReworkOnFail: true } : {}),
      ...(typeof args.maxReworkRounds === "number" ? { maxReworkRounds: args.maxReworkRounds } : {}),
      ...(args.autoContinueOnPass === true ? { autoContinueOnPass: true } : {}),
      ...(args.requireHumanDecision === true ? { requireHumanDecision: true } : {}),
      actor,
    });
  }
  if (action === "quick") {
    return board.quick({
      title: text(args, "title"),
      goal: raw(args, "goal") || raw(args, "summary"),
      roleId: optional(args, "roleId"),
      verifyHint: raw(args, "verifyHint") || undefined,
      extraNote: raw(args, "extraNote") || undefined,
      reuseFrom: optional(args, "reuseFrom"),
      hold: args.hold === true,
      urgent: args.urgent === true,
      ...(typeof args.skipQa === "boolean" ? { skipQa: args.skipQa } : {}),
      ...(args.tier === "errand_no_qa" ? { tier: "errand_no_qa" as const } : {}),
      dependsOn: deps,
      ...(args.autoReworkOnFail === true ? { autoReworkOnFail: true } : {}),
      ...(typeof args.maxReworkRounds === "number" ? { maxReworkRounds: args.maxReworkRounds } : {}),
      ...(args.autoContinueOnPass === true ? { autoContinueOnPass: true } : {}),
      ...(args.requireHumanDecision === true ? { requireHumanDecision: true } : {}),
      actor,
    });
  }
  if (action === "release") return board.release(optional(args, "ticketId"), actor);
  if (action === "start") return board.start(text(args, "ticketId"), actor, args.executionMode === "participants" ? "participants" : undefined);
  if (action === "rework") return board.rework(text(args, "ticketId"), raw(args, "reason") || raw(args, "text"), actor);
  if (action === "retire" || action === "archive" || action === "close") {
    const ticketIds = Array.isArray(args.ticketIds)
      ? args.ticketIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim())
      : undefined;
    const columns = Array.isArray(args.columns)
      ? args.columns.filter((x): x is string => typeof x === "string" && x.trim().length > 0).map((x) => x.trim() as TicketColumn)
      : undefined;
    return board.retire({
      ticketId: optional(args, "ticketId"),
      ...(ticketIds?.length ? { ticketIds } : {}),
      ...(columns?.length ? { columns } : {}),
      olderThanIso: optional(args, "olderThanIso"),
      supersededBy: optional(args, "supersededBy"),
      reason: raw(args, "reason") || raw(args, "note") || raw(args, "text") || undefined,
      actor,
    });
  }
  if (action === "intervene") return board.intervene(text(args, "ticketId"), raw(args, "text") || raw(args, "note"), optional(args, "prefix"));
  if (action === "batch_plan") {
    const res = planTicketBatches(board.ticketsRoot, text(args, "ticketId"), args.batches);
    chassis.timeline.append({
      kind: "ticket", topic: res.ticketId, actor,
      summary: `规划分批存档 ${res.ticketId}（共 ${res.totalCount} 批）`,
      data: { action: "batch_plan", ticketId: res.ticketId, totalCount: res.totalCount, doneCount: res.doneCount },
    });
    chassis.emit("ticket.batch_saved", { event: "ticket.batch_saved", action: "batch_plan", ...res, actor, at: new Date().toISOString() });
    return res;
  }
  if (action === "batch_checkpoint") {
    const batchId = text(args, "batchId");
    const status = (text(args, "status") || "done") as TicketBatchStatus;
    const artifactPath = optional(args, "artifactPath");
    const note = raw(args, "note") || undefined;
    const res = checkpointTicketBatch(board.ticketsRoot, text(args, "ticketId"), batchId, status, artifactPath, note);
    chassis.timeline.append({
      kind: "ticket", topic: res.ticketId, actor,
      summary: `分批存档 ${res.ticketId} · ${batchId}（${res.doneCount}/${res.totalCount}）`,
      data: { action: "batch_checkpoint", ticketId: res.ticketId, batchId, status, ...(artifactPath ? { artifactPath } : {}), doneCount: res.doneCount, totalCount: res.totalCount },
    });
    chassis.emit("ticket.batch_saved", {
      event: "ticket.batch_saved", action: "batch_checkpoint", batchId, status, ...(artifactPath ? { artifactPath } : {}), ...res, actor, at: new Date().toISOString(),
    });
    return res;
  }
  if (action === "defer" || action === "open_question") {
    return deferQuestion(chassis.timeline, chassis.emit, {
      topic: args.topic,
      question: raw(args, "question") || raw(args, "text"),
      options: args.options,
      ticketId: args.ticketId,
      artifactVersion: args.artifactVersion,
      runId: args.runId,
      workflowId: args.workflowId,
      goal: args.goal,
      previousDecision: args.previousDecision,
      changeSummary: args.changeSummary,
      waitingImpact: args.waitingImpact,
      actor,
      workspaceDir: env.workspaceDir,
    });
  }
  if (action === "resolve_question") {
    const qid = typeof args.questionId === "string" ? args.questionId.trim() : "";
    const qRecord = qid ? findQuestionHistory(chassis.timeline, qid)?.question : undefined;
    const previewState = blueprint.loadPreview();
    const previewVersionIds = new Set(
      [
        previewState.currentVersionId,
        previewState.approvedVersionId,
        ...previewState.versions.map((v) => v.versionId),
      ].filter((v): v is string => typeof v === "string" && v.trim().length > 0),
    );
    const qArtifactVer = typeof qRecord?.artifactVersion === "string" ? qRecord.artifactVersion.trim() : "";
    const isBoundPreviewVersion = Boolean(qArtifactVer && previewVersionIds.has(qArtifactVer));
    const isWorkflowQuestion = Boolean(
      qRecord
      && !isBoundPreviewVersion
      && (
        qRecord.runId
        || qRecord.workflowId
        || qRecord.askedBy === "workflow-loop"
        || qRecord.actor === "workflow-loop"
        || qRecord.topic.startsWith("workflow:")
        || qArtifactVer.startsWith("wf-")
      ),
    );
    const latestRegistered = previewState.versions.length > 0
      ? previewState.versions[previewState.versions.length - 1]?.versionId
      : undefined;
    const authoritativeArtifactVersion = isWorkflowQuestion
      ? (qArtifactVer || undefined)
      : (previewState.currentVersionId || latestRegistered || previewState.approvedVersionId || undefined);
    return resolveQuestion(chassis.timeline, chassis.emit, {
      questionId: args.questionId,
      answer: raw(args, "answer") || raw(args, "text"),
      actor,
      workspaceDir: env.workspaceDir,
      override: args.override === true,
      currentArtifactVersion: args.currentArtifactVersion,
      authoritativeArtifactVersion,
      seenArtifactVersion: args.seenArtifactVersion,
      confirmVersionChange: args.confirmVersionChange === true,
    });
  }
  if (action === "snapshot" || action === "list") return board.getSnapshot();
  throw new Error(
    `未知的 wb_ticket 操作：${action || "(空)"}（合法 action：list | snapshot | dispatch | quick | release | start | rework | retire | intervene | batch_plan | batch_checkpoint | defer | open_question | resolve_question）`,
  );
}
