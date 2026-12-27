/* Exoskeleton Cockpit Client: Right-Side On-Demand Drawer Inspector (Framework F5)
 *
 * 落地桌面端核心差异优势：
 * - 宽屏 (>= 980px)：顺手在右侧并排展开讨论串、成果版本对比或工作证据，不跳走也不丢主聊天。
 * - 窄窗 (< 980px，如反重力侧栏)：自动切换为覆盖抽屉，按 Esc 或点收起立刻回到主聊天原位置。
 * - 宽度与展开偏好仅存入本端视图记忆，绝不做跨端同步。
 */
(function (root) {
  "use strict";

  var WIDE_BREAKPOINT_PX = 980;
  var DEFAULT_WIDTH_PX = 420;
  var MIN_WIDTH_PX = 300;
  var MAX_WIDTH_PX = 760;
  var STORAGE_KEY = "exo.desktop.rightInspector.v1";

  var LAYOUT_MODES = Object.freeze({
    SPLIT_SIDE: "split_side",
    OVERLAY_SHEET: "overlay_sheet",
  });

  var INSPECTOR_MODES = Object.freeze({
    THREAD: "thread",
    PREVIEW: "preview",
    EVIDENCE: "evidence",
  });

  var MODE_LABELS = Object.freeze({
    thread: "讨论串",
    preview: "成果预览",
    evidence: "工作证据",
  });

  function cleanStr(value, maxLen) {
    if (typeof value !== "string") return "";
    var trimmed = value.trim();
    if (typeof maxLen === "number" && maxLen > 0 && trimmed.length > maxLen) {
      return trimmed.slice(0, maxLen);
    }
    return trimmed;
  }

  function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function formatMultilineHtml(value) {
    return escapeHtml(value).replace(/\r?\n/g, "<br>");
  }

  function clampWidthPx(widthPx) {
    var n = Number(widthPx);
    if (!Number.isFinite(n)) return DEFAULT_WIDTH_PX;
    var rounded = Math.round(n);
    if (rounded < MIN_WIDTH_PX) return MIN_WIDTH_PX;
    if (rounded > MAX_WIDTH_PX) return MAX_WIDTH_PX;
    return rounded;
  }

  /**
   * 宽屏 >= 980px 走双栏并排展开 (split_side)，
   * 窄窗 < 980px 走覆盖抽屉 (overlay_sheet)，收起即回主聊天原位。
   */
  function resolveLayoutMode(viewportWidth) {
    if (typeof viewportWidth === "number" && Number.isFinite(viewportWidth) && viewportWidth >= WIDE_BREAKPOINT_PX) {
      return LAYOUT_MODES.SPLIT_SIDE;
    }
    return LAYOUT_MODES.OVERLAY_SHEET;
  }

  function getDefaultStorage(explicitStorage) {
    if (explicitStorage && typeof explicitStorage.getItem === "function") {
      return explicitStorage;
    }
    if (typeof readPref === "function" && typeof writePref === "function") {
      return {
        getItem: function (k) { return readPref(k); },
        setItem: function (k, v) { writePref(k, v); },
      };
    }
    return null;
  }

  function readLocalViewMemory(storage) {
    if (!storage || typeof storage.getItem !== "function") return {};
    try {
      var raw = storage.getItem(STORAGE_KEY);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return {};
      return {
        pinnedWidthPx: clampWidthPx(parsed.pinnedWidthPx),
      };
    } catch (_err) {
      return {};
    }
  }

  function persistLocalViewMemory(state, explicitStorage) {
    var storage = getDefaultStorage(explicitStorage);
    if (!storage || typeof storage.setItem !== "function") return false;
    try {
      var snapshot = {
        pinnedWidthPx: clampWidthPx(state && state.pinnedWidthPx),
      };
      storage.setItem(STORAGE_KEY, JSON.stringify(snapshot));
      return true;
    } catch (_err) {
      return false;
    }
  }

  function normalizeMode(mode) {
    var m = cleanStr(mode, 32);
    if (
      m === INSPECTOR_MODES.THREAD ||
      m === INSPECTOR_MODES.PREVIEW ||
      m === INSPECTOR_MODES.EVIDENCE
    ) {
      return m;
    }
    return null;
  }

  /**
   * 创建本端右侧抽屉视图状态（仅存本端偏好，绝不跨端同步）。
   */
  function createRightInspectorState(options) {
    var opts = options && typeof options === "object" ? options : {};
    var storage = getDefaultStorage(opts.storage);
    var saved = readLocalViewMemory(storage);

    var viewportWidth =
      typeof opts.viewportWidth === "number"
        ? opts.viewportWidth
        : root && typeof root.innerWidth === "number"
          ? root.innerWidth
          : 0;

    var pinnedWidthPx =
      opts.pinnedWidthPx !== undefined
        ? clampWidthPx(opts.pinnedWidthPx)
        : saved.pinnedWidthPx !== undefined
          ? saved.pinnedWidthPx
          : DEFAULT_WIDTH_PX;

    return {
      open: Boolean(opts.open && normalizeMode(opts.mode)),
      mode: opts.open ? normalizeMode(opts.mode) : null,
      targetId: opts.open ? cleanStr(opts.targetId, 128) : "",
      refVersionId: opts.open ? cleanStr(opts.refVersionId, 128) : "",
      compareVersionId: opts.open ? cleanStr(opts.compareVersionId, 128) : "",
      pinnedWidthPx: pinnedWidthPx,
      layoutMode: resolveLayoutMode(viewportWidth),
      returnFocusMessageId: cleanStr(opts.returnFocusMessageId, 128),
      title: cleanStr(opts.title, 120),
      items: [],
      previewMeta: null,
      syncScope: "local_only",
    };
  }

  function cloneBaseState(state) {
    var prev = state && typeof state === "object" ? state : createRightInspectorState();
    return {
      open: Boolean(prev.open),
      mode: normalizeMode(prev.mode),
      targetId: cleanStr(prev.targetId, 128),
      refVersionId: cleanStr(prev.refVersionId, 128),
      compareVersionId: cleanStr(prev.compareVersionId, 128),
      pinnedWidthPx: clampWidthPx(prev.pinnedWidthPx),
      layoutMode:
        prev.layoutMode === LAYOUT_MODES.SPLIT_SIDE
          ? LAYOUT_MODES.SPLIT_SIDE
          : LAYOUT_MODES.OVERLAY_SHEET,
      returnFocusMessageId: cleanStr(prev.returnFocusMessageId, 128),
      title: cleanStr(prev.title, 120),
      items: Array.isArray(prev.items) ? prev.items.slice() : [],
      previewMeta: prev.previewMeta && typeof prev.previewMeta === "object" ? Object.assign({}, prev.previewMeta) : null,
      syncScope: "local_only",
    };
  }

  /**
   * 在右侧展开指定讨论串。
   */
  function openThreadInInspector(state, threadId, messages, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var next = cloneBaseState(state);
    var cleanTid = cleanStr(threadId, 128);
    if (!cleanTid) return next;

    var list = Array.isArray(messages) ? messages : [];
    var matched = [];

    for (var i = 0; i < list.length; i += 1) {
      var item = list[i];
      if (!item || typeof item !== "object") continue;
      if (cleanStr(item.threadId, 128) !== cleanTid) continue;
      var ver = cleanStr(item.refVersionId || item.versionId, 128);
      matched.push({
        id: cleanStr(item.id, 128) || "th-msg-" + String(i),
        sourceIndex: typeof item.sourceIndex === "number" ? item.sourceIndex : i,
        actor: cleanStr(item.actor || item.from, 64) || "助手",
        text: typeof item.text === "string" ? item.text : "",
        createdAt: cleanStr(item.createdAt || item.at, 64),
        refVersionId: ver,
        threadId: cleanTid,
      });
    }

    next.open = true;
    next.mode = INSPECTOR_MODES.THREAD;
    next.targetId = cleanTid;
    next.refVersionId = cleanStr(options.refVersionId, 128);
    next.compareVersionId = "";
    next.title = cleanStr(options.title, 120) || "讨论过程（" + String(matched.length) + " 条）";
    next.items = matched;
    next.previewMeta = null;
    if (options.returnFocusMessageId) {
      next.returnFocusMessageId = cleanStr(options.returnFocusMessageId, 128);
    }
    if (typeof options.viewportWidth === "number") {
      next.layoutMode = resolveLayoutMode(options.viewportWidth);
    }
    return next;
  }

  /**
   * 在右侧展开成果版本预览或双版本对比，锁定 refVersionId 不漂移。
   */
  function openVersionPreviewInInspector(state, versionId, compareVersionId, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var next = cloneBaseState(state);
    var cleanVersion = cleanStr(versionId, 128);
    if (!cleanVersion) return next;

    var cleanCompare = cleanStr(compareVersionId, 128);
    next.open = true;
    next.mode = INSPECTOR_MODES.PREVIEW;
    next.targetId = cleanVersion;
    next.refVersionId = cleanVersion;
    next.compareVersionId = cleanCompare;
    next.title =
      cleanStr(options.title, 120) ||
      (cleanCompare ? "对比 " + cleanVersion + " 与 " + cleanCompare : "查看版本 " + cleanVersion);
    next.items = [];
    next.previewMeta = {
      versionId: cleanVersion,
      compareVersionId: cleanCompare,
      summary: cleanStr(options.summary, 400),
      compareSummary: cleanStr(options.compareSummary, 400),
      sourceMessageId: cleanStr(options.sourceMessageId, 128),
    };
    if (options.returnFocusMessageId || options.sourceMessageId) {
      next.returnFocusMessageId = cleanStr(options.returnFocusMessageId || options.sourceMessageId, 128);
    }
    if (typeof options.viewportWidth === "number") {
      next.layoutMode = resolveLayoutMode(options.viewportWidth);
    }
    return next;
  }

  /**
   * 在右侧展开工作证据与过程记录。
   */
  function openEvidenceInInspector(state, evidenceId, entries, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var next = cloneBaseState(state);
    var cleanId = cleanStr(evidenceId, 128);
    if (!cleanId) return next;

    var rawEntries = Array.isArray(entries) ? entries : [];
    var items = rawEntries
      .filter(function (e) {
        return e && typeof e === "object";
      })
      .map(function (e, idx) {
        return {
          id: cleanStr(e.id, 128) || "ev-" + String(idx),
          label: cleanStr(e.label || e.title, 80) || "过程记录",
          detail: typeof e.detail === "string" ? e.detail : typeof e.text === "string" ? e.text : "",
          createdAt: cleanStr(e.createdAt, 64),
          refVersionId: cleanStr(e.refVersionId, 128),
        };
      });

    next.open = true;
    next.mode = INSPECTOR_MODES.EVIDENCE;
    next.targetId = cleanId;
    next.refVersionId = cleanStr(options.refVersionId, 128);
    next.compareVersionId = "";
    next.title = cleanStr(options.title, 120) || "工作证据";
    next.items = items;
    next.previewMeta = null;
    if (options.returnFocusMessageId) {
      next.returnFocusMessageId = cleanStr(options.returnFocusMessageId, 128);
    }
    if (typeof options.viewportWidth === "number") {
      next.layoutMode = resolveLayoutMode(options.viewportWidth);
    }
    return next;
  }

  /**
   * 收起右侧抽屉；保留本端宽度记忆与返回主聊天的原焦点消息 ID。
   */
  function closeInspector(state) {
    var next = cloneBaseState(state);
    next.open = false;
    next.mode = null;
    next.targetId = "";
    next.refVersionId = "";
    next.compareVersionId = "";
    next.title = "";
    next.items = [];
    next.previewMeta = null;
    return next;
  }

  function updateInspectorViewport(state, viewportWidth) {
    var next = cloneBaseState(state);
    next.layoutMode = resolveLayoutMode(viewportWidth);
    return next;
  }

  function setInspectorPinnedWidth(state, widthPx, opts) {
    var options = opts && typeof opts === "object" ? opts : {};
    var next = cloneBaseState(state);
    next.pinnedWidthPx = clampWidthPx(widthPx);
    persistLocalViewMemory(next, options.storage);
    return next;
  }

  function renderThreadBodyHtml(state) {
    var listHtml =
      state.items.length === 0
        ? '<div class="exo-inspector-empty">这条讨论暂时没有更多记录</div>'
        : state.items
            .map(function (msg) {
              var attrs = [
                'class="exo-inspector-thread-item"',
                'data-msg-id="' + escapeAttr(msg.id) + '"',
                'data-source-index="' + String(msg.sourceIndex) + '"',
              ];
              if (msg.refVersionId) attrs.push('data-ref-version="' + escapeAttr(msg.refVersionId) + '"');
              return (
                "<article " + attrs.join(" ") + ">" +
                '<header class="exo-inspector-item-head">' +
                '<span class="exo-inspector-actor">' + escapeHtml(msg.actor) + "</span>" +
                (msg.refVersionId
                  ? '<span class="exo-version-badge">版本 ' + escapeHtml(msg.refVersionId) + "</span>"
                  : "") +
                (msg.createdAt ? '<time class="exo-inspector-time">' + escapeHtml(msg.createdAt) + "</time>" : "") +
                '<button type="button" data-action="quote-thread-item" data-ref-msg="' + escapeAttr(msg.id) + '">' + (msg.refVersionId ? "回复此版" : "引用") + "</button>" +
                "</header>" +
                '<div class="exo-inspector-item-body">' + formatMultilineHtml(msg.text) + "</div>" +
                "</article>"
              );
            })
            .join("");

    var replyBoxHtml =
      '<div class="exo-inspector-inline-reply" data-role="inspector-thread-reply" ' +
      'data-thread-id="' + escapeAttr(state.targetId) + '">' +
      '<button type="button" data-action="clear-thread-quote" hidden>取消引用</button>' +
      '<textarea class="exo-inspector-input" rows="2" placeholder="在这里插话，Shift + 回车换行" ' +
      'aria-label="在讨论串中插话"></textarea>' +
      '<button type="button" class="exo-inspector-send-btn" data-action="inspector-send-thread-reply" ' +
      'data-thread-id="' + escapeAttr(state.targetId) + '">发送插话</button><div class="exo-inspector-feedback" role="status"></div>' +
      "</div>";

    return '<div class="exo-inspector-thread-list">' + listHtml + "</div>" + replyBoxHtml;
  }

  function renderPreviewBodyHtml(state) {
    var meta = state.previewMeta && typeof state.previewMeta === "object" ? state.previewMeta : {};
    var currentSummary = meta.summary || "尚未收到该版本的预览内容。";
    var compareHtml = state.compareVersionId
      ? '<section class="exo-preview-pane is-compare" data-compare-version="' +
        escapeAttr(state.compareVersionId) +
        '">' +
        '<h4 class="exo-preview-pane-title">对照版本 ' + escapeHtml(state.compareVersionId) + "</h4>" +
        '<div class="exo-preview-pane-body">' +
        formatMultilineHtml(meta.compareSummary || "正在加载对照版本内容") +
        "</div>" +
        "</section>"
      : "";

    return (
      '<div class="exo-inspector-preview" data-role="inspector-preview">' +
      '<section class="exo-preview-pane is-current" data-ref-version="' +
      escapeAttr(state.refVersionId) +
      '">' +
      '<h4 class="exo-preview-pane-title">锁定版本 ' + escapeHtml(state.refVersionId) + "</h4>" +
      '<div class="exo-preview-pane-body">' + formatMultilineHtml(currentSummary) + "</div>" +
      "</section>" +
      compareHtml +
      '<p class="exo-choice-tip">选用后会先放进输入框，发送后群里才会看到。</p>' +
      '<div class="exo-inspector-preview-actions">' +
      '<button type="button" class="exo-inline-btn" data-action="reply-version" ' +
      'data-ref-version="' + escapeAttr(state.refVersionId) + '"' +
      (meta.sourceMessageId ? ' data-ref-msg="' + escapeAttr(meta.sourceMessageId) + '"' : "") +
      ">回复此版</button>" +
      '<button type="button" class="exo-inline-btn is-primary" data-action="approve-version" ' +
      'data-ref-version="' + escapeAttr(state.refVersionId) + '"' +
      (meta.sourceMessageId ? ' data-ref-msg="' + escapeAttr(meta.sourceMessageId) + '"' : "") +
      ">选用此版</button>" +
      "</div>" +
      "</div>"
    );
  }

  function renderEvidenceBodyHtml(state) {
    if (!Array.isArray(state.items) || state.items.length === 0) {
      return '<div class="exo-inspector-empty">暂时没有可展开的工作证据</div>';
    }
    return (
      '<ul class="exo-inspector-evidence-list">' +
      state.items
        .map(function (ev) {
          return (
            '<li class="exo-inspector-evidence-item" data-evidence-id="' + escapeAttr(ev.id) + '">' +
            '<div class="exo-inspector-item-head">' +
            '<span class="exo-inspector-actor">' + escapeHtml(ev.label) + "</span>" +
            (ev.createdAt ? '<time class="exo-inspector-time">' + escapeHtml(ev.createdAt) + "</time>" : "") +
            "</div>" +
            '<div class="exo-inspector-item-body">' + formatMultilineHtml(ev.detail) + "</div>" +
            "</li>"
          );
        })
        .join("") +
      "</ul>"
    );
  }

  /**
   * 渲染宽屏右侧并排栏 / 窄窗覆盖抽屉 HTML。
   */
  function renderInspectorHtml(state, opts) {
    if (!state || typeof state !== "object" || !state.open || !normalizeMode(state.mode)) {
      return "";
    }
    var options = opts && typeof opts === "object" ? opts : {};
    var layoutMode =
      typeof options.viewportWidth === "number"
        ? resolveLayoutMode(options.viewportWidth)
        : state.layoutMode === LAYOUT_MODES.SPLIT_SIDE
          ? LAYOUT_MODES.SPLIT_SIDE
          : LAYOUT_MODES.OVERLAY_SHEET;

    var modeLabel = MODE_LABELS[state.mode] || "详情";
    var widthPx = clampWidthPx(state.pinnedWidthPx);
    var isOverlay = layoutMode === LAYOUT_MODES.OVERLAY_SHEET;

    var bodyHtml = "";
    if (state.mode === INSPECTOR_MODES.THREAD) {
      bodyHtml = renderThreadBodyHtml(state);
    } else if (state.mode === INSPECTOR_MODES.PREVIEW) {
      bodyHtml = renderPreviewBodyHtml(state);
    } else {
      bodyHtml = renderEvidenceBodyHtml(state);
    }

    var resizeHandleHtml = isOverlay
      ? ""
      : '<div class="exo-inspector-resize-handle" data-role="resize-handle" title="拖动调整宽度" role="separator" aria-label="调整详情栏宽度" aria-orientation="vertical" tabindex="0" aria-valuemin="300" aria-valuemax="760" aria-valuenow="' + widthPx + '"></div>';

    var panelAttrs = [
      'class="exo-right-inspector is-' + escapeAttr(layoutMode.replace("_", "-")) + '"',
      'data-role="right-inspector"',
      'data-layout-mode="' + escapeAttr(layoutMode) + '"',
      'data-inspector-mode="' + escapeAttr(state.mode) + '"',
      'data-target-id="' + escapeAttr(state.targetId) + '"',
      isOverlay ? 'role="dialog" aria-modal="true"' : 'role="complementary"',
      'aria-label="' + escapeAttr(modeLabel) + '"',
    ];
    if (state.refVersionId) panelAttrs.push('data-ref-version="' + escapeAttr(state.refVersionId) + '"');
    if (state.returnFocusMessageId) {
      panelAttrs.push('data-return-msg="' + escapeAttr(state.returnFocusMessageId) + '"');
    }
    if (!isOverlay) {
      panelAttrs.push('style="width:' + String(widthPx) + 'px"');
    }

    var closeHint = isOverlay ? "收起并返回主聊天" : "收起";

    var panelHtml =
      "<aside " + panelAttrs.join(" ") + ">" +
      resizeHandleHtml +
      '<header class="exo-inspector-header">' +
      '<div class="exo-inspector-title-group">' +
      '<span class="exo-inspector-mode-pill">' + escapeHtml(modeLabel) + "</span>" +
      '<h3 class="exo-inspector-title">' + escapeHtml(state.title || modeLabel) + "</h3>" +
      (state.refVersionId
        ? '<span class="exo-version-badge">版本 ' + escapeHtml(state.refVersionId) + "</span>"
        : "") +
      "</div>" +
      '<button type="button" class="exo-inspector-close-btn" data-action="close-inspector" ' +
      (state.returnFocusMessageId ? 'data-return-msg="' + escapeAttr(state.returnFocusMessageId) + '" ' : "") +
      'aria-label="' + escapeAttr(closeHint) + '">收起</button>' +
      "</header>" +
      '<div class="exo-inspector-body">' + bodyHtml + "</div>" +
      "</aside>";

    if (isOverlay) {
      return (
        '<div class="exo-inspector-backdrop" data-role="inspector-backdrop" data-layout-mode="overlay_sheet">' +
        '<div class="exo-inspector-scrim" data-action="close-inspector" aria-hidden="true"></div>' +
        panelHtml +
        "</div>"
      );
    }

    return panelHtml;
  }

  const inspectorStyles = `
.exo-inspector-backdrop{position:fixed;inset:0;z-index:1000;display:flex;justify-content:end}
.exo-inspector-scrim{position:absolute;inset:0;background:rgb(15 23 36 / 38%)}
.exo-right-inspector{height:100%;display:flex;flex-direction:column;min-height:0;box-sizing:border-box;position:relative;line-height:1.6;--line:color-mix(in srgb,currentColor 14%,transparent);--wash:color-mix(in srgb,currentColor 5%,transparent);--accent:var(--exo-link,light-dark(#1158a6,#90c8ff));border-left:1px solid var(--line);background:var(--exo-surface,Canvas);color:var(--exo-ink,CanvasText);overflow-wrap:anywhere}
.exo-right-inspector.is-overlay-sheet{width:min(92vw,560px);box-shadow:-12px 0 36px #0002}
.exo-inspector-header,.exo-inspector-item-head,.exo-inspector-title-group,.exo-inspector-inline-reply,.exo-inspector-preview-actions{display:flex;align-items:center;gap:10px}
.exo-inspector-title-group,.exo-inspector-item-head,.exo-inspector-preview-actions{min-width:0;flex-wrap:wrap}
.exo-inspector-header{padding:12px 16px;justify-content:space-between;border-bottom:1px solid var(--line)}
.exo-inspector-title{font-size:1em;margin:0}.exo-inspector-mode-pill,.exo-inspector-time{opacity:.7;font-size:.86em}
.exo-inspector-body{min-height:0;flex:1;overflow:auto;padding:0 16px;overscroll-behavior:contain;scrollbar-gutter:stable}
.exo-inspector-thread-item,.exo-inspector-evidence-item,.exo-preview-pane{border-bottom:1px solid var(--line);padding:14px 0}
.exo-inspector-thread-item.is-highlighted{background:var(--wash);border-left:3px solid var(--accent);padding-left:10px}
.exo-inspector-item-head{font-size:.9em}.exo-inspector-actor{font-weight:600}
.exo-inspector-item-body,.exo-preview-pane-body{margin-top:6px;white-space:pre-wrap}
.exo-inspector-inline-reply{position:sticky;bottom:0;padding:12px 0;background:var(--exo-surface,Canvas);flex-wrap:wrap;border-top:1px solid var(--line)}
.exo-inspector-inline-reply [data-action=clear-thread-quote]{flex-basis:100%;text-align:left;font-size:.88em}
.exo-inspector-input{flex:1 1 110px;min-width:0;padding:10px;border-radius:12px;resize:vertical;font:inherit;color:inherit;border:1px solid var(--line);background:var(--wash)}
.exo-inspector-evidence-list{list-style:none;padding:0}
.exo-right-inspector button{font:inherit;padding:6px 10px;border-radius:10px;color:var(--accent);border:1px solid var(--line);background:none;cursor:pointer;flex-shrink:0}
.exo-right-inspector button:hover{background:var(--wash)}
.exo-right-inspector button:disabled{cursor:default;opacity:.6}
.exo-inspector-feedback{flex-basis:100%;font-size:.9em;color:var(--accent)}
.exo-inspector-feedback:empty{display:none}
.exo-inspector-preview-actions{margin-top:12px}
.exo-inspector-resize-handle{position:absolute;width:10px;left:-5px;inset-block:0;cursor:col-resize;touch-action:none;z-index:1}
.exo-inspector-resize-handle:hover,.exo-inspector-resize-handle:focus-visible{background:var(--wash)}
`;

  function mountRightDrawerInspector(container, handlers) {
    const callbacks = handlers || {};
    const mounted = Boolean(container && typeof container.innerHTML === "string");
    const doc = mounted && container.ownerDocument, win = doc?.defaultView || root;
    const ui = Boolean(doc && container.addEventListener);
    const drafts = new Map(), pending = new Map();
    const previousWidth=ui ? container.style.width : "";
    const previousFlex=ui ? container.style.flex : "";
    function fit() {
      if (!ui) return;
      const width=state.open && !overlay() ? state.pinnedWidthPx : 0;
      container.style.width=width+"px";
      container.style.flex="0 0 "+width+"px";
    }
    let state = createRightInspectorState({storage:callbacks.storage}), disposed = false;
    let origin, drag, roomId = "", selected = "", quoteId = "", roomEpoch = 0, message = "";
    let quoteConflict = false;
    const conflicted = id => !!id && callbacks.hasMessageConflict?.(id) === true;
    const threadRows = rows => callbacks.hasMessageConflict && Array.isArray(rows)
      ? rows.filter(row=>!conflicted(row?.id)) : rows;
    const find = selector => ui && container.querySelector(selector);
    const box = () => find(".exo-inspector-input");
    const threadKey = () => JSON.stringify([roomId,state.targetId]);
    const isThread = () => state.open && state.mode === INSPECTOR_MODES.THREAD;
    const getState = () => cloneBaseState(state);
    const overlay = () => state.layoutMode === LAYOUT_MODES.OVERLAY_SHEET;
    function capture() {
      const input = box();
      if (isThread() && input) {
        if (!input.value) drafts.delete(threadKey());
        else drafts.set(threadKey(),{roomId,quoteConflict,text:input.value,refVersionId:state.refVersionId,
          refMessageId:quoteId,start:input.selectionStart,end:input.selectionEnd});
      }
    }
    function refresh() {
      if (!ui) return;
      const output = find(".exo-inspector-feedback");
      const button = find('[data-action="inspector-send-thread-reply"]');
      if (output) output.textContent = quoteConflict ? "原话编号有冲突，请重新选择或取消引用。文字已保留。" : message;
      if (button) {
        button.disabled = quoteConflict || pending.has(threadKey());
        button.textContent = pending.has(threadKey()) ? "发送中…" : "发送插话";
      }
      const reset = find('[data-action="clear-thread-quote"]');
      if (reset) {
        reset.hidden = !quoteId && !state.refVersionId;
        const msg=state.items.find(m=>m.id===quoteId);
        reset.textContent=quoteConflict ? "取消引用 · 待核对" :
          "取消引用 · "+(msg?.actor||"原话")+(state.refVersionId ? " "+state.refVersionId : "");
      }
      for (const el of container.querySelectorAll("[data-msg-id]")) el.classList.toggle("is-highlighted",el.dataset.msgId===selected);
    }
    function render(next,opts={}) {
      if (disposed) return "";
      const same = state.open && next?.open && state.mode===next.mode && state.targetId===next.targetId;
      const prior = find(".exo-inspector-body");
      const top = same ? prior?.scrollTop : 0;
      const active = ui && doc.activeElement, editing = active && active===box();
      capture();
      if (next?.open && !same) {
        if (ui && (!state.open || (opts.trigger && !container.contains(opts.trigger)))) origin = opts.trigger || doc.activeElement;
        selected = ""; quoteId = ""; quoteConflict = false; message = "";
      }
      state = cloneBaseState(next || closeInspector(state));
      if (typeof opts.viewportWidth === "number") state = updateInspectorViewport(state,opts.viewportWidth);
      const draft = isThread() && drafts.get(threadKey());
      if (draft) {
        state.refVersionId=draft.refVersionId;
        quoteId=draft.refMessageId;
        quoteConflict=draft.quoteConflict;
        selected=quoteConflict ? "" : quoteId;
      }
      const html = renderInspectorHtml(state,opts);
      if (!mounted) return html;
      if (!ui) { container.innerHTML=html; return html; }
      fit();
      if (!state.open) { container.replaceChildren(); return html; }
      const template = doc.createElement("template");
      template.innerHTML=html;
      const panel=template.content.firstElementChild;
      const style = doc.createElement("style");
      style.textContent=inspectorStyles;
      container.replaceChildren(style,panel);
      if (draft && box()) {
        box().value=draft.text;
        box().setSelectionRange(draft.start,draft.end);
      }
      refresh();
      const body = find(".exo-inspector-body");
      if (body) body.scrollTop = top || 0;
      const close = find(".exo-inspector-close-btn");
      if (same && editing && box()) box().focus({preventScroll:true});
      else if (!same || overlay() || (active && !active.isConnected)) close?.focus({preventScroll:true});
      return html;
    }
    function close(returnFocus=true) {
      if (!state.open || disposed) return;
      drag = null;
      const messageId = state.returnFocusMessageId;
      render(closeInspector(state));
      if (ui && returnFocus) {
        const fallback = () => Array.from(doc.querySelectorAll("[data-msg-id]")).find(n=>n.dataset.msgId===messageId);
        const dest = origin?.isConnected && origin!==doc.body ? origin : callbacks.findReturnFocus?.(messageId) || fallback();
        if (dest) { if (dest.tabIndex<0) dest.tabIndex=-1; dest.focus({preventScroll:true}); }
      }
      origin=null;
      callbacks.onClose?.(messageId);
    }
    function changeRoom(nextId) {
      if (roomId===nextId) return;
      close(false);
      roomId=nextId; roomEpoch++;
    }
    function open(next,opts) {
      if (opts.roomId!==undefined) changeRoom(opts.roomId);
      render(updateInspectorViewport(next, opts.viewportWidth ?? win.innerWidth),opts);
    }
    function refreshThread(rows) {
      if (disposed) return;
      // A later row with the same id must not inherit the old selection or a
      // draft's intended recipient, even when the drawer was closed on arrival.
      for (const draft of drafts.values()) {
        if (draft.roomId===roomId && conflicted(draft.refMessageId)) draft.quoteConflict=true;
      }
      if (!isThread()) return;
      if (conflicted(selected)) selected="";
      if (conflicted(quoteId)) quoteConflict=true;
      const next=openThreadInInspector(state,state.targetId,threadRows(rows),{refVersionId:state.refVersionId});
      if (!ui) return render(next);
      // Keep the real textarea in the DOM while messages arrive, including during IME composition.
      const list=find(".exo-inspector-thread-list"), body=find(".exo-inspector-body");
      const top=body.scrollTop, follow=body.scrollHeight-body.clientHeight-top<32 && doc.activeElement!==box() && !box().value;
      const template=doc.createElement("template");
      template.innerHTML=renderThreadBodyHtml(next);
      const fresh=template.content.querySelector(".exo-inspector-thread-list");
      if (!list.isEqualNode(fresh)) list.replaceWith(fresh);
      state=next;
      find(".exo-inspector-title").textContent=state.title;
      body.scrollTop=follow ? body.scrollHeight : top;
      refresh();
    }
    async function submit() {
      if (!isThread() || !box() || quoteConflict || pending.has(threadKey())) return;
      const text = box().value.trim();
      if (!text) { message="请先输入要说的话。"; refresh(); box().focus(); return; }
      if (!callbacks.onThreadReply) { message="尚未连接原讨论，文字已保留。"; refresh(); return; }
      capture();
      const key=threadKey(), epoch=roomEpoch, draft=drafts.get(key);
      const payload=Object.freeze({roomId,threadId:state.targetId,refMessageId:draft.refMessageId,
        refVersionId:draft.refVersionId,text});
      pending.set(key,payload); message=""; refresh();
      const current=()=>!disposed && epoch===roomEpoch && isThread() && threadKey()===key;
      try {
        const result=await callbacks.onThreadReply(payload);
        if (disposed) return;
        const record=result?.message;
        if (result?.ok!==true || !record || !record.id || record.threadId!==payload.threadId ||
          (record.roomId && record.roomId!==payload.roomId) ||
          (payload.refVersionId && record.refVersionId!==payload.refVersionId) ||
          (payload.refMessageId && record.refMessageId!==payload.refMessageId)) throw new Error("missing matching message");
        const saved=drafts.get(key);
        if (saved && saved.text===draft.text && saved.refMessageId===draft.refMessageId &&
          saved.refVersionId===draft.refVersionId && (!current() || box().value===draft.text)) {
          drafts.delete(key);
          if (current()) {
            box().value=""; quoteId=""; quoteConflict=false; state.refVersionId="";
            find(".exo-inspector-title-group .exo-version-badge")?.remove();
            find(".exo-right-inspector")?.removeAttribute("data-ref-version");
          }
        }
        if (current()) { selected=record.id; message="已发到原讨论"; }
        if (epoch===roomEpoch) {
          if (callbacks.onAccepted) callbacks.onAccepted(record);
          else if (current()) refreshThread([...state.items.filter(m=>m.id!==record.id),record]);
        }
        if (current()) {
          const rows=find(".exo-inspector-thread-list");
          const last=Array.from(rows.children).find(n=>n.dataset.msgId===record.id);
          const body=find(".exo-inspector-body");
          if (last && !box().value) body.scrollTop=last.offsetTop;
        }
      } catch {
        if (current()) message="尚未确认发到原讨论，请核对原记录。文字已保留。";
      } finally {
        pending.delete(key);
        if (current()) refresh();
      }
    }
    function click(e) {
      if (!state.open || disposed) return;
      const node=e.target.closest?.("[data-action]");
      if (!node || !container.contains(node)) return;
      const d=node.dataset;
      if (d.action==="close-inspector") close();
      else if (d.action==="inspector-send-thread-reply") void submit();
      else if (d.action==="clear-thread-quote") {
        quoteId=""; quoteConflict=false; state.refVersionId=""; message=""; capture(); render(state);
        box()?.focus({preventScroll:true});
      } else if (d.action==="quote-thread-item") {
        const row=state.items.find(m=>m.id===d.refMsg);
        if (!row || !isThread() || conflicted(row.id)) return;
        selected=quoteId=row.id; quoteConflict=false; state.refVersionId=row.refVersionId;
        capture();
        render(state);
        message="正在回复 "+row.actor+(row.refVersionId?" · "+row.refVersionId:"");
        refresh(); box()?.focus({preventScroll:true}); callbacks.onHighlight?.(selected);
      } else if (d.action==="reply-version" || d.action==="approve-version") {
        if (typeof callbacks.onVersionDraft!=="function") return;
        const request={action:d.action==="approve-version"?"approve":"reply",refMessageId:d.refMsg,refVersionId:d.refVersion};
        if (callbacks.onVersionDraft(request)!==false) close(false);
      }
    }
    function resize() {
      if (disposed) return;
      const next=updateInspectorViewport(state,win.innerWidth);
      if (next.layoutMode!==state.layoutMode) { drag=null; render(next); }
    }
    function setWidth(value,save) {
      const width=clampWidthPx(value);
      if (save) state=setInspectorPinnedWidth(state,width,{storage:callbacks.storage});
      else state.pinnedWidthPx=width;
      fit();
      const panel=find(".exo-right-inspector");
      if (panel && !overlay()) {
        panel.style.width=width+"px";
        find('[data-role="resize-handle"]')?.setAttribute("aria-valuenow",String(width));
      }
    }
    function pointerDown(e) {
      const handle=e.target.closest?.('[data-role="resize-handle"]');
      if (!handle || !container.contains(handle) || overlay() || e.button!==0 || drag) return;
      drag={start:e.clientX, width:state.pinnedWidthPx, pointer:e.pointerId};
      handle.setPointerCapture?.(e.pointerId); e.preventDefault();
    }
    function move(e) {
      if (drag && drag.pointer===e.pointerId) setWidth(drag.width+drag.start-e.clientX,false);
    }
    function end(e) {
      if (!drag || drag.pointer!==e.pointerId) return;
      const finished=e.type==="pointerup";
      setWidth(finished ? drag.width+drag.start-e.clientX : drag.width,finished);
      drag=null;
    }
    function keydown(e) {
      if (!state.open || disposed || e.defaultPrevented || e.isComposing) return;
      if (e.key==="Escape") { e.preventDefault(); close(); return; }
      if (e.key==="Enter" && !e.shiftKey && !e.altKey && e.target===box()) {
        e.preventDefault(); if (!e.repeat) void submit(); return;
      }
      if (e.target.dataset?.role==="resize-handle" && container.contains(e.target) && ["ArrowLeft","ArrowRight","Home","End"].includes(e.key)) {
        e.preventDefault();
        setWidth(e.key==="Home"?MIN_WIDTH_PX:e.key==="End"?MAX_WIDTH_PX:state.pinnedWidthPx+(e.key==="ArrowLeft"?16:-16),true);
      }
      if (e.key==="Tab" && overlay()) {
        const controls=Array.from(container.querySelectorAll("button:not(:disabled), textarea, [tabindex='0']"));
        const first=controls[0], last=controls.at(-1);
        if (!container.contains(e.target) || (e.shiftKey?e.target===first:e.target===last)) {
          e.preventDefault(); (e.shiftKey ? last : first)?.focus({preventScroll:true});
        }
      }
    }
    const events=ui ? [[container,"click",click],[container,"input",capture],[container,"pointerdown",pointerDown],
      [win,"pointermove",move],[win,"pointerup",end],[win,"pointercancel",end],[win,"resize",resize],[doc,"keydown",keydown]] : [];
    fit();
    for (const [node,name,fn] of events) node.addEventListener(name,fn);
    function highlight(id) {
      if (!ui || !isThread() || !state.items.some(m=>m.id===id)) return;
      selected=id; refresh();
      const row=Array.from(container.querySelectorAll("[data-msg-id]")).find(n=>n.dataset.msgId===id);
      const body=find(".exo-inspector-body");
      if (row && body && !box()?.value) body.scrollTop+=row.getBoundingClientRect().top-body.getBoundingClientRect().top-12;
    }
    function unmount() {
      if (disposed) return;
      disposed=true; roomEpoch++; drag=null;
      for (const [node,name,fn] of events) node.removeEventListener(name,fn);
      if (ui) { container.replaceChildren(); container.style.width=previousWidth; container.style.flex=previousFlex; }
      drafts.clear(); pending.clear(); state=closeInspector(state);
    }
    return {mounted,callbacks,render,getState,close,unmount,refreshThread,highlight,changeRoom,
      openThread:(id,rows,opts={})=>open(openThreadInInspector(state,id,threadRows(rows),opts),opts),
      openPreview:(id,compare,opts={})=>open(openVersionPreviewInInspector(state,id,compare,opts),opts),
      openEvidence:(id,rows,opts={})=>open(openEvidenceInInspector(state,id,rows,opts),opts)};
  }

  var api = Object.freeze({
    WIDE_BREAKPOINT_PX: WIDE_BREAKPOINT_PX,
    DEFAULT_WIDTH_PX: DEFAULT_WIDTH_PX,
    MIN_WIDTH_PX: MIN_WIDTH_PX,
    MAX_WIDTH_PX: MAX_WIDTH_PX,
    STORAGE_KEY: STORAGE_KEY,
    LAYOUT_MODES: LAYOUT_MODES,
    INSPECTOR_MODES: INSPECTOR_MODES,
    MODE_LABELS: MODE_LABELS,
    clampWidthPx: clampWidthPx,
    resolveLayoutMode: resolveLayoutMode,
    createRightInspectorState: createRightInspectorState,
    openThreadInInspector: openThreadInInspector,
    openVersionPreviewInInspector: openVersionPreviewInInspector,
    openEvidenceInInspector: openEvidenceInInspector,
    closeInspector: closeInspector,
    updateInspectorViewport: updateInspectorViewport,
    setInspectorPinnedWidth: setInspectorPinnedWidth,
    renderInspectorHtml: renderInspectorHtml,
    mountRightDrawerInspector: mountRightDrawerInspector,
  });

  if (root && typeof root === "object") {
    root.ExoRightDrawerInspector = api;
  }
  if (typeof module !== "undefined" && module && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : this);
