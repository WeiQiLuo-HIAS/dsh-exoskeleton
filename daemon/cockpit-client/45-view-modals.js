/* Exoskeleton Cockpit Client Views: Create Space, All Features Catalog & Browser Web-AI Modals */
/* ===== Modal 5: Create New Space Modal Renderer ===== */
function renderCreateSpaceModal() {
  var box = $("createSpaceTemplates");
  if (!box) return;
  var templates = Array.isArray(state.spaceTemplates) && state.spaceTemplates.length > 0
    ? state.spaceTemplates
    : [
        { id: "research_dev", name: "研发协作", summary: "方案、预览、历史版本与多 AI 群聊协同。" },
        { id: "cyber_pet", name: "趣味陪伴", summary: "安静群聊配自动巡航、风格笔记与预算提醒。" },
        { id: "geek_maker", name: "硬件与扩展", summary: "主区扩展画板、实时状态与循环微调。" },
        { id: "academic_write", name: "论文科研写作", summary: "文稿预览、结构方案配离线去 AI 味教具与历史版本。" },
        { id: "blank", name: "空白项目", summary: "极简起步，随时在全部功能中按需开启所需模块。" }
      ];
  var chosen = state.createSpaceTemplateId || "research_dev";
  box.innerHTML = templates.map(function (tpl) {
    var isSel = tpl.id === chosen;
    var title = sanitizePlainCopy(tpl.name || tpl.id);
    return '<button type="button" class="template-pick-card' + (isSel ? ' is-selected' : '') + '" data-pick-space-tpl="' + escapeHtml(tpl.id) + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(title) + '</strong>' +
        (isSel ? '<span class="pill-chip ok">已选</span>' : '') +
      '</div>' +
      '<div style="font-size:11.5px;color:var(--exo-ink-secondary);line-height:1.45">' + escapeHtml(sanitizePlainCopy(tpl.summary || "")) + '</div>' +
    '</button>';
  }).join("");
}

/* ===== Modal 6: All Features Drawer (Deduplicated, Zero Watchdog, Restrained Accent) ===== */
var CATALOG_CATEGORY_CANON = {
  collab_decision: { id: "collab", label: "多 AI 协作与确认" },
  collab: { id: "collab", label: "多 AI 协作与确认" },
  files_preview: { id: "files", label: "文件安全与预览" },
  files: { id: "files", label: "文件安全与预览" },
  mobile_remote: { id: "mobile", label: "手机与远程连接" },
  mobile: { id: "mobile", label: "手机与远程连接" },
  memory_workflow: { id: "memory", label: "记忆、偏好与循环流程" },
  memory: { id: "memory", label: "记忆、偏好与循环流程" },
  extensions_eco: { id: "ext", label: "扩展功能与本机软件" },
  ext: { id: "ext", label: "扩展功能与本机软件" }
};

var BUILTIN_ALL_FEATURES = [
  { id: "feat-rooms", category: "collab", categoryLabel: "多 AI 协作与确认", title: "多 AI 群聊", summary: "在统一群聊中与本机多个 AI 软件共同推进项目。", actionHint: { kind: "open_view", target: "chat", label: "打开" } },
  { id: "feat-compare", category: "collab", categoryLabel: "多 AI 协作与确认", title: "方案对比与确认", summary: "并排对比多个 AI 的不同方案与效果预览，由你最终确认。", actionHint: { kind: "assemble_widget", target: "decisions", label: "添加到右侧" } },
  { id: "feat-collab", category: "collab", categoryLabel: "多 AI 协作与确认", title: "任务进度", summary: "查看各 AI 实时工作状态与交接记录。", actionHint: { kind: "assemble_widget", target: "progress", label: "添加到右侧" } },
  { id: "feat-new-space", category: "collab", categoryLabel: "多 AI 协作与确认", title: "新建项目空间", summary: "为不同任务建立独立项目或话题空间，布局互不干扰。", actionHint: { kind: "open_panel", target: "create_space", label: "新建" } },
  { id: "feat-web-ai", category: "collab", categoryLabel: "多 AI 协作与确认", title: "连接网页版 AI", summary: "复用本机浏览器已登录的 ChatGPT / Claude / Gemini / DeepSeek / Kimi / 豆包 / 通义千问。", actionHint: { kind: "open_panel", target: "web_ai_bridge", label: "打开" } },
  { id: "feat-handoff-pack", category: "collab", categoryLabel: "多 AI 协作与确认", title: "复制项目摘要", summary: "一键生成当前项目的清晰进展摘要，方便粘贴给任意外部 AI。", actionHint: { kind: "trigger_action", target: "handoff_pack", label: "复制摘要" } },
  { id: "feat-plan", category: "files", categoryLabel: "文件安全与预览", title: "项目方案与待定草稿", summary: "结构化查看项目章节、添加批注，并独立管理待定草稿。", actionHint: { kind: "open_view", target: "blueprint", label: "打开" } },
  { id: "feat-preview", category: "files", categoryLabel: "文件安全与预览", title: "效果预览画板", summary: "查看网页原型、图表与文档效果，支持多版本切换与全屏放大。", actionHint: { kind: "open_view", target: "preview", label: "打开" } },
  { id: "feat-history", category: "files", categoryLabel: "文件安全与预览", title: "历史版本与一键恢复", summary: "普通文件夹也能随时创建备份与恢复上一步，不怕改乱原件。", actionHint: { kind: "open_view", target: "snapshots", label: "打开" } },
  { id: "feat-snapshot-widget", category: "files", categoryLabel: "文件安全与预览", title: "右侧备份卡片", summary: "在右侧面板随时一键创建备份与恢复上一步。", actionHint: { kind: "assemble_widget", target: "snapshots", label: "添加到右侧" } },
  { id: "feat-preview-widget", category: "files", categoryLabel: "文件安全与预览", title: "右侧预览卡片", summary: "在右侧面板快速直达最新预览版本。", actionHint: { kind: "assemble_widget", target: "preview_card", label: "添加到右侧" } },
  { id: "feat-mobile-pair", category: "mobile", categoryLabel: "手机与远程连接", title: "手机互联（ShellMind）", summary: "局域网、热点、数据线或远程加密中转连接手机，随时查看与确认。", actionHint: { kind: "open_panel", target: "mobile_pair", label: "打开" } },
  { id: "feat-remote-relay", category: "mobile", categoryLabel: "手机与远程连接", title: "远程中转与连接检测", summary: "按需配置自定义远程中转或临时免费通道，出门也能连回家里电脑。", actionHint: { kind: "open_panel", target: "remote_relay", label: "打开" } },
  { id: "feat-telemetry", category: "mobile", categoryLabel: "手机与远程连接", title: "实时状态与延迟检测", summary: "查看本机服务延迟、连接状态与手机在线情况。", actionHint: { kind: "assemble_widget", target: "telemetry", label: "添加到右侧" } },
  { id: "feat-memory", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "记忆与偏好", summary: "纯文本保存个人底色、长期偏好与单次项目记录，跨 AI 共用。", actionHint: { kind: "open_view", target: "memory", label: "打开" } },
  { id: "feat-kits", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "批注与润色教具（去 AI 味）", summary: "随包自带离线写作润色指南与本地文稿检测工具。", actionHint: { kind: "assemble_widget", target: "academic_kit", label: "添加到右侧" } },
  { id: "feat-workflow", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "循环微调流程", summary: "每轮修改自动留档，调歪随时退回上一轮，适合调音场与长稿精修。", actionHint: { kind: "assemble_widget", target: "workflow_loop", label: "添加到右侧" } },
  { id: "feat-budget", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "预算与风格约定", summary: "在右侧面板设置每日预算提醒、不额外花钱开关与项目风格笔记。", actionHint: { kind: "assemble_widget", target: "budget_guard", label: "添加到右侧" } },
  { id: "feat-local-apps", category: "ext", categoryLabel: "扩展功能与本机软件", title: "本机软件清点", summary: "查看电脑上已安装的 AI 软件、项目与扩展状态。", actionHint: { kind: "open_view", target: "local_apps", label: "打开" } },
  { id: "feat-ext-card", category: "ext", categoryLabel: "扩展功能与本机软件", title: "已装扩展（如 ChemSmith）", summary: "原样承载已安装的本地扩展画板与专业工具，一键打开或置顶。", actionHint: { kind: "assemble_widget", target: "extension_quick", label: "添加到右侧" } }
];

function isBannedWatchdogCatalogItem(item) {
  if (!item) return true;
  var id = String(item.id || "").toLowerCase();
  if (id === "stall_watchdog" || id === "watchdog.stall_guard" || id.indexOf("watchdog") >= 0) return true;
  var title = String(item.title || "");
  if (title.indexOf("静默失速") >= 0 || title.indexOf("看门狗") >= 0 || title.indexOf("自动叫醒") >= 0) return true;
  return false;
}

function normalizeCatalogItem(rawItem) {
  var rawCat = String(rawItem.category || "collab").trim().toLowerCase();
  var canon = CATALOG_CATEGORY_CANON[rawCat] || { id: rawCat || "ext", label: sanitizePlainCopy(rawItem.categoryLabel || "扩展功能与本机软件") };
  return Object.assign({}, rawItem, {
    category: canon.id,
    categoryLabel: canon.label
  });
}

function renderCatalogModal() {
  var pill = $("catalogSpacePill");
  var strip = $("catalogSpaceModulesStrip");
  var ecoBanner = $("catalogEcosystemsBanner");
  var catTabs = $("catalogCategoryTabs");
  var grid = $("catalogItemsGrid");
  if (!grid) return;

  var sp = getActiveSpaceObject();
  if (pill) pill.textContent = "当前项目：" + sanitizePlainCopy(sp.displayName || sp.name || "默认项目");

  // 1. Per-project workspace module toggles (soft chip style -> strictly restrained primary CTA)
  if (strip) {
    var hiddenMap = getCurrentSpaceHiddenViews();
    var allViewChoices = [
      { id: "blueprint", label: "方案" },
      { id: "preview", label: "预览" },
      { id: "memory", label: "记忆与偏好" },
      { id: "snapshots", label: "历史版本" }
    ];
    strip.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<span style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">当前项目顶部工作标签</span>' +
        '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">按项目自动记忆</span>' +
      '</div>' +
      '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:6px">' +
        allViewChoices.map(function (vc) {
          var active = !hiddenMap[vc.id];
          return '<button type="button" class="filter-chip soft-chip' + (active ? ' active' : '') + '" data-toggle-space-view="' + escapeHtml(vc.id) + '">' +
            (active ? '已开启 · ' : '+ 开启 ') + escapeHtml(vc.label) +
          '</button>';
        }).join("") +
      '</div>';
  }

  if (ecoBanner) ecoBanner.innerHTML = renderDetectedEcosystemsBannerHtml();

  var catData = state.capabilityCatalog;
  var remoteItems = (catData && Array.isArray(catData.items)) ? catData.items : [];
  var seenIds = {};
  var seenIntent = {};
  var items = [];
  var intentKeyOf = function (it) {
    var h = it && it.actionHint;
    if (!h || !h.kind || !h.target) return "";
    var tgt = h.target === "extensions" ? "snapshots" : h.target;
    return h.kind + ":" + tgt;
  };

  for (var ri = 0; ri < remoteItems.length; ri += 1) {
    var rIt = remoteItems[ri];
    if (!rIt || !rIt.id || isBannedWatchdogCatalogItem(rIt)) continue;
    var normR = normalizeCatalogItem(rIt);
    seenIds[normR.id] = true;
    var ikR = intentKeyOf(normR);
    if (ikR) seenIntent[ikR] = true;
    items.push(normR);
  }
  for (var bi = 0; bi < BUILTIN_ALL_FEATURES.length; bi += 1) {
    var bIt = BUILTIN_ALL_FEATURES[bi];
    if (!bIt || isBannedWatchdogCatalogItem(bIt) || seenIds[bIt.id]) continue;
    var ikB = intentKeyOf(bIt);
    if (ikB && seenIntent[ikB]) continue;
    seenIds[bIt.id] = true;
    if (ikB) seenIntent[ikB] = true;
    items.push(normalizeCatalogItem(bIt));
  }

  var catOrder = ["collab", "files", "mobile", "memory", "ext"];
  var catMap = {};
  var categories = [];
  for (var ci = 0; ci < items.length; ci += 1) {
    var cKey = items[ci].category || "ext";
    var cLbl = items[ci].categoryLabel || "扩展功能与本机软件";
    if (!catMap[cKey]) {
      catMap[cKey] = { id: cKey, label: cLbl, count: 0 };
      categories.push(catMap[cKey]);
    }
    catMap[cKey].count += 1;
  }
  categories.sort(function (a, b) {
    var ia = catOrder.indexOf(a.id);
    var ib = catOrder.indexOf(b.id);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  var activeCat = state.catalogActiveCategory || "all";
  if (activeCat !== "all" && !catMap[activeCat]) {
    activeCat = "all";
    state.catalogActiveCategory = "all";
  }
  var q = ($("catalogSearchInput") ? $("catalogSearchInput").value : "").trim().toLowerCase();

  if (catTabs) {
    var tabBtns = ['<button type="button" class="filter-chip soft-chip' + (activeCat === "all" ? ' active' : '') + '" data-catalog-cat="all">全部 (' + items.length + ')</button>'];
    for (var i = 0; i < categories.length; i += 1) {
      var c = categories[i];
      tabBtns.push('<button type="button" class="filter-chip soft-chip' + (activeCat === c.id ? ' active' : '') + '" data-catalog-cat="' + escapeHtml(c.id) + '">' + escapeHtml(c.label) + ' (' + (c.count || 0) + ')</button>');
    }
    catTabs.innerHTML = tabBtns.join("");
  }

  var activeWidgets = getVisibleWorkbenchWidgetIds(sp);
  var activeWidgetSet = {};
  for (var wi = 0; wi < activeWidgets.length; wi += 1) activeWidgetSet[activeWidgets[wi]] = true;

  var filtered = items.filter(function (it) {
    if (!it) return false;
    if (activeCat !== "all" && it.category !== activeCat) return false;
    if (q) {
      var hay = sanitizePlainCopy([it.title, it.summary, it.example, it.whenToUse, it.humanWhenToUse, it.categoryLabel, it.id].join(" ")).toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    grid.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:12px">未匹配到对应功能，试试换个关键词。</div>';
    return;
  }

  grid.innerHTML = filtered.map(function (it) {
    var hint = it.actionHint || {};
    var kind = hint.kind || "";
    var target = hint.target || "";
    var isWidgetCap = kind === "assemble_widget" && target;
    var isInstalledWidget = isWidgetCap && Boolean(activeWidgetSet[target]);
    var slotBadges = (Array.isArray(it.slotTypes) ? it.slotTypes : []).map(function (st) {
      var lbl = st === "stage_tab" ? "工作标签" : (st === "widget" ? "右侧卡片" : "协作工具");
      return '<span class="pill-chip">' + lbl + '</span>';
    }).join("");
    var srcTag = it.source === "detected_ecosystem"
      ? '<span class="pill-chip ok">本机已检测到</span>'
      : (it.source === "extension"
        ? '<span class="pill-chip teal">已装扩展</span>'
        : (it.source === "web_ai" ? '<span class="pill-chip webai">网页 AI</span>' : ''));

    var actionBtnHtml = "";
    if (isWidgetCap) {
      actionBtnHtml = '<button type="button" class="btn-mini' + (isInstalledWidget ? ' is-added' : '') + '" data-catalog-toggle-widget="' + escapeHtml(target) + '">' + (isInstalledWidget ? '已添加 · 移除' : '添加到右侧') + '</button>';
    } else if (kind === "mount_ecosystem") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-mount-ecosystem="' + escapeHtml(target) + '">一键承载</button>';
    } else if (kind === "open_extension_view") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-ext-stage="' + escapeHtml(target) + '">打开</button>';
    } else if (kind === "open_panel" && target === "sessions") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-sessions="1">查看在线会话</button>';
    } else if (kind === "open_panel" && (target === "web_ai_bridge" || target === "web_ai")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">打开</button>';
    } else if (kind === "open_web_ai_session") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">' + escapeHtml(sanitizePlainCopy(hint.label || "打开网页 AI")) + '</button>';
    } else if (kind === "call_organ") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="rooms">' + escapeHtml(sanitizePlainCopy(hint.label || "在群聊中调用")) + '</button>';
    } else if (kind === "open_panel" && target === "create_space") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="createSpaceModal">新建</button>';
    } else if (kind === "open_panel" && (target === "mobile_pair" || target === "remote_relay" || target === "mobile_files")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="pairModal">' + escapeHtml(sanitizePlainCopy(hint.label || "打开")) + '</button>';
    } else if (kind === "open_view" && target) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="' + escapeHtml(target) + '">' + escapeHtml(sanitizePlainCopy(hint.label || "打开")) + '</button>';
    } else if (kind === "trigger_action" && target === "handoff_pack") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-copy-handoff-pack="">复制摘要</button>';
    } else if (kind === "trigger_action" && target === "artifact_guard") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="blueprint">查看方案保护</button>';
    } else {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="vault">' + escapeHtml(sanitizePlainCopy(hint.label || "打开")) + '</button>';
    }

    var displayWhen = sanitizePlainCopy(
      it.humanWhenToUse
        ? String(it.humanWhenToUse)
        : String(it.whenToUse || "").replace(/\b(?:review_dispatch|wb_plan|wb_ticket|watchdog_track|handoff_pack|set_policy|check_policy|register_extension|workflow-loop|exo_memory|recall_recipe|artifact_track|artifact_check|send_session|mobile_pair|frp_status|usb_ignite|check-slop)\b/g, "此功能").replace(/\/api\/exoskeleton\/[a-z0-9_\/-]+/gi, "本机工作台").replace(/shells\/[A-Z0-9_.-]+/g, "内置教具")
    );

    return '<article class="catalog-item-card' + (isInstalledWidget ? ' is-active' : '') + '">' +
      '<div style="display:flex;flex-direction:column;gap:5px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
          '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(it.title || it.id)) + '</strong>' +
          '<span style="display:inline-flex;gap:4px;flex-wrap:wrap">' + srcTag + slotBadges + '</span>' +
        '</div>' +
        '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(sanitizePlainCopy(it.summary || "")) + '</div>' +
        (displayWhen ? '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">适用场景：' + escapeHtml(displayWhen) + '</div>' : '') +
        (it.statusText ? '<div style="font-size:11.5px;color:var(--exo-brand-accent-ink)">状态：' + escapeHtml(sanitizePlainCopy(it.statusText)) + '</div>' : '') +
      '</div>' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;padding-top:6px;border-top:1px solid var(--exo-border-hairline)">' +
        '<span style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(it.categoryLabel || "") + '</span>' +
        actionBtnHtml +
      '</div>' +
    '</article>';
  }).join("");
}

/* ===== Modal 7: Browser Web AI Bridge Modal Renderer ===== */
function renderWebAiModal() {
  var statusEl = $("webAiBrowserStatus");
  var badgeEl = $("webAiReadyBadge");
  var gridEl = $("webAiProvidersGrid");
  if (!gridEl) return;

  var st = state.webAiStatus;
  if (!st) {
    if (statusEl) statusEl.textContent = "正在检测本机可见浏览器（Edge / Chrome）连接状态…";
    if (badgeEl) {
      badgeEl.textContent = "检测中";
      badgeEl.className = "pill-chip";
    }
    gridEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">正在读取网页版 AI 列表…</div>';
    return;
  }

  var readyCnt = Number(st.readyCount || 0);
  if (badgeEl) {
    badgeEl.textContent = readyCnt > 0 ? (readyCnt + " 个在线") : "未连接";
    badgeEl.className = readyCnt > 0 ? "pill-chip ok" : "pill-chip";
  }
  var browserName = (st.browsers && st.browsers.preferred && st.browsers.preferred.name)
    || (st.cdp && st.cdp.browser)
    || "本机可见浏览器";
  var cdpReady = Boolean(st.cdp && (st.cdp.connected || st.cdp.reachable));
  var cdpState = cdpReady
    ? ("已连上 " + browserName + "（端口 " + (st.cdp.port || 19222) + "，共 " + (st.cdp.targetCount || 0) + " 个标签页；各网页登录态长期保存在本机配置里，登一次即可记住）")
    : ("检测到 " + browserName + "（点「一键连接」将打开可见窗口，登一次账号后长期记住；若平时浏览器开了 9222 端口也会直接接管）");
  if (statusEl) statusEl.textContent = cdpState;

  var providers = Array.isArray(st.providers) && st.providers.length > 0
    ? st.providers
    : [
        { id: "chatgpt", name: "ChatGPT 网页版", shortName: "ChatGPT" },
        { id: "claude", name: "Claude 网页版", shortName: "Claude" },
        { id: "gemini", name: "Gemini 网页版", shortName: "Gemini" },
        { id: "deepseek", name: "DeepSeek 网页版", shortName: "DeepSeek" },
        { id: "kimi", name: "Kimi 网页版", shortName: "Kimi" },
        { id: "doubao", name: "豆包网页版", shortName: "豆包" },
        { id: "qwen", name: "通义千问网页版", shortName: "通义千问" }
      ];
  var sessions = Array.isArray(st.sessions) ? st.sessions : [];

  var activeWebEl = document.activeElement;
  if (activeWebEl && activeWebEl.id && activeWebEl.id.indexOf("webAiSendInput-") === 0 && gridEl.contains(activeWebEl)) {
    var activeProv = activeWebEl.id.slice("webAiSendInput-".length);
    if (activeProv) state.webAiDraftByProvider[activeProv] = activeWebEl.value;
    return;
  }
  var prevInputs = gridEl.querySelectorAll('input[id^="webAiSendInput-"]');
  for (var pi = 0; pi < prevInputs.length; pi += 1) {
    var pid = prevInputs[pi].id.slice("webAiSendInput-".length);
    if (pid) state.webAiDraftByProvider[pid] = prevInputs[pi].value;
  }

  gridEl.innerHTML = providers.map(function (prov) {
    var sess = sessions.find(function (s) { return s && s.providerId === prov.id; }) || null;
    var isReady = Boolean(sess && sess.status === "ready");
    var needsAuth = Boolean(sess && sess.status === "needs_human_auth");
    var busy = Boolean(state.webAiBusyProvider === prov.id);
    var cardCls = isReady ? "is-ready" : (needsAuth ? "is-auth" : "");
    var pillHtml = isReady
      ? '<span class="pill-chip ok">在线就绪</span>'
      : (needsAuth ? '<span class="pill-chip amber">等待亲手登录/验证</span>' : '<span class="pill-chip">未连接</span>');

    var authNote = needsAuth
      ? '<div style="font-size:11.5px;color:var(--exo-amber);line-height:1.45">请在已打开的浏览器窗口中亲手完成登录或安全验证，完成后点击「继续检测」。</div>'
      : '';

    var savedWebDraft = (state.webAiDraftByProvider && state.webAiDraftByProvider[prov.id]) || "";
    var quickTestHtml = isReady && sess
      ? '<div style="display:flex;gap:6px;margin-top:2px">' +
          '<input type="text" class="exo-input" id="webAiSendInput-' + escapeHtml(prov.id) + '" value="' + escapeHtml(savedWebDraft) + '" style="height:28px;font-size:12px" placeholder="试发一句话给 ' + escapeHtml(prov.shortName || prov.name) + '…" autocomplete="off" />' +
          '<button type="button" class="btn-mini" data-webai-send="' + escapeHtml(sess.sessionId) + '" data-webai-provider="' + escapeHtml(prov.id) + '">发送</button>' +
        '</div>' +
        (state.webAiLastReply && state.webAiLastReply[prov.id]
          ? '<div style="font-size:11.5px;color:var(--exo-ink-secondary);padding:6px 8px;border-radius:6px;background:var(--exo-bg-canvas);max-height:84px;overflow:auto;white-space:pre-wrap">' + escapeHtml(state.webAiLastReply[prov.id]) + '</div>'
          : '')
      : '';

    return '<article class="webai-provider-card ' + cardCls + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
        '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(prov.name || prov.shortName || prov.id) + '</strong>' +
        pillHtml +
      '</div>' +
      '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(sess && sess.pageTitle ? sess.pageTitle : (prov.url || "复用本机浏览器已登录标签")) + '</div>' +
      authNote +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-webai-connect="' + escapeHtml(prov.id) + '"' + (busy ? ' disabled' : '') + '>' +
          (busy ? '连接中…' : (needsAuth ? '我已完成，继续检测' : (isReady ? '重新检测' : '一键连接'))) +
        '</button>' +
        (sess ? '<button type="button" class="btn-mini" data-webai-disconnect="' + escapeHtml(sess.sessionId) + '">断开</button>' : '') +
      '</div>' +
      quickTestHtml +
    '</article>';
  }).join("");
}
