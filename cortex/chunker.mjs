/**
 * Frontmatter parser, structured Markdown heading-aware chunker, and zero-LLM deterministic
 * concept/entity extractor for the Exocortex. Pure Node ESM, zero external dependencies.
 */
import { sha256 } from "./fs-utils.mjs";

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const WIKI_LINK_RE = /\[\[([^\]|]+)(?:\|[^\]]+)?\]\]/g;
const MD_LINK_RE = /\[[^\]]+\]\(([^)#\s]+)(?:#[^)\s]+)?\)/g;
const BACKTICK_RE = /`([^`\r\n]{2,80})`/g;
const QUOTED_ENTITY_RE = /[《「『“]([^》」』”\r\n]{2,24})[》」』”]/g;
const BOLD_ENTITY_RE = /\*\*([^*\r\n]{2,28})\*\*/g;
const FILE_PATH_RE = /\b(?:[A-Za-z0-9_.-]+\/)+[A-Za-z0-9_.-]+\.[A-Za-z0-9]{1,8}\b/g;
const CODE_IDENT_RE = /\b(?:[a-z]+(?:[A-Z][a-z0-9]+)+|[A-Z]{2,}[A-Z0-9_]{1,}|[a-z][a-z0-9]*_[a-z0-9_]+|[A-Z][a-z]+[A-Z][A-Za-z0-9]+)\b/g;

function parseScalar(raw) {
  const v = raw.trim();
  if (!v) return "";
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    return v.slice(1, -1);
  }
  if (v === "true") return true;
  if (v === "false") return false;
  if (/^-?\d+(?:\.\d+)?$/.test(v)) return Number(v);
  if (v.startsWith("[") && v.endsWith("]")) {
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return inner.split(",").map((s) => parseScalar(s)).filter((x) => x !== "");
  }
  return v;
}

/** Parse YAML frontmatter block if present at line 1. */
export function parseFrontmatter(markdown) {
  const text = typeof markdown === "string" ? markdown.replace(/\r\n/g, "\n") : "";
  if (!text.startsWith("---\n")) {
    return { meta: {}, body: text, bodyStartLine: 1 };
  }
  const lines = text.split("\n");
  let endIdx = -1;
  for (let i = 1; i < lines.length; i += 1) {
    if (lines[i].trim() === "---") {
      endIdx = i;
      break;
    }
  }
  if (endIdx < 0) {
    return { meta: {}, body: text, bodyStartLine: 1 };
  }
  const meta = {};
  let activeArrayKey = null;
  for (let i = 1; i < endIdx; i += 1) {
    const line = lines[i];
    if (!line.trim() || line.trim().startsWith("#")) continue;
    const itemMatch = line.match(/^\s*-\s+(.+)$/);
    if (itemMatch && activeArrayKey) {
      if (!Array.isArray(meta[activeArrayKey])) meta[activeArrayKey] = [];
      meta[activeArrayKey].push(parseScalar(itemMatch[1]));
      continue;
    }
    const kv = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const val = kv[2].trim();
    if (!val) {
      meta[key] = [];
      activeArrayKey = key;
    } else {
      meta[key] = parseScalar(val);
      activeArrayKey = null;
    }
  }
  return {
    meta,
    body: lines.slice(endIdx + 1).join("\n"),
    bodyStartLine: endIdx + 2,
  };
}

/** Serialize metadata object into clean frontmatter block. */
export function serializeFrontmatter(meta = {}) {
  const entries = Object.entries(meta).filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (entries.length === 0) return "";
  const lines = ["---"];
  for (const [key, value] of entries) {
    if (Array.isArray(value)) {
      if (value.length === 0) continue;
      const rendered = value.map((v) => JSON.stringify(String(v))).join(", ");
      lines.push(`${key}: [${rendered}]`);
    } else if (typeof value === "boolean" || typeof value === "number") {
      lines.push(`${key}: ${value}`);
    } else {
      const str = String(value);
      const needsQuote = /[:#\n\[\]{}]|^\s|\s$/.test(str);
      lines.push(`${key}: ${needsQuote ? JSON.stringify(str) : str}`);
    }
  }
  lines.push("---", "");
  return lines.join("\n");
}

function normalizeConceptKey(raw) {
  return String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/\\/g, "/")
    .replace(/^\.\/+/, "")
    .replace(/\s+/g, " ");
}

/**
 * Deterministic zero-LLM concept extractor for HippoRAG-style sparse graph edges.
 * Extracts explicit links, headings, file paths, code identifiers, tags, and highlighted entities.
 */
export function extractConcepts(text, context = {}) {
  const map = new Map();
  const add = (kind, rawLabel, weight = 1.0) => {
    const label = String(rawLabel || "").trim();
    const norm = normalizeConceptKey(label);
    if (!norm || norm.length < 2 || norm.length > 96) return;
    // Share canonical concept space across wiki links, headings, code symbols, and named entities
    // so cross-document bridges connect regardless of markdown formatting.
    const prefix = kind === "file" ? "f" : kind === "domain" ? "d" : "c";
    const key = `${prefix}:${norm}`;
    const prev = map.get(key);
    if (!prev || weight > prev.weight) {
      map.set(key, { key, kind, label: norm, weight });
    }
  };

  // Explicit wiki links [[Target]]
  for (const m of text.matchAll(WIKI_LINK_RE)) {
    add("entity", m[1], 1.8);
  }
  // Markdown relative links [text](path/to/file.md)
  for (const m of text.matchAll(MD_LINK_RE)) {
    const target = m[1].trim();
    if (!target || /^https?:\/\//i.test(target) || target.startsWith("mailto:")) continue;
    add("file", target, 1.7);
    const base = target.replace(/\\/g, "/").split("/").pop()?.replace(/\.md$/i, "");
    if (base && base.length >= 2) add("entity", base, 1.3);
  }
  // File paths
  for (const m of text.matchAll(FILE_PATH_RE)) {
    add("file", m[0], 1.5);
    const base = m[0].split("/").pop();
    if (base) add("sym", base, 1.1);
  }
  // Inline code spans
  for (const m of text.matchAll(BACKTICK_RE)) {
    const inner = m[1].trim();
    if (!inner || /\s{2,}/.test(inner)) continue;
    if (inner.includes("/") && /\.[a-z0-9]{1,8}$/i.test(inner)) {
      add("file", inner, 1.5);
    } else if (inner.length <= 48) {
      add("sym", inner, 1.4);
    }
  }
  // Code identifiers (CamelCase, snake_case, ALL_CAPS)
  for (const m of text.matchAll(CODE_IDENT_RE)) {
    add("sym", m[0], 1.25);
  }
  // Quoted and bold Chinese/English named entities
  for (const m of text.matchAll(QUOTED_ENTITY_RE)) {
    add("entity", m[1], 1.35);
  }
  for (const m of text.matchAll(BOLD_ENTITY_RE)) {
    if (!/[，。！？；,.!?;]/.test(m[1])) {
      add("entity", m[1], 1.15);
    }
  }

  // Structural context: heading hierarchy, tags, domain, explicit files
  if (Array.isArray(context.headings)) {
    for (const h of context.headings) {
      const clean = String(h || "").trim();
      if (clean.length >= 2) add("heading", clean, 1.0);
    }
  }
  if (Array.isArray(context.tags)) {
    for (const tag of context.tags) add("entity", tag, 1.3);
  }
  if (typeof context.domain === "string" && context.domain.trim()) {
    add("domain", context.domain.trim(), 0.7);
  }
  if (Array.isArray(context.files)) {
    for (const f of context.files) add("file", f, 1.4);
  }
  if (typeof context.docStem === "string" && context.docStem.trim().length >= 2) {
    add("entity", context.docStem.trim(), 0.9);
  }

  return [...map.values()];
}

function deriveDomainFromPath(relPath, meta) {
  if (typeof meta?.domain === "string" && meta.domain.trim()) return meta.domain.trim();
  const clean = relPath.replace(/^cortex\//, "").replace(/^archive\//, "");
  if (clean.startsWith("canon/")) return "canon";
  if (clean.startsWith("playbooks/")) return "playbooks";
  if (clean.startsWith("domains/")) {
    const rest = clean.slice("domains/".length);
    return rest.split("/")[0].replace(/\.md$/i, "") || "general";
  }
  return "general";
}

/**
 * Split a Markdown document into heading-aware logical paragraph chunks with exact 1-based line ranges.
 */
export function chunkMarkdownDocument(relPath, rawMarkdown, opts = {}) {
  const { meta, body, bodyStartLine } = parseFrontmatter(rawMarkdown);
  const lines = body.split("\n");
  const domain = deriveDomainFromPath(relPath, meta);
  const status = opts.status || (relPath.startsWith("cortex/archive/") || meta.status === "archived" ? "archived" : "active");
  const bucket = status === "archived" ? "archive" : "cortex";
  const envFingerprint = typeof meta.envFingerprint === "string" ? meta.envFingerprint.trim() : "";
  const tags = Array.isArray(meta.tags) ? meta.tags.map(String) : [];
  const docStem = relPath.split("/").pop()?.replace(/\.md$/i, "") || "";

  const headingStack = [];
  const sections = [];
  let currentSection = {
    title: docStem || relPath,
    level: 0,
    headingPath: docStem || relPath,
    headings: [],
    lineStart: bodyStartLine,
    lineEnd: bodyStartLine,
    lines: [],
  };

  const flushSection = () => {
    if (currentSection.lines.some((l) => l.text.trim().length > 0)) {
      sections.push(currentSection);
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const lineNo = bodyStartLine + i;
    const lineText = lines[i];
    const hm = lineText.match(HEADING_RE);
    if (hm) {
      flushSection();
      const level = hm[1].length;
      const title = hm[2].trim();
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, title });
      const headings = headingStack.map((h) => h.title);
      currentSection = {
        title,
        level,
        headingPath: headings.join(" > "),
        headings,
        lineStart: lineNo,
        lineEnd: lineNo,
        lines: [{ lineNo, text: lineText }],
      };
    } else {
      currentSection.lines.push({ lineNo, text: lineText });
      currentSection.lineEnd = lineNo;
    }
  }
  flushSection();

  const chunks = [];
  const maxChunkChars = opts.maxChunkChars || 900;

  for (const sec of sections) {
    // Group section lines into logical paragraphs (splitting on blank lines when chunk grows large)
    const paraGroups = [];
    let buf = [];
    let bufChars = 0;
    const pushBuf = () => {
      if (buf.length === 0) return;
      const trimmed = buf.filter((x) => x.text.trim().length > 0);
      if (trimmed.length > 0) paraGroups.push(trimmed);
      buf = [];
      bufChars = 0;
    };

    for (const item of sec.lines) {
      if (!item.text.trim()) {
        if (bufChars >= 220) {
          pushBuf();
        } else if (buf.length > 0) {
          buf.push(item);
        }
        continue;
      }
      if (bufChars + item.text.length > maxChunkChars && buf.length > 0) {
        pushBuf();
      }
      buf.push(item);
      bufChars += item.text.length + 1;
    }
    pushBuf();

    for (const group of paraGroups) {
      const lineStart = group[0].lineNo;
      const lineEnd = group[group.length - 1].lineNo;
      const text = group.map((g) => g.text).join("\n").trim();
      if (!text) continue;
      const chunkId = `${relPath}#L${lineStart}-${lineEnd}`;
      const concepts = extractConcepts(text, {
        headings: sec.headings,
        tags,
        domain,
        docStem,
      });
      chunks.push({
        chunkId,
        locator: chunkId,
        path: relPath,
        bucket,
        status,
        domain,
        headingPath: sec.headingPath,
        lineStart,
        lineEnd,
        text,
        envFingerprint,
        recordedAt: String(meta.updatedAt || meta.archivedAt || ""),
        untrusted: meta.untrusted === true ? 1 : 0,
        contentHash: sha256(text),
        concepts,
      });
    }
  }

  return { meta, domain, bucket, status, envFingerprint, sections, chunks };
}
