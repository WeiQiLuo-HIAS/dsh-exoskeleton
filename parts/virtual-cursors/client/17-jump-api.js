/* "Back to coordinator" jump & DSH 0.3.0+ SnapshotStore/uiWorkspace active-session reader. */
function readSessionIdFromHost(s, uiWs) {
  if (s && typeof s === "object") {
    var direct = s.activeSessionId || s.currentSessionId || s.sessionId;
    if (typeof direct === "string" && direct.trim()) return direct.trim();
    try {
      var snap = s.list && typeof s.list.getSnapshot === "function" ? s.list.getSnapshot() : null;
      if (snap && typeof snap === "object") {
        var snapSid = snap.activeSessionId || snap.currentSessionId || snap.sessionId;
        if (typeof snapSid === "string" && snapSid.trim()) return snapSid.trim();
        var byId = snap.byId && typeof snap.byId === "object" ? snap.byId : null;
        if (byId) {
          var keys = Object.keys(byId);
          for (var i = 0; i < keys.length; i += 1) {
            var row = byId[keys[i]];
            if (row && row.retainedBy && Number(row.retainedBy.mainView) > 0) return String(row.id || keys[i]).trim();
          }
        }
      }
    } catch (e) {}
  }
  if (uiWs && typeof uiWs === "object") {
    try {
      var nav = uiWs.navigation && typeof uiWs.navigation.getSnapshot === "function" ? uiWs.navigation.getSnapshot() : uiWs.navigation;
      var wsSid = uiWs.activeSessionId || uiWs.currentSessionId || (nav && (nav.sessionId || nav.activeSessionId));
      if (typeof wsSid === "string" && wsSid.trim()) return wsSid.trim();
    } catch (e2) {}
  }
  return "";
}
function toggleAutoJumpCoordinator(force) {
  var next = typeof force === "boolean" ? force : !store.get().autoJumpCoordinator;
  saveAutoJump(next);
  store.set({ autoJumpCoordinator: next });
  flash(next ? "已开启：发反馈后自动跳回主控" : "已关闭：可安心批量审阅，稍后手动「↗ 回到主控」");
  return next;
}

/** Dismiss what covers the chat surface, but never touch 📌 pinned windows the human placed. */
function clearTransientSurfaces() {
  if (store.get().miniTicket) closeMiniTicket();
  if (store.get().drawerOpen) store.set({ drawerOpen: false });
  var panels = store.get().panels || {};
  var kept = {};
  var dropped = 0;
  Object.keys(panels).forEach(function (id) {
    if (panels[id] && panels[id].pinned) kept[id] = panels[id];
    else dropped += 1;
  });
  if (dropped > 0) store.set({ panels: kept });
  api.postSurface({ action: "dismiss", force: false }).catch(function () {});
}

/** Focus the native conversation input so the human can type immediately. */
function focusCoordinatorInput() {
  if (typeof document === "undefined" || typeof document.querySelector !== "function") return false;
  var selectors = ["[data-composer-input]", "textarea[data-dsh-conversation-input]", "[data-dsh-conversation-input]", "textarea", "[contenteditable=true]"];
  for (var i = 0; i < selectors.length; i += 1) {
    var el = null;
    try { el = document.querySelector(selectors[i]); } catch (e) { el = null; }
    if (el && typeof el.focus === "function") { try { el.focus(); } catch (e) {} return true; }
  }
  return false;
}

var switchSessionRetryTimer = null;
function clearSwitchSessionRetry() {
  if (switchSessionRetryTimer !== null) {
    try { clearTimeout(switchSessionRetryTimer); } catch (e) {}
    switchSessionRetryTimer = null;
  }
}

function trySwitchHostSessionNow(sessionId) {
  if (!hostCtx || typeof hostCtx.get !== "function" || !sessionId) return false;
  var uiWs = null;
  var sessionsSvc = null;
  try { uiWs = hostCtx.get("uiWorkspace"); } catch (e) {}
  try { sessionsSvc = hostCtx.get("sessions"); } catch (e) {}
  if (uiWs && typeof uiWs.openSession === "function") {
    try {
      if (uiWs.openSession(sessionId) !== false) return true;
    } catch (e) {}
  }
  var candidates = [uiWs, sessionsSvc];
  var setters = ["setActiveSession", "selectSession", "openSession", "open"];
  for (var i = 0; i < candidates.length; i += 1) {
    var target = candidates[i];
    if (!target) continue;
    for (var j = 0; j < setters.length; j += 1) {
      var fn = target[setters[j]];
      if (typeof fn === "function") {
        try {
          if (fn.call(target, sessionId) !== false) return true;
        } catch (e) {}
      }
    }
  }
  return false;
}

/** Try the host surfaces that can activate a built-in session, refreshing & retrying with backoff if unknown yet. */
function switchHostSession(sessionId) {
  clearSwitchSessionRetry();
  if (!hostCtx || typeof hostCtx.get !== "function" || !sessionId) return false;
  if (trySwitchHostSessionNow(sessionId)) {
    focusCoordinatorInput();
    return true;
  }
  var sessionsSvc = null;
  try { sessionsSvc = hostCtx.get("sessions"); } catch (e) {}
  if (sessionsSvc && typeof sessionsSvc.refresh === "function") {
    try { sessionsSvc.refresh(); } catch (e) {}
  }
  var ticks = [80, 220, 500, 1000];
  var attempt = function (idx) {
    if (idx >= ticks.length || typeof setTimeout !== "function") return;
    switchSessionRetryTimer = setTimeout(function () {
      switchSessionRetryTimer = null;
      if (trySwitchHostSessionNow(sessionId)) {
        focusCoordinatorInput();
        return;
      }
      var s = null;
      try { s = hostCtx && typeof hostCtx.get === "function" ? hostCtx.get("sessions") : null; } catch (e) {}
      if (s && typeof s.refresh === "function") { try { s.refresh(); } catch (e) {} }
      attempt(idx + 1);
    }, ticks[idx]);
  };
  attempt(0);
  return false;
}

function jumpToCoordinator(opts) {
  var options = opts || {};
  var notify = function (msg) {
    store.set({ notice: msg });
    flash(msg);
  };
  clearTransientSurfaces();
  if (typeof fetch !== "function") { notify("当前环境无法联系工作台后端"); return; }
  postJson(withContextQuery(URLS.jumpCoordinator), { action: "jump" }).then(function (res) {
    var mode = res && res.mode;
    var sid = res && res.coordinatorSessionId;
    if (mode === "unbound" || !sid) {
      notify("还没有绑定主控会话：先在设置里「一键绑定当前工程为主控」");
      return;
    }
    if (mode === "internal") {
      var switched = switchHostSession(sid);
      focusCoordinatorInput();
      notify(switched ? "已切回主控会话，直接继续对话即可" : "已请求宿主切回主控会话 " + sid);
      return;
    }
    var title = res.clientTitle || "外部主控";
    var hint = res.activated === true
      ? "已切回外部主控窗口：" + title
      : "主控在外部客户端「" + title + "」，请点一下该窗口继续（当前环境未抢占前台）";
    notify(hint + (options.fromAuto ? "（反馈已发出，自动跳回）" : ""));
  }).catch(function (err) {
    notify("跳回主控失败：" + String((err && err.message) || err));
  });
}

/** Called by every "human feedback" success path; no-op unless the switch is on. */
function maybeAutoJumpCoordinator() {
  if (!store.get().autoJumpCoordinator) return;
  jumpToCoordinator({ fromAuto: true });
}

function handleCoordinatorReincarnated(payload) {
  var sid = payload && typeof payload.sessionId === "string" ? payload.sessionId.trim() : "";
  if (!sid) return;
  var ws = payload && typeof payload.workspaceDir === "string" ? payload.workspaceDir.trim() : "";
  var nextWs = ws || store.get().workspaceDir || "";
  loadStateSeq += 1;
  store.set({
    busyId: null,
    sessionId: sid,
    workspaceDir: nextWs,
    coordinatorSessionId: sid,
    coordinatorOnline: true,
    selectedTicketId: null,
    miniTicket: null,
    selectedPreviewId: null,
    openDraftPopoverId: null,
    openNoteSectionId: null,
    notice: "♻️ 已切入新主控会话：" + sid,
  });
  switchHostSession(sid);
  focusCoordinatorInput();
  flash("♻️ 主控已就位并接管台面");
  connectEvents();
  loadState();
  loadParts();
}

function reincarnateCoordinator() {
  var ctx = activeContext();
  var payload = { spawn: true, reincarnate: true, force: true, wake: true, reason: "ui-reincarnate" };
  if (ctx.workspaceDir) payload.workspaceDir = ctx.workspaceDir;
  store.set({ busyId: "__reincarnate__", notice: "" });
  postJson(withContextQuery(URLS.bind), payload).then(function (res) {
    if (res && res.sessionId) {
      handleCoordinatorReincarnated(res);
    } else {
      store.set({ busyId: null, notice: "主控转生返回异常" });
    }
  }).catch(function (err) {
    store.set({ busyId: null, notice: "主控转生失败：" + String((err && err.message) || err) });
  });
}
