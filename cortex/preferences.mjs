/**
 * Physical separation between inheritable long-term preferences ("照上次的来") and
 * single-run ephemeral task facts (dates, locations, attendee lists, one-time allowances,
 * and past review conclusions) (`cortex/preferences.mjs`).
 * Pure Node ESM, zero external dependencies.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { readJsonSafe as readJsonSafeRaw } from "../core/shared-fs.mjs";
import { atomicWriteJson, ensureGitRepo, tryGitAutoCommit } from "./fs-utils.mjs";
import { extractQueryTerms } from "./tokenizer.mjs";

const SAFE_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const VALID_CATEGORIES = new Set(["style", "tool", "cost", "workflow", "layout", "general"]);
const GLOBAL_SCOPE_TOKENS = new Set(["*", "all", "global", "全局", "全部项目"]);
const DEFAULT_REVERIFY_HINTS = Object.freeze([
  "核对本次任务的具体目标路径、版本号与最新实况",
  "核对本次任务的一次性参数、范围边界与最新外部约束",
]);
const EPHEMERAL_FIELD_LABELS = Object.freeze({
  date: "核对本次任务的具体日期与时间（勿沿用上次记录）",
  time: "核对本次任务的具体时间安排（勿沿用上次记录）",
  location: "核对本次任务的具体地点或目标环境（勿沿用上次记录）",
  attendees: "核对本次任务的参与名单或具体对象（勿沿用上次记录）",
  onetimeallowance: "核对本次任务的一次性费用或权限许可（勿沿用上次记录）",
  onetimereviewconclusion: "核对本次新的独立复核结论（勿沿用历史审阅结论）",
  reviewconclusion: "核对本次新的独立复核结论（勿沿用历史审阅结论）",
});

const clean = (v, max = 260) => {
  const s = typeof v === "string" ? v.trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const cleanList = (arr, maxItems = 24, maxLen = 160) =>
  (Array.isArray(arr) ? arr : [])
    .filter((x) => typeof x === "string" && x.trim().length > 0)
    .map((x) => clean(x, maxLen))
    .slice(0, maxItems);

const readJsonSafe = (p) => {
  const parsed = readJsonSafeRaw(p, null);
  return parsed && typeof parsed === "object" ? parsed : null;
};

function normalizeAppliesTo(raw) {
  let parts = [];
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === "string") {
        parts.push(...item.split(/[,，、/\n]+/));
      }
    }
  } else if (typeof raw === "string") {
    parts = raw.split(/[,，、/\n]+/);
  }
  const seen = new Set();
  const specific = [];
  let hasGlobal = false;
  for (const part of parts) {
    const cleaned = clean(part, 80);
    if (!cleaned) continue;
    const low = cleaned.toLowerCase();
    if (GLOBAL_SCOPE_TOKENS.has(low)) {
      hasGlobal = true;
      continue;
    }
    if (seen.has(low)) continue;
    seen.add(low);
    specific.push(cleaned);
    if (specific.length >= 24) break;
  }
  if (specific.length > 0) return specific;
  if (hasGlobal || specific.length === 0) return ["*"];
  return ["*"];
}

function isGlobalScope(list) {
  if (!Array.isArray(list) || list.length === 0) return true;
  for (const item of list) {
    const s = String(item || "").trim().toLowerCase();
    if (GLOBAL_SCOPE_TOKENS.has(s)) return true;
  }
  return false;
}

function matchesScope(list, target) {
  if (!Array.isArray(list) || list.length === 0) return false;
  const t = String(target || "").trim().toLowerCase();
  for (const item of list) {
    const s = String(item || "").trim().toLowerCase();
    if (!s) continue;
    if (GLOBAL_SCOPE_TOKENS.has(s)) return true;
    if (t && (t === s || t.includes(s) || s.includes(t))) return true;
  }
  return false;
}

function buildPreferenceSearchTokens(query) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const base = extractQueryTerms(q).map((t) => t.toLowerCase()).filter(Boolean);
  const tokens = new Set(base);
  // Add concise 2-char CJK bigrams to improve natural-language recall on Chinese sentences
  for (const run of q.match(/[\u4e00-\u9fff]{2,}/g) || []) {
    if (run.length <= 4) tokens.add(run);
    for (let i = 0; i < run.length - 1; i += 1) {
      tokens.add(run.slice(i, i + 2));
    }
  }
  return [...tokens].filter((t) => t.length >= 2);
}

function scorePreferenceQueryMatch(pref, rawQuery) {
  const q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return 1;
  const title = String(pref?.title || "").toLowerCase();
  const rulesText = (Array.isArray(pref?.rules) ? pref.rules : []).join(" ").toLowerCase();
  const scopeText = (Array.isArray(pref?.appliesTo) ? pref.appliesTo : []).join(" ").toLowerCase();
  const category = String(pref?.category || "").toLowerCase();
  const blob = `${title} ${rulesText} ${scopeText} ${category}`;
  if (blob.includes(q)) return 10;

  const tokens = buildPreferenceSearchTokens(q);
  if (tokens.length === 0) return 0;
  let score = 0;
  for (const tok of tokens) {
    if (scopeText.includes(tok)) score += 3;
    else if (title.includes(tok)) score += 2.2;
    else if (rulesText.includes(tok)) score += 1.5;
    else if (category && category === tok) score += 1.5;
  }
  return score;
}

function describeEphemeralField(key) {
  const cleanKey = clean(String(key || ""), 80);
  if (!cleanKey) return "";
  const norm = cleanKey.toLowerCase().replace(/[^a-z0-9]/g, "");
  if (EPHEMERAL_FIELD_LABELS[norm]) return EPHEMERAL_FIELD_LABELS[norm];
  return `核对本次任务的「${cleanKey}」（勿沿用历史单次事实）`;
}

function extractDynamicReverifyFields(ephemeralDir, project = "") {
  if (!existsSync(ephemeralDir)) {
    return { ephemeralCount: 0, mustReverifyFields: [...DEFAULT_REVERIFY_HINTS] };
  }
  const files = readdirSync(ephemeralDir).filter((f) => f.endsWith(".json"));
  const records = files
    .map((f) => readJsonSafe(join(ephemeralDir, f)))
    .filter(Boolean)
    .sort((a, b) => String(b.recordedAt || "").localeCompare(String(a.recordedAt || "")));

  const projectLower = String(project || "").trim().toLowerCase();
  const projectMatched = projectLower
    ? records.filter((r) => {
        const rp = String(r.project || "").trim().toLowerCase();
        return rp && (rp === projectLower || rp.includes(projectLower) || projectLower.includes(rp));
      })
    : [];
  const sourceRecords = projectMatched.length > 0 ? projectMatched : records.slice(0, 12);

  const hints = [];
  const seen = new Set();
  const addHint = (key) => {
    const label = describeEphemeralField(key);
    if (!label || seen.has(label)) return;
    seen.add(label);
    hints.push(label);
  };

  for (const rec of sourceRecords) {
    for (const topKey of ["date", "location", "attendees", "oneTimeAllowance", "oneTimeReviewConclusion"]) {
      const val = rec[topKey];
      if ((typeof val === "string" && val.trim()) || (Array.isArray(val) && val.length > 0)) {
        addHint(topKey);
      }
    }
    if (rec.facts && typeof rec.facts === "object" && !Array.isArray(rec.facts)) {
      for (const [k, v] of Object.entries(rec.facts)) {
        if (v === undefined || v === null || v === "") continue;
        if (Array.isArray(v) && v.length === 0) continue;
        addHint(k);
        if (hints.length >= 12) break;
      }
    }
    if (hints.length >= 12) break;
  }

  return {
    ephemeralCount: files.length,
    mustReverifyFields: hints.length > 0 ? hints : [...DEFAULT_REVERIFY_HINTS],
  };
}

export function createPreferenceStore(exoHome) {
  const root = resolve(exoHome);
  const cortexDir = join(root, "cortex");
  const prefDir = join(cortexDir, "preferences");
  const ephemeralDir = join(root, "tape", "ephemeral");

  const listAllRaw = () => {
    if (!existsSync(prefDir)) return [];
    return readdirSync(prefDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => readJsonSafe(join(prefDir, f)))
      .filter(Boolean)
      .sort((a, b) => String(b.updatedAt || "").localeCompare(String(a.updatedAt || "")));
  };

  function normalizeRuleKey(rulesList) {
    return (Array.isArray(rulesList) ? rulesList : [])
      .map((r) => String(r || "").replace(/\s+/g, " ").trim().toLowerCase())
      .filter(Boolean)
      .join("\n");
  }

  function normalizeScopeKey(scopeList) {
    return [...new Set((Array.isArray(scopeList) ? scopeList : ["*"])
      .map((s) => String(s || "").trim().toLowerCase())
      .filter(Boolean))]
      .sort()
      .join("|");
  }

  function autoTitleFromRule(rawRule) {
    const single = String(rawRule || "").replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim();
    if (!single) return "";
    const chars = Array.from(single);
    return chars.length <= 24 ? single : chars.slice(0, 24).join("");
  }

  function savePreference(input = {}) {
    const rawId = clean(input.id || input.preferenceId, 64);
    const hasExplicitId = Boolean(rawId && SAFE_ID_RE.test(rawId));
    const rawCat = clean(input.category, 32).toLowerCase();
    const category = VALID_CATEGORIES.has(rawCat) ? rawCat : "general";
    const appliesToRaw = cleanList(
      Array.isArray(input.appliesTo)
        ? input.appliesTo
        : (typeof input.appliesTo === "string" && input.appliesTo.trim()
          ? [input.appliesTo.trim()]
          : (input.project ? [input.project] : ["*"]))
    );
    const appliesTo = appliesToRaw.length > 0 ? appliesToRaw : ["*"];
    const exceptions = cleanList(input.exceptions);
    const rawRules = Array.isArray(input.rules)
      ? input.rules
      : (typeof input.rule === "string" && input.rule.trim()
        ? [input.rule]
        : (typeof input.summary === "string" && input.summary.trim() ? [input.summary] : []));
    const rules = cleanList(rawRules, 32, 320);
    if (rules.length === 0) return { ok: false, reason: "missing_rules", error: "请提供至少一条可沿用的偏好规则（rules / rule / summary）" };

    const explicitTitle = clean(input.title, 140);
    const title = explicitTitle || autoTitleFromRule(rules[0]);
    if (!title) return { ok: false, reason: "missing_title", error: "保存长期偏好需要非空的 title 或 rule" };

    // Deduplicate active preference when caller omits explicit id and saves an identical rule+scope
    let deduplicated = false;
    let id = hasExplicitId ? rawId : "";
    if (!id) {
      const targetRuleKey = normalizeRuleKey(rules);
      const targetScopeKey = normalizeScopeKey(appliesTo);
      const existing = listAllRaw().find(
        (p) => p && p.active !== false
          && normalizeRuleKey(p.rules) === targetRuleKey
          && normalizeScopeKey(p.appliesTo) === targetScopeKey,
      );
      if (existing && typeof existing.id === "string" && SAFE_ID_RE.test(existing.id)) {
        id = existing.id;
        deduplicated = true;
      } else {
        id = `pref-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      }
    }

    const preferredTools = input.preferredTools && typeof input.preferredTools === "object" && !Array.isArray(input.preferredTools)
      ? input.preferredTools
      : undefined;
    const costRule = clean(input.costRule, 200);
    const nowIso = new Date().toISOString();
    const prev = readJsonSafe(join(prefDir, `${id}.json`));
    const record = {
      schemaVersion: 1,
      id,
      title: explicitTitle || prev?.title || title,
      category: input.category ? category : (prev?.category || category),
      appliesTo,
      exceptions: input.exceptions !== undefined ? exceptions : (prev?.exceptions || exceptions),
      rules,
      ...(preferredTools ? { preferredTools } : (prev?.preferredTools ? { preferredTools: prev.preferredTools } : {})),
      ...(costRule ? { costRule } : (prev?.costRule ? { costRule: prev.costRule } : {})),
      active: input.active !== false,
      ...(prev?.paused === true ? { paused: true } : {}),
      confirmedBy: clean(input.confirmedBy || input.actor || prev?.confirmedBy || "human", 60) || "human",
      createdAt: prev?.createdAt || nowIso,
      updatedAt: nowIso,
    };
    mkdirSync(prefDir, { recursive: true });
    atomicWriteJson(join(prefDir, `${id}.json`), record);
    ensureGitRepo(cortexDir);
    const git = tryGitAutoCommit(cortexDir, `preference(save): ${id}`, [`preferences/${id}.json`]);
    return { ok: true, id, ...(deduplicated ? { deduplicated: true } : {}), preference: record, filePath: `cortex/preferences/${id}.json`, git };
  }

  function setPreferencePaused(input = {}) {
    const id = clean(input.id || input.preferenceId, 64);
    if (!id || !SAFE_ID_RE.test(id) || typeof input.paused !== "boolean") {
      return { ok: false, reason: "invalid_pause", error: "需要有效的偏好编号和暂停状态" };
    }
    const filePath = join(prefDir, `${id}.json`);
    const cur = readJsonSafe(filePath);
    if (!cur || cur.active === false) return { ok: false, reason: "not_active", error: "该偏好已撤回或不存在" };
    if (Boolean(cur.paused) !== input.paused) {
      cur.paused = input.paused;
      cur.updatedAt = new Date().toISOString();
      atomicWriteJson(filePath, cur);
      ensureGitRepo(cortexDir);
      tryGitAutoCommit(cortexDir, `preference(pause=${input.paused}): ${id}`, [`preferences/${id}.json`]);
    }
    return { ok: true, id, paused: input.paused };
  }

  function updatePreferenceScope(input = {}) {
    const id = clean(input.id || input.preferenceId, 64);
    if (!id || !SAFE_ID_RE.test(id)) {
      return { ok: false, reason: "invalid_id", error: "请提供有效的偏好 id" };
    }
    const filePath = join(prefDir, `${id}.json`);
    const cur = readJsonSafe(filePath);
    if (!cur || cur.active === false) {
      return { ok: false, reason: "not_found", error: `未找到有效的长期偏好：${id}` };
    }
    const appliesTo = normalizeAppliesTo(input.appliesTo);
    const nextTitle = clean(input.title, 140);
    cur.appliesTo = appliesTo;
    if (nextTitle) cur.title = nextTitle;
    cur.updatedAt = new Date().toISOString();
    atomicWriteJson(filePath, cur);
    ensureGitRepo(cortexDir);
    const git = tryGitAutoCommit(cortexDir, `preference(scope): ${id}`, [`preferences/${id}.json`]);
    return { ok: true, id, appliesTo, preference: cur, git };
  }

  function revokePreference(input = {}) {
    const id = clean(input.id || input.preferenceId, 64);
    if (!id || !SAFE_ID_RE.test(id)) return { ok: false, reason: "invalid_id", error: "请提供有效的偏好 id" };
    const filePath = join(prefDir, `${id}.json`);
    const cur = readJsonSafe(filePath);
    if (!cur) return { ok: false, reason: "not_found", error: `未找到长期偏好：${id}` };
    if (input.hardDelete === true) {
      rmSync(filePath, { force: true });
      return { ok: true, id, deleted: true };
    }
    cur.active = false;
    cur.revokedAt = new Date().toISOString();
    cur.updatedAt = cur.revokedAt;
    atomicWriteJson(filePath, cur);
    ensureGitRepo(cortexDir);
    tryGitAutoCommit(cortexDir, `preference(revoke): ${id}`, [`preferences/${id}.json`]);
    return { ok: true, id, active: false, preference: cur };
  }

  function saveEphemeralFacts(input = {}) {
    const rawTaskId = clean(input.taskId || input.id, 64);
    const taskId = rawTaskId && SAFE_ID_RE.test(rawTaskId)
      ? rawTaskId
      : `ephem-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const nowIso = new Date().toISOString();
    const record = {
      schemaVersion: 1,
      scope: "ephemeral_single_run",
      taskId,
      project: clean(input.project, 120),
      ...(clean(input.date, 80) ? { date: clean(input.date, 80) } : {}),
      ...(clean(input.location, 160) ? { location: clean(input.location, 160) } : {}),
      ...(Array.isArray(input.attendees) ? { attendees: cleanList(input.attendees, 64, 120) } : {}),
      ...(clean(input.oneTimeAllowance, 200) ? { oneTimeAllowance: clean(input.oneTimeAllowance, 200) } : {}),
      ...(clean(input.oneTimeReviewConclusion, 320) ? { oneTimeReviewConclusion: clean(input.oneTimeReviewConclusion, 320) } : {}),
      ...(input.facts && typeof input.facts === "object" && !Array.isArray(input.facts) ? { facts: input.facts } : {}),
      recordedAt: nowIso,
    };
    mkdirSync(ephemeralDir, { recursive: true });
    atomicWriteJson(join(ephemeralDir, `${taskId}.json`), record);
    return {
      ok: true,
      taskId,
      scope: "ephemeral_single_run",
      isolatedInTape: true,
      filePath: `tape/ephemeral/${taskId}.json`,
      record,
    };
  }

  function recallRecipe(input = {}) {
    const project = clean(input.project || input.domain, 120);
    const category = clean(input.category, 32).toLowerCase();
    const query = clean(input.query, 200);
    const includeInactive = input.includeInactive === true;

    const all = listAllRaw();
    const scoredInherited = [];
    const excludedByException = [];

    for (const pref of all) {
      if (pref.paused === true || (!includeInactive && pref.active === false)) continue;
      if (category && pref.category !== category && pref.category !== "general") continue;
      if (project && matchesScope(pref.exceptions, project)) {
        excludedByException.push({ id: pref.id, title: pref.title, reason: `明确排除项目「${project}」` });
        continue;
      }

      const globalPref = isGlobalScope(pref.appliesTo);
      const queryScore = scorePreferenceQueryMatch(pref, query);

      if (globalPref) {
        // Global preferences are always inherited by default regardless of natural-language query wording
        scoredInherited.push({ pref, score: 100 + queryScore });
        continue;
      }

      const projectHit = Boolean(project && matchesScope(pref.appliesTo, project));
      if (project) {
        if (projectHit) {
          scoredInherited.push({ pref, score: 200 + queryScore });
        }
      } else if (!query || queryScore > 0) {
        scoredInherited.push({ pref, score: 50 + queryScore });
      }
    }

    scoredInherited.sort(
      (a, b) => b.score - a.score || String(b.pref.updatedAt || "").localeCompare(String(a.pref.updatedAt || "")),
    );
    const inherited = scoredInherited.map((x) => x.pref);
    const { ephemeralCount, mustReverifyFields } = extractDynamicReverifyFields(ephemeralDir, project);

    return {
      ok: true,
      project: project || "*",
      inheritedCount: inherited.length,
      inheritedPreferences: inherited,
      excludedByException,
      ephemeralIsolatedCount: ephemeralCount,
      ephemeralInherited: [],
      mustReverifyFields,
      summary: inherited.length > 0
        ? `已召回 ${inherited.length} 条可沿用长期偏好（已物理隔离 ${ephemeralCount} 份历史单次任务事实，绝不带入旧任务的一次性参数或临时结论）。`
        : "当前项目暂无匹配的可沿用长期偏好。",
    };
  }

  return {
    savePreference,
    updatePreferenceScope,
    revokePreference,
    setPreferencePaused,
    listPreferences: (opts = {}) => {
      const all = listAllRaw();
      const filtered = opts.includeInactive === true ? all : all.filter((p) => p.active !== false && (opts.includePaused === true || p.paused !== true));
      return { ok: true, count: filtered.length, preferences: filtered };
    },
    saveEphemeralFacts,
    recallRecipe,
  };
}
