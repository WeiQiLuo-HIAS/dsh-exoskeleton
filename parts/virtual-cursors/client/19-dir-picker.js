/* Legacy web-mode directory picker fallback: yields automatically to Electron and DSH 0.3.0+ native Miller browser (pure ES5). */
var FS_DIRS_URL = API + "/fs-dirs";
var dirPickerRetryTimer = null;
var activeDirPickerPromise = null;
var dirPickerEscapeHandler = null;

function hasNativeDirBrowser(ctx) {
  if (typeof window !== "undefined" && window.__DSH_DIRECTORY_PICKER__) return true;
  var c = ctx || (typeof hostCtx !== "undefined" ? hostCtx : null);
  if (c && typeof c.get === "function") {
    try {
      var ws = c.get("uiWorkspace");
      if (ws && typeof ws.listDirectory === "function") return true;
    } catch (e) {}
    try {
      var dp = c.get("directoryPicker");
      if (dp && typeof dp.list === "function") return true;
    } catch (e2) {}
    try {
      var slots = c.get("slots");
      if (slots && typeof slots.entries === "function") {
        var entries = slots.entries("directoryPicker.browse") || slots.entries("workspace.directoryBrowser");
        if (Array.isArray(entries) && entries.length > 0) return true;
      }
    } catch (e3) {}
  }
  return false;
}

function isWebDirPickerMode(ctx) {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  if (hasNativeDirBrowser(ctx)) return false;
  var ua = (typeof navigator !== "undefined" && navigator && navigator.userAgent) ? String(navigator.userAgent) : "";
  return !/Electron/i.test(ua);
}

function clearDirPickerTimers() {
  if (dirPickerRetryTimer !== null) {
    try { clearTimeout(dirPickerRetryTimer); } catch (e) {}
    dirPickerRetryTimer = null;
  }
}

function normalizeDirEntries(res) {
  var raw = (res && (res.dirs || res.folders || res.entries || res.items)) || [];
  if (!Array.isArray(raw)) return [];
  var out = [];
  for (var i = 0; i < raw.length; i += 1) {
    var item = raw[i];
    if (!item) continue;
    if (typeof item === "string") out.push({ name: item, path: item });
    else if (typeof item === "object") {
      var nm = String(item.name || item.label || item.path || "").trim();
      var pt = String(item.path || item.fullPath || nm).trim();
      if (pt) out.push({ name: nm || pt, path: pt });
    }
  }
  return out;
}

function normalizeQuickJumps(res) {
  var out = [], seen = {};
  var push = function (label, p) {
    var ps = String(p || "").trim();
    if (!ps || seen[ps]) return;
    seen[ps] = true;
    out.push({ label: String(label || ps), path: ps });
  };
  var list = (res && (res.quickJumps || res.shortcuts || res.roots)) || [];
  if (Array.isArray(list)) {
    for (var i = 0; i < list.length; i += 1) {
      var x = list[i];
      if (typeof x === "string") push(x, x);
      else if (x && typeof x === "object" && x.path) push(x.label || x.name || x.path, x.path);
    }
  }
  if (res && (res.homeDir || res.home)) push("用户主目录", res.homeDir || res.home);
  if (res && (res.desktopDir || res.desktop)) push("桌面", res.desktopDir || res.desktop);
  if (res && (res.documentsDir || res.documents)) push("文档", res.documentsDir || res.documents);
  var drives = res && Array.isArray(res.drives) ? res.drives : [];
  for (var j = 0; j < drives.length; j += 1) push(drives[j], drives[j]);
  return out;
}

function dpEl(tag, css, text, attrs) {
  var el = document.createElement(tag);
  if (css && el.style) Object.keys(css).forEach(function (k) { el.style[k] = css[k]; });
  if (text !== undefined && text !== null) el.textContent = String(text);
  if (attrs && typeof el.setAttribute === "function") Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
  return el;
}

function dpBtn(text, css, onClick, attrs) {
  var b = dpEl("button", css, text, attrs);
  b.type = "button";
  if (typeof onClick === "function") b.onclick = onClick;
  return b;
}

function fsDirsRequest(payload) {
  if (typeof fetch !== "function") return Promise.reject(new Error("当前环境不支持网络请求"));
  return postJson(withContextQuery(FS_DIRS_URL), payload);
}

function openWorkbenchDirPickerModal(opts) {
  if (activeDirPickerPromise) return activeDirPickerPromise;
  if (typeof document === "undefined" || typeof document.createElement !== "function" || !document.body) return Promise.resolve(null);
  activeDirPickerPromise = new Promise(function (resolve) {
    var settled = false;
    var st = { currentPath: (opts && opts.defaultPath) ? String(opts.defaultPath) : "", parentPath: "", dirs: [], jumps: [], loading: true, error: "", mkdirOpen: false };
    var btnCss = { padding: "5px 10px", borderRadius: "7px", border: "1px solid rgba(15,23,42,0.16)", background: "#f8fafc", cursor: "pointer", fontSize: "12px" };
    var pillBtn = { padding: "5px 12px", borderRadius: "999px", border: "1px solid rgba(15,23,42,0.16)", background: "#ffffff", cursor: "pointer", fontSize: "12px" };
    var backdrop = dpEl("div", { position: "fixed", left: "0", top: "0", width: "100vw", height: "100vh", background: "rgba(15,23,42,0.52)", zIndex: "9999", display: "flex", alignItems: "center", justifyContent: "center", padding: "16px", boxSizing: "border-box" }, null, { "data-wb-dir-picker": "true" });
    var card = dpEl("div", { width: "min(560px, 94vw)", maxHeight: "82vh", display: "flex", flexDirection: "column", gap: "10px", padding: "14px 16px", borderRadius: "14px", background: "#ffffff", color: "#1f2329", border: "1px solid rgba(15,23,42,0.14)", boxShadow: "0 24px 60px rgba(15,23,42,0.28)", fontFamily: "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Microsoft YaHei',sans-serif", fontSize: "12.5px", boxSizing: "border-box" });
    var finish = function (val) {
      if (settled) return;
      settled = true;
      activeDirPickerPromise = null;
      if (dirPickerEscapeHandler && typeof window.removeEventListener === "function") window.removeEventListener("keydown", dirPickerEscapeHandler);
      dirPickerEscapeHandler = null;
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      resolve(val || null);
    };
    var head = dpEl("div", { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" });
    head.appendChild(dpEl("strong", { fontSize: "14px" }, "📁 选择工作区文件夹"));
    head.appendChild(dpBtn("×", { border: "none", background: "transparent", cursor: "pointer", fontSize: "16px", color: "#646a73", padding: "2px 6px" }, function () { finish(null); }));
    var jumpsRow = dpEl("div", { display: "flex", flexWrap: "wrap", gap: "6px" });
    var pathRow = dpEl("div", { display: "flex", alignItems: "center", gap: "6px" });
    var pathInput = dpEl("input", { flex: "1", minWidth: "0", padding: "6px 9px", borderRadius: "7px", border: "1px solid rgba(15,23,42,0.18)", fontSize: "12px", outline: "none" }, null, { "data-dir-picker-input": "true" });
    pathInput.type = "text"; pathInput.placeholder = "输入完整文件夹路径后按回车…";
    var upBtn = dpBtn("↑ 上一级", btnCss, function () { if (st.parentPath) loadDir(st.parentPath); });
    pathRow.appendChild(pathInput);
    pathRow.appendChild(dpBtn("前往", btnCss, function () { loadDir(String(pathInput.value || "").trim()); }));
    pathRow.appendChild(upBtn);
    var statusEl = dpEl("div", { fontSize: "11.5px", color: "#646a73", minHeight: "16px" }, "");
    var listEl = dpEl("div", { maxHeight: "240px", minHeight: "140px", overflowY: "auto", display: "flex", flexDirection: "column", gap: "4px", padding: "6px", borderRadius: "9px", border: "1px solid rgba(15,23,42,0.1)", background: "#f8fafc" });
    var mkdirRow = dpEl("div", { display: "none", alignItems: "center", gap: "6px" });
    var mkdirInput = dpEl("input", { flex: "1", minWidth: "0", padding: "5px 8px", borderRadius: "7px", border: "1px solid rgba(51,112,255,0.4)", fontSize: "12px", outline: "none" }, null, { "data-dir-picker-mkdir-input": "true" });
    mkdirInput.type = "text"; mkdirInput.placeholder = "输入新文件夹名称…";
    var doMkdir = function () {
      var name = String(mkdirInput.value || "").trim();
      if (!name) return;
      st.loading = true; st.error = ""; renderModal();
      fsDirsRequest({ action: "mkdir", path: st.currentPath, parentPath: st.currentPath, name: name }).then(function (res) {
        if (settled) return;
        mkdirInput.value = ""; st.mkdirOpen = false;
        loadDir((res && (res.createdPath || res.path || res.currentPath)) || st.currentPath);
      }).catch(function (err) {
        if (settled) return;
        st.loading = false; st.error = String((err && err.message) || err || "新建文件夹失败"); renderModal();
      });
    };
    mkdirRow.appendChild(mkdirInput);
    mkdirRow.appendChild(dpBtn("创建", { padding: "5px 11px", borderRadius: "7px", border: "1px solid #3370ff", background: "#3370ff", color: "#fff", cursor: "pointer", fontSize: "12px" }, doMkdir));
    var foot = dpEl("div", { display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px", paddingTop: "4px" });
    var footRight = dpEl("div", { display: "flex", alignItems: "center", gap: "8px" });
    footRight.appendChild(dpBtn("取消", pillBtn, function () { finish(null); }, { "data-dir-picker-cancel": "true" }));
    footRight.appendChild(dpBtn("选择此文件夹", Object.assign({}, pillBtn, { border: "1px solid #3370ff", background: "#3370ff", color: "#ffffff", fontWeight: "600" }), function () { finish(String(st.currentPath || pathInput.value || "").trim() || null); }, { "data-dir-picker-confirm": "true" }));
    foot.appendChild(dpBtn("+ 新建文件夹", pillBtn, function () {
      st.mkdirOpen = !st.mkdirOpen; renderModal();
      if (st.mkdirOpen && typeof mkdirInput.focus === "function") mkdirInput.focus();
    }, { "data-dir-picker-new": "true" }));
    foot.appendChild(footRight);
    card.appendChild(head); card.appendChild(jumpsRow); card.appendChild(pathRow); card.appendChild(statusEl); card.appendChild(listEl); card.appendChild(mkdirRow); card.appendChild(foot);
    backdrop.appendChild(card);

    function renderModal() {
      pathInput.value = st.currentPath || "";
      upBtn.disabled = !st.parentPath || st.loading;
      mkdirRow.style.display = st.mkdirOpen ? "flex" : "none";
      statusEl.textContent = st.error ? ("⚠️ " + st.error) : (st.loading ? "正在读取目录…" : (st.currentPath || "请选择目录"));
      statusEl.style.color = st.error ? "#dc2626" : "#646a73";
      jumpsRow.innerHTML = "";
      st.jumps.forEach(function (j) {
        jumpsRow.appendChild(dpBtn(j.label, { padding: "3px 9px", borderRadius: "999px", border: "1px solid rgba(51,112,255,0.28)", background: "rgba(51,112,255,0.07)", color: "#2563eb", cursor: "pointer", fontSize: "11.5px" }, function () { loadDir(j.path); }));
      });
      listEl.innerHTML = "";
      if (st.loading && !st.dirs.length) listEl.appendChild(dpEl("div", { padding: "18px", textAlign: "center", color: "#646a73" }, "正在加载子文件夹…"));
      else if (!st.dirs.length) listEl.appendChild(dpEl("div", { padding: "18px", textAlign: "center", color: "#646a73" }, "此目录下暂无子文件夹，可直接点右下角「选择此文件夹」"));
      else st.dirs.forEach(function (d) {
        listEl.appendChild(dpBtn("📁 " + d.name, { display: "flex", alignItems: "center", gap: "8px", width: "100%", textAlign: "left", padding: "6px 9px", borderRadius: "7px", border: "1px solid rgba(15,23,42,0.08)", background: "#ffffff", cursor: "pointer", fontSize: "12px", color: "#1f2329" }, function () { loadDir(d.path); }));
      });
    }
    function loadDir(targetPath) {
      st.loading = true; st.error = ""; renderModal();
      fsDirsRequest({ action: "list", path: targetPath || "" }).then(function (res) {
        if (settled) return;
        st.loading = false;
        st.currentPath = String((res && (res.path || res.currentPath || res.cwd)) || targetPath || "");
        st.parentPath = (res && (res.parentPath !== undefined ? res.parentPath : res.parent)) || "";
        st.dirs = normalizeDirEntries(res);
        var jumps = normalizeQuickJumps(res);
        if (jumps.length) st.jumps = jumps;
        renderModal();
      }).catch(function (err) {
        if (settled) return;
        st.loading = false; st.error = String((err && err.message) || err || "读取目录失败"); renderModal();
      });
    }
    backdrop.onclick = function (e) { if (e && e.target === backdrop) finish(null); };
    mkdirInput.onkeydown = function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); doMkdir(); } };
    pathInput.onkeydown = function (e) { if (e && e.key === "Enter") { if (e.preventDefault) e.preventDefault(); loadDir(String(pathInput.value || "").trim()); } };
    dirPickerEscapeHandler = function (e) { if (e && e.key === "Escape") finish(null); };
    if (typeof window.addEventListener === "function") window.addEventListener("keydown", dirPickerEscapeHandler);
    document.body.appendChild(backdrop);
    loadDir(st.currentPath);
  });
  return activeDirPickerPromise;
}

function wrapUiWorkspacePicker(ctx) {
  var c = ctx || (typeof hostCtx !== "undefined" ? hostCtx : null);
  if (!c || typeof c.get !== "function") return false;
  var ws = null;
  try { ws = c.get("uiWorkspace"); } catch (e) { ws = null; }
  if (!ws || typeof ws !== "object") return false;
  if (typeof ws.listDirectory === "function") return true;
  if (ws.__wbDirPickerWrapped) return true;
  var orig = typeof ws.pickDirectory === "function" ? ws.pickDirectory : null;
  ws.__wbDirPickerWrapped = true;
  ws.pickDirectory = function (opts) {
    if (isWebDirPickerMode(c)) return openWorkbenchDirPickerModal(opts);
    return orig ? orig.apply(ws, arguments) : Promise.resolve(null);
  };
  return true;
}

function installWebFetchDirPicker(ctx) {
  if (!isWebDirPickerMode(ctx) || typeof window.fetch !== "function" || window.fetch.__wbDirPickerWrapped) return;
  var origFetch = window.fetch;
  var wrapped = function (input) {
    var url = typeof input === "string" ? input : (input && typeof input.url === "string" ? input.url : "");
    if (url && url.indexOf("/api/directoryPicker/pick") >= 0 && isWebDirPickerMode(ctx)) {
      return openWorkbenchDirPickerModal().then(function (chosen) {
        var payload = { ok: true, value: chosen || null };
        var bodyStr = JSON.stringify(payload);
        if (typeof Response === "function") return new Response(bodyStr, { status: 200, headers: { "content-type": "application/json" } });
        return { ok: true, status: 200, json: function () { return Promise.resolve(payload); }, text: function () { return Promise.resolve(bodyStr); } };
      });
    }
    return origFetch.apply(window, arguments);
  };
  wrapped.__wbDirPickerWrapped = true;
  window.fetch = wrapped;
}

function scheduleDirPickerRetry(ctx, idx) {
  var ticks = [120, 400, 1200, 2500];
  if (idx >= ticks.length || typeof setTimeout !== "function") return;
  clearDirPickerTimers();
  dirPickerRetryTimer = setTimeout(function () {
    dirPickerRetryTimer = null;
    if (!isWebDirPickerMode(ctx)) return;
    installWebFetchDirPicker(ctx);
    if (!wrapUiWorkspacePicker(ctx)) scheduleDirPickerRetry(ctx, idx + 1);
  }, ticks[idx]);
}

function installWebDirPicker(ctx) {
  if (!isWebDirPickerMode(ctx)) return false;
  installWebFetchDirPicker(ctx);
  var wrapped = wrapUiWorkspacePicker(ctx);
  if (!wrapped && document && document.body) scheduleDirPickerRetry(ctx, 0);
  return wrapped;
}
