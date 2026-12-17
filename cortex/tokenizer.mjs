/**
 * Zero-dependency Chinese + English + Code hybrid pre-tokenizer for SQLite FTS5 (`unicode61`).
 *
 * Solves two classic local-search failures without native C++ tokenizers or embeddings:
 *  1. Chinese bigrams + single-char fallback so 2-char and multi-char CJK words always match.
 *  2. CamelCase / snake_case / kebab-case / dot-path code identifiers keep both exact tokens
 *     (via `tokenchars '_'`) and split sub-tokens.
 */

const CJK_RUN_RE = /[\u4e00-\u9fff\u3400-\u4dbf]+/g;
const CODE_TOKEN_RE = /[A-Za-z0-9_]+(?:[-./:][A-Za-z0-9_]+)*/g;
const STOP_WORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
  "not", "but", "all", "can", "will", "just", "into", "about", "when", "where", "what", "how",
  "的", "了", "在", "是", "和", "与", "或", "及", "对", "将", "把", "被", "让", "就", "也", "都",
  "很", "这", "那", "个", "中", "上", "下", "为", "以", "及", "之",
]);

function splitCamelAndSnake(raw) {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, " ");
  const out = [];
  for (const part of cleaned.split(/\s+/)) {
    if (!part) continue;
    const lower = part.toLowerCase();
    out.push(lower);
    // Split snake_case segments
    if (part.includes("_")) {
      for (const seg of part.split("_")) {
        if (!seg) continue;
        const subCamel = seg
          .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
          .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
          .split(/\s+/);
        for (const s of subCamel) {
          if (s) out.push(s.toLowerCase());
        }
      }
    } else {
      const camel = part
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
        .split(/\s+/);
      if (camel.length > 1) {
        for (const s of camel) {
          if (s) out.push(s.toLowerCase());
        }
      }
    }
  }
  return out;
}

function tokenizeCjkRun(run, includeSingles = true) {
  const tokens = [];
  const len = run.length;
  if (len === 1) {
    tokens.push(run);
    return tokens;
  }
  for (let i = 0; i < len - 1; i += 1) {
    tokens.push(run.slice(i, i + 2));
  }
  if (includeSingles) {
    // Emit unique single chars per run so single-char queries still match without inflating BM25 TF excessively.
    const seen = new Set();
    for (let i = 0; i < len; i += 1) {
      const ch = run[i];
      if (!seen.has(ch)) {
        seen.add(ch);
        tokens.push(ch);
      }
    }
  }
  return tokens;
}

/**
 * Pre-tokenize text into a whitespace-separated shadow string safe for SQLite FTS5
 * configured with `tokenize="unicode61 tokenchars '_'"`.
 */
export function tokenizeForIndex(text) {
  const s = typeof text === "string" ? text : String(text ?? "");
  if (!s.trim()) return "";
  const out = [];

  for (const match of s.matchAll(CJK_RUN_RE)) {
    const run = match[0];
    const parts = tokenizeCjkRun(run, true);
    for (const p of parts) out.push(p);
  }

  for (const match of s.matchAll(CODE_TOKEN_RE)) {
    const raw = match[0];
    // Preserve compound path/code identifiers with normalized underscore form as well as split parts
    if (/[-./:]/.test(raw)) {
      const joined = raw.toLowerCase().replace(/[-./:]+/g, "_").replace(/^_+|_+$/g, "");
      if (joined) out.push(joined);
      for (const piece of raw.split(/[-./:]+/)) {
        if (!piece) continue;
        for (const t of splitCamelAndSnake(piece)) out.push(t);
      }
    } else {
      for (const t of splitCamelAndSnake(raw)) out.push(t);
    }
  }

  return out.join(" ");
}

function safeFtsLiteral(tok) {
  const clean = String(tok || "").replace(/[^a-z0-9_\u4e00-\u9fff\u3400-\u4dbf]/gi, "").toLowerCase();
  return clean ? `"${clean}"` : "";
}

/**
 * Convert a raw user or model query string into safe FTS5 MATCH expressions.
 * Returns `{ strict, relaxed, clauses, terms }` so callers can run exact matching first
 * and smoothly relax only when recall is sparse.
 */
export function buildFtsQuery(rawQuery) {
  const s = typeof rawQuery === "string" ? rawQuery.trim() : "";
  if (!s) return { strict: "", relaxed: "", clauses: [], terms: [] };

  const strictClauses = [];
  const relaxedTerms = new Set();
  const terms = new Set();

  // Split query into natural segments preserving CJK runs and code/english tokens
  const segments = s.match(/[\u4e00-\u9fff\u3400-\u4dbf]+|[A-Za-z0-9_]+(?:[-./:][A-Za-z0-9_]+)*/g) || [];

  for (const seg of segments) {
    if (/^[\u4e00-\u9fff\u3400-\u4dbf]+$/.test(seg)) {
      terms.add(seg);
      if (seg.length === 1) {
        if (!STOP_WORDS.has(seg)) {
          const lit = safeFtsLiteral(seg);
          if (lit) {
            strictClauses.push(lit);
            relaxedTerms.add(lit);
          }
        }
        continue;
      }
      const bigrams = [];
      for (let i = 0; i < seg.length - 1; i += 1) {
        const bg = seg.slice(i, i + 2);
        bigrams.push(bg);
        terms.add(bg);
      }
      const lits = [...new Set(bigrams.map(safeFtsLiteral).filter(Boolean))];
      for (const lit of lits) relaxedTerms.add(lit);
      if (lits.length === 1) {
        strictClauses.push(lits[0]);
      } else if (lits.length <= 5) {
        strictClauses.push(`(${lits.join(" AND ")})`);
      } else if (lits.length > 5) {
        // Long unsegmented Chinese phrase: allow partial bigram match inside the clause
        strictClauses.push(`(${lits.join(" OR ")})`);
      }
      continue;
    }

    // English / code token
    const lowerFull = seg.toLowerCase();
    if (lowerFull.length === 1 && !/[0-9]/.test(lowerFull)) continue;
    if (STOP_WORDS.has(lowerFull)) continue;

    terms.add(lowerFull);
    const subOptions = new Set();
    const normJoined = lowerFull.replace(/[-./:]+/g, "_").replace(/^_+|_+$/g, "");
    if (normJoined) {
      const lit = safeFtsLiteral(normJoined);
      if (lit) {
        subOptions.add(lit);
        relaxedTerms.add(lit);
      }
    }

    const parts = [];
    for (const piece of seg.split(/[-./:]+/)) {
      if (!piece) continue;
      for (const t of splitCamelAndSnake(piece)) {
        if (t && t.length >= 2 && !STOP_WORDS.has(t)) {
          parts.push(t);
          terms.add(t);
        }
      }
    }
    const uniqueParts = [...new Set(parts)].filter((p) => p !== normJoined);
    for (const p of uniqueParts) {
      const lit = safeFtsLiteral(p);
      if (lit) relaxedTerms.add(lit);
    }

    if (uniqueParts.length >= 2) {
      const andExpr = `(${uniqueParts.map(safeFtsLiteral).filter(Boolean).join(" AND ")})`;
      subOptions.add(andExpr);
    } else if (uniqueParts.length === 1) {
      const lit = safeFtsLiteral(uniqueParts[0]);
      if (lit) subOptions.add(lit);
    }

    const optList = [...subOptions];
    if (optList.length === 1) {
      strictClauses.push(optList[0]);
    } else if (optList.length > 1) {
      strictClauses.push(`(${optList.join(" OR ")})`);
    }
  }

  const strict = strictClauses.length === 0
    ? ""
    : strictClauses.length === 1
      ? strictClauses[0]
      : strictClauses.join(" AND ");
  const relaxedList = [...relaxedTerms];
  const relaxed = relaxedList.length === 0 ? "" : relaxedList.join(" OR ");

  return {
    strict,
    relaxed,
    clauses: strictClauses,
    terms: [...terms],
  };
}

/** Extract normalized query terms for tree matching and graph seed lookup. */
export function extractQueryTerms(rawQuery) {
  return buildFtsQuery(rawQuery).terms;
}
