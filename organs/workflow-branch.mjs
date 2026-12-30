// Pure workflow template branching, inheritance validation, and base-sync helpers.
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  SAFE_ID_RE,
  VALID_STEP_KINDS,
  cleanStr,
  normalizeDefinition,
  normalizeStep,
  validateTargetList,
} from "./workflow-details.mjs";

const MAX_INHERITANCE_DEPTH = 12;

function clonePlain(val) {
  return val === undefined ? undefined : JSON.parse(JSON.stringify(val));
}

function generateBranchId(baseId, loadDefById) {
  const prefix = baseId.slice(0, 40).replace(/[._-]+$/, "") || baseId.slice(0, 40);
  const ts = Date.now().toString(36).slice(-5);
  const candidate = `${prefix}-br-${ts}`;
  if (typeof loadDefById !== "function" || !loadDefById(candidate)) {
    return candidate;
  }
  const salt = Math.random().toString(36).slice(2, 5) || "x1";
  return `${prefix.slice(0, 36)}-br-${ts}-${salt}`;
}

function assertNoCircularInheritance(targetId, baseId, baseDef, loadDefById) {
  if (targetId === baseId) {
    throw new Error(`检测到循环继承：${targetId} -> ${baseId}`);
  }
  const chain = [targetId, baseId];
  const seen = new Set([targetId, baseId]);
  let cur = baseDef;
  for (let depth = 0; depth < MAX_INHERITANCE_DEPTH; depth += 1) {
    const parentId = cleanStr(cur?.extends, 64);
    if (!parentId) return;
    chain.push(parentId);
    if (seen.has(parentId)) {
      throw new Error(`检测到循环继承：${chain.join(" -> ")}`);
    }
    seen.add(parentId);
    cur = typeof loadDefById === "function" ? loadDefById(parentId) : null;
    if (!cur) return;
    if (depth === MAX_INHERITANCE_DEPTH - 1 && cleanStr(cur?.extends, 64)) {
      throw new Error(`检测到工作流继承链过深（超过 ${MAX_INHERITANCE_DEPTH} 层）：${chain.join(" -> ")}`);
    }
  }
}

function sanitizeStepOverridePatch(rawPatch, stepId) {
  if (!rawPatch || typeof rawPatch !== "object" || Array.isArray(rawPatch)) return null;
  const out = {};
  if (rawPatch.kind !== undefined) {
    const kind = cleanStr(rawPatch.kind, 24).toLowerCase();
    if (!VALID_STEP_KINDS.has(kind)) {
      throw new Error(`步骤覆写 "${stepId}" 的类型不支持：${kind}（仅支持 borrow / analyze / human_gate）`);
    }
    out.kind = kind;
  }
  if (rawPatch.title !== undefined) {
    const t = cleanStr(rawPatch.title, 120);
    if (t) out.title = t;
  }
  if (rawPatch.capability !== undefined) {
    const cap = cleanStr(rawPatch.capability, 80);
    if (cap) out.capability = cap;
  }
  if (rawPatch.action !== undefined) {
    const act = cleanStr(rawPatch.action, 80);
    if (act) out.action = act;
  }
  if (rawPatch.args !== undefined && rawPatch.args && typeof rawPatch.args === "object" && !Array.isArray(rawPatch.args)) {
    out.args = clonePlain(rawPatch.args);
  }
  if (Array.isArray(rawPatch.options)) {
    out.options = rawPatch.options.map((x) => cleanStr(x, 60)).filter(Boolean).slice(0, 8);
  }
  if (typeof rawPatch.idempotent === "boolean") {
    out.idempotent = rawPatch.idempotent;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function normalizeStepOverrides(rawOverrides) {
  const out = {};
  if (!rawOverrides) return out;
  if (Array.isArray(rawOverrides)) {
    for (const entry of rawOverrides) {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
      const stepId = cleanStr(entry.id || entry.stepId, 48);
      if (!stepId) continue;
      const patch = sanitizeStepOverridePatch(entry, stepId);
      if (patch) out[stepId] = { ...(out[stepId] || {}), ...patch };
    }
    return out;
  }
  if (typeof rawOverrides === "object") {
    for (const [rawKey, rawPatch] of Object.entries(rawOverrides)) {
      const stepId = cleanStr(rawKey, 48);
      if (!stepId) continue;
      const patch = sanitizeStepOverridePatch(rawPatch, stepId);
      if (patch) out[stepId] = patch;
    }
  }
  return out;
}

function normalizeRemoveStepIds(rawRemovals) {
  if (!Array.isArray(rawRemovals)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawRemovals) {
    const id = cleanStr(item, 48);
    if (id && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

function normalizeInsertSteps(rawInserts) {
  if (!Array.isArray(rawInserts)) return [];
  const out = [];
  for (let i = 0; i < rawInserts.length; i += 1) {
    const entry = rawInserts[i];
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const rawStep = entry.step && typeof entry.step === "object" && !Array.isArray(entry.step) ? entry.step : null;
    if (!rawStep) continue;
    const step = normalizeStep(
      { ...rawStep, id: cleanStr(rawStep.id, 48) || `inserted-step-${i + 1}` },
      i,
    );
    const afterStepId = cleanStr(entry.afterStepId, 48);
    const beforeStepId = cleanStr(entry.beforeStepId, 48);
    out.push({
      ...(afterStepId ? { afterStepId } : {}),
      ...(beforeStepId ? { beforeStepId } : {}),
      step,
    });
  }
  return out;
}

function applyStepPatch(step, patch) {
  const merged = { ...clonePlain(step), ...clonePlain(patch) };
  if (step.args && typeof step.args === "object" && !Array.isArray(step.args)
      && patch.args && typeof patch.args === "object" && !Array.isArray(patch.args)) {
    merged.args = { ...clonePlain(step.args), ...clonePlain(patch.args) };
  }
  if (patch.kind && patch.kind !== "borrow" && patch.capability === undefined) {
    delete merged.capability;
  }
  if (patch.idempotent === false) {
    delete merged.idempotent;
  }
  return merged;
}

export function resolveBranchedDefinition(rawArgs, { loadDefById, nowIso } = {}) {
  const src = rawArgs?.definition && typeof rawArgs.definition === "object" ? rawArgs.definition : (rawArgs || {});
  const baseId = cleanStr(src.baseWorkflowId || src.extends, 64);
  if (!baseId || !SAFE_ID_RE.test(baseId)) {
    throw new Error("请提供合法的父工作流模板 ID（baseWorkflowId / extends）");
  }
  const baseDef = typeof loadDefById === "function" ? loadDefById(baseId) : null;
  if (!baseDef || typeof baseDef !== "object") {
    throw new Error(`未找到父工作流模板：${baseId}`);
  }

  const rawTargetId = cleanStr(src.id || src.workflowId, 64);
  const targetId = rawTargetId || generateBranchId(baseId, loadDefById);
  if (!SAFE_ID_RE.test(targetId)) {
    throw new Error("工作流 id 仅允许字母、数字、点、短横线或下划线（1–64 字符）");
  }
  assertNoCircularInheritance(targetId, baseId, baseDef, loadDefById);

  const removeStepIds = normalizeRemoveStepIds(src.removeStepIds);
  const stepOverrides = normalizeStepOverrides(src.stepOverrides);
  const insertSteps = normalizeInsertSteps(src.insertSteps);
  const hasPatchFields = removeStepIds.length > 0
    || Object.keys(stepOverrides).length > 0
    || insertSteps.length > 0;
  const hasExplicitSteps = Array.isArray(src.steps) && src.steps.length > 0;

  let mergedSteps;
  const removedStepIds = [];
  const overriddenStepIds = [];
  const insertedStepIds = [];

  if (hasExplicitSteps && !hasPatchFields) {
    mergedSteps = clonePlain(src.steps);
    const baseIds = new Set((baseDef.steps || []).map((s) => s.id));
    const nextIds = new Set(mergedSteps.map((s) => cleanStr(s?.id, 48)).filter(Boolean));
    for (const s of baseDef.steps || []) {
      if (!nextIds.has(s.id)) removedStepIds.push(s.id);
    }
    for (const s of mergedSteps) {
      const sid = cleanStr(s?.id, 48);
      if (sid && !baseIds.has(sid)) insertedStepIds.push(sid);
    }
  } else {
    const removeSet = new Set(removeStepIds);
    mergedSteps = [];
    for (const baseStep of Array.isArray(baseDef.steps) ? baseDef.steps : []) {
      if (removeSet.has(baseStep.id)) {
        removedStepIds.push(baseStep.id);
        continue;
      }
      const patch = stepOverrides[baseStep.id];
      if (patch) {
        mergedSteps.push(applyStepPatch(baseStep, patch));
        overriddenStepIds.push(baseStep.id);
      } else {
        mergedSteps.push(clonePlain(baseStep));
      }
    }
    for (const ins of insertSteps) {
      const stepCopy = clonePlain(ins.step);
      let inserted = false;
      if (ins.afterStepId) {
        const idx = mergedSteps.findIndex((s) => s.id === ins.afterStepId);
        if (idx >= 0) {
          mergedSteps.splice(idx + 1, 0, stepCopy);
          inserted = true;
        }
      }
      if (!inserted && ins.beforeStepId) {
        const idx = mergedSteps.findIndex((s) => s.id === ins.beforeStepId);
        if (idx >= 0) {
          mergedSteps.splice(idx, 0, stepCopy);
          inserted = true;
        }
      }
      if (!inserted) {
        mergedSteps.push(stepCopy);
      }
      insertedStepIds.push(stepCopy.id);
    }
  }

  const branchPatch = {};
  if (Object.keys(stepOverrides).length > 0) branchPatch.stepOverrides = stepOverrides;
  if (insertSteps.length > 0) branchPatch.insertSteps = insertSteps;
  if (removeStepIds.length > 0) branchPatch.removeStepIds = removeStepIds;

  const effectiveTargetFiles = src.targetFiles !== undefined ? src.targetFiles : baseDef.targetFiles;
  const effectiveStopRule = src.stopRule !== undefined ? src.stopRule : baseDef.stopRule;
  const normalizedTargetFiles = validateTargetList(join(tmpdir(), "wf-schema-check"), effectiveTargetFiles);
  const baseTargetFiles = Array.isArray(baseDef.targetFiles) ? baseDef.targetFiles : [];

  const changedTargetFiles = src.targetFiles !== undefined
    && JSON.stringify(normalizedTargetFiles) !== JSON.stringify(baseTargetFiles);
  const changedStopRule = src.stopRule !== undefined
    && JSON.stringify(effectiveStopRule ?? null) !== JSON.stringify(baseDef.stopRule ?? null);

  const branchDiff = {
    overriddenStepIds,
    insertedStepIds,
    removedStepIds,
    changedTargetFiles,
    changedStopRule,
  };

  const branchNotes = cleanStr(src.branchNotes || src.notes, 200);
  const title = cleanStr(src.title, 120) || `${baseDef.title || baseDef.id}（分支）`;
  const description = src.description !== undefined ? cleanStr(src.description, 260) : (baseDef.description || "");
  const domain = cleanStr(src.domain, 48) || baseDef.domain;
  const maxRounds = src.maxRounds !== undefined ? src.maxRounds : baseDef.maxRounds;
  const stagnationLimit = src.stagnationLimit !== undefined ? src.stagnationLimit : baseDef.stagnationLimit;

  return normalizeDefinition(
    {
      id: targetId,
      title,
      description,
      domain,
      maxRounds,
      stagnationLimit,
      targetFiles: normalizedTargetFiles,
      steps: mergedSteps,
      ...(effectiveStopRule !== undefined ? { stopRule: clonePlain(effectiveStopRule) } : {}),
      extends: baseDef.id,
      baseTitle: cleanStr(baseDef.title, 120) || baseDef.id,
      ...(branchNotes ? { branchNotes } : {}),
      branchPatch,
      branchDiff,
    },
    nowIso || new Date().toISOString(),
  );
}

export function syncBranchedDefinition(existingDef, { loadDefById, nowIso } = {}) {
  const parentId = cleanStr(existingDef?.extends, 64);
  if (!parentId) {
    throw new Error("该工作流模板未继承自任何父模板，无法执行 sync_base");
  }
  const patch = existingDef?.branchPatch && typeof existingDef.branchPatch === "object" ? existingDef.branchPatch : {};
  const prevDiff = existingDef?.branchDiff && typeof existingDef.branchDiff === "object" ? existingDef.branchDiff : {};
  return resolveBranchedDefinition(
    {
      id: existingDef.id,
      extends: parentId,
      title: existingDef.title,
      description: existingDef.description,
      domain: existingDef.domain,
      maxRounds: existingDef.maxRounds,
      stagnationLimit: existingDef.stagnationLimit,
      ...(existingDef.branchNotes ? { branchNotes: existingDef.branchNotes } : {}),
      ...(prevDiff.changedTargetFiles ? { targetFiles: existingDef.targetFiles } : {}),
      ...(prevDiff.changedStopRule ? { stopRule: existingDef.stopRule } : {}),
      ...(patch.stepOverrides ? { stepOverrides: patch.stepOverrides } : {}),
      ...(patch.insertSteps ? { insertSteps: patch.insertSteps } : {}),
      ...(patch.removeStepIds ? { removeStepIds: patch.removeStepIds } : {}),
    },
    { loadDefById, nowIso },
  );
}
