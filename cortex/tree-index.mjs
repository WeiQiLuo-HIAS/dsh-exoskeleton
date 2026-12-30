/**
 * PageIndex-inspired structural & temporal directory tree track (`cortex/tree-index.mjs`).
 *
 * Scans:
 *  - `cortex/` Markdown files -> heading tree with exact line ranges & 1-line summaries
 *  - `tape/events-*.jsonl` -> `YYYY-MM / domain / sessionId` 1-line session anchor tree
 *
 * Writes 100% derived artifact `<homeDir>/cache/tree-index.json` (safe to delete anytime).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chunkMarkdownDocument } from "./chunker.mjs";
import { atomicWriteJson, listFilesRecursive } from "./fs-utils.mjs";
import { playbookHeader } from "./playbooks.mjs";
import { loadSources, scanExternalSourceFiles } from "./sources.mjs";
import { extractQueryTerms } from "./tokenizer.mjs";

function firstMeaningfulLine(lines, skipHeading = true) {
  for (const raw of lines) {
    const s = String(raw || "").trim();
    if (!s) continue;
    if (skipHeading && /^#{1,6}\s+/.test(s)) continue;
    if (s === "---") continue;
    return s.length > 140 ? `${s.slice(0, 140)}…` : s;
  }
  const fallback = String(lines[0] || "").replace(/^#{1,6}\s+/, "").trim();
  return fallback.length > 140 ? `${fallback.slice(0, 140)}…` : fallback;
}

function localTreeEntry(relPath, raw, parsed = chunkMarkdownDocument(relPath, raw)) {
  const totalLines = raw.replace(/\r\n/g, "\n").split("\n").length;
  const sections = parsed.sections.map((sec) => ({
    title: sec.title,
    level: sec.level,
    headingPath: sec.headingPath,
    lineStart: sec.lineStart,
    lineEnd: sec.lineEnd,
    locator: `${relPath}#L${sec.lineStart}-${sec.lineEnd}`,
    summary: firstMeaningfulLine(sec.lines.map((l) => l.text), true),
  }));
  const playbook = /^cortex\/playbooks\/([^/]+\.md)$/i.exec(relPath);
  return {
    path: relPath,
    ...(playbook ? playbookHeader(playbook[1], raw).fields : {}),
    bucket: parsed.bucket,
    status: parsed.status,
    domain: parsed.domain,
    envFingerprint: parsed.envFingerprint,
    updatedAt: String(parsed.meta?.updatedAt || parsed.meta?.archivedAt || ""),
    supersededBy: String(parsed.meta?.supersededBy || ""),
    tags: Array.isArray(parsed.meta?.tags) ? parsed.meta.tags.map(String) : [],
    lineCount: totalLines,
    sections,
  };
}

export function updateTreeDocument(cacheDir, tree, relPath, raw, parsed) {
  const docs = tree.cortex.slice();
  const index = docs.findIndex((d) => d.path === relPath);
  if (index !== -1) docs.splice(index, 1);
  if (raw !== null) {
    const next = localTreeEntry(relPath, raw, parsed);
    const pos = index !== -1 ? index : docs.findIndex((d) => d.external || d.path.localeCompare(relPath) > 0);
    docs.splice(pos < 0 ? docs.length : pos, 0, next);
  }
  const archiveDocCount = docs.filter((d) => d.status === "archived").length;
  const updated = {
    ...tree, generatedAt: new Date().toISOString(), cortex: docs,
    stats: { ...tree.stats, archiveDocCount, cortexDocCount: docs.length - archiveDocCount },
  };
  atomicWriteJson(join(cacheDir, "tree-index.json"), updated);
  return updated;
}

/** Build the complete structural + temporal directory tree from ground-truth files. */
export function buildTreeIndex({ homeDir, cortexDir, tapeDir, cacheDir }) {
  const cDir = cortexDir || join(homeDir, "cortex");
  const tDir = tapeDir || join(homeDir, "tape");
  const outDir = cacheDir || join(homeDir, "cache");

  const cortexFiles = listFilesRecursive(cDir, (rel) => /\.md$/i.test(rel));
  const documents = [];

  for (const f of cortexFiles) {
    const relPath = `cortex/${f.relPath}`;
    let raw = "";
    try {
      raw = readFileSync(f.absPath, "utf8");
    } catch {
      continue;
    }
    documents.push(localTreeEntry(relPath, raw));
  }

  // Also include enabled external read-only knowledge sources in Track-2 tree
  const enabledSources = loadSources(homeDir).filter((s) => s.enabled !== false);
  for (const src of enabledSources) {
    const scan = scanExternalSourceFiles(src.path);
    for (const f of scan.files) {
      const relPath = `external/${src.id}/${f.relPath}`;
      let raw = "";
      try {
        raw = readFileSync(f.absPath, "utf8");
      } catch {
        continue;
      }
      const parsed = chunkMarkdownDocument(relPath, raw, { status: "active" });
      const totalLines = raw.replace(/\r\n/g, "\n").split("\n").length;
      const sections = parsed.sections.map((sec) => ({
        title: sec.title,
        level: sec.level,
        headingPath: sec.headingPath,
        lineStart: sec.lineStart,
        lineEnd: sec.lineEnd,
        locator: `${relPath}#L${sec.lineStart}-${sec.lineEnd}`,
        summary: firstMeaningfulLine(sec.lines.map((l) => l.text), true),
      }));
      documents.push({
        path: relPath,
        bucket: "cortex",
        status: "active",
        domain: parsed.meta?.domain ? String(parsed.meta.domain) : src.id,
        envFingerprint: parsed.envFingerprint,
        updatedAt: String(parsed.meta?.updatedAt || (f.mtimeMs ? new Date(f.mtimeMs).toISOString() : "")),
        supersededBy: "",
        tags: Array.isArray(parsed.meta?.tags) ? parsed.meta.tags.map(String) : [],
        lineCount: totalLines,
        external: true,
        readOnly: true,
        sourceId: src.id,
        sourceLabel: src.label,
        sourceKind: src.kind,
        originPath: f.absPath,
        sections,
      });
    }
  }

  // Build temporal tape anchor tree: YYYY-MM -> domain -> sessionId
  const tapeFiles = listFilesRecursive(tDir, (rel) => /^events-\d{4}-\d{2}\.jsonl$/i.test(rel));
  const monthBuckets = new Map();
  let totalTapeEvents = 0;

  for (const tf of tapeFiles) {
    const monthMatch = tf.relPath.match(/events-(\d{4}-\d{2})\.jsonl$/i);
    const fileMonth = monthMatch ? monthMatch[1] : "unknown";
    const tapeRel = `tape/${tf.relPath}`;
    let raw = "";
    try {
      raw = readFileSync(tf.absPath, "utf8");
    } catch {
      continue;
    }
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i].trim();
      if (!line) continue;
      let ev;
      try {
        ev = JSON.parse(line);
      } catch {
        continue;
      }
      totalTapeEvents += 1;
      const lineNo = i + 1;
      const recordedAt = typeof ev.recordedAt === "string" && ev.recordedAt ? ev.recordedAt : "";
      const month = /^\d{4}-\d{2}/.test(recordedAt) ? recordedAt.slice(0, 7) : fileMonth;
      const domain = typeof ev.domain === "string" && ev.domain.trim() ? ev.domain.trim() : "general";
      const sessionId = typeof ev.sessionId === "string" && ev.sessionId.trim() ? ev.sessionId.trim() : `${month}-default`;
      const source = typeof ev.source === "string" && ev.source.trim() ? ev.source.trim() : "unknown";
      const text = typeof ev.text === "string" ? ev.text.trim() : "";

      if (!monthBuckets.has(month)) monthBuckets.set(month, new Map());
      const domainMap = monthBuckets.get(month);
      if (!domainMap.has(domain)) domainMap.set(domain, new Map());
      const sessionMap = domainMap.get(domain);

      let anchor = sessionMap.get(sessionId);
      if (!anchor) {
        const firstLine = text.split(/\r?\n/)[0]?.trim() || "";
        anchor = {
          sessionId,
          month,
          domain,
          source,
          tapeFile: tapeRel,
          firstAt: recordedAt,
          lastAt: recordedAt,
          lineStart: lineNo,
          lineEnd: lineNo,
          eventCount: 0,
          filesSet: new Set(),
          firstLineSummary: firstLine.length > 140 ? `${firstLine.slice(0, 140)}…` : firstLine,
          untrustedCount: 0,
        };
        sessionMap.set(sessionId, anchor);
      }
      anchor.eventCount += 1;
      if (recordedAt && (!anchor.firstAt || recordedAt < anchor.firstAt)) anchor.firstAt = recordedAt;
      if (recordedAt && (!anchor.lastAt || recordedAt > anchor.lastAt)) anchor.lastAt = recordedAt;
      if (lineNo < anchor.lineStart) anchor.lineStart = lineNo;
      if (lineNo > anchor.lineEnd) anchor.lineEnd = lineNo;
      if (ev.untrusted === true) anchor.untrustedCount += 1;
      if (Array.isArray(ev.files)) {
        for (const fp of ev.files) {
          if (typeof fp === "string" && fp.trim() && anchor.filesSet.size < 24) {
            anchor.filesSet.add(fp.trim());
          }
        }
      }
    }
  }

  const tapeMonths = [...monthBuckets.keys()].sort().reverse().map((month) => {
    const domainMap = monthBuckets.get(month);
    const domains = [...domainMap.keys()].sort().map((domain) => {
      const sessionMap = domainMap.get(domain);
      const sessions = [...sessionMap.values()]
        .map((a) => ({
          sessionId: a.sessionId,
          month: a.month,
          domain: a.domain,
          source: a.source,
          tapeFile: a.tapeFile,
          locator: `${a.tapeFile}#L${a.lineStart}-${a.lineEnd}`,
          firstAt: a.firstAt,
          lastAt: a.lastAt,
          lineStart: a.lineStart,
          lineEnd: a.lineEnd,
          eventCount: a.eventCount,
          files: [...a.filesSet],
          firstLineSummary: a.firstLineSummary,
          untrustedCount: a.untrustedCount,
        }))
        .sort((a, b) => (b.lastAt || "").localeCompare(a.lastAt || ""));
      return { domain, sessionCount: sessions.length, sessions };
    });
    return { month, domains };
  });

  const tree = {
    schemaVersion: 1,
    generatedAt: new Date().toISOString(),
    stats: {
      cortexDocCount: documents.filter((d) => d.status !== "archived").length,
      externalDocCount: documents.filter((d) => d.external === true).length,
      archiveDocCount: documents.filter((d) => d.status === "archived").length,
      tapeMonthCount: tapeMonths.length,
      tapeEventCount: totalTapeEvents,
    },
    cortex: documents,
    tape: tapeMonths,
  };

  atomicWriteJson(join(outDir, "tree-index.json"), tree);
  return tree;
}

/** Read cached `tree-index.json` if present, otherwise return null. */
export function loadTreeIndex(cacheDir) {
  const filePath = join(cacheDir, "tree-index.json");
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function scoreTextOverlap(haystackLower, terms, weight = 1.0) {
  if (!haystackLower || terms.length === 0) return 0;
  let score = 0;
  let matched = 0;
  for (const t of terms) {
    if (!t) continue;
    if (haystackLower.includes(t)) {
      matched += 1;
      score += (t.length >= 3 ? 1.4 : 1.0) * weight;
    }
  }
  if (matched >= 2) score *= 1 + Math.min(0.6, matched * 0.12);
  return score;
}

/**
 * Track-2 structural & temporal tree matcher used both inside three-track search fusion
 * and directly for PageIndex-style directory browsing.
 */
export function queryTreeIndex(tree, opts = {}) {
  if (!tree) return [];
  const rawQueries = [];
  if (typeof opts.query === "string" && opts.query.trim()) rawQueries.push(opts.query.trim());
  if (Array.isArray(opts.queries)) {
    for (const q of opts.queries) {
      if (typeof q === "string" && q.trim()) rawQueries.push(q.trim());
    }
  }
  const termSet = new Set();
  const monthHints = new Set();
  for (const q of rawQueries) {
    for (const t of extractQueryTerms(q)) termSet.add(t.toLowerCase());
    for (const m of q.matchAll(/\b(20\d{2}-\d{2})\b/g)) monthHints.add(m[1]);
  }
  const terms = [...termSet];
  const filterDomain = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
  const filterSourceId = typeof opts.sourceId === "string" ? opts.sourceId.trim() : "";
  const sourcePrefix = filterSourceId ? `external/${filterSourceId}/` : "";
  const includeArchive = opts.includeArchive === true;
  const includeTape = filterSourceId ? false : opts.includeTape !== false;
  const topK = Math.max(1, Math.min(80, Number(opts.topK) || 30));

  const hits = [];

  for (const doc of tree.cortex || []) {
    if (doc.status === "archived" && !includeArchive) continue;
    if (filterDomain && doc.domain.toLowerCase() !== filterDomain) continue;
    if (sourcePrefix && !String(doc.path || "").startsWith(sourcePrefix)) continue;
    const pathLower = `${doc.path} ${doc.sourceLabel || ""}`.toLowerCase();
    const tagsLower = [...(doc.tags || []), doc.title, doc.summary, ...(doc.appliesTo || [])].join(" ").toLowerCase();
    const docPathBonus = scoreTextOverlap(pathLower, terms, 1.5) + scoreTextOverlap(tagsLower, terms, 1.6);

    for (const sec of doc.sections || []) {
      const headingLower = `${sec.headingPath} ${sec.title}`.toLowerCase();
      const summaryLower = (sec.summary || "").toLowerCase();
      const score = docPathBonus + scoreTextOverlap(headingLower, terms, 2.2) + scoreTextOverlap(summaryLower, terms, 1.1);
      if (score <= 0) continue;
      hits.push({
        kind: "cortex_section",
        locator: sec.locator,
        path: doc.path,
        bucket: doc.bucket,
        status: doc.status,
        domain: doc.domain,
        headingPath: sec.headingPath,
        lineStart: sec.lineStart,
        lineEnd: sec.lineEnd,
        envFingerprint: doc.envFingerprint || "",
        snippet: sec.summary || sec.title,
        score,
        ...(doc.external ? { external: true, readOnly: true, sourceId: doc.sourceId, sourceLabel: doc.sourceLabel } : {}),
      });
    }
  }

  if (includeTape) {
    for (const monthNode of tree.tape || []) {
      const monthBonus = monthHints.has(monthNode.month) ? 3.5 : 0;
      for (const domNode of monthNode.domains || []) {
        if (filterDomain && domNode.domain.toLowerCase() !== filterDomain) continue;
        for (const sess of domNode.sessions || []) {
          const metaText = `${sess.month} ${sess.domain} ${sess.sessionId} ${sess.source} ${(sess.files || []).join(" ")}`.toLowerCase();
          const summaryLower = (sess.firstLineSummary || "").toLowerCase();
          const score = monthBonus + scoreTextOverlap(metaText, terms, 1.8) + scoreTextOverlap(summaryLower, terms, 1.2);
          if (score <= 0) continue;
          hits.push({
            kind: "tape_session",
            locator: sess.locator,
            path: sess.tapeFile,
            bucket: "tape",
            status: "tape",
            domain: sess.domain,
            headingPath: `${sess.month} > ${sess.domain} > ${sess.sessionId}`,
            lineStart: sess.lineStart,
            lineEnd: sess.lineEnd,
            envFingerprint: "",
            snippet: sess.firstLineSummary || `[${sess.source}] ${sess.eventCount} events`,
            score,
          });
        }
      }
    }
  }

  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, topK);
}
