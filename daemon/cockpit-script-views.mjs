/**
 * View rendering helpers & thin loader for Exoskeleton Next-Gen Cockpit (`daemon/cockpit-script-views.mjs`).
 *
 * Keeps pure shared card classifiers/renderers exported for unit tests, and loads real
 * static client JS view modules from `daemon/cockpit-client/*.js` (each syntax-checked via `node --check`).
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));

export const COCKPIT_VIEW_CLIENT_FILES = Object.freeze([
  "cockpit-client/10-hosts-and-sessions.js",
  "cockpit-client/20-view-overview-blueprint.js",
  "cockpit-client/25-dual-speed-room.js",
  "cockpit-client/26-right-drawer-inspector.js",
  "cockpit-client/30-view-memory-vault-apps.js",
  "cockpit-client/40-view-workbench-and-stages.js",
  "cockpit-client/45-view-modals.js",
]);

/**
 * Classify a review-compare record strictly by `decisionReason` and `conflicts`:
 *  - `"conflict"`: `decisionReason === "conflicts_detected"` AND `conflicts[0]?.positions?.length >= 2`
 *  - `"same_model"`: `decisionReason === "independent_models_required"`
 *  - `"incomplete"`: `decisionReason === "insufficient_effective_reviewers"` or missing 2 opposing positions
 */
export function classifyReviewCompareCard(cmp) {
  var item = cmp && typeof cmp === "object" ? cmp : {};
  var reason = String(item.decisionReason || "").trim();
  var conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
  var firstConflict = conflicts.length > 0 && conflicts[0] && typeof conflicts[0] === "object" ? conflicts[0] : null;
  var positions = firstConflict && Array.isArray(firstConflict.positions) ? firstConflict.positions : [];
  if (reason === "independent_models_required") {
    return { kind: "same_model", firstConflict: firstConflict, positions: positions };
  }
  if (reason === "conflicts_detected" && positions.length >= 2) {
    return { kind: "conflict", firstConflict: firstConflict, positions: positions };
  }
  return { kind: "incomplete", firstConflict: firstConflict, positions: positions };
}

/**
 * Pure renderer for a single review-compare decision card, shared by browser cockpit and unit tests.
 * Self-contained (zero external closure dependencies) so it can be inlined via `.toString()`.
 */
export function renderReviewCompareCardHtml(cmp, opts) {
  var esc = function (text) {
    return String(text == null ? "" : text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  };
  var fmtStatus = function (st) {
    var s = String(st || "timeout").toLowerCase();
    if (s === "timeout") return "超时";
    if (s === "unavailable") return "未响应/离线";
    if (s === "failed") return "执行失败";
    return s;
  };
  var formatReturnedReviews = function (reviewsList) {
    var list = Array.isArray(reviewsList) ? reviewsList : [];
    var completed = [];
    for (var i = 0; i < list.length; i += 1) {
      var rv = list[i];
      if (!rv || typeof rv !== "object") continue;
      var st = String(rv.status || "completed").toLowerCase();
      if (st !== "completed") continue;
      var who = String(rv.model || rv.reviewerId || ("复核者 " + (i + 1)));
      var verdict = rv.verdict ? ("[" + String(rv.verdict) + "] ") : "";
      var detail = String(rv.summary || rv.report || "").trim();
      if (!detail && Array.isArray(rv.claims) && rv.claims.length > 0 && rv.claims[0]) {
        var c0 = rv.claims[0];
        detail = String(c0.field || "") + "：" + String(c0.value || "") + (c0.citation ? ("（依据：" + String(c0.citation) + "）") : "");
      }
      completed.push(who + "：" + verdict + (detail || "已返回有效复核"));
    }
    return completed;
  };

  var item = cmp && typeof cmp === "object" ? cmp : {};
  var cfg = opts && typeof opts === "object" ? opts : {};
  var cid = String(item.compareId || ("cmp-" + (cfg.index != null ? cfg.index : 0)));
  var projectName = String(cfg.projectName || "默认工作区");
  var wsDir = String(item.workspaceDir || cfg.workspaceDir || "");
  var busy = Boolean(cfg.busy);
  var busyAttr = busy ? " disabled" : "";

  var reason = String(item.decisionReason || "").trim();
  var conflicts = Array.isArray(item.conflicts) ? item.conflicts : [];
  var firstConflict = conflicts.length > 0 && conflicts[0] && typeof conflicts[0] === "object" ? conflicts[0] : null;
  var positions = firstConflict && Array.isArray(firstConflict.positions) ? firstConflict.positions : [];
  var kind = reason === "independent_models_required"
    ? "same_model"
    : (reason === "conflicts_detected" && positions.length >= 2 ? "conflict" : "incomplete");

  var incompleteList = Array.isArray(item.incompleteReviewers) ? item.incompleteReviewers.slice() : [];
  if (incompleteList.length === 0 && Array.isArray(item.reviews)) {
    for (var ri = 0; ri < item.reviews.length; ri += 1) {
      var rev = item.reviews[ri];
      if (rev && rev.status && String(rev.status).toLowerCase() !== "completed") {
        incompleteList.push(rev);
      }
    }
  }
  var incompleteHtml = incompleteList.length > 0
    ? '<div style="font-size:12px;color:var(--exo-ink-tertiary)">未响应复核者：' + incompleteList.map(function (ir) {
        var name = String((ir && (ir.model || ir.reviewerId)) || "未命名复核者");
        var stLabel = fmtStatus(ir && ir.status);
        var errText = ir && ir.error ? ("：" + String(ir.error)) : "";
        return esc(name + "（" + stLabel + errText + "）");
      }).join("；") + '</div>'
    : "";

  // (a) Dual-model true conflict
  if (kind === "conflict") {
    var focusLabel = firstConflict && firstConflict.field ? ("焦点：" + String(firstConflict.field)) : "待定案";
    var affectedFiles = Array.isArray(item.affectedFiles) ? item.affectedFiles : [];
    var modelNames = positions.slice(0, 2).map(function (pos, idx) {
      return String((pos && (pos.model || pos.reviewerId)) || ("模型 " + (idx === 0 ? "A" : "B")));
    });
    if (cfg.compact === true) {
      var metaParts = [modelNames.join(" vs ")];
      if (affectedFiles.length > 0) metaParts.push("涉及 " + affectedFiles.length + " 个文件");
      return '<article class="wb-decision-mini is-conflict" data-compare-id="' + esc(cid) + '" data-compare-kind="conflict">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
          '<span class="pill-chip critic">双模型真分歧</span>' +
          '<span class="pill-chip">' + esc(focusLabel) + '</span>' +
        '</div>' +
        '<div style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">' + esc(item.topic || "多方复核分歧") + '</div>' +
        '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + esc(metaParts.join(" · ")) + '</div>' +
        '<div><button type="button" class="btn-mini" style="width:100%" data-open-compare="' + esc(cid) + '">查看详细对比再决定</button></div>' +
      '</article>';
    }

    var sideColsHtml = '<div class="conflict-grid">' + positions.slice(0, 2).map(function (pos, idx) {
      var modelName = String((pos && (pos.model || pos.reviewerId)) || ("模型 " + (idx === 0 ? "A" : "B")));
      var conclusion = String((pos && (pos.value || pos.stance || pos.summary)) || "见明细");
      var citation = String((pos && (pos.citation || pos.evidence)) || "").trim();
      var citationHtml = citation
        ? '<div class="conflict-citation" style="margin-top:4px;font-size:11.5px;color:var(--exo-ink-tertiary)">依据：' + esc(citation) + '</div>'
        : "";
      return '<div class="conflict-col' + (idx === 1 ? ' col-b' : '') + '">' +
        '<div class="conflict-col-head"><span>' + esc(modelName) + '</span><span class="pill-chip ' + (idx === 0 ? 'host' : 'critic') + '">意见 ' + (idx === 0 ? 'A' : 'B') + '</span></div>' +
        '<div class="conflict-col-body"><div>' + esc(conclusion) + '</div>' + citationHtml + '</div>' +
      '</div>';
    }).join("") + '</div>';

    return '<article class="decision-card tone-split" data-compare-id="' + esc(cid) + '" data-compare-kind="conflict">' +
      '<div class="decision-line-1">' +
        '<div class="decision-title-group">' +
          '<span class="decision-project">' + esc(projectName) + '</span>' +
          '<span class="pill-chip critic">双模型真分歧</span>' +
          '<span class="decision-title">' + esc(item.topic || "多方复核分歧") + '</span>' +
        '</div>' +
        '<span class="pill-chip">' + esc(focusLabel) + '</span>' +
      '</div>' +
      sideColsHtml +
      incompleteHtml +
      '<div class="decision-actions">' +
        '<button type="button" class="btn-mini primary" data-open-compare="' + esc(cid) + '">展开完整依据与对比再决定</button>' +
      '</div>' +
    '</article>';
  }

  var returnedSummaries = formatReturnedReviews(item.reviews);
  var returnedHtml = returnedSummaries.length > 0
    ? '<div style="font-size:12px;color:var(--exo-ink-secondary)">已返回摘要：' + returnedSummaries.map(function (line) {
        return '<div style="margin-top:2px">· ' + esc(line) + '</div>';
      }).join("") + '</div>'
    : "";

  // (c) Same-model multi-pass notice
  if (kind === "same_model") {
    var modelLabel = Array.isArray(item.distinctModels) && item.distinctModels[0]
      ? ("模型：" + String(item.distinctModels[0]))
      : "单模型复查";
    var sameNotice = String(item.honestyNotice || "").trim()
      || "本次复核仅来自同一模型复查，尚未满足异构模型独立核查要求，请确认收口或归档。";
    if (cfg.compact === true) {
      return '<article class="wb-decision-mini" data-compare-id="' + esc(cid) + '" data-compare-kind="same_model">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span class="pill-chip amber">同模型复查</span><span class="pill-chip">' + esc(modelLabel) + '</span></div>' +
        '<div style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">' + esc(item.topic || "同模型复查提醒") + '</div>' +
        '<div><button type="button" class="btn-mini" style="width:100%" data-open-compare="' + esc(cid) + '">查看详细对比再决定</button></div>' +
      '</article>';
    }
    return '<article class="decision-card" data-compare-id="' + esc(cid) + '" data-compare-kind="same_model">' +
      '<div class="decision-line-1">' +
        '<div class="decision-title-group">' +
          '<span class="decision-project">' + esc(projectName) + '</span>' +
          '<span class="pill-chip amber">同模型复查</span>' +
          '<span class="decision-title">' + esc(item.topic || "同模型复查提醒") + '</span>' +
        '</div>' +
        '<span class="pill-chip">' + esc(modelLabel) + '</span>' +
      '</div>' +
      '<div class="decision-facts">' +
        '<div>' + esc(sameNotice) + '</div>' +
        returnedHtml +
      '</div>' +
      '<div class="decision-actions">' +
        '<button type="button" class="btn-mini" data-open-compare="' + esc(cid) + '">查看详情</button>' +
        '<button type="button" class="btn-mini primary" data-decide-conflict="' + esc(cid) + '" data-choice="accept_partial"' + busyAttr + '>' + (busy ? '提交中…' : '确认收口') + '</button>' +
        '<button type="button" class="btn-mini" data-decide-conflict="' + esc(cid) + '" data-choice="dismiss"' + busyAttr + '>归档移除</button>' +
      '</div>' +
    '</article>';
  }

  // (b) Incomplete / timed-out review
  var totalCount = Array.isArray(item.reviews) && item.reviews.length > 0
    ? item.reviews.length
    : (Number(item.completedCount || 0) + incompleteList.length);
  var completedCount = typeof item.completedCount === "number"
    ? item.completedCount
    : returnedSummaries.length;
  var statusChip = totalCount > 0 ? ("已返回 " + completedCount + "/" + totalCount) : "待收口";
  var incompleteNotice = String(item.honestyNotice || "").trim()
    || "本次多方复核尚未收齐有效独立回复，请确认仅按已有结果收口或归档移除。";

  if (cfg.compact === true) {
    return '<article class="wb-decision-mini" data-compare-id="' + esc(cid) + '" data-compare-kind="incomplete">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span class="pill-chip amber">复核未完成</span><span class="pill-chip">' + esc(statusChip) + '</span></div>' +
      '<div style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">' + esc(item.topic || "复核未完成") + '</div>' +
      '<div><button type="button" class="btn-mini" style="width:100%" data-open-compare="' + esc(cid) + '">查看详细对比再决定</button></div>' +
    '</article>';
  }

  return '<article class="decision-card" data-compare-id="' + esc(cid) + '" data-compare-kind="incomplete">' +
    '<div class="decision-line-1">' +
      '<div class="decision-title-group">' +
        '<span class="decision-project">' + esc(projectName) + '</span>' +
        '<span class="pill-chip amber">复核未完成</span>' +
        '<span class="decision-title">' + esc(item.topic || "复核未完成") + '</span>' +
      '</div>' +
      '<span class="pill-chip">' + esc(statusChip) + '</span>' +
    '</div>' +
    '<div class="decision-facts">' +
      '<div>' + esc(incompleteNotice) + '</div>' +
      incompleteHtml +
      returnedHtml +
    '</div>' +
    '<div class="decision-actions">' +
      '<button type="button" class="btn-mini" data-open-compare="' + esc(cid) + '">查看详情</button>' +
      '<button type="button" class="btn-mini primary" data-decide-conflict="' + esc(cid) + '" data-choice="accept_partial"' + busyAttr + '>' + (busy ? '提交中…' : '仅按已有结果收口') + '</button>' +
      '<button type="button" class="btn-mini" data-decide-conflict="' + esc(cid) + '" data-choice="dismiss"' + busyAttr + '>归档移除</button>' +
    '</div>' +
  '</article>';
}

function readClientFragment(relPath) {
  return readFileSync(join(DAEMON_DIR, relPath), "utf8");
}

/**
 * Load and concatenate real static JS view modules from `daemon/cockpit-client/`.
 */
export function renderCockpitViewHelpers() {
  return `\n${COCKPIT_VIEW_CLIENT_FILES.map(readClientFragment).join("\n")}\n`;
}
