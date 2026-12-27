/* Exoskeleton Cockpit Client: Direct Controls, Keyboard Shortcuts, Extension Bridge & Host Sync Events */
/* ===== Direct UI Control Event Bindings ===== */
function bindDirectControlEvents() {
  if ($("sidebarToggleBtn")) $("sidebarToggleBtn").addEventListener("click", function () { setSidebarOpen(!state.sidebarOpen); });
  if ($("brandHomeBtn")) $("brandHomeBtn").addEventListener("click", function () { setActiveView("home"); });
  if ($("drawerScrim")) $("drawerScrim").addEventListener("click", function () { setSidebarOpen(false); closeSidePeek(); });
  if ($("closePeekBtn")) $("closePeekBtn").addEventListener("click", closeSidePeek);
  if ($("themeToggleBtn")) $("themeToggleBtn").addEventListener("click", toggleTheme);
  if ($("modalThemeRow")) $("modalThemeRow").addEventListener("click", toggleTheme);
  if ($("cmdkBtn")) $("cmdkBtn").addEventListener("click", function () { openModal("cmdkModal"); });
  if ($("settingsBtn")) $("settingsBtn").addEventListener("click", function () { openModal("settingsModal"); });
  if ($("openPairQuickBtn")) $("openPairQuickBtn").addEventListener("click", function () { openModal("pairModal"); });
  if ($("openWebAiQuickBtn")) $("openWebAiQuickBtn").addEventListener("click", function () { openModal("webAiModal"); });
  if ($("openCatalogBtn")) $("openCatalogBtn").addEventListener("click", function () { openModal("catalogModal"); });
  if ($("openCreateSpaceBtn")) $("openCreateSpaceBtn").addEventListener("click", function () { openModal("createSpaceModal"); });
  if ($("workbenchAddBtn")) $("workbenchAddBtn").addEventListener("click", function () { openModal("catalogModal"); });
  if ($("workbenchCollapseBtn")) $("workbenchCollapseBtn").addEventListener("click", function () {
    if (isNarrowDrawerViewport()) {
      state.workbenchDrawerOpen = false;
      syncLayoutCssVars();
      renderSideWorkbench();
      renderSpaceTabsBar();
    } else {
      state.workbenchCollapsed = true;
      syncLayoutCssVars();
      renderSideWorkbench();
      renderSpaceTabsBar();
      persistCurrentSpaceLayout(true);
    }
  });
  if ($("workbenchScrim")) $("workbenchScrim").addEventListener("click", function () {
    state.workbenchDrawerOpen = false;
    syncLayoutCssVars();
    positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
  });
  if ($("submitCreateSpaceBtn")) $("submitCreateSpaceBtn").addEventListener("click", createNewSpace);
  if ($("createSpaceNameInput")) $("createSpaceNameInput").addEventListener("keydown", function (ev) {
    if (ev.key === "Enter") { ev.preventDefault(); createNewSpace(); }
  });
  if ($("catalogSearchInput")) $("catalogSearchInput").addEventListener("input", renderCatalogModal);
  if ($("catalogOpenWebAiBtn")) $("catalogOpenWebAiBtn").addEventListener("click", function () { closeModal("catalogModal"); openModal("webAiModal"); });
  if ($("catalogOpenVaultExtBtn")) $("catalogOpenVaultExtBtn").addEventListener("click", function () { closeModal("catalogModal"); setActiveView("vault"); });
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
  document.addEventListener("focusin", syncUiUpdateBanner);
  document.addEventListener("focusout", function () { setTimeout(syncUiUpdateBanner, 0); });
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
      if (!String(ev.target.value || "").trim() && $("memAssistStatus")) {
        $("memAssistStatus").classList.add("hidden");
        $("memAssistStatus").textContent = "";
      }
      renderMemoryStage();
    });
    $("memSearch").addEventListener("keydown", function (ev) {
      if (ev.key === "Enter") { ev.preventDefault(); runMemorySearch(ev.target.value); }
    });
  }
  document.addEventListener("change", function (ev) {
    var sel = ev.target && ev.target.id === "previewVersionSelect" ? ev.target : null;
    if (sel) {
      state.activePreviewVersionId = String(sel.value || "").trim();
      refreshActivePreviewSurface(true);
    }
  });
  if ($("addPrefToggleBtn")) $("addPrefToggleBtn").addEventListener("click", function () {
    if ($("addPrefForm")) $("addPrefForm").classList.toggle("hidden");
    if ($("newPrefInput")) $("newPrefInput").focus();
  });
  if ($("cancelNewPrefBtn")) $("cancelNewPrefBtn").addEventListener("click", function () { if ($("addPrefForm")) $("addPrefForm").classList.add("hidden"); });
  if ($("saveNewPrefBtn")) $("saveNewPrefBtn").addEventListener("click", function () {
    var val = $("newPrefInput") ? $("newPrefInput").value.trim() : "";
    if (!val) { showToast("请先输入偏好内容"); return; }
    fetchJson("/api/exoskeleton/memory/preferences", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: val.length > 36 ? (val.slice(0, 35) + "…") : val, summary: val, rules: [val], category: "workflow" })
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        if ($("newPrefInput")) $("newPrefInput").value = "";
        if ($("addPrefForm")) $("addPrefForm").classList.add("hidden");
        showToast("已保存跨软件长期偏好");
        refreshMemoryCards();
      } else showToast((res.data && res.data.error) || "保存偏好失败");
    });
  });
  if ($("blindReviewBtn")) $("blindReviewBtn").addEventListener("click", function () {
    var nextOn = !(state.blindReview && state.blindReview.enabled);
    fetchJson("/api/exoskeleton/memory/blind-review", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: nextOn })
    }).then(function () { refreshBlindReview(); showToast(nextOn ? "已开启屏蔽旧思路" : "已关闭屏蔽旧思路"); });
  });
  if ($("smartSearchBtn")) $("smartSearchBtn").addEventListener("click", function () {
    var q = ($("memSearch") ? $("memSearch").value : "").trim() || "习惯";
    var st = $("memAssistStatus");
    if (st) { st.classList.remove("hidden"); st.textContent = "正在检索近义词记忆…"; }
    fetchJson("/api/exoskeleton/memory/smart-search", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query: q })
    }).then(function (res) {
      if (!st) return;
      st.classList.remove("hidden");
      if (!res.ok || !res.data || res.data.ok === false) {
        var errMsg = (res.data && res.data.error) || "近义词记忆检索失败，请稍后重试。";
        st.textContent = "检索失败：" + errMsg;
        showToast(errMsg);
        return;
      }
      var d = res.data;
      if (d.summary) {
        st.textContent = d.summary;
        return;
      }
      var hits = Array.isArray(d.results) ? d.results : (Array.isArray(d.matches) ? d.matches : (Array.isArray(d.items) ? d.items : []));
      var cnt = typeof d.count === "number" ? d.count : hits.length;
      var kw = Array.isArray(d.expandedKeywords) && d.expandedKeywords.length > 0
        ? ("扩展词：" + d.expandedKeywords.slice(0, 6).join(" / ") + " · ")
        : "";
      var top = hits.slice(0, 3).map(function (h) {
        return String((h && (h.title || h.text || h.summary || h.snippet)) || "").replace(/\s+/g, " ").slice(0, 40);
      }).filter(Boolean);
      st.textContent = cnt > 0
        ? (kw + "命中 " + cnt + " 条：" + (top.length ? top.join("；") : "可在下方记忆卡片查看"))
        : (kw + "未命中匹配记忆。");
    });
  });
  if ($("compileMemoryBtn")) $("compileMemoryBtn").addEventListener("click", function () {
    var st = $("memAssistStatus");
    if (st) { st.classList.remove("hidden"); st.textContent = "正在只读整理近期记录…"; }
    fetchJson("/api/exoskeleton/memory/compile", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({})
    }).then(function (res) {
      if (!st) return;
      st.classList.remove("hidden");
      if (!res.ok || !res.data || res.data.ok === false) {
        var errMsg = (res.data && res.data.error) || "近期记录整理失败，请稍后重试。";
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
  if ($("memSyncSaveBtn")) $("memSyncSaveBtn").addEventListener("click", function () {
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
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    }).then(function (res) {
      if (!res.ok || !res.data || res.data.ok === false) {
        showToast(formatSyncErr(res.data && res.data.error, "保存备份同步设置失败，请检查目录或仓库地址"));
        return;
      }
      if ($("memSyncBadge")) $("memSyncBadge").textContent = mode === "git" ? "Git 同步" : "目录同步";
      showToast(res.data.message || "已保存备份同步设置");
      refreshMemoryCards();
    });
  });
  if ($("memSyncRunBtn")) $("memSyncRunBtn").addEventListener("click", function () {
    fetchJson("/api/exoskeleton/memory/sync", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "sync" })
    }).then(function (res) {
      if (!res.ok || !res.data || res.data.ok === false) {
        showToast(formatSyncErr(res.data && res.data.error, "同步失败，请先确认已配置备份目录或仓库"));
        return;
      }
      var d = res.data;
      var msg = d.message || (typeof d.copiedFiles === "number" ? ("同步完成，已写入 " + d.copiedFiles + " 份记忆文件") : "已完成本地记忆同步");
      showToast(msg);
      refreshMemoryCards();
    });
  });

  // Extension one-click mount form
  if ($("extRegisterBtn")) $("extRegisterBtn").addEventListener("click", function () {
    var id = $("extIdInput") ? $("extIdInput").value.trim() : "";
    var name = $("extNameInput") ? $("extNameInput").value.trim() : "";
    var slot = $("extSlotSelect") ? $("extSlotSelect").value : "view";
    var hostKind = $("extHostKindSelect") ? $("extHostKindSelect").value : "local_web";
    var rawUrl = $("extUrlInput") ? $("extUrlInput").value.trim() : "";
    var rep = $("extReplacesPreview") && $("extReplacesPreview").checked && slot === "view";
    if (!id || !rawUrl) { showToast("请填写扩展标识与本机地址或单文件 HTML 路径"); return; }
    var slotTypes = slot === "panel_widget" ? ["side_widget"] : ((slot === "organ" || slot === "tool") ? ["ai_tool"] : ["stage_tab"]);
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
    if (rep) { body.replaces = "preview"; body.replacesDefaultView = "preview"; }
    fetchJson("/api/exoskeleton/extensions", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body)
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        if ($("extIdInput")) $("extIdInput").value = "";
        if ($("extNameInput")) $("extNameInput").value = "";
        if ($("extUrlInput")) $("extUrlInput").value = "";
        showToast(res.data.message || "扩展已挂载");
        refreshCrossHarnessExtras();
      } else showToast((res.data && res.data.error) || "挂载扩展失败");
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
    var payload = {
      enabled: true,
      serverAddr: $("frpServerAddrInput") ? $("frpServerAddrInput").value.trim() : "",
      serverPort: Number($("frpServerPortInput") ? $("frpServerPortInput").value : 7000) || 7000,
      remotePort: Number($("frpRemotePortInput") ? $("frpRemotePortInput").value : 18957) || 18957,
      customDomain: $("frpCustomDomainInput") ? $("frpCustomDomainInput").value.trim() : "",
      useTls: true
    };
    fetchJson("/api/exoskeleton/remote/frp/config", {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload)
    }).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        showToast("已保存自建公网中转配置");
        refreshFrpConfig();
        refreshPairUri();
      } else {
        showToast((res.data && res.data.error) || "公网中转接口待后台模块就绪");
      }
    });
  });
  if ($("frpToggleBtn")) $("frpToggleBtn").addEventListener("click", function () {
    var raw = state.frpConfig || {};
    var running = Boolean(raw.frpc && raw.frpc.running);
    state.frpBusy = true;
    renderFrpRelayState();
    fetchJson(running ? "/api/exoskeleton/remote/frp/stop" : "/api/exoskeleton/remote/frp/start", {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}"
    }).then(function (res) {
      state.frpBusy = false;
      showToast((res.ok && res.data && res.data.ok !== false) ? (running ? "已停止内置中转程序" : "已启动内置中转程序") : ((res.data && res.data.error) || "远程中转服务暂未就绪"));
      refreshFrpConfig();
    });
  });
  if ($("frpProbeBtn")) $("frpProbeBtn").addEventListener("click", function () {
    fetchJson("/api/exoskeleton/remote/frp/probe", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" }).then(function (res) {
      showToast((res.ok && res.data && res.data.ok) ? "本次公网入口探测可达" : ((res.data && res.data.error) || "公网中转暂不可达或未挂载"));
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
    dispatchPromptToActiveHost("请结合内置教具「" + kit.title + "」协助我完成当前任务。");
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
      if (ev.key === "ArrowDown") { ev.preventDefault(); state.cmdkIndex = Math.min(state.cmdkItems.length - 1, state.cmdkIndex + 1); renderCmdkList(ev.target.value); }
      else if (ev.key === "ArrowUp") { ev.preventDefault(); state.cmdkIndex = Math.max(0, state.cmdkIndex - 1); renderCmdkList(ev.target.value); }
      else if (ev.key === "Enter" && state.cmdkItems[state.cmdkIndex]) {
        ev.preventDefault();
        var item = state.cmdkItems[state.cmdkIndex];
        closeModal("cmdkModal");
        item.run();
      }
    });
  }

  // Native desktop window controls
  if ($("winHideBtn")) $("winHideBtn").addEventListener("click", function () { try { var a = window.__EXO_DESKTOP__; if (a) (a.hideToEdge || a.closeToSide || a.closeToTray || a.hideWindow || function () {})(); } catch (e) {} });
  if ($("winMinBtn")) $("winMinBtn").addEventListener("click", function () { try { window.__EXO_DESKTOP__ && window.__EXO_DESKTOP__.minimizeWindow && window.__EXO_DESKTOP__.minimizeWindow(); } catch (e) {} });
  if ($("winMaxBtn")) $("winMaxBtn").addEventListener("click", function () { try { window.__EXO_DESKTOP__ && (window.__EXO_DESKTOP__.toggleMaximize ? window.__EXO_DESKTOP__.toggleMaximize() : (window.__EXO_DESKTOP__.maximizeWindow && window.__EXO_DESKTOP__.maximizeWindow())); } catch (e) {} });
  if ($("winCloseBtn")) $("winCloseBtn").addEventListener("click", function () { try { var a = window.__EXO_DESKTOP__; if (a && (a.quitApp || a.closeWindow)) { (a.quitApp || a.closeWindow)(); } else { window.close(); } } catch (e) {} });
}

/* ===== Keyboard Shortcuts, Extension PostMessage Bridge & Host Theme Sync ===== */
function bindKeyboardAndBridgeEvents() {
  // Global Keyboard Shortcuts (Cmd/Ctrl+K, Esc)
  document.addEventListener("keydown", function (ev) {
    if ((ev.metaKey || ev.ctrlKey) && String(ev.key || "").toLowerCase() === "k") {
      ev.preventDefault();
      var m = $("cmdkModal");
      if (m && m.classList.contains("open")) closeModal("cmdkModal");
      else openModal("cmdkModal");
      return;
    }
    if (ev.key === "Escape") {
      if ($("photoModal") && $("photoModal").classList.contains("open")) { closeModal("photoModal"); return; }
      var openModals = document.querySelectorAll(".modal-backdrop.open");
      if (openModals.length > 0) {
        for (var i = 0; i < openModals.length; i += 1) openModals[i].classList.remove("open");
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
        return;
      }
      if (state.peekMode) closeSidePeek();
    }
  });

  // Embedded rooms reverse bridge & Same-Origin Extension Bridge (channel === "exo.extension.bridge")
  window.addEventListener("message", function (ev) {
    var myOrigin = (window.location && window.location.origin && window.location.origin !== "null") ? window.location.origin : "";
    if (ev.origin && myOrigin && ev.origin !== myOrigin) return;
    var msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "exo:switchWorkspace" && typeof msg.workspaceDir === "string" && msg.workspaceDir.trim()) {
      switchWorkspace(msg.workspaceDir.trim());
      switchView("home");
      return;
    }
    if (msg.channel !== "exo.extension.bridge") return;

    var replyToExt = function (payload) {
      if (!msg.requestId || !ev.source || typeof ev.source.postMessage !== "function" || !myOrigin) return;
      try {
        ev.source.postMessage({
          channel: "exo.extension.bridge",
          protocol: "exo-extension-bridge/v1",
          type: "exo:bridge.reply",
          requestId: msg.requestId,
          payload: payload
        }, myOrigin);
      } catch (e) {}
    };

    var curWs = getTargetWorkspaceDir();
    if (msg.type === "exo:extension.ready") {
      if (ev.source && typeof ev.source.postMessage === "function" && myOrigin) {
        try {
          ev.source.postMessage({ channel: "exo.extension.bridge", type: "exo:theme.sync", theme: state.theme }, myOrigin);
          ev.source.postMessage({ channel: "exo.extension.bridge", type: "exo:workspace.sync", workspaceDir: curWs }, myOrigin);
        } catch (e) {}
      }
      return;
    }
    if (msg.type === "exo:context.request") {
      replyToExt({ ok: true, theme: state.theme, workspaceDir: curWs, spaceId: getActiveSpaceKey(), origin: myOrigin });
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
      fetchJson("/api/exoskeleton/project-room", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "send",
          workspaceDir: targetRoomWs,
          text: "[" + String(msg.extensionId || "扩展") + "] " + chatText
        })
      }).then(function (r) {
        if (r.ok && r.data && r.data.ok !== false) {
          showToast("扩展消息已同步到群聊");
          replyToExt({ ok: true, messageId: r.data.message && r.data.message.id });
        } else {
          replyToExt({ ok: false, error: (r.data && r.data.error) || "发送群聊消息未成功" });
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
    if (isNarrowDrawerViewport()) {
      var sb = $("sidebar");
      if (state.sidebarOpen && (isSentinelViewport() || !sb || !sb.classList.contains("mobile-open"))) {
        setSidebarOpen(false);
      }
    } else if (state.workbenchDrawerOpen) {
      state.workbenchDrawerOpen = false;
    }
    syncLayoutCssVars();
    positionHostStatusPopover();
    renderSideWorkbench();
    renderSpaceTabsBar();
    if ($("drawerScrim")) {
      var needSidebarScrim = state.sidebarOpen && isNarrowDrawerViewport() && !isSentinelViewport();
      $("drawerScrim").classList.toggle("open", needSidebarScrim || (Boolean(state.peekMode) && isNarrowDrawerViewport()));
    }
  });
  document.addEventListener("visibilitychange", function () {
    if (!document.hidden && Date.now() - state.lastVisibleRefreshMs > 2500) {
      state.lastVisibleRefreshMs = Date.now();
      triggerFullRefresh();
    }
  });
  try {
    var mq = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)");
    if (mq && typeof mq.addEventListener === "function") {
      mq.addEventListener("change", function (ev) {
        var saved = readPref(THEME_KEY);
        if (saved !== "dark" && saved !== "light") applyTheme(ev.matches ? "dark" : "light", false);
      });
    }
  } catch (e) {}
}
