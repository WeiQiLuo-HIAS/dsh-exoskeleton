/* DSH 0.3.0-rc.2 native right-sidebar host: 38px monochrome single-row nav, guide card, openTabIn & rising-edge auto-reveal (pure ES5). */
var WB_NATIVE_SIDEBAR_KEY = "__DSH_WB_NATIVE_SIDEBAR__";
var WB_NATIVE_SIDEBAR = (function () {
  var w = typeof liveWindow === "function" ? liveWindow() : (typeof window !== "undefined" ? window : null);
  var existing = w && w[WB_NATIVE_SIDEBAR_KEY];
  if (existing && typeof existing === "object") return existing;
  var state = { available: false, mounted: false, activePanelId: "", sidebarRight: null, open: null, toggle: null };
  if (w) w[WB_NATIVE_SIDEBAR_KEY] = state;
  return state;
})();
var NATIVE_DIRECT_PANELS = {
  "prototype-preview": 1, blueprint: 1, "task-board": 1, "activity-stream": 1, "knowledge-vault": 1, "remote-commander": 1,
};
var NATIVE_PRIMARY_TABS = [
  { id: "prototype-preview", label: "预览" },
  { id: "task-board", label: "任务" },
  { id: "blueprint", label: "蓝图" },
  { id: "knowledge-vault", label: "资料库" },
];
var NATIVE_ICON_TABS = [
  { id: "activity-stream", title: "动态与协作关系图" },
  { id: "remote-commander", title: "手机随身联动" },
  { id: "workbench.settings", title: "设置与零件" },
];

function isNativeSidebarAvailable() { return !!(WB_NATIVE_SIDEBAR && WB_NATIVE_SIDEBAR.available); }
function isNativeSidebarMounted() { return !!(WB_NATIVE_SIDEBAR && WB_NATIVE_SIDEBAR.mounted); }

function currentMountedSessionId(sr) {
  var target = sr || (WB_NATIVE_SIDEBAR && WB_NATIVE_SIDEBAR.sidebarRight);
  try {
    if (target && target.mounted && typeof target.mounted.getSnapshot === "function") {
      var sid = target.mounted.getSnapshot();
      return sid ? String(sid) : null;
    }
  } catch (e) {}
  return null;
}

function isNativeSidebarOpen(sessionId) {
  var sr = WB_NATIVE_SIDEBAR && WB_NATIVE_SIDEBAR.sidebarRight;
  if (!sr) return false;
  try {
    if (sessionId && sr.mounted && typeof sr.mounted.getSnapshot === "function") {
      if (currentMountedSessionId(sr) !== String(sessionId)) return false;
    }
    if (typeof sr.isExpanded !== "function" || !sr.isExpanded()) return false;
    var act = typeof sr.active === "function" ? sr.active() : null;
    return !!(act && act.kind === "dsh-workbench-v2");
  } catch (e) { return false; }
}

function ExoskeletonGuideIcon(props) {
  var sz = (props && props.size) || 22;
  return React.createElement("svg", {
    width: sz, height: sz, className: props && props.className ? props.className : undefined, viewBox: "0 0 24 24",
    fill: "none", stroke: "currentColor", strokeWidth: "1.7", strokeLinecap: "round", strokeLinejoin: "round",
  },
  React.createElement("rect", { x: "3", y: "4", width: "18", height: "16", rx: "3" }),
  React.createElement("line", { x1: "14", y1: "4", x2: "14", y2: "20" }),
  React.createElement("path", { d: "M7 9.5h4M7 13.5h3" }),
  React.createElement("circle", { cx: "17.5", cy: "10", r: "1.3" }),
  React.createElement("path", { d: "M16.2 14.5h2.6" }));
}

function nativeSidebarPanelSpecs() {
  var groups = drawerPanels(), out = [], seen = {};
  var pushList = function (list) {
    for (var i = 0; i < list.length; i += 1) {
      var raw = list[i];
      if (!raw || !raw.id || raw.id === "virtual-cursors" || seen[raw.id]) continue;
      var spec = panelSpec(raw.id) || raw;
      if (!spec || !spec.id) continue;
      seen[spec.id] = true;
      out.push(spec);
    }
  };
  pushList(groups.core || []);
  pushList(groups.ext || []);
  if (typeof SETTINGS_PANEL !== "undefined" && SETTINGS_PANEL && !seen[SETTINGS_PANEL.id]) {
    seen[SETTINGS_PANEL.id] = true;
    out.push(SETTINGS_PANEL);
  }
  return out;
}

function resolveNativeSidebarPanelId(state, specs) {
  var wanted = (state && state.nativeSidebarPanelId) || WB_NATIVE_SIDEBAR.activePanelId || "";
  for (var i = 0; i < specs.length; i += 1) if (specs[i].id === wanted) return wanted;
  if (wanted && NATIVE_DIRECT_PANELS[wanted] === 1) return wanted;
  for (var j = 0; j < specs.length; j += 1) if (specs[j].id === "task-board") return "task-board";
  return specs.length ? specs[0].id : "task-board";
}

function openNativeSidebar(panelId, sessionId) {
  var specs = nativeSidebarPanelSpecs();
  var validWanted = panelId && (panelSpec(panelId) || NATIVE_DIRECT_PANELS[panelId] === 1);
  var pid = validWanted ? panelId : resolveNativeSidebarPanelId(store.get(), specs);
  WB_NATIVE_SIDEBAR.activePanelId = pid;
  store.set({ nativeSidebarPanelId: pid, drawerOpen: false, nativeMoreOpen: false });
  if (typeof SETTINGS_PANEL !== "undefined" && pid === SETTINGS_PANEL.id && typeof loadParts === "function") loadParts();
  var sr = WB_NATIVE_SIDEBAR.sidebarRight;
  if (!sr) return false;
  var sid = sessionId || currentMountedSessionId(sr) || (store.get().sessionId || "");
  if (sid && typeof sr.openTabIn === "function") {
    try { sr.openTabIn(sid, "dsh-workbench-v2"); if (typeof notifyLive === "function") notifyLive(); return true; } catch (e) {}
  }
  if (typeof sr.openTab === "function") {
    try { sr.openTab("dsh-workbench-v2"); if (typeof notifyLive === "function") notifyLive(); return true; } catch (e2) {}
  }
  return false;
}
WB_NATIVE_SIDEBAR.open = openNativeSidebar;

function toggleNativeSidebar(panelId, sessionId) {
  var sr = WB_NATIVE_SIDEBAR.sidebarRight;
  var targetPid = panelId || resolveNativeSidebarPanelId(store.get(), nativeSidebarPanelSpecs());
  var curPid = store.get().nativeSidebarPanelId || WB_NATIVE_SIDEBAR.activePanelId || "";
  if (isNativeSidebarOpen(sessionId) && (!panelId || curPid === targetPid)) {
    if (sr && typeof sr.toggleExpanded === "function") {
      try { sr.toggleExpanded(); if (typeof notifyLive === "function") notifyLive(); return false; } catch (e) {}
    }
  }
  return openNativeSidebar(targetPid, sessionId);
}
WB_NATIVE_SIDEBAR.toggle = toggleNativeSidebar;

function isWideViewportForAutoReveal() {
  var w = typeof liveWindow === "function" ? liveWindow() : (typeof window !== "undefined" ? window : null);
  try { return !!(w && typeof w.matchMedia === "function" && w.matchMedia("(width > 768px)").matches); } catch (e) { return false; }
}

function cycleCuaGuardMode(curMode) {
  var nextMode = curMode === "polite" ? "paused" : (curMode === "paused" ? "unattended" : "polite");
  var labels = { polite: "桌面自动操作：礼貌让路", paused: "桌面自动操作：已暂停", unattended: "桌面自动操作：离桌值守" };
  postJson(withContextQuery(API + "/cua-guard"), { mode: nextMode }).then(function (res) {
    if (res && typeof res === "object" && res.mode) {
      store.set({ cuaGuard: { mode: res.mode, quietMs: res.quietMs, lastHumanAt: res.lastHumanAt, lastOp: res.lastOp || null, pausedByHuman: !!res.pausedByHuman } });
    }
    flash("已切换为：" + (labels[nextMode] || nextMode));
    if (typeof loadState === "function") loadState();
  }).catch(function (err) { flash("切换桌面自动操作模式失败：" + String((err && err.message) || err)); });
}

function nativeSidebarCuaStatus(state) {
  var cg = state && state.cuaGuard && typeof state.cuaGuard === "object" ? state.cuaGuard : null;
  if (!cg || !cg.mode) return null;
  var mode = String(cg.mode);
  var label = mode === "paused" ? "桌面自动操作：已暂停" : mode === "unattended" ? "桌面自动操作：离桌值守" : (cg.pausedByHuman ? "桌面自动操作：让路中" : "桌面自动操作：礼貌让路");
  var dotColor = mode === "paused" ? "var(--dsw-alias-state-idle-primary,#848587)" : mode === "unattended" ? "var(--dsw-alias-state-done-primary,#a78bfa)" : (cg.pausedByHuman ? "var(--dsw-alias-state-warn-primary,#f59e0b)" : "var(--dsw-alias-state-success-primary,#22c55e)");
  return h("button", {
    type: "button", className: "wb-cua-status", "data-dsh-cua-guard-pill": mode,
    title: "点击切换桌面自动操作模式：有人用电脑时自动让路 / 已暂停 / 离桌值守",
    onClick: function () { cycleCuaGuardMode(mode); },
  }, h("i", { className: "wb-cua-dot", style: { background: dotColor } }), h("span", null, label));
}

function selectNativeTab(panelId) {
  WB_NATIVE_SIDEBAR.activePanelId = panelId;
  store.set({ nativeSidebarPanelId: panelId, nativeMoreOpen: false });
  if (typeof SETTINGS_PANEL !== "undefined" && panelId === SETTINGS_PANEL.id && typeof loadParts === "function") loadParts();
}

function NativeSidebarTabBody() {
  var state = useStoreTick(), specs = nativeSidebarPanelSpecs();
  var activePanel = resolveNativeSidebarPanelId(state, specs);
  WB_NATIVE_SIDEBAR.activePanelId = activePanel;
  var latestPvKey = typeof latestPreviewKey === "function" ? latestPreviewKey(state) : "";
  useEffect(function () {
    WB_NATIVE_SIDEBAR.mounted = true;
    if (!store.get().nativeSidebarMounted) store.set({ nativeSidebarMounted: true });
    if (typeof resetHostMainPush === "function") resetHostMainPush();
    connectEvents(); loadState(); loadParts();
    return function () {
      WB_NATIVE_SIDEBAR.mounted = false;
      if (store.get().nativeSidebarMounted) store.set({ nativeSidebarMounted: false });
      if (typeof applyHostMainPush === "function") applyHostMainPush(store.get());
    };
  }, []);
  useEffect(function () {
    if (activePanel === "prototype-preview" && latestPvKey && isNativeSidebarOpen() && typeof acknowledgePreviewDock === "function") {
      acknowledgePreviewDock(latestPvKey);
    }
  }, [activePanel, latestPvKey]);
  var byId = {}, i, primaryTabs = [], primarySet = {}, iconTabs = [], iconSet = {}, overflowSpecs = [];
  for (i = 0; i < specs.length; i += 1) byId[specs[i].id] = specs[i];
  for (i = 0; i < NATIVE_PRIMARY_TABS.length; i += 1) {
    if (byId[NATIVE_PRIMARY_TABS[i].id]) { primaryTabs.push({ spec: byId[NATIVE_PRIMARY_TABS[i].id], label: NATIVE_PRIMARY_TABS[i].label }); primarySet[NATIVE_PRIMARY_TABS[i].id] = 1; }
  }
  for (i = 0; i < NATIVE_ICON_TABS.length; i += 1) {
    if (byId[NATIVE_ICON_TABS[i].id]) { iconTabs.push({ spec: byId[NATIVE_ICON_TABS[i].id], title: NATIVE_ICON_TABS[i].title }); iconSet[NATIVE_ICON_TABS[i].id] = 1; }
  }
  for (i = 0; i < specs.length; i += 1) if (!primarySet[specs[i].id] && !iconSet[specs[i].id]) overflowSpecs.push(specs[i]);
  var overflowActive = overflowSpecs.some(function (s) { return s.id === activePanel; });
  var mobileOnline = !!(state.mobileCompanion && state.mobileCompanion.connected);
  var liveCursors = typeof activeCursors === "function" ? activeCursors(state).length > 0 : false;
  return h("div", {
    className: "dsh-wb-root wb-native-sidebar", "data-dsh-native-sidebar": "true",
    "data-dsh-panel-id": activePanel, "data-cursor-anchor": "panel:" + activePanel, "data-compact": "true",
    style: { position: "relative", top: "auto", left: "auto", right: "auto", bottom: "auto", zIndex: "auto", pointerEvents: "auto", display: "flex", flexDirection: "column", height: "100%", width: "100%", minHeight: 0, overflow: "hidden" },
  },
  h("header", { className: "wb-nav-bar", "data-dsh-native-sidebar-tabs": "true" },
    h("nav", { className: "wb-nav-tabs", role: "tablist", "aria-label": "外骨骼工作台主视图" },
      primaryTabs.map(function (item) {
        var spec = item.spec, active = spec.id === activePanel;
        var dot = typeof panelCursorColor === "function" ? panelCursorColor(state, spec.id) : "";
        var cnt = typeof dockTabCount === "function" ? dockTabCount(state, spec.id) : "";
        return h("button", {
          key: spec.id, type: "button", className: "wb-nav-tab", "data-native-sidebar-tab": spec.id,
          "data-active": active ? "true" : "false", role: "tab", "aria-selected": active ? "true" : "false", title: spec.title,
          onClick: function () { selectNativeTab(spec.id); },
        }, dot ? h("i", { className: "wb-nav-dot", style: { background: dot } }) : null, h("span", null, item.label), cnt ? h("span", { className: "wb-nav-cnt" }, cnt) : null);
      })),
    h("div", { className: "wb-nav-tools" },
      iconTabs.map(function (item) {
        var spec = item.spec, active = spec.id === activePanel;
        var hasDot = (spec.id === "remote-commander" && mobileOnline) || (spec.id === "activity-stream" && liveCursors);
        return h("button", {
          key: spec.id, type: "button", className: "wb-nav-icon-btn", "data-native-sidebar-tab": spec.id,
          "data-active": active ? "true" : "false", title: item.title || spec.title, "aria-label": item.title || spec.title,
          onClick: function () { selectNativeTab(spec.id); },
        }, typeof wbIcon === "function" ? wbIcon(wbPanelIconName(spec.id), 15) : spec.title, hasDot ? h("i", { className: "wb-nav-icon-badge" }) : null);
      }),
      overflowSpecs.length > 0 ? h("button", {
        type: "button", className: "wb-nav-icon-btn", "data-dsh-native-more-btn": "true",
        "data-active": (state.nativeMoreOpen || overflowActive) ? "true" : "false",
        title: "更多面板", "aria-label": "更多面板", "aria-expanded": state.nativeMoreOpen ? "true" : "false",
        onClick: function () { store.set({ nativeMoreOpen: !state.nativeMoreOpen }); },
      }, typeof wbIcon === "function" ? wbIcon("more", 15) : "⋯") : null),
    state.nativeMoreOpen && overflowSpecs.length > 0 ? h("div", { className: "wb-nav-menu", "data-dsh-native-more-menu": "true", role: "menu" },
      overflowSpecs.map(function (spec) {
        var active = spec.id === activePanel;
        return h("button", {
          key: spec.id, type: "button", className: "wb-nav-menu-item", role: "menuitem",
          "data-native-sidebar-tab": spec.id, "data-active": active ? "true" : "false",
          onClick: function () { selectNativeTab(spec.id); },
        }, h("span", { className: "wb-nav-menu-left" }, typeof wbIcon === "function" ? wbIcon(wbPanelIconName(spec.id), 14) : null, h("span", null, shortPanelTitle(spec))), active && typeof wbIcon === "function" ? wbIcon("check", 13) : null);
      })) : null),
  typeof FirstRunWelcomeCard === "function" ? FirstRunWelcomeCard(state) : null,
  h("div", {
    className: "wb-panel-body wb-native-body", "data-dsh-native-sidebar-body": activePanel,
    onClick: function () { if (store.get().nativeMoreOpen) store.set({ nativeMoreOpen: false }); },
  }, panelBody(activePanel, state)),
  h("footer", { className: "wb-native-foot" },
    h("span", { "data-dsh-ask-ai-hint": "true" }, "不会用？直接问 AI"),
    nativeSidebarCuaStatus(state)));
}

function NativeSidebarHost() { return currentComponent("NativeSidebarTabBody", NativeSidebarTabBody)(); }

function resolveScopedSlots(scoped) {
  var slots = scoped && scoped.slots ? scoped.slots : null;
  if (!slots && scoped && typeof scoped.get === "function") { try { slots = scoped.get("slots"); } catch (e) { slots = null; } }
  if (!slots && typeof hostCtx !== "undefined" && hostCtx) {
    slots = hostCtx.slots || null;
    if (!slots && typeof hostCtx.get === "function") { try { slots = hostCtx.get("slots"); } catch (e2) { slots = null; } }
  }
  return slots;
}

function registerNativeSidebarHost(scoped) {
  if (!scoped || !scoped.sidebarRight || !scoped.sidebarRightTabs || typeof scoped.sidebarRightTabs.register !== "function") return;
  var disposers = [];
  var addDisposer = function (d) {
    if (typeof d === "function") disposers.push(d);
    else if (d && typeof d.dispose === "function") disposers.push(function () { d.dispose(); });
  };
  addDisposer(scoped.sidebarRightTabs.register({
    id: "dsh-workbench-v2.dock", kind: "dsh-workbench-v2", keepMounted: true, multiple: false,
    title: function () { return "外骨骼"; },
    guide: [{ id: "dsh-exoskeleton-guide", order: 40, title: function () { return "外骨骼工作台"; }, description: function () { return "右侧可视化验收、我的资料库与手机无线联动"; }, icon: ExoskeletonGuideIcon }],
  }));
  var slots = resolveScopedSlots(scoped);
  if (slots && typeof slots.register === "function") {
    var regBody = function () { return slots.register({ name: "sidebar.right.pane.tab", key: "dsh-workbench-v2.dock" }, NativeSidebarHost); };
    addDisposer(typeof slots.inject === "function" ? slots.inject("sidebar.right.pane.tab", regBody) : regBody());
  }
  WB_NATIVE_SIDEBAR.available = true;
  WB_NATIVE_SIDEBAR.sidebarRight = scoped.sidebarRight;
  WB_NATIVE_SIDEBAR.open = openNativeSidebar;
  WB_NATIVE_SIDEBAR.toggle = toggleNativeSidebar;
  var sessionEdgeMap = {}, revealing = false;
  var evaluateAutoReveal = function (st) {
    if (revealing || !WB_NATIVE_SIDEBAR.available || !st || st.catalogLoaded === false) return;
    var mountedSid = currentMountedSessionId(WB_NATIVE_SIDEBAR.sidebarRight);
    var storeSid = st && st.sessionId ? String(st.sessionId) : "";
    if (mountedSid && storeSid && mountedSid !== storeSid) return;
    var rawSid = mountedSid || storeSid, mapKey = rawSid || "__default__";
    var nowHas = typeof hasAutoRevealSignal === "function" ? hasAutoRevealSignal(st) : false;
    var hasPrev = Object.prototype.hasOwnProperty.call(sessionEdgeMap, mapKey), prev = hasPrev ? sessionEdgeMap[mapKey] : undefined;
    sessionEdgeMap[mapKey] = nowHas;
    if (!hasPrev) return;
    if (prev === false && nowHas === true && isWideViewportForAutoReveal() && !isNativeSidebarOpen(rawSid || undefined)) {
      revealing = true;
      try { WB_NATIVE_SIDEBAR.open(typeof pickAutoRevealPanel === "function" ? pickAutoRevealPanel(st) : "task-board", rawSid || undefined); } finally { revealing = false; }
    }
  };
  evaluateAutoReveal(store.get());
  addDisposer(store.subscribe(function (st) { evaluateAutoReveal(st); }));
  var subHost = function (sig) {
    if (sig && typeof sig.subscribe === "function") {
      try { addDisposer(sig.subscribe(function () { evaluateAutoReveal(store.get()); if (typeof notifyLive === "function") notifyLive(); })); } catch (eM) {}
    }
  };
  subHost(scoped.sidebarRight.mounted);
  subHost(scoped.sidebarRight.openTabs);
  var disposed = false;
  var cleanup = function () {
    if (disposed) return;
    disposed = true;
    WB_NATIVE_SIDEBAR.available = false; WB_NATIVE_SIDEBAR.mounted = false; WB_NATIVE_SIDEBAR.sidebarRight = null;
    for (var i = disposers.length - 1; i >= 0; i -= 1) { try { disposers[i](); } catch (e3) {} }
    disposers = [];
  };
  if (typeof scoped.effect === "function") { try { scoped.effect(function () { return cleanup; }); } catch (e4) {} }
  return cleanup;
}
