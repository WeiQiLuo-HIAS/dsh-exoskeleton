/**
 * Client-side controller for Exoskeleton Human Cockpit v1 (`daemon/cockpit-script.mjs`).
 *
 * Pure vanilla JS (zero CDN, zero colored emoji, zero fabricated metrics):
 *  - Connects to `/api/exoskeleton/vitals`, `/api/exoskeleton/vitals/probe`,
 *    `/api/exoskeleton/onboarding/detect`, `/api/exoskeleton/undo/*`,
 *    `/api/exoskeleton/memory/*` (with graceful 404 fallback to `${apiPrefix}/vault`),
 *    and `${apiPrefix}/state`, `${apiPrefix}/capabilities`, `${apiPrefix}/events`.
 *  - Preserves on-demand Classic Workbench mode (with DSH-compatible `sidebarRight` / `sidebarRightTabs` shim
 *    loading `/vendor/react.production.min.js`, `/vendor/react-dom.production.min.js`, and `${apiPrefix}/client-bundle.js`).
 */

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function renderCockpitScript(bootConfig = {}) {
  const apiPrefix = String(bootConfig.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  const clientBundleUrl = `${apiPrefix}/client-bundle.js`;

  return `(function () {
  "use strict";

  var API = window.__DSH_WORKBENCH_V2_API__ || ${safeJsonForScript(apiPrefix)};
  var BOOT = window.__EXOSKELETON_STANDALONE__ || {};
  var CLIENT_BUNDLE_URL = ${safeJsonForScript(clientBundleUrl)};
  var THEME_KEY = "exoskeleton.standalone.theme";
  var ADV_KEY = "exoskeleton.cockpit.advanced";
  var TOPICS_KEY = "exoskeleton.cockpit.topics.v1";

  var SVG = {
    check: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="m5 12 4.5 4.5L19 7"/></svg>',
    checkBold: '<svg class="ic ic-sm" viewBox="0 0 24 24" style="stroke-width:2.2"><path d="m5 12 4.5 4.5L19 7"/></svg>',
    alert: '<svg class="ic ic-sm" viewBox="0 0 24 24" style="stroke-width:2"><path d="M12 9v4M12 17h.01"/><circle cx="12" cy="12" r="9"/></svg>',
    close: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>',
    file: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8Z"/><path d="M14 3v5h5"/></svg>',
    bookmark: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>',
    chevDown: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>',
    triangle: '<svg class="ic" viewBox="0 0 24 24"><polygon points="12 3 21 19 3 19 12 3"/></svg>',
    grid: '<svg class="ic" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M9 12h6M12 9v6"/></svg>',
    terminal: '<svg class="ic" viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2"/><path d="m7 10 3 2-3 2M12 14h5"/></svg>',
    phone: '<svg class="ic" viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/></svg>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'
  };

  var state = {
    theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
    mode: "cockpit",        // cockpit | onboarding
    rightPanel: "closed",   // closed | monitor | preview | memory
    sidebarOpen: true,
    advancedPorts: false,
    showSwarm: false,
    swarmMode: "single",
    vitals: null,
    capabilities: null,
    wbState: null,
    onboarding: null,
    undo: null,
    memories: [],
    memorySourceMode: "cortex", // cortex | vault
    memFilter: "all",
    searchHits: null,
    searchQuery: "",
    attachments: [],
    topics: [],
    activeTopicId: null,
    localRunning: false,
    localTaskSummary: "",
    classicLoaded: false,
    classicLoading: false,
    previewLoadedOnce: false
  };

  var searchTimer = null;
  var toastTimer = null;
  var pollTimer = null;

  function $(id) { return document.getElementById(id); }

  function escapeHtml(value) {
    return String(value == null ? "" : value).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }

  function showToast(msg) {
    var el = $("toast");
    if (!el) return;
    el.textContent = String(msg || "");
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2600);
  }

  function formatTime(iso) {
    if (!iso) return "--:--:--";
    var d = new Date(iso);
    if (isNaN(d.getTime())) return "--:--:--";
    var hh = String(d.getHours()).padStart(2, "0");
    var mm = String(d.getMinutes()).padStart(2, "0");
    var ss = String(d.getSeconds()).padStart(2, "0");
    return hh + ":" + mm + ":" + ss;
  }

  function formatDuration(sec) {
    if (typeof sec !== "number" || !isFinite(sec) || sec < 0) return "刚刚启动";
    var s = Math.floor(sec);
    if (s < 60) return s + " 秒";
    var m = Math.floor(s / 60);
    if (m < 60) return m + " 分";
    var h = Math.floor(m / 60);
    var rm = m % 60;
    return h + " 小时 " + rm + " 分";
  }

  function formatTokens(n) {
    if (typeof n !== "number" || !isFinite(n)) return "--";
    if (n >= 1000000) return (n / 1000000).toFixed(2).replace(/\\.00$/, "") + "M";
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\\.0$/, "") + "K";
    return String(Math.round(n));
  }

  function friendlyShellName(shell) {
    var id = String((shell && shell.hostId) || "").toLowerCase();
    var name = String((shell && shell.hostName) || "");
    if (id.indexOf("antigravity") >= 0 || name.toLowerCase().indexOf("antigravity") >= 0) return "反重力";
    if (id === "dsh" || name.toLowerCase().indexOf("deepseek") >= 0) return "DSH";
    if (id.indexOf("shellmind") >= 0 || id.indexOf("mobile") >= 0) return "手机";
    return name || id || "外部成员";
  }

  function fetchJson(url, opts) {
    var options = opts || {};
    var headers = Object.assign({ "x-workbench-client": "1" }, options.headers || {});
    return fetch(url, Object.assign({ cache: "no-store" }, options, { headers: headers }))
      .then(function (res) {
        return res.text().then(function (txt) {
          var data = null;
          try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
          return { ok: res.ok, status: res.status, data: data };
        });
      })
      .catch(function (err) {
        return { ok: false, status: 0, data: null, error: err && err.message ? err.message : String(err) };
      });
  }

  /* ===== Persistence for lightweight local conversation history ===== */
  function loadLocalTopics() {
    try {
      var raw = window.localStorage.getItem(TOPICS_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalTopics() {
    try {
      window.localStorage.setItem(TOPICS_KEY, JSON.stringify(state.topics.slice(0, 30)));
    } catch (e) {}
  }

  function getActiveTopic() {
    for (var i = 0; i < state.topics.length; i += 1) {
      if (state.topics[i].id === state.activeTopicId) return state.topics[i];
    }
    return null;
  }

  /* ===== Theme & Preferences ===== */
  function applyTheme(next, persist) {
    var theme = next === "dark" ? "dark" : "light";
    state.theme = theme;
    document.documentElement.setAttribute("data-theme", theme);
    if (persist) {
      try { window.localStorage.setItem(THEME_KEY, theme); } catch (e) {}
    }
    var valEl = $("modalThemeVal");
    if (valEl) valEl.textContent = theme === "dark" ? "暗色" : "亮色";
    var iconEl = $("sidebarThemeIcon");
    if (iconEl) iconEl.innerHTML = theme === "dark" ? SVG.sun : SVG.moon;
  }

  function toggleTheme() {
    applyTheme(state.theme === "dark" ? "light" : "dark", true);
  }

  function applyAdvancedPrefs() {
    var row = $("smPortAdvRow");
    if (row) row.classList.toggle("visible", !!state.advancedPorts);
    var toggle = $("advPortToggle");
    if (toggle) toggle.classList.toggle("on", !!state.advancedPorts);
    var swarmPill = $("swarmPill");
    if (swarmPill) swarmPill.classList.toggle("visible", !!state.showSwarm);
    var swarmToggle = $("swarmToggle");
    if (swarmToggle) swarmToggle.classList.toggle("on", !!state.showSwarm);
  }

  function loadPrefs() {
    try {
      var raw = window.localStorage.getItem(ADV_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === "object") {
          state.advancedPorts = Boolean(obj.advancedPorts);
          state.showSwarm = Boolean(obj.showSwarm);
        }
      }
    } catch (e) {}
  }

  function savePrefs() {
    try {
      window.localStorage.setItem(ADV_KEY, JSON.stringify({
        advancedPorts: state.advancedPorts,
        showSwarm: state.showSwarm
      }));
    } catch (e) {}
  }

  /* ===== Layout: Sidebar, Mode, Right Panel ===== */
  function isNarrowViewport() {
    return typeof window.innerWidth === "number" && window.innerWidth <= 640;
  }

  function setSidebarOpen(open) {
    state.sidebarOpen = Boolean(open);
    var sb = $("sidebar");
    var expBtn = $("expandSidebarBtn");
    var scrim = $("drawerScrim");
    if (sb) sb.classList.toggle("collapsed", !state.sidebarOpen);
    if (expBtn) expBtn.style.display = state.sidebarOpen ? "none" : "inline-flex";
    if (scrim) scrim.classList.toggle("open", state.sidebarOpen && isNarrowViewport());
  }

  function setMode(mode, opts) {
    var options = opts || {};
    state.mode = mode === "onboarding" ? "onboarding" : "cockpit";
    var streamEl = $("cockpitStream");
    var onbEl = $("onboardingView");
    if (streamEl) streamEl.classList.toggle("active", state.mode === "cockpit");
    if (onbEl) onbEl.classList.toggle("active", state.mode === "onboarding");
    if (state.mode === "onboarding" && options.autoCollapseSidebar !== false) {
      setSidebarOpen(false);
    }
    updateTopbarTitle();
    renderLiveBar();
  }

  function setRightPanel(panel) {
    var target = (panel === "monitor" || panel === "preview" || panel === "memory") ? panel : "closed";
    state.rightPanel = target;
    var rp = $("rightPanel");
    var topMon = $("topMonitorBtn");
    var topPre = $("topPreviewBtn");
    if (!rp) return;

    if (target === "closed") {
      rp.classList.add("closed");
      if (topMon) topMon.classList.remove("active");
      if (topPre) topPre.classList.remove("active");
      return;
    }

    rp.classList.remove("closed");
    var tabs = document.querySelectorAll(".right-tab");
    for (var i = 0; i < tabs.length; i += 1) {
      tabs[i].classList.toggle("active", tabs[i].getAttribute("data-rtab") === target);
    }
    if ($("viewMonitor")) $("viewMonitor").classList.toggle("active", target === "monitor");
    if ($("viewPreview")) $("viewPreview").classList.toggle("active", target === "preview");
    if ($("viewMemory")) $("viewMemory").classList.toggle("active", target === "memory");
    if (topMon) topMon.classList.toggle("active", target === "monitor");
    if (topPre) topPre.classList.toggle("active", target === "preview");
    if ($("rightFooter")) $("rightFooter").style.display = target === "monitor" ? "flex" : "none";

    if (target === "monitor") {
      refreshVitals(true);
    } else if (target === "preview") {
      ensurePreviewFrameLoaded();
      refreshUndoList();
    } else if (target === "memory") {
      refreshMemoryCards();
    }
  }

  function toggleRightPanel(panel) {
    setRightPanel(state.rightPanel === panel ? "closed" : panel);
  }

  function updateTopbarTitle() {
    var el = $("topTopicTitle");
    if (!el) return;
    if (state.mode === "onboarding") {
      el.textContent = "欢迎使用随身外骨骼";
      return;
    }
    var topic = getActiveTopic();
    el.textContent = topic ? topic.title : "桌面外骨骼指挥台";
  }

  /* ===== Left Sidebar Rendering ===== */
  function renderPendingGroup() {
    var group = $("pendingGroup");
    var listEl = $("pendingList");
    var badge = $("pendingCount");
    if (!group || !listEl || !badge) return;

    var items = [];
    var approvals = (state.wbState && Array.isArray(state.wbState.pendingApprovals)) ? state.wbState.pendingApprovals : [];
    for (var i = 0; i < approvals.length; i += 1) {
      var ap = approvals[i];
      items.push({
        id: ap.approvalId || ("ap-" + i),
        title: ap.toolName ? ("待审批：" + ap.toolName) : "待你拍板事项",
        sub: ap.reason || "来自协同任务 · 点此查看",
        kind: "approval"
      });
    }

    if (items.length === 0) {
      group.classList.add("hidden");
      listEl.innerHTML = "";
      badge.textContent = "0";
      return;
    }

    group.classList.remove("hidden");
    badge.textContent = String(items.length);
    listEl.innerHTML = items.map(function (item) {
      return '<div class="pending-card" data-pending-id="' + escapeHtml(item.id) + '">' +
        '<span class="pending-dot"></span>' +
        '<div class="pending-body">' +
          '<div class="pending-title">' + escapeHtml(item.title) + '</div>' +
          '<div class="pending-sub">' + escapeHtml(item.sub) + '</div>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function renderSidebarMemories() {
    var countEl = $("sideMemCount");
    var active = state.memories.filter(function (m) { return !m.stale; });
    if (countEl) countEl.textContent = active.length + " 条";
    var habitCount = active.filter(function (m) { return m.category === "habit"; }).length;
    var workCount = active.filter(function (m) { return m.category === "work"; }).length;
    var projCount = active.length - habitCount - workCount;
    if ($("sideHabitMeta")) $("sideHabitMeta").textContent = habitCount + " 条";
    if ($("sideWorkMeta")) $("sideWorkMeta").textContent = workCount + " 条";
    if ($("sideProjMeta")) $("sideProjMeta").textContent = projCount > 0 ? (projCount + " 条") : (state.memorySourceMode === "vault" ? "资料库" : "已同步");
  }

  function renderSidebarTopics() {
    var listEl = $("historyTopicList");
    if (!listEl) return;
    if (!state.topics.length) {
      listEl.innerHTML = '<div class="nav-empty-hint">还没有历史话题，直接开口或从欢迎页开始即可。</div>';
      return;
    }
    var todayKey = new Date().toISOString().slice(0, 10);
    var todayItems = [];
    var olderItems = [];
    for (var i = 0; i < state.topics.length; i += 1) {
      var t = state.topics[i];
      if ((t.updatedAt || "").slice(0, 10) === todayKey) todayItems.push(t);
      else olderItems.push(t);
    }
    var html = "";
    if (todayItems.length) {
      html += '<div class="nav-date-sep">今天</div>';
      html += todayItems.map(renderTopicButton).join("");
    }
    if (olderItems.length) {
      html += '<div class="nav-date-sep">更早</div>';
      html += olderItems.map(renderTopicButton).join("");
    }
    listEl.innerHTML = html;
  }

  function renderTopicButton(t) {
    var isActive = state.mode === "cockpit" && state.activeTopicId === t.id;
    return '<button type="button" class="nav-item' + (isActive ? ' active' : '') + '" data-topic-id="' + escapeHtml(t.id) + '">' +
      '<span class="nav-item-left"><span class="nav-item-title">' + escapeHtml(t.title) + '</span></span>' +
    '</button>';
  }

  function renderSearchResults() {
    var box = $("searchResultGroup");
    var list = $("searchResultList");
    if (!box || !list) return;
    if (!state.searchQuery) {
      box.classList.add("hidden");
      list.innerHTML = "";
      return;
    }
    box.classList.remove("hidden");
    var hits = Array.isArray(state.searchHits) ? state.searchHits : [];
    if (!hits.length) {
      list.innerHTML = '<div class="nav-empty-hint">没找到「' + escapeHtml(state.searchQuery) + '」相关记忆或话题，试试换个关键词。</div>';
      return;
    }
    list.innerHTML = hits.slice(0, 6).map(function (h) {
      return '<button type="button" class="search-hit-card" data-hit-kind="' + escapeHtml(h.kind || "memory") + '" data-hit-id="' + escapeHtml(h.id || "") + '">' +
        '<div class="search-hit-title">' + escapeHtml(h.title || "记忆条目") + '</div>' +
        '<div class="search-hit-snippet">' + escapeHtml(h.snippet || "") + '</div>' +
      '</button>';
    }).join("");
  }

  function renderMembersFooter() {
    var textEl = $("membersText");
    var dotEl = $("membersDot");
    var listEl = $("pairMembersList");
    var shells = (state.vitals && Array.isArray(state.vitals.connectedShells))
      ? state.vitals.connectedShells
      : ((state.capabilities && Array.isArray(state.capabilities.connectedShells)) ? state.capabilities.connectedShells : []);

    var onlineNames = [];
    for (var i = 0; i < shells.length; i += 1) {
      if (shells[i].connected !== false) {
        var label = friendlyShellName(shells[i]);
        if (onlineNames.indexOf(label) < 0) onlineNames.push(label);
      }
    }

    if (onlineNames.length > 0) {
      if (textEl) textEl.textContent = onlineNames.join(" · ") + "在线";
      if (dotEl) dotEl.className = "status-dot";
    } else {
      if (textEl) textEl.textContent = "本地中枢待命 · 点此连接工具";
      if (dotEl) dotEl.className = state.vitals && state.vitals.status === "degraded" ? "status-dot red" : "status-dot";
    }

    if (listEl) {
      if (shells.length > 0) {
        listEl.innerHTML = shells.map(function (s) {
          return '<div class="setting-item">' +
            '<span>' + escapeHtml(s.hostName || s.hostId) + '</span>' +
            '<span style="color:var(--green-text);font-size:12px">在线</span>' +
          '</div>';
        }).join("");
      } else {
        listEl.innerHTML = '<div class="setting-item">' +
          '<span>尚未连入外部工具</span>' +
          '<span style="color:var(--text-muted);font-size:12px">独立运行中</span>' +
        '</div>';
      }
    }
  }

  /* ===== Center Stream, Live Bar & Undo Deliverable Card ===== */
  function renderLiveBar() {
    var activeCount = (state.vitals && typeof state.vitals.activeTasksCount === "number") ? state.vitals.activeTasksCount : 0;
    var isRunning = activeCount > 0 || state.localRunning;
    var bar = $("liveBar");
    var topStop = $("topStopBtn");
    if (topStop) topStop.classList.toggle("visible", state.mode === "cockpit" && isRunning);
    if (!bar) return;
    bar.classList.toggle("visible", isRunning);
    if (!isRunning) return;
    var titleEl = $("liveTitle");
    if (titleEl) {
      if (activeCount > 0) {
        titleEl.innerHTML = "正在协同处理 " + activeCount + " 项任务" +
          (state.localTaskSummary ? ' <span class="live-bar-sub">· ' + escapeHtml(state.localTaskSummary) + '</span>' : '');
      } else {
        titleEl.innerHTML = "正在处理你的请求" +
          (state.localTaskSummary ? ' <span class="live-bar-sub">· ' + escapeHtml(state.localTaskSummary) + '</span>' : '');
      }
    }
  }

  function renderCockpitStream() {
    var container = $("streamMessages");
    if (!container) return;
    var topic = getActiveTopic();
    var undoCardHtml = buildLatestUndoCardHtml();

    if (!topic || !topic.messages || topic.messages.length === 0) {
      container.innerHTML =
        (undoCardHtml || "") +
        '<div class="stream-empty">' +
          '<div class="stream-empty-title">准备就绪，直接说你想办的事</div>' +
          '<div class="stream-empty-sub">支持直接输入、拖放文件或按 Ctrl+V 粘贴截图；完成后结果会直接送到这里，随时可预览或一键撤回改动。</div>' +
        '</div>';
      return;
    }

    var parts = [];
    for (var i = 0; i < topic.messages.length; i += 1) {
      var msg = topic.messages[i];
      if (msg.role === "user") {
        var attHtml = "";
        if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
          attHtml = "<div>" + msg.attachments.map(function (a) {
            return '<span class="file-chip">' + SVG.file + '<span>' + escapeHtml(a.name) + '</span></span>';
          }).join("") + "</div>";
        }
        parts.push(
          '<div class="msg-user-wrap"><div class="msg-user-bubble">' +
            attHtml +
            '<div>' + escapeHtml(msg.text) + '</div>' +
          '</div></div>'
        );
      } else {
        var refs = Array.isArray(msg.memoryRefs) ? msg.memoryRefs : [];
        var activeRefs = refs.filter(function (r) {
          var live = findMemoryById(r.id);
          return live ? !live.stale : !r.stale;
        });
        var refHtml = "";
        if (refs.length > 0) {
          var boxOpen = msg.refsOpen ? " open" : "";
          refHtml =
            '<div class="ai-foot">' +
              '<button type="button" class="mem-footprint" data-toggle-refs="' + escapeHtml(msg.id) + '">' +
                SVG.bookmark +
                '<span>参考了 ' + activeRefs.length + ' 条记忆</span>' +
                SVG.chevDown +
              '</button>' +
            '</div>' +
            '<div class="mem-inline-box' + boxOpen + '" id="refs_' + escapeHtml(msg.id) + '">' +
              '<div class="mem-inline-head">' +
                '<span>本次回答引用了以下外置记忆，不准可当场标为过时</span>' +
                '<button type="button" class="inline-action" data-open-cabinet="all">打开记忆柜</button>' +
              '</div>' +
              refs.map(function (r) {
                var live = findMemoryById(r.id);
                var isStale = live ? Boolean(live.stale) : Boolean(r.stale);
                return '<div class="mem-inline-item' + (isStale ? ' obsolete' : '') + '">' +
                  '<div class="mem-inline-text">' + escapeHtml(r.text || r.title) +
                    '<span class="mem-tag-pill">' + escapeHtml(r.label || "记忆") + '</span>' +
                  '</div>' +
                  '<button type="button" class="btn-mini" data-mark-stale="' + escapeHtml(r.id) + '"' + (isStale ? ' disabled' : '') + '>' +
                    (isStale ? '已过时' : '标过时') +
                  '</button>' +
                '</div>';
              }).join("") +
            '</div>';
        }
        parts.push(
          '<div class="ai-block">' +
            '<div class="ai-prose">' + escapeHtml(msg.text) + '</div>' +
            refHtml +
          '</div>'
        );
      }
    }

    if (undoCardHtml) parts.push(undoCardHtml);
    container.innerHTML = parts.join("");
  }

  function buildLatestUndoCardHtml() {
    if (!state.undo || !state.undo.isGitRepo || !Array.isArray(state.undo.commits) || state.undo.commits.length === 0) {
      return "";
    }
    var latest = null;
    for (var i = 0; i < state.undo.commits.length; i += 1) {
      if (state.undo.commits[i].canRevert) { latest = state.undo.commits[i]; break; }
    }
    if (!latest) return "";
    var dirtyNote = state.undo.clean
      ? "工作区干净 · 已留存改前快照"
      : ("有 " + state.undo.dirtyCount + " 处未保存改动 · 撤回前请先保存");
    return '<div class="deliverable-card" id="latestDeliverableCard">' +
      '<div class="deliverable-top">' +
        '<div class="deliverable-title">' + SVG.file + '<span>最近改动：' + escapeHtml(latest.title) + '</span></div>' +
        '<span class="deliverable-meta">' + escapeHtml(formatTime(latest.at)) + ' · ' + escapeHtml(dirtyNote) + '</span>' +
      '</div>' +
      '<div class="deliverable-desc">' +
        '本次涉及 ' + (latest.filesChanged || 1) + ' 个文件变动（记录 ' + escapeHtml(latest.shortHash) + '）。满意可直接定稿，不满意可随时一键无损撤回。' +
      '</div>' +
      '<div class="deliverable-actions">' +
        '<button type="button" class="btn-primary" data-action="approve-deliverable">满意定稿</button>' +
        '<button type="button" class="btn-secondary" data-action="feedback-deliverable">提修改意见</button>' +
        '<button type="button" class="btn-secondary" data-action="open-preview">右侧预览</button>' +
        '<button type="button" class="btn-ghost-danger" data-revert-hash="' + escapeHtml(latest.hash) + '">撤销改动</button>' +
      '</div>' +
    '</div>';
  }

  /* ===== Onboarding Auto-Discovery View ===== */
  function toolIconSvg(id) {
    if (id === "antigravity") return SVG.triangle;
    if (id === "dsh") return SVG.grid;
    if (id === "shellmind") return SVG.phone;
    return SVG.terminal;
  }

  function renderOnboarding() {
    var listEl = $("discoveryList");
    var titleEl = $("discoveryTitle");
    var subEl = $("onbSub");
    var pillEl = $("discoveryPill");
    if (!listEl) return;

    var data = state.onboarding;
    if (!data || !Array.isArray(data.items)) {
      listEl.innerHTML = '<div class="nav-empty-hint">正在探测本机常用 AI 工具与手机伴侣…</div>';
      return;
    }

    if (subEl) subEl.textContent = data.summary || "不用填端口或配置，点选就能连成同一套记忆与指挥面。";
    if (titleEl) {
      titleEl.textContent = data.totalDetected > 0
        ? ("在本机自动发现 " + data.totalDetected + " 个常用入口")
        : "支持接入以下常用 AI 工具与手机";
    }
    if (pillEl) {
      if (data.totalConnected > 0) {
        pillEl.className = "pill-green";
        pillEl.innerHTML = '<span class="status-dot" style="width:6px;height:6px"></span><span>已连入 ' + data.totalConnected + ' 个</span>';
      } else if (data.totalDetected > 0) {
        pillEl.className = "pill-green";
        pillEl.innerHTML = '<span class="status-dot" style="width:6px;height:6px"></span><span>均已探测就绪</span>';
      } else {
        pillEl.className = "pill-neutral";
        pillEl.innerHTML = '<span>独立运行就绪</span>';
      }
    }

    var detectedItems = data.items.filter(function (item) { return item.detected || item.connected; });
    var visibleItems = detectedItems.length > 0 ? detectedItems : data.items;
    var hiddenCount = data.items.length - visibleItems.length;

    listEl.innerHTML = visibleItems.map(function (item) {
      var checked = item.detected || item.connected;
      var statusCls = (item.connected || item.detected) ? "discovery-status" : "discovery-status muted";
      return '<div class="discovery-row' + (checked ? ' checked' : '') + '" data-tool-id="' + escapeHtml(item.id) + '">' +
        '<div class="discovery-row-left">' +
          '<div class="tool-badge">' + toolIconSvg(item.id) + '</div>' +
          '<div>' +
            '<div class="discovery-name-row">' +
              '<span class="discovery-name">' + escapeHtml(item.name) + '</span>' +
              '<span class="discovery-tier">' + escapeHtml(item.tierLabel || item.tier) + '</span>' +
              '<span class="' + statusCls + '">' + escapeHtml(item.statusLabel) + '</span>' +
            '</div>' +
            '<div class="discovery-desc">' + escapeHtml(item.description) + '</div>' +
          '</div>' +
        '</div>' +
        '<span class="check-box">' + SVG.check + '</span>' +
      '</div>';
    }).join("") + (hiddenCount > 0
      ? '<div class="discovery-row" style="padding:7px 13px;cursor:default;background:var(--surface)"><span class="discovery-desc" style="margin:0">另有 ' + hiddenCount + ' 款常用工具暂未在本机安装，后续安装后自动发现</span></div>'
      : "");
  }

  /* ===== Status Monitor (Real Vitals, Zero Fake Metrics) ===== */
  function drawSparkline(history) {
    var lineEl = $("sparkLine");
    var areaEl = $("sparkArea");
    var dotEl = $("sparkEndDot");
    if (!lineEl || !areaEl || !dotEl) return;

    var samples = Array.isArray(history) ? history : [];
    var vals = samples.map(function (s) {
      return (s && typeof s.ms === "number" && isFinite(s.ms)) ? s.ms : 0;
    });
    if (vals.length === 0) {
      lineEl.setAttribute("d", "M0,26 L336,26");
      areaEl.setAttribute("d", "M0,26 L336,26 L336,46 L0,46 Z");
      dotEl.setAttribute("cx", "336");
      dotEl.setAttribute("cy", "26");
      return;
    }
    if (vals.length === 1) {
      vals = [vals[0], vals[0]];
    }

    var minVal = Math.min.apply(null, vals);
    var maxVal = Math.max.apply(null, vals);
    var pad = Math.max(5, (maxVal - minVal) * 0.25);
    var lo = Math.max(0, minVal - pad);
    var hi = Math.max(lo + 10, maxVal + pad);
    var w = 336;
    var h = 42;
    var pts = vals.map(function (v, idx) {
      var x = (idx / (vals.length - 1)) * w;
      var y = h - ((v - lo) / (hi - lo)) * (h - 10) - 5;
      return [Number(x.toFixed(1)), Number(y.toFixed(1))];
    });
    var lineD = pts.map(function (p, i) { return (i === 0 ? "M" : "L") + p[0] + "," + p[1]; }).join(" ");
    var areaD = lineD + " L" + pts[pts.length - 1][0] + ",46 L0,46 Z";
    lineEl.setAttribute("d", lineD);
    areaEl.setAttribute("d", areaD);
    var last = pts[pts.length - 1];
    dotEl.setAttribute("cx", String(last[0]));
    dotEl.setAttribute("cy", String(last[1]));
  }

  function renderVitals() {
    var v = state.vitals;
    if (!v) return;

    var isDegraded = v.status === "degraded";
    var isActive = v.status === "active";
    var topDot = $("topMonitorDot");
    if (topDot) topDot.classList.toggle("degraded", isDegraded);

    var ring = $("smCheckRing");
    var core = $("smCheckCore");
    var badge = $("smStateBadge");
    var heroRight = $("smHeroRight");
    var heroTitle = $("smHeroTitle");
    var heroSub = $("smHeroSub");

    if (ring) ring.classList.toggle("degraded", isDegraded);
    if (core) core.innerHTML = isDegraded ? SVG.alert : SVG.checkBold;
    if (badge) {
      badge.classList.toggle("degraded", isDegraded);
      badge.textContent = isDegraded ? "连接受阻" : (isActive ? "协同活跃" : "空闲待命");
    }
    if (heroRight) {
      heroRight.classList.toggle("degraded", isDegraded);
      heroRight.textContent = isDegraded ? "异常" : (isActive ? "干活中" : "在线");
    }
    if (heroTitle) {
      heroTitle.textContent = isDegraded
        ? "本地链路异常 · 请点探测排查"
        : (isActive ? ("正在协同干活 · " + v.activeTasksCount + " 个任务") : "空闲待命 · 连接正常");
    }

    var sum = v.latencySummary || {};
    var shells = Array.isArray(v.connectedShells) ? v.connectedShells : [];
    var shellLabel = shells.length > 0
      ? (shells.length + " 个外部工具共享中枢")
      : "独立控制台正常运行中";
    if (heroSub) {
      if (isDegraded) {
        heroSub.textContent = "最近一次链路探活失败，点击右上「探测」复测本地中枢响应。";
      } else if (typeof sum.currentMs === "number") {
        heroSub.textContent = "本地链路往返 " + sum.currentMs + " ms · " + shellLabel + "。";
      } else {
        heroSub.textContent = "点击右上「探测」获取实时链路延迟 · " + shellLabel + "。";
      }
    }

    // Sparkline card
    drawSparkline(v.latencyHistory);
    if ($("latCur")) $("latCur").textContent = typeof sum.currentMs === "number" ? (sum.currentMs + "ms") : "--";
    if ($("latAvg")) $("latAvg").textContent = typeof sum.avgMs === "number" ? (sum.avgMs + "ms") : "--";
    if ($("latAvail")) $("latAvail").textContent = typeof sum.availabilityPct === "number" ? (sum.availabilityPct + "%") : "--";
    if ($("probeFoot")) {
      if (sum.sampleCount > 0) {
        var last = v.latencyHistory[v.latencyHistory.length - 1];
        $("probeFoot").textContent = (last.ok ? "可达 " : "异常 ") + formatTime(last.at) +
          " · " + last.ms + "ms" +
          (last.statusCode ? (" (HTTP " + last.statusCode + ")") : "") +
          " · 本地环回实测 (" + sum.sampleCount + " 次采样)";
      } else {
        $("probeFoot").textContent = "尚未采样 · 点击右上「探测」发起真实探活";
      }
    }

    // Heartbeat, members & local service (hide raw port by default; show only when advancedPorts enabled)
    var hb = v.heartbeat || {};
    if ($("hbStep")) $("hbStep").textContent = hb.stepCount > 0 ? ("已记录 " + hb.stepCount + " 次动作") : "等待首个动作";
    if ($("hbSub")) {
      $("hbSub").textContent = typeof hb.lastActionAgoSec === "number"
        ? ("最近动作 · " + hb.lastActionAgoSec + "s 前 · " + (isActive ? "真实推进中" : "平稳待命"))
        : "中枢空闲中，有任务动作将实时记录";
    }
    if ($("smMembersVal")) {
      $("smMembersVal").textContent = shells.length > 0 ? (shells.length + " 端在线") : "仅本窗口在线";
    }
    if ($("smMembersSub")) {
      $("smMembersSub").textContent = shells.length > 0
        ? shells.map(friendlyShellName).join(" · ") + " 共享同一套记忆"
        : "暂未连入其他软件，可在开箱向导一键接入";
    }
    if ($("smServiceVal")) $("smServiceVal").textContent = isDegraded ? "需要检查" : "运行平稳";
    if ($("smServiceSub")) {
      $("smServiceSub").textContent = "已稳定运行 " + formatDuration(v.uptimeSec) + " · 内存占用 " + v.memoryMb + " MB";
    }
    if ($("smServiceRight")) {
      $("smServiceRight").textContent = isDegraded ? "异常" : "健康正常";
      $("smServiceRight").className = "sm-row-right " + (isDegraded ? "warn" : "ok");
    }
    if ($("smPortAdvVal")) {
      $("smPortAdvVal").textContent = v.port > 0 ? ("127.0.0.1:" + v.port) : "未绑定端口";
    }
    if ($("smPortAdvSub")) {
      $("smPortAdvSub").textContent = BOOT.workspaceDir ? ("工作目录：" + BOOT.workspaceDir) : "仅本机回环访问";
    }

    // Honest Token & Cache card
    var ts = v.tokenStats || { available: false };
    var cachePill = $("smCachePill");
    var tokenGrid = $("smTokenGrid");
    var tokenEmpty = $("smTokenEmpty");
    var cacheBar = $("smCacheBar");
    var tokenFoot = $("smTokenFoot");
    if (ts.available) {
      if (cachePill) {
        cachePill.className = "sm-cache-pill";
        cachePill.textContent = typeof ts.cacheHitRate === "number" ? ("缓存命中 " + ts.cacheHitRate + "%") : "已上报";
      }
      if (tokenGrid) tokenGrid.style.display = "grid";
      if (tokenEmpty) tokenEmpty.style.display = "none";
      if (cacheBar) cacheBar.style.display = "flex";
      if (tokenFoot) tokenFoot.style.display = "flex";
      if ($("tokCtx")) $("tokCtx").textContent = formatTokens(ts.currentContextTokens);
      if ($("tokSess")) $("tokSess").textContent = formatTokens(ts.sessionTotalTokens);
      if ($("tokToday")) $("tokToday").textContent = formatTokens(ts.todayTotalTokens);
      var hitPct = typeof ts.cacheHitRate === "number" ? Math.max(0, Math.min(100, ts.cacheHitRate)) : 0;
      if ($("cacheSegHit")) $("cacheSegHit").style.width = hitPct + "%";
      if ($("cacheSegNew")) $("cacheSegNew").style.width = (100 - hitPct) + "%";
      if ($("tokCalls")) $("tokCalls").textContent = (ts.callCount || 0) + " 次上报";
      if ($("tokDetCache")) $("tokDetCache").textContent = formatTokens(ts.cacheReadTokens);
      if ($("tokDetNew")) $("tokDetNew").textContent = formatTokens(ts.newInputTokens);
      if ($("tokDetOut")) $("tokDetOut").textContent = formatTokens(ts.outputTokens);
    } else {
      if (cachePill) {
        cachePill.className = "sm-cache-pill muted";
        cachePill.textContent = "等待客户端上报";
      }
      if (tokenGrid) tokenGrid.style.display = "none";
      if (tokenEmpty) {
        tokenEmpty.style.display = "block";
        tokenEmpty.textContent = "当前尚未收到宿主上报的 Token 用量。连入反重力、DSH 等客户端并上报真实计量后，这里会自动呈现上下文体积与缓存命中率。";
      }
      if (cacheBar) cacheBar.style.display = "none";
      if (tokenFoot) tokenFoot.style.display = "none";
      if ($("tokenDetail")) $("tokenDetail").classList.remove("open");
    }

    // Real timestamped event stream
    var evList = $("eventList");
    var events = Array.isArray(v.recentEvents) ? v.recentEvents.slice(0, 6) : [];
    if (evList) {
      if (events.length === 0) {
        evList.innerHTML = '<div class="nav-empty-hint" style="padding:8px 0">暂无实时事件，发起探测或对话后会在此显示精确时间戳。</div>';
      } else {
        evList.innerHTML = events.map(function (ev, idx) {
          var dotCls = ev.kind === "error"
            ? "ev-dot-solid error"
            : (idx === 0 || ev.kind === "ok" ? "ev-dot-solid" : "ev-dot-ring");
          return '<div class="sm-ev-row">' +
            '<div class="sm-ev-left">' +
              '<span class="' + dotCls + '"></span>' +
              '<div>' +
                '<div class="sm-ev-title">' + escapeHtml(ev.title) + '</div>' +
                (ev.detail ? '<div class="sm-ev-sub">' + escapeHtml(ev.detail) + '</div>' : '') +
              '</div>' +
            '</div>' +
            '<span class="sm-ev-time">' + escapeHtml(formatTime(ev.at)) + '</span>' +
          '</div>';
        }).join("");
      }
    }

    if ($("rightFooterLeft")) {
      $("rightFooterLeft").textContent = ts.available
        ? ("今日累计：" + formatTokens(ts.todayTotalTokens) + " (" + (ts.callCount || 0) + " 次)")
        : ("内存：" + v.memoryMb + " MB · 运行 " + formatDuration(v.uptimeSec));
    }
    if ($("syncTime")) $("syncTime").textContent = "同步：" + formatTime(v.checkedAt);
  }

  /* ===== Preview & Safe Git Undo Rendering ===== */
  function ensurePreviewFrameLoaded() {
    var frame = $("previewFrame");
    var fallback = $("previewFallback");
    if (!frame) return;
    if (!state.previewLoadedOnce) {
      state.previewLoadedOnce = true;
      frame.src = API + "/preview";
      frame.onload = function () {
        if (fallback) fallback.style.display = "none";
        frame.style.display = "block";
      };
      frame.onerror = function () {
        if (fallback) fallback.style.display = "block";
        frame.style.display = "none";
      };
    }
  }

  function renderUndoPanel() {
    var box = $("undoListBox");
    var summary = $("undoNoteText");
    if (!box) return;
    var u = state.undo;
    if (!u) {
      if (summary) summary.textContent = "正在读取本地版本留档记录…";
      box.innerHTML = "";
      return;
    }
    if (summary) summary.textContent = u.message || "每一步改动都留有本地快照，随时可安全撤回。";
    if (!u.isGitRepo || !Array.isArray(u.commits) || u.commits.length === 0) {
      box.innerHTML = "";
      return;
    }
    box.innerHTML = u.commits.slice(0, 5).map(function (c) {
      return '<div class="undo-row">' +
        '<div class="undo-row-info">' +
          '<div class="undo-row-title">' + escapeHtml(c.title) + '</div>' +
          '<div class="undo-row-meta">' + escapeHtml(c.shortHash) + ' · ' + escapeHtml(formatTime(c.at)) + ' · ' + (c.filesChanged || 0) + ' 个文件</div>' +
        '</div>' +
        '<button type="button" class="btn-mini" data-revert-hash="' + escapeHtml(c.hash) + '"' + (c.canRevert ? '' : ' disabled') + '>撤回</button>' +
      '</div>';
    }).join("");
  }

  function executeRevert(hash) {
    if (!hash) {
      if (state.undo && Array.isArray(state.undo.commits)) {
        for (var i = 0; i < state.undo.commits.length; i += 1) {
          if (state.undo.commits[i].canRevert) { hash = state.undo.commits[i].hash; break; }
        }
      }
    }
    if (!hash) {
      showToast("当前没有可撤回的改动记录");
      return;
    }
    showToast("正在校验工作区并安全撤回…");
    fetchJson("/api/exoskeleton/undo/revert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ hash: hash })
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        showToast(res.data.message || "已无损撤回该次改动");
        refreshUndoList();
        refreshVitals(false);
      } else {
        var msg = (res.data && res.data.error) || "撤回未完成，请先保存未提交的改动。";
        showToast(msg);
      }
    });
  }

  /* ===== Memory Glass Cabinet & Search ===== */
  function findMemoryById(id) {
    for (var i = 0; i < state.memories.length; i += 1) {
      if (String(state.memories[i].id) === String(id)) return state.memories[i];
    }
    return null;
  }

  function normalizeMemoryCards(rawList, sourceMode) {
    if (!Array.isArray(rawList)) return [];
    return rawList.map(function (item, idx) {
      var text = String(item.text || item.summary || item.content || item.title || "").trim();
      var rawCat = String(item.category || item.kind || item.scope || "").toLowerCase();
      var category = rawCat.indexOf("habit") >= 0 || rawCat.indexOf("personal") >= 0 || rawCat.indexOf("user") >= 0
        ? "habit"
        : (rawCat.indexOf("work") >= 0 || rawCat.indexOf("rule") >= 0 || rawCat.indexOf("norm") >= 0 || rawCat.indexOf("lesson") >= 0
          ? "work"
          : "project");
      var label = item.label || (category === "habit" ? "个人习惯" : (category === "work" ? "工作规范" : "项目认知"));
      return {
        id: String(item.id || item.locator || ("mem-" + idx)),
        title: String(item.title || label),
        text: text || String(item.title || "未命名记忆"),
        category: category,
        label: label,
        source: String(item.source || item.locator || (sourceMode === "vault" ? "本地三轨资料库" : "外置记忆库")),
        stale: Boolean(item.stale || item.obsolete || item.status === "stale")
      };
    });
  }

  function refreshMemoryCards() {
    return fetchJson("/api/exoskeleton/memory/cards").then(function (res) {
      if (res.ok && res.data) {
        var raw = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.cards) ? res.data.cards : (Array.isArray(res.data.items) ? res.data.items : []));
        state.memorySourceMode = "cortex";
        state.memories = normalizeMemoryCards(raw, "cortex");
        renderSidebarMemories();
        renderCabinet();
        renderCockpitStream();
        return;
      }
      // Graceful 404 degradation to existing three-track vault endpoint
      return fetchJson(API + "/vault").then(function (vRes) {
        if (!vRes.ok || !vRes.data) return;
        state.memorySourceMode = "vault";
        var mounts = Array.isArray(vRes.data.mounts) ? vRes.data.mounts : [];
        var cards = [];
        for (var i = 0; i < mounts.length; i += 1) {
          var m = mounts[i];
          cards.push({
            id: "vault:" + (m.id || i),
            title: m.name || "本地资料库",
            text: (m.name || "资料库") + (m.summary ? ("：" + m.summary) : ("（包含 " + (m.fileCount || 0) + " 份文档）")),
            category: m.kind === "asset-card" ? "habit" : (m.kind === "exemplar" ? "work" : "project"),
            label: m.kind === "asset-card" ? "个人习惯" : (m.kind === "exemplar" ? "工作规范" : "项目认知"),
            source: "资料库挂载 · " + (m.overviewFile || (m.fileCount + " 份文件")),
            stale: m.enabled === false
          });
        }
        state.memories = cards;
        renderSidebarMemories();
        renderCabinet();
      });
    });
  }

  function renderCabinet() {
    var listEl = $("cabinetList");
    if (!listEl) return;
    var q = ($("memSearch") ? $("memSearch").value : "").trim().toLowerCase();
    var filtered = state.memories.filter(function (m) {
      if (state.memFilter === "obsolete") {
        if (!m.stale) return false;
      } else if (state.memFilter === "habit" || state.memFilter === "work" || state.memFilter === "project") {
        if (m.stale || m.category !== state.memFilter) return false;
      }
      if (q) {
        var hay = (m.title + " " + m.text + " " + m.label + " " + m.source).toLowerCase();
        if (hay.indexOf(q) < 0) return false;
      }
      return true;
    });

    if (!filtered.length) {
      listEl.innerHTML = '<div class="sm-card" style="text-align:center;color:var(--text-muted);font-size:12.5px">' +
        (state.memories.length === 0 ? "还没有沉淀下来的记忆卡片，聊几句后这里会自动透明展示。" : "没有找到匹配的记忆条目。") +
      '</div>';
      return;
    }

    listEl.innerHTML = filtered.map(function (m) {
      return '<div class="cabinet-card' + (m.stale ? ' obsolete' : '') + '">' +
        '<div class="cabinet-top">' +
          '<span>' + escapeHtml(m.label) + '</span>' +
          '<span>' + (m.stale ? '已过时' : '生效中') + '</span>' +
        '</div>' +
        '<div class="cabinet-text">' + escapeHtml(m.text) + '</div>' +
        '<div class="cabinet-foot">' +
          '<span class="cabinet-source" title="' + escapeHtml(m.source) + '">' + escapeHtml(m.source) + '</span>' +
          '<button type="button" class="btn-mini" data-mark-stale="' + escapeHtml(m.id) + '"' + (m.stale ? ' disabled' : '') + '>' +
            (m.stale ? '已过时' : '标过时') +
          '</button>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function markMemoryStale(id) {
    var mem = findMemoryById(id);
    if (!mem || mem.stale) return;
    if (state.memorySourceMode === "vault") {
      mem.stale = true;
      renderSidebarMemories();
      renderCabinet();
      renderCockpitStream();
      showToast("已在当前视图标为过时（待记忆皮层路由挂载后自动持久化）");
      return;
    }
    fetchJson("/api/exoskeleton/memory/mark-stale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id })
    }).then(function (res) {
      if (res.ok) {
        mem.stale = true;
        renderSidebarMemories();
        renderCabinet();
        renderCockpitStream();
        showToast("已标为过时，底层已保留历史版本");
      } else if (res.status === 404) {
        mem.stale = true;
        renderSidebarMemories();
        renderCabinet();
        renderCockpitStream();
        showToast("已标为过时");
      } else {
        showToast((res.data && res.data.error) || "标记过时失败，请稍后再试");
      }
    });
  }

  function performSidebarSearch(rawQuery) {
    var q = String(rawQuery || "").trim();
    state.searchQuery = q;
    if (!q) {
      state.searchHits = null;
      renderSearchResults();
      return;
    }
    var localMatches = [];
    var lower = q.toLowerCase();
    for (var i = 0; i < state.topics.length; i += 1) {
      var t = state.topics[i];
      if (t.title.toLowerCase().indexOf(lower) >= 0) {
        localMatches.push({ kind: "topic", id: t.id, title: t.title, snippet: "历史话题" });
      }
    }
    for (var j = 0; j < state.memories.length; j += 1) {
      var m = state.memories[j];
      if ((m.title + " " + m.text).toLowerCase().indexOf(lower) >= 0) {
        localMatches.push({ kind: "memory", id: m.id, title: m.label, snippet: m.text });
      }
    }

    fetchJson("/api/exoskeleton/memory/search?q=" + encodeURIComponent(q)).then(function (res) {
      if (state.searchQuery !== q) return;
      if (res.ok && res.data) {
        var raw = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.hits) ? res.data.hits : (Array.isArray(res.data.results) ? res.data.results : []));
        var remoteHits = raw.map(function (h, idx) {
          return {
            kind: "memory",
            id: String(h.id || h.locator || ("hit-" + idx)),
            title: String(h.title || h.label || "记忆线索"),
            snippet: String(h.snippet || h.text || h.summary || "")
          };
        });
        state.searchHits = remoteHits.concat(localMatches.filter(function (x) { return x.kind === "topic"; }));
      } else {
        state.searchHits = localMatches;
      }
      renderSearchResults();
    });
  }

  /* ===== Data Refresh Pipeline ===== */
  function refreshVitals(autoProbeIfEmpty) {
    return fetchJson("/api/exoskeleton/vitals").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.vitals = res.data;
        renderVitals();
        renderMembersFooter();
        renderLiveBar();
        if (autoProbeIfEmpty && (!res.data.latencyHistory || res.data.latencyHistory.length === 0)) {
          runRealProbe(true);
        }
      }
    });
  }

  function runRealProbe(silent) {
    var btn = $("probeBtn");
    if (btn) btn.disabled = true;
    return fetchJson("/api/exoskeleton/vitals/probe", { method: "POST" }).then(function (res) {
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.vitals) {
        state.vitals = res.data.vitals;
        renderVitals();
        renderMembersFooter();
        if (!silent && res.data.sample) {
          showToast(res.data.sample.ok
            ? ("探测完成 · 延迟 " + res.data.sample.ms + "ms")
            : ("探测异常：" + (res.data.sample.error || "连接受阻")));
        }
      } else if (!silent) {
        showToast("探测接口暂未挂载，请确认中枢版本");
      }
    });
  }

  function refreshOnboarding() {
    return fetchJson("/api/exoskeleton/onboarding/detect").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.onboarding = res.data;
        renderOnboarding();
      }
    });
  }

  function refreshUndoList() {
    return fetchJson("/api/exoskeleton/undo/list").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.undo = res.data;
        renderUndoPanel();
        renderCockpitStream();
        var badge = $("previewBadge");
        if (badge) {
          var hasUndo = res.data.isGitRepo && Array.isArray(res.data.commits) && res.data.commits.length > 0;
          var prevCount = (state.wbState && Array.isArray(state.wbState.previews)) ? state.wbState.previews.length : 0;
          var count = prevCount || (hasUndo ? 1 : 0);
          badge.textContent = String(count);
          badge.classList.toggle("visible", count > 0);
        }
      }
    });
  }

  function refreshWorkbenchState() {
    return Promise.all([
      fetchJson(API + "/state"),
      fetchJson(API + "/capabilities")
    ]).then(function (results) {
      var stRes = results[0];
      var capRes = results[1];
      if (stRes.ok && stRes.data) {
        state.wbState = stRes.data;
        renderPendingGroup();
      }
      if (capRes.ok && capRes.data) {
        state.capabilities = capRes.data;
        renderMembersFooter();
      }
    });
  }

  /* ===== Composer: Typing, Drag-Drop & Ctrl+V Paste ===== */
  function addAttachment(name, type, size) {
    if (!name) return;
    state.attachments.push({
      id: "att-" + Date.now() + "-" + Math.random().toString(36).slice(2, 6),
      name: name,
      type: type || "file",
      size: size || 0
    });
    renderAttachments();
  }

  function renderAttachments() {
    var box = $("composerAttachments");
    if (!box) return;
    if (!state.attachments.length) {
      box.classList.remove("has-items");
      box.innerHTML = "";
      return;
    }
    box.classList.add("has-items");
    box.innerHTML = state.attachments.map(function (a) {
      return '<span class="att-chip">' +
        SVG.file +
        '<span class="att-chip-name">' + escapeHtml(a.name) + '</span>' +
        '<button type="button" class="att-chip-rm" data-rm-att="' + escapeHtml(a.id) + '" title="移除">' + SVG.close + '</button>' +
      '</span>';
    }).join("");
  }

  function sendPrompt(rawText) {
    var input = $("desktopInput");
    var text = typeof rawText === "string" ? rawText.trim() : (input ? input.value.trim() : "");
    var atts = state.attachments.slice();
    if (!text && atts.length === 0) return;
    if (!text && atts.length > 0) {
      text = "请帮我处理刚投喂的 " + atts.map(function (a) { return a.name; }).join("、");
    }
    if (input && typeof rawText !== "string") input.value = "";
    state.attachments = [];
    renderAttachments();

    if (state.mode !== "cockpit") {
      setMode("cockpit");
      if (!isNarrowViewport()) setSidebarOpen(true);
    }

    var topic = getActiveTopic();
    if (!topic) {
      topic = {
        id: "t-" + Date.now(),
        title: text.slice(0, 22),
        updatedAt: new Date().toISOString(),
        messages: []
      };
      state.topics.unshift(topic);
      state.activeTopicId = topic.id;
    } else {
      topic.updatedAt = new Date().toISOString();
    }

    topic.messages.push({
      id: "u-" + Date.now(),
      role: "user",
      text: text,
      attachments: atts,
      at: new Date().toISOString()
    });
    saveLocalTopics();
    renderSidebarTopics();
    updateTopbarTitle();

    state.localRunning = true;
    state.localTaskSummary = text.slice(0, 24);
    renderLiveBar();
    renderCockpitStream();
    scrollStageToBottom();

    // Dispatch to central daemon tool/remote command seam if available
    var matchedRefs = findRelevantMemories(text);
    fetchJson(API + "/tool", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "wb_remote",
        args: { action: "command", text: text },
        actor: "cockpit-ui"
      })
    }).then(function (res) {
      state.localRunning = false;
      state.localTaskSummary = "";
      var replyText = "";
      if (res.ok && res.data && res.data.ok && res.data.data) {
        var d = res.data.data;
        replyText = typeof d === "string"
          ? d
          : (d.reply || d.message || d.summary || "已将指令送达本地外骨骼中枢处理，稍后成果会自动同步到主幕与右侧预览画板。");
      } else {
        replyText = "已收到你的指令并记录在本话题中。当前为独立指挥面模式，连入反重力或 DSH 宿主后将直接驱动智能体执行并实时回传成品。";
      }
      topic.messages.push({
        id: "a-" + Date.now(),
        role: "assistant",
        text: replyText,
        memoryRefs: matchedRefs,
        refsOpen: false,
        at: new Date().toISOString()
      });
      topic.updatedAt = new Date().toISOString();
      saveLocalTopics();
      renderLiveBar();
      renderCockpitStream();
      scrollStageToBottom();
      refreshVitals(false);
      refreshUndoList();
    });
  }

  function findRelevantMemories(text) {
    var active = state.memories.filter(function (m) { return !m.stale; });
    if (!active.length) return [];
    var lower = String(text || "").toLowerCase();
    var hits = active.filter(function (m) {
      var words = m.text.toLowerCase().split(/[\\s,，。、：:；;]+/).filter(function (w) { return w.length >= 2; });
      for (var i = 0; i < words.length; i += 1) {
        if (lower.indexOf(words[i]) >= 0) return true;
      }
      return false;
    });
    return hits.slice(0, 3).map(function (m) {
      return { id: m.id, title: m.title, text: m.text, label: m.label, stale: m.stale };
    });
  }

  function scrollStageToBottom() {
    var sc = $("stageScroll");
    if (sc) sc.scrollTop = sc.scrollHeight;
  }

  /* ===== On-Demand Classic Workbench Host Shim (DSH-compatible) ===== */
  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var s = document.createElement("script");
      s.src = src;
      s.async = false;
      s.onload = function () { resolve(src); };
      s.onerror = function () { reject(new Error("加载脚本失败: " + src)); };
      document.head.appendChild(s);
    });
  }

  function mountReactEl(container, element, existingRoot) {
    if (!container || !window.ReactDOM) return null;
    if (typeof window.ReactDOM.createRoot === "function") {
      var root = existingRoot || window.ReactDOM.createRoot(container);
      root.render(element);
      return root;
    }
    window.ReactDOM.render(element, container);
    return {
      render: function (el) { window.ReactDOM.render(el, container); },
      unmount: function () {
        if (typeof window.ReactDOM.unmountComponentAtNode === "function") {
          window.ReactDOM.unmountComponentAtNode(container);
        }
      }
    };
  }

  function createClassicHostShim() {
    var currentSessionId = "standalone";
    var sessionSubs = [];
    var mountedSubs = [];
    var openTabsSubs = [];
    var registeredTabs = [];
    var slotEntries = {};
    var openTabs = [];
    var expanded = true;
    var activeKind = null;
    var paneRoot = null;
    var paneMountedKind = "";
    var dockRoot = null;
    var overlayRoot = null;

    function emit(list, arg) {
      list.slice().forEach(function (fn) { try { fn(arg); } catch (e) {} });
    }
    function findTabSpec(kindOrId) {
      for (var i = 0; i < registeredTabs.length; i += 1) {
        var t = registeredTabs[i];
        if (t && (t.kind === kindOrId || t.id === kindOrId)) return t;
      }
      return null;
    }
    function findSlotComponent(slotName, tabSpec) {
      var list = slotEntries[slotName] || [];
      if (tabSpec) {
        for (var i = 0; i < list.length; i += 1) {
          var m = list[i] && list[i].meta ? list[i].meta : {};
          if (m.key === tabSpec.id || m.id === tabSpec.id || m.kind === tabSpec.kind) return list[i].comp;
        }
      }
      return list.length ? list[0].comp : null;
    }
    function renderPane() {
      var mountEl = $("exo-sidebar-mount");
      if (!mountEl || !window.React || !window.ReactDOM) return;
      var target = null;
      for (var i = 0; i < openTabs.length; i += 1) {
        if (openTabs[i].kind === activeKind) { target = openTabs[i]; break; }
      }
      if (!target && openTabs.length > 0) target = openTabs[0];
      if (!target && registeredTabs.length > 0) {
        target = { id: registeredTabs[0].id, kind: registeredTabs[0].kind, spec: registeredTabs[0] };
        openTabs.push(target);
        activeKind = target.kind;
      }
      if (!target) return;
      var Comp = findSlotComponent("sidebar.right.pane.tab", target.spec);
      if (!Comp) return;
      if (!paneRoot || paneMountedKind !== target.kind) {
        paneRoot = mountReactEl(mountEl, window.React.createElement(Comp, { sessionId: currentSessionId, tab: target }), paneRoot);
        paneMountedKind = target.kind;
      }
    }
    function renderDock() {
      var dockEl = $("exo-input-dock-mount");
      var Comp = findSlotComponent("conversation.input.dock");
      if (!dockEl || !Comp || !window.React || !window.ReactDOM) return;
      dockRoot = mountReactEl(dockEl, window.React.createElement(Comp, { sessionId: currentSessionId }), dockRoot);
    }
    function renderOverlay() {
      var overlayEl = $("exo-overlay-mount");
      var Comp = findSlotComponent("shell.overlay");
      if (!overlayEl || !Comp || !window.React || !window.ReactDOM) return;
      overlayRoot = mountReactEl(overlayEl, window.React.createElement(Comp), overlayRoot);
    }

    var sidebarRightTabs = {
      register: function (spec) {
        if (!spec || !spec.id) return function () {};
        registeredTabs = registeredTabs.filter(function (x) { return x.id !== spec.id; });
        registeredTabs.push(spec);
        renderPane();
        return function () { registeredTabs = registeredTabs.filter(function (x) { return x.id !== spec.id; }); };
      }
    };
    var sidebarRight = {
      mounted: {
        getSnapshot: function () { return currentSessionId; },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          mountedSubs.push(fn);
          return function () { mountedSubs = mountedSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      openTabs: {
        getSnapshot: function () { return openTabs.slice(); },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          openTabsSubs.push(fn);
          return function () { openTabsSubs = openTabsSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      isExpanded: function () { return !!expanded; },
      active: function () {
        if (!expanded || !activeKind) return null;
        for (var i = 0; i < openTabs.length; i += 1) {
          if (openTabs[i].kind === activeKind) return { id: openTabs[i].id, kind: openTabs[i].kind };
        }
        return null;
      },
      openTabIn: function (sessionId, kindOrId) {
        if (sessionId && typeof sessionId === "string" && sessionId.trim()) currentSessionId = sessionId.trim();
        var spec = findTabSpec(kindOrId);
        if (!spec) return false;
        if (!openTabs.some(function (t) { return t.kind === spec.kind; })) {
          openTabs.push({ id: spec.id, kind: spec.kind, spec: spec });
        }
        expanded = true;
        activeKind = spec.kind;
        renderPane();
        emit(mountedSubs, currentSessionId);
        emit(openTabsSubs, openTabs.slice());
        return true;
      },
      openTab: function (kindOrId) { return sidebarRight.openTabIn(currentSessionId, kindOrId); },
      toggleExpanded: function () { expanded = true; renderPane(); return expanded; },
      setExpanded: function (flag) { expanded = !!flag; renderPane(); return expanded; }
    };
    var slots = {
      register: function (meta, comp) {
        var name = meta && meta.name ? String(meta.name) : "";
        if (!name || !comp) return function () {};
        slotEntries[name] = (slotEntries[name] || []).filter(function (x) {
          return !(meta.id && x.meta && x.meta.id === meta.id) && !(meta.key && x.meta && x.meta.key === meta.key);
        });
        slotEntries[name].push({ meta: meta, comp: comp });
        if (name === "sidebar.right.pane.tab") renderPane();
        if (name === "conversation.input.dock") renderDock();
        if (name === "shell.overlay") renderOverlay();
        return function () {
          slotEntries[name] = (slotEntries[name] || []).filter(function (x) { return x.comp !== comp; });
        };
      },
      inject: function (_slotName, fnOrComp) {
        return typeof fnOrComp === "function" ? fnOrComp() : function () {};
      }
    };
    var sessionsSvc = {
      get activeSessionId() { return currentSessionId; },
      list: {
        getSnapshot: function () {
          var byId = {};
          byId[currentSessionId] = { id: currentSessionId, retainedBy: { mainView: 1 } };
          return { activeSessionId: currentSessionId, byId: byId };
        },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          sessionSubs.push(fn);
          return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      subscribe: function (fn) {
        if (typeof fn !== "function") return function () {};
        sessionSubs.push(fn);
        return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
      },
      openSession: function (sid) {
        if (!sid) return false;
        currentSessionId = String(sid).trim();
        emit(sessionSubs, { activeSessionId: currentSessionId, sessionId: currentSessionId });
        return true;
      }
    };
    var uiWorkspaceSvc = {
      get activeSessionId() { return currentSessionId; },
      navigation: {
        getSnapshot: function () { return { sessionId: currentSessionId, activeSessionId: currentSessionId }; },
        subscribe: function (fn) {
          if (typeof fn !== "function") return function () {};
          sessionSubs.push(fn);
          return function () { sessionSubs = sessionSubs.filter(function (x) { return x !== fn; }); };
        }
      },
      openSession: function (sid) { return sessionsSvc.openSession(sid); }
    };
    function hostGet(name) {
      if (name === "slots") return slots;
      if (name === "sidebarRight") return sidebarRight;
      if (name === "sidebarRightTabs") return sidebarRightTabs;
      if (name === "sessions") return sessionsSvc;
      if (name === "uiWorkspace") return uiWorkspaceSvc;
      return null;
    }
    return {
      ctx: {
        slots: slots,
        sidebarRight: sidebarRight,
        sidebarRightTabs: sidebarRightTabs,
        get: hostGet,
        inject: function (_deps, fn) {
          if (typeof fn !== "function") return;
          return fn({ slots: slots, sidebarRight: sidebarRight, sidebarRightTabs: sidebarRightTabs, get: hostGet, effect: function () {} });
        }
      },
      sidebarRight: sidebarRight,
      sidebarRightTabs: sidebarRightTabs,
      renderAll: function () { renderOverlay(); renderDock(); renderPane(); }
    };
  }

  function openClassicWorkbench() {
    closeModal("settingsModal");
    var shell = $("classicShell");
    if (shell) shell.classList.add("open");
    if (state.classicLoaded || state.classicLoading) return;
    state.classicLoading = true;
    var host = createClassicHostShim();
    window.__EXOSKELETON_HOST__ = host;
    window.__ModuleLoader__ = { load: function (reg) { window.__EXOSKELETON_MOD_REG__ = reg; } };
    loadScript("/vendor/react.production.min.js")
      .then(function () { return loadScript("/vendor/react-dom.production.min.js"); })
      .then(function () { return loadScript(CLIENT_BUNDLE_URL); })
      .then(function () {
        var reg = window.__EXOSKELETON_MOD_REG__;
        if (!reg || typeof reg.factory !== "function") throw new Error("未找到经典工作台前端入口");
        var mod = reg.factory(function (id) {
          if (id === "react") return window.React;
          if (id === "react-dom") return window.ReactDOM;
          return null;
        });
        window.__EXOSKELETON_MOD__ = mod;
        mod.apply(host.ctx);
        host.sidebarRight.openTabIn("standalone", "dsh-workbench-v2");
        host.renderAll();
        if (mod.__internals && typeof mod.__internals.loadState === "function") mod.__internals.loadState();
        state.classicLoaded = true;
        state.classicLoading = false;
      })
      .catch(function (err) {
        state.classicLoading = false;
        var box = $("exo-boot-state");
        if (box) box.textContent = "经典工作台加载失败：" + String((err && err.message) || err);
      });
  }

  function closeClassicWorkbench() {
    var shell = $("classicShell");
    if (shell) shell.classList.remove("open");
  }

  /* ===== Modals ===== */
  function openModal(id) {
    var el = $(id);
    if (el) el.classList.add("open");
  }
  function closeModal(id) {
    var el = $(id);
    if (el) el.classList.remove("open");
  }

  /* ===== Event Wiring ===== */
  function bindEvents() {
    if ($("btnNewTopic")) {
      $("btnNewTopic").addEventListener("click", function () {
        state.activeTopicId = null;
        setMode("onboarding", { autoCollapseSidebar: false });
        renderSidebarTopics();
        showToast("已新建话题");
      });
    }
    if ($("collapseSidebarBtn")) $("collapseSidebarBtn").addEventListener("click", function () { setSidebarOpen(false); });
    if ($("expandSidebarBtn")) $("expandSidebarBtn").addEventListener("click", function () { setSidebarOpen(true); });
    if ($("drawerScrim")) $("drawerScrim").addEventListener("click", function () { setSidebarOpen(false); });

    if ($("sideSearch")) {
      $("sideSearch").addEventListener("input", function (ev) {
        var val = ev.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () { performSidebarSearch(val); }, 180);
      });
    }

    if ($("sidebarThemeBtn")) $("sidebarThemeBtn").addEventListener("click", toggleTheme);
    if ($("membersBtn")) $("membersBtn").addEventListener("click", function () { openModal("pairModal"); });
    if ($("settingsBtn")) $("settingsBtn").addEventListener("click", function () { openModal("settingsModal"); });

    if ($("topMonitorBtn")) $("topMonitorBtn").addEventListener("click", function () { toggleRightPanel("monitor"); });
    if ($("topPreviewBtn")) $("topPreviewBtn").addEventListener("click", function () { toggleRightPanel("preview"); });
    if ($("closeRightBtn")) $("closeRightBtn").addEventListener("click", function () { setRightPanel("closed"); });
    if ($("probeBtn")) $("probeBtn").addEventListener("click", function () { runRealProbe(false); });

    var rtabs = document.querySelectorAll(".right-tab");
    for (var i = 0; i < rtabs.length; i += 1) {
      rtabs[i].addEventListener("click", function (ev) {
        setRightPanel(ev.currentTarget.getAttribute("data-rtab"));
      });
    }

    var filterBtns = document.querySelectorAll("#memFilterRow .filter-chip");
    for (var f = 0; f < filterBtns.length; f += 1) {
      filterBtns[f].addEventListener("click", function (ev) {
        state.memFilter = ev.currentTarget.getAttribute("data-cat") || "all";
        for (var k = 0; k < filterBtns.length; k += 1) {
          filterBtns[k].classList.toggle("active", filterBtns[k] === ev.currentTarget);
        }
        renderCabinet();
      });
    }
    if ($("memSearch")) $("memSearch").addEventListener("input", renderCabinet);

    if ($("tokenDetailToggle")) {
      $("tokenDetailToggle").addEventListener("click", function () {
        var d = $("tokenDetail");
        var a = $("tokenDetArrow");
        if (!d) return;
        var open = d.classList.toggle("open");
        if (a) a.style.transform = open ? "rotate(90deg)" : "rotate(0deg)";
      });
    }

    // Top stop & live bar nudge/stop
    function stopTasks() {
      state.localRunning = false;
      state.localTaskSummary = "";
      renderLiveBar();
      showToast("已请求暂停当前任务");
    }
    if ($("topStopBtn")) $("topStopBtn").addEventListener("click", stopTasks);
    if ($("liveStopBtn")) $("liveStopBtn").addEventListener("click", stopTasks);
    if ($("liveNudgeBtn")) {
      $("liveNudgeBtn").addEventListener("click", function () {
        var box = $("nudgeBox");
        if (!box) return;
        var open = box.classList.toggle("open");
        if (open && $("nudgeInput")) $("nudgeInput").focus();
      });
    }
    if ($("applyNudgeBtn")) {
      $("applyNudgeBtn").addEventListener("click", function () {
        var inp = $("nudgeInput");
        var val = inp ? inp.value.trim() : "";
        if (!val) return;
        inp.value = "";
        if ($("nudgeBox")) $("nudgeBox").classList.remove("open");
        sendPrompt("轻拍调整：" + val);
      });
    }
    if ($("nudgeInput")) {
      $("nudgeInput").addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") $("applyNudgeBtn").click();
      });
    }

    // Preview toolbar
    if ($("previewApproveBtn")) {
      $("previewApproveBtn").addEventListener("click", function () {
        if ($("previewStatusPill")) $("previewStatusPill").textContent = "已定稿";
        showToast("已确认定稿");
      });
    }
    if ($("previewFeedbackBtn")) {
      $("previewFeedbackBtn").addEventListener("click", function () {
        var box = $("feedbackBox");
        if (!box) return;
        var open = box.classList.toggle("open");
        if (open && $("feedbackInput")) $("feedbackInput").focus();
      });
    }
    if ($("cancelFeedbackBtn")) {
      $("cancelFeedbackBtn").addEventListener("click", function () {
        if ($("feedbackBox")) $("feedbackBox").classList.remove("open");
      });
    }
    if ($("submitFeedbackBtn")) {
      $("submitFeedbackBtn").addEventListener("click", function () {
        var inp = $("feedbackInput");
        var val = inp ? inp.value.trim() : "";
        if (!val) return;
        inp.value = "";
        if ($("feedbackBox")) $("feedbackBox").classList.remove("open");
        sendPrompt("修改意见：" + val);
      });
    }
    if ($("previewRevertBtn")) {
      $("previewRevertBtn").addEventListener("click", function () { executeRevert(""); });
    }
    if ($("previewPopoutBtn")) {
      $("previewPopoutBtn").addEventListener("click", function () {
        window.open(API + "/preview", "_blank", "noopener");
      });
    }

    // Onboarding actions
    if ($("connectDiscoveredBtn")) {
      $("connectDiscoveredBtn").addEventListener("click", function () {
        setMode("cockpit");
        if (!isNarrowViewport()) setSidebarOpen(true);
        setRightPanel("monitor");
        showToast("已切换到指挥面并打开实时监控");
      });
    }
    if ($("skipOnboardingBtn")) {
      $("skipOnboardingBtn").addEventListener("click", function () {
        setMode("cockpit");
        if (!isNarrowViewport()) setSidebarOpen(true);
      });
    }

    // Composer typing, file pick, drag-drop, Ctrl+V paste
    if ($("sendBtn")) $("sendBtn").addEventListener("click", function () { sendPrompt(); });
    if ($("desktopInput")) {
      $("desktopInput").addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey) {
          ev.preventDefault();
          sendPrompt();
        }
      });
    }
    if ($("attachFileBtn") && $("hiddenFileInput")) {
      $("attachFileBtn").addEventListener("click", function () { $("hiddenFileInput").click(); });
      $("hiddenFileInput").addEventListener("change", function (ev) {
        var files = ev.target.files || [];
        for (var idx = 0; idx < files.length; idx += 1) {
          addAttachment(files[idx].name, files[idx].type, files[idx].size);
        }
        ev.target.value = "";
      });
    }

    var centerPane = $("centerPane");
    if (centerPane) {
      centerPane.addEventListener("dragover", function (ev) {
        ev.preventDefault();
        centerPane.classList.add("drag-over");
      });
      centerPane.addEventListener("dragleave", function (ev) {
        if (ev.target === centerPane) centerPane.classList.remove("drag-over");
      });
      centerPane.addEventListener("drop", function (ev) {
        ev.preventDefault();
        centerPane.classList.remove("drag-over");
        var files = (ev.dataTransfer && ev.dataTransfer.files) || [];
        for (var idx = 0; idx < files.length; idx += 1) {
          addAttachment(files[idx].name, files[idx].type, files[idx].size);
        }
        if (files.length > 0) showToast("已添加 " + files.length + " 个文件到投喂区");
      });
    }

    document.addEventListener("paste", function (ev) {
      var items = (ev.clipboardData && ev.clipboardData.items) || [];
      var added = 0;
      for (var idx = 0; idx < items.length; idx += 1) {
        var it = items[idx];
        if (it.kind === "file") {
          var f = it.getAsFile();
          if (f) {
            var fname = f.name || ("剪贴板截图_" + formatTime(new Date().toISOString()).replace(/:/g, "") + ".png");
            addAttachment(fname, f.type || "image/png", f.size || 0);
            added += 1;
          }
        }
      }
      if (added > 0) showToast("已粘贴 " + added + " 项截图/文件");
    });

    // Settings modal & Advanced toggles
    if ($("modalThemeRow")) $("modalThemeRow").addEventListener("click", toggleTheme);
    if ($("advAccordionBtn")) {
      $("advAccordionBtn").addEventListener("click", function () {
        var p = $("advPanel");
        var ch = $("advChevron");
        if (!p) return;
        var open = p.classList.toggle("open");
        if (ch) ch.style.transform = open ? "rotate(180deg)" : "rotate(0deg)";
      });
    }
    if ($("advPortToggle")) {
      $("advPortToggle").addEventListener("click", function () {
        state.advancedPorts = !state.advancedPorts;
        savePrefs();
        applyAdvancedPrefs();
      });
    }
    if ($("swarmToggle")) {
      $("swarmToggle").addEventListener("click", function () {
        state.showSwarm = !state.showSwarm;
        savePrefs();
        applyAdvancedPrefs();
      });
    }
    if ($("openClassicBtn")) $("openClassicBtn").addEventListener("click", openClassicWorkbench);
    if ($("backToCockpitBtn")) $("backToCockpitBtn").addEventListener("click", closeClassicWorkbench);

    // Delegated clicks for dynamic elements
    document.addEventListener("click", function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;

      var closeM = target.closest("[data-close-modal]");
      if (closeM) {
        closeModal(closeM.getAttribute("data-close-modal"));
        return;
      }
      if (target.classList.contains("modal-backdrop")) {
        target.classList.remove("open");
        return;
      }

      var rmAtt = target.closest("[data-rm-att]");
      if (rmAtt) {
        var attId = rmAtt.getAttribute("data-rm-att");
        state.attachments = state.attachments.filter(function (a) { return a.id !== attId; });
        renderAttachments();
        return;
      }

      var cabBtn = target.closest("[data-open-cabinet]");
      if (cabBtn) {
        state.memFilter = cabBtn.getAttribute("data-open-cabinet") || "all";
        var fbs = document.querySelectorAll("#memFilterRow .filter-chip");
        for (var idx = 0; idx < fbs.length; idx += 1) {
          fbs[idx].classList.toggle("active", fbs[idx].getAttribute("data-cat") === state.memFilter);
        }
        setRightPanel("memory");
        return;
      }

      var topicBtn = target.closest("[data-topic-id]");
      if (topicBtn) {
        state.activeTopicId = topicBtn.getAttribute("data-topic-id");
        setMode("cockpit");
        renderSidebarTopics();
        renderCockpitStream();
        if (isNarrowViewport()) setSidebarOpen(false);
        return;
      }

      var hitBtn = target.closest("[data-hit-kind]");
      if (hitBtn) {
        var kind = hitBtn.getAttribute("data-hit-kind");
        var hid = hitBtn.getAttribute("data-hit-id");
        if (kind === "topic") {
          state.activeTopicId = hid;
          setMode("cockpit");
          renderSidebarTopics();
          renderCockpitStream();
        } else {
          if ($("memSearch")) $("memSearch").value = state.searchQuery;
          setRightPanel("memory");
        }
        return;
      }

      var dRow = target.closest(".discovery-row");
      if (dRow) {
        dRow.classList.toggle("checked");
        return;
      }

      var starter = target.closest("[data-starter-prompt]");
      if (starter) {
        sendPrompt(starter.getAttribute("data-starter-prompt") || "");
        return;
      }

      var refToggle = target.closest("[data-toggle-refs]");
      if (refToggle) {
        var mid = refToggle.getAttribute("data-toggle-refs");
        var box = $("refs_" + mid);
        if (box) box.classList.toggle("open");
        return;
      }

      var staleBtn = target.closest("[data-mark-stale]");
      if (staleBtn) {
        markMemoryStale(staleBtn.getAttribute("data-mark-stale"));
        return;
      }

      var revBtn = target.closest("[data-revert-hash]");
      if (revBtn) {
        executeRevert(revBtn.getAttribute("data-revert-hash"));
        return;
      }

      var actBtn = target.closest("[data-action]");
      if (actBtn) {
        var act = actBtn.getAttribute("data-action");
        if (act === "approve-deliverable") {
          showToast("已确认定稿");
        } else if (act === "feedback-deliverable") {
          setRightPanel("preview");
          if ($("feedbackBox")) $("feedbackBox").classList.add("open");
          if ($("feedbackInput")) $("feedbackInput").focus();
        } else if (act === "open-preview") {
          setRightPanel("preview");
        }
        return;
      }

      var swarmOpt = target.closest(".swarm-opt");
      if (swarmOpt) {
        state.swarmMode = swarmOpt.getAttribute("data-swarm") || "single";
        var allS = document.querySelectorAll(".swarm-opt");
        for (var s = 0; s < allS.length; s += 1) allS[s].classList.toggle("active", allS[s] === swarmOpt);
        showToast(state.swarmMode === "multi" ? "已切换为多兵协作" : "已切换为单兵直办");
      }
    });

    // Follow OS theme changes when user has not explicitly overridden
    try {
      var mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
      if (mq && typeof mq.addEventListener === "function") {
        mq.addEventListener("change", function (ev) {
          var saved = "";
          try { saved = window.localStorage.getItem(THEME_KEY) || ""; } catch (e) {}
          if (saved !== "dark" && saved !== "light") {
            applyTheme(ev.matches ? "dark" : "light", false);
          }
        });
      }
    } catch (e) {}
  }

  /* ===== SSE Live Updates ===== */
  function connectSse() {
    if (typeof EventSource !== "function") return;
    try {
      var es = new EventSource(API + "/events");
      es.addEventListener("shell.updated", function () {
        refreshWorkbenchState();
        refreshVitals(false);
        refreshOnboarding();
      });
      es.addEventListener("state.changed", function () {
        refreshWorkbenchState();
        refreshVitals(false);
      });
      window.addEventListener("beforeunload", function () {
        try { es.close(); } catch (e) {}
      });
    } catch (e) {}
  }

  /* ===== Bootstrap ===== */
  function init() {
    loadPrefs();
    state.topics = loadLocalTopics();
    if (state.topics.length > 0) state.activeTopicId = state.topics[0].id;

    var params = new URLSearchParams(window.location.search || "");
    var qTheme = params.get("theme");
    if (qTheme === "dark" || qTheme === "light") applyTheme(qTheme, false);
    else applyTheme(state.theme, false);

    if (params.get("advanced") === "1") state.advancedPorts = true;
    applyAdvancedPrefs();

    bindEvents();
    renderPendingGroup();
    renderSidebarMemories();
    renderSidebarTopics();
    renderMembersFooter();
    renderCockpitStream();

    if (params.get("view") === "classic") {
      openClassicWorkbench();
    }

    var qMode = params.get("mode");
    var qPanel = params.get("panel");
    var qSidebar = params.get("sidebar");

    Promise.all([
      refreshVitals(true),
      refreshWorkbenchState(),
      refreshOnboarding(),
      refreshMemoryCards(),
      refreshUndoList()
    ]).then(function () {
      var hasShells = Boolean(
        (state.vitals && state.vitals.connectedShells && state.vitals.connectedShells.length > 0) ||
        (state.capabilities && state.capabilities.connectedShells && state.capabilities.connectedShells.length > 0)
      );
      var hasActiveTasks = Boolean(state.vitals && state.vitals.activeTasksCount > 0);
      var hasTopics = state.topics.length > 0;
      var autoOnboarding = !hasShells && !hasActiveTasks && !hasTopics;

      if (qMode === "onboarding" || (!qMode && autoOnboarding)) {
        setMode("onboarding", { autoCollapseSidebar: qSidebar !== "open" });
      } else {
        setMode("cockpit");
        setSidebarOpen(qSidebar === "closed" ? false : !isNarrowViewport());
      }

      if (qPanel === "monitor" || qPanel === "preview" || qPanel === "memory" || qPanel === "closed") {
        setRightPanel(qPanel);
      } else {
        setRightPanel("closed");
      }
    });

    connectSse();
    pollTimer = setInterval(function () {
      if (!document.hidden) refreshVitals(false);
    }, 15000);
    window.addEventListener("beforeunload", function () {
      if (pollTimer) clearInterval(pollTimer);
    });
  }

  init();
})();`;
}
