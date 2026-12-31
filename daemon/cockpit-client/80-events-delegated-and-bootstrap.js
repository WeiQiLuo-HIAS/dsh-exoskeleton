/* Exoskeleton Cockpit Client: Global Delegated Clicks, SSE Live Sync & Application Bootstrap */
/* ===== Global Delegated Click Handler ===== */
function bindDelegatedClickEvents() {
  // Global delegated clicks (keeps listeners lean & dynamic-safe)
  document.addEventListener("click", function (ev) {
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;

    // Close preview view switcher menu & aggregated host popover on outside click
    if (state.previewMenuOpen && !t.closest(".view-switcher-anchor")) {
      state.previewMenuOpen = false;
      renderPreviewSwitcher();
    }
    var hostBtnClick = t.closest("#hostStatusDropdownBtn");
    if (hostBtnClick) {
      ev.stopPropagation();
      state.hostPopoverOpen = !state.hostPopoverOpen;
      renderTopbarHostCapsules();
      return;
    }
    if (state.hostPopoverOpen && (!t.closest("#hostStatusPopover") || t.closest("[data-close-host-pop]"))) {
      state.hostPopoverOpen = false;
      renderTopbarHostCapsules();
    }
    if (t.closest("[data-open-kits]")) {
      openModal("kitsModal");
      return;
    }
    if (t.closest("#refreshLocalAssetsBtn")) {
      Promise.all([refreshLocalAssets(true), scanLocalAiDiscovery(false)]).then(function () { showToast("已重新检测本机软件与扩展"); });
      return;
    }

    // Native desktop directory / file pickers (Electron IPC, zero inline handlers)
    var pickDirBtn = t.closest("[data-pick-dir-for]");
    if (pickDirBtn) {
      var targetDirId = pickDirBtn.getAttribute("data-pick-dir-for") || "";
      var targetDirInput = targetDirId ? $(targetDirId) : null;
      var bridgeDir = getDesktopBridge();
      if (!bridgeDir || typeof bridgeDir.pickDirectory !== "function") {
        showToast("当前在浏览器访问，请直接粘贴文件夹路径");
        return;
      }
      var dirOpts = { title: pickDirBtn.getAttribute("data-pick-title") || "选择文件夹" };
      if (targetDirInput && targetDirInput.value && targetDirInput.value.trim()) {
        dirOpts.defaultPath = targetDirInput.value.trim();
      }
      Promise.resolve(bridgeDir.pickDirectory(dirOpts)).then(function (res) {
        if (!res || res.canceled || !res.path) return;
        if (targetDirInput) {
          targetDirInput.value = res.path;
          targetDirInput.dispatchEvent(new Event("input", { bubbles: true }));
          targetDirInput.dispatchEvent(new Event("change", { bubbles: true }));
          if (targetDirId === "localAppsCustomDirInput") state.localAppsCustomDirDraft = res.path;
        }
        showToast("已选择文件夹：" + (res.fileName || res.path));
      }, function () {
        showToast("未能打开系统文件夹选择器");
      });
      return;
    }

    var pickFileBtn = t.closest("[data-pick-file-for]");
    if (pickFileBtn) {
      var targetFileId = pickFileBtn.getAttribute("data-pick-file-for") || "";
      var targetFileInput = targetFileId ? $(targetFileId) : null;
      var bridgeFile = getDesktopBridge();
      if (!bridgeFile || typeof bridgeFile.pickFile !== "function") {
        showToast("当前在浏览器访问，请直接粘贴文件路径");
        return;
      }
      var fileOpts = { title: pickFileBtn.getAttribute("data-pick-title") || "选择文件" };
      if (targetFileInput && targetFileInput.value && targetFileInput.value.trim()) {
        fileOpts.defaultPath = targetFileInput.value.trim();
      }
      Promise.resolve(bridgeFile.pickFile(fileOpts)).then(function (res) {
        if (!res || res.canceled || !res.path) return;
        if (targetFileInput) {
          targetFileInput.value = res.path;
          targetFileInput.dispatchEvent(new Event("input", { bubbles: true }));
          targetFileInput.dispatchEvent(new Event("change", { bubbles: true }));
        }
        showToast("已选择文件：" + (res.fileName || res.path));
      }, function () {
        showToast("未能打开系统文件选择器");
      });
      return;
    }

    if (t.closest("[data-pick-slop-file]")) {
      var bridgeSlop = getDesktopBridge();
      if (!bridgeSlop || typeof bridgeSlop.pickFile !== "function") {
        showToast("当前在浏览器访问，请直接粘贴段落到下方输入框");
        return;
      }
      Promise.resolve(bridgeSlop.pickFile({
        title: "选择需要离线测稿的文本文档",
        filters: [
          { name: "文本文稿（TXT / Markdown / LaTeX）", extensions: ["txt", "md", "markdown", "tex", "csv", "log"] },
          { name: "全部文件", extensions: ["*"] }
        ],
        readText: true
      })).then(function (res) {
        if (!res || res.canceled || !res.path) return;
        var hintEl = $("kitsSlopHint");
        if (res.textRead && typeof res.content === "string") {
          var ta = $("kitsSlopInput");
          if (ta) {
            ta.value = res.content;
            ta.dispatchEvent(new Event("input", { bubbles: true }));
          }
          var charCnt = res.content.replace(/\s+/g, "").length;
          var label = res.fileName || res.path;
          if (hintEl) hintEl.textContent = "已载入文稿：" + label + "（约 " + charCnt + " 字），点右侧按钮立即离线体检";
          showToast("已载入文稿：" + label);
        } else {
          var warnMsg = res.textError || "已选中文件，当前离线秒测仅支持纯文本自动载入，请复制段落粘贴到上方输入框";
          if (hintEl) hintEl.textContent = warnMsg;
          showToast(warnMsg);
        }
      }, function () {
        showToast("未能打开系统文件选择器");
      });
      return;
    }

    // Local Apps view: persistent multi-AI scan & one-click connect
    if (t.closest("[data-local-ai-scan]")) {
      scanLocalAiDiscovery(true);
      return;
    }
    var localConnBtn = t.closest("[data-local-ai-connect]");
    if (localConnBtn) {
      connectLocalAiFromApps(localConnBtn.getAttribute("data-local-ai-connect"), "");
      return;
    }
    if (t.closest("[data-local-ai-connect-custom]")) {
      var cHost = $("localAppsCustomDirHost") ? $("localAppsCustomDirHost").value : "";
      var cDir = $("localAppsCustomDirInput") ? $("localAppsCustomDirInput").value.trim() : "";
      if (!cHost) { showToast("请先选择对应的 AI 软件"); return; }
      if (!cDir) { showToast("请先选择或填写软件目录路径"); return; }
      connectLocalAiFromApps(cHost, cDir);
      return;
    }

    var closeM = t.closest("[data-close-modal]");
    if (closeM) { closeModal(closeM.getAttribute("data-close-modal")); if (typeof flushPendingAutoReload === "function") flushPendingAutoReload(); return; }
    if (t.classList && t.classList.contains("modal-backdrop")) { closeModal(t.id); if (typeof flushPendingAutoReload === "function") flushPendingAutoReload(); return; }

    var previewAttBtn = t.closest("[data-preview-att-key]");
    if (previewAttBtn) {
      var attKey = previewAttBtn.getAttribute("data-preview-att-key") || "";
      var attObj = typeof getRegisteredPreviewAttachment === "function" ? getRegisteredPreviewAttachment(attKey) : null;
      if (attObj && typeof openAttachmentPreviewModal === "function") {
        openAttachmentPreviewModal(attObj);
      }
      return;
    }

    var rmHomeAtt = t.closest("[data-remove-home-att]");
    if (rmHomeAtt) {
      var hIdx = Number(rmHomeAtt.getAttribute("data-remove-home-att"));
      if (isFinite(hIdx) && Array.isArray(state.homeQuickAttachments)) {
        state.homeQuickAttachments = state.homeQuickAttachments.filter(function (_, idx) { return idx !== hIdx; });
        if (typeof renderHomeQuickAttachmentsBar === "function") renderHomeQuickAttachmentsBar();
        var hqInp = $("homeQuickInput");
        if (typeof recordLocalInputDraft === "function") {
          recordLocalInputDraft("home:quick", hqInp ? hqInp.value : "", getHomeQuickDraftMeta());
        }
      }
      return;
    }

    var rmPeekAtt = t.closest("[data-remove-peek-att]");
    if (rmPeekAtt) {
      var pIdx = Number(rmPeekAtt.getAttribute("data-remove-peek-att"));
      if (isFinite(pIdx) && typeof getPeekAttachments === "function" && typeof setPeekAttachments === "function") {
        var curPeekAtts = getPeekAttachments(state.peekHostId || "auto", state.selectedSessionId || "__new__");
        setPeekAttachments(
          state.peekHostId || "auto",
          state.selectedSessionId || "__new__",
          curPeekAtts.filter(function (_, idx) { return idx !== pIdx; })
        );
        if (typeof renderPeekAttachmentsBar === "function") renderPeekAttachmentsBar();
      }
      return;
    }

    if (t.closest("#peekAttachBtn")) {
      var pFileInp = $("peekFileInput");
      if (pFileInp && typeof pFileInp.click === "function") pFileInp.click();
      return;
    }

    var openM = t.closest("[data-open-modal]");
    if (openM) {
      var modalId = openM.getAttribute("data-open-modal");
      if (typeof captureOverlayFocusOrigin === "function" && (!document.querySelector || !document.querySelector(".modal-backdrop.open"))) {
        state.lastFocusBeforeOverlay = captureOverlayFocusOrigin(openM);
      }
      openModal(modalId);
      if (modalId === "settingsModal") syncAutoLaunchSetting();
      return;
    }

    var navV = t.closest(".nav-item[data-view]");
    if (navV) {
      var nextNavView = navV.getAttribute("data-view");
      setActiveView(nextNavView);
      if (nextNavView === "local_apps" && !state.localAiScanResult) scanLocalAiDiscovery(false);
      return;
    }

    var sentT = t.closest("[data-sentinel-tab]");
    if (sentT) { setActiveView(sentT.getAttribute("data-sentinel-tab")); return; }

    var sentJump = t.closest("[data-sentinel-jump]");
    if (sentJump) { setActiveView(sentJump.getAttribute("data-sentinel-jump")); return; }

    var backBtn = t.closest(".back-home-btn");
    if (backBtn) {
      var spBack = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
      if (state.lastMainContext && state.lastMainContext.view === "rooms") {
        switchView("rooms", { workspaceDir: state.lastMainContext.workspaceDir || (spBack && spBack.workspaceDir) || "@all" });
      } else if (state.lastMainContext && state.lastMainContext.view) {
        setActiveView(state.lastMainContext.view);
      } else if (spBack && (spBack.isAllSpace || spBack.isCustomGroup)) {
        switchView("rooms", { workspaceDir: spBack.isAllSpace ? "@all" : (spBack.workspaceDir || "@all") });
      } else {
        setActiveView(backBtn.getAttribute("data-jump-view") || "home");
      }
      return;
    }

    var primaryTab = t.closest("[data-space-primary-tab]");
    if (primaryTab) {
      var pView = primaryTab.getAttribute("data-space-primary-tab") || "home";
      var pWs = primaryTab.getAttribute("data-space-primary-ws") || "";
      switchView(pView, pView === "rooms" ? { workspaceDir: pWs || "@all" } : undefined);
      return;
    }

    if (t.closest("[data-open-vault-ext]")) {
      setActiveView("vault");
      if (!state.localAssets && typeof refreshLocalAssets === "function") refreshLocalAssets(false);
      var extDetails = $("vaultExtensionsSection");
      if (extDetails) {
        extDetails.open = true;
        try { extDetails.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
      return;
    }

    var bpSubTabBtn = t.closest("[data-bp-subtab]");
    if (bpSubTabBtn) {
      var nextSubTab = bpSubTabBtn.getAttribute("data-bp-subtab") || "tickets";
      state.bpSubTab = nextSubTab;
      state.bpSubtab = nextSubTab;
      if (typeof switchBlueprintSubTab === "function") {
        switchBlueprintSubTab(nextSubTab);
      } else if (typeof setBlueprintSubtab === "function") {
        setBlueprintSubtab(nextSubTab);
      }
      return;
    }

    var sidebarTreeTog = t.closest("[data-sidebar-tree-toggle]");
    if (sidebarTreeTog) {
      var treeKey = String(sidebarTreeTog.getAttribute("data-sidebar-tree-toggle") || "").trim();
      if (treeKey) {
        var treeMap = typeof readSidebarTreeCollapsedMap === "function"
          ? Object.assign({}, readSidebarTreeCollapsedMap())
          : Object.assign({}, (state.sidebarTreeCollapsed && typeof state.sidebarTreeCollapsed === "object") ? state.sidebarTreeCollapsed : readJsonPref("exo_sidebar_tree_collapsed_v1", {}));
        treeMap[treeKey] = !Boolean(treeMap[treeKey]);
        state.sidebarTreeCollapsed = treeMap;
        if (typeof writeSidebarTreeCollapsedMap === "function") writeSidebarTreeCollapsedMap(treeMap);
        else writeJsonPref("exo_sidebar_tree_collapsed_v1", treeMap);
        sidebarTreeTog.setAttribute("aria-expanded", treeMap[treeKey] ? "false" : "true");
        var treeGrp = sidebarTreeTog.closest("[data-sidebar-tree-group], .sidebar-tree-group");
        if (treeGrp) treeGrp.classList.toggle("is-collapsed", Boolean(treeMap[treeKey]));
        if (typeof renderSidebarSpaces === "function") renderSidebarSpaces();
      }
      return;
    }

    var hostGrpTog = t.closest("[data-host-group-toggle]");
    if (hostGrpTog) {
      var hKey = String(hostGrpTog.getAttribute("data-host-group-toggle") || "").trim();
      if (hKey) {
        var hostMap = typeof readSidebarSessionHostCollapsedMap === "function"
          ? Object.assign({}, readSidebarSessionHostCollapsedMap())
          : Object.assign({}, (state.sidebarSessionHostCollapsed && typeof state.sidebarSessionHostCollapsed === "object") ? state.sidebarSessionHostCollapsed : readJsonPref("exo_sidebar_session_hosts_v1", {}));
        hostMap[hKey] = !Boolean(hostMap[hKey]);
        state.sidebarSessionHostCollapsed = hostMap;
        if (typeof writeSidebarSessionHostCollapsedMap === "function") writeSidebarSessionHostCollapsedMap(hostMap);
        else writeJsonPref("exo_sidebar_session_hosts_v1", hostMap);
        hostGrpTog.setAttribute("aria-expanded", hostMap[hKey] ? "false" : "true");
        var hostGrpEl = hostGrpTog.closest("[data-host-group-id], .session-host-group");
        if (hostGrpEl) hostGrpEl.classList.toggle("is-collapsed", Boolean(hostMap[hKey]));
        if (typeof renderSidebarSessions === "function") renderSidebarSessions();
      }
      return;
    }

    var jumpTkFilter = t.closest("[data-jump-tickets-filter]");
    if (jumpTkFilter) {
      state.ticketFilter = jumpTkFilter.getAttribute("data-jump-tickets-filter") || "all";
      state.bpSubTab = "tickets";
      state.bpSubtab = "tickets";
      state.previewMenuOpen = false;
      setActiveView("blueprint");
      if (typeof switchBlueprintSubTab === "function") switchBlueprintSubTab("tickets");
      else if (typeof setBlueprintSubtab === "function") setBlueprintSubtab("tickets");
      renderTicketBoard();
      var tkAnchor = $("ticketBoardCard") || $("ticketBoardBox");
      if (tkAnchor && typeof tkAnchor.scrollIntoView === "function") {
        try { tkAnchor.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
      return;
    }

    if (t.closest("[data-jump-blueprint-top]")) {
      state.previewMenuOpen = false;
      state.bpSubTab = "outline";
      state.bpSubtab = "outline";
      setActiveView("blueprint");
      if (typeof switchBlueprintSubTab === "function") switchBlueprintSubTab("outline");
      else if (typeof setBlueprintSubtab === "function") setBlueprintSubtab("outline");
      var bpView = $("viewBlueprint");
      if (bpView && typeof bpView.scrollTop === "number") bpView.scrollTop = 0;
      if (bpView && typeof bpView.scrollIntoView === "function") {
        try { bpView.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
      return;
    }

    var tkFilterBtn = t.closest("[data-ticket-filter]");
    if (tkFilterBtn) {
      state.ticketFilter = tkFilterBtn.getAttribute("data-ticket-filter") || "all";
      renderTicketBoard();
      return;
    }

    var tkViewModeBtn = t.closest("[data-ticket-view-mode]");
    if (tkViewModeBtn) {
      var nextVm = tkViewModeBtn.getAttribute("data-ticket-view-mode") === "flat" ? "flat" : "flow";
      state.ticketViewMode = nextVm;
      writePref("exo_ticket_view_mode_v1", nextVm);
      renderTicketBoard();
      return;
    }

    var tkJumpOut = t.closest("[data-tk-jump-outline]");
    if (tkJumpOut) {
      var jumpNid = tkJumpOut.getAttribute("data-tk-jump-outline") || "";
      state.bpSubTab = "outline";
      state.bpSubtab = "outline";
      if (typeof applyBlueprintSubTabDom === "function") applyBlueprintSubTabDom("outline");
      if (jumpNid) {
        if (!state.bpExpandedIds || typeof state.bpExpandedIds !== "object") state.bpExpandedIds = {};
        state.bpExpandedIds[jumpNid] = true;
      }
      renderBlueprintStage();
      if (jumpNid) {
        setTimeout(function () {
          var ndEl = document.querySelector && document.querySelector('[data-bp-node-id="' + jumpNid + '"]');
          if (ndEl && typeof ndEl.scrollIntoView === "function") ndEl.scrollIntoView({ behavior: "smooth", block: "nearest" });
        }, 40);
      }
      return;
    }

    var revPassBtn = t.closest("[data-review-ticket-pass]");
    if (revPassBtn) {
      var rpTid = revPassBtn.getAttribute("data-review-ticket-pass");
      Promise.resolve(reviewTicketFromUi(rpTid, "pass")).then(function () {
        if (state.peekMode === "ticket" && String(state.peekTicketId || "") === String(rpTid || "")) {
          if (typeof fetchTicketDetail === "function") fetchTicketDetail(rpTid, getTargetWorkspaceDir(), true);
          if (typeof renderSidePeek === "function") renderSidePeek();
        }
      });
      return;
    }

    var revFailBtn = t.closest("[data-review-ticket-fail]");
    if (revFailBtn) {
      var rfTid = revFailBtn.getAttribute("data-review-ticket-fail");
      Promise.resolve(reviewTicketFromUi(rfTid, "fail")).then(function () {
        if (state.peekMode === "ticket" && String(state.peekTicketId || "") === String(rfTid || "")) {
          if (typeof fetchTicketDetail === "function") fetchTicketDetail(rfTid, getTargetWorkspaceDir(), true);
          if (typeof renderSidePeek === "function") renderSidePeek();
        }
      });
      return;
    }

    var peekTkPass = t.closest("[data-peek-ticket-pass]");
    if (peekTkPass) {
      var passTid = peekTkPass.getAttribute("data-peek-ticket-pass") || state.peekTicketId || "";
      var fbElPass = $("peekTicketFeedbackInput") || (document.querySelector ? document.querySelector("[data-peek-ticket-feedback]") : null);
      var fbPassTxt = fbElPass ? fbElPass.value.trim() : "";
      Promise.resolve(reviewTicketFromUi(passTid, "pass", fbPassTxt)).then(function () {
        if (state.peekMode === "ticket") {
          if (typeof renderSidePeek === "function") renderSidePeek();
          if (typeof renderTicketSidePeek === "function") renderTicketSidePeek(state.peekTicketPayload, state.peekTicketId);
          else if (typeof renderFallbackTicketPeek === "function") renderFallbackTicketPeek(state.peekTicketId);
        }
      });
      return;
    }

    var peekTkFail = t.closest("[data-peek-ticket-fail]");
    if (peekTkFail) {
      var failTid = peekTkFail.getAttribute("data-peek-ticket-fail") || state.peekTicketId || "";
      var fbElFail = $("peekTicketFeedbackInput") || (document.querySelector ? document.querySelector("[data-peek-ticket-feedback]") : null);
      var fbFailTxt = fbElFail ? fbElFail.value.trim() : "";
      Promise.resolve(reviewTicketFromUi(failTid, "fail", fbFailTxt)).then(function () {
        if (state.peekMode === "ticket") {
          if (typeof renderSidePeek === "function") renderSidePeek();
          if (typeof renderTicketSidePeek === "function") renderTicketSidePeek(state.peekTicketPayload, state.peekTicketId);
          else if (typeof renderFallbackTicketPeek === "function") renderFallbackTicketPeek(state.peekTicketId);
        }
      });
      return;
    }

    var peekTkRel = t.closest("[data-peek-ticket-release]");
    if (peekTkRel) {
      var relTid = peekTkRel.getAttribute("data-peek-ticket-release") || state.peekTicketId || "";
      releaseTicket(relTid);
      setTimeout(function () {
        if (state.peekMode === "ticket") {
          if (typeof renderTicketSidePeek === "function") renderTicketSidePeek(state.peekTicketPayload, state.peekTicketId);
          else if (typeof renderFallbackTicketPeek === "function") renderFallbackTicketPeek(state.peekTicketId);
        }
      }, 300);
      return;
    }

    var peekTkCopy = t.closest("[data-peek-copy-ticket]");
    if (peekTkCopy) {
      var copyTid = peekTkCopy.getAttribute("data-peek-copy-ticket") || state.peekTicketId || "";
      var tkEntry = typeof findTicketEntryById === "function" ? findTicketEntryById(copyTid) : null;
      var copyText = (tkEntry && typeof formatTicketCopySummary === "function")
        ? formatTicketCopySummary(tkEntry)
        : (copyTid || "");
      if (copyText) copyToClipboard(copyText, "已复制工单详情");
      else showToast("未找到可复制的工单内容");
      return;
    }

    var peekJumpNode = t.closest("[data-peek-jump-node]");
    if (peekJumpNode) {
      var targetNodeId = peekJumpNode.getAttribute("data-peek-jump-node") || "";
      closeSidePeek({ skipFocusRestore: true });
      if (typeof jumpToBlueprintNode === "function") {
        jumpToBlueprintNode(targetNodeId);
      } else {
        if (typeof openBlueprintSubView === "function") openBlueprintSubView("outline");
        else setActiveView("blueprint");
        if (targetNodeId) {
          state.bpExpandedIds[targetNodeId] = true;
          renderBlueprintStage();
          var jumpEl = document.querySelector('[data-bp-node-id="' + targetNodeId.replace(/"/g, '\\"') + '"]');
          if (jumpEl && typeof jumpEl.scrollIntoView === "function") {
            try { jumpEl.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
          }
        }
      }
      return;
    }

    var openTkPeek = t.closest("[data-open-ticket-peek]");
    if (openTkPeek && !t.closest("[data-ticket-release], [data-review-ticket-pass], [data-review-ticket-fail]")) {
      var peekTid = openTkPeek.getAttribute("data-open-ticket-peek") || openTkPeek.getAttribute("data-ticket-id") || "";
      if (peekTid) {
        state.lastFocusBeforePeek = openTkPeek;
        state.lastFocusBeforeOverlay = openTkPeek;
        if (typeof openTicketSidePeek === "function") {
          openTicketSidePeek(peekTid);
        } else {
          openSidePeek("ticket", { ticketId: peekTid, triggerEl: openTkPeek });
        }
        if (typeof renderTicketBoard === "function") renderTicketBoard();
      }
      return;
    }

    // Playbooks (Scenario Cards & Role Cards) delegated actions — unified with 30-view-memory-vault-apps.js & T-0088 API
    var pbUnifiedAct = t.closest("[data-playbook-action]");
    if (pbUnifiedAct) {
      var uAct = String(pbUnifiedAct.getAttribute("data-playbook-action") || "").trim().toLowerCase();
      if (uAct === "view" || uAct === "peek") {
        state.lastFocusBeforePeek = pbUnifiedAct;
        state.lastFocusBeforeOverlay = pbUnifiedAct;
      }
      if (typeof handlePlaybookAction === "function") {
        handlePlaybookAction(uAct, pbUnifiedAct);
      } else {
        var uPath = pbUnifiedAct.getAttribute("data-playbook-path") || "";
        var uVer = pbUnifiedAct.getAttribute("data-playbook-version") || "";
        if (uAct === "new") openPlaybookCreateForm("");
        else if (uAct === "view" || uAct === "peek") openPlaybookPeekSafely(uPath, pbUnifiedAct);
        else if (uAct === "edit") startEditPlaybookByPath(uPath, uVer);
        else if (uAct === "delete") deletePlaybookByPath(uPath, uVer, "");
        else if (uAct === "copy") copyPlaybookByPath(uPath, "");
        else if (uAct === "sample") applyPlaybookPreset(pbUnifiedAct.getAttribute("data-pb-sample") || "playbook", pbUnifiedAct);
      }
      return;
    }

    var pbFilterBtn = t.closest("[data-playbook-filter]");
    if (pbFilterBtn) {
      var rawFilter = String(pbFilterBtn.getAttribute("data-playbook-filter") || "all").trim().toLowerCase();
      var normPbFilter = rawFilter === "scenario" ? "playbook" : (rawFilter || "all");
      if (typeof ensurePlaybooksState === "function") {
        ensurePlaybooksState().filter = (normPbFilter === "playbook" || normPbFilter === "role") ? normPbFilter : "all";
      } else if (typeof ensurePlaybookFallbackState === "function") {
        ensurePlaybookFallbackState();
        state.playbookFilter = normPbFilter;
      }
      if (typeof renderMemoryStage === "function") renderMemoryStage();
      return;
    }

    var pbToggleFormBtn = t.closest("[data-playbook-toggle-form]");
    if (pbToggleFormBtn) {
      var toggleMode = String(pbToggleFormBtn.getAttribute("data-playbook-toggle-form") || "").trim().toLowerCase();
      if (typeof handlePlaybookAction === "function") {
        handlePlaybookAction(toggleMode === "close" || toggleMode === "cancel" ? "cancel" : "toggle_form", pbToggleFormBtn);
      } else if (typeof openPlaybookCreateForm === "function") {
        openPlaybookCreateForm("");
      }
      return;
    }

    var pbPresetBtn = t.closest("[data-playbook-preset]");
    if (pbPresetBtn) {
      if (typeof applyPlaybookPreset === "function") {
        applyPlaybookPreset(pbPresetBtn.getAttribute("data-playbook-preset") || "playbook", pbPresetBtn);
      }
      return;
    }

    var pbSubmitBtn = t.closest("[data-playbook-submit]");
    if (pbSubmitBtn) {
      ev.preventDefault();
      if (typeof submitPlaybookFormViaContract === "function") submitPlaybookFormViaContract(pbSubmitBtn);
      else if (typeof submitPlaybookForm === "function") submitPlaybookForm();
      return;
    }

    var pbEditBtn = t.closest("[data-playbook-edit]");
    if (pbEditBtn) {
      var editPbPath = pbEditBtn.getAttribute("data-playbook-edit") || pbEditBtn.getAttribute("data-playbook-path") || "";
      var editPbVer = pbEditBtn.getAttribute("data-playbook-version") || "";
      if (state.peekMode === "playbook") closeSidePeek({ skipFocusRestore: true });
      if (editPbPath && typeof startEditPlaybookByPath === "function") startEditPlaybookByPath(editPbPath, editPbVer);
      return;
    }

    var pbDelBtn = t.closest("[data-playbook-delete]");
    if (pbDelBtn) {
      var delPbPath = pbDelBtn.getAttribute("data-playbook-delete") || pbDelBtn.getAttribute("data-playbook-path") || "";
      var delPbVer = pbDelBtn.getAttribute("data-playbook-version") || "";
      var delPbTitle = pbDelBtn.getAttribute("data-playbook-title") || "";
      if (delPbPath && typeof deletePlaybookByPath === "function") deletePlaybookByPath(delPbPath, delPbVer, delPbTitle);
      return;
    }

    var pbCopyBtn = t.closest("[data-playbook-copy]");
    if (pbCopyBtn) {
      var copyPbPath = pbCopyBtn.getAttribute("data-playbook-copy") || pbCopyBtn.getAttribute("data-playbook-path") || "";
      var copyPbText = pbCopyBtn.getAttribute("data-playbook-copy-text") || "";
      if (typeof copyPlaybookByPath === "function") copyPlaybookByPath(copyPbPath, copyPbText);
      return;
    }

    var pbPeekBtn = t.closest("[data-playbook-peek]");
    if (pbPeekBtn) {
      var peekPbPath = pbPeekBtn.getAttribute("data-playbook-peek") || pbPeekBtn.getAttribute("data-playbook-path") || "";
      if (peekPbPath && typeof openPlaybookPeekSafely === "function") {
        openPlaybookPeekSafely(peekPbPath, pbPeekBtn);
      }
      return;
    }

    if (t.closest("[data-clear-smart-search]")) {
      state.smartSearchHits = null;
      if ($("memAssistStatus")) {
        $("memAssistStatus").classList.add("hidden");
        $("memAssistStatus").textContent = "";
      }
      renderMemoryStage();
      return;
    }

    var jumpV = t.closest("[data-jump-view]");
    if (jumpV) { state.previewMenuOpen = false; setActiveView(jumpV.getAttribute("data-jump-view")); return; }

    var openRooms = t.closest("[data-open-rooms], [data-project-rooms]");
    if (openRooms) {
      ev.preventDefault();
      var targetRoomWs = openRooms.getAttribute("data-open-rooms") || "";
      switchView("rooms", targetRoomWs ? { workspaceDir: targetRoomWs } : undefined);
      return;
    }

    var teamLink = t.closest("[data-team-progress]");
    if (teamLink) {
      if (!currentWorkspaceReady() || !sameWorkspace(new URL(teamLink.href).searchParams.get("workspaceDir"), getTargetWorkspaceDir())) {
        ev.preventDefault(); showToast("当前项目已变化，请重新同步后再查看。"); return;
      }
      if (typeof window.__EXO_HOST_OPEN_LINK__ === "function") {
        ev.preventDefault(); void window.__EXO_HOST_OPEN_LINK__(teamLink.href);
      }
      return;
    }

    var openWide = t.closest("[data-open-wide]");
    if (openWide) { openWideStandaloneUrl(openWide.getAttribute("data-open-wide")); return; }

    var hostPeek = t.closest("[data-open-host-peek]");
    if (hostPeek) { openSidePeek("session", { hostId: hostPeek.getAttribute("data-open-host-peek"), sessionId: "__new__" }); syncActivePeekDraftBinding(); return; }

    var sessPeek = t.closest("[data-open-session-peek]");
    if (sessPeek) { openSidePeek("session", { hostId: sessPeek.getAttribute("data-open-session-peek"), sessionId: sessPeek.getAttribute("data-session-id") }); syncActivePeekDraftBinding(); return; }

    var relayMode = t.closest("[data-peek-relay-mode]");
    if (relayMode) { state.peekRelayMode = relayMode.getAttribute("data-peek-relay-mode"); renderSidePeek(); syncActivePeekDraftBinding(); return; }

    if (t.closest("#peekSendBtn")) { sendPeekMessage(); return; }
    if (t.closest("#probeBtn")) { runRealProbe(false); return; }
    if (t.closest("#refreshHomeBtn")) { triggerFullRefresh(); showToast("正在刷新项目状态…"); return; }

    // Home quick one-line result strip, unified thought & topic/ready card actions
    var thoughtModeBtn = t.closest("[data-thought-mode]");
    if (thoughtModeBtn) {
      var nextMode = thoughtModeBtn.getAttribute("data-thought-mode") === "draft" ? "draft" : "pair";
      state.homeQuickThoughtMode = nextMode;
      state.thoughtSelectedModelKeys = {};
      renderHomeQuickThoughtPanel();
      return;
    }
    if (t.closest("#homeQuickAnonymousToggle")) {
      state.homeQuickAnonymous = !state.homeQuickAnonymous;
      renderHomeQuickThoughtPanel();
      return;
    }
    if (t.closest("#homeQuickBlindToggle")) {
      state.homeQuickBlindFirstRound = state.homeQuickBlindFirstRound === false;
      renderHomeQuickThoughtPanel();
      return;
    }
    if (t.closest("#homeQuickRefreshModelsBtn")) {
      refreshThoughtModels(true);
      return;
    }
    if (t.closest("[data-thought-toggle-more-models]")) {
      ev.preventDefault();
      ev.stopPropagation();
      state.homeThoughtShowAllModels = !state.homeThoughtShowAllModels;
      renderHomeQuickThoughtPanel();
      return;
    }
    var thoughtModelBtn = t.closest("[data-thought-model-key]");
    if (thoughtModelBtn) {
      var mk = thoughtModelBtn.getAttribute("data-thought-model-key");
      if (mk) {
        if (!state.thoughtSelectedModelKeys) state.thoughtSelectedModelKeys = {};
        if (state.thoughtSelectedModelKeys[mk]) delete state.thoughtSelectedModelKeys[mk];
        else state.thoughtSelectedModelKeys[mk] = true;
        renderHomeQuickThoughtPanel();
      }
      return;
    }
    var thoughtOpen = t.closest("[data-thought-open]");
    if (thoughtOpen) {
      ev.preventDefault();
      ev.stopPropagation();
      var openTid = thoughtOpen.getAttribute("data-thought-open");
      if (state.peekMode === "thought" && typeof closeSidePeek === "function") {
        closeSidePeek({ skipFocusRestore: true });
      }
      if (openTid) openThoughtTopic(openTid);
      return;
    }
    var thoughtRead = t.closest("[data-thought-read]");
    if (thoughtRead) {
      ev.preventDefault();
      ev.stopPropagation();
      var readTid = thoughtRead.getAttribute("data-thought-read");
      if (thoughtRead.closest && thoughtRead.closest(".home-settled-thoughts")) {
        state.homeDiscussionsExpanded = true;
      }
      if (readTid) openThoughtDetailDrawer(readTid, thoughtRead);
      return;
    }
    var thoughtRethink = t.closest("[data-thought-rethink]");
    if (thoughtRethink) {
      ev.preventDefault();
      ev.stopPropagation();
      var rethinkTid = thoughtRethink.getAttribute("data-thought-rethink");
      if (rethinkTid) rethinkThoughtTopic(rethinkTid);
      return;
    }
    var thoughtDel = t.closest("[data-thought-delegate]");
    if (thoughtDel) {
      ev.preventDefault();
      ev.stopPropagation();
      var delTid = thoughtDel.getAttribute("data-thought-delegate");
      if (delTid) delegateThoughtTopicWithFreshRead(delTid);
      return;
    }

    var hqAct = t.closest("[data-home-quick-action]");
    if (hqAct) {
      var actKind = hqAct.getAttribute("data-home-quick-action");
      var hq = state.homeQuickResult || {};
      if (actKind === "dismiss") {
        state.homeQuickResult = null;
        renderHomeQuickResultStrip();
      } else if (actKind === "delegate") {
        delegateTopicOrTextToProject(hq.prompt || "新委托任务", [hq.prompt, hq.reply].filter(Boolean).join("\n\n"));
      } else if (actKind === "open") {
        openOriginForTopicOrReady(hq);
      }
      return;
    }

    var topicOpen = t.closest("[data-topic-task-open]");
    if (topicOpen) {
      var tKey = topicOpen.getAttribute("data-topic-task-open");
      var tObj = (state.topicTasks || []).find(function (x) {
        return x && (x.scopeKey === tKey || x.topicId === tKey || x.spaceId === tKey);
      }) || { spaceId: tKey, topicId: tKey };
      openOriginForTopicOrReady(tObj);
      return;
    }

    var topicDel = t.closest("[data-topic-task-delegate]");
    if (topicDel) {
      var dKey = topicDel.getAttribute("data-topic-task-delegate");
      var dObj = (state.topicTasks || []).find(function (x) {
        return x && (x.scopeKey === dKey || x.topicId === dKey || x.spaceId === dKey);
      }) || {};
      delegateTopicOrTextToProject(
        dObj.goal || dObj.originText || dObj.prompt || "自由话题转为任务",
        [dObj.originText || dObj.prompt, dObj.goal, dObj.resultSummary || dObj.lastActionSummary].filter(Boolean).join("\n")
      );
      return;
    }

    var readyTog = t.closest("[data-ready-toggle]");
    if (readyTog) {
      var rtId = readyTog.getAttribute("data-ready-toggle");
      if (rtId) {
        state.expandedReadyIds[rtId] = !state.expandedReadyIds[rtId];
        if (state.activeView === "home") renderHomeStage();
        if (state.activeView === "collab") renderCollabStage();
      }
      return;
    }

    var readyAck = t.closest("[data-ready-ack]");
    if (readyAck) {
      ackHandoffReadyItem(readyAck.getAttribute("data-ready-ack"));
      return;
    }

    var readyOpen = t.closest("[data-ready-open]");
    if (readyOpen) {
      var roId = readyOpen.getAttribute("data-ready-open");
      var roObj = (state.handoffReadyItems || []).find(function (x) { return x && x.handoffId === roId; }) || {};
      openOriginForTopicOrReady(roObj);
      return;
    }

    var readyDel = t.closest("[data-ready-delegate]");
    if (readyDel) {
      var rdId = readyDel.getAttribute("data-ready-delegate");
      var rdObj = (state.handoffReadyItems || []).find(function (x) { return x && x.handoffId === rdId; }) || {};
      var rdDetail = [rdObj.title].concat(Array.isArray(rdObj.summaryLines) ? rdObj.summaryLines : []).filter(Boolean).join("\n");
      delegateTopicOrTextToProject(rdObj.title || "成果转为任务", rdDetail);
      return;
    }

    var packBtn = t.closest("[data-copy-handoff-pack]");
    if (packBtn) { copyHandoffPackForWorkspace(packBtn.getAttribute("data-copy-handoff-pack")); return; }

    var swWsView = t.closest("[data-switch-workspace-view]");
    if (swWsView) {
      var targetDir = swWsView.getAttribute("data-workspace-dir") || "";
      var targetSpaceId = swWsView.getAttribute("data-space-id") || "";
      var targetView = swWsView.getAttribute("data-switch-workspace-view") || "preview";
      if (targetDir && !sameWorkspace(targetDir, getTargetWorkspaceDir())) {
        switchWorkspace(targetDir);
      } else if (!targetDir && targetSpaceId && typeof selectSpace === "function") {
        selectSpace(targetSpaceId, { skipViewSwitch: true });
      }
      state.previewMenuOpen = false;
      setActiveView(targetView);
      return;
    }

    var swWs = t.closest("[data-switch-workspace]");
    if (swWs) { switchWorkspace(swWs.getAttribute("data-switch-workspace")); return; }

    if (t.closest("[data-retry-workspace]")) { triggerFullRefresh(); return; }
    var appQ = t.closest("[data-approve-qid]");
    if (appQ) { submitQuestionApproval(appQ.getAttribute("data-approve-qid"), appQ.getAttribute("data-approve-ans")); return; }

    var snzQ = t.closest("[data-snooze-qid], [data-unsnooze-qid]");
    if (snzQ) {
      var snooze = snzQ.hasAttribute("data-snooze-qid");
      var qid = snzQ.getAttribute(snooze ? "data-snooze-qid" : "data-unsnooze-qid");
      var snoozeEpoch = state.workspaceEpoch;
      if (!currentWorkspaceReady() || !qid || state.snoozeBusy[qid]) return;
      state.snoozeBusy[qid] = true;
      snzQ.disabled = true;
      fetchJson("/api/exoskeleton/questions/snooze", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ questionId: qid, snoozed: snooze, workspaceDir: getTargetWorkspaceDir() })
      }).then(function (r) {
        if (snoozeEpoch !== state.workspaceEpoch) return;
        delete state.snoozeBusy[qid];
        if (r.ok && r.data && r.data.ok === true && r.data.questionId === qid && r.data.snoozed === snooze) {
          state.snoozedIds[qid] = snooze;
          showToast(snooze ? "已设为稍后再看，仍待决定" : "已恢复提醒");
          refreshWorkspacesOverview();
        } else {
          showToast("未能更改提醒，请重试。");
        }
        renderHomeStage();
        renderGlobalBadges();
      });
      return;
    }

    var decProp = t.closest("[data-decide-proposal]");
    if (decProp) { decideCoreProposal(decProp.getAttribute("data-proposal-id"), decProp.getAttribute("data-decide-proposal")); return; }

    var photo = t.closest("[data-handoff-image]");
    if (photo) { openReceivedPhoto(photo); return; }

    var ackH = t.closest("[data-handoff-ack]");
    if (ackH) {
      var hid = ackH.getAttribute("data-handoff-ack");
      var ackEpoch = state.workspaceEpoch;
      if (!currentWorkspaceReady() || !hid || state.ackingHandoffIds[hid]) return;
      state.ackingHandoffIds[hid] = true;
      renderHomeStage();
      fetchJson("/api/exoskeleton/bus/handoff/ack", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ noteId: hid, workspaceDir: getTargetWorkspaceDir(), actor: "human:cockpit" }) }).then(function (res) {
        if (ackEpoch !== state.workspaceEpoch) return;
        delete state.ackingHandoffIds[hid];
        var note = res.data && res.data.note;
        if (res.ok && res.data && res.data.ok === true && note && note.noteId === hid && note.deliveryStatus === "acked" && sameWorkspace(note.targetWorkspaceDir, getTargetWorkspaceDir())) {
          showToast("已标记为已读");
          refreshWorkbenchState();
        } else {
          showToast("标记未确认，请保留便笺并重试。");
          renderHomeStage();
        }
      });
      return;
    }

    var copyH = t.closest("[data-handoff-copy]");
    if (copyH) {
      var cid = copyH.getAttribute("data-handoff-copy");
      var hitNote = (state.handoffInbox || []).find(function (x) { return x && x.noteId === cid; });
      if (hitNote) copyToClipboard(hitNote.copyableSummary || hitNote.message || "", "已复制交接便笺");
      return;
    }

    var decConf = t.closest("[data-decide-conflict]");
    if (decConf) {
      var cmpId = decConf.getAttribute("data-decide-conflict");
      var ch = decConf.getAttribute("data-choice");
      if (!cmpId || !ch || (state.resolvingCompareIds && state.resolvingCompareIds[cmpId])) return;
      var hitCmp = (state.reviewCompares || []).find(function (c) { return c && c.compareId === cmpId; });
      var targetWs = (hitCmp && hitCmp.workspaceDir) ? hitCmp.workspaceDir : getTargetWorkspaceDir();
      var noteEl = $("compareResolveNoteInput");
      var resolveNote = noteEl ? noteEl.value.trim() : "";
      var decEpoch = state.workspaceEpoch;
      state.resolvingCompareIds[cmpId] = true;
      renderHomeStage();
      if (state.activeView === "compare_stage") renderCompareStage();
      fetchJson("/api/exoskeleton/review-compares/" + encodeURIComponent(cmpId) + "/resolve", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          choice: ch,
          note: resolveNote || undefined,
          workspaceDir: targetWs,
          actor: "human:cockpit"
        })
      }).then(function (res) {
        delete state.resolvingCompareIds[cmpId];
        if (decEpoch !== state.workspaceEpoch) return;
        if (res.ok && res.data && res.data.ok === true) {
          var updatedCmp = res.data.compare;
          var fallbackResolution = res.data.resolution || { choice: ch, note: resolveNote, resolvedAt: new Date().toISOString() };
          state.reviewCompares = (state.reviewCompares || []).map(function (c) {
            if (!c || c.compareId !== cmpId) return c;
            return updatedCmp || Object.assign({}, c, {
              needsHumanDecision: false,
              resolution: fallbackResolution
            });
          });
          var choiceToastMap = {
            adopt_a: "已选用方案 A 并保存",
            adopt_b: "已选用方案 B 并保存",
            merge_compromise: "已记录合并两版方案并保存",
            request_more_evidence: "已打回要求补充修改并保存",
            accept_partial: "已按现有结果结束并归档",
            dismiss: "已归档移除该复核记录",
            retry: "已归档旧记录，可重新发起复核"
          };
          showToast(choiceToastMap[ch] || "已保存复核定案");
          if (state.activeView === "compare_stage" && state.activeCompareId === cmpId) {
            state.activeCompareId = "";
            state.compareReturnId = "";
            setActiveView(state.compareReturnView || "home");
          }
          renderHomeStage();
          renderSideWorkbench();
          renderSpaceTabsBar();
          renderGlobalBadges();
          refreshWorkbenchState();
          refreshSurfaceState();
          refreshWorkspacesOverview();
          refreshCrossHarnessExtras();
        } else {
          var errText = (res.data && res.data.error) || res.error || ("服务返回状态 " + (res.status || "异常"));
          showToast("复核定案保存失败：" + errText);
          renderHomeStage();
          if (state.activeView === "compare_stage") renderCompareStage();
          renderGlobalBadges();
        }
      });
      return;
    }

    // === Next-Gen Delegated Click Handlers: Spaces, Tabs, Workbench, Extensions, Compare, Catalog, Web-AI ===
    var hideViewBtn = t.closest("[data-hide-space-view]");
    if (hideViewBtn) {
      ev.stopPropagation();
      var hideTok = hideViewBtn.getAttribute("data-hide-space-view");
      if (hideTok) hideSpaceView(hideTok);
      return;
    }

    var selSp = t.closest("[data-select-space]");
    if (selSp) { selectSpace(selSp.getAttribute("data-select-space")); return; }

    var selCustomGroup = t.closest("[data-select-custom-group]");
    if (selCustomGroup) { selectCustomRoomGroup(selCustomGroup.getAttribute("data-select-custom-group")); return; }

    var renSp = t.closest("[data-rename-space]");
    if (renSp) { ev.stopPropagation(); renameSpace(renSp.getAttribute("data-rename-space")); return; }

    var delSp = t.closest("[data-delete-space]");
    if (delSp) { ev.stopPropagation(); deleteTopicSpaceById(delSp.getAttribute("data-delete-space")); return; }

    var spTab = t.closest("[data-space-tab-view]");
    if (spTab) {
      var vTok = spTab.getAttribute("data-space-tab-view");
      var activeSp = getActiveSpaceObject();
      switchView(mapSpaceViewTokenToStage(vTok), vTok === "chat" ? { workspaceDir: (activeSp && activeSp.workspaceDir) || "@all" } : undefined);
      return;
    }

    if (t.closest("#toggleWorkbenchBtn")) {
      if (typeof toggleRightInspectorPane === "function") {
        toggleRightInspectorPane();
      } else if (isNarrowDrawerViewport()) {
        state.workbenchDrawerOpen = !state.workbenchDrawerOpen;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
      } else {
        state.workbenchCollapsed = !state.workbenchCollapsed;
        syncLayoutCssVars();
        renderSideWorkbench();
        renderSpaceTabsBar();
        persistCurrentSpaceLayout(true);
      }
      return;
    }
    if (t.closest("#spaceTabsAddExtBtn")) {
      var addBtnEl = t.closest("#spaceTabsAddExtBtn");
      if (typeof toggleSpaceTabsManagerPopover === "function") toggleSpaceTabsManagerPopover(addBtnEl);
      else openModal("catalogModal");
      return;
    }

    var openExtStage = t.closest("[data-open-ext-stage]");
    if (openExtStage) {
      var targetExtId = openExtStage.getAttribute("data-open-ext-stage") || "";
      var extSpaceKey = getActiveSpaceKey();
      if (targetExtId && state.spaceHiddenViews && state.spaceHiddenViews[extSpaceKey] && state.spaceHiddenViews[extSpaceKey]["ext:" + targetExtId]) {
        delete state.spaceHiddenViews[extSpaceKey]["ext:" + targetExtId];
        persistCurrentSpaceLayout(true);
      }
      closeModal("catalogModal");
      openExtensionStage(targetExtId);
      return;
    }

    var reloadExtStage = t.closest("[data-reload-ext-stage]");
    if (reloadExtStage) { openExtensionStage(reloadExtStage.getAttribute("data-reload-ext-stage")); showToast("正在刷新扩展视图…"); return; }

    var repViewBtn = t.closest("[data-replace-default-view]");
    if (repViewBtn) {
      replaceDefaultViewWithExtension(
        repViewBtn.getAttribute("data-replace-default-view"),
        repViewBtn.getAttribute("data-ext-id") || "",
        repViewBtn.getAttribute("data-restore-builtin") === "1"
      );
      return;
    }

    var mountEco = t.closest("[data-mount-ecosystem]");
    if (mountEco) { mountDetectedEcosystem(mountEco.getAttribute("data-mount-ecosystem")); return; }

    var wbFold = t.closest("[data-wb-fold]");
    if (wbFold) {
      var fId = wbFold.getAttribute("data-wb-fold");
      state.collapsedWidgetIds[fId] = !state.collapsedWidgetIds[fId];
      persistCurrentSpaceLayout(true);
      renderSideWorkbench();
      return;
    }

    var wbPin = t.closest("[data-wb-pin]");
    if (wbPin) {
      var pId = wbPin.getAttribute("data-wb-pin");
      var spCur = getActiveSpaceObject();
      if (!spCur || !spCur.spaceId || spCur.spaceId === "@all") {
        showToast("请先切入具体项目后再置顶卡片");
        return;
      }
      var curRecipe = Object.assign({ views: ["chat"], widgets: [], pinned: [], dismissed: [] }, spCur.recipe || {});
      var pinnedArr = Array.isArray(curRecipe.pinned) ? curRecipe.pinned.slice() : [];
      var alreadyPinned = pinnedArr.indexOf(pId) >= 0;
      var nextPinned = alreadyPinned
        ? pinnedArr.filter(function (x) { return x !== pId; })
        : pinnedArr.concat([pId]);
      var nextRecipe = Object.assign({}, curRecipe, { pinned: nextPinned });
      var foundInSpaces = false;
      var optimisticSpaces = (state.spaces || []).map(function (item) {
        if (!item) return item;
        var hit = item.spaceId === spCur.spaceId || (spCur.workspaceDir && item.workspaceDir && sameWorkspace(item.workspaceDir, spCur.workspaceDir));
        if (!hit) return item;
        foundInSpaces = true;
        return Object.assign({}, item, { recipe: nextRecipe });
      });
      if (!foundInSpaces) {
        optimisticSpaces.push(Object.assign({}, spCur, { recipe: nextRecipe }));
      }
      state.spaces = optimisticSpaces;
      renderSideWorkbench();
      saveCurrentSpaceRecipe(
        alreadyPinned ? { unpin: [pId] } : { pin: [pId] },
        alreadyPinned ? "已取消置顶此卡片" : "已置顶此卡片，切换项目自动保留"
      ).then(function (ok) { if (!ok) refreshSpaces(); });
      return;
    }

    var wbDismiss = t.closest("[data-wb-dismiss]");
    if (wbDismiss) {
      var dId = wbDismiss.getAttribute("data-wb-dismiss");
      saveCurrentSpaceRecipe({ dismiss: [dId] }, "已从当前项目移除此卡片");
      return;
    }

    if (t.closest("[data-take-snapshot]")) { takeLocalSnapshotNow(); return; }
    if (t.closest("[data-wb-revert]")) { executeRevert("", ""); return; }
    if (t.closest("#wbRunProbeBtn")) { runRealProbe(false); return; }

    if (t.closest("[data-wb-toggle-cruise]")) {
      if ($("safetyStopBtn")) $("safetyStopBtn").click();
      return;
    }

    if (t.closest("#wbSavePersonaBtn")) {
      var pTxt = $("wbPersonaTextarea") ? $("wbPersonaTextarea").value.trim() : "";
      var pKey = getActiveSpaceKey();
      saveCurrentSpaceRecipe({ personaNotes: pTxt }, "已保存本项目的风格与约定笔记").then(function (ok) {
        if (ok && state.personaDraftBySpace) delete state.personaDraftBySpace[pKey];
      });
      return;
    }

    if (t.closest("#wbSaveBudgetBtn")) {
      var rawB = $("wbBudgetInput") ? $("wbBudgetInput").value.trim() : "";
      var bVal = rawB === "" ? null : Number(rawB);
      if (bVal !== null && (!isFinite(bVal) || bVal < 0)) { showToast("请输入大于等于 0 的预算金额"); return; }
      saveCurrentSpaceRecipe({ budgetLimitYuan: bVal }, bVal === null ? "已取消每日预算上限" : ("已保存每日预算上限：¥" + bVal));
      return;
    }

    var openCmp = t.closest("[data-open-compare]");
    if (openCmp) { openCompareStage(openCmp.getAttribute("data-open-compare")); return; }

    if (t.closest("[data-close-compare]")) {
      state.activeCompareId = "";
      state.compareReturnId = "";
      setActiveView(state.compareReturnView || "home");
      return;
    }

    var cmpMode = t.closest("[data-compare-mode]");
    if (cmpMode) {
      state.compareStageMode = cmpMode.getAttribute("data-compare-mode") === "sandbox" ? "sandbox" : "evidence";
      renderCompareStage();
      return;
    }

    var drillBtn = t.closest("[data-drill-compare-session]");
    if (drillBtn) {
      var dHost = drillBtn.getAttribute("data-drill-compare-session");
      var dSess = drillBtn.getAttribute("data-session-id") || "__new__";
      state.compareReturnId = drillBtn.getAttribute("data-compare-id") || state.activeCompareId;
      openSidePeek("session", { hostId: dHost, sessionId: dSess });
      return;
    }

    var retCmp = t.closest("[data-return-compare]");
    if (retCmp) {
      var rcId = retCmp.getAttribute("data-return-compare");
      closeSidePeek();
      openCompareStage(rcId);
      return;
    }

    var pickTpl = t.closest("[data-pick-space-tpl]");
    if (pickTpl) {
      state.createSpaceTemplateId = pickTpl.getAttribute("data-pick-space-tpl") || "research_dev";
      renderCreateSpaceModal();
      return;
    }

    var togSpView = t.closest("[data-toggle-space-view]");
    if (togSpView) {
      var viewIdTok = togSpView.getAttribute("data-toggle-space-view");
      var sKey = getActiveSpaceKey();
      if (!state.spaceHiddenViews[sKey]) state.spaceHiddenViews[sKey] = {};
      var curSpObj = getActiveSpaceObject();
      var curViews = (curSpObj && curSpObj.recipe && Array.isArray(curSpObj.recipe.views)) ? curSpObj.recipe.views.slice() : ["chat"];
      var currentlyShown = (curViews.indexOf(viewIdTok) >= 0 || (viewIdTok === "home" && curSpObj.templateId === "research_dev")) && !state.spaceHiddenViews[sKey][viewIdTok];
      if (currentlyShown) {
        state.spaceHiddenViews[sKey][viewIdTok] = true;
        var nextLayoutHide = persistCurrentSpaceLayout(false);
        var hidePatch = { layout: nextLayoutHide };
        if (viewIdTok !== "chat") hidePatch.removeViews = [viewIdTok];
        saveCurrentSpaceRecipe(hidePatch, "");
        fallbackAfterHidingSpaceView(viewIdTok);
        showToast("已收起「" + (SPACE_VIEW_LABELS[viewIdTok] || viewIdTok) + "」");
      } else {
        delete state.spaceHiddenViews[sKey][viewIdTok];
        var nextLayoutShow = persistCurrentSpaceLayout(false);
        saveCurrentSpaceRecipe({ addViews: [viewIdTok], layout: nextLayoutShow }, "已装配「" + (SPACE_VIEW_LABELS[viewIdTok] || viewIdTok) + "」");
        if (state.activeView === "empty_stage") {
          setActiveView(mapSpaceViewTokenToStage(viewIdTok), viewIdTok === "chat" ? { workspaceDir: (curSpObj && curSpObj.workspaceDir) || "@all" } : undefined);
        }
      }
      renderSpaceTabsBar();
      renderCatalogModal();
      return;
    }

    var catTab = t.closest("[data-catalog-cat]");
    if (catTab) {
      state.catalogActiveCategory = catTab.getAttribute("data-catalog-cat") || "all";
      renderCatalogModal();
      return;
    }

    var catTogW = t.closest("[data-catalog-toggle-widget]");
    if (catTogW) {
      var targetW = catTogW.getAttribute("data-catalog-toggle-widget");
      var spForCat = getActiveSpaceObject();
      if (!spForCat || !spForCat.spaceId || spForCat.spaceId === "@all") {
        showToast("全员群为全局聚合视图，请先切入具体项目再添加卡片");
        return;
      }
      var curWList = getVisibleWorkbenchWidgetIds(spForCat);
      var hasW = curWList.indexOf(targetW) >= 0;
      var nextRecipe = Object.assign({ views: ["chat"], widgets: [], pinned: [], dismissed: [] }, spForCat.recipe || {});
      var wArr = Array.isArray(nextRecipe.widgets) ? nextRecipe.widgets.slice() : [];
      var dArr = Array.isArray(nextRecipe.dismissed) ? nextRecipe.dismissed.slice() : [];
      if (hasW) {
        wArr = wArr.filter(function (x) { return x !== targetW; });
        if (dArr.indexOf(targetW) < 0) dArr.push(targetW);
      } else {
        dArr = dArr.filter(function (x) { return x !== targetW; });
        if (wArr.indexOf(targetW) < 0) wArr.push(targetW);
        if (!isNarrowDrawerViewport()) {
          state.workbenchCollapsed = false;
          syncLayoutCssVars();
          persistCurrentSpaceLayout(false);
        }
      }
      nextRecipe.widgets = wArr;
      nextRecipe.dismissed = dArr;
      state.spaces = (state.spaces || []).map(function (item) {
        return (item && item.spaceId === spForCat.spaceId) ? Object.assign({}, item, { recipe: nextRecipe }) : item;
      });
      if (hasW && !isNarrowDrawerViewport() && getRenderedWorkbenchWidgetsCount(Object.assign({}, spForCat, { recipe: nextRecipe })) === 0) {
        state.workbenchCollapsed = true;
        syncLayoutCssVars();
        persistCurrentSpaceLayout(false);
      }
      renderCatalogModal();
      renderSideWorkbench();
      renderSpaceTabsBar();
      saveCurrentSpaceRecipe(
        hasW ? { dismiss: [targetW] } : { restore: [targetW], addWidgets: [targetW] },
        hasW ? "已撤掉该卡片" : "已拼装到右侧面板"
      ).then(function (ok) { if (!ok) refreshSpaces(); });
      return;
    }

    var recallTabBtn = t.closest("[data-recall-tab]");
    if (recallTabBtn) {
      state.recallTab = recallTabBtn.getAttribute("data-recall-tab") || "files";
      if (state.peekMode !== "recall") openSidePeek("recall");
      else renderSidePeek();
      return;
    }

    var recallPrevBtn = t.closest("[data-recall-open-preview]");
    if (recallPrevBtn) {
      var rVer = recallPrevBtn.getAttribute("data-recall-open-preview") || "";
      var rWs = recallPrevBtn.getAttribute("data-recall-ws") || "";
      closeSidePeek();
      if (rWs && (!getTargetWorkspaceDir() || !sameWorkspace(rWs, getTargetWorkspaceDir()))) {
        switchWorkspace(rWs, { deferRender: true, silentToast: true });
      }
      if (rVer) state.activePreviewVersionId = rVer;
      setActiveView("preview");
      refreshActivePreviewSurface(true);
      return;
    }

    if (t.closest("[data-recall-copy-ext-api]")) {
      var extSpec = JSON.stringify({
        register: {
          method: "POST",
          endpoint: "/api/exoskeleton/extensions",
          body: {
            id: "my-file-manager",
            name: "专业文件管理器",
            slot: "view",
            replaces: "vault",
            url: "http://localhost:4179/"
          }
        },
        replaceView: {
          method: "POST",
          endpoint: "/api/exoskeleton/extensions/replace-view",
          body: {
            view: "vault",
            extensionId: "my-file-manager"
          }
        },
        apis: ["/api/exoskeleton/undo/*", "/api/exoskeleton/mobile/files/*"]
      }, null, 2);
      copyToClipboard(extSpec, "已复制文件管理器替换接口说明，可直接发给朋友或 AI 对接");
      return;
    }

    var homePillBtn = t.closest("[data-home-pill]");
    if (homePillBtn) {
      var hp = homePillBtn.getAttribute("data-home-pill");
      if (hp === "blind") {
        state.homeQuickMultiBrain = !state.homeQuickMultiBrain;
        renderHomeQuickResultStrip();
        if (state.homeQuickMultiBrain) refreshThoughtModels(false);
      }
      return;
    }

    if (t.closest("[data-catalog-start-blind]")) {
      closeModal("catalogModal", { skipFocusRestore: true });
      setActiveView("home");
      if (!state.homeQuickMultiBrain) {
        state.homeQuickMultiBrain = true;
        renderHomeQuickResultStrip();
        refreshThoughtModels(false);
      }
      setTimeout(function () { if ($("homeQuickInput")) $("homeQuickInput").focus(); }, 40);
      return;
    }

    if (t.closest("#sidebarNavManageBtn")) {
      ev.preventDefault();
      ev.stopPropagation();
      if (typeof toggleSidebarNavManagerPopover === "function") {
        toggleSidebarNavManagerPopover(t.closest("#sidebarNavManageBtn"));
      }
      return;
    }

    var projChatQuick = t.closest("[data-space-proj-chat]");
    if (projChatQuick) {
      ev.preventDefault();
      ev.stopPropagation();
      closeProjectSessionsPopover();
      var chatWs = projChatQuick.getAttribute("data-space-proj-chat") || getTargetWorkspaceDir() || "@all";
      switchView("rooms", { workspaceDir: chatWs });
      return;
    }

    var projSessQuick = t.closest("[data-space-proj-sessions]");
    if (projSessQuick) {
      ev.preventDefault();
      ev.stopPropagation();
      toggleProjectSessionsPopover(projSessQuick, projSessQuick.getAttribute("data-space-proj-sessions") || getTargetWorkspaceDir());
      return;
    }

    var homeProjTabBtn = t.closest("[data-home-proj-tab]");
    if (homeProjTabBtn) {
      state.homeProjectTab = homeProjTabBtn.getAttribute("data-home-proj-tab") === "archived" ? "archived" : "active";
      renderHomeStage();
      return;
    }

    var unarchBtn = t.closest("[data-unarchive-project]");
    if (unarchBtn) {
      ev.stopPropagation();
      var uDir = String(unarchBtn.getAttribute("data-unarchive-project") || "").trim().toLowerCase();
      if (uDir && state.archivedProjectDirs) {
        delete state.archivedProjectDirs[uDir];
        if (typeof writeJsonPref === "function") writeJsonPref("exo_archived_projects_v1", state.archivedProjectDirs);
        renderHomeStage();
        showToast("已恢复到活跃项目");
      }
      return;
    }

    if (t.closest("[data-home-start-thought]")) {
      ev.preventDefault();
      ev.stopPropagation();
      state.homeQuickMultiBrain = true;
      state.homeQuickThoughtMode = "pair";
      renderHomeQuickResultStrip();
      refreshThoughtModels(false);
      if ($("homeQuickInput")) {
        $("homeQuickInput").focus();
        if (typeof $("homeQuickInput").scrollIntoView === "function") {
          $("homeQuickInput").scrollIntoView({ behavior: "smooth", block: "center" });
        }
      }
      return;
    }

    var openProjCard = t.closest("[data-open-project-card]");
    if (openProjCard && !t.closest("button, a")) {
      var pDir = openProjCard.getAttribute("data-open-project-card") || "";
      if (pDir) openProjectCardTarget(pDir);
      return;
    }

    var apiPresetBtn = t.closest("[data-api-obs-preset]");
    if (apiPresetBtn && state.apiObservers) {
      var pKey = apiPresetBtn.getAttribute("data-api-obs-preset") || "";
      var presetTable = {
        deepseek: { name: "DeepSeek 助手", baseUrl: "https://api.deepseek.com/v1", model: "deepseek-chat", wireApi: "chat" },
        glm: { name: "智谱 GLM 助手", baseUrl: "https://open.bigmodel.cn/api/paas/v4", model: "glm-4.5", wireApi: "chat" },
        kimi: { name: "Kimi 助手", baseUrl: "https://api.moonshot.cn/v1", model: "kimi-k2-0905-preview", wireApi: "chat" },
        qwen: { name: "通义千问助手", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1", model: "qwen3-coder-plus", wireApi: "chat" },
        openrouter: { name: "OpenRouter 助手", baseUrl: "https://openrouter.ai/api/v1", model: "openai/gpt-4.1-mini", wireApi: "chat" },
        openai: { name: "OpenAI 助手", baseUrl: "https://api.openai.com/v1", model: "gpt-5.4-mini", wireApi: "responses" },
        custom: { name: "自定义兼容助手", baseUrl: "", model: "", wireApi: "chat" }
      };
      var chosen = presetTable[pKey];
      if (chosen) {
        if (typeof readApiObserverDraftFromDom === "function") readApiObserverDraftFromDom();
        state.apiObservers.draft = Object.assign({}, state.apiObservers.draft || {}, chosen);
        if (typeof syncApiObserverSettingsUi === "function") syncApiObserverSettingsUi();
      }
      return;
    }

    var catOpenSettings = t.closest("[data-catalog-open-settings]");
    if (catOpenSettings) {
      var sTarget = catOpenSettings.getAttribute("data-catalog-open-settings") || "api_observer";
      closeModal("catalogModal", { skipFocusRestore: true });
      if (typeof openSettingsAtSection === "function") openSettingsAtSection(sTarget);
      else openModal("settingsModal");
      return;
    }

    var catalogCard = t.closest(".catalog-item-card");
    if (catalogCard && !t.closest("button, a, input, select, textarea, summary")) {
      var cardPrimaryBtn = catalogCard.querySelector("button.btn-mini");
      if (cardPrimaryBtn && typeof cardPrimaryBtn.click === "function") {
        cardPrimaryBtn.click();
        return;
      }
    }

    var catActBtn = t.closest("[data-catalog-action]");
    if (catActBtn) {
      var cAct = catActBtn.getAttribute("data-catalog-action") || "";
      closeModal("catalogModal", { skipFocusRestore: true });
      if (cAct === "discover_kb") {
        setActiveView("memory");
        setTimeout(function () {
          if (typeof discoverExternalKnowledgeSources === "function") discoverExternalKnowledgeSources();
        }, 40);
      } else if (cAct === "playbooks_new") {
        if (typeof openPlaybookCreateForm === "function") openPlaybookCreateForm("");
        else setActiveView("memory");
      }
      return;
    }

    var catOpenV = t.closest("[data-catalog-open-view]");
    if (catOpenV) {
      var vTarget = String(catOpenV.getAttribute("data-catalog-open-view") || "").trim();
      closeModal("catalogModal", { skipFocusRestore: true });
      if (vTarget === "blueprint:outline" || vTarget === "blueprint:drafts" || vTarget === "blueprint:tickets") {
        var subKey = vTarget.split(":")[1];
        if (subKey === "outline") {
          var drList = (state.wbState && state.wbState.blueprint && Array.isArray(state.wbState.blueprint.scratchpad))
            ? state.wbState.blueprint.scratchpad : [];
          if (state.activeView === "blueprint" && state.bpSubTab === "outline" && drList.length > 0) subKey = "drafts";
        }
        var wasSameBp = state.activeView === "blueprint" && state.bpSubTab === subKey;
        state.bpSubTab = subKey;
        state.bpSubtab = subKey;
        if (typeof applyBlueprintSubTabDom === "function") applyBlueprintSubTabDom(subKey);
        setActiveView("blueprint");
        if (typeof renderBlueprintStage === "function") renderBlueprintStage();
        if (wasSameBp) showToast("当前已在「" + (subKey === "outline" ? "方案大纲" : (subKey === "drafts" ? "待定草稿" : "任务面板")) + "」");
        return;
      }
      if (vTarget === "team-swarm" || vTarget === "team_swarm" || vTarget === "swarm") {
        setActiveView("swarm");
      } else if (vTarget === "collab") {
        setActiveView("collab");
      } else if (vTarget === "local_apps") {
        setActiveView("connect");
      } else if (vTarget === "chat" || vTarget === "rooms") {
        var spForRoom = getActiveSpaceObject();
        var roomWs = (spForRoom && spForRoom.workspaceDir) || getTargetWorkspaceDir() || "@all";
        setActiveView("rooms", { workspaceDir: roomWs });
      } else {
        var mappedStage = mapSpaceViewTokenToStage(vTarget);
        var wasSameStage = state.activeView === mappedStage;
        setActiveView(mappedStage);
        if (wasSameStage) showToast("当前已在「" + (SPACE_VIEW_LABELS[vTarget] || mappedStage) + "」页面");
      }
      return;
    }

    if (t.closest("[data-catalog-open-sessions]")) {
      closeModal("catalogModal", { skipFocusRestore: true });
      if (!isNarrowDrawerViewport() && state.sidebarRail) {
        state.sidebarRail = false;
        syncLayoutCssVars();
        persistCurrentSpaceLayout(false);
      }
      var allHosts = typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : [];
      var firstSessHost = allHosts.find(function (h) { return h && h.online && !h.isMobile && !h.isWebAi && Array.isArray(h.sessions) && h.sessions.length > 0; });
      if (firstSessHost && typeof openLiveSession === "function") {
        var firstS = firstSessHost.sessions[0];
        var sid0 = String(firstS.sessionId || firstS.id || "");
        if (sid0) {
          openLiveSession(firstSessHost.hostId, sid0, {
            title: firstS.title || firstSessHost.label,
            workspaceDir: firstS.workspaceDir || ""
          });
          return;
        }
      }
      showToast("已展开左侧本机 AI 会话列表");
      return;
    }

    var bpSortBtn = t.closest("[data-bp-sort]");
    if (bpSortBtn) {
      state.bpSortOrder = bpSortBtn.getAttribute("data-bp-sort") === "outline" ? "outline" : "newest";
      state.bpExpandedIds = {};
      state.bpExpandAllMode = "";
      renderBlueprintStage();
      return;
    }

    if (t.closest("[data-bp-expand-toggle]")) {
      state.bpExpandedIds = {};
      state.bpExpandAllMode = state.bpExpandAllMode === "all" ? "none" : "all";
      renderBlueprintStage();
      return;
    }

    var bpTogNode = t.closest("[data-bp-toggle-node]");
    if (bpTogNode) {
      var tNid = bpTogNode.getAttribute("data-bp-toggle-node");
      var nodeCard = bpTogNode.closest("[data-bp-node-id]");
      var wasCollapsed = Boolean(nodeCard && nodeCard.classList.contains("is-collapsed"));
      state.bpExpandedIds[tNid] = wasCollapsed;
      renderBlueprintStage();
      return;
    }

    if (t.closest("[data-bp-toc-expand]")) {
      state.bpTocExpanded = !state.bpTocExpanded;
      renderBlueprintStage();
      return;
    }

    var bpTocJump = t.closest("[data-bp-toc-jump]");
    if (bpTocJump) {
      var jumpNid = bpTocJump.getAttribute("data-bp-toc-jump");
      if (jumpNid) {
        state.bpExpandedIds[jumpNid] = true;
        renderBlueprintStage();
        var targetNodeEl = document.querySelector('[data-bp-node-id="' + jumpNid.replace(/"/g, '\\"') + '"]');
        if (targetNodeEl && typeof targetNodeEl.scrollIntoView === "function") {
          targetNodeEl.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
      return;
    }

    var webConn = t.closest("[data-webai-connect]");
    if (webConn) {
      connectWebAiProvider(webConn.getAttribute("data-webai-connect"), "", "");
      return;
    }

    var webSend = t.closest("[data-webai-send]");
    if (webSend) {
      var wSid = webSend.getAttribute("data-webai-send");
      var wPid = webSend.getAttribute("data-webai-provider");
      var wInp = $("webAiSendInput-" + wPid);
      var wText = wInp ? wInp.value.trim() : "";
      if (wText && wInp) wInp.value = "";
      sendWebAiQuickMessage(wSid, wPid, wText);
      return;
    }

    var webDisc = t.closest("[data-webai-disconnect]");
    if (webDisc) {
      disconnectWebAiSession(webDisc.getAttribute("data-webai-disconnect"));
      return;
    }

    var draftBtn = t.closest("[data-draft-act]");
    if (draftBtn) { handleBlueprintDraftAction(draftBtn.getAttribute("data-draft-act"), draftBtn.getAttribute("data-draft-id"), draftBtn.getAttribute("data-draft-node")); return; }

    var annTog = t.closest("[data-bp-annotate-toggle]");
    if (annTog) {
      var nid = annTog.getAttribute("data-bp-annotate-toggle");
      state.openAnnotateNodeId = state.openAnnotateNodeId === nid ? "" : nid;
      renderBlueprintStage();
      return;
    }
    var annSub = t.closest("[data-bp-annotate-submit]");
    if (annSub) { submitBlueprintNote(annSub.getAttribute("data-bp-annotate-submit")); return; }
    var bpPrev = t.closest("[data-bp-preview]");
    if (bpPrev) { state.activePreviewVersionId = bpPrev.getAttribute("data-bp-preview"); setActiveView("preview"); refreshActivePreviewSurface(true); return; }

    var tkRel = t.closest("[data-ticket-release]");
    if (tkRel) { releaseTicket(tkRel.getAttribute("data-ticket-release")); return; }
    if (t.closest("[data-ticket-release-all]")) { releaseTicket(""); return; }

    var swExt = t.closest("[data-switch-ext-view]");
    if (swExt) { switchExtensionView(swExt.getAttribute("data-switch-ext-view"), false); return; }
    var retExt = t.closest("[data-retry-ext-view]");
    if (retExt) { switchExtensionView(retExt.getAttribute("data-retry-ext-view"), false); return; }
    if (t.closest("#copyExtJsonBtn")) {
      state.previewMenuOpen = false;
      renderPreviewSwitcher();
      copyToClipboard(JSON.stringify({ id: "my-custom-view", name: "自定义视图画板", slot: "view", replaces: "preview", url: "http://localhost:4179/", persist: true }, null, 2), "已复制扩展配置模板");
      return;
    }

    var pvBtn = t.closest("[data-preview-ver]");
    if (pvBtn) { state.activePreviewVersionId = pvBtn.getAttribute("data-preview-ver"); refreshActivePreviewSurface(true); return; }

    var unregExt = t.closest("[data-unregister-ext]");
    if (unregExt) {
      fetchJson("/api/exoskeleton/extensions/unregister", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: unregExt.getAttribute("data-unregister-ext") }) }).then(function () {
        showToast("已卸载扩展");
        refreshCrossHarnessExtras();
      });
      return;
    }

    var refWidget = t.closest("[data-refresh-widget]");
    if (refWidget) {
      var wid = refWidget.getAttribute("data-refresh-widget");
      var wObj = (state.extensions || []).find(function (e) { return e && e.id === wid; });
      if (wObj) refreshExtensionWidgetRpc(wObj);
      return;
    }
    var hideWidget = t.closest("[data-hide-widget]");
    if (hideWidget) { state.hiddenWidgetIds[hideWidget.getAttribute("data-hide-widget")] = true; renderExtensionWidgets(); return; }

    var revBtn = t.closest("[data-revert-hash]");
    if (revBtn) { executeRevert(revBtn.getAttribute("data-revert-hash"), revBtn.getAttribute("data-revert-mode") || ""); return; }

    var askAi = t.closest("[data-ask-ai]");
    if (askAi) {
      if (askAi.getAttribute("data-ask-ai") === "enable-git-backup") {
        dispatchPromptToActiveHost("请帮我为当前工作区初始化本地 Git 备份并做首次留档，以便后续所有文件改动都能无损撤回。");
      }
      return;
    }

    var memCat = t.closest("#memFilterRow [data-cat]");
    if (memCat) {
      state.memFilter = memCat.getAttribute("data-cat") || "all";
      var btns = document.querySelectorAll("#memFilterRow [data-cat]");
      for (var i = 0; i < btns.length; i += 1) btns[i].classList.toggle("active", btns[i] === memCat);
      renderMemoryStage();
      return;
    }
    var pausePref = t.closest("[data-pause-pref]");
    if (pausePref) {
      var ppid = pausePref.getAttribute("data-pause-pref");
      var pref = state.preferences.find(function (item) { return item.id === ppid; });
      if (!pref || state.prefBusyId) return;
      var nextPaused = pref.paused !== true;
      state.prefBusyId = ppid;
      renderMemoryStage();
      fetchJson("/api/exoskeleton/memory/preferences", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: nextPaused ? "pause" : "resume", id: ppid })
      }).then(function (res) {
        state.prefBusyId = "";
        if (res.ok && res.data && res.data.ok && res.data.paused === nextPaused) {
          showToast(nextPaused ? "已暂停该偏好沿用" : "已恢复该长期偏好");
        } else {
          showToast((res.data && res.data.error) || "更新偏好状态失败，请重试");
        }
        refreshMemoryCards();
      });
      return;
    }
    var revPref = t.closest("[data-revoke-pref]");
    if (revPref) {
      var rpid = revPref.getAttribute("data-revoke-pref");
      state.prefBusyId = rpid;
      renderMemoryStage();
      fetchJson("/api/exoskeleton/memory/preferences", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "revoke", id: rpid }) }).then(function () {
        state.prefBusyId = "";
        showToast("已撤回该条长期偏好");
        refreshMemoryCards();
      });
      return;
    }
    var markStale = t.closest("[data-mark-mem-stale]");
    if (markStale) { ev.stopPropagation(); markMemoryStale(markStale.getAttribute("data-mark-mem-stale"), false); return; }
    var markRef = t.closest("[data-mark-ref-stale]");
    if (markRef) { markMemoryStale(markRef.getAttribute("data-mark-ref-stale"), true); return; }
    var memPeek = t.closest("[data-open-mem-peek]");
    if (memPeek) { openSidePeek("memory", { memoryId: memPeek.getAttribute("data-open-mem-peek") }); return; }

    var cmdkBtn = t.closest("[data-cmdk-idx]");
    if (cmdkBtn) {
      var idx = Number(cmdkBtn.getAttribute("data-cmdk-idx"));
      if (typeof runCmdkItemAt === "function") {
        runCmdkItemAt(idx);
      } else {
        var it = state.cmdkItems[idx];
        closeModal("cmdkModal", { skipFocusRestore: true });
        if (it) it.run();
      }
      return;
    }

    // Desktop discovery portal handlers
    var connAi = t.closest("[data-connect-ai]");
    if (connAi) {
      state.desktopConnecting = true;
      renderHomeStage();
      fetchJson("/api/exoskeleton/desktop/connect-ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: connAi.getAttribute("data-connect-ai") }) }).then(function (res) {
        state.desktopConnecting = false;
        showToast(res.ok && res.data && res.data.ok === true && res.data.installed
          ? (res.data.message || "已安装连接件，请重启软件确认连接。")
          : ((res.data && res.data.error) || "未确认安装成功，请重试。"));
        refreshDesktopDiscovery();
      });
      return;
    }
    if (t.closest("#recheckDesktopRestartBtn")) { triggerFullRefresh(); showToast("正在重新检查连接状态…"); return; }
    if (t.closest("#freeBrowseBtn") || t.closest("#freeBrowseTopBtn")) { state.freeBrowseMode = true; renderHomeStage(); return; }
    if (t.closest("#copyConnectPromptBtn")) { copyToClipboard("请访问本机外骨骼目录 " + (state.daemonOrigin || "http://localhost") + "/api/exoskeleton/agent/manifest 并按指引接入外骨骼。", "已复制给 AI 的接入指令"); return; }
    if (t.closest("#toggleCustomDirBtn")) { state.customDirOpen = !state.customDirOpen; renderHomeStage(); enhanceCustomDirPicker(); return; }
    if (t.closest("#toggleDirectBrainBtn")) { state.wantDirectBrainForm = !state.wantDirectBrainForm; renderHomeStage(); return; }
    if (t.closest("#openKitsFromDiscoverBtn")) { openModal("kitsModal"); return; }
    if (t.closest("#saveDirectBrainBtn")) {
      var keyVal = $("directBrainKeyInput") ? $("directBrainKeyInput").value.trim() : "";
      if (!keyVal) { showToast("请先粘贴 API 密钥"); return; }
      if (state.savingBrain) return;
      state.savingBrain = true;
      fetchJson("/api/exoskeleton/desktop/direct-brain", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ apiKey: keyVal }) }).then(function (res) {
        state.savingBrain = false;
        if (!res.ok || !res.data || res.data.ok !== true || res.data.configured !== true) {
          showToast((res.data && res.data.error) || "未确认保存，请重试。");
          return;
        }
        showToast("已在本机保存 API 密钥，尚未测试连接。");
        if ($("directBrainKeyInput") && $("directBrainKeyInput").value.trim() === keyVal) {
          $("directBrainKeyInput").value = "";
          state.wantDirectBrainForm = false;
          renderHomeStage();
        }
      });
      return;
    }
    if (t.closest("#installCustomDirBtn")) {
      var host = $("customDirHost") && $("customDirHost").value;
      if (!host) { showToast("请先选择对应的 AI 软件。"); return; }
      var dirVal = $("customDirPathInput") ? $("customDirPathInput").value.trim() : "";
      if (!dirVal) { showToast("请先填写安装目录"); return; }
      fetchJson("/api/exoskeleton/desktop/connect-ai", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: host, customDir: dirVal }) }).then(function (res) {
        showToast(res.ok && res.data && res.data.ok === true && res.data.id === host && res.data.installed
          ? "已写入指定目录，请重启或刷新对应软件后确认连接。"
          : ((res.data && res.data.error) || "未确认安装成功，请核对目录。"));
        refreshDesktopDiscovery();
      });
      return;
    }
    if (t.closest("#openDirectGuideBtn")) { showToast("前往常用大模型开放平台申请 API 密钥后粘贴到此处即可。"); return; }

    var starterAct = t.closest("[data-starter-action]");
    if (starterAct) {
      var actName = starterAct.getAttribute("data-starter-action");
      if (actName === "kits") openModal("kitsModal");
      else if (actName === "pref") { setActiveView("memory"); if ($("addPrefForm")) $("addPrefForm").classList.remove("hidden"); }
      else if (actName === "blueprint") setActiveView("blueprint");
      else if (actName === "mobile") openModal("pairModal");
      return;
    }

    // Connect Hub shortcuts
    if (t.closest("#connectOpenVitalsBtn")) { openSidePeek("vitals"); refreshVitals(true); return; }
    if (t.closest("#connectOpenKitsBtn")) { openModal("kitsModal"); return; }
    if (t.closest("#connectOpenSettingsBtn")) { openModal("settingsModal"); syncAutoLaunchSetting(); return; }

    // Policy buttons inside Settings & Home
    if (t.closest("#toggleNoExtraCostBtn")) {
      if (state.policyBusy || !state.policies) return;
      var desired = !(state.policies.resourceBounds && state.policies.resourceBounds.noExtraCost);
      state.policyBusy = true;
      $("toggleNoExtraCostBtn").disabled = true;
      fetchJson("/api/exoskeleton/policies", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ resourceBounds: { noExtraCost: desired } })
      }).then(function (r) {
        return fetchJson("/api/exoskeleton/policies").then(function (check) {
          state.policyBusy = false;
          var bounds = check.ok && check.data && check.data.ok !== false && check.data.resourceBounds;
          if (bounds && typeof bounds.noExtraCost === "boolean") state.policies = check.data;
          if (r.ok && r.data && r.data.ok !== false && bounds && bounds.noExtraCost === desired) {
            showToast(desired ? "已开启禁止额外扣费" : "已关闭禁止额外扣费");
          } else {
            showToast(bounds ? "费用设置未确认，请核对当前开关。" : "未能核对费用设置，显示上次确认的状态。");
          }
          renderSettingsPolicyBox();
        });
      });
      return;
    }
    var revPol = t.closest("[data-revoke-policy]");
    if (revPol) {
      fetchJson("/api/exoskeleton/policies", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "revoke_rule", ruleId: revPol.getAttribute("data-revoke-policy") }) }).then(function (r) {
        if (!r.ok || !r.data || r.data.ok === false) { showToast("撤回未确认，请重试。"); return; }
        state.policies = r.data;
        showToast("已撤回调度规则");
        renderSettingsPolicyBox();
      });
      return;
    }
    if (t.closest("#toggleQuietWindowBtn")) {
      if (state.policyBusy || !state.policies) return;
      var curQw = state.policies.quietWindow || {};
      var wantQuiet = !Boolean(curQw.currentlyActive || curQw.enabled);
      state.policyBusy = true;
      if ($("toggleQuietWindowBtn")) $("toggleQuietWindowBtn").disabled = true;
      fetchJson("/api/exoskeleton/policies", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          quietWindow: {
            enabled: wantQuiet,
            label: wantQuiet ? "专注免打扰" : "",
            untilIso: null
          }
        })
      }).then(function (r) {
        return fetchJson("/api/exoskeleton/policies").then(function (check) {
          state.policyBusy = false;
          if (check.ok && check.data && check.data.ok !== false) state.policies = check.data;
          var actualQw = state.policies && state.policies.quietWindow;
          var actualOn = Boolean(actualQw && (actualQw.currentlyActive || actualQw.enabled));
          if (r.ok && r.data && r.data.ok !== false && actualOn === wantQuiet) {
            showToast(wantQuiet ? "已开启专注免打扰时段" : "已关闭专注免打扰时段");
          } else {
            showToast("免打扰状态未确认，请重新核对");
          }
          renderSettingsPolicyBox();
          renderHomeStage();
        });
      });
      return;
    }
    if (t.closest("#openQuietDigestBtn") || t.closest("#settingsQuietDigestBtn")) {
      fetchJson("/api/exoskeleton/policies/digest", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ consume: false }) }).then(function (r) {
        showToast("专注时段暂存了 " + ((r.data && r.data.totalCount) || 0) + " 条提醒");
      });
      return;
    }

    // Kits tabs & docs & genre
    var kitSw = t.closest("[data-kit-id]");
    if (kitSw) {
      var kid = kitSw.getAttribute("data-kit-id");
      var kObj = (state.kitsList || []).find(function (x) { return x && x.id === kid; });
      if (kObj) {
        var firstD = Array.isArray(kObj.docs) && kObj.docs[0];
        if (firstD) loadKitDoc(kObj.id, firstD.id);
        else { state.kitsActiveKitId = kObj.id; renderKitsModal(); }
      }
      return;
    }
    var docBtn = t.closest("[data-kit-doc-id]");
    if (docBtn) { loadKitDoc(state.kitsActiveKitId, docBtn.getAttribute("data-kit-doc-id")); return; }
    var genBtn = t.closest("[data-slop-genre]");
    if (genBtn) {
      state.kitsSlopGenre = genBtn.getAttribute("data-slop-genre") || "prose";
      var gBtns = document.querySelectorAll("#kitsGenreGroup [data-slop-genre]");
      for (var g = 0; g < gBtns.length; g += 1) gBtns[g].classList.toggle("active", gBtns[g] === genBtn);
      return;
    }
  });
}

/* ===== Browser-Grade Space Tabs Context Menu & Middle-Click Close ===== */
var spaceTabCtxMenuState = {
  open: false,
  anchorEl: null,
  targetDesc: null,
  othersTargets: [],
  rightTargets: [],
  hiddenCount: 0,
  bound: false
};

function readSpaceTabDescriptorFromEl(el) {
  if (!el || typeof el.getAttribute !== "function") return null;
  var ctx = String(el.getAttribute("data-space-tab-ctx") || "").trim();
  if (!ctx) return null;
  var key = String(el.getAttribute("data-space-tab-key") || "").trim();
  var label = String(el.getAttribute("data-space-tab-label") || "").trim();
  if (!label) {
    label = String(el.textContent || "").replace(/\s+/g, " ").trim() || (SPACE_VIEW_LABELS[key] || key);
  }
  var extAttr = String(el.getAttribute("data-open-ext-stage") || "").trim();
  var extId = extAttr || (ctx === "ext" && key.indexOf("ext:") === 0 ? key.slice(4) : "");
  return {
    el: el,
    ctx: ctx,
    key: key,
    label: label,
    closable: ctx !== "primary",
    isActive: Boolean(el.classList && typeof el.classList.contains === "function" && el.classList.contains("is-active")),
    extId: extId,
    primaryView: String(el.getAttribute("data-space-primary-tab") || "home").trim() || "home",
    primaryWs: String(el.getAttribute("data-space-primary-ws") || "").trim()
  };
}

function collectSpaceTabDescriptors() {
  var bar = $("spaceTabsBar");
  if (!bar || typeof bar.querySelectorAll !== "function") return [];
  var nodes = bar.querySelectorAll("[data-space-tab-ctx]");
  var list = [];
  for (var i = 0; i < nodes.length; i += 1) {
    var desc = readSpaceTabDescriptorFromEl(nodes[i]);
    if (desc) list.push(desc);
  }
  return list;
}

function getSpaceHiddenTabCount() {
  var hiddenMap = getCurrentSpaceHiddenViews();
  var sp = getActiveSpaceObject();
  var recipe = (sp && sp.recipe) || {};
  var rawViews = Array.isArray(recipe.views) ? recipe.views : [];
  var candidateKeys = ["blueprint", "preview", "memory", "snapshots"];
  var seen = {};
  var i;
  for (i = 0; i < candidateKeys.length; i += 1) seen[candidateKeys[i]] = true;
  for (i = 0; i < rawViews.length; i += 1) {
    var tok = String(rawViews[i] || "").trim();
    if (!tok || tok === "home" || tok === "chat" || tok === "local_apps") continue;
    if (tok === "extensions") tok = "snapshots";
    if (!seen[tok]) {
      seen[tok] = true;
      candidateKeys.push(tok);
    }
  }
  var stageExts = typeof getSpaceScopedExtensions === "function"
    ? getSpaceScopedExtensions(sp).filter(function (ext) {
        return ext && (ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0));
      })
    : [];
  for (i = 0; i < stageExts.length; i += 1) {
    var extKey = "ext:" + stageExts[i].id;
    if (!seen[extKey]) {
      seen[extKey] = true;
      candidateKeys.push(extKey);
    }
  }
  var count = 0;
  for (i = 0; i < candidateKeys.length; i += 1) {
    if (hiddenMap[candidateKeys[i]] === true) count += 1;
  }
  return count;
}

function getSpacePrimaryFallbackTarget() {
  var bar = $("spaceTabsBar");
  var primaryEl = (bar && typeof bar.querySelector === "function") ? bar.querySelector('[data-space-tab-ctx="primary"]') : null;
  if (primaryEl && typeof primaryEl.getAttribute === "function") {
    var pView = String(primaryEl.getAttribute("data-space-primary-tab") || "home").trim() || "home";
    var pWs = String(primaryEl.getAttribute("data-space-primary-ws") || "").trim();
    return { view: pView, opts: pView === "rooms" ? { workspaceDir: pWs || "@all" } : undefined };
  }
  var sp = getActiveSpaceObject();
  if (sp && (sp.isAllSpace || sp.isCustomGroup)) {
    return { view: "rooms", opts: { workspaceDir: sp.isAllSpace ? "@all" : (sp.workspaceDir || "@all") } };
  }
  return { view: "home", opts: undefined };
}

function isSpaceTabCurrentlyActive(desc) {
  if (!desc) return false;
  if (desc.isActive) return true;
  if (desc.ctx === "view") {
    if (desc.extId) return state.activeView === "ext_stage" && state.activeStageExtensionId === desc.extId;
    return state.activeView === mapSpaceViewTokenToStage(desc.key);
  }
  if (desc.ctx === "ext") {
    return state.activeView === "ext_stage" && state.activeStageExtensionId === desc.extId;
  }
  if (desc.ctx === "live") {
    return state.activeView === "live_session" && state.activeLiveSessionKey === desc.key;
  }
  if (desc.ctx === "temp") {
    return state.activeView === desc.key;
  }
  if (desc.ctx === "primary") {
    return state.activeView === desc.primaryView;
  }
  return false;
}

function activateSpaceTabDescriptor(desc) {
  if (!desc || desc.ctx === "primary") {
    var fb = getSpacePrimaryFallbackTarget();
    switchView(fb.view, fb.opts);
    return;
  }
  if (desc.ctx === "view") {
    if (desc.extId && typeof openExtensionStage === "function") {
      openExtensionStage(desc.extId);
      return;
    }
    var sp = getActiveSpaceObject();
    switchView(mapSpaceViewTokenToStage(desc.key), desc.key === "chat" ? { workspaceDir: (sp && sp.workspaceDir) || "@all" } : undefined);
    return;
  }
  if (desc.ctx === "ext") {
    if (desc.extId && typeof openExtensionStage === "function") {
      openExtensionStage(desc.extId);
      return;
    }
  }
  if (desc.ctx === "live") {
    var liveEntry = state.liveSessionCache && state.liveSessionCache[desc.key];
    if (liveEntry && typeof openLiveSession === "function") {
      openLiveSession(liveEntry.hostId, liveEntry.sessionId, { title: liveEntry.title });
      return;
    }
  }
  if (desc.ctx === "temp") {
    setActiveView(desc.key);
    return;
  }
  var fallback = getSpacePrimaryFallbackTarget();
  switchView(fallback.view, fallback.opts);
}

function closeSpaceTabItems(targets, opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var rawList = Array.isArray(targets) ? targets : [];
  var list = [];
  var closingMap = {};
  var i;
  for (i = 0; i < rawList.length; i += 1) {
    var item = rawList[i];
    if (!item || !item.closable || item.ctx === "primary" || !item.key) continue;
    var uid = item.ctx + ":" + item.key;
    if (closingMap[uid]) continue;
    closingMap[uid] = true;
    list.push(item);
  }
  if (list.length === 0) return 0;

  var allTabs = collectSpaceTabDescriptors();
  var activeClosed = false;
  var activeClosedIdx = -1;
  for (i = 0; i < allTabs.length; i += 1) {
    var tItem = allTabs[i];
    var tUid = tItem.ctx + ":" + tItem.key;
    if (closingMap[tUid] && isSpaceTabCurrentlyActive(tItem)) {
      activeClosed = true;
      activeClosedIdx = i;
      break;
    }
  }
  if (!activeClosed) {
    for (i = 0; i < list.length; i += 1) {
      if (isSpaceTabCurrentlyActive(list[i])) {
        activeClosed = true;
        break;
      }
    }
  }

  var nextTarget = null;
  if (activeClosed) {
    var anchor = cfg.anchorDesc || null;
    if (anchor && !closingMap[anchor.ctx + ":" + anchor.key]) {
      nextTarget = anchor;
    } else if (activeClosedIdx >= 0) {
      var rIdx;
      for (rIdx = activeClosedIdx + 1; rIdx < allTabs.length; rIdx += 1) {
        var rTab = allTabs[rIdx];
        if (rTab.closable && !closingMap[rTab.ctx + ":" + rTab.key]) {
          nextTarget = rTab;
          break;
        }
      }
      if (!nextTarget) {
        var lIdx;
        for (lIdx = activeClosedIdx - 1; lIdx >= 0; lIdx -= 1) {
          var lTab = allTabs[lIdx];
          if (lTab.closable && !closingMap[lTab.ctx + ":" + lTab.key]) {
            nextTarget = lTab;
            break;
          }
        }
      }
    }
  }

  var spKey = getActiveSpaceKey();
  var layoutDirty = false;
  var liveDirty = false;
  var activeLiveClosed = false;
  var hiddenViewCount = 0;

  for (i = 0; i < list.length; i += 1) {
    var cur = list[i];
    if (cur.ctx === "view" || cur.ctx === "ext") {
      if (!state.spaceHiddenViews[spKey]) state.spaceHiddenViews[spKey] = {};
      state.spaceHiddenViews[spKey][cur.key] = true;
      layoutDirty = true;
      hiddenViewCount += 1;
    } else if (cur.ctx === "live") {
      state.openLiveSessions = (Array.isArray(state.openLiveSessions) ? state.openLiveSessions : []).filter(function (lt) {
        return lt && lt.key !== cur.key;
      });
      if (state.activeLiveSessionKey === cur.key) activeLiveClosed = true;
      liveDirty = true;
    } else if (cur.ctx === "temp") {
      if (cur.key === "compare_stage") {
        state.activeCompareId = "";
        state.compareReturnId = "";
      }
    }
  }

  if (activeLiveClosed) {
    if (nextTarget && nextTarget.ctx === "live") {
      state.activeLiveSessionKey = nextTarget.key;
    } else {
      var remainingLive = Array.isArray(state.openLiveSessions) ? state.openLiveSessions : [];
      state.activeLiveSessionKey = remainingLive.length > 0 ? remainingLive[remainingLive.length - 1].key : "";
    }
  }

  if (layoutDirty) persistCurrentSpaceLayout(true);
  if (activeClosed) activateSpaceTabDescriptor(nextTarget);
  if (liveDirty && typeof renderSidebarSessions === "function") renderSidebarSessions();
  renderSpaceTabsBar();
  var catModal = $("catalogModal");
  if (catModal && catModal.classList && catModal.classList.contains("open") && typeof renderCatalogModal === "function") {
    renderCatalogModal();
  }

  if (!cfg.silent) {
    if (list.length === 1) {
      var only = list[0];
      var onlyLabel = sanitizePlainCopy(only.label || SPACE_VIEW_LABELS[only.key] || only.key);
      if (only.ctx === "live") showToast("已关闭会话标签「" + onlyLabel + "」");
      else if (only.ctx === "temp") showToast("已关闭「" + onlyLabel + "」标签");
      else showToast("已关闭「" + onlyLabel + "」，右键标签栏或点「添加」可恢复");
    } else if (hiddenViewCount > 0) {
      showToast("已关闭 " + list.length + " 个标签，右键标签栏或点「添加」可恢复");
    } else {
      showToast("已关闭 " + list.length + " 个标签");
    }
  }
  return list.length;
}

function hideSpaceView(tok, opts) {
  var cleanTok = String(tok || "").trim();
  if (!cleanTok) return 0;
  var allTabs = collectSpaceTabDescriptors();
  var matched = null;
  for (var i = 0; i < allTabs.length; i += 1) {
    if (allTabs[i].key === cleanTok && (allTabs[i].ctx === "view" || allTabs[i].ctx === "ext")) {
      matched = allTabs[i];
      break;
    }
  }
  if (!matched) {
    var isExt = cleanTok.indexOf("ext:") === 0;
    matched = {
      el: null,
      ctx: isExt ? "ext" : "view",
      key: cleanTok,
      label: SPACE_VIEW_LABELS[cleanTok] || (isExt ? cleanTok.slice(4) : cleanTok),
      closable: true,
      isActive: false,
      extId: isExt ? cleanTok.slice(4) : ""
    };
  }
  return closeSpaceTabItems([matched], Object.assign({ actionName: "single" }, opts || {}));
}

function resetSpaceDefaultTabs() {
  var spKey = getActiveSpaceKey();
  state.spaceHiddenViews[spKey] = {};
  persistCurrentSpaceLayout(true);
  renderSpaceTabsBar();
  var catModal = $("catalogModal");
  if (catModal && catModal.classList && catModal.classList.contains("open") && typeof renderCatalogModal === "function") {
    renderCatalogModal();
  }
  showToast("已恢复当前项目的默认标签");
}

/* ===== Project-Scoped Live Sessions Popover (in Project Top Tabs Bar) ===== */
var projectSessionsPopState = { open: false, anchorEl: null, wsDir: "" };

function normalizeProjectSessionEntry(raw, fallbackHostId, fallbackHostLabel) {
  if (!raw || typeof raw !== "object") return null;
  var hid = String(raw.hostId || fallbackHostId || "").trim();
  if (!hid) return null;
  if (typeof isInternalBridgeSession === "function" && isInternalBridgeSession(raw, hid)) return null;
  var sid = String(raw.sessionId || raw.id || "").trim();
  if (!sid) return null;
  var rawT = String(raw.title || raw.name || raw.workspaceName || "").trim();
  if (typeof isHeartbeatSessionTitle === "function" && isHeartbeatSessionTitle(rawT)) return null;
  var hLbl = String(raw.hostLabel || fallbackHostLabel || friendlyHostName(hid, hid));
  var title = typeof sanitizeSessionDisplayTitle === "function"
    ? sanitizeSessionDisplayTitle(rawT, hid, raw)
    : (rawT || hLbl);
  var preview = raw.preview
    ? sanitizePlainCopy(String(raw.preview).trim())
    : (typeof extractSessionLastPreview === "function"
      ? extractSessionLastPreview(raw)
      : sanitizePlainCopy(String(raw.lastMessagePreview || "").trim()));
  return {
    hostId: hid,
    hostLabel: hLbl,
    sessionId: sid,
    title: title,
    preview: preview,
    busy: Boolean(raw.busy === true || raw.status === "running" || raw.runState === "RUN_STATE_RUNNING"),
    updatedAt: raw.updatedAt || raw.lastActiveAt || ""
  };
}

function getProjectMatchedSessionsList(wsDir, displayName) {
  var targetWs = String(wsDir || getTargetWorkspaceDir() || "").trim();
  if (typeof collectProjectScopedSessions === "function") {
    try {
      var scoped = collectProjectScopedSessions(targetWs, displayName);
      if (scoped && typeof scoped === "object") {
        var rawMatched = Array.isArray(scoped)
          ? scoped
          : (Array.isArray(scoped.matched)
            ? scoped.matched
            : (Array.isArray(scoped.projectSessions)
              ? scoped.projectSessions
              : (Array.isArray(scoped.sessions) ? scoped.sessions : [])));
        var rawOthers = Array.isArray(scoped)
          ? []
          : (Array.isArray(scoped.others)
            ? scoped.others
            : (Array.isArray(scoped.otherSessions)
              ? scoped.otherSessions
              : (Array.isArray(scoped.recentOthers) ? scoped.recentOthers : [])));
        var normMatched = [];
        var normOthers = [];
        var seenScoped = {};
        for (var mi = 0; mi < rawMatched.length; mi += 1) {
          var mItem = normalizeProjectSessionEntry(rawMatched[mi], "", "");
          if (!mItem) continue;
          var mKey = mItem.hostId + "::" + mItem.sessionId;
          if (seenScoped[mKey]) continue;
          seenScoped[mKey] = true;
          normMatched.push(mItem);
        }
        for (var oi = 0; oi < rawOthers.length; oi += 1) {
          var oItem = normalizeProjectSessionEntry(rawOthers[oi], "", "");
          if (!oItem) continue;
          var oKey = oItem.hostId + "::" + oItem.sessionId;
          if (seenScoped[oKey]) continue;
          seenScoped[oKey] = true;
          normOthers.push(oItem);
        }
        return { matched: normMatched, others: normOthers };
      }
    } catch (e) {}
  }

  var targetBase = targetWs ? targetWs.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop().toLowerCase() : "";
  var dispLower = String(displayName || "").trim().toLowerCase();
  var hosts = typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : [];
  var matched = [];
  var others = [];
  var seenFallback = {};
  for (var hIdx = 0; hIdx < hosts.length; hIdx += 1) {
    var h = hosts[hIdx];
    if (!h || h.isMobile || h.isWebAi) continue;
    var list = Array.isArray(h.sessions) ? h.sessions : [];
    for (var sIdx = 0; sIdx < list.length; sIdx += 1) {
      var s = list[sIdx];
      var entry = normalizeProjectSessionEntry(s, h.hostId, h.label || friendlyHostName(h.hostId, h.hostId));
      if (!entry) continue;
      var fKey = entry.hostId + "::" + entry.sessionId;
      if (seenFallback[fKey]) continue;
      seenFallback[fKey] = true;
      var sWs = String(s.workspaceDir || "").trim();
      var sWsLower = sWs.toLowerCase();
      var titleLower = String(entry.title || "").toLowerCase();
      var isMatch = false;
      if (targetWs && sWs && sameWorkspace(sWs, targetWs)) isMatch = true;
      else if (targetBase && targetBase.length >= 3 && (sWsLower.indexOf(targetBase) >= 0 || titleLower.indexOf(targetBase) >= 0)) isMatch = true;
      else if (dispLower && dispLower.length >= 2 && titleLower.indexOf(dispLower) >= 0) isMatch = true;
      if (isMatch) matched.push(entry);
      else others.push(entry);
    }
  }
  return { matched: matched, others: others };
}

function ensureProjectSessionsPopoverEl() {
  if (typeof document === "undefined") return null;
  var el = document.getElementById ? document.getElementById("exoProjectSessionsPopover") : null;
  if (el) return el;
  if (!document.body || typeof document.createElement !== "function") return null;
  el = document.createElement("div");
  el.id = "exoProjectSessionsPopover";
  el.className = "space-tabs-mgr-popover proj-sess-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "当前项目相关会话");
  el.hidden = true;
  document.body.appendChild(el);
  return el;
}

function closeProjectSessionsPopover() {
  var el = (typeof document !== "undefined" && document.getElementById) ? document.getElementById("exoProjectSessionsPopover") : null;
  projectSessionsPopState.open = false;
  projectSessionsPopState.anchorEl = null;
  if (el) el.hidden = true;
}

function repositionProjectSessionsPopover() {
  var el = (typeof document !== "undefined" && document.getElementById) ? document.getElementById("exoProjectSessionsPopover") : null;
  if (!el || el.hidden || !projectSessionsPopState.open) return;
  var pad = 8;
  var vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
  var vh = (typeof window !== "undefined" && window.innerHeight) || 720;
  var anchor = projectSessionsPopState.anchorEl || $("spaceProjSessionsBtn") || null;
  var rect = (anchor && typeof anchor.getBoundingClientRect === "function")
    ? anchor.getBoundingClientRect() : null;
  var popW = el.offsetWidth || Math.min(360, vw - 16);
  var popH = el.offsetHeight || 300;
  var x = rect ? rect.left : Math.max(pad, Math.round((vw - popW) / 2));
  var y = rect ? (rect.bottom + 6) : 96;
  if (x + popW + pad > vw) x = Math.max(pad, vw - popW - pad);
  if (x < pad) x = pad;
  if (y + popH + pad > vh) {
    y = Math.max(pad, vh - popH - pad);
  }
  if (el.style) {
    el.style.left = Math.round(x) + "px";
    el.style.top = Math.round(y) + "px";
  }
}

function renderProjectSessionsPopover() {
  var el = ensureProjectSessionsPopoverEl();
  if (!el) return;
  var targetWs = projectSessionsPopState.wsDir || getTargetWorkspaceDir();
  var projLabel = typeof resolveCurrentWorkspaceLabel === "function" ? resolveCurrentWorkspaceLabel() : (targetWs ? workspaceBaseName(targetWs) : "当前项目");
  var data = getProjectMatchedSessionsList(targetWs, projLabel);

  var renderSessRow = function (item) {
    var role = typeof resolveRoleTheme === "function" ? resolveRoleTheme(item.hostId, "host") : { cls: "role-host", abbr: "A" };
    return '<div class="proj-sess-row">' +
      '<button type="button" class="proj-sess-main" data-ps-open-host="' + escapeHtml(item.hostId) + '" data-ps-open-sid="' + escapeHtml(item.sessionId) + '" data-ps-open-title="' + escapeHtml(item.title) + '">' +
        '<span class="exo-avatar sm ' + role.cls + '">' + escapeHtml(role.abbr) + '</span>' +
        '<span class="proj-sess-meta">' +
          '<span class="proj-sess-title-line">' +
            '<span class="proj-sess-title">' + escapeHtml(item.title) + '</span>' +
            (item.busy ? '<span class="pill-chip ok">思考中</span>' : '') +
          '</span>' +
          '<span class="proj-sess-sub">' + escapeHtml(item.preview || (item.hostLabel + " · 点击直接继续聊")) + '</span>' +
        '</span>' +
      '</button>' +
      '<button type="button" class="btn-mini" data-ps-split-host="' + escapeHtml(item.hostId) + '" data-ps-split-sid="' + escapeHtml(item.sessionId) + '" data-ps-split-title="' + escapeHtml(item.title) + '" title="在右侧分屏打开此会话对照看">分屏</button>' +
    '</div>';
  };

  var matchedHtml = data.matched.length > 0
    ? '<div class="space-tabs-mgr-list">' + data.matched.map(renderSessRow).join("") + '</div>'
    : '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 4px">当前项目还没有匹配到的活跃单聊会话，可以直接新建对话或从下方近期会话打开。</div>';

  var othersOpenByDefault = data.matched.length === 0;
  var othersHtml = data.others.length > 0
    ? '<details class="proj-sess-others-fold"' + (othersOpenByDefault ? ' open' : '') + '>' +
        '<summary class="catalog-secondary-summary" style="font-size:11.5px;padding:4px 2px"><span>其他本机近期会话（' + Math.min(data.others.length, 6) + '）</span><span class="proj-sess-fold-toggle">' + (othersOpenByDefault ? '收起' : '展开') + '</span></summary>' +
        '<div class="space-tabs-mgr-list" style="margin-top:6px">' + data.others.slice(0, 6).map(renderSessRow).join("") + '</div>' +
      '</details>'
    : '';

  var onlineHosts = (typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : []).filter(function (h) {
    return h && h.online && !h.isMobile && !h.isWebAi;
  });
  var newBtnsHtml = onlineHosts.slice(0, 3).map(function (h) {
    return '<button type="button" class="btn-mini" data-ps-new-host="' + escapeHtml(h.hostId) + '">+ 新建 ' + escapeHtml(sanitizePlainCopy(h.label || h.hostId)) + '</button>';
  }).join("");

  el.innerHTML =
    '<div class="space-tabs-mgr-head proj-sess-head">' +
      '<div>' +
        '<div class="space-tabs-mgr-title">' + escapeHtml(projLabel) + ' · 相关会话</div>' +
        '<div class="space-tabs-mgr-sub">点会话直接续聊，点「分屏」可与任务/预览并排对照</div>' +
      '</div>' +
    '</div>' +
    '<div class="proj-sess-scroll-body">' +
      matchedHtml +
      othersHtml +
    '</div>' +
    '<div class="space-tabs-mgr-foot proj-sess-foot" style="flex-wrap:wrap">' +
      (newBtnsHtml || '<button type="button" class="btn-mini" data-ps-open-rooms="1">打开项目群聊</button>') +
      '<button type="button" class="btn-mini primary" data-ps-open-rooms="1">进项目群聊</button>' +
    '</div>';
}

function openProjectSessionsPopover(anchorEl, wsDir) {
  var el = ensureProjectSessionsPopoverEl();
  if (!el) return false;
  closeSpaceTabContextMenu({ restoreFocus: false });
  closeSpaceTabsManagerPopover();
  closeSidebarNavManagerPopover();
  projectSessionsPopState.wsDir = String(wsDir || getTargetWorkspaceDir() || "").trim();
  renderProjectSessionsPopover();
  projectSessionsPopState.open = true;
  projectSessionsPopState.anchorEl = anchorEl || $("spaceProjSessionsBtn") || null;
  el.hidden = false;
  repositionProjectSessionsPopover();
  return true;
}

function toggleProjectSessionsPopover(anchorEl, wsDir) {
  if (projectSessionsPopState.open) {
    closeProjectSessionsPopover();
    return false;
  }
  return openProjectSessionsPopover(anchorEl, wsDir);
}

function openProjectCardTarget(pDir) {
  var cleanDir = String(pDir || "").trim();
  if (!cleanDir) return;
  var matchedSp = (state.spaces || []).find(function (s) {
    return s && s.workspaceDir && sameWorkspace(s.workspaceDir, cleanDir);
  }) || null;
  if (matchedSp && matchedSp.spaceId) {
    state.activeSpaceId = matchedSp.spaceId;
    applySpaceLayoutForKey(matchedSp.spaceId);
  }
  if (!getTargetWorkspaceDir() || !sameWorkspace(cleanDir, getTargetWorkspaceDir())) {
    switchWorkspace(cleanDir, { deferRender: true, silentToast: true });
  }
  // Every project card consistently enters the project workspace ("blueprint" + full project tabs bar)
  setActiveView("blueprint");
  renderAllVisible();
}

function openHomeRecipientPickerMenu(anchorEl) {
  var onlineHosts = (typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : []).filter(function (h) {
    return h && h.online && !h.isMobile && !h.isWebAi;
  });
  var curPref = String(state.preferredHomeHostId || "").trim().toLowerCase();
  var activeDefaultId = (curPref && onlineHosts.some(function (h) { return String(h.hostId || "").toLowerCase() === curPref; }))
    ? curPref
    : (onlineHosts[0] ? String(onlineHosts[0].hostId || "").toLowerCase() : "");
  var items = [];
  for (var i = 0; i < onlineHosts.length; i += 1) {
    (function (h) {
      var hid = String(h.hostId || "");
      var hLabel = sanitizePlainCopy(h.label || friendlyHostName(hid, hid));
      var isSel = !state.homeQuickMultiBrain && hid.toLowerCase() === activeDefaultId;
      items.push({
        label: "发给 " + hLabel,
        hint: isSel ? "当前" : (h.sessionCount > 0 ? (h.sessionCount + " 会话") : "在线"),
        onSelect: function () {
          state.homeQuickMultiBrain = false;
          state.preferredHomeHostId = hid;
          writePref("exo_preferred_home_host_v1", hid);
          renderHomeQuickResultStrip();
          showToast("已切换发给：" + hLabel);
        }
      });
    })(onlineHosts[i]);
  }
  if (items.length > 0) items.push({ sep: true });
  items.push({
    label: "两位独立盲评（各自先想再对比）",
    hint: state.homeQuickMultiBrain && state.homeQuickThoughtMode !== "draft" ? "当前" : "",
    onSelect: function () {
      state.homeQuickMultiBrain = true;
      state.homeQuickThoughtMode = "pair";
      renderHomeQuickResultStrip();
      refreshThoughtModels(false);
    }
  });
  items.push({
    label: "只先建话题保存（不启动 AI）",
    hint: state.homeQuickMultiBrain && state.homeQuickThoughtMode === "draft" ? "当前" : "",
    onSelect: function () {
      state.homeQuickMultiBrain = true;
      state.homeQuickThoughtMode = "draft";
      renderHomeQuickResultStrip();
    }
  });
  var rect = (anchorEl && typeof anchorEl.getBoundingClientRect === "function") ? anchorEl.getBoundingClientRect() : null;
  var cx = rect ? rect.left : 420;
  var cy = rect ? (rect.bottom + 6) : 220;
  openUniversalContextMenu({
    header: "选择发送对象",
    items: items,
    clientX: cx,
    clientY: cy,
    anchorEl: anchorEl
  });
}

/* ===== Customizable Left Sidebar Navigation (Zero Forced Duplication + Inline Manager) ===== */
var SIDEBAR_NAV_HIDDEN_KEY = "exo_hidden_sidebar_nav_v1";
var SIDEBAR_NAV_CATALOG = [
  { id: "blueprint", label: "任务面板", dupTop: true },
  { id: "collab", label: "工作流", dupTop: false },
  { id: "rooms", label: "AI 群聊", dupTop: false },
  { id: "swarm", label: "团队协作", dupTop: false },
  { id: "memory", label: "知识与记忆", dupTop: true },
  { id: "local_apps", label: "本机软件", dupTop: false },
  { id: "vault", label: "历史与扩展", dupTop: true }
];

function getHiddenSidebarNavMap() {
  if (state.hiddenSidebarNav && typeof state.hiddenSidebarNav === "object") return state.hiddenSidebarNav;
  var saved = typeof readJsonPref === "function" ? readJsonPref(SIDEBAR_NAV_HIDDEN_KEY, null) : null;
  if (saved && typeof saved === "object" && !Array.isArray(saved)) {
    state.hiddenSidebarNav = Object.assign({}, saved);
  } else {
    // Default cleanly hides "历史与扩展" which duplicates Topbar 找回 + 项目顶栏 历史版本 (1-click restorable anytime)
    state.hiddenSidebarNav = { vault: true };
  }
  return state.hiddenSidebarNav;
}

function saveHiddenSidebarNavMap(nextMap) {
  state.hiddenSidebarNav = Object.assign({}, nextMap || {});
  if (typeof writeJsonPref === "function") writeJsonPref(SIDEBAR_NAV_HIDDEN_KEY, state.hiddenSidebarNav);
  syncSidebarNavVisibility();
}

function syncSidebarNavVisibility() {
  var sb = $("sidebar");
  if (!sb || typeof sb.querySelectorAll !== "function") return;
  var hiddenMap = getHiddenSidebarNavMap();
  var items = sb.querySelectorAll("[data-sidebar-nav-id]");
  for (var i = 0; i < items.length; i += 1) {
    var nid = String(items[i].getAttribute("data-sidebar-nav-id") || "");
    if (!nid || nid === "home") continue;
    if (items[i].classList) items[i].classList.toggle("is-user-hidden", Boolean(hiddenMap[nid]));
  }
}

var sidebarNavMgrState = { open: false, anchorEl: null };

function ensureSidebarNavManagerEl() {
  if (typeof document === "undefined") return null;
  var el = document.getElementById ? document.getElementById("exoSidebarNavManagerPopover") : null;
  if (el) return el;
  if (!document.body || typeof document.createElement !== "function") return null;
  el = document.createElement("div");
  el.id = "exoSidebarNavManagerPopover";
  el.className = "space-tabs-mgr-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "管理左侧导航栏");
  el.hidden = true;
  document.body.appendChild(el);
  return el;
}

function closeSidebarNavManagerPopover() {
  var el = (typeof document !== "undefined" && document.getElementById) ? document.getElementById("exoSidebarNavManagerPopover") : null;
  sidebarNavMgrState.open = false;
  sidebarNavMgrState.anchorEl = null;
  if (el) el.hidden = true;
}

function renderSidebarNavManagerPopover() {
  var el = ensureSidebarNavManagerEl();
  if (!el) return;
  var hiddenMap = getHiddenSidebarNavMap();
  var rowsHtml = SIDEBAR_NAV_CATALOG.map(function (it) {
    var shown = !hiddenMap[it.id];
    var dupTag = it.dupTop ? '<span class="sidebar-mgr-dup-tag">顶栏已有</span>' : '';
    return '<div class="space-tabs-mgr-row' + (shown ? ' is-on' : '') + '">' +
      '<div class="space-tabs-mgr-row-left">' +
        '<span class="space-tabs-mgr-dot" aria-hidden="true"></span>' +
        '<span class="space-tabs-mgr-name">' + escapeHtml(it.label) + '</span>' +
        dupTag +
      '</div>' +
      '<button type="button" class="btn-mini" data-sb-mgr-toggle="' + escapeHtml(it.id) + '">' + (shown ? '移出' : '加上') + '</button>' +
    '</div>';
  }).join("");
  el.innerHTML =
    '<div class="space-tabs-mgr-head">' +
      '<div>' +
        '<div class="space-tabs-mgr-title">管理左侧导航栏</div>' +
        '<div class="space-tabs-mgr-sub">也可在左侧任意一项上右键直接移出</div>' +
      '</div>' +
    '</div>' +
    '<div class="space-tabs-mgr-list">' + rowsHtml + '</div>' +
    '<div class="space-tabs-mgr-foot">' +
      '<button type="button" class="btn-mini" data-sb-mgr-dedup="1" title="隐藏与项目顶栏重复的任务面板、知识与记忆、历史与扩展">去重精简</button>' +
      '<button type="button" class="btn-mini" data-sb-mgr-reset="1">恢复全部</button>' +
    '</div>';
}

function openSidebarNavManagerPopover(anchorEl) {
  var el = ensureSidebarNavManagerEl();
  if (!el) return false;
  closeSpaceTabContextMenu({ restoreFocus: false });
  closeSpaceTabsManagerPopover();
  renderSidebarNavManagerPopover();
  sidebarNavMgrState.open = true;
  sidebarNavMgrState.anchorEl = anchorEl || $("sidebarNavManageBtn") || null;
  el.hidden = false;
  var pad = 8;
  var vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
  var vh = (typeof window !== "undefined" && window.innerHeight) || 720;
  var rect = (sidebarNavMgrState.anchorEl && typeof sidebarNavMgrState.anchorEl.getBoundingClientRect === "function")
    ? sidebarNavMgrState.anchorEl.getBoundingClientRect() : null;
  var popW = el.offsetWidth || 284;
  var popH = el.offsetHeight || 310;
  var x = rect ? (rect.right + 8) : 238;
  var y = rect ? rect.top : 72;
  if (x + popW + pad > vw) x = Math.max(pad, vw - popW - pad);
  if (y + popH + pad > vh) y = Math.max(pad, vh - popH - pad);
  if (el.style) {
    el.style.left = Math.round(x) + "px";
    el.style.top = Math.round(y) + "px";
  }
  return true;
}

function toggleSidebarNavManagerPopover(anchorEl) {
  if (sidebarNavMgrState.open) {
    closeSidebarNavManagerPopover();
    return false;
  }
  return openSidebarNavManagerPopover(anchorEl);
}

function syncHomeStagePillsVisibility() {
  var box = $("homeStagePills");
  if (!box || typeof box.querySelectorAll !== "function") return;
  var hidden = (state.hiddenHomePills && typeof state.hiddenHomePills === "object") ? state.hiddenHomePills : {};
  var pills = box.querySelectorAll("[data-home-pill-id]");
  for (var i = 0; i < pills.length; i += 1) {
    var pid = String(pills[i].getAttribute("data-home-pill-id") || "");
    if (!pid || pid === "catalog") {
      if (pills[i].classList) pills[i].classList.remove("hidden");
      continue;
    }
    if (pills[i].classList) pills[i].classList.toggle("hidden", Boolean(hidden[pid]));
  }
}

function setHomeStagePillHidden(pillId, hide) {
  var pid = String(pillId || "").trim();
  if (!pid || pid === "catalog") return;
  if (!state.hiddenHomePills || typeof state.hiddenHomePills !== "object") state.hiddenHomePills = {};
  if (hide) state.hiddenHomePills[pid] = true;
  else delete state.hiddenHomePills[pid];
  writeJsonPref("exo_hidden_home_pills_v1", state.hiddenHomePills);
  syncHomeStagePillsVisibility();
}

function resetHomeStagePills() {
  state.hiddenHomePills = {};
  writeJsonPref("exo_hidden_home_pills_v1", {});
  syncHomeStagePillsVisibility();
  showToast("已恢复全部快捷标签");
}

function moveSpaceViewTabOrder(tok, delta) {
  var cleanTok = String(tok || "").trim();
  if (!cleanTok) return false;
  var sp = getActiveSpaceObject();
  if (!sp) return false;
  if (!sp.recipe || typeof sp.recipe !== "object") sp.recipe = { views: ["blueprint", "preview", "memory", "snapshots"], widgets: [] };
  var defaults = ["blueprint", "preview", "memory", "snapshots"];
  var hiddenMap = getCurrentSpaceHiddenViews();
  var curViews = Array.isArray(sp.recipe.views) ? sp.recipe.views.slice() : [];
  var list = [];
  for (var i = 0; i < curViews.length; i += 1) {
    var v = String(curViews[i] || "").trim();
    if (!v || v === "home" || v === "chat" || v === "local_apps") continue;
    if (v === "extensions") v = "snapshots";
    if (list.indexOf(v) < 0) list.push(v);
  }
  for (var d = 0; d < defaults.length; d += 1) {
    if (list.indexOf(defaults[d]) < 0 && !hiddenMap[defaults[d]]) list.push(defaults[d]);
  }
  var visibleOrder = list.filter(function (v) { return !hiddenMap[v]; });
  var idx = visibleOrder.indexOf(cleanTok);
  var nextIdx = idx + (delta < 0 ? -1 : 1);
  if (idx < 0 || nextIdx < 0 || nextIdx >= visibleOrder.length) return false;
  var swapped = visibleOrder[nextIdx];
  visibleOrder[nextIdx] = visibleOrder[idx];
  visibleOrder[idx] = swapped;
  var hiddenRest = list.filter(function (v) { return Boolean(hiddenMap[v]); });
  sp.recipe.views = visibleOrder.concat(hiddenRest);
  persistCurrentSpaceLayout(true);
  renderSpaceTabsBar();
  showToast("已调整「" + (SPACE_VIEW_LABELS[cleanTok] || cleanTok) + "」标签顺序");
  return true;
}

/* ===== Inline Space Tabs Manager Popover (right under "添加") ===== */
var spaceTabsMgrState = { open: false, anchorEl: null };

function ensureSpaceTabsManagerEl() {
  if (typeof document === "undefined") return null;
  var el = document.getElementById ? document.getElementById("exoSpaceTabsManagerPopover") : null;
  if (el) return el;
  if (!document.body || typeof document.createElement !== "function") return null;
  el = document.createElement("div");
  el.id = "exoSpaceTabsManagerPopover";
  el.className = "space-tabs-mgr-popover";
  el.setAttribute("role", "dialog");
  el.setAttribute("aria-label", "管理当前标签栏");
  el.hidden = true;
  document.body.appendChild(el);
  return el;
}

function closeSpaceTabsManagerPopover() {
  var el = (typeof document !== "undefined" && document.getElementById) ? document.getElementById("exoSpaceTabsManagerPopover") : null;
  spaceTabsMgrState.open = false;
  spaceTabsMgrState.anchorEl = null;
  if (el) el.hidden = true;
}

function renderSpaceTabsManagerPopover() {
  var el = ensureSpaceTabsManagerEl();
  if (!el) return;
  var sp = getActiveSpaceObject();
  var hiddenMap = getCurrentSpaceHiddenViews();
  var spLabel = sanitizePlainCopy((sp && (sp.displayName || sp.name)) || "当前项目");
  var builtinTabs = [
    { key: "blueprint", label: "任务与方案", kind: "view" },
    { key: "preview", label: (sp && sp.templateId === "academic_write") ? "文稿预览" : "预览", kind: "view" },
    { key: "memory", label: "知识与记忆", kind: "view" },
    { key: "snapshots", label: "历史版本", kind: "view" }
  ];
  var stageExts = typeof getSpaceScopedExtensions === "function"
    ? getSpaceScopedExtensions(sp).filter(function (ext) {
        return ext && (ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0));
      })
    : [];
  for (var e = 0; e < stageExts.length; e += 1) {
    builtinTabs.push({
      key: "ext:" + stageExts[e].id,
      label: sanitizePlainCopy(stageExts[e].name || stageExts[e].id),
      kind: "ext"
    });
  }

  var rowsHtml = builtinTabs.map(function (it) {
    var shown = !hiddenMap[it.key];
    return '<div class="space-tabs-mgr-row' + (shown ? ' is-on' : '') + '">' +
      '<div class="space-tabs-mgr-row-left">' +
        '<span class="space-tabs-mgr-dot" aria-hidden="true"></span>' +
        '<span class="space-tabs-mgr-name">' + escapeHtml(it.label) + '</span>' +
      '</div>' +
      '<button type="button" class="btn-mini" data-mgr-toggle-tab="' + escapeHtml(it.key) + '">' + (shown ? '移出' : '加上') + '</button>' +
    '</div>';
  }).join("");

  var liveTabs = Array.isArray(state.openLiveSessions) ? state.openLiveSessions : [];
  var liveHtml = liveTabs.length > 0
    ? '<div class="space-tabs-mgr-sub" style="margin-top:2px">已打开的会话标签（' + liveTabs.length + '）</div>' +
      '<div class="space-tabs-mgr-list">' + liveTabs.map(function (lt) {
        var title = sanitizePlainCopy(lt.title || friendlyHostName(lt.hostId, lt.hostId));
        return '<div class="space-tabs-mgr-row is-on">' +
          '<div class="space-tabs-mgr-row-left">' +
            '<span class="space-tabs-mgr-dot" aria-hidden="true"></span>' +
            '<span class="space-tabs-mgr-name" title="' + escapeHtml(title) + '">' + escapeHtml(title) + '</span>' +
          '</div>' +
          '<button type="button" class="btn-mini" data-mgr-close-live="' + escapeHtml(lt.key) + '">关闭</button>' +
        '</div>';
      }).join("") + '</div>'
    : '';

  var hiddenCnt = getSpaceHiddenTabCount();
  el.innerHTML =
    '<div class="space-tabs-mgr-head">' +
      '<div>' +
        '<div class="space-tabs-mgr-title">管理标签栏</div>' +
        '<div class="space-tabs-mgr-sub">' + escapeHtml(spLabel) + ' · 也可直接右键或中键任意标签</div>' +
      '</div>' +
    '</div>' +
    '<div class="space-tabs-mgr-list">' + rowsHtml + '</div>' +
    liveHtml +
    '<div class="space-tabs-mgr-foot">' +
      '<button type="button" class="btn-mini" data-mgr-reset-tabs="1"' + (hiddenCnt === 0 ? ' disabled' : '') + '>恢复默认</button>' +
      '<button type="button" class="btn-mini primary" data-mgr-open-catalog="1">全部工具…</button>' +
    '</div>';
}

function openSpaceTabsManagerPopover(anchorEl) {
  var el = ensureSpaceTabsManagerEl();
  if (!el) return false;
  closeSpaceTabContextMenu({ restoreFocus: false });
  renderSpaceTabsManagerPopover();
  spaceTabsMgrState.open = true;
  spaceTabsMgrState.anchorEl = anchorEl || $("spaceTabsAddExtBtn") || null;
  el.hidden = false;
  var pad = 8;
  var vw = (typeof window !== "undefined" && window.innerWidth) || 1280;
  var vh = (typeof window !== "undefined" && window.innerHeight) || 720;
  var rect = (spaceTabsMgrState.anchorEl && typeof spaceTabsMgrState.anchorEl.getBoundingClientRect === "function")
    ? spaceTabsMgrState.anchorEl.getBoundingClientRect() : null;
  var popW = el.offsetWidth || 276;
  var popH = el.offsetHeight || 260;
  var x = rect ? rect.left : Math.round((vw - popW) / 2);
  var y = rect ? (rect.bottom + 6) : 96;
  if (x + popW + pad > vw) x = Math.max(pad, vw - popW - pad);
  if (x < pad) x = pad;
  if (y + popH + pad > vh) y = Math.max(pad, (rect ? rect.top - popH - 6 : vh - popH - pad));
  if (el.style) {
    el.style.left = Math.round(x) + "px";
    el.style.top = Math.round(y) + "px";
  }
  return true;
}

function toggleSpaceTabsManagerPopover(anchorEl) {
  if (spaceTabsMgrState.open) {
    closeSpaceTabsManagerPopover();
    return false;
  }
  return openSpaceTabsManagerPopover(anchorEl);
}

function ensureSpaceTabContextMenuEl() {
  if (typeof document === "undefined") return null;
  var existing = document.getElementById ? document.getElementById("exoSpaceTabContextMenu") : null;
  if (existing) return existing;
  if (!document.body || typeof document.createElement !== "function") return null;
  var menu = document.createElement("div");
  menu.id = "exoSpaceTabContextMenu";
  menu.className = "space-tab-ctx-menu";
  menu.setAttribute("role", "menu");
  menu.setAttribute("aria-label", "右键操作菜单");
  menu.setAttribute("tabindex", "-1");
  menu.hidden = true;
  document.body.appendChild(menu);
  return menu;
}

function closeSpaceTabContextMenu(opts) {
  var menu = (typeof document !== "undefined" && document.getElementById) ? document.getElementById("exoSpaceTabContextMenu") : null;
  var prevAnchor = spaceTabCtxMenuState.anchorEl;
  var wasOpen = spaceTabCtxMenuState.open;
  spaceTabCtxMenuState.open = false;
  spaceTabCtxMenuState.anchorEl = null;
  spaceTabCtxMenuState.targetDesc = null;
  spaceTabCtxMenuState.othersTargets = [];
  spaceTabCtxMenuState.rightTargets = [];
  spaceTabCtxMenuState.hiddenCount = 0;
  spaceTabCtxMenuState.customHandlers = {};
  if (menu) {
    if (menu.classList) menu.classList.remove("is-open");
    menu.hidden = true;
  }
  if (wasOpen && opts && opts.restoreFocus && prevAnchor && typeof prevAnchor.focus === "function") {
    if (!document.contains || document.contains(prevAnchor)) {
      try { prevAnchor.focus({ preventScroll: true }); } catch (e) { try { prevAnchor.focus(); } catch (_e) {} }
    }
  }
}

function positionAndShowContextMenu(menu, clientX, clientY) {
  menu.hidden = false;
  if (menu.classList) menu.classList.remove("is-open");
  if (menu.style) {
    menu.style.visibility = "hidden";
    menu.style.left = "0px";
    menu.style.top = "0px";
  }
  var pad = 8;
  var rect = typeof menu.getBoundingClientRect === "function" ? menu.getBoundingClientRect() : null;
  var mw = (rect && rect.width) ? rect.width : (menu.offsetWidth || 216);
  var mh = (rect && rect.height) ? rect.height : (menu.offsetHeight || 200);
  var vw = (typeof window !== "undefined" && window.innerWidth)
    || (document.documentElement && document.documentElement.clientWidth)
    || 1280;
  var vh = (typeof window !== "undefined" && window.innerHeight)
    || (document.documentElement && document.documentElement.clientHeight)
    || 720;

  var rawX = isFinite(Number(clientX)) ? Number(clientX) : pad;
  var rawY = isFinite(Number(clientY)) ? Number(clientY) : pad;
  var x = rawX;
  var y = rawY;
  if (x + mw + pad > vw) x = Math.max(pad, vw - mw - pad);
  if (x < pad) x = pad;
  if (y + mh + pad > vh) y = Math.max(pad, vh - mh - pad);
  if (y < pad) y = pad;

  if (menu.style) {
    menu.style.left = Math.round(x) + "px";
    menu.style.top = Math.round(y) + "px";
    menu.style.visibility = "";
  }
  if (menu.classList) menu.classList.add("is-open");
  if (typeof menu.focus === "function") {
    try { menu.focus({ preventScroll: true }); } catch (e) { try { menu.focus(); } catch (_e) {} }
  }
}

function openUniversalContextMenu(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var menu = ensureSpaceTabContextMenuEl();
  if (!menu) return false;
  closeSpaceTabsManagerPopover();
  var items = Array.isArray(cfg.items) ? cfg.items : [];
  if (items.length === 0) return false;
  var handlers = {};
  var htmlParts = [];
  if (cfg.header) {
    htmlParts.push('<div class="space-tab-ctx-head">' + escapeHtml(sanitizePlainCopy(cfg.header)) + '</div>');
  }
  for (var i = 0; i < items.length; i += 1) {
    var it = items[i];
    if (!it) continue;
    if (it.sep) {
      htmlParts.push('<div class="space-tab-ctx-sep" role="separator"></div>');
      continue;
    }
    var actId = it.action || ("custom_" + i);
    if (typeof it.onSelect === "function") handlers[actId] = it.onSelect;
    var disAttr = it.disabled ? ' disabled aria-disabled="true"' : '';
    var dangerCls = it.danger ? ' is-danger' : '';
    var hintHtml = it.hint ? ('<span class="space-tab-ctx-hint">' + escapeHtml(it.hint) + '</span>') : '';
    htmlParts.push(
      '<button type="button" class="space-tab-ctx-item' + dangerCls + '" role="menuitem" data-tab-ctx-action="' + escapeHtml(actId) + '"' + disAttr + '>' +
        '<span class="space-tab-ctx-label">' + escapeHtml(it.label || "") + '</span>' +
        hintHtml +
      '</button>'
    );
  }
  menu.innerHTML = htmlParts.join("");
  spaceTabCtxMenuState.open = true;
  spaceTabCtxMenuState.anchorEl = cfg.anchorEl || null;
  spaceTabCtxMenuState.targetDesc = cfg.targetDesc || null;
  spaceTabCtxMenuState.othersTargets = Array.isArray(cfg.othersTargets) ? cfg.othersTargets : [];
  spaceTabCtxMenuState.rightTargets = Array.isArray(cfg.rightTargets) ? cfg.rightTargets : [];
  spaceTabCtxMenuState.hiddenCount = Number(cfg.hiddenCount || 0);
  spaceTabCtxMenuState.customHandlers = handlers;
  positionAndShowContextMenu(menu, cfg.clientX, cfg.clientY);
  return true;
}

function openSpaceTabContextMenu(tabEl, clientX, clientY) {
  var menu = ensureSpaceTabContextMenuEl();
  if (!menu) return false;
  closeSpaceTabsManagerPopover();
  var targetDesc = tabEl ? readSpaceTabDescriptorFromEl(tabEl) : null;
  var allTabs = collectSpaceTabDescriptors();
  var targetIdx = -1;
  var i;
  if (targetDesc) {
    for (i = 0; i < allTabs.length; i += 1) {
      if (allTabs[i].el === tabEl || (allTabs[i].ctx === targetDesc.ctx && allTabs[i].key === targetDesc.key)) {
        targetIdx = i;
        break;
      }
    }
  }

  var canCloseSelf = Boolean(targetDesc && targetDesc.closable);
  var othersTargets = [];
  var rightTargets = [];
  var viewTabs = [];
  if (targetDesc) {
    for (i = 0; i < allTabs.length; i += 1) {
      var cand = allTabs[i];
      if (cand.ctx === "view") viewTabs.push(cand);
      if (!cand.closable) continue;
      if (i !== targetIdx) othersTargets.push(cand);
      if (targetIdx >= 0 && i > targetIdx) rightTargets.push(cand);
    }
  }
  var hiddenCount = getSpaceHiddenTabCount();
  var closeHint = targetDesc && targetDesc.ctx === "primary" ? "固定" : "中键";
  var manageLabel = hiddenCount > 0
    ? ("管理标签栏 · 恢复隐藏的模块 (" + hiddenCount + ")…")
    : "管理此栏标签（添加 / 移除）…";

  var canSplit = Boolean(targetDesc && (
    targetDesc.ctx === "live"
    || targetDesc.key === "preview"
    || (targetDesc.ctx === "primary" && targetDesc.primaryView === "rooms")
  ));
  var viewOrderIdx = (targetDesc && targetDesc.ctx === "view")
    ? viewTabs.findIndex(function (v) { return v.key === targetDesc.key; })
    : -1;
  var canMoveLeft = viewOrderIdx > 0;
  var canMoveRight = viewOrderIdx >= 0 && viewOrderIdx < viewTabs.length - 1;

  var menuItems = [
    { action: "close", label: "关闭标签页", disabled: !canCloseSelf, hint: closeHint, danger: canCloseSelf },
    { action: "close_others", label: "关闭其他标签页", disabled: othersTargets.length === 0 },
    { action: "close_right", label: "关闭右侧标签页", disabled: rightTargets.length === 0 }
  ];
  if (canSplit || canMoveLeft || canMoveRight) {
    menuItems.push({ sep: true });
    if (canSplit) {
      menuItems.push({
        action: "split_right",
        label: "在右侧分屏对照",
        onSelect: function () {
          if (typeof openSplitView !== "function") return;
          if (targetDesc.ctx === "live") {
            var parts = String(targetDesc.key || "").split("::");
            if (parts.length >= 2) openSplitView({ kind: "session", hostId: parts[0], sessionId: parts.slice(1).join("::"), title: targetDesc.label });
          } else if (targetDesc.key === "preview") {
            openSplitView({ kind: "preview", previewWorkspaceDir: getTargetWorkspaceDir(), previewVersionId: state.activePreviewVersionId || "" });
          } else if (targetDesc.ctx === "primary" && targetDesc.primaryView === "rooms") {
            openSplitView({ kind: "rooms" });
          }
        }
      });
    }
    if (canMoveLeft) {
      menuItems.push({
        action: "move_left",
        label: "向左移动一位",
        onSelect: function () { moveSpaceViewTabOrder(targetDesc.key, -1); }
      });
    }
    if (canMoveRight) {
      menuItems.push({
        action: "move_right",
        label: "向右移动一位",
        onSelect: function () { moveSpaceViewTabOrder(targetDesc.key, 1); }
      });
    }
  }
  menuItems.push(
    { sep: true },
    { action: "manage", label: manageLabel, disabled: false },
    { action: "reset_defaults", label: "重置默认标签", disabled: hiddenCount === 0 }
  );

  return openUniversalContextMenu({
    items: menuItems,
    clientX: clientX,
    clientY: clientY,
    anchorEl: tabEl || null,
    targetDesc: targetDesc,
    othersTargets: othersTargets,
    rightTargets: rightTargets,
    hiddenCount: hiddenCount
  });
}

function runSpaceTabContextAction(action) {
  var snap = {
    targetDesc: spaceTabCtxMenuState.targetDesc,
    othersTargets: spaceTabCtxMenuState.othersTargets.slice(),
    rightTargets: spaceTabCtxMenuState.rightTargets.slice(),
    customHandler: spaceTabCtxMenuState.customHandlers && spaceTabCtxMenuState.customHandlers[action]
  };
  closeSpaceTabContextMenu({ restoreFocus: false });

  if (typeof snap.customHandler === "function") {
    snap.customHandler();
    return;
  }
  if (action === "close") {
    if (snap.targetDesc && snap.targetDesc.closable) {
      closeSpaceTabItems([snap.targetDesc], { actionName: "single" });
    }
    return;
  }
  if (action === "close_others") {
    if (snap.othersTargets.length > 0) {
      closeSpaceTabItems(snap.othersTargets, { actionName: "others", anchorDesc: snap.targetDesc });
    }
    return;
  }
  if (action === "close_right") {
    if (snap.rightTargets.length > 0) {
      closeSpaceTabItems(snap.rightTargets, { actionName: "right", anchorDesc: snap.targetDesc });
    }
    return;
  }
  if (action === "manage") {
    var addBtn = $("spaceTabsAddExtBtn");
    if (addBtn && typeof addBtn.click === "function") addBtn.click();
    else openSpaceTabsManagerPopover(null);
    return;
  }
  if (action === "reset_defaults") {
    resetSpaceDefaultTabs();
  }
}

function buildContextualMenuForTarget(t, ev) {
  if (!t || typeof t.closest !== "function") return false;

  // 1. Top Space Tabs Bar (tabs & empty strip)
  var tabEl = t.closest("#spaceTabsBar [data-space-tab-ctx]");
  if (tabEl) {
    openSpaceTabContextMenu(tabEl, ev.clientX, ev.clientY);
    return true;
  }
  var scrollArea = t.closest("#spaceTabsBar .space-tabs-scroll");
  if (scrollArea && !t.closest("#spaceTabsAddExtBtn")) {
    openSpaceTabContextMenu(null, ev.clientX, ev.clientY);
    return true;
  }

  // 1.5 Left Sidebar Global Nav Items (任务面板 / 工作流 / AI 群聊 / 团队协作 / 知识与记忆 / 本机软件 / 历史与扩展)
  var sbNavItem = t.closest("#sidebar [data-sidebar-nav-id]");
  var sbNavSec = !sbNavItem ? t.closest("#sidebarGlobalNavSection") : null;
  if (sbNavItem || sbNavSec) {
    var navId = sbNavItem ? (sbNavItem.getAttribute("data-sidebar-nav-id") || "") : "";
    var navLblEl = sbNavItem && sbNavItem.querySelector ? sbNavItem.querySelector(".nav-item-label") : null;
    var navLabel = navLblEl ? String(navLblEl.textContent || "").trim() : "";
    var hiddenSb = getHiddenSidebarNavMap();
    var sbMenuItems = [];
    if (sbNavItem && navId) {
      sbMenuItems.push({ label: "打开「" + (navLabel || navId) + "」", onSelect: function () { if (typeof sbNavItem.click === "function") sbNavItem.click(); } });
      if (navId !== "home") {
        sbMenuItems.push({
          label: "从左侧栏移出",
          danger: true,
          onSelect: function () {
            var nextH = Object.assign({}, getHiddenSidebarNavMap());
            nextH[navId] = true;
            saveHiddenSidebarNavMap(nextH);
            showToast("已从左侧栏移出「" + navLabel + "」，点左侧「管理」可随时加回");
          }
        });
      }
      sbMenuItems.push({ sep: true });
    }
    sbMenuItems.push({
      label: "去掉与顶部重复的项",
      onSelect: function () {
        var nextH = Object.assign({}, getHiddenSidebarNavMap(), { blueprint: true, memory: true, vault: true });
        saveHiddenSidebarNavMap(nextH);
        showToast("已精简左侧重复项，只保留跨项目全局入口");
      }
    });
    sbMenuItems.push({
      label: "管理左侧导航栏…",
      onSelect: function () { openSidebarNavManagerPopover($("sidebarNavManageBtn") || sbNavItem || sbNavSec); }
    });
    sbMenuItems.push({
      label: "恢复全部左侧项",
      disabled: Object.keys(hiddenSb).every(function (k) { return !hiddenSb[k]; }),
      onSelect: function () {
        saveHiddenSidebarNavMap({});
        showToast("已恢复全部左侧导航项");
      }
    });
    return openUniversalContextMenu({
      header: navLabel ? ("左侧导航 · " + navLabel) : "左侧导航栏",
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: sbNavItem || sbNavSec,
      items: sbMenuItems
    });
  }

  // 2. Sidebar Pinned Group (All-Hands or Custom Group)
  var grpBtn = t.closest("[data-select-custom-group]");
  if (grpBtn) {
    var gWs = grpBtn.getAttribute("data-select-custom-group") || "";
    var gHit = (state.customRoomGroups || []).find(function (g) { return g && g.workspaceDir === gWs; }) || null;
    var gName = sanitizePlainCopy((gHit && gHit.title) || "自建群聊");
    return openUniversalContextMenu({
      header: "群聊 · " + gName,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: grpBtn,
      items: [
        { label: "打开群聊", onSelect: function () { selectCustomRoomGroup(gWs); } },
        { label: "在右侧分屏打开群聊", onSelect: function () { selectCustomRoomGroup(gWs); if (typeof openSplitView === "function") openSplitView({ kind: "rooms" }); } },
        { sep: true },
        { label: "复制群名称", onSelect: function () { copyToClipboard(gName, "已复制群名称"); } }
      ]
    });
  }

  // 3. Sidebar Project / Space Tag OR Home Project Card
  var spBtn = t.closest("[data-select-space]");
  var projCard = !spBtn ? t.closest("[data-open-project-card]") : null;
  if (spBtn || projCard) {
    var spId = spBtn ? (spBtn.getAttribute("data-select-space") || "") : "";
    var cardWs = projCard ? (projCard.getAttribute("data-open-project-card") || "") : "";
    if (spId === "@all") {
      return openUniversalContextMenu({
        header: "全员群",
        clientX: ev.clientX,
        clientY: ev.clientY,
        anchorEl: spBtn,
        items: [
          { label: "打开全员群聊", onSelect: function () { selectSpace("@all"); } },
          { label: "在右侧分屏打开群聊", onSelect: function () { if (typeof openSplitView === "function") openSplitView({ kind: "rooms" }); } }
        ]
      });
    }
    var spObj = (state.spaces || []).find(function (s) {
      return s && ((spId && s.spaceId === spId) || (cardWs && s.workspaceDir && sameWorkspace(s.workspaceDir, cardWs)));
    }) || null;
    var pWs = (spObj && spObj.workspaceDir) || cardWs || "";
    var pName = spObj
      ? sanitizePlainCopy(spObj.isTopicSpace ? (spObj.displayName || spObj.name || "自建话题") : cleanHumanWorkspaceName(spObj.displayName || spObj.name, spObj.workspaceDir))
      : (pWs ? workspaceBaseName(pWs) : "项目");
    var switchTo = function (viewKey) {
      if (spObj) selectSpace(spObj.spaceId);
      else if (pWs) switchWorkspace(pWs);
      if (viewKey) switchView(viewKey, viewKey === "rooms" ? { workspaceDir: pWs || "@all" } : undefined);
    };
    var pItems = [
      { label: "进入项目", onSelect: function () { switchTo("blueprint"); } },
      { label: "打开任务与方案", onSelect: function () { switchTo("blueprint"); } },
      { label: "打开效果预览", onSelect: function () { switchTo("preview"); } },
      { label: "查看历史改动", onSelect: function () { switchTo("snapshots"); } },
      { label: "打开项目群聊", onSelect: function () { switchTo("rooms"); } },
      { sep: true },
      { label: "设为首页发令目标", onSelect: function () { if (spObj) selectSpace(spObj.spaceId); else if (pWs) switchWorkspace(pWs); switchView("home"); if ($("homeQuickInput")) $("homeQuickInput").focus(); } }
    ];
    if (spObj) {
      pItems.push({ label: "重命名项目…", onSelect: function () { renameSpace(spObj.spaceId); } });
    }
    if (pWs) {
      pItems.push({ label: "复制项目路径", onSelect: function () { copyToClipboard(pWs, "已复制项目路径"); } });
      var archKey = pWs.trim().toLowerCase();
      var isArch = Boolean(state.archivedProjectDirs && state.archivedProjectDirs[archKey]);
      pItems.push({
        label: isArch ? "取消归档（恢复到活跃项目）" : "归档此项目（不删本地文件）",
        onSelect: function () {
          if (!state.archivedProjectDirs || typeof state.archivedProjectDirs !== "object") state.archivedProjectDirs = {};
          if (isArch) delete state.archivedProjectDirs[archKey];
          else state.archivedProjectDirs[archKey] = true;
          if (typeof writeJsonPref === "function") writeJsonPref("exo_archived_projects_v1", state.archivedProjectDirs);
          renderHomeStage();
          showToast(isArch ? ("已恢复「" + pName + "」到活跃项目") : ("已将「" + pName + "」归档，可在「已归档」切回"));
        }
      });
    }
    if (spObj && spObj.deletable) {
      pItems.push({ sep: true });
      pItems.push({ label: "删除此自建空间…", danger: true, onSelect: function () { deleteTopicSpaceById(spObj.spaceId); } });
    }
    return openUniversalContextMenu({
      header: "项目 · " + pName,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: spBtn || projCard,
      items: pItems
    });
  }

  // 4. Sidebar AI Host Row (Antigravity / Codex / DSH / Web AI)
  var hostBtn = t.closest("[data-open-host-peek]");
  if (hostBtn) {
    var hid = hostBtn.getAttribute("data-open-host-peek") || "";
    var hName = friendlyHostName(hid, hid);
    var isPref = String(state.preferredHomeHostId || "").toLowerCase() === hid.toLowerCase();
    return openUniversalContextMenu({
      header: "本机 AI · " + hName,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: hostBtn,
      items: [
        {
          label: isPref ? "已是首页默认发令对象" : "设为首页默认发给它",
          disabled: isPref,
          onSelect: function () {
            state.preferredHomeHostId = hid;
            writePref("exo_preferred_home_host_v1", hid);
            if (typeof renderHomeQuickResultStrip === "function") renderHomeQuickResultStrip();
            showToast("首页默认发令对象已切换为：" + hName);
          }
        },
        { label: "打开实时会话", onSelect: function () { if (typeof hostBtn.click === "function") hostBtn.click(); } },
        { label: "新建「" + hName + "」对话", onSelect: function () {
          if (typeof openLiveSession === "function") {
            openLiveSession(hid, "__new__", { title: hName + " · 新对话", workspaceDir: getTargetWorkspaceDir() || "" });
          }
        } },
        { sep: true },
        { label: "刷新在线状态", onSelect: function () {
          if (typeof refreshMobileHosts === "function") refreshMobileHosts();
          showToast("正在刷新本机 AI 状态…");
        } }
      ]
    });
  }

  // 5. Sidebar Single Live Session Item
  var sessBtn = t.closest("[data-open-session-peek]");
  if (sessBtn) {
    var sHost = sessBtn.getAttribute("data-open-session-peek") || "";
    var sId = sessBtn.getAttribute("data-session-id") || "";
    var sTitle = sessBtn.getAttribute("data-session-title") || friendlyHostName(sHost, sHost);
    var sKey = (typeof makeLiveSessionKey === "function") ? makeLiveSessionKey(sHost, sId) : (sHost + "::" + sId);
    var isInTabs = (Array.isArray(state.openLiveSessions) ? state.openLiveSessions : []).some(function (x) { return x && x.key === sKey; });
    return openUniversalContextMenu({
      header: sTitle,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: sessBtn,
      items: [
        { label: "打开会话", onSelect: function () { if (typeof openLiveSession === "function") openLiveSession(sHost, sId, { title: sTitle }); } },
        { label: "在右侧分屏对照", onSelect: function () { if (typeof openSplitView === "function") openSplitView({ kind: "session", hostId: sHost, sessionId: sId, title: sTitle }); } },
        isInTabs
          ? { label: "从顶部标签栏关闭", danger: true, onSelect: function () {
              state.openLiveSessions = (state.openLiveSessions || []).filter(function (x) { return x && x.key !== sKey; });
              renderSpaceTabsBar();
              showToast("已从标签栏关闭「" + sTitle + "」");
            } }
          : { label: "固定到顶部标签栏", onSelect: function () { if (typeof openLiveSession === "function") openLiveSession(sHost, sId, { title: sTitle }); } },
        { sep: true },
        { label: "复制会话标题", onSelect: function () { copyToClipboard(sTitle, "已复制会话标题"); } }
      ]
    });
  }

  // 6. Home Quick Stage Pills (两位独立盲评 / AI 群聊 / 效果预览 / 更多工具)
  var pillEl = t.closest("#homeStagePills [data-home-pill-id]");
  var pillsWrap = !pillEl ? t.closest("#homeStagePills") : null;
  if (pillEl || pillsWrap) {
    var pillId = pillEl ? (pillEl.getAttribute("data-home-pill-id") || "") : "";
    var pillName = pillEl ? String(pillEl.textContent || "").trim() : "";
    var hasHiddenPills = Object.keys(state.hiddenHomePills || {}).length > 0;
    var pillItems = [];
    if (pillEl) {
      pillItems.push({ label: "立即打开「" + pillName + "」", onSelect: function () { if (typeof pillEl.click === "function") pillEl.click(); } });
      if (pillId && pillId !== "catalog") {
        pillItems.push({
          label: "移出首页快捷栏",
          danger: true,
          onSelect: function () {
            setHomeStagePillHidden(pillId, true);
            showToast("已移出「" + pillName + "」，右键快捷区可随时恢复");
          }
        });
      }
      pillItems.push({ sep: true });
    }
    pillItems.push({ label: "恢复全部默认快捷标签", disabled: !hasHiddenPills, onSelect: resetHomeStagePills });
    pillItems.push({ label: "打开全部工具 (Ctrl+K)…", onSelect: function () { openModal("catalogModal"); } });
    return openUniversalContextMenu({
      header: pillName ? ("快捷标签 · " + pillName) : "首页快捷标签",
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: pillEl || pillsWrap,
      items: pillItems
    });
  }

  // 7. Right Workbench Assembled Widget Card
  var wbCard = t.closest(".wb-widget[data-wb-widget]");
  if (wbCard) {
    var wid = wbCard.getAttribute("data-wb-widget") || "";
    var wTitleEl = wbCard.querySelector ? wbCard.querySelector(".wb-widget-title span") : null;
    var wTitle = wTitleEl ? String(wTitleEl.textContent || "").trim() : wid;
    var isFolded = Boolean(state.collapsedWidgetIds && state.collapsedWidgetIds[wid]);
    var spCur = getActiveSpaceObject();
    var isPinned = Boolean(spCur && spCur.recipe && Array.isArray(spCur.recipe.pinned) && spCur.recipe.pinned.indexOf(wid) >= 0);
    return openUniversalContextMenu({
      header: "右侧卡片 · " + wTitle,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: wbCard,
      items: [
        { label: isFolded ? "展开卡片" : "折叠卡片", onSelect: function () {
          state.collapsedWidgetIds[wid] = !isFolded;
          persistCurrentSpaceLayout(true);
          renderSideWorkbench();
        } },
        { label: isPinned ? "取消置顶" : "置顶此卡片", onSelect: function () {
          var pinBtn = wbCard.querySelector ? wbCard.querySelector("[data-wb-pin]") : null;
          if (pinBtn && typeof pinBtn.click === "function") pinBtn.click();
        } },
        { sep: true },
        { label: "撤下此卡片", danger: true, onSelect: function () {
          var disBtn = wbCard.querySelector ? wbCard.querySelector("[data-wb-dismiss]") : null;
          if (disBtn && typeof disBtn.click === "function") disBtn.click();
        } },
        { label: "添加更多右侧卡片…", onSelect: function () { openModal("catalogModal"); } }
      ]
    });
  }

  // 8. Recall Drawer Recent Preview Card
  var recallCard = t.closest("[data-recall-open-preview]");
  if (recallCard) {
    var rPid = recallCard.getAttribute("data-recall-open-preview") || "";
    var rWs = recallCard.getAttribute("data-recall-ws") || getTargetWorkspaceDir();
    var rStrong = recallCard.querySelector ? recallCard.querySelector("strong") : null;
    var rTitle = rStrong ? String(rStrong.textContent || "").trim() : "近期成果";
    return openUniversalContextMenu({
      header: rTitle,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: recallCard,
      items: [
        { label: "打开完整预览", onSelect: function () { if (typeof recallCard.click === "function") recallCard.click(); } },
        { label: "在右侧分屏对照", onSelect: function () {
          closeSidePeek();
          if (typeof openSplitView === "function") openSplitView({ kind: "preview", previewWorkspaceDir: rWs, previewVersionId: rPid, previewLabel: rTitle });
        } },
        { sep: true },
        { label: "复制成果名称", onSelect: function () { copyToClipboard(rTitle, "已复制成果名称"); } }
      ]
    });
  }

  // 9. Blueprint Task / Ticket Card
  var tkCard = t.closest(".tk-item[data-ticket-id]");
  if (tkCard) {
    var tid = tkCard.getAttribute("data-ticket-id") || "";
    var tkTitleEl = tkCard.querySelector ? tkCard.querySelector(".tk-item-title") : null;
    var tkTitle = tkTitleEl ? String(tkTitleEl.textContent || "").trim() : tid;
    var tkNodeId = tkCard.getAttribute("data-ticket-node-id") || "";
    var passBtn = tkCard.querySelector ? tkCard.querySelector("[data-review-ticket-pass]") : null;
    var failBtn = tkCard.querySelector ? tkCard.querySelector("[data-review-ticket-fail]") : null;
    var tkItems = [
      { label: "查看核对详情", onSelect: function () { if (typeof openTicketSidePeek === "function") openTicketSidePeek(tid); } }
    ];
    if (passBtn) {
      tkItems.push({ label: "通过这版", onSelect: function () { passBtn.click(); } });
    }
    if (failBtn) {
      tkItems.push({ label: "退回返工…", danger: true, onSelect: function () { failBtn.click(); } });
    }
    if (tkNodeId) {
      tkItems.push({ sep: true });
      tkItems.push({ label: "查看所属方案章节", onSelect: function () {
        state.bpSubTab = "outline";
        state.bpSubtab = "outline";
        if (typeof applyBlueprintSubTabDom === "function") applyBlueprintSubTabDom("outline");
        if (!state.bpExpandedIds || typeof state.bpExpandedIds !== "object") state.bpExpandedIds = {};
        state.bpExpandedIds[tkNodeId] = true;
        if (typeof renderBlueprintStage === "function") renderBlueprintStage();
      } });
    }
    tkItems.push({ sep: true });
    tkItems.push({ label: "复制任务编号与标题", onSelect: function () { copyToClipboard((tid ? (tid + " ") : "") + tkTitle, "已复制任务标题"); } });
    return openUniversalContextMenu({
      header: (tid ? (tid + " · ") : "") + tkTitle,
      clientX: ev.clientX,
      clientY: ev.clientY,
      anchorEl: tkCard,
      items: tkItems
    });
  }

  return false;
}

function bindSpaceTabsContextAndMiddleClickEvents() {
  if (spaceTabCtxMenuState.bound) return;
  spaceTabCtxMenuState.bound = true;
  if (typeof readPref === "function") {
    var savedPrefHost = readPref("exo_preferred_home_host_v1");
    if (savedPrefHost) state.preferredHomeHostId = savedPrefHost;
    var savedTicketVm = readPref("exo_ticket_view_mode_v1");
    if (savedTicketVm === "flat" || savedTicketVm === "flow") state.ticketViewMode = savedTicketVm;
  }
  if (typeof readJsonPref === "function") {
    var savedHiddenPills = readJsonPref("exo_hidden_home_pills_v1", null);
    if (savedHiddenPills && typeof savedHiddenPills === "object") state.hiddenHomePills = savedHiddenPills;
    var savedArchProjs = readJsonPref("exo_archived_projects_v1", null);
    if (savedArchProjs && typeof savedArchProjs === "object") state.archivedProjectDirs = savedArchProjs;
  }
  syncSidebarNavVisibility();
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;

  document.addEventListener("mousedown", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (spaceTabCtxMenuState.open && (!t || !t.closest("#exoSpaceTabContextMenu"))) {
      closeSpaceTabContextMenu({ restoreFocus: false });
    }
    if (spaceTabsMgrState.open && (!t || (!t.closest("#exoSpaceTabsManagerPopover") && !t.closest("#spaceTabsAddExtBtn")))) {
      closeSpaceTabsManagerPopover();
    }
    if (sidebarNavMgrState.open && (!t || (!t.closest("#exoSidebarNavManagerPopover") && !t.closest("#sidebarNavManageBtn")))) {
      closeSidebarNavManagerPopover();
    }
    if (projectSessionsPopState.open && (!t || (!t.closest("#exoProjectSessionsPopover") && !t.closest("[data-space-proj-sessions]")))) {
      closeProjectSessionsPopover();
    }
    if (ev && ev.button === 1 && t) {
      var midTab = t.closest("#spaceTabsBar [data-space-tab-ctx]");
      if (midTab && midTab.getAttribute("data-space-tab-ctx") !== "primary") {
        ev.preventDefault();
      }
    }
  });

  document.addEventListener("auxclick", function (ev) {
    if (!ev || ev.button !== 1) return;
    var t = ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    var midTab = t.closest("#spaceTabsBar [data-space-tab-ctx]");
    if (!midTab || midTab.getAttribute("data-space-tab-ctx") === "primary") return;
    ev.preventDefault();
    ev.stopPropagation();
    closeSpaceTabContextMenu({ restoreFocus: false });
    var desc = readSpaceTabDescriptorFromEl(midTab);
    if (desc && desc.closable) closeSpaceTabItems([desc], { actionName: "single" });
  });

  document.addEventListener("contextmenu", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    if (t.closest("#exoSpaceTabContextMenu") || t.closest("#exoSpaceTabsManagerPopover")) {
      ev.preventDefault();
      return;
    }
    if (buildContextualMenuForTarget(t, ev)) {
      ev.preventDefault();
      ev.stopPropagation();
      return;
    }
    if (spaceTabCtxMenuState.open) {
      closeSpaceTabContextMenu({ restoreFocus: false });
    }
  });

  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;

    if (projectSessionsPopState.open && t && t.closest("#exoProjectSessionsPopover")) {
      var psOpen = t.closest("[data-ps-open-host]");
      if (psOpen) {
        ev.preventDefault();
        ev.stopPropagation();
        var oHost = psOpen.getAttribute("data-ps-open-host") || "";
        var oSid = psOpen.getAttribute("data-ps-open-sid") || "";
        var oTitle = psOpen.getAttribute("data-ps-open-title") || "";
        closeProjectSessionsPopover();
        if (typeof openLiveSession === "function") {
          openLiveSession(oHost, oSid, { title: oTitle });
        }
        return;
      }
      var psSplit = t.closest("[data-ps-split-host]");
      if (psSplit) {
        ev.preventDefault();
        ev.stopPropagation();
        var spHost = psSplit.getAttribute("data-ps-split-host") || "";
        var spSid = psSplit.getAttribute("data-ps-split-sid") || "";
        var spTitle = psSplit.getAttribute("data-ps-split-title") || "";
        closeProjectSessionsPopover();
        if (typeof openSplitView === "function") openSplitView({ kind: "session", hostId: spHost, sessionId: spSid, title: spTitle });
        return;
      }
      var psNew = t.closest("[data-ps-new-host]");
      if (psNew) {
        ev.preventDefault();
        ev.stopPropagation();
        var nHost = psNew.getAttribute("data-ps-new-host") || "";
        var nWs = projectSessionsPopState.wsDir || getTargetWorkspaceDir() || "";
        var pLbl = typeof resolveCurrentWorkspaceLabel === "function" ? resolveCurrentWorkspaceLabel() : "项目";
        closeProjectSessionsPopover();
        if (typeof openLiveSession === "function") {
          openLiveSession(nHost, "__new__", { title: friendlyHostName(nHost, nHost) + " · " + pLbl, workspaceDir: nWs });
        }
        return;
      }
      if (t.closest("[data-ps-open-rooms]")) {
        ev.preventDefault();
        ev.stopPropagation();
        var rWs = projectSessionsPopState.wsDir || getTargetWorkspaceDir() || "@all";
        closeProjectSessionsPopover();
        switchView("rooms", { workspaceDir: rWs });
        return;
      }
      return;
    }

    if (sidebarNavMgrState.open && t && t.closest("#exoSidebarNavManagerPopover")) {
      var sbTog = t.closest("[data-sb-mgr-toggle]");
      if (sbTog) {
        ev.preventDefault();
        ev.stopPropagation();
        var nid = sbTog.getAttribute("data-sb-mgr-toggle") || "";
        var curMap = Object.assign({}, getHiddenSidebarNavMap());
        if (curMap[nid]) delete curMap[nid];
        else curMap[nid] = true;
        saveHiddenSidebarNavMap(curMap);
        renderSidebarNavManagerPopover();
        return;
      }
      if (t.closest("[data-sb-mgr-dedup]")) {
        ev.preventDefault();
        ev.stopPropagation();
        var dedupMap = Object.assign({}, getHiddenSidebarNavMap(), { blueprint: true, memory: true, vault: true });
        saveHiddenSidebarNavMap(dedupMap);
        renderSidebarNavManagerPopover();
        showToast("已隐藏与项目顶栏重复的左侧入口");
        return;
      }
      if (t.closest("[data-sb-mgr-reset]")) {
        ev.preventDefault();
        ev.stopPropagation();
        saveHiddenSidebarNavMap({});
        renderSidebarNavManagerPopover();
        showToast("已恢复全部左侧导航项");
        return;
      }
      return;
    }

    if (spaceTabsMgrState.open && t && t.closest("#exoSpaceTabsManagerPopover")) {
      var mgrToggle = t.closest("[data-mgr-toggle-tab]");
      if (mgrToggle) {
        ev.preventDefault();
        ev.stopPropagation();
        var tok = mgrToggle.getAttribute("data-mgr-toggle-tab") || "";
        var spKey = getActiveSpaceKey();
        if (!state.spaceHiddenViews[spKey]) state.spaceHiddenViews[spKey] = {};
        if (state.spaceHiddenViews[spKey][tok]) {
          delete state.spaceHiddenViews[spKey][tok];
          persistCurrentSpaceLayout(true);
          renderSpaceTabsBar();
        } else {
          hideSpaceView(tok, { silent: true });
        }
        renderSpaceTabsManagerPopover();
        return;
      }
      var mgrCloseLive = t.closest("[data-mgr-close-live]");
      if (mgrCloseLive) {
        ev.preventDefault();
        ev.stopPropagation();
        var lKey = mgrCloseLive.getAttribute("data-mgr-close-live") || "";
        state.openLiveSessions = (state.openLiveSessions || []).filter(function (x) { return x && x.key !== lKey; });
        if (state.activeLiveSessionKey === lKey) state.activeLiveSessionKey = "";
        renderSpaceTabsBar();
        renderSpaceTabsManagerPopover();
        return;
      }
      if (t.closest("[data-mgr-reset-tabs]")) {
        ev.preventDefault();
        ev.stopPropagation();
        resetSpaceDefaultTabs();
        renderSpaceTabsManagerPopover();
        return;
      }
      if (t.closest("[data-mgr-open-catalog]")) {
        ev.preventDefault();
        ev.stopPropagation();
        closeSpaceTabsManagerPopover();
        openModal("catalogModal");
        return;
      }
      return;
    }

    if (!spaceTabCtxMenuState.open) return;
    var actBtn = t ? t.closest("#exoSpaceTabContextMenu [data-tab-ctx-action]") : null;
    if (actBtn) {
      ev.preventDefault();
      ev.stopPropagation();
      if (actBtn.disabled || actBtn.getAttribute("aria-disabled") === "true") return;
      runSpaceTabContextAction(actBtn.getAttribute("data-tab-ctx-action") || "");
      return;
    }
    if (!t || !t.closest("#exoSpaceTabContextMenu")) {
      closeSpaceTabContextMenu({ restoreFocus: false });
    }
  }, true);

  document.addEventListener("keydown", function (ev) {
    var key = String((ev && ev.key) || "");
    if (key === "Enter" && ev && ev.target && ev.target.closest) {
      var focusedCard = ev.target.closest("[data-open-project-card]");
      if (focusedCard && !ev.target.closest("button, a, input, textarea")) {
        ev.preventDefault();
        openProjectCardTarget(focusedCard.getAttribute("data-open-project-card") || "");
        return;
      }
    }
    if (key === "Escape" && projectSessionsPopState.open) {
      ev.preventDefault();
      closeProjectSessionsPopover();
      return;
    }
    if (key === "Escape" && sidebarNavMgrState.open) {
      ev.preventDefault();
      closeSidebarNavManagerPopover();
      return;
    }
    if (key === "Escape" && spaceTabsMgrState.open) {
      ev.preventDefault();
      closeSpaceTabsManagerPopover();
      return;
    }
    if (!spaceTabCtxMenuState.open) return;
    if (key === "Escape") {
      ev.preventDefault();
      ev.stopPropagation();
      closeSpaceTabContextMenu({ restoreFocus: true });
      return;
    }
    if (key === "Tab") {
      closeSpaceTabContextMenu({ restoreFocus: false });
      return;
    }
    var menu = document.getElementById ? document.getElementById("exoSpaceTabContextMenu") : null;
    if (!menu || typeof menu.querySelectorAll !== "function") return;
    var allItems = menu.querySelectorAll('[role="menuitem"]');
    var enabled = [];
    for (var i = 0; i < allItems.length; i += 1) {
      var it = allItems[i];
      if (!it.disabled && it.getAttribute("aria-disabled") !== "true") enabled.push(it);
    }
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Home" || key === "End") {
      ev.preventDefault();
      ev.stopPropagation();
      if (enabled.length === 0) return;
      var curIdx = enabled.indexOf(document.activeElement);
      var nextIdx = 0;
      if (key === "Home") nextIdx = 0;
      else if (key === "End") nextIdx = enabled.length - 1;
      else if (key === "ArrowDown") nextIdx = curIdx < 0 ? 0 : (curIdx + 1) % enabled.length;
      else if (key === "ArrowUp") nextIdx = curIdx < 0 ? (enabled.length - 1) : (curIdx - 1 + enabled.length) % enabled.length;
      if (typeof enabled[nextIdx].focus === "function") {
        try { enabled[nextIdx].focus({ preventScroll: true }); } catch (e) { try { enabled[nextIdx].focus(); } catch (_e) {} }
      }
      return;
    }
    if (key === "Enter" || key === " ") {
      var activeEl = document.activeElement;
      if (activeEl && activeEl.getAttribute && activeEl.getAttribute("data-tab-ctx-action")) {
        ev.preventDefault();
        ev.stopPropagation();
        if (activeEl.disabled || activeEl.getAttribute("aria-disabled") === "true") return;
        runSpaceTabContextAction(activeEl.getAttribute("data-tab-ctx-action") || "");
      }
    }
  }, true);

  document.addEventListener("scroll", function (ev) {
    var t = ev && ev.target;
    if (spaceTabCtxMenuState.open) {
      var menu = document.getElementById ? document.getElementById("exoSpaceTabContextMenu") : null;
      if (!menu || !t || typeof menu.contains !== "function" || !menu.contains(t)) {
        closeSpaceTabContextMenu({ restoreFocus: false });
      }
    }
    if (spaceTabsMgrState.open) {
      var pop = document.getElementById ? document.getElementById("exoSpaceTabsManagerPopover") : null;
      if (!pop || !t || typeof pop.contains !== "function" || !pop.contains(t)) {
        closeSpaceTabsManagerPopover();
      }
    }
  }, true);

  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("resize", function () {
      if (spaceTabCtxMenuState.open) closeSpaceTabContextMenu({ restoreFocus: false });
      if (spaceTabsMgrState.open) closeSpaceTabsManagerPopover();
      if (projectSessionsPopState.open) repositionProjectSessionsPopover();
    });
    window.addEventListener("blur", function () {
      if (spaceTabCtxMenuState.open) closeSpaceTabContextMenu({ restoreFocus: false });
      if (spaceTabsMgrState.open) closeSpaceTabsManagerPopover();
    });
  }
}

/* ===== Global Event Registration Coordinator ===== */
function bindEvents() {
  bindDirectControlEvents();
  bindDelegatedClickEvents();
  bindSpaceTabsContextAndMiddleClickEvents();
  bindKeyboardAndBridgeEvents();
}

/* ===== Unified Draft Bindings & Silent Auto Hot-Reload Coordinator ===== */
var RELOAD_BUILD_STORAGE_KEY = "exo_cockpit_reloaded_build";
var RELOAD_TS_STORAGE_KEY = "exo_cockpit_reloaded_ts";
var RELOAD_STATE_STORAGE_KEY = "exo_cockpit_reload_state";
var RELOAD_COOLDOWN_MS = 1500;
var activePeekDraftScopeKey = "";

function readSessionValue(key) {
  try { return (typeof sessionStorage !== "undefined" && sessionStorage) ? (sessionStorage.getItem(key) || "") : ""; } catch (e) { return ""; }
}

function writeSessionValue(key, val) {
  try {
    if (typeof sessionStorage !== "undefined" && sessionStorage) {
      if (val == null || val === "") sessionStorage.removeItem(key);
      else sessionStorage.setItem(key, String(val));
    }
  } catch (e) {}
}

function registerHomeQuickDraftBinding() {
  registerDraftBinding("home:quick", {
    getInput: function () { return $("homeQuickInput"); },
    getMeta: function () { return getHomeQuickDraftMeta(); },
    apply: function (text, meta) {
      var inp = $("homeQuickInput");
      if (inp && inp.value !== text) inp.value = text;
      if (meta && typeof meta === "object") {
        var changed = false;
        if (typeof meta.multiBrain === "boolean" && state.homeQuickMultiBrain !== meta.multiBrain) {
          state.homeQuickMultiBrain = meta.multiBrain;
          changed = true;
        }
        if (typeof meta.anonymous === "boolean" && state.homeQuickAnonymous !== meta.anonymous) {
          state.homeQuickAnonymous = meta.anonymous;
          changed = true;
        }
        if (typeof meta.blindFirstRound === "boolean" && state.homeQuickBlindFirstRound !== meta.blindFirstRound) {
          state.homeQuickBlindFirstRound = meta.blindFirstRound;
          changed = true;
        }
        if ((meta.thoughtMode === "pair" || meta.thoughtMode === "draft") && state.homeQuickThoughtMode !== meta.thoughtMode) {
          state.homeQuickThoughtMode = meta.thoughtMode;
          changed = true;
        }
        if (Array.isArray(meta.attachments)) {
          state.homeQuickAttachments = meta.attachments.filter(Boolean);
          if (typeof renderHomeQuickAttachmentsBar === "function") renderHomeQuickAttachmentsBar();
        }
        if (changed && typeof renderHomeQuickResultStrip === "function") renderHomeQuickResultStrip();
      } else if (!text) {
        if (Array.isArray(state.homeQuickAttachments) && state.homeQuickAttachments.length > 0) {
          state.homeQuickAttachments = [];
          if (typeof renderHomeQuickAttachmentsBar === "function") renderHomeQuickAttachmentsBar();
        }
      }
    }
  });
}

function syncActivePeekDraftBinding() {
  if (activePeekDraftScopeKey) {
    unregisterDraftBinding(activePeekDraftScopeKey);
    activePeekDraftScopeKey = "";
  }
  if (state.peekMode !== "session") return;
  var hostId = state.peekHostId || "auto";
  var sessionId = state.selectedSessionId || "__new__";
  var mode = state.peekRelayMode || "direct";
  var scopeKey = getPeekDraftScopeKey(hostId, sessionId, mode);
  activePeekDraftScopeKey = scopeKey;
  registerDraftBinding(scopeKey, {
    getInput: function () { return $("peekMsgInput"); },
    getMeta: function () {
      var titleEl = $("peekHandoffTitle");
      return mode === "handoff" ? { mode: "handoff", title: titleEl ? titleEl.value : "" } : { mode: "direct" };
    },
    apply: function (text, meta) {
      var draft = loadPeekDraftFor(hostId, sessionId);
      draft[mode] = text;
      if (mode === "handoff" && meta && typeof meta.title === "string") {
        draft.title = meta.title;
      } else if (mode === "handoff" && !text) {
        draft.title = "";
      }
      state.peekDraft = draft;
      savePeekDraftFor(hostId, sessionId, draft);
      var msgEl = $("peekMsgInput");
      if (msgEl && msgEl.value !== text) msgEl.value = text;
      var titleEl = $("peekHandoffTitle");
      if (mode === "handoff" && titleEl && titleEl.value !== (draft.title || "")) {
        titleEl.value = draft.title || "";
      }
    }
  });
  reconcileDraftScope(scopeKey);
}

function saveReloadStateSnapshot() {
  var snap = {
    activeView: state.activeView || "home",
    activeSpaceId: state.activeSpaceId || "",
    selectedWorkspaceDir: getTargetWorkspaceDir() || "",
    roomsFrameTargetDir: state.roomsFrameTargetDir || "",
    peekMode: state.peekMode || "",
    peekHostId: state.peekHostId || "",
    selectedSessionId: state.selectedSessionId || "__new__",
    peekRelayMode: state.peekRelayMode || "direct",
    savedAt: Date.now()
  };
  try { writeSessionValue(RELOAD_STATE_STORAGE_KEY, JSON.stringify(snap)); } catch (e) {}
}

function consumeReloadStateSnapshot() {
  var raw = readSessionValue(RELOAD_STATE_STORAGE_KEY);
  if (!raw) return null;
  writeSessionValue(RELOAD_STATE_STORAGE_KEY, "");
  try {
    var parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > 20000) return null;
    return parsed;
  } catch (e) {
    return null;
  }
}

function shouldDeferAutoReload() {
  if (state.isComposing) return true;
  if (document.querySelector(".modal-backdrop.open")) return true;
  var bKeys = Object.keys(draftBindings);
  for (var i = 0; i < bKeys.length; i += 1) {
    if (draftBindings[bKeys[i]] && draftBindings[bKeys[i]].isComposing) return true;
  }
  return false;
}

function canAutoReloadForBuild(nextBuildId) {
  var cleanNext = String(nextBuildId || "").trim();
  if (!cleanNext) return false;
  var currentBuildId = String((typeof window !== "undefined" && window.__EXO_UI_BUILD_ID__) || getCurrentPageBuildId() || "").trim();
  if (currentBuildId && cleanNext === currentBuildId) return false;
  var prevReloadedBuild = readSessionValue(RELOAD_BUILD_STORAGE_KEY);
  if (prevReloadedBuild && prevReloadedBuild === cleanNext) return false;
  var prevReloadTs = Number(readSessionValue(RELOAD_TS_STORAGE_KEY) || "0");
  if (prevReloadTs > 0 && Date.now() - prevReloadTs < RELOAD_COOLDOWN_MS) return false;
  return true;
}

function executeSilentAutoReload(nextBuildId) {
  var cleanNext = String(nextBuildId || "").trim();
  if (!cleanNext) return false;
  if (!canAutoReloadForBuild(cleanNext)) {
    state.autoReloadBlocked = true;
    syncUiUpdateBanner();
    return false;
  }
  if (shouldDeferAutoReload()) {
    state.pendingAutoReloadBuildId = cleanNext;
    return false;
  }
  state.pendingAutoReloadBuildId = "";
  state.autoReloadBlocked = false;
  // Save drafts locally first, best-effort push to server, snapshot current view/space, then reload.
  flushAllDirtyDrafts({ localOnly: false });
  saveReloadStateSnapshot();
  writeSessionValue(RELOAD_BUILD_STORAGE_KEY, cleanNext);
  writeSessionValue(RELOAD_TS_STORAGE_KEY, String(Date.now()));
  try {
    window.location.reload();
    return true;
  } catch (e) {
    state.autoReloadBlocked = true;
    syncUiUpdateBanner();
    return false;
  }
}

function scheduleAutoUiReload(nextBuildId) {
  var cleanNext = String(nextBuildId || "").trim();
  if (!cleanNext) return false;
  if (!canAutoReloadForBuild(cleanNext)) {
    var currentBuildId = String((typeof window !== "undefined" && window.__EXO_UI_BUILD_ID__) || getCurrentPageBuildId() || "").trim();
    if (currentBuildId && cleanNext !== currentBuildId) {
      state.newerUiBuildId = cleanNext;
      state.autoReloadBlocked = true;
      syncUiUpdateBanner();
    }
    return false;
  }
  state.newerUiBuildId = cleanNext;
  state.autoReloadBlocked = false;
  syncUiUpdateBanner();
  // Immediately snapshot drafts to local storage while waiting 250ms debounce.
  flushAllDirtyDrafts({ localOnly: true });
  if (shouldDeferAutoReload()) {
    state.pendingAutoReloadBuildId = cleanNext;
    return true;
  }
  if (state.uiAutoReloadTimer) clearTimeout(state.uiAutoReloadTimer);
  state.uiAutoReloadTimer = setTimeout(function () {
    state.uiAutoReloadTimer = null;
    executeSilentAutoReload(cleanNext);
  }, 250);
  return true;
}

function flushPendingAutoReload() {
  if (!state.pendingAutoReloadBuildId) return false;
  if (shouldDeferAutoReload()) return false;
  var pendingId = state.pendingAutoReloadBuildId;
  state.pendingAutoReloadBuildId = "";
  return scheduleAutoUiReload(pendingId);
}

/* ===== Overlay Focus Capture & Return Loop (Modals, Side Peek & View Visit History) ===== */
function captureOverlayFocusOrigin(explicitEl) {
  var cand = explicitEl || (typeof document !== "undefined" ? document.activeElement : null);
  if (!cand || cand === document.body || cand === document.documentElement) return null;
  if (typeof cand.closest === "function" && (cand.closest(".modal-backdrop.open") || cand.closest("#sidePeek:not(.closed)"))) {
    return null;
  }
  return cand;
}

function restoreOverlayFocus(targetEl) {
  if (!targetEl || typeof targetEl.focus !== "function") return false;
  if (typeof document !== "undefined" && document.body && typeof document.body.contains === "function" && !document.body.contains(targetEl)) {
    return false;
  }
  if (targetEl.disabled === true || targetEl.getAttribute && targetEl.getAttribute("aria-disabled") === "true") {
    return false;
  }
  try {
    var hasBox = typeof targetEl.getClientRects === "function" ? targetEl.getClientRects().length > 0 : (targetEl.offsetParent !== null);
    if (!hasBox) return false;
    targetEl.focus({ preventScroll: true });
    return true;
  } catch (e) {
    try { targetEl.focus(); return true; } catch (e2) { return false; }
  }
}

if (typeof openModal === "function") {
  var _exoBaseOpenModalForFocus = openModal;
  openModal = function (id) {
    var hasOpenModalAlready = Boolean(document.querySelector && document.querySelector(".modal-backdrop.open"));
    if (!hasOpenModalAlready) {
      var originEl = captureOverlayFocusOrigin();
      if (originEl) state.lastFocusBeforeOverlay = originEl;
    }
    _exoBaseOpenModalForFocus(id);
    if (id !== "cmdkModal" && id !== "createSpaceModal") {
      var mEl = $(id);
      if (mEl && typeof mEl.querySelector === "function") {
        setTimeout(function () {
          if (!mEl.classList.contains("open")) return;
          if (document.activeElement && mEl.contains(document.activeElement)) return;
          var firstFocusable = mEl.querySelector('input:not([disabled]):not(.hidden), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"])');
          if (firstFocusable && typeof firstFocusable.focus === "function") {
            try { firstFocusable.focus({ preventScroll: true }); } catch (e) {}
          }
        }, 20);
      }
    }
  };
}

if (typeof closeModal === "function") {
  var _exoBaseCloseModal = closeModal;
  closeModal = function (id, opts) {
    if (id === "attachmentPreviewModal") {
      state.attPreviewRequest = (Number(state.attPreviewRequest) || 0) + 1;
      state.attPreviewCurrent = null;
      if ($("attPreviewBody")) $("attPreviewBody").textContent = "";
    }
    _exoBaseCloseModal(id);
    var stillOpen = Boolean(document.querySelector && document.querySelector(".modal-backdrop.open"));
    if (!stillOpen) {
      var prevOrigin = state.lastFocusBeforeOverlay || null;
      state.lastFocusBeforeOverlay = null;
      if (!(opts && opts.skipFocusRestore) && prevOrigin) {
        restoreOverlayFocus(prevOrigin);
      }
    }
    flushPendingAutoReload();
  };
}

/* ===== Thought Topic Detail Drawer (QA-04) & Resilient 4s Timeout Model Fetch (QA-08) ===== */
function renderThoughtDetailSidePeek(topicId) {
  var peek = $("sidePeek");
  var titleEl = $("peekTitle");
  var bodyEl = $("peekBody");
  if (!peek || !titleEl || !bodyEl) return;
  var tid = String(topicId || state.peekThoughtTopicId || "").trim();
  state.peekThoughtTopicId = tid;
  peek.classList.remove("closed");
  if (typeof bodyEl.setAttribute === "function") {
    bodyEl.setAttribute("data-peek-rendered-mode", "thought");
    bodyEl.setAttribute("data-peek-rendered-id", tid);
  }

  var topicFromList = (Array.isArray(state.thoughtTopics) ? state.thoughtTopics : []).find(function (x) {
    return x && String(x.topicId || x.id || "") === tid;
  }) || null;
  var detail = (state.thoughtDetailsById && tid && state.thoughtDetailsById[tid]) ? state.thoughtDetailsById[tid] : null;
  var topicObj = (detail && detail.topic && typeof detail.topic === "object")
    ? Object.assign({}, topicFromList || {}, detail.topic)
    : (topicFromList || {});
  var isLoading = Boolean(state.thoughtReadingIds && state.thoughtReadingIds[tid]);
  var rethinking = Boolean(state.thoughtRethinkingIds && state.thoughtRethinkingIds[tid]);
  var delegating = Boolean(state.thoughtDelegatingIds && state.thoughtDelegatingIds[tid]);

  var titleText = sanitizePlainCopy(topicObj.title || topicObj.question || "专题讨论详情");
  var questionText = sanitizePlainCopy(topicObj.question || "");
  var participants = Array.isArray(topicObj.participants)
    ? topicObj.participants
    : (Array.isArray(topicObj.seats) ? topicObj.seats : []);
  var badge = typeof getThoughtStatusBadge === "function"
    ? getThoughtStatusBadge(topicObj.status || topicObj.state || "", participants)
    : { cls: "teal", label: "专题议题" };
  var rawConclusion = (detail && detail.conclusion) || topicObj.conclusion || null;
  var isStale = Boolean(rawConclusion && typeof rawConclusion === "object" && rawConclusion.stale === true);
  var conclusionText = sanitizePlainCopy(
    rawConclusion
      ? (typeof rawConclusion === "string" ? rawConclusion : (rawConclusion.summary || rawConclusion.text || ""))
      : ""
  );
  var floors = (detail && Array.isArray(detail.floors)) ? detail.floors.filter(Boolean) : [];
  var pendingVers = (detail && Array.isArray(detail.pendingVerifications)) ? detail.pendingVerifications : [];
  var openHref = (typeof topicObj.openUrl === "string" && topicObj.openUrl)
    ? topicObj.openUrl
    : ("/rooms#thought=" + encodeURIComponent(tid));

  titleEl.textContent = "专题讨论详情";

  var badgesHtml =
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<span class="pill-chip teal">专题议题</span>' +
      '<span class="pill-chip ' + badge.cls + '">' + escapeHtml(badge.label) + '</span>' +
      (isStale ? '<span class="pill-chip amber">已有新补充，原结论已过时</span>' : '') +
      (topicObj.anonymous ? '<span class="pill-chip">匿名提问</span>' : '') +
      (participants.length > 0 ? ('<span class="pill-chip">' + participants.length + ' 位参与方</span>') : '') +
      (pendingVers.length > 0 ? ('<span class="pill-chip amber">待核查 ' + pendingVers.length + ' 项</span>') : '') +
    '</div>';

  var conclusionHtml = conclusionText
    ? '<div class="thought-peek-conclusion' + (isStale ? ' is-stale' : '') + '">' +
        '<div class="peek-ticket-section-title">' + (isStale ? '原结论（已过时）' : '讨论结论') + '</div>' +
        '<div class="thought-peek-text">' + renderMultilineEscapedHtml(conclusionText) + '</div>' +
      '</div>'
    : '<div class="thought-peek-empty">' + (isLoading ? '正在读取结论与完整发言…' : '尚未汇总最终结论，可打开完整议题页继续讨论。') + '</div>';

  var floorsHtml = "";
  if (floors.length > 0) {
    floorsHtml = '<div class="thought-peek-floors">' +
      floors.map(function (fl, idx) {
        var rawWho = String(fl.authorLabel || fl.alias || fl.speaker || fl.author || fl.host || fl.role || ("参与方 " + (idx + 1))).trim();
        var whoLabel = friendlyHostName(rawWho.replace(/^(?:host|actor|seat):/i, ""), rawWho);
        var flBody = sanitizePlainCopy(String(fl.summary || fl.text || fl.content || fl.body || "").trim());
        var flExcerpt = flBody.length > 420 ? (flBody.slice(0, 418) + "...") : flBody;
        var flTime = fl.createdAt || fl.at || fl.timestamp || "";
        return '<div class="thought-peek-floor">' +
          '<div class="thought-peek-floor-head">' +
            '<span class="thought-peek-floor-who">' + escapeHtml(whoLabel) + '</span>' +
            (flTime ? ('<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(flTime)) + '</span>') : '') +
          '</div>' +
          (flExcerpt ? ('<div class="thought-peek-text">' + renderMultilineEscapedHtml(flExcerpt) + '</div>') : '') +
        '</div>';
      }).join("") +
    '</div>';
  } else if (isLoading) {
    floorsHtml = '<div class="thought-peek-empty">正在拉取各方观点摘要…</div>';
  } else {
    floorsHtml = '<div class="thought-peek-empty">暂无可显示的楼层发言，可点击下方「打开完整议题页」查看或发起新发言。</div>';
  }

  var footerHtml =
    '<div class="peek-sticky-footer">' +
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<a class="btn-mini primary" href="' + escapeHtml(openHref) + '" data-thought-open="' + escapeHtml(tid) + '">打开完整议题页</a>' +
        '<button type="button" class="btn-mini" data-thought-delegate="' + escapeHtml(tid) + '"' + (delegating ? ' disabled' : '') + '>' + (delegating ? '核对原文中…' : '转为任务') + '</button>' +
        '<button type="button" class="btn-mini" data-thought-rethink="' + escapeHtml(tid) + '"' + (rethinking ? ' disabled' : '') + '>' + (rethinking ? '复查发起中…' : '独立复查') + '</button>' +
      '</div>' +
    '</div>';

  bodyEl.innerHTML =
    '<div class="peek-ticket-section">' +
      badgesHtml +
      '<div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary);line-height:1.45;overflow-wrap:anywhere">' + escapeHtml(titleText) + '</div>' +
      (questionText && questionText !== titleText
        ? '<div class="thought-peek-question">' + renderMultilineEscapedHtml(questionText) + '</div>'
        : '') +
    '</div>' +
    '<div class="peek-ticket-section">' +
      conclusionHtml +
    '</div>' +
    '<div class="peek-ticket-section">' +
      '<div class="peek-ticket-section-title">各方观点摘要（' + floors.length + ' 条）</div>' +
      floorsHtml +
    '</div>' +
    footerHtml;
}

function openThoughtDetailDrawer(topicId, triggerEl) {
  var tid = String(topicId || "").trim();
  if (!tid) return Promise.resolve(null);
  state.peekThoughtTopicId = tid;
  if (triggerEl) {
    state.lastFocusBeforePeek = triggerEl;
    state.lastFocusBeforeOverlay = triggerEl;
  }
  openSidePeek("thought", { topicId: tid, triggerEl: triggerEl });
  renderThoughtDetailSidePeek(tid);
  if (state.activeView === "home") renderHomeStage();
  if (state.activeView === "collab") renderCollabStage();

  if (state.thoughtReadingIds && state.thoughtReadingIds[tid]) return Promise.resolve(null);
  if (!state.thoughtReadingIds) state.thoughtReadingIds = {};
  state.thoughtReadingIds[tid] = true;
  renderThoughtDetailSidePeek(tid);
  return fetchJson("/api/exoskeleton/thought", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "read", topicId: tid }),
    timeoutMs: 8000
  }).then(function (res) {
    delete state.thoughtReadingIds[tid];
    var parsed = null;
    if (res && res.ok && res.data && res.data.ok !== false) {
      parsed = {
        topic: res.data.topic || null,
        floors: Array.isArray(res.data.floors) ? res.data.floors : [],
        pendingVerifications: Array.isArray(res.data.pendingVerifications) ? res.data.pendingVerifications : [],
        conclusion: res.data.conclusion || null
      };
      if (!state.thoughtDetailsById) state.thoughtDetailsById = {};
      state.thoughtDetailsById[tid] = parsed;
    } else {
      showToast((res && res.data && res.data.error) || (res && res.error) || "暂未能读取该议题完整记录，已展示本地摘要");
    }
    if (state.peekMode === "thought" && state.peekThoughtTopicId === tid) {
      renderThoughtDetailSidePeek(tid);
    }
    if (state.activeView === "home") renderHomeStage();
    if (state.activeView === "collab") renderCollabStage();
    return parsed;
  });
}

if (typeof renderSidePeek === "function") {
  var _exoBaseRenderSidePeekThought = renderSidePeek;
  renderSidePeek = function () {
    if (state.peekMode === "thought") {
      renderThoughtDetailSidePeek(state.peekThoughtTopicId);
      return;
    }
    return _exoBaseRenderSidePeekThought.apply(this, arguments);
  };
}

if (typeof readThoughtTopicDetail === "function") {
  var _exoBaseReadThoughtDetail = readThoughtTopicDetail;
  readThoughtTopicDetail = function (topicId, opts) {
    return Promise.resolve(_exoBaseReadThoughtDetail(topicId, opts)).then(function (parsed) {
      if (state.peekMode === "thought" && String(state.peekThoughtTopicId || "") === String(topicId || "").trim()) {
        renderThoughtDetailSidePeek(state.peekThoughtTopicId);
      }
      return parsed;
    });
  };
}

if (typeof refreshThoughtModels === "function") {
  var _thoughtModelsReqToken = 0;
  refreshThoughtModels = function (force) {
    var nowMs = Date.now();
    var stuckTooLong = Boolean(state.thoughtModelsLoading && state.thoughtModelsLoadingStartedAt && (nowMs - state.thoughtModelsLoadingStartedAt > 4200));
    if (state.thoughtModelsLoading && !force && !stuckTooLong) return Promise.resolve();
    if (!force && state.thoughtModelsLoaded && Array.isArray(state.thoughtModels) && state.thoughtModels.length > 0) {
      return Promise.resolve();
    }
    var reqToken = ++_thoughtModelsReqToken;
    state.thoughtModelsLoading = true;
    state.thoughtModelsLoadingStartedAt = nowMs;
    state.thoughtModelsError = "";
    if (typeof renderHomeQuickThoughtPanel === "function") renderHomeQuickThoughtPanel();

    var fallbackDone = false;
    var applyFallback = function (reasonMsg) {
      if (fallbackDone || reqToken !== _thoughtModelsReqToken) return;
      fallbackDone = true;
      state.thoughtModelsLoading = false;
      state.thoughtModelsLoadingStartedAt = 0;
      state.thoughtModelsLoaded = true;
      var cachedModels = Array.isArray(state.thoughtModels) ? state.thoughtModels : [];
      if (cachedModels.length === 0 && typeof buildFallbackHostThoughtModels === "function") {
        state.thoughtModels = buildFallbackHostThoughtModels();
      }
      state.thoughtModelsError = state.thoughtModels.length > 0
        ? ""
        : (reasonMsg || "暂未拉取到细分模型，可直接用默认两位盲评发送");
      if (typeof renderHomeQuickThoughtPanel === "function") renderHomeQuickThoughtPanel();
    };

    var guardTimer = setTimeout(function () {
      applyFallback("读取模型超时，已切回本机默认可用宿主");
    }, 4000);

    return fetchJson("/api/exoskeleton/thought", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "models" }),
      timeoutMs: 4000
    }).then(function (res) {
      clearTimeout(guardTimer);
      if (reqToken !== _thoughtModelsReqToken) return;
      fallbackDone = true;
      state.thoughtModelsLoading = false;
      state.thoughtModelsLoadingStartedAt = 0;
      state.thoughtModelsLoaded = true;
      if (res && res.status === 404) {
        if (!Array.isArray(state.thoughtModels) || state.thoughtModels.length === 0) {
          state.thoughtModels = typeof buildFallbackHostThoughtModels === "function" ? buildFallbackHostThoughtModels() : [];
        }
        state.thoughtModelsError = state.thoughtModels.length > 0
          ? ""
          : "当前本机服务暂未返回细分模型，可直接用默认两位盲评";
      } else if (res && res.ok && res.data && res.data.ok !== false && Array.isArray(res.data.models) && res.data.models.length > 0) {
        state.thoughtModels = res.data.models.filter(Boolean);
        state.thoughtModelsError = "";
      } else {
        if (!Array.isArray(state.thoughtModels) || state.thoughtModels.length === 0) {
          state.thoughtModels = typeof buildFallbackHostThoughtModels === "function" ? buildFallbackHostThoughtModels() : [];
        }
        state.thoughtModelsError = state.thoughtModels.length > 0
          ? ""
          : ((res && res.data && res.data.error) || (res && res.error) || "暂未能获取可用模型列表");
      }
      if (typeof renderHomeQuickThoughtPanel === "function") renderHomeQuickThoughtPanel();
    }, function () {
      clearTimeout(guardTimer);
      applyFallback("读取模型失败，已切回本机默认可用宿主");
    });
  };
}

/* ===== Runtime Human-Friendly Copy Polish for Rendered Cards, Metrics & Paths (QA-14) ===== */
function polishHumanVisibleDom(rootEl) {
  if (!rootEl || typeof rootEl.querySelectorAll !== "function") return;
  try {
    // 1. Humanize raw snake_case workflow metric keys (e.g. audit_warning_count -> 核查告警数)
    var metricKeys = rootEl.querySelectorAll(".wf-metric-key");
    for (var mi = 0; mi < metricKeys.length; mi += 1) {
      var mk = metricKeys[mi];
      if (!mk || mk.getAttribute("data-exo-metric-humanized") === "1") continue;
      var rawKey = String(mk.textContent || "").trim();
      var zhKey = typeof humanizeMetricKey === "function" ? humanizeMetricKey(rawKey) : rawKey;
      mk.setAttribute("data-exo-metric-humanized", "1");
      if (zhKey && zhKey !== rawKey) {
        if (!mk.getAttribute("title")) mk.setAttribute("title", "原始指标：" + rawKey);
        mk.textContent = zhKey;
      }
    }

    // 2. Replace bare exo_organ, raw wf-xxx run IDs, internal node slugs, and long absolute paths in safe display elements
    var targets = rootEl.querySelectorAll(".peek-ticket-meta-val, .pill-chip, .wb-widget-body span, .wb-widget-body div, .wf-run-title, .wf-round-summary, .wf-muted-time, .wf-start-form-hint, .tk-track-title, .tk-track-done-title");
    for (var ti = 0; ti < targets.length; ti += 1) {
      var el = targets[ti];
      if (!el || el.children && el.children.length > 0) continue;
      if (el.getAttribute && el.getAttribute("data-exo-humanized") === "1") continue;
      var txt = String(el.textContent || "").trim();
      if (!txt) continue;
      var next = txt;
      if (/\bexo_organ\b/i.test(next)) {
        next = next.replace(/\bexo_organ\b/gi, "外骨骼调度");
      }
      if (/^wf-[a-z0-9_-]{5,}$/i.test(next)) {
        if (!el.getAttribute("title")) el.setAttribute("title", next);
        next = "本轮工作流";
      } else if (/\bwf-[a-z0-9]{4,}(?:-[a-z0-9]+)*\b/i.test(next)) {
        if (!el.getAttribute("title")) el.setAttribute("title", txt);
        next = next.replace(/\bwf-[a-z0-9]{4,}(?:-[a-z0-9]+)*\b/gi, "本轮工作流");
      }
      if (el.classList && el.classList.contains("peek-ticket-meta-val") && typeof isSlugLikeNodeId === "function" && isSlugLikeNodeId(next)) {
        var resolvedTitle = typeof resolveFriendlyNodeTitle === "function" ? resolveFriendlyNodeTitle(next) : next;
        if (resolvedTitle && resolvedTitle !== next) {
          if (!el.getAttribute("title")) el.setAttribute("title", resolvedTitle + " (" + next + ")");
          next = resolvedTitle;
        }
      }
      if (/^[A-Za-z]:[\\/]/.test(next) || /^\/(?:Users|home|var|tmp|opt|mnt|Volumes)\//i.test(next)) {
        var shortP = typeof shortenAbsolutePathForDisplay === "function" ? shortenAbsolutePathForDisplay(next) : next;
        if (shortP && shortP !== next) {
          if (!el.getAttribute("title")) el.setAttribute("title", next);
          next = shortP;
        }
      }
      if (next !== txt) {
        el.textContent = next;
      }
      if (el.setAttribute) el.setAttribute("data-exo-humanized", "1");
    }
  } catch (e) {}
}

function attachHumanCopyPolishObservers() {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return;
  if (typeof window !== "undefined" && window.__exoHumanPolishBound) return;
  if (typeof window !== "undefined") window.__exoHumanPolishBound = true;
  var containerIds = ["collabContent", "sidePeek", "workbenchWidgetsBox", "viewBlueprint"];
  for (var i = 0; i < containerIds.length; i += 1) {
    (function (cid) {
      var node = $(cid);
      if (!node) return;
      var running = false;
      var run = function () {
        if (running) return;
        running = true;
        try { polishHumanVisibleDom(node); } finally { running = false; }
      };
      run();
      try {
        var mo = new MutationObserver(run);
        mo.observe(node, { childList: true, subtree: true });
      } catch (e) {}
    })(containerIds[i]);
  }
}

if (typeof openSidePeek === "function") {
  var _exoBaseOpenSidePeek = openSidePeek;
  openSidePeek = function (mode, opts) {
    var cfg = (opts && typeof opts === "object") ? opts : {};
    if (!state.peekMode) {
      var originPeek = captureOverlayFocusOrigin(cfg.triggerEl || state.lastFocusBeforePeek || null);
      if (originPeek) {
        state.lastFocusBeforePeek = originPeek;
        state.lastFocusBeforeOverlay = originPeek;
      }
    }
    if (mode === "thought" && cfg.topicId) state.peekThoughtTopicId = String(cfg.topicId).trim();
    if (mode === "ticket" && cfg.ticketId) state.peekTicketId = String(cfg.ticketId).trim();
    if (mode === "playbook") {
      var pPathArg = String(cfg.playbookPath || cfg.playbookId || cfg.path || "").trim();
      if (pPathArg) {
        state.peekPlaybookPath = pPathArg;
        state.peekPlaybookId = pPathArg;
      }
      if (cfg.playbook) state.peekPlaybookItem = cfg.playbook;
    }
    _exoBaseOpenSidePeek(mode, opts);
    var peekEl = $("sidePeek");
    if (peekEl && state.peekMode) {
      try { peekEl.inert = false; } catch (e) {}
      peekEl.removeAttribute("inert");
      peekEl.setAttribute("aria-hidden", "false");
    }
    var bodyElNow = $("peekBody");
    var bodyEmpty = Boolean(!bodyElNow || !bodyElNow.innerHTML || !bodyElNow.innerHTML.trim());
    if (state.peekMode === "thought") {
      renderThoughtDetailSidePeek(state.peekThoughtTopicId);
    } else if (state.peekMode === "ticket" && bodyEmpty && typeof renderFallbackTicketPeek === "function") {
      renderFallbackTicketPeek(state.peekTicketId);
    } else if (state.peekMode === "playbook" && bodyEmpty && typeof renderFallbackPlaybookPeekIfEmpty === "function") {
      renderFallbackPlaybookPeekIfEmpty(state.peekPlaybookPath || state.peekPlaybookId);
    }
    if (peekEl && state.peekMode) {
      setTimeout(function () {
        if (!state.peekMode || peekEl.classList.contains("closed")) return;
        if (document.activeElement && peekEl.contains(document.activeElement)) return;
        var focusTarget = $("closePeekBtn") || (peekEl.querySelector ? peekEl.querySelector('button:not([disabled]), input:not([disabled]), textarea:not([disabled])') : null);
        if (focusTarget && typeof focusTarget.focus === "function") {
          try { focusTarget.focus({ preventScroll: true }); } catch (e) {}
        }
      }, 20);
    }
  };
}

if (typeof closeSidePeek === "function") {
  var _exoBaseCloseSidePeek = closeSidePeek;
  closeSidePeek = function (opts) {
    var wasThoughtPeek = state.peekMode === "thought";
    var retEl = state.lastFocusBeforePeek || state.peekReturnFocusEl || state.lastFocusBeforeOverlay || null;
    state.lastFocusBeforePeek = null;
    state.peekThoughtTopicId = "";
    state.peekPlaybookId = "";
    state.peekPlaybookPath = "";
    state.peekPlaybookItem = null;
    state.sidePeek = null;
    if (opts && opts.skipFocusRestore) {
      state.peekReturnFocusEl = null;
    }
    _exoBaseCloseSidePeek();
    if (wasThoughtPeek && state.activeView === "home") renderHomeStage();
    if (wasThoughtPeek && state.activeView === "collab") renderCollabStage();
    var peekEl = $("sidePeek");
    if (peekEl) {
      try { peekEl.inert = true; } catch (e) {}
      peekEl.setAttribute("inert", "");
      peekEl.setAttribute("aria-hidden", "true");
    }
    if (!(opts && opts.skipFocusRestore) && retEl && document.activeElement !== retEl) {
      restoreOverlayFocus(retEl);
    }
    if (typeof syncInspectorToggleUi === "function") syncInspectorToggleUi();
  };
}

if (typeof setActiveView === "function") {
  var _exoBaseSetActiveView = setActiveView;
  setActiveView = function (viewId, opts) {
    var prev = state.activeView;
    _exoBaseSetActiveView(viewId, opts);
    if (state._exoBooted && state.activeView && state.activeView !== prev && typeof recordRecentViewVisit === "function") {
      recordRecentViewVisit(state.activeView);
    }
    if (state.activeView === "memory" && !state.playbooksLoaded && typeof refreshPlaybooks === "function") {
      refreshPlaybooks(true);
    }
    if (typeof syncInspectorToggleUi === "function") syncInspectorToggleUi();
  };
}

function handleDetectedUiUpdate(parsed) {
  if (!parsed || typeof parsed !== "object") return;
  var kind = String(parsed.kind || "").trim().toLowerCase();
  var targets = Array.isArray(parsed.targets) ? parsed.targets : null;
  var nextBuildId = typeof parsed.uiBuildId === "string" ? parsed.uiBuildId.trim() : "";

  // Pure capability/catalog copy update: silently re-fetch data without reloading the page.
  if (kind === "catalog") {
    refreshCapabilityCatalog();
    refreshCrossHarnessExtras();
    return;
  }

  // Sub-iframe-only update (e.g. ["rooms"] or ["swarm"]): parent shell stays untouched.
  if (targets && targets.length > 0 && targets.indexOf("cockpit") < 0 && targets.indexOf("all") < 0) {
    return;
  }

  var pageBuildId = String((typeof window !== "undefined" && window.__EXO_UI_BUILD_ID__) || getCurrentPageBuildId() || "").trim();
  if (nextBuildId && pageBuildId && nextBuildId !== pageBuildId) {
    scheduleAutoUiReload(nextBuildId);
  } else if (!nextBuildId) {
    refreshHealthMeta();
  }
}

/* ===== Pure SSE Event-Driven Live Sync (Zero Polling Timers, Single Shared SSE -> Embedded Iframes) ===== */
function parseSseEventPayload(raw) {
  if (raw == null || raw === "") return null;
  if (typeof raw === "object") return raw;
  try { return JSON.parse(String(raw)); } catch (e) { return { raw: String(raw) }; }
}

function forwardSseToEmbeddedFrames(eventName, rawData) {
  var targetOrigin = typeof getSameOrigin === "function" ? getSameOrigin() : "";
  if (!targetOrigin) return;
  var parsed = parseSseEventPayload(rawData);
  var msg = { type: "exo:sse", event: eventName, data: parsed };
  var roomsFrame = $("roomsEmbeddedFrame");
  if (roomsFrame && roomsFrame.contentWindow && state.roomsFrameLoaded) {
    try { roomsFrame.contentWindow.postMessage(msg, targetOrigin); } catch (e) {}
  }
  var swarmFrame = $("swarmEmbeddedFrame");
  if (swarmFrame && swarmFrame.contentWindow && state.swarmFrameLoaded) {
    try { swarmFrame.contentWindow.postMessage(msg, targetOrigin); } catch (e) {}
  }
}

function scheduleSseReconnect() {
  if (state.sseReconnectTimer || document.hidden) return;
  var attempt = Math.min(6, Number(state.sseReconnectAttempt) || 0);
  state.sseReconnectAttempt = attempt + 1;
  var delayMs = Math.min(6000, 1000 * Math.pow(2, Math.min(attempt, 3)));
  state.sseReconnectTimer = setTimeout(function () {
    state.sseReconnectTimer = null;
    if (!document.hidden) connectSse();
  }, delayMs);
}

function connectSse() {
  if (typeof EventSource !== "function") return;
  if (state.sseReconnectTimer) {
    clearTimeout(state.sseReconnectTimer);
    state.sseReconnectTimer = null;
  }
  if (state.sseSource) {
    try { state.sseSource.close(); } catch (e) {}
    state.sseSource = null;
  }
  if (!state.sseUnloadHooked) {
    state.sseUnloadHooked = true;
    window.addEventListener("beforeunload", function () {
      if (state.sseReconnectTimer) {
        clearTimeout(state.sseReconnectTimer);
        state.sseReconnectTimer = null;
      }
      if (state.sseSource) {
        try { state.sseSource.close(); } catch (e) {}
        state.sseSource = null;
      }
    });
  }
  try {
    var es = new EventSource(withWorkspaceQuery(API + "/events"));
    state.sseSource = es;
    var sseRefreshTimer = null;
    var onState = function () {
      if (sseRefreshTimer) return;
      sseRefreshTimer = setTimeout(function () {
        sseRefreshTimer = null;
        refreshWorkbenchState();
        refreshWorkspacesOverview();
        refreshCustomRoomGroups();
        refreshVitals(false);
        refreshMobileHosts();
      }, 260);
    };
    es.addEventListener("draft.updated", function (ev) {
      var parsed = parseSseEventPayload(ev && ev.data);
      forwardSseToEmbeddedFrames("draft.updated", parsed);
      handleIncomingDraftSse(parsed);
    });
    es.addEventListener("shell.updated", function (ev) {
      forwardSseToEmbeddedFrames("shell.updated", ev && ev.data);
      onState();
      refreshOnboarding();
      refreshDesktopDiscovery();
      refreshCrossHarnessExtras();
    });
    es.addEventListener("state.changed", function (ev) {
      forwardSseToEmbeddedFrames("state.changed", ev && ev.data);
      onState();
    });
    es.addEventListener("blueprint.updated", onState);
    es.addEventListener("preview.updated", function () {
      onState();
      if (state.activeView === "preview") refreshActivePreviewSurface(true);
    });
    es.addEventListener("preview.approved", onState);
    es.addEventListener("ticket.dispatched", onState);
    es.addEventListener("ticket.released", onState);
    es.addEventListener("ticket.submitted", onState);
    es.addEventListener("ticket.completed", onState);
    es.addEventListener("ticket.reworked", onState);
    es.addEventListener("artifact.human_modified", onState);
    es.addEventListener("task.handoff_ready", function () { onState(); refreshHandoffReadyItems(); });
    es.addEventListener("task.handoff_acked", function () { refreshHandoffReadyItems(); });
    es.addEventListener("thought.updated", function (ev) {
      forwardSseToEmbeddedFrames("thought.updated", ev && ev.data);
      refreshThoughtTopics();
    });
    es.addEventListener("surface.updated", function () { refreshSurfaceState(); });
    es.addEventListener("safety.emergency_stop", function () { refreshSafetyStatus(); });
    es.addEventListener("safety.resumed", function () { refreshSafetyStatus(); });
    es.addEventListener("policy.updated", function () { refreshCrossHarnessExtras(); });
    es.addEventListener("policy.alert_held", function () { refreshCrossHarnessExtras(); });
    es.addEventListener("review.compared", function () { refreshCrossHarnessExtras(); refreshWorkspacesOverview(); });
    es.addEventListener("review.resolved", function () { refreshCrossHarnessExtras(); refreshWorkspacesOverview(); });
    var onSessionEvent = function (name) {
      return function (ev) {
        forwardSseToEmbeddedFrames(name, ev && ev.data);
        refreshCrossHarnessExtras();
        refreshCustomRoomGroups();
      };
    };
    es.addEventListener("session.message_sent", onSessionEvent("session.message_sent"));
    es.addEventListener("session.message_queued", onSessionEvent("session.message_queued"));
    es.addEventListener("session.message_injected", onSessionEvent("session.message_injected"));
    es.addEventListener("session.delivery_acked", onSessionEvent("session.delivery_acked"));
    es.addEventListener("room.updated", function (ev) {
      forwardSseToEmbeddedFrames("room.updated", ev && ev.data);
      refreshCustomRoomGroups();
      refreshWorkbenchState();
    });
    es.addEventListener("room.needs_human", function (ev) {
      forwardSseToEmbeddedFrames("room.needs_human", ev && ev.data);
      try {
        var parsed = ev && ev.data ? JSON.parse(ev.data) : null;
        if (parsed && parsed.messageId) {
          var prev = Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman : [];
          if (!prev.some(function (x) { return x && x.messageId === parsed.messageId; })) {
            state.roomNeedsHuman = [parsed].concat(prev).slice(0, 8);
          }
          showToast((parsed.from || "群成员") + " 在群里等你指示");
        }
      } catch (e) {}
      refreshCustomRoomGroups();
      refreshSurfaceState();
      renderGlobalBadges();
      renderSidebarSessions();
      renderSideWorkbench();
    });
    var onTeamSwarmEvent = function (name) {
      return function (ev) {
        forwardSseToEmbeddedFrames(name, ev && ev.data);
      };
    };
    es.addEventListener("team_swarm", onTeamSwarmEvent("team_swarm"));
    es.addEventListener("team_swarm.updated", onTeamSwarmEvent("team_swarm.updated"));
    var onUiHotEvent = function (evName) {
      return function (ev) {
        var parsed = parseSseEventPayload(ev && ev.data);
        forwardSseToEmbeddedFrames(evName, parsed);
        handleDetectedUiUpdate(parsed);
      };
    };
    es.addEventListener("ui.updated", onUiHotEvent("ui.updated"));
    es.addEventListener("ui.hot_changed", onUiHotEvent("ui.hot_changed"));
    var sseOpenedOnce = false;
    es.onopen = function () {
      var wasDisconnected = state.sseDisconnected === true;
      state.sseDisconnected = false;
      state.sseReconnectAttempt = 0;
      if ($("bottomStatusText")) $("bottomStatusText").textContent = "本机服务运行中";
      forwardSseToEmbeddedFrames("sse.open", { connected: true, reconnect: sseOpenedOnce || wasDisconnected, at: Date.now() });
      // Auto-push any drafts edited while offline, then reconcile active inputs.
      flushAllDirtyDrafts().then(function () {
        reconcileActiveDraftBindings();
      });
      if (sseOpenedOnce || wasDisconnected) {
        refreshHealthMeta();
        onState();
      }
      sseOpenedOnce = true;
    };
    es.onerror = function () {
      state.sseDisconnected = true;
      if ($("bottomStatusText")) $("bottomStatusText").textContent = "本机服务重连中（草稿已本地保存）";
      forwardSseToEmbeddedFrames("sse.error", { connected: false, at: Date.now() });
      // Never block or clear inputs while daemon restarts; rebuild EventSource with backoff if closed.
      if (es.readyState === 2) {
        scheduleSseReconnect();
      }
    };
    es.addEventListener("extensions.updated", function () { refreshCrossHarnessExtras(); });
    es.addEventListener("extensions.view_replaced", function () { refreshCrossHarnessExtras(); refreshSpaces(); });
    es.addEventListener("space.created", function () { refreshSpaces(); });
    es.addEventListener("space.recipe_updated", function () { refreshSpaces(); });
    es.addEventListener("space.deleted", function () { refreshSpaces(); });
    es.addEventListener("workspaces.updated", function () { refreshSpaces(); refreshWorkbenchState(); refreshWorkspacesOverview(); });
    es.addEventListener("web_ai.session_connected", function () { refreshWebAiStatus(); refreshCrossHarnessExtras(); });
    es.addEventListener("web_ai.session_disconnected", function () { refreshWebAiStatus(); refreshCrossHarnessExtras(); });
    es.addEventListener("web_ai.message_replied", function () { refreshWebAiStatus(); });
    es.addEventListener("question.snoozed", function () { refreshWorkspacesOverview(); renderHomeStage(); });
    es.addEventListener("frp.started", function () { refreshFrpConfig(); refreshRemoteStatus(); });
    es.addEventListener("frp.config.updated", function () { refreshFrpConfig(); refreshRemoteStatus(); });
    es.addEventListener("mobile.relay.result", function () { refreshMobileHosts(); });
    es.addEventListener("e2ee.stream.connected", function () { refreshMobileHosts(); });
    es.addEventListener("e2ee.stream.disconnected", function () { refreshMobileHosts(); });
    es.addEventListener("mobile.usb_ignited", function () { refreshMobileHosts(); });
  } catch (e) {}
}

/* ===== Bootstrap ===== */
var refreshInFlight = null;
function triggerFullRefresh() {
  if (refreshInFlight) return refreshInFlight;
  refreshInFlight = Promise.all([
    refreshHealthMeta(),
    refreshVitals(false),
    refreshWorkbenchState(),
    refreshWorkspacesOverview(),
    refreshSpaces(),
    refreshCustomRoomGroups(),
    refreshWebAiStatus(),
    refreshMemoryCards(),
    refreshUndoList(),
    refreshMobileHosts(),
    refreshSurfaceState(),
    refreshHandoffReadyItems(),
    refreshThoughtTopics(),
    refreshSafetyStatus(),
    refreshBlindReview(),
    refreshCrossHarnessExtras(),
    refreshDesktopDiscovery(),
    refreshLocalAssets(false)
  ]).then(function () { refreshInFlight = null; }, function () { refreshInFlight = null; });
  return refreshInFlight;
}

var visibleRefreshInFlight = null;
function triggerVisibleRefresh() {
  if (visibleRefreshInFlight) return visibleRefreshInFlight;
  if (state.sseSource && state.sseSource.readyState === 2) {
    connectSse();
  }
  flushAllDirtyDrafts().then(function () { reconcileActiveDraftBindings(); });
  var tasks = [refreshHealthMeta(), refreshSafetyStatus()];
  var v = state.activeView;
  if (v === "rooms") {
    tasks.push(refreshCustomRoomGroups());
    forwardSseToEmbeddedFrames("sse.status", { connected: Boolean(state.sseSource && state.sseSource.readyState !== 2), visible: true, at: Date.now() });
  } else if (v === "swarm") {
    forwardSseToEmbeddedFrames("sse.status", { connected: Boolean(state.sseSource && state.sseSource.readyState !== 2), visible: true, at: Date.now() });
  } else if (v === "home") {
    tasks.push(refreshWorkbenchState(), refreshWorkspacesOverview(), refreshSpaces(), refreshSurfaceState(), refreshHandoffReadyItems(), refreshThoughtTopics());
  } else if (v === "blueprint" || v === "preview") {
    tasks.push(refreshWorkbenchState());
  } else if (v === "collab") {
    tasks.push(refreshSurfaceState(), refreshHandoffReadyItems(), refreshThoughtTopics(), refreshWorkbenchState());
  } else if (v === "memory") {
    tasks.push(refreshMemoryCards(), refreshBlindReview());
  } else if (v === "vault") {
    tasks.push(refreshUndoList(), refreshCrossHarnessExtras());
  } else if (v === "local_apps") {
    tasks.push(refreshLocalAssets(false));
  } else if (v === "connect") {
    tasks.push(refreshMobileHosts());
  } else {
    tasks.push(refreshWorkbenchState());
  }
  visibleRefreshInFlight = Promise.all(tasks).then(
    function () { visibleRefreshInFlight = null; },
    function () { visibleRefreshInFlight = null; }
  );
  return visibleRefreshInFlight;
}

function init() {
  if (isDesktopApp() || (!isEmbeddedHost() && Boolean(getDesktopBridge()))) {
    document.documentElement.classList.add("is-desktop-app");
    var shellNode = document.querySelector(".cockpit-shell");
    if (shellNode) shellNode.classList.add("is-desktop-app");
  }
  state.advancedPorts = readPref(ADV_KEY) === "1";

  var params = new URLSearchParams(window.location.search || "");
  var qWs = params.get("workspaceDir");
  if (qWs && qWs.trim()) state.selectedWorkspaceDir = qWs.trim();
  else if (BOOT && typeof BOOT.workspaceDir === "string" && BOOT.workspaceDir.trim()) state.selectedWorkspaceDir = BOOT.workspaceDir.trim();

  var qVer = params.get("versionId");
  if (qVer && qVer.trim()) state.activePreviewVersionId = qVer.trim();

  var qTheme = params.get("theme");
  var docTheme = document.documentElement.getAttribute("data-theme");
  if (qTheme === "dark" || qTheme === "light") applyTheme(qTheme, false);
  else applyTheme(docTheme === "dark" ? "dark" : "light", false);

  if (params.get("advanced") === "1") state.advancedPorts = true;
  applyAdvancedPrefs();

  var reloadSnap = consumeReloadStateSnapshot();
  if (reloadSnap && reloadSnap.selectedWorkspaceDir && !qWs) {
    state.selectedWorkspaceDir = String(reloadSnap.selectedWorkspaceDir).trim();
  }
  if (reloadSnap && reloadSnap.activeSpaceId) {
    state.activeSpaceId = String(reloadSnap.activeSpaceId).trim();
  }
  if (reloadSnap && reloadSnap.roomsFrameTargetDir) {
    state.roomsFrameTargetDir = String(reloadSnap.roomsFrameTargetDir).trim();
  }

  var qView = params.get("viewTab") || params.get("panel") || "";
  var validViews = { home: 1, rooms: 1, swarm: 1, blueprint: 1, preview: 1, collab: 1, memory: 1, vault: 1, local_apps: 1, connect: 1 };
  var initialView = validViews[qView]
    ? qView
    : ((reloadSnap && validViews[reloadSnap.activeView]) ? reloadSnap.activeView : "home");
  setSidebarOpen(!isEmbeddedHost() && !isNarrowDrawerViewport());

  bindEvents();
  registerHomeQuickDraftBinding();
  reconcileDraftScope("home:quick");
  initPaneResizers();
  syncDesktopPickerVisibility();
  syncAutoLaunchSetting();
  enhanceCustomDirPicker();
  if (hasDesktopPickDirectory() && typeof MutationObserver === "function" && $("desktopDiscoverBox")) {
    try {
      var discoverObs = new MutationObserver(function () { enhanceCustomDirPicker(); });
      discoverObs.observe($("desktopDiscoverBox"), { childList: true, subtree: true });
    } catch (e) {}
  }
  applySpaceLayoutForKey(getActiveSpaceKey());
  if (!isNarrowDrawerViewport() && !isEmbeddedHost() && typeof readPref === "function" && typeof INSPECTOR_COLLAPSED_KEY === "string") {
    var savedInspector = readPref(INSPECTOR_COLLAPSED_KEY);
    if (savedInspector === "1" || savedInspector === "0") {
      state.workbenchCollapsed = savedInspector === "1";
      syncLayoutCssVars();
    }
  }
  if (typeof syncPlatformShortcutHints === "function") syncPlatformShortcutHints();
  if (typeof syncInspectorToggleUi === "function") syncInspectorToggleUi();
  if (typeof loadRecentCmdkItems === "function") loadRecentCmdkItems();
  window.__EXO_TRIGGER_REFRESH__ = triggerFullRefresh;
  setActiveView(initialView, initialView === "rooms" && state.roomsFrameTargetDir ? { workspaceDir: state.roomsFrameTargetDir } : undefined);
  state._exoBooted = true;
  if (reloadSnap && reloadSnap.peekMode === "session") {
    state.peekRelayMode = reloadSnap.peekRelayMode === "handoff" ? "handoff" : "direct";
    openSidePeek("session", { hostId: reloadSnap.peekHostId || "auto", sessionId: reloadSnap.selectedSessionId || "__new__" });
    syncActivePeekDraftBinding();
  }
  if (initialView === "local_apps") scanLocalAiDiscovery(false);
  renderAllVisible();
  syncRemoteWebUrlGate(false);

  if (params.get("view") === "classic") openClassicWorkbench();

  Promise.all([
    refreshHealthMeta(),
    refreshVitals(true),
    refreshWorkbenchState(),
    refreshWorkspacesOverview(),
    refreshSpaces(),
    refreshCustomRoomGroups(),
    refreshWebAiStatus(),
    refreshOnboarding(),
    refreshMemoryCards(),
    refreshUndoList(),
    refreshMobilePass(false),
    refreshPairUri(),
    refreshRemoteStatus(),
    refreshFrpConfig(),
    refreshMobileHosts(),
    refreshSurfaceState(),
    refreshHandoffReadyItems(),
    refreshThoughtTopics(),
    refreshSafetyStatus(),
    refreshBlindReview(),
    refreshCrossHarnessExtras(),
    refreshDesktopDiscovery(),
    refreshLocalAssets(false),
    typeof refreshPlaybooks === "function" ? refreshPlaybooks(true) : Promise.resolve()
  ]);

  // Keep in-flight text edits safe across SSE re-renders & sync unified peek drafts & playbook form drafts.
  var syncPlaybookFieldInput = function (el) {
    if (!el || typeof el.getAttribute !== "function") return false;
    var pbField = el.getAttribute("data-playbook-field");
    if (!pbField) return false;
    if (typeof ensurePlaybookFallbackState === "function") ensurePlaybookFallbackState();
    var d = state.playbookDraft || (state.playbookDraft = { kind: "playbook", title: "", summary: "", appliesToText: "", body: "" });
    if (pbField === "kind") d.kind = typeof normalizePlaybookKind === "function" ? normalizePlaybookKind(el.value) : String(el.value || "playbook");
    else if (pbField === "title") d.title = String(el.value || "");
    else if (pbField === "summary" || pbField === "trigger") d.summary = String(el.value || "");
    else if (pbField === "appliesTo" || pbField === "tags") d.appliesToText = String(el.value || "");
    else if (pbField === "body" || pbField === "content") d.body = String(el.value || "");
    if (typeof ensurePlaybooksState === "function") {
      var pbUi = ensurePlaybooksState();
      if (pbField === "kind") pbUi.draftKind = d.kind;
      else if (pbField === "title") pbUi.draftTitle = d.title;
      else if (pbField === "summary" || pbField === "trigger") pbUi.draftSummary = d.summary;
      else if (pbField === "appliesTo" || pbField === "tags") pbUi.draftAppliesTo = typeof parsePlaybookAppliesTo === "function" ? parsePlaybookAppliesTo(d.appliesToText) : [];
      else if (pbField === "body" || pbField === "content") pbUi.draftBody = d.body;
    }
    if (state.playbookFormError && typeof setPlaybookFormValidationError === "function") {
      setPlaybookFormValidationError("");
    }
    return true;
  };
  document.addEventListener("change", function (ev) {
    syncPlaybookFieldInput(ev && ev.target);
  });
  document.addEventListener("input", function (ev) {
    var el = ev && ev.target;
    if (!el) return;
    if (syncPlaybookFieldInput(el)) return;
    if (!el.id) return;
    if (el.id === "wbPersonaTextarea") {
      state.personaDraftBySpace[getActiveSpaceKey()] = el.value;
    } else if (el.id === "compareResolveNoteInput" && state.activeCompareId) {
      state.compareResolveNoteById[state.activeCompareId] = el.value;
    } else if (el.id.indexOf("webAiSendInput-") === 0) {
      var pid = el.id.slice("webAiSendInput-".length);
      if (pid) state.webAiDraftByProvider[pid] = el.value;
    } else if ((el.id === "peekMsgInput" || el.id === "peekHandoffTitle") && state.peekMode === "session") {
      var pk = getPeekDraftScopeKey(state.peekHostId || "auto", state.selectedSessionId || "__new__", state.peekRelayMode || "direct");
      var pMsg = $("peekMsgInput");
      var pTitle = $("peekHandoffTitle");
      var pMode = state.peekRelayMode || "direct";
      var pMeta = pMode === "handoff" ? { mode: "handoff", title: pTitle ? pTitle.value : "" } : { mode: "direct" };
      recordLocalInputDraft(pk, pMsg ? pMsg.value : "", pMeta);
    }
  });

  // Listen for embedded iframe draft state and SSE heartbeat pings (single shared SSE bridge).
  window.addEventListener("message", function (ev) {
    var myOrigin = typeof getSameOrigin === "function" ? getSameOrigin() : "";
    if (ev.origin && myOrigin && ev.origin !== myOrigin) return;
    var msg = ev && ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "exo:roomDraftDirty") {
      state.roomsDraftDirty = Boolean(msg.dirty);
    } else if (msg.type === "exo:sse.ping" && ev.source && typeof ev.source.postMessage === "function" && myOrigin) {
      try {
        ev.source.postMessage({
          type: "exo:sse",
          event: "sse.pong",
          data: {
            connected: Boolean(state.sseSource && state.sseSource.readyState !== 2),
            readyState: state.sseSource ? state.sseSource.readyState : -1,
            at: Date.now()
          }
        }, myOrigin);
      } catch (e) {}
    }
  });

  document.addEventListener("toggle", function (ev) {
    var el = ev && ev.target;
    if (!el) return;
    if (el.id === "settingsAdvancedFold") {
      state.settingsAdvancedOpen = Boolean(el.open);
      return;
    }
    if (el.classList && el.classList.contains("home-settled-thoughts")) {
      state.homeDiscussionsExpanded = Boolean(el.open);
      var lbl = el.querySelector && el.querySelector(".home-settled-toggle-label");
      if (lbl) lbl.textContent = el.open ? "收起历史" : "展开历史";
      return;
    }
    if (el.classList && el.classList.contains("proj-sess-others-fold")) {
      var foldLbl = el.querySelector && el.querySelector(".proj-sess-fold-toggle");
      if (foldLbl) foldLbl.textContent = el.open ? "收起" : "展开";
      if (typeof repositionProjectSessionsPopover === "function") {
        repositionProjectSessionsPopover();
      }
    }
  }, true);

  attachHumanCopyPolishObservers();
  connectSse();
}

function boot() {
  var hostReady = window.__EXO_HOST_READY__;
  if (hostReady && typeof hostReady.then === "function") {
    var started = false;
    var startOnce = function () { if (!started) { started = true; init(); } };
    var fb = setTimeout(startOnce, 2500);
    hostReady.then(function () { clearTimeout(fb); startOnce(); }, function () { clearTimeout(fb); startOnce(); });
  } else {
    init();
  }
}
