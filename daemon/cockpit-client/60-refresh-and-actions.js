/* Exoskeleton Cockpit Client: SSE/On-Demand Refresh Pipeline & Domain Action Handlers */
/* ===== Data Refresh Pipeline (100% SSE + On-Demand, Zero Periodic Polling) ===== */
function renderAllVisible() {
  syncLayoutCssVars();
  renderTopbarHostCapsules();
  renderWorkspaceSelector();
  renderGlobalBadges();
  renderSidebarSpaces();
  renderSidebarSessions();
  renderSpaceTabsBar();
  renderSideWorkbench();
  renderExtensionWidgets();
  if (state.activeView === "home") renderHomeStage();
  else if (state.activeView === "blueprint") renderBlueprintStage();
  else if (state.activeView === "preview") renderPreviewSwitcher();
  else if (state.activeView === "collab") renderCollabStage();
  else if (state.activeView === "memory") renderMemoryStage();
  else if (state.activeView === "vault") renderVaultStage();
  else if (state.activeView === "local_apps") renderLocalAppsStage();
  else if (state.activeView === "connect") renderConnectHub();
  else if (state.activeView === "ext_stage") renderExtensionStage();
  else if (state.activeView === "compare_stage") renderCompareStage();
  if (state.peekMode) renderSidePeek();
  if ($("catalogModal") && $("catalogModal").classList.contains("open")) renderCatalogModal();
  if ($("webAiModal") && $("webAiModal").classList.contains("open")) renderWebAiModal();
  updateSyncTime();
}

/* ===== Next-Gen Spaces, Capability Toolbox, Extensions, Web-AI & Compare Actions ===== */
function refreshCustomRoomGroups() {
  return fetchJson("/api/exoskeleton/project-room", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "projects" })
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false && Array.isArray(res.data.projects)) {
      state.customRoomGroups = res.data.projects.filter(function (p) {
        return p && (p.isCustomGroup === true || p.kind === "custom" || /^group-[a-z0-9]{4,32}$/.test(String(p.workspaceDir || "")));
      });
      renderSidebarSpaces();
      renderSpaceTabsBar();
    }
  });
}

function selectCustomRoomGroup(groupWs, opts) {
  var gid = String(groupWs || "").trim();
  if (!gid) return;
  state.activeSpaceId = gid;
  renderSidebarSpaces();
  renderSpaceTabsBar();
  switchView("rooms", { workspaceDir: gid });
  if (!(opts && opts.silent)) {
    var hit = (state.customRoomGroups || []).find(function (g) { return g && g.workspaceDir === gid; });
    showToast("已切入自建群聊" + (hit && hit.title ? ("：" + hit.title) : ""));
  }
}

function refreshSpaces() {
  return fetchJson("/api/exoskeleton/spaces").then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      if (Array.isArray(res.data.templates)) state.spaceTemplates = res.data.templates;
      if (Array.isArray(res.data.spaces)) state.spaces = res.data.spaces;
      if (!state.activeSpaceId) {
        var curWs = getTargetWorkspaceDir();
        var hit = (state.spaces || []).find(function (s) { return s && s.workspaceDir && curWs && sameWorkspace(s.workspaceDir, curWs); })
          || (state.spaces || []).find(function (s) { return s && s.isActive; })
          || (state.spaces || [])[0];
        if (hit && hit.spaceId) state.activeSpaceId = hit.spaceId;
      }
      applySpaceLayoutForKey(getActiveSpaceKey());
      renderSidebarSpaces();
      renderSpaceTabsBar();
      renderSideWorkbench();
      if ($("createSpaceModal") && $("createSpaceModal").classList.contains("open")) renderCreateSpaceModal();
      if ($("catalogModal") && $("catalogModal").classList.contains("open")) renderCatalogModal();
    }
  });
}

function selectSpace(spaceId, opts) {
  var targetId = String(spaceId || "").trim();
  if (!targetId) return;
  state.activeSpaceId = targetId;
  applySpaceLayoutForKey(targetId);

  if (targetId === "@all") {
    switchView("rooms", { workspaceDir: "@all" });
    renderSidebarSpaces();
    if (!(opts && opts.silent)) showToast("已切入全员群聊");
    return;
  }

  var sp = (state.spaces || []).find(function (s) { return s && s.spaceId === targetId; }) || null;
  if (!sp) {
    renderAllVisible();
    return;
  }

  var needWorkspaceSwitch = Boolean(sp.workspaceDir && !sameWorkspace(sp.workspaceDir, getTargetWorkspaceDir()));
  if (needWorkspaceSwitch) {
    switchWorkspace(sp.workspaceDir, { deferRender: true, silentToast: true });
  } else if (sp.workspaceDir) {
    broadcastToExtensionFrames("exo:workspace.sync", { workspaceDir: sp.workspaceDir });
  }

  var recipeViews = (sp.recipe && Array.isArray(sp.recipe.views)) ? sp.recipe.views : ["chat"];
  var hiddenMap = getCurrentSpaceHiddenViews();
  var targetView = "";
  var targetOpts = undefined;
  if (sp.isTopicSpace || sp.templateId === "cyber_pet" || sp.templateId === "blank") {
    if (!hiddenMap["chat"]) {
      targetView = "rooms";
      targetOpts = { workspaceDir: sp.workspaceDir || "@all" };
    } else {
      targetView = "home";
    }
  } else if (sp.templateId === "research_dev") {
    if (state.activeView === "ext_stage" || state.activeView === "compare_stage") {
      targetView = "home";
    } else if (state.activeView === "rooms" && sp.workspaceDir) {
      targetView = "rooms";
      targetOpts = { workspaceDir: sp.workspaceDir };
    }
  } else if (recipeViews.length > 0 && !hiddenMap[recipeViews[0]]) {
    targetView = mapSpaceViewTokenToStage(recipeViews[0]);
    if (targetView === "rooms") targetOpts = { workspaceDir: sp.workspaceDir || "@all" };
  }

  if (targetView) {
    switchView(targetView, targetOpts);
  }
  renderAllVisible();
  if (needWorkspaceSwitch) renderUndoPanel();
  if (!(opts && opts.silent)) showToast("已切换空间：" + (sp.displayName || sp.name));
}

function createNewSpace() {
  if (state.creatingSpace) return;
  var nameEl = $("createSpaceNameInput");
  var wsEl = $("createSpaceWsInput");
  var budgetEl = $("createSpaceBudgetInput");
  var personaEl = $("createSpacePersonaInput");
  var name = nameEl ? nameEl.value.trim() : "";
  if (!name) { showToast("请先输入空间名称（如：养大肥鱼、论文润色）"); if (nameEl) nameEl.focus(); return; }
  var body = {
    name: name,
    templateId: state.createSpaceTemplateId || "research_dev"
  };
  var wsDir = wsEl ? wsEl.value.trim() : "";
  if (wsDir) body.workspaceDir = wsDir;
  var rawBudget = budgetEl ? budgetEl.value.trim() : "";
  if (rawBudget !== "") {
    var bNum = Number(rawBudget);
    if (isFinite(bNum) && bNum >= 0) body.budgetLimitYuan = bNum;
  }
  var persona = personaEl ? personaEl.value.trim() : "";
  if (persona) body.personaNotes = persona;

  state.creatingSpace = true;
  if ($("submitCreateSpaceBtn")) $("submitCreateSpaceBtn").disabled = true;
  fetchJson("/api/exoskeleton/spaces", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }).then(function (res) {
    state.creatingSpace = false;
    if ($("submitCreateSpaceBtn")) $("submitCreateSpaceBtn").disabled = false;
    if (res.ok && res.data && res.data.ok !== false && res.data.space) {
      if (nameEl) nameEl.value = "";
      if (wsEl) wsEl.value = "";
      if (budgetEl) budgetEl.value = "";
      if (personaEl) personaEl.value = "";
      closeModal("createSpaceModal");
      var created = res.data.space;
      var exists = (state.spaces || []).some(function (s) { return s && s.spaceId === created.spaceId; });
      state.spaces = exists
        ? (state.spaces || []).map(function (s) { return (s && s.spaceId === created.spaceId) ? created : s; })
        : (state.spaces || []).concat([created]);
      state.activeSpaceId = created.spaceId;
      if (!isEmbeddedHost()) {
        state.workbenchCollapsed = false;
        var allLayouts = readAllSpaceLayouts();
        var initSnap = {
          sidebarWidth: state.sidebarWidth,
          sidebarRail: Boolean(state.sidebarRail),
          workbenchWidth: state.workbenchWidth,
          workbenchCollapsed: false,
          collapsedWidgetIds: {},
          hiddenViews: {}
        };
        allLayouts[created.spaceId] = initSnap;
        if (created.workspaceDir) allLayouts["ws:" + workspaceKey(created.workspaceDir)] = initSnap;
        allLayouts.__last__ = {
          sidebarWidth: initSnap.sidebarWidth,
          sidebarRail: initSnap.sidebarRail,
          workbenchWidth: initSnap.workbenchWidth,
          workbenchCollapsed: false
        };
        writeAllSpaceLayouts(allLayouts);
      }
      selectSpace(created.spaceId, { silent: true });
      refreshSpaces();
      showToast("已创建空间「" + created.displayName + "」并套用专属配方");
    } else {
      showToast((res.data && res.data.error) || "创建空间失败，请检查输入");
    }
  });
}

function saveCurrentSpaceRecipe(patch, toastMsg) {
  var sp = getActiveSpaceObject();
  if (!sp || !sp.spaceId || sp.spaceId === "@all") {
    showToast("全员群聊为全局聚合视图，请先切入具体项目再保存设置");
    return Promise.resolve(false);
  }
  var body = Object.assign({ spaceId: sp.spaceId }, patch || {});
  if (sp.workspaceDir) body.workspaceDir = sp.workspaceDir;
  // Merge any queued layout persistence into this single recipe POST to avoid concurrent clobbering writes.
  if (typeof cancelPendingLayoutSync === "function") {
    var hadPendingLayout = Boolean(state.layoutSyncTimer && (!state.pendingLayoutSyncSpaceId || state.pendingLayoutSyncSpaceId === sp.spaceId));
    if (hadPendingLayout) {
      cancelPendingLayoutSync(sp.spaceId);
      if (!body.layout && typeof buildCurrentSpaceLayoutSnapshot === "function") {
        body.layout = buildCurrentSpaceLayoutSnapshot();
      }
    }
  }
  return fetchJson("/api/exoskeleton/spaces/recipe", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false && res.data.recipe) {
      var retSpace = res.data.space && typeof res.data.space === "object" ? res.data.space : null;
      var retId = (retSpace && retSpace.spaceId) || sp.spaceId;
      var matched = false;
      var nextSpaces = (state.spaces || []).map(function (item) {
        if (!item) return item;
        var hit = item.spaceId === sp.spaceId || item.spaceId === retId || (sp.workspaceDir && item.workspaceDir && sameWorkspace(item.workspaceDir, sp.workspaceDir));
        if (!hit) return item;
        matched = true;
        return Object.assign({}, item, retSpace || {}, { recipe: res.data.recipe });
      });
      if (!matched) {
        nextSpaces.push(Object.assign({}, sp, retSpace || {}, { spaceId: retId, recipe: res.data.recipe }));
      }
      state.spaces = nextSpaces;
      if (retId && (state.activeSpaceId === sp.spaceId || !state.activeSpaceId)) {
        state.activeSpaceId = retId;
      }
      if (toastMsg) showToast(toastMsg);
      renderSidebarSpaces();
      renderSpaceTabsBar();
      renderSideWorkbench();
      if ($("catalogModal") && $("catalogModal").classList.contains("open")) renderCatalogModal();
      return true;
    }
    showToast((res.data && res.data.error) || "保存项目配置失败");
    return false;
  });
}

var inputPromptHandler = null;
function openInputPromptModal(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var modalEl = $("inputPromptModal");
  var titleEl = $("inputPromptTitle");
  var descEl = $("inputPromptDesc");
  var fieldEl = $("inputPromptField");
  var confirmBtn = $("inputPromptConfirmBtn");
  var copyBtn = $("inputPromptCopyBtn");
  if (!modalEl || !fieldEl) return;
  if (titleEl) titleEl.textContent = cfg.title || "输入内容";
  if (descEl) {
    descEl.textContent = cfg.description || "";
    descEl.classList.toggle("hidden", !cfg.description);
  }
  fieldEl.value = cfg.defaultValue != null ? String(cfg.defaultValue) : "";
  fieldEl.placeholder = cfg.placeholder || "";
  fieldEl.readOnly = Boolean(cfg.readOnly);
  if (confirmBtn) {
    confirmBtn.textContent = cfg.confirmText || "确认";
    confirmBtn.classList.toggle("hidden", cfg.hideConfirm === true);
  }
  if (copyBtn) {
    copyBtn.classList.toggle("hidden", !cfg.showCopy);
  }
  inputPromptHandler = typeof cfg.onConfirm === "function" ? cfg.onConfirm : null;
  openModal("inputPromptModal");
  setTimeout(function () {
    try {
      fieldEl.focus();
      fieldEl.select();
    } catch (e) {}
  }, 20);
}

function submitInputPromptModal() {
  var fieldEl = $("inputPromptField");
  var val = fieldEl ? fieldEl.value : "";
  var fn = inputPromptHandler;
  inputPromptHandler = null;
  closeModal("inputPromptModal");
  if (typeof fn === "function") fn(val);
}

function renameSpace(spaceId) {
  var sp = (state.spaces || []).find(function (s) { return s && s.spaceId === spaceId; }) || null;
  if (!sp) return;
  var curName = sp.displayName || sp.name || "";
  openInputPromptModal({
    title: "修改空间名称",
    description: "输入更易识别的名称，只影响显示名，不会重命名本地文件夹。",
    defaultValue: curName,
    placeholder: "输入新的空间名称",
    confirmText: "保存名称",
    showCopy: true,
    onConfirm: function (next) {
      var trimmed = String(next || "").trim();
      if (!trimmed || trimmed === curName) return;
      if (!sp.isTopicSpace && sp.workspaceDir) {
        fetchJson("/api/exoskeleton/workspaces/alias", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ workspaceDir: sp.workspaceDir, alias: trimmed })
        }).then(function (res) {
          if (res.ok && res.data && res.data.ok !== false) {
            showToast("已更新项目别名：" + trimmed);
            refreshSpaces();
            refreshWorkbenchState();
            refreshWorkspacesOverview();
          } else {
            showToast((res.data && res.data.error) || "修改别名失败");
          }
        });
      } else {
        fetchJson("/api/exoskeleton/spaces/recipe", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ spaceId: sp.spaceId, name: trimmed })
        }).then(function (res) {
          if (res.ok && res.data && res.data.ok !== false) {
            showToast("已改名为：" + trimmed);
            refreshSpaces();
          } else {
            showToast((res.data && res.data.error) || "改名失败");
          }
        });
      }
    }
  });
}

function deleteTopicSpaceById(spaceId) {
  var sp = (state.spaces || []).find(function (s) { return s && s.spaceId === spaceId; }) || null;
  if (!sp || !sp.deletable) return;
  if (typeof window.confirm === "function" && !window.confirm("确认删除自建话题空间「" + (sp.displayName || sp.name) + "」吗？（仅删话题记录，绝不碰本地磁盘文件）")) return;
  fetchJson("/api/exoskeleton/spaces/delete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ spaceId: sp.spaceId })
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      if (state.activeSpaceId === sp.spaceId) state.activeSpaceId = "";
      showToast("已删除话题空间「" + (sp.displayName || sp.name) + "」");
      refreshSpaces();
    } else {
      showToast((res.data && res.data.error) || "删除空间失败");
    }
  });
}

function refreshCapabilityCatalog() {
  var sp = getActiveSpaceObject();
  var ws = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  var url = ws ? ("/api/exoskeleton/capabilities/catalog?workspaceDir=" + encodeURIComponent(ws)) : "/api/exoskeleton/capabilities/catalog";
  return fetchJson(url).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      state.capabilityCatalog = res.data;
      if ($("catalogModal") && $("catalogModal").classList.contains("open")) renderCatalogModal();
    }
  });
}

function mountDetectedEcosystem(ecoId) {
  var eco = (state.detectedEcosystems || []).find(function (e) { return e && (e.id === ecoId || e.pluginId === ecoId); }) || null;
  var payload = (eco && eco.mountPayload) ? eco.mountPayload : {
    id: ecoId,
    name: (eco && eco.name) || ecoId,
    slot: "view",
    slotTypes: ["stage_tab", "ai_tool"],
    hostKind: "mcp_app",
    nativeParity: true,
    persist: true
  };
  fetchJson("/api/exoskeleton/extensions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      showToast(res.data.message || ("已完整挂载原生生态：" + (payload.name || ecoId)));
      closeModal("catalogModal");
      refreshCrossHarnessExtras().then(function () {
        refreshCapabilityCatalog();
        openExtensionStage((res.data.extension && res.data.extension.id) || payload.id);
      });
    } else {
      showToast((res.data && res.data.error) || "挂载生态失败");
    }
  });
}

function openExtensionStage(extId) {
  var id = String(extId || "").trim();
  if (!id) return;
  state.activeStageExtensionId = id;
  var ext = (state.extensions || []).find(function (e) { return e && e.id === id; }) || null;
  var sp = getActiveSpaceObject();
  var ws = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  setActiveView("ext_stage");
  if (!ext || ext.hostKind !== "micro_html") {
    var viewUrl = "/api/exoskeleton/extensions/view?id=" + encodeURIComponent(id) +
      "&theme=" + encodeURIComponent(state.theme) +
      "&workspaceDir=" + encodeURIComponent(ws || "") +
      "&slot=stage_tab";
    fetchJson(viewUrl).then(function (res) {
      if (res.ok && res.data && res.data.ok !== false) {
        state.stageExtViewMeta[id] = res.data;
        if (state.activeView === "ext_stage" && state.activeStageExtensionId === id) {
          renderExtensionStage();
        }
      }
    });
  }
}

function replaceDefaultViewWithExtension(viewName, extId, restoreBuiltin) {
  var sp = getActiveSpaceObject();
  var ws = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  var body = {
    view: viewName,
    workspaceDir: ws || undefined,
    restoreBuiltin: Boolean(restoreBuiltin),
    extensionId: restoreBuiltin ? null : extId
  };
  fetchJson("/api/exoskeleton/extensions/replace-view", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body)
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      if (res.data.activeViewReplacements) state.activeViewReplacements = res.data.activeViewReplacements;
      showToast(res.data.message || (restoreBuiltin ? "已一键切回内置视图" : "已设为默认视图"));
      var repPatch = {};
      repPatch[viewName] = restoreBuiltin ? null : extId;
      if (sp && sp.spaceId && sp.spaceId !== "@all") {
        saveCurrentSpaceRecipe({ replacedDefaults: repPatch }, "");
      }
      refreshCrossHarnessExtras();
      if (restoreBuiltin) setActiveView(mapSpaceViewTokenToStage(viewName));
      else renderExtensionStage();
    } else {
      showToast((res.data && res.data.error) || "切换默认视图失败");
    }
  });
}

function fallbackAfterHidingSpaceView(hiddenTok) {
  var sp = getActiveSpaceObject();
  var hiddenMap = getCurrentSpaceHiddenViews();
  var views = (sp && sp.recipe && Array.isArray(sp.recipe.views)) ? sp.recipe.views.slice() : ["chat"];
  if (sp && sp.templateId === "research_dev" && views.indexOf("home") < 0) views.unshift("home");
  var remaining = views.filter(function (v) { return v && !hiddenMap[v]; });
  var stageExts = getSpaceScopedExtensions(sp).filter(function (ext) {
    return (ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0)) && !hiddenMap["ext:" + ext.id];
  });
  if (mapSpaceViewTokenToStage(hiddenTok) === state.activeView) {
    if (remaining.length > 0) {
      setActiveView(mapSpaceViewTokenToStage(remaining[0]), remaining[0] === "chat" ? { workspaceDir: (sp && sp.workspaceDir) || "@all" } : undefined);
    } else if (stageExts.length > 0) {
      openExtensionStage(stageExts[0].id);
    } else {
      setActiveView("empty_stage");
    }
  }
}

function refreshWebAiStatus() {
  return fetchJson("/api/exoskeleton/web-ai/status").then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      state.webAiStatus = res.data;
    } else if (!state.webAiStatus) {
      state.webAiStatus = { ok: true, providers: [], sessions: [], readyCount: 0 };
    }
    renderTopbarHostCapsules();
    renderSidebarSessions();
    if ($("webAiModal") && $("webAiModal").classList.contains("open")) renderWebAiModal();
  });
}

function connectWebAiProvider(providerId, customUrl, cdpPort) {
  if (!providerId || state.webAiBusyProvider) return;
  state.webAiBusyProvider = providerId;
  renderWebAiModal();
  var payload = { providerId: providerId, autoLaunch: true };
  if (customUrl) payload.customUrl = customUrl;
  if (cdpPort && Number(cdpPort) >= 1024) payload.cdpPort = Number(cdpPort);
  fetchJson("/api/exoskeleton/web-ai/connect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    state.webAiBusyProvider = "";
    var d = res.data || {};
    if (d.status === "ready" || (res.ok && d.ok === true)) {
      showToast(d.message || (providerId + " 已连接就绪"));
    } else if (d.status === "needs_human_auth" || d.needsHumanAuth) {
      showToast(d.message || "请在可见浏览器窗口完成登录或安全验证，完成后再点继续检测");
    } else {
      showToast(d.error || d.message || "连接网页 AI 暂未成功");
    }
    refreshWebAiStatus();
    refreshCrossHarnessExtras();
  });
}

function sendWebAiQuickMessage(sessionId, providerId, text) {
  if (!text) { showToast("请先输入要测试发送的消息"); return; }
  showToast("已通过本机浏览器发送到 " + providerId + "，等待回复…");
  fetchJson("/api/exoskeleton/web-ai/send", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: sessionId, providerId: providerId, text: text }),
    timeoutMs: 90000
  }).then(function (res) {
    var d = res.data || {};
    if (res.ok && d.ok && d.reply) {
      state.webAiLastReply[providerId] = d.reply;
      showToast("已收到 " + providerId + " 的实时回复");
    } else if (d.status === "needs_human_auth" || d.needsHumanAuth) {
      state.webAiLastReply[providerId] = d.message || "页面需要人工完成登录或验证码校验";
      showToast(d.message || "请在可见浏览器中亲手完成验证");
    } else {
      state.webAiLastReply[providerId] = d.error || "发送未完成";
      showToast(d.error || "发送给网页 AI 未完成");
    }
    refreshWebAiStatus();
  });
}

function disconnectWebAiSession(sessionId) {
  fetchJson("/api/exoskeleton/web-ai/disconnect", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ sessionId: sessionId })
  }).then(function (res) {
    showToast((res.ok && res.data && res.data.ok) ? "已断开该网页 AI 会话" : ((res.data && res.data.error) || "断开失败"));
    refreshWebAiStatus();
    refreshCrossHarnessExtras();
  });
}

function takeLocalSnapshotNow() {
  if (state.takingSnapshot) return;
  var sp = getActiveSpaceObject();
  var ws = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  state.takingSnapshot = true;
  renderSideWorkbench();
  var postSnap = function (filesArr) {
    var body = { workspaceDir: ws || undefined, label: "手动创建备份" };
    if (Array.isArray(filesArr) && filesArr.length > 0) body.files = filesArr;
    return fetchJson("/api/exoskeleton/undo/snapshot", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body)
    });
  };
  postSnap(null).then(function (res) {
    var errTxt = String((res && res.data && res.data.error) || "");
    var dirtyFallback = (state.undo && Array.isArray(state.undo.dirtyFiles)) ? state.undo.dirtyFiles.slice(0, 20) : [];
    if ((!res.ok || !res.data || res.data.ok === false) && errTxt.indexOf("文件路径") >= 0 && dirtyFallback.length > 0) {
      return postSnap(dirtyFallback);
    }
    return res;
  }).then(function (res) {
    state.takingSnapshot = false;
    if (res && res.ok && res.data && res.data.ok !== false) {
      showToast(sanitizePlainCopy(res.data.message || "已创建当前版本备份"));
      refreshUndoList().then(function () {
        renderUndoPanel();
        renderSideWorkbench();
      });
    } else {
      showToast(sanitizePlainCopy((res && res.data && res.data.error) || "当前暂无可备份的新增改动"));
      renderSideWorkbench();
    }
  });
}

function openCompareStage(compareId) {
  var cid = String(compareId || "").trim();
  if (!cid) return;
  if (state.activeView !== "compare_stage") state.compareReturnView = state.activeView || "home";
  if (!isNarrowDrawerViewport() && !isEmbeddedHost() && !state.workbenchCollapsed && state.workbenchCollapsedBeforeCompare === null) {
    state.workbenchCollapsedBeforeCompare = false;
    state.workbenchCollapsed = true;
  }
  state.activeCompareId = cid;
  state.compareStageMode = "evidence";
  state.compareReturnId = "";
  setActiveView("compare_stage");
}

function getCurrentPageBuildId() {
  var shell = document.querySelector(".cockpit-shell");
  var attr = shell ? String(shell.getAttribute("data-ui-build-id") || "").trim() : "";
  if (attr) return attr;
  return BOOT && typeof BOOT.buildId === "string" ? BOOT.buildId.trim() : "";
}

function isUserEditingInput() {
  if (state.roomsDraftDirty === true) return true;
  if (document.querySelector(".modal-backdrop.open")) return true;
  if (state.peekDraft && typeof state.peekDraft === "object" && ((state.peekDraft.direct && String(state.peekDraft.direct).trim()) || (state.peekDraft.handoff && String(state.peekDraft.handoff).trim()))) return true;
  var peekEl = $("peekMsgInput");
  if (peekEl && String(peekEl.value || "").trim()) return true;
  var active = document.activeElement;
  if (!active) return false;
  var tag = String(active.tagName || "").toUpperCase();
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || tag === "IFRAME" || Boolean(active.isContentEditable);
}

function syncUiUpdateBanner() {
  var topBtn = $("uiUpdateBannerTop");
  var footBtn = $("uiUpdateBannerFooter");
  var hasNewer = Boolean(state.newerUiBuildId);
  if (topBtn) {
    topBtn.classList.toggle("hidden", !hasNewer);
    if (hasNewer) topBtn.textContent = "界面已有新版 · 点击刷新";
  }
  if (footBtn) {
    footBtn.classList.toggle("hidden", !hasNewer);
    if (hasNewer) footBtn.textContent = "界面已有新版 · 点击刷新";
  }
}

function refreshHealthMeta() {
  return fetchJson("/health").then(function (res) {
    if (res.ok && res.data) {
      recordDaemonUrls(res.data);
      if ($("bottomStatusText")) $("bottomStatusText").textContent = "本地核心运行中";
      var serverBuildId = typeof res.data.uiBuildId === "string" ? res.data.uiBuildId.trim() : "";
      var pageBuildId = getCurrentPageBuildId();
      if (serverBuildId && pageBuildId && serverBuildId !== pageBuildId) {
        state.newerUiBuildId = serverBuildId;
      } else {
        state.newerUiBuildId = "";
      }
      syncUiUpdateBanner();
      if (state.activeView === "rooms" && !state.roomsFrameLoaded && state.daemonOrigin) {
        ensureRoomsFrameLoaded(state.pendingRoomSelectWs);
      }
    }
  });
}

function refreshVitals(autoProbe) {
  return fetchJson("/api/exoskeleton/vitals").then(function (res) {
    if (res.ok && res.data && res.data.ok) {
      state.vitals = res.data;
      if (state.peekMode === "vitals") renderSidePeek();
      if (autoProbe && (!res.data.latencyHistory || res.data.latencyHistory.length === 0)) runRealProbe(true);
    }
  });
}

function runRealProbe(silent) {
  return fetchJson("/api/exoskeleton/vitals/probe", { method: "POST" }).then(function (res) {
    if (res.ok && res.data && res.data.vitals) {
      state.vitals = res.data.vitals;
      if (state.peekMode === "vitals") renderSidePeek();
      if (!silent && res.data.sample) {
        showToast(res.data.sample.ok ? ("探测完成 · 延迟 " + res.data.sample.ms + "ms") : "本地链路探测异常");
      }
    }
  });
}

function refreshOnboarding() {
  return fetchJson("/api/exoskeleton/onboarding/detect").then(function (res) {
    if (res.ok && res.data && res.data.ok) {
      state.onboarding = res.data;
      renderTopbarHostCapsules();
      renderSidebarSessions();
    }
  });
}

function refreshDesktopDiscovery() {
  return fetchJson("/api/exoskeleton/desktop/discover-ais").then(function (res) {
    if (res.ok && res.data) {
      state.desktopDiscovery = res.data;
      if (state.activeView === "home") renderHomeStage();
    }
  });
}

function refreshLocalAssets(forceRefresh) {
  state.assetsRefreshing = Boolean(forceRefresh);
  if (state.activeView === "local_apps") renderLocalAppsStage();
  var req = forceRefresh
    ? fetchJson("/api/exoskeleton/assets/refresh", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })
    : fetchJson("/api/exoskeleton/assets");
  return req.then(function (res) {
    state.assetsRefreshing = false;
    if (res.ok && res.data && res.data.ok !== false) {
      state.localAssets = res.data;
    }
    renderGlobalBadges();
    if (state.activeView === "local_apps") renderLocalAppsStage();
    return res;
  });
}

function refreshWorkspacesOverview() {
  var request = ++state.overviewRequest;
  return fetchJson("/api/exoskeleton/workspaces/overview").then(function (res) {
    if (request !== state.overviewRequest) return;
    if (res.ok && res.data && res.data.ok !== false) {
      state.workspacesOverview = res.data;
      var snoozed = {};
      (res.data.needHumanByProject || []).forEach(function (group) {
        (group.questions || []).forEach(function (q) { if (q.snoozed) snoozed[q.questionId] = true; });
      });
      state.snoozedIds = snoozed;
      renderWorkspaceSelector();
      renderGlobalBadges();
      renderSideWorkbench();
      renderSpaceTabsBar();
      if (state.activeView === "home") renderHomeStage();
    }
  });
}

function refreshSurfaceState() {
  var epoch = state.workspaceEpoch;
  return fetchJson(withWorkspaceQuery("/api/exoskeleton/surface/state")).then(function (res) {
    if (epoch !== state.workspaceEpoch) return;
    if (res.ok && res.data && res.data.ok !== false) state.surface = res.data;
    syncCollabNavVisibility();
    renderGlobalBadges();
    renderSideWorkbench();
    renderSpaceTabsBar();
    if (state.activeView === "collab") renderCollabStage();
    if (state.activeView === "home") renderHomeStage();
  });
}

function refreshUndoList() {
  var epoch = state.workspaceEpoch;
  return fetchJson(withWorkspaceQuery("/api/exoskeleton/undo/list")).then(function (res) {
    if (epoch !== state.workspaceEpoch) return;
    if (res.ok && res.data && res.data.ok !== false) {
      state.undo = res.data;
      renderUndoPanel();
      renderSideWorkbench();
      renderSpaceTabsBar();
      if (state.activeView === "home") renderHomeStage();
    }
  });
}

function refreshMemoryCards() {
  var pPref = fetchJson("/api/exoskeleton/memory/preferences?includePaused=1").then(function (r) {
    if (r.ok && r.data && Array.isArray(r.data.preferences)) state.preferences = r.data.preferences;
  });
  var pSync = fetchJson("/api/exoskeleton/memory/sync").then(function (r) {
    if (r.ok && r.data && r.data.ok !== false) {
      state.memorySync = r.data;
      if ($("memSyncBadge")) $("memSyncBadge").textContent = r.data.configured ? (r.data.mode === "git" ? "Git 同步" : "目录同步") : "未配置";
      var modeEl = $("memSyncMode");
      if (modeEl && (r.data.mode === "local-dir" || r.data.mode === "git") && document.activeElement !== modeEl) {
        modeEl.value = r.data.mode;
      }
      var savedTarget = r.data.targetDir || r.data.remoteUrl || r.data.target || "";
      var targetEl = $("memSyncTarget");
      if (targetEl && savedTarget && document.activeElement !== targetEl && !targetEl.value) targetEl.value = savedTarget;
    }
  });
  var pCards = fetchJson("/api/exoskeleton/memory/cards").then(function (res) {
    if (res.ok && res.data) {
      var raw = Array.isArray(res.data) ? res.data : (Array.isArray(res.data.cards) ? res.data.cards : (Array.isArray(res.data.items) ? res.data.items : []));
      state.memorySourceMode = "cortex";
      state.memories = normalizeMemoryCards(raw, "cortex");
      state.pendingProposals = Array.isArray(res.data.pendingProposals)
        ? res.data.pendingProposals.filter(function (p) { return p && (!p.status || p.status === "pending"); })
        : [];
      return;
    }
    return fetchJson(API + "/vault").then(function (vRes) {
      if (!vRes.ok || !vRes.data) return;
      state.memorySourceMode = "vault";
      var mounts = Array.isArray(vRes.data.mounts) ? vRes.data.mounts : [];
      state.memories = mounts.map(function (m, i) {
        return {
          id: "vault:" + (m.id || i), title: m.name || "本地资料库",
          text: (m.name || "资料库") + (m.summary ? ("：" + m.summary) : ""),
          category: m.kind === "asset-card" ? "habit" : (m.kind === "exemplar" ? "work" : "project"),
          label: m.kind === "asset-card" ? "长期习惯" : (m.kind === "exemplar" ? "工作规范" : "单次临时事实"),
          protected: false, source: m.overviewFile || "本地资料库", stale: m.enabled === false, updatedAt: ""
        };
      });
    });
  });
  return Promise.all([pPref, pSync, pCards]).then(function () {
    renderGlobalBadges();
    if (state.activeView === "memory") renderMemoryStage();
    if (state.activeView === "home") renderHomeStage();
  });
}

function refreshSafetyStatus() {
  return fetchJson("/api/exoskeleton/safety/status").then(function (res) {
    if (res.ok && res.data && res.data.ok !== false && (typeof res.data.halted === "boolean" || typeof res.data.emergencyStopped === "boolean")) {
      state.safetyStatus = res.data;
      var halted = Boolean(res.data.emergencyStopped || res.data.halted);
      var btn = $("safetyStopBtn");
      var lbl = $("safetyStopLabel");
      if (btn) btn.classList.toggle("is-halted", halted);
      if (lbl) lbl.textContent = halted ? "恢复" : "急停";
    }
  });
}

function refreshBlindReview() {
  return fetchJson("/api/exoskeleton/memory/blind-review").then(function (res) {
    if (res.ok && res.data) {
      state.blindReview = res.data;
      var btn = $("blindReviewBtn");
      if (btn) {
        var on = Boolean(res.data.enabled);
        btn.setAttribute("aria-pressed", on ? "true" : "false");
        btn.textContent = on ? "屏蔽旧思路：开" : "屏蔽旧思路：关";
      }
    }
  });
}

function refreshMobilePass(forceRefresh) {
  return fetchJson(API + "/mobile/precomputed-pass" + (forceRefresh ? "?refresh=1" : "")).then(function (res) {
    if (res.ok && res.data) {
      state.mobilePass = res.data;
      if ($("remoteWebUrlInput") && typeof res.data.remoteWebUrl === "string" && !$("remoteWebUrlInput").value) {
        $("remoteWebUrlInput").value = res.data.remoteWebUrl;
        syncRemoteWebUrlGate(false);
      }
      renderPairingModalState();
    }
  });
}

function refreshPairUri() {
  return fetchJson(API + "/mobile/pair-uri").then(function (res) {
    if (res.ok && res.data && res.data.pairUri) {
      state.pairUri = res.data.pairUri;
      renderPairingModalState();
    }
  });
}

function refreshRemoteStatus() {
  return fetchJson("/api/exoskeleton/remote/status").then(function (res) {
    if (res.ok && res.data) {
      state.remoteStatus = res.data;
      renderPairingModalState();
    }
  });
}

function refreshMobileHosts() {
  var request = ++state.mobileRequest;
  return Promise.all([
    fetchJson("/api/exoskeleton/mobile/hosts"),
    fetchJson("/api/exoskeleton/mobile/status"),
    fetchJson("/api/exoskeleton/mobile/relay/status"),
    fetchJson("/api/exoskeleton/e2ee/stream/status")
  ]).then(function (results) {
    if (request !== state.mobileRequest) return;
    if (results[0].ok && results[0].data && Array.isArray(results[0].data.hosts)) state.mobileHosts = results[0].data.hosts;
    if (results[1].ok && results[1].data) {
      state.mobileStatus = results[1].data;
      recordDaemonUrls(results[1].data);
      if (Array.isArray(results[1].data.questions)) state.mobileQuestions = results[1].data.questions;
    }
    state.mobileRelayStatus = results[2].ok ? results[2].data : null;
    state.mobileStreamStatus = results[3].ok ? results[3].data : null;
    renderTopbarHostCapsules();
    renderSidebarSessions();
    renderPairingModalState();
    renderFrpRelayState();
  });
}

function refreshCrossHarnessExtras() {
  var epoch = state.workspaceEpoch;
  var ws = getTargetWorkspaceDir();
  var cmpUrl = ws ? ("/api/exoskeleton/review/compare?workspaceDir=" + encodeURIComponent(ws)) : "/api/exoskeleton/review/compare";
  return Promise.all([
    fetchJson("/api/exoskeleton/policies").then(function (r) { if (!state.policyBusy && r.ok && r.data && r.data.ok !== false) state.policies = r.data; }),
    fetchJson(cmpUrl).then(function (r) { if (epoch === state.workspaceEpoch && r.ok && r.data && Array.isArray(r.data.items)) state.reviewCompares = r.data.items; }),
    fetchJson("/api/exoskeleton/sessions").then(function (r) { if (r.ok && r.data && Array.isArray(r.data.hosts)) state.sessionHosts = r.data.hosts; }),
    fetchJson(withWorkspaceQuery("/api/exoskeleton/extensions?includeBuiltin=1")).then(function (r) {
      if (r.ok && r.data) {
        if (Array.isArray(r.data.extensions)) state.extensions = r.data.extensions;
        if (Array.isArray(r.data.builtinCapabilities)) state.builtinCapabilities = r.data.builtinCapabilities;
        if (Array.isArray(r.data.detectedEcosystems)) state.detectedEcosystems = r.data.detectedEcosystems;
        if (r.data.activeViewReplacements && typeof r.data.activeViewReplacements === "object") {
          state.activeViewReplacements = r.data.activeViewReplacements;
        }
      }
    })
  ]).then(function () {
    renderAllVisible();
    if (state.activeView === "preview") refreshActivePreviewSurface(false);
  });
}

function refreshWorkbenchState() {
  var request = ++state.stateRequest;
  var expected = getTargetWorkspaceDir();
  return Promise.all([
    fetchJson(withWorkspaceQuery(API + "/state", expected)),
    fetchJson(API + "/capabilities"),
    fetchJson(API + "/workspaces"),
    fetchJson(withWorkspaceQuery("/api/exoskeleton/bus/inbox?markRead=false&includeAcked=true", expected))
  ]).then(function (results) {
    if (request !== state.stateRequest) return;
    var stRes = results[0], capRes = results[1], wsRes = results[2], inbRes = results[3];
    var actual = stRes.data && stRes.data.workspaceDir;
    if (wsRes.ok && wsRes.data && wsRes.data.ok !== false && Array.isArray(wsRes.data.workspaces)) {
      state.workspaces = wsRes.data.workspaces;
    }
    if (stRes.ok && stRes.data && stRes.data.ok !== false && actual && (!expected || sameWorkspace(expected, actual))) {
      state.wbState = stRes.data;
      state.selectedWorkspaceDir = actual;
      state.workspaceStatus = "ready";
      state.lastSyncTime = new Date().toTimeString().slice(0, 8);
      if (inbRes.ok && inbRes.data && Array.isArray(inbRes.data.notes)) {
        var notes = inbRes.data.notes.filter(function (n) { return n && sameWorkspace(n.targetWorkspaceDir, actual); });
        state.handoffInbox = notes.filter(function (n) { return n.deliveryStatus !== "acked"; });
        state.photoNotes = notes.filter(function (n) { return Array.isArray(n.images) && n.images.length; });
      }
    } else {
      state.workspaceStatus = "error";
      state.wbState = null;
      state.handoffInbox = [];
      state.photoNotes = [];
      var frame = $("previewFrame");
      if (frame) { frame.style.display = "none"; frame.removeAttribute("data-loaded-src"); }
    }
    if (capRes.ok && capRes.data) state.capabilities = capRes.data;
    renderAllVisible();
    if (state.activeView === "preview" && currentWorkspaceReady()) refreshActivePreviewSurface(false);
  });
}

/* ===== Actions: Approvals, Drafts, Tickets, Session Relay, FRP ===== */
function submitQuestionApproval(questionId, answer) {
  if (!questionId || state.approvingIds[questionId]) return;
  var target = getTargetWorkspaceDir();
  var epoch = state.workspaceEpoch;
  var found = getCurrentHomeGate().activeQuestions.some(function (q) {
    return q.questionId === questionId && (!q.workspaceDir || sameWorkspace(q.workspaceDir, target));
  });
  if (!currentWorkspaceReady() || !found) { showToast("项目或问题已变化，请重新核对。"); return; }
  state.approvingIds[questionId] = true;
  renderHomeStage();
  fetchJson("/api/exoskeleton/mobile/approve", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ questionId: questionId, choice: answer, actor: "human:cockpit", workspaceDir: target })
  }).then(function (res) {
    if (epoch !== state.workspaceEpoch) { refreshWorkspacesOverview(); return; }
    delete state.approvingIds[questionId];
    if (res.ok && res.data && res.data.ok === true && res.data.resolved === true
      && res.data.questionId === questionId && sameWorkspace(res.data.workspaceDir, target)) {
      showToast(workspaceBaseName(target) + " 已提交决定：" + answer);
      refreshWorkbenchState();
      refreshWorkspacesOverview();
      refreshMobileHosts();
    } else {
      showToast((res.data && (res.data.message || res.data.error)) || "决定尚未确认，请核对项目状态。");
      if (res.ok || res.status === 409) refreshWorkbenchState();
      renderHomeStage();
    }
  });
}

function handleBlueprintDraftAction(act, draftId, nodeId) {
  if (!currentWorkspaceReady() || !draftId || state.draftActionBusy[draftId]) return;
  var epoch = state.workspaceEpoch;
  state.draftActionBusy[draftId] = true;
  renderBlueprintStage();
  var toolArgs = act === "discard"
    ? { action: "discard_draft", draftId: draftId }
    : (act === "unadopt"
      ? { action: "unadopt_draft", draftId: draftId }
      : { action: "adopt_draft", draftId: draftId, nodeId: nodeId || undefined, mode: act === "adopt_note" ? "note" : "merge" });
  fetchJson(API + "/tool", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_plan", workspaceDir: getTargetWorkspaceDir() || undefined, actor: "human", args: toolArgs })
  }).then(function (res) {
    if (epoch !== state.workspaceEpoch) return;
    delete state.draftActionBusy[draftId];
    if (res.ok && res.data && res.data.ok !== false) {
      if (act === "adopt_merge" || act === "adopt_note") {
        state.recentAdoptedDrafts.unshift({ draftId: draftId, label: (res.data.node && res.data.node.title) || draftId });
        if (state.recentAdoptedDrafts.length > 5) state.recentAdoptedDrafts.length = 5;
        showToast(act === "adopt_note" ? "已转为章节批注（可无损撤回）" : "已采纳并入蓝图（可无损撤回）");
      } else if (act === "unadopt") {
        state.recentAdoptedDrafts = state.recentAdoptedDrafts.filter(function (x) { return x.draftId !== draftId; });
        showToast("已无损撤回收纳");
      } else {
        showToast("已放弃该条草稿");
      }
      refreshWorkbenchState();
    } else {
      showToast((res.data && res.data.error) || "处理草稿失败");
      renderBlueprintStage();
    }
  });
}

function submitBlueprintNote(nodeId) {
  var inp = $("bpAnnotInput-" + nodeId);
  var txt = inp ? inp.value.trim() : "";
  if (!currentWorkspaceReady() || !txt || state.annotatingNodeId) return;
  var epoch = state.workspaceEpoch;
  state.annotatingNodeId = nodeId;
  renderBlueprintStage();
  fetchJson(API + "/tool", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_plan", workspaceDir: getTargetWorkspaceDir() || undefined, actor: "human", args: { action: "annotate", nodeId: nodeId, text: txt } })
  }).then(function (res) {
    if (epoch !== state.workspaceEpoch) return;
    state.annotatingNodeId = "";
    if (res.ok && res.data && res.data.ok !== false) {
      state.openAnnotateNodeId = "";
      showToast("已添加章节批注");
      refreshWorkbenchState();
    } else {
      showToast((res.data && res.data.error) || "添加批注失败");
      renderBlueprintStage();
    }
  });
}

function releaseTicket(ticketId) {
  var tid = String(ticketId || "").trim();
  var key = tid || "__ALL__";
  if (!currentWorkspaceReady() || state.releasingTicketIds[key] || state.releasingTicketIds.__ALL__) return;
  var epoch = state.workspaceEpoch;
  state.releasingTicketIds[key] = true;
  renderTicketBoard();
  fetchJson(API + "/tool", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "wb_ticket", workspaceDir: getTargetWorkspaceDir() || undefined, actor: "human", args: tid ? { action: "release", ticketId: tid } : { action: "release" } })
  }).then(function (res) {
    if (epoch !== state.workspaceEpoch) return;
    delete state.releasingTicketIds[key];
    if (res.ok && res.data && res.data.ok !== false) {
      showToast(tid ? ("已开闸放行工单 " + tid) : "已批量开闸所有待派工单");
      refreshWorkbenchState();
    } else {
      showToast((res.data && res.data.error) || "开闸操作失败");
      renderTicketBoard();
    }
  });
}

function sendPeekMessage() {
  if (state.hostSending) return;
  // Snapshot the editable controls before any render can replace them.
  var msgEl = $("peekMsgInput"), titleEl = $("peekHandoffTitle");
  var sessSel = $("peekSessionSelect"), modelSel = $("peekModelSelect");
  var text = msgEl ? msgEl.value.trim() : "";
  if (!text) { showToast("请先输入内容"); return; }
  var mode = state.peekRelayMode || "direct", handoff = mode === "handoff";
  var chosenSess = sessSel ? sessSel.value : (state.selectedSessionId || "__new__");
  var chosenModel = handoff ? "" : (modelSel ? modelSel.value : state.selectedModelId || "");
  var host = state.peekHostId || "auto", ws = getTargetWorkspaceDir(), draft = state.peekDraft;
  var original = msgEl.value, title = titleEl ? titleEl.value : "";
  var existing = chosenSess !== "__new__", targeted = host !== "auto";
  if (!chosenSess || [sessSel, modelSel].some(function (sel) {
    return sel && (sel.selectedIndex < 0 || sel.options[sel.selectedIndex].disabled);
  })) { showToast("所选的会话或型号已不可用，请重新选择。"); return; }
  if (!targeted && (existing || chosenModel)) { showToast("请先明确选择目标宿主，未自动改投。"); return; }
  if (!handoff && host === "antigravity" && existing && chosenModel) {
    showToast("反重力原会话沿用原设置。请改选默认模型或明确新建，当前未投递。"); return;
  }
  var fromHost = isEmbeddedHost() ? String(BOOT.embeddedHost) : "desktop-ui";
  var useRelay = targeted || state.sessionHosts.length > 0;
  var url = handoff ? "/api/exoskeleton/bus/handoff" :
    (useRelay ? "/api/exoskeleton/sessions/send" : "/api/exoskeleton/mobile/chat");
  var payload = { workspaceDir: ws || undefined, fromHost: fromHost, message: text };
  if (handoff) {
    if (targeted) payload.targetHostId = host;
    if (existing) payload.targetSessionId = chosenSess;
    payload.title = title.trim() || "交接便笺";
    var handoffIntent = JSON.stringify(payload);
    if (draft.intent !== handoffIntent || !draft.key) {
      draft.intent = handoffIntent;
      draft.key = "desk-handoff-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    }
    payload.idempotencyKey = draft.key;
  } else if (useRelay) {
    payload.targetHostId = state.peekHostId || undefined;
    payload.mode = existing ? "existing" : "new";
    payload.waitForReply = true;
    if (existing) payload.sessionId = chosenSess;
    if (chosenModel) {
      var sep = chosenModel.indexOf("::");
      if (sep > 0) payload.provider = chosenModel.slice(0, sep);
      payload.model = sep > 0 ? chosenModel.slice(sep + 2) : chosenModel;
      if (!payload.model.trim() || payload.model !== payload.model.trim() || payload.model.length > 100 ||
          (payload.provider && (payload.provider.length > 80 || payload.provider !== payload.provider.trim()))) {
        showToast("所选型号或供应商无效，未按默认值投递。"); return;
      }
      if (host === "antigravity" && payload.provider) { showToast("反重力不支持另选供应商，当前未投递。"); return; }
      if (host === "antigravity") payload.requireNativeCreation = true;
    }
    var intent = JSON.stringify(payload);
    if (draft.intent !== intent || !draft.key) {
      draft.intent = intent;
      draft.key = (host === "dsh" ? "desk-dsh-" : (payload.requireNativeCreation ? "desk-create-" : "desk-send-")) + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
    }
    payload.idempotencyKey = draft.key;
  } else {
    payload = { targetHostId: host, text: text };
  }

  state.selectedSessionId = chosenSess;
  if (!handoff) state.selectedModelId = chosenModel;
  draft[mode] = original;
  if (handoff) draft.title = title;
  draft.issue = null;
  var token = state.hostSending = {};
  renderSidePeek();
  fetchJson(url, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload), timeoutMs: 90000
  }).then(function (res) {
    if (state.hostSending !== token) return;
    state.hostSending = false;
    var d = res.data || {}, rec = (handoff ? d.note : d.delivery) || {};
    var current = state.peekDraft === draft && state.peekMode === "session" && state.peekRelayMode === mode &&
      state.selectedSessionId === chosenSess && draft[mode] === original;
    var returnedId = d.targetSessionId || d.sessionId || d.conversationId || rec.targetSessionId;
    var mismatch = [d, rec].some(function (r) {
      return (targeted && ((r.targetHostId && r.targetHostId !== host) || (r.hostId && r.hostId !== host))) ||
        [r.targetSessionId, r.sessionId, r.conversationId].some(function (id) { return id && id !== (existing ? chosenSess : returnedId); }) ||
        (ws && (r.workspaceDir || r.targetWorkspaceDir) && !sameWorkspace(ws, r.workspaceDir || r.targetWorkspaceDir));
    });
    if (handoff && existing && returnedId !== chosenSess) mismatch = true;
    if (!handoff && useRelay) {
      mismatch = mismatch || !d.deliveryId || !d.deliveryStatus || (targeted && (d.targetHostId || d.hostId) !== host) ||
        (existing && !returnedId) || (rec.deliveryId && rec.deliveryId !== d.deliveryId);
      if (payload.requireNativeCreation) {
        mismatch = mismatch || !returnedId || rec.deliveryId !== d.deliveryId || rec.targetSessionId !== returnedId ||
          rec.targetHostId !== host || rec.idempotencyKey !== payload.idempotencyKey || rec.message !== text ||
          rec.transportStatus !== "created_live" || rec.deliveryStatus !== d.deliveryStatus ||
          (ws && !sameWorkspace(ws, rec.workspaceDir)) || !rec.execution || rec.execution.requestedModel !== payload.model;
      }
    }
    if (!res.ok || d.ok !== true || mismatch || (handoff && !d.noteId)) {
      var unconfirmed = "未核实本次投递。草稿已保留，请先核对原会话，未自动重发。";
      var detail = (d.ok === false && ![d.hostId, d.targetHostId].some(function (id) { return targeted && id && id !== host; }))
        ? (d.error || d.message || unconfirmed) : unconfirmed;
      var bound = d.ok === false && d.targetHostId === host && (!d.hostId || d.hostId === host);
      var rejected = bound && d.deliveryStatus === "selection_rejected" && d.promptSent === false;
      var reason = rejected ? "指定选型未完成，正文未发送（selection_rejected）" :
        (bound && d.deliveryStatus === "selection_unconfirmed" ? "本次投递待核实（selection_unconfirmed）" : "");
      var receipts = [reason, detail, rejected && d.createdSessionId && !String(detail).includes(d.createdSessionId) ? "已创建空会话 " + d.createdSessionId : "",
        bound && d.deliveryId ? "投递号 " + d.deliveryId : "", payload.idempotencyKey ? "请求号 " + payload.idempotencyKey : ""];
      draft.issue = { mode: mode, sessionId: chosenSess, summary: receipts.filter(Boolean).join(" · ") };
      if (current) showToast(detail);
      renderSidePeek();
      return;
    }

    var queued = Boolean(d.queued || /^queued/.test(d.deliveryStatus || "") || /^queued/.test(d.transportStatus || ""));
    var reply = handoff || queued || payload.requireNativeCreation ||
      (useRelay && !["created_live", "sent_live", "acknowledged", "done"].includes(d.deliveryStatus)) ? "" : explicitHostReply(d);
    var created = d.deliveryStatus === "created_live" || rec.transportStatus === "created_live";
    var status = handoff ? (d.deliveryStatus === "delivered_live" ? "交接便笺已投递" : "交接便笺已入箱") :
      (queued ? "已排队，尚未确认签收" : (reply ? "已收到答复" : (created ? "已新建会话" : "已提交") + "，未收到正式答复"));
    var modelInfo = (!handoff && host === "antigravity" && created) || payload.model
      ? (payload.model ? "请求型号 " + payload.model + " · " : "") + "实际型号和思考档未核实" : "";
    var selected = d.execution && d.execution.selection;
    if (host === "dsh" && payload.model && selected && selected.verified === true &&
        selected.scope === payload.mode && selected.model === payload.model && selected.provider &&
        (!payload.provider || selected.provider === payload.provider)) {
      modelInfo = "已核对会话设置 " + selected.provider + " / " + selected.model + " · 实际推理型号和思考档未核实";
    }
    state.hostReplies.unshift({
      hostId: d.targetHostId || d.hostId || host, hostName: d.hostName || host, workspaceDir: ws,
      selectedSessionId: chosenSess, returnedId: returnedId,
      status: status, reference: [returnedId, d.deliveryId || d.noteId, modelInfo].filter(Boolean).join(" · "),
      text: text, reply: reply, memoryRefs: Array.isArray(d.memoryRefs) ? d.memoryRefs : [], at: new Date().toISOString()
    });
    if (draft[mode] === original && state.selectedSessionId === chosenSess) draft[mode] = "";
    if (handoff && draft.title === title) draft.title = "";
    savePeekDraftFor(host, chosenSess, draft);
    if (payload.idempotencyKey) draft.intent = draft.key = "";
    if (current) showToast(status);
    renderSidePeek();
    if (handoff) refreshWorkbenchState(); else refreshMobileHosts();
  });
}

function dispatchPromptToActiveHost(text) {
  if (typeof window.__EXO_HOST_SEND_MESSAGE__ === "function") {
    return window.__EXO_HOST_SEND_MESSAGE__(text).then(function (r) {
      if (r && r.ok) { showToast("已发送给当前 AI 对话"); return; }
      return fetchJson("/api/exoskeleton/cockpit/dispatch", {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: text })
      }).then(function (res) { showToast((res.data && (res.data.reply || res.data.message)) || "已转交本地中枢"); });
    });
  }
  return fetchJson("/api/exoskeleton/cockpit/dispatch", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: text })
  }).then(function (res) {
    showToast((res.data && (res.data.reply || res.data.message)) || "已转交处理");
  });
}
