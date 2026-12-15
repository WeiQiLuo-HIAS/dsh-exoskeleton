/* Responsive 1:1 SVG Star-Map renderer, Chinese live status, clipped node labels, and mini bar (ES5). */
function fleetCanvasStatus(state) {
  var aprs = state && Array.isArray(state.pendingApprovals) ? state.pendingApprovals : [];
  if (aprs.length > 0) return "⏳ 等待人工确认";
  var map = (state && state.sessionActivity && typeof state.sessionActivity === "object") ? state.sessionActivity : {};
  var keys = Object.keys(map), hasIdle = false;
  for (var i = 0; i < keys.length; i += 1) {
    var act = map[keys[i]];
    if (!act) continue;
    if (act.turnState === "awaiting_approval") return "⏳ 等待人工确认";
    if (act.turnState === "idle_unsubmitted") hasIdle = true;
  }
  if (hasIdle) return "⏸️ 存在停摆待续跑";
  return (state && state.fleetRehearsing) ? "✨ 协同演练中" : "🟢 实时协同在线";
}

function renderFleetSvg(model) {
  var titleSize = model.wide ? "12" : "10.5", subSize = model.wide ? "10" : "9";
  return h("svg", {
    viewBox: "0 0 " + model.cw + " " + model.ch, width: model.cw, height: model.ch,
    style: { width: "100%", height: model.ch + "px" }, className: "wb-fleet-svg", "data-dsh-fleet-svg": "true",
  },
  h("defs", null, model.nodes.map(function (n, idx) {
    var nx = Math.round(n.x - n.w / 2), ny = Math.round(n.y - n.h / 2), clickable = !!(n.ticketId || n.chatTarget);
    var titleW = Math.max(24, n.w - (clickable ? (model.wide ? 66 : 28) : 14));
    return [
      h("clipPath", { key: "ct-" + idx, id: "wb-fn-t-" + idx }, h("rect", { x: nx + 6, y: ny, width: titleW, height: n.h })),
      h("clipPath", { key: "cs-" + idx, id: "wb-fn-s-" + idx }, h("rect", { x: nx + 6, y: ny, width: Math.max(20, n.w - 14), height: n.h })),
    ];
  })),
  model.edges.map(function (e) {
    var geom = edgePathAndMid(e, model.wide), cls = e.rework ? "wb-fleet-edge-rework" : (e.active ? "wb-fleet-edge-active" : "wb-fleet-edge-idle");
    return h("g", { key: e.id },
      h("path", { d: geom.d, className: cls, style: e.active ? { stroke: e.color } : undefined }),
      e.active ? h("circle", { r: "3.2", fill: "#fff", style: { filter: "drop-shadow(0 0 4px " + e.color + ")" } },
        h("animateMotion", { dur: e.rework ? "1.1s" : "1.55s", repeatCount: "indefinite", path: geom.d })) : null,
      e.tag ? h("text", { x: geom.mx, y: geom.my - 6, textAnchor: "middle", fill: "#94a3b8", fontSize: "9.5" }, e.tag) : null);
  }),
  (model.syncArcs || []).map(function (arc) {
    return h("g", { key: arc.id, "data-fleet-sync-arc": arc.id },
      h("path", { d: arc.d, className: "wb-fleet-arc-pulse", style: { stroke: arc.color } }),
      h("circle", { r: "3.5", fill: "#fff", stroke: arc.color, strokeWidth: "1.4" },
        h("animateMotion", { dur: "1.2s", repeatCount: "indefinite", path: arc.d })),
      arc.label ? h("text", { x: arc.mx, y: arc.my - 4, textAnchor: "middle", fill: arc.color, className: "wb-fleet-arc-lbl" }, arc.label) : null);
  }),
  typeof renderFleetBeamPulses === "function" ? renderFleetBeamPulses(model) : null,
  model.nodes.map(function (n, idx) {
    var nx = Math.round(n.x - n.w / 2), ny = Math.round(n.y - n.h / 2), clickable = !!(n.ticketId || n.chatTarget);
    var strokeColor = n.tone === "warn" ? C.warn : (n.active ? n.color : "rgba(148,163,184,.35)");
    var dispLabel = trimLabel(n.label, model.wide ? (clickable ? 7 : 10) : (clickable ? 6 : 8));
    return h("g", {
      key: n.id, className: "wb-fleet-node", "data-fleet-node": n.id, "data-telemetry-tone": n.tone || "", "data-clickable": clickable ? "true" : "false",
      onClick: clickable ? function () { if (typeof openFleetNodeChat === "function") openFleetNodeChat(n); else if (n.ticketId) openMiniTicket(n.ticketId, "chat"); } : undefined,
    },
    clickable ? h("title", null, "点击打开「" + n.label + "」💬 双向对话") : null,
    (n.active || n.tone === "warn") ? h("rect", { x: nx - 3, y: ny - 3, width: n.w + 6, height: n.h + 6, rx: 11, fill: "none", stroke: n.tone === "warn" ? C.warn : n.color, strokeWidth: "1.4", className: "wb-fleet-node-aura" }) : null,
    h("rect", { x: nx, y: ny, width: n.w, height: n.h, rx: 9, className: "wb-fleet-node-box", fill: "#111c33", stroke: strokeColor, strokeWidth: (n.active || n.tone === "warn") ? "1.5" : "1" }),
    h("rect", { x: nx, y: ny + 6, width: 3, height: n.h - 12, rx: 1.5, fill: n.tone === "warn" ? C.warn : n.color }),
    h("g", { clipPath: "url(#wb-fn-t-" + idx + ")" },
      h("text", { x: nx + 11, y: ny + (model.wide ? 21 : 18), fill: "#f8fafc", fontSize: titleSize, fontWeight: "700" }, n.icon + " " + dispLabel)),
    clickable ? h("text", { x: nx + n.w - 7, y: ny + (model.wide ? 17 : 15), textAnchor: "end", fill: "#93c5fd", fontSize: "8.5", className: "wb-fleet-node-hint" }, model.wide ? "💬 点击对话" : "💬") : null,
    h("g", { clipPath: "url(#wb-fn-s-" + idx + ")" },
      h("text", { x: nx + 11, y: ny + (model.wide ? 38 : 33), fill: n.tone === "warn" ? "#fbbf24" : "#94a3b8", fontSize: subSize, fontFamily: "ui-monospace,Consolas,monospace" }, n.sub || "")));
  }));
}

function openActivityView() {
  if (typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable() &&
      typeof WB_NATIVE_SIDEBAR === "object" && WB_NATIVE_SIDEBAR && typeof WB_NATIVE_SIDEBAR.open === "function") {
    WB_NATIVE_SIDEBAR.open("activity-stream");
    return;
  }
  openPanel("activity-stream", { pinned: true });
}

function fleetMiniBar(state) {
  var cursors = activeCursors(state), tickets = collectTickets(state);
  var busy = cursors.length > 0 || tickets.some(function (t) { return columnOf(t) === "inProgress" || columnOf(t) === "inReview"; }) || !!state.fleetRehearsing;
  var dotBg = busy ? "var(--dsw-alias-state-success-primary,#22c55e)" : "var(--dsw-alias-state-idle-primary,#848587)";
  return h("div", { className: "wb-fleet-mini", "data-dsh-fleet-mini": "true" },
    h("div", { className: "wb-fleet-mini-left" },
      h("span", { className: busy ? "wb-fleet-live-dot" : "wb-cua-dot", style: { background: dotBg } }),
      h("span", null, cursors.length ? (cursors.length + " 个助手协同中") : (busy ? "协作流转中" : "编队待命"))),
    h("div", { className: "wb-fleet-mini-actions" },
      h("button", { type: "button", className: "wb-fleet-mini-btn", "data-fleet-demo": "true", onClick: runFleetDemo },
        typeof wbIcon === "function" ? wbIcon("play", 12) : null,
        state.fleetRehearsing ? "演练中" : "演练"),
      h("button", { type: "button", className: "wb-fleet-mini-btn", "data-fleet-open-graph": "true", onClick: openActivityView },
        typeof wbIcon === "function" ? wbIcon("graph", 12) : null,
        "关系图")));
}

function fleetStreamBody(state, panelRect) {
  var isGraph = state.fleetView !== "log", model = buildFleetModel(state, panelRect);
  return h("div", { className: "wb-fleet-wrap", "data-cursor-anchor": "events" },
    typeof renderPendingApprovalsBanner === "function" ? renderPendingApprovalsBanner(state) : null,
    h("div", { className: "wb-fleet-toolbar" },
      h("div", { className: "wb-tabs" },
        tabBtn("协作关系图", isGraph, function () { store.set({ fleetView: "graph" }); }),
        tabBtn("实时日志", !isGraph, function () { store.set({ fleetView: "log" }); })),
      h("div", { className: "wb-row", style: { gap: 6, alignItems: "center" } },
        typeof offpeakFleetBadge === "function" ? offpeakFleetBadge(state) : null,
        h("button", { type: "button", className: "wb-btn", "data-tone": "link", "data-fleet-demo": "true", onClick: runFleetDemo },
          typeof wbIcon === "function" ? wbIcon("play", 12) : null,
          state.fleetRehearsing ? "演练中" : "演练流转"))),
    isGraph ? h("div", { className: "wb-fleet-kpis" }, model.kpis.map(function (k) {
      return h("div", { key: k.lbl, className: "wb-fleet-kpi" },
        h("span", { className: "wb-fleet-kpi-val", style: { color: k.color } }, k.val),
        h("span", { className: "wb-fleet-kpi-lbl" }, k.lbl));
    })) : null,
    isGraph ? h("div", { className: "wb-fleet-canvas" },
      h("div", { className: "wb-fleet-canvas-head" },
        h("span", null, "多角色协作星图"),
        h("span", { className: "wb-fleet-live-pill" }, h("i", { className: "wb-fleet-live-dot" }), fleetCanvasStatus(state))),
      renderFleetSvg(model), typeof renderStarMapRecycleBar === "function" ? renderStarMapRecycleBar(state) : null) : null,
    isGraph ? h("div", { className: "wb-fleet-stages" }, model.stages.map(function (s) {
      return h("div", { key: s.label, className: "wb-fleet-stage", "data-active": s.active ? "true" : "false" }, h("i", { className: "wb-fleet-stage-dot" }), h("span", null, s.label));
    })) : null,
    state.events.length
      ? h("div", { className: "wb-signal-list" }, state.events.slice(0, 40).map(function (ev, i) {
        return h("div", { key: ev.id || i, className: "wb-event wb-signal-row" },
          h("span", { style: { flexShrink: 0, opacity: 0.7 } }, tsLabel(ev.at)),
          h("span", { className: "wb-signal-actor" }, ev.actor || "系统"),
          h("span", null, typeof humanizeEventText === "function" ? humanizeEventText(ev) : (ev.summary || ev.event)));
      }))
      : emptyState("activity", "暂无后台动态", "有任务派发、协作流转或点击上方「演练流转」后，过程会实时记录在这里。"));
}
