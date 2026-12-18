/* Bottom-right capsule + 300px drawer menu (core tiles, external group, layout actions). */
function drawerTile(state, spec) {
  var nativeAvail = typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable();
  var nativeMounted = typeof isNativeSidebarMounted === "function" && isNativeSidebarMounted();
  var open = (nativeAvail && nativeMounted) ? (state.nativeSidebarPanelId === spec.id) : !!state.panels[spec.id];
  return h("button", {
    key: spec.id, type: "button", className: "wb-tile", "data-dsh-tile": spec.id,
    "data-open": open ? "true" : "false",
    title: nativeAvail ? (spec.title + "（点击在原生右侧边栏打开）") : (open ? spec.title + "（已打开，点击收回）" : spec.title + "（点击呼出独立浮窗）"),
    onClick: function () {
      if (nativeAvail && typeof WB_NATIVE_SIDEBAR === "object" && WB_NATIVE_SIDEBAR && typeof WB_NATIVE_SIDEBAR.open === "function") {
        WB_NATIVE_SIDEBAR.open(spec.id);
        store.set({ drawerOpen: false });
        return;
      }
      togglePanel(spec.id);
      store.set({ drawerOpen: false });
    },
  },
  h("span", { className: "wb-tile-top" },
    h("span", { style: { display: "inline-flex", alignItems: "center", gap: 5, minWidth: 0, overflow: "hidden" } },
      typeof wbIcon === "function" ? wbIcon(wbPanelIconName(spec.id), 13) : null,
      h("span", { style: { overflow: "hidden", textOverflow: "ellipsis" } }, spec.title)),
    h("span", { className: "wb-tile-mark" }, open ? "●" : "+")),
  h("span", { className: "wb-tile-sub" }, spec.desc || ""));
}

function drawer(state) {
  if (!state.drawerOpen) return null;
  var groups = drawerPanels();
  var isAmbient = function (p) { return p && p.id === "virtual-cursors"; };
  var core = groups.core.filter(function (p) { return !isAmbient(p); }).map(function (p) { return panelSpec(p.id) || p; }).filter(Boolean);
  var ext = groups.ext.filter(function (p) { return !isAmbient(p); }).map(function (p) { return panelSpec(p.id) || p; }).filter(Boolean);
  var drawerStyle = {};
  if (state.capsulePos) {
    var vp = viewport();
    var pos = clampCapsulePos(state.capsulePos);
    if (pos.y < vp.h / 2) { drawerStyle.top = "calc(100% + 8px)"; drawerStyle.bottom = "auto"; }
    else { drawerStyle.bottom = "calc(100% + 8px)"; drawerStyle.top = "auto"; }
    if (pos.x < vp.w / 2) { drawerStyle.left = 0; drawerStyle.right = "auto"; }
    else { drawerStyle.right = 0; drawerStyle.left = "auto"; }
  }
  return h("div", { className: "wb-drawer", "data-dsh-workbench-drawer": "true", role: "menu", "aria-label": "外骨骼工作台面板选单", style: drawerStyle },
    h("div", { className: "wb-drawer-head" },
      h("span", null, "核心面板"),
      h("div", { style: { display: "flex", gap: 4 } },
        dockedPanelIds(state).length > 0 ? h("button", {
          type: "button", className: "wb-link", "data-dsh-drawer-action": "dock-collapse",
          title: state.dockCollapsed ? "展开右侧停靠坞" : "贴边收起停靠坞",
          onClick: function () { toggleDockCollapse(); },
        }, state.dockCollapsed ? "展开停靠" : "贴边") : null,
        h("button", {
          type: "button", className: "wb-link", "data-dsh-drawer-action": "collapse-all",
          title: "收起全部浮窗", onClick: closeAllPanels,
        }, "全收起"))),
    h("div", { className: "wb-tiles" }, core.map(function (spec) { return drawerTile(state, spec); })),
    ext.length ? h("div", { className: "wb-drawer-head", style: { marginTop: 2 } },
      h("span", null, "更多扩展功能"),
      h("span", { style: { fontSize: 10, color: C.purple } }, "按需启用")) : null,
    ext.length ? h("div", { className: "wb-tiles" }, ext.map(function (spec) { return drawerTile(state, spec); })) : null,
    h("div", { style: { fontSize: 10.5, color: C.muted, textAlign: "center", padding: "2px 4px" } }, "不会用？直接在对话框里问 AI 就行"),
    h("div", { className: "wb-drawer-foot" },
      h("button", {
        type: "button", className: "wb-link wb-link-primary", "data-dsh-drawer-action": "settings",
        title: "逐项开关功能、绑定当前文件夹、分配不同助手模型",
        onClick: function () {
          if (typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable() && typeof WB_NATIVE_SIDEBAR === "object" && WB_NATIVE_SIDEBAR && typeof WB_NATIVE_SIDEBAR.open === "function") {
            WB_NATIVE_SIDEBAR.open(SETTINGS_PANEL.id);
            loadParts();
            store.set({ drawerOpen: false });
            return;
          }
          if (store.get().panels[SETTINGS_PANEL.id]) closePanel(SETTINGS_PANEL.id);
          else { openPanel(SETTINGS_PANEL.id, { pinned: true }); loadParts(); }
          store.set({ drawerOpen: false });
        },
      }, typeof wbIcon === "function" ? wbIcon("settings", 13) : null, "设置与零件"),
      h("div", { style: { display: "flex", gap: 2 } },
        h("button", { type: "button", className: "wb-link", "data-dsh-drawer-action": "save", title: "记住每块浮窗的位置与大小", onClick: saveLayout }, "存布局"),
        h("button", { type: "button", className: "wb-link", "data-dsh-drawer-action": "restore", title: "一键还原上次保存的布局", onClick: restoreLayout }, "还原"))));
}

function reloadSecondsLeft(rs) {
  var until = typeof rs.countingUntil === "string" ? Date.parse(rs.countingUntil) : NaN;
  if (isNaN(until)) return Math.max(1, Math.round(Number(rs.countdownSec) || 0));
  return Math.max(1, Math.ceil((until - Date.now()) / 1000));
}
function reloadStripButton(action, label, onClick, title) {
  return h("button", {
    type: "button", className: "wb-reload-btn", "data-dsh-reload-action": action, title: title,
    onClick: onClick,
  }, label);
}
/** Quiet side-strip beside the capsule; never a full-screen mask, never steals focus. */
function reloadStrip(state) {
  var rs = state.reloadStatus;
  if (!rs || typeof rs !== "object") return null;
  var phase = String(rs.phase || "");
  if (phase !== "armed" && phase !== "counting" && phase !== "restarting") return null;
  var counting = phase === "counting";
  var text = counting
    ? "静默重启 " + reloadSecondsLeft(rs) + "s"
    : phase === "restarting" ? "正在静默重启…" : "外壳待更新 · 空闲后静默自启";
  var actions = phase === "restarting"
    ? []
    : [
        reloadStripButton("now", "立即", restartNow, "跳过倒计时，等当前助手空闲后立即静默重启"),
        reloadStripButton("cancel", "取消", cancelSilentRestart, "取消本次静默重启"),
      ];
  return h("span", {
    className: "wb-reload-strip", "data-dsh-reload-strip": "true", "data-phase": phase,
    title: counting ? "当前全部空闲，即将自动重启；你一动鼠标键盘就会顺延" : "组件有更新，会等所有助手空闲且你停手几秒后自动静默重启",
    style: { pointerEvents: "auto" },
  }, h("span", { className: "wb-reload-text" }, text), actions);
}

function capsulePresence(state) {
  var presence = cursorPresence(state);
  // Only cursors hidden because their panel is closed count as "N 在场".
  // A cursor already rendered on screen must never be double-reported here.
  if (!(presence.hidden > 0)) return null;
  var dots = presence.colors.map(function (color, i) {
    return h("i", { key: "dot-" + i, className: "wb-presence-dot", style: { background: color } });
  });
  return h("span", {
    className: "wb-presence", "data-dsh-presence": "true",
    title: "有 " + presence.hidden + " 个代理在工作台里，目标面板未打开，光标暂不浮空",
  }, dots, h("span", null, presence.hidden + " 在场"));
}
function capsule(state) {
  var count = Object.keys(state.panels).length;
  return h("button", {
    type: "button", className: "wb-capsule", "data-dsh-workbench-capsule": "true",
    "data-open": state.drawerOpen ? "true" : "false",
    "data-drag": state.capsuleDragging ? "true" : "false",
    title: state.drawerOpen ? "收起外骨骼工作台选单 · 按住可随意拖动位置" : "打开外骨骼工作台选单 · 按住可随意拖动位置",
    "aria-expanded": state.drawerOpen ? "true" : "false",
    onPointerDown: beginCapsuleDrag,
    onClick: function () {
      if (Date.now() - capsuleDragMovedAt < 250) return;
      var next = !store.get().drawerOpen;
      store.set({ drawerOpen: next });
      if (next) { connectEvents(); loadState(); loadParts(); }
    },
    style: { pointerEvents: "auto", opacity: state.drawerOpen ? 1 : 0.82 },
  }, typeof wbIcon === "function" ? wbIcon("exo", 14) : null, "外骨骼", count ? h("span", { className: "wb-count" }, String(count)) : null, capsulePresence(state));
}
