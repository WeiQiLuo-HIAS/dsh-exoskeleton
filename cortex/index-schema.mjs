/**
 * SQLite WAL schema, feedback replay, and chunk/FTS5/concept write primitives (`cortex/index-schema.mjs`).
 */
import { existsSync, readFileSync } from "node:fs";
import { tokenizeForIndex } from "./tokenizer.mjs";

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS files (
  rel_path TEXT PRIMARY KEY,
  sha256 TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  bucket TEXT NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tape_offsets (
  rel_path TEXT PRIMARY KEY,
  byte_offset INTEGER NOT NULL,
  line_count INTEGER NOT NULL,
  mtime_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS chunks (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  chunk_id TEXT UNIQUE NOT NULL,
  path TEXT NOT NULL,
  bucket TEXT NOT NULL,
  status TEXT NOT NULL,
  domain TEXT NOT NULL,
  heading_path TEXT NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL,
  text TEXT NOT NULL,
  env_fingerprint TEXT NOT NULL DEFAULT '',
  recorded_at TEXT NOT NULL DEFAULT '',
  untrusted INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chunks_path ON chunks(path);
CREATE INDEX IF NOT EXISTS idx_chunks_bucket_status ON chunks(bucket, status);
CREATE INDEX IF NOT EXISTS idx_chunks_domain ON chunks(domain);

CREATE VIRTUAL TABLE IF NOT EXISTS cortex_fts USING fts5(
  tokens,
  heading_tokens,
  path_tokens,
  tokenize="unicode61 tokenchars '_'"
);

CREATE VIRTUAL TABLE IF NOT EXISTS tape_fts USING fts5(
  tokens,
  heading_tokens,
  path_tokens,
  tokenize="unicode61 tokenchars '_'"
);

CREATE TABLE IF NOT EXISTS concepts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  key TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL,
  doc_freq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS chunk_concepts (
  chunk_id TEXT NOT NULL,
  concept_id INTEGER NOT NULL,
  weight REAL NOT NULL DEFAULT 1.0,
  PRIMARY KEY (chunk_id, concept_id)
);

CREATE INDEX IF NOT EXISTS idx_cc_concept ON chunk_concepts(concept_id);
CREATE INDEX IF NOT EXISTS idx_cc_chunk ON chunk_concepts(chunk_id);

CREATE TABLE IF NOT EXISTS utility_scores (
  locator TEXT PRIMARY KEY,
  q_value REAL NOT NULL DEFAULT 0.5,
  helpful_count INTEGER NOT NULL DEFAULT 0,
  harmful_count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL
);
`;

export function replayFeedbackLog(conn, feedbackFile) {
  if (!existsSync(feedbackFile)) return;
  let raw = "";
  try { raw = readFileSync(feedbackFile, "utf8"); } catch { return; }
  const alpha = 0.25;
  const state = new Map();
  for (const line of raw.split(/\r?\n/)) {
    if (!line.trim()) continue;
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    const loc = typeof row.locator === "string" ? row.locator.trim() : "";
    if (!loc) continue;
    const prev = state.get(loc) || { q: 0.5, helpful: 0, harmful: 0, at: "" };
    const reward = row.outcome === "helpful" ? 1.0 : 0.0;
    prev.q = prev.q + alpha * (reward - prev.q);
    if (reward > 0.5) prev.helpful += 1;
    else prev.harmful += 1;
    prev.at = row.at || new Date().toISOString();
    state.set(loc, prev);
  }
  if (state.size === 0) return;

  const upsert = conn.prepare(`
    INSERT INTO utility_scores(locator, q_value, helpful_count, harmful_count, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(locator) DO UPDATE SET
      q_value = excluded.q_value,
      helpful_count = excluded.helpful_count,
      harmful_count = excluded.harmful_count,
      updated_at = excluded.updated_at
  `);
  conn.exec("BEGIN");
  try {
    for (const [loc, s] of state.entries()) {
      upsert.run(loc, s.q, s.helpful, s.harmful, s.at);
    }
    conn.exec("COMMIT");
  } catch (err) {
    conn.exec("ROLLBACK");
    throw err;
  }
}

export function deleteChunksForPath(conn, relPath, fallbackBucket) {
  const existing = conn.prepare("SELECT rowid, chunk_id, bucket FROM chunks WHERE path = ?").all(relPath);
  if (existing.length === 0) return;
  const delCortexFts = conn.prepare("DELETE FROM cortex_fts WHERE rowid = ?");
  const delTapeFts = conn.prepare("DELETE FROM tape_fts WHERE rowid = ?");
  const delCc = conn.prepare("DELETE FROM chunk_concepts WHERE chunk_id = ?");
  for (const row of existing) {
    if ((row.bucket || fallbackBucket) === "tape") delTapeFts.run(row.rowid);
    else delCortexFts.run(row.rowid);
    delCc.run(row.chunk_id);
  }
  conn.prepare("DELETE FROM chunks WHERE path = ?").run(relPath);
}

export function insertChunksAndConcepts(conn, chunks, opts = {}) {
  const insertChunk = conn.prepare(`
    INSERT INTO chunks(
      chunk_id, path, bucket, status, domain, heading_path,
      line_start, line_end, text, env_fingerprint, recorded_at, untrusted, content_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const insertCortexFts = conn.prepare("INSERT INTO cortex_fts(rowid, tokens, heading_tokens, path_tokens) VALUES (?, ?, ?, ?)");
  const insertTapeFts = conn.prepare("INSERT INTO tape_fts(rowid, tokens, heading_tokens, path_tokens) VALUES (?, ?, ?, ?)");
  const upsertConcept = conn.prepare("INSERT INTO concepts(key, kind, label, doc_freq) VALUES (?, ?, ?, 0) ON CONFLICT(key) DO NOTHING");
  const getConceptId = conn.prepare("SELECT id FROM concepts WHERE key = ?");
  const insertEdge = conn.prepare(`
    INSERT INTO chunk_concepts(chunk_id, concept_id, weight) VALUES (?, ?, ?)
    ON CONFLICT(chunk_id, concept_id) DO UPDATE SET weight = MAX(weight, excluded.weight)
  `);

  const conceptCache = opts.conceptCache || new Map();

  for (const ch of chunks) {
    const res = insertChunk.run(
      ch.chunkId, ch.path, ch.bucket, ch.status, ch.domain, ch.headingPath,
      ch.lineStart, ch.lineEnd, ch.text, ch.envFingerprint || "", ch.recordedAt || "",
      ch.untrusted ? 1 : 0, ch.contentHash,
    );
    const rowid = Number(res.lastInsertRowid);
    const tokText = tokenizeForIndex(ch.text);
    const tokHead = tokenizeForIndex(ch.headingPath);
    const tokPath = tokenizeForIndex(`${ch.path} ${ch.domain}`);
    if (ch.bucket === "tape") insertTapeFts.run(rowid, tokText, tokHead, tokPath);
    else insertCortexFts.run(rowid, tokText, tokHead, tokPath);

    if (Array.isArray(ch.concepts) && ch.concepts.length > 0) {
      for (const c of ch.concepts) {
        let cid = conceptCache.get(c.key);
        if (cid === undefined) {
          upsertConcept.run(c.key, c.kind, c.label);
          const found = getConceptId.get(c.key);
          cid = found ? Number(found.id) : null;
          if (cid !== null) conceptCache.set(c.key, cid);
        }
        if (cid !== null) insertEdge.run(ch.chunkId, cid, c.weight);
      }
    }
  }
}

export function refreshConceptDocFreq(conn) {
  conn.exec(`
    UPDATE concepts SET doc_freq = (
      SELECT COUNT(*) FROM chunk_concepts WHERE chunk_concepts.concept_id = concepts.id
    );
    DELETE FROM concepts WHERE doc_freq = 0;
  `);
}
