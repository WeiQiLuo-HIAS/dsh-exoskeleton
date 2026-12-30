/**
 * Always-on-Top, Non-Focusing Desktop Decision & Handoff Island Manager
 * (`apps/desktop/src/decision-island-manager.mjs`).
 *
 * Core invariants:
 *  - 0px completely hidden (`show: false`) whenever zero actionable items exist
 *  - Never steals keyboard focus (`focusable: false`, `showInactive()`, `setAlwaysOnTop(true, "floating")`)
 *  - Connects to local Exoskeleton Core SSE stream (`GET /api/workbench-v2/events`) + initial snapshot sync
 *    (`/api/exoskeleton/workspaces/overview`, `/api/exoskeleton/policies`,
 *     `/api/exoskeleton/handoff/ready`)
 *  - Filters 99% noise via `classifyPushCandidate` and honors user quiet-window policies (`policy-rules`)
 *  - Supports one-click external-AI handoff pack copy to Electron clipboard + direct decision submission
 *    + cross-end resolution auto-hide + smooth collapse to a 28px top-right micro glow pill on push-away
 */
import { existsSync } from "node:fs";
import http from "node:http";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC_DIR = dirname(fileURLToPath(import.meta.url));
const DESKTOP_ROOT = resolve(SRC_DIR, "..");
const REPO_ROOT = resolve(DESKTOP_ROOT, "..", "..");

export const ISLAND_CARD_WIDTH = 398;
export const ISLAND_CARD_DEFAULT_HEIGHT = 216;
export const ISLAND_CARD_MIN_HEIGHT = 152;
export const ISLAND_CARD_MAX_HEIGHT = 300;
export const ISLAND_PILL_WIDTH = 74;
export const ISLAND_PILL_HEIGHT = 48;
export const ISLAND_MARGIN_PX = 14;

export const VALID_REVIEW_COMPARE_CHOICES = Object.freeze([
  "adopt_a",
  "adopt_b",
  "accept_partial",
  "merge_compromise",
  "request_more_evidence",
  "dismiss",
  "retry",
]);

const VALID_REVIEW_COMPARE_CHOICE_SET = new Set(VALID_REVIEW_COMPARE_CHOICES);

/**
 * Normalize a human-facing or canonical dual-model review choice into one of the
 * authoritative `/api/exoskeleton/review-compares/:compareId/resolve` enum values.
 */
export function normalizeReviewCompareChoice(rawChoice, cardOptions = []) {
  const raw = String(rawChoice ?? "").trim();
  if (!raw) return { choice: "", inferredNote: "" };
  const lower = raw.toLowerCase();
  if (VALID_REVIEW_COMPARE_CHOICE_SET.has(lower)) {
    return { choice: lower, inferredNote: "" };
  }
  if (/(?:方案\s*a|option\s*a|plan\s*a|采用\s*a|选\s*a|选方案\s*a)/i.test(raw)) {
    return { choice: "adopt_a", inferredNote: raw };
  }
  if (/(?:方案\s*b|option\s*b|plan\s*b|采用\s*b|选\s*b|选方案\s*b)/i.test(raw)) {
    return { choice: "adopt_b", inferredNote: raw };
  }
  if (/(?:折中|合并|融合|综合|merge|compromise)/i.test(raw)) {
    return { choice: "merge_compromise", inferredNote: raw };
  }
  if (/(?:部分|局部|partial)/i.test(raw)) {
    return { choice: "accept_partial", inferredNote: raw };
  }
  if (/(?:补充证据|更多证据|再查|证据|evidence)/i.test(raw)) {
    return { choice: "request_more_evidence", inferredNote: raw };
  }
  if (/(?:重试|重跑|重新复核|retry)/i.test(raw)) {
    return { choice: "retry", inferredNote: raw };
  }
  if (/(?:忽略|暂缓|放弃|关闭|归档|dismiss|ignore)/i.test(raw)) {
    return { choice: "dismiss", inferredNote: raw };
  }
  if (Array.isArray(cardOptions) && cardOptions.length > 0) {
    const idx = cardOptions.findIndex((opt) => String(opt || "").trim() === raw);
    if (idx === 0) return { choice: "adopt_a", inferredNote: raw };
    if (idx === 1) return { choice: "adopt_b", inferredNote: raw };
  }
  return { choice: "", inferredNote: raw };
}

/**
 * Pure geometry calculator anchoring the floating island to the top-right corner
 * of the primary display work area without overlapping taskbar or stealing screen center.
 */
export function computeIslandBounds(workArea, mode = "card", cardHeight = ISLAND_CARD_DEFAULT_HEIGHT) {
  const wa = workArea && typeof workArea === "object"
    ? workArea
    : { x: 0, y: 0, width: 1280, height: 720 };
  if (mode === "pill") {
    return {
      x: Math.max(wa.x + 8, wa.x + wa.width - ISLAND_PILL_WIDTH - ISLAND_MARGIN_PX),
      y: wa.y + ISLAND_MARGIN_PX,
      width: ISLAND_PILL_WIDTH,
      height: ISLAND_PILL_HEIGHT,
    };
  }
  const h = Math.max(
    ISLAND_CARD_MIN_HEIGHT,
    Math.min(ISLAND_CARD_MAX_HEIGHT, Math.round(Number(cardHeight) || ISLAND_CARD_DEFAULT_HEIGHT)),
  );
  return {
    x: Math.max(wa.x + 8, wa.x + wa.width - ISLAND_CARD_WIDTH - ISLAND_MARGIN_PX),
    y: wa.y + ISLAND_MARGIN_PX,
    width: ISLAND_CARD_WIDTH,
    height: h,
  };
}

/**
 * Streaming SSE frame parser handling arbitrarily split UTF-8 chunks.
 */
export function createSseParser(onEvent) {
  let buffer = "";
  let currentEvent = "";
  let dataLines = [];

  const dispatchFrame = () => {
    if (dataLines.length === 0 && !currentEvent) return;
    const rawData = dataLines.join("\n").trim();
    const evName = currentEvent.trim() || "message";
    currentEvent = "";
    dataLines = [];
    if (!rawData && evName === "message") return;
    let parsed = rawData;
    if (rawData) {
      try { parsed = JSON.parse(rawData); } catch { /* keep string */ }
    }
    try {
      onEvent(evName, parsed);
    } catch { /* isolate consumer errors */ }
  };

  return {
    push(chunk) {
      buffer += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      let nl = buffer.indexOf("\n");
      while (nl >= 0) {
        const line = buffer.slice(0, nl).replace(/\r$/, "");
        buffer = buffer.slice(nl + 1);
        if (line === "") {
          dispatchFrame();
        } else if (line.startsWith(":")) {
          // comment / keepalive
        } else if (line.startsWith("event:")) {
          currentEvent = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          dataLines.push(line.slice(5).replace(/^ /, ""));
        }
        nl = buffer.indexOf("\n");
      }
    },
    reset() {
      buffer = "";
      currentEvent = "";
      dataLines = [];
    },
  };
}

/**
 * Evaluate whether user's quiet-window policy suppresses popping up a floating card right now.
 */
export function evaluateQuietPolicyGate(candidate, quietWindow, nowMs = Date.now()) {
  if (!quietWindow || quietWindow.enabled !== true) {
    return { allowedNow: true, heldByQuietWindow: false, reason: "quiet_window_inactive" };
  }
  const untilMs = quietWindow.untilIso ? Date.parse(quietWindow.untilIso) : NaN;
  const active = !Number.isFinite(untilMs) || nowMs < untilMs;
  if (!active) {
    return { allowedNow: true, heldByQuietWindow: false, reason: "quiet_window_expired" };
  }
  const allowList = new Set(
    (Array.isArray(quietWindow.allowImmediateKinds) ? quietWindow.allowImmediateKinds : [])
      .map((x) => String(x || "").trim().toLowerCase())
      .filter(Boolean),
  );
  const subkind = String(candidate?.card?.subkind || "").toLowerCase();
  const category = String(candidate?.category || "").toLowerCase();
  const kindAliases = [category, subkind];
  if (category === "blocking_decision") kindAliases.push("decision", "blocking_decision");
  if (category === "batch_handoff_ready") kindAliases.push("handoff", "batch_handoff_ready");

  if (kindAliases.some((k) => allowList.has(k))) {
    return { allowedNow: true, heldByQuietWindow: false, reason: "quiet_window_whitelist" };
  }
  return {
    allowedNow: false,
    heldByQuietWindow: true,
    reason: "quiet_window_suppressed",
    label: quietWindow.label || "专注免打扰",
  };
}

// Inline mirror fallback in case packaged app cannot resolve external daemon path
function fallbackClassifyPushCandidate(rawEvent) {
  if (!rawEvent || typeof rawEvent !== "object") {
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "empty_event" };
  }
  const eventName = String(rawEvent.event || rawEvent.type || rawEvent.name || "").trim().toLowerCase();
  const payload = (rawEvent.payload && typeof rawEvent.payload === "object")
    ? rawEvent.payload
    : ((rawEvent.data && typeof rawEvent.data === "object") ? rawEvent.data : rawEvent);
  if (payload?.snoozed === true || payload?.resolved === true) {
    return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "suppressed" };
  }
  if (eventName === "task.handoff_ready" || eventName === "handoff.ready") {
    const projectName = String(payload.projectName || (payload.workspaceDir ? basename(payload.workspaceDir) : "当前项目"));
    const title = String(payload.title || "阶段改动已就绪");
    const lines = Array.isArray(payload.summaryLines) && payload.summaryLines.length > 0
      ? payload.summaryLines.slice(0, 2).map(String)
      : [title];
    const hid = String(payload.handoffId || payload.id || `hf-${Date.now()}`);
    return {
      shouldPush: true,
      category: "batch_handoff_ready",
      blockingCompute: false,
      reason: "batch_handoff_ready",
      card: {
        id: hid.startsWith("hf:") ? hid : `hf:${hid}`,
        handoffId: hid.replace(/^hf:/, ""),
        category: "batch_handoff_ready",
        subkind: "handoff_ready",
        blockingCompute: false,
        projectName,
        workspaceDir: String(payload.workspaceDir || ""),
        batchLabel: String(payload.batchLabel || "完工交接"),
        statusLine: payload.testSummary ? `已完成 · ${payload.testSummary}` : "已完成",
        title,
        summaryLines: lines,
        options: [],
        createdAt: String(payload.createdAt || new Date().toISOString()),
      },
    };
  }
  if (eventName === "question.opened" || eventName === "remote.approval") {
    const qid = String(payload.questionId || payload.approvalId || payload.id || "");
    if (!qid) return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "missing_id" };
    const rawTopic = String(payload.topic || "待确认事项");
    const cleanTopic = /^workflow:/i.test(rawTopic) ? "工作流确认" : rawTopic;
    const ownerHostId = String(payload.ownerHostId || payload.originHostId || payload.ownerSession?.hostId || payload.hostId || "").trim().toLowerCase();
    const ownerSessionId = String(payload.ownerSessionId || payload.originSessionId || payload.ownerSession?.sessionId || payload.sessionId || "").trim();
    const createdAt = String(payload.createdAt || payload.recordedAt || payload.at || new Date().toISOString());
    const createdMs = Date.parse(createdAt);
    return {
      shouldPush: true,
      category: "blocking_decision",
      blockingCompute: true,
      reason: "pending_question",
      card: {
        id: `q:${qid}`,
        questionId: qid,
        category: "blocking_decision",
        subkind: eventName === "remote.approval" ? "approval" : "question",
        blockingCompute: true,
        projectName: String(payload.projectName || (payload.workspaceDir ? basename(payload.workspaceDir) : "当前项目")),
        workspaceDir: String(payload.workspaceDir || ""),
        ...(ownerHostId ? { ownerHostId } : {}),
        ...(ownerSessionId ? { ownerSessionId } : {}),
        ...(payload.runId ? { runId: String(payload.runId) } : {}),
        ...(payload.workflowId ? { workflowId: String(payload.workflowId) } : {}),
        batchLabel: cleanTopic,
        statusLine: "等待你确认",
        title: cleanTopic,
        summaryLines: [String(payload.question || payload.reason || cleanTopic || "需要你的确认")].slice(0, 2),
        options: Array.isArray(payload.options) && payload.options.length ? payload.options.slice(0, 6) : ["同意继续", "暂缓处理"],
        createdAt,
        ...(Number.isFinite(createdMs) ? { sinceMs: createdMs } : {}),
      },
    };
  }
  if ((eventName === "review.compared" || eventName === "review.dispatched") && (payload.needsHumanDecision === true || (Array.isArray(payload.conflicts) && payload.conflicts.length > 0))) {
    const cid = String(payload.compareId || payload.reviewId || `rc-${Date.now()}`);
    const ownerHostId = String(payload.ownerHostId || payload.originHostId || payload.ownerSession?.hostId || payload.hostId || "").trim().toLowerCase();
    const ownerSessionId = String(payload.ownerSessionId || payload.originSessionId || payload.ownerSession?.sessionId || payload.sessionId || "").trim();
    const createdAt = String(payload.createdAt || new Date().toISOString());
    const createdMs = Date.parse(createdAt);
    return {
      shouldPush: true,
      category: "blocking_decision",
      blockingCompute: true,
      reason: "dual_model_conflict",
      card: {
        id: `rc:${cid}`,
        compareId: cid,
        category: "blocking_decision",
        subkind: "review_conflict",
        blockingCompute: true,
        projectName: String(payload.projectName || (payload.workspaceDir ? basename(payload.workspaceDir) : "当前项目")),
        workspaceDir: String(payload.workspaceDir || ""),
        ...(ownerHostId ? { ownerHostId } : {}),
        ...(ownerSessionId ? { ownerSessionId } : {}),
        batchLabel: "方案分歧",
        statusLine: "方案有分歧 · 待选择",
        title: String(payload.topic || "方案存在分歧"),
        summaryLines: [String(payload.topic || "复核结果存在分歧，需要你选择")],
        options: ["选方案 A", "选方案 B"],
        createdAt,
        ...(Number.isFinite(createdMs) ? { sinceMs: createdMs } : {}),
      },
    };
  }
  return { shouldPush: false, category: "ignored", blockingCompute: false, reason: "ignored" };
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

function fallbackIsResolutionEvent(rawEvent) {
  if (!rawEvent || typeof rawEvent !== "object") return { resolved: false, ids: [], kind: "" };
  const eventName = String(rawEvent.event || rawEvent.type || rawEvent.name || "").trim().toLowerCase();
  const payload = (rawEvent.payload && typeof rawEvent.payload === "object")
    ? rawEvent.payload
    : ((rawEvent.data && typeof rawEvent.data === "object") ? rawEvent.data : rawEvent);

  const statusStr = String(payload?.status || "").trim().toLowerCase();
  if (
    payload?.ok === false
    || payload?.resolved === false
    || payload?.matched === false
    || payload?.conflict === true
    || payload?.versionChanged === true
    || NON_RESOLVED_STATUSES.has(statusStr)
  ) {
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
    const qid = String(payload?.questionId || payload?.approvalId || payload?.id || "").trim();
    if (qid) ids.push(`q:${qid}`, qid);
  } else if (eventName === "question.resolved" || (eventName === "question.snoozed" && payload?.snoozed !== false)) {
    const qid = String(payload?.questionId || payload?.approvalId || payload?.id || "").trim();
    if (qid) ids.push(`q:${qid}`, qid);
  } else if (eventName === "task.handoff_acked" || eventName === "handoff.ready_acked") {
    const hid = String(payload?.handoffId || payload?.id || "").trim();
    if (hid) {
      const bare = hid.replace(/^hf:/, "");
      ids.push(hid.startsWith("hf:") ? hid : `hf:${hid}`, bare);
    }
  } else if (eventName === "memory.proposal_decided" || eventName === "cortex.proposal_decided") {
    const pid = String(payload?.proposalId || payload?.id || "").trim();
    if (pid) ids.push(`mp:${pid}`, pid);
  } else if (eventName === "review.resolved") {
    const cid = String(payload?.compareId || payload?.reviewId || payload?.id || "").trim();
    if (cid) {
      const bare = cid.replace(/^rc:/, "");
      ids.push(cid.startsWith("rc:") ? cid : `rc:${cid}`, bare);
    }
  } else if (eventName === "decision.superseded") {
    const pushUnique = (val) => {
      const s = String(val ?? "").trim();
      if (s && !ids.includes(s)) ids.push(s);
    };
    const pushArray = (arr, prefix = "") => {
      if (!Array.isArray(arr)) return;
      for (const item of arr) {
        const s = String(item ?? "").trim();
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
    const singleCard = String(payload?.cardId || payload?.id || "").trim();
    if (singleCard) {
      pushUnique(singleCard);
      if (singleCard.startsWith("q:") || singleCard.startsWith("rc:") || singleCard.startsWith("mp:")) {
        pushUnique(singleCard.slice(singleCard.indexOf(":") + 1));
      }
    }
    const singleQid = String(payload?.questionId || payload?.approvalId || "").trim();
    if (singleQid) {
      pushUnique(`q:${singleQid}`);
      pushUnique(singleQid);
    }
  }
  return { resolved: ids.length > 0, ids, kind: eventName };
}

async function loadHandoffClassifier(resourcesPath = "") {
  const candidates = [
    join(REPO_ROOT, "daemon", "handoff-pack.mjs"),
    join(DESKTOP_ROOT, ".staged", "core", "daemon", "handoff-pack.mjs"),
    ...(resourcesPath ? [join(resourcesPath, "core", "daemon", "handoff-pack.mjs")] : []),
  ];
  for (const p of candidates) {
    if (!existsSync(p)) continue;
    try {
      const mod = await import(pathToFileURL(p).href);
      if (typeof mod?.classifyPushCandidate === "function") {
        return {
          classifyPushCandidate: mod.classifyPushCandidate,
          isResolutionEvent: typeof mod.isResolutionEvent === "function"
            ? mod.isResolutionEvent
            : fallbackIsResolutionEvent,
        };
      }
    } catch {
      // try next candidate
    }
  }
  return {
    classifyPushCandidate: fallbackClassifyPushCandidate,
    isResolutionEvent: fallbackIsResolutionEvent,
  };
}

function sortCards(items) {
  return items.slice().sort((a, b) => {
    const aBlock = a.blockingCompute ? 0 : 1;
    const bBlock = b.blockingCompute ? 0 : 1;
    if (aBlock !== bBlock) return aBlock - bBlock;
    return String(b.createdAt || "").localeCompare(String(a.createdAt || ""));
  });
}

/**
 * Pure, framework-free state machine controlling queue, noise filtering, quiet-window suppression,
 * push-away pill collapsing, and cross-end resolution auto-hide. Easily unit-tested without Electron.
 */
export function createDecisionIslandController(opts = {}) {
  let classifyFn = typeof opts.classifyPushCandidate === "function"
    ? opts.classifyPushCandidate
    : fallbackClassifyPushCandidate;
  let resolutionFn = typeof opts.isResolutionEvent === "function"
    ? opts.isResolutionEvent
    : fallbackIsResolutionEvent;
  const nowFn = typeof opts.nowFn === "function" ? opts.nowFn : () => Date.now();
  const onChange = typeof opts.onChange === "function" ? opts.onChange : () => {};

  let theme = opts.theme === "dark" ? "dark" : "light";
  let mode = "hidden"; // "hidden" | "card" | "pill"
  let activeIndex = 0;
  let quietWindow = { enabled: false, untilIso: null, label: "", allowImmediateKinds: ["outage", "critical_error"] };

  const cardsMap = new Map();
  const pushedAwayIds = new Set();
  const copiedHandoffIds = new Set();
  const heldByQuietIds = new Set();
  const supersededIdsSet = new Set();

  function rememberSupersededId(rawId) {
    const s = String(rawId ?? "").trim();
    if (!s) return;
    supersededIdsSet.add(s);
    if (s.startsWith("q:") || s.startsWith("rc:") || s.startsWith("mp:")) {
      supersededIdsSet.add(s.slice(s.indexOf(":") + 1));
    }
    if (supersededIdsSet.size > 400) {
      const oldest = supersededIdsSet.values().next().value;
      if (oldest !== undefined) supersededIdsSet.delete(oldest);
    }
  }

  function isCardMarkedSuperseded(card) {
    if (!card || typeof card !== "object") return false;
    if (card.id && supersededIdsSet.has(card.id)) return true;
    if (card.questionId && (supersededIdsSet.has(card.questionId) || supersededIdsSet.has(`q:${card.questionId}`))) return true;
    if (card.compareId && (supersededIdsSet.has(card.compareId) || supersededIdsSet.has(`rc:${card.compareId}`))) return true;
    if (card.proposalId && (supersededIdsSet.has(card.proposalId) || supersededIdsSet.has(`mp:${card.proposalId}`))) return true;
    return false;
  }

  function getOrderedItems() {
    return sortCards([...cardsMap.values()]);
  }

  function clampIndex(list) {
    if (list.length === 0) return 0;
    return Math.max(0, Math.min(list.length - 1, activeIndex));
  }

  function snapshot() {
    const items = getOrderedItems();
    activeIndex = clampIndex(items);
    if (items.length === 0) mode = "hidden";
    return {
      theme,
      mode,
      items,
      activeIndex,
      count: items.length,
      quietActive: !evaluateQuietPolicyGate({ category: "blocking_decision", card: { subkind: "question" } }, quietWindow, nowFn()).allowedNow,
    };
  }

  function notify() {
    onChange(snapshot());
  }

  function setClassifier(nextClassify, nextResolve) {
    if (typeof nextClassify === "function") classifyFn = nextClassify;
    if (typeof nextResolve === "function") resolutionFn = nextResolve;
  }

  function setTheme(nextTheme) {
    const normalized = nextTheme === "dark" ? "dark" : "light";
    if (normalized === theme) return;
    theme = normalized;
    notify();
  }

  function setQuietWindow(nextQuiet) {
    if (nextQuiet && typeof nextQuiet === "object") {
      quietWindow = {
        enabled: Boolean(nextQuiet.enabled),
        untilIso: nextQuiet.untilIso || null,
        label: String(nextQuiet.label || ""),
        allowImmediateKinds: Array.isArray(nextQuiet.allowImmediateKinds)
          ? nextQuiet.allowImmediateKinds.slice()
          : ["outage", "critical_error"],
      };
    }
    // If quiet window just turned off and held items exist, reveal them cleanly
    const nowMs = nowFn();
    if (heldByQuietIds.size > 0) {
      let released = false;
      for (const id of [...heldByQuietIds]) {
        const card = cardsMap.get(id);
        if (!card) { heldByQuietIds.delete(id); continue; }
        const gate = evaluateQuietPolicyGate({ category: card.category, card }, quietWindow, nowMs);
        if (gate.allowedNow) {
          heldByQuietIds.delete(id);
          released = true;
        }
      }
      if (released && mode === "hidden" && cardsMap.size > 0) {
        mode = "card";
        notify();
      }
    }
  }

  function ingestEvent(rawEvent) {
    const resCheck = resolutionFn(rawEvent);
    if (resCheck?.resolved && Array.isArray(resCheck.ids) && resCheck.ids.length > 0) {
      const isSuperseded = resCheck.kind === "decision.superseded";
      let removed = false;
      for (const rid of resCheck.ids) {
        if (isSuperseded) rememberSupersededId(rid);
        if (cardsMap.delete(rid)) removed = true;
        pushedAwayIds.delete(rid);
        copiedHandoffIds.delete(rid);
        heldByQuietIds.delete(rid);
      }
      if (removed) {
        if (cardsMap.size === 0) mode = "hidden";
        notify();
      }
      return { action: removed ? "resolved_removed" : "resolved_noop", state: snapshot() };
    }

    const decision = classifyFn(rawEvent);
    if (!decision?.shouldPush || !decision.card?.id) {
      return { action: "ignored", reason: decision?.reason || "ignored", state: snapshot() };
    }

    const card = decision.card;
    if (card.category === "blocking_decision" && isCardMarkedSuperseded(card)) {
      return { action: "ignored", reason: "superseded", state: snapshot() };
    }
    const isNew = !cardsMap.has(card.id);
    cardsMap.set(card.id, card);

    const quietGate = evaluateQuietPolicyGate(decision, quietWindow, nowFn());
    if (!quietGate.allowedNow) {
      heldByQuietIds.add(card.id);
      // Do not pop open the full card during focus quiet window; keep hidden or silently update pill count
      if (mode === "pill") notify();
      return { action: "held_by_quiet_window", cardId: card.id, state: snapshot() };
    }

    heldByQuietIds.delete(card.id);
    if (isNew && !pushedAwayIds.has(card.id)) {
      mode = "card";
      const ordered = getOrderedItems();
      const idx = ordered.findIndex((x) => x.id === card.id);
      if (idx >= 0) activeIndex = idx;
      notify();
      return { action: "shown_card", cardId: card.id, state: snapshot() };
    }

    if (mode !== "hidden") {
      notify();
    }
    return { action: "updated", cardId: card.id, state: snapshot() };
  }

  function syncFromSnapshots({
    overview = null,
    readyItems = undefined,
    reviewCompares = undefined,
    overviewLoaded,
    readyLoaded,
  } = {}) {
    const hasOverviewSnapshot = typeof overviewLoaded === "boolean"
      ? overviewLoaded
      : Boolean(overview && typeof overview === "object");
    const hasReadySnapshot = typeof readyLoaded === "boolean"
      ? readyLoaded
      : Array.isArray(readyItems);

    if (overview?.quietWindow) {
      setQuietWindow({
        enabled: Boolean(overview.quietWindow.currentlyActive),
        label: overview.quietWindow.label || "",
        allowImmediateKinds: quietWindow.allowImmediateKinds,
      });
    }

    const activeSnapshotIds = new Set();
    const candidates = [];

    // 1. Cross-workspace pending questions & dual-model review conflicts
    const groups = Array.isArray(overview?.needHumanByProject) ? overview.needHumanByProject : [];
    for (const g of groups) {
      for (const q of Array.isArray(g?.questions) ? g.questions : []) {
        if (q?.snoozed) continue;
        candidates.push({ event: "question.opened", payload: { ...q, workspaceDir: q.workspaceDir || g.workspaceDir, projectName: q.projectName || g.projectName } });
      }
      for (const rc of Array.isArray(g?.reviewConflicts) ? g.reviewConflicts : []) {
        candidates.push({ event: "review.compared", payload: { ...rc, workspaceDir: rc.workspaceDir || g.workspaceDir, projectName: rc.projectName || g.projectName } });
      }
    }

    // 1b. Optional standalone review-compares snapshot fallback (deduped via cardsMap)
    for (const rc of Array.isArray(reviewCompares) ? reviewCompares : []) {
      if (rc?.resolution || rc?.needsHumanDecision === false) continue;
      candidates.push({ event: "review.compared", payload: rc });
    }

    // 2. Pending core memory proposals
    for (const mp of Array.isArray(overview?.pendingMemoryProposals) ? overview.pendingMemoryProposals : []) {
      if (mp?.status === "pending" || mp?.status === "pending_approval") {
        candidates.push({ event: "memory.proposal_pending", payload: mp });
      }
    }

    // 3. Unacked batch handoff ready items
    for (const hr of Array.isArray(readyItems) ? readyItems : []) {
      if (hr?.acked) continue;
      candidates.push({ event: "task.handoff_ready", payload: hr });
    }

    let hasFreshVisible = false;
    for (const ev of candidates) {
      const dec = classifyFn(ev);
      if (!dec?.shouldPush || !dec.card?.id) continue;
      if (dec.card.category === "blocking_decision" && isCardMarkedSuperseded(dec.card)) continue;
      activeSnapshotIds.add(dec.card.id);
      const isNew = !cardsMap.has(dec.card.id);
      cardsMap.set(dec.card.id, dec.card);
      const gate = evaluateQuietPolicyGate(dec, quietWindow, nowFn());
      if (!gate.allowedNow) {
        heldByQuietIds.add(dec.card.id);
      } else if (isNew && !pushedAwayIds.has(dec.card.id)) {
        hasFreshVisible = true;
      }
    }

    // Remove snapshot-backed items that have been resolved elsewhere.
    // Crucially: an empty `readyItems: []` from a successful fetch MUST clear the last handoff card;
    // only skip pruning a category when that category's snapshot fetch actually failed (`has*Snapshot === false`).
    let removedAny = false;
    for (const [id, card] of [...cardsMap.entries()]) {
      if (activeSnapshotIds.has(id)) continue;
      if (card.category === "batch_handoff_ready") {
        if (!hasReadySnapshot) continue;
      } else {
        if (!hasOverviewSnapshot) continue;
      }
      cardsMap.delete(id);
      pushedAwayIds.delete(id);
      copiedHandoffIds.delete(id);
      heldByQuietIds.delete(id);
      removedAny = true;
    }

    if (cardsMap.size === 0) {
      if (mode !== "hidden" || removedAny) {
        mode = "hidden";
        notify();
      }
      return snapshot();
    }

    if (hasFreshVisible) {
      mode = "card";
      notify();
    } else if (removedAny && mode !== "hidden") {
      notify();
    }
    return snapshot();
  }

  function markCopied(cardId) {
    if (cardId) copiedHandoffIds.add(cardId);
  }

  function removeCard(cardId, optsRemove = {}) {
    if (!cardId) return snapshot();
    if (optsRemove?.superseded === true) {
      const existing = cardsMap.get(cardId);
      rememberSupersededId(cardId);
      if (existing?.questionId) rememberSupersededId(`q:${existing.questionId}`);
      if (existing?.compareId) rememberSupersededId(`rc:${existing.compareId}`);
      if (existing?.proposalId) rememberSupersededId(`mp:${existing.proposalId}`);
    }
    cardsMap.delete(cardId);
    pushedAwayIds.delete(cardId);
    copiedHandoffIds.delete(cardId);
    heldByQuietIds.delete(cardId);
    if (cardsMap.size === 0) {
      mode = "hidden";
    }
    notify();
    return snapshot();
  }

  function pushAway(cardId) {
    const item = cardId ? cardsMap.get(cardId) : getOrderedItems()[activeIndex];
    if (!item) {
      mode = "hidden";
      notify();
      return { removed: false, state: snapshot() };
    }
    // Completed handoff card that was pushed away can be dismissed cleanly;
    // blocking decision cards stay queued and collapse into the 28px corner pill.
    let removed = false;
    if (item.category === "batch_handoff_ready") {
      cardsMap.delete(item.id);
      copiedHandoffIds.delete(item.id);
      pushedAwayIds.delete(item.id);
      removed = true;
    } else {
      pushedAwayIds.add(item.id);
    }

    if (cardsMap.size === 0) {
      mode = "hidden";
    } else {
      mode = "pill";
    }
    notify();
    return { removed, item, state: snapshot() };
  }

  function expandFromPill() {
    if (cardsMap.size === 0) {
      mode = "hidden";
    } else {
      mode = "card";
    }
    notify();
    return snapshot();
  }

  function selectIndex(idx) {
    const items = getOrderedItems();
    if (items.length === 0) return snapshot();
    activeIndex = ((Math.floor(Number(idx) || 0) % items.length) + items.length) % items.length;
    notify();
    return snapshot();
  }

  return {
    setClassifier,
    setTheme,
    setQuietWindow,
    ingestEvent,
    syncFromSnapshots,
    markCopied,
    removeCard,
    pushAway,
    expandFromPill,
    selectIndex,
    getState: snapshot,
  };
}

/**
 * Full Electron Decision/Handoff Island Window & Core SSE Lifecycle Manager.
 */
export function createDecisionIslandManager(deps = {}) {
  const {
    BrowserWindow: BrowserWindowCtor,
    clipboard,
    ipcMain,
    nativeTheme,
    screen,
    coreManager,
    openMainWindow,
    resourcesPath = "",
    disabled = false,
  } = deps;

  const htmlPath = deps.htmlPath || join(SRC_DIR, "decision-island.html");
  const preloadPath = deps.preloadPath || join(SRC_DIR, "decision-island-preload.mjs");

  let win = null;
  let sseReq = null;
  let sseRes = null;
  let reconnectTimer = null;
  let liveCheckTimer = null;
  let liveCheckInFlight = false;
  let reconnectAttempt = 0;
  let hasConnectedSseOnce = false;
  let connectSeq = 0;
  let disposed = false;
  let started = false;
  let ipcRegistered = false;
  let measuredCardHeight = ISLAND_CARD_DEFAULT_HEIGHT;
  let lastAppliedMode = "hidden";
  const reconnectBaseDelayMs = Math.max(20, Number(deps.reconnectBaseDelayMs) || 1500);
  const liveCheckIntervalMs = Math.max(20, Number(deps.liveCheckIntervalMs) || 4000);

  const getTheme = () => (nativeTheme?.shouldUseDarkColors ? "dark" : "light");

  const controller = createDecisionIslandController({
    theme: getTheme(),
    onChange: (state) => {
      applyWindowState(state);
      reconcileLiveCheckTimer(state);
    },
  });

  function getBlockingDecisionCards(state = controller.getState()) {
    const items = Array.isArray(state?.items) ? state.items : [];
    return items.filter((item) => item && item.category === "blocking_decision");
  }

  function stopLiveCheckTimer() {
    if (liveCheckTimer) {
      clearInterval(liveCheckTimer);
      liveCheckTimer = null;
    }
  }

  function reconcileLiveCheckTimer(state = controller.getState()) {
    if (disposed || disabled || deps.liveCheckDisabled === true || !coreManager?.fetchCoreJson) {
      stopLiveCheckTimer();
      return;
    }
    const blocking = getBlockingDecisionCards(state);
    if (blocking.length === 0) {
      stopLiveCheckTimer();
      return;
    }
    if (!liveCheckTimer) {
      liveCheckTimer = setInterval(() => {
        void runLiveDecisionCheck();
      }, liveCheckIntervalMs);
      liveCheckTimer.unref?.();
    }
  }

  async function runLiveDecisionCheck() {
    if (disposed || disabled || liveCheckInFlight || !coreManager?.fetchCoreJson) return;
    const blocking = getBlockingDecisionCards();
    if (blocking.length === 0) {
      stopLiveCheckTimer();
      return;
    }
    liveCheckInFlight = true;
    try {
      const r = await coreManager.fetchCoreJson("/api/workbench-v2/decisions/live-check", {
        method: "POST",
        body: { cards: blocking },
        timeoutMs: 3000,
      });
      if (disposed || !r?.ok || r.data?.ok === false) return;
      const supersededIds = Array.isArray(r.data?.supersededIds) ? r.data.supersededIds : [];
      if (supersededIds.length === 0) return;
      const supersededSet = new Set(supersededIds.map((x) => String(x ?? "").trim()).filter(Boolean));
      const currentBlocking = getBlockingDecisionCards();
      for (const card of currentBlocking) {
        const matched = supersededSet.has(card.id)
          || (card.questionId && (supersededSet.has(card.questionId) || supersededSet.has(`q:${card.questionId}`)))
          || (card.compareId && (supersededSet.has(card.compareId) || supersededSet.has(`rc:${card.compareId}`)))
          || (card.proposalId && (supersededSet.has(card.proposalId) || supersededSet.has(`mp:${card.proposalId}`)));
        if (matched) {
          controller.removeCard(card.id, { superseded: true });
        }
      }
    } catch {
      // Silent best-effort live status poll; never toast errors or drop active cards on transient failure
    } finally {
      liveCheckInFlight = false;
      reconcileLiveCheckTimer();
    }
  }

  function pushStateToRenderer(state) {
    if (!win || win.isDestroyed()) return;
    try {
      win.webContents.send("exo:island:state", state);
    } catch { /* ignore */ }
  }

  function getWorkArea() {
    try {
      return screen?.getPrimaryDisplay?.()?.workArea || { x: 0, y: 0, width: 1280, height: 720 };
    } catch {
      return { x: 0, y: 0, width: 1280, height: 720 };
    }
  }

  function ensureWindow() {
    if (disabled || disposed || !BrowserWindowCtor) return null;
    if (win && !win.isDestroyed()) return win;

    const bounds = computeIslandBounds(getWorkArea(), "card", measuredCardHeight);
    const created = new BrowserWindowCtor({
      ...bounds,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false, // Core invariant: NEVER steal user's keyboard focus
      skipTaskbar: true,
      alwaysOnTop: true,
      show: false, // 0px completely hidden by default
      title: "外骨骼递卡浮岛",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false,
      },
    });

    win = created;
    try { created.setAlwaysOnTop(true, "floating"); } catch { /* ignore */ }
    try { created.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true }); } catch { /* ignore */ }

    created.on("closed", () => {
      if (win === created) win = null;
    });

    created.webContents.once("did-finish-load", () => {
      if (disposed || created.isDestroyed()) return;
      const st = controller.getState();
      pushStateToRenderer(st);
      if (st.mode !== "hidden" && !created.isVisible()) {
        created.setBounds(computeIslandBounds(getWorkArea(), st.mode, measuredCardHeight));
        created.showInactive();
      }
    });

    void created.loadFile(htmlPath);
    return created;
  }

  function applyWindowState(state) {
    if (disabled || disposed) return;
    if (state.mode === "hidden" || state.count === 0) {
      lastAppliedMode = "hidden";
      if (win && !win.isDestroyed()) {
        pushStateToRenderer(state);
        if (win.isVisible()) win.hide();
      }
      return;
    }

    const targetWin = ensureWindow();
    if (!targetWin || targetWin.isDestroyed()) return;

    const bounds = computeIslandBounds(getWorkArea(), state.mode, measuredCardHeight);
    try {
      targetWin.setBounds(bounds);
    } catch { /* ignore */ }

    pushStateToRenderer(state);
    if (!targetWin.isVisible() || lastAppliedMode !== state.mode) {
      try {
        targetWin.setAlwaysOnTop(true, "floating");
        targetWin.showInactive();
      } catch { /* ignore */ }
    }
    lastAppliedMode = state.mode;
  }

  async function resolveLiveOrigin({ refresh = false } = {}) {
    let origin = String(coreManager?.getCoreOrigin?.() || "").trim();
    if ((refresh || !origin) && typeof coreManager?.ensureCoreStarted === "function") {
      const startedInfo = await coreManager.ensureCoreStarted().catch(() => null);
      const latest = String(coreManager?.getCoreOrigin?.() || startedInfo?.origin || "").trim();
      if (latest) origin = latest;
    }
    return origin;
  }

  async function syncInitialSnapshots() {
    if (disposed) return;
    const origin = await resolveLiveOrigin({ refresh: false });
    if (disposed || !origin) return;
    const [overviewRes, polRes, readyRes, comparesRes] = await Promise.all([
      coreManager.fetchCoreJson("/api/exoskeleton/workspaces/overview", { timeoutMs: 3500 }).catch(() => null),
      coreManager.fetchCoreJson("/api/exoskeleton/policies", { timeoutMs: 3500 }).catch(() => null),
      coreManager.fetchCoreJson("/api/exoskeleton/handoff/ready", { timeoutMs: 3000 }).catch(() => null),
      coreManager.fetchCoreJson("/api/exoskeleton/review-compares", { timeoutMs: 3000 }).catch(() => null),
    ]);
    if (disposed) return;

    if (polRes?.ok && polRes.data?.quietWindow) {
      controller.setQuietWindow(polRes.data.quietWindow);
    }
    const overviewLoaded = Boolean(overviewRes?.ok && overviewRes.data && typeof overviewRes.data === "object");
    const readyLoaded = Boolean(readyRes?.ok && Array.isArray(readyRes.data?.items));
    const reviewCompares = comparesRes?.ok && Array.isArray(comparesRes.data?.items)
      ? comparesRes.data.items
      : [];
    controller.syncFromSnapshots({
      overview: overviewLoaded ? overviewRes.data : null,
      readyItems: readyLoaded ? readyRes.data.items : null,
      reviewCompares,
      overviewLoaded,
      readyLoaded,
    });
    reconcileLiveCheckTimer();
  }

  function scheduleSseReconnect() {
    if (disposed || disabled) return;
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const delayMs = Math.min(15_000, reconnectBaseDelayMs * Math.pow(2, Math.min(4, reconnectAttempt)));
    reconnectAttempt += 1;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      void connectSseStream({ isReconnect: true });
    }, delayMs);
    reconnectTimer.unref?.();
  }

  function closeSseConnection(targetReq = sseReq, targetRes = sseRes) {
    if (targetRes) {
      try { targetRes.removeAllListeners(); } catch { /* ignore */ }
      try { targetRes.destroy(); } catch { /* ignore */ }
      if (sseRes === targetRes) sseRes = null;
    }
    if (targetReq) {
      try { targetReq.removeAllListeners(); } catch { /* ignore */ }
      try { targetReq.destroy(); } catch { /* ignore */ }
      if (sseReq === targetReq) sseReq = null;
    }
  }

  async function connectSseStream({ isReconnect = false } = {}) {
    if (disposed || disabled) return;
    const mySeq = ++connectSeq;
    const origin = await resolveLiveOrigin({ refresh: isReconnect });
    if (disposed || disabled || mySeq !== connectSeq) return;
    if (!origin) {
      scheduleSseReconnect();
      return;
    }

    closeSseConnection();

    let parsedUrl;
    try {
      parsedUrl = new URL("/api/workbench-v2/events", origin);
    } catch {
      scheduleSseReconnect();
      return;
    }

    const parser = createSseParser((eventName, payload) => {
      if (disposed) return;
      if (eventName === "policy.updated") {
        void coreManager.fetchCoreJson("/api/exoskeleton/policies", { timeoutMs: 3000 })
          .then((r) => {
            if (!disposed && r?.ok && r.data?.quietWindow) {
              controller.setQuietWindow(r.data.quietWindow);
            }
          })
          .catch(() => {});
        return;
      }
      controller.ingestEvent({ event: eventName, payload });
      reconcileLiveCheckTimer();
    });

    const req = http.request(
      {
        hostname: parsedUrl.hostname,
        port: Number(parsedUrl.port) || 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: "GET",
        headers: {
          accept: "text/event-stream",
          "cache-control": "no-cache",
        },
      },
      (res) => {
        if (disposed || sseReq !== req) {
          closeSseConnection(req, res);
          return;
        }
        sseRes = res;
        if ((res.statusCode || 0) !== 200) {
          res.resume();
          closeSseConnection(req, res);
          scheduleSseReconnect();
          return;
        }
        const shouldBackfillDiff = isReconnect || hasConnectedSseOnce;
        hasConnectedSseOnce = true;
        reconnectAttempt = 0;
        if (shouldBackfillDiff) {
          void syncInitialSnapshots();
        }
        res.setEncoding("utf8");
        let dropped = false;
        const onDrop = () => {
          if (dropped) return;
          dropped = true;
          const isCurrent = sseReq === req || sseRes === res;
          closeSseConnection(req, res);
          if (isCurrent && !disposed && !disabled) scheduleSseReconnect();
        };
        res.on("data", (chunk) => parser.push(chunk));
        res.on("end", onDrop);
        res.on("error", onDrop);
        res.on("close", onDrop);
      },
    );

    req.on("error", () => {
      const isCurrent = sseReq === req;
      closeSseConnection(req, sseRes);
      if (isCurrent && !disposed && !disabled) scheduleSseReconnect();
    });
    sseReq = req;
    req.end();
  }

  async function handleChooseOption(payload = {}) {
    const cardId = String(payload.cardId || "");
    const subkind = String(payload.subkind || "question");
    const choice = String(payload.choice || "").trim();
    const workspaceDir = String(payload.workspaceDir || "").trim();
    if (!choice) return { ok: false, error: "未选择处理方案" };

    try {
      if (subkind === "memory_proposal" && payload.proposalId) {
        const isReject = /忽略|拒绝|取消/.test(choice);
        const r = await coreManager.fetchCoreJson("/api/exoskeleton/memory/proposals/decide", {
          method: "POST",
          body: {
            proposalId: String(payload.proposalId),
            decision: isReject ? "reject" : "approve",
            actor: "human:desktop-island",
            confirmed: true,
          },
          timeoutMs: 5000,
        });
        if (!r?.ok || r.data?.ok === false) {
          return { ok: false, error: r?.data?.error || "记忆确认提交失败" };
        }
        controller.removeCard(cardId);
        return { ok: true };
      }

      const isReviewConflict = (
        subkind === "review_conflict"
        || cardId.startsWith("rc:")
        || (Boolean(payload.compareId) && !payload.questionId)
      );
      if (isReviewConflict) {
        const compareId = String(payload.compareId || cardId.replace(/^rc:/, "")).trim();
        if (!compareId) {
          return { ok: false, error: "缺少双模型复核记录编号 compareId" };
        }
        const curCard = controller.getState().items.find((x) => x.id === cardId);
        const normalized = normalizeReviewCompareChoice(choice, curCard?.options || []);
        if (!normalized.choice) {
          return {
            ok: false,
            error: `无法识别的分歧定案选项：${choice}`,
          };
        }
        const note = String(payload.note ?? "").trim() || normalized.inferredNote;
        const r = await coreManager.fetchCoreJson(
          `/api/exoskeleton/review-compares/${encodeURIComponent(compareId)}/resolve`,
          {
            method: "POST",
            body: {
              choice: normalized.choice,
              note,
              workspaceDir,
              actor: "human:desktop-island",
            },
            timeoutMs: 6000,
          },
        );
        const data = r?.data && typeof r.data === "object" ? r.data : {};
        const statusStr = String(data.status || "").trim().toLowerCase();
        if (
          !r?.ok
          || data.ok !== true
          || data.conflict === true
          || NON_RESOLVED_STATUSES.has(statusStr)
        ) {
          return {
            ok: false,
            status: statusStr || (r?.status === 404 ? "not_found" : (r?.status === 409 ? "conflict" : "error")),
            httpStatus: r?.status || 0,
            resolved: false,
            error: data.message || data.error || "双模型分歧定案未被核心确认，待决卡片已保留",
          };
        }
        controller.removeCard(cardId);
        return {
          ok: true,
          compareId,
          choice: normalized.choice,
          status: data.alreadyResolved ? "already_resolved" : "applied",
          resolved: true,
          data,
        };
      }

      const questionId = String(payload.questionId || cardId.replace(/^[a-z]+:/, "")).trim();
      const r = await coreManager.fetchCoreJson("/api/exoskeleton/mobile/approve", {
        method: "POST",
        body: {
          questionId,
          choice,
          ...(workspaceDir ? { workspaceDir } : {}),
          actor: "human:desktop-island",
        },
        timeoutMs: 6000,
      });
      const data = r?.data && typeof r.data === "object" ? r.data : {};
      const statusStr = String(data.status || "").trim().toLowerCase();
      const hasFailureStatus = NON_RESOLVED_STATUSES.has(statusStr);
      const explicitlyConfirmed = (
        data.resolved === true
        || data.matched === true
        || EXPLICIT_RESOLVED_STATUSES.has(statusStr)
      );
      if (
        !r?.ok
        || data.ok === false
        || data.conflict === true
        || data.versionChanged === true
        || data.resolved === false
        || data.matched === false
        || hasFailureStatus
        || !explicitlyConfirmed
      ) {
        return {
          ok: false,
          status: statusStr || (r?.status === 404 ? "not_found" : (r?.status === 409 ? "conflict" : "error")),
          httpStatus: r?.status || 0,
          matched: data.matched === true,
          resolved: false,
          error: data.message || data.error || "裁决未被权威核心确认，待决卡片已保留",
        };
      }
      controller.removeCard(cardId);
      return { ok: true, status: statusStr || "applied", resolved: true, matched: true, data };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "连接本机外骨骼核心失败" };
    }
  }

  async function handleCopyHandoffPack(payload = {}) {
    const workspaceDir = String(payload.workspaceDir || "").trim();
    const projectName = String(payload.projectName || "").trim();
    const query = workspaceDir ? `?workspaceDir=${encodeURIComponent(workspaceDir)}` : "";

    try {
      const r = await coreManager.fetchCoreJson(`/api/exoskeleton/handoff/pack${query}`, { timeoutMs: 6000 });
      let copyText = "";
      if (r?.ok && r.data?.ok !== false && typeof (r.data?.copyText || r.data?.pack?.copyText) === "string") {
        copyText = String(r.data.copyText || r.data.pack.copyText);
      } else {
        // Graceful fallback if core daemon has not mounted handoff-pack routes yet
        const resumeRes = await coreManager.fetchCoreJson(`/api/exoskeleton/project/resume${query}`, { timeoutMs: 4000 }).catch(() => null);
        const curCard = controller.getState().items.find((x) => x.id === payload.cardId);
        const lines = [`# 改动交接摘要 · ${projectName || curCard?.projectName || "当前项目"}`];
        if (curCard?.statusLine) lines.push(`状态：${curCard.statusLine}`);
        if (Array.isArray(curCard?.summaryLines)) {
          for (const s of curCard.summaryLines) lines.push(`- ${s}`);
        }
        if (resumeRes?.ok && resumeRes.data?.goal) {
          lines.push(`项目目标：${resumeRes.data.goal}`);
        }
        copyText = lines.join("\n");
      }

      if (!copyText.trim()) {
        return { ok: false, error: "当前无可复制的改动包内容" };
      }
      clipboard?.writeText?.(copyText);
      controller.markCopied(payload.cardId);
      return { ok: true, chars: copyText.length };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : "生成改动包失败" };
    }
  }

  async function handleOpenWorkspace(payload = {}) {
    const workspaceDir = String(payload.workspaceDir || "").trim();
    if (workspaceDir && coreManager?.fetchCoreJson) {
      await coreManager.fetchCoreJson("/api/workbench-v2/workspaces/active", {
        method: "POST",
        body: { workspaceDir },
        timeoutMs: 3000,
      }).catch(() => {});
    }
    if (typeof openMainWindow === "function") {
      openMainWindow();
    }
    if (payload.cardId) {
      const cur = controller.getState();
      if (cur.count > 0 && cur.mode === "card") {
        // Collapse gently to pill so main window stays unobstructed
        controller.pushAway(payload.cardId);
      }
    }
    return { ok: true };
  }

  async function handlePushAway(payload = {}) {
    const res = controller.pushAway(payload.cardId);
    if (res.removed && res.item?.handoffId && coreManager?.fetchCoreJson) {
      void coreManager.fetchCoreJson("/api/exoskeleton/handoff/ack-ready", {
        method: "POST",
        body: { handoffId: res.item.handoffId },
        timeoutMs: 2500,
      }).catch(() => {});
    }
    return { ok: true, mode: res.state.mode, remaining: res.state.count };
  }

  function registerIpc() {
    if (ipcRegistered || !ipcMain) return;
    ipcRegistered = true;

    ipcMain.handle("exo:island:get-state", () => controller.getState());
    ipcMain.handle("exo:island:choose", (_ev, payload) => handleChooseOption(payload));
    ipcMain.handle("exo:island:copy-pack", (_ev, payload) => handleCopyHandoffPack(payload));
    ipcMain.handle("exo:island:open", (_ev, payload) => handleOpenWorkspace(payload));
    ipcMain.handle("exo:island:push-away", (_ev, payload) => handlePushAway(payload));
    ipcMain.handle("exo:island:expand", () => {
      const st = controller.expandFromPill();
      return { ok: true, mode: st.mode };
    });
    ipcMain.handle("exo:island:select", (_ev, idx) => {
      const st = controller.selectIndex(idx);
      return { ok: true, activeIndex: st.activeIndex };
    });
    ipcMain.on("exo:island:resize", (_ev, heightPx) => {
      const nextH = Math.max(
        ISLAND_CARD_MIN_HEIGHT,
        Math.min(ISLAND_CARD_MAX_HEIGHT, Math.round(Number(heightPx) || ISLAND_CARD_DEFAULT_HEIGHT)),
      );
      if (Math.abs(nextH - measuredCardHeight) < 3) return;
      measuredCardHeight = nextH;
      const st = controller.getState();
      if (st.mode === "card" && win && !win.isDestroyed()) {
        try {
          win.setBounds(computeIslandBounds(getWorkArea(), "card", measuredCardHeight));
        } catch { /* ignore */ }
      }
    });
  }

  function unregisterIpc() {
    if (!ipcRegistered || !ipcMain) return;
    ipcRegistered = false;
    for (const ch of [
      "exo:island:get-state",
      "exo:island:choose",
      "exo:island:copy-pack",
      "exo:island:open",
      "exo:island:push-away",
      "exo:island:expand",
      "exo:island:select",
    ]) {
      try { ipcMain.removeHandler(ch); } catch { /* ignore */ }
    }
    try { ipcMain.removeAllListeners("exo:island:resize"); } catch { /* ignore */ }
  }

  async function start() {
    if (started || disposed) return;
    started = true;
    registerIpc();
    const loaded = await loadHandoffClassifier(resourcesPath);
    if (disposed) return;
    controller.setClassifier(loaded.classifyPushCandidate, loaded.isResolutionEvent);
    if (disabled) return;
    await syncInitialSnapshots();
    await connectSseStream({ isReconnect: false });
  }

  function updateTheme(nextTheme) {
    controller.setTheme(nextTheme || getTheme());
  }

  function reposition() {
    const st = controller.getState();
    if (st.mode === "hidden" || !win || win.isDestroyed() || !win.isVisible()) return;
    try {
      win.setBounds(computeIslandBounds(getWorkArea(), st.mode, measuredCardHeight));
    } catch { /* ignore */ }
  }

  function dispose() {
    disposed = true;
    stopLiveCheckTimer();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    closeSseConnection();
    unregisterIpc();
    if (win && !win.isDestroyed()) {
      try { win.destroy(); } catch { /* ignore */ }
    }
    win = null;
  }

  return {
    start,
    updateTheme,
    reposition,
    syncInitialSnapshots,
    ingestEvent: (ev) => {
      const res = controller.ingestEvent(ev);
      reconcileLiveCheckTimer();
      return res;
    },
    getState: () => controller.getState(),
    isActive: () => started && !disabled && !disposed,
    isLiveCheckRunning: () => Boolean(liveCheckTimer),
    dispose,
  };
}
