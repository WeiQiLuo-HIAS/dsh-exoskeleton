/**
 * Compact SERP clue-card formatting, dual-bucket RRF ranking, staleness/MemRL weighting,
 * and bounded line-range reader (`cortex/search-ranker.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import { resolveWithin } from "./fs-utils.mjs";

const ABSTAIN_MIN_SCORE = 0.002;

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
}) {
  const cortexCards = [];
  const tapeCards = [];
  const archiveCards = [];

  for (const c of candidates.values()) {
    const ch = c.chunk;
    const utilityQ = utilityMap.get(ch.chunk_id) ?? utilityMap.get(ch.path) ?? 0.5;
    const hasDocEnv = Boolean(ch.env_fingerprint);
    const envStale = Boolean(activeEnvFp && hasDocEnv && ch.env_fingerprint !== activeEnvFp);
    const normPath = String(ch.path || "").replace(/\\/g, "/");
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
      ? (ch.path.startsWith("cortex/canon/") ? 1.48 : 1.35)
      : ch.bucket === "archive"
        ? 0.48
        : 0.72;
    const utilityFactor = 0.7 + 0.6 * utilityQ;
    const staleFactor = envStale ? 0.22 : 1.0;
    const untrustedFactor = ch.untrusted ? 0.8 : 1.0;
    const finalScore = c.rrf * bucketWeight * utilityFactor * staleFactor * untrustedFactor;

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
