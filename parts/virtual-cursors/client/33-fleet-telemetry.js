/* Fleet Star-Map live tool telemetry dial, idle-unsubmitted warning, and single-slot recycle wrench (ES5). */
var RECYCLE_URL = API + "/sessions/recycle";
var TOOL_HUMAN_LABELS = {
  present: "呈递页面", wb_python: "运行分析", wb_review: "黑盒验收", wb_plan: "规划蓝图",
  wb_ticket: "管理工单", wb_submit: "提交验收", wb_sync: "角色同步", wb_role: "配置角色",
  wb_bridge: "外部触手", wb_remote: "手机遥控", wb_mobile: "移动副屏", wb_surface: "呈递面板",
  run_command: "运行命令", read_file: "读取文件", write_file: "写入文件", edit_file: "编辑文件",
};
function humanizeToolName(name) {
  var raw = String(name || "").trim();
  return raw ? (TOOL_HUMAN_LABELS[raw] || raw) : "";
}

function cloneActivityEntry(ev) {
  return {
    sessionId: String(ev.sessionId || ""),
    roleId: ev.roleId ? String(ev.roleId) : "",
    ticketId: ev.ticketId ? String(ev.ticketId) : "",
    activeTool: ev.activeTool && typeof ev.activeTool === "object" ? Object.assign({}, ev.activeTool) : null,
    lastTool: ev.lastTool && typeof ev.lastTool === "object" ? Object.assign({}, ev.lastTool) : null,
    turnState: ev.turnState ? String(ev.turnState) : "idle",
    updatedAt: ev.updatedAt ? String(ev.updatedAt) : new Date().toISOString(),
  };
}

function applySessionActivityEvent(s, ev) {
  var prev = (s && s.sessionActivity && typeof s.sessionActivity === "object") ? s.sessionActivity : {};
  var next = Object.assign({}, prev);
  if (!ev || typeof ev !== "object") return next;
  if (ev.sessionActivity && typeof ev.sessionActivity === "object") {
    Object.keys(ev.sessionActivity).forEach(function (k) {
      var item = ev.sessionActivity[k];
      if (item && typeof item === "object") next[k] = cloneActivityEntry(Object.assign({ sessionId: k }, item));
    });
    return next;
  }
  if (ev.sessionId) next[String(ev.sessionId)] = cloneActivityEntry(ev);
  return next;
}

function scoreActivityEntry(entry) {
  if (!entry) return -1;
  if (entry.turnState === "awaiting_approval") return 4;
  if (entry.activeTool && entry.activeTool.name) return 3;
  if (entry.turnState === "idle_unsubmitted") return 2;
  if (entry.lastTool && entry.lastTool.name) return 1;
  return 0;
}

function resolveSessionActivity(state, roleKey, ticketId, sessionId) {
  var map = (state && state.sessionActivity && typeof state.sessionActivity === "object") ? state.sessionActivity : {};
  var sid = String(sessionId || "").trim();
  if (sid && map[sid]) return map[sid];
  var tid = String(ticketId || "").trim();
  var rk = String(roleKey || "").trim();
  var keys = Object.keys(map);
  var best = null;
  var bestScore = -1;
  var i, entry, sc;
  if (tid) {
    for (i = 0; i < keys.length; i += 1) {
      entry = map[keys[i]];
      if (!entry || String(entry.ticketId || "") !== tid) continue;
      sc = scoreActivityEntry(entry);
      if (sc > bestScore) { best = entry; bestScore = sc; }
    }
    if (best) return best;
  }
  if (rk) {
    var rkLow = rk.toLowerCase();
    for (i = 0; i < keys.length; i += 1) {
      entry = map[keys[i]];
      if (!entry) continue;
      if (tid && entry.ticketId && String(entry.ticketId) !== tid) continue;
      var er = String(entry.roleId || "").toLowerCase();
      var match = er === rkLow || (rkLow.indexOf("qa") === 0 && er.indexOf("qa") === 0);
      if (!match) continue;
      sc = scoreActivityEntry(entry);
      if (sc > bestScore) { best = entry; bestScore = sc; }
    }
  }
  return best;
}

function formatElapsedShort(isoAt) {
  var ms = typeof isoAt === "string" ? Date.parse(isoAt) : NaN;
  if (isNaN(ms)) return "0s";
  var sec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (sec < 60) return sec + "s";
  var min = Math.floor(sec / 60);
  var rem = sec % 60;
  if (min < 60) return min + "m" + (rem < 10 ? "0" : "") + rem + "s";
  return Math.floor(min / 60) + "h" + (min % 60) + "m";
}

function fleetNodeTelemetrySub(state, roleKey, ticketId, fallbackSub) {
  var act = resolveSessionActivity(state, roleKey, ticketId, "");
  if (act && act.turnState === "awaiting_approval") {
    return "⏳ 等待人工确认";
  }
  if (act && act.activeTool && act.activeTool.name) {
    return "🛠️ " + humanizeToolName(act.activeTool.name) + " · " + formatElapsedShort(act.activeTool.startedAt);
  }
  if (act && act.turnState === "idle_unsubmitted") {
    return "⏸️ 已停轮次·未交单";
  }
  if (act && act.lastTool && act.lastTool.name) {
    return (act.lastTool.ok === false ? "⚠️ 失败 " : "✓ ") + humanizeToolName(act.lastTool.name) + " · " + fallbackSub;
  }
  return fallbackSub;
}

function fleetNodeTelemetryTone(state, roleKey, ticketId) {
  var act = resolveSessionActivity(state, roleKey, ticketId, "");
  if (!act) return "";
  if (act.turnState === "awaiting_approval") return "warn";
  if (act.activeTool && act.activeTool.name) return "active";
  if (act.turnState === "idle_unsubmitted") return "warn";
  return "";
}

function renderTelemetryPill(state, roleKey, ticketId, sessionId) {
  var act = resolveSessionActivity(state, roleKey, ticketId, sessionId);
  if (!act) return null;
  if (act.turnState === "awaiting_approval") {
    return h("div", {
      className: "wb-row", "data-telemetry-pill": "awaiting_approval",
      style: { padding: "4px 10px", fontSize: 11, fontWeight: 600, background: "rgba(217,119,6,.14)", color: C.warn, borderBottom: "1px solid rgba(217,119,6,.32)" },
    }, "⏳ 等待人工确认（请在安全确认条允许或拒绝后再继续）");
  }
  if (act.activeTool && act.activeTool.name) {
    var activeLbl = humanizeToolName(act.activeTool.name);
    var activeRawSum = String(act.activeTool.summary || "").trim();
    var sum = activeRawSum && activeRawSum !== act.activeTool.name && activeRawSum !== activeLbl ? (" · " + activeRawSum) : "";
    return h("div", {
      className: "wb-row", "data-telemetry-pill": "active",
      style: { padding: "4px 10px", fontSize: 11, background: "rgba(51,112,255,.08)", color: C.link, borderBottom: "1px solid " + C.border },
    }, "🛠️ " + activeLbl + " · " + formatElapsedShort(act.activeTool.startedAt) + sum);
  }
  if (act.turnState === "idle_unsubmitted") {
    return h("div", {
      className: "wb-row", "data-telemetry-pill": "idle_unsubmitted",
      style: { padding: "4px 10px", fontSize: 11, fontWeight: 600, background: "rgba(217,119,6,.12)", color: C.warn, borderBottom: "1px solid rgba(217,119,6,.28)" },
    }, "⏸️ 已停轮次·未交单（可点右上角「🔄 重拉工位」保留代码换新会话续接）");
  }
  if (act.lastTool && act.lastTool.name) {
    var rawName = String(act.lastTool.name || "").trim();
    var tLbl = humanizeToolName(rawName);
    var rawSum = String(act.lastTool.summary || "").trim();
    var dupSum = !rawSum || rawSum === rawName || rawSum === tLbl || rawSum === ("完成 " + rawName) || rawSum === ("完成 " + tLbl);
    var lastSum = dupSum ? "" : (" · " + rawSum);
    var fail = act.lastTool.ok === false;
    return h("div", {
      className: "wb-row", "data-telemetry-pill": "last",
      style: { padding: "4px 10px", fontSize: 11, background: fail ? "rgba(220,38,38,.08)" : C.bgSoft, color: fail ? C.danger : C.muted, borderBottom: "1px solid " + C.border },
    }, (fail ? "⚠️ 失败 " : "✓ ") + tLbl + lastSum);
  }
  return null;
}

function isCoordinatorTarget(opts) {
  var rk = String((opts && opts.roleKey) || "").trim().toLowerCase();
  var tg = String((opts && opts.target) || "").trim().toLowerCase();
  return rk === "coordinator" || tg === "@coordinator";
}

function triggerSlotRecycle(opts) {
  opts = opts || {};
  if (isCoordinatorTarget(opts)) return Promise.resolve(null);
  var tid = String(opts.ticketId || "").trim();
  var rk = String(opts.roleKey || "").trim();
  var sid = String(opts.sessionId || "").trim();
  if (!tid && !rk && !sid) {
    flash("缺少工单或角色标识，无法重拉工位");
    return Promise.resolve(null);
  }
  if (typeof fetch !== "function") return Promise.resolve(null);
  var key = tid || sid || rk;
  store.set({ busyId: "recycle:" + key });
  var payload = { reason: "人类从工作台面板触发保留现场单槽位重拉" };
  if (tid) payload.ticketId = tid;
  if (rk) payload.roleId = rk;
  if (sid) payload.sessionId = sid;
  return postJson(withContextQuery(RECYCLE_URL), payload).then(function (res) {
    store.set({ busyId: null });
    var newSid = (res && res.newSessionId) || "";
    flash("已保留现场重拉会话 → " + (newSid || "新会话已就绪"));
    if (typeof loadState === "function") loadState();
    if (tid && typeof fetchTicketDetail === "function") fetchTicketDetail(tid);
    if (typeof fetchRoleDialogue === "function" && (opts.target || tid)) {
      fetchRoleDialogue(opts.target || ("@" + tid), tid);
    }
    return res;
  }).catch(function (err) {
    store.set({ busyId: null });
    flash("重拉工位失败：" + String((err && err.message) || err));
    return null;
  });
}

function renderRecycleButton(opts) {
  opts = opts || {};
  if (isCoordinatorTarget(opts)) return null;
  var tid = String(opts.ticketId || "").trim();
  var rk = String(opts.roleKey || "").trim();
  var sid = String(opts.sessionId || "").trim();
  if (!tid && !rk && !sid) return null;
  var key = tid || sid || rk;
  var busy = store.get().busyId === ("recycle:" + key);
  return h("button", {
    type: "button", className: "wb-btn", "data-slot-recycle": "true",
    "data-recycle-target": tid || rk || sid, "data-tone": "warn",
    disabled: busy ? true : undefined,
    title: "中止当前卡住会话，完整保留独立隔间半成品代码并换新会话续接",
    style: { padding: "2px 8px", fontSize: 10.5 },
    onClick: function (e) {
      if (e && typeof e.stopPropagation === "function") e.stopPropagation();
      triggerSlotRecycle(opts);
    },
  }, busy ? "重拉中…" : "🔄 重拉工位");
}

function renderStarMapRecycleBar(state) {
  var map = (state && state.sessionActivity && typeof state.sessionActivity === "object") ? state.sessionActivity : {};
  var slots = [];
  Object.keys(map).forEach(function (sid) {
    var act = map[sid];
    if (!act || isCoordinatorTarget({ roleKey: act.roleId })) return;
    var isAppr = act.turnState === "awaiting_approval";
    var isIdle = act.turnState === "idle_unsubmitted";
    var hasTool = !!(act.activeTool && act.activeTool.name);
    if (!hasTool && !isIdle && !isAppr) return;
    slots.push(act);
  });
  if (!slots.length) return null;
  return h("div", { className: "wb-row", "data-starmap-recycle-bar": "true", style: { marginTop: 6, gap: 6, flexWrap: "wrap" } },
    slots.slice(0, 4).map(function (act) {
      var isAppr = act.turnState === "awaiting_approval";
      var isIdle = act.turnState === "idle_unsubmitted";
      var hasTool = !!(act.activeTool && act.activeTool.name);
      var startedMs = hasTool && act.activeTool.startedAt ? Date.parse(act.activeTool.startedAt) : NaN;
      var isLong = hasTool && !isNaN(startedMs) && (Date.now() - startedMs > 120000);
      var warn = isIdle || isAppr || isLong;
      var statusText = isAppr
        ? "⏳ 等待人工确认"
        : (isIdle ? "⏸️ 已停轮次·未交单" : ("🛠️ " + humanizeToolName(act.activeTool.name) + (isLong ? (" · ⏱️ " + formatElapsedShort(act.activeTool.startedAt)) : "")));
      var lbl = (act.ticketId || act.roleId || act.sessionId) + " · " + statusText;
      return h("div", {
        key: act.sessionId, className: "wb-row",
        style: { padding: "2px 6px", borderRadius: 999, background: warn ? "rgba(217,119,6,.16)" : "rgba(56,189,248,.12)", border: "1px solid " + (warn ? "rgba(217,119,6,.45)" : "rgba(56,189,248,.3)"), gap: 6 },
      },
      h("span", { style: { fontSize: 10.5, color: warn ? "#fbbf24" : "#bae6fd" } }, lbl),
      renderRecycleButton({ ticketId: act.ticketId, roleKey: act.roleId, sessionId: act.sessionId }));
    }));
}
