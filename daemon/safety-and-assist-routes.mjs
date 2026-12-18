/**
 * Global Emergency Stop, Hard Budget Circuit-Breaker, Dynamic Concurrency Cap,
 * and Fuzzy Smart-Search Query Expansion (`daemon/safety-and-assist-routes.mjs`).
 *
 * Open-ecosystem neutral: zero hardcoded vendors/models/pricing/fixed ports.
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { cpus, freemem, totalmem } from "node:os";
import { join } from "node:path";
import { atomicWriteJson } from "../cortex/fs-utils.mjs";
import { extractQueryTerms } from "../cortex/tokenizer.mjs";

const DEFAULT_FAST_MODEL_TIMEOUT_MS = 5000;
const MIN_CONCURRENCY = 1;
const MAX_CONCURRENCY = 8;

const CONCEPT_SYNONYMS = [
  ["手机", "移动", "壳脑", "shellmind", "mobile", "companion", "配对", "无线"],
  ["记忆", "资料库", "经验", "认知", "memory", "cortex", "vault", "知识"],
  ["同步", "备份", "换机", "迁移", "恢复", "sync", "backup", "restore", "git"],
  ["预览", "画板", "成品", "截图", "preview", "render", "验收"],
  ["撤销", "回退", "后悔药", "快照", "undo", "revert", "rollback", "stash"],
  ["急停", "暂停", "熔断", "刹车", "预算", "stop", "halt", "budget", "safety"],
  ["蜂群", "并发", "多代理", "分片", "合并", "swarm", "worktree", "lease", "merge"],
  ["作战室", "协作", "群聊", "路由", "席位", "war-room", "thread", "seat", "sleep"],
  ["检索", "搜索", "查找", "模糊", "扩词", "search", "probe", "query", "tree"],
  ["盲审", "偏误", "纯净", "基线", "白名单", "blind", "canon", "shield"],
  ["加密", "远程", "隧道", "外网", "e2ee", "tunnel", "tailscale", "remote"],
  ["端口", "冲突", "占用", "回环", "port", "loopback", "socket", "health"],
];

const cleanNonNegInt = (v, fallback = 0) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback);

function readJsonSafe(filePath, fallback) {
  if (!existsSync(filePath)) return fallback;
  try {
    const p = JSON.parse(readFileSync(filePath, "utf8"));
    return p && typeof p === "object" ? p : fallback;
  } catch { return fallback; }
}

export function computeResourceConcurrencyCap(metrics = null, blocked = false) {
  const cpuCount = Math.max(1, Number(metrics?.cpuCount) || cpus().length || 2);
  const totalBytes = Math.max(1, Number(metrics?.totalMemBytes) || totalmem());
  const rawFree = metrics?.freeMemBytes;
  const freeBytes = Math.max(0, typeof rawFree === "number" && Number.isFinite(rawFree) ? rawFree : freemem());
  const totalMemMb = Math.round(totalBytes / 1048576);
  const freeMemMb = Math.round(freeBytes / 1048576);
  const freeRatio = Number((freeBytes / totalBytes).toFixed(3));
  let recommended = Math.max(4, Math.min(MAX_CONCURRENCY, Math.floor(cpuCount / 2) || 4));
  let level = "healthy";
  if (freeRatio < 0.15 || freeMemMb < 1536) { recommended = Math.min(recommended, 2); level = "critical"; }
  else if (freeRatio < 0.25 || freeMemMb < 3072) { recommended = Math.min(recommended, 4); level = "tight"; }
  recommended = blocked ? 0 : Math.max(MIN_CONCURRENCY, Math.min(MAX_CONCURRENCY, recommended));
  return { cpuCount, freeMemMb, totalMemMb, freeRatio, level, recommended, min: MIN_CONCURRENCY, max: MAX_CONCURRENCY };
}

/** Deterministic bilingual synonym + PageIndex tree fallback query expansion (3–5 terms). */
export function expandQueryLocally(query, cortex) {
  const raw = String(query || "").trim();
  if (!raw) return [];
  const low = raw.toLowerCase();
  const baseTerms = extractQueryTerms(raw).map((t) => t.toLowerCase());
  const expanded = new Set();

  for (const group of CONCEPT_SYNONYMS) {
    if (!group.some((w) => low.includes(w) || baseTerms.includes(w))) continue;
    for (const w of group) if (!low.includes(w) && expanded.size < 5) expanded.add(w);
  }
  if (cortex && typeof cortex.getTree === "function") {
    try {
      const tree = cortex.getTree({ query: raw, includeArchive: false, includeTape: false, topK: 6 });
      for (const n of [...(tree?.matches || []), ...(tree?.cortex || [])]) {
        if (expanded.size >= 5) break;
        const cand = String(n?.title || n?.headingPath || n?.domain || "").trim();
        if (cand && cand.length >= 2 && cand.length <= 28 && cand.toLowerCase() !== low) expanded.add(cand);
      }
    } catch { /* ignore */ }
  }
  for (const t of baseTerms) if (expanded.size < 5 && t.length >= 2 && t !== low) expanded.add(t);
  return [...expanded].slice(0, 5);
}

function resolveChatCompletionsUrl(apiBase) {
  const clean = String(apiBase || "").trim().replace(/\/+$/, "");
  if (!clean) return "";
  let parsed;
  try { parsed = new URL(clean); } catch { return ""; }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
  if (/\/chat\/completions$/i.test(parsed.pathname)) return clean;
  return /\/v1$/i.test(parsed.pathname) ? `${clean}/chat/completions` : `${clean}/v1/chat/completions`;
}

function parseKeywordsFromModelText(text, originalQuery) {
  const raw = String(text || "").trim();
  if (!raw) return [];
  let items = [];
  const arrMatch = raw.match(/\[[\s\S]*\]/);
  if (arrMatch) {
    try {
      const parsed = JSON.parse(arrMatch[0]);
      if (Array.isArray(parsed)) items = parsed.map((x) => String(x || "").trim());
    } catch { /* fallback split */ }
  }
  if (items.length === 0) items = raw.split(/[\n,，、;；]+/).map((s) => s.replace(/^[-*\d.)\s"'`]+|["'`\s]+$/g, "").trim());
  const origLow = String(originalQuery || "").trim().toLowerCase();
  return [...new Set(items.filter((s) => s.length >= 2 && s.length <= 40 && s.toLowerCase() !== origLow))].slice(0, 5);
}

async function expandWithOpenAiCompatible(query, cfg, fetchImpl) {
  const url = resolveChatCompletionsUrl(cfg?.apiBase);
  const model = typeof cfg?.model === "string" ? cfg.model.trim() : "";
  if (!url || !model) return { ok: false, reason: "not_configured", keywords: [] };
  const timeoutMs = Math.max(500, Math.min(8000, Math.floor(Number(cfg?.timeoutMs) || DEFAULT_FAST_MODEL_TIMEOUT_MS)));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  timer.unref?.();
  try {
    const headers = { "content-type": "application/json", ...(cfg.apiKey?.trim() ? { authorization: `Bearer ${cfg.apiKey.trim()}` } : {}) };
    const res = await fetchImpl(url, {
      method: "POST", headers, signal: ctrl.signal,
      body: JSON.stringify({
        model, temperature: 0.2, max_tokens: 120,
        messages: [
          { role: "system", content: "你是本地记忆检索扩词助手。仅输出 JSON 字符串数组，包含 3 到 5 个中英文同义或上位检索词，不要输出其他解释。" },
          { role: "user", content: `原始搜索词：${query}` },
        ],
      }),
    });
    if (!res?.ok) return { ok: false, reason: `http_${res?.status || 0}`, keywords: [] };
    const data = await res.json();
    const keywords = parseKeywordsFromModelText(data?.choices?.[0]?.message?.content ?? data?.output_text ?? "", query);
    return keywords.length > 0 ? { ok: true, keywords } : { ok: false, reason: "empty_expansion", keywords: [] };
  } catch (err) {
    const isAbort = err && typeof err === "object" && (err.name === "AbortError" || /abort/i.test(String(err.message || "")));
    return { ok: false, reason: isAbort ? "timeout_5s" : (err instanceof Error ? err.message : String(err)), keywords: [] };
  } finally { clearTimeout(timer); }
}

export function mountSafetyAndAssistRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountSafetyAndAssistRoutes requires WebServer.register()");
  const exoHome = String(opts.exoHome || "");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const getVitalsSnapshot = typeof opts.getVitalsSnapshot === "function" ? opts.getVitalsSnapshot : () => null;
  const cortex = opts.cortex || null;
  const fetchImpl = typeof opts.fetchFn === "function" ? opts.fetchFn : globalThis.fetch;
  const systemMetricsFn = typeof opts.systemMetricsFn === "function" ? opts.systemMetricsFn : null;
  const { readJsonBody, sendJson } = opts;

  const configPath = exoHome ? join(exoHome, "safety-config.json") : "";
  const statePath = exoHome ? join(exoHome, "safety-state.json") : "";
  const abortHooks = new Map();
  const savedCfg = configPath ? readJsonSafe(configPath, {}) : {};

  let budget = { maxSessionTokens: cleanNonNegInt(savedCfg?.budget?.maxSessionTokens, 0), maxDailyTokens: cleanNonNegInt(savedCfg?.budget?.maxDailyTokens, 0), maxRounds: cleanNonNegInt(savedCfg?.budget?.maxRounds, 0) };
  let smartSearchCfg = {
    apiBase: typeof savedCfg?.smartSearch?.apiBase === "string" ? savedCfg.smartSearch.apiBase.trim() : "",
    apiKey: typeof savedCfg?.smartSearch?.apiKey === "string" ? savedCfg.smartSearch.apiKey.trim() : "",
    model: typeof savedCfg?.smartSearch?.model === "string" ? savedCfg.smartSearch.model.trim() : "",
    timeoutMs: Math.max(500, Math.min(8000, cleanNonNegInt(savedCfg?.smartSearch?.timeoutMs, DEFAULT_FAST_MODEL_TIMEOUT_MS))),
  };

  let halted = false, stoppedAt = "", stopReason = "", stoppedBy = "", sessionBaselineTokens = 0, sessionBaselineRounds = 0;

  const persist = (path, payload) => {
    if (!path) return;
    mkdirSync(exoHome, { recursive: true });
    atomicWriteJson(path, { ...payload, updatedAt: new Date().toISOString() });
  };
  const persistConfig = () => persist(configPath, { version: 1, budget, smartSearch: smartSearchCfg });
  const persistState = () => persist(statePath, { halted, stoppedAt, stopReason, stoppedBy });

  function readUsageAndEvaluateBudget() {
    const vitals = getVitalsSnapshot() || {};
    const tok = vitals.tokenStats || {};
    const hb = vitals.heartbeat || {};
    const rawSession = cleanNonNegInt(tok.sessionTotalTokens, 0);
    const dailyTokens = cleanNonNegInt(tok.todayTotalTokens, rawSession);
    const rawRounds = Math.max(cleanNonNegInt(tok.callCount, 0), cleanNonNegInt(hb.stepCount, 0));
    const sessionTokens = Math.max(0, rawSession - sessionBaselineTokens);
    const rounds = Math.max(0, rawRounds - sessionBaselineRounds);

    let budgetTripped = false;
    let budgetReason = "";
    if (budget.maxSessionTokens > 0 && sessionTokens >= budget.maxSessionTokens) {
      budgetTripped = true;
      budgetReason = `本会话消耗已达上限（${sessionTokens} / ${budget.maxSessionTokens} tokens），已自动进入预算保护`;
    } else if (budget.maxDailyTokens > 0 && dailyTokens >= budget.maxDailyTokens) {
      budgetTripped = true;
      budgetReason = `今日累计消耗已达上限（${dailyTokens} / ${budget.maxDailyTokens} tokens），已自动进入预算保护`;
    } else if (budget.maxRounds > 0 && rounds >= budget.maxRounds) {
      budgetTripped = true;
      budgetReason = `执行轮次已达上限（${rounds} / ${budget.maxRounds} 轮），已自动进入预算保护`;
    }
    return { vitalsUsage: { sessionTokens, dailyTokens, rounds, available: Boolean(tok.available || rawRounds > 0) }, budgetTripped, budgetReason };
  }

  function getStatus() {
    const ev = readUsageAndEvaluateBudget();
    const blocked = halted || ev.budgetTripped;
    const blockReason = halted ? (stopReason || "已触发全局急停，暂停一切非只读派发") : ev.budgetReason;
    return {
      ok: true, halted, stoppedAt, stopReason, stoppedBy,
      budget: { ...budget }, budgetTripped: ev.budgetTripped, budgetReason: ev.budgetReason,
      executionAllowed: !blocked, blockReason, vitalsUsage: ev.vitalsUsage,
      concurrency: computeResourceConcurrencyCap(systemMetricsFn ? systemMetricsFn() : null, blocked),
      smartSearch: { configured: Boolean(smartSearchCfg.apiBase && smartSearchCfg.model), apiBase: smartSearchCfg.apiBase, model: smartSearchCfg.model, hasApiKey: Boolean(smartSearchCfg.apiKey), timeoutMs: smartSearchCfg.timeoutMs },
      abortHooks: [...abortHooks.keys()],
    };
  }

  function checkExecutionAllowed({ readOnly = false } = {}) {
    if (readOnly) return { allowed: true, reason: "", message: "" };
    const st = getStatus();
    if (st.halted) return { allowed: false, reason: "emergency_stop", message: st.blockReason || "已触发全局急停，已阻断非只读操作，请点击恢复后再继续。" };
    if (st.budgetTripped) return { allowed: false, reason: "budget_exceeded", message: st.budgetReason };
    return { allowed: true, reason: "", message: "" };
  }

  async function triggerStop({ reason = "用户触发全局急停", actor = "human" } = {}) {
    const t0 = performance.now();
    halted = true;
    stoppedAt = new Date().toISOString();
    stopReason = String(reason || "用户触发全局急停").trim().slice(0, 200);
    stoppedBy = String(actor || "human").trim().slice(0, 64);
    persistState();
    const hookResults = [];
    for (const [name, fn] of abortHooks.entries()) {
      try { hookResults.push({ name, ok: true, result: (await Promise.resolve(fn({ reason: stopReason, actor: stoppedBy, at: stoppedAt }))) ?? null }); }
      catch (err) { hookResults.push({ name, ok: false, error: err instanceof Error ? err.message : String(err) }); }
    }
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    emitEvent("safety.emergency_stop", { halted: true, reason: stopReason, actor: stoppedBy, at: stoppedAt, elapsedMs, hooks: hookResults });
    return { ...getStatus(), elapsedMs, hookResults };
  }

  function triggerResume({ actor = "human", resetSessionBudget = false } = {}) {
    halted = false; stopReason = ""; stoppedBy = "";
    if (resetSessionBudget) {
      const vitals = getVitalsSnapshot() || {};
      sessionBaselineTokens = cleanNonNegInt(vitals?.tokenStats?.sessionTotalTokens, 0);
      sessionBaselineRounds = Math.max(cleanNonNegInt(vitals?.tokenStats?.callCount, 0), cleanNonNegInt(vitals?.heartbeat?.stepCount, 0));
    }
    persistState();
    const at = new Date().toISOString();
    emitEvent("safety.resumed", { halted: false, actor, resetSessionBudget, at });
    return { ...getStatus(), resumedAt: at };
  }

  function registerAbortHook(name, fn) {
    const key = String(name || "").trim();
    if (!key || typeof fn !== "function") return () => {};
    abortHooks.set(key, fn);
    return () => { abortHooks.delete(key); };
  }

  function registerRoute(path, methods, handler) {
    const allowed = new Set(methods);
    return webServer.register({
      kind: "exact", path, auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        const method = String(req.method || "GET").toUpperCase();
        if (!allowed.has(method)) { res.setHeader?.("allow", [...allowed].join(", ")); sendJson(res, 405, { ok: false, error: `Method ${method} not allowed` }); return; }
        try { await handler(req, res, method); }
        catch (err) { sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) }); }
      },
    });
  }

  const disposers = [
    registerRoute("/api/exoskeleton/safety/status", ["GET"], (_req, res) => sendJson(res, 200, getStatus())),
    registerRoute("/api/exoskeleton/safety/stop", ["POST"], async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, await triggerStop({ reason: b.reason, actor: b.actor })); }),
    registerRoute("/api/exoskeleton/safety/resume", ["POST"], async (req, res) => { const b = await readJsonBody(req); sendJson(res, 200, triggerResume({ actor: b.actor, resetSessionBudget: b.resetSessionBudget === true })); }),
    registerRoute("/api/exoskeleton/safety/budget", ["POST"], async (req, res) => {
      const b = await readJsonBody(req);
      if (b.maxSessionTokens !== undefined) budget.maxSessionTokens = cleanNonNegInt(b.maxSessionTokens, 0);
      if (b.maxDailyTokens !== undefined) budget.maxDailyTokens = cleanNonNegInt(b.maxDailyTokens, 0);
      if (b.maxRounds !== undefined) budget.maxRounds = cleanNonNegInt(b.maxRounds, 0);
      if (b.smartSearch && typeof b.smartSearch === "object") {
        const ss = b.smartSearch;
        if (typeof ss.apiBase === "string") smartSearchCfg.apiBase = ss.apiBase.trim();
        if (typeof ss.apiKey === "string") smartSearchCfg.apiKey = ss.apiKey.trim();
        if (typeof ss.model === "string") smartSearchCfg.model = ss.model.trim();
        if (ss.timeoutMs !== undefined) smartSearchCfg.timeoutMs = Math.max(500, Math.min(8000, cleanNonNegInt(ss.timeoutMs, DEFAULT_FAST_MODEL_TIMEOUT_MS)));
      }
      persistConfig();
      sendJson(res, 200, getStatus());
    }),
    registerRoute("/api/exoskeleton/memory/smart-search", ["POST"], async (req, res) => {
      if (!cortex) { sendJson(res, 503, { ok: false, error: "本地记忆引擎尚未就绪" }); return; }
      const b = await readJsonBody(req);
      const query = typeof b.query === "string" ? b.query.trim() : "";
      if (!query) { sendJson(res, 400, { ok: false, error: "请提供非空的检索关键词 query" }); return; }
      const baseOpts = {
        domain: b.domain, includeArchive: b.includeArchive === true, includeTape: b.includeTape !== false,
        topK: b.topK, envFingerprint: b.envFingerprint,
        ...(typeof b.blindReview === "boolean" ? { blindReview: b.blindReview } : {}),
        ...(Array.isArray(b.whitelist) ? { whitelist: b.whitelist } : {}),
      };
      const initial = cortex.search({ query, ...baseOpts });
      if (!(initial.abstained === true || (initial.count || 0) < 3) && b.forceExpand !== true) {
        sendJson(res, 200, { ...initial, mode: "direct", expandedKeywords: [], usedExpansion: false });
        return;
      }
      const cfg = b.fastModel?.apiBase && b.fastModel?.model ? b.fastModel : smartSearchCfg;
      let mode = "local_fallback";
      let fallbackReason = "fast_model_not_configured";
      let expandedKeywords = [];
      if (cfg.apiBase && cfg.model && typeof fetchImpl === "function") {
        const mRes = await expandWithOpenAiCompatible(query, cfg, fetchImpl);
        if (mRes.ok && mRes.keywords.length > 0) { mode = "fast_model"; fallbackReason = ""; expandedKeywords = mRes.keywords; }
        else fallbackReason = mRes.reason || "model_unavailable";
      }
      if (expandedKeywords.length === 0) expandedKeywords = expandQueryLocally(query, cortex);
      const rerun = expandedKeywords.length > 0 ? cortex.search({ query, queries: expandedKeywords, ...baseOpts }) : initial;
      sendJson(res, 200, {
        ...rerun, mode, usedExpansion: true, expandedKeywords, initialCount: initial.count || 0,
        ...(fallbackReason && mode === "local_fallback" ? { fallbackReason } : {}),
      });
    }),
  ];

  return {
    getStatus, stop: triggerStop, resume: triggerResume, isHalted: () => halted,
    checkExecutionAllowed, registerAbortHook,
    computeConcurrencyCap: () => computeResourceConcurrencyCap(systemMetricsFn ? systemMetricsFn() : null, halted || readUsageAndEvaluateBudget().budgetTripped),
    dispose() { while (disposers.length) { try { disposers.pop()?.(); } catch { /* ignore */ } } },
  };
}
