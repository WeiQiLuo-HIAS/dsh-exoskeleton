/**
 * Standalone browser console HTML for Exoskeleton Core Daemon (`GET /`).
 * Provides a minimal DSH-compatible host shim (`sidebarRight`, `sidebarRightTabs`, `slots`,
 * `sessions`, `uiWorkspace`, `window.__ModuleLoader__`) and auto light/dark theme tokens
 * so `/api/workbench-v2/client-bundle.js` runs directly in any browser with zero CDN calls.
 */

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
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
 * Render the standalone Exoskeleton web console page.
 * @param {{ version?: string; apiPrefix?: string; workspaceDir?: string; port?: number }} [opts]
 */
export function renderStandaloneHtml(opts = {}) {
  const version = String(opts.version || "0.5.0");
  const apiPrefix = String(opts.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  const workspaceDir = String(opts.workspaceDir || "");
  const port = Number.isInteger(opts.port) ? opts.port : 0;
  const bootConfig = {
    version,
    apiPrefix,
    workspaceDir,
    port,
  };

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>外骨骼工作台 · 独立中枢</title>
<script>
(function () {
  window.__DSH_WORKBENCH_V2_API__ = ${safeJsonForScript(apiPrefix)};
  window.__EXOSKELETON_STANDALONE__ = ${safeJsonForScript(bootConfig)};
  var saved = "";
  try { saved = window.localStorage.getItem("exoskeleton.standalone.theme") || ""; } catch (e) {}
  var prefersDark = false;
  try { prefersDark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) {}
  var theme = (saved === "dark" || saved === "light") ? saved : (prefersDark ? "dark" : "light");
  document.documentElement.setAttribute("data-theme", theme);
})();
</script>
<style>
  :root {
    --dsw-alias-bg-layer-1: #f5f7fa;
    --dsw-alias-bg-layer-2: #ffffff;
    --dsw-alias-bg-layer-3: #f1f4f9;
    --dsw-alias-label-primary: #1f2329;
    --dsw-alias-label-secondary: #646a73;
    --dsw-alias-label-tertiary: #8f959e;
    --dsw-alias-label-link: #3370ff;
    --dsw-alias-border-l1: rgba(15, 23, 42, .09);
    --dsw-alias-border-l2: rgba(15, 23, 42, .13);
    --dsw-alias-state-success-primary: #16a34a;
    --dsw-alias-state-warn-primary: #d97706;
    --dsw-alias-state-idle-primary: #848587;
    --dsw-alias-state-done-primary: #7c3aed;
    --dsw-specific-menu: rgba(255, 255, 255, .96);
    --dsw-radius-md: 10px;
    --dsw-elevation-panel: 0 6px 20px rgba(15, 23, 42, .08);
    --exo-chrome-bg: #fafbfc;
    --exo-hover: rgba(15, 23, 42, .05);
    --exo-pill-bg: rgba(51, 112, 255, .09);
    --exo-pill-fg: #2563eb;
  }
  html[data-theme="dark"] {
    --dsw-alias-bg-layer-1: #111318;
    --dsw-alias-bg-layer-2: #161922;
    --dsw-alias-bg-layer-3: #1d2230;
    --dsw-alias-label-primary: #e8ecf4;
    --dsw-alias-label-secondary: #98a2b3;
    --dsw-alias-label-tertiary: #6b7280;
    --dsw-alias-label-link: #6b9bff;
    --dsw-alias-border-l1: rgba(255, 255, 255, .09);
    --dsw-alias-border-l2: rgba(255, 255, 255, .14);
    --dsw-alias-state-success-primary: #22c55e;
    --dsw-alias-state-warn-primary: #f59e0b;
    --dsw-alias-state-idle-primary: #94a3b8;
    --dsw-alias-state-done-primary: #a78bfa;
    --dsw-specific-menu: rgba(26, 30, 40, .96);
    --dsw-elevation-panel: 0 8px 24px rgba(0, 0, 0, .42);
    --exo-chrome-bg: #13161e;
    --exo-hover: rgba(255, 255, 255, .07);
    --exo-pill-bg: rgba(107, 155, 255, .16);
    --exo-pill-fg: #93b4ff;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    width: 100%;
    height: 100%;
    overflow: hidden;
    background: var(--dsw-alias-bg-layer-1);
    color: var(--dsw-alias-label-primary);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .exo-app {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100vh;
    background: var(--dsw-alias-bg-layer-2);
  }
  .exo-topbar {
    height: 40px;
    flex-shrink: 0;
    padding: 0 12px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    background: var(--exo-chrome-bg);
    border-bottom: 1px solid var(--dsw-alias-border-l1);
  }
  .exo-brand {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .exo-brand-icon {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--dsw-alias-label-primary);
    background: var(--exo-hover);
    flex-shrink: 0;
  }
  .exo-brand-title {
    font-size: 13px;
    font-weight: 600;
    letter-spacing: -0.01em;
    white-space: nowrap;
  }
  .exo-pill {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 22px;
    padding: 0 8px;
    border-radius: 999px;
    font-size: 11px;
    font-weight: 500;
    color: var(--exo-pill-fg);
    background: var(--exo-pill-bg);
    white-space: nowrap;
  }
  .exo-dot {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--dsw-alias-state-success-primary);
  }
  .exo-actions {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  .exo-ws {
    max-width: 260px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    color: var(--dsw-alias-label-secondary);
    padding: 0 4px;
  }
  .exo-btn {
    height: 26px;
    padding: 0 9px;
    border-radius: 7px;
    border: 1px solid var(--dsw-alias-border-l1);
    background: transparent;
    color: var(--dsw-alias-label-secondary);
    font-size: 12px;
    font-family: inherit;
    cursor: pointer;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    transition: background .12s, color .12s, border-color .12s;
    white-space: nowrap;
  }
  .exo-btn:hover {
    background: var(--exo-hover);
    color: var(--dsw-alias-label-primary);
    border-color: var(--dsw-alias-border-l2);
  }
  .exo-main {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  #exo-input-dock-mount {
    flex-shrink: 0;
    width: 100%;
  }
  #exo-sidebar-mount {
    flex: 1;
    min-height: 0;
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .exo-boot-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 10px;
    padding: 24px;
    color: var(--dsw-alias-label-secondary);
    font-size: 13px;
    text-align: center;
  }
  .exo-boot-error {
    color: #dc2626;
    max-width: 480px;
    line-height: 1.6;
  }
  @media (max-width: 640px) {
    .exo-ws { display: none; }
  }
</style>
</head>
<body>
<div class="exo-app" data-exoskeleton-standalone="true">
  <header class="exo-topbar">
    <div class="exo-brand">
      <span class="exo-brand-icon" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
          <rect x="3" y="4" width="18" height="16" rx="3"></rect>
          <line x1="14" y1="4" x2="14" y2="20"></line>
          <path d="M7 9.5h4M7 13.5h3"></path>
          <circle cx="17.5" cy="10" r="1.2"></circle>
          <path d="M16.2 14.5h2.6"></path>
        </svg>
      </span>
      <span class="exo-brand-title">外骨骼工作台</span>
      <span class="exo-pill" id="exo-shell-pill" title="已连接本机独立外骨骼中枢"><span class="exo-dot"></span><span id="exo-shell-text">独立中枢 v${escapeHtml(version)}</span></span>
    </div>
    <div class="exo-actions">
      <span class="exo-ws" id="exo-ws-label" title="${escapeHtml(workspaceDir)}">${escapeHtml(workspaceDir)}</span>
      <button type="button" class="exo-btn" id="exo-btn-refresh" title="刷新当前状态">刷新</button>
      <button type="button" class="exo-btn" id="exo-btn-theme" title="切换亮色 / 暗色主题">◐ 主题</button>
    </div>
  </header>
  <main class="exo-main">
    <div id="exo-input-dock-mount" data-slot="conversation.input.dock"></div>
    <div id="exo-sidebar-mount" data-slot="sidebar.right.pane.tab" data-rightbar-col="true" data-expanded="true">
      <div class="exo-boot-state" id="exo-boot-state">正在连接外骨骼独立中枢…</div>
    </div>
  </main>
</div>
<div id="exo-overlay-mount" data-slot="shell.overlay"></div>

<script>
(function () {
  "use strict";
  var API = window.__DSH_WORKBENCH_V2_API__ || "/api/workbench-v2";
  var THEME_KEY = "exoskeleton.standalone.theme";
  var loadedMod = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = function () { resolve(src); };
      s.onerror = function () { reject(new Error("加载脚本失败: " + src)); };
      document.head.appendChild(s);
    });
  }

  function mountReactEl(container, element, existingRoot) {
    if (!container || !window.ReactDOM) return null;
    if (typeof window.ReactDOM.createRoot === "function") {
      var root = existingRoot || window.ReactDOM.createRoot(container);
      root.render(element);
      return root;
    }
    window.ReactDOM.render(element, container);
    return {
      render: function (el) { window.ReactDOM.render(el, container); },
      unmount: function () {
        if (typeof window.ReactDOM.unmountComponentAtNode === "function") {
          window.ReactDOM.unmountComponentAtNode(container);
        }
      }
    };
  }

  function createStandaloneHost() {
    var currentSessionId = "standalone";
    var sessionSubs = [];
    var mountedSubs = [];
    var openTabsSubs = [];
    var registeredTabs = [];
    var slotEntries = {};
    var openTabs = [];
    var expanded = true;
    var activeKind = null;
    var paneRoot = null;
    var paneMountedKind = "";
    var dockRoot = null;
    var overlayRoot = null;

    function emit(list, arg) {
      list.slice().forEach(function (fn) {
        try { fn(arg); } catch (e) {}
      });
    }

    function findTabSpec(kindOrId) {
      for (var i = 0; i < registeredTabs.length; i += 1) {
        var t = registeredTabs[i];
        if (t && (t.kind === kindOrId || t.id === kindOrId)) return t;
      }
      return null;
    }

    function findSlotComponent(slotName, tabSpec) {
      var list = slotEntries[slotName] || [];
      if (tabSpec) {
        for (var i = 0; i < list.length; i += 1) {
          var m = list[i] && list[i].meta ? list[i].meta : {};
          if (m.key === tabSpec.id || m.id === tabSpec.id || m.kind === tabSpec.kind) return list[i].comp;
        }
      }
      return list.length ? list[0].comp : null;
    }

    function renderPane() {
      var mountEl = document.getElementById("exo-sidebar-mount");
      if (!mountEl || !window.React || !window.ReactDOM) return;
      var target = null;
      for (var i = 0; i < openTabs.length; i += 1) {
        if (openTabs[i].kind === activeKind) { target = openTabs[i]; break; }
      }
      if (!target && openTabs.length > 0) target = openTabs[0];
      if (!target && registeredTabs.length > 0) {
        target = { id: registeredTabs[0].id, kind: registeredTabs[0].kind, spec: registeredTabs[0] };
        openTabs.push(target);
        activeKind = target.kind;
      }
      if (!target) return;
      var Comp = findSlotComponent("sidebar.right.pane.tab", target.spec);
      if (!Comp) return;
      if (!paneRoot || paneMountedKind !== target.kind) {
        paneRoot = mountReactEl(mountEl, window.React.createElement(Comp, { sessionId: currentSessionId, tab: target }), paneRoot);
        paneMountedKind = target.kind;
      }
    }

    function renderDock() {
      var dockEl = document.getElementById("exo-input-dock-mount");
      var Comp = findSlotComponent("conversation.input.dock");
      if (!dockEl || !Comp || !window.React || !window.ReactDOM) return;
      dockRoot = mountReactEl(dockEl, window.React.createElement(Comp, { sessionId: currentSessionId }), dockRoot);
    }

    function renderOverlay() {
      var overlayEl = document.getElementById("exo-overlay-mount");
      var Comp = findSlotComponent("shell.overlay");
      if (!overlayEl || !Comp || !window.React || !window.ReactDOM) return;
      overlayRoot = mountReactEl(overlayEl, window.React.createElement(Comp), overlayRoot);
    }

    var sidebarRightTabs = {
      register: function (spec) {
        if (!spec || !spec.id) return function () {};
        registeredTabs = registeredTabs.filter(function (x) { return x.id !== spec.id; });
        registeredTabs.push(spec);
        renderPane();
        return function () {
          registeredTabs = registeredTabs.filter(function (x) { return x.id !== spec.id; });
        };
      }
    };

    var sidebarRight = {
      mounted: {
        getSnapshot: function () { return currentSessionId; },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          mountedSubs.push(fn);
          return function () { mountedSubs = mountedSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      openTabs: {
        getSnapshot: function () { return openTabs.slice(); },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          openTabsSubs.push(fn);
          return function () { openTabsSubs = openTabsSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      isExpanded: function () { return !!expanded; },
      active: function () {
        if (!expanded || !activeKind) return null;
        for (var i = 0; i < openTabs.length; i += 1) {
          if (openTabs[i].kind === activeKind) {
            return { id: openTabs[i].id, kind: openTabs[i].kind };
          }
        }
        return null;
      },
      openTabIn: function (sessionId, kindOrId) {
        if (sessionId && typeof sessionId === "string" && sessionId.trim()) currentSessionId = sessionId.trim();
        var spec = findTabSpec(kindOrId);
        if (!spec) return false;
        if (!openTabs.some(function (t) { return t.kind === spec.kind; })) {
          openTabs.push({ id: spec.id, kind: spec.kind, spec: spec });
        }
        expanded = true;
        activeKind = spec.kind;
        renderPane();
        emit(mountedSubs, currentSessionId);
        emit(openTabsSubs, openTabs.slice());
        return true;
      },
      openTab: function (kindOrId) { return sidebarRight.openTabIn(currentSessionId, kindOrId); },
      toggleExpanded: function () {
        expanded = true;
        renderPane();
        return expanded;
      },
      setExpanded: function (flag) {
        expanded = !!flag;
        renderPane();
        return expanded;
      }
    };

    var slots = {
      register: function (meta, comp) {
        var name = meta && meta.name ? String(meta.name) : "";
        if (!name || !comp) return function () {};
        slotEntries[name] = (slotEntries[name] || []).filter(function (x) {
          return !(meta.id && x.meta && x.meta.id === meta.id) && !(meta.key && x.meta && x.meta.key === meta.key);
        });
        slotEntries[name].push({ meta: meta, comp: comp });
        if (name === "sidebar.right.pane.tab") renderPane();
        if (name === "conversation.input.dock") renderDock();
        if (name === "shell.overlay") renderOverlay();
        return function () {
          slotEntries[name] = (slotEntries[name] || []).filter(function (x) { return x.comp !== comp; });
        };
      },
      inject: function (_slotName, fnOrComp) {
        return typeof fnOrComp === "function" ? fnOrComp() : function () {};
      }
    };

    var sessionsSvc = {
      get activeSessionId() { return currentSessionId; },
      list: {
        getSnapshot: function () {
          var byId = {};
          byId[currentSessionId] = { id: currentSessionId, retainedBy: { mainView: 1 } };
          return { activeSessionId: currentSessionId, byId: byId };
        },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          sessionSubs.push(fn);
          return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      subscribe: function (fn) {
        if (typeof fn !== "function") return function () {};
        sessionSubs.push(fn);
        return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
      },
      openSession: function (sid) {
        if (!sid) return false;
        currentSessionId = String(sid).trim();
        emit(sessionSubs, { activeSessionId: currentSessionId, sessionId: currentSessionId });
        return true;
      }
    };

    var uiWorkspaceSvc = {
      get activeSessionId() { return currentSessionId; },
      navigation: {
        getSnapshot: function () { return { sessionId: currentSessionId, activeSessionId: currentSessionId }; },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          sessionSubs.push(fn);
          return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      openSession: function (sid) { return sessionsSvc.openSession(sid); }
    };

    function hostGet(name) {
      if (name === "slots") return slots;
      if (name === "sidebarRight") return sidebarRight;
      if (name === "sidebarRightTabs") return sidebarRightTabs;
      if (name === "sessions") return sessionsSvc;
      if (name === "uiWorkspace") return uiWorkspaceSvc;
      return null;
    }

    var ctx = {
      slots: slots,
      sidebarRight: sidebarRight,
      sidebarRightTabs: sidebarRightTabs,
      get: hostGet,
      inject: function (_deps, fn) {
        if (typeof fn !== "function") return;
        return fn({
          slots: slots,
          sidebarRight: sidebarRight,
          sidebarRightTabs: sidebarRightTabs,
          get: hostGet,
          effect: function () {}
        });
      }
    };

    return {
      ctx: ctx,
      sidebarRight: sidebarRight,
      sidebarRightTabs: sidebarRightTabs,
      renderAll: function () { renderOverlay(); renderDock(); renderPane(); }
    };
  }

  function refreshCapabilitiesBadge() {
    var el = document.getElementById("exo-shell-text");
    if (!el || typeof fetch !== "function") return;
    fetch(API + "/capabilities", { cache: "no-store", headers: { "x-workbench-client": "1" } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.connectedShells)) return;
        if (data.connectedShells.length === 0) {
          el.textContent = "独立中枢 v" + ((window.__EXOSKELETON_STANDALONE__ && window.__EXOSKELETON_STANDALONE__.version) || "");
          return;
        }
        var names = data.connectedShells.map(function (s) { return s.hostName || s.hostId; });
        el.textContent = "已连宿主: " + names.join(" · ");
      })
      .catch(function () {});
  }

  var host = createStandaloneHost();
  window.__EXOSKELETON_HOST__ = host;
  window.__ModuleLoader__ = {
    load: function (reg) { window.__EXOSKELETON_MOD_REG__ = reg; }
  };

  var themeBtn = document.getElementById("exo-btn-theme");
  if (themeBtn) {
    themeBtn.addEventListener("click", function () {
      var cur = document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light";
      var next = cur === "dark" ? "light" : "dark";
      document.documentElement.setAttribute("data-theme", next);
      try { window.localStorage.setItem(THEME_KEY, next); } catch (e) {}
    });
  }
  try {
    var mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && typeof mq.addEventListener === "function") {
      mq.addEventListener("change", function (ev) {
        var saved = "";
        try { saved = window.localStorage.getItem(THEME_KEY) || ""; } catch (e) {}
        if (saved !== "dark" && saved !== "light") {
          document.documentElement.setAttribute("data-theme", ev.matches ? "dark" : "light");
        }
      });
    }
  } catch (e) {}

  var refreshBtn = document.getElementById("exo-btn-refresh");
  if (refreshBtn) {
    refreshBtn.addEventListener("click", function () {
      refreshCapabilitiesBadge();
      if (loadedMod && loadedMod.__internals && typeof loadedMod.__internals.loadState === "function") {
        loadedMod.__internals.loadState();
      }
    });
  }

  var CLIENT_BUNDLE_URL = ${safeJsonForScript(`${apiPrefix}/client-bundle.js`)};
  loadScript("/vendor/react.production.min.js")
    .then(function () { return loadScript("/vendor/react-dom.production.min.js"); })
    .then(function () { return loadScript(CLIENT_BUNDLE_URL); })
    .then(function () {
      var reg = window.__EXOSKELETON_MOD_REG__;
      if (!reg || typeof reg.factory !== "function") {
        throw new Error("未找到有效的前端插件入口 (client-bundle.js)");
      }
      var mod = reg.factory(function (id) {
        if (id === "react") return window.React;
        if (id === "react-dom") return window.ReactDOM;
        return null;
      });
      loadedMod = mod;
      window.__EXOSKELETON_MOD__ = mod;
      mod.apply(host.ctx);
      host.sidebarRight.openTabIn("standalone", "dsh-workbench-v2");
      host.renderAll();
      if (mod.__internals && typeof mod.__internals.loadState === "function") {
        mod.__internals.loadState();
      }
      if (mod.__internals && mod.__internals.store && typeof mod.__internals.store.subscribe === "function") {
        mod.__internals.store.subscribe(function (st) {
          var wsEl = document.getElementById("exo-ws-label");
          if (wsEl && st && st.workspaceDir) {
            wsEl.textContent = st.workspaceDir;
            wsEl.title = st.workspaceDir;
          }
        });
      }
      refreshCapabilitiesBadge();
      if (typeof EventSource === "function") {
        try {
          var shellEvents = new EventSource(API + "/events");
          shellEvents.addEventListener("shell.updated", function () { refreshCapabilitiesBadge(); });
          window.addEventListener("beforeunload", function () {
            try { shellEvents.close(); } catch (e) {}
          });
        } catch (e) {}
      }
    })
    .catch(function (err) {
      var box = document.getElementById("exo-boot-state");
      if (box) {
        box.innerHTML = "";
        var msg = document.createElement("div");
        msg.className = "exo-boot-error";
        msg.textContent = "外骨骼独立控制台启动失败：" + String((err && err.message) || err);
        var btn = document.createElement("button");
        btn.type = "button";
        btn.className = "exo-btn";
        btn.textContent = "重新加载";
        btn.addEventListener("click", function () { window.location.reload(); });
        box.appendChild(msg);
        box.appendChild(btn);
      }
    });
})();
</script>
</body>
</html>
`;
}
