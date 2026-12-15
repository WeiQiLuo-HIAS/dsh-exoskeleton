/* Multimodal preview workbench (web / images gallery / markdown reader / table viewer). Pure ES5, zero dangerouslySetInnerHTML. */
var previewMetaCache = {};
var galleryPageBySlot = {};

function isImagePath(p) { return /\.(png|jpe?g|gif|webp|svg)$/i.test(String(p || "")); }
function isMarkdownPath(p) { return /\.(md|markdown|txt)$/i.test(String(p || "")); }
function isTablePath(p) { return /\.(csv|tsv|json)$/i.test(String(p || "")); }

function safeFrameUrl(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  var c = s.replace(/[\u0000-\u0020]+/g, "");
  if (/^https?:\/\//i.test(c) || /^\/(?!\/)/.test(c) || /^\.\.?\//.test(c)) return s;
  if (/^[a-z0-9+.-]+:/i.test(c) || /^\/\//.test(c)) return "";
  return s;
}

function effectivePreviewKind(v) {
  if (!v || typeof v !== "object") return "web";
  if (v.kind === "images" || v.kind === "markdown" || v.kind === "table" || v.kind === "web") return v.kind;
  if (Array.isArray(v.items) && v.items.length > 0) return "images";
  var ref = String(v.url || v.filePath || "");
  if (isImagePath(ref)) return "images";
  if (isMarkdownPath(ref)) return "markdown";
  if (isTablePath(ref)) return "table";
  return "web";
}

function previewSrcFor(v, itemIndex) {
  var u = v && v.url ? String(v.url).trim() : "";
  if (u && itemIndex === undefined) return safeFrameUrl(u) || "about:blank";
  var fp = v && v.filePath ? String(v.filePath) : "";
  if (/^https?:\/\//i.test(fp) && itemIndex === undefined) return safeFrameUrl(fp) || "about:blank";
  if (/^[a-z0-9+.-]+:/i.test(fp.replace(/[\u0000-\u0020]+/g, "")) && itemIndex === undefined) return "about:blank";
  var vid = encodeURIComponent((v && v.versionId) || "");
  if (typeof itemIndex === "number" && itemIndex >= 0) {
    return withContextQuery(URLS.preview + "?versionId=" + vid + "&item=" + String(itemIndex));
  }
  return withContextQuery(URLS.preview + "/" + vid + "/");
}

function previewMetaKey(v) {
  return String((v && v.versionId) || "") + "|" + String((v && v.filePath) || "") + "|" + String((v && v.registeredAt) || "");
}

function ensurePreviewMeta(v) {
  var key = previewMetaKey(v);
  var entry = previewMetaCache[key];
  if (entry) return entry;
  if (typeof fetch !== "function" || !v || !v.versionId) return null;
  entry = { loading: true, data: null, error: "" };
  previewMetaCache[key] = entry;
  var url = withContextQuery(URLS.preview + "?versionId=" + encodeURIComponent(v.versionId) + "&meta=1");
  fetchJson(url).then(function (data) {
    previewMetaCache[key] = { loading: false, data: data, error: "" };
    store.set({ previewMetaTick: (store.get().previewMetaTick || 0) + 1 });
  }).catch(function (err) {
    previewMetaCache[key] = { loading: false, data: null, error: String((err && err.message) || err) };
    store.set({ previewMetaTick: (store.get().previewMetaTick || 0) + 1 });
  });
  return entry;
}

function renderMarkdownBlocks(rawText) {
  var lines = String(rawText || "").replace(/\r\n/g, "\n").split("\n");
  var out = [], listBuf = [], codeBuf = [], inCode = false, i;
  var flushList = function (key) {
    if (!listBuf.length) return;
    out.push(h("ul", { key: "ul-" + key, style: { margin: "4px 0", paddingLeft: 18, lineHeight: 1.65 } }, listBuf.slice()));
    listBuf = [];
  };
  for (i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    if (/^\x60\x60\x60/.test(line.trim())) {
      flushList(i);
      if (inCode) {
        out.push(h("pre", { key: "code-" + i, className: "wb-manual-pre", style: { maxHeight: "none" } }, codeBuf.join("\n")));
        codeBuf = []; inCode = false;
      } else inCode = true;
      continue;
    }
    if (inCode) { codeBuf.push(line); continue; }
    var trim = line.trim();
    if (!trim) { flushList(i); continue; }
    if (/^#{1,3}\s+/.test(trim)) {
      flushList(i);
      var level = trim.match(/^#+/)[0].length;
      out.push(h("div", {
        key: "h-" + i,
        style: { fontWeight: 700, fontSize: level === 1 ? 15 : (level === 2 ? 13.5 : 12.5), marginTop: 8, marginBottom: 2 },
      }, trim.replace(/^#+\s+/, "")));
    } else if (/^[-*+]\s+/.test(trim) || /^\d+\.\s+/.test(trim)) {
      listBuf.push(h("li", { key: "li-" + i }, renderMarkdownLinks(trim.replace(/^(?:[-*+]|\d+\.)\s+/, ""))));
    } else if (/^>\s?/.test(trim)) {
      flushList(i);
      out.push(h("div", { key: "q-" + i, className: "wb-bp-note" }, renderMarkdownLinks(trim.replace(/^>\s?/, ""))));
    } else {
      flushList(i);
      out.push(h("p", { key: "p-" + i, style: { margin: "3px 0", lineHeight: 1.7 } }, renderMarkdownLinks(line)));
    }
  }
  flushList(lines.length);
  if (inCode && codeBuf.length) out.push(h("pre", { key: "code-end", className: "wb-manual-pre", style: { maxHeight: "none" } }, codeBuf.join("\n")));
  return out;
}

function renderGalleryBox(v, slotKey) {
  var metaEntry = Array.isArray(v.items) && v.items.length ? null : ensurePreviewMeta(v);
  var items = (Array.isArray(v.items) && v.items.length)
    ? v.items
    : (metaEntry && metaEntry.data && Array.isArray(metaEntry.data.items) ? metaEntry.data.items : []);
  if (!items.length) {
    if (metaEntry && metaEntry.loading) return h("p", { className: "wb-muted" }, "正在加载图集预览…");
    if (isImagePath(v.filePath || v.url)) {
      return h("img", { src: previewSrcFor(v), alt: v.label || v.versionId, className: "wb-preview-img" });
    }
    return h("p", { className: "wb-muted" }, "当前文件夹里还没有可预览的图片。");
  }
  var key = String(slotKey || "single") + ":" + String(v.versionId || "");
  var idx = Number(galleryPageBySlot[key] || 0);
  if (isNaN(idx) || idx < 0 || idx >= items.length) idx = 0;
  var curItem = items[idx] || items[0];
  var imgUrl = previewSrcFor(v, idx);
  var setPage = function (nextIdx) {
    galleryPageBySlot[key] = Math.max(0, Math.min(items.length - 1, nextIdx));
    store.set({ previewPageTick: (store.get().previewPageTick || 0) + 1 });
  };
  return h("div", {
    className: "wb-card", "data-preview-gallery": "true",
    style: { flex: 1, minHeight: 220, display: "flex", flexDirection: "column", gap: 6, overflow: "hidden" },
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between", flexShrink: 0 } },
    h("span", { style: { fontSize: 11.5, fontWeight: 600 } },
      "第 " + (idx + 1) + " / " + items.length + " 页" + (curItem && curItem.label ? (" · " + curItem.label) : "")),
    h("div", { className: "wb-row" },
      items.length > 1 ? h("button", { type: "button", className: "wb-btn", "data-gallery-prev": "true", disabled: idx <= 0, onClick: function () { setPage(idx - 1); } }, "← 上一页") : null,
      items.length > 1 ? h("button", { type: "button", className: "wb-btn", "data-gallery-next": "true", disabled: idx >= items.length - 1, onClick: function () { setPage(idx + 1); } }, "下一页 →") : null,
      h("a", { href: safeLinkHref(imgUrl), target: "_blank", rel: "noreferrer", className: "wb-btn", style: { textDecoration: "none" } }, "放大看原图 ↗"))),
  h("a", {
    href: safeLinkHref(imgUrl), target: "_blank", rel: "noreferrer", title: "点击在新窗口查看大图",
    style: { flex: 1, minHeight: 150, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  }, h("img", { src: imgUrl, alt: (curItem && curItem.label) || v.label || v.versionId, className: "wb-preview-img", style: { maxHeight: "100%", maxWidth: "100%" } })),
  items.length > 1 ? h("div", {
    "data-gallery-thumbs": "true",
    style: { display: "flex", gap: 6, overflowX: "auto", padding: "4px 2px", flexShrink: 0 },
  }, items.map(function (it, k) {
    var active = k === idx;
    return h("button", {
      key: String(k) + "-" + String((it && it.path) || ""), type: "button",
      "data-gallery-thumb": String(k), "data-active": active ? "true" : "false",
      title: (it && it.label) || ("第 " + (k + 1) + " 页"),
      onClick: function () { setPage(k); },
      style: {
        flexShrink: 0, width: 54, padding: 2, borderRadius: 6, cursor: "pointer", background: "transparent",
        border: active ? ("2px solid " + C.link) : "1px solid rgba(100,116,139,.3)",
        display: "flex", flexDirection: "column", alignItems: "center", gap: 2,
      },
    },
    h("img", { src: previewSrcFor(v, k), alt: String(k + 1), style: { width: 46, height: 34, objectFit: "cover", borderRadius: 4 } }),
    h("span", { style: { fontSize: 9.5, color: active ? C.link : C.muted } }, String(k + 1)));
  })) : null);
}

function renderMarkdownBox(v) {
  var entry = ensurePreviewMeta(v);
  if (!entry || entry.loading) return h("div", { className: "wb-card", "data-preview-markdown": "true" }, h("p", { className: "wb-muted" }, "正在加载文档内容…"));
  if (entry.error || !entry.data) return h("div", { className: "wb-card", "data-preview-markdown": "true" }, h("p", { className: "wb-muted", style: { color: C.danger } }, "读取文档失败：" + (entry.error || "暂无内容")));
  var d = entry.data;
  return h("div", {
    className: "wb-card", "data-preview-markdown": "true",
    style: { flex: 1, minHeight: 200, overflow: "auto", padding: "12px 14px", display: "block" },
  },
  d.truncated ? h("p", { className: "wb-muted", style: { marginBottom: 6 } }, "文件较长，当前展示前段内容。") : null,
  renderMarkdownBlocks(d.text || ""));
}

function renderTableBox(v) {
  var entry = ensurePreviewMeta(v);
  if (!entry || entry.loading) return h("div", { className: "wb-card", "data-preview-table": "true" }, h("p", { className: "wb-muted" }, "正在加载表格预览…"));
  if (entry.error || !entry.data) return h("div", { className: "wb-card", "data-preview-table": "true" }, h("p", { className: "wb-muted", style: { color: C.danger } }, "读取表格失败：" + (entry.error || "暂无内容")));
  var d = entry.data;
  if (d.kind === "markdown" && typeof d.text === "string") return renderMarkdownBox(v);
  var cols = Array.isArray(d.columns) ? d.columns : [];
  var rows = Array.isArray(d.rows) ? d.rows : [];
  return h("div", {
    className: "wb-card", "data-preview-table": "true",
    style: { flex: 1, minHeight: 200, overflow: "auto", padding: 8, display: "flex", flexDirection: "column", gap: 6 },
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
    h("span", { className: "wb-muted" }, "共 " + String(typeof d.totalRows === "number" ? d.totalRows : rows.length) + " 行" + (d.truncated ? "（已展示前 " + rows.length + " 行）" : ""))),
  cols.length ? h("table", { style: { width: "100%", borderCollapse: "collapse", fontSize: 11.5 } },
    h("thead", null, h("tr", null, cols.map(function (col, ci) {
      return h("th", { key: ci, style: { textAlign: "left", padding: "5px 8px", borderBottom: "1px solid rgba(100,116,139,.3)", background: "rgba(51,112,255,.06)", whiteSpace: "nowrap" } }, String(col));
    }))),
    h("tbody", null, rows.map(function (row, ri) {
      return h("tr", { key: ri, style: { background: ri % 2 === 1 ? "rgba(100,116,139,.05)" : "transparent" } },
        cols.map(function (_c, ci) {
          return h("td", { key: ci, style: { padding: "4px 8px", borderBottom: "1px solid rgba(100,116,139,.14)", verticalAlign: "top" } }, String((row && row[ci]) != null ? row[ci] : ""));
        }));
    }))) : h("p", { className: "wb-muted" }, "表格暂无数据。"));
}

function previewBox(v, frameCls, slotKey) {
  var kind = effectivePreviewKind(v);
  var rawRef = String((v && (v.url || v.filePath)) || "");
  if (/\.(mp4|webm)(\?|#|$)/i.test(rawRef)) {
    return h("video", { src: previewSrcFor(v), controls: true, playsInline: true, style: { width: "100%", height: "100%", background: "#000" } });
  }
  if (kind === "images") return renderGalleryBox(v, slotKey);
  if (kind === "markdown") return renderMarkdownBox(v);
  if (kind === "table") return renderTableBox(v);
  return h("iframe", {
    src: previewSrcFor(v), title: v.label || v.versionId, className: frameCls || "wb-preview-frame",
    sandbox: "allow-scripts allow-forms allow-same-origin allow-modals allow-popups",
  });
}

function previewBody(state) {
  var pv = state.previews || { versions: [], currentVersionId: null, approvedVersionId: null };
  var versions = Array.isArray(pv.versions) ? pv.versions : [];
  if (versions.length > 0) {
    var activeId = state.selectedPreviewId || pv.approvedVersionId || pv.currentVersionId || versions[versions.length - 1].versionId;
    var active = versions.find(function (v) { return v.versionId === activeId; }) || versions[versions.length - 1];
    var isApproved = active.versionId === pv.approvedVersionId;
    var kind = effectivePreviewKind(active);
    var src = previewSrcFor(active);
    var compareMode = state.previewMode === "compare" && versions.length >= 2;
    var leftV = versions.find(function (v) { return v.versionId === state.compareLeftId; }) || versions[0];
    var rightV = versions.find(function (v) { return v.versionId === state.compareRightId; }) || active;
    return h("div", { className: "wb-preview-body", "data-cursor-anchor": "preview", "data-preview-kind": kind },
      h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
        h("div", { className: "wb-row" }, versions.map(function (v) {
          var sel = v.versionId === active.versionId;
          var mark = v.versionId === pv.approvedVersionId ? " ✓" : "";
          return h("button", {
            key: v.versionId, type: "button", className: "wb-tab", "data-active": sel ? "true" : "false",
            onClick: function () { store.set({ selectedPreviewId: v.versionId }); },
          }, (v.label || v.versionId) + mark);
        })),
        h("div", { className: "wb-row" },
          !isApproved ? h("button", {
            type: "button", className: "wb-btn", "data-tone": "link", "data-approve-preview": "true",
            onClick: function () { approvePreview(active.versionId); },
          }, typeof wbIcon === "function" ? wbIcon("check", 13) : null, "满意定稿") : h("span", { className: "wb-chip" }, "已定稿"),
          h("button", {
            type: "button", className: "wb-btn", "data-preview-feedback-btn": "true",
            onClick: function () { store.set({ previewFeedbackOpen: !state.previewFeedbackOpen }); },
          }, typeof wbIcon === "function" ? wbIcon("edit", 13) : null, "提修改意见"),
          h("button", {
            type: "button", className: "wb-btn", "data-preview-jump-coordinator": "true",
            title: "收起预览窗口，回到对话主控",
            onClick: function () { jumpToCoordinator({ fromAuto: false }); },
          }, typeof wbIcon === "function" ? wbIcon("back", 13) : null, "回到主控"),
          h("button", {
            type: "button", className: "wb-btn", "data-preview-auto-jump": "true",
            "data-active": state.autoJumpCoordinator ? "true" : "false",
            title: "开启后，定稿或发完意见会自动切回对话主控",
            onClick: function () { toggleAutoJumpCoordinator(); },
          }, typeof wbIcon === "function" ? wbIcon("sync", 12) : null, "自动跳回：" + (state.autoJumpCoordinator ? "开" : "关")),
          versions.length >= 2 ? tabBtn("单版", !compareMode, function () { store.set({ previewMode: "single" }); }) : null,
          versions.length >= 2 ? tabBtn("对比", compareMode, function () {
            store.set({ previewMode: "compare", compareLeftId: state.compareLeftId || versions[0].versionId, compareRightId: state.compareRightId || active.versionId });
          }) : null)),
      state.previewFeedbackOpen ? h("div", { className: "wb-row" },
        h("input", {
          className: "wb-input", style: { flex: 1 }, "data-preview-feedback-input": "true",
          value: state.previewFeedbackText || "", placeholder: "哪一页或哪一处需要调整？回车直接告诉 AI…",
          onChange: function (e) { store.set({ previewFeedbackText: e.target.value }); },
          onKeyDown: function (e) {
            if (e && e.key === "Enter" && !isImeComposing(e) && String(state.previewFeedbackText || "").trim()) {
              sendPreviewFeedback(active.versionId, state.previewFeedbackText);
            }
          },
        }),
        h("button", {
          type: "button", className: "wb-btn", "data-tone": "link",
          onClick: function () {
            if (String(state.previewFeedbackText || "").trim()) sendPreviewFeedback(active.versionId, state.previewFeedbackText);
          },
        }, "发送修改意见")) : null,
      !compareMode && kind === "web" ? h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
        h("span", { className: "wb-muted" }, active.filePath),
        h("a", { href: safeLinkHref(src), target: "_blank", rel: "noreferrer", style: { color: C.link, fontSize: 11 } }, "新窗口打开 ↗")) : null,
      compareMode
        ? h("div", { className: "wb-compare-grid", "data-preview-compare": "true" },
          [{ key: "left", ver: leftV, field: "compareLeftId" }, { key: "right", ver: rightV, field: "compareRightId" }].map(function (slot) {
            return h("div", { key: slot.key, className: "wb-compare-cell" },
              h("select", {
                className: "wb-input", value: slot.ver.versionId,
                onChange: function (e) { var p = {}; p[slot.field] = e.target.value; store.set(p); },
              }, versions.map(function (v) { return h("option", { key: v.versionId, value: v.versionId }, v.label || v.versionId); })),
              previewBox(slot.ver, "wb-preview-frame", slot.key));
          }))
        : previewBox(active, "wb-preview-frame", "single"));
  }
  var p = state.preview;
  if (p && (p.url || p.path)) {
    return h("div", { className: "wb-card", "data-cursor-anchor": "preview" },
      h("h4", { className: "wb-card-title" }, "已定稿成品：" + (p.label || "未命名")),
      h("a", { href: safeLinkHref(p.url || p.path), target: "_blank", rel: "noreferrer", style: { color: C.link, fontSize: 12, wordBreak: "break-all" } }, p.url || p.path),
      p.note ? h("p", { className: "wb-muted" }, renderMarkdownLinks(p.note)) : null);
  }
  return h("div", { "data-cursor-anchor": "preview" },
    emptyState("preview", "暂无可预览成品", "让 AI 生成网页、图片、文档或表格放到这里，就可以直接查看和提修改意见。"));
}
