/**
 * Deterministic 4-stage context hygiene & Prefix-Safe envelope builder (`cortex/context-hygiene.mjs`).
 *
 * Implements zero-LLM attention hygiene aligned with Prefix Caching & CTM Gaze:
 *  1. `externalizeLargeOutput`: spills oversized tool output to `tape/blobs/<file_id>.txt`, leaves 1-line pointer.
 *  2. `maskOldToolOutputs`: cache-preserving batch Observation Masking (waits until minBatchTokens before mutating).
 *  3. `buildPrefixSafeEnvelope`: assembles frozen static prefix (< 800 tokens, zero timestamps) + exempt invariants slot.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile, estimateTokens, sha256 } from "./fs-utils.mjs";

const DEFAULT_EXTERNALIZE_THRESHOLD_CHARS = 4000;
const DEFAULT_MIN_BATCH_TOKENS = 25000;
const DEFAULT_MAX_FROZEN_TOKENS = 800;

function extractPreviewLine(content, maxLen = 120) {
  const lines = String(content || "").replace(/\r\n/g, "\n").split("\n");
  for (const line of lines) {
    const t = line.trim();
    if (!t) continue;
    return t.length <= maxLen ? t : `${t.slice(0, maxLen - 1)}…`;
  }
  return "(空内容)";
}

/**
 * Stage 1: Spill oversized tool output into `<homeDir>/tape/blobs/<file_id>.txt`
 * and return a compact 1-line pointer handle for the conversation window.
 */
export function externalizeLargeOutput({
  homeDir,
  content,
  label = "tool_output",
  thresholdChars = DEFAULT_EXTERNALIZE_THRESHOLD_CHARS,
  source = "tool",
} = {}) {
  const text = typeof content === "string" ? content : String(content ?? "");
  const bytes = Buffer.byteLength(text, "utf8");
  const lineCount = text ? text.replace(/\r\n/g, "\n").split("\n").length : 0;

  if (text.length <= thresholdChars) {
    return {
      externalized: false,
      bytes,
      lineCount,
      text,
      pointer: text,
    };
  }

  if (!homeDir || typeof homeDir !== "string") {
    throw new Error("homeDir is required when externalizing large output");
  }

  const blobsDir = join(homeDir, "tape", "blobs");
  mkdirSync(blobsDir, { recursive: true });

  const safeLabel = String(label || "blob").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "blob";
  const shortHash = sha256(text).slice(0, 8);
  const fileId = `${safeLabel}-${shortHash}-${randomUUID().slice(0, 6)}`;
  const relativePath = `tape/blobs/${fileId}.txt`;
  const blobPath = join(blobsDir, `${fileId}.txt`);

  atomicWriteFile(blobPath, text);
  const firstLine = extractPreviewLine(text, 100);
  const pointer =
    `[外置大输出 file_id=${fileId} | 来源=${source} | ${lineCount}行/${bytes}B | 首行: ${firstLine} | 精读: exo_memory(op="read", path="${relativePath}", lineStart=1, lineEnd=80)]`;

  return {
    externalized: true,
    fileId,
    blobPath,
    relativePath,
    bytes,
    lineCount,
    pointer,
    text: pointer,
  };
}

function isToolOutputMessage(msg) {
  if (!msg || typeof msg !== "object") return false;
  if (msg.pinned === true || msg.invariant === true) return false;
  if (msg.masked === true) return false;
  return msg.role === "tool" || msg.type === "tool_result" || msg.kind === "tool_output";
}

function messageText(msg) {
  if (typeof msg?.content === "string") return msg.content;
  if (Array.isArray(msg?.content)) {
    return msg.content.map((b) => (typeof b === "string" ? b : b?.text || "")).join("\n");
  }
  return String(msg?.content ?? "");
}

/**
 * Stage 3: Cache-preserving Observation Masking.
 * Masks old tool outputs only once cumulative reclaimable tokens reach `minBatchTokens`
 * so KV Prefix Cache is not invalidated on every single turn.
 */
export function maskOldToolOutputs(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecentTurns = Math.max(1, Number(opts.keepRecentTurns ?? 4));
  const minBatchTokens = Math.max(1, Number(opts.minBatchTokens ?? DEFAULT_MIN_BATCH_TOKENS));
  const minMessageTokens = Math.max(20, Number(opts.minMessageTokens ?? 80));

  const cutoff = Math.max(0, list.length - keepRecentTurns);
  const candidateIndices = [];
  let totalCandidateTokens = 0;
  let totalTokensBefore = 0;

  for (let i = 0; i < list.length; i += 1) {
    const msg = list[i];
    const tok = typeof msg?.tokens === "number" ? msg.tokens : estimateTokens(messageText(msg));
    totalTokensBefore += tok;
    if (i < cutoff && isToolOutputMessage(msg) && tok >= minMessageTokens) {
      candidateIndices.push({ index: i, origTokens: tok });
      totalCandidateTokens += tok;
    }
  }

  if (candidateIndices.length === 0 || totalCandidateTokens < minBatchTokens) {
    return {
      masked: false,
      reason: candidateIndices.length === 0 ? "no_maskable_tool_outputs" : "below_cache_batch_threshold",
      maskedCount: 0,
      reclaimableTokens: totalCandidateTokens,
      minBatchTokens,
      savedTokens: 0,
      reductionRatio: 0,
      messages: list.slice(),
    };
  }

  const indexSet = new Map(candidateIndices.map((c) => [c.index, c.origTokens]));
  let savedTokens = 0;
  const nextMessages = list.map((msg, idx) => {
    const origTokens = indexSet.get(idx);
    if (origTokens === undefined) return msg;
    const toolName = msg.toolName || msg.name || "tool";
    const refHint = msg.fileId ? ` file_id=${msg.fileId}` : msg.locator ? ` locator=${msg.locator}` : "";
    const placeholder = `[已遮蔽历史工具输出: ${toolName}${refHint} | 原体积约 ${origTokens} tokens | 按需用 exo_memory(op="read") 回看]`;
    const newTokens = estimateTokens(placeholder);
    savedTokens += Math.max(0, origTokens - newTokens);
    return {
      ...msg,
      content: placeholder,
      masked: true,
      originalTokens: origTokens,
      tokens: newTokens,
    };
  });

  const reductionRatio = totalTokensBefore > 0 ? Number((savedTokens / totalTokensBefore).toFixed(4)) : 0;
  return {
    masked: true,
    reason: "batch_threshold_reached",
    maskedCount: candidateIndices.length,
    reclaimableTokens: totalCandidateTokens,
    minBatchTokens,
    savedTokens,
    reductionRatio,
    messages: nextMessages,
  };
}

function truncateToTokenBudget(text, maxTokens) {
  const s = String(text || "").trim();
  if (!s || maxTokens <= 0) return "";
  if (estimateTokens(s) <= maxTokens) return s;
  const lines = s.split(/\r?\n/);
  const kept = [];
  for (const line of lines) {
    const trial = [...kept, line].join("\n");
    if (estimateTokens(trial) > maxTokens) break;
    kept.push(line);
  }
  if (kept.length > 0) return kept.join("\n").trim();
  // Hard char trim fallback for a single long line
  let lo = 0;
  let hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(s.slice(0, mid)) <= maxTokens) lo = mid;
    else hi = mid - 1;
  }
  return s.slice(0, lo).trim();
}

/**
 * Assemble the Prefix-Safe envelope:
 *  - `frozenPrefix`: static system core + orthogonal tool summary + `canon/identity.md` + `00_INDEX.md`
 *    strictly capped under `maxFrozenTokens` (default 800) with zero timestamps/dynamic slices.
 *  - `invariantsSlot`: dedicated non-compacting slot preventing Retention Inversion.
 */
export function buildPrefixSafeEnvelope({
  homeDir,
  systemCore = "遵循单真值外置皮层原则：按需检索线索卡、按行精读原文，仅用增量演进正面认知。",
  toolSummary = "核心原语：exo_memory(search|read|tree|propose|mark_stale) / exo_exec / exo_bus / exo_organ",
  invariants = [],
  maxFrozenTokens = DEFAULT_MAX_FROZEN_TOKENS,
} = {}) {
  const identityPath = homeDir ? join(homeDir, "cortex", "canon", "identity.md") : "";
  const worldMapPath = homeDir ? join(homeDir, "cortex", "00_INDEX.md") : "";

  const rawIdentity = identityPath && existsSync(identityPath) ? readFileSync(identityPath, "utf8").trim() : "";
  const rawWorldMap = worldMapPath && existsSync(worldMapPath) ? readFileSync(worldMapPath, "utf8").trim() : "";

  const headerPart = [systemCore.trim(), toolSummary.trim()].filter(Boolean).join("\n");
  const headerTokens = estimateTokens(headerPart);
  const remaining = Math.max(80, maxFrozenTokens - headerTokens - 24);
  const identityBudget = Math.floor(remaining * 0.5);
  const mapBudget = Math.max(40, remaining - identityBudget);

  const identityBlock = truncateToTokenBudget(rawIdentity, identityBudget);
  const worldMapBlock = truncateToTokenBudget(rawWorldMap, mapBudget);

  const parts = [];
  if (headerPart) parts.push(headerPart);
  if (identityBlock) parts.push(`## Canon Identity\n${identityBlock}`);
  if (worldMapBlock) parts.push(`## World Map (L0)\n${worldMapBlock}`);

  let frozenPrefix = parts.join("\n\n").trim();
  if (estimateTokens(frozenPrefix) >= maxFrozenTokens) {
    frozenPrefix = truncateToTokenBudget(frozenPrefix, maxFrozenTokens - 1);
  }
  const frozenTokens = estimateTokens(frozenPrefix);
  const frozenHash = sha256(frozenPrefix);

  const normalizedInvariants = Array.isArray(invariants)
    ? invariants
        .map((item) => {
          if (typeof item === "string" && item.trim()) {
            return { text: item.trim(), exemptFromCompaction: true };
          }
          if (item && typeof item === "object" && typeof item.text === "string" && item.text.trim()) {
            return { ...item, text: item.text.trim(), exemptFromCompaction: true };
          }
          return null;
        })
        .filter(Boolean)
    : [];

  return {
    ok: true,
    frozenPrefix,
    frozenTokens,
    maxFrozenTokens,
    withinBudget: frozenTokens < maxFrozenTokens,
    frozenHash,
    invariantsSlot: {
      exemptFromCompaction: true,
      count: normalizedInvariants.length,
      items: normalizedInvariants,
    },
    sections: {
      hasIdentity: Boolean(identityBlock),
      hasWorldMap: Boolean(worldMapBlock),
    },
  };
}
