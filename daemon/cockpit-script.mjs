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
  renderReviewCompareCardHtml,
} from "./cockpit-script-views.mjs";
import { explicitHostReply } from "./host-execution.mjs";

export { COCKPIT_VIEW_CLIENT_FILES, classifyReviewCompareCard, renderReviewCompareCardHtml };

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));

const COCKPIT_PRE_VIEW_CLIENT_FILES = Object.freeze([
  "cockpit-client/00-state-helpers.js",
]);

const DEAD_INLINE_VIEW_CLIENT_FILES = new Set([
  "cockpit-client/25-dual-speed-room.js",
  "cockpit-client/26-right-drawer-inspector.js",
]);

const ACTIVE_VIEW_CLIENT_FILES = Object.freeze(
  COCKPIT_VIEW_CLIENT_FILES.filter((rel) => !DEAD_INLINE_VIEW_CLIENT_FILES.has(rel)),
);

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
  var handoffs = Array.isArray(src.handoffs) ? src.handoffs : [];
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
    kickerText = "收到 " + handoffs.length + " 封跨会话交接便笺";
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
    phone: restricted ? "手机已连接 · 受限入口" : selected ? "手机已连接 · 其他入口" :
      poll ? "手机已连接 · 轮询" : lost ? "手机未响应或已断开" : "尚未确认手机连接"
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

${preViewSource}
${viewsSource}
${postViewSource}
  boot();
})();`;
}
