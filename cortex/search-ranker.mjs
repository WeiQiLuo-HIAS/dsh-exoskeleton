/**
 * Compact SERP clue-card formatting, dual-bucket RRF ranking, staleness/MemRL weighting,
 * and bounded line-range reader (`cortex/search-ranker.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolveWithin } from "./fs-utils.mjs";
import { hasExcludedPathSegment, isSecretFilename, loadSources, parseExternalPath } from "./sources.mjs";

const ABSTAIN_MIN_SCORE = 0.002;

function extractDistinctQueryGroups(queryList, allTerms) {
  const groups = [];
  const seen = new Set();
  for (const raw of Array.isArray(queryList) ? queryList : []) {
    const parts = String(raw || "")
      .toLowerCase()
      .split(/[\s,，、;；/|+？?！!：:（）()【】\[\]「」『』《》]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 2);
    for (const p of parts) {
      if (!seen.has(p)) {
        seen.add(p);
        groups.push(p);
      }
    }
  }
  if (groups.length >= 2) return groups;
  const fallback = [];
  const fSeen = new Set();
  for (const t of Array.isArray(allTerms) ? allTerms : []) {
    const s = String(t || "").toLowerCase().trim();
    if (s.length >= 2 && !fSeen.has(s)) {
      fSeen.add(s);
      fallback.push(s);
    }
  }
  return fallback.length >= 2 ? fallback.slice(0, 12) : groups;
}

function computeQueryCoverageFactor(chunk, queryGroups, sourceLabel = "") {
  if (!Array.isArray(queryGroups) || queryGroups.length < 2) return 1.0;
  const bodyHay = `${chunk.heading_path || ""}\n${chunk.text || ""}`.toLowerCase();
  const metaHay = `${chunk.path || ""} ${sourceLabel || ""}`.toLowerCase();
  let matchedUnits = 0;
  let bodyMatchedCount = 0;
  for (const g of queryGroups) {
    if (bodyHay.includes(g)) {
      matchedUnits += 1.0;
      bodyMatchedCount += 1;
      continue;
    }
    if (g.length >= 4 && /[\u4e00-\u9fff]/.test(g)) {
      let subTotal = 0;
      let subHits = 0;
      for (let i = 0; i <= g.length - 2; i += 2) {
        const sub = g.slice(i, i + 2);
        if (sub.length === 2) {
          subTotal += 1;
          if (bodyHay.includes(sub)) subHits += 1;
        }
      }
      if (subTotal > 0 && subHits / subTotal >= 0.5) {
        matchedUnits += 0.65 * (subHits / subTotal);
        bodyMatchedCount += 0.65;
        continue;
      }
    }
    if (metaHay.includes(g)) {
      matchedUnits += 0.22;
    }
  }
  const ratio = Math.min(1, matchedUnits / queryGroups.length);
  const bodyRatio = Math.min(1, bodyMatchedCount / queryGroups.length);
  return 0.55 + 0.75 * Math.pow(ratio, 1.25) + 0.45 * Math.pow(bodyRatio, 1.35);
}

/** Build a 2-3 line compact snippet centered around the best-matching query terms. */
export function buildCompactSnippet(text, terms, maxChars = 240) {
  const clean = String(text || "").replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  const lines = clean.split("\n").map((l) => l.trim()).filter(Boolean);
  let bestIdx = 0;
  if (terms.length > 0 && lines.length > 1) {
    let bestHits = -1;
    for (let i = 0; i < lines.length; i += 1) {
      const low = lines[i].toLowerCase();
      let hits = 0;
      for (const t of terms) {
        if (t && low.includes(t)) hits += 1;
      }
      if (hits > bestHits) {
        bestHits = hits;
        bestIdx = i;
      }
    }
  }
  const picked = lines.slice(bestIdx, bestIdx + 3).join("\n");
  return picked.length <= maxChars ? picked : `${picked.slice(0, maxChars - 1)}…`;
}

/**
 * Apply physically separated bucket scoring, `envFingerprint` hard staleness demotion,
 * MemRL EMA utility weighting, and honest low-score abstention.
 */
export function rankAndFormatCandidates({
  candidates,
  utilityMap,
  allTerms,
  queryList,
  activeEnvFp,
  includeArchive,
  topK,
  elapsedMs,
  sourceLabelMap,
}) {
  const cortexCards = [];
  const tapeCards = [];
  const archiveCards = [];

  const queryGroups = extractDistinctQueryGroups(queryList, allTerms);

  for (const c of candidates.values()) {
    const ch = c.chunk;
    const utilityQ = utilityMap.get(ch.chunk_id) ?? utilityMap.get(ch.path) ?? 0.5;
    const hasDocEnv = Boolean(ch.env_fingerprint);
    const envStale = Boolean(activeEnvFp && hasDocEnv && ch.env_fingerprint !== activeEnvFp);
    const normPath = String(ch.path || "").replace(/\\/g, "/");
    const extParsed = parseExternalPath(normPath);
    const isArchivedOrStale = Boolean(
      ch.bucket === "archive"
      || ch.status === "archived"
      || ch.status === "stale"
      || normPath.startsWith("cortex/archive/")
      || normPath.startsWith("archive/"),
    );
    const stale = envStale || isArchivedOrStale;
    const staleReason = envStale
      ? `envFingerprint mismatch (doc=${ch.env_fingerprint}, current=${activeEnvFp})`
      : (isArchivedOrStale ? "archived" : "");
    const bucketWeight = ch.bucket === "cortex"
      ? (ch.path.startsWith("cortex/canon/") ? 1.48 : (extParsed ? 1.28 : 1.35))
      : ch.bucket === "archive"
        ? 0.48
        : 0.72;
    const utilityFactor = 0.7 + 0.6 * utilityQ;
    const staleFactor = envStale ? 0.22 : 1.0;
    const untrustedFactor = ch.untrusted ? 0.8 : 1.0;

    let extFields = null;
    if (extParsed) {
      const mapped = sourceLabelMap instanceof Map
        ? sourceLabelMap.get(extParsed.sourceId)
        : (sourceLabelMap && typeof sourceLabelMap === "object" ? sourceLabelMap[extParsed.sourceId] : null);
      const sourceLabel = typeof mapped === "string"
        ? mapped
        : (mapped && typeof mapped.label === "string" ? mapped.label : extParsed.sourceId);
      extFields = {
        external: true,
        readOnly: true,
        sourceId: extParsed.sourceId,
        sourceLabel,
      };
    }

    const coverageFactor = computeQueryCoverageFactor(ch, queryGroups, extFields?.sourceLabel || "");
    const finalScore = c.rrf * bucketWeight * utilityFactor * staleFactor * untrustedFactor * coverageFactor;

    const card = {
      locator: ch.chunk_id,
      path: ch.path,
      headingPath: ch.heading_path,
      lineStart: ch.line_start,
      lineEnd: ch.line_end,
      bucket: ch.bucket,
      status: ch.status,
      domain: ch.domain,
      stale,
      ...(staleReason ? { staleReason } : {}),
      ...(hasDocEnv ? { envFingerprint: ch.env_fingerprint } : {}),
      ...(extFields || {}),
      utilityQ: Number(utilityQ.toFixed(4)),
      snippet: buildCompactSnippet(ch.text, allTerms),
      score: Number(finalScore.toFixed(5)),
      via: [...c.via],
    };

    if (ch.bucket === "archive") archiveCards.push(card);
    else if (ch.bucket === "tape") tapeCards.push(card);
    else cortexCards.push(card);
  }

  cortexCards.sort((a, b) => b.score - a.score);
  tapeCards.sort((a, b) => b.score - a.score);
  archiveCards.sort((a, b) => b.score - a.score);

  const merged = [...cortexCards, ...tapeCards, ...archiveCards].sort((a, b) => b.score - a.score);
  const topHits = merged.slice(0, topK);

  const bucketCounts = {
    cortex: cortexCards.length,
    tape: tapeCards.length,
    archive: includeArchive ? archiveCards.length : 0,
  };

  if (topHits.length === 0 || topHits[0].score < ABSTAIN_MIN_SCORE) {
    return {
      ok: true,
      abstained: true,
      reason: "no_reliable_match",
      query: queryList[0],
      queries: queryList,
      count: 0,
      hits: [],
      bucketCounts: { cortex: 0, tape: 0, archive: 0 },
      elapsedMs,
    };
  }

  return {
    ok: true,
    abstained: false,
    query: queryList[0],
    queries: queryList,
    count: topHits.length,
    hits: topHits,
    bucketCounts,
    elapsedMs,
  };
}

/** Bounded line-range file reader preventing context window flooding. */
export function readBoundedRange(homeDir, { path: rawPath, lineStart = 1, lineEnd, maxChars = 8000 } = {}) {
  const input = typeof rawPath === "string" ? rawPath.trim() : "";
  if (!input) throw new Error("path is required");

  let filePart = input;
  let parsedStart = Number(lineStart) || 1;
  let parsedEnd = lineEnd !== undefined ? Number(lineEnd) : undefined;
  const locMatch = input.match(/^(.+)#L(\d+)(?:-(\d+))?$/);
  if (locMatch) {
    filePart = locMatch[1];
    if (lineStart === 1) parsedStart = Number(locMatch[2]);
    if (parsedEnd === undefined && locMatch[3]) parsedEnd = Number(locMatch[3]);
  }

  const norm = filePart.replace(/\\/g, "/").replace(/^\/+/, "");
  if (norm.startsWith("external/")) {
    const ext = parseExternalPath(norm);
    if (!ext) {
      throw new Error(`Invalid external source path: ${norm}`);
    }
    const sources = loadSources(homeDir);
    const source = sources.find((s) => s.id === ext.sourceId && s.enabled !== false);
    if (!source) {
      throw new Error("External source not found or disabled");
    }
    if (hasExcludedPathSegment(ext.subRel) || isSecretFilename(ext.subRel) || !/\.(md|markdown)$/i.test(ext.subRel)) {
      throw new Error(`External file is not readable under read-only policy: ${ext.virtualPath}`);
    }
    const { absPath } = resolveWithin(source.path, ext.subRel);
    if (!existsSync(absPath)) {
      throw new Error(`File not found: ${ext.virtualPath}`);
    }
    const lines = readFileSync(absPath, "utf8").replace(/\r\n/g, "\n").split("\n");
    const totalLines = lines.length;
    const start = Math.max(1, Math.min(totalLines, Math.floor(parsedStart)));
    const end = Math.max(start, Math.min(totalLines, parsedEnd ? Math.floor(parsedEnd) : start + 119));
    const capChars = Math.max(200, Math.min(32000, Number(maxChars) || 8000));

    let body = lines.slice(start - 1, end).join("\n");
    let truncated = end < totalLines;
    if (body.length > capChars) {
      body = `${body.slice(0, capChars)}\n…（已按 maxChars=${capChars} 截断）`;
      truncated = true;
    }

    return {
      ok: true,
      path: ext.virtualPath,
      external: true,
      readOnly: true,
      sourceId: source.id,
      sourceLabel: source.label,
      sourceKind: source.kind,
      originPath: absPath,
      totalLines,
      lineStart: start,
      lineEnd: end,
      truncated,
      content: body,
    };
  }

  const targetRel = norm.startsWith("cortex/") || norm.startsWith("tape/") ? norm : `cortex/${norm}`;
  const { absPath, relPath } = resolveWithin(homeDir, targetRel);
  if (!existsSync(absPath)) {
    throw new Error(`File not found: ${relPath}`);
  }

  const lines = readFileSync(absPath, "utf8").replace(/\r\n/g, "\n").split("\n");
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(parsedStart)));
  const end = Math.max(start, Math.min(totalLines, parsedEnd ? Math.floor(parsedEnd) : start + 119));
  const capChars = Math.max(200, Math.min(32000, Number(maxChars) || 8000));

  let body = lines.slice(start - 1, end).join("\n");
  let truncated = end < totalLines;
  if (body.length > capChars) {
    body = `${body.slice(0, capChars)}\n…（已按 maxChars=${capChars} 截断）`;
    truncated = true;
  }

  return {
    ok: true,
    path: relPath,
    totalLines,
    lineStart: start,
    lineEnd: end,
    truncated,
    content: body,
  };
}
