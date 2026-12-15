/* Composer input-dock handle (zero-pixel when idle, dismissible, never nags on seen/approved/historical previews) + lightweight welcome card (pure ES5). */
var WELCOME_DISMISSED_KEY = "dsh-workbench-v2.welcomeDismissed.v1";
var PREVIEW_DOCK_ACK_KEY = "dsh-workbench-v2.previewDockAck.v1";
var WELCOME_DEMO_PROMPT = "请帮我生成一个简洁的互动小网页示例并展示到右侧预览台，让我体验一下右侧预览和批注效果。";

function safeLocalStorage() {
  try {
    var w = typeof liveWindow === "function" ? liveWindow() : (typeof window !== "undefined" ? window : null);
    if (w && w.localStorage) return w.localStorage;
    if (typeof localStorage !== "undefined" && localStorage) return localStorage;
  } catch (e) {}
  return null;
}
function readAckedPreviewList() {
  var ls = safeLocalStorage();
  if (!ls || typeof ls.getItem !== "function") return [];
  try {
    var raw = ls.getItem(PREVIEW_DOCK_ACK_KEY);
    var parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) { return []; }
}
function isPreviewDockAcked(st, key) {
  if (!key) return false;
  if (st && st.ackedPreviewKeys && st.ackedPreviewKeys[key] === 1) return true;
  var list = readAckedPreviewList();
  for (var i = 0; i < list.length; i += 1) if (list[i] === key) return true;
  return false;
}
function acknowledgePreviewDock(key) {
  var k = String(key || "").trim();
  if (!k) return;
  var cur = store.get();
  var alreadyInStore = !!(cur && cur.ackedPreviewKeys && cur.ackedPreviewKeys[k] === 1);
  var ls = safeLocalStorage();
  if (ls && typeof ls.setItem === "function") {
    try {
      var list = readAckedPreviewList();
      if (list.indexOf(k) < 0) {
        list.push(k);
        if (list.length > 32) list = list.slice(list.length - 32);
        ls.setItem(PREVIEW_DOCK_ACK_KEY, JSON.stringify(list));
      }
    } catch (e) {}
  }
  if (!alreadyInStore) {
    var next = Object.assign({}, (cur && cur.ackedPreviewKeys) || {});
    next[k] = 1;
    store.set({ ackedPreviewKeys: next });
    if (typeof notifyLive === "function") notifyLive();
  }
}

function countPendingApprovals(st) {
  return st && Array.isArray(st.pendingApprovals) ? st.pendingApprovals.length : 0;
}
function countOpenQuestions(st) {
  if (!st || !Array.isArray(st.questions)) return 0;
  var n = 0;
  for (var i = 0; i < st.questions.length; i += 1) {
    var q = st.questions[i];
    if (!q || q.resolved === true || q.status === "resolved" || q.status === "closed") continue;
    n += 1;
  }
  return n;
}
function previewVersionsList(st) {
  if (!st) return [];
  if (st.previews && Array.isArray(st.previews.versions)) return st.previews.versions;
  if (Array.isArray(st.previews)) return st.previews;
  return [];
}
function latestPreviewRecord(st) {
  var list = previewVersionsList(st);
  var curId = st && st.previews && st.previews.currentVersionId ? st.previews.currentVersionId : null;
  if (curId) {
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].versionId === curId) return list[i];
    }
  }
  if (list.length > 0) return list[list.length - 1];
  if (st && st.preview && typeof st.preview === "object") return st.preview;
  return null;
}
function latestPreviewKey(st) {
  var hit = latestPreviewRecord(st);
  if (!hit) return "";
  return String(hit.versionId || hit.url || hit.filePath || hit.label || "").trim();
}
function isLatestPreviewApproved(st) {
  var hit = latestPreviewRecord(st);
  if (!hit || !st || !st.previews) return false;
  var appId = st.previews.approvedVersionId;
  return !!(appId && hit.versionId && String(appId) === String(hit.versionId));
}
function countPreviews(st) {
  var list = previewVersionsList(st);
  if (list.length > 0) return list.length;
  return st && st.preview && typeof st.preview === "object" ? 1 : 0;
}
function latestPreviewTitle(st) {
  var hit = latestPreviewRecord(st);
  var raw = String((hit && (hit.label || hit.title || hit.versionId)) || "最新成品").trim();
  return raw.length > 18 ? raw.slice(0, 17) + "…" : raw;
}
function countInProgressTickets(st) {
  if (!st) return 0;
  var cols = st.ticketsSnapshot && st.ticketsSnapshot.columns;
  if (cols && Array.isArray(cols.inProgress) && cols.inProgress.length > 0) return cols.inProgress.length;
  var list = Array.isArray(st.tickets) ? st.tickets : [];
  var n = 0;
  for (var i = 0; i < list.length; i += 1) {
    var t = list[i];
    if (!t) continue;
    if (typeof columnOf === "function") {
      if (columnOf(t) === "inProgress") n += 1;
    } else {
      var v = String(t.column || t.status || "").toLowerCase();
      if (v === "in-progress" || v === "inprogress" || v === "进行中" || v === "施工中") n += 1;
    }
  }
  return n;
}
function hasActionablePreview(st) {
  if (countPreviews(st) <= 0) return false;
  if (isLatestPreviewApproved(st)) return false;
  var key = latestPreviewKey(st);
  if (!key) return false;
  if (st && st.baselinePreviewIds && st.baselinePreviewIds[key] === 1) return false;
  if (isPreviewDockAcked(st, key)) return false;
  return true;
}
function hasAutoRevealSignal(st) {
  if (!st || typeof st !== "object") return false;
  return hasActionablePreview(st) || (countPendingApprovals(st) + countOpenQuestions(st)) > 0 || countInProgressTickets(st) > 0;
}
function pickAutoRevealPanel(st) {
  if (countPendingApprovals(st) + countOpenQuestions(st) > 0) return "task-board";
  if (hasActionablePreview(st)) return "prototype-preview";
  return "task-board";
}
function dismissInputDockSignal(sig) {
  if (!sig) return;
  if (sig.kind === "preview" && sig.dismissKey) {
    acknowledgePreviewDock(sig.dismissKey);
    return;
  }
  if (sig.sigKey) {
    var cur = store.get();
    var next = Object.assign({}, (cur && cur.dismissedDockSigs) || {});
    next[sig.sigKey] = 1;
    store.set({ dismissedDockSigs: next });
    if (typeof notifyLive === "function") notifyLive();
  }
}
function computeInputDockSignal(st, sessionId) {
  if (!st || typeof st !== "object") return null;
  var dismissed = st.dismissedDockSigs || {};
  var needConfirm = countPendingApprovals(st) + countOpenQuestions(st);
  if (needConfirm > 0) {
    var apSig = "approval:" + String(needConfirm);
    if (dismissed[apSig] !== 1) {
      return {
        kind: "approval", panelId: "task-board", icon: "bell", sigKey: apSig,
        label: "有 " + needConfirm + " 项待确认 · 点击在右侧查看", count: needConfirm,
      };
    }
  }
  var sidebarOpen = (typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable())
    ? (typeof isNativeSidebarOpen === "function" && isNativeSidebarOpen(sessionId || undefined))
    : !!(st.panels && st.panels["prototype-preview"] && !st.dockCollapsed);
  if (hasActionablePreview(st) && !sidebarOpen) {
    var pvKey = latestPreviewKey(st);
    return {
      kind: "preview", panelId: "prototype-preview", icon: "preview", dismissKey: pvKey, sigKey: "preview:" + pvKey,
      label: "预览已就绪（" + latestPreviewTitle(st) + "）· 点击在右侧验收", count: countPreviews(st),
    };
  }
  var running = countInProgressTickets(st);
  if (running > 0) {
    var runSig = "progress:" + String(running);
    if (dismissed[runSig] !== 1) {
      return {
        kind: "progress", panelId: "task-board", icon: "tasks", sigKey: runSig,
        label: running + " 项任务进行中 · 点击查看进展", count: running,
      };
    }
  }
  return null;
}

function InputDock(props) {
  var state = useStoreTick();
  var sid = props && props.sessionId ? String(props.sessionId) : "";
  var sig = computeInputDockSignal(state, sid);
  if (!sig) return null;
  var onToggle = function () {
    if (sig.kind === "preview" && sig.dismissKey) acknowledgePreviewDock(sig.dismissKey);
    if (typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable() &&
        typeof WB_NATIVE_SIDEBAR === "object" && WB_NATIVE_SIDEBAR && typeof WB_NATIVE_SIDEBAR.toggle === "function") {
      WB_NATIVE_SIDEBAR.toggle(sig.panelId, sid || undefined);
      return;
    }
    if (typeof togglePanel === "function") togglePanel(sig.panelId);
  };
  var onDismiss = function (e) {
    if (e && typeof e.stopPropagation === "function") e.stopPropagation();
    dismissInputDockSignal(sig);
  };
  return h("div", {
    className: "wb-input-dock", "data-dsh-input-dock": "true",
    "data-signal-kind": sig.kind, "data-target-panel": sig.panelId,
  },
  h("div", { className: "wb-input-dock-shell" },
    h("button", {
      type: "button", className: "wb-input-dock-bar", "data-dsh-input-dock-btn": "true",
      title: "点击展开右侧外骨骼工作台", onClick: onToggle,
    },
    h("span", { className: "wb-input-dock-main" },
      typeof wbIcon === "function" ? wbIcon(sig.icon || "preview", 14) : null,
      h("span", { className: "wb-input-dock-label" }, sig.label)),
    h("span", { className: "wb-input-dock-arrow", "aria-hidden": "true" }, "›")),
    h("button", {
      type: "button", className: "wb-input-dock-dismiss", "data-dsh-input-dock-dismiss": "true",
      title: "收起这条提示（有新内容时会再提醒）", "aria-label": "收起这条提示", onClick: onDismiss,
    }, typeof wbIcon === "function" ? wbIcon("close", 13) : "✕")));
}
function InputDockHost(props) { return currentComponent("InputDock", InputDock)(props); }

function isWelcomeDismissed(st) {
  if (st && st.welcomeDismissed === true) return true;
  var ls = safeLocalStorage();
  try { if (ls && typeof ls.getItem === "function" && ls.getItem(WELCOME_DISMISSED_KEY) === "1") return true; } catch (e) {}
  return false;
}
function dismissWelcomeCard() {
  var ls = safeLocalStorage();
  try { if (ls && typeof ls.setItem === "function") ls.setItem(WELCOME_DISMISSED_KEY, "1"); } catch (e) {}
  store.set({ welcomeDismissed: true });
}
function welcomeTryPreview() {
  dismissWelcomeCard();
  var fallbackCopy = function () {
    if (typeof bridgeCopyText === "function") bridgeCopyText(WELCOME_DEMO_PROMPT, "已复制示例请求，粘贴到左边对话框发给 AI 即可");
    else if (typeof flash === "function") flash("已复制示例请求，粘贴到左边对话框发给 AI 即可");
    if (typeof focusCoordinatorInput === "function") focusCoordinatorInput();
  };
  if (typeof postJson !== "function" || typeof withContextQuery !== "function" || !URLS || !URLS.dialogue) {
    fallbackCopy();
    return Promise.resolve({ ok: false, fallback: true });
  }
  return postJson(withContextQuery(URLS.dialogue), {
    target: "@coordinator", message: WELCOME_DEMO_PROMPT, actor: "human",
  }).then(function (res) {
    if (res && res.ok !== false) {
      if (typeof flash === "function") flash("已发给 AI 助手，稍后右侧预览台会自动展示示例。");
      if (res.sessionId && typeof switchHostSession === "function") switchHostSession(res.sessionId);
      else if (typeof focusCoordinatorInput === "function") focusCoordinatorInput();
      return res;
    }
    fallbackCopy();
    return res;
  }).catch(function () { fallbackCopy(); return null; });
}
function welcomeOpenPanel(panelId) {
  dismissWelcomeCard();
  if (typeof isNativeSidebarAvailable === "function" && isNativeSidebarAvailable() &&
      typeof WB_NATIVE_SIDEBAR === "object" && WB_NATIVE_SIDEBAR && typeof WB_NATIVE_SIDEBAR.open === "function") {
    WB_NATIVE_SIDEBAR.open(panelId);
    return;
  }
  if (typeof openPanel === "function") openPanel(panelId, { pinned: true });
}
function FirstRunWelcomeCard(st) {
  if (isWelcomeDismissed(st)) return null;
  var ico = function (name) { return typeof wbIcon === "function" ? wbIcon(name, 14) : null; };
  return h("div", { className: "wb-welcome-card", "data-dsh-welcome-card": "true" },
    h("div", { className: "wb-welcome-head" },
      h("span", null, "外骨骼工作台已就绪，可以直接试试下面三项"),
      h("button", { type: "button", className: "wb-welcome-close", "data-welcome-dismiss": "true", onClick: dismissWelcomeCard }, "收起")),
    h("div", { className: "wb-welcome-actions" },
      h("button", { type: "button", className: "wb-welcome-btn", "data-welcome-action": "try-preview", onClick: welcomeTryPreview }, ico("preview"), "试试右侧预览"),
      h("button", { type: "button", className: "wb-welcome-btn", "data-welcome-action": "open-vault", onClick: function () { welcomeOpenPanel("knowledge-vault"); } }, ico("vault"), "打开资料库"),
      h("button", { type: "button", className: "wb-welcome-btn", "data-welcome-action": "open-remote", onClick: function () { welcomeOpenPanel("remote-commander"); } }, ico("remote"), "连接手机")),
    h("div", { className: "wb-welcome-foot" }, "平时不用点右上角收起即可，有不会的直接在左侧对话框问 AI。"));
}
