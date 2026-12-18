/* Three-track local knowledge & asset vault panel body (pure ES5 classic script). */
var VAULT_KIND_META = {
  "asset-card": { label: "能力资产卡", hint: "动工前核对已有能力与组件" },
  knowledge: { label: "思维知识库", hint: "设计哲学、坑位与方法论" },
  exemplar: { label: "原典样板库", hint: "可参照的完整原典与范例" }
};
var VAULT_KIND_ORDER = ["asset-card", "knowledge", "exemplar"];

var vaultUi = {
  loaded: false, loadedWs: "", loading: false, busyId: "", error: "", filter: "all", mounts: [],
  formOpen: false, formDir: "", formName: "", formKind: "asset-card", formSummary: "",
  previewMountId: "", previewPath: "", previewDoc: null, previewLoading: false, previewError: ""
};
function vaultTouch() { store.set({ vaultRev: (store.get().vaultRev || 0) + 1 }); }
function vaultPatch(patch) { Object.assign(vaultUi, patch || {}); vaultTouch(); }
function vaultKindInfo(kind) { return VAULT_KIND_META[kind] || VAULT_KIND_META.knowledge; }

function loadVaultPanelData(silent, deferNotice) {
  if (typeof fetch !== "function") return null;
  var ws = (store.get().workspaceDir || "");
  vaultUi.loading = true;
  vaultUi.loadedWs = ws;
  if (!silent && !deferNotice) vaultPatch({ loading: true, error: "" });
  return fetchJson(withContextQuery(API + "/vault")).then(function (res) {
    var list = res && Array.isArray(res.mounts) ? res.mounts : [];
    vaultPatch({ loaded: true, loadedWs: ws, loading: false, error: "", mounts: list });
    return res;
  }).catch(function (err) {
    vaultPatch({ loaded: true, loadedWs: ws, loading: false, error: String((err && err.message) || err) });
    return null;
  });
}

function refreshVaultIfLoaded() {
  if (vaultUi.loaded || (store.get().panels && store.get().panels["knowledge-vault"])) {
    loadVaultPanelData(true);
  }
}

function loadVaultDocPreview(mountId, relPath) {
  if (typeof fetch !== "function") return null;
  var q = API + "/vault/doc?mountId=" + encodeURIComponent(mountId);
  if (relPath) q += "&path=" + encodeURIComponent(relPath);
  vaultPatch({ previewMountId: mountId, previewPath: relPath || "", previewLoading: true, previewError: "" });
  return fetchJson(withContextQuery(q)).then(function (doc) {
    if (vaultUi.previewMountId !== mountId) return doc;
    vaultPatch({
      previewLoading: false,
      previewError: "",
      previewDoc: doc,
      previewPath: (doc && doc.path) || relPath || ""
    });
    return doc;
  }).catch(function (err) {
    if (vaultUi.previewMountId !== mountId) return null;
    vaultPatch({ previewLoading: false, previewDoc: null, previewError: String((err && err.message) || err) });
    return null;
  });
}

function submitVaultMount() {
  var dir = String(vaultUi.formDir || "").trim();
  if (!dir) { flash("请先填写或浏览选择一个本地文件夹"); return; }
  var fallbackName = dir.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "本地资料库";
  var payload = {
    dir: dir,
    name: String(vaultUi.formName || "").trim() || fallbackName,
    kind: vaultUi.formKind || "knowledge",
    summary: String(vaultUi.formSummary || "").trim()
  };
  vaultPatch({ busyId: "__mount__", error: "" });
  postJson(withContextQuery(API + "/vault/mount"), payload).then(function (res) {
    var list = res && Array.isArray(res.mounts) ? res.mounts : vaultUi.mounts;
    vaultPatch({
      busyId: "", loaded: true, mounts: list,
      formOpen: false, formDir: "", formName: "", formSummary: ""
    });
    flash("已添加资料文件夹：" + payload.name);
    loadState();
  }).catch(function (err) {
    vaultPatch({ busyId: "" });
    flash("添加失败：" + String((err && err.message) || err));
  });
}

function runVaultToggle(mount, remove) {
  var body = remove ? { id: mount.id, remove: true } : { id: mount.id, enabled: !mount.enabled };
  vaultPatch({ busyId: mount.id });
  postJson(withContextQuery(API + "/vault/toggle"), body).then(function (res) {
    var list = res && Array.isArray(res.mounts) ? res.mounts : vaultUi.mounts;
    var patch = { busyId: "", loaded: true, mounts: list };
    if (remove && vaultUi.previewMountId === mount.id) {
      patch.previewMountId = ""; patch.previewDoc = null; patch.previewPath = ""; patch.previewError = "";
    }
    vaultPatch(patch);
    flash(remove ? ("已移除：" + mount.name) : (mount.enabled ? ("已停用：" + mount.name) : ("已启用：" + mount.name)));
    loadState();
  }).catch(function (err) {
    vaultPatch({ busyId: "" });
    flash("操作失败：" + String((err && err.message) || err));
  });
}

function pickVaultFolder(state) {
  if (typeof openWorkbenchDirPickerModal !== "function") {
    flash("请直接粘贴本地文件夹路径");
    return;
  }
  openWorkbenchDirPickerModal({ defaultPath: vaultUi.formDir || (state && state.workspaceDir) || "" }).then(function (chosen) {
    if (!chosen) return;
    var base = String(chosen).replace(/[\\/]+$/, "").split(/[\\/]/).pop() || "";
    vaultPatch({ formDir: chosen, formName: vaultUi.formName || base });
  });
}

function renderVaultForm(state) {
  if (!vaultUi.formOpen) return null;
  var busy = vaultUi.busyId === "__mount__";
  return h("div", { className: "wb-card", "data-vault-form": "true" },
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("h4", { className: "wb-card-title" }, typeof wbIcon === "function" ? wbIcon("folder", 13) : null, "添加本地资料文件夹"),
      h("span", { className: "wb-muted" }, "平时只记目录名片，用到时 AI 再整篇细读")),
    h("div", { className: "wb-field" },
      h("span", null, "文件夹路径"),
      h("div", { className: "wb-row" },
        h("input", {
          className: "wb-input", style: { flex: 1 }, value: vaultUi.formDir,
          "data-vault-dir-input": "true", placeholder: "粘贴文件夹路径，或点右侧浏览选择…",
          onChange: function (e) { vaultPatch({ formDir: e.target.value }); }
        }),
        h("button", {
          type: "button", className: "wb-btn", "data-vault-browse": "true",
          onClick: function () { pickVaultFolder(state); }
        }, "浏览文件夹"))),
    h("div", { className: "wb-field" },
      h("span", null, "所属分类"),
      h("div", { className: "wb-row" }, VAULT_KIND_ORDER.map(function (kid) {
        var meta = vaultKindInfo(kid);
        return h("button", {
          key: kid, type: "button", className: "wb-pill",
          "data-active": vaultUi.formKind === kid ? "true" : "false",
          "data-vault-kind-opt": kid,
          onClick: function () { vaultPatch({ formKind: kid }); }
        }, meta.label);
      }))),
    h("div", { className: "wb-field" },
      h("span", null, "名称"),
      h("input", {
        className: "wb-input", value: vaultUi.formName, "data-vault-name-input": "true",
        placeholder: "例如：项目能力资产卡、论文写作经验库",
        onChange: function (e) { vaultPatch({ formName: e.target.value }); }
      })),
    h("div", { className: "wb-field" },
      h("span", null, "一句话适用场景（帮助 AI 判断什么时候先读它）"),
      h("input", {
        className: "wb-input", value: vaultUi.formSummary, "data-vault-summary-input": "true",
        placeholder: "例如：做界面或改架构前先看这里，避免重造轮子",
        onChange: function (e) { vaultPatch({ formSummary: e.target.value }); },
        onKeyDown: function (e) { if (e && e.key === "Enter" && !isImeComposing(e)) submitVaultMount(); }
      })),
    h("div", { className: "wb-row", style: { justifyContent: "flex-end" } },
      h("button", { type: "button", className: "wb-btn", onClick: function () { vaultPatch({ formOpen: false }); } }, "取消"),
      h("button", {
        type: "button", className: "wb-btn", "data-tone": "link", "data-vault-submit": "true",
        disabled: busy, onClick: submitVaultMount
      }, busy ? "添加中…" : "确认添加")));
}

function renderVaultPreview(m) {
  if (vaultUi.previewMountId !== m.id) return null;
  var files = Array.isArray(m.files) ? m.files : [];
  var doc = vaultUi.previewDoc;
  return h("div", { className: "wb-manual-drawer", "data-vault-preview": m.id },
    files.length > 0 ? h("div", { className: "wb-row" }, files.slice(0, 18).map(function (f) {
      var active = vaultUi.previewPath === f.path;
      return h("button", {
        key: f.path, type: "button", className: "wb-pill",
        "data-active": active ? "true" : "false", title: f.path,
        onClick: function () { loadVaultDocPreview(m.id, f.path); }
      }, f.title || f.path);
    })) : null,
    vaultUi.previewLoading
      ? h("p", { className: "wb-muted" }, "正在读取文档正文…")
      : (vaultUi.previewError
        ? h("p", { className: "wb-muted", style: { color: C.danger } }, "读取失败：" + vaultUi.previewError)
        : (doc ? h("div", { style: { display: "grid", gap: 5 } },
          h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
            h("strong", { style: { fontSize: 11 } }, (doc.title || doc.path || "文档预览") + (doc.truncated ? "（已截断）" : "")),
            h("span", { className: "wb-muted" }, doc.path || "")),
          h("pre", { className: "wb-manual-pre", "data-vault-doc-content": "true" }, String(doc.content || ""))) : null)));
}

function renderVaultCard(m) {
  var meta = vaultKindInfo(m.kind);
  var busy = vaultUi.busyId === m.id;
  var isOpen = vaultUi.previewMountId === m.id;
  var missing = m.exists === false;
  return h("div", {
    key: m.id, className: "wb-card", "data-vault-card": m.id,
    style: { opacity: m.enabled ? 1 : 0.66 }
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
    h("div", { className: "wb-row", style: { gap: 5 } },
      h("span", { className: "wb-bridge-badge", "data-tone": m.kind === "asset-card" ? "det" : (m.kind === "exemplar" ? "warn" : "ok") }, meta.label),
      h("strong", { style: { fontSize: 12 } }, m.name || m.id),
      m.source === "auto" ? h("span", { className: "wb-bridge-pill" }, "自动发现") : null),
    h("span", { className: "wb-state", "data-on": m.enabled && !missing ? "true" : "false" },
      missing ? "目录不存在" : (m.enabled ? "已启用" : "已停用"))),
  h("p", { className: "wb-muted", style: { color: C.text } }, m.summary || meta.hint),
  h("div", { className: "wb-bridge-path" },
    (typeof m.fileCount === "number" ? ("共 " + m.fileCount + " 份资料 · ") : "") + String(m.dir || "")),
  h("div", { className: "wb-row", style: { justifyContent: "flex-end" } },
    h("button", {
      type: "button", className: "wb-btn", "data-tone": isOpen ? "plain" : "link", "data-vault-preview-btn": m.id,
      disabled: missing,
      onClick: function () {
        if (isOpen) vaultPatch({ previewMountId: "", previewDoc: null, previewPath: "", previewError: "" });
        else loadVaultDocPreview(m.id, m.overviewFile || "");
      }
    }, isOpen ? "收起预览" : "预览"),
    h("button", {
      type: "button", className: "wb-btn", "data-vault-toggle-btn": m.id, disabled: busy,
      onClick: function () { runVaultToggle(m, false); }
    }, m.enabled ? "停用" : "启用"),
    h("button", {
      type: "button", className: "wb-btn", "data-tone": "warn", "data-vault-remove-btn": m.id, disabled: busy,
      onClick: function () { runVaultToggle(m, true); }
    }, "移除")),
  renderVaultPreview(m));
}

function vaultBody(state) {
  var ws = (state && state.workspaceDir) || "";
  if ((!vaultUi.loaded || vaultUi.loadedWs !== ws) && !vaultUi.loading && typeof fetch === "function") {
    loadVaultPanelData(false, true);
  }
  var allMounts = vaultUi.loaded ? vaultUi.mounts : ((state && state.vault && Array.isArray(state.vault.mounts)) ? state.vault.mounts : []);
  var shown = vaultUi.filter === "all" ? allMounts : allMounts.filter(function (m) { return m.kind === vaultUi.filter; });
  return h("div", { style: { display: "grid", gap: 9 }, "data-vault-body": "true" },
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("strong", { style: { fontSize: 12.5, display: "inline-flex", alignItems: "center", gap: 6 } }, typeof wbIcon === "function" ? wbIcon("vault", 14) : null, "我的资料库"),
      h("span", { className: "wb-muted", style: { fontSize: 10.5 } }, "不知道怎么用？直接在对话框里问 AI 就行")),
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("div", { className: "wb-tabs", style: { flexWrap: "wrap" } },
        tabBtn("全部", vaultUi.filter === "all", function () { vaultPatch({ filter: "all" }); }),
        VAULT_KIND_ORDER.map(function (kid) {
          var meta = vaultKindInfo(kid);
          return h("button", {
            key: kid, type: "button", className: "wb-tab",
            "data-active": vaultUi.filter === kid ? "true" : "false",
            onClick: function () { vaultPatch({ filter: kid }); }
          }, meta.label);
        })),
      h("div", { className: "wb-row" },
        h("button", { type: "button", className: "wb-btn", onClick: function () { loadVaultPanelData(false); } }, "刷新"),
        h("button", {
          type: "button", className: "wb-btn", "data-tone": "link", "data-vault-add-btn": "true",
          onClick: function () { vaultPatch({ formOpen: !vaultUi.formOpen }); }
        }, vaultUi.formOpen ? "收起" : "＋ 添加资料文件夹"))),
    renderVaultForm(state),
    vaultUi.error ? h("p", { className: "wb-muted", style: { color: C.danger } }, "加载失败：" + vaultUi.error) : null,
    shown.length > 0
      ? h("div", { style: { display: "grid", gap: 8 } }, shown.map(renderVaultCard))
      : emptyState("vault",
        allMounts.length ? "这个分类下还没有资料文件夹" : "还没有添加本地资料文件夹",
        "点右上角「＋ 添加资料文件夹」，把常用的参考资料、写作经验和范例模板加进来，AI 会在相关任务里主动细读。不知道怎么用？直接在对话框里问 AI 就行。"));
}
