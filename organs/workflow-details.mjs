// Workflow definitions, metrics and file snapshots. No dispatch or host access.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import { readJsonSafe as readJsonSafeRaw } from "../core/shared-fs.mjs";
import { cleanStr as cleanStrShared, isPathWithin, sameWorkspace } from "../core/shared-text-ws.mjs";
import { resolveWithin } from "../cortex/fs-utils.mjs";

const DEFAULT_MAX_ROUNDS = 8, DEFAULT_STAGNATION_LIMIT = 3, DEFAULT_GATE_OPTIONS = Object.freeze(["满意结束", "继续微调下一轮", "回退上一轮"]);
const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/, SAFE_DOMAIN_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/, VALID_STEP_KINDS = new Set(["borrow", "analyze", "human_gate"]);

const cleanStr = (v, max = 200) => cleanStrShared(v, max);
const sha256Buf = (buf) => createHash("sha256").update(buf).digest("hex");
const readJsonSafe = (p) => { const d = readJsonSafeRaw(p, null); return d && typeof d === "object" ? d : null; };
const isInsidePath = (root, target) => isPathWithin(resolve(String(root || "")), resolve(String(target || "")));
const sameWsPath = (a, b) => Boolean(a && b && sameWorkspace(resolve(String(a)), resolve(String(b))));
const sanitizeDomain = (raw) => { const s = cleanStr(raw, 48).toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, ""); return s && SAFE_DOMAIN_RE.test(s) && s !== "canon" ? s : "general"; };

function resolveWorkspaceTarget(workspaceDir, rawRel) {
  const wsAbs = resolve(workspaceDir), { absPath, relPath } = resolveWithin(wsAbs, rawRel);
  const realRoot = existsSync(wsAbs) ? realpathSync(wsAbs) : wsAbs;
  let anchor = absPath;
  while (!existsSync(anchor) && anchor !== wsAbs && dirname(anchor) !== anchor) anchor = dirname(anchor);
  if (existsSync(anchor) && !isInsidePath(realRoot, realpathSync(anchor))) throw new Error(`目标文件路径通过符号链接越出工作区：${rawRel}`);
  return { absPath, relPath };
}

function validateTargetList(workspaceDir, rawList) {
  const out = [];
  if (Array.isArray(rawList) && rawList.length > 32) throw new Error("最多可留底 32 个目标文件，请先缩减列表。");
  for (const item of Array.isArray(rawList) ? rawList : []) {
    if (typeof item !== "string" || !item.trim()) continue;
    const { relPath } = resolveWorkspaceTarget(workspaceDir, item.trim());
    if (!out.includes(relPath)) out.push(relPath);
  }
  return out;
}

function normalizeStep(st, i = 0) {
  const kind = cleanStr(st?.kind, 24).toLowerCase();
  if (!VALID_STEP_KINDS.has(kind)) throw new Error(`步骤 #${i + 1} 类型不支持：${kind}（仅支持 borrow / analyze / human_gate）`);
  if (kind === "borrow" && !cleanStr(st?.capability)) throw new Error(`步骤 #${i + 1} 缺少借用能力 capability`);
  return {
    id: cleanStr(st?.id, 48) || `step-${i + 1}`, kind, title: cleanStr(st?.title, 120) || `步骤 ${i + 1}`,
    ...(st?.capability ? { capability: cleanStr(st.capability, 80) } : {}),
    ...(st?.action ? { action: cleanStr(st.action, 80) } : {}),
    ...(st?.args && typeof st.args === "object" && !Array.isArray(st.args) ? { args: st.args } : {}),
    ...(st?.idempotent === true ? { idempotent: true } : {}),
    ...(Array.isArray(st?.options) ? { options: st.options.map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 8) } : {}),
  };
}

function sanitizeBranchMeta(src) {
  const out = {};
  const ext = cleanStr(src?.extends, 64);
  if (ext && SAFE_ID_RE.test(ext)) out.extends = ext;
  const baseTitle = cleanStr(src?.baseTitle, 120);
  if (baseTitle) out.baseTitle = baseTitle;
  const branchNotes = cleanStr(src?.branchNotes, 200);
  if (branchNotes) out.branchNotes = branchNotes;
  if (src?.branchPatch && typeof src.branchPatch === "object" && !Array.isArray(src.branchPatch)) {
    const bp = {};
    if (src.branchPatch.stepOverrides && typeof src.branchPatch.stepOverrides === "object" && !Array.isArray(src.branchPatch.stepOverrides)) {
      const ov = {};
      for (const [k, v] of Object.entries(src.branchPatch.stepOverrides)) {
        const sid = cleanStr(k, 48);
        if (sid && v && typeof v === "object" && !Array.isArray(v)) ov[sid] = v;
      }
      if (Object.keys(ov).length > 0) bp.stepOverrides = ov;
    }
    if (Array.isArray(src.branchPatch.insertSteps)) {
      const ins = src.branchPatch.insertSteps.filter((x) => x && typeof x === "object" && x.step && typeof x.step === "object");
      if (ins.length > 0) bp.insertSteps = ins;
    }
    if (Array.isArray(src.branchPatch.removeStepIds)) {
      const rem = [...new Set(src.branchPatch.removeStepIds.map((x) => cleanStr(x, 48)).filter(Boolean))];
      if (rem.length > 0) bp.removeStepIds = rem;
    }
    out.branchPatch = bp;
  }
  if (src?.branchDiff && typeof src.branchDiff === "object" && !Array.isArray(src.branchDiff)) {
    const toIds = (arr) => (Array.isArray(arr) ? [...new Set(arr.map((x) => cleanStr(x, 48)).filter(Boolean))] : []);
    out.branchDiff = {
      overriddenStepIds: toIds(src.branchDiff.overriddenStepIds),
      insertedStepIds: toIds(src.branchDiff.insertedStepIds),
      removedStepIds: toIds(src.branchDiff.removedStepIds),
      changedTargetFiles: src.branchDiff.changedTargetFiles === true,
      changedStopRule: src.branchDiff.changedStopRule === true,
    };
  }
  return out;
}

function normalizeDefinition(raw, nowIso) {
  const src = raw?.definition && typeof raw.definition === "object" ? raw.definition : raw;
  const id = cleanStr(src?.id || src?.workflowId, 64);
  if (!id || !SAFE_ID_RE.test(id)) throw new Error("工作流 id 仅允许字母、数字、点、短横线或下划线（1–64 字符）");
  const rawSteps = Array.isArray(src?.steps) ? src.steps : [];
  if (rawSteps.length === 0) throw new Error("工作流至少需要定义 1 个步骤（steps）");
  if (rawSteps.length > 24) throw new Error("单个工作流最多支持 24 个步骤，请先缩减步骤。");
  const steps = rawSteps.map((st, i) => normalizeStep(st, i));
  const targetFiles = validateTargetList(join(tmpdir(), "wf-schema-check"), src?.targetFiles);
  return {
    schemaVersion: 1, id, title: cleanStr(src?.title, 120) || id, description: cleanStr(src?.description, 260),
    domain: sanitizeDomain(src?.domain),
    maxRounds: Math.max(1, Math.min(50, Math.floor(Number(src?.maxRounds) || DEFAULT_MAX_ROUNDS))),
    stagnationLimit: Math.max(2, Math.min(10, Math.floor(Number(src?.stagnationLimit) || DEFAULT_STAGNATION_LIMIT))),
    targetFiles, steps, ...(src?.stopRule !== undefined ? { stopRule: src.stopRule } : {}),
    ...sanitizeBranchMeta(src),
    updatedAt: nowIso,
  };
}

function normalizeDecision(rawDecision, rawChoice) {
  const s = cleanStr(rawDecision || rawChoice, 64).toLowerCase();
  if (!s) return "";
  if (/^(approve_finish|finish|approve|满意|满意结束|完成|结束|确认完成|定稿)$/.test(s)) return "approve_finish";
  if (/^(rollback|revert|回退|回滚|撤回|回退上一轮|回滚上一轮)$/.test(s)) return "rollback";
  if (/^(continue|next|继续|下一轮|微调|继续微调|继续微调下一轮|继续下一轮|不满意[，, ]*继续微调)$/.test(s)) return "continue";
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
  const approvedRound = run.gateHistory?.at(-1)?.round ?? pickBestRound(run);
  const bestRec = (run.rounds || []).find((r) => r.round === approvedRound && !r.rolledBack) || null;
  const lines = [`## ${cleanStr(args.title, 120) || `${run.title}（确认结论）`}`, "", `- **工作流**：${run.title}（\`${run.workflowId}\`，收敛于第 ${bestRec?.round ?? run.currentRound} 轮，日期 ${nowIso.slice(0, 10)}）`];
  const summary = cleanStr(args.conclusion || args.summary, 2000) || cleanStr(bestRec?.summary, 600);
  if (summary) lines.push(`- **最终结论**：${summary}`);
  const mLine = formatMetricsLine(args.metrics || bestRec?.metrics, null);
  if (mLine) lines.push(`- **确认指标**：${mLine}`);
  if (args.bestParams && typeof args.bestParams === "object") lines.push("- **确认参数**：", "```json", JSON.stringify(args.bestParams, null, 2), "```");
  else if (typeof args.bestParams === "string" && args.bestParams.trim()) lines.push(`- **确认参数**：${args.bestParams.trim()}`);
  return `${lines.join("\n")}\n`;
}

export function createWorkflowFiles({ snapDirOf, nowFn }) {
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
    const snap = (run.snapshots || []).find((s) => s.tag === `round-${toRound}`);
    if (!snap) return { ok: false, reason: "snapshot_not_found", error: `未找到第 ${toRound} 轮的文件快照` };
    const dir = snapDirOf(run.runId, snap.tag), restoredFiles = [];
    for (const f of snap.files || []) {
      resolveWorkspaceTarget(run.workspaceDir, f.relPath);
      if (!f.existed) continue;
      const file = join(dir, f.blobName);
      if (!existsSync(file)) return { ok: false, reason: "snapshot_blob_missing", error: `快照文件缺失：${f.relPath}` };
      if (sha256Buf(readFileSync(file)) !== f.sha256) return { ok: false, reason: "snapshot_changed", error: `快照校验失败，未开始回退：${f.relPath}` };
    }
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

  function computeArtifactFingerprint(run) {
    const parts = [];
    for (const rel of Array.isArray(run.targetFiles) ? run.targetFiles : []) {
      try {
        const { absPath, relPath } = resolveWorkspaceTarget(run.workspaceDir, rel);
        parts.push(existsSync(absPath) ? `${relPath}:${sha256Buf(readFileSync(absPath)).slice(0, 12)}` : `${relPath}:missing`);
      } catch {
        parts.push(`${rel}:err`);
      }
    }
    return parts.length > 0 ? sha256Buf(Buffer.from(parts.join("|"), "utf8")).slice(0, 12) : `round-${run.currentRound}`;
  }

  return { captureSnapshot, applyRollback, computeArtifactFingerprint };
}

export { DEFAULT_GATE_OPTIONS, SAFE_ID_RE, VALID_STEP_KINDS, cleanStr, sha256Buf, readJsonSafe, sameWsPath,
  sanitizeDomain, validateTargetList, normalizeStep, normalizeDefinition, normalizeDecision, computeMetricsDiff,
  pickBestRound, formatMetricsLine, buildPositiveConclusionMd };
