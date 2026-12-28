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
import { dirname, join } from "node:path";
import { mobileReceiver, receiverHost, mergeMobileSessions, originalRequired, selectedMobileHistory } from "./mobile-project-receiver.mjs";
import { createHash, randomUUID } from "node:crypto";
import { sendMaterialOnce } from "./session-material.mjs";
import { codexHost, codexPairRequired, codexReadCommand, listMobileCodex, mobileCodexHistory, mobileCodexTurn, preflightCodexMaterial } from "./mobile-codex-target.mjs";
import { checkMobileReceipt, mobileReceipt, resolveMobileTarget, sameProject, standaloneAg } from "./mobile-session-target.mjs";
import { historyTurnReader, mobileTurnIdentity, readMobileTurn, sendMobileTurn, supportsMobileTurns, unavailableTurn } from "./mobile-turn-route.mjs";
import { resolveHumanProjectName, sanitizeHumanSessionTitle } from "./workspace-display.mjs";
import { cleanStr as cleanStrShared, sameWorkspace } from "../core/shared-text-ws.mjs";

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
const TRANSCRIPT_LIVE_TAIL_BYTES = 64 * 1024;
const TRANSCRIPT_LIVE_FRESH_MS = 15 * 60 * 1000;
const TRANSCRIPT_WAITING_FRESH_MS = 90 * 1000;

/**
 * Strictly read-only O(1) tail inspection of Antigravity's local `transcript.jsonl`.
 * Mirrors the real execution phase (waiting for LLM, executing tools, background task, or done)
 * so Exoskeleton never misreports an actively running session as idle, while decaying stale
 * USER_INPUT / TOOL_RESULT tails after 90s of silence so aborted turns do not stay falsely busy.
 */
export function inspectBrainTranscriptLiveState(filePath, fileSize, mtimeMs, nowMs = Date.now()) {
  if (!filePath || !Number.isFinite(fileSize) || fileSize <= 0) {
    return { runState: "RUN_STATE_IDLE", statusText: "" };
  }
  const ageMs = nowMs - mtimeMs;
  if (!Number.isFinite(mtimeMs) || ageMs > TRANSCRIPT_LIVE_FRESH_MS) {
    return { runState: "RUN_STATE_IDLE", statusText: "" };
  }
  let fd;
  let text = "";
  try {
    const readLen = Math.min(TRANSCRIPT_LIVE_TAIL_BYTES, fileSize);
    const offset = Math.max(0, fileSize - readLen);
    const buf = Buffer.allocUnsafe(readLen);
    fd = openSync(filePath, "r");
    const n = readSync(fd, buf, 0, readLen, offset);
    if (n <= 0) return { runState: "RUN_STATE_IDLE", statusText: "" };
    let slice = buf.subarray(0, n);
    if (offset > 0) {
      const nl = slice.indexOf(0x0a);
      if (nl >= 0) slice = slice.subarray(nl + 1);
    }
    text = slice.toString("utf8");
  } catch {
    return { runState: "RUN_STATE_IDLE", statusText: "" };
  } finally {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
  }

  const parsed = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line[0] !== "{") continue;
    try {
      const obj = JSON.parse(line);
      if (obj && typeof obj === "object") parsed.push(obj);
    } catch { /* ignore truncated line */ }
  }
  if (!parsed.length) return { runState: "RUN_STATE_IDLE", statusText: "" };

  const last = parsed[parsed.length - 1];
  const lastType = String(last.type || "").toUpperCase();
  const lastStatus = String(last.status || "").toUpperCase();

  // Helper: detect background tasks still running since the most recent USER_INPUT
  const hasActiveBgTask = () => {
    let startIdx = 0;
    for (let i = parsed.length - 1; i >= 0; i--) {
      if (String(parsed[i]?.type || "").toUpperCase() === "USER_INPUT") { startIdx = i + 1; break; }
    }
    const pending = new Set();
    for (let i = startIdx; i < parsed.length; i++) {
      const rec = parsed[i];
      if (!rec) continue;
      const rt = String(rec.type || "").toUpperCase();
      const rs = String(rec.status || "").toUpperCase();
      if (rt === "GENERIC" && rs === "RUNNING") {
        const m = String(rec.content || "").match(/Tool is running as a background task with task id:\s*([^\s\r\n]+)/i);
        if (m) pending.add(m[1]);
        else pending.add(`running-${i}`);
      } else if (rt === "SYSTEM_MESSAGE") {
        const c = String(rec.content || "");
        const tm = c.match(/Task id\s+"([^"]+)"\s+finished/i);
        if (tm) pending.delete(tm[1]);
        const sm = c.match(/sender=([^\s]+)/i);
        if (sm) pending.delete(sm[1]);
      }
    }
    return pending.size > 0;
  };

  if (lastStatus === "RUNNING") {
    return { runState: "RUN_STATE_RUNNING", statusText: "正在执行工具或后台任务", freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS };
  }
  if (TOOL_RESULT_TRANSCRIPT_TYPES.has(lastType)) {
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return hasActiveBgTask()
        ? { runState: "RUN_STATE_RUNNING", statusText: "后台任务运行中", freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS }
        : { runState: "RUN_STATE_IDLE", statusText: "" };
    }
    let lastPlannerIdx = -1;
    for (let i = parsed.length - 1; i >= 0; i--) {
      if (String(parsed[i]?.type || "").toUpperCase() === "PLANNER_RESPONSE") { lastPlannerIdx = i; break; }
    }
    if (lastPlannerIdx >= 0) {
      const lp = parsed[lastPlannerIdx];
      const expectedCalls = Array.isArray(lp.tool_calls) ? lp.tool_calls.length : 0;
      const doneAfter = parsed.slice(lastPlannerIdx + 1).filter((r) => TOOL_RESULT_TRANSCRIPT_TYPES.has(String(r?.type || "").toUpperCase())).length;
      if (expectedCalls > 1 && doneAfter < expectedCalls) {
        return { runState: "RUN_STATE_RUNNING", statusText: "正在并行执行工具", freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS };
      }
    }
    return { runState: "RUN_STATE_RUNNING", statusText: "正在思考 · 等待模型响应", freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS };
  }
  if (WAITING_LLM_TRANSCRIPT_TYPES.has(lastType)) {
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return hasActiveBgTask()
        ? { runState: "RUN_STATE_RUNNING", statusText: "后台任务运行中", freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS }
        : { runState: "RUN_STATE_IDLE", statusText: "" };
    }
    return { runState: "RUN_STATE_RUNNING", statusText: "正在思考 · 等待模型响应", freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS };
  }
  if (lastType === "PLANNER_RESPONSE") {
    if (ABORTED_TRANSCRIPT_STATUSES.has(lastStatus)) {
      return { runState: "RUN_STATE_IDLE", statusText: "" };
    }
    if (Array.isArray(last.tool_calls) && last.tool_calls.length > 0) {
      if (ageMs > TRANSCRIPT_WAITING_FRESH_MS && !hasActiveBgTask()) {
        return { runState: "RUN_STATE_IDLE", statusText: "" };
      }
      return { runState: "RUN_STATE_RUNNING", statusText: "正在调用工具", freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS };
    }
    if (lastStatus === "DONE") {
      return hasActiveBgTask()
        ? { runState: "RUN_STATE_RUNNING", statusText: "后台任务运行中", freshWindowMs: TRANSCRIPT_LIVE_FRESH_MS }
        : { runState: "RUN_STATE_IDLE", statusText: "" };
    }
    if (ageMs > TRANSCRIPT_WAITING_FRESH_MS) {
      return { runState: "RUN_STATE_IDLE", statusText: "" };
    }
    return { runState: "RUN_STATE_RUNNING", statusText: "正在生成回复", freshWindowMs: TRANSCRIPT_WAITING_FRESH_MS };
  }
  return { runState: "RUN_STATE_IDLE", statusText: "" };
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
 * Never persists any transcript content to disk, strictly rejects symlinks via lstat, skips subagents,
 * sorts by mtime descending (top 40), caches parsed header/live results by `(brainDir, uuid, mtimeMs, size)`,
 * and scans beyond 400 directories with a rotating cursor fallback so active sessions are never truncated.
 */
export function scanAntigravityBrainSessions(brainDir, opts = {}) {
  const startedMs = Date.now();
  const budgetMs = typeof opts.budgetMs === "number" && opts.budgetMs > 0
    ? Math.min(BRAIN_SCAN_BUDGET_MS, opts.budgetMs)
    : BRAIN_SCAN_BUDGET_MS;
  const maxDirs = typeof opts.maxDirs === "number" && opts.maxDirs > 0
    ? Math.min(MAX_BRAIN_SCAN_DIRS, opts.maxDirs)
    : MAX_BRAIN_SCAN_DIRS;
  const skipSubagents = opts.knownSubagentIds instanceof Set ? opts.knownSubagentIds : null;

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
    candidateMap.set(uuid, { id: uuid, mtimeMs: st.mtimeMs, size: st.size });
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
        candidateMap.set(uuid, { id: uuid, mtimeMs: cached.mtimeMs, size: cached.size || 0 });
      }
    }
  }

  const candidates = [...candidateMap.values()].sort((a, b) => b.mtimeMs - a.mtimeMs);
  const topCandidates = candidates.slice(0, maxDirs);
  const sessions = [];
  const subagentIds = [];
  const nowMs = Date.now();

  for (const item of topCandidates) {
    if (Date.now() - startedMs > budgetMs) break;
    const cacheKey = `${brainDir}::${item.id}`;
    const cached = brainEntryCache.get(cacheKey);
    if (cached && cached.mtimeMs === item.mtimeMs && cached.size === item.size) {
      if (cached.header.kind === "subagent") {
        subagentIds.push(item.id);
        continue;
      }
      if (cached.header.kind !== "top_level" || !cached.header.title) continue;
      let runState = cached.live.runState;
      let statusText = cached.live.statusText;
      if (runState === "RUN_STATE_RUNNING") {
        const winMs = cached.live.freshWindowMs || TRANSCRIPT_WAITING_FRESH_MS;
        if (nowMs - item.mtimeMs > winMs) {
          runState = "RUN_STATE_IDLE";
          statusText = "";
          cached.live = { runState, statusText, freshWindowMs: 0 };
        }
      }
      sessions.push({
        id: item.id,
        sessionId: item.id,
        hostId: "antigravity",
        title: cached.header.title,
        workspaceDir: "",
        summary: "",
        runState,
        ...(statusText ? { statusText } : {}),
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
        header: inspected,
        live: { runState: "RUN_STATE_IDLE", statusText: "", freshWindowMs: 0 },
      });
      subagentIds.push(item.id);
      continue;
    }
    if (inspected.kind !== "top_level" || !inspected.title) {
      setBrainEntryCache(cacheKey, {
        mtimeMs: located.stat.mtimeMs,
        size: located.stat.size,
        header: inspected,
        live: { runState: "RUN_STATE_IDLE", statusText: "", freshWindowMs: 0 },
      });
      continue;
    }
    const livePhase = inspectBrainTranscriptLiveState(located.filePath, located.stat.size, located.stat.mtimeMs, nowMs);
    setBrainEntryCache(cacheKey, {
      mtimeMs: located.stat.mtimeMs,
      size: located.stat.size,
      header: inspected,
      live: {
        runState: livePhase.runState,
        statusText: livePhase.statusText || "",
        freshWindowMs: livePhase.freshWindowMs || TRANSCRIPT_WAITING_FRESH_MS,
      },
    });
    sessions.push({
      id: item.id,
      sessionId: item.id,
      hostId: "antigravity",
      title: inspected.title,
      workspaceDir: "",
      summary: "",
      runState: livePhase.runState,
      ...(livePhase.statusText ? { statusText: livePhase.statusText } : {}),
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
    try { created = await create({title:text.slice(0,48), prompt:text, tags:["exoskeleton-relay"], timeoutMs}); }
    catch { return unconfirmedCreation(); }
    id = created?.conversationId;
    if (created?.ok !== true || !validCreationId(id) || !sameCreation(created,id)) return unconfirmedCreation();
  }
  return {ok:true, hostId:"antigravity", hostName:"Antigravity", conversationId:id, sessionId:id,
    ...(key ? {requestId:key, deliveryId, idempotent} : {}),
    title:cleanStr(created.title || text, 140), runState:creationState(created.runState),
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
  const getWorkspaceDir = typeof opts.getWorkspaceDir === "function" ? opts.getWorkspaceDir : () => "";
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
  const explicitBrainDir = typeof opts.antigravityBrainDir === "string" && opts.antigravityBrainDir.trim()
    ? opts.antigravityBrainDir.trim()
    : "";
  const allowDefaultBrainScan = !explicitBrainDir
    && !liveHostDiscoveryBlocked
    && !inTestRuntime
    && opts.isIsolated !== true
    && opts.disableBrainScan !== true;
  const effectiveBrainDir = explicitBrainDir || (allowDefaultBrainScan ? join(homedir(), ".gemini", "antigravity", "brain") : "");
  const ambientRealLsAddr = normalizeLoopbackHostPort(process.env.ANTIGRAVITY_LS_ADDRESS)?.address || "";
  const ambientRealCsrf = typeof process.env.ANTIGRAVITY_CSRF_TOKEN === "string" ? process.env.ANTIGRAVITY_CSRF_TOKEN.trim() : "";
  const { readJsonBody, sendJson } = opts;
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

  function recordAntigravityTelemetry({ agyChannel, conversationId, parentConversationId, modelName, cwd, hookEvent, event } = {}) {
    let credsUpdated = false;
    if (agyChannel && typeof agyChannel === "object") {
      const target = normalizeLoopbackHostPort(agyChannel.lsAddress);
      const csrfToken = typeof agyChannel.csrfToken === "string" ? agyChannel.csrfToken.trim() : "";
      if (target && csrfToken && !isBlockedAgyChannel(target.address, csrfToken)) {
        const changed = !agyCreds || agyCreds.lsAddress !== target.address || agyCreds.csrfToken !== csrfToken;
        agyCreds = { lsAddress: target.address, csrfToken, updatedAt: new Date().toISOString() };
        credsUpdated = changed;
        if (changed) {
          pairedHostsCache.clear();
          agySessionsCache = { at: 0, value: null, inFlight: null };
        }
      }
    }
    loadTitleCacheFromDisk();
    const cleanCwd = cleanStr(cwd, 400);
    const sid = cleanStr(conversationId, 80) || `hook-${Date.now()}`;
    if (cleanStr(parentConversationId, 120)) {
      if (conversationId) rememberSubagentId(sid);
      if (credsUpdated) {
        emitEvent("shell.updated", { hostId: "antigravity", callable: true, mode: "conversation_service", at: new Date().toISOString() });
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
    const RUNNING_HOOKS = new Set(["PreInvocation", "PreToolUse", "PostToolUse", "UserPromptSubmit", "SubagentStart", "SubagentStop"]);
    const TERMINAL_HOOKS = new Set(["Stop", "SessionEnd"]);
    let inferredRunState = RUNNING_HOOKS.has(cleanHook)
      ? "RUN_STATE_RUNNING"
      : (TERMINAL_HOOKS.has(cleanHook) ? "RUN_STATE_IDLE" : "");
    let inferredStatusText = cleanHook === "PreToolUse" || cleanHook === "PostToolUse"
      ? "正在执行工具"
      : (cleanHook === "PreInvocation" || cleanHook === "UserPromptSubmit" ? "正在思考 · 等待模型响应" : "");
    if (!inferredRunState && effectiveBrainDir && UUID_RE.test(sid)) {
      const located = resolveSafeBrainTranscript(effectiveBrainDir, sid);
      if (located && located.stat.size > 0) {
        const livePhase = inspectBrainTranscriptLiveState(located.filePath, located.stat.size, located.stat.mtimeMs);
        inferredRunState = livePhase.runState;
        inferredStatusText = livePhase.statusText;
      }
    }
    const prevAct = agyActivities.find((a) => a?.id === sid);
    const finalRunState = inferredRunState || prevAct?.runState || "RUN_STATE_RUNNING";
    if ((conversationId || rawTitle) && !knownSubagentIds.has(sid)) {
      agyActivities.unshift({
        id: sid, hostId: "antigravity", title,
        ...(cleanCwd ? { workspaceDir: cleanCwd, projectName: projHint } : {}),
        detail, hookEvent: cleanHook, runState: finalRunState,
        ...(inferredStatusText ? { statusText: inferredStatusText } : {}),
        updatedAt: new Date().toISOString(), source: "hook_telemetry",
      });
      if (agyActivities.length > MAX_AGY_ACTIVITIES) agyActivities.length = MAX_AGY_ACTIVITIES;
      // Invalidate short caches on live state changes and notify SSE listeners so room views update immediately
      const prevEmit = lastTelemetryEmitBySid.get(sid);
      const stateFlipped = !prevEmit || prevEmit.runState !== finalRunState;
      const nowEmitMs = Date.now();
      if (stateFlipped || (nowEmitMs - prevEmit.at >= 2500)) {
        lastTelemetryEmitBySid.set(sid, { runState: finalRunState, at: nowEmitMs });
        agySessionsCache = { at: 0, value: null, inFlight: null };
        brainScanCache = { at: 0, value: null };
        if (stateFlipped) {
          emitEvent("shell.updated", {
            hostId: "antigravity",
            sessionId: sid,
            runState: finalRunState,
            ...(inferredStatusText ? { statusText: inferredStatusText } : {}),
            at: new Date().toISOString(),
          });
        }
      }
    }
    if (credsUpdated) {
      emitEvent("shell.updated", { hostId: "antigravity", callable: true, mode: "conversation_service", at: new Date().toISOString() });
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
    if (!effectiveBrainDir) return null;
    const now = Date.now();
    if (!forceRefresh && brainScanTtlMs > 0 && brainScanCache.value && now - brainScanCache.at < brainScanTtlMs) {
      return brainScanCache.value;
    }
    const value = scanAntigravityBrainSessions(effectiveBrainDir, { knownSubagentIds });
    if (brainScanTtlMs > 0) {
      brainScanCache = { at: Date.now(), value };
    }
    return value;
  }

  function buildCachedFallbackSessions({ forceRefresh = false } = {}) {
    loadTitleCacheFromDisk();
    const byId = new Map();
    let hasBrainLive = false;
    let hasCachedEntries = false;

    // 1. Live read-only projection from official local Antigravity brain transcripts (never writes transcript text to disk)
    if (effectiveBrainDir) {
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
          ...(live.statusText ? { statusText: live.statusText } : {}),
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
        updatedAt: cleanStr(entry.updatedAt, 60),
        source: "title_cache",
      });
    }

    // 3. Merge live hook telemetry (e.g. PreInvocation promoting a session to RUN_STATE_RUNNING)
    for (const act of dedupeAgyActivities()) {
      const id = cleanStr(act?.id, 100);
      if (!id || knownSubagentIds.has(id)) continue;
      const prev = byId.get(id);
      if (!prev) {
        if (effectiveBrainDir && UUID_RE.test(id)) {
          const located = resolveSafeBrainTranscript(effectiveBrainDir, id);
          if (located && located.stat.size > 0) {
            const inspected = inspectBrainTranscriptHeader(located.filePath, located.stat.size);
            if (inspected.kind === "subagent") {
              rememberSubagentId(id);
              continue;
            }
          }
        }
        byId.set(id, { ...act, sessionId: act.sessionId || id });
        continue;
      }
      const ws = cleanStr(prev.workspaceDir || act.workspaceDir, 400);
      const actNewer = parseTimestampMs(act.updatedAt) >= parseTimestampMs(prev.updatedAt);
      const title = !isPlaceholderSessionTitle(prev.title)
        ? prev.title
        : (!isPlaceholderSessionTitle(act.title)
          ? act.title
          : sanitizeHumanSessionTitle(act.title, { hostId: "antigravity", workspaceDir: ws, sessionId: id, exoHome }));
      const prevIsBrainRunning = prev.source === "brain_live" && isRunningState(prev.runState);
      const actIsFreshRunning = isRunningState(act.runState) && (Date.now() - parseTimestampMs(act.updatedAt)) < 90_000;
      const runState = prevIsBrainRunning
        ? "RUN_STATE_RUNNING"
        : (actIsFreshRunning
          ? "RUN_STATE_RUNNING"
          : (prev.source === "brain_live" ? prev.runState : (actNewer && cleanStr(act.runState, 40) ? cleanStr(act.runState, 40) : prev.runState)));
      const statusText = prev.statusText || act.statusText || "";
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
        runState,
        ...(statusText ? { statusText } : {}),
        updatedAt: actNewer ? cleanStr(act.updatedAt, 60) : prev.updatedAt,
        source: prev.source === "brain_live" || prev.source === "title_cache" ? prev.source : act.source,
      });
    }
    return { sessions: sortSessionsByActivity([...byId.values()]), hasBrainLive, hasCachedEntries };
  }

  async function queryAntigravitySessionsUncached({ forceRefresh = false } = {}) {
    loadTitleCacheFromDisk();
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
          let runState = cleanStr(c?.state?.runState || "RUN_STATE_IDLE", 40) || "RUN_STATE_IDLE";
          let statusText = "";
          let updatedAt = cleanStr(c?.state?.updateTime || c?.metadata?.createTime || cachedEntry?.updatedAt, 60);
          if (!isRunningState(runState) && effectiveBrainDir && UUID_RE.test(cid)) {
            const located = resolveSafeBrainTranscript(effectiveBrainDir, cid);
            if (located && located.stat.size > 0) {
              const livePhase = inspectBrainTranscriptLiveState(located.filePath, located.stat.size, located.stat.mtimeMs);
              if (isRunningState(livePhase.runState)) {
                runState = "RUN_STATE_RUNNING";
                statusText = livePhase.statusText;
              }
              const liveIso = new Date(located.stat.mtimeMs).toISOString();
              if (parseTimestampMs(liveIso) > parseTimestampMs(updatedAt)) updatedAt = liveIso;
            }
          }
          const latestAct = agyActivities.find((a) => a?.id === cid);
          if (latestAct) {
            if (isRunningState(latestAct.runState) && (Date.now() - parseTimestampMs(latestAct.updatedAt)) < 90_000) {
              runState = "RUN_STATE_RUNNING";
              if (!statusText && latestAct.statusText) statusText = latestAct.statusText;
            }
            if (parseTimestampMs(latestAct.updatedAt) > parseTimestampMs(updatedAt)) updatedAt = latestAct.updatedAt;
          }
          sessions.push({
            id: cid,
            sessionId: cid,
            hostId: "antigravity",
            title,
            workspaceDir: ws,
            ...(ws ? { projectName: resolveHumanProjectName(ws, { exoHome }) } : {}),
            summary,
            runState,
            ...(statusText ? { statusText } : {}),
            updatedAt,
            source: "conversation_service",
          });
          if (!isPlaceholderSessionTitle(title)) {
            titleCacheMap.set(cid, {
              id: cid,
              title,
              summary: cleanSingleLine(summary, 120),
              runState,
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
      return { hostId: "antigravity", hostName: "Antigravity", source: fb.hasBrainLive ? "brain_live" : (fb.hasCachedEntries ? "title_cache" : "hook_fallback"), hasLsCredentials: true, warning: `Antigravity 返回 HTTP ${res.status}`, sessions: fb.sessions };
    } catch (err) {
      const fb = buildCachedFallbackSessions({ forceRefresh });
      return { hostId: "antigravity", hostName: "Antigravity", source: fb.hasBrainLive ? "brain_live" : (fb.hasCachedEntries ? "title_cache" : "hook_fallback"), hasLsCredentials: true, warning: err instanceof Error ? err.message : String(err), sessions: fb.sessions };
    }
  }

  async function queryAntigravitySessions({ forceRefresh = false } = {}) {
    const now = Date.now();
    if (!forceRefresh) {
      if (agySessionsCache.inFlight) return agySessionsCache.inFlight;
      if (hostsCacheTtlMs > 0 && agySessionsCache.value && now - agySessionsCache.at < hostsCacheTtlMs) {
        return agySessionsCache.value;
      }
    }
    const p = queryAntigravitySessionsUncached({ forceRefresh }).then((value) => {
      if (hostsCacheTtlMs > 0) {
        agySessionsCache = { at: Date.now(), value, inFlight: null };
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
      await fn(req, res);
    },
  });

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

  const disposers = [
    reg("/api/exoskeleton/mobile/status", "GET", async (req, res) => {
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
      const mobileUpdateSummary = pairedPhone(req) ? await cachedMobileUpdateSummary(forceRefresh) : null;
      sendJson(res, 200, {
        ok: true, hostId: remote.hostId || "pc-local", hostName: remote.hostName || "Exoskeleton-PC",
        version, uptimeSec: Math.max(0, Math.round((Date.now() - startedAtMs) / 100) / 10),
        hosts: await pairedHosts(req, primary, { forceRefresh }), taskGlass: getTaskGlass() || null, questions,
        recentlyResolvedApprovals: listRecentlyResolved(),
        ...(mobileUpdateSummary ? { mobileUpdate: mobileUpdateSummary } : {}),
        remote: { lanUrls: remote.lanUrls || [], usbUrl: remote.usbUrl || "", remoteUrls: remote.remoteUrls || [], e2eeEnabled: true, keyId: remote.e2ee?.keyId || "", cloudflareRunning: Boolean(remote.cloudflare?.running) },
      });
    }),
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
        if (listed.ok) groups.push(codexHost(listed.sessions));
        else if (filterHost === "codex") { sendJson(res, listed.status, listed); return; }
      }
      if (!filterHost || filterHost === "antigravity") {
        const [legacy, receiver] = await Promise.all([
          forceRefresh ? queryAntigravitySessions({ forceRefresh: true }) : displayAntigravitySessions(),
          pairedPhone(req) ? mobileReceiver(opts.projectReceiver) : null,
        ]);
        groups.push(receiverHost(legacy, receiver, !!legacy.hasLsCredentials));
      }
      for (const h of hosts) {
        if (h.hostId === "codex" || h.hostId === "antigravity" || (filterHost && h.hostId !== filterHost)) continue;
        if (h.hostId === "dsh" && pairedPhone(req)) {
          const result = await dispatchInternalJson("/api/exoskeleton/sessions?hostId=dsh").catch(() => null);
          const rows = Array.isArray(result?.data?.sessions) ? result.data.sessions : [];
          groups.push({ hostId: "dsh", hostName: h.hostName, callable: h.callable, mode: h.mode,
            sessions: rows.filter(s => s.hostId === "dsh" && s.id).map(s => ({ ...s, sessionId: s.id })) });
          continue;
        }
        const cols = snap?.tickets?.columns || {};
        const items = [...(Array.isArray(cols.inProgress) ? cols.inProgress : []), ...(Array.isArray(cols.inReview) ? cols.inReview : [])].slice(0, 8);
        groups.push({
          hostId: h.hostId, hostName: h.hostName, callable: h.callable, mode: h.mode,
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
        return {
          ...s,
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
      const receiptSupported=!!pairedPhone(req) && supportsMobileTurns(turnRelay(),filterHost);
      sendJson(res, 200, { ok: true, hostId: filterHost || "all", groups: cleanGroups, sessions: visible,
        ...(receiptSupported ? {receiptSupported:true} : {}) });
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
        const history = await selectedMobileHistory(reader.read, { hostId: requested, sessionId: explicitSessionId,
          workspaceDir: body.workspaceDir, mode: body.mode, cursor: body.cursor });
        sendJson(res, history.ok ? 200 : history.status || 409,
          history.ok && supported ? {...history,receiptSupported:true} : history); return;
      }
      if (cleanStr(requested, 80) === "codex") {
        const paired = pairedCodex(req);
        if (!paired) { sendJson(res, 403, codexPairRequired()); return; }
        if (body.action === "history") {
          const history = await mobileCodexHistory(paired.api, { deviceId: paired.deviceId, sessionId: explicitSessionId,
            workspaceDir: body.workspaceDir, mode: body.mode, cursor: body.cursor });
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
  ];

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
    if (effectiveBrainDir && UUID_RE.test(cid)) {
      const located = resolveSafeBrainTranscript(effectiveBrainDir, cid);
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

  return {
    recordAntigravityTelemetry, recordResolvedApproval: pushResolvedApproval, matchMemoryRefs,
    hasAntigravityCredentials: () => Boolean(!liveHostDiscoveryBlocked && agyCreds),
    isLiveHostDiscoveryBlocked: () => liveHostDiscoveryBlocked,
    getApprovalHistory: () => approvalHistory.slice(),
    antigravityApi: {
      hasCredentials: () => Boolean(!liveHostDiscoveryBlocked && agyCreds),
      listSessions: queryAntigravitySessions,
      createConversation: createAntigravityConversation,
      getConversation: getAntigravityConversation,
      isKnownTopLevelSession: isKnownTopLevelAntigravitySession,
    },
    dispose() {
      if (origWebDispatch && wrappedWebDispatch && webServer.dispatch === wrappedWebDispatch) {
        webServer.dispatch = origWebDispatch;
      }
      while (disposers.length) { try { disposers.pop()?.(); } catch {} }
    },
  };
}
