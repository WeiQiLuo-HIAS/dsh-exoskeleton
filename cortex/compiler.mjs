/**
 * Offline read-only memory compiler & uncompiled Delta tail stream (`cortex/compiler.mjs`).
 *
 * Strictly read-only on `tape/events-*.jsonl`; never mutates `canon/` or any `cortex/` file.
 * Persists idempotent cursor & derived compiled view inside `cache/views/` only.
 * Pure Node ESM, zero external dependencies, strictly <= 340 LOC.
 */
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { readJsonSafe as readJsonSafeRaw } from "../core/shared-fs.mjs";
import { atomicWriteJson, sha256 } from "./fs-utils.mjs";

const TAPE_FILE_RE = /^events-\d{4}-\d{2}\.jsonl$/;
const DEFAULT_MAX_EVENTS = 200;
const DEFAULT_MAX_DURATION_MS = 1500;
const DEFAULT_MAX_DELTA_EVENTS = 400;
const MAX_COMPILED_FACTS = 600;

const SIGNAL_RULES = [
  { category: "decision", label: "明确决策", re: /(?:决定|拍板|定稿|确定采用|选用|统一使用|架构定型|方案确定|约定|达成一致|最终选择|decided|decision|agreed to|adopted|chosen)/i },
  { category: "acceptance", label: "验收结论", re: /(?:验收通过|回归通过|全绿|测试通过|已验收|确认上线|验证通过|实测通过|全部通过|passed|accepted|verified|approved|green)/i },
  { category: "preference", label: "明确偏好", re: /(?:偏好|习惯|铁律|规范|禁止|一律|务必|不要用|严禁|始终|风格要求|prefer|preference|always use|never use|must not|convention)/i },
  { category: "troubleshooting", label: "排查结论", re: /(?:根因|排查|已修复|绕坑|避坑|解决思路|故障原因|报错原因|修复方案|workaround|root cause|fixed by|resolved|bugfix)/i },
];

function viewsPaths(exoHome) {
  const viewsDir = join(exoHome, "cache", "views");
  return {
    viewsDir,
    cursorPath: join(viewsDir, "compiler-cursor.json"),
    viewPath: join(viewsDir, "compiled-view.json"),
    tapeDir: join(exoHome, "tape"),
  };
}

function readJsonSafe(filePath, fallback) {
  const parsed = readJsonSafeRaw(filePath, null);
  return parsed && typeof parsed === "object" ? parsed : fallback;
}

function listTapeFiles(tapeDir) {
  if (!existsSync(tapeDir)) return [];
  try { return readdirSync(tapeDir).filter((n) => TAPE_FILE_RE.test(n)).sort((a, b) => a.localeCompare(b)); } catch { return []; }
}

function normalizeCursor(raw) {
  const files = raw && typeof raw.files === "object" && !Array.isArray(raw.files) ? { ...raw.files } : {};
  return {
    version: 1,
    files,
    totalCompiledEvents: Number(raw?.totalCompiledEvents) || 0,
    totalExtractedFacts: Number(raw?.totalExtractedFacts) || 0,
    lastCompileAt: typeof raw?.lastCompileAt === "string" ? raw.lastCompileAt : "",
  };
}

function normalizeView(raw) {
  return {
    version: 1,
    compiledAt: typeof raw?.compiledAt === "string" ? raw.compiledAt : "",
    facts: Array.isArray(raw?.facts) ? raw.facts.slice() : [],
  };
}

/** Read complete newline-terminated lines from `absPath` starting at `startByteOffset`. */
function readNewCompleteLines(absPath, startByteOffset, startLineCount) {
  const size = statSync(absPath).size;
  let offset = Number.isFinite(startByteOffset) && startByteOffset >= 0 ? Math.floor(startByteOffset) : 0;
  let baseLine = Number.isFinite(startLineCount) && startLineCount >= 0 ? Math.floor(startLineCount) : 0;
  let reset = false;
  if (offset > size) { offset = 0; baseLine = 0; reset = true; }
  if (size === offset) return { lines: [], nextOffset: offset, baseLine, reset };
  const len = size - offset;
  const buf = Buffer.allocUnsafe(len);
  const fd = openSync(absPath, "r");
  let bytesRead = 0;
  try { bytesRead = readSync(fd, buf, 0, len, offset); } finally { closeSync(fd); }
  const slice = buf.subarray(0, bytesRead);
  const lines = [];
  let cursor = 0;
  let lineNo = baseLine;
  while (cursor < slice.length) {
    const nl = slice.indexOf(0x0a, cursor);
    if (nl === -1) break;
    lineNo += 1;
    lines.push({ lineNumber: lineNo, rawLine: slice.subarray(cursor, nl).toString("utf8").replace(/\r$/, ""), endOffset: offset + nl + 1 });
    cursor = nl + 1;
  }
  return { lines, nextOffset: offset + cursor, baseLine, reset };
}

function newestFirst(a, b) {
  const left = Date.parse(a.recordedAt);
  const right = Date.parse(b.recordedAt);
  if (Number.isFinite(left) && Number.isFinite(right)) return right - left || b.lineNumber - a.lineNumber;
  return Number.isFinite(right) - Number.isFinite(left) || b.lineNumber - a.lineNumber;
}

function deriveFactTopic(record, text) {
  if (typeof record.topic === "string" && record.topic.trim()) return record.topic.trim().toLowerCase();
  if (typeof record.factKey === "string" && record.factKey.trim()) return record.factKey.trim().toLowerCase();
  const m = text.match(/^([^：:\n]{2,36})[：:]/);
  return m ? m[1].trim().toLowerCase() : "";
}

function classifyHighSignal(record) {
  if (!record || typeof record !== "object") return null;
  if (record.untrusted === true) return { untrusted: true };
  const text = typeof record.text === "string" ? record.text.trim() : "";
  if (!text) return null;
  const explicit = String(record.category || record.kind || record.signal || "").trim().toLowerCase();
  if (["decision", "acceptance", "preference", "troubleshooting"].includes(explicit)) {
    const found = SIGNAL_RULES.find((r) => r.category === explicit);
    return { category: explicit, label: found?.label || explicit, text };
  }
  for (const rule of SIGNAL_RULES) {
    if (rule.re.test(text)) return { category: rule.category, label: rule.label, text };
  }
  if (record.highSignal === true) return { category: "decision", label: "高信号记录", text };
  return null;
}

function makeFactEntry(record, cls, fileName, lineNumber, isDelta = false) {
  const filePath = `tape/${fileName}`;
  const sourceRef = `${filePath}#L${lineNumber}`;
  const text = cls.text;
  const summary = text.length <= 180 ? text : `${text.slice(0, 179)}…`;
  const domain = typeof record.domain === "string" && record.domain.trim() ? record.domain.trim() : "general";
  const recordedAt = typeof record.recordedAt === "string" && record.recordedAt.trim() ? record.recordedAt.trim() : "";
  const sessionId = typeof record.sessionId === "string" && record.sessionId.trim() ? record.sessionId.trim() : "";
  const eventId = typeof record.id === "string" && record.id.trim() ? record.id.trim() : "";
  const topic = deriveFactTopic(record, text);
  const digest = sha256(`${sourceRef}|${eventId}|${text}`).slice(0, 16);
  return {
    id: `fact-${digest}`, eventId, category: cls.category, categoryLabel: cls.label,
    domain, topic, sessionId, recordedAt, summary, text, filePath, lineNumber, sourceRef, isDelta,
  };
}

/**
 * Incrementally compile unread `tape/events-*.jsonl` lines into `cache/views/compiled-view.json`
 * with strict read-only tape access, idempotent cursor persistence, and hard budget circuit-breaking.
 */
export function compileTapeMemory(exoHome, opts = {}) {
  const t0 = performance.now();
  const maxEvents = Math.max(1, Math.min(5000, Math.floor(Number(opts.maxEvents) || DEFAULT_MAX_EVENTS)));
  const maxDurationMs = Math.max(10, Math.min(30000, Math.floor(Number(opts.maxDurationMs) || DEFAULT_MAX_DURATION_MS)));
  const { viewsDir, cursorPath, viewPath, tapeDir } = viewsPaths(exoHome);
  mkdirSync(viewsDir, { recursive: true });

  const cursor = normalizeCursor(readJsonSafe(cursorPath, null));
  const view = normalizeView(readJsonSafe(viewPath, null));
  const existingByRef = new Map();
  for (const f of view.facts) if (f?.sourceRef) existingByRef.set(f.sourceRef, f);

  let scannedEvents = 0;
  let extractedCount = 0;
  let skippedUntrusted = 0;
  let skippedLowSignal = 0;
  let parseErrors = 0;
  let budgetExhausted = false;
  let budgetReason = "";

  for (const fileName of listTapeFiles(tapeDir)) {
    if (budgetExhausted) break;
    const absPath = join(tapeDir, fileName);
    const prev = cursor.files[fileName] || { byteOffset: 0, lineCount: 0 };
    const { lines, baseLine, reset } = readNewCompleteLines(absPath, prev.byteOffset, prev.lineCount);
    if (reset) {
      cursor.files[fileName] = { byteOffset: 0, lineCount: 0, updatedAt: new Date().toISOString() };
      for (const key of [...existingByRef.keys()]) {
        if (key.startsWith(`tape/${fileName}#`)) existingByRef.delete(key);
      }
    }
    let consumedOffset = reset ? 0 : (Number(prev.byteOffset) || 0);
    let consumedLines = reset ? 0 : baseLine;

    for (const item of lines) {
      if (scannedEvents >= maxEvents) { budgetExhausted = true; budgetReason = "max_events"; break; }
      if (scannedEvents > 0 && performance.now() - t0 >= maxDurationMs) { budgetExhausted = true; budgetReason = "max_duration"; break; }
      scannedEvents += 1;
      consumedOffset = item.endOffset;
      consumedLines = item.lineNumber;
      const trimmed = item.rawLine.trim();
      if (!trimmed) continue;
      let record;
      try { record = JSON.parse(trimmed); } catch { parseErrors += 1; continue; }
      const cls = classifyHighSignal(record);
      if (cls?.untrusted) { skippedUntrusted += 1; continue; }
      if (!cls) { skippedLowSignal += 1; continue; }
      const fact = makeFactEntry(record, cls, fileName, item.lineNumber, false);
      if (!existingByRef.has(fact.sourceRef)) extractedCount += 1;
      existingByRef.set(fact.sourceRef, fact);
    }

    cursor.files[fileName] = { byteOffset: consumedOffset, lineCount: consumedLines, updatedAt: new Date().toISOString() };
  }

  const sortedFacts = [...existingByRef.values()]
    .sort(newestFirst)
    .slice(0, MAX_COMPILED_FACTS);

  const nowIso = new Date().toISOString();
  cursor.totalCompiledEvents += scannedEvents;
  cursor.totalExtractedFacts = sortedFacts.length;
  cursor.lastCompileAt = nowIso;

  atomicWriteJson(cursorPath, cursor);
  atomicWriteJson(viewPath, { version: 1, compiledAt: nowIso, facts: sortedFacts });

  return {
    ok: true, readOnlyOnSource: true, scannedEvents, extractedCount, totalFacts: sortedFacts.length,
    skippedUntrusted, skippedLowSignal, parseErrors, budgetExhausted,
    ...(budgetReason ? { budgetReason } : {}),
    elapsedMs: Number((performance.now() - t0).toFixed(2)), cursor, compiledAt: nowIso,
  };
}

/**
 * Merge stable compiled view with unconsumed `tape/` Delta tail events.
 * Delta facts strictly supersede older compiled entries on matching topic/event/ref.
 */
export function readCompiledWithDelta(exoHome, opts = {}) {
  const maxDeltaEvents = Math.max(1, Math.min(2000, Math.floor(Number(opts.maxDeltaEvents) || DEFAULT_MAX_DELTA_EVENTS)));
  const filterDomain = typeof opts.domain === "string" && opts.domain.trim() ? opts.domain.trim().toLowerCase() : "";
  const filterCategory = typeof opts.category === "string" && opts.category.trim() ? opts.category.trim().toLowerCase() : "";
  const { cursorPath, viewPath, tapeDir } = viewsPaths(exoHome);

  const cursor = normalizeCursor(readJsonSafe(cursorPath, null));
  const view = normalizeView(readJsonSafe(viewPath, null));

  const deltaFacts = [];
  let deltaScanned = 0;
  let deltaSkippedUntrusted = 0;

  for (const fileName of listTapeFiles(tapeDir)) {
    if (deltaScanned >= maxDeltaEvents) break;
    const absPath = join(tapeDir, fileName);
    const prev = cursor.files[fileName] || { byteOffset: 0, lineCount: 0 };
    const { lines } = readNewCompleteLines(absPath, prev.byteOffset, prev.lineCount);
    for (const item of lines) {
      if (deltaScanned >= maxDeltaEvents) break;
      deltaScanned += 1;
      const trimmed = item.rawLine.trim();
      if (!trimmed) continue;
      let record;
      try { record = JSON.parse(trimmed); } catch { continue; }
      if (record.untrusted === true) { deltaSkippedUntrusted += 1; continue; }
      const cls = classifyHighSignal(record) || (
        typeof record.text === "string" && record.text.trim()
          ? { category: "recent", label: "最新增量事实", text: record.text.trim() }
          : null
      );
      if (!cls) continue;
      deltaFacts.push(makeFactEntry(record, cls, fileName, item.lineNumber, true));
    }
  }

  deltaFacts.sort(newestFirst);
  const deltaRefs = new Set(deltaFacts.map((d) => d.sourceRef));
  const deltaEventIds = new Set(deltaFacts.map((d) => d.eventId).filter(Boolean));
  const deltaTopics = new Set(deltaFacts.map((d) => (d.topic ? `${d.domain.toLowerCase()}::${d.topic}` : "")).filter(Boolean));

  const keptCompiled = [];
  let supersededCount = 0;
  for (const fact of view.facts) {
    if (!fact) continue;
    if (deltaRefs.has(fact.sourceRef) || (fact.eventId && deltaEventIds.has(fact.eventId))) continue;
    const topicKey = fact.topic ? `${String(fact.domain || "general").toLowerCase()}::${fact.topic}` : "";
    if (topicKey && deltaTopics.has(topicKey)) { supersededCount += 1; continue; }
    keptCompiled.push({ ...fact, isDelta: false });
  }

  const keep = (it) =>
    (!filterDomain || String(it.domain || "").toLowerCase() === filterDomain) &&
    (!filterCategory || String(it.category || "").toLowerCase() === filterCategory);
  const filteredDelta = deltaFacts.filter(keep);
  const filteredCompiled = keptCompiled.filter(keep);
  const items = [...filteredDelta, ...filteredCompiled];

  return {
    ok: true,
    compiledAt: view.compiledAt || "",
    cursor,
    stats: {
      compiledCount: filteredCompiled.length,
      deltaCount: filteredDelta.length,
      totalCount: items.length,
      supersededCount,
      deltaSkippedUntrusted,
    },
    delta: filteredDelta,
    compiled: filteredCompiled,
    items,
  };
}
