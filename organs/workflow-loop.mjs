/**
 * Hot-Pluggable Generic Iterative Workflow Loop Organ (`organs/workflow-loop.mjs`).
 * Zero domain hardcoding. Invoked via `exo_organ(op="call", organId="workflow-loop", action=...)`.
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { atomicWriteJson, ensureGitRepo, resolveWithin, tryGitAutoCommit } from "../cortex/fs-utils.mjs";

const DEFAULT_MAX_ROUNDS = 8, DEFAULT_STAGNATION_LIMIT = 3, DEFAULT_GATE_OPTIONS = Object.freeze(["满意结束", "继续微调下一轮", "回退上一轮"]);
const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, SAFE_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/, VALID_STEP_KINDS = new Set(["borrow", "analyze", "human_gate"]);

export const WORKFLOW_LOOP_META = Object.freeze({
  id: "workflow-loop", name: "循环工作流",
  summary: "热插拔通用循环工作流器官：纯文本流程定义、轮次防爆与急停保护、目标文件自动快照与字节级一键回滚、跨端人类验收门禁与正面结论归档。",
  kind: "organ", enabled: true, status: "ready", provides: ["organ:workflow-loop"],
  actions: ["define", "list_definitions", "list_runs", "status", "start", "run_round", "request_human_gate", "submit_human_feedback", "rollback", "conclude", "stop_all"],
});

const cleanStr = (v, max = 200) => { const s = typeof v === "string" ? v.trim() : ""; return s.length > max ? s.slice(0, max) : s; };
const sha256Buf = (buf) => createHash("sha256").update(buf).digest("hex");
const readJsonSafe = (p) => { if (!existsSync(p)) return null; try { const d = JSON.parse(readFileSync(p, "utf8")); return d && typeof d === "object" ? d : null; } catch { return null; } };
const isInsidePath = (root, target) => { const a = process.platform === "win32" ? root.toLowerCase() : root, b = process.platform === "win32" ? target.toLowerCase() : target; return b === a || b.startsWith(a.endsWith(sep) ? a : `${a}${sep}`); };
const sanitizeDomain = (raw) => { const s = cleanStr(raw, 48).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, ""); return s && SAFE_DOMAIN_RE.test(s) && s !== "canon" ? s : "general"; };

function resolveWorkspaceTarget(workspaceDir, rawRel) {
  const wsAbs = resolve(workspaceDir), { absPath, relPath } = resolveWithin(wsAbs, rawRel);
  const realRoot = existsSync(wsAbs) ? realpathSync(wsAbs) : wsAbs;
  const anchor = existsSync(absPath) ? absPath : (existsSync(dirname(absPath)) ? dirname(absPath) : "");
  if (anchor && !isInsidePath(realRoot, realpathSync(anchor))) throw new Error(`目标文件路径通过符号链接越出工作区：${rawRel}`);
  return { absPath, relPath };
}

function validateTargetList(workspaceDir, rawList) {
  const out = [];
  for (const item of Array.isArray(rawList) ? rawList.slice(0, 32) : []) {
    if (typeof item !== "string" || !item.trim()) continue;
    const { relPath } = resolveWorkspaceTarget(workspaceDir, item.trim());
    if (!out.includes(relPath)) out.push(relPath);
  }
  return out;
}

function normalizeDefinition(raw, nowIso) {
  const src = raw?.definition && typeof raw.definition === "object" ? raw.definition : raw;
  const id = cleanStr(src?.id || src?.workflowId, 64);
  if (!id || !SAFE_ID_RE.test(id)) throw new Error("工作流 id 仅允许字母、数字、点、短横线或下划线（1–64 字符）");
  const rawSteps = Array.isArray(src?.steps) ? src.steps : [];
  if (rawSteps.length === 0) throw new Error("工作流至少需要定义 1 个步骤（steps）");
  const steps = rawSteps.slice(0, 24).map((st, i) => {
    const kind = cleanStr(st?.kind, 24).toLowerCase();
    if (!VALID_STEP_KINDS.has(kind)) throw new Error(`步骤 #${i + 1} 类型不支持：${kind}（仅支持 borrow / analyze / human_gate）`);
    return {
      id: cleanStr(st?.id, 48) || `step-${i + 1}`, kind, title: cleanStr(st?.title, 120) || `步骤 ${i + 1}`,
      ...(st?.capability ? { capability: cleanStr(st.capability, 80) } : {}),
      ...(st?.action ? { action: cleanStr(st.action, 80) } : {}),
      ...(st?.args && typeof st.args === "object" && !Array.isArray(st.args) ? { args: st.args } : {}),
      ...(st?.idempotent === true ? { idempotent: true } : {}),
      ...(Array.isArray(st?.options) ? { options: st.options.map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 8) } : {}),
    };
  });
  const targetFiles = validateTargetList(join(tmpdir(), "wf-schema-check"), src?.targetFiles);
  return {
    schemaVersion: 1, id, title: cleanStr(src?.title, 120) || id, description: cleanStr(src?.description, 260),
    domain: sanitizeDomain(src?.domain),
    maxRounds: Math.max(1, Math.min(50, Math.floor(Number(src?.maxRounds) || DEFAULT_MAX_ROUNDS))),
    stagnationLimit: Math.max(2, Math.min(10, Math.floor(Number(src?.stagnationLimit) || DEFAULT_STAGNATION_LIMIT))),
    targetFiles, steps, ...(src?.stopRule !== undefined ? { stopRule: src.stopRule } : {}), updatedAt: nowIso,
  };
}

function normalizeDecision(rawDecision, rawChoice) {
  const s = cleanStr(rawDecision || rawChoice, 64).toLowerCase();
  if (!s) return "";
  if (/^(approve_finish|finish|approve)$/.test(s) || /满意|结束|完成/.test(s)) return "approve_finish";
  if (/^(rollback|revert)$/.test(s) || /回退|回滚|撤回/.test(s)) return "rollback";
  if (/^(continue|next)$/.test(s) || /继续|下一轮|微调/.test(s)) return "continue";
  return "";
}

function computeMetricsDiff(prev, curr) {
  const delta = {};
  if (!curr || typeof curr !== "object" || !prev || typeof prev !== "object") return delta;
  for (const [k, v] of Object.entries(curr)) if (typeof v === "number" && Number.isFinite(v) && typeof prev[k] === "number" && Number.isFinite(prev[k])) delta[k] = Number((v - prev[k]).toFixed(4));
  return delta;
}

function pickBestRound(run) {
  const rounds = (Array.isArray(run.rounds) ? run.rounds : []).filter((r) => r && r.rolledBack !== true);
  if (rounds.length === 0) return null;
  const key = cleanStr(run.stopRule?.metricKey, 64), dir = cleanStr(run.stopRule?.direction, 16).toLowerCase() === "max" ? "max" : "min";
  if (key) {
    const scored = rounds.filter((r) => typeof r.metrics?.[key] === "number" && Number.isFinite(r.metrics[key]));
    if (scored.length > 0) return scored.sort((a, b) => (dir === "max" ? b.metrics[key] - a.metrics[key] : a.metrics[key] - b.metrics[key]))[0].round;
  }
  const byScore = rounds.filter((r) => typeof r.metrics?.score === "number" && Number.isFinite(r.metrics.score));
  return byScore.length > 0 ? byScore.sort((a, b) => b.metrics.score - a.metrics.score)[0].round : rounds[rounds.length - 1].round;
}

const formatMetricsLine = (metrics, delta) => (!metrics || typeof metrics !== "object" ? "" : Object.entries(metrics).slice(0, 8)
  .map(([k, v]) => `${k}: ${v}${delta && typeof delta[k] === "number" ? `（较上轮 ${delta[k] >= 0 ? "+" : ""}${delta[k]}）` : ""}`).join("；"));

function buildPositiveConclusionMd(run, args, nowIso) {
  const bestRec = (run.rounds || []).find((r) => r.round === pickBestRound(run)) || (run.rounds || []).at(-1) || null;
  const lines = [`## ${cleanStr(args.title, 120) || `${run.title}（确认结论）`}`, "", `- **工作流**：${run.title}（\`${run.workflowId}\`，收敛于第 ${bestRec?.round ?? run.currentRound} 轮，日期 ${nowIso.slice(0, 10)}）`];
  const summary = cleanStr(args.conclusion || args.summary, 2000) || cleanStr(bestRec?.summary, 600);
  if (summary) lines.push(`- **最终结论**：${summary}`);
  const mLine = formatMetricsLine(args.metrics || bestRec?.metrics, null);
  if (mLine) lines.push(`- **确认指标**：${mLine}`);
  if (args.bestParams && typeof args.bestParams === "object") lines.push("- **确认参数**：", "```json", JSON.stringify(args.bestParams, null, 2), "```");
  else if (typeof args.bestParams === "string" && args.bestParams.trim()) lines.push(`- **确认参数**：${args.bestParams.trim()}`);
  return `${lines.join("\n")}\n`;
}

export function createWorkflowLoopOrgan(opts = {}) {
  const exoHome = opts.exoHome ? resolve(opts.exoHome) : join(tmpdir(), "exo-workflow"), nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const getWorkspaceDir = typeof opts.getWorkspaceDir === "function" ? opts.getWorkspaceDir : () => process.cwd(), emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const checkAllowed = typeof opts.checkExecutionAllowed === "function" ? opts.checkExecutionAllowed : () => ({ allowed: true, reason: "", message: "" });
  const dispatchBorrow = typeof opts.dispatchBorrow === "function" ? opts.dispatchBorrow : null, writeMemory = typeof opts.writeMemory === "function" ? opts.writeMemory : null;
  const openHumanGate = typeof opts.openHumanGate === "function" ? opts.openHumanGate : null, resolveHumanGate = typeof opts.resolveHumanGate === "function" ? opts.resolveHumanGate : null;

  const cortexDir = join(exoHome, "cortex"), defsDir = join(cortexDir, "workflows"), runsDir = join(exoHome, "tape", "workflows");
  let lastStoppedAt = "";
  const defPathOf = (id) => join(defsDir, `${id}.json`), runPathOf = (runId) => join(runsDir, `${runId}.json`), snapDirOf = (runId, tag) => join(runsDir, `${runId}.snapshots`, tag);
  const listJsonFiles = (dir) => (existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJsonSafe(join(dir, f))).filter(Boolean) : []);
  const saveRun = (run) => { mkdirSync(runsDir, { recursive: true }); run.updatedAt = new Date(nowFn()).toISOString(); atomicWriteJson(runPathOf(run.runId), run); };
  const loadRunChecked = (rawId) => { const id = cleanStr(rawId, 96); return id && SAFE_ID_RE.test(id) ? readJsonSafe(runPathOf(id)) : null; };

  function captureSnapshot(run, round, tag, label) {
    const dir = snapDirOf(run.runId, tag), files = [];
    mkdirSync(dir, { recursive: true });
    for (let i = 0; i < run.targetFiles.length; i += 1) {
      const { absPath, relPath } = resolveWorkspaceTarget(run.workspaceDir, run.targetFiles[i]);
      if (existsSync(absPath)) {
        const buf = readFileSync(absPath), blobName = `${i}-${sha256Buf(Buffer.from(relPath, "utf8")).slice(0, 10)}.snap`;
        writeFileSync(join(dir, blobName), buf);
        files.push({ relPath, existed: true, bytes: buf.byteLength, sha256: sha256Buf(buf), blobName });
      } else files.push({ relPath, existed: false, bytes: 0, sha256: "", blobName: "" });
    }
    const entry = { round, tag, label, createdAt: new Date(nowFn()).toISOString(), files };
    run.snapshots = [...(run.snapshots || []).filter((s) => s.tag !== tag), entry];
    return entry;
  }

  function applyRollback(run, rawTarget, reason, actor, nowIso) {
    const toRound = rawTarget === "best" ? (pickBestRound(run) ?? 0) : (rawTarget !== undefined && Number.isInteger(Number(rawTarget)) ? Number(rawTarget) : Math.max(0, run.currentRound - 1));
    const snap = (run.snapshots || []).find((s) => s.tag === `round-${toRound}`) || (run.snapshots || []).find((s) => s.round === toRound);
    if (!snap) return { ok: false, reason: "snapshot_not_found", error: `未找到第 ${toRound} 轮的文件快照` };
    const dir = snapDirOf(run.runId, snap.tag), restoredFiles = [];
    for (const f of snap.files || []) {
      const { absPath, relPath } = resolveWorkspaceTarget(run.workspaceDir, f.relPath);
      if (f.existed) {
        const snapFile = join(dir, f.blobName);
        if (!existsSync(snapFile)) return { ok: false, reason: "snapshot_blob_missing", error: `快照文件缺失：${relPath}` };
        const buf = readFileSync(snapFile); mkdirSync(dirname(absPath), { recursive: true }); writeFileSync(absPath, buf);
        restoredFiles.push({ relPath, action: "restored", bytes: buf.byteLength, sha256: sha256Buf(buf) });
      } else { if (existsSync(absPath)) rmSync(absPath, { force: true }); restoredFiles.push({ relPath, action: "removed", bytes: 0, sha256: "" }); }
    }
    for (const r of run.rounds || []) if (r.round > snap.round) r.rolledBack = true;
    run.status = "rolled_back"; run.restoredFromRound = snap.round; run.pendingGate = null;
    run.rollbacks.push({ fromRound: run.currentRound, toRound: snap.round, reason, actor, restoredFiles, at: nowIso });
    return { ok: true, toRound: snap.round, tag: snap.tag, restoredFiles };
  }

  async function openGateForRun(run, args, nowIso) {
    const gateStep = (run.steps || []).find((s) => s.kind === "human_gate");
    const options = Array.isArray(args.options) && args.options.length > 0 ? args.options.map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 8) : (gateStep?.options?.length ? gateStep.options : [...DEFAULT_GATE_OPTIONS]);
    const latest = (run.rounds || []).at(-1) || null, summary = cleanStr(args.summary, 400) || latest?.summary || `第 ${run.currentRound} 轮已完成`;
    const mLine = formatMetricsLine(latest?.metrics, latest?.deltaFromPrev);
    const question = cleanStr(args.question, 500) || `【${run.title} · 第 ${run.currentRound}/${run.maxRounds} 轮】${summary}${mLine ? `｜指标：${mLine}` : ""}`;
    let questionId = `WFG-${nowFn().toString(36)}-${Math.random().toString(36).slice(2, 6)}`, queuedInKernel = false;
    if (openHumanGate) { try { const r = await openHumanGate({ topic: `workflow:${run.workflowId}`, question, options, actor: "workflow-loop" }); if (r?.questionId) { questionId = String(r.questionId); queuedInKernel = true; } } catch {} }
    run.status = "waiting_human"; run.pendingGate = { questionId, round: run.currentRound, question, options, summary, queuedInKernel, openedAt: nowIso };
    saveRun(run); emitEvent("workflow.human_gate_opened", { runId: run.runId, workflowId: run.workflowId, round: run.currentRound, questionId, question, options, at: nowIso });
    return { ok: true, runId: run.runId, status: run.status, pendingGate: run.pendingGate };
  }

  async function handleAction(actionRaw, args = {}) {
    const action = cleanStr(actionRaw, 48).toLowerCase(), now = nowFn(), nowIso = new Date(now).toISOString();
    if (action === "list_definitions") {
      const defs = listJsonFiles(defsDir).sort((a, b) => String(a.id || "").localeCompare(String(b.id || "")));
      return { ok: true, organId: WORKFLOW_LOOP_META.id, count: defs.length, definitions: defs };
    }
    if (action === "list_runs") {
      const wf = cleanStr(args.workflowId, 64), st = cleanStr(args.status, 32).toLowerCase();
      const runs = listJsonFiles(runsDir).filter((r) => (!wf || r.workflowId === wf) && (!st || r.status === st)).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      return { ok: true, organId: WORKFLOW_LOOP_META.id, count: runs.length, runs };
    }
    if (action === "status") {
      if (args.runId) {
        const run = loadRunChecked(args.runId);
        return run ? { ok: true, organId: WORKFLOW_LOOP_META.id, run, bestRound: pickBestRound(run) } : { ok: false, reason: "run_not_found", error: `未找到工作流运行记录：${cleanStr(args.runId, 96)}` };
      }
      const defs = listJsonFiles(defsDir), runs = listJsonFiles(runsDir).sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
      return {
        ok: true, organId: WORKFLOW_LOOP_META.id, definitionCount: defs.length, runCount: runs.length,
        activeRunCount: runs.filter((r) => r.status === "running" || r.status === "waiting_human").length, lastStoppedAt,
        definitions: defs.map((d) => ({ id: d.id, title: d.title, domain: d.domain, maxRounds: d.maxRounds })),
        runs: runs.slice(0, 20).map((r) => ({ runId: r.runId, workflowId: r.workflowId, title: r.title, status: r.status, currentRound: r.currentRound, maxRounds: r.maxRounds, bestRound: pickBestRound(r), hasPendingGate: Boolean(r.pendingGate), updatedAt: r.updatedAt })),
      };
    }
    if (action === "stop_all") {
      lastStoppedAt = nowIso; const haltedRunIds = [];
      for (const run of listJsonFiles(runsDir)) {
        if (run.status === "running" || run.status === "waiting_human") {
          run.status = "halted"; run.haltedAt = nowIso; run.haltReason = cleanStr(args.reason, 160) || "触发全局急停";
          saveRun(run); haltedRunIds.push(run.runId);
        }
      }
      emitEvent("workflow.stopped_all", { haltedCount: haltedRunIds.length, haltedRunIds, reason: cleanStr(args.reason, 160), at: nowIso });
      return { ok: true, stoppedAll: true, haltedCount: haltedRunIds.length, haltedRunIds, at: nowIso };
    }

    const gate = checkAllowed({ readOnly: false });
    if (!gate.allowed) return { ok: false, blocked: true, reason: gate.reason, error: gate.message };

    if (action === "define") {
      let def;
      try { def = normalizeDefinition(args, nowIso); }
      catch (err) { return { ok: false, blocked: /traversal|escapes|Absolute|符号链接/i.test(String(err?.message)), reason: "invalid_definition", error: err instanceof Error ? err.message : String(err) }; }
      mkdirSync(defsDir, { recursive: true }); atomicWriteJson(defPathOf(def.id), def);
      ensureGitRepo(cortexDir);
      const git = tryGitAutoCommit(cortexDir, `workflow(define): ${def.id}`, [`workflows/${def.id}.json`]);
      emitEvent("workflow.defined", { workflowId: def.id, title: def.title, domain: def.domain, at: nowIso });
      return { ok: true, definition: def, filePath: `cortex/workflows/${def.id}.json`, git };
    }
    if (action === "start") {
      const wfId = cleanStr(args.workflowId || args.id || args.definition?.id, 64);
      let def = wfId && SAFE_ID_RE.test(wfId) ? readJsonSafe(defPathOf(wfId)) : null;
      if (!def && args.definition) { const dRes = await handleAction("define", { definition: args.definition }); if (!dRes.ok) return dRes; def = dRes.definition; }
      if (!def) return { ok: false, reason: "definition_not_found", error: `未找到工作流定义：${wfId || "(未指定)"}` };
      const workspaceDir = resolve(cleanStr(args.workspaceDir, 400) || getWorkspaceDir());
      let targetFiles;
      try { targetFiles = validateTargetList(workspaceDir, args.targetFiles !== undefined ? args.targetFiles : def.targetFiles); }
      catch (err) { return { ok: false, blocked: true, reason: "path_outside_workspace", error: err instanceof Error ? err.message : String(err) }; }
      const runId = cleanStr(args.runId, 96) || `wf-${def.id}-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      if (!SAFE_ID_RE.test(runId)) return { ok: false, reason: "invalid_run_id", error: `非法运行 ID：${runId}` };
      const run = {
        schemaVersion: 1, runId, workflowId: def.id, title: def.title, domain: def.domain, goal: cleanStr(args.goal, 300),
        workspaceDir, targetFiles, steps: def.steps, stopRule: def.stopRule ?? null, maxRounds: def.maxRounds, stagnationLimit: def.stagnationLimit,
        status: "running", currentRound: 0, rounds: [], snapshots: [], rollbacks: [], pendingGate: null, lastHumanFeedback: "", createdAt: nowIso, updatedAt: nowIso,
      };
      const baselineSnapshot = captureSnapshot(run, 0, "round-0", "baseline");
      saveRun(run); emitEvent("workflow.started", { runId, workflowId: def.id, targetFiles, at: nowIso });
      return { ok: true, run, baselineSnapshot };
    }

    const run = loadRunChecked(args.runId);
    if (!run) return { ok: false, reason: "run_not_found", error: `未找到工作流运行记录：${cleanStr(args.runId, 96) || "(未指定)"}` };

    if (action === "run_round") {
      if (run.status === "completed") return { ok: false, reason: "already_completed", error: "该工作流已收敛结束，如需重新运行请调用 start。" };
      if (run.status === "halted" && args.resume !== true) return { ok: false, blocked: true, reason: "run_halted", error: "该工作流已因急停中止，请确认恢复后传 resume: true 续跑或重新 start。" };
      if (run.currentRound >= run.maxRounds) return { ok: false, blocked: true, reason: "max_rounds_reached", currentRound: run.currentRound, maxRounds: run.maxRounds, error: `已达最大安全轮次上限（${run.maxRounds} 轮），已自动保护停止。` };
      if (Array.isArray(args.targetFiles)) {
        try { run.targetFiles = validateTargetList(run.workspaceDir, args.targetFiles); }
        catch (err) { return { ok: false, blocked: true, reason: "path_outside_workspace", error: err instanceof Error ? err.message : String(err) }; }
      }
      const nextRound = run.currentRound + 1;
      captureSnapshot(run, nextRound, `pre-round-${nextRound}`, `before-round-${nextRound}`);
      const borrowResults = [], mergedMetrics = {};
      if (args.skipBorrow !== true && dispatchBorrow) {
        for (const step of (run.steps || []).filter((s) => s.kind === "borrow" && s.capability)) {
          const ov = args.stepArgs && typeof args.stepArgs === "object" ? args.stepArgs[step.id] : null;
          const bRes = await dispatchBorrow({
            capability: step.capability, action: step.action || "run",
            args: { ...(step.args || {}), ...(ov && typeof ov === "object" ? ov : {}), runId: run.runId, workflowId: run.workflowId, round: nextRound, workspaceDir: run.workspaceDir, targetFiles: run.targetFiles, previousFeedback: run.lastHumanFeedback || "" },
            task: cleanStr(ov?.task, 200) || step.title, idempotent: step.idempotent === true, fromHost: "workflow-loop",
          });
          borrowResults.push({ stepId: step.id, capability: step.capability, ok: Boolean(bRes?.ok), reply: cleanStr(bRes?.reply || bRes?.error, 260), data: bRes?.data ?? bRes });
          if (bRes?.blocked) return { ok: false, blocked: true, reason: bRes.reason || "borrow_blocked", error: bRes.error || "借力执行被安全门禁拦截", borrowResults };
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
      run.currentRound = nextRound; run.status = "running"; run.rounds.push(roundRec); saveRun(run);
      emitEvent("workflow.round_completed", { runId: run.runId, workflowId: run.workflowId, round: nextRound, metrics: mergedMetrics, stagnated, at: nowIso });
      const pendingGate = (args.requestHumanGate === true || args.waitHuman === true) ? (await openGateForRun(run, args, nowIso)).pendingGate : null;
      return { ok: true, runId: run.runId, round: nextRound, status: run.status, roundRecord: roundRec, bestRound: pickBestRound(run), stagnated, ...(pendingGate ? { pendingGate } : {}) };
    }
    if (action === "request_human_gate") return openGateForRun(run, args, nowIso);
    if (action === "submit_human_feedback") {
      const decision = normalizeDecision(args.decision, args.choice);
      if (!decision) return { ok: false, reason: "invalid_decision", error: "请提供有效决策：approve_finish（满意结束）/ continue（继续微调）/ rollback（回退指定轮次）" };
      const feedback = cleanStr(args.feedback || args.note || args.choice, 500), actor = cleanStr(args.actor, 60) || "human", prevGateQid = run.pendingGate?.questionId || "";
      let rollbackResult = null;
      if (decision === "rollback") {
        rollbackResult = applyRollback(run, args.rollbackToRound ?? args.toRound, feedback || "人类验收门禁要求回退", actor, nowIso);
        if (!rollbackResult.ok) return rollbackResult;
      } else { run.status = decision === "approve_finish" ? "completed" : "running"; if (decision === "approve_finish") run.completedAt = nowIso; run.pendingGate = null; }
      if (prevGateQid && resolveHumanGate) { try { await resolveHumanGate({ questionId: prevGateQid, answer: feedback || decision, actor }); } catch {} }
      const latest = (run.rounds || []).at(-1); if (latest) latest.humanFeedback = { decision, feedback, actor, at: nowIso };
      run.lastHumanFeedback = feedback; saveRun(run);
      emitEvent("workflow.human_feedback", { runId: run.runId, decision, feedback, status: run.status, ...(rollbackResult ? { toRound: rollbackResult.toRound } : {}), at: nowIso });
      return { ok: true, runId: run.runId, decision, feedback, status: run.status, bestRound: pickBestRound(run), ...(rollbackResult ? { rollbackResult } : {}) };
    }
    if (action === "rollback") {
      const res = applyRollback(run, args.toRound ?? args.rollbackToRound, cleanStr(args.reason, 200) || "手动回滚", cleanStr(args.actor, 60) || "human", nowIso);
      if (!res.ok) return res;
      saveRun(run); emitEvent("workflow.rolled_back", { runId: run.runId, toRound: res.toRound, restoredFiles: res.restoredFiles, at: nowIso });
      return { ok: true, runId: run.runId, status: run.status, ...res };
    }
    if (action === "conclude") {
      const domain = sanitizeDomain(args.domain || run.domain), targetPath = `domains/${domain}.md`, markdown = buildPositiveConclusionMd(run, args, nowIso);
      let memoryResult = null;
      if (writeMemory) {
        const mode = existsSync(join(cortexDir, targetPath)) && args.mode !== "upsert" ? "append" : "upsert";
        memoryResult = writeMemory({ path: targetPath, mode, content: mode === "upsert" ? `# ${domain} 经验记录\n\n${markdown}` : markdown, domain, actor: "workflow-loop", tags: Array.isArray(args.tags) ? args.tags : ["workflow", run.workflowId], sourceRef: `tape/workflows/${run.runId}.json` });
      }
      run.status = "completed"; run.concludedAt = nowIso; run.pendingGate = null; run.memoryPath = memoryResult?.path || `cortex/${targetPath}`;
      saveRun(run); emitEvent("workflow.concluded", { runId: run.runId, workflowId: run.workflowId, memoryPath: run.memoryPath, at: nowIso });
      return { ok: true, runId: run.runId, status: run.status, memoryPath: run.memoryPath, memoryResult };
    }
    return { ok: false, reason: "unknown_action", error: `循环工作流不支持动作：${action}` };
  }

  return { meta: WORKFLOW_LOOP_META, invoke: handleAction, stopAll: (reason) => handleAction("stop_all", { reason }) };
}
