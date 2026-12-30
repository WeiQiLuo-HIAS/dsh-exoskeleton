/**
 * SQLite WAL derived index manager (`cortex/index-db.mjs`) using Node built-in `node:sqlite`.
 *
 * 100% derived & disposable under `<homeDir>/cache/index.sqlite`:
 *  - SHA-256 incremental sync for `cortex/` Markdown files
 *  - Byte-offset append-only incremental sync for `tape/events-*.jsonl`
 *  - Auto-rebuilds seamlessly if `cache/` is deleted externally
 */
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { chunkMarkdownDocument, extractConcepts } from "./chunker.mjs";
import { listFilesRecursive, sha256 } from "./fs-utils.mjs";
import {
  deleteChunksForPath,
  insertChunksAndConcepts,
  refreshConceptDocFreq,
  replayFeedbackLog,
  SCHEMA_SQL,
} from "./index-schema.mjs";
import { loadSources, scanExternalSourceFiles } from "./sources.mjs";

export function createIndexDb({ homeDir, cortexDir, tapeDir, cacheDir }) {
  const cDir = cortexDir || join(homeDir, "cortex");
  const tDir = tapeDir || join(homeDir, "tape");
  const outDir = cacheDir || join(homeDir, "cache");
  const dbPath = join(outDir, "index.sqlite");

  let db = null;
  let version = 0;

  function openFreshDb() {
    mkdirSync(outDir, { recursive: true });
    const conn = new DatabaseSync(dbPath);
    conn.exec("PRAGMA journal_mode = WAL;");
    conn.exec("PRAGMA synchronous = NORMAL;");
    conn.exec("PRAGMA temp_store = MEMORY;");
    conn.exec("PRAGMA cache_size = -16000;");
    conn.exec(SCHEMA_SQL);
    return conn;
  }

  function ensureDb() {
    if (db && !existsSync(dbPath)) {
      try { db.close(); } catch { /* ignore */ }
      db = null;
    }
    let recreated = false;
    if (!db) {
      const existed = existsSync(dbPath);
      db = openFreshDb();
      recreated = !existed;
      if (recreated) {
        replayFeedbackLog(db, join(tDir, "feedback.jsonl"));
        version += 1;
      }
    }
    return { db, recreated };
  }

  function syncCortexFiles(conn, conceptCache) {
    const diskFiles = listFilesRecursive(cDir, (rel) => /\.md$/i.test(rel));
    const diskMap = new Map(diskFiles.map((f) => [`cortex/${f.relPath}`, { ...f, isExternal: false }]));
    const enabledSources = loadSources(homeDir).filter((s) => s.enabled !== false);
    for (const src of enabledSources) {
      const scan = scanExternalSourceFiles(src.path);
      for (const f of scan.files) {
        diskMap.set(`external/${src.id}/${f.relPath}`, {
          ...f,
          isExternal: true,
          sourceId: src.id,
          sourceLabel: src.label,
          sourceKind: src.kind,
        });
      }
    }
    const dbFiles = new Map(
      conn.prepare("SELECT rel_path, sha256, mtime_ms, size_bytes, bucket FROM files").all().map((r) => [r.rel_path, r]),
    );

    const toDelete = [];
    for (const relPath of dbFiles.keys()) {
      if (!diskMap.has(relPath)) toDelete.push(relPath);
    }

    const toUpdate = [];
    for (const [relPath, info] of diskMap.entries()) {
      const prev = dbFiles.get(relPath);
      if (prev && prev.mtime_ms === info.mtimeMs && prev.size_bytes === info.sizeBytes) continue;
      let raw = "";
      try { raw = readFileSync(info.absPath, "utf8"); } catch { continue; }
      const hash = sha256(raw);
      if (prev && prev.sha256 === hash) {
        conn.prepare("UPDATE files SET mtime_ms = ?, size_bytes = ? WHERE rel_path = ?").run(info.mtimeMs, info.sizeBytes, relPath);
        continue;
      }
      toUpdate.push({ relPath, info, raw, hash });
    }

    return applyCortexChanges(conn, conceptCache, toDelete, toUpdate);
  }

  function applyCortexChanges(conn, conceptCache, toDelete, toUpdate) {
    if (toDelete.length === 0 && toUpdate.length === 0) return 0;
    let touched = 0;
    conn.exec("BEGIN");
    try {
      for (const relPath of toDelete) {
        deleteChunksForPath(conn, relPath, "cortex");
        conn.prepare("DELETE FROM files WHERE rel_path = ?").run(relPath);
        touched += 1;
      }
      const upsertFile = conn.prepare(`
        INSERT INTO files(rel_path, sha256, mtime_ms, size_bytes, bucket, status)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(rel_path) DO UPDATE SET
          sha256 = excluded.sha256, mtime_ms = excluded.mtime_ms,
          size_bytes = excluded.size_bytes, bucket = excluded.bucket, status = excluded.status
      `);
      for (const item of toUpdate) {
        deleteChunksForPath(conn, item.relPath, "cortex");
        const parsed = item.parsed ?? (item.info.isExternal
          ? chunkMarkdownDocument(item.relPath, item.raw, { status: "active" })
          : chunkMarkdownDocument(item.relPath, item.raw));
        if (item.info.isExternal && !parsed.meta?.domain) {
          parsed.domain = item.info.sourceId;
          for (const ch of parsed.chunks) {
            ch.domain = item.info.sourceId;
          }
        }
        insertChunksAndConcepts(conn, parsed.chunks, { conceptCache });
        upsertFile.run(item.relPath, item.hash, item.info.mtimeMs, item.info.sizeBytes, parsed.bucket, parsed.status);
        touched += 1;
      }
      conn.exec("COMMIT");
    } catch (err) {
      conn.exec("ROLLBACK");
      throw err;
    }
    return touched;
  }

  // A foreground editor already has the exact bytes. Do not rescan all
  // mounted sources and tape, or infer deletions from an incomplete file list.
  function syncLocalDocument(relPath, raw, mtimeMs) {
    const { db: conn } = ensureDb();
    const parsed = raw === null ? null : chunkMarkdownDocument(relPath, raw);
    const updates = parsed ? [{
      relPath, parsed, hash: sha256(raw),
      info: { mtimeMs: Math.floor(mtimeMs), sizeBytes: Buffer.byteLength(raw) },
    }] : [];
    applyCortexChanges(conn, new Map(), parsed ? [] : [relPath], updates);
    refreshConceptDocFreq(conn);
    version += 1;
    return parsed;
  }

  function syncTapeStreams(conn, conceptCache) {
    const tapeFiles = listFilesRecursive(tDir, (rel) => /^events-\d{4}-\d{2}\.jsonl$/i.test(rel));
    const tapeMap = new Map(tapeFiles.map((f) => [`tape/${f.relPath}`, f]));
    const dbOffsets = new Map(
      conn.prepare("SELECT rel_path, byte_offset, line_count, mtime_ms FROM tape_offsets").all().map((r) => [r.rel_path, r]),
    );
    let tapeLinesAdded = 0;
    let changed = false;

    for (const relPath of dbOffsets.keys()) {
      if (tapeMap.has(relPath)) continue;
      changed = true;
      conn.exec("BEGIN");
      try {
        deleteChunksForPath(conn, relPath, "tape");
        conn.prepare("DELETE FROM tape_offsets WHERE rel_path = ?").run(relPath);
        conn.exec("COMMIT");
      } catch (err) {
        conn.exec("ROLLBACK");
        throw err;
      }
    }

    for (const [relPath, info] of tapeMap.entries()) {
      const prev = dbOffsets.get(relPath);
      if (prev && prev.byte_offset === info.sizeBytes && prev.mtime_ms === info.mtimeMs) continue;
      let startOffset = prev ? prev.byte_offset : 0;
      let startLine = prev ? prev.line_count : 0;
      let needReset = false;
      if (info.sizeBytes < startOffset) {
        startOffset = 0;
        startLine = 0;
        needReset = true;
      }
      if (!needReset && info.sizeBytes === startOffset) {
        conn.prepare("UPDATE tape_offsets SET mtime_ms = ? WHERE rel_path = ?").run(info.mtimeMs, relPath);
        continue;
      }

      const len = info.sizeBytes - startOffset;
      const buf = Buffer.allocUnsafe(len);
      const fd = openSync(info.absPath, "r");
      let bytesRead = 0;
      try {
        bytesRead = readSync(fd, buf, 0, len, startOffset);
      } finally {
        closeSync(fd);
      }
      const slice = buf.subarray(0, bytesRead);
      const lastNl = slice.lastIndexOf(0x0a);
      const usableLen = lastNl >= 0 ? lastNl + 1 : bytesRead;
      const rawLines = slice.subarray(0, usableLen).toString("utf8").split(/\r?\n/);
      const newChunks = [];
      let lineNo = startLine;

      for (let i = 0; i < rawLines.length; i += 1) {
        const line = rawLines[i];
        if (i === rawLines.length - 1 && line === "") continue;
        lineNo += 1;
        const trimmed = line.trim();
        if (!trimmed) continue;
        let ev;
        try { ev = JSON.parse(trimmed); } catch { continue; }
        const text = typeof ev.text === "string" ? ev.text.trim() : "";
        if (!text) continue;
        const recordedAt = typeof ev.recordedAt === "string" ? ev.recordedAt : "";
        const month = /^\d{4}-\d{2}/.test(recordedAt) ? recordedAt.slice(0, 7) : relPath.slice(12, 19);
        const domain = typeof ev.domain === "string" && ev.domain.trim() ? ev.domain.trim() : "general";
        const sessionId = typeof ev.sessionId === "string" && ev.sessionId.trim() ? ev.sessionId.trim() : "session";
        const files = Array.isArray(ev.files) ? ev.files.filter((x) => typeof x === "string") : [];
        const chunkId = `${relPath}#L${lineNo}-${lineNo}`;
        const concepts = extractConcepts(text, { files, domain })
          .filter((c) => c.kind === "file" || c.kind === "sym" || c.kind === "entity")
          .slice(0, 6);
        newChunks.push({
          chunkId,
          path: relPath,
          bucket: "tape",
          status: "tape",
          domain,
          headingPath: `${month} > ${domain} > ${sessionId}`,
          lineStart: lineNo,
          lineEnd: lineNo,
          text,
          envFingerprint: "",
          recordedAt,
          untrusted: ev.untrusted === true ? 1 : 0,
          contentHash: sha256(trimmed),
          concepts,
        });
      }

      if (needReset || newChunks.length > 0 || usableLen > 0) {
        changed = true;
        conn.exec("BEGIN");
        try {
          if (needReset) deleteChunksForPath(conn, relPath, "tape");
          if (newChunks.length > 0) insertChunksAndConcepts(conn, newChunks, { conceptCache });
          conn.prepare(`
            INSERT INTO tape_offsets(rel_path, byte_offset, line_count, mtime_ms)
            VALUES (?, ?, ?, ?)
            ON CONFLICT(rel_path) DO UPDATE SET
              byte_offset = excluded.byte_offset, line_count = excluded.line_count, mtime_ms = excluded.mtime_ms
          `).run(relPath, startOffset + usableLen, lineNo, info.mtimeMs);
          conn.exec("COMMIT");
          tapeLinesAdded += newChunks.length;
        } catch (err) {
          conn.exec("ROLLBACK");
          throw err;
        }
      }
    }
    return { changed, tapeLinesAdded };
  }

  function syncAll() {
    const { db: conn, recreated } = ensureDb();
    const conceptCache = new Map();
    const cortexTouched = syncCortexFiles(conn, conceptCache);
    const tapeRes = syncTapeStreams(conn, conceptCache);
    const changed = recreated || cortexTouched > 0 || tapeRes.changed;
    if (changed) {
      refreshConceptDocFreq(conn);
      version += 1;
    }
    return { changed, recreated, cortexTouched, tapeLinesAdded: tapeRes.tapeLinesAdded, version };
  }

  function close() {
    if (db) {
      try { db.close(); } catch { /* ignore */ }
      db = null;
    }
  }

  return {
    dbPath,
    ensureDb,
    syncAll,
    syncLocalDocument,
    close,
    getVersion: () => version,
    isCachePresent: () => existsSync(dbPath),
  };
}
