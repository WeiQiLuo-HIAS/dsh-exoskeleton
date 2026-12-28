/* Exoskeleton Cockpit Client Views: Memory Stage, Vault, Local Apps, Connect Hub & Side Peek */
/* ===== View 5: Local Memory Three-Compartment Physical Separation ===== */
function shouldShowPrefTitle(rawTitle, rawBody) {
  var t = String(rawTitle || "").trim();
  var b = String(rawBody || "").trim();
  if (!t || !b || t === b) return false;
  var cleanT = t.replace(/[…\.]+$/g, "").trim();
  if (!cleanT) return false;
  if (b.indexOf(cleanT) === 0) return false;
  if (cleanT.length >= 6 && b.slice(0, cleanT.length + 4).indexOf(cleanT) === 0) return false;
  return true;
}

function formatMemoryScopeLabel(p) {
  var mapScopeToken = function (tok) {
    var s = String(tok || "").trim();
    var lower = s.toLowerCase();
    if (!s || lower === "*" || lower === "global" || lower === "all" || lower === "workflow" || lower === "general") {
      return "全部项目";
    }
    if (lower === "project" || lower === "workspace" || lower === "local") return "当前项目";
    return friendlyHostName(lower, s);
  };
  if (Array.isArray(p.appliesTo) && p.appliesTo.length > 0) {
    var mapped = [];
    for (var i = 0; i < p.appliesTo.length; i += 1) {
      var lbl = mapScopeToken(p.appliesTo[i]);
      if (mapped.indexOf(lbl) < 0) mapped.push(lbl);
    }
    return "适用：" + (mapped.indexOf("全部项目") >= 0 ? "全部项目" : mapped.join("、"));
  }
  if (p.scope) return "适用：" + mapScopeToken(p.scope);
  return "适用：全部项目";
}

function countLocalMemoryAndPrefMatches(queryText) {
  var q = String(queryText || "").trim().toLowerCase();
  var cat = state.memFilter || "all";
  var check = function (text, isStale, itemCat) {
    if (cat === "obsolete") return isStale && (!q || String(text || "").toLowerCase().indexOf(q) >= 0);
    if (isStale) return false;
    if (cat !== "all" && itemCat !== cat) return false;
    if (q && String(text || "").toLowerCase().indexOf(q) < 0) return false;
    return true;
  };
  var memCnt = 0;
  var allMems = Array.isArray(state.memories) ? state.memories : [];
  for (var i = 0; i < allMems.length; i += 1) {
    var m = allMems[i];
    if (m && check((m.title || "") + " " + (m.text || ""), m.stale, m.protected ? "habit" : m.category)) memCnt += 1;
  }
  var prefCnt = 0;
  var allPrefs = Array.isArray(state.preferences) ? state.preferences : [];
  for (var j = 0; j < allPrefs.length; j += 1) {
    var p = allPrefs[j];
    if (!p || p.revoked === true || p.active === false) continue;
    var ruleText = Array.isArray(p.rules) && p.rules.length > 0 ? p.rules.join("；") : (p.summary || p.rule || p.text || "");
    if (check((p.title || "") + " " + ruleText + " " + (p.scope || ""), false, "habit")) prefCnt += 1;
  }
  return { memCount: memCnt, prefCount: prefCnt, total: memCnt + prefCnt };
}

function renderMemoryStage() {
  var box = $("memCompartments");
  var propBox = $("memProposalsBanner");
  var totalBadge = $("memTotalBadge");
  if (!box) return;

  var q = ($("memSearch") ? $("memSearch").value : "").trim().toLowerCase();
  var cat = state.memFilter || "all";

  var proposals = Array.isArray(state.pendingProposals) ? state.pendingProposals : [];
  if (propBox) {
    if (proposals.length === 0) {
      propBox.classList.add("hidden");
      propBox.innerHTML = "";
    } else {
      propBox.classList.remove("hidden");
      propBox.innerHTML = proposals.map(function (p) {
        var pid = String(p.proposalId || "").trim();
        var busy = Boolean(pid && state.decidingProposalIds[pid]);
        var dis = (!pid || busy) ? ' disabled aria-disabled="true"' : '';
        return '<article class="decision-card tone-memory" data-proposal-id="' + escapeHtml(pid) + '">' +
          '<div class="decision-line-1">' +
            '<div class="decision-title-group"><span class="pill-chip amber">待确认核心记忆提案</span><span class="decision-title">' + escapeHtml(p.title || "个人底色变更提议") + '</span></div>' +
          '</div>' +
          '<div class="decision-facts"><div>' + escapeHtml(p.reason || "提议更新受保护的个人底色，请人工核准。") + '</div></div>' +
          '<div class="decision-actions">' +
            '<button type="button" class="btn-mini primary" data-decide-proposal="approve" data-proposal-id="' + escapeHtml(pid) + '"' + dis + '>' + (busy ? '处理中…' : '同意生效') + '</button>' +
            '<button type="button" class="btn-mini" data-decide-proposal="reject" data-proposal-id="' + escapeHtml(pid) + '"' + dis + '>驳回</button>' +
          '</div>' +
        '</article>';
      }).join("");
    }
  }

  var allMems = Array.isArray(state.memories) ? state.memories : [];
  var allPrefs = Array.isArray(state.preferences) ? state.preferences : [];

  function matchesFilter(text, isStale, itemCat) {
    if (cat === "obsolete") return isStale && (!q || String(text || "").toLowerCase().indexOf(q) >= 0);
    if (isStale) return false;
    if (cat !== "all" && itemCat !== cat) return false;
    if (q && String(text || "").toLowerCase().indexOf(q) < 0) return false;
    return true;
  }

  // Compartment 1: Protected Read-Only Personal Canon
  var canonItems = allMems.filter(function (m) {
    return m.protected && matchesFilter(m.title + " " + m.text, m.stale, "habit");
  });

  // Compartment 2: Long-Term Inheritable Preferences & Work Playbooks (with Pause/Revoke)
  var prefEntries = allPrefs.filter(function (p) {
    if (!p || p.revoked === true || p.active === false) return false;
    var ruleText = Array.isArray(p.rules) && p.rules.length > 0 ? p.rules.join("；") : (p.summary || p.rule || p.text || "");
    return matchesFilter((p.title || "") + " " + ruleText + " " + (p.scope || ""), false, "habit");
  });
  var workItems = allMems.filter(function (m) {
    return !m.protected && (m.category === "habit" || m.category === "work") && matchesFilter(m.title + " " + m.text, m.stale, m.category);
  });

  // Compartment 3: Ephemeral / Project-Scoped Single-Run Facts (Dashed Hourglass Semantic)
  var ephemItems = allMems.filter(function (m) {
    return !m.protected && m.category === "project" && matchesFilter(m.title + " " + m.text, m.stale, "project");
  });

  var baseTotal = allMems.filter(function (m) { return m && !m.stale; }).length +
    allPrefs.filter(function (p) { return p && p.revoked !== true && p.active !== false; }).length;
  var shownTotal = canonItems.length + prefEntries.length + workItems.length + ephemItems.length;
  if (totalBadge) {
    if (q || cat !== "all") {
      totalBadge.textContent = "匹配 " + shownTotal + " 条 / 共 " + baseTotal + " 条";
    } else {
      totalBadge.textContent = shownTotal + " 条";
    }
  }

  var lockSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  var prefSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>';
  var hourSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M6 3h12M6 21h12M8 3v4l4 4 4-4V3M8 21v-4l4-4 4 4v4"/></svg>';

  var canonHtml =
    '<section class="mem-cabin">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + lockSvg + '<span>个人底色</span></div>' +
        '<span class="pill-chip">只读保护</span>' +
      '</div>' +
      '<div class="mem-cabin-desc">跨项目恒定原则与身份底色，任何 AI 不得静默改写，必须经你审批提案。</div>' +
      (canonItems.length > 0
        ? canonItems.map(function (m) {
            return '<div class="mem-entry" data-open-mem-peek="' + escapeHtml(m.id) + '">' +
              '<div class="mem-entry-text">' + escapeHtml(m.text) + '</div>' +
              '<div class="mem-entry-foot"><span>' + escapeHtml(m.label) + '</span><span>点开看原文</span></div>' +
            '</div>';
          }).join("")
        : '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 0">暂无匹配的只读底色条目。</div>') +
    '</section>';

  var longHtml =
    '<section class="mem-cabin">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + prefSvg + '<span>长期习惯与偏好</span></div>' +
        '<span class="pill-chip ok">' + (prefEntries.length + workItems.length) + ' 条</span>' +
      '</div>' +
      '<div class="mem-cabin-desc">跨软件自动沿用的长期协作规范，可随时暂停或撤回。</div>' +
      prefEntries.map(function (p) {
        var pid = String(p.id || "");
        var paused = p.paused === true;
        var busy = state.prefBusyId === pid;
        var bodyText = Array.isArray(p.rules) && p.rules.length > 0 ? p.rules.join("；") : (p.summary || p.rule || p.text || p.title || "未命名偏好");
        var scopeLabel = formatMemoryScopeLabel(p);
        var showTitle = shouldShowPrefTitle(p.title, bodyText);
        return '<div class="mem-entry' + (paused ? ' is-paused' : '') + '">' +
          (showTitle ? '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-primary)">' + escapeHtml(p.title) + '</div>' : '') +
          '<div class="mem-entry-text">' + escapeHtml(bodyText) + '</div>' +
          '<div class="mem-entry-foot">' +
            '<span>' + escapeHtml(paused ? "已暂停沿用" : scopeLabel) + '</span>' +
            '<div style="display:inline-flex;gap:5px">' +
              '<button type="button" class="btn-mini" data-pause-pref="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>' + (paused ? '恢复' : '暂停') + '</button>' +
              '<button type="button" class="btn-mini" data-revoke-pref="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>撤回</button>' +
            '</div>' +
          '</div>' +
        '</div>';
      }).join("") +
      workItems.map(function (m) {
        return '<div class="mem-entry" data-open-mem-peek="' + escapeHtml(m.id) + '">' +
          '<div class="mem-entry-text">' + escapeHtml(m.text) + '</div>' +
          '<div class="mem-entry-foot"><span>' + escapeHtml(m.label) + '</span><span>点开看原文</span></div>' +
        '</div>';
      }).join("") +
      ((prefEntries.length + workItems.length === 0)
        ? '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 0">暂无长期偏好，点右上「记一条长期偏好」即可同步给所有接入的 AI。</div>'
        : '') +
    '</section>';

  var ephemHtml =
    '<section class="mem-cabin is-ephemeral">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + hourSvg + '<span>单次临时事实</span></div>' +
        '<span class="pill-chip">' + ephemItems.length + ' 条</span>' +
      '</div>' +
      '<div class="mem-cabin-desc">仅当前阶段或单次项目事实，物理隔离不带偏你的长期习惯，可一键标过时。</div>' +
      (ephemItems.length > 0
        ? ephemItems.map(function (m) {
            var busy = Boolean(state.markingStaleIds[m.id]);
            return '<div class="mem-entry" data-open-mem-peek="' + escapeHtml(m.id) + '">' +
              '<div class="mem-entry-text">' + escapeHtml(m.text) + '</div>' +
              '<div class="mem-entry-foot">' +
                '<span>' + escapeHtml(m.label) + '</span>' +
                '<button type="button" class="btn-mini" data-mark-mem-stale="' + escapeHtml(m.id) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '处理中' : '标已过时') + '</button>' +
              '</div>' +
            '</div>';
          }).join("")
        : '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 0">暂无单次临时事实条目。</div>') +
    '</section>';

  box.innerHTML = canonHtml + longHtml + ephemHtml;
  if (typeof syncMemSyncDirPickerVisibility === "function") syncMemSyncDirPickerVisibility();
}

/* ===== View 6: Snapshots & Open Extension Slots ===== */
function renderDetectedEcosystemsBannerHtml() {
  var ecos = Array.isArray(state.detectedEcosystems) ? state.detectedEcosystems : [];
  var unmounted = ecos.filter(function (eco) { return eco && !eco.mounted; });
  if (!unmounted.length) return "";
  return unmounted.map(function (eco) {
    var isChem = String(eco.pluginId || eco.id || "").toLowerCase().indexOf("chemsmith") >= 0;
    var headline = isChem
      ? "已检测到 ChemSmith 原生画板 · 一键完整承载（不重造轮子）"
      : ("已检测到原生生态：" + String(eco.name || eco.id) + " · 一键完整承载");
    return '<div class="eco-highlight-banner">' +
      '<div style="min-width:0;flex:1">' +
        '<div style="font-size:13px;font-weight:600;color:var(--exo-brand-accent-ink)">' + escapeHtml(sanitizePlainCopy(headline)) + '</div>' +
        '<div style="font-size:12px;color:var(--exo-ink-secondary);margin-top:2px">' + escapeHtml(sanitizePlainCopy(eco.description || "原样承载专业原生界面，同时支持群聊、历史版本备份与手机推送。")) + '</div>' +
      '</div>' +
      '<button type="button" class="btn-mini primary" data-mount-ecosystem="' + escapeHtml(eco.id) + '">一键完整承载</button>' +
    '</div>';
  }).join("");
}

var MATURITY_HUMAN_OVERRIDES = {
  "verification.independent_gate": {
    title: "交付、独立验收与人工确认分离",
    honestScope: "拦截开发者自行标记通过、成品无法打开误入验收，以及无新进展的重复返工。"
  },
  "cross_harness.session_relay": {
    title: "跨软件在线会话与定向沟通",
    honestScope: "统一查看电脑上多款 AI 软件的活跃会话并定向发信；投递与对方签收分别如实记录。"
  },
  "cortex.memory_and_preferences": {
    title: "本地纯文本记忆与偏好分区",
    honestScope: "个人底色、长期偏好与单次项目记录清晰分区，支持关键词查找、随时暂停与撤回，也可按需扩展更强检索能力。"
  },
  "preview.builtin_viewer": {
    title: "内置基础效果预览（网页 / 图集 / 表格 / 图文文档）",
    honestScope: "提供单文件、网页原型与图集的基础预览；如有专业画板或自定义文件管理工具，可随时一键挂载并替代默认预览。"
  },
  "policy.schedule_and_cost_ledger": {
    title: "调度规则、专注免打扰与费用边界",
    honestScope: "支持本地规则管理、专注免打扰开关与不额外花钱红线；涉及费用未知的操作会主动提醒由你确认。"
  },
  "project.resume_and_overview": {
    title: "多项目状态同步与现场恢复",
    honestScope: "按项目独立保存方案、预览与历史版本，平时安静不打扰，需要时一键打开继续。"
  },
  "review.anti_echo_compare": {
    title: "多模型独立复核、分歧对比与防误覆盖",
    honestScope: "支持不同模型并发核查同一份材料，仅展示真实分歧与完整依据，并在写入关键文稿前防止覆盖你的手动修改。"
  },
  "handoff.pack_and_island": {
    title: "项目摘要复制与跨会话交接便笺",
    honestScope: "一键整理当前项目的改动摘要供外部 AI 接力，或向其他项目留交接便笺，不干扰对方正在编辑的文件。"
  },
  "remote.frp_bidirectional_e2ee": {
    title: "远程加密通道与手机电脑双向协同",
    honestScope: "采用全程端到端加密与本机访问校验，支持外出时用手机查看进展、确认选项或经数据线激活副屏。"
  },
  "extensions.open_slots": {
    title: "开放扩展与自定义面板挂载",
    honestScope: "支持将专业原生画板、本机网页工具或离线单文件页面挂载为主区标签、右侧卡片或协作工具，并可随时切回内置视图。"
  }
};

function renderVaultStage() {
  renderUndoPanel();
  var ecoEl = $("vaultDetectedEcosystems");
  var installedEl = $("extInstalledList");
  var matEl = $("maturityManifestList");
  var exts = Array.isArray(state.extensions) ? state.extensions : [];
  if ($("extCountBadge")) $("extCountBadge").textContent = exts.length + " 个已挂载";
  if (ecoEl) ecoEl.innerHTML = renderDetectedEcosystemsBannerHtml();

  if (installedEl) {
    if (exts.length === 0) {
      installedEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">尚未挂载外部扩展。填入本机服务地址或单文件页面路径即可接入主区工作标签或右侧面板。</div>';
    } else {
      var hostKindMap = { local_web: "本机网页", micro_html: "离线微页", mcp_app: "原生扩展" };
      var slotLabelMap = { view: "主区标签", panel_widget: "右侧卡片", organ: "群聊工具", tool: "工具" };
      installedEl.innerHTML = exts.map(function (ext) {
        var canStage = ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0);
        var hostLabel = hostKindMap[ext.hostKind] || "";
        var hostTag = hostLabel ? (' <span class="pill-chip">' + escapeHtml(hostLabel) + '</span>') : '';
        return '<div class="timeline-row">' +
          '<div class="timeline-info">' +
            '<div class="timeline-title">' + escapeHtml(sanitizePlainCopy(ext.name || ext.id)) + ' <span class="pill-chip tool">' + escapeHtml(slotLabelMap[ext.slot] || "扩展") + '</span>' + hostTag + (ext.replacesDefaultView || ext.replaces ? ' <span class="pill-chip ok">替代默认预览</span>' : '') + '</div>' +
            '<div class="timeline-meta">' + escapeHtml(sanitizePlainCopy(ext.description || ext.url || ext.htmlPath || ext.endpoint || "")) + '</div>' +
          '</div>' +
          '<div class="timeline-actions">' +
            (canStage ? '<button type="button" class="btn-mini" data-open-ext-stage="' + escapeHtml(ext.id) + '">打开</button>' : '') +
            (ext.slot === "view" && ext.url ? '<button type="button" class="btn-mini" data-switch-ext-view="' + escapeHtml(ext.id) + '">在预览中打开</button>' : '') +
            '<button type="button" class="btn-mini" data-unregister-ext="' + escapeHtml(ext.id) + '">卸载</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }
  }

  if (matEl) {
    var list = (Array.isArray(state.builtinCapabilities) ? state.builtinCapabilities : []).filter(Boolean);
    if (list.length === 0) {
      matEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">正在读取内置能力说明…</div>';
    } else {
      matEl.innerHTML = list.map(function (cap) {
        var isProd = cap.maturity === "verified_production";
        var override = MATURITY_HUMAN_OVERRIDES[cap.id] || null;
        var titleText = override ? override.title : sanitizePlainCopy(cap.title || cap.id);
        var descText = override ? override.honestScope : sanitizePlainCopy(cap.honestScope || "");
        return '<div class="maturity-row">' +
          '<div class="maturity-head">' +
            '<span class="maturity-title">' + escapeHtml(titleText) + '</span>' +
            '<span class="pill-chip ' + (isProd ? 'ok' : 'amber') + '">' + (isProd ? '稳用核心' : '基础版本 · 可替换') + '</span>' +
          '</div>' +
          '<div class="maturity-desc">' + escapeHtml(descText) + '</div>' +
        '</div>';
      }).join("");
    }
  }
}

/* ===== View 6.5: Local Software & Extensions Inventory (/api/exoskeleton/assets) ===== */
function formatProjectStackLabel(rawStack) {
  var s = String(rawStack || "").trim();
  var lower = s.toLowerCase();
  if (!lower) return "本机项目";
  if (lower === "python" || lower === "py") return "科研脚本与工具项目";
  if (lower === "node" || lower === "nodejs" || lower === "node-ts" || lower === "javascript" || lower === "typescript") return "桌面与网页服务项目";
  if (lower === "android-gradle" || lower === "android") return "安卓应用项目";
  if (lower === "docs-or-other" || lower === "docs" || lower === "other" || lower === "unknown") return "文档与综合项目";
  if (lower === "rust" || lower === "cargo") return "系统工具项目";
  if (lower === "go" || lower === "golang") return "后端服务项目";
  if (lower === "java" || lower === "gradle" || lower === "maven") return "跨平台服务项目";
  if (lower === "electron" || lower === "desktop") return "桌面应用项目";
  return sanitizePlainCopy(s);
}

function normalizeLocalAiScanItems(scanData) {
  var presets = [
    { id: "antigravity", name: "Antigravity" },
    { id: "codex", name: "Codex" },
    { id: "dsh", name: "DSH" },
    { id: "cursor", name: "Cursor" },
    { id: "claude-code", name: "Claude Code" }
  ];
  var rawList = [];
  if (scanData && Array.isArray(scanData.detected)) rawList = scanData.detected;
  else if (scanData && Array.isArray(scanData.clients)) rawList = scanData.clients;
  else if (scanData && Array.isArray(scanData.items)) rawList = scanData.items;
  else if (scanData && Array.isArray(scanData.ais)) rawList = scanData.ais;

  var liveHostSet = {};
  var unifiedHosts = getUnifiedHostsList();
  for (var hi = 0; hi < unifiedHosts.length; hi += 1) {
    if (unifiedHosts[hi] && unifiedHosts[hi].online && !unifiedHosts[hi].isMobile && unifiedHosts[hi].hostId) {
      liveHostSet[String(unifiedHosts[hi].hostId).toLowerCase()] = true;
    }
  }

  var byId = {};
  var ordered = [];
  for (var i = 0; i < rawList.length; i += 1) {
    var it = rawList[i];
    if (!it || !it.id) continue;
    var cid = String(it.id).trim().toLowerCase();
    var isLive = Boolean(it.live || liveHostSet[cid]);
    var isInstalled = Boolean(it.installed || it.pluginInstalled || it.configured || isLive);
    var rec = {
      id: cid,
      name: sanitizePlainCopy(it.name || it.displayName || friendlyHostName(cid, cid)),
      detected: it.detected !== false,
      installed: isInstalled,
      live: isLive,
      canAutoConnect: it.canAutoConnect !== false,
      needsRestart: Boolean(it.needsRestart || (isInstalled && !isLive)),
      summary: sanitizePlainCopy(it.summary || it.statusText || "")
    };
    byId[cid] = rec;
    ordered.push(rec);
  }

  for (var pi = 0; pi < presets.length; pi += 1) {
    var p = presets[pi];
    if (!byId[p.id]) {
      var pLive = Boolean(liveHostSet[p.id]);
      var pRec = {
        id: p.id,
        name: p.name,
        detected: pLive,
        installed: pLive,
        live: pLive,
        canAutoConnect: true,
        needsRestart: false,
        summary: ""
      };
      byId[p.id] = pRec;
      ordered.push(pRec);
    }
  }

  return ordered;
}

function renderLocalAiDiscoveryCardHtml() {
  var scanData = state.localAiScanResult || state.desktopDiscovery || null;
  var items = normalizeLocalAiScanItems(scanData);
  var scanning = Boolean(state.localAiScanning);
  var connectingId = String(state.localAiConnectingId || "");
  var canPickDir = typeof hasDesktopPickDirectory === "function" && hasDesktopPickDirectory();

  var primaryUsed = 0;
  var rowsHtml = items.map(function (it) {
    var busy = Boolean(connectingId && connectingId === it.id);
    var statusLabel = it.live
      ? "已在线连通"
      : (it.installed
        ? "已接入 · 重启软件生效"
        : (it.detected ? "已检测到 · 未接入" : "未自动检测到"));
    var statusCls = it.live ? "ok" : (it.installed ? "amber" : "");
    var desc = it.summary || (
      it.live
        ? "已与本机外骨骼连通，可随时跨软件协作。"
        : (it.installed
          ? "外骨骼连接配置已写入（原有配置已备份），重启或刷新该软件即可上线。"
          : (it.detected
            ? "已检测到本机安装，写入前自动备份原配置，点击即可一键接入。"
            : "暂未在默认目录搜到，如已安装到自定义位置可在下方选择目录接入。"))
    );
    var btnHtml = "";
    if (it.live) {
      btnHtml = '<button type="button" class="btn-mini" data-open-host-peek="' + escapeHtml(it.id) + '">直连会话</button>';
    } else if (it.installed) {
      btnHtml = '<button type="button" class="btn-mini" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : '重新写入') + '</button>';
    } else if (it.detected && it.canAutoConnect) {
      var cls = primaryUsed === 0 ? "btn-mini primary" : "btn-mini";
      primaryUsed += 1;
      btnHtml = '<button type="button" class="' + cls + '" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : ('一键接入 ' + escapeHtml(it.name))) + '</button>';
    } else {
      btnHtml = '<button type="button" class="btn-mini" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : '尝试接入') + '</button>';
    }
    return '<article class="asset-card">' +
      '<div class="asset-head">' +
        '<strong style="font-size:13.5px;color:var(--exo-ink-primary)">' + escapeHtml(it.name) + '</strong>' +
        '<span class="pill-chip ' + statusCls + '">' + escapeHtml(statusLabel) + '</span>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(desc) + '</div>' +
      '<div style="display:flex;gap:6px;margin-top:2px;flex-wrap:wrap">' + btnHtml + '</div>' +
    '</article>';
  }).join("");

  var customDirValue = state.localAppsCustomDirDraft || "";
  var customHostValue = state.localAppsCustomDirHost || "";
  var hostChoices = [
    { id: "antigravity", label: "Antigravity" },
    { id: "codex", label: "Codex" },
    { id: "dsh", label: "DSH" },
    { id: "cursor", label: "Cursor" },
    { id: "claude-code", label: "Claude Code" }
  ];
  var hostOptionsHtml = '<option value="">选择 AI 软件</option>' + hostChoices.map(function (c) {
    return '<option value="' + escapeHtml(c.id) + '"' + (customHostValue === c.id ? ' selected' : '') + '>' + escapeHtml(c.label) + '</option>';
  }).join("");

  return '<div class="panel-card" id="localAppsAiDiscoveryCard">' +
    '<div class="section-head">' +
      '<div>' +
        '<div class="section-title" style="font-size:14px">检测并一键接入本机 AI（Antigravity / Codex / DSH / Cursor / Claude Code）</div>' +
        '<div class="section-sub">已接通 1 款 AI 后也能随时在此继续接入更多本机 AI，写入前自动备份原配置。</div>' +
      '</div>' +
      '<button type="button" class="btn-mini primary" id="localAppsAiScanBtn" data-local-ai-scan="1"' + (scanning ? ' disabled' : '') + '>' + (scanning ? '扫描中…' : '扫描本机 AI') + '</button>' +
    '</div>' +
    '<div class="assets-grid">' + rowsHtml + '</div>' +
    '<details style="margin-top:4px;font-size:12px;color:var(--exo-ink-secondary)">' +
      '<summary style="cursor:pointer;user-select:none">软件装在自定义位置？手动选择软件目录接入</summary>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px;align-items:center">' +
        '<select class="exo-select" id="localAppsCustomDirHost" aria-label="选择 AI 软件">' + hostOptionsHtml + '</select>' +
        '<input type="text" class="exo-input" id="localAppsCustomDirInput" style="flex:1;min-width:200px" value="' + escapeHtml(customDirValue) + '" placeholder="填写或选择该 AI 软件的安装或配置目录" autocomplete="off" />' +
        (canPickDir ? '<button type="button" class="btn-mini" id="pickLocalAppsCustomDirBtn" data-pick-dir-for="localAppsCustomDirInput" data-pick-title="选择 AI 软件目录">选择文件夹</button>' : '') +
        '<button type="button" class="btn-mini" id="localAppsConnectCustomBtn" data-local-ai-connect-custom="1"' + (connectingId ? ' disabled' : '') + '>接入该目录</button>' +
      '</div>' +
    '</details>' +
  '</div>';
}

function renderLocalAppsStage() {
  var box = $("localAppsContent");
  if (!box) return;
  if (!state.localAiScanResult && !state.localAiScanning && !state.localAiAutoScannedOnce && typeof scanLocalAiDiscovery === "function") {
    state.localAiAutoScannedOnce = true;
    setTimeout(function () { scanLocalAiDiscovery(false); }, 0);
  }
  if ($("localAppsCustomDirInput")) state.localAppsCustomDirDraft = $("localAppsCustomDirInput").value;
  if ($("localAppsCustomDirHost")) state.localAppsCustomDirHost = $("localAppsCustomDirHost").value;
  var assets = state.localAssets || null;
  var hosts = getUnifiedHostsList();
  var harnesses = (assets && Array.isArray(assets.harnesses)) ? assets.harnesses : [];
  var projects = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.projects)) ? assets.projectsAndPlugins.projects : [];
  var plugins = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.installedPlugins)) ? assets.projectsAndPlugins.installedPlugins : [];
  var drifts = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.driftedPlugins)) ? assets.projectsAndPlugins.driftedPlugins : [];

  var swCardsHtml = harnesses.length > 0
    ? harnesses.map(function (h) {
        var id = String(h.id || "").toLowerCase();
        var label = friendlyHostName(id, h.displayName || h.name || id);
        var facts = (h.dimensions && h.dimensions.installAndLiveness && h.dimensions.installAndLiveness.facts) || {};
        var isBrowser = id === "browser-cdp" || id === "browser" || id === "web-ai" || id === "webai";
        var isMobile = id === "shellmind" || id === "shellmind-mobile" || id === "mobile";
        var live = false;
        var installed = false;
        var statusText = "未连接";
        var statusCls = "";
        var descText = "";

        if (isBrowser) {
          live = Boolean(
            facts.cdpReachable
            || (state.webAiStatus && state.webAiStatus.cdp && (state.webAiStatus.cdp.connected || state.webAiStatus.cdp.reachable))
            || (state.webAiStatus && Number(state.webAiStatus.readyCount || 0) > 0)
          );
          installed = Boolean(facts.edgeInstalled || facts.chromeInstalled || facts.running || live);
          statusText = live ? "已连接" : "未连接";
          statusCls = live ? "ok" : "";
          descText = live
            ? "已连通本机可见浏览器，可直接复用已登录的网页版 AI。"
            : (installed ? "已检测到本机浏览器，点击下方「连接网页 AI」即可接入已登录的网页版 AI。" : "暂未检测到本机 Edge 或 Chrome 浏览器。");
        } else if (isMobile) {
          live = Boolean(facts.mobileOnline || isMobileOnline());
          installed = Boolean(facts.sourceRepoDetected || facts.frpConfigured || live);
          statusText = live ? "手机已连接" : "未连接";
          statusCls = live ? "ok" : "";
          descText = live
            ? "手机 ShellMind 已在线连通，可随时同步查看进展与确认。"
            : "手机通过局域网、数据线或远程中转扫码配对后即可在线连通。";
        } else {
          live = Boolean(facts.running || facts.shellConnected || h.overallStatus === "verified_live");
          installed = Boolean(facts.installed || facts.sourceRepoDetected || live);
          statusText = live ? "在线" : (installed ? "已安装 · 未运行" : "未连接");
          statusCls = live ? "ok" : (installed ? "amber" : "");
          var dimSum = h.dimensions && h.dimensions.installAndLiveness && h.dimensions.installAndLiveness.summary;
          var rawSum = String(dimSum || h.summary || "").trim();
          var looksTechnical = /\b(?:proc:|CDP|ADB=|frpc|sourceRepo|127\.0\.0\.1|HTTP\s+\d|CUA=|CLI)\b|=true|=false|进程=|二进制=|外壳在线=/i.test(rawSum);
          descText = (rawSum && !looksTechnical)
            ? sanitizePlainCopy(rawSum)
            : (live ? "本机运行中，可随时协同。" : (installed ? "已检测到本机安装，启动软件后即可自动连通。" : "暂未检测到本机安装。"));
        }

        var actBtn = isMobile
          ? '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机</button>'
          : (isBrowser
            ? '<button type="button" class="btn-mini" data-open-modal="webAiModal">连接网页 AI</button>'
            : '<button type="button" class="btn-mini" data-open-host-peek="' + escapeHtml(id) + '">打开</button>');
        return '<article class="asset-card">' +
          '<div class="asset-head">' +
            '<strong style="font-size:13.5px;color:var(--exo-ink-primary)">' + escapeHtml(label) + '</strong>' +
            '<span class="pill-chip ' + statusCls + '">' + escapeHtml(statusText) + '</span>' +
          '</div>' +
          '<div style="font-size:12px;color:var(--exo-ink-secondary)">' + escapeHtml(descText) + '</div>' +
          '<div style="display:flex;gap:6px;margin-top:2px">' + actBtn + '</div>' +
        '</article>';
      }).join("")
    : hosts.map(function (h) {
        var stLabel = h.online ? (h.isMobile ? "手机已连接" : "在线") : "未连接";
        var actAttr = h.isMobile ? 'data-open-modal="pairModal"' : (h.isWebAi ? 'data-open-modal="webAiModal"' : ('data-open-host-peek="' + escapeHtml(h.hostId) + '"'));
        return '<article class="asset-card">' +
          '<div class="asset-head">' +
            '<strong style="font-size:13.5px;color:var(--exo-ink-primary)">' + escapeHtml(h.label) + '</strong>' +
            '<span class="pill-chip ' + (h.online ? 'ok' : '') + '">' + escapeHtml(stLabel) + '</span>' +
          '</div>' +
          '<div style="display:flex;gap:6px;margin-top:2px"><button type="button" class="btn-mini" ' + actAttr + '>打开</button></div>' +
        '</article>';
      }).join("");

  var projHtml = projects.length > 0
    ? '<div class="assets-grid">' + projects.slice(0, 12).map(function (p) {
        return '<article class="asset-card">' +
          '<div class="asset-head">' +
            '<strong style="font-size:13px">' + escapeHtml(sanitizePlainCopy(p.name || p.id || "项目")) + '</strong>' +
            (p.version ? '<span class="pill-chip">v' + escapeHtml(p.version) + '</span>' : '') +
          '</div>' +
          '<div style="font-size:12px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatProjectStackLabel(p.stack || "")) + '</div>' +
        '</article>';
      }).join("") + '</div>'
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">点击右上「重新检测」刷新本机项目列表。</div>';

  var plugHtml = plugins.length > 0
    ? '<div class="assets-grid">' + plugins.slice(0, 12).map(function (pl) {
        var plId = String(pl.id || pl.name || "").toLowerCase();
        var driftRec = drifts.find(function (d) { return d && String(d.pluginId || "").toLowerCase() === plId; }) || null;
        var vd = pl.versionDrift || null;
        var hasDrift = Boolean(driftRec || (vd && vd.hasDrift));
        var instVer = (driftRec && driftRec.installedVersion) || (vd && vd.installedVersion) || pl.version || "";
        var srcVer = (driftRec && driftRec.sourceVersion) || (vd && vd.sourceVersion) || (pl.sourceTruth && pl.sourceTruth.sourceVersion) || "";
        var verMeta = hasDrift && instVer && srcVer
          ? ("已装 " + instVer + " · 最新源码 " + srcVer)
          : (instVer ? ("已装版本 " + instVer) : "本机已装扩展");
        return '<article class="asset-card">' +
          '<div class="asset-head">' +
            '<strong style="font-size:13px">' + escapeHtml(sanitizePlainCopy(pl.displayName || pl.name || pl.id || "扩展")) + '</strong>' +
            '<span class="pill-chip ' + (hasDrift ? 'amber' : 'ok') + '">' + (hasDrift ? '有新版源码' : '已安装') + '</span>' +
          '</div>' +
          '<div style="font-size:12px;color:' + (hasDrift ? 'var(--exo-amber)' : 'var(--exo-ink-tertiary)') + '">' + escapeHtml(verMeta) + '</div>' +
        '</article>';
      }).join("") + '</div>'
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂未检测到已装扩展，可前往「历史版本与扩展」按需挂载。</div>';

  box.innerHTML =
    '<div class="section-head">' +
      '<div>' +
        '<div class="section-title">' +
          '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>' +
          '<span>本机软件</span>' +
        '</div>' +
        '<div class="section-sub">如实展示本机已安装的 AI 软件、项目与扩展状态，不虚报在线绿灯。</div>' +
      '</div>' +
      '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-open-modal="webAiModal">连接网页版 AI</button>' +
        '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机</button>' +
        '<button type="button" class="btn-mini primary" id="refreshLocalAssetsBtn"' + (state.assetsRefreshing ? ' disabled' : '') + '>' + (state.assetsRefreshing ? '检测中…' : '重新检测') + '</button>' +
      '</div>' +
    '</div>' +
    renderLocalAiDiscoveryCardHtml() +
    '<div class="panel-card">' +
      '<div class="section-title" style="font-size:14px">已连接与已安装的 AI 软件</div>' +
      '<div class="assets-grid">' + swCardsHtml + '</div>' +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="section-head">' +
        '<div class="section-title" style="font-size:14px">本机扩展清点</div>' +
        '<button type="button" class="btn-mini" data-jump-view="vault">管理扩展</button>' +
      '</div>' +
      plugHtml +
    '</div>' +
    '<div class="panel-card">' +
      '<div class="section-title" style="font-size:14px">检测到的本机项目</div>' +
      projHtml +
    '</div>';
}

/* ===== View 7: Narrow Sidecar More Hub (5th Tab in 420px mode) ===== */
function renderConnectHub() {
  var box = $("connectHubBox");
  if (!box) return;
  var hosts = getUnifiedHostsList();
  box.innerHTML =
    '<div class="section-head">' +
      '<div class="section-title">' +
        '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="回到全部项目">&#8592; 返回</button>' +
        '<span>更多</span>' +
      '</div>' +
      '<button type="button" class="btn-mini wide-popout-hint" data-open-wide="home">&#8599; 宽屏打开</button>' +
    '</div>' +
    '<div class="panel-card">' +
      '<div style="font-size:13px;font-weight:560">工作模块</div>' +
      '<div style="display:flex;gap:7px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-jump-view="memory">记忆与偏好</button>' +
        '<button type="button" class="btn-mini" data-jump-view="vault">历史版本</button>' +
        '<button type="button" class="btn-mini" data-jump-view="local_apps">本机软件</button>' +
        (hasActiveCollabActivity() ? '<button type="button" class="btn-mini" data-jump-view="collab">任务进度</button>' : '') +
        '<button type="button" class="btn-mini" data-open-modal="catalogModal">全部功能</button>' +
        '<button type="button" class="btn-mini" data-open-modal="webAiModal">连接网页 AI</button>' +
      '</div>' +
    '</div>' +
    '<div class="panel-card">' +
      '<div style="font-size:13px;font-weight:560">已连接 AI 与设备</div>' +
      hosts.map(function (h) {
        var actionAttr = h.isMobile ? 'data-open-modal="pairModal"' : (h.isWebAi ? 'data-open-modal="webAiModal"' : ('data-open-host-peek="' + escapeHtml(h.hostId) + '"'));
        return '<div class="timeline-row">' +
          '<div class="timeline-info">' +
            '<div class="timeline-title">' + escapeHtml(h.label) + '</div>' +
            '<div class="timeline-meta">' + (h.online ? (h.isMobile ? '手机已连接' : (h.sessionCount > 0 ? (h.sessionCount + ' 个活动会话') : '在线')) : '未连接') + '</div>' +
          '</div>' +
          '<button type="button" class="btn-mini" ' + actionAttr + '>' + (h.isMobile ? '连接' : '打开') + '</button>' +
        '</div>';
      }).join("") +
    '</div>' +
    '<div class="panel-card">' +
      '<div style="font-size:13px;font-weight:560">工具与设置</div>' +
      '<div style="display:flex;gap:7px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" id="connectOpenVitalsBtn">本地状态诊断</button>' +
        '<button type="button" class="btn-mini" id="connectOpenKitsBtn" data-open-kits="1">离线教具</button>' +
        '<button type="button" class="btn-mini" id="connectOpenSettingsBtn">设置</button>' +
      '</div>' +
    '</div>';
}

/* ===== Right On-Demand Side Peek (Session Relay / Memory Detail / Vitals Monitor) ===== */
function renderSidePeek() {
  var peek = $("sidePeek");
  var titleEl = $("peekTitle");
  var bodyEl = $("peekBody");
  if (!peek || !titleEl || !bodyEl) return;

  if (!state.peekMode) {
    peek.classList.add("closed");
    return;
  }
  peek.classList.remove("closed");

  if (state.peekMode === "session") {
    if (!state.peekDraft || typeof state.peekDraft !== "object") state.peekDraft = {};
    var hostId = state.peekHostId || "auto";
    var hostObj = getUnifiedHostsList().find(function (h) { return h.hostId === hostId; }) || null;
    var hostTitle = hostObj ? hostObj.label : friendlyHostName(hostId, hostId);
    titleEl.textContent = "直连会话 · " + hostTitle;
    var activePeekEl = document.activeElement;
    if (activePeekEl && (activePeekEl.id === "peekMsgInput" || activePeekEl.id === "peekHandoffTitle") && bodyEl.contains(activePeekEl)) {
      return;
    }
    var sessions = (hostObj && Array.isArray(hostObj.sessions)) ? hostObj.sessions : [];
    var models = (hostObj && Array.isArray(hostObj.models)) ? hostObj.models : [];
    var mode = state.peekRelayMode || "direct";
    var issue = state.peekDraft.issue;

    var sessOptions = '<option value="__new__">' + (mode === "direct" ? "新建会话" : "项目便笺（不点名）") + '</option>' + sessions.map(function (s) {
      var sid = String(s.sessionId || s.id || "");
      var sel = sid === state.selectedSessionId ? ' selected' : '';
      var displayTitle = sanitizeSessionDisplayTitle(s.title || s.name || "", hostId, s);
      return '<option value="' + escapeHtml(sid) + '"' + sel + '>' + escapeHtml(displayTitle || (hostTitle + " · 活跃会话")) + '</option>';
    }).join("");

    var modelOptions = '<option value="">默认模型</option>' + models.map(function (m) {
      var val = typeof m === "string" ? m : ((m.provider ? (m.provider + "::") : "") + (m.id || m.model || m.name || ""));
      var lbl = typeof m === "string" ? m : (m.label || m.name || m.id || val);
      return '<option value="' + escapeHtml(val) + '"' + (val === state.selectedModelId ? ' selected' : '') + '>' + escapeHtml(lbl) + '</option>';
    }).join("");

    var repliesHtml = (state.hostReplies || []).filter(function (r) {
      return r.workspaceDir === getTargetWorkspaceDir() && (hostId === "auto" || r.hostId === hostId) &&
        (r.selectedSessionId === state.selectedSessionId || r.returnedId === state.selectedSessionId);
    }).slice(0, 5).map(function (r) {
      return '<div class="relay-msg-card">' +
        '<div class="relay-msg-meta"><span>' + escapeHtml(friendlyHostName(r.hostId, r.hostName)) + '</span><span>' + escapeHtml(r.status) + ' · ' + escapeHtml(formatTime(r.at)) + '</span></div>' +
        '<div style="font-size:12px;color:var(--exo-ink-tertiary)">我：' + escapeHtml(r.text) + '</div>' +
        (r.reply ? '<div style="color:var(--exo-ink-primary);white-space:pre-wrap">答复：' + escapeHtml(sanitizePlainCopy(r.reply)) + '</div>' : '') +
        (r.reference ? '<div style="overflow-wrap:anywhere;font-size:12px;color:var(--exo-ink-secondary)">' + escapeHtml(r.reference) + '</div>' : '') +
        buildMemoryRefsHtml(r.memoryRefs) +
      '</div>';
    }).join("");

    var compareBackBanner = state.compareReturnId
      ? '<div class="compare-return-banner">' +
          '<span>正从双模型分歧拍板台直钻原会话追问</span>' +
          '<button type="button" class="btn-mini primary" data-return-compare="' + escapeHtml(state.compareReturnId) + '">&#8592; 回到分歧拍板</button>' +
        '</div>'
      : '';

    bodyEl.innerHTML =
      compareBackBanner +
      '<div class="peek-seg">' +
        '<button type="button" class="peek-seg-btn' + (mode === "direct" ? ' is-active' : '') + '" data-peek-relay-mode="direct">发消息拿回复</button>' +
        '<button type="button" class="peek-seg-btn' + (mode === "handoff" ? ' is-active' : '') + '" data-peek-relay-mode="handoff">递交接便笺</button>' +
      '</div>' +
      '<label class="field-label">目标会话<select class="exo-select" id="peekSessionSelect">' + sessOptions + '</select></label>' +
      (mode === "direct"
        ? (models.length > 0 || state.selectedModelId ? '<label class="field-label">可选指定模型<select class="exo-select" id="peekModelSelect">' + modelOptions + '</select></label>' : '')
        : '<div style="font-size:12px;color:var(--exo-ink-secondary)">仅向目标工作区投递非侵入式交接便笺，绝不修改对方正在编辑的文件。</div>' +
          '<label class="field-label">便笺标题<input type="text" class="exo-input" id="peekHandoffTitle" placeholder="例如：接口契约同步" autocomplete="off" /></label>') +
      '<label class="field-label">' + (mode === "direct" ? "消息内容" : "交接内容") +
        '<textarea class="exo-textarea" id="peekMsgInput" rows="4" placeholder="' + (mode === "direct" ? "输入要转达给对方 AI 的内容…" : "写清结论、关键文件或需对方接力的事项…") + '"></textarea>' +
      '</label>' +
      '<div style="display:flex;justify-content:flex-end;gap:8px">' +
        '<button type="button" class="btn-primary" id="peekSendBtn"' + (state.hostSending ? ' disabled' : '') + '>' + (state.hostSending ? '发送中…' : (mode === "direct" ? '发送消息' : '递交便笺')) + '</button>' +
      '</div>' +
      (issue && issue.mode === mode && issue.sessionId === state.selectedSessionId
        ? '<div role="status" id="peekReceiptIssue" style="overflow-wrap:anywhere;font-size:12px;line-height:1.6;color:var(--exo-ink-secondary)">' +
          escapeHtml(issue.summary) + '</div>' : '') +
      (repliesHtml ? '<div style="display:flex;flex-direction:column;gap:8px;padding-top:8px;border-top:1px solid var(--exo-border-hairline)"><div style="font-size:12px;font-weight:560;color:var(--exo-ink-tertiary)">最近往来回执</div>' + repliesHtml + '</div>' : '');
    var draft = (state.peekDraft && typeof state.peekDraft === "object") ? state.peekDraft : (state.peekDraft = loadPeekDraftFor(hostId, state.selectedSessionId));
    var msg = $("peekMsgInput"), title = $("peekHandoffTitle");
    function savePeekDraft() {
      savePeekDraftFor(hostId, state.selectedSessionId, draft);
    }
    msg.value = draft[mode] || "";
    msg.oninput = function () { draft[mode] = msg.value; savePeekDraft(); };
    if (title) {
      title.value = draft.title || "";
      title.oninput = function () { draft.title = title.value; savePeekDraft(); };
    }
    function bindChoice(sel, key) {
      if (!sel) return;
      if (state[key] && sel.value !== state[key]) {
        var gone = new Option("上次选择已失效，请重选", state[key], false, true);
        gone.disabled = true;
        sel.add(gone);
        gone.selected = true;
      }
      sel.onchange = function () {
        state[key] = sel.value;
        if (key === "selectedSessionId") {
          state.peekDraft = loadPeekDraftFor(hostId, state.selectedSessionId);
          renderSidePeek();
        }
      };
    }
    bindChoice($("peekSessionSelect"), "selectedSessionId");
    bindChoice($("peekModelSelect"), "selectedModelId");
    return;
  }

  if (state.peekMode === "memory") {
    var mem = findMemoryById(state.peekMemoryId);
    titleEl.textContent = mem ? ("记忆详情 · " + mem.label) : "记忆详情";
    if (!mem) {
      bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">未找到该记忆条目。</div>';
      return;
    }
    var busy = Boolean(state.markingStaleIds[mem.id]);
    bodyEl.innerHTML =
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span class="pill-chip ' + (mem.protected ? 'amber' : 'ok') + '">' + escapeHtml(mem.protected ? "只读底色" : mem.label) + '</span>' +
        (mem.stale ? '<span class="pill-chip">已过时</span>' : '') +
      '</div>' +
      '<div style="font-size:14px;font-weight:560">' + escapeHtml(mem.title) + '</div>' +
      '<div style="padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:13px;line-height:1.65;white-space:pre-wrap">' + escapeHtml(mem.text) + '</div>' +
      '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">纯文本相对位置</span><span class="exo-mono" style="font-size:11.5px;word-break:break-all">' + escapeHtml(mem.source || "本地纯文本") + '</span></div>' +
      '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">最近更新</span><span class="exo-num" style="font-size:12px">' + escapeHtml(mem.updatedAt ? formatTime(mem.updatedAt) : "已同步") + '</span></div>' +
      (!mem.protected && !mem.stale
        ? '<div style="display:flex;justify-content:flex-end;margin-top:4px"><button type="button" class="btn-secondary" data-mark-mem-stale="' + escapeHtml(mem.id) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '处理中…' : '标记为已过时') + '</button></div>'
        : '');
    return;
  }

  if (state.peekMode === "vitals") {
    titleEl.textContent = "本地中枢状态诊断";
    var v = state.vitals || {};
    var lat = v.latencySummary || {};
    var hist = Array.isArray(v.latencyHistory) ? v.latencyHistory : [];
    var tok = v.tokenStats || {};
    var events = Array.isArray(v.recentEvents) ? v.recentEvents : [];
    var sparkPath = buildSparklineSvgPath(hist);

    var evHtml = events.length > 0
      ? events.slice(0, 12).map(function (ev) {
          return '<div style="padding:6px 0;border-bottom:1px solid var(--exo-border-hairline);font-size:12px">' +
            '<div style="display:flex;justify-content:space-between;gap:8px"><span style="font-weight:520">' + escapeHtml(sanitizePlainCopy(ev.title || "事件")) + '</span><span class="exo-num" style="color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(ev.at)) + '</span></div>' +
            (ev.detail ? '<div style="color:var(--exo-ink-tertiary);font-size:11.5px">' + escapeHtml(sanitizePlainCopy(ev.detail)) + '</div>' : '') +
          '</div>';
        }).join("")
      : '<div style="font-size:12px;color:var(--exo-ink-tertiary)">暂无近期事件。</div>';

    bodyEl.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between">' +
        '<span class="pill-chip ' + (v.status === "degraded" ? 'alert' : 'ok') + '">' + escapeHtml(v.status === "active" ? "任务活跃中" : (v.status === "degraded" ? "链路受阻" : "平稳待命")) + '</span>' +
        '<button type="button" class="btn-mini" id="probeBtn">立即探测</button>' +
      '</div>' +
      '<div class="vitals-spark"><svg viewBox="0 0 320 44" preserveAspectRatio="none">' + sparkPath + '</svg></div>' +
      '<div style="display:flex;justify-content:space-between;font-size:11.5px;color:var(--exo-ink-tertiary)" class="exo-num">' +
        '<span>当前 ' + (typeof lat.currentMs === "number" ? (lat.currentMs + "ms") : "--") + '</span>' +
        '<span>均值 ' + (typeof lat.avgMs === "number" ? (lat.avgMs + "ms") : "--") + '</span>' +
        '<span>可用率 ' + (typeof lat.availabilityPct === "number" ? (lat.availabilityPct + "%") : "--") + '</span>' +
      '</div>' +
      '<div>' +
        '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">活跃任务</span><span class="exo-num">' + Number(v.activeTasksCount || 0) + ' 项</span></div>' +
        '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">内存与运行</span><span class="exo-num">' + (v.memoryMb ? (Math.round(v.memoryMb) + " MB") : "--") + ' · ' + formatUptime(v.uptimeSec) + '</span></div>' +
        '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">对话缓存省流</span><span class="exo-num">' + (tok.available ? (tok.cacheHitRate + "% · " + formatCompactNum(tok.todayTotalTokens) + " 字") : "等待客户端上报") + '</span></div>' +
        '<div class="vitals-kv adv-only"><span style="color:var(--exo-ink-tertiary)">本地监听端口</span><span class="exo-mono">127.0.0.1:' + escapeHtml(String(v.port || BOOT.port || "--")) + '</span></div>' +
      '</div>' +
      '<div><div style="font-size:12px;font-weight:560;color:var(--exo-ink-tertiary);margin-bottom:4px">近期状态记录</div>' + evHtml + '</div>';
  }
}

function buildSparklineSvgPath(hist) {
  if (!Array.isArray(hist) || hist.length === 0) {
    return '<line x1="0" y1="24" x2="320" y2="24" stroke="var(--exo-border-strong)" stroke-width="1.5" stroke-dasharray="4 4" />';
  }
  var maxMs = 10;
  for (var i = 0; i < hist.length; i += 1) {
    if (hist[i] && typeof hist[i].ms === "number" && hist[i].ms > maxMs) maxMs = hist[i].ms;
  }
  var pts = hist.map(function (h, idx) {
    var x = hist.length === 1 ? 312 : Math.round((idx / (hist.length - 1)) * 312) + 4;
    var y = 38 - Math.round((Math.max(0, Number(h.ms || 0)) / maxMs) * 30);
    return x + "," + y;
  });
  var d = "M" + pts.join(" L");
  return '<path d="' + d + '" fill="none" stroke="var(--exo-ok)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" />';
}

function formatUptime(sec) {
  var n = Number(sec);
  if (!isFinite(n) || n < 0) return "--";
  if (n < 60) return Math.round(n) + "秒";
  if (n < 3600) return Math.floor(n / 60) + "分钟";
  return Math.floor(n / 3600) + "小时";
}

function formatCompactNum(n) {
  var v = Number(n);
  if (!isFinite(v)) return "--";
  if (v >= 1000000) return (v / 1000000).toFixed(1) + "M";
  if (v >= 1000) return (v / 1000).toFixed(1) + "K";
  return String(Math.round(v));
}
