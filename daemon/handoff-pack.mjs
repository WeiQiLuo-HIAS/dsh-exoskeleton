/**
 * External-AI Handoff Pack Generator & High-Signal Push Classifier (`daemon/handoff-pack.mjs`).
 *
 * Pure Node ESM, zero external dependencies:
 *  - `redactSensitiveText(text, opts)`: strips tokens, API keys, passwords, private keys, and credentials
 *  - `classifyPushCandidate(event)`: 99% noise suppressed — only allows `blocking_decision` and `batch_handoff_ready`
 *  - `isResolutionEvent(event)`: identifies cross-end resolution events so floating islands hide immediately
 *  - `buildHandoffPack(opts)`: collects real git status/diff stat/snippet, blueprint summary, verification state,
 *    and open blockers into a clean, bounded `copyText` ready to paste into GPT or any external AI
 *  - `mountHandoffPackRoutes(webServer, opts)`: mounts GET `/api/exoskeleton/handoff/pack`,
 *    POST `/api/exoskeleton/handoff/emit-ready`, GET `/api/exoskeleton/handoff/ready`,
 *    and POST `/api/exoskeleton/handoff/ack-ready`
 */
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { promisify } from "node:util";
import { atomicWriteJson, readJsonSafe as readJsonSafeRaw } from "../core/shared-fs.mjs";
import { readJsonBody as readJsonBodyShared, sendJson as sendJsonDefault } from "../core/shared-http.mjs";
import { isReviewComparePending } from "./review-dispatch.mjs";
import { isNoiseProjectLabel, resolveHumanProjectName } from "./workspace-display.mjs";

const execFileAsync = promisify(execFile);

const DEFAULT_MAX_DIFF_LINES = 80;
const HARD_MAX_DIFF_LINES = 180;
const DEFAULT_MAX_DIFF_CHARS = 2800;
const DEFAULT_MAX_COPY_CHARS = 8000;
const MAX_CHANGED_FILES_DISPLAY = 36;
const MAX_STORED_READY_ITEMS = 30;

const IGNORED_EVENTS = new Set([
  "heartbeat",
  "ping",
  "pong",
  "telemetry",
  "progress",
  "task.progress",
  "surface.updated",
  "surface.changed",
  "surface.cursor",
  "surface.draft",
  "agent.cursor",
  "agent.sync",
  "shell.updated",
  "policy.updated",
  "policy.alert_held",
  "policy.alert_delivered",
  "mobile.updated",
  "mobile.timeline",
  "mobile.approval",
  "session.message_sent",
  "session.message_injected",
  "handoff.queued",
  "handoff.delivered",
  "handoff.acked",
  "question.snoozed",
  "question.resolved",
  "artifact.human_modified",
  "ticket.dispatched",
  "ticket.started",
  "ticket.submitted",
  "ticket.reworked",
  "ticket.released",
  "ticket.completed",
  "ticket.done",
  "preview.updated",
  "preview.approved",
  "review.passed",
  "verification.passed",
  "task.handoff_acked",
  "memory.proposal_decided",
  "cortex.proposal_decided",
]);

const SKIP_DIFF_FILE_RE = /(?:^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|Cargo\.lock|poetry\.lock|composer\.lock)$|\.(?:min\.js|min\.css|map|png|jpe?g|gif|webp|ico|pdf|zip|gz|tar|7z|woff2?|ttf|eot|exe|dll|so|dylib|bin|mp3|mp4|wav|glb|gltf|cdx)$/i;

const clean = (v, max = 260) => {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

const normKey = (p) => {
  const s = typeof p === "string" ? p.trim() : "";
  if (!s) return "";
  const r = resolve(s).replace(/\\/g, "/").replace(/\/+$/, "");
  return process.platform === "win32" ? r.toLowerCase() : r;
};

const readJsonSafe = (filePath, fallback) => {
  const parsed = readJsonSafeRaw(filePath, null);
  return parsed && typeof parsed === "object" ? parsed : fallback;
};
const readJsonBodyDefault = (req) => readJsonBodyShared(req, 512 * 1024);

/**
 * Strip sensitive secrets (private keys, API keys, Bearer/JWT tokens, passwords, URL credentials)
 * and optionally replace local user home path segments before sharing with external AI.
 */
export function redactSensitiveText(input, opts = {}) {
  let text = typeof input === "string" ? input : String(input ?? "");
  let redactedCount = 0;

  const replaceWithCount = (regex, replacer) => {
    text = text.replace(regex, (...args) => {
      const out = typeof replacer === "function" ? replacer(...args) : replacer;
      if (out !== args[0]) redactedCount += 1;
      return out;
    });
  };

  // 1. PEM private key blocks
  replaceWithCount(
    /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    "[REDACTED_PRIVATE_KEY]",
  );

  // 2. Known high-entropy vendor API keys & tokens
  replaceWithCount(
    /\b(?:sk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{20,}|github_pat_[A-Za-z0-9_]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[baprs]-[0-9A-Za-z-]{16,}|AKIA[0-9A-Z]{16}|hf_[A-Za-z0-9]{20,})\b/g,
    "[REDACTED_KEY]",
  );

  // 3. Bearer tokens
  replaceWithCount(
    /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi,
    (_m, prefix) => `${prefix}[REDACTED_TOKEN]`,
  );

  // 4. JWT strings
  replaceWithCount(
    /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    "[REDACTED_JWT]",
  );

  // 5. Embedded credentials in URLs (http/https/db schemes)
  replaceWithCount(
    /\b((?:https?|postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/)([^/\s:@]{1,80}):([^/\s@]{3,120})@/gi,
    (_m, scheme) => `${scheme}[REDACTED_CRED]@`,
  );

  // 6. Key-value secrets (`password=`, `api_key:`, `authToken: "..."`, `CSRF_TOKEN=...`, etc.)
  const SAFE_LITERALS = new Set(["true", "false", "null", "undefined", "none", "empty", "placeholder", "example", "[redacted]"]);
  replaceWithCount(
    /((?:["'])?(?:[a-z0-9_.-]*?(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|csrf[_-]?token|session[_-]?token|secret[_-]?key|client[_-]?secret|signing[_-]?secret|private[_-]?key|password|passwd|pwd|bearer[_-]?token|token))(?:["'])?\s*[:=]\s*)(["']?)([^\s'",;}\]\r\n]{6,})\2/gi,
    (full, prefix, quote, value) => {
      const lower = String(value || "").toLowerCase();
      if (lower.startsWith("[redacted") || SAFE_LITERALS.has(lower)) return full;
      // Avoid redacting code identifiers/expressions like process.env.API_KEY or opts.token
      if (/^(?:process\.env\.|opts\.|body\.|req\.|res\.|config\.|this\.)/i.test(value)) return full;
      return `${prefix}${quote}[REDACTED]${quote}`;
    },
  );

  // 7. Optional workspace/user-home path sanitization for clean external pasting
  if (typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()) {
    const absNorm = resolve(opts.workspaceDir.trim());
    const escapedWin = absNorm.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const escapedPosix = absNorm.replace(/\\/g, "/").replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    text = text.replace(new RegExp(escapedWin, "gi"), "<workspace>");
    if (escapedPosix !== escapedWin) {
      text = text.replace(new RegExp(escapedPosix, "gi"), "<workspace>");
    }
  }
  if (opts.sanitizeUserPaths !== false) {
    text = text.replace(/([A-Za-z]:[\\/]Users[\\/])([^\\/\s"']+)/g, "$1<user>");
    text = text.replace(/(\/(?:Users|home)\/)([^/\s"']+)/g, "$1<user>");
  }

  return { text, redactedCount };
}

function formatDurationZh(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s < 60) return `${s} 秒`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} 分钟`;
  const h = Math.floor(m / 60);
  const remM = m % 60;
  return remM > 0 ? `${h} 小时 ${remM} 分` : `${h} 小时`;
}

function normalizeSummaryLines(rawLines, fallbackLines = [], maxLines = 2) {
  const src = Array.isArray(rawLines) ? rawLines : (typeof rawLines === "string" ? rawLines.split(/\r?\n/) : []);
  const out = [];
  const seen = new Set();
  for (const item of [...src, ...fallbackLines]) {
    const cleaned = clean(redactSensitiveText(String(item ?? "")).text, 120);
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    out.push(cleaned);
    if (out.length >= maxLines) break;
  }
  return out;
}

const VALID_SOURCE_KINDS = new Set(["topic_discussion", "multi_brain", "project_handoff"]);

function normalizeSourceKind(raw, isTopicOnly) {
  const s = clean(raw, 40).toLowerCase();
  if (VALID_SOURCE_KINDS.has(s)) return s;
  if (s && /^[a-z0-9_-]{2,40}$/.test(s)) return s;
  return isTopicOnly ? "topic_discussion" : "project_handoff";
}

function deriveProjectName(payload, exoHome = "") {
  const explicit = clean(payload?.projectName || payload?.project, 60);
  if (explicit && !isNoiseProjectLabel(explicit)) return explicit;
  const ws = typeof payload?.workspaceDir === "string" ? payload.workspaceDir.trim() : "";
  if (ws) return clean(resolveHumanProjectName(ws, { exoHome, fallback: "当前项目" }), 60);
  if (clean(payload?.topicId, 100) || clean(payload?.spaceId, 100) || clean(payload?.roomId, 100)) {
    return "自由话题";
  }
  return "当前项目";
}

/**
 * Strict 99%-noise-filter classifier:
 * Only emits cards for:
 *   1. `blocking_decision` (`blockingCompute: true`) — human decision / dual-model conflict / pending core memory proposal
 *   2. `batch_handoff_ready` (`blockingCompute: false`) — large batch finished & ready for external AI / next stage handoff
 * Everything else (progress, auto-pass, conflict-free reviews, heartbeats) is dropped.
 */
export function classifyPushCandidate(rawEvent) {
  if (!rawEvent || typeof rawEvent !== "object") {
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "empty_event" };
  }

  const eventName = clean(
    rawEvent.event || rawEvent.type || rawEvent.name || rawEvent.eventName || "",
    80,
  ).toLowerCase();
  const payload = (rawEvent.payload && typeof rawEvent.payload === "object")
    ? rawEvent.payload
    : ((rawEvent.data && typeof rawEvent.data === "object") ? rawEvent.data : rawEvent);

  // Explicit suppression flags
  if (payload?.snoozed === true) {
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "snoozed" };
  }
  if (payload?.resolved === true || payload?.status === "resolved" || payload?.status === "acked") {
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "already_resolved" };
  }

  if (eventName && IGNORED_EVENTS.has(eventName)) {
    const reason = (eventName.includes("heartbeat") || eventName === "ping" || eventName === "pong")
      ? "heartbeat_noise"
      : (eventName.includes("progress") || eventName.startsWith("ticket.")
          ? "routine_progress_noise"
          : "non_blocking_event");
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason };
  }

  // 1. Batch handoff ready (`task.handoff_ready` / `handoff.ready` / `batch.handoff_ready`)
  if (eventName === "task.handoff_ready" || eventName === "handoff.ready" || eventName === "batch.handoff_ready") {
    const projectName = deriveProjectName(payload);
    const workspaceDir = clean(payload.workspaceDir, 400);
    const topicId = clean(payload.topicId, 100);
    const spaceId = clean(payload.spaceId, 100);
    const roomId = clean(payload.roomId, 100);
    const originHostId = clean(payload.originHostId, 80);
    const originSessionId = clean(payload.originSessionId, 120);
    const isTopicOnly = !workspaceDir && Boolean(topicId || spaceId || roomId);
    const sourceKind = normalizeSourceKind(payload.sourceKind, isTopicOnly);
    const title = clean(redactSensitiveText(payload.title || (isTopicOnly ? "话题讨论已有结论" : "阶段改动已就绪")).text, 90) || "阶段改动已就绪";
    const batchLabel = clean(payload.batchLabel || payload.batch || (isTopicOnly ? "话题成果" : "完工交接"), 40);
    const testSummary = clean(redactSensitiveText(payload.testSummary || "").text, 60);
    const changedFilesCount = Number.isFinite(Number(payload.changedFilesCount))
      ? Math.max(0, Math.floor(Number(payload.changedFilesCount)))
      : undefined;
    const statusParts = ["已完成"];
    if (testSummary) statusParts.push(testSummary);
    else if (typeof changedFilesCount === "number" && changedFilesCount > 0) statusParts.push(`改动 ${changedFilesCount} 个文件`);
    const fallbackLines = isTopicOnly
      ? [
          title,
          "可展开摘要、跳转原讨论或一键转项目委托",
        ]
      : [
          title,
          typeof changedFilesCount === "number" && changedFilesCount > 0
            ? `共变更 ${changedFilesCount} 个文件${testSummary ? ` · ${testSummary}` : ""}，可一键复制改动包交接外部 AI`
            : "可一键复制精简改动包交接给外部 AI 复核或查 bug",
        ];
    const summaryLines = normalizeSummaryLines(payload.summaryLines, fallbackLines, 2);
    const id = clean(payload.handoffId || payload.id, 96) || `hf:${projectName}:${title.slice(0, 24)}`;
    const createdAt = clean(payload.createdAt || payload.at, 60) || new Date().toISOString();
    return {
      shouldPush: true,
      category: "batch_handoff_ready",
      blockingCompute: false,
      reason: "batch_handoff_ready",
      card: {
        id: id.startsWith("hf:") ? id : `hf:${id}`,
        handoffId: id.replace(/^hf:/, ""),
        category: "batch_handoff_ready",
        subkind: "handoff_ready",
        blockingCompute: false,
        projectName,
        workspaceDir,
        ...(topicId ? { topicId } : {}),
        ...(spaceId ? { spaceId } : {}),
        ...(roomId ? { roomId } : {}),
        ...(originHostId ? { originHostId } : {}),
        ...(originSessionId ? { originSessionId } : {}),
        sourceKind,
        batchLabel,
        statusLine: statusParts.join(" · "),
        title,
        summaryLines,
        options: [],
        ...(typeof changedFilesCount === "number" ? { changedFilesCount } : {}),
        ...(testSummary ? { testSummary } : {}),
        createdAt,
      },
    };
  }

  // 2. Blocking human decision — pending question or sensitive approval
  if (
    eventName === "question.opened"
    || eventName === "remote.approval"
    || eventName === "approval.requested"
    || (!eventName && (payload.questionId || payload.approvalId) && (payload.question || payload.topic))
  ) {
    const qid = clean(payload.questionId || payload.approvalId || payload.id || payload.eventId, 100);
    if (!qid) {
      return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "missing_question_id" };
    }
    const isApproval = eventName === "remote.approval" || eventName === "approval.requested" || payload.kind === "approval";
    const projectName = deriveProjectName(payload);
    const workspaceDir = clean(payload.workspaceDir, 400);
    const rawTopic = clean(redactSensitiveText(payload.topic || payload.toolName || (isApproval ? "敏感操作确认" : "待确认事项")).text, 80);
    const isWorkflowSlugTopic = /^workflow:/i.test(rawTopic);
    const topic = isWorkflowSlugTopic ? "工作流确认" : rawTopic;
    const questionText = clean(redactSensitiveText(payload.question || payload.reason || payload.summary || topic).text, 140);
    const waitingImpact = clean(redactSensitiveText(payload.waitingImpact || "").text, 120);
    const rawOptions = Array.isArray(payload.options)
      ? payload.options.map((x) => clean(String(x ?? ""), 48)).filter(Boolean).slice(0, 6)
      : [];
    const options = rawOptions.length > 0 ? rawOptions : (isApproval ? ["同意继续", "拒绝"] : ["同意继续", "暂缓处理"]);
    const createdAt = clean(payload.createdAt || payload.recordedAt || payload.at, 60) || new Date().toISOString();
    const createdMs = Date.parse(createdAt);
    const waitingSec = Number.isFinite(Number(payload.waitingSeconds))
      ? Math.max(0, Math.floor(Number(payload.waitingSeconds)))
      : (Number.isFinite(createdMs) ? Math.max(0, Math.floor((Date.now() - createdMs) / 1000)) : 0);
    const statusLine = waitingSec >= 60
      ? `已等待 ${formatDurationZh(waitingSec)} · 待确认`
      : "等待你确认";
    const summaryLines = normalizeSummaryLines(
      payload.summaryLines,
      [questionText, waitingImpact || (!isWorkflowSlugTopic && topic && topic !== questionText ? `事项：${topic}` : "点击下方选项后自动继续执行")],
      2,
    );
    const rawBatchLabel = clean(payload.batchLabel || topic, 40);
    const ownerHostId = clean(payload.ownerHostId || payload.originHostId || payload.ownerSession?.hostId || payload.hostId, 64).toLowerCase();
    const ownerSessionId = clean(payload.ownerSessionId || payload.originSessionId || payload.ownerSession?.sessionId || payload.sessionId, 120);
    const runId = clean(payload.runId, 100);
    const workflowId = clean(payload.workflowId, 100);
    return {
      shouldPush: true,
      category: "blocking_decision",
      blockingCompute: true,
      reason: isApproval ? "pending_approval" : "pending_question",
      card: {
        id: `q:${qid}`,
        questionId: qid,
        category: "blocking_decision",
        subkind: isApproval ? "approval" : "question",
        blockingCompute: true,
        projectName,
        workspaceDir,
        ...(ownerHostId ? { ownerHostId } : {}),
        ...(ownerSessionId ? { ownerSessionId } : {}),
        ...(runId ? { runId } : {}),
        ...(workflowId ? { workflowId } : {}),
        batchLabel: /^workflow:/i.test(rawBatchLabel) ? "工作流确认" : rawBatchLabel,
        statusLine,
        title: topic,
        summaryLines,
        options,
        createdAt,
        ...(Number.isFinite(createdMs) ? { sinceMs: createdMs } : {}),
      },
    };
  }

  // 3. Blocking human decision — dual-model genuine conflict (silent if no conflict)
  if (eventName === "review.compared" || eventName === "review.dispatched" || eventName === "review.conflict") {
    const conflicts = Array.isArray(payload.conflicts) ? payload.conflicts : [];
    const needsHuman = payload.needsHumanDecision === true || conflicts.length > 0;
    if (!needsHuman) {
      return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "review_no_conflict" };
    }
    const compareId = clean(payload.compareId || payload.reviewId || payload.id, 100) || `rc-${Date.now().toString(36)}`;
    const projectName = deriveProjectName(payload);
    const workspaceDir = clean(payload.workspaceDir, 400);
    const ownerHostId = clean(payload.ownerHostId || payload.originHostId || payload.ownerSession?.hostId || payload.hostId, 64).toLowerCase();
    const ownerSessionId = clean(payload.ownerSessionId || payload.originSessionId || payload.ownerSession?.sessionId || payload.sessionId, 120);
    const topic = clean(redactSensitiveText(payload.topic || "双模型方案分歧").text, 80);
    const firstConflict = conflicts[0] && typeof conflicts[0] === "object" ? conflicts[0] : null;
    const conflictDesc = firstConflict
      ? clean(redactSensitiveText(firstConflict.summary || firstConflict.field || "两位独立复核员给出不同结论").text, 120)
      : "独立多方复核存在分歧，需要你定案";
    const summaryLines = normalizeSummaryLines(
      payload.summaryLines,
      [
        `${topic}${conflicts.length > 0 ? `（${conflicts.length} 处实质分歧）` : ""}`,
        conflictDesc,
      ],
      2,
    );
    const rawOptions = Array.isArray(payload.options)
      ? payload.options.map((x) => clean(String(x ?? ""), 48)).filter(Boolean).slice(0, 4)
      : ["选方案 A", "选方案 B"];
    const createdAt = clean(payload.createdAt || payload.at, 60) || new Date().toISOString();
    const createdMs = Date.parse(createdAt);
    return {
      shouldPush: true,
      category: "blocking_decision",
      blockingCompute: true,
      reason: "dual_model_conflict",
      card: {
        id: `rc:${compareId}`,
        compareId,
        category: "blocking_decision",
        subkind: "review_conflict",
        blockingCompute: true,
        projectName,
        workspaceDir,
        ...(ownerHostId ? { ownerHostId } : {}),
        ...(ownerSessionId ? { ownerSessionId } : {}),
        batchLabel: "方案分歧",
        statusLine: conflicts.length > 0 ? `有 ${conflicts.length} 处分歧 · 待选择` : "方案有分歧 · 待选择",
        title: topic,
        summaryLines,
        options: rawOptions,
        createdAt,
        ...(Number.isFinite(createdMs) ? { sinceMs: createdMs } : {}),
      },
    };
  }

  // 4. Blocking human decision — core memory proposal awaiting approval
  if (
    eventName === "memory.proposal_pending"
    || eventName === "cortex.proposal_pending"
    || (eventName === "cortex.proposed" && (payload.status === "pending_approval" || payload.status === "pending"))
  ) {
    const proposalId = clean(payload.proposalId || payload.id, 100);
    if (!proposalId) {
      return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "missing_proposal_id" };
    }
    const projectName = deriveProjectName(payload);
    const ownerHostId = clean(payload.ownerHostId || payload.originHostId || payload.ownerSession?.hostId || payload.hostId, 64).toLowerCase();
    const ownerSessionId = clean(payload.ownerSessionId || payload.originSessionId || payload.ownerSession?.sessionId || payload.sessionId, 120);
    const docPath = clean(payload.path || payload.title || "长期记忆", 80);
    const reasonText = clean(redactSensitiveText(payload.reason || payload.summary || "需你确认是否写入核心记忆").text, 120);
    const createdAt = clean(payload.createdAt || payload.at, 60) || new Date().toISOString();
    const createdMs = Date.parse(createdAt);
    return {
      shouldPush: true,
      category: "blocking_decision",
      blockingCompute: true,
      reason: "memory_proposal_pending",
      card: {
        id: `mp:${proposalId}`,
        proposalId,
        category: "blocking_decision",
        subkind: "memory_proposal",
        blockingCompute: true,
        projectName,
        workspaceDir: clean(payload.workspaceDir, 400),
        ...(ownerHostId ? { ownerHostId } : {}),
        ...(ownerSessionId ? { ownerSessionId } : {}),
        batchLabel: "记忆确认",
        statusLine: "待你确认 · 长期规则",
        title: docPath,
        summaryLines: normalizeSummaryLines(payload.summaryLines, [`拟更新：${docPath}`, reasonText], 2),
        options: ["同意写入", "忽略"],
        createdAt,
        ...(Number.isFinite(createdMs) ? { sinceMs: createdMs } : {}),
      },
    };
  }

  return {
    shouldPush: false,
    category: "ignored",
    blockingCompute: false,
    reason: eventName ? `unlisted_event:${eventName}` : "unrecognized_event",
  };
}

const NON_RESOLVED_STATUSES = new Set([
  "not_found",
  "conflict",
  "error",
  "failed",
  "version_changed",
  "rejected_conflict",
]);
const EXPLICIT_RESOLVED_STATUSES = new Set([
  "applied",
  "already_resolved",
  "resolved",
]);

/**
 * Identify authoritative cross-end resolution events so any desktop island card disappears
 * ONLY when the core daemon confirms the item was actually resolved/matched.
 * Unmatched (`not_found`), conflicted (`conflict`), failed (`error`), or unconfirmed
 * `mobile.approval` payloads NEVER dismiss pending decision cards.
 */
export function isResolutionEvent(rawEvent) {
  if (!rawEvent || typeof rawEvent !== "object") return { resolved: false, ids: [], kind: "" };
  const eventName = clean(
    rawEvent.event || rawEvent.type || rawEvent.name || rawEvent.eventName || "",
    80,
  ).toLowerCase();
  const payload = (rawEvent.payload && typeof rawEvent.payload === "object")
    ? rawEvent.payload
    : ((rawEvent.data && typeof rawEvent.data === "object") ? rawEvent.data : rawEvent);

  const statusStr = clean(payload?.status, 40).toLowerCase();
  const hasExplicitFailure = (
    payload?.ok === false
    || payload?.resolved === false
    || payload?.matched === false
    || payload?.conflict === true
    || payload?.versionChanged === true
    || NON_RESOLVED_STATUSES.has(statusStr)
  );
  if (hasExplicitFailure) {
    return { resolved: false, ids: [], kind: "" };
  }

  const ids = [];
  if (eventName === "mobile.approval") {
    const explicitlyConfirmed = (
      payload?.resolved === true
      || payload?.matched === true
      || EXPLICIT_RESOLVED_STATUSES.has(statusStr)
    );
    if (!explicitlyConfirmed) {
      return { resolved: false, ids: [], kind: "" };
    }
    const qid = clean(payload?.questionId || payload?.approvalId || payload?.id, 100);
    if (qid) ids.push(`q:${qid}`, qid);
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  if (eventName === "question.resolved" || eventName === "question.snoozed") {
    if (eventName === "question.snoozed" && payload?.snoozed === false) {
      return { resolved: false, ids: [], kind: "" };
    }
    const qid = clean(payload?.questionId || payload?.approvalId || payload?.id, 100);
    if (qid) ids.push(`q:${qid}`, qid);
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  if (eventName === "task.handoff_acked" || eventName === "handoff.ready_acked") {
    const hid = clean(payload?.handoffId || payload?.id, 100);
    if (hid) ids.push(hid.startsWith("hf:") ? hid : `hf:${hid}`, hid);
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  if (eventName === "memory.proposal_decided" || eventName === "cortex.proposal_decided") {
    const pid = clean(payload?.proposalId || payload?.id, 100);
    if (pid) ids.push(`mp:${pid}`, pid);
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  if (eventName === "review.resolved") {
    const cid = clean(payload?.compareId || payload?.id, 100);
    if (cid) ids.push(`rc:${cid}`, cid);
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  if (eventName === "decision.superseded") {
    const pushUnique = (val) => {
      const s = clean(val, 140);
      if (s && !ids.includes(s)) ids.push(s);
    };
    const pushArray = (arr, prefix = "") => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        const s = clean(item, 140);
        if (!s) continue;
        if (prefix && !s.startsWith(prefix)) pushUnique(`${prefix}${s}`);
        pushUnique(s);
        if (s.startsWith("q:") || s.startsWith("rc:") || s.startsWith("mp:")) {
          pushUnique(s.slice(s.indexOf(":") + 1));
        }
      }
    };
    pushArray(payload?.ids);
    pushArray(payload?.cardIds);
    pushArray(payload?.questionIds, "q:");
    pushArray(payload?.compareIds, "rc:");
    pushArray(payload?.proposalIds, "mp:");
    const singleCard = clean(payload?.cardId || payload?.id, 140);
    if (singleCard) {
      pushUnique(singleCard);
      if (singleCard.startsWith("q:") || singleCard.startsWith("rc:") || singleCard.startsWith("mp:")) {
        pushUnique(singleCard.slice(singleCard.indexOf(":") + 1));
      }
    }
    const singleQid = clean(payload?.questionId || payload?.approvalId, 120);
    if (singleQid) {
      pushUnique(`q:${singleQid}`);
      pushUnique(singleQid);
    }
    return { resolved: ids.length > 0, ids, kind: eventName };
  }
  return { resolved: false, ids: [], kind: "" };
}

/**
 * Filter out superseded pending items (questions, review conflicts, or handoff items)
 * using a live-state predicate so dismissed items never resurrect on snapshot backfill.
 */
export function filterSupersededPendingItems(items, isSupersededFn) {
  const list = Array.isArray(items) ? items : [];
  if (typeof isSupersededFn !== "function" || list.length === 0) return list;
  return list.filter((item) => {
    if (!item || typeof item !== "object") return false;
    try {
      return !isSupersededFn(item);
    } catch {
      return true;
    }
  });
}

/**
 * Filter superseded pending decisions out of `/api/exoskeleton/workspaces/overview`
 * while preserving group shape and recalculating live counts.
 */
export function filterOverviewPendingDecisions(overview, isSupersededFn, enrichItemFn = null) {
  if (!overview || typeof overview !== "object") return overview;
  const checkSuperseded = typeof isSupersededFn === "function" ? isSupersededFn : null;
  const enrichItem = typeof enrichItemFn === "function" ? enrichItemFn : null;
  if (!checkSuperseded && !enrichItem) return overview;

  const rawGroups = Array.isArray(overview.needHumanByProject) ? overview.needHumanByProject : [];
  const pendingCountByWs = new Map();
  const nextGroups = [];

  for (const g of rawGroups) {
    if (!g || typeof g !== "object") continue;
    const rawQs = Array.isArray(g.questions) ? g.questions : [];
    const enrichedQs = rawQs.map((q) => {
      const base = q && typeof q === "object"
        ? { ...q, workspaceDir: q.workspaceDir || g.workspaceDir || "", projectName: q.projectName || g.projectName || "" }
        : q;
      return enrichItem ? (enrichItem(base, "question") || base) : base;
    });
    const activeQs = checkSuperseded
      ? filterSupersededPendingItems(enrichedQs, (q) => checkSuperseded({ ...q, category: "blocking_decision", subkind: "question" }))
      : enrichedQs;

    const rawConflicts = Array.isArray(g.reviewConflicts) ? g.reviewConflicts : [];
    const enrichedConflicts = rawConflicts.map((rc) => {
      const base = rc && typeof rc === "object"
        ? { ...rc, workspaceDir: rc.workspaceDir || g.workspaceDir || "", projectName: rc.projectName || g.projectName || "" }
        : rc;
      return enrichItem ? (enrichItem(base, "review_conflict") || base) : base;
    });
    const activeConflicts = checkSuperseded
      ? filterSupersededPendingItems(enrichedConflicts, (rc) => checkSuperseded({ ...rc, category: "blocking_decision", subkind: "review_conflict" }))
      : enrichedConflicts;

    const wsKey = normKey(g.workspaceDir);
    if (wsKey) pendingCountByWs.set(wsKey, activeQs.length);

    if (activeQs.length > 0 || activeConflicts.length > 0) {
      nextGroups.push({
        ...g,
        questions: activeQs,
        reviewConflicts: activeConflicts,
      });
    }
  }

  const rawProposals = Array.isArray(overview.pendingMemoryProposals) ? overview.pendingMemoryProposals : [];
  const activeProposals = checkSuperseded
    ? filterSupersededPendingItems(rawProposals, (mp) => checkSuperseded({ ...mp, category: "blocking_decision", subkind: "memory_proposal" }))
    : rawProposals;

  const nextProjects = Array.isArray(overview.projects)
    ? overview.projects.map((p) => {
        if (!p || typeof p !== "object") return p;
        const wsKey = normKey(p.workspaceDir);
        if (!wsKey || !pendingCountByWs.has(wsKey)) return p;
        return { ...p, pendingCount: pendingCountByWs.get(wsKey) };
      })
    : overview.projects;

  const nextNeedHumanCount = nextGroups.reduce(
    (acc, g) => acc + g.questions.filter((q) => !q?.snoozed).length + g.reviewConflicts.length,
    0,
  ) + activeProposals.length;

  return {
    ...overview,
    needHumanCount: nextNeedHumanCount,
    projects: nextProjects,
    needHumanByProject: nextGroups,
    pendingMemoryProposals: activeProposals,
  };
}

async function defaultGitRunnerAsync(args, cwd) {
  const { stdout } = await execFileAsync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 4000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
  });
  return typeof stdout === "string" ? stdout : String(stdout ?? "");
}

function defaultGitRunner(args, cwd) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: 4000,
    maxBuffer: 2 * 1024 * 1024,
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

async function runGitSafeAsync(gitRunner, args, cwd) {
  try {
    const out = await gitRunner(args, cwd);
    return { ok: true, stdout: typeof out === "string" ? out : String(out ?? "") };
  } catch {
    return { ok: false, stdout: "" };
  }
}

function runGitSafe(gitRunner, args, cwd) {
  try {
    const out = gitRunner(args, cwd);
    return { ok: true, stdout: typeof out === "string" ? out : String(out ?? "") };
  } catch {
    return { ok: false, stdout: "" };
  }
}

function parsePorcelainStatus(stdout) {
  const files = [];
  const seen = new Set();
  for (const rawLine of String(stdout || "").split(/\r?\n/)) {
    if (!rawLine || rawLine.length < 4) continue;
    const statusCode = rawLine.slice(0, 2);
    let filePath = rawLine.slice(3).trim();
    if (filePath.includes(" -> ")) {
      filePath = filePath.split(" -> ").pop().trim();
    }
    filePath = filePath.replace(/^"|"$/g, "");
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    files.push({
      status: statusCode.trim() || "M",
      path: filePath,
    });
  }
  return files;
}

function trimDiffToBudget(rawDiff, maxLines, maxChars) {
  const lines = String(rawDiff || "").split(/\r?\n/);
  const kept = [];
  let chars = 0;
  let truncated = false;
  let skippingFile = false;

  for (const line of lines) {
    if (line.startsWith("diff --git ")) {
      const m = / b\/(.+)$/.exec(line);
      const rel = m ? m[1].trim() : "";
      skippingFile = Boolean(rel && SKIP_DIFF_FILE_RE.test(rel));
    }
    if (skippingFile) continue;
    // Drop super-long minified/data lines that destroy LLM context
    const safeLine = line.length > 220 ? `${line.slice(0, 217)}...` : line;
    if (kept.length >= maxLines || chars + safeLine.length + 1 > maxChars) {
      truncated = true;
      break;
    }
    kept.push(safeLine);
    chars += safeLine.length + 1;
  }

  return {
    snippet: kept.join("\n").trim(),
    truncated,
    totalInputLines: lines.length,
    keptLines: kept.length,
  };
}

function finalizeGitContext({ branchRes, headRes, logRes, statusRes, diffSource, diffStat, rawDiff, maxDiffLines }) {
  const recentCommits = logRes.ok
    ? logRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3)
    : [];
  const allChanged = statusRes.ok ? parsePorcelainStatus(statusRes.stdout) : [];
  const shownChanged = allChanged.slice(0, MAX_CHANGED_FILES_DISPLAY);
  const truncatedFilesCount = Math.max(0, allChanged.length - shownChanged.length);

  let finalDiffStat = diffStat;
  // Keep diffStat readable (cap to 28 lines)
  const statLines = finalDiffStat ? finalDiffStat.split(/\r?\n/) : [];
  if (statLines.length > 28) {
    finalDiffStat = [...statLines.slice(0, 26), `…（共 ${statLines.length} 行统计，已精简）`, statLines[statLines.length - 1]].join("\n");
  }

  const trimmed = trimDiffToBudget(rawDiff, maxDiffLines, DEFAULT_MAX_DIFF_CHARS);

  return {
    isGitRepo: true,
    branch: branchRes.ok ? branchRes.stdout.trim() : "",
    headShort: headRes.ok ? headRes.stdout.trim() : "",
    recentCommits,
    changedFiles: shownChanged,
    changedFilesCount: allChanged.length,
    truncatedFilesCount,
    diffSource,
    diffStat: finalDiffStat,
    diffSnippet: trimmed.snippet,
    diffTruncated: trimmed.truncated,
  };
}

async function collectGitContextAsync(workspaceDir, gitRunner, maxDiffLines) {
  const empty = {
    isGitRepo: false,
    branch: "",
    headShort: "",
    recentCommits: [],
    changedFiles: [],
    changedFilesCount: 0,
    truncatedFilesCount: 0,
    diffSource: "none",
    diffStat: "",
    diffSnippet: "",
    diffTruncated: false,
  };
  if (!workspaceDir || !existsSync(workspaceDir)) return empty;

  const inside = await runGitSafeAsync(gitRunner, ["rev-parse", "--is-inside-work-tree"], workspaceDir);
  if (!inside.ok || inside.stdout.trim() !== "true") return empty;

  const [branchRes, headRes, logRes, statusRes] = await Promise.all([
    runGitSafeAsync(gitRunner, ["rev-parse", "--abbrev-ref", "HEAD"], workspaceDir),
    runGitSafeAsync(gitRunner, ["rev-parse", "--short", "HEAD"], workspaceDir),
    runGitSafeAsync(gitRunner, ["log", "-n", "3", "--oneline"], workspaceDir),
    runGitSafeAsync(gitRunner, ["status", "--porcelain=v1", "-uall"], workspaceDir),
  ]);

  const recentCommits = logRes.ok
    ? logRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3)
    : [];
  const allChanged = statusRes.ok ? parsePorcelainStatus(statusRes.stdout) : [];

  let diffSource = "none";
  let diffStat = "";
  let rawDiff = "";

  if (allChanged.length > 0) {
    diffSource = "working_tree";
    const [unstagedStat, stagedStat, unstagedDiff, stagedDiff] = await Promise.all([
      runGitSafeAsync(gitRunner, ["diff", "--stat=96"], workspaceDir),
      runGitSafeAsync(gitRunner, ["diff", "--cached", "--stat=96"], workspaceDir),
      runGitSafeAsync(gitRunner, ["diff", "-U2", "--no-color"], workspaceDir),
      runGitSafeAsync(gitRunner, ["diff", "--cached", "-U2", "--no-color"], workspaceDir),
    ]);
    const statParts = [];
    if (stagedStat.ok && stagedStat.stdout.trim()) statParts.push(`[已暂存]\n${stagedStat.stdout.trim()}`);
    if (unstagedStat.ok && unstagedStat.stdout.trim()) statParts.push(`[未暂存]\n${unstagedStat.stdout.trim()}`);
    diffStat = statParts.join("\n").trim();
    rawDiff = [stagedDiff.ok ? stagedDiff.stdout : "", unstagedDiff.ok ? unstagedDiff.stdout : ""].filter(Boolean).join("\n");
  } else if (recentCommits.length > 0) {
    diffSource = "last_commit";
    const [lastStat, lastDiff] = await Promise.all([
      runGitSafeAsync(gitRunner, ["show", "--stat=96", "--format="], workspaceDir),
      runGitSafeAsync(gitRunner, ["show", "-U2", "--no-color", "--format="], workspaceDir),
    ]);
    diffStat = lastStat.ok ? lastStat.stdout.trim() : "";
    rawDiff = lastDiff.ok ? lastDiff.stdout : "";
  }

  return finalizeGitContext({ branchRes, headRes, logRes, statusRes, diffSource, diffStat, rawDiff, maxDiffLines });
}

function collectGitContext(workspaceDir, gitRunner, maxDiffLines) {
  const empty = {
    isGitRepo: false,
    branch: "",
    headShort: "",
    recentCommits: [],
    changedFiles: [],
    changedFilesCount: 0,
    truncatedFilesCount: 0,
    diffSource: "none",
    diffStat: "",
    diffSnippet: "",
    diffTruncated: false,
  };
  if (!workspaceDir || !existsSync(workspaceDir)) return empty;

  const inside = runGitSafe(gitRunner, ["rev-parse", "--is-inside-work-tree"], workspaceDir);
  if (!inside.ok || inside.stdout.trim() !== "true") return empty;

  const branchRes = runGitSafe(gitRunner, ["rev-parse", "--abbrev-ref", "HEAD"], workspaceDir);
  const headRes = runGitSafe(gitRunner, ["rev-parse", "--short", "HEAD"], workspaceDir);
  const logRes = runGitSafe(gitRunner, ["log", "-n", "3", "--oneline"], workspaceDir);
  const statusRes = runGitSafe(gitRunner, ["status", "--porcelain=v1", "-uall"], workspaceDir);

  const recentCommits = logRes.ok
    ? logRes.stdout.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).slice(0, 3)
    : [];
  const allChanged = statusRes.ok ? parsePorcelainStatus(statusRes.stdout) : [];

  let diffSource = "none";
  let diffStat = "";
  let rawDiff = "";

  if (allChanged.length > 0) {
    diffSource = "working_tree";
    const unstagedStat = runGitSafe(gitRunner, ["diff", "--stat=96"], workspaceDir);
    const stagedStat = runGitSafe(gitRunner, ["diff", "--cached", "--stat=96"], workspaceDir);
    const statParts = [];
    if (stagedStat.ok && stagedStat.stdout.trim()) statParts.push(`[已暂存]\n${stagedStat.stdout.trim()}`);
    if (unstagedStat.ok && unstagedStat.stdout.trim()) statParts.push(`[未暂存]\n${unstagedStat.stdout.trim()}`);
    diffStat = statParts.join("\n").trim();

    const unstagedDiff = runGitSafe(gitRunner, ["diff", "-U2", "--no-color"], workspaceDir);
    const stagedDiff = runGitSafe(gitRunner, ["diff", "--cached", "-U2", "--no-color"], workspaceDir);
    rawDiff = [stagedDiff.ok ? stagedDiff.stdout : "", unstagedDiff.ok ? unstagedDiff.stdout : ""].filter(Boolean).join("\n");
  } else if (recentCommits.length > 0) {
    diffSource = "last_commit";
    const lastStat = runGitSafe(gitRunner, ["show", "--stat=96", "--format="], workspaceDir);
    diffStat = lastStat.ok ? lastStat.stdout.trim() : "";
    const lastDiff = runGitSafe(gitRunner, ["show", "-U2", "--no-color", "--format="], workspaceDir);
    rawDiff = lastDiff.ok ? lastDiff.stdout : "";
  }

  return finalizeGitContext({ branchRes, headRes, logRes, statusRes, diffSource, diffStat, rawDiff, maxDiffLines });
}

function collectBlueprintSummary(workspaceDir, stateSnapshot) {
  let bp = stateSnapshot?.blueprint && typeof stateSnapshot.blueprint === "object"
    ? stateSnapshot.blueprint
    : null;
  if (!bp && workspaceDir) {
    const bpPath = join(workspaceDir, ".workbench", "blueprint.json");
    if (existsSync(bpPath)) {
      bp = readJsonSafe(bpPath, null);
    }
  }
  if (!bp || typeof bp !== "object") {
    return { title: "", overview: "", nodeCount: 0, recentNodes: [], openDraftsCount: 0 };
  }
  const nodes = Array.isArray(bp.nodes) ? bp.nodes : [];
  const recentNodes = nodes
    .slice()
    .sort((a, b) => String(b?.updatedAt || "").localeCompare(String(a?.updatedAt || "")))
    .slice(0, 5)
    .map((n) => ({
      id: clean(n?.id, 40),
      title: clean(n?.title || n?.label || n?.name, 80),
      status: clean(n?.status || "open", 24),
      summary: clean(n?.summary || n?.description || "", 120),
    }))
    .filter((n) => n.title);

  return {
    title: clean(bp.title, 100),
    overview: clean(bp.overview || bp.goal || "", 200),
    nodeCount: nodes.length,
    recentNodes,
    openDraftsCount: Array.isArray(bp.scratchpad) ? bp.scratchpad.length : 0,
  };
}

function collectVerificationSummary(stateSnapshot, reviewCompares) {
  const cols = stateSnapshot?.tickets?.columns && typeof stateSnapshot.tickets.columns === "object"
    ? stateSnapshot.tickets.columns
    : {};
  const allTickets = [
    ...(Array.isArray(cols.done) ? cols.done : []),
    ...(Array.isArray(cols.inReview) ? cols.inReview : []),
    ...(Array.isArray(cols.inProgress) ? cols.inProgress : []),
  ].filter((t) => t && typeof t === "object");

  const withVerification = allTickets
    .filter((t) => t.lastVerification && typeof t.lastVerification === "object")
    .sort((a, b) => String(b.lastVerification?.at || b.updatedAt || "").localeCompare(String(a.lastVerification?.at || a.updatedAt || "")));

  const latest = withVerification[0] || null;
  const reworkItems = (Array.isArray(cols.inProgress) ? cols.inProgress : [])
    .filter((t) => t && (t.reworkCount > 0 || t.lastVerification?.verdict === "fail"))
    .slice(0, 3)
    .map((t) => ({
      ticketId: clean(t.ticketId || t.id, 60),
      title: clean(t.title, 80),
      reworkCount: Number(t.reworkCount || 0),
      failureSummary: clean(t.lastVerification?.reportSummary || t.lastVerification?.summary || "", 160),
    }));

  const conflicts = (Array.isArray(reviewCompares) ? reviewCompares : [])
    .filter((c) => isReviewComparePending(c))
    .slice(0, 3)
    .map((c) => ({
      compareId: clean(c.compareId || c.id, 60),
      topic: clean(c.topic, 80),
      conflictCount: Array.isArray(c.conflicts) ? c.conflicts.length : 0,
      summary: clean(c.conflicts?.[0]?.summary || c.honestyNotice || c.summary || "待人工定案的复核记录", 140),
    }));

  return {
    latestVerdict: latest ? clean(latest.lastVerification?.verdict, 24) : "",
    latestTicketId: latest ? clean(latest.ticketId || latest.id, 60) : "",
    latestTicketTitle: latest ? clean(latest.title, 80) : "",
    testedVersion: latest ? clean(latest.lastVerification?.testedVersion || latest.deliveryVersion, 32) : "",
    summary: latest ? clean(latest.lastVerification?.reportSummary || latest.lastVerification?.summary || "", 180) : "",
    reworkItems,
    reviewConflicts: conflicts,
  };
}

function collectPendingBlockers(stateSnapshot) {
  const out = [];
  for (const q of Array.isArray(stateSnapshot?.questions) ? stateSnapshot.questions : []) {
    if (!q || typeof q !== "object") continue;
    out.push({
      kind: "question",
      id: clean(q.questionId || q.id || q.eventId, 80),
      topic: clean(q.topic || "待拍板问题", 80),
      detail: clean(q.question || q.summary || "", 200),
      options: Array.isArray(q.options) ? q.options.map((x) => clean(String(x), 40)).filter(Boolean).slice(0, 5) : [],
    });
  }
  for (const a of Array.isArray(stateSnapshot?.pendingApprovals) ? stateSnapshot.pendingApprovals : []) {
    if (!a || typeof a !== "object") continue;
    out.push({
      kind: "approval",
      id: clean(a.approvalId || a.id, 80),
      topic: clean(a.toolName || "敏感操作确认", 80),
      detail: clean(a.reason || "等待人工确认是否继续", 180),
      options: ["同意", "拒绝"],
    });
  }
  return out.slice(0, 8);
}

function resolveHandoffPackInputs(rawOpts = {}) {
  const opts = typeof rawOpts === "string"
    ? { workspaceDir: rawOpts }
    : (rawOpts && typeof rawOpts === "object" ? rawOpts : {});
  const workspaceDir = typeof opts.workspaceDir === "string" && opts.workspaceDir.trim()
    ? resolve(opts.workspaceDir.trim())
    : process.cwd();
  const explicitName = clean(opts.projectName, 80);
  const projectName = (explicitName && !isNoiseProjectLabel(explicitName))
    ? explicitName
    : resolveHumanProjectName(workspaceDir, {
      exoHome: opts.exoHome,
      blueprint: opts.stateSnapshot?.blueprint,
      fallback: "当前项目",
    });
  const maxDiffLines = Math.min(
    HARD_MAX_DIFF_LINES,
    Math.max(10, Math.floor(Number(opts.maxDiffLines) || DEFAULT_MAX_DIFF_LINES)),
  );
  const maxCopyChars = Math.min(
    20_000,
    Math.max(1200, Math.floor(Number(opts.maxCopyChars) || DEFAULT_MAX_COPY_CHARS)),
  );
  const nowIso = new Date(typeof opts.nowFn === "function" ? opts.nowFn() : Date.now()).toISOString();
  const focusHint = clean(opts.focusHint || opts.focus || "", 200);
  return { workspaceDir, projectName, maxDiffLines, maxCopyChars, nowIso, focusHint };
}

function assembleHandoffPack({ opts, workspaceDir, projectName, maxCopyChars, nowIso, focusHint, rawGit }) {
  const rawBlueprint = collectBlueprintSummary(workspaceDir, opts.stateSnapshot);
  const rawVerification = collectVerificationSummary(opts.stateSnapshot, opts.reviewCompares);
  const rawBlockers = collectPendingBlockers(opts.stateSnapshot);

  // Assemble clean, structured pasteable text for GPT / external AI
  const sections = [];
  sections.push(`# 改动交接包 · ${projectName}`);
  const metaBits = [`生成时间：${nowIso.replace("T", " ").slice(0, 19)} UTC`];
  if (rawGit.isGitRepo) {
    metaBits.push(`分支：${rawGit.branch || "(detached)"}${rawGit.headShort ? ` (${rawGit.headShort})` : ""}`);
  } else {
    metaBits.push("版本控制：非 Git 目录");
  }
  sections.push(metaBits.join(" | "));
  if (focusHint) sections.push(`本次排查焦点：${focusHint}`);

  let sectionNo = 0;

  if (rawGit.isGitRepo) {
    const gitLines = [`## ${++sectionNo}. Git 变更概况`];
    if (rawGit.recentCommits.length > 0) {
      gitLines.push("最近提交：");
      for (const c of rawGit.recentCommits) gitLines.push(`- ${c}`);
    }
    if (rawGit.changedFiles.length > 0) {
      gitLines.push(`工作区真实变更文件（共 ${rawGit.changedFilesCount} 个）：`);
      for (const f of rawGit.changedFiles) gitLines.push(`- [${f.status}] ${f.path}`);
      if (rawGit.truncatedFilesCount > 0) gitLines.push(`- … 另有 ${rawGit.truncatedFilesCount} 个文件已省略`);
    } else if (rawGit.diffSource === "last_commit") {
      gitLines.push("工作区当前干净，以下为最近一次提交的变更统计：");
    } else {
      gitLines.push("工作区当前无未提交改动。");
    }
    if (rawGit.diffStat) {
      gitLines.push("精简 Diff Stat：");
      gitLines.push("```text\n" + rawGit.diffStat + "\n```");
    }
    if (rawGit.diffSnippet) {
      gitLines.push(`关键改动摘录${rawGit.diffTruncated ? "（已自动精简控长，跳过锁文件与超长产物）" : ""}：`);
      gitLines.push("```diff\n" + rawGit.diffSnippet + "\n```");
    }
    sections.push(gitLines.join("\n"));
  }

  if (rawBlueprint.title || rawBlueprint.overview || rawBlueprint.recentNodes.length > 0) {
    const bpLines = [`## ${++sectionNo}. 蓝图最近进展`];
    if (rawBlueprint.title || rawBlueprint.overview) {
      bpLines.push(`目标：${[rawBlueprint.title, rawBlueprint.overview].filter(Boolean).join(" — ")}`);
    }
    bpLines.push(`节点数：${rawBlueprint.nodeCount}，待定草稿：${rawBlueprint.openDraftsCount}`);
    for (const n of rawBlueprint.recentNodes) {
      bpLines.push(`- [${n.status}] ${n.title}${n.summary ? `：${n.summary}` : ""}`);
    }
    sections.push(bpLines.join("\n"));
  }

  const verLines = [`## ${++sectionNo}. 最近验收 / 测试状态`];
  if (rawVerification.latestVerdict) {
    verLines.push(
      `最近验收：${rawVerification.latestVerdict}${rawVerification.latestTicketTitle ? `（${rawVerification.latestTicketTitle}）` : ""}${rawVerification.testedVersion ? ` · 版本 ${rawVerification.testedVersion}` : ""}`,
    );
    if (rawVerification.summary) verLines.push(`结论摘要：${rawVerification.summary}`);
  } else {
    verLines.push("暂无近期独立验收记录。");
  }
  for (const rw of rawVerification.reworkItems) {
    verLines.push(`- 返工中：${rw.title}（第 ${rw.reworkCount} 轮）${rw.failureSummary ? ` — ${rw.failureSummary}` : ""}`);
  }
  for (const cf of rawVerification.reviewConflicts) {
    verLines.push(`- 双模型分歧：${cf.topic}（${cf.conflictCount} 处）— ${cf.summary}`);
  }
  sections.push(verLines.join("\n"));

  if (rawBlockers.length > 0) {
    const blkLines = [`## ${++sectionNo}. 当前卡点 / 待决问题`];
    for (const b of rawBlockers) {
      const optStr = b.options.length > 0 ? ` [备选：${b.options.join(" / ")}]` : "";
      blkLines.push(`- ${b.topic}：${b.detail}${optStr}`);
    }
    sections.push(blkLines.join("\n"));
  }

  sections.push(
    `## ${++sectionNo}. 请协助核查\n请基于以上真实改动与状态，重点定位潜在 bug、边界回归或遗漏，并给出最小可行修改建议（敏感信息已自动脱敏）。`,
  );

  // Redact sensitive content across structured fields & copyText
  const redactOpts = { workspaceDir, sanitizeUserPaths: true };
  let totalRedacted = 0;
  const redactStr = (s) => {
    const r = redactSensitiveText(s, redactOpts);
    totalRedacted += r.redactedCount;
    return r.text;
  };

  const sanitizedGit = {
    ...rawGit,
    recentCommits: rawGit.recentCommits.map(redactStr),
    diffStat: redactStr(rawGit.diffStat),
    diffSnippet: redactStr(rawGit.diffSnippet),
  };
  const sanitizedBlueprint = {
    ...rawBlueprint,
    title: redactStr(rawBlueprint.title),
    overview: redactStr(rawBlueprint.overview),
    recentNodes: rawBlueprint.recentNodes.map((n) => ({
      ...n,
      title: redactStr(n.title),
      summary: redactStr(n.summary),
    })),
  };
  const sanitizedVerification = {
    ...rawVerification,
    latestTicketTitle: redactStr(rawVerification.latestTicketTitle),
    summary: redactStr(rawVerification.summary),
    reworkItems: rawVerification.reworkItems.map((rw) => ({
      ...rw,
      title: redactStr(rw.title),
      failureSummary: redactStr(rw.failureSummary),
    })),
    reviewConflicts: rawVerification.reviewConflicts.map((cf) => ({
      ...cf,
      topic: redactStr(cf.topic),
      summary: redactStr(cf.summary),
    })),
  };
  const sanitizedBlockers = rawBlockers.map((b) => ({
    ...b,
    topic: redactStr(b.topic),
    detail: redactStr(b.detail),
  }));

  const rawCopyText = sections.join("\n\n");
  const redactedCopy = redactSensitiveText(rawCopyText, redactOpts);
  let copyText = redactedCopy.text;
  let copyTruncated = false;
  if (copyText.length > maxCopyChars) {
    const notice = "\n\n…（交接包已按字数上限自动精简，保留最关键改动与状态）";
    copyText = `${copyText.slice(0, Math.max(200, maxCopyChars - notice.length)).trimEnd()}${notice}`;
    copyTruncated = true;
  }

  return {
    ok: true,
    generatedAt: nowIso,
    projectName,
    workspaceDir,
    git: sanitizedGit,
    blueprint: sanitizedBlueprint,
    verification: sanitizedVerification,
    pendingDecisions: sanitizedBlockers,
    redactedCount: Math.max(redactedCopy.redactedCount, totalRedacted),
    copyTruncated,
    copyCharCount: copyText.length,
    copyText,
  };
}

/**
 * Non-blocking async builder for external-AI handoff packs (uses async `execFile("git", ...)`
 * with parallelized git queries so the daemon event loop is never blocked).
 */
export async function buildHandoffPackAsync(opts = {}) {
  const normalizedOpts = typeof opts === "string" ? { workspaceDir: opts } : (opts && typeof opts === "object" ? opts : {});
  const inputs = resolveHandoffPackInputs(normalizedOpts);
  const gitRunner = typeof normalizedOpts.gitRunner === "function" ? normalizedOpts.gitRunner : defaultGitRunnerAsync;
  const rawGit = await collectGitContextAsync(inputs.workspaceDir, gitRunner, inputs.maxDiffLines);
  return assembleHandoffPack({ opts: normalizedOpts, ...inputs, rawGit });
}

/**
 * Synchronous compatibility wrapper for external-AI handoff pack generation.
 * Live daemon routes use `buildHandoffPackAsync` to avoid blocking the event loop.
 */
export function buildHandoffPack(opts = {}) {
  const normalizedOpts = typeof opts === "string" ? { workspaceDir: opts } : (opts && typeof opts === "object" ? opts : {});
  const inputs = resolveHandoffPackInputs(normalizedOpts);
  const gitRunner = typeof normalizedOpts.gitRunner === "function" ? normalizedOpts.gitRunner : defaultGitRunner;
  const rawGit = collectGitContext(inputs.workspaceDir, gitRunner, inputs.maxDiffLines);
  return assembleHandoffPack({ opts: normalizedOpts, ...inputs, rawGit });
}

export const buildPack = buildHandoffPack;

/**
 * Mount external-AI handoff pack & high-signal handoff-ready notification routes onto Exoskeleton WebServer.
 */
export function mountHandoffPackRoutes(webServer, opts = {}) {
  if (!webServer || typeof webServer.register !== "function") {
    throw new TypeError("mountHandoffPackRoutes requires WebServer.register()");
  }

  const exoHome = typeof opts.exoHome === "string" && opts.exoHome.trim() ? resolve(opts.exoHome.trim()) : "";
  const storePath = exoHome ? join(exoHome, "tape", "handoff-ready.json") : "";
  const checkAccess = typeof opts.checkAccess === "function" ? opts.checkAccess : () => ({ ok: true, status: 200, error: "" });
  const resolveWorkspace = typeof opts.resolveWorkspace === "function" ? opts.resolveWorkspace : null;
  const getStateSnapshot = typeof opts.getStateSnapshot === "function" ? opts.getStateSnapshot : null;
  const getActiveWorkspaceDir = typeof opts.getActiveWorkspaceDir === "function" ? opts.getActiveWorkspaceDir : () => process.cwd();
  const getReviewCompares = typeof opts.getReviewCompares === "function" ? opts.getReviewCompares : () => [];
  const isItemSuperseded = typeof opts.isItemSuperseded === "function" ? opts.isItemSuperseded : null;
  const emitEvent = typeof opts.emitEvent === "function" ? opts.emitEvent : () => {};
  const gitRunner = typeof opts.gitRunner === "function" ? opts.gitRunner : undefined;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const readJsonBody = typeof opts.readJsonBody === "function" ? opts.readJsonBody : readJsonBodyDefault;
  const sendJson = typeof opts.sendJson === "function" ? opts.sendJson : sendJsonDefault;

  let readyItems = storePath
    ? (Array.isArray(readJsonSafe(storePath, {}).items) ? readJsonSafe(storePath, {}).items.filter((x) => x && typeof x === "object") : [])
    : [];

  const saveReady = () => {
    if (!storePath) return;
    if (readyItems.length > MAX_STORED_READY_ITEMS) {
      readyItems = readyItems.slice(-MAX_STORED_READY_ITEMS);
    }
    atomicWriteJson(storePath, {
      schemaVersion: 1,
      updatedAt: new Date(nowFn()).toISOString(),
      items: readyItems,
    });
  };

  async function buildPack(rawQuery = {}) {
    const query = typeof rawQuery === "string"
      ? { workspaceDir: rawQuery }
      : (rawQuery && typeof rawQuery === "object" ? rawQuery : {});
    const rawWs = typeof query.workspaceDir === "string" ? query.workspaceDir.trim() : "";
    let targetWs = rawWs ? resolve(rawWs) : resolve(getActiveWorkspaceDir() || process.cwd());
    let stateSnapshot = null;

    if (resolveWorkspace) {
      const wsRes = await resolveWorkspace(rawWs ? { workspaceDir: rawWs } : {});
      if (wsRes && wsRes.ok === false) {
        return {
          ok: false,
          status: wsRes.status || 400,
          reason: wsRes.reason || "invalid_workspace",
          error: wsRes.error || "目标工作区无效",
        };
      }
      if (wsRes?.workspaceDir) targetWs = resolve(wsRes.workspaceDir);
      if (wsRes?.kernel?.getState) {
        try { stateSnapshot = wsRes.kernel.getState(); } catch { /* ignore */ }
      }
    } else if (rawWs) {
      let validDir = false;
      try { validDir = existsSync(targetWs) && statSync(targetWs).isDirectory(); } catch { validDir = false; }
      if (!validDir) {
        return { ok: false, status: 400, reason: "invalid_workspace", error: `工作区目录不存在：${rawWs}` };
      }
    }

    if (!stateSnapshot && getStateSnapshot) {
      try { stateSnapshot = getStateSnapshot(targetWs); } catch { /* ignore */ }
    }
    let reviewCompares = [];
    try { reviewCompares = getReviewCompares(targetWs) || []; } catch { /* ignore */ }

    const pack = await buildHandoffPackAsync({
      workspaceDir: targetWs,
      exoHome,
      projectName: clean(query.projectName, 80) || undefined,
      focusHint: clean(query.focus || query.focusHint, 200) || undefined,
      maxDiffLines: query.maxDiffLines ? Number(query.maxDiffLines) : undefined,
      maxCopyChars: query.maxCopyChars ? Number(query.maxCopyChars) : undefined,
      stateSnapshot,
      reviewCompares,
      gitRunner,
      nowFn,
    });

    return {
      ...pack,
      pack,
    };
  }

  function emitReady(body = {}) {
    if (!body || typeof body !== "object") {
      return { ok: false, status: 400, error: "请求体必须是对象" };
    }
    const topicId = clean(body.topicId, 100);
    const spaceId = clean(body.spaceId, 100);
    const roomId = clean(body.roomId, 100);
    const originHostId = clean(body.originHostId, 80);
    const originSessionId = clean(body.originSessionId, 120);
    const explicitWs = clean(body.workspaceDir, 400);
    const hasTopicAnchor = Boolean(topicId || spaceId || roomId);
    const workspaceDir = explicitWs || (hasTopicAnchor ? "" : clean(getActiveWorkspaceDir(), 400));
    const isTopicOnly = !workspaceDir && hasTopicAnchor;
    const sourceKind = normalizeSourceKind(body.sourceKind, isTopicOnly);
    const explicitProjectName = clean(body.projectName, 80);
    const projectName = (explicitProjectName && !isNoiseProjectLabel(explicitProjectName))
      ? explicitProjectName
      : (workspaceDir
        ? resolveHumanProjectName(workspaceDir, { exoHome, fallback: "当前项目" })
        : (hasTopicAnchor ? "自由话题" : "当前项目"));
    const rawTitle = clean(body.title, 120);
    const rawLines = Array.isArray(body.summaryLines)
      ? body.summaryLines.map((x) => clean(String(x ?? ""), 140)).filter(Boolean)
      : (typeof body.summary === "string" && body.summary.trim() ? [clean(body.summary, 140)] : []);

    if (!rawTitle && rawLines.length === 0) {
      return { ok: false, status: 400, error: "请至少提供 title 或 summaryLines（最多 2 行硬事实）" };
    }

    const redactOpts = { ...(workspaceDir ? { workspaceDir } : {}), sanitizeUserPaths: true };
    const title = redactSensitiveText(rawTitle || rawLines[0] || (isTopicOnly ? "话题讨论已有结论" : "阶段任务已完成"), redactOpts).text;
    const summaryLines = normalizeSummaryLines(
      rawLines.map((line) => redactSensitiveText(line, redactOpts).text),
      [title],
      2,
    );
    const testSummary = clean(redactSensitiveText(body.testSummary || "", redactOpts).text, 80);
    const changedFilesCount = Number.isFinite(Number(body.changedFilesCount))
      ? Math.max(0, Math.floor(Number(body.changedFilesCount)))
      : 0;
    const batchLabel = clean(body.batchLabel || body.batch || (isTopicOnly ? "话题成果" : "阶段完工"), 40);
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const handoffId = clean(body.handoffId || body.id, 80) || `HF-${nowMs.toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

    const payload = {
      handoffId,
      projectName,
      title,
      batchLabel,
      summaryLines,
      workspaceDir,
      ...(topicId ? { topicId } : {}),
      ...(spaceId ? { spaceId } : {}),
      ...(roomId ? { roomId } : {}),
      ...(originHostId ? { originHostId } : {}),
      ...(originSessionId ? { originSessionId } : {}),
      sourceKind,
      changedFilesCount,
      testSummary,
      actor: clean(body.actor, 60) || "agent",
      category: "batch_handoff_ready",
      blockingCompute: false,
      acked: false,
      createdAt: nowIso,
    };

    const existingIdx = readyItems.findIndex((x) => x.handoffId === handoffId);
    if (existingIdx >= 0) readyItems[existingIdx] = payload;
    else readyItems.push(payload);
    saveReady();

    emitEvent("task.handoff_ready", payload);
    const pushDecision = classifyPushCandidate({ event: "task.handoff_ready", payload });

    return {
      ok: true,
      event: "task.handoff_ready",
      handoffId,
      payload,
      pushDecision,
    };
  }

  function listReady(query = {}) {
    const includeAcked = query.includeAcked === true || query.includeAcked === "true" || query.includeAcked === "1";
    const filterWs = normKey(query.workspaceDir);
    const filterTopicId = clean(query.topicId, 100);
    const filterSpaceId = clean(query.spaceId, 100);
    const filterRoomId = clean(query.roomId, 100);
    const filterSourceKind = clean(query.sourceKind, 40).toLowerCase();
    const items = readyItems
      .filter((item) => {
        if (!includeAcked && item.acked === true) return false;
        if (!includeAcked && isItemSuperseded && isItemSuperseded(item)) return false;
        if (filterWs && (!item.workspaceDir || normKey(item.workspaceDir) !== filterWs)) return false;
        if (filterTopicId && item.topicId !== filterTopicId) return false;
        if (filterSpaceId && item.spaceId !== filterSpaceId) return false;
        if (filterRoomId && item.roomId !== filterRoomId) return false;
        if (filterSourceKind && String(item.sourceKind || "").toLowerCase() !== filterSourceKind) return false;
        return true;
      })
      .slice()
      .reverse();
    return {
      ok: true,
      count: items.length,
      items,
    };
  }

  function ackReady(body = {}) {
    const handoffId = clean(body.handoffId || body.id, 100).replace(/^hf:/, "");
    const filterTopicId = clean(body.topicId, 100);
    const filterSpaceId = clean(body.spaceId, 100);
    const filterRoomId = clean(body.roomId, 100);
    const nowIso = new Date(nowFn()).toISOString();
    const buildAckEventPayload = (item) => ({
      handoffId: item.handoffId,
      workspaceDir: item.workspaceDir || "",
      ...(item.topicId ? { topicId: item.topicId } : {}),
      ...(item.spaceId ? { spaceId: item.spaceId } : {}),
      ...(item.roomId ? { roomId: item.roomId } : {}),
      ...(item.originHostId ? { originHostId: item.originHostId } : {}),
      ...(item.originSessionId ? { originSessionId: item.originSessionId } : {}),
      ...(item.sourceKind ? { sourceKind: item.sourceKind } : {}),
      at: nowIso,
    });
    if (!handoffId && body.all === true) {
      let count = 0;
      for (const item of readyItems) {
        if (!item.acked) {
          item.acked = true;
          item.ackedAt = nowIso;
          count += 1;
          emitEvent("task.handoff_acked", buildAckEventPayload(item));
        }
      }
      if (count > 0) saveReady();
      return { ok: true, ackedCount: count };
    }
    if (!handoffId && (filterTopicId || filterSpaceId || filterRoomId)) {
      let count = 0;
      for (const item of readyItems) {
        if (item.acked) continue;
        if (filterTopicId && item.topicId !== filterTopicId) continue;
        if (filterSpaceId && item.spaceId !== filterSpaceId) continue;
        if (filterRoomId && item.roomId !== filterRoomId) continue;
        item.acked = true;
        item.ackedAt = nowIso;
        count += 1;
        emitEvent("task.handoff_acked", buildAckEventPayload(item));
      }
      if (count > 0) saveReady();
      return { ok: true, ackedCount: count };
    }
    if (!handoffId) {
      return { ok: false, status: 400, error: "请提供 handoffId" };
    }
    const target = readyItems.find((x) => x.handoffId === handoffId);
    if (!target) {
      return { ok: false, status: 404, error: `未找到交接项：${handoffId}` };
    }
    target.acked = true;
    target.ackedAt = nowIso;
    saveReady();
    emitEvent("task.handoff_acked", buildAckEventPayload(target));
    return { ok: true, handoffId: target.handoffId, item: target };
  }

  const reg = (path, method, fn) => webServer.register({
    kind: "exact",
    path,
    auth: "anonymous",
    handler: async (req, res) => {
      const gate = checkAccess(req);
      if (!gate.ok) { sendJson(res, gate.status || 403, { ok: false, error: gate.error }); return; }
      if ((req.method || "GET").toUpperCase() !== method) {
        res.setHeader?.("allow", method);
        sendJson(res, 405, { ok: false, error: `仅支持 ${method}` });
        return;
      }
      await fn(req, res);
    },
  });

  const disposers = [
    reg("/api/exoskeleton/handoff/pack", "GET", async (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      const r = await buildPack({
        workspaceDir: sp.get("workspaceDir") || "",
        projectName: sp.get("projectName") || "",
        focus: sp.get("focus") || "",
        maxDiffLines: sp.get("maxDiffLines") || "",
        maxCopyChars: sp.get("maxCopyChars") || "",
      });
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/handoff/emit-ready", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const r = emitReady(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
    reg("/api/exoskeleton/handoff/ready", "GET", (req, res) => {
      const sp = new URL(req.url || "/", "http://127.0.0.1").searchParams;
      sendJson(res, 200, listReady({
        workspaceDir: sp.get("workspaceDir") || "",
        topicId: sp.get("topicId") || "",
        spaceId: sp.get("spaceId") || "",
        roomId: sp.get("roomId") || "",
        sourceKind: sp.get("sourceKind") || "",
        includeAcked: sp.get("includeAcked") || "",
      }));
    }),
    reg("/api/exoskeleton/handoff/ack-ready", "POST", async (req, res) => {
      let body;
      try { body = await readJsonBody(req); } catch (err) {
        sendJson(res, 400, { ok: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      const r = ackReady(body);
      sendJson(res, r.ok ? 200 : (r.status || 400), r);
    }),
  ];

  return {
    buildPack,
    buildHandoffPack: buildPack,
    emitReady,
    listReady,
    ackReady,
    classifyPushCandidate,
    dispose() {
      while (disposers.length) {
        try { disposers.pop()?.(); } catch { /* ignore */ }
      }
    },
  };
}
