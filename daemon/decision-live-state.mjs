/**
 * Real-Time Decision State & Auto-Dismiss on Direct Session Reply
 * (`daemon/decision-live-state.mjs`).
 *
 * Blocking confirmation cards (`blocking_decision`) represent live waiting state,
 * not a static checklist. Whenever the user replies directly in the originating
 * session — via Exoskeleton/mobile `sessions/send` OR directly inside native
 * Antigravity / Codex / DSH UI — any earlier pending blocking card for that
 * session is immediately superseded and dismissed.
 *
 * Pure Node ESM, zero external dependencies.
 */
import { basename, resolve } from "node:path";
import { normalizeWorkspaceKey } from "../core/shared-text-ws.mjs";

const DEFAULT_REPLY_SAFETY_MARGIN_MS = 500;
const DEFAULT_HISTORY_TIME_MARGIN_MS = 1000;
const DEFAULT_SESSION_ACTIVITY_MARGIN_MS = 1500;
const DEFAULT_HISTORY_CACHE_TTL_MS = 30_000;
const DEFAULT_NO_TS_HISTORY_CACHE_TTL_MS = 2_500;
const MAX_SUPERSEDED_CARDS = 500;
const MAX_SUPERSEDED_SESSIONS = 300;
const MAX_BASELINES = 300;
const MAX_CARD_META = 400;
const MAX_HISTORY_CACHE = 200;

const SYSTEM_FROM_HOSTS = new Set([
  "exoskeleton-workflow",
  "workflow-loop",
  "project-room",
  "team-swarm",
  "thought",
  "borrow",
  "auto",
  "system",
  "daemon",
  "review-dispatch",
  "war-room",
  "adaptive-swarm",
  "antigravity",
  "codex",
  "dsh",
  "api-observer",
  "claude",
  "cursor",
  "mcp-http",
]);

const HUMAN_FROM_HOST_RE = /^(?:human|shellmind|mobile|desktop|user|owner)(?:[:_-]|$)/i;
const SEGMENT_HEADER_RE = /^【分段\s+(\d+)\/(\d+)】\n/;
const SYSTEM_INJECTED_USER_TEXT_RE = /^(?:【工作流|【外骨骼系统|\[EXOSKELETON_SYSTEM\])/;
const WORKFLOW_MATCH_STOP_WORDS = new Set([
  "app", "src", "dev", "web", "lab", "loop", "engine", "project",
  "workspace", "workbench", "workflow", "curation", "delivery", "dsh", "v2", "general",
]);

const cleanStr = (v, max = 260) => {
  const s = typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? s.slice(0, max) : s;
};

export function normalizeHostId(hostId) {
  return cleanStr(hostId, 64).toLowerCase();
}

export function normalizeSessionId(sessionId) {
  return cleanStr(sessionId, 140);
}

export function normalizeWorkspaceDirKey(workspaceDir) {
  const raw = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
  if (!raw) return "";
  try {
    return normalizeWorkspaceKey(resolve(raw));
  } catch {
    return normalizeWorkspaceKey(raw);
  }
}

export function buildSessionKey(hostId, sessionId) {
  const h = normalizeHostId(hostId);
  const s = normalizeSessionId(sessionId);
  if (!s) return "";
  return h ? `${h}:${s}` : `sid:${s}`;
}

export function parseTimestampMs(val) {
  if (typeof val === "number" && Number.isFinite(val) && val > 0) {
    // Handle Unix seconds vs milliseconds
    if (val < 1e12 && val > 1e9) return Math.round(val * 1000);
    if (val < 8.64e15) return Math.round(val);
    return 0;
  }
  if (typeof val === "string") {
    const trimmed = val.trim();
    if (!trimmed) return 0;
    if (/^\d{10,16}$/.test(trimmed)) {
      return parseTimestampMs(Number(trimmed));
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return 0;
}

/**
 * Determine whether a `sessions/send` / `session.message_sent` origin represents a direct
 * human user reply (as opposed to internal agent-to-agent relay or workflow wakeup notifications).
 */
export function isHumanSessionReplySource(fromHost, payload = null) {
  if (payload && typeof payload === "object") {
    if (payload.humanOrigin === true) return true;
    if (payload.mobileTurn) return true;
  }
  const raw = cleanStr(fromHost, 80).toLowerCase();
  if (!raw) return false;
  if (SYSTEM_FROM_HOSTS.has(raw)) return false;
  return HUMAN_FROM_HOST_RE.test(raw);
}

/**
 * Collect all canonical ID aliases for a blocking card so resolution events and
 * deduplication match both prefixed (`q:Q-1`, `rc:C-1`, `mp:P-1`) and bare forms.
 */
export function collectCardAliases(cardOrId) {
  const out = [];
  const push = (v) => {
    const s = cleanStr(v, 140);
    if (s && !out.includes(s)) out.push(s);
  };
  if (typeof cardOrId === "string") {
    const s = cleanStr(cardOrId, 140);
    if (!s) return [];
    push(s);
    if (s.startsWith("q:") || s.startsWith("rc:") || s.startsWith("mp:")) {
      push(s.slice(s.indexOf(":") + 1));
    }
    return out;
  }
  if (!cardOrId || typeof cardOrId !== "object") return [];
  const id = cleanStr(cardOrId.id || cardOrId.cardId, 140);
  const qid = cleanStr(cardOrId.questionId || cardOrId.approvalId, 120);
  const cid = cleanStr(cardOrId.compareId || cardOrId.reviewId, 120);
  const pid = cleanStr(cardOrId.proposalId, 120);
  if (id) {
    push(id);
    if (id.startsWith("q:") || id.startsWith("rc:") || id.startsWith("mp:")) {
      push(id.slice(id.indexOf(":") + 1));
    }
  }
  if (qid) {
    push(`q:${qid}`);
    push(qid);
  }
  if (cid) {
    push(`rc:${cid}`);
    push(cid);
  }
  if (pid) {
    push(`mp:${pid}`);
    push(pid);
  }
  return out;
}

/**
 * Extract normalized ownership, workspace, identifiers, and baseline timestamp
 * from any blocking decision card or pending question payload.
 */
export function extractCardTargetContext(card) {
  if (!card || typeof card !== "object") return null;
  const questionId = cleanStr(
    card.questionId
      || card.approvalId
      || (typeof card.id === "string" && card.id.startsWith("q:") ? card.id.slice(2) : ""),
    120,
  );
  const compareId = cleanStr(
    card.compareId
      || card.reviewId
      || (typeof card.id === "string" && card.id.startsWith("rc:") ? card.id.slice(3) : ""),
    120,
  );
  const proposalId = cleanStr(
    card.proposalId
      || (typeof card.id === "string" && card.id.startsWith("mp:") ? card.id.slice(3) : ""),
    120,
  );
  const explicitId = cleanStr(card.id || card.cardId, 140);
  const cardId = explicitId
    || (questionId ? `q:${questionId}` : (compareId ? `rc:${compareId}` : (proposalId ? `mp:${proposalId}` : "")));
  if (!cardId) return null;

  const hasBlockingHint = Boolean(questionId || compareId || proposalId || card.blockingCompute === true);
  const category = cleanStr(card.category, 48).toLowerCase()
    || (card.handoffId && !hasBlockingHint ? "batch_handoff_ready" : "blocking_decision");
  const subkind = cleanStr(card.subkind, 48).toLowerCase()
    || (questionId ? "question" : (compareId ? "review_conflict" : (proposalId ? "memory_proposal" : "")));
  const workspaceDir = typeof card.workspaceDir === "string" ? card.workspaceDir.trim() : "";
  const workspaceKey = normalizeWorkspaceDirKey(workspaceDir);

  const ownerSessionObj = card.ownerSession && typeof card.ownerSession === "object" ? card.ownerSession : null;
  const ownerHostId = normalizeHostId(
    card.ownerHostId
      || card.originHostId
      || ownerSessionObj?.hostId
      || card.hostId
      || "",
  );
  const ownerSessionId = normalizeSessionId(
    card.ownerSessionId
      || card.originSessionId
      || ownerSessionObj?.sessionId
      || card.sessionId
      || "",
  );

  const sinceMs = parseTimestampMs(card.sinceMs)
    || parseTimestampMs(card.createdAt)
    || parseTimestampMs(card.openedAt)
    || parseTimestampMs(card.recordedAt)
    || parseTimestampMs(card.at)
    || 0;

  return {
    cardId,
    questionId,
    compareId,
    proposalId,
    category,
    subkind,
    workspaceDir,
    workspaceKey,
    ownerHostId,
    ownerSessionId,
    runId: cleanStr(card.runId, 100),
    workflowId: cleanStr(card.workflowId, 100),
    title: cleanStr(card.title || card.topic, 120),
    questionText: cleanStr(card.question || (Array.isArray(card.summaryLines) ? card.summaryLines[0] : ""), 240),
    sinceMs,
    aliases: collectCardAliases({ id: cardId, questionId, compareId, proposalId }),
  };
}

/**
 * Flatten and normalize session listings coming from either an array or
 * `sessionRelay.listAllSessions()` (`{ hosts: [...], sessions: [...] }`).
 */
export function normalizeSessionsList(rawSessions) {
  const byKey = new Map();
  const push = (s, fallbackHost = "") => {
    if (!s || typeof s !== "object") return;
    const hostId = normalizeHostId(s.hostId || fallbackHost);
    const sessionId = normalizeSessionId(s.sessionId || s.id);
    if (!sessionId) return;
    const key = buildSessionKey(hostId, sessionId);
    const updatedAtMs = Math.max(
      parseTimestampMs(s.updatedAtMs),
      parseTimestampMs(s.lastActivityMs),
      parseTimestampMs(s.lastActiveMs),
      parseTimestampMs(s.phaseSince),
      parseTimestampMs(s.updatedAt),
      parseTimestampMs(s.updateTime),
      parseTimestampMs(s.lastActiveAt),
      parseTimestampMs(s.at),
    );
    const lastUserMessageAtMs = Math.max(
      parseTimestampMs(s.lastUserMessageAtMs),
      parseTimestampMs(s.lastUserTurnAtMs),
      parseTimestampMs(s.lastUserMessageAt),
      parseTimestampMs(s.lastUserTurnAt),
    );
    const rawRunState = cleanStr(s.runState, 40).toUpperCase();
    const rawStatus = cleanStr(s.status, 40).toLowerCase();
    const running = rawRunState === "RUN_STATE_RUNNING"
      || rawRunState === "RUNNING"
      || s.running === true
      || rawStatus === "running"
      || rawStatus === "active";
    const archived = s.archived === true || rawStatus === "archived";
    const workspaceDir = typeof (s.workspaceDir || s.cwd) === "string"
      ? String(s.workspaceDir || s.cwd).trim()
      : "";
    const entry = {
      key,
      hostId,
      sessionId,
      title: cleanStr(s.title || s.name || "", 200),
      workspaceDir,
      workspaceKey: normalizeWorkspaceDirKey(workspaceDir),
      updatedAtMs,
      lastUserMessageAtMs,
      userTurnCount: Number.isFinite(Number(s.userTurnCount)) ? Math.max(0, Math.floor(Number(s.userTurnCount))) : null,
      turnStartedBy: cleanStr(s.turnStartedBy, 32).toLowerCase(),
      running,
      archived,
      runState: rawRunState || (running ? "RUN_STATE_RUNNING" : "RUN_STATE_IDLE"),
      lastMessagePreview: cleanStr(s.lastMessagePreview || s.lastMessage || s.preview || "", 140),
    };
    const prev = byKey.get(key);
    if (!prev || entry.updatedAtMs >= prev.updatedAtMs) {
      byKey.set(key, entry);
    }
  };

  if (Array.isArray(rawSessions)) {
    for (const s of rawSessions) push(s, s?.hostId);
  } else if (rawSessions && typeof rawSessions === "object") {
    if (Array.isArray(rawSessions.hosts)) {
      for (const h of rawSessions.hosts) {
        if (!h || !Array.isArray(h.sessions)) continue;
        for (const s of h.sessions) push(s, h.hostId);
      }
    }
    if (Array.isArray(rawSessions.sessions)) {
      for (const s of rawSessions.sessions) push(s, s?.hostId);
    }
  }
  return [...byKey.values()];
}

/**
 * Match candidate live sessions for a blocking decision card:
 *  - When `ownerSessionId` is known: strict exact match (never cross-matches sibling sessions).
 *  - When `ownerSessionId` is absent: matches non-archived session(s) bound to `card.workspaceDir`,
 *    ordered by most recent activity (bounded to top 3 to keep live checks lightweight).
 */
export function matchSessionsForCard(cardCtx, normalizedSessions) {
  if (!cardCtx || !Array.isArray(normalizedSessions) || normalizedSessions.length === 0) {
    return [];
  }
  if (cardCtx.ownerSessionId) {
    const exact = normalizedSessions.filter((s) => {
      if (s.sessionId !== cardCtx.ownerSessionId) return false;
      if (cardCtx.ownerHostId && s.hostId && s.hostId !== cardCtx.ownerHostId) return false;
      return true;
    });
    return exact.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }
  if (!cardCtx.workspaceKey) return [];

  const wsMatches = normalizedSessions
    .filter((s) => !s.archived && s.workspaceKey && s.workspaceKey === cardCtx.workspaceKey)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs);

  if (wsMatches.length <= 1) return wsMatches;
  return wsMatches.slice(0, 3);
}

function extractWorkflowMatchTokens(run) {
  const sources = [
    run?.workspaceDir ? basename(String(run.workspaceDir)) : "",
    typeof run?.domain === "string" ? run.domain : "",
    typeof run?.workflowId === "string" ? run.workflowId : "",
  ];
  const out = [];
  const seen = new Set();
  for (const raw of sources) {
    const parts = String(raw || "").toLowerCase().split(/[^a-z0-9]+/);
    for (const tok of parts) {
      if (tok.length < 3 || WORKFLOW_MATCH_STOP_WORDS.has(tok) || seen.has(tok)) continue;
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

function scoreSessionTitleAgainstTokens(title, tokens) {
  if (!title || !Array.isArray(tokens) || tokens.length === 0) return 0;
  const lowerTitle = title.toLowerCase();
  const titleWords = new Set(lowerTitle.split(/[^a-z0-9]+/).filter(Boolean));
  let score = 0;
  for (const tok of tokens) {
    if (titleWords.has(tok)) score += 3;
    else if (lowerTitle.includes(tok)) score += 1;
  }
  return score;
}

/**
 * Extract normalized ownership, gate timing, and identity metadata from a workflow run.
 */
export function extractWorkflowGateContext(run) {
  if (!run || typeof run !== "object") return null;
  const runId = cleanStr(run.runId, 100);
  if (!runId) return null;
  const gate = run.pendingGate && typeof run.pendingGate === "object" ? run.pendingGate : null;
  const gateRequestedAtMs = parseTimestampMs(gate?.openedAt)
    || parseTimestampMs(gate?.requestedAt)
    || parseTimestampMs(gate?.askedAt)
    || parseTimestampMs(run.updatedAt)
    || 0;
  const gateRound = gate?.round ?? run.currentRound ?? 0;
  const questionId = cleanStr(gate?.questionId, 120);
  const ownerSessionObj = run.ownerSession && typeof run.ownerSession === "object" ? run.ownerSession : null;
  const ownerHostId = normalizeHostId(ownerSessionObj?.hostId || run.ownerHostId || "");
  const ownerSessionId = normalizeSessionId(ownerSessionObj?.sessionId || run.ownerSessionId || "");
  const workspaceDir = typeof (gate?.workspaceDir || run.workspaceDir) === "string"
    ? String(gate?.workspaceDir || run.workspaceDir).trim()
    : "";
  const workspaceKey = normalizeWorkspaceDirKey(workspaceDir);
  const wfCardId = `wf:${runId}:r${gateRound}:${gateRequestedAtMs || 0}`;

  return {
    cardId: wfCardId,
    wfCardId,
    runId,
    workflowId: cleanStr(run.workflowId, 100),
    title: cleanStr(run.title, 140),
    domain: cleanStr(run.domain, 64),
    questionId,
    gateRound,
    gateRequestedAtMs,
    sinceMs: gateRequestedAtMs,
    questionText: cleanStr(gate?.question || "", 240),
    gateSummary: cleanStr(gate?.summary || "", 240),
    workspaceDir,
    workspaceKey,
    ownerHostId,
    ownerSessionId,
    category: "blocking_decision",
    aliases: questionId ? collectCardAliases({ id: `q:${questionId}`, questionId }) : [],
  };
}

/**
 * Conservatively match live sessions bound to a waiting_human workflow run:
 *  1. Exact `run.ownerSession` (`hostId` + `sessionId`) when present (strict isolation).
 *  2. Exact `run.workspaceDir` match on non-archived sessions (narrowed by title tokens if multiple).
 *  3. Conservative unique title-token match ONLY against sessions with empty `workspaceDir`
 *     (e.g., standalone Antigravity sessions whose title uniquely identifies the project),
 *     never matching sessions bound to unrelated workspaces.
 */
export function matchSessionsForWorkflowRun(run, normalizedSessions) {
  const ctx = run && run.wfCardId ? run : extractWorkflowGateContext(run);
  if (!ctx || !Array.isArray(normalizedSessions) || normalizedSessions.length === 0) return [];

  if (ctx.ownerSessionId) {
    return normalizedSessions
      .filter((s) => {
        if (s.sessionId !== ctx.ownerSessionId) return false;
        if (ctx.ownerHostId && s.hostId && s.hostId !== ctx.ownerHostId) return false;
        return true;
      })
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }

  const tokens = extractWorkflowMatchTokens(ctx);
  if (ctx.workspaceKey) {
    const wsMatches = normalizedSessions
      .filter((s) => !s.archived && s.workspaceKey && s.workspaceKey === ctx.workspaceKey)
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    if (wsMatches.length === 1) return wsMatches;
    if (wsMatches.length > 1) {
      if (tokens.length > 0) {
        const titled = wsMatches.filter((s) => scoreSessionTitleAgainstTokens(s.title, tokens) >= 3);
        if (titled.length > 0) return titled.slice(0, 3);
      }
      return wsMatches.slice(0, 3);
    }
  }

  if (tokens.length === 0) return [];
  let best = null;
  let tied = false;
  for (const s of normalizedSessions) {
    if (s.archived || s.workspaceKey || !s.title) continue;
    const score = scoreSessionTitleAgainstTokens(s.title, tokens);
    if (score < 3) continue;
    if (!best || score > best.score) {
      best = { score, session: s };
      tied = false;
    } else if (score === best.score) {
      tied = true;
    }
  }
  return best && !tied ? [best.session] : [];
}

function isNonHumanSystemMessage(msg) {
  if (!msg || typeof msg !== "object") return true;
  if (msg.system === true || msg.isSystem === true || msg.synthetic === true) return true;
  const role = cleanStr(msg.role, 32).toLowerCase();
  if (role !== "user") return true;
  if (msg.relayMeta && typeof msg.relayMeta === "object" && msg.relayMeta.isInternalRelay === true) {
    if (!isHumanSessionReplySource(msg.relayMeta.fromHost)) return true;
  }
  const rawText = typeof msg.text === "string" ? msg.text.trim() : "";
  if (rawText && SYSTEM_INJECTED_USER_TEXT_RE.test(rawText)) return true;
  return false;
}

function extractMessageTimestampMs(msg) {
  if (!msg || typeof msg !== "object") return 0;
  return parseTimestampMs(msg.timestamp)
    || parseTimestampMs(msg.at)
    || parseTimestampMs(msg.createdAt)
    || parseTimestampMs(msg.time)
    || parseTimestampMs(msg.ts)
    || 0;
}

function buildMessageFingerprint(logical) {
  const normText = cleanStr(logical.text, 240);
  const attPart = Array.isArray(logical.attachments) && logical.attachments.length > 0
    ? logical.attachments.map((a) => cleanStr(a?.name || a?.kind || "", 60)).filter(Boolean).join(",")
    : "";
  const idPart = cleanStr(logical.id || logical.deliveryId || "", 80);
  const base = normText || (attPart ? `[att:${attPart}]` : "");
  if (!base && !idPart) return "";
  return `${idPart ? `${idPart}|` : ""}${base}${attPart && normText ? `|att:${attPart}` : ""}`;
}

function isAssistantGateAnchorMessage(msg, cardCtx) {
  if (!msg || typeof msg !== "object" || !cardCtx) return false;
  const role = cleanStr(msg.role, 32).toLowerCase();
  if (role !== "assistant" && role !== "model") return false;
  const sinceMs = cardCtx.sinceMs || 0;
  const ts = extractMessageTimestampMs(msg);
  if (sinceMs > 0 && ts >= sinceMs - 2000) return true;
  const text = typeof msg.text === "string" ? msg.text : "";
  if (!text) return false;
  if (cardCtx.runId && text.includes(cardCtx.runId)) return true;
  if (cardCtx.questionId && text.includes(cardCtx.questionId)) return true;
  const gateSummary = cleanStr(cardCtx.gateSummary || "", 120);
  if (gateSummary.length >= 12 && text.includes(gateSummary.slice(0, 28))) return true;
  const qSnippet = cleanStr(cardCtx.questionText || "", 120);
  if (qSnippet.length >= 12 && text.includes(qSnippet.slice(0, 24))) return true;
  return false;
}

/**
 * Collapse segmented user turns and summarize user-role messages cleanly.
 * Assistant/tool commentary messages are ignored so agent turn wrap-up never triggers false dismissal.
 */
export function summarizeSessionMessages(messages, cardCtx = null) {
  const list = Array.isArray(messages) ? messages : [];
  const logicalUsers = [];
  let accum = null;
  let lastVisibleRole = "";
  let sawGateAnchor = false;

  const flush = () => {
    if (accum) {
      logicalUsers.push(accum);
      accum = null;
    }
  };

  for (const msg of list) {
    if (isNonHumanSystemMessage(msg)) {
      flush();
      const role = cleanStr(msg?.role, 32).toLowerCase();
      if (role === "assistant" || role === "model") {
        lastVisibleRole = "assistant";
        if (isAssistantGateAnchorMessage(msg, cardCtx)) sawGateAnchor = true;
      }
      continue;
    }
    const text = typeof msg.text === "string" ? msg.text : "";
    const hasAttachments = Array.isArray(msg.attachments) && msg.attachments.length > 0;
    if (!text.trim() && !hasAttachments) {
      flush();
      continue;
    }
    const ts = extractMessageTimestampMs(msg);
    const segMatch = SEGMENT_HEADER_RE.exec(text);
    if (segMatch) {
      const idx = Number(segMatch[1]);
      const total = Number(segMatch[2]);
      const piece = text.slice(segMatch[0].length);
      if (idx === 1 || !accum) {
        flush();
        accum = {
          id: cleanStr(msg.id, 80),
          deliveryId: cleanStr(msg.deliveryId, 80),
          text: piece,
          attachments: hasAttachments ? msg.attachments : undefined,
          timestampMs: ts,
          afterGateAnchor: sawGateAnchor,
        };
      } else {
        accum.text += piece;
        if (ts > accum.timestampMs) accum.timestampMs = ts;
      }
      lastVisibleRole = "user";
      if (idx >= total) flush();
    } else {
      flush();
      logicalUsers.push({
        id: cleanStr(msg.id, 80),
        deliveryId: cleanStr(msg.deliveryId, 80),
        text,
        attachments: hasAttachments ? msg.attachments : undefined,
        timestampMs: ts,
        afterGateAnchor: sawGateAnchor,
      });
      lastVisibleRole = "user";
    }
  }
  flush();

  const cardQuestionNorm = cardCtx?.questionText ? cleanStr(cardCtx.questionText, 240) : "";
  const cardSinceMs = cardCtx?.sinceMs || 0;
  const filteredUsers = logicalUsers.filter((u) => {
    // Do not miscount a message echoing the gate prompt itself around gate creation time
    if (
      cardQuestionNorm
      && cleanStr(u.text, 240) === cardQuestionNorm
      && (u.timestampMs === 0 || (cardSinceMs > 0 && u.timestampMs <= cardSinceMs + DEFAULT_HISTORY_TIME_MARGIN_MS))
    ) {
      return false;
    }
    return true;
  });

  const last = filteredUsers.length > 0 ? filteredUsers[filteredUsers.length - 1] : null;
  let maxUserMsgAtMs = 0;
  let userAfterGateAnchor = false;
  for (const u of filteredUsers) {
    if (u.timestampMs > maxUserMsgAtMs) maxUserMsgAtMs = u.timestampMs;
    if (u.afterGateAnchor) userAfterGateAnchor = true;
  }

  return {
    userMsgCount: filteredUsers.length,
    lastUserMsgFingerprint: last ? buildMessageFingerprint(last) : "",
    lastUserMsgText: last ? cleanStr(last.text, 240) : "",
    lastUserMsgId: last ? cleanStr(last.id || last.deliveryId, 80) : "",
    lastUserMsgAtMs: last ? last.timestampMs : 0,
    maxUserMsgAtMs,
    totalMsgCount: list.length,
    lastVisibleRole,
    userAfterGateAnchor,
  };
}

function trimMapLru(map, maxSize) {
  while (map.size > maxSize) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Create a live-decision state tracker instance.
 */
export function createDecisionLiveState(opts = {}) {
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const replySafetyMarginMs = Number.isFinite(Number(opts.replySafetyMarginMs))
    ? Math.max(0, Number(opts.replySafetyMarginMs))
    : DEFAULT_REPLY_SAFETY_MARGIN_MS;
  const historyTimeMarginMs = Number.isFinite(Number(opts.historyTimeMarginMs))
    ? Math.max(0, Number(opts.historyTimeMarginMs))
    : DEFAULT_HISTORY_TIME_MARGIN_MS;
  const sessionActivityMarginMs = Number.isFinite(Number(opts.sessionActivityMarginMs))
    ? Math.max(0, Number(opts.sessionActivityMarginMs))
    : DEFAULT_SESSION_ACTIVITY_MARGIN_MS;
  const historyCacheTtlMs = Number.isFinite(Number(opts.historyCacheTtlMs))
    ? Math.max(100, Number(opts.historyCacheTtlMs))
    : DEFAULT_HISTORY_CACHE_TTL_MS;
  const noTsHistoryCacheTtlMs = Number.isFinite(Number(opts.noTsHistoryCacheTtlMs))
    ? Math.max(100, Number(opts.noTsHistoryCacheTtlMs))
    : DEFAULT_NO_TS_HISTORY_CACHE_TTL_MS;

  // Session/workspace latest user reply timestamps
  // Keys: `${hostId}:${sessionId}`, `sid:${sessionId}`, `ws:${workspaceKey}`
  const supersededBySession = new Map();

  // Superseded card records indexed by all canonical aliases (`q:Q-1`, `Q-1`, etc.)
  const supersededCards = new Map();

  // Remembered ownership/creation metadata for pending cards (populated on question.opened / workflow gate)
  const cardMetaById = new Map();

  // Per-card baseline snapshots: cardId -> { sinceMs, observedAtMs, bySession: Map<sessionKey, Baseline> }
  const baselinesByCard = new Map();

  // Bounded session history summary cache: sessionKey -> { updatedAtMs, fetchedAtMs, summary }
  const historyCache = new Map();

  function rememberCardMeta(card) {
    const ctx = extractCardTargetContext(card);
    if (!ctx) return null;
    const prev = cardMetaById.get(ctx.cardId) || null;
    const merged = {
      cardId: ctx.cardId,
      questionId: ctx.questionId || prev?.questionId || "",
      compareId: ctx.compareId || prev?.compareId || "",
      proposalId: ctx.proposalId || prev?.proposalId || "",
      workspaceDir: ctx.workspaceDir || prev?.workspaceDir || "",
      workspaceKey: ctx.workspaceKey || prev?.workspaceKey || "",
      ownerHostId: ctx.ownerHostId || prev?.ownerHostId || "",
      ownerSessionId: ctx.ownerSessionId || prev?.ownerSessionId || "",
      runId: ctx.runId || prev?.runId || "",
      workflowId: ctx.workflowId || prev?.workflowId || "",
      title: ctx.title || prev?.title || "",
      questionText: ctx.questionText || prev?.questionText || "",
      sinceMs: ctx.sinceMs || prev?.sinceMs || nowFn(),
    };
    for (const alias of collectCardAliases(merged)) {
      cardMetaById.set(alias, merged);
    }
    trimMapLru(cardMetaById, MAX_CARD_META);
    return merged;
  }

  function enrichContextWithMeta(ctx, resolveCardOwner) {
    if (!ctx) return null;
    let meta = cardMetaById.get(ctx.cardId);
    if (!meta) {
      for (const alias of ctx.aliases) {
        if (cardMetaById.has(alias)) {
          meta = cardMetaById.get(alias);
          break;
        }
      }
    }
    let ownerHostId = ctx.ownerHostId || meta?.ownerHostId || "";
    let ownerSessionId = ctx.ownerSessionId || meta?.ownerSessionId || "";
    let workspaceDir = ctx.workspaceDir || meta?.workspaceDir || "";
    let workspaceKey = ctx.workspaceKey || meta?.workspaceKey || "";
    let runId = ctx.runId || meta?.runId || "";
    let workflowId = ctx.workflowId || meta?.workflowId || "";
    const sinceMs = ctx.sinceMs || meta?.sinceMs || 0;

    if (!ownerSessionId && typeof resolveCardOwner === "function") {
      try {
        const resolved = resolveCardOwner({
          ...ctx,
          workspaceDir,
          workspaceKey,
          runId,
          workflowId,
        });
        if (resolved && typeof resolved === "object") {
          if (resolved.ownerSessionId || resolved.sessionId) {
            ownerSessionId = normalizeSessionId(resolved.ownerSessionId || resolved.sessionId);
          }
          if (resolved.ownerHostId || resolved.hostId) {
            ownerHostId = normalizeHostId(resolved.ownerHostId || resolved.hostId);
          }
          if (!workspaceDir && resolved.workspaceDir) {
            workspaceDir = String(resolved.workspaceDir).trim();
            workspaceKey = normalizeWorkspaceDirKey(workspaceDir);
          }
          if (!runId && resolved.runId) runId = cleanStr(resolved.runId, 100);
          if (!workflowId && resolved.workflowId) workflowId = cleanStr(resolved.workflowId, 100);
        }
      } catch { /* best-effort owner lookup */ }
    }

    return {
      ...ctx,
      ownerHostId,
      ownerSessionId,
      workspaceDir,
      workspaceKey,
      runId,
      workflowId,
      sinceMs,
    };
  }

  function markCardSuperseded(ctx, info = {}) {
    if (!ctx) return null;
    const atMs = parseTimestampMs(info.atMs) || nowFn();
    const record = {
      cardId: ctx.cardId,
      questionId: ctx.questionId || "",
      compareId: ctx.compareId || "",
      proposalId: ctx.proposalId || "",
      hostId: normalizeHostId(info.hostId || ctx.ownerHostId),
      sessionId: normalizeSessionId(info.sessionId || ctx.ownerSessionId),
      workspaceDir: typeof (info.workspaceDir || ctx.workspaceDir) === "string"
        ? String(info.workspaceDir || ctx.workspaceDir).trim()
        : "",
      reason: cleanStr(info.reason || "user_replied_in_session", 64),
      source: cleanStr(info.source || "", 64),
      atMs,
      at: new Date(atMs).toISOString(),
    };
    for (const alias of ctx.aliases) {
      supersededCards.set(alias, record);
    }
    trimMapLru(supersededCards, MAX_SUPERSEDED_CARDS);
    baselinesByCard.delete(ctx.cardId);
    return record;
  }

  function findSessionReplyRecord(ctx) {
    if (!ctx) return null;
    // Strict session isolation: when a card explicitly belongs to a session,
    // only replies to THAT session can supersede it (never sibling sessions in the same workspace).
    if (ctx.ownerSessionId) {
      const exactKey = ctx.ownerHostId ? `${ctx.ownerHostId}:${ctx.ownerSessionId}` : "";
      if (exactKey && supersededBySession.has(exactKey)) {
        return supersededBySession.get(exactKey);
      }
      const sidKey = `sid:${ctx.ownerSessionId}`;
      if (supersededBySession.has(sidKey)) {
        const hit = supersededBySession.get(sidKey);
        if (!ctx.ownerHostId || !hit.hostId || hit.hostId === ctx.ownerHostId) {
          return hit;
        }
      }
      return null;
    }
    if (ctx.workspaceKey) {
      const wsKey = `ws:${ctx.workspaceKey}`;
      if (supersededBySession.has(wsKey)) {
        return supersededBySession.get(wsKey);
      }
    }
    return null;
  }

  function isCardSuperseded(cardOrId, optsCheck = {}) {
    const aliases = collectCardAliases(cardOrId);
    for (const alias of aliases) {
      if (supersededCards.has(alias)) return true;
    }
    if (cardOrId && typeof cardOrId === "object") {
      const rawCtx = extractCardTargetContext(cardOrId);
      const ctx = enrichContextWithMeta(rawCtx, optsCheck.resolveCardOwner);
      if (!ctx || (ctx.category && ctx.category !== "blocking_decision")) return false;
      const replyRec = findSessionReplyRecord(ctx);
      if (replyRec && (ctx.sinceMs === 0 || replyRec.lastUserReplyAtMs >= ctx.sinceMs + replySafetyMarginMs)) {
        return true;
      }
    }
    return false;
  }

  function doesCardMatchReply(ctx, { hostId, sessionId, workspaceKey, atMs }) {
    if (!ctx) return false;
    if (ctx.category && ctx.category !== "blocking_decision") return false;
    // Safety margin so the event that opened the gate does not self-invalidate
    if (ctx.sinceMs > 0 && atMs < ctx.sinceMs + replySafetyMarginMs) {
      return false;
    }
    if (ctx.ownerSessionId) {
      if (!sessionId || ctx.ownerSessionId !== sessionId) return false;
      if (ctx.ownerHostId && hostId && ctx.ownerHostId !== hostId) return false;
      return true;
    }
    if (ctx.workspaceKey && workspaceKey && ctx.workspaceKey === workspaceKey) {
      return true;
    }
    return false;
  }

  /**
   * Record that the user directly sent a reply in a session (e.g., via `sessions/send`
   * or mobile chat). Immediately computes matching pending blocking cards that are now
   * superseded and returns their IDs for immediate SSE broadcast.
   */
  function recordUserSessionReply({
    hostId = "",
    sessionId = "",
    workspaceDir = "",
    atMs = nowFn(),
    source = "session_send",
    pendingCards = [],
    resolveCardOwner = null,
  } = {}) {
    const normHost = normalizeHostId(hostId);
    const normSid = normalizeSessionId(sessionId);
    const cleanWs = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
    const wsKey = normalizeWorkspaceDirKey(cleanWs);
    const tsMs = parseTimestampMs(atMs) || nowFn();

    const recordEntry = (key) => {
      if (!key) return;
      const prev = supersededBySession.get(key);
      if (prev && prev.lastUserReplyAtMs > tsMs) return;
      supersededBySession.set(key, {
        lastUserReplyAtMs: tsMs,
        hostId: normHost,
        sessionId: normSid,
        workspaceDir: cleanWs,
        workspaceKey: wsKey,
        source: cleanStr(source, 64) || "session_send",
      });
    };

    if (normHost && normSid) recordEntry(`${normHost}:${normSid}`);
    if (normSid) recordEntry(`sid:${normSid}`);
    if (wsKey) recordEntry(`ws:${wsKey}`);
    trimMapLru(supersededBySession, MAX_SUPERSEDED_SESSIONS);

    // Invalidate history cache for this session so any subsequent live check reads fresh data
    if (normSid) {
      if (normHost) historyCache.delete(`${normHost}:${normSid}`);
      historyCache.delete(`sid:${normSid}`);
    }

    const ids = [];
    const cardIds = [];
    const questionIds = [];
    const compareIds = [];
    const proposalIds = [];
    const pushUnique = (arr, v) => {
      if (v && !arr.includes(v)) arr.push(v);
    };

    const candidateList = Array.isArray(pendingCards) ? pendingCards : [];
    for (const rawCard of candidateList) {
      const baseCtx = extractCardTargetContext(rawCard);
      const ctx = enrichContextWithMeta(baseCtx, resolveCardOwner);
      if (!ctx) continue;
      if (supersededCards.has(ctx.cardId)) continue;
      if (!doesCardMatchReply(ctx, { hostId: normHost, sessionId: normSid, workspaceKey: wsKey, atMs: tsMs })) {
        continue;
      }
      markCardSuperseded(ctx, {
        hostId: normHost || ctx.ownerHostId,
        sessionId: normSid || ctx.ownerSessionId,
        workspaceDir: cleanWs || ctx.workspaceDir,
        reason: "user_replied_in_session",
        source,
        atMs: tsMs,
      });
      pushUnique(cardIds, ctx.cardId);
      if (ctx.questionId) pushUnique(questionIds, ctx.questionId);
      if (ctx.compareId) pushUnique(compareIds, ctx.compareId);
      if (ctx.proposalId) pushUnique(proposalIds, ctx.proposalId);
      for (const alias of ctx.aliases) pushUnique(ids, alias);
    }

    return {
      superseded: cardIds.length > 0,
      ids,
      cardIds,
      questionIds,
      compareIds,
      proposalIds,
      hostId: normHost,
      sessionId: normSid,
      workspaceDir: cleanWs,
      reason: "user_replied_in_session",
      source: cleanStr(source, 64) || "session_send",
      atMs: tsMs,
      at: new Date(tsMs).toISOString(),
    };
  }

  /**
   * Snapshot a blocking card's baseline session state (user message count & latest user
   * message fingerprint) when the card opens or is first observed. Enables 100% accurate
   * detection of subsequent user replies even when native hosts omit per-message timestamps.
   */
  function recordCardBaseline(cardId, baseline = {}) {
    const cleanId = cleanStr(cardId, 140);
    if (!cleanId || !baseline || typeof baseline !== "object") return null;

    let bucket = baselinesByCard.get(cleanId);
    if (!bucket) {
      bucket = {
        cardId: cleanId,
        sinceMs: parseTimestampMs(baseline.sinceMs) || 0,
        observedAtMs: nowFn(),
        bySession: new Map(),
      };
      baselinesByCard.set(cleanId, bucket);
      trimMapLru(baselinesByCard, MAX_BASELINES);
    } else if (!bucket.sinceMs && baseline.sinceMs) {
      bucket.sinceMs = parseTimestampMs(baseline.sinceMs) || 0;
    }

    const skey = buildSessionKey(baseline.hostId, baseline.sessionId) || "*";
    const entry = {
      hostId: normalizeHostId(baseline.hostId),
      sessionId: normalizeSessionId(baseline.sessionId),
      userMsgCount: Number.isFinite(Number(baseline.userMsgCount))
        ? Math.max(0, Math.floor(Number(baseline.userMsgCount)))
        : 0,
      lastUserMsgFingerprint: cleanStr(baseline.lastUserMsgFingerprint || "", 360),
      lastUserMsgText: cleanStr(baseline.lastUserMsgText || "", 240),
      lastUserMsgId: cleanStr(baseline.lastUserMsgId || "", 80),
      lastUserMsgAtMs: parseTimestampMs(baseline.lastUserMsgAtMs) || 0,
      sessionUpdatedAtMs: parseTimestampMs(baseline.sessionUpdatedAtMs) || 0,
      userTurnCount: Number.isFinite(Number(baseline.userTurnCount))
        ? Math.max(0, Math.floor(Number(baseline.userTurnCount)))
        : null,
      wasRunning: baseline.wasRunning === true,
      sawIdleAfterCard: baseline.sawIdleAfterCard === true || baseline.wasRunning === false,
      lastIdleAtMs: parseTimestampMs(baseline.lastIdleAtMs) || (baseline.wasRunning === false ? nowFn() : 0),
      lastMessagePreview: cleanStr(baseline.lastMessagePreview || "", 140),
      sinceMs: parseTimestampMs(baseline.sinceMs) || bucket.sinceMs || 0,
      capturedAtMs: nowFn(),
    };
    bucket.bySession.set(skey, entry);
    return entry;
  }

  function getCardBaseline(cardId, sessionKey = "") {
    const bucket = baselinesByCard.get(cardId);
    if (!bucket) return null;
    if (sessionKey && bucket.bySession.has(sessionKey)) {
      return bucket.bySession.get(sessionKey);
    }
    if (bucket.bySession.has("*")) {
      return bucket.bySession.get("*");
    }
    return null;
  }

  function forgetCard(cardOrId) {
    const aliases = collectCardAliases(cardOrId);
    for (const alias of aliases) {
      baselinesByCard.delete(alias);
      cardMetaById.delete(alias);
    }
  }

  async function readSessionHistoryCached(session, readSessionHistory, cardCtx, nowMs) {
    if (typeof readSessionHistory !== "function") return null;
    const cacheKey = session.key;
    const cached = historyCache.get(cacheKey);
    if (cached) {
      const ttl = session.updatedAtMs > 0 ? historyCacheTtlMs : noTsHistoryCacheTtlMs;
      const sameUpdated = session.updatedAtMs > 0 && cached.updatedAtMs === session.updatedAtMs;
      const freshNoTs = session.updatedAtMs === 0 && (nowMs - cached.fetchedAtMs) < ttl;
      if ((sameUpdated && (nowMs - cached.fetchedAtMs) < ttl) || freshNoTs) {
        return cached.packet;
      }
    }

    let raw;
    try {
      raw = await readSessionHistory({
        hostId: session.hostId,
        sessionId: session.sessionId,
        workspaceDir: session.workspaceDir,
        limit: 24,
      });
    } catch {
      return null;
    }

    const ok = Boolean(raw && raw.ok !== false && Array.isArray(raw.messages));
    const packet = ok
      ? { ok: true, messages: raw.messages }
      : { ok: false, messages: [] };

    if (ok) {
      historyCache.set(cacheKey, {
        updatedAtMs: session.updatedAtMs,
        fetchedAtMs: nowMs,
        packet,
      });
      trimMapLru(historyCache, MAX_HISTORY_CACHE);
    }
    return packet;
  }

  function evaluateSessionAgainstCard({ ctx, session, baseline, summary, nowMs }) {
    const effectiveSinceMs = ctx.sinceMs || baseline?.sinceMs || 0;

    // 1. Direct session-level user-turn timestamp metadata (when provided by host)
    if (effectiveSinceMs > 0 && session.lastUserMessageAtMs > effectiveSinceMs + historyTimeMarginMs) {
      return { superseded: true, reason: "session_user_turn_timestamp" };
    }

    // 2. Concrete user-message evidence from session history
    if (summary) {
      // 2a. Explicit post-gate user message timestamp
      if (effectiveSinceMs > 0 && summary.maxUserMsgAtMs > effectiveSinceMs + historyTimeMarginMs) {
        const baselineTs = baseline?.lastUserMsgAtMs || 0;
        if (summary.maxUserMsgAtMs > baselineTs) {
          return { superseded: true, reason: "history_user_reply_timestamp" };
        }
      }

      // 2b. Baseline comparison (works with 100% precision even when native messages have NO timestamps)
      if (baseline) {
        const pastSafetyMargin = effectiveSinceMs === 0 || nowMs >= effectiveSinceMs + replySafetyMarginMs;
        if (pastSafetyMargin) {
          if (summary.userMsgCount > baseline.userMsgCount) {
            return { superseded: true, reason: "history_user_count_increased" };
          }
          if (
            summary.userMsgCount > 0
            && summary.lastUserMsgFingerprint
            && baseline.lastUserMsgFingerprint
            && summary.lastUserMsgFingerprint !== baseline.lastUserMsgFingerprint
          ) {
            const baselineIsPlainText = !baseline.lastUserMsgFingerprint.includes("|");
            const matchesPlainBaseline = baselineIsPlainText
              && summary.lastUserMsgText
              && summary.lastUserMsgText === baseline.lastUserMsgFingerprint
              && summary.userMsgCount <= baseline.userMsgCount
              && (!baseline.lastUserMsgId || baseline.lastUserMsgId === summary.lastUserMsgId);
            // Guard against spurious mismatch when only a message ID changed on an untouched session
            const sameText = summary.lastUserMsgText && baseline.lastUserMsgText
              && summary.lastUserMsgText === baseline.lastUserMsgText;
            const activityGrew = session.updatedAtMs === 0
              || !baseline.sessionUpdatedAtMs
              || session.updatedAtMs > baseline.sessionUpdatedAtMs;
            if (!matchesPlainBaseline && (!sameText || activityGrew)) {
              return { superseded: true, reason: "history_last_user_message_changed" };
            }
          }
        }
      }

      // History was readable and showed NO new user turn.
      // Even if the session is still running / updatedAt grew (agent finishing the same turn),
      // DO NOT falsely dismiss the blocking card.
      return { superseded: false, reason: "no_new_user_turn" };
    }

    // 3. Fallback when history reader is unavailable: require explicit evidence of a NEW user turn
    //    (NEVER dismiss while the agent is still finishing the exact same turn that opened the gate!)
    if (baseline) {
      if (
        baseline.userTurnCount != null
        && session.userTurnCount != null
        && session.userTurnCount > baseline.userTurnCount
        && (effectiveSinceMs === 0 || session.updatedAtMs === 0 || session.updatedAtMs > effectiveSinceMs + sessionActivityMarginMs)
      ) {
        return { superseded: true, reason: "session_user_turn_count_increased" };
      }

      if (
        baseline.sawIdleAfterCard === true
        && session.running === true
        && effectiveSinceMs > 0
        && session.updatedAtMs > Math.max(effectiveSinceMs, baseline.lastIdleAtMs || 0) + sessionActivityMarginMs
      ) {
        const previewChanged = Boolean(
          session.lastMessagePreview
          && baseline.lastMessagePreview
          && session.lastMessagePreview !== baseline.lastMessagePreview,
        );
        if (session.turnStartedBy === "user" || previewChanged) {
          return { superseded: true, reason: "session_idle_to_running_new_user_turn" };
        }
      }
    }

    return { superseded: false, reason: "awaiting_user" };
  }

  /**
   * Capture initial session baseline for a newly opened blocking card so subsequent
   * native UI replies are detected immediately even without per-message timestamps.
   */
  async function captureBaselineForCard(card, { sessions = [], readSessionHistory = null, resolveCardOwner = null } = {}) {
    const rawCtx = extractCardTargetContext(card);
    const ctx = enrichContextWithMeta(rawCtx, resolveCardOwner);
    if (!ctx || ctx.category !== "blocking_decision") return null;
    rememberCardMeta(ctx);

    const flatSessions = normalizeSessionsList(sessions);
    const matched = matchSessionsForCard(ctx, flatSessions);
    if (matched.length === 0) return null;

    const nowMs = nowFn();
    const captured = [];
    for (const session of matched) {
      if (getCardBaseline(ctx.cardId, session.key)) continue;
      const packet = await readSessionHistoryCached(session, readSessionHistory, ctx, nowMs);
      const summary = packet?.ok ? summarizeSessionMessages(packet.messages, ctx) : null;
      const b = recordCardBaseline(ctx.cardId, {
        hostId: session.hostId,
        sessionId: session.sessionId,
        sinceMs: ctx.sinceMs || nowMs,
        userMsgCount: summary?.userMsgCount ?? 0,
        lastUserMsgFingerprint: summary?.lastUserMsgFingerprint ?? "",
        lastUserMsgText: summary?.lastUserMsgText ?? "",
        lastUserMsgId: summary?.lastUserMsgId ?? "",
        lastUserMsgAtMs: summary?.maxUserMsgAtMs ?? session.lastUserMessageAtMs ?? 0,
        sessionUpdatedAtMs: session.updatedAtMs,
        userTurnCount: session.userTurnCount,
        wasRunning: session.running,
        sawIdleAfterCard: !session.running,
        lastIdleAtMs: !session.running ? nowMs : 0,
        lastMessagePreview: session.lastMessagePreview,
      });
      if (b) captured.push(b);
    }
    return captured;
  }

  /**
   * Evaluate live blocking cards against:
   *  1. In-memory `supersededCards` & `supersededBySession` registry (O(1))
   *  2. Matched live sessions + bounded cached history snapshots & baselines
   */
  async function checkLiveBlockingCards({
    cards = [],
    sessions = [],
    readSessionHistory = null,
    resolveCardOwner = null,
    skipHistory = false,
  } = {}) {
    const nowMs = nowFn();
    const inputCards = Array.isArray(cards) ? cards : [];
    const flatSessions = normalizeSessionsList(sessions);

    const activeCards = [];
    const activeIds = [];
    const supersededIds = [];
    const newlySuperseded = [];

    for (const card of inputCards) {
      if (!card || typeof card !== "object") continue;
      const rawCtx = extractCardTargetContext(card);
      if (!rawCtx) {
        activeCards.push(card);
        continue;
      }
      // Never auto-dismiss non-blocking cards (e.g. batch_handoff_ready)
      if (rawCtx.category !== "blocking_decision") {
        activeCards.push(card);
        activeIds.push(rawCtx.cardId);
        continue;
      }

      const ctx = enrichContextWithMeta(rawCtx, resolveCardOwner);

      // Step 1: O(1) check against already-superseded cards & direct session replies
      const alreadyMarked = ctx.aliases.some((a) => supersededCards.has(a));
      if (alreadyMarked) {
        supersededIds.push(ctx.cardId);
        continue;
      }
      const sessionReplyRec = findSessionReplyRecord(ctx);
      if (
        sessionReplyRec
        && (ctx.sinceMs === 0 || sessionReplyRec.lastUserReplyAtMs >= ctx.sinceMs + replySafetyMarginMs)
      ) {
        const rec = markCardSuperseded(ctx, {
          hostId: sessionReplyRec.hostId || ctx.ownerHostId,
          sessionId: sessionReplyRec.sessionId || ctx.ownerSessionId,
          workspaceDir: sessionReplyRec.workspaceDir || ctx.workspaceDir,
          reason: "user_replied_in_session",
          source: sessionReplyRec.source,
          atMs: sessionReplyRec.lastUserReplyAtMs,
        });
        supersededIds.push(ctx.cardId);
        newlySuperseded.push(rec);
        continue;
      }

      // Step 2: Live session & cached history inspection
      const matchedSessions = matchSessionsForCard(ctx, flatSessions);
      let dismissedBySession = null;

      for (const session of matchedSessions) {
        const baseline = getCardBaseline(ctx.cardId, session.key);

        // Quick session-level metadata check before touching history
        if (ctx.sinceMs > 0 && session.lastUserMessageAtMs > ctx.sinceMs + historyTimeMarginMs) {
          dismissedBySession = { session, reason: "session_user_turn_timestamp" };
          break;
        }

        // Skip history read if we already captured a baseline and session has zero new activity
        const sessionUnchangedSinceBaseline = Boolean(
          baseline
          && session.updatedAtMs > 0
          && baseline.sessionUpdatedAtMs > 0
          && session.updatedAtMs <= baseline.sessionUpdatedAtMs
          && !session.running,
        );

        let summary = null;
        const shouldReadHistory = !skipHistory
          && typeof readSessionHistory === "function"
          && (!baseline || !sessionUnchangedSinceBaseline);

        if (shouldReadHistory) {
          const packet = await readSessionHistoryCached(session, readSessionHistory, ctx, nowMs);
          if (packet?.ok) {
            summary = summarizeSessionMessages(packet.messages, ctx);
          }
        }

        const verdict = evaluateSessionAgainstCard({ ctx, session, baseline, summary, nowMs });
        if (verdict.superseded) {
          dismissedBySession = { session, reason: verdict.reason };
          break;
        }

        // Establish or refresh baseline state without erasing original user-message baseline
        if (!baseline) {
          recordCardBaseline(ctx.cardId, {
            hostId: session.hostId,
            sessionId: session.sessionId,
            sinceMs: ctx.sinceMs || nowMs,
            userMsgCount: summary?.userMsgCount ?? 0,
            lastUserMsgFingerprint: summary?.lastUserMsgFingerprint ?? "",
            lastUserMsgText: summary?.lastUserMsgText ?? "",
            lastUserMsgId: summary?.lastUserMsgId ?? "",
            lastUserMsgAtMs: summary?.maxUserMsgAtMs ?? session.lastUserMessageAtMs ?? 0,
            sessionUpdatedAtMs: session.updatedAtMs,
            userTurnCount: session.userTurnCount,
            wasRunning: session.running,
            sawIdleAfterCard: !session.running,
            lastIdleAtMs: !session.running ? nowMs : 0,
            lastMessagePreview: session.lastMessagePreview,
          });
        } else {
          if (!session.running) {
            baseline.sawIdleAfterCard = true;
            baseline.lastIdleAtMs = Math.max(baseline.lastIdleAtMs || 0, nowMs);
          }
          if (summary && session.updatedAtMs > (baseline.sessionUpdatedAtMs || 0)) {
            // Session updated (e.g., assistant finished typing) with NO new user turn:
            // advance observed updatedAtMs so we do not re-read history on every idle tick.
            baseline.sessionUpdatedAtMs = session.updatedAtMs;
          }
        }
      }

      if (dismissedBySession) {
        const rec = markCardSuperseded(ctx, {
          hostId: dismissedBySession.session.hostId || ctx.ownerHostId,
          sessionId: dismissedBySession.session.sessionId || ctx.ownerSessionId,
          workspaceDir: dismissedBySession.session.workspaceDir || ctx.workspaceDir,
          reason: dismissedBySession.reason,
          source: "live_session_check",
          atMs: nowMs,
        });
        supersededIds.push(ctx.cardId);
        newlySuperseded.push(rec);
      } else {
        activeCards.push(card);
        activeIds.push(ctx.cardId);
      }
    }

    return {
      activeCards,
      activeIds,
      supersededIds,
      newlySuperseded,
      checkedAt: new Date(nowMs).toISOString(),
    };
  }

  async function findSupersededWorkflowRunsImpl({
    runs = [],
    sessions = [],
    readSessionHistory = null,
    skipHistory = false,
  } = {}) {
    const nowMs = nowFn();
    const inputRuns = Array.isArray(runs) ? runs : [];
    const waitingRuns = inputRuns.filter((r) => r && typeof r === "object" && r.status === "waiting_human");
    if (waitingRuns.length === 0) {
      return { supersededRuns: [], checkedCount: 0, checkedAt: new Date(nowMs).toISOString() };
    }

    const flatSessions = normalizeSessionsList(sessions);
    const supersededRuns = [];

    for (const run of waitingRuns) {
      const ctx = extractWorkflowGateContext(run);
      if (!ctx) continue;
      const gateRequestedAtMs = ctx.gateRequestedAtMs;

      // Path 1: O(1) in-memory check against recorded direct user replies & superseded linked question
      const replyRec = findSessionReplyRecord(ctx);
      if (
        replyRec
        && (gateRequestedAtMs === 0 || replyRec.lastUserReplyAtMs >= gateRequestedAtMs + replySafetyMarginMs)
      ) {
        const atMs = replyRec.lastUserReplyAtMs || nowMs;
        supersededRuns.push({
          runId: ctx.runId,
          workflowId: ctx.workflowId,
          questionId: ctx.questionId,
          hostId: replyRec.hostId || ctx.ownerHostId,
          sessionId: replyRec.sessionId || ctx.ownerSessionId,
          workspaceDir: replyRec.workspaceDir || ctx.workspaceDir,
          reason: "user_replied_in_session",
          source: replyRec.source || "session_send",
          note: "已在对应会话直接回复，自动解除等待",
          userReplyAtMs: atMs,
          userReplyAt: new Date(atMs).toISOString(),
          run,
        });
        baselinesByCard.delete(ctx.wfCardId);
        continue;
      }

      if (ctx.questionId) {
        const supCardRec = supersededCards.get(`q:${ctx.questionId}`) || supersededCards.get(ctx.questionId) || null;
        if (
          supCardRec
          && (gateRequestedAtMs === 0 || supCardRec.atMs >= gateRequestedAtMs + replySafetyMarginMs)
        ) {
          const atMs = supCardRec.atMs || nowMs;
          supersededRuns.push({
            runId: ctx.runId,
            workflowId: ctx.workflowId,
            questionId: ctx.questionId,
            hostId: supCardRec.hostId || ctx.ownerHostId,
            sessionId: supCardRec.sessionId || ctx.ownerSessionId,
            workspaceDir: supCardRec.workspaceDir || ctx.workspaceDir,
            reason: supCardRec.reason || "user_replied_in_session",
            source: supCardRec.source || "decision_live_state",
            note: "已在对应会话直接回复，自动解除等待",
            userReplyAtMs: atMs,
            userReplyAt: new Date(atMs).toISOString(),
            run,
          });
          baselinesByCard.delete(ctx.wfCardId);
          continue;
        }
      }

      // Path 2: Native client session + bounded cached history inspection
      const matchedSessions = matchSessionsForWorkflowRun(ctx, flatSessions);
      let hit = null;

      for (const session of matchedSessions) {
        const baseline = getCardBaseline(ctx.wfCardId, session.key);

        if (gateRequestedAtMs > 0 && session.lastUserMessageAtMs > gateRequestedAtMs + historyTimeMarginMs) {
          hit = {
            session,
            reason: "session_user_turn_timestamp",
            userReplyAtMs: session.lastUserMessageAtMs,
          };
          break;
        }

        // Also check direct reply cache keyed by matched session (handles title-token / workspace matches)
        const matchedReplyRec = supersededBySession.get(session.key)
          || supersededBySession.get(`sid:${session.sessionId}`)
          || null;
        if (
          matchedReplyRec
          && (gateRequestedAtMs === 0 || matchedReplyRec.lastUserReplyAtMs >= gateRequestedAtMs + replySafetyMarginMs)
        ) {
          hit = {
            session,
            reason: "user_replied_in_session",
            userReplyAtMs: matchedReplyRec.lastUserReplyAtMs,
          };
          break;
        }

        const sessionUnchangedSinceBaseline = Boolean(
          baseline
          && session.updatedAtMs > 0
          && baseline.sessionUpdatedAtMs > 0
          && session.updatedAtMs <= baseline.sessionUpdatedAtMs
          && !session.running,
        );

        let summary = null;
        const shouldReadHistory = !skipHistory
          && typeof readSessionHistory === "function"
          && (!baseline || !sessionUnchangedSinceBaseline);

        if (shouldReadHistory) {
          const packet = await readSessionHistoryCached(session, readSessionHistory, ctx, nowMs);
          if (packet?.ok) {
            summary = summarizeSessionMessages(packet.messages, ctx);
          }
        }

        // Hard conservative guard: if session has NOT updated past gateRequestedAtMs + 1500ms,
        // never supersede unless explicit per-message timestamp proves a post-gate user reply.
        const hasExplicitPostGateUserTs = Boolean(
          summary
          && gateRequestedAtMs > 0
          && summary.maxUserMsgAtMs > gateRequestedAtMs + historyTimeMarginMs
          && (!baseline || summary.maxUserMsgAtMs > (baseline.lastUserMsgAtMs || 0)),
        );
        const sessionUpdatedAfterGate = gateRequestedAtMs === 0
          || session.updatedAtMs === 0
          || session.updatedAtMs > gateRequestedAtMs + sessionActivityMarginMs;

        if (hasExplicitPostGateUserTs) {
          hit = {
            session,
            reason: "history_user_reply_timestamp",
            userReplyAtMs: summary.maxUserMsgAtMs,
          };
          break;
        }

        if (sessionUpdatedAfterGate) {
          const verdict = evaluateSessionAgainstCard({ ctx, session, baseline, summary, nowMs });
          if (verdict.superseded) {
            hit = {
              session,
              reason: verdict.reason,
              userReplyAtMs: Math.max(summary?.maxUserMsgAtMs || 0, session.updatedAtMs || 0) || nowMs,
            };
            break;
          }

          // Pre-existing waiting_human run without per-message timestamps on first check:
          // Require concrete evidence that a human user message occurred AFTER the gate
          // (either after a gate-anchored assistant message, or as the trailing visible message).
          if (
            !baseline
            && summary
            && summary.maxUserMsgAtMs === 0
            && summary.userMsgCount > 0
            && gateRequestedAtMs > 0
            && session.updatedAtMs > gateRequestedAtMs + sessionActivityMarginMs
          ) {
            if (summary.userAfterGateAnchor) {
              hit = {
                session,
                reason: "history_user_after_gate_anchor",
                userReplyAtMs: session.updatedAtMs || nowMs,
              };
              break;
            }
            if (summary.lastVisibleRole === "user") {
              hit = {
                session,
                reason: "history_trailing_user_after_gate",
                userReplyAtMs: session.updatedAtMs || nowMs,
              };
              break;
            }
          }
        }

        if (!baseline) {
          recordCardBaseline(ctx.wfCardId, {
            hostId: session.hostId,
            sessionId: session.sessionId,
            sinceMs: gateRequestedAtMs || nowMs,
            userMsgCount: summary?.userMsgCount ?? 0,
            lastUserMsgFingerprint: summary?.lastUserMsgFingerprint ?? "",
            lastUserMsgText: summary?.lastUserMsgText ?? "",
            lastUserMsgId: summary?.lastUserMsgId ?? "",
            lastUserMsgAtMs: summary?.maxUserMsgAtMs ?? session.lastUserMessageAtMs ?? 0,
            sessionUpdatedAtMs: session.updatedAtMs,
            userTurnCount: session.userTurnCount,
            wasRunning: session.running,
            sawIdleAfterCard: !session.running,
            lastIdleAtMs: !session.running ? nowMs : 0,
            lastMessagePreview: session.lastMessagePreview,
          });
        } else {
          if (!session.running) {
            baseline.sawIdleAfterCard = true;
            baseline.lastIdleAtMs = Math.max(baseline.lastIdleAtMs || 0, nowMs);
          }
          if (summary && session.updatedAtMs > (baseline.sessionUpdatedAtMs || 0)) {
            baseline.sessionUpdatedAtMs = session.updatedAtMs;
          }
        }
      }

      if (hit) {
        const atMs = hit.userReplyAtMs || nowMs;
        supersededRuns.push({
          runId: ctx.runId,
          workflowId: ctx.workflowId,
          questionId: ctx.questionId,
          hostId: hit.session.hostId || ctx.ownerHostId,
          sessionId: hit.session.sessionId || ctx.ownerSessionId,
          workspaceDir: hit.session.workspaceDir || ctx.workspaceDir,
          reason: hit.reason,
          source: "live_session_check",
          note: "已在对应会话直接回复，自动解除等待",
          userReplyAtMs: atMs,
          userReplyAt: new Date(atMs).toISOString(),
          run,
        });
        baselinesByCard.delete(ctx.wfCardId);
      }
    }

    return {
      supersededRuns,
      checkedCount: waitingRuns.length,
      checkedAt: new Date(nowMs).toISOString(),
    };
  }

  function markQuestionSuperseded({ questionId = "", hostId = "", sessionId = "", workspaceDir = "", reason = "user_replied_in_session", source = "workflow_auto_supersede", atMs = nowFn() } = {}) {
    const qid = cleanStr(questionId, 120);
    if (!qid) return null;
    const ctx = extractCardTargetContext({ id: `q:${qid}`, questionId: qid, workspaceDir, ownerHostId: hostId, ownerSessionId: sessionId });
    return markCardSuperseded(ctx, { hostId, sessionId, workspaceDir, reason, source, atMs });
  }

  function getSnapshot() {
    return {
      supersededSessionCount: supersededBySession.size,
      supersededCardCount: supersededCards.size,
      baselineCount: baselinesByCard.size,
      historyCacheCount: historyCache.size,
    };
  }

  function reset() {
    supersededBySession.clear();
    supersededCards.clear();
    cardMetaById.clear();
    baselinesByCard.clear();
    historyCache.clear();
  }

  return {
    rememberCardMeta,
    recordUserSessionReply,
    recordCardBaseline,
    captureBaselineForCard,
    checkLiveBlockingCards,
    findSupersededWorkflowRuns: findSupersededWorkflowRunsImpl,
    markQuestionSuperseded,
    isCardSuperseded,
    forgetCard,
    getSnapshot,
    reset,
  };
}

/**
 * Inspect `waiting_human` workflow runs against recorded replies & live session history
 * to find gates that have already been superseded by direct user replies in the bound session.
 */
export async function findSupersededWorkflowRuns({
  runs = [],
  sessions = [],
  readSessionHistory = null,
  state = null,
  skipHistory = false,
  nowFn = null,
} = {}) {
  if (state && typeof state.findSupersededWorkflowRuns === "function") {
    return state.findSupersededWorkflowRuns({ runs, sessions, readSessionHistory, skipHistory });
  }
  const ephemeral = createDecisionLiveState(typeof nowFn === "function" ? { nowFn } : {});
  return ephemeral.findSupersededWorkflowRuns({ runs, sessions, readSessionHistory, skipHistory });
}
