/* DSH 0.3.0-rc.2 native right-sidebar tab host with guide card, openTabIn & rising-edge auto-reveal (pure ES5). */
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
  var cls = props && props.className ? props.className : undefined;
  return React.createElement("svg", {
    width: sz, height: sz, className: cls, viewBox: "0 0 24 24",
    fill: "none", stroke: "currentColor", strokeWidth: "1.8", strokeLinecap: "round", strokeLinejoin: "round",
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
  store.set({ nativeSidebarPanelId: pid, drawerOpen: false });
  if (typeof SETTINGS_PANEL !== "undefined" && pid === SETTINGS_PANEL.id && typeof loadParts === "function") loadParts();
  var sr = WB_NATIVE_SIDEBAR.sidebarRight;
  if (!sr) return false;
  var sid = sessionId || currentMountedSessionId(sr) || (store.get().sessionId || "");
  if (sid && typeof sr.openTabIn === "function") {
    try { sr.openTabIn(sid, "dsh-workbench-v2"); return true; } catch (e) {}
  }
  if (typeof sr.openTab === "function") {
    try { sr.openTab("dsh-workbench-v2"); return true; } catch (e2) {}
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
      try {
        sr.toggleExpanded();
        if (typeof notifyLive === "function") notifyLive();
        return false;
      } catch (e) {}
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
  var labels = { polite: "🖥️ 桌面自动操作：让路中", paused: "⏸ 桌面自动操作：已暂停", unattended: "🌙 桌面自动操作：离桌值守" };
  postJson(withContextQuery(API + "/cua-guard"), { mode: nextMode }).then(function (res) {
    if (res && typeof res === "object" && res.mode) {
      store.set({
        cuaGuard: {
          mode: res.mode, quietMs: res.quietMs, lastHumanAt: res.lastHumanAt,
          lastOp: res.lastOp || null, pausedByHuman: !!res.pausedByHuman,
        },
      });
    }
    flash("已切换为：" + (labels[nextMode] || nextMode));
    if (typeof loadState === "function") loadState();
  }).catch(function (err) { flash("切换桌面自动操作模式失败：" + String((err && err.message) || err)); });
}

function nativeSidebarCuaPill(state) {
  var cg = state && state.cuaGuard && typeof state.cuaGuard === "object" ? state.cuaGuard : null;
  if (!cg || !cg.mode) return null;
  var mode = String(cg.mode);
  var label = mode === "paused" ? "⏸ 桌面自动操作：已暂停"
    : mode === "unattended" ? "🌙 桌面自动操作：离桌值守"
      : (cg.pausedByHuman ? "🖥️ 桌面自动操作：让路中" : "🖥️ 桌面自动操作：礼貌让路");
  var toneColor = mode === "paused" ? C.warn : (mode === "unattended" ? C.purple : C.ok);
  return h("button", {
    type: "button", className: "wb-dock-tab", "data-dsh-cua-guard-pill": mode,
    title: "点击切换桌面自动操作模式：有人用电脑时自动让路 / 已暂停 / 离桌值守",
    style: { marginLeft: "auto", color: toneColor, borderColor: "rgba(15,23,42,0.12)", fontWeight: 600 },
    onClick: function () { cycleCuaGuardMode(mode); },
  }, label);
}

function NativeSidebarTabBody() {
  var state = useStoreTick();
  useEffect(function () {
    WB_NATIVE_SIDEBAR.mounted = true;
    if (!store.get().nativeSidebarMounted) store.set({ nativeSidebarMounted: true });
    if (typeof resetHostMainPush === "function") resetHostMainPush();
    connectEvents();
    loadState();
    loadParts();
    return function () {
      WB_NATIVE_SIDEBAR.mounted = false;
      if (store.get().nativeSidebarMounted) store.set({ nativeSidebarMounted: false });
      if (typeof applyHostMainPush === "function") applyHostMainPush(store.get());
    };
  }, []);
  var specs = nativeSidebarPanelSpecs();
  var activePanel = resolveNativeSidebarPanelId(state, specs);
  WB_NATIVE_SIDEBAR.activePanelId = activePanel;
  return h("div", {
    className: "dsh-wb-root wb-native-sidebar", "data-dsh-native-sidebar": "true",
    "data-dsh-panel-id": activePanel, "data-cursor-anchor": "panel:" + activePanel, "data-compact": "true",
    style: { position: "relative", top: "auto", left: "auto", right: "auto", bottom: "auto", zIndex: "auto", pointerEvents: "auto", display: "flex", flexDirection: "column", height: "100%", width: "100%", minHeight: 0, overflow: "hidden", background: C.bg, color: C.text },
  },
  h("nav", { className: "wb-dock-bar", "data-dsh-native-sidebar-tabs": "true", role: "tablist", "aria-label": "外骨骼工作台原生侧栏标签" },
  specs.map(function (spec) {
    var active = spec.id === activePanel;
    var dot = typeof panelCursorColor === "function" ? panelCursorColor(state, spec.id) : "";
    var cnt = typeof dockTabCount === "function" ? dockTabCount(state, spec.id) : "";
    return h("button", {
      key: spec.id, type: "button", className: "wb-dock-tab", "data-native-sidebar-tab": spec.id,
      "data-active": active ? "true" : "false", role: "tab", "aria-selected": active ? "true" : "false", title: spec.title,
      onClick: function () {
        WB_NATIVE_SIDEBAR.activePanelId = spec.id;
        store.set({ nativeSidebarPanelId: spec.id });
        if (typeof SETTINGS_PANEL !== "undefined" && spec.id === SETTINGS_PANEL.id && typeof loadParts === "function") loadParts();
      },
    },
    dot ? h("i", { className: "wb-dock-dot", style: { background: dot } }) : null,
    h("span", { className: "wb-dock-ico" }, spec.icon || "▦"),
    h("span", { className: "wb-dock-lbl" }, shortPanelTitle(spec)),
    cnt ? h("span", { className: "wb-dock-cnt" }, cnt) : null);
  }),
  nativeSidebarCuaPill(state),
  h("button", {
    type: "button", className: "wb-dock-tab", "data-dsh-native-sidebar-collapse": "true",
    title: "收起右侧外骨骼侧栏",
    style: { marginLeft: state && state.cuaGuard && state.cuaGuard.mode ? "2px" : "auto", padding: "4px 7px" },
    onClick: function () {
      var sr = WB_NATIVE_SIDEBAR && WB_NATIVE_SIDEBAR.sidebarRight;
      if (sr && typeof sr.toggleExpanded === "function") {
        try { sr.toggleExpanded(); return; } catch (e) {}
      }
      if (typeof toggleNativeSidebar === "function") toggleNativeSidebar(activePanel);
    },
  }, "✕")),
  typeof FirstRunWelcomeCard === "function" ? FirstRunWelcomeCard(state) : null,
  h("div", {
    className: "wb-panel-body", "data-dsh-native-sidebar-body": activePanel,
    style: { flex: 1, minHeight: 0, overflow: "auto", padding: "10px 12px" },
  }, panelBody(activePanel, state)),
  h("div", {
    "data-dsh-ask-ai-hint": "true",
    style: { flexShrink: 0, padding: "5px 12px", fontSize: 10.5, color: C.muted, borderTop: "1px solid " + C.border, textAlign: "left", paddingRight: "110px" },
  }, "不会用？直接在对话框里问 AI 就行"));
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
  if (!scoped || !scoped.sidebarRight || !scoped.sidebarRightTabs) return;
  if (typeof scoped.sidebarRightTabs.register !== "function") return;
  var disposers = [];
  var addDisposer = function (d) {
    if (typeof d === "function") disposers.push(d);
    else if (d && typeof d.dispose === "function") disposers.push(function () { d.dispose(); });
  };
  addDisposer(scoped.sidebarRightTabs.register({
    id: "dsh-workbench-v2.dock", kind: "dsh-workbench-v2", keepMounted: true, multiple: false,
    title: function () { return "外骨骼"; },
    guide: [{
      id: "dsh-exoskeleton-guide", order: 40,
      title: function () { return "外骨骼工作台"; },
      description: function () { return "右侧可视化验收、我的资料库与手机无线联动"; },
      icon: ExoskeletonGuideIcon,
    }],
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
    if (revealing || !WB_NATIVE_SIDEBAR.available) return;
    if (!st || st.catalogLoaded === false) return;
    var mountedSid = currentMountedSessionId(WB_NATIVE_SIDEBAR.sidebarRight);
    var storeSid = st && st.sessionId ? String(st.sessionId) : "";
    if (mountedSid && storeSid && mountedSid !== storeSid) return;
    var rawSid = mountedSid || storeSid;
    var mapKey = rawSid || "__default__";
    var nowHas = typeof hasAutoRevealSignal === "function" ? hasAutoRevealSignal(st) : false;
    var hasPrev = Object.prototype.hasOwnProperty.call(sessionEdgeMap, mapKey);
    var prev = hasPrev ? sessionEdgeMap[mapKey] : undefined;
    sessionEdgeMap[mapKey] = nowHas;
    if (!hasPrev) return;
    if (prev === false && nowHas === true && isWideViewportForAutoReveal() && !isNativeSidebarOpen(rawSid || undefined)) {
      var targetPanel = typeof pickAutoRevealPanel === "function" ? pickAutoRevealPanel(st) : "task-board";
      revealing = true;
      try { WB_NATIVE_SIDEBAR.open(targetPanel, rawSid || undefined); } finally { revealing = false; }
    }
  };
  evaluateAutoReveal(store.get());
  addDisposer(store.subscribe(function (st) { evaluateAutoReveal(st); }));
  if (scoped.sidebarRight.mounted && typeof scoped.sidebarRight.mounted.subscribe === "function") {
    try {
      addDisposer(scoped.sidebarRight.mounted.subscribe(function () {
        evaluateAutoReveal(store.get());
        if (typeof notifyLive === "function") notifyLive();
      }));
    } catch (eM) {}
  }
  var disposed = false;
  var cleanup = function () {
    if (disposed) return;
    disposed = true;
    WB_NATIVE_SIDEBAR.available = false;
    WB_NATIVE_SIDEBAR.mounted = false;
    WB_NATIVE_SIDEBAR.sidebarRight = null;
    for (var i = disposers.length - 1; i >= 0; i -= 1) { try { disposers[i](); } catch (e3) {} }
    disposers = [];
  };
  if (typeof scoped.effect === "function") { try { scoped.effect(function () { return cleanup; }); } catch (e4) {} }
  return cleanup;
}
