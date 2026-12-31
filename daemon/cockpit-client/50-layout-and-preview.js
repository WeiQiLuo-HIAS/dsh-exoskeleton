/* Exoskeleton Cockpit Client: Theme, Rooms Frame, Per-Space Layout, Resizers, Workspaces & Preview Frame */
/* ===== Theme, Embedded Rooms & Layout Controls ===== */
function getSameOrigin() {
  if (window.location && window.location.origin && window.location.origin !== "null") return window.location.origin;
  return "";
}

function getRoomsTargetOrigin() {
  var same = getSameOrigin();
  if (same) return same;
  if (state.daemonOrigin) return state.daemonOrigin;
  return "*";
}

function shouldUseRelativeFramePath() {
  if (isEmbeddedHost()) return true;
  return Boolean(getSameOrigin());
}

function buildRoomsEmbeddedUrl(workspaceDir, thoughtId) {
  var base = shouldUseRelativeFramePath() ? "/rooms" : (state.daemonOrigin ? (state.daemonOrigin + "/rooms") : "/rooms");
  var params = ["embedded=1", "theme=" + encodeURIComponent(state.theme)];
  var ws = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
  if (ws) params.push("workspaceDir=" + encodeURIComponent(ws));
  var tid = typeof thoughtId === "string" ? thoughtId.trim() : "";
  return base + "?" + params.join("&") + (tid ? ("#thought=" + encodeURIComponent(tid)) : "");
}

function postSseStatusToFrame(frame) {
  if (!frame || !frame.contentWindow) return;
  var targetOrigin = getRoomsTargetOrigin();
  if (!targetOrigin) return;
  try {
    var connected = Boolean(state.sseSource && state.sseSource.readyState !== 2);
    frame.contentWindow.postMessage({
      type: "exo:sse",
      event: "sse.status",
      data: { connected: connected, at: Date.now() }
    }, targetOrigin);
  } catch (e) {}
}

function postThemeToRoomsFrame() {
  var frame = $("roomsEmbeddedFrame");
  if (!frame || !frame.contentWindow || !state.roomsFrameLoaded) return;
  try {
    frame.contentWindow.postMessage({ type: "exo:theme", theme: state.theme }, getRoomsTargetOrigin());
  } catch (e) {}
}

function postRoomSelectToFrame(workspaceDir) {
  var ws = String(workspaceDir || "").trim();
  if (!ws) return;
  var frame = $("roomsEmbeddedFrame");
  if (!frame || !frame.contentWindow || !state.roomsFrameLoaded) {
    state.pendingRoomSelectWs = ws;
    return;
  }
  try {
    frame.contentWindow.postMessage({ type: "exo:selectRoom", workspaceDir: ws }, getRoomsTargetOrigin());
  } catch (e) {}
}

function postThoughtSelectToFrame(topicId) {
  var tid = String(topicId || "").trim();
  if (!tid) return;
  var frame = $("roomsEmbeddedFrame");
  if (!frame || !frame.contentWindow || !state.roomsFrameLoaded) {
    state.pendingThoughtTopicId = tid;
    return;
  }
  var nextHash = "#thought=" + encodeURIComponent(tid);
  try {
    if (frame.contentWindow.location && frame.contentWindow.location.hash !== nextHash) {
      frame.contentWindow.location.hash = nextHash;
    }
  } catch (e) {}
  try {
    frame.contentWindow.postMessage({ type: "exo:openThought", topicId: tid, hash: nextHash }, getRoomsTargetOrigin());
  } catch (e) {}
}

function openThoughtTopic(topicId) {
  var tid = String(topicId || "").trim();
  if (!tid) return;
  switchView("rooms", { thoughtId: tid });
}

function ensureRoomsFrameLoaded(workspaceDir, thoughtId) {
  var frame = $("roomsEmbeddedFrame");
  var fallback = $("roomsFallback");
  if (!frame) return;
  var targetWs = typeof workspaceDir === "string" ? workspaceDir.trim() : "";
  var targetThought = typeof thoughtId === "string" ? thoughtId.trim() : "";
  if (!state.roomsFrameLoaded) {
    if (targetWs) state.pendingRoomSelectWs = targetWs;
    if (targetThought) state.pendingThoughtTopicId = targetThought;
    if (!shouldUseRelativeFramePath() && !state.daemonOrigin) {
      if (fallback) fallback.classList.remove("hidden");
      return;
    }
    var effectiveThought = targetThought || state.pendingThoughtTopicId || "";
    var url = buildRoomsEmbeddedUrl(targetWs || (effectiveThought ? "" : getTargetWorkspaceDir()), effectiveThought);
    if (frame.getAttribute("data-loaded-src") !== url) {
      if (fallback) fallback.classList.remove("hidden");
      frame.setAttribute("data-loaded-src", url);
      frame.onload = function () {
        state.roomsFrameLoaded = true;
        if (fallback) fallback.classList.add("hidden");
        postThemeToRoomsFrame();
        postSseStatusToFrame(frame);
        if (state.pendingThoughtTopicId) {
          var queuedThought = state.pendingThoughtTopicId;
          state.pendingThoughtTopicId = "";
          postThoughtSelectToFrame(queuedThought);
        } else if (state.pendingRoomSelectWs) {
          var queued = state.pendingRoomSelectWs;
          state.pendingRoomSelectWs = "";
          postRoomSelectToFrame(queued);
        }
      };
      frame.src = url;
    }
    return;
  }
  if (fallback) fallback.classList.add("hidden");
  postThemeToRoomsFrame();
  postSseStatusToFrame(frame);
  if (targetThought) {
    postThoughtSelectToFrame(targetThought);
  } else if (targetWs) {
    postRoomSelectToFrame(targetWs);
  }
}

function buildSwarmEmbeddedUrl() {
  var base = shouldUseRelativeFramePath() ? "/swarm" : (state.daemonOrigin ? (state.daemonOrigin + "/swarm") : "/swarm");
  return base + "?embedded=1&theme=" + encodeURIComponent(state.theme);
}

function postThemeToSwarmFrame() {
  var frame = $("swarmEmbeddedFrame");
  if (!frame || !frame.contentWindow || !state.swarmFrameLoaded) return;
  try {
    frame.contentWindow.postMessage({ type: "exo:theme", theme: state.theme }, getRoomsTargetOrigin());
  } catch (e) {}
}

function ensureSwarmFrameLoaded() {
  var frame = $("swarmEmbeddedFrame");
  var fallback = $("swarmFallback");
  if (!frame) return;
  if (!state.swarmFrameLoaded) {
    if (!shouldUseRelativeFramePath() && !state.daemonOrigin) {
      if (fallback) fallback.classList.remove("hidden");
      return;
    }
    var url = buildSwarmEmbeddedUrl();
    if (frame.getAttribute("data-loaded-src") !== url) {
      if (fallback) fallback.classList.remove("hidden");
      frame.setAttribute("data-loaded-src", url);
      frame.onload = function () {
        state.swarmFrameLoaded = true;
        if (fallback) fallback.classList.add("hidden");
        postThemeToSwarmFrame();
        postSseStatusToFrame(frame);
      };
      frame.src = url;
    }
    return;
  }
  if (fallback) fallback.classList.add("hidden");
  postThemeToSwarmFrame();
  postSseStatusToFrame(frame);
}

function handleEmbeddedFrameSwitchViewMessage(ev) {
  var myOrigin = getSameOrigin();
  if (ev.origin && myOrigin && ev.origin !== myOrigin) return;
  var msg = ev && ev.data;
  if (!msg || typeof msg !== "object") return;
  if (msg.type === "exo:switchView" && typeof msg.view === "string" && msg.view.trim()) {
    var nextView = msg.view.trim();
    var wsOpt = typeof msg.workspaceDir === "string" && msg.workspaceDir.trim() ? { workspaceDir: msg.workspaceDir.trim() } : undefined;
    setActiveView(nextView, wsOpt);
  }
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("message", handleEmbeddedFrameSwitchViewMessage);
}

function applyTheme(nextTheme, persist) {
  var t = nextTheme === "dark" ? "dark" : "light";
  state.theme = t;
  document.documentElement.setAttribute("data-theme", t);
  if (persist) writePref(THEME_KEY, t);
  var icon = $("themeToggleIcon");
  if (icon) icon.innerHTML = t === "dark" ? SVG.sun : SVG.moon;
  if ($("modalThemeVal")) $("modalThemeVal").textContent = t === "dark" ? "深墨夜" : "暖纸白";
  postContextToPreviewFrame();
  postThemeToRoomsFrame();
  postThemeToSwarmFrame();
  broadcastToExtensionFrames("exo:theme.sync", { theme: t });
}

function isLoopbackHostName(hostname) {
  var h = String(hostname || "").replace(/^\[|\]$/g, "").trim().toLowerCase();
  return h === "127.0.0.1" || h === "localhost" || h === "::1";
}

function resolveLoopbackOriginFromUrl(rawUrl) {
  var s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    var base = getSameOrigin() || state.daemonOrigin || "http://localhost";
    var u = new URL(s, base);
    if (u.protocol !== "http:" && u.protocol !== "https:") return "";
    if (!isLoopbackHostName(u.hostname)) return "";
    return u.origin;
  } catch (e) {
    return "";
  }
}

function isCrossOriginLoopbackUrl(rawUrl) {
  var targetOrigin = resolveLoopbackOriginFromUrl(rawUrl);
  if (!targetOrigin) return false;
  var myOrigin = getSameOrigin();
  return !myOrigin || targetOrigin !== myOrigin;
}

function broadcastToExtensionFrames(type, extra) {
  var payload = Object.assign({ channel: "exo.extension.bridge", protocol: "exo-extension-bridge/v1", type: type }, extra || {});
  var frames = document.querySelectorAll('#extStageFrame, #workbenchWidgetsBox iframe, iframe[data-exo-ext-frame="1"]');
  var seen = [];
  for (var i = 0; i < frames.length; i += 1) {
    var frame = frames[i];
    if (!frame || !frame.contentWindow || seen.indexOf(frame) >= 0) continue;
    seen.push(frame);
    var frameSrc = (typeof frame.getAttribute === "function" ? (frame.getAttribute("data-loaded-src") || frame.getAttribute("src")) : "") || frame.src || "";
    var targetOrigin = resolveLoopbackOriginFromUrl(frameSrc);
    if (!targetOrigin) continue;
    try {
      frame.contentWindow.postMessage(payload, targetOrigin);
    } catch (e) {}
  }
}

/* ===== Per-Space Layout Dimensions, Resizable Panes & Module Visibility Persistence ===== */
function readAllSpaceLayouts() {
  var raw = readPref(LAYOUT_KEY);
  if (!raw) return {};
  try {
    var parsed = JSON.parse(raw);
    return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writeAllSpaceLayouts(map) {
  try { writePref(LAYOUT_KEY, JSON.stringify(map || {})); } catch (e) {}
}

function getCurrentSpaceHiddenViews() {
  var key = getActiveSpaceKey();
  var entry = state.spaceHiddenViews && state.spaceHiddenViews[key];
  return (entry && typeof entry === "object") ? entry : {};
}

var GLOBAL_SIDEBAR_PREF_KEY = "exo_global_sidebar_v4";

function hydrateGlobalSidebarPrefOnce() {
  if (state._globalSidebarHydrated) return;
  state._globalSidebarHydrated = true;
  if (isEmbeddedHost() || isNarrowDrawerViewport()) return;
  var saved = typeof readJsonPref === "function" ? readJsonPref(GLOBAL_SIDEBAR_PREF_KEY, null) : null;
  if (saved && typeof saved === "object") {
    if (typeof saved.sidebarRail === "boolean") state.sidebarRail = saved.sidebarRail;
    if (typeof saved.sidebarWidth === "number" && saved.sidebarWidth >= 52 && saved.sidebarWidth <= 520) {
      state.sidebarWidth = Math.round(saved.sidebarWidth);
    }
  } else {
    state.sidebarRail = true;
  }
}

function saveGlobalSidebarPref() {
  if (isEmbeddedHost() || isNarrowDrawerViewport()) return;
  state._globalSidebarHydrated = true;
  if (typeof writeJsonPref === "function") {
    writeJsonPref(GLOBAL_SIDEBAR_PREF_KEY, {
      sidebarRail: Boolean(state.sidebarRail),
      sidebarWidth: Number(state.sidebarWidth) || 232
    });
  }
}

function applySpaceLayoutForKey(spaceKey) {
  hydrateGlobalSidebarPrefOnce();
  var key = String(spaceKey || getActiveSpaceKey() || "default");
  var all = readAllSpaceLayouts();
  var sp = (state.spaces || []).find(function (s) { return s && s.spaceId === key; }) || getActiveSpaceObject();
  var wsDir = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  var wsStorageKey = wsDir ? ("ws:" + workspaceKey(wsDir)) : "";
  var saved = (all && all[key] && typeof all[key] === "object") ? all[key] : null;
  if (!saved && wsStorageKey && all[wsStorageKey] && typeof all[wsStorageKey] === "object") {
    saved = all[wsStorageKey];
  }
  if (!saved && sp && sp.recipe && sp.recipe.layout && typeof sp.recipe.layout === "object") {
    saved = sp.recipe.layout;
  }
  var fallbackLast = (!saved && all && all.__last__ && typeof all.__last__ === "object") ? all.__last__ : null;
  var src = saved || fallbackLast;
  var hasStageV4Layout = Boolean(src && Number(src.stageSchemaV4 || 0) >= 4);
  // IMPORTANT: Left sidebar expand/collapse (sidebarRail / sidebarWidth) is strictly a GLOBAL user preference.
  // Switching between projects NEVER collapses or expands the sidebar behind the user's back!
  if (!hasStageV4Layout && !isEmbeddedHost() && !isNarrowDrawerViewport()) {
    state.workbenchCollapsed = true;
  } else if (src) {
    if (typeof src.workbenchWidth === "number" && src.workbenchWidth >= 200 && src.workbenchWidth <= 760) {
      state.workbenchWidth = Math.round(src.workbenchWidth);
    }
    if (typeof src.workbenchCollapsed === "boolean") {
      if (state.activeView === "compare_stage" && state.workbenchCollapsedBeforeCompare !== null) {
        state.workbenchCollapsedBeforeCompare = src.workbenchCollapsed;
      } else if (state.peekMode && state.workbenchCollapsedBeforePeek !== null) {
        state.workbenchCollapsedBeforePeek = src.workbenchCollapsed;
      } else {
        state.workbenchCollapsed = src.workbenchCollapsed;
      }
    }
  }
  if (saved) {
    var savedCollapsedWidgets = (saved.collapsedWidgetIds && typeof saved.collapsedWidgetIds === "object")
      ? saved.collapsedWidgetIds
      : ((saved.collapsedWidgets && typeof saved.collapsedWidgets === "object") ? saved.collapsedWidgets : null);
    if (savedCollapsedWidgets) {
      state.collapsedWidgetIds = Object.assign({}, savedCollapsedWidgets);
    } else {
      state.collapsedWidgetIds = {};
    }
    if (saved.widgetHeights && typeof saved.widgetHeights === "object") {
      state.widgetHeights = Object.assign({}, saved.widgetHeights);
    } else {
      state.widgetHeights = {};
    }
    if (saved.hiddenViews && typeof saved.hiddenViews === "object") {
      state.spaceHiddenViews[key] = Object.assign({}, saved.hiddenViews);
    }
  } else {
    state.collapsedWidgetIds = {};
    state.widgetHeights = {};
  }
  syncLayoutCssVars();
}

function applyPaneInertState(el, isHidden, fallbackFocusId) {
  if (!el) return;
  var hidden = Boolean(isHidden);
  if (hidden) {
    try {
      var activeEl = typeof document !== "undefined" ? document.activeElement : null;
      if (activeEl && typeof el.contains === "function" && el.contains(activeEl)) {
        var fb = fallbackFocusId ? $(fallbackFocusId) : null;
        if (fb && typeof fb.focus === "function") fb.focus();
        else if (typeof activeEl.blur === "function") activeEl.blur();
      }
    } catch (e) {}
    try { el.inert = true; } catch (e) {}
    if (typeof el.setAttribute === "function") {
      el.setAttribute("inert", "");
      el.setAttribute("aria-hidden", "true");
    }
  } else {
    try { el.inert = false; } catch (e) {}
    if (typeof el.removeAttribute === "function") {
      el.removeAttribute("inert");
      el.removeAttribute("aria-hidden");
    }
  }
}

function syncInspectorToggleButton(rightHidden) {
  var btn = $("topbarInspectorToggleBtn");
  if (!btn) return;
  var expanded = !Boolean(rightHidden);
  if (typeof btn.setAttribute === "function") {
    btn.setAttribute("aria-expanded", expanded ? "true" : "false");
  }
  if (btn.classList && typeof btn.classList.toggle === "function") {
    btn.classList.toggle("is-active", expanded);
    btn.classList.toggle("active", expanded);
    btn.classList.toggle("hidden", !expanded);
  }
  btn.title = expanded ? "收起右侧拼装面板（还回 92% 纯净舞台）" : "展开右侧拼装面板";
}

function setBlueprintSubtab(tabName) {
  var validTabs = { tickets: 1, outline: 1, drafts: 1 };
  var next = validTabs[tabName] ? tabName : "tickets";
  if (state) state.bpSubtab = next;
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
  var tabBtns = document.querySelectorAll("#bpSubTabsBar [data-bp-subtab]");
  for (var i = 0; i < tabBtns.length; i += 1) {
    var isAct = tabBtns[i].getAttribute("data-bp-subtab") === next;
    if (tabBtns[i].classList) tabBtns[i].classList.toggle("is-active", isAct);
    if (typeof tabBtns[i].setAttribute === "function") tabBtns[i].setAttribute("aria-selected", isAct ? "true" : "false");
  }
  var panels = document.querySelectorAll("#viewBlueprint [data-bp-panel]");
  for (var j = 0; j < panels.length; j += 1) {
    var pAct = panels[j].getAttribute("data-bp-panel") === next;
    if (panels[j].classList) {
      panels[j].classList.toggle("is-active", pAct);
      panels[j].classList.toggle("hidden", !pAct);
    }
  }
}

function syncLayoutCssVars() {
  var root = document.documentElement;
  if (root) {
    root.style.setProperty("--exo-sidebar-w", Math.max(52, Math.min(520, Number(state.sidebarWidth) || 232)) + "px");
    root.style.setProperty("--exo-workbench-w", Math.max(200, Math.min(760, Number(state.workbenchWidth) || 308)) + "px");
  }
  var isNarrow = isNarrowDrawerViewport();
  var isDrawerSidebar = isSidebarDrawerMode();
  var sb = $("sidebar");
  if (sb) {
    sb.classList.toggle("is-rail", Boolean(state.sidebarRail) && !isDrawerSidebar);
    // Keep 52px icon-rail interactive (inert=false); only isolate focus when sidebar is completely hidden
    applyPaneInertState(sb, !Boolean(state.sidebarOpen), "sidebarToggleBtn");
  }
  var leftRes = $("leftPaneResizer");
  if (leftRes) {
    leftRes.classList.toggle("is-hidden", isDrawerSidebar);
    leftRes.classList.toggle("is-collapsed-edge", !state.sidebarOpen && !isDrawerSidebar);
    leftRes.title = !state.sidebarOpen
      ? "向右拖动或点击按钮展开左侧导航"
      : "左右拖动调整侧栏宽度；点击按钮一键展开或收起";
  }
  var edgeBtn = $("sidebarRailEdgeToggleBtn");
  var expandedWide = Boolean(state.sidebarOpen) && !Boolean(state.sidebarRail) && !isDrawerSidebar;
  if (edgeBtn) {
    if (edgeBtn.classList) edgeBtn.classList.toggle("is-expanded", expandedWide);
    edgeBtn.setAttribute("aria-label", expandedWide ? "收起左侧栏为图标轨" : "展开左侧侧栏");
    edgeBtn.title = expandedWide ? "收起左侧栏为紧凑图标轨" : "展开左侧栏，查看完整名称、导航与会话";
  }
  var topSidebarBtn = $("sidebarToggleBtn");
  if (topSidebarBtn && typeof topSidebarBtn.setAttribute === "function") {
    var topExpanded = isDrawerSidebar ? Boolean(state.sidebarOpen) : expandedWide;
    topSidebarBtn.setAttribute("aria-expanded", topExpanded ? "true" : "false");
  }
  var pane = $("sideWorkbenchPane");
  var rightHidden = (isNarrow || isEmbeddedHost())
    ? !Boolean(state.workbenchDrawerOpen)
    : Boolean(state.workbenchCollapsed);
  if (pane) {
    if (isNarrow || isEmbeddedHost()) {
      pane.classList.remove("collapsed");
      pane.classList.toggle("is-drawer-open", Boolean(state.workbenchDrawerOpen));
    } else {
      pane.classList.remove("is-drawer-open");
      pane.classList.toggle("collapsed", Boolean(state.workbenchCollapsed));
    }
    applyPaneInertState(pane, rightHidden, "topbarInspectorToggleBtn");
  }
  syncInspectorToggleButton(rightHidden);
  var wbScrim = $("workbenchScrim");
  if (wbScrim) wbScrim.classList.toggle("open", Boolean(state.workbenchDrawerOpen) && (isNarrow || isEmbeddedHost()));
  var rightRes = $("rightPaneResizer");
  if (rightRes) {
    rightRes.classList.toggle("is-hidden", isEmbeddedHost() || isNarrow);
    rightRes.classList.toggle("is-collapsed-edge", Boolean(state.workbenchCollapsed) && !isEmbeddedHost() && !isNarrow);
    rightRes.title = state.workbenchCollapsed
      ? "向左拖动或双击展开右侧面板"
      : "左右拖动调整右侧面板宽度；双击收起或展开";
  }
}

function buildCurrentSpaceLayoutSnapshot() {
  var effectiveCollapsed = state.workbenchCollapsed;
  if (state.activeView === "compare_stage" && state.workbenchCollapsedBeforeCompare !== null) {
    effectiveCollapsed = Boolean(state.workbenchCollapsedBeforeCompare);
  } else if (state.peekMode && state.workbenchCollapsedBeforePeek !== null) {
    effectiveCollapsed = Boolean(state.workbenchCollapsedBeforePeek);
  }
  return {
    stageSchemaV4: 4,
    sidebarWidth: state.sidebarWidth,
    sidebarRail: Boolean(state.sidebarRail),
    workbenchWidth: state.workbenchWidth,
    workbenchCollapsed: Boolean(effectiveCollapsed),
    collapsedWidgetIds: Object.assign({}, state.collapsedWidgetIds || {}),
    widgetHeights: Object.assign({}, state.widgetHeights || {}),
    hiddenViews: Object.assign({}, getCurrentSpaceHiddenViews())
  };
}

function cancelPendingLayoutSync(spaceId) {
  if (state.layoutSyncTimer && (!spaceId || !state.pendingLayoutSyncSpaceId || state.pendingLayoutSyncSpaceId === spaceId)) {
    clearTimeout(state.layoutSyncTimer);
    state.layoutSyncTimer = null;
    state.pendingLayoutSyncSpaceId = "";
  }
}

function persistCurrentSpaceLayout(syncBackend) {
  saveGlobalSidebarPref();
  var key = getActiveSpaceKey();
  var all = readAllSpaceLayouts();
  var snapshot = buildCurrentSpaceLayoutSnapshot();
  all[key] = snapshot;
  var sp = getActiveSpaceObject();
  var wsDir = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  if (wsDir && key !== "@all") {
    all["ws:" + workspaceKey(wsDir)] = snapshot;
  }
  all.__last__ = {
    stageSchemaV4: 4,
    sidebarWidth: snapshot.sidebarWidth,
    sidebarRail: snapshot.sidebarRail,
    workbenchWidth: snapshot.workbenchWidth,
    workbenchCollapsed: snapshot.workbenchCollapsed
  };
  writeAllSpaceLayouts(all);
  if (syncBackend) {
    if (sp && sp.spaceId && sp.spaceId !== "@all" && sp.spaceId !== "default-space" && sp.spaceId !== "ws-fallback") {
      cancelPendingLayoutSync();
      var targetSpaceId = sp.spaceId;
      var targetWsDir = sp.workspaceDir || "";
      state.pendingLayoutSyncSpaceId = targetSpaceId;
      state.layoutSyncTimer = setTimeout(function () {
        state.layoutSyncTimer = null;
        state.pendingLayoutSyncSpaceId = "";
        var payload = { spaceId: targetSpaceId, layout: buildCurrentSpaceLayoutSnapshot() };
        if (targetWsDir) payload.workspaceDir = targetWsDir;
        fetchJson("/api/exoskeleton/spaces/recipe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(payload)
        });
      }, 120);
    }
  }
  return snapshot;
}

function initPaneResizers() {
  var leftRes = $("leftPaneResizer");
  var rightRes = $("rightPaneResizer");

  function bindDrag(handleEl, side) {
    if (!handleEl) return;
    handleEl.addEventListener("dblclick", function () {
      if (side === "left") {
        if (!state.sidebarOpen) {
          state.sidebarOpen = true;
          state.sidebarRail = false;
          setSidebarOpen(true);
        } else {
          state.sidebarRail = !state.sidebarRail;
          if (!state.sidebarRail && state.sidebarWidth < 180) state.sidebarWidth = 248;
          syncLayoutCssVars();
        }
        persistCurrentSpaceLayout(true);
      } else {
        state.workbenchCollapsed = !state.workbenchCollapsed;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
        persistCurrentSpaceLayout(true);
      }
    });

    handleEl.addEventListener("mousedown", function (ev) {
      if (ev.button !== 0 || isNarrowDrawerViewport()) return;
      ev.preventDefault();
      var startX = ev.clientX;
      var startLeftW = !state.sidebarOpen ? 0 : (state.sidebarRail ? 52 : (state.sidebarWidth || 248));
      var startRightW = state.workbenchCollapsed ? 0 : (state.workbenchWidth || 308);
      var cleaned = false;
      handleEl.classList.add("is-dragging");
      document.body.classList.add("is-resizing");

      function onMove(moveEv) {
        var dx = moveEv.clientX - startX;
        if (side === "left") {
          var nextW = startLeftW + dx;
          if (!state.sidebarOpen && nextW >= 36) {
            state.sidebarOpen = true;
            setSidebarOpen(true);
          }
          if (state.sidebarOpen) {
            if (nextW < 92) {
              state.sidebarRail = true;
            } else {
              state.sidebarRail = false;
              state.sidebarWidth = Math.max(150, Math.min(520, Math.round(nextW)));
            }
          }
          syncLayoutCssVars();
        } else {
          var nextRightW = startRightW - dx;
          if (nextRightW < 120) {
            state.workbenchCollapsed = true;
          } else {
            state.workbenchCollapsed = false;
            state.workbenchWidth = Math.max(200, Math.min(760, Math.round(nextRightW)));
          }
          syncLayoutCssVars();
        }
      }

      function onKey(keyEv) {
        if (keyEv && keyEv.key === "Escape") cleanup();
      }

      function onVisibility() {
        if (document.hidden) cleanup();
      }

      function cleanup() {
        if (cleaned) return;
        cleaned = true;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", cleanup);
        document.removeEventListener("pointerup", cleanup);
        document.removeEventListener("pointercancel", cleanup);
        document.removeEventListener("keydown", onKey);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("blur", cleanup);
        handleEl.classList.remove("is-dragging");
        document.body.classList.remove("is-resizing");
        document.body.classList.remove("is-resizing-row");
        renderSideWorkbench();
        renderSpaceTabsBar();
        persistCurrentSpaceLayout(true);
      }

      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", cleanup);
      document.addEventListener("pointerup", cleanup);
      document.addEventListener("pointercancel", cleanup);
      document.addEventListener("keydown", onKey);
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("blur", cleanup);
    });
  }

  bindDrag(leftRes, "left");
  bindDrag(rightRes, "right");

  // Delegated vertical resize handles for right-workbench cards (drag bottom handle to resize, dblclick to auto-fit)
  var wbBox = $("workbenchWidgetsBox");
  if (wbBox) {
    wbBox.addEventListener("dblclick", function (ev) {
      var handle = ev.target && ev.target.closest ? ev.target.closest("[data-wb-resize-widget]") : null;
      if (!handle) return;
      var wid = handle.getAttribute("data-wb-resize-widget");
      if (!wid) return;
      if (state.widgetHeights && Object.prototype.hasOwnProperty.call(state.widgetHeights, wid)) {
        delete state.widgetHeights[wid];
        var card = handle.closest(".wb-widget");
        if (card) { card.style.height = ""; card.style.flexShrink = ""; }
        persistCurrentSpaceLayout(true);
      }
    });
    wbBox.addEventListener("mousedown", function (ev) {
      if (ev.button !== 0) return;
      var handle = ev.target && ev.target.closest ? ev.target.closest("[data-wb-resize-widget]") : null;
      if (!handle) return;
      var wid = handle.getAttribute("data-wb-resize-widget");
      var card = handle.closest(".wb-widget");
      if (!wid || !card) return;
      ev.preventDefault();
      var startY = ev.clientY;
      var startH = card.getBoundingClientRect().height;
      var cleaned = false;
      handle.classList.add("is-dragging");
      document.body.classList.add("is-resizing");
      document.body.classList.add("is-resizing-row");
      function onMove(moveEv) {
        var nextH = Math.max(96, Math.min(720, Math.round(startH + (moveEv.clientY - startY))));
        card.style.height = nextH + "px";
        card.style.flexShrink = "0";
        if (!state.widgetHeights) state.widgetHeights = {};
        state.widgetHeights[wid] = nextH;
      }
      function onKey(keyEv) {
        if (keyEv && keyEv.key === "Escape") cleanup();
      }
      function onVisibility() {
        if (document.hidden) cleanup();
      }
      function cleanup() {
        if (cleaned) return;
        cleaned = true;
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", cleanup);
        document.removeEventListener("pointerup", cleanup);
        document.removeEventListener("pointercancel", cleanup);
        document.removeEventListener("keydown", onKey);
        document.removeEventListener("visibilitychange", onVisibility);
        window.removeEventListener("blur", cleanup);
        handle.classList.remove("is-dragging");
        document.body.classList.remove("is-resizing");
        document.body.classList.remove("is-resizing-row");
        persistCurrentSpaceLayout(true);
      }
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", cleanup);
      document.addEventListener("pointerup", cleanup);
      document.addEventListener("pointercancel", cleanup);
      document.addEventListener("keydown", onKey);
      document.addEventListener("visibilitychange", onVisibility);
      window.addEventListener("blur", cleanup);
    });
  }
}

function toggleTheme() {
  applyTheme(state.theme === "dark" ? "light" : "dark", true);
}

function applyAdvancedPrefs() {
  document.documentElement.classList.toggle("show-adv", Boolean(state.advancedPorts));
  var tog = $("advPortToggle");
  if (tog) tog.classList.toggle("on", Boolean(state.advancedPorts));
  if (state.peekMode === "vitals") renderSidePeek();
}

function setSidebarOpen(open) {
  state.sidebarOpen = Boolean(open);
  var sb = $("sidebar");
  var btn = $("sidebarToggleBtn");
  var scrim = $("drawerScrim");
  var isDrawer = isSidebarDrawerMode();
  if (sb) {
    if (isDrawer) {
      sb.classList.remove("collapsed");
      sb.classList.toggle("mobile-open", state.sidebarOpen);
    } else {
      sb.classList.remove("mobile-open");
      sb.classList.toggle("collapsed", !state.sidebarOpen);
    }
  }
  if (btn) {
    btn.setAttribute("aria-expanded", state.sidebarOpen ? "true" : "false");
    btn.classList.toggle("is-active", state.sidebarOpen && isDrawer);
  }
  syncLayoutCssVars();
  if (scrim) {
    var needSidebarScrim = state.sidebarOpen && isDrawer;
    scrim.classList.toggle("open", needSidebarScrim || Boolean(state.peekMode && isNarrowDrawerViewport()));
  }
}

function restoreWorkbenchAfterCompare() {
  if (state.workbenchCollapsedBeforeCompare !== null) {
    var prev = state.workbenchCollapsedBeforeCompare;
    state.workbenchCollapsedBeforeCompare = null;
    if (!state.peekMode) {
      state.workbenchCollapsed = Boolean(prev);
      syncLayoutCssVars();
    }
  }
}

function getActiveReplacementExtensionForView(viewName) {
  var v = String(viewName || "").trim();
  if (v !== "vault" && v !== "memory" && v !== "preview" && v !== "blueprint" && v !== "progress") return null;
  var sp = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
  var recipe = (sp && sp.recipe && typeof sp.recipe === "object") ? sp.recipe : {};
  var merged = Object.assign(
    {},
    (state.activeViewReplacements && typeof state.activeViewReplacements === "object") ? state.activeViewReplacements : {},
    (recipe.replacedDefaults && typeof recipe.replacedDefaults === "object") ? recipe.replacedDefaults : {}
  );
  var extId = String(merged[v] || (v === "vault" ? merged["snapshots"] : "") || "").trim();
  if (!extId) return null;
  var scoped = typeof getSpaceScopedExtensions === "function"
    ? getSpaceScopedExtensions(sp)
    : (Array.isArray(state.extensions) ? state.extensions.filter(function (e) { return e && e.enabled !== false; }) : []);
  for (var i = 0; i < scoped.length; i += 1) {
    var e = scoped[i];
    if (e && e.id === extId && (e.slot === "view" || (Array.isArray(e.slotTypes) && e.slotTypes.indexOf("stage_tab") >= 0))) {
      return e;
    }
  }
  return null;
}

function setActiveView(viewId, opts) {
  hideToast();
  var cfg = opts && typeof opts === "object" ? opts : {};
  var valid = { home: 1, rooms: 1, swarm: 1, blueprint: 1, preview: 1, collab: 1, memory: 1, vault: 1, local_apps: 1, connect: 1, ext_stage: 1, compare_stage: 1, empty_stage: 1 };
  var next = valid[viewId] ? viewId : "home";
  if ((next === "vault" || next === "memory" || next === "preview" || next === "blueprint") && cfg.forceBuiltin !== true) {
    var replacementExt = getActiveReplacementExtensionForView(next);
    if (replacementExt && typeof openExtensionStage === "function") {
      openExtensionStage(replacementExt.id);
      return;
    }
  }
  if (next === "preview" && cfg.forceBuiltin === true) {
    state.userChoseBuiltinPreview = true;
    state.activeExtViewId = "";
  }
  var prevView = state.activeView;
  if ((prevView === "rooms" || prevView === "swarm" || prevView === "home" || prevView === "collab") && next !== prevView && next !== "rooms" && next !== "swarm" && next !== "home" && next !== "collab") {
    var activeSpForReturn = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
    state.lastMainContext = {
      view: prevView,
      workspaceDir: prevView === "rooms"
        ? (state.roomsFrameTargetDir || (activeSpForReturn && activeSpForReturn.workspaceDir) || "@all")
        : getTargetWorkspaceDir(),
      spaceId: state.activeSpaceId || ""
    };
  }
  if (prevView === "compare_stage" && next !== "compare_stage") {
    restoreWorkbenchAfterCompare();
  }
  if (state.workbenchDrawerOpen) {
    state.workbenchDrawerOpen = false;
  }
  if (state.hostPopoverOpen) {
    state.hostPopoverOpen = false;
    renderTopbarHostCapsules();
  }
  state.activeView = next;
  var views = document.querySelectorAll("[data-stage-view]");
  for (var i = 0; i < views.length; i += 1) {
    views[i].classList.toggle("is-active", views[i].getAttribute("data-stage-view") === next);
  }
  var navs = document.querySelectorAll(".nav-item[data-view]");
  var activeNavInAdvanced = false;
  var advDetails = $("navAdvancedDetails");
  for (var j = 0; j < navs.length; j += 1) {
    var isAct = navs[j].getAttribute("data-view") === next;
    navs[j].classList.toggle("is-active", isAct);
    if (typeof navs[j].setAttribute === "function" && typeof navs[j].removeAttribute === "function") {
      if (isAct) navs[j].setAttribute("aria-current", "page");
      else navs[j].removeAttribute("aria-current");
    }
    if (isAct && advDetails && advDetails.contains(navs[j])) activeNavInAdvanced = true;
  }
  var explicitNavPairs = [
    ["navMemoryItem", "memory"],
    ["navVaultItem", "vault"],
    ["navTasksItem", "blueprint"],
    ["navCollabItem", "collab"],
    ["navSwarmItem", "swarm"]
  ];
  for (var en = 0; en < explicitNavPairs.length; en += 1) {
    var navEl = $(explicitNavPairs[en][0]);
    if (!navEl) continue;
    var navAct = next === explicitNavPairs[en][1];
    if (navEl.classList && typeof navEl.classList.toggle === "function") navEl.classList.toggle("is-active", navAct);
    if (typeof navEl.setAttribute === "function" && typeof navEl.removeAttribute === "function") {
      if (navAct) navEl.setAttribute("aria-current", "page");
      else navEl.removeAttribute("aria-current");
    }
  }
  if (activeNavInAdvanced && advDetails) advDetails.open = true;
  if (next === "memory" || next === "swarm") {
    var narrowSelSync = function () {
      var sel = $("narrowViewSelect");
      if (sel && state.activeView === next && sel.value !== next) sel.value = next;
    };
    narrowSelSync();
    if (typeof Promise === "function") Promise.resolve().then(narrowSelSync);
  }
  var stabs = document.querySelectorAll("[data-sentinel-tab]");
  var sentMap = next === "rooms" ? "rooms" : (next === "blueprint" ? "blueprint" : (next === "preview" ? "preview" : (next === "home" ? "home" : "connect")));
  for (var k = 0; k < stabs.length; k += 1) {
    stabs[k].classList.toggle("is-active", stabs[k].getAttribute("data-sentinel-tab") === sentMap);
  }
  if (isSidebarDrawerMode() && state.sidebarOpen) setSidebarOpen(false);
  if (next === "rooms") {
    var targetRoomDir = (opts && opts.workspaceDir) || state.roomsFrameTargetDir || getTargetWorkspaceDir() || "@all";
    state.roomsFrameTargetDir = targetRoomDir;
    if (Array.isArray(state.roomNeedsHuman) && state.roomNeedsHuman.length > 0) {
      state.roomNeedsHuman = state.roomNeedsHuman.filter(function (n) {
        if (!n) return false;
        if (targetRoomDir === "@all") return false;
        var nWs = String(n.workspaceDir || n.roomId || "");
        return nWs && !sameWorkspace(nWs, targetRoomDir);
      });
      renderGlobalBadges();
    }
    ensureRoomsFrameLoaded(opts && opts.workspaceDir, opts && opts.thoughtId);
  }
  if (next === "swarm") ensureSwarmFrameLoaded();
  if (next === "preview") refreshActivePreviewSurface(false);
  if (next === "collab") renderCollabStage();
  if (next === "vault") {
    renderVaultStage();
    if (!state.builtinCapabilities || state.builtinCapabilities.length === 0) refreshCrossHarnessExtras();
    if (!state.localAssets && typeof refreshLocalAssets === "function") refreshLocalAssets(false);
  }
  if (next === "local_apps") {
    renderLocalAppsStage();
    if (!state.localAssets) refreshLocalAssets(false);
    if (!state.webAiStatus && typeof refreshWebAiStatus === "function") refreshWebAiStatus();
  }
  if (next === "connect") renderConnectHub();
  if (next === "blueprint") {
    if (opts && opts.subtab) setBlueprintSubtab(opts.subtab);
    else setBlueprintSubtab(state.bpSubtab || "tickets");
    renderBlueprintStage();
    if (typeof renderGlobalBadges === "function") renderGlobalBadges();
  }
  if (next === "memory") {
    renderMemoryStage();
    if (typeof renderGlobalBadges === "function") renderGlobalBadges();
  }
  if (next === "home") renderHomeStage();
  if (next === "ext_stage") renderExtensionStage();
  if (next === "compare_stage") renderCompareStage();
  syncLayoutCssVars();
  renderSideWorkbench();
  renderSpaceTabsBar();
  syncCollabNavVisibility();
}

function switchView(viewId, opts) {
  return setActiveView(viewId, opts);
}

function getPeekDraftKey(hostId, sessionId) {
  return String(hostId || "auto") + "::" + String(sessionId || "__new__");
}

function loadPeekDraftFor(hostId, sessionId) {
  if (!state.peekDraftsByTarget || typeof state.peekDraftsByTarget !== "object") {
    state.peekDraftsByTarget = {};
  }
  var key = getPeekDraftKey(hostId, sessionId);
  var existing = state.peekDraftsByTarget[key];
  if (!existing || typeof existing !== "object") {
    existing = { direct: "", handoff: "", title: "" };
    state.peekDraftsByTarget[key] = existing;
  }
  return existing;
}

function savePeekDraftFor(hostId, sessionId, draftObj) {
  if (!state.peekDraftsByTarget || typeof state.peekDraftsByTarget !== "object") {
    state.peekDraftsByTarget = {};
  }
  var key = getPeekDraftKey(hostId, sessionId);
  var clean = {
    direct: String((draftObj && draftObj.direct) || ""),
    handoff: String((draftObj && draftObj.handoff) || ""),
    title: String((draftObj && draftObj.title) || "")
  };
  if (clean.direct || clean.handoff || clean.title) {
    state.peekDraftsByTarget[key] = clean;
  } else {
    delete state.peekDraftsByTarget[key];
  }
  writeJsonPref("exo.cockpit.peekDrafts.v2", state.peekDraftsByTarget);
}

function openSidePeek(mode, opts) {
  var peekEl = $("sidePeek");
  var explicitTrigger = (opts && typeof opts === "object" && opts.triggerEl) ? opts.triggerEl : null;
  if (explicitTrigger) {
    state.peekReturnFocusEl = explicitTrigger;
  } else if (typeof document !== "undefined" && document.activeElement) {
    var curActive = document.activeElement;
    var insidePeek = Boolean(peekEl && typeof peekEl.contains === "function" && peekEl.contains(curActive));
    if (!insidePeek) state.peekReturnFocusEl = curActive;
  }

  var objOpts = (opts && typeof opts === "object") ? opts : {};
  var nextHost = objOpts.hostId || state.peekHostId || "auto";
  var nextSess = objOpts.sessionId || state.selectedSessionId || "__new__";
  if (mode === "session") {
    if (opts && (nextHost !== state.peekHostId || nextSess !== state.selectedSessionId)) {
      state.selectedModelId = "";
    }
    state.peekHostId = nextHost;
    state.selectedSessionId = nextSess;
    state.peekDraft = loadPeekDraftFor(nextHost, nextSess);
  }
  if (mode === "ticket") {
    var tkObj = (opts && typeof opts === "object") ? opts : (typeof opts === "string" ? { ticketId: opts } : {});
    var tkId = String(tkObj.ticketId || tkObj.id || (tkObj.ticket && (tkObj.ticket.ticketId || tkObj.ticket.id)) || "").trim();
    state.peekTicketId = tkId;
    state.peekTicketPayload = tkObj.ticket || tkObj || null;
  }
  if (mode && isSidebarDrawerMode() && state.sidebarOpen) setSidebarOpen(false);
  if (state.workbenchDrawerOpen) state.workbenchDrawerOpen = false;
  if (mode && !isNarrowDrawerViewport() && !isEmbeddedHost() && !state.workbenchCollapsed && state.workbenchCollapsedBeforePeek === null) {
    state.workbenchCollapsedBeforePeek = false;
    state.workbenchCollapsed = true;
  }
  state.peekMode = mode || "";
  if (objOpts.hostId) state.peekHostId = objOpts.hostId;
  if (objOpts.sessionId) state.selectedSessionId = objOpts.sessionId;
  if (objOpts.memoryId) state.peekMemoryId = objOpts.memoryId;
  if (peekEl) applyPaneInertState(peekEl, !Boolean(state.peekMode), "");
  syncLayoutCssVars();
  renderSideWorkbench();
  renderSpaceTabsBar();
  renderSidePeek();
  var recallBtn = $("openRecallBtn");
  if (recallBtn && recallBtn.classList) recallBtn.classList.toggle("is-active", state.peekMode === "recall");
  if (state.peekMode === "ticket" && typeof renderTicketSidePeek === "function") {
    renderTicketSidePeek(state.peekTicketPayload, state.peekTicketId);
  }
  if (isNarrowDrawerViewport() && $("drawerScrim")) {
    $("drawerScrim").classList.toggle("open", Boolean(state.peekMode));
  }
}

function closeSidePeek() {
  var retEl = state.peekReturnFocusEl || null;
  state.peekReturnFocusEl = null;
  state.peekMode = "";
  state.peekTicketId = "";
  state.peekTicketPayload = null;
  if (state.workbenchCollapsedBeforePeek !== null) {
    var prev = state.workbenchCollapsedBeforePeek;
    state.workbenchCollapsedBeforePeek = null;
    if (state.activeView !== "compare_stage") {
      state.workbenchCollapsed = Boolean(prev);
    }
  }
  var peekEl = $("sidePeek");
  if (peekEl) applyPaneInertState(peekEl, true, "");
  syncLayoutCssVars();
  renderSideWorkbench();
  renderSpaceTabsBar();
  renderSidePeek();
  var recallBtn2 = $("openRecallBtn");
  if (recallBtn2 && recallBtn2.classList) recallBtn2.classList.remove("is-active");
  if ($("drawerScrim")) {
    $("drawerScrim").classList.toggle("open", state.sidebarOpen && isSidebarDrawerMode());
  }
  if (retEl && typeof retEl.focus === "function") {
    var connected = typeof retEl.isConnected === "boolean" ? retEl.isConnected : true;
    if (connected) {
      try { retEl.focus(); } catch (e) {}
    }
  }
}

function openModal(id) {
  hideToast();
  var el = $(id);
  if (!el) return;
  if (isSidebarDrawerMode() && state.sidebarOpen) {
    setSidebarOpen(false);
  }
  var openModals = document.querySelectorAll(".modal-backdrop.open");
  for (var mi = 0; mi < openModals.length; mi += 1) {
    if (openModals[mi] && openModals[mi].id && openModals[mi].id !== id) {
      closeModal(openModals[mi].id);
    }
  }
  if (state.workbenchDrawerOpen) {
    state.workbenchDrawerOpen = false;
    syncLayoutCssVars();
    positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
  }
  el.classList.add("open");
  var mBody = el.querySelector(".modal-body");
  if (mBody) mBody.scrollTop = 0;
  if (id === "pairModal") {
    refreshMobilePass(false);
    refreshPairUri();
    refreshRemoteStatus();
    refreshFrpConfig();
    refreshMobileHosts();
  } else if (id === "kitsModal") {
    state.kitsModalMode = "guide";
    if (!state.kitsLoaded) refreshBuiltinKits();
    else renderKitsModal();
  } else if (id === "cmdkModal") {
    var inp = $("cmdkInput");
    if (inp) { inp.value = ""; setTimeout(function () { inp.focus(); }, 20); }
    state.cmdkIndex = 0;
    renderCmdkList("");
  } else if (id === "settingsModal") {
    renderSettingsPolicyBox();
  } else if (id === "createSpaceModal") {
    renderCreateSpaceModal();
    var nInp = $("createSpaceNameInput");
    if (nInp) setTimeout(function () { nInp.focus(); }, 20);
  } else if (id === "catalogModal") {
    renderCatalogModal();
    refreshCapabilityCatalog();
    refreshCrossHarnessExtras();
    refreshWebAiStatus();
  } else if (id === "webAiModal") {
    renderWebAiModal();
    refreshWebAiStatus();
  }
}

function closeModal(id) {
  if (id === "photoModal") { state.photoRequest++; if ($("photoContent")) $("photoContent").textContent = ""; }
  var el = $(id);
  if (el) el.classList.remove("open");
}

function openWideStandaloneUrl(viewName, extraParams) {
  var base = state.daemonUiUrl || (state.daemonOrigin ? (state.daemonOrigin + "/") : (window.location && window.location.origin ? (window.location.origin + "/") : ""));
  if (!base) { showToast("独立工作台地址暂未就绪"); return; }
  var sep = base.indexOf("?") >= 0 ? "&" : "?";
  var params = [];
  if (viewName) params.push("viewTab=" + encodeURIComponent(viewName));
  var ws = getTargetWorkspaceDir();
  if (ws) params.push("workspaceDir=" + encodeURIComponent(ws));
  if (extraParams && typeof extraParams === "object") {
    var keys = Object.keys(extraParams);
    for (var i = 0; i < keys.length; i += 1) {
      var k = keys[i];
      if (extraParams[k] !== undefined && extraParams[k] !== null && extraParams[k] !== "") {
        params.push(encodeURIComponent(k) + "=" + encodeURIComponent(String(extraParams[k])));
      }
    }
  }
  var target = params.length > 0 ? (base + sep + params.join("&")) : base;
  if (typeof window.__EXO_HOST_OPEN_LINK__ === "function") {
    void window.__EXO_HOST_OPEN_LINK__(target);
  } else {
    window.open(target, "_blank", "noopener");
  }
}

function openWideStandaloneExtension(extId) {
  var id = String(extId || "").trim();
  if (!id) {
    openWideStandaloneUrl("home");
    return;
  }
  openWideStandaloneUrl("ext_stage", { extId: id });
}

/* ===== Workspace Selector & One-Click Project Summary for External AI ===== */
function formatWorkspaceDisplayLabel(dir, rawName, baseCounts) {
  var baseLabel = cleanHumanWorkspaceName(rawName, dir);
  if (baseCounts && baseCounts[baseLabel] > 1 && dir) {
    var parts = String(dir).replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean);
    var parentSeg = parts.length >= 2 ? parts[parts.length - 2].replace(/^\.+/, "") : "";
    if (parentSeg && !isNoiseDisplayName(parentSeg) && parentSeg.toLowerCase() !== baseLabel.toLowerCase()) {
      return parentSeg + " / " + baseLabel;
    }
  }
  return baseLabel;
}

function renderWorkspaceSelector() {
  var sel = $("workspaceSelect");
  var bottomWs = $("bottomWorkspaceHint");
  var curWs = getTargetWorkspaceDir();
  var rawList = Array.isArray(state.workspaces) ? state.workspaces.slice() : [];
  var filtered = rawList.filter(function (w) { return w && w.isNoise !== true; });
  var list = filtered.length > 0 ? filtered : rawList;
  if (curWs && !list.some(function (w) { return w && w.workspaceDir && w.workspaceDir.toLowerCase() === curWs.toLowerCase(); })) {
    list.unshift({ workspaceDir: curWs, projectName: workspaceBaseName(curWs), name: workspaceBaseName(curWs) });
  }
  var baseCounts = {};
  for (var bi = 0; bi < list.length; bi += 1) {
    var bn = cleanHumanWorkspaceName(list[bi] && (list[bi].projectName || list[bi].name), list[bi] && list[bi].workspaceDir);
    if (bn) baseCounts[bn] = (baseCounts[bn] || 0) + 1;
  }
  if (bottomWs) bottomWs.textContent = "项目：" + formatWorkspaceDisplayLabel(curWs, workspaceBaseName(curWs), baseCounts);
  if (!sel) return;
  if (list.length === 0) {
    sel.innerHTML = '<option value="">默认工作区</option>';
    return;
  }
  var ovProjects = (state.workspacesOverview && Array.isArray(state.workspacesOverview.projects)) ? state.workspacesOverview.projects : [];
  var pendingByWs = {};
  for (var i = 0; i < ovProjects.length; i += 1) {
    if (ovProjects[i] && ovProjects[i].workspaceDir) {
      pendingByWs[ovProjects[i].workspaceDir.toLowerCase()] = Number(ovProjects[i].pendingCount || 0);
    }
  }
  var delayedByWs = {};
  ((state.workspacesOverview && state.workspacesOverview.needHumanByProject) || []).forEach(function (g) {
    if (g.workspaceDir) delayedByWs[g.workspaceDir.toLowerCase()] = (g.questions || []).filter(function (q) { return q.snoozed; }).length;
  });
  sel.innerHTML = list.map(function (w) {
    var dir = String(w.workspaceDir || "");
    var name = formatWorkspaceDisplayLabel(dir, w.projectName || w.name, baseCounts);
    var pCnt = dir ? (pendingByWs[dir.toLowerCase()] || 0) : 0;
    var delayed = delayedByWs[dir.toLowerCase()] || 0;
    var label = name + (pCnt > delayed ? (" (" + (pCnt - delayed) + "待决)") : "") + (delayed ? " (" + delayed + "稍后)" : "");
    var selected = curWs && dir && dir.toLowerCase() === curWs.toLowerCase() ? ' selected' : '';
    return '<option value="' + escapeHtml(dir) + '"' + selected + '>' + escapeHtml(label) + '</option>';
  }).join("");
}

function switchWorkspace(wsDir, opts) {
  var next = String(wsDir || "").trim();
  if (!next || (sameWorkspace(next, state.selectedWorkspaceDir) && state.workspaceStatus !== "error")) return;
  var cfg = opts && typeof opts === "object" ? opts : {};
  var epoch = ++state.workspaceEpoch;
  state.copyRequest++;
  state.selectedWorkspaceDir = next;
  var matchedSpace = (state.spaces || []).find(function (s) { return s && s.workspaceDir && sameWorkspace(s.workspaceDir, next); });
  if (matchedSpace && matchedSpace.spaceId) {
    state.activeSpaceId = matchedSpace.spaceId;
    applySpaceLayoutForKey(matchedSpace.spaceId);
  }
  state.stageExtViewMeta = {};
  broadcastToExtensionFrames("exo:workspace.sync", { workspaceDir: next });
  if (state.roomsFrameLoaded) {
    state.roomsFrameTargetDir = next;
    postRoomSelectToFrame(next);
  }
  state.workspaceStatus = "loading";
  state.lastSyncTime = "";
  state.wbState = state.undo = state.surface = null;
  state.reviewCompares = [];
  state.resolvingCompareIds = {};
  state.handoffInbox = [];
  state.peekDraft = {};
  state.selectedSessionId = "__new__";
  state.selectedModelId = "";
  state.hostSending = false;
  state.hostReplies = [];
  if (state.peekMode === "session") closeSidePeek();
  state.photoNotes = [];
  closeModal("photoModal");
  state.recentAdoptedDrafts = [];
  state.openAnnotateNodeId = state.annotatingNodeId = "";
  state.approvingIds = {};
  state.draftActionBusy = {};
  state.releasingTicketIds = {};
  state.ackingHandoffIds = {};
  state.snoozeBusy = {};
  state.activePreviewVersionId = "";
  var frame = $("previewFrame");
  if (frame) {
    frame.removeAttribute("data-loaded-src");
    frame.style.display = "none";
    frame.src = "about:blank";
  }
  if (!cfg.deferRender) {
    if (state.activeView === "ext_stage" && state.activeStageExtensionId) {
      var curExt = (Array.isArray(state.extensions) ? state.extensions : []).find(function (e) {
        return e && e.id === state.activeStageExtensionId && e.enabled !== false;
      }) || null;
      var extBound = curExt && Array.isArray(curExt.boundWorkspaces) ? curExt.boundWorkspaces : [];
      var extVisibleInNext = Boolean(curExt && (extBound.length === 0 || extBound.some(function (b) { return sameWorkspace(b, next); })));
      if (extVisibleInNext && typeof openExtensionStage === "function") {
        openExtensionStage(curExt.id, { workspaceDir: next });
      } else if (curExt && !extVisibleInNext) {
        setActiveView("blueprint");
        if (!cfg.silentToast) showToast("当前扩展仅绑定原项目，已切回任务面板");
      }
    }
    renderAllVisible();
    renderUndoPanel();
  }
  connectSse();
  refreshWorkbenchState().then(function () {
    if (epoch !== state.workspaceEpoch || !currentWorkspaceReady()) return;
    if (!cfg.silentToast) showToast("已切换到项目：" + workspaceBaseName(next));
  });
  refreshUndoList();
  refreshSurfaceState();
  refreshCrossHarnessExtras();
  refreshWorkspacesOverview();
}

function copyHandoffPackForWorkspace(wsDir) {
  var targetWs = String(wsDir || getTargetWorkspaceDir() || "").trim();
  if (!targetWs) { showToast("请选择项目后再复制"); return; }
  var request = ++state.copyRequest;
  fetchJson(withWorkspaceQuery("/api/exoskeleton/handoff/pack", targetWs)).then(function (res) {
    if (request !== state.copyRequest) return;
    if (!res.ok || !res.data || res.data.ok !== true || !sameWorkspace(targetWs, res.data.workspaceDir)
      || typeof res.data.copyText !== "string" || !res.data.copyText.trim()) {
      showToast("未取得「" + workspaceBaseName(targetWs) + "」的项目摘要，剪贴板未更改。请重试。");
      return;
    }
    copyToClipboard(res.data.copyText, "已复制「" + workspaceBaseName(targetWs) + "」的项目摘要，可粘贴给网页 AI");
  });
}

/* ===== Preview 36px Thin Host Frame, View Switcher, Offline Fallback & PostMessage ===== */
function buildExtensionViewUrl(ext) {
  if (!ext || !ext.url) return "";
  if (ext.passWorkspaceParam === false) return ext.url;
  var sep = ext.url.indexOf("?") >= 0 ? "&" : "?";
  var params = ["theme=" + encodeURIComponent(state.theme)];
  var ws = getTargetWorkspaceDir();
  if (ws) {
    params.push("workspaceDir=" + encodeURIComponent(ws));
    params.push("workspace=" + encodeURIComponent(ws));
  }
  var orig = state.daemonOrigin || (window.location && window.location.origin) || "";
  if (orig) params.push("exoOrigin=" + encodeURIComponent(orig));
  return ext.url + sep + params.join("&");
}

function postContextToPreviewFrame() {
  var frame = $("previewFrame");
  if (!frame || !frame.contentWindow) return;
  try {
    frame.contentWindow.postMessage({
      type: "exo:context",
      theme: state.theme,
      workspaceDir: getTargetWorkspaceDir(),
      exoOrigin: state.daemonOrigin || (window.location && window.location.origin) || ""
    }, "*");
  } catch (e) {}
}

function photoButtons(note) {
  return (note.images || []).map(function (file) {
    return '<button type="button" class="btn-mini" data-handoff-image="' + escapeHtml(note.noteId) +
      '" data-image-index="' + file.index + '">查看 ' + escapeHtml(file.name) + '</button>';
  }).join("");
}

function openReceivedPhoto(button) {
  if (!currentWorkspaceReady()) return;
  var request = ++state.photoRequest;
  var target = getTargetWorkspaceDir();
  var content = $("photoContent");
  content.textContent = "正在读取本机图片…";
  $("photoTitle").textContent = workspaceBaseName(target) + " · 手机图片";
  openModal("photoModal");
  fetchJson("/api/exoskeleton/bus/handoff/image", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ workspaceDir: target, noteId: button.getAttribute("data-handoff-image"), index: Number(button.getAttribute("data-image-index")) })
  }).then(function (r) {
    if (request !== state.photoRequest || !sameWorkspace(target, getTargetWorkspaceDir())) return;
    if (!r.ok || !r.data || !r.data.ok || !["image/png", "image/jpeg", "image/webp"].includes(r.data.mime)) {
      content.textContent = "暂时无法读取这张图片。请确认原件仍在本机，再重试。";
      return;
    }
    var image = document.createElement("img");
    image.alt = r.data.name;
    image.style.cssText = "max-width:100%;max-height:72vh;object-fit:contain;align-self:center";
    image.onerror = function () { if (request === state.photoRequest) content.textContent = "图片无法显示，请检查原件。"; };
    image.src = "data:" + r.data.mime + ";base64," + r.data.data;
    $("photoTitle").textContent = workspaceBaseName(target) + " · " + r.data.name;
    content.replaceChildren(image);
  });
}

function renderPreviewSwitcher() {
  var gallery = $("receivedPhotos");
  if (gallery) {
    gallery.classList.toggle("hidden", !state.photoNotes.length);
    gallery.innerHTML = state.photoNotes.length ? '<span style="white-space:nowrap">手机图片</span>' + state.photoNotes.map(photoButtons).join("") : "";
  }
  var lbl = $("previewSwitcherLabel");
  var menu = $("previewSwitcherMenu");
  var pill = $("previewStatusPill");
  var sel = resolvePreviewViewSelection(state.extensions, state.activeExtViewId, state.userChoseBuiltinPreview);
  state.activeExtViewId = sel.activeExtId;

  if (lbl) {
    lbl.textContent = (sel.mode === "extension" && sel.activeExt)
      ? String(sel.activeExt.name || sel.activeExt.id)
      : "内置预览";
  }

  // Rule from external critic: NEVER show static "基础雏形" or redundant "实时预览" pill on default builtin mode!
  // Only display right-hand status pill on state change (extension taking over OR extension offline).
  if (pill) {
    var offlineErr = sel.activeExtId ? state.extOfflineMap[sel.activeExtId] : "";
    if (offlineErr) {
      pill.textContent = "扩展离线 · 已降级";
      pill.className = "pill-chip amber";
    } else if (sel.mode === "extension" && sel.activeExt) {
      pill.textContent = sel.activeExt.replaces === "preview" ? "扩展接管" : "外部扩展";
      pill.className = "pill-chip ok";
    } else {
      pill.textContent = "";
      pill.className = "pill-chip hidden";
    }
  }

  if (!menu) return;
  var items = [];
  items.push(
    '<button type="button" class="view-menu-item' + (sel.mode === "builtin" ? ' is-active' : '') + '" data-switch-ext-view="__builtin__">' +
      '<div class="view-menu-title"><span>内置预览</span><span class="pill-chip">默认</span></div>' +
      '<div class="view-menu-desc">单文件、网页原型与图集基础预览，支持随时接入更强的自定义视图替换。</div>' +
    '</button>'
  );
  if (sel.views.length > 0) {
    items.push('<div class="view-menu-divider"></div>');
    for (var i = 0; i < sel.views.length; i += 1) {
      var v = sel.views[i];
      var active = sel.mode === "extension" && sel.activeExtId === v.id;
      items.push(
        '<button type="button" class="view-menu-item' + (active ? ' is-active' : '') + '" data-switch-ext-view="' + escapeHtml(v.id) + '">' +
          '<div class="view-menu-title"><span>' + escapeHtml(v.name || v.id) + '</span><span class="pill-chip ok">' + (v.replaces === "preview" ? '接管预览' : '视图扩展') + '</span></div>' +
          '<div class="view-menu-desc">' + escapeHtml(v.description || v.url) + '</div>' +
        '</button>'
      );
    }
  }
  items.push('<div class="view-menu-divider"></div>');
  items.push(
    '<button type="button" class="view-menu-item" id="copyExtJsonBtn">' +
      '<div class="view-menu-title"><span>复制扩展配置模板</span></div>' +
      '<div class="view-menu-desc">可接入自定义 3D 文件预览或任意本机画板页面。</div>' +
    '</button>' +
    '<button type="button" class="view-menu-item" data-jump-view="vault">' +
      '<div class="view-menu-title"><span>管理历史版本</span></div>' +
    '</button>'
  );
  menu.innerHTML = items.join("");
  menu.classList.toggle("hidden", !state.previewMenuOpen);
  var btn = $("previewSwitcherBtn");
  if (btn) btn.setAttribute("aria-expanded", state.previewMenuOpen ? "true" : "false");
}

function renderExtOfflineBanner(ext, errMsg) {
  var banner = $("extOfflineBanner");
  if (!banner) return;
  if (!ext) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    return;
  }
  banner.classList.remove("hidden");
  banner.innerHTML =
    '<span>扩展视图「' + escapeHtml(ext.name || ext.id) + '」离线或未响应' + (errMsg ? ('（' + escapeHtml(errMsg) + '）') : '') + '，已自动保留内置预览防白屏。</span>' +
    '<div style="display:inline-flex;gap:6px">' +
      '<button type="button" class="btn-mini" data-retry-ext-view="' + escapeHtml(ext.id) + '">重试扩展</button>' +
      '<button type="button" class="btn-mini primary" data-switch-ext-view="__builtin__">切回内置预览</button>' +
    '</div>';
}

function resolveLatestPreviewVersionId() {
  var pSlice = state.wbState && state.wbState.previews;
  var vers = (pSlice && Array.isArray(pSlice.versions)) ? pSlice.versions : [];
  if (vers.length === 0) return "";
  var curId = (pSlice && typeof pSlice.currentVersionId === "string") ? pSlice.currentVersionId.trim() : "";
  if (curId && vers.some(function (v) { return v && String(v.versionId || "") === curId; })) return curId;
  var last = vers[vers.length - 1];
  return last ? String(last.versionId || "") : "";
}

function resolveEffectivePreviewVersionId() {
  var pSlice = state.wbState && state.wbState.previews;
  var vers = (pSlice && Array.isArray(pSlice.versions)) ? pSlice.versions : [];
  var chosen = String(state.activePreviewVersionId || "").trim();
  if (chosen && vers.some(function (v) { return v && String(v.versionId || "") === chosen; })) return chosen;
  return resolveLatestPreviewVersionId();
}

function renderPreviewVersionBar() {
  var bar = $("previewVersionBar");
  if (!bar) return;
  var sel = resolvePreviewViewSelection(state.extensions, state.activeExtViewId, state.userChoseBuiltinPreview);
  if (sel.mode === "extension") {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  var pSlice = state.wbState && state.wbState.previews;
  var vers = (pSlice && Array.isArray(pSlice.versions)) ? pSlice.versions : [];
  if (vers.length === 0) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  var latestId = resolveLatestPreviewVersionId();
  var activeVer = resolveEffectivePreviewVersionId();
  if (activeVer && !state.activePreviewVersionId) state.activePreviewVersionId = activeVer;
  bar.classList.remove("hidden");
  var ordered = vers.slice().reverse();
  bar.innerHTML =
    '<select class="preview-ver-select" id="previewVersionSelect" aria-label="切换预览版本" title="切换预览版本（共 ' + vers.length + ' 版）">' +
      ordered.map(function (v) {
        var vid = String(v.versionId || "");
        var rawLbl = sanitizePlainCopy(String(v.label || v.title || vid));
        var text = (vid === latestId ? ("最新 · " + rawLbl) : rawLbl);
        return '<option value="' + escapeHtml(vid) + '"' + (vid === activeVer ? ' selected' : '') + '>' + escapeHtml(text) + '</option>';
      }).join("") +
    '</select>';
}

function getBuiltinPreviewUrl() {
  var base = state.daemonOrigin ? (state.daemonOrigin + API + "/preview") : (API + "/preview");
  var url = withWorkspaceQuery(base);
  var effectiveVer = resolveEffectivePreviewVersionId();
  if (effectiveVer) {
    url += (url.indexOf("?") >= 0 ? "&" : "?") + "versionId=" + encodeURIComponent(effectiveVer);
  }
  return url;
}

function ensurePreviewFrameLoaded(forceReload) {
  var frame = $("previewFrame");
  var fallback = $("previewFallback");
  if (!frame) return;
  frame.removeAttribute("data-ext-id");
  frame.removeAttribute("data-exo-ext-frame");
  frame.removeAttribute("sandbox");
  frame.removeAttribute("allow");
  var pSlice = state.wbState && state.wbState.previews;
  var hasVersions = Boolean(pSlice && Array.isArray(pSlice.versions) && pSlice.versions.length > 0);
  if (!hasVersions) {
    frame.style.display = "none";
    if (fallback) fallback.style.display = "flex";
    return;
  }
  frame.style.display = "block";
  if (fallback) fallback.style.display = "none";
  var url = getBuiltinPreviewUrl();
  if (forceReload || frame.getAttribute("data-loaded-src") !== url) {
    frame.setAttribute("data-loaded-src", url);
    frame.onload = function () { postContextToPreviewFrame(); };
    frame.src = url;
  }
}

var LOCAL_WEB_SANDBOX_ATTR = "allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox";
var LOCAL_WEB_ALLOW_ATTR = "clipboard-read; clipboard-write";
var MICRO_HTML_SANDBOX_ATTR = "allow-scripts allow-same-origin allow-forms allow-downloads";

function loadExtensionViewIntoPreview(ext, forceReload) {
  var frame = $("previewFrame");
  var fallback = $("previewFallback");
  if (!frame || !ext || !ext.url) return;
  var url = buildExtensionViewUrl(ext);
  var hostKind = ext.hostKind || (ext.htmlPath ? "micro_html" : (ext.mcpApp ? "mcp_app" : "local_web"));
  if (hostKind === "local_web" && isEmbeddedHost() && isCrossOriginLoopbackUrl(url)) {
    var banner = $("extOfflineBanner");
    if (banner) {
      banner.classList.remove("hidden");
      banner.innerHTML =
        '<span>当前处于嵌入式侧栏，无法直接加载跨端口本地扩展「' + escapeHtml(ext.name || ext.id) + '」。</span>' +
        '<div style="display:inline-flex;gap:6px">' +
          '<button type="button" class="btn-mini primary" data-open-wide-ext="' + escapeHtml(ext.id) + '">在独立外骨骼窗口打开此扩展</button>' +
          '<button type="button" class="btn-mini" data-switch-ext-view="__builtin__">切回内置预览</button>' +
        '</div>';
    }
    ensurePreviewFrameLoaded(false);
    return;
  }
  renderExtOfflineBanner(null);
  var applyFrame = function () {
    if (state.activeExtViewId !== ext.id) return;
    frame.style.display = "block";
    if (fallback) fallback.style.display = "none";
    frame.setAttribute("data-ext-id", ext.id);
    frame.setAttribute("data-exo-ext-frame", "1");
    if (hostKind === "micro_html") {
      frame.setAttribute("sandbox", MICRO_HTML_SANDBOX_ATTR);
      frame.removeAttribute("allow");
    } else {
      frame.setAttribute("sandbox", LOCAL_WEB_SANDBOX_ATTR);
      frame.setAttribute("allow", LOCAL_WEB_ALLOW_ATTR);
    }
    if (forceReload || frame.getAttribute("data-loaded-src") !== url) {
      frame.setAttribute("data-loaded-src", url);
      frame.onerror = function () {
        state.extOfflineMap[ext.id] = "连接被拒绝";
        renderPreviewSwitcher();
        renderExtOfflineBanner(ext, "连接被拒绝");
        ensurePreviewFrameLoaded(true);
      };
      frame.onload = function () {
        delete state.extOfflineMap[ext.id];
        renderPreviewSwitcher();
        renderExtOfflineBanner(null);
        postContextToPreviewFrame();
      };
      frame.src = url;
    }
  };
  if (typeof fetch === "function") {
    var done = false;
    var timer = setTimeout(function () { if (!done) { done = true; applyFrame(); } }, 1200);
    fetchJson("/api/exoskeleton/extensions/health?id=" + encodeURIComponent(ext.id), { timeoutMs: 4000 }).then(function (res) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (res.ok && res.data && res.data.reachable === false) {
        state.extOfflineMap[ext.id] = res.data.error || "本机扩展服务未启动";
        renderPreviewSwitcher();
        renderExtOfflineBanner(ext, res.data.error || "本机扩展服务未启动");
        ensurePreviewFrameLoaded(true);
        return;
      }
      delete state.extOfflineMap[ext.id];
      renderPreviewSwitcher();
      applyFrame();
    }).catch(function () {
      if (done) return;
      done = true;
      clearTimeout(timer);
      applyFrame();
    });
  } else {
    applyFrame();
  }
}

function refreshActivePreviewSurface(forceReload) {
  var sel = resolvePreviewViewSelection(state.extensions, state.activeExtViewId, state.userChoseBuiltinPreview);
  state.activeExtViewId = sel.activeExtId;
  renderPreviewSwitcher();
  renderPreviewVersionBar();
  if (sel.mode === "extension" && sel.activeExt) {
    loadExtensionViewIntoPreview(sel.activeExt, forceReload);
  } else {
    renderExtOfflineBanner(null);
    ensurePreviewFrameLoaded(forceReload);
  }
}

function switchExtensionView(extId, silent) {
  state.previewMenuOpen = false;
  var raw = String(extId || "").trim();
  if (!raw || raw === "__builtin__") {
    state.userChoseBuiltinPreview = true;
    state.activeExtViewId = "";
    renderExtOfflineBanner(null);
    renderPreviewSwitcher();
    renderPreviewVersionBar();
    ensurePreviewFrameLoaded(true);
    if (!silent) showToast("已切回内置预览");
    return;
  }
  state.userChoseBuiltinPreview = false;
  state.activeExtViewId = raw;
  if (state.activeView !== "preview") setActiveView("preview");
  renderPreviewSwitcher();
  var hit = (state.extensions || []).find(function (e) { return e && e.id === state.activeExtViewId && e.url; });
  if (hit) {
    loadExtensionViewIntoPreview(hit, true);
    if (!silent) showToast("已切换到扩展视图：" + (hit.name || hit.id));
  }
}

function renderExtensionWidgets() {
  // Side widgets are rendered exclusively in the right workbench pane scoped by boundWorkspaces
  // to avoid duplicate iframes on the home stage.
  var host = $("extWidgetsHost");
  if (!host) return;
  host.classList.add("hidden");
  if (host.innerHTML) host.innerHTML = "";
}

function refreshExtensionWidgetRpc(ext) {
  if (!ext || !ext.id || !ext.endpoint) return;
  fetchJson("/api/exoskeleton/organ/call", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ organId: ext.id, action: "widget", idempotent: true, workspaceDir: getTargetWorkspaceDir() || undefined })
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      state.extWidgetData[ext.id] = { ok: true, text: res.data.reply || JSON.stringify(res.data.data || res.data, null, 2) };
    } else {
      state.extWidgetData[ext.id] = { ok: false, text: (res.data && res.data.error) || "小部件服务暂未响应" };
    }
    if (typeof renderSideWorkbench === "function") renderSideWorkbench();
  });
}

/* ===== Topbar Right-Inspector Toggle & Blueprint Segmented Subtabs Bindings ===== */
function bindIaNavLayoutEvents() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (typeof window !== "undefined" && window.__exoIaNavLayoutBound) return;
  if (typeof window !== "undefined") window.__exoIaNavLayoutBound = true;

  if (typeof window !== "undefined" && typeof window.__EXO_SYNC_OS_KEYCAPS__ === "function") {
    try { window.__EXO_SYNC_OS_KEYCAPS__(); } catch (e) {}
  }

  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    if (t.closest("#topbarInspectorToggleBtn")) {
      if (isNarrowDrawerViewport() || isEmbeddedHost()) {
        state.workbenchDrawerOpen = !state.workbenchDrawerOpen;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
      } else {
        state.workbenchCollapsed = !state.workbenchCollapsed;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
        persistCurrentSpaceLayout(true);
      }
      return;
    }

    var bpSubBtn = t.closest("[data-bp-subtab]");
    if (bpSubBtn) {
      setBlueprintSubtab(bpSubBtn.getAttribute("data-bp-subtab") || "tickets");
      return;
    }

    if (t.closest("[data-jump-blueprint-top]")) {
      setBlueprintSubtab("outline");
      return;
    }

    if (t.closest("[data-jump-tickets-filter]")) {
      setBlueprintSubtab("tickets");
      return;
    }
  });
}

bindIaNavLayoutEvents();
