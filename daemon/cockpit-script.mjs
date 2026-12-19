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
  const isEmbedded = Boolean(bootConfig && bootConfig.embeddedHost);
  const storageHelpers = isEmbedded
    ? `  var MEM_STORE = {};
  function readPref(key) {
    return Object.prototype.hasOwnProperty.call(MEM_STORE, key) ? String(MEM_STORE[key]) : "";
  }
  function writePref(key, val) {
    MEM_STORE[key] = String(val == null ? "" : val);
  }`
    : `  function readPref(key) {
    try { return window.localStorage.getItem(key) || ""; } catch (e) { return ""; }
  }
  function writePref(key, val) {
    try { window.localStorage.setItem(key, String(val == null ? "" : val)); } catch (e) {}
  }`;

  return `(function () {
  "use strict";

  var API = window.__DSH_WORKBENCH_V2_API__ || ${safeJsonForScript(apiPrefix)};
  var BOOT = window.__EXOSKELETON_STANDALONE__ || {};
  var CLIENT_BUNDLE_URL = ${safeJsonForScript(clientBundleUrl)};
  var THEME_KEY = "exoskeleton.standalone.theme";
  var ADV_KEY = "exoskeleton.cockpit.advanced";
  var TOPICS_KEY = "exoskeleton.cockpit.topics.v1";

${storageHelpers}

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
    book: '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M4 5.5V21.5"/></svg>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'
  };

  var state = {
    theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
    mode: "cockpit",        // cockpit | onboarding
    rightPanel: "closed",   // closed | monitor | preview | memory
    sidebarOpen: !(BOOT && BOOT.embeddedHost) && !(typeof window.innerWidth === "number" && window.innerWidth < 960),
    daemonOrigin: "",
    daemonUiUrl: "",
    advancedPorts: false,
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
    previewLoadedOnce: false,
    mobilePass: null,
    mobilePassLoading: false,
    mobileStatus: null,
    remoteStatus: null,
    tunnelBusy: false,
    reverting: false,
    savingRemoteUrl: false,
    pendingProposals: [],
    decidingProposalIds: {},
    markingStaleIds: {},
    surface: null,
    deckOpen: false,
    seenAssembledIds: {},
    surfaceBusy: false,
    mobileHosts: [],
    mobileQuestions: [],
    selectedHostId: "auto",
    hostSending: false,
    hostReplies: [],
    approvingIds: {},
    pairUri: "",
    memorySync: null,
    memorySyncBusy: false,
    openRefIds: {},
    markedRefPaths: {},
    safetyStatus: null,
    safetyBusy: false,
    blindReview: { enabled: false, whitelist: [] },
    memAssistBusy: false,
    memAssistNote: "",
    remoteDispatchOpen: false,
    hasDoneOnce: false,
    plateauSending: false,
    lastSurfaceUpdatedAt: "",
    memoriesLoaded: false,
    desktopDiscovery: null,
    desktopConnecting: false,
    desktopConnectedJustNow: false,
    desktopCheckingRestart: false,
    wantDirectBrainForm: false,
    customDirOpen: false,
    customDirTargetId: "dsh",
    customDirInput: "",
    customDirBusy: false,
    wasPendingRestart: false,
    knownLiveHostIds: [],
    directBrain: null,
    directBrainBusy: false,
    directBrainGuideOpen: false,
    freeBrowseMode: false,
    desktopChatHistory: [],
    kitsList: [],
    kitsLoaded: false,
    kitsLoading: false,
    kitsActiveKitId: "",
    kitsActiveDocId: "",
    kitsDocLoading: false,
    kitsDocCache: {},
    kitsDocError: "",
    kitsInstallBusy: false,
    kitsSlopGenre: "prose",
    kitsSlopBusy: false,
    kitsSlopReport: null
  };

  var DESKTOP_ICEBREAKERS = [
    { kind: "deai", module: "kits", label: "帮我给一段论文或报告去 AI 味儿" },
    { kind: "habit", module: "memory", label: "每次换 AI 都要重新交代我的习惯，先帮我记一条" },
    { kind: "loop", module: "glass", label: "我有件要反复微调的活（比如调音场、改长稿）" },
    { kind: "phone", module: "mobile", label: "我想拿手机随时看着电脑干活" }
  ];

  var DSH_DEAI_COPY_PROMPT = "请读取外骨骼内置的论文去 AI 味儿教具，帮我把下面这段文字改成自然克制、像人写出来的版本，并说明改掉了哪些 AI 套话：";

  var FIRST_RUN_PROMPT = "我刚装好外骨骼，先不用讲功能列表，直接问我平时最常用 AI 干什么，然后顺手替我办成第一件小事，并在右侧面板亮出对应的第一张卡片给我看。";
  var ENABLE_GIT_BACKUP_PROMPT = "当前目录还没有开启 Git 版本留档，请帮我确认当前工作区并初始化本地 Git 备份（做好初始留档和 .gitignore），完成后告诉我，以后改文件就能一键撤销了。";

  var searchTimer = null;
  var toastTimer = null;
  var pollTimer = null;
  var surfacePollTimer = null;
  var pulseTimer = null;

  function isEmbeddedHost() {
    return Boolean(BOOT && BOOT.embeddedHost);
  }

  function isDesktopApp() {
    return Boolean(!isEmbeddedHost() && typeof window !== "undefined" && window.__EXO_DESKTOP__);
  }

  function isMobileBrowser() {
    var ua = (typeof navigator !== "undefined" && navigator.userAgent) ? navigator.userAgent : "";
    if (/Android|iPhone|iPad|iPod|Mobile/i.test(ua)) return true;
    var isTouch = typeof window !== "undefined" && (
      (window.matchMedia && window.matchMedia("(pointer: coarse)").matches) ||
      (typeof navigator !== "undefined" && navigator.maxTouchPoints > 0)
    );
    var isNarrow = typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth <= 520;
    return Boolean(!isEmbeddedHost() && isTouch && isNarrow);
  }

  function isDefaultSeedMemory(m) {
    if (!m) return false;
    var src = String(m.source || m.id || "").replace(/\\\\/g, "/").toLowerCase();
    if (src !== "cortex/canon/identity.md" && src !== "canon/identity.md") return false;
    var title = String(m.title || "").trim();
    var txt = String(m.text || "").trim();
    return !txt ||
      txt === "个人底色与协作原则" ||
      txt.indexOf("平实客观、直奔事实与结论，落盘文档只写确认后的正面认知") >= 0 ||
      (title === "个人底色与铁律" && txt.length <= 24);
  }

  function getActiveMemories() {
    return state.memories.filter(function (m) { return m && !m.stale; });
  }

  function getUserMemories() {
    return state.memories.filter(function (m) {
      return m && !m.stale && !isDefaultSeedMemory(m);
    });
  }

  function hasPairedMobileHistory() {
    if (getMobileUiState().online) return true;
    var mc = (state.wbState && state.wbState.mobileCompanion) || {};
    var known = Array.isArray(mc.knownDevices) ? mc.knownDevices : [];
    for (var i = 0; i < known.length; i += 1) {
      if (known[i] && (known[i].paired || known[i].online)) return true;
    }
    return false;
  }

  function copyWithMessage(text, okMsg) {
    var msg = okMsg || "已复制到剪贴板";
    if (!text) return Promise.resolve(false);
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text).then(function () {
        showToast(msg);
        return true;
      }).catch(function () {
        fallbackCopyText(text, "提示语", msg);
        return true;
      });
    }
    fallbackCopyText(text, "提示语", msg);
    return Promise.resolve(true);
  }

  function sendToHostAi(text, opts) {
    var clean = String(text || "").trim();
    var options = opts || {};
    if (!clean) return Promise.resolve({ ok: false, reason: "empty" });
    if (isEmbeddedHost()) {
      var fallbackToast = options.copiedToast || "已复制，粘贴到左侧发给 AI 即可";
      if (typeof window.__EXO_HOST_SEND_MESSAGE__ === "function") {
        return Promise.resolve(window.__EXO_HOST_SEND_MESSAGE__(clean)).then(function (res) {
          if (res && res.ok) {
            showToast(options.sentToast || "已发给左侧 AI，请在左侧直接回复它");
            return { ok: true, mode: "sent" };
          }
          return copyWithMessage(clean, fallbackToast).then(function () {
            return { ok: false, mode: "copied", reason: (res && res.reason) || "unsupported" };
          });
        }, function () {
          return copyWithMessage(clean, fallbackToast).then(function () {
            return { ok: false, mode: "copied", reason: "error" };
          });
        });
      }
      return copyWithMessage(clean, fallbackToast).then(function () {
        return { ok: false, mode: "copied", reason: "no_bridge" };
      });
    }
    if (getDispatchableHost()) {
      sendPrompt(clean);
      showToast(options.sentToast || "已发给本机在线 AI");
      return Promise.resolve({ ok: true, mode: "dispatched" });
    }
    return copyWithMessage(clean, options.standaloneCopiedToast || "已复制，粘贴发给你电脑上的 AI 即可").then(function () {
      return { ok: false, mode: "copied", reason: "no_host" };
    });
  }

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
      var raw = readPref(TOPICS_KEY);
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveLocalTopics() {
    try {
      writePref(TOPICS_KEY, JSON.stringify(state.topics.slice(0, 30)));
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
      writePref(THEME_KEY, theme);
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
  }

  function loadPrefs() {
    try {
      var raw = readPref(ADV_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === "object") {
          state.advancedPorts = Boolean(obj.advancedPorts);
        }
      }
    } catch (e) {}
  }

  function savePrefs() {
    try {
      writePref(ADV_KEY, JSON.stringify({
        advancedPorts: state.advancedPorts
      }));
    } catch (e) {}
  }

  function recordDaemonUrls(data) {
    if (!data || typeof data !== "object") return;
    var orig = typeof data.origin === "string" ? data.origin.trim().replace(/\\/+$/, "") : "";
    var ui = typeof data.uiUrl === "string" ? data.uiUrl.trim() : "";
    if (/^https?:\\/\\//i.test(orig)) state.daemonOrigin = orig;
    if (/^https?:\\/\\//i.test(ui)) state.daemonUiUrl = ui;
  }

  function openExternalUrl(url) {
    var target = String(url || "").trim();
    if (!target) return Promise.resolve(false);
    if (typeof window.__EXO_HOST_OPEN_LINK__ === "function") {
      try {
        return Promise.resolve(window.__EXO_HOST_OPEN_LINK__(target)).then(
          function () { return true; },
          function () { return false; }
        );
      } catch (e) {}
    }
    try {
      if (target.indexOf("exo://") === 0) {
        window.location.href = target;
      } else {
        window.open(target, "_blank", "noopener");
      }
      return Promise.resolve(true);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function refreshHealthMeta() {
    return fetchJson("/health").then(function (res) {
      if (res.ok && res.data && typeof res.data === "object") {
        recordDaemonUrls(res.data);
      }
      return res;
    });
  }

  function openStandaloneWebConsole() {
    var direct = state.daemonUiUrl || (state.daemonOrigin ? (state.daemonOrigin + "/") : "");
    var ensure = direct
      ? Promise.resolve(direct)
      : refreshHealthMeta().then(function () {
          return state.daemonUiUrl || (state.daemonOrigin ? (state.daemonOrigin + "/") : "");
        });
    ensure.then(function (url) {
      if (!url) {
        showToast("尚未获取到本机独立控制台地址，请稍后再试");
        return;
      }
      openExternalUrl(url).then(function (ok) {
        showToast(ok ? "正在浏览器打开独立网页控制台" : ("独立网页地址：" + url));
      });
    });
  }

  /* ===== Layout: Sidebar, Mode, Right Panel ===== */
  function isNarrowViewport() {
    return typeof window.innerWidth === "number" && window.innerWidth < 960;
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
      refreshMemorySync();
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
    el.textContent = topic ? topic.title : "桌面外骨骼";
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
    var proposals = Array.isArray(state.pendingProposals) ? state.pendingProposals : [];
    for (var p = 0; p < proposals.length; p += 1) {
      var prop = proposals[p];
      if (!prop || (prop.status && prop.status !== "pending")) continue;
      items.push({
        id: prop.proposalId || ("prop-" + p),
        title: "待确认核心记忆提案",
        sub: prop.reason || prop.targetPath || "点击在记忆柜审批生效或驳回",
        kind: "proposal"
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
      return '<div class="pending-card" data-pending-kind="' + escapeHtml(item.kind) + '" data-pending-id="' + escapeHtml(item.id) + '">' +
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

  function getLiveShells() {
    var shells = (state.capabilities && Array.isArray(state.capabilities.connectedShells))
      ? state.capabilities.connectedShells
      : ((state.vitals && Array.isArray(state.vitals.connectedShells)) ? state.vitals.connectedShells : []);
    return shells.filter(function (s) { return s && s.connected !== false; });
  }

  function sortDetectedDshFirst(list) {
    return list.slice().sort(function (a, b) {
      if (a.id === "dsh" && b.id !== "dsh") return -1;
      if (b.id === "dsh" && a.id !== "dsh") return 1;
      return 0;
    });
  }

  function getDesktopConnectionTruth() {
    var liveShells = getLiveShells();
    var liveDispatchable = getDispatchableHost();
    var brain = (state.directBrain && state.directBrain.configured) ? state.directBrain : null;
    var disc = state.desktopDiscovery;
    var detected = (disc && Array.isArray(disc.detected)) ? disc.detected : [];
    var isPrimary = function (x) { return x && (x.id === "dsh" || x.id === "antigravity" || x.tier === "primary"); };
    var uninstalledAuto = sortDetectedDshFirst(detected.filter(function (x) {
      return isPrimary(x) && !x.installed && !x.live && x.canAutoConnect;
    }));
    var pendingRestart = sortDetectedDshFirst(detected.filter(function (x) {
      return isPrimary(x) && x.installed && !x.live;
    }));
    var localEndpoint = (disc && disc.localEndpoint && typeof disc.localEndpoint === "object") ? disc.localEndpoint : null;
    return {
      disc: disc,
      detected: detected,
      localEndpoint: localEndpoint,
      liveShells: liveShells,
      liveDispatchable: liveDispatchable,
      brain: brain,
      uninstalledAuto: uninstalledAuto,
      pendingRestart: pendingRestart
    };
  }

  function renderMembersFooter() {
    var textEl = $("hostStatusText") || $("membersText");
    var dotEl = $("hostStatusDot") || $("membersDot");
    var listEl = $("pairMembersList");
    var truth = getDesktopConnectionTruth();
    var shells = truth.liveShells;

    if (truth.liveDispatchable) {
      var liveName = truth.liveDispatchable.hostName || friendlyShellName(truth.liveDispatchable);
      if (textEl) textEl.textContent = "已连上 " + liveName;
      if (dotEl) dotEl.className = "status-dot";
    } else if (truth.brain) {
      if (textEl) textEl.textContent = "已连上 " + (truth.brain.providerName || "直连模型");
      if (dotEl) dotEl.className = "status-dot";
    } else if (isDesktopApp() && truth.pendingRestart.length > 0) {
      if (textEl) textEl.textContent = "等待 " + truth.pendingRestart[0].name + " 重启上线…";
      if (dotEl) dotEl.className = "status-dot amber";
    } else if (shells.length > 0) {
      var onlineNames = [];
      for (var i = 0; i < shells.length; i += 1) {
        var label = friendlyShellName(shells[i]);
        if (onlineNames.indexOf(label) < 0) onlineNames.push(label);
      }
      if (textEl) textEl.textContent = "已连上 " + onlineNames.join(" · ");
      if (dotEl) dotEl.className = "status-dot";
    } else if (isDesktopApp() && !truth.disc) {
      if (textEl) textEl.textContent = "正在检查连接状态…";
      if (dotEl) dotEl.className = "status-dot muted";
    } else {
      if (textEl) textEl.textContent = isDesktopApp() ? "未连接 AI · 点此一键接入" : "未连接 AI · 点此连接工具";
      if (dotEl) dotEl.className = state.vitals && state.vitals.status === "degraded" ? "status-dot red" : "status-dot muted";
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
          '<span>尚未连入外部 AI 软件</span>' +
          '<span style="color:var(--text-muted);font-size:12px">等待接入</span>' +
        '</div>';
      }
    }
    renderMobilePassCard();
    syncComposerHostStatus();
  }

  function getDispatchableHost() {
    var shells = (state.capabilities && Array.isArray(state.capabilities.connectedShells))
      ? state.capabilities.connectedShells
      : ((state.vitals && Array.isArray(state.vitals.connectedShells)) ? state.vitals.connectedShells : []);
    var dsh = null;
    var fallback = null;
    for (var i = 0; i < shells.length; i += 1) {
      var s = shells[i];
      if (!s || s.connected === false) continue;
      if (typeof s.callbackUrl === "string" && /^http:\\/\\/(127\\.0\\.0\\.1|localhost|\\[::1\\])(?::\\d+)?/i.test(s.callbackUrl.trim())) {
        if (s.hostId === "dsh") { dsh = s; break; }
        if (!fallback) fallback = s;
      }
    }
    return dsh || fallback;
  }

  function syncComposerHostStatus() {
    var host = getDispatchableHost();
    var brain = state.directBrain && state.directBrain.configured ? state.directBrain : null;
    var dockEl = $("composerDock");
    if (dockEl && !isEmbeddedHost()) {
      if (isDesktopApp()) {
        dockEl.classList.toggle("hidden", !(host || brain));
      } else {
        dockEl.classList.remove("hidden");
      }
    }
    var hintEl = $("composerHostHint");
    var inputEl = $("desktopInput");
    if (hintEl) {
      hintEl.textContent = host
        ? ("已连上 " + (host.hostName || host.hostId) + "，发送指令将实时转发执行")
        : (brain
          ? ("已连上 " + (brain.providerName || "直连模型") + "，直接在这里说话即可，记住的事会同步给其他软件")
          : "当前尚未连接可直接发消息的 AI 软件，可在反重力或 DSH 中与 AI 对话，或配置接入密码");
    }
    if (inputEl) {
      inputEl.placeholder = host
        ? ("直接向 " + (host.hostName || host.hostId) + " 下达指令，或拖入图片、PDF、表格...")
        : (brain
          ? "直接说你想办的事，或把文件、截图拖进来..."
          : "连入 DSH 等 AI 软件后可直接在此发指令；当前也可在反重力或 DSH 中与 AI 对话");
    }
  }

  function getMobileUiState() {
    var ms = state.mobileStatus || {};
    var mc = (state.wbState && state.wbState.mobileCompanion) || {};
    var link = (mc.companionLinkState && typeof mc.companionLinkState === "object")
      ? mc.companionLinkState
      : ((ms.companionLinkState && typeof ms.companionLinkState === "object") ? ms.companionLinkState : {});
    var dev = (mc.mobileDevice && typeof mc.mobileDevice === "object")
      ? mc.mobileDevice
      : ((ms.mobileDevice && typeof ms.mobileDevice === "object") ? ms.mobileDevice : {});
    var pass = state.mobilePass || {};
    var status = String(ms.status || link.status || (ms.online || dev.online ? "connected" : "unpaired"));
    var online = Boolean(ms.online || status === "connected" || dev.online);
    var deviceName = String(link.deviceName || dev.deviceName || "");
    var precomputedPairCode = String(pass.precomputedPairCode || ms.precomputedPairCode || mc.precomputedPairCode || "").trim();
    var statusLabel = online
      ? "已连接在线"
      : (status === "reconnecting" ? "重连中" : (status === "offline" ? "当前离线" : "尚未配对"));
    return {
      online: online,
      status: status,
      statusLabel: statusLabel,
      deviceName: deviceName,
      precomputedPairCode: precomputedPairCode,
      hostName: String(pass.hostName || ms.hostName || ""),
      lanUrl: String(pass.lanUrl || ms.lanUrl || "")
    };
  }

  function validateRemoteWebUrlInput(raw) {
    var clean = String(raw == null ? "" : raw).trim();
    if (!clean) {
      return { valid: true, isEmpty: true, normalized: "", message: "" };
    }
    if (clean.length > 2048 || /[\\r\\n\\0]/.test(clean)) {
      return { valid: false, isEmpty: false, normalized: "", message: "远程网址包含非法字符或超过长度限制。" };
    }
    if (/^http:\\/\\//i.test(clean)) {
      return { valid: false, isEmpty: false, normalized: "", message: "仅支持 https:// 安全网址，请将 http:// 改为 https://。" };
    }
    if (!/^https:\\/\\//i.test(clean)) {
      return { valid: false, isEmpty: false, normalized: "", message: "请填写以 https:// 开头的完整网址（如 https://example.com），或留空清除。" };
    }
    try {
      var parsed = new URL(clean);
      if (parsed.protocol !== "https:" || !parsed.hostname) {
        return { valid: false, isEmpty: false, normalized: "", message: "请填写以 https:// 开头的完整网址（如 https://example.com）。" };
      }
      return { valid: true, isEmpty: false, normalized: parsed.toString(), message: "格式正确，点击保存后将在手机连线时自动同步。" };
    } catch (e) {
      return { valid: false, isEmpty: false, normalized: "", message: "网址格式不完整，请填写以 https:// 开头的完整网址。" };
    }
  }

  function syncRemoteWebUrlGate(showDirtyFeedback) {
    var input = $("remoteWebUrlInput");
    var hint = $("remoteWebUrlHint");
    var btn = $("saveRemoteWebUrlBtn");
    if (!input) return { valid: true, isEmpty: true, normalized: "", message: "" };
    var check = validateRemoteWebUrlInput(input.value);
    if (btn) {
      var shouldDisable = !check.valid || Boolean(state.savingRemoteUrl);
      btn.disabled = shouldDisable;
      btn.setAttribute("aria-disabled", shouldDisable ? "true" : "false");
    }
    input.classList.toggle("invalid", !check.valid);
    if (hint && (showDirtyFeedback || !check.valid)) {
      if (!check.valid) {
        hint.setAttribute("data-dirty", "1");
        hint.className = "pair-url-hint error";
        hint.textContent = check.message;
      } else if (check.isEmpty) {
        hint.removeAttribute("data-dirty");
        hint.className = "pair-url-hint";
        var savedUrl = state.mobilePass && state.mobilePass.remoteWebUrl ? state.mobilePass.remoteWebUrl : "";
        hint.textContent = savedUrl
          ? "当前已清空输入，点击保存将清除已存远程网址。"
          : "留空保存可清除已存地址。";
      } else {
        hint.setAttribute("data-dirty", "1");
        hint.className = "pair-url-hint ok";
        hint.textContent = check.message;
      }
    }
    return check;
  }

  function syncMobileActionControls() {
    var mobile = getMobileUiState();
    var offlineHint = "手机连上同一 Wi-Fi 后自动亮起";
    var pairSub = $("pairMobileSub");
    if (pairSub) {
      pairSub.textContent = mobile.online
        ? (mobile.deviceName ? ("当前在线：" + mobile.deviceName + " · 可直接远程操控") : "手机已在线就绪，可直接发起操控")
        : offlineHint;
    }
    var modalBtns = document.querySelectorAll("#pairMobileControls [data-mobile-action]");
    for (var i = 0; i < modalBtns.length; i += 1) {
      modalBtns[i].disabled = !mobile.online;
      modalBtns[i].setAttribute("aria-disabled", mobile.online ? "false" : "true");
      modalBtns[i].title = mobile.online ? "" : offlineHint;
    }
    var starterCard = $("starterMobileCard");
    var starterStatus = $("starterMobileStatus");
    if (starterCard) {
      starterCard.disabled = !mobile.online;
      starterCard.setAttribute("aria-disabled", mobile.online ? "false" : "true");
      starterCard.title = mobile.online ? "" : offlineHint;
    }
    if (starterStatus) {
      starterStatus.textContent = mobile.online ? "手机已在线 · 点击立刻下令" : offlineHint;
    }
  }

  function renderMobilePassCard() {
    var codeEl = $("pairCodeVal");
    var metaEl = $("pairPassMeta");
    var urlInput = $("remoteWebUrlInput");
    var urlHint = $("remoteWebUrlHint");
    var pass = state.mobilePass;
    var mobile = getMobileUiState();
    var rawCode = mobile.precomputedPairCode;
    if (codeEl) {
      if (!rawCode) {
        codeEl.textContent = state.mobilePassLoading ? "加载中" : "------";
      } else {
        codeEl.textContent = rawCode.length === 6 ? (rawCode.slice(0, 3) + " " + rawCode.slice(3)) : rawCode;
      }
    }
    if (metaEl) {
      if (!pass && !rawCode) {
        metaEl.textContent = "连接码已自动准备，打开弹窗即自动读取。";
      } else {
        var parts = [];
        if (mobile.hostName) parts.push("本机名称：" + mobile.hostName);
        if (state.advancedPorts && mobile.lanUrl) parts.push("局域网入口：" + mobile.lanUrl);
        parts.push("已提前算好，临近过期会自动续期");
        metaEl.textContent = parts.join(" · ");
      }
    }
    if (pass && urlInput && document.activeElement !== urlInput) {
      urlInput.value = pass.remoteWebUrl || "";
    }
    if (pass && urlHint && !urlHint.getAttribute("data-dirty")) {
      urlHint.className = "pair-url-hint" + (pass.remoteWebUrl ? " ok" : "");
      urlHint.textContent = pass.remoteWebUrl
        ? "已保存远程网页地址，手机连上电脑后会自动同步过去。"
        : "留空保存可清除已存地址。";
    }
    syncRemoteWebUrlGate(false);
    syncMobileActionControls();
  }

  function refreshMobilePass(forceRefresh) {
    state.mobilePassLoading = true;
    var url = API + "/mobile/precomputed-pass" + (forceRefresh ? "?refresh=1" : "");
    return fetchJson(url).then(function (res) {
      state.mobilePassLoading = false;
      if (res.ok && res.data && res.data.ok) {
        state.mobilePass = res.data;
        if (forceRefresh) showToast("已更换新的 6 位连接码");
      }
      renderMobilePassCard();
      renderCockpitStream();
    });
  }

  function refreshMobileStatus() {
    return fetchJson(API + "/mobile/status").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        recordDaemonUrls(res.data);
        state.mobileStatus = res.data;
        if (!state.mobilePass && res.data.precomputedPairCode) {
          state.mobilePass = {
            ok: true,
            precomputedPairCode: res.data.precomputedPairCode,
            precomputedExpiresAt: res.data.precomputedExpiresAt || "",
            hostName: res.data.hostName || "",
            lanUrl: res.data.lanUrl || "",
            remoteWebUrl: res.data.remoteWebUrl || ""
          };
        }
        renderMobilePassCard();
        renderCockpitStream();
      }
    });
  }

  function renderRemoteTunnelCard() {
    var sumEl = $("remoteTunnelSummary");
    var hintEl = $("remoteTunnelHint");
    var btn = $("toggleCfTunnelBtn");
    var st = state.remoteStatus;
    if (!sumEl && !btn) return;
    if (!st || !st.ok) {
      if (sumEl) sumEl.textContent = "正在读取本机加密远程状态…";
      return;
    }
    var tsCount = Array.isArray(st.tailscaleUrls) ? st.tailscaleUrls.length : 0;
    var v6Count = Array.isArray(st.ipv6Urls) ? st.ipv6Urls.length : 0;
    var cf = st.cloudflare || {};
    var parts = [];
    if (st.e2ee && st.e2ee.keyId) parts.push("加密指纹 " + st.e2ee.keyId);
    parts.push("异地直连(Tailscale) " + (tsCount > 0 ? ("已发现 " + tsCount + " 条") : "未启用"));
    parts.push("公网直连(IPv6) " + (v6Count > 0 ? ("已发现 " + v6Count + " 条") : "未发现"));
    parts.push("免费加密通道 " + (cf.running ? "运行中" : (cf.installed ? "就绪未开启" : "未安装")));
    if (sumEl) sumEl.textContent = parts.join(" · ");
    if (btn) {
      btn.disabled = Boolean(state.tunnelBusy);
      btn.textContent = state.tunnelBusy
        ? "处理中…"
        : (cf.running ? "关闭免费加密通道" : "开启免费加密通道");
    }
    if (hintEl) {
      if (cf.running && cf.publicUrl) {
        hintEl.className = "pair-url-hint ok";
        hintEl.textContent = "加密通道地址已就绪，请点击上方「复制配对链接」同步给手机。";
      } else if (cf.installed === false) {
        hintEl.className = "pair-url-hint";
        hintEl.textContent = "未检测到免费隧道组件（cloudflared）；需要开启时可在终端运行：winget install Cloudflare.cloudflared";
      } else if (cf.error) {
        hintEl.className = "pair-url-hint error";
        hintEl.textContent = cf.error;
      } else {
        hintEl.className = "pair-url-hint";
        hintEl.textContent = "远程连接全程走加密通道，未加密请求会被直接拦截。";
      }
    }
  }

  function refreshRemoteStatus() {
    return fetchJson("/api/exoskeleton/remote/status").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.remoteStatus = res.data;
        renderRemoteTunnelCard();
        renderCockpitStream();
      }
    });
  }

  function isSafePairUri(uri) {
    return typeof uri === "string" && uri.trim().indexOf("exo://pair") === 0;
  }

  function syncShellMindLinks() {
    var safeUri = isSafePairUri(state.pairUri) ? state.pairUri.trim() : "exo://pair";
    var links = document.querySelectorAll("[data-open-shellmind]");
    for (var i = 0; i < links.length; i += 1) {
      links[i].setAttribute("href", safeUri);
    }
    var pairRow = $("pairShellMindRow");
    if (pairRow) pairRow.classList.toggle("hidden", !isMobileBrowser());
  }

  function refreshPairUri() {
    return fetchJson(API + "/mobile/pair-uri").then(function (res) {
      var uri = res.ok && res.data && res.data.pairUri ? String(res.data.pairUri).trim() : "";
      if (isSafePairUri(uri)) {
        state.pairUri = uri;
        syncShellMindLinks();
      }
      return state.pairUri;
    });
  }

  function copyTextSilent(text, fallbackLabel) {
    if (!text) return;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(text).catch(function () {
        fallbackCopyText(text, fallbackLabel || "配对链接");
      });
    } else {
      fallbackCopyText(text, fallbackLabel || "配对链接");
    }
  }

  function handleOpenShellMind(linkEl, ev) {
    if (isSafePairUri(state.pairUri)) {
      var readyUri = state.pairUri.trim();
      if (linkEl) linkEl.setAttribute("href", readyUri);
      copyTextSilent(readyUri, "配对链接");
      if (typeof window.__EXO_HOST_OPEN_LINK__ === "function") {
        if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
        openExternalUrl(readyUri);
      }
      showToast("正在唤起本机 ShellMind，已同时复制配对链接备用");
      return;
    }
    if (ev && typeof ev.preventDefault === "function") ev.preventDefault();
    refreshPairUri().then(function (uri) {
      if (!isSafePairUri(uri)) {
        showToast("未能生成配对链接，请稍后重试");
        return;
      }
      if (linkEl) linkEl.setAttribute("href", uri);
      copyTextSilent(uri, "配对链接");
      showToast("正在唤起本机 ShellMind，已同时复制配对链接备用");
      openExternalUrl(uri);
    });
  }

  function hostDisplayName(h) {
    if (!h) return "在线 AI";
    var id = String(h.hostId || "").toLowerCase();
    var base = h.hostName || h.hostId || "在线 AI";
    if (id === "dsh") base = "DSH";
    else if (id === "antigravity") base = "Antigravity（反重力）";
    var tag = h.callable ? "可直连" : "在线";
    return base + " · " + tag;
  }

  function collectPendingQuestions() {
    var out = [];
    var seen = {};
    function pushItem(q) {
      if (!q || !q.questionId) return;
      var qid = String(q.questionId);
      if (seen[qid]) return;
      seen[qid] = true;
      var opts = Array.isArray(q.options) && q.options.length > 0 ? q.options : ["同意", "拒绝"];
      out.push({
        questionId: qid,
        kind: q.kind || "question",
        topic: String(q.topic || "待确认事项"),
        question: String(q.question || q.summary || q.topic || "请确认下一步操作"),
        options: opts.slice(0, 6)
      });
    }
    if (Array.isArray(state.mobileQuestions)) {
      for (var i = 0; i < state.mobileQuestions.length; i += 1) pushItem(state.mobileQuestions[i]);
    }
    if (state.wbState && Array.isArray(state.wbState.questions)) {
      for (var j = 0; j < state.wbState.questions.length; j += 1) {
        var wq = state.wbState.questions[j];
        if (!wq) continue;
        pushItem({
          questionId: wq.questionId || wq.id || wq.eventId,
          kind: "question",
          topic: wq.topic || "待拍板问题",
          question: wq.question || wq.summary || wq.topic,
          options: wq.options
        });
      }
    }
    if (state.wbState && Array.isArray(state.wbState.pendingApprovals)) {
      for (var k = 0; k < state.wbState.pendingApprovals.length; k += 1) {
        var ap = state.wbState.pendingApprovals[k];
        if (!ap) continue;
        pushItem({
          questionId: ap.approvalId || ap.id,
          kind: "approval",
          topic: ap.toolName || "敏感操作审批",
          question: ap.reason || ("允许执行 " + (ap.toolName || "敏感操作") + "？"),
          options: ["同意", "拒绝"]
        });
      }
    }
    return out;
  }

  function buildMemoryRefsHtml(refGroupId, refs) {
    if (!Array.isArray(refs) || refs.length === 0) return "";
    var isOpen = Boolean(state.openRefIds[refGroupId]);
    var itemsHtml = refs.map(function (ref) {
      var p = String((ref && ref.path) || "");
      var marked = Boolean(p && state.markedRefPaths[p]);
      var busy = Boolean(p && state.markingStaleIds[p]);
      var range = ref.lineStart ? ("L" + ref.lineStart + (ref.lineEnd && ref.lineEnd !== ref.lineStart ? ("-L" + ref.lineEnd) : "")) : "";
      return '<div class="mem-inline-item' + (marked ? ' obsolete' : '') + '">' +
        '<div class="mem-inline-text">' +
          '<div><b>' + escapeHtml(ref.title || p || "记忆条目") + '</b>' + (range ? '<span class="mem-tag-pill">' + escapeHtml(range) + '</span>' : '') + '</div>' +
          '<div style="font-size:11.5px;color:var(--text-muted);word-break:break-all">' + escapeHtml(p) + '</div>' +
          (ref.summary ? '<div style="font-size:12px;color:var(--text-sub);margin-top:2px">' + escapeHtml(ref.summary) + '</div>' : '') +
        '</div>' +
        '<button type="button" class="btn-mini" data-mark-ref-stale="' + escapeHtml(p) + '"' + ((marked || busy || !p) ? ' disabled aria-disabled="true"' : '') + '>' +
          (marked ? '已标过时' : (busy ? '处理中…' : '标为过时')) +
        '</button>' +
      '</div>';
    }).join("");
    return '<div class="ai-foot" style="margin-top:6px">' +
      '<button type="button" class="mem-footprint" data-toggle-refs="' + escapeHtml(refGroupId) + '">' +
        SVG.bookmark + '<span>参考了 ' + refs.length + ' 条记忆</span>' + SVG.chevDown +
      '</button>' +
    '</div>' +
    '<div class="mem-inline-box' + (isOpen ? ' open' : '') + '" data-refs-box="' + escapeHtml(refGroupId) + '">' +
      '<div class="mem-inline-head"><span>本次回复自动匹配的现行记忆</span><span>点击可标为过时</span></div>' +
      itemsHtml +
    '</div>';
  }

  function hasOtherCallableHost() {
    var hosts = Array.isArray(state.mobileHosts) ? state.mobileHosts : [];
    var selfId = String((BOOT && BOOT.embeddedHost) || "").trim().toLowerCase();
    for (var i = 0; i < hosts.length; i += 1) {
      var h = hosts[i];
      if (!h || !h.callable) continue;
      var hid = String(h.hostId || "").trim().toLowerCase();
      if (!selfId || hid !== selfId) return true;
    }
    return false;
  }

  function shouldShowRemoteHostCard() {
    if (state.remoteDispatchOpen) return true;
    if (state.hostReplies && state.hostReplies.length > 0) return true;
    if (hasAssembledModule("fleet") && hasOtherCallableHost()) return true;
    return false;
  }

  function renderPendingDecisionsCard() {
    var box = $("pendingDecisionsCard");
    if (!box) return;
    var questions = collectPendingQuestions();
    var proposals = Array.isArray(state.pendingProposals) ? state.pendingProposals : [];
    var total = questions.length + proposals.length;
    if (total === 0) {
      box.classList.add("hidden");
      box.innerHTML = "";
      return;
    }
    box.classList.remove("hidden");
    var qHtml = questions.map(function (q) {
      var busy = Boolean(state.approvingIds[q.questionId]);
      var dis = busy ? ' disabled aria-disabled="true"' : '';
      var btns = q.options.map(function (opt, idx) {
        var cls = idx === 0 ? "btn-mini primary" : "btn-mini";
        return '<button type="button" class="' + cls + '" data-mobile-approve="1" data-question-id="' + escapeHtml(q.questionId) + '" data-choice="' + escapeHtml(opt) + '"' + dis + '>' +
          escapeHtml(busy ? "提交中…" : opt) +
        '</button>';
      }).join("");
      return '<div class="remote-approval-item" data-question-card="' + escapeHtml(q.questionId) + '">' +
        '<div class="remote-approval-top">' +
          '<span>' + escapeHtml(q.topic) + '</span>' +
          '<span class="deliverable-status-pill warn">' + (q.kind === "approval" ? "审批确认" : "等你拍板") + '</span>' +
        '</div>' +
        '<div class="remote-approval-q">' + escapeHtml(q.question) + '</div>' +
        '<div class="remote-approval-actions">' + btns + '</div>' +
      '</div>';
    }).join("");

    var pHtml = proposals.map(function (p) {
      var pid = String(p.proposalId || "").trim();
      var busy = Boolean(pid && state.decidingProposalIds[pid]);
      var dis = (!pid || busy) ? ' disabled aria-disabled="true"' : '';
      return '<div class="remote-approval-item" data-proposal-id="' + escapeHtml(pid) + '">' +
        '<div class="remote-approval-top">' +
          '<span>核心记忆更新确认</span>' +
          '<span class="deliverable-status-pill warn">' + escapeHtml(p.targetPath || "核心原则") + '</span>' +
        '</div>' +
        '<div class="remote-approval-q">' + escapeHtml(p.reason || "提议更新核心记忆内容，请确认是否生效。") + '</div>' +
        '<div class="remote-approval-actions">' +
          '<button type="button" class="btn-mini primary" data-decide-proposal="approve" data-proposal-id="' + escapeHtml(pid) + '"' + dis + '>' + (busy ? '处理中…' : '同意生效') + '</button>' +
          '<button type="button" class="btn-mini" data-decide-proposal="reject" data-proposal-id="' + escapeHtml(pid) + '"' + dis + '>' + (busy ? '处理中…' : '驳回') + '</button>' +
        '</div>' +
      '</div>';
    }).join("");

    box.innerHTML = '<div class="remote-approvals-kicker">待你拍板（' + total + ' 项）</div>' + qHtml + pHtml;
  }

  function renderRemoteHostCard() {
    var cardEl = $("remoteHostCard");
    var pillEl = $("remoteHostPill");
    var selectEl = $("hostTargetSelect");
    var sendBtn = $("hostSendBtn");
    var repBox = $("remoteHostReplies");
    var hosts = Array.isArray(state.mobileHosts) ? state.mobileHosts : [];

    if (cardEl) {
      cardEl.classList.toggle("hidden", !shouldShowRemoteHostCard());
    }

    if (pillEl) {
      if (hosts.length > 0) {
        pillEl.className = "deliverable-status-pill ok";
        pillEl.textContent = hosts.length + " 个 AI 在线";
      } else {
        pillEl.className = "deliverable-status-pill";
        pillEl.textContent = "自动选择就绪";
      }
    }

    if (selectEl) {
      var prev = state.selectedHostId || "auto";
      var optsHtml = '<option value="auto">自动选择（优先在线 AI 软件）</option>';
      var hasPrev = prev === "auto";
      for (var i = 0; i < hosts.length; i += 1) {
        var h = hosts[i];
        if (!h || !h.hostId) continue;
        if (h.hostId === prev) hasPrev = true;
        optsHtml += '<option value="' + escapeHtml(h.hostId) + '">' + escapeHtml(hostDisplayName(h)) + '</option>';
      }
      selectEl.innerHTML = optsHtml;
      state.selectedHostId = hasPrev ? prev : "auto";
      selectEl.value = state.selectedHostId;
    }

    if (sendBtn) {
      sendBtn.disabled = Boolean(state.hostSending);
      sendBtn.textContent = state.hostSending ? "发送中…" : "发送指令";
    }

    if (repBox) {
      if (!state.hostReplies.length) {
        repBox.classList.add("hidden");
        repBox.innerHTML = "";
      } else {
        repBox.classList.remove("hidden");
        repBox.innerHTML = state.hostReplies.slice(0, 4).map(function (r) {
          var badge = r.queued ? "已记入共享记录" : (r.ok ? "已直连回复" : "执行提示");
          return '<div class="remote-reply-item">' +
            '<div class="remote-reply-head">' +
              '<span class="remote-reply-host">' + escapeHtml(r.hostName || r.hostId || "外骨骼") + ' · ' + escapeHtml(badge) + '</span>' +
              '<span>' + escapeHtml(formatTime(r.at)) + '</span>' +
            '</div>' +
            '<div class="remote-reply-prompt">指令：' + escapeHtml(r.text) + '</div>' +
            '<div class="remote-reply-text">' + escapeHtml(r.reply) + '</div>' +
            buildMemoryRefsHtml(r.id, r.memoryRefs) +
          '</div>';
        }).join("");
      }
    }
    renderPendingDecisionsCard();
  }

  function refreshMobileHosts() {
    return Promise.all([
      fetchJson("/api/exoskeleton/mobile/hosts"),
      fetchJson("/api/exoskeleton/mobile/status")
    ]).then(function (results) {
      var hRes = results[0];
      var sRes = results[1];
      if (hRes.ok && hRes.data && Array.isArray(hRes.data.hosts)) {
        state.mobileHosts = hRes.data.hosts;
      } else if (sRes.ok && sRes.data && Array.isArray(sRes.data.hosts)) {
        state.mobileHosts = sRes.data.hosts;
      }
      if (sRes.ok && sRes.data) {
        recordDaemonUrls(sRes.data);
      }
      if (sRes.ok && sRes.data && Array.isArray(sRes.data.questions)) {
        state.mobileQuestions = sRes.data.questions;
      }
      renderCockpitStream();
    });
  }

  function sendMobileHostCommand() {
    if (state.hostSending) return;
    var input = $("hostCmdInput");
    var selectEl = $("hostTargetSelect");
    var text = input ? input.value.trim() : "";
    if (!text) {
      showToast("请先输入要发送的指令");
      return;
    }
    var targetHostId = selectEl ? String(selectEl.value || "auto") : (state.selectedHostId || "auto");
    state.selectedHostId = targetHostId;
    state.hostSending = true;
    renderRemoteHostCard();
    fetchJson("/api/exoskeleton/mobile/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ targetHostId: targetHostId, text: text })
    }).then(function (res) {
      state.hostSending = false;
      var d = (res && res.data && typeof res.data === "object") ? res.data : {};
      if (res.ok && d.ok !== false) {
        if (input) input.value = "";
        state.hostReplies.unshift({
          id: "hr-" + Date.now(),
          hostId: d.hostId || targetHostId,
          hostName: d.hostName || d.hostId || "外骨骼中枢",
          text: text,
          reply: String(d.reply || d.message || "已送达处理。"),
          memoryRefs: Array.isArray(d.memoryRefs) ? d.memoryRefs : [],
          queued: Boolean(d.queued),
          ok: true,
          at: new Date().toISOString()
        });
        if (state.hostReplies.length > 6) state.hostReplies.length = 6;
        showToast(d.queued ? "已记入外骨骼共享记录" : ("已收到 " + (d.hostName || d.hostId || "AI 软件") + " 回复"));
      } else {
        var errMsg = d.error || d.reply || d.message || "指令发送未完成，请稍后重试";
        state.hostReplies.unshift({
          id: "hr-" + Date.now(),
          hostId: d.hostId || targetHostId,
          hostName: d.hostName || d.hostId || "外骨骼中枢",
          text: text,
          reply: String(errMsg),
          queued: false,
          ok: false,
          at: new Date().toISOString()
        });
        showToast(errMsg);
      }
      renderRemoteHostCard();
      refreshMobileHosts();
      refreshVitals(false);
    });
  }

  function approveMobileQuestion(questionId, choice) {
    var qid = String(questionId || "").trim();
    var ch = String(choice || "").trim();
    if (!qid || !ch || state.approvingIds[qid]) return;
    state.approvingIds[qid] = true;
    renderRemoteHostCard();
    fetchJson("/api/exoskeleton/mobile/approve", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: qid, choice: ch })
    }).then(function (res) {
      delete state.approvingIds[qid];
      var d = (res && res.data && typeof res.data === "object") ? res.data : {};
      if (res.ok && d.ok) {
        showToast(d.message || ("已提交拍板：" + ch));
      } else {
        showToast(d.error || "审批提交未完成，请稍后重试");
      }
      refreshMobileHosts();
      refreshWorkbenchState();
      refreshVitals(false);
    });
  }

  function copyPairUri() {
    fetchJson(API + "/mobile/pair-uri").then(function (res) {
      var uri = res.ok && res.data && res.data.pairUri ? String(res.data.pairUri) : "";
      if (!uri) {
        showToast("未能生成配对链接，请稍后重试");
        return;
      }
      if (isSafePairUri(uri)) {
        state.pairUri = uri;
        syncShellMindLinks();
      }
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        navigator.clipboard.writeText(uri).then(function () {
          showToast("已复制一码全包配对链接");
        }).catch(function () {
          fallbackCopyText(uri, "配对链接");
        });
      } else {
        fallbackCopyText(uri, "配对链接");
      }
    });
  }

  function toggleCloudflareTunnel() {
    if (state.tunnelBusy) return;
    var running = Boolean(state.remoteStatus && state.remoteStatus.cloudflare && state.remoteStatus.cloudflare.running);
    state.tunnelBusy = true;
    renderRemoteTunnelCard();
    fetchJson("/api/exoskeleton/remote/tunnel", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: running ? "stop_cloudflare" : "start_cloudflare" })
    }).then(function (res) {
      state.tunnelBusy = false;
      if (res.data && res.data.remote) state.remoteStatus = res.data.remote;
      if (res.ok && res.data && res.data.ok) {
        showToast(running ? "已关闭免费加密通道" : "免费加密通道已开启");
      } else {
        var hint = res.data && res.data.installHint ? ("（安装命令：" + res.data.installHint + "）") : "";
        showToast(((res.data && res.data.error) || "隧道操作未完成") + hint);
      }
      renderRemoteTunnelCard();
    });
  }

  function copyPrecomputedPairCode() {
    var code = getMobileUiState().precomputedPairCode;
    if (!code) {
      showToast("连接码正在加载，请稍候");
      return;
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(code).then(function () {
        showToast("已复制连接码 " + code);
      }).catch(function () {
        fallbackCopyText(code, "连接码");
      });
    } else {
      fallbackCopyText(code, "连接码");
    }
  }

  function fallbackCopyText(text, label, customOkMsg) {
    var tag = label || "连接码";
    try {
      var ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "readonly");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      var copied = document.execCommand && document.execCommand("copy");
      document.body.removeChild(ta);
      showToast(copied ? (customOkMsg || ("已复制" + tag)) : (tag + "：" + text));
    } catch (e) {
      showToast(tag + "：" + text);
    }
  }

  function triggerMobileAction(action) {
    var mobile = getMobileUiState();
    if (!mobile.online) {
      showToast("手机尚未在线，手机连上同一 Wi-Fi 后自动亮起");
      return;
    }
    if ($("pairModal") && $("pairModal").classList.contains("open")) {
      closeModal("pairModal");
    }
    if (action === "snapshot") {
      sendPrompt("请截取一张手机当前后台副屏画面发给我看");
    } else if (action === "search") {
      sendPrompt("请让手机在后台帮我查一下指定应用里的最新信息并汇总回来");
    } else if (action === "push") {
      sendPrompt("请把当前工作区最近生成的成果文件推送到在线手机");
    }
  }

  function saveRemoteWebUrl() {
    var input = $("remoteWebUrlInput");
    var hint = $("remoteWebUrlHint");
    var btn = $("saveRemoteWebUrlBtn");
    if (!input || state.savingRemoteUrl) return;
    var check = syncRemoteWebUrlGate(true);
    if (!check.valid) {
      showToast(check.message);
      return;
    }
    var val = check.normalized;
    state.savingRemoteUrl = true;
    if (btn) btn.disabled = true;
    if (hint) {
      hint.setAttribute("data-dirty", "1");
      hint.className = "pair-url-hint";
      hint.textContent = "正在校验并保存…";
    }
    fetchJson(API + "/mobile/remote-web-url", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ remoteWebUrl: val })
    }).then(function (res) {
      state.savingRemoteUrl = false;
      if (res.ok && res.data && res.data.ok) {
        state.mobilePass = res.data;
        if (hint) {
          hint.removeAttribute("data-dirty");
          hint.className = "pair-url-hint ok";
          hint.textContent = res.data.remoteWebUrl
            ? "已保存远程网页地址，手机连上电脑后会自动同步过去。"
            : "已清除远程网页地址。";
        }
        renderMobilePassCard();
        showToast(res.data.remoteWebUrl ? "远程网页地址已保存" : "远程网页地址已清除");
      } else {
        var errMsg = (res.data && res.data.error) || "保存失败，请检查地址是否以 https:// 开头。";
        if (hint) {
          hint.className = "pair-url-hint error";
          hint.textContent = errMsg;
        }
        syncRemoteWebUrlGate(false);
        showToast(errMsg);
      }
    });
  }

  /* ===== Magnetic Snap-In Deck & 4-Element Transparent Task Glass ===== */
  var DECK_META = {
    glass: { title: "任务进度", desc: "实时查看当前任务阶段进度、并行状态与产出" },
    mobile: { title: "连接手机", desc: "局域网直连手机后台执行与屏幕回传" },
    memory: { title: "我的记忆", desc: "跨端搜索、沉淀与确认个人记忆" },
    preview: { title: "预览", desc: "网页原型、图集与表格直接预览与验收" },
    undo: { title: "撤销修改", desc: "未提交改动自动备份与一键版本撤回" },
    fleet: { title: "任务协作图", desc: "多助手并行进度与实时协作记录" }
  };

  var TRIGGER_LABEL = { agent: "当前需要", auto: "自动显示", human: "手动打开" };
  var LANE_STATUS_LABEL = { running: "进行中", done: "已完成", waiting: "等你拍板", stalled: "已停顿" };
  var ART_KIND_LABEL = { file: "文件", test: "测试", preview: "预览" };

  function hasAssembledModule(id) {
    var list = (state.surface && Array.isArray(state.surface.assembled)) ? state.surface.assembled : [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === id) return true;
    }
    return false;
  }

  function isTaskGlassActive(tg) {
    if (!tg || typeof tg !== "object") return false;
    if (tg.attentionState && tg.attentionState !== "idle") return true;
    if (tg.goal) return true;
    if (Array.isArray(tg.steps) && tg.steps.length > 0) return true;
    if (Array.isArray(tg.lanes) && tg.lanes.length > 0) return true;
    if (Array.isArray(tg.artifacts) && tg.artifacts.length > 0) return true;
    return false;
  }

  function formatAgoSeconds(isoStr) {
    if (!isoStr) return { sec: null, text: "等待首个动作" };
    var t = Date.parse(isoStr);
    if (!isFinite(t)) return { sec: null, text: "刚刚" };
    var sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (sec < 60) return { sec: sec, text: sec + " 秒前" };
    var min = Math.floor(sec / 60);
    if (min < 60) return { sec: sec, text: min + " 分 " + (sec % 60) + " 秒前" };
    return { sec: sec, text: Math.floor(min / 60) + " 小时前" };
  }

  function setDeckOpen(open) {
    state.deckOpen = Boolean(open);
    var pop = $("deckPopover");
    var btn = $("topDeckBtn");
    if (pop) pop.classList.toggle("open", state.deckOpen);
    if (btn) {
      btn.classList.toggle("active", state.deckOpen);
      btn.setAttribute("aria-expanded", state.deckOpen ? "true" : "false");
    }
    if (state.deckOpen) renderDeckPopover();
  }

  function applySurfaceSnapshot(snap, fromSse) {
    if (!snap || typeof snap !== "object") return;
    var prevAssembled = (state.surface && Array.isArray(state.surface.assembled)) ? state.surface.assembled : [];
    var prevIds = {};
    for (var p = 0; p < prevAssembled.length; p += 1) {
      if (prevAssembled[p] && prevAssembled[p].id) prevIds[prevAssembled[p].id] = true;
    }
    state.surface = snap;
    if (typeof snap.updatedAt === "string" && snap.updatedAt) {
      state.lastSurfaceUpdatedAt = snap.updatedAt;
    }
    var nextAssembled = Array.isArray(snap.assembled) ? snap.assembled : [];
    var shouldRefreshMemory = false;
    var shouldRefreshUndo = false;
    var shouldRefreshMobile = false;
    var shouldRefreshPreview = false;
    for (var n = 0; n < nextAssembled.length; n += 1) {
      var nid = nextAssembled[n] && nextAssembled[n].id;
      if (!nid) continue;
      if (nid === "memory" && (!prevIds.memory || fromSse)) shouldRefreshMemory = true;
      if (nid === "undo" && (!prevIds.undo || fromSse)) shouldRefreshUndo = true;
      if (nid === "mobile" && (!prevIds.mobile || fromSse)) shouldRefreshMobile = true;
      if (nid === "preview" && (!prevIds.preview || fromSse)) shouldRefreshPreview = true;
    }
    renderDeckBadge();
    if (state.deckOpen) renderDeckPopover();
    renderCockpitStream();
    if (shouldRefreshMemory) refreshMemoryCards();
    if (shouldRefreshUndo) refreshUndoList();
    if (shouldRefreshMobile) {
      refreshMobileStatus();
      refreshMobilePass(false);
      refreshPairUri();
    }
    if (shouldRefreshPreview) refreshWorkbenchState();
    if (fromSse && state.mode === "onboarding") {
      if (nextAssembled.length > 0) {
        setMode("cockpit");
        if (!isNarrowViewport()) setSidebarOpen(true);
      }
    }
  }

  function refreshSurfaceState() {
    return fetchJson("/api/exoskeleton/surface/state").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        applySurfaceSnapshot(res.data, false);
      }
      return res;
    });
  }

  function assembleSurface(payload, toastText) {
    if (state.surfaceBusy) return;
    state.surfaceBusy = true;
    fetchJson("/api/exoskeleton/surface/assemble", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload || {})
    }).then(function (res) {
      state.surfaceBusy = false;
      if (res.ok && res.data && res.data.ok) {
        applySurfaceSnapshot(res.data, true);
        if (toastText) showToast(toastText);
      } else {
        showToast((res.data && res.data.error) || "更新面板状态失败");
      }
    });
  }

  function pinSurfaceModule(moduleId, pinned) {
    if (state.surfaceBusy || !moduleId) return;
    state.surfaceBusy = true;
    fetchJson("/api/exoskeleton/surface/pin", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ moduleId: moduleId, pinned: Boolean(pinned) })
    }).then(function (res) {
      state.surfaceBusy = false;
      if (res.ok && res.data && res.data.ok) {
        applySurfaceSnapshot(res.data, false);
        showToast(pinned ? "已固定到桌面，刷新后保留" : "已取消固定");
      } else {
        showToast((res.data && res.data.error) || "设置固定状态失败");
      }
    });
  }

  function renderDeckBadge() {
    var badge = $("deckBadge");
    if (!badge) return;
    var count = (state.surface && Array.isArray(state.surface.assembled)) ? state.surface.assembled.length : 0;
    badge.textContent = String(count);
  }

  function renderDeckPopover() {
    var pop = $("deckPopover");
    if (!pop) return;
    var catalog = (state.surface && Array.isArray(state.surface.catalog)) ? state.surface.catalog : [];
    if (!catalog.length) {
      var keys = Object.keys(DECK_META);
      catalog = keys.map(function (k) {
        return { id: k, title: DECK_META[k].title, summary: DECK_META[k].desc, available: true, lockedReason: "", assembled: false, pinned: false };
      });
    }
    var assembledRows = [];
    var availRows = [];
    for (var i = 0; i < catalog.length; i += 1) {
      var item = catalog[i];
      if (item.assembled) assembledRows.push(item);
      else availRows.push(item);
    }

    var html = '<div class="deck-pop-head">' +
      '<div><div class="deck-pop-title">功能面板</div><div class="deck-pop-sub">需要时自动显示，也可以手动固定或收起</div></div>' +
      '<button type="button" class="icon-btn" id="closeDeckPopBtn" title="收起功能面板">' + SVG.close + '</button>' +
    '</div>';

    html += '<div><div class="deck-sec-label">当前显示（' + assembledRows.length + '）</div><div class="deck-list">';
    if (assembledRows.length === 0) {
      html += '<div class="deck-row available"><div class="deck-row-main"><div class="deck-row-name">当前未展开面板</div><div class="deck-row-desc">需要时自动显示，也可以手动固定或收起</div></div></div>';
    } else {
      for (var a = 0; a < assembledRows.length; a += 1) {
        var am = assembledRows[a];
        html += '<div class="deck-row assembled">' +
          '<div class="deck-row-main">' +
            '<div class="deck-row-name">' + escapeHtml(am.title) + '</div>' +
            '<div class="deck-row-desc">' + escapeHtml(am.lockedReason || am.summary) + '</div>' +
          '</div>' +
          '<div class="deck-row-btns">' +
            '<button type="button" class="deck-chip-btn' + (am.pinned ? ' active' : '') + '" data-deck-pin="' + escapeHtml(am.id) + '" data-pinned="' + (am.pinned ? '1' : '0') + '">' + (am.pinned ? '已固定' : '固定') + '</button>' +
            '<button type="button" class="deck-chip-btn" data-deck-toggle="dismiss" data-module-id="' + escapeHtml(am.id) + '">收起</button>' +
          '</div>' +
        '</div>';
      }
    }
    html += '</div></div>';

    html += '<div><div class="deck-sec-label">可按需显示</div><div class="deck-list">';
    if (availRows.length === 0) {
      html += '<div class="deck-row"><div class="deck-row-main"><div class="deck-row-desc">全部 6 项功能均已显示</div></div></div>';
    } else {
      for (var v = 0; v < availRows.length; v += 1) {
        var vm = availRows[v];
        var locked = vm.available === false;
        html += '<div class="deck-row ' + (locked ? 'locked' : 'available') + '">' +
          '<div class="deck-row-main">' +
            '<div class="deck-row-name">' + escapeHtml(vm.title) + '</div>' +
            '<div class="deck-row-desc">' + escapeHtml(locked && vm.lockedReason ? vm.lockedReason : vm.summary) + '</div>' +
          '</div>' +
          '<div class="deck-row-btns">' +
            '<button type="button" class="deck-chip-btn" data-deck-toggle="assemble" data-module-id="' + escapeHtml(vm.id) + '">' + (locked ? '查看' : '显示') + '</button>' +
          '</div>' +
        '</div>';
      }
    }
    html += '</div></div>';
    html += '<div><div class="deck-sec-label">跨软件工具</div><div class="deck-list">' +
      '<div class="deck-row ' + (state.remoteDispatchOpen ? 'assembled' : 'available') + '">' +
        '<div class="deck-row-main">' +
          '<div class="deck-row-name">给其他在线 AI 发指令</div>' +
          '<div class="deck-row-desc">跨软件向本机在线的 DSH 或其他 AI 发送指令</div>' +
        '</div>' +
        '<div class="deck-row-btns">' +
          '<button type="button" class="deck-chip-btn' + (state.remoteDispatchOpen ? ' active' : '') + '" data-toggle-remote-dispatch="1">' + (state.remoteDispatchOpen ? '收起' : '打开') + '</button>' +
        '</div>' +
      '</div>' +
    '</div></div>';
    html += '<div class="deck-divider"></div>' +
      '<button type="button" class="deck-kits-btn" id="deckOpenKitsBtn" data-open-kits="1">' +
        SVG.book +
        '<span>离线教具（含论文去 AI 味教程）</span>' +
      '</button>';
    pop.innerHTML = html;
  }

  function buildMagControlsHtml(modId, pinned, trigger) {
    var trigTxt = TRIGGER_LABEL[trigger] || "";
    return '<div class="mag-card-controls">' +
      (trigTxt ? '<span class="mag-trigger-tag">' + escapeHtml(trigTxt) + '</span>' : '') +
      '<button type="button" class="mag-ctrl-btn' + (pinned ? ' pinned' : '') + '" data-mag-pin="' + escapeHtml(modId) + '" data-pinned="' + (pinned ? '1' : '0') + '" title="' + (pinned ? '取消固定' : '固定在桌面') + '">' + (pinned ? '已固定' : '固定') + '</button>' +
      '<button type="button" class="mag-ctrl-btn" data-mag-dismiss="' + escapeHtml(modId) + '" title="收起此卡">收起</button>' +
    '</div>';
  }

  function buildTaskGlassCardHtml(tg, asmEntry, snapCls) {
    var ago = formatAgoSeconds(tg.lastActionAt);
    var liveStalled = (tg.attentionState === "stalled") || (tg.attentionState === "hands_off" && ago.sec !== null && ago.sec > 60);
    var effState = liveStalled ? "stalled" : (tg.attentionState || "idle");
    var effText = liveStalled ? "已停顿，可能在等待响应" : (tg.attentionText || "当前空闲待命");
    var dotCls = effState === "hands_off" ? "status-dot pulse"
      : (effState === "need_human" || effState === "stalled" ? "status-dot amber" : (effState === "done" ? "status-dot" : "status-dot muted"));
    var cardExtra = effState === "stalled" ? " is-stalled" : (effState === "need_human" ? " is-need-human" : "");
    var pulseTxt = tg.lastActionSummary
      ? (ago.text + " · " + tg.lastActionSummary)
      : (ago.sec !== null ? ago.text : "等待首个真实动作");

    var stepsHtml = "";
    var steps = Array.isArray(tg.steps) ? tg.steps : [];
    if (steps.length > 0) {
      stepsHtml = '<div><div class="glass-section-kicker">阶段进度</div><div class="glass-steps">' +
        steps.map(function (st) {
          var sCls = st.status === "done" ? "done" : (st.status === "in_progress" ? "in_progress" : "pending");
          var mark = st.status === "done" ? SVG.check : "";
          var metaParts = [];
          if (st.detail) metaParts.push(st.detail);
          if (typeof st.elapsedSec === "number") metaParts.push(st.elapsedSec + "s");
          return '<div class="glass-step ' + sCls + '">' +
            '<span class="glass-step-left"><span class="glass-step-mark">' + mark + '</span><span>' + escapeHtml(st.title) + '</span></span>' +
            (metaParts.length ? '<span class="glass-step-meta">' + escapeHtml(metaParts.join(" · ")) + '</span>' : '') +
          '</div>';
        }).join("") +
      '</div></div>';
    }

    var lanesHtml = "";
    var lanes = Array.isArray(tg.lanes) ? tg.lanes : [];
    if (lanes.length > 0) {
      lanesHtml = '<div><div class="glass-section-kicker">并行分路（' + lanes.length + '）</div><div class="glass-lanes">' +
        lanes.map(function (ln) {
          var lAgo = formatAgoSeconds(ln.lastActionAt);
          var lStall = ln.status === "stalled" || (ln.status === "running" && lAgo.sec !== null && lAgo.sec > 60);
          var lCls = lStall ? "stalled" : (ln.status || "running");
          var lLbl = LANE_STATUS_LABEL[lCls] || lCls;
          return '<div class="glass-lane ' + escapeHtml(lCls) + '">' +
            '<div class="glass-lane-left">' +
              '<span class="glass-lane-tag">' + escapeHtml(lLbl) + '</span>' +
              '<span class="glass-lane-name">' + escapeHtml(ln.name) + '</span>' +
              '<span class="glass-lane-step">' + escapeHtml(ln.step || "") + '</span>' +
            '</div>' +
            '<span class="glass-step-meta" data-glass-ago="' + escapeHtml(ln.lastActionAt || "") + '" data-glass-summary="">' + escapeHtml(lAgo.text) + '</span>' +
          '</div>';
        }).join("") +
      '</div></div>';
    }

    var artsHtml = "";
    var arts = Array.isArray(tg.artifacts) ? tg.artifacts : [];
    if (arts.length > 0) {
      artsHtml = '<div><div class="glass-section-kicker">真实产出与痕迹</div><div class="glass-artifacts">' +
        arts.map(function (ar) {
          var kLbl = ART_KIND_LABEL[ar.kind] || "产物";
          return '<span class="glass-artifact" title="' + escapeHtml(ar.path || ar.detail || ar.label) + '">' +
            '<span class="glass-art-kind">' + escapeHtml(kLbl) + '</span>' +
            '<span>' + escapeHtml(ar.label) + '</span>' +
            (ar.detail ? '<span class="glass-art-detail">' + escapeHtml(ar.detail) + '</span>' : '') +
          '</span>';
        }).join("") +
      '</div></div>';
    }

    return '<section class="mag-card glass-card' + cardExtra + snapCls + '" data-mag-module="glass" data-glass-state="' + escapeHtml(effState) + '">' +
      '<div class="mag-card-head">' +
        '<span class="glass-flag ' + escapeHtml(effState) + '" data-glass-flag="true"><span class="' + dotCls + '"></span><span data-glass-flag-text="true">' + escapeHtml(effText) + '</span></span>' +
        buildMagControlsHtml("glass", Boolean(asmEntry && asmEntry.pinned), asmEntry ? asmEntry.trigger : "agent") +
      '</div>' +
      '<div class="glass-header-row">' +
        '<div class="glass-goal">' + escapeHtml(tg.goal || (asmEntry && asmEntry.reason) || "任务进度") + '</div>' +
        '<div class="glass-pulse' + (liveStalled ? ' stalled' : '') + '" data-glass-ago="' + escapeHtml(tg.lastActionAt || "") + '" data-glass-summary="' + escapeHtml(tg.lastActionSummary || "") + '" data-glass-raw-state="' + escapeHtml(tg.attentionState || "idle") + '">' + escapeHtml(pulseTxt) + '</div>' +
      '</div>' +
      stepsHtml +
      lanesHtml +
      artsHtml +
    '</section>';
  }

  function buildModuleSnapCardHtml(entry, snapCls) {
    var id = entry.id;
    var pinned = Boolean(entry.pinned);
    var ctrl = buildMagControlsHtml(id, pinned, entry.trigger);

    if (id === "undo") {
      var u = getUndoAvailability();
      if (u.stateKind === "no-git") {
        return '<section class="mag-card' + snapCls + '" data-mag-module="undo">' +
          '<div class="mag-card-head"><span class="mag-card-title">' + SVG.file + '<span>撤销修改</span></span>' + ctrl + '</div>' +
          '<div class="mag-card-body">' + escapeHtml(u.descText) + '</div>' +
          '<div class="mag-card-foot">' +
            '<span class="deliverable-status-pill">' + escapeHtml(u.statusText) + '</span>' +
            '<button type="button" class="btn-primary" data-ask-ai="enable-git-backup">让 AI 帮我开启备份</button>' +
          '</div>' +
        '</section>';
      }
      var disabledAttr = u.canRevert && !state.reverting ? "" : ' disabled aria-disabled="true"';
      var revertMode = u.undoKind === "worktree_dirty" ? "worktree_dirty" : "";
      var revHash = u.latest ? u.latest.hash : "";
      return '<section class="mag-card' + snapCls + '" data-mag-module="undo">' +
        '<div class="mag-card-head"><span class="mag-card-title">' + SVG.file + '<span>撤销修改</span></span>' + ctrl + '</div>' +
        '<div class="mag-card-body">' + escapeHtml(u.descText) + '</div>' +
        '<div class="mag-card-foot">' +
          '<span class="deliverable-status-pill' + (u.canRevert ? ' ok' : '') + '">' + escapeHtml(u.statusText) + '</span>' +
          '<button type="button" class="btn-secondary" data-revert-hash="' + escapeHtml(revHash) + '" data-revert-mode="' + escapeHtml(revertMode) + '"' + disabledAttr + '>' + escapeHtml(state.reverting ? "正在撤回…" : u.buttonLabel) + '</button>' +
        '</div>' +
      '</section>';
    }

    if (id === "mobile") {
      var m = getMobileUiState();
      var code = String(m.precomputedPairCode || "").trim();
      var displayCode = code ? (code.length === 6 ? (code.slice(0, 3) + " " + code.slice(3)) : code) : (state.mobilePassLoading ? "加载中" : "------");
      var safeHref = isSafePairUri(state.pairUri) ? state.pairUri.trim() : "exo://pair";
      var mobileLinkHtml = isMobileBrowser()
        ? '<div class="shellmind-launch-row">' +
            '<a class="btn-secondary shellmind-link-btn" href="' + escapeHtml(safeHref) + '" data-open-shellmind="1">' + SVG.phone + '<span>在本机 ShellMind 中打开并导入</span></a>' +
          '</div>'
        : '';
      if (m.online) {
        return '<section class="mag-card' + snapCls + '" data-mag-module="mobile">' +
          '<div class="mag-card-head"><span class="mag-card-title">' + SVG.phone + '<span>连接手机</span></span>' + ctrl + '</div>' +
          '<div class="mag-card-body">' + escapeHtml((m.deviceName || "已配对手机") + "在线就绪，可直接查看屏幕、后台执行或推送文件。") + '</div>' +
          mobileLinkHtml +
          '<div class="mag-card-foot">' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn-mini primary" data-mobile-action="snapshot">查看屏幕</button>' +
              '<button type="button" class="btn-mini" data-mobile-action="search">后台执行</button>' +
              '<button type="button" class="btn-mini" data-mobile-action="push">推送文件</button>' +
            '</div>' +
            '<button type="button" class="btn-mini" data-open-pair="1">配对管理</button>' +
          '</div>' +
        '</section>';
      }
      return '<section class="mag-card' + snapCls + '" data-mag-module="mobile">' +
        '<div class="mag-card-head"><span class="mag-card-title">' + SVG.phone + '<span>连接手机</span></span>' + ctrl + '</div>' +
        '<div class="mag-card-body">在手机打开 ShellMind 粘贴配对链接，或输入下方 6 位连接码即可连上电脑。</div>' +
        '<div class="mag-mobile-pair">' +
          '<div>' +
            '<div class="mobile-deck-pair-label">6 位连接码（自动续期）</div>' +
            '<div class="mag-mobile-pair-code" data-pair-code="' + escapeHtml(code) + '">' + escapeHtml(displayCode) + '</div>' +
          '</div>' +
          '<div class="pair-code-actions">' +
            '<button type="button" class="btn-mini primary" data-copy-pair-uri="1">复制配对链接</button>' +
            '<button type="button" class="btn-mini" data-copy-pair-code="1"' + (code ? '' : ' disabled aria-disabled="true"') + '>复制连接码</button>' +
            '<button type="button" class="btn-mini" data-refresh-pair-code="1"' + (state.mobilePassLoading ? ' disabled aria-disabled="true"' : '') + '>换一个</button>' +
          '</div>' +
        '</div>' +
        mobileLinkHtml +
        '<div class="mag-card-foot">' +
          '<span class="deliverable-status-pill">手机连上同一 Wi-Fi 后自动亮起</span>' +
          '<button type="button" class="btn-mini" data-open-pair="1">配对管理</button>' +
        '</div>' +
      '</section>';
    }

    if (id === "memory") {
      var activeList = getActiveMemories();
      var userList = getUserMemories();
      var sortByRecent = function (arr) {
        return arr.slice().sort(function (a, b) {
          return (b.updatedAtMs || 0) - (a.updatedAtMs || 0);
        });
      };
      var latestMem = sortByRecent(userList)[0] || sortByRecent(activeList)[0] || null;
      var propCnt = Array.isArray(state.pendingProposals) ? state.pendingProposals.length : 0;
      var memShowSummary = latestMem && latestMem.text && latestMem.text !== latestMem.title;
      var highlightHtml = latestMem
        ? '<div class="mag-mem-highlight">' +
            '<div class="mag-mem-kicker"><span class="status-dot" style="width:6px;height:6px"></span><span>' + escapeHtml((userList.length > 0 ? "刚刚记住 · " : "现行记忆 · ") + (latestMem.label || "我的记忆")) + '</span></div>' +
            '<div class="mag-mem-title">' + escapeHtml(latestMem.title || "我的记忆") + '</div>' +
            (memShowSummary ? '<div class="mag-mem-summary">' + escapeHtml(latestMem.text) + '</div>' : '') +
          '</div>'
        : '<div class="mag-card-body">还没有记住的个人习惯或背景，平时照常聊天就行，有需要记住的事会自动沉淀到这里。</div>';
      var reasonLine = (entry.reason && entry.reason !== "手动打开" && entry.reason !== "查看我的记忆" && entry.reason !== "已固定在桌面")
        ? '<div class="mag-card-body">' + escapeHtml(entry.reason) + '</div>'
        : '';
      return '<section class="mag-card' + snapCls + '" data-mag-module="memory">' +
        '<div class="mag-card-head"><span class="mag-card-title">' + SVG.bookmark + '<span>我的记忆</span></span>' + ctrl + '</div>' +
        reasonLine +
        highlightHtml +
        '<div class="mag-card-foot">' +
          '<span class="deliverable-status-pill' + (activeList.length > 0 ? ' ok' : '') + '">' + (propCnt > 0 ? (propCnt + ' 条待确认') : ('共 ' + activeList.length + ' 条 · 跨软件同步')) + '</span>' +
          '<button type="button" class="btn-secondary" data-open-cabinet="all">打开记忆柜</button>' +
        '</div>' +
      '</section>';
    }

    if (id === "preview") {
      var pvs = (state.wbState && state.wbState.previews && Array.isArray(state.wbState.previews.versions)) ? state.wbState.previews.versions : [];
      var latestPv = pvs.length ? pvs[pvs.length - 1] : null;
      return '<section class="mag-card' + snapCls + '" data-mag-module="preview">' +
        '<div class="mag-card-head"><span class="mag-card-title">' + SVG.grid + '<span>预览</span></span>' + ctrl + '</div>' +
        '<div class="mag-card-body">' + (latestPv ? ('最新成品：' + escapeHtml(latestPv.label || latestPv.filePath || "预览页") + '（共 ' + pvs.length + ' 项）') : '当前暂无已登记成品，生成网页原型、图集或表格后将自动同步到这里。') + '</div>' +
        '<div class="mag-card-foot">' +
          '<span class="deliverable-status-pill">' + pvs.length + ' 项成品</span>' +
          '<button type="button" class="btn-secondary" data-action="open-preview">打开预览画板</button>' +
        '</div>' +
      '</section>';
    }

    if (id === "fleet") {
      var shells = (state.capabilities && Array.isArray(state.capabilities.connectedShells)) ? state.capabilities.connectedShells : [];
      var activeN = (state.vitals && typeof state.vitals.activeTasksCount === "number") ? state.vitals.activeTasksCount : 0;
      var names = shells.map(friendlyShellName).join(" · ") || "独立中枢待命";
      return '<section class="mag-card' + snapCls + '" data-mag-module="fleet">' +
        '<div class="mag-card-head"><span class="mag-card-title">' + SVG.terminal + '<span>任务协作图</span></span>' + ctrl + '</div>' +
        '<div class="mag-card-body">在线入口：' + escapeHtml(names) + '；当前活跃任务 ' + activeN + ' 项。</div>' +
        '<div class="mag-card-foot">' +
          '<span class="deliverable-status-pill">' + shells.length + ' 个客户端在线</span>' +
          '<button type="button" class="btn-secondary" data-action="open-monitor">查看运行状态</button>' +
        '</div>' +
      '</section>';
    }

    return "";
  }

  function renderMagneticDeck() {
    var root = $("magneticDeck");
    if (!root) return;
    var snap = state.surface;
    if (!snap) { root.innerHTML = ""; return; }
    var assembled = Array.isArray(snap.assembled) ? snap.assembled : [];
    var tg = snap.taskGlass || {};
    var glassEntry = null;
    var subEntries = [];
    for (var i = 0; i < assembled.length; i += 1) {
      if (assembled[i].id === "glass") glassEntry = assembled[i];
      else subEntries.push(assembled[i]);
    }

    var showGlass = Boolean(glassEntry);
    if (!showGlass && subEntries.length === 0) {
      root.innerHTML = "";
      state.seenAssembledIds = {};
      return;
    }

    var nextSeen = {};
    var parts = [];
    if (showGlass) {
      var gSnap = state.seenAssembledIds.glass ? "" : " snap-in";
      nextSeen.glass = true;
      parts.push(buildTaskGlassCardHtml(tg, glassEntry, gSnap));
    }
    if (subEntries.length > 0) {
      var cards = [];
      for (var k = 0; k < subEntries.length; k += 1) {
        var entry = subEntries[k];
        var cls = state.seenAssembledIds[entry.id] ? "" : " snap-in";
        nextSeen[entry.id] = true;
        var cardHtml = buildModuleSnapCardHtml(entry, cls);
        if (cardHtml) cards.push(cardHtml);
      }
      if (cards.length > 0) parts.push('<div class="mag-grid">' + cards.join("") + '</div>');
    }
    state.seenAssembledIds = nextSeen;
    root.innerHTML = parts.join("");
  }

  function tickGlassPulses() {
    var nodes = document.querySelectorAll("[data-glass-ago]");
    for (var i = 0; i < nodes.length; i += 1) {
      var el = nodes[i];
      var iso = el.getAttribute("data-glass-ago") || "";
      if (!iso) continue;
      var summary = el.getAttribute("data-glass-summary") || "";
      var ago = formatAgoSeconds(iso);
      el.textContent = summary ? (ago.text + " · " + summary) : ago.text;
      var rawState = el.getAttribute("data-glass-raw-state") || "";
      if (rawState === "hands_off" && ago.sec !== null && ago.sec > 60) {
        el.classList.add("stalled");
        var card = el.closest(".glass-card");
        if (card && card.getAttribute("data-glass-state") !== "stalled") {
          card.setAttribute("data-glass-state", "stalled");
          card.classList.add("is-stalled");
          var flag = card.querySelector("[data-glass-flag]");
          var flagTxt = card.querySelector("[data-glass-flag-text]");
          if (flag) flag.className = "glass-flag stalled";
          if (flagTxt) flagTxt.textContent = "已停顿，可能在等待响应";
        }
      }
    }
  }

  /* ===== Center Stream, Live Bar & Undo Deliverable Card ===== */
  function renderLiveBar() {
    var activeCount = (state.vitals && typeof state.vitals.activeTasksCount === "number") ? state.vitals.activeTasksCount : 0;
    var isRunning = activeCount > 0 || state.localRunning;
    var bar = $("liveBar");
    if (!bar) return;
    bar.classList.toggle("visible", isRunning);
    if (!isRunning) return;
    var titleEl = $("liveTitle");
    if (titleEl) {
      if (activeCount > 0) {
        titleEl.innerHTML = "正在协同处理 " + activeCount + " 项任务" +
          (state.localTaskSummary ? ' <span class="live-bar-sub">· ' + escapeHtml(state.localTaskSummary) + '</span>' : '');
      } else {
        titleEl.innerHTML = "正在转发指令至已连接的 AI 软件" +
          (state.localTaskSummary ? ' <span class="live-bar-sub">· ' + escapeHtml(state.localTaskSummary) + '</span>' : '');
      }
    }
  }

  function handleLiveHostTransition() {
    if (!isDesktopApp()) return;
    var truth = getDesktopConnectionTruth();
    var currentLiveIds = truth.liveShells.map(function (s) { return String(s.hostId || "").toLowerCase(); }).filter(Boolean);
    var newlyOnline = [];
    for (var i = 0; i < truth.liveShells.length; i += 1) {
      var sid = String(truth.liveShells[i].hostId || "").toLowerCase();
      if (sid && state.knownLiveHostIds.indexOf(sid) < 0) {
        newlyOnline.push(truth.liveShells[i]);
      }
    }
    var hadPending = state.wasPendingRestart;
    state.knownLiveHostIds = currentLiveIds;
    state.wasPendingRestart = Boolean(truth.pendingRestart.length > 0 && !truth.liveDispatchable);
    if (hadPending && newlyOnline.length > 0) {
      var hit = newlyOnline.find(function (s) { return String(s.hostId || "").toLowerCase() === "dsh"; }) || newlyOnline[0];
      var hitName = String(hit.hostId || "").toLowerCase() === "dsh"
        ? "DeepSeek Harness (DSH)"
        : (hit.hostName || friendlyShellName(hit));
      state.wantDirectBrainForm = false;
      showToast(hitName + " 已自动连上，现在可以直接用了");
    }
  }

  function refreshDesktopDiscovery() {
    if (!isDesktopApp()) return Promise.resolve();
    return fetchJson("/api/exoskeleton/desktop/discover-ais").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.desktopDiscovery = res.data;
        handleLiveHostTransition();
        renderMembersFooter();
        renderCockpitStream();
      }
    });
  }

  function recheckLiveAiAfterRestart() {
    if (state.desktopCheckingRestart) return;
    state.desktopCheckingRestart = true;
    renderCockpitStream();
    Promise.all([
      refreshWorkbenchState(),
      refreshVitals(false),
      refreshDesktopDiscovery()
    ]).then(function () {
      state.desktopCheckingRestart = false;
      var truth = getDesktopConnectionTruth();
      if (truth.liveDispatchable) {
        var liveName = String(truth.liveDispatchable.hostId || "").toLowerCase() === "dsh"
          ? "DeepSeek Harness (DSH)"
          : (truth.liveDispatchable.hostName || friendlyShellName(truth.liveDispatchable));
        showToast(liveName + " 已自动连上，现在可以直接用了");
      } else if (truth.pendingRestart.length > 0) {
        showToast("还没收到 " + truth.pendingRestart[0].name + " 上线信号，确认已彻底关闭并重新打开它，我也会继续盯着");
      } else {
        showToast("状态已刷新");
      }
      renderMembersFooter();
      renderCockpitStream();
    });
  }

  function refreshDirectBrain() {
    if (isEmbeddedHost()) return Promise.resolve();
    return fetchJson("/api/exoskeleton/desktop/direct-brain").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.directBrain = res.data;
        renderMembersFooter();
        renderCockpitStream();
      }
    });
  }

  function connectDetectedAis() {
    if (state.desktopConnecting) return;
    var targets = getDesktopConnectionTruth().uninstalledAuto;
    if (targets.length === 0) {
      refreshDesktopDiscovery();
      return;
    }
    state.desktopConnecting = true;
    renderCockpitStream();
    Promise.all(targets.map(function (item) {
      return fetchJson("/api/exoskeleton/desktop/connect-ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id: item.id })
      });
    })).then(function (results) {
      state.desktopConnecting = false;
      var okNames = [];
      var needsRestart = false;
      var customMsg = "";
      for (var i = 0; i < results.length; i += 1) {
        if (results[i].ok && results[i].data && results[i].data.ok) {
          okNames.push(results[i].data.name || targets[i].name);
          if (results[i].data.needsRestart) needsRestart = true;
          if (!customMsg && results[i].data.message) customMsg = results[i].data.message;
        }
      }
      if (okNames.length > 0) {
        state.wasPendingRestart = needsRestart;
        showToast(okNames.length === 1 && customMsg
          ? customMsg
          : ("已把外骨骼装进 " + okNames.join("、") + "（原配置已自动备份），重启一次就能自动连上"));
        return Promise.all([
          refreshWorkbenchState(),
          refreshDesktopDiscovery(),
          refreshOnboarding()
        ]).then(function () {
          renderMembersFooter();
          renderCockpitStream();
        });
      }
      var firstErr = results[0] && results[0].data && results[0].data.error;
      showToast(firstErr || "安装未完成，请稍后重试");
      renderCockpitStream();
    });
  }

  function installCustomDirHost() {
    if (state.customDirBusy) return;
    var sel = $("customDirHostSelect");
    var inp = $("customDirPathInput");
    var id = sel ? String(sel.value || "dsh").trim() : (state.customDirTargetId || "dsh");
    var customDir = inp ? String(inp.value || "").trim() : String(state.customDirInput || "").trim();
    state.customDirTargetId = id;
    state.customDirInput = customDir;
    if (!customDir) { showToast("请先粘贴你电脑上的安装或配置目录路径"); return; }
    state.customDirBusy = true;
    renderCockpitStream();
    fetchJson("/api/exoskeleton/desktop/connect-ai", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id, customDir: customDir })
    }).then(function (res) {
      state.customDirBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.customDirOpen = false;
        state.wasPendingRestart = Boolean(res.data.needsRestart);
        showToast(res.data.message || "已装入指定目录，重启一次软件即可连上");
        return Promise.all([
          refreshWorkbenchState(),
          refreshDesktopDiscovery(),
          refreshOnboarding()
        ]).then(function () {
          renderMembersFooter();
          renderCockpitStream();
        });
      }
      showToast((res.data && res.data.error) || "指定目录安装失败，请检查路径后重试");
      renderCockpitStream();
    });
  }

  function getUniversalAgentPromptText() {
    var ep = getDesktopConnectionTruth().localEndpoint;
    if (ep && ep.universalAgentPrompt) return ep.universalAgentPrompt;
    var origin = state.daemonOrigin || (typeof window !== "undefined" && window.location ? window.location.origin : "");
    return "请帮我把我当前正在用的这个 AI 软件接入本机桌面外骨骼核心（本机地址：" + (origin || "请读取本机 ~/.exoskeleton/runtime.json") + "）。不要去访问 GitHub，直接按本机能力说明和本地教具接通并完成自检，接通后用大白话带我上手。";
  }

  function saveDirectBrainKey() {
    if (state.directBrainBusy) return;
    var input = $("directBrainKeyInput");
    var key = input ? input.value.trim() : "";
    if (!key) { showToast("请先粘贴接入密码（API Key）"); return; }
    state.directBrainBusy = true;
    renderCockpitStream();
    fetchJson("/api/exoskeleton/desktop/direct-brain", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ apiKey: key })
    }).then(function (res) {
      state.directBrainBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.directBrain = res.data;
        state.freeBrowseMode = false;
        state.wantDirectBrainForm = false;
        state.desktopConnectedJustNow = true;
        showToast(res.data.message || "已保存接入密码，现在可以直接聊了");
        renderMembersFooter();
      } else {
        showToast((res.data && res.data.error) || "保存接入密码失败，请检查内容");
      }
      renderCockpitStream();
    });
  }

  function handleDesktopIcebreaker(kind, label) {
    var hasRealAi = Boolean(getDispatchableHost() || (state.directBrain && state.directBrain.configured));
    if (kind === "deai") {
      if (hasRealAi) {
        sendPrompt(DSH_DEAI_COPY_PROMPT);
      } else {
        openKitsModal("academic-writing-kit");
      }
      return;
    }
    if (state.freeBrowseMode && !hasRealAi) {
      var demoMap = {
        habit: "免费体验模式：平常你交代一句「以后汇报先说结论」，我会自动记进「记住的事」里，之后不管换哪款 AI 都不用重复说话。当前不会写入你电脑里的真实记录，填上接入密码或连上 AI 后就会正式生效。",
        loop: "免费体验模式：需要反复微调的任务，我会每轮先存一份原件，不满意随时退回上一轮，你点头满意才收尾。当前只做画面演示，不会改动你的真实文件。",
        phone: "免费体验模式：配好手机后，出门在手机上也能看进度和点确认小弹窗，电脑和手机两边实时同步。"
      };
      var demoTopic = getActiveTopic();
      if (!demoTopic) {
        demoTopic = { id: "demo-" + Date.now(), title: "免费体验", updatedAt: new Date().toISOString(), messages: [], ephemeral: true };
        state.topics.unshift(demoTopic);
        state.activeTopicId = demoTopic.id;
      }
      demoTopic.messages.push(
        { id: "du-" + Date.now(), role: "user", text: label, at: new Date().toISOString() },
        { id: "da-" + (Date.now() + 1), role: "assistant", text: demoMap[kind] || demoMap.habit, at: new Date().toISOString() }
      );
      renderCockpitStream();
      scrollStageToBottom();
      return;
    }
    var targetMod = kind === "habit" ? "memory" : (kind === "loop" ? "glass" : (kind === "phone" ? "mobile" : "preview"));
    var asmBody = { modules: [targetMod], trigger: "human", reason: label };
    if (targetMod === "glass") {
      asmBody.taskGlass = { goal: label, attentionState: "hands_off", attentionText: "已为你展开任务进度卡片", lastActionSummary: "准备开始第一轮微调" };
    }
    assembleSurface(asmBody, "已为你展开对应卡片");
    if (hasRealAi) {
      sendPrompt(label);
      return;
    }
    var topic = getActiveTopic();
    if (!topic) {
      topic = { id: "t-" + Date.now(), title: label.slice(0, 22), updatedAt: new Date().toISOString(), messages: [] };
      state.topics.unshift(topic);
      state.activeTopicId = topic.id;
    }
    topic.messages.push(
      { id: "u-" + Date.now(), role: "user", text: label, at: new Date().toISOString() },
      { id: "a-" + (Date.now() + 1), role: "assistant", text: "我已经帮你把对应的卡片亮在上面了。现在你在连上的 AI 软件里正常开聊，两边记录都会实时同步。", at: new Date().toISOString() }
    );
    saveLocalTopics();
    renderSidebarTopics();
    renderCockpitStream();
    scrollStageToBottom();
  }

  function buildDesktopKitsCardBtnHtml(labelText) {
    return '<button type="button" class="desktop-kits-card-btn" data-open-kits="1" data-preferred-kit="academic-writing-kit">' +
      '<span class="desktop-kits-card-main">' +
        '<span class="desktop-kits-card-title">' + escapeHtml(labelText) + '</span>' +
        '<span class="desktop-kits-card-sub">不连 AI、不用翻墙，现在就能翻 5 篇教程和现场测论文</span>' +
      '</span>' +
      '<span class="desktop-kits-card-tag">免联网可用</span>' +
    '</button>';
  }

  function buildDesktopAgentPromptCardHtml(ep) {
    var promptText = getUniversalAgentPromptText();
    var detailRows = [];
    if (ep) {
      if (ep.origin) detailRows.push({ k: "本机核心地址", v: ep.origin });
      if (ep.adapterSpecUrl) detailRows.push({ k: "能力说明接口", v: ep.adapterSpecUrl });
      if (ep.mcpHttpUrl) detailRows.push({ k: "本机 MCP 接口", v: ep.mcpHttpUrl });
      if (ep.runtimeFilePath) detailRows.push({ k: "运行状态文件", v: ep.runtimeFilePath });
      if (ep.agentsGuidePath) detailRows.push({ k: "本机协作总指南（AGENTS.md）", v: ep.agentsGuidePath });
      if (ep.adapterKitPath) detailRows.push({ k: "接入教具（ADAPTER_KIT.md）", v: ep.adapterKitPath });
      if (ep.academicKitPath) detailRows.push({ k: "去 AI 味儿教具（ACADEMIC_WRITING_KIT.md）", v: ep.academicKitPath });
    }
    var detailsHtml = detailRows.length > 0
      ? '<details class="desktop-endpoint-details">' +
          '<summary>给 AI 看的本机接入口明细</summary>' +
          '<div class="desktop-endpoint-list">' +
            detailRows.map(function (r) {
              return '<div class="desktop-endpoint-row"><b>' + escapeHtml(r.k) + '</b><span>' + escapeHtml(r.v) + '</span></div>';
            }).join("") +
          '</div>' +
        '</details>'
      : "";
    return '<div class="desktop-agent-card" id="desktopAgentPromptCard">' +
      '<div class="desktop-agent-card-title">不知道怎么连，或用的是其他 AI 软件？把这句话直接发给你的 AI</div>' +
      '<div class="desktop-agent-prompt" id="universalAgentPromptText">' + escapeHtml(promptText) + '</div>' +
      '<button type="button" class="desktop-agent-copy-btn" id="copyUniversalPromptBtn" data-copy-universal-prompt="1">一键复制发给我的 AI</button>' +
      '<div class="desktop-agent-hint">不管你用的是 DSH、反重力、Cursor、Claude 还是其他任何 AI，把上面这句话发给它就行——里面已经写好这台电脑上的本机接入口和离线教具位置，不用翻墙，AI 会照着教具自己把插件壳接好并教你下一步怎么用。</div>' +
      detailsHtml +
    '</div>';
  }

  function buildDesktopParallelEntriesHtml() {
    var customPanel = state.customDirOpen
      ? '<div class="desktop-inline-panel" id="customDirPanel">' +
          '<div class="desktop-agent-card-title">手动指定 DSH 或 Antigravity 目录</div>' +
          '<div class="desktop-custom-row">' +
            '<select class="host-select" id="customDirHostSelect" aria-label="选择目标软件">' +
              '<option value="dsh"' + (state.customDirTargetId === "dsh" ? " selected" : "") + '>DeepSeek Harness (DSH)</option>' +
              '<option value="antigravity"' + (state.customDirTargetId === "antigravity" ? " selected" : "") + '>Antigravity（反重力）</option>' +
            '</select>' +
            '<input type="text" class="desktop-custom-input" id="customDirPathInput" value="' + escapeHtml(state.customDirInput) + '" placeholder="粘贴 .dsh、profiles/desktop 或 plugins 目录路径" autocomplete="off" />' +
            '<button type="button" class="btn-primary" id="submitCustomDirBtn" data-submit-custom-dir="1"' + (state.customDirBusy ? ' disabled aria-disabled="true"' : '') + '>' +
              (state.customDirBusy ? "正在安装…" : "定向装进去") +
            '</button>' +
          '</div>' +
          '<div class="desktop-status-note">装前会自动备份原有配置，不会覆盖你已有插件。</div>' +
        '</div>'
      : "";

    var guideHtml = state.directBrainGuideOpen
      ? '<div class="brain-guide-box" id="directBrainGuide">' +
          '<div>1. 打开下面任意一个官网登录账号，新建一个接入密码并复制；</div>' +
          '<div>2. 回到这里粘贴进上方输入框，点「连上开聊」即可使用。</div>' +
          '<div class="brain-guide-links">' +
            '<a class="brain-guide-link" href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">前往 DeepSeek 官网领取</a>' +
            '<a class="brain-guide-link" href="https://aistudio.google.com/apikey" target="_blank" rel="noopener noreferrer">前往 Google AI Studio 领取</a>' +
          '</div>' +
        '</div>'
      : "";

    var brainPanel = state.wantDirectBrainForm
      ? '<div class="desktop-inline-panel" id="directBrainInlinePanel">' +
          '<div class="desktop-agent-card-title">填一个 AI 接入密码，马上就能开聊</div>' +
          '<div class="brain-key-box" style="max-width:none">' +
            '<input type="password" class="brain-key-input" id="directBrainKeyInput" placeholder="粘贴接入密码（API Key）" autocomplete="off" />' +
            '<button type="button" class="btn-primary" id="saveDirectBrainBtn" data-save-direct-brain="1"' + (state.directBrainBusy ? ' disabled aria-disabled="true"' : '') + '>' +
              (state.directBrainBusy ? "正在保存…" : "连上开聊") +
            '</button>' +
          '</div>' +
          '<div class="brain-sub-actions" style="justify-content:flex-start">' +
            '<button type="button" class="btn-secondary" id="toggleBrainGuideBtn" data-toggle-brain-guide="1">带我 30 秒领一个</button>' +
            '<button type="button" class="btn-secondary" id="enterFreeBrowseBtn" data-enter-free-browse="1">先免费逛逛</button>' +
          '</div>' +
          guideHtml +
        '</div>'
      : "";

    return buildDesktopKitsCardBtnHtml("免联网打开内置教具（论文去 AI 味儿 5 篇教程 + 本地测稿）") +
      '<div class="desktop-sub-links">' +
        '<button type="button" class="plateau-hint-btn" id="toggleCustomDirBtn" data-toggle-custom-dir="1">' +
          (state.customDirOpen ? "收起手动指定目录" : "没搜到 DSH / 反重力？手动指定目录") +
        '</button>' +
        customPanel +
        '<button type="button" class="plateau-hint-btn" id="toggleDirectBrainBtn" data-toggle-direct-brain="1">' +
          (state.wantDirectBrainForm ? "收起接入密码表单" : "电脑里一台 AI 软件都没装？粘贴接入密码在这里直接聊") +
        '</button>' +
        brainPanel +
      '</div>';
  }

  function buildDesktopFirstRunHtml() {
    var truth = getDesktopConnectionTruth();
    var disc = truth.disc;
    var liveDispatchable = truth.liveDispatchable;
    var liveAnyShells = truth.liveShells;
    var brainReady = Boolean(truth.brain);
    var uninstalledAuto = truth.uninstalledAuto;
    var pendingRestart = truth.pendingRestart;

    // 态 4：真正活体可对话 AI 在线 / 已填直连接入密码 / 免费逛逛体验态
    if (liveDispatchable || brainReady || state.freeBrowseMode) {
      var iceHtml = DESKTOP_ICEBREAKERS.map(function (item) {
        return '<button type="button" class="icebreaker-chip" data-desktop-icebreaker="' + escapeHtml(item.kind) + '">' + escapeHtml(item.label) + '</button>';
      }).join("");
      var readyTitle = state.freeBrowseMode && !liveDispatchable && !brainReady
        ? "先随便逛逛试试"
        : ("已连上 " + (liveDispatchable ? (liveDispatchable.hostName || friendlyShellName(liveDispatchable)) : (truth.brain.providerName || "直连模型")) + "，想先办哪件小事？");
      var subText = state.freeBrowseMode && !liveDispatchable && !brainReady
        ? "当前是零污染免费体验模式，点下面任意一句看看效果，随时可填接入密码正式启用。"
        : "点下面任意一句立刻开干，也可以直接在底部输入框说话。";
      var browseAction = state.freeBrowseMode && !liveDispatchable && !brainReady
        ? '<button type="button" class="plateau-hint-btn" data-exit-free-browse="1">填写接入密码正式启用</button>'
        : '<button type="button" class="plateau-hint-btn" data-open-deck-menu="1">也可以点右上角「功能面板」按需自选</button>';
      return '<div class="desktop-onb-card" id="firstRunPlateau" data-empty-kind="desktop-icebreakers">' +
        '<div class="plateau-head"><span class="status-dot breathe"></span><h2 class="plateau-title">' + escapeHtml(readyTitle) + '</h2></div>' +
        '<p class="desktop-onb-desc">' + escapeHtml(subText) + '</p>' +
        '<div class="icebreaker-grid">' + iceHtml + '</div>' +
        browseAction +
        '<button type="button" class="plateau-hint-btn" data-open-kits="1" data-preferred-kit="academic-writing-kit">免联网打开内置教具（论文去 AI 味儿 5 篇教程 + 本地测稿）</button>' +
      '</div>';
    }

    // 态 0：正在检查电脑里已经安装的 AI 软件（绝不抢跑亮假绿灯）
    if (!disc) {
      return '<div class="desktop-onb-card" id="firstRunPlateau" data-empty-kind="desktop-loading">' +
        '<div class="plateau-head"><span class="status-dot muted"></span><h2 class="plateau-title">正在检查电脑里已经安装的 AI 软件…</h2></div>' +
        '<p class="desktop-onb-desc">马上就好，不会联网，也不会改动你现有的软件配置。</p>' +
        buildDesktopKitsCardBtnHtml("免联网打开内置教具（论文去 AI 味儿 5 篇教程 + 本地测稿）") +
      '</div>';
    }

    // 未连上可对话活体 AI：区块 A（一等宿主 DSH/反重力） + 区块 B（永远直达的发给 AI 一键口令） + 区块 C（零门槛并行入口）
    var sectionAHtml = "";
    var emptyKind = "desktop-agent-handoff";
    if (pendingRestart.length > 0) {
      emptyKind = "desktop-pending-restart";
      var pendNames = pendingRestart.map(function (x) { return x.name; }).join("、");
      var primaryPend = pendingRestart[0].name;
      sectionAHtml =
        '<div class="plateau-head"><span class="status-dot amber breathe-amber"></span><h2 class="plateau-title">已装进 ' + escapeHtml(pendNames) + '，重启一次就会自动连上</h2></div>' +
        '<p class="desktop-onb-desc">原有配置已自动留好备份。把电脑里开着的 ' + escapeHtml(primaryPend) + ' 彻底关掉再重新打开，我会一直守在这里自动感应它上线。</p>' +
        '<div class="desktop-action-row">' +
          '<button type="button" class="btn-primary" id="recheckLiveAiBtn" data-recheck-live-ai="1"' + (state.desktopCheckingRestart ? ' disabled aria-disabled="true"' : '') + '>' +
            (state.desktopCheckingRestart ? "正在重新检查…" : "我重启好了，重新检查") +
          '</button>' +
        '</div>';
    } else if (uninstalledAuto.length > 0) {
      emptyKind = "desktop-discover";
      var names = uninstalledAuto.map(function (x) { return x.name; }).join("、");
      sectionAHtml =
        '<div class="plateau-head"><span class="status-dot muted"></span><h2 class="plateau-title">找到你电脑里的 ' + escapeHtml(names) + '，先一键装进去</h2></div>' +
        '<p class="desktop-onb-desc">自动留好原配置备份，不用翻墙、不用改代码；装完重启一下它，两边就会自动打通。</p>' +
        '<button type="button" class="plateau-cta" id="desktopConnectAiBtn" data-desktop-connect-ai="1"' + (state.desktopConnecting ? ' disabled aria-disabled="true"' : '') + '>' +
          (state.desktopConnecting ? ("正在装进 " + escapeHtml(names) + "…") : ("一键装进 " + escapeHtml(names))) +
        '</button>';
    } else if (liveAnyShells.length > 0) {
      emptyKind = "desktop-monitor-only";
      var monitorNames = liveAnyShells.map(function (s) { return s.hostName || friendlyShellName(s); }).join("、");
      sectionAHtml =
        '<div class="plateau-head"><span class="status-dot"></span><h2 class="plateau-title">已连上 ' + escapeHtml(monitorNames) + '</h2></div>' +
        '<p class="desktop-onb-desc">已连上 ' + escapeHtml(monitorNames) + '（请在 ' + escapeHtml(monitorNames) + ' 对话框里聊天，右侧卡片与记忆会实时同步）。</p>';
    } else {
      sectionAHtml =
        '<div class="plateau-head"><span class="status-dot muted"></span><h2 class="plateau-title">桌面外骨骼已待命，连上你的 AI 就能开干</h2></div>' +
        '<p class="desktop-onb-desc">把下面这句话发给你平时用的 AI，它就能直接按这台电脑里的离线教具帮你接好，不用翻墙。</p>';
    }

    var monitorSyncNote = (liveAnyShells.length > 0 && emptyKind !== "desktop-monitor-only")
      ? '<div class="desktop-status-note">当前已同步 ' + escapeHtml(liveAnyShells.map(friendlyShellName).join("、")) + ' 的记忆卡片。</div>'
      : "";

    return '<div class="desktop-onb-card" id="firstRunPlateau" data-empty-kind="' + emptyKind + '">' +
      sectionAHtml +
      monitorSyncNote +
      buildDesktopAgentPromptCardHtml(truth.localEndpoint) +
      buildDesktopParallelEntriesHtml() +
    '</div>';
  }

  function buildFirstRunPlateauHtml() {
    if (isDesktopApp()) return buildDesktopFirstRunHtml();
    var embedded = isEmbeddedHost();
    var descText = embedded
      ? "平时不用管这里，照常在左边聊天就行。需要记习惯、连手机、撤改动或做循环流程时，这里会自动亮出对应的卡片。"
      : "在下方直接开聊，或用你常用的 AI 软件连进来；需要记习惯、连手机或做流程时，对应卡片会自动亮出。";
    var ctaText = state.plateauSending
      ? "正在发给 AI…"
      : (embedded ? "让左边的 AI 带我试一次" : "让 AI 带我试一次");
    return '<div class="plateau-card" id="firstRunPlateau" data-empty-kind="first-run">' +
      '<div class="plateau-head"><span class="status-dot breathe"></span><h2 class="plateau-title">外骨骼已就绪</h2></div>' +
      '<p class="plateau-desc">' + escapeHtml(descText) + '</p>' +
      '<button type="button" class="plateau-cta" id="plateauTryBtn" data-plateau-try="1"' + (state.plateauSending ? ' disabled aria-disabled="true"' : '') + '>' + escapeHtml(ctaText) + '</button>' +
      '<button type="button" class="plateau-hint-btn" data-open-deck-menu="1">熟手可随时点右上角「功能面板」按需自选</button>' +
    '</div>';
  }

  function buildVeteranIdleHtml() {
    var activeCount = getActiveMemories().length;
    return '<div class="veteran-idle-card" id="veteranIdleState" data-empty-kind="veteran">' +
      '<div class="veteran-idle-status">' +
        '<span class="status-dot breathe"></span>' +
        '<span>外骨骼安静待命中 · 有进度、待拍板或改动时会自动亮出</span>' +
      '</div>' +
      '<div class="veteran-pills">' +
        '<button type="button" class="veteran-pill" data-quick-assemble="memory">打开我的记忆（' + activeCount + ' 条）</button>' +
        '<button type="button" class="veteran-pill" data-quick-assemble="mobile">连接手机</button>' +
      '</div>' +
    '</div>';
  }

  function renderCockpitStream() {
    renderMagneticDeck();
    renderRemoteHostCard();
    var streamEl = $("cockpitStream");
    var container = $("streamMessages");
    if (!container) return;
    var topic = getActiveTopic();
    var assembled = (state.surface && Array.isArray(state.surface.assembled)) ? state.surface.assembled : [];
    var hasAssembledCards = assembled.length > 0;
    var hasPendingDecisions = collectPendingQuestions().length > 0 || (Array.isArray(state.pendingProposals) && state.pendingProposals.length > 0);
    var hasMessages = Boolean(topic && Array.isArray(topic.messages) && topic.messages.length > 0);
    var hasRemote = shouldShowRemoteHostCard();

    if (!hasAssembledCards && !hasPendingDecisions && !hasMessages && !hasRemote) {
      if (streamEl) streamEl.classList.add("is-empty");
      if (isDesktopApp()) {
        var truth = getDesktopConnectionTruth();
        var hasDirectDesktopAi = Boolean(truth.liveDispatchable || truth.brain || state.freeBrowseMode);
        if (!hasDirectDesktopAi) {
          container.innerHTML = buildDesktopFirstRunHtml();
          return;
        }
      }
      var userMems = getUserMemories();
      var mobileConnected = hasPairedMobileHistory();
      var hasActiveTask = Boolean((state.vitals && state.vitals.activeTasksCount > 0) || state.localRunning);
      var isFirstRun = userMems.length === 0 && !mobileConnected && !hasActiveTask && !state.hasDoneOnce;
      container.innerHTML = isFirstRun ? buildFirstRunPlateauHtml() : buildVeteranIdleHtml();
      return;
    }

    if (streamEl) streamEl.classList.remove("is-empty");
    if (!hasMessages) {
      container.innerHTML = "";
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
        parts.push(
          '<div class="ai-block">' +
            '<div class="ai-prose">' + escapeHtml(msg.text) + '</div>' +
            buildMemoryRefsHtml(msg.id || ("m-" + i), msg.memoryRefs) +
          '</div>'
        );
      }
    }
    container.innerHTML = parts.join("");
  }

  function isCommitRevertable(commit) {
    if (!commit || !commit.canRevert) return false;
    if (typeof commit.filesChanged === "number" && commit.filesChanged <= 0) return false;
    return Boolean(commit.hash);
  }

  function getUndoAvailability() {
    var u = state.undo;
    if (!u) {
      return {
        stateKind: "loading",
        undoKind: "none",
        canRevert: false,
        latest: null,
        dirtyCount: 0,
        dirtyFiles: [],
        buttonLabel: "撤销改动",
        statusText: "正在检查本地改动快照…",
        descText: "正在读取当前工作区版本记录，确认有可撤回改动后按钮会自动亮起。"
      };
    }
    if (!u.isGitRepo) {
      return {
        stateKind: "no-git",
        undoKind: "none",
        canRevert: false,
        latest: null,
        dirtyCount: 0,
        dirtyFiles: [],
        buttonLabel: "撤销改动",
        statusText: "当前目录未启用 Git",
        descText: "当前工作区尚未启用 Git 版本留档，启用后每次文件改动都会自动留存快照，不满意可随时一键撤回。"
      };
    }
    var dirtyCount = typeof u.dirtyCount === "number" && u.dirtyCount > 0 ? u.dirtyCount : 0;
    var dirtyFiles = Array.isArray(u.dirtyFiles) ? u.dirtyFiles : [];
    var commits = Array.isArray(u.commits) ? u.commits : [];
    var latest = null;
    for (var i = 0; i < commits.length; i += 1) {
      if (isCommitRevertable(commits[i])) {
        latest = commits[i];
        break;
      }
    }
    if (dirtyCount > 0 && u.canUndo !== false && u.undoKind === "worktree_dirty") {
      var previewNames = dirtyFiles.slice(0, 4).join("、") + (dirtyFiles.length > 4 ? " 等" : "");
      return {
        stateKind: "dirty_ready",
        undoKind: "worktree_dirty",
        canRevert: !state.reverting,
        latest: latest,
        dirtyCount: dirtyCount,
        dirtyFiles: dirtyFiles,
        buttonLabel: state.reverting ? "备份撤回中…" : "撤销这次未提交改动",
        statusText: state.reverting ? "正在备份并恢复工作区…" : ("检测到 " + dirtyCount + " 处未提交改动 · 可无损一键撤回"),
        descText: (previewNames ? ("涉及文件：" + previewNames + "。") : "") + "点击后会先自动把当前改动收进本地暂存备份，工作区瞬间回到修改前的干净状态，随时可找回。"
      };
    }
    if (u.clean === false && dirtyCount > 0) {
      return {
        stateKind: "dirty",
        undoKind: "none",
        canRevert: false,
        latest: latest,
        dirtyCount: dirtyCount,
        dirtyFiles: dirtyFiles,
        buttonLabel: "撤销改动",
        statusText: "有 " + dirtyCount + " 处未提交改动 · 尚未建立初始提交",
        descText: "当前仓库还没有初始建档记录，暂无法自动暂存备份未提交改动。"
      };
    }
    if (!latest) {
      return {
        stateKind: "clean-empty",
        undoKind: "none",
        canRevert: false,
        latest: null,
        dirtyCount: 0,
        dirtyFiles: [],
        buttonLabel: "撤销改动",
        statusText: "工作区干净，暂无可撤回改动",
        descText: "当前工作区没有可撤回的变更文件，有新改动留档后「撤销改动」按钮会自动亮起。"
      };
    }
    return {
      stateKind: "ready",
      undoKind: "commit_revert",
      canRevert: !state.reverting,
      latest: latest,
      dirtyCount: 0,
      dirtyFiles: [],
      buttonLabel: state.reverting ? "撤回中…" : "撤销改动",
      statusText: state.reverting ? "正在安全撤回改动…" : "工作区干净 · 已留存改前快照",
      descText: "本次涉及 " + (latest.filesChanged || 1) + " 个文件变动（记录 " + latest.shortHash + "）。不满意可随时一键无损撤回。"
    };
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
      var statusCls = (item.connected || item.detected) ? "discovery-status" : "discovery-status muted";
      return '<div class="discovery-row" data-tool-id="' + escapeHtml(item.id) + '" style="cursor:default">' +
        '<div class="discovery-row-left">' +
          '<div class="tool-badge">' + toolIconSvg(item.id) + '</div>' +
          '<div>' +
            '<div class="discovery-name-row">' +
              '<span class="discovery-name">' + escapeHtml(item.name) + '</span>' +
              '<span class="discovery-tier">' + escapeHtml(item.tierLabel || item.tier) + '</span>' +
              '<span class="' + statusCls + '">' + escapeHtml(item.statusLabel) + '</span>' +
            '</div>' +
            '<div class="discovery-desc">' + escapeHtml(item.actionHint || item.description) + '</div>' +
          '</div>' +
        '</div>' +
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
          (last.statusCode ? (" (状态 " + last.statusCode + ")") : "") +
          " · 本机连接实测 (" + sum.sampleCount + " 次采样)";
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
        tokenEmpty.textContent = "当前尚未收到 AI 软件上报的用量。连入反重力、DSH 等客户端并上报真实计量后，这里会自动呈现上下文占用与缓存省流比例。";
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
      var src = (BOOT && BOOT.embeddedHost && state.daemonOrigin)
        ? (state.daemonOrigin + API + "/preview")
        : (API + "/preview");
      if (BOOT && BOOT.embeddedHost && !state.daemonOrigin) {
        if (fallback) fallback.style.display = "block";
        frame.style.display = "none";
        return;
      }
      frame.src = src;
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
    var previewRevertBtn = $("previewRevertBtn");
    var avail = getUndoAvailability();
    if (previewRevertBtn) {
      previewRevertBtn.disabled = !avail.canRevert;
      previewRevertBtn.setAttribute("aria-disabled", avail.canRevert ? "false" : "true");
      previewRevertBtn.textContent = avail.buttonLabel || (state.reverting ? "撤回中…" : "撤销改动");
      previewRevertBtn.title = avail.statusText;
    }
    if (!box) return;
    var u = state.undo;
    if (!u) {
      if (summary) summary.textContent = avail.statusText;
      box.innerHTML = "";
      return;
    }
    if (summary) {
      summary.textContent = (avail.stateKind === "ready" || avail.stateKind === "dirty_ready")
        ? (u.message || avail.descText)
        : (avail.statusText + " · " + avail.descText);
    }
    if (!u.isGitRepo) {
      box.innerHTML = '<div class="undo-row">' +
        '<div class="undo-row-info">' +
          '<div class="undo-row-title">尚未开启本地版本备份</div>' +
          '<div class="undo-row-meta">可以让 AI 替当前目录自动建好本地备份，以后改文件随时可撤回</div>' +
        '</div>' +
        '<button type="button" class="btn-mini primary" data-ask-ai="enable-git-backup">让 AI 帮我开启备份</button>' +
      '</div>';
      return;
    }
    var dirtyHtml = "";
    if (avail.undoKind === "worktree_dirty") {
      var fileSummary = avail.dirtyFiles.slice(0, 4).join("、") + (avail.dirtyFiles.length > 4 ? " 等" : "");
      dirtyHtml = '<div class="undo-row">' +
        '<div class="undo-row-info">' +
          '<div class="undo-row-title">未提交工作区改动（' + avail.dirtyCount + ' 项）</div>' +
          '<div class="undo-row-meta">' + escapeHtml(fileSummary || "自动备份至本地暂存并恢复干净") + '</div>' +
        '</div>' +
        '<button type="button" class="btn-mini" data-revert-mode="worktree_dirty" data-revert-hash=""' + (avail.canRevert ? '' : ' disabled aria-disabled="true"') + '>' + (state.reverting ? '撤回中…' : '撤回未提交') + '</button>' +
      '</div>';
    }
    var commitsHtml = (Array.isArray(u.commits) && u.commits.length > 0)
      ? u.commits.slice(0, 5).map(function (c) {
          var rowCanRevert = isCommitRevertable(c) && u.clean !== false && !state.reverting;
          return '<div class="undo-row">' +
            '<div class="undo-row-info">' +
              '<div class="undo-row-title">' + escapeHtml(c.title) + '</div>' +
              '<div class="undo-row-meta">' + escapeHtml(c.shortHash) + ' · ' + escapeHtml(formatTime(c.at)) + ' · ' + (c.filesChanged || 0) + ' 个文件</div>' +
            '</div>' +
            '<button type="button" class="btn-mini" data-revert-hash="' + escapeHtml(c.hash) + '"' + (rowCanRevert ? '' : ' disabled aria-disabled="true"') + '>' + (state.reverting ? '撤回中…' : '撤回') + '</button>' +
          '</div>';
        }).join("")
      : "";
    box.innerHTML = dirtyHtml + commitsHtml;
  }

  function executeRevert(hash, mode) {
    if (state.reverting) return;
    var avail = getUndoAvailability();
    if (!avail.canRevert) {
      showToast(avail.statusText || "当前没有可撤回的改动记录");
      return;
    }
    var effectiveMode = mode || (hash ? "commit_revert" : avail.undoKind);
    var reqBody = {};
    if (effectiveMode === "worktree_dirty") {
      reqBody = { mode: "worktree_dirty" };
    } else {
      var targetHash = hash || (avail.latest ? avail.latest.hash : "");
      if (!targetHash) {
        showToast("当前没有可撤回的改动记录");
        return;
      }
      reqBody = { hash: targetHash };
    }
    state.reverting = true;
    renderUndoPanel();
    renderCockpitStream();
    showToast(effectiveMode === "worktree_dirty" ? "正在自动备份未提交改动并恢复工作区…" : "正在校验工作区并安全撤回…");
    fetchJson("/api/exoskeleton/undo/revert", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(reqBody)
    }).then(function (res) {
      state.reverting = false;
      if (res.ok && res.data && res.data.ok) {
        showToast(res.data.message || "已无损撤回该次改动");
        refreshUndoList();
        refreshVitals(false);
      } else {
        var msg = (res.data && res.data.error) || "撤回未完成，请刷新后重试。";
        showToast(msg);
        renderUndoPanel();
        renderCockpitStream();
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
      var idStr = String(item.id || item.path || item.locator || ("mem-" + idx));
      var text = String(item.text || item.summary || item.content || item.title || "").trim();
      var rawCat = String(item.category || item.kind || item.scope || "").toLowerCase();
      var rawPath = String(item.path || item.originalPath || idStr).toLowerCase();
      var isProtected = Boolean(item.protected || rawCat === "canon" || rawPath.indexOf("cortex/canon/") === 0 || rawPath.indexOf("canon/") === 0);
      var isArchived = Boolean(item.stale || item.obsolete || item.status === "stale" || item.status === "archived" || rawCat === "archive" || rawPath.indexOf("cortex/archive/") === 0);
      var category = "project";
      if (rawCat === "canon" || isProtected || rawCat.indexOf("habit") >= 0 || rawCat.indexOf("personal") >= 0 || rawCat.indexOf("user") >= 0) {
        category = "habit";
      } else if (rawCat === "playbook" || rawPath.indexOf("playbooks/") >= 0 || rawCat.indexOf("work") >= 0 || rawCat.indexOf("rule") >= 0 || rawCat.indexOf("norm") >= 0 || rawCat.indexOf("lesson") >= 0) {
        category = "work";
      } else if (rawCat === "domain" || rawPath.indexOf("domains/") >= 0) {
        category = "project";
      }
      var defaultLabel = isProtected ? "核心原则" : (category === "habit" ? "个人习惯" : (category === "work" ? "工作规范" : "项目认知"));
      var label = item.label || defaultLabel;
      var updatedAt = String(item.updatedAt || "");
      var parsedMs = typeof item.updatedAtMs === "number" && isFinite(item.updatedAtMs)
        ? item.updatedAtMs
        : (updatedAt ? Date.parse(updatedAt) : 0);
      return {
        id: idStr,
        title: String(item.title || label),
        text: text || String(item.title || "未命名记忆"),
        category: category,
        rawCategory: rawCat || "domain",
        label: label,
        protected: isProtected,
        source: String(item.source || item.path || item.locator || (sourceMode === "vault" ? "本地三轨资料库" : "我的记忆")),
        stale: isArchived,
        updatedAt: updatedAt,
        updatedAtMs: isFinite(parsedMs) ? parsedMs : 0
      };
    });
  }

  function refreshMemoryCards() {
    return fetchJson("/api/exoskeleton/memory/cards").then(function (res) {
      if (res.ok && res.data) {
        var raw = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.cards) ? res.data.cards : (Array.isArray(res.data.items) ? res.data.items : []));
        state.memorySourceMode = "cortex";
        state.memories = normalizeMemoryCards(raw, "cortex");
        state.memoriesLoaded = true;
        state.pendingProposals = Array.isArray(res.data.pendingProposals)
          ? res.data.pendingProposals.filter(function (p) { return p && (!p.status || p.status === "pending"); })
          : [];
        renderPendingGroup();
        renderSidebarMemories();
        renderCabinet();
        renderCockpitStream();
        return;
      }
      // Graceful 404 degradation to existing three-track vault endpoint
      return fetchJson(API + "/vault").then(function (vRes) {
        if (!vRes.ok || !vRes.data) return;
        state.memorySourceMode = "vault";
        state.pendingProposals = [];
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
        renderPendingGroup();
        renderSidebarMemories();
        renderCabinet();
      });
    });
  }

  function renderCabinet() {
    var listEl = $("cabinetList");
    if (!listEl) return;
    var q = ($("memSearch") ? $("memSearch").value : "").trim().toLowerCase();
    var proposals = Array.isArray(state.pendingProposals) ? state.pendingProposals : [];
    var proposalsHtml = proposals.map(function (p) {
      var pid = String(p.proposalId || "").trim();
      var busy = Boolean(pid && state.decidingProposalIds[pid]);
      var disabledAttr = (!pid || busy) ? ' disabled aria-disabled="true"' : '';
      return '<div class="proposal-card" data-proposal-id="' + escapeHtml(pid) + '">' +
        '<div class="proposal-head">' +
          '<span>待确认核心记忆提案</span>' +
          '<span>' + escapeHtml(p.targetPath || "核心原则") + '</span>' +
        '</div>' +
        '<div class="proposal-body">' + escapeHtml(p.reason || "提议更新核心记忆内容，请确认是否生效。") + '</div>' +
        '<div class="proposal-actions">' +
          '<button type="button" class="btn-mini" data-decide-proposal="reject" data-proposal-id="' + escapeHtml(pid) + '"' + disabledAttr + '>' + (busy ? '处理中…' : '驳回') + '</button>' +
          '<button type="button" class="btn-mini primary" data-decide-proposal="approve" data-proposal-id="' + escapeHtml(pid) + '"' + disabledAttr + '>' + (busy ? '处理中…' : '同意生效') + '</button>' +
        '</div>' +
      '</div>';
    }).join("");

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
      listEl.innerHTML = proposalsHtml + '<div class="sm-card" style="text-align:center;color:var(--text-muted);font-size:12.5px">' +
        (state.memories.length === 0 ? "还没有沉淀下来的记忆卡片，聊几句后这里会自动透明展示。" : "没有找到匹配的记忆条目。") +
      '</div>';
      return;
    }

    listEl.innerHTML = proposalsHtml + filtered.map(function (m) {
      var busyStale = Boolean(state.markingStaleIds[m.id]);
      var staleDisabled = m.stale || busyStale;
      return '<div class="cabinet-card' + (m.stale ? ' obsolete' : '') + '">' +
        '<div class="cabinet-top">' +
          '<span>' + escapeHtml(m.label) + '</span>' +
          '<span>' + (m.stale ? '已过时' : '生效中') + '</span>' +
        '</div>' +
        '<div class="cabinet-text">' + escapeHtml(m.text) + '</div>' +
        '<div class="cabinet-foot">' +
          '<span class="cabinet-source" title="' + escapeHtml(m.source) + '">' + escapeHtml(m.source) + '</span>' +
          '<button type="button" class="btn-mini" data-mark-stale="' + escapeHtml(m.id) + '"' + (staleDisabled ? ' disabled aria-disabled="true"' : '') + '>' +
            (m.stale ? '已过时' : (busyStale ? '处理中…' : '标过时')) +
          '</button>' +
        '</div>' +
      '</div>';
    }).join("");
  }

  function decideMemoryProposal(proposalId, decision) {
    var pid = String(proposalId || "").trim();
    if (!pid || state.decidingProposalIds[pid]) return;
    state.decidingProposalIds[pid] = true;
    renderCabinet();
    fetchJson("/api/exoskeleton/memory/proposals/decide", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        proposalId: pid,
        decision: decision === "reject" ? "reject" : "approve",
        actor: "human",
        confirmed: true
      })
    }).then(function (res) {
      delete state.decidingProposalIds[pid];
      if (res.ok && res.data && res.data.ok) {
        showToast(decision === "reject" ? "已驳回该核心记忆提案" : "已同意生效并更新核心记忆");
        refreshMemoryCards();
      } else {
        showToast((res.data && res.data.error) || "提案处理失败，请稍后再试");
        renderCabinet();
      }
    });
  }

  function renderSafetyButton() {
    var btn = $("safetyStopBtn");
    var label = $("safetyStopLabel");
    if (!btn || !label) return;
    var s = state.safetyStatus || {};
    var halted = Boolean(s.halted);
    var budgetTripped = Boolean(s.budgetTripped);
    btn.classList.toggle("halted", halted || budgetTripped);
    btn.disabled = Boolean(state.safetyBusy);
    if (halted) {
      label.textContent = "恢复运行";
      btn.title = s.stopReason || "当前已急停，点击恢复";
    } else if (budgetTripped) {
      label.textContent = "预算已满·恢复";
      btn.title = s.budgetReason || "已触发预算保护，点击恢复";
    } else {
      label.textContent = "急停";
      btn.title = "紧急暂停所有自动执行，随时可一键恢复";
    }
  }

  function refreshSafetyStatus() {
    return fetchJson("/api/exoskeleton/safety/status").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.safetyStatus = res.data;
        renderSafetyButton();
      }
    });
  }

  function toggleEmergencyStop() {
    if (state.safetyBusy) return;
    var halted = Boolean(state.safetyStatus && (state.safetyStatus.halted || state.safetyStatus.budgetTripped));
    state.safetyBusy = true;
    renderSafetyButton();
    var endpoint = halted ? "/api/exoskeleton/safety/resume" : "/api/exoskeleton/safety/stop";
    var body = halted ? { actor: "human", resetSessionBudget: true } : { actor: "human", reason: "指挥台一键急停" };
    fetchJson(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      state.safetyBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.safetyStatus = res.data;
        showToast(halted ? "已恢复正常运行" : "已紧急全停，所有自动修改与派发已暂停");
      } else {
        showToast((res.data && res.data.error) || "急停状态切换失败");
      }
      renderSafetyButton();
    });
  }

  function renderMemoryAssistBar() {
    var blindBtn = $("blindReviewBtn");
    var smartBtn = $("smartSearchBtn");
    var compBtn = $("compileMemoryBtn");
    var noteEl = $("memAssistStatus");
    var enabled = Boolean(state.blindReview && state.blindReview.enabled);
    if (blindBtn) {
      blindBtn.textContent = enabled ? "屏蔽旧思路：开" : "屏蔽旧思路：关";
      blindBtn.setAttribute("aria-pressed", enabled ? "true" : "false");
      blindBtn.classList.toggle("active", enabled);
      blindBtn.disabled = Boolean(state.memAssistBusy);
    }
    if (smartBtn) smartBtn.disabled = Boolean(state.memAssistBusy);
    if (compBtn) compBtn.disabled = Boolean(state.memAssistBusy);
    if (noteEl) {
      if (state.memAssistNote) {
        noteEl.textContent = state.memAssistNote;
        noteEl.classList.remove("hidden");
      } else {
        noteEl.classList.add("hidden");
      }
    }
  }

  function refreshBlindReview() {
    return fetchJson("/api/exoskeleton/memory/blind-review").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.blindReview = res.data;
        renderMemoryAssistBar();
      }
    });
  }

  function toggleBlindReviewMode() {
    if (state.memAssistBusy) return;
    var next = !(state.blindReview && state.blindReview.enabled);
    state.memAssistBusy = true;
    renderMemoryAssistBar();
    fetchJson("/api/exoskeleton/memory/blind-review", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ enabled: next, actor: "human", reason: next ? "指挥台开启屏蔽旧思路" : "指挥台关闭屏蔽旧思路" })
    }).then(function (res) {
      state.memAssistBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.blindReview = res.data;
        state.memAssistNote = next ? "已开启屏蔽旧思路：临时屏蔽旧方案、历史日志与待定提案，仅按核心原则重新客观审视。" : "已关闭屏蔽旧思路，恢复全部记忆视图。";
        showToast(next ? "已开启屏蔽旧思路" : "已关闭屏蔽旧思路");
        refreshMemoryCards();
      } else {
        showToast((res.data && res.data.error) || "切换屏蔽旧思路失败");
      }
      renderMemoryAssistBar();
    });
  }

  function runSmartMemorySearch() {
    if (state.memAssistBusy) return;
    var q = ($("memSearch") ? $("memSearch").value : "").trim();
    if (!q) {
      showToast("请先在上方输入框填写要查找的关键词");
      return;
    }
    state.memAssistBusy = true;
    renderMemoryAssistBar();
    fetchJson("/api/exoskeleton/memory/smart-search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: q, forceExpand: true, topK: 10 })
    }).then(function (res) {
      state.memAssistBusy = false;
      if (res.ok && res.data && res.data.ok) {
        var d = res.data;
        var kws = Array.isArray(d.expandedKeywords) && d.expandedKeywords.length > 0 ? d.expandedKeywords.join("、") : "无新增词";
        var modeText = d.mode === "fast_model" ? "快模型扩词" : "本地同义扩词";
        state.memAssistNote = modeText + "（" + kws + "）：共命中 " + (d.count || 0) + " 条线索。";
        if (Array.isArray(d.hits) && d.hits.length > 0) {
          var listEl = $("cabinetList");
          if (listEl) {
            listEl.innerHTML = d.hits.map(function (h) {
              return '<div class="cabinet-card">' +
                '<div class="cabinet-top"><span>' + escapeHtml(h.bucket || "记忆") + '</span><span>' + escapeHtml(h.path || h.locator || "") + '</span></div>' +
                '<div class="cabinet-text">' + escapeHtml(h.snippet || "") + '</div>' +
              '</div>';
            }).join("");
          }
        }
        showToast("换词帮找完成，命中 " + (d.count || 0) + " 条");
      } else {
        showToast((res.data && res.data.error) || "换词帮找未完成");
      }
      renderMemoryAssistBar();
    });
  }

  function runIncrementalCompile() {
    if (state.memAssistBusy) return;
    state.memAssistBusy = true;
    renderMemoryAssistBar();
    fetchJson("/api/exoskeleton/memory/compile", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({})
    }).then(function (res) {
      state.memAssistBusy = false;
      if (res.ok && res.data && res.data.ok) {
        var d = res.data;
        state.memAssistNote = "整理最近记录完成：扫描 " + (d.scannedEvents || 0) + " 条记录，新提取 " + (d.extractedCount || 0) + " 条要点（累计 " + (d.totalFacts || 0) + " 条，原文件零改动）。";
        showToast("最近记录整理已完成");
      } else {
        showToast((res.data && res.data.error) || "整理最近记录未完成");
      }
      renderMemoryAssistBar();
    });
  }

  function renderMemorySyncCard() {
    var badge = $("memSyncBadge");
    var meta = $("memSyncMeta");
    var modeEl = $("memSyncMode");
    var targetEl = $("memSyncTarget");
    var saveBtn = $("memSyncSaveBtn");
    var runBtn = $("memSyncRunBtn");
    var s = state.memorySync;
    if (!badge && !meta) return;
    var mode = (s && (s.mode === "git" || s.mode === "local-dir")) ? s.mode : (modeEl ? modeEl.value : "local-dir");
    if (badge) {
      if (s && s.configured) {
        badge.className = "deliverable-status-pill ok";
        badge.textContent = s.mode === "git" ? "Git 已绑定" : "目录已绑定";
      } else {
        badge.className = "deliverable-status-pill";
        badge.textContent = s && s.gitInitialized ? "本地已留档" : "未配置";
      }
    }
    if (meta) {
      if (!s) {
        meta.textContent = "可把我的记忆同步到本地网盘目录或私有 Git 仓库，换电脑时一键恢复。";
      } else {
        var bits = [];
        if (s.configured) bits.push(s.mode === "git" ? ("私有仓库：" + (s.remoteUrl || "")) : ("同步目录：" + (s.targetDir || "")));
        else bits.push("尚未绑定远端备份目录或仓库");
        if (s.gitInitialized) bits.push("本地版本" + (s.gitHead ? (" " + s.gitHead) : "已启用"));
        if (s.lastSummary) bits.push(s.lastSummary);
        else if (s.lastSyncedAt) bits.push("最近同步 " + formatTime(s.lastSyncedAt));
        meta.textContent = bits.join(" · ");
      }
    }
    if (modeEl && s && s.configured && document.activeElement !== modeEl) modeEl.value = mode;
    if (targetEl && s && document.activeElement !== targetEl && !targetEl.value) {
      targetEl.value = s.mode === "git" ? (s.remoteUrl || "") : (s.targetDir || "");
    }
    if (targetEl) {
      targetEl.placeholder = (modeEl && modeEl.value === "git")
        ? "填写私有 Git 仓库地址（如 https://... 或 git@...）"
        : "填写本地同步目录路径（如 OneDrive / iCloud / NAS 文件夹）";
    }
    if (saveBtn) { saveBtn.disabled = Boolean(state.memorySyncBusy); saveBtn.textContent = state.memorySyncBusy ? "处理中…" : "保存设置"; }
    if (runBtn) {
      runBtn.disabled = Boolean(state.memorySyncBusy) || !(s && s.configured);
      runBtn.textContent = state.memorySyncBusy ? "同步中…" : "立即同步";
    }
  }

  function refreshMemorySync() {
    return fetchJson("/api/exoskeleton/memory/sync").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.memorySync = res.data;
        renderMemorySyncCard();
      }
    });
  }

  function saveMemorySyncConfig() {
    if (state.memorySyncBusy) return;
    var modeEl = $("memSyncMode");
    var targetEl = $("memSyncTarget");
    var mode = modeEl && modeEl.value === "git" ? "git" : "local-dir";
    var target = targetEl ? targetEl.value.trim() : "";
    if (!target) { showToast(mode === "git" ? "请填写私有 Git 仓库地址" : "请填写本地同步目录路径"); return; }
    state.memorySyncBusy = true;
    renderMemorySyncCard();
    var body = mode === "git" ? { action: "configure", mode: "git", remoteUrl: target } : { action: "configure", mode: "local-dir", targetDir: target };
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      state.memorySyncBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.memorySync = res.data;
        showToast("换机同步设置已保存");
      } else {
        showToast((res.data && res.data.error) || "同步设置保存失败");
      }
      renderMemorySyncCard();
    });
  }

  function runMemorySyncNow() {
    if (state.memorySyncBusy) return;
    state.memorySyncBusy = true;
    renderMemorySyncCard();
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "sync" })
    }).then(function (res) {
      state.memorySyncBusy = false;
      if (res.ok && res.data && res.data.ok) {
        showToast("记忆已立即同步完成");
      } else {
        showToast((res.data && res.data.error) || "同步未完成，请检查目标目录或仓库权限");
      }
      refreshMemorySync();
    });
  }

  function markMemoryRefStale(docPath) {
    var p = String(docPath || "").trim();
    if (!p || state.markedRefPaths[p] || state.markingStaleIds[p]) return;
    if (p.indexOf("cortex/canon/") === 0) {
      var okConfirm = typeof window.confirm === "function"
        ? window.confirm("这是受保护的核心原则记忆，标为过时后将移入归档，确认继续吗？")
        : true;
      if (!okConfirm) return;
    }
    state.markingStaleIds[p] = true;
    renderRemoteHostCard();
    renderCockpitStream();
    fetchJson("/api/exoskeleton/memory/mark-stale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: p, actor: "human", confirmed: true, reason: "从回复出处脚印标为过时" })
    }).then(function (res) {
      delete state.markingStaleIds[p];
      if (res.ok && res.data && res.data.ok !== false) {
        state.markedRefPaths[p] = true;
        showToast("已将该记忆标为过时并移入归档");
        refreshMemoryCards();
      } else {
        showToast((res.data && res.data.error) || "标为过时失败");
      }
      renderRemoteHostCard();
      renderCockpitStream();
    });
  }

  function markMemoryStale(id) {
    var mem = findMemoryById(id);
    if (!mem || mem.stale || state.markingStaleIds[id]) return;
    if (mem.protected || String(id).indexOf("cortex/canon/") === 0) {
      var okConfirm = typeof window.confirm === "function"
        ? window.confirm("这是受保护的核心原则记忆，标为过时后将移入归档，确认继续吗？")
        : true;
      if (!okConfirm) return;
    }
    if (state.memorySourceMode === "vault") {
      mem.stale = true;
      renderSidebarMemories();
      renderCabinet();
      renderCockpitStream();
      showToast("已在当前视图标为过时（待记忆路由挂载后自动持久化）");
      return;
    }
    state.markingStaleIds[id] = true;
    renderCabinet();
    fetchJson("/api/exoskeleton/memory/mark-stale", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: id, path: id, actor: "human", confirmed: true })
    }).then(function (res) {
      delete state.markingStaleIds[id];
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
        renderCabinet();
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

    fetchJson("/api/exoskeleton/memory/search", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ query: q, topK: 8 })
    }).then(function (res) {
      if (state.searchQuery !== q) return;
      if (res.ok && res.data) {
        var raw = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.hits) ? res.data.hits : (Array.isArray(res.data.results) ? res.data.results : []));
        var remoteHits = raw.map(function (h, idx) {
          return {
            kind: "memory",
            id: String(h.id || h.path || h.locator || ("hit-" + idx)),
            title: String(h.title || h.label || h.path || "记忆线索"),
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

  function updatePreviewBadge() {
    var badge = $("previewBadge");
    if (!badge) return;
    var pSlice = state.wbState && state.wbState.previews;
    var prevCount = (pSlice && Array.isArray(pSlice.versions))
      ? pSlice.versions.length
      : (Array.isArray(pSlice) ? pSlice.length : 0);
    var hasUndo = Boolean(state.undo && state.undo.isGitRepo && (state.undo.canUndo || (Array.isArray(state.undo.commits) && state.undo.commits.length > 0)));
    var count = prevCount || (hasUndo ? 1 : 0);
    badge.textContent = String(count);
    badge.classList.toggle("visible", count > 0);
  }

  function refreshUndoList() {
    return fetchJson("/api/exoskeleton/undo/list").then(function (res) {
      if (res.ok && res.data && res.data.ok) {
        state.undo = res.data;
        renderUndoPanel();
        renderCockpitStream();
        updatePreviewBadge();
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
        syncMobileActionControls();
        updatePreviewBadge();
        renderRemoteHostCard();
        renderCockpitStream();
      }
      if (capRes.ok && capRes.data) {
        state.capabilities = capRes.data;
        handleLiveHostTransition();
        renderMembersFooter();
        renderCockpitStream();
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

    if (state.mode !== "cockpit") {
      setMode("cockpit");
      if (!isNarrowViewport()) setSidebarOpen(true);
    }

    var liveHost = getDispatchableHost();
    var useDirectBrain = Boolean(!liveHost && state.directBrain && state.directBrain.configured);
    if (!liveHost && !useDirectBrain) {
      showToast("当前为外骨骼监控与记忆台，请在反重力或 DSH 中与 AI 对话。");
      renderCockpitStream();
      return;
    }

    if (input && typeof rawText !== "string") input.value = "";
    state.attachments = [];
    renderAttachments();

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

    if (useDirectBrain) {
      var hist = state.desktopChatHistory.slice(-8);
      fetchJson("/api/exoskeleton/desktop/direct-chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text, history: hist, attachments: atts })
      }).then(function (res) {
        state.localRunning = false;
        state.localTaskSummary = "";
        if (res.ok && res.data && res.data.ok) {
          var rep = String(res.data.reply || "收到，已帮你处理。");
          state.desktopChatHistory.push({ role: "user", content: text }, { role: "assistant", content: rep });
          topic.messages.push({
            id: "a-" + Date.now(),
            role: "assistant",
            text: rep,
            memoryRefs: [],
            at: new Date().toISOString()
          });
          topic.updatedAt = new Date().toISOString();
          saveLocalTopics();
          if (res.data.memoryAssembled) {
            refreshMemoryCards();
            refreshSurfaceState();
          }
        } else {
          showToast((res.data && res.data.error) || "未能连上直连模型，请检查接入密码或网络");
        }
        renderLiveBar();
        renderCockpitStream();
        scrollStageToBottom();
      });
      return;
    }

    fetchJson("/api/exoskeleton/cockpit/dispatch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text })
    }).then(function (res) {
      state.localRunning = false;
      state.localTaskSummary = "";
      if (res.ok && res.data && res.data.forwarded && res.data.ok) {
        topic.messages.push({
          id: "a-" + Date.now(),
          role: "assistant",
          text: String(res.data.reply || "已送达宿主处理。"),
          memoryRefs: Array.isArray(res.data.memoryRefs) ? res.data.memoryRefs : [],
          at: new Date().toISOString()
        });
        topic.updatedAt = new Date().toISOString();
        saveLocalTopics();
      } else {
        var notice = (res.data && (res.data.message || res.data.error)) || "未能将指令送达，请确认本机 DSH 等 AI 软件处于打开状态。";
        showToast(notice);
      }
      renderLiveBar();
      renderCockpitStream();
      scrollStageToBottom();
      refreshVitals(false);
      refreshUndoList();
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

  /* ===== Offline Built-in Kits Modal & Local De-AI Checker ===== */
  function getActiveKit() {
    var list = Array.isArray(state.kitsList) ? state.kitsList : [];
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === state.kitsActiveKitId) return list[i];
    }
    return list[0] || null;
  }

  function formatInlineMarkdown(escapedLine) {
    var out = escapedLine.replace(/\\u0060([^\\u0060]+)\\u0060/g, "<code>$1</code>");
    out = out.replace(/\\*\\*([^*]+)\\*\\*/g, "<strong>$1</strong>");
    return out;
  }

  function renderKitDocumentHtml(rawText, relPath) {
    var src = String(rawText || "");
    if (!src.trim()) return '<p style="color:var(--text-muted)">该指南当前暂无内容。</p>';
    if (String(relPath || "").toLowerCase().slice(-5) === ".json") {
      return "<pre><code>" + escapeHtml(src) + "</code></pre>";
    }
    var lines = src.replace(/\\r\\n/g, "\\n").split("\\n");
    var html = [];
    var inCode = false;
    var codeBuf = [];
    var listTag = "";
    function closeList() {
      if (listTag) {
        html.push("</" + listTag + ">");
        listTag = "";
      }
    }
    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      var trim = line.trim();
      if (trim.indexOf("\\u0060\\u0060\\u0060") === 0) {
        closeList();
        if (inCode) {
          html.push("<pre><code>" + escapeHtml(codeBuf.join("\\n")) + "</code></pre>");
          codeBuf = [];
          inCode = false;
        } else {
          inCode = true;
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }
      if (!trim) {
        closeList();
        continue;
      }
      if (/^#{1,3}\\s+/.test(trim)) {
        closeList();
        var level = trim.indexOf("### ") === 0 ? 3 : (trim.indexOf("## ") === 0 ? 2 : 1);
        var headingText = trim.replace(/^#{1,3}\\s+/, "");
        html.push("<h" + level + ">" + formatInlineMarkdown(escapeHtml(headingText)) + "</h" + level + ">");
        continue;
      }
      if (trim.indexOf("> ") === 0 || trim === ">") {
        closeList();
        html.push("<blockquote>" + formatInlineMarkdown(escapeHtml(trim.replace(/^>\\s?/, ""))) + "</blockquote>");
        continue;
      }
      if (/^[-*+]\\s+/.test(trim)) {
        if (listTag !== "ul") {
          closeList();
          listTag = "ul";
          html.push("<ul>");
        }
        html.push("<li>" + formatInlineMarkdown(escapeHtml(trim.replace(/^[-*+]\\s+/, ""))) + "</li>");
        continue;
      }
      if (/^\\d+\\.\\s+/.test(trim)) {
        if (listTag !== "ol") {
          closeList();
          listTag = "ol";
          html.push("<ol>");
        }
        html.push("<li>" + formatInlineMarkdown(escapeHtml(trim.replace(/^\\d+\\.\\s+/, ""))) + "</li>");
        continue;
      }
      closeList();
      html.push("<p>" + formatInlineMarkdown(escapeHtml(trim)) + "</p>");
    }
    closeList();
    if (inCode && codeBuf.length > 0) {
      html.push("<pre><code>" + escapeHtml(codeBuf.join("\\n")) + "</code></pre>");
    }
    return html.join("");
  }

  function renderKitsSlopSection() {
    var kit = getActiveKit();
    var card = $("kitsSlopCard");
    var runBtn = $("kitsSlopRunBtn");
    var resBox = $("kitsSlopResult");
    if (card) {
      card.classList.toggle("hidden", !(kit && kit.hasSlopChecker));
    }
    var genreBtns = document.querySelectorAll("#kitsGenreGroup [data-slop-genre]");
    for (var i = 0; i < genreBtns.length; i += 1) {
      genreBtns[i].classList.toggle("active", genreBtns[i].getAttribute("data-slop-genre") === state.kitsSlopGenre);
    }
    if (runBtn) {
      runBtn.disabled = Boolean(state.kitsSlopBusy);
      runBtn.textContent = state.kitsSlopBusy ? "检查中…" : "立即离线体检";
    }
    if (!resBox) return;
    var rep = state.kitsSlopReport;
    if (!rep) {
      resBox.classList.add("hidden");
      resBox.innerHTML = "";
      return;
    }
    resBox.classList.remove("hidden");
    var lines = String(rep.summary || "").split("\\n").filter(function (x) { return Boolean(x && x.trim()); });
    var issueCount = (rep.result && rep.result.metrics && typeof rep.result.metrics.issueCount === "number")
      ? rep.result.metrics.issueCount
      : 0;
    var dotCls = issueCount > 0 ? "status-dot amber" : "status-dot";
    var head = lines[0] || "离线体检完成。";
    var rest = lines.slice(1).map(function (ln) {
      return '<div class="kits-slop-line">' + escapeHtml(ln) + '</div>';
    }).join("");
    resBox.innerHTML = '<div class="kits-slop-headline"><span class="' + dotCls + '"></span><span>' + escapeHtml(head) + '</span></div>' + rest;
  }

  function renderKitsModal() {
    var switcher = $("kitsSwitcher");
    var summaryEl = $("kitsSummaryLine");
    var navEl = $("kitsDocNav");
    var metaEl = $("kitsDocMeta");
    var contentEl = $("kitsDocContent");
    var sendBtn = $("kitsSendAiBtn");
    var installBtn = $("kitsInstallWfBtn");
    var kits = Array.isArray(state.kitsList) ? state.kitsList : [];
    var kit = getActiveKit();

    if (switcher) {
      if (state.kitsLoading && kits.length === 0) {
        switcher.innerHTML = '<span style="font-size:12px;color:var(--text-muted)">正在读取内置教具…</span>';
      } else if (kits.length === 0) {
        switcher.innerHTML = '<span style="font-size:12px;color:var(--text-muted)">当前安装包未附带离线教具</span>';
      } else {
        switcher.innerHTML = kits.map(function (item) {
          var active = kit && item.id === kit.id;
          return '<button type="button" class="kits-switch-btn' + (active ? ' active' : '') + '" role="tab" aria-selected="' + (active ? 'true' : 'false') + '" data-kit-id="' + escapeHtml(item.id) + '">' + escapeHtml(item.title) + '</button>';
        }).join("");
      }
    }

    if (summaryEl) {
      summaryEl.textContent = kit
        ? (kit.summary || "随包自带，断网也能随时翻看教程和使用。")
        : (state.kitsLoading ? "正在读取随包内置教具…" : "暂未读取到离线教具列表，请确认本地中枢在线。");
    }

    if (sendBtn) {
      sendBtn.disabled = !kit;
    }
    if (installBtn) {
      var canInstall = Boolean(kit && kit.hasWorkflow);
      installBtn.style.display = canInstall ? "inline-flex" : "none";
      installBtn.disabled = !canInstall || Boolean(state.kitsInstallBusy);
      installBtn.textContent = state.kitsInstallBusy ? "导入中…" : "导入循环流程";
    }

    if (navEl) {
      var docs = (kit && Array.isArray(kit.docs)) ? kit.docs : [];
      if (docs.length === 0) {
        navEl.innerHTML = "";
      } else {
        navEl.innerHTML = docs.map(function (doc) {
          var active = doc.id === state.kitsActiveDocId;
          return '<button type="button" class="kits-doc-tab' + (active ? ' active' : '') + '" data-kit-doc="' + escapeHtml(doc.id) + '">' + escapeHtml(doc.title) + '</button>';
        }).join("");
      }
    }

    var cacheKey = kit && state.kitsActiveDocId ? (kit.id + ":" + state.kitsActiveDocId) : "";
    var cached = cacheKey ? state.kitsDocCache[cacheKey] : null;
    if (metaEl) {
      if (cached) {
        metaEl.innerHTML = '<span class="kits-doc-meta-title">' + escapeHtml(cached.docTitle || "") + '</span><span>' + escapeHtml(cached.relativePath || "随包离线文档") + '</span>';
      } else if (kit) {
        metaEl.innerHTML = '<span class="kits-doc-meta-title">' + escapeHtml(kit.title) + '</span><span>免联网离线阅读</span>';
      } else {
        metaEl.innerHTML = "";
      }
    }
    if (contentEl) {
      if (state.kitsDocLoading) {
        contentEl.innerHTML = '<p style="color:var(--text-muted)">正在离线读取教程原文…</p>';
      } else if (state.kitsDocError) {
        contentEl.innerHTML = '<p style="color:var(--text-sub)">' + escapeHtml(state.kitsDocError) + '</p>';
      } else if (cached) {
        contentEl.innerHTML = renderKitDocumentHtml(cached.content, cached.relativePath);
      } else {
        contentEl.innerHTML = '<p style="color:var(--text-muted)">选择一篇离线指南即可阅读原文。</p>';
      }
    }
    renderKitsSlopSection();
  }

  function loadKitDoc(kitId, docId) {
    if (!kitId || !docId) return Promise.resolve();
    state.kitsActiveKitId = kitId;
    state.kitsActiveDocId = docId;
    state.kitsDocError = "";
    var key = kitId + ":" + docId;
    if (state.kitsDocCache[key]) {
      state.kitsDocLoading = false;
      renderKitsModal();
      return Promise.resolve();
    }
    state.kitsDocLoading = true;
    renderKitsModal();
    var url = "/api/exoskeleton/desktop/kits/doc?kit=" + encodeURIComponent(kitId) + "&doc=" + encodeURIComponent(docId);
    return fetchJson(url).then(function (res) {
      if (state.kitsActiveKitId !== kitId || state.kitsActiveDocId !== docId) return;
      state.kitsDocLoading = false;
      if (res.ok && res.data && res.data.ok) {
        state.kitsDocCache[key] = res.data;
        state.kitsDocError = "";
      } else {
        state.kitsDocError = (res.data && res.data.error) || "读取离线指南失败，请稍后重试。";
      }
      renderKitsModal();
    });
  }

  function selectKit(kitId) {
    var list = Array.isArray(state.kitsList) ? state.kitsList : [];
    var found = null;
    for (var i = 0; i < list.length; i += 1) {
      if (list[i] && list[i].id === kitId) { found = list[i]; break; }
    }
    if (!found) found = list[0] || null;
    if (!found) { renderKitsModal(); return; }
    state.kitsActiveKitId = found.id;
    var firstDoc = Array.isArray(found.docs) && found.docs[0] ? found.docs[0].id : "";
    state.kitsActiveDocId = firstDoc;
    renderKitsModal();
    if (firstDoc) loadKitDoc(found.id, firstDoc);
  }

  function loadKitsCatalog(preferredKitId) {
    if (state.kitsLoading) return Promise.resolve();
    state.kitsLoading = true;
    renderKitsModal();
    return fetchJson("/api/exoskeleton/desktop/kits").then(function (res) {
      state.kitsLoading = false;
      if (res.ok && res.data && Array.isArray(res.data.kits)) {
        state.kitsList = res.data.kits;
        state.kitsLoaded = true;
        var targetId = preferredKitId || state.kitsActiveKitId || "academic-writing-kit";
        var hasTarget = state.kitsList.some(function (k) { return k && k.id === targetId; });
        selectKit(hasTarget ? targetId : (state.kitsList[0] ? state.kitsList[0].id : ""));
      } else {
        state.kitsDocError = (res.data && res.data.error) || "暂时未能读取内置教具目录，请确认本地中枢在线。";
        renderKitsModal();
      }
    });
  }

  function openKitsModal(preferredKitId) {
    setDeckOpen(false);
    openModal("kitsModal");
    if (!state.kitsLoaded || state.kitsList.length === 0) {
      loadKitsCatalog(preferredKitId);
      return;
    }
    if (preferredKitId && preferredKitId !== state.kitsActiveKitId) {
      selectKit(preferredKitId);
      return;
    }
    renderKitsModal();
    if (state.kitsActiveKitId && state.kitsActiveDocId && !state.kitsDocCache[state.kitsActiveKitId + ":" + state.kitsActiveDocId]) {
      loadKitDoc(state.kitsActiveKitId, state.kitsActiveDocId);
    }
  }

  function sendActiveKitToAi() {
    var kit = getActiveKit();
    if (!kit) return;
    var key = state.kitsActiveKitId + ":" + state.kitsActiveDocId;
    var cached = state.kitsDocCache[key] || null;
    var prompt = String((cached && cached.aiPrompt) || kit.aiPrompt || "").trim();
    if (!prompt) {
      prompt = "请阅读外骨骼随包内置教具「" + kit.title + "」并按其中的方法协助我完成当前任务。";
    }
    if (isEmbeddedHost() && typeof window.__EXO_HOST_SEND_MESSAGE__ === "function") {
      sendToHostAi(prompt, {
        sentToast: "已把这份教具发给左侧 AI",
        copiedToast: "已复制教具提示词，粘贴发给左侧 AI 即可"
      });
    } else {
      copyWithMessage(prompt, "已复制教具提示词，粘贴发给你常用的 AI 即可");
    }
  }

  function installActiveKitWorkflow() {
    var kit = getActiveKit();
    if (!kit || !kit.hasWorkflow || state.kitsInstallBusy) return;
    state.kitsInstallBusy = true;
    renderKitsModal();
    fetchJson("/api/exoskeleton/desktop/kits/install-workflow", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ kitId: kit.id })
    }).then(function (res) {
      state.kitsInstallBusy = false;
      renderKitsModal();
      if (res.ok && res.data && res.data.ok) {
        showToast(res.data.message || ("已将「" + kit.title + "」循环流程导入本机"));
      } else {
        showToast((res.data && res.data.error) || "导入循环流程未完成，请稍后重试");
      }
    });
  }

  function runOfflineSlopCheck() {
    if (state.kitsSlopBusy) return;
    var input = $("kitsSlopInput");
    var text = input ? input.value : "";
    if (!text || !text.trim()) {
      showToast("请先粘贴一段需要检查的中文段落");
      if (input) input.focus();
      return;
    }
    state.kitsSlopBusy = true;
    renderKitsSlopSection();
    fetchJson("/api/exoskeleton/desktop/kits/check-slop", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: text, genre: state.kitsSlopGenre || "prose" })
    }).then(function (res) {
      state.kitsSlopBusy = false;
      if (res.ok && res.data && res.data.ok) {
        state.kitsSlopReport = res.data;
        renderKitsSlopSection();
      } else {
        renderKitsSlopSection();
        showToast((res.data && res.data.error) || "离线体检未完成，请稍后重试");
      }
    });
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
    if ($("membersBtn")) $("membersBtn").addEventListener("click", function () {
      if (isDesktopApp()) {
        var truth = getDesktopConnectionTruth();
        if (!truth.liveDispatchable && !truth.brain && !truth.liveShells.length) {
          state.activeTopicId = null;
          state.freeBrowseMode = false;
          setMode("cockpit");
          refreshDesktopDiscovery();
          refreshWorkbenchState();
          renderCockpitStream();
          return;
        }
      }
      openModal("pairModal");
      refreshMobilePass(false);
      refreshPairUri();
      refreshMobileStatus();
      refreshRemoteStatus();
    });
    if ($("hostTargetSelect")) {
      $("hostTargetSelect").addEventListener("change", function (ev) {
        state.selectedHostId = String(ev.target.value || "auto");
      });
    }
    if ($("refreshHostsBtn")) {
      $("refreshHostsBtn").addEventListener("click", function () {
        refreshMobileHosts().then(function () { showToast("已刷新在线 AI 软件列表"); });
      });
    }
    if ($("hostSendBtn")) $("hostSendBtn").addEventListener("click", sendMobileHostCommand);
    if ($("hostCmdInput")) {
      $("hostCmdInput").addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" && !ev.shiftKey) {
          ev.preventDefault();
          sendMobileHostCommand();
        }
      });
    }
    if ($("copyPairUriBtn")) $("copyPairUriBtn").addEventListener("click", copyPairUri);
    if ($("copyPairCodeBtn")) $("copyPairCodeBtn").addEventListener("click", copyPrecomputedPairCode);
    if ($("refreshPairCodeBtn")) $("refreshPairCodeBtn").addEventListener("click", function () { refreshMobilePass(true); });
    if ($("toggleCfTunnelBtn")) $("toggleCfTunnelBtn").addEventListener("click", toggleCloudflareTunnel);
    if ($("refreshRemoteStatusBtn")) $("refreshRemoteStatusBtn").addEventListener("click", refreshRemoteStatus);
    if ($("saveRemoteWebUrlBtn")) $("saveRemoteWebUrlBtn").addEventListener("click", saveRemoteWebUrl);
    if ($("remoteWebUrlInput")) {
      $("remoteWebUrlInput").addEventListener("input", function () { syncRemoteWebUrlGate(true); });
      $("remoteWebUrlInput").addEventListener("blur", function () { syncRemoteWebUrlGate(true); });
      $("remoteWebUrlInput").addEventListener("keydown", function (ev) {
        if (ev.key === "Enter") {
          ev.preventDefault();
          var check = syncRemoteWebUrlGate(true);
          if (check.valid) saveRemoteWebUrl();
        }
      });
    }
    if ($("settingsBtn")) $("settingsBtn").addEventListener("click", function () { openModal("settingsModal"); });

    if ($("topDeckBtn")) {
      $("topDeckBtn").addEventListener("click", function (ev) {
        ev.stopPropagation();
        setDeckOpen(!state.deckOpen);
      });
    }
    if ($("openStandaloneBtn")) {
      $("openStandaloneBtn").addEventListener("click", function () { openStandaloneWebConsole(); });
    }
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

    if ($("liveOpenMonitorBtn")) {
      $("liveOpenMonitorBtn").addEventListener("click", function () { setRightPanel("monitor"); });
    }

    // Preview toolbar
    if ($("previewRevertBtn")) {
      $("previewRevertBtn").addEventListener("click", function () { executeRevert(""); });
    }
    if ($("previewPopoutBtn")) {
      $("previewPopoutBtn").addEventListener("click", function () {
        var previewUrl = (BOOT && BOOT.embeddedHost && state.daemonOrigin)
          ? (state.daemonOrigin + API + "/preview")
          : (API + "/preview");
        openExternalUrl(previewUrl);
      });
    }

    // Onboarding actions
    if ($("openMonitorOnbBtn")) {
      $("openMonitorOnbBtn").addEventListener("click", function () {
        setMode("cockpit");
        if (!isNarrowViewport()) setSidebarOpen(true);
        setRightPanel("monitor");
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
    if ($("openClassicBtn")) $("openClassicBtn").addEventListener("click", openClassicWorkbench);
    if ($("backToCockpitBtn")) $("backToCockpitBtn").addEventListener("click", closeClassicWorkbench);

    // Delegated clicks for dynamic elements
    document.addEventListener("click", function (ev) {
      var target = ev.target;
      if (!target || !target.closest) return;

      if (target.closest && target.closest("#closeDeckPopBtn")) {
        setDeckOpen(false);
        return;
      }
      if (state.deckOpen && (!target.closest || (!target.closest("#deckPopover") && !target.closest("#topDeckBtn") && !target.closest("[data-open-deck-menu]")))) {
        setDeckOpen(false);
      }

      var closeRemoteBtn = target.closest("#closeRemoteHostBtn");
      if (closeRemoteBtn) {
        state.remoteDispatchOpen = false;
        renderCockpitStream();
        return;
      }

      var toggleRemoteBtn = target.closest("[data-toggle-remote-dispatch]");
      if (toggleRemoteBtn) {
        state.remoteDispatchOpen = !state.remoteDispatchOpen;
        setDeckOpen(false);
        renderCockpitStream();
        return;
      }

      var openKitsBtn = target.closest("[data-open-kits]");
      if (openKitsBtn) {
        openKitsModal(openKitsBtn.getAttribute("data-preferred-kit") || "");
        return;
      }

      var switchKitBtn = target.closest("[data-kit-id]");
      if (switchKitBtn) {
        selectKit(switchKitBtn.getAttribute("data-kit-id") || "");
        return;
      }

      var kitDocBtn = target.closest("[data-kit-doc]");
      if (kitDocBtn) {
        var nextDocId = kitDocBtn.getAttribute("data-kit-doc") || "";
        if (nextDocId && state.kitsActiveKitId) loadKitDoc(state.kitsActiveKitId, nextDocId);
        return;
      }

      var slopGenreBtn = target.closest("[data-slop-genre]");
      if (slopGenreBtn) {
        var nextGenre = slopGenreBtn.getAttribute("data-slop-genre") === "script" ? "script" : "prose";
        state.kitsSlopGenre = nextGenre;
        renderKitsSlopSection();
        return;
      }

      if (target.closest("#kitsSendAiBtn")) { sendActiveKitToAi(); return; }
      if (target.closest("#kitsInstallWfBtn")) { installActiveKitWorkflow(); return; }
      if (target.closest("#kitsSlopRunBtn")) { runOfflineSlopCheck(); return; }

      var desktopConnBtn = target.closest("[data-desktop-connect-ai]");
      if (desktopConnBtn) {
        connectDetectedAis();
        return;
      }

      var copyUnivBtn = target.closest("[data-copy-universal-prompt]");
      if (copyUnivBtn) {
        copyWithMessage(getUniversalAgentPromptText(), "已复制发给 AI 的完整指令，直接粘贴发给你的 AI 即可");
        return;
      }

      var toggleCustomBtn = target.closest("[data-toggle-custom-dir]");
      if (toggleCustomBtn) {
        state.customDirOpen = !state.customDirOpen;
        renderCockpitStream();
        return;
      }

      var submitCustomBtn = target.closest("[data-submit-custom-dir]");
      if (submitCustomBtn) {
        installCustomDirHost();
        return;
      }

      var toggleBrainBtn = target.closest("[data-toggle-direct-brain]");
      if (toggleBrainBtn) {
        state.wantDirectBrainForm = !state.wantDirectBrainForm;
        state.freeBrowseMode = false;
        renderCockpitStream();
        return;
      }

      var showBrainBtn = target.closest("[data-show-direct-brain]");
      if (showBrainBtn) {
        state.wantDirectBrainForm = true;
        state.freeBrowseMode = false;
        renderCockpitStream();
        return;
      }

      var backDiscBtn = target.closest("[data-back-to-discover]");
      if (backDiscBtn) {
        state.wantDirectBrainForm = false;
        renderCockpitStream();
        return;
      }

      var copyDshPromptBtn = target.closest("[data-copy-dsh-prompt]");
      if (copyDshPromptBtn) {
        copyWithMessage(DSH_DEAI_COPY_PROMPT, "已复制，直接粘贴发给 AI 即可");
        return;
      }

      var recheckLiveBtn = target.closest("[data-recheck-live-ai]");
      if (recheckLiveBtn) {
        recheckLiveAiAfterRestart();
        return;
      }

      var saveBrainBtn = target.closest("[data-save-direct-brain]");
      if (saveBrainBtn) {
        saveDirectBrainKey();
        return;
      }

      var toggleGuideBtn = target.closest("[data-toggle-brain-guide]");
      if (toggleGuideBtn) {
        state.directBrainGuideOpen = !state.directBrainGuideOpen;
        renderCockpitStream();
        return;
      }

      var freeBrowseBtn = target.closest("[data-enter-free-browse]");
      if (freeBrowseBtn) {
        state.freeBrowseMode = true;
        renderCockpitStream();
        return;
      }

      var exitFreeBtn = target.closest("[data-exit-free-browse]");
      if (exitFreeBtn) {
        state.freeBrowseMode = false;
        state.wantDirectBrainForm = true;
        renderCockpitStream();
        return;
      }

      var iceBtn = target.closest("[data-desktop-icebreaker]");
      if (iceBtn) {
        var iceKind = iceBtn.getAttribute("data-desktop-icebreaker") || "habit";
        handleDesktopIcebreaker(iceKind, iceBtn.textContent.trim());
        return;
      }

      var plateauBtn = target.closest("[data-plateau-try]");
      if (plateauBtn) {
        if (state.plateauSending) return;
        state.plateauSending = true;
        renderCockpitStream();
        sendToHostAi(FIRST_RUN_PROMPT, {
          sentToast: "已发给左侧 AI，请在左侧直接回复它",
          copiedToast: "已复制，粘贴到左侧发给 AI 即可"
        }).then(function () {
          state.plateauSending = false;
          renderCockpitStream();
        });
        return;
      }

      var openDeckLink = target.closest("[data-open-deck-menu]");
      if (openDeckLink) {
        ev.stopPropagation();
        setDeckOpen(!state.deckOpen);
        return;
      }

      var quickAsm = target.closest("[data-quick-assemble]");
      if (quickAsm) {
        var qid = quickAsm.getAttribute("data-quick-assemble");
        if (qid) {
          assembleSurface(
            { modules: [qid], trigger: "human", reason: qid === "memory" ? "查看我的记忆" : "连接手机" },
            qid === "memory" ? "已打开我的记忆" : "已打开连接手机"
          );
        }
        return;
      }

      var askAiBtn = target.closest("[data-ask-ai]");
      if (askAiBtn) {
        var askKind = askAiBtn.getAttribute("data-ask-ai");
        if (askKind === "enable-git-backup") {
          sendToHostAi(ENABLE_GIT_BACKUP_PROMPT, {
            sentToast: "已请左侧 AI 帮你开启本地备份，请在左侧查看",
            copiedToast: "已复制，粘贴到左侧发给 AI 即可"
          });
        }
        return;
      }

      var deckTog = target.closest("[data-deck-toggle]");
      if (deckTog) {
        var modeAct = deckTog.getAttribute("data-deck-toggle");
        var mid = deckTog.getAttribute("data-module-id");
        if (mid) {
          if (modeAct === "assemble") assembleSurface({ modules: [mid], trigger: "human", reason: "手动打开" }, "已显示该功能");
          else assembleSurface({ dismiss: [mid], trigger: "human" }, "已收起该功能");
        }
        return;
      }

      var deckPin = target.closest("[data-deck-pin]");
      if (deckPin) {
        var pid = deckPin.getAttribute("data-deck-pin");
        var curPinned = deckPin.getAttribute("data-pinned") === "1";
        pinSurfaceModule(pid, !curPinned);
        return;
      }

      var magPin = target.closest("[data-mag-pin]");
      if (magPin) {
        var mpid = magPin.getAttribute("data-mag-pin");
        var mPinned = magPin.getAttribute("data-pinned") === "1";
        pinSurfaceModule(mpid, !mPinned);
        return;
      }

      var magDis = target.closest("[data-mag-dismiss]");
      if (magDis) {
        var mdid = magDis.getAttribute("data-mag-dismiss");
        if (mdid) assembleSurface({ dismiss: [mdid], trigger: "human" }, "已收起卡片");
        return;
      }

      var openPairBtn = target.closest("[data-open-pair]");
      if (openPairBtn) {
        openModal("pairModal");
        refreshMobilePass(false);
        refreshPairUri();
        refreshMobileStatus();
        return;
      }

      var openSmLink = target.closest("[data-open-shellmind]");
      if (openSmLink) {
        handleOpenShellMind(openSmLink, ev);
        return;
      }

      var approveBtn = target.closest("[data-mobile-approve]");
      if (approveBtn) {
        if (approveBtn.disabled) return;
        approveMobileQuestion(
          approveBtn.getAttribute("data-question-id"),
          approveBtn.getAttribute("data-choice")
        );
        return;
      }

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

      var pendingCard = target.closest("[data-pending-kind]");
      if (pendingCard) {
        var pKind = pendingCard.getAttribute("data-pending-kind");
        if (pKind === "proposal") {
          setRightPanel("memory");
        } else {
          setRightPanel("monitor");
        }
        return;
      }

      var decidePropBtn = target.closest("[data-decide-proposal]");
      if (decidePropBtn) {
        if (decidePropBtn.disabled) return;
        decideMemoryProposal(
          decidePropBtn.getAttribute("data-proposal-id"),
          decidePropBtn.getAttribute("data-decide-proposal")
        );
        return;
      }

      var copyUriBtn = target.closest("[data-copy-pair-uri]");
      if (copyUriBtn) {
        if (copyUriBtn.disabled) return;
        copyPairUri();
        return;
      }

      var copyCodeBtn = target.closest("[data-copy-pair-code]");
      if (copyCodeBtn) {
        if (copyCodeBtn.disabled) return;
        copyPrecomputedPairCode();
        return;
      }

      var refreshCodeBtn = target.closest("[data-refresh-pair-code]");
      if (refreshCodeBtn) {
        if (refreshCodeBtn.disabled) return;
        refreshMobilePass(true);
        return;
      }

      var mobileActBtn = target.closest("[data-mobile-action]");
      if (mobileActBtn) {
        if (mobileActBtn.disabled) return;
        triggerMobileAction(mobileActBtn.getAttribute("data-mobile-action"));
        return;
      }

      var starter = target.closest("[data-starter-prompt]");
      if (starter) {
        if (starter.disabled || (starter.getAttribute("data-requires-mobile") === "1" && !getMobileUiState().online)) {
          showToast("手机连上同一 Wi-Fi 后自动亮起");
          return;
        }
        sendPrompt(starter.getAttribute("data-starter-prompt") || "");
        return;
      }

      var staleBtn = target.closest("[data-mark-stale]");
      if (staleBtn) {
        if (staleBtn.disabled) return;
        markMemoryStale(staleBtn.getAttribute("data-mark-stale"));
        return;
      }

      var toggleRefsBtn = target.closest("[data-toggle-refs]");
      if (toggleRefsBtn) {
        var rid = toggleRefsBtn.getAttribute("data-toggle-refs") || "";
        if (rid) {
          state.openRefIds[rid] = !state.openRefIds[rid];
          renderRemoteHostCard();
          renderCockpitStream();
        }
        return;
      }

      var refStaleBtn = target.closest("[data-mark-ref-stale]");
      if (refStaleBtn) {
        if (refStaleBtn.disabled) return;
        markMemoryRefStale(refStaleBtn.getAttribute("data-mark-ref-stale"));
        return;
      }

      if (target.closest("#safetyStopBtn")) { toggleEmergencyStop(); return; }
      if (target.closest("#blindReviewBtn")) { toggleBlindReviewMode(); return; }
      if (target.closest("#smartSearchBtn")) { runSmartMemorySearch(); return; }
      if (target.closest("#compileMemoryBtn")) { runIncrementalCompile(); return; }
      if (target.closest("#memSyncSaveBtn")) { saveMemorySyncConfig(); return; }
      if (target.closest("#memSyncRunBtn")) { runMemorySyncNow(); return; }

      var revBtn = target.closest("[data-revert-hash]");
      if (revBtn) {
        if (revBtn.disabled) return;
        executeRevert(revBtn.getAttribute("data-revert-hash"), revBtn.getAttribute("data-revert-mode") || "");
        return;
      }

      var actBtn = target.closest("[data-action]");
      if (actBtn) {
        var act = actBtn.getAttribute("data-action");
        if (act === "open-preview") {
          setRightPanel("preview");
        } else if (act === "open-monitor") {
          setRightPanel("monitor");
        }
        return;
      }
    });

    if ($("memSyncMode")) {
      $("memSyncMode").addEventListener("change", function () { renderMemorySyncCard(); });
    }
    if ($("winMinBtn")) $("winMinBtn").addEventListener("click", function () {
      try { window.__EXO_DESKTOP__ && typeof window.__EXO_DESKTOP__.minimizeWindow === "function" && window.__EXO_DESKTOP__.minimizeWindow(); } catch (e) {}
    });
    if ($("winMaxBtn")) $("winMaxBtn").addEventListener("click", function () {
      try {
        var api = window.__EXO_DESKTOP__;
        if (!api) return;
        if (typeof api.toggleMaximize === "function") api.toggleMaximize();
        else if (typeof api.maximizeWindow === "function") api.maximizeWindow();
      } catch (e) {}
    });
    if ($("winHideBtn")) $("winHideBtn").addEventListener("click", function () {
      try {
        var api = window.__EXO_DESKTOP__;
        if (!api) return;
        if (typeof api.hideToEdge === "function") api.hideToEdge();
        else if (typeof api.closeToSide === "function") api.closeToSide();
        else if (typeof api.hideWindow === "function") api.hideWindow();
        else if (typeof api.closeWindow === "function") api.closeWindow();
      } catch (e) {}
    });
    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && $("kitsModal") && $("kitsModal").classList.contains("open")) {
        closeModal("kitsModal");
        return;
      }
      if (ev.key === "Enter" && ev.target && ev.target.id === "directBrainKeyInput" && !ev.isComposing) {
        ev.preventDefault();
        saveDirectBrainKey();
      }
      if (ev.key === "Enter" && ev.target && ev.target.id === "customDirPathInput" && !ev.isComposing) {
        ev.preventDefault();
        installCustomDirHost();
      }
    });

    // Listen for real-time theme sync dispatched by embedded host bridge
    window.addEventListener("exo-host-theme", function (ev) {
      var detail = ev && ev.detail;
      var nextTheme = typeof detail === "string"
        ? detail
        : (detail && typeof detail === "object" ? detail.theme : "");
      if (nextTheme === "dark" || nextTheme === "light") {
        applyTheme(nextTheme, false);
      }
    });

    window.addEventListener("resize", function () {
      var scrim = $("drawerScrim");
      if (scrim) scrim.classList.toggle("open", state.sidebarOpen && isNarrowViewport());
    });

    // Follow OS theme changes when user has not explicitly overridden
    try {
      var mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
      if (mq && typeof mq.addEventListener === "function") {
        mq.addEventListener("change", function (ev) {
          var saved = readPref(THEME_KEY);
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
        refreshMobileHosts();
        refreshDesktopDiscovery();
      });
      es.addEventListener("state.changed", function () {
        refreshWorkbenchState();
        refreshVitals(false);
        refreshMobileStatus();
        refreshMobileHosts();
      });
      es.addEventListener("surface.updated", function (ev) {
        try {
          var parsed = ev && ev.data ? JSON.parse(ev.data) : null;
          if (parsed && parsed.ok) {
            applySurfaceSnapshot(parsed, true);
            return;
          }
        } catch (e) {}
        refreshSurfaceState();
      });
      es.addEventListener("safety.emergency_stop", function () { refreshSafetyStatus(); });
      es.addEventListener("safety.resumed", function () { refreshSafetyStatus(); });
      window.addEventListener("beforeunload", function () {
        try { es.close(); } catch (e) {}
      });
    } catch (e) {}
  }

  /* ===== Bootstrap ===== */
  var refreshTriggerInFlight = null;
  function triggerFullRefresh() {
    if (refreshTriggerInFlight) return refreshTriggerInFlight;
    refreshTriggerInFlight = Promise.all([
      refreshHealthMeta(),
      refreshVitals(false),
      refreshWorkbenchState(),
      refreshMemoryCards(),
      refreshUndoList(),
      refreshMobileStatus(),
      refreshMobileHosts(),
      refreshSurfaceState(),
      refreshSafetyStatus(),
      refreshBlindReview(),
      refreshDesktopDiscovery(),
      refreshDirectBrain()
    ]).then(function () {
      refreshTriggerInFlight = null;
    }, function () {
      refreshTriggerInFlight = null;
    });
    return refreshTriggerInFlight;
  }

  function init() {
    if (isDesktopApp()) {
      document.documentElement.classList.add("is-desktop-app");
      var shellNode = document.querySelector(".cockpit-shell");
      if (shellNode) shellNode.classList.add("is-desktop-app");
    }
    loadPrefs();
    state.topics = loadLocalTopics();
    if (state.topics.length > 0) state.activeTopicId = state.topics[0].id;

    var params = new URLSearchParams(window.location.search || "");
    var qTheme = params.get("theme");
    var docTheme = document.documentElement.getAttribute("data-theme");
    if (qTheme === "dark" || qTheme === "light") applyTheme(qTheme, false);
    else applyTheme(docTheme === "dark" ? "dark" : "light", false);

    if (params.get("advanced") === "1") state.advancedPorts = true;
    applyAdvancedPrefs();

    var qMode = params.get("mode");
    var qPanel = params.get("panel");
    var qSidebar = params.get("sidebar");
    var initialSidebarOpen = qSidebar === "open"
      ? true
      : (qSidebar === "closed" ? false : (BOOT && BOOT.embeddedHost ? window.innerWidth >= 960 : !isNarrowViewport()));
    setSidebarOpen(initialSidebarOpen);

    bindEvents();
    window.__EXO_TRIGGER_REFRESH__ = triggerFullRefresh;
    renderPendingGroup();
    renderSidebarMemories();
    renderSidebarTopics();
    renderMembersFooter();
    renderUndoPanel();
    renderRemoteHostCard();
    renderCockpitStream();
    syncRemoteWebUrlGate(false);
    syncMobileActionControls();
    syncShellMindLinks();

    if (params.get("view") === "classic") {
      openClassicWorkbench();
    }

    Promise.all([
      refreshHealthMeta(),
      refreshVitals(true),
      refreshWorkbenchState(),
      refreshOnboarding(),
      refreshMemoryCards(),
      refreshUndoList(),
      refreshMobilePass(false),
      refreshPairUri(),
      refreshMobileStatus(),
      refreshMobileHosts(),
      refreshSurfaceState(),
      refreshSafetyStatus(),
      refreshBlindReview(),
      refreshDesktopDiscovery(),
      refreshDirectBrain()
    ]).then(function () {
      if (qMode === "onboarding") {
        setMode("onboarding", { autoCollapseSidebar: qSidebar !== "open" });
      } else {
        setMode("cockpit");
        var shouldOpen = qSidebar === "open"
          ? true
          : (qSidebar === "closed" ? false : (BOOT && BOOT.embeddedHost ? window.innerWidth >= 960 : !isNarrowViewport()));
        setSidebarOpen(shouldOpen);
      }

      if (qPanel === "monitor" || qPanel === "preview" || qPanel === "memory" || qPanel === "closed") {
        setRightPanel(qPanel);
      } else {
        setRightPanel("closed");
      }
    });

    connectSse();
    var pollTick = 0;
    pollTimer = setInterval(function () {
      if (document.hidden) return;
      pollTick += 1;
      var inPendingRestart = isDesktopApp() && getDesktopConnectionTruth().pendingRestart.length > 0 && !getDispatchableHost();
      if (inPendingRestart) {
        refreshWorkbenchState();
        refreshDesktopDiscovery();
      }
      if (pollTick % 5 === 0) {
        refreshVitals(false);
        refreshMobileHosts();
        if (isDesktopApp() && !inPendingRestart) {
          refreshDesktopDiscovery();
        }
      }
    }, 3000);
    if (isEmbeddedHost()) {
      surfacePollTimer = setInterval(function () {
        if (document.hidden) return;
        fetchJson("/api/exoskeleton/surface/state").then(function (res) {
          if (res.ok && res.data && res.data.ok) {
            var nextUpd = String(res.data.updatedAt || "");
            if (nextUpd && nextUpd !== state.lastSurfaceUpdatedAt) {
              applySurfaceSnapshot(res.data, true);
            }
          }
        });
      }, 2500);
    }
    pulseTimer = setInterval(function () {
      if (!document.hidden) tickGlassPulses();
    }, 1000);
    window.addEventListener("beforeunload", function () {
      if (pollTimer) clearInterval(pollTimer);
      if (surfacePollTimer) clearInterval(surfacePollTimer);
      if (pulseTimer) clearInterval(pulseTimer);
    });
  }

  function boot() {
    var hostReady = window.__EXO_HOST_READY__;
    if (hostReady && typeof hostReady.then === "function") {
      var started = false;
      var startOnce = function () {
        if (started) return;
        started = true;
        init();
      };
      var fallbackTimer = setTimeout(startOnce, 3000);
      hostReady.then(function () {
        clearTimeout(fallbackTimer);
        startOnce();
      }, function () {
        clearTimeout(fallbackTimer);
        startOnce();
      });
    } else {
      init();
    }
  }

  boot();
})();`;
}
