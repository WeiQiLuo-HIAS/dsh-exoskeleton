/**
 * Host-neutral native mobile API routes (`daemon/mobile-host-routes.mjs`).
 * Connects native mobile clients to the desktop Exoskeleton engine and dispatches across
 * online hosts (DSH, Antigravity ConversationService via memory-only creds, or RPC bridges).
 * Pure Node ESM, zero external dependencies, strictly <= 320 LOC.
 */
import { explicitHostReply, hasSelection, requestedExecution, validateHostSelection } from "./host-execution.mjs";
import { cleanUserInputText } from "./ag-visible-message.mjs";
import { duringRead } from "./mobile-workspace-read.mjs";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import http from "node:http";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { mobileReceiver, receiverHost, mergeMobileSessions, originalRequired, selectedMobileHistory } from "./mobile-project-receiver.mjs";
import { createHash, randomUUID } from "node:crypto";
import { sendMaterialOnce } from "./session-material.mjs";
import { codexHost, codexPairRequired, codexReadCommand, listMobileCodex, mobileCodexHistory, mobileCodexTurn, preflightCodexMaterial } from "./mobile-codex-target.mjs";
import { checkMobileReceipt, mobileReceipt, resolveMobileTarget, sameProject, standaloneAg } from "./mobile-session-target.mjs";
import { historyTurnReader, mobileTurnIdentity, readMobileTurn, sendMobileTurn, supportsMobileTurns, unavailableTurn } from "./mobile-turn-route.mjs";
import { filterHumanVisibleWorkspaces, resolveHumanProjectName, sanitizeHumanSessionTitle, workspacePathKey } from "./workspace-display.mjs";
import { listPushedPreviews, registerSessionPreviewWorkspaces } from "./mobile-file-share.mjs";
import { enrichAssistantMessagesWithAttachments } from "./mobile-session-media.mjs";
import { cleanStr as cleanStrShared, sameWorkspace } from "../core/shared-text-ws.mjs";
import { runEnvironmentProbe } from "./env-probe.mjs";
import { buildUpdateAvailablePayload, pushVerifiedUpdateViaAdb } from "./mobile-update.mjs";
import { compareMobileDevices, isEmulatorDevice } from "./mobile-relay.mjs";
import { checkLocalDaemonAccess } from "./server-helpers.mjs";

const APPROVAL_REGISTRY_KEY = Symbol.for("dsh-workbench-v2.remote-approval-registry");
const DEFAULT_TIMEOUT_MS = 15_000, MIN_TIMEOUT_MS = 500, MAX_TIMEOUT_MS = 45_000;
const MAX_AGY_ACTIVITIES = 32, MAX_APPROVAL_HISTORY = 32, MAX_RESOLVED_HISTORY = 20;
const MAX_AGY_LIST_PAGE_SIZE = 50;
const MAX_MOBILE_VISIBLE_SESSIONS = 60;
const MAX_TITLE_CACHE_ENTRIES = 60;
const MAX_TITLE_CACHE_BYTES = 32 * 1024;
const MAX_TITLE_CACHE_READ_BYTES = 128 * 1024;
const MAX_KNOWN_SUBAGENT_IDS = 120;
const MAX_BRAIN_SCAN_DIRS = 40;
const MAX_BRAIN_STAT_CANDIDATES = 4000;
const BRAIN_HEADER_READ_BYTES = 48 * 1024;
const MAX_BRAIN_SAMPLE_LINES = 24;
const BRAIN_SCAN_BUDGET_MS = 220;
const MAX_BRAIN_ENTRY_CACHE = 2048;
const brainEntryCache = new Map();
const brainScanCursorByDir = new Map();
const BRAIN_SUBAGENT_ID_KEYS = [
  "parentConversationId",
  "parent_conversation_id",
  "parentSessionId",
  "parent_session_id",
  "subagentId",
  "subagent_id",
  "subagentType",
  "subagent_type",
  "subagentRole",
  "subagent_role",
];
const BRAIN_ROOT_AGENT_TYPES = new Set(["primary", "root", "main"]);
const BRAIN_USER_SOURCES = new Set(["", "USER_EXPLICIT", "USER", "HUMAN"]);
const APPROVE_WORDS = new Set(["approve", "approved", "allow", "yes", "ok", "1", "同意", "允许", "确认", "通过"]);
const REJECT_WORDS = new Set(["reject", "rejected", "deny", "no", "2", "拒绝", "取消", "不同意"]);
const EDGE_TASK_KINDS = new Set(["ocr", "image_prep", "doc_extract", "app_inspect", "local_assistant"]);
const EDGE_TASK_ID_RE = /^[a-zA-Z0-9._:-]{1,96}$/;
const EDGE_DEVICE_ID_RE = /^[a-zA-Z0-9._:@-]{1,80}$/;
const EDGE_TASK_DEFAULT_TIMEOUT_MS = 60_000;
const EDGE_TASK_MIN_TIMEOUT_MS = 1_000;
const EDGE_TASK_MAX_TIMEOUT_MS = 300_000;
const EDGE_TASK_MAX_WAIT_MS = 25_000;
const EDGE_TASK_MAX_QUEUE = 128;
const EDGE_TASK_MAX_PAYLOAD_BYTES = 2 * 1024 * 1024;
const EDGE_TASK_FINAL_STATES = new Set(["completed", "failed", "expired", "late_completed", "late_failed"]);
const MAX_CREATE_TEXT_CHARS = 20_000;
const ANTIGRAVITY_MODEL_OPTIONS = Object.freeze([
  Object.freeze({ id: "flash_lite", label: "Flash Lite (极速)" }),
  Object.freeze({ id: "flash", label: "Flash (均衡快速)" }),
  Object.freeze({ id: "pro", label: "Pro (深度推理)" }),
  Object.freeze({ id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" }),
  Object.freeze({ id: "gemini-4-neon-high", label: "Gemini Neon (High)" }),
]);
const CREATE_UNSUPPORTED_SELECTION_KEYS = new Set([
  "sessionmode", "accountscope",
  "tier", "effort", "reasoning", "reasoninglevel", "reasoningeffort", "modelreasoningeffort",
  "thinking", "thinkinglevel", "thinkingbudget", "thinkingeffort", "servicetier", "modeltier",
  "thoughtlevel", "reasoningbudget", "thinkingmode", "modelconfig", "thinkingconfig",
  "reasoningconfig", "reasoningtier", "thinkingtier", "modelprofile", "profile", "modelsettings",
  "generationconfig", "reasoningsettings", "generationconfigthinkingconfig",
  "modelid", "modelname", "requestedmodel", "actualmodel", "modeleffort",
]);
const BARE_WIN_PATH_RE = /^[A-Za-z]:[\\/][^\r\n]*$/;
const BARE_POSIX_PATH_RE = /^\/(?:Users|home|var|tmp|mnt|opt)(?:\/[^\r\n]*)?$/;
const NATURAL_PROSE_HINT_RE = /[，。！？；：（）【】、]|(?:\s+(?:is|are|was|were|has|have|had|the|and|for|with|from|to|in|on|of|fix|fixed|update|updated|add|added|check|run|running|build|test)\s+)/i;

function isBareFsPathSummary(raw) {
  const s = typeof raw === "string" ? raw.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";
  if (!s) return false;
  if (!BARE_WIN_PATH_RE.test(s) && !BARE_POSIX_PATH_RE.test(s)) return false;
  if (NATURAL_PROSE_HINT_RE.test(s)) return false;
  if (/\s+[\u4e00-\u9fff]/.test(s)) return false;
  return true;
}

function sanitizeModelOptions(rawModels, limit = 32) {
  if (!Array.isArray(rawModels)) return [];
  const out = [];
  const seen = new Set();
  for (const m of rawModels) {
    if (!m) continue;
    const isStr = typeof m === "string";
    const id = cleanStr(isStr ? m : (m.id || m.model), 100);
    if (!id) continue;
    const provider = isStr ? "" : cleanStr(m.provider || m.providerId || m.providerName || "", 80);
    const dedupKey = `${provider.toLowerCase()}::${id.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const label = isStr ? id : cleanStr(m.label || m.name || id, 120);
    out.push({ id, label, ...(provider ? { provider } : {}) });
    if (out.length >= limit) break;
  }
  return out;
}

function isValidCreateWorkspacePath(rawWs) {
  if (typeof rawWs !== "string") return false;
  const ws = rawWs.trim();
  if (!ws || ws.length > 400) return false;
  if (/[\x00-\x1f\x7f]/.test(ws)) return false;
  if (/^\\\\/.test(ws) || /^\/\/[^/]/.test(ws)) return false;
  if (ws.split(/[\\/]+/).includes("..")) return false;
  if (!isAbsolute(ws) && !/^[A-Za-z]:[\\/]/.test(ws)) return false;
  return true;
}

const cleanStr = (v, max = 240) => cleanStrShared(v, max);
const cleanSingleLine = (v, max = 140) => {
  const s = typeof v === "string" ? v.replace(/[\r\n\t]+/g, " ").replace(/\s+/g, " ").trim() : "";
  return s.length > max ? s.slice(0, max) : s;
};
const UUID_RE = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const PLACEHOLDER_TITLE_RE = /^(?:反重力对话|反重力活跃对话(?:（#[0-9a-f]{4,}）)?|反重力\s*[·•]\s*[0-9a-f]{6,8}…[0-9a-f]{4}|[^·•]{1,40}\s*[·•]\s*[0-9a-f]{8}|PreInvocation|PostInvocation|SessionStart|SessionEnd|Stop|SubagentStart|SubagentStop|Notification|UserPromptSubmit|PreToolUse|PostToolUse|NO_TOOL_CALL|heartbeat|未命名对话|未命名会话|未命名|会话)$/i;

function isPlaceholderSessionTitle(raw) {
  const s = cleanSingleLine(raw, 160);
  if (!s) return true;
  if (UUID_RE.test(s)) return true;
  if (PLACEHOLDER_TITLE_RE.test(s)) return true;
  if (/^(?:反重力推理心跳|推理心跳|反重力回合结束|回合结束|heartbeat)(?:\s*[·•\-—:|]\s*.*)?$/i.test(s)) return true;
  return false;
}

function isAntigravitySubagent(conv) {
  if (!conv || typeof conv !== "object") return false;
  return Boolean(cleanStr(conv?.metadata?.parentConversationId || conv?.parentConversationId, 120));
}

function lstatSafeDir(p) {
  try {
    const st = lstatSync(p);
    return !st.isSymbolicLink() && st.isDirectory() ? st : null;
  } catch {
    return null;
  }
}

function lstatSafeFile(p) {
  try {
    const st = lstatSync(p);
    return !st.isSymbolicLink() && st.isFile() && st.nlink === 1 ? st : null;
  } catch {
    return null;
  }
}

function resolveSafeBrainTranscript(brainDir, uuid) {
  if (!brainDir || !UUID_RE.test(uuid)) return null;
  const sessionDir = join(brainDir, uuid);
  if (!lstatSafeDir(sessionDir)) return null;
  const sysDir = join(sessionDir, ".system_generated");
  if (!lstatSafeDir(sysDir)) return null;
  const logsDir = join(sysDir, "logs");
  if (!lstatSafeDir(logsDir)) return null;
  const filePath = join(logsDir, "transcript.jsonl");
  const stat = lstatSafeFile(filePath);
  if (!stat) return null;
  return { filePath, stat };
}

function hasSubagentRowMarkers(row) {
  if (!row || typeof row !== "object" || Array.isArray(row)) return false;
  if (row.subagent === true || row.isSubagent === true || row.is_subagent === true) return true;
  for (const key of BRAIN_SUBAGENT_ID_KEYS) {
    if (typeof row[key] === "string" && row[key].trim()) return true;
    if (row.metadata && typeof row.metadata === "object" && typeof row.metadata[key] === "string" && row.metadata[key].trim()) {
      return true;
    }
  }
  const source = typeof row.source === "string" ? row.source.trim().toUpperCase() : "";
  if (source === "SUBAGENT") return true;
  for (const key of ["agentType", "agent_type"]) {
    const val = row[key];
    if (typeof val === "string" && val.trim() && !BRAIN_ROOT_AGENT_TYPES.has(val.trim().toLowerCase())) {
      return true;
    }
  }
  return false;
}

function extractRawUserInputText(row) {
  if (!row || typeof row !== "object") return "";
  const extract = (val, depth = 0) => {
    if (depth > 3 || val == null) return "";
    if (typeof val === "string") return val;
    if (Array.isArray(val)) {
      const parts = [];
      for (const item of val) {
        const piece = extract(item, depth + 1);
        if (piece && piece.trim()) parts.push(piece);
      }
      return parts.join("\n");
    }
    if (typeof val === "object") {
      if (typeof val.text === "string") return val.text;
      if (typeof val.content === "string") return val.content;
      if (Array.isArray(val.content)) return extract(val.content, depth + 1);
      if (Array.isArray(val.parts)) return extract(val.parts, depth + 1);
      if (Array.isArray(val.items)) return extract(val.items, depth + 1);
    }
    return "";
  };
  for (const field of ["content", "user_input", "userInput", "text"]) {
    if (!Object.prototype.hasOwnProperty.call(row, field)) continue;
    const picked = extract(row[field], 0);
    if (picked && picked.trim()) return picked;
  }
  return "";
}

function looksLikeSubagentDispatchText(rawText) {
  if (typeof rawText !== "string" || !rawText.trim()) return false;
  const trimmed = rawText.trim();
  if (/<subagent_reminder>/i.test(trimmed)) return true;
  if (
    /^The following is a <SYSTEM_MESSAGE> not actually sent by the user/i.test(trimmed)
    && /\[Message\]\s+timestamp=|sender=|priority=/i.test(trimmed)
  ) {
    return true;
  }
  if (/^\[Message\]\s+timestamp=.*?\bsender=/i.test(trimmed)) return true;
  return false;
}

function inspectBrainTranscriptHeader(filePath, fileSize) {
  if (!filePath || !Number.isFinite(fileSize) || fileSize <= 0) return { kind: "empty" };
  const initialRead = Math.min(fileSize, 16 * 1024);
  let fd;
  let bytesRead = 0;
  let buf;
  try {
    fd = openSync(filePath, "r");
    buf = Buffer.allocUnsafe(initialRead);
    bytesRead = readSync(fd, buf, 0, initialRead, 0);
    // Only read up to BRAIN_HEADER_READ_BYTES when first chunk had no complete line
    if (bytesRead === initialRead && fileSize > initialRead && !buf.includes(10)) {
      const expanded = Math.min(fileSize, BRAIN_HEADER_READ_BYTES);
      const big = Buffer.allocUnsafe(expanded);
      buf.copy(big, 0, 0, bytesRead);
      const more = readSync(fd, big, bytesRead, expanded - bytesRead, bytesRead);
      buf = big;
      bytesRead += more;
    }
  } catch {
    return { kind: "empty" };
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch { /* ignore */ }
    }
  }
  if (bytesRead <= 0) return { kind: "empty" };
  const text = buf.subarray(0, bytesRead).toString("utf8");
  const lines = text.split(/\r?\n/);
  // Drop a potentially truncated trailing line when we only sampled the prefix of a larger file
  if (bytesRead < fileSize && lines.length > 1) {
    lines.pop();
  }
  let foundTitle = "";
  let sawSubagentEnvelope = false;
  let parsedCount = 0;
  for (const rawLine of lines) {
    if (parsedCount >= MAX_BRAIN_SAMPLE_LINES) break;
    const trimmedLine = rawLine.trim();
    if (!trimmedLine) continue;
    let row;
    try {
      row = JSON.parse(trimmedLine);
    } catch {
      continue;
    }
    parsedCount += 1;
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    if (hasSubagentRowMarkers(row)) {
      return { kind: "subagent" };
    }
    const type = typeof row.type === "string" ? row.type.trim().toUpperCase() : "";
    if (type === "SYSTEM_MESSAGE") {
      if (!foundTitle && looksLikeSubagentDispatchText(extractRawUserInputText(row))) {
        sawSubagentEnvelope = true;
      }
      continue;
    }
    if (type !== "USER_INPUT") continue;
    const source = typeof row.source === "string" ? row.source.trim().toUpperCase() : "";
    const rawText = extractRawUserInputText(row);
    if (!foundTitle && looksLikeSubagentDispatchText(rawText)) {
      sawSubagentEnvelope = true;
      continue;
    }
    if (!foundTitle && BRAIN_USER_SOURCES.has(source) && rawText) {
      const cleaned = cleanUserInputText(rawText, row);
      if (cleaned) {
        const firstLine = cleaned.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || cleaned;
        const candidate = cleanSingleLine(firstLine, 64);
        if (candidate && !isPlaceholderSessionTitle(candidate)) {
          foundTitle = candidate;
        }
      }
    }
  }
  if (foundTitle) return { kind: "top_level", title: foundTitle };
  if (sawSubagentEnvelope) return { kind: "subagent" };
  return { kind: "empty" };
}

const ABORTED_TRANSCRIPT_STATUSES = new Set(["ERROR", "CANCELLED", "CANCELED", "FAILED", "ABORTED", "STOPPED"]);
const TOOL_RESULT_TRANSCRIPT_TYPES = new Set([
  "GENERIC", "CODE_ACTION", "RUN_COMMAND", "VIEW_FILE",
  "SEARCH_WEB", "LIST_DIRECTORY", "GREP_SEARCH", "READ_URL_CONTENT",
]);
const WAITING_LLM_TRANSCRIPT_TYPES = new Set([
  "USER_INPUT", "SYSTEM_MESSAGE", "EPHEMERAL_MESSAGE", "CHECKPOINT", "CONVERSATION_HISTORY", "ERROR_MESSAGE",
  ...TOOL_RESULT_TRANSCRIPT_TYPES,
]);
const TRANSCRIPT_TAIL_WINDOWS = [32 * 1024, 128 * 1024, 512 * 1024, 2 * 1024 * 1024, 4 * 1024 * 1024];
const TRANSCRIPT_FALLBACK_MAX_SCAN_BYTES = 16 * 1024 * 1024;
const TRANSCRIPT_LIVE_FRESH_MS = 15 * 60 * 1000;
const TRANSCRIPT_WAITING_FRESH_MS = 300_000; // 5 minutes grace window for deep thinking
const HOOK_RUNNING_FRESH_MS = 300_000;
const STOP_IDLE_GUARD_MS = 3_000; // Ignore stale file-flush jitter within 3s of a true Stop
const OFFICIAL_BRAIN_PRODUCTS = ["antigravity", "antigravity-ide", "antigravity-cli"];
const MAX_TRANSCRIPT_FACTS_CACHE = 512;
const transcriptFactsCache = new Map();

function normalizeTranscriptCacheKey(filePath) {
  return process.platform === "win32" ? String(filePath).toLowerCase() : String(filePath);
}

function setTranscriptFactsCache(cacheKey, entry) {
  if (transcriptFactsCache.has(cacheKey)) transcriptFactsCache.delete(cacheKey);
  transcriptFactsCache.set(cacheKey, entry);
  if (transcriptFactsCache.size > MAX_TRANSCRIPT_FACTS_CACHE) {
    const oldest = transcriptFactsCache.keys().next().value;
    if (oldest !== undefined) transcriptFactsCache.delete(oldest);
  }
}

function matchesTranscriptFileSig(cached, fileSize, mtimeMs, ctimeMs, ino) {
  if (!cached || cached.size !== fileSize || cached.mtimeMs !== mtimeMs) return false;
  if (Number.isFinite(ctimeMs)) {
    if (!Number.isFinite(cached.ctimeMs) || cached.ctimeMs !== ctimeMs) return false;
  }
  if (Number.isFinite(ino)) {
    if (!Number.isFinite(cached.ino) || cached.ino !== ino) return false;
  }
  return true;
}

function resolveBrainDirs(explicitDirOrDirs, allowDefault = false) {
  const dirs = [];
  const seen = new Set();
  const push = (d) => {
    if (typeof d !== "string" || !d.trim()) return;
    const trimmed = d.trim();
    const key = process.platform === "win32" ? trimmed.toLowerCase() : trimmed;
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(trimmed);
  };
  if (Array.isArray(explicitDirOrDirs)) {
    for (const d of explicitDirOrDirs) push(d);
  } else if (typeof explicitDirOrDirs === "string" && explicitDirOrDirs.trim()) {
    push(explicitDirOrDirs);
  } else if (allowDefault) {
    for (const prod of OFFICIAL_BRAIN_PRODUCTS) {
      push(join(homedir(), ".gemini", prod, "brain"));
    }
  }
  return dirs;
}

function resolveSafeBrainTranscriptAcrossDirs(brainDirs, uuid) {
  let best = null;
  for (const dir of brainDirs) {
    const loc = resolveSafeBrainTranscript(dir, uuid);
    if (!loc || loc.stat.size <= 0) continue;
    if (!best || loc.stat.mtimeMs > best.stat.mtimeMs) best = loc;
  }
  return best;
}

/**
 * Zero-overlap incremental backward tail reader for `transcript.jsonl`.
 * Expands backward through 32KB -> 128KB -> 512KB -> 2MB -> 4MB (and up to 16MB fallback
 * in 512KB increments for oversized single lines) reading ONLY the newly uncovered byte range
 * on each step, never re-reading already buffered bytes.
 */
function readTranscriptTailRecords(filePath, fileSize) {
  let fd;
  try {
    fd = openSync(filePath, "r");
    const chunks = [];
    let readStart = fileSize;
    let bestParsed = [];
    let seenNonWs = false;
    let hasCompleteLine = false;

    const scanPieceForCompleteLine = (piece) => {
      if (hasCompleteLine) return;
      for (let idx = piece.length - 1; idx >= 0; idx -= 1) {
        const b = piece[idx];
        if (b === 0x0a) {
          if (seenNonWs) {
            hasCompleteLine = true;
            return;
          }
        } else if (b !== 0x0d && b !== 0x20 && b !== 0x09) {
          seenNonWs = true;
        }
      }
    };

    const readMoreBackward = (targetStart) => {
      const clampedStart = Math.max(0, targetStart);
      if (clampedStart >= readStart) return false;
      const delta = readStart - clampedStart;
      const buf = Buffer.allocUnsafe(delta);
      let got = 0;
      while (got < delta) {
        const n = readSync(fd, buf, got, delta - got, clampedStart + got);
        if (n <= 0) break;
        got += n;
      }
      if (got <= 0) return false;
      const piece = got === delta ? buf : buf.subarray(0, got);
      chunks.unshift(piece);
      readStart = clampedStart;
      scanPieceForCompleteLine(piece);
      return true;
    };

    const parseCollectedChunks = () => {
      if (chunks.length === 0) return [];
      const combined = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      let slice = combined;
      if (readStart > 0) {
        const nl = combined.indexOf(0x0a);
        if (nl < 0) return [];
        slice = combined.subarray(nl + 1);
      }
      if (slice.length <= 0) return [];
      const parsed = [];
      for (const rawLine of slice.toString("utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line[0] !== "{") continue;
        try {
          const obj = JSON.parse(line);
          if (obj && typeof obj === "object") parsed.push(obj);
        } catch { /* ignore truncated or malformed line */ }
      }
      return parsed;
    };

    for (let i = 0; i < TRANSCRIPT_TAIL_WINDOWS.length; i += 1) {
      const targetStart = Math.max(0, fileSize - TRANSCRIPT_TAIL_WINDOWS[i]);
      if (!readMoreBackward(targetStart)) break;
      if (readStart > 0 && !hasCompleteLine) continue;
      const parsed = parseCollectedChunks();
      if (parsed.length > bestParsed.length) bestParsed = parsed;
      const hasBoundary = parsed.some((r) => {
        const t = String(r?.type || "").toUpperCase();
        return t === "PLANNER_RESPONSE" || t === "USER_INPUT";
      });
      if (readStart === 0 || (parsed.length > 0 && hasBoundary)) {
        return parsed;
      }
    }
    if (bestParsed.length > 0) return bestParsed;

    // Oversized trailing single line (>4MB): continue scanning backward incrementally without re-reading prior chunks
    const minPos = Math.max(0, fileSize - TRANSCRIPT_FALLBACK_MAX_SCAN_BYTES);
    const fallbackStep = 512 * 1024;
    while (readStart > minPos) {
      const nextStart = Math.max(minPos, readStart - fallbackStep);
      if (!readMoreBackward(nextStart)) break;
      if (readStart > 0 && !hasCompleteLine) continue;
      const parsed = parseCollectedChunks();
      if (parsed.length > 0) return parsed;
    }
    return bestParsed;
  } catch {
    return [];
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }
}

function extractToolNamesFromPlanner(plannerRow) {
  if (!plannerRow || !Array.isArray(plannerRow.tool_calls)) return [];
  const names = [];
  const seen = new Set();
  for (const tc of plannerRow.tool_calls) {
    const raw = typeof tc?.name === "string"
      ? tc.name.trim()
      : (typeof tc?.function?.name === "string" ? tc.function.name.trim() : "");
    if (!raw) continue;
    const cleanName = cleanSingleLine(raw, 60);
    if (!cleanName || seen.has(cleanName)) continue;
    seen.add(cleanName);
    names.push(cleanName);
  }
  return names;
}

function parseTranscriptErrorInfo(record) {
  if (!record || String(record.type || "").toUpperCase() !== "ERROR_MESSAGE") return null;
  const rawFull = String(record.error || record.content || "").trim();
  const attemptMatch = rawFull.match(/\battempt\s+(\d+)\b/i);
  const attempt = attemptMatch ? Number(attemptMatch[1]) : null;
  const lower = rawFull.toLowerCase();
  let shortReason = "";
  if (lower.includes("wsasend") || lower.includes("forcibly closed") || lower.includes("connection reset") || lower.includes("econnreset")) {
    shortReason = "网络连接被重置";
  } else if (lower.includes("stream idle timeout") || lower.includes("context deadline exceeded") || lower.includes("timed out")) {
    shortReason = "模型流响应超时";
  } else if (lower.includes("stream was interrupted")) {
    shortReason = "模型流连接中断";
  } else if (lower.includes(": eof") || /\beof\b/i.test(rawFull)) {
    shortReason = "上游连接意外断开 (EOF)";
  } else if (lower.includes("model unreachable") || lower.includes("dial tcp") || lower.includes("connection refused")) {
    shortReason = "模型接口暂时不可达";
  } else {
    shortReason = cleanSingleLine(rawFull.replace(/Post\s+"https?:\/\/[^"]+":?\s*/gi, ""), 80) || "模型请求异常";
  }
  return { attempt: Number.isFinite(attempt) ? attempt : null, shortReason };
}

function parseStepIndexFromRecords(parsed) {
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    const raw = parsed[i]?.step_index ?? parsed[i]?.stepIndex;
    if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) return Math.floor(raw);
  }
  return null;
}

function toIsoTimestamp(raw, fallbackMs = 0) {
  if (typeof raw === "string" && raw.trim()) {
    const ms = parseTimestampMs(raw);
    if (ms > 0) return new Date(ms).toISOString();
  }
  if (typeof fallbackMs === "number" && Number.isFinite(fallbackMs) && fallbackMs > 0) {
    return new Date(fallbackMs).toISOString();
  }
  return "";
}

function makeIdleLiveState(extra = {}) {
  return {
    runState: "RUN_STATE_IDLE",
    phase: "idle",
    statusText: "待命中",
    toolName: "",
    stepIndex: null,
    phaseSince: "",
    latestError: "",
    freshWindowMs: 0,
    ...extra,
  };
}

/** Extract time-independent structural facts from parsed transcript tail records. */
function extractTranscriptTailFacts(parsed, mtimeMs) {
  if (!Array.isArray(parsed) || parsed.length === 0) {
    return { empty: true };
  }
  const last = parsed[parsed.length - 1];
  const lastType = String(last.type || "").toUpperCase();
  const lastStatus = String(last.status || "").toUpperCase();
  const stepIndex = parseStepIndexFromRecords(parsed);
  const phaseSince = toIsoTimestamp(last.created_at || last.createdAt, mtimeMs);

  let lastPlannerIdx = -1;
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    const rt = String(parsed[i]?.type || "").toUpperCase();
    if (rt === "PLANNER_RESPONSE") { lastPlannerIdx = i; break; }
    if (rt === "USER_INPUT") break;
  }
  const lastPlanner = lastPlannerIdx >= 0 ? parsed[lastPlannerIdx] : null;
  const plannerTools = extractToolNamesFromPlanner(lastPlanner);
  const primaryToolName = plannerTools.slice(0, 2).join(", ");

  let hasPendingParallelTools = false;
  if (TOOL_RESULT_TRANSCRIPT_TYPES.has(lastType) && lastPlannerIdx >= 0 && lastPlanner) {
    const expectedCalls = Array.isArray(lastPlanner.tool_calls) ? lastPlanner.tool_calls.length : 0;
    const doneAfter = parsed
      .slice(lastPlannerIdx + 1)
      .filter((r) => TOOL_RESULT_TRANSCRIPT_TYPES.has(String(r?.type || "").toUpperCase()))
      .length;
    hasPendingParallelTools = expectedCalls > 1 && doneAfter < expectedCalls;
  }

  let startIdx = 0;
  for (let i = parsed.length - 1; i >= 0; i -= 1) {
    if (String(parsed[i]?.type || "").toUpperCase() === "USER_INPUT") { startIdx = i + 1; break; }
  }
  const pendingBg = new Set();
  for (let i = startIdx; i < parsed.length; i += 1) {
    const rec = parsed[i];
    if (!rec) continue;
    const rt = String(rec.type || "").toUpperCase();
    const rs = String(rec.status || "").toUpperCase();
    if (rt === "GENERIC" && rs === "RUNNING") {
      const m = String(rec.content || "").match(/Tool is running as a background task with task id:\s*([^\s\r\n]+)/i);
      if (m) pendingBg.add(m[1]);
      else pendingBg.add(`running-${i}`);
    } else if (rt === "SYSTEM_MESSAGE") {
      const c = String(rec.content || "");
      const tm = c.match(/Task id\s+"([^"]+)"\s+finished/i);
      if (tm) pendingBg.delete(tm[1]);
      const sm = c.match(/sender=([^\s]+)/i);
      if (sm) pendingBg.delete(sm[1]);
    }
  }

  return {
    empty: false,
    lastType,
    lastStatus,
    lastIsBgTask: lastStatus === "RUNNING" && /Tool is running as a background task/i.test(String(last.content || "")),
    lastErrorRaw: lastType === "PLANNER_RESPONSE" && ABORTED_TRANSCRIPT_STATUSES.has(lastStatus)
      ? cleanSingleLine(last.error || "", 120)
      : "",
    errorInfo: lastType === "ERROR_MESSAGE" ? parseTranscriptErrorInfo(last) : null,
    stepIndex,
    phaseSince,
    primaryToolName,
    lastPlannerTools: lastType === "PLANNER_RESPONSE" ? extractToolNamesFromPlanner(last) : [],
    lastHasAnyToolCalls: lastType === "PLANNER_RESPONSE" && Array.isArray(last.tool_calls) && last.tool_calls.length > 0,
    hasPendingParallelTools,
    hasActiveBgTask: pendingBg.size > 0,
  };
}

/** Re-evaluate time-dependent liveness & phase decay from cached pure file facts using fresh `nowMs`. */
function evaluateTranscriptLiveStateFromFacts(facts, mtimeMs, nowMs) {
  if (!facts || facts.empty || !Number.isFinite(mtimeMs)) {
    return makeIdleLiveState();
  }
  const ageMs = nowMs - mtimeMs;
  if (ageMs > TRANSCRIPT_LIVE_FRESH_MS) {
    return makeIdleLiveState();
  }

  const {
    lastType,
    lastStatus,
    lastIsBgTask,
    lastErrorRaw,
    errorInfo,
    stepIndex,
    phaseSince,
    primaryToolName,
    lastPlannerTools,
    lastHasAnyToolCalls,
    hasPendingParallelTools,
    hasActiveBgTask,
  } = facts;

  if (lastStatus === "RUNNING") {
    if (lastIsBgTask) {
      return {
        runState: "RUN_STATE_RUNNING",
        phase: "background_task",
        statusText: "后台任务/子助手运行中",
        toolName: primaryToolName,
        stepIndex,
        phaseSince,
        latestError: "",
        freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
      };
    }
    return {
      runState: "RUN_STATE_RUNNING",
      phase: "running_tool",
      statusText: primaryToolName ? `正在执行工具：${primaryToolName}` : "正在执行工具",
      toolName: primaryToolName,
      stepIndex,
      phaseSince,
      latestError: "",
      freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
    };
  }

  if (lastType === "ERROR_MESSAGE") {
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return hasActiveBgTask
        ? {
            runState: "RUN_STATE_RUNNING",
            phase: "background_task",
            statusText: "后台任务/子助手运行中",
            toolName: primaryToolName,
            stepIndex,
            phaseSince,
            latestError: "",
            freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
          }
        : makeIdleLiveState({ stepIndex });
    }
    return {
      runState: "RUN_STATE_RUNNING",
      phase: "api_retry",
      statusText: errorInfo?.attempt ? `模型连接重试中（第 ${errorInfo.attempt} 次）` : "模型连接重试中",
      toolName: primaryToolName,
      stepIndex,
      phaseSince,
      latestError: errorInfo?.shortReason || "模型请求异常",
      freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
    };
  }

  if (TOOL_RESULT_TRANSCRIPT_TYPES.has(lastType)) {
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return hasActiveBgTask
        ? {
            runState: "RUN_STATE_RUNNING",
            phase: "background_task",
            statusText: "后台任务/子助手运行中",
            toolName: primaryToolName,
            stepIndex,
            phaseSince,
            latestError: "",
            freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
          }
        : makeIdleLiveState({ stepIndex });
    }
    if (hasPendingParallelTools) {
      return {
        runState: "RUN_STATE_RUNNING",
        phase: "running_tool",
        statusText: primaryToolName ? `正在并行执行工具：${primaryToolName}` : "正在并行执行工具",
        toolName: primaryToolName,
        stepIndex,
        phaseSince,
        latestError: "",
        freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
      };
    }
    return {
      runState: "RUN_STATE_RUNNING",
      phase: "waiting_llm",
      statusText: "正在深度思考",
      toolName: primaryToolName,
      stepIndex,
      phaseSince,
      latestError: "",
      freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
    };
  }

  if (WAITING_LLM_TRANSCRIPT_TYPES.has(lastType)) {
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return hasActiveBgTask
        ? {
            runState: "RUN_STATE_RUNNING",
            phase: "background_task",
            statusText: "后台任务/子助手运行中",
            toolName: primaryToolName,
            stepIndex,
            phaseSince,
            latestError: "",
            freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
          }
        : makeIdleLiveState({ stepIndex });
    }
    return {
      runState: "RUN_STATE_RUNNING",
      phase: "waiting_llm",
      statusText: "正在深度思考",
      toolName: "",
      stepIndex,
      phaseSince,
      latestError: "",
      freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
    };
  }

  if (lastType === "PLANNER_RESPONSE") {
    if (ABORTED_TRANSCRIPT_STATUSES.has(lastStatus)) {
      return makeIdleLiveState({ stepIndex, latestError: lastErrorRaw });
    }
    if (lastPlannerTools.length > 0) {
      if (ageMs > TRANSCRIPT_WAITING_FRESH_MS && !hasActiveBgTask) {
        return makeIdleLiveState({ stepIndex });
      }
      const tn = lastPlannerTools.slice(0, 2).join(", ");
      return {
        runState: "RUN_STATE_RUNNING",
        phase: "running_tool",
        statusText: `正在执行工具：${tn}`,
        toolName: tn,
        stepIndex,
        phaseSince,
        latestError: "",
        freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
      };
    }
    if (lastHasAnyToolCalls) {
      if (ageMs > TRANSCRIPT_WAITING_FRESH_MS && !hasActiveBgTask) {
        return makeIdleLiveState({ stepIndex });
      }
      return {
        runState: "RUN_STATE_RUNNING",
        phase: "running_tool",
        statusText: "正在执行工具",
        toolName: "",
        stepIndex,
        phaseSince,
        latestError: "",
        freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
      };
    }
    if (lastStatus === "DONE") {
      return hasActiveBgTask
        ? {
            runState: "RUN_STATE_RUNNING",
            phase: "background_task",
            statusText: "后台任务/子助手运行中",
            toolName: primaryToolName,
            stepIndex,
            phaseSince,
            latestError: "",
            freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS,
          }
        : makeIdleLiveState({ stepIndex });
    }
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return makeIdleLiveState({ stepIndex });
    }
    return {
      runState: "RUN_STATE_RUNNING",
      phase: "waiting_llm",
      statusText: "正在深度思考",
      toolName: "",
      stepIndex,
      phaseSince,
      latestError: "",
      freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS,
    };
  }
  return makeIdleLiveState({ stepIndex });
}

/**
 * Strictly read-only tail inspection of Antigravity's local `transcript.jsonl` with
 * zero-overlap incremental backward expansion (32KB -> 128KB -> 512KB -> 2MB -> 4MB + up to 16MB fallback)
 * and bounded pure-file-fact caching keyed by `(filePath, size, mtimeMs, ctimeMs, ino)`.
 * All time-dependent decay checks (5-min thinking window, 15-min hard staleness) are always
 * recomputed fresh from `nowMs` on every call; `opts.forceRefresh` bypasses the cache.
 */
export function inspectBrainTranscriptLiveState(filePath, fileSize, mtimeMs, nowMs = Date.now(), opts = undefined) {
  if (!filePath || !Number.isFinite(fileSize) || fileSize <= 0 || !Number.isFinite(mtimeMs)) {
    return makeIdleLiveState();
  }
  const forceRefresh = opts?.forceRefresh === true;
  const ctimeMs = typeof opts?.ctimeMs === "number" && Number.isFinite(opts.ctimeMs) ? opts.ctimeMs : NaN;
  const ino = typeof opts?.ino === "number" && Number.isFinite(opts.ino) ? opts.ino : NaN;

  // Fast-path stale check avoids opening unchanged files older than 15 minutes unless explicitly force-refreshed
  if (!forceRefresh && (nowMs - mtimeMs) > TRANSCRIPT_LIVE_FRESH_MS) {
    return makeIdleLiveState();
  }

  const cacheKey = normalizeTranscriptCacheKey(filePath);
  if (!forceRefresh) {
    const cached = transcriptFactsCache.get(cacheKey);
    if (matchesTranscriptFileSig(cached, fileSize, mtimeMs, ctimeMs, ino)) {
      // Touch LRU order without touching disk
      transcriptFactsCache.delete(cacheKey);
      transcriptFactsCache.set(cacheKey, cached);
      return evaluateTranscriptLiveStateFromFacts(cached.facts, mtimeMs, nowMs);
    }
  }

  const parsed = readTranscriptTailRecords(filePath, fileSize);
  const facts = extractTranscriptTailFacts(parsed, mtimeMs);
  setTranscriptFactsCache(cacheKey, {
    size: fileSize,
    mtimeMs,
    ctimeMs,
    ino,
    facts,
  });
  return evaluateTranscriptLiveStateFromFacts(facts, mtimeMs, nowMs);
}

function setBrainEntryCache(cacheKey, value) {
  if (brainEntryCache.has(cacheKey)) brainEntryCache.delete(cacheKey);
  brainEntryCache.set(cacheKey, value);
  if (brainEntryCache.size > MAX_BRAIN_ENTRY_CACHE) {
    const oldest = brainEntryCache.keys().next().value;
    if (oldest !== undefined) brainEntryCache.delete(oldest);
  }
}

/**
 * Strictly read-only live projection from Antigravity's local `brain/<uuid>/.system_generated/logs/transcript.jsonl`.
 * Accepts either a single directory string or an array of directories (e.g. antigravity / antigravity-ide / antigravity-cli).
 * Never persists any transcript content to disk, strictly rejects symlinks via lstat, skips subagents,
 * sorts by mtime descending (top 40), caches parsed header/live results by `(brainDir, uuid, mtimeMs, size)`,
 * and scans beyond 400 directories with a rotating cursor fallback so active sessions are never truncated.
 */
export function scanAntigravityBrainSessions(brainDirOrDirs, opts = {}) {
  const startedMs = Date.now();
  if (Array.isArray(brainDirOrDirs)) {
    const byId = new Map();
    const subSet = new Set();
    let anyScanned = false;
    for (const dir of brainDirOrDirs) {
      const part = scanAntigravityBrainSessions(dir, opts);
      if (part.scanned) anyScanned = true;
      for (const sid of part.subagentIds) subSet.add(sid);
      for (const sess of part.sessions) {
        const prev = byId.get(sess.id);
        if (!prev || parseTimestampMs(sess.updatedAt) >= parseTimestampMs(prev.updatedAt)) {
          byId.set(sess.id, sess);
        }
      }
    }
    const maxDirs = typeof opts.maxDirs === "number" && opts.maxDirs > 0
      ? Math.min(MAX_BRAIN_SCAN_DIRS, opts.maxDirs)
      : MAX_BRAIN_SCAN_DIRS;
    const merged = [...byId.values()]
      .sort((a, b) => parseTimestampMs(b.updatedAt) - parseTimestampMs(a.updatedAt))
      .slice(0, maxDirs);
    return {
      scanned: anyScanned,
      sessions: merged,
      subagentIds: [...subSet],
      elapsedMs: Date.now() - startedMs,
    };
  }
  const brainDir = typeof brainDirOrDirs === "string" ? brainDirOrDirs : "";
  const budgetMs = typeof opts.budgetMs === "number" && opts.budgetMs > 0
    ? Math.min(BRAIN_SCAN_BUDGET_MS, opts.budgetMs)
    : BRAIN_SCAN_BUDGET_MS;
  const maxDirs = typeof opts.maxDirs === "number" && opts.maxDirs > 0
    ? Math.min(MAX_BRAIN_SCAN_DIRS, opts.maxDirs)
    : MAX_BRAIN_SCAN_DIRS;
  const skipSubagents = opts.knownSubagentIds instanceof Set ? opts.knownSubagentIds : null;
  const nowMs = typeof opts.nowMs === "number" && Number.isFinite(opts.nowMs) ? opts.nowMs : Date.now();
  const forceRefresh = opts.forceRefresh === true;

  if (!brainDir || !lstatSafeDir(brainDir)) {
    return { scanned: false, sessions: [], subagentIds: [], elapsedMs: Date.now() - startedMs };
  }
  let entries;
  try {
    entries = readdirSync(brainDir, { withFileTypes: true });
  } catch {
    return { scanned: false, sessions: [], subagentIds: [], elapsedMs: Date.now() - startedMs };
  }

  const uuidEntries = [];
  for (const ent of entries) {
    if (!ent || !UUID_RE.test(ent.name)) continue;
    if (ent.isSymbolicLink() || !ent.isDirectory()) continue;
    if (skipSubagents?.has(ent.name)) continue;
    uuidEntries.push(ent.name);
  }

  const statBudgetMs = Math.max(60, Math.floor(budgetMs * 0.7));
  const candidateMap = new Map();
  const totalUuids = uuidEntries.length;
  const startCursor = totalUuids > 0 ? (brainScanCursorByDir.get(brainDir) || 0) % totalUuids : 0;
  let checked = 0;
  let completedFullPass = true;

  for (let offset = 0; offset < totalUuids; offset += 1) {
    const idx = (startCursor + offset) % totalUuids;
    const uuid = uuidEntries[idx];
    if (++checked > MAX_BRAIN_STAT_CANDIDATES) {
      brainScanCursorByDir.set(brainDir, (idx + 1) % totalUuids);
      completedFullPass = false;
      break;
    }
    if (checked % 128 === 0 && Date.now() - startedMs > statBudgetMs) {
      brainScanCursorByDir.set(brainDir, (idx + 1) % totalUuids);
      completedFullPass = false;
      break;
    }
    const quickFile = join(brainDir, uuid, ".system_generated", "logs", "transcript.jsonl");
    const st = lstatSafeFile(quickFile);
    if (!st || st.size <= 0) continue;
    candidateMap.set(uuid, {
      id: uuid,
      filePath: quickFile,
      mtimeMs: st.mtimeMs,
      size: st.size,
      ctimeMs: st.ctimeMs,
      ino: st.ino,
    });
  }
  if (completedFullPass) {
    brainScanCursorByDir.set(brainDir, 0);
  } else {
    // Merge previously cached hot entries for this brainDir so partial passes never drop recent sessions
    const prefix = `${brainDir}::`;
    for (const [key, cached] of brainEntryCache) {
      if (!key.startsWith(prefix)) continue;
      const uuid = key.slice(prefix.length);
      if (candidateMap.has(uuid) || skipSubagents?.has(uuid) || cached?.header?.kind === "subagent") continue;
      if (cached && Number.isFinite(cached.mtimeMs)) {
        candidateMap.set(uuid, {
          id: uuid,
          filePath: join(brainDir, uuid, ".system_generated", "logs", "transcript.jsonl"),
          mtimeMs: cached.mtimeMs,
          size: cached.size || 0,
          ctimeMs: cached.ctimeMs,
          ino: cached.ino,
        });
      }
    }
  }

  const candidates = [...candidateMap.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const topCandidates = candidates.slice(0, maxDirs);
  const sessions = [];
  const subagentIds = [];

  for (const item of topCandidates) {
    if (Date.now() - startedMs > budgetMs) break;
    const cacheKey = `${brainDir}::${item.id}`;
    const cached = brainEntryCache.get(cacheKey);
    if (!forceRefresh && matchesTranscriptFileSig(cached, item.size, item.mtimeMs, item.ctimeMs, item.ino)) {
      if (cached.header.kind === "subagent") {
        subagentIds.push(item.id);
        continue;
      }
      if (cached.header.kind !== "top_level" || !cached.header.title) continue;
      const livePhase = inspectBrainTranscriptLiveState(
        item.filePath,
        item.size,
        item.mtimeMs,
        nowMs,
        { ctimeMs: item.ctimeMs, ino: item.ino, forceRefresh: false },
      );
      sessions.push({
        id: item.id,
        sessionId: item.id,
        hostId: "antigravity",
        title: cached.header.title,
        workspaceDir: "",
        summary: "",
        runState: livePhase.runState,
        phase: livePhase.phase || (isRunningState(livePhase.runState) ? "waiting_llm" : "idle"),
        ...(livePhase.statusText ? { statusText: livePhase.statusText } : {}),
        ...(livePhase.toolName ? { toolName: livePhase.toolName } : {}),
        ...(typeof livePhase.stepIndex === "number" ? { stepIndex: livePhase.stepIndex } : {}),
        ...(livePhase.phaseSince ? { phaseSince: livePhase.phaseSince } : {}),
        ...(livePhase.latestError ? { latestError: livePhase.latestError } : {}),
        updatedAt: new Date(item.mtimeMs).toISOString(),
        source: "brain_live",
      });
      continue;
    }

    const located = resolveSafeBrainTranscript(brainDir, item.id);
    if (!located || located.stat.size <= 0) continue;
    const inspected = inspectBrainTranscriptHeader(located.filePath, located.stat.size);
    if (inspected.kind === "subagent") {
      setBrainEntryCache(cacheKey, {
        mtimeMs: located.stat.mtimeMs,
        size: located.stat.size,
        ctimeMs: located.stat.ctimeMs,
        ino: located.stat.ino,
        header: inspected,
      });
      subagentIds.push(item.id);
      continue;
    }
    if (inspected.kind !== "top_level" || !inspected.title) {
      setBrainEntryCache(cacheKey, {
        mtimeMs: located.stat.mtimeMs,
        size: located.stat.size,
        ctimeMs: located.stat.ctimeMs,
        ino: located.stat.ino,
        header: inspected,
      });
      continue;
    }
    const livePhase = inspectBrainTranscriptLiveState(
      located.filePath,
      located.stat.size,
      located.stat.mtimeMs,
      nowMs,
      { ctimeMs: located.stat.ctimeMs, ino: located.stat.ino, forceRefresh },
    );
    setBrainEntryCache(cacheKey, {
      mtimeMs: located.stat.mtimeMs,
      size: located.stat.size,
      ctimeMs: located.stat.ctimeMs,
      ino: located.stat.ino,
      header: inspected,
    });
    sessions.push({
      id: item.id,
      sessionId: item.id,
      hostId: "antigravity",
      title: inspected.title,
      workspaceDir: "",
      summary: "",
      runState: livePhase.runState,
      phase: livePhase.phase || (isRunningState(livePhase.runState) ? "waiting_llm" : "idle"),
      ...(livePhase.statusText ? { statusText: livePhase.statusText } : {}),
      ...(livePhase.toolName ? { toolName: livePhase.toolName } : {}),
      ...(typeof livePhase.stepIndex === "number" ? { stepIndex: livePhase.stepIndex } : {}),
      ...(livePhase.phaseSince ? { phaseSince: livePhase.phaseSince } : {}),
      ...(livePhase.latestError ? { latestError: livePhase.latestError } : {}),
      updatedAt: new Date(located.stat.mtimeMs).toISOString(),
      source: "brain_live",
    });
  }

  return {
    scanned: true,
    sessions,
    subagentIds,
    elapsedMs: Date.now() - startedMs,
  };
}

function parseTimestampMs(raw) {
  const s = cleanStr(raw, 80);
  if (!s) return 0;
  const norm = s.replace(/(\.\d{3})\d+([zZ]|[+-]\d{2}:\d{2})$/, "$1$2");
  const ms = Date.parse(norm);
  return Number.isFinite(ms) ? ms : 0;
}

function isRunningState(runState) {
  return cleanStr(runState, 40).toUpperCase() === "RUN_STATE_RUNNING";
}

function sortSessionsByActivity(list) {
  if (!Array.isArray(list) || list.length <= 1) return Array.isArray(list) ? list.slice() : [];
  return list
    .map((item, idx) => ({ item, idx }))
    .sort((a, b) => {
      const aRun = isRunningState(a.item?.runState) ? 1 : 0;
      const bRun = isRunningState(b.item?.runState) ? 1 : 0;
      if (aRun !== bRun) return bRun - aRun;
      const aTs = parseTimestampMs(a.item?.updatedAt || a.item?.updateTime);
      const bTs = parseTimestampMs(b.item?.updatedAt || b.item?.updateTime);
      if (aTs !== bTs) return bTs - aTs;
      return a.idx - b.idx;
    })
    .map((x) => x.item);
}

export function isTestRuntimeEnv(env = process.env) {
  return Boolean(
    env?.VITEST
    || String(env?.NODE_ENV || "").trim().toLowerCase() === "test"
    || env?.NODE_TEST_CONTEXT,
  );
}

/**
 * Hard safety gate preventing isolated/test daemons from ever discovering or sending
 * requests to the user's real local Antigravity Language Server or DSH processes.
 * Production daemons launched normally remain completely unaffected.
 */
export function isLiveHostDiscoveryBlocked(opts = {}, env = process.env) {
  if (opts?.disableHostProcessDiscovery === true) return true;
  if (opts?.allowLiveHostDiscovery === true) return false;
  if (opts?.isolated === true) return true;
  if (String(env?.EXOSKELETON_DISABLE_LIVE_HOST_DISCOVERY || "").trim() === "1") return true;
  return isTestRuntimeEnv(env);
}

function normalizeLoopbackHostPort(raw) {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s || /[\s/\\@]/.test(s)) return null;
  let parsed; try { parsed = new URL(`http://${s}`); } catch { return null; }
  const h = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  const port = Number(parsed.port);
  if ((h !== "127.0.0.1" && h !== "localhost" && h !== "::1") || !Number.isInteger(port) || port < 1 || port > 65535) return null;
  return { hostname: h, port, address: s };
}

function postAntigravityConnect(creds, methodName, bodyObj, timeoutMs = 8000) {
  return new Promise((resolveReq, rejectReq) => {
    const target = normalizeLoopbackHostPort(creds?.lsAddress);
    const csrf = typeof creds?.csrfToken === "string" ? creds.csrfToken.trim() : "";
    if (!target || !csrf) { rejectReq(new Error("缺少有效的本机 Antigravity 内存连接凭证")); return; }
    const bodyBuf = Buffer.from(JSON.stringify(bodyObj ?? {}), "utf8");
    let settled = false;
    const done = (err, val) => { if (settled) return; settled = true; clearTimeout(timer); if (err) rejectReq(err); else resolveReq(val); };
    const req = http.request(
      {
        hostname: target.hostname, port: target.port, method: "POST",
        path: `/product.v1.ConversationService/${methodName}`,
        headers: { "content-type": "application/json", "connect-protocol-version": "1", "x-antigravity-csrf-token": csrf, "content-length": String(bodyBuf.byteLength) },
      },
      (res) => {
        let text = ""; res.setEncoding("utf8");
        res.on("data", (c) => { text += c; if (text.length > 4 * 1024 * 1024) { req.destroy(); done(new Error("Antigravity 响应过大")); } });
        res.on("end", () => {
          let data = {}; try { data = text.trim() ? JSON.parse(text) : {}; } catch { data = { rawText: text }; }
          done(null, { status: res.statusCode || 0, data });
        });
      },
    );
    const timer = setTimeout(() => { req.destroy(); done(new Error("连接本机 Antigravity 超时")); }, timeoutMs);
    timer.unref?.();
    req.on("error", (e) => done(e));
    req.end(bodyBuf);
  });
}

function extractQuestions(snap, wsDirOverride = "", exoHome = "") {
  const out = [];
  const wsDir = cleanStr(wsDirOverride || snap?.workspaceDir, 400);
  const projectName = wsDir ? resolveHumanProjectName(wsDir, { exoHome }) : "";
  for (const q of Array.isArray(snap?.questions) ? snap.questions : []) {
    const id = q && typeof q === "object" ? cleanStr(q.questionId || q.id || q.eventId, 80) : "";
    if (!id) continue;
    const itemWs = cleanStr(q.workspaceDir || wsDir, 400);
    out.push({
      questionId: id,
      kind: "question",
      topic: cleanStr(q.topic, 80),
      question: cleanStr(q.question || q.summary || q.topic, 300),
      options: Array.isArray(q.options) ? q.options.filter((x) => typeof x === "string").slice(0, 8) : [],
      ticketId: cleanStr(q.ticketId, 60),
      ...(q.artifactVersion ? { artifactVersion: cleanStr(q.artifactVersion, 80) } : {}),
      ...(q.runId ? { runId: cleanStr(q.runId, 96) } : {}),
      ...(q.goal ? { goal: cleanStr(q.goal, 200) } : {}),
      ...(q.previousDecision ? { previousDecision: cleanStr(q.previousDecision, 200) } : {}),
      ...(q.changeSummary ? { changeSummary: cleanStr(q.changeSummary, 240) } : {}),
      ...(q.waitingImpact ? { waitingImpact: cleanStr(q.waitingImpact, 240) } : {}),
      ...(itemWs ? { workspaceDir: itemWs, projectName: resolveHumanProjectName(itemWs, { exoHome }) || projectName } : {}),
    });
  }
  for (const a of Array.isArray(snap?.pendingApprovals) ? snap.pendingApprovals : []) {
    const id = a && typeof a === "object" ? cleanStr(a.approvalId || a.id, 80) : "";
    if (!id) continue;
    const registryItem = globalThis[APPROVAL_REGISTRY_KEY]?.approvals?.get?.(id);
    const itemWs = cleanStr(registryItem ? registryItem.workspaceDir : a.workspaceDir, 400);
    out.push({
      questionId: id,
      kind: "approval",
      topic: cleanStr(a.toolName || "敏感操作审批", 80),
      question: cleanStr(a.reason || `允许执行 ${a.toolName || "敏感操作"}？`, 300),
      options: ["同意", "拒绝"],
      ticketId: cleanStr(a.ticketId, 60),
      ...(itemWs ? { workspaceDir: itemWs, projectName: resolveHumanProjectName(itemWs, { exoHome }) || projectName } : {}),
    });
  }
  return out;
}

const mapDecisionChoice = (choice) => {
  const c = String(choice || "").trim().toLowerCase();
  return APPROVE_WORDS.has(c) ? "approved" : (REJECT_WORDS.has(c) ? "rejected" : null);
};

const validCreationId = id => typeof id === "string" && id.length > 0 && id.length <= 120 &&
  !/[\s\x00-\x1f\x7f]/.test(id) && !/^(?:ws:|strm_)/.test(id);
const sameCreation = (obj, id) => obj && [obj.id, obj.conversationId, obj.sessionId, obj.targetSessionId]
  .every(value => value == null || value === id);
const creationState = raw => typeof raw === "string" && /^RUN_STATE_[A-Z_]{1,30}$/.test(raw) ? raw : "RUN_STATE_UNKNOWN";
const unconfirmedCreation = () => ({ ok:false, status:502, reason:"creation_unconfirmed",
  readConfirmed:false, completed:false, queued:false,
  error:"未核实新会话的创建结果，请先回电脑核对。未重试或转投。" });

// This projection only uses the response to CreateConversation. Requests for a reply
// cannot grant access to private host records or turn an idle state into a final answer.
export async function requestAntigravityCreation(input, post) {
  const issue = validateHostSelection(input, {hostId:"antigravity"});
  if (issue) return issue;
  const {title, prompt, model, projectId, tags, timeoutMs = 15_000} = input;
  const reqBody = {
    ...(cleanStr(title, 120) ? { title: cleanStr(title, 120) } : {}),
    ...(model ? { model } : {}),
    ...(cleanStr(projectId, 120) ? { projectId: cleanStr(projectId, 120) } : {}),
    ...(Array.isArray(tags) && tags.length > 0 ? { tags: tags.map(t => cleanStr(t, 40)).filter(Boolean).slice(0, 6) } : {}),
    ...(typeof prompt === "string" && prompt.trim() ? { prompt: [{ text: prompt.trim() }] } : {}),
  };
  let res;
  try { res = await post("CreateConversation", reqBody, Math.min(timeoutMs, 15_000)); }
  catch { return unconfirmedCreation(); }
  const data = res?.data;
  const conv = data?.conversation ?? data;
  const id = conv?.id;
  if (!Number.isInteger(res?.status) || res.status < 200 || res.status >= 300 ||
      data?.ok === false || conv?.ok === false || data?.error || conv?.error ||
      !validCreationId(id) || !sameCreation(data, id) || !sameCreation(conv, id)) return unconfirmedCreation();
  return {
    ok:true, conversationId:id, title:cleanStr(conv?.annotations?.title || title || id, 140),
    runState:creationState(conv?.state?.runState), execution:requestedExecution(model),
    readConfirmed:false, completed:false, ackStatus:"unacked",
  };
}

const present = v => v !== undefined && v !== null && v !== "";
function mobileSelectionIssue(body, hostId, sessionId) {
  if (body.sessionMode !== undefined || body.accountScope !== undefined)
    return {ok:false, status:400, reason:"use_verified_open", error:"指定运行模式或账号范围请用专门的新建入口，未投递。"};
  const issue = validateHostSelection(body, {hostId, sessionId});
  if (issue) return issue;
  if (hostId !== "antigravity" && hasSelection(body))
    return {ok:false, status:422, reason:"selection_unsupported",
      error:"这个手机入口无法保证按所选宿主、型号或档位发送，请改用支持选型的新会话入口。未投递。"};
  if (body.model && !present(body.idempotencyKey) && !present(body.requestId))
    return {ok:false, status:400, reason:"request_id_required", error:"指定新会话型号时需要稳定的请求号，未启动任务。"};
  return null;
}

// No network capability here. The caller first checks the native channel and
// supplies the existing internal dispatch or the legacy single-create adapter.
export async function sendMobileCreation(body, {send, create, deviceId, timeoutMs}) {
  const problem = mobileSelectionIssue(body, "antigravity", body.sessionId || body.targetSessionId || body.conversationId);
  if (problem) return problem;
  if ([body.sessionId,body.targetSessionId,body.conversationId].some(present) ||
      cleanStr(body.mode).toLowerCase() === "existing" ||
      [body.hostId,body.targetHostId].some(host => present(host) && !["antigravity","auto"].includes(cleanStr(host))))
    return {ok:false, status:400, reason:"target_mismatch", error:"已有会话或其他宿主不能改成新建反重力会话。"};
  const text = body.text.trim();
  const optionalTitle = typeof body.title === "string" && body.title.trim() ? cleanSingleLine(body.title, 120) : "";
  const keys = [body.idempotencyKey, body.requestId].filter(present);
  const key = keys[0];
  if ((keys.length && !validCreationId(key)) || new Set(keys).size > 1)
    return {ok:false, status:400, reason:"invalid_request_id", error:"请核对本次请求号，未创建会话。"};
  if (body.queueOnly === true)
    return {ok:false, status:400, reason:"creation_queue_conflict", error:"只留信不能启动新会话，未投递。"};
  let id, created, deliveryId, readConfirmed = false, idempotent = false;
  if (key) {
    // Keep the same phone's original request number across retries, without
    // exposing a pairing identifier or letting another phone replay its receipt.
    const idempotencyKey = deviceId ? "mobile:new:" + createHash("sha256")
      .update(JSON.stringify([deviceId,key])).digest("hex") : key;
    let response;
    try {
      response = await send("/api/exoskeleton/sessions/send", {
        targetHostId:"antigravity", mode:"new", requireNativeCreation:true, idempotencyKey,
        fromHost:"shellmind:http", message:text, timeoutMs, waitForReply:false,
        ...(optionalTitle ? {title:optionalTitle} : {}),
        ...(body.model ? {model:body.model} : {}),
        ...(body.workspaceDir ? {workspaceDir:body.workspaceDir} : {}),
      });
    } catch { return unconfirmedCreation(); }
    const result = response?.data;
    if (result?.ok === false) {
      const code = result.status || response.status;
      return {ok:false, status:Number.isInteger(code) && code >= 400 && code < 600 ? code : 409,
        reason:result.reason || "creation_unconfirmed", requestId:key, completed:false, readConfirmed:false,
        ...(result.reason === "creation_unconfirmed" && validCreationId(result.deliveryId) ? {deliveryId:result.deliveryId} : {}),
        error:result.error || unconfirmedCreation().error};
    }
    id = result?.targetSessionId;
    created = result?.delivery;
    deliveryId = result?.deliveryId;
    if (!Number.isInteger(response?.status) || response.status < 200 || response.status >= 300 ||
        result?.ok !== true || result.targetHostId !== "antigravity" || !validCreationId(id) ||
        !validCreationId(deliveryId) || !sameCreation(result,id) || !sameCreation(created,id) ||
        created.targetSessionId !== id || created.targetHostId !== "antigravity" ||
        created.deliveryId !== deliveryId || created.idempotencyKey !== idempotencyKey ||
        created.transportStatus !== "created_live" || created.deliveryStatus !== result.deliveryStatus ||
        !["created_live","acknowledged","in_progress","done"].includes(result.deliveryStatus) ||
        created.message !== text || (body.workspaceDir && !sameProject(body.workspaceDir,created.workspaceDir)) ||
        created.execution?.requestedModel !== (body.model || null)) return unconfirmedCreation();
    idempotent = result.idempotent === true;
    readConfirmed = !!(created.ackedAt && cleanStr(created.ackEvidence) && created.ackedBy === "antigravity" &&
      (created.ackedSessionId || created.deliveredToSessionId) === id &&
      (!created.deliveredToSessionId || created.deliveredToSessionId === id) &&
      created.deliveryStatus === created.ackStatus &&
      ["acknowledged","in_progress","done"].includes(created.ackStatus));
  } else {
    // Older callers supplied neither a model nor a stable ID. Do not invent
    // replay protection or retry this one-shot request on an ambiguous result.
    try { created = await create({title:optionalTitle || text.slice(0,48), prompt:text, tags:["exoskeleton-relay"], timeoutMs}); }
    catch { return unconfirmedCreation(); }
    id = created?.conversationId;
    if (created?.ok !== true || !validCreationId(id) || !sameCreation(created,id)) return unconfirmedCreation();
  }
  return {ok:true, hostId:"antigravity", hostName:"Antigravity", conversationId:id, sessionId:id,
    ...(key ? {requestId:key, deliveryId, idempotent} : {}),
    title:cleanStr(created.title || optionalTitle || text, 140), runState:creationState(created.runState),
    deliveryStatus:"created_live", queued:false, readConfirmed, completed:false,
    ackStatus:readConfirmed ? created.ackStatus : "unacked",
    execution:requestedExecution(body.model),
    notice:readConfirmed ? "新会话已签收，请到原会话核对结果。" : "已取得新会话编号，尚未核实签收或正式答复。"};
}

export function mountMobileHostRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") throw new TypeError("mountMobileHostRoutes requires WebServer.register()");
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const getConnectedShells = typeof opts.getConnectedShells === "function" ? opts.getConnectedShells : () => [];
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : () => null;
  const getAllStateSnapshots = typeof opts.getAllStateSnapshots === "function" ? opts.getAllStateSnapshots : null;
  const statusSnapshots = getAllStateSnapshots ? duringRead(getAllStateSnapshots) : null;
  const displayAntigravitySessions = duringRead(queryAntigravitySessions);
  const getTaskGlass = typeof opts.getTaskGlass === "function" ? opts.getTaskGlass : () => null;
  const getRemoteStatus = typeof opts.getRemoteStatus === "function" ? opts.getRemoteStatus : () => ({});
  const getE2eeStreamStatus = typeof opts.getE2eeStreamStatus === "function" ? opts.getE2eeStreamStatus : () => null;
  const getMobileRelayStatus = typeof opts.getMobileRelayStatus === "function" ? opts.getMobileRelayStatus : () => null;
  const getFrpStatus = typeof opts.getFrpStatus === "function" ? opts.getFrpStatus : () => null;
  const touchMobileDevice = typeof opts.touchMobileDevice === "function" ? opts.touchMobileDevice : null;
  const getWorkspaceDir = typeof opts.getWorkspaceDir === "function" ? opts.getWorkspaceDir : () => "";
  const getWorkspacesPayload = typeof opts.getWorkspacesPayload === "function" ? opts.getWorkspacesPayload : null;
  const invokeKernelTool = typeof opts.invokeKernelTool === "function" ? opts.invokeKernelTool : null;
  const resolveQuestionAcrossWorkspaces = typeof opts.resolveQuestionAcrossWorkspaces === "function" ? opts.resolveQuestionAcrossWorkspaces : null;
  const searchMemory = typeof opts.searchMemory === "function" ? opts.searchMemory : null;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const touchActivity = typeof opts.touchActivity === "function" ? opts.touchActivity : () => {};
  const startedAtMs = typeof opts.startedAtMs === "number" ? opts.startedAtMs : Date.now();
  const version = String(opts.version || "0.7.0");
  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? opts.exoHome.trim() : "";
  const liveHostDiscoveryBlocked = isLiveHostDiscoveryBlocked(opts, process.env);
  const inTestRuntime = isTestRuntimeEnv(process.env);
  const hostsCacheTtlMs = typeof opts.hostsCacheTtlMs === "number"
    && Number.isFinite(opts.hostsCacheTtlMs)
    && opts.hostsCacheTtlMs >= 0
    ? opts.hostsCacheTtlMs
    : (inTestRuntime ? 0 : 3000);
  const remoteStatusTtlMs = hostsCacheTtlMs > 0 ? Math.max(hostsCacheTtlMs, 5000) : 0;
  const mobileUpdateTtlMs = hostsCacheTtlMs > 0 ? Math.max(hostsCacheTtlMs, 5000) : 0;
  const brainScanTtlMs = hostsCacheTtlMs;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const explicitBrainDirs = Array.isArray(opts.antigravityBrainDirs)
    ? opts.antigravityBrainDirs
    : (typeof opts.antigravityBrainDir === "string" && opts.antigravityBrainDir.trim()
      ? opts.antigravityBrainDir.trim()
      : "");
  const allowDefaultBrainScan = (!explicitBrainDirs || (Array.isArray(explicitBrainDirs) && explicitBrainDirs.length === 0))
    && !liveHostDiscoveryBlocked
    && !inTestRuntime
    && opts.isIsolated !== true
    && opts.disableBrainScan !== true;
  const effectiveBrainDirs = resolveBrainDirs(explicitBrainDirs, allowDefaultBrainScan);
  const ambientRealLsAddr = normalizeLoopbackHostPort(process.env.ANTIGRAVITY_LS_ADDRESS)?.address || "";
  const ambientRealCsrf = typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" ? process.env.ANTIGRAVITY_CSRF_TOKEN.trim() : "";
  const rawReadJsonBody = opts.readJsonBody;
  const { sendJson } = opts;

  function touchDeviceFromReq(req, body = null) {
    if (!touchMobileDevice || !req) return;
    const hdrs = req.headers && typeof req.headers === "object" ? req.headers : {};
    let deviceId = cleanStr(hdrs["x-exo-device-id"] || hdrs["x-device-id"] || "", 80);
    let deviceName = cleanStr(hdrs["x-exo-device-name"] || "", 80);
    let appVersion = cleanStr(hdrs["x-exo-app-version"] || "", 32);
    try {
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (!deviceId) deviceId = cleanStr(u.searchParams.get("deviceId") || "", 80);
      if (!deviceName) deviceName = cleanStr(u.searchParams.get("deviceName") || "", 80);
      if (!appVersion) appVersion = cleanStr(u.searchParams.get("appVersion") || "", 32);
    } catch {}
    const payload = (body && typeof body === "object" && !Array.isArray(body))
      ? body
      : ((req.body && typeof req.body === "object" && !Array.isArray(req.body)) ? req.body : null);
    if (payload) {
      if (!deviceId) deviceId = cleanStr(payload.deviceId || "", 80);
      if (!deviceName) deviceName = cleanStr(payload.deviceName || "", 80);
      if (!appVersion) appVersion = cleanStr(payload.appVersion || "", 32);
    }
    if (!deviceId || !EDGE_DEVICE_ID_RE.test(deviceId)) return;
    const transport = req.exoAuthenticatedEnvelope === true
      ? "remote_e2ee"
      : (req.exoLanBearerVerified === true ? "lan_http" : "mobile_http");
    try {
      touchMobileDevice(deviceId, {
        ...(deviceName ? { deviceName } : {}),
        ...(appVersion ? { appVersion } : {}),
        transport,
      });
    } catch {}
  }

  const readJsonBody = typeof rawReadJsonBody === "function"
    ? async (req, ...rest) => {
        const parsed = await rawReadJsonBody(req, ...rest);
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          const auth = String(req?.headers?.authorization || "").trim();
          if (req?.exoAuthenticatedEnvelope === true || req?.exoLanBearerVerified === true || /^Bearer\s+\S+/i.test(auth)) {
            touchDeviceFromReq(req, parsed);
          }
        }
        return parsed;
      }
    : rawReadJsonBody;
  const stateChangeListeners = new Set();
  if (typeof opts.onSessionStateChange === "function") {
    stateChangeListeners.add(opts.onSessionStateChange);
  }
  function notifySessionStateChange(info) {
    for (const fn of stateChangeListeners) {
      try { fn(info); } catch { /* isolate listener failure */ }
    }
  }
  // Only called after checkAccess has verified this Bearer. Local browser access is insufficient.
  function pairedPhone(req) {
    const auth = String(req.headers?.authorization || "").trim();
    if (!opts.checkAccess || !/^Bearer\s+\S+$/i.test(auth)) return null;
    return { deviceId: "http:" + createHash("sha256").update(auth.replace(/^Bearer\s+/i, "")).digest("hex") };
  }
  function pairedCodex(req) {
    const phone = pairedPhone(req);
    return phone && opts.codexMobile ? { ...phone, api: opts.codexMobile } : null;
  }
  const turnRelay = () => opts.getSessionRelay?.() || null;

  function isBlockedAgyChannel(targetAddr, csrfToken) {
    if (liveHostDiscoveryBlocked) return true;
    // Even when a test opts into allowLiveHostDiscovery for a local mock server,
    // never permit ambient real Antigravity LS credentials from parent process.env.
    if (inTestRuntime) {
      if (ambientRealLsAddr && targetAddr === ambientRealLsAddr) return true;
      if (ambientRealCsrf && csrfToken === ambientRealCsrf) return true;
    }
    return false;
  }

  // Memory-only Antigravity LS credentials (never persisted to disk, logs, or runtime.json)
  let agyCreds = null;
  const pairedHostsCache = new Map();
  let remoteStatusCache = { at: 0, value: null };
  let mobileUpdateCache = { at: 0, value: null, inFlight: null };
  let brainScanCache = { at: 0, value: null };
  const lastTelemetryEmitBySid = new Map();
  const agyLiveStateBySid = new Map();
  const agyActivities = [], approvalHistory = [], localResolvedApprovals = [];
  const titleCachePath = exoHome ? join(exoHome, "cache", "antigravity-titles.json") : "";
  const titleCacheMap = new Map();
  const knownSubagentIds = new Set();
  let titleCacheLoadedFromDisk = false;

  function sanitizeCachedTitleEntry(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const id = cleanStr(raw.id, 100);
    const title = cleanSingleLine(raw.title, 140);
    if (!id || isPlaceholderSessionTitle(title)) return null;
    return {
      id,
      title,
      summary: cleanSingleLine(raw.summary, 120),
      runState: cleanStr(raw.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE",
      updatedAt: cleanStr(raw.updatedAt, 60),
      workspaceDir: cleanStr(raw.workspaceDir, 400),
    };
  }

  function rememberSubagentId(rawId) {
    const id = cleanStr(rawId, 100);
    if (!id) return;
    knownSubagentIds.add(id);
    titleCacheMap.delete(id);
    if (knownSubagentIds.size > MAX_KNOWN_SUBAGENT_IDS) {
      const oldest = knownSubagentIds.values().next().value;
      if (oldest) knownSubagentIds.delete(oldest);
    }
  }

  function loadTitleCacheFromDisk(force = false) {
    if (!titleCachePath || (titleCacheLoadedFromDisk && !force)) return;
    titleCacheLoadedFromDisk = true;
    try {
      if (!existsSync(titleCachePath)) return;
      const st = statSync(titleCachePath);
      if (!st.isFile() || st.size <= 0 || st.size > MAX_TITLE_CACHE_READ_BYTES) return;
      const parsed = JSON.parse(readFileSync(titleCachePath, "utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
      if (Array.isArray(parsed.subagentIds)) {
        for (const sid of parsed.subagentIds.slice(-MAX_KNOWN_SUBAGENT_IDS)) {
          const cleanId = cleanStr(sid, 100);
          if (cleanId) knownSubagentIds.add(cleanId);
        }
      }
      const list = Array.isArray(parsed.entries) ? parsed.entries : (Array.isArray(parsed.sessions) ? parsed.sessions : []);
      for (const raw of list) {
        const entry = sanitizeCachedTitleEntry(raw);
        if (!entry || knownSubagentIds.has(entry.id)) continue;
        const prev = titleCacheMap.get(entry.id);
        if (!prev || parseTimestampMs(entry.updatedAt) >= parseTimestampMs(prev.updatedAt)) {
          titleCacheMap.set(entry.id, {
            ...entry,
            workspaceDir: entry.workspaceDir || prev?.workspaceDir || "",
          });
        }
      }
    } catch { /* non-fatal cache read */ }
  }

  let lastTitleCacheSig = "";
  let agySessionsCache = { at: 0, value: null, inFlight: null };

  function persistTitleCacheToDisk() {
    if (!titleCachePath) return;
    try {
      const sorted = sortSessionsByActivity([...titleCacheMap.values()].filter((e) => !knownSubagentIds.has(e.id)))
        .slice(0, MAX_TITLE_CACHE_ENTRIES)
        .map((e) => ({
          id: e.id,
          title: e.title,
          summary: e.summary,
          runState: e.runState,
          updatedAt: e.updatedAt,
          workspaceDir: e.workspaceDir,
        }));
      const subagentIds = [...knownSubagentIds].slice(-MAX_KNOWN_SUBAGENT_IDS);
      const stableSig = JSON.stringify({ entries: sorted, subagentIds });
      if (stableSig === lastTitleCacheSig) return;
      let entries = sorted;
      let payload = JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), entries, subagentIds });
      while (Buffer.byteLength(payload, "utf8") > MAX_TITLE_CACHE_BYTES && entries.length > 1) {
        entries = entries.slice(0, Math.max(1, Math.floor(entries.length * 0.75)));
        payload = JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), entries, subagentIds });
      }
      if (Buffer.byteLength(payload, "utf8") > MAX_TITLE_CACHE_BYTES) return;
      mkdirSync(dirname(titleCachePath), { recursive: true });
      const tmp = `${titleCachePath}.${process.pid}.${Date.now()}.tmp`;
      writeFileSync(tmp, `${payload}\n`, "utf8");
      try { renameSync(tmp, titleCachePath); } catch {
        try { writeFileSync(titleCachePath, `${payload}\n`, "utf8"); } finally { try { rmSync(tmp, { force: true }); } catch {} }
      }
      lastTitleCacheSig = stableSig;
    } catch { /* non-fatal cache write */ }
  }

  function resolveAntigravityDisplayTitle(conv, cachedEntry, ws, cid) {
    const annTitle = cleanSingleLine(conv?.annotations?.title, 140);
    if (!isPlaceholderSessionTitle(annTitle)) {
      return sanitizeHumanSessionTitle(annTitle, { hostId: "antigravity", workspaceDir: ws, sessionId: cid, exoHome });
    }
    const summaryTitle = cleanSingleLine(conv?.state?.summary, 48);
    if (!isPlaceholderSessionTitle(summaryTitle)) {
      return sanitizeHumanSessionTitle(summaryTitle, { hostId: "antigravity", workspaceDir: ws, sessionId: cid, exoHome });
    }
    const cachedTitle = cleanSingleLine(cachedEntry?.title, 140);
    if (!isPlaceholderSessionTitle(cachedTitle)) {
      return sanitizeHumanSessionTitle(cachedTitle, { hostId: "antigravity", workspaceDir: ws, sessionId: cid, exoHome });
    }
    return sanitizeHumanSessionTitle("", { hostId: "antigravity", workspaceDir: ws, sessionId: cid, exoHome });
  }

  function pushResolvedApproval(entry) {
    const qid = cleanStr(entry?.questionId, 100), ch = cleanStr(entry?.choice, 120);
    if (!qid || !ch) return null;
    const workspaceDir = cleanStr(entry?.workspaceDir, 400);
    const rec = { questionId: qid, choice: ch, resolvedAt: cleanStr(entry?.resolvedAt, 60) || new Date().toISOString(), resolvedBy: cleanStr(entry?.resolvedBy, 60) || "desktop",
      ...(workspaceDir ? { workspaceDir } : {}) };
    try { globalThis[APPROVAL_REGISTRY_KEY]?.recordResolved?.(rec); } catch {}
    const idx = localResolvedApprovals.findIndex((x) => x.questionId === qid && (workspaceDir ? sameWorkspace(x.workspaceDir, workspaceDir) : !x.workspaceDir));
    if (idx >= 0) localResolvedApprovals.splice(idx, 1);
    localResolvedApprovals.unshift(rec);
    if (localResolvedApprovals.length > MAX_RESOLVED_HISTORY) localResolvedApprovals.length = MAX_RESOLVED_HISTORY;
    return rec;
  }
  function listRecentlyResolved() {
    const fromReg = globalThis[APPROVAL_REGISTRY_KEY]?.listResolved?.(MAX_RESOLVED_HISTORY);
    const byId = new Map();
    // Older approval registries strip workspaceDir. Suppress only their own
    // unscoped copy of the same event, not other projects with this number.
    const signature = item => JSON.stringify([item.questionId,item.choice,item.resolvedAt,item.resolvedBy]);
    const scoped = new Set(localResolvedApprovals.filter(x=>x.workspaceDir).map(signature));
    for (const item of [...localResolvedApprovals, ...(Array.isArray(fromReg) ? fromReg : [])]) {
      if (!item?.questionId) continue;
      const workspaceDir = cleanStr(item.workspaceDir,400);
      if (!workspaceDir && scoped.has(signature(item)) && !localResolvedApprovals.includes(item)) continue;
      const key = JSON.stringify([workspaceDir,item.questionId]);
      const prev = byId.get(key);
      if (!prev || String(item.resolvedAt || "") > String(prev.resolvedAt || "")) byId.set(key, {
        questionId: item.questionId, choice: item.choice, resolvedAt: item.resolvedAt, resolvedBy: item.resolvedBy,
        ...(workspaceDir ? { workspaceDir } : {}),
      });
    }
    return [...byId.values()].sort((a, b) => String(b.resolvedAt || "").localeCompare(String(a.resolvedAt || ""))).slice(0, MAX_RESOLVED_HISTORY);
  }
  function matchMemoryRefs(queryText) {
    const q = cleanStr(queryText, 240);
    if (!searchMemory || q.length < 2) return [];
    try {
      const res = searchMemory(q);
      const activeHits = !res || res.abstained || !Array.isArray(res.hits) ? [] : res.hits.filter((h) => h && typeof h.path === "string" && h.path.startsWith("cortex/") && !h.path.startsWith("cortex/archive/") && h.stale !== true && Number(h.score || 0) > 0);
      const topScore = activeHits.length > 0 ? Number(activeHits[0].score || 0) : 0;
      const out = [], seen = new Set();
      for (const h of activeHits) {
        if (seen.has(h.path) || (topScore > 0 && Number(h.score || 0) < topScore * 0.35)) continue;
        seen.add(h.path);
        const ls = Number.isInteger(h.lineStart) && h.lineStart > 0 ? h.lineStart : 1;
        out.push({ path: h.path, title: cleanStr(h.title || h.headingPath || h.path, 120), lineStart: ls, lineEnd: Number.isInteger(h.lineEnd) && h.lineEnd >= ls ? h.lineEnd : ls, summary: cleanStr(h.snippet || h.preview || h.text || "", 180) });
        if (out.length >= 2) break;
      }
      return out;
    } catch { return []; }
  }

  function mergeAntigravityLiveState(baseSession, hookLive, nowMs = nowFn()) {
    const baseRun = isRunningState(baseSession?.runState);
    const basePhase = cleanStr(baseSession?.phase, 40) || (baseRun ? "waiting_llm" : "idle");
    const baseStatusText = cleanStr(baseSession?.statusText, 120);
    const baseToolName = cleanStr(baseSession?.toolName, 80);
    const baseStepIndex = typeof baseSession?.stepIndex === "number" && Number.isFinite(baseSession.stepIndex) ? baseSession.stepIndex : null;
    const basePhaseSince = cleanStr(baseSession?.phaseSince, 60);
    const baseLatestError = cleanStr(baseSession?.latestError, 240);
    const baseMtimeMs = parseTimestampMs(baseSession?.updatedAt);

    if (!hookLive) {
      return {
        runState: baseRun ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE",
        phase: baseRun ? basePhase : "idle",
        statusText: baseRun ? (baseStatusText || "正在深度思考") : "待命中",
        toolName: baseRun ? baseToolName : "",
        stepIndex: baseStepIndex,
        phaseSince: baseRun ? basePhaseSince : "",
        latestError: baseLatestError,
      };
    }

    // 1. True Stop guard: suppress stale transcript file-flush jitter within 3s (or older than Stop)
    if (hookLive.stoppedAtMs > 0) {
      const withinGuard = (nowMs - hookLive.stoppedAtMs) < STOP_IDLE_GUARD_MS;
      const fileNotNewerThanGuard = !baseMtimeMs || baseMtimeMs <= hookLive.stoppedAtMs + STOP_IDLE_GUARD_MS;
      if (withinGuard || fileNotNewerThanGuard) {
        return {
          runState: "RUN_STATE_IDLE",
          phase: "idle",
          statusText: "待命中",
          toolName: "",
          stepIndex: hookLive.stepIndex ?? baseStepIndex,
          phaseSince: hookLive.phaseSince || "",
          latestError: hookLive.latestError || "",
        };
      }
    }

    // 2. Stop(fullyIdle: false) -> keep RUN_STATE_RUNNING in background_task phase up to 15 min
    const hookBgActive = hookLive.phase === "background_task"
      && isRunningState(hookLive.runState)
      && (nowMs - hookLive.updatedAtMs) < TRANSCRIPT_LIVE_FRESH_MS;
    if (hookBgActive) {
      const baseNewerActivePhase = baseRun
        && baseMtimeMs > hookLive.updatedAtMs + 500
        && basePhase !== "background_task";
      if (!baseNewerActivePhase) {
        return {
          runState: "RUN_STATE_RUNNING",
          phase: "background_task",
          statusText: hookLive.statusText || "后台任务/子助手运行中",
          toolName: hookLive.toolName || baseToolName,
          stepIndex: hookLive.stepIndex ?? baseStepIndex,
          phaseSince: hookLive.phaseSince || basePhaseSince,
          latestError: hookLive.latestError || baseLatestError,
        };
      }
    }

    // 3. Active Hook telemetry within 5-minute grace window (300_000 ms)
    const hookFreshRunning = isRunningState(hookLive.runState)
      && (nowMs - hookLive.updatedAtMs) < HOOK_RUNNING_FRESH_MS;
    if (hookFreshRunning && baseRun) {
      // Prefer transcript's finer phase (e.g. running_tool with toolName, api_retry) when fresh
      const baseHasFinerPhase = basePhase === "running_tool" || basePhase === "api_retry" || basePhase === "background_task";
      const baseIsFreshEnough = baseMtimeMs >= hookLive.updatedAtMs - 1000;
      const preferBase = baseHasFinerPhase && (baseIsFreshEnough || hookLive.phase === "waiting_llm");
      if (preferBase) {
        return {
          runState: "RUN_STATE_RUNNING",
          phase: basePhase,
          statusText: baseStatusText || hookLive.statusText || "正在深度思考",
          toolName: baseToolName || hookLive.toolName,
          stepIndex: baseStepIndex ?? hookLive.stepIndex,
          phaseSince: basePhaseSince || hookLive.phaseSince,
          latestError: baseLatestError || hookLive.latestError,
        };
      }
      return {
        runState: "RUN_STATE_RUNNING",
        phase: hookLive.phase || basePhase,
        statusText: hookLive.statusText || baseStatusText || "正在深度思考",
        toolName: hookLive.toolName || baseToolName,
        stepIndex: hookLive.stepIndex ?? baseStepIndex,
        phaseSince: hookLive.phaseSince || basePhaseSince,
        latestError: hookLive.latestError || baseLatestError,
      };
    }

    if (hookFreshRunning) {
      return {
        runState: "RUN_STATE_RUNNING",
        phase: hookLive.phase || "waiting_llm",
        statusText: hookLive.statusText || "正在深度思考",
        toolName: hookLive.toolName || "",
        stepIndex: hookLive.stepIndex ?? baseStepIndex,
        phaseSince: hookLive.phaseSince || "",
        latestError: hookLive.latestError || "",
      };
    }

    if (baseRun) {
      return {
        runState: "RUN_STATE_RUNNING",
        phase: basePhase,
        statusText: baseStatusText || "正在深度思考",
        toolName: baseToolName,
        stepIndex: baseStepIndex ?? hookLive.stepIndex,
        phaseSince: basePhaseSince,
        latestError: baseLatestError,
      };
    }

    return {
      runState: "RUN_STATE_IDLE",
      phase: "idle",
      statusText: "待命中",
      toolName: "",
      stepIndex: baseStepIndex ?? hookLive.stepIndex,
      phaseSince: "",
      latestError: baseLatestError || hookLive.latestError || "",
    };
  }

  function recordAntigravityTelemetry({
    agyChannel,
    conversationId,
    parentConversationId,
    modelName,
    cwd,
    hookEvent,
    fullyIdle,
    stepIdx,
    invocationNum,
    toolName,
    terminationReason,
    hasError,
    error,
    event,
  } = {}) {
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    let credsUpdated = false;
    if (agyChannel && typeof agyChannel === "object") {
      const target = normalizeLoopbackHostPort(agyChannel.lsAddress);
      const csrfToken = typeof agyChannel.csrfToken === "string" ? agyChannel.csrfToken.trim() : "";
      if (target && csrfToken && !isBlockedAgyChannel(target.address, csrfToken)) {
        const changed = !agyCreds || agyCreds.lsAddress !== target.address || agyCreds.csrfToken !== csrfToken;
        agyCreds = { lsAddress: target.address, csrfToken, updatedAt: nowIso };
        credsUpdated = changed;
        if (changed) {
          pairedHostsCache.clear();
          agySessionsCache = { at: 0, value: null, inFlight: null };
        }
      }
    }
    loadTitleCacheFromDisk();
    const cleanCwd = cleanStr(cwd, 400);
    const sid = cleanStr(conversationId, 80) || `hook-${nowMs}`;
    if (cleanStr(parentConversationId, 120)) {
      if (conversationId) rememberSubagentId(sid);
      if (credsUpdated) {
        emitEvent("shell.updated", { hostId: "antigravity", callable: true, mode: "conversation_service", at: nowIso });
      }
      return;
    }
    const cachedTitle = cleanSingleLine(titleCacheMap.get(sid)?.title, 140);
    const rawTitle = cleanSingleLine(event?.title || hookEvent || "", 120);
    const preferredRaw = !isPlaceholderSessionTitle(rawTitle) ? rawTitle : (!isPlaceholderSessionTitle(cachedTitle) ? cachedTitle : rawTitle);
    const title = sanitizeHumanSessionTitle(preferredRaw, {
      hostId: "antigravity",
      workspaceDir: cleanCwd,
      sessionId: sid,
      exoHome,
    });
    const projHint = cleanCwd ? resolveHumanProjectName(cleanCwd, { exoHome }) : "";
    const detail = cleanStr(event?.detail || [modelName, projHint].filter(Boolean).join(" · "), 160);
    const cleanHook = cleanStr(hookEvent, 40);
    const cleanToolName = cleanSingleLine(toolName, 80);
    const cleanReason = cleanStr(terminationReason, 80);
    const cleanErr = cleanSingleLine(error, 240);
    const parsedStepIdx = typeof stepIdx === "number" && Number.isFinite(stepIdx) && stepIdx >= 0
      ? Math.floor(stepIdx)
      : null;

    const prevLive = agyLiveStateBySid.get(sid) || null;
    const prevAct = agyActivities.find((a) => a?.id === sid) || null;

    let finalRunState = "";
    let finalPhase = "";
    let finalStatusText = "";
    let finalToolName = cleanToolName;
    let finalStepIndex = parsedStepIdx ?? prevLive?.stepIndex ?? null;
    let finalLatestError = cleanErr;
    let stoppedAtMs = prevLive?.stoppedAtMs || 0;

    if (cleanHook === "Stop") {
      const isCanceled = /^(USER_CANCELED|USER_CANCELLED|CANCELLED|CANCELED)$/i.test(cleanReason);
      const isFatalError = /^(ERROR|FAILED|ABORTED)$/i.test(cleanReason) || hasError === true || Boolean(cleanErr);
      const isBackgroundActive = fullyIdle === false && !isCanceled && !isFatalError;
      if (isBackgroundActive) {
        finalRunState = "RUN_STATE_RUNNING";
        finalPhase = "background_task";
        finalStatusText = "后台任务/子助手运行中";
        stoppedAtMs = 0;
      } else {
        finalRunState = "RUN_STATE_IDLE";
        finalPhase = "idle";
        finalStatusText = "待命中";
        finalToolName = "";
        stoppedAtMs = nowMs;
      }
    } else if (cleanHook === "SessionEnd") {
      finalRunState = "RUN_STATE_IDLE";
      finalPhase = "idle";
      finalStatusText = "待命中";
      finalToolName = "";
      stoppedAtMs = nowMs;
    } else if (cleanHook === "PreInvocation" || cleanHook === "UserPromptSubmit") {
      finalRunState = "RUN_STATE_RUNNING";
      stoppedAtMs = 0;
      finalLatestError = "";
      if (cleanToolName) {
        finalPhase = "running_tool";
        finalStatusText = `正在执行工具：${cleanToolName}`;
      } else {
        finalPhase = "waiting_llm";
        finalStatusText = "正在深度思考";
      }
    } else if (cleanHook === "PreToolUse" || cleanHook === "PostToolUse") {
      finalRunState = "RUN_STATE_RUNNING";
      finalPhase = "running_tool";
      finalStatusText = cleanToolName ? `正在执行工具：${cleanToolName}` : "正在执行工具";
      stoppedAtMs = 0;
    } else if (cleanHook === "SubagentStart" || cleanHook === "SubagentStop") {
      finalRunState = "RUN_STATE_RUNNING";
      finalPhase = "background_task";
      finalStatusText = "后台任务/子助手运行中";
      stoppedAtMs = 0;
    } else {
      // SessionStart or unknown telemetry: inspect local transcript first; avoid fabricating busy on fresh idle start
      if (effectiveBrainDirs.length > 0 && UUID_RE.test(sid)) {
        const located = resolveSafeBrainTranscriptAcrossDirs(effectiveBrainDirs, sid);
        if (located && located.stat.size > 0) {
          const livePhase = inspectBrainTranscriptLiveState(
            located.filePath,
            located.stat.size,
            located.stat.mtimeMs,
            nowMs,
            { ctimeMs: located.stat.ctimeMs, ino: located.stat.ino },
          );
          finalRunState = livePhase.runState;
          finalPhase = livePhase.phase;
          finalStatusText = livePhase.statusText;
          if (!finalToolName && livePhase.toolName) finalToolName = livePhase.toolName;
          if (finalStepIndex === null && livePhase.stepIndex !== null) finalStepIndex = livePhase.stepIndex;
          if (!finalLatestError && livePhase.latestError) finalLatestError = livePhase.latestError;
        }
      }
      if (!finalRunState) {
        if (cleanHook === "SessionStart") {
          finalRunState = prevLive?.runState || prevAct?.runState || "RUN_STATE_IDLE";
          finalPhase = prevLive?.phase || (isRunningState(finalRunState) ? "waiting_llm" : "idle");
          finalStatusText = prevLive?.statusText || (isRunningState(finalRunState) ? "正在深度思考" : "待命中");
        } else {
          finalRunState = prevLive?.runState || prevAct?.runState || "RUN_STATE_RUNNING";
          finalPhase = prevLive?.phase || (isRunningState(finalRunState) ? "waiting_llm" : "idle");
          finalStatusText = prevLive?.statusText || (isRunningState(finalRunState) ? "正在深度思考" : "待命中");
        }
      }
    }

    const phaseSince = prevLive && prevLive.runState === finalRunState && prevLive.phase === finalPhase && prevLive.phaseSince
      ? prevLive.phaseSince
      : nowIso;

    if ((conversationId || rawTitle) && !knownSubagentIds.has(sid)) {
      const nextLive = {
        id: sid,
        runState: finalRunState,
        phase: finalPhase,
        statusText: finalStatusText,
        toolName: finalToolName,
        stepIndex: finalStepIndex,
        phaseSince,
        latestError: finalLatestError,
        hookEvent: cleanHook,
        fullyIdle: typeof fullyIdle === "boolean" ? fullyIdle : null,
        terminationReason: cleanReason,
        modelName: cleanStr(modelName, 80),
        workspaceDir: cleanCwd || prevLive?.workspaceDir || "",
        invocationNum: typeof invocationNum === "number" && Number.isFinite(invocationNum) ? Math.floor(invocationNum) : null,
        stoppedAtMs,
        updatedAt: nowIso,
        updatedAtMs: nowMs,
      };
      agyLiveStateBySid.set(sid, nextLive);
      if (agyLiveStateBySid.size > MAX_AGY_ACTIVITIES * 4) {
        const oldestKey = agyLiveStateBySid.keys().next().value;
        if (oldestKey) agyLiveStateBySid.delete(oldestKey);
      }

      agyActivities.unshift({
        id: sid,
        hostId: "antigravity",
        title,
        ...(cleanCwd ? { workspaceDir: cleanCwd, projectName: projHint } : {}),
        detail,
        hookEvent: cleanHook,
        runState: finalRunState,
        phase: finalPhase,
        statusText: finalStatusText,
        ...(finalToolName ? { toolName: finalToolName } : {}),
        ...(finalStepIndex !== null ? { stepIndex: finalStepIndex } : {}),
        ...(phaseSince ? { phaseSince } : {}),
        ...(finalLatestError ? { latestError: finalLatestError } : {}),
        updatedAt: nowIso,
        source: "hook_telemetry",
      });
      if (agyActivities.length > MAX_AGY_ACTIVITIES) agyActivities.length = MAX_AGY_ACTIVITIES;

      // Invalidate caches and notify SSE + external cache-invalidation listeners on any state/phase/statusText change
      const prevEmit = lastTelemetryEmitBySid.get(sid);
      const stateFlipped = !prevEmit || prevEmit.runState !== finalRunState;
      const phaseOrTextChanged = !prevEmit || prevEmit.phase !== finalPhase || prevEmit.statusText !== finalStatusText;
      const shouldInvalidate = stateFlipped || phaseOrTextChanged || (nowMs - prevEmit.at >= 2500);
      if (shouldInvalidate) {
        agySessionsCache = { at: 0, value: null, inFlight: null };
        brainScanCache = { at: 0, value: null };
        pairedHostsCache.clear();
        notifySessionStateChange({
          hostId: "antigravity",
          sessionId: sid,
          runState: finalRunState,
          phase: finalPhase,
          statusText: finalStatusText,
          toolName: finalToolName,
          stepIndex: finalStepIndex,
          phaseSince,
          latestError: finalLatestError,
          at: nowIso,
        });
      }
      const shouldEmitSse = stateFlipped || (phaseOrTextChanged && (!prevEmit || nowMs - prevEmit.at >= 200));
      if (shouldEmitSse) {
        lastTelemetryEmitBySid.set(sid, {
          runState: finalRunState,
          phase: finalPhase,
          statusText: finalStatusText,
          at: nowMs,
        });
        emitEvent("shell.updated", {
          hostId: "antigravity",
          sessionId: sid,
          runState: finalRunState,
          phase: finalPhase,
          statusText: finalStatusText,
          ...(finalToolName ? { toolName: finalToolName } : {}),
          ...(finalStepIndex !== null ? { stepIndex: finalStepIndex } : {}),
          ...(phaseSince ? { phaseSince } : {}),
          ...(finalLatestError ? { latestError: finalLatestError } : {}),
          at: nowIso,
        });
      } else if (shouldInvalidate && prevEmit) {
        lastTelemetryEmitBySid.set(sid, { ...prevEmit, at: nowMs });
      }
    }
    if (credsUpdated) {
      emitEvent("shell.updated", { hostId: "antigravity", callable: true, mode: "conversation_service", at: nowIso });
    }
  }

  function primarySnapshot() {
    try { return getStateSnapshot() || null; } catch { return null; }
  }
  function buildHostsList(snap = primarySnapshot()) {
    const connected = getConnectedShells();
    const shells = Array.isArray(connected) ? connected.filter((s) => s && s.connected !== false) : [];
    const cols = snap?.tickets?.columns || {};
    const activeDshCount = (Array.isArray(cols.inProgress) ? cols.inProgress.length : 0) + (Array.isArray(cols.inReview) ? cols.inReview.length : 0);
    const hosts = [], seen = new Set();
    for (const s of shells) {
      seen.add(s.hostId);
      const isAgy = s.hostId === "antigravity", hasAgyLs = isAgy && Boolean(agyCreds);
      const provides = Array.isArray(s.provides) ? s.provides.map((p) => ({ ...p })) : [];
      if (hasAgyLs && !provides.some((p) => p?.id === "session.sendMessage")) {
        provides.push({ id: "session.sendMessage", label: "直连发起反重力任务", mode: "conversation_service" });
      }
      const rpcProv = provides.find((p) => p?.mode === "rpc");
      const callable = Boolean(s.callable || hasAgyLs);
      const mode = hasAgyLs ? "conversation_service" : (s.callable ? (rpcProv && !s.callbackUrl ? "rpc" : "command") : "hook_only");
      const status = callable ? "在线 · 可直连" : "在线 · 仅留信";
      hosts.push({
        hostId: s.hostId, hostName: s.hostName || s.hostId, online: true, callable, status, provides, mode,
        ...(typeof s.supportsCreateLive === "boolean" ? { supportsCreateLive: s.supportsCreateLive } : {}),
        ...(Array.isArray(s.models) ? { models: sanitizeModelOptions(s.models, 32) } : {}),
        activeSessionsCount: isAgy ? agyActivities.length : (s.hostId === "dsh" ? activeDshCount : 0), updatedAt: s.updatedAt || "",
      });
    }
    if (!seen.has("antigravity") && (agyCreds || agyActivities.length > 0)) {
      const callable = Boolean(agyCreds);
      hosts.push({
        hostId: "antigravity",
        hostName: "Antigravity",
        online: true,
        callable,
        status: callable ? "在线 · 可直连" : "在线 · 仅留信",
        provides: callable ? [{ id: "session.sendMessage", label: "直连发起反重力任务", mode: "conversation_service" }] : [],
        mode: callable ? "conversation_service" : "hook_only",
        activeSessionsCount: agyActivities.length,
        updatedAt: agyCreds?.updatedAt || agyActivities[0]?.updatedAt || "",
      });
    }
    return hosts;
  }

  async function dispatchInternalJson(path, body) {
    let status = 200;
    const chunks = [];
    const synReq = { method: body === undefined ? "GET" : "POST", url: path, headers: { host: "127.0.0.1", "content-type": "application/json" }, socket: { remoteAddress: "127.0.0.1" }, body };
    const synRes = {
      statusCode: 200, writableEnded: false, headersSent: false, setHeader() {},
      write(c) { if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c), "utf8")); },
      end(c) { if (c !== undefined) this.write(c); status = this.statusCode || 200; this.writableEnded = true; this.headersSent = true; },
    };
    await webServer.dispatch(synReq, synRes);
    const raw = Buffer.concat(chunks).toString("utf8").trim();
    let data = {};
    if (raw) { try { data = JSON.parse(raw); } catch { data = { rawText: raw }; } }
    return { status, data };
  }

  async function recordToSharedTimeline(topic, message, detail = "", actor = "human:mobile", workspaceDir = "") {
    const cleanTopic = cleanStr(topic, 80) || "mobile", baseMsg = cleanStr(message, 280) || cleanTopic, cleanDetail = cleanStr(detail, 280);
    const fullMessage = cleanDetail && !baseMsg.includes(cleanDetail) ? `${baseMsg}（${cleanDetail}）` : baseMsg;
    if (invokeKernelTool) {
      try {
        const result = await invokeKernelTool("wb_sync", {
          to: "broadcast", topic: cleanTopic, message: fullMessage, ...(cleanDetail ? { data: { detail: cleanDetail } } : {}),
        }, { actor, role: "coordinator", ...(workspaceDir ? { workspaceDir } : {}) });
        if (result?.ok !== false && !result?.error) return true;
      } catch {}
    }
    emitEvent("mobile.timeline", { topic: cleanTopic, message: fullMessage, detail: cleanDetail, actor, workspaceDir, at: new Date().toISOString() });
    return false;
  }

  function dedupeAgyActivities() {
    const byId = new Map();
    for (const item of agyActivities) {
      const id = cleanStr(item?.id, 100);
      if (!id) continue;
      const prev = byId.get(id);
      if (!prev) {
        byId.set(id, { ...item });
      } else if (!prev.workspaceDir && item.workspaceDir) {
        prev.workspaceDir = item.workspaceDir;
        if (item.projectName) prev.projectName = item.projectName;
      }
    }
    return [...byId.values()];
  }

  function getCachedBrainScan(forceRefresh = false) {
    if (!effectiveBrainDirs.length) return null;
    const now = nowFn();
    if (!forceRefresh && brainScanTtlMs > 0 && brainScanCache.value && now - brainScanCache.at < brainScanTtlMs) {
      return brainScanCache.value;
    }
    const value = scanAntigravityBrainSessions(effectiveBrainDirs, { knownSubagentIds, nowMs: now, forceRefresh });
    if (brainScanTtlMs > 0) {
      brainScanCache = { at: nowFn(), value };
    }
    return value;
  }

  function buildCachedFallbackSessions({ forceRefresh = false } = {}) {
    loadTitleCacheFromDisk();
    const nowMs = nowFn();
    const byId = new Map();
    let hasBrainLive = false;
    let hasCachedEntries = false;

    // 1. Live read-only projection from official local Antigravity brain transcripts (never writes transcript text to disk)
    if (effectiveBrainDirs.length > 0) {
      const scan = getCachedBrainScan(forceRefresh);
      for (const sid of scan.subagentIds) {
        rememberSubagentId(sid);
      }
      for (const live of scan.sessions) {
        if (!live?.id || knownSubagentIds.has(live.id)) continue;
        hasBrainLive = true;
        // Optional enrichment only: prefer official annotations.title from titleCache if present and non-placeholder
        const cached = titleCacheMap.get(live.id);
        const ws = cleanStr(cached?.workspaceDir || live.workspaceDir, 400);
        const preferredTitle = cached && !isPlaceholderSessionTitle(cached.title) ? cached.title : live.title;
        const liveTs = parseTimestampMs(live.updatedAt);
        const cachedTs = parseTimestampMs(cached?.updatedAt);
        byId.set(live.id, {
          id: live.id,
          sessionId: live.id,
          hostId: "antigravity",
          title: sanitizeHumanSessionTitle(preferredTitle, { hostId: "antigravity", workspaceDir: ws, sessionId: live.id, exoHome }),
          workspaceDir: ws,
          ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
          summary: cleanSingleLine(cached?.summary || live.summary, 180),
          runState: cleanStr(live.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE",
          phase: cleanStr(live.phase, 40) || (isRunningState(live.runState) ? "waiting_llm" : "idle"),
          ...(live.statusText ? { statusText: live.statusText } : {}),
          ...(live.toolName ? { toolName: live.toolName } : {}),
          ...(typeof live.stepIndex === "number" ? { stepIndex: live.stepIndex } : {}),
          ...(live.phaseSince ? { phaseSince: live.phaseSince } : {}),
          ...(live.latestError ? { latestError: live.latestError } : {}),
          updatedAt: liveTs >= cachedTs ? live.updatedAt : cleanStr(cached?.updatedAt, 60),
          source: "brain_live",
        });
      }
    }

    // 2. Optional supplement from titleCache for sessions not yet present in live brain scan
    for (const entry of titleCacheMap.values()) {
      if (!entry?.id || knownSubagentIds.has(entry.id)) continue;
      hasCachedEntries = true;
      if (byId.has(entry.id)) continue;
      const ws = cleanStr(entry.workspaceDir, 400);
      byId.set(entry.id, {
        id: entry.id,
        sessionId: entry.id,
        hostId: "antigravity",
        title: sanitizeHumanSessionTitle(entry.title, { hostId: "antigravity", workspaceDir: ws, sessionId: entry.id, exoHome }),
        workspaceDir: ws,
        ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
        summary: cleanSingleLine(entry.summary, 180),
        runState: cleanStr(entry.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE",
        phase: isRunningState(entry.runState) ? "waiting_llm" : "idle",
        statusText: isRunningState(entry.runState) ? "正在深度思考" : "待命中",
        updatedAt: cleanStr(entry.updatedAt, 60),
        source: "title_cache",
      });
    }

    // 3. Merge live hook telemetry (PreInvocation 5min window, Stop(fullyIdle:false), Stop 3s guard)
    for (const act of dedupeAgyActivities()) {
      const id = cleanStr(act?.id, 100);
      if (!id || knownSubagentIds.has(id)) continue;
      const hookLive = agyLiveStateBySid.get(id) || null;
      const prev = byId.get(id);
      if (!prev) {
        if (effectiveBrainDirs.length > 0 && UUID_RE.test(id)) {
          const located = resolveSafeBrainTranscriptAcrossDirs(effectiveBrainDirs, id);
          if (located && located.stat.size > 0) {
            const inspected = inspectBrainTranscriptHeader(located.filePath, located.stat.size);
            if (inspected.kind === "subagent") {
              rememberSubagentId(id);
              continue;
            }
          }
        }
        const merged = mergeAntigravityLiveState(act, hookLive, nowMs);
        byId.set(id, {
          ...act,
          sessionId: act.sessionId || id,
          runState: merged.runState,
          phase: merged.phase,
          statusText: merged.statusText,
          ...(merged.toolName ? { toolName: merged.toolName } : {}),
          ...(typeof merged.stepIndex === "number" ? { stepIndex: merged.stepIndex } : {}),
          ...(merged.phaseSince ? { phaseSince: merged.phaseSince } : {}),
          ...(merged.latestError ? { latestError: merged.latestError } : {}),
        });
        continue;
      }
      const ws = cleanStr(prev.workspaceDir || act.workspaceDir, 400);
      const actNewer = parseTimestampMs(act.updatedAt) >= parseTimestampMs(prev.updatedAt);
      const title = !isPlaceholderSessionTitle(prev.title)
        ? prev.title
        : (!isPlaceholderSessionTitle(act.title)
          ? act.title
          : sanitizeHumanSessionTitle(act.title, { hostId: "antigravity", workspaceDir: ws, sessionId: id, exoHome }));
      const merged = mergeAntigravityLiveState(prev, hookLive, nowMs);
      byId.set(id, {
        ...prev,
        ...act,
        id,
        sessionId: id,
        hostId: "antigravity",
        title,
        workspaceDir: ws,
        ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
        summary: prev.summary || cleanSingleLine(act.summary, 180),
        runState: merged.runState,
        phase: merged.phase,
        statusText: merged.statusText,
        ...(merged.toolName ? { toolName: merged.toolName } : {}),
        ...(typeof merged.stepIndex === "number" ? { stepIndex: merged.stepIndex } : {}),
        ...(merged.phaseSince ? { phaseSince: merged.phaseSince } : {}),
        ...(merged.latestError ? { latestError: merged.latestError } : {}),
        updatedAt: actNewer ? cleanStr(act.updatedAt, 60) : prev.updatedAt,
        source: prev.source === "brain_live" || prev.source === "title_cache" ? prev.source : act.source,
      });
    }
    return { sessions: sortSessionsByActivity([...byId.values()]), hasBrainLive, hasCachedEntries };
  }

  async function queryAntigravitySessionsUncached({ forceRefresh = false } = {}) {
    loadTitleCacheFromDisk();
    const nowMs = nowFn();
    if (liveHostDiscoveryBlocked || !agyCreds || isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) {
      const fb = buildCachedFallbackSessions({ forceRefresh });
      return {
        hostId: "antigravity",
        hostName: "Antigravity",
        source: fb.hasBrainLive ? "brain_live" : (fb.hasCachedEntries ? "title_cache" : "hook_telemetry"),
        hasLsCredentials: false,
        sessions: fb.sessions,
      };
    }
    try {
      const res = await postAntigravityConnect(agyCreds, "ListConversations", { pageSize: MAX_AGY_LIST_PAGE_SIZE, includeArchived: false }, 6000);
      if (res.status >= 200 && res.status < 300 && Array.isArray(res.data?.conversations)) {
        const rawConvs = res.data.conversations;
        const sessions = [];
        for (const c of rawConvs) {
          const cid = cleanStr(c?.id, 100);
          if (!cid) continue;
          if (isAntigravitySubagent(c)) {
            rememberSubagentId(cid);
            continue;
          }
          knownSubagentIds.delete(cid);
          const cachedEntry = titleCacheMap.get(cid) || null;
          const ws = cleanStr(
            c?.workspaceDir || agyActivities.find((a) => a.id === cid && a.workspaceDir)?.workspaceDir || cachedEntry?.workspaceDir,
            400,
          );
          const title = resolveAntigravityDisplayTitle(c, cachedEntry, ws, cid);
          const summary = cleanSingleLine(c?.state?.summary, 180);
          let baseRunState = cleanStr(c?.state?.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE";
          let basePhase = isRunningState(baseRunState) ? "waiting_llm" : "idle";
          let baseStatusText = isRunningState(baseRunState) ? "正在深度思考" : "待命中";
          let baseToolName = "";
          let baseStepIndex = null;
          let basePhaseSince = "";
          let baseLatestError = "";
          let updatedAt = cleanStr(c?.state?.updateTime || c?.metadata?.createTime || cachedEntry?.updatedAt, 60);

          if (effectiveBrainDirs.length > 0 && UUID_RE.test(cid)) {
            const located = resolveSafeBrainTranscriptAcrossDirs(effectiveBrainDirs, cid);
            if (located && located.stat.size > 0) {
              const livePhase = inspectBrainTranscriptLiveState(
                located.filePath,
                located.stat.size,
                located.stat.mtimeMs,
                nowMs,
                { ctimeMs: located.stat.ctimeMs, ino: located.stat.ino, forceRefresh },
              );
              if (isRunningState(livePhase.runState)) {
                baseRunState = "RUN_STATE_RUNNING";
                basePhase = livePhase.phase;
                baseStatusText = livePhase.statusText;
                baseToolName = livePhase.toolName || "";
                baseStepIndex = livePhase.stepIndex;
                basePhaseSince = livePhase.phaseSince || "";
                baseLatestError = livePhase.latestError || "";
              } else {
                baseStepIndex = livePhase.stepIndex;
                if (livePhase.latestError) baseLatestError = livePhase.latestError;
              }
              const liveIso = new Date(located.stat.mtimeMs).toISOString();
              if (parseTimestampMs(liveIso) > parseTimestampMs(updatedAt)) updatedAt = liveIso;
            }
          }

          const hookLive = agyLiveStateBySid.get(cid) || null;
          const merged = mergeAntigravityLiveState({
            runState: baseRunState,
            phase: basePhase,
            statusText: baseStatusText,
            toolName: baseToolName,
            stepIndex: baseStepIndex,
            phaseSince: basePhaseSince,
            latestError: baseLatestError,
            updatedAt,
          }, hookLive, nowMs);
          if (hookLive && parseTimestampMs(hookLive.updatedAt) > parseTimestampMs(updatedAt)) {
            updatedAt = hookLive.updatedAt;
          }
          sessions.push({
            id: cid,
            sessionId: cid,
            hostId: "antigravity",
            title,
            workspaceDir: ws,
            ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
            summary,
            runState: merged.runState,
            phase: merged.phase,
            statusText: merged.statusText,
            ...(merged.toolName ? { toolName: merged.toolName } : {}),
            ...(typeof merged.stepIndex === "number" ? { stepIndex: merged.stepIndex } : {}),
            ...(merged.phaseSince ? { phaseSince: merged.phaseSince } : {}),
            ...(merged.latestError ? { latestError: merged.latestError } : {}),
            updatedAt,
            source: "conversation_service",
          });
          if (!isPlaceholderSessionTitle(title)) {
            titleCacheMap.set(cid, {
              id: cid,
              title,
              summary: cleanSingleLine(summary, 120),
              runState: merged.runState,
              updatedAt,
              workspaceDir: ws,
            });
          }
        }
        const sortedSessions = sortSessionsByActivity(sessions);
        persistTitleCacheToDisk();
        return { hostId: "antigravity", hostName: "Antigravity", source: "conversation_service", hasLsCredentials: true, sessions: sortedSessions };
      }
      const fb = buildCachedFallbackSessions({ forceRefresh });
      return { hostId: "antigravity", hostName: "Antigravity", source: fb.hasBrainLive ? "brain_live" : (fb.hasCachedEntries ? "title_cache" : "hook_fallback"), hasLsCredentials: false, warning: `Antigravity 返回 HTTP ${res.status}`, sessions: fb.sessions };
    } catch (err) {
      const fb = buildCachedFallbackSessions({ forceRefresh });
      return { hostId: "antigravity", hostName: "Antigravity", source: fb.hasBrainLive ? "brain_live" : (fb.hasCachedEntries ? "title_cache" : "hook_fallback"), hasLsCredentials: false, warning: err instanceof Error ? err.message : String(err), sessions: fb.sessions };
    }
  }

  async function queryAntigravitySessions({ forceRefresh = false } = {}) {
    const now = nowFn();
    if (!forceRefresh) {
      if (agySessionsCache.inFlight) return agySessionsCache.inFlight;
      if (hostsCacheTtlMs > 0 && agySessionsCache.value && now - agySessionsCache.at < hostsCacheTtlMs) {
        return agySessionsCache.value;
      }
    }
    const p = queryAntigravitySessionsUncached({ forceRefresh }).then((value) => {
      if (hostsCacheTtlMs > 0) {
        agySessionsCache = { at: nowFn(), value, inFlight: null };
      } else if (agySessionsCache.inFlight === p) {
        agySessionsCache = { at: 0, value: null, inFlight: null };
      }
      return value;
    }, (err) => {
      if (agySessionsCache.inFlight === p) {
        agySessionsCache = { at: agySessionsCache.at, value: agySessionsCache.value, inFlight: null };
      }
      throw err;
    });
    agySessionsCache = { at: agySessionsCache.at, value: agySessionsCache.value, inFlight: p };
    return p;
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `仅支持 ${method}` }); return; }
      touchActivity();
      touchDeviceFromReq(req);
      await fn(req, res);
    },
  });

  function checkLoopbackOnly(req) {
    if (req?.exoAuthenticatedEnvelope === true || req?.exoLanBearerVerified === true) {
      return { ok: false, status: 403, error: "该接口仅限本机电脑回环访问" };
    }
    const authHdr = typeof req?.headers?.authorization === "string" ? req.headers.authorization.trim() : "";
    if (/^Bearer\s+\S+/i.test(authHdr)) {
      return { ok: false, status: 403, error: "该接口仅限本机电脑回环访问，不接受手机远程凭据" };
    }
    if (req?.headers?.["cf-connecting-ip"] || req?.headers?.["x-exo-via"]) {
      return { ok: false, status: 403, error: "禁止通过远程中转访问本机控制接口" };
    }
    return checkLocalDaemonAccess(req);
  }

  const regLoopback = (path, method, fn) => webServer.register({
    kind: "exact", path, auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkLoopbackOnly(req);
      if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error || "仅限本机回环访问" }); return; }
      if ((req.method || "GET").toUpperCase() !== method) { res.setHeader?.("allow", method); sendJson(res, 405, { ok: false, error: `仅支持 ${method}` }); return; }
      touchActivity();
      await fn(req, res);
    },
  });

  async function notifyMobileRealtimeDevices(commandType, payload, targetDeviceId = "") {
    if (typeof opts.notifyMobileRealtime === "function") {
      try {
        const res = await opts.notifyMobileRealtime({
          commandType,
          payload,
          deviceId: targetDeviceId || "",
        });
        return {
          delivered: Boolean(res?.delivered ?? true),
          notifiedDevices: Array.isArray(res?.notifiedDevices)
            ? res.notifiedDevices
            : (targetDeviceId ? [targetDeviceId] : []),
        };
      } catch {
        return { delivered: false, notifiedDevices: [] };
      }
    }
    if (typeof webServer.dispatch !== "function") {
      return { delivered: false, notifiedDevices: [] };
    }
    const notifiedDevices = [];
    try {
      if (targetDeviceId) {
        const dispatched = await dispatchInternalJson("/api/exoskeleton/mobile/relay/dispatch", {
          deviceId: targetDeviceId,
          commandType,
          payload,
          waitForResult: false,
          timeoutMs: 8000,
        });
        if (dispatched?.status >= 200 && dispatched.status < 300 && dispatched.data?.ok !== false) {
          notifiedDevices.push(targetDeviceId);
        }
        return { delivered: notifiedDevices.length > 0, notifiedDevices };
      }
      const statusRes = await dispatchInternalJson("/api/exoskeleton/mobile/relay/status");
      const onlineList = Array.isArray(statusRes?.data?.devices)
        ? statusRes.data.devices.filter((d) => d && d.online === true && typeof d.deviceId === "string" && d.deviceId)
        : [];
      for (const dev of onlineList.slice(0, 8)) {
        try {
          const dRes = await dispatchInternalJson("/api/exoskeleton/mobile/relay/dispatch", {
            deviceId: dev.deviceId,
            commandType,
            payload,
            waitForResult: false,
            timeoutMs: 8000,
          });
          if (dRes?.status >= 200 && dRes.status < 300 && dRes.data?.ok !== false) {
            notifiedDevices.push(dev.deviceId);
          }
        } catch { /* best-effort per device */ }
      }
    } catch { /* best-effort realtime notify */ }
    return { delivered: notifiedDevices.length > 0, notifiedDevices };
  }

  // ==================== Desktop -> Phone Edge Compute Task Queue ====================
  const edgeTasksById = new Map();
  const edgeTaskWaiters = new Map();

  function snapshotEdgeTask(rec) {
    if (!rec) return null;
    return {
      taskId: rec.taskId,
      deviceId: rec.deviceId,
      kind: rec.kind,
      status: rec.status,
      ok: rec.ok,
      payload: rec.payload,
      ...(rec.result !== undefined ? { result: rec.result } : {}),
      ...(rec.metrics !== undefined ? { metrics: rec.metrics } : {}),
      ...(rec.error ? { error: rec.error } : {}),
      timeoutMs: rec.timeoutMs,
      createdAt: rec.createdAt,
      expiresAt: rec.expiresAt,
      ...(rec.dispatchedAt ? { dispatchedAt: rec.dispatchedAt } : {}),
      ...(rec.completedAt ? { completedAt: rec.completedAt } : {}),
      ...(rec.workerDeviceId ? { workerDeviceId: rec.workerDeviceId } : {}),
      ...(rec.lateReceivedAt ? { lateReceivedAt: rec.lateReceivedAt, late: true } : {}),
    };
  }

  function settleEdgeTaskWaiters(taskId, taskSnap) {
    const waiters = edgeTaskWaiters.get(taskId);
    if (!waiters || waiters.size === 0) return;
    edgeTaskWaiters.delete(taskId);
    for (const w of waiters) {
      clearTimeout(w.timer);
      w.resolve(taskSnap);
    }
  }

  function pruneEdgeTasks() {
    const now = nowFn();
    for (const rec of edgeTasksById.values()) {
      if ((rec.status === "pending" || rec.status === "dispatched") && rec.expiresAtMs <= now) {
        rec.status = "expired";
        rec.ok = false;
        rec.error = rec.dispatchedAt ? "等待手机边缘算力回执超时" : "边缘算力任务在手机拉取前已过期";
        rec.completedAt = new Date(now).toISOString();
        settleEdgeTaskWaiters(rec.taskId, snapshotEdgeTask(rec));
      }
    }
    if (edgeTasksById.size > EDGE_TASK_MAX_QUEUE) {
      for (const [id, rec] of edgeTasksById) {
        if (EDGE_TASK_FINAL_STATES.has(rec.status)) {
          edgeTasksById.delete(id);
          if (edgeTasksById.size <= EDGE_TASK_MAX_QUEUE) break;
        }
      }
    }
  }

  async function broadcastMobileUpdateAvailable(input = {}) {
    mobileUpdateCache = { at: 0, value: null, inFlight: null };
    let release = null;
    if (typeof opts.mobileUpdate === "function") {
      try {
        const checked = await opts.mobileUpdate({ action: "check" });
        if (checked?.ok === true && checked.packageName === "io.github.shellmind" && Number.isSafeInteger(checked.versionCode)) {
          release = checked;
        } else if (checked && checked.ok === false) {
          const st = Number.isInteger(checked.status) && checked.status >= 400 && checked.status < 600 ? checked.status : 409;
          return { ok: false, status: st, error: st === 404 ? "电脑尚未发布已签名的更新包。" : (checked.error || "无法核实已发布版本。") };
        }
      } catch {
        return { ok: false, status: 503, error: "核验手机更新包时发生错误。" };
      }
    }
    if (!release) {
      return { ok: false, status: 404, error: "电脑尚未发布已签名的更新包。" };
    }
    const notesOverride = typeof input?.notes === "string" && input.notes.trim() ? input.notes.trim().slice(0, 1200) : "";
    const payload = buildUpdateAvailablePayload(notesOverride ? { ...release, notes: notesOverride } : release);
    emitEvent("update_available", payload);
    emitEvent("mobile.update_available", payload);
    const realtime = await notifyMobileRealtimeDevices("update_available", payload, cleanStr(input?.deviceId, 80));
    return {
      ok: true,
      broadcasted: true,
      update: payload,
      notifiedDevices: realtime.notifiedDevices,
      realtimeDelivered: realtime.delivered,
    };
  }

  function isRefreshRequested(req) {
    if (!req || typeof req.url !== "string" || !req.url.includes("refresh")) return false;
    try {
      const raw = new URL(req.url, "http://127.0.0.1").searchParams.get("refresh");
      const v = String(raw || "").trim().toLowerCase();
      return v === "1" || v === "true";
    } catch {
      return false;
    }
  }

  function getCachedRemoteStatus(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && remoteStatusTtlMs > 0 && remoteStatusCache.value && now - remoteStatusCache.at < remoteStatusTtlMs) {
      return remoteStatusCache.value;
    }
    const value = getRemoteStatus() || {};
    if (remoteStatusTtlMs > 0) {
      remoteStatusCache = { at: Date.now(), value };
    }
    return value;
  }

  const pairedHostsUncached = async (isPaired, snap) => {
    const hosts = buildHostsList(snap);
    if (!isPaired) return hosts;
    const [listed, receiver] = await Promise.all([
      opts.codexMobile ? listMobileCodex(opts.codexMobile) : null, mobileReceiver(opts.projectReceiver),
    ]);
    const ag = hosts.find(h => h.hostId === "antigravity");
    if (receiver && (ag || receiver.ready || receiver.sessions.length)) {
      const { sessions, ...info } = receiverHost(ag, receiver, !!agyCreds);
      if (ag) Object.assign(ag, info);
      else hosts.push(info);
    }
    if (!listed?.ok) return hosts;
    const { sessions, ...host } = codexHost(listed.sessions);
    return [host, ...hosts.filter(h => h.hostId !== "codex")];
  };

  const pairedHosts = async (req, snap, { forceRefresh = isRefreshRequested(req) } = {}) => {
    const isPaired = Boolean(pairedPhone(req));
    const key = isPaired ? "paired" : "local";
    const now = Date.now();
    const cur = pairedHostsCache.get(key);
    if (!forceRefresh) {
      if (cur?.inFlight) return cur.inFlight;
      if (hostsCacheTtlMs > 0 && cur?.value && now - cur.at < hostsCacheTtlMs) return cur.value;
    }
    const p = Promise.resolve().then(() => pairedHostsUncached(isPaired, snap)).then((value) => {
      if (hostsCacheTtlMs > 0) {
        pairedHostsCache.set(key, { at: Date.now(), value, inFlight: null });
      } else {
        const latest = pairedHostsCache.get(key);
        if (latest?.inFlight === p) pairedHostsCache.delete(key);
      }
      return value;
    }, (err) => {
      const latest = pairedHostsCache.get(key);
      if (latest?.inFlight === p) pairedHostsCache.delete(key);
      throw err;
    });
    pairedHostsCache.set(key, { at: cur?.at || 0, value: cur?.value || null, inFlight: p });
    return p;
  };

  const cachedMobileUpdateSummary = async (forceRefresh = false) => {
    if (typeof opts.mobileUpdate !== "function") return null;
    const now = Date.now();
    if (!forceRefresh) {
      if (mobileUpdateCache.inFlight) return mobileUpdateCache.inFlight;
      if (mobileUpdateTtlMs > 0 && mobileUpdateCache.at > 0 && now - mobileUpdateCache.at < mobileUpdateTtlMs) {
        return mobileUpdateCache.value;
      }
    }
    const p = Promise.resolve().then(async () => {
      try {
        const checkRes = await opts.mobileUpdate({ action: "check" });
        if (checkRes?.ok === true && checkRes.packageName === "io.github.shellmind" && Number.isSafeInteger(checkRes.versionCode)) {
          return {
            available: true,
            packageName: checkRes.packageName,
            versionCode: checkRes.versionCode,
            versionName: checkRes.versionName,
            size: checkRes.size,
            sha256: checkRes.sha256,
          };
        }
      } catch {}
      return null;
    }).then((value) => {
      if (mobileUpdateTtlMs > 0) {
        mobileUpdateCache = { at: Date.now(), value, inFlight: null };
      } else if (mobileUpdateCache.inFlight === p) {
        mobileUpdateCache = { at: 0, value: null, inFlight: null };
      }
      return value;
    }, () => {
      if (mobileUpdateCache.inFlight === p) {
        mobileUpdateCache = { at: 0, value: null, inFlight: null };
      }
      return null;
    });
    mobileUpdateCache.inFlight = p;
    return p;
  };

  let ingressProbeCache = { port: 0, at: 0, alive: false, latencyMs: 0 };

  async function probeLocalIngressHealth(port, forceRefresh = false) {
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return { alive: false, latencyMs: 0 };
    const now = nowFn();
    if (!forceRefresh && ingressProbeCache.port === port && now - ingressProbeCache.at < 10_000) {
      return { alive: ingressProbeCache.alive, latencyMs: ingressProbeCache.latencyMs };
    }
    const t0 = Date.now();
    const res = await new Promise((resolveProbe) => {
      let settled = false;
      const done = (alive) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolveProbe({ alive, latencyMs: Math.max(0, Date.now() - t0) });
      };
      const req = http.request(
        { hostname: "127.0.0.1", port, path: "/api/exoskeleton/v1/e2ee/ping", method: "GET", headers: { accept: "application/json" } },
        (resp) => {
          let raw = "";
          resp.setEncoding("utf8");
          resp.on("data", (chunk) => { if (raw.length < 2048) raw += chunk; });
          resp.on("end", () => {
            let parsed = null;
            try { parsed = JSON.parse(raw); } catch {}
            done(resp.statusCode === 200 && Boolean(parsed && parsed.ok === true));
          });
        },
      );
      const timer = setTimeout(() => { try { req.destroy(); } catch {} done(false); }, 350);
      timer.unref?.();
      req.on("error", () => done(false));
      req.end();
    });
    ingressProbeCache = { port, at: nowFn(), alive: res.alive, latencyMs: res.latencyMs };
    return res;
  }

  async function buildUnifiedMobileSnapshot({ primary, remote, forceRefresh = false }) {
    const streamStatus = getE2eeStreamStatus() || null;
    const relayStatus = getMobileRelayStatus() || null;
    const frpStatus = getFrpStatus() || null;

    const byId = new Map();
    const upsertDevice = (raw, { fromLegacy = false } = {}) => {
      if (!raw || typeof raw !== "object") return;
      const deviceId = cleanStr(raw.deviceId || raw.id || "", 80);
      if (!deviceId) return;
      const incomingName = cleanStr(raw.deviceName || raw.name || "", 80);
      const incomingLastSeen = cleanStr(raw.lastSeenAt || "", 60);
      const incomingMs = incomingLastSeen ? (Date.parse(incomingLastSeen) || 0) : 0;
      const incomingOnline = Boolean(raw.online || raw.connected || raw.streaming || raw.polling);
      const existing = byId.get(deviceId);
      if (!existing) {
        const deviceName = incomingName || deviceId;
        const isEmulator = raw.isEmulator === true || isEmulatorDevice(deviceName, deviceId);
        byId.set(deviceId, {
          deviceId,
          deviceName,
          ...(raw.appVersion ? { appVersion: cleanStr(raw.appVersion, 32) } : {}),
          transport: cleanStr(raw.transport || (raw.connected ? "e2ee_stream" : (fromLegacy ? "legacy_lan" : "remote_e2ee")), 32),
          isEmulator,
          online: incomingOnline,
          polling: Boolean(raw.polling),
          streaming: Boolean(raw.streaming || raw.connected),
          preferred: Boolean(raw.preferred),
          lastSeenAt: incomingLastSeen,
          pendingCommands: Number(raw.pendingCommands || 0),
          ...(fromLegacy ? { legacy: true } : {}),
        });
        return;
      }
      if (fromLegacy) {
        // Legacy LAN metadata may enrich a bare deviceId display name, but never overrides new-channel liveness or timestamps.
        if (incomingName && incomingName !== deviceId && existing.deviceName === existing.deviceId) {
          existing.deviceName = incomingName;
          existing.isEmulator = Boolean(existing.isEmulator || isEmulatorDevice(existing.deviceName, existing.deviceId));
        }
        if (incomingOnline && !existing.online) {
          existing.online = true;
          existing.transport = "legacy_lan";
        }
        return;
      }
      if (incomingName && incomingName !== deviceId && (existing.deviceName === existing.deviceId || existing.legacy)) {
        existing.deviceName = incomingName;
      }
      if (raw.appVersion && !existing.appVersion) existing.appVersion = cleanStr(raw.appVersion, 32);
      if (raw.streaming || raw.connected) {
        existing.streaming = true;
        existing.online = true;
        existing.transport = "e2ee_stream";
      } else if (incomingOnline) {
        existing.online = true;
      }
      if (raw.polling) existing.polling = true;
      if (raw.preferred) existing.preferred = true;
      const existingMs = existing.lastSeenAt ? (Date.parse(existing.lastSeenAt) || 0) : 0;
      if (incomingMs > existingMs) existing.lastSeenAt = incomingLastSeen;
      existing.isEmulator = Boolean(existing.isEmulator || raw.isEmulator === true || isEmulatorDevice(existing.deviceName, existing.deviceId));
      delete existing.legacy;
    };

    if (Array.isArray(relayStatus?.devices)) {
      for (const d of relayStatus.devices) upsertDevice(d, { fromLegacy: false });
    }
    if (Array.isArray(streamStatus?.devices)) {
      for (const d of streamStatus.devices) {
        upsertDevice({
          deviceId: d.deviceId,
          deviceName: d.deviceName || d.deviceId,
          appVersion: d.appVersion,
          transport: "e2ee_stream",
          connected: d.connected === true,
          online: d.connected === true,
          streaming: d.connected === true,
          lastSeenAt: d.lastSeenAt || "",
        }, { fromLegacy: false });
      }
    }
    const legacyMc = primary?.mobileCompanion && typeof primary.mobileCompanion === "object" ? primary.mobileCompanion : null;
    if (legacyMc) {
      if (Array.isArray(legacyMc.knownDevices)) {
        for (const d of legacyMc.knownDevices) {
          upsertDevice({
            deviceId: d?.deviceId,
            deviceName: d?.deviceName || d?.host || d?.deviceId,
            online: Boolean(d?.online),
            lastSeenAt: d?.lastSeenAt || "",
            transport: "legacy_lan",
          }, { fromLegacy: true });
        }
      }
      const legDev = legacyMc.mobileDevice && typeof legacyMc.mobileDevice === "object" ? legacyMc.mobileDevice : null;
      const legLink = legacyMc.companionLinkState && typeof legacyMc.companionLinkState === "object" ? legacyMc.companionLinkState : null;
      const legId = cleanStr(legLink?.deviceId || legDev?.deviceId || "", 80);
      if (legId) {
        upsertDevice({
          deviceId: legId,
          deviceName: cleanStr(legLink?.deviceName || legDev?.deviceName || legId, 80),
          online: legLink?.status === "connected" || Boolean(legDev?.online),
          lastSeenAt: cleanStr(legDev?.lastSeenAt || "", 60),
          transport: "legacy_lan",
        }, { fromLegacy: true });
      }
    }

    const devices = [...byId.values()].sort(compareMobileDevices);
    const onlineDevices = devices.filter((d) => d.online);
    const activeDevice = onlineDevices[0] || null;
    const realDeviceOnlineCount = onlineDevices.filter((d) => !d.isEmulator).length;
    const offlineEmulatorCount = devices.filter((d) => !d.online && d.isEmulator).length;

    const frpRunning = Boolean(frpStatus?.frpc?.running);
    const frpConfigured = Boolean(frpStatus?.configured?.configured || frpStatus?.config?.enabled);
    const ingressListening = Boolean(frpStatus?.ingress?.listening);
    const ingressPort = Number(frpStatus?.ingress?.port || 0);
    const ingressProbe = ingressListening && ingressPort > 0
      ? await probeLocalIngressHealth(ingressPort, forceRefresh)
      : { alive: false, latencyMs: 0 };
    const cfRunning = Boolean(remote?.cloudflare?.running);
    const unifiedRelayUrl = cleanStr(remote?.unifiedRelayPublicUrl || "", 240);
    const frpPublicUrl = cleanStr(frpStatus?.config?.publicBaseUrl || remote?.frpPublicUrl || "", 240);
    const cfPublicUrl = cleanStr(remote?.cloudflare?.publicUrl || "", 240);
    const customRemoteUrl = cleanStr(remote?.customRemoteUrl || "", 240);
    const publicUrl = unifiedRelayUrl || frpPublicUrl || cfPublicUrl || customRemoteUrl || "";
    const tunnelRunning = Boolean(unifiedRelayUrl || frpRunning || cfRunning);
    const tunnelMode = unifiedRelayUrl
      ? "unified-relay"
      : (frpRunning ? (cleanStr(frpStatus?.frpc?.mode, 32) || "frp") : (cfRunning ? "cloudflare" : "none"));

    const tunnel = {
      running: tunnelRunning,
      mode: tunnelMode,
      publicUrl,
      ingressListening,
      ingressPort,
      localIngressAlive: ingressProbe.alive,
      ...(ingressProbe.alive ? { localIngressLatencyMs: ingressProbe.latencyMs } : {}),
      frp: {
        configured: frpConfigured,
        running: frpRunning,
        mode: cleanStr(frpStatus?.frpc?.mode || "none", 32),
        publicBaseUrl: frpPublicUrl,
        ingressListening,
        ingressPort,
        probeOk: Boolean(frpStatus?.probe?.ok || frpStatus?.lastReachable?.reachable),
        lastError: cleanStr(frpStatus?.frpc?.error || frpStatus?.ingress?.error || "", 240),
      },
      cloudflare: {
        installed: Boolean(remote?.cloudflare?.installed),
        running: cfRunning,
        publicUrl: cfPublicUrl,
        error: cleanStr(remote?.cloudflare?.error || "", 240),
      },
      remoteUrls: Array.isArray(remote?.remoteUrls) ? remote.remoteUrls : [],
    };

    let diagnosis = "";
    if (activeDevice && !activeDevice.isEmulator) {
      if (activeDevice.streaming || activeDevice.transport === "e2ee_stream") {
        diagnosis = `手机真机（${activeDevice.deviceName}）已通过 4G/加密长连接在线，可直接操控`;
      } else if (activeDevice.transport === "legacy_lan") {
        diagnosis = `手机真机（${activeDevice.deviceName}）已通过局域网在线，可直接操控`;
      } else {
        diagnosis = `手机真机（${activeDevice.deviceName}）已通过公网加密中转在线，可直接操控`;
      }
    } else if (activeDevice && activeDevice.isEmulator) {
      diagnosis = `当前仅安卓模拟器（${activeDevice.deviceName}）在线，真机尚未连接`;
    } else if (tunnel.running || (tunnel.ingressListening && tunnel.localIngressAlive)) {
      diagnosis = `公网隧道运行正常${tunnel.publicUrl ? `（${tunnel.publicUrl}）` : ""}，但手机当前未连上加密长连接，请在手机打开 ShellMind 前台恢复连接`;
    } else if (tunnel.frp.configured && !tunnel.frp.running) {
      diagnosis = `公网隧道当前未运行${tunnel.frp.lastError ? `（${tunnel.frp.lastError}）` : ""}，且手机未连上，请检查电脑端隧道或改用同 Wi-Fi / USB 连接`;
    } else {
      diagnosis = "当前暂无在线手机设备，且未启用公网加密隧道；请在手机 ShellMind 输入配对码或扫码连接";
    }

    return {
      online: onlineDevices.length > 0,
      onlineCount: onlineDevices.length,
      realDeviceOnlineCount,
      offlineEmulatorCount,
      transport: activeDevice ? activeDevice.transport : (tunnel.running ? tunnel.mode : "offline"),
      activeDevice,
      devices,
      tunnel,
      diagnosis,
      e2eeStreamConnectedCount: Number(streamStatus?.connectedCount || 0),
      relayOnlineCount: Number(relayStatus?.onlineCount || 0),
    };
  }

  const handleMobileStatus = async (req, res) => {
    const forceRefresh = isRefreshRequested(req);
    let questions = [];
    let primary;
    if (statusSnapshots) {
      const rows = await statusSnapshots() || [];
      primary = (rows.find(item=>item?.primary) || rows.find(item=>item && !Object.hasOwn(item,"primary")))?.state || null;
      const seen = new Set();
      for (const item of rows) {
        for (const q of extractQuestions(item?.state, item?.workspaceDir, exoHome)) {
          const key = JSON.stringify([q.workspaceDir || "",q.questionId]);
          if (!seen.has(key)) { seen.add(key); questions.push(q); }
        }
      }
    } else {
      primary = primarySnapshot();
      questions = extractQuestions(primary, "", exoHome);
    }
    const remote = getCachedRemoteStatus(forceRefresh);
    const [mobileUpdateSummary, unifiedMobile] = await Promise.all([
      pairedPhone(req) ? cachedMobileUpdateSummary(forceRefresh) : Promise.resolve(null),
      buildUnifiedMobileSnapshot({ primary, remote, forceRefresh }),
    ]);
    sendJson(res, 200, {
      ok: true, hostId: remote.hostId || "pc-local", hostName: remote.hostName || "Exoskeleton-PC",
      version, uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
      hosts: await pairedHosts(req, primary, { forceRefresh }), taskGlass: getTaskGlass() || null, questions,
      recentlyResolvedApprovals: listRecentlyResolved(),
      ...(mobileUpdateSummary ? { mobileUpdate: mobileUpdateSummary } : {}),
      remote: { lanUrls: remote.lanUrls || [], usbUrl: remote.usbUrl || "", remoteUrls: remote.remoteUrls || [], e2eeEnabled: true, keyId: remote.e2ee?.keyId || "", cloudflareRunning: Boolean(remote.cloudflare?.running) },
      unifiedMobile,
    });
  };

  const disposers = [
    reg("/api/exoskeleton/mobile/status", "GET", handleMobileStatus),
    reg("/api/workbench-v2/mobile/status", "GET", handleMobileStatus),
    reg("/api/exoskeleton/mobile/hosts", "GET", async (req, res) => {
      const forceRefresh = isRefreshRequested(req);
      sendJson(res, 200, { ok: true, hosts: await pairedHosts(req, undefined, { forceRefresh }) });
    }),
    reg("/api/exoskeleton/mobile/sessions", "GET", async (req, res) => {
      const forceRefresh = isRefreshRequested(req);
      const filterHost = cleanStr(new URL(req.url || "/", "http://127.0.0.1").searchParams.get("hostId") || "", 80);
      const groups = [];
      const paired = pairedCodex(req);
      if (filterHost === "codex" && !paired) { sendJson(res, 403, codexPairRequired()); return; }
      const nativeOnly = filterHost === "codex" || filterHost === "antigravity";
      const snap = nativeOnly || (filterHost === "dsh" && pairedPhone(req)) ? null : primarySnapshot();
      const hosts = nativeOnly ? [] : buildHostsList(snap);
      const wsDir = getWorkspaceDir() || String(snap?.workspaceDir || "");
      if (paired && (!filterHost || filterHost === "codex")) {
        const dir = new URL(req.url || "/", "http://127.0.0.1").searchParams.get("workspaceDir") || "";
        const listed = await listMobileCodex(paired.api, dir);
        if (listed.ok) {
          const codexCanCreate = Boolean(opts.codexMobile && typeof opts.codexMobile.createCodexMobile === "function");
          const baseCodex = codexHost(listed.sessions);
          groups.push({
            ...baseCodex,
            ...(codexCanCreate ? { callable: true } : {}),
            supportsCreateLive: codexCanCreate,
            models: sanitizeModelOptions(listed.models || opts.codexMobile?.models, 32),
            createUnavailableReason: codexCanCreate ? "" : "本机 Codex 暂不支持远程新建会话，可直接进入已有会话",
          });
        } else if (filterHost === "codex") { sendJson(res, listed.status, listed); return; }
      }
      if (!filterHost || filterHost === "antigravity") {
        const [legacy, receiver] = await Promise.all([
          forceRefresh ? queryAntigravitySessions({ forceRefresh: true }) : displayAntigravitySessions(),
          pairedPhone(req) ? mobileReceiver(opts.projectReceiver) : null,
        ]);
        const agCanCreate = Boolean(legacy.hasLsCredentials);
        groups.push({
          ...receiverHost(legacy, receiver, agCanCreate),
          supportsCreateLive: agCanCreate,
          models: ANTIGRAVITY_MODEL_OPTIONS.map((m) => ({ ...m })),
          createUnavailableReason: agCanCreate ? "" : "反重力直连通道暂未就绪，请保持电脑端反重力运行",
        });
      }
      for (const h of hosts) {
        if (h.hostId === "codex" || h.hostId === "antigravity" || (filterHost && h.hostId !== filterHost)) continue;
        if (h.hostId === "dsh" && pairedPhone(req)) {
          const result = await dispatchInternalJson("/api/exoskeleton/sessions?hostId=dsh").catch(() => null);
          const rows = Array.isArray(result?.data?.sessions) ? result.data.sessions : [];
          const dshHostInfo = Array.isArray(result?.data?.hosts)
            ? (result.data.hosts.find((x) => x?.hostId === "dsh") || null)
            : null;
          const dshHasSendMessage = Boolean(
            (Array.isArray(h.provides) && h.provides.some((p) => p?.id === "session.sendMessage"))
            || dshHostInfo?.supportsCreateLive,
          );
          const dshCanCreate = Boolean((h.callable && dshHasSendMessage) || dshHostInfo?.supportsCreateLive === true);
          groups.push({
            hostId: "dsh",
            hostName: h.hostName,
            callable: h.callable,
            mode: h.mode,
            supportsCreateLive: dshCanCreate,
            models: sanitizeModelOptions(dshHostInfo?.models, 32),
            createUnavailableReason: dshCanCreate ? "" : "DSH 实时新建会话通道暂未就绪，请确认电脑端 DSH 已连接",
            sessions: rows.filter(s => s.hostId === "dsh" && s.id).map(s => ({ ...s, sessionId: s.id })),
          });
          continue;
        }
        const cols = snap?.tickets?.columns || {};
        const items = [...(Array.isArray(cols.inProgress) ? cols.inProgress : []), ...(Array.isArray(cols.inReview) ? cols.inReview : [])].slice(0, 8);
        let dshHostInfo = null;
        if (h.hostId === "dsh" && typeof webServer.dispatch === "function") {
          const result = await dispatchInternalJson("/api/exoskeleton/sessions?hostId=dsh").catch(() => null);
          dshHostInfo = Array.isArray(result?.data?.hosts)
            ? (result.data.hosts.find((x) => x?.hostId === "dsh") || null)
            : null;
        }
        const isDsh = h.hostId === "dsh";
        const dshHasSendMessage = Boolean(
          (Array.isArray(h.provides) && h.provides.some((p) => p?.id === "session.sendMessage"))
          || dshHostInfo?.supportsCreateLive,
        );
        const canCreate = isDsh
          ? Boolean((h.callable && dshHasSendMessage) || dshHostInfo?.supportsCreateLive === true)
          : Boolean(h.supportsCreateLive);
        const models = isDsh
          ? sanitizeModelOptions(dshHostInfo?.models, 32)
          : sanitizeModelOptions(h.models, 32);
        const createUnavailableReason = canCreate
          ? ""
          : (isDsh
            ? "DSH 实时新建会话通道暂未就绪，请确认电脑端 DSH 已连接"
            : (h.online === false
              ? `${h.hostName || h.hostId} 当前离线，无法新建会话`
              : `${h.hostName || h.hostId} 暂不支持远程新建会话`));
        groups.push({
          hostId: h.hostId, hostName: h.hostName, callable: h.callable, mode: h.mode,
          supportsCreateLive: canCreate,
          models,
          createUnavailableReason,
          workspace: { dir: wsDir, name: resolveHumanProjectName(wsDir, { exoHome, fallback: "默认工作区" }) },
          sessions: items.map((t) => ({ id: cleanStr(t?.ticketId || t?.id, 80), hostId: h.hostId, title: cleanStr(t?.title || t?.goal || "进行中任务", 140), runState: "RUN_STATE_RUNNING", updatedAt: cleanStr(t?.updatedAt, 60), source: "host_state" })),
        });
      }
      const normalizeMobileSession = (s, groupHostId) => {
        if (!s || typeof s !== "object") return s;
        const hid = cleanStr(s.hostId || groupHostId, 80);
        const sid = cleanStr(s.id || s.sessionId, 120);
        const ws = cleanStr(s.workspaceDir, 400);
        const cachedTitle = hid === "antigravity" && sid ? cleanSingleLine(titleCacheMap.get(sid)?.title, 140) : "";
        const rawTitle = cleanSingleLine(s.title, 140);
        const chosenTitle = !isPlaceholderSessionTitle(rawTitle) ? rawTitle : (!isPlaceholderSessionTitle(cachedTitle) ? cachedTitle : rawTitle);
        const hasSummaryStr = typeof s.summary === "string";
        const cleanedSummary = hasSummaryStr ? (isBareFsPathSummary(s.summary) ? "" : s.summary) : undefined;
        return {
          ...s,
          ...(hasSummaryStr ? { summary: cleanedSummary } : {}),
          title: sanitizeHumanSessionTitle(chosenTitle, { hostId: hid, workspaceDir: ws, sessionId: sid, exoHome }),
          ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
        };
      };
      const cleanGroups = groups.map((g) => ({
        ...g,
        sessions: sortSessionsByActivity(
          (Array.isArray(g.sessions) ? g.sessions : [])
            .filter((s) => !(g.hostId === "antigravity" && knownSubagentIds.has(cleanStr(s?.id || s?.sessionId, 120))))
            .map((s) => normalizeMobileSession(s, g.hostId)),
        ),
      }));
      const visible = sortSessionsByActivity(cleanGroups.flatMap((g) => g.sessions || [])).slice(0, MAX_MOBILE_VISIBLE_SESSIONS);
      try {
        const sessionDirs = visible.map((s) => cleanStr(s?.workspaceDir, 400)).filter(Boolean);
        if (sessionDirs.length > 0) registerSessionPreviewWorkspaces(sessionDirs, { exoHome });
      } catch {}
      const workspaces = buildMobileWorkspaces(wsDir, visible);
      const receiptSupported=!!pairedPhone(req) && supportsMobileTurns(turnRelay(),filterHost);
      sendJson(res, 200, { ok: true, hostId: filterHost || "all", groups: cleanGroups, sessions: visible, workspaces,
        ...(receiptSupported ? {receiptSupported:true} : {}) });
    }),
    reg("/api/exoskeleton/mobile/sessions/create", "POST", async (req, res) => {
      const sender = pairedPhone(req);
      if (!sender) {
        sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机新建电脑会话。" });
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch (e) {
        sendJson(res, 400, { ok: false, reason: "invalid_body", error: e instanceof Error ? e.message : "请求体格式无效。" });
        return;
      }
      const result = await createMobileSession(body, sender);
      const { status: httpStatus, ...payload } = result || {};
      sendJson(res, payload.ok === true ? 200 : (Number.isInteger(httpStatus) ? httpStatus : 400), payload);
    }),
    reg("/api/exoskeleton/mobile/update", "POST", async (req, res) => {
      if (!pairedPhone(req)) { sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机检查更新。" }); return; }
      if (typeof opts.mobileUpdate !== "function") { sendJson(res, 503, { ok: false, error: "当前电脑未提供手机更新。" }); return; }
      let body;
      try { body = await readJsonBody(req); } catch { /* validation below */ }
      const check = body?.action === "check";
      const chunk = body?.action === "chunk";
      const hashOk = value => typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);
      const fields = check ? ["action"] : ["action", "sha256", "offset", "length"];
      if ((!check && !chunk) || Object.keys(body).some(k => !fields.includes(k)) ||
          (chunk && (!hashOk(body.sha256) || !Number.isSafeInteger(body.offset) || body.offset < 0 ||
            !Number.isSafeInteger(body.length) || body.length < 1 || body.length > 262144 || !Number.isSafeInteger(body.offset + body.length)))) {
        sendJson(res, 400, { ok: false, error: "只能检查已发布版本或读取指定摘要的更新分块。" }); return;
      }
      try {
        const result = await opts.mobileUpdate(body);
        if (!result?.ok) {
          const status = Number.isInteger(result?.status) && result.status >= 400 && result.status < 600 ? result.status : 409;
          sendJson(res, status, { ok: false, error: status === 404 ? "电脑尚未发布更新。" : "更新暂不可用，请重新检查版本。" });
          return;
        }
        const { packageName, versionCode, versionName, sha256, size, notes, offset, dataB64 } = result;
        if (check && packageName === "io.github.shellmind" && Number.isSafeInteger(versionCode) && versionCode > 0 &&
            typeof versionName === "string" && hashOk(sha256) && Number.isSafeInteger(size) && size > 0) {
          sendJson(res, 200, { ok: true, packageName, versionCode, versionName, sha256, size,
            ...(typeof notes === "string" ? { notes } : {}) }); return;
        }
        if (chunk && sha256 === body.sha256 && offset === body.offset && typeof dataB64 === "string" &&
            dataB64.length === 4 * Math.ceil(body.length / 3)) {
          const bytes = Buffer.from(dataB64, "base64");
          if (bytes.length === body.length && bytes.toString("base64") === dataB64) {
            sendJson(res, 200, { ok: true, sha256, offset, dataB64 }); return;
          }
        }
        sendJson(res, 502, { ok: false, error: "更新版本或分块不一致，请重新检查。" });
      } catch { sendJson(res, 503, { ok: false, error: "暂时无法核实手机更新。" }); }
    }),
    reg("/api/exoskeleton/mobile/room", "POST", async (req, res) => {
      const paired = pairedPhone(req);
      if (!paired) { sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机查看项目群聊。" }); return; }
      if (typeof opts.projectRoom !== "function") { sendJson(res, 503, { ok: false, error: "项目群聊暂时不可用。" }); return; }
      let body;
      try { body = await readJsonBody(req); } catch { /* handled below */ }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: "请提交有效的项目群聊请求。" }); return;
      }
      try {
        const { deviceId: _ignored, ...input } = body;
        const room = await opts.projectRoom(input, paired);
        const code = room?.ok === true ? 200 :
          Number.isInteger(room?.status) && room.status >= 400 && room.status < 600 ? room.status : 409;
        sendJson(res, code, room || { ok: false, error: "没有收到项目群聊回执。" });
      } catch {
        sendJson(res, 503, { ok: false, error: "暂时无法核实项目群聊内容，请刷新后核对。" });
      }
    }),
    reg("/api/exoskeleton/mobile/material", "POST", async (req, res) => {
      const sender = pairedPhone(req);
      if (!sender || req.exoAuthenticatedEnvelope !== true || !opts.materialStore) {
        sendJson(res, 403, { ok: false, error: "请通过已配对的加密通道发送附件。" }); return;
      }
      try {
        const body = await readJsonBody(req);
        const {receiptScope,...chunk}=body;
        const identity=mobileTurnIdentity(sender,true,chunk.hostId,receiptScope);
        if (!identity.ok) {sendJson(res,identity.status,identity);return;}
        if (identity.scoped && !supportsMobileTurns(turnRelay(),chunk.hostId)) {sendJson(res,409,unavailableTurn());return;}
        sendJson(res, 200, opts.materialStore.chunk(chunk, identity.deviceId));
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e?.code ? "附件暂存未完成，未投递。" : e.message });
      }
    }),
    reg("/api/exoskeleton/mobile/session-media", "POST", async (req, res) => {
      if (!pairedPhone(req)) {
        sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机查看会话附件。" });
        return;
      }
      if (!opts.sessionMedia || typeof opts.sessionMedia.read !== "function") {
        sendJson(res, 503, { ok: false, reason: "session_media_unavailable", error: "当前电脑未开启会话附件读取服务。" });
        return;
      }
      let body;
      try { body = await readJsonBody(req); } catch { /* handled below */ }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, reason: "invalid_request", error: "请提供有效的会话附件读取请求。" });
        return;
      }
      const allowedKeys = ["mediaToken", "maxBytes"];
      if (Object.keys(body).some((k) => !allowedKeys.includes(k))) {
        sendJson(res, 400, { ok: false, reason: "invalid_request", error: "不接受外部路径或未知参数，请仅传入 mediaToken。" });
        return;
      }
      try {
        const result = await opts.sessionMedia.read({
          mediaToken: body.mediaToken,
          ...(body.maxBytes !== undefined ? { maxBytes: body.maxBytes } : {}),
        });
        const status = result?.ok === true ? 200 : (Number.isInteger(result?.status) && result.status >= 400 && result.status < 600 ? result.status : 409);
        if (result?.ok === true) {
          sendJson(res, 200, {
            ok: true,
            name: result.name,
            kind: result.kind,
            mimeType: result.mimeType,
            sizeBytes: result.sizeBytes,
            dataB64: result.dataB64,
          });
          return;
        }
        sendJson(res, status, {
          ok: false,
          reason: result?.reason || "media_unavailable",
          error: result?.error || "暂时无法读取该会话附件。",
          ...(Number.isSafeInteger(result?.sizeBytes) ? { sizeBytes: result.sizeBytes } : {}),
          ...(Number.isSafeInteger(result?.maxBytes) ? { maxBytes: result.maxBytes } : {}),
        });
      } catch {
        sendJson(res, 503, { ok: false, reason: "media_read_failed", error: "暂时无法读取该会话附件。" });
      }
    }),
    reg("/api/exoskeleton/mobile/chat", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, error: e.message }); return; }
      if (!body || typeof body!=="object" || Array.isArray(body) ||
          (body.action!=null && !["","send","receipt","history"].includes(body.action))) {
        sendJson(res,400,{ok:false,reason:"invalid_action",error:"无法识别本次对话动作，未发送。"});return;
      }
      let text = typeof body.text === "string" ? body.text.trim() : "";
      const aliases = [body.sessionId, body.targetSessionId, body.conversationId].filter(v => v != null && v !== "");
      const hostsGiven = [body.targetHostId, body.hostId].filter(v => v != null && v !== "");
      if (new Set(aliases).size > 1 || new Set(hostsGiven).size > 1) {
        sendJson(res, 400, { ok: false, reason: "conflicting_targets", error: "发送目标不一致，请重新选择。" });
        return;
      }
      const requested = hostsGiven[0] ?? "auto";
      const explicitSessionId = aliases[0] ?? "";
      const sender=pairedPhone(req);
      const identity=mobileTurnIdentity(sender,req.exoAuthenticatedEnvelope,requested,body.receiptScope);
      if (!identity.ok) {sendJson(res,identity.status,identity);return;}
      const relay=sender && ["antigravity","dsh"].includes(requested) ? turnRelay() : null;
      const supported=supportsMobileTurns(relay,requested);
      if (identity.scoped && !supported) {sendJson(res,409,unavailableTurn());return;}
      if (body.action==="receipt" && requested!=="codex") {
        const result=await readMobileTurn(relay,identity.deviceId,{...body,hostId:requested,sessionId:explicitSessionId});
        sendJson(res,result.ok?200:result.status||409,result);return;
      }
      const standaloneChatTarget = !body.workspaceDir && (
        (requested === "antigravity" && UUID_RE.test(explicitSessionId))
        || (requested === "dsh" && Boolean(explicitSessionId))
      );
      if (identity.scoped && body.action!=="history" && (!explicitSessionId || (!body.workspaceDir && !standaloneChatTarget) || !body.requestId)) {
        sendJson(res,400,{ok:false,reason:"invalid_turn_target",error:"请明确选择原会话、项目和本次请求号。"});return;
      }
      if (supported && body.requestId && body.idempotencyKey && body.requestId!==body.idempotencyKey) {
        sendJson(res,400,{ok:false,reason:"request_id_mismatch",error:"本次请求编号不一致，未发送。"});return;
      }
      if (body.action !== "receipt" && body.action !== "history") {
        const issue = mobileSelectionIssue(body, cleanStr(requested,80), explicitSessionId);
        if (issue) { sendJson(res,issue.status,issue); return; }
      }
      let material;
      if (body.uploadId !== undefined && !body.attachments?.length) {
        sendJson(res, 400, { ok: false, error: "请随附件批次提交完整清单，未发送。" }); return;
      }
      if (body.attachments != null && (!Array.isArray(body.attachments) || body.attachments.length)) {
        if (!sender || req.exoAuthenticatedEnvelope !== true || !opts.materialStore || !body.uploadId ||
            !Array.isArray(body.attachments) || !explicitSessionId || requested === "auto" ||
            (body.action && body.action !== "send") || body.mode !== "existing" || body.queueOnly === true ||
            (body.requestId && body.idempotencyKey && body.requestId !== body.idempotencyKey)) {
          sendJson(res, 400, { ok: false, error: "附件需要明确指定已配对的原会话和本次请求。" }); return;
        }
      }
      function stageAttachments() {
        if (!body.attachments?.length) return true;
        try {
          material = opts.materialStore.prepare({ requestId:body.requestId ?? body.idempotencyKey, uploadId:body.uploadId,
            deviceId:identity.deviceId,
            hostId:requested, sessionId:explicitSessionId, workspaceDir:body.workspaceDir,
            attachments: body.attachments, text });
          text = material.message;
          return true;
        } catch (e) {
          sendJson(res, 400, { ok:false, error:e?.code ? "无法核对暂存附件，本次未发送。" : e.message }); return false;
        }
      }
      if (body.action === "history" && requested !== "codex") {
        if (!pairedPhone(req)) { sendJson(res, 403, { ok: false, error: "请使用已配对的手机。" }); return; }
        const reader = historyTurnReader(opts.sessionHistory,relay,identity,body.requestIds);
        if (!reader.ok) {sendJson(res,reader.status,reader);return;}
        let history = await selectedMobileHistory(reader.read, { hostId: requested, sessionId: explicitSessionId,
          workspaceDir: body.workspaceDir, mode: body.mode, cursor: body.cursor });
        if (history?.ok && Array.isArray(history.messages) && opts.sessionMedia) {
          const enriched = enrichAssistantMessagesWithAttachments(history.messages, {
            sessionId: explicitSessionId,
            sessionMedia: opts.sessionMedia,
          });
          if (enriched !== history.messages) history = { ...history, messages: enriched };
        }
        sendJson(res, history.ok ? 200 : history.status || 409,
          history.ok && supported ? {...history,receiptSupported:true} : history); return;
      }
      if (cleanStr(requested, 80) === "codex") {
        const paired = pairedCodex(req);
        if (!paired) { sendJson(res, 403, codexPairRequired()); return; }
        if (body.action === "history") {
          let history = await mobileCodexHistory(paired.api, { deviceId: paired.deviceId, sessionId: explicitSessionId,
            workspaceDir: body.workspaceDir, mode: body.mode, cursor: body.cursor });
          if (history?.ok && Array.isArray(history.messages) && opts.sessionMedia) {
            const enriched = enrichAssistantMessagesWithAttachments(history.messages, {
              sessionId: explicitSessionId,
              sessionMedia: opts.sessionMedia,
            });
            if (enriched !== history.messages) history = { ...history, messages: enriched };
          }
          sendJson(res, history.ok ? 200 : history.status || 409, history); return;
        }
        if (body.attachments?.length) {
          const checked=await preflightCodexMaterial(paired.api,{deviceId:paired.deviceId,sessionId:explicitSessionId,
            workspaceDir:body.workspaceDir,mode:body.mode});
          if (!checked.ok) { sendJson(res,checked.status || 409,checked);return; }
          if (!stageAttachments()) return;
        }
        const read = body.action === "receipt" || (!material && codexReadCommand(text));
        if ((body.action && !["receipt", "send"].includes(body.action))
            || (body.requestId && body.idempotencyKey && body.requestId !== body.idempotencyKey)) {
          sendJson(res, 400, { ok: false, error: "请求动作或编号不一致，未发送。" }); return;
        }
        const turn = await mobileCodexTurn(paired.api, {
          deviceId: paired.deviceId, sessionId: explicitSessionId, workspaceDir: body.workspaceDir, mode: body.mode,
          requestId: body.requestId ?? body.idempotencyKey ?? (read ? "" : randomUUID()),
          deliveryId: body.deliveryId, read, text, queueOnly: body.queueOnly === true,
          timeoutMs: Math.min(14000, Math.max(500, Number(body.timeoutMs) || 14000)),
        });
        sendJson(res, turn.ok ? 200 : turn.status || 409, turn.ok && material ? { ...turn, ...material.receipt } : turn); return;
      }
      if (!text && !body.attachments?.length) { sendJson(res, 400, { ok: false, error: "请输入需要发送的内容。" }); return; }
      const receiver = pairedPhone(req) && (requested === "antigravity" || requested === "auto") ?
        await mobileReceiver(opts.projectReceiver) : null;
      if (receiver && requested === "antigravity" && !explicitSessionId && (!agyCreds || body.mode !== "new")) {
        sendJson(res, 409, originalRequired()); return;
      }
      let sessions = [];
      if (explicitSessionId) {
        const catalog = await dispatchInternalJson("/api/exoskeleton/sessions").catch(() => null);
        if (Array.isArray(catalog?.data?.sessions)) sessions = catalog.data.sessions;
      }
      const target = resolveMobileTarget({ hostId: requested, sessionId: explicitSessionId,
        mode: body.mode, workspaceDir: body.workspaceDir }, mergeMobileSessions(sessions, receiver));
      if (!target.ok) { sendJson(res, target.status, target); return; }
      if (body.attachments?.length && !target.picked) {
        sendJson(res,409,{ok:false,reason:"material_target_not_found",error:"无法核实所选原会话，附件未投递。请刷新对话列表。"}); return;
      }
      const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS)));
      const hosts = buildHostsList();
      const pickCallable = () => hosts.find((h) => h.hostId === "dsh" && h.callable)
        || hosts.find((h) => h.hostId !== "antigravity" && h.callable && h.provides.some((p) => p.id === "host.delegate"))
        || hosts.find((h) => h.hostId !== "antigravity" && h.callable);
      const targetHost = target.hostId || pickCallable()?.hostId || (agyCreds ? "antigravity" : "");
      if (targetHost === "codex") { sendJson(res, 409, { ok: false, error: "请明确选择 Codex 原对话。" }); return; }
      if (!stageAttachments()) return;
      const memoryRefs = matchMemoryRefs(text);
      // A targeted failure is terminal. Neither a new conversation nor the general timeline is a receipt.
      if (target.sessionId) {
        const key = body.idempotencyKey || body.requestId || randomUUID();
        if (typeof key !== "string" || !key.trim() || key.trim().length > 120) {
          sendJson(res, 400, { ok: false, reason: "invalid_request_id", error: "请求编号无效，请重新发送。" });
          return;
        }
        const payload = {
          targetHostId: targetHost, sessionId: target.sessionId, mode: "existing",
          ...(target.workspaceDir ? { workspaceDir: target.workspaceDir } : {}),
          idempotencyKey: key.trim(), message: text, waitForReply: true,
          autoActivateIdle: body.autoActivateIdle !== false && body.queueOnly !== true,
          ...(body.queueOnly === true ? { queueOnly: true } : {}),
          fromHost: "shellmind:http", timeoutMs,
        };
        if (supported && explicitSessionId && (target.workspaceDir || standaloneAg(targetHost,target.sessionId,target.workspaceDir))) {
          const turn=await sendMobileTurn(relay,identity.deviceId,target,payload,{material,legacyHint:!identity.scoped});
          sendJson(res,turn.ok?200:turn.status||409,turn.ok ? {
            ...turn,activatedLive:!turn.queued && turn.deliveryStatus==="sent_live",sourceSessionId:target.sessionId,
            hostName:targetHost==="antigravity"?"Antigravity":(hosts.find(h=>h.hostId===targetHost)?.hostName||targetHost),
            memoryRefs,
          } : turn);
          return;
        }
        const relayed = await sendMaterialOnce(material,()=>dispatchInternalJson("/api/exoskeleton/sessions/send",payload))
          .catch(() => ({ status: 502 }));
        const rd = checkMobileReceipt(relayed.data, target);
        const { detail, reply } = mobileReceipt(rd);
        if (material && rd.ok && !detail.deliveryId) {
          sendJson(res,502,{ok:false,reason:"missing_receipt",error:"电脑未返回附件投递号，请查原对话。"}); return;
        }
        if (relayed.status < 200 || relayed.status >= 300 || !rd.ok) {
          const code = relayed.status >= 400 ? relayed.status : (rd.status >= 400 ? rd.status : 409);
          sendJson(res, code, { ok: false, ...detail, queued: false, requestId: key.trim(),
            error: rd.error || "电脑未确认投递到所选对话，未自动重发。" });
          return;
        }
        const directState = rd.deliveryStatus === "sent_live"
          ? "delivered"
          : (rd.wake?.state === "accepted" ? "accepted" : (detail.queued ? "queued" : "delivered"));
        sendJson(res, 200, {
          ok: true, ...detail, requestId: key.trim(),
          ...(material ? material.receipt : {}),
          ...(identity.scoped ? { receiptSupported: true, state: directState, completed: false, partial: false, readConfirmed: false } : {}),
          activatedLive: !detail.queued && rd.deliveryStatus === "sent_live",
          hostId: targetHost, hostName: targetHost === "antigravity" ? "Antigravity"
            : (hosts.find(h => h.hostId === targetHost)?.hostName || targetHost),
          conversationId: target.sessionId, sessionId: target.sessionId, sourceSessionId: target.sessionId,
          workspaceDir: target.workspaceDir, memoryRefs, ...(reply ? {reply} : {}),
          ...(!material && (!rd.reply || rd.reply === reply) ? { data:rd } : {}),
        });
        return;
      }
      if (!targetHost) {
        const recorded = await recordToSharedTimeline("mobile-chat", text.slice(0, 80), text);
        if (!recorded) {
          sendJson(res, 503, { ok: false, queued: false, error: "未能确认消息写入电脑共享时间线，请核对后再处理。" });
          return;
        }
        sendJson(res, 200, { ok:true, queued:true, completed:false, readConfirmed:false, deliveryStatus:"queued_timeline",
          hostId:"exoskeleton", memoryRefs, notice:"当前没有在线可直连的桌面 AI 宿主，消息已写入共享时间线，尚无签收。" });
        return;
      }
      if (targetHost === "antigravity") {
        if (!liveHostDiscoveryBlocked && agyCreds && !isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) {
          const startedAt = Date.now();
          const created = await sendMobileCreation(body, {
            send:dispatchInternalJson, create:createAntigravityConversation, deviceId:sender?.deviceId, timeoutMs,
          });
          sendJson(res,created.ok ? 200 : created.status || 502,
            created.ok ? {...created,elapsedMs:Date.now()-startedAt,memoryRefs} : created);
          return;
        }
        // A numbered request may have reached its original recipient already.
        // Never resend it to the shared timeline, or drop explicit selection.
        if (present(body.idempotencyKey) || present(body.requestId) || hasSelection(body)) {
          sendJson(res,503,{ok:false, reason:"creation_unavailable", queued:false, completed:false, readConfirmed:false,
            error:"暂时无法核实反重力新会话，请保留请求号稍后核对。未转投共享时间线。"});
          return;
        }
        const recorded = await recordToSharedTimeline("mobile-chat:antigravity", text.slice(0, 80), text);
        if (!recorded) {
          sendJson(res, 503, { ok: false, queued: false, error: "未能确认消息写入电脑共享时间线，请核对后再处理。" });
          return;
        }
        sendJson(res, 200, { ok:true, queued:true, completed:false, readConfirmed:false, deliveryStatus:"queued_timeline",
          hostId:"antigravity", hostName:"Antigravity", memoryRefs, notice:"反重力直连暂时不可用，消息已写入共享时间线，尚无签收。" });
        return;
      }
      const targetObj = hosts.find((h) => h.hostId === targetHost);
      const hasDelegate = Boolean(targetObj?.provides?.some((p) => p?.id === "host.delegate"));
      const firstRpcCap = targetObj?.provides?.find((p) => p?.mode === "rpc")?.id || "";
      const borrowCap = hasDelegate || !firstRpcCap ? "host.delegate" : firstRpcCap;
      const borrowed = await dispatchInternalJson("/api/workbench-v2/bus/borrow", { targetHostId: targetHost, capability: borrowCap, fromHost: "shellmind", task: text, timeoutMs });
      const d = borrowed.data || {};
      // The older borrow wrapper also uses reply for a summary or a generic
      // success message. Only use the original recipient's own reply field.
      const answer = d.data;
      const ok = borrowed.status >= 200 && borrowed.status < 300 && d.ok === true &&
        (!d.provider?.hostId || d.provider.hostId === targetHost);
      const reply = ok && d.provider?.hostId === targetHost ? explicitHostReply(answer) : "";
      sendJson(res, 200, {
        ok, hostId:targetHost, hostName:d.provider?.hostName || targetHost,
        mode:d.mode || "command", elapsedMs:d.elapsedMs ?? 0, memoryRefs, readConfirmed:false,
        completed:!!reply && answer.completed === true,
        ...(reply ? {reply} : ok ? {notice:"宿主已受理，尚无正式答复。"}
          : {reason:d.reason || "borrow_failed",error:d.error || "委托结果未确认，请核对目标宿主。"}),
      });
    }),
    reg("/api/exoskeleton/mobile/approve", "POST", async (req, res) => {
      let body; try { body = await readJsonBody(req); } catch (e) { sendJson(res, 400, { ok: false, status: "error", resolved: false, matched: false, recorded: false, error: e.message }); return; }
      const questionId = cleanStr(body.questionId, 100), choice = cleanStr(body.choice ?? body.answer, 120), note = cleanStr(body.note, 300);
      const workspaceDir = cleanStr(body.workspaceDir, 400);
      const override = body.override === true, confirmVersionChange = body.confirmVersionChange === true;
      const currentArtifactVersion = cleanStr(body.currentArtifactVersion, 80);
      const seenArtifactVersion = cleanStr(body.seenArtifactVersion || body.expectedArtifactVersion || body.artifactVersion, 80);
      if (!questionId || !choice) {
        sendJson(res, 400, { ok: false, status: "error", resolved: false, matched: false, recorded: false, error: "请提供 questionId 与 choice" });
        return;
      }
      const isNotFoundErr = (err) => {
        if (!err || typeof err !== "object") return false;
        if (err.code === "QUESTION_NOT_FOUND" || err.status === 404) return true;
        const msg = String(err.message || "");
        return /未找到待裁决问题|question not found/i.test(msg);
      };
      const sendKernelError = (err) => {
        const errMsg = err instanceof Error ? err.message : String(err || "内核审批处理失败");
        sendJson(res, 500, {
          ok: false,
          status: "error",
          resolved: false,
          matched: false,
          recorded: false,
          questionId,
          choice,
          error: errMsg,
          message: `审批处理时发生内核错误：${errMsg}`,
        });
      };
      const at = new Date().toISOString(), decision = mapDecisionChoice(choice), resolvedBy = cleanStr(body.actor, 60) || "human:mobile";
      let matched = false, resolved = false, resolvedVia = "", approvalResult = null, ticketResult = null;
      const regObj = globalThis[APPROVAL_REGISTRY_KEY];
      const pending = regObj?.approvals?.get?.(questionId)
        || globalThis[Symbol.for("dsh-workbench-v2.remote-approvals")]?.get?.(questionId);
      const pendingWs = cleanStr(pending?.workspaceDir, 400);
      if (workspaceDir && pending && !sameProject(pendingWs, workspaceDir)) {
        sendJson(res, 409, { ok: false, status: "conflict", reason: "workspace_mismatch", resolved: false,
          matched: false, recorded: false, error: "该审批与所选项目不一致，请刷新待办后重试。" });
        return;
      }
      if (decision && regObj && typeof regObj.resolve === "function") {
        try {
          approvalResult = regObj.resolve(questionId, decision, { actor: resolvedBy, guidance: note || undefined, choice });
          if (approvalResult?.found) { matched = true; resolved = true; resolvedVia = "pending_approval"; }
        } catch (err) {
          sendKernelError(err);
          return;
        }
      }
      if (!matched && resolveQuestionAcrossWorkspaces) {
        try {
          const r = await resolveQuestionAcrossWorkspaces({
            questionId,
            answer: choice,
            workspaceDir: workspaceDir || undefined,
            actor: resolvedBy,
            override,
            currentArtifactVersion: currentArtifactVersion || undefined,
            seenArtifactVersion: seenArtifactVersion || undefined,
            confirmVersionChange,
            note: note || undefined,
          });
          if (r && typeof r === "object") {
            ticketResult = r;
            if (r.conflict || r.versionChanged) {
              sendJson(res, 409, {
                ok: false,
                status: "conflict",
                resolved: false,
                matched: true,
                recorded: false,
                conflict: Boolean(r.conflict),
                versionChanged: Boolean(r.versionChanged),
                reason: r.reason || (r.conflict ? "already_resolved_different_answer" : "artifact_version_changed"),
                questionId,
                choice,
                ...(r.existingAnswer ? { existingAnswer: r.existingAnswer, existingActor: r.existingActor, existingAt: r.existingAt } : {}),
                ...(r.expectedVersion ? { expectedVersion: r.expectedVersion, currentVersion: r.currentVersion } : {}),
                ...(r.workspaceDir ? { workspaceDir: r.workspaceDir } : {}),
                ticketResult: r,
                message: r.hint || "该事项状态已变化，请确认后再提交。",
              });
              return;
            }
            if (r.resolved === true) {
              matched = true;
              resolved = true;
              resolvedVia = "ticket_question";
            } else if (r.error) {
              sendKernelError(new Error(String(r.error)));
              return;
            }
          }
        } catch (err) {
          if (!isNotFoundErr(err)) {
            sendKernelError(err);
            return;
          }
        }
      } else if (!matched && invokeKernelTool) {
        try {
          const r = await invokeKernelTool("wb_ticket", {
            action: "resolve_question",
            questionId,
            answer: choice,
            ...(override ? { override: true } : {}),
            ...(currentArtifactVersion ? { currentArtifactVersion } : {}),
            ...(seenArtifactVersion ? { seenArtifactVersion } : {}),
            ...(confirmVersionChange ? { confirmVersionChange: true } : {}),
            ...(note ? { note } : {}),
          }, { actor: resolvedBy, role: "coordinator", ...(workspaceDir ? { workspaceDir } : {}) });
          if (r && typeof r === "object") {
            ticketResult = r;
            if (r.conflict || r.versionChanged) {
              sendJson(res, 409, {
                ok: false,
                status: "conflict",
                resolved: false,
                matched: true,
                recorded: false,
                conflict: Boolean(r.conflict),
                versionChanged: Boolean(r.versionChanged),
                reason: r.reason || (r.conflict ? "already_resolved_different_answer" : "artifact_version_changed"),
                questionId,
                choice,
                ...(r.existingAnswer ? { existingAnswer: r.existingAnswer, existingActor: r.existingActor, existingAt: r.existingAt } : {}),
                ...(r.expectedVersion ? { expectedVersion: r.expectedVersion, currentVersion: r.currentVersion } : {}),
                ticketResult: r,
                message: r.hint || "该事项状态已变化，请确认后再提交。",
              });
              return;
            }
            if (r.resolved === true) {
              matched = true;
              resolved = true;
              resolvedVia = "ticket_question";
            } else if (r.error) {
              sendKernelError(new Error(String(r.error)));
              return;
            }
          }
        } catch (err) {
          if (!isNotFoundErr(err)) {
            sendKernelError(err);
            return;
          }
        }
      }
      if (!matched || !resolved) {
        sendJson(res, 404, {
          ok: false,
          status: "not_found",
          resolved: false,
          matched: false,
          recorded: false,
          questionId,
          choice,
          error: `未匹配到进行中的待审批项：${questionId}`,
          message: `未匹配到进行中的待审批单号（${questionId}），待决卡片保持原样未消卡。`,
        });
        return;
      }
      const resolvedWorkspace = resolvedVia === "pending_approval" ? pendingWs : ticketResult?.workspaceDir || workspaceDir;
      const isIdempotent = Boolean(ticketResult?.idempotent);
      const status = isIdempotent ? "already_resolved" : "applied";
      if (!isIdempotent) pushResolvedApproval({ questionId, choice, resolvedAt: at, resolvedBy, workspaceDir: resolvedWorkspace });
      const record = {
        questionId,
        choice,
        ...(decision ? { decision } : {}),
        ...(note ? { note } : {}),
        status,
        resolved: true,
        matched: true,
        idempotent: isIdempotent,
        ...(ticketResult?.alreadyResolved ? { alreadyResolved: true } : {}),
        ...(ticketResult?.overridden ? { overridden: true, previousAnswer: ticketResult.previousAnswer } : {}),
        ...(resolvedWorkspace ? { workspaceDir: resolvedWorkspace } : {}),
        ...(resolvedVia ? { resolvedVia } : {}),
        at,
      };
      if (!isIdempotent) {
        approvalHistory.unshift(record);
        if (approvalHistory.length > MAX_APPROVAL_HISTORY) approvalHistory.length = MAX_APPROVAL_HISTORY;
        await recordToSharedTimeline("mobile-approval", `${resolvedBy === "human:cockpit" ? "工作台" : "手机"}审批 ${questionId}：${choice}`, note, resolvedBy, resolvedWorkspace);
        emitEvent("mobile.approval", record);
      }
      sendJson(res, 200, {
        ok: true,
        status,
        resolved: true,
        matched: true,
        recorded: !isIdempotent,
        ...record,
        ...(approvalResult ? { approvalResult } : {}),
        ...(ticketResult ? { ticketResult } : {}),
        message: isIdempotent
          ? `该决定此前已生效（${choice}），返回同一回执，未重复派发。`
          : `已提交拍板结果（${choice}），电脑端任务继续执行。`,
      });
    }),
    webServer.register({
      kind: "exact",
      path: "/api/exoskeleton/mobile/previews",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        const method = (req.method || "GET").toUpperCase();
        if (method !== "GET" && method !== "POST") {
          res.setHeader?.("allow", "GET, POST");
          sendJson(res, 405, { ok: false, error: "仅支持 GET 或 POST" });
          return;
        }
        touchActivity();
        const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
        let body = {};
        if (method === "POST" && readJsonBody) {
          try {
            const parsed = await readJsonBody(req);
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
          } catch (e) {
            sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "请求体格式无效" });
            return;
          }
        }
        const rawWs = body.workspaceDir !== undefined ? body.workspaceDir : (sp.get("workspaceDir") ?? "");
        const rawLimit = body.limit !== undefined ? body.limit : (sp.get("limit") ?? 24);
        const dirs = [];
        if (typeof opts.getWorkspaceDirs === "function") {
          try {
            const explicit = opts.getWorkspaceDirs();
            if (Array.isArray(explicit)) dirs.push(...explicit);
          } catch {}
        }
        if (statusSnapshots) {
          try {
            const rows = await statusSnapshots();
            if (Array.isArray(rows)) {
              for (const row of rows) {
                if (typeof row?.workspaceDir === "string" && row.workspaceDir.trim()) {
                  dirs.push(row.workspaceDir.trim());
                }
              }
            }
          } catch {}
        }
        const activeWs = getWorkspaceDir();
        if (typeof activeWs === "string" && activeWs.trim()) dirs.push(activeWs.trim());
        const snapWs = primarySnapshot()?.workspaceDir;
        if (typeof snapWs === "string" && snapWs.trim()) dirs.push(snapWs.trim());

        // Collect known AI session workspaces (Antigravity / Codex / DSH caches + connected shells)
        // and sync them into the shared process registry so `/files/download` uses the exact same set.
        loadTitleCacheFromDisk();
        const sessionDirs = [];
        for (const entry of titleCacheMap.values()) {
          if (typeof entry?.workspaceDir === "string" && entry.workspaceDir.trim()) {
            sessionDirs.push(entry.workspaceDir.trim());
          }
        }
        for (const s of Array.isArray(agySessionsCache.value?.sessions) ? agySessionsCache.value.sessions : []) {
          if (typeof s?.workspaceDir === "string" && s.workspaceDir.trim()) sessionDirs.push(s.workspaceDir.trim());
        }
        for (const s of Array.isArray(brainScanCache.value?.sessions) ? brainScanCache.value.sessions : []) {
          if (typeof s?.workspaceDir === "string" && s.workspaceDir.trim()) sessionDirs.push(s.workspaceDir.trim());
        }
        for (const a of agyActivities) {
          const d = typeof a?.workspaceDir === "string" && a.workspaceDir.trim()
            ? a.workspaceDir.trim()
            : (typeof a?.cwd === "string" ? a.cwd.trim() : "");
          if (d) sessionDirs.push(d);
        }
        try {
          for (const sh of getConnectedShells() || []) {
            const d = typeof sh?.workspaceDir === "string" && sh.workspaceDir.trim()
              ? sh.workspaceDir.trim()
              : (typeof sh?.cwd === "string" ? sh.cwd.trim() : "");
            if (d) sessionDirs.push(d);
          }
        } catch {}
        if (sessionDirs.length > 0) {
          registerSessionPreviewWorkspaces(sessionDirs, { exoHome });
        }

        const out = listPushedPreviews({
          workspaceDirs: dirs,
          sessionWorkspaceDirs: sessionDirs,
          workspaceDir: typeof rawWs === "string" ? rawWs : "",
          limit: rawLimit,
          exoHome,
        });
        sendJson(res, out.ok ? 200 : (out.status || 400), out);
      },
    }),
    // ==================== Orthogonal Read-Only Edge Environment Probe (Loopback Only) ====================
    regLoopback("/api/exoskeleton/probe/env", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const rawTimeout = Number(sp.get("timeoutMs"));
      const probe = await runEnvironmentProbe({
        inProcess: true,
        exoHome,
        version,
        startedAtMs,
        getConnectedShells: () => getConnectedShells(),
        getRemoteStatus: () => getCachedRemoteStatus(true),
        ...(Number.isFinite(rawTimeout) && rawTimeout > 0 ? { timeoutMs: rawTimeout } : {}),
        ...(typeof opts.probeOverrides === "object" && opts.probeOverrides ? opts.probeOverrides : {}),
      });
      sendJson(res, 200, probe);
    }),
    // ==================== Active Mobile Self-Update Broadcast & ADB Silent Push (Loopback Only) ====================
    regLoopback("/api/exoskeleton/mobile/update/publish", "POST", async (req, res) => {
      let body = {};
      if (readJsonBody) {
        try {
          const parsed = await readJsonBody(req);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "请求体格式无效" });
          return;
        }
      }
      const out = await broadcastMobileUpdateAvailable(body);
      sendJson(res, out.ok ? 200 : (out.status || 409), out);
    }),
    regLoopback("/api/exoskeleton/mobile/update/register", "POST", async (req, res) => {
      let body = {};
      if (readJsonBody) {
        try {
          const parsed = await readJsonBody(req);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "请求体格式无效" });
          return;
        }
      }
      const out = await broadcastMobileUpdateAvailable(body);
      sendJson(res, out.ok ? 200 : (out.status || 409), out);
    }),
    regLoopback("/api/exoskeleton/mobile/update/adb-push", "POST", async (req, res) => {
      let body = {};
      if (readJsonBody) {
        try {
          const parsed = await readJsonBody(req);
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) body = parsed;
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "请求体格式无效" });
          return;
        }
      }
      if (Object.hasOwn(body, "apkPath") || Object.hasOwn(body, "file") || Object.hasOwn(body, "path") || Object.hasOwn(body, "url")) {
        sendJson(res, 400, { ok: false, reason: "custom_apk_forbidden", error: "安全限制：仅允许推送已签名并核验登记的 ShellMind 发布包，禁止传入自定义 APK 路径。" });
        return;
      }
      const out = await pushVerifiedUpdateViaAdb({
        exoHome: exoHome || join(homedir(), ".exoskeleton"),
        preferLite: body.preferLite !== false,
        serial: typeof body.serial === "string" ? body.serial : "",
        launchApp: body.launchApp !== false,
        adbPath: typeof opts.adbPath === "string" ? opts.adbPath : "",
        ...(typeof opts.adbExecFn === "function" ? { execFn: opts.adbExecFn } : {}),
      });
      if (out.ok) {
        emitEvent("mobile.update.adb_pushed", {
          serial: out.serial,
          transport: out.transport,
          launched: out.launched,
          versionCode: out.release?.versionCode,
          versionName: out.release?.versionName,
          sha256: out.release?.sha256,
        });
      }
      sendJson(res, out.ok ? 200 : (out.status || 500), out);
    }),
    // ==================== Desktop -> Phone Edge Compute Channel ====================
    regLoopback("/api/exoskeleton/mobile/edge-task", "POST", async (req, res) => {
      let body;
      try {
        body = readJsonBody ? await readJsonBody(req) : {};
      } catch (e) {
        sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "请求体格式无效" });
        return;
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: "边缘算力任务请求体必须为 JSON 对象" });
        return;
      }
      const kind = cleanStr(body.kind, 40).toLowerCase();
      if (!EDGE_TASK_KINDS.has(kind)) {
        sendJson(res, 400, {
          ok: false,
          reason: "invalid_kind",
          error: `不支持的边缘算力任务类型：${kind || "(空)"}（仅支持 ocr / image_prep / doc_extract / app_inspect / local_assistant）`,
        });
        return;
      }
      const rawTaskId = typeof body.taskId === "string" ? body.taskId.trim() : "";
      if (rawTaskId && !EDGE_TASK_ID_RE.test(rawTaskId)) {
        sendJson(res, 400, { ok: false, reason: "invalid_task_id", error: "taskId 格式无效" });
        return;
      }
      const rawDeviceId = typeof body.deviceId === "string" ? body.deviceId.trim() : "";
      if (rawDeviceId && !EDGE_DEVICE_ID_RE.test(rawDeviceId)) {
        sendJson(res, 400, { ok: false, reason: "invalid_device_id", error: "deviceId 格式无效" });
        return;
      }
      const payload = body.payload === undefined ? {} : body.payload;
      if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
        sendJson(res, 400, { ok: false, reason: "invalid_payload", error: "payload 必须为 JSON 对象" });
        return;
      }
      let payloadBytes = 0;
      try {
        payloadBytes = Buffer.byteLength(JSON.stringify(payload), "utf8");
      } catch {
        sendJson(res, 400, { ok: false, reason: "invalid_payload", error: "payload 无法序列化" });
        return;
      }
      if (payloadBytes > EDGE_TASK_MAX_PAYLOAD_BYTES) {
        sendJson(res, 413, { ok: false, reason: "payload_too_large", error: "边缘算力任务 payload 超过 2 MiB 上限" });
        return;
      }

      pruneEdgeTasks();
      const taskId = rawTaskId || `edge_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
      if (edgeTasksById.has(taskId)) {
        sendJson(res, 409, { ok: false, reason: "duplicate_task_id", taskId, error: `任务编号已存在：${taskId}` });
        return;
      }
      const activeCount = [...edgeTasksById.values()].filter((t) => t.status === "pending" || t.status === "dispatched").length;
      if (activeCount >= EDGE_TASK_MAX_QUEUE) {
        sendJson(res, 429, { ok: false, reason: "queue_full", error: `手机边缘算力待执行队列已满（上限 ${EDGE_TASK_MAX_QUEUE} 条）` });
        return;
      }

      const rawTimeout = Number(body.timeoutMs);
      const timeoutMs = Number.isFinite(rawTimeout) && rawTimeout > 0
        ? Math.max(EDGE_TASK_MIN_TIMEOUT_MS, Math.min(EDGE_TASK_MAX_TIMEOUT_MS, Math.floor(rawTimeout)))
        : EDGE_TASK_DEFAULT_TIMEOUT_MS;
      const now = nowFn();
      const createdAt = new Date(now).toISOString();
      const expiresAtMs = now + timeoutMs;
      const expiresAt = new Date(expiresAtMs).toISOString();

      const rec = {
        taskId,
        deviceId: rawDeviceId,
        kind,
        payload,
        status: "pending",
        ok: false,
        result: undefined,
        metrics: undefined,
        error: "",
        timeoutMs,
        createdAt,
        createdMs: now,
        expiresAt,
        expiresAtMs,
        dispatchedAt: "",
        completedAt: "",
        lateReceivedAt: "",
        workerDeviceId: "",
      };
      edgeTasksById.set(taskId, rec);

      const notifySummary = {
        event: "edge_task",
        engine: "PhoneEdgeWorkerEngine",
        taskId,
        deviceId: rawDeviceId,
        kind,
        timeoutMs,
        createdAt,
        expiresAt,
        pullRoute: "/api/exoskeleton/mobile/edge-tasks/pending",
        resultRoute: `/api/exoskeleton/mobile/edge-tasks/${encodeURIComponent(taskId)}/result`,
      };
      emitEvent("mobile.edge_task.created", notifySummary);
      const realtime = await notifyMobileRealtimeDevices("edge_task", { ...notifySummary, payload }, rawDeviceId);

      sendJson(res, 200, {
        ok: true,
        taskId,
        deviceId: rawDeviceId,
        kind,
        status: rec.status,
        timeoutMs,
        createdAt,
        expiresAt,
        notifiedRealtime: realtime.delivered,
        notifiedDevices: realtime.notifiedDevices,
      });
    }),
    reg("/api/exoskeleton/mobile/edge-tasks/pending", "GET", async (req, res) => {
      const paired = pairedPhone(req);
      if (!paired) {
        sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机拉取本地算力任务。" });
        return;
      }
      pruneEdgeTasks();
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const reqDeviceId = cleanStr(sp.get("deviceId") || "", 80);
      const rawLimit = Number(sp.get("limit"));
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(20, Math.max(1, Math.floor(rawLimit))) : 8;
      const claimParam = String(sp.get("claim") ?? "true").trim().toLowerCase();
      const shouldClaim = claimParam !== "0" && claimParam !== "false";
      const nowIso = new Date(nowFn()).toISOString();
      const matched = [];

      for (const rec of edgeTasksById.values()) {
        if (matched.length >= limit) break;
        if (rec.status !== "pending") continue;
        if (rec.deviceId) {
          const matchesDevice = rec.deviceId === paired.deviceId || (reqDeviceId && rec.deviceId === reqDeviceId);
          if (!matchesDevice) continue;
        }
        if (shouldClaim) {
          rec.status = "dispatched";
          rec.dispatchedAt = nowIso;
          rec.workerDeviceId = reqDeviceId || paired.deviceId;
        }
        matched.push({
          taskId: rec.taskId,
          deviceId: rec.deviceId,
          kind: rec.kind,
          payload: rec.payload,
          status: rec.status,
          timeoutMs: rec.timeoutMs,
          createdAt: rec.createdAt,
          expiresAt: rec.expiresAt,
          ...(rec.dispatchedAt ? { dispatchedAt: rec.dispatchedAt } : {}),
        });
      }

      sendJson(res, 200, {
        ok: true,
        deviceId: reqDeviceId || paired.deviceId,
        count: matched.length,
        tasks: matched,
        serverTime: nowIso,
      });
    }),
    webServer.register({
      kind: "prefix",
      path: "/api/exoskeleton/mobile/edge-tasks/",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkAccess(req);
        if (!gate.ok) { sendJson(res, gate.status, { ok: false, error: gate.error }); return; }
        const paired = pairedPhone(req);
        if (!paired) {
          sendJson(res, 403, { ok: false, reason: "pair_required", error: "请使用已配对的手机上报本地算力结果。" });
          return;
        }
        if ((req.method || "GET").toUpperCase() !== "POST") {
          res.setHeader?.("allow", "POST");
          sendJson(res, 405, { ok: false, error: "仅支持 POST" });
          return;
        }
        let pathname = "";
        try { pathname = new URL(req.url || "/", "http://127.0.0.1").pathname; } catch { pathname = ""; }
        const match = /^\/api\/exoskeleton\/mobile\/edge-tasks\/([^/]+)\/result$/.exec(pathname);
        if (!match) {
          sendJson(res, 404, { ok: false, error: "未找到对应的边缘算力回执接口" });
          return;
        }
        let taskId = "";
        try { taskId = decodeURIComponent(match[1]); } catch { taskId = ""; }
        if (!taskId || !EDGE_TASK_ID_RE.test(taskId)) {
          sendJson(res, 400, { ok: false, reason: "invalid_task_id", error: "taskId 格式无效" });
          return;
        }
        touchActivity();
        let body;
        try {
          body = readJsonBody ? await readJsonBody(req) : {};
        } catch (e) {
          sendJson(res, 400, { ok: false, error: e instanceof Error ? e.message : "回执体格式无效" });
          return;
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
          sendJson(res, 400, { ok: false, error: "算力回执必须为 JSON 对象" });
          return;
        }

        pruneEdgeTasks();
        const rec = edgeTasksById.get(taskId);
        if (!rec) {
          sendJson(res, 404, { ok: false, reason: "task_not_found", taskId, error: `未找到边缘算力任务：${taskId}` });
          return;
        }
        const reporterDeviceId = cleanStr(body.deviceId, 80) || paired.deviceId;
        if (rec.deviceId && rec.deviceId !== paired.deviceId && rec.deviceId !== reporterDeviceId) {
          sendJson(res, 403, { ok: false, reason: "device_mismatch", taskId, error: "该任务指定了其他目标手机设备" });
          return;
        }
        if (rec.status === "completed" || rec.status === "failed" || rec.status === "late_completed" || rec.status === "late_failed") {
          sendJson(res, 200, {
            ok: true,
            taskId,
            status: rec.status,
            idempotent: true,
            completedAt: rec.completedAt,
          });
          return;
        }

        const wasExpired = rec.status === "expired";
        const succeeded = body.ok !== false && !cleanStr(body.error, 400);
        const nowIso = new Date(nowFn()).toISOString();
        rec.ok = succeeded;
        rec.result = body.result !== undefined ? body.result : null;
        if (body.metrics && typeof body.metrics === "object" && !Array.isArray(body.metrics)) {
          rec.metrics = body.metrics;
        }
        rec.error = cleanStr(body.error, 400) || (succeeded ? "" : "手机边缘算力执行失败");
        rec.workerDeviceId = reporterDeviceId;
        rec.status = wasExpired ? (succeeded ? "late_completed" : "late_failed") : (succeeded ? "completed" : "failed");
        rec.completedAt = nowIso;
        if (wasExpired) rec.lateReceivedAt = nowIso;

        const snap = snapshotEdgeTask(rec);
        settleEdgeTaskWaiters(taskId, snap);
        emitEvent("mobile.edge_task.completed", {
          taskId,
          kind: rec.kind,
          status: rec.status,
          ok: rec.ok,
          workerDeviceId: rec.workerDeviceId,
          completedAt: nowIso,
        });
        sendJson(res, 200, {
          ok: true,
          taskId,
          status: rec.status,
          recorded: true,
          ...(wasExpired ? { late: true, lateReceivedAt: nowIso } : {}),
          completedAt: nowIso,
        });
      },
    }),
    webServer.register({
      kind: "prefix",
      path: "/api/exoskeleton/mobile/edge-task/",
      auth: "anonymous",
      handler: async (req, res) => {
        const gate = checkLoopbackOnly(req);
        if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error || "仅限本机回环访问" }); return; }
        if ((req.method || "GET").toUpperCase() !== "GET") {
          res.setHeader?.("allow", "GET");
          sendJson(res, 405, { ok: false, error: "仅支持 GET" });
          return;
        }
        let parsedUrl;
        try { parsedUrl = new URL(req.url || "/", "http://127.0.0.1"); } catch { parsedUrl = null; }
        const match = parsedUrl ? /^\/api\/exoskeleton\/mobile\/edge-task\/([^/]+)$/.exec(parsedUrl.pathname) : null;
        if (!match) {
          sendJson(res, 404, { ok: false, error: "未找到对应的边缘算力查询路径" });
          return;
        }
        let taskId = "";
        try { taskId = decodeURIComponent(match[1]); } catch { taskId = ""; }
        if (!taskId || !EDGE_TASK_ID_RE.test(taskId)) {
          sendJson(res, 400, { ok: false, reason: "invalid_task_id", error: "taskId 格式无效" });
          return;
        }
        touchActivity();
        pruneEdgeTasks();
        const rec = edgeTasksById.get(taskId);
        if (!rec) {
          sendJson(res, 404, { ok: false, reason: "task_not_found", taskId, error: `未找到边缘算力任务：${taskId}` });
          return;
        }

        const rawWait = Number(parsedUrl.searchParams.get("waitMs"));
        const waitMs = Number.isFinite(rawWait) && rawWait > 0
          ? Math.min(EDGE_TASK_MAX_WAIT_MS, Math.floor(rawWait))
          : 0;

        if (waitMs <= 0 || EDGE_TASK_FINAL_STATES.has(rec.status)) {
          sendJson(res, 200, { ok: true, task: snapshotEdgeTask(rec) });
          return;
        }

        const remainingMs = Math.max(50, Math.min(waitMs, rec.expiresAtMs - nowFn()));
        await new Promise((done) => {
          let settled = false;
          const finish = (taskSnap) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const set = edgeTaskWaiters.get(taskId);
            if (set) {
              set.delete(entry);
              if (set.size === 0) edgeTaskWaiters.delete(taskId);
            }
            if (typeof res.off === "function") res.off("close", onClose);
            else if (typeof res.removeListener === "function") res.removeListener("close", onClose);
            if (!res.writableEnded) {
              sendJson(res, 200, { ok: true, task: taskSnap || snapshotEdgeTask(rec) });
            }
            done();
          };
          const onClose = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            const set = edgeTaskWaiters.get(taskId);
            if (set) {
              set.delete(entry);
              if (set.size === 0) edgeTaskWaiters.delete(taskId);
            }
            done();
          };
          const timer = setTimeout(() => {
            pruneEdgeTasks();
            finish(snapshotEdgeTask(edgeTasksById.get(taskId)));
          }, remainingMs);
          timer.unref?.();
          const entry = { resolve: finish, timer };
          let set = edgeTaskWaiters.get(taskId);
          if (!set) {
            set = new Set();
            edgeTaskWaiters.set(taskId, set);
          }
          set.add(entry);
          if (typeof res.on === "function") res.on("close", onClose);
        });
      },
    }),
  ];

  function buildMobileWorkspaces(fallbackWsDir, visibleSessions) {
    let wsPayload = null;
    if (getWorkspacesPayload) {
      try { wsPayload = getWorkspacesPayload(); } catch { wsPayload = null; }
    }
    const activeKey = workspacePathKey(wsPayload?.activeWorkspaceDir || fallbackWsDir || "");
    const byKey = new Map();
    const pushDir = (rawDir, isActiveHint = false) => {
      if (typeof rawDir !== "string") return;
      const dir = rawDir.trim();
      if (!dir || dir === "@all" || /^group-/i.test(dir) || !isValidCreateWorkspacePath(dir)) return;
      const key = workspacePathKey(dir);
      if (!key) return;
      const isActive = Boolean(isActiveHint || (activeKey && key === activeKey));
      const existing = byKey.get(key);
      if (existing) {
        if (isActive) existing.active = true;
        return;
      }
      byKey.set(key, { workspaceDir: dir, active: isActive });
    };
    const isEphemeralSessionWorkspace = (dir) => {
      const norm = String(dir || "").trim().replace(/[\\/]+$/, "");
      if (!norm) return true;
      const leaf = norm.split(/[\\/]/).pop() || "";
      if (/^(?:new-chat(?:-\d+)?|trajectory-id-[a-f0-9-]+|c-users-[a-z0-9_-]+)$/i.test(leaf)) return true;
      if (/[\\/]worktrees[\\/]/i.test(norm) || /[\\/]Downloads[\\/]/i.test(norm)) return true;
      return false;
    };
    const payloadList = Array.isArray(wsPayload?.workspaces) ? wsPayload.workspaces : [];
    if (payloadList.length > 0) {
      for (const w of payloadList) {
        if (typeof w === "string") pushDir(w, false);
        else if (w && typeof w === "object") pushDir(w.workspaceDir, Boolean(w.isActive || w.active));
      }
    } else if (fallbackWsDir) {
      pushDir(fallbackWsDir, true);
    }
    for (const s of Array.isArray(visibleSessions) ? visibleSessions : []) {
      if (s && typeof s.workspaceDir === "string" && s.workspaceDir.trim()) {
        if (isEphemeralSessionWorkspace(s.workspaceDir)) continue;
        pushDir(s.workspaceDir, false);
      }
    }
    const filtered = filterHumanVisibleWorkspaces([...byKey.values()], {
      getDir: (item) => item.workspaceDir,
      exoHome,
    }).slice(0, 20);
    return filtered.map((item) => ({
      workspaceDir: item.workspaceDir,
      name: resolveHumanProjectName(item.workspaceDir, { exoHome }),
      active: Boolean(item.active),
    }));
  }

  async function createMobileSession(body, sender) {
    if (!sender || !cleanStr(sender.deviceId, 120)) {
      return { ok: false, status: 403, reason: "pair_required", error: "请使用已配对的手机新建电脑会话。" };
    }
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return { ok: false, status: 400, reason: "invalid_body", error: "请提供有效的 JSON 请求对象。" };
    }
    for (const [k, v] of Object.entries(body)) {
      if (!present(v) && k !== "sessionMode" && k !== "accountScope") continue;
      if ((k === "sessionMode" || k === "accountScope") && v === undefined) continue;
      const normKey = k.replace(/[\s_.-]/g, "").toLowerCase();
      if (CREATE_UNSUPPORTED_SELECTION_KEYS.has(normKey)) {
        return {
          ok: false,
          status: 400,
          reason: "unsupported_selection_field",
          error: "当前新建会话入口不支持指定隐式思考档位、运行模式或账号范围，请使用标准的 model / provider 字段。",
        };
      }
    }
    if ([body.sessionId, body.targetSessionId, body.conversationId].some(present)
        || (present(body.mode) && String(body.mode).trim().toLowerCase() !== "new")
        || body.queueOnly === true) {
      return {
        ok: false,
        status: 400,
        reason: "invalid_create_target",
        error: "新建会话入口不能携带已有会话编号、existing 模式或仅留信参数。",
      };
    }

    if ((body.hostId != null && typeof body.hostId !== "string")
        || (body.targetHostId != null && typeof body.targetHostId !== "string")) {
      return { ok: false, status: 400, reason: "invalid_host", error: "目标宿主参数必须是字符串。" };
    }
    const rawHostId = typeof body.hostId === "string" ? body.hostId.trim() : "";
    const rawTargetHostId = typeof body.targetHostId === "string" ? body.targetHostId.trim() : "";
    if (rawHostId && rawTargetHostId && rawHostId !== rawTargetHostId) {
      return { ok: false, status: 400, reason: "conflicting_targets", error: "hostId 与 targetHostId 不一致，请重新选择目标宿主。" };
    }
    const hostId = rawHostId || rawTargetHostId;
    if (!hostId || hostId.toLowerCase() === "auto" || hostId.length > 80 || /[\x00-\x1f\x7f]/.test(hostId)) {
      return { ok: false, status: 400, reason: "host_required", error: "请明确指定要新建会话的目标宿主，不支持留空或 auto。" };
    }

    const rawTextCandidates = [body.text, body.message, body.prompt];
    if (rawTextCandidates.some((v) => v != null && typeof v !== "string")) {
      return { ok: false, status: 400, reason: "invalid_text", error: "消息正文必须为文本字符串。" };
    }
    const nonEmptyTexts = rawTextCandidates
      .filter((v) => typeof v === "string" && v.trim().length > 0)
      .map((v) => v.trim());
    if (new Set(nonEmptyTexts).size > 1) {
      return { ok: false, status: 400, reason: "conflicting_text", error: "text、message 与 prompt 字段内容不一致，请保留一份。" };
    }
    const text = nonEmptyTexts[0] || "";
    if (!text || text.includes("\0")) {
      return { ok: false, status: 400, reason: "missing_text", error: "请输入新会话的首条消息内容。" };
    }
    if (text.length > MAX_CREATE_TEXT_CHARS) {
      return { ok: false, status: 400, reason: "text_too_long", error: `首条消息过长，最多支持 ${MAX_CREATE_TEXT_CHARS} 字符。` };
    }

    let cleanTitle = "";
    if (present(body.title)) {
      if (typeof body.title !== "string" || body.title.includes("\0") || body.title.trim().length > 120) {
        return { ok: false, status: 400, reason: "invalid_title", error: "会话标题需为不超过 120 字符的有效文本。" };
      }
      cleanTitle = cleanSingleLine(body.title, 120);
    }

    let cleanWs = "";
    if (present(body.workspaceDir)) {
      if (!isValidCreateWorkspacePath(body.workspaceDir)) {
        return { ok: false, status: 400, reason: "invalid_workspace", error: "工作区路径必须为不含路径穿越与控制字符的绝对路径。" };
      }
      cleanWs = body.workspaceDir.trim();
    }

    let cleanModel = "";
    if (present(body.model)) {
      if (typeof body.model !== "string" || body.model.trim().length > 80 || /[\x00-\x1f\x7f]/.test(body.model)) {
        return { ok: false, status: 400, reason: "invalid_model", error: "模型名称无效，最多 80 字符且不能含控制字符。" };
      }
      cleanModel = body.model.trim();
    }

    let cleanProvider = "";
    if (present(body.provider)) {
      if (typeof body.provider !== "string" || body.provider.trim().length > 80 || /[\x00-\x1f\x7f]/.test(body.provider)) {
        return { ok: false, status: 400, reason: "invalid_provider", error: "供应商名称无效，最多 80 字符且不能含控制字符。" };
      }
      cleanProvider = body.provider.trim();
    }

    if ((body.requestId != null && typeof body.requestId !== "string")
        || (body.idempotencyKey != null && typeof body.idempotencyKey !== "string")) {
      return { ok: false, status: 400, reason: "invalid_request_id", error: "请求编号必须为有效字符串。" };
    }
    const rawReqId = typeof body.requestId === "string" ? body.requestId.trim() : "";
    const rawIdem = typeof body.idempotencyKey === "string" ? body.idempotencyKey.trim() : "";
    if (rawReqId && rawIdem && rawReqId !== rawIdem) {
      return { ok: false, status: 400, reason: "request_id_mismatch", error: "requestId 与 idempotencyKey 不一致，未创建会话。" };
    }
    const providedKey = rawReqId || rawIdem;
    if ((body.requestId !== undefined && body.requestId !== null && body.requestId !== "" && !validCreationId(body.requestId))
        || (body.idempotencyKey !== undefined && body.idempotencyKey !== null && body.idempotencyKey !== "" && !validCreationId(body.idempotencyKey))
        || (providedKey && !validCreationId(providedKey))) {
      return { ok: false, status: 400, reason: "invalid_request_id", error: "请核对本次请求编号格式，未创建会话。" };
    }
    const requestId = providedKey || randomUUID();
    const timeoutMs = Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, Math.floor(Number(body.timeoutMs) || DEFAULT_TIMEOUT_MS)));

    // 1. Antigravity
    if (hostId === "antigravity") {
      if (cleanProvider) {
        return { ok: false, status: 422, reason: "provider_unsupported", error: "当前反重力入口不能另外指定供应商，未启动任务。" };
      }
      if (liveHostDiscoveryBlocked || !agyCreds || isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) {
        return {
          ok: false,
          status: 503,
          reason: "creation_unavailable",
          error: "反重力直连通道暂未就绪，请先保持电脑端反重力运行。",
        };
      }
      const actualWs = cleanWs || "";
      const created = await sendMobileCreation({
        text,
        targetHostId: "antigravity",
        mode: "new",
        requestId,
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(actualWs ? { workspaceDir: actualWs } : {}),
      }, {
        send: dispatchInternalJson,
        create: createAntigravityConversation,
        deviceId: sender.deviceId,
        timeoutMs,
      });
      if (!created?.ok) {
        return { ...created, ok: false, status: created?.status || 502 };
      }
      const sessionId = created.sessionId || created.conversationId;
      const nowIso = new Date(nowFn()).toISOString();
      const projectName = actualWs ? resolveHumanProjectName(actualWs, { exoHome }) : "";
      const finalTitle = cleanSingleLine(cleanTitle || created.title || text.slice(0, 48), 140);
      const runState = created.runState || "RUN_STATE_UNKNOWN";

      agySessionsCache = { at: 0, value: null, inFlight: null };
      brainScanCache = { at: 0, value: null };
      pairedHostsCache.clear();
      loadTitleCacheFromDisk();
      knownSubagentIds.delete(sessionId);
      if (!isPlaceholderSessionTitle(finalTitle)) {
        titleCacheMap.set(sessionId, {
          id: sessionId,
          title: finalTitle,
          summary: cleanSingleLine(text, 120),
          runState,
          updatedAt: nowIso,
          workspaceDir: actualWs,
        });
        persistTitleCacheToDisk();
      }
      const prevIdx = agyActivities.findIndex((a) => a?.id === sessionId);
      if (prevIdx >= 0) agyActivities.splice(prevIdx, 1);
      agyActivities.unshift({
        id: sessionId,
        sessionId,
        hostId: "antigravity",
        title: finalTitle,
        ...(actualWs ? { workspaceDir: actualWs, projectName } : {}),
        summary: cleanSingleLine(text, 120),
        runState,
        phase: isRunningState(runState) ? "waiting_llm" : "idle",
        statusText: isRunningState(runState) ? "正在深度思考" : "待命中",
        updatedAt: nowIso,
        source: "mobile_create",
      });
      if (agyActivities.length > MAX_AGY_ACTIVITIES) agyActivities.length = MAX_AGY_ACTIVITIES;
      notifySessionStateChange({ hostId: "antigravity", sessionId, runState, at: nowIso });
      emitEvent("session.updated", { hostId: "antigravity", sessionId, state: "created_live", at: nowIso });

      return {
        ok: true,
        status: 200,
        hostId: "antigravity",
        hostName: "Antigravity",
        sessionId,
        conversationId: sessionId,
        title: finalTitle,
        workspaceDir: actualWs,
        projectName,
        runState,
        deliveryId: created.deliveryId,
        requestId: created.requestId || requestId,
        deliveryStatus: "created_live",
        completed: false,
        readConfirmed: Boolean(created.readConfirmed),
        idempotent: Boolean(created.idempotent),
        ...(supportsMobileTurns(turnRelay(), "antigravity") ? { receiptSupported: true } : {}),
        ...(created.execution ? { execution: created.execution } : {}),
        notice: created.notice || "已取得新会话编号，尚未核实签收或正式答复。",
      };
    }

    // 2. DeepSeek Harness (DSH)
    if (hostId === "dsh") {
      const hosts = buildHostsList();
      const dshHost = hosts.find((h) => h.hostId === "dsh");
      const dshCatalog = await dispatchInternalJson("/api/exoskeleton/sessions?hostId=dsh").catch(() => null);
      const dshCatalogHost = Array.isArray(dshCatalog?.data?.hosts)
        ? (dshCatalog.data.hosts.find((x) => x?.hostId === "dsh") || null)
        : null;
      const dshSupportsSend = Boolean(
        (dshHost?.callable && Array.isArray(dshHost.provides) && dshHost.provides.some((p) => p?.id === "session.sendMessage"))
        || dshCatalogHost?.supportsCreateLive === true,
      );
      if (!dshSupportsSend) {
        return {
          ok: false,
          status: 503,
          reason: "dsh_create_unavailable",
          error: "DSH 当前未在线或未开放实时新建会话通道，请先确认电脑端 DSH 已连接。",
        };
      }
      if (cleanProvider && !cleanModel) {
        return { ok: false, status: 400, reason: "model_required", error: "指定供应商新建 DSH 会话时，请同时选择模型。" };
      }
      let resolvedProvider = cleanProvider;
      if (cleanModel && !resolvedProvider) {
        const dshModels = sanitizeModelOptions(dshCatalogHost?.models, 64);
        const matchedProviders = [...new Set(
          dshModels.filter((m) => m.id === cleanModel && m.provider).map((m) => m.provider),
        )];
        if (matchedProviders.length === 1) {
          resolvedProvider = matchedProviders[0];
        } else if (matchedProviders.length > 1) {
          return {
            ok: false,
            status: 400,
            reason: "ambiguous_model",
            providers: matchedProviders,
            error: `模型「${cleanModel}」在多个供应商（${matchedProviders.join(" / ")}）中都存在，请明确选择供应商。`,
          };
        }
      }
      const actualWs = cleanWs || cleanStr(getWorkspaceDir(), 400) || "";
      const idempotencyKey = "mobile:create:dsh:" + createHash("sha256")
        .update(JSON.stringify([sender.deviceId, requestId]))
        .digest("hex");
      const res = await dispatchInternalJson("/api/exoskeleton/sessions/send", {
        targetHostId: "dsh",
        mode: "new",
        message: text,
        ...(actualWs ? { workspaceDir: actualWs } : {}),
        ...(cleanTitle ? { title: cleanTitle } : {}),
        ...(cleanModel ? { model: cleanModel } : {}),
        ...(resolvedProvider ? { provider: resolvedProvider } : {}),
        waitForReply: true,
        timeoutMs,
        idempotencyKey,
        fromHost: "shellmind:create",
      }).catch(() => ({ status: 502, data: {} }));
      const rd = res?.data || {};
      if (!Number.isInteger(res?.status) || res.status < 200 || res.status >= 300 || rd.ok !== true || !validCreationId(rd.targetSessionId)) {
        const code = Number.isInteger(rd.status) && rd.status >= 400 && rd.status < 600
          ? rd.status
          : (Number.isInteger(res?.status) && res.status >= 400 && res.status < 600 ? res.status : 409);
        return {
          ok: false,
          status: code,
          reason: rd.reason || "dsh_create_failed",
          requestId,
          ...(validCreationId(rd.deliveryId) ? { deliveryId: rd.deliveryId } : {}),
          error: rd.error || "DSH 未确认新会话创建结果，请回电脑核对，未自动重发。",
        };
      }
      pairedHostsCache.clear();
      const replyText = explicitHostReply(rd);
      const hasReply = Boolean(replyText);
      const resultWs = cleanStr(rd.delivery?.workspaceDir || rd.workspaceDir || actualWs, 400);
      const projectName = resultWs ? resolveHumanProjectName(resultWs, { exoHome }) : "";
      const finalTitle = cleanSingleLine(cleanTitle || rd.delivery?.title || text.slice(0, 48), 140);
      const runState = hasReply ? "RUN_STATE_IDLE" : "RUN_STATE_RUNNING";
      notifySessionStateChange({ hostId: "dsh", sessionId: rd.targetSessionId, runState, at: new Date(nowFn()).toISOString() });
      return {
        ok: true,
        status: 200,
        hostId: "dsh",
        hostName: dshHost?.hostName || "DeepSeek Harness",
        sessionId: rd.targetSessionId,
        conversationId: rd.targetSessionId,
        title: finalTitle,
        workspaceDir: resultWs,
        projectName,
        runState,
        deliveryId: rd.deliveryId,
        requestId,
        deliveryStatus: rd.deliveryStatus || "created_live",
        completed: Boolean(hasReply),
        ...(hasReply ? { reply: replyText } : {}),
        ...(rd.model ? { model: rd.model } : {}),
        ...(rd.execution ? { execution: rd.execution } : {}),
        idempotent: rd.idempotent === true,
        ...(supportsMobileTurns(turnRelay(), "dsh") ? { receiptSupported: true } : {}),
        notice: hasReply ? "已新建 DSH 会话并收到首条回复。" : "已新建 DSH 会话，正在处理首条消息。",
      };
    }

    // 3. Codex (read-only capability detection; never modifies codex files)
    if (hostId === "codex") {
      if (opts.codexMobile && typeof opts.codexMobile.createCodexMobile === "function") {
        const actualWs = cleanWs || cleanStr(getWorkspaceDir(), 400) || "";
        let res;
        try {
          res = await opts.codexMobile.createCodexMobile({
            deviceId: sender.deviceId,
            requestId,
            text,
            ...(cleanTitle ? { title: cleanTitle } : {}),
            ...(actualWs ? { workspaceDir: actualWs } : {}),
            ...(cleanModel ? { model: cleanModel } : {}),
            ...(cleanProvider ? { provider: cleanProvider } : {}),
            timeoutMs,
          });
        } catch {
          return { ok: false, status: 502, reason: "codex_create_failed", requestId, error: "创建 Codex 会话失败，请回电脑确认状态。" };
        }
        const sid = cleanStr(res?.sessionId || res?.conversationId || res?.threadId || "", 120);
        if (!res || res.ok !== true || !validCreationId(sid)) {
          const code = Number.isInteger(res?.status) && res.status >= 400 && res.status < 600 ? res.status : 409;
          return {
            ok: false,
            status: code,
            reason: res?.reason || "codex_create_failed",
            requestId,
            error: res?.error || "Codex 未确认新会话创建结果。",
          };
        }
        pairedHostsCache.clear();
        const resultWs = cleanStr(res.workspaceDir || actualWs, 400);
        const projectName = resultWs ? resolveHumanProjectName(resultWs, { exoHome }) : "";
        const finalTitle = cleanSingleLine(cleanTitle || res.title || text.slice(0, 48), 140);
        const replyText = explicitHostReply(res);
        const hasReply = Boolean(replyText);
        const runState = cleanStr(res.runState, 40) || (hasReply ? "RUN_STATE_IDLE" : "RUN_STATE_RUNNING");
        notifySessionStateChange({ hostId: "codex", sessionId: sid, runState, at: new Date(nowFn()).toISOString() });
        return {
          ok: true,
          status: 200,
          hostId: "codex",
          hostName: "Codex",
          sessionId: sid,
          conversationId: sid,
          title: finalTitle,
          workspaceDir: resultWs,
          projectName,
          runState,
          ...(res.deliveryId ? { deliveryId: res.deliveryId } : {}),
          requestId: res.requestId || requestId,
          deliveryStatus: res.deliveryStatus || "created_live",
          completed: Boolean(hasReply),
          ...(hasReply ? { reply: replyText } : {}),
          ...(res.model ? { model: res.model } : {}),
          idempotent: res.idempotent === true,
          notice: res.notice || (hasReply ? "已新建 Codex 会话并收到首条回复。" : "已新建 Codex 会话，正在处理首条消息。"),
        };
      }
      return {
        ok: false,
        status: 422,
        reason: "codex_create_unsupported",
        error: "本机 Codex 暂不支持远程新建会话，请先进入已有的 Codex 会话继续。",
      };
    }

    // 4. Other online hosts declaring `session.sendMessage` (including 3rd-party bridges)
    const hosts = buildHostsList();
    const targetHostObj = hosts.find((h) => h.hostId === hostId);
    const otherCatalog = await dispatchInternalJson(`/api/exoskeleton/sessions?hostId=${encodeURIComponent(hostId)}`).catch(() => null);
    const otherCatalogHost = Array.isArray(otherCatalog?.data?.hosts)
      ? (otherCatalog.data.hosts.find((x) => x?.hostId === hostId) || null)
      : null;
    const otherSupportsCreate = Boolean(
      (targetHostObj?.callable && Array.isArray(targetHostObj.provides) && targetHostObj.provides.some((p) => p?.id === "session.sendMessage"))
      || otherCatalogHost?.supportsCreateLive === true,
    );
    if (!otherSupportsCreate) {
      return {
        ok: false,
        status: 422,
        reason: "create_unsupported",
        error: `目标宿主「${targetHostObj?.hostName || hostId}」当前未在线或暂不支持远程新建会话。`,
      };
    }
    const actualWs = cleanWs || cleanStr(getWorkspaceDir(), 400) || "";
    const safeHostTag = hostId.replace(/[^a-zA-Z0-9._-]/g, "").slice(0, 20) || "host";
    const idempotencyKey = `mobile:create:${safeHostTag}:` + createHash("sha256")
      .update(JSON.stringify([sender.deviceId, requestId]))
      .digest("hex");
    const res = await dispatchInternalJson("/api/exoskeleton/sessions/send", {
      targetHostId: hostId,
      mode: "new",
      message: text,
      ...(actualWs ? { workspaceDir: actualWs } : {}),
      ...(cleanTitle ? { title: cleanTitle } : {}),
      ...(cleanModel ? { model: cleanModel } : {}),
      ...(cleanProvider ? { provider: cleanProvider } : {}),
      waitForReply: true,
      timeoutMs,
      idempotencyKey,
      fromHost: "shellmind:create",
    }).catch(() => ({ status: 502, data: {} }));
    const rd = res?.data || {};
    if (!Number.isInteger(res?.status) || res.status < 200 || res.status >= 300 || rd.ok !== true || !validCreationId(rd.targetSessionId)) {
      const code = Number.isInteger(rd.status) && rd.status >= 400 && rd.status < 600
        ? rd.status
        : (Number.isInteger(res?.status) && res.status >= 400 && res.status < 600 ? res.status : 409);
      return {
        ok: false,
        status: code,
        reason: rd.reason || "host_create_failed",
        requestId,
        ...(validCreationId(rd.deliveryId) ? { deliveryId: rd.deliveryId } : {}),
        error: rd.error || `宿主「${targetHostObj?.hostName || hostId}」未确认新会话创建结果。`,
      };
    }
    pairedHostsCache.clear();
    const replyText = explicitHostReply(rd);
    const hasReply = Boolean(replyText);
    const resultWs = cleanStr(rd.delivery?.workspaceDir || rd.workspaceDir || actualWs, 400);
    const projectName = resultWs ? resolveHumanProjectName(resultWs, { exoHome }) : "";
    const finalTitle = cleanSingleLine(cleanTitle || rd.delivery?.title || text.slice(0, 48), 140);
    const runState = hasReply ? "RUN_STATE_IDLE" : "RUN_STATE_RUNNING";
    notifySessionStateChange({ hostId, sessionId: rd.targetSessionId, runState, at: new Date(nowFn()).toISOString() });
    return {
      ok: true,
      status: 200,
      hostId,
      hostName: targetHostObj?.hostName || otherCatalogHost?.hostName || hostId,
      sessionId: rd.targetSessionId,
      conversationId: rd.targetSessionId,
      title: finalTitle,
      workspaceDir: resultWs,
      projectName,
      runState,
      deliveryId: rd.deliveryId,
      requestId,
      deliveryStatus: rd.deliveryStatus || "created_live",
      completed: Boolean(hasReply),
      ...(hasReply ? { reply: replyText } : {}),
      ...(rd.model ? { model: rd.model } : {}),
      idempotent: rd.idempotent === true,
      notice: hasReply ? "已新建会话并收到首条回复。" : "已新建会话，正在处理首条消息。",
    };
  }

  async function createAntigravityConversation(input = {}) {
    if (liveHostDiscoveryBlocked || !agyCreds || isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) {
      return { ok: false, reason: liveHostDiscoveryBlocked ? "live_host_discovery_disabled" : "no_agy_creds", error: liveHostDiscoveryBlocked ? "当前处于测试/隔离模式，已物理禁止向本机真实 Antigravity 发起新会话" : "当前尚未拿到 Antigravity 内存态直连凭证" };
    }
    return requestAntigravityCreation(input, (name, payload, ms) => postAntigravityConnect(agyCreds, name, payload, ms));
  }

  async function getAntigravityConversation(conversationId) {
    const cid = conversationId;
    if (!validCreationId(cid) || liveHostDiscoveryBlocked || !agyCreds || isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) return null;
    try {
      const res = await postAntigravityConnect(agyCreds, "GetConversation", { conversationId: cid }, 5000);
      if (res.status >= 200 && res.status < 300 && (res.data?.id || res.data?.conversation?.id)) {
        const c = res.data?.conversation || res.data;
        if (c.id !== cid || !sameCreation(res.data,cid) || !sameCreation(c,cid)) return null;
        return {
          id: cleanStr(c.id, 120),
          title: cleanStr(c?.annotations?.title || c?.state?.summary || c.id, 140),
          summary: cleanStr(c?.state?.summary, 400),
          runState: creationState(c?.state?.runState),
          updateTime: cleanStr(c?.state?.updateTime || c?.metadata?.createTime, 60),
          projectId: cleanStr(c?.metadata?.projectId, 120),
        };
      }
    } catch {}
    return null;
  }

  async function isKnownTopLevelAntigravitySession(sessionId) {
    const cid = cleanStr(sessionId, 120);
    if (!cid || cid !== sessionId || !/^[a-z0-9][a-z0-9._-]{0,119}$/.test(cid) || cid.startsWith("strm_") || cid.includes("..")) {
      return false;
    }
    loadTitleCacheFromDisk();
    if (knownSubagentIds.has(cid)) return false;
    if (titleCacheMap.has(cid)) return true;
    if (agyActivities.some((a) => a?.id === cid)) return true;
    if (!liveHostDiscoveryBlocked && agyCreds && !isBlockedAgyChannel(agyCreds.lsAddress, agyCreds.csrfToken)) {
      try {
        const res = await postAntigravityConnect(agyCreds, "GetConversation", { conversationId: cid }, 5000);
        if (res.status >= 200 && res.status < 300) {
          const c = res.data?.conversation || res.data;
          if (c?.id === cid && sameCreation(res.data, cid) && sameCreation(c, cid)) {
            if (isAntigravitySubagent(c)) {
              rememberSubagentId(cid);
              return false;
            }
            return true;
          }
        }
      } catch {}
    }
    if (effectiveBrainDirs.length > 0 && UUID_RE.test(cid)) {
      const located = resolveSafeBrainTranscriptAcrossDirs(effectiveBrainDirs, cid);
      if (located) {
        const inspected = inspectBrainTranscriptHeader(located.filePath, located.stat.size);
        if (inspected.kind === "subagent") {
          rememberSubagentId(cid);
          return false;
        }
        if (inspected.kind === "top_level") return true;
      }
    }
    return false;
  }

  const LAN_BEARER_BRIDGE_EXACT = new Set([
    "/api/exoskeleton/mobile/usb-ignite",
    "/api/exoskeleton/safety/status",
    "/api/exoskeleton/safety/stop",
    "/api/exoskeleton/safety/resume",
    "/api/exoskeleton/safety/budget",
    "/api/exoskeleton/handoff/pack",
    "/api/exoskeleton/handoff/ready",
    "/api/exoskeleton/handoff/ack-ready",
    "/api/exoskeleton/handoff/emit-ready",
  ]);
  const origWebDispatch = typeof webServer.dispatch === "function" && typeof opts.checkAccess === "function"
    ? webServer.dispatch
    : null;
  let wrappedWebDispatch = null;
  if (origWebDispatch) {
    wrappedWebDispatch = async (req, res) => {
      if (req?.exoAuthenticatedEnvelope === true) {
        touchDeviceFromReq(req, req.body);
      }
      let pathname = "/";
      try { pathname = new URL(req?.url || "/", "http://127.0.0.1").pathname; } catch { pathname = "/"; }
      const auth = String(req?.headers?.authorization || "").trim();
      const hasProxyHdr = Boolean(
        req?.headers?.["x-forwarded-for"]
        || req?.headers?.["x-real-ip"]
        || req?.headers?.forwarded
        || req?.headers?.["cf-connecting-ip"],
      );
      if (LAN_BEARER_BRIDGE_EXACT.has(pathname) && /^Bearer\s+\S+$/i.test(auth) && !hasProxyHdr) {
        const rawAddr = String(req?.socket?.remoteAddress ?? req?.connection?.remoteAddress ?? "").trim();
        const hostHdr = String(req?.headers?.host || "").trim().toLowerCase();
        const isAlreadyLoopback = (!rawAddr || rawAddr === "127.0.0.1" || rawAddr === "::1" || rawAddr === "::ffff:127.0.0.1")
          && (!hostHdr || hostHdr.startsWith("127.0.0.1") || hostHdr.startsWith("localhost") || hostHdr.startsWith("[::1]"));
        if (!isAlreadyLoopback) {
          const gate = checkAccess(req);
          if (!gate?.ok) {
            sendJson(res, gate?.status || 401, { ok: false, error: gate?.error || "访问密钥无效" });
            return;
          }
          const sanitizedHeaders = { ...(req.headers || {}), host: "127.0.0.1" };
          delete sanitizedHeaders.origin;
          const loopbackSock = { remoteAddress: "127.0.0.1" };
          const lanVerifiedReq = new Proxy(req, {
            get(target, prop) {
              if (prop === "headers") return sanitizedHeaders;
              if (prop === "socket" || prop === "connection") return loopbackSock;
              if (prop === "exoLanBearerVerified") return true;
              const val = target[prop];
              return typeof val === "function" ? val.bind(target) : val;
            },
          });
          touchActivity();
          return origWebDispatch.call(webServer, lanVerifiedReq, res);
        }
      }
      return origWebDispatch.call(webServer, req, res);
    };
    webServer.dispatch = wrappedWebDispatch;
  }

  function getLiveRunningSessionCount() {
    const nowMs = nowFn();
    const runningIds = new Set();
    const stoppedIds = new Set();
    for (const [sid, live] of agyLiveStateBySid.entries()) {
      if (!sid || knownSubagentIds.has(sid)) continue;
      if (live.stoppedAtMs > 0) {
        stoppedIds.add(sid);
        continue;
      }
      const freshWin = live.phase === "background_task" ? TRANSCRIPT_LIVE_FRESH_MS : HOOK_RUNNING_FRESH_MS;
      if (isRunningState(live.runState) && (nowMs - live.updatedAtMs) < freshWin) {
        runningIds.add(sid);
      }
    }
    const cachedList = agySessionsCache.value?.sessions || brainScanCache.value?.sessions || [];
    for (const s of cachedList) {
      const sid = cleanStr(s?.id || s?.sessionId, 100);
      if (!sid || knownSubagentIds.has(sid) || stoppedIds.has(sid)) continue;
      if (isRunningState(s.runState)) runningIds.add(sid);
    }
    return runningIds.size;
  }

  return {
    recordAntigravityTelemetry, recordResolvedApproval: pushResolvedApproval, matchMemoryRefs,
    createMobileSession,
    getLiveRunningSessionCount,
    onStateChange: (fn) => {
      if (typeof fn !== "function") return () => {};
      stateChangeListeners.add(fn);
      return () => { stateChangeListeners.delete(fn); };
    },
    hasAntigravityCredentials: () => Boolean(!liveHostDiscoveryBlocked && agyCreds),
    isLiveHostDiscoveryBlocked: () => liveHostDiscoveryBlocked,
    getApprovalHistory: () => approvalHistory.slice(),
    broadcastMobileUpdateAvailable,
    getEdgeTask: (taskId) => {
      pruneEdgeTasks();
      return snapshotEdgeTask(edgeTasksById.get(cleanStr(taskId, 96)));
    },
    antigravityApi: {
      hasCredentials: () => Boolean(!liveHostDiscoveryBlocked && agyCreds),
      listSessions: queryAntigravitySessions,
      createConversation: createAntigravityConversation,
      getConversation: getAntigravityConversation,
      isKnownTopLevelSession: isKnownTopLevelAntigravitySession,
      getLiveRunningSessionCount,
    },
    dispose() {
      stateChangeListeners.clear();
      for (const [tid, waiters] of [...edgeTaskWaiters.entries()]) {
        edgeTaskWaiters.delete(tid);
        for (const w of waiters) {
          clearTimeout(w.timer);
          w.resolve(snapshotEdgeTask(edgeTasksById.get(tid)));
        }
      }
      if (origWebDispatch && wrappedWebDispatch && webServer.dispatch === wrappedWebDispatch) {
        webServer.dispatch = origWebDispatch;
      }
      while (disposers.length) { try { disposers.pop()?.(); } catch {} }
    },
  };
}
