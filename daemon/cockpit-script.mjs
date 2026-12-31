/**
 * Client-side controller loader for Exoskeleton Next-Gen Hub & Artifact Workbench (`daemon/cockpit-script.mjs`).
 *
 * Pure vanilla JS (zero external CDN, zero colored emoji, zero set-interval polling — 100% SSE + on-demand):
 *  - Exports pure gates `computeHomeDecisionGate`, `resolvePreviewViewSelection`, and `deriveMobileConnection`.
 *  - Loads modular, individually syntax-checked static client JS files from `daemon/cockpit-client/*.js`.
 *  - Preserves on-demand Classic Workbench fallback (`sidebarRight` / `sidebarRightTabs` DSH host shim).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  COCKPIT_VIEW_CLIENT_FILES,
  classifyReviewCompareCard,
  renderMultiHarnessEnhancementViews,
  renderReviewCompareCardHtml,
} from "./cockpit-script-views.mjs";
import { explicitHostReply } from "./host-execution.mjs";
import { renderUiErrorHumanizerClientSnippet } from "./ui-error-humanizer.mjs";

export { COCKPIT_VIEW_CLIENT_FILES, classifyReviewCompareCard, renderReviewCompareCardHtml };

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));

const COCKPIT_PRE_VIEW_CLIENT_FILES = Object.freeze([
  "cockpit-client/00-state-helpers.js",
]);

const ACTIVE_VIEW_CLIENT_FILES = Object.freeze([...COCKPIT_VIEW_CLIENT_FILES]);

const COCKPIT_POST_VIEW_CLIENT_FILES = Object.freeze([
  "cockpit-client/50-layout-and-preview.js",
  "cockpit-client/55-undo-memory-mobile-kits.js",
  "cockpit-client/60-refresh-and-actions.js",
  "cockpit-client/70-events-controls.js",
  "cockpit-client/80-events-delegated-and-bootstrap.js",
]);

export const COCKPIT_CORE_CLIENT_FILES = Object.freeze([
  ...COCKPIT_PRE_VIEW_CLIENT_FILES,
  ...COCKPIT_POST_VIEW_CLIENT_FILES,
]);

export const COCKPIT_CLIENT_FILES = Object.freeze([
  ...COCKPIT_PRE_VIEW_CLIENT_FILES,
  ...ACTIVE_VIEW_CLIENT_FILES,
  ...COCKPIT_POST_VIEW_CLIENT_FILES,
]);

function readClientFragment(relPath) {
  return readFileSync(join(DAEMON_DIR, relPath), "utf8");
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Pure home-screen attention gate shared between browser/MCP cockpit and unit tests.
 * Keeps home screen calm during routine work: only true human-required items
 * (active pending questions, memory proposals, real review conflicts, unread handoffs,
 * or active quiet-window held alerts with heldCount > 0)
 * surface as actionable decision cards.
 */
export function computeHomeDecisionGate(input) {
  var src = input && typeof input === "object" ? input : {};
  var questions = Array.isArray(src.questions) ? src.questions : [];
  var snoozedIds = src.snoozedIds && typeof src.snoozedIds === "object" ? src.snoozedIds : {};
  var proposals = Array.isArray(src.proposals) ? src.proposals : [];
  var rawHandoffs = Array.isArray(src.handoffs) ? src.handoffs : [];
  // AI-to-AI cross-session handoff notes belong to AI receivers & rooms/sessions, NEVER cluttering the human home stage.
  // Only surface direct mobile ShellMind photo/attachment notes intended for the human owner.
  var handoffs = rawHandoffs.filter(function (note) {
    if (!note || typeof note !== "object") return false;
    var from = String(note.fromHost || "").trim();
    var hasMobileImages = /^shellmind[:_-]/i.test(from) && Array.isArray(note.images) && note.images.length > 0;
    return hasMobileImages;
  });
  var rawCompares = Array.isArray(src.reviewCompares) ? src.reviewCompares : [];
  var pol = src.policies && typeof src.policies === "object" ? src.policies : null;
  var quietWin = pol && pol.quietWindow && typeof pol.quietWindow === "object" ? pol.quietWindow : null;

  var activeQuestions = [];
  var snoozedQuestions = [];
  for (var i = 0; i < questions.length; i += 1) {
    var q = questions[i];
    if (!q) continue;
    if (snoozedIds[q.questionId]) snoozedQuestions.push(q);
    else activeQuestions.push(q);
  }

  var conflictCompares = [];
  for (var j = 0; j < rawCompares.length; j += 1) {
    var c = rawCompares[j];
    if (c && c.needsHumanDecision === true && !(c.resolution && c.resolution.choice)) {
      conflictCompares.push(c);
      if (conflictCompares.length >= 3) break;
    }
  }

  var heldCount = quietWin ? Number(quietWin.heldCount || 0) : 0;
  var showQuietHeldHint = Boolean(quietWin && quietWin.currentlyActive === true && heldCount > 0);
  var needHumanCount = activeQuestions.length + proposals.length + conflictCompares.length;
  var visible = needHumanCount > 0 || handoffs.length > 0 || showQuietHeldHint;

  var kickerText = "";
  if (needHumanCount > 0) {
    kickerText = "现在需要你决定（" + needHumanCount + " 项）";
  } else if (handoffs.length > 0) {
    kickerText = "收到 " + handoffs.length + " 条手机传图";
  } else if (showQuietHeldHint) {
    kickerText = "专注时段暂存了 " + heldCount + " 条提醒";
  }

  return {
    visible: visible,
    needHumanCount: needHumanCount,
    activeQuestions: activeQuestions,
    snoozedQuestions: snoozedQuestions,
    proposals: proposals,
    conflictCompares: conflictCompares,
    handoffs: handoffs,
    showQuietHeldHint: showQuietHeldHint,
    quietWindow: showQuietHeldHint ? quietWin : null,
    kickerText: kickerText
  };
}

/**
 * Pure preview extension resolver shared between cockpit UI and unit tests.
 * Prioritizes a registered `slot: "view"` extension declaring `replaces: "preview"`
 * unless the user explicitly clicked back to the built-in prototype previewer.
 */
export function resolvePreviewViewSelection(extensions, currentActiveId, userChoseBuiltin) {
  var list = Array.isArray(extensions) ? extensions : [];
  var views = [];
  for (var i = 0; i < list.length; i += 1) {
    var e = list[i];
    if (e && e.enabled !== false && e.slot === "view" && e.url) views.push(e);
  }
  var defaultReplacement = null;
  for (var j = 0; j < views.length; j += 1) {
    if (views[j].replaces === "preview") {
      defaultReplacement = views[j];
      break;
    }
  }
  if (userChoseBuiltin === true) {
    return { mode: "builtin", activeExtId: "", activeExt: null, views: views, defaultReplacement: defaultReplacement, autoReplaced: false };
  }
  var curId = typeof currentActiveId === "string" ? currentActiveId.trim() : "";
  if (curId) {
    for (var k = 0; k < views.length; k += 1) {
      if (views[k].id === curId) {
        return { mode: "extension", activeExtId: views[k].id, activeExt: views[k], views: views, defaultReplacement: defaultReplacement, autoReplaced: false };
      }
    }
  }
  if (defaultReplacement) {
    return { mode: "extension", activeExtId: defaultReplacement.id, activeExt: defaultReplacement, views: views, defaultReplacement: defaultReplacement, autoReplaced: true };
  }
  return { mode: "builtin", activeExtId: "", activeExt: null, views: views, defaultReplacement: null, autoReplaced: false };
}

/** Recent poll records may outlive a stream. They cannot prove public reachability. */
export function deriveMobileConnection(frp, relay, stream) {
  var rows = stream && Array.isArray(stream.devices) ? stream.devices.filter(Boolean) : [];
  var devices = relay && Array.isArray(relay.devices) ? relay.devices.filter(Boolean) : [];
  var active = rows.filter(function (s) { return s.connected && s.paired !== false; });
  var restricted = active.find(function (s) { return s.entry === "restricted" && s.paired === true; });
  var selected = restricted || active[0];
  var recent = rows.filter(function (s) { return Number.isFinite(Date.parse(s.lastVerifiedAt)); })
    .sort(function (a, b) { return Date.parse(b.lastVerifiedAt) - Date.parse(a.lastVerifiedAt); })[0];
  var poll = devices.find(function (d) {
    if (d.online !== true) return false;
    if (d.polling === true) return true;
    var match = rows.find(function (s) { return s.deviceId === d.deviceId; });
    if (match && !match.connected && !(Date.parse(d.lastSeenAt) > Date.parse(match.lastSeenAt))) return false;
    return !d.streaming && d.transport !== "e2ee_stream";
  });
  var lost = Boolean(!selected && !poll && rows.some(function (d) { return !d.connected && d.lastVerifiedAt; }));
  var managed = frp && frp.frpc && frp.frpc.running === true;
  var listening = frp && frp.ingress && frp.ingress.listening === true;
  var last = recent && recent.lastVerifiedAt || "";
  return {
    running: !!managed, listening: !!listening, restricted: !!restricted, active: !!selected,
    deviceId: (selected || poll || {}).deviceId || "", lost: lost, polling: !!poll,
    lastVerifiedAt: last, lastVerifiedEntry: recent && (recent.lastVerifiedEntry || recent.entry) || "",
    phone: restricted ? "手机已连接 · 手机专用入口" : selected ? "手机已连接 · 备用入口" :
      poll ? "手机已连接（标准模式）" : lost ? "手机未响应或已断开" : "尚未确认手机连接"
  };
}

export function renderCockpitScript(bootConfig = {}) {
  const apiPrefix = String(bootConfig.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  const clientBundleUrl = `${apiPrefix}/client-bundle.js`;
  const isEmbedded = Boolean(bootConfig && bootConfig.embeddedHost);
  const storageHelpers = isEmbedded
    ? `  var MEM_STORE = {};
  function readPref(key) {
    return Object.prototype.hasOwnProperty.call(MEM_STORE, key) ? String(MEM_STORE[key]) : "";
  }
  function writePref(key, val) {
    MEM_STORE[key] = String(val == null ? "" : val);
  }
  function readJsonPref(key, fallback) {
    var raw = readPref(key);
    if (!raw) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return (parsed && typeof parsed === "object") ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function writeJsonPref(key, val) {
    try { writePref(key, JSON.stringify(val == null ? {} : val)); } catch (e) {}
  }`
    : `  function readPref(key) {
    try { return window.localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function writePref(key, val) {
    try { window.localStorage.setItem(key, String(val == null ? "" : val)); } catch (e) {}
  }
  function readJsonPref(key, fallback) {
    var raw = readPref(key);
    if (!raw) return fallback;
    try {
      var parsed = JSON.parse(raw);
      return (parsed && typeof parsed === "object") ? parsed : fallback;
    } catch (e) {
      return fallback;
    }
  }
  function writeJsonPref(key, val) {
    try { writePref(key, JSON.stringify(val == null ? {} : val)); } catch (e) {}
  }`;

  const preViewSource = COCKPIT_PRE_VIEW_CLIENT_FILES.map(readClientFragment).join("\n");
  const viewsSource = ACTIVE_VIEW_CLIENT_FILES.map(readClientFragment).join("\n");
  const postViewSource = COCKPIT_POST_VIEW_CLIENT_FILES.map(readClientFragment).join("\n");
  const multiHarnessViewsSource = renderMultiHarnessEnhancementViews();
  const multiHarnessControllerSource = renderMultiHarnessControllerPatch();

  return `(function () {
  "use strict";

  var API = window.__DSH_WORKBENCH_V2_API__ || ${safeJsonForScript(apiPrefix)};
  var BOOT = window.__EXOSKELETON_STANDALONE__ || {};
  var CLIENT_BUNDLE_URL = ${safeJsonForScript(clientBundleUrl)};
  var THEME_KEY = "exoskeleton.standalone.theme";
  var ADV_KEY = "exoskeleton.cockpit.advanced";
  var LAYOUT_KEY = "exoskeleton.space.layout.v1";

${storageHelpers}

  ${computeHomeDecisionGate.toString()}

  ${classifyReviewCompareCard.toString()}

  ${renderReviewCompareCardHtml.toString()}

  ${resolvePreviewViewSelection.toString()}

  ${deriveMobileConnection.toString()}

  ${explicitHostReply.toString()}

  ${renderUiErrorHumanizerClientSnippet()}

${preViewSource}
${viewsSource}
${postViewSource}
${multiHarnessViewsSource}
${multiHarnessControllerSource}
  boot();
})();`;
}

function renderMultiHarnessControllerPatch() {
  return String.raw`
/* ==========================================================================
   MULTI-HARNESS LIVE STAGE CONTROLLER, SPLIT VIEW, PREVIEW LOOP,
   430px COMPACT BAR, REVISION-GUARDED DRAFTS & RESUME PROTECTION
   ========================================================================== */
state.openLiveSessions = [];
state.activeLiveSessionKey = "";
state.liveSessionCache = {};
state.liveMoreMenuSlot = "";
state.liveSyncTimer = null;
state.liveHistoryReqSeq = {};
state.expandedSessionHosts = state.expandedSessionHosts || {};
state.spaceCustomTabOrder = (typeof readJsonPref === "function" ? readJsonPref("exo_space_custom_tab_order_v1", {}) : {}) || {};
state.splitView = {
  open: false,
  kind: "rooms",
  sessionKey: "",
  ratio: 50,
  previewWorkspaceDir: "",
  previewVersionId: "",
  previewLabel: ""
};
state.recentPreviews = [];
state.recentPreviewsLoading = false;
state.recentPreviewsFetchedAt = 0;
state.lastResumeProbeMs = 0;
state.multiHarnessEventsBound = false;
state.workflowOverview = {
  definitions: [],
  runs: [],
  definitionCount: 0,
  runCount: 0,
  activeRunCount: 0,
  waitingHumanCount: 0,
  loaded: false,
  loading: false,
  error: ""
};
state.workflowScope = "all";
state.workflowStartOpenId = "";
state.workflowBranchOpenId = "";
state.workflowPendingActionKey = "";
state.workflowConfirmRollbackKey = "";
state.workflowGoalDrafts = {};
state.workflowBranchDrafts = {};
state.workflowFeedbackDrafts = {};
state.workflowExpandedRounds = {};
state.workflowLaunchHostByDef = {};
state.workflowFetchSeq = 0;
state.workflowSseTimer = null;

/* ===== 1. Friendly Error Sanitizer (Never Show Raw Code Params or English Errors) ===== */
var _baseShowToast = showToast;
function sanitizeUserFacingToast(rawMsg) {
  var msg = String(rawMsg == null ? "" : rawMsg).trim();
  if (!msg) return "";
  if (/(?:Failed to fetch|Load failed|NetworkError|ECONNREFUSED|ETIMEDOUT|AbortError|TypeError:|SyntaxError:|ReferenceError:|Unexpected token)/i.test(msg)) {
    return "本地连接暂时波动，正在静默重连…";
  }
  var humanized = typeof humanizeUiError === "function" ? humanizeUiError(msg) : msg;
  var clean = typeof sanitizePlainCopy === "function" ? sanitizePlainCopy(humanized) : humanized;
  if (clean !== msg && typeof console !== "undefined" && typeof console.warn === "function") {
    try { console.warn("[exoskeleton-ui] raw notice:", msg); } catch (_e) {}
  }
  return clean;
}
showToast = function (msg) {
  var clean = sanitizeUserFacingToast(msg);
  if (!clean) return;
  _baseShowToast(clean);
};

/* ===== 2. Hot-Reload & Refresh Input Protection (Real isUserEditingInput) ===== */
isUserEditingInput = function () {
  if (state.isComposing) return true;
  if (state.roomsDraftDirty === true) return true;
  if (document.querySelector && document.querySelector(".modal-backdrop.open")) return true;
  var bKeys = Object.keys(draftBindings || {});
  for (var i = 0; i < bKeys.length; i += 1) {
    if (draftBindings[bKeys[i]] && draftBindings[bKeys[i]].isComposing) return true;
  }
  var active = document.activeElement;
  if (!active) return false;
  var tag = String(active.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(active.isContentEditable);
};

shouldDeferAutoReload = function () {
  return isUserEditingInput();
};

/* ===== 3. Revision-Guarded Cross-Window Shared Drafts ===== */
function normalizeDraftRevision(val) {
  var n = Number(val);
  return isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

pushDraftScopeToServer = function (scopeKey) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return Promise.resolve({ ok: false, skipped: true });
  var rec = getLocalDraftRecord(cleanKey);
  if (!rec.dirty) return Promise.resolve({ ok: true, skipped: true });
  var ts = Number(rec.updatedAt) || Number(rec.clearedAt) || Date.now();
  var rev = normalizeDraftRevision(rec.expectedRevision != null ? rec.expectedRevision : rec.revision);
  var isClear = !rec.text && !hasSubstantiveDraftMeta(rec.meta);
  if (isClear) {
    var delUrl = UI_DRAFT_ENDPOINT +
      "?scopeKey=" + encodeURIComponent(cleanKey) +
      "&updatedAt=" + encodeURIComponent(String(ts)) +
      "&clientId=" + encodeURIComponent(state.draftClientId) +
      (rev > 0 ? ("&revision=" + encodeURIComponent(String(rev)) + "&expectedRevision=" + encodeURIComponent(String(rev))) : "");
    var delBody = { scopeKey: cleanKey, updatedAt: ts, clientId: state.draftClientId };
    if (rev > 0) {
      delBody.revision = rev;
      delBody.expectedRevision = rev;
    }
    return draftFetchJson(delUrl, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(delBody)
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        var latest = getLocalDraftRecord(cleanKey);
        if (res.data.stale && res.data.draft && String(res.data.draft.text || "")) {
          // Another window already typed a newer revision -> adopt it, never delete!
          applyRemoteDraftToBinding(cleanKey, Object.assign({ cleared: false }, res.data.draft));
          return res;
        }
        var serverRev = normalizeDraftRevision(res.data.revision);
        if (Math.max(Number(latest.updatedAt) || 0, Number(latest.clearedAt) || 0) <= ts) {
          setLocalDraftRecord(cleanKey, {
            dirty: false,
            expectedRevision: undefined,
            revision: serverRev > 0 ? serverRev : normalizeDraftRevision(latest.revision)
          });
        }
      }
      return res;
    });
  }
  return draftFetchJson(UI_DRAFT_ENDPOINT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scopeKey: cleanKey,
      text: String(rec.text || ""),
      updatedAt: ts,
      clientId: state.draftClientId,
      revision: rev > 0 ? rev : undefined,
      meta: rec.meta
    })
  }).then(function (res) {
    if (!res.ok || !res.data || res.data.ok === false) return res;
    var latest = getLocalDraftRecord(cleanKey);
    var latestTs = Math.max(Number(latest.updatedAt) || 0, Number(latest.clearedAt) || 0);
    var respDraft = res.data.draft || null;
    var respRev = normalizeDraftRevision((respDraft && respDraft.revision) || res.data.revision);
    if (res.data.stale && respDraft && Number(respDraft.updatedAt) > latestTs) {
      applyRemoteDraftToBinding(cleanKey, Object.assign({ cleared: false }, respDraft));
    } else if (res.data.stale && res.data.cleared && Number(res.data.clearedAt || 0) > latestTs) {
      applyRemoteDraftToBinding(cleanKey, {
        scopeKey: cleanKey,
        text: "",
        cleared: true,
        updatedAt: Number(res.data.clearedAt),
        revision: respRev
      });
    } else if (latestTs <= ts) {
      setLocalDraftRecord(cleanKey, {
        dirty: false,
        revision: respRev > 0 ? respRev : normalizeDraftRevision(latest.revision)
      });
    }
    return res;
  });
};

var _baseApplyRemoteDraft = applyRemoteDraftToBinding;
applyRemoteDraftToBinding = function (scopeKey, payload) {
  var ok = _baseApplyRemoteDraft(scopeKey, payload);
  if (ok && payload && normalizeDraftRevision(payload.revision) > 0) {
    setLocalDraftRecord(scopeKey, { revision: normalizeDraftRevision(payload.revision) });
  }
  return ok;
};

var _baseHandleIncomingDraftSse = handleIncomingDraftSse;
handleIncomingDraftSse = function (payload) {
  if (!payload || typeof payload !== "object") return;
  var scopeKey = String(payload.scopeKey || "").trim();
  if (!scopeKey) return;
  if (payload.clientId && payload.clientId === state.draftClientId) {
    if (normalizeDraftRevision(payload.revision) > 0) {
      var selfRec = getLocalDraftRecord(scopeKey);
      if (normalizeDraftRevision(payload.revision) > normalizeDraftRevision(selfRec.revision)) {
        setLocalDraftRecord(scopeKey, { revision: normalizeDraftRevision(payload.revision) });
      }
    }
    return;
  }
  var local = getLocalDraftRecord(scopeKey);
  var localRev = normalizeDraftRevision(local.revision);
  var incRev = normalizeDraftRevision(payload.revision);
  if (payload.cleared === true && localRev > 0 && incRev > 0 && incRev < localRev) {
    return;
  }
  _baseHandleIncomingDraftSse(payload);
};

clearUnifiedDraft = function (scopeKey, expectedRevision, expectedText) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return Promise.resolve({ ok: true, skipped: true });
  var curRec = getLocalDraftRecord(cleanKey);
  var curRev = normalizeDraftRevision(curRec.revision);
  var expRev = normalizeDraftRevision(expectedRevision);
  // Revision guard: if another window already updated the draft to a newer revision or different new text, never wipe it!
  if (expRev > 0 && curRev > expRev) {
    return Promise.resolve({ ok: true, skipped: true, reason: "revision_advanced" });
  }
  if (typeof expectedText === "string" && curRec.text && curRec.text !== expectedText) {
    return Promise.resolve({ ok: true, skipped: true, reason: "text_changed" });
  }
  var entry = draftBindings[cleanKey];
  if (entry && entry.localTimer) { clearTimeout(entry.localTimer); entry.localTimer = null; }
  if (entry && entry.remoteTimer) { clearTimeout(entry.remoteTimer); entry.remoteTimer = null; }
  if (entry) entry.pendingRemote = null;
  var ts = nextDraftTimestamp(cleanKey);
  setLocalDraftRecord(cleanKey, {
    text: "",
    updatedAt: 0,
    clearedAt: ts,
    dirty: true,
    expectedRevision: expRev > 0 ? expRev : curRev,
    meta: undefined
  });
  return pushDraftScopeToServer(cleanKey);
};

/* ===== 4. Live Session Helpers, 3s Chained Silent Sync & Messaging ===== */
function isUnknownRunState(val) {
  var s = String(val == null ? "" : val).trim().toUpperCase();
  return s === "RUN_STATE_UNKNOWN" || s === "UNKNOWN";
}

function classifyMetaRunSignal(meta) {
  if (!meta || typeof meta !== "object") {
    return { kind: "none", thinking: false, runState: "" };
  }
  var rs = typeof meta.runState === "string" ? meta.runState.trim() : "";
  var rsUp = rs.toUpperCase();
  var st = typeof meta.status === "string" ? meta.status.trim().toLowerCase() : "";
  if (
    meta.busy === true || meta.running === true || meta.thinking === true
    || st === "running" || rsUp === "RUN_STATE_RUNNING" || rsUp === "RUNNING"
  ) {
    return { kind: "running", thinking: true, runState: (rs && !isUnknownRunState(rs)) ? rs : "RUN_STATE_RUNNING" };
  }
  if (isUnknownRunState(rs) || st === "unknown") {
    return { kind: "unknown", thinking: false, runState: "RUN_STATE_UNKNOWN" };
  }
  if (
    meta.busy === false || meta.running === false || meta.thinking === false
    || st === "idle" || rsUp === "RUN_STATE_IDLE" || rsUp === "IDLE"
  ) {
    return { kind: "idle", thinking: false, runState: rs || "RUN_STATE_IDLE" };
  }
  if (rs) {
    return { kind: "other", thinking: false, runState: rs };
  }
  return { kind: "none", thinking: false, runState: "" };
}

function sanitizeUnknownStatusText(statusText, runState, thinking) {
  var s = typeof statusText === "string" ? statusText : "";
  if (!thinking && isUnknownRunState(runState)) {
    var trimmed = s.trim();
    if (trimmed === "待命中" || trimmed === "空闲") return "";
  }
  return s;
}

function makeLiveSessionKey(hostId, sessionId) {
  return String(hostId || "antigravity").trim().toLowerCase() + "::" + String(sessionId || "__new__").trim();
}

function getLiveSessionDraftKey(hostId, sessionId) {
  return "live:" + String(hostId || "antigravity").trim().toLowerCase() + ":" + String(sessionId || "__new__").trim();
}

var _baseIsHeartbeatSessionTitle = typeof isHeartbeatSessionTitle === "function"
  ? isHeartbeatSessionTitle
  : function () { return false; };

function isInternalNoiseSessionTitle(raw) {
  var t = String(raw || "").trim();
  if (!t) return false;
  if (_baseIsHeartbeatSessionTitle(t)) return true;
  return /^\[DSH\s*外骨骼工作台/i.test(t)
    || /^\[外骨骼跨会话直达/i.test(t)
    || /外部路由桥接上下文/i.test(t)
    || /\bworker\.relay\b/i.test(t)
    || /独立执行\s*\(/.test(t)
    || /内部路由桥接|心跳测试|heartbeat\s*test|smoke\s*probe|健康探针/i.test(t);
}

isHeartbeatSessionTitle = isInternalNoiseSessionTitle;

function findRegisteredSpaceByWorkspace(wsDir) {
  var targetWs = String(wsDir || "").trim();
  if (!targetWs) return null;
  var spaces = Array.isArray(state.spaces) ? state.spaces : [];
  for (var i = 0; i < spaces.length; i += 1) {
    var sp = spaces[i];
    if (sp && sp.workspaceDir && sameWorkspace(sp.workspaceDir, targetWs)) return sp;
  }
  return null;
}

function collectProjectScopedSessions(wsDir, displayName) {
  var targetWs = String(wsDir || (typeof getTargetWorkspaceDir === "function" ? getTargetWorkspaceDir() : "") || "").trim();
  var matchedSpace = findRegisteredSpaceByWorkspace(targetWs);
  var canonWs = (matchedSpace && matchedSpace.workspaceDir) ? String(matchedSpace.workspaceDir).trim() : targetWs;
  var targetBase = canonWs ? canonWs.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop().toLowerCase() : "";
  var canonDisp = matchedSpace
    ? String(matchedSpace.displayName || matchedSpace.name || "").trim()
    : String(displayName || "").trim();
  if (!canonDisp && canonWs && typeof cleanHumanWorkspaceName === "function") {
    canonDisp = cleanHumanWorkspaceName("", canonWs);
  }
  var dispLower = String(canonDisp || "").trim().toLowerCase();

  var kwList = [];
  var addKw = function (val) {
    var s = String(val || "").trim().toLowerCase();
    if (!s || s === "默认工作区" || s === "默认项目" || s === "总览" || s === "全员群") return;
    var isAsciiOnly = /^[\x00-\x7F]+$/.test(s);
    if (isAsciiOnly ? s.length < 3 : s.length < 2) return;
    if (kwList.indexOf(s) < 0) kwList.push(s);
  };
  addKw(targetBase);
  if (targetBase && /-v\d+$/i.test(targetBase)) {
    addKw(targetBase.replace(/-v\d+$/i, ""));
  }
  addKw(dispLower);
  if (targetBase.indexOf("dsh-workbench") >= 0 || dispLower.indexOf("外骨骼") >= 0) {
    addKw("外骨骼");
    addKw("dsh-workbench");
  }

  var hosts = typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : [];
  var matched = [];
  var others = [];
  var seenKeys = {};

  for (var hIdx = 0; hIdx < hosts.length; hIdx += 1) {
    var h = hosts[hIdx];
    if (!h || h.isMobile || h.isWebAi) continue;
    var list = Array.isArray(h.sessions) ? h.sessions : [];
    for (var sIdx = 0; sIdx < list.length; sIdx += 1) {
      var s = list[sIdx];
      if (!s) continue;
      var sid = String(s.sessionId || s.id || "").trim();
      if (!sid) continue;
      var dedupKey = String(h.hostId || "").toLowerCase() + "::" + sid;
      if (seenKeys[dedupKey]) continue;
      seenKeys[dedupKey] = true;

      var rawT = String(s.title || s.name || s.workspaceName || "").trim();
      if (isInternalNoiseSessionTitle(rawT)) continue;
      var title = typeof sanitizeSessionDisplayTitle === "function"
        ? sanitizeSessionDisplayTitle(rawT, h.hostId, s)
        : (rawT || h.label);
      if (isInternalNoiseSessionTitle(title)) continue;

      var sWs = String(s.workspaceDir || "").trim();
      var sWsLower = sWs.toLowerCase();
      var titleLower = String(title || "").toLowerCase();
      var preview = typeof extractSessionLastPreview === "function"
        ? extractSessionLastPreview(s)
        : String(s.lastMessagePreview || "").trim();

      var isMatch = false;
      if (canonWs && sWs && sameWorkspace(sWs, canonWs)) {
        isMatch = true;
      } else {
        var sessionRegSpace = sWs ? findRegisteredSpaceByWorkspace(sWs) : null;
        var belongsToOtherProject = Boolean(sessionRegSpace && (!canonWs || !sameWorkspace(sessionRegSpace.workspaceDir, canonWs)));
        if (!belongsToOtherProject && kwList.length > 0) {
          for (var ki = 0; ki < kwList.length; ki += 1) {
            var kw = kwList[ki];
            if ((sWsLower && sWsLower.indexOf(kw) >= 0) || titleLower.indexOf(kw) >= 0) {
              isMatch = true;
              break;
            }
          }
        }
      }

      var entry = {
        hostId: h.hostId,
        hostLabel: h.label || friendlyHostName(h.hostId, h.hostId),
        sessionId: sid,
        title: title,
        workspaceDir: sWs,
        preview: preview,
        busy: Boolean(s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING"),
        updatedAt: s.updatedAt || s.lastActiveAt || ""
      };
      if (isMatch) matched.push(entry);
      else others.push(entry);
    }
  }
  return { matched: matched, others: others };
}

getProjectMatchedSessionsList = collectProjectScopedSessions;
if (typeof window !== "undefined") {
  window.__exoCollectProjectSessions = collectProjectScopedSessions;
}

function findSessionMetaInHosts(hostId, sessionId) {
  var hId = String(hostId || "").trim().toLowerCase();
  var sid = String(sessionId || "").trim();
  var hosts = getUnifiedHostsList();
  for (var i = 0; i < hosts.length; i += 1) {
    var h = hosts[i];
    if (!h || h.hostId !== hId) continue;
    var list = Array.isArray(h.sessions) ? h.sessions : [];
    for (var j = 0; j < list.length; j += 1) {
      var s = list[j];
      if (s && String(s.sessionId || s.id || "") === sid) return s;
    }
  }
  return null;
}

function ensureLiveSessionCacheEntry(hostId, sessionId, hints) {
  var hId = String(hostId || "antigravity").trim().toLowerCase();
  var sid = String(sessionId || "__new__").trim();
  var key = makeLiveSessionKey(hId, sid);
  var info = hints && typeof hints === "object" ? hints : {};
  var meta = findSessionMetaInHosts(hId, sid);
  var metaWs = (meta && typeof meta.workspaceDir === "string") ? meta.workspaceDir.trim() : "";
  var infoWs = (info && typeof info.workspaceDir === "string") ? info.workspaceDir.trim() : "";
  var resolvedTitle = info.title
    || (meta ? sanitizeSessionDisplayTitle(meta.title || meta.name || "", hId, meta) : "")
    || (sid === "__new__" ? (friendlyHostName(hId, hId) + " · 新会话") : (friendlyHostName(hId, hId) + " · 实时会话"));
  // Existing sessions must ALWAYS prefer real host meta.workspaceDir and NEVER inherit caller project workspaceDir
  var resolvedWs = sid === "__new__" ? (infoWs || metaWs) : metaWs;
  var metaSig = classifyMetaRunSignal(meta);
  var initRunState = (meta && typeof meta.runState === "string" && meta.runState.trim())
    ? meta.runState.trim()
    : (metaSig.runState || (typeof info.runState === "string" ? info.runState.trim() : ""));
  var resolvedBusy = metaSig.kind === "running";
  var initTurnStatus = (meta && typeof meta.latestTurnStatus === "string") ? meta.latestTurnStatus.trim() : "";
  var initStatusText = resolvedBusy
    ? ((meta && typeof meta.statusText === "string") ? meta.statusText.trim() : "")
    : sanitizeUnknownStatusText((meta && meta.statusText) || "", initRunState, false);
  var existing = state.liveSessionCache[key];
  if (!existing) {
    existing = {
      key: key,
      hostId: hId,
      sessionId: sid,
      title: resolvedTitle,
      workspaceDir: resolvedWs,
      messages: [],
      fingerprint: "init",
      loading: sid !== "__new__",
      fetchingLatest: false,
      loadingEarlier: false,
      hasLoadedEarlier: false,
      preserveEarlierScroll: false,
      nextCursor: "",
      error: "",
      notice: "",
      thinking: resolvedBusy,
      runState: initRunState,
      statusText: initStatusText,
      latestTurnStatus: resolvedBusy ? "" : initTurnStatus,
      model: "",
      relayMode: "direct",
      handoffTitle: "",
      attachments: [],
      uploadingCount: 0,
      sending: false,
      hasNewBelow: false,
      forceScrollBottom: true,
      stickBottom: true,
      lastFetchedAt: 0
    };
    state.liveSessionCache[key] = existing;
  } else {
    if (info.title && (!existing.title || existing.title.indexOf("实时会话") >= 0)) existing.title = info.title;
    if (sid === "__new__") {
      if (infoWs) existing.workspaceDir = infoWs;
    } else if (metaWs) {
      // Calibrate cached workspaceDir from real host metadata to prevent stale cwd conflicts
      existing.workspaceDir = metaWs;
    }
    if (typeof existing.latestTurnStatus !== "string") existing.latestTurnStatus = "";
    if (typeof existing.hasLoadedEarlier !== "boolean") existing.hasLoadedEarlier = false;
    if (typeof existing.fetchingLatest !== "boolean") existing.fetchingLatest = false;
    if (typeof existing.stickBottom !== "boolean") existing.stickBottom = true;
    if (typeof existing.preserveEarlierScroll !== "boolean") existing.preserveEarlierScroll = false;
    if (meta) {
      var wasThinking = Boolean(existing.thinking);
      var metaHasStatus = typeof meta.statusText === "string";
      var metaStatusClean = metaHasStatus ? meta.statusText.trim() : "";
      var metaHasTurnStatus = typeof meta.latestTurnStatus === "string";
      var metaTurnStatusClean = metaHasTurnStatus ? meta.latestTurnStatus.trim() : "";
      if (metaSig.kind === "running") {
        existing.thinking = true;
        existing.runState = metaSig.runState;
        if (!wasThinking) {
          existing.latestTurnStatus = "";
          existing.statusText = metaStatusClean;
        } else if (metaStatusClean) {
          existing.statusText = metaStatusClean;
        }
      } else if (metaSig.kind === "idle" || metaSig.kind === "other") {
        existing.thinking = false;
        existing.runState = metaSig.runState;
        if (metaHasTurnStatus) existing.latestTurnStatus = metaTurnStatusClean;
        else if (wasThinking) existing.latestTurnStatus = "";
        if (metaHasStatus) {
          existing.statusText = sanitizeUnknownStatusText(meta.statusText, existing.runState, false);
        } else if (wasThinking) {
          existing.statusText = "";
        }
      } else if (metaSig.kind === "unknown") {
        // Never overwrite an active/running session down to idle when meta only reports RUN_STATE_UNKNOWN
        if (!existing.thinking) {
          existing.runState = "RUN_STATE_UNKNOWN";
          if (metaHasTurnStatus) existing.latestTurnStatus = metaTurnStatusClean;
          if (metaHasStatus) {
            var nextUnkStatus = sanitizeUnknownStatusText(meta.statusText, existing.runState, false);
            if (nextUnkStatus) existing.statusText = nextUnkStatus;
            else if (existing.statusText === "待命中" || existing.statusText === "空闲") existing.statusText = "";
          }
        }
      } else if (metaHasStatus || metaHasTurnStatus) {
        if (metaHasTurnStatus && metaTurnStatusClean) existing.latestTurnStatus = metaTurnStatusClean;
        if (metaStatusClean) {
          var nextMetaStatus = sanitizeUnknownStatusText(meta.statusText, existing.runState, existing.thinking);
          if (nextMetaStatus) existing.statusText = nextMetaStatus;
        }
      }
    }
  }
  return existing;
}

function registerLiveSessionDraftBinding(slotId, entry) {
  if (!entry) return;
  var scopeKey = getLiveSessionDraftKey(entry.hostId, entry.sessionId);
  registerDraftBinding(scopeKey, {
    getInput: function () {
      return document.querySelector('[data-live-input="' + slotId + '"]');
    },
    getMeta: function () {
      var meta = { relayMode: entry.relayMode || "direct" };
      if (entry.handoffTitle) meta.title = entry.handoffTitle;
      if (Array.isArray(entry.attachments) && entry.attachments.length > 0) meta.attachments = entry.attachments.slice();
      return meta;
    },
    apply: function (text, meta) {
      var inp = document.querySelector('[data-live-input="' + slotId + '"]');
      if (inp && inp.value !== text) {
        inp.value = text;
        autoResizeLiveTextarea(inp);
      }
      if (meta && typeof meta === "object" && Array.isArray(meta.attachments)) {
        entry.attachments = meta.attachments.filter(Boolean);
        renderVisibleLivePanes();
      }
    }
  });
  reconcileDraftScope(scopeKey);
}

function autoResizeLiveTextarea(ta) {
  if (!ta || !ta.style) return;
  try {
    ta.style.height = "auto";
    ta.style.height = Math.min(150, Math.max(28, ta.scrollHeight || 28)) + "px";
  } catch (e) {}
}

function alignProjectForSession(entry) {
  if (!entry || !entry.workspaceDir) return;
  var targetWs = String(entry.workspaceDir).trim();
  if (!targetWs) return;
  var matchedSpace = findRegisteredSpaceByWorkspace(targetWs);
  // Only align global project context when the session belongs to a registered project space.
  // Never overwrite selectedWorkspaceDir or activeSpaceId with external/ad-hoc directories!
  if (!matchedSpace) return;
  var changed = false;
  if (matchedSpace.spaceId && state.activeSpaceId !== matchedSpace.spaceId) {
    state.activeSpaceId = matchedSpace.spaceId;
    changed = true;
  }
  var canonicalWs = String(matchedSpace.workspaceDir || targetWs).trim();
  if (canonicalWs && !sameWorkspace(canonicalWs, state.selectedWorkspaceDir)) {
    state.selectedWorkspaceDir = canonicalWs;
    changed = true;
  }
  if (changed) {
    if (typeof renderWorkspaceSelector === "function") renderWorkspaceSelector();
    if (typeof renderSidebarSpaces === "function") renderSidebarSpaces();
    if (typeof renderSpaceTabsBar === "function") renderSpaceTabsBar();
  }
}

function syncOpenLiveTabWorkspace(sessionKey, nextWs) {
  var ws = String(nextWs || "").trim();
  var changed = false;
  for (var i = 0; i < state.openLiveSessions.length; i += 1) {
    if (state.openLiveSessions[i] && state.openLiveSessions[i].key === sessionKey && state.openLiveSessions[i].workspaceDir !== ws) {
      state.openLiveSessions[i].workspaceDir = ws;
      changed = true;
    }
  }
  if (changed) renderSpaceTabsBar();
}

function openLiveSession(hostId, sessionId, opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var hId = String(hostId || "antigravity").trim().toLowerCase();
  var sid = String(sessionId || "__new__").trim();
  var originWs = typeof getTargetWorkspaceDir === "function" ? String(getTargetWorkspaceDir() || "").trim() : "";
  var entry = ensureLiveSessionCacheEntry(hId, sid, cfg);
  var key = entry.key;

  // Always snap primary slot to bottom on open/switch before rendering (without disturbing split pane scroll)
  if (typeof getLiveSlotScrollState === "function") {
    var priSs = getLiveSlotScrollState(entry, "primary");
    if (priSs) {
      priSs.forceScrollBottom = true;
      priSs.stickBottom = true;
      priSs.hasNewBelow = false;
    }
  }
  entry.forceScrollBottom = true;
  entry.stickBottom = true;
  entry.hasNewBelow = false;

  var existingTab = null;
  for (var ti = 0; ti < state.openLiveSessions.length; ti += 1) {
    if (state.openLiveSessions[ti] && state.openLiveSessions[ti].key === key) {
      existingTab = state.openLiveSessions[ti];
      break;
    }
  }
  if (!existingTab) {
    state.openLiveSessions.push({
      key: key,
      hostId: hId,
      sessionId: sid,
      title: entry.title,
      workspaceDir: entry.workspaceDir || "",
      originWorkspaceDir: originWs
    });
    if (state.openLiveSessions.length > 8) state.openLiveSessions.shift();
  } else {
    existingTab.title = entry.title;
    existingTab.workspaceDir = entry.workspaceDir || "";
    if (!existingTab.originWorkspaceDir && originWs) existingTab.originWorkspaceDir = originWs;
  }
  state.activeLiveSessionKey = key;
  state.liveMoreMenuSlot = "";
  if (state.peekMode === "session") closeSidePeek();
  alignProjectForSession(entry);
  setActiveView("live_session");
  renderLiveSessionPane("primary", $("liveSessionStage"));
  registerLiveSessionDraftBinding("primary", entry);
  renderSidebarSessions();
  renderSpaceTabsBar();
  if (sid !== "__new__") {
    fetchLiveSessionHistory(key, { silent: false, forceScrollBottom: true, targetSlot: "primary" });
  }
  scheduleLiveSyncTick();
}

function closeLiveSessionTab(key) {
  state.openLiveSessions = (state.openLiveSessions || []).filter(function (t) { return t && t.key !== key; });
  if (state.activeLiveSessionKey === key) {
    var next = state.openLiveSessions[state.openLiveSessions.length - 1] || null;
    if (next) {
      state.activeLiveSessionKey = next.key;
      renderLiveSessionPane("primary", $("liveSessionStage"));
      registerLiveSessionDraftBinding("primary", state.liveSessionCache[next.key]);
      fetchLiveSessionHistory(next.key, { silent: true });
    } else {
      state.activeLiveSessionKey = "";
      if (state.activeView === "live_session") setActiveView("home");
    }
  }
  renderSidebarSessions();
  renderSpaceTabsBar();
}

function computeLiveMessagesFingerprint(messages, thinking, statusText, runState, latestTurnStatus) {
  var list = Array.isArray(messages) ? messages : [];
  var rs = String(runState || "");
  var st = String(statusText || "");
  var lts = String(latestTurnStatus || "");
  if (list.length === 0) return "empty|" + (thinking ? 1 : 0) + "|" + st + "|" + rs + "|" + lts;
  var first = list[0] || {};
  var last = list[list.length - 1] || {};
  var prev = list.length > 1 ? (list[list.length - 2] || {}) : {};
  var transientSig = [];
  for (var ti = 0; ti < list.length; ti += 1) {
    var tm = list[ti];
    if (!tm) continue;
    if (tm.optimistic || tm.failedSend) {
      transientSig.push(
        String(tm.optId || tm.id || ti) + ":" +
        (tm.optimistic ? "o" : "") +
        (tm.failedSend ? ("f" + (tm.unknownDelivery ? "u" : "e")) : "")
      );
    }
  }
  return [
    list.length,
    String(first.id || first.messageId || first.seq || ""),
    String(last.id || last.messageId || last.seq || ""),
    String(last.at || last.timestamp || ""),
    String(last.text || last.content || "").length,
    String(last.text || last.content || "").slice(-40),
    String(prev.text || prev.content || "").length,
    transientSig.join(","),
    thinking ? 1 : 0,
    st,
    rs,
    lts
  ].join("::");
}

function getLiveMessageStableId(msg) {
  if (!msg || typeof msg !== "object") return "";
  var raw = msg.id != null ? msg.id : (msg.messageId != null ? msg.messageId : "");
  return String(raw || "").trim();
}

function getLiveMessageRawText(msg) {
  if (!msg || typeof msg !== "object") return "";
  var raw = msg.text != null ? msg.text : (msg.content != null ? msg.content : (msg.message != null ? msg.message : ""));
  return String(raw == null ? "" : raw);
}

function normalizeLiveOptText(raw) {
  return String(raw == null ? "" : raw).replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim();
}

function isLiveUserMessage(msg) {
  if (!msg || typeof msg !== "object") return false;
  var relay = msg.relayMeta && typeof msg.relayMeta === "object" ? msg.relayMeta : null;
  if ((relay && relay.isInternalRelay) || msg.isInternalRelay === true || msg.kind === "relay") return false;
  var role = String(msg.role || msg.senderRole || "").trim().toLowerCase();
  return role === "user" || role === "human" || role === "owner";
}

function filterPendingOptimisticMessages(existingMsgs, baseMerged) {
  var existing = Array.isArray(existingMsgs) ? existingMsgs : [];
  var merged = Array.isArray(baseMerged) ? baseMerged : [];
  var now = Date.now();
  var optimistics = [];
  for (var i = 0; i < existing.length; i += 1) {
    var em = existing[i];
    if (!em || !em.optimistic) continue;
    var age = now - (Number(em._createdMs) || 0);
    if (age > 25000) continue;
    optimistics.push(em);
  }
  if (optimistics.length === 0) return [];

  // Collect only real user messages (never assistant/system/relay/failed bubbles)
  var realUsers = [];
  for (var j = 0; j < merged.length; j += 1) {
    var rm = merged[j];
    if (!rm || rm.optimistic || rm.failedSend || !isLiveUserMessage(rm)) continue;
    realUsers.push({
      msg: rm,
      id: getLiveMessageStableId(rm),
      reqId: String(rm.requestId || rm.clientRequestId || "").trim(),
      delId: String(rm.deliveryId || "").trim(),
      norm: normalizeLiveOptText(getLiveMessageRawText(rm))
    });
  }

  var claimedReal = {};
  var confirmedOpt = {};

  // Pass 1: exact requestId / clientRequestId / deliveryId match against real user messages
  for (var p1 = 0; p1 < optimistics.length; p1 += 1) {
    var opt1 = optimistics[p1];
    var oReq = String(opt1.requestId || opt1.clientRequestId || "").trim();
    var oDel = String(opt1.deliveryId || "").trim();
    if (!oReq && !oDel) continue;
    for (var r1 = 0; r1 < realUsers.length; r1 += 1) {
      if (claimedReal[r1]) continue;
      var ru1 = realUsers[r1];
      var hitReq = Boolean(oReq && (ru1.reqId === oReq || ru1.id === oReq));
      var hitDel = Boolean(oDel && ru1.delId === oDel);
      if (hitReq || hitDel) {
        claimedReal[r1] = true;
        confirmedOpt[p1] = true;
        break;
      }
    }
  }

  // Pass 2: fallback for hosts without requestId/deliveryId on history messages.
  // Strictly requires: user role, full normalized text equality (no prefix truncation),
  // AND exclusion of baseline messages that already existed before this send.
  for (var p2 = 0; p2 < optimistics.length; p2 += 1) {
    if (confirmedOpt[p2]) continue;
    var opt2 = optimistics[p2];
    var normText = opt2._normText || normalizeLiveOptText(getLiveMessageRawText(opt2));
    var sentNormText = opt2._sentNormText || normText;
    if (!normText) continue;
    var bIds = (opt2._baselineIds && typeof opt2._baselineIds === "object") ? opt2._baselineIds : null;
    var bSameCnt = Number(opt2._baselineSameTextUserCount) || 0;

    var totalMatchingCount = 0;
    var newCandidateIdx = -1;
    var fallbackUnclaimedIdx = -1;
    for (var r2 = 0; r2 < realUsers.length; r2 += 1) {
      var ru2 = realUsers[r2];
      var textExact = Boolean(ru2.norm && (ru2.norm === normText || (sentNormText && ru2.norm === sentNormText)));
      if (!textExact) continue;
      totalMatchingCount += 1;
      if (claimedReal[r2]) continue;
      if (bIds && ru2.id && bIds[ru2.id]) continue;
      if (ru2.id && bIds && !bIds[ru2.id]) {
        if (newCandidateIdx < 0) newCandidateIdx = r2;
      } else if (fallbackUnclaimedIdx < 0) {
        fallbackUnclaimedIdx = r2;
      }
    }

    if (newCandidateIdx >= 0) {
      claimedReal[newCandidateIdx] = true;
      confirmedOpt[p2] = true;
    } else if (fallbackUnclaimedIdx >= 0 && totalMatchingCount > bSameCnt) {
      claimedReal[fallbackUnclaimedIdx] = true;
      confirmedOpt[p2] = true;
    }
  }

  var pending = [];
  for (var k = 0; k < optimistics.length; k += 1) {
    if (!confirmedOpt[k]) pending.push(optimistics[k]);
  }
  return pending;
}

function filterPreservedFailedSendMessages(existingMsgs, baseMerged) {
  var existing = Array.isArray(existingMsgs) ? existingMsgs : [];
  var merged = Array.isArray(baseMerged) ? baseMerged : [];
  var failedList = [];
  for (var i = 0; i < existing.length; i += 1) {
    var em = existing[i];
    if (!em || em.failedSend !== true) continue;
    failedList.push(em);
  }
  if (failedList.length === 0) return [];

  var realUsers = [];
  for (var j = 0; j < merged.length; j += 1) {
    var rm = merged[j];
    if (!rm || rm.optimistic || rm.failedSend || !isLiveUserMessage(rm)) continue;
    realUsers.push({
      id: getLiveMessageStableId(rm),
      reqId: String(rm.requestId || rm.clientRequestId || "").trim(),
      delId: String(rm.deliveryId || "").trim()
    });
  }

  var claimedReal = {};
  var kept = [];
  for (var f = 0; f < failedList.length; f += 1) {
    var fm = failedList[f];
    var fReq = String(fm.requestId || fm.clientRequestId || "").trim();
    var fDel = String(fm.deliveryId || "").trim();
    var delivered = false;
    if (fReq || fDel) {
      for (var r = 0; r < realUsers.length; r += 1) {
        if (claimedReal[r]) continue;
        var ru = realUsers[r];
        var hitReq = Boolean(fReq && (ru.reqId === fReq || ru.id === fReq));
        var hitDel = Boolean(fDel && ru.delId === fDel);
        if (hitReq || hitDel) {
          claimedReal[r] = true;
          delivered = true;
          break;
        }
      }
    }
    if (!delivered) kept.push(fm);
  }
  return kept;
}

function mergeLatestTransientTail(existingMsgs, optimisticPending, preservedFailed) {
  var existing = Array.isArray(existingMsgs) ? existingMsgs : [];
  var optList = Array.isArray(optimisticPending) ? optimisticPending : [];
  var failList = Array.isArray(preservedFailed) ? preservedFailed : [];
  if (optList.length === 0 && failList.length === 0) return [];
  if (failList.length === 0) return optList;
  if (optList.length === 0) return failList;
  var tail = [];
  for (var i = 0; i < existing.length; i += 1) {
    var m = existing[i];
    if (!m) continue;
    if (optList.indexOf(m) >= 0 || failList.indexOf(m) >= 0) tail.push(m);
  }
  return tail;
}

function isSameLiveMessageAnchor(a, b) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  var idA = getLiveMessageStableId(a);
  var idB = getLiveMessageStableId(b);
  if (idA && idB) return idA === idB;
  if (idA || idB) return false;
  var roleA = String(a.role || a.senderRole || "").trim().toLowerCase();
  var roleB = String(b.role || b.senderRole || "").trim().toLowerCase();
  var txtA = String(a.text != null ? a.text : (a.content != null ? a.content : (a.message || ""))).trim();
  var txtB = String(b.text != null ? b.text : (b.content != null ? b.content : (b.message || ""))).trim();
  return Boolean(txtA && txtB && roleA === roleB && txtA === txtB);
}

function mergeEarlierLiveMessages(olderMsgs, existingMsgs) {
  var older = Array.isArray(olderMsgs) ? olderMsgs : [];
  var existing = Array.isArray(existingMsgs) ? existingMsgs : [];
  var seenIds = {};
  for (var i = 0; i < existing.length; i += 1) {
    var eid = getLiveMessageStableId(existing[i]);
    if (eid) seenIds[eid] = true;
  }
  var prefix = [];
  for (var j = 0; j < older.length; j += 1) {
    var m = older[j];
    if (!m) continue;
    var mid = getLiveMessageStableId(m);
    if (mid) {
      if (seenIds[mid]) continue;
      seenIds[mid] = true;
    }
    prefix.push(m);
  }
  return prefix.concat(existing);
}

function mergeLatestWithEarlierLiveMessages(existingMsgs, rawMsgs) {
  var existing = Array.isArray(existingMsgs) ? existingMsgs : [];
  var latest = Array.isArray(rawMsgs) ? rawMsgs : [];
  var existingReal = existing.filter(function (m) { return Boolean(m && !m.optimistic && !m.failedSend); });
  if (existingReal.length === 0 || latest.length === 0) return latest.slice();

  var firstLatest = latest[0];
  var firstId = getLiveMessageStableId(firstLatest);
  var anchorIdx = -1;
  if (firstId) {
    for (var i = 0; i < existingReal.length; i += 1) {
      if (getLiveMessageStableId(existingReal[i]) === firstId) {
        anchorIdx = i;
        break;
      }
    }
  }
  if (anchorIdx < 0) {
    for (var j = 0; j < existingReal.length; j += 1) {
      if (isSameLiveMessageAnchor(existingReal[j], firstLatest)) {
        anchorIdx = j;
        break;
      }
    }
  }

  var latestIds = {};
  for (var k = 0; k < latest.length; k += 1) {
    var lid = getLiveMessageStableId(latest[k]);
    if (lid) latestIds[lid] = true;
  }

  if (anchorIdx > 0) {
    var earlierPrefix = [];
    var seenPrefixIds = {};
    for (var p = 0; p < anchorIdx; p += 1) {
      var pm = existingReal[p];
      var pid = getLiveMessageStableId(pm);
      if (pid) {
        if (latestIds[pid] || seenPrefixIds[pid]) continue;
        seenPrefixIds[pid] = true;
      }
      earlierPrefix.push(pm);
    }
    return earlierPrefix.concat(latest);
  }

  if (anchorIdx === 0) {
    if (latest.length < existingReal.length) {
      var isStrictPrefix = true;
      for (var t = 0; t < latest.length; t += 1) {
        if (!isSameLiveMessageAnchor(existingReal[t], latest[t])) {
          isStrictPrefix = false;
          break;
        }
      }
      if (isStrictPrefix) {
        var tail = [];
        for (var r = latest.length; r < existingReal.length; r += 1) {
          var rm = existingReal[r];
          var rid = getLiveMessageStableId(rm);
          if (rid && latestIds[rid]) continue;
          tail.push(rm);
        }
        return latest.concat(tail);
      }
    }
    return latest.slice();
  }

  // Latest page did not hit an anchor in existing history: preserve non-duplicate older items ahead of latest
  var preserved = [];
  var seenOldIds = {};
  for (var u = 0; u < existingReal.length; u += 1) {
    var om = existingReal[u];
    var oid = getLiveMessageStableId(om);
    if (oid) {
      if (latestIds[oid] || seenOldIds[oid]) continue;
      seenOldIds[oid] = true;
    } else if (latest.some(function (lm) { return isSameLiveMessageAnchor(om, lm); })) {
      continue;
    }
    preserved.push(om);
  }
  return preserved.concat(latest);
}

function fetchLiveSessionHistory(sessionKey, opts) {
  var entry = state.liveSessionCache[sessionKey];
  if (!entry || !entry.sessionId || entry.sessionId === "__new__") return Promise.resolve();
  var cfg = opts && typeof opts === "object" ? opts : {};
  var isCursorPage = Boolean(cfg.cursor);
  if (cfg.silent === true && !isCursorPage && entry.fetchingLatest) return Promise.resolve();
  var seqKey = sessionKey + (isCursorPage ? "::earlier" : "::latest");
  var seq = (state.liveHistoryReqSeq[seqKey] || 0) + 1;
  state.liveHistoryReqSeq[seqKey] = seq;
  var reqTargetSlot = cfg.targetSlot === "split" ? "split" : (cfg.targetSlot === "primary" ? "primary" : "");
  var startManualRev = { primary: 0, split: 0 };
  if (typeof getLiveSlotScrollState === "function") {
    var pInit = getLiveSlotScrollState(entry, "primary");
    var sInit = getLiveSlotScrollState(entry, "split");
    if (pInit) startManualRev.primary = pInit.manualScrollRev || 0;
    if (sInit) startManualRev.split = sInit.manualScrollRev || 0;
  }
  if (!isCursorPage) {
    entry.fetchingLatest = true;
    if (!cfg.silent && entry.messages.length === 0) {
      entry.loading = true;
      entry.error = "";
      renderVisibleLivePanes();
    }
  }

  var qs = "hostId=" + encodeURIComponent(entry.hostId) +
    "&sessionId=" + encodeURIComponent(entry.sessionId) +
    "&limit=40";
  if (entry.workspaceDir) qs += "&workspaceDir=" + encodeURIComponent(entry.workspaceDir);
  if (isCursorPage) qs += "&cursor=" + encodeURIComponent(String(cfg.cursor));
  var url = API + "/sessions/history?" + qs;

  if (isCursorPage) {
    entry.loadingEarlier = true;
    renderVisibleLivePanes();
  }

  return fetchJson(url, { timeoutMs: 18000 }).then(function (res) {
    if (state.liveHistoryReqSeq[seqKey] !== seq) return;
    if (isCursorPage) entry.loadingEarlier = false;
    else {
      entry.loading = false;
      entry.fetchingLatest = false;
    }
    entry.lastFetchedAt = Date.now();
    var d = res && res.data && typeof res.data === "object" ? res.data : null;

    if (!res || !res.ok || !d || d.ok === false) {
      if (res && res.status === 404) {
        entry.error = "实时会话历史接口正在就绪中，发送消息后将在此展示对话。";
      } else if (entry.messages.length === 0) {
        var rawErr = String((d && (d.error || d.message)) || (res && res.error) || "").trim();
        var isTimeout = Boolean(
          (res && (res.timedOut === true || res.status === 0 || res.status === 408 || res.status === 504))
          || /(?:timeout|timed?\s*out|abort|超时)/i.test(rawErr)
        );
        entry.error = isTimeout
          ? "拉取实时对话超时，请稍候或点击重新加载"
          : (sanitizePlainCopy(rawErr) || "暂未能读取到该会话的历史消息，请稍候或点击重新加载");
      }
      renderVisibleLivePanes();
      return;
    }

    var rawMsgs = Array.isArray(d.messages)
      ? d.messages
      : (Array.isArray(d.items) ? d.items : (Array.isArray(d.history) ? d.history : []));
    var respNextCursor = typeof d.nextCursor === "string" ? d.nextCursor.trim() : "";

    var merged;
    if (isCursorPage) {
      merged = mergeEarlierLiveMessages(rawMsgs, entry.messages || []);
      entry.nextCursor = respNextCursor;
      entry.hasLoadedEarlier = true;
    } else {
      var baseMerged = (entry.hasLoadedEarlier && Array.isArray(entry.messages) && entry.messages.length > 0 && rawMsgs.length > 0)
        ? mergeLatestWithEarlierLiveMessages(entry.messages, rawMsgs)
        : rawMsgs.slice();
      var optimisticPending = filterPendingOptimisticMessages(entry.messages, baseMerged);
      var preservedFailed = filterPreservedFailedSendMessages(entry.messages, baseMerged);
      var transientTail = mergeLatestTransientTail(entry.messages, optimisticPending, preservedFailed);
      merged = baseMerged.concat(transientTail);
      if (!entry.hasLoadedEarlier && !entry.loadingEarlier) {
        entry.nextCursor = respNextCursor;
      }
    }
    if (typeof d.title === "string" && d.title.trim() && !isNoiseDisplayName(d.title)) {
      entry.title = sanitizeSessionDisplayTitle(d.title, entry.hostId, d);
      syncOpenLiveTabTitle(sessionKey, entry.title);
    }
    if (typeof d.workspaceDir === "string" && d.workspaceDir.trim()) {
      entry.workspaceDir = d.workspaceDir.trim();
      syncOpenLiveTabWorkspace(sessionKey, entry.workspaceDir);
      if (state.activeView === "live_session" && state.activeLiveSessionKey === sessionKey) {
        alignProjectForSession(entry);
      }
    }
    entry.error = "";
    if (!isCursorPage) {
      entry.notice = typeof d.notice === "string" ? d.notice.trim() : "";
      var meta = findSessionMetaInHosts(entry.hostId, entry.sessionId);
      var metaSig = classifyMetaRunSignal(meta);
      var dRunState = typeof d.runState === "string" ? d.runState.trim() : "";
      var dRunStateUp = dRunState.toUpperCase();
      var dStatus = typeof d.status === "string" ? d.status.trim().toLowerCase() : "";
      var hasExplicitBool = typeof d.thinking === "boolean" || typeof d.busy === "boolean" || typeof d.running === "boolean";
      var explicitBoolTrue = d.thinking === true || d.busy === true || d.running === true;
      var explicitBoolFalse = hasExplicitBool && !explicitBoolTrue;
      var dIsUnknown = isUnknownRunState(dRunState) || dStatus === "unknown";
      var dIsExplicitRunning = explicitBoolTrue || dStatus === "running" || dRunStateUp === "RUN_STATE_RUNNING" || dRunStateUp === "RUNNING";
      var dIsExplicitIdle = !dIsExplicitRunning && !dIsUnknown && (
        explicitBoolFalse || dStatus === "idle" || dRunStateUp === "RUN_STATE_IDLE" || dRunStateUp === "IDLE"
      );
      var dHasExplicitOther = !dIsExplicitRunning && !dIsExplicitIdle && !dIsUnknown && (dRunState !== "" || dStatus !== "");
      var dHasStatusText = typeof d.statusText === "string";
      var dStatusTextClean = dHasStatusText ? d.statusText.trim() : "";
      var dHasTurnStatus = typeof d.latestTurnStatus === "string";
      var dTurnStatusClean = dHasTurnStatus ? d.latestTurnStatus.trim() : "";
      var metaStatusClean = (meta && typeof meta.statusText === "string") ? meta.statusText.trim() : "";

      if (dIsExplicitRunning) {
        entry.thinking = true;
        entry.runState = (dRunState && !isUnknownRunState(dRunState)) ? dRunState : "RUN_STATE_RUNNING";
        entry.latestTurnStatus = dTurnStatusClean;
        entry.statusText = dStatusTextClean
          ? dStatusTextClean
          : (metaSig.kind === "running" && metaStatusClean ? metaStatusClean : "");
      } else if (dIsExplicitIdle || dHasExplicitOther) {
        entry.thinking = false;
        entry.runState = dIsExplicitIdle ? (dRunState || "RUN_STATE_IDLE") : (dRunState || dStatus);
        entry.latestTurnStatus = dTurnStatusClean;
        entry.statusText = dHasStatusText ? sanitizeUnknownStatusText(d.statusText, entry.runState, false) : "";
      } else if (dIsUnknown) {
        // Unknown history status must NEVER overwrite an active meta or entry running state as confirmed idle.
        if (metaSig.kind === "running") {
          var wasRunningOnUnk = Boolean(entry.thinking);
          entry.thinking = true;
          entry.runState = metaSig.runState || "RUN_STATE_RUNNING";
          if (!wasRunningOnUnk) {
            entry.latestTurnStatus = "";
            entry.statusText = metaStatusClean;
          }
        } else if (entry.thinking === true) {
          if (!entry.runState || entry.runState === "RUN_STATE_IDLE") entry.runState = "RUN_STATE_RUNNING";
        } else {
          entry.thinking = false;
          entry.runState = "RUN_STATE_UNKNOWN";
          if (dHasTurnStatus) entry.latestTurnStatus = dTurnStatusClean;
          var unkRawStatus = dHasStatusText ? d.statusText : (meta && typeof meta.statusText === "string" ? meta.statusText : "");
          entry.statusText = sanitizeUnknownStatusText(unkRawStatus, entry.runState, false);
        }
      } else {
        if (metaSig.kind === "running") {
          var wasRunningOnNone = Boolean(entry.thinking);
          entry.thinking = true;
          entry.runState = metaSig.runState || "RUN_STATE_RUNNING";
          if (dHasTurnStatus) entry.latestTurnStatus = dTurnStatusClean;
          else if (!wasRunningOnNone) entry.latestTurnStatus = "";
          if (dStatusTextClean) entry.statusText = dStatusTextClean;
          else if (metaStatusClean) entry.statusText = metaStatusClean;
          else if (!wasRunningOnNone) entry.statusText = "";
        } else if (metaSig.kind === "idle" || metaSig.kind === "other") {
          entry.thinking = false;
          entry.runState = metaSig.runState || (metaSig.kind === "idle" ? "RUN_STATE_IDLE" : "");
          entry.latestTurnStatus = dHasTurnStatus
            ? dTurnStatusClean
            : (meta && typeof meta.latestTurnStatus === "string" ? meta.latestTurnStatus.trim() : "");
          var metaRawStatus = dHasStatusText ? d.statusText : (meta && typeof meta.statusText === "string" ? meta.statusText : "");
          entry.statusText = sanitizeUnknownStatusText(metaRawStatus, entry.runState, false);
        } else if (metaSig.kind === "unknown") {
          if (!entry.thinking) {
            entry.runState = "RUN_STATE_UNKNOWN";
            if (dHasTurnStatus) entry.latestTurnStatus = dTurnStatusClean;
            var metaUnkStatus = dHasStatusText ? d.statusText : (meta && typeof meta.statusText === "string" ? meta.statusText : "");
            entry.statusText = sanitizeUnknownStatusText(metaUnkStatus, entry.runState, false);
          }
        } else {
          if (dHasTurnStatus) entry.latestTurnStatus = dTurnStatusClean;
          if (dHasStatusText) entry.statusText = sanitizeUnknownStatusText(d.statusText, entry.runState, entry.thinking);
        }
      }
    }

    var nextFp = computeLiveMessagesFingerprint(merged, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
    var changed = nextFp !== entry.fingerprint || entry.messages.length !== merged.length;
    entry.messages = merged;
    entry.fingerprint = nextFp;
    if (isCursorPage) {
      entry.stickBottom = false;
      entry.forceScrollBottom = false;
      entry.preserveEarlierScroll = true;
      if (typeof getLiveSlotScrollState === "function") {
        ["primary", "split"].forEach(function (sl) {
          var sSt = getLiveSlotScrollState(entry, sl);
          if (sSt) {
            sSt.stickBottom = false;
            sSt.forceScrollBottom = false;
            sSt.preserveEarlierScroll = true;
          }
        });
      }
    } else if (cfg.forceScrollBottom) {
      var slotsToCheck = reqTargetSlot ? [reqTargetSlot] : ["primary", "split"];
      for (var si = 0; si < slotsToCheck.length; si += 1) {
        var slName = slotsToCheck[si];
        var slSt = typeof getLiveSlotScrollState === "function" ? getLiveSlotScrollState(entry, slName) : null;
        if (slSt) {
          // Respect any manual upward scroll that happened while this history request was in flight
          var userScrolledDuringFetch = (slSt.manualScrollRev || 0) !== (startManualRev[slName] || 0) || slSt.stickBottom === false;
          if (!userScrolledDuringFetch) {
            slSt.forceScrollBottom = true;
            slSt.stickBottom = true;
            if (slName === "primary") {
              entry.forceScrollBottom = true;
              entry.stickBottom = true;
            }
          }
        }
      }
    }
    if (changed || !cfg.silent) {
      renderVisibleLivePanes();
    }
    syncSafetyStopVisibility();
  }).catch(function () {
    if (state.liveHistoryReqSeq[seqKey] !== seq) return;
    if (isCursorPage) entry.loadingEarlier = false;
    else {
      entry.loading = false;
      entry.fetchingLatest = false;
    }
    if (entry.messages.length === 0) {
      entry.error = "拉取实时对话超时，请稍候或点击重新加载";
    }
    renderVisibleLivePanes();
  });
}

function syncOpenLiveTabTitle(sessionKey, nextTitle) {
  var changed = false;
  for (var i = 0; i < state.openLiveSessions.length; i += 1) {
    if (state.openLiveSessions[i] && state.openLiveSessions[i].key === sessionKey && state.openLiveSessions[i].title !== nextTitle) {
      state.openLiveSessions[i].title = nextTitle;
      changed = true;
    }
  }
  if (changed) renderSpaceTabsBar();
}

function renderVisibleLivePanes() {
  if (state.activeView === "live_session") {
    renderLiveSessionPane("primary", $("liveSessionStage"));
  }
  if (state.splitView && state.splitView.open && state.splitView.kind === "session") {
    renderSplitPane();
  }
}

function getActiveVisibleLiveSessionKeys() {
  var keys = [];
  if (state.activeView === "live_session" && state.activeLiveSessionKey) {
    keys.push(state.activeLiveSessionKey);
  }
  if (state.splitView && state.splitView.open && state.splitView.kind === "session" && state.splitView.sessionKey) {
    if (keys.indexOf(state.splitView.sessionKey) < 0) keys.push(state.splitView.sessionKey);
  }
  return keys;
}

function scheduleLiveSyncTick() {
  if (state.liveSyncTimer) {
    clearTimeout(state.liveSyncTimer);
    state.liveSyncTimer = null;
  }
  var activeKeys = getActiveVisibleLiveSessionKeys();
  if (activeKeys.length === 0 || (typeof document !== "undefined" && document.hidden)) return;
  state.liveSyncTimer = setTimeout(function () {
    state.liveSyncTimer = null;
    var curKeys = getActiveVisibleLiveSessionKeys();
    if (curKeys.length === 0 || (typeof document !== "undefined" && document.hidden)) return;
    Promise.all(curKeys.map(function (k) { return fetchLiveSessionHistory(k, { silent: true }); })).then(function () {
      scheduleLiveSyncTick();
    }, function () {
      scheduleLiveSyncTick();
    });
  }, 3000);
}

function getLiveSessionEntryForSlot(slotId) {
  var key = slotId === "split" ? (state.splitView && state.splitView.sessionKey) : state.activeLiveSessionKey;
  return key && state.liveSessionCache ? state.liveSessionCache[key] : null;
}

// One sharing state per real host/session, including when both panes show it.
function liveSharingBars(entry) {
  return Array.from(document.querySelectorAll("[data-live-sharing]")).filter(function (bar) {
    return bar._liveEntry === entry;
  });
}

function liveSharingId(link) {
  return JSON.stringify([link.topicId, link.sourceId]);
}

function bindLiveSharing(entry, container) {
  if (!entry.hostId || !entry.sessionId || entry.sessionId === "__new__") return;
  if (!container || typeof container.querySelector !== "function") return;
  var bar = container.querySelector("[data-live-sharing]");
  if (!bar || bar._liveEntry === entry) return;
  bar._liveEntry = entry;
  var sharing = entry.liveSharing || (entry.liveSharing = { links: [], stops: new Map(), revision: 0 });
  if (liveSharingBars(entry).length === 1) {
    sharing.unknown = true;
    refreshLiveSharing(entry);
  }
  paintLiveSharing(entry);
}

function unbindLiveSharing(container) {
  if (!container || typeof container.querySelector !== "function") return;
  var bar = container.querySelector("[data-live-sharing]");
  if (bar) bar._liveEntry = null;
}

function liveSharingRequest(body) {
  return fetchJson("/api/exoskeleton/thought", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
  }).then(function (res) {
    return res.ok && res.data && res.data.ok === true ? res.data : null;
  });
}

function refreshLiveSharing(entry) {
  var sharing = entry.liveSharing;
  var revision = ++sharing.revision;
  var source = { hostId: entry.hostId, sessionId: entry.sessionId };
  return liveSharingRequest({ action: "sharing", source: source }).then(function (data) {
    if (sharing.revision !== revision) return;
    sharing.unknown = !(data && Array.isArray(data.links) && data.links.every(function (link) {
      return link && link.topicId && link.sourceId && typeof link.title === "string";
    }));
    if (!sharing.unknown) {
      sharing.links = data.links;
      sharing.stops.forEach(function (op, id) {
        if (!op.pending && !sharing.links.some(function (link) { return liveSharingId(link) === id; })) sharing.stops.delete(id);
      });
    }
    paintLiveSharing(entry);
  });
}

function stopLiveSharing(entry, link) {
  var sharing = entry.liveSharing;
  var id = liveSharingId(link);
  var op = sharing.stops.get(id) || { requestId: makeThoughtRequestId("sharing") };
  if (op.pending) return;
  op.pending = true;
  sharing.stops.set(id, op);
  sharing.revision++;
  paintLiveSharing(entry);
  return liveSharingRequest({
    action: "dialogue_stop", topicId: link.topicId, sourceId: link.sourceId, requestId: op.requestId
  }).then(function (data) {
    op.pending = false;
    if (data && data.sharingStopped === true && (!data.requestId || data.requestId === op.requestId)) sharing.stops.delete(id);
    // A receipt does not describe other links or a subsequent re-share.
    if (liveSharingBars(entry).length) return refreshLiveSharing(entry);
  });
}

function uploadLiveSessionFiles(slotId, fileList) {
  var entry = getLiveSessionEntryForSlot(slotId);
  if (!entry) return Promise.resolve([]);
  return uploadFilesToExoskeletonStore(fileList, {
    getExisting: function () { return Array.isArray(entry.attachments) ? entry.attachments : []; },
    getUploading: function () { return Math.max(0, Number(entry.uploadingCount) || 0); },
    deltaUploading: function (d) { entry.uploadingCount = Math.max(0, (Number(entry.uploadingCount) || 0) + d); },
    onAppend: function (att) {
      if (!Array.isArray(entry.attachments)) entry.attachments = [];
      entry.attachments.push(att);
      var inp = document.querySelector('[data-live-input="' + slotId + '"]');
      recordLocalInputDraft(getLiveSessionDraftKey(entry.hostId, entry.sessionId), inp ? inp.value : "", {
        relayMode: entry.relayMode || "direct",
        title: entry.handoffTitle || "",
        attachments: entry.attachments.slice()
      });
    },
    onUpdate: function () { renderVisibleLivePanes(); },
    onDone: function (items) { showToast("已添加 " + items.length + " 个附件"); }
  });
}

function sendLiveSessionMessage(slotId) {
  var entry = getLiveSessionEntryForSlot(slotId);
  if (!entry || entry.sending) return;
  if ((Number(entry.uploadingCount) || 0) > 0) {
    showToast("附件仍在上传中，请稍候…");
    return;
  }
  var inp = document.querySelector('[data-live-input="' + slotId + '"]');
  var titleEl = document.querySelector('[data-live-handoff-title="' + slotId + '"]');
  var rawText = inp ? String(inp.value || "").trim() : "";
  var sentAttachments = Array.isArray(entry.attachments) ? entry.attachments.slice() : [];
  var text = rawText || (sentAttachments.length > 0 ? "请查看附带的附件" : "");
  if (!text) return;

  var isHandoff = entry.relayMode === "handoff";
  var handoffTitle = titleEl ? String(titleEl.value || "").trim() : String(entry.handoffTitle || "").trim();
  var attBlock = isHandoff && sentAttachments.length > 0 && typeof formatAttachmentsReferenceBlock === "function"
    ? formatAttachmentsReferenceBlock(sentAttachments) : "";
  var finalMessage = attBlock ? (text + "\n\n" + attBlock) : text;
  var scopeKey = getLiveSessionDraftKey(entry.hostId, entry.sessionId);
  var draftBeforeSend = getLocalDraftRecord(scopeKey);
  var sendRevision = normalizeDraftRevision(draftBeforeSend.revision);
  var origRawVal = inp ? String(inp.value || "") : "";
  var fromHost = isEmbeddedHost() ? String(BOOT.embeddedHost) : "desktop-ui";
  var existing = entry.sessionId !== "__new__";
  var targetSessionKey = entry.key;
  var idemKey = "live-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  var optId = "opt-" + idemKey;

  var prevThinking = Boolean(entry.thinking);
  var prevRunState = String(entry.runState || "");
  var prevStatusText = String(entry.statusText || "");
  var prevTurnStatus = String(entry.latestTurnStatus || "");
  entry.sending = true;
  if (inp) {
    inp.value = "";
    autoResizeLiveTextarea(inp);
  }
  if (origRawVal && typeof recordLocalInputDraft === "function") {
    var curDraftBeforeClear = typeof getLocalDraftRecord === "function" ? getLocalDraftRecord(scopeKey) : null;
    if (curDraftBeforeClear && curDraftBeforeClear.text === origRawVal) {
      recordLocalInputDraft(scopeKey, "", undefined, { immediate: true, localOnly: true });
    }
  }
  entry.attachments = [];
  if (!isHandoff) {
    var normOptText = normalizeLiveOptText(text);
    var sentNormText = normalizeLiveOptText(finalMessage);
    var baselineIds = {};
    var baselineSameTextUserCount = 0;
    var existingSnapshot = Array.isArray(entry.messages) ? entry.messages : [];
    for (var bi = 0; bi < existingSnapshot.length; bi += 1) {
      var bm = existingSnapshot[bi];
      if (!bm || bm.optimistic || bm.failedSend) continue;
      var bid = getLiveMessageStableId(bm);
      if (bid) baselineIds[bid] = true;
      if (isLiveUserMessage(bm)) {
        var bNorm = normalizeLiveOptText(getLiveMessageRawText(bm));
        if (bNorm && (bNorm === normOptText || bNorm === sentNormText)) {
          baselineSameTextUserCount += 1;
        }
      }
    }
    entry.messages = existingSnapshot.concat([{
      id: optId,
      optId: optId,
      role: "user",
      text: text,
      rawInputText: origRawVal || text,
      attachments: sentAttachments,
      at: new Date().toISOString(),
      optimistic: true,
      requestId: idemKey,
      clientRequestId: idemKey,
      deliveryId: "",
      _normText: normOptText,
      _sentNormText: sentNormText,
      _baselineIds: baselineIds,
      _baselineSameTextUserCount: baselineSameTextUserCount,
      statusText: "发送中",
      _createdMs: Date.now()
    }]);
    entry.thinking = true;
    entry.runState = "RUN_STATE_RUNNING";
    entry.statusText = "";
    entry.latestTurnStatus = "";
    entry.forceScrollBottom = true;
    entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, "发送中", entry.runState, entry.latestTurnStatus);
  }
  renderVisibleLivePanes();

  var reqPromise;
  if (isHandoff) {
    var handoffPayload = {
      workspaceDir: entry.workspaceDir || getTargetWorkspaceDir() || undefined,
      fromHost: fromHost,
      targetHostId: entry.hostId,
      targetSessionId: existing ? entry.sessionId : undefined,
      title: handoffTitle || "交接便笺",
      message: finalMessage,
      idempotencyKey: idemKey
    };
    if (sentAttachments.length > 0) {
      var paths = sentAttachments.map(function (a) { return a && a.path ? String(a.path) : ""; }).filter(Boolean);
      if (paths.length > 0) handoffPayload.attachments = paths;
    }
    reqPromise = fetchJson("/api/exoskeleton/bus/handoff", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(handoffPayload),
      timeoutMs: 30000
    });
  } else {
    var sendPayload = {
      hostId: entry.hostId,
      targetHostId: entry.hostId,
      mode: existing ? "existing" : "new",
      sessionId: existing ? entry.sessionId : undefined,
      workspaceDir: entry.workspaceDir || getTargetWorkspaceDir() || undefined,
      fromHost: fromHost,
      message: finalMessage,
      text: finalMessage,
      waitForReply: false,
      requestId: idemKey,
      idempotencyKey: idemKey
    };
    if (sentAttachments.length > 0) sendPayload.attachments = sentAttachments;
    if (entry.model) {
      var sep = entry.model.indexOf("::");
      if (sep > 0) {
        sendPayload.provider = entry.model.slice(0, sep);
        sendPayload.model = entry.model.slice(sep + 2);
      } else {
        sendPayload.model = entry.model;
      }
    }
    reqPromise = fetchJson(API + "/sessions/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sendPayload),
      timeoutMs: 45000
    }).then(function (r) {
      if (r.status === 404) {
        return fetchJson("/api/exoskeleton/sessions/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sendPayload),
          timeoutMs: 45000
        });
      }
      return r;
    });
  }

  function handleSendFailure(resObj, dataObj) {
    entry.sending = false;
    var r = resObj && typeof resObj === "object" ? resObj : {};
    var d = dataObj && typeof dataObj === "object" ? dataObj : {};
    var status = typeof r.status === "number" ? r.status : 0;
    var rawErr = String((d && (d.error || d.message)) || r.error || "").trim();
    var isTimeout = Boolean(
      r.timedOut === true || status === 0 || status === 408 || status === 504
      || /(?:timeout|timed?\s*out|abort|超时)/i.test(rawErr)
    );
    var isExplicit4xx = Boolean(
      status >= 400 && status < 500 && status !== 408
      && !(d && (d.unknownDelivery === true || d.deliveryUnknown === true))
    );
    var unknownDelivery = !isExplicit4xx;
    var cleanErr = String(sanitizePlainCopy(rawErr) || "").trim();
    if (unknownDelivery && isTimeout) {
      cleanErr = "请求超时";
    } else if (unknownDelivery && /重试/.test(cleanErr)) {
      cleanErr = cleanErr.replace(/[，,。.\s]*请[^，,。.]*重试[。.]?/g, "").trim();
    }
    if (!cleanErr) {
      cleanErr = unknownDelivery
        ? (status >= 500 ? ("服务异常（" + status + "）") : "网络连接异常")
        : ("请求未被受理（" + status + "）");
    }
    if (cleanErr.length > 60) cleanErr = cleanErr.slice(0, 60) + "…";

    var stillVisibleInSlot = (slotId === "split")
      ? Boolean(state.splitView && state.splitView.open && state.splitView.kind === "session" && state.splitView.sessionKey === targetSessionKey)
      : (state.activeLiveSessionKey === targetSessionKey);
    var inDifferentMainView = slotId !== "split" && Boolean(state.activeView && state.activeView !== "live_session");
    var liveInp = (stillVisibleInSlot && typeof document !== "undefined" && document && typeof document.querySelector === "function")
      ? document.querySelector('[data-live-input="' + slotId + '"]')
      : null;
    var slotInputEmpty = Boolean(liveInp && !String(liveInp.value || ""));
    var sessTitle = String(entry.title || "").trim() || friendlyHostName(entry.hostId, entry.hostId);
    var titlePrefix = inDifferentMainView ? ("「" + sessTitle + "」") : "";

    entry.thinking = prevThinking;
    entry.runState = prevRunState;
    entry.statusText = prevStatusText;
    entry.latestTurnStatus = prevTurnStatus;

    // Case 1: Still on the same session and its composer is empty -> restore back into composer & drop optimistic bubble.
    if (stillVisibleInSlot && slotInputEmpty) {
      if (origRawVal) {
        liveInp.value = origRawVal;
        autoResizeLiveTextarea(liveInp);
        if (typeof recordLocalInputDraft === "function") {
          recordLocalInputDraft(scopeKey, origRawVal, {
            relayMode: entry.relayMode || "direct",
            title: entry.handoffTitle || "",
            attachments: sentAttachments.slice()
          }, { immediate: true, localOnly: true });
        }
      }
      if (!entry.attachments || entry.attachments.length === 0) {
        entry.attachments = sentAttachments.slice();
      }
      entry.messages = (entry.messages || []).filter(function (m) {
        if (!m) return false;
        if (m.optimistic && (m.optId === optId || m.id === optId)) return false;
        return true;
      });
      entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
      renderVisibleLivePanes();
      showToast(
        unknownDelivery
          ? (titlePrefix + "送达待核实，原文已放回输入框，请先核对原会话，不自动重发" + (cleanErr ? "（" + cleanErr + "）" : ""))
          : (titlePrefix + "未发出，原文已放回输入框" + (cleanErr ? "（" + cleanErr + "）" : ""))
      );
      return;
    }

    // Case 2: Composer already holds a new draft OR user switched to another session/view.
    // Never overwrite any composer or draft; preserve the failed message in-place in the original session history!
    var failedLabel = unknownDelivery
      ? "送达待核实 · 原文已保留，核对原会话后再发"
      : "未发出 · 原文已保留";
    var converted = false;
    entry.messages = (entry.messages || []).map(function (m) {
      if (m && m.optimistic && (m.optId === optId || m.id === optId)) {
        converted = true;
        return Object.assign({}, m, {
          optimistic: false,
          failedSend: true,
          unknownDelivery: unknownDelivery,
          failedReason: cleanErr,
          failedAttachments: sentAttachments.slice(),
          rawInputText: origRawVal || text,
          statusText: failedLabel,
          failedAt: new Date().toISOString()
        });
      }
      return m;
    });
    if (!converted) {
      entry.messages = (entry.messages || []).concat([{
        id: optId,
        optId: optId,
        role: "user",
        text: text,
        rawInputText: origRawVal || text,
        attachments: sentAttachments.slice(),
        failedAttachments: sentAttachments.slice(),
        at: new Date().toISOString(),
        failedAt: new Date().toISOString(),
        optimistic: false,
        failedSend: true,
        unknownDelivery: unknownDelivery,
        failedReason: cleanErr,
        requestId: idemKey,
        clientRequestId: idemKey,
        deliveryId: "",
        _normText: normalizeLiveOptText(text),
        _sentNormText: normalizeLiveOptText(finalMessage),
        statusText: failedLabel,
        _createdMs: Date.now()
      }]);
    }
    entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
    renderVisibleLivePanes();

    if (!stillVisibleInSlot) {
      showToast(
        unknownDelivery
          ? ("「" + sessTitle + "」送达待核实，原文已保留在原会话中，请先核对原会话，不自动重发")
          : ("「" + sessTitle + "」消息未发出，原文已保留在原会话中" + (cleanErr ? "（" + cleanErr + "）" : ""))
      );
    } else {
      showToast(
        unknownDelivery
          ? ("「" + sessTitle + "」送达待核实，原消息已保留在上方气泡，请先核对原会话，不自动重发")
          : ("「" + sessTitle + "」消息未发出，原消息已保留在上方气泡，未覆盖当前草稿")
      );
    }
  }

  reqPromise.then(function (res) {
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (!res || !res.ok || d.ok === false) {
      handleSendFailure(res, d);
      return;
    }
    entry.sending = false;

    // Revision-guarded draft clear so new text typed in another window is never wiped
    clearUnifiedDraft(scopeKey, sendRevision, origRawVal);

    if (isHandoff) {
      entry.relayMode = "direct";
      entry.handoffTitle = "";
      showToast("交接便笺已递交");
      renderVisibleLivePanes();
      refreshWorkbenchState();
      return;
    }

    var returnedSid = String(d.targetSessionId || d.sessionId || d.conversationId || "").trim();
    if (!existing && returnedSid) {
      var oldKey = entry.key;
      var nextKey = makeLiveSessionKey(entry.hostId, returnedSid);
      entry.sessionId = returnedSid;
      entry.key = nextKey;
      targetSessionKey = nextKey;
      state.liveSessionCache[nextKey] = entry;
      delete state.liveSessionCache[oldKey];
      state.openLiveSessions = state.openLiveSessions.map(function (t) {
        return t && t.key === oldKey ? Object.assign({}, t, { key: nextKey, sessionId: returnedSid }) : t;
      });
      if (state.activeLiveSessionKey === oldKey) state.activeLiveSessionKey = nextKey;
      if (state.splitView && state.splitView.sessionKey === oldKey) state.splitView.sessionKey = nextKey;
      registerLiveSessionDraftBinding(slotId, entry);
      renderSpaceTabsBar();
    }

    // Mark ONLY this send's optimistic message delivered and stamp server-confirmed IDs
    var respReqId = String(d.requestId || d.clientRequestId || "").trim();
    var respDelId = String(d.deliveryId || "").trim();
    for (var i = entry.messages.length - 1; i >= 0; i -= 1) {
      var om = entry.messages[i];
      if (om && om.optimistic && (om.optId === optId || om.id === optId)) {
        om.statusText = "已发送";
        if (respReqId) om.requestId = respReqId;
        if (respDelId) om.deliveryId = respDelId;
        break;
      }
    }
    var formalReply = typeof explicitHostReply === "function" ? explicitHostReply(d) : (typeof d.reply === "string" ? d.reply : "");
    if (formalReply) {
      entry.thinking = false;
      entry.runState = (typeof d.runState === "string" && d.runState.trim()) ? d.runState.trim() : "RUN_STATE_IDLE";
      entry.latestTurnStatus = typeof d.latestTurnStatus === "string" ? d.latestTurnStatus.trim() : "";
      entry.statusText = typeof d.statusText === "string" ? sanitizeUnknownStatusText(d.statusText, entry.runState, false) : "";
      entry.messages.push({ role: "assistant", text: formalReply, at: new Date().toISOString() });
    } else if (typeof d.runState === "string" && d.runState.trim() && !isUnknownRunState(d.runState)) {
      var sentRs = d.runState.trim().toUpperCase();
      if (sentRs === "RUN_STATE_RUNNING") {
        entry.thinking = true;
        entry.runState = d.runState.trim();
        entry.latestTurnStatus = typeof d.latestTurnStatus === "string" ? d.latestTurnStatus.trim() : "";
        entry.statusText = typeof d.statusText === "string" ? d.statusText.trim() : "";
      } else if (sentRs === "RUN_STATE_IDLE") {
        entry.thinking = false;
        entry.runState = d.runState.trim();
        entry.latestTurnStatus = typeof d.latestTurnStatus === "string" ? d.latestTurnStatus.trim() : "";
        entry.statusText = typeof d.statusText === "string" ? sanitizeUnknownStatusText(d.statusText, entry.runState, false) : "";
      }
    }
    entry.forceScrollBottom = true;
    entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
    renderVisibleLivePanes();
    setTimeout(function () {
      fetchLiveSessionHistory(entry.key, { silent: true, forceScrollBottom: true });
    }, 600);
    scheduleLiveSyncTick();
  }).catch(function (err) {
    handleSendFailure({ ok: false, status: 0, timedOut: false, error: String((err && err.message) || err || "network") }, {});
  });
}

function resolveFailedLiveMessageTarget(slotId, msgId, sessionKey) {
  var slot = slotId === "split" ? "split" : "primary";
  var entry = (sessionKey && state.liveSessionCache && state.liveSessionCache[sessionKey])
    ? state.liveSessionCache[sessionKey]
    : getLiveSessionEntryForSlot(slot);
  if (!entry || !Array.isArray(entry.messages)) return null;
  var targetId = String(msgId || "").trim();
  var idx = -1;
  for (var i = entry.messages.length - 1; i >= 0; i -= 1) {
    var m = entry.messages[i];
    if (!m || m.failedSend !== true) continue;
    if (!targetId || String(m.optId || m.id || "") === targetId) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return null;
  return { slot: slot, entry: entry, idx: idx, msg: entry.messages[idx] };
}

function restoreFailedLiveMessage(slotId, msgId, sessionKey) {
  var target = resolveFailedLiveMessageTarget(slotId, msgId, sessionKey);
  if (!target) return false;
  var entry = target.entry;
  var msg = target.msg;
  var slot = target.slot;
  var restoreText = String(msg.rawInputText != null ? msg.rawInputText : (msg.text || ""));
  var slotEntry = getLiveSessionEntryForSlot(slot);
  var canUseDomInput = Boolean(slotEntry && slotEntry.key === entry.key);
  var inp = (canUseDomInput && typeof document !== "undefined" && document && typeof document.querySelector === "function")
    ? document.querySelector('[data-live-input="' + slot + '"]')
    : null;
  var scopeKey = getLiveSessionDraftKey(entry.hostId, entry.sessionId);
  var existingDraftRec = typeof getLocalDraftRecord === "function" ? getLocalDraftRecord(scopeKey) : null;
  var curBaseText = inp ? String(inp.value || "") : String((existingDraftRec && existingDraftRec.text) || "");
  var hadExisting = Boolean(curBaseText);
  var nextDraftText = hadExisting ? (curBaseText + (curBaseText.endsWith("\n") ? "" : "\n") + restoreText) : restoreText;
  if (inp) {
    inp.value = nextDraftText;
    autoResizeLiveTextarea(inp);
    if (typeof inp.focus === "function") inp.focus();
  }
  if (Array.isArray(msg.failedAttachments) && msg.failedAttachments.length > 0) {
    var curAtts = Array.isArray(entry.attachments) ? entry.attachments.slice() : [];
    var seenAtt = {};
    for (var a = 0; a < curAtts.length; a += 1) {
      var ak = String((curAtts[a] && (curAtts[a].id || curAtts[a].path || curAtts[a].url || curAtts[a].name)) || "");
      if (ak) seenAtt[ak] = true;
    }
    for (var b = 0; b < msg.failedAttachments.length; b += 1) {
      var fa = msg.failedAttachments[b];
      if (!fa) continue;
      var fk = String(fa.id || fa.path || fa.url || fa.name || "");
      if (fk && seenAtt[fk]) continue;
      if (fk) seenAtt[fk] = true;
      curAtts.push(fa);
    }
    entry.attachments = curAtts;
  }
  if (typeof recordLocalInputDraft === "function") {
    recordLocalInputDraft(getLiveSessionDraftKey(entry.hostId, entry.sessionId), nextDraftText, {
      relayMode: entry.relayMode || "direct",
      title: entry.handoffTitle || "",
      attachments: Array.isArray(entry.attachments) ? entry.attachments.slice() : []
    }, { immediate: true, localOnly: true });
  }
  entry.messages = entry.messages.filter(function (_, idx) { return idx !== target.idx; });
  entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
  renderVisibleLivePanes();
  showToast(
    hadExisting
      ? (msg.unknownDelivery ? "已追加到输入框末尾，请先核对原会话后再决定是否发送" : "已追加到输入框末尾，未覆盖原有草稿")
      : (msg.unknownDelivery ? "原文已放回输入框，请先核对原会话后再决定是否发送" : "原文已放回输入框")
  );
  return true;
}

function copyFailedLiveMessage(slotId, msgId, sessionKey, triggerEl) {
  var target = resolveFailedLiveMessageTarget(slotId, msgId, sessionKey);
  if (!target) return false;
  var raw = String(target.msg.rawInputText != null ? target.msg.rawInputText : (target.msg.text || ""));
  if (!raw) return false;
  if (typeof copyToClipboard === "function") {
    copyToClipboard(raw, "已复制原消息");
  }
  if (triggerEl && typeof triggerEl.textContent === "string") {
    triggerEl.textContent = "已复制";
    setTimeout(function () { triggerEl.textContent = "复制"; }, 1400);
  }
  return true;
}

function dismissFailedLiveMessage(slotId, msgId, sessionKey) {
  var target = resolveFailedLiveMessageTarget(slotId, msgId, sessionKey);
  if (!target) return false;
  var entry = target.entry;
  entry.messages = entry.messages.filter(function (_, idx) { return idx !== target.idx; });
  entry.fingerprint = computeLiveMessagesFingerprint(entry.messages, entry.thinking, entry.statusText, entry.runState, entry.latestTurnStatus);
  renderVisibleLivePanes();
  showToast("已忽略该保留消息");
  return true;
}

/* ===== 5. Split View Controls ===== */
function openSplitView(cfg) {
  var next = cfg && typeof cfg === "object" ? cfg : {};
  state.splitView.open = true;
  if (next.kind === "session" && next.hostId) {
    var entry = ensureLiveSessionCacheEntry(next.hostId, next.sessionId || "__new__", { title: next.title || "", workspaceDir: next.workspaceDir || "" });
    if (typeof getLiveSlotScrollState === "function") {
      var spSs = getLiveSlotScrollState(entry, "split");
      if (spSs) {
        spSs.forceScrollBottom = true;
        spSs.stickBottom = true;
        spSs.hasNewBelow = false;
      }
    }
    state.splitView.kind = "session";
    state.splitView.sessionKey = entry.key;
    renderSplitPane();
    registerLiveSessionDraftBinding("split", entry);
    if (entry.sessionId !== "__new__") fetchLiveSessionHistory(entry.key, { silent: false, forceScrollBottom: true, targetSlot: "split" });
    scheduleLiveSyncTick();
  } else if (next.kind === "preview") {
    state.splitView.kind = "preview";
    var hasExplicitPreviewTarget = Object.prototype.hasOwnProperty.call(next, "previewWorkspaceDir")
      || Object.prototype.hasOwnProperty.call(next, "workspaceDir")
      || Object.prototype.hasOwnProperty.call(next, "previewVersionId")
      || Object.prototype.hasOwnProperty.call(next, "versionId")
      || Object.prototype.hasOwnProperty.call(next, "previewLabel")
      || Object.prototype.hasOwnProperty.call(next, "label");
    if (hasExplicitPreviewTarget) {
      state.splitView.previewWorkspaceDir = String(next.previewWorkspaceDir || next.workspaceDir || "").trim();
      state.splitView.previewVersionId = String(next.previewVersionId || next.versionId || "").trim();
      state.splitView.previewLabel = String(next.previewLabel || next.label || "").trim();
    }
    renderSplitPane();
  } else if (next.kind === "rooms") {
    state.splitView.kind = "rooms";
    renderSplitPane();
  } else {
    // Smart default: if currently on live_session, open another session or rooms; if on preview/home, open first online session or rooms
    var allSess = collectAllSelectableSessionsForSplit();
    var otherSess = allSess.find(function (s) { return s.key !== state.activeLiveSessionKey; }) || allSess[0] || null;
    if (state.activeView === "rooms" && otherSess) {
      openSplitView({ kind: "session", hostId: otherSess.hostId, sessionId: otherSess.sessionId, title: otherSess.title });
      return;
    } else if (otherSess && state.activeView !== "live_session") {
      openSplitView({ kind: "session", hostId: otherSess.hostId, sessionId: otherSess.sessionId, title: otherSess.title });
      return;
    } else if (otherSess && otherSess.key !== state.activeLiveSessionKey) {
      openSplitView({ kind: "session", hostId: otherSess.hostId, sessionId: otherSess.sessionId, title: otherSess.title });
      return;
    } else {
      state.splitView.kind = state.activeView === "rooms" ? "preview" : "rooms";
      renderSplitPane();
    }
  }
  renderSpaceTabsBar();
  renderSidebarSessions();
}

function closeSplitView() {
  state.splitView.open = false;
  renderSplitPane();
  renderSpaceTabsBar();
  renderSidebarSessions();
  scheduleLiveSyncTick();
}

function toggleSplitView() {
  if (state.splitView && state.splitView.open) closeSplitView();
  else openSplitView();
}

function swapSplitPanes() {
  if (!state.splitView || !state.splitView.open) return;
  var primaryView = state.activeView;
  var primarySessKey = state.activeLiveSessionKey;
  var splitKind = state.splitView.kind;
  var splitSessKey = state.splitView.sessionKey;

  if (splitKind === "session" && splitSessKey && state.liveSessionCache[splitSessKey]) {
    var spEntry = state.liveSessionCache[splitSessKey];
    if (primaryView === "live_session" && primarySessKey) {
      state.splitView.kind = "session";
      state.splitView.sessionKey = primarySessKey;
    } else if (primaryView === "preview") {
      state.splitView.kind = "preview";
    } else {
      state.splitView.kind = "rooms";
    }
    openLiveSession(spEntry.hostId, spEntry.sessionId, { title: spEntry.title });
    renderSplitPane();
  } else {
    var splitPreviewWs = splitKind === "preview" ? String(state.splitView.previewWorkspaceDir || "").trim() : "";
    var splitPreviewVer = splitKind === "preview" ? String(state.splitView.previewVersionId || "").trim() : "";
    if (primaryView === "live_session" && primarySessKey) {
      state.splitView.kind = "session";
      state.splitView.sessionKey = primarySessKey;
    }
    if (splitKind === "preview" && (splitPreviewWs || splitPreviewVer)) {
      openWorkflowPreview(splitPreviewWs, splitPreviewVer);
    } else {
      setActiveView(splitKind === "preview" ? "preview" : "rooms");
    }
    renderSplitPane();
  }
}

function expandSplitPreviewToMain() {
  var sv = state.splitView || {};
  var ws = String(sv.previewWorkspaceDir || "").trim();
  var ver = String(sv.previewVersionId || "").trim();
  closeSplitView();
  if (ws || ver) {
    openWorkflowPreview(ws, ver);
  } else {
    setActiveView("preview");
    refreshActivePreviewSurface(true);
  }
}

function initSplitDividerDrag() {
  var divider = $("splitPaneDivider");
  var shell = $("stageSplitShell");
  if (!divider || !shell || divider.getAttribute("data-bound-split") === "1") return;
  divider.setAttribute("data-bound-split", "1");
  divider.addEventListener("dblclick", function () {
    state.splitView.ratio = 50;
    renderSplitPane();
  });
  divider.addEventListener("mousedown", function (ev) {
    if (ev.button !== 0 || !state.splitView.open) return;
    ev.preventDefault();
    var rect = shell.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    var cleaned = false;
    divider.classList.add("is-dragging");
    document.body.classList.add("is-resizing");
    function onMove(moveEv) {
      var pct = ((moveEv.clientX - rect.left) / rect.width) * 100;
      state.splitView.ratio = Math.max(28, Math.min(72, Math.round(pct)));
      shell.style.setProperty("--exo-split-primary", state.splitView.ratio + "%");
    }
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      document.removeEventListener("mousemove", onMove);
      document.removeEventListener("mouseup", cleanup);
      window.removeEventListener("blur", cleanup);
      divider.classList.remove("is-dragging");
      document.body.classList.remove("is-resizing");
    }
    document.addEventListener("mousemove", onMove);
    document.addEventListener("mouseup", cleanup);
    window.addEventListener("blur", cleanup);
  });
}

/* ===== 6. Recent Pushed Previews Fallback & Preview Feedback PostMessage Loop ===== */
function refreshRecentPreviews(force) {
  if (state.recentPreviewsLoading) return Promise.resolve();
  if (!force && state.recentPreviewsFetchedAt && Date.now() - state.recentPreviewsFetchedAt < 8000) {
    renderRecentPreviewsFallback();
    return Promise.resolve();
  }
  state.recentPreviewsLoading = true;
  renderRecentPreviewsFallback();
  return fetchJson(API + "/previews/recent?limit=15", { timeoutMs: 8000 }).then(function (res) {
    state.recentPreviewsLoading = false;
    state.recentPreviewsFetchedAt = Date.now();
    if (res.ok && res.data && res.data.ok !== false) {
      var raw = Array.isArray(res.data.items)
        ? res.data.items
        : (Array.isArray(res.data.previews) ? res.data.previews : (Array.isArray(res.data.recent) ? res.data.recent : []));
      state.recentPreviews = raw.filter(Boolean);
    }
    renderRecentPreviewsFallback();
  });
}

var _baseEnsurePreviewFrameLoaded = ensurePreviewFrameLoaded;
ensurePreviewFrameLoaded = function (forceReload) {
  _baseEnsurePreviewFrameLoaded(forceReload);
  var pSlice = state.wbState && state.wbState.previews;
  var hasVersions = Boolean(pSlice && Array.isArray(pSlice.versions) && pSlice.versions.length > 0);
  if (!hasVersions) {
    refreshRecentPreviews(Boolean(forceReload));
  } else if ($("recentPreviewsBox")) {
    $("recentPreviewsBox").classList.add("hidden");
  }
};

function dispatchPreviewFeedbackToProject(payload) {
  var text = String(payload && payload.text || "").trim();
  if (!text) return;
  var itemLabel = String(payload && payload.itemLabel || "").trim();
  var versionId = String(payload && payload.versionId || "").trim();
  var itemIndex = typeof (payload && payload.itemIndex) === "number" && isFinite(payload.itemIndex) ? payload.itemIndex : -1;
  var ws = getTargetWorkspaceDir();
  var tagParts = [];
  if (itemLabel) tagParts.push(itemLabel);
  if (itemIndex >= 0) tagParts.push("第 " + (itemIndex + 1) + " 项");
  if (versionId && versionId !== itemLabel) tagParts.push(versionId);
  var header = tagParts.length > 0 ? ("【预览意见 · " + tagParts.join(" / ") + "】\n") : "【预览意见】\n";
  var fullMessage = header + text;

  // Prefer matching an online session for the current project; fallback to current project room
  var matchedHost = "";
  var matchedSid = "";
  var hosts = getUnifiedHostsList();
  for (var i = 0; i < hosts.length && !matchedSid; i += 1) {
    var h = hosts[i];
    if (!h || !h.online || h.isMobile || h.isWebAi) continue;
    var list = Array.isArray(h.sessions) ? h.sessions : [];
    for (var j = 0; j < list.length; j += 1) {
      var s = list[j];
      if (s && s.workspaceDir && ws && sameWorkspace(s.workspaceDir, ws)) {
        matchedHost = h.hostId;
        matchedSid = String(s.sessionId || s.id || "");
        break;
      }
    }
  }

  var doneToast = itemLabel ? ("已把对「" + itemLabel + "」的修改意见发送到当前项目") : "已把预览修改意见发送到当前项目";
  if (matchedHost && matchedSid) {
    var fbReqId = "prev-fb-" + Date.now().toString(36);
    var sendBody = {
      hostId: matchedHost,
      targetHostId: matchedHost,
      mode: "existing",
      sessionId: matchedSid,
      workspaceDir: ws || undefined,
      fromHost: isEmbeddedHost() ? String(BOOT.embeddedHost) : "desktop-ui",
      message: fullMessage,
      text: fullMessage,
      waitForReply: false,
      requestId: fbReqId,
      idempotencyKey: fbReqId
    };
    fetchJson(API + "/sessions/send", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(sendBody)
    }).then(function (r) {
      if (r.status === 404) {
        return fetchJson("/api/exoskeleton/sessions/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(sendBody)
        });
      }
      return r;
    }).then(function (r) {
      if (r.ok && r.data && r.data.ok !== false) {
        showToast(doneToast);
        var k = makeLiveSessionKey(matchedHost, matchedSid);
        if (state.liveSessionCache[k]) fetchLiveSessionHistory(k, { silent: true });
      } else {
        showToast("预览意见发送未确认，请稍后重试");
      }
    });
    return;
  }

  fetchJson("/api/exoskeleton/project-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "send",
      workspaceDir: ws || "@all",
      requestId: "prev-fb-" + Date.now().toString(36),
      text: fullMessage
    })
  }).then(function (r) {
    showToast((r.ok && r.data && r.data.ok !== false) ? doneToast : "预览意见发送未确认，请稍后重试");
  });
}

/* ===== 7. Overridden Views: Safety Stop, Sidebar Sessions, Space Tabs Bar, Progress Bug Fix & 4-Group Catalog ===== */
function syncSafetyStopVisibility() {
  var stopBtn = $("safetyStopBtn");
  if (!stopBtn || !stopBtn.classList) return;
  var isHalted = Boolean(state.safetyStatus && (state.safetyStatus.emergencyStopped || state.safetyStatus.halted));
  var runs = (state.workflowOverview && Array.isArray(state.workflowOverview.runs)) ? state.workflowOverview.runs : [];
  var hasRunningWorkflow = runs.some(function (r) {
    if (!r) return false;
    var st = String(r.status || "").trim().toLowerCase();
    return st === "running" || st === "active" || st === "in_progress";
  });
  var hasBusySession = false;
  var hosts = typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : [];
  for (var hi = 0; hi < hosts.length && !hasBusySession; hi += 1) {
    var h = hosts[hi];
    if (!h || !h.online || h.isMobile || h.isWebAi) continue;
    var slist = Array.isArray(h.sessions) ? h.sessions : [];
    for (var si = 0; si < slist.length; si += 1) {
      var s = slist[si];
      if (!s) continue;
      var rsUp = String(s.runState || "").trim().toUpperCase();
      var stLow = String(s.status || "").trim().toLowerCase();
      if (s.busy === true || stLow === "running" || rsUp === "RUN_STATE_RUNNING" || rsUp === "RUNNING") {
        hasBusySession = true;
        break;
      }
    }
  }
  if (!hasBusySession && state.liveSessionCache && typeof state.liveSessionCache === "object") {
    var cacheKeys = Object.keys(state.liveSessionCache);
    for (var ci = 0; ci < cacheKeys.length; ci += 1) {
      var ce = state.liveSessionCache[cacheKeys[ci]];
      if (ce && (ce.thinking === true || ce.sending === true)) {
        hasBusySession = true;
        break;
      }
    }
  }
  // Consistent rule across Home, Project, Workflow and Live Session views: never flicker on view switch.
  var shouldShow = isHalted || hasRunningWorkflow || hasBusySession;
  stopBtn.classList.toggle("is-quiet-hidden", !shouldShow);
  stopBtn.classList.toggle("hidden", !shouldShow);
  stopBtn.classList.toggle("is-halted", isHalted);
}

if (typeof renderGlobalBadges === "function") {
  var _baseRenderGlobalBadges = renderGlobalBadges;
  renderGlobalBadges = function () {
    _baseRenderGlobalBadges();
    syncSafetyStopVisibility();
  };
}

if (typeof moveSpaceViewTabOrder === "function") {
  var _baseMoveSpaceViewTabOrder = moveSpaceViewTabOrder;
  moveSpaceViewTabOrder = function (tok, delta) {
    var ok = _baseMoveSpaceViewTabOrder(tok, delta);
    if (ok) {
      var sp = getActiveSpaceObject();
      var spKey = typeof getActiveSpaceKey === "function" ? getActiveSpaceKey() : ((sp && sp.spaceId) || "default");
      var nextViews = (sp && sp.recipe && Array.isArray(sp.recipe.views)) ? sp.recipe.views.slice() : [];
      if (nextViews.length > 0) {
        if (!state.spaceCustomTabOrder || typeof state.spaceCustomTabOrder !== "object") {
          state.spaceCustomTabOrder = {};
        }
        state.spaceCustomTabOrder[spKey] = nextViews;
        if (typeof writeJsonPref === "function") {
          writeJsonPref("exo_space_custom_tab_order_v1", state.spaceCustomTabOrder);
        }
        if (sp && sp.recipe) sp.recipe.customViewOrder = true;
      }
    }
    return ok;
  };
}

if (typeof resetCurrentSpaceDefaultTabs === "function") {
  var _baseResetCurrentSpaceDefaultTabs = resetCurrentSpaceDefaultTabs;
  resetCurrentSpaceDefaultTabs = function () {
    var sp = getActiveSpaceObject();
    var spKey = typeof getActiveSpaceKey === "function" ? getActiveSpaceKey() : ((sp && sp.spaceId) || "default");
    if (state.spaceCustomTabOrder && Object.prototype.hasOwnProperty.call(state.spaceCustomTabOrder, spKey)) {
      delete state.spaceCustomTabOrder[spKey];
      if (typeof writeJsonPref === "function") {
        writeJsonPref("exo_space_custom_tab_order_v1", state.spaceCustomTabOrder);
      }
    }
    if (sp && sp.recipe) {
      delete sp.recipe.customViewOrder;
      sp.recipe.views = ["blueprint", "preview", "memory", "snapshots"];
    }
    return _baseResetCurrentSpaceDefaultTabs();
  };
}

renderSidebarSessions = function () {
  var box = $("sidebarSessionsBox");
  if (!box) return;
  var hosts = getUnifiedHostsList();
  if (!hosts.length) {
    box.innerHTML = '<div style="padding:6px 9px;font-size:12px;color:var(--exo-ink-tertiary)">暂无在线 AI 软件</div>';
    syncSafetyStopVisibility();
    return;
  }
  if (!state.expandedSessionHosts || typeof state.expandedSessionHosts !== "object") {
    state.expandedSessionHosts = {};
  }
  var collapsedMap = typeof readSidebarSessionHostCollapsedMap === "function"
    ? readSidebarSessionHostCollapsedMap()
    : ((state && state.sidebarSessionHostCollapsed) || {});
  var DEFAULT_LIMIT = 5;
  var splitIconSvg = '<svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>';
  var chevronSvg = '<svg class="ic ic-xs tree-chevron session-host-chevron" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';

  function isHostExpandedAll(hostId) {
    if (Object.prototype.hasOwnProperty.call(state.expandedSessionHosts, hostId)) {
      return Boolean(state.expandedSessionHosts[hostId]);
    }
    return typeof isSidebarSessionHostExpandedAll === "function" && Boolean(isSidebarSessionHostExpandedAll(hostId));
  }

  function renderHostGroup(h) {
    var role = resolveRoleTheme(h.hostId, h.isMobile ? "mobile" : "host");
    var isCollapsed = Boolean(collapsedMap[h.hostId]);
    var onlineAttr = h.online ? "1" : "0";
    if (h.isMobile) {
      return '<div class="session-host-group" data-exo-session-tree="1" data-host-online="' + onlineAttr + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
        '<button type="button" class="session-host-row" style="min-height:28px" data-open-modal="pairModal">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span class="pill-chip' + (h.online ? ' ok' : '') + '">' + (h.online ? '已连接' : '配对') + '</span>' +
        '</button>' +
      '</div>';
    }
    if (h.isWebAi || h.hostId === "web-ai") {
      var allWeb = Array.isArray(h.sessions) ? h.sessions : [];
      var showAllWeb = isHostExpandedAll(h.hostId);
      var visibleWeb = showAllWeb ? allWeb : allWeb.slice(0, DEFAULT_LIMIT);
      var webHidden = Math.max(0, allWeb.length - DEFAULT_LIMIT);
      var webSubs = visibleWeb.map(function (wsItem) {
        var stLabel = wsItem.status === "ready" ? "在线" : "待验证";
        var webTitle = stripSystemCodeTokens(String(wsItem.title || wsItem.providerId || "").trim());
        if (isEmptyOrBracketOnly(webTitle) || isNoiseDisplayName(webTitle)) webTitle = "网页 AI · 活跃会话";
        return '<button type="button" class="session-sub-item" style="min-height:28px" data-open-modal="webAiModal">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + escapeHtml(webTitle) + '</span>' +
            '<span class="session-sub-state">' + escapeHtml(stLabel) + '</span>' +
          '</span>' +
        '</button>';
      }).join("") + (allWeb.length > DEFAULT_LIMIT
        ? '<button type="button" class="session-sub-item session-sub-more-btn" style="min-height:28px" data-toggle-expand-host-sessions="' + escapeHtml(h.hostId) + '" aria-expanded="' + (showAllWeb ? 'true' : 'false') + '">' +
            '<span class="session-sub-top"><span class="session-sub-title">' + (showAllWeb ? ('收起其余 ' + webHidden + ' 个会话') : ('展开其余 ' + webHidden + ' 个会话')) + '</span></span>' +
          '</button>'
        : '');
      var hasWebKids = allWeb.length > 0;
      return '<div class="session-host-group sidebar-tree-group' + (hasWebKids && isCollapsed ? ' is-collapsed' : ' is-open') + '" data-exo-session-tree="1" data-host-online="' + onlineAttr + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
        '<div class="session-host-head" style="display:flex;align-items:center;gap:2px;min-width:0">' +
          (hasWebKids
            ? '<button type="button" class="icon-btn icon-btn-compact tree-group-toggle session-host-toggle" style="flex:0 0 26px;width:26px;height:28px;padding:0;justify-content:center" data-toggle-session-host-group="' + escapeHtml(h.hostId) + '" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '" title="' + escapeHtml((isCollapsed ? '展开 ' : '收起 ') + h.label + ' 会话') + '">' + chevronSvg + '</button>'
            : '') +
          '<button type="button" class="session-host-row" style="flex:1 1 auto;min-width:0;min-height:28px" data-open-modal="webAiModal">' +
            '<span class="session-host-main">' +
              '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
              '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
            '</span>' +
            '<span class="pill-chip">' + (h.online ? (h.sessionCount + ' 在线') : '连接') + '</span>' +
          '</button>' +
        '</div>' +
        (hasWebKids ? ('<div class="session-host-children tree-group-body' + (isCollapsed ? ' hidden' : '') + '">' + webSubs + '</div>') : '') +
      '</div>';
    }

    var seenSid = {};
    var realUnique = [];
    var fallbackUnique = [];
    var rawSessions = Array.isArray(h.sessions) ? h.sessions : [];
    for (var si = 0; si < rawSessions.length; si += 1) {
      var sItem = rawSessions[si];
      if (!sItem) continue;
      var sKey = String(sItem.sessionId || sItem.id || ("idx-" + si));
      if (seenSid[sKey]) continue;
      seenSid[sKey] = true;
      var rawT = String(sItem.title || sItem.name || sItem.workspaceName || "").trim();
      var cleanTitle = sanitizeSessionDisplayTitle(rawT, h.hostId, sItem);
      if (isEmptyOrBracketOnly(cleanTitle)) cleanTitle = friendlyHostName(h.hostId, h.hostId) + " 会话";
      if (isInternalNoiseSessionTitle(rawT) || isInternalNoiseSessionTitle(cleanTitle)) {
        if (fallbackUnique.length === 0 && !/外部路由桥接上下文|worker\.relay|^\[DSH\s*外骨骼工作台/i.test(rawT)) {
          fallbackUnique.push({ s: sItem, sid: sKey, baseTitle: cleanTitle });
        }
      } else {
        realUnique.push({ s: sItem, sid: sKey, baseTitle: cleanTitle });
      }
    }
    var allUnique = realUnique.length > 0 ? realUnique : fallbackUnique;
    var showAll = isHostExpandedAll(h.hostId);
    var visibleList = showAll ? allUnique : allUnique.slice(0, DEFAULT_LIMIT);
    var hiddenCount = Math.max(0, allUnique.length - DEFAULT_LIMIT);
    var hasBusy = allUnique.some(function (it) {
      var s = it && it.s;
      return Boolean(s && (s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING"));
    });
    var dotCls = h.online ? (hasBusy ? "status-dot pulse" : "status-dot") : "status-dot muted";

    var subsHtml = visibleList.map(function (entry) {
      var s = entry.s;
      var sid = entry.sid;
      var title = entry.baseTitle;
      var sLiveKey = makeLiveSessionKey(h.hostId, sid);
      var isAct = state.activeView === "live_session" && state.activeLiveSessionKey === sLiveKey;
      var isSplitPinned = Boolean(state.splitView && state.splitView.open && state.splitView.kind === "session" && state.splitView.sessionKey === sLiveKey);
      var busy = s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING";
      var unknownState = !busy && (isUnknownRunState(s.runState) || String(s.status || "").trim().toLowerCase() === "unknown");
      var waitingItem = (Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman : []).find(function (n) {
        return n && n.from && (n.from.indexOf(sid.slice(0, 8)) >= 0 || (title && n.from.indexOf(title.slice(0, 8)) >= 0));
      });
      var realPreview = extractSessionLastPreview(s);
      var rawStatusText = s.statusText ? String(s.statusText).trim() : "";
      var isIdleStatusText = rawStatusText === "待命中" || rawStatusText === "空闲";
      var subLine = waitingItem
        ? ("等你确认：" + String(waitingItem.summary || "").slice(0, 26))
        : (realPreview
          || (busy && rawStatusText && !isIdleStatusText ? sanitizePlainCopy(rawStatusText) : "")
          || (unknownState ? "状态待核实" : ""));
      var statusIndicator = waitingItem
        ? '<span class="session-sub-dot is-wait" title="等你确认"></span>'
        : (busy
          ? '<span class="session-sub-dot is-busy" title="思考中"></span>'
          : (unknownState ? '<span class="session-sub-dot is-unknown" title="状态待核实"></span>' : ''));
      var tip = subLine
        ? (title + " — " + (unknownState && realPreview ? ("状态待核实 · " + subLine) : subLine))
        : (title + (unknownState ? "（状态待核实，点击在主区打开实时会话）" : "（点击在主区打开实时会话）"));

      return '<div class="session-sub-wrap' + (isAct ? ' is-active' : '') + '">' +
        '<button type="button" class="session-sub-item' + (subLine ? ' has-detail' : '') + '" style="min-height:28px" title="' + escapeHtml(tip) + '" data-open-session-peek="' + escapeHtml(h.hostId) + '" data-session-id="' + escapeHtml(sid) + '" data-session-title="' + escapeHtml(title) + '">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + escapeHtml(title) + '</span>' +
            statusIndicator +
          '</span>' +
          (subLine ? '<span class="session-sub-preview">' + escapeHtml(subLine) + '</span>' : '') +
        '</button>' +
        '<button type="button" class="session-sub-split-btn' + (isSplitPinned ? ' is-pinned' : '') + '" data-pin-session-split="' + escapeHtml(h.hostId) + '" data-session-id="' + escapeHtml(sid) + '" data-session-title="' + escapeHtml(title) + '" title="钉到右侧分屏">' +
          splitIconSvg +
        '</button>' +
      '</div>';
    }).join("") + (allUnique.length > DEFAULT_LIMIT
      ? '<button type="button" class="session-sub-item session-sub-more-btn" style="min-height:28px" data-toggle-expand-host-sessions="' + escapeHtml(h.hostId) + '" aria-expanded="' + (showAll ? 'true' : 'false') + '">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + (showAll ? ('收起其余 ' + hiddenCount + ' 个会话') : ('展开其余 ' + hiddenCount + ' 个会话')) + '</span>' +
          '</span>' +
        '</button>'
      : '');

    var visibleCountNum = allUnique.length > 0 ? allUnique.length : Number(h.sessionCount || 0);
    var countPill = h.online && visibleCountNum > 0
      ? '<span class="nav-count exo-num" style="margin-right:4px">' + visibleCountNum + '</span>'
      : '';
    var hasKids = allUnique.length > 0;
    return '<div class="session-host-group sidebar-tree-group' + (hasKids && isCollapsed ? ' is-collapsed' : ' is-open') + '" data-exo-session-tree="1" data-host-online="' + onlineAttr + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
      '<div class="session-host-head" style="display:flex;align-items:center;gap:2px;min-width:0">' +
        (hasKids
          ? '<button type="button" class="icon-btn icon-btn-compact tree-group-toggle session-host-toggle" style="flex:0 0 26px;width:26px;height:28px;padding:0;justify-content:center" data-toggle-session-host-group="' + escapeHtml(h.hostId) + '" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '" title="' + escapeHtml((isCollapsed ? '展开 ' : '收起 ') + h.label + ' 会话列表') + '">' + chevronSvg + '</button>'
          : '') +
        '<button type="button" class="session-host-row" style="flex:1 1 auto;min-width:0;min-height:28px" data-open-host-peek="' + escapeHtml(h.hostId) + '" title="打开 ' + escapeHtml(h.label) + ' 实时会话">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span style="display:inline-flex;align-items:center;gap:4px">' + countPill + '<span class="' + dotCls + '"></span></span>' +
        '</button>' +
      '</div>' +
      (hasKids ? ('<div class="session-host-children tree-group-body' + (isCollapsed ? ' hidden' : '') + '">' + subsHtml + '</div>') : '') +
    '</div>';
  }

  var onlineHosts = hosts.filter(function (h) { return Boolean(h && h.online); });
  var offlineHosts = hosts.filter(function (h) { return Boolean(h && !h.online); });
  var onlineHtml = onlineHosts.length > 0
    ? onlineHosts.map(renderHostGroup).join("")
    : '<div style="padding:4px 8px;font-size:11.5px;color:var(--exo-ink-tertiary)">暂无在线 AI 软件</div>';
  var offlineOpenAttr = (state && state.sidebarOfflineHostsOpen) ? " open" : "";
  var offlineHtml = offlineHosts.length > 0
    ? '<details class="sidebar-offline-hosts" data-exo-offline-hosts="1"' + offlineOpenAttr + '>' +
        '<summary style="cursor:pointer;user-select:none;font-size:11.5px;color:var(--exo-ink-tertiary);padding:5px 8px;min-height:26px;display:flex;align-items:center;justify-content:space-between;border-radius:6px">' +
          '<span>可连接的其他 AI (' + offlineHosts.length + ')</span>' +
        '</summary>' +
        '<div class="sidebar-offline-hosts-body" style="padding-top:2px">' + offlineHosts.map(renderHostGroup).join("") + '</div>' +
      '</details>'
    : '';
  box.innerHTML = onlineHtml + offlineHtml;
  syncSafetyStopVisibility();
};

renderSpaceTabsBar = function () {
  var bar = $("spaceTabsBar");
  if (!bar) return;
  var isGlobalPureStage = (state.activeView === "home" || state.activeView === "swarm") && !state.splitPaneOpen;
  var isAllHandsRoom = state.activeView === "rooms" && state.activeSpaceId === "@all";
  var hideOnPureStage = isGlobalPureStage || (isAllHandsRoom && !state.splitPaneOpen);
  if (bar.classList) bar.classList.toggle("is-home-clean-hidden", hideOnPureStage);
  var sp = getActiveSpaceObject();
  var spKey = typeof getActiveSpaceKey === "function" ? getActiveSpaceKey() : ((sp && sp.spaceId) || "default");
  var recipe = (sp && sp.recipe) || { templateId: "research_dev", views: ["blueprint", "preview", "memory", "snapshots"], widgets: [] };
  var hiddenMap = getCurrentSpaceHiddenViews();
  var CANONICAL_DEFAULTS = ["blueprint", "preview", "memory", "snapshots"];
  var savedCustomOrder = (state.spaceCustomTabOrder && Array.isArray(state.spaceCustomTabOrder[spKey]) && state.spaceCustomTabOrder[spKey].length > 0)
    ? state.spaceCustomTabOrder[spKey]
    : null;
  var hasUserCustomOrder = Boolean(savedCustomOrder || (recipe && recipe.customViewOrder === true));
  var rawViews = Array.isArray(savedCustomOrder || recipe.views) ? (savedCustomOrder || recipe.views).slice() : [];
  var moduleViews = [];
  if (hasUserCustomOrder) {
    for (var rv = 0; rv < rawViews.length; rv += 1) {
      var tokRaw = String(rawViews[rv] || "").trim();
      if (!tokRaw || tokRaw === "home" || tokRaw === "chat" || tokRaw === "local_apps") continue;
      if (tokRaw === "extensions" || tokRaw === "vault") tokRaw = "snapshots";
      if (moduleViews.indexOf(tokRaw) < 0) moduleViews.push(tokRaw);
    }
    for (var di = 0; di < CANONICAL_DEFAULTS.length; di += 1) {
      if (moduleViews.indexOf(CANONICAL_DEFAULTS[di]) < 0 && !hiddenMap[CANONICAL_DEFAULTS[di]]) {
        moduleViews.push(CANONICAL_DEFAULTS[di]);
      }
    }
  } else {
    // Unified default tab order across every project: blueprint -> preview -> memory -> snapshots
    for (var cd = 0; cd < CANONICAL_DEFAULTS.length; cd += 1) {
      if (!hiddenMap[CANONICAL_DEFAULTS[cd]]) moduleViews.push(CANONICAL_DEFAULTS[cd]);
    }
    for (var ev = 0; ev < rawViews.length; ev += 1) {
      var extraTok = String(rawViews[ev] || "").trim();
      if (!extraTok || extraTok === "home" || extraTok === "chat" || extraTok === "local_apps") continue;
      if (extraTok === "extensions" || extraTok === "vault") extraTok = "snapshots";
      if (CANONICAL_DEFAULTS.indexOf(extraTok) >= 0) continue;
      if (moduleViews.indexOf(extraTok) < 0 && !hiddenMap[extraTok]) moduleViews.push(extraTok);
    }
  }

  var activeReplacements = Object.assign(
    {},
    (state.activeViewReplacements && typeof state.activeViewReplacements === "object") ? state.activeViewReplacements : {},
    (recipe.replacedDefaults && typeof recipe.replacedDefaults === "object") ? recipe.replacedDefaults : {}
  );
  var scopedExts = getSpaceScopedExtensions(sp);
  var stageExts = scopedExts.filter(function (ext) {
    return ext && (ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0));
  });
  var allEnabledExts = (Array.isArray(state.extensions) ? state.extensions : []).filter(function (ext) {
    return ext && ext.enabled !== false;
  });

  function resolveReplacedExtForToken(tok) {
    var aliases = tok === "snapshots"
      ? ["snapshots", "vault", "extensions"]
      : (tok === "blueprint" ? ["blueprint", "progress"] : [tok]);
    var repId = "";
    for (var ai = 0; ai < aliases.length; ai += 1) {
      var val = activeReplacements[aliases[ai]];
      if (typeof val === "string" && val.trim()) {
        repId = val.trim();
        break;
      }
    }
    if (!repId) return null;
    var hit = stageExts.find(function (e) { return e && e.id === repId; });
    if (!hit) hit = scopedExts.find(function (e) { return e && e.id === repId; });
    if (!hit) hit = allEnabledExts.find(function (e) { return e && e.id === repId; }) || null;
    return hit;
  }

  var activeTicketCnt = typeof getCurrentProjectActiveTicketCount === "function" ? getCurrentProjectActiveTicketCount() : 0;
  var tabsHtml = [];
  var seen = {};
  var shownReplacedExtIds = {};
  for (var i = 0; i < moduleViews.length; i += 1) {
    var tok = String(moduleViews[i] || "").trim();
    if (!tok || seen[tok] || hiddenMap[tok]) continue;
    seen[tok] = true;
    var targetStage = mapSpaceViewTokenToStage(tok);
    var replacedExt = resolveReplacedExtForToken(tok);
    if (replacedExt && replacedExt.id) shownReplacedExtIds[replacedExt.id] = true;
    var isAct = replacedExt
      ? (state.activeView === "ext_stage" && state.activeStageExtensionId === replacedExt.id)
      : (state.activeView === targetStage);
    var label = SPACE_VIEW_LABELS[tok] || tok;
    if (tok === "preview" && sp.templateId === "academic_write") label = "文稿预览";
    var tabDisplayLabel = sanitizePlainCopy(replacedExt ? (replacedExt.name || label) : label);
    var btnAttr = replacedExt
      ? ('data-open-ext-stage="' + escapeHtml(replacedExt.id) + '"')
      : ('data-space-tab-view="' + escapeHtml(tok) + '"');
    var bpCountBadgeHtml = (tok === "blueprint" && !replacedExt && activeTicketCnt > 0)
      ? '<span class="space-tab-count exo-num">' + activeTicketCnt + '</span>'
      : '';
    tabsHtml.push(
      '<button type="button" class="space-tab-btn' + (isAct ? ' is-active' : '') + (replacedExt ? ' is-ext' : '') + '" ' + btnAttr +
        ' data-space-tab-ctx="view" data-space-tab-key="' + escapeHtml(tok) + '" data-space-tab-label="' + escapeHtml(tabDisplayLabel) + '"' +
        ' title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>' + escapeHtml(tabDisplayLabel) + '</span>' +
        bpCountBadgeHtml +
        (replacedExt ? '<span class="ext-tag">扩展</span>' : '') +
      '</button>'
    );
  }

  for (var j = 0; j < stageExts.length; j += 1) {
    var ext = stageExts[j];
    if (!ext || !ext.id || shownReplacedExtIds[ext.id] || hiddenMap["ext:" + ext.id]) continue;
    var extAct = state.activeView === "ext_stage" && state.activeStageExtensionId === ext.id;
    var extKey = "ext:" + ext.id;
    var extLabel = sanitizePlainCopy(ext.name || ext.id);
    tabsHtml.push(
      '<button type="button" class="space-tab-btn is-ext' + (extAct ? ' is-active' : '') + '" data-open-ext-stage="' + escapeHtml(ext.id) + '"' +
        ' data-space-tab-ctx="ext" data-space-tab-key="' + escapeHtml(extKey) + '" data-space-tab-label="' + escapeHtml(extLabel) + '"' +
        ' title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>' + escapeHtml(extLabel) + '</span>' +
        '<span class="ext-tag">扩展</span>' +
      '</button>'
    );
  }

  // Resolve current project scope before rendering live session tabs so tabs NEVER leak across projects
  var isHomeOverview = state.activeView === "home";
  var isProjModuleStage = state.activeView === "blueprint" || state.activeView === "preview" || state.activeView === "memory" || state.activeView === "vault" || state.activeView === "ext_stage";
  var curRealWs = typeof getTargetWorkspaceDir === "function" ? getTargetWorkspaceDir() : "";
  var matchedRealProjSp = (isProjModuleStage && sp && (sp.isCustomGroup || sp.isAllSpace) && curRealWs)
    ? ((state.spaces || []).find(function (s) { return s && s.workspaceDir && sameWorkspace(s.workspaceDir, curRealWs); }) || null)
    : null;
  var effectiveSp = matchedRealProjSp || sp;
  var dispName = isHomeOverview
    ? "总览"
    : (effectiveSp.isAllSpace
      ? "全员群"
      : (effectiveSp.isTopicSpace || effectiveSp.isCustomGroup
        ? sanitizePlainCopy(effectiveSp.displayName || effectiveSp.name)
        : cleanHumanWorkspaceName(effectiveSp.displayName || effectiveSp.name, effectiveSp.workspaceDir)));
  var isRoomSpace = !isHomeOverview && Boolean(effectiveSp.isAllSpace || effectiveSp.isCustomGroup);
  var primaryTargetView = isHomeOverview ? "home" : (isRoomSpace ? "rooms" : "home");
  var primaryActive = isHomeOverview || (isRoomSpace && state.activeView === "rooms");
  var primaryTitle = isHomeOverview
    ? "全部项目总览；右键可批量管理其他标签"
    : ("点击回到「" + dispName + "」；右键可批量管理其他标签");
  var primaryRoomWs = effectiveSp.isAllSpace ? "@all" : (effectiveSp.workspaceDir || "");
  var curScopeWs = (!isHomeOverview && !effectiveSp.isAllSpace)
    ? String(curRealWs || primaryRoomWs || "").trim()
    : "";

  // Open Multi-Harness Live Session Tabs (strictly scoped to current project or currently active session)
  var openTabs = Array.isArray(state.openLiveSessions) ? state.openLiveSessions : [];
  for (var lt = 0; lt < openTabs.length; lt += 1) {
    var tab = openTabs[lt];
    if (!tab || !tab.key) continue;
    var tabAct = state.activeView === "live_session" && state.activeLiveSessionKey === tab.key;
    if (!tabAct && curScopeWs) {
      var cachedTabEntry = state.liveSessionCache ? state.liveSessionCache[tab.key] : null;
      var tabWs = String((cachedTabEntry && cachedTabEntry.workspaceDir) || tab.workspaceDir || "").trim();
      var tabOriginWs = String(tab.originWorkspaceDir || "").trim();
      var belongsToCurScope = false;
      if (tabWs) {
        if (sameWorkspace(tabWs, curScopeWs)) {
          belongsToCurScope = true;
        } else {
          var tabRegSpace = findRegisteredSpaceByWorkspace(tabWs);
          if (!tabRegSpace && tabOriginWs && sameWorkspace(tabOriginWs, curScopeWs)) {
            belongsToCurScope = true;
          }
        }
      } else if (tabOriginWs) {
        belongsToCurScope = sameWorkspace(tabOriginWs, curScopeWs);
      } else {
        belongsToCurScope = true;
      }
      if (!belongsToCurScope) continue;
    }
    var role = resolveRoleTheme(tab.hostId, "host");
    var liveHostName = friendlyHostName(tab.hostId, tab.hostId);
    var liveLabel = tab.title || liveHostName;
    var liveTitle = (tab.title ? (liveHostName + " · " + tab.title) : liveHostName) + " — 点击切换；右键或鼠标中键可关闭此标签";
    tabsHtml.push(
      '<button type="button" class="space-live-tab' + (tabAct ? ' is-active' : '') + '" data-open-live-tab="' + escapeHtml(tab.key) + '"' +
        ' data-space-tab-ctx="live" data-space-tab-key="' + escapeHtml(tab.key) + '" data-space-tab-label="' + escapeHtml(liveLabel) + '"' +
        ' title="' + escapeHtml(liveTitle) + '">' +
        '<span class="space-live-tab-dot ' + role.cls + '"></span>' +
        '<span class="space-live-tab-title">' + escapeHtml(liveLabel) + '</span>' +
      '</button>'
    );
  }

  if (state.activeView === "compare_stage") {
    tabsHtml.push('<button type="button" class="space-tab-btn is-active" data-jump-view="compare_stage" data-space-tab-ctx="temp" data-space-tab-key="compare_stage" data-space-tab-label="方案对比" title="点击切换；右键或鼠标中键可关闭此标签"><span>方案对比</span></button>');
  }
  if (state.activeView === "collab") {
    tabsHtml.push('<button type="button" class="space-tab-btn is-active" data-jump-view="collab" data-space-tab-ctx="temp" data-space-tab-key="collab" data-space-tab-label="工作流" title="点击切换；右键或鼠标中键可关闭此标签"><span>工作流</span></button>');
  }

  var splitActive = Boolean(state.splitView && state.splitView.open);
  var splitBtnHtml =
    '<button type="button" class="split-toggle-btn' + (splitActive ? ' is-active' : '') + '" id="toggleSplitViewBtn" title="' + (splitActive ? '关闭左右分屏' : '开启左右分屏同屏对比') + '">' +
      '<svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>' +
      '<span>' + (splitActive ? '退出分屏' : '分屏对比') + '</span>' +
    '</button>';

  var renderedCount = getRenderedWorkbenchWidgetsCount(sp);
  var isNarrow = isNarrowDrawerViewport();
  var wbExpandedWide = !isNarrow && !state.workbenchCollapsed;
  var rightBtnHtml = wbExpandedWide
    ? ''
    : ('<button type="button" class="btn-mini" id="toggleWorkbenchBtn" title="' + (isNarrow ? '打开右侧面板' : '展开右侧面板') + '">' +
        '<span>右侧面板</span>' +
        (renderedCount > 0 ? ('<span class="exo-num">(' + renderedCount + ')</span>') : '') +
      '</button>');

  var projChatActive = state.activeView === "rooms" && !isAllHandsRoom;
  var projSessActive = state.activeView === "live_session";
  var scopedSessions = collectProjectScopedSessions(curRealWs || primaryRoomWs, dispName);
  var matchedSessCount = scopedSessions.matched.length;
  var projQuickNavHtml = (!isHomeOverview && !effectiveSp.isAllSpace)
    ? ('<div class="space-proj-quick-nav" style="flex:0 0 auto;flex-shrink:0" role="group" aria-label="项目对话与会话直达">' +
        '<button type="button" class="space-proj-quick-btn' + (projChatActive ? ' is-active' : '') + '" id="spaceProjChatBtn" data-space-proj-chat="' + escapeHtml(curRealWs || primaryRoomWs || "") + '" title="进入「' + escapeHtml(dispName) + '」专属项目群聊">' +
          '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.3-3.9-.9L3 21l1.4-5.1A8.5 8.5 0 1 1 21 12Z"/></svg>' +
          '<span>群聊</span>' +
        '</button>' +
        '<button type="button" class="space-proj-quick-btn' + (projSessActive ? ' is-active' : '') + '" id="spaceProjSessionsBtn" data-space-proj-sessions="' + escapeHtml(curRealWs || primaryRoomWs || "") + '" title="查找「' + escapeHtml(dispName) + '」相关的单聊会话或新建对话">' +
          '<svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/></svg>' +
          '<span>会话' + (matchedSessCount > 0 ? (' <em class="exo-num">' + matchedSessCount + '</em>') : '') + '</span>' +
          '<svg class="ic ic-xs space-quick-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' +
        '</button>' +
      '</div>')
    : '';

  bar.innerHTML =
    '<div class="space-tabs-badge" style="flex:0 0 auto;flex-shrink:0">' +
      '<button type="button" class="space-context-pill space-primary-tab' + (primaryActive ? ' is-active' : '') + '" data-space-primary-tab="' + escapeHtml(primaryTargetView) + '" data-space-primary-ws="' + escapeHtml(primaryRoomWs) + '" data-space-tab-ctx="primary" data-space-tab-key="primary" data-space-tab-label="' + escapeHtml(dispName) + '" title="' + escapeHtml(primaryTitle) + '">' +
        '<span class="space-primary-label">' + escapeHtml(dispName) + '</span>' +
      '</button>' +
    '</div>' +
    projQuickNavHtml +
    '<div class="space-tabs-scroll" style="flex:1 1 auto;min-width:0;overflow-x:auto;overflow-y:hidden">' +
      tabsHtml.join("") +
    '</div>' +
    '<button type="button" class="space-tab-add" id="spaceTabsAddExtBtn" style="flex:0 0 auto;flex-shrink:0" title="添加或移除当前标签栏里的模块">添加</button>' +
    '<div class="space-tabs-right" style="flex:0 0 auto;flex-shrink:0">' + splitBtnHtml + rightBtnHtml + '</div>';

  try {
    var scrollArea = bar.querySelector ? bar.querySelector(".space-tabs-scroll") : null;
    var activeTabEl = scrollArea && scrollArea.querySelector ? scrollArea.querySelector(".is-active") : null;
    if (activeTabEl && typeof activeTabEl.scrollIntoView === "function") {
      activeTabEl.scrollIntoView({ inline: "nearest", block: "nearest" });
    }
  } catch (_scrollErr) {}
};

/* Fix 0-ticket 100% progress contradiction & unify workflow jump labels in Side Workbench */
var _baseRenderSingleWorkbenchWidget = renderSingleWorkbenchWidget;
renderSingleWorkbenchWidget = function (wid, sp, recipe, isPinned) {
  if (wid !== "progress") {
    return _baseRenderSingleWorkbenchWidget(wid, sp, recipe, isPinned);
  }
  if (state.activeView === "collab" && !isPinned) return "";
  var allTopicTasks = Array.isArray(state.topicTasks) ? state.topicTasks : [];
  var isTopicSpaceCur = Boolean(sp && (sp.isTopicSpace || (!sp.workspaceDir && sp.spaceId && sp.spaceId !== "@all")));
  var normalizeWorkflowJump = function (html) {
    return typeof html === "string"
      ? html.replace(/>(?:工作流态势|查看全部进度)<\/button>/g, ">打开工作流</button>")
      : html;
  };
  if (isTopicSpaceCur) return normalizeWorkflowJump(_baseRenderSingleWorkbenchWidget(wid, sp, recipe, isPinned));

  var wf = state.workflowOverview || {};
  var wfWaiting = Number(wf.waitingHumanCount || 0);
  var wfActive = Math.max(Number(wf.activeRunCount || 0), wfWaiting);

  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
  var inProg = Array.isArray(cols.inProgress) ? cols.inProgress.length : (Array.isArray(cols.in_progress) ? cols.in_progress.length : 0);
  var inRev = Array.isArray(cols.inReview) ? cols.inReview.length : (Array.isArray(cols.in_review) ? cols.in_review.length : 0);
  var doneCnt = Array.isArray(cols.done) ? cols.done.length : 0;
  var backlogCnt = Array.isArray(cols.backlog) ? cols.backlog.length : 0;
  var blockedCnt = Array.isArray(cols.blocked) ? cols.blocked.length : 0;
  var totalTk = inProg + inRev + doneCnt + backlogCnt + blockedCnt;
  var bpNodes = (state.wbState && state.wbState.blueprint && Array.isArray(state.wbState.blueprint.nodes))
    ? state.wbState.blueprint.nodes.length : 0;
  var lanes = getMergedCollabLanes();

  if (totalTk === 0 && bpNodes === 0 && lanes.length === 0 && allTopicTasks.length === 0 && wfActive === 0) {
    if (!isPinned) return "";
    return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip">待建立</span>',
      '<div style="font-size:12px;color:var(--exo-ink-tertiary)">当前项目尚未建立方案或任务。</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap"><button type="button" class="btn-mini" data-jump-view="collab">打开工作流</button></div>', isPinned);
  }
  // Honest 0-ticket representation: NEVER fabricate 100% progress bar when totalTk === 0!
  if (totalTk === 0) {
    var badgeHtml = wfWaiting > 0
      ? ('<span class="pill-chip amber">' + wfWaiting + ' 项待确认</span>')
      : (wfActive > 0 ? ('<span class="pill-chip ok">' + wfActive + ' 运行中</span>') : '<span class="pill-chip">0 项</span>');
    var noTkBody =
      '<div style="font-size:12px;color:var(--exo-ink-secondary)">' +
        (wfWaiting > 0
          ? ('有 ' + wfWaiting + ' 项工作流正在等你确认')
          : (bpNodes > 0 ? ('方案已建 ' + bpNodes + ' 节 · 暂未拆分任务') : '暂未拆分任务')) +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:5px">' +
        (wfWaiting > 0 ? '<button type="button" class="pill-chip pill-chip-btn amber" data-jump-view="collab" title="打开工作流确认">待你确认 ' + wfWaiting + '</button>' : '') +
        (wfActive > wfWaiting ? '<button type="button" class="pill-chip pill-chip-btn ok" data-jump-view="collab" title="查看运行中的工作流">工作流运行 ' + (wfActive - wfWaiting) + '</button>' : '') +
        (bpNodes > 0 ? '<button type="button" class="pill-chip pill-chip-btn" data-jump-blueprint-top="1" title="打开方案章节">方案 ' + bpNodes + ' 节</button>' : '') +
        (lanes.length > 0 ? '<button type="button" class="pill-chip pill-chip-btn teal" data-jump-view="collab" title="查看工作流并发进展">并发 ' + lanes.length + ' 路</button>' : '') +
        (allTopicTasks.length > 0 ? '<button type="button" class="pill-chip pill-chip-btn" data-jump-view="collab" title="查看自由话题任务">话题 ' + allTopicTasks.length + ' 项</button>' : '') +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-jump-view="blueprint">打开任务面板</button>' +
        '<button type="button" class="btn-mini' + (wfWaiting > 0 ? ' primary' : '') + '" data-jump-view="collab">打开工作流</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "任务进度", badgeHtml, noTkBody, isPinned);
  }
  return normalizeWorkflowJump(_baseRenderSingleWorkbenchWidget(wid, sp, recipe, isPinned));
};

var _baseRenderTicketBoard = renderTicketBoard;
renderTicketBoard = function () {
  _baseRenderTicketBoard();
  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
  var countArr = function (a, b) {
    return (Array.isArray(cols[a]) ? cols[a].length : (b && Array.isArray(cols[b]) ? cols[b].length : 0));
  };
  var total = countArr("backlog") + countArr("inProgress", "in_progress") + countArr("inReview", "in_review") + countArr("done") + countArr("blocked");
  if (total === 0) {
    if ($("tkCountBadge")) $("tkCountBadge").textContent = "暂未拆任务";
    if ($("tkSummaryRow")) $("tkSummaryRow").innerHTML = "";
    if ($("tkFilterBar")) {
      $("tkFilterBar").classList.add("hidden");
      $("tkFilterBar").innerHTML = "";
    }
  }
};

/* Clean 4-Group Collapsible All-Features Catalog Modal */
renderCatalogModal = function () {
  var pill = $("catalogSpacePill");
  var strip = $("catalogSpaceModulesStrip");
  var ecoBanner = $("catalogEcosystemsBanner");
  var catTabs = $("catalogCategoryTabs");
  var grid = $("catalogItemsGrid");
  if (!grid) return;

  var sp = getActiveSpaceObject();
  if (pill) pill.textContent = "当前项目：" + sanitizePlainCopy(sp.displayName || sp.name || "默认项目");

  if (strip) {
    var hiddenMap = getCurrentSpaceHiddenViews();
    var allViewChoices = [
      { id: "blueprint", label: "任务与方案" },
      { id: "preview", label: "预览" },
      { id: "memory", label: "记忆与偏好" },
      { id: "snapshots", label: "历史版本" }
    ];
    strip.innerHTML =
      '<details class="catalog-secondary-fold">' +
        '<summary class="catalog-secondary-summary"><span>自定义项目内二级标签</span><span style="font-size:11.5px;color:var(--exo-ink-tertiary)">进入项目模块时生效</span></summary>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
          allViewChoices.map(function (vc) {
            var active = !hiddenMap[vc.id];
            return '<button type="button" class="catalog-switch-chip' + (active ? ' is-on' : '') + '" data-toggle-space-view="' + escapeHtml(vc.id) + '">' +
              '<span class="catalog-switch-dot"></span>' +
              '<span>' + escapeHtml(vc.label) + '</span>' +
            '</button>';
          }).join("") +
        '</div>' +
      '</details>';
  }
  if (ecoBanner) ecoBanner.innerHTML = renderDetectedEcosystemsBannerHtml();

  var catData = state.capabilityCatalog;
  var remoteItems = (catData && Array.isArray(catData.items)) ? catData.items : [];
  var seenIds = {};
  var seenIntent = {};
  var itemsByIntent = {};
  var items = [];
  var HISTORY_KEYWORDS = ["历史", "历史版本", "历史记录", "快照", "恢复", "撤回", "撤销", "找回", "找回成果与版本", "备份", "vault", "snapshots"];
  var intentKeyOf = function (it) {
    var h = it && it.actionHint;
    if (!h || !h.kind || !h.target) return "";
    var tgt = (h.target === "extensions" || h.target === "vault") ? "snapshots" : h.target;
    if (tgt === "snapshots" && (h.kind === "open_view" || h.kind === "assemble_widget")) return "semantic:snapshots";
    return h.kind + ":" + tgt;
  };
  var mergeKeywordsInto = function (targetItem, extraKeywords) {
    if (!targetItem) return;
    var cur = Array.isArray(targetItem.keywords) ? targetItem.keywords.slice() : [];
    var add = Array.isArray(extraKeywords) ? extraKeywords : [];
    for (var ki = 0; ki < add.length; ki += 1) {
      var kw = String(add[ki] || "").trim();
      if (kw && cur.indexOf(kw) < 0) cur.push(kw);
    }
    targetItem.keywords = cur;
  };
  for (var ri = 0; ri < remoteItems.length; ri += 1) {
    var rIt = remoteItems[ri];
    if (!rIt || !rIt.id || isBannedWatchdogCatalogItem(rIt)) continue;
    var normR = normalizeCatalogItem(rIt);
    seenIds[normR.id] = true;
    var ikR = intentKeyOf(normR);
    if (ikR) {
      seenIntent[ikR] = true;
      itemsByIntent[ikR] = normR;
      if (ikR === "semantic:snapshots") mergeKeywordsInto(normR, HISTORY_KEYWORDS);
    }
    items.push(normR);
  }
  for (var bi = 0; bi < BUILTIN_ALL_FEATURES.length; bi += 1) {
    var bIt = BUILTIN_ALL_FEATURES[bi];
    if (!bIt || isBannedWatchdogCatalogItem(bIt) || seenIds[bIt.id]) continue;
    var normB = normalizeCatalogItem(bIt);
    var ikB = intentKeyOf(normB);
    if (ikB && seenIntent[ikB]) {
      // Preserve builtin search keywords when remote catalog already occupied the same intent
      if (itemsByIntent[ikB]) {
        mergeKeywordsInto(itemsByIntent[ikB], [normB.title, normB.summary].concat(Array.isArray(normB.keywords) ? normB.keywords : []));
      }
      continue;
    }
    seenIds[normB.id] = true;
    if (ikB) {
      seenIntent[ikB] = true;
      itemsByIntent[ikB] = normB;
      if (ikB === "semantic:snapshots") mergeKeywordsInto(normB, HISTORY_KEYWORDS);
    }
    items.push(normB);
  }
  // Always include an explicit, plainly titled "历史版本与快照恢复" card so searching "历史" lands directly on History/Vault first
  var hasExplicitHistoryTitle = items.some(function (it) {
    return it && String(it.title || "").indexOf("历史版本") >= 0;
  });
  if (!hasExplicitHistoryTitle) {
    var histEntry = normalizeCatalogItem({
      id: "feat-history-snapshots",
      category: "files",
      categoryLabel: "预览与历史版本",
      title: "历史版本与快照恢复",
      summary: "查看文件历史记录、改动备份与恢复上一步，随时找回历史版本。",
      keywords: HISTORY_KEYWORDS.slice(),
      actionHint: { kind: "open_view", target: "vault", label: "打开" }
    });
    seenIds[histEntry.id] = true;
    seenIntent["semantic:snapshots"] = true;
    itemsByIntent["semantic:snapshots"] = histEntry;
    items.unshift(histEntry);
  }
  // Dynamically include all mounted enabled extensions (e.g. Research Atlas) in catalog & search
  var mountedExts = Array.isArray(state.extensions) ? state.extensions : [];
  for (var ei = 0; ei < mountedExts.length; ei += 1) {
    var extObj = mountedExts[ei];
    if (!extObj || !extObj.id || extObj.enabled === false) continue;
    var extKeyId = "ext-mounted:" + String(extObj.id);
    var extIntent = "open_extension_view:" + String(extObj.id);
    if (seenIds[extKeyId] || seenIds[extObj.id] || seenIntent[extIntent]) continue;
    seenIds[extKeyId] = true;
    seenIntent[extIntent] = true;
    var extExtraKw = ["扩展", "插件", String(extObj.id), String(extObj.name || ""), String(extObj.replacesDefaultView || ""), String(extObj.replaces || "")];
    if (Array.isArray(extObj.tags)) extExtraKw = extExtraKw.concat(extObj.tags);
    if (Array.isArray(extObj.keywords)) extExtraKw = extExtraKw.concat(extObj.keywords);
    items.push(normalizeCatalogItem({
      id: extKeyId,
      category: "ext",
      categoryLabel: "开放接口与本机扩展",
      source: "extension",
      title: String(extObj.name || extObj.title || extObj.id),
      summary: String(extObj.description || extObj.summary || "本机已挂载的开放扩展面板，点击直接打开。"),
      keywords: extExtraKw,
      actionHint: { kind: "open_extension_view", target: String(extObj.id), label: "打开" }
    }));
  }

  var activeGroup = state.catalogActiveCategory || "all";
  var q = ($("catalogSearchInput") ? $("catalogSearchInput").value : "").trim().toLowerCase();
  var qNoSpace = q.replace(/\s+/g, "");

  if (catTabs) {
    var groupBtns = ['<button type="button" class="filter-chip soft-chip' + (activeGroup === "all" ? ' active' : '') + '" data-catalog-cat="all">全部分组 (' + items.length + ')</button>'];
    for (var gi = 0; gi < DAILY_CATALOG_GROUPS.length; gi += 1) {
      var g = DAILY_CATALOG_GROUPS[gi];
      var cnt = items.filter(function (it) { return g.cats.indexOf(it.category) >= 0; }).length;
      groupBtns.push('<button type="button" class="filter-chip soft-chip' + (activeGroup === g.id ? ' active' : '') + '" data-catalog-cat="' + escapeHtml(g.id) + '">' + escapeHtml(g.title) + ' (' + cnt + ')</button>');
    }
    catTabs.innerHTML = groupBtns.join("");
  }

  var activeWidgets = getVisibleWorkbenchWidgetIds(sp);
  var activeWidgetSet = {};
  for (var wi = 0; wi < activeWidgets.length; wi += 1) activeWidgetSet[activeWidgets[wi]] = true;

  function renderOneCatalogCard(it) {
    var hint = it.actionHint || {};
    var kind = hint.kind || "";
    var target = hint.target || "";
    var isWidgetCap = kind === "assemble_widget" && target;
    var isInstalledWidget = isWidgetCap && Boolean(activeWidgetSet[target]);
    var isBlindCompareItem = target === "decisions" || String(it.title || "").indexOf("交叉核对") >= 0 || String(it.title || "").indexOf("方案对比") >= 0;
    var displayTitle = isBlindCompareItem ? "两位独立盲评" : sanitizePlainCopy(it.title || it.id);
    var srcTag = it.source === "detected_ecosystem"
      ? '<span class="pill-chip">已检测到</span>'
      : (it.source === "extension" ? '<span class="pill-chip teal">扩展</span>' : (it.source === "web_ai" ? '<span class="pill-chip webai">网页 AI</span>' : ''));
    var actionBtnHtml = "";
    if (isBlindCompareItem) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-start-blind="1">立即使用</button>';
    } else if (isWidgetCap) {
      actionBtnHtml = '<button type="button" class="btn-mini' + (isInstalledWidget ? ' is-pinned-subtle' : '') + '" data-catalog-toggle-widget="' + escapeHtml(target) + '">' + (isInstalledWidget ? '撤下卡片' : '拼到右侧') + '</button>';
    } else if (kind === "mount_ecosystem") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-mount-ecosystem="' + escapeHtml(target) + '">一键开启</button>';
    } else if (kind === "open_extension_view") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-ext-stage="' + escapeHtml(target) + '">打开</button>';
    } else if (kind === "open_panel" && target === "sessions") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-sessions="1">查看会话</button>';
    } else if (kind === "open_panel" && (target === "web_ai_bridge" || target === "web_ai")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">打开</button>';
    } else if (kind === "open_panel" && (target === "api_observer" || target === "open_api")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-settings="' + escapeHtml(target) + '">配置</button>';
    } else if (kind === "open_panel" && target === "playbooks_new") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-action="playbooks_new">新建</button>';
    } else if (kind === "open_web_ai_session") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">打开</button>';
    } else if (kind === "call_organ") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="rooms">打开</button>';
    } else if (kind === "open_panel" && target === "create_space") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="createSpaceModal">新建</button>';
    } else if (kind === "open_panel" && (target === "mobile_pair" || target === "remote_relay" || target === "mobile_files")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="pairModal">打开</button>';
    } else if (kind === "open_view" && target === "blueprint") {
      var isOutlineCard = it.id === "living_blueprint" || String(it.title || "").indexOf("草稿") >= 0 || String(it.title || "").indexOf("方案") >= 0;
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="' + (isOutlineCard ? 'blueprint:outline' : 'blueprint:tickets') + '">打开</button>';
    } else if (kind === "open_view" && target) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="' + escapeHtml(target) + '">打开</button>';
    } else if (kind === "trigger_action" && target === "handoff_pack") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-copy-handoff-pack="">复制</button>';
    } else if (kind === "trigger_action" && target === "discover_kb") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-action="discover_kb">立即扫描</button>';
    } else if (kind === "trigger_action" && target === "artifact_guard") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="vault">查看</button>';
    } else {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="vault">打开</button>';
    }
    var shortSummary = sanitizePlainCopy(it.summary || "");
    if (shortSummary.length > 36) shortSummary = shortSummary.slice(0, 35) + "…";
    return '<article class="catalog-item-card' + (isInstalledWidget && !isBlindCompareItem ? ' is-active' : '') + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap">' +
          '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(displayTitle) + '</strong>' +
          srcTag +
        '</div>' +
        actionBtnHtml +
      '</div>' +
      '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.45">' + escapeHtml(shortSummary) + '</div>' +
    '</article>';
  }

  var chevronSvg = '<svg class="catalog-group-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';
  var sectionsHtml = [];
  for (var idx = 0; idx < DAILY_CATALOG_GROUPS.length; idx += 1) {
    var grp = DAILY_CATALOG_GROUPS[idx];
    if (activeGroup !== "all" && activeGroup !== grp.id) continue;
    var grpItems = items.filter(function (it) {
      if (grp.cats.indexOf(it.category) < 0) return false;
      if (!q) return true;
      var kwText = Array.isArray(it.keywords) ? it.keywords.join(" ") : String(it.keywords || "");
      var hay = sanitizePlainCopy([
        it.title,
        it.summary,
        it.example,
        it.whenToUse,
        it.humanWhenToUse,
        it.categoryLabel,
        kwText,
        it.id,
        grp.title,
        grp.sub
      ].join(" ")).toLowerCase();
      var hayNoSpace = hay.replace(/\s+/g, "");
      return hay.indexOf(q) >= 0 || (qNoSpace && hayNoSpace.indexOf(qNoSpace) >= 0);
    });
    if (grpItems.length === 0) continue;
    if (q) {
      var rankScore = function (it) {
        var tLow = sanitizePlainCopy(String(it.title || "")).toLowerCase();
        var tNoSp = tLow.replace(/\s+/g, "");
        if (tLow === q || (qNoSpace && tNoSp === qNoSpace)) return 100;
        if (tLow.indexOf(q) === 0 || (qNoSpace && tNoSp.indexOf(qNoSpace) === 0)) return 80;
        if (tLow.indexOf(q) > 0 || (qNoSpace && tNoSp.indexOf(qNoSpace) > 0)) return 60;
        var sLow = sanitizePlainCopy(String(it.summary || "")).toLowerCase();
        if (sLow.indexOf(q) >= 0) return 30;
        return 10;
      };
      grpItems = grpItems.slice().sort(function (a, b) { return rankScore(b) - rankScore(a); });
    }
    var shouldOpen = Boolean(q || activeGroup !== "all" || idx === 0);
    sectionsHtml.push({
      bestScore: q && grpItems[0] ? (function () {
        var t0 = sanitizePlainCopy(String(grpItems[0].title || "")).toLowerCase();
        if (t0 === q) return 100;
        if (t0.indexOf(q) === 0) return 80;
        if (t0.indexOf(q) > 0) return 60;
        return 10;
      })() : 0,
      html:
        '<details class="catalog-group"' + (shouldOpen ? ' open' : '') + '>' +
          '<summary>' +
            '<span class="catalog-group-head-left">' +
              chevronSvg +
              '<span class="catalog-group-title">' + escapeHtml(grp.title) + '</span>' +
              '<span class="catalog-group-sub">' + escapeHtml(grp.sub) + '</span>' +
            '</span>' +
            '<span class="pill-chip">' + grpItems.length + ' 项</span>' +
          '</summary>' +
          '<div class="catalog-group-body"><div class="catalog-grid">' + grpItems.map(renderOneCatalogCard).join("") + '</div></div>' +
        '</details>'
    });
  }
  if (q && sectionsHtml.length > 1) {
    sectionsHtml.sort(function (a, b) { return b.bestScore - a.bestScore; });
  }

  grid.className = "catalog-groups-wrap";
  grid.innerHTML = sectionsHtml.length > 0
    ? sectionsHtml.map(function (s) { return s.html; }).join("")
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:12px">未匹配到对应功能，试试换个关键词。</div>';
};

/* ===== 8. View Switching, Narrow 430px Single-Row Nav Sync & Global Render Hooks ===== */
function syncNarrowViewSelect() {
  var sel = $("narrowViewSelect");
  if (!sel) return;
  var optLive = sel.querySelector('option[value="live_session"]');
  if (optLive) {
    var curEntry = state.activeLiveSessionKey && state.liveSessionCache[state.activeLiveSessionKey];
    optLive.textContent = curEntry ? ("会话 · " + String(curEntry.title || "").slice(0, 10)) : "会话";
  }
  var v = state.activeView || "home";
  var map = { home: "home", live_session: "live_session", blueprint: "blueprint", preview: "preview", collab: "collab", rooms: "rooms" };
  var target = map[v] || "connect";
  if (sel.value !== target) sel.value = target;
}

var _baseSetActiveView = setActiveView;
setActiveView = function (viewId, opts) {
  if (viewId === "live_session") {
    hideToast();
    if (state.workbenchDrawerOpen) state.workbenchDrawerOpen = false;
    if (state.hostPopoverOpen) {
      state.hostPopoverOpen = false;
      renderTopbarHostCapsules();
    }
    state.activeView = "live_session";
    var views = document.querySelectorAll("[data-stage-view]");
    for (var i = 0; i < views.length; i += 1) {
      views[i].classList.toggle("is-active", views[i].getAttribute("data-stage-view") === "live_session");
    }
    var navs = document.querySelectorAll(".nav-item[data-view]");
    for (var j = 0; j < navs.length; j += 1) navs[j].classList.remove("is-active");
    if (isSidebarDrawerMode() && state.sidebarOpen) setSidebarOpen(false);
    renderLiveSessionPane("primary", $("liveSessionStage"));
    syncLayoutCssVars();
    renderSideWorkbench();
    renderSpaceTabsBar();
    renderSidebarSessions();
    syncNarrowViewSelect();
    syncSafetyStopVisibility();
    scheduleLiveSyncTick();
    return;
  }
  if (state.activeView === "live_session") unbindLiveSharing($("liveSessionStage"));
  _baseSetActiveView(viewId, opts);
  syncNarrowViewSelect();
  syncSafetyStopVisibility();
  scheduleLiveSyncTick();
};

switchView = function (viewId, opts) {
  return setActiveView(viewId, opts);
};

var _baseRenderAllVisible = renderAllVisible;
renderAllVisible = function () {
  _baseRenderAllVisible();
  if (state.activeView === "live_session") {
    renderLiveSessionPane("primary", $("liveSessionStage"));
  }
  if (state.splitView && state.splitView.open) {
    renderSplitPane();
  }
  syncNarrowViewSelect();
};

/* ===== 9. Drag/Drop & Paste Routing to Live Session Stage ===== */
if (typeof resolveGlobalDropTarget === "function") {
  var _baseResolveGlobalDropTarget = resolveGlobalDropTarget;
  resolveGlobalDropTarget = function () {
    var base = _baseResolveGlobalDropTarget();
    if (base === "peek") return "peek";
    var active = document.activeElement;
    if (active && active.getAttribute && active.getAttribute("data-live-input") === "split") return "live_split";
    if (state.activeView === "live_session" && state.activeLiveSessionKey) return "live_primary";
    if (state.splitView && state.splitView.open && state.splitView.kind === "session" && state.splitView.sessionKey) return "live_split";
    return base;
  };
}

if (typeof handleGlobalDroppedFiles === "function") {
  var _baseHandleGlobalDroppedFiles = handleGlobalDroppedFiles;
  handleGlobalDroppedFiles = function (files) {
    var tgt = typeof resolveGlobalDropTarget === "function" ? resolveGlobalDropTarget() : "home";
    if (tgt === "live_primary") return uploadLiveSessionFiles("primary", files);
    if (tgt === "live_split") return uploadLiveSessionFiles("split", files);
    return _baseHandleGlobalDroppedFiles(files);
  };
}

/* ===== 10. System Sleep/Resume Listener & Unified Event Binding ===== */
function handleSystemResumeSilentRefresh(_detail) {
  var now = Date.now();
  if (now - (state.lastResumeProbeMs || 0) < 2500) return;
  state.lastResumeProbeMs = now;
  fetchJson("/health", { timeoutMs: 5000 }).then(function (res) {
    if (!res.ok) return;
    if (!state.sseSource || state.sseSource.readyState === 2) {
      connectSse();
    }
    flushAllDirtyDrafts().then(function () { reconcileActiveDraftBindings(); });
    refreshCrossHarnessExtras();
    var visKeys = getActiveVisibleLiveSessionKeys();
    for (var i = 0; i < visKeys.length; i += 1) {
      fetchLiveSessionHistory(visKeys[i], { silent: true });
    }
    if (typeof triggerVisibleRefresh === "function") triggerVisibleRefresh();
    scheduleLiveSyncTick();
  });
}

function bindMultiHarnessEvents() {
  if (state.multiHarnessEventsBound) return;
  state.multiHarnessEventsBound = true;
  initSplitDividerDrag();

  var narrowSel = $("narrowViewSelect");
  if (narrowSel) {
    narrowSel.addEventListener("change", function (ev) {
      var val = ev.target ? ev.target.value : "home";
      if (val === "live_session") {
        if (state.activeLiveSessionKey && state.liveSessionCache[state.activeLiveSessionKey]) {
          setActiveView("live_session");
        } else {
          var avail = collectAllSelectableSessionsForSplit();
          if (avail.length > 0) openLiveSession(avail[0].hostId, avail[0].sessionId, { title: avail[0].title });
          else openLiveSession("antigravity", "__new__", {});
        }
      } else {
        setActiveView(val);
      }
    });
  }

  // Capture-phase click interception: route all session clicks straight into Multi-Harness Live Stage
  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    // Close live session "..." more menu on outside click
    if (state.liveMoreMenuSlot && !t.closest("[data-live-more-menu]") && !t.closest("[data-live-more-btn]")) {
      state.liveMoreMenuSlot = "";
      renderVisibleLivePanes();
    }

    var pinSplit = t.closest("[data-pin-session-split]");
    if (pinSplit) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      openSplitView({
        kind: "session",
        hostId: pinSplit.getAttribute("data-pin-session-split"),
        sessionId: pinSplit.getAttribute("data-session-id") || "__new__",
        title: pinSplit.getAttribute("data-session-title") || ""
      });
      return;
    }

    var sessClick = t.closest("[data-open-session-peek]");
    if (sessClick) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      openLiveSession(
        sessClick.getAttribute("data-open-session-peek"),
        sessClick.getAttribute("data-session-id") || "__new__",
        { title: sessClick.getAttribute("data-session-title") || "" }
      );
      return;
    }

    var hostClick = t.closest("[data-open-host-peek]");
    if (hostClick) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var hId = hostClick.getAttribute("data-open-host-peek") || "antigravity";
      var hObj = getUnifiedHostsList().find(function (h) { return h.hostId === hId; }) || null;
      var firstSess = hObj && Array.isArray(hObj.sessions) && hObj.sessions.length > 0 ? hObj.sessions[0] : null;
      if (firstSess) {
        var firstSid = String(firstSess.sessionId || firstSess.id || "__new__");
        openLiveSession(hId, firstSid, { title: sanitizeSessionDisplayTitle(firstSess.title || firstSess.name || "", hId, firstSess) });
      } else {
        openLiveSession(hId, "__new__", {});
      }
      return;
    }

    var drillClick = t.closest("[data-drill-compare-session]");
    if (drillClick) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      openLiveSession(
        drillClick.getAttribute("data-drill-compare-session"),
        drillClick.getAttribute("data-session-id") || "__new__",
        {}
      );
      return;
    }

    var closeTabBtn = t.closest("[data-close-live-tab]");
    if (closeTabBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      closeLiveSessionTab(closeTabBtn.getAttribute("data-close-live-tab"));
      return;
    }

    var openTabBtn = t.closest("[data-open-live-tab]");
    if (openTabBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var tabKey = openTabBtn.getAttribute("data-open-live-tab");
      var tabEntry = state.liveSessionCache[tabKey];
      if (tabEntry) openLiveSession(tabEntry.hostId, tabEntry.sessionId, { title: tabEntry.title });
      return;
    }

    if (t.closest("#toggleSplitViewBtn")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      toggleSplitView();
      return;
    }
    if (t.closest("#splitExpandPreviewBtn")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      expandSplitPreviewToMain();
      return;
    }
    if (t.closest("#splitCloseBtn")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      closeSplitView();
      return;
    }
    if (t.closest("#splitSwapBtn")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      swapSplitPanes();
      return;
    }

    // Toggle per-host sidebar session expand/collapse (single truth, never conflicts with host peek)
    var expandHostSessBtn = t.closest("[data-toggle-expand-host-sessions]");
    if (expandHostSessBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var ehId = String(expandHostSessBtn.getAttribute("data-toggle-expand-host-sessions") || "").trim();
      if (ehId) {
        if (!state.expandedSessionHosts || typeof state.expandedSessionHosts !== "object") {
          state.expandedSessionHosts = {};
        }
        var nextExp = !Boolean(state.expandedSessionHosts[ehId]);
        state.expandedSessionHosts[ehId] = nextExp;
        if (typeof setSidebarSessionHostExpandedAll === "function") {
          setSidebarSessionHostExpandedAll(ehId, nextExp);
        }
        renderSidebarSessions();
      }
      return;
    }

    var retryBtn = t.closest("[data-live-retry]");
    if (retryBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var retryKey = retryBtn.getAttribute("data-live-retry") || "";
      var retryEntry = retryKey && state.liveSessionCache ? state.liveSessionCache[retryKey] : null;
      if (retryEntry) {
        // Re-calibrate workspaceDir from latest host session metadata to self-heal stale cwd errors
        var retryMeta = findSessionMetaInHosts(retryEntry.hostId, retryEntry.sessionId);
        if (retryMeta && typeof retryMeta.workspaceDir === "string" && retryMeta.workspaceDir.trim()) {
          retryEntry.workspaceDir = retryMeta.workspaceDir.trim();
          syncOpenLiveTabWorkspace(retryEntry.key, retryEntry.workspaceDir);
        } else if (retryEntry.sessionId !== "__new__" && retryEntry.error && /(?:目录|workspace|cwd|匹配|校验|不一致|mismatch)/i.test(retryEntry.error)) {
          retryEntry.workspaceDir = "";
        }
        retryEntry.error = "";
        retryEntry.fetchingLatest = false;
        retryEntry.forceScrollBottom = true;
        retryEntry.stickBottom = true;
        fetchLiveSessionHistory(retryEntry.key, { silent: false, forceScrollBottom: true });
      }
      return;
    }

    var moreBtn = t.closest("[data-live-more-btn]");
    if (moreBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var mSlot = moreBtn.getAttribute("data-live-more-btn");
      state.liveMoreMenuSlot = state.liveMoreMenuSlot === mSlot ? "" : mSlot;
      renderVisibleLivePanes();
      return;
    }

    var refBtn = t.closest("[data-live-refresh]");
    if (refBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var rSlot = refBtn.getAttribute("data-live-refresh");
      var rEntry = getLiveSessionEntryForSlot(rSlot);
      if (rEntry) fetchLiveSessionHistory(rEntry.key, { silent: false });
      return;
    }

    var loadEarlierBtn = t.closest("[data-live-load-earlier]");
    if (loadEarlierBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var leKey = loadEarlierBtn.getAttribute("data-live-load-earlier");
      var leEntry = leKey && state.liveSessionCache[leKey];
      if (leEntry && leEntry.nextCursor && !leEntry.loadingEarlier) {
        fetchLiveSessionHistory(leKey, { silent: true, cursor: leEntry.nextCursor });
      }
      return;
    }

    var togHandoff = t.closest("[data-live-toggle-handoff]");
    if (togHandoff) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var hSlot = togHandoff.getAttribute("data-live-toggle-handoff");
      var hEntry = getLiveSessionEntryForSlot(hSlot);
      if (hEntry) {
        hEntry.relayMode = hEntry.relayMode === "handoff" ? "direct" : "handoff";
        state.liveMoreMenuSlot = "";
        renderVisibleLivePanes();
      }
      return;
    }

    var clrModel = t.closest("[data-live-clear-model]");
    if (clrModel) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var cmEntry = getLiveSessionEntryForSlot(clrModel.getAttribute("data-live-clear-model"));
      if (cmEntry) {
        cmEntry.model = "";
        renderVisibleLivePanes();
      }
      return;
    }

    var newSessBtn = t.closest("[data-live-new-session]");
    if (newSessBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var nsHost = newSessBtn.getAttribute("data-live-new-session");
      var nsSlot = newSessBtn.getAttribute("data-live-slot") || "primary";
      state.liveMoreMenuSlot = "";
      if (nsSlot === "split") openSplitView({ kind: "session", hostId: nsHost, sessionId: "__new__" });
      else openLiveSession(nsHost, "__new__", {});
      return;
    }

    var attBtn = t.closest("[data-live-attach]");
    if (attBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var aSlot = attBtn.getAttribute("data-live-attach");
      var fileInp = document.querySelector('[data-live-file="' + aSlot + '"]');
      if (fileInp && typeof fileInp.click === "function") fileInp.click();
      return;
    }

    var rmAttP = t.closest("[data-live-rm-att-primary]");
    if (rmAttP) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var pIdx = Number(rmAttP.getAttribute("data-live-rm-att-primary"));
      var pEntry = getLiveSessionEntryForSlot("primary");
      if (pEntry && isFinite(pIdx)) {
        pEntry.attachments = (pEntry.attachments || []).filter(function (_, idx) { return idx !== pIdx; });
        renderVisibleLivePanes();
      }
      return;
    }

    var rmAttS = t.closest("[data-live-rm-att-split]");
    if (rmAttS) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var sIdx = Number(rmAttS.getAttribute("data-live-rm-att-split"));
      var sEntry = getLiveSessionEntryForSlot("split");
      if (sEntry && isFinite(sIdx)) {
        sEntry.attachments = (sEntry.attachments || []).filter(function (_, idx) { return idx !== sIdx; });
        renderVisibleLivePanes();
      }
      return;
    }

    var sendBtn = t.closest("[data-live-send]");
    if (sendBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      sendLiveSessionMessage(sendBtn.getAttribute("data-live-send"));
      return;
    }

    var restoreFailedBtn = t.closest("[data-live-restore-failed]");
    if (restoreFailedBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var rfFeed = restoreFailedBtn.closest("[data-live-feed]");
      var rfSlot = restoreFailedBtn.getAttribute("data-live-slot") || (rfFeed ? rfFeed.getAttribute("data-live-feed") : "") || "primary";
      restoreFailedLiveMessage(
        rfSlot,
        restoreFailedBtn.getAttribute("data-live-restore-failed"),
        restoreFailedBtn.getAttribute("data-live-session-key") || ""
      );
      return;
    }

    var copyFailedBtn = t.closest("[data-live-copy-failed]");
    if (copyFailedBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var cfFeed = copyFailedBtn.closest("[data-live-feed]");
      var cfSlot = copyFailedBtn.getAttribute("data-live-slot") || (cfFeed ? cfFeed.getAttribute("data-live-feed") : "") || "primary";
      copyFailedLiveMessage(
        cfSlot,
        copyFailedBtn.getAttribute("data-live-copy-failed"),
        copyFailedBtn.getAttribute("data-live-session-key") || "",
        copyFailedBtn
      );
      return;
    }

    var dismissFailedBtn = t.closest("[data-live-dismiss-failed]");
    if (dismissFailedBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var dfFeed = dismissFailedBtn.closest("[data-live-feed]");
      var dfSlot = dismissFailedBtn.getAttribute("data-live-slot") || (dfFeed ? dfFeed.getAttribute("data-live-feed") : "") || "primary";
      dismissFailedLiveMessage(
        dfSlot,
        dismissFailedBtn.getAttribute("data-live-dismiss-failed"),
        dismissFailedBtn.getAttribute("data-live-session-key") || ""
      );
      return;
    }

    var newPill = t.closest("[data-live-new-pill]");
    if (newPill) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var npSlot = newPill.getAttribute("data-live-new-pill") || "primary";
      var npEntry = getLiveSessionEntryForSlot(npSlot);
      if (npEntry) {
        if (typeof getLiveSlotScrollState === "function") {
          var npSs = getLiveSlotScrollState(npEntry, npSlot);
          if (npSs) {
            npSs.stickBottom = true;
            npSs.hasNewBelow = false;
          }
        }
        if (npSlot === "primary") {
          npEntry.stickBottom = true;
          npEntry.hasNewBelow = false;
        }
      }
      var npFeed = document.querySelector('[data-live-feed="' + npSlot + '"]');
      if (npFeed) {
        if (typeof snapLiveFeedToBottom === "function") snapLiveFeedToBottom(npFeed, npEntry, npSlot);
        else npFeed.scrollTop = npFeed.scrollHeight;
      }
      newPill.classList.add("hidden");
      return;
    }

    var copyCodeBtn = t.closest("[data-copy-code]");
    if (copyCodeBtn) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var codeText = getRegisteredCodeText(copyCodeBtn.getAttribute("data-copy-code"));
      if (codeText) {
        copyToClipboard(codeText, "已复制代码");
        copyCodeBtn.textContent = "已复制";
        setTimeout(function () { copyCodeBtn.textContent = "复制"; }, 1400);
      }
      return;
    }

    var liveImgBtn = t.closest("[data-live-img-url]");
    if (liveImgBtn && !liveImgBtn.getAttribute("data-preview-att-key")) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      openAttachmentPreviewModal({
        name: liveImgBtn.getAttribute("data-live-img-title") || "图片预览",
        kind: "image",
        mime: "image/png",
        url: liveImgBtn.getAttribute("data-live-img-url") || ""
      });
      return;
    }

    var jumpRecent = t.closest("[data-jump-recent-preview-ws]");
    if (jumpRecent) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      var rWs = jumpRecent.getAttribute("data-jump-recent-preview-ws") || "";
      var rVer = jumpRecent.getAttribute("data-jump-recent-preview-ver") || "";
      if (rWs) {
        if (!sameWorkspace(rWs, getTargetWorkspaceDir())) switchWorkspace(rWs, { silentToast: true });
        if (rVer) state.activePreviewVersionId = rVer;
        setActiveView("preview");
        refreshActivePreviewSurface(true);
        showToast("已切换到「" + workspaceBaseName(rWs) + "」查看预览");
      }
      return;
    }
  }, true);

  // Delegated input, keydown, change & paste for Live Session Stage (Primary + Split)
  document.addEventListener("input", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var liveSlot = el.getAttribute("data-live-input");
    if (liveSlot) {
      autoResizeLiveTextarea(el);
      var entry = getLiveSessionEntryForSlot(liveSlot);
      if (entry) {
        recordLocalInputDraft(getLiveSessionDraftKey(entry.hostId, entry.sessionId), el.value, {
          relayMode: entry.relayMode || "direct",
          title: entry.handoffTitle || "",
          attachments: Array.isArray(entry.attachments) ? entry.attachments.slice() : []
        });
      }
      return;
    }
    var hTitleSlot = el.getAttribute("data-live-handoff-title");
    if (hTitleSlot) {
      var hEntry = getLiveSessionEntryForSlot(hTitleSlot);
      if (hEntry) hEntry.handoffTitle = el.value;
    }
  });

  document.addEventListener("keydown", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var liveSlot = el.getAttribute("data-live-input");
    if (liveSlot && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !state.isComposing) {
      ev.preventDefault();
      sendLiveSessionMessage(liveSlot);
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev && ev.target;
    if (!el) return;
    if (el.id === "splitTargetSelect") {
      var val = String(el.value || "rooms");
      if (val.indexOf("session:") === 0) {
        var sk = val.slice(8);
        var parts = sk.split("::");
        openSplitView({ kind: "session", hostId: parts[0], sessionId: parts.slice(1).join("::") });
      } else if (val === "preview") {
        openSplitView({ kind: "preview", previewWorkspaceDir: "", previewVersionId: "", previewLabel: "" });
      } else {
        openSplitView({ kind: "rooms" });
      }
      return;
    }
    if (el.getAttribute) {
      var modelSlot = el.getAttribute("data-live-model-select");
      if (modelSlot) {
        var mEntry = getLiveSessionEntryForSlot(modelSlot);
        if (mEntry) {
          mEntry.model = el.value || "";
          state.liveMoreMenuSlot = "";
          renderVisibleLivePanes();
        }
        return;
      }
      var fileSlot = el.getAttribute("data-live-file");
      if (fileSlot && el.files && el.files.length > 0) {
        uploadLiveSessionFiles(fileSlot, el.files);
        el.value = "";
      }
    }
  });

  // Paste screenshot/file directly into Live Session composer
  document.addEventListener("paste", function (ev) {
    if (typeof extractClipboardFiles !== "function") return;
    var active = document.activeElement;
    var liveSlot = active && active.getAttribute ? active.getAttribute("data-live-input") : "";
    if (!liveSlot && state.activeView === "live_session" && state.activeLiveSessionKey) {
      var activeTag = active && active.tagName ? String(active.tagName).toUpperCase() : "";
      if (activeTag !== "INPUT" && activeTag !== "TEXTAREA" && !(active && active.isContentEditable)) {
        liveSlot = "primary";
      }
    }
    if (!liveSlot) return;
    var files = extractClipboardFiles(ev);
    if (!files.length) return;
    ev.preventDefault();
    uploadLiveSessionFiles(liveSlot, files);
  }, true);

  // Flush deferred hot-reload cleanly once user leaves an editable field
  document.addEventListener("focusout", function () {
    setTimeout(function () {
      if (state.pendingAutoReloadBuildId && !isUserEditingInput() && typeof flushPendingAutoReload === "function") {
        flushPendingAutoReload();
      }
    }, 120);
  });

  // Preview iframe feedback PostMessage loop + Sleep/Resume silent probe
  window.addEventListener("message", function (ev) {
    var myOrigin = typeof getSameOrigin === "function" ? getSameOrigin() : "";
    if (ev.origin && myOrigin && ev.origin !== myOrigin) return;
    var msg = ev && ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "exo:preview-feedback") {
      dispatchPreviewFeedbackToProject(msg);
    }
  });

  window.addEventListener("exo:system-resume", function (ev) {
    handleSystemResumeSilentRefresh(ev && ev.detail);
  });

  document.addEventListener("visibilitychange", function () {
    if (document.hidden) {
      if (state.liveSyncTimer) {
        clearTimeout(state.liveSyncTimer);
        state.liveSyncTimer = null;
      }
    } else {
      handleSystemResumeSilentRefresh();
    }
  });
}

var _baseBindEvents = bindEvents;
bindEvents = function () {
  _baseBindEvents();
  bindMultiHarnessEvents();
  bindWorkflowEvents();
};

/* ===== 11. Generic Workflows Controller, Live Sync & Collab Stage Wrapper ===== */
function normalizeWorkflowOverviewData(raw) {
  var d = raw && typeof raw === "object" ? raw : {};
  var defs = Array.isArray(d.definitions) ? d.definitions.filter(Boolean) : [];
  var runs = Array.isArray(d.runs) ? d.runs.filter(Boolean) : [];
  var waitingFromRuns = 0;
  var activeFromRuns = 0;
  for (var i = 0; i < runs.length; i += 1) {
    var st = String(runs[i].status || "").trim().toLowerCase();
    if (st === "waiting_human" || st === "waiting_gate" || st === "needs_human") {
      waitingFromRuns += 1;
      activeFromRuns += 1;
    } else if (st === "running" || st === "active" || st === "in_progress") {
      activeFromRuns += 1;
    }
  }
  return {
    definitions: defs,
    runs: runs,
    definitionCount: typeof d.definitionCount === "number" ? d.definitionCount : defs.length,
    runCount: typeof d.runCount === "number" ? d.runCount : runs.length,
    activeRunCount: typeof d.activeRunCount === "number" ? Math.max(d.activeRunCount, activeFromRuns) : activeFromRuns,
    waitingHumanCount: typeof d.waitingHumanCount === "number" ? Math.max(d.waitingHumanCount, waitingFromRuns) : waitingFromRuns,
    loaded: true,
    loading: false,
    error: ""
  };
}

function fetchWorkflowOverview(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var ws = getTargetWorkspaceDir();
  var seq = (state.workflowFetchSeq || 0) + 1;
  state.workflowFetchSeq = seq;
  if (!cfg.silent) {
    state.workflowOverview = Object.assign({}, state.workflowOverview, { loading: true, error: "" });
    if (state.activeView === "collab") renderCollabStage();
  }
  var url = API + "/workflows" + (ws ? ("?workspaceDir=" + encodeURIComponent(ws)) : "");
  return fetchJson(url, { timeoutMs: 12000 }).then(function (res) {
    if (state.workflowFetchSeq !== seq) return res;
    var d = res && res.data && typeof res.data === "object" ? res.data : null;
    if (res.ok && d && d.ok !== false) {
      state.workflowOverview = normalizeWorkflowOverviewData(d);
    } else {
      var errMsg = res.status === 404
        ? "工作流接口正在就绪中，稍后点击刷新即可查看。"
        : sanitizePlainCopy((d && (d.error || d.message)) || res.error || "暂未能读取工作流列表，请稍后重试。");
      state.workflowOverview = Object.assign({}, state.workflowOverview, {
        loaded: true,
        loading: false,
        error: cfg.silent && state.workflowOverview.loaded ? state.workflowOverview.error : errMsg
      });
    }
    syncCollabNavVisibility();
    if (typeof renderGlobalBadges === "function") renderGlobalBadges();
    renderSideWorkbench();
    if (state.activeView === "collab") renderCollabStage();
    return res;
  });
}

function scheduleWorkflowSilentRefresh() {
  if (state.workflowSseTimer) return;
  state.workflowSseTimer = setTimeout(function () {
    state.workflowSseTimer = null;
    fetchWorkflowOverview({ silent: true });
  }, 260);
}

function postWorkflowAction(action, args) {
  return fetchJson(API + "/workflows/action", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: action, args: args || {} }),
    timeoutMs: 30000
  });
}

function openWorkflowPreview(workspaceDir, previewVersionId) {
  var ws = String(workspaceDir || "").trim();
  var ver = String(previewVersionId || "").trim();
  if (ws && !sameWorkspace(ws, getTargetWorkspaceDir())) {
    switchWorkspace(ws, { silentToast: true });
  }
  if (ver) {
    state.activePreviewVersionId = ver;
    state.userChoseBuiltinPreview = true;
  }
  state.previewMenuOpen = false;
  setActiveView("preview");
  refreshActivePreviewSurface(true);
  var label = ws ? cleanHumanWorkspaceName("", ws) : "当前项目";
  showToast("已打开「" + label + "」的预览画廊");
}

function openWorkflowSplitPreview(workspaceDir, previewVersionId, previewLabel) {
  var ws = String(workspaceDir || getTargetWorkspaceDir() || "").trim();
  var ver = String(previewVersionId || "").trim();
  var lbl = String(previewLabel || "").trim();
  openSplitView({
    kind: "preview",
    workspaceDir: ws,
    versionId: ver,
    previewWorkspaceDir: ws,
    previewVersionId: ver,
    previewLabel: lbl || "侧面预览"
  });
  showToast(lbl ? ("已在右侧打开「" + lbl + "」侧面预览") : "已在右侧打开本轮侧面预览");
}

function openWorkspaceLocalFile(workspaceDir, relPath, reveal) {
  var ws = String(workspaceDir || getTargetWorkspaceDir() || "").trim();
  var rel = String(relPath || "").trim();
  var isReveal = Boolean(reveal);
  if (!ws || !rel) {
    showToast("未找到可打开的项目文件路径");
    return Promise.resolve({ ok: false });
  }
  var shortName = rel.split(/[\\/]/).filter(Boolean).pop() || rel;
  return fetchJson(API + "/workspace/open-file", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      workspaceDir: ws,
      relPath: rel,
      reveal: isReveal
    }),
    timeoutMs: 12000
  }).then(function (res) {
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && d.ok !== false) {
      var fn = d.fileName || shortName;
      showToast(isReveal ? ("已在文件夹中定位 " + fn) : ("正在用默认程序打开 " + fn));
    } else {
      showToast(sanitizePlainCopy((d && (d.error || d.message)) || (res && res.error) || "暂时无法打开该文件"));
    }
    return res;
  });
}

function formatWorkflowWakeupToast(baseMsg, wakeup) {
  var base = String(baseMsg || "").trim();
  if (!wakeup || typeof wakeup !== "object" || !wakeup.attempted) return base;
  if (wakeup.ok) {
    var target = String(wakeup.title || wakeup.hostId || "对应会话").trim();
    return base + "，并已自动唤醒「" + target + "」";
  }
  return base + "（暂未自动匹配到关联会话，请切到对应对话窗口提醒继续）";
}

function submitWorkflowGateCustomFeedback(runId, workspaceDir) {
  var rid = String(runId || "").trim();
  if (!rid || state.workflowPendingActionKey) return Promise.resolve();
  var inp = document.querySelector ? document.querySelector('[data-wf-feedback-input="' + rid + '"]') : null;
  var typed = inp
    ? String(inp.value || "").trim()
    : String((state.workflowFeedbackDrafts && state.workflowFeedbackDrafts[rid]) || "").trim();
  if (!typed) {
    showToast("请先在输入框写下你的具体修改意见");
    if (inp && typeof inp.focus === "function") inp.focus();
    return Promise.resolve();
  }
  var ws = String(workspaceDir || (inp && typeof inp.getAttribute === "function" ? inp.getAttribute("data-wf-ws") : "") || "").trim();
  return submitWorkflowGateDecision(rid, ws, "continue", "");
}

function submitWorkflowGateDecision(runId, workspaceDir, decision, optText, extraOpts) {
  var rid = String(runId || "").trim();
  if (!rid || state.workflowPendingActionKey) return Promise.resolve();
  var extra = (extraOpts && typeof extraOpts === "object") ? extraOpts : {};
  var runs = (state.workflowOverview && Array.isArray(state.workflowOverview.runs)) ? state.workflowOverview.runs : [];
  var run = runs.find(function (r) { return r && String(r.runId || "") === rid; }) || null;
  var curRound = run && run.currentRound != null ? Number(run.currentRound) : 1;
  var ws = String(workspaceDir || (run && run.workspaceDir) || getTargetWorkspaceDir() || "").trim();

  var inp = document.querySelector ? document.querySelector('[data-wf-feedback-input="' + rid + '"]') : null;
  var typedNote = inp ? String(inp.value || "").trim() : String((state.workflowFeedbackDrafts && state.workflowFeedbackDrafts[rid]) || "").trim();
  var chosenText = String(optText || "").trim();
  var feedback = "";
  if (typeof extra.feedbackOverride === "string" && extra.feedbackOverride.trim()) {
    feedback = extra.feedbackOverride.trim();
  } else if (chosenText && typedNote && chosenText !== typedNote) {
    feedback = chosenText + " — " + typedNote;
  } else {
    feedback = typedNote || chosenText || (decision === "approve_finish" ? "通过并完成" : (decision === "rollback" ? "回退到上一轮" : "继续下一轮"));
  }

  var args = {
    runId: rid,
    workspaceDir: ws || undefined,
    decision: decision,
    feedback: feedback
  };
  if (decision === "rollback") {
    args.rollbackToRound = Math.max(0, (isFinite(curRound) ? curRound : 1) - 1);
  }
  if (extra.confirmVersionChange === true) args.confirmVersionChange = true;
  if (extra.override === true) args.override = true;

  state.workflowPendingActionKey = "gate:" + rid;
  if (state.activeView === "collab") renderCollabStage();

  return postWorkflowAction("submit_human_feedback", args).then(function (res) {
    state.workflowPendingActionKey = "";
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res.ok && d.ok !== false) {
      if (state.workflowFeedbackDrafts) delete state.workflowFeedbackDrafts[rid];
      if (state.workflowGateConfirm) delete state.workflowGateConfirm[rid];
      var okMsg = decision === "approve_finish"
        ? "已通过并完成本工作流"
        : (decision === "rollback" ? "已提交回退指令" : "已提交确认意见，继续下一轮");
      showToast(formatWorkflowWakeupToast(okMsg, d.wakeup));
      fetchWorkflowOverview({ silent: true });
      refreshWorkspacesOverview();
      refreshWorkbenchState();
      refreshSurfaceState();
    } else if (d.versionChanged === true || d.reason === "artifact_version_changed") {
      if (!state.workflowGateConfirm) state.workflowGateConfirm = {};
      state.workflowGateConfirm[rid] = {
        kind: "versionChanged",
        workspaceDir: ws,
        decision: decision,
        optText: chosenText,
        feedback: feedback
      };
      showToast("目标文件在等待确认期间有新改动，请在卡片下方点「确认新版并继续」");
      if (state.activeView === "collab") renderCollabStage();
    } else if (d.conflict === true && d.reason === "already_decided") {
      if (!state.workflowGateConfirm) state.workflowGateConfirm = {};
      state.workflowGateConfirm[rid] = {
        kind: "override",
        workspaceDir: ws,
        decision: decision,
        optText: chosenText,
        feedback: feedback
      };
      showToast("本轮已有确认记录，请在卡片下方确认是否用新意见覆盖");
      if (state.activeView === "collab") renderCollabStage();
    } else {
      showToast(sanitizePlainCopy(d.error || d.message || res.error || "提交失败，请重试"));
      if (state.activeView === "collab") renderCollabStage();
    }
    return res;
  });
}

function resolveWorkflowTargetWorkspace(workflowId, explicitWs) {
  var targetWs = String(explicitWs || getTargetWorkspaceDir() || "").trim();
  if (targetWs) return targetWs;
  var wf = state.workflowOverview || {};
  var defs = Array.isArray(wf.definitions) ? wf.definitions : [];
  var def = defs.find(function (x) { return x && x.id === workflowId; }) || null;
  if (def && def.workspaceDir) return String(def.workspaceDir).trim();
  var runs = Array.isArray(wf.runs) ? wf.runs : [];
  var rel = runs.find(function (r) { return r && r.workflowId === workflowId && r.workspaceDir; }) || null;
  if (rel && rel.workspaceDir) return String(rel.workspaceDir).trim();
  return "";
}

function startWorkflowRunFromForm(workflowId, explicitWs) {
  var wfId = String(workflowId || "").trim();
  if (!wfId || state.workflowPendingActionKey) return Promise.resolve();
  var inp = document.querySelector ? document.querySelector('[data-wf-start-goal="' + wfId + '"]') : null;
  var goal = inp ? String(inp.value || "").trim() : String((state.workflowGoalDrafts && state.workflowGoalDrafts[wfId]) || "").trim();
  if (!goal) {
    showToast("请先输入本轮要达成的目标");
    if (inp && typeof inp.focus === "function") inp.focus();
    return Promise.resolve();
  }
  var targetWs = resolveWorkflowTargetWorkspace(wfId, explicitWs);
  state.workflowPendingActionKey = "start:" + wfId;
  if (state.activeView === "collab") renderCollabStage();

  return postWorkflowAction("start", {
    workflowId: wfId,
    goal: goal,
    workspaceDir: targetWs || undefined
  }).then(function (res) {
    state.workflowPendingActionKey = "";
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res.ok && d.ok !== false) {
      if (state.workflowGoalDrafts) delete state.workflowGoalDrafts[wfId];
      state.workflowStartOpenId = "";
      showToast("已启动新一轮工作流并先存了一份备份");
      fetchWorkflowOverview({ silent: true });
      refreshWorkspacesOverview();
      refreshWorkbenchState();
    } else {
      showToast(sanitizePlainCopy(d.error || d.message || res.error || "启动工作流失败，请重试"));
      if (state.activeView === "collab") renderCollabStage();
    }
    return res;
  });
}

function buildWorkflowLaunchPrompt(def, goal, workspaceDir) {
  var title = (def && def.title) || (def && def.id) || "已保存的工作流";
  var lines = [
    "请按已保存的工作流「" + title + "」" + (def && def.id ? ("（" + def.id + "）") : "") + "执行新一轮任务。"
  ];
  if (goal) lines.push("本轮目标：" + goal);
  else lines.push("本轮目标：请先确认本轮要处理的目标与输入，然后按工作流步骤推进。");
  if (workspaceDir) lines.push("项目目录：" + workspaceDir);
  if (def && Array.isArray(def.steps) && def.steps.length > 0) {
    var stepLine = def.steps.map(function (s, idx) {
      return (idx + 1) + ". " + String((s && (s.title || s.id)) || ("步骤 " + (idx + 1)));
    }).join(" → ");
    lines.push("流程步骤：" + stepLine);
  }
  if (def && def.stopRule && (def.stopRule.description || def.stopRule.metricKey)) {
    var sr = [def.stopRule.description, def.stopRule.metricKey ? (def.stopRule.metricKey + (def.stopRule.target != null ? (" → " + def.stopRule.target) : "")) : ""].filter(Boolean).join(" · ");
    if (sr) lines.push("完成标准：" + sr);
  }
  lines.push("请在关键改动前做好备份，并在人工确认节点停下等我确认。");
  return lines.join("\n");
}

function launchWorkflowInNewSession(workflowId, explicitWs, explicitHostId) {
  var wfId = String(workflowId || "").trim();
  if (!wfId) return;
  var wf = state.workflowOverview || {};
  var defs = Array.isArray(wf.definitions) ? wf.definitions : [];
  var def = defs.find(function (x) { return x && x.id === wfId; }) || null;
  var goalInp = document.querySelector ? document.querySelector('[data-wf-start-goal="' + wfId + '"]') : null;
  var goal = goalInp ? String(goalInp.value || "").trim() : String((state.workflowGoalDrafts && state.workflowGoalDrafts[wfId]) || "").trim();
  var hostSel = document.querySelector ? document.querySelector('[data-wf-launch-host="' + wfId + '"]') : null;
  var hostId = String(explicitHostId || (hostSel && hostSel.value) || (state.workflowLaunchHostByDef && state.workflowLaunchHostByDef[wfId]) || "antigravity").trim().toLowerCase();
  if (!hostId) hostId = "antigravity";
  var targetWs = resolveWorkflowTargetWorkspace(wfId, explicitWs);
  var promptText = buildWorkflowLaunchPrompt(def, goal, targetWs);
  var draftKey = getLiveSessionDraftKey(hostId, "__new__");
  if (typeof recordLocalInputDraft === "function") {
    recordLocalInputDraft(draftKey, promptText, { relayMode: "direct" }, { immediate: true, localOnly: true });
  }
  state.workflowStartOpenId = "";
  openLiveSession(hostId, "__new__", {
    workspaceDir: targetWs || undefined,
    title: (def && def.title) ? (def.title + " · 新会话") : "工作流新会话"
  });
  var liveInp = document.querySelector ? document.querySelector('[data-live-input="primary"]') : null;
  if (liveInp) {
    liveInp.value = promptText;
    autoResizeLiveTextarea(liveInp);
    try { liveInp.focus(); } catch (e) {}
  }
  showToast("已打开 " + friendlyHostName(hostId, hostId) + " 新会话并填好启动指令，确认后直接回车发送");
}

function ensureWorkflowBranchDraft(baseWorkflowId) {
  var bid = String(baseWorkflowId || "").trim();
  if (!bid) return null;
  if (!state.workflowBranchDrafts || typeof state.workflowBranchDrafts !== "object") {
    state.workflowBranchDrafts = {};
  }
  if (!state.workflowBranchDrafts[bid] || typeof state.workflowBranchDrafts[bid] !== "object") {
    state.workflowBranchDrafts[bid] = { title: "", branchNotes: "", stepId: "", stepTitle: "" };
  }
  return state.workflowBranchDrafts[bid];
}

function submitWorkflowBranchFromForm(baseWorkflowId) {
  var baseId = String(baseWorkflowId || "").trim();
  if (!baseId || state.workflowPendingActionKey) return Promise.resolve();
  var draft = (state.workflowBranchDrafts && state.workflowBranchDrafts[baseId]) || {};
  var escAttr = baseId.replace(/"/g, '\\"');
  var titleInp = document.querySelector ? document.querySelector('[data-wf-branch-title="' + escAttr + '"]') : null;
  var noteInp = document.querySelector ? document.querySelector('[data-wf-branch-note="' + escAttr + '"]') : null;
  var stepSel = document.querySelector ? document.querySelector('[data-wf-branch-step="' + escAttr + '"]') : null;
  var stepTitleInp = document.querySelector ? document.querySelector('[data-wf-branch-step-title="' + escAttr + '"]') : null;

  var title = titleInp ? String(titleInp.value || "").trim() : String(draft.title || "").trim();
  if (!title) {
    showToast("请先输入新分支的名称");
    if (titleInp && typeof titleInp.focus === "function") titleInp.focus();
    return Promise.resolve();
  }
  var branchNotes = noteInp ? String(noteInp.value || "").trim() : String(draft.branchNotes || "").trim();
  var stepId = stepSel ? String(stepSel.value || "").trim() : String(draft.stepId || "").trim();
  var stepTitle = stepTitleInp ? String(stepTitleInp.value || "").trim() : String(draft.stepTitle || "").trim();

  var payload = {
    baseWorkflowId: baseId,
    title: title
  };
  if (branchNotes) payload.branchNotes = branchNotes;
  if (stepId && stepTitle) {
    payload.stepOverrides = {};
    payload.stepOverrides[stepId] = { title: stepTitle };
  }

  state.workflowPendingActionKey = "branch:" + baseId;
  if (state.activeView === "collab") renderCollabStage();

  return postWorkflowAction("branch", payload).then(function (res) {
    state.workflowPendingActionKey = "";
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && d.ok !== false) {
      if (state.workflowBranchDrafts) delete state.workflowBranchDrafts[baseId];
      state.workflowBranchOpenId = "";
      showToast("已创建微调分支「" + title + "」");
      fetchWorkflowOverview({ silent: true });
    } else {
      var rawErr = (d && (d.error || d.message)) || (res && res.error) || "创建微调分支失败，请重试";
      var humanized = typeof humanizeUiError === "function" ? humanizeUiError(rawErr, "创建微调分支失败，请重试") : rawErr;
      showToast(sanitizePlainCopy(humanized));
      if (state.activeView === "collab") renderCollabStage();
    }
    return res;
  });
}

function rollbackWorkflowRun(runId, workspaceDir, toRound) {
  var rid = String(runId || "").trim();
  var roundNum = Number(toRound);
  if (!rid || !isFinite(roundNum) || roundNum < 0 || state.workflowPendingActionKey) return Promise.resolve();
  var confirmKey = rid + "::" + String(roundNum);
  var ws = String(workspaceDir || getTargetWorkspaceDir() || "").trim();
  state.workflowConfirmRollbackKey = "";
  state.workflowPendingActionKey = "rollback:" + confirmKey;
  if (state.activeView === "collab") renderCollabStage();

  return postWorkflowAction("rollback", {
    runId: rid,
    workspaceDir: ws || undefined,
    toRound: roundNum,
    reason: "用户在桌面工作流面板回退至第 " + roundNum + " 轮快照"
  }).then(function (res) {
    state.workflowPendingActionKey = "";
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res.ok && d.ok !== false) {
      showToast(formatWorkflowWakeupToast("已回退到第 " + roundNum + " 轮快照", d.wakeup));
      fetchWorkflowOverview({ silent: true });
      refreshWorkbenchState();
      refreshWorkspacesOverview();
    } else {
      showToast(sanitizePlainCopy(d.error || d.message || res.error || "回滚快照失败，请重试"));
      if (state.activeView === "collab") renderCollabStage();
    }
    return res;
  });
}

function concludeWorkflowRun(runId, workspaceDir) {
  var rid = String(runId || "").trim();
  if (!rid || state.workflowPendingActionKey) return Promise.resolve();
  var ws = String(workspaceDir || getTargetWorkspaceDir() || "").trim();
  state.workflowPendingActionKey = "conclude:" + rid;
  if (state.activeView === "collab") renderCollabStage();

  return postWorkflowAction("conclude", {
    runId: rid,
    workspaceDir: ws || undefined
  }).then(function (res) {
    state.workflowPendingActionKey = "";
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res.ok && d.ok !== false) {
      showToast("已将正面结论归档到本机长期记忆");
      fetchWorkflowOverview({ silent: true });
      if (typeof refreshMemoryCards === "function") refreshMemoryCards();
    } else {
      showToast(sanitizePlainCopy(d.error || d.message || res.error || "归档记忆失败，请重试"));
      if (state.activeView === "collab") renderCollabStage();
    }
    return res;
  });
}

function stripLegacyCollabHeader(html) {
  var src = String(html || "");
  var marker = '<div class="collab-l0-bar">';
  var idx = src.indexOf(marker);
  if (idx > 0) return src.slice(idx);
  return src;
}

var _baseRenderCollabStage = renderCollabStage;
renderCollabStage = function () {
  var box = $("collabContent");
  if (!box) return;

  // Preserve active workflow input focus & cursor selection across silent background refreshes
  var focusedAttr = "";
  var focusedVal = "";
  var selStart = null;
  var selEnd = null;
  var activeEl = document.activeElement;
  if (activeEl && activeEl.getAttribute && box.contains && box.contains(activeEl)) {
    if (activeEl.getAttribute("data-wf-feedback-input")) {
      focusedAttr = "data-wf-feedback-input";
      focusedVal = activeEl.getAttribute("data-wf-feedback-input");
    } else if (activeEl.getAttribute("data-wf-start-goal")) {
      focusedAttr = "data-wf-start-goal";
      focusedVal = activeEl.getAttribute("data-wf-start-goal");
    } else if (activeEl.getAttribute("data-wf-branch-title")) {
      focusedAttr = "data-wf-branch-title";
      focusedVal = activeEl.getAttribute("data-wf-branch-title");
    } else if (activeEl.getAttribute("data-wf-branch-note")) {
      focusedAttr = "data-wf-branch-note";
      focusedVal = activeEl.getAttribute("data-wf-branch-note");
    } else if (activeEl.getAttribute("data-wf-branch-step-title")) {
      focusedAttr = "data-wf-branch-step-title";
      focusedVal = activeEl.getAttribute("data-wf-branch-step-title");
    }
    if (focusedAttr) {
      try {
        selStart = activeEl.selectionStart;
        selEnd = activeEl.selectionEnd;
      } catch (e) {}
    }
  }

  _baseRenderCollabStage();
  var legacyInner = stripLegacyCollabHeader(box.innerHTML || "");
  var wfHtml = typeof renderWorkflowSectionHtml === "function" ? renderWorkflowSectionHtml() : "";
  var collabSubHtml =
    '<section class="wf-collab-sub" aria-label="多 AI 进展">' +
      '<div class="wf-sub-head">' +
        '<div class="wf-sub-title-row">' +
          '<span class="wf-sub-title">多 AI 进展</span>' +
          '<span class="wf-sub-hint">专题讨论、处理中的会话、产出文件与交接记录</span>' +
        '</div>' +
      '</div>' +
      '<div class="wf-collab-sub-body">' + legacyInner + '</div>' +
    '</section>';
  box.innerHTML = wfHtml + collabSubHtml;

  if (focusedAttr && focusedVal && box.querySelector) {
    var restored = box.querySelector('[' + focusedAttr + '="' + focusedVal.replace(/"/g, '\\"') + '"]');
    if (restored && typeof restored.focus === "function") {
      try {
        restored.focus();
        if (selStart != null && selEnd != null && typeof restored.setSelectionRange === "function") {
          restored.setSelectionRange(selStart, selEnd);
        }
      } catch (e) {}
    }
  }
};

var _baseSyncCollabNavVisibility = syncCollabNavVisibility;
syncCollabNavVisibility = function () {
  _baseSyncCollabNavVisibility();
  var badge = $("navCollabBadge");
  if (!badge) return;
  var wf = state.workflowOverview || {};
  var wfWaiting = Number(wf.waitingHumanCount || 0);
  var wfActive = Math.max(Number(wf.activeRunCount || 0), wfWaiting);
  if (wfActive <= 0) {
    badge.title = "";
    return;
  }
  var baseCnt = badge.classList.contains("hidden") ? 0 : (Number(badge.textContent) || 0);
  var total = baseCnt + wfActive;
  badge.textContent = String(total);
  badge.classList.toggle("hidden", total <= 0);
  if (wfWaiting > 0) {
    badge.classList.add("is-alert");
    badge.title = wfWaiting + " 项工作流正在等你确认";
  } else {
    badge.title = wfActive + " 项工作流运行中";
  }
};

var _wfBaseSetActiveView = setActiveView;
setActiveView = function (viewId, opts) {
  _wfBaseSetActiveView(viewId, opts);
  if (viewId === "collab") {
    fetchWorkflowOverview({ silent: Boolean(state.workflowOverview && state.workflowOverview.loaded) });
  }
};

if (typeof switchWorkspace === "function") {
  var _wfBaseSwitchWorkspace = switchWorkspace;
  switchWorkspace = function (wsDir, opts) {
    var res = _wfBaseSwitchWorkspace(wsDir, opts);
    fetchWorkflowOverview({ silent: true });
    return res;
  };
}

if (typeof triggerFullRefresh === "function") {
  var _wfBaseTriggerFullRefresh = triggerFullRefresh;
  triggerFullRefresh = function () {
    fetchWorkflowOverview({ silent: true });
    return _wfBaseTriggerFullRefresh();
  };
}

if (typeof triggerVisibleRefresh === "function") {
  var _wfBaseTriggerVisibleRefresh = triggerVisibleRefresh;
  triggerVisibleRefresh = function () {
    if (state.activeView === "collab" || state.activeView === "home") {
      fetchWorkflowOverview({ silent: true });
    }
    return _wfBaseTriggerVisibleRefresh();
  };
}

function bindWorkflowEvents() {
  if (state.workflowEventsBound) return;
  state.workflowEventsBound = true;
  // Initial silent fetch so navCollabBadge reflects waiting human gates right on startup
  fetchWorkflowOverview({ silent: true });

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    var scopeBtn = t.closest("[data-wf-scope]");
    if (scopeBtn) {
      ev.preventDefault();
      state.workflowScope = scopeBtn.getAttribute("data-wf-scope") === "current" ? "current" : "all";
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    if (t.closest("[data-wf-refresh]")) {
      ev.preventDefault();
      fetchWorkflowOverview({ silent: false });
      return;
    }

    var splitPrevBtn = t.closest("[data-wf-split-preview-ws]");
    if (splitPrevBtn) {
      ev.preventDefault();
      openWorkflowSplitPreview(
        splitPrevBtn.getAttribute("data-wf-split-preview-ws") || "",
        splitPrevBtn.getAttribute("data-wf-split-preview-ver") || "",
        splitPrevBtn.getAttribute("data-wf-split-preview-label") || ""
      );
      return;
    }

    var openFileBtn = t.closest("[data-wf-open-file-path]");
    if (openFileBtn) {
      ev.preventDefault();
      openWorkspaceLocalFile(
        openFileBtn.getAttribute("data-wf-open-file-ws") || "",
        openFileBtn.getAttribute("data-wf-open-file-path") || "",
        openFileBtn.getAttribute("data-wf-open-file-reveal") === "1"
      );
      return;
    }

    var previewBtn = t.closest("[data-wf-open-preview-ws]");
    if (previewBtn) {
      ev.preventDefault();
      openWorkflowPreview(
        previewBtn.getAttribute("data-wf-open-preview-ws") || "",
        previewBtn.getAttribute("data-wf-open-preview-ver") || ""
      );
      return;
    }

    var gateConfirmBtn = t.closest("[data-wf-gate-confirm-submit]");
    if (gateConfirmBtn) {
      ev.preventDefault();
      var gcRid = gateConfirmBtn.getAttribute("data-wf-gate-confirm-submit") || "";
      var gcPending = state.workflowGateConfirm && state.workflowGateConfirm[gcRid];
      if (gcPending) {
        submitWorkflowGateDecision(
          gcRid,
          gcPending.workspaceDir || "",
          gcPending.decision || "continue",
          gcPending.optText || "",
          {
            confirmVersionChange: gcPending.kind === "versionChanged",
            override: gcPending.kind === "override",
            feedbackOverride: gcPending.feedback || ""
          }
        );
      }
      return;
    }

    var gateConfirmCancel = t.closest("[data-wf-gate-confirm-cancel]");
    if (gateConfirmCancel) {
      ev.preventDefault();
      var gccRid = gateConfirmCancel.getAttribute("data-wf-gate-confirm-cancel") || "";
      if (state.workflowGateConfirm && gccRid) delete state.workflowGateConfirm[gccRid];
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    var gateCustomBtn = t.closest("[data-wf-gate-custom-submit]");
    if (gateCustomBtn) {
      ev.preventDefault();
      submitWorkflowGateCustomFeedback(
        gateCustomBtn.getAttribute("data-wf-gate-custom-submit") || "",
        gateCustomBtn.getAttribute("data-wf-ws") || ""
      );
      return;
    }

    var gateBtn = t.closest("[data-wf-gate-submit]");
    if (gateBtn) {
      ev.preventDefault();
      submitWorkflowGateDecision(
        gateBtn.getAttribute("data-wf-gate-submit") || "",
        gateBtn.getAttribute("data-wf-ws") || "",
        gateBtn.getAttribute("data-wf-decision") || "continue",
        gateBtn.getAttribute("data-wf-opt") || ""
      );
      return;
    }

    var startToggle = t.closest("[data-wf-start-toggle]");
    if (startToggle) {
      ev.preventDefault();
      var wfId = startToggle.getAttribute("data-wf-start-toggle") || "";
      state.workflowStartOpenId = state.workflowStartOpenId === wfId ? "" : wfId;
      if (state.workflowStartOpenId) state.workflowBranchOpenId = "";
      if (state.activeView === "collab") {
        renderCollabStage();
        if (state.workflowStartOpenId) {
          var gInp = document.querySelector('[data-wf-start-goal="' + state.workflowStartOpenId.replace(/"/g, '\\"') + '"]');
          if (gInp && typeof gInp.focus === "function") gInp.focus();
        }
      }
      return;
    }

    if (t.closest("[data-wf-start-cancel]")) {
      ev.preventDefault();
      state.workflowStartOpenId = "";
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    var branchToggle = t.closest("[data-wf-branch-toggle]");
    if (branchToggle) {
      ev.preventDefault();
      var bWfId = branchToggle.getAttribute("data-wf-branch-toggle") || "";
      state.workflowBranchOpenId = state.workflowBranchOpenId === bWfId ? "" : bWfId;
      if (state.workflowBranchOpenId) state.workflowStartOpenId = "";
      if (state.activeView === "collab") {
        renderCollabStage();
        if (state.workflowBranchOpenId) {
          var btInp = document.querySelector('[data-wf-branch-title="' + state.workflowBranchOpenId.replace(/"/g, '\\"') + '"]');
          if (btInp && typeof btInp.focus === "function") btInp.focus();
        }
      }
      return;
    }

    if (t.closest("[data-wf-branch-cancel]")) {
      ev.preventDefault();
      state.workflowBranchOpenId = "";
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    var branchSubmit = t.closest("[data-wf-branch-submit]");
    if (branchSubmit) {
      ev.preventDefault();
      submitWorkflowBranchFromForm(branchSubmit.getAttribute("data-wf-branch-submit") || "");
      return;
    }

    var startSubmit = t.closest("[data-wf-start-submit]");
    if (startSubmit) {
      ev.preventDefault();
      startWorkflowRunFromForm(
        startSubmit.getAttribute("data-wf-start-submit") || "",
        startSubmit.getAttribute("data-wf-start-ws") || ""
      );
      return;
    }

    var launchBtn = t.closest("[data-wf-launch-session]");
    if (launchBtn) {
      ev.preventDefault();
      launchWorkflowInNewSession(
        launchBtn.getAttribute("data-wf-launch-session") || "",
        launchBtn.getAttribute("data-wf-start-ws") || "",
        ""
      );
      return;
    }

    var rbAsk = t.closest("[data-wf-rollback-ask]");
    if (rbAsk) {
      ev.preventDefault();
      state.workflowConfirmRollbackKey = rbAsk.getAttribute("data-wf-rollback-ask") || "";
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    if (t.closest("[data-wf-rollback-cancel]")) {
      ev.preventDefault();
      state.workflowConfirmRollbackKey = "";
      if (state.activeView === "collab") renderCollabStage();
      return;
    }

    var rbConfirm = t.closest("[data-wf-rollback-confirm]");
    if (rbConfirm) {
      ev.preventDefault();
      rollbackWorkflowRun(
        rbConfirm.getAttribute("data-wf-rollback-confirm") || "",
        rbConfirm.getAttribute("data-wf-ws") || "",
        rbConfirm.getAttribute("data-wf-round")
      );
      return;
    }

    var concludeBtn = t.closest("[data-wf-conclude-run]");
    if (concludeBtn) {
      ev.preventDefault();
      concludeWorkflowRun(
        concludeBtn.getAttribute("data-wf-conclude-run") || "",
        concludeBtn.getAttribute("data-wf-ws") || ""
      );
      return;
    }
  });

  document.addEventListener("input", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var fbRunId = el.getAttribute("data-wf-feedback-input");
    if (fbRunId) {
      state.workflowFeedbackDrafts[fbRunId] = el.value;
      return;
    }
    var goalWfId = el.getAttribute("data-wf-start-goal");
    if (goalWfId) {
      state.workflowGoalDrafts[goalWfId] = el.value;
      return;
    }
    var bTitleId = el.getAttribute("data-wf-branch-title");
    if (bTitleId) {
      var dTitle = ensureWorkflowBranchDraft(bTitleId);
      if (dTitle) dTitle.title = el.value;
      return;
    }
    var bNoteId = el.getAttribute("data-wf-branch-note");
    if (bNoteId) {
      var dNote = ensureWorkflowBranchDraft(bNoteId);
      if (dNote) dNote.branchNotes = el.value;
      return;
    }
    var bStepTitleId = el.getAttribute("data-wf-branch-step-title");
    if (bStepTitleId) {
      var dStepTitle = ensureWorkflowBranchDraft(bStepTitleId);
      if (dStepTitle) dStepTitle.stepTitle = el.value;
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var hostWfId = el.getAttribute("data-wf-launch-host");
    if (hostWfId) {
      state.workflowLaunchHostByDef[hostWfId] = el.value || "antigravity";
      return;
    }
    var bStepWfId = el.getAttribute("data-wf-branch-step");
    if (bStepWfId) {
      var dStep = ensureWorkflowBranchDraft(bStepWfId);
      if (dStep) dStep.stepId = el.value || "";
    }
  });

  document.addEventListener("keydown", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var fbRunId = el.getAttribute("data-wf-feedback-input");
    if (fbRunId && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !state.isComposing) {
      ev.preventDefault();
      submitWorkflowGateCustomFeedback(fbRunId, el.getAttribute("data-wf-ws") || "");
      return;
    }
    var goalWfId = el.getAttribute("data-wf-start-goal");
    if (goalWfId && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !state.isComposing) {
      ev.preventDefault();
      startWorkflowRunFromForm(goalWfId, "");
      return;
    }
    var bTitleWfId = el.getAttribute("data-wf-branch-title");
    if (bTitleWfId && ev.key === "Enter" && !ev.shiftKey && !ev.isComposing && !state.isComposing) {
      ev.preventDefault();
      submitWorkflowBranchFromForm(bTitleWfId);
    }
  });

  document.addEventListener("toggle", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var roundsRunId = el.getAttribute("data-wf-rounds-run");
    if (roundsRunId) {
      state.workflowExpandedRounds[roundsRunId] = Boolean(el.open);
    }
  }, true);
}

var _baseForwardLiveSse = forwardSseToEmbeddedFrames;
forwardSseToEmbeddedFrames = function (name, data) {
  _baseForwardLiveSse(name, data);
  if (name !== "thought.updated" && name !== "sse.error" && !(name === "sse.open" && data && data.reconnect)) return;
  getActiveVisibleLiveSessionKeys().forEach(function (key) {
    var entry = state.liveSessionCache[key];
    if (!entry || !entry.liveSharing) return;
    if (name === "sse.error") {
      entry.liveSharing.revision++;
      entry.liveSharing.unknown = true;
      paintLiveSharing(entry);
    } else refreshLiveSharing(entry);
  });
};

var _baseConnectSse = connectSse;
connectSse = function () {
  _baseConnectSse();
  var es = state.sseSource;
  if (!es || typeof es.addEventListener !== "function") return;
  var onLiveBump = function () {
    var keys = getActiveVisibleLiveSessionKeys();
    for (var i = 0; i < keys.length; i += 1) {
      fetchLiveSessionHistory(keys[i], { silent: true });
    }
  };
  es.addEventListener("session.message_sent", onLiveBump);
  es.addEventListener("session.message_injected", onLiveBump);
  es.addEventListener("session.delivery_acked", onLiveBump);
  es.addEventListener("preview.updated", function () {
    state.recentPreviewsFetchedAt = 0;
  });
  var workflowSseEvents = [
    "workflow.updated",
    "workflow.started",
    "workflow.branched",
    "workflow.step_completed",
    "workflow.round_completed",
    "workflow.waiting_human",
    "workflow.gate_waiting",
    "workflow.human_feedback",
    "workflow.rolled_back",
    "workflow.concluded",
    "workflow.completed",
    "workflow.changed",
    "question.created",
    "question.asked",
    "question.resolved",
    "question.answered",
    "question.snoozed",
    "state.changed"
  ];
  for (var wi = 0; wi < workflowSseEvents.length; wi += 1) {
    es.addEventListener(workflowSseEvents[wi], scheduleWorkflowSilentRefresh);
  }
};

/* ===== 12. Open API Observer Settings Controller & Open-API Toolkit ===== */
state.apiObservers = {
  loaded: false,
  loading: false,
  busy: false,
  testing: false,
  testingProfileId: "",
  launchingId: "",
  stoppingId: "",
  codexAvailable: false,
  codexBinary: "",
  profiles: [],
  sessions: [],
  formOpen: false,
  editingId: "",
  draft: {
    name: "GPT API 观察员",
    apiKey: "",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-5.4-mini",
    sandbox: "read-only",
    rolePrompt: ""
  },
  testModels: [],
  testResult: null,
  eventsBound: false
};

function redactSecretLikeTokens(raw) {
  return String(raw == null ? "" : raw).replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-***");
}

function formatApiObserverError(raw, fallback) {
  var safeRaw = redactSecretLikeTokens(raw || "");
  var humanized = typeof humanizeUiError === "function" ? humanizeUiError(safeRaw, fallback) : safeRaw;
  return redactSecretLikeTokens(humanized || fallback || "操作暂时未完成，请稍后重试");
}

function resetApiObserverDraft(profile) {
  var ao = state.apiObservers;
  if (profile && typeof profile === "object") {
    ao.editingId = String(profile.id || "");
    ao.draft = {
      name: String(profile.name || "API 观察员"),
      apiKey: "",
      baseUrl: String(profile.baseUrl || "https://api.openai.com/v1"),
      model: String(profile.model || "gpt-5.4-mini"),
      wireApi: String(profile.wireApi || ""),
      sandbox: String(profile.sandbox || "read-only") === "workspace-write" ? "workspace-write" : "read-only",
      rolePrompt: String(profile.rolePrompt || "")
    };
  } else {
    ao.editingId = "";
    ao.draft = {
      name: "API 观察员",
      apiKey: "",
      baseUrl: "https://api.openai.com/v1",
      model: "gpt-5.4-mini",
      wireApi: "",
      sandbox: "read-only",
      rolePrompt: ""
    };
  }
}

function readApiObserverDraftFromDom() {
  var ao = state.apiObservers;
  var d = Object.assign({}, ao.draft || {});
  var nameEl = $("apiObsNameInput");
  var keyEl = $("apiObsKeyInput");
  var urlEl = $("apiObsBaseUrlInput");
  var modelEl = $("apiObsModelInput");
  var wireEl = $("apiObsWireApiSelect");
  var sbEl = $("apiObsSandboxSelect");
  var rpEl = $("apiObsRolePromptInput");
  if (nameEl) d.name = String(nameEl.value || "");
  if (keyEl && String(keyEl.value || "")) d.apiKey = String(keyEl.value || "");
  if (urlEl) d.baseUrl = String(urlEl.value || "");
  if (modelEl) d.model = String(modelEl.value || "");
  if (wireEl) d.wireApi = String(wireEl.value || "");
  if (sbEl) d.sandbox = String(sbEl.value || "read-only");
  if (rpEl) d.rolePrompt = String(rpEl.value || "");
  ao.draft = d;
  return d;
}

function syncApiObserverSettingsUi() {
  if (typeof renderSettingsApiObserverSection === "function") {
    renderSettingsApiObserverSection();
  }
  if (typeof renderSidebarSessions === "function") renderSidebarSessions();
  if (typeof renderTopbarHostCapsules === "function") renderTopbarHostCapsules();
}

function fetchApiObservers(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var ao = state.apiObservers;
  if (!cfg.silent) {
    ao.loading = true;
    syncApiObserverSettingsUi();
  }
  return fetchJson(API + "/api-observers").then(function (res) {
    ao.loading = false;
    var d = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && d.ok !== false) {
      var wasLoaded = ao.loaded;
      ao.loaded = true;
      ao.codexAvailable = Boolean(d.codexAvailable);
      ao.codexBinary = String(d.codexBinary || "");
      ao.profiles = Array.isArray(d.profiles) ? d.profiles.filter(Boolean) : [];
      ao.sessions = Array.isArray(d.sessions) ? d.sessions.filter(Boolean) : [];
      if (!wasLoaded && ao.profiles.length === 0) {
        ao.formOpen = true;
      }
    }
    syncApiObserverSettingsUi();
    return res;
  });
}

function saveApiObserverProfile() {
  var ao = state.apiObservers;
  if (ao.busy) return Promise.resolve({ ok: false, skipped: true });
  var d = readApiObserverDraftFromDom();
  var name = String(d.name || "").trim() || "GPT API 观察员";
  var apiKey = String(d.apiKey || "").trim();
  var baseUrl = String(d.baseUrl || "").trim() || "https://api.openai.com/v1";
  var model = String(d.model || "").trim() || "gpt-5.4-mini";
  var sandbox = String(d.sandbox || "read-only") === "workspace-write" ? "workspace-write" : "read-only";
  var rolePrompt = String(d.rolePrompt || "").trim();
  if (!ao.editingId && !apiKey) {
    showToast("请先填写 API 密钥");
    var keyEl = $("apiObsKeyInput");
    if (keyEl && typeof keyEl.focus === "function") keyEl.focus();
    return Promise.resolve({ ok: false, validation: true });
  }
  var payload = {
    name: name,
    baseUrl: baseUrl,
    model: model,
    sandbox: sandbox,
    rolePrompt: rolePrompt
  };
  if (d.wireApi === "chat" || d.wireApi === "responses") payload.wireApi = d.wireApi;
  if (ao.editingId) payload.id = ao.editingId;
  if (apiKey) payload.apiKey = apiKey;

  ao.busy = true;
  syncApiObserverSettingsUi();
  return fetchJson(API + "/api-observers/profiles", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    ao.busy = false;
    var data = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && data.ok !== false) {
      resetApiObserverDraft(null);
      ao.formOpen = false;
      ao.testResult = null;
      showToast("已保存观察员配置");
      return fetchApiObservers({ silent: true }).then(function () { return res; });
    }
    showToast(formatApiObserverError(data.error || data.message || res.error, "保存配置未完成，请检查填写内容"));
    syncApiObserverSettingsUi();
    return res;
  });
}

function deleteApiObserverProfile(profileId) {
  var pid = String(profileId || "").trim();
  var ao = state.apiObservers;
  if (!pid || ao.busy) return Promise.resolve({ ok: false, skipped: true });
  ao.confirmDeleteId = "";
  ao.busy = true;
  syncApiObserverSettingsUi();
  return fetchJson(API + "/api-observers/profiles/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id: pid })
  }).then(function (res) {
    ao.busy = false;
    var data = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && data.ok !== false) {
      if (ao.editingId === pid) {
        resetApiObserverDraft(null);
        ao.formOpen = false;
      }
      showToast("已删除该条配置");
      return fetchApiObservers({ silent: true }).then(function () { return res; });
    }
    showToast(formatApiObserverError(data.error || data.message || res.error, "删除配置失败，请重试"));
    syncApiObserverSettingsUi();
    return res;
  });
}

function testApiObserverConnection(profileId) {
  var ao = state.apiObservers;
  if (ao.testing) return Promise.resolve({ ok: false, skipped: true });
  var pid = String(profileId || "").trim();
  var payload = {};
  if (pid) {
    payload.profileId = pid;
  } else {
    var d = readApiObserverDraftFromDom();
    if (ao.editingId) payload.profileId = ao.editingId;
    var k = String(d.apiKey || "").trim();
    if (k) payload.apiKey = k;
    payload.baseUrl = String(d.baseUrl || "").trim() || "https://api.openai.com/v1";
    payload.model = String(d.model || "").trim() || "gpt-5.4-mini";
    if (!payload.profileId && !payload.apiKey) {
      showToast("请先填写 API 密钥再测试连接");
      return Promise.resolve({ ok: false, validation: true });
    }
  }
  ao.testing = true;
  ao.testingProfileId = pid;
  syncApiObserverSettingsUi();
  return fetchJson(API + "/api-observers/profiles/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    ao.testing = false;
    ao.testingProfileId = "";
    var data = res && res.data && typeof res.data === "object" ? res.data : {};
    if (Array.isArray(data.models) && data.models.length > 0) {
      ao.testModels = data.models.slice(0, 60);
    }
    var ok = Boolean(res && res.ok && data.ok === true);
    var modelCnt = Array.isArray(data.models) ? data.models.length : 0;
    var msgText = ok
      ? (data.message
        ? formatApiObserverError(data.message, "连接测试通过")
        : ("连接正常" + (modelCnt > 0 ? ("，已拉回 " + modelCnt + " 个可用模型") : "") + (data.modelFound === false ? "（所填模型名不在返回列表内，请核对）" : "")))
      : formatApiObserverError(data.error || data.message || res.error, "接口测试未连通，请检查密钥与地址");
    ao.testResult = {
      ok: ok,
      latencyMs: typeof data.latencyMs === "number" ? data.latencyMs : null,
      modelFound: data.modelFound,
      message: msgText
    };
    showToast(msgText);
    syncApiObserverSettingsUi();
    return res;
  });
}

function launchApiObserverFromSettings(profileId) {
  var pid = String(profileId || "").trim();
  var ao = state.apiObservers;
  if (!pid || ao.busy || ao.launchingId) return Promise.resolve({ ok: false, skipped: true });
  var ws = typeof getTargetWorkspaceDir === "function" ? String(getTargetWorkspaceDir() || "").trim() : "";
  if (!ws) {
    showToast("请先在顶部选择一个项目目录，再启动观察员");
    return Promise.resolve({ ok: false, validation: true });
  }
  ao.launchingId = pid;
  syncApiObserverSettingsUi();
  return fetchJson(API + "/api-observers/launch", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      profileId: pid,
      workspaceDir: ws,
      roomId: ws
    })
  }).then(function (res) {
    ao.launchingId = "";
    var data = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && data.ok !== false) {
      showToast(data.joinedRoom ? "观察员已启动并加入当前项目群聊" : "观察员已启动，可随时打开对话");
      if (typeof refreshSessionHosts === "function") refreshSessionHosts();
      return fetchApiObservers({ silent: true }).then(function () { return res; });
    }
    showToast(formatApiObserverError(data.error || data.message || res.error, "启动观察员失败，请检查配置与本机服务"));
    syncApiObserverSettingsUi();
    return res;
  });
}

function stopApiObserverSession(sessionId, remove) {
  var sid = String(sessionId || "").trim();
  var ao = state.apiObservers;
  if (!sid || ao.stoppingId) return Promise.resolve({ ok: false, skipped: true });
  ao.stoppingId = sid;
  syncApiObserverSettingsUi();
  return fetchJson(API + "/api-observers/stop", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      sessionId: sid,
      remove: Boolean(remove)
    })
  }).then(function (res) {
    ao.stoppingId = "";
    var data = res && res.data && typeof res.data === "object" ? res.data : {};
    if (res && res.ok && data.ok !== false) {
      showToast("已停止该观察员会话");
      if (typeof refreshSessionHosts === "function") refreshSessionHosts();
      return fetchApiObservers({ silent: true }).then(function () { return res; });
    }
    showToast(formatApiObserverError(data.error || data.message || res.error, "停止会话未完成"));
    syncApiObserverSettingsUi();
    return res;
  });
}

function openApiObserverLiveSession(sessionId, title) {
  var sid = String(sessionId || "").trim();
  if (!sid) return;
  if (typeof closeModal === "function") closeModal("settingsModal");
  openLiveSession("api-observer", sid, { title: title || "API 观察员" });
}

function buildOpenApiCliExample() {
  var url = typeof getApiObserverOpenManifestUrl === "function"
    ? getApiObserverOpenManifestUrl()
    : ((typeof window !== "undefined" && window.location && /^https?:\/\//i.test(window.location.origin) ? window.location.origin : "http://localhost:18956") + "/api/exoskeleton/open-api");
  return [
    "# 查看本机开放能力清单",
    "curl -s " + url,
    "# 通过命令行零件列出/拉起独立观察员",
    "node scripts/exo-api-observer.mjs list"
  ].join("\n");
}

var _apiObsBaseOpenModal = openModal;
openModal = function (id) {
  _apiObsBaseOpenModal(id);
  if (id === "settingsModal") {
    fetchApiObservers({ silent: Boolean(state.apiObservers && state.apiObservers.loaded) });
  }
};

function bindApiObserverEvents() {
  if (state.apiObservers.eventsBound) return;
  state.apiObservers.eventsBound = true;

  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    if (t.closest("[data-api-obs-add-form]")) {
      ev.preventDefault();
      resetApiObserverDraft(null);
      state.apiObservers.testResult = null;
      state.apiObservers.formOpen = true;
      state.settingsAdvancedOpen = true;
      syncApiObserverSettingsUi();
      return;
    }

    if (t.closest("[data-api-obs-cancel-form]")) {
      ev.preventDefault();
      resetApiObserverDraft(null);
      state.apiObservers.formOpen = false;
      syncApiObserverSettingsUi();
      return;
    }

    var editBtn = t.closest("[data-api-obs-edit]");
    if (editBtn) {
      ev.preventDefault();
      var editId = editBtn.getAttribute("data-api-obs-edit") || "";
      var found = (state.apiObservers.profiles || []).find(function (p) { return p && p.id === editId; }) || null;
      if (found) {
        resetApiObserverDraft(found);
        state.apiObservers.testResult = null;
        state.apiObservers.formOpen = true;
        state.settingsAdvancedOpen = true;
        syncApiObserverSettingsUi();
      }
      return;
    }

    var delConfirmBtn = t.closest("[data-api-obs-delete-confirm]");
    if (delConfirmBtn) {
      ev.preventDefault();
      deleteApiObserverProfile(delConfirmBtn.getAttribute("data-api-obs-delete-confirm") || "");
      return;
    }

    if (t.closest("[data-api-obs-delete-cancel]")) {
      ev.preventDefault();
      state.apiObservers.confirmDeleteId = "";
      syncApiObserverSettingsUi();
      return;
    }

    var delBtn = t.closest("[data-api-obs-delete]");
    if (delBtn) {
      ev.preventDefault();
      state.apiObservers.confirmDeleteId = delBtn.getAttribute("data-api-obs-delete") || "";
      syncApiObserverSettingsUi();
      return;
    }

    var testProfBtn = t.closest("[data-api-obs-test-profile]");
    if (testProfBtn) {
      ev.preventDefault();
      testApiObserverConnection(testProfBtn.getAttribute("data-api-obs-test-profile") || "");
      return;
    }

    if (t.closest("[data-api-obs-test-form]")) {
      ev.preventDefault();
      testApiObserverConnection("");
      return;
    }

    if (t.closest("[data-api-obs-save-form]")) {
      ev.preventDefault();
      saveApiObserverProfile();
      return;
    }

    var launchBtn = t.closest("[data-api-obs-launch]");
    if (launchBtn) {
      ev.preventDefault();
      launchApiObserverFromSettings(launchBtn.getAttribute("data-api-obs-launch") || "");
      return;
    }

    var openSessBtn = t.closest("[data-api-obs-open-session]");
    if (openSessBtn) {
      ev.preventDefault();
      openApiObserverLiveSession(
        openSessBtn.getAttribute("data-api-obs-open-session") || "",
        openSessBtn.getAttribute("data-api-obs-open-title") || ""
      );
      return;
    }

    var stopSessBtn = t.closest("[data-api-obs-stop-session]");
    if (stopSessBtn) {
      ev.preventDefault();
      stopApiObserverSession(stopSessBtn.getAttribute("data-api-obs-stop-session") || "", false);
      return;
    }

    if (t.closest("[data-open-api-copy-url]")) {
      ev.preventDefault();
      var url = typeof getApiObserverOpenManifestUrl === "function"
        ? getApiObserverOpenManifestUrl()
        : ((typeof window !== "undefined" && window.location && /^https?:\/\//i.test(window.location.origin) ? window.location.origin : "http://localhost:18956") + "/api/exoskeleton/open-api");
      copyToClipboard(url, "已复制本机开放清单地址");
      return;
    }

    if (t.closest("[data-open-api-copy-cli]")) {
      ev.preventDefault();
      copyToClipboard(buildOpenApiCliExample(), "已复制命令行示例");
      return;
    }
  });

  document.addEventListener("input", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var field = el.getAttribute("data-api-obs-field");
    if (field && state.apiObservers && state.apiObservers.draft) {
      state.apiObservers.draft[field] = String(el.value || "");
    }
  });

  document.addEventListener("change", function (ev) {
    var el = ev && ev.target;
    if (!el || !el.getAttribute) return;
    var field = el.getAttribute("data-api-obs-field");
    if (field && state.apiObservers && state.apiObservers.draft) {
      state.apiObservers.draft[field] = String(el.value || "");
    }
  });
}

var _apiObsBaseBindEvents = bindEvents;
bindEvents = function () {
  _apiObsBaseBindEvents();
  bindApiObserverEvents();
};
`;
}
