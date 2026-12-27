// Human decisions are bound to the current question, workspace and file contents.
import { DEFAULT_GATE_OPTIONS, cleanStr, formatMetricsLine, normalizeDecision, pickBestRound } from "./workflow-details.mjs";

export function createWorkflowGates({ nowFn, openHumanGate, resolveHumanGate, computeArtifactFingerprint, applyRollback, saveRun, emitEvent }) {
  async function openGateForRun(run, args, nowIso) {
    if (run.pendingGate) {
      if ((args.question && args.question !== run.pendingGate.question) || (args.options && JSON.stringify(args.options) !== JSON.stringify(run.pendingGate.options))) {
        return { ok: false, blocked: true, reason: "pending_human_decision", pendingGate: run.pendingGate, error: "请先处理已有拍板问题。" };
      }
      return { ok: true, idempotent: true, runId: run.runId, workspaceDir: run.workspaceDir, status: run.status, pendingGate: run.pendingGate };
    }
    if (run.status === "completed") return { ok: false, reason: "already_completed", error: "已完成的工作流不能重复发起拍板。" };
    const gateStep = (run.steps || []).find((s) => s.kind === "human_gate");
    const options = Array.isArray(args.options) && args.options.length > 0 ? args.options.map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 8) : (gateStep?.options?.length ? gateStep.options : [...DEFAULT_GATE_OPTIONS]);
    const latest = (run.rounds || []).at(-1) || null, summary = cleanStr(args.summary, 400) || latest?.summary || `第 ${run.currentRound} 轮已完成`;
    const mLine = formatMetricsLine(latest?.metrics, latest?.deltaFromPrev);
    const question = cleanStr(args.question, 500) || `【${run.title} · 第 ${run.currentRound}/${run.maxRounds} 轮】${summary}${mLine ? `｜指标：${mLine}` : ""}`;
    const fingerprint = computeArtifactFingerprint(run);
    const artifactVersion = cleanStr(args.artifactVersion, 80) || (fingerprint.startsWith("wf-") ? fingerprint : `wf-${fingerprint}`);
    let questionId = `WFG-${nowFn().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, queuedInKernel = false;
    if (openHumanGate) {
      try {
        const r = await openHumanGate({
          workspaceDir: run.workspaceDir,
          runId: run.runId,
          workflowId: run.workflowId,
          artifactVersion,
          topic: `workflow:${run.workflowId}`,
          question,
          options,
          actor: "workflow-loop",
        });
        if (r?.questionId) { questionId = String(r.questionId); queuedInKernel = true; }
      } catch (err) { return { ok: false, reason: "gate_not_queued", error: String(err.message || err) }; }
      if (!queuedInKernel) return { ok: false, reason: "gate_not_queued", error: "未收到拍板编号，请先核对项目待决队列。" };
    }
    run.status = "waiting_human";
    run.pendingGate = { questionId, round: run.currentRound, question, options, summary, artifactVersion, fingerprint, workspaceDir: run.workspaceDir, queuedInKernel, openedAt: nowIso };
    saveRun(run);
    emitEvent("workflow.human_gate_opened", { runId: run.runId, workflowId: run.workflowId, workspaceDir: run.workspaceDir, round: run.currentRound, questionId, artifactVersion, question, options, at: nowIso });
    return {
      ok: true,
      runId: run.runId,
      workspaceDir: run.workspaceDir,
      status: run.status,
      pendingGate: run.pendingGate,
      nextHints: ["当前正在等待人类本人拍板；在人类答复前不可直接 conclude 或写入长期记忆。"],
    };
  }

  async function submitFeedback(run, args, nowIso) {
    const decision = normalizeDecision(args.decision, args.choice);
    if (!decision) return { ok: false, reason: "invalid_decision", error: "请提供有效决策：approve_finish（满意结束）/ continue（继续微调）/ rollback（回退指定轮次）" };
    const feedback = cleanStr(args.feedback || args.note || args.choice, 500), actor = cleanStr(args.actor, 60) || "human";
    const reqQid = cleanStr(args.questionId, 100);
    const history = Array.isArray(run.gateHistory) ? run.gateHistory : (run.gateHistory = []);
    const existingRec = reqQid
      ? [...history].reverse().find((h) => h.questionId === reqQid)
      : (!run.pendingGate && history.length > 0 && history.at(-1)?.round === run.currentRound ? history.at(-1) : null);
    if (run.pendingGate && reqQid && run.pendingGate.questionId !== reqQid) {
      return { ok: false, conflict: true, reason: "question_mismatch", error: "所答问题不是当前待决问题，请先回读最新问题。" };
    }
    if (!run.pendingGate && (!existingRec || existingRec.round !== run.currentRound || existingRec !== history.at(-1))) {
      return { ok: false, conflict: true, reason: "no_pending_question", error: "当前轮次找不到对应拍板问题，请先读取 status。" };
    }
    if (existingRec && !run.pendingGate) {
      const sameChoice = existingRec.decision === decision && (!feedback || !existingRec.feedback || existingRec.feedback === feedback);
      if (sameChoice && args.override !== true) {
        return {
          ok: true,
          idempotent: true,
          alreadyResolved: true,
          runId: run.runId,
          workspaceDir: run.workspaceDir,
          decision: existingRec.decision,
          feedback: existingRec.feedback,
          status: run.status,
          resolvedAt: existingRec.at,
          resolvedBy: existingRec.actor,
          artifactVersion: existingRec.artifactVersion,
          bestRound: pickBestRound(run),
        };
      }
      if (!sameChoice && args.override !== true) {
        return {
          ok: false,
          conflict: true,
          reason: "already_decided",
          runId: run.runId,
          workspaceDir: run.workspaceDir,
          existingDecision: existingRec,
          requestedDecision: { decision, feedback },
          error: `该轮拍板已于 ${existingRec.at} 生效（原决定：${existingRec.decision}）。如需更改决定，请显式传 override: true。`,
        };
      }
    }
    const expectedVersion = run.pendingGate?.fingerprint || run.pendingGate?.artifactVersion || existingRec?.artifactVersion || "";
    const currentVersion = computeArtifactFingerprint(run);
    if (expectedVersion && currentVersion && expectedVersion !== currentVersion && args.confirmVersionChange !== true) {
      return {
        ok: false,
        versionChanged: true,
        reason: "artifact_version_changed",
        runId: run.runId,
        workspaceDir: run.workspaceDir,
        expectedVersion,
        currentVersion,
        error: "目标文件已更新为新版本，旧选择不会静默迁到新版；请确认新版内容后显式传 confirmVersionChange: true。",
      };
    }
    const prevGateQid = run.pendingGate?.questionId || reqQid || existingRec?.questionId || "";
    const rawTarget = args.rollbackToRound ?? args.toRound;
    if (decision === "rollback") {
      const toRound = rawTarget === "best"
        ? (pickBestRound(run) ?? 0)
        : (rawTarget !== undefined && Number.isInteger(Number(rawTarget)) ? Number(rawTarget) : Math.max(0, run.currentRound - 1));
      const hasSnap = (run.snapshots || []).some((s) => s.tag === `round-${toRound}`);
      if (!hasSnap) return { ok: false, reason: "snapshot_not_found", error: `未找到第 ${toRound} 轮的文件快照` };
    }
    if (prevGateQid && resolveHumanGate && args.skipKernelResolve !== true) {
      try {
        const gateCurrentVersion = run.pendingGate?.artifactVersion
          || (currentVersion ? (currentVersion.startsWith("wf-") ? currentVersion : `wf-${currentVersion}`) : undefined);
        const resolved = await resolveHumanGate({
          workspaceDir: run.workspaceDir,
          questionId: prevGateQid,
          answer: feedback || decision,
          actor,
          override: args.override === true,
          ...(gateCurrentVersion ? { currentArtifactVersion: gateCurrentVersion } : {}),
          ...(args.confirmVersionChange === true ? { confirmVersionChange: true } : {}),
        });
        if (resolved?.conflict || resolved?.versionChanged || resolved?.resolved === false || resolved?.error) {
          return { ok: false, conflict: true, reason: resolved.reason || "gate_conflict", error: resolved.error || "待决队列未确认这次答复，请重新核对。" };
        }
      } catch (err) { return { ok: false, reason: "gate_not_resolved", error: String(err.message || err) }; }
    }
    let rollbackResult = null;
    if (decision === "rollback") {
      rollbackResult = applyRollback(run, rawTarget, feedback || "人类验收门禁要求回退", actor, nowIso);
      if (!rollbackResult.ok) return rollbackResult;
    } else { run.status = decision === "approve_finish" ? "completed" : "running"; if (decision === "approve_finish") run.completedAt = nowIso; run.pendingGate = null; }
    const latest = (run.rounds || []).at(-1);
    if (latest) latest.humanFeedback = { decision, feedback, actor, artifactVersion: currentVersion || expectedVersion, at: nowIso };
    history.push({
      questionId: prevGateQid,
      round: run.currentRound,
      decision,
      feedback,
      actor,
      artifactVersion: currentVersion || expectedVersion,
      ...(args.override === true && existingRec ? { override: true, previousDecision: existingRec.decision } : {}),
      at: nowIso,
    });
    run.lastHumanFeedback = feedback;
    saveRun(run);
    emitEvent("workflow.human_feedback", { runId: run.runId, workspaceDir: run.workspaceDir, decision, feedback, status: run.status, ...(rollbackResult ? { toRound: rollbackResult.toRound } : {}), at: nowIso });
    return { ok: true, idempotent: false, runId: run.runId, workspaceDir: run.workspaceDir, decision, feedback, status: run.status, artifactVersion: currentVersion || expectedVersion, bestRound: pickBestRound(run), ...(rollbackResult ? { rollbackResult } : {}) };
  }
  return { openGateForRun, submitFeedback };
}
