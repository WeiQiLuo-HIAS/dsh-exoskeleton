/**
 * Deterministic 4-stage context hygiene & Prefix-Safe envelope builder (`cortex/context-hygiene.mjs`).
 * Pure Node ESM, zero external dependencies, strictly <= 350 LOC.
 *
 *  Stage 1 (`externalizeLargeOutput`): spills oversized output to `tape/blobs/<file_id>.txt`, returns 1-line summary + file_id.
 *  Stage 2 (`clearOldThinking`): deterministically strips thinking/reasoning older than recent N turns.
 *  Stage 3 (`maskOldToolOutputs`): cache-preserving batch observation masking (waits until minBatchTokens).
 *  Stage 4 (`buildCleanLoopHandoff`): synthesizes clean-loop handoff packet with goal, invariants, facts, next actions & tape anchor.
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { atomicWriteFile, estimateTokens, sha256 } from "./fs-utils.mjs";

const DEFAULT_EXTERNALIZE_THRESHOLD_CHARS = 4000;
const DEFAULT_MIN_BATCH_TOKENS = 25000;
const DEFAULT_MAX_FROZEN_TOKENS = 800;
const BLOB_ID_RE = /^[a-zA-Z0-9_-]{3,80}$/;
const THINKING_TAG_RE = /<(?:thinking|thought|reasoning)>[\s\S]*?<\/(?:thinking|thought|reasoning)>/gi;

function extractPreviewLine(content, maxLen = 120) {
  for (const line of String(content || "").replace(/\r\n/g, "\n").split("\n")) {
    const t = line.trim();
    if (t) return t.length <= maxLen ? t : `${t.slice(0, maxLen - 1)}…`;
  }
  return "(空内容)";
}

/** Stage 1: Spill oversized tool output into `<homeDir>/tape/blobs/<file_id>.txt`. */
export function externalizeLargeOutput({ homeDir, content, label = "tool_output", thresholdChars = DEFAULT_EXTERNALIZE_THRESHOLD_CHARS, source = "tool" } = {}) {
  const text = typeof content === "string" ? content : String(content ?? "");
  const bytes = Buffer.byteLength(text, "utf8");
  const lineCount = text ? text.replace(/\r\n/g, "\n").split("\n").length : 0;
  if (text.length <= thresholdChars) return { externalized: false, bytes, lineCount, text, pointer: text };
  if (!homeDir || typeof homeDir !== "string") throw new Error("homeDir is required when externalizing large output");
  const blobsDir = join(homeDir, "tape", "blobs");
  mkdirSync(blobsDir, { recursive: true });
  const safeLabel = String(label || "blob").replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 24) || "blob";
  const fileId = `${safeLabel}-${sha256(text).slice(0, 8)}-${randomUUID().slice(0, 6)}`;
  const relativePath = `tape/blobs/${fileId}.txt`;
  const blobPath = join(blobsDir, `${fileId}.txt`);
  atomicWriteFile(blobPath, text);
  const pointer = `[外置大输出 file_id=${fileId} | 来源=${source} | ${lineCount}行/${bytes}B | 首行: ${extractPreviewLine(text, 100)} | 精读: exo_memory(op="read", path="${relativePath}", lineStart=1, lineEnd=80)]`;
  return { externalized: true, fileId, blobPath, relativePath, bytes, lineCount, pointer, text: pointer };
}

/** Safely read an externalized blob by `fileId` with bounded line/char slicing. */
export function readExternalizedBlob({ homeDir, fileId, lineStart = 1, lineEnd, maxChars = 16000 } = {}) {
  const cleanId = String(fileId || "").trim().replace(/\.txt$/i, "");
  if (!BLOB_ID_RE.test(cleanId)) return { ok: false, status: 400, error: "无效的 file_id，仅允许字母、数字、下划线与连字符" };
  if (!homeDir || typeof homeDir !== "string") return { ok: false, status: 500, error: "homeDir is required" };
  const fullPath = join(homeDir, "tape", "blobs", `${cleanId}.txt`);
  if (!existsSync(fullPath)) return { ok: false, status: 404, error: `未找到外置输出文件：${cleanId}` };
  const raw = readFileSync(fullPath, "utf8");
  const lines = raw.replace(/\r\n/g, "\n").split("\n");
  const totalLines = lines.length;
  const start = Math.max(1, Math.min(totalLines, Math.floor(Number(lineStart) || 1)));
  const end = Math.max(start, Math.min(totalLines, Math.floor(Number(lineEnd) || Math.min(totalLines, start + 199))));
  const cap = Math.max(200, Math.min(64000, Math.floor(Number(maxChars) || 16000)));
  let slice = lines.slice(start - 1, end).join("\n");
  const truncated = slice.length > cap;
  if (truncated) slice = slice.slice(0, cap);
  return { ok: true, fileId: cleanId, path: `tape/blobs/${cleanId}.txt`, lineStart: start, lineEnd: end, totalLines, bytes: Buffer.byteLength(raw, "utf8"), truncated, content: slice };
}

function isToolOutputMessage(msg) {
  if (!msg || typeof msg !== "object" || msg.pinned === true || msg.invariant === true || msg.masked === true) return false;
  return msg.role === "tool" || msg.type === "tool_result" || msg.kind === "tool_output";
}

function messageText(msg) {
  if (typeof msg?.content === "string") return msg.content;
  if (Array.isArray(msg?.content)) return msg.content.map((b) => (typeof b === "string" ? b : b?.text || b?.thinking || "")).join("\n");
  return String(msg?.content ?? "");
}

function messageTotalTokens(msg) {
  if (typeof msg?.tokens === "number") return msg.tokens;
  const extra = [msg?.thinking, msg?.reasoning, msg?.reasoning_content].filter((v) => typeof v === "string" && v).join("\n");
  return estimateTokens(`${messageText(msg)}\n${extra}`);
}

/** Stage 2: Deterministically clear old thinking/reasoning blocks older than recent `keepRecentTurns`. */
export function clearOldThinking(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecentTurns = Math.max(1, Math.floor(Number(opts.keepRecentTurns ?? 4)));
  const cutoff = Math.max(0, list.length - keepRecentTurns);
  let totalTokensBefore = 0, savedTokens = 0, clearedCount = 0;

  const nextMessages = list.map((msg, idx) => {
    totalTokensBefore += messageTotalTokens(msg);
    if (idx >= cutoff || !msg || typeof msg !== "object" || msg.pinned === true || msg.invariant === true) return msg;
    let touched = false, savedHere = 0;
    const clone = { ...msg };
    for (const field of ["thinking", "reasoning", "reasoning_content"]) {
      if (typeof clone[field] === "string" && clone[field].trim()) {
        savedHere += estimateTokens(clone[field]);
        delete clone[field];
        touched = true;
      }
    }
    if (Array.isArray(clone.content)) {
      const kept = [];
      for (const blk of clone.content) {
        if (blk && typeof blk === "object" && (blk.type === "thinking" || blk.type === "reasoning")) {
          savedHere += estimateTokens(String(blk.thinking || blk.text || ""));
          touched = true;
        } else kept.push(blk);
      }
      if (touched) clone.content = kept;
    } else if (typeof clone.content === "string" && THINKING_TAG_RE.test(clone.content)) {
      THINKING_TAG_RE.lastIndex = 0;
      const stripped = clone.content.replace(THINKING_TAG_RE, "").trim();
      const diff = Math.max(0, estimateTokens(clone.content) - estimateTokens(stripped));
      if (diff > 0 || stripped !== clone.content) { savedHere += diff; clone.content = stripped; touched = true; }
    }
    if (!touched) return msg;
    clearedCount += 1;
    savedTokens += savedHere;
    clone.thinkingCleared = true;
    if (typeof clone.tokens === "number") clone.tokens = Math.max(0, clone.tokens - savedHere);
    return clone;
  });

  const reductionRatio = totalTokensBefore > 0 ? Number((savedTokens / totalTokensBefore).toFixed(4)) : 0;
  return { cleared: clearedCount > 0, clearedCount, keepRecentTurns, savedTokens, reductionRatio, messages: nextMessages };
}

/** Stage 3: Cache-preserving Observation Masking (waits until minBatchTokens before mutating). */
export function maskOldToolOutputs(messages = [], opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const keepRecentTurns = Math.max(1, Number(opts.keepRecentTurns ?? 4));
  const minBatchTokens = Math.max(1, Number(opts.minBatchTokens ?? DEFAULT_MIN_BATCH_TOKENS));
  const minMessageTokens = Math.max(20, Number(opts.minMessageTokens ?? 80));
  const cutoff = Math.max(0, list.length - keepRecentTurns);
  const candidateIndices = [];
  let totalCandidateTokens = 0, totalTokensBefore = 0;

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
      masked: false, reason: candidateIndices.length === 0 ? "no_maskable_tool_outputs" : "below_cache_batch_threshold",
      maskedCount: 0, reclaimableTokens: totalCandidateTokens, minBatchTokens, savedTokens: 0, reductionRatio: 0, messages: list.slice(),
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
    return { ...msg, content: placeholder, masked: true, originalTokens: origTokens, tokens: newTokens };
  });

  const reductionRatio = totalTokensBefore > 0 ? Number((savedTokens / totalTokensBefore).toFixed(4)) : 0;
  return { masked: true, reason: "batch_threshold_reached", maskedCount: candidateIndices.length, reclaimableTokens: totalCandidateTokens, minBatchTokens, savedTokens, reductionRatio, messages: nextMessages };
}

function normalizeStrList(raw, limit = 16) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const s = typeof item === "string" ? item.trim() : (item && typeof item === "object" && typeof item.text === "string" ? item.text.trim() : "");
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}

/** Stage 4: Build Clean-Loop Handoff packet stripping noisy process exploration while keeping tape trace anchor. */
export function buildCleanLoopHandoff({ goal = "", invariants = [], confirmedFacts = [], nextActions = [], openQuestions = [], domain = "general", sessionId = "", tapeAnchorId = "", appendTapeFn = null } = {}) {
  const cleanGoal = String(goal || "").trim();
  if (!cleanGoal) throw new Error("goal is required to build clean-loop handoff");
  const cleanInvariants = normalizeStrList(invariants, 12);
  const cleanFacts = normalizeStrList(confirmedFacts, 16);
  const cleanNext = normalizeStrList(nextActions, 10);
  const cleanOpen = normalizeStrList(openQuestions, 8);
  const handoffId = `handoff-${Date.now()}-${randomUUID().slice(0, 6)}`;
  const createdAt = new Date().toISOString();

  let tapeAnchor = tapeAnchorId ? { eventId: String(tapeAnchorId), tapeFile: "" } : null;
  if (!tapeAnchor && typeof appendTapeFn === "function") {
    const tapeSummary = `切窗交接 [${handoffId}] 目标：${cleanGoal}${cleanFacts.length ? ` | 已确认：${cleanFacts.slice(0, 3).join("；")}` : ""}${cleanNext.length ? ` | 下一步：${cleanNext.slice(0, 2).join("；")}` : ""}`;
    const appended = appendTapeFn({ id: handoffId, source: "context-hygiene", domain: String(domain || "general"), sessionId: String(sessionId || handoffId), text: tapeSummary, recordedAt: createdAt });
    if (appended?.ok) tapeAnchor = { eventId: appended.event?.id || handoffId, tapeFile: appended.tapeFile || "" };
  }

  const sections = [`# 洁净重算切窗包 (${handoffId})`, "", "## 当前目标", cleanGoal];
  if (cleanInvariants.length) sections.push("", "## 不可变红线（禁止压缩改写）", ...cleanInvariants.map((x) => `- ${x}`));
  if (cleanFacts.length) sections.push("", "## 已确认事实", ...cleanFacts.map((x) => `- ${x}`));
  if (cleanNext.length) sections.push("", "## 下一步动作", ...cleanNext.map((x, i) => `${i + 1}. ${x}`));
  if (cleanOpen.length) sections.push("", "## 待决事项", ...cleanOpen.map((x) => `- ${x}`));
  if (tapeAnchor) sections.push("", "## 历史溯源锚点", `- tape_event_id: ${tapeAnchor.eventId}${tapeAnchor.tapeFile ? ` (${tapeAnchor.tapeFile})` : ""}`);
  const handoffPrompt = `${sections.join("\n")}\n`;
  return {
    ok: true, handoffId, createdAt, goal: cleanGoal,
    invariants: cleanInvariants.map((text) => ({ text, exemptFromCompaction: true })),
    confirmedFacts: cleanFacts, nextActions: cleanNext, openQuestions: cleanOpen,
    tapeAnchor, handoffPrompt, estimatedTokens: estimateTokens(handoffPrompt),
  };
}

/** Run Stages 1 -> 2 -> 3 deterministically over a message window and return savings report. */
export function runContextHygiene({ homeDir, messages = [], externalizeThresholdChars = DEFAULT_EXTERNALIZE_THRESHOLD_CHARS, keepRecentTurns = 4, minBatchTokens = DEFAULT_MIN_BATCH_TOKENS, minMessageTokens = 80, includePrefixEnvelope = false, invariants = [] } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const blobs = [];
  let stage1Saved = 0;

  const afterStage1 = list.map((msg, idx) => {
    if (!isToolOutputMessage(msg) || typeof msg.content !== "string" || msg.content.length <= externalizeThresholdChars) return msg;
    const ext = externalizeLargeOutput({ homeDir, content: msg.content, label: msg.toolName || msg.name || `tool_${idx}`, thresholdChars: externalizeThresholdChars, source: msg.toolName || msg.name || "tool" });
    if (!ext.externalized) return msg;
    const beforeTok = typeof msg.tokens === "number" ? msg.tokens : estimateTokens(msg.content);
    const afterTok = estimateTokens(ext.pointer);
    stage1Saved += Math.max(0, beforeTok - afterTok);
    blobs.push({ index: idx, fileId: ext.fileId, path: ext.relativePath, bytes: ext.bytes, lineCount: ext.lineCount });
    return { ...msg, content: ext.pointer, fileId: ext.fileId, locator: ext.relativePath, tokens: afterTok };
  });

  const stage2 = clearOldThinking(afterStage1, { keepRecentTurns });
  const stage3 = maskOldToolOutputs(stage2.messages, { keepRecentTurns, minBatchTokens, minMessageTokens });
  const prefixEnvelope = includePrefixEnvelope ? buildPrefixSafeEnvelope({ homeDir, invariants }) : undefined;
  return {
    ok: true,
    stage1: { externalizedCount: blobs.length, savedTokens: stage1Saved, blobs },
    stage2: { cleared: stage2.cleared, clearedCount: stage2.clearedCount, savedTokens: stage2.savedTokens, reductionRatio: stage2.reductionRatio },
    stage3: { masked: stage3.masked, reason: stage3.reason, maskedCount: stage3.maskedCount, savedTokens: stage3.savedTokens, reductionRatio: stage3.reductionRatio },
    totalSavedTokens: stage1Saved + stage2.savedTokens + stage3.savedTokens,
    messages: stage3.messages,
    ...(prefixEnvelope ? { prefixEnvelope } : {}),
  };
}

function truncateToTokenBudget(text, maxTokens) {
  const s = String(text || "").trim();
  if (!s || maxTokens <= 0) return "";
  if (estimateTokens(s) <= maxTokens) return s;
  const kept = [];
  for (const line of s.split(/\r?\n/)) {
    if (estimateTokens([...kept, line].join("\n")) > maxTokens) break;
    kept.push(line);
  }
  if (kept.length > 0) return kept.join("\n").trim();
  let lo = 0, hi = s.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (estimateTokens(s.slice(0, mid)) <= maxTokens) lo = mid; else hi = mid - 1;
  }
  return s.slice(0, lo).trim();
}

/** Assemble the Prefix-Safe envelope (< 800 frozen tokens, zero timestamps) + exempt invariants slot. */
export function buildPrefixSafeEnvelope({
  homeDir,
  systemCore = "遵循单真值本地记忆原则：按需检索线索卡、按行精读原文，仅用增量演进正面认知。",
  toolSummary = "核心原语：exo_memory(search|read|tree|propose|mark_stale) / exo_exec / exo_bus / exo_organ",
  invariants = [],
  maxFrozenTokens = DEFAULT_MAX_FROZEN_TOKENS,
} = {}) {
  const identityPath = homeDir ? join(homeDir, "cortex", "canon", "identity.md") : "";
  const worldMapPath = homeDir ? join(homeDir, "cortex", "00_INDEX.md") : "";
  const rawIdentity = identityPath && existsSync(identityPath) ? readFileSync(identityPath, "utf8").trim() : "";
  const rawWorldMap = worldMapPath && existsSync(worldMapPath) ? readFileSync(worldMapPath, "utf8").trim() : "";
  const headerPart = [systemCore.trim(), toolSummary.trim()].filter(Boolean).join("\n");
  const remaining = Math.max(80, maxFrozenTokens - estimateTokens(headerPart) - 24);
  const identityBudget = Math.floor(remaining * 0.5);
  const identityBlock = truncateToTokenBudget(rawIdentity, identityBudget);
  const worldMapBlock = truncateToTokenBudget(rawWorldMap, Math.max(40, remaining - identityBudget));

  const parts = [];
  if (headerPart) parts.push(headerPart);
  if (identityBlock) parts.push(`## Canon Identity\n${identityBlock}`);
  if (worldMapBlock) parts.push(`## World Map (L0)\n${worldMapBlock}`);
  let frozenPrefix = parts.join("\n\n").trim();
  if (estimateTokens(frozenPrefix) >= maxFrozenTokens) frozenPrefix = truncateToTokenBudget(frozenPrefix, maxFrozenTokens - 1);
  const frozenTokens = estimateTokens(frozenPrefix);
  const normalizedInvariants = Array.isArray(invariants)
    ? invariants.map((item) => (typeof item === "string" && item.trim() ? { text: item.trim(), exemptFromCompaction: true } : (item && typeof item === "object" && typeof item.text === "string" && item.text.trim() ? { ...item, text: item.text.trim(), exemptFromCompaction: true } : null))).filter(Boolean)
    : [];

  return {
    ok: true, frozenPrefix, frozenTokens, maxFrozenTokens, withinBudget: frozenTokens < maxFrozenTokens,
    frozenHash: sha256(frozenPrefix),
    invariantsSlot: { exemptFromCompaction: true, count: normalizedInvariants.length, items: normalizedInvariants },
    sections: { hasIdentity: Boolean(identityBlock), hasWorldMap: Boolean(worldMapBlock) },
  };
}
