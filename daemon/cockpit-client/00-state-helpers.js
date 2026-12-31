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
  sidebarRail: !(BOOT && BOOT.embeddedHost),
  workbenchWidth: 308,
  workbenchCollapsed: true,
  recallTab: "files",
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
  editingPrefScopeId: "",
  editingPrefScopeDraft: "",
  savingPrefScopeId: "",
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
  homeQuickMultiBrain: false,
  homeQuickAnonymous: false,
  homeQuickBlindFirstRound: true,
  homeQuickThoughtMode: "pair",
  preferredHomeHostId: "",
  hiddenHomePills: {},
  hiddenSidebarNav: null,
  homeProjectTab: "active",
  archivedProjectDirs: {},
  ticketViewMode: "flow",
  homeQuickBusy: false,
  homeQuickResult: null,
  homeQuickAttachments: [],
  homeQuickUploadingCount: 0,
  peekAttachmentsByTarget: {},
  peekUploadingByTarget: {},
  attPreviewRequest: 0,
  attPreviewCurrent: null,
  thoughtTopics: [],
  thoughtModels: [],
  thoughtModelsLoaded: false,
  thoughtModelsLoading: false,
  thoughtModelsError: "",
  thoughtSelectedModelKeys: {},
  thoughtModelPerspectives: {},
  thoughtDetailsById: {},
  thoughtReadingIds: {},
  thoughtRethinkingIds: {},
  thoughtDelegatingIds: {},
  pendingThoughtTopicId: "",
  topicTasks: [],
  handoffReadyItems: [],
  expandedReadyIds: {},
  ackingReadyIds: {},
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
  sseSource: null,
  draftClientId: "exo-cockpit-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
  isComposing: false,
  sseDisconnected: false,
  sseReconnectTimer: null,
  sseReconnectAttempt: 0,
  uiAutoReloadTimer: null,
  pendingAutoReloadBuildId: "",
  autoReloadBlocked: false,
  lastFocusDraftSyncMs: 0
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
function isSidebarDrawerMode() { return isNarrowDrawerViewport() || isEmbeddedHost(); }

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

/* ===== Unified Cross-Surface Input Draft Sync & Offline Continuation ===== */
var UI_DRAFT_STORAGE_KEY = "exo.ui.drafts.v1";
var UI_DRAFT_ENDPOINT = "/api/exoskeleton/drafts";
var draftBindings = {};
var draftMemoryCache = null;

function readDraftStorageJson(key) {
  try {
    var bridgeStore = window && window.__EXO_DRAFT_STORAGE__;
    if (bridgeStore && typeof bridgeStore.getItem === "function") {
      var raw = bridgeStore.getItem(key);
      if (!raw) return {};
      var parsed = JSON.parse(raw);
      return (parsed && typeof parsed === "object" && !Array.isArray(parsed)) ? parsed : {};
    }
  } catch (e) {}
  if (typeof readJsonPref === "function") {
    var fallback = readJsonPref(key, {});
    return (fallback && typeof fallback === "object" && !Array.isArray(fallback)) ? fallback : {};
  }
  return {};
}

function writeDraftStorageJson(key, val) {
  var safeVal = (val && typeof val === "object" && !Array.isArray(val)) ? val : {};
  try {
    var bridgeStore = window && window.__EXO_DRAFT_STORAGE__;
    if (bridgeStore && typeof bridgeStore.setItem === "function") {
      bridgeStore.setItem(key, JSON.stringify(safeVal));
      return;
    }
  } catch (e) {}
  if (typeof writeJsonPref === "function") {
    try { writeJsonPref(key, safeVal); } catch (e) {}
  }
}

function readLocalDraftMap() {
  if (draftMemoryCache && typeof draftMemoryCache === "object") return draftMemoryCache;
  draftMemoryCache = readDraftStorageJson(UI_DRAFT_STORAGE_KEY);
  return draftMemoryCache;
}

function writeLocalDraftMap(map) {
  var next = (map && typeof map === "object" && !Array.isArray(map)) ? map : {};
  var keys = Object.keys(next);
  if (keys.length > 100) {
    keys.sort(function (a, b) {
      var ta = Math.max(Number(next[a] && next[a].updatedAt) || 0, Number(next[a] && next[a].clearedAt) || 0);
      var tb = Math.max(Number(next[b] && next[b].updatedAt) || 0, Number(next[b] && next[b].clearedAt) || 0);
      return tb - ta;
    });
    var trimmed = {};
    for (var i = 0; i < 100; i += 1) trimmed[keys[i]] = next[keys[i]];
    next = trimmed;
  }
  draftMemoryCache = next;
  writeDraftStorageJson(UI_DRAFT_STORAGE_KEY, next);
}

function getLocalDraftRecord(scopeKey) {
  var map = readLocalDraftMap();
  var rec = map[scopeKey];
  return (rec && typeof rec === "object")
    ? rec
    : { text: "", updatedAt: 0, clearedAt: 0, dirty: false, meta: undefined };
}

function setLocalDraftRecord(scopeKey, patch) {
  if (!scopeKey) return null;
  var map = readLocalDraftMap();
  var prev = getLocalDraftRecord(scopeKey);
  var next = Object.assign({}, prev, patch || {});
  map[scopeKey] = next;
  writeLocalDraftMap(map);
  return next;
}

function nextDraftTimestamp(scopeKey) {
  var rec = getLocalDraftRecord(scopeKey);
  var prev = Math.max(Number(rec.updatedAt) || 0, Number(rec.clearedAt) || 0);
  return Math.max(Date.now(), prev + 1);
}

function getPeekDraftScopeKey(hostId, sessionId, mode) {
  return "peek:" + String(hostId || "auto") + ":" + String(sessionId || "__new__") + ":" + String(mode || "direct");
}

function getHomeQuickDraftMeta() {
  var meta = {
    multiBrain: Boolean(state.homeQuickMultiBrain),
    anonymous: Boolean(state.homeQuickAnonymous),
    blindFirstRound: state.homeQuickBlindFirstRound !== false,
    thoughtMode: state.homeQuickThoughtMode === "draft" ? "draft" : "pair"
  };
  if (Array.isArray(state.homeQuickAttachments) && state.homeQuickAttachments.length > 0) {
    meta.attachments = state.homeQuickAttachments.slice();
  }
  return meta;
}

function hasSubstantiveDraftMeta(meta) {
  if (!meta || typeof meta !== "object") return false;
  if (Array.isArray(meta.attachments) && meta.attachments.length > 0) return true;
  if (typeof meta.title === "string" && meta.title.trim().length > 0) return true;
  return false;
}

function draftFetchJson(url, opts) {
  var fetchFn = (typeof window !== "undefined" && typeof window.fetch === "function")
    ? window.fetch.bind(window)
    : (typeof fetch === "function" ? fetch : null);
  if (!fetchFn) return Promise.resolve({ ok: false, status: 0, data: null });
  var cfg = opts ? Object.assign({}, opts) : {};
  var timeoutMs = typeof cfg.timeoutMs === "number" ? cfg.timeoutMs : 8000;
  delete cfg.timeoutMs;
  var controller = null;
  var timer = null;
  if (timeoutMs > 0 && !cfg.signal && typeof AbortController === "function") {
    controller = new AbortController();
    cfg.signal = controller.signal;
    timer = setTimeout(function () {
      try { controller.abort(); } catch (e) {}
    }, timeoutMs);
  }
  return fetchFn(url, cfg).then(function (res) {
    return res.text().then(function (txt) {
      if (timer) { clearTimeout(timer); timer = null; }
      var data = null;
      if (txt) {
        try { data = JSON.parse(txt); } catch (e) { data = null; }
      }
      return { ok: Boolean(res && res.ok), status: (res && res.status) || 0, data: data };
    });
  }).catch(function () {
    if (timer) { clearTimeout(timer); timer = null; }
    return { ok: false, status: 0, data: null };
  });
}

function registerDraftBinding(scopeKey, binding) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey || !binding) return null;
  var prev = draftBindings[cleanKey];
  if (prev && prev.localTimer) { clearTimeout(prev.localTimer); prev.localTimer = null; }
  if (prev && prev.remoteTimer) { clearTimeout(prev.remoteTimer); prev.remoteTimer = null; }
  var entry = Object.assign({
    scopeKey: cleanKey,
    isComposing: false,
    pendingRemote: null,
    localTimer: null,
    remoteTimer: null
  }, binding);
  draftBindings[cleanKey] = entry;
  return entry;
}

function unregisterDraftBinding(scopeKey) {
  var cleanKey = String(scopeKey || "").trim();
  var prev = draftBindings[cleanKey];
  if (!prev) return;
  if (prev.localTimer) { clearTimeout(prev.localTimer); prev.localTimer = null; }
  if (prev.remoteTimer) { clearTimeout(prev.remoteTimer); prev.remoteTimer = null; }
  delete draftBindings[cleanKey];
}

function applyRemoteDraftToBinding(scopeKey, payload) {
  if (!scopeKey || !payload) return false;
  var binding = draftBindings[scopeKey];
  var isCleared = payload.cleared === true;
  var nextText = isCleared ? "" : String(payload.text || "");
  var nextTs = Number(payload.updatedAt) || Date.now();
  var nextMeta = isCleared ? undefined : payload.meta;
  if (binding && (binding.isComposing || (state.isComposing && binding.getInput && document.activeElement === binding.getInput()))) {
    binding.pendingRemote = Object.assign({}, payload);
    return false;
  }
  setLocalDraftRecord(scopeKey, {
    text: nextText,
    updatedAt: isCleared ? 0 : nextTs,
    clearedAt: isCleared ? nextTs : 0,
    dirty: false,
    meta: nextMeta
  });
  if (binding && typeof binding.apply === "function") {
    binding.apply(nextText, nextMeta, payload);
  } else if (binding && typeof binding.getInput === "function") {
    var inp = binding.getInput();
    if (inp && inp.value !== nextText) inp.value = nextText;
  }
  return true;
}

function pushDraftScopeToServer(scopeKey) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return Promise.resolve({ ok: false, skipped: true });
  var rec = getLocalDraftRecord(cleanKey);
  if (!rec.dirty) return Promise.resolve({ ok: true, skipped: true });
  var ts = Number(rec.updatedAt) || Number(rec.clearedAt) || Date.now();
  var isClear = !rec.text && !hasSubstantiveDraftMeta(rec.meta);
  if (isClear) {
    var delUrl = UI_DRAFT_ENDPOINT +
      "?scopeKey=" + encodeURIComponent(cleanKey) +
      "&updatedAt=" + encodeURIComponent(String(ts)) +
      "&clientId=" + encodeURIComponent(state.draftClientId);
    return draftFetchJson(delUrl, {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ scopeKey: cleanKey, updatedAt: ts, clientId: state.draftClientId })
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        var latest = getLocalDraftRecord(cleanKey);
        if (Math.max(Number(latest.updatedAt) || 0, Number(latest.clearedAt) || 0) <= ts) {
          setLocalDraftRecord(cleanKey, { dirty: false });
        }
      }
      return res;
    });
  }
  return draftFetchJson(UI_DRAFT_ENDPOINT, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      scopeKey: cleanKey,
      text: String(rec.text || ""),
      updatedAt: ts,
      clientId: state.draftClientId,
      meta: rec.meta
    })
  }).then(function (res) {
    if (!res.ok || !res.data || res.data.ok === false) return res;
    var latest = getLocalDraftRecord(cleanKey);
    var latestTs = Math.max(Number(latest.updatedAt) || 0, Number(latest.clearedAt) || 0);
    if (res.data.stale && res.data.draft && Number(res.data.draft.updatedAt) > latestTs) {
      applyRemoteDraftToBinding(cleanKey, Object.assign({ cleared: false }, res.data.draft));
    } else if (res.data.stale && res.data.cleared && Number(res.data.clearedAt || 0) > latestTs) {
      applyRemoteDraftToBinding(cleanKey, { scopeKey: cleanKey, text: "", cleared: true, updatedAt: Number(res.data.clearedAt) });
    } else if (latestTs <= ts) {
      setLocalDraftRecord(cleanKey, { dirty: false });
    }
    return res;
  });
}

function recordLocalInputDraft(scopeKey, text, meta, opts) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return;
  var cfg = opts && typeof opts === "object" ? opts : {};
  var strText = String(text == null ? "" : text);
  var hasContent = strText.length > 0 || hasSubstantiveDraftMeta(meta);
  var ts = nextDraftTimestamp(cleanKey);
  var entry = draftBindings[cleanKey];
  var nextPatch = {
    text: strText,
    updatedAt: hasContent ? ts : 0,
    clearedAt: hasContent ? 0 : ts,
    dirty: true,
    meta: hasContent ? meta : undefined
  };

  if (cfg.immediate) {
    if (entry && entry.localTimer) { clearTimeout(entry.localTimer); entry.localTimer = null; }
    if (entry && entry.remoteTimer) { clearTimeout(entry.remoteTimer); entry.remoteTimer = null; }
    setLocalDraftRecord(cleanKey, nextPatch);
    if (!cfg.localOnly) pushDraftScopeToServer(cleanKey);
    return;
  }

  // Persist locally within <= 120ms debounce so crashes or daemon shutdowns never lose keystrokes.
  var map = readLocalDraftMap();
  map[cleanKey] = Object.assign({}, getLocalDraftRecord(cleanKey), nextPatch);
  draftMemoryCache = map;
  if (entry) {
    if (entry.localTimer) clearTimeout(entry.localTimer);
    entry.localTimer = setTimeout(function () {
      entry.localTimer = null;
      writeLocalDraftMap(readLocalDraftMap());
    }, 90);
    if (entry.remoteTimer) clearTimeout(entry.remoteTimer);
    if (entry.isComposing || cfg.localOnly) return;
    entry.remoteTimer = setTimeout(function () {
      entry.remoteTimer = null;
      pushDraftScopeToServer(cleanKey);
    }, 140);
  } else {
    writeLocalDraftMap(map);
    if (!cfg.localOnly) pushDraftScopeToServer(cleanKey);
  }
}

function clearUnifiedDraft(scopeKey) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return Promise.resolve({ ok: true, skipped: true });
  var entry = draftBindings[cleanKey];
  if (entry && entry.localTimer) { clearTimeout(entry.localTimer); entry.localTimer = null; }
  if (entry && entry.remoteTimer) { clearTimeout(entry.remoteTimer); entry.remoteTimer = null; }
  if (entry) entry.pendingRemote = null;
  var ts = nextDraftTimestamp(cleanKey);
  setLocalDraftRecord(cleanKey, {
    text: "",
    updatedAt: 0,
    clearedAt: ts,
    dirty: true,
    meta: undefined
  });
  return pushDraftScopeToServer(cleanKey);
}

function reconcileDraftScope(scopeKey) {
  var cleanKey = String(scopeKey || "").trim();
  if (!cleanKey) return Promise.resolve(null);
  var binding = draftBindings[cleanKey];
  var local = getLocalDraftRecord(cleanKey);
  if (binding && local.text && typeof binding.getInput === "function") {
    var curInput = binding.getInput();
    if (curInput && !curInput.value) {
      if (typeof binding.apply === "function") {
        binding.apply(local.text, local.meta, { scopeKey: cleanKey, text: local.text, updatedAt: local.updatedAt, localInit: true });
      } else {
        curInput.value = local.text;
      }
    }
  }
  return draftFetchJson(UI_DRAFT_ENDPOINT + "?scopeKey=" + encodeURIComponent(cleanKey), { method: "GET" }).then(function (res) {
    if (!res.ok || !res.data || res.data.ok === false) return res;
    var latestLocal = getLocalDraftRecord(cleanKey);
    var localTs = Math.max(Number(latestLocal.updatedAt) || 0, Number(latestLocal.clearedAt) || 0);
    var remote = res.data.draft || null;
    var remoteTs = remote ? (Number(remote.updatedAt) || 0) : 0;
    var remoteClearedAt = Number(res.data.clearedAt) || 0;

    if (remote && remoteTs > localTs) {
      applyRemoteDraftToBinding(cleanKey, Object.assign({ cleared: false }, remote));
      return res;
    }
    if (!remote && remoteClearedAt > localTs) {
      var curInp = binding && typeof binding.getInput === "function" ? binding.getInput() : null;
      if (latestLocal.text || (curInp && curInp.value)) {
        applyRemoteDraftToBinding(cleanKey, { scopeKey: cleanKey, text: "", cleared: true, updatedAt: remoteClearedAt });
      }
      return res;
    }
    if (localTs > 0 && (latestLocal.dirty || localTs > Math.max(remoteTs, remoteClearedAt))) {
      setLocalDraftRecord(cleanKey, { dirty: true });
      return pushDraftScopeToServer(cleanKey);
    }
    return res;
  });
}

function flushAllDirtyDrafts(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  // Capture latest live DOM values for all active bindings first.
  var bKeys = Object.keys(draftBindings);
  for (var b = 0; b < bKeys.length; b += 1) {
    var bk = bKeys[b];
    var binding = draftBindings[bk];
    if (!binding || typeof binding.getInput !== "function") continue;
    var inp = binding.getInput();
    if (!inp) continue;
    var liveVal = String(inp.value || "");
    var rec = getLocalDraftRecord(bk);
    var meta = typeof binding.getMeta === "function" ? binding.getMeta() : rec.meta;
    if (liveVal !== String(rec.text || "")) {
      recordLocalInputDraft(bk, liveVal, meta, { immediate: true, localOnly: Boolean(cfg.localOnly) });
    } else if (binding.localTimer) {
      clearTimeout(binding.localTimer);
      binding.localTimer = null;
      writeLocalDraftMap(readLocalDraftMap());
    }
  }
  writeLocalDraftMap(readLocalDraftMap());
  if (cfg.localOnly) return Promise.resolve([]);
  var map = readLocalDraftMap();
  var keys = Object.keys(map);
  var tasks = [];
  for (var i = 0; i < keys.length; i += 1) {
    if (map[keys[i]] && map[keys[i]].dirty) tasks.push(pushDraftScopeToServer(keys[i]));
  }
  return Promise.all(tasks);
}

function reconcileActiveDraftBindings() {
  var keys = Object.keys(draftBindings);
  var tasks = [];
  for (var i = 0; i < keys.length; i += 1) {
    tasks.push(reconcileDraftScope(keys[i]));
  }
  return Promise.all(tasks);
}

function handleIncomingDraftSse(payload) {
  if (!payload || typeof payload !== "object") return;
  var scopeKey = String(payload.scopeKey || "").trim();
  if (!scopeKey) return;
  if (payload.clientId && payload.clientId === state.draftClientId) return;
  var incomingTs = Number(payload.updatedAt) || 0;
  var local = getLocalDraftRecord(scopeKey);
  var localTs = Math.max(Number(local.updatedAt) || 0, Number(local.clearedAt) || 0);
  if (payload.cleared === true) {
    if (incomingTs < localTs) return;
  } else if (incomingTs <= localTs) {
    return;
  }
  applyRemoteDraftToBinding(scopeKey, payload);
}

function flushPendingRemoteDraftForScope(scopeKey) {
  var binding = draftBindings[scopeKey];
  if (!binding || !binding.pendingRemote) return false;
  var pending = binding.pendingRemote;
  binding.pendingRemote = null;
  var local = getLocalDraftRecord(scopeKey);
  var localTs = Math.max(Number(local.updatedAt) || 0, Number(local.clearedAt) || 0);
  var incTs = Number(pending.updatedAt) || 0;
  if (pending.cleared ? (incTs >= localTs) : (incTs > localTs)) {
    return applyRemoteDraftToBinding(scopeKey, pending);
  }
  return false;
}
