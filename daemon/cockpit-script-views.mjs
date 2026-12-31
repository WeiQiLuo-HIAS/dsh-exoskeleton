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
        var rawErr = ir && ir.error ? String(ir.error) : "";
        var cleanErr = rawErr ? (typeof humanizeUiError === "function" ? humanizeUiError(rawErr) : rawErr) : "";
        var errText = cleanErr ? ("：" + cleanErr) : "";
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
      || "本次复核仅来自同一模型复查，尚未满足多模型独立核查要求，请确认完成或归档。";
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
        '<button type="button" class="btn-mini primary" data-decide-conflict="' + esc(cid) + '" data-choice="accept_partial"' + busyAttr + '>' + (busy ? '提交中…' : '确认完成') + '</button>' +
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
  var statusChip = totalCount > 0 ? ("已返回 " + completedCount + "/" + totalCount) : "待结束";
  var incompleteNotice = String(item.honestyNotice || "").trim()
    || "本次多方复核尚未收齐有效独立回复，请确认直接结束或归档移除。";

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
      '<button type="button" class="btn-mini primary" data-decide-conflict="' + esc(cid) + '" data-choice="accept_partial"' + busyAttr + '>' + (busy ? '提交中…' : '直接结束') + '</button>' +
      '<button type="button" class="btn-mini" data-decide-conflict="' + esc(cid) + '" data-choice="dismiss"' + busyAttr + '>归档移除</button>' +
    '</div>' +
  '</article>';
}

function readClientFragment(relPath) {
  return readFileSync(join(DAEMON_DIR, relPath), "utf8");
}

/**
 * Multi-Harness Live Stage, Rich Markdown/Math/Relay Renderer, Split View,
 * Collapsed 4-Group Catalog, Recent Previews Fallback & Visual Refinement Views.
 */
export function renderMultiHarnessEnhancementViews() {
  return String.raw`
/* ==========================================================================
   MULTI-HARNESS LIVE STAGE, RICH MARKDOWN/MATH, SPLIT VIEW & VISUAL POLISH
   ========================================================================== */
var LIVE_CODE_REGISTRY = {};
var LIVE_CODE_SEQ = 0;

function registerCopyableCode(codeText) {
  var keys = Object.keys(LIVE_CODE_REGISTRY);
  if (keys.length > 400) {
    for (var i = 0; i < 120; i += 1) delete LIVE_CODE_REGISTRY[keys[i]];
  }
  LIVE_CODE_SEQ += 1;
  var key = "code-" + String(LIVE_CODE_SEQ);
  LIVE_CODE_REGISTRY[key] = String(codeText == null ? "" : codeText);
  return key;
}

function getRegisteredCodeText(key) {
  return key && Object.prototype.hasOwnProperty.call(LIVE_CODE_REGISTRY, key) ? LIVE_CODE_REGISTRY[key] : "";
}

var LATEX_SYMBOLS = {
  alpha: "\u03b1", beta: "\u03b2", gamma: "\u03b3", delta: "\u03b4", epsilon: "\u03b5", varepsilon: "\u03b5",
  zeta: "\u03b6", eta: "\u03b7", theta: "\u03b8", vartheta: "\u03d1", iota: "\u03b9", kappa: "\u03ba",
  lambda: "\u03bb", mu: "\u03bc", nu: "\u03bd", xi: "\u03be", pi: "\u03c0", rho: "\u03c1",
  sigma: "\u03c3", tau: "\u03c4", upsilon: "\u03c5", phi: "\u03c6", varphi: "\u03c6", chi: "\u03c7",
  psi: "\u03c8", omega: "\u03c9",
  Gamma: "\u0393", Delta: "\u0394", Theta: "\u0398", Lambda: "\u039b", Xi: "\u039e", Pi: "\u03a0",
  Sigma: "\u03a3", Phi: "\u03a6", Psi: "\u03a8", Omega: "\u03a9",
  pm: "\u00b1", mp: "\u2213", times: "\u00d7", div: "\u00f7", cdot: "\u00b7", ast: "\u2217",
  leq: "\u2264", le: "\u2264", geq: "\u2265", ge: "\u2265", neq: "\u2260", ne: "\u2260",
  approx: "\u2248", equiv: "\u2261", sim: "\u223c", propto: "\u221d",
  to: "\u2192", rightarrow: "\u2192", leftarrow: "\u2190", leftrightarrow: "\u2194",
  Rightarrow: "\u21d2", Leftarrow: "\u21d0", Leftrightarrow: "\u21d4", mapsto: "\u21a6",
  infty: "\u221e", partial: "\u2202", nabla: "\u2207", sum: "\u2211", prod: "\u220f", int: "\u222b",
  in: "\u2208", notin: "\u2209", subset: "\u2282", subseteq: "\u2286", cup: "\u222a", cap: "\u2229",
  forall: "\u2200", exists: "\u2203", deg: "\u00b0", circ: "\u2218", ldots: "\u2026", cdots: "\u22ef",
  rightarrows: "\u21c9", rightleftharpoons: "\u21cc"
};

function renderLatexLikeHtml(rawExpr, isBlock) {
  var expr = String(rawExpr == null ? "" : rawExpr).trim();
  if (!expr) return "";
  var out = escapeHtml(expr);
  out = out.replace(/\\(?:text|mathrm|mathbf|mathit|operatorname)\{([^{}]+)\}/g, "$1");
  out = out.replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, '<span class="md-frac"><span class="md-frac-num">$1</span><span class="md-frac-den">$2</span></span>');
  out = out.replace(/\\sqrt\{([^{}]+)\}/g, "\u221a($1)");
  out = out.replace(/\\([A-Za-z]+)/g, function (m, name) {
    return Object.prototype.hasOwnProperty.call(LATEX_SYMBOLS, name) ? LATEX_SYMBOLS[name] : m;
  });
  out = out.replace(/\\[,;:! ]/g, " ");
  out = out.replace(/\^\{([^{}]+)\}/g, "<sup>$1</sup>");
  out = out.replace(/_\{([^{}]+)\}/g, "<sub>$1</sub>");
  out = out.replace(/\^([A-Za-z0-9+\-])/g, "<sup>$1</sup>");
  out = out.replace(/_([A-Za-z0-9+\-])/g, "<sub>$1</sub>");
  out = out.replace(/[{}]/g, "");
  if (isBlock) {
    return '<div class="md-math-block" title="' + escapeHtml(expr) + '">' + out + '</div>';
  }
  return '<span class="md-math-inline" title="' + escapeHtml(expr) + '">' + out + '</span>';
}

function isSafeMarkdownLinkUrl(rawUrl) {
  var u = String(rawUrl || "").trim();
  if (!u) return false;
  if (/^(?:https?:\/\/|\/api\/|mailto:)/i.test(u)) return true;
  return false;
}

function isSafeMarkdownImageUrl(rawUrl) {
  var u = String(rawUrl || "").trim();
  if (!u) return false;
  if (u.indexOf("..") >= 0) return false;
  if (/^(?:\/api\/exoskeleton\/|\/api\/workbench-v2\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/)/i.test(u)) {
    return true;
  }
  return false;
}

function renderInlineMarkdown(rawLine) {
  var tokens = [];
  var hold = function (html) {
    var idx = tokens.length;
    tokens.push(html);
    return "\u0000MDTOK" + idx + "\u0000";
  };
  var bt = String.fromCharCode(96);
  var src = String(rawLine == null ? "" : rawLine);

  // 1. Inline code spans
  var codeRe = new RegExp(bt + "([^" + bt + "\\r\\n]+)" + bt, "g");
  src = src.replace(codeRe, function (_m, code) {
    return hold('<code class="md-inline-code">' + escapeHtml(code) + '</code>');
  });

  // 2. Inline math: $...$ and \(...\)
  src = src.replace(/\\\((.+?)\\\)/g, function (_m, expr) {
    return hold(renderLatexLikeHtml(expr, false));
  });
  src = src.replace(/(^|[^\\$])\$([^\s$](?:[^$\r\n]*?[^\s$])?)\$(?!\d)/g, function (_m, pre, expr) {
    if (/^\d+(?:[.,]\d+)?$/.test(expr)) return pre + "$" + expr + "$";
    return pre + hold(renderLatexLikeHtml(expr, false));
  });

  // 3. Inline images ![alt](url) -> clickable lightbox preview
  src = src.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g, function (_m, alt, url) {
    if (!isSafeMarkdownImageUrl(url)) return escapeHtml(alt || "[图片]");
    var attKey = typeof registerPreviewAttachment === "function"
      ? registerPreviewAttachment({ name: alt || "会话图片", kind: "image", mime: "image/png", url: url })
      : "";
    return hold(
      '<button type="button" class="md-inline-img-btn" data-live-img-url="' + escapeHtml(url) + '" data-live-img-title="' + escapeHtml(alt || "图片预览") + '"' + (attKey ? (' data-preview-att-key="' + escapeHtml(attKey) + '"') : '') + ' title="点击查看大图">' +
        '<img class="md-inline-img" src="' + escapeHtml(url) + '" alt="' + escapeHtml(alt || "图片") + '" loading="eager" decoding="async" />' +
      '</button>'
    );
  });

  // 4. Safe links [label](url)
  src = src.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, function (_m, label, url) {
    if (!isSafeMarkdownLinkUrl(url)) return escapeHtml(label);
    return hold('<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer">' + escapeHtml(label) + '</a>');
  });

  // 5. Escape remaining prose & apply emphasis
  var html = escapeHtml(src);
  html = html.replace(/\*\*([^*\r\n]+)\*\*/g, "<strong>$1</strong>");
  html = html.replace(/__([^_\r\n]+)__/g, "<strong>$1</strong>");
  html = html.replace(/~~([^~\r\n]+)~~/g, "<del>$1</del>");
  html = html.replace(/(^|[\s(（\[])\*([^*\r\n]+)\*(?=[\s).,，。；;!?！？\]]|$)/g, "$1<em>$2</em>");

  // 6. Restore held HTML tokens
  html = html.replace(/\u0000MDTOK(\d+)\u0000/g, function (_m, idxStr) {
    return tokens[Number(idxStr)] || "";
  });
  return html;
}

function splitMarkdownTableRow(line) {
  var trimmed = String(line || "").trim();
  if (trimmed.charAt(0) === "|") trimmed = trimmed.slice(1);
  if (trimmed.charAt(trimmed.length - 1) === "|") trimmed = trimmed.slice(0, -1);
  return trimmed.split("|").map(function (c) { return c.trim(); });
}

function isMarkdownTableSep(line) {
  var cells = splitMarkdownTableRow(line);
  if (cells.length < 1) return false;
  for (var i = 0; i < cells.length; i += 1) {
    if (!/^:?-{2,}:?$/.test(cells[i])) return false;
  }
  return true;
}

function renderRichMarkdownHtml(rawText) {
  var src = String(rawText == null ? "" : rawText).replace(/\r\n/g, "\n").trim();
  if (!src) return "";
  var bt3 = String.fromCharCode(96, 96, 96);
  var blocks = [];
  var holdBlock = function (html) {
    var idx = blocks.length;
    blocks.push(html);
    return "\n\u0000MDBLK" + idx + "\u0000\n";
  };

  // Extract fenced code blocks first
  var fenceRe = new RegExp(bt3 + "([a-zA-Z0-9_+#.-]*)[^\\n]*\\n([\\s\\S]*?)" + bt3, "g");
  src = src.replace(fenceRe, function (_m, lang, code) {
    var cleanCode = String(code || "").replace(/\n$/, "");
    var codeKey = registerCopyableCode(cleanCode);
    var langLabel = String(lang || "text").trim();
    return holdBlock(
      '<div class="md-code-block">' +
        '<div class="md-code-head">' +
          '<span>' + escapeHtml(langLabel) + '</span>' +
          '<button type="button" class="md-code-copy" data-copy-code="' + escapeHtml(codeKey) + '">复制</button>' +
        '</div>' +
        '<pre class="md-code-pre"><code>' + escapeHtml(cleanCode) + '</code></pre>' +
      '</div>'
    );
  });

  // Extract block math $$...$$ and \[...\]
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, function (_m, expr) {
    return holdBlock(renderLatexLikeHtml(expr, true));
  });
  src = src.replace(/\\\[([\s\S]+?)\\\]/g, function (_m, expr) {
    return holdBlock(renderLatexLikeHtml(expr, true));
  });

  var lines = src.split("\n");
  var out = [];
  var i = 0;

  while (i < lines.length) {
    var ln = lines[i];
    var trimmed = ln.trim();
    if (!trimmed) { i += 1; continue; }

    var blkMatch = trimmed.match(/^\u0000MDBLK(\d+)\u0000$/);
    if (blkMatch) {
      out.push(blocks[Number(blkMatch[1])] || "");
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^(?:---+|\*\*\*+|___+)$/.test(trimmed)) {
      out.push("<hr />");
      i += 1;
      continue;
    }

    // Heading
    var hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      var lvl = hMatch[1].length;
      out.push("<h" + lvl + ">" + renderInlineMarkdown(hMatch[2]) + "</h" + lvl + ">");
      i += 1;
      continue;
    }

    // GFM Table
    if (trimmed.indexOf("|") >= 0 && i + 1 < lines.length && lines[i + 1].indexOf("|") >= 0 && isMarkdownTableSep(lines[i + 1])) {
      var headers = splitMarkdownTableRow(trimmed);
      i += 2;
      var bodyRows = [];
      while (i < lines.length && lines[i].trim() && lines[i].indexOf("|") >= 0 && !/^\u0000MDBLK/.test(lines[i].trim())) {
        bodyRows.push(splitMarkdownTableRow(lines[i]));
        i += 1;
      }
      var thead = "<thead><tr>" + headers.map(function (h) { return "<th>" + renderInlineMarkdown(h) + "</th>"; }).join("") + "</tr></thead>";
      var tbody = "<tbody>" + bodyRows.map(function (row) {
        return "<tr>" + headers.map(function (_h, ci) { return "<td>" + renderInlineMarkdown(row[ci] || "") + "</td>"; }).join("") + "</tr>";
      }).join("") + "</tbody>";
      out.push('<div class="md-table-wrap"><table class="md-table">' + thead + tbody + '</table></div>');
      continue;
    }

    // Blockquote
    if (trimmed.indexOf(">") === 0) {
      var qLines = [];
      while (i < lines.length && lines[i].trim().indexOf(">") === 0) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ""));
        i += 1;
      }
      out.push("<blockquote>" + qLines.map(renderInlineMarkdown).join("<br />") + "</blockquote>");
      continue;
    }

    // Unordered list
    if (/^[-*+]\s+/.test(trimmed)) {
      var ulItems = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        ulItems.push("<li>" + renderInlineMarkdown(lines[i].trim().replace(/^[-*+]\s+/, "")) + "</li>");
        i += 1;
      }
      out.push("<ul>" + ulItems.join("") + "</ul>");
      continue;
    }

    // Ordered list
    if (/^\d{1,3}[.)]\s+/.test(trimmed)) {
      var olItems = [];
      while (i < lines.length && /^\d{1,3}[.)]\s+/.test(lines[i].trim())) {
        olItems.push("<li>" + renderInlineMarkdown(lines[i].trim().replace(/^\d{1,3}[.)]\s+/, "")) + "</li>");
        i += 1;
      }
      out.push("<ol>" + olItems.join("") + "</ol>");
      continue;
    }

    // Paragraph
    var pLines = [];
    while (i < lines.length) {
      var cur = lines[i].trim();
      if (!cur || /^\u0000MDBLK/.test(cur) || /^(#{1,4}\s+|[-*+]\s+|\d{1,3}[.)]\s+|>\s?|---+|\*\*\*+)$/.test(cur)) break;
      if (cur.indexOf("|") >= 0 && i + 1 < lines.length && isMarkdownTableSep(lines[i + 1])) break;
      pLines.push(renderInlineMarkdown(lines[i]));
      i += 1;
    }
    if (pLines.length > 0) {
      out.push("<p>" + pLines.join("<br />") + "</p>");
    }
  }

  return '<div class="md-body">' + out.join("") + '</div>';
}

/* ===== Internal Relay Envelope Detection & Unwrapping ===== */
function formatRelaySourceHost(rawFrom) {
  var s = String(rawFrom || "").trim();
  if (!s) return "外部助手";
  var low = s.toLowerCase();
  if (low === "antigravity" || low === "agy" || low.indexOf("antigravity") >= 0) return "Antigravity";
  if (low === "codex" || low.indexOf("codex") >= 0) return "Codex";
  if (low === "dsh" || low.indexOf("dsh") >= 0) return "DSH";
  if (low.indexOf("shellmind") >= 0 || low.indexOf("mobile") >= 0) return "ShellMind 手机";
  if (low === "project-room" || low === "room") return "项目群聊";
  return friendlyHostName(low, s);
}

function classifyLiveMessage(msg) {
  var m = msg && typeof msg === "object" ? msg : {};
  var rawText = String(m.text != null ? m.text : (m.content != null ? m.content : (m.message || ""))).trim();
  var roleRaw = String(m.role || m.senderRole || "").trim().toLowerCase();
  var relay = m.relayMeta && typeof m.relayMeta === "object" ? m.relayMeta : null;
  var isRelay = Boolean((relay && relay.isInternalRelay) || m.isInternalRelay === true || m.kind === "relay");

  var relayFrom = relay ? (relay.fromHost || relay.fromLabel || relay.senderName || relay.source || "") : (m.fromHost || "");
  var bodyText = rawText;

  // Fallback unwrap for legacy wrapped internal relay headers so they never masquerade as owner bubbles
  if (!isRelay && rawText) {
    var hdrMatch = rawText.match(/^\[(?:外骨骼跨会话直达|外骨骼项目协作提示|来自\s*([^\]\s]+)\s*的协作转达)[^\]]*\]\s*/i);
    if (hdrMatch) {
      isRelay = true;
      if (!relayFrom && hdrMatch[1]) relayFrom = hdrMatch[1];
      bodyText = rawText.slice(hdrMatch[0].length).trim() || rawText;
    } else if (/^\[(?:Project Room|Exoskeleton Relay|跨软件协作|协作转达)\b[^\]]*\]/i.test(rawText)) {
      isRelay = true;
      bodyText = rawText.replace(/^\[[^\]]+\]\s*/, "").trim() || rawText;
    }
  } else if (isRelay && relay && typeof relay.cleanText === "string" && relay.cleanText.trim()) {
    bodyText = relay.cleanText.trim();
  }

  if (isRelay) {
    var fromLabel = formatRelaySourceHost(relayFrom || (relay && relay.origin) || "");
    var customBadge = relay && typeof relay.label === "string" && relay.label.trim()
      ? sanitizePlainCopy(relay.label.trim())
      : ("来自 " + fromLabel + " 的协作转达");
    return {
      kind: "relay",
      senderLabel: customBadge,
      text: bodyText,
      at: m.at || m.timestamp || m.createdAt || "",
      attachments: Array.isArray(m.attachments) ? m.attachments : (Array.isArray(m.images) ? m.images : []),
      optimistic: Boolean(m.optimistic)
    };
  }

  var isUser = roleRaw === "user" || roleRaw === "human" || roleRaw === "owner";
  return {
    kind: isUser ? "user" : "ai",
    id: String(m.optId || m.id || m.messageId || ""),
    senderLabel: isUser ? "我" : sanitizePlainCopy(m.senderName || m.model || ""),
    text: bodyText,
    at: m.at || m.timestamp || m.createdAt || "",
    attachments: Array.isArray(m.attachments) ? m.attachments : (Array.isArray(m.images) ? m.images : []),
    optimistic: Boolean(m.optimistic),
    failedSend: Boolean(m.failedSend),
    unknownDelivery: Boolean(m.unknownDelivery),
    failedReason: typeof m.failedReason === "string" ? m.failedReason : "",
    statusText: m.statusText || ""
  };
}

function renderMessageAttachmentsHtml(attachments) {
  var list = Array.isArray(attachments) ? attachments : [];
  if (!list.length) return "";
  var apiBase = (typeof API === "string" && API) ? API : "/api/workbench-v2";
  var imgs = [];
  var files = [];
  for (var i = 0; i < list.length; i += 1) {
    var a = list[i];
    if (!a || typeof a !== "object") continue;
    var url = String(a.url || a.previewUrl || a.dataUrl || "").trim();
    var mediaTok = String(a.mediaToken || "").trim();
    if (!url && mediaTok && /^sm_[0-9a-f]{32}$/i.test(mediaTok)) {
      url = apiBase + "/session-media?mediaToken=" + encodeURIComponent(mediaTok);
    }
    var nameOrPath = String(a.name || a.path || a.localPath || "");
    var mimeStr = String(a.mime || a.mimeType || "").toLowerCase();
    var looksImg = a.kind === "image"
      || mimeStr.indexOf("image/") === 0
      || /\.(?:png|jpe?g|webp|gif|bmp|svg|heic|heif|avif)$/i.test(nameOrPath)
      || (typeof isImageAttachment === "function" && isImageAttachment(a));
    var safeUrl = typeof isSafeMarkdownImageUrl === "function"
      ? isSafeMarkdownImageUrl(url)
      : /^(?:\/api\/exoskeleton\/|\/api\/workbench-v2\/|data:image\/(?:png|jpeg|jpg|webp|gif);base64,|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/)/i.test(url);
    var isImg = Boolean(looksImg && safeUrl);
    if (isImg) {
      var k = typeof registerPreviewAttachment === "function"
        ? registerPreviewAttachment({ name: a.name || "图片", kind: "image", mime: a.mime || a.mimeType || "image/png", url: url, path: a.path || "", size: a.size || a.sizeBytes || 0 })
        : "";
      imgs.push(
        '<button type="button" class="md-inline-img-btn" data-live-img-url="' + escapeHtml(url) + '" data-live-img-title="' + escapeHtml(a.name || "图片预览") + '"' + (k ? (' data-preview-att-key="' + escapeHtml(k) + '"') : '') + ' title="点击查看大图">' +
          '<img class="md-inline-img" src="' + escapeHtml(url) + '" alt="' + escapeHtml(a.name || "图片") + '" loading="eager" decoding="async" />' +
        '</button>'
      );
    } else {
      files.push(url && !a.url ? Object.assign({}, a, { url: url }) : a);
    }
  }
  var out = "";
  if (imgs.length > 0) out += '<div class="msg-attach-list">' + imgs.join("") + '</div>';
  if (files.length > 0 && typeof renderAttachmentChipsHtml === "function") {
    out += '<div class="msg-attach-list">' + renderAttachmentChipsHtml(files, {}) + '</div>';
  }
  return out;
}

function buildLiveMessageItemHtml(msg, hostId, entryKey, slotId) {
  var cls = classifyLiveMessage(msg);
  var timeStr = (cls.at && typeof formatTime === "function") ? formatTime(cls.at) : "";
  var attHtml = renderMessageAttachmentsHtml(cls.attachments);

  if (cls.kind === "relay") {
    return '<article class="live-msg-row is-relay">' +
      '<div class="live-card-relay">' +
        '<div class="live-card-relay-head">' +
          '<span class="live-relay-badge">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M17 1l4 4-4 4"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><path d="M7 23l-4-4 4-4"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>' +
            '<span>' + escapeHtml(cls.senderLabel) + '</span>' +
          '</span>' +
          (timeStr ? '<span class="exo-num">' + escapeHtml(timeStr) + '</span>' : '') +
        '</div>' +
        '<div class="live-card-relay-body">' + renderRichMarkdownHtml(cls.text) + '</div>' +
        attHtml +
      '</div>' +
    '</article>';
  }

  if (cls.kind === "user") {
    if (cls.failedSend) {
      var failedLabel = cls.unknownDelivery
        ? "送达待核实 · 原文已保留，核对原会话后再发"
        : "未发出 · 原文已保留";
      var reasonClean = cls.failedReason ? String(sanitizePlainCopy(cls.failedReason) || "").trim() : "";
      var failedIdAttr = escapeHtml(cls.id || "");
      var failedKeyAttr = escapeHtml(entryKey || "");
      var failedSlotAttr = escapeHtml(slotId || "primary");
      var toneCls = cls.unknownDelivery ? " is-unknown-delivery" : " is-rejected-send";
      return '<article class="live-msg-row is-user is-failed-row" data-live-failed-row="' + failedIdAttr + '">' +
        '<div class="live-bubble-user is-failed-send' + toneCls + '">' + escapeHtml(cls.text) + '</div>' +
        attHtml +
        '<div class="live-failed-send-foot' + toneCls + '" role="status">' +
          '<span class="live-failed-send-status"' + (reasonClean ? (' title="' + escapeHtml(reasonClean) + '"') : '') + '>' +
            '<span class="live-failed-send-dot" aria-hidden="true"></span>' +
            '<span>' + escapeHtml(failedLabel) + '</span>' +
            (reasonClean ? ('<span class="live-failed-send-reason">（' + escapeHtml(reasonClean) + '）</span>') : '') +
          '</span>' +
          '<span class="live-failed-send-actions">' +
            '<button type="button" class="live-failed-act-btn is-primary" data-live-restore-failed="' + failedIdAttr + '" data-live-session-key="' + failedKeyAttr + '" data-live-slot="' + failedSlotAttr + '">放回输入框</button>' +
            '<button type="button" class="live-failed-act-btn" data-live-copy-failed="' + failedIdAttr + '" data-live-session-key="' + failedKeyAttr + '" data-live-slot="' + failedSlotAttr + '">复制</button>' +
            '<button type="button" class="live-failed-act-btn is-quiet" data-live-dismiss-failed="' + failedIdAttr + '" data-live-session-key="' + failedKeyAttr + '" data-live-slot="' + failedSlotAttr + '">忽略</button>' +
          '</span>' +
        '</div>' +
      '</article>';
    }
    return '<article class="live-msg-row is-user">' +
      '<div class="live-bubble-user' + (cls.optimistic ? ' is-optimistic' : '') + '">' + escapeHtml(cls.text) + '</div>' +
      attHtml +
      (timeStr || cls.statusText
        ? '<div class="live-msg-meta">' +
            (cls.statusText ? '<span>' + escapeHtml(cls.statusText) + '</span>' : '') +
            (timeStr ? '<span class="exo-num">' + escapeHtml(timeStr) + '</span>' : '') +
          '</div>'
        : '') +
    '</article>';
  }

  var role = resolveRoleTheme(hostId, "host");
  var aiTitle = cls.senderLabel || friendlyHostName(hostId, hostId);
  return '<article class="live-msg-row is-ai">' +
    '<div class="live-msg-ai-wrap">' +
      '<span class="exo-avatar sm ' + role.cls + '">' + role.abbr + '</span>' +
      '<div class="live-msg-ai-body">' +
        '<div class="live-msg-meta" style="padding:0;margin-bottom:4px">' +
          '<strong style="font-weight:560;color:var(--exo-ink-secondary)">' + escapeHtml(aiTitle) + '</strong>' +
          (timeStr ? '<span class="exo-num">' + escapeHtml(timeStr) + '</span>' : '') +
        '</div>' +
        renderRichMarkdownHtml(cls.text) +
        attHtml +
      '</div>' +
    '</div>' +
  '</article>';
}

function resolveLiveTerminalState(entry) {
  if (!entry || entry.thinking || entry.sending) return null;
  var rsUp = String(entry.runState || "").trim().toUpperCase();
  var turnSt = String(entry.latestTurnStatus || "").trim().toLowerCase();
  var rawSt = typeof entry.statusText === "string" ? entry.statusText.trim() : "";
  var isIdlePlaceholder = !rawSt || rawSt === "待命中" || rawSt === "空闲";
  var cleanSt = isIdlePlaceholder ? "" : String(sanitizePlainCopy(rawSt) || "").trim();
  if (cleanSt === "待命中" || cleanSt === "空闲") cleanSt = "";

  var isFailed = turnSt === "failed" || rsUp === "RUN_STATE_ERROR" || rsUp === "ERROR" || rsUp === "FAILED";
  var isInterrupted = !isFailed && (
    turnSt === "interrupted" || turnSt === "cancelled" || turnSt === "canceled" || turnSt === "aborted" || turnSt === "stopped"
  );

  if (isFailed) {
    return { kind: "failed", tone: "failed", text: cleanSt || "本轮执行失败", badge: "执行失败" };
  }
  if (isInterrupted) {
    return { kind: "interrupted", tone: "interrupted", text: cleanSt || "本轮已停止", badge: "已停止" };
  }
  if (cleanSt) {
    var isUnk = typeof isUnknownRunState === "function"
      ? isUnknownRunState(rsUp)
      : /^(?:RUN_STATE_UNKNOWN|UNKNOWN)$/i.test(rsUp);
    if (isUnk && cleanSt === "状态待核实") return null;
    var inferredTone = /(?:失败|错误|异常|报错)/.test(cleanSt)
      ? "failed"
      : (/(?:停止|中止|中断|取消)/.test(cleanSt) ? "interrupted" : "neutral");
    var inferredBadge = inferredTone === "failed" ? "执行失败" : (inferredTone === "interrupted" ? "已停止" : "");
    return { kind: inferredTone, tone: inferredTone, text: cleanSt, badge: inferredBadge };
  }
  return null;
}

function buildLiveSessionStreamHtml(entry, hostId, slotId) {
  var msgs = Array.isArray(entry.messages) ? entry.messages : [];
  var resolvedSlot = slotId || "primary";
  var parts = [];
  if (entry.nextCursor && msgs.length > 0) {
    parts.push(
      '<div style="display:flex;justify-content:center;padding-bottom:4px">' +
        '<button type="button" class="btn-mini" data-live-load-earlier="' + escapeHtml(entry.key) + '"' + (entry.loadingEarlier ? ' disabled' : '') + '>' + (entry.loadingEarlier ? '加载更早对话中…' : '查看更早对话') + '</button>' +
      '</div>'
    );
  }
  if (entry.notice) {
    parts.push('<div class="live-sess-notice">' + escapeHtml(sanitizePlainCopy(entry.notice)) + '</div>');
  }
  if (entry.loading && msgs.length === 0) {
    parts.push(
      '<div class="live-sess-empty">' +
        '<div class="live-thinking-bar"><span class="live-thinking-dots"><span></span><span></span><span></span></span><span>正在拉取实时对话记录…</span></div>' +
      '</div>'
    );
  } else if (msgs.length === 0) {
    var emptySub = entry.sessionId === "__new__"
      ? ("发送第一句话即可与 " + friendlyHostName(hostId, hostId) + " 开启新会话，支持拖入文件或 Ctrl+V 粘贴截图。")
      : (entry.error ? sanitizePlainCopy(typeof humanizeUiError === "function" ? humanizeUiError(entry.error) : entry.error) : "当前会话还没有可展示的对话记录，直接在下方发消息即可开始。");
    var retryBtnHtml = (entry.sessionId !== "__new__" && entry.error)
      ? '<div style="margin-top:8px"><button type="button" class="btn-mini primary" data-live-retry="' + escapeHtml(entry.key) + '">重新加载</button></div>'
      : '';
    parts.push(
      '<div class="live-sess-empty">' +
        '<div style="font-size:14.5px;font-weight:600;color:var(--exo-ink-primary)">' + escapeHtml(entry.title || friendlyHostName(hostId, hostId)) + '</div>' +
        '<div style="font-size:12.5px;line-height:1.6">' + escapeHtml(emptySub) + '</div>' +
        retryBtnHtml +
      '</div>'
    );
  } else {
    for (var i = 0; i < msgs.length; i += 1) {
      parts.push(buildLiveMessageItemHtml(msgs[i], hostId, entry.key || "", resolvedSlot));
    }
  }
  if (entry.thinking || entry.sending) {
    var thinkText = entry.sending
      ? "正在发送到原软件…"
      : (entry.statusText ? sanitizePlainCopy(entry.statusText) : (friendlyHostName(hostId, hostId) + " 正在思考与处理中…"));
    parts.push(
      '<div class="live-thinking-bar" aria-live="polite">' +
        '<span class="live-thinking-dots"><span></span><span></span><span></span></span>' +
        '<span>' + escapeHtml(thinkText) + '</span>' +
      '</div>'
    );
  } else {
    var terminal = resolveLiveTerminalState(entry);
    if (terminal) {
      parts.push(
        '<div class="live-terminal-bar is-' + escapeHtml(terminal.tone) + '" data-live-terminal-status="' + escapeHtml(terminal.kind) + '" role="status" aria-live="polite">' +
          '<span class="live-terminal-dot" aria-hidden="true"></span>' +
          '<span>' + escapeHtml(terminal.text) + '</span>' +
        '</div>'
      );
    }
  }
  return '<div class="live-sess-stream-inner">' + parts.join("") + '</div>';
}

function getLiveSlotScrollState(entry, slotId) {
  if (!entry || typeof entry !== "object") return null;
  var slot = slotId === "split" ? "split" : "primary";
  if (!entry.slotScroll || typeof entry.slotScroll !== "object") {
    entry.slotScroll = {};
  }
  if (!entry.slotScroll[slot]) {
    entry.slotScroll[slot] = {
      stickBottom: entry.stickBottom !== false,
      forceScrollBottom: Boolean(entry.forceScrollBottom),
      hasNewBelow: Boolean(entry.hasNewBelow),
      preserveEarlierScroll: Boolean(entry.preserveEarlierScroll),
      manualScrollRev: 0
    };
  }
  return entry.slotScroll[slot];
}

function snapLiveFeedToBottom(feedEl, entry, slotId) {
  if (!feedEl) return;
  var slot = slotId || (feedEl.getAttribute ? feedEl.getAttribute("data-live-feed") : "") || "primary";
  var ss = getLiveSlotScrollState(entry, slot);
  feedEl._exoSnapping = true;
  try {
    feedEl.scrollTop = feedEl.scrollHeight;
    feedEl._exoSnapScrollTop = feedEl.scrollTop;
    feedEl._exoSnapAt = Date.now();
    if (ss) ss.hasNewBelow = false;
    if (entry && slot === "primary") {
      entry.hasNewBelow = false;
    }
    if (slot && typeof document !== "undefined" && document.querySelector) {
      var pill = document.querySelector('[data-live-new-pill="' + slot + '"]');
      if (pill && pill.classList) pill.classList.add("hidden");
    }
  } finally {
    feedEl._exoSnapping = false;
  }
}

function scheduleLiveFeedSnapRaf(feedEl, entry, slotId) {
  if (!feedEl) return;
  var slot = slotId || (feedEl.getAttribute ? feedEl.getAttribute("data-live-feed") : "") || "primary";
  var ss = getLiveSlotScrollState(entry, slot);
  var startRev = ss ? (ss.manualScrollRev || 0) : 0;
  snapLiveFeedToBottom(feedEl, entry, slot);
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(function () {
      if (feedEl.isConnected === false) return;
      var curSs = getLiveSlotScrollState(entry, slot);
      if (entry && entry.loadingEarlier) return;
      if (curSs && (curSs.stickBottom === false || (curSs.manualScrollRev || 0) !== startRev)) return;
      snapLiveFeedToBottom(feedEl, entry, slot);
    });
  }
}

function bindLiveFeedStickyScroll(feedEl, slotId) {
  if (!feedEl) return;
  var slot = slotId === "split" ? "split" : "primary";
  var observeInner = function () {
    var ro = feedEl._exoResizeObserver;
    if (!ro || typeof ro.observe !== "function") return;
    try {
      if (typeof ro.disconnect === "function") ro.disconnect();
      ro.observe(feedEl);
      var inner = feedEl.querySelector ? feedEl.querySelector(".live-sess-stream-inner") : null;
      if (inner) ro.observe(inner);
    } catch (_e) {}
  };
  feedEl._exoObserveInner = observeInner;

  if (feedEl.getAttribute && feedEl.getAttribute("data-exo-stick-bound") === "1") {
    observeInner();
    return;
  }
  if (typeof feedEl.setAttribute === "function") {
    feedEl.setAttribute("data-exo-stick-bound", "1");
  }

  var resolveSlotEntry = function () {
    if (typeof getLiveSessionEntryForSlot === "function") return getLiveSessionEntryForSlot(slot);
    var k = slot === "split" ? (state.splitView && state.splitView.sessionKey) : state.activeLiveSessionKey;
    return k && state.liveSessionCache ? state.liveSessionCache[k] : null;
  };

  var onMediaGrow = function () {
    var curEntry = resolveSlotEntry();
    var ss = getLiveSlotScrollState(curEntry, slot);
    if (!curEntry || !ss || ss.stickBottom === false || curEntry.loadingEarlier) return;
    snapLiveFeedToBottom(feedEl, curEntry, slot);
  };

  if (typeof feedEl.addEventListener === "function") {
    feedEl.addEventListener("scroll", function () {
      var curEntry = resolveSlotEntry();
      var ss = getLiveSlotScrollState(curEntry, slot);
      if (!curEntry || !ss || feedEl._exoSnapping) return;
      if (!feedEl.clientHeight || feedEl.clientHeight <= 0) return;
      var gap = feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight;
      if (gap <= 72) {
        ss.stickBottom = true;
        ss.hasNewBelow = false;
        if (slot === "primary") {
          curEntry.stickBottom = true;
          curEntry.hasNewBelow = false;
        }
        var pill = typeof document !== "undefined" && document.querySelector
          ? document.querySelector('[data-live-new-pill="' + slot + '"]')
          : null;
        if (pill && pill.classList) pill.classList.add("hidden");
      } else {
        var sinceSnap = Date.now() - (feedEl._exoSnapAt || 0);
        var stayedAtSnap = sinceSnap >= 0 && sinceSnap <= 120 && feedEl.scrollTop >= ((feedEl._exoSnapScrollTop || 0) - 2);
        if (stayedAtSnap && ss.stickBottom !== false && !curEntry.loadingEarlier) {
          snapLiveFeedToBottom(feedEl, curEntry, slot);
        } else {
          ss.stickBottom = false;
          ss.forceScrollBottom = false;
          ss.manualScrollRev = (ss.manualScrollRev || 0) + 1;
          if (slot === "primary") {
            curEntry.stickBottom = false;
            curEntry.forceScrollBottom = false;
          }
        }
      }
    }, { passive: true });

    // Capture-phase load catches every inline image or attachment decoding inside the feed
    feedEl.addEventListener("load", onMediaGrow, true);
  }

  if (typeof ResizeObserver === "function") {
    try {
      feedEl._exoResizeObserver = new ResizeObserver(function () {
        onMediaGrow();
      });
      observeInner();
    } catch (_roErr) {}
  }
}

// Keep the composer and its draft mounted. Only reconcile the sharing rows.
function paintLiveSharing(entry) {
  var sharing = entry.liveSharing;
  liveSharingBars(entry).forEach(function (bar) {
    var old = new Map(Array.from(bar.children, function (row) { return [row._sharingId, row]; }));
    sharing.links.forEach(function (link) {
      var id = liveSharingId(link);
      var attempt = sharing.stops.get(id);
      var busy = attempt && attempt.pending;
      var action = busy ? "正在停止…" : sharing.unknown ? "重新核实" : attempt ? "重试停止" : "停止共享";
      var topic = "《" + link.title + "》";
      var text = sharing.unknown ? topic + "共享状态待确认" :
        attempt && !busy ? "停止未确认，仍共享到" + topic : "后续问答会进入" + topic;
      var row = old.get(id);
      if (!row) {
        row = document.createElement("div");
        row._sharingId = id;
        row.appendChild(document.createElement("span"));
        var button = document.createElement("button");
        button.type = "button";
        button.onmousedown = function (ev) { ev.preventDefault(); };
        row.appendChild(button);
        bar.appendChild(row);
      }
      old.delete(id);
      var label = row.firstElementChild, btn = row.lastElementChild;
      if (label.textContent !== text) label.textContent = text;
      if (btn.textContent !== action) btn.textContent = action;
      btn.setAttribute("aria-label", action + " " + topic);
      btn.setAttribute("aria-disabled", busy ? "true" : "false");
      btn.onclick = function () {
        if (!bar.isConnected || bar._liveEntry !== entry || !sharing.links.includes(link) || busy) return;
        if (sharing.unknown) refreshLiveSharing(entry);
        else stopLiveSharing(entry, link);
      };
    });
    old.forEach(function (row) {
      if (row.contains(document.activeElement)) {
        var input = bar.parentElement.querySelector("[data-live-input]");
        if (input) input.focus({ preventScroll: true });
      }
      row.remove();
    });
    bar.classList.toggle("hidden", !sharing.links.length);
  });
}

function renderLiveSessionPane(slotId, containerEl) {
  if (!containerEl) return;
  var key = slotId === "split" ? (state.splitView && state.splitView.sessionKey) : state.activeLiveSessionKey;
  var entry = key && state.liveSessionCache ? state.liveSessionCache[key] : null;
  if (!entry) {
    containerEl.innerHTML =
      '<div class="live-sess-empty">' +
        '<div style="font-size:14.5px;font-weight:600;color:var(--exo-ink-primary)">选择任意已连接的 AI 会话</div>' +
        '<div style="font-size:12.5px;line-height:1.6">点击左侧栏的反重力、Codex 或 DSH 会话，即可在此直接查看实时对话并无缝续聊。</div>' +
        '<button type="button" class="btn-mini" data-jump-view="home">回到总览</button>' +
      '</div>';
    return;
  }

  var hostId = entry.hostId || "antigravity";
  var role = resolveRoleTheme(hostId, "host");
  var hostLabel = friendlyHostName(hostId, hostId);
  var hostObj = getUnifiedHostsList().find(function (h) { return h.hostId === hostId; }) || null;
  var models = (hostObj && Array.isArray(hostObj.models)) ? hostObj.models : [];
  var projLabel = entry.workspaceDir ? workspaceBaseName(entry.workspaceDir) : "";
  var moreOpen = Boolean(state.liveMoreMenuSlot === slotId);
  var isPinnedInSplit = Boolean(state.splitView && state.splitView.open && state.splitView.kind === "session" && state.splitView.sessionKey === key);

  var existingKey = containerEl.getAttribute("data-rendered-session-key") || "";
  var feedEl = containerEl.querySelector('[data-live-feed="' + slotId + '"]');
  var inputEl = containerEl.querySelector('[data-live-input="' + slotId + '"]');
  var isTypingHere = Boolean(inputEl && document.activeElement === inputEl);

  var nextFp = entry.fingerprint + "|t:" + (entry.thinking ? 1 : 0) + "|r:" + String(entry.runState || "") + "|st:" + String(entry.statusText || "") + "|ts:" + String(entry.latestTurnStatus || "") + "|nc:" + String(entry.nextCursor || "") + "|s:" + (entry.sending ? 1 : 0) + "|l:" + (entry.loading ? 1 : 0) + "|le:" + (entry.loadingEarlier ? 1 : 0) + "|e:" + (entry.error || "") + "|n:" + (entry.notice || "");
  var isRegWsSig = Boolean(
    entry && entry.workspaceDir && typeof state === "object" && state && Array.isArray(state.spaces) && state.spaces.some(function (s) {
      return s && s.workspaceDir && typeof sameWorkspace === "function" && sameWorkspace(s.workspaceDir, entry.workspaceDir);
    })
  );
  var headSig = [entry.title, projLabel, isRegWsSig ? 1 : 0, moreOpen ? 1 : 0, isPinnedInSplit ? 1 : 0, entry.relayMode || "direct", entry.model || "", entry.thinking ? 1 : 0, String(entry.runState || ""), String(entry.statusText || ""), String(entry.latestTurnStatus || "")].join("|");

  var ss = getLiveSlotScrollState(entry, slotId);

  // Fast incremental path: same session already mounted -> never destroy composer or lose focus/scroll!
  if (existingKey === key && feedEl && inputEl) {
    bindLiveSharing(entry, containerEl);
    bindLiveFeedStickyScroll(feedEl, slotId);
    var headSlot = containerEl.querySelector('[data-live-head-slot="' + slotId + '"]');
    if (headSlot && headSlot.getAttribute("data-head-sig") !== headSig) {
      headSlot.setAttribute("data-head-sig", headSig);
      headSlot.innerHTML = buildLiveSessionHeaderHtml(slotId, entry, role, hostLabel, projLabel, models, moreOpen, isPinnedInSplit);
    }
    if (feedEl.getAttribute("data-feed-fp") !== nextFp) {
      var nearBottom = (feedEl.scrollHeight - feedEl.scrollTop - feedEl.clientHeight) <= 72;
      var prevScrollTop = feedEl.scrollTop;
      var prevScrollHeight = feedEl.scrollHeight;
      var preserveEarlier = Boolean(ss && ss.preserveEarlierScroll);
      if (ss) ss.preserveEarlierScroll = false;
      feedEl.setAttribute("data-feed-fp", nextFp);
      feedEl.innerHTML = buildLiveSessionStreamHtml(entry, hostId, slotId);
      if (typeof feedEl._exoObserveInner === "function") feedEl._exoObserveInner();
      if (preserveEarlier) {
        var addedH = Math.max(0, (feedEl.scrollHeight || 0) - (prevScrollHeight || 0));
        feedEl.scrollTop = prevScrollTop + addedH;
        if (ss) ss.stickBottom = false;
      } else if (!entry.loadingEarlier && ss && (ss.forceScrollBottom || nearBottom || ss.stickBottom !== false)) {
        ss.forceScrollBottom = false;
        ss.stickBottom = true;
        ss.hasNewBelow = false;
        if (slotId === "primary") {
          entry.forceScrollBottom = false;
          entry.stickBottom = true;
          entry.hasNewBelow = false;
        }
        scheduleLiveFeedSnapRaf(feedEl, entry, slotId);
      } else {
        feedEl.scrollTop = prevScrollTop;
        if (ss) {
          ss.stickBottom = false;
          if (!entry.loadingEarlier) ss.hasNewBelow = true;
        }
        if (slotId === "primary") {
          entry.stickBottom = false;
          if (!entry.loadingEarlier) entry.hasNewBelow = true;
        }
      }
    } else if (ss && ss.forceScrollBottom === true) {
      ss.forceScrollBottom = false;
      ss.stickBottom = true;
      ss.hasNewBelow = false;
      if (slotId === "primary") {
        entry.forceScrollBottom = false;
        entry.stickBottom = true;
        entry.hasNewBelow = false;
      }
      scheduleLiveFeedSnapRaf(feedEl, entry, slotId);
    }
    var newPill = containerEl.querySelector('[data-live-new-pill="' + slotId + '"]');
    if (newPill) newPill.classList.toggle("hidden", !(ss ? ss.hasNewBelow : entry.hasNewBelow));

    var modeBar = containerEl.querySelector('[data-live-mode-bar="' + slotId + '"]');
    if (modeBar && !isTypingHere) {
      var modeHtml = buildLiveComposerModeBarHtml(slotId, entry);
      modeBar.classList.toggle("hidden", !modeHtml);
      modeBar.innerHTML = modeHtml;
    }
    var attBar = containerEl.querySelector('[data-live-att-bar="' + slotId + '"]');
    if (attBar) {
      var atts = Array.isArray(entry.attachments) ? entry.attachments : [];
      var upCnt = Number(entry.uploadingCount) || 0;
      if (atts.length === 0 && upCnt === 0) {
        attBar.classList.add("hidden");
        attBar.innerHTML = "";
      } else {
        attBar.classList.remove("hidden");
        attBar.innerHTML = renderAttachmentChipsHtml(atts, {
          uploadingCount: upCnt,
          removeAttr: "data-live-rm-att-" + slotId,
          disabled: Boolean(entry.sending)
        });
      }
    }
    var sendBtn = containerEl.querySelector('[data-live-send="' + slotId + '"]');
    if (sendBtn) {
      sendBtn.disabled = Boolean(entry.sending);
      sendBtn.textContent = entry.sending ? "发送中…" : (entry.relayMode === "handoff" ? "递交便笺" : "发送");
    }
    return;
  }

  // Full mount for newly opened / switched session
  var draftRec = typeof getLocalDraftRecord === "function" ? getLocalDraftRecord(getLiveSessionDraftKey(entry.hostId, entry.sessionId)) : { text: "" };
  var initialDraft = String(draftRec.text || "");
  var modeBarHtml = buildLiveComposerModeBarHtml(slotId, entry);
  var attsInit = Array.isArray(entry.attachments) ? entry.attachments : [];
  var upInit = Number(entry.uploadingCount) || 0;
  var attBarHtml = (attsInit.length > 0 || upInit > 0)
    ? renderAttachmentChipsHtml(attsInit, { uploadingCount: upInit, removeAttr: "data-live-rm-att-" + slotId, disabled: Boolean(entry.sending) })
    : "";

  containerEl.setAttribute("data-rendered-session-key", key);
  containerEl.innerHTML =
    '<div data-live-head-slot="' + slotId + '" data-head-sig="' + escapeHtml(headSig) + '">' +
      buildLiveSessionHeaderHtml(slotId, entry, role, hostLabel, projLabel, models, moreOpen, isPinnedInSplit) +
    '</div>' +
    '<div class="live-sess-feed-wrap">' +
      '<div class="live-sess-feed" data-live-feed="' + slotId + '" data-feed-fp="' + escapeHtml(nextFp) + '">' +
        buildLiveSessionStreamHtml(entry, hostId, slotId) +
      '</div>' +
      '<button type="button" class="live-new-msg-pill hidden" data-live-new-pill="' + slotId + '">有新消息 &#8595;</button>' +
    '</div>' +
    '<div class="live-sess-composer-wrap">' +
      '<div class="live-sess-composer" data-live-composer="' + slotId + '">' +
        '<div class="live-composer-mode-bar' + (modeBarHtml ? '' : ' hidden') + '" data-live-mode-bar="' + slotId + '">' + modeBarHtml + '</div>' +
        '<div class="live-composer-sharing hidden" data-live-sharing="' + slotId + '" aria-live="polite"></div>' +
        '<div class="composer-attach-bar' + (attBarHtml ? '' : ' hidden') + '" data-live-att-bar="' + slotId + '">' + attBarHtml + '</div>' +
        '<div class="live-composer-row">' +
          '<input type="file" class="hidden" data-live-file="' + slotId + '" multiple accept="' + escapeHtml(typeof COMPOSER_FILE_ACCEPT === "string" ? COMPOSER_FILE_ACCEPT : "") + '" />' +
          '<button type="button" class="icon-btn composer-attach-btn" data-live-attach="' + slotId + '" title="添加附件（支持拖拽文件或 Ctrl+V 贴图）" aria-label="添加附件">' +
            '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg>' +
          '</button>' +
          '<textarea class="live-composer-input" rows="1" data-live-input="' + slotId + '" placeholder="' + escapeHtml(entry.relayMode === "handoff" ? "写清交接结论、关键文件或待办事项…" : ("发消息给 " + hostLabel + "，回车发送，Shift+Enter 换行…")) + '">' + escapeHtml(initialDraft) + '</textarea>' +
          '<button type="button" class="live-composer-send" data-live-send="' + slotId + '"' + (entry.sending ? ' disabled' : '') + '>' + (entry.sending ? '发送中…' : (entry.relayMode === "handoff" ? '递交便笺' : '发送')) + '</button>' +
        '</div>' +
      '</div>' +
    '</div>';

  bindLiveSharing(entry, containerEl);
  var mountedFeed = containerEl.querySelector('[data-live-feed="' + slotId + '"]');
  if (mountedFeed) {
    if (ss) {
      ss.forceScrollBottom = false;
      if (ss.stickBottom !== false) ss.stickBottom = true;
    }
    if (slotId === "primary") {
      entry.forceScrollBottom = false;
      if (entry.stickBottom !== false) entry.stickBottom = true;
    }
    bindLiveFeedStickyScroll(mountedFeed, slotId);
    if (!ss || ss.stickBottom !== false) {
      scheduleLiveFeedSnapRaf(mountedFeed, entry, slotId);
    }
  }
}

function buildLiveSessionHeaderHtml(slotId, entry, role, hostLabel, projLabel, models, moreOpen, isPinnedInSplit) {
  var isRegisteredSpaceWs = Boolean(
    entry && entry.workspaceDir && typeof state === "object" && state && Array.isArray(state.spaces) && state.spaces.some(function (s) {
      return s && s.workspaceDir && typeof sameWorkspace === "function" && sameWorkspace(s.workspaceDir, entry.workspaceDir);
    })
  );
  var modelOpts = '<option value="">默认模型</option>' + (Array.isArray(models) ? models : []).map(function (m) {
    var val = typeof m === "string" ? m : ((m.provider ? (m.provider + "::") : "") + (m.id || m.model || m.name || ""));
    var lbl = typeof m === "string" ? m : (m.label || m.name || m.id || val);
    return '<option value="' + escapeHtml(val) + '"' + (val === (entry.model || "") ? ' selected' : '') + '>' + escapeHtml(lbl) + '</option>';
  }).join("");

  var moreMenuHtml = moreOpen
    ? '<div class="live-sess-more-menu" data-live-more-menu="' + slotId + '" role="menu">' +
        (models.length > 0 || entry.model
          ? '<label class="field-label" style="font-size:11.5px">指定模型<select class="exo-select" data-live-model-select="' + slotId + '" style="height:28px;font-size:12px">' + modelOpts + '</select></label>'
          : '') +
        '<button type="button" class="live-more-row" data-live-toggle-handoff="' + slotId + '">' +
          '<span>' + (entry.relayMode === "handoff" ? '切回普通对话模式' : '留个便笺（不打断对方）') + '</span>' +
          '<span class="pill-chip">' + (entry.relayMode === "handoff" ? '已开启' : '切换') + '</span>' +
        '</button>' +
        '<button type="button" class="live-more-row" data-live-new-session="' + escapeHtml(entry.hostId) + '" data-live-slot="' + slotId + '">' +
          '<span>新建 ' + escapeHtml(hostLabel) + ' 会话</span>' +
        '</button>' +
        (isRegisteredSpaceWs
          ? '<div class="live-more-divider"></div><button type="button" class="live-more-row" data-open-rooms="' + escapeHtml(entry.workspaceDir) + '"><span>打开所属项目群聊</span></button>'
          : '') +
      '</div>'
    : '';

  var isUnknown = !entry.thinking && (
    typeof isUnknownRunState === "function"
      ? isUnknownRunState(entry.runState)
      : /^(?:RUN_STATE_UNKNOWN|UNKNOWN)$/i.test(String(entry && entry.runState || "").trim())
  );
  var terminal = resolveLiveTerminalState(entry);
  var avatarState = entry.thinking ? "active" : (isUnknown ? "unknown" : "idle");
  var statusBadgeHtml = entry.thinking
    ? '<span class="pill-chip teal">思考中</span>'
    : (terminal && terminal.badge
      ? '<span class="pill-chip ' + (terminal.tone === "failed" ? 'alert' : 'amber') + '" data-live-run-state="' + escapeHtml(terminal.kind) + '">' + escapeHtml(terminal.badge) + '</span>'
      : (isUnknown
        ? '<span class="pill-chip" data-live-run-state="unknown" title="暂未确认当前轮次是否已结束">状态待核实</span>'
        : ''));

  var projPillStyle = 'max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
  var projPillHtml = "";
  if (projLabel) {
    projPillHtml = isRegisteredSpaceWs
      ? '<button type="button" class="live-sess-proj-pill" style="' + projPillStyle + '" data-switch-workspace="' + escapeHtml(entry.workspaceDir || "") + '" title="切换到项目：' + escapeHtml(projLabel) + '">' + escapeHtml(projLabel) + '</button>'
      : '<span class="live-sess-proj-pill" style="' + projPillStyle + '" title="会话目录：' + escapeHtml(projLabel) + '">' + escapeHtml(projLabel) + '</span>';
  }

  return '<div class="live-sess-head">' +
    '<div class="live-sess-head-left">' +
      '<span class="exo-avatar sm ' + role.cls + '" data-state="' + avatarState + '">' + role.abbr + '</span>' +
      '<span class="live-sess-title" title="' + escapeHtml(entry.title || hostLabel) + '">' + escapeHtml(entry.title || hostLabel) + '</span>' +
      projPillHtml +
      statusBadgeHtml +
    '</div>' +
    '<div class="live-sess-head-right">' +
      (slotId === "primary"
        ? '<button type="button" class="icon-btn' + (isPinnedInSplit ? ' active' : '') + '" data-pin-session-split="' + escapeHtml(entry.hostId) + '" data-session-id="' + escapeHtml(entry.sessionId) + '" data-session-title="' + escapeHtml(entry.title || "") + '" title="' + (isPinnedInSplit ? '已在右侧分屏中展示' : '钉到右侧分屏对比') + '">' +
            '<svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>' +
          '</button>'
        : '') +
      '<button type="button" class="icon-btn" data-live-refresh="' + slotId + '" title="立即同步最新对话">' +
        '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/></svg>' +
      '</button>' +
      '<button type="button" class="icon-btn' + (moreOpen ? ' active' : '') + '" data-live-more-btn="' + slotId + '" aria-expanded="' + (moreOpen ? 'true' : 'false') + '" title="指定模型、留个便笺与更多操作">' +
        '<svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>' +
      '</button>' +
      moreMenuHtml +
    '</div>' +
  '</div>';
}

function buildLiveComposerModeBarHtml(slotId, entry) {
  var parts = [];
  if (entry.relayMode === "handoff") {
    parts.push(
      '<span class="pill-chip host">交接便笺</span>' +
      '<input type="text" class="live-composer-handoff-title" data-live-handoff-title="' + slotId + '" value="' + escapeHtml(entry.handoffTitle || "") + '" placeholder="便笺标题（可选，如：接口核对）" autocomplete="off" />' +
      '<button type="button" class="btn-mini" style="height:24px;padding:0 8px" data-live-toggle-handoff="' + slotId + '">退出便笺</button>'
    );
  }
  if (entry.model) {
    parts.push(
      '<span class="pill-chip">指定模型：' + escapeHtml(entry.model) + '</span>' +
      '<button type="button" class="btn-mini" style="height:22px;padding:0 7px;font-size:11px" data-live-clear-model="' + slotId + '">恢复默认</button>'
    );
  }
  return parts.join("");
}

/* ===== Side-by-Side Split View Renderer ===== */
function collectAllSelectableSessionsForSplit() {
  var out = [];
  var seen = {};
  var hosts = getUnifiedHostsList();
  for (var i = 0; i < hosts.length; i += 1) {
    var h = hosts[i];
    if (!h || h.isMobile || h.isWebAi) continue;
    var list = Array.isArray(h.sessions) ? h.sessions : [];
    for (var j = 0; j < list.length; j += 1) {
      var s = list[j];
      if (!s) continue;
      var rawSTitle = String(s.title || s.name || s.workspaceName || "").trim();
      if (typeof isHeartbeatSessionTitle === "function" && isHeartbeatSessionTitle(rawSTitle)) continue;
      var sid = String(s.sessionId || s.id || "");
      if (!sid) continue;
      var key = h.hostId + "::" + sid;
      if (seen[key]) continue;
      seen[key] = true;
      out.push({
        key: key,
        hostId: h.hostId,
        hostLabel: h.label,
        sessionId: sid,
        title: sanitizeSessionDisplayTitle(s.title || s.name || "", h.hostId, s)
      });
    }
  }
  var opens = Array.isArray(state.openLiveSessions) ? state.openLiveSessions : [];
  for (var k = 0; k < opens.length; k += 1) {
    var os = opens[k];
    if (!os || !os.key || seen[os.key]) continue;
    seen[os.key] = true;
    out.push({
      key: os.key,
      hostId: os.hostId,
      hostLabel: friendlyHostName(os.hostId, os.hostId),
      sessionId: os.sessionId,
      title: os.title || friendlyHostName(os.hostId, os.hostId)
    });
  }
  return out;
}

function buildSplitPreviewUrl(workspaceDir, versionId) {
  var ws = String(workspaceDir || "").trim();
  var ver = String(versionId || "").trim();
  if (!ws && !ver) {
    return typeof getBuiltinPreviewUrl === "function" ? getBuiltinPreviewUrl() : (API + "/preview");
  }
  var base = state.daemonOrigin ? (state.daemonOrigin + API + "/preview") : (API + "/preview");
  var targetWs = ws || getTargetWorkspaceDir();
  var params = [];
  if (targetWs) params.push("workspaceDir=" + encodeURIComponent(targetWs));
  if (ver) params.push("versionId=" + encodeURIComponent(ver));
  return params.length > 0 ? (base + "?" + params.join("&")) : base;
}

function renderSplitPane() {
  var shell = $("stageSplitShell");
  var divider = $("splitPaneDivider");
  var pane = $("stageSplitPane");
  if (!shell || !divider || !pane) return;
  var sv = state.splitView || { open: false, kind: "rooms", sessionKey: "", ratio: 50, previewWorkspaceDir: "", previewVersionId: "", previewLabel: "" };
  var open = Boolean(sv.open);
  shell.classList.toggle("is-split", open);
  shell.style.setProperty("--exo-split-primary", Math.max(28, Math.min(72, Number(sv.ratio) || 50)) + "%");
  divider.classList.toggle("hidden", !open);
  pane.classList.toggle("hidden", !open);
  if (!open) {
    unbindLiveSharing(pane);
    return;
  }

  var allSessions = collectAllSelectableSessionsForSplit();
  var currentVal = sv.kind === "session" && sv.sessionKey
    ? ("session:" + sv.sessionKey)
    : (sv.kind === "preview" ? "preview" : "rooms");
  var isPreviewKind = sv.kind === "preview";
  var previewBarLabel = String(sv.previewLabel || "").trim() || "侧面预览";

  var optParts = [
    '<optgroup label="工作视图">',
      '<option value="rooms"' + (currentVal === "rooms" ? ' selected' : '') + '>项目群聊</option>',
      '<option value="preview"' + (currentVal === "preview" ? ' selected' : '') + '>' + escapeHtml(isPreviewKind ? previewBarLabel : "效果预览") + '</option>',
    '</optgroup>'
  ];
  if (allSessions.length > 0) {
    optParts.push('<optgroup label="实时会话">');
    for (var i = 0; i < allSessions.length; i += 1) {
      var item = allSessions[i];
      var val = "session:" + item.key;
      optParts.push('<option value="' + escapeHtml(val) + '"' + (currentVal === val ? ' selected' : '') + '>' + escapeHtml(item.hostLabel + " · " + item.title) + '</option>');
    }
    optParts.push('</optgroup>');
  }

  var existingSelect = $("splitTargetSelect");
  var bodyEl = $("splitPaneBody");
  if (!existingSelect || !bodyEl) {
    pane.innerHTML =
      '<div class="split-pane-bar">' +
        '<select class="split-pane-select" id="splitTargetSelect" aria-label="选择右侧分屏内容" title="' + escapeHtml(isPreviewKind ? previewBarLabel : "选择右侧分屏内容") + '">' + optParts.join("") + '</select>' +
        '<div class="split-pane-actions">' +
          '<button type="button" class="btn-mini split-expand-btn' + (isPreviewKind ? '' : ' hidden') + '" id="splitExpandPreviewBtn" title="在主区域全屏展开预览">全屏展开</button>' +
          '<button type="button" class="icon-btn" id="splitSwapBtn" style="width:26px;height:26px" title="左右互换主区与分屏">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M7 16V4m0 0L3 8m4-4l4 4M17 8v12m0 0l4-4m-4 4l-4-4"/></svg>' +
          '</button>' +
          '<button type="button" class="icon-btn" id="splitCloseBtn" style="width:26px;height:26px" title="关闭分屏">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
          '</button>' +
        '</div>' +
      '</div>' +
      '<div class="split-pane-body" id="splitPaneBody"></div>';
    bodyEl = $("splitPaneBody");
  } else {
    var selActive = document.activeElement === existingSelect;
    if (!selActive) {
      existingSelect.innerHTML = optParts.join("");
      existingSelect.value = currentVal;
      existingSelect.title = isPreviewKind ? previewBarLabel : "选择右侧分屏内容";
    }
    var expandBtn = $("splitExpandPreviewBtn");
    if (expandBtn && expandBtn.classList) {
      expandBtn.classList.toggle("hidden", !isPreviewKind);
    }
  }

  if (!bodyEl) return;
  if (sv.kind === "session") {
    var liveContainer = bodyEl.querySelector("#splitLiveSessionStage");
    if (!liveContainer) {
      bodyEl.innerHTML = '<div class="live-session-stage" id="splitLiveSessionStage"></div>';
      liveContainer = bodyEl.querySelector("#splitLiveSessionStage");
    }
    renderLiveSessionPane("split", liveContainer);
  } else if (sv.kind === "preview") {
    var previewUrl = buildSplitPreviewUrl(sv.previewWorkspaceDir, sv.previewVersionId);
    var pFrame = bodyEl.querySelector("#splitPreviewFrame");
    if (!pFrame) {
      bodyEl.innerHTML = '<iframe id="splitPreviewFrame" class="split-pane-iframe" title="' + escapeHtml(previewBarLabel) + '"></iframe>';
      pFrame = bodyEl.querySelector("#splitPreviewFrame");
    }
    if (pFrame) {
      if (pFrame.title !== previewBarLabel) pFrame.title = previewBarLabel;
      if (pFrame.getAttribute("data-loaded-src") !== previewUrl) {
        pFrame.setAttribute("data-loaded-src", previewUrl);
        pFrame.src = previewUrl;
      }
    }
  } else {
    var roomUrl = buildRoomsEmbeddedUrl(getTargetWorkspaceDir() || "@all", "");
    var rFrame = bodyEl.querySelector("#splitRoomsFrame");
    if (!rFrame) {
      bodyEl.innerHTML = '<iframe id="splitRoomsFrame" class="split-pane-iframe" title="分屏项目群聊"></iframe>';
      rFrame = bodyEl.querySelector("#splitRoomsFrame");
    }
    if (rFrame && rFrame.getAttribute("data-loaded-src") !== roomUrl) {
      rFrame.setAttribute("data-loaded-src", roomUrl);
      rFrame.src = roomUrl;
    }
  }
}

/* ===== Recent Pushed Previews Fallback (Empty Preview Stage) ===== */
function renderRecentPreviewsFallback() {
  var box = $("recentPreviewsBox");
  if (!box) return;
  var list = Array.isArray(state.recentPreviews) ? state.recentPreviews : [];
  if (state.recentPreviewsLoading && list.length === 0) {
    box.classList.remove("hidden");
    box.innerHTML = '<div style="font-size:12px;color:var(--exo-ink-tertiary);text-align:center">正在查找其他项目最近的预览…</div>';
    return;
  }
  if (list.length === 0) {
    box.classList.add("hidden");
    box.innerHTML = "";
    return;
  }
  box.classList.remove("hidden");
  var cards = list.slice(0, 6).map(function (item) {
    var wsDir = String(item.workspaceDir || "");
    var verId = String(item.versionId || item.id || "");
    var proj = cleanHumanWorkspaceName(item.projectName || item.workspaceName, wsDir);
    var title = sanitizePlainCopy(item.label || item.title || verId || "最新预览");
    var when = item.registeredAt || item.updatedAt || item.createdAt || "";
    var countTag = typeof item.itemCount === "number" && item.itemCount > 1 ? (item.itemCount + " 项") : "";
    var thumb = item.thumbnailUrl && isSafeMarkdownImageUrl(item.thumbnailUrl) ? item.thumbnailUrl : "";
    return '<button type="button" class="recent-preview-card" data-jump-recent-preview-ws="' + escapeHtml(wsDir) + '" data-jump-recent-preview-ver="' + escapeHtml(verId) + '">' +
      (thumb ? '<img class="recent-preview-thumb" src="' + escapeHtml(thumb) + '" alt="' + escapeHtml(title) + '" loading="lazy" />' : '') +
      '<div class="recent-preview-proj">' +
        '<span>' + escapeHtml(proj) + (countTag ? (' · ' + escapeHtml(countTag)) : '') + '</span>' +
        (when ? '<span class="exo-num">' + escapeHtml(formatTime(when)) + '</span>' : '') +
      '</div>' +
      '<div class="recent-preview-title">' + escapeHtml(title) + '</div>' +
    '</button>';
  }).join("");
  box.innerHTML =
    '<div class="recent-previews-head">' +
      '<span>其他项目刚推送的预览</span>' +
      '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">点击一键切换查看</span>' +
    '</div>' +
    '<div class="recent-previews-grid">' + cards + '</div>';
}

/* ===== Clean Last-Message Preview Extraction for Sidebar Sessions ===== */
function extractSessionLastPreview(s) {
  if (!s || typeof s !== "object") return "";
  var raw = String(
    s.lastMessagePreview || s.lastMessage || s.latestMessage || s.lastPreview || s.preview || ""
  ).replace(/\r?\n+/g, " ").replace(/\s+/g, " ").trim();
  if (!raw) return "";
  raw = raw.replace(/^\[(?:外骨骼跨会话直达|外骨骼项目协作提示|来自[^\]\s]+的协作转达)[^\]]*\]\s*/i, "").trim();
  raw = sanitizePlainCopy(raw);
  if (isHeartbeatSessionTitle(raw) || isNoiseDisplayName(raw)) return "";
  return raw.length > 42 ? (raw.slice(0, 41) + "…") : raw;
}

/* ===== 4-Group Collapsible All-Features Catalog Renderer ===== */
var DAILY_CATALOG_GROUPS = [
  { id: "daily_chat", title: "日常对话与协作", sub: "AI 群聊、专题讨论、网页 AI 与任务进展", cats: ["collab"] },
  { id: "plan_preview", title: "方案、预览与防改乱", sub: "项目方案、效果预览、历史版本与一键恢复", cats: ["files"] },
  { id: "memory_tools", title: "个人记忆与润色工具", sub: "跨软件偏好、去 AI 味、循环微调与预算笔记", cats: ["memory"] },
  { id: "mobile_ext", title: "手机互联与扩展工具", sub: "ShellMind 手机、远程中转、本机软件与扩展画板", cats: ["mobile", "ext"] }
];

/* ===== Generic Workflow Views (Runs, Human Gates, Snapshots & Saved Definitions) ===== */
function formatWorkflowStatusMeta(status) {
  var s = String(status || "").trim().toLowerCase();
  if (s === "waiting_human" || s === "waiting_gate" || s === "needs_human") {
    return { cls: "amber", cardCls: "is-waiting", label: "等你确认", pulse: false };
  }
  if (s === "running" || s === "active" || s === "in_progress") {
    return { cls: "ok", cardCls: "is-running", label: "运行中", pulse: true };
  }
  if (s === "completed" || s === "done" || s === "finished") {
    return { cls: "teal", cardCls: "is-completed", label: "已完成", pulse: false };
  }
  if (s === "aborted" || s === "cancelled" || s === "canceled" || s === "stopped") {
    return { cls: "", cardCls: "is-aborted", label: "已中止", pulse: false };
  }
  if (s === "failed" || s === "error") {
    return { cls: "alert", cardCls: "is-aborted", label: "执行异常", pulse: false };
  }
  return { cls: "", cardCls: "", label: s || "就绪", pulse: false };
}

function formatWorkflowStepKindLabel(kind) {
  var k = String(kind || "").trim().toLowerCase();
  if (!k) return "步骤";
  if (/(?:human|gate|confirm|approval|approve|review_gate)/.test(k)) return "人工确认";
  if (/(?:borrow|invoke|call|tool|exec|script|command|shell|run|action|compute|build)/.test(k)) return "工具执行";
  if (/(?:analy|plan|inspect|think|llm|ai|draft|synth|eval|verify|check)/.test(k)) return "分析";
  return k;
}

function isWorkflowHumanGateStep(step) {
  if (!step || typeof step !== "object") return false;
  var k = String(step.kind || "").trim().toLowerCase();
  return /(?:human|gate|confirm|approval|approve)/.test(k);
}

function classifyWorkflowGateOption(optText) {
  var raw = String(optText == null ? "" : optText).trim();
  if (/(?:通过|放行|满意|完成|采纳|定稿|结束并归档|approve|accept|finish)/i.test(raw)) {
    return { decision: "approve_finish", btnCls: "btn-mini primary" };
  }
  if (/(?:回退|回滚|撤销|撤回|恢复上|rollback|revert|undo)/i.test(raw)) {
    return { decision: "rollback", btnCls: "btn-mini btn-danger-soft" };
  }
  return { decision: "continue", btnCls: "btn-mini" };
}

function formatWorkflowMetricValue(val) {
  if (val == null) return "";
  if (typeof val === "boolean") return val ? "是" : "否";
  if (typeof val === "number") {
    if (!isFinite(val)) return String(val);
    if (Math.abs(val - Math.round(val)) < 1e-9) return String(Math.round(val));
    var abs = Math.abs(val);
    var digits = abs < 10 ? 5 : (abs < 100 ? 4 : 2);
    return String(Number(val.toFixed(digits)));
  }
  if (typeof val === "string") {
    var trimmed = val.trim();
    return trimmed.length > 36 ? (trimmed.slice(0, 35) + "…") : trimmed;
  }
  return "";
}

function renderWorkflowMetricsStripHtml(metrics) {
  if (!metrics || typeof metrics !== "object" || Array.isArray(metrics)) return "";
  var keys = Object.keys(metrics);
  if (!keys.length) return "";
  var pills = [];
  for (var i = 0; i < keys.length; i += 1) {
    var k = keys[i];
    var formatted = formatWorkflowMetricValue(metrics[k]);
    if (!formatted) continue;
    pills.push(
      '<span class="wf-metric-chip">' +
        '<span class="wf-metric-key">' + escapeHtml(k) + '</span>' +
        '<span class="wf-metric-val exo-num">' + escapeHtml(formatted) + '</span>' +
      '</span>'
    );
    if (pills.length >= 10) break;
  }
  if (!pills.length) return "";
  return '<div class="wf-metrics-strip">' + pills.join("") + '</div>';
}

function renderWorkflowStepRailHtml(steps, status, currentRound) {
  var list = Array.isArray(steps) ? steps.filter(Boolean) : [];
  if (!list.length) return "";
  var st = String(status || "").trim().toLowerCase();
  var roundNum = Number(currentRound != null ? currentRound : 0);
  var isWaiting = st === "waiting_human" || st === "waiting_gate" || st === "needs_human";
  var isCompleted = st === "completed" || st === "done" || st === "finished";
  var isRunning = st === "running" || st === "active" || st === "in_progress";

  var gateIdx = -1;
  if (isWaiting) {
    var gateIndices = [];
    for (var gi = 0; gi < list.length; gi += 1) {
      if (isWorkflowHumanGateStep(list[gi])) gateIndices.push(gi);
    }
    if (gateIndices.length > 0) {
      gateIdx = (roundNum >= 1 && gateIndices.length > 1)
        ? gateIndices[gateIndices.length - 1]
        : gateIndices[0];
    } else {
      gateIdx = list.length - 1;
    }
  }

  var nodesHtml = [];
  for (var i = 0; i < list.length; i += 1) {
    var step = list[i];
    var stepState = "";
    var explicitSt = String(step.status || "").trim().toLowerCase();
    if (isCompleted || explicitSt === "done" || explicitSt === "completed") {
      stepState = "is-done-step";
    } else if (isWaiting) {
      if (i === gateIdx) stepState = "is-waiting-step";
      else if (i < gateIdx) stepState = "is-done-step";
    } else if (isRunning) {
      if (explicitSt === "running" || explicitSt === "active") stepState = "is-active-step";
      else if (i === 0 && !list.some(function (x) { return x && (x.status === "running" || x.status === "active"); })) {
        stepState = "is-active-step";
      }
    }
    var kindLabel = formatWorkflowStepKindLabel(step.kind);
    var kindCls = isWorkflowHumanGateStep(step) ? "is-gate-kind" : "";
    nodesHtml.push(
      '<div class="wf-step-node ' + stepState + '">' +
        '<span class="wf-step-num exo-num">' + (i + 1) + '</span>' +
        '<span class="wf-step-info">' +
          '<span class="wf-step-title">' + escapeHtml(step.title || step.id || ("步骤 " + (i + 1))) + '</span>' +
          '<span class="wf-step-kind ' + kindCls + '">' + escapeHtml(kindLabel) + '</span>' +
        '</span>' +
      '</div>'
    );
  }
  return '<div class="wf-step-rail" role="list" aria-label="工作流步骤">' + nodesHtml.join("") + '</div>';
}

function getWorkflowFileShortName(rawPath) {
  var s = String(rawPath || "").trim().replace(/[\\/]+$/, "");
  if (!s) return "";
  var parts = s.split(/[\\/]/).filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1] : s;
}

var WF_OPENABLE_FILE_EXT_RE = /\.(?:mnova|cdxml|cdx|pdf|png|jpe?g|webp|svg|html?|md|txt|json|csv|tsv|xlsx?|docx?|pptx?|sdf|mol|cif|xyz)$/i;
var WF_BLOCKED_EXEC_EXT_RE = /\.(?:exe|msi|msp|msu|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|scr|com|pif|hta|lnk|url|reg|inf|cpl|sh|bash|zsh|ksh|csh|command|app|py|pyw|rb|pl|php|jar|jnlp|dll|ocx|sys|drv|so|dylib)$/i;

function normalizeSafeWorkflowRelPath(rawPath) {
  var s = String(rawPath || "").trim().replace(/^\x60+|\x60+$/g, "").trim();
  if (!s || /[\x00-\x1f\x7f]/.test(s)) return "";
  if (/^[A-Za-z]:/.test(s) || s.indexOf("://") >= 0 || s.indexOf(":") >= 0) return "";
  if (/^[/\\]/.test(s)) return "";
  var normalized = s.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\.\//, "");
  var segs = normalized.split("/");
  for (var i = 0; i < segs.length; i += 1) {
    if (!segs[i] || segs[i] === "..") return "";
  }
  if (!WF_OPENABLE_FILE_EXT_RE.test(normalized) || WF_BLOCKED_EXEC_EXT_RE.test(normalized)) return "";
  return normalized;
}

function collectWorkflowTextFileMatches(text) {
  var src = String(text || "");
  if (!src) return [];
  var out = [];
  var re = /(?:^|[^A-Za-z0-9_.:/\\-])(\x60?)([A-Za-z0-9_.-]+(?:[/\\][A-Za-z0-9_.-]+)+\.(?:mnova|cdxml|cdx|pdf|png|jpe?g|webp|svg|html?|md|txt|json|csv|tsv|xlsx?|docx?|pptx?|sdf|mol|cif|xyz))\1(?=$|[^A-Za-z0-9_./\\-])/gi;
  var m;
  while ((m = re.exec(src)) !== null) {
    var tokenStart = m.index + (m[0].length - m[2].length - (m[1] ? m[1].length * 2 : 0));
    var prefix = src.slice(Math.max(0, tokenStart - 12), tokenStart);
    if (/(?:https?|ftp|file):\/\/$/i.test(prefix) || /:\/\/[^\s]*$/.test(prefix) || /[A-Za-z]:[/\\]$/.test(prefix)) {
      continue;
    }
    var safeRel = normalizeSafeWorkflowRelPath(m[2]);
    if (!safeRel) continue;
    var firstSeg = safeRel.split("/")[0] || "";
    if (/^[a-z0-9-]+\.(?:com|org|net|io|dev|cn|edu|gov|ai|app)$/i.test(firstSeg)) continue;
    out.push({
      start: tokenStart,
      end: tokenStart + m[2].length + (m[1] ? m[1].length * 2 : 0),
      relPath: safeRel
    });
  }
  return out;
}

function extractWorkflowReferencedFiles(run, def) {
  if (!run || typeof run !== "object") return [];
  var out = [];
  var seen = {};
  var pushPath = function (raw) {
    var clean = normalizeSafeWorkflowRelPath(raw);
    if (!clean) return;
    var key = clean.toLowerCase();
    if (seen[key]) return;
    seen[key] = true;
    out.push(clean);
  };
  var scanText = function (txt) {
    var hits = collectWorkflowTextFileMatches(txt);
    for (var i = 0; i < hits.length; i += 1) pushPath(hits[i].relPath);
  };

  if (run.pendingGate && typeof run.pendingGate.question === "string") {
    scanText(run.pendingGate.question);
  }
  if (Array.isArray(run.rounds)) {
    for (var r = run.rounds.length - 1; r >= 0; r -= 1) {
      var rd = run.rounds[r];
      if (rd && typeof rd.summary === "string") scanText(rd.summary);
    }
  }
  if (Array.isArray(run.targetFiles)) {
    for (var t = 0; t < run.targetFiles.length; t += 1) pushPath(run.targetFiles[t]);
  }
  if (def && Array.isArray(def.targetFiles)) {
    for (var dt = 0; dt < def.targetFiles.length; dt += 1) pushPath(def.targetFiles[dt]);
  }
  // Drop shorter paths that are trailing path-segment suffixes of a more specific nested path
  // (e.g. drop keep.json when jobs/demo-3p35/keep.json is already present).
  var lowerList = out.map(function (p) { return p.toLowerCase(); });
  var deduped = [];
  for (var di = 0; di < out.length; di += 1) {
    var cand = lowerList[di];
    var shadowed = false;
    for (var dj = 0; dj < lowerList.length; dj += 1) {
      if (di === dj) continue;
      var other = lowerList[dj];
      if (other.length > cand.length && other.endsWith("/" + cand)) {
        shadowed = true;
        break;
      }
    }
    if (!shadowed) deduped.push(out[di]);
  }
  return deduped;
}

function buildWorkflowQuickFileLabelMap(relPaths) {
  var counts = {};
  var list = Array.isArray(relPaths) ? relPaths : [];
  for (var i = 0; i < list.length; i += 1) {
    var base = getWorkflowFileShortName(list[i]).toLowerCase();
    counts[base] = (counts[base] || 0) + 1;
  }
  var labels = {};
  for (var j = 0; j < list.length; j += 1) {
    var p = list[j];
    var shortName = getWorkflowFileShortName(p);
    if (counts[shortName.toLowerCase()] > 1) {
      var parts = p.split("/").filter(Boolean);
      labels[p] = parts.length >= 2 ? (parts[parts.length - 2] + "/" + shortName) : shortName;
    } else {
      labels[p] = shortName;
    }
  }
  return labels;
}

function escapeRegExpLiteral(str) {
  return String(str || "").replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
}

function renderWorkflowGateQuestionHtml(questionText, wsDir, previewVer, previewLabel) {
  var src = String(questionText || "")
    .replace(/\\r\\n|\\n/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/^workflow:[a-z0-9_.-]+\s*(?:[:：]\s*)?/i, "");
  if (!src) return "";
  var escapeWithBr = function (chunk) {
    return escapeHtml(chunk).replace(/\n/g, "<br />");
  };
  var ws = String(wsDir || "").trim();
  var ver = String(previewVer || "").trim();
  var pLabel = String(previewLabel || "").trim();
  var tokens = [];

  if (ws) {
    var fileHits = collectWorkflowTextFileMatches(src);
    for (var fi = 0; fi < fileHits.length; fi += 1) {
      tokens.push({
        start: fileHits[fi].start,
        end: fileHits[fi].end,
        kind: "file",
        relPath: fileHits[fi].relPath
      });
    }
  }

  var addPreviewHits = function (regex) {
    var pm;
    while ((pm = regex.exec(src)) !== null) {
      var wrapLen = pm[1] ? pm[1].length : 0;
      var verStr = pm[2];
      var tokStart = pm.index + (pm[0].length - verStr.length - wrapLen * 2);
      var tokEnd = tokStart + verStr.length + wrapLen * 2;
      tokens.push({
        start: tokStart,
        end: tokEnd,
        kind: "preview",
        versionId: verStr
      });
    }
  };

  if (ver && /^[A-Za-z0-9][A-Za-z0-9_.-]{1,80}$/.test(ver)) {
    addPreviewHits(new RegExp("(?:^|[^A-Za-z0-9_./\\\\-])(\\x60?)(" + escapeRegExpLiteral(ver) + ")\\1(?=$|[^A-Za-z0-9_./\\\\-])", "g"));
  }
  addPreviewHits(/(?:^|[^A-Za-z0-9_./\\-])(\x60?)(r\d+-[a-z0-9]{4,}(?:-[a-z0-9]{3,})+)\1(?=$|[^A-Za-z0-9_./\\-])/gi);

  if (tokens.length === 0) return escapeWithBr(src);

  tokens.sort(function (a, b) {
    if (a.start !== b.start) return a.start - b.start;
    return (b.end - b.start) - (a.end - a.start);
  });

  var out = [];
  var cursor = 0;
  for (var ti = 0; ti < tokens.length; ti += 1) {
    var tok = tokens[ti];
    if (tok.start < cursor) continue;
    if (tok.start > cursor) out.push(escapeWithBr(src.slice(cursor, tok.start)));
    if (tok.kind === "file") {
      var fShort = getWorkflowFileShortName(tok.relPath);
      out.push(
        '<button type="button" class="wf-inline-chip wf-inline-file" data-wf-open-file-ws="' + escapeHtml(ws) + '" data-wf-open-file-path="' + escapeHtml(tok.relPath) + '" title="点击用默认程序打开：' + escapeHtml(tok.relPath) + '">' +
          '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
          '<span>' + escapeHtml(fShort) + '</span>' +
        '</button>'
      );
    } else {
      var vLabel = (ver && tok.versionId === ver && pLabel) ? pLabel : ("预览 " + tok.versionId);
      out.push(
        '<button type="button" class="wf-inline-chip wf-inline-preview" data-wf-split-preview-ws="' + escapeHtml(ws) + '" data-wf-split-preview-ver="' + escapeHtml(tok.versionId) + '" data-wf-split-preview-label="' + escapeHtml(vLabel) + '" title="点击在右侧边看边确认（版本：' + escapeHtml(tok.versionId) + '）">' +
          '<svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>' +
          '<span>' + escapeHtml(tok.versionId) + '</span>' +
        '</button>'
      );
    }
    cursor = tok.end;
  }
  if (cursor < src.length) out.push(escapeWithBr(src.slice(cursor)));
  return out.join("");
}

function getWorkflowRunStatusRank(status) {
  var s = String(status || "").trim().toLowerCase();
  if (s === "waiting_human" || s === "waiting_gate" || s === "needs_human") return 0;
  if (s === "running" || s === "active" || s === "in_progress") return 1;
  if (s === "completed" || s === "done" || s === "finished") return 2;
  return 3;
}

function parseWorkflowTs(iso) {
  if (!iso) return 0;
  var ms = Date.parse(iso);
  return isFinite(ms) ? ms : 0;
}

function renderWorkflowRunCardHtml(run, defById, curWs) {
  var runId = String(run.runId || "");
  var wfId = String(run.workflowId || "");
  var def = defById[wfId] || null;
  var wsDir = String(run.workspaceDir || "");
  var isCurWs = run.inCurrentWorkspace === true || Boolean(wsDir && curWs && sameWorkspace(wsDir, curWs));
  var wsLabel = cleanHumanWorkspaceName(run.workspaceName || run.projectName, wsDir);
  var stMeta = formatWorkflowStatusMeta(run.status);
  var stLow = String(run.status || "").trim().toLowerCase();
  var isWaiting = stLow === "waiting_human" || stLow === "waiting_gate" || stLow === "needs_human";
  var isCompleted = stLow === "completed" || stLow === "done" || stLow === "finished";
  var curRound = Number(run.currentRound != null ? run.currentRound : 0);
  var maxRounds = Number(run.maxRounds || (def && def.maxRounds) || 0);
  var roundText = maxRounds > 0 ? ("第 " + curRound + " / " + maxRounds + " 轮") : ("第 " + curRound + " 轮");

  var steps = (Array.isArray(run.steps) && run.steps.length > 0)
    ? run.steps
    : ((def && Array.isArray(def.steps)) ? def.steps : []);
  var stepRailHtml = renderWorkflowStepRailHtml(steps, run.status, curRound);

  var rounds = Array.isArray(run.rounds) ? run.rounds.filter(Boolean) : [];
  var snapshots = Array.isArray(run.snapshots) ? run.snapshots.filter(Boolean) : [];
  var latestMetrics = null;
  for (var ri = rounds.length - 1; ri >= 0; ri -= 1) {
    if (rounds[ri] && rounds[ri].metrics && typeof rounds[ri].metrics === "object" && Object.keys(rounds[ri].metrics).length > 0) {
      latestMetrics = rounds[ri].metrics;
      break;
    }
  }
  if (!latestMetrics && run.metrics && typeof run.metrics === "object") latestMetrics = run.metrics;
  var metricsHtml = renderWorkflowMetricsStripHtml(latestMetrics);

  var pendingKey = String(state.workflowPendingActionKey || "");
  var gateBusy = pendingKey === ("gate:" + runId);
  var concludeBusy = pendingKey === ("conclude:" + runId);
  var anyBusy = Boolean(pendingKey);

  // Preview & conclude row
  var runTitleText = run.title || (def && def.title) || wfId || "本轮预览";
  var splitPreviewVer = String((run.pendingGate && run.pendingGate.artifactVersion) || run.previewVersionId || "").trim();
  var splitPreviewLabel = String(run.previewLabel || runTitleText || "侧面预览").trim();
  var actionChips = [];
  if (run.previewVersionId || splitPreviewVer || wsDir) {
    var prevSub = run.previewLabel ? ('<span class="wf-preview-sub">' + escapeHtml(run.previewLabel) + '</span>') : '';
    actionChips.push(
      '<button type="button" class="btn-mini primary wf-split-preview-btn" data-wf-split-preview-ws="' + escapeHtml(wsDir) + '" data-wf-split-preview-ver="' + escapeHtml(splitPreviewVer) + '" data-wf-split-preview-label="' + escapeHtml(splitPreviewLabel) + '" title="在右侧分屏打开本轮预览画廊，左侧留在原地确认">' +
        '<svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M12 4v16"/></svg>' +
        '<span>边看边确认</span>' +
        prevSub +
      '</button>'
    );
    actionChips.push(
      '<button type="button" class="btn-mini wf-preview-btn" data-wf-open-preview-ws="' + escapeHtml(wsDir) + '" data-wf-open-preview-ver="' + escapeHtml(splitPreviewVer) + '" title="切到主视图全屏查看本轮画廊">' +
        '<svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="14" rx="2"/><path d="m8 14 2.5-2.5L13 14l3-3 3 3"/><circle cx="8.5" cy="8.5" r="1.2"/></svg>' +
        '<span>全屏看画廊</span>' +
      '</button>'
    );
  }
  if (isCompleted) {
    if (run.concludedAt) {
      var memTip = run.memoryPath ? ("已归档至：" + run.memoryPath) : ("归档时间：" + formatTime(run.concludedAt));
      actionChips.push(
        '<span class="pill-chip ok" title="' + escapeHtml(memTip) + '">已归档到长期记忆</span>'
      );
    } else {
      actionChips.push(
        '<button type="button" class="btn-mini primary" data-wf-conclude-run="' + escapeHtml(runId) + '" data-wf-ws="' + escapeHtml(wsDir) + '"' + (anyBusy ? ' disabled' : '') + '>' +
          (concludeBusy ? '归档中…' : '归档结论到记忆') +
        '</button>'
      );
    }
  }
  var linksRowHtml = actionChips.length > 0
    ? '<div class="wf-run-links">' + actionChips.join("") + '</div>'
    : '';

  // Compact local referenced files quick-open strip
  var quickFilesHtml = "";
  if (wsDir) {
    var refFiles = extractWorkflowReferencedFiles(run, def).slice(0, 5);
    if (refFiles.length > 0) {
      var fileLabels = buildWorkflowQuickFileLabelMap(refFiles);
      var qPills = refFiles.map(function (relPath) {
        var displayName = fileLabels[relPath] || getWorkflowFileShortName(relPath);
        return '<span class="wf-qfile-pill">' +
          '<button type="button" class="wf-qfile-open" data-wf-open-file-ws="' + escapeHtml(wsDir) + '" data-wf-open-file-path="' + escapeHtml(relPath) + '" title="用默认软件打开：' + escapeHtml(relPath) + '">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
            '<span>打开 ' + escapeHtml(displayName) + '</span>' +
          '</button>' +
          '<button type="button" class="wf-qfile-reveal" data-wf-open-file-ws="' + escapeHtml(wsDir) + '" data-wf-open-file-path="' + escapeHtml(relPath) + '" data-wf-open-file-reveal="1" title="在文件夹中定位：' + escapeHtml(relPath) + '" aria-label="在文件夹中定位 ' + escapeHtml(displayName) + '">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>' +
          '</button>' +
        '</span>';
      }).join("");
      quickFilesHtml = '<div class="wf-quick-files" aria-label="快捷打开本轮相关文件">' + qPills + '</div>';
    }
  }

  // Inline Human Gate panel
  var gateHtml = "";
  if (isWaiting && run.pendingGate && typeof run.pendingGate === "object") {
    var gate = run.pendingGate;
    var gatePreviewVer = String(gate.artifactVersion || splitPreviewVer || "").trim();
    var rawOpts = Array.isArray(gate.options) && gate.options.length > 0
      ? gate.options
      : ["通过并完成", "继续下一轮", "回退上一轮"];
    var savedFeedback = (state.workflowFeedbackDrafts && typeof state.workflowFeedbackDrafts[runId] === "string")
      ? state.workflowFeedbackDrafts[runId] : "";
    var gateBtnsHtml = rawOpts.map(function (opt) {
      var optLabel = typeof opt === "string" ? opt.trim() : String((opt && (opt.label || opt.text || opt.value)) || "").trim();
      if (!optLabel) return "";
      var classified = classifyWorkflowGateOption(optLabel);
      return '<button type="button" class="' + classified.btnCls + '" data-wf-gate-submit="' + escapeHtml(runId) + '" data-wf-ws="' + escapeHtml(wsDir) + '" data-wf-decision="' + escapeHtml(classified.decision) + '" data-wf-opt="' + escapeHtml(optLabel) + '"' + (anyBusy ? ' disabled' : '') + '>' +
        escapeHtml(gateBusy ? '提交中…' : optLabel) +
      '</button>';
    }).filter(Boolean).join("");
    gateHtml =
      '<div class="wf-gate-box" data-wf-gate-run="' + escapeHtml(runId) + '">' +
        '<div class="wf-gate-head">' +
          '<div class="wf-gate-head-left">' +
            '<span class="status-dot amber"></span>' +
            '<span class="wf-gate-kicker">等你确认</span>' +
            (gate.round != null ? '<span class="pill-chip amber">第 ' + escapeHtml(String(gate.round)) + ' 轮确认</span>' : '') +
            (gate.artifactVersion
              ? '<button type="button" class="pill-chip wf-gate-preview-pill" data-wf-split-preview-ws="' + escapeHtml(wsDir) + '" data-wf-split-preview-ver="' + escapeHtml(String(gate.artifactVersion)) + '" data-wf-split-preview-label="' + escapeHtml(splitPreviewLabel) + '" title="点击在右侧边看边确认本轮图集（版本：' + escapeHtml(String(gate.artifactVersion)) + '）">已附本轮预览</button>'
              : '') +
          '</div>' +
          (gate.askedAt ? '<span class="exo-num wf-muted-time">' + escapeHtml(formatTime(gate.askedAt)) + '</span>' : '') +
        '</div>' +
        '<div class="wf-gate-question">' + renderWorkflowGateQuestionHtml(gate.question || "请核对本轮产物并决定下一步方向。", wsDir, gatePreviewVer, splitPreviewLabel) + '</div>' +
        '<div class="wf-gate-input-row">' +
          '<input type="text" class="exo-input wf-gate-input" data-wf-feedback-input="' + escapeHtml(runId) + '" data-wf-ws="' + escapeHtml(wsDir) + '" value="' + escapeHtml(savedFeedback) + '" placeholder="输入你的修改意见，回车或点右侧按钮直接按意见重做…" autocomplete="off"' + (gateBusy ? ' disabled' : '') + ' />' +
          '<button type="button" class="btn-mini primary wf-gate-custom-btn" data-wf-gate-custom-submit="' + escapeHtml(runId) + '" data-wf-ws="' + escapeHtml(wsDir) + '"' + (anyBusy ? ' disabled' : '') + '>' + (gateBusy ? '提交中…' : '按意见重做') + '</button>' +
        '</div>' +
        '<div class="wf-gate-actions">' + gateBtnsHtml + '</div>' +
        (state.workflowGateConfirm && state.workflowGateConfirm[runId]
          ? (function (cf) {
              var isVer = cf.kind === "versionChanged";
              var msg = isVer
                ? "目标文件在等待确认期间有新改动，为防误判已暂停提交。核对最新文件后，点右侧按当前新版继续提交。"
                : "本轮之前已有确认记录，确认改用刚才的新意见覆盖吗？";
              var okLabel = isVer ? "确认新版并继续提交" : "覆盖原决定并提交";
              return '<div class="wf-gate-confirm-bar" data-wf-gate-confirm-bar="' + escapeHtml(runId) + '">' +
                '<div class="wf-gate-confirm-copy">' + escapeHtml(msg) + '</div>' +
                '<div class="wf-gate-confirm-btns">' +
                  '<button type="button" class="btn-mini primary" data-wf-gate-confirm-submit="' + escapeHtml(runId) + '"' + (anyBusy ? ' disabled' : '') + '>' + escapeHtml(gateBusy ? '提交中…' : okLabel) + '</button>' +
                  '<button type="button" class="btn-mini" data-wf-gate-confirm-cancel="' + escapeHtml(runId) + '"' + (anyBusy ? ' disabled' : '') + '>取消</button>' +
                '</div>' +
              '</div>';
            })(state.workflowGateConfirm[runId])
          : '') +
      '</div>';
  }

  var lastFbHtml = run.lastHumanFeedback
    ? '<div class="wf-last-feedback"><span class="wf-last-feedback-lbl">上次意见：</span><span>' + escapeHtml(run.lastHumanFeedback) + '</span></div>'
    : '';

  var wakeupHtml = "";
  if (run.lastWakeup && typeof run.lastWakeup === "object" && run.lastWakeup.attempted) {
    var wk = run.lastWakeup;
    var wkTimeHtml = wk.at ? ('<span class="exo-num wf-muted-time">' + escapeHtml(formatTime(wk.at)) + '</span>') : '';
    if (wk.ok) {
      var wkTarget = String(wk.title || wk.hostId || "关联对话").trim();
      wakeupHtml =
        '<div class="wf-wakeup-note is-ok">' +
          '<span class="status-dot" aria-hidden="true"></span>' +
          '<span class="wf-wakeup-text">已自动唤醒对应会话：' + escapeHtml(wkTarget) + '</span>' +
          wkTimeHtml +
        '</div>';
    } else {
      wakeupHtml =
        '<div class="wf-wakeup-note is-warn">' +
          '<span class="status-dot amber" aria-hidden="true"></span>' +
          '<span class="wf-wakeup-text">已保存决定，暂未自动匹配到对应会话（请前往原对话窗口继续）</span>' +
          wkTimeHtml +
        '</div>';
    }
  }

  // Historical rounds & rollback snapshots collapsible drawer
  var roundsFoldHtml = "";
  if (rounds.length > 0 || snapshots.length > 0) {
    var snapByRound = {};
    for (var si = 0; si < snapshots.length; si += 1) {
      var sn = snapshots[si];
      if (sn && sn.round != null) snapByRound[String(sn.round)] = sn;
    }
    var roundMap = {};
    var roundNumbers = [];
    for (var rj = 0; rj < rounds.length; rj += 1) {
      var rd = rounds[rj];
      var rNum = Number(rd.round != null ? rd.round : (rj + 1));
      var rKey = String(rNum);
      roundMap[rKey] = rd;
      if (roundNumbers.indexOf(rNum) < 0) roundNumbers.push(rNum);
    }
    for (var sk = 0; sk < snapshots.length; sk += 1) {
      var sItem = snapshots[sk];
      var sNum = Number(sItem.round);
      if (isFinite(sNum) && roundNumbers.indexOf(sNum) < 0) roundNumbers.push(sNum);
    }
    roundNumbers.sort(function (a, b) { return b - a; });

    var historyRowsHtml = roundNumbers.map(function (num) {
      var k = String(num);
      var rdObj = roundMap[k] || null;
      var snObj = snapByRound[k] || null;
      var snapTag = (snObj && snObj.tag) || (rdObj && rdObj.snapshotTag) || "";
      var snapLabel = (snObj && snObj.label) || (num === 0 ? "初始基线快照" : "");
      var rdSummary = (rdObj && rdObj.summary) || snapLabel || ("第 " + num + " 轮记录");
      var rdTime = (rdObj && rdObj.createdAt) || (snObj && snObj.createdAt) || "";
      var confirmKey = runId + "::" + k;
      var isConfirming = state.workflowConfirmRollbackKey === confirmKey;
      var isRolling = pendingKey === ("rollback:" + confirmKey);
      var canRollback = Boolean(snObj || snapTag || num >= 0);

      var rbHtml = "";
      if (canRollback) {
        if (isConfirming) {
          rbHtml =
            '<span class="wf-rb-confirm-group">' +
              '<button type="button" class="btn-mini btn-danger-soft" data-wf-rollback-confirm="' + escapeHtml(runId) + '" data-wf-ws="' + escapeHtml(wsDir) + '" data-wf-round="' + escapeHtml(k) + '"' + (anyBusy ? ' disabled' : '') + '>' + (isRolling ? '回退中…' : ('确认回退到第 ' + num + ' 轮')) + '</button>' +
              '<button type="button" class="btn-mini" data-wf-rollback-cancel="1"' + (anyBusy ? ' disabled' : '') + '>取消</button>' +
            '</span>';
        } else {
          rbHtml =
            '<button type="button" class="btn-mini" data-wf-rollback-ask="' + escapeHtml(confirmKey) + '"' + (anyBusy ? ' disabled' : '') + '>' + (isRolling ? '回退中…' : '回退到此版') + '</button>';
        }
      }

      return '<div class="wf-round-row' + (rdObj && rdObj.rolledBack ? ' is-rolled-back' : '') + '">' +
        '<div class="wf-round-main">' +
          '<div class="wf-round-meta">' +
            '<span class="wf-round-idx exo-num">第 ' + num + ' 轮</span>' +
            (snapTag ? '<span class="pill-chip exo-mono">' + escapeHtml(snapTag) + '</span>' : '') +
            (rdObj && rdObj.rolledBack ? '<span class="pill-chip amber">已回退</span>' : '') +
            (rdTime ? '<span class="exo-num wf-muted-time">' + escapeHtml(formatTime(rdTime)) + '</span>' : '') +
          '</div>' +
          '<div class="wf-round-summary">' + escapeHtml(rdSummary) + '</div>' +
          (rdObj && rdObj.metrics ? renderWorkflowMetricsStripHtml(rdObj.metrics) : '') +
        '</div>' +
        '<div class="wf-round-actions">' + rbHtml + '</div>' +
      '</div>';
    }).join("");

    var isOpen = Boolean(state.workflowExpandedRounds && state.workflowExpandedRounds[runId]);
    roundsFoldHtml =
      '<details class="wf-rounds-fold" data-wf-rounds-run="' + escapeHtml(runId) + '"' + (isOpen ? ' open' : '') + '>' +
        '<summary class="wf-rounds-summary">' +
          '<span>历史轮次与快照（' + rounds.length + ' 轮' + (snapshots.length > 0 ? (' · ' + snapshots.length + ' 个快照') : '') + '）</span>' +
          '<span class="wf-rounds-fold-hint">展开查看或回退</span>' +
        '</summary>' +
        '<div class="wf-rounds-list">' + historyRowsHtml + '</div>' +
      '</details>';
  }

  return '<article class="wf-run-card ' + stMeta.cardCls + '" data-wf-run-id="' + escapeHtml(runId) + '">' +
    '<div class="wf-run-head">' +
      '<div class="wf-run-head-left">' +
        '<h3 class="wf-run-title">' + escapeHtml(run.title || (def && def.title) || wfId || "未命名工作流") + '</h3>' +
        (wsLabel ? '<span class="pill-chip">' + escapeHtml(wsLabel) + '</span>' : '') +
        (isCurWs ? '<span class="pill-chip teal">当前项目</span>' : '') +
        (run.domain ? '<span class="pill-chip">' + escapeHtml(run.domain) + '</span>' : '') +
      '</div>' +
      '<div class="wf-run-head-right">' +
        '<span class="pill-chip ' + stMeta.cls + '">' +
          (stMeta.pulse ? '<span class="status-dot pulse" style="width:6px;height:6px"></span>' : '') +
          '<span>' + escapeHtml(stMeta.label) + '</span>' +
        '</span>' +
        '<span class="wf-round-pill exo-num">' + escapeHtml(roundText) + '</span>' +
      '</div>' +
    '</div>' +
    (run.goal ? '<div class="wf-run-goal"><span class="wf-goal-lbl">本轮目标</span><span>' + escapeHtml(run.goal) + '</span></div>' : '') +
    stepRailHtml +
    metricsHtml +
    linksRowHtml +
    quickFilesHtml +
    gateHtml +
    lastFbHtml +
    wakeupHtml +
    roundsFoldHtml +
  '</article>';
}

function renderWorkflowDefCardHtml(def, relatedRuns, curWs, defById) {
  var defId = String(def.id || "");
  var defsMap = (defById && typeof defById === "object") ? defById : {};
  var relRuns = Array.isArray(relatedRuns) ? relatedRuns : [];
  var steps = Array.isArray(def.steps) ? def.steps.filter(Boolean) : [];
  var targetFiles = Array.isArray(def.targetFiles) ? def.targetFiles.filter(Boolean) : [];
  var isStartOpen = state.workflowStartOpenId === defId;
  var isBranchOpen = state.workflowBranchOpenId === defId;
  var pendingKey = String(state.workflowPendingActionKey || "");
  var startBusy = pendingKey === ("start:" + defId);
  var branchBusy = pendingKey === ("branch:" + defId);
  var anyBusy = Boolean(pendingKey);

  // Branch inheritance metadata & plain-language diff summary
  var extendsId = String(def.extends || "").trim();
  var parentLabel = extendsId
    ? String(def.baseTitle || (defsMap[extendsId] && defsMap[extendsId].title) || extendsId).trim()
    : "";
  var branchDiff = (def.branchDiff && typeof def.branchDiff === "object") ? def.branchDiff : null;
  var overriddenStepIds = (branchDiff && Array.isArray(branchDiff.overriddenStepIds)) ? branchDiff.overriddenStepIds.filter(Boolean) : [];
  var insertedStepIds = (branchDiff && Array.isArray(branchDiff.insertedStepIds)) ? branchDiff.insertedStepIds.filter(Boolean) : [];
  var removedStepIds = (branchDiff && Array.isArray(branchDiff.removedStepIds)) ? branchDiff.removedStepIds.filter(Boolean) : [];
  var overriddenStepMap = {};
  for (var oi = 0; oi < overriddenStepIds.length; oi += 1) overriddenStepMap[String(overriddenStepIds[oi])] = true;
  var insertedStepMap = {};
  for (var ii = 0; ii < insertedStepIds.length; ii += 1) insertedStepMap[String(insertedStepIds[ii])] = true;

  var branchDiffBarHtml = "";
  if (extendsId) {
    var diffChips = [];
    if (overriddenStepIds.length > 0) {
      diffChips.push('<span class="wf-branch-diff-chip">微调 ' + overriddenStepIds.length + ' 步</span>');
    }
    if (insertedStepIds.length > 0) {
      diffChips.push('<span class="wf-branch-diff-chip">新增 ' + insertedStepIds.length + ' 步</span>');
    }
    if (removedStepIds.length > 0) {
      diffChips.push('<span class="wf-branch-diff-chip">删减 ' + removedStepIds.length + ' 步</span>');
    }
    if (branchDiff && branchDiff.changedTargetFiles) {
      diffChips.push('<span class="wf-branch-diff-chip">改了目标文件</span>');
    }
    if (branchDiff && branchDiff.changedStopRule) {
      diffChips.push('<span class="wf-branch-diff-chip">改了完成标准</span>');
    }
    var branchNotesText = String(def.branchNotes || "").trim();
    if (diffChips.length > 0 || branchNotesText) {
      branchDiffBarHtml =
        '<div class="wf-branch-diff-bar">' +
          (diffChips.length > 0 ? ('<div class="wf-branch-diff-chips">' + diffChips.join("") + '</div>') : '') +
          (branchNotesText ? ('<div class="wf-branch-note-text">' + escapeHtml(branchNotesText) + '</div>') : '') +
        '</div>';
    }
  }

  // Resolve preferred target workspace for starting a new run
  var inferredWs = curWs || "";
  if (!inferredWs && def.workspaceDir) inferredWs = String(def.workspaceDir);
  if (!inferredWs && relRuns.length > 0 && relRuns[0].workspaceDir) {
    inferredWs = String(relRuns[0].workspaceDir);
  }
  var inferredWsLabel = inferredWs ? cleanHumanWorkspaceName("", inferredWs) : "当前默认工作区";

  var filesHtml = "";
  if (targetFiles.length > 0) {
    var shownFiles = targetFiles.slice(0, 4).map(function (fp) {
      return '<span class="wf-file-chip exo-mono" title="' + escapeHtml(fp) + '">' + escapeHtml(getWorkflowFileShortName(fp)) + '</span>';
    });
    if (targetFiles.length > 4) {
      shownFiles.push('<span class="wf-file-chip">+' + (targetFiles.length - 4) + '</span>');
    }
    filesHtml = '<div class="wf-def-files">' + shownFiles.join("") + '</div>';
  }

  var stepPreviewHtml = steps.length > 0
    ? '<div class="wf-def-steps">' + steps.map(function (s, idx) {
        var sId = String((s && s.id) || "");
        var isIns = Boolean(sId && insertedStepMap[sId]);
        var isOvr = Boolean(sId && overriddenStepMap[sId]);
        var isBr = isIns || isOvr;
        var tipAttr = isIns ? ' title="本分支新增步骤"' : (isOvr ? ' title="本分支微调步骤"' : '');
        return '<span class="wf-def-step-pill' + (isWorkflowHumanGateStep(s) ? ' is-gate' : '') + (isBr ? ' is-branched' : '') + '"' + tipAttr + '>' +
          '<span class="exo-num">' + (idx + 1) + '.</span> ' + escapeHtml(s.title || s.id || ("步骤 " + (idx + 1))) +
        '</span>';
      }).join('<span class="wf-def-step-arrow" aria-hidden="true">&#8594;</span>') + '</div>'
    : '';

  var stopRuleHtml = "";
  if (def.stopRule && typeof def.stopRule === "object") {
    var srText = def.stopRule.description
      ? String(def.stopRule.description).trim()
      : (def.stopRule.metricKey ? (String(def.stopRule.metricKey) + (def.stopRule.target != null ? (" → " + String(def.stopRule.target)) : "")) : "");
    if (srText) {
      stopRuleHtml = '<div class="wf-def-stop"><span class="wf-goal-lbl">完成标准</span><span>' + escapeHtml(srText) + '</span></div>';
    }
  }

  var draftGoal = (state.workflowGoalDrafts && typeof state.workflowGoalDrafts[defId] === "string")
    ? state.workflowGoalDrafts[defId] : "";
  var selectedLaunchHost = (state.workflowLaunchHostByDef && state.workflowLaunchHostByDef[defId]) || "antigravity";
  var startFormHtml = isStartOpen
    ? '<div class="wf-start-form" data-wf-start-form="' + escapeHtml(defId) + '">' +
        '<input type="text" class="exo-input wf-start-input" data-wf-start-goal="' + escapeHtml(defId) + '" value="' + escapeHtml(draftGoal) + '" placeholder="输入本轮目标，例如：处理最新样本并核对结果…" autocomplete="off"' + (startBusy ? ' disabled' : '') + ' />' +
        '<div class="wf-start-form-actions">' +
          '<button type="button" class="btn-mini primary" data-wf-start-submit="' + escapeHtml(defId) + '" data-wf-start-ws="' + escapeHtml(inferredWs) + '"' + (anyBusy ? ' disabled' : '') + '>' + (startBusy ? '启动中…' : '登记新一轮') + '</button>' +
          '<div class="wf-launch-group">' +
            '<select class="exo-select wf-host-select" data-wf-launch-host="' + escapeHtml(defId) + '" aria-label="选择唤起会话的 AI 软件"' + (startBusy ? ' disabled' : '') + '>' +
              '<option value="antigravity"' + (selectedLaunchHost === "antigravity" ? ' selected' : '') + '>反重力</option>' +
              '<option value="codex"' + (selectedLaunchHost === "codex" ? ' selected' : '') + '>Codex</option>' +
            '</select>' +
            '<button type="button" class="btn-mini" data-wf-launch-session="' + escapeHtml(defId) + '" data-wf-start-ws="' + escapeHtml(inferredWs) + '"' + (anyBusy ? ' disabled' : '') + ' title="打开对应 AI 的新实时会话，并自动填好工作流启动指令">唤起新会话直接开跑</button>' +
          '</div>' +
          '<button type="button" class="btn-mini" data-wf-start-cancel="1"' + (startBusy ? ' disabled' : '') + '>取消</button>' +
        '</div>' +
        '<div class="wf-start-form-hint">运行目录：' + escapeHtml(inferredWsLabel) + '</div>' +
      '</div>'
    : '';

  var bDraft = (state.workflowBranchDrafts && state.workflowBranchDrafts[defId] && typeof state.workflowBranchDrafts[defId] === "object")
    ? state.workflowBranchDrafts[defId]
    : {};
  var bTitleVal = typeof bDraft.title === "string" ? bDraft.title : "";
  var bNoteVal = typeof bDraft.branchNotes === "string" ? bDraft.branchNotes : "";
  var bStepIdVal = typeof bDraft.stepId === "string" ? bDraft.stepId : "";
  var bStepTitleVal = typeof bDraft.stepTitle === "string" ? bDraft.stepTitle : "";
  var branchStepRowHtml = "";
  if (steps.length > 0) {
    var stepOptsHtml = '<option value="">可选：顺手改写某一步标题…</option>' + steps.map(function (s, idx) {
      var optId = String((s && s.id) || ("step-" + (idx + 1)));
      var optText = (idx + 1) + ". " + String((s && (s.title || s.id)) || ("步骤 " + (idx + 1)));
      return '<option value="' + escapeHtml(optId) + '"' + (bStepIdVal === optId ? ' selected' : '') + '>' + escapeHtml(optText) + '</option>';
    }).join("");
    branchStepRowHtml =
      '<div class="wf-branch-step-row">' +
        '<select class="exo-select wf-branch-step-select" data-wf-branch-step="' + escapeHtml(defId) + '" aria-label="选择要改写标题的步骤"' + (branchBusy ? ' disabled' : '') + '>' +
          stepOptsHtml +
        '</select>' +
        '<input type="text" class="exo-input wf-branch-step-title" data-wf-branch-step-title="' + escapeHtml(defId) + '" value="' + escapeHtml(bStepTitleVal) + '" placeholder="输入该步骤的新标题（选填）" autocomplete="off"' + (branchBusy ? ' disabled' : '') + ' />' +
      '</div>';
  }
  var branchFormHtml = isBranchOpen
    ? '<div class="wf-branch-form" data-wf-branch-form="' + escapeHtml(defId) + '">' +
        '<input type="text" class="exo-input wf-branch-input" data-wf-branch-title="' + escapeHtml(defId) + '" value="' + escapeHtml(bTitleVal) + '" placeholder="新分支名称，例如：ChemSmith 重构验收流" autocomplete="off"' + (branchBusy ? ' disabled' : '') + ' />' +
        '<input type="text" class="exo-input wf-branch-input" data-wf-branch-note="' + escapeHtml(defId) + '" value="' + escapeHtml(bNoteVal) + '" placeholder="一句话说明相对原模板微调了什么（选填）" autocomplete="off"' + (branchBusy ? ' disabled' : '') + ' />' +
        branchStepRowHtml +
        '<div class="wf-start-form-actions">' +
          '<button type="button" class="btn-mini primary" data-wf-branch-submit="' + escapeHtml(defId) + '"' + (anyBusy ? ' disabled' : '') + '>' + (branchBusy ? '保存中…' : '保存微调分支') + '</button>' +
          '<button type="button" class="btn-mini" data-wf-branch-cancel="1"' + (branchBusy ? ' disabled' : '') + '>取消</button>' +
        '</div>' +
      '</div>'
    : '';

  return '<article class="wf-def-card" data-wf-def-id="' + escapeHtml(defId) + '">' +
    '<div class="wf-def-head">' +
      '<div class="wf-def-title-wrap">' +
        '<h3 class="wf-def-title">' + escapeHtml(def.title || defId || "未命名工作流") + '</h3>' +
        '<div class="wf-def-badges">' +
          (extendsId ? '<span class="pill-chip wf-branch-pill">派生自：' + escapeHtml(parentLabel) + '</span>' : '') +
          (def.domain ? '<span class="pill-chip">' + escapeHtml(def.domain) + '</span>' : '') +
          (def.maxRounds ? '<span class="pill-chip exo-num">最多 ' + escapeHtml(String(def.maxRounds)) + ' 轮</span>' : '') +
          (def.inCurrentWorkspace === true ? '<span class="pill-chip teal">当前项目</span>' : '') +
        '</div>' +
      '</div>' +
      '<div class="wf-def-head-actions">' +
        '<button type="button" class="btn-mini" data-wf-branch-toggle="' + escapeHtml(defId) + '"' + (anyBusy ? ' disabled' : '') + '>' + (isBranchOpen ? '收起' : '创建微调分支') + '</button>' +
        '<button type="button" class="btn-mini' + (isStartOpen ? '' : ' primary') + '" data-wf-start-toggle="' + escapeHtml(defId) + '"' + (anyBusy ? ' disabled' : '') + '>' + (isStartOpen ? '收起' : '发起新一轮') + '</button>' +
      '</div>' +
    '</div>' +
    (def.description ? '<div class="wf-def-desc" title="' + escapeHtml(def.description) + '">' + escapeHtml(def.description) + '</div>' : '') +
    branchDiffBarHtml +
    filesHtml +
    stepPreviewHtml +
    stopRuleHtml +
    startFormHtml +
    branchFormHtml +
    '<div class="wf-def-foot">' +
      '<span class="wf-muted-time">' + (relRuns.length > 0 ? ('已有 ' + relRuns.length + ' 条运行记录') : '尚未运行') + '</span>' +
      (def.updatedAt ? '<span class="exo-num wf-muted-time">更新于 ' + escapeHtml(formatTime(def.updatedAt)) + '</span>' : '') +
    '</div>' +
  '</article>';
}

function renderWorkflowSectionHtml() {
  var wf = (state.workflowOverview && typeof state.workflowOverview === "object")
    ? state.workflowOverview
    : { definitions: [], runs: [], definitionCount: 0, runCount: 0, activeRunCount: 0, waitingHumanCount: 0, loaded: false, loading: false, error: "" };
  var allDefs = Array.isArray(wf.definitions) ? wf.definitions.filter(Boolean) : [];
  var allRuns = Array.isArray(wf.runs) ? wf.runs.filter(Boolean) : [];
  var scope = state.workflowScope === "current" ? "current" : "all";
  var curWs = getTargetWorkspaceDir();

  var defById = {};
  var runsByDefId = {};
  for (var i = 0; i < allDefs.length; i += 1) {
    if (allDefs[i].id) defById[allDefs[i].id] = allDefs[i];
  }
  for (var r = 0; r < allRuns.length; r += 1) {
    var ridWf = String(allRuns[r].workflowId || "");
    if (ridWf) {
      if (!runsByDefId[ridWf]) runsByDefId[ridWf] = [];
      runsByDefId[ridWf].push(allRuns[r]);
    }
  }

  var isRunInCur = function (run) {
    return run.inCurrentWorkspace === true || Boolean(run.workspaceDir && curWs && sameWorkspace(run.workspaceDir, curWs));
  };
  var isDefInCur = function (def) {
    if (def.inCurrentWorkspace === true) return true;
    if (def.workspaceDir && curWs && sameWorkspace(def.workspaceDir, curWs)) return true;
    var rel = runsByDefId[def.id] || [];
    return rel.some(isRunInCur);
  };

  var sortedRuns = allRuns.slice().sort(function (a, b) {
    var ca = isRunInCur(a) ? 0 : 1;
    var cb = isRunInCur(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    var ra = getWorkflowRunStatusRank(a.status);
    var rb = getWorkflowRunStatusRank(b.status);
    if (ra !== rb) return ra - rb;
    return parseWorkflowTs(b.updatedAt) - parseWorkflowTs(a.updatedAt);
  });

  var sortedDefs = allDefs.slice().sort(function (a, b) {
    var ca = isDefInCur(a) ? 0 : 1;
    var cb = isDefInCur(b) ? 0 : 1;
    if (ca !== cb) return ca - cb;
    return parseWorkflowTs(b.updatedAt) - parseWorkflowTs(a.updatedAt);
  });

  var visibleRuns = scope === "current" ? sortedRuns.filter(isRunInCur) : sortedRuns;
  var visibleDefs = scope === "current"
    ? sortedDefs.filter(function (d) { return !d.workspaceDir || isDefInCur(d); })
    : sortedDefs;

  var defCount = typeof wf.definitionCount === "number" ? Math.max(wf.definitionCount, allDefs.length) : allDefs.length;
  var waitingCount = allRuns.filter(function (x) {
    var s = String(x.status || "").toLowerCase();
    return s === "waiting_human" || s === "waiting_gate" || s === "needs_human";
  }).length;
  if (typeof wf.waitingHumanCount === "number") waitingCount = Math.max(waitingCount, wf.waitingHumanCount);
  var runningCount = allRuns.filter(function (x) {
    var s = String(x.status || "").toLowerCase();
    return s === "running" || s === "active" || s === "in_progress";
  }).length;

  var statChips = [];
  if (defCount > 0) statChips.push('<span class="pill-chip">' + defCount + ' 个模板</span>');
  if (waitingCount > 0) statChips.push('<span class="pill-chip amber">' + waitingCount + ' 项待你确认</span>');
  if (runningCount > 0) statChips.push('<span class="pill-chip ok">' + runningCount + ' 项运行中</span>');
  if (statChips.length === 0 && wf.loaded) {
    statChips.push('<span class="pill-chip">暂无已保存工作流</span>');
  }

  var headerHtml =
    '<div class="wf-header">' +
      '<div class="wf-header-left">' +
        '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>' +
        '<span class="wf-page-title">工作流</span>' +
        '<div class="wf-stat-chips">' + statChips.join("") + '</div>' +
      '</div>' +
      '<div class="wf-toolbar-actions">' +
        '<div class="wf-scope-seg" role="group" aria-label="项目范围筛选">' +
          '<button type="button" class="wf-scope-btn' + (scope === "all" ? ' is-active' : '') + '" data-wf-scope="all">全部</button>' +
          '<button type="button" class="wf-scope-btn' + (scope === "current" ? ' is-active' : '') + '" data-wf-scope="current">当前项目</button>' +
        '</div>' +
        '<button type="button" class="btn-mini" data-wf-refresh="1"' + (wf.loading ? ' disabled' : '') + '>' + (wf.loading ? '刷新中…' : '刷新') + '</button>' +
        '<button type="button" class="btn-mini wide-popout-hint" data-open-wide="collab">&#8599; 宽屏打开</button>' +
      '</div>' +
    '</div>';

  var wfErrText = wf.error
    ? sanitizePlainCopy(typeof humanizeUiError === "function" ? humanizeUiError(wf.error) : wf.error)
    : "";
  var errorHtml = wfErrText
    ? '<div class="wf-error-bar">' +
        '<span>' + escapeHtml(wfErrText) + '</span>' +
        '<button type="button" class="btn-mini" data-wf-refresh="1">重试</button>' +
      '</div>'
    : '';

  // Block 1: Active & historical runs + human gates
  var runsBlockHtml = "";
  if (!wf.loaded && wf.loading) {
    runsBlockHtml =
      '<section class="wf-section" aria-label="运行与确认">' +
        '<div class="wf-empty-card">正在读取已保存的工作流与运行记录…</div>' +
      '</section>';
  } else if (visibleRuns.length > 0) {
    runsBlockHtml =
      '<section class="wf-section" aria-label="运行与确认">' +
        '<div class="wf-sub-head">' +
          '<div class="wf-sub-title-row">' +
            '<span class="wf-sub-title">运行与确认</span>' +
            '<span class="pill-chip">' + visibleRuns.length + ' 条记录</span>' +
          '</div>' +
          (scope === "all" && curWs ? '<span class="wf-sub-hint">当前项目排在最前</span>' : '') +
        '</div>' +
        '<div class="wf-runs-list">' +
          visibleRuns.map(function (run) { return renderWorkflowRunCardHtml(run, defById, curWs); }).join("") +
        '</div>' +
      '</section>';
  } else if (scope === "current" && allRuns.length > 0) {
    runsBlockHtml =
      '<section class="wf-section" aria-label="运行与确认">' +
        '<div class="wf-sub-head">' +
          '<div class="wf-sub-title-row">' +
            '<span class="wf-sub-title">运行与确认</span>' +
            '<span class="pill-chip">当前项目 0 条</span>' +
          '</div>' +
          '<button type="button" class="btn-mini" data-wf-scope="all">查看全部项目的 ' + allRuns.length + ' 条运行</button>' +
        '</div>' +
      '</section>';
  }

  // Block 2: Saved workflow definitions
  var defsBodyHtml = "";
  if (visibleDefs.length > 0) {
    defsBodyHtml = '<div class="wf-def-grid">' +
      visibleDefs.map(function (def) {
        return renderWorkflowDefCardHtml(def, runsByDefId[def.id] || [], curWs, defById);
      }).join("") +
    '</div>';
  } else if (scope === "current" && allDefs.length > 0) {
    defsBodyHtml =
      '<div class="wf-empty-card">' +
        '<div>当前项目暂无专属工作流模板，其他项目共有 ' + allDefs.length + ' 个已保存工作流。</div>' +
        '<div><button type="button" class="btn-mini" data-wf-scope="all">切到「全部」查看</button></div>' +
      '</div>';
  } else if (wf.loaded) {
    defsBodyHtml =
      '<div class="wf-empty-card">' +
        '<div class="wf-empty-title">还没有保存的工作流</div>' +
        '<div class="wf-empty-desc">在任意对话里让 AI 帮你把需要反复迭代、阶段确认或保留备份的流程保存为工作流，之后就能在这里一键发起新一轮并原地确认。</div>' +
      '</div>';
  }

  var defsBlockHtml = (wf.loaded || visibleDefs.length > 0)
    ? '<section class="wf-section" aria-label="已保存的工作流">' +
        '<div class="wf-sub-head">' +
          '<div class="wf-sub-title-row">' +
            '<span class="wf-sub-title">已保存的工作流</span>' +
            '<span class="pill-chip">' + visibleDefs.length + ' 个</span>' +
          '</div>' +
          '<span class="wf-sub-hint">把常用流程存下来，下次直接照着跑，随时能退回上一版</span>' +
        '</div>' +
        defsBodyHtml +
      '</section>'
    : '';

  return '<div class="wf-root" id="workflowStageRoot">' +
    headerHtml +
    errorHtml +
    runsBlockHtml +
    defsBlockHtml +
  '</div>';
}
`;
}

/**
 * Load and concatenate real static JS view modules from `daemon/cockpit-client/`.
 */
export function renderCockpitViewHelpers() {
  return `\n${COCKPIT_VIEW_CLIENT_FILES.map(readClientFragment).join("\n")}\n`;
}
