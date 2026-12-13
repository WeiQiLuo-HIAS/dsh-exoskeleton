/* Non-occluding right-side host push + visible pending human-approval safety cards (pure ES5). */
var pushedHostMain = null;

function resetHostMainPush() {
  if (pushedHostMain && pushedHostMain.style) {
    pushedHostMain.style.paddingRight = "";
  }
  pushedHostMain = null;
}

function applyHostMainPush(state) {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") return;
  var rb = null;
  var hostMain = null;
  try { rb = document.querySelector("[data-rightbar-col]"); } catch (e) { rb = null; }
  hostMain = rb && rb.previousElementSibling ? rb.previousElementSibling : null;
  if (!hostMain) {
    try { hostMain = document.querySelector(".dsh-main"); } catch (e2) { hostMain = null; }
  }
  if (!hostMain || !hostMain.style) {
    resetHostMainPush();
    return;
  }
  if (pushedHostMain && pushedHostMain !== hostMain) resetHostMainPush();
  var vp = viewport();
  var reserve = 0;
  var hasVisibleDock = state && !state.dockCollapsed && typeof visibleDockMap === "function" && Object.keys(visibleDockMap(state)).length > 0;
  if (hasVisibleDock && vp.w >= 768) {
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
