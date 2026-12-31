/* Exoskeleton Cockpit Client Views: Spaces, Tabs, Side Workbench Widgets, Extension & Compare Stages */
/* ==========================================================================
   NEXT-GEN SPACES, PER-SPACE STAGE TABS, SIDE WORKBENCH, EXTENSION STAGE,
   FULL-EVIDENCE COMPARE ARENA, CAPABILITY TOOLBOX & WEB-AI BRIDGE RENDERERS
   ========================================================================== */
var SPACE_TEMPLATE_META = {
  research_dev: { label: "研发", name: "研发协作", glyph: "研" },
  cyber_pet: { label: "日常", name: "趣味陪伴", glyph: "伴" },
  geek_maker: { label: "极客", name: "硬件与扩展", glyph: "客" },
  academic_write: { label: "科研", name: "论文科研写作", glyph: "文" },
  blank: { label: "自由", name: "空白项目", glyph: "空" }
};

var SPACE_VIEW_LABELS = {
  home: "全部项目",
  chat: "群聊",
  blueprint: "任务与方案",
  preview: "预览",
  extensions: "历史版本",
  snapshots: "历史版本",
  memory: "知识与记忆",
  local_apps: "本机软件"
};

var SPACE_WIDGET_LABELS = {
  decisions: "待确认",
  progress: "任务进度",
  snapshots: "历史版本",
  preview_card: "效果预览",
  autonomous_watch: "自动巡航",
  persona_notes: "风格与约定",
  budget_guard: "预算提醒",
  telemetry: "实时状态",
  workflow_loop: "循环微调",
  extension_quick: "已装扩展",
  academic_kit: "离线去 AI 味"
};

function getActiveSpaceObject() {
  var spaces = Array.isArray(state.spaces) ? state.spaces : [];
  if (state.activeSpaceId === "@all") {
    return {
      spaceId: "@all",
      displayName: "全员群",
      name: "全员群",
      templateId: "research_dev",
      isAllSpace: true,
      isTopicSpace: false,
      workspaceDir: "",
      recipe: {
        templateId: "research_dev",
        views: ["blueprint", "preview", "snapshots"],
        widgets: ["decisions", "progress", "telemetry"],
        pinned: [],
        dismissed: [],
        replacedDefaults: {},
        budgetLimitYuan: null,
        personaNotes: ""
      }
    };
  }
  if (state.activeSpaceId) {
    var customGroups = Array.isArray(state.customRoomGroups) ? state.customRoomGroups : [];
    for (var cg = 0; cg < customGroups.length; cg += 1) {
      if (customGroups[cg] && customGroups[cg].workspaceDir === state.activeSpaceId) {
        var rawCgTitle = String(customGroups[cg].title || "").trim();
        var cleanedCgTitle = typeof stripSystemCodeTokens === "function" ? stripSystemCodeTokens(rawCgTitle) : rawCgTitle.replace(/\b(?:group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})\b/gi, "").trim();
        var cgTitle = sanitizePlainCopy(cleanedCgTitle || "自建群聊");
        return {
          spaceId: customGroups[cg].workspaceDir,
          displayName: cgTitle,
          name: cgTitle,
          templateId: "research_dev",
          isAllSpace: false,
          isCustomGroup: true,
          isTopicSpace: false,
          workspaceDir: customGroups[cg].workspaceDir,
          recipe: {
            templateId: "research_dev",
            views: ["blueprint", "preview", "snapshots"],
            widgets: ["decisions", "progress", "telemetry"],
            pinned: [],
            dismissed: [],
            replacedDefaults: {},
            budgetLimitYuan: null,
            personaNotes: ""
          }
        };
      }
    }
    for (var i = 0; i < spaces.length; i += 1) {
      if (spaces[i] && spaces[i].spaceId === state.activeSpaceId) return spaces[i];
    }
  }
  var curWs = getTargetWorkspaceDir();
  if (curWs) {
    for (var j = 0; j < spaces.length; j += 1) {
      if (spaces[j] && spaces[j].workspaceDir && sameWorkspace(spaces[j].workspaceDir, curWs)) {
        return spaces[j];
      }
    }
  }
  if (spaces.length > 0) return spaces[0];
  return {
    spaceId: curWs ? ("ws-fallback") : "default-space",
    displayName: curWs ? workspaceBaseName(curWs) : "默认项目",
    name: curWs ? workspaceBaseName(curWs) : "默认项目",
    templateId: "research_dev",
    isTopicSpace: false,
    workspaceDir: curWs || "",
    recipe: {
      templateId: "research_dev",
      views: ["blueprint", "preview", "memory", "snapshots"],
      widgets: ["decisions", "progress", "snapshots", "preview_card"],
      pinned: [],
      dismissed: [],
      replacedDefaults: {},
      budgetLimitYuan: null,
      personaNotes: ""
    }
  };
}

function getActiveSpaceKey() {
  var sp = getActiveSpaceObject();
  if (sp && sp.spaceId) return sp.spaceId;
  return getTargetWorkspaceDir() || "default";
}

function getSpaceScopedExtensions(spaceObj) {
  var exts = Array.isArray(state.extensions) ? state.extensions : [];
  var ws = spaceObj && spaceObj.workspaceDir ? spaceObj.workspaceDir : "";
  return exts.filter(function (ext) {
    if (!ext || ext.enabled === false) return false;
    var bound = Array.isArray(ext.boundWorkspaces) ? ext.boundWorkspaces : [];
    if (bound.length === 0) return true;
    if (!ws) return false;
    return bound.some(function (b) { return sameWorkspace(b, ws); });
  });
}

function isImplicitSingleWorkspaceRoom(item) {
  if (!item || typeof item !== "object") return false;
  var wsDir = String(item.workspaceDir || item.spaceId || "").trim();
  if (!wsDir || wsDir === "@all") return false;
  if (item.isCustomGroup === true || item.kind === "custom" || /^group-[a-z0-9]{4,32}$/i.test(wsDir)) return false;
  if (item.isTopicSpace === true) return false;
  if (item.implicitSingleRoom === true) return true;
  if (typeof item.memberCount === "number" && item.memberCount < 2 && !(Number(item.pendingInvitationsCount) > 0)) {
    if (typeof item.realGroupMessageCount === "number") return item.realGroupMessageCount === 0;
    if (typeof item.messageCount === "number") return item.messageCount === 0;
  }
  return false;
}

var SIDEBAR_TREE_STORAGE_KEY = "exo_sidebar_tree_collapsed_v1";

function readSidebarTreeCollapsedMap() {
  var fallback = (state && state.sidebarTreeCollapsed && typeof state.sidebarTreeCollapsed === "object")
    ? state.sidebarTreeCollapsed : {};
  try {
    if (typeof readJsonPref === "function") {
      var parsed = readJsonPref(SIDEBAR_TREE_STORAGE_KEY, null);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (state) state.sidebarTreeCollapsed = Object.assign({}, parsed);
        return state ? state.sidebarTreeCollapsed : parsed;
      }
    }
  } catch (e) {}
  return fallback;
}

function writeSidebarTreeCollapsedMap(map) {
  var next = (map && typeof map === "object") ? Object.assign({}, map) : {};
  if (state) state.sidebarTreeCollapsed = next;
  try {
    if (typeof writeJsonPref === "function") {
      writeJsonPref(SIDEBAR_TREE_STORAGE_KEY, next);
    }
  } catch (e) {}
}

function renderSidebarTreeGroupHtml(groupId, label, itemCount, isCollapsed, itemsHtml) {
  var chevronSvg = '<svg class="ic ic-xs tree-chevron" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
  return '<div class="sidebar-tree-group' + (isCollapsed ? ' is-collapsed' : ' is-open') + '" data-sidebar-tree-group="' + escapeHtml(groupId) + '">' +
    '<div class="tree-group-head">' +
      '<button type="button" class="tree-group-toggle" data-toggle-sidebar-tree="' + escapeHtml(groupId) + '" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '" aria-controls="sidebarTreeGroup-' + escapeHtml(groupId) + '">' +
        chevronSvg +
        '<span class="tree-group-label">' + escapeHtml(label) + '</span>' +
        '<span class="tree-group-count exo-num">' + itemCount + '</span>' +
      '</button>' +
    '</div>' +
    '<div class="tree-group-body' + (isCollapsed ? ' hidden' : '') + '" id="sidebarTreeGroup-' + escapeHtml(groupId) + '">' +
      itemsHtml +
    '</div>' +
  '</div>';
}

function pickDistinctRailGlyph(name, kind) {
  var s = String(name || "").trim();
  if (!s) return kind === "group" ? "群" : "项";
  var low = s.toLowerCase();
  if (low.indexOf("全员") >= 0) return "全员";
  if (low.indexOf("四方") >= 0) return "四方";
  if (low.indexOf("chemsmith") >= 0) return "CS";
  if (low.indexOf("nmr") >= 0 || low.indexOf("核磁") >= 0) return "核磁";
  if (low.indexOf("泡茶") >= 0 || low.indexOf("倒计时") >= 0) return "泡茶";
  if (low.indexOf("外骨骼") >= 0) return "外骨";
  if (/^[a-z0-9]/i.test(s)) return s.replace(/[^a-z0-9]/gi, "").slice(0, 2).toUpperCase() || s.slice(0, 2);
  return s.slice(0, 2);
}

function renderSidebarSpaces() {
  var box = $("sidebarSpacesBox");
  if (!box) return;
  var activeSp = getActiveSpaceObject();
  var onPureHome = state.activeView === "home";
  var spaces = Array.isArray(state.spaces) ? state.spaces : [];
  var collapsedMap = readSidebarTreeCollapsedMap();

  // Group 1 (Level 1 -> Level 2): Pinned Groups (All-Hands + Custom Room Groups)
  var pinnedRows = [];
  var allActive = !onPureHome && activeSp && activeSp.spaceId === "@all";
  pinnedRows.push(
    '<div class="space-item-row is-all-space is-group-shape' + (allActive ? ' is-active' : '') + '">' +
      '<button type="button" class="space-item-main" data-select-space="@all" title="全员群 · 跨软件全局协同">' +
        '<span class="space-badge-glyph is-group-glyph">全员</span>' +
        '<span class="space-item-meta">' +
          '<span class="space-item-name">全员群</span>' +
          '<span class="space-tpl-tag">全员</span>' +
        '</span>' +
      '</button>' +
    '</div>'
  );

  var customGroups = Array.isArray(state.customRoomGroups) ? state.customRoomGroups : [];
  for (var cg = 0; cg < customGroups.length; cg += 1) {
    var grp = customGroups[cg];
    if (!grp || !grp.workspaceDir || isImplicitSingleWorkspaceRoom(grp)) continue;
    var rawGrpTitle = String(grp.title || "").trim();
    var cleanGrpTitle = typeof stripSystemCodeTokens === "function" ? stripSystemCodeTokens(rawGrpTitle) : rawGrpTitle.replace(/\b(?:group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})\b/gi, "").trim();
    var cgTitle = sanitizePlainCopy(cleanGrpTitle || "自建群聊");
    var cgAct = !onPureHome && activeSp && activeSp.spaceId === grp.workspaceDir;
    var cgGlyph = pickDistinctRailGlyph(cgTitle, "group");
    pinnedRows.push(
      '<div class="space-item-row is-custom-group is-group-shape' + (cgAct ? ' is-active' : '') + '" data-custom-group-row="' + escapeHtml(grp.workspaceDir) + '">' +
        '<button type="button" class="space-item-main" data-select-custom-group="' + escapeHtml(grp.workspaceDir) + '" title="' + escapeHtml(cgTitle + " · 自建群聊") + '">' +
          '<span class="space-badge-glyph is-group-glyph">' + escapeHtml(cgGlyph) + '</span>' +
          '<span class="space-item-meta">' +
            '<span class="space-item-name">' + escapeHtml(cgTitle) + '</span>' +
            '<span class="space-tpl-tag">自建群</span>' +
          '</span>' +
        '</button>' +
      '</div>'
    );
  }

  // Group 2 (Level 1 -> Level 2): Project & Topic Spaces (with OOUX object-bound hover actions)
  var projectRows = [];
  for (var i = 0; i < spaces.length; i += 1) {
    var sp = spaces[i];
    if (!sp || !sp.spaceId || isImplicitSingleWorkspaceRoom(sp)) continue;
    var tpl = SPACE_TEMPLATE_META[sp.templateId] || SPACE_TEMPLATE_META.blank;
    var isAct = !onPureHome && activeSp && activeSp.spaceId === sp.spaceId;
    var disp = sp.isTopicSpace
      ? sanitizePlainCopy((typeof stripSystemCodeTokens === "function" ? stripSystemCodeTokens(String(sp.displayName || sp.name || "")) : String(sp.displayName || sp.name || "")) || "自建话题")
      : cleanHumanWorkspaceName(sp.displayName || sp.name, sp.workspaceDir);
    var glyph = pickDistinctRailGlyph(disp, "project");
    var tplLabel = sp.isTopicSpace ? (sp.templateId === "cyber_pet" ? "日常" : "话题") : tpl.label;
    var spaceKindLabel = sp.isTopicSpace ? "话题空间" : "项目空间";
    var wsDirStr = String(sp.workspaceDir || "");
    var spaceIdAttr = !wsDirStr ? (' data-space-id="' + escapeHtml(sp.spaceId) + '"') : '';
    projectRows.push(
      '<div class="space-item-row is-project-shape' + (isAct ? ' is-active' : '') + '" data-space-row="' + escapeHtml(sp.spaceId) + '">' +
        '<button type="button" class="space-item-main" data-select-space="' + escapeHtml(sp.spaceId) + '" title="' + escapeHtml(disp + " · " + tplLabel + " · " + spaceKindLabel) + '">' +
          '<span class="space-badge-glyph">' + escapeHtml(glyph) + '</span>' +
          '<span class="space-item-meta">' +
            '<span class="space-item-name">' + escapeHtml(disp) + '</span>' +
          '</span>' +
        '</button>' +
        '<span class="space-item-actions">' +
          '<button type="button" class="space-mini-icon-btn space-inline-act-btn" style="min-height:26px;height:26px;padding:0 4px;font-size:11px" data-switch-workspace-view="blueprint" data-workspace-dir="' + escapeHtml(wsDirStr) + '"' + spaceIdAttr + ' title="打开「' + escapeHtml(disp) + '」的任务面板">任务</button>' +
          '<button type="button" class="space-mini-icon-btn space-inline-act-btn" style="min-height:26px;height:26px;padding:0 4px;font-size:11px" data-switch-workspace-view="preview" data-workspace-dir="' + escapeHtml(wsDirStr) + '"' + spaceIdAttr + ' title="打开「' + escapeHtml(disp) + '」的预览">预览</button>' +
          '<button type="button" class="space-mini-icon-btn icon-btn-compact" data-rename-space="' + escapeHtml(sp.spaceId) + '" title="重命名" aria-label="重命名 ' + escapeHtml(disp) + '">' +
            '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>' +
          '</button>' +
          (sp.deletable
            ? '<button type="button" class="space-mini-icon-btn icon-btn-compact" data-delete-space="' + escapeHtml(sp.spaceId) + '" title="删除话题空间（不影响本地文件夹）" aria-label="删除 ' + escapeHtml(disp) + '">' +
                '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>' +
              '</button>'
            : '') +
        '</span>' +
      '</div>'
    );
  }

  var groupsHtml = [];
  groupsHtml.push(renderSidebarTreeGroupHtml(
    "pinned_groups",
    "置顶群聊",
    pinnedRows.length,
    Boolean(collapsedMap.pinned_groups),
    pinnedRows.join("")
  ));
  groupsHtml.push(renderSidebarTreeGroupHtml(
    "project_spaces",
    "项目空间",
    projectRows.length,
    Boolean(collapsedMap.project_spaces),
    projectRows.length > 0
      ? projectRows.join("")
      : '<div style="padding:4px 8px;font-size:11.5px;color:var(--exo-ink-tertiary)">暂无项目，点右上新建</div>'
  ));
  box.innerHTML = groupsHtml.join("");
}

function getInstalledExtensionsAndPluginsCount(spaceObj) {
  var seen = {};
  var addItem = function (item) {
    if (!item || typeof item !== "object" || item.enabled === false) return;
    var key = String(item.id || item.pluginId || item.name || "").trim().toLowerCase();
    if (!key) return;
    seen[key] = true;
  };
  var scopedExts = typeof getSpaceScopedExtensions === "function"
    ? getSpaceScopedExtensions(spaceObj)
    : (Array.isArray(state.extensions) ? state.extensions.filter(function (e) { return e && e.enabled !== false; }) : []);
  for (var i = 0; i < scopedExts.length; i += 1) addItem(scopedExts[i]);
  var allExts = Array.isArray(state.extensions) ? state.extensions : [];
  for (var ae = 0; ae < allExts.length; ae += 1) addItem(allExts[ae]);

  var catalogEcos = (state.capabilityCatalog && Array.isArray(state.capabilityCatalog.detectedEcosystems))
    ? state.capabilityCatalog.detectedEcosystems : [];
  for (var ci = 0; ci < catalogEcos.length; ci += 1) addItem(catalogEcos[ci]);

  var detectedEcos = Array.isArray(state.detectedEcosystems) ? state.detectedEcosystems : [];
  for (var di = 0; di < detectedEcos.length; di += 1) addItem(detectedEcos[di]);

  var installedPlugins = (state.localAssets && state.localAssets.projectsAndPlugins && Array.isArray(state.localAssets.projectsAndPlugins.installedPlugins))
    ? state.localAssets.projectsAndPlugins.installedPlugins : [];
  for (var pi = 0; pi < installedPlugins.length; pi += 1) addItem(installedPlugins[pi]);

  return Object.keys(seen).length;
}

function mapSpaceViewTokenToStage(tok) {
  if (tok === "chat") return "rooms";
  if (tok === "home") return "home";
  if (tok === "blueprint" || tok === "progress") return "blueprint";
  if (tok === "preview") return "preview";
  if (tok === "extensions" || tok === "snapshots" || tok === "vault") return "vault";
  if (tok === "memory") return "memory";
  if (tok === "local_apps") return "local_apps";
  return "home";
}

var REPLACEABLE_VIEW_LABELS = {
  vault: "历史版本与文件",
  snapshots: "历史版本与文件",
  memory: "知识与记忆",
  preview: "效果预览",
  blueprint: "任务与方案",
  progress: "项目进度"
};

function getFriendlyReplaceableViewLabel(viewName) {
  var k = String(viewName || "").trim().toLowerCase();
  return REPLACEABLE_VIEW_LABELS[k] || SPACE_VIEW_LABELS[k] || "内置视图";
}

function renderSpaceTabsBar() {
  var bar = $("spaceTabsBar");
  if (!bar) return;
  var isGlobalPureStage = (state.activeView === "home" || state.activeView === "swarm") && !state.splitPaneOpen;
  var isAllHandsRoom = state.activeView === "rooms" && state.activeSpaceId === "@all";
  var hideOnPureStage = isGlobalPureStage || (isAllHandsRoom && !state.splitPaneOpen);
  if (bar.classList) bar.classList.toggle("is-home-clean-hidden", hideOnPureStage);
  var sp = getActiveSpaceObject();
  var recipe = (sp && sp.recipe) || { templateId: "research_dev", views: ["blueprint", "preview", "snapshots"], widgets: [] };
  var hiddenMap = getCurrentSpaceHiddenViews();
  // Filter out global sidebar entries ("home", "chat", "local_apps") so spaceTabsBar NEVER duplicates left nav
  var rawViews = Array.isArray(recipe.views) ? recipe.views.slice() : [];
  var moduleViews = [];
  for (var rv = 0; rv < rawViews.length; rv += 1) {
    var tokRaw = String(rawViews[rv] || "").trim();
    if (!tokRaw || tokRaw === "home" || tokRaw === "chat" || tokRaw === "local_apps") continue;
    if (tokRaw === "extensions") tokRaw = "snapshots";
    if (moduleViews.indexOf(tokRaw) < 0) moduleViews.push(tokRaw);
  }
  var defaults = ["blueprint", "preview", "memory", "snapshots"];
  for (var di = 0; di < defaults.length; di += 1) {
    if (moduleViews.indexOf(defaults[di]) < 0 && !hiddenMap[defaults[di]]) {
      moduleViews.push(defaults[di]);
    }
  }

  var activeReplacements = Object.assign(
    {},
    (state.activeViewReplacements && typeof state.activeViewReplacements === "object") ? state.activeViewReplacements : {},
    (recipe.replacedDefaults && typeof recipe.replacedDefaults === "object") ? recipe.replacedDefaults : {}
  );
  var stageExts = getSpaceScopedExtensions(sp).filter(function (ext) {
    return ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0);
  });

  var activeTicketCnt = typeof getCurrentProjectActiveTicketCount === "function" ? getCurrentProjectActiveTicketCount() : 0;
  var tabsHtml = [];
  var seen = {};
  for (var i = 0; i < moduleViews.length; i += 1) {
    var tok = String(moduleViews[i] || "").trim();
    if (!tok || seen[tok] || hiddenMap[tok]) continue;
    seen[tok] = true;
    var targetStage = mapSpaceViewTokenToStage(tok);
    var repLookupKey = tok === "snapshots" ? "vault" : tok;
    var replacedByExtId = activeReplacements[tok] || activeReplacements[repLookupKey] || "";
    var replacedExt = replacedByExtId ? stageExts.find(function (e) { return e.id === replacedByExtId; }) : null;
    var isAct = replacedExt
      ? (state.activeView === "ext_stage" && state.activeStageExtensionId === replacedExt.id)
      : (state.activeView === targetStage);
    var label = SPACE_VIEW_LABELS[tok] || tok;
    if (tok === "preview" && sp.templateId === "academic_write") label = "文稿预览";
    var tabDisplayLabel = sanitizePlainCopy(replacedExt ? (replacedExt.name || label) : label);
    var btnAttr = replacedExt
      ? ('data-open-ext-stage="' + escapeHtml(replacedExt.id) + '"')
      : ('data-space-tab-view="' + escapeHtml(tok) + '"');
    var bpCountBadgeHtml = (tok === "blueprint" && !replacedExt && activeTicketCnt > 0)
      ? '<span class="space-tab-count exo-num">' + activeTicketCnt + '</span>'
      : '';
    tabsHtml.push(
      '<button type="button" class="space-tab-btn' + (isAct ? ' is-active' : '') + (replacedExt ? ' is-ext' : '') + '" ' + btnAttr +
        ' data-space-tab-ctx="view" data-space-tab-key="' + escapeHtml(tok) + '" data-space-tab-label="' + escapeHtml(tabDisplayLabel) + '"' +
        ' title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>' + escapeHtml(tabDisplayLabel) + '</span>' +
        bpCountBadgeHtml +
        (replacedExt ? '<span class="ext-tag">扩展</span>' : '') +
      '</button>'
    );
  }

  // Equal-rights stage_tab extensions mounted for this space
  for (var j = 0; j < stageExts.length; j += 1) {
    var ext = stageExts[j];
    var alreadyShownAsReplacement = Object.keys(activeReplacements).some(function (vk) {
      var mappedTabTok = vk === "vault" ? "snapshots" : vk;
      return activeReplacements[vk] === ext.id && (seen[vk] || seen[mappedTabTok]) && !hiddenMap[vk] && !hiddenMap[mappedTabTok];
    });
    if (alreadyShownAsReplacement) continue;
    var extKey = "ext:" + ext.id;
    if (hiddenMap[extKey]) continue;
    var extAct = state.activeView === "ext_stage" && state.activeStageExtensionId === ext.id;
    var extLabel = sanitizePlainCopy(ext.name || ext.id);
    tabsHtml.push(
      '<button type="button" class="space-tab-btn is-ext' + (extAct ? ' is-active' : '') + '" data-open-ext-stage="' + escapeHtml(ext.id) + '"' +
        ' data-space-tab-ctx="ext" data-space-tab-key="' + escapeHtml(extKey) + '" data-space-tab-label="' + escapeHtml(extLabel) + '"' +
        ' title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>' + escapeHtml(extLabel) + '</span>' +
        '<span class="ext-tag">扩展</span>' +
      '</button>'
    );
  }

  if (state.activeView === "compare_stage") {
    tabsHtml.push(
      '<button type="button" class="space-tab-btn is-active" data-jump-view="compare_stage" data-space-tab-ctx="temp" data-space-tab-key="compare_stage" data-space-tab-label="方案对比" title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>方案对比</span>' +
      '</button>'
    );
  }

  if (state.activeView === "collab") {
    tabsHtml.push(
      '<button type="button" class="space-tab-btn is-active" data-jump-view="collab" data-space-tab-ctx="temp" data-space-tab-key="collab" data-space-tab-label="工作流" title="点击切换；右键或鼠标中键可关闭此标签">' +
        '<span>工作流</span>' +
      '</button>'
    );
  }

  var dispName = sp.isAllSpace
    ? "全员群"
    : (sp.isTopicSpace || sp.isCustomGroup ? sanitizePlainCopy(sp.displayName || sp.name) : cleanHumanWorkspaceName(sp.displayName || sp.name, sp.workspaceDir));
  var isRoomSpace = Boolean(sp.isAllSpace || sp.isCustomGroup);
  var primaryTargetView = isRoomSpace
    ? "rooms"
    : ((state.lastMainContext && state.lastMainContext.view === "rooms" && (!state.lastMainContext.spaceId || state.lastMainContext.spaceId === sp.spaceId)) ? "rooms" : "home");
  var primaryActive = isRoomSpace ? (state.activeView === "rooms") : (state.activeView === primaryTargetView);
  var primaryTitle = isRoomSpace
    ? ("点击回到「" + dispName + "」群聊；右键可批量管理其他标签")
    : ("点击回到「" + dispName + "」" + (primaryTargetView === "rooms" ? "群聊" : "总览") + "；右键可批量管理其他标签");
  var primaryRoomWs = sp.isAllSpace ? "@all" : (sp.workspaceDir || "");
  var renderedCount = getRenderedWorkbenchWidgetsCount(sp);
  var isNarrow = isNarrowDrawerViewport();
  var wbExpandedWide = !isNarrow && !state.workbenchCollapsed;
  var showRightBtn = isNarrow || state.workbenchCollapsed;
  var rightBtnHtml = showRightBtn
    ? ('<button type="button" class="btn-mini" id="toggleWorkbenchBtn" title="' + (isNarrow ? '打开右侧面板' : '展开右侧面板') + '">' +
        '<span>右侧面板</span>' +
        (renderedCount > 0 ? ('<span class="exo-num">(' + renderedCount + ')</span>') : '') +
      '</button>')
    : '';

  bar.innerHTML =
    '<div class="space-tabs-badge">' +
      '<button type="button" class="space-context-pill space-primary-tab' + (primaryActive ? ' is-active' : '') + '" data-space-primary-tab="' + escapeHtml(primaryTargetView) + '" data-space-primary-ws="' + escapeHtml(primaryRoomWs) + '" data-space-tab-ctx="primary" data-space-tab-key="primary" data-space-tab-label="' + escapeHtml(dispName) + '" title="' + escapeHtml(primaryTitle) + '">' +
        '<span class="space-primary-label">' + escapeHtml(dispName) + '</span>' +
      '</button>' +
    '</div>' +
    '<div class="space-tabs-scroll">' +
      tabsHtml.join("") +
      '<button type="button" class="space-tab-add" id="spaceTabsAddExtBtn" title="从全部功能中打开更多模块或扩展">添加</button>' +
    '</div>' +
    '<div class="space-tabs-right">' + (wbExpandedWide ? '' : rightBtnHtml) + '</div>';
}

function getVisibleWorkbenchWidgetIds(spaceObj) {
  var sp = spaceObj || getActiveSpaceObject();
  var recipe = (sp && sp.recipe) || {};
  var widgets = Array.isArray(recipe.widgets) ? recipe.widgets.slice() : [];
  var pinned = Array.isArray(recipe.pinned) ? recipe.pinned : [];
  var dismissed = Array.isArray(recipe.dismissed) ? recipe.dismissed : [];
  var dismissedSet = {};
  for (var d = 0; d < dismissed.length; d += 1) dismissedSet[dismissed[d]] = true;

  // Auto-include mounted extensions declaring side_widget / panel_widget slot for this space
  var scopedExts = getSpaceScopedExtensions(sp);
  for (var ei = 0; ei < scopedExts.length; ei += 1) {
    var extItem = scopedExts[ei];
    var hasSideSlot = extItem.slot === "panel_widget" || (Array.isArray(extItem.slotTypes) && extItem.slotTypes.indexOf("side_widget") >= 0);
    if (hasSideSlot) {
      var extWid = "ext:" + extItem.id;
      if (widgets.indexOf(extWid) < 0 && !dismissedSet[extWid]) widgets.push(extWid);
    }
  }

  // Include pinned widgets even if absent from widgets[]
  for (var p = 0; p < pinned.length; p += 1) {
    if (widgets.indexOf(pinned[p]) < 0 && !dismissedSet[pinned[p]]) widgets.unshift(pinned[p]);
  }
  // Sort pinned widgets to top while keeping stable order
  var pinnedSet = {};
  for (var k = 0; k < pinned.length; k += 1) pinnedSet[pinned[k]] = true;
  var filtered = widgets.filter(function (w) { return w && !dismissedSet[w]; });
  filtered.sort(function (a, b) {
    var pa = pinnedSet[a] ? 0 : 1;
    var pb = pinnedSet[b] ? 0 : 1;
    return pa - pb;
  });
  return filtered;
}

function getRenderedWorkbenchWidgetsCount(spaceObj) {
  var sp = spaceObj || getActiveSpaceObject();
  var recipe = (sp && sp.recipe) || { templateId: "blank", widgets: [], pinned: [], dismissed: [] };
  var pinned = Array.isArray(recipe.pinned) ? recipe.pinned : [];
  var pinnedSet = {};
  for (var i = 0; i < pinned.length; i += 1) pinnedSet[pinned[i]] = true;
  var ids = getVisibleWorkbenchWidgetIds(sp);
  var cnt = 0;
  for (var w = 0; w < ids.length; w += 1) {
    if (renderSingleWorkbenchWidget(ids[w], sp, recipe, Boolean(pinnedSet[ids[w]]))) cnt += 1;
  }
  return cnt;
}

function renderWorkbenchWidgetShell(widgetId, title, badgeHtml, bodyHtml, isPinned) {
  var folded = Boolean(state.collapsedWidgetIds && state.collapsedWidgetIds[widgetId]);
  var customH = (!folded && state.widgetHeights && typeof state.widgetHeights[widgetId] === "number" && state.widgetHeights[widgetId] >= 90)
    ? Math.round(state.widgetHeights[widgetId]) : 0;
  var styleAttr = customH ? (' style="height:' + customH + 'px;flex-shrink:0"') : '';
  return '<section class="wb-widget' + (isPinned ? ' is-pinned' : '') + (folded ? ' is-folded' : '') + '" data-wb-widget="' + escapeHtml(widgetId) + '"' + styleAttr + '>' +
    '<div class="wb-widget-head">' +
      '<div class="wb-widget-title"><span>' + escapeHtml(title) + '</span>' + (badgeHtml || '') + '</div>' +
      '<div class="wb-widget-controls">' +
        '<button type="button" class="wb-ctrl-btn" data-wb-fold="' + escapeHtml(widgetId) + '" title="' + (folded ? '展开卡片' : '折叠卡片') + '">' + (folded ? '展开' : '折叠') + '</button>' +
        '<button type="button" class="wb-ctrl-btn' + (isPinned ? ' is-pinned' : '') + '" data-wb-pin="' + escapeHtml(widgetId) + '" title="' + (isPinned ? '取消置顶' : '置顶卡片，不自动收起') + '">' + (isPinned ? '已置顶' : '置顶') + '</button>' +
        '<button type="button" class="wb-ctrl-btn" data-wb-dismiss="' + escapeHtml(widgetId) + '" title="从当前项目移除此卡片">移除</button>' +
      '</div>' +
    '</div>' +
    '<div class="wb-widget-body">' + bodyHtml + '</div>' +
    '<div class="wb-widget-resizer" data-wb-resize-widget="' + escapeHtml(widgetId) + '" role="separator" aria-orientation="horizontal" title="上下拖动调整卡片高度；双击恢复自适应"></div>' +
  '</section>';
}

function getSupersededWorkflowQuestionIdSet() {
  var set = {};
  var runs = (state.workflowOverview && Array.isArray(state.workflowOverview.runs))
    ? state.workflowOverview.runs
    : [];
  for (var i = 0; i < runs.length; i += 1) {
    var r = runs[i];
    if (!r || r.status === "waiting_human") continue;
    var hist = Array.isArray(r.gateHistory) ? r.gateHistory : [];
    for (var j = hist.length - 1; j >= 0; j -= 1) {
      var h = hist[j];
      if (h && (h.autoSuperseded === true || h.decision === "superseded_by_session") && h.questionId) {
        set[String(h.questionId)] = true;
      }
    }
  }
  return set;
}

function enhanceWorkflowRunCardWithSupersededNote(baseFn) {
  if (typeof baseFn !== "function" || baseFn.__exoSupersededWrapped) return baseFn;
  var wrapped = function (run, defsById) {
    var html = baseFn.apply(this, arguments);
    if (
      typeof html === "string"
      && run
      && String(run.status || "").trim().toLowerCase() === "running"
      && run.lastGateSupersededNote
      && html.indexOf("wf-superseded-note") < 0
      && html.indexOf(escapeHtml(run.lastGateSupersededNote)) < 0
    ) {
      var noteHtml =
        '<div class="wf-superseded-note" style="font-size:11.5px;color:var(--exo-ink-tertiary);padding:4px 8px;border-radius:6px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline)">' +
          escapeHtml(sanitizePlainCopy(run.lastGateSupersededNote)) +
        '</div>';
      var anchor = '<div class="wf-card-foot">';
      var idx = html.lastIndexOf(anchor);
      if (idx >= 0) return html.slice(0, idx) + noteHtml + html.slice(idx);
      var endIdx = html.lastIndexOf("</article>");
      if (endIdx >= 0) return html.slice(0, endIdx) + noteHtml + html.slice(endIdx);
      return html + noteHtml;
    }
    return html;
  };
  wrapped.__exoSupersededWrapped = true;
  return wrapped;
}

function renderSideWorkbench() {
  try {
    if (typeof renderWorkflowRunCard === "function" && !renderWorkflowRunCard.__exoSupersededWrapped) {
      renderWorkflowRunCard = enhanceWorkflowRunCardWithSupersededNote(renderWorkflowRunCard);
    }
  } catch (_e) {}
  var pane = $("sideWorkbenchPane");
  var box = $("workbenchWidgetsBox");
  var badge = $("workbenchRecipeBadge");
  var scrim = $("workbenchScrim");
  if (!pane || !box) return;

  var sp = getActiveSpaceObject();
  var recipe = (sp && sp.recipe) || { templateId: "blank", widgets: [], pinned: [], dismissed: [] };
  var tpl = SPACE_TEMPLATE_META[recipe.templateId || sp.templateId] || SPACE_TEMPLATE_META.blank;
  if (badge) badge.textContent = tpl.name;

  var isNarrow = isNarrowDrawerViewport();
  if (isNarrow) {
    pane.classList.remove("collapsed");
    pane.classList.toggle("is-drawer-open", Boolean(state.workbenchDrawerOpen));
    if (scrim) scrim.classList.toggle("open", Boolean(state.workbenchDrawerOpen));
  } else {
    pane.classList.remove("is-drawer-open");
    if (scrim) scrim.classList.remove("open");
    pane.classList.toggle("collapsed", Boolean(state.workbenchCollapsed));
  }
  var rightResizer = $("rightPaneResizer");
  if (rightResizer) rightResizer.classList.toggle("is-hidden", Boolean(state.workbenchCollapsed) || isEmbeddedHost() || isNarrow);
  if (!isNarrow && state.workbenchCollapsed) return;
  if (isNarrow && !state.workbenchDrawerOpen) return;

  // Preserve active editing element in persona_notes or budget_guard
  var activeEl = document.activeElement;
  var activeId = activeEl && activeEl.id ? activeEl.id : "";
  if (activeId === "wbPersonaTextarea" || activeId === "wbBudgetInput") return;

  var pinned = Array.isArray(recipe.pinned) ? recipe.pinned : [];
  var pinnedSet = {};
  for (var i = 0; i < pinned.length; i += 1) pinnedSet[pinned[i]] = true;
  var widgetIds = getVisibleWorkbenchWidgetIds(sp);
  var blocks = [];

  for (var w = 0; w < widgetIds.length; w += 1) {
    var wid = widgetIds[w];
    var isPinned = Boolean(pinnedSet[wid]);
    var html = renderSingleWorkbenchWidget(wid, sp, recipe, isPinned);
    if (html) blocks.push(html);
  }

  if (blocks.length === 0) {
    box.innerHTML =
      '<div class="wb-empty-note">' +
        '<div style="font-weight:560;color:var(--exo-ink-secondary)">右侧面板清爽留白</div>' +
        '<div>需要待确认提醒、历史版本、风格笔记、预算提醒或实时状态时，点下方随时添加。</div>' +
        '<button type="button" class="btn-mini" data-open-modal="catalogModal">添加</button>' +
      '</div>';
  } else {
    box.innerHTML = blocks.join("");
  }
}

function renderSingleWorkbenchWidget(wid, sp, recipe, isPinned) {
  var curWs = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  var curName = sp ? (sp.displayName || sp.name || workspaceBaseName(curWs)) : workspaceBaseName(curWs);

  if (wid === "decisions") {
    var gate = getCurrentHomeGate();
    var itemsHtml = [];
    for (var c = 0; c < gate.conflictCompares.length; c += 1) {
      itemsHtml.push(renderReviewCompareCardHtml(gate.conflictCompares[c], {
        projectName: curName,
        workspaceDir: curWs,
        compact: true,
        index: c
      }));
    }
    var supersededWfQids = getSupersededWorkflowQuestionIdSet();
    for (var q = 0; q < gate.activeQuestions.length; q += 1) {
      var qs = gate.activeQuestions[q];
      var qidStr = String((qs && (qs.questionId || qs.id)) || "");
      if (qidStr && supersededWfQids[qidStr]) continue;
      var qp = parseHumanQuestionDisplay(qs.topic || "", qs.question || qs.summary || "");
      itemsHtml.push(
        '<div class="wb-decision-mini">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span class="pill-chip amber">待确认</span>' + (qp.workflowBadge ? ('<span class="pill-chip teal">' + escapeHtml(qp.workflowBadge) + '</span>') : '') + '</div>' +
          '<div style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">' + escapeHtml(qp.topic || "待确认事项") + '</div>' +
          '<div style="font-size:11.5px;color:var(--exo-ink-secondary)">' + renderMultilineEscapedHtml(qp.question || "") + '</div>' +
          '<button type="button" class="btn-mini" data-jump-view="home">前往处理</button>' +
        '</div>'
      );
    }
    var roomAsks = Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman : [];
    for (var ra = 0; ra < roomAsks.length; ra += 1) {
      var ask = roomAsks[ra];
      if (!ask) continue;
      itemsHtml.push(
        '<div class="wb-decision-mini">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px"><span class="pill-chip amber">群里等你指示</span><span style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(ask.from || "群成员") + '</span></div>' +
          '<div style="font-size:12px;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(ask.summary || "有群内事项等你确认")) + '</div>' +
          '<button type="button" class="btn-mini" data-open-rooms="' + escapeHtml(ask.workspaceDir || "@all") + '">去群里回复</button>' +
        '</div>'
      );
    }
    var readyList = (Array.isArray(state.handoffReadyItems) ? state.handoffReadyItems : [])
      .filter(function (r) { return r && r.acked !== true; });
    for (var ri = 0; ri < Math.min(readyList.length, 3); ri += 1) {
      var rItem = readyList[ri];
      var isTopicReady = !rItem.workspaceDir;
      itemsHtml.push(
        '<div class="wb-decision-mini">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
            '<span class="pill-chip ' + (isTopicReady ? 'teal' : 'ok') + '">' + escapeHtml(isTopicReady ? '自由话题 · 成果待查看' : '成果待查看') + '</span>' +
          '</div>' +
          '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(rItem.title || "待查看成果")) + '</div>' +
          '<div style="display:flex;gap:5px;flex-wrap:wrap">' +
            '<button type="button" class="btn-mini" data-ready-open="' + escapeHtml(rItem.handoffId || "") + '">查看原讨论</button>' +
            '<button type="button" class="btn-mini" data-ready-ack="' + escapeHtml(rItem.handoffId || "") + '">标已看</button>' +
          '</div>' +
        '</div>'
      );
    }
    if (itemsHtml.length === 0) {
      if (!isPinned) return "";
      return renderWorkbenchWidgetShell(wid, "待确认", '<span class="pill-chip ok">0 项</span>',
        '<div style="font-size:12px;color:var(--exo-ink-tertiary)">当前无待确认或方案分歧。</div>', isPinned);
    }
    return renderWorkbenchWidgetShell(wid, "待确认", '<span class="pill-chip amber">' + itemsHtml.length + ' 项</span>', itemsHtml.join(""), isPinned);
  }

  if (wid === "progress") {
    // Gently fold duplicate unpinned progress summary while main stage is already showing workflow progress
    if (state.activeView === "collab" && !isPinned) return "";
    var allTopicTasks = Array.isArray(state.topicTasks) ? state.topicTasks : [];
    var isTopicSpaceCur = Boolean(sp && (sp.isTopicSpace || (!sp.workspaceDir && sp.spaceId && sp.spaceId !== "@all")));
    if (isTopicSpaceCur) {
      var matchedTopic = allTopicTasks.find(function (t) {
        return t && (t.spaceId === sp.spaceId || t.topicId === sp.spaceId);
      }) || allTopicTasks[0] || null;
      if (!matchedTopic) {
        if (!isPinned) return "";
        return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip teal">自由话题</span>',
          '<div style="font-size:12px;color:var(--exo-ink-tertiary)">当前自由话题暂无进行中的步骤。</div>', isPinned);
      }
      var tSteps = Array.isArray(matchedTopic.steps) ? matchedTopic.steps : [];
      var tDone = tSteps.filter(function (s) { return s && s.status === "done"; }).length;
      var tPct = tSteps.length > 0 ? Math.round((tDone / tSteps.length) * 100) : (matchedTopic.attentionState === "done" ? 100 : 35);
      var tBody =
        '<div style="font-size:12.5px;font-weight:560;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(matchedTopic.goal || "自由话题任务")) + '</div>' +
        '<div class="wb-progress-track"><div class="wb-progress-fill" style="width:' + tPct + '%"></div></div>' +
        '<div style="font-size:11.5px;color:var(--exo-ink-secondary)">' + escapeHtml(sanitizePlainCopy(matchedTopic.lastActionSummary || matchedTopic.attentionText || "持续推进中")) + '</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini" data-jump-view="collab">打开工作流</button>' +
          '<button type="button" class="btn-mini" data-topic-task-delegate="' + escapeHtml(matchedTopic.scopeKey || matchedTopic.topicId || matchedTopic.spaceId || "") + '">转为任务</button>' +
        '</div>';
      return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip teal">自由话题</span>', tBody, isPinned);
    }
    var snap = (state.wbState && state.wbState.tickets) || null;
    var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
    var inProg = Array.isArray(cols.inProgress) ? cols.inProgress.length : (Array.isArray(cols.in_progress) ? cols.in_progress.length : 0);
    var inRev = Array.isArray(cols.inReview) ? cols.inReview.length : (Array.isArray(cols.in_review) ? cols.in_review.length : 0);
    var doneCnt = Array.isArray(cols.done) ? cols.done.length : 0;
    var backlogCnt = Array.isArray(cols.backlog) ? cols.backlog.length : 0;
    var totalTk = inProg + inRev + doneCnt + backlogCnt;
    var bpNodes = (state.wbState && state.wbState.blueprint && Array.isArray(state.wbState.blueprint.nodes))
      ? state.wbState.blueprint.nodes.length : 0;
    var lanes = getMergedCollabLanes();
    if (totalTk === 0 && bpNodes === 0 && lanes.length === 0 && allTopicTasks.length === 0) {
      if (!isPinned) return "";
      return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip">待建立</span>',
        '<div style="font-size:12px;color:var(--exo-ink-tertiary)">当前项目尚未建立方案或任务。</div>', isPinned);
    }
    if (totalTk === 0 && bpNodes === 0 && lanes.length === 0 && allTopicTasks.length > 0) {
      var topicSummaryBody =
        '<div style="font-size:12px;color:var(--exo-ink-secondary)">当前有 ' + allTopicTasks.length + ' 项自由话题任务正在跟踪，无需绑定目录即可查看。</div>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini" data-jump-view="collab">打开工作流</button>' +
        '</div>';
      return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip teal">自由话题 ' + allTopicTasks.length + '</span>', topicSummaryBody, isPinned);
    }
    var pct = totalTk > 0 ? Math.round((doneCnt / totalTk) * 100) : (bpNodes > 0 ? 100 : 0);
    var body =
      '<div style="display:flex;align-items:center;justify-content:space-between;font-size:12px">' +
        '<span>' + (totalTk > 0 ? ('已完成 ' + doneCnt + '/' + totalTk) : ('方案 ' + bpNodes + ' 节')) + '</span>' +
        '<span class="exo-num" style="font-weight:600;color:var(--exo-brand-accent-ink)">' + pct + '%</span>' +
      '</div>' +
      '<div class="wb-progress-track"><div class="wb-progress-fill" style="width:' + pct + '%"></div></div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:5px">' +
        (inProg > 0 ? '<button type="button" class="pill-chip pill-chip-btn ok" data-jump-tickets-filter="inProgress" title="查看进行中的任务">进行中 ' + inProg + '</button>' : '') +
        (inRev > 0 ? '<button type="button" class="pill-chip pill-chip-btn amber" data-jump-tickets-filter="inReview" title="前往任务看板验收">待验收 ' + inRev + '</button>' : '') +
        (bpNodes > 0 ? '<button type="button" class="pill-chip pill-chip-btn" data-jump-blueprint-top="1" title="打开方案章节">方案 ' + bpNodes + ' 节</button>' : '') +
        (lanes.length > 0 ? '<button type="button" class="pill-chip pill-chip-btn teal" data-jump-view="collab" title="查看工作流并发进展">并发 ' + lanes.length + ' 路</button>' : '') +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-jump-view="blueprint">打开任务面板</button>' +
        '<button type="button" class="btn-mini" data-jump-view="collab">打开工作流</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "任务进度", '<span class="pill-chip ok">' + pct + '%</span>', body, isPinned);
  }

  if (wid === "snapshots") {
    var avail = getUndoAvailability();
    var u = state.undo || {};
    var snaps = !u.isGitRepo && Array.isArray(u.snapshots) ? u.snapshots.slice(0, 3) : [];
    var commits = u.isGitRepo && Array.isArray(u.commits) ? u.commits.slice(0, 3) : [];
    var listHtml = snaps.length > 0
      ? snaps.map(function (s) {
          return '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11.5px;padding:4px 0;border-bottom:1px solid var(--exo-border-hairline)">' +
            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(sanitizePlainCopy(s.title || "备份记录")) + ' · ' + escapeHtml(formatTime(s.at)) + '</span>' +
            '<button type="button" class="btn-mini" style="height:26px;padding:0 8px;font-size:11px" data-revert-mode="local_snapshot" data-revert-hash="' + escapeHtml(s.snapshotId || s.hash || "") + '">恢复</button>' +
          '</div>';
        }).join("")
      : (commits.length > 0
        ? commits.map(function (c) {
            var rawTitle = String(c.title || "").replace(/^(?:feat|fix|chore|refactor|docs|test|style|perf|build|ci)(?:\([^)]*\))?:\s*/i, "");
            var cleanTitle = sanitizePlainCopy(rawTitle || "版本记录");
            var timeTag = c.at ? (" · " + formatTime(c.at)) : "";
            return '<div style="font-size:11.5px;color:var(--exo-ink-secondary);padding:3px 0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + escapeHtml((c.shortHash ? (c.shortHash + " · ") : "") + String(c.title || "")) + '">' + escapeHtml(cleanTitle + timeTag) + '</div>';
          }).join("")
        : '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">普通文件夹也能随时恢复上一步，改动前点下方即可创建备份。</div>');
    var body =
      '<div style="font-size:12px;color:var(--exo-ink-secondary)">' + escapeHtml(sanitizePlainCopy(avail.statusText)) + '</div>' +
      listHtml +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-take-snapshot="1"' + (state.takingSnapshot ? ' disabled' : '') + '>' + (state.takingSnapshot ? '备份中…' : '创建备份') + '</button>' +
        '<button type="button" class="btn-mini" data-wb-revert="1"' + (avail.canRevert ? '' : ' disabled') + '>恢复上一步</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "历史版本", '<span class="pill-chip ok">' + (u.isGitRepo ? '已开启' : '已就绪') + '</span>', body, isPinned);
  }

  if (wid === "preview_card") {
    var pSlice = state.wbState && state.wbState.previews;
    var vers = (pSlice && Array.isArray(pSlice.versions)) ? pSlice.versions : [];
    var latest = vers.length > 0 ? vers[vers.length - 1] : null;
    if (!latest && !isPinned) return "";
    var body = latest
      ? ('<div style="font-size:12.5px;font-weight:560;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(latest.label || latest.title || latest.versionId)) + '</div>' +
         '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">共 ' + vers.length + ' 个预览版本' + (latest.createdAt ? (' · ' + formatTime(latest.createdAt)) : '') + '</div>' +
         '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
           '<button type="button" class="btn-mini" data-bp-preview="' + escapeHtml(latest.versionId || "") + '">打开预览</button>' +
         '</div>')
      : '<div style="font-size:12px;color:var(--exo-ink-tertiary)">尚无预览版本，生成网页原型、图表或文档后会在这里显示入口。</div>';
    return renderWorkbenchWidgetShell(wid, "效果预览", latest ? '<span class="pill-chip teal">' + vers.length + ' 版</span>' : '', body, isPinned);
  }

  if (wid === "autonomous_watch") {
    var halted = Boolean(state.safetyStatus && (state.safetyStatus.emergencyStopped || state.safetyStatus.halted));
    var watchText = halted ? "自动执行已暂停，可随时恢复" : "巡航待命中，发现进展会在群聊汇报";
    var body =
      '<div style="display:flex;align-items:center;gap:7px">' +
        '<span class="status-dot ' + (halted ? 'amber' : 'pulse') + '"></span>' +
        '<span style="font-size:12px;color:var(--exo-ink-primary)">' + escapeHtml(watchText) + '</span>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini ' + (halted ? '' : 'btn-danger-soft') + '" data-wb-toggle-cruise="1">' + (halted ? '恢复自动巡航' : '暂停自动巡航') + '</button>' +
        '<button type="button" class="btn-mini" data-open-rooms="' + escapeHtml(curWs || "@all") + '">打开群聊</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "自动巡航", '<span class="pill-chip ' + (halted ? 'amber' : 'ok') + '">' + (halted ? '已暂停' : '运行中') + '</span>', body, isPinned);
  }

  if (wid === "persona_notes") {
    var spKey = (sp && sp.spaceId) || getActiveSpaceKey();
    var hasDirtyNotes = Boolean(state.personaDraftBySpace && Object.prototype.hasOwnProperty.call(state.personaDraftBySpace, spKey));
    var notesVal = hasDirtyNotes ? String(state.personaDraftBySpace[spKey] || "") : (typeof recipe.personaNotes === "string" ? recipe.personaNotes : "");
    var body =
      '<textarea class="exo-textarea" id="wbPersonaTextarea" rows="3" placeholder="写下这个项目的风格约定、常用提示或协作偏好…">' + escapeHtml(notesVal) + '</textarea>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<span style="font-size:11px;color:var(--exo-ink-tertiary)">' + (hasDirtyNotes ? '有未保存修改' : '仅本项目生效') + '</span>' +
        '<button type="button" class="btn-mini" id="wbSavePersonaBtn">保存笔记</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "风格与约定", '<span class="pill-chip">' + (hasDirtyNotes ? '待保存' : '可编辑') + '</span>', body, isPinned);
  }

  if (wid === "budget_guard") {
    var lim = (recipe.budgetLimitYuan !== null && recipe.budgetLimitYuan !== undefined) ? Number(recipe.budgetLimitYuan) : null;
    var rawSpent = state.vitals && state.vitals.todayEstimatedCostYuan;
    var hasRealSpent = typeof rawSpent === "number" && isFinite(rawSpent);
    var spent = hasRealSpent ? rawSpent : 0;
    var pct = (hasRealSpent && lim && lim > 0) ? Math.min(100, Math.round((spent / lim) * 100)) : 0;
    var fillCls = pct >= 100 ? "is-over" : (pct >= 75 ? "is-warn" : "");
    var noExtra = Boolean(state.policies && state.policies.resourceBounds && state.policies.resourceBounds.noExtraCost);
    var budgetSummaryText = hasRealSpent
      ? (lim !== null ? ('已用 ¥' + spent.toFixed(2) + ' / 上限 ¥' + lim.toFixed(2)) : ('今日估算 ¥' + spent.toFixed(2)))
      : (lim !== null ? ('上限 ¥' + lim.toFixed(2) + ' · 暂未接入实时计费') : '未设每日上限 · 按红线提醒');
    var body =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px">' +
        '<span>今日预算提醒</span>' +
        '<span class="exo-num" style="font-weight:600;color:var(--exo-ink-primary);text-align:right">' + escapeHtml(budgetSummaryText) + '</span>' +
      '</div>' +
      (hasRealSpent ? '<div class="wb-progress-track"><div class="wb-progress-fill wb-budget-fill ' + fillCls + '" style="width:' + pct + '%"></div></div>' : '') +
      '<div style="display:flex;align-items:center;gap:6px">' +
        '<input type="number" class="exo-input" id="wbBudgetInput" min="0" step="0.5" style="height:28px" value="' + (lim !== null ? escapeHtml(String(lim)) : '') + '" placeholder="每日上限（元）" />' +
        '<button type="button" class="btn-mini" id="wbSaveBudgetBtn">保存上限</button>' +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;font-size:11.5px;padding-top:4px;border-top:1px solid var(--exo-border-hairline)">' +
        '<span>禁止额外扣费</span>' +
        '<span class="pill-chip ' + (noExtra ? 'ok' : '') + '">' + (noExtra ? '已开启' : '未开启') + '</span>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "预算提醒", lim !== null ? ('<span class="pill-chip ok">¥' + lim + '/日</span>') : '<span class="pill-chip">未设限</span>', body, isPinned);
  }

  if (wid === "telemetry") {
    var v = state.vitals || {};
    var lat = v.latencySummary || {};
    var mobOn = isMobileOnline();
    var frpRunning = Boolean(state.frpConfig && state.frpConfig.frpc && state.frpConfig.frpc.running);
    var extPluginCount = getInstalledExtensionsAndPluginsCount(sp);
    var body =
      '<div class="vitals-kv" style="padding:4px 0"><span>本机延迟</span><span class="exo-num">' + (typeof lat.currentMs === "number" ? (lat.currentMs + " ms") : "待检测") + '</span></div>' +
      '<div class="vitals-kv" style="padding:4px 0"><span>远程中转</span><span class="pill-chip ' + (frpRunning ? 'ok' : '') + '">' + (frpRunning ? '运行中' : '按需开启') + '</span></div>' +
      '<div class="vitals-kv" style="padding:4px 0"><span>手机连接</span><span class="pill-chip ' + (mobOn ? 'ok' : '') + '">' + (mobOn ? '手机已连接' : '未连接') + '</span></div>' +
      '<div class="vitals-kv" style="padding:4px 0">' +
        '<span>已装扩展与插件</span>' +
        '<span style="display:inline-flex;align-items:center;gap:6px">' +
          '<span class="exo-num">' + extPluginCount + ' 个</span>' +
          '<button type="button" class="btn-mini" data-open-vault-ext="1" style="height:26px;padding:0 8px;font-size:11.5px" title="前往历史与扩展管理查看全部扩展">管理</button>' +
        '</span>' +
      '</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" id="wbRunProbeBtn">重新检测</button>' +
        '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "实时状态", '<span class="pill-chip ok">在线</span>', body, isPinned);
  }

  if (wid === "workflow_loop") {
    var wfRuns = (state.workflowOverview && Array.isArray(state.workflowOverview.runs))
      ? state.workflowOverview.runs
      : [];
    var wfWaiting = wfRuns.filter(function (r) { return r && String(r.status || "").toLowerCase() === "waiting_human"; });
    var wfSuperseded = wfRuns.filter(function (r) {
      return r && String(r.status || "").toLowerCase() === "running" && Boolean(r.lastGateSupersededNote);
    });
    var noteRows = wfSuperseded.slice(0, 2).map(function (r) {
      return '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' +
        escapeHtml(sanitizePlainCopy((r.title || r.workflowId || "工作流") + "：" + r.lastGateSupersededNote)) +
      '</div>';
    }).join("");
    var badgeChip = wfWaiting.length > 0
      ? ('<span class="pill-chip amber">' + wfWaiting.length + ' 项待确认</span>')
      : '<span class="pill-chip">防调歪</span>';
    var body =
      '<div style="font-size:12px;color:var(--exo-ink-secondary)">每轮调参或改稿前先创建备份，调歪随时一键恢复上一版。</div>' +
      noteRows +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-take-snapshot="1">创建备份</button>' +
        '<button type="button" class="btn-mini" data-open-modal="kitsModal">使用指南</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "循环微调", badgeChip, body, isPinned);
  }

  if (wid === "extension_quick") {
    var exts = getSpaceScopedExtensions(sp);
    var ecos = (Array.isArray(state.detectedEcosystems) ? state.detectedEcosystems : []).filter(function (e) {
      return e && !e.mounted && (typeof isDetectedEcosystemRelevantToActiveWorkspace === "function" ? isDetectedEcosystemRelevantToActiveWorkspace(e) : false);
    });
    var rows = exts.slice(0, 4).map(function (ext) {
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0;border-bottom:1px solid var(--exo-border-hairline)">' +
        '<span style="font-weight:520;color:var(--exo-ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(sanitizePlainCopy(ext.name || ext.id)) + '</span>' +
        '<button type="button" class="btn-mini" style="height:26px;padding:0 8px;font-size:11px" data-open-ext-stage="' + escapeHtml(ext.id) + '">打开</button>' +
      '</div>';
    });
    for (var ei = 0; ei < ecos.length; ei += 1) {
      rows.push(
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding:4px 0">' +
          '<span style="color:var(--exo-brand-accent-ink);font-weight:560">' + escapeHtml(sanitizePlainCopy(ecos[ei].name || ecos[ei].id)) + '（本项目专属）</span>' +
          '<button type="button" class="btn-mini" style="height:26px;padding:0 8px;font-size:11px" data-mount-ecosystem="' + escapeHtml(ecos[ei].id) + '">打开画板</button>' +
        '</div>'
      );
    }
    var body = (rows.length > 0 ? rows.join("") : '<div style="font-size:12px;color:var(--exo-ink-tertiary)">本项目暂未接入扩展，随时从全部功能中添加。</div>') +
      '<div><button type="button" class="btn-mini" data-open-modal="catalogModal">添加</button></div>';
    return renderWorkbenchWidgetShell(wid, "已装扩展", '<span class="pill-chip">' + exts.length + ' 个</span>', body, isPinned);
  }

  if (wid === "academic_kit") {
    var body =
      '<div style="font-size:12px;color:var(--exo-ink-secondary)">随包自带学术写作与答辩润色指南，免联网检测常见套话与翻译腔。</div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-open-modal="kitsModal">打开指南</button>' +
        '<button type="button" class="btn-mini" data-take-snapshot="1">创建备份</button>' +
      '</div>';
    return renderWorkbenchWidgetShell(wid, "论文去 AI 味", '<span class="pill-chip ok">离线可用</span>', body, isPinned);
  }

  if (wid.indexOf("ext:") === 0) {
    var extId = wid.slice(4);
    var extObj = (state.extensions || []).find(function (e) { return e && e.id === extId && e.enabled !== false; });
    if (!extObj) return "";
    var extHostKind = extObj.hostKind || (extObj.htmlPath ? "micro_html" : (extObj.mcpApp ? "mcp_app" : "local_web"));
    var widgetBadge = '<span class="pill-chip">扩展</span>';
    var extBody = "";
    if (extHostKind === "micro_html") {
      var microSrc = "/api/exoskeleton/extensions/view?id=" + encodeURIComponent(extObj.id) +
        "&theme=" + encodeURIComponent(state.theme) +
        "&workspaceDir=" + encodeURIComponent(curWs || "") +
        "&slot=side_widget";
      extBody = '<iframe data-exo-ext-frame="1" data-ext-id="' + escapeHtml(extObj.id) + '" data-loaded-src="' + escapeHtml(microSrc) + '" src="' + escapeHtml(microSrc) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" style="width:100%;height:190px;border:none;border-radius:8px;background:var(--exo-bg-canvas)" title="' + escapeHtml(extObj.name || extObj.id) + '"></iframe>';
    } else if (extObj.url) {
      var sideUrl = buildExtensionViewUrl(extObj);
      var isEmbCross = isEmbeddedHost() && (typeof isCrossOriginLoopbackUrl === "function" ? isCrossOriginLoopbackUrl(sideUrl) : true);
      if (isEmbCross) {
        widgetBadge = '<span class="pill-chip amber">需独立窗口</span>';
        extBody =
          '<div style="display:flex;flex-direction:column;gap:7px;padding:6px 2px">' +
            '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">侧栏嵌入模式下无法直接加载跨端口本地页面，可在独立窗口打开此扩展。</div>' +
            '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
              '<button type="button" class="btn-mini primary" data-open-wide-ext="' + escapeHtml(extObj.id) + '">在独立外骨骼窗口打开此扩展</button>' +
            '</div>' +
          '</div>';
      } else {
        var hInfo = getExtensionHealthState(extObj.id);
        if (!hInfo) {
          probeExtensionHealth(extObj.id, { force: false });
          hInfo = getExtensionHealthState(extObj.id);
        }
        if (hInfo && hInfo.status === "offline") {
          var sidePort = extractPortHintFromUrl(hInfo.url || extObj.url);
          widgetBadge = '<span class="pill-chip amber">未连接</span>';
          extBody =
            '<div style="display:flex;flex-direction:column;gap:7px;padding:6px 2px">' +
              '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-primary)">当前未连上本地扩展服务' + (sidePort ? ('（端口 ' + escapeHtml(sidePort) + '）') : '') + '</div>' +
              '<div style="font-size:11.5px;color:var(--exo-ink-secondary);line-height:1.5">请确认对应本地服务已启动后重新检测。</div>' +
              '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
                '<button type="button" class="btn-mini primary" data-probe-ext-health="' + escapeHtml(extObj.id) + '">重新检测</button>' +
                '<button type="button" class="btn-mini" data-open-ext-external="' + escapeHtml(sideUrl) + '">直接打开</button>' +
              '</div>' +
            '</div>';
        } else if (hInfo && hInfo.status === "checking") {
          widgetBadge = '<span class="pill-chip">检测中</span>';
          extBody = '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:10px 2px">正在检测本地扩展服务连通性…</div>';
        } else {
          if (hInfo && hInfo.status === "online") {
            widgetBadge = '<span class="pill-chip ok" style="display:inline-flex;align-items:center;gap:4px"><span class="status-dot" aria-hidden="true"></span><span>已连接</span></span>';
          }
          extBody = '<iframe data-exo-ext-frame="1" data-ext-id="' + escapeHtml(extObj.id) + '" data-loaded-src="' + escapeHtml(sideUrl) + '" src="' + escapeHtml(sideUrl) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-read; clipboard-write" style="width:100%;height:190px;border:none;border-radius:8px;background:var(--exo-bg-canvas)" title="' + escapeHtml(extObj.name || extObj.id) + '"></iframe>';
        }
      }
    } else if (extObj.endpoint) {
      if (!state.extWidgetData[extObj.id]) {
        state.extWidgetData[extObj.id] = { ok: true, text: "正在读取小部件状态…" };
        setTimeout(function () {
          if (typeof refreshExtensionWidgetRpc === "function") refreshExtensionWidgetRpc(extObj);
        }, 0);
      }
      extBody =
        '<div style="font-size:12px;color:var(--exo-ink-secondary);white-space:pre-wrap;line-height:1.5">' +
          escapeHtml((state.extWidgetData[extObj.id] && state.extWidgetData[extObj.id].text) || sanitizePlainCopy(extObj.description || "已挂载本地小部件")) +
        '</div>' +
        '<div style="display:flex;gap:6px;margin-top:6px"><button type="button" class="btn-mini" data-refresh-widget="' + escapeHtml(extObj.id) + '">刷新</button></div>';
    } else {
      extBody = '<div style="font-size:12px">' + escapeHtml(sanitizePlainCopy(extObj.description || "已挂载扩展卡片")) + '</div>';
    }
    return renderWorkbenchWidgetShell(wid, sanitizePlainCopy(extObj.name || extObj.id), widgetBadge, extBody, isPinned);
  }

  return "";
}

/* ===== Extension Health Probing, Stage Meta Key & Open/Render Pipeline ===== */
function ensureExtHealthMap() {
  if (!state.extHealthMap || typeof state.extHealthMap !== "object") state.extHealthMap = {};
  return state.extHealthMap;
}

function getExtensionHealthState(extId) {
  var map = ensureExtHealthMap();
  return map[String(extId || "")] || null;
}

function getStageExtMetaKey(extId, wsDir) {
  var ws = typeof wsDir === "string" ? wsDir : getTargetWorkspaceDir();
  return String(extId || "") + "::" + workspaceKey(ws || "");
}

function extractPortHintFromUrl(rawUrl) {
  var s = String(rawUrl || "").trim();
  if (!s) return "";
  try {
    var u = new URL(s);
    if (u.port) return String(u.port);
    if (u.protocol === "https:") return "443";
    if (u.protocol === "http:") return "80";
  } catch (e) {}
  return "";
}

function probeExtensionHealth(extId, opts) {
  var id = String(extId || "").trim();
  if (!id) return Promise.resolve(null);
  var cfg = opts && typeof opts === "object" ? opts : {};
  var force = cfg.force === true;
  var map = ensureExtHealthMap();
  var prev = map[id] || null;
  if (!force && prev) {
    if (prev.inFlight) return Promise.resolve(prev);
    if (prev.checkedAt && (Date.now() - prev.checkedAt < 4000)) return Promise.resolve(prev);
  }
  var nextRec = Object.assign({}, prev || {}, {
    status: (prev && prev.status && !force) ? prev.status : "checking",
    inFlight: true
  });
  map[id] = nextRec;
  if (!state.extHealthReqSeq || typeof state.extHealthReqSeq !== "object") state.extHealthReqSeq = {};
  var seq = Number(state.extHealthReqSeq[id] || 0) + 1;
  state.extHealthReqSeq[id] = seq;

  return fetchJson("/api/exoskeleton/extensions/health?id=" + encodeURIComponent(id), { timeoutMs: 6000 }).then(function (res) {
    if (Number(state.extHealthReqSeq[id] || 0) !== seq) return map[id] || null;
    if (res && res.status === 404) {
      map[id] = {
        status: "unsupported",
        reachable: null,
        url: "",
        error: "",
        checkedAt: Date.now(),
        inFlight: false
      };
    } else if (res && res.ok && res.data && res.data.reachable === true) {
      map[id] = {
        status: "online",
        reachable: true,
        url: String(res.data.targetUrl || res.data.url || res.data.healthUrl || ""),
        latencyMs: typeof res.data.latencyMs === "number" ? res.data.latencyMs : null,
        httpStatus: typeof res.data.statusCode === "number" ? res.data.statusCode : (typeof res.data.httpStatus === "number" ? res.data.httpStatus : null),
        error: "",
        checkedAt: Date.now(),
        inFlight: false
      };
    } else if (res && res.data && res.data.reachable === false) {
      map[id] = {
        status: "offline",
        reachable: false,
        url: String(res.data.targetUrl || res.data.url || res.data.healthUrl || ""),
        latencyMs: typeof res.data.latencyMs === "number" ? res.data.latencyMs : null,
        httpStatus: typeof res.data.statusCode === "number" ? res.data.statusCode : (typeof res.data.httpStatus === "number" ? res.data.httpStatus : null),
        error: sanitizePlainCopy(String(res.data.error || res.data.reason || "服务暂未响应")),
        checkedAt: Date.now(),
        inFlight: false
      };
    } else {
      map[id] = {
        status: "offline",
        reachable: false,
        url: "",
        error: sanitizePlainCopy(String((res && res.data && res.data.error) || (res && res.error) || "本地扩展服务暂未响应")),
        checkedAt: Date.now(),
        inFlight: false
      };
    }

    if (state.activeView === "ext_stage" && state.activeStageExtensionId === id) {
      renderExtensionStage();
    }
    renderSideWorkbench();
    if (state.activeView === "vault" && typeof renderVaultStage === "function") {
      renderVaultStage();
    }
    return map[id];
  });
}

function openExtensionStage(extId, opts) {
  var id = String(extId || "").trim();
  if (!id) return;
  var cfg = opts && typeof opts === "object" ? opts : {};
  var forceReload = cfg.forceReload === true;
  state.activeStageExtensionId = id;
  var ext = (state.extensions || []).find(function (e) { return e && e.id === id; }) || null;
  var sp = getActiveSpaceObject();
  var ws = (typeof cfg.workspaceDir === "string" && cfg.workspaceDir.trim())
    ? cfg.workspaceDir.trim()
    : ((sp && sp.workspaceDir) || getTargetWorkspaceDir());
  var metaKey = getStageExtMetaKey(id, ws);
  var hostKind = ext
    ? (ext.hostKind || (ext.htmlPath ? "micro_html" : (ext.mcpApp ? "mcp_app" : "local_web")))
    : "local_web";

  if (!state.stageExtViewMeta || typeof state.stageExtViewMeta !== "object") {
    state.stageExtViewMeta = {};
  }
  if (!state.extStageReloadNonce || typeof state.extStageReloadNonce !== "object") {
    state.extStageReloadNonce = {};
  }
  if (forceReload) {
    delete state.stageExtViewMeta[metaKey];
    delete state.stageExtViewMeta[id];
    state.extStageReloadNonce[id] = Number(state.extStageReloadNonce[id] || 0) + 1;
    var curFrame = $("extStageFrame");
    if (curFrame && curFrame.getAttribute("data-ext-id") === id) {
      curFrame.removeAttribute("data-loaded-src");
      curFrame.removeAttribute("data-reload-nonce");
    }
  }

  setActiveView("ext_stage");

  if (hostKind === "local_web") {
    probeExtensionHealth(id, { force: forceReload });
  }

  if (!ext || hostKind !== "micro_html") {
    if (forceReload || !state.stageExtViewMeta[metaKey]) {
      var viewUrl = "/api/exoskeleton/extensions/view?id=" + encodeURIComponent(id) +
        "&theme=" + encodeURIComponent(state.theme) +
        "&workspaceDir=" + encodeURIComponent(ws || "") +
        "&slot=stage_tab";
      fetchJson(viewUrl).then(function (res) {
        if (res.ok && res.data && res.data.ok !== false) {
          state.stageExtViewMeta[metaKey] = res.data;
          if (state.activeView === "ext_stage" && state.activeStageExtensionId === id) {
            renderExtensionStage();
            if (ws && typeof broadcastToExtensionFrames === "function") {
              broadcastToExtensionFrames("exo:workspace.sync", { workspaceDir: ws });
            }
          }
        }
      });
    } else if (ws && typeof broadcastToExtensionFrames === "function") {
      broadcastToExtensionFrames("exo:workspace.sync", { workspaceDir: ws });
    }
  }
}

/* ===== View 8: Open Extension Full-Stage Container ===== */
function renderExtensionStage() {
  var wrap = $("extStageWrap");
  if (!wrap) return;
  var extId = state.activeStageExtensionId || "";
  var ext = (state.extensions || []).find(function (e) { return e && e.id === extId; }) || null;
  if (!ext) {
    wrap.innerHTML =
      '<div style="padding:36px 24px;text-align:center;display:flex;flex-direction:column;align-items:center;gap:10px">' +
        '<div style="font-size:14px;font-weight:600">未找到指定的开放扩展</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">' +
          '<button type="button" class="btn-mini primary" data-jump-view="home">回到全部项目</button>' +
          '<button type="button" class="btn-mini" data-open-vault-ext-builtin="1">管理扩展</button>' +
        '</div>' +
      '</div>';
    return;
  }

  var sp = getActiveSpaceObject();
  var ws = (sp && sp.workspaceDir) || getTargetWorkspaceDir();
  var metaKey = getStageExtMetaKey(ext.id, ws);
  var viewMeta = (state.stageExtViewMeta && (state.stageExtViewMeta[metaKey] || state.stageExtViewMeta[ext.id])) || null;
  var hostKind = ext.hostKind || (ext.htmlPath ? "micro_html" : (ext.mcpApp ? "mcp_app" : "local_web"));
  var hostKindLabel = hostKind === "micro_html" ? "离线扩展" : (hostKind === "mcp_app" ? "原生扩展应用" : "本机网页扩展");
  var reloadNonce = (state.extStageReloadNonce && state.extStageReloadNonce[ext.id]) ? String(state.extStageReloadNonce[ext.id]) : "0";

  var mergedReps = Object.assign(
    {},
    (state.activeViewReplacements && typeof state.activeViewReplacements === "object") ? state.activeViewReplacements : {},
    (sp && sp.recipe && sp.recipe.replacedDefaults && typeof sp.recipe.replacedDefaults === "object") ? sp.recipe.replacedDefaults : {}
  );
  var replaceableList = ["blueprint", "preview", "progress", "vault", "memory"];
  var replacedView = "";
  for (var rv = 0; rv < replaceableList.length; rv += 1) {
    if (mergedReps[replaceableList[rv]] === ext.id) {
      replacedView = replaceableList[rv];
      break;
    }
  }
  var canReplaceView = ext.replacesDefaultView || replacedView || "preview";

  var health = hostKind === "local_web" ? getExtensionHealthState(ext.id) : null;
  if (hostKind === "local_web" && !health) {
    probeExtensionHealth(ext.id, { force: false });
    health = getExtensionHealthState(ext.id);
  }
  var healthPillHtml = "";
  if (hostKind === "local_web" && health) {
    if (health.status === "online") {
      healthPillHtml = '<span class="pill-chip ok" style="display:inline-flex;align-items:center;gap:5px"><span class="status-dot" aria-hidden="true"></span><span>已连接</span></span>';
    } else if (health.status === "offline") {
      healthPillHtml = '<span class="pill-chip amber" style="display:inline-flex;align-items:center;gap:5px"><span class="status-dot amber" aria-hidden="true"></span><span>未连接</span></span>';
    } else if (health.status === "checking") {
      healthPillHtml = '<span class="pill-chip">检测连接中…</span>';
    }
  }

  var desiredFrameSrc = "";
  if (hostKind === "micro_html") {
    desiredFrameSrc = "/api/exoskeleton/extensions/view?id=" + encodeURIComponent(ext.id) +
      "&theme=" + encodeURIComponent(state.theme) +
      "&workspaceDir=" + encodeURIComponent(ws || "") +
      "&slot=stage_tab";
  } else if (hostKind === "local_web") {
    desiredFrameSrc = (viewMeta && viewMeta.embedUrl) ? viewMeta.embedUrl : buildExtensionViewUrl(ext);
  } else {
    desiredFrameSrc = (viewMeta && viewMeta.mcpApp && viewMeta.mcpApp.entryUrl) || (ext.mcpApp && ext.mcpApp.entryUrl) || ext.url || "";
  }

  var builtinBackView = replacedView || (ext.replacesDefaultView || "");
  var ctxRightBtns = [];
  if (replacedView) {
    ctxRightBtns.push(
      '<button type="button" class="btn-mini" data-temp-builtin-view="' + escapeHtml(replacedView) + '" title="临时查看内置页面，保留扩展替换配置">查看内置' + escapeHtml(getFriendlyReplaceableViewLabel(replacedView)) + '</button>'
    );
    ctxRightBtns.push(
      '<button type="button" class="btn-mini" data-replace-default-view="' + escapeHtml(replacedView) + '" data-restore-builtin="1">恢复内置' + escapeHtml(getFriendlyReplaceableViewLabel(replacedView)) + '</button>'
    );
  } else {
    ctxRightBtns.push(
      '<button type="button" class="btn-mini" data-replace-default-view="' + escapeHtml(canReplaceView) + '" data-ext-id="' + escapeHtml(ext.id) + '">设为默认' + escapeHtml(getFriendlyReplaceableViewLabel(canReplaceView)) + '</button>'
    );
  }
  ctxRightBtns.push('<button type="button" class="btn-mini" data-open-vault-ext-builtin="1" title="打开扩展管理与配置">管理扩展</button>');
  ctxRightBtns.push('<button type="button" class="btn-mini" data-reload-ext-stage="' + escapeHtml(ext.id) + '">刷新扩展</button>');
  if (hostKind === "local_web" && desiredFrameSrc) {
    ctxRightBtns.push('<button type="button" class="btn-mini" data-open-ext-external="' + escapeHtml(desiredFrameSrc) + '" title="在独立浏览器标签页打开">新窗打开</button>');
  }

  var ctxBar =
    '<div class="ext-stage-ctx-bar">' +
      '<div class="ext-stage-ctx-left">' +
        '<button type="button" class="btn-mini" data-jump-view="rooms">&#8592; 回到群聊</button>' +
        '<strong style="font-size:13px">' + escapeHtml(ext.name || ext.id) + '</strong>' +
        '<span class="pill-chip">' + escapeHtml(hostKindLabel) + '</span>' +
        healthPillHtml +
      '</div>' +
      '<div class="ext-stage-ctx-right">' + ctxRightBtns.join("") + '</div>' +
    '</div>';

  var stageBody = "";
  var willRenderFrame = false;

  if (hostKind === "micro_html") {
    willRenderFrame = true;
    stageBody = '<iframe id="extStageFrame" class="ext-stage-frame" data-exo-ext-frame="1" data-ext-id="' + escapeHtml(ext.id) + '" data-loaded-src="' + escapeHtml(desiredFrameSrc) + '" data-reload-nonce="' + escapeHtml(reloadNonce) + '" src="' + escapeHtml(desiredFrameSrc) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads" title="' + escapeHtml(ext.name || ext.id) + '"></iframe>';
  } else if (hostKind === "local_web") {
    var embeddedCrossOrigin = isEmbeddedHost() && desiredFrameSrc && (typeof isCrossOriginLoopbackUrl === "function" ? isCrossOriginLoopbackUrl(desiredFrameSrc) : true);
    if (!desiredFrameSrc) {
      stageBody = '<div style="flex:1;overflow:auto;padding:16px"><div class="mcp-native-host-card"><div style="font-size:14px;font-weight:600">该扩展缺少可打开的本机页面地址</div><div style="font-size:12.5px;color:var(--exo-ink-secondary)">请前往扩展管理补充有效的本机回环地址。</div><div><button type="button" class="btn-mini" data-open-vault-ext-builtin="1">管理扩展</button></div></div></div>';
    } else if (embeddedCrossOrigin) {
      var embPort = extractPortHintFromUrl(desiredFrameSrc);
      stageBody =
        '<div style="flex:1;overflow:auto;padding:16px">' +
          '<div class="mcp-native-host-card" id="extEmbeddedFallbackCard">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
              '<div style="font-size:15px;font-weight:620;color:var(--exo-ink-primary)">当前侧栏嵌入模式暂不支持直接加载跨端口页面</div>' +
              '<span class="pill-chip amber">跨端口本机扩展' + (embPort ? (' · 端口 ' + escapeHtml(embPort)) : '') + '</span>' +
            '</div>' +
            '<div style="font-size:13px;color:var(--exo-ink-secondary);line-height:1.6">宿主侧栏沙箱限制加载独立端口的本地网页扩展。请点击下方按钮在独立外骨骼窗口打开此扩展，即可正常使用并保持双向主题与项目同步。</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--exo-border-hairline)">' +
              '<button type="button" class="btn-mini primary" data-open-wide-ext="' + escapeHtml(ext.id) + '">在独立外骨骼窗口打开此扩展</button>' +
              '<button type="button" class="btn-mini" data-open-ext-external="' + escapeHtml(desiredFrameSrc) + '">在浏览器直接打开</button>' +
              (builtinBackView
                ? '<button type="button" class="btn-mini" data-temp-builtin-view="' + escapeHtml(builtinBackView) + '">切回内置视图</button>'
                : '<button type="button" class="btn-mini" data-jump-view="home">切回内置视图</button>') +
            '</div>' +
          '</div>' +
        '</div>';
    } else if (health && health.status === "offline") {
      var offPort = extractPortHintFromUrl(health.url || desiredFrameSrc);
      stageBody =
        '<div style="flex:1;overflow:auto;padding:16px">' +
          '<div class="mcp-native-host-card" id="extOfflineFallbackCard">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
              '<div style="font-size:15px;font-weight:620;color:var(--exo-ink-primary)">当前未连上本地扩展服务' + (offPort ? ('（端口 ' + escapeHtml(offPort) + '）') : '') + '</div>' +
              '<span class="pill-chip amber">服务未响应</span>' +
            '</div>' +
            '<div style="font-size:13px;color:var(--exo-ink-secondary);line-height:1.6">' +
              '扩展「' + escapeHtml(ext.name || ext.id) + '」对应的本机网页服务目前未能连通，请确认该软件或本机服务已启动后再重新检测。' +
              (health.error ? ('<div style="margin-top:4px;font-size:12px;color:var(--exo-ink-tertiary)">检测反馈：' + escapeHtml(health.error) + '</div>') : '') +
            '</div>' +
            '<div class="exo-mono" style="font-size:12px;color:var(--exo-ink-tertiary);word-break:break-all">目标地址：' + escapeHtml(ext.url || desiredFrameSrc) + '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--exo-border-hairline)">' +
              '<button type="button" class="btn-mini primary" data-probe-ext-health="' + escapeHtml(ext.id) + '">重新检测</button>' +
              '<button type="button" class="btn-mini" data-open-ext-external="' + escapeHtml(desiredFrameSrc) + '">在浏览器直接打开</button>' +
              (builtinBackView
                ? '<button type="button" class="btn-mini" data-temp-builtin-view="' + escapeHtml(builtinBackView) + '">切回内置视图</button>'
                : '<button type="button" class="btn-mini" data-jump-view="home">切回内置视图</button>') +
            '</div>' +
          '</div>' +
        '</div>';
    } else if (health && health.status === "checking") {
      stageBody =
        '<div style="flex:1;display:flex;align-items:center;justify-content:center;padding:24px">' +
          '<div style="text-align:center;display:flex;flex-direction:column;gap:8px;align-items:center">' +
            '<div style="font-size:14px;font-weight:560;color:var(--exo-ink-primary)">正在检测本地扩展服务连接…</div>' +
            '<div style="font-size:12px;color:var(--exo-ink-tertiary)">确认连通后将自动加载「' + escapeHtml(ext.name || ext.id) + '」</div>' +
          '</div>' +
        '</div>';
    } else {
      willRenderFrame = true;
      stageBody = '<iframe id="extStageFrame" class="ext-stage-frame" data-exo-ext-frame="1" data-ext-id="' + escapeHtml(ext.id) + '" data-loaded-src="' + escapeHtml(desiredFrameSrc) + '" data-reload-nonce="' + escapeHtml(reloadNonce) + '" src="' + escapeHtml(desiredFrameSrc) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-read; clipboard-write" title="' + escapeHtml(ext.name || ext.id) + '"></iframe>';
    }
  } else {
    if (desiredFrameSrc) {
      willRenderFrame = true;
      stageBody = '<iframe id="extStageFrame" class="ext-stage-frame" data-exo-ext-frame="1" data-ext-id="' + escapeHtml(ext.id) + '" data-loaded-src="' + escapeHtml(desiredFrameSrc) + '" data-reload-nonce="' + escapeHtml(reloadNonce) + '" src="' + escapeHtml(desiredFrameSrc) + '" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-read; clipboard-write" title="' + escapeHtml(ext.name || ext.id) + '"></iframe>';
    } else {
      var mcp = (viewMeta && viewMeta.mcpApp) || ext.mcpApp || {};
      stageBody =
        '<div style="flex:1;overflow:auto;padding:16px">' +
          '<div class="mcp-native-host-card">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
              '<div style="font-size:16px;font-weight:640;color:var(--exo-ink-primary)">' + escapeHtml(ext.name || ext.id) + ' · 已接入原生功能</div>' +
              '<span class="pill-chip ok">已接入原生功能</span>' +
            '</div>' +
            '<div style="font-size:13px;color:var(--exo-ink-secondary);line-height:1.6">' + escapeHtml(sanitizePlainCopy(ext.description || "已接入该原生扩展页面，可配合群聊、历史版本备份与手机推送一起使用。")) + '</div>' +
            '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px">' +
              '<div class="pair-block" style="padding:10px"><div style="font-size:11px;color:var(--exo-ink-tertiary)">扩展服务名</div><div class="exo-mono" style="font-size:12.5px">' + escapeHtml(mcp.serverName || mcp.pluginId || ext.id) + '</div></div>' +
              '<div class="pair-block" style="padding:10px"><div style="font-size:11px;color:var(--exo-ink-tertiary)">画板资源标识</div><div class="exo-mono" style="font-size:12.5px">' + escapeHtml(mcp.resourceUri || "ui://" + ext.id) + '</div></div>' +
              '<div class="pair-block" style="padding:10px"><div style="font-size:11px;color:var(--exo-ink-tertiary)">已挂载位置</div><div style="font-size:12.5px">主区工作标签</div></div>' +
            '</div>' +
            '<div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;border-top:1px solid var(--exo-border-hairline)">' +
              '<button type="button" class="btn-mini primary" data-open-rooms="' + escapeHtml(ws || "@all") + '">在群聊中调用</button>' +
              '<button type="button" class="btn-mini" data-take-snapshot="1">创建备份</button>' +
              '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机推送</button>' +
            '</div>' +
          '</div>' +
        '</div>';
    }
  }

  var existingFrame = wrap.querySelector("#extStageFrame");
  if (
    willRenderFrame &&
    desiredFrameSrc &&
    existingFrame &&
    existingFrame.getAttribute("data-ext-id") === ext.id &&
    existingFrame.getAttribute("data-loaded-src") === desiredFrameSrc &&
    existingFrame.getAttribute("data-reload-nonce") === reloadNonce
  ) {
    var existingBar = wrap.querySelector(".ext-stage-ctx-bar");
    if (existingBar) existingBar.outerHTML = ctxBar;
    return;
  }

  wrap.innerHTML = ctxBar + stageBody;
}

/* ===== View 9: Full-Evidence Dual-Model Conflict Decision Arena + Live Sandbox Compare ===== */
function formatDiffPreviewHtml(rawDiff) {
  var txt = String(rawDiff || "").trim();
  if (!txt) return "";
  return '<div class="compare-diff-box">' + txt.replace(/\r\n/g, "\n").split("\n").slice(0, 80).map(function (line) {
    if (line.indexOf("@@") === 0) return '<span class="diff-line-hunk">' + escapeHtml(line) + '</span>';
    if (line.indexOf("+") === 0 && line.indexOf("+++") !== 0) return '<span class="diff-line-add">' + escapeHtml(line) + '</span>';
    if (line.indexOf("-") === 0 && line.indexOf("---") !== 0) return '<span class="diff-line-del">' + escapeHtml(line) + '</span>';
    return '<span>' + escapeHtml(line) + '\n</span>';
  }).join("") + '</div>';
}

function normalizeCompareMetrics(raw) {
  var out = [];
  if (!raw) return out;
  if (Array.isArray(raw)) {
    for (var i = 0; i < raw.length; i += 1) {
      var it = raw[i];
      if (!it) continue;
      if (typeof it === "string") {
        out.push({ label: "指标", value: it });
      } else if (typeof it === "object") {
        var lbl = String(it.label || it.name || it.key || "").trim();
        var val = it.value != null ? String(it.value).trim() : "";
        if (lbl || val) out.push({ label: lbl || "实测", value: val });
      }
    }
    return out;
  }
  if (typeof raw === "object") {
    var keys = Object.keys(raw);
    for (var k = 0; k < keys.length; k += 1) {
      var key = keys[k];
      var v = raw[key];
      if (v === null || v === undefined || v === "") continue;
      if (typeof v === "object") continue;
      out.push({ label: String(key), value: String(v) });
    }
  }
  return out;
}

function resolveCompareOptionPreviewUrl(opt, wsDir) {
  if (!opt || typeof opt !== "object") return "";
  var rawUrl = (opt.previewUrl && typeof opt.previewUrl === "string") ? opt.previewUrl.trim() : "";
  var verId = (opt.previewVersionId && typeof opt.previewVersionId === "string") ? opt.previewVersionId.trim() : "";
  if (verId && (!rawUrl || rawUrl.indexOf("/preview/content") >= 0)) {
    var base = state.daemonOrigin ? (state.daemonOrigin + API + "/preview") : (API + "/preview");
    return wsDir
      ? (base + "?workspaceDir=" + encodeURIComponent(wsDir) + "&versionId=" + encodeURIComponent(verId))
      : (base + "?versionId=" + encodeURIComponent(verId));
  }
  if (rawUrl) {
    if (rawUrl.indexOf("/") === 0 || /^data:image\/(?:png|jpeg|webp|gif|svg\+xml);base64,/i.test(rawUrl) || /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?\//i.test(rawUrl)) {
      return rawUrl;
    }
    return "";
  }
  return "";
}

function buildCompareOptionsList(cmp) {
  var opinions = Array.isArray(cmp && cmp.opinions) && cmp.opinions.length > 0
    ? cmp.opinions
    : (Array.isArray(cmp && cmp.reviews) ? cmp.reviews : []);
  var conflicts = Array.isArray(cmp && cmp.conflicts) ? cmp.conflicts : [];
  var firstPositions = (conflicts[0] && Array.isArray(conflicts[0].positions)) ? conflicts[0].positions : [];

  var out = [];
  for (var i = 0; i < 2; i += 1) {
    var op = opinions[i] || null;
    var pos = firstPositions[i] || null;
    if (!op && !pos) continue;
    out.push({
      label: i === 0 ? "方案 A" : "方案 B",
      isB: i === 1,
      model: String((op && op.model) || (pos && pos.model) || (op && op.reviewerId) || ("模型 " + (i === 0 ? "A" : "B"))),
      verdict: String((op && op.verdict) || ""),
      summary: String((op && op.summary) || (pos && (pos.value || pos.stance)) || ""),
      citation: String((pos && (pos.citation || pos.evidence)) || ""),
      claims: Array.isArray(op && op.claims) ? op.claims : (pos ? [{ field: (conflicts[0] && conflicts[0].field) || "结论", value: pos.value || "", citation: pos.citation || "" }] : []),
      sourceHostId: String((op && (op.sourceHostId || op.hostId)) || (pos && (pos.sourceHostId || pos.hostId)) || ""),
      sourceSessionId: String((op && (op.sourceSessionId || op.sessionId)) || (pos && pos.sourceSessionId) || ""),
      previewUrl: String((op && op.previewUrl) || (pos && pos.previewUrl) || ""),
      previewVersionId: String((op && op.previewVersionId) || (pos && pos.previewVersionId) || ""),
      diffPreview: String((op && op.diffPreview) || ""),
      affectedFiles: Array.isArray(op && op.affectedFiles) ? op.affectedFiles : [],
      metrics: normalizeCompareMetrics(op && op.metrics),
      durationMs: op && typeof op.durationMs === "number" ? op.durationMs : null
    });
  }
  return out;
}

function renderCompareStage() {
  var wrap = $("compareStageWrap");
  if (!wrap) return;
  var cmpId = state.activeCompareId || "";
  var cmp = (state.reviewCompares || []).find(function (c) { return c && c.compareId === cmpId; }) || null;
  if (!cmp) {
    wrap.innerHTML =
      '<div class="panel-card" style="text-align:center;align-items:center;padding:32px">' +
        '<div style="font-size:14px;font-weight:600">该分歧记录已定案或不存在</div>' +
        '<button type="button" class="btn-mini primary" data-close-compare="1">&#8592; 返回上一视图</button>' +
      '</div>';
    return;
  }

  var clsInfo = classifyReviewCompareCard(cmp);
  var kind = clsInfo.kind;
  var mode = state.compareStageMode === "sandbox" ? "sandbox" : "evidence";
  var wsDir = cmp.workspaceDir || getTargetWorkspaceDir();
  var busy = Boolean(state.resolvingCompareIds && state.resolvingCompareIds[cmpId]);
  var busyAttr = busy ? " disabled" : "";
  var opts = buildCompareOptionsList(cmp);

  // Merge affectedFiles across record and opinions
  var fileSet = {};
  var allFiles = [];
  var pushFile = function (f) {
    var s = String(f || "").trim();
    if (s && !fileSet[s]) { fileSet[s] = true; allFiles.push(s); }
  };
  if (Array.isArray(cmp.affectedFiles)) cmp.affectedFiles.forEach(pushFile);
  opts.forEach(function (o) { o.affectedFiles.forEach(pushFile); });

  var anyPreview = opts.some(function (o) { return Boolean(resolveCompareOptionPreviewUrl(o, wsDir)); });
  var topMetrics = normalizeCompareMetrics(cmp.metrics);
  var topMetricsHtml = topMetrics.length > 0
    ? '<div class="compare-metrics-row">' + topMetrics.map(function (m) {
        return '<span class="compare-metric-chip"><span style="color:var(--exo-ink-tertiary)">' + escapeHtml(m.label || "") + '</span><strong>' + escapeHtml(String(m.value || "")) + '</strong></span>';
      }).join("") + '</div>'
    : '';
  var badgeLabel = kind === "conflict" ? "双模型真分歧" : (kind === "same_model" ? "同模型复查" : "复核未完成");
  var badgeCls = kind === "conflict" ? "critic" : "amber";

  var headerHtml =
    '<div class="compare-header-card">' +
      '<div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0">' +
        '<button type="button" class="btn-mini" data-close-compare="1">&#8592; 返回</button>' +
        '<span class="pill-chip ' + badgeCls + '">' + escapeHtml(badgeLabel) + '</span>' +
        '<div style="font-size:15px;font-weight:640;color:var(--exo-ink-primary)">' + escapeHtml(cmp.topic || "方案对比") + '</div>' +
      '</div>' +
      '<div class="compare-mode-tabs" role="tablist" aria-label="对比模式切换">' +
        '<button type="button" class="compare-mode-tab' + (mode === "evidence" ? ' is-active' : '') + '" data-compare-mode="evidence">说明与代码</button>' +
        '<button type="button" class="compare-mode-tab' + (mode === "sandbox" ? ' is-active' : '') + '" data-compare-mode="sandbox">效果预览' + (anyPreview ? ' · 就绪' : '') + '</button>' +
      '</div>' +
    '</div>';

  var filesHtml = allFiles.length > 0
    ? '<div class="compare-files-bar"><span style="font-size:12px;color:var(--exo-ink-tertiary);font-weight:560">涉及文件：</span>' +
        allFiles.slice(0, 16).map(function (f) { return '<span class="compare-file-chip">' + escapeHtml(f) + '</span>'; }).join("") +
      '</div>'
    : '';

  var bodyHtml = "";
  if (mode === "evidence") {
    var diffHtml = cmp.diffPreview ? formatDiffPreviewHtml(cmp.diffPreview) : "";
    var colsHtml = opts.length > 0
      ? '<div class="compare-two-col">' + opts.map(function (op) {
          var canDrill = Boolean(op.sourceHostId && op.sourceHostId !== "unknown");
          var drillBtn = canDrill
            ? '<button type="button" class="btn-mini" data-drill-compare-session="' + escapeHtml(op.sourceHostId) + '" data-session-id="' + escapeHtml(op.sourceSessionId || "__new__") + '" data-compare-id="' + escapeHtml(cmpId) + '">进原会话追问 &#8599;</button>'
            : '';
          var claimsHtml = op.claims.length > 0
            ? '<div style="display:flex;flex-direction:column;gap:6px">' + op.claims.map(function (cl) {
                return '<div style="padding:8px 10px;border-radius:8px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:12.5px">' +
                  '<div style="font-weight:600;color:var(--exo-ink-primary)">' + escapeHtml(cl.field || "关键论点") + '：' + escapeHtml(cl.value || "") + '</div>' +
                  (cl.citation ? '<div style="font-size:11.5px;color:var(--exo-ink-tertiary);margin-top:3px">引用依据：' + escapeHtml(cl.citation) + '</div>' : '') +
                '</div>';
              }).join("") + '</div>'
            : '';
          var metricsHtml = op.metrics.length > 0
            ? '<div class="compare-metrics-row">' + op.metrics.map(function (m) {
                return '<span class="compare-metric-chip"><span>' + escapeHtml(m.label || m.name || "") + '</span><strong>' + escapeHtml(String(m.value || "")) + '</strong></span>';
              }).join("") + '</div>'
            : '';
          var verdictMap = { pass: "通过", passed: "通过", ok: "通过", fail: "未通过", failed: "未通过", warn: "需关注", warning: "需关注", pending: "待复核", blocked: "已阻塞" };
          var verdictText = op.verdict ? (verdictMap[String(op.verdict).toLowerCase()] || sanitizePlainCopy(String(op.verdict))) : "";
          return '<article class="compare-option-card' + (op.isB ? ' opt-b' : '') + '">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
              '<div style="display:inline-flex;align-items:center;gap:6px">' +
                '<span class="pill-chip ' + (op.isB ? 'critic' : 'teal') + '">' + escapeHtml(op.label) + '</span>' +
                '<strong style="font-size:13.5px">' + escapeHtml(op.model) + '</strong>' +
                (verdictText ? '<span class="pill-chip">' + escapeHtml(verdictText) + '</span>' : '') +
              '</div>' +
              drillBtn +
            '</div>' +
            (op.summary ? '<div style="font-size:13px;color:var(--exo-ink-secondary);line-height:1.6;white-space:pre-wrap">' + escapeHtml(op.summary) + '</div>' : '') +
            claimsHtml +
            (op.diffPreview && op.diffPreview !== cmp.diffPreview ? formatDiffPreviewHtml(op.diffPreview) : '') +
            metricsHtml +
          '</article>';
        }).join("") + '</div>'
      : '<div class="panel-card" style="font-size:13px;color:var(--exo-ink-secondary)">' + escapeHtml(cmp.honestyNotice || "暂无完整双方方案文本。") + '</div>';

    bodyHtml = filesHtml + topMetricsHtml + diffHtml + colsHtml;
  } else {
    // Live Side-by-Side Sandbox Mode
    var sandboxCols = opts.map(function (op) {
      var previewUrl = resolveCompareOptionPreviewUrl(op, wsDir);
      var canDrill = Boolean(op.sourceHostId && op.sourceHostId !== "unknown");
      var drillBtn = canDrill
        ? '<button type="button" class="btn-mini" data-drill-compare-session="' + escapeHtml(op.sourceHostId) + '" data-session-id="' + escapeHtml(op.sourceSessionId || "__new__") + '" data-compare-id="' + escapeHtml(cmpId) + '">进原会话追问 &#8599;</button>'
        : '';
      var isImage = previewUrl && /\.(?:png|jpe?g|webp|gif|svg)(?:\?|$)/i.test(previewUrl);
      var frameContent = previewUrl
        ? (isImage
            ? '<img src="' + escapeHtml(previewUrl) + '" alt="' + escapeHtml(op.label) + '" style="max-width:100%;max-height:100%;object-fit:contain" />'
            : '<iframe class="compare-sandbox-iframe" src="' + escapeHtml(previewUrl) + '" title="' + escapeHtml(op.label + " · " + op.model) + '"></iframe>')
        : '<div style="padding:24px;text-align:center;color:var(--exo-ink-tertiary);font-size:12.5px;line-height:1.6">' +
            '<div style="font-weight:600;color:var(--exo-ink-secondary);margin-bottom:4px">' + escapeHtml(op.label) + ' 暂无关联预览版本</div>' +
            '<div>点右上角「进原会话追问」，让它生成一份预览页面后再对比。</div>' +
          '</div>';
      var metricsList = op.metrics.slice();
      if (op.durationMs !== null) metricsList.push({ label: "耗时", value: op.durationMs + " ms" });
      if (op.affectedFiles.length > 0) metricsList.push({ label: "改动文件", value: op.affectedFiles.length + " 个" });
      var metricsHtml = metricsList.length > 0
        ? '<div class="compare-metrics-row">' + metricsList.map(function (m) {
            return '<span class="compare-metric-chip"><span style="color:var(--exo-ink-tertiary)">' + escapeHtml(m.label || m.name || "") + '</span><strong>' + escapeHtml(String(m.value || "")) + '</strong></span>';
          }).join("") + '</div>'
        : '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">暂无附加实测指标卡</div>';

      return '<article class="compare-option-card' + (op.isB ? ' opt-b' : '') + '">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<div style="display:inline-flex;align-items:center;gap:6px">' +
            '<span class="pill-chip ' + (op.isB ? 'critic' : 'teal') + '">' + escapeHtml(op.label) + '</span>' +
            '<strong>' + escapeHtml(op.model) + '</strong>' +
          '</div>' +
          '<div style="display:inline-flex;gap:5px">' +
            (previewUrl ? '<a class="btn-mini" href="' + escapeHtml(previewUrl) + '" target="_blank" rel="noopener noreferrer">新窗放大 &#8599;</a>' : '') +
            drillBtn +
          '</div>' +
        '</div>' +
        '<div class="compare-sandbox-frame-wrap">' + frameContent + '</div>' +
        metricsHtml +
      '</article>';
    }).join("");

    bodyHtml = filesHtml + topMetricsHtml + '<div class="compare-two-col">' + sandboxCols + '</div>';
  }

  var resolveBtns = kind === "conflict"
    ? '<button type="button" class="btn-primary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="adopt_a"' + busyAttr + '>' + (busy ? '保存中…' : '采用方案 A') + '</button>' +
      '<button type="button" class="btn-secondary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="adopt_b"' + busyAttr + '>采用方案 B</button>' +
      '<button type="button" class="btn-secondary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="merge_compromise"' + busyAttr + '>合并两版</button>' +
      '<button type="button" class="btn-secondary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="request_more_evidence"' + busyAttr + '>打回修改</button>'
    : '<button type="button" class="btn-primary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="accept_partial"' + busyAttr + '>' + (busy ? '保存中…' : '直接结束') + '</button>' +
      '<button type="button" class="btn-secondary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="retry"' + busyAttr + '>重新复核</button>' +
      '<button type="button" class="btn-secondary" data-decide-conflict="' + escapeHtml(cmpId) + '" data-choice="dismiss"' + busyAttr + '>归档移除</button>';

  var curNoteInput = $("compareResolveNoteInput");
  if (curNoteInput && document.activeElement === curNoteInput) {
    state.compareResolveNoteById[cmpId] = curNoteInput.value;
    return;
  }
  if (curNoteInput && curNoteInput.value) {
    state.compareResolveNoteById[cmpId] = curNoteInput.value;
  }
  var savedResolveNote = (state.compareResolveNoteById && state.compareResolveNoteById[cmpId]) || "";

  var resolveBarHtml =
    '<div class="compare-resolve-bar">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<span style="font-size:13px;font-weight:600;color:var(--exo-ink-primary)">确认方案（结果将同步到所有参与的 AI）</span>' +
        '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">由你最终确认</span>' +
      '</div>' +
      '<input type="text" class="exo-input" id="compareResolveNoteInput" value="' + escapeHtml(savedResolveNote) + '" placeholder="可选：补充确认理由、合并要求或修改意见…" autocomplete="off" />' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">' + resolveBtns + '</div>' +
    '</div>';

  wrap.innerHTML = headerHtml + bodyHtml + resolveBarHtml;
}

/* ===== Sidebar Collapsible 2-Level Tree Interaction Bindings ===== */
function bindSidebarSpacesTreeEvents() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (typeof window !== "undefined" && window.__exoSidebarSpacesTreeBound) return;
  if (typeof window !== "undefined") window.__exoSidebarSpacesTreeBound = true;

  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    var treeBtn = t.closest("[data-toggle-sidebar-tree]");
    if (treeBtn) {
      var gid = String(treeBtn.getAttribute("data-toggle-sidebar-tree") || "").trim();
      if (!gid) return;
      var curMap = readSidebarTreeCollapsedMap();
      var nextMap = Object.assign({}, curMap);
      nextMap[gid] = !Boolean(curMap[gid]);
      writeSidebarTreeCollapsedMap(nextMap);
      renderSidebarSpaces();
      return;
    }
    var inlineAct = t.closest(".space-inline-act-btn[data-space-id]");
    if (inlineAct) {
      var sid = String(inlineAct.getAttribute("data-space-id") || "").trim();
      var wDir = String(inlineAct.getAttribute("data-workspace-dir") || "").trim();
      if (sid && !wDir && state) {
        state.activeSpaceId = sid;
        if (typeof applySpaceLayoutForKey === "function") applySpaceLayoutForKey(sid);
        renderSidebarSpaces();
      }
    }
  });
}

bindSidebarSpacesTreeEvents();
