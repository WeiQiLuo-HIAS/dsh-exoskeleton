/**
 * Three-track vectorless local retrieval spine (`cortex/search-spine.mjs`).
 *
 * Track 1: Pre-tokenized SQLite FTS5 BM25 (physically split `cortex_fts` and `tape_fts`)
 * Track 2: PageIndex structural & temporal directory tree (`tree-index.mjs`)
 * Track 3: Zero-LLM Concept-Passage sparse PPR (`graph-ppr.mjs`)
 */
import { appendFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { loadSparseGraph, runSparsePpr } from "./graph-ppr.mjs";
import { createIndexDb } from "./index-db.mjs";
import { rankAndFormatCandidates, readBoundedRange } from "./search-ranker.mjs";
import { buildFtsQuery, extractQueryTerms } from "./tokenizer.mjs";
import { buildTreeIndex, loadTreeIndex, queryTreeIndex } from "./tree-index.mjs";

const RRF_K = 40;
const MEMRL_ALPHA = 0.25;

export function createSearchSpine({ homeDir, cortexDir, tapeDir, cacheDir }) {
  const cDir = cortexDir || join(homeDir, "cortex");
  const tDir = tapeDir || join(homeDir, "tape");
  const outDir = cacheDir || join(homeDir, "cache");

  const indexDb = createIndexDb({ homeDir, cortexDir: cDir, tapeDir: tDir, cacheDir: outDir });
  let cachedTree = null;
  let cachedGraph = null;
  let cachedVersion = -1;
  let lastSyncAt = 0;
  let dirty = true;

  function markDirty() {
    dirty = true;
  }

  function syncIndex(force = false) {
    const cacheMissing = !indexDb.isCachePresent() || !existsSync(join(outDir, "tree-index.json"));
    const now = Date.now();
    if (!force && !dirty && !cacheMissing && now - lastSyncAt < 350) {
      return { changed: false, version: indexDb.getVersion() };
    }
    const res = indexDb.syncAll();
    dirty = false;
    lastSyncAt = Date.now();
    if (res.changed || !cachedTree || !existsSync(join(outDir, "tree-index.json"))) {
      cachedTree = buildTreeIndex({ homeDir, cortexDir: cDir, tapeDir: tDir, cacheDir: outDir });
    }
    if (res.changed || !cachedGraph || cachedVersion !== res.version) {
      const { db } = indexDb.ensureDb();
      cachedGraph = loadSparseGraph(db);
      cachedVersion = res.version;
    }
    return res;
  }

  function rebuildCache() {
    indexDb.close();
    cachedTree = null;
    cachedGraph = null;
    cachedVersion = -1;
    dirty = true;
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    return syncIndex(true);
  }

  function getTree(opts = {}) {
    syncIndex(false);
    if (!cachedTree) {
      cachedTree = loadTreeIndex(outDir) || buildTreeIndex({ homeDir, cortexDir: cDir, tapeDir: tDir, cacheDir: outDir });
    }
    const filterDomain = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
    const includeArchive = opts.includeArchive === true;
    const includeTape = opts.includeTape !== false;

    const cortex = (cachedTree.cortex || []).filter(
      (doc) => (includeArchive || doc.status !== "archived") && (!filterDomain || doc.domain.toLowerCase() === filterDomain),
    );
    const tape = includeTape
      ? (cachedTree.tape || [])
          .map((m) => ({
            month: m.month,
            domains: (m.domains || []).filter((d) => !filterDomain || d.domain.toLowerCase() === filterDomain),
          }))
          .filter((m) => m.domains.length > 0)
      : [];

    const matchedNodes = opts.query || (Array.isArray(opts.queries) && opts.queries.length > 0)
      ? queryTreeIndex(cachedTree, { ...opts, includeArchive, includeTape })
      : undefined;

    return { ok: true, generatedAt: cachedTree.generatedAt, stats: cachedTree.stats, cortex, tape, ...(matchedNodes ? { matches: matchedNodes } : {}) };
  }

  function runFtsBucket(conn, tableName, parsedQueries, limit) {
    const byRowid = new Map();
    const stmt = conn.prepare(
      `SELECT rowid, bm25(${tableName}, 1.0, 2.5, 2.0) AS rank FROM ${tableName} WHERE ${tableName} MATCH ? ORDER BY rank LIMIT ?`,
    );
    const execExpr = (expr, boost) => {
      if (!expr) return 0;
      let rows;
      try { rows = stmt.all(expr, limit); } catch { return 0; }
      for (let i = 0; i < rows.length; i += 1) {
        const rowid = Number(rows[i].rowid);
        const strength = (1 / (1 + i * 0.25)) * boost + Math.min(2.0, Math.abs(Number(rows[i].rank) || 0) * 0.05);
        const prev = byRowid.get(rowid);
        if (!prev) byRowid.set(rowid, { rowid, score: strength, hits: 1 });
        else {
          prev.score = Math.max(prev.score, strength) + 0.18 * Math.min(prev.score, strength);
          prev.hits += 1;
        }
      }
      return rows.length;
    };
    for (const pq of parsedQueries) {
      const strictCount = execExpr(pq.strict, 1.0);
      if (strictCount < Math.min(8, limit) && pq.relaxed && pq.relaxed !== pq.strict) {
        execExpr(pq.relaxed, 0.55);
      }
    }
    return [...byRowid.values()].sort((a, b) => b.score - a.score).slice(0, limit);
  }

  function fetchBy(conn, column, values) {
    if (values.length === 0) return new Map();
    const rows = conn.prepare(`SELECT * FROM chunks WHERE ${column} IN (${values.map(() => "?").join(",")})`).all(...values);
    return new Map(rows.map((r) => [column === "rowid" ? Number(r.rowid) : r[column], r]));
  }

  function loadUtilityMap(conn, locators) {
    if (locators.length === 0) return new Map();
    const rows = conn
      .prepare(`SELECT locator, q_value FROM utility_scores WHERE locator IN (${locators.map(() => "?").join(",")})`)
      .all(...locators);
    return new Map(rows.map((r) => [r.locator, Number(r.q_value)]));
  }

  function search(opts = {}) {
    const t0 = performance.now();
    syncIndex(false);

    const queryList = [];
    if (typeof opts.query === "string" && opts.query.trim()) queryList.push(opts.query.trim());
    if (Array.isArray(opts.queries)) {
      for (const q of opts.queries) {
        if (typeof q === "string" && q.trim() && !queryList.includes(q.trim())) queryList.push(q.trim());
      }
    }
    if (queryList.length === 0) {
      return {
        ok: true, abstained: true, reason: "empty_query", query: "", queries: [],
        count: 0, hits: [], buckets: { cortex: [], tape: [], archive: [] },
        elapsedMs: Number((performance.now() - t0).toFixed(2)),
      };
    }

    const filterDomain = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
    const includeArchive = opts.includeArchive === true;
    const includeTape = opts.includeTape !== false;
    const topK = Math.max(1, Math.min(50, Number(opts.topK) || 10));
    const activeEnvFp = typeof opts.envFingerprint === "string" ? opts.envFingerprint.trim() : "";

    const parsedQueries = queryList.map(buildFtsQuery).filter((p) => p.strict || p.relaxed);
    const allTerms = [...new Set(queryList.flatMap(extractQueryTerms).map((t) => t.toLowerCase()))];
    const { db: conn } = indexDb.ensureDb();
    const ftsLimit = Math.max(40, topK * 5);

    // Track 1: Dual-bucket pre-tokenized FTS5 BM25
    const cortexFtsRaw = runFtsBucket(conn, "cortex_fts", parsedQueries, ftsLimit);
    const tapeFtsRaw = includeTape ? runFtsBucket(conn, "tape_fts", parsedQueries, ftsLimit) : [];
    const chunkByRowid = fetchBy(conn, "rowid", [...cortexFtsRaw.map((x) => x.rowid), ...tapeFtsRaw.map((x) => x.rowid)]);

    const candidates = new Map();
    const ensureCand = (chunk) => {
      let entry = candidates.get(chunk.chunk_id);
      if (!entry) {
        entry = { chunk, rrf: 0, via: new Set() };
        candidates.set(chunk.chunk_id, entry);
      }
      return entry;
    };
    const allowedChunk = (ch) =>
      Boolean(ch) &&
      (includeArchive || ch.status !== "archived") &&
      (includeTape || ch.bucket !== "tape") &&
      (!filterDomain || ch.domain.toLowerCase() === filterDomain);

    const pprSeeds = [];
    let cRank = 0;
    for (const item of cortexFtsRaw) {
      const ch = chunkByRowid.get(item.rowid);
      if (!allowedChunk(ch)) continue;
      cRank += 1;
      const cand = ensureCand(ch);
      cand.rrf += 1.0 / (RRF_K + cRank);
      cand.via.add("fts");
      if (cRank <= 6) pprSeeds.push({ chunkId: ch.chunk_id, weight: 1 / cRank });
    }

    let tRank = 0;
    for (const item of tapeFtsRaw) {
      const ch = chunkByRowid.get(item.rowid);
      if (!allowedChunk(ch)) continue;
      tRank += 1;
      const cand = ensureCand(ch);
      cand.rrf += 0.9 / (RRF_K + tRank);
      cand.via.add("fts");
    }

    // Track 2: PageIndex structural & temporal directory tree
    const treeHits = queryTreeIndex(cachedTree, {
      queries: queryList, domain: filterDomain, includeArchive, includeTape, topK: Math.max(20, topK * 3),
    });
    const treeChunkMap = fetchBy(conn, "chunk_id", treeHits.map((h) => h.locator).filter((id) => !candidates.has(id)));
    for (let i = 0; i < treeHits.length; i += 1) {
      const th = treeHits[i];
      const ch = candidates.get(th.locator)?.chunk || treeChunkMap.get(th.locator);
      if (ch && allowedChunk(ch)) {
        const cand = ensureCand(ch);
        cand.rrf += 0.6 / (RRF_K + i + 1);
        cand.via.add("tree");
      } else if (th.kind === "tape_session" && includeTape) {
        const cand = ensureCand({
          chunk_id: th.locator, path: th.path, bucket: "tape", status: "tape", domain: th.domain,
          heading_path: th.headingPath, line_start: th.lineStart, line_end: th.lineEnd,
          text: th.snippet, env_fingerprint: "", recorded_at: "", untrusted: 0,
        });
        cand.rrf += 0.55 / (RRF_K + i + 1);
        cand.via.add("tree");
      }
    }

    // Track 3: Zero-LLM Concept-Passage sparse PPR
    const pprHits = runSparsePpr(cachedGraph, {
      queryTerms: allTerms, seedChunks: pprSeeds, includeArchive, includeTape, iterations: 18, topK: Math.max(20, topK * 3),
    });
    const pprChunkMap = fetchBy(conn, "chunk_id", pprHits.map((h) => h.chunkId).filter((id) => !candidates.has(id)));
    for (let i = 0; i < pprHits.length; i += 1) {
      const ph = pprHits[i];
      const ch = candidates.get(ph.chunkId)?.chunk || pprChunkMap.get(ph.chunkId);
      if (!allowedChunk(ch)) continue;
      const cand = ensureCand(ch);
      cand.rrf += (ph.isMultiHop ? 0.95 : 0.75) / (RRF_K + i + 1);
      cand.via.add(ph.viaConcepts.length > 0 ? `ppr:${ph.viaConcepts[0]}` : "ppr");
    }

    const locKeys = new Set();
    for (const c of candidates.values()) {
      locKeys.add(c.chunk.chunk_id);
      locKeys.add(c.chunk.path);
    }
    const utilityMap = loadUtilityMap(conn, [...locKeys]);
    const elapsedMs = Number((performance.now() - t0).toFixed(2));
    return rankAndFormatCandidates({ candidates, utilityMap, allTerms, queryList, activeEnvFp, includeArchive, topK, elapsedMs });
  }

  function recordFeedback(locator, outcome) {
    const loc = typeof locator === "string" ? locator.trim() : "";
    if (!loc) throw new Error("locator is required for feedback");
    const normOutcome = outcome === "helpful" ? "helpful" : outcome === "harmful" ? "harmful" : "";
    if (!normOutcome) throw new Error("outcome must be 'helpful' or 'harmful'");

    const { db: conn } = indexDb.ensureDb();
    const prev = conn.prepare("SELECT q_value, helpful_count, harmful_count FROM utility_scores WHERE locator = ?").get(loc);
    const oldQ = prev ? Number(prev.q_value) : 0.5;
    const reward = normOutcome === "helpful" ? 1.0 : 0.0;
    const newQ = Number((oldQ + MEMRL_ALPHA * (reward - oldQ)).toFixed(6));
    const helpfulCount = (prev ? Number(prev.helpful_count) : 0) + (reward > 0.5 ? 1 : 0);
    const harmfulCount = (prev ? Number(prev.harmful_count) : 0) + (reward < 0.5 ? 1 : 0);
    const now = new Date().toISOString();

    conn.prepare(`
      INSERT INTO utility_scores(locator, q_value, helpful_count, harmful_count, updated_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(locator) DO UPDATE SET
        q_value = excluded.q_value, helpful_count = excluded.helpful_count,
        harmful_count = excluded.harmful_count, updated_at = excluded.updated_at
    `).run(loc, newQ, helpfulCount, harmfulCount, now);

    mkdirSync(tDir, { recursive: true });
    appendFileSync(join(tDir, "feedback.jsonl"), `${JSON.stringify({ locator: loc, outcome: normOutcome, qValue: newQ, at: now })}\n`, "utf8");
    return { ok: true, locator: loc, outcome: normOutcome, previousQ: oldQ, utilityQ: newQ, helpfulCount, harmfulCount, updatedAt: now };
  }

  function getStats() {
    syncIndex(false);
    const { db: conn } = indexDb.ensureDb();
    const row = conn.prepare(`
      SELECT
        COUNT(*) AS totalChunks,
        SUM(CASE WHEN bucket = 'cortex' THEN 1 ELSE 0 END) AS cortexChunks,
        SUM(CASE WHEN bucket = 'tape' THEN 1 ELSE 0 END) AS tapeChunks,
        SUM(CASE WHEN bucket = 'archive' THEN 1 ELSE 0 END) AS archiveChunks
      FROM chunks
    `).get();
    const conceptRow = conn.prepare("SELECT COUNT(*) AS totalConcepts FROM concepts").get();
    return {
      totalChunks: Number(row?.totalChunks || 0),
      cortexChunks: Number(row?.cortexChunks || 0),
      tapeChunks: Number(row?.tapeChunks || 0),
      archiveChunks: Number(row?.archiveChunks || 0),
      totalConcepts: Number(conceptRow?.totalConcepts || 0),
      cacheReady: indexDb.isCachePresent(),
      treeReady: existsSync(join(outDir, "tree-index.json")),
    };
  }

  return {
    search,
    readRange: (o) => readBoundedRange(homeDir, o),
    getTree,
    recordFeedback,
    getUtilityMapForPaths: (paths) => loadUtilityMap(indexDb.ensureDb().db, paths),
    syncIndex,
    rebuildCache,
    markDirty,
    getStats,
    close: () => indexDb.close(),
  };
}
