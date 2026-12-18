/**
 * Clean Blind-Review mode & isolated read-only memory history probe (`cortex/probe-and-blind.mjs`).
 *
 * - Blind-review shields `playbooks/`, `tape/`, compiled views, and pending proposals,
 *   retaining only `canon/` baseline rules plus explicit user-whitelisted files.
 * - `probeMemoryHistory(exoHome, opts)` runs strictly read-only bounded time-window + keyword +
 *   concept drilldown returning compact summary + exact `sourceRef` citations (zero writes).
 *
 * Pure Node ESM, zero external dependencies, strictly <= 300 LOC.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extractConcepts, parseFrontmatter } from "./chunker.mjs";
import { atomicWriteJson, listFilesRecursive, normalizeRelativePath } from "./fs-utils.mjs";
import { extractQueryTerms } from "./tokenizer.mjs";

const TAPE_FILE_RE = /^events-\d{4}-\d{2}\.jsonl$/;
const DEFAULT_MAX_HITS = 12;
const DEFAULT_MAX_CHARS = 3600;
const MAX_TAPE_LINES_SCAN = 4000;

const blindStatePath = (exoHome) => join(exoHome, "cache", "views", "blind-review.json");

function normalizeWhitelistPath(raw) {
  if (typeof raw !== "string" || !raw.trim()) return "";
  try {
    const clean = normalizeRelativePath(raw);
    return clean.startsWith("cortex/") ? clean : `cortex/${clean}`;
  } catch { return ""; }
}

export function normalizeWhitelist(rawList) {
  if (!Array.isArray(rawList)) return [];
  const set = new Set();
  for (const item of rawList) {
    const norm = normalizeWhitelistPath(item);
    if (norm) set.add(norm);
  }
  return [...set].sort();
}

export function getBlindReviewState(exoHome) {
  const filePath = blindStatePath(exoHome);
  if (!existsSync(filePath)) {
    return { ok: true, enabled: false, whitelist: [], reason: "", updatedAt: "", updatedBy: "" };
  }
  try {
    const raw = JSON.parse(readFileSync(filePath, "utf8"));
    return {
      ok: true,
      enabled: raw?.enabled === true,
      whitelist: normalizeWhitelist(raw?.whitelist),
      reason: typeof raw?.reason === "string" ? raw.reason : "",
      updatedAt: typeof raw?.updatedAt === "string" ? raw.updatedAt : "",
      updatedBy: typeof raw?.updatedBy === "string" ? raw.updatedBy : "",
    };
  } catch {
    return { ok: true, enabled: false, whitelist: [], reason: "", updatedAt: "", updatedBy: "" };
  }
}

export function setBlindReviewState(exoHome, patch = {}) {
  const prev = getBlindReviewState(exoHome);
  const next = {
    enabled: typeof patch.enabled === "boolean" ? patch.enabled : prev.enabled,
    whitelist: Array.isArray(patch.whitelist) ? normalizeWhitelist(patch.whitelist) : prev.whitelist,
    reason: typeof patch.reason === "string" ? patch.reason.trim().slice(0, 240) : prev.reason,
    updatedAt: new Date().toISOString(),
    updatedBy: typeof patch.actor === "string" && patch.actor.trim() ? patch.actor.trim().slice(0, 64) : "human",
  };
  mkdirSync(join(exoHome, "cache", "views"), { recursive: true });
  atomicWriteJson(blindStatePath(exoHome), next);
  return { ok: true, ...next };
}

/** Resolve effective blind-review policy (per-request `blindReview` overrides global state). */
export function resolveBlindPolicy(exoHome, opts = {}) {
  const globalState = getBlindReviewState(exoHome);
  const active = typeof opts.blindReview === "boolean" ? opts.blindReview : globalState.enabled;
  const reqWhitelist = Array.isArray(opts.whitelist)
    ? normalizeWhitelist(opts.whitelist)
    : (Array.isArray(opts.blindWhitelist) ? normalizeWhitelist(opts.blindWhitelist) : []);
  const whitelist = [...new Set([...globalState.whitelist, ...reqWhitelist])].sort();
  return { active, globalEnabled: globalState.enabled, whitelist, reason: globalState.reason };
}

/** Determine whether a document path is visible under active Clean Blind-Review mode. */
export function isAllowedInBlindReview(docPath, whitelist = []) {
  const norm = String(docPath || "").replace(/\\/g, "/").replace(/^\/+/, "");
  if (!norm) return false;
  if (norm.startsWith("tape/") || norm.startsWith("cortex/playbooks/") || norm.startsWith("playbooks/")) return false;
  if (norm.startsWith("cortex/archive/") || norm.startsWith("archive/")) return false;
  const full = norm.startsWith("cortex/") ? norm : `cortex/${norm}`;
  return full.startsWith("cortex/canon/") || whitelist.includes(full);
}

/** Apply Clean Blind-Review shielding to a standard search result object. */
export function filterSearchResultForBlindReview(result, policy) {
  if (!policy?.active || !result || typeof result !== "object") return result;
  const allow = (h) => isAllowedInBlindReview(h?.path || h?.locator || "", policy.whitelist);
  const rawHits = Array.isArray(result.hits) ? result.hits : [];
  const keptHits = rawHits.filter(allow);
  const keptCortex = (Array.isArray(result.buckets?.cortex) ? result.buckets.cortex : []).filter(allow);
  return {
    ...result,
    blindReview: true,
    blindWhitelist: policy.whitelist,
    shieldedCount: Math.max(0, rawHits.length - keptHits.length),
    abstained: keptHits.length === 0,
    ...(keptHits.length === 0 ? { reason: "blind_review_no_match" } : { reason: undefined }),
    count: keptHits.length,
    hits: keptHits,
    buckets: { cortex: keptCortex, tape: [], archive: [] },
  };
}

function parseBoundaryMs(raw, endOfDay = false) {
  if (!raw || typeof raw !== "string") return null;
  const clean = raw.trim();
  if (!clean) return null;
  const iso = /^\d{4}-\d{2}-\d{2}$/.test(clean) ? `${clean}${endOfDay ? "T23:59:59.999Z" : "T00:00:00.000Z"}` : clean;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

function scoreTextMatch(text, terms, rawQuery) {
  const low = String(text || "").toLowerCase();
  if (!low) return 0;
  let score = rawQuery && low.includes(rawQuery.toLowerCase()) ? 3.0 : 0;
  for (const t of terms) if (t && low.includes(t)) score += t.length >= 4 ? 1.4 : 0.9;
  return score;
}

const buildProbeSnippet = (text, maxLen = 200) => {
  const clean = String(text || "").replace(/\s+/g, " ").trim();
  return clean.length <= maxLen ? clean : `${clean.slice(0, maxLen - 1)}…`;
};

/**
 * Isolated strictly read-only history probe over `tape/events-*.jsonl` and `cortex/`.
 * Writes zero files and enforces bounded hit/character budgets to keep main context clean.
 */
export function probeMemoryHistory(exoHome, opts = {}) {
  const t0 = performance.now();
  const rawQuery = typeof opts.query === "string" ? opts.query.trim() : "";
  const extraQueries = Array.isArray(opts.queries) ? opts.queries.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim()) : [];
  const allQueries = [...new Set([rawQuery, ...extraQueries].filter(Boolean))];
  const sinceMs = parseBoundaryMs(opts.since, false);
  const untilMs = parseBoundaryMs(opts.until, true);
  const projectFilter = typeof opts.project === "string" && opts.project.trim() ? opts.project.trim().toLowerCase() : "";
  const domainFilter = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
  const maxHits = Math.max(1, Math.min(30, Math.floor(Number(opts.maxHits) || DEFAULT_MAX_HITS)));
  const maxChars = Math.max(400, Math.min(12000, Math.floor(Number(opts.maxChars) || DEFAULT_MAX_CHARS)));
  const policy = resolveBlindPolicy(exoHome, opts);

  const terms = [...new Set(allQueries.flatMap(extractQueryTerms).map((t) => t.toLowerCase()))];
  if (terms.length === 0 && sinceMs === null && untilMs === null && !projectFilter && !domainFilter) {
    return {
      ok: true, readOnly: true, blindReview: policy.active, query: "", count: 0,
      summary: "请提供检索词、项目或时间窗以执行历史只读钻取。",
      sourceRefs: [], relatedConcepts: [], hits: [], elapsedMs: Number((performance.now() - t0).toFixed(2)),
    };
  }

  const hits = [];
  const conceptFreq = new Map();
  const bumpConcepts = (text) => {
    for (const raw of extractConcepts(text)) {
      const c = typeof raw === "string"
        ? raw.trim()
        : String(raw?.label || raw?.key || "").trim();
      if (!c) continue;
      if (!terms.includes(c.toLowerCase())) conceptFreq.set(c, (conceptFreq.get(c) || 0) + 1);
    }
  };

  // 1. Read-only scan of cortex/ Markdown files
  const cortexDir = join(exoHome, "cortex");
  for (const file of listFilesRecursive(cortexDir, (rel) => rel.endsWith(".md") && rel !== "00_INDEX.md")) {
    const fullRel = `cortex/${file.relPath}`;
    if (policy.active && !isAllowedInBlindReview(fullRel, policy.whitelist)) continue;
    if (file.relPath.startsWith("archive/") && opts.includeArchive !== true) continue;
    let raw = "";
    try { raw = readFileSync(file.absPath, "utf8"); } catch { continue; }
    const meta = parseFrontmatter(raw).meta || {};
    const docDomain = String(meta.domain || file.relPath.split("/")[0] || "general").toLowerCase();
    if (domainFilter && docDomain !== domainFilter) continue;
    if (projectFilter && !fullRel.toLowerCase().includes(projectFilter) && !raw.toLowerCase().includes(projectFilter)) continue;
    const updatedMs = meta.updatedAt ? Date.parse(String(meta.updatedAt)) : file.mtimeMs;
    if (sinceMs !== null && Number.isFinite(updatedMs) && updatedMs < sinceMs) continue;
    if (untilMs !== null && Number.isFinite(updatedMs) && updatedMs > untilMs) continue;

    const lines = raw.replace(/\r\n/g, "\n").split("\n");
    let bestLine = 1;
    let bestScore = terms.length === 0 ? 0.5 : 0;
    for (let i = 0; i < lines.length; i += 1) {
      const s = scoreTextMatch(lines.slice(i, Math.min(lines.length, i + 4)).join("\n"), terms, rawQuery);
      if (s > bestScore) { bestScore = s; bestLine = i + 1; }
    }
    if (bestScore <= 0) continue;
    const lineEnd = Math.min(lines.length, bestLine + 3);
    const excerpt = lines.slice(bestLine - 1, lineEnd).join("\n");
    bumpConcepts(excerpt);
    hits.push({
      bucket: "cortex", domain: docDomain,
      recordedAt: Number.isFinite(updatedMs) ? new Date(updatedMs).toISOString() : "",
      sourceRef: `${fullRel}#L${bestLine}-${lineEnd}`,
      snippet: buildProbeSnippet(excerpt, 200),
      score: Number((bestScore * (fullRel.startsWith("cortex/canon/") ? 1.3 : 1.1)).toFixed(3)),
    });
  }

  // 2. Read-only scan of tape/events-*.jsonl (shielded during blind review)
  const tapeDir = join(exoHome, "tape");
  if (!policy.active && existsSync(tapeDir)) {
    const tapeFiles = readdirSync(tapeDir).filter((n) => TAPE_FILE_RE.test(n)).sort((a, b) => b.localeCompare(a));
    let scannedLines = 0;
    for (const fileName of tapeFiles) {
      if (scannedLines >= MAX_TAPE_LINES_SCAN) break;
      let raw = "";
      try { raw = readFileSync(join(tapeDir, fileName), "utf8"); } catch { continue; }
      const lines = raw.replace(/\r\n/g, "\n").split("\n");
      for (let i = 0; i < lines.length && scannedLines < MAX_TAPE_LINES_SCAN; i += 1) {
        const line = lines[i].trim();
        if (!line) continue;
        scannedLines += 1;
        let rec;
        try { rec = JSON.parse(line); } catch { continue; }
        if (rec.untrusted === true) continue;
        const recMs = rec.recordedAt ? Date.parse(String(rec.recordedAt)) : NaN;
        if (sinceMs !== null && Number.isFinite(recMs) && recMs < sinceMs) continue;
        if (untilMs !== null && Number.isFinite(recMs) && recMs > untilMs) continue;
        const recDomain = String(rec.domain || "general").toLowerCase();
        if (domainFilter && recDomain !== domainFilter) continue;
        const blob = `${rec.text || ""} ${rec.sessionId || ""} ${(Array.isArray(rec.files) ? rec.files.join(" ") : "")}`;
        if (projectFilter && !blob.toLowerCase().includes(projectFilter) && recDomain !== projectFilter) continue;
        const s = terms.length > 0 ? scoreTextMatch(blob, terms, rawQuery) : 0.6;
        if (s <= 0) continue;
        bumpConcepts(String(rec.text || ""));
        hits.push({
          bucket: "tape", domain: recDomain,
          recordedAt: typeof rec.recordedAt === "string" ? rec.recordedAt : "",
          sourceRef: `tape/${fileName}#L${i + 1}`,
          snippet: buildProbeSnippet(rec.text || "", 200),
          score: Number(s.toFixed(3)),
        });
      }
    }
  }

  hits.sort((a, b) => b.score - a.score || String(b.recordedAt || "").localeCompare(String(a.recordedAt || "")));
  const picked = [];
  let charBudget = 0;
  for (const h of hits) {
    if (picked.length >= maxHits) break;
    const cost = h.snippet.length + h.sourceRef.length + 24;
    if (picked.length > 0 && charBudget + cost > maxChars) break;
    picked.push(h);
    charBudget += cost;
  }

  const relatedConcepts = [...conceptFreq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([concept, count]) => ({ concept, count }));
  const sourceRefs = [...new Set(picked.map((h) => h.sourceRef))];
  let summary = picked.length > 0
    ? picked.map((h, idx) => `${idx + 1}. [${h.sourceRef}] ${h.snippet}`).join("\n")
    : "未在指定条件内找到匹配的历史记录。";
  if (summary.length > maxChars) summary = `${summary.slice(0, maxChars - 1)}…`;

  return {
    ok: true, readOnly: true, blindReview: policy.active, query: rawQuery,
    timeWindow: { since: opts.since || null, until: opts.until || null },
    project: opts.project || null, count: picked.length, totalMatched: hits.length,
    summary, sourceRefs, relatedConcepts, hits: picked, elapsedMs: Number((performance.now() - t0).toFixed(2)),
  };
}
