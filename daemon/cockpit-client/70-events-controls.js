/* Exoskeleton Cockpit Client: Direct Controls, Keyboard Shortcuts, Extension Bridge & Host Sync Events */
/* ===== Desktop Bridge Helpers (Native Pickers, Auto-Launch & Local AI Discovery) ===== */
function getDesktopBridge() {
  return window.exoskeletonDesktop || window.__EXO_DESKTOP__ || null;
}

function hasDesktopPickDirectory() {
  var b = getDesktopBridge();
  return Boolean(b && typeof b.pickDirectory === "function");
}

function hasDesktopPickFile() {
  var b = getDesktopBridge();
  return Boolean(b && typeof b.pickFile === "function");
}

function hasDesktopAutoLaunch() {
  var b = getDesktopBridge();
  return Boolean(b && typeof b.getAutoLaunch === "function" && typeof b.setAutoLaunch === "function");
}

function syncMemSyncDirPickerVisibility() {
  var btn = $("pickMemSyncDirBtn");
  if (!btn) return;
  var mode = $("memSyncMode") ? $("memSyncMode").value : "local-dir";
  btn.classList.toggle("hidden", !hasDesktopPickDirectory() || mode !== "local-dir");
}

function syncDesktopPickerVisibility() {
  var canDir = hasDesktopPickDirectory();
  var canFile = hasDesktopPickFile();
  var dirBtns = document.querySelectorAll("[data-pick-dir-for]");
  for (var i = 0; i < dirBtns.length; i += 1) {
    if (dirBtns[i].id === "pickMemSyncDirBtn") continue;
    dirBtns[i].classList.toggle("hidden", !canDir);
  }
  syncMemSyncDirPickerVisibility();
  var fileBtns = document.querySelectorAll("[data-pick-file-for], [data-pick-slop-file]");
  for (var j = 0; j < fileBtns.length; j += 1) {
    fileBtns[j].classList.toggle("hidden", !canFile);
  }
  var autoRow = $("autoLaunchSettingRow");
  if (autoRow) autoRow.classList.toggle("hidden", !hasDesktopAutoLaunch());
}

function applyAutoLaunchUiState(enabled, appliedToSystem) {
  var on = Boolean(enabled);
  state.autoLaunchEnabled = on;
  var tog = $("autoLaunchToggle");
  if (tog) {
    tog.classList.toggle("on", on);
    tog.setAttribute("aria-checked", on ? "true" : "false");
  }
  var desc = $("autoLaunchSettingDesc");
  if (desc) {
    desc.textContent = appliedToSystem === false
      ? "重启电脑后自动运行本机服务并保持手机连通（安装版自动生效）"
      : "重启电脑后自动运行本机服务并保持手机连通";
  }
}

function syncAutoLaunchSetting() {
  var bridge = getDesktopBridge();
  if (!bridge || typeof bridge.getAutoLaunch !== "function") return Promise.resolve();
  return Promise.resolve(bridge.getAutoLaunch()).then(function (res) {
    if (res && typeof res === "object") {
      var val = typeof res.enabled === "boolean" ? res.enabled : Boolean(res.autoLaunch);
      applyAutoLaunchUiState(val, res.appliedToSystem);
    } else if (typeof res === "boolean") {
      applyAutoLaunchUiState(res, true);
    }
  }, function () {});
}

function enhanceCustomDirPicker() {
  if (!hasDesktopPickDirectory()) return;
  var inp = $("customDirPathInput");
  if (!inp || !inp.parentNode) return;
  if ($("pickCustomDirBtn")) return;
  var btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-mini";
  btn.id = "pickCustomDirBtn";
  btn.setAttribute("data-pick-dir-for", "customDirPathInput");
  btn.setAttribute("data-pick-title", "选择 AI 软件安装目录");
  btn.textContent = "选择文件夹";
  if (inp.nextSibling) inp.parentNode.insertBefore(btn, inp.nextSibling);
  else inp.parentNode.appendChild(btn);
}

function scanLocalAiDiscovery(showNotice) {
  if (state.localAiScanning) return Promise.resolve();
  state.localAiScanning = true;
  if (state.activeView === "local_apps") renderLocalAppsStage();
  return fetchJson("/api/exoskeleton/desktop/discover-ais").then(function (res) {
    state.localAiScanning = false;
    if (res.ok && res.data && res.data.ok !== false) {
      state.localAiScanResult = res.data;
      state.desktopDiscovery = res.data;
      if (showNotice) {
        var found = Array.isArray(res.data.detected)
          ? res.data.detected.length
          : (Array.isArray(res.data.clients) ? res.data.clients.length : (Array.isArray(res.data.items) ? res.data.items.length : 0));
        showToast(found > 0 ? ("扫描完成，检测到 " + found + " 款本机 AI 软件") : "扫描完成，暂未在默认目录搜到本机 AI，可手动选择软件目录");
      }
    } else if (showNotice) {
      showToast((res.data && res.data.error) || "扫描本机 AI 失败，请稍后重试");
    }
    if (state.activeView === "local_apps") renderLocalAppsStage();
    if (state.activeView === "home") renderHomeStage();
    return res;
  });
}

function connectLocalAiFromApps(aiId, customDir) {
  var id = String(aiId || "").trim().toLowerCase();
  if (!id || state.localAiConnectingId) return Promise.resolve();
  state.localAiConnectingId = id;
  if (state.activeView === "local_apps") renderLocalAppsStage();
  var payload = { id: id };
  if (customDir) payload.customDir = String(customDir).trim();
  return fetchJson("/api/exoskeleton/ai-discovery/connect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    if (res.status === 404) {
      return fetchJson("/api/exoskeleton/desktop/connect-ai", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload)
      });
    }
    return res;
  }).then(function (res) {
    state.localAiConnectingId = "";
    if (res.ok && res.data && res.data.ok !== false) {
      if (customDir) state.localAppsCustomDirDraft = "";
      showToast(sanitizePlainCopy(res.data.message || ("已接入 " + id + "（原有配置已备份），重启或刷新该软件即可上线。")));
      Promise.all([
        scanLocalAiDiscovery(false),
        refreshLocalAssets(false),
        refreshOnboarding(),
        refreshDesktopDiscovery()
      ]);
    } else {
      showToast(sanitizePlainCopy((res.data && res.data.error) || "接入未完成，请核对软件安装状态或手动选择软件目录"));
      if (state.activeView === "local_apps") renderLocalAppsStage();
    }
    return res;
  });
}

/* ===== OS-Aware Shortcuts, Right Inspector Toggle & Focus-Safe Keyboard Helpers ===== */
var INSPECTOR_COLLAPSED_KEY = "exo_inspector_collapsed_v4";

function isMacPlatform() {
  try {
    var p = (navigator && navigator.userAgentData && navigator.userAgentData.platform)
      || (navigator && navigator.platform)
      || (navigator && navigator.userAgent)
      || "";
    return /mac|iphone|ipad|ipod/i.test(String(p));
  } catch (e) {
    return false;
  }
}

function getPrimaryModShortcutLabel() {
  return isMacPlatform() ? "\u2318K" : "Ctrl+K";
}

function syncPlatformShortcutHints() {
  var modLabel = getPrimaryModShortcutLabel();
  if (typeof window !== "undefined") {
    window.__EXO_CMDK_SHORTCUT__ = modLabel;
    if (typeof window.__EXO_SYNC_OS_KEYCAPS__ === "function") {
      try { window.__EXO_SYNC_OS_KEYCAPS__(); } catch (e) {}
    }
  }
  var keycapEl = $("cmdkKeycap") || (document.querySelector ? document.querySelector("#cmdkBtn .kbd-cap") : null);
  if (keycapEl) keycapEl.textContent = modLabel;
  var cmdkBtn = $("cmdkBtn");
  if (cmdkBtn) cmdkBtn.setAttribute("title", "搜索功能、项目或记忆 (" + modLabel + ")");
  var bottomHint = $("bottomCmdkHint");
  if (bottomHint) {
    bottomHint.textContent = modLabel + " 搜索";
  } else {
    var bar = $("bottomBar");
    var spans = bar && bar.querySelectorAll ? bar.querySelectorAll(".bottom-right span") : [];
    for (var i = 0; i < spans.length; i += 1) {
      if (spans[i] && /K\s*搜索/.test(String(spans[i].textContent || ""))) {
        spans[i].textContent = modLabel + " 搜索";
        break;
      }
    }
  }
}

function syncInspectorToggleUi() {
  var isNarrow = isNarrowDrawerViewport() || isEmbeddedHost();
  var isHidden = isNarrow ? !Boolean(state.workbenchDrawerOpen) : Boolean(state.workbenchCollapsed);
  if (typeof syncInspectorToggleButton === "function") {
    syncInspectorToggleButton(isHidden);
  }
  var btn = $("topbarInspectorToggleBtn");
  if (btn) {
    btn.setAttribute("aria-expanded", isHidden ? "false" : "true");
    btn.classList.toggle("is-active", !isHidden);
  }
  var pane = $("sideWorkbenchPane");
  if (pane) {
    if (isHidden) {
      try { pane.inert = true; } catch (e) {}
      pane.setAttribute("inert", "");
      pane.setAttribute("aria-hidden", "true");
    } else {
      try { pane.inert = false; } catch (e) {}
      pane.removeAttribute("inert");
      pane.removeAttribute("aria-hidden");
    }
  }
}

function toggleRightInspectorPane(forceOpen) {
  var isNarrow = isNarrowDrawerViewport() || isEmbeddedHost();
  if (isNarrow) {
    state.workbenchDrawerOpen = typeof forceOpen === "boolean" ? forceOpen : !Boolean(state.workbenchDrawerOpen);
    syncLayoutCssVars();
    if (typeof positionHostStatusPopover === "function") positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
    syncInspectorToggleUi();
  } else {
    state.workbenchCollapsed = typeof forceOpen === "boolean" ? !forceOpen : !Boolean(state.workbenchCollapsed);
    if (typeof writePref === "function") {
      writePref(INSPECTOR_COLLAPSED_KEY, state.workbenchCollapsed ? "1" : "0");
    }
    syncLayoutCssVars();
    renderSideWorkbench();
    renderSpaceTabsBar();
    persistCurrentSpaceLayout(true);
    syncInspectorToggleUi();
  }
}

function isEditableKeyboardTarget(el) {
  if (!el) return false;
  var tag = el.tagName ? String(el.tagName).toUpperCase() : "";
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  if (el.isContentEditable) return true;
  if (typeof el.closest === "function" && el.closest('[contenteditable="true"]')) return true;
  return false;
}

/* ===== Direct UI Control Event Bindings ===== */
function bindDirectControlEvents() {
  var handleSidebarRailToggle = function () {
    if (isSidebarDrawerMode()) {
      setSidebarOpen(!state.sidebarOpen);
    } else {
      if (!state.sidebarOpen) {
        state.sidebarOpen = true;
        state.sidebarRail = false;
        setSidebarOpen(true);
      } else {
        state.sidebarRail = !Boolean(state.sidebarRail);
        if (!state.sidebarRail && state.sidebarWidth < 196) state.sidebarWidth = 232;
        syncLayoutCssVars();
      }
      if (typeof saveGlobalSidebarPref === "function") saveGlobalSidebarPref();
      persistCurrentSpaceLayout(true);
    }
  };
  if ($("sidebarToggleBtn")) $("sidebarToggleBtn").addEventListener("click", handleSidebarRailToggle);
  if ($("sidebarRailEdgeToggleBtn")) $("sidebarRailEdgeToggleBtn").addEventListener("click", function (ev) {
    ev.preventDefault();
    ev.stopPropagation();
    handleSidebarRailToggle();
  });
  if ($("sidebarRailEdgeToggleBtn")) $("sidebarRailEdgeToggleBtn").addEventListener("mousedown", function (ev) {
    ev.stopPropagation();
  });
  if ($("brandHomeBtn")) $("brandHomeBtn").addEventListener("click", function () { setActiveView("home"); });
  if ($("homeQuickSendBtn")) $("homeQuickSendBtn").addEventListener("click", function () { submitHomeQuickInput(); });
  if ($("homeQuickAttachBtn")) $("homeQuickAttachBtn").addEventListener("click", function () {
    var fInp = $("homeQuickFileInput");
    if (fInp && typeof fInp.click === "function") fInp.click();
  });
  if ($("homeQuickFileInput")) $("homeQuickFileInput").addEventListener("change", function (ev) {
    var inp = ev && ev.target ? ev.target : $("homeQuickFileInput");
    var files = inp && inp.files ? inp.files : null;
    if (files && files.length && typeof uploadHomeQuickFiles === "function") {
      uploadHomeQuickFiles(files);
    }
    if (inp) inp.value = "";
  });
  if ($("attPreviewCopyPathBtn")) $("attPreviewCopyPathBtn").addEventListener("click", function () {
    var cur = state.attPreviewCurrent;
    if (cur && cur.path) copyToClipboard(cur.path, "已复制附件本机路径");
  });
  if ($("homeQuickMultiBrainToggle")) $("homeQuickMultiBrainToggle").addEventListener("click", function (ev) {
    ev.stopPropagation();
    if (typeof openHomeRecipientPickerMenu === "function") {
      openHomeRecipientPickerMenu($("homeQuickMultiBrainToggle"));
      return;
    }
    state.homeQuickMultiBrain = !state.homeQuickMultiBrain;
    renderHomeQuickResultStrip();
    if (state.homeQuickMultiBrain) refreshThoughtModels(false);
  });
  if ($("homeQuickInput")) {
    $("homeQuickInput").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
        ev.preventDefault();
        submitHomeQuickInput();
      }
    });
    $("homeQuickInput").addEventListener("input", function (ev) {
      if (typeof recordLocalInputDraft === "function") {
        recordLocalInputDraft("home:quick", ev.target ? ev.target.value : "", getHomeQuickDraftMeta());
      }
    });
  }
  if ($("drawerScrim")) $("drawerScrim").addEventListener("click", function () { setSidebarOpen(false); closeSidePeek(); });
  if ($("closePeekBtn")) $("closePeekBtn").addEventListener("click", closeSidePeek);
  if ($("themeToggleBtn")) $("themeToggleBtn").addEventListener("click", toggleTheme);
  if ($("modalThemeRow")) $("modalThemeRow").addEventListener("click", toggleTheme);
  if ($("cmdkBtn")) $("cmdkBtn").addEventListener("click", function () { openModal("cmdkModal"); });
  if ($("settingsBtn")) $("settingsBtn").addEventListener("click", function () { openModal("settingsModal"); syncAutoLaunchSetting(); });
  if ($("autoLaunchToggle")) $("autoLaunchToggle").addEventListener("click", function () {
    var bridge = getDesktopBridge();
    if (!bridge || typeof bridge.setAutoLaunch !== "function" || state.autoLaunchBusy) return;
    var nextEnabled = !Boolean(state.autoLaunchEnabled);
    state.autoLaunchBusy = true;
    $("autoLaunchToggle").disabled = true;
    Promise.resolve(bridge.setAutoLaunch(nextEnabled)).then(function (res) {
      state.autoLaunchBusy = false;
      if ($("autoLaunchToggle")) $("autoLaunchToggle").disabled = false;
      if (res && res.ok !== false) {
        var finalOn = typeof res.enabled === "boolean" ? res.enabled : (typeof res.autoLaunch === "boolean" ? res.autoLaunch : nextEnabled);
        applyAutoLaunchUiState(finalOn, res.appliedToSystem);
        showToast(finalOn
          ? (res.appliedToSystem === false
            ? "已保存开机自动启动设置，安装版重启电脑后自动生效"
            : "已开启开机自动启动，重启电脑后自动运行本机服务并保持手机连通")
          : "已关闭开机自动启动");
      } else {
        showToast((res && res.error) || "更新开机自动启动设置失败");
        syncAutoLaunchSetting();
      }
    }, function () {
      state.autoLaunchBusy = false;
      if ($("autoLaunchToggle")) $("autoLaunchToggle").disabled = false;
      showToast("更新开机自动启动设置失败");
    });
  });
  (function subscribeAutoLaunchUpdates() {
    var bridge = getDesktopBridge();
    if (bridge && typeof bridge.onAutoLaunchChanged === "function") {
      bridge.onAutoLaunchChanged(function (payload) {
        if (payload && typeof payload === "object") {
          var val = typeof payload.enabled === "boolean" ? payload.enabled : Boolean(payload.autoLaunch);
          applyAutoLaunchUiState(val, payload.appliedToSystem);
        }
      });
    }
  })();
  if ($("openPairQuickBtn")) $("openPairQuickBtn").addEventListener("click", function () { openModal("pairModal"); });
  if ($("openWebAiQuickBtn")) $("openWebAiQuickBtn").addEventListener("click", function () { openModal("webAiModal"); });
  if ($("openCatalogBtn")) $("openCatalogBtn").addEventListener("click", function () {
    openModal("catalogModal");
    setTimeout(function () { if ($("catalogSearchInput")) $("catalogSearchInput").focus(); }, 30);
  });
  if ($("openRecallBtn")) $("openRecallBtn").addEventListener("click", function () {
    if (state.peekMode === "recall") {
      closeSidePeek();
    } else {
      openSidePeek("recall");
    }
  });
  if ($("pendingAttentionPill")) $("pendingAttentionPill").addEventListener("click", function () {
    var wfWaiting = (state.workflowOverview && Array.isArray(state.workflowOverview.runs))
      ? state.workflowOverview.runs.some(function (r) { return r && r.status === "waiting_human"; })
      : false;
    var gate = typeof getCurrentHomeGate === "function" ? getCurrentHomeGate() : { visible: false };
    var readyUnread = (Array.isArray(state.handoffReadyItems) ? state.handoffReadyItems : []).some(function (it) { return it && it.acked !== true; });
    if (gate.visible || readyUnread) {
      setActiveView("home");
      setTimeout(function () {
        var el = $("pendingDecisionsCard");
        if (el && !el.classList.contains("hidden") && el.scrollIntoView) el.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    } else if (wfWaiting) {
      setActiveView("collab");
    } else {
      setActiveView("rooms");
    }
  });
  if ($("openCreateSpaceBtn")) $("openCreateSpaceBtn").addEventListener("click", function () { openModal("createSpaceModal"); });
  if ($("workbenchAddBtn")) $("workbenchAddBtn").addEventListener("click", function () { openModal("catalogModal"); });
  if ($("topbarInspectorToggleBtn")) {
    $("topbarInspectorToggleBtn").addEventListener("click", function () {
      if (typeof window !== "undefined" && window.__exoIaNavLayoutBound) {
        setTimeout(function () {
          if (!isNarrowDrawerViewport() && !isEmbeddedHost() && typeof writePref === "function") {
            writePref(INSPECTOR_COLLAPSED_KEY, state.workbenchCollapsed ? "1" : "0");
          }
          syncInspectorToggleUi();
        }, 0);
        return;
      }
      toggleRightInspectorPane();
    });
  }
  if ($("workbenchCollapseBtn")) $("workbenchCollapseBtn").addEventListener("click", function () {
    toggleRightInspectorPane(false);
  });
  if ($("workbenchScrim")) $("workbenchScrim").addEventListener("click", function () {
    state.workbenchDrawerOpen = false;
    syncLayoutCssVars();
    positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
    syncInspectorToggleUi();
  });
  if ($("submitCreateSpaceBtn")) $("submitCreateSpaceBtn").addEventListener("click", createNewSpace);
  if ($("createSpaceNameInput")) $("createSpaceNameInput").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") { ev.preventDefault(); createNewSpace(); }
  });
  if ($("catalogSearchInput")) $("catalogSearchInput").addEventListener("input", renderCatalogModal);
  if ($("catalogOpenWebAiBtn")) $("catalogOpenWebAiBtn").addEventListener("click", function () { closeModal("catalogModal"); openModal("webAiModal"); });
  if ($("catalogOpenVaultExtBtn")) $("catalogOpenVaultExtBtn").addEventListener("click", function () {
    closeModal("catalogModal");
    if (typeof openVaultExtensionMountForm === "function") {
      openVaultExtensionMountForm();
    } else {
      setActiveView("vault", { forceBuiltin: true });
      var extSec = $("vaultExtensionsSection");
      if (extSec) {
        extSec.open = true;
        try { extSec.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
    }
  });
  if ($("refreshWebAiStatusBtn")) $("refreshWebAiStatusBtn").addEventListener("click", function () { refreshWebAiStatus().then(function () { showToast("已刷新浏览器网页 AI 状态"); }); });
  if ($("connectCustomWebAiBtn")) $("connectCustomWebAiBtn").addEventListener("click", function () {
    var cid = $("webAiCustomIdInput") ? $("webAiCustomIdInput").value.trim() : "";
    var curl = $("webAiCustomUrlInput") ? $("webAiCustomUrlInput").value.trim() : "";
    var cport = $("webAiCdpPortInput") ? $("webAiCdpPortInput").value.trim() : "";
    if (!cid || !curl) { showToast("请填写自定义平台名称与 https:// 网址"); return; }
    connectWebAiProvider(cid, curl, cport);
  });
  if ($("openVitalsPeekBtn")) $("openVitalsPeekBtn").addEventListener("click", function () { openSidePeek("vitals"); refreshVitals(true); });
  if ($("toast")) $("toast").addEventListener("click", hideToast);
  if ($("sidebarKitsBtn")) $("sidebarKitsBtn").addEventListener("click", function () { openModal("kitsModal"); });
  if ($("vaultOpenKitsBtn")) $("vaultOpenKitsBtn").addEventListener("click", function () { openModal("kitsModal"); });
  if ($("settingsOpenKitsBtn")) $("settingsOpenKitsBtn").addEventListener("click", function () { closeModal("settingsModal"); openModal("kitsModal"); });
  if ($("settingsOpenMemSyncBtn")) $("settingsOpenMemSyncBtn").addEventListener("click", function () {
    closeModal("settingsModal");
    setActiveView("memory");
    var syncCard = $("memSyncCard");
    if (syncCard) {
      syncCard.open = true;
      try { syncCard.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    }
  });
  if ($("openStandaloneBtn")) $("openStandaloneBtn").addEventListener("click", function () { openWideStandaloneUrl(state.activeView); });
  var handleSmoothReload = function () {
    try { window.location.reload(); } catch (e) { triggerFullRefresh(); }
  };
  if ($("uiUpdateBannerTop")) $("uiUpdateBannerTop").addEventListener("click", handleSmoothReload);
  if ($("uiUpdateBannerFooter")) $("uiUpdateBannerFooter").addEventListener("click", handleSmoothReload);
  if ($("inputPromptConfirmBtn")) $("inputPromptConfirmBtn").addEventListener("click", submitInputPromptModal);
  if ($("inputPromptCopyBtn")) $("inputPromptCopyBtn").addEventListener("click", function () {
    var val = $("inputPromptField") ? $("inputPromptField").value : "";
    if (val) copyToClipboard(val, "已复制到剪贴板");
  });
  if ($("inputPromptField")) $("inputPromptField").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter" && !ev.isComposing) {
      ev.preventDefault();
      submitInputPromptModal();
    }
  });
  if ($("refreshUndoBtn")) $("refreshUndoBtn").addEventListener("click", function () { refreshUndoList(); showToast("已刷新本地版本留档"); });
  if ($("previewRevertBtn")) $("previewRevertBtn").addEventListener("click", function () { executeRevert("", ""); });
  if ($("previewPopoutBtn")) $("previewPopoutBtn").addEventListener("click", function () { window.open(getBuiltinPreviewUrl(), "_blank", "noopener"); });
  if ($("previewZoomBtn")) $("previewZoomBtn").addEventListener("click", function () {
    state.previewZoomed = !state.previewZoomed;
    if ($("previewStageWrap")) $("previewStageWrap").classList.toggle("is-zoomed", state.previewZoomed);
  });
  if ($("previewSwitcherBtn")) $("previewSwitcherBtn").addEventListener("click", function (ev) {
    ev.stopPropagation();
    state.previewMenuOpen = !state.previewMenuOpen;
    renderPreviewSwitcher();
  });
  if ($("workspaceSelect")) $("workspaceSelect").addEventListener("change", function (ev) { switchWorkspace(ev.target.value); });

  if ($("safetyStopBtn")) $("safetyStopBtn").addEventListener("click", function () {
    if (state.safetyBusy) return;
    state.safetyBusy = true;
    var halted = Boolean(state.safetyStatus && (state.safetyStatus.emergencyStopped || state.safetyStatus.halted));
    var endpoint = halted ? "/api/exoskeleton/safety/resume" : "/api/exoskeleton/safety/stop";
    fetchJson(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ actor: "human" }) }).then(function (res) {
      state.safetyBusy = false;
      if (res.ok && res.data && res.data.ok === true && res.data.halted === !halted) {
        state.safetyStatus = res.data;
        $("safetyStopLabel").textContent = halted ? "急停" : "恢复";
        $("safetyStopBtn").classList.toggle("is-halted", !halted);
        showToast(halted ? "已恢复自动执行" : "已暂停自动执行，可点恢复继续。");
      } else showToast(halted ? "未确认恢复，请核对运行状态。" : "未确认急停，请立即核对运行状态。");
      refreshSafetyStatus();
    });
  });

  // Memory toolbar controls
  if ($("memSearch")) {
    $("memSearch").addEventListener("input", function (ev) {
      if (!String(ev.target.value || "").trim()) {
        state.smartSearchHits = null;
        if ($("memAssistStatus")) {
          $("memAssistStatus").classList.add("hidden");
          $("memAssistStatus").textContent = "";
        }
      }
      renderMemoryStage();
    });
    $("memSearch").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") {
        ev.preventDefault();
        state.smartSearchHits = null;
        runMemorySearch(ev.target.value);
      }
    });
  }
  document.addEventListener("change", function (ev) {
    var sel = ev.target && ev.target.id === "previewVersionSelect" ? ev.target : null;
    if (sel) {
      state.activePreviewVersionId = String(sel.value || "").trim();
      refreshActivePreviewSurface(true);
      return;
    }
    if (ev.target && ev.target.id === "peekFileInput") {
      var pFiles = ev.target.files;
      if (pFiles && pFiles.length && typeof uploadPeekFiles === "function") {
        uploadPeekFiles(pFiles);
      }
      ev.target.value = "";
      return;
    }
    if (ev.target && ev.target.id === "peekSessionSelect" && typeof syncActivePeekDraftBinding === "function") {
      setTimeout(syncActivePeekDraftBinding, 0);
    }
  });
  document.addEventListener("compositionstart", function (ev) {
    state.isComposing = true;
    var el = ev && ev.target;
    if (!el || !el.id) return;
    if (el.id === "homeQuickInput" && draftBindings["home:quick"]) {
      draftBindings["home:quick"].isComposing = true;
    } else if ((el.id === "peekMsgInput" || el.id === "peekHandoffTitle") && state.peekMode === "session") {
      var pk = getPeekDraftScopeKey(state.peekHostId || "auto", state.selectedSessionId || "__new__", state.peekRelayMode || "direct");
      if (draftBindings[pk]) draftBindings[pk].isComposing = true;
    }
  });
  document.addEventListener("compositionend", function (ev) {
    state.isComposing = false;
    var el = ev && ev.target;
    if (el && el.id === "homeQuickInput") {
      if (draftBindings["home:quick"]) draftBindings["home:quick"].isComposing = false;
      if (!flushPendingRemoteDraftForScope("home:quick")) {
        recordLocalInputDraft("home:quick", el.value, getHomeQuickDraftMeta());
      }
    } else if (el && (el.id === "peekMsgInput" || el.id === "peekHandoffTitle") && state.peekMode === "session") {
      var pk = getPeekDraftScopeKey(state.peekHostId || "auto", state.selectedSessionId || "__new__", state.peekRelayMode || "direct");
      if (draftBindings[pk]) draftBindings[pk].isComposing = false;
      if (!flushPendingRemoteDraftForScope(pk)) {
        var pMsg = $("peekMsgInput");
        var pTitle = $("peekHandoffTitle");
        var pMode = state.peekRelayMode || "direct";
        var pMeta = pMode === "handoff" ? { mode: "handoff", title: pTitle ? pTitle.value : "" } : { mode: "direct" };
        recordLocalInputDraft(pk, pMsg ? pMsg.value : "", pMeta);
      }
    }
    if (typeof flushPendingAutoReload === "function") flushPendingAutoReload();
  });
  if ($("addPrefToggleBtn")) $("addPrefToggleBtn").addEventListener("click", function () {
    if ($("addPrefForm")) $("addPrefForm").classList.toggle("hidden");
    if ($("newPrefInput")) $("newPrefInput").focus();
  });
  if ($("cancelNewPrefBtn")) $("cancelNewPrefBtn").addEventListener("click", function () { if ($("addPrefForm")) $("addPrefForm").classList.add("hidden"); });
  if ($("saveNewPrefBtn")) $("saveNewPrefBtn").addEventListener("click", function () {
    if (state.savingPrefBusy) return;
    var val = $("newPrefInput") ? $("newPrefInput").value.trim() : "";
    if (!val) { showToast("请先输入偏好内容"); return; }
    state.savingPrefBusy = true;
    var btn = $("saveNewPrefBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/memory/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: val.length > 36 ? (val.slice(0, 35) + "…") : val, summary: val, rules: [val], category: "workflow" })
    }).then(function (res) {
      state.savingPrefBusy = false;
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.ok !== false) {
        if ($("newPrefInput")) $("newPrefInput").value = "";
        if ($("addPrefForm")) $("addPrefForm").classList.add("hidden");
        showToast("已保存跨软件长期偏好");
        refreshMemoryCards();
      } else showToast((res.data && res.data.error) || res.error || "保存偏好失败");
    });
  });
  if ($("blindReviewBtn")) $("blindReviewBtn").addEventListener("click", function () {
    if (state.blindReviewBusy) return;
    var nextOn = !(state.blindReview && state.blindReview.enabled);
    state.blindReviewBusy = true;
    var btn = $("blindReviewBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/memory/blind-review", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: nextOn })
    }).then(function (res) {
      state.blindReviewBusy = false;
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.ok !== false) {
        state.smartSearchHits = null;
        state.blindReview = Object.assign({}, state.blindReview, { enabled: nextOn }, res.data);
        refreshBlindReview();
        refreshMemoryCards();
        showToast(nextOn ? "已开启独立复查模式（只返回核心偏好，屏蔽项目历史经验）" : "已关闭独立复查模式");
      } else {
        showToast((res.data && res.data.error) || res.error || "切换独立复查模式失败");
      }
    });
  });
  if ($("smartSearchBtn")) $("smartSearchBtn").addEventListener("click", function () {
    if (state.memAssistBusy) return;
    var q = ($("memSearch") ? $("memSearch").value : "").trim() || "习惯";
    var st = $("memAssistStatus");
    var btn = $("smartSearchBtn");
    state.memAssistBusy = true;
    if (btn) btn.disabled = true;
    if (st) { st.classList.remove("hidden"); st.textContent = "正在检索近义词记忆…"; }
    fetchJson("/api/exoskeleton/memory/smart-search", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: q })
    }).then(function (res) {
      state.memAssistBusy = false;
      if (btn) btn.disabled = false;
      if (!res.ok || !res.data || res.data.ok === false) {
        var errMsg = (res.data && res.data.error) || res.error || "近义词记忆检索失败，请稍后重试。";
        if (st) { st.classList.remove("hidden"); st.textContent = "检索失败：" + errMsg; }
        showToast(errMsg);
        return;
      }
      var d = res.data;
      var hits = Array.isArray(d.hits)
        ? d.hits
        : (Array.isArray(d.results) ? d.results : (Array.isArray(d.matches) ? d.matches : (Array.isArray(d.items) ? d.items : [])));
      var cnt = typeof d.count === "number" ? d.count : hits.length;
      var usedModel = Boolean(d.usedModel === true || d.mode === "fast_model");
      var badgeLabel = (d.expandedBy === "local_synonyms" || !usedModel) ? "本地近义词扩展" : "快模型扩词";
      var expandedKeywords = Array.isArray(d.expandedKeywords) ? d.expandedKeywords : [];
      state.smartSearchHits = {
        query: q,
        hits: hits,
        count: cnt,
        expandedKeywords: expandedKeywords,
        mode: String(d.mode || ""),
        expandedBy: String(d.expandedBy || ""),
        usedModel: usedModel,
        badgeLabel: badgeLabel,
        summary: typeof d.summary === "string" ? d.summary : ""
      };
      if (st) {
        st.classList.remove("hidden");
        if (d.summary) {
          st.textContent = d.summary;
        } else {
          var kw = expandedKeywords.length > 0
            ? ("扩展词：" + expandedKeywords.slice(0, 6).join(" / ") + " · ")
            : "";
          var top = hits.slice(0, 3).map(function (h) {
            return String((h && (h.title || h.headingPath || h.text || h.summary || h.snippet || h.path)) || "").replace(/\s+/g, " ").slice(0, 40);
          }).filter(Boolean);
          st.textContent = cnt > 0
            ? ("[" + badgeLabel + "] " + kw + "命中 " + cnt + " 条：" + (top.length ? top.join("；") : "已在下方展示匹配记忆"))
            : ("[" + badgeLabel + "] " + kw + "未命中匹配记忆。");
        }
      }
      renderMemoryStage();
    });
  });
  if ($("compileMemoryBtn")) $("compileMemoryBtn").addEventListener("click", function () {
    if (state.memAssistBusy) return;
    var st = $("memAssistStatus");
    var btn = $("compileMemoryBtn");
    state.memAssistBusy = true;
    if (btn) btn.disabled = true;
    if (st) { st.classList.remove("hidden"); st.textContent = "正在只读整理近期记录…"; }
    fetchJson("/api/exoskeleton/memory/compile", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({})
    }).then(function (res) {
      state.memAssistBusy = false;
      if (btn) btn.disabled = false;
      if (!st) return;
      st.classList.remove("hidden");
      if (!res.ok || !res.data || res.data.ok === false) {
        var errMsg = (res.data && res.data.error) || res.error || "近期记录整理失败，请稍后重试。";
        st.textContent = "整理失败：" + errMsg;
        showToast(errMsg);
        return;
      }
      var d = res.data;
      if (d.summary) {
        st.textContent = d.summary;
      } else {
        var parts = [];
        if (typeof d.scannedEvents === "number") parts.push("扫描记录 " + d.scannedEvents + " 条");
        if (typeof d.extractedCount === "number") parts.push("新提炼 " + d.extractedCount + " 条");
        if (typeof d.totalFacts === "number") parts.push("累计整理事实 " + d.totalFacts + " 条");
        st.textContent = parts.length > 0 ? ("只读整理完成：" + parts.join("，") + "（未改写原文件）。") : "只读整理完成（未改写原文件）。";
      }
      refreshMemoryCards();
    });
  });
  function formatSyncErr(raw, fallback) {
    var s = String(raw || "").trim();
    if (!s) return fallback;
    if (/targetDir is required/i.test(s)) return "请先填写本地同步目录路径";
    if (/remoteUrl is required/i.test(s)) return "请先填写私有 Git 仓库地址";
    if (/sync mode must be/i.test(s)) return "请先选择同步方式（本地同步目录或私有仓库）";
    if (/not configured|unconfigured/i.test(s)) return "尚未配置同步目录或仓库，请先保存设置";
    return s;
  }
  if ($("memSyncMode")) $("memSyncMode").addEventListener("change", syncMemSyncDirPickerVisibility);
  if ($("memSyncSaveBtn")) $("memSyncSaveBtn").addEventListener("click", function () {
    if (state.memorySyncBusy) return;
    var mode = $("memSyncMode") && $("memSyncMode").value ? $("memSyncMode").value : "local-dir";
    var target = $("memSyncTarget") ? $("memSyncTarget").value.trim() : "";
    if (mode !== "local-dir" && mode !== "git") {
      showToast("请先选择同步方式（本地同步目录或私有仓库）");
      return;
    }
    if (!target) {
      showToast(mode === "git" ? "请先填写私有 Git 仓库地址" : "请先填写本地同步目录路径");
      return;
    }
    var body = { action: "configure", mode: mode, target: target };
    if (mode === "git") body.remoteUrl = target;
    else body.targetDir = target;
    state.memorySyncBusy = true;
    var btn = $("memSyncSaveBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      state.memorySyncBusy = false;
      if (btn) btn.disabled = false;
      if (!res.ok || !res.data || res.data.ok === false) {
        showToast(formatSyncErr((res.data && res.data.error) || res.error, "保存备份同步设置失败，请检查目录或仓库地址"));
        return;
      }
      if ($("memSyncBadge")) $("memSyncBadge").textContent = mode === "git" ? "Git 同步" : "目录同步";
      showToast(res.data.message || "已保存备份同步设置");
      refreshMemoryCards();
    });
  });
  if ($("memSyncRunBtn")) $("memSyncRunBtn").addEventListener("click", function () {
    if (state.memorySyncBusy) return;
    state.memorySyncBusy = true;
    var btn = $("memSyncRunBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "sync" })
    }).then(function (res) {
      state.memorySyncBusy = false;
      if (btn) btn.disabled = false;
      if (!res.ok || !res.data || res.data.ok === false) {
        showToast(formatSyncErr((res.data && res.data.error) || res.error, "同步失败，请先确认已配置备份目录或仓库"));
        return;
      }
      var d = res.data;
      var msg = d.message || (typeof d.copiedFiles === "number" ? ("同步完成，已写入 " + d.copiedFiles + " 份记忆文件") : "已完成本地记忆同步");
      showToast(msg);
      refreshMemoryCards();
    });
  });
  if ($("memSyncRestoreBtn")) $("memSyncRestoreBtn").addEventListener("click", function () {
    if (state.memorySyncBusy) return;
    var mode = $("memSyncMode") && $("memSyncMode").value ? $("memSyncMode").value : "local-dir";
    var target = $("memSyncTarget") ? $("memSyncTarget").value.trim() : "";
    var configured = Boolean(state.memorySync && state.memorySync.configured);
    if (!target && !configured) {
      showToast(mode === "git" ? "请先填写私有仓库地址后再恢复" : "请先选择或填写备份目录路径后再恢复");
      return;
    }
    var confirmMsg = mode === "git"
      ? "将从所选私有代码仓库拉取记忆并覆盖本机当前记忆文件，确认继续吗？"
      : "将从该目录恢复记忆并覆盖本机当前记忆文件，确认继续吗？";
    if (typeof window.confirm === "function" && !window.confirm(confirmMsg)) return;
    var body = { action: "restore" };
    if (target) {
      body.mode = mode;
      body.target = target;
      if (mode === "git") body.remoteUrl = target;
      else body.targetDir = target;
    }
    state.memorySyncBusy = true;
    var btn = $("memSyncRestoreBtn");
    if (btn) { btn.disabled = true; btn.textContent = "恢复中…"; }
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      state.memorySyncBusy = false;
      if (btn) { btn.disabled = false; btn.textContent = "一键从该目录恢复记忆"; }
      if (!res.ok || !res.data || res.data.ok === false) {
        showToast(formatSyncErr(res.data && res.data.error, "恢复记忆失败，请确认该目录包含已备份的记忆文件"));
        return;
      }
      var d = res.data;
      var count = typeof d.restoredCount === "number"
        ? d.restoredCount
        : (typeof d.restoredFiles === "number"
          ? d.restoredFiles
          : (typeof d.totalFiles === "number" ? d.totalFiles : (typeof d.copied === "number" ? d.copied : null)));
      var updated = typeof d.copied === "number" ? d.copied : null;
      var msg = "";
      if (d.message) {
        msg = sanitizePlainCopy(d.message);
      } else if (count !== null) {
        msg = updated !== null && updated !== count
          ? ("已从备份恢复 " + count + " 条记忆文件（其中新写入 " + updated + " 份）")
          : ("已从备份恢复 " + count + " 条记忆文件");
      } else {
        msg = "已从该目录恢复本地记忆";
      }
      if ($("memSyncMeta")) $("memSyncMeta").textContent = msg + " · 已自动刷新下方记忆列表。";
      showToast(msg);
      refreshMemoryCards();
    });
  });

  // Extension one-click mount form
  var syncExtReplaceSelectState = function () {
    var slotEl = $("extSlotSelect");
    var repEl = $("extReplacesViewSelect");
    if (!slotEl || !repEl) return;
    var allowReplace = slotEl.value === "view";
    repEl.disabled = !allowReplace;
    if (!allowReplace) repEl.value = "";
  };
  if ($("extSlotSelect")) {
    $("extSlotSelect").addEventListener("change", syncExtReplaceSelectState);
    syncExtReplaceSelectState();
  }
  if ($("extRegisterBtn")) $("extRegisterBtn").addEventListener("click", function () {
    if (state.extRegisterBusy) return;
    var id = $("extIdInput") ? $("extIdInput").value.trim() : "";
    var name = $("extNameInput") ? $("extNameInput").value.trim() : "";
    var slot = $("extSlotSelect") ? $("extSlotSelect").value : "view";
    var hostKind = $("extHostKindSelect") ? $("extHostKindSelect").value : "local_web";
    var rawUrl = $("extUrlInput") ? $("extUrlInput").value.trim() : "";
    var replacesView = ($("extReplacesViewSelect") && slot === "view") ? $("extReplacesViewSelect").value.trim() : "";
    var scopeVal = $("extScopeSelect") ? $("extScopeSelect").value : "all";
    var extraEndpoint = $("extEndpointInput") ? $("extEndpointInput").value.trim() : "";
    var healthUrl = $("extHealthUrlInput") ? $("extHealthUrlInput").value.trim() : "";

    if (!id) {
      showToast("请填写扩展标识（字母、数字、点、短横线或下划线）");
      if ($("extIdInput")) $("extIdInput").focus();
      return;
    }
    if ((slot === "view" || slot === "panel_widget") && !rawUrl) {
      showToast("请填写本机地址或单文件页面路径");
      if ($("extUrlInput")) $("extUrlInput").focus();
      return;
    }
    if ((slot === "organ" || slot === "tool") && !rawUrl && !extraEndpoint) {
      showToast("请填写本机工具接口地址");
      if ($("extUrlInput")) $("extUrlInput").focus();
      return;
    }

    var slotTypes = slot === "panel_widget" ? ["side_widget"] : ((slot === "organ" || slot === "tool") ? ["ai_tool"] : ["stage_tab"]);
    if (extraEndpoint && slotTypes.indexOf("ai_tool") < 0) slotTypes.push("ai_tool");
    var body = { id: id, name: name || id, slot: slot, slotTypes: slotTypes, hostKind: hostKind, persist: true };
    if (hostKind === "micro_html") {
      body.htmlPath = rawUrl;
    } else if (hostKind === "mcp_app") {
      body.mcpApp = { pluginId: id, serverName: id, resourceUri: rawUrl };
    } else if (slot === "view" || slot === "panel_widget") {
      body.url = rawUrl;
    } else {
      body.endpoint = rawUrl;
    }
    if (extraEndpoint && !body.endpoint) body.endpoint = extraEndpoint;
    if (healthUrl) body.healthUrl = healthUrl;
    if (scopeVal === "current") {
      var curWsDir = getTargetWorkspaceDir();
      if (curWsDir) body.boundWorkspaces = [curWsDir];
    } else {
      body.boundWorkspaces = [];
    }
    if (replacesView) {
      body.replaces = replacesView;
      body.replacesDefaultView = replacesView;
    }
    state.extRegisterBusy = true;
    var btn = $("extRegisterBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/extensions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    }).then(function (res) {
      state.extRegisterBusy = false;
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.ok !== false) {
        if ($("extIdInput")) $("extIdInput").value = "";
        if ($("extNameInput")) $("extNameInput").value = "";
        if ($("extUrlInput")) $("extUrlInput").value = "";
        if ($("extEndpointInput")) $("extEndpointInput").value = "";
        if ($("extHealthUrlInput")) $("extHealthUrlInput").value = "";
        if ($("extReplacesViewSelect")) $("extReplacesViewSelect").value = "";
        if ($("extScopeSelect")) $("extScopeSelect").value = "all";
        showToast(sanitizePlainCopy(res.data.message || "扩展已挂载"));
        refreshCrossHarnessExtras();
      } else showToast(sanitizePlainCopy((res.data && res.data.error) || res.error || "挂载扩展失败"));
    });
  });

  // Pairing & FRP Relay actions
  if ($("copyPairUriBtn")) $("copyPairUriBtn").addEventListener("click", function () {
    if (state.pairUri) { copyToClipboard(state.pairUri, "已复制一码全包配对链接"); return; }
    refreshPairUri().then(function () { if (state.pairUri) copyToClipboard(state.pairUri, "已复制一码全包配对链接"); });
  });
  if ($("copyPairCodeBtn")) $("copyPairCodeBtn").addEventListener("click", function () {
    var c = state.mobilePass && state.mobilePass.precomputedPairCode;
    if (c) copyToClipboard(c, "已复制 6 位连接码");
  });
  if ($("refreshPairCodeBtn")) $("refreshPairCodeBtn").addEventListener("click", function () { refreshMobilePass(true); showToast("已生成新的 6 位连接码"); });
  var pairCtrlWrap = $("pairMobileControls");
  if (pairCtrlWrap) pairCtrlWrap.addEventListener("click", function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest("[data-mobile-action]") : null;
    if (!btn || btn.disabled) return;
    var action = btn.getAttribute("data-mobile-action") || "";
    var outEl = $("pairMobileResult");
    var showOut = function (txt) {
      if (!outEl) return;
      outEl.style.display = "block";
      outEl.textContent = txt;
    };
    if (action === "usb-ignite") {
      showOut("正在通过电脑 USB 免 Wi-Fi 点亮手机后台副屏…");
      fetchJson("/api/exoskeleton/mobile/usb-ignite", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enableTcpip5555: true })
      }).then(function (res) {
        var d = res.data || {};
        if (res.ok && d.ok) {
          var msg = d.message || ("已点亮后台副屏（设备 " + (d.serial || "") + "，PID " + (d.hubPid || "") + "）");
          showOut(msg);
          showToast("手机后台副屏已激活");
          refreshMobileHosts();
        } else {
          showOut(d.error || "电脑暂未检测到已授权的 USB 手机，请插好数据线并开启 USB 调试。");
          showToast(d.error || "USB 激活未成功");
        }
      });
      return;
    }
    var devId = currentMobileConnection().deviceId;
    if (!devId) { showToast("当前没有在线的手机设备"); return; }
    if (action === "status") {
      showOut("正在经加密通道读取手机实时状态…");
      fetchJson("/api/exoskeleton/mobile/relay/dispatch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ deviceId: devId, commandType: "status", waitForResult: true, timeoutMs: 12000 })
      }).then(function (res) {
        var d = res.data || {};
        var r = d.result || {};
        if (res.ok && d.ok) {
          var bat = typeof r.batteryPercent === "number" ? (r.batteryPercent + "%" + (r.charging ? "（充电中）" : "")) : "未知";
          var bg = r.bgDisplayReady ? "后台副屏运行中" : "后台副屏未激活";
          var rawRoute = String(r.networkRoute || r.activeChannel || "").trim();
          var routeMap = { REMOTE_FRP_E2EE: "远程加密连接", remote_e2ee: "远程加密连接", e2ee_stream: "远程实时连接", CELLULAR: "移动网络远程连接", WIFI: "Wi-Fi 无线网络", LAN: "局域网直连", LAN_DIRECT: "局域网直连", USB: "数据线直连", USB_LOCAL: "数据线直连" };
          var routeLabel = routeMap[rawRoute] || routeMap[rawRoute.toUpperCase()] || (rawRoute || "加密直连");
          showOut("设备：" + (r.deviceName || devId) + " · 电量：" + bat + "\n网络通道：" + routeLabel + " · " + bg);
          showToast("已读取手机实时状态");
        } else {
          showOut("读取失败：" + (d.error || d.status || "超时"));
          showToast("读取手机状态失败");
        }
      });
    } else if (action === "notify") {
      showOut("正在向手机推送加密待办提醒…");
      var pushId = "desk-ping-" + Date.now().toString(36);
      fetchJson("/api/exoskeleton/mobile/relay/dispatch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          deviceId: devId,
          commandType: "decision_push",
          payload: {
            questions: [{
              questionId: pushId,
              topic: "桌面外骨骼连通提醒",
              question: "电脑端已通过加密通道触达你的手机，可在手机通知栏直接查看。",
              options: ["收到"]
            }]
          },
          waitForResult: true,
          timeoutMs: 12000
        })
      }).then(function (res) {
        var d = res.data || {};
        var r = d.result || {};
        if (res.ok && d.ok) {
          var posted = r.notificationPosted ? "已弹系统通知" : "已写入收件箱";
          var stLabel = d.status === "completed" ? "已完成" : (d.status || "已完成");
          showOut("提醒已送达手机（" + posted + " · 状态：" + stLabel + "）。");
          showToast("已推送提醒到手机");
        } else {
          showOut("发送提醒失败：" + (d.error || d.status || "超时"));
          showToast("发送提醒失败");
        }
      });
    }
  });
  if ($("toggleCfTunnelBtn")) $("toggleCfTunnelBtn").addEventListener("click", function () {
    if (state.tunnelBusy) return;
    var running = Boolean(state.remoteStatus && state.remoteStatus.cloudflare && state.remoteStatus.cloudflare.running);
    state.tunnelBusy = true;
    renderPairingModalState();
    fetchJson("/api/exoskeleton/remote/tunnel", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: running ? "stop_cloudflare" : "start_cloudflare" })
    }).then(function (res) {
      state.tunnelBusy = false;
      if (res.data && res.data.remote) state.remoteStatus = res.data.remote;
      showToast(sanitizePlainCopy((res.data && (res.data.error || (running ? "已停止临时免费通道" : "已开启临时免费通道"))) || "操作完成"));
      renderPairingModalState();
      refreshPairUri();
    });
  });
  if ($("refreshRemoteStatusBtn")) $("refreshRemoteStatusBtn").addEventListener("click", function () { Promise.all([refreshRemoteStatus(), refreshFrpConfig(), refreshMobileHosts()]).then(function () { showToast("已刷新本机状态"); }); });
  if ($("remoteWebUrlInput")) {
    $("remoteWebUrlInput").addEventListener("input", function () { syncRemoteWebUrlGate(true); });
    $("remoteWebUrlInput").addEventListener("blur", function () { syncRemoteWebUrlGate(true); });
  }
  if ($("saveRemoteWebUrlBtn")) $("saveRemoteWebUrlBtn").addEventListener("click", function () {
    var check = validateRemoteWebUrlInput($("remoteWebUrlInput") ? $("remoteWebUrlInput").value : "");
    if (!check.valid) { syncRemoteWebUrlGate(true); return; }
    state.savingRemoteUrl = true;
    syncRemoteWebUrlGate(false);
    fetchJson(API + "/mobile/remote-web-url", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ remoteWebUrl: check.normalized })
    }).then(function (res) {
      state.savingRemoteUrl = false;
      syncRemoteWebUrlGate(false);
      showToast((res.ok && res.data && res.data.ok !== false) ? "已保存自定义 HTTPS 地址" : "保存地址失败");
      refreshPairUri();
    });
  });

  // FRP controls (gracefully compatible whether backend mounted or not)
  if ($("frpSaveBtn")) $("frpSaveBtn").addEventListener("click", function () {
    if (state.frpSaveBusy) return;
    var payload = {
      enabled: true,
      serverAddr: $("frpServerAddrInput") ? $("frpServerAddrInput").value.trim() : "",
      serverPort: Number($("frpServerPortInput") ? $("frpServerPortInput").value : 7000) || 7000,
      remotePort: Number($("frpRemotePortInput") ? $("frpRemotePortInput").value : 18957) || 18957,
      customDomain: $("frpCustomDomainInput") ? $("frpCustomDomainInput").value.trim() : "",
      useTls: true
    };
    state.frpSaveBusy = true;
    var btn = $("frpSaveBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/remote/frp/config", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    }).then(function (res) {
      state.frpSaveBusy = false;
      if (btn) btn.disabled = false;
      if (res.ok && res.data && res.data.ok !== false) {
        showToast("已保存自建公网中转配置");
        refreshFrpConfig();
        refreshPairUri();
      } else {
        showToast((res.data && res.data.error) || res.error || "公网中转接口待后台模块就绪");
      }
    });
  });
  if ($("frpToggleBtn")) $("frpToggleBtn").addEventListener("click", function () {
    if (state.frpBusy) return;
    var raw = state.frpConfig || {};
    var running = Boolean(raw.frpc && raw.frpc.running);
    state.frpBusy = true;
    renderFrpRelayState();
    fetchJson(running ? "/api/exoskeleton/remote/frp/stop" : "/api/exoskeleton/remote/frp/start", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}"
    }).then(function (res) {
      state.frpBusy = false;
      showToast((res.ok && res.data && res.data.ok !== false) ? (running ? "已停止内置中转程序" : "已启动内置中转程序") : ((res.data && res.data.error) || res.error || "远程中转服务暂未就绪"));
      refreshFrpConfig();
    });
  });
  if ($("frpProbeBtn")) $("frpProbeBtn").addEventListener("click", function () {
    if (state.frpProbeBusy) return;
    state.frpProbeBusy = true;
    var btn = $("frpProbeBtn");
    if (btn) btn.disabled = true;
    fetchJson("/api/exoskeleton/remote/frp/probe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(function (res) {
      state.frpProbeBusy = false;
      if (btn) btn.disabled = false;
      showToast((res.ok && res.data && res.data.ok) ? "本次公网入口探测可达" : ((res.data && res.data.error) || res.error || "公网中转暂不可达或未挂载"));
      refreshFrpConfig();
    });
  });
  if ($("frpCopyInstallBtn")) $("frpCopyInstallBtn").addEventListener("click", function () {
    fetchJson("/api/exoskeleton/remote/frp/server-script").then(function (res) {
      if (res.ok && res.data && (res.data.script || res.data.rawText)) {
        copyToClipboard(res.data.script || res.data.rawText, "已复制服务器一键安装脚本");
      } else {
        showToast("公网中转脚本接口待后台模块就绪");
      }
    });
  });
  if ($("frpAutoDeployBtn")) $("frpAutoDeployBtn").addEventListener("click", function () {
    if (state.frpAutoDeploying) return;
    var hostEl = $("frpAutoDeployHostInput");
    var userEl = $("frpAutoDeployUserInput");
    var keyEl = $("frpAutoDeployKeyInput");
    var passEl = $("frpAutoDeployPassInput");
    var statusEl = $("frpAutoDeployStatus");
    var btn = $("frpAutoDeployBtn");
    var host = hostEl ? hostEl.value.trim() : "";
    if (!host) {
      showToast("请先填写云服务器的公网 IP 或域名");
      if (hostEl) hostEl.focus();
      return;
    }
    var user = (userEl ? userEl.value.trim() : "") || "root";
    var keyPath = keyEl ? keyEl.value.trim() : "";
    var password = passEl ? passEl.value : "";
    var payload = {
      host: host,
      serverAddr: host,
      user: user,
      username: user
    };
    if (keyPath) {
      payload.keyPath = keyPath;
      payload.privateKeyPath = keyPath;
    }
    if (password) payload.password = password;
    var spVal = Number($("frpServerPortInput") ? $("frpServerPortInput").value : 0);
    var rpVal = Number($("frpRemotePortInput") ? $("frpRemotePortInput").value : 0);
    if (spVal > 0 && spVal <= 65535) payload.serverPort = spVal;
    if (rpVal > 0 && rpVal <= 65535) payload.remotePort = rpVal;

    state.frpAutoDeploying = true;
    if (btn) { btn.disabled = true; btn.textContent = "正在自动部署中…"; }
    if (statusEl) {
      statusEl.style.color = "var(--exo-ink-secondary)";
      statusEl.textContent = "正在连接云服务器自动配置加密中转，通常需要 15~60 秒，请稍候…";
    }
    fetchJson("/api/exoskeleton/remote/frp/auto-deploy", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      timeoutMs: 90000
    }).then(function (res) {
      state.frpAutoDeploying = false;
      if (passEl) passEl.value = "";
      if (btn) { btn.disabled = false; btn.textContent = "一键配置远程连接"; }
      if (res.ok && res.data && res.data.ok !== false) {
        var d = res.data;
        if ($("frpServerAddrInput")) $("frpServerAddrInput").value = d.serverAddr || d.host || host;
        var okMsg = sanitizePlainCopy(d.message || d.summary || "云服务器加密中转部署完成，已自动刷新连通状态与手机配对码。");
        if (statusEl) {
          statusEl.style.color = "var(--exo-ok)";
          statusEl.textContent = okMsg;
        }
        showToast(okMsg);
        Promise.all([
          refreshFrpConfig(),
          refreshRemoteStatus(),
          refreshMobileHosts(),
          refreshMobilePass(false),
          refreshPairUri()
        ]);
      } else {
        var errMsg = sanitizePlainCopy((res.data && res.data.error) || (res.status === 404 ? "一键部署接口暂未就绪，请更新核心服务后重试" : "自动部署未完成，请核对服务器 IP 与登录凭据"));
        if (statusEl) {
          statusEl.style.color = "var(--exo-alert)";
          statusEl.textContent = "部署未完成：" + errMsg;
        }
        showToast(errMsg);
      }
    });
  });

  // Settings, Kits & Classic Workbench
  if ($("advPortToggle")) $("advPortToggle").addEventListener("click", function () {
    state.advancedPorts = !state.advancedPorts;
    writePref(ADV_KEY, state.advancedPorts ? "1" : "0");
    applyAdvancedPrefs();
  });
  if ($("openClassicBtn")) $("openClassicBtn").addEventListener("click", openClassicWorkbench);
  if ($("backToCockpitBtn")) $("backToCockpitBtn").addEventListener("click", function () { if ($("classicShell")) $("classicShell").classList.remove("open"); });

  if ($("kitsSendAiBtn")) $("kitsSendAiBtn").addEventListener("click", function () {
    var kit = getActiveKit();
    if (!kit) return;
    closeModal("kitsModal");
    dispatchPromptToActiveHost("请结合使用指南「" + kit.title + "」协助我完成当前任务。");
  });
  if ($("kitsInstallWfBtn")) $("kitsInstallWfBtn").addEventListener("click", function () {
    var kit = getActiveKit();
    if (!kit || state.kitsInstallBusy) return;
    state.kitsInstallBusy = true;
    fetchJson("/api/exoskeleton/desktop/kits/install-workflow", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ kitId: kit.id, workspaceDir: getTargetWorkspaceDir() || undefined })
    }).then(function (res) {
      state.kitsInstallBusy = false;
      showToast((res.data && res.data.message) || "已导入循环微调流程");
    });
  });
  if ($("kitsSlopRunBtn")) $("kitsSlopRunBtn").addEventListener("click", function () {
    var text = $("kitsSlopInput") ? $("kitsSlopInput").value.trim() : "";
    if (!text || state.kitsSlopBusy) { showToast("请先粘贴需要体检的文字"); return; }
    state.kitsSlopBusy = true;
    renderKitsModal();
    fetchJson("/api/exoskeleton/desktop/kits/check-slop", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: text, genre: state.kitsSlopGenre })
    }).then(function (res) {
      state.kitsSlopBusy = false;
      if (res.ok && res.data) state.kitsSlopReport = res.data;
      renderKitsModal();
    });
  });

  // Command Palette input & keyboard navigation
  if ($("cmdkInput")) {
    $("cmdkInput").addEventListener("input", function (ev) { state.cmdkIndex = 0; renderCmdkList(ev.target.value); });
    $("cmdkInput").addEventListener("keydown", function (ev) {
      var listLen = Array.isArray(state.cmdkItems) ? state.cmdkItems.length : 0;
      if (ev.key === "ArrowDown") {
        ev.preventDefault();
        if (listLen > 0) {
          state.cmdkIndex = state.cmdkIndex + 1 >= listLen ? 0 : (state.cmdkIndex + 1);
          renderCmdkList(ev.target.value);
        }
      } else if (ev.key === "ArrowUp") {
        ev.preventDefault();
        if (listLen > 0) {
          state.cmdkIndex = state.cmdkIndex - 1 < 0 ? (listLen - 1) : (state.cmdkIndex - 1);
          renderCmdkList(ev.target.value);
        }
      } else if (ev.key === "Enter" && !ev.isComposing && listLen > 0 && state.cmdkItems[state.cmdkIndex]) {
        ev.preventDefault();
        if (typeof runCmdkItemAt === "function") {
          runCmdkItemAt(state.cmdkIndex);
        } else {
          var item = state.cmdkItems[state.cmdkIndex];
          closeModal("cmdkModal", { skipFocusRestore: true });
          item.run();
        }
      }
    });
  }

  // Native desktop window controls
  if ($("winHideBtn")) $("winHideBtn").addEventListener("click", function () { try { var a = getDesktopBridge(); if (a) (a.hideToEdge || a.closeToSide || a.closeToTray || a.hideWindow || function () {})(); } catch (e) {} });
  if ($("winMinBtn")) $("winMinBtn").addEventListener("click", function () { try { var a = getDesktopBridge(); a && a.minimizeWindow && a.minimizeWindow(); } catch (e) {} });
  if ($("winMaxBtn")) $("winMaxBtn").addEventListener("click", function () { try { var a = getDesktopBridge(); a && (a.toggleMaximize ? a.toggleMaximize() : (a.maximizeWindow && a.maximizeWindow())); } catch (e) {} });
  if ($("winCloseBtn")) $("winCloseBtn").addEventListener("click", function () { try { var a = getDesktopBridge(); if (a && (a.quitApp || a.closeWindow)) { (a.quitApp || a.closeWindow)(); } else { window.close(); } } catch (e) {} });
}

/* ===== Keyboard Shortcuts, Extension PostMessage Bridge & Host Theme Sync ===== */
function bindKeyboardAndBridgeEvents() {
  // Global Keyboard Shortcuts (Ctrl/Cmd+K, Ctrl+Shift+B / Alt+], Esc focus return, G-chord navigation)
  var gChordUntil = 0;
  document.addEventListener("keydown", function (ev) {
    if ((ev.metaKey || ev.ctrlKey) && !ev.altKey && String(ev.key || "").toLowerCase() === "k") {
      ev.preventDefault();
      var cm = $("catalogModal");
      var km = $("cmdkModal");
      if (km && km.classList.contains("open")) {
        closeModal("cmdkModal");
      } else if (cm && cm.classList.contains("open")) {
        closeModal("catalogModal");
      } else {
        openModal("catalogModal");
        setTimeout(function () { if ($("catalogSearchInput")) $("catalogSearchInput").focus(); }, 30);
      }
      return;
    }
    if (!ev.isComposing && (
      ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && !ev.altKey && String(ev.key || "").toLowerCase() === "b") ||
      (ev.altKey && !ev.ctrlKey && !ev.metaKey && (ev.key === "]" || ev.code === "BracketRight"))
    )) {
      ev.preventDefault();
      toggleRightInspectorPane();
      return;
    }
    if (ev.key === "Escape") {
      gChordUntil = 0;
      if ($("attachmentPreviewModal") && $("attachmentPreviewModal").classList.contains("open")) { closeModal("attachmentPreviewModal"); return; }
      if ($("photoModal") && $("photoModal").classList.contains("open")) { closeModal("photoModal"); return; }
      var openModals = document.querySelectorAll(".modal-backdrop.open");
      if (openModals.length > 0) {
        for (var i = openModals.length - 1; i >= 0; i -= 1) {
          var mid = openModals[i] && openModals[i].id;
          if (mid) closeModal(mid);
          else if (openModals[i] && openModals[i].classList) openModals[i].classList.remove("open");
        }
        if (typeof flushPendingAutoReload === "function") flushPendingAutoReload();
        return;
      }
      if (state.previewZoomed) {
        state.previewZoomed = false;
        if ($("previewStageWrap")) $("previewStageWrap").classList.remove("is-zoomed");
        return;
      }
      if (state.workbenchDrawerOpen) {
        state.workbenchDrawerOpen = false;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
        syncInspectorToggleUi();
        return;
      }
      if (state.sidebarOpen && isSidebarDrawerMode()) {
        setSidebarOpen(false);
        return;
      }
      if (state.peekMode) {
        closeSidePeek();
        return;
      }
    }

    // Lightweight non-editable G-chord navigation (G H / G T / G W / G R / G S / G M / G P / G V)
    if (!ev.ctrlKey && !ev.metaKey && !ev.altKey && !ev.shiftKey && !ev.isComposing && !isEditableKeyboardTarget(ev.target)) {
      if (document.querySelector && document.querySelector(".modal-backdrop.open")) {
        gChordUntil = 0;
        return;
      }
      var kLow = String(ev.key || "").toLowerCase();
      var nowMs = Date.now();
      if (gChordUntil > nowMs) {
        gChordUntil = 0;
        var chordMap = {
          h: "home",
          t: "blueprint",
          w: "collab",
          r: "rooms",
          s: "swarm",
          m: "memory",
          p: "preview",
          v: "vault"
        };
        if (chordMap[kLow]) {
          ev.preventDefault();
          if (kLow === "t" && typeof openBlueprintSubView === "function") openBlueprintSubView("tickets");
          else switchView(chordMap[kLow]);
        }
        return;
      }
      if (kLow === "g") {
        gChordUntil = nowMs + 850;
      }
    }
  });

  // Full-window drag-and-drop attachment guard & routing (prevents file navigation wipeout, never blocks iframes)
  var globalDragDepth = 0;
  function showGlobalDropOverlay() {
    var mask = $("globalDropOverlay");
    if (!mask) return;
    var hint = $("globalDropTargetHint");
    var target = typeof resolveGlobalDropTarget === "function" ? resolveGlobalDropTarget() : "home";
    if (hint) {
      hint.textContent = target === "peek"
        ? "松手将添加到右侧直连会话抽屉"
        : "松手将添加到首页快捷框";
    }
    mask.classList.remove("hidden");
    mask.setAttribute("aria-hidden", "false");
  }
  function hideGlobalDropOverlay() {
    globalDragDepth = 0;
    var mask = $("globalDropOverlay");
    if (!mask) return;
    mask.classList.add("hidden");
    mask.setAttribute("aria-hidden", "true");
  }
  window.addEventListener("dragenter", function (ev) {
    if (typeof hasDraggedFilesInEvent !== "function" || !hasDraggedFilesInEvent(ev)) return;
    ev.preventDefault();
    globalDragDepth += 1;
    showGlobalDropOverlay();
  });
  window.addEventListener("dragover", function (ev) {
    if (typeof hasDraggedFilesInEvent === "function" && hasDraggedFilesInEvent(ev)) {
      ev.preventDefault();
      if (ev.dataTransfer) {
        try { ev.dataTransfer.dropEffect = "copy"; } catch (e) {}
      }
      showGlobalDropOverlay();
      return;
    }
    var tgt = ev && ev.target;
    var tag = tgt && tgt.tagName ? String(tgt.tagName).toUpperCase() : "";
    if (tag !== "INPUT" && tag !== "TEXTAREA" && !(tgt && tgt.isContentEditable)) {
      ev.preventDefault();
    }
  });
  window.addEventListener("dragleave", function (ev) {
    if (globalDragDepth <= 0) return;
    globalDragDepth -= 1;
    if (globalDragDepth <= 0 || !ev.relatedTarget) {
      hideGlobalDropOverlay();
    }
  });
  window.addEventListener("drop", function (ev) {
    var hasFiles = typeof hasDraggedFilesInEvent === "function" && hasDraggedFilesInEvent(ev);
    if (!hasFiles && globalDragDepth <= 0) {
      var tgt = ev && ev.target;
      var tag = tgt && tgt.tagName ? String(tgt.tagName).toUpperCase() : "";
      if (tag !== "INPUT" && tag !== "TEXTAREA" && !(tgt && tgt.isContentEditable)) {
        ev.preventDefault();
      }
      return;
    }
    ev.preventDefault();
    hideGlobalDropOverlay();
    var files = ev && ev.dataTransfer && ev.dataTransfer.files ? ev.dataTransfer.files : null;
    if (files && files.length > 0 && typeof handleGlobalDroppedFiles === "function") {
      handleGlobalDroppedFiles(files);
    }
  });
  window.addEventListener("dragend", hideGlobalDropOverlay);
  window.addEventListener("blur", hideGlobalDropOverlay);

  // Global Ctrl+V screenshot / file paste for Home Quick Composer & Right Side Peek Drawer
  document.addEventListener("paste", function (ev) {
    if (typeof extractClipboardFiles !== "function") return;
    var files = extractClipboardFiles(ev);
    if (!files.length) return;
    var active = document.activeElement;
    var activeId = active && active.id ? active.id : "";
    var peekEl = $("sidePeek");
    var inPeek = Boolean(state.peekMode === "session" && peekEl && !peekEl.classList.contains("closed") &&
      (activeId === "peekMsgInput" || activeId === "peekHandoffTitle" || (peekEl.contains && active && peekEl.contains(active))));
    if (inPeek) {
      ev.preventDefault();
      if (typeof uploadPeekFiles === "function") uploadPeekFiles(files);
      return;
    }
    var inOpenModal = Boolean(document.querySelector && document.querySelector(".modal-backdrop.open"));
    if (inOpenModal) return;
    var inHomeInput = activeId === "homeQuickInput";
    var activeTag = active && active.tagName ? String(active.tagName).toUpperCase() : "";
    var inOtherEditable = !inHomeInput && (activeTag === "INPUT" || activeTag === "TEXTAREA" || Boolean(active && active.isContentEditable));
    if (inHomeInput || (state.activeView === "home" && !inOtherEditable)) {
      ev.preventDefault();
      if (typeof uploadHomeQuickFiles === "function") uploadHomeQuickFiles(files);
    }
  });

  // Extension stage, offline health probe, builtin escape & cross-port controls (capture phase intercepts legacy handlers safely)
  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    var reloadBtn = t.closest("[data-reload-ext-stage]");
    if (reloadBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var rId = reloadBtn.getAttribute("data-reload-ext-stage") || "";
      if (rId && typeof openExtensionStage === "function") {
        openExtensionStage(rId, { forceReload: true });
        showToast("正在刷新扩展视图…");
      }
      return;
    }

    var probeBtn = t.closest("[data-probe-ext-health]");
    if (probeBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var pId = probeBtn.getAttribute("data-probe-ext-health") || "";
      if (pId && typeof probeExtensionHealth === "function") {
        showToast("正在重新检测本地扩展服务…");
        probeExtensionHealth(pId, { force: true }).then(function (rec) {
          if (rec && rec.reachable === true) {
            showToast("本地扩展服务已连接");
            if (state.activeView === "ext_stage" && state.activeStageExtensionId === pId && typeof openExtensionStage === "function") {
              openExtensionStage(pId, { forceReload: true });
            }
          } else if (rec && rec.reachable === false) {
            showToast("仍未连上本地扩展服务，请确认软件已启动");
          }
        });
      }
      return;
    }

    var wideExtBtn = t.closest("[data-open-wide-ext]");
    if (wideExtBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var wId = wideExtBtn.getAttribute("data-open-wide-ext") || "";
      if (typeof openWideStandaloneExtension === "function") openWideStandaloneExtension(wId);
      else openWideStandaloneUrl("ext_stage");
      return;
    }

    var openExtOutBtn = t.closest("[data-open-ext-external]");
    if (openExtOutBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var extHref = openExtOutBtn.getAttribute("data-open-ext-external") || "";
      if (extHref) {
        if (typeof window.__EXO_HOST_OPEN_LINK__ === "function") {
          void window.__EXO_HOST_OPEN_LINK__(extHref);
        } else {
          window.open(extHref, "_blank", "noopener");
        }
      }
      return;
    }

    var tempBuiltinBtn = t.closest("[data-temp-builtin-view]");
    if (tempBuiltinBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var vName = tempBuiltinBtn.getAttribute("data-temp-builtin-view") || "home";
      var stageName = typeof mapSpaceViewTokenToStage === "function" ? mapSpaceViewTokenToStage(vName) : vName;
      setActiveView(stageName, { forceBuiltin: true });
      return;
    }

    if (t.closest("[data-open-vault-ext-builtin]") || t.closest("[data-open-vault-ext]")) {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof openVaultExtensionMountForm === "function") {
        openVaultExtensionMountForm();
      } else {
        setActiveView("vault", { forceBuiltin: true });
      }
      return;
    }

    if (t.closest("[data-open-vault-ext-mount]")) {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof openVaultExtensionMountForm === "function") openVaultExtensionMountForm();
      return;
    }

    if (t.closest("[data-copy-file-mgr-api]") || t.closest("[data-recall-copy-ext-api]")) {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof buildFileManagerIntegrationSpecText === "function" && typeof copyToClipboard === "function") {
        copyToClipboard(buildFileManagerIntegrationSpecText(), "已复制外部软件对接清单");
      }
      return;
    }

    var toggleEnBtn = t.closest("[data-toggle-ext-enabled]");
    if (toggleEnBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      var tid = toggleEnBtn.getAttribute("data-toggle-ext-enabled") || "";
      var nextOn = toggleEnBtn.getAttribute("data-next-enabled") === "1";
      if (tid && typeof toggleExtensionEnabled === "function") toggleExtensionEnabled(tid, nextOn);
      return;
    }
  }, true);

  // Embedded rooms reverse bridge & Same-Origin / Cross-Port Loopback Extension Bridge (channel === "exo.extension.bridge")
  function isAllowedExtensionMessageOrigin(evOrigin) {
    var orig = String(evOrigin || "").trim();
    if (!orig || orig === "null") return false;
    var myOrig = (window.location && window.location.origin && window.location.origin !== "null") ? window.location.origin : "";
    if (myOrig && orig === myOrig) return true;
    var loopbackOrig = typeof resolveLoopbackOriginFromUrl === "function" ? resolveLoopbackOriginFromUrl(orig) : "";
    if (!loopbackOrig || loopbackOrig !== orig) return false;
    var exts = Array.isArray(state.extensions) ? state.extensions : [];
    for (var i = 0; i < exts.length; i += 1) {
      var e = exts[i];
      if (!e || e.enabled === false) continue;
      var candidates = [e.url, e.mcpApp && e.mcpApp.entryUrl];
      for (var c = 0; c < candidates.length; c += 1) {
        if (!candidates[c]) continue;
        var extOrig = typeof resolveLoopbackOriginFromUrl === "function" ? resolveLoopbackOriginFromUrl(candidates[c]) : "";
        if (extOrig && extOrig === orig) return true;
      }
    }
    return false;
  }

  function isMountedExtensionFrameSource(evSource) {
    if (!evSource) return false;
    var frames = document.querySelectorAll('#extStageFrame, #workbenchWidgetsBox iframe, iframe[data-exo-ext-frame="1"], #previewFrame[data-ext-id]');
    for (var i = 0; i < frames.length; i += 1) {
      if (frames[i] && frames[i].contentWindow === evSource) return true;
    }
    return false;
  }

  window.addEventListener("message", function (ev) {
    var myOrigin = (window.location && window.location.origin && window.location.origin !== "null") ? window.location.origin : "";
    var msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "exo:switchWorkspace" && typeof msg.workspaceDir === "string" && msg.workspaceDir.trim()) {
      if (ev.origin && myOrigin && ev.origin !== myOrigin) return;
      switchWorkspace(msg.workspaceDir.trim());
      switchView("home");
      return;
    }
    if (msg.channel !== "exo.extension.bridge") return;
    if (!isAllowedExtensionMessageOrigin(ev.origin)) return;
    if (!isMountedExtensionFrameSource(ev.source)) return;
    var replyOrigin = (ev.origin && ev.origin !== "null") ? ev.origin : myOrigin;

    var replyToExt = function (payload) {
      if (!msg.requestId || !ev.source || typeof ev.source.postMessage !== "function" || !replyOrigin) return;
      try {
        ev.source.postMessage({
          channel: "exo.extension.bridge",
          protocol: "exo-extension-bridge/v1",
          type: "exo:bridge.reply",
          requestId: msg.requestId,
          payload: payload
        }, replyOrigin);
      } catch (e) {}
    };

    var curWs = getTargetWorkspaceDir();
    if (msg.type === "exo:extension.ready") {
      if (ev.source && typeof ev.source.postMessage === "function" && replyOrigin) {
        try {
          ev.source.postMessage({ channel: "exo.extension.bridge", protocol: "exo-extension-bridge/v1", type: "exo:theme.sync", theme: state.theme }, replyOrigin);
          ev.source.postMessage({ channel: "exo.extension.bridge", protocol: "exo-extension-bridge/v1", type: "exo:workspace.sync", workspaceDir: curWs }, replyOrigin);
        } catch (e) {}
      }
      return;
    }
    if (msg.type === "exo:context.request") {
      replyToExt({ ok: true, theme: state.theme, workspaceDir: curWs, spaceId: getActiveSpaceKey(), origin: myOrigin, exoOrigin: state.daemonOrigin || myOrigin });
      return;
    }
    if (msg.type === "exo:ui.notify") {
      if (msg.payload && msg.payload.message) showToast(String(msg.payload.message));
      return;
    }
    if (msg.type === "exo:chat.send") {
      var p = msg.payload || {};
      var cardTitle = p.card && p.card.title ? String(p.card.title).trim() : "";
      var cardSummary = p.card && p.card.summary ? String(p.card.summary).trim() : "";
      var chatText = String(p.text || "").trim() || [cardTitle, cardSummary].filter(Boolean).join("：");
      var targetRoomWs = String(p.workspaceDir || curWs || "@all").trim();
      if (!chatText) { replyToExt({ ok: false, error: "消息内容为空" }); return; }
      var extReqId = (typeof p.requestId === "string" && p.requestId.trim())
        ? p.requestId.trim()
        : ("ext-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8));
      fetchJson("/api/exoskeleton/project-room", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "send",
          workspaceDir: targetRoomWs,
          requestId: extReqId,
          text: "[" + String(msg.extensionId || "扩展") + "] " + chatText
        })
      }).then(function (r) {
        if (r.ok && r.data && r.data.ok !== false) {
          showToast("扩展消息已同步到群聊");
          replyToExt({ ok: true, requestId: extReqId, messageId: r.data.message && r.data.message.id });
        } else {
          replyToExt({ ok: false, error: (r.data && r.data.error) || r.error || "发送群聊消息未成功" });
        }
      });
      return;
    }
    if (msg.type === "exo:host.action") {
      var act = msg.payload && msg.payload.action ? String(msg.payload.action) : "";
      var actPayload = (msg.payload && msg.payload.payload) || {};
      if (act === "switch_space" && actPayload.spaceId) {
        selectSpace(String(actPayload.spaceId));
        replyToExt({ ok: true });
      } else if (act === "switch_workspace" && actPayload.workspaceDir) {
        switchWorkspace(String(actPayload.workspaceDir));
        replyToExt({ ok: true });
      } else if (act === "switch_view" && actPayload.view) {
        setActiveView(mapSpaceViewTokenToStage(String(actPayload.view)));
        replyToExt({ ok: true });
      } else if (act === "snapshot") {
        takeLocalSnapshotNow();
        replyToExt({ ok: true });
      } else {
        replyToExt({ ok: false, error: "不支持的宿主动作：" + act });
      }
      return;
    }
    if (msg.type === "exo:mobile.push_file") {
      openModal("pairModal");
      showToast("已打开手机连接与文件推送信道");
      replyToExt({ ok: true });
    }
  });

  // Host theme & OS theme sync
  window.addEventListener("exo-host-theme", function (ev) {
    var d = ev && ev.detail;
    var next = typeof d === "string" ? d : (d && d.theme);
    if (next === "dark" || next === "light") applyTheme(next, false);
  });
  window.addEventListener("resize", function () {
    var sb = $("sidebar");
    var isDrawer = isSidebarDrawerMode();
    if (isDrawer) {
      if (state.sidebarOpen && (!sb || !sb.classList.contains("mobile-open"))) {
        setSidebarOpen(false);
      }
    } else {
      if (sb && sb.classList.contains("mobile-open")) {
        sb.classList.remove("mobile-open");
        sb.classList.toggle("collapsed", !state.sidebarOpen);
      }
      if (state.workbenchDrawerOpen) {
        state.workbenchDrawerOpen = false;
      }
    }
    syncLayoutCssVars();
    positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
    if ($("drawerScrim")) {
      var needSidebarScrim = state.sidebarOpen && isDrawer;
      $("drawerScrim").classList.toggle("open", needSidebarScrim || (Boolean(state.peekMode) && isNarrowDrawerViewport()));
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Date.now() - state.lastVisibleRefreshMs >= 15000) {
      state.lastVisibleRefreshMs = Date.now();
      if (typeof triggerVisibleRefresh === "function") triggerVisibleRefresh();
      else triggerFullRefresh();
    } else if (!document.hidden && typeof reconcileActiveDraftBindings === "function") {
      flushAllDirtyDrafts();
      reconcileActiveDraftBindings();
    }
  });
  window.addEventListener("focus", function () {
    var now = Date.now();
    if (now - (state.lastFocusDraftSyncMs || 0) < 1500) return;
    state.lastFocusDraftSyncMs = now;
    if (typeof flushAllDirtyDrafts === "function") flushAllDirtyDrafts();
    if (typeof reconcileActiveDraftBindings === "function") reconcileActiveDraftBindings();
  });
  window.addEventListener("online", function () {
    if (typeof flushAllDirtyDrafts === "function") flushAllDirtyDrafts();
    if (typeof reconcileActiveDraftBindings === "function") reconcileActiveDraftBindings();
    if (state.sseDisconnected && typeof connectSse === "function") connectSse();
  });
  var persistDraftsBeforeLeave = function () {
    if (typeof flushAllDirtyDrafts === "function") flushAllDirtyDrafts({ localOnly: true });
  };
  window.addEventListener("pagehide", persistDraftsBeforeLeave);
  window.addEventListener("beforeunload", persistDraftsBeforeLeave);
  try {
    var mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && typeof mq.addEventListener === "function") {
      mq.addEventListener("change", function (ev) {
        var saved = readPref(THEME_KEY);
        if (saved !== "dark" && saved !== "light") applyTheme(ev.matches ? "dark" : "light", false);
      });
    }
  } catch (e) {}

  // Deep-link ?extId=<id> support when opening an extension in standalone desktop window
  try {
    var extParam = new URLSearchParams(window.location.search || "").get("extId");
    if (extParam && extParam.trim()) {
      var targetDeepExtId = extParam.trim();
      setTimeout(function () {
        if (typeof openExtensionStage === "function") openExtensionStage(targetDeepExtId);
      }, 350);
    }
  } catch (e) {}
}
