/* Exoskeleton Cockpit Client Views: Home Stage, Desktop Discovery Portal, Blueprint & Collab Stage */
/* ===== View 1: Live Home Stage (Quiet Strip + 3-Line Decision Cards + Concurrent Workspaces) ===== */
function getCurrentHomeGate() {
  var target = getTargetWorkspaceDir();
  var qs = (currentWorkspaceReady() && Array.isArray(state.wbState.questions))
    ? state.wbState.questions.filter(function (q) { return q && (!q.workspaceDir || sameWorkspace(q.workspaceDir, target)); })
    : [];
  return computeHomeDecisionGate({
    questions: qs,
    snoozedIds: state.snoozedIds,
    proposals: state.pendingProposals,
    handoffs: state.handoffInbox,
    reviewCompares: state.reviewCompares,
    policies: state.policies
  });
}

function formatCompactThoughtModelLabel(m) {
  if (!m || typeof m !== "object") return "默认助手";
  var hostId = String(m.host || "").trim();
  var hostLbl = friendlyHostName(hostId, hostId);
  var modelRaw = String(m.model || "").trim();
  var effortRaw = String(m.effort || "").trim();
  if (!modelRaw) return sanitizePlainCopy(m.label || (hostLbl + " · 默认"));
  var shortModel = modelRaw
    .replace(/^models\//i, "")
    .replace(/^openai\//i, "")
    .replace(/^anthropic\//i, "")
    .replace(/^google\//i, "");
  if (shortModel.length > 26) shortModel = shortModel.slice(0, 24) + "...";
  var effortMap = { low: "轻量", medium: "均衡", high: "深度", xhigh: "极深", default: "默认" };
  var effortZh = effortRaw ? (effortMap[effortRaw.toLowerCase()] || effortRaw) : "";
  return sanitizePlainCopy(effortZh ? (shortModel + " · " + effortZh) : shortModel);
}

function scoreThoughtModelPrimaryPriority(m) {
  var model = String((m && m.model) || "").toLowerCase();
  var effort = String((m && m.effort) || "").toLowerCase();
  var score = 0;
  if (m && (m.recommended === true || m.isDefault === true || m.default === true)) score += 100;
  if (!effort || effort === "medium" || effort === "default") score += 25;
  else if (effort === "high") score += 18;
  else if (effort === "low") score += 6;
  else if (effort === "xhigh") score += 4;
  if (/sonnet|pro|5\.4|gpt-5|deepseek-chat|reasoner|claude|gemini/.test(model)) score += 12;
  if (/mini|flash|lite|nano/.test(model)) score += 5;
  return score;
}

function buildFallbackHostThoughtModels() {
  var hosts = typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : [];
  var out = [];
  for (var i = 0; i < hosts.length; i += 1) {
    var h = hosts[i];
    if (!h || !h.online || h.isMobile || h.isWebAi) continue;
    out.push({
      host: h.hostId,
      model: "default",
      effort: "",
      label: h.label + " · 默认主力",
      isFallbackHost: true
    });
  }
  return out;
}

function groupThoughtModelsCompact(models, selMap) {
  var list = Array.isArray(models) ? models.filter(Boolean) : [];
  var groupsByHost = {};
  var hostOrder = [];
  for (var i = 0; i < list.length; i += 1) {
    var m = list[i];
    var hKey = String(m.host || "other").trim().toLowerCase() || "other";
    if (!groupsByHost[hKey]) {
      groupsByHost[hKey] = {
        hostId: hKey,
        hostLabel: friendlyHostName(hKey, m.host || "其他助手"),
        items: []
      };
      hostOrder.push(hKey);
    }
    var k = typeof thoughtModelKey === "function" ? thoughtModelKey(m) : [m.host || "", m.model || "", m.effort || ""].join("::");
    groupsByHost[hKey].items.push({
      raw: m,
      key: k,
      selected: Boolean(k && selMap[k]),
      score: scoreThoughtModelPrimaryPriority(m),
      idx: i
    });
  }

  var hostRank = { antigravity: 0, codex: 1, dsh: 2, "api-observer": 3, "claude-code": 4 };
  hostOrder.sort(function (a, b) {
    var ra = Object.prototype.hasOwnProperty.call(hostRank, a) ? hostRank[a] : 9;
    var rb = Object.prototype.hasOwnProperty.call(hostRank, b) ? hostRank[b] : 9;
    if (ra !== rb) return ra - rb;
    return a.localeCompare(b);
  });

  var featured = [];
  var extraGroups = [];
  var extraCount = 0;
  var perHostLimit = hostOrder.length >= 4 ? 1 : 2;

  for (var hi = 0; hi < hostOrder.length; hi += 1) {
    var grp = groupsByHost[hostOrder[hi]];
    var sorted = grp.items.slice().sort(function (a, b) {
      if (a.selected !== b.selected) return a.selected ? -1 : 1;
      if (b.score !== a.score) return b.score - a.score;
      return a.idx - b.idx;
    });
    var pickedModels = {};
    var hostFeatured = [];
    var hostRest = [];
    for (var si = 0; si < sorted.length; si += 1) {
      var item = sorted[si];
      var modelSig = String((item.raw && item.raw.model) || "").toLowerCase();
      if (item.selected) {
        hostFeatured.push(item);
        if (modelSig) pickedModels[modelSig] = true;
      } else if (hostFeatured.length < perHostLimit && (!modelSig || !pickedModels[modelSig])) {
        hostFeatured.push(item);
        if (modelSig) pickedModels[modelSig] = true;
      } else {
        hostRest.push(item);
      }
    }
    if (hostFeatured.length > 0) {
      featured.push({ hostId: grp.hostId, hostLabel: grp.hostLabel, items: hostFeatured });
    }
    if (hostRest.length > 0) {
      extraGroups.push({ hostId: grp.hostId, hostLabel: grp.hostLabel, items: hostRest });
      extraCount += hostRest.length;
    }
  }

  return {
    featured: featured,
    extraGroups: extraGroups,
    extraCount: extraCount,
    totalCount: list.length
  };
}

function renderHomeQuickThoughtPanel() {
  var panel = $("homeQuickThoughtPanel");
  if (!panel) return;
  if (!state.homeQuickMultiBrain) {
    panel.classList.add("hidden");
    panel.innerHTML = "";
    return;
  }
  panel.classList.remove("hidden");
  var anonOn = Boolean(state.homeQuickAnonymous);
  var blindOn = state.homeQuickBlindFirstRound !== false;
  var thoughtMode = state.homeQuickThoughtMode === "draft" ? "draft" : "pair";
  var rawModels = Array.isArray(state.thoughtModels) ? state.thoughtModels : [];
  var models = rawModels.length > 0
    ? rawModels
    : (!state.thoughtModelsLoading ? buildFallbackHostThoughtModels() : []);
  var selMap = state.thoughtSelectedModelKeys && typeof state.thoughtSelectedModelKeys === "object"
    ? state.thoughtSelectedModelKeys : {};
  var selectedCount = 0;
  for (var sk in selMap) {
    if (Object.prototype.hasOwnProperty.call(selMap, sk) && selMap[sk]) selectedCount += 1;
  }

  var grouped = groupThoughtModelsCompact(models, selMap);
  var showAllModels = Boolean(state.homeThoughtShowAllModels);

  var renderModelChip = function (entry, includeHostPrefix) {
    var m = entry.raw;
    var shortLbl = m.isFallbackHost
      ? sanitizePlainCopy(m.label || (friendlyHostName(m.host, m.host) + " · 默认主力"))
      : (includeHostPrefix
        ? (friendlyHostName(m.host, m.host) + " · " + formatCompactThoughtModelLabel(m))
        : formatCompactThoughtModelLabel(m));
    var fullTitle = sanitizePlainCopy(m.label || [friendlyHostName(m.host, m.host), m.model, m.effort].filter(Boolean).join(" / "));
    return '<button type="button" class="thought-model-chip' + (entry.selected ? ' is-selected' : '') + '" data-thought-model-key="' + escapeHtml(entry.key) + '" aria-pressed="' + (entry.selected ? 'true' : 'false') + '" title="' + escapeHtml(fullTitle) + '">' +
      escapeHtml(shortLbl) +
    '</button>';
  };

  var featuredChipsHtml = grouped.featured.map(function (grp) {
    return grp.items.map(function (it) { return renderModelChip(it, true); }).join("");
  }).join("");

  var moreBtnHtml = grouped.extraCount > 0
    ? '<button type="button" class="thought-model-chip thought-model-more-btn" data-thought-toggle-more-models="1" aria-expanded="' + (showAllModels ? 'true' : 'false') + '">' +
        (showAllModels ? '收起更多档位' : ('更多档位 (' + grouped.extraCount + ')')) +
      '</button>'
    : '';

  var extraDrawerHtml = (grouped.extraCount > 0 && showAllModels)
    ? '<div class="home-quick-model-more-list">' +
        grouped.extraGroups.map(function (grp) {
          return '<div class="thought-host-group-row">' +
            '<div class="thought-host-group-label">' + escapeHtml(grp.hostLabel) + '（' + grp.items.length + '）</div>' +
            '<div class="home-quick-model-chips">' + grp.items.map(function (it) { return renderModelChip(it, false); }).join("") + '</div>' +
          '</div>';
        }).join("") +
      '</div>'
    : '';

  var pairActive = selectedCount === 0 && thoughtMode === "pair";
  var draftActive = selectedCount === 0 && thoughtMode === "draft";
  var rosterHint = state.thoughtModelsLoading
    ? "正在读取可选模型…"
    : (state.thoughtModelsError
      ? sanitizePlainCopy(state.thoughtModelsError)
      : (selectedCount > 0
        ? ("已自选 " + selectedCount + " 位参与方，发送后将启动讨论")
        : (draftActive
          ? "只先建话题保存，不启动任何模型"
          : "免选模型名：自动安排两位先想再对比观点（也可按宿主点选主力档）")));

  panel.innerHTML =
    '<div class="home-quick-thought-bar">' +
      '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="home-quick-chip' + (pairActive ? ' is-active' : '') + '" id="homeQuickPresetPairBtn" data-thought-mode="pair" aria-pressed="' + (pairActive ? 'true' : 'false') + '" title="不用挑模型名，默认安排两位先各自思考再汇总">默认两位先想</button>' +
        '<button type="button" class="home-quick-chip' + (draftActive ? ' is-active' : '') + '" id="homeQuickDraftOnlyBtn" data-thought-mode="draft" aria-pressed="' + (draftActive ? 'true' : 'false') + '" title="只建立话题，不启动任何模型">只先建话题</button>' +
        '<button type="button" class="home-quick-chip' + (anonOn ? ' is-active' : '') + '" id="homeQuickAnonymousToggle" aria-pressed="' + (anonOn ? 'true' : 'false') + '" title="开启后隐藏发言者身份；如当前环境不支持匿名会明确提醒">匿名提问</button>' +
        '<button type="button" class="home-quick-chip' + (blindOn ? ' is-active' : '') + '" id="homeQuickBlindToggle" aria-pressed="' + (blindOn ? 'true' : 'false') + '" title="开启后首轮各位独立作答、互不可见，收齐后再公开">首轮独立作答</button>' +
      '</div>' +
      '<button type="button" class="btn-mini" id="homeQuickRefreshModelsBtn"' + (state.thoughtModelsLoading ? ' disabled' : '') + '>刷新模型</button>' +
    '</div>' +
    '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(rosterHint) + '</div>' +
    (featuredChipsHtml ? '<div class="home-quick-model-chips home-quick-model-groups">' + featuredChipsHtml + '</div>' : '') +
    (moreBtnHtml ? '<div class="home-quick-model-more-row">' + moreBtnHtml + '</div>' : '') +
    extraDrawerHtml;
}

function renderHomeQuickResultStrip() {
  var toggleBtn = $("homeQuickMultiBrainToggle");
  var sendBtn = $("homeQuickSendBtn");
  var strip = $("homeQuickResultStrip");
  if (toggleBtn) {
    var mbOn = Boolean(state.homeQuickMultiBrain);
    toggleBtn.classList.toggle("is-active", mbOn);
    toggleBtn.setAttribute("aria-pressed", mbOn ? "true" : "false");
    var recLbl = $("homeRecipientLabel");
    if (recLbl) {
      if (mbOn) {
        var selCnt = Object.keys(state.thoughtSelectedModelKeys || {}).filter(function (k) { return Boolean(state.thoughtSelectedModelKeys[k]); }).length;
        recLbl.textContent = selCnt > 0
          ? ("仅此材料 · 分别问 " + selCnt + " 位")
          : (state.homeQuickThoughtMode === "draft" ? "仅建话题 · 不启动 AI" : "仅此材料 · 两位独立盲评");
      } else {
        var onlineHosts = (typeof getUnifiedHostsList === "function" ? getUnifiedHostsList() : []).filter(function (h) {
          return h && h.online && !h.isMobile && !h.isWebAi;
        });
        var prefHid = String(state.preferredHomeHostId || "").trim().toLowerCase();
        var activeHost = (prefHid && onlineHosts.find(function (h) { return String(h.hostId || "").toLowerCase() === prefHid; }))
          || onlineHosts[0]
          || null;
        var hostTitle = activeHost ? sanitizePlainCopy(activeHost.label || "主助手") : "主助手";
        var curProjLbl = typeof resolveCurrentWorkspaceLabel === "function"
          ? resolveCurrentWorkspaceLabel()
          : (workspaceBaseName(getTargetWorkspaceDir()) || "当前项目");
        recLbl.textContent = "发给：" + hostTitle + " · " + curProjLbl;
      }
    }
  }
  if (typeof syncHomeStagePillsVisibility === "function") syncHomeStagePillsVisibility();
  var blindStagePill = document.querySelector && document.querySelector('[data-home-pill="blind"]');
  if (blindStagePill && blindStagePill.classList) {
    blindStagePill.classList.toggle("is-active", Boolean(state.homeQuickMultiBrain));
  }
  if (sendBtn) {
    sendBtn.disabled = Boolean(state.homeQuickBusy);
    sendBtn.textContent = state.homeQuickBusy ? "处理中…" : "发送";
  }
  renderHomeQuickThoughtPanel();
  if (!strip) return;
  var res = state.homeQuickResult;
  if (!res) {
    strip.classList.add("hidden");
    strip.innerHTML = "";
    return;
  }
  var isMulti = res.mode === "multi_brain";
  var pillCls = res.error ? "alert" : (isMulti ? "teal" : "ok");
  var badgeText = res.error
    ? "未执行"
    : (isMulti ? "专题议题" : sanitizePlainCopy(res.hostName || "主助手"));
  var bodyText = res.error || res.reply || res.statusDetail || res.prompt || "";
  var openThoughtId = res.isThoughtTopic && res.topicId ? String(res.topicId) : "";
  var openActionHtml = openThoughtId
    ? '<a class="btn-mini" href="/rooms#thought=' + encodeURIComponent(openThoughtId) + '" data-thought-open="' + escapeHtml(openThoughtId) + '">打开议题</a>'
    : '<button type="button" class="btn-mini" data-home-quick-action="open">打开原讨论</button>';
  strip.classList.remove("hidden");
  strip.innerHTML =
    '<div class="home-quick-result-head">' +
      '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span class="pill-chip ' + pillCls + '">' + escapeHtml(badgeText) + '</span>' +
        '<span>' + escapeHtml(sanitizePlainCopy(res.statusText || "")) + '</span>' +
      '</div>' +
      '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(res.at)) + '</span>' +
    '</div>' +
    (bodyText ? '<div class="home-quick-result-body">' + escapeHtml(sanitizePlainCopy(bodyText)) + '</div>' : '') +
    '<div class="home-quick-result-actions">' +
      '<button type="button" class="btn-mini" data-home-quick-action="delegate">转为任务</button>' +
      openActionHtml +
      '<button type="button" class="btn-mini" data-home-quick-action="dismiss">收起</button>' +
    '</div>';
}

function getThoughtStatusBadge(status, participants) {
  var st = String(status || "").toLowerCase();
  var hasParticipantsField = Array.isArray(participants);
  var pCount = hasParticipantsField ? participants.length : -1;
  if (st === "concluded" || st === "done") return { cls: "ok", label: "已有结论" };
  if (st === "concluding") return { cls: "teal", label: "整理结论中" };
  if (st === "discussing" || st === "running" || st === "active") return { cls: "teal", label: "讨论中" };
  if (st === "paused") return { cls: "amber", label: "已暂停" };
  if (st === "stopped") return { cls: "", label: "已停止" };
  if (hasParticipantsField && pCount === 0) return { cls: "amber", label: "待选 AI" };
  return { cls: "", label: "已建话题" };
}

function getTopicAttentionBadge(attentionState) {
  if (attentionState === "need_human") return { cls: "amber", label: "等你确认" };
  if (attentionState === "stalled") return { cls: "amber", label: "已停顿" };
  if (attentionState === "done") return { cls: "ok", label: "已完成" };
  if (attentionState === "hands_off") return { cls: "teal", label: "推进中" };
  return { cls: "", label: "进行中" };
}

function renderTopicAndReadyCardsHtml(opts) {
  var cfg = opts && typeof opts === "object" ? opts : {};
  var thoughts = Array.isArray(state.thoughtTopics) ? state.thoughtTopics.filter(Boolean) : [];
  var thoughtIdSet = {};
  for (var ti = 0; ti < thoughts.length; ti += 1) {
    if (thoughts[ti] && thoughts[ti].topicId) thoughtIdSet[thoughts[ti].topicId] = true;
  }
  var topics = (Array.isArray(state.topicTasks) ? state.topicTasks : []).filter(function (tk) {
    if (!tk) return false;
    if (tk.topicId && thoughtIdSet[tk.topicId]) return false;
    return true;
  });
  var readyItems = (Array.isArray(state.handoffReadyItems) ? state.handoffReadyItems : [])
    .filter(function (item) { return item && item.acked !== true; });
  if (thoughts.length === 0 && topics.length === 0 && readyItems.length === 0) return "";

  var blocks = [];

  if (thoughts.length > 0) {
    var activeThoughts = [];
    var settledThoughts = [];
    for (var sIdx = 0; sIdx < thoughts.length; sIdx += 1) {
      var thSt = String((thoughts[sIdx] && (thoughts[sIdx].status || thoughts[sIdx].state)) || "").toLowerCase();
      if (thSt === "concluded" || thSt === "done" || thSt === "stopped") settledThoughts.push(thoughts[sIdx]);
      else activeThoughts.push(thoughts[sIdx]);
    }
    var renderThoughtCard = function (th) {
      var tid = String(th.topicId || th.id || "");
      var rawSt = th.status || th.state || "";
      var hasParticipantsField = Array.isArray(th.participants) || Array.isArray(th.seats);
      var participants = Array.isArray(th.participants) ? th.participants : (Array.isArray(th.seats) ? th.seats : []);
      var badge = getThoughtStatusBadge(rawSt, hasParticipantsField ? participants : null);
      var detail = state.thoughtDetailsById && state.thoughtDetailsById[tid] ? state.thoughtDetailsById[tid] : null;
      var reading = Boolean(state.thoughtReadingIds && state.thoughtReadingIds[tid]);
      var rethinking = Boolean(state.thoughtRethinkingIds && state.thoughtRethinkingIds[tid]);
      var delegating = Boolean(state.thoughtDelegatingIds && state.thoughtDelegatingIds[tid]);
      var titleText = sanitizePlainCopy(th.title || th.question || "未命名议题");
      var questionText = sanitizePlainCopy(th.question || "");
      var rawConclusion = (detail && detail.conclusion)
        || (detail && detail.topic && detail.topic.conclusion)
        || th.conclusion
        || null;
      var isConclusionStale = Boolean(rawConclusion && typeof rawConclusion === "object" && rawConclusion.stale === true);
      var conclusionText = sanitizePlainCopy(
        rawConclusion
          ? (typeof rawConclusion === "string" ? rawConclusion : (rawConclusion.summary || rawConclusion.text || ""))
          : ""
      );
      var floorCount = detail
        ? detail.floors.length
        : (typeof th.latestSeq === "number" ? th.latestSeq : (typeof th.floorCount === "number" ? th.floorCount : null));
      var pendingVer = detail ? detail.pendingVerifications.length : 0;
      var openHref = (typeof th.openUrl === "string" && th.openUrl) ? th.openUrl : ("/rooms#thought=" + encodeURIComponent(tid));
      var rosterChipHtml = hasParticipantsField
        ? ('<span class="pill-chip">' + (participants.length > 0 ? (participants.length + ' 位参与方') : '待选 AI') + '</span>')
        : '';

      var staleBannerHtml = isConclusionStale
        ? '<div style="font-size:12px;color:var(--exo-amber);font-weight:520">已有新补充，原结论已过时；转为任务前将自动拉取最新补充内容供你核对。</div>'
        : '';

      var isPeekingThisThought = Boolean(state.peekMode === "thought" && String(state.peekThoughtTopicId || "") === tid);
      var detailHtml = staleBannerHtml
        + (conclusionText ? '<div class="topic-card-summary"><div>' + (isConclusionStale ? '原结论（已过时）：' : '结论：') + escapeHtml(conclusionText) + '</div></div>' : '');

      return '<article class="topic-card" data-thought-topic-id="' + escapeHtml(tid) + '"' + (isConclusionStale ? ' data-conclusion-stale="1"' : '') + '>' +
        '<div class="topic-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<span class="pill-chip teal">专题议题</span>' +
            '<span class="pill-chip ' + badge.cls + '">' + escapeHtml(badge.label) + '</span>' +
            (isConclusionStale ? '<span class="pill-chip amber">已有新补充，原结论已过时</span>' : '') +
            (th.anonymous ? '<span class="pill-chip">匿名提问</span>' : '') +
            rosterChipHtml +
            (floorCount !== null ? '<span class="pill-chip">' + floorCount + ' 条发言</span>' : '') +
          '</div>' +
          '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(th.updatedAt || th.createdAt)) + '</span>' +
        '</div>' +
        '<div class="topic-card-title">' + escapeHtml(titleText) + '</div>' +
        (questionText && questionText !== titleText ? '<div class="topic-card-summary"><div>' + escapeHtml(questionText) + '</div></div>' : '') +
        detailHtml +
        '<div class="topic-card-actions">' +
          '<a class="btn-mini" href="' + escapeHtml(openHref) + '" data-thought-open="' + escapeHtml(tid) + '">打开议题</a>' +
          '<button type="button" class="btn-mini' + (isPeekingThisThought ? ' primary' : '') + '" data-thought-read="' + escapeHtml(tid) + '"' + (reading ? ' disabled' : '') + '>' + (reading ? '读取中…' : (isPeekingThisThought ? '详情已打开' : '查看详情')) + '</button>' +
          '<button type="button" class="btn-mini" data-thought-delegate="' + escapeHtml(tid) + '"' + (delegating ? ' disabled' : '') + '>' + (delegating ? '核对原文中…' : '转为任务') + '</button>' +
        '</div>' +
      '</article>';
    };

    var settledOpen = Boolean(state.homeDiscussionsExpanded);
    var settledOpenAttr = settledOpen ? ' open' : '';
    var settledToggleLabel = settledOpen ? '收起历史' : '展开历史';

    if (activeThoughts.length > 0) {
      blocks.push(
        '<div class="home-thoughts-block">' +
          '<div class="section-head" style="margin-bottom:8px">' +
            '<div class="section-title" style="font-size:' + (cfg.compact ? '14px' : '14.5px') + ';display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<span>专题讨论</span>' +
              '<span class="pill-chip teal exo-num">进行中 ' + activeThoughts.length + '</span>' +
              '<span class="pill-chip exo-num">已结案 ' + settledThoughts.length + '</span>' +
            '</div>' +
            '<button type="button" class="btn-mini" data-home-start-thought="1">发起讨论</button>' +
          '</div>' +
          '<div class="topic-grid">' + activeThoughts.map(renderThoughtCard).join("") + '</div>' +
          (settledThoughts.length > 0
            ? '<details class="home-settled-thoughts" data-home-settled-thoughts="1" style="margin-top:8px"' + settledOpenAttr + '>' +
                '<summary class="home-settled-summary">' +
                  '<span style="display:inline-flex;align-items:center;gap:8px"><span>已结案专题讨论</span><span class="pill-chip exo-num">' + settledThoughts.length + ' 项</span></span>' +
                  '<span class="home-settled-toggle-label" style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + settledToggleLabel + '</span>' +
                '</summary>' +
                '<div class="topic-grid" style="margin-top:10px">' + settledThoughts.map(renderThoughtCard).join("") + '</div>' +
              '</details>'
            : '') +
        '</div>'
      );
    } else if (settledThoughts.length > 0) {
      blocks.push(
        '<details class="home-settled-thoughts" data-home-settled-thoughts="1"' + settledOpenAttr + '>' +
          '<summary class="home-settled-summary">' +
            '<span style="display:inline-flex;align-items:center;gap:8px;flex-wrap:wrap">' +
              '<span style="font-weight:560;color:var(--exo-ink-primary)">专题讨论</span>' +
              '<span class="pill-chip exo-num">进行中 0</span>' +
              '<span class="pill-chip exo-num">已结案 ' + settledThoughts.length + '</span>' +
            '</span>' +
            '<span style="display:inline-flex;align-items:center;gap:8px">' +
              '<button type="button" class="btn-mini" data-home-start-thought="1">发起讨论</button>' +
              '<span class="home-settled-toggle-label" style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + settledToggleLabel + '</span>' +
            '</span>' +
          '</summary>' +
          '<div class="topic-grid" style="margin-top:10px">' + settledThoughts.map(renderThoughtCard).join("") + '</div>' +
        '</details>'
      );
    }
  }

  if (readyItems.length > 0) {
    var readyCards = readyItems.map(function (item) {
      var hid = String(item.handoffId || "");
      var isTopicOnly = !item.workspaceDir;
      var expanded = Boolean(state.expandedReadyIds && state.expandedReadyIds[hid]);
      var ackBusy = Boolean(state.ackingReadyIds && state.ackingReadyIds[hid]);
      var sourceTag = isTopicOnly
        ? (item.sourceKind === "multi_brain" ? "自由话题 · 专题讨论" : "自由话题")
        : sanitizePlainCopy(item.projectName || workspaceBaseName(item.workspaceDir));
      var badgeTag = sanitizePlainCopy(item.batchLabel || (isTopicOnly ? "话题成果" : "成果就绪"));
      var lines = Array.isArray(item.summaryLines) ? item.summaryLines.filter(Boolean) : [];
      var shownLines = expanded ? lines : lines.slice(0, 1);
      var metaParts = [];
      if (item.testSummary) metaParts.push(sanitizePlainCopy(item.testSummary));
      if (item.originHostId) metaParts.push("来源：" + friendlyHostName(item.originHostId, item.originHostId));
      if (item.createdAt) metaParts.push(formatTime(item.createdAt));

      return '<article class="ready-card" data-ready-id="' + escapeHtml(hid) + '">' +
        '<div class="ready-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0">' +
            '<span class="pill-chip ' + (isTopicOnly ? 'teal' : '') + '">' + escapeHtml(sourceTag) + '</span>' +
            '<span class="pill-chip ok">' + escapeHtml(badgeTag) + '</span>' +
          '</div>' +
          '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(item.createdAt)) + '</span>' +
        '</div>' +
        '<div class="ready-card-title">' + escapeHtml(sanitizePlainCopy(item.title || "待查看成果")) + '</div>' +
        (shownLines.length > 0
          ? '<div class="ready-card-summary">' + shownLines.map(function (ln) {
              return '<div>' + escapeHtml(sanitizePlainCopy(ln)) + '</div>';
            }).join("") + '</div>'
          : '') +
        (expanded && metaParts.length > 0
          ? '<div class="ready-card-meta">' + escapeHtml(metaParts.join(" · ")) + '</div>'
          : '') +
        '<div class="ready-card-actions">' +
          '<button type="button" class="btn-mini" data-ready-toggle="' + escapeHtml(hid) + '">' + (expanded ? '收起摘要' : '展开摘要') + '</button>' +
          '<button type="button" class="btn-mini" data-ready-open="' + escapeHtml(hid) + '">跳转原讨论</button>' +
          '<button type="button" class="btn-mini" data-ready-delegate="' + escapeHtml(hid) + '">转为任务</button>' +
          '<button type="button" class="btn-mini" data-ready-ack="' + escapeHtml(hid) + '"' + (ackBusy ? ' disabled' : '') + '>' + (ackBusy ? '标记中…' : '标已看') + '</button>' +
        '</div>' +
      '</article>';
    }).join("");

    blocks.push(
      '<div>' +
        '<div class="section-head" style="margin-bottom:8px">' +
          '<div class="section-title" style="font-size:' + (cfg.compact ? '14px' : '14.5px') + '">' +
            '<span>成果待查看</span>' +
            '<span class="pill-chip ok">' + readyItems.length + ' 项</span>' +
          '</div>' +
          '<div class="section-sub">支持无目录自由话题与项目成果，点击可展开摘要、回原讨论或标已看。</div>' +
        '</div>' +
        '<div class="topic-grid">' + readyCards + '</div>' +
      '</div>'
    );
  }

  if (topics.length > 0) {
    var topicCards = topics.map(function (tk) {
      var sid = String(tk.scopeKey || tk.topicId || tk.spaceId || "");
      var badge = getTopicAttentionBadge(tk.attentionState);
      var steps = Array.isArray(tk.steps) ? tk.steps : [];
      var doneSteps = steps.filter(function (s) { return s && s.status === "done"; }).length;
      var artifacts = Array.isArray(tk.artifacts) ? tk.artifacts : [];
      var stepChips = steps.slice(0, 3).map(function (st) {
        var cls = st.status === "done" ? "ok" : (st.status === "in_progress" ? "teal" : "");
        return '<span class="pill-chip ' + cls + '">' + escapeHtml(sanitizePlainCopy(st.title || "")) + '</span>';
      }).join("");
      var summaryLine = sanitizePlainCopy(tk.resultSummary || tk.lastActionSummary || tk.attentionText || "免目录话题持续跟踪中");
      var originLine = sanitizePlainCopy(tk.originText || tk.prompt || "");
      var titleText = sanitizePlainCopy(tk.goal || originLine || "自由话题任务");

      return '<article class="topic-card" data-topic-scope-key="' + escapeHtml(sid) + '">' +
        '<div class="topic-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<span class="pill-chip teal">自由话题</span>' +
            '<span class="pill-chip ' + badge.cls + '">' + escapeHtml(badge.label) + '</span>' +
            (steps.length > 0 ? '<span class="pill-chip">' + doneSteps + '/' + steps.length + ' 步</span>' : '') +
          '</div>' +
          '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(tk.updatedAt)) + '</span>' +
        '</div>' +
        '<div class="topic-card-title">' + escapeHtml(titleText) + '</div>' +
        '<div class="topic-card-summary">' +
          '<div>' + escapeHtml(summaryLine) + '</div>' +
          (originLine && originLine !== titleText ? '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">原话：' + escapeHtml(originLine) + '</div>' : '') +
        '</div>' +
        (stepChips ? '<div class="topic-steps-mini">' + stepChips + '</div>' : '') +
        (artifacts.length > 0
          ? '<div class="topic-card-meta">产出：' + artifacts.slice(0, 3).map(function (a) { return escapeHtml(sanitizePlainCopy(a.label || "结论")); }).join("、") + '</div>'
          : '') +
        '<div class="topic-card-actions">' +
          '<button type="button" class="btn-mini" data-topic-task-open="' + escapeHtml(sid) + '">打开原讨论</button>' +
          '<button type="button" class="btn-mini" data-topic-task-delegate="' + escapeHtml(sid) + '">转为任务</button>' +
        '</div>' +
      '</article>';
    }).join("");

    blocks.push(
      '<div>' +
        '<div class="section-head" style="margin-bottom:8px">' +
          '<div class="section-title" style="font-size:' + (cfg.compact ? '14px' : '14.5px') + '">' +
            '<span>自由话题任务</span>' +
            '<span class="pill-chip teal">' + topics.length + ' 项</span>' +
          '</div>' +
          '<div class="section-sub">无需绑定本地目录，直接跟踪专题讨论与自由话题进展。</div>' +
        '</div>' +
        '<div class="topic-grid">' + topicCards + '</div>' +
      '</div>'
    );
  }

  return blocks.join("");
}

function renderHomeStage() {
  renderHomeQuickResultStrip();
  var quietEl = $("homeQuietStrip");
  var decEl = $("pendingDecisionsCard");
  var topicBoxEl = $("homeTopicTasksBox");
  var discEl = $("desktopDiscoverBox");
  var wsEl = $("workspacesOverviewBox");
  var gate = getCurrentHomeGate();
  var ov = state.workspacesOverview;
  var curWs = getTargetWorkspaceDir();
  var curProjectName = workspaceBaseName(curWs);

  // Collect cross-workspace pending questions that live in OTHER projects (prevents blind spots!)
  var otherWsPending = [];
  if (ov && Array.isArray(ov.needHumanByProject)) {
    for (var p = 0; p < ov.needHumanByProject.length; p += 1) {
      var grp = ov.needHumanByProject[p];
      if (!grp || !grp.workspaceDir) continue;
      if (curWs && grp.workspaceDir.toLowerCase() === curWs.toLowerCase()) continue;
      var activeOtherQs = (Array.isArray(grp.questions) ? grp.questions : []).filter(function (q) { return q && !q.snoozed && !state.snoozedIds[q.questionId]; });
      var otherConfs = (Array.isArray(grp.reviewConflicts) ? grp.reviewConflicts : []).filter(function (c) {
        return c && c.needsHumanDecision !== false && !(c.resolution && c.resolution.choice);
      });
      if (activeOtherQs.length > 0 || otherConfs.length > 0) {
        otherWsPending.push({
          workspaceDir: grp.workspaceDir,
          projectName: grp.projectName || workspaceBaseName(grp.workspaceDir),
          questions: activeOtherQs,
          reviewConflicts: otherConfs
        });
      }
    }
  }

  var hasAnyBlocker = gate.visible || otherWsPending.length > 0;
  var folded = gate.snoozedQuestions.length;
  var syncError = state.workspaceStatus === "error";
  var heroLead = $("homeHeroLead");
  if (heroLead && heroLead.classList) {
    heroLead.classList.toggle("is-compact", hasAnyBlocker);
  }

  // 1. Quiet strip removed by design (zero redundant home banner)
  if (quietEl) {
    quietEl.classList.add("hidden");
    quietEl.innerHTML = "";
  }

  // 2. Top Decision / Handoff / Conflict Cards (Restrained CTA: max 1 primary)
  if (decEl) {
    if (!hasAnyBlocker && !folded) {
      decEl.classList.add("hidden");
      decEl.innerHTML = "";
    } else {
      var cards = [];
      var primaryUsed = 0;
      var nextPrimaryCls = function () {
        if (primaryUsed < 1) { primaryUsed += 1; return " primary"; }
        return "";
      };

      // 2a. Review Compare Decision Cards
      for (var c = 0; c < gate.conflictCompares.length; c += 1) {
        var cmp = gate.conflictCompares[c];
        var cid = String(cmp.compareId || ("cmp-" + c));
        cards.push(renderReviewCompareCardHtml(cmp, {
          projectName: curProjectName,
          workspaceDir: curWs,
          busy: Boolean(state.resolvingCompareIds && state.resolvingCompareIds[cid]),
          index: c
        }));
        primaryUsed += 1;
      }

      // 2c. Pending Human Questions (current workspace)
      for (var q = 0; q < gate.activeQuestions.length; q += 1) {
        var item = gate.activeQuestions[q];
        var qid = String(item.questionId || item.id || item.eventId || ("q-" + q));
        var busy = Boolean(state.approvingIds[qid] || state.snoozeBusy[qid]);
        var opts = Array.isArray(item.options) && item.options.length > 0 ? item.options : ["同意继续", "暂缓处理"];
        var qParsed = parseHumanQuestionDisplay(item.topic || "", item.question || item.summary || "请确认是否继续执行此步。");
        var isWorkflowQuestion = Boolean(
          item.runId
          || item.workflowId
          || String(item.topic || "").indexOf("workflow:") === 0
          || String(item.askedBy || "") === "workflow-loop"
          || (qParsed && qParsed.workflowBadge)
        );
        var fact2 = sanitizePlainCopy(unescapeQuestionNewlines(item.changeSummary || item.waitingImpact || item.goal || ""));
        cards.push(
          '<article class="decision-card" data-question-id="' + escapeHtml(qid) + '">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="decision-project">' + escapeHtml(item.projectName || curProjectName) + '</span>' +
                '<span class="pill-chip amber">待确认</span>' +
                (qParsed.workflowBadge ? '<span class="pill-chip teal">' + escapeHtml(qParsed.workflowBadge) + '</span>' : '') +
                '<span class="decision-title">' + escapeHtml(qParsed.topic || "待你确认") + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + renderMultilineEscapedHtml(qParsed.question || "请确认是否继续执行此步。") + '</div>' +
              (fact2 ? '<div style="color:var(--exo-ink-tertiary);font-size:12px">' + renderMultilineEscapedHtml(fact2) + '</div>' : '') +
            '</div>' +
            '<div class="decision-actions">' +
              opts.map(function (opt, oi) {
                var label = typeof opt === "string" ? opt : String(opt.label || opt.value || "确认");
                return '<button type="button" class="btn-mini' + (oi === 0 ? nextPrimaryCls() : '') + '" data-approve-qid="' + escapeHtml(qid) + '" data-approve-ans="' + escapeHtml(label) + '"' + (busy ? ' disabled' : '') + '>' + escapeHtml(busy ? '提交中…' : label) + '</button>';
              }).join("") +
              (isWorkflowQuestion ? '<button type="button" class="btn-mini" data-jump-view="collab">查看本轮预览与详情</button>' : '') +
              '<button type="button" class="btn-mini" data-snooze-qid="' + escapeHtml(qid) + '"' + (busy ? ' disabled' : '') + '>稍后再看</button>' +
            '</div>' +
          '</article>'
        );
      }

      if (folded) {
        cards.push('<article class="decision-card"><div class="decision-title">稍后再看 · ' + folded + ' 项待确认</div>' +
          gate.snoozedQuestions.map(function (q) {
            var sq = parseHumanQuestionDisplay(q.topic || "", q.question || "");
            var sqText = sq.question || sq.topic || sq.workflowBadge || "待确认事项";
            return '<div class="decision-actions"><span>' + renderMultilineEscapedHtml(sqText) + '</span>' +
              '<button type="button" class="btn-mini" data-unsnooze-qid="' + escapeHtml(q.questionId) + '"' + (state.snoozeBusy[q.questionId] ? ' disabled' : '') + '>恢复提醒</button></div>';
          }).join("") + '</article>');
      }

      // 2d. Core Memory Proposals (approval required)
      for (var mp = 0; mp < gate.proposals.length; mp += 1) {
        var prop = gate.proposals[mp];
        var pid = String(prop.proposalId || "").trim();
        var pBusy = Boolean(pid && state.decidingProposalIds[pid]);
        cards.push(
          '<article class="decision-card tone-memory" data-proposal-id="' + escapeHtml(pid) + '">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="pill-chip amber">核心记忆确认</span>' +
                '<span class="decision-title">' + escapeHtml(sanitizePlainCopy(prop.title || "提议更新核心偏好")) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + escapeHtml(sanitizePlainCopy(prop.reason || prop.summary || "该条目受高保护，需你确认后才会写入本地记忆。")) + '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              '<button type="button" class="btn-mini' + nextPrimaryCls() + '" data-decide-proposal="approve" data-proposal-id="' + escapeHtml(pid) + '"' + (pBusy ? ' disabled' : '') + '>' + (pBusy ? '处理中…' : '同意生效') + '</button>' +
              '<button type="button" class="btn-mini" data-decide-proposal="reject" data-proposal-id="' + escapeHtml(pid) + '"' + (pBusy ? ' disabled' : '') + '>驳回</button>' +
            '</div>' +
          '</article>'
        );
      }

      // 2e. Unread Cross-Session Handoff Notes
      for (var hi = 0; hi < gate.handoffs.length; hi += 1) {
        var note = gate.handoffs[hi];
        var nid = String(note.noteId || "");
        var nBusy = Boolean(state.ackingHandoffIds[nid]);
        var rawFrom = String(note.fromHost || "");
        var cleanFrom = /^shellmind[:_-]/i.test(rawFrom) ? "手机 ShellMind" : friendlyHostName(rawFrom, rawFrom);
        var rawTitle = sanitizePlainCopy(String(note.title || "交接便笺")
          .replace(/shellmind:shellmind-[0-9a-f]+/gi, "手机 ShellMind")
          .replace(/shellmind-[0-9a-f]{6,}/gi, "手机 ShellMind"));
        var bs = String.fromCharCode(92);
        var rawSummary = String(note.summary || note.message || "");
        if (note.images && note.images.length) rawSummary = rawSummary.split("[手机附件]")[0].trim() || "收到手机图片";
        var rawBody = sanitizePlainCopy(rawSummary.split(" ").map(function (tok) {
          var idx = tok.indexOf(":" + bs);
          if (idx >= 1) {
            var lastBs = tok.lastIndexOf(bs);
            if (lastBs > idx && lastBs < tok.length - 1) {
              return tok.slice(0, idx - 1) + tok.slice(lastBs + 1);
            }
          }
          return tok;
        }).join(" "));
        cards.push(
          '<article class="decision-card tone-handoff" data-handoff-id="' + escapeHtml(nid) + '">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="decision-project">' + escapeHtml(note.targetProject || curProjectName) + '</span>' +
                '<span class="pill-chip host">手机传图 · 来自 ' + escapeHtml(cleanFrom) + '</span>' +
                '<span class="decision-title">' + escapeHtml(rawTitle) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + renderMultilineEscapedHtml(rawBody) + '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              photoButtons(note) +
              '<button type="button" class="btn-mini' + nextPrimaryCls() + '" data-handoff-ack="' + escapeHtml(nid) + '"' + (nBusy ? ' disabled' : '') + '>' + (nBusy ? '标记中…' : '标记已读') + '</button>' +
              '<button type="button" class="btn-mini" data-handoff-copy="' + escapeHtml(nid) + '">复制便笺</button>' +
            '</div>' +
          '</article>'
        );
      }

      // 2f. Cross-Workspace Pending Escalation
      for (var ow = 0; ow < otherWsPending.length; ow += 1) {
        var oGrp = otherWsPending[ow];
        var oTotal = oGrp.questions.length + oGrp.reviewConflicts.length;
        var firstQ = oGrp.questions[0];
        var firstConf = oGrp.reviewConflicts[0];
        var confPrefix = firstConf && firstConf.decisionReason === "insufficient_effective_reviewers"
          ? "复核未完成："
          : (firstConf && firstConf.decisionReason === "independent_models_required"
            ? "同模型复查："
            : "方案分歧：");
        var oBadgeHtml = "";
        var summaryHtml = "";
        var isOtherWorkflow = false;
        if (firstQ) {
          var oq = parseHumanQuestionDisplay(firstQ.topic || "", firstQ.question || firstQ.summary || "");
          if (oq.workflowBadge) oBadgeHtml = '<span class="pill-chip teal">' + escapeHtml(oq.workflowBadge) + '</span>';
          isOtherWorkflow = Boolean(
            oq.workflowBadge
            || firstQ.runId
            || firstQ.workflowId
            || String(firstQ.topic || "").indexOf("workflow:") === 0
            || String(firstQ.askedBy || "") === "workflow-loop"
          );
          var combinedOther = (oq.topic && oq.question && oq.topic !== oq.question)
            ? (oq.topic + "：" + oq.question)
            : (oq.question || oq.topic || "存在待确认事项");
          summaryHtml = renderMultilineEscapedHtml(combinedOther);
        } else {
          summaryHtml = renderMultilineEscapedHtml(sanitizePlainCopy(firstConf ? (confPrefix + firstConf.topic) : "存在待确认事项"));
        }
        var openBtnAttr = isOtherWorkflow
          ? ('data-switch-workspace-view="collab" data-workspace-dir="' + escapeHtml(oGrp.workspaceDir) + '"')
          : ('data-switch-workspace="' + escapeHtml(oGrp.workspaceDir) + '"');
        cards.push(
          '<article class="decision-card">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="decision-project">' + escapeHtml(oGrp.projectName) + '</span>' +
                '<span class="pill-chip amber">其他项目待确认 (' + oTotal + ')</span>' +
                oBadgeHtml +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + summaryHtml + '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              '<button type="button" class="btn-mini' + nextPrimaryCls() + '" ' + openBtnAttr + '>打开</button>' +
            '</div>' +
          '</article>'
        );
      }

      // 2g. Quiet Window Held Hint (only when heldCount > 0)
      if (gate.showQuietHeldHint && gate.quietWindow) {
        cards.push(
          '<article class="decision-card">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="pill-chip">专注时段</span>' +
                '<span class="decision-title">' + escapeHtml(gate.kickerText) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              '<button type="button" class="btn-mini" id="openQuietDigestBtn">查看暂存汇总</button>' +
            '</div>' +
          '</article>'
        );
      }

      decEl.classList.remove("hidden");
      decEl.innerHTML = cards.join("");
    }
  }

  // 2.5. Topic-Only Tasks & Handoff-Ready Results (shown cleanly only when active items exist)
  if (topicBoxEl) {
    var topicCardsHtml = renderTopicAndReadyCardsHtml({ compact: true });
    if (topicCardsHtml) {
      topicBoxEl.classList.remove("hidden");
      topicBoxEl.innerHTML = topicCardsHtml;
    } else {
      topicBoxEl.classList.add("hidden");
      topicBoxEl.innerHTML = "";
    }
  }

  // 3. Local AI Auto-Discovery Portal (shown cleanly ONLY when zero desktop AI hosts are connected)
  renderDesktopDiscoveryPortal(discEl);

  // 4. Projects Overview Cards + Cross-Project Long-Horizon Progress Strip (null-aware, zero false zero)
  if (wsEl) {
    var projects = [];
    if (ov && Array.isArray(ov.projects) && ov.projects.length > 0) {
      projects = ov.projects;
    } else if (Array.isArray(state.workspaces) && state.workspaces.length > 0) {
      projects = state.workspaces.map(function (w) {
        return {
          workspaceDir: w.workspaceDir || "",
          projectName: w.projectName || w.name || workspaceBaseName(w.workspaceDir),
          isNoise: Boolean(w.isNoise),
          pendingCount: Number(w.pendingQuestionCount || 0),
          inProgressCount: w.inProgressCount === null ? null : Number(w.inProgressCount || 0),
          inReviewCount: w.inReviewCount === null ? null : Number(w.inReviewCount || 0),
          blockedCount: w.blockedCount === null ? null : (w.blockedCount === undefined ? 0 : Number(w.blockedCount)),
          staleInReviewCount: w.staleInReviewCount === null ? null : (w.staleInReviewCount === undefined ? 0 : Number(w.staleInReviewCount)),
          openDraftsCount: Number(w.openDraftsCount || 0),
          verifiedCount: Number(w.verifiedCount || 0),
          blueprintNodeCount: Number(w.blueprintNodeCount || 0)
        };
      });
    }
    var cleanProjects = projects.filter(function (proj) { return proj && proj.isNoise !== true; });
    if (cleanProjects.length > 0) projects = cleanProjects;

    wsEl.classList.remove("hidden");

    var wsBaseCounts = {};
    for (var wi = 0; wi < projects.length; wi += 1) {
      var bn = cleanHumanWorkspaceName(projects[wi] && (projects[wi].projectName || projects[wi].name), projects[wi] && projects[wi].workspaceDir);
      if (bn) wsBaseCounts[bn] = (wsBaseCounts[bn] || 0) + 1;
    }

    var readNullableMetric = function (obj, key) {
      if (!obj || !Object.prototype.hasOwnProperty.call(obj, key) || obj[key] === undefined) return 0;
      if (obj[key] === null) return null;
      var num = Number(obj[key]);
      return isFinite(num) ? num : null;
    };

    var getProjectDisplayName = function (proj) {
      var dir = String((proj && proj.workspaceDir) || "");
      var baseLabel = cleanHumanWorkspaceName(proj && (proj.projectName || proj.name), dir);
      var displayName = baseLabel;
      if (wsBaseCounts[baseLabel] > 1 && dir) {
        var parts = dir.replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean);
        var parentSeg = parts.length >= 2 ? parts[parts.length - 2].replace(/^\.+/, "") : "";
        if (parentSeg && !isNoiseDisplayName(parentSeg) && parentSeg.toLowerCase() !== baseLabel.toLowerCase()) {
          displayName = parentSeg + " / " + baseLabel;
        }
      }
      return displayName;
    };

    // Aggregate cross-project long-horizon progress (preferring ov.longHorizonSummary, preserving null as unknown)
    var aggActive = 0;
    var aggInProg = 0;
    var aggInRev = 0;
    var aggBlocked = 0;
    var aggStaleRev = 0;
    var nearestReviewProj = null;
    var nearestActiveProj = null;
    var pickFirstTicketId = function (arr) {
      if (!Array.isArray(arr)) return "";
      for (var k = 0; k < arr.length; k += 1) {
        var s = String(arr[k] || "").trim();
        if (s) return s;
      }
      return "";
    };
    var priorityAbnormal = null; // { proj, ticketId, kind: "stale" | "blocked" | "unverified" | "review", rank }
    var considerAbnormal = function (proj, ticketId, kind, rank) {
      if (!proj || !proj.workspaceDir || !ticketId) return;
      if (!priorityAbnormal || rank < priorityAbnormal.rank) {
        priorityAbnormal = { proj: proj, ticketId: ticketId, kind: kind, rank: rank };
      }
    };
    for (var li = 0; li < projects.length; li += 1) {
      var lp = projects[li];
      if (!lp) continue;
      var lRun = readNullableMetric(lp, "inProgressCount");
      var lRev = readNullableMetric(lp, "inReviewCount");
      var lBlk = readNullableMetric(lp, "blockedCount");
      var lStale = readNullableMetric(lp, "staleInReviewCount");

      if (lRun === null) aggInProg = null;
      else if (aggInProg !== null) aggInProg += lRun;

      if (lRev === null) aggInRev = null;
      else if (aggInRev !== null) aggInRev += lRev;

      if (lBlk === null) aggBlocked = null;
      else if (aggBlocked !== null) aggBlocked += lBlk;

      if (lStale === null) aggStaleRev = null;
      else if (aggStaleRev !== null) aggStaleRev += lStale;

      var hasActiveNum = (lRun !== null && lRun > 0) || (lRev !== null && lRev > 0) || (lBlk !== null && lBlk > 0);
      var hasUnknown = (lRun === null) || (lRev === null) || (lBlk === null);
      if (hasActiveNum) {
        if (aggActive !== null) aggActive += 1;
      } else if (hasUnknown) {
        aggActive = null;
      }

      considerAbnormal(lp, pickFirstTicketId(lp.staleInReviewTicketIds), "stale", 1);
      considerAbnormal(lp, pickFirstTicketId(lp.blockedTicketIds), "blocked", 2);
      considerAbnormal(lp, pickFirstTicketId(lp.unverifiedInReviewTicketIds), "unverified", 3);
      considerAbnormal(lp, pickFirstTicketId(lp.inReviewTicketIds), "review", 4);

      if (!nearestReviewProj && lRev !== null && lRev > 0 && lp.workspaceDir) {
        nearestReviewProj = lp;
      }
      if (!nearestActiveProj && (hasActiveNum || lStale === null || (lStale !== null && lStale > 0)) && lp.workspaceDir) {
        nearestActiveProj = lp;
      }
    }

    var srvLh = (ov && ov.longHorizonSummary && typeof ov.longHorizonSummary === "object") ? ov.longHorizonSummary : null;
    var pickLhVal = function (srvKey, fallbackVal) {
      if (srvLh && Object.prototype.hasOwnProperty.call(srvLh, srvKey) && srvLh[srvKey] !== undefined) {
        if (srvLh[srvKey] === null) return null;
        var n = Number(srvLh[srvKey]);
        return isFinite(n) ? n : null;
      }
      return fallbackVal;
    };
    var lhActive = pickLhVal("totalActiveProjects", aggActive);
    var lhInProg = pickLhVal("totalInProgress", aggInProg);
    var lhInRev = pickLhVal("totalInReview", aggInRev);
    var lhBlocked = pickLhVal("totalBlocked", aggBlocked);
    var lhStaleRev = pickLhVal("totalStaleInReview", aggStaleRev);

    var lhHasAnyActivity = Boolean(
      (lhInProg !== null && lhInProg > 0)
      || (lhInRev !== null && lhInRev > 0)
      || (lhBlocked !== null && lhBlocked > 0)
      || (lhStaleRev !== null && lhStaleRev > 0)
      || lhActive === null
      || lhInProg === null
      || lhInRev === null
      || lhBlocked === null
      || lhStaleRev === null
    );

    var longHorizonStripHtml = "";
    if (lhHasAnyActivity) {
      var jumpProj = (priorityAbnormal && priorityAbnormal.proj) || nearestReviewProj || nearestActiveProj;
      var jumpBtnHtml = "";
      if (jumpProj && jumpProj.workspaceDir) {
        var jDir = String(jumpProj.workspaceDir);
        var jName = getProjectDisplayName(jumpProj);
        var jIsCur = Boolean(curWs && sameWorkspace(jDir, curWs));
        var abTid = (priorityAbnormal && priorityAbnormal.proj === jumpProj) ? priorityAbnormal.ticketId : "";
        var abKind = (priorityAbnormal && priorityAbnormal.proj === jumpProj) ? priorityAbnormal.kind : "";
        var jForReview = Boolean(abKind === "stale" || abKind === "unverified" || abKind === "review" || (nearestReviewProj && sameWorkspace(jDir, nearestReviewProj.workspaceDir)));
        var jLabel = abTid
          ? (abKind === "blocked"
            ? ("查看「" + jName + "」阻塞 " + abTid)
            : (abKind === "stale" || abKind === "unverified"
              ? ("核对「" + jName + "」" + abTid)
              : ("去「" + jName + "」验收 " + abTid)))
          : (jForReview ? ("去「" + jName + "」验收") : ("打开「" + jName + "」任务"));
        if (jIsCur && abTid) {
          jumpBtnHtml = '<button type="button" class="btn-mini" data-open-ticket-peek="' + escapeHtml(abTid) + '" data-ticket-id="' + escapeHtml(abTid) + '">' + escapeHtml(jLabel) + '</button>';
        } else if (jIsCur && jForReview) {
          jumpBtnHtml = '<button type="button" class="btn-mini" data-jump-tickets-filter="inReview">' + escapeHtml(jLabel) + '</button>';
        } else if (jIsCur) {
          jumpBtnHtml = '<button type="button" class="btn-mini" data-jump-view="blueprint">' + escapeHtml(jLabel) + '</button>';
        } else {
          jumpBtnHtml = '<button type="button" class="btn-mini" data-switch-workspace-view="blueprint" data-workspace-dir="' + escapeHtml(jDir) + '"' +
            (abTid ? (' data-target-ticket-id="' + escapeHtml(abTid) + '"') : '') +
            (jForReview ? ' data-ticket-filter-target="inReview"' : '') + '>' + escapeHtml(jLabel) + '</button>';
        }
      }

      var lhMetaParts = [];
      lhMetaParts.push(
        lhActive === null
          ? '<span class="pill-chip amber">活跃项目 待核对</span>'
          : '<span class="pill-chip">活跃项目 ' + lhActive + '</span>'
      );
      lhMetaParts.push(
        lhInProg === null
          ? '<span class="pill-chip amber">进行中 待核对</span>'
          : '<span class="pill-chip' + (lhInProg > 0 ? ' ok' : '') + '">进行中 ' + lhInProg + '</span>'
      );
      lhMetaParts.push(
        lhInRev === null
          ? '<span class="pill-chip amber">待验收 待核对</span>'
          : '<span class="pill-chip' + (lhInRev > 0 ? ' amber' : '') + '">待验收 ' + lhInRev + '</span>'
      );
      if (lhBlocked === null) {
        lhMetaParts.push('<span class="pill-chip amber">阻塞 待核对</span>');
      } else if (lhBlocked > 0) {
        lhMetaParts.push('<span class="pill-chip alert">阻塞 ' + lhBlocked + '</span>');
      }
      if (lhStaleRev === null) {
        lhMetaParts.push('<span class="pill-chip amber">方向待核对</span>');
      } else if (lhStaleRev > 0) {
        lhMetaParts.push('<span class="pill-chip amber">方向已变待复验 ' + lhStaleRev + '</span>');
      }

      longHorizonStripHtml =
        '<div class="long-horizon-strip" id="homeLongHorizonStrip" style="margin-bottom:10px">' +
          '<div class="long-horizon-main">' +
            '<span class="long-horizon-label">跨项目进度</span>' +
            '<div class="long-horizon-meta exo-num">' + lhMetaParts.join("") + '</div>' +
          '</div>' +
          jumpBtnHtml +
        '</div>';
    }

    var archivedMap = (state.archivedProjectDirs && typeof state.archivedProjectDirs === "object") ? state.archivedProjectDirs : {};
    var isProjArchived = function (proj) {
      var k = String((proj && proj.workspaceDir) || "").trim().toLowerCase();
      return Boolean(k && archivedMap[k]);
    };
    var activeProjs = projects.filter(function (p) { return !isProjArchived(p); });
    var archivedProjs = projects.filter(function (p) { return isProjArchived(p); });
    var projTab = state.homeProjectTab === "archived" ? "archived" : "active";
    var shownProjs = projTab === "archived" ? archivedProjs : activeProjs;

    var resolveProjectBoardCounts = function (proj, isCur) {
      var dir = String((proj && proj.workspaceDir) || "");
      var wsKey = dir && typeof workspaceKey === "function" ? workspaceKey(dir) : dir.toLowerCase();
      var cached = (state.projectTicketMetricsByWs && wsKey && state.projectTicketMetricsByWs[wsKey])
        ? state.projectTicketMetricsByWs[wsKey] : null;
      var curCols = (isCur && currentWorkspaceReady() && state.wbState && state.wbState.tickets && state.wbState.tickets.columns && typeof state.wbState.tickets.columns === "object")
        ? state.wbState.tickets.columns : null;
      if (curCols) {
        var cBack = Array.isArray(curCols.backlog) ? curCols.backlog.length : 0;
        var cProg = Array.isArray(curCols.inProgress) ? curCols.inProgress.length : (Array.isArray(curCols.in_progress) ? curCols.in_progress.length : 0);
        var cRev = Array.isArray(curCols.inReview) ? curCols.inReview.length : (Array.isArray(curCols.in_review) ? curCols.in_review.length : 0);
        var cDone = Array.isArray(curCols.done) ? curCols.done.length : 0;
        var cBlk = Array.isArray(curCols.blocked) ? curCols.blocked.length : 0;
        var cTot = cBack + cProg + cRev + cDone + cBlk;
        if (!state.projectTicketMetricsByWs || typeof state.projectTicketMetricsByWs !== "object") state.projectTicketMetricsByWs = {};
        if (wsKey) state.projectTicketMetricsByWs[wsKey] = { doneCount: cDone, totalCount: cTot, inProgressCount: cProg, inReviewCount: cRev, blockedCount: cBlk, backlogCount: cBack };
        return {
          doneCount: cDone,
          totalCount: cTot,
          inProgressCount: cProg,
          inReviewCount: cRev,
          blockedCount: Math.max(cBlk, readNullableMetric(proj, "blockedCount") || 0)
        };
      }
      var rawRun = readNullableMetric(proj, "inProgressCount");
      var rawRev = readNullableMetric(proj, "inReviewCount");
      var rawBlk = readNullableMetric(proj, "blockedCount");
      var runVal = rawRun === null ? (cached ? cached.inProgressCount : 0) : rawRun;
      var revVal = rawRev === null ? (cached ? cached.inReviewCount : 0) : rawRev;
      var blkVal = rawBlk === null ? (cached ? cached.blockedCount : 0) : rawBlk;
      var backVal = typeof proj.backlogCount === "number" ? proj.backlogCount : (cached ? cached.backlogCount : 0);
      var srvDone = typeof proj.doneCount === "number"
        ? proj.doneCount
        : (typeof proj.completedCount === "number"
          ? proj.completedCount
          : (typeof proj.doneTicketsCount === "number" ? proj.doneTicketsCount : null));
      var verVal = Number(proj.verifiedCount || 0);
      var doneVal = srvDone !== null
        ? srvDone
        : (cached && typeof cached.doneCount === "number" ? Math.max(cached.doneCount, verVal) : verVal);
      var srvTotal = typeof proj.totalCount === "number"
        ? proj.totalCount
        : (typeof proj.totalTicketCount === "number"
          ? proj.totalTicketCount
          : (typeof proj.ticketCount === "number" ? proj.ticketCount : null));
      var totalVal = srvTotal !== null
        ? srvTotal
        : (cached && typeof cached.totalCount === "number"
          ? Math.max(cached.totalCount, doneVal + runVal + revVal + blkVal + backVal)
          : (doneVal + runVal + revVal + blkVal + backVal));
      return {
        doneCount: doneVal,
        totalCount: totalVal,
        inProgressCount: runVal,
        inReviewCount: revVal,
        blockedCount: blkVal
      };
    };

    var cardsHtml = shownProjs.map(function (proj) {
      var dir = String(proj.workspaceDir || "");
      var displayName = getProjectDisplayName(proj);
      var isCur = Boolean(curWs && dir && dir.toLowerCase() === curWs.toLowerCase());
      var delayedGroup = ((ov && ov.needHumanByProject) || []).find(function (g) { return sameWorkspace(g.workspaceDir, dir); });
      var delayed = ((delayedGroup && delayedGroup.questions) || []).filter(function (q) { return q.snoozed; }).length;
      var pCnt = Math.max(0, Number(proj.pendingCount || 0) - delayed);
      var boardMetrics = resolveProjectBoardCounts(proj, isCur);
      var rawStale = readNullableMetric(proj, "staleInReviewCount");
      var runCnt = boardMetrics.inProgressCount;
      var revCnt = boardMetrics.inReviewCount;
      var blkCnt = boardMetrics.blockedCount;
      var staleCnt = rawStale === null ? 0 : rawStale;
      var draftCnt = Number(proj.openDraftsCount || 0);
      var doneCnt = boardMetrics.doneCount;
      var totalCnt = boardMetrics.totalCount;
      var statusCls = (pCnt > 0 || blkCnt > 0) ? "has-pending" : (runCnt > 0 ? "is-running" : "");
      var stateLabel = projTab === "archived"
        ? '<span class="pill-chip">已归档</span>'
        : (pCnt > 0
          ? '<span class="pill-chip amber">等你确认 ' + pCnt + '</span>'
          : (blkCnt > 0
            ? '<span class="pill-chip alert">受阻 ' + blkCnt + '</span>'
            : (revCnt > 0
              ? '<span class="pill-chip amber">待验收 ' + revCnt + '</span>'
              : (runCnt > 0
                ? '<span class="pill-chip ok">进行中 ' + runCnt + '</span>'
                : (isCur ? '<span class="pill-chip ok">当前</span>' : '')))));

      var summary = [];
      if (delayed) summary.push("稍后再看 " + delayed + " 项");
      if (blkCnt > 0 && revCnt > 0) summary.push("待验收 " + revCnt + " 项 · 有卡点待核对");
      else if (blkCnt > 0) summary.push("有卡点待查看详情");
      else if (revCnt > 0) summary.push("待验收 " + revCnt + " 项");
      if (staleCnt > 0) summary.push("方向有变动 " + staleCnt + " 项");
      if (draftCnt > 0) summary.push("待定草稿 " + draftCnt + " 条");
      if (summary.length === 0 && doneCnt > 0) {
        summary.push(totalCnt > doneCnt ? ("已完成 " + doneCnt + "/" + totalCnt + " 项") : ("已完成 " + doneCnt + " 项"));
      }
      var summaryLine = summary.length > 0 ? summary.join(" · ") : "点击进入项目工作区";
      var nameTitle = dir ? (displayName + "（" + dir + "）") : displayName;

      var quickReviewHtml = projTab === "archived"
        ? ('<button type="button" class="btn-mini ws-card-quick-link" data-unarchive-project="' + escapeHtml(dir) + '">恢复活跃</button>')
        : ((revCnt > 0 || blkCnt > 0)
            ? ('<button type="button" class="btn-mini ws-card-quick-link" ' +
                (isCur ? 'data-jump-view="blueprint"' : ('data-switch-workspace-view="blueprint" data-workspace-dir="' + escapeHtml(dir) + '"')) +
                '>' + (blkCnt > 0 ? '去处理' : '去验收') + '</button>')
            : '');

      return '<article class="ws-card ws-card-clean ' + statusCls + (isCur ? ' is-current' : '') + '" data-open-project-card="' + escapeHtml(dir) + '" tabindex="0" role="button" aria-label="打开项目 ' + escapeHtml(displayName) + '">' +
        '<div class="ws-card-head">' +
          '<div class="ws-card-name" title="' + escapeHtml(nameTitle) + '">' + escapeHtml(displayName) + '</div>' +
          stateLabel +
        '</div>' +
        '<div class="ws-card-foot-clean">' +
          '<div class="ws-card-summary">' + escapeHtml(summaryLine) + '</div>' +
          quickReviewHtml +
        '</div>' +
      '</article>';
    }).join("");

    var emptyProjHint = projTab === "archived"
      ? '<div class="panel-card" style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂无已归档项目。在任意进行中项目卡片上点右键选择「归档项目」即可收纳到这里，不会删除本地文件。</div>'
      : '<div class="panel-card" style="font-size:13px;color:var(--exo-ink-secondary)">当前暂无活跃项目，点右上角「新建项目」或切换到「已归档」查看历史项目。</div>';

    wsEl.innerHTML =
      '<div class="section-head" style="margin-bottom:10px">' +
        '<div style="display:inline-flex;align-items:center;gap:10px;flex-wrap:wrap">' +
          '<div class="section-title">项目</div>' +
          '<div class="tk-view-switch" role="tablist" aria-label="项目状态筛选">' +
            '<button type="button" class="tk-view-btn exo-num' + (projTab === "active" ? ' is-active' : '') + '" data-home-proj-tab="active">活跃 ' + activeProjs.length + '</button>' +
            '<button type="button" class="tk-view-btn exo-num' + (projTab === "archived" ? ' is-active' : '') + '" data-home-proj-tab="archived">已归档 ' + archivedProjs.length + '</button>' +
          '</div>' +
        '</div>' +
        '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
          (syncError ? '<button type="button" class="btn-mini" data-retry-workspace>重新同步</button>' : '') +
          '<button type="button" class="btn-mini" data-open-modal="createSpaceModal">新建项目</button>' +
        '</div>' +
      '</div>' +
      (cardsHtml ? '<div class="ws-grid">' + cardsHtml + '</div>' : emptyProjHint);
  }
}

/* ===== Desktop First-Run Local AI Discovery Portal (Restrained CTA & Zero Jargon) ===== */
function renderDesktopDiscoveryPortal(el) {
  if (!el) return;
  var onlineDesktop = getUnifiedHostsList().filter(function (h) { return h.online && !h.isMobile; });
  if ((onlineDesktop.length > 0 && !state.wantDirectBrainForm) || state.freeBrowseMode) {
    el.classList.add("hidden");
    el.innerHTML = "";
    return;
  }

  var keptKey = $("directBrainKeyInput");
  var keptDir = $("customDirPathInput");
  var keptTarget = $("customDirHost");
  var disc = state.desktopDiscovery;
  var items = (disc && Array.isArray(disc.detected)) ? disc.detected.map(function (item) {
    return Object.assign({}, item, { detected: true, pluginInstalled: item.installed, connected: item.live });
  }) : ((disc && Array.isArray(disc.items)) ? disc.items : []);
  var installed = items.filter(function (x) { return x && x.detected && x.canAutoConnect !== false && !x.pluginInstalled; });
  var pendingRestart = items.filter(function (x) { return x && x.pluginInstalled && !x.connected; });

  var bodyHtml = "";
  var discoverPrimaryUsed = 0;
  if (!disc) {
    bodyHtml = '<div style="font-size:13px;color:var(--exo-ink-secondary)">正在检查电脑里已经安装的 AI 软件…</div>';
  } else if (pendingRestart.length > 0) {
    discoverPrimaryUsed += 1;
    bodyHtml =
      '<div style="font-size:13px;color:var(--exo-ink-primary)">' + escapeHtml(pendingRestart.map(function (x) { return sanitizePlainCopy(x.name || x.id); }).join("、")) + ' 已配置，尚未确认在线。请重启或刷新对应软件后重新检测。</div>' +
      '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
        '<button type="button" class="btn-primary" id="recheckDesktopRestartBtn">我重启好了，重新检测</button>' +
        '<button type="button" class="btn-secondary" id="freeBrowseBtn">先免费逛逛</button>' +
      '</div>';
  }
  if (installed.length > 0) {
    bodyHtml += '<div class="discover-list">' + installed.map(function (it, idx) {
      var name = sanitizePlainCopy(it.name || it.id);
      var cls = (discoverPrimaryUsed === 0 && idx === 0) ? "btn-mini primary" : "btn-mini";
      if (discoverPrimaryUsed === 0 && idx === 0) discoverPrimaryUsed += 1;
      return '<div class="discover-row">' +
        '<div>' +
          '<div style="font-size:13px;font-weight:540">找到你电脑里的 ' + escapeHtml(name) + '</div>' +
          '<div style="font-size:12px;color:var(--exo-ink-tertiary)">写入配置前会自动保留备份，连接状态以软件上线后的实际检测为准。</div>' +
        '</div>' +
        '<button type="button" class="' + cls + '" data-connect-ai="' + escapeHtml(it.id) + '"' + (state.desktopConnecting ? ' disabled' : '') + '>一键装进 ' + escapeHtml(name) + '</button>' +
      '</div>';
    }).join("") + '</div>';
  } else if (!bodyHtml) {
    bodyHtml = '<div style="font-size:12.5px;color:var(--exo-ink-secondary)">暂未检测到已连入的本机 AI 软件，你可以按下面任意一种方式连入。</div>';
  }

  var directBoxHtml = state.wantDirectBrainForm
    ? '<div class="pair-block" style="margin-top:4px">' +
        '<div style="font-size:12.5px;font-weight:540">粘贴 API 密钥</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<input type="password" class="exo-input" id="directBrainKeyInput" style="flex:1;min-width:200px" placeholder="粘贴 API 密钥，仅保存在本机" autocomplete="off" />' +
          '<button type="button" class="btn-mini" id="saveDirectBrainBtn">保存并启用</button>' +
          '<button type="button" class="btn-mini" id="openDirectGuideBtn">带我 30 秒领一个</button>' +
        '</div>' +
      '</div>'
    : '';

  var customDirHtml = state.customDirOpen
    ? '<div class="pair-block" style="margin-top:4px">' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<select id="customDirHost" class="exo-select" aria-label="指定软件"><option value="">选择 AI 软件</option><option value="dsh">DSH</option><option value="antigravity">Antigravity</option></select>' +
          '<input type="text" class="exo-input" id="customDirPathInput" style="flex:1;min-width:200px" placeholder="粘贴你的 AI 软件安装目录路径" autocomplete="off" />' +
          '<button type="button" class="btn-mini" id="installCustomDirBtn">安装到该目录</button>' +
        '</div>' +
      '</div>'
    : '';

  var webBtnCls = discoverPrimaryUsed === 0 ? "btn-mini primary" : "btn-mini";
  el.classList.remove("hidden");
  el.innerHTML =
    '<div class="discover-portal">' +
      '<div class="discover-hero-banner">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
          '<div class="discover-hero-title">外骨骼是你现有 AI 软件的共享工作台与手机端连接枢纽</div>' +
          '<button type="button" class="btn-mini" id="freeBrowseTopBtn">先免费逛逛</button>' +
        '</div>' +
        '<div style="font-size:12.5px;opacity:0.92">先连上你电脑里已装的 AI、本机浏览器里的网页版 AI，或扫码连手机；不连 AI 也能直接使用下面的本地工具。</div>' +
      '</div>' +

      '<div class="discover-pillars">' +
        '<div class="discover-pillar">' +
          '<div class="discover-pillar-head">1. 一键接入电脑已装 AI（免填密钥）</div>' +
          bodyHtml +
          '<div style="font-size:12px;color:var(--exo-ink-secondary)">不知道怎么连，或用的是其他 AI 软件？把这句话直接发给你的 AI</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="btn-mini" id="copyConnectPromptBtn">一键复制发给我的 AI</button>' +
            '<button type="button" class="btn-mini" id="toggleCustomDirBtn">没自动搜到？手动指定 AI 软件目录</button>' +
          '</div>' +
          '<details style="font-size:12px;color:var(--exo-ink-tertiary)"><summary style="cursor:pointer">给 AI 看的本机接入口明细</summary>' +
            '<div style="margin-top:6px;font-size:12px;color:var(--exo-ink-secondary)">点击上方「一键复制发给我的 AI」即可获取本机接入说明地址。</div>' +
          '</details>' +
          customDirHtml +
        '</div>' +

        '<div class="discover-pillar">' +
          '<div class="discover-pillar-head">2. 连接网页版 AI 或手机 ShellMind</div>' +
          '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.55">无需填写 API 密钥，直接复用你本机浏览器已登录的 ChatGPT / Claude / Gemini / DeepSeek / Kimi / 豆包 / 通义千问；或连接手机 ShellMind 随时查看电脑进展。</div>' +
          '<div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:2px">' +
            '<button type="button" class="' + webBtnCls + '" data-open-modal="webAiModal">连接网页版 AI</button>' +
            '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机 ShellMind</button>' +
            '<button type="button" class="btn-mini" id="openKitsFromDiscoverBtn" data-open-kits="1">使用指南与教程</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;flex-direction:column;gap:8px">' +
        '<div style="font-size:13px;font-weight:600;color:var(--exo-ink-primary)">不连 AI 也能用的本地工具</div>' +
        '<div class="starter-grid">' +
          '<button type="button" class="starter-card" data-jump-view="vault"><div class="starter-card-title">历史版本与一键恢复</div><div class="starter-card-desc">普通文件夹也能随时恢复上一步，不怕改乱原件。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="pref"><div class="starter-card-title">每次换 AI 都要重新交代我的习惯，先帮我记一条</div><div class="starter-card-desc">把常用偏好保存在这台电脑，后续接入的 AI 自动沿用。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="kits"><div class="starter-card-title">接进我的第一个 AI，让它带我上手</div><div class="starter-card-desc">不用背说明书，接上本机 AI、网页 AI 或 API 后直接让 AI 现场带路。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="blueprint"><div class="starter-card-title">跟 AI 快速对齐方案与效果</div><div class="starter-card-desc">集中查看当前任务、草稿和效果预览，拍板后由 AI 自行维护台账卫生。</div></button>' +
          '<button type="button" class="starter-card" id="starterMobileCard" data-starter-action="mobile" data-requires-mobile="1" title="点击打开手机配对与连接向导"><div class="starter-card-title">我想拿手机随时看着电脑干活</div><div class="starter-card-desc">支持局域网直连或公网加密中转，双端同步确认。</div><div class="starter-card-status">' + (isMobileOnline() ? '手机已连接' : '点击扫码或配置连接向导') + '</div></button>' +
        '</div>' +
      '</div>' +

      '<details class="discover-fallback-details"' + (state.wantDirectBrainForm ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;user-select:none">备用：手动填写 API 密钥直接聊天</summary>' +
        '<div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">' +
          '<div><button type="button" class="btn-mini" id="toggleDirectBrainBtn">用 API 密钥直接聊天</button></div>' +
          directBoxHtml +
        '</div>' +
      '</details>' +
    '</div>';
  if (keptKey && $("directBrainKeyInput")) $("directBrainKeyInput").replaceWith(keptKey);
  if (keptDir && $("customDirPathInput")) $("customDirPathInput").replaceWith(keptDir);
  if (keptTarget && $("customDirHost")) $("customDirHost").replaceWith(keptTarget);
}

/* ===== View 2: Blueprint Document View (TOC + Sort + Collapse + Sticky Drafts) + Tickets ===== */
function formatBlueprintBodyHtml(rawText) {
  var src = String(rawText || "").replace(/\r\n/g, "\n").trim();
  if (!src) return "";
  // Also split inline numbered sequences like "1. xxx 2. yyy" or bullet markers when crammed on one line
  var normalized = src
    .replace(/([。；;!?！？])\s*(\d{1,2}[\.\)、]\s+)/g, "$1\n$2")
    .replace(/\s+([•\u25cf\u25aa])\s*/g, "\n• ");
  var lines = normalized.split("\n");
  var blocks = [];
  var listItems = [];
  var flushList = function () {
    if (listItems.length > 0) {
      blocks.push('<ul class="bp-list">' + listItems.map(function (li) { return "<li>" + escapeHtml(li) + "</li>"; }).join("") + "</ul>");
      listItems = [];
    }
  };
  for (var i = 0; i < lines.length; i += 1) {
    var ln = lines[i].trim();
    if (!ln) { flushList(); continue; }
    var bulletMatch = ln.match(/^(?:[•\u25cf\u25aa\-*·]\s+|\d{1,2}[\.\)、]\s+)(.+)$/);
    if (bulletMatch) {
      listItems.push(ln);
    } else {
      flushList();
      blocks.push("<p>" + escapeHtml(ln) + "</p>");
    }
  }
  flushList();
  return blocks.join("");
}

function normalizeBlueprintSubTab(tabKey) {
  var k = String(tabKey || "").trim();
  if (k === "outline" || k === "drafts" || k === "tickets") return k;
  return "tickets";
}

function syncBlueprintSubTabCounts(ticketsCount, outlineCount, draftsCount) {
  if (typeof ticketsCount === "number" && $("bpSubTabTicketsCount")) {
    $("bpSubTabTicketsCount").textContent = String(ticketsCount);
  }
  if (typeof outlineCount === "number" && $("bpSubTabOutlineCount")) {
    $("bpSubTabOutlineCount").textContent = String(outlineCount);
  }
  if (typeof draftsCount === "number" && $("bpSubTabDraftsCount")) {
    $("bpSubTabDraftsCount").textContent = String(draftsCount);
  }
}

function applyBlueprintSubTabDom(tabKey) {
  var next = normalizeBlueprintSubTab(tabKey || state.bpSubTab || state.bpSubtab);
  state.bpSubTab = next;
  state.bpSubtab = next;
  var bar = $("bpSubTabsBar");
  var tabBtns = bar && typeof bar.querySelectorAll === "function"
    ? bar.querySelectorAll("[data-bp-subtab]")
    : (typeof document !== "undefined" && typeof document.querySelectorAll === "function"
      ? document.querySelectorAll("#bpSubTabsBar [data-bp-subtab]")
      : []);
  for (var i = 0; i < tabBtns.length; i += 1) {
    var btn = tabBtns[i];
    if (!btn || typeof btn.getAttribute !== "function") continue;
    var active = btn.getAttribute("data-bp-subtab") === next;
    if (btn.classList) btn.classList.toggle("is-active", active);
    if (typeof btn.setAttribute === "function") btn.setAttribute("aria-selected", active ? "true" : "false");
  }
  var panelMap = [
    { key: "tickets", el: $("bpPanelTickets") },
    { key: "outline", el: $("bpPanelOutline") },
    { key: "drafts", el: $("bpPanelDrafts") }
  ];
  for (var p = 0; p < panelMap.length; p += 1) {
    var pEl = panelMap[p].el;
    if (!pEl || !pEl.classList) continue;
    var isShown = panelMap[p].key === next;
    pEl.classList.toggle("hidden", !isShown);
    pEl.classList.toggle("is-active", isShown);
  }
  return next;
}

function switchBlueprintSubTab(tabKey) {
  var next = applyBlueprintSubTabDom(tabKey);
  if (next === "tickets") {
    renderTicketBoard();
  }
  return next;
}

function jumpToBlueprintNode(nodeId) {
  var nid = String(nodeId || "").trim();
  if (state.activeView !== "blueprint" && typeof setActiveView === "function") {
    setActiveView("blueprint", { subtab: "outline" });
  }
  applyBlueprintSubTabDom("outline");
  if (nid) {
    if (!state.bpExpandedIds || typeof state.bpExpandedIds !== "object") state.bpExpandedIds = {};
    state.bpExpandedIds[nid] = true;
    renderBlueprintStage();
    if (typeof document !== "undefined" && typeof document.querySelector === "function") {
      var targetNodeEl = document.querySelector('[data-bp-node-id="' + nid.replace(/"/g, '\\"') + '"]');
      if (targetNodeEl && typeof targetNodeEl.scrollIntoView === "function") {
        try { targetNodeEl.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
    }
  } else {
    renderBlueprintStage();
  }
}

function isBlueprintNodeExpanded(nodeId, rootIndex) {
  var map = state.bpExpandedIds || {};
  if (Object.prototype.hasOwnProperty.call(map, nodeId)) return Boolean(map[nodeId]);
  if (state.bpExpandAllMode === "all") return true;
  if (state.bpExpandAllMode === "none") return false;
  return rootIndex < 3;
}

function renderBlueprintStage() {
  var initTab = normalizeBlueprintSubTab(state.bpSubTab || state.bpSubtab || "tickets");
  state.bpSubTab = initTab;
  state.bpSubtab = initTab;
  var bp = (state.wbState && state.wbState.blueprint) || null;
  var nodes = (bp && Array.isArray(bp.nodes)) ? bp.nodes : [];
  var scratchpad = (bp && Array.isArray(bp.scratchpad)) ? bp.scratchpad : [];

  if ($("bpCountBadge")) $("bpCountBadge").textContent = nodes.length + " 节";
  if ($("bpDraftCountBadge")) {
    $("bpDraftCountBadge").textContent = scratchpad.length + " 条待定";
    $("bpDraftCountBadge").classList.toggle("hidden", scratchpad.length === 0);
  }
  syncBlueprintSubTabCounts(undefined, nodes.length, scratchpad.length);
  applyBlueprintSubTabDom(state.bpSubTab);

  var sortOrder = state.bpSortOrder === "outline" ? "outline" : "newest";
  var sortBtns = (typeof document !== "undefined" && typeof document.querySelectorAll === "function")
    ? document.querySelectorAll("[data-bp-sort]") : [];
  for (var sb = 0; sb < sortBtns.length; sb += 1) {
    sortBtns[sb].classList.toggle("is-active", sortBtns[sb].getAttribute("data-bp-sort") === sortOrder);
  }
  var toggleAllBtn = $("bpToggleAllBtn");
  if (toggleAllBtn) {
    toggleAllBtn.textContent = state.bpExpandAllMode === "all" ? "全部折叠" : "全部展开";
  }

  var ovBox = $("bpOverviewBox");
  if (ovBox) {
    var ovText = bp && (bp.overview || bp.summary || bp.goal) ? String(bp.overview || bp.summary || bp.goal) : "";
    ovBox.textContent = ovText;
    ovBox.classList.toggle("hidden", !ovText);
  }

  var treeBox = $("blueprintTreeBox");
  var draftsBox = $("blueprintDraftsBox");
  var tocBar = $("bpTocBar");
  if (!treeBox || !draftsBox) {
    renderTicketBoard();
    return;
  }

  var byId = {};
  var childrenMap = {};
  var roots = [];
  for (var i = 0; i < nodes.length; i += 1) {
    if (nodes[i] && nodes[i].id) byId[nodes[i].id] = nodes[i];
  }
  for (var j = 0; j < nodes.length; j += 1) {
    var n = nodes[j];
    if (!n || !n.id) continue;
    var pid = typeof n.parentId === "string" && n.parentId.trim() && byId[n.parentId.trim()] && n.parentId.trim() !== n.id
      ? n.parentId.trim() : "";
    if (pid) {
      if (!childrenMap[pid]) childrenMap[pid] = [];
      childrenMap[pid].push(n);
    } else {
      roots.push(n);
    }
  }

  var orderedRoots = sortOrder === "newest" ? roots.slice().reverse() : roots.slice();
  var allOrdered = [];
  var seenOrder = {};
  for (var ri = 0; ri < orderedRoots.length; ri += 1) {
    if (orderedRoots[ri] && orderedRoots[ri].id && !seenOrder[orderedRoots[ri].id]) {
      seenOrder[orderedRoots[ri].id] = true;
      allOrdered.push(orderedRoots[ri]);
    }
  }
  var tailPool = sortOrder === "newest" ? nodes.slice().reverse() : nodes.slice();
  for (var ti = 0; ti < tailPool.length; ti += 1) {
    var tn = tailPool[ti];
    if (tn && tn.id && !seenOrder[tn.id] && !(tn.parentId && byId[tn.parentId])) {
      seenOrder[tn.id] = true;
      allOrdered.push(tn);
    }
  }

  // Top Table of Contents bar
  if (tocBar) {
    if (allOrdered.length <= 1) {
      tocBar.classList.add("hidden");
      tocBar.innerHTML = "";
    } else {
      tocBar.classList.remove("hidden");
      tocBar.classList.toggle("is-expanded", Boolean(state.bpTocExpanded));
      var tocLimit = state.bpTocExpanded ? allOrdered.length : Math.min(6, allOrdered.length);
      var tocItemsHtml = allOrdered.slice(0, tocLimit).map(function (nd, idx) {
        var tLabel = String(nd.title || "未命名章节").trim();
        return '<button type="button" class="bp-toc-item" data-bp-toc-jump="' + escapeHtml(nd.id) + '" title="' + escapeHtml(tLabel) + '">' +
          (idx + 1) + '. ' + escapeHtml(tLabel) +
        '</button>';
      }).join("");
      tocBar.innerHTML =
        '<div class="bp-toc-head">' +
          '<span>目录大纲（共 ' + allOrdered.length + ' 节 · ' + (sortOrder === "newest" ? '最新在前' : '目录顺序') + '）</span>' +
          (allOrdered.length > 6
            ? '<button type="button" class="btn-mini" style="height:22px;padding:0 8px;font-size:11px" data-bp-toc-expand="1">' + (state.bpTocExpanded ? '收起目录' : ('展开全部目录 (' + allOrdered.length + ')')) + '</button>'
            : '') +
        '</div>' +
        '<div class="bp-toc-list">' + tocItemsHtml + '</div>';
    }
  }

  var visited = {};
  var treeOut = [];
  var chevronSvg = '<svg class="bp-node-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>';

  function renderNode(node, depth, rootIdx) {
    if (!node || !node.id || visited[node.id]) return;
    visited[node.id] = true;
    var indent = Math.min(depth, 3) * 14;
    var summary = node.summary || [node.form, node.scenario, node.capability].filter(Boolean).join(" / ");
    var notes = Array.isArray(node.notes) ? node.notes : [];
    var isAnnotOpen = state.openAnnotateNodeId === node.id;
    var expanded = isAnnotOpen || isBlueprintNodeExpanded(node.id, rootIdx);
    var isBusy = state.annotatingNodeId === node.id;
    var cleanTitle = String(node.title || "未命名章节").trim();
    var notesHtml = notes.length
      ? '<div class="bp-notes">' + notes.map(function (nt) {
          return '<div class="bp-note-item"><span class="bp-note-meta">' + escapeHtml(nt.author || "批注") + ':</span>' + escapeHtml(nt.text || "") + '</div>';
        }).join("") + '</div>'
      : '';
    var formHtml = isAnnotOpen
      ? '<div class="bp-annotate-form">' +
          '<input type="text" class="exo-input" id="bpAnnotInput-' + escapeHtml(node.id) + '" placeholder="输入给该章节的批注…" autocomplete="off" />' +
          '<button type="button" class="btn-mini primary" data-bp-annotate-submit="' + escapeHtml(node.id) + '"' + (isBusy ? ' disabled' : '') + '>' + (isBusy ? '提交中' : '提交') + '</button>' +
        '</div>'
      : '';
    treeOut.push(
      '<div class="bp-node' + (expanded ? '' : ' is-collapsed') + '" style="margin-left:' + indent + 'px" data-bp-node-id="' + escapeHtml(node.id) + '">' +
        '<div class="bp-node-head">' +
          '<button type="button" class="bp-node-toggle" data-bp-toggle-node="' + escapeHtml(node.id) + '" aria-expanded="' + (expanded ? 'true' : 'false') + '" title="' + escapeHtml(cleanTitle) + '">' +
            chevronSvg +
            '<span class="bp-node-title-text">' + escapeHtml(cleanTitle) + '</span>' +
            (notes.length > 0 ? '<span class="pill-chip" style="height:18px;font-size:10.5px;padding:0 6px">' + notes.length + ' 批注</span>' : '') +
          '</button>' +
          '<div class="bp-node-actions">' +
            (node.previewVersionId ? '<button type="button" class="btn-mini" data-bp-preview="' + escapeHtml(node.previewVersionId) + '">看效果</button>' : '') +
            '<button type="button" class="btn-mini" data-bp-annotate-toggle="' + escapeHtml(node.id) + '">' + (isAnnotOpen ? '收起' : '批注') + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="bp-node-body">' +
          (summary ? '<div class="bp-node-summary">' + formatBlueprintBodyHtml(summary) + '</div>' : '<div class="bp-node-summary"><p style="color:var(--exo-ink-tertiary)">该章节暂无补充说明。</p></div>') +
          notesHtml +
          formHtml +
        '</div>' +
      '</div>'
    );
    var kids = childrenMap[node.id] || [];
    if (expanded) {
      for (var k = 0; k < kids.length; k += 1) renderNode(kids[k], depth + 1, rootIdx);
    }
  }

  for (var r = 0; r < allOrdered.length; r += 1) renderNode(allOrdered[r], 0, r);
  for (var m = 0; m < nodes.length; m += 1) {
    if (nodes[m] && nodes[m].id && !visited[nodes[m].id]) renderNode(nodes[m], 0, allOrdered.length + m);
  }
  var previousInput = state.openAnnotateNodeId && $("bpAnnotInput-" + state.openAnnotateNodeId);
  treeBox.innerHTML = treeOut.length > 0
    ? treeOut.join("")
    : '<div style="font-size:13px;color:var(--exo-ink-tertiary);padding:12px 0">当前项目尚无方案章节。在 AI 对话中建立方案规划后，将自动结构化同步到这里。</div>';

  if (previousInput) {
    var freshInput = $(previousInput.id);
    previousInput.readOnly = Boolean(state.annotatingNodeId);
    if (freshInput) freshInput.replaceWith(previousInput);
  }

  // Scratchpad Drafts panel (always expanded inside dedicated #bpPanelDrafts tab; responsive collapse only in legacy split)
  var hasDedicatedDraftsTab = Boolean($("bpPanelDrafts"));
  var isNarrowBp = !hasDedicatedDraftsTab && typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth <= 640;
  var draftsHtml = scratchpad.length > 0
    ? scratchpad.map(function (dr) {
        var did = String(dr.id || "");
        var busy = Boolean(state.draftActionBusy && state.draftActionBusy[did]);
        var dis = busy ? ' disabled' : '';
        var targetNode = dr.topic && byId[dr.topic] ? byId[dr.topic] : null;
        var targetNodeId = targetNode ? targetNode.id : "";
        return '<div class="bp-draft-item" data-draft-id="' + escapeHtml(did) + '">' +
          (targetNode ? '<div style="font-size:11px;color:var(--exo-ink-tertiary)">关联章节：' + escapeHtml(targetNode.title || targetNode.id) + '</div>' : '') +
          '<div class="bp-draft-text">' + escapeHtml(sanitizePlainCopy(dr.summary || dr.text || "")) + '</div>' +
          '<div class="bp-draft-actions">' +
            '<button type="button" class="btn-mini primary" data-draft-act="adopt_merge" data-draft-id="' + escapeHtml(did) + '" data-draft-node="' + escapeHtml(targetNodeId) + '"' + dis + '>采纳并入</button>' +
            (targetNodeId ? '<button type="button" class="btn-mini" data-draft-act="adopt_note" data-draft-id="' + escapeHtml(did) + '" data-draft-node="' + escapeHtml(targetNodeId) + '"' + dis + '>留作批注</button>' : '') +
            '<button type="button" class="btn-mini" data-draft-act="discard" data-draft-id="' + escapeHtml(did) + '"' + dis + '>放弃</button>' +
          '</div>' +
        '</div>';
      }).join("")
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:6px 0">暂无待定草稿。讨论中暂未定稿的想法会独立收在这里，不打乱正式方案大纲。</div>';

  var recentUndoHtml = Array.isArray(state.recentAdoptedDrafts) && state.recentAdoptedDrafts.length > 0
    ? '<div style="margin-top:6px;padding-top:10px;border-top:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;gap:6px">' +
        '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">近期收纳（支持无损撤回）</div>' +
        state.recentAdoptedDrafts.slice(0, 3).map(function (item) {
          return '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px">' +
            '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(item.label || item.draftId) + '</span>' +
            '<button type="button" class="btn-mini" data-draft-act="unadopt" data-draft-id="' + escapeHtml(item.draftId) + '">撤回收纳</button>' +
          '</div>';
        }).join("") +
      '</div>'
    : '';

  draftsBox.innerHTML =
    '<details class="bp-drafts-details"' + (isNarrowBp ? '' : ' open') + '>' +
      '<summary class="bp-drafts-summary">' +
        '<div style="display:inline-flex;align-items:center;gap:7px"><span style="font-size:13.5px;font-weight:560">待定草稿</span><span class="pill-chip exo-num ' + (scratchpad.length > 0 ? 'amber' : '') + '">' + scratchpad.length + ' 条</span></div>' +
        '<span class="bp-drafts-fold-hint">点击展开 / 收起</span>' +
      '</summary>' +
      draftsHtml +
      recentUndoHtml +
    '</details>';
  renderTicketBoard();
}

function renderTicketBoard() {
  var badge = $("tkCountBadge");
  var relAllBtn = $("ticketReleaseAllBtn");
  var sumRow = $("tkSummaryRow");
  var filterBar = $("tkFilterBar");
  var box = $("ticketBoardBox");
  if (!box) return;
  var bp = (state.wbState && state.wbState.blueprint) || null;
  var bpNodes = (bp && Array.isArray(bp.nodes)) ? bp.nodes : [];
  var bpNodeTitleById = {};
  for (var ni = 0; ni < bpNodes.length; ni += 1) {
    if (bpNodes[ni] && bpNodes[ni].id) {
      bpNodeTitleById[bpNodes[ni].id] = String(bpNodes[ni].title || bpNodes[ni].id).trim();
    }
  }

  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
  var getCol = function (a, b) { return Array.isArray(cols[a]) ? cols[a] : (b && Array.isArray(cols[b]) ? cols[b] : []); };
  var backlog = getCol("backlog");
  var inProg = getCol("inProgress", "in_progress");
  var inRev = getCol("inReview", "in_review");
  var done = getCol("done");
  var blocked = getCol("blocked");
  var colMap = [
    { key: "inReview", label: "待验收", items: inRev },
    { key: "inProgress", label: "进行中", items: inProg },
    { key: "blocked", label: "阻塞", items: blocked },
    { key: "backlog", label: "待办", items: backlog },
    { key: "done", label: "已完成", items: done }
  ];
  var all = [];
  var heldCount = 0;
  var todoCount = 0;
  var localStaleRetestCount = 0;
  for (var i = 0; i < colMap.length; i += 1) {
    var list = colMap[i].items;
    for (var j = 0; j < list.length; j += 1) {
      var t = list[j];
      if (!t) continue;
      var isHeldItem = t.held === true || t.hold === true;
      if (isHeldItem) heldCount += 1;
      if (colMap[i].key === "backlog" || isHeldItem) todoCount += 1;
      var rvState = t.reviewState && typeof t.reviewState === "object" ? String(t.reviewState.state || "").toLowerCase() : "";
      var isStaleRetest = Boolean(
        t.directionCurrent === false
        || t.stale === true
        || t.directionChanged === true
        || t.basisChanged === true
        || (t.reviewState && t.reviewState.stale === true)
        || rvState === "basis_changed"
        || rvState === "stale_direction"
        || rvState === "direction_changed"
        || rvState === "awaiting_retest"
        || rvState === "files_changed"
        || (t.lastVerification && t.lastVerification.staleForCurrentVersion === true)
      );
      if (isStaleRetest && colMap[i].key !== "done") localStaleRetestCount += 1;
      all.push({
        ticket: t,
        colLabel: colMap[i].label,
        colKey: colMap[i].key,
        isHeld: isHeldItem,
        isStaleRetest: isStaleRetest
      });
    }
  }
  var curTkWs = getTargetWorkspaceDir();
  if (curTkWs && currentWorkspaceReady()) {
    var curTkWsKey = typeof workspaceKey === "function" ? workspaceKey(curTkWs) : curTkWs.toLowerCase();
    if (!state.projectTicketMetricsByWs || typeof state.projectTicketMetricsByWs !== "object") {
      state.projectTicketMetricsByWs = {};
    }
    state.projectTicketMetricsByWs[curTkWsKey] = {
      doneCount: done.length,
      inProgressCount: inProg.length,
      inReviewCount: inRev.length,
      blockedCount: blocked.length,
      backlogCount: backlog.length,
      totalCount: all.length
    };
  }
  syncBlueprintSubTabCounts(all.length, undefined, undefined);
  if (badge) badge.textContent = all.length + " 项";
  if (relAllBtn) relAllBtn.classList.toggle("hidden", heldCount === 0);
  // Keep #tkSummaryRow clean so status counts are not duplicated above #tkFilterBar chips
  if (sumRow) sumRow.innerHTML = "";

  // Instructional empty state (NN/g 3 principles: explain state + source + clear next actions)
  if (!all.length) {
    if (filterBar) {
      filterBar.classList.add("hidden");
      filterBar.innerHTML = "";
    }
    var curWs = getTargetWorkspaceDir();
    var hasOutline = bpNodes.length > 0;
    var emptyTitle = hasOutline ? "当前项目还没有拆出执行任务单" : "当前项目暂无任务单";
    var emptyDesc = hasOutline
      ? ("本项目已整理 " + bpNodes.length + " 节方案大纲，还没有下发具体任务。可以先看方案大纲核对要点，或在群聊与首页交代助手按方案拆分任务。")
      : "在首页顶部输入目标或在项目群聊里交代工作后，助手拆出的任务进度与交付结果会自动同步到这里，方便你直接点开详情并验收。";
    box.innerHTML =
      '<div style="padding:18px 16px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px dashed var(--exo-border-subtle);display:flex;flex-direction:column;gap:10px">' +
        '<div style="display:flex;flex-direction:column;gap:4px">' +
          '<div style="font-size:13.5px;font-weight:580;color:var(--exo-ink-primary)">' + escapeHtml(emptyTitle) + '</div>' +
          '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.58;max-width:600px">' + escapeHtml(emptyDesc) + '</div>' +
        '</div>' +
        '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
          (hasOutline ? '<button type="button" class="btn-mini primary" data-bp-subtab="outline">查看方案大纲 (' + bpNodes.length + ' 节)</button>' : '') +
          '<button type="button" class="btn-mini' + (hasOutline ? '' : ' primary') + '" data-jump-view="home">回首页发起任务</button>' +
          (curWs ? '<button type="button" class="btn-mini" data-open-rooms="' + escapeHtml(curWs) + '">打开项目群聊</button>' : '') +
        '</div>' +
      '</div>';
    return;
  }

  // Current workspace overview telemetry for null-aware direction/block alerts
  var curWsDir = getTargetWorkspaceDir();
  var ovProjects = (state.workspacesOverview && Array.isArray(state.workspacesOverview.projects))
    ? state.workspacesOverview.projects : [];
  var curProjOv = null;
  for (var op = 0; op < ovProjects.length; op += 1) {
    if (ovProjects[op] && curWsDir && sameWorkspace(ovProjects[op].workspaceDir, curWsDir)) {
      curProjOv = ovProjects[op];
      break;
    }
  }
  var staleIdSet = {};
  var unverifiedIdSet = {};
  if (curProjOv && Array.isArray(curProjOv.staleInReviewTicketIds)) {
    for (var si = 0; si < curProjOv.staleInReviewTicketIds.length; si += 1) {
      if (curProjOv.staleInReviewTicketIds[si]) staleIdSet[String(curProjOv.staleInReviewTicketIds[si])] = true;
    }
  }
  if (curProjOv && Array.isArray(curProjOv.unverifiedInReviewTicketIds)) {
    for (var ui = 0; ui < curProjOv.unverifiedInReviewTicketIds.length; ui += 1) {
      if (curProjOv.unverifiedInReviewTicketIds[ui]) unverifiedIdSet[String(curProjOv.unverifiedInReviewTicketIds[ui])] = true;
    }
  }
  var projBlockedUnknown = Boolean(curProjOv && curProjOv.blockedCount === null);
  var projStaleUnknown = Boolean(curProjOv && curProjOv.staleInReviewCount === null);
  var effectiveBlocked = projBlockedUnknown
    ? null
    : Math.max(blocked.length, (curProjOv && typeof curProjOv.blockedCount === "number") ? curProjOv.blockedCount : 0);
  var effectiveStale = projStaleUnknown
    ? null
    : Math.max(localStaleRetestCount, Object.keys(staleIdSet).length, (curProjOv && typeof curProjOv.staleInReviewCount === "number") ? curProjOv.staleInReviewCount : 0);

  var pct = all.length > 0 ? Math.round((done.length / all.length) * 100) : 0;
  var fillToneCls = (effectiveBlocked !== null && effectiveBlocked > 0)
    ? " is-alert"
    : ((effectiveStale === null || effectiveStale > 0 || projBlockedUnknown) ? " is-warn" : "");

  var warnTips = [];
  if (effectiveStale === null) {
    warnTips.push("部分待验收工单缺少同版依据，方向待核对");
  } else if (effectiveStale > 0) {
    warnTips.push("有 " + effectiveStale + " 项待验收任务方向已变或待复验，请先点开详情对照本章最近决定");
  }
  if (effectiveBlocked === null) {
    warnTips.push("阻塞记录暂未核对完成");
  } else if (effectiveBlocked > 0) {
    warnTips.push("有 " + effectiveBlocked + " 项任务处于阻塞状态，建议点开详情查看卡点");
  }
  var warnHtml = warnTips.length > 0
    ? '<div style="padding:7px 11px;border-radius:var(--exo-radius-sm);background:var(--exo-amber-soft);border:1px solid var(--exo-amber-border);color:var(--exo-amber);font-size:12px;line-height:1.5">' +
        escapeHtml(warnTips.join("；")) +
      '</div>'
    : '';

  // Progress bar right side only appends abnormal counts (blocked / stale direction) — zero duplicate normal status counts
  var abnormalMetaParts = [];
  if (effectiveBlocked === null) {
    abnormalMetaParts.push('<span class="pill-chip amber">阻塞 待核对</span>');
  } else if (effectiveBlocked > 0) {
    abnormalMetaParts.push('<span class="pill-chip alert">阻塞 ' + effectiveBlocked + '</span>');
  }
  if (effectiveStale === null) {
    abnormalMetaParts.push('<span class="pill-chip amber">方向待核对</span>');
  } else if (effectiveStale > 0) {
    abnormalMetaParts.push('<span class="pill-chip amber">方向待复验 ' + effectiveStale + '</span>');
  }

  var progressStripHtml =
    '<div class="long-horizon-strip" id="tkLongHorizonStrip" style="background:var(--exo-bg-canvas)">' +
      '<div class="long-horizon-main">' +
        '<span class="long-horizon-label">完成度</span>' +
        '<div class="tk-progress-bar" aria-label="任务完成度 ' + pct + '%"><div class="tk-progress-fill' + fillToneCls + '" style="width:' + pct + '%"></div></div>' +
        '<span class="tk-progress-num exo-num">' + pct + '% (' + done.length + '/' + all.length + ')</span>' +
      '</div>' +
      (abnormalMetaParts.length > 0 ? '<div class="long-horizon-meta exo-num">' + abnormalMetaParts.join("") + '</div>' : '') +
    '</div>' +
    warnHtml;

  var activeFilter = state.ticketFilter || "all";
  var validFilters = { all: true, todo: true, inProgress: true, inReview: true, done: true, blocked: true };
  if (!validFilters[activeFilter]) activeFilter = "all";
  if (activeFilter === "blocked" && blocked.length === 0) activeFilter = "all";
  var filterDefs = [
    { key: "all", label: "全部", count: all.length },
    { key: "todo", label: "待办", count: todoCount },
    { key: "inProgress", label: "进行中", count: inProg.length },
    { key: "inReview", label: "待验收", count: inRev.length },
    { key: "done", label: "已完成", count: done.length }
  ];
  if (blocked.length > 0) {
    filterDefs.splice(4, 0, { key: "blocked", label: "阻塞", count: blocked.length });
  }
  var viewMode = state.ticketViewMode === "flat" ? "flat" : "flow";
  var filterHtml =
    '<div class="tk-filter-chips">' +
      filterDefs.map(function (fd) {
        var act = activeFilter === fd.key;
        return '<button type="button" class="filter-chip soft-chip exo-num' + (act ? ' active' : '') + '" role="tab" aria-selected="' + (act ? 'true' : 'false') + '" data-ticket-filter="' + fd.key + '">' +
          escapeHtml(fd.label) + ' ' + fd.count +
        '</button>';
      }).join("") +
    '</div>' +
    '<div class="tk-view-switch" role="group" aria-label="任务排版方式">' +
      '<button type="button" class="tk-view-btn' + (viewMode === "flow" ? ' is-active' : '') + '" data-ticket-view-mode="flow" title="按所属工程主线、前后阶段与并行波次展示">工程脉络</button>' +
      '<button type="button" class="tk-view-btn' + (viewMode === "flat" ? ' is-active' : '') + '" data-ticket-view-mode="flat" title="按状态平铺列出全部任务">状态列表</button>' +
    '</div>';
  if (filterBar) {
    filterBar.classList.remove("hidden");
    filterBar.innerHTML = filterHtml;
  }

  var filtered = all.filter(function (entry) {
    if (activeFilter === "all") return true;
    if (activeFilter === "todo") return entry.colKey === "backlog" || entry.isHeld;
    return entry.colKey === activeFilter;
  });
  var reviewBusyMap = (state.reviewingTicketIds && typeof state.reviewingTicketIds === "object") ? state.reviewingTicketIds : {};
  var releaseBusyMap = (state.releasingTicketIds && typeof state.releasingTicketIds === "object") ? state.releasingTicketIds : {};
  var highlightId = String(state.highlightedTicketId || "");
  var activePeekTicketId = (state.peekMode === "ticket" || (state.sidePeek && state.sidePeek.kind === "ticket"))
    ? String((state.sidePeek && state.sidePeek.ticketId) || state.peekTicketId || "")
    : "";

  var ticketById = {};
  for (var tm = 0; tm < all.length; tm += 1) {
    var tIdKey = String((all[tm].ticket && (all[tm].ticket.ticketId || all[tm].ticket.id)) || "");
    if (tIdKey) ticketById[tIdKey] = all[tm];
  }

  var parseTicketNum = function (idStr) {
    var m = String(idStr || "").match(/(\d+)/);
    return m ? Number(m[1]) : 999999;
  };

  var formatCleanActor = function (rawActor) {
    var a = String(rawActor || "").trim();
    if (!a) return "";
    if (/^(?:worker|agent)$/i.test(a)) return "";
    if (/^(?:exo_organ|exo-organ)$/i.test(a)) return "外骨骼调度";
    return friendlyHostName(a.replace(/^(?:host|actor|worker):/i, ""), a);
  };

  var renderOneTicketCard = function (entry, opts) {
    var cfg = opts && typeof opts === "object" ? opts : {};
    var t = entry.ticket;
    var tid = String(t.ticketId || t.id || "");
    var title = String(t.title || t.goal || tid || "未命名任务");
    var isHeld = entry.isHeld;
    var busy = Boolean(releaseBusyMap[tid] || releaseBusyMap.__ALL__);
    var revBusy = Boolean(tid && reviewBusyMap[tid]);
    var isHighlighted = Boolean(highlightId && tid && highlightId === tid);
    var isPeeking = Boolean(activePeekTicketId && tid && activePeekTicketId === tid);

    var rawActor = String(t.deliveredBy || t.assignee || t.actor || t.roleId || "").trim();
    var actorLabel = formatCleanActor(rawActor);
    var delivVer = typeof t.deliveryVersion === "string" ? t.deliveryVersion.trim() : "";
    var delivFilesCount = Array.isArray(t.deliverables)
      ? t.deliverables.length
      : (typeof t.deliverablesCount === "number" ? t.deliverablesCount : 0);
    var linkedNodeId = String(t.nodeId || "").trim();
    var linkedNodeTitle = (linkedNodeId && bpNodeTitleById[linkedNodeId]) ? bpNodeTitleById[linkedNodeId] : "";

    var isCardDirectionStale = Boolean(entry.isStaleRetest || (tid && staleIdSet[tid]));
    var isCardDirectionUnverified = Boolean(!isCardDirectionStale && ((tid && unverifiedIdSet[tid]) || (entry.colKey === "inReview" && projStaleUnknown)));
    var cardNeedsDirectionCaution = isCardDirectionStale || isCardDirectionUnverified;

    var tags = '<span class="pill-chip ' + (entry.colKey === "done" ? "ok" : (entry.colKey === "blocked" ? "alert" : (entry.colKey === "inReview" ? "amber" : ""))) + '">' + escapeHtml(entry.colLabel) + '</span>';
    if (t.lastVerification && t.lastVerification.verdict) {
      var passFresh = t.lastVerification.verdict === "pass" && !t.lastVerification.staleForCurrentVersion && !cardNeedsDirectionCaution;
      tags += '<span class="pill-chip ' + (passFresh ? 'ok' : 'amber') + '">' + escapeHtml(passFresh ? "已通过" : (t.lastVerification.verdict === "fail" ? "未通过" : "待复验")) + '</span>';
    }
    if (isCardDirectionStale && !(t.lastVerification && t.lastVerification.staleForCurrentVersion)) {
      tags += '<span class="pill-chip amber">方向变更待核对</span>';
    } else if (isCardDirectionUnverified) {
      tags += '<span class="pill-chip amber">方向待核对</span>';
    }
    if (t.reworkCount > 0) tags += '<span class="pill-chip amber">第 ' + t.reworkCount + ' 轮返工</span>';
    if (isHeld) tags += '<span class="pill-chip amber">待确认开始</span>';

    var depIds = [];
    if (Array.isArray(t.dependsOn)) depIds = depIds.concat(t.dependsOn);
    if (Array.isArray(t.blockedBy)) depIds = depIds.concat(t.blockedBy);
    var depChipsHtml = "";
    if (depIds.length > 0) {
      var seenDep = {};
      depChipsHtml = depIds.filter(function (d) {
        var k = String(d || "").trim();
        if (!k || seenDep[k]) return false;
        seenDep[k] = true;
        return true;
      }).slice(0, 3).map(function (d) {
        var ref = ticketById[d];
        var doneRef = Boolean(ref && ref.colKey === "done");
        return '<span class="pill-chip ' + (doneRef ? 'ok' : 'amber') + '">前置 ' + escapeHtml(d) + (doneRef ? ' 已完成' : '') + '</span>';
      }).join("");
    }

    var metaParts = [];
    if (actorLabel) metaParts.push('<span>' + escapeHtml(actorLabel) + '</span>');
    if (delivVer) {
      var verM = delivVer.match(/(?:^|[-_])v(\d+)(?:[-_]|$)/i);
      var cleanVerLabel = verM
        ? ("第 " + verM[1] + " 版")
        : (delivVer.length > 14 && /[a-z]+-[a-z]+/i.test(delivVer) ? "已交付版本" : delivVer);
      metaParts.push('<span class="exo-mono" title="' + escapeHtml(delivVer) + '">' + escapeHtml(cleanVerLabel) + '</span>');
    }
    if (delivFilesCount > 0) metaParts.push('<span class="exo-num">' + delivFilesCount + ' 个文件</span>');
    if (!cfg.hideNodeMeta && linkedNodeTitle) {
      metaParts.push('<span title="' + escapeHtml(linkedNodeTitle) + '">工程：' + escapeHtml(linkedNodeTitle.length > 18 ? (linkedNodeTitle.slice(0, 18) + "…") : linkedNodeTitle) + '</span>');
    }

    var actionBtns = [];
    if (tid) {
      actionBtns.push('<button type="button" class="btn-mini' + (cardNeedsDirectionCaution && entry.colKey === "inReview" ? ' primary' : '') + '" data-open-ticket-peek="' + escapeHtml(tid) + '">' + (cardNeedsDirectionCaution && entry.colKey === "inReview" ? '核对详情' : '详情') + '</button>');
    }
    if (isHeld) {
      actionBtns.push('<button type="button" class="btn-mini primary" data-ticket-release="' + escapeHtml(tid) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '启动中' : '开始执行') + '</button>');
    }
    if (entry.colKey === "inReview" && tid) {
      var passBtnCls = cardNeedsDirectionCaution ? "btn-mini" : "btn-mini primary";
      var passTitle = cardNeedsDirectionCaution ? ' title="请先点开详情对照本章最近决定后再确认通过这版"' : '';
      actionBtns.push('<button type="button" class="' + passBtnCls + '"' + passTitle + ' data-review-ticket-pass="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>' + (revBusy ? '提交中…' : '通过这版') + '</button>');
      actionBtns.push('<button type="button" class="btn-mini" data-review-ticket-fail="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>退回返工</button>');
    }
    var peekAttr = tid ? (' data-open-ticket-peek="' + escapeHtml(tid) + '"') : '';
    return '<div class="tk-item' + (cfg.compact ? ' is-flow-card' : '') + (isHighlighted ? ' is-highlighted' : '') + (isPeeking ? ' is-selected' : '') + '" data-ticket-id="' + escapeHtml(tid) + '" data-ticket-node-id="' + escapeHtml(linkedNodeId) + '">' +
      '<div class="tk-item-head">' +
        '<div class="tk-item-head-left"' + peekAttr + ' title="点击打开详情 · 右键更多操作">' +
          (tid ? '<span class="tk-item-id">' + escapeHtml(tid) + '</span>' : '') +
          '<div class="tk-item-title">' + escapeHtml(title) + '</div>' +
        '</div>' +
      '</div>' +
      '<div class="tk-item-meta">' +
        '<div class="tk-tags"' + peekAttr + '>' + tags + depChipsHtml + '</div>' +
        (metaParts.length > 0 ? '<div class="tk-item-meta-group"' + peekAttr + '>' + metaParts.join('<span aria-hidden="true">·</span>') + '</div>' : '') +
      '</div>' +
      (actionBtns.length > 0 ? ('<div class="tk-item-actions">' + actionBtns.join("") + '</div>') : '') +
    '</div>';
  };

  var inferWaveBucket = function (entry) {
    var t = entry.ticket || {};
    var title = String(t.title || "");
    var mAlpha = title.match(/(?:阶段|Phase|Stage)\s*([A-Z])/i);
    if (mAlpha) {
      var letter = mAlpha[1].toUpperCase();
      var rankAlpha = 10 + (letter.charCodeAt(0) - 65) * 10;
      return {
        key: "phase-" + letter,
        rank: rankAlpha,
        label: "阶段 " + letter
      };
    }
    var mRound = title.match(/(?:第\s*(\d+)\s*(?:轮|步|阶段)|(?:Step|Wave|Round)\s*(\d+))/i);
    if (mRound) {
      var rNum = Number(mRound[1] || mRound[2] || 1);
      return {
        key: "round-" + rNum,
        rank: 10 + rNum * 10,
        label: "第 " + rNum + " 步"
      };
    }
    if (/(?:终审|闭环|全图复刻|盲审|总验收|收尾|发布)/.test(title)) {
      return { key: "final-gate", rank: 85, label: "终审与验收闭环" };
    }
    if (/(?:能力\s*\d|补齐|统一|修平|专项)/.test(title)) {
      return { key: "capability-wave", rank: 25, label: "并行能力补齐" };
    }
    return null;
  };

  var buildTrackWaves = function (trackEntries) {
    var list = trackEntries.slice().sort(function (a, b) {
      return parseTicketNum(a.ticket && a.ticket.ticketId) - parseTicketNum(b.ticket && b.ticket.ticketId);
    });
    // 1. If any ticket carries explicit dependsOn / blockedBy within this track, build true topological waves
    var localSet = {};
    for (var i = 0; i < list.length; i += 1) {
      var id0 = String((list[i].ticket && list[i].ticket.ticketId) || "");
      if (id0) localSet[id0] = list[i];
    }
    var hasExplicitDeps = list.some(function (e) {
      var deps = [].concat(Array.isArray(e.ticket.dependsOn) ? e.ticket.dependsOn : [], Array.isArray(e.ticket.blockedBy) ? e.ticket.blockedBy : []);
      return deps.some(function (d) { return Boolean(localSet[d]); });
    });
    if (hasExplicitDeps) {
      var depthMemo = {};
      var calcDepth = function (id, stack) {
        if (depthMemo[id] !== undefined) return depthMemo[id];
        if (stack[id]) return 0;
        stack[id] = true;
        var ent = localSet[id];
        var deps = ent ? [].concat(Array.isArray(ent.ticket.dependsOn) ? ent.ticket.dependsOn : [], Array.isArray(ent.ticket.blockedBy) ? ent.ticket.blockedBy : []) : [];
        var maxD = 0;
        for (var k = 0; k < deps.length; k += 1) {
          if (localSet[deps[k]]) maxD = Math.max(maxD, calcDepth(deps[k], stack) + 1);
        }
        delete stack[id];
        depthMemo[id] = maxD;
        return maxD;
      };
      var byDepth = {};
      for (var d = 0; d < list.length; d += 1) {
        var did = String((list[d].ticket && list[d].ticket.ticketId) || ("idx-" + d));
        var lv = calcDepth(did, {});
        if (!byDepth[lv]) byDepth[lv] = [];
        byDepth[lv].push(list[d]);
      }
      return Object.keys(byDepth).map(Number).sort(function (a, b) { return a - b; }).map(function (lv, idx) {
        var items = byDepth[lv];
        return {
          stepIndex: idx + 1,
          label: lv === 0 ? "前置起步" : ("第 " + (idx + 1) + " 波（接续前一步）"),
          isParallel: items.length > 1,
          items: items
        };
      });
    }

    // 2. Otherwise group cleanly by explicit phase/wave markers in titles
    var bucketMap = {};
    var matchedCount = 0;
    for (var b = 0; b < list.length; b += 1) {
      var bInfo = inferWaveBucket(list[b]);
      if (bInfo) matchedCount += 1;
      var resolved = bInfo || { key: "general-step", rank: 50, label: "推进任务" };
      if (!bucketMap[resolved.key]) {
        bucketMap[resolved.key] = { key: resolved.key, rank: resolved.rank, label: resolved.label, items: [] };
      }
      bucketMap[resolved.key].items.push(list[b]);
    }
    var bucketKeys = Object.keys(bucketMap);
    if (matchedCount > 0 && bucketKeys.length >= 2) {
      return bucketKeys.map(function (k) { return bucketMap[k]; })
        .sort(function (a, b) { return a.rank - b.rank; })
        .map(function (bk, idx) {
          return {
            stepIndex: idx + 1,
            label: bk.label,
            isParallel: bk.items.length > 1,
            items: bk.items
          };
        });
    }

    // 3. Fallback when a track has no phase labels: cleanly present as one ordered sequence/parallel group
    return [{
      stepIndex: 1,
      label: list.length > 1 ? "同主线任务" : "执行步骤",
      isParallel: list.length > 1,
      items: list
    }];
  };

  var renderEngineeringFlowHtml = function (entries) {
    if (!entries.length) {
      return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--exo-ink-tertiary);padding:8px 2px">' +
        '<span>当前筛选下暂无任务。</span>' +
        '<button type="button" class="btn-mini" data-ticket-filter="all">查看全部 (' + all.length + ')</button>' +
      '</div>';
    }
    // Group by Blueprint Engineering Track (nodeId)
    var trackMap = {};
    var trackOrder = [];
    for (var i = 0; i < entries.length; i += 1) {
      var ent = entries[i];
      var nid = String((ent.ticket && ent.ticket.nodeId) || "__unassigned__").trim() || "__unassigned__";
      if (!trackMap[nid]) {
        var ndObj = bpNodes.find(function (n) { return n && n.id === nid; }) || null;
        var ndTitle = typeof resolveFriendlyNodeTitle === "function"
          ? resolveFriendlyNodeTitle(nid, bpNodes)
          : (nid === "__unassigned__" ? "独立任务与临时事项" : (bpNodeTitleById[nid] || sanitizePlainCopy(nid)));
        var ndSummary = ndObj && ndObj.summary ? sanitizePlainCopy(String(ndObj.summary)) : "";
        trackMap[nid] = {
          nodeId: nid,
          title: ndTitle,
          rawNodeId: nid !== "__unassigned__" ? nid : "",
          summary: ndSummary,
          entries: [],
          doneCnt: 0,
          activeCnt: 0,
          reviewCnt: 0,
          blockedCnt: 0,
          todoCnt: 0
        };
        trackOrder.push(trackMap[nid]);
      }
      var tr = trackMap[nid];
      tr.entries.push(ent);
      if (ent.colKey === "done") tr.doneCnt += 1;
      else if (ent.colKey === "inReview") { tr.reviewCnt += 1; tr.activeCnt += 1; }
      else if (ent.colKey === "blocked") { tr.blockedCnt += 1; tr.activeCnt += 1; }
      else if (ent.colKey === "inProgress") { tr.activeCnt += 1; }
      else { tr.todoCnt += 1; }
    }

    // Active / incomplete tracks first, 100% completed historical tracks cleanly folded below
    var activeTracks = [];
    var completedTracks = [];
    for (var tIdx = 0; tIdx < trackOrder.length; tIdx += 1) {
      var curTr = trackOrder[tIdx];
      if (curTr.doneCnt === curTr.entries.length && activeFilter === "all") {
        completedTracks.push(curTr);
      } else {
        activeTracks.push(curTr);
      }
    }

    var renderTrackInner = function (tr) {
      var waves = buildTrackWaves(tr.entries);
      return '<div class="tk-wave-flow">' +
        waves.map(function (w, wIdx) {
          var allDoneW = w.items.every(function (x) { return x.colKey === "done"; });
          var hasHotW = w.items.some(function (x) { return x.colKey === "inReview" || x.colKey === "inProgress" || x.colKey === "blocked"; });
          var dotCls = allDoneW ? "is-done" : (hasHotW ? "is-active" : "is-todo");
          var badgeHtml = w.isParallel
            ? '<span class="pill-chip teal">并行 ' + w.items.length + ' 路</span>'
            : '<span class="pill-chip">单步</span>';
          var waveStatusText = allDoneW
            ? "已完成"
            : (hasHotW ? "当前推进" : "待接续");
          return '<div class="tk-wave-step ' + dotCls + '">' +
            '<div class="tk-wave-rail" aria-hidden="true">' +
              '<span class="tk-wave-node"></span>' +
              (wIdx < waves.length - 1 ? '<span class="tk-wave-line"></span>' : '') +
            '</div>' +
            '<div class="tk-wave-content">' +
              '<div class="tk-wave-head">' +
                '<div class="tk-wave-head-left">' +
                  '<span class="tk-wave-step-idx exo-num">第 ' + w.stepIndex + ' 步</span>' +
                  '<span class="tk-wave-title">' + escapeHtml(w.label) + '</span>' +
                  badgeHtml +
                '</div>' +
                '<span class="tk-wave-state">' + escapeHtml(waveStatusText) + '</span>' +
              '</div>' +
              '<div class="tk-wave-grid' + (w.items.length === 1 ? ' is-single' : (w.items.length === 4 ? ' is-quad' : '')) + '">' +
                w.items.map(function (it) { return renderOneTicketCard(it, { hideNodeMeta: true, compact: true }); }).join("") +
              '</div>' +
            '</div>' +
          '</div>';
        }).join("") +
      '</div>';
    };

    var outParts = [];
    for (var a = 0; a < activeTracks.length; a += 1) {
      var atr = activeTracks[a];
      var aPct = atr.entries.length > 0 ? Math.round((atr.doneCnt / atr.entries.length) * 100) : 0;
      var statusBadges = [];
      if (atr.blockedCnt > 0) statusBadges.push('<span class="pill-chip alert">阻塞 ' + atr.blockedCnt + '</span>');
      if (atr.reviewCnt > 0) statusBadges.push('<span class="pill-chip amber">待验收 ' + atr.reviewCnt + '</span>');
      if (atr.todoCnt > 0) statusBadges.push('<span class="pill-chip">待办 ' + atr.todoCnt + '</span>');
      if (atr.doneCnt > 0) statusBadges.push('<span class="pill-chip ok">已完成 ' + atr.doneCnt + '</span>');
      outParts.push(
        '<section class="tk-track" data-tk-track-node="' + escapeHtml(atr.nodeId) + '">' +
          '<div class="tk-track-head">' +
            '<div class="tk-track-title-wrap">' +
              '<div class="tk-track-title"' + (atr.rawNodeId ? (' title="' + escapeHtml(atr.title + " (" + atr.rawNodeId + ")") + '"') : '') + '>' + escapeHtml(atr.title) + '</div>' +
              (atr.summary ? '<div class="tk-track-summary">' + escapeHtml(atr.summary) + '</div>' : '') +
            '</div>' +
            '<div class="tk-track-head-right">' +
              '<div class="tk-track-badges exo-num">' + statusBadges.join("") + '</div>' +
              (atr.nodeId !== "__unassigned__"
                ? '<button type="button" class="btn-mini" data-tk-jump-outline="' + escapeHtml(atr.nodeId) + '">看本章大纲</button>'
                : '') +
            '</div>' +
          '</div>' +
          '<div class="tk-track-bar" aria-label="主线完成度 ' + aPct + '%"><div class="tk-track-bar-fill" style="width:' + aPct + '%"></div></div>' +
          renderTrackInner(atr) +
        '</section>'
      );
    }

    if (completedTracks.length > 0) {
      var doneTotalInFold = completedTracks.reduce(function (acc, item) { return acc + item.entries.length; }, 0);
      outParts.push(
        '<div class="tk-done-tracks-wrap">' +
          '<div class="tk-done-tracks-label">已完成的历史工程主线（' + completedTracks.length + ' 条 · 共 ' + doneTotalInFold + ' 项）</div>' +
          completedTracks.map(function (ctr) {
            return '<details class="tk-track-done">' +
              '<summary class="tk-track-done-summary">' +
                '<span class="tk-track-done-left">' +
                  '<span class="pill-chip ok">已完成</span>' +
                  '<span class="tk-track-done-title">' + escapeHtml(ctr.title) + '</span>' +
                '</span>' +
                '<span class="tk-track-done-count exo-num">' + ctr.doneCnt + '/' + ctr.entries.length + ' 项 · 展开脉络</span>' +
              '</summary>' +
              '<div style="padding-top:10px">' + renderTrackInner(ctr) + '</div>' +
            '</details>';
          }).join("") +
        '</div>'
      );
    }

    return outParts.join("");
  };

  var bodyHtml = viewMode === "flat"
    ? (filtered.length > 0
        ? '<div class="tk-flat-list">' + filtered.map(function (entry) { return renderOneTicketCard(entry, { hideNodeMeta: false, compact: false }); }).join("") + '</div>'
        : '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;font-size:12.5px;color:var(--exo-ink-tertiary);padding:4px 0">' +
            '<span>当前筛选下暂无任务。</span>' +
            '<button type="button" class="btn-mini" data-ticket-filter="all">查看全部 (' + all.length + ')</button>' +
          '</div>')
    : renderEngineeringFlowHtml(filtered);

  box.innerHTML =
    progressStripHtml +
    (!filterBar ? ('<div class="tk-filter-bar" role="tablist" aria-label="按状态筛选任务">' + filterHtml + '</div>') : '') +
    bodyHtml;
}

/* ===== View 4: Multi-AI Collaboration Stage (Lanes + Artifacts + Topic Tasks + Ready Results) ===== */
function renderCollabStage() {
  var box = $("collabContent");
  if (!box) return;
  var lanes = getMergedCollabLanes();
  var tg = (state.surface && state.surface.taskGlass) || {};
  var artifacts = Array.isArray(tg.artifacts) ? tg.artifacts : [];
  var handoffs = Array.isArray(state.handoffInbox) ? state.handoffInbox : [];
  var thoughts = Array.isArray(state.thoughtTopics) ? state.thoughtTopics.filter(Boolean) : [];
  var topics = Array.isArray(state.topicTasks) ? state.topicTasks.filter(Boolean) : [];
  var readyItems = (Array.isArray(state.handoffReadyItems) ? state.handoffReadyItems : [])
    .filter(function (item) { return item && item.acked !== true; });

  var stalledCnt = lanes.filter(function (l) { return l.laneState === "stalled"; }).length;
  var doneLanes = lanes.filter(function (l) { return l.laneState === "done"; });
  var liveLanes = lanes.filter(function (l) { return l.laneState !== "done"; });

  var tkSnap = (state.wbState && state.wbState.tickets) || null;
  var tkCols = (tkSnap && tkSnap.columns && typeof tkSnap.columns === "object") ? tkSnap.columns : {};
  var tkBacklog = Array.isArray(tkCols.backlog) ? tkCols.backlog.length : 0;
  var tkInProg = Array.isArray(tkCols.inProgress) ? tkCols.inProgress.length : (Array.isArray(tkCols.in_progress) ? tkCols.in_progress.length : 0);
  var tkInRev = Array.isArray(tkCols.inReview) ? tkCols.inReview.length : (Array.isArray(tkCols.in_review) ? tkCols.in_review.length : 0);
  var tkDone = Array.isArray(tkCols.done) ? tkCols.done.length : 0;
  var tkBlocked = Array.isArray(tkCols.blocked) ? tkCols.blocked.length : 0;
  var totalTk = tkBacklog + tkInProg + tkInRev + tkDone + tkBlocked;

  var l0Summary = [];
  if (lanes.length > 0) l0Summary.push("已完成 " + doneLanes.length + "/" + lanes.length);
  if (stalledCnt > 0) l0Summary.push(stalledCnt + " 路静置中");
  if (thoughts.length > 0) l0Summary.push("专题讨论 " + thoughts.length + " 项");
  if (topics.length > 0) l0Summary.push("自由话题 " + topics.length + " 项");
  if (readyItems.length > 0) l0Summary.push("待查看成果 " + readyItems.length + " 项");
  if (l0Summary.length === 0) l0Summary.push("当前暂无运行中的协同任务");

  var l0Html =
    '<div class="section-head">' +
      '<div class="section-title">' +
        '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>' +
        '<span>工作流</span>' +
      '</div>' +
      '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini wide-popout-hint" data-open-wide="collab">&#8599; 宽屏打开</button>' +
      '</div>' +
    '</div>' +
    '<div class="collab-l0-bar">' +
      '<div>' +
        '<div style="font-size:14px;font-weight:560">' + escapeHtml(sanitizePlainCopy(tg.goal || "多 AI 进展")) + '</div>' +
        '<div style="font-size:12.5px;color:var(--exo-ink-secondary)">' + escapeHtml(l0Summary.join(" · ")) + '</div>' +
      '</div>' +
    '</div>';

  var loopRailHtml = (totalTk > 0 || tg.lastActionSummary)
    ? '<div class="panel-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
        '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px">' +
          '<span class="pill-chip">1. 待分配 ' + tkBacklog + '</span>' +
          '<span style="color:var(--exo-ink-tertiary)">&#8594;</span>' +
          '<span class="pill-chip ' + (tkInProg > 0 ? 'ok' : '') + '">2. 进行中 ' + tkInProg + '</span>' +
          '<span style="color:var(--exo-ink-tertiary)">&#8594;</span>' +
          '<span class="pill-chip ' + (tkInRev > 0 ? 'amber' : 'ok') + '">3. 待验收 ' + tkInRev + ' / 已完成 ' + tkDone + '</span>' +
          (tkBlocked > 0 ? ('<span class="pill-chip alert">卡点 ' + tkBlocked + '</span>') : '') +
        '</div>' +
        (tg.lastActionSummary ? ('<span style="font-size:12px;color:var(--exo-ink-secondary)">最新：' + escapeHtml(sanitizePlainCopy(tg.lastActionSummary)) + '</span>') : '') +
      '</div>'
    : '';

  var artHtml = artifacts.length > 0
    ? '<div>' +
        '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-tertiary);margin-bottom:8px">产出文件</div>' +
        '<div class="artifact-chip-strip">' + artifacts.map(function (a) {
          return '<button type="button" class="artifact-chip" data-jump-view="' + (a.kind === "preview" ? "preview" : "blueprint") + '">' +
            '<span class="pill-chip tool">' + escapeHtml(a.kind === "preview" ? "预览" : (a.kind === "test" ? "验证" : "产物")) + '</span>' +
            '<span>' + escapeHtml(a.label || "产出项") + '</span>' +
          '</button>';
        }).join("") + '</div>' +
      '</div>'
    : '';

  var topicAndReadyHtml = renderTopicAndReadyCardsHtml({ compact: false });

  var stateMetaMap = {
    stalled: { label: "静置较久", pill: "amber", cardCls: "is-nudged", dotState: "nudged" },
    active: { label: "处理中", pill: "ok", cardCls: "", dotState: "active" },
    waiting: { label: "等待上一步", pill: "", cardCls: "", dotState: "waiting" }
  };

  var cardsHtml = liveLanes.length > 0
    ? '<div class="lane-grid">' + liveLanes.map(function (l) {
        var meta = stateMetaMap[l.laneState] || stateMetaMap.active;
        var role = resolveRoleTheme(l.hostId || l.name, l.kind);
        var waitLine = l.laneState === "waiting"
          ? '等待前置步骤完成'
          : (l.laneState === "stalled"
            ? ('已静置 ' + formatRelativeSec(l.idleSeconds))
            : ('上次真实动作：' + formatRelativeSec(l.idleSeconds)));
        return '<article class="lane-card ' + meta.cardCls + '">' +
          '<div class="lane-card-head">' +
            '<div class="lane-actor">' +
              '<span class="exo-avatar ' + role.cls + (role.isOrgan ? ' is-organ' : '') + '" data-state="' + escapeHtml(meta.dotState) + '">' + role.abbr + '<span class="exo-presence-dot"></span></span>' +
              '<div style="min-width:0">' +
                '<div class="lane-name">' + escapeHtml(sanitizePlainCopy(l.name)) + '</div>' +
                '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(l.hostId ? friendlyHostName(l.hostId, l.hostId) : "本机协同") + '</div>' +
              '</div>' +
            '</div>' +
            '<span class="pill-chip ' + meta.pill + '">' + escapeHtml(meta.label) + '</span>' +
          '</div>' +
          '<div class="lane-step">' + escapeHtml(l.step) + '</div>' +
          '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)" class="exo-num">' + escapeHtml(waitLine) + (l.reworkRound > 0 ? (' · 第 ' + l.reworkRound + ' 轮返工') : '') + '</div>' +
        '</article>';
      }).join("") + '</div>'
    : ((thoughts.length > 0 || topics.length > 0 || readyItems.length > 0 || doneLanes.length > 0)
      ? ''
      : '<div class="panel-card" style="font-size:13px;color:var(--exo-ink-secondary)">当前项目与自由话题暂无并行任务；可在首页顶部一句话直接发起。</div>');

  var doneFoldHtml = doneLanes.length > 0
    ? '<details class="lane-done-fold"><summary style="cursor:pointer;font-weight:520">已完成（' + doneLanes.length + ' 项 · 点击展开）</summary>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
        doneLanes.map(function (d) { return '<span class="pill-chip ok">' + escapeHtml(d.name) + '</span>'; }).join("") +
        '</div></details>'
    : '';

  var receiptLabels = {
    delivered_live: "已实时送达",
    queued_in_inbox: "已入收件箱",
    read: "已读",
    acked: "已读"
  };
  var railHtml = handoffs.length > 0
    ? '<div class="causal-rail">' +
        '<div style="font-size:13px;font-weight:560">交接记录</div>' +
        handoffs.slice(0, 8).map(function (h) {
          var stLabel = receiptLabels[h.deliveryStatus] || "已记录";
          return '<div class="causal-row">' +
            '<div><strong>' + escapeHtml(friendlyHostName(h.fromHost, h.fromHost)) + '</strong> &#8594; <span>' + escapeHtml(sanitizePlainCopy(h.title || "交接便笺")) + '</span></div>' +
            '<div style="display:inline-flex;align-items:center;gap:6px">' +
              '<span class="pill-chip ' + (h.deliveryStatus === "acked" || h.deliveryStatus === "delivered_live" ? 'ok' : '') + '">' + escapeHtml(stLabel) + '</span>' +
              '<span class="exo-num" style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(h.createdAt)) + '</span>' +
            '</div>' +
          '</div>';
        }).join("") +
      '</div>'
    : '';

  box.innerHTML = l0Html + loopRailHtml + topicAndReadyHtml + artHtml + cardsHtml + doneFoldHtml + railHtml;
}
