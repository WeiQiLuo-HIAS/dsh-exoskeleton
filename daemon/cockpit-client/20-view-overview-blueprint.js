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

function renderHomeStage() {
  var quietEl = $("homeQuietStrip");
  var decEl = $("pendingDecisionsCard");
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
        var fact2 = sanitizePlainCopy(item.changeSummary || item.waitingImpact || item.goal || "");
        cards.push(
          '<article class="decision-card" data-question-id="' + escapeHtml(qid) + '">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="decision-project">' + escapeHtml(item.projectName || curProjectName) + '</span>' +
                '<span class="pill-chip amber">待确认</span>' +
                '<span class="decision-title">' + escapeHtml(sanitizePlainCopy(item.topic || "待你确认")) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + escapeHtml(sanitizePlainCopy(item.question || item.summary || "请确认是否继续执行此步。")) + '</div>' +
              (fact2 ? '<div style="color:var(--exo-ink-tertiary);font-size:12px">' + escapeHtml(fact2) + '</div>' : '') +
            '</div>' +
            '<div class="decision-actions">' +
              opts.map(function (opt, oi) {
                var label = typeof opt === "string" ? opt : String(opt.label || opt.value || "确认");
                return '<button type="button" class="btn-mini' + (oi === 0 ? nextPrimaryCls() : '') + '" data-approve-qid="' + escapeHtml(qid) + '" data-approve-ans="' + escapeHtml(label) + '"' + (busy ? ' disabled' : '') + '>' + escapeHtml(busy ? '提交中…' : label) + '</button>';
              }).join("") +
              '<button type="button" class="btn-mini" data-snooze-qid="' + escapeHtml(qid) + '"' + (busy ? ' disabled' : '') + '>稍后再看</button>' +
            '</div>' +
          '</article>'
        );
      }

      if (folded) {
        cards.push('<article class="decision-card"><div class="decision-title">稍后再看 · ' + folded + ' 项待确认</div>' +
          gate.snoozedQuestions.map(function (q) {
            return '<div class="decision-actions"><span>' + escapeHtml(sanitizePlainCopy(q.question || q.topic)) + '</span>' +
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
                '<span class="decision-title">' + escapeHtml(sanitizePlainCopy(prop.title || "提议更新个人底色")) + '</span>' +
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
                '<span class="pill-chip host">交接便笺 · 来自 ' + escapeHtml(cleanFrom) + '</span>' +
                '<span class="decision-title">' + escapeHtml(rawTitle) + '</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + escapeHtml(rawBody) + '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              photoButtons(note) +
              '<button type="button" class="btn-mini' + nextPrimaryCls() + '" data-handoff-ack="' + escapeHtml(nid) + '"' + (nBusy ? ' disabled' : '') + '>' + (nBusy ? '签收中…' : '已读签收') + '</button>' +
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
        var summaryLine = sanitizePlainCopy(firstQ
          ? (firstQ.topic + "：" + firstQ.question)
          : (firstConf ? (confPrefix + firstConf.topic) : "存在待确认事项"));
        cards.push(
          '<article class="decision-card">' +
            '<div class="decision-line-1">' +
              '<div class="decision-title-group">' +
                '<span class="decision-project">' + escapeHtml(oGrp.projectName) + '</span>' +
                '<span class="pill-chip amber">其他项目待确认 (' + oTotal + ')</span>' +
              '</div>' +
            '</div>' +
            '<div class="decision-facts">' +
              '<div>' + escapeHtml(summaryLine) + '</div>' +
            '</div>' +
            '<div class="decision-actions">' +
              '<button type="button" class="btn-mini' + nextPrimaryCls() + '" data-switch-workspace="' + escapeHtml(oGrp.workspaceDir) + '">打开</button>' +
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

  // 3. Local AI Auto-Discovery Portal (shown cleanly ONLY when zero desktop AI hosts are connected)
  renderDesktopDiscoveryPortal(discEl);

  // 4. Projects Overview Cards (All neutral buttons -> zero green button spam)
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
          inProgressCount: Number(w.inProgressCount || 0),
          inReviewCount: Number(w.inReviewCount || 0),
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
    var cardsHtml = projects.map(function (proj) {
      var dir = String(proj.workspaceDir || "");
      var baseLabel = cleanHumanWorkspaceName(proj.projectName || proj.name, dir);
      var displayName = baseLabel;
      if (wsBaseCounts[baseLabel] > 1 && dir) {
        var parts = dir.replace(/\\/g, "/").replace(/\/+$/, "").split("/").filter(Boolean);
        var parentSeg = parts.length >= 2 ? parts[parts.length - 2].replace(/^\.+/, "") : "";
        if (parentSeg && !isNoiseDisplayName(parentSeg) && parentSeg.toLowerCase() !== baseLabel.toLowerCase()) {
          displayName = parentSeg + " / " + baseLabel;
        }
      }
      var isCur = Boolean(curWs && dir && dir.toLowerCase() === curWs.toLowerCase());
      var delayedGroup = ((ov && ov.needHumanByProject) || []).find(function (g) { return sameWorkspace(g.workspaceDir, dir); });
      var delayed = ((delayedGroup && delayedGroup.questions) || []).filter(function (q) { return q.snoozed; }).length;
      var pCnt = Math.max(0, Number(proj.pendingCount || 0) - delayed);
      var runCnt = Number(proj.inProgressCount || 0);
      var revCnt = Number(proj.inReviewCount || 0);
      var draftCnt = Number(proj.openDraftsCount || 0);
      var verCnt = Number(proj.verifiedCount || 0);
      var statusCls = pCnt > 0 ? "has-pending" : (runCnt > 0 ? "is-running" : "");
      var stateLabel = pCnt > 0
        ? '<span class="pill-chip amber">待确认 ' + pCnt + '</span>'
        : (runCnt > 0
          ? '<span class="pill-chip ok">进行中 ' + runCnt + '</span>'
          : (isCur ? '<span class="pill-chip">当前项目</span>' : '<span class="pill-chip">就绪</span>'));

      var summary = [];
      if (delayed) summary.push("稍后再看 " + delayed + " 项");
      if (revCnt > 0) summary.push("待验收 " + revCnt + " 项");
      if (draftCnt > 0) summary.push("待定草稿 " + draftCnt + " 条");
      if (verCnt > 0) summary.push("已验收 " + verCnt + " 项");
      if (summary.length === 0) summary.push(isCur ? "当前所在项目，进展平稳。" : "就绪中，点开即可继续。");

      return '<article class="ws-card ' + statusCls + (isCur ? ' is-current' : '') + '">' +
        '<div class="ws-card-bar"></div>' +
        '<div class="ws-card-head">' +
          '<div class="ws-card-name" title="' + escapeHtml(displayName) + '">' + escapeHtml(displayName) + '</div>' +
          stateLabel +
        '</div>' +
        '<div class="ws-card-summary">' + escapeHtml(summary.join(" · ")) + '</div>' +
        '<div class="ws-card-actions">' +
          (isCur
            ? '<button type="button" class="btn-mini" data-jump-view="blueprint">查看方案</button>'
            : '<button type="button" class="btn-mini" data-switch-workspace="' + escapeHtml(dir) + '">打开</button>') +
          (isCur
            ? '<button type="button" class="btn-mini" data-jump-view="preview">预览</button>'
            : '<button type="button" class="btn-mini" data-switch-workspace-view="preview" data-workspace-dir="' + escapeHtml(dir) + '">预览</button>') +
          '<button type="button" class="btn-mini" data-open-rooms="' + escapeHtml(dir) + '">群聊</button>' +
        '</div>' +
      '</article>';
    }).join("");

    wsEl.innerHTML =
      '<div class="section-head" style="margin-bottom:10px">' +
        '<div>' +
          '<div class="section-title">全部项目</div>' +
          '<div class="section-sub">' + escapeHtml(sanitizePlainCopy((ov && ov.summaryLine) ? ov.summaryLine : "按项目独立保存方案、预览与历史版本，点开即可继续。")) + '</div>' +
        '</div>' +
        '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
          (syncError ? '<button type="button" class="btn-mini" data-retry-workspace>重新同步</button>' : '') +
          '<button type="button" class="btn-mini" data-open-modal="createSpaceModal">新建项目</button>' +
        '</div>' +
      '</div>' +
      (cardsHtml
        ? '<div class="ws-grid">' + cardsHtml + '</div>'
        : '<div class="panel-card" style="font-size:13px;color:var(--exo-ink-secondary)">当前仅挂载默认项目，打开本地文件夹或新建项目后会在这里展示。</div>');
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
        '<div style="font-size:12.5px;font-weight:540">粘贴接口密钥</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<input type="password" class="exo-input" id="directBrainKeyInput" style="flex:1;min-width:200px" placeholder="粘贴接口密钥，仅保存在本机" autocomplete="off" />' +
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
          '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.55">无需填写接口密钥，直接复用你本机浏览器已登录的 ChatGPT / Claude / Gemini / DeepSeek / Kimi / 豆包 / 通义千问；或连接手机 ShellMind 随时查看电脑进展。</div>' +
          '<div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:2px">' +
            '<button type="button" class="' + webBtnCls + '" data-open-modal="webAiModal">连接网页版 AI</button>' +
            '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机 ShellMind</button>' +
            '<button type="button" class="btn-mini" id="openKitsFromDiscoverBtn" data-open-kits="1">离线教具</button>' +
          '</div>' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;flex-direction:column;gap:8px">' +
        '<div style="font-size:13px;font-weight:600;color:var(--exo-ink-primary)">不连 AI 也能用的本地工具</div>' +
        '<div class="starter-grid">' +
          '<button type="button" class="starter-card" data-jump-view="vault"><div class="starter-card-title">历史版本与一键恢复</div><div class="starter-card-desc">普通文件夹也能随时恢复上一步，不怕改乱原件。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="pref"><div class="starter-card-title">每次换 AI 都要重新交代我的习惯，先帮我记一条</div><div class="starter-card-desc">把常用偏好保存在这台电脑，后续接入的 AI 自动沿用。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="kits"><div class="starter-card-title">帮我给一段论文或报告去 AI 味儿</div><div class="starter-card-desc">离线论文去 AI 味教具，免联网打开 5 篇教程并当场检测。</div></button>' +
          '<button type="button" class="starter-card" data-starter-action="blueprint"><div class="starter-card-title">我有件要反复微调的活（比如调音场、改长稿）</div><div class="starter-card-desc">查看项目方案、待定草稿和任务进度，给具体章节留批注。</div></button>' +
          '<button type="button" class="starter-card" id="starterMobileCard" data-starter-action="mobile" data-requires-mobile="1" title="点击打开手机配对与连接向导"><div class="starter-card-title">我想拿手机随时看着电脑干活</div><div class="starter-card-desc">支持局域网直连或公网加密中转，双端同步确认。</div><div class="starter-card-status">' + (isMobileOnline() ? '手机已连接' : '点击扫码或配置连接向导') + '</div></button>' +
        '</div>' +
      '</div>' +

      '<details class="discover-fallback-details"' + (state.wantDirectBrainForm ? ' open' : '') + '>' +
        '<summary style="cursor:pointer;user-select:none">备用：手动填写接口密钥直接聊天</summary>' +
        '<div style="margin-top:8px;display:flex;flex-direction:column;gap:8px">' +
          '<div><button type="button" class="btn-mini" id="toggleDirectBrainBtn">用接口密钥直接聊天</button></div>' +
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

function isBlueprintNodeExpanded(nodeId, rootIndex) {
  var map = state.bpExpandedIds || {};
  if (Object.prototype.hasOwnProperty.call(map, nodeId)) return Boolean(map[nodeId]);
  if (state.bpExpandAllMode === "all") return true;
  if (state.bpExpandAllMode === "none") return false;
  return rootIndex < 3;
}

function renderBlueprintStage() {
  var bp = (state.wbState && state.wbState.blueprint) || null;
  var nodes = (bp && Array.isArray(bp.nodes)) ? bp.nodes : [];
  var scratchpad = (bp && Array.isArray(bp.scratchpad)) ? bp.scratchpad : [];

  if ($("bpCountBadge")) $("bpCountBadge").textContent = nodes.length + " 节";
  if ($("bpDraftCountBadge")) {
    $("bpDraftCountBadge").textContent = scratchpad.length + " 条待定";
    $("bpDraftCountBadge").classList.toggle("hidden", scratchpad.length === 0);
  }

  var sortOrder = state.bpSortOrder === "outline" ? "outline" : "newest";
  var sortBtns = document.querySelectorAll("[data-bp-sort]");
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
  if (!treeBox || !draftsBox) return;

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

  // Right Independent Sticky Scratchpad Column (auto-top collapsible bar on <= 640px narrow viewports)
  var isNarrowBp = typeof window !== "undefined" && typeof window.innerWidth === "number" && window.innerWidth <= 640;
  var draftsHtml = scratchpad.length > 0
    ? scratchpad.map(function (dr) {
        var did = String(dr.id || "");
        var busy = Boolean(state.draftActionBusy[did]);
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
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:6px 0">暂无待定草稿。讨论中暂未定稿的想法会独立收在这里，不打乱左侧正文。</div>';

  var recentUndoHtml = state.recentAdoptedDrafts.length > 0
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
        '<div style="display:inline-flex;align-items:center;gap:7px"><span style="font-size:13.5px;font-weight:560">待定草稿</span><span class="pill-chip ' + (scratchpad.length > 0 ? 'amber' : '') + '">' + scratchpad.length + ' 条</span></div>' +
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
  var box = $("ticketBoardBox");
  if (!box) return;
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
  for (var i = 0; i < colMap.length; i += 1) {
    var list = colMap[i].items;
    for (var j = 0; j < list.length; j += 1) {
      var t = list[j];
      if (!t) continue;
      if (t.held === true || t.hold === true) heldCount += 1;
      all.push({ ticket: t, colLabel: colMap[i].label, colKey: colMap[i].key });
    }
  }
  if (badge) badge.textContent = all.length + " 单";
  if (relAllBtn) relAllBtn.classList.toggle("hidden", heldCount === 0);
  if (sumRow) {
    sumRow.innerHTML =
      '<span class="pill-chip">进行中 ' + inProg.length + '</span>' +
      '<span class="pill-chip amber">待验收 ' + inRev.length + '</span>' +
      '<span class="pill-chip ok">已完成 ' + done.length + '</span>';
  }
  if (!all.length) {
    box.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">当前项目暂无工单记录。</div>';
    return;
  }
  box.innerHTML = all.map(function (entry) {
    var t = entry.ticket;
    var tid = String(t.ticketId || t.id || "");
    var title = String(t.title || t.goal || tid || "未命名工单");
    var isHeld = t.held === true || t.hold === true;
    var busy = Boolean(state.releasingTicketIds[tid] || state.releasingTicketIds.__ALL__);
    var tags = '<span class="pill-chip ' + (entry.colKey === "done" ? "ok" : (entry.colKey === "blocked" ? "alert" : "")) + '">' + escapeHtml(entry.colLabel) + '</span>';
    if (t.lastVerification && t.lastVerification.verdict) {
      var passFresh = t.lastVerification.verdict === "pass" && !t.lastVerification.staleForCurrentVersion;
      tags += '<span class="pill-chip ' + (passFresh ? 'ok' : 'amber') + '">' + escapeHtml(passFresh ? "独立验收通过" : (t.lastVerification.verdict === "fail" ? "验收未过" : "待复验")) + '</span>';
    }
    if (t.reworkCount > 0) tags += '<span class="pill-chip amber">第 ' + t.reworkCount + ' 轮返工</span>';
    if (isHeld) tags += '<span class="pill-chip amber">待派暂存</span>';
    return '<div class="tk-item">' +
      '<div class="tk-item-head">' +
        '<div class="tk-item-title">' + escapeHtml(tid ? (tid + " · " + title) : title) + '</div>' +
        (isHeld ? '<button type="button" class="btn-mini primary" data-ticket-release="' + escapeHtml(tid) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '开闸中' : '一键开闸') + '</button>' : '') +
      '</div>' +
      '<div class="tk-tags">' + tags + '</div>' +
    '</div>';
  }).join("");
}

/* ===== View 4: Multi-AI Collaboration Stage (Lanes + Artifacts + Causal Rail) ===== */
function renderCollabStage() {
  var box = $("collabContent");
  if (!box) return;
  var lanes = getMergedCollabLanes();
  var tg = (state.surface && state.surface.taskGlass) || {};
  var artifacts = Array.isArray(tg.artifacts) ? tg.artifacts : [];
  var handoffs = Array.isArray(state.handoffInbox) ? state.handoffInbox : [];

  var stalledCnt = lanes.filter(function (l) { return l.laneState === "stalled"; }).length;
  var doneLanes = lanes.filter(function (l) { return l.laneState === "done"; });
  var liveLanes = lanes.filter(function (l) { return l.laneState !== "done"; });

  var l0Summary = [];
  if (lanes.length > 0) l0Summary.push("已完成 " + doneLanes.length + "/" + lanes.length);
  if (stalledCnt > 0) l0Summary.push(stalledCnt + " 路静置中");
  if (l0Summary.length === 0) l0Summary.push("当前无并发协同成员运行");

  var l0Html =
    '<div class="section-head">' +
      '<div class="section-title">' +
        '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>' +
        '<span>任务进度</span>' +
      '</div>' +
      '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini wide-popout-hint" data-open-wide="collab">&#8599; 宽屏打开</button>' +
      '</div>' +
    '</div>' +
    '<div class="collab-l0-bar">' +
      '<div>' +
        '<div style="font-size:14px;font-weight:560">' + escapeHtml(tg.goal || "多 AI 协同态势") + '</div>' +
        '<div style="font-size:12.5px;color:var(--exo-ink-secondary)">' + escapeHtml(l0Summary.join(" · ")) + '</div>' +
      '</div>' +
    '</div>';

  var artHtml = artifacts.length > 0
    ? '<div>' +
        '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-tertiary);margin-bottom:8px">阶段真产物直达</div>' +
        '<div class="artifact-chip-strip">' + artifacts.map(function (a) {
          return '<button type="button" class="artifact-chip" data-jump-view="' + (a.kind === "preview" ? "preview" : "blueprint") + '">' +
            '<span class="pill-chip tool">' + escapeHtml(a.kind === "preview" ? "预览" : (a.kind === "test" ? "验证" : "产物")) + '</span>' +
            '<span>' + escapeHtml(a.label || "产出项") + '</span>' +
          '</button>';
        }).join("") + '</div>' +
      '</div>'
    : '';

  var stateMetaMap = {
    stalled: { label: "静置较久", pill: "amber", cardCls: "is-nudged", dotState: "nudged" },
    active: { label: "真在干活", pill: "ok", cardCls: "", dotState: "active" },
    waiting: { label: "正常等前置", pill: "", cardCls: "", dotState: "waiting" }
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
                '<div class="lane-name">' + escapeHtml(l.name) + '</div>' +
                '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(l.hostId ? friendlyHostName(l.hostId, l.hostId) : "本机协同") + '</div>' +
              '</div>' +
            '</div>' +
            '<span class="pill-chip ' + meta.pill + '">' + escapeHtml(meta.label) + '</span>' +
          '</div>' +
          '<div class="lane-step">' + escapeHtml(l.step) + '</div>' +
          '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)" class="exo-num">' + escapeHtml(waitLine) + (l.reworkRound > 0 ? (' · 第 ' + l.reworkRound + ' 轮返工') : '') + '</div>' +
        '</article>';
      }).join("") + '</div>'
    : '<div class="panel-card" style="font-size:13px;color:var(--exo-ink-secondary)">当前所有协同成员均已安静空闲或交卷。</div>';

  var doneFoldHtml = doneLanes.length > 0
    ? '<details class="lane-done-fold"><summary style="cursor:pointer;font-weight:520">已交卷（' + doneLanes.length + ' 位已完成 · 点击展开）</summary>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-top:8px">' +
        doneLanes.map(function (d) { return '<span class="pill-chip ok">' + escapeHtml(d.name) + '</span>'; }).join("") +
        '</div></details>'
    : '';

  var receiptLabels = {
    delivered_live: "已实时送达",
    queued_in_inbox: "已入收件箱",
    read: "已读",
    acked: "已签收"
  };
  var railHtml = '<div class="causal-rail">' +
    '<div style="font-size:13px;font-weight:560">紧凑因果交接轨</div>' +
    (handoffs.length > 0
      ? handoffs.slice(0, 8).map(function (h) {
          var stLabel = receiptLabels[h.deliveryStatus] || "已记录";
          return '<div class="causal-row">' +
            '<div><strong>' + escapeHtml(friendlyHostName(h.fromHost, h.fromHost)) + '</strong> &#8594; <span>' + escapeHtml(h.title || "交接便笺") + '</span></div>' +
            '<div style="display:inline-flex;align-items:center;gap:6px">' +
              '<span class="pill-chip ' + (h.deliveryStatus === "acked" || h.deliveryStatus === "delivered_live" ? 'ok' : '') + '">' + escapeHtml(stLabel) + '</span>' +
              '<span class="exo-num" style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(formatTime(h.createdAt)) + '</span>' +
            '</div>' +
          '</div>';
        }).join("")
      : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂无跨会话交接流转记录。</div>') +
  '</div>';

  var tkSnap = (state.wbState && state.wbState.tickets) || null;
  var tkCols = (tkSnap && tkSnap.columns && typeof tkSnap.columns === "object") ? tkSnap.columns : {};
  var tkBacklog = Array.isArray(tkCols.backlog) ? tkCols.backlog.length : 0;
  var tkInProg = Array.isArray(tkCols.inProgress) ? tkCols.inProgress.length : (Array.isArray(tkCols.in_progress) ? tkCols.in_progress.length : 0);
  var tkInRev = Array.isArray(tkCols.inReview) ? tkCols.inReview.length : (Array.isArray(tkCols.in_review) ? tkCols.in_review.length : 0);
  var tkDone = Array.isArray(tkCols.done) ? tkCols.done.length : 0;
  var tkBlocked = Array.isArray(tkCols.blocked) ? tkCols.blocked.length : 0;
  var loopRailHtml =
    '<div class="panel-card" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">' +
      '<div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12.5px">' +
        '<span class="pill-chip">1. 主脑派活 · 待办 ' + tkBacklog + '</span>' +
        '<span style="color:var(--exo-ink-tertiary)">&#8594;</span>' +
        '<span class="pill-chip ' + (tkInProg > 0 ? 'ok' : '') + '">2. 工人干活 · 进行中 ' + tkInProg + '</span>' +
        '<span style="color:var(--exo-ink-tertiary)">&#8594;</span>' +
        '<span class="pill-chip ' + (tkInRev > 0 ? 'amber' : 'ok') + '">3. 独立验收 · 待验 ' + tkInRev + ' / 通过 ' + tkDone + '</span>' +
        (tkBlocked > 0 ? ('<span class="pill-chip alert">卡点 ' + tkBlocked + '</span>') : '') +
      '</div>' +
      (tg.lastActionSummary ? ('<span style="font-size:12px;color:var(--exo-ink-secondary)">最新：' + escapeHtml(sanitizePlainCopy(tg.lastActionSummary)) + '</span>') : '') +
    '</div>';

  box.innerHTML = l0Html + loopRailHtml + artHtml + cardsHtml + doneFoldHtml + railHtml;
}
