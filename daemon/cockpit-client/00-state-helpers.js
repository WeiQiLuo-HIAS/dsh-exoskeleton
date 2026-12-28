/* Exoskeleton Cockpit Client: Core State, DOM, Formatting & Fetch Helpers */
var SVG = {
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>'
};

var state = {
  theme: document.documentElement.getAttribute("data-theme") === "dark" ? "dark" : "light",
  activeView: "home",           // home | rooms | blueprint | preview | collab | memory | vault | local_apps | connect | ext_stage | compare_stage
  roomsFrameLoaded: false,
  swarmFrameLoaded: false,
  roomsDraftDirty: false,
  pendingRoomSelectWs: "",
  newerUiBuildId: "",
  layoutSyncTimer: null,
  pendingLayoutSyncSpaceId: "",
  sseUnloadHooked: false,
  savingPrefBusy: false,
  blindReviewBusy: false,
  extRegisterBusy: false,
  frpSaveBusy: false,
  frpProbeBusy: false,
  hostPopoverOpen: false,
  localAssets: null,
  assetsRefreshing: false,
  sidebarOpen: !(BOOT && BOOT.embeddedHost) && !(typeof window.innerWidth === "number" && window.innerWidth <= 820),
  sidebarWidth: 232,
  sidebarRail: false,
  workbenchWidth: 308,
  workbenchCollapsed: Boolean(BOOT && BOOT.embeddedHost),
  workbenchDrawerOpen: false,
  workbenchCollapsedBeforeCompare: null,
  workbenchCollapsedBeforePeek: null,
  collapsedWidgetIds: {},
  widgetHeights: {},
  spaceHiddenViews: {},
  spaces: [],
  customRoomGroups: [],
  roomNeedsHuman: [],
  spaceTemplates: [],
  activeSpaceId: "",
  createSpaceTemplateId: "research_dev",
  creatingSpace: false,
  capabilityCatalog: null,
  catalogActiveCategory: "all",
  detectedEcosystems: [],
  activeViewReplacements: {},
  activeStageExtensionId: "",
  stageExtViewMeta: {},
  webAiStatus: null,
  webAiBusyProvider: "",
  webAiLastReply: {},
  activeCompareId: "",
  compareStageMode: "evidence",
  compareReturnView: "home",
  compareReturnId: "",
  takingSnapshot: false,
  peekMode: "",                 // "" | session | memory | vitals
  peekHostId: "",
  peekMemoryId: "",
  peekRelayMode: "direct",      // direct | handoff
  daemonOrigin: "",
  daemonUiUrl: "",
  advancedPorts: false,
  selectedWorkspaceDir: "",
  workspaceEpoch: 0,
  stateRequest: 0,
  overviewRequest: 0,
  workspaceStatus: "loading",
  lastSyncTime: "",
  copyRequest: 0,
  savingBrain: false,
  snoozeBusy: {},
  workspaces: [],
  workspacesOverview: null,
  vitals: null,
  capabilities: null,
  wbState: null,
  onboarding: null,
  undo: null,
  memories: [],
  memorySourceMode: "cortex",
  memFilter: "all",
  preferences: [],
  prefBusyId: "",
  pendingProposals: [],
  decidingProposalIds: {},
  markingStaleIds: {},
  markedRefPaths: {},
  surface: null,
  mobileHosts: [],
  mobileQuestions: [],
  sessionHosts: [],
  selectedSessionId: "__new__",
  peekDraftsByTarget: readJsonPref("exo.cockpit.peekDrafts.v2", {}),
  peekDraft: { direct: "", handoff: "", title: "" },
  personaDraftBySpace: {},
  webAiDraftByProvider: {},
  compareResolveNoteById: {},
  selectedModelId: "",
  hostSending: false,
  hostReplies: [],
  policies: null,
  policyBusy: false,
  quietDigestData: null,
  reviewCompares: [],
  resolvingCompareIds: {},
  snoozedIds: {},
  extensions: [],
  builtinCapabilities: [],
  activeExtViewId: "",
  userChoseBuiltinPreview: false,
  extOfflineMap: {},
  extWidgetData: {},
  hiddenWidgetIds: {},
  previewZoomed: false,
  previewMenuOpen: false,
  activePreviewVersionId: "",
  lastMainContext: null,
  approvingIds: {},
  handoffInbox: [],
  photoNotes: [],
  photoRequest: 0,
  ackingHandoffIds: {},
  draftActionBusy: {},
  recentAdoptedDrafts: [],
  openAnnotateNodeId: "",
  annotatingNodeId: "",
  bpSortOrder: "newest",
  bpExpandedIds: {},
  bpExpandAllMode: "",
  bpTocExpanded: false,
  releasingTicketIds: {},
  mobilePass: null,
  mobileStatus: null,
  remoteStatus: null,
  pairUri: "",
  tunnelBusy: false,
  frpConfig: null,
  frpAvailable: false,
  frpBusy: false,
  frpRequest: 0,
  mobileRequest: 0,
  mobileStreamStatus: null,
  reverting: false,
  savingRemoteUrl: false,
  memorySync: null,
  memorySyncBusy: false,
  safetyStatus: null,
  safetyBusy: false,
  blindReview: { enabled: false, whitelist: [] },
  memAssistBusy: false,
  desktopDiscovery: null,
  desktopConnecting: false,
  wantDirectBrainForm: false,
  customDirOpen: false,
  freeBrowseMode: false,
  kitsList: [],
  kitsLoaded: false,
  kitsLoading: false,
  kitsActiveKitId: "",
  kitsActiveDocId: "",
  kitsDocCache: {},
  kitsInstallBusy: false,
  kitsSlopGenre: "prose",
  kitsSlopBusy: false,
  kitsSlopReport: null,
  cmdkIndex: 0,
  cmdkItems: [],
  classicLoaded: false,
  classicLoading: false,
  lastVisibleRefreshMs: 0,
  sseSource: null
};

var toastTimer = null;

function $(id) { return document.getElementById(id); }

function escapeHtml(text) {
  return String(text == null ? "" : text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function hideToast() {
  var el = $("toast");
  if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
  if (el) el.classList.remove("show");
}

function showToast(msg) {
  var el = $("toast");
  if (!el || !msg) return;
  el.textContent = String(msg);
  el.classList.add("show");
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { el.classList.remove("show"); toastTimer = null; }, 2200);
}

function copyToClipboard(text, okMsg) {
  var val = String(text || "");
  if (!val) return Promise.resolve(false);
  if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
    return navigator.clipboard.writeText(val).then(function () {
      if (okMsg) showToast(okMsg);
      return true;
    }, function () {
      return fallbackCopy(val, okMsg);
    });
  }
  return Promise.resolve(fallbackCopy(val, okMsg));
}

function fallbackCopy(val, okMsg) {
  try {
    var ta = document.createElement("textarea");
    ta.value = val;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    var copied = document.execCommand("copy");
    ta.remove();
    if (!copied) throw new Error("copy failed");
    if (okMsg) showToast(okMsg);
    return true;
  } catch (e) {
    showToast("剪贴板不可用，请手动复制");
    return false;
  }
}

function formatTime(iso) {
  if (!iso) return "--:--";
  var d = new Date(iso);
  if (isNaN(d.getTime())) return "--:--";
  var hh = String(d.getHours()).padStart(2, "0");
  var mm = String(d.getMinutes()).padStart(2, "0");
  return hh + ":" + mm;
}

function updateSyncTime() {
  var el = $("syncTime");
  var last = state.lastSyncTime;
  if (!el) return;
  el.textContent = state.workspaceStatus === "ready" ? "同步：" + last :
    (state.workspaceStatus === "loading" ? "正在同步项目…" : "同步失败" + (last ? " · 上次 " + last : ""));
}

function workspaceKey(dir) {
  var path = String(dir || "").trim().split(String.fromCharCode(92)).join("/");
  while (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  return /^(?:[A-Za-z]:|[/][/])/.test(path) ? path.toLowerCase() : path;
}

function sameWorkspace(a, b) {
  return Boolean(a && b && workspaceKey(a) === workspaceKey(b));
}

function currentWorkspaceReady() {
  return state.workspaceStatus === "ready" && state.wbState && sameWorkspace(state.wbState.workspaceDir, getTargetWorkspaceDir());
}

function isEmbeddedHost() {
  var attr = (document && document.documentElement && typeof document.documentElement.getAttribute === "function")
    ? String(document.documentElement.getAttribute("data-embedded-host") || "").trim()
    : "";
  return Boolean((BOOT && BOOT.embeddedHost) || attr);
}
function isDesktopApp() { return Boolean(!isEmbeddedHost() && window.__EXO_DESKTOP__); }
function isSentinelViewport() { return typeof window.innerWidth === "number" && window.innerWidth <= 640; }
function isNarrowDrawerViewport() { return typeof window.innerWidth === "number" && window.innerWidth <= 820; }

function isMobileBrowser() {
  var ua = (navigator && navigator.userAgent) ? String(navigator.userAgent) : "";
  return /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
}

function getTargetWorkspaceDir() {
  if (state.selectedWorkspaceDir) return state.selectedWorkspaceDir;
  if (state.wbState && typeof state.wbState.workspaceDir === "string" && state.wbState.workspaceDir.trim()) {
    return state.wbState.workspaceDir.trim();
  }
  if (BOOT && typeof BOOT.workspaceDir === "string" && BOOT.workspaceDir.trim()) {
    return BOOT.workspaceDir.trim();
  }
  return "";
}

function withWorkspaceQuery(url, explicitWs) {
  var ws = typeof explicitWs === "string" ? explicitWs.trim() : getTargetWorkspaceDir();
  if (!ws) return url;
  var sep = url.indexOf("?") >= 0 ? "&" : "?";
  return url + sep + "workspaceDir=" + encodeURIComponent(ws);
}

function fetchJson(url, opts) {
  var cfg = opts ? Object.assign({}, opts) : {};
  var timeoutMs = typeof cfg.timeoutMs === "number" ? cfg.timeoutMs : 20000;
  delete cfg.timeoutMs;
  var controller = null;
  var timer = null;
  var timedOut = false;
  if (timeoutMs > 0 && !cfg.signal && typeof AbortController === "function") {
    controller = new AbortController();
    cfg.signal = controller.signal;
    timer = setTimeout(function () {
      timedOut = true;
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
  }
  return fetch(url, cfg).then(function (res) {
    return res.text().then(function (txt) {
      if (timer) { clearTimeout(timer); timer = null; }
      var data = null;
      if (txt) {
        try { data = JSON.parse(txt); } catch (e) { data = { rawText: txt }; }
      }
      return { ok: res.ok, status: res.status, data: data };
    });
  }).catch(function (err) {
    if (timer) { clearTimeout(timer); timer = null; }
    var isTimeout = timedOut || (err && err.name === "AbortError" && timeoutMs > 0);
    return {
      ok: false,
      status: 0,
      data: null,
      timedOut: Boolean(isTimeout),
      error: isTimeout ? "请求超时，请检查本地服务状态后重试" : String((err && err.message) || err || "network")
    };
  });
}

function recordDaemonUrls(data) {
  if (!data || typeof data !== "object") return;
  if (typeof data.origin === "string" && data.origin) state.daemonOrigin = data.origin.replace(/\/+$/, "");
  if (typeof data.uiUrl === "string" && data.uiUrl) state.daemonUiUrl = data.uiUrl;
}
