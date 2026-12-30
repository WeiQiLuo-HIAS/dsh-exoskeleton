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
      var openTid = thoughtOpen.getAttribute("data-thought-open");
      if (openTid) openThoughtTopic(openTid);
      return;
    }
    var thoughtRead = t.closest("[data-thought-read]");
    if (thoughtRead) {
      var readTid = thoughtRead.getAttribute("data-thought-read");
      if (readTid) readThoughtTopicDetail(readTid);
      return;
    }
    var thoughtRethink = t.closest("[data-thought-rethink]");
    if (thoughtRethink) {
      var rethinkTid = thoughtRethink.getAttribute("data-thought-rethink");
      if (rethinkTid) rethinkThoughtTopic(rethinkTid);
      return;
    }
    var thoughtDel = t.closest("[data-thought-delegate]");
    if (thoughtDel) {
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
      var spKey = getActiveSpaceKey();
      if (!state.spaceHiddenViews[spKey]) state.spaceHiddenViews[spKey] = {};
      state.spaceHiddenViews[spKey][hideTok] = true;
      persistCurrentSpaceLayout(true);
      fallbackAfterHidingSpaceView(hideTok);
      renderSpaceTabsBar();
      showToast("已从本项目隐藏「" + (SPACE_VIEW_LABELS[hideTok] || hideTok) + "」，随时可在「全部功能」恢复");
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
    if (t.closest("#spaceTabsAddExtBtn")) { openModal("catalogModal"); return; }

    var openExtStage = t.closest("[data-open-ext-stage]");
    if (openExtStage) { closeModal("catalogModal"); openExtensionStage(openExtStage.getAttribute("data-open-ext-stage")); return; }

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
      renderCatalogModal();
      renderSideWorkbench();
      renderSpaceTabsBar();
      saveCurrentSpaceRecipe(
        hasW ? { dismiss: [targetW] } : { restore: [targetW], addWidgets: [targetW] },
        hasW ? "已从当前项目移除卡片" : "已添加到当前项目右侧面板"
      ).then(function (ok) { if (!ok) refreshSpaces(); });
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
      var vTarget = catOpenV.getAttribute("data-catalog-open-view");
      closeModal("catalogModal", { skipFocusRestore: true });
      if (vTarget === "team-swarm" || vTarget === "team_swarm" || vTarget === "swarm") {
        setActiveView("swarm");
      } else if (vTarget === "collab") {
        setActiveView("collab");
      } else {
        setActiveView(mapSpaceViewTokenToStage(vTarget));
      }
      return;
    }

    if (t.closest("[data-catalog-open-sessions]")) {
      closeModal("catalogModal", { skipFocusRestore: true });
      setActiveView("rooms");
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

/* ===== Global Event Registration Coordinator ===== */
function bindEvents() {
  bindDirectControlEvents();
  bindDelegatedClickEvents();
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
    if (state.peekMode === "ticket" && bodyEmpty && typeof renderFallbackTicketPeek === "function") {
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
    var retEl = state.lastFocusBeforePeek || state.peekReturnFocusEl || state.lastFocusBeforeOverlay || null;
    state.lastFocusBeforePeek = null;
    state.peekPlaybookId = "";
    state.peekPlaybookPath = "";
    state.peekPlaybookItem = null;
    state.sidePeek = null;
    if (opts && opts.skipFocusRestore) {
      state.peekReturnFocusEl = null;
    }
    _exoBaseCloseSidePeek();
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
    if (el && el.id === "settingsAdvancedFold") {
      state.settingsAdvancedOpen = Boolean(el.open);
    }
  }, true);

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
