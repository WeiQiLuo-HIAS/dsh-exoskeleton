/* Exoskeleton Cockpit Client: Safe Undo, Memory Actions, Mobile/FRP Pairing, Policy, Cmd+K, Kits & Classic Shim */
/* ===== Safe Git Undo & Poka-Yoke Gates ===== */
function isCommitRevertable(commit) {
  return Boolean(commit && typeof commit.hash === "string" && commit.hash.length >= 7 && commit.canRevert !== false);
}

function formatFriendlyDirtyFilesMeta(dirtyFiles) {
  var list = Array.isArray(dirtyFiles) ? dirtyFiles : [];
  if (!list.length) return "自动备份并恢复干净";
  var out = [];
  var seen = {};
  for (var i = 0; i < list.length; i += 1) {
    var raw = String(list[i] || "").trim().replace(/\\/g, "/").replace(/^"+|"+$/g, "");
    if (!raw) continue;
    var label = raw;
    if (raw === ".workbench" || raw.indexOf(".workbench/") === 0 || raw.indexOf("/.workbench/") >= 0) {
      label = "项目配置与方案文件";
    } else if (/^(?:\.[^/]+)(?:\/|$)/.test(raw)) {
      label = "项目隐藏配置文件";
    }
    if (!seen[label]) {
      seen[label] = true;
      out.push(label);
    }
  }
  if (!out.length) return "自动备份并恢复干净";
  return out.length > 5 ? (out.slice(0, 5).join("、") + " 等") : out.join("、");
}

function getUndoAvailability() {
  var u = state.undo;
  if (state.reverting) {
    return { canRevert: false, stateKind: "busy", undoKind: "", buttonLabel: "恢复中…", statusText: "正在安全恢复中…", descText: "请稍候", dirtyCount: 0, dirtyFiles: [], latest: null };
  }
  if (!u) {
    return { canRevert: false, stateKind: "loading", undoKind: "", buttonLabel: "恢复上一步", statusText: "正在检查历史版本记录…", descText: "", dirtyCount: 0, dirtyFiles: [], latest: null };
  }
  if (!u.isGitRepo) {
    var snaps = Array.isArray(u.snapshots) ? u.snapshots : [];
    if (snaps.length > 0) {
      return {
        canRevert: true,
        stateKind: "local_snapshot_ready",
        undoKind: "local_snapshot",
        buttonLabel: "恢复上一步",
        statusText: "已开启本地轻量备份（" + snaps.length + " 个历史版本）",
        descText: "普通文件夹也能随时恢复上一步，恢复前会自动备份当前文件。",
        dirtyCount: 0,
        dirtyFiles: [],
        latest: snaps[0]
      };
    }
    return {
      canRevert: false,
      stateKind: "non_git",
      undoKind: "",
      buttonLabel: "恢复上一步",
      statusText: "已开启本地轻量备份（暂无可恢复版本）",
      descText: "普通文件夹也能随时恢复上一步，改文件前点「创建备份」即可留存历史版本。",
      dirtyCount: 0,
      dirtyFiles: [],
      latest: null
    };
  }
  if (u.clean === false && u.canUndo) {
    return {
      canRevert: true,
      stateKind: "dirty_ready",
      undoKind: "worktree_dirty",
      buttonLabel: "恢复未提交 (" + (u.dirtyCount || 0) + ")",
      statusText: "检测到未提交改动",
      descText: "将自动备份到暂存记录并恢复到上一步状态。",
      dirtyCount: Number(u.dirtyCount || 0),
      dirtyFiles: Array.isArray(u.dirtyFiles) ? u.dirtyFiles : [],
      latest: null
    };
  }
  var commits = Array.isArray(u.commits) ? u.commits : [];
  var latest = commits.find(isCommitRevertable) || null;
  if (latest) {
    return {
      canRevert: true,
      stateKind: "ready",
      undoKind: "commit_revert",
      buttonLabel: "恢复上一步",
      statusText: "可随时无损恢复最近改动",
      descText: "恢复操作会保留完整历史记录，不会丢失原件。",
      dirtyCount: 0,
      dirtyFiles: [],
      latest: latest
    };
  }
  return { canRevert: false, stateKind: "clean_empty", undoKind: "", buttonLabel: "恢复上一步", statusText: "当前无未保存改动，暂无可恢复版本", descText: "产生新的文件改动或备份后可在此随时恢复。", dirtyCount: 0, dirtyFiles: [], latest: null };
}

function renderUndoPanel() {
  var box = $("undoListBox");
  var summary = $("undoNoteText");
  var btn = $("previewRevertBtn");
  var avail = getUndoAvailability();
  if (btn) {
    btn.disabled = !avail.canRevert;
    btn.setAttribute("aria-disabled", avail.canRevert ? "false" : "true");
    btn.textContent = avail.buttonLabel || "恢复上一步";
    btn.title = avail.statusText;
  }
  if (summary) summary.textContent = avail.descText ? (avail.statusText + " · " + avail.descText) : avail.statusText;
  if (!box) return;
  var u = state.undo;
  if (!u) { box.innerHTML = ""; return; }
  if (!u.isGitRepo) {
    var snaps = Array.isArray(u.snapshots) ? u.snapshots : [];
    var snapRows = [];
    for (var si = 0; si < Math.min(snaps.length, 8); si += 1) {
      var sp = snaps[si];
      snapRows.push(
        '<div class="timeline-row">' +
          '<div class="timeline-info"><div class="timeline-title">' + escapeHtml(sanitizePlainCopy(sp.title || "历史版本备份")) + '</div><div class="timeline-meta">' + escapeHtml(formatTime(sp.at)) + ' · ' + (sp.filesChanged || 0) + ' 个文件</div></div>' +
          '<button type="button" class="btn-mini" data-revert-mode="local_snapshot" data-revert-hash="' + escapeHtml(sp.snapshotId || sp.hash || "") + '"' + (state.reverting ? ' disabled' : '') + '>恢复此版本</button>' +
        '</div>'
      );
    }
    snapRows.push(
      '<div class="timeline-row">' +
        '<div class="timeline-info"><div class="timeline-title">普通文件夹也能随时恢复上一步</div><div class="timeline-meta">改动前点「创建备份」即可无损恢复；如需跨多天完整版本库历史，也可由 AI 协助初始化。</div></div>' +
        '<button type="button" class="btn-mini" data-ask-ai="enable-git-backup">让 AI 帮我开启备份</button>' +
      '</div>'
    );
    box.innerHTML = snapRows.join("");
    return;
  }
  var out = [];
  if (avail.undoKind === "worktree_dirty") {
    out.push(
      '<div class="timeline-row">' +
        '<div class="timeline-info"><div class="timeline-title">未提交改动（' + avail.dirtyCount + ' 项）</div><div class="timeline-meta">' + escapeHtml(formatFriendlyDirtyFilesMeta(avail.dirtyFiles)) + '</div></div>' +
        '<button type="button" class="btn-mini" data-revert-mode="worktree_dirty" data-revert-hash=""' + (avail.canRevert ? '' : ' disabled') + '>恢复上一步</button>' +
      '</div>'
    );
  }
  var commits = Array.isArray(u.commits) ? u.commits : [];
  for (var i = 0; i < Math.min(commits.length, 8); i += 1) {
    var c = commits[i];
    var canRow = isCommitRevertable(c) && u.clean !== false && !state.reverting;
    out.push(
      '<div class="timeline-row">' +
        '<div class="timeline-info"><div class="timeline-title">' + escapeHtml(sanitizePlainCopy(c.title || c.shortHash)) + '</div><div class="timeline-meta">' + escapeHtml(c.shortHash || "") + ' · ' + escapeHtml(formatTime(c.at)) + ' · ' + (c.filesChanged || 0) + ' 个文件</div></div>' +
        '<button type="button" class="btn-mini" data-revert-hash="' + escapeHtml(c.hash) + '"' + (canRow ? '' : ' disabled') + '>恢复此版本</button>' +
      '</div>'
    );
  }
  box.innerHTML = out.length > 0 ? out.join("") : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂无可展示的历史版本。</div>';
}

function executeRevert(hash, mode) {
  if (state.reverting) return;
  var avail = getUndoAvailability();
  if (!avail.canRevert) { showToast(avail.statusText); return; }
  var effectiveMode = mode || (hash ? (avail.undoKind === "local_snapshot" ? "local_snapshot" : "commit_revert") : avail.undoKind);
  var confirmMsg = effectiveMode === "local_snapshot"
    ? "将从历史备份恢复文件，并自动先备份当前版本，确认继续吗？"
    : (effectiveMode === "worktree_dirty"
      ? "将自动把当前未提交改动存入本地暂存并恢复干净，确认继续吗？"
      : "将无损恢复该次改动并保留完整历史记录，确认继续吗？");
  if (typeof window.confirm === "function" && !window.confirm(confirmMsg)) return;
  var reqBody = effectiveMode === "local_snapshot"
    ? { mode: "local_snapshot", snapshotId: hash || (avail.latest ? (avail.latest.snapshotId || avail.latest.hash) : "") }
    : (effectiveMode === "worktree_dirty"
      ? { mode: "worktree_dirty" }
      : { hash: hash || (avail.latest ? avail.latest.hash : "") });
  var ws = getTargetWorkspaceDir();
  if (ws) reqBody.workspaceDir = ws;
  state.reverting = true;
  renderUndoPanel();
  fetchJson("/api/exoskeleton/undo/revert", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(reqBody)
  }).then(function (res) {
    state.reverting = false;
    if (res.ok && res.data && res.data.ok) {
      showToast(res.data.message || "已无损撤回该次改动");
      refreshUndoList();
      refreshVitals(false);
    } else {
      showToast((res.data && res.data.error) || "撤回未完成");
      renderUndoPanel();
    }
  });
}

/* ===== Memory Normalization, Actions & Sync ===== */
function findMemoryById(id) {
  for (var i = 0; i < state.memories.length; i += 1) {
    if (String(state.memories[i].id) === String(id)) return state.memories[i];
  }
  return null;
}

function normalizeMemoryCards(rawList, sourceMode) {
  if (!Array.isArray(rawList)) return [];
  return rawList.map(function (item, idx) {
    var idStr = String(item.id || item.path || item.locator || ("mem-" + idx));
    var text = String(item.text || item.summary || item.content || item.title || "").trim();
    var rawCat = String(item.category || item.kind || item.scope || "").toLowerCase();
    var rawPath = String(item.path || item.originalPath || idStr).toLowerCase();
    var isProtected = Boolean(item.protected || rawCat === "canon" || rawPath.indexOf("cortex/canon/") === 0 || rawPath.indexOf("canon/") === 0);
    var isArchived = Boolean(item.stale || item.obsolete || item.status === "stale" || item.status === "archived" || rawCat === "archive" || rawPath.indexOf("cortex/archive/") === 0);
    var category = "project";
    if (rawCat === "canon" || isProtected || rawCat.indexOf("habit") >= 0 || rawCat.indexOf("personal") >= 0) {
      category = "habit";
    } else if (rawCat === "playbook" || rawPath.indexOf("playbooks/") >= 0 || rawCat.indexOf("work") >= 0 || rawCat.indexOf("rule") >= 0 || rawCat.indexOf("norm") >= 0) {
      category = "work";
    }
    var label = item.label || (isProtected ? "个人底色" : (category === "habit" ? "长期习惯" : (category === "work" ? "工作规范" : "单次临时事实")));
    return {
      id: idStr,
      title: String(item.title || label),
      text: text || String(item.title || "未命名记忆"),
      category: category,
      rawCategory: rawCat || "domain",
      label: label,
      protected: isProtected,
      source: String(item.source || item.path || item.locator || (sourceMode === "vault" ? "本地资料库" : "本地记忆")),
      stale: isArchived,
      updatedAt: String(item.updatedAt || "")
    };
  });
}

function decideCoreProposal(proposalId, decision) {
  var pid = String(proposalId || "").trim();
  if (!pid || state.decidingProposalIds[pid]) return;
  state.decidingProposalIds[pid] = true;
  renderHomeStage();
  renderMemoryStage();
  fetchJson("/api/exoskeleton/memory/proposals/decide", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ proposalId: pid, decision: decision })
  }).then(function (res) {
    delete state.decidingProposalIds[pid];
    if (res.ok && res.data && res.data.ok !== false) {
      showToast(decision === "approve" ? "已同意核心记忆更新" : "已驳回该条核心记忆提案");
      refreshMemoryCards();
    } else {
      showToast((res.data && res.data.error) || "审批未完成");
      renderHomeStage();
      renderMemoryStage();
    }
  });
}

function markMemoryStale(idOrPath, isRef) {
  var key = String(idOrPath || "").trim();
  if (!key || state.markingStaleIds[key]) return;
  state.markingStaleIds[key] = true;
  renderMemoryStage();
  fetchJson("/api/exoskeleton/memory/mark-stale", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: key, cardId: key })
  }).then(function (res) {
    delete state.markingStaleIds[key];
    if (res.ok && res.data && res.data.ok !== false) {
      if (isRef) state.markedRefPaths[key] = true;
      showToast("已将该条目移至已过时归档");
      refreshMemoryCards();
      if (state.peekMode === "session" || state.peekMode === "memory") renderSidePeek();
    } else {
      showToast((res.data && res.data.error) || "标记失败");
      renderMemoryStage();
    }
  });
}

function runMemorySearch(queryText) {
  var q = String(queryText || "").trim();
  var box = $("memAssistStatus");
  if (!q) {
    if (box) { box.classList.add("hidden"); box.textContent = ""; }
    renderMemoryStage();
    return;
  }
  renderMemoryStage();
  var localStats = countLocalMemoryAndPrefMatches(q);
  fetchJson("/api/exoskeleton/memory/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: q, limit: 15 })
  }).then(function (res) {
    var backendHits = (res.ok && res.data && Array.isArray(res.data.hits)) ? res.data.hits.length : 0;
    var combined = Math.max(localStats.total, backendHits + localStats.prefCount);
    if (box) {
      box.classList.remove("hidden");
      box.textContent = combined > 0
        ? ("共找到 " + combined + " 条匹配记忆与偏好。")
        : "未找到包含「" + q + "」的记忆或偏好，可点击「换词帮找」尝试近义词。";
    }
    renderMemoryStage();
  });
}

/* ===== Mobile Pairing, Remote Web URL Validation & FRP Self-Hosted Relay ===== */
function validateRemoteWebUrlInput(raw) {
  var s = String(raw || "").trim();
  if (!s) return { valid: true, empty: true, normalized: "", error: "" };
  if (!/^https:\/\//i.test(s)) {
    return { valid: false, empty: false, normalized: "", error: "仅支持 https:// 安全网址" };
  }
  try {
    var u = new URL(s);
    if (u.protocol !== "https:") return { valid: false, empty: false, normalized: "", error: "仅支持 https:// 安全网址" };
    return { valid: true, empty: false, normalized: u.toString().replace(/\/+$/, ""), error: "" };
  } catch (e) {
    return { valid: false, empty: false, normalized: "", error: "请输入合法的 https:// 网址" };
  }
}

function syncRemoteWebUrlGate(showErr) {
  var inp = $("remoteWebUrlInput");
  var btn = $("saveRemoteWebUrlBtn");
  var hint = $("remoteWebUrlHint");
  if (!inp || !btn) return;
  var check = validateRemoteWebUrlInput(inp.value);
  btn.disabled = !check.valid || state.savingRemoteUrl;
  if (hint) {
    if (!check.valid && showErr) {
      hint.textContent = check.error;
      hint.style.color = "var(--exo-alert)";
    } else {
      hint.textContent = "留空保存可清除已存地址。";
      hint.style.color = "var(--exo-ink-tertiary)";
    }
  }
}

function renderPairingModalState() {
  var codeEl = $("pairCodeVal");
  var metaEl = $("pairPassMeta");
  var mobSub = $("pairMobileSub");
  var mobOn = isMobileOnline();
  if (codeEl) {
    var code = (state.mobilePass && state.mobilePass.precomputedPairCode) || "------";
    codeEl.textContent = String(code);
  }
  if (metaEl) {
    if (!state.remoteStatus) {
      metaEl.textContent = "正在检查局域网与远程加密连接地址…";
    } else {
      var lanCount = Array.isArray(state.remoteStatus.lanUrls) ? state.remoteStatus.lanUrls.length : 0;
      var remCount = Array.isArray(state.remoteStatus.remoteUrls) ? state.remoteStatus.remoteUrls.length : 0;
      metaEl.textContent = "局域网直连端点 " + lanCount + " 条 · 远程加密端点 " + remCount + " 条（端到端加密校验已开启）";
    }
  }
  var connection = currentMobileConnection();
  if (mobSub) mobSub.textContent = connection.deviceId || connection.lost
    ? connection.phone : (mobOn ? "手机已连接 · 本地通道" : connection.phone);
  if ($("pairLastVerified")) $("pairLastVerified").textContent = connection.lastVerifiedAt
    ? ("最近验证 " + connectionTime(connection.lastVerifiedAt) +
        (connection.lastVerifiedEntry === "restricted" ? " · 受限入口" : " · 其他入口"))
    : "本次中枢启动后尚无配对长连接的验证记录";
  var mobBtns = document.querySelectorAll("[data-mobile-action]");
  for (var i = 0; i < mobBtns.length; i += 1) {
    var actName = mobBtns[i].getAttribute("data-mobile-action") || "";
    var allowNow = actName === "usb-ignite" || Boolean(connection.deviceId);
    mobBtns[i].disabled = !allowNow;
    mobBtns[i].setAttribute("aria-disabled", allowNow ? "false" : "true");
  }
  var starterMob = $("starterMobileCard");
  if (starterMob) {
    starterMob.disabled = false;
    starterMob.removeAttribute("aria-disabled");
    var stEl = starterMob.querySelector(".starter-card-status");
    if (stEl) stEl.textContent = mobOn ? "手机已连接" : "点击扫码或配置连接向导";
  }
  var smRow = $("pairShellMindRow");
  var smLink = $("openShellMindModalLink");
  if (smRow) smRow.classList.toggle("hidden", !isMobileBrowser());
  if (smLink && state.pairUri) smLink.setAttribute("href", state.pairUri);

  // Cloudflare temporary tunnel (clean plain copy, zero winget commands!)
  var cf = state.remoteStatus && state.remoteStatus.cloudflare;
  var cfPill = $("cfTunnelPill");
  var cfSum = $("remoteTunnelSummary");
  var cfBtn = $("toggleCfTunnelBtn");
  if (cf && cfPill && cfSum && cfBtn) {
    if (cf.running && cf.publicUrl) {
      cfPill.textContent = "已开启";
      cfPill.className = "pill-chip ok";
      cfSum.textContent = "加密公网通道运行中，已自动并入上方一码全包配对链接。";
      cfBtn.textContent = "停止临时通道";
    } else if (cf.installed) {
      cfPill.textContent = "就绪";
      cfPill.className = "pill-chip";
      cfSum.textContent = "已就绪，点击即可临时拉起一条端到端加密公网通道。";
      cfBtn.textContent = "开启临时通道";
    } else {
      cfPill.textContent = "未安装组件";
      cfPill.className = "pill-chip";
      cfSum.textContent = "未检测到免费隧道组件，可在上方配置个人服务器远程中转，或在局域网/数据线下直连。";
      cfBtn.textContent = "开启临时通道";
    }
    cfBtn.disabled = Boolean(state.tunnelBusy);
  }

  // Connected members summary (clean labels, zero hostname leakage)
  var memList = $("pairMembersList");
  if (memList) {
    var hosts = getUnifiedHostsList();
    memList.innerHTML = hosts.map(function (h) {
      return '<div class="setting-item">' +
        '<span>' + escapeHtml(h.label) + '</span>' +
        '<span class="pill-chip ' + (h.online ? 'ok' : '') + '">' + (h.online ? '在线' : '离线') + '</span>' +
      '</div>';
    }).join("");
  }
}

function currentMobileConnection() {
  return deriveMobileConnection(state.frpConfig, state.mobileRelayStatus, state.mobileStreamStatus);
}

function connectionTime(value) {
  return Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString("zh-CN", { hour12: false }) : "";
}

function renderFrpRelayState() {
  var pill = $("frpStatusPill"), sum = $("frpStatusSummary"), toggleBtn = $("frpToggleBtn");
  var hint = $("frpHintText"), facts = $("frpConnectionFacts");
  if (!pill) return;
  var raw = state.frpConfig || {}, cfg = raw.config || raw;
  var mobile = currentMobileConnection(), probe = raw.probe || {};
  if (!state.frpAvailable) {
    pill.textContent = "状态未知";
    pill.className = "pill-chip";
    if (facts) facts.textContent = "本机中转状态暂时不可用";
    if (sum) sum.textContent = mobile.phone;
    if (hint) hint.textContent = "刷新后再查看。手机也可通过局域网和 USB 连接。";
    if (toggleBtn) toggleBtn.disabled = true;
    return;
  }
  pill.textContent = mobile.restricted ? "手机已接入" : mobile.listening ? "加密通道就绪" :
    raw.ingress ? "通道未启动" : "状态待检测";
  pill.className = "pill-chip " + (mobile.restricted ? "ok" : (mobile.listening ? "" : "amber"));
  if (facts) facts.textContent = "内置中转程序 " + (raw.frpc ? (mobile.running ? "运行中" : "未运行") : "状态未知") +
    "  ·  加密入口 " + (raw.ingress ? (mobile.listening ? "就绪" : "未启动") : "状态未知");
  if (sum) sum.textContent = mobile.phone + (mobile.restricted && !mobile.running
    ? "。外部转发也能使用这个入口，无需再启动内置程序。" :
    mobile.restricted ? "。已验证这条加密连接。" :
    "。仅凭本机状态无法确认公网连通。");
  if (toggleBtn) {
    toggleBtn.textContent = mobile.running ? "停止中转程序" : "启动中转程序";
    toggleBtn.disabled = Boolean(state.frpBusy) || (!mobile.running && mobile.restricted);
  }
  if (hint) {
    var when = connectionTime(probe.checkedAt);
    var sameAddress = !probe.url || !cfg.publicBaseUrl || probe.url === cfg.publicBaseUrl;
    hint.textContent = probe.checked && when && sameAddress
      ? ("上次手动探测 " + when + " · " + (probe.reachable ? "当时可达" : "当时未连通"))
      : "尚无当前地址的探测记录。只有点击“手动探测公网”才会访问公网。";
  }
}

function refreshFrpConfig() {
  var request = ++state.frpRequest;
  return fetchJson("/api/exoskeleton/remote/frp/config").then(function (res) {
    if (request !== state.frpRequest) return;
    if (res.ok && res.data && res.data.ok !== false) {
      state.frpAvailable = true;
      state.frpConfig = res.data;
      var cfg = res.data.config || res.data;
      var activeFrp = document.activeElement;
      if ($("frpServerAddrInput") && cfg.serverAddr && activeFrp !== $("frpServerAddrInput") && !$("frpServerAddrInput").value) $("frpServerAddrInput").value = cfg.serverAddr;
      if ($("frpServerPortInput") && cfg.serverPort && activeFrp !== $("frpServerPortInput") && !$("frpServerPortInput").value) $("frpServerPortInput").value = cfg.serverPort;
      if ($("frpRemotePortInput") && cfg.remotePort && activeFrp !== $("frpRemotePortInput") && !$("frpRemotePortInput").value) $("frpRemotePortInput").value = cfg.remotePort;
      if ($("frpCustomDomainInput") && cfg.customDomain && activeFrp !== $("frpCustomDomainInput") && !$("frpCustomDomainInput").value) $("frpCustomDomainInput").value = cfg.customDomain;
    } else {
      state.frpAvailable = false;
      state.frpConfig = null;
    }
    renderFrpRelayState();
  });
}

/* ===== Settings Policy Boundaries & Open API Observer / Open-API Cards ===== */
function getApiObserverOpenManifestUrl() {
  var origin = (typeof window !== "undefined" && window.location && window.location.origin && /^https?:\/\//i.test(window.location.origin))
    ? String(window.location.origin).replace(/\/+$/, "")
    : "http://127.0.0.1:18956";
  return origin + "/api/exoskeleton/open-api";
}

function renderSettingsApiObserverHtml() {
  var ao = (state.apiObservers && typeof state.apiObservers === "object") ? state.apiObservers : {};
  var profiles = Array.isArray(ao.profiles) ? ao.profiles : [];
  var sessions = Array.isArray(ao.sessions) ? ao.sessions : [];
  var loaded = Boolean(ao.loaded);
  var loading = Boolean(ao.loading);
  var codexReady = Boolean(ao.codexAvailable);
  var engineBadge = (loading && !loaded)
    ? '<span class="pill-chip">正在检查本机引擎…</span>'
    : (codexReady
      ? '<span class="pill-chip ok">本机 Codex 引擎已就绪</span>'
      : '<span class="pill-chip amber">未检测到本机 Codex 引擎</span>');

  var showForm = Boolean(ao.formOpen || (loaded && profiles.length === 0));
  var draft = (ao.draft && typeof ao.draft === "object") ? ao.draft : {};
  var editingId = String(ao.editingId || "");
  var formName = draft.name != null ? String(draft.name) : "GPT API 观察员";
  var formBaseUrl = draft.baseUrl != null ? String(draft.baseUrl) : "https://api.openai.com/v1";
  var formModel = draft.model != null ? String(draft.model) : "gpt-5.4-mini";
  var formSandbox = String(draft.sandbox || "read-only") === "workspace-write" ? "workspace-write" : "read-only";
  var formRolePrompt = draft.rolePrompt != null ? String(draft.rolePrompt) : "";
  var keyPlaceholder = editingId
    ? (draft.apiKey ? "已输入新密钥（不回显），留空沿用新输入" : "留空则沿用已保存密钥")
    : (draft.apiKey ? "已输入待保存密钥（不回显），可直接保存或重填" : "粘贴 OpenAI 或兼容接口密钥");

  var modelCandidates = ["gpt-5.4-mini", "gpt-5.4", "gpt-5-mini", "o4-mini"];
  var extraModels = Array.isArray(ao.testModels) ? ao.testModels : [];
  for (var mi = 0; mi < extraModels.length; mi += 1) {
    var mName = String(extraModels[mi] || "").trim();
    if (mName && modelCandidates.indexOf(mName) < 0) modelCandidates.push(mName);
  }
  var datalistHtml = '<datalist id="apiObserverModelList">' + modelCandidates.slice(0, 40).map(function (m) {
    return '<option value="' + escapeHtml(m) + '"></option>';
  }).join("") + '</datalist>';

  var profilesHtml = profiles.length > 0
    ? '<div class="api-obs-list">' + profiles.map(function (p) {
        if (!p || !p.id) return "";
        var pid = String(p.id);
        var pName = String(p.name || "API 观察员");
        var pModel = String(p.model || "gpt-5.4-mini");
        var pHint = p.hasApiKey ? String(p.apiKeyHint || "已保存密钥") : "未填写密钥";
        var pUrl = String(p.baseUrl || "https://api.openai.com/v1");
        var isWrite = String(p.sandbox || "") === "workspace-write";
        var permLabel = isWrite ? "允许改文件" : "只读看代码";
        var permCls = isWrite ? "amber" : "ok";
        var launching = ao.launchingId === pid;
        var testingThis = ao.testingProfileId === pid;
        var confirmingDelete = ao.confirmDeleteId === pid;
        var deleteBtnsHtml = confirmingDelete
          ? '<button type="button" class="btn-mini btn-danger-soft" data-api-obs-delete-confirm="' + escapeHtml(pid) + '"' + (ao.busy ? ' disabled' : '') + '>确认删除</button>' +
            '<button type="button" class="btn-mini" data-api-obs-delete-cancel="1"' + (ao.busy ? ' disabled' : '') + '>取消</button>'
          : '<button type="button" class="btn-mini btn-danger-soft" data-api-obs-delete="' + escapeHtml(pid) + '"' + (ao.busy ? ' disabled' : '') + '>删除</button>';
        return '<div class="api-obs-item">' +
          '<div class="api-obs-item-top">' +
            '<div class="api-obs-item-title-row">' +
              '<span class="exo-avatar sm role-api-observer" aria-hidden="true">观</span>' +
              '<span class="api-obs-item-name">' + escapeHtml(pName) + '</span>' +
              '<span class="pill-chip api-observer">' + escapeHtml(pModel) + '</span>' +
              '<span class="pill-chip ' + permCls + '">' + escapeHtml(permLabel) + '</span>' +
            '</div>' +
            '<div class="api-obs-item-meta">' +
              '<span class="exo-mono">' + escapeHtml(pHint) + '</span>' +
              '<span class="api-obs-item-sep">·</span>' +
              '<span class="api-obs-item-url" title="' + escapeHtml(pUrl) + '">' + escapeHtml(pUrl) + '</span>' +
            '</div>' +
          '</div>' +
          '<div class="api-obs-item-actions">' +
            '<button type="button" class="btn-mini primary" data-api-obs-launch="' + escapeHtml(pid) + '"' + (launching || ao.busy ? ' disabled' : '') + '>' + (launching ? '正在启动…' : '一键启动并入群') + '</button>' +
            '<button type="button" class="btn-mini" data-api-obs-test-profile="' + escapeHtml(pid) + '"' + (testingThis || ao.testing ? ' disabled' : '') + '>' + (testingThis ? '测试中…' : '测试') + '</button>' +
            '<button type="button" class="btn-mini" data-api-obs-edit="' + escapeHtml(pid) + '">编辑</button>' +
            deleteBtnsHtml +
          '</div>' +
        '</div>';
      }).join("") + '</div>'
    : (loaded
      ? '<div class="api-obs-empty">尚未保存独立接口配置，在下方填写密钥即可一键拉起观察员。</div>'
      : '<div class="api-obs-empty">正在读取已保存的观察员配置…</div>');

  var testResHtml = "";
  if (ao.testResult && typeof ao.testResult === "object") {
    var tr = ao.testResult;
    var trCls = tr.ok ? "is-ok" : "is-err";
    var trLatency = (typeof tr.latencyMs === "number" && isFinite(tr.latencyMs)) ? (" · " + Math.round(tr.latencyMs) + "ms") : "";
    testResHtml = '<div class="api-obs-test-result ' + trCls + '">' +
      escapeHtml(String(tr.message || (tr.ok ? "接口连通正常" : "接口暂未连通")) + trLatency) +
    '</div>';
  }

  var formHtml = showForm
    ? '<div class="api-obs-form" id="apiObserverForm">' +
        '<div class="api-obs-form-title">' + (editingId ? '编辑 API 观察员配置' : '新增 API 观察员配置') + '</div>' +
        '<div class="api-obs-form-grid">' +
          '<label class="api-obs-field">' +
            '<span>配置名称</span>' +
            '<input type="text" id="apiObsNameInput" data-api-obs-field="name" value="' + escapeHtml(formName) + '" placeholder="GPT API 观察员" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>API 密钥</span>' +
            '<input type="password" id="apiObsKeyInput" data-api-obs-field="apiKey" autocomplete="new-password" value="" placeholder="' + escapeHtml(keyPlaceholder) + '" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>接口地址</span>' +
            '<input type="text" id="apiObsBaseUrlInput" data-api-obs-field="baseUrl" value="' + escapeHtml(formBaseUrl) + '" placeholder="https://api.openai.com/v1" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>模型名</span>' +
            '<input type="text" id="apiObsModelInput" data-api-obs-field="model" list="apiObserverModelList" value="' + escapeHtml(formModel) + '" placeholder="gpt-5.4-mini" />' +
          '</label>' +
          '<label class="api-obs-field api-obs-field-full">' +
            '<span>权限模式</span>' +
            '<select id="apiObsSandboxSelect" data-api-obs-field="sandbox">' +
              '<option value="read-only"' + (formSandbox === "read-only" ? ' selected' : '') + '>只读看代码（推荐观察员）</option>' +
              '<option value="workspace-write"' + (formSandbox === "workspace-write" ? ' selected' : '') + '>可协助改文件</option>' +
            '</select>' +
          '</label>' +
          '<label class="api-obs-field api-obs-field-full">' +
            '<span>角色说明（可选）</span>' +
            '<textarea id="apiObsRolePromptInput" data-api-obs-field="rolePrompt" rows="2" placeholder="例如：你是独立评审观察员，先查真实代码再发表犀利意见，不迎合多数派">' + escapeHtml(formRolePrompt) + '</textarea>' +
          '</label>' +
        '</div>' +
        datalistHtml +
        testResHtml +
        '<div class="api-obs-form-actions">' +
          '<button type="button" class="btn-mini" id="apiObsTestFormBtn" data-api-obs-test-form="1"' + (ao.testing ? ' disabled' : '') + '>' + (ao.testing ? '正在测试连接…' : '测试连接') + '</button>' +
          '<button type="button" class="btn-mini primary" id="apiObsSaveFormBtn" data-api-obs-save-form="1"' + (ao.busy ? ' disabled' : '') + '>' + (ao.busy ? '保存中…' : '保存配置') + '</button>' +
          (profiles.length > 0 ? '<button type="button" class="btn-mini" data-api-obs-cancel-form="1">收起</button>' : '') +
        '</div>' +
      '</div>'
    : testResHtml;

  var runningHtml = sessions.length > 0
    ? '<div class="api-obs-running-wrap">' +
        '<div class="api-obs-subhead">运行中的观察员（' + sessions.length + '）</div>' +
        '<div class="api-obs-list">' + sessions.map(function (s) {
          if (!s) return "";
          var sid = String(s.sessionId || s.id || "");
          var sTitle = String(s.title || s.profileName || "API 观察员");
          var projLabel = s.workspaceDir ? cleanHumanWorkspaceName("", s.workspaceDir) : "未绑定项目";
          var isRun = s.runState === "RUN_STATE_RUNNING" || s.status === "running" || s.busy === true;
          var stLabel = isRun ? "思考中" : (s.statusText ? sanitizePlainCopy(String(s.statusText)) : "待命中");
          var stopping = ao.stoppingId === sid;
          return '<div class="api-obs-running-row">' +
            '<div class="api-obs-running-info">' +
              '<div class="api-obs-item-title-row">' +
                '<span class="status-dot ' + (isRun ? 'pulse' : '') + '"></span>' +
                '<span class="api-obs-item-name">' + escapeHtml(sTitle) + '</span>' +
                '<span class="pill-chip ' + (isRun ? 'teal' : 'ok') + '">' + escapeHtml(stLabel) + '</span>' +
              '</div>' +
              '<div class="api-obs-item-meta">' +
                '<span>项目：' + escapeHtml(projLabel) + '</span>' +
                (s.model ? ('<span class="api-obs-item-sep">·</span><span>' + escapeHtml(s.model) + '</span>') : '') +
              '</div>' +
            '</div>' +
            '<div class="api-obs-item-actions">' +
              '<button type="button" class="btn-mini" data-api-obs-open-session="' + escapeHtml(sid) + '" data-api-obs-open-title="' + escapeHtml(sTitle) + '">打开对话</button>' +
              '<button type="button" class="btn-mini btn-danger-soft" data-api-obs-stop-session="' + escapeHtml(sid) + '"' + (stopping ? ' disabled' : '') + '>' + (stopping ? '停止中…' : '停止') + '</button>' +
            '</div>' +
          '</div>';
        }).join("") + '</div>' +
      '</div>'
    : '';

  return '<section class="api-obs-card" aria-label="API 观察员配置">' +
    '<div class="api-obs-head">' +
      '<div class="api-obs-head-main">' +
        '<span class="api-obs-title">API 观察员（用独立 API 额度进群看代码）</span>' +
        engineBadge +
      '</div>' +
      (!showForm ? '<button type="button" class="btn-mini" data-api-obs-add-form="1">+ 新增 API 配置</button>' : '') +
    '</div>' +
    '<p class="api-obs-desc">填入 OpenAI 或任意兼容接口的密钥后，会用独立隔离配置拉起本机 Codex 观察员，自带完整项目读代码能力，只扣 API 额度，不占日常订阅额度。</p>' +
    profilesHtml +
    formHtml +
    runningHtml +
  '</section>';
}

function renderSettingsOpenApiHtml() {
  var manifestUrl = getApiObserverOpenManifestUrl();
  return '<section class="open-api-card" aria-label="开放接口与可组合零件">' +
    '<div class="api-obs-head">' +
      '<div class="api-obs-head-main">' +
        '<span class="api-obs-title">开放接口与可组合零件</span>' +
        '<span class="pill-chip teal">不锁死界面</span>' +
      '</div>' +
    '</div>' +
    '<p class="api-obs-desc">本机核心能力与观察员调度均通过开放清单和命令行零件对外暴露，方便直接抓取拼接到自己的脚本或工作流中。</p>' +
    '<div class="open-api-endpoints">' +
      '<div class="open-api-row">' +
        '<span class="open-api-label">开放能力清单</span>' +
        '<code class="open-api-code" title="' + escapeHtml(manifestUrl) + '">' + escapeHtml(manifestUrl) + '</code>' +
      '</div>' +
      '<div class="open-api-row">' +
        '<span class="open-api-label">命令行零件</span>' +
        '<code class="open-api-code">scripts/exo-api-observer.mjs</code>' +
      '</div>' +
    '</div>' +
    '<div class="api-obs-form-actions">' +
      '<button type="button" class="btn-mini" data-open-api-copy-url="1">复制清单地址</button>' +
      '<a class="btn-mini open-api-link-btn" href="' + escapeHtml(manifestUrl) + '" target="_blank" rel="noopener noreferrer" data-open-api-open-json="1">打开 JSON 清单</a>' +
      '<button type="button" class="btn-mini" data-open-api-copy-cli="1">复制命令行示例</button>' +
    '</div>' +
  '</section>';
}

function renderSettingsApiObserverSection() {
  var hostBox = $("settingsApiObserverBox");
  if (hostBox) {
    hostBox.innerHTML = renderSettingsApiObserverHtml();
  }
  var openBox = $("settingsOpenApiBox");
  if (openBox) {
    openBox.innerHTML = renderSettingsOpenApiHtml();
  }
}

function renderSettingsPolicyBox() {
  var box = $("settingsPolicyBox");
  if (!box) return;
  var pol = state.policies;
  var policyHtml = "";
  if (!pol) {
    policyHtml = '<div style="font-size:12px;color:var(--exo-ink-tertiary)">正在读取调度与费用边界策略…</div>';
  } else {
    var noExtra = Boolean(pol.resourceBounds && pol.resourceBounds.noExtraCost);
    var rules = Array.isArray(pol.scheduleRules) ? pol.scheduleRules : [];
    var qw = pol.quietWindow || {};
    var quietOn = Boolean(qw.currentlyActive || qw.enabled);
    policyHtml =
      '<div class="setting-list">' +
        '<div class="setting-item">' +
          '<div><div style="font-weight:520">不额外花钱边界</div><div style="font-size:11.5px;color:var(--exo-ink-tertiary)">执行前拦截可能触发额外付费或未授权外发模型的动作</div></div>' +
          '<button type="button" class="btn-mini ' + (noExtra ? 'primary' : '') + '" id="toggleNoExtraCostBtn">' + (noExtra ? '已开启' : '未开启') + '</button>' +
        '</div>' +
        '<div class="setting-item">' +
          '<div><div style="font-weight:520">专注免打扰时段</div><div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + (quietOn ? ('开启中 · 暂存提醒 ' + (qw.heldCount || 0) + ' 条') : '当前未开启，开启后非紧急提醒会暂存不打扰') + '</div></div>' +
          '<div style="display:inline-flex;align-items:center;gap:6px;flex-shrink:0">' +
            (qw.heldCount > 0 ? '<button type="button" class="btn-mini" id="settingsQuietDigestBtn">查看暂存</button>' : '') +
            '<button type="button" class="btn-mini ' + (quietOn ? 'is-added' : '') + '" id="toggleQuietWindowBtn" aria-pressed="' + (quietOn ? 'true' : 'false') + '">' + (quietOn ? '已开启' : '未开启') + '</button>' +
          '</div>' +
        '</div>' +
      '</div>' +
      (rules.length > 0
        ? '<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">' + rules.map(function (r) {
            return '<div class="timeline-row"><div class="timeline-info"><div class="timeline-title">' + escapeHtml(r.text || r.id) + '</div><div class="timeline-meta">' + escapeHtml(r.project || "全局调度规则") + '</div></div><button type="button" class="btn-mini" data-revoke-policy="' + escapeHtml(r.id) + '">撤回</button></div>';
          }).join("") + '</div>'
        : '');
  }
  box.innerHTML = policyHtml +
    '<div id="settingsApiObserverBox">' + renderSettingsApiObserverHtml() + '</div>' +
    '<div id="settingsOpenApiBox">' + renderSettingsOpenApiHtml() + '</div>';
}

/* ===== Global Command Palette (Cmd+K / Ctrl+K) ===== */
function buildCmdkItems(rawQuery) {
  var q = String(rawQuery || "").trim().toLowerCase();
  var items = [
    { group: "导航", title: "全部项目", sub: "查看待确认事项、全部项目与最新进展", run: function () { switchView("home"); } },
    { group: "导航", title: "群聊", sub: "项目群聊与各 AI 软件会话协同", run: function () { switchView("rooms"); } },
    { group: "导航", title: "方案", sub: "查看项目方案章节、添加批注与管理待定草稿", run: function () { switchView("blueprint"); } },
    { group: "导航", title: "预览", sub: "查看网页原型、图表、文档与扩展预览", run: function () { switchView("preview"); } },
    { group: "导航", title: "记忆与偏好", sub: "个人底色、长期习惯与临时记录分区管理", run: function () { switchView("memory"); } },
    { group: "导航", title: "历史版本", sub: "创建备份、恢复上一步与管理已装扩展", run: function () { switchView("vault"); } },
    { group: "导航", title: "本机软件", sub: "清点电脑已安装的 AI 软件、项目与扩展状态", run: function () { switchView("local_apps"); } },
    { group: "导航", title: "任务进度", sub: "查看各 AI 实时状态与交接记录", run: function () { switchView("collab"); } },
    { group: "常用操作", title: "全部功能", sub: "按分类浏览并打开全部内置功能与扩展", run: function () { openModal("catalogModal"); } },
    { group: "常用操作", title: "新建项目", sub: "创建新的研发、科研、日常或空白项目空间", run: function () { openModal("createSpaceModal"); } },
    { group: "常用操作", title: "连接网页版 AI", sub: "复用本机可见浏览器已登录的 ChatGPT / Claude / DeepSeek / Kimi 等", run: function () { openModal("webAiModal"); } },
    { group: "常用操作", title: "复制项目摘要", sub: "汇总当前项目进展、改动与待定项，粘贴即可接力", run: function () { copyHandoffPackForWorkspace(getTargetWorkspaceDir()); } },
    { group: "常用操作", title: "连接手机与远程中转", sub: "一码连接手机 ShellMind，可选配个人远程中转", run: function () { openModal("pairModal"); } },
    { group: "常用操作", title: "本地状态与延迟检测", sub: "打开右侧状态诊断抽屉", run: function () { openSidePeek("vitals"); } },
    { group: "常用操作", title: "离线内置教具", sub: "免联网查阅写作润色教程与本地文稿检测工具", run: function () { openModal("kitsModal"); } },
    { group: "常用操作", title: "切换暖纸白 / 深墨夜主题", sub: "在浅色暖纸白与深色深墨夜主题之间切换", run: function () { toggleTheme(); } },
    { group: "常用操作", title: "设置与经典视图", sub: "管理费用边界、调度规则或进入经典视图", run: function () { openModal("settingsModal"); } }
  ];

  var wsList = (Array.isArray(state.workspaces) ? state.workspaces : []).filter(function (w) { return w && w.isNoise !== true; });
  for (var i = 0; i < wsList.length; i += 1) {
    (function (w) {
      items.push({
        group: "切换项目",
        title: cleanHumanWorkspaceName(w.projectName || w.name, w.workspaceDir),
        sub: w.workspaceDir || "",
        run: function () { switchWorkspace(w.workspaceDir); }
      });
    })(wsList[i]);
  }

  if (q) {
    var mems = Array.isArray(state.memories) ? state.memories : [];
    for (var m = 0; m < mems.length; m += 1) {
      var mem = mems[m];
      if ((mem.title + " " + mem.text).toLowerCase().indexOf(q) >= 0) {
        (function (hit) {
          items.push({
            group: "命中本地记忆",
            title: hit.title,
            sub: hit.text.slice(0, 60),
            run: function () { openSidePeek("memory", { memoryId: hit.id }); }
          });
        })(mem);
      }
    }
  }

  return items.filter(function (it) {
    if (!q) return true;
    return (it.title + " " + it.sub + " " + it.group).toLowerCase().indexOf(q) >= 0;
  }).slice(0, 18);
}

function renderCmdkList(queryText) {
  var box = $("cmdkList");
  if (!box) return;
  var items = buildCmdkItems(queryText);
  state.cmdkItems = items;
  if (state.cmdkIndex >= items.length) state.cmdkIndex = 0;
  if (items.length === 0) {
    box.innerHTML = '<div style="padding:18px;text-align:center;font-size:12.5px;color:var(--exo-ink-tertiary)">未匹配到相关命令或记忆条目。</div>';
    return;
  }
  var lastGroup = "";
  var html = [];
  for (var i = 0; i < items.length; i += 1) {
    var it = items[i];
    if (it.group !== lastGroup) {
      lastGroup = it.group;
      html.push('<div class="cmdk-group-label">' + escapeHtml(lastGroup) + '</div>');
    }
    html.push(
      '<button type="button" class="cmdk-item' + (i === state.cmdkIndex ? ' is-selected' : '') + '" data-cmdk-idx="' + i + '">' +
        '<span style="font-weight:520;white-space:nowrap">' + escapeHtml(it.title) + '</span>' +
        '<span class="cmdk-item-sub">' + escapeHtml(it.sub) + '</span>' +
      '</button>'
    );
  }
  box.innerHTML = html.join("");
}

/* ===== Offline Built-in Kits Modal & Local Slop Checker ===== */
function getActiveKit() {
  var list = Array.isArray(state.kitsList) ? state.kitsList : [];
  for (var i = 0; i < list.length; i += 1) {
    if (list[i] && list[i].id === state.kitsActiveKitId) return list[i];
  }
  return list[0] || null;
}

function sanitizeKitHumanText(raw) {
  var s = String(raw || "");
  if (!s) return "";
  // Strip local relative markdown links `[label](local/path)` -> `label`, keeping http(s) URLs untouched
  s = s.replace(/\[([^\]]+)\]\((?!https?:\/\/)[^)\n]+\)/g, "$1");
  var replacements = [
    ["shells/examples/academic-writing-kit/scripts/check-ai-slop\\.mjs", "离线去 AI 味检查工具"],
    ["shells/examples/academic-writing-kit/my-corpus/?", "参考论文文件夹"],
    ["shells/examples/academic-writing-kit/guides/01_academic-prose-de-ai\\.md", "第 1 篇 · 论文正文去 AI 味方法"],
    ["shells/examples/academic-writing-kit/guides/02_defense-ppt-and-script-de-ai\\.md", "第 2 篇 · 答辩 PPT 与口语讲稿去 AI 味"],
    ["shells/examples/academic-writing-kit/guides/03_build-your-own-style-baseline\\.md", "第 3 篇 · 建立自己的写作风格基线"],
    ["shells/examples/academic-writing-kit/guides/04_before-and-after-case-study\\.md", "第 4 篇 · 改前改后真实对照案例"],
    ["shells/examples/academic-writing-kit/?", "内置论文去 AI 味教具"],
    ["(?:shells/)?examples/workflows/academic-polishing-loop\\.json", "论文循环润色流程"],
    ["(?:shells/)?examples/workflows/acoustic-tuning-loop\\.json", "音场循环调校流程"],
    ["(?:examples/academic-writing-kit/)?(?:guides/)?01_academic-prose-de-ai\\.md", "第 1 篇 · 论文正文去 AI 味方法"],
    ["(?:examples/academic-writing-kit/)?(?:guides/)?02_defense-ppt-and-script-de-ai\\.md", "第 2 篇 · 答辩 PPT 与口语讲稿去 AI 味"],
    ["(?:examples/academic-writing-kit/)?(?:guides/)?03_build-your-own-style-baseline\\.md", "第 3 篇 · 建立自己的写作风格基线"],
    ["(?:examples/academic-writing-kit/)?(?:guides/)?04_before-and-after-case-study\\.md", "第 4 篇 · 改前改后真实对照案例"],
    ["academic-polishing-loop\\.json", "论文循环润色流程"],
    ["acoustic-tuning-loop\\.json", "音场循环调校流程"],
    ["(?:(?:\\.\\./)?scripts/)?check-ai-slop\\.mjs", "离线去 AI 味检查工具"],
    ["(?:cortex/domains/)?academic-writing\\.md", "学术写作长期风格记忆"],
    ["(?:my-corpus/)?my-style-baseline\\.md", "个人写作风格基线"],
    ["\\bmy-corpus/?", "参考论文文件夹"],
    ["\\.gitignore", "隐私防上传配置"],
    ["shells/ACADEMIC_WRITING_KIT\\.md", "内置论文去 AI 味教具"],
    ["shells/[A-Za-z0-9_.-]+\\.md", "内置使用指南"],
    ["\\bACADEMIC_WRITING_KIT\\.md\\b", "内置论文去 AI 味教具"],
    ["\\b(?:ADAPTER_KIT|BLUEPRINT_KIT|EXTENSION_KIT|WORKFLOW_KIT|REMOTE_RELAY_KIT)\\.md\\b", "内置使用指南"],
    ["\\bREADME\\.md\\b", "新手说明"]
  ];
  for (var i = 0; i < replacements.length; i += 1) {
    s = s.replace(new RegExp(replacements[i][0], "gi"), replacements[i][1]);
  }
  return s;
}

function renderKitInlineMarkdown(raw) {
  var cleanStr = sanitizeKitHumanText(raw);
  var escaped = escapeHtml(cleanStr);
  // Inline code wrapped in backticks
  escaped = escaped.replace(/\x60([^\x60\n]+)\x60/g, function (_m, code) {
    return "<code>" + code + "</code>";
  });
  // Bold **...**
  escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, function (_m, bold) {
    return "<strong>" + bold + "</strong>";
  });
  return escaped;
}

function renderKitDocText(rawText) {
  var src = String(rawText || "");
  if (!src.trim()) return '<p>该指南当前暂无内容。</p>';
  var fence = String.fromCharCode(96, 96, 96);
  var lines = src.replace(/\r\n/g, "\n").split("\n");
  var out = [];
  var inCode = false;
  var codeBuf = [];
  var ulBuf = [];
  var olBuf = [];
  var quoteBuf = [];
  var flushUl = function () {
    if (ulBuf.length) {
      out.push("<ul>" + ulBuf.map(function (x) { return "<li>" + renderKitInlineMarkdown(x) + "</li>"; }).join("") + "</ul>");
      ulBuf = [];
    }
  };
  var flushOl = function () {
    if (olBuf.length) {
      out.push("<ol>" + olBuf.map(function (x) { return "<li>" + renderKitInlineMarkdown(x) + "</li>"; }).join("") + "</ol>");
      olBuf = [];
    }
  };
  var flushQuote = function () {
    if (quoteBuf.length) {
      out.push("<blockquote>" + quoteBuf.map(function (x) { return "<div>" + renderKitInlineMarkdown(x) + "</div>"; }).join("") + "</blockquote>");
      quoteBuf = [];
    }
  };
  var flushAll = function () { flushUl(); flushOl(); flushQuote(); };

  for (var i = 0; i < lines.length; i += 1) {
    var rawLine = lines[i];
    var trimmed = rawLine.trim();
    if (trimmed.indexOf(fence) === 0) {
      flushAll();
      if (inCode) {
        out.push("<pre><code>" + escapeHtml(sanitizeKitHumanText(codeBuf.join("\n"))) + "</code></pre>");
        codeBuf = [];
        inCode = false;
      } else {
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeBuf.push(rawLine);
      continue;
    }
    if (!trimmed) {
      flushAll();
      continue;
    }
    if (/^[-*_]{3,}$/.test(trimmed)) {
      flushAll();
      out.push("<hr />");
      continue;
    }
    if (trimmed.indexOf("> ") === 0 || trimmed === ">") {
      flushUl(); flushOl();
      quoteBuf.push(trimmed.slice(1).trim());
      continue;
    }
    var ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      flushOl(); flushQuote();
      ulBuf.push(ulMatch[1]);
      continue;
    }
    var olMatch = trimmed.match(/^\d+\.\s+(.+)$/);
    if (olMatch) {
      flushUl(); flushQuote();
      olBuf.push(olMatch[1]);
      continue;
    }
    flushAll();
    if (trimmed.indexOf("#### ") === 0) out.push("<h4>" + renderKitInlineMarkdown(trimmed.slice(5)) + "</h4>");
    else if (trimmed.indexOf("### ") === 0) out.push("<h3>" + renderKitInlineMarkdown(trimmed.slice(4)) + "</h3>");
    else if (trimmed.indexOf("## ") === 0) out.push("<h2>" + renderKitInlineMarkdown(trimmed.slice(3)) + "</h2>");
    else if (trimmed.indexOf("# ") === 0) out.push("<h1>" + renderKitInlineMarkdown(trimmed.slice(2)) + "</h1>");
    else out.push("<p>" + renderKitInlineMarkdown(trimmed) + "</p>");
  }
  if (inCode && codeBuf.length) {
    out.push("<pre><code>" + escapeHtml(sanitizeKitHumanText(codeBuf.join("\n"))) + "</code></pre>");
  }
  flushAll();
  return out.join("");
}

function renderKitsModal() {
  var sw = $("kitsSwitcher");
  var sum = $("kitsSummaryLine");
  var nav = $("kitsDocNav");
  var meta = $("kitsDocMeta");
  var content = $("kitsDocContent");
  var slopCard = $("kitsSlopCard");
  var kit = getActiveKit();
  var list = Array.isArray(state.kitsList) ? state.kitsList : [];

  if (sw) {
    sw.innerHTML = list.length > 0
      ? list.map(function (k) {
          var act = kit && k.id === kit.id;
          return '<button type="button" class="kits-switch-btn' + (act ? ' active' : '') + '" data-kit-id="' + escapeHtml(k.id) + '">' + escapeHtml(k.title) + '</button>';
        }).join("")
      : '<span style="font-size:12px;color:var(--exo-ink-tertiary)">' + (state.kitsLoading ? "正在读取内置教具…" : "当前未附带离线教具") + '</span>';
  }
  if (sum) sum.textContent = kit ? (kit.summary || "随包自带，免联网可用。") : "正在读取随包内置教具…";
  if (slopCard) slopCard.classList.toggle("hidden", !(kit && kit.hasSlopChecker));
  if ($("kitsInstallWfBtn")) $("kitsInstallWfBtn").style.display = (kit && kit.hasWorkflow) ? "inline-flex" : "none";

  var docs = (kit && Array.isArray(kit.docs)) ? kit.docs : [];
  if (nav) {
    nav.innerHTML = docs.map(function (d) {
      var act = d.id === state.kitsActiveDocId;
      var docTitle = String(d.title || d.id).replace(/[（(]\s*JSON\s*[）)]/gi, "（流程模板）");
      return '<button type="button" class="kits-doc-btn' + (act ? ' active' : '') + '" data-kit-doc-id="' + escapeHtml(d.id) + '">' + escapeHtml(docTitle) + '</button>';
    }).join("");
  }
  var key = kit ? (kit.id + "::" + state.kitsActiveDocId) : "";
  var cached = key ? state.kitsDocCache[key] : null;
  if (meta) meta.textContent = cached ? (cached.title || "") : "";
  if (content) content.innerHTML = cached ? renderKitDocText(cached.content || "") : "<p>正在加载教程原文…</p>";

  var rep = state.kitsSlopReport;
  var resBox = $("kitsSlopResult");
  if (resBox) {
    if (!rep) { resBox.classList.add("hidden"); resBox.innerHTML = ""; }
    else {
      resBox.classList.remove("hidden");
      resBox.innerHTML = '<div style="white-space:pre-wrap;line-height:1.6">' + escapeHtml(rep.summary || "离线体检完成。") + '</div>';
    }
  }
}

function loadKitDoc(kitId, docId) {
  if (!kitId || !docId) return;
  state.kitsActiveKitId = kitId;
  state.kitsActiveDocId = docId;
  var key = kitId + "::" + docId;
  if (state.kitsDocCache[key]) { renderKitsModal(); return; }
  renderKitsModal();
  fetchJson("/api/exoskeleton/desktop/kits/doc?kit=" + encodeURIComponent(kitId) + "&doc=" + encodeURIComponent(docId)).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      state.kitsDocCache[key] = res.data;
      renderKitsModal();
    }
  });
}

function refreshBuiltinKits() {
  state.kitsLoading = true;
  renderKitsModal();
  return fetchJson("/api/exoskeleton/desktop/kits").then(function (res) {
    state.kitsLoading = false;
    state.kitsLoaded = true;
    if (res.ok && res.data && Array.isArray(res.data.kits)) {
      state.kitsList = res.data.kits;
      if (state.kitsList[0]) {
        state.kitsActiveKitId = state.kitsList[0].id;
        var firstDoc = Array.isArray(state.kitsList[0].docs) && state.kitsList[0].docs[0];
        if (firstDoc) loadKitDoc(state.kitsList[0].id, firstDoc.id);
      }
    }
    renderKitsModal();
  });
}

/* ===== Classic Workbench Host Shim (100% Backward Compatible with server.test.ts) ===== */
function loadScript(src) {
  return new Promise(function (resolve, reject) {
    var s = document.createElement("script");
    s.src = src;
    s.onload = resolve;
    s.onerror = function () { reject(new Error("脚本加载失败：" + src)); };
    document.head.appendChild(s);
  });
}

function createClassicHostShim() {
  var paneTabs = [];
  var activeTabId = "";
  var currentSessionId = "standalone";
  var sessionSubs = [];
  function emit(list, arg) { list.forEach(function (fn) { try { fn(arg); } catch (e) {} }); }
  function renderPane() {
    var mount = $("exo-sidebar-mount");
    if (!mount || !window.React || !window.ReactDOM) return;
    var cur = paneTabs.find(function (t) { return t.id === activeTabId; }) || paneTabs[0];
    if (cur && cur.component) window.ReactDOM.render(window.React.createElement(cur.component, {}), mount);
  }
  var sidebarRightTabs = {
    register: function (tab) {
      if (tab && tab.id) {
        paneTabs = paneTabs.filter(function (x) { return x.id !== tab.id; }).concat([tab]);
        if (!activeTabId) activeTabId = tab.id;
      }
      return function () { paneTabs = paneTabs.filter(function (x) { return x.id !== (tab && tab.id); }); };
    }
  };
  var sidebarRight = {
    openTabIn: function (_sid, tabId) { activeTabId = tabId || activeTabId; renderPane(); }
  };
  var slots = {
    register: function (slotName, fnOrComp) {
      if (slotName === "sidebar.right.pane.tab" && fnOrComp) sidebarRightTabs.register({ id: "dsh-workbench-v2", component: fnOrComp });
      return function () {};
    }
  };
  var sessionsSvc = {
    get activeSessionId() { return currentSessionId; },
    list: { getSnapshot: function () { var b = {}; b[currentSessionId] = { id: currentSessionId }; return { activeSessionId: currentSessionId, byId: b }; }, subscribe: function (fn) { sessionSubs.push(fn); return function () {}; } },
    subscribe: function (fn) { sessionSubs.push(fn); return function () {}; },
    openSession: function (sid) { if (sid) { currentSessionId = String(sid); emit(sessionSubs, { activeSessionId: currentSessionId }); } return true; }
  };
  function hostGet(name) {
    if (name === "slots") return slots;
    if (name === "sidebarRight") return sidebarRight;
    if (name === "sidebarRightTabs") return sidebarRightTabs;
    if (name === "sessions") return sessionsSvc;
    return null;
  }
  return {
    ctx: {
      slots: slots, sidebarRight: sidebarRight, sidebarRightTabs: sidebarRightTabs, get: hostGet,
      inject: function (_d, fn) { if (typeof fn === "function") return fn({ slots: slots, sidebarRight: sidebarRight, sidebarRightTabs: sidebarRightTabs, get: hostGet, effect: function () {} }); }
    },
    sidebarRight: sidebarRight,
    sidebarRightTabs: sidebarRightTabs,
    renderAll: renderPane
  };
}

function openClassicWorkbench() {
  closeModal("settingsModal");
  var shell = $("classicShell");
  if (shell) shell.classList.add("open");
  if (state.classicLoaded || state.classicLoading) return;
  state.classicLoading = true;
  var host = createClassicHostShim();
  window.__EXOSKELETON_HOST__ = host;
  window.__ModuleLoader__ = { load: function (reg) { window.__EXOSKELETON_MOD_REG__ = reg; } };
  loadScript("/vendor/react.production.min.js")
    .then(function () { return loadScript("/vendor/react-dom.production.min.js"); })
    .then(function () { return loadScript(CLIENT_BUNDLE_URL); })
    .then(function () {
      var reg = window.__EXOSKELETON_MOD_REG__;
      if (!reg || typeof reg.factory !== "function") throw new Error("未找到经典工作台入口");
      var mod = reg.factory(function (id) { return id === "react" ? window.React : (id === "react-dom" ? window.ReactDOM : null); });
      mod.apply(host.ctx);
      host.sidebarRight.openTabIn("standalone", "dsh-workbench-v2");
      host.renderAll();
      if (mod.__internals && typeof mod.__internals.loadState === "function") mod.__internals.loadState();
      state.classicLoaded = true;
      state.classicLoading = false;
    })
    .catch(function (err) {
      state.classicLoading = false;
      if ($("exo-boot-state")) $("exo-boot-state").textContent = "经典视图加载失败：" + String((err && err.message) || err);
    });
}
