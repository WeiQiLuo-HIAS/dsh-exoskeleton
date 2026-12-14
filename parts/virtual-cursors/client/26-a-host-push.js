/* Non-occluding right-side host push + visible pending human-approval safety cards (pure ES5). */
var pushedHostMain = null;

function resetHostMainPush() {
  if (pushedHostMain && pushedHostMain.style) {
    pushedHostMain.style.paddingRight = "";
  }
  pushedHostMain = null;
}

function resolveHostMainEl(rb) {
  if (rb && rb.previousElementSibling) return rb.previousElementSibling;
  var fallbacks = ["[data-global-panel]", ".dsh-main", "main"];
  for (var i = 0; i < fallbacks.length; i += 1) {
    try {
      var found = document.querySelector(fallbacks[i]);
      if (found && found !== rb) return found;
    } catch (e) {}
  }
  return null;
}

function applyHostMainPush(state) {
  if (typeof isNativeSidebarMounted === "function" && isNativeSidebarMounted()) {
    resetHostMainPush();
    return;
  }
  if (typeof document === "undefined" || typeof document.querySelector !== "function") return;
  var rb = null;
  var hostMain = null;
  try { rb = document.querySelector("[data-rightbar-col]"); } catch (e) { rb = null; }
  hostMain = resolveHostMainEl(rb);
  if (!hostMain || !hostMain.style) {
    resetHostMainPush();
    return;
  }
  if (pushedHostMain && pushedHostMain !== hostMain) resetHostMainPush();
  var vp = viewport();
  var reserve = 0;
  var rightbarFullscreen = false;
  try {
    var frame = rb && rb.parentElement ? rb.parentElement : null;
    rightbarFullscreen = Boolean(frame && typeof frame.hasAttribute === "function" && frame.hasAttribute("data-rightbar-fullscreen"));
  } catch (e2) { rightbarFullscreen = false; }
  var hasVisibleDock = state && !state.dockCollapsed && typeof visibleDockMap === "function" && Object.keys(visibleDockMap(state)).length > 0;
  if (hasVisibleDock && !rightbarFullscreen && vp.w >= 768) {
    var dockR = dockRect(0, 1, state.dockWidth);
    reserve = Math.max(0, vp.w - dockR.x + 10);
    if (rb && typeof rb.getBoundingClientRect === "function") {
      var rbRect = rb.getBoundingClientRect();
      var rbW = rbRect && typeof rbRect.width === "number" ? Math.round(rbRect.width) : 0;
      if (rbW > 0) reserve = Math.max(0, reserve - rbW);
    }
    var mainRect = typeof hostMain.getBoundingClientRect === "function" ? hostMain.getBoundingClientRect() : null;
    var totalW = mainRect && typeof mainRect.width === "number" && mainRect.width > 0 ? mainRect.width : vp.w;
    reserve = Math.min(reserve, Math.max(0, Math.round(totalW - 380)));
  }
  hostMain.style.boxSizing = "border-box";
  hostMain.style.paddingRight = reserve > 0 ? (reserve + "px") : "";
  pushedHostMain = reserve > 0 ? hostMain : null;
}

function submitApprovalDecision(approvalId, decision) {
  var aid = String(approvalId || "").trim();
  if (!aid || typeof fetch !== "function") return Promise.resolve(null);
  store.set({ busyId: "apr:" + aid });
  return postJson(withContextQuery(URLS.remote + "/approve"), { approvalId: aid, decision: decision }).then(function (res) {
    var list = Array.isArray(store.get().pendingApprovals) ? store.get().pendingApprovals : [];
    var remaining = list.filter(function (item) { return item && String(item.approvalId || item.id || "") !== aid; });
    store.set({ busyId: null, pendingApprovals: remaining });
    flash(decision === "approved" ? "已允许本次安全操作继续执行" : "已拒绝并拦截该安全操作");
    if (typeof loadState === "function") loadState();
    return res;
  }).catch(function (err) {
    store.set({ busyId: null });
    flash("审批提交失败：" + String((err && err.message) || err));
    return null;
  });
}

function renderApprovalButtons(item, compact) {
  var aid = String((item && (item.approvalId || item.id)) || "").trim();
  if (!aid) return null;
  var busy = store.get().busyId === ("apr:" + aid);
  var pad = compact ? { padding: "2px 8px", fontSize: 10.5 } : undefined;
  return h("div", { className: "wb-row", style: { gap: 5 } },
    h("button", {
      type: "button", className: "wb-btn", "data-approval-allow": aid,
      disabled: busy ? true : undefined,
      style: Object.assign({ borderColor: "rgba(22,163,74,0.5)", color: C.ok }, pad || {}),
      onClick: function () { submitApprovalDecision(aid, "approved"); },
    }, "✅ 允许本次执行"),
    h("button", {
      type: "button", className: "wb-btn", "data-approval-deny": aid,
      disabled: busy ? true : undefined,
      style: Object.assign({ borderColor: "rgba(220,38,38,0.45)", color: C.danger }, pad || {}),
      onClick: function () { submitApprovalDecision(aid, "rejected"); },
    }, "❌ 拒绝并拦截"));
}

function renderPendingApprovalsBanner(state) {
  var list = state && Array.isArray(state.pendingApprovals) ? state.pendingApprovals : [];
  if (!list.length) return null;
  return h("div", {
    className: "wb-question-bar", "data-pending-approvals-banner": "true",
    style: { borderColor: "rgba(217,119,6,0.48)", background: "rgba(245,158,11,0.1)" },
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
    h("strong", { style: { fontSize: 11.5, color: C.warn } }, "⏳ 等待你确认安全操作 (" + list.length + ")")),
  list.map(function (item, idx) {
    var aid = String((item && (item.approvalId || item.id)) || idx);
    var role = item.roleName || item.roleId || item.role || "执行代理";
    var ticket = item.ticketId || item.ticket || "";
    var detail = item.reason || item.summary || item.command || item.toolName || "需要人类授权执行高权限操作";
    return h("div", {
      key: aid,
      style: { display: "grid", gap: 4, padding: "6px 8px", borderRadius: 7, background: "rgba(255,255,255,0.65)", border: "1px solid rgba(217,119,6,0.28)" },
      "data-approval-item": aid,
    },
    h("div", { className: "wb-row", style: { justifyContent: "space-between" } },
      h("span", { style: { fontSize: 11, fontWeight: 600, color: C.text } }, role + (ticket ? (" · " + ticket) : "")),
      item.toolName ? h("span", { className: "wb-muted", style: { fontSize: 10 } }, item.toolName) : null),
    h("p", { className: "wb-muted", style: { color: C.text, margin: 0 } }, detail),
    renderApprovalButtons(item, false));
  }));
}

function renderPendingApprovalsStrip(state) {
  var list = state && Array.isArray(state.pendingApprovals) ? state.pendingApprovals : [];
  if (!list.length) return null;
  var dockOpen = state && !state.dockCollapsed && typeof visibleDockMap === "function" && Object.keys(visibleDockMap(state)).length > 0;
  if (dockOpen) return null;
  var first = list[0] || {};
  var role = first.roleName || first.roleId || first.role || "代理";
  var ticket = first.ticketId || first.ticket || "";
  var detail = first.reason || first.summary || first.toolName || "安全操作待确认";
  return h("div", {
    "data-pending-approvals-strip": "true",
    style: {
      position: "fixed", right: "18px", bottom: "60px", maxWidth: "min(420px, 92vw)",
      padding: "8px 11px", borderRadius: "11px", pointerEvents: "auto", zIndex: 947,
      background: "rgba(255,251,235,0.97)", border: "1px solid rgba(217,119,6,0.5)",
      boxShadow: "0 10px 28px rgba(15,23,42,0.18)", display: "grid", gap: 5, color: "#1f2329",
    },
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between", fontSize: 11.5 } },
    h("strong", { style: { color: C.warn } }, "⏳ 等待你确认安全操作" + (list.length > 1 ? (" (" + list.length + ")") : "")),
    h("span", { style: { fontSize: 10.5, color: "#646a73" } }, role + (ticket ? (" · " + ticket) : ""))),
  h("div", { style: { fontSize: 11, color: "#1f2329", lineHeight: 1.45 } }, detail),
  renderApprovalButtons(first, true));
}

function getPendingPairRequests(state) {
  var mc = state && state.mobileCompanion && typeof state.mobileCompanion === "object" ? state.mobileCompanion : null;
  var rc = state && state.remoteCommander && typeof state.remoteCommander === "object" ? state.remoteCommander : null;
  var list = (mc && Array.isArray(mc.pendingPairRequests))
    ? mc.pendingPairRequests
    : (rc && Array.isArray(rc.pendingPairRequests) ? rc.pendingPairRequests : []);
  return list.filter(function (x) { return x && typeof x === "object" && x.requestId; });
}

function submitMobilePairDecision(requestId, decision) {
  var rid = String(requestId || "").trim();
  if (!rid || typeof fetch !== "function") return Promise.resolve(null);
  store.set({ busyId: "pair:" + rid });
  return postJson(withContextQuery(URLS.remote + "/mobile/pair/decide"), { requestId: rid, decision: decision }).then(function (res) {
    var cur = store.get();
    var patch = { busyId: null };
    if (cur.mobileCompanion && Array.isArray(cur.mobileCompanion.pendingPairRequests)) {
      patch.mobileCompanion = Object.assign({}, cur.mobileCompanion, {
        pendingPairRequests: cur.mobileCompanion.pendingPairRequests.filter(function (item) {
          return item && String(item.requestId || "") !== rid;
        }),
      });
    }
    store.set(patch);
    flash(decision === "approved" ? "✅ 已允许该手机连接工作台" : "❌ 已拒绝该手机连接请求");
    if (typeof loadState === "function") loadState();
    return res;
  }).catch(function (err) {
    store.set({ busyId: null });
    flash("处理手机配对请求失败：" + String((err && err.message) || err));
    return null;
  });
}

function renderMobilePairButtons(item, compact) {
  var rid = String((item && item.requestId) || "").trim();
  if (!rid) return null;
  var busy = store.get().busyId === ("pair:" + rid);
  var pad = compact ? { padding: "2px 10px", fontSize: 10.5 } : undefined;
  return h("div", { className: "wb-row", style: { gap: 6 } },
    h("button", {
      type: "button", className: "wb-btn", "data-mobile-pair-allow": rid,
      disabled: busy ? true : undefined,
      style: Object.assign({ borderColor: "rgba(22,163,74,0.5)", color: C.ok }, pad || {}),
      onClick: function () { submitMobilePairDecision(rid, "approved"); },
    }, "✅ 允许"),
    h("button", {
      type: "button", className: "wb-btn", "data-mobile-pair-deny": rid,
      disabled: busy ? true : undefined,
      style: Object.assign({ borderColor: "rgba(220,38,38,0.45)", color: C.danger }, pad || {}),
      onClick: function () { submitMobilePairDecision(rid, "rejected"); },
    }, "❌ 拒绝"));
}

function renderPendingPairRequestsBanner(state) {
  var list = getPendingPairRequests(state);
  if (!list.length) return null;
  return h("div", {
    className: "wb-question-bar", "data-pending-pair-banner": "true",
    style: { borderColor: "rgba(51,112,255,0.45)", background: "rgba(51,112,255,0.08)", display: "grid", gap: 6 },
  },
  h("strong", { style: { fontSize: 12, color: C.link } }, "📱 收到手机连接确认请求 (" + list.length + ")"),
  list.map(function (item) {
    var rid = String(item.requestId || "");
    var name = String(item.deviceName || item.deviceId || "新手机");
    var code = String(item.verifyCode || "----");
    return h("div", {
      key: rid, "data-pair-request-item": rid,
      style: { display: "grid", gap: 5, padding: "7px 9px", borderRadius: 7, background: "rgba(255,255,255,0.72)", border: "1px solid rgba(51,112,255,0.28)" },
    },
    h("div", { style: { fontSize: 12, color: "#1f2329", lineHeight: 1.45 } },
      "📱 手机「" + name + "」请求连接（核对码 " + code + "），是否允许？"),
    renderMobilePairButtons(item, false));
  }));
}

function renderPendingPairRequestsStrip(state) {
  var list = getPendingPairRequests(state);
  if (!list.length) return null;
  var first = list[0];
  var name = String(first.deviceName || first.deviceId || "新手机");
  var code = String(first.verifyCode || "----");
  var hasApprovalStrip = state && Array.isArray(state.pendingApprovals) && state.pendingApprovals.length > 0 &&
    !(!state.dockCollapsed && typeof visibleDockMap === "function" && Object.keys(visibleDockMap(state)).length > 0);
  var bottomPx = hasApprovalStrip ? "172px" : "60px";
  return h("div", {
    "data-pending-pair-strip": "true",
    style: {
      position: "fixed", right: "18px", bottom: bottomPx, maxWidth: "min(420px, 92vw)",
      padding: "9px 12px", borderRadius: "11px", pointerEvents: "auto", zIndex: 948,
      background: "rgba(239,246,255,0.98)", border: "1px solid rgba(51,112,255,0.5)",
      boxShadow: "0 10px 28px rgba(15,23,42,0.18)", display: "grid", gap: 6, color: "#1f2329",
    },
  },
  h("div", { className: "wb-row", style: { justifyContent: "space-between", fontSize: 11.5 } },
    h("strong", { style: { color: C.link } }, "📱 手机连接确认" + (list.length > 1 ? (" (" + list.length + ")") : "")),
    h("span", { style: { fontSize: 11, fontWeight: 700, color: "#1e40af", letterSpacing: "1px" } }, "核对码 " + code)),
  h("div", { style: { fontSize: 11.5, color: "#1f2329", lineHeight: 1.45 } },
    "📱 手机「" + name + "」请求连接（核对码 " + code + "），是否允许？"),
  renderMobilePairButtons(first, true));
}
