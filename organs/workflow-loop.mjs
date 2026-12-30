/**
 * Hot-Pluggable Generic Iterative Workflow Loop Organ (`organs/workflow-loop.mjs`).
 * Zero domain hardcoding. Invoked via `exo_organ(op="call", organId="workflow-loop", action=...)`.
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { atomicWriteJson, ensureGitRepo, tryGitAutoCommit } from "../cortex/fs-utils.mjs";
import { createWorkflowGates } from "./workflow-gates.mjs";
import { resolveBranchedDefinition, syncBranchedDefinition } from "./workflow-branch.mjs";
import { SAFE_ID_RE, cleanStr, sha256Buf, readJsonSafe, sameWsPath,
  sanitizeDomain, validateTargetList, normalizeDefinition, computeMetricsDiff,
  pickBestRound, buildPositiveConclusionMd, createWorkflowFiles } from "./workflow-details.mjs";

export const WORKFLOW_LOOP_META = Object.freeze({
  id: "workflow-loop", name: "循环工作流",
  summary: "热插拔通用循环工作流器官：纯文本流程定义、模板派生同步、轮次防爆与急停保护、目标文件自动快照与字节级一键回滚、跨端人类验收门禁与正面结论归档。",
  kind: "organ", enabled: true, status: "ready", provides: ["organ:workflow-loop"],
  actions: ["help", "define", "branch", "fork", "sync_base", "list", "list_definitions", "list_runs", "status", "start", "run_round", "request_human_gate", "submit_human_feedback", "auto_supersede_gate", "rollback", "conclude", "stop_all"],
});
const VALID_WORKFLOW_ACTIONS = new Set(WORKFLOW_LOOP_META.actions);
const WORKFLOW_LOOP_HELP = Object.freeze({
  organId: "workflow-loop",
  actions: [...WORKFLOW_LOOP_META.actions],
  descriptions: {
    help: "查看全部可用动作与最小调用示例。",
    define: "保存或更新一个循环工作流定义（支持 extends 继承父模板）。",
    branch: "基于父工作流模板派生项目分支，覆写/增删指定步骤、目标文件或收敛规则。",
    fork: "branch 的兼容别名：基于父工作流模板派生项目分支。",
    sync_base: "按分支补丁（branchPatch）与最新父模板重新合并同步。",
    list: "兼容别名：列出本机已保存的全部循环工作流定义与运行概览。",
    list_definitions: "列出本机已保存的全部循环工作流定义。",
    list_runs: "列出当前工作区（或全部）的循环运行记录。",
    status: "查询工作流总览或指定 runId 的运行进展与最佳轮次。",
    start: "基于已有 workflowId 或内联 definition 启动一次循环运行，自动拍摄 round-0 基线快照。",
    run_round: "推进下一轮迭代（改前自动拍快照、可选借用外部工具、计算指标差分与停滞检测）。",
    request_human_gate: "向人类发起阶段验收门禁，等待审批决定。",
    submit_human_feedback: "提交人类验收反馈（approve_finish / continue / rollback）。",
    auto_supersede_gate: "检测到原会话已直接回复后自动解除 waiting_human 等待态并转回运行。",
    rollback: "将目标文件按字节级精确回滚到指定历史轮次快照。",
    conclude: "在人类 approve_finish 后将正面结论写入长期记忆并收口。",
    stop_all: "立即中止所有运行中的循环工作流。",
  },
  examples: {
    define: { action: "define", args: { definition: { id: "paper-polish", title: "论文去 AI 味循环", domain: "writing", targetFiles: ["draft.md"], maxRounds: 5, steps: [{ id: "polish", title: "润色一遍" }] } } },
    branch: { action: "branch", args: { baseWorkflowId: "paper-polish", id: "chem-paper-polish", stepOverrides: { polish: { title: "按化学规范润色" } } } },
    start: { action: "start", args: { workflowId: "paper-polish", goal: "把第 2 章润色自然" } },
    run_round: { action: "run_round", args: { runId: "wf-...", skipBorrow: true, summary: "删去 6 处套话", metrics: { issueCount: 2 } } },
    status: { action: "status", args: { runId: "wf-..." } },
    rollback: { action: "rollback", args: { runId: "wf-...", toRound: 0, reason: "改偏回退基线" } },
  },
});

export function createWorkflowLoopOrgan(opts = {}) {
  const exoHome = opts.exoHome ? resolve(opts.exoHome) : join(tmpdir(), "exo-workflow"), nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const getWorkspaceDir = typeof opts.getWorkspaceDir === "function" ? opts.getWorkspaceDir : () => process.cwd(), emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const checkAllowed = typeof opts.checkExecutionAllowed === "function" ? opts.checkExecutionAllowed : () => ({ allowed: true, reason: "", message: "" });
  const dispatchBorrow = typeof opts.dispatchBorrow === "function" ? opts.dispatchBorrow : null, writeMemory = typeof opts.writeMemory === "function" ? opts.writeMemory : null;
  const openHumanGate = typeof opts.openHumanGate === "function" ? opts.openHumanGate : null, resolveHumanGate = typeof opts.resolveHumanGate === "function" ? opts.resolveHumanGate : null;

  const cortexDir = join(exoHome, "cortex"), defsDir = join(cortexDir, "workflows"), runsDir = join(exoHome, "tape", "workflows");
  let lastStoppedAt = "";
  const defPathOf = (id) => join(defsDir, `${id}.json`), runPathOf = (runId) => join(runsDir, `${runId}.json`), snapDirOf = (runId, tag) => join(runsDir, `${runId}.snapshots`, tag);
  const loadDefById = (id) => { const k = cleanStr(id, 64); return k && SAFE_ID_RE.test(k) ? readJsonSafe(defPathOf(k)) : null; };
  const listJsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJsonSafe(join(dir, f))).filter(Boolean) : []);
  const stripGitPromise = (g) => (g && typeof g === "object" && !Array.isArray(g) ? (({ promise: _p, ...safe }) => safe)(g) : g);
  const extractOwnerSession = (a, nowIso) => {
    const sid = cleanStr(a?.ownerSessionId || a?.__callerSessionId, 120);
    if (!sid || sid.toLowerCase() === "mcp-http") return null;
    const rawHost = cleanStr(a?.ownerHostId || a?.__callerHostId, 64).toLowerCase();
    return { hostId: rawHost && rawHost !== "mcp-http" ? rawHost : "antigravity", sessionId: sid, updatedAt: nowIso };
  };
  const saveDefAndCommit = (def, opTag, nowIso) => {
    mkdirSync(defsDir, { recursive: true }); atomicWriteJson(defPathOf(def.id), def); ensureGitRepo(cortexDir);
    const git = stripGitPromise(tryGitAutoCommit(cortexDir, `workflow(${opTag}): ${def.id}`, [`workflows/${def.id}.json`]));
    emitEvent("workflow.defined", { workflowId: def.id, title: def.title, domain: def.domain, ...(def.extends ? { extends: def.extends } : {}), at: nowIso });
    return { filePath: `cortex/workflows/${def.id}.json`, git };
  };
  const sortedDefs = () => listJsonFiles(defsDir).sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
  const filterRuns = (a) => {
    const wf = cleanStr(a.workflowId, 64), st = cleanStr(a.status, 32).toLowerCase(), ws = cleanStr(a.workspaceDir, 400);
    return listJsonFiles(runsDir)
      .filter((r) => (!wf || r.workflowId === wf) && (!st || r.status === st) && (!ws || a.allWorkspaces === true || sameWsPath(r.workspaceDir, ws)))
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  };
  const summarizeRun = (r) => ({
    runId: r.runId, workflowId: r.workflowId, workspaceDir: r.workspaceDir, title: r.title, status: r.status,
    currentRound: r.currentRound, maxRounds: r.maxRounds, bestRound: pickBestRound(r), hasPendingGate: Boolean(r.pendingGate), updatedAt: r.updatedAt,
    ...(r.lastGateSupersededNote ? { lastGateSupersededAt: r.lastGateSupersededAt, lastGateSupersededNote: r.lastGateSupersededNote } : {}),
  });
  const saveRun = (run) => { mkdirSync(runsDir, { recursive: true }); run.updatedAt = new Date(nowFn()).toISOString(); atomicWriteJson(runPathOf(run.runId), run); };
  const loadRunChecked = (rawId, ws) => {
    const id = cleanStr(rawId, 96);
    const run = id && SAFE_ID_RE.test(id) ? readJsonSafe(runPathOf(id)) : null;
    return run && (!ws || sameWsPath(run.workspaceDir, ws)) ? run : null;
  };

  const { captureSnapshot, applyRollback, computeArtifactFingerprint } = createWorkflowFiles({ snapDirOf, nowFn });

  const { openGateForRun, submitFeedback } = createWorkflowGates({
    nowFn, openHumanGate, resolveHumanGate, computeArtifactFingerprint, applyRollback, saveRun, emitEvent,
  });
  const busy = new Set();
  let stopEpoch = 0;
  async function invoke(actionRaw, args = {}) {
    const action = cleanStr(actionRaw, 48).toLowerCase(), runId = cleanStr(args.runId, 96);
    const key = process.platform === "win32" ? runId.toLowerCase() : runId;
    const write = key && ["start", "run_round", "rollback", "request_human_gate", "submit_human_feedback", "auto_supersede_gate", "conclude"].includes(action);
    if (write && busy.has(key)) return { ok: false, blocked: true, reason: "run_busy", error: "同一工作流正在处理中，请先查询 status，勿重复执行。" };
    if (write) busy.add(key);
    try { return await handleAction(action, args); } finally { if (write) busy.delete(key); }
  }

  async function handleAction(actionRaw, args = {}) {
    const action = cleanStr(actionRaw, 48).toLowerCase(), now = nowFn(), nowIso = new Date(now).toISOString();
    if (action === "help") return { ok: true, ...WORKFLOW_LOOP_HELP };
    if (!VALID_WORKFLOW_ACTIONS.has(action)) {
      return { ok: false, status: 400, reason: "unknown_action", validActions: [...WORKFLOW_LOOP_META.actions], error: `循环工作流不支持动作：${action || "(空)"}。可用动作：${WORKFLOW_LOOP_META.actions.join(" | ")}（可调 action="help" 查看示例）` };
    }
    if (action === "list") {
      const defs = sortedDefs(), runs = filterRuns(args);
      return { ok: true, organId: WORKFLOW_LOOP_META.id, count: defs.length, definitionCount: defs.length, runCount: runs.length, activeRunCount: runs.filter((r) => r.status === "running" || r.status === "waiting_human").length, definitions: defs, runs: runs.slice(0, 20).map(summarizeRun) };
    }
    if (action === "list_definitions") { const defs = sortedDefs(); return { ok: true, organId: WORKFLOW_LOOP_META.id, count: defs.length, definitions: defs }; }
    if (action === "list_runs") { const runs = filterRuns(args); return { ok: true, organId: WORKFLOW_LOOP_META.id, count: runs.length, runs }; }
    if (action === "status") {
      if (args.runId) {
        const run = loadRunChecked(args.runId, args.workspaceDir);
        return run ? { ok: true, organId: WORKFLOW_LOOP_META.id, run, bestRound: pickBestRound(run) } : { ok: false, reason: "run_not_found", error: `未找到工作流运行记录：${cleanStr(args.runId, 96)}` };
      }
      const defs = listJsonFiles(defsDir), runs = filterRuns({ workspaceDir: args.workspaceDir, allWorkspaces: args.allWorkspaces });
      return {
        ok: true, organId: WORKFLOW_LOOP_META.id, definitionCount: defs.length, runCount: runs.length,
        activeRunCount: runs.filter((r) => r.status === "running" || r.status === "waiting_human").length, lastStoppedAt,
        definitions: defs.map((d) => ({ id: d.id, title: d.title, domain: d.domain, maxRounds: d.maxRounds, ...(d.extends ? { extends: d.extends, baseTitle: d.baseTitle || "", branchDiff: d.branchDiff } : {}) })),
        runs: runs.slice(0, 20).map(summarizeRun),
      };
    }
    if (action === "stop_all") {
      stopEpoch++;
      lastStoppedAt = nowIso; const haltedRunIds = [];
      for (const run of listJsonFiles(runsDir)) {
        if (run.status === "running" || run.status === "waiting_human" || run.status === "rolled_back") {
          run.status = "halted"; run.haltedAt = nowIso; run.haltReason = cleanStr(args.reason, 160) || "触发全局急停";
          saveRun(run); haltedRunIds.push(run.runId);
        }
      }
      emitEvent("workflow.stopped_all", { haltedCount: haltedRunIds.length, haltedRunIds, reason: cleanStr(args.reason, 160), at: nowIso });
      return { ok: true, stoppedAll: true, haltedCount: haltedRunIds.length, haltedRunIds, at: nowIso };
    }
    if (action === "auto_supersede_gate") {
      const run = loadRunChecked(args.runId, args.workspaceDir);
      if (!run || run.status !== "waiting_human") return { ok: true, skipped: true, runId: cleanStr(args.runId, 96), status: run?.status || "missing" };
      const prevGate = run.pendingGate && typeof run.pendingGate === "object" ? run.pendingGate : null;
      const questionId = cleanStr(prevGate?.questionId, 100), reason = cleanStr(args.reason, 80) || "user_replied_in_session";
      const note = cleanStr(args.note, 260) || "已在对应会话直接回复，自动解除等待";
      const parsedAt = typeof args.userReplyAt === "number" ? args.userReplyAt : Date.parse(String(args.userReplyAt || ""));
      const atIso = new Date(Number.isFinite(parsedAt) && parsedAt > 0 ? parsedAt : now).toISOString();
      const hostId = cleanStr(args.hostId || run.ownerSession?.hostId, 64).toLowerCase(), sessionId = cleanStr(args.sessionId || run.ownerSession?.sessionId, 140);
      if (questionId && resolveHumanGate && args.skipKernelResolve !== true) {
        try { await resolveHumanGate({ workspaceDir: run.workspaceDir, questionId, answer: note, actor: "auto_supersede", override: true }); } catch {}
      }
      const fb = { decision: "superseded_by_session", choice: "", note, reason, at: atIso, autoSuperseded: true, ...(hostId ? { hostId } : {}), ...(sessionId ? { sessionId } : {}) };
      const latest = (run.rounds || []).at(-1); if (latest) latest.humanFeedback = fb;
      (Array.isArray(run.gateHistory) ? run.gateHistory : (run.gateHistory = [])).push({ questionId, round: prevGate?.round ?? run.currentRound, decision: "superseded_by_session", feedback: note, actor: "auto_supersede", reason, autoSuperseded: true, at: atIso });
      run.pendingGate = null; run.status = "running"; run.lastGateSupersededAt = atIso; run.lastGateSupersededReason = reason;
      run.lastGateSupersededNote = cleanStr(args.displayNote, 160) || "已在原会话继续对话，自动解除等待";
      if (!run.ownerSession && sessionId) run.ownerSession = { hostId: hostId || "antigravity", sessionId, updatedAt: nowIso };
      saveRun(run);
      emitEvent("workflow.gate_superseded", { runId: run.runId, workflowId: run.workflowId, workspaceDir: run.workspaceDir, round: prevGate?.round ?? run.currentRound, questionId, previousStatus: "waiting_human", status: run.status, reason, note, hostId, sessionId, at: atIso });
      return { ok: true, superseded: true, runId: run.runId, workflowId: run.workflowId, workspaceDir: run.workspaceDir, questionId, previousStatus: "waiting_human", status: run.status, run };
    }

    const gate = checkAllowed({ readOnly: false });
    if (!gate.allowed) return { ok: false, blocked: true, reason: gate.reason, error: gate.message };

    if (action === "define" || action === "branch" || action === "fork") {
      const src = args?.definition && typeof args.definition === "object" ? args.definition : args;
      const isBranch = action === "branch" || action === "fork" || Boolean(cleanStr(src?.extends || src?.baseWorkflowId, 64));
      let def;
      try { def = isBranch ? resolveBranchedDefinition(args, { loadDefById, nowIso }) : normalizeDefinition(args, nowIso); }
      catch (err) { return { ok: false, blocked: /traversal|escapes|Absolute|符号链接/i.test(String(err?.message)), reason: "invalid_definition", error: err instanceof Error ? err.message : String(err) }; }
      const saved = saveDefAndCommit(def, action === "define" ? "define" : "branch", nowIso);
      return { ok: true, ...(action === "branch" || action === "fork" ? { branched: true } : {}), definition: def, ...saved };
    }
    if (action === "sync_base") {
      const wfId = cleanStr(args.workflowId || args.id, 64);
      const existing = loadDefById(wfId);
      if (!existing) return { ok: false, reason: "definition_not_found", error: `未找到工作流定义：${wfId || "(未指定)"}` };
      if (!existing.extends) return { ok: false, reason: "not_a_branch", error: `工作流 ${existing.id} 不是分支模板（无 extends），无需同步父模板` };
      let def;
      try { def = syncBranchedDefinition(existing, { loadDefById, nowIso }); }
      catch (err) { return { ok: false, reason: "invalid_definition", error: err instanceof Error ? err.message : String(err) }; }
      return { ok: true, synced: true, definition: def, ...saveDefAndCommit(def, "sync_base", nowIso) };
    }
    if (action === "start") {
      const wfId = cleanStr(args.workflowId || args.id || args.definition?.id, 64);
      let def = loadDefById(wfId);
      if (!def && args.definition) { const dRes = await handleAction("define", { definition: args.definition }); if (!dRes.ok) return dRes; def = dRes.definition; }
      if (!def) return { ok: false, reason: "definition_not_found", error: `未找到工作流定义：${wfId || "(未指定)"}` };
      const workspaceDir = resolve(cleanStr(args.workspaceDir, 400) || getWorkspaceDir());
      let targetFiles;
      try { targetFiles = validateTargetList(workspaceDir, args.targetFiles !== undefined ? args.targetFiles : def.targetFiles); }
      catch (err) { return { ok: false, blocked: true, reason: "path_outside_workspace", error: err instanceof Error ? err.message : String(err) }; }
      const runId = cleanStr(args.runId, 96) || `wf-${def.id.slice(0, 42)}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (!SAFE_ID_RE.test(runId)) return { ok: false, reason: "invalid_run_id", error: `非法运行 ID：${runId}` };
      if (existsSync(runPathOf(runId)) || existsSync(snapDirOf(runId, "round-0"))) {
        return { ok: false, blocked: true, reason: "run_exists", error: "此运行号已有记录，不能覆盖。请查询原运行或使用新的运行号。" };
      }
      const ownerSession = extractOwnerSession(args, nowIso);
      const run = {
        schemaVersion: 1, runId, workflowId: def.id, title: def.title, domain: def.domain, goal: cleanStr(args.goal, 300),
        workspaceDir, targetFiles, steps: def.steps, stopRule: def.stopRule ?? null, maxRounds: def.maxRounds, stagnationLimit: def.stagnationLimit,
        ...(ownerSession ? { ownerSession } : {}),
        status: "running", currentRound: 0, rounds: [], snapshots: [], rollbacks: [], pendingGate: null, lastHumanFeedback: "", createdAt: nowIso, updatedAt: nowIso,
      };
      const baselineSnapshot = captureSnapshot(run, 0, "round-0", "baseline");
      saveRun(run); emitEvent("workflow.started", { runId, workflowId: def.id, targetFiles, at: nowIso });
      return { ok: true, run, baselineSnapshot };
    }

    const run = loadRunChecked(args.runId, args.workspaceDir);
    if (!run) return { ok: false, reason: "run_not_found", error: `未找到工作流运行记录：${cleanStr(args.runId, 96) || "(未指定)"}` };

    if (run.pendingGate && (action === "run_round" || action === "rollback")) {
      return { ok: false, blocked: true, reason: "pending_human_decision", pendingGate: run.pendingGate,
        error: "当前轮次正在等待拍板，请先用 submit_human_feedback 提交本人决定。回退请传 decision=rollback。" };
    }
    if (action === "run_round") {
      if (run.status === "completed") return { ok: false, reason: "already_completed", error: "该工作流已收敛结束，如需重新运行请调用 start。" };
      if (run.status === "halted" && args.resume !== true) return { ok: false, blocked: true, reason: "run_halted", error: "该工作流已因急停中止，请确认恢复后传 resume: true 续跑或重新 start。" };
      if (run.currentRound >= run.maxRounds) return { ok: false, blocked: true, reason: "max_rounds_reached", currentRound: run.currentRound, maxRounds: run.maxRounds, error: `已达最大安全轮次上限（${run.maxRounds} 轮），已自动保护停止。` };
      if (Array.isArray(args.targetFiles)) {
        try { run.targetFiles = validateTargetList(run.workspaceDir, args.targetFiles); }
        catch (err) { return { ok: false, blocked: true, reason: "path_outside_workspace", error: err instanceof Error ? err.message : String(err) }; }
      }
      const ownerSession = extractOwnerSession(args, nowIso);
      if (ownerSession) run.ownerSession = ownerSession;
      const nextRound = run.currentRound + 1;
      const epoch = stopEpoch;
      const tentativeTag = `pre-round-${nextRound}`;
      const tag = run.snapshots.some(s => s.tag === tentativeTag) ? tentativeTag + "-" + run.snapshots.length : tentativeTag;
      captureSnapshot(run, nextRound, tag, `before-round-${nextRound}`);
      saveRun(run);
      const borrowResults = [], mergedMetrics = {};
      if (args.skipBorrow !== true && !dispatchBorrow && run.steps.some(s => s.kind === "borrow")) {
        return { ok: false, reason: "borrow_unavailable", error: "借用接口不可用。若已手工操作，请明确传 skipBorrow: true。" };
      }
      if (args.skipBorrow !== true && dispatchBorrow) {
        for (const step of (run.steps || []).filter((s) => s.kind === "borrow" && s.capability)) {
          const ov = args.stepArgs && typeof args.stepArgs === "object" ? args.stepArgs[step.id] : null;
          let bRes;
          try { bRes = await dispatchBorrow({
            capability: step.capability, action: step.action || "run",
            args: { ...(step.args || {}), ...(ov && typeof ov === "object" ? ov : {}), runId: run.runId, workflowId: run.workflowId, round: nextRound, workspaceDir: run.workspaceDir, targetFiles: run.targetFiles, previousFeedback: run.lastHumanFeedback || "" },
            task: cleanStr(ov?.task, 200) || step.title, idempotent: step.idempotent === true, fromHost: "workflow-loop",
          }); } catch (err) { bRes = { ok: false, reason: "borrow_failed", retrySafe: false, error: String(err.message || err) }; }
          borrowResults.push({ stepId: step.id, capability: step.capability, ok: Boolean(bRes?.ok), reply: cleanStr(bRes?.reply || bRes?.error, 260), data: bRes?.data ?? bRes });
          if (epoch !== stopEpoch) return { ok: false, blocked: true, reason: "run_halted", borrowResults, error: "已急停。正在执行的外部步骤可能已发生改动，请先核对文件。" };
          if (!bRes?.ok || bRes.blocked) {
            const reason = bRes?.reason || "borrow_failed";
            run.lastFailure = { stepId: step.id, round: nextRound, reason, beforeSnapshot: tag, at: nowIso };
            saveRun(run);
            return { ok: false, blocked: !!bRes?.blocked, reason, retrySafe: bRes?.retrySafe === true && borrowResults.length === 1,
              error: bRes?.error || bRes?.reply || "借用失败，本轮未完成。请核对外部工具和已修改的文件。", borrowResults };
          }
          const bm = bRes?.data?.metrics || bRes?.data?.data?.metrics;
          if (bm && typeof bm === "object" && !Array.isArray(bm)) Object.assign(mergedMetrics, bm);
        }
      }
      if (args.metrics && typeof args.metrics === "object" && !Array.isArray(args.metrics)) Object.assign(mergedMetrics, args.metrics);
      const postSnapshot = captureSnapshot(run, nextRound, `round-${nextRound}`, `round-${nextRound}`);
      const prevRec = (run.rounds || []).filter((r) => r.rolledBack !== true).at(-1) || null;
      const deltaFromPrev = computeMetricsDiff(prevRec?.metrics, mergedMetrics);
      const summary = cleanStr(args.summary, 400) || borrowResults.map((b) => b.reply).filter(Boolean).join("；") || `第 ${nextRound} 轮执行完成`;
      const fp = sha256Buf(Buffer.from(JSON.stringify({ m: mergedMetrics, f: postSnapshot.files.map((x) => x.sha256) }), "utf8")).slice(0, 16);
      const recentFps = (run.rounds || []).slice(-(run.stagnationLimit - 1)).map((r) => r.fingerprint);
      const stagnated = recentFps.length >= run.stagnationLimit - 1 && recentFps.every((x) => x === fp);
      const roundRec = { round: nextRound, summary, metrics: mergedMetrics, deltaFromPrev, borrowResults, snapshotTag: postSnapshot.tag, fingerprint: fp, stagnated, createdAt: nowIso };
      delete run.lastFailure; delete run.lastGateSupersededNote; delete run.lastGateSupersededAt; delete run.lastGateSupersededReason;
      run.currentRound = nextRound; run.status = "running"; run.rounds.push(roundRec); saveRun(run);
      emitEvent("workflow.round_completed", { runId: run.runId, workflowId: run.workflowId, round: nextRound, metrics: mergedMetrics, stagnated, at: nowIso });
      const question = (args.requestHumanGate === true || args.waitHuman === true) ? await openGateForRun(run, args, nowIso) : null;
      if (question && !question.ok) return { ...question, runId: run.runId, round: nextRound, roundCompleted: true };
      const pendingGate = question?.pendingGate;
      return { ok: true, runId: run.runId, round: nextRound, status: run.status, roundRecord: roundRec, bestRound: pickBestRound(run), stagnated, ...(pendingGate ? { pendingGate } : {}) };
    }
    if (action === "request_human_gate") {
      const owner = extractOwnerSession(args, nowIso);
      const res = await openGateForRun(run, args, nowIso);
      if (res?.ok && owner) { run.ownerSession = owner; saveRun(run); }
      return res;
    }
    if (action === "submit_human_feedback") return submitFeedback(run, args, nowIso);
    if (action === "rollback") {
      const res = applyRollback(run, args.toRound ?? args.rollbackToRound, cleanStr(args.reason, 200) || "手动回滚", cleanStr(args.actor, 60) || "human", nowIso);
      if (!res.ok) return res;
      saveRun(run); emitEvent("workflow.rolled_back", { runId: run.runId, toRound: res.toRound, restoredFiles: res.restoredFiles, at: nowIso });
      return { ok: true, runId: run.runId, status: run.status, ...res };
    }
    if (action === "conclude") {
      if (run.status === "waiting_human" || run.pendingGate) {
        return { ok: false, blocked: true, reason: "pending_human_decision", runId: run.runId, workspaceDir: run.workspaceDir, status: run.status, pendingGate: run.pendingGate, error: "当前仍有等待人类确认的待决事项，禁止跳过人工拍板直接结束或写入长期结论记忆。" };
      }
      const approval = run.gateHistory?.at(-1);
      if (run.status !== "completed" || approval?.decision !== "approve_finish" || approval.round !== run.currentRound) {
        return { ok: false, blocked: true, reason: "approval_required", error: "请先用 request_human_gate 发起拍板，并在本人明确满意后提交 approve_finish。" };
      }
      if (approval.artifactVersion !== computeArtifactFingerprint(run)) {
        return { ok: false, blocked: true, reason: "artifact_version_changed", error: "批准后目标文件已有改动，请在新一轮重新确认。" };
      }
      if (run.concludedAt) return { ok: true, idempotent: true, runId: run.runId, status: run.status, memoryPath: run.memoryPath };
      const domain = sanitizeDomain(args.domain || run.domain), targetPath = `domains/${domain}.md`, markdown = buildPositiveConclusionMd(run, args, nowIso);
      let memoryResult = null;
      if (writeMemory) {
        const mode = existsSync(join(cortexDir, targetPath)) && args.mode !== "upsert" ? "append" : "upsert";
        memoryResult = writeMemory({ path: targetPath, mode, content: mode === "upsert" ? `# ${domain} 经验记录\n\n${markdown}` : markdown, domain, actor: "workflow-loop", tags: Array.isArray(args.tags) ? args.tags : ["workflow", run.workflowId], sourceRef: `tape/workflows/${run.runId}.json` });
      }
      if (!memoryResult || memoryResult.blocked || memoryResult.ok === false) {
        return { ok: false, reason: "memory_not_saved", error: memoryResult?.error || memoryResult?.message || "结论未写入，请核对记录。" };
      }
      const safeMemoryResult = memoryResult && typeof memoryResult === "object" && !Array.isArray(memoryResult) && "git" in memoryResult
        ? { ...memoryResult, git: stripGitPromise(memoryResult.git) }
        : memoryResult;
      run.status = "completed"; run.concludedAt = nowIso; run.pendingGate = null; run.memoryPath = safeMemoryResult?.path || `cortex/${targetPath}`;
      saveRun(run); emitEvent("workflow.concluded", { runId: run.runId, workflowId: run.workflowId, workspaceDir: run.workspaceDir, memoryPath: run.memoryPath, at: nowIso });
      return { ok: true, runId: run.runId, workspaceDir: run.workspaceDir, status: run.status, memoryPath: run.memoryPath, memoryResult: safeMemoryResult };
    }
    return { ok: false, reason: "unknown_action", error: `循环工作流不支持动作：${action}` };
  }

  const recordWakeup = (runId, wakeupObj) => {
    const run = loadRunChecked(runId);
    if (!run || !wakeupObj || typeof wakeupObj !== "object") return null;
    run.lastWakeup = { ...wakeupObj }; saveRun(run); return run.lastWakeup;
  };
  return { meta: WORKFLOW_LOOP_META, invoke, recordWakeup, stopAll: (reason) => handleAction("stop_all", { reason }) };
}
