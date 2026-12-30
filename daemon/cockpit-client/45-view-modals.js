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
  { id: "feat-rooms", category: "collab", categoryLabel: "多 AI 协作与确认", title: "多 AI 群聊", summary: "与本机多个 AI 在同一群聊推进项目。", actionHint: { kind: "open_view", target: "chat", label: "打开" } },
  { id: "feat-compare", category: "collab", categoryLabel: "多 AI 协作与确认", title: "方案对比与确认", summary: "并排看各家方案与效果，由你最终拍定。", actionHint: { kind: "assemble_widget", target: "decisions", label: "添加到右侧" } },
  { id: "feat-collab", category: "collab", categoryLabel: "多 AI 协作与确认", title: "任务进度", summary: "查看各助手实时进展与交接记录。", actionHint: { kind: "assemble_widget", target: "progress", label: "添加到右侧" } },
  { id: "feat-new-space", category: "collab", categoryLabel: "多 AI 协作与确认", title: "新建项目空间", summary: "为不同任务建独立空间，布局互不串台。", actionHint: { kind: "open_panel", target: "create_space", label: "新建" } },
  { id: "feat-web-ai", category: "collab", categoryLabel: "多 AI 协作与确认", title: "连接网页版 AI", summary: "直接复用浏览器已登录的网页版 AI。", actionHint: { kind: "open_panel", target: "web_ai_bridge", label: "打开" } },
  { id: "feat-handoff-pack", category: "collab", categoryLabel: "多 AI 协作与确认", title: "复制项目摘要", summary: "一键生成清晰进展摘要，粘贴给外部 AI。", actionHint: { kind: "trigger_action", target: "handoff_pack", label: "复制摘要" } },
  { id: "feat-plan", category: "files", categoryLabel: "文件安全与预览", title: "项目方案与待定草稿", summary: "按章节看方案、写批注并管好待定草稿。", actionHint: { kind: "open_view", target: "blueprint", label: "打开" } },
  { id: "feat-preview", category: "files", categoryLabel: "文件安全与预览", title: "效果预览画板", summary: "查看网页原型与图表，支持切版本和全屏。", actionHint: { kind: "open_view", target: "preview", label: "打开" } },
  { id: "feat-history", category: "files", categoryLabel: "文件安全与预览", title: "历史版本与一键恢复", summary: "普通文件夹也能随时备份并恢复上一步。", actionHint: { kind: "open_view", target: "snapshots", label: "打开" } },
  { id: "feat-preview-widget", category: "files", categoryLabel: "文件安全与预览", title: "右侧预览卡片", summary: "在右侧面板快速直达最新预览版本。", actionHint: { kind: "assemble_widget", target: "preview_card", label: "添加到右侧" } },
  { id: "feat-mobile-pair", category: "mobile", categoryLabel: "手机与远程连接", title: "手机互联（ShellMind）", summary: "局域网、数据线或远程中转连手机随时看。", actionHint: { kind: "open_panel", target: "mobile_pair", label: "打开" } },
  { id: "feat-remote-relay", category: "mobile", categoryLabel: "手机与远程连接", title: "远程中转与连接检测", summary: "按需配远程中转，出门也能连回家里电脑。", actionHint: { kind: "open_panel", target: "remote_relay", label: "打开" } },
  { id: "feat-telemetry", category: "mobile", categoryLabel: "手机与远程连接", title: "实时状态与延迟检测", summary: "查看本机延迟、连接状态与手机在线情况。", actionHint: { kind: "assemble_widget", target: "telemetry", label: "添加到右侧" } },
  { id: "feat-memory", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "记忆与偏好", summary: "纯文本存个人习惯与长期偏好，跨 AI 共用。", actionHint: { kind: "open_view", target: "memory", label: "打开" } },
  { id: "feat-kits", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "论文去 AI 味", summary: "离线自查套话与翻译腔，把论文讲稿改得更自然。", actionHint: { kind: "assemble_widget", target: "academic_kit", label: "添加到右侧" } },
  { id: "feat-workflow", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "循环微调流程", summary: "每轮修改自动留档，调歪随时退回上一轮。", actionHint: { kind: "assemble_widget", target: "workflow_loop", label: "添加到右侧" } },
  { id: "feat-budget", category: "memory", categoryLabel: "记忆、偏好与循环流程", title: "预算与风格约定", summary: "设每日预算提醒、不额外花钱和风格笔记。", actionHint: { kind: "assemble_widget", target: "budget_guard", label: "添加到右侧" } },
  { id: "feat-local-apps", category: "ext", categoryLabel: "扩展功能与本机软件", title: "本机软件清点", summary: "查看电脑已装的 AI 软件、项目与扩展。", actionHint: { kind: "open_view", target: "local_apps", label: "打开" } },
  { id: "feat-ext-card", category: "ext", categoryLabel: "扩展功能与本机软件", title: "已装扩展（如 ChemSmith）", summary: "原样承载已装扩展画板与工具，一键打开。", actionHint: { kind: "assemble_widget", target: "extension_quick", label: "添加到右侧" } }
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
        '<span style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">当前项目顶部显示</span>' +
        '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">自动记住</span>' +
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
    if (tgt === "snapshots" && (h.kind === "open_view" || h.kind === "assemble_widget")) {
      return "semantic:snapshots";
    }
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
    var srcTag = it.source === "detected_ecosystem"
      ? '<span class="pill-chip ok">已检测到</span>'
      : (it.source === "extension"
        ? '<span class="pill-chip teal">扩展</span>'
        : (it.source === "web_ai" ? '<span class="pill-chip webai">网页 AI</span>' : ''));

    var actionBtnHtml = "";
    if (isWidgetCap) {
      actionBtnHtml = '<button type="button" class="btn-mini' + (isInstalledWidget ? ' is-added' : '') + '" data-catalog-toggle-widget="' + escapeHtml(target) + '">' + (isInstalledWidget ? '移除' : '添加到右侧') + '</button>';
    } else if (kind === "mount_ecosystem") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-mount-ecosystem="' + escapeHtml(target) + '">一键开启</button>';
    } else if (kind === "open_extension_view") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-ext-stage="' + escapeHtml(target) + '">打开</button>';
    } else if (kind === "open_panel" && target === "sessions") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-sessions="1">查看</button>';
    } else if (kind === "open_panel" && (target === "web_ai_bridge" || target === "web_ai")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">打开</button>';
    } else if (kind === "open_web_ai_session") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">打开</button>';
    } else if (kind === "call_organ") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="rooms">打开</button>';
    } else if (kind === "open_panel" && target === "create_space") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="createSpaceModal">新建</button>';
    } else if (kind === "open_panel" && (target === "mobile_pair" || target === "remote_relay" || target === "mobile_files")) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-open-modal="pairModal">打开</button>';
    } else if (kind === "open_view" && target) {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="' + escapeHtml(target) + '">打开</button>';
    } else if (kind === "trigger_action" && target === "handoff_pack") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-copy-handoff-pack="">复制</button>';
    } else if (kind === "trigger_action" && target === "artifact_guard") {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="blueprint">查看</button>';
    } else {
      actionBtnHtml = '<button type="button" class="btn-mini" data-catalog-open-view="vault">打开</button>';
    }

    var shortSummary = sanitizePlainCopy(it.summary || "");
    if (shortSummary.length > 38) shortSummary = shortSummary.slice(0, 37) + "…";
    var hoverTip = sanitizePlainCopy(it.humanWhenToUse || it.summary || "");

    return '<article class="catalog-item-card' + (isInstalledWidget ? ' is-active' : '') + '" title="' + escapeHtml(hoverTip) + '">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
        '<div style="display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap">' +
          '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(sanitizePlainCopy(it.title || it.id)) + '</strong>' +
          srcTag +
        '</div>' +
        actionBtnHtml +
      '</div>' +
      '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.45">' + escapeHtml(shortSummary) + '</div>' +
      (it.statusText ? '<div style="font-size:11.5px;color:var(--exo-brand-accent-ink)">' + escapeHtml(sanitizePlainCopy(it.statusText)) + '</div>' : '') +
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

/* ===== Shared Attachment Upload, Composer Chips & In-Place Preview Modal ===== */
var COMPOSER_UPLOAD_ENDPOINT = "/api/exoskeleton/project-room/upload";
var MAX_COMPOSER_ATTACHMENTS = 6;
var MAX_COMPOSER_UPLOAD_BYTES = 20 * 1024 * 1024;
var COMPOSER_FILE_ACCEPT = "image/png,image/jpeg,image/webp,image/gif,application/pdf,.md,.markdown,.txt,.log,.json,.csv,.tsv,.xml,.cdxml,.cdx,.yml,.yaml,.toml,.ini,.tex,.bib,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.cc,.h,.hpp,.cs,.rb,.php,.sh,.ps1,.bat,.sql,.html,.htm,.css,.scss,.less,.svg,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.rtf,.zip";
var attPreviewRegistry = {};
var attPreviewSeq = 0;

var TEXT_PREVIEW_EXTS = {
  md: 1, markdown: 1, txt: 1, log: 1, json: 1, csv: 1, tsv: 1, xml: 1, cdxml: 1,
  yml: 1, yaml: 1, toml: 1, ini: 1, env: 1, tex: 1, bib: 1, js: 1, mjs: 1, cjs: 1,
  ts: 1, tsx: 1, jsx: 1, py: 1, java: 1, go: 1, rs: 1, c: 1, cpp: 1, cc: 1,
  h: 1, hpp: 1, cs: 1, rb: 1, php: 1, sh: 1, ps1: 1, bat: 1, sql: 1,
  html: 1, htm: 1, css: 1, scss: 1, less: 1, svg: 1
};

function isSafeAttachmentUploadUrl(url) {
  if (typeof url !== "string") return false;
  var u = url.trim();
  if (!u || u.indexOf("..") >= 0) return false;
  if (u.indexOf("/api/exoskeleton/project-room/upload/") === 0) return true;
  if (/^\/api\/(?:workbench-v2|exoskeleton)\/session-media\?mediaToken=sm_[0-9a-f]{32}$/i.test(u)) return true;
  return false;
}

function formatAttachmentBytes(bytes) {
  var n = Number(bytes) || 0;
  if (n <= 0) return "";
  if (n < 1024) return n + " B";
  if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
  return (n / (1024 * 1024)).toFixed(1) + " MB";
}

function getAttachmentExt(att) {
  var name = String((att && (att.name || att.url || att.path)) || "").trim();
  var clean = name.split("?")[0].split("#")[0];
  var dot = clean.lastIndexOf(".");
  if (dot < 0 || dot === clean.length - 1) return "";
  return clean.slice(dot + 1).toLowerCase().slice(0, 10);
}

function isImageAttachment(att) {
  if (!att || typeof att !== "object") return false;
  if (att.kind === "image") return true;
  var mime = String(att.mime || "").toLowerCase();
  if (mime === "image/png" || mime === "image/jpeg" || mime === "image/webp" || mime === "image/gif") return true;
  var ext = getAttachmentExt(att);
  return ext === "png" || ext === "jpg" || ext === "jpeg" || ext === "webp" || ext === "gif";
}

function isPdfAttachment(att) {
  if (!att || typeof att !== "object") return false;
  var mime = String(att.mime || "").toLowerCase();
  if (mime.indexOf("application/pdf") === 0) return true;
  return getAttachmentExt(att) === "pdf";
}

function isTextPreviewableAttachment(att) {
  if (!att || typeof att !== "object") return false;
  if (isImageAttachment(att) || isPdfAttachment(att)) return false;
  var mime = String(att.mime || "").toLowerCase();
  if (mime.indexOf("text/") === 0 || mime.indexOf("application/json") === 0 || mime.indexOf("application/xml") === 0) {
    return true;
  }
  var ext = getAttachmentExt(att);
  return Boolean(ext && TEXT_PREVIEW_EXTS[ext]);
}

function registerPreviewAttachment(att) {
  if (!att || typeof att !== "object") return "";
  var keys = Object.keys(attPreviewRegistry);
  if (keys.length > 300) {
    for (var i = 0; i < 100; i += 1) delete attPreviewRegistry[keys[i]];
  }
  attPreviewSeq += 1;
  var key = "attk-" + String(attPreviewSeq);
  attPreviewRegistry[key] = Object.assign({}, att);
  return key;
}

function getRegisteredPreviewAttachment(key) {
  if (!key || !Object.prototype.hasOwnProperty.call(attPreviewRegistry, key)) return null;
  return attPreviewRegistry[key] || null;
}

function normalizeUploadedAttachment(raw) {
  if (!raw || typeof raw !== "object") return null;
  return {
    id: String(raw.id || ""),
    sha256: String(raw.sha256 || ""),
    name: String(raw.name || "附件"),
    kind: raw.kind === "image" ? "image" : "file",
    mime: String(raw.mime || "application/octet-stream"),
    size: Number(raw.size) || 0,
    path: String(raw.path || ""),
    url: String(raw.url || "")
  };
}

function readBrowserFileAsBase64(file) {
  if (!file) return Promise.reject(new Error("附件无效"));
  if (typeof file.dataBase64 === "string" && file.dataBase64) {
    return Promise.resolve(file.dataBase64);
  }
  if (typeof FileReader === "function") {
    return new Promise(function (resolve, reject) {
      try {
        var reader = new FileReader();
        reader.onerror = function () { reject(new Error("读取文件失败")); };
        reader.onload = function () {
          var raw = typeof reader.result === "string" ? reader.result : "";
          var idx = raw.indexOf(",");
          resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
        };
        reader.readAsDataURL(file);
      } catch (e) {
        reject(e);
      }
    });
  }
  if (typeof file.arrayBuffer === "function") {
    return Promise.resolve(file.arrayBuffer()).then(function (buf) {
      var bytes = new Uint8Array(buf);
      var bin = "";
      for (var i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
      if (typeof btoa === "function") return btoa(bin);
      if (typeof Buffer === "function") return Buffer.from(bytes).toString("base64");
      return "";
    });
  }
  return Promise.reject(new Error("当前环境不支持读取文件"));
}

function formatAttachmentsReferenceBlock(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return "";
  var lines = ["[附件]"];
  for (var i = 0; i < attachments.length; i += 1) {
    var a = attachments[i];
    if (!a || typeof a !== "object") continue;
    var name = String(a.name || "附件");
    var segs = ["- " + name];
    if (a.path) segs.push("本机路径：" + String(a.path));
    if (a.url) segs.push("预览：" + String(a.url));
    lines.push(segs.join(" · "));
  }
  return lines.join("\n");
}

function getPeekTargetAttachmentKey(hostId, sessionId) {
  return String(hostId || state.peekHostId || "auto") + "::" + String(sessionId || state.selectedSessionId || "__new__");
}

function getPeekAttachments(hostId, sessionId) {
  if (!state.peekAttachmentsByTarget || typeof state.peekAttachmentsByTarget !== "object") {
    state.peekAttachmentsByTarget = {};
  }
  var key = getPeekTargetAttachmentKey(hostId, sessionId);
  var list = state.peekAttachmentsByTarget[key];
  return Array.isArray(list) ? list.slice() : [];
}

function setPeekAttachments(hostId, sessionId, list) {
  if (!state.peekAttachmentsByTarget || typeof state.peekAttachmentsByTarget !== "object") {
    state.peekAttachmentsByTarget = {};
  }
  var key = getPeekTargetAttachmentKey(hostId, sessionId);
  if (Array.isArray(list) && list.length > 0) state.peekAttachmentsByTarget[key] = list.slice();
  else delete state.peekAttachmentsByTarget[key];
}

function getPeekUploadingCount(hostId, sessionId) {
  if (!state.peekUploadingByTarget || typeof state.peekUploadingByTarget !== "object") return 0;
  var key = getPeekTargetAttachmentKey(hostId, sessionId);
  return Math.max(0, Number(state.peekUploadingByTarget[key]) || 0);
}

function deltaPeekUploadingCount(hostId, sessionId, delta) {
  if (!state.peekUploadingByTarget || typeof state.peekUploadingByTarget !== "object") {
    state.peekUploadingByTarget = {};
  }
  var key = getPeekTargetAttachmentKey(hostId, sessionId);
  var next = Math.max(0, (Number(state.peekUploadingByTarget[key]) || 0) + Number(delta || 0));
  if (next > 0) state.peekUploadingByTarget[key] = next;
  else delete state.peekUploadingByTarget[key];
}

function renderAttachmentChipsHtml(attachments, opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var list = Array.isArray(attachments) ? attachments : [];
  var uploading = Math.max(0, Number(cfg.uploadingCount) || 0);
  var parts = [];
  for (var i = 0; i < list.length; i += 1) {
    var att = list[i];
    if (!att || typeof att !== "object") continue;
    var pKey = registerPreviewAttachment(att);
    var isImg = isImageAttachment(att) && isSafeAttachmentUploadUrl(att.url);
    var extLbl = (getAttachmentExt(att) || "FILE").slice(0, 6).toUpperCase();
    var thumbHtml = isImg
      ? '<img class="att-thumb" src="' + escapeHtml(att.url) + '" alt="' + escapeHtml(att.name || "图片") + '" />'
      : '<span class="att-ext-badge">' + escapeHtml(extLbl) + '</span>';
    var tip = String(att.name || "附件") + (att.size ? (" (" + formatAttachmentBytes(att.size) + ")") : "") + " · 点击原位预览";
    var rmAttr = cfg.removeAttr
      ? ('<button type="button" class="att-chip-rm" ' + cfg.removeAttr + '="' + String(i) + '" title="移除附件" aria-label="移除附件 ' + escapeHtml(att.name || "") + '"' + (cfg.disabled ? ' disabled' : '') + '>&#215;</button>')
      : '';
    parts.push(
      '<span class="att-chip">' +
        '<button type="button" class="att-chip-main" data-preview-att-key="' + escapeHtml(pKey) + '" title="' + escapeHtml(tip) + '">' +
          thumbHtml +
          '<span class="att-chip-name">' + escapeHtml(att.name || "附件") + '</span>' +
        '</button>' +
        rmAttr +
      '</span>'
    );
  }
  if (uploading > 0) {
    parts.push('<span class="att-chip is-uploading">正在上传 ' + String(uploading) + ' 个附件…</span>');
  }
  return parts.join("");
}

function renderHomeQuickAttachmentsBar() {
  var bar = $("homeQuickAttachBar");
  if (!bar) return;
  var list = Array.isArray(state.homeQuickAttachments) ? state.homeQuickAttachments : [];
  var uploading = Math.max(0, Number(state.homeQuickUploadingCount) || 0);
  if (list.length === 0 && uploading === 0) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = renderAttachmentChipsHtml(list, {
    uploadingCount: uploading,
    removeAttr: "data-remove-home-att",
    disabled: Boolean(state.homeQuickBusy)
  });
}

function renderPeekAttachmentsBar() {
  var bar = $("peekAttachBar");
  if (!bar) return;
  var hostId = state.peekHostId || "auto";
  var sessionId = state.selectedSessionId || "__new__";
  var list = getPeekAttachments(hostId, sessionId);
  var uploading = getPeekUploadingCount(hostId, sessionId);
  if (list.length === 0 && uploading === 0) {
    bar.classList.add("hidden");
    bar.innerHTML = "";
    return;
  }
  bar.classList.remove("hidden");
  bar.innerHTML = renderAttachmentChipsHtml(list, {
    uploadingCount: uploading,
    removeAttr: "data-remove-peek-att",
    disabled: Boolean(state.hostSending)
  });
}

function uploadFilesToExoskeletonStore(fileList, opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var files = [];
  if (fileList && typeof fileList.length === "number") {
    for (var fi = 0; fi < fileList.length; fi += 1) {
      if (fileList[fi]) files.push(fileList[fi]);
    }
  }
  if (files.length === 0) return Promise.resolve([]);
  var getExisting = typeof cfg.getExisting === "function" ? cfg.getExisting : function () { return []; };
  var getUploading = typeof cfg.getUploading === "function" ? cfg.getUploading : function () { return 0; };
  var left = MAX_COMPOSER_ATTACHMENTS - getExisting().length - getUploading();
  if (left <= 0) {
    showToast("单条消息最多附带 " + MAX_COMPOSER_ATTACHMENTS + " 个附件");
    return Promise.resolve([]);
  }
  var batch = files.slice(0, left);
  if (files.length > batch.length) {
    showToast("已达单条 " + MAX_COMPOSER_ATTACHMENTS + " 个附件上限，多余文件未上传");
  }
  var uploaded = [];
  var chain = Promise.resolve();
  batch.forEach(function (file) {
    chain = chain.then(function () {
      var sz = Number(file.size);
      if (isFinite(sz) && sz === 0) {
        showToast("「" + (file.name || "附件") + "」为空文件，未上传");
        return;
      }
      if (isFinite(sz) && sz > MAX_COMPOSER_UPLOAD_BYTES) {
        showToast("「" + (file.name || "附件") + "」超过 20MB 上限，未上传");
        return;
      }
      if (typeof cfg.deltaUploading === "function") cfg.deltaUploading(1);
      if (typeof cfg.onUpdate === "function") cfg.onUpdate();
      return readBrowserFileAsBase64(file).then(function (dataBase64) {
        var mime = String(file.type || "").trim();
        var extGuess = mime.indexOf("png") >= 0 ? ".png"
          : (mime.indexOf("jpeg") >= 0 || mime.indexOf("jpg") >= 0 ? ".jpg"
          : (mime.indexOf("webp") >= 0 ? ".webp"
          : (mime.indexOf("gif") >= 0 ? ".gif"
          : (mime.indexOf("pdf") >= 0 ? ".pdf" : ""))));
        var name = String(file.name || "").trim()
          || ("贴图-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + (extGuess || ".png"));
        return fetchJson(COMPOSER_UPLOAD_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: name, mime: mime, dataBase64: dataBase64 }),
          timeoutMs: 30000
        }).then(function (res) {
          if (!res.ok || !res.data || res.data.ok !== true || !res.data.attachment) {
            throw new Error((res.data && res.data.error) || res.error || "附件上传失败");
          }
          var att = normalizeUploadedAttachment(res.data.attachment);
          if (att) {
            uploaded.push(att);
            if (typeof cfg.onAppend === "function") cfg.onAppend(att);
          }
        });
      }).catch(function (err) {
        showToast("附件上传失败：" + String((err && err.message) || err || "请稍后重试"));
      }).then(function () {
        if (typeof cfg.deltaUploading === "function") cfg.deltaUploading(-1);
        if (typeof cfg.onUpdate === "function") cfg.onUpdate();
      });
    });
  });
  return chain.then(function () {
    if (uploaded.length > 0 && typeof cfg.onDone === "function") cfg.onDone(uploaded);
    return uploaded;
  });
}

function uploadHomeQuickFiles(fileList) {
  return uploadFilesToExoskeletonStore(fileList, {
    getExisting: function () { return Array.isArray(state.homeQuickAttachments) ? state.homeQuickAttachments : []; },
    getUploading: function () { return Math.max(0, Number(state.homeQuickUploadingCount) || 0); },
    deltaUploading: function (d) { state.homeQuickUploadingCount = Math.max(0, (Number(state.homeQuickUploadingCount) || 0) + d); },
    onAppend: function (att) {
      if (!Array.isArray(state.homeQuickAttachments)) state.homeQuickAttachments = [];
      state.homeQuickAttachments.push(att);
      var inp = $("homeQuickInput");
      if (typeof recordLocalInputDraft === "function") {
        recordLocalInputDraft("home:quick", inp ? inp.value : "", getHomeQuickDraftMeta());
      }
    },
    onUpdate: function () { renderHomeQuickAttachmentsBar(); },
    onDone: function (items) {
      showToast("已添加 " + items.length + " 个附件到首页快捷框");
    }
  });
}

function uploadPeekFiles(fileList, explicitHostId, explicitSessionId) {
  var targetHost = explicitHostId || state.peekHostId || "auto";
  var targetSess = explicitSessionId || state.selectedSessionId || "__new__";
  return uploadFilesToExoskeletonStore(fileList, {
    getExisting: function () { return getPeekAttachments(targetHost, targetSess); },
    getUploading: function () { return getPeekUploadingCount(targetHost, targetSess); },
    deltaUploading: function (d) { deltaPeekUploadingCount(targetHost, targetSess, d); },
    onAppend: function (att) {
      var cur = getPeekAttachments(targetHost, targetSess);
      cur.push(att);
      setPeekAttachments(targetHost, targetSess, cur);
    },
    onUpdate: function () {
      if (state.peekMode === "session") renderPeekAttachmentsBar();
    },
    onDone: function (items) {
      showToast("已添加 " + items.length + " 个附件到直连会话");
    }
  });
}

function openAttachmentPreviewModal(att) {
  if (!att || typeof att !== "object") return;
  var modal = $("attachmentPreviewModal");
  var titleEl = $("attPreviewTitle");
  var metaEl = $("attPreviewMeta");
  var copyBtn = $("attPreviewCopyPathBtn");
  var dlBtn = $("attPreviewDownloadBtn");
  var bodyEl = $("attPreviewBody");
  if (!modal || !bodyEl) return;

  var reqId = ++state.attPreviewRequest;
  state.attPreviewCurrent = att;
  var safeUrl = isSafeAttachmentUploadUrl(att.url) ? att.url : "";
  var name = String(att.name || "附件");
  var metaParts = [];
  var szTxt = formatAttachmentBytes(att.size);
  if (szTxt) metaParts.push(szTxt);
  if (att.mime && att.mime !== "application/octet-stream") metaParts.push(String(att.mime).split(";")[0]);
  if (titleEl) titleEl.textContent = name;
  if (metaEl) metaEl.textContent = metaParts.join(" · ");
  if (copyBtn) copyBtn.classList.toggle("hidden", !att.path);
  if (dlBtn) {
    if (safeUrl) {
      dlBtn.classList.remove("hidden");
      dlBtn.setAttribute("href", safeUrl + (safeUrl.indexOf("?") >= 0 ? "&" : "?") + "download=1&name=" + encodeURIComponent(name));
      dlBtn.setAttribute("download", name);
    } else {
      dlBtn.classList.add("hidden");
      dlBtn.setAttribute("href", "#");
    }
  }

  openModal("attachmentPreviewModal");

  if (isImageAttachment(att) && safeUrl) {
    var img = document.createElement("img");
    img.className = "att-preview-img";
    img.src = safeUrl;
    img.alt = name;
    img.onerror = function () {
      if (reqId !== state.attPreviewRequest) return;
      bodyEl.textContent = "图片暂时无法显示，可尝试点击上方「下载」或复制本机路径查看。";
    };
    bodyEl.replaceChildren(img);
    return;
  }

  if (isPdfAttachment(att) && safeUrl) {
    var pdfFrame = document.createElement("iframe");
    pdfFrame.className = "att-preview-pdf";
    pdfFrame.src = safeUrl;
    pdfFrame.title = name;
    bodyEl.replaceChildren(pdfFrame);
    return;
  }

  if (isTextPreviewableAttachment(att) && safeUrl && typeof fetch === "function") {
    bodyEl.textContent = "正在读取文件内容…";
    fetch(safeUrl, { credentials: "same-origin" }).then(function (res) {
      if (!res.ok) throw new Error("读取失败（" + res.status + "）");
      return res.text();
    }).then(function (txt) {
      if (reqId !== state.attPreviewRequest) return;
      var maxChars = 200000;
      var truncated = txt.length > maxChars;
      var pre = document.createElement("pre");
      pre.className = "att-preview-code";
      pre.textContent = truncated ? (txt.slice(0, maxChars) + "\n\n…（文件较长，已截断展示前 20 万字符，请点右上角下载查看全文）") : txt;
      bodyEl.replaceChildren(pre);
    }).catch(function () {
      if (reqId !== state.attPreviewRequest) return;
      renderAttachmentFallbackPreview(bodyEl, att);
    });
    return;
  }

  renderAttachmentFallbackPreview(bodyEl, att);
}

function renderAttachmentFallbackPreview(bodyEl, att) {
  if (!bodyEl) return;
  var box = document.createElement("div");
  box.className = "att-preview-fallback";
  var tip = document.createElement("div");
  tip.textContent = "该文件格式暂不支持网页直览，可点击右上角「下载」或「复制路径」直接在本机打开或交给 AI 读取。";
  box.appendChild(tip);
  if (att && att.path) {
    var pathEl = document.createElement("div");
    pathEl.className = "att-preview-path-line";
    pathEl.textContent = String(att.path);
    box.appendChild(pathEl);
  }
  bodyEl.replaceChildren(box);
}

function hasDraggedFilesInEvent(ev) {
  var dt = ev && ev.dataTransfer;
  if (!dt) return false;
  if (dt.files && dt.files.length > 0) return true;
  if (dt.types) {
    for (var i = 0; i < dt.types.length; i += 1) {
      if (dt.types[i] === "Files") return true;
    }
  }
  if (dt.items && dt.items.length > 0) {
    for (var j = 0; j < dt.items.length; j += 1) {
      if (dt.items[j] && dt.items[j].kind === "file") return true;
    }
  }
  return false;
}

function extractClipboardFiles(ev) {
  var cd = ev && ev.clipboardData;
  if (!cd) return [];
  var out = [];
  if (cd.files && cd.files.length > 0) {
    for (var i = 0; i < cd.files.length; i += 1) {
      if (cd.files[i]) out.push(cd.files[i]);
    }
    return out;
  }
  if (cd.items && cd.items.length > 0) {
    for (var j = 0; j < cd.items.length; j += 1) {
      var item = cd.items[j];
      if (item && item.kind === "file" && typeof item.getAsFile === "function") {
        var f = item.getAsFile();
        if (f) out.push(f);
      }
    }
  }
  return out;
}

function resolveGlobalDropTarget() {
  var peekEl = $("sidePeek");
  var peekOpen = Boolean(state.peekMode === "session" && peekEl && !peekEl.classList.contains("closed"));
  return peekOpen ? "peek" : "home";
}

function handleGlobalDroppedFiles(files) {
  if (!files || !files.length) return;
  var target = resolveGlobalDropTarget();
  if (target === "peek") {
    uploadPeekFiles(files);
    return;
  }
  if (state.activeView !== "home" && typeof setActiveView === "function") {
    setActiveView("home");
  }
  uploadHomeQuickFiles(files);
  var inp = $("homeQuickInput");
  if (inp && typeof inp.focus === "function") {
    try { inp.focus(); } catch (e) {}
  }
}

/* Enhance Home Quick Result Strip & Right Side Peek with attachment bars and in-place preview chips */
if (typeof renderHomeQuickResultStrip === "function") {
  var _exoBaseRenderHomeQuickResultStrip = renderHomeQuickResultStrip;
  renderHomeQuickResultStrip = function () {
    _exoBaseRenderHomeQuickResultStrip();
    renderHomeQuickAttachmentsBar();
    var strip = $("homeQuickResultStrip");
    var res = state.homeQuickResult;
    if (strip && res && Array.isArray(res.attachments) && res.attachments.length > 0 && !strip.classList.contains("hidden")) {
      var actionsEl = strip.querySelector ? strip.querySelector(".home-quick-result-actions") : null;
      var oldAtts = strip.querySelector ? strip.querySelector(".msg-attach-list") : null;
      if (oldAtts && oldAtts.remove) oldAtts.remove();
      var wrap = document.createElement("div");
      wrap.className = "msg-attach-list";
      wrap.innerHTML = renderAttachmentChipsHtml(res.attachments, {});
      if (actionsEl && actionsEl.parentNode === strip) strip.insertBefore(wrap, actionsEl);
      else strip.appendChild(wrap);
    }
  };
}

if (typeof renderSidePeek === "function") {
  var _exoBaseRenderSidePeek = renderSidePeek;
  renderSidePeek = function () {
    _exoBaseRenderSidePeek();
    if (state.peekMode !== "session") return;
    var bodyEl = $("peekBody");
    if (!bodyEl || typeof bodyEl.querySelector !== "function") return;
    var msgEl = $("peekMsgInput");
    if (msgEl && !$("peekAttachBar")) {
      var bar = document.createElement("div");
      bar.className = "composer-attach-bar peek-attach-bar hidden";
      bar.id = "peekAttachBar";
      bar.setAttribute("aria-label", "直连会话待发送附件");
      var msgWrap = msgEl.closest ? msgEl.closest(".field-label") : null;
      if (msgWrap && msgWrap.parentNode === bodyEl) {
        bodyEl.insertBefore(bar, msgWrap.nextSibling);
      } else if (msgEl.parentNode) {
        msgEl.parentNode.appendChild(bar);
      }
    }
    var sendBtn = $("peekSendBtn");
    if (sendBtn && sendBtn.parentNode && !$("peekAttachBtn")) {
      var row = sendBtn.parentNode;
      row.style.justifyContent = "space-between";
      row.style.alignItems = "center";
      var leftTools = document.createElement("div");
      leftTools.style.cssText = "display:inline-flex;align-items:center;gap:6px";
      var fInp = document.createElement("input");
      fInp.type = "file";
      fInp.id = "peekFileInput";
      fInp.className = "hidden";
      fInp.multiple = true;
      fInp.accept = COMPOSER_FILE_ACCEPT;
      var attBtn = document.createElement("button");
      attBtn.type = "button";
      attBtn.id = "peekAttachBtn";
      attBtn.className = "btn-mini";
      attBtn.title = "添加附件（支持直接拖拽文件或 Ctrl+V 贴图）";
      attBtn.innerHTML = '<svg class="ic ic-xs" viewBox="0 0 24 24"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg><span>附件</span>';
      leftTools.appendChild(fInp);
      leftTools.appendChild(attBtn);
      row.insertBefore(leftTools, sendBtn);
    }
    renderPeekAttachmentsBar();

    // Render clickable attachment preview chips inside matching historical reply cards
    var hostId = state.peekHostId || "auto";
    var matchingReplies = (state.hostReplies || []).filter(function (r) {
      return r.workspaceDir === getTargetWorkspaceDir() && (hostId === "auto" || r.hostId === hostId) &&
        (r.selectedSessionId === state.selectedSessionId || r.returnedId === state.selectedSessionId);
    }).slice(0, 5);
    var replyCards = bodyEl.querySelectorAll ? bodyEl.querySelectorAll(".relay-msg-card") : [];
    for (var ri = 0; ri < replyCards.length && ri < matchingReplies.length; ri += 1) {
      var rep = matchingReplies[ri];
      var cardEl = replyCards[ri];
      if (!rep || !Array.isArray(rep.attachments) || rep.attachments.length === 0 || !cardEl) continue;
      if (cardEl.querySelector && cardEl.querySelector(".msg-attach-list")) continue;
      var attRow = document.createElement("div");
      attRow.className = "msg-attach-list";
      attRow.innerHTML = renderAttachmentChipsHtml(rep.attachments, {});
      cardEl.appendChild(attRow);
    }
  };
}
