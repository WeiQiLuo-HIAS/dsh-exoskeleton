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

function buildFileManagerIntegrationSpecText() {
  var origin = (typeof window !== "undefined" && window.location && window.location.origin && window.location.origin !== "null")
    ? window.location.origin
    : (state.daemonOrigin || "http://localhost:18956");
  var ws = typeof getTargetWorkspaceDir === "function" ? (getTargetWorkspaceDir() || "<workspaceDir>") : "<workspaceDir>";
  return [
    "外骨骼 · 外部软件与文件版本管理对接清单",
    "本机服务地址：" + origin,
    "当前项目目录：" + ws,
    "",
    "1. 历史备份与文件只读读取接口：",
    "- GET  " + origin + "/api/exoskeleton/undo/list?workspaceDir=<dir>   查询未提交改动、版本记录或本地备份",
    "- POST " + origin + "/api/exoskeleton/undo/snapshot                   创建改动前本地轻量备份",
    "- POST " + origin + "/api/exoskeleton/undo/revert                     无损恢复上一步或指定历史版本",
    "- GET  " + origin + "/api/exoskeleton/mobile/files/recent             查询近期产物与受控目录文件",
    "- GET  " + origin + "/api/exoskeleton/mobile/files/download?fileId=.. 只读读取指定文件",
    "",
    "2. 注册外部软件并整页替换「历史版本」页签（随时可切回内置）：",
    "- POST " + origin + "/api/exoskeleton/extensions",
    '  JSON 示例：{ "id": "my-file-manager", "name": "外部文件与版本管理", "slot": "view", "slotTypes": ["stage_tab"], "hostKind": "local_web", "url": "http://localhost:<port>/", "replacesDefaultView": "vault", "persist": true }',
    "- POST " + origin + "/api/exoskeleton/extensions/replace-view",
    '  JSON 示例：{ "view": "vault", "extensionId": "my-file-manager" }',
    "- GET  " + origin + "/api/exoskeleton/extensions/health?id=my-file-manager",
    "  探活检查：返回 reachable: true / false，用于主台自动显示在线态或离线降级提示。"
  ].join("\n");
}

function openVaultExtensionMountForm() {
  if (typeof closeSidePeek === "function" && state.peekMode) {
    closeSidePeek();
  }
  if (typeof setActiveView === "function") {
    setActiveView("vault", { forceBuiltin: true });
  }
  setTimeout(function () {
    var extDetails = $("vaultExtensionsSection");
    if (extDetails && extDetails.tagName === "DETAILS") {
      extDetails.open = true;
    }
    var targetEl = extDetails || $("extInstalledList");
    if (targetEl && typeof targetEl.scrollIntoView === "function") {
      try { targetEl.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
    }
    var nameInp = $("extNameInput") || $("extIdInput");
    if (nameInp && typeof nameInp.focus === "function") {
      try { nameInp.focus(); } catch (e) {}
    }
  }, 30);
}

function bindUndoBoxIntegrationDelegation(box) {
  if (!box || box.getAttribute("data-vault-api-bound") === "1") return;
  box.setAttribute("data-vault-api-bound", "1");
  box.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    if (t.closest("[data-copy-file-mgr-api]")) {
      ev.preventDefault();
      if (typeof copyToClipboard === "function") {
        copyToClipboard(buildFileManagerIntegrationSpecText(), "已复制外部软件对接清单");
      }
      return;
    }
    if (t.closest("[data-open-vault-ext-mount]")) {
      ev.preventDefault();
      openVaultExtensionMountForm();
    }
  });
}

function renderFileManagerSlotCardHtml() {
  return (
    '<div class="timeline-row" style="border-style:dashed;background:var(--exo-surface-subtle, rgba(0,0,0,0.015))">' +
      '<div class="timeline-info">' +
        '<div class="timeline-title">接入外部文件或版本管理软件（可整页替换）</div>' +
        '<div class="timeline-meta">内置页提供轻量备份与一键恢复；如需目录树、标签归档或专业文件管理，可接入本机外部软件整页替换此页，随时可一键切回内置。</div>' +
      '</div>' +
      '<div class="timeline-actions" style="display:flex;gap:6px;flex-shrink:0">' +
        '<button type="button" class="btn-mini" data-copy-file-mgr-api="1">复制对接清单</button>' +
        '<button type="button" class="btn-mini primary" data-open-vault-ext-mount="1">接入外部软件</button>' +
      '</div>' +
    '</div>'
  );
}

function renderCollapsedRawHistoryHtml(label, rowsHtml) {
  if (!rowsHtml || rowsHtml.length === 0) return "";
  return (
    '<details class="vault-raw-history" style="margin-top:4px">' +
      '<summary style="cursor:pointer;font-size:12.5px;color:var(--exo-ink-secondary);padding:6px 4px;user-select:none">' +
        escapeHtml(label) +
      '</summary>' +
      '<div class="timeline-list" style="margin-top:6px">' + rowsHtml.join("") + '</div>' +
    '</details>'
  );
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
  bindUndoBoxIntegrationDelegation(box);
  var u = state.undo;
  if (!u) { box.innerHTML = renderFileManagerSlotCardHtml(); return; }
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
    var nonGitTop = [
      '<div class="timeline-row">' +
        '<div class="timeline-info"><div class="timeline-title">本地轻量备份已就绪</div><div class="timeline-meta">改动前点「创建备份」即可无损恢复；下方保留全部开放接口供专业文件管理软件接入。</div></div>' +
        '<button type="button" class="btn-mini" data-ask-ai="enable-git-backup">开启完整版本库</button>' +
      '</div>',
      renderFileManagerSlotCardHtml(),
      renderCollapsedRawHistoryHtml("展开本地备份记录（" + snapRows.length + " 条）", snapRows)
    ];
    box.innerHTML = nonGitTop.join("");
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
  out.push(renderFileManagerSlotCardHtml());
  var commits = Array.isArray(u.commits) ? u.commits : [];
  var commitRows = [];
  for (var i = 0; i < Math.min(commits.length, 8); i += 1) {
    var c = commits[i];
    var canRow = isCommitRevertable(c) && u.clean !== false && !state.reverting;
    commitRows.push(
      '<div class="timeline-row">' +
        '<div class="timeline-info"><div class="timeline-title">' + escapeHtml(sanitizePlainCopy(c.title || c.shortHash)) + '</div><div class="timeline-meta">' + escapeHtml(c.shortHash || "") + ' · ' + escapeHtml(formatTime(c.at)) + ' · ' + (c.filesChanged || 0) + ' 个文件</div></div>' +
        '<button type="button" class="btn-mini" data-revert-hash="' + escapeHtml(c.hash) + '"' + (canRow ? '' : ' disabled') + '>恢复此版本</button>' +
      '</div>'
    );
  }
  if (commitRows.length > 0) {
    out.push(renderCollapsedRawHistoryHtml("展开底层提交记录（" + commitRows.length + " 条，默认收起）", commitRows));
  }
  box.innerHTML = out.join("");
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
    var isEphemeral = rawCat.indexOf("ephemeral") >= 0 || rawPath.indexOf("tape/") === 0;
    var defaultProjectLabel = isEphemeral ? "临时记录" : "领域知识";
    var rawLabel = item.label === "单次临时事实" ? "" : item.label;
    var label = rawLabel || (isProtected ? "核心偏好" : (category === "habit" ? "长期习惯" : (category === "work" ? "工作规范" : defaultProjectLabel)));
    return {
      id: idStr,
      title: String(item.title || label),
      text: text || String(item.title || "未命名记忆"),
      category: category,
      rawCategory: rawCat || (isEphemeral ? "ephemeral" : "domain"),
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
  var ext = ensureExtSourcesState();
  if (!q) {
    ext.searchHits = [];
    if (box) { box.classList.add("hidden"); box.textContent = ""; }
    renderMemoryStage();
    return;
  }
  renderMemoryStage();
  var localStats = countLocalMemoryAndPrefMatches(q);
  fetchJson("/api/exoskeleton/memory/search", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: q, topK: 15 })
  }).then(function (res) {
    var allHits = (res.ok && res.data && Array.isArray(res.data.hits)) ? res.data.hits : [];
    var backendHits = allHits.length;
    ext.searchHits = allHits.filter(function (h) {
      return h && (h.external || String(h.path || "").indexOf("external/") === 0);
    });
    var combined = Math.max(localStats.total, backendHits + localStats.prefCount);
    if (box) {
      box.classList.remove("hidden");
      box.textContent = combined > 0
        ? ("共找到 " + combined + " 条匹配记忆与知识" + (ext.searchHits.length > 0 ? ("（含本机知识源 " + ext.searchHits.length + " 条）") : "") + "。")
        : "未找到包含「" + q + "」的记忆或知识，可点击「联想搜索」尝试相近意思。";
    }
    renderMemoryStage();
  });
}

/* ===== Unified External Knowledge Sources Management (Read-Only Hub) ===== */
function ensureExtSourcesState() {
  if (!state.extSources || typeof state.extSources !== "object") {
    state.extSources = {
      loaded: false,
      loading: false,
      discovering: false,
      adding: false,
      busyId: "",
      addFormOpen: false,
      sources: [],
      cortexSummary: null,
      totals: null,
      discovery: null,
      expandedFiles: {},
      expandedLoading: {},
      reader: null,
      searchHits: [],
      draftPath: "",
      draftLabel: "",
      draftKind: "kb_dir"
    };
  }
  return state.extSources;
}

function refreshExternalKnowledgeSources() {
  var ext = ensureExtSourcesState();
  ext.loading = true;
  return fetchJson("/api/exoskeleton/memory/sources").then(function (res) {
    ext.loading = false;
    ext.loaded = true;
    if (res.ok && res.data && Array.isArray(res.data.sources)) {
      ext.sources = res.data.sources;
      ext.cortexSummary = res.data.cortexSummary || null;
      ext.totals = res.data.totals || null;
    }
    if (state.activeView === "memory") renderMemoryStage();
  });
}

function discoverExternalKnowledgeSources() {
  var ext = ensureExtSourcesState();
  if (ext.discovering) return;
  ext.discovering = true;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources/discover", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({})
  }).then(function (res) {
    ext.discovering = false;
    if (res.ok && res.data && res.data.ok !== false) {
      ext.discovery = res.data;
      if (Array.isArray(res.data.mountedSources)) ext.sources = res.data.mountedSources;
      if (res.data.cortexSummary) ext.cortexSummary = res.data.cortexSummary;
      if (res.data.totals) ext.totals = res.data.totals;
      ext.loaded = true;
      var candCnt = Array.isArray(res.data.candidates) ? res.data.candidates.length : 0;
      showToast(candCnt > 0 ? ("已扫描到 " + candCnt + " 个新的本机知识源") : "扫描完成，本机知识源已全部接入");
    } else {
      showToast((res.data && res.data.error) || "本机知识扫描未完成");
    }
    renderMemoryStage();
  });
}

function addExternalKnowledgeSource(payload) {
  var ext = ensureExtSourcesState();
  var dirPath = String((payload && payload.path) || "").trim();
  if (!dirPath) {
    showToast("请先填写或选择一个本地知识文件夹");
    return;
  }
  ext.adding = true;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "add",
      path: dirPath,
      label: String((payload && payload.label) || "").trim(),
      kind: String((payload && payload.kind) || "custom").trim(),
      autoDiscovered: Boolean(payload && payload.autoDiscovered)
    })
  }).then(function (res) {
    ext.adding = false;
    if (res.ok && res.data && res.data.ok !== false) {
      var src = res.data.source || {};
      showToast("已只读接入「" + (src.label || dirPath) + "」（" + Number(src.fileCount || 0) + " 份文档）");
      if (!payload || !payload.fromDiscovery) {
        ext.addFormOpen = false;
        ext.draftPath = "";
        ext.draftLabel = "";
      }
      if (ext.discovery && Array.isArray(ext.discovery.candidates)) {
        var addedNorm = dirPath.toLowerCase();
        ext.discovery.candidates = ext.discovery.candidates.filter(function (c) {
          return String((c && c.path) || "").trim().toLowerCase() !== addedNorm;
        });
      }
      refreshExternalKnowledgeSources();
    } else {
      showToast((res.data && res.data.error) || "接入知识文件夹失败");
      renderMemoryStage();
    }
  });
}

function mountAllDiscoveredKnowledgeSources() {
  var ext = ensureExtSourcesState();
  var cands = (ext.discovery && Array.isArray(ext.discovery.candidates)) ? ext.discovery.candidates : [];
  if (cands.length === 0 || ext.adding) return;
  ext.adding = true;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "mount_batch",
      items: cands.map(function (c) {
        return { path: c.path, label: c.label, kind: c.kind };
      })
    })
  }).then(function (res) {
    ext.adding = false;
    if (res.ok && res.data && res.data.ok !== false) {
      showToast("已一键接入 " + Number(res.data.addedCount || 0) + " 个本机知识源");
      if (ext.discovery) ext.discovery.candidates = [];
      refreshExternalKnowledgeSources();
    } else {
      showToast((res.data && res.data.error) || "批量接入失败");
      renderMemoryStage();
    }
  });
}

function toggleExternalKnowledgeSource(sourceId, nextEnabled) {
  var ext = ensureExtSourcesState();
  var sid = String(sourceId || "").trim();
  if (!sid || ext.busyId) return;
  ext.busyId = sid;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "toggle", id: sid, enabled: Boolean(nextEnabled) })
  }).then(function (res) {
    ext.busyId = "";
    if (res.ok && res.data && res.data.ok !== false) {
      if (!nextEnabled && ext.expandedFiles) delete ext.expandedFiles[sid];
      showToast(nextEnabled ? "已启用该知识源并加入搜索" : "已停用该知识源并暂停搜索");
      refreshExternalKnowledgeSources();
    } else {
      showToast((res.data && res.data.error) || "切换状态失败");
      renderMemoryStage();
    }
  });
}

function removeExternalKnowledgeSource(sourceId, label) {
  var ext = ensureExtSourcesState();
  var sid = String(sourceId || "").trim();
  if (!sid || ext.busyId) return;
  var msg = "确认移除「" + (label || sid) + "」吗？\n仅从搜索索引中移除，不会删除或修改磁盘上的原文件。";
  if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm(msg)) return;
  ext.busyId = sid;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "remove", id: sid })
  }).then(function (res) {
    ext.busyId = "";
    if (res.ok && res.data && res.data.ok !== false) {
      if (ext.expandedFiles) delete ext.expandedFiles[sid];
      if (ext.reader && ext.reader.sourceId === sid) ext.reader = null;
      showToast("已移出搜索索引，原文件未受任何影响");
      refreshExternalKnowledgeSources();
    } else {
      showToast((res.data && res.data.error) || "移除接入失败");
      renderMemoryStage();
    }
  });
}

function toggleExternalSourceFiles(sourceId) {
  var ext = ensureExtSourcesState();
  var sid = String(sourceId || "").trim();
  if (!sid) return;
  if (ext.expandedFiles[sid]) {
    delete ext.expandedFiles[sid];
    renderMemoryStage();
    return;
  }
  ext.expandedLoading[sid] = true;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/sources", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "files", id: sid })
  }).then(function (res) {
    delete ext.expandedLoading[sid];
    if (res.ok && res.data && Array.isArray(res.data.files)) {
      ext.expandedFiles[sid] = res.data.files;
    } else {
      showToast((res.data && res.data.error) || "读取文档列表失败");
    }
    renderMemoryStage();
  });
}

function openExternalDocReader(virtualPath, opts) {
  var ext = ensureExtSourcesState();
  var vPath = String(virtualPath || "").trim();
  if (!vPath) return;
  var startLine = Math.max(1, Number((opts && opts.lineStart) || 1));
  var appendMode = Boolean(opts && opts.append);
  var prevContent = (appendMode && ext.reader && ext.reader.path === vPath) ? String(ext.reader.content || "") : "";
  var prevStart = (appendMode && ext.reader && ext.reader.path === vPath) ? Number(ext.reader.lineStart || 1) : startLine;
  ext.reader = {
    path: vPath,
    title: (opts && opts.title) || (ext.reader && ext.reader.path === vPath ? ext.reader.title : vPath),
    sourceLabel: (opts && opts.sourceLabel) || (ext.reader && ext.reader.path === vPath ? ext.reader.sourceLabel : ""),
    sourceId: (ext.reader && ext.reader.path === vPath ? ext.reader.sourceId : ""),
    originPath: (ext.reader && ext.reader.path === vPath ? ext.reader.originPath : ""),
    lineStart: prevStart,
    lineEnd: startLine + 119,
    totalLines: (ext.reader && ext.reader.path === vPath ? ext.reader.totalLines : 0),
    truncated: false,
    content: prevContent,
    loading: true,
    error: ""
  };
  renderMemoryStage();
  if (state.peekMode === "external_doc" && typeof renderSidePeek === "function") renderSidePeek();
  return fetchJson("/api/exoskeleton/memory/read", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: vPath, lineStart: startLine, lineEnd: startLine + 119, maxChars: 10000 })
  }).then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      var d = res.data;
      ext.reader = {
        path: d.path || vPath,
        title: (opts && opts.title) || (ext.reader && ext.reader.title) || d.path || vPath,
        sourceLabel: d.sourceLabel || (opts && opts.sourceLabel) || "本机知识源",
        sourceId: d.sourceId || "",
        originPath: d.originPath || "",
        lineStart: appendMode ? prevStart : (d.lineStart || startLine),
        lineEnd: d.lineEnd || startLine,
        totalLines: d.totalLines || 0,
        truncated: Boolean(d.truncated),
        content: appendMode && prevContent ? (prevContent + "\n" + (d.content || "")) : (d.content || ""),
        loading: false,
        error: ""
      };
    } else {
      ext.reader.loading = false;
      ext.reader.error = (res.data && res.data.error) || "无法读取该外部文档";
    }
    renderMemoryStage();
    if (state.peekMode === "external_doc" && typeof renderSidePeek === "function") renderSidePeek();
  });
}

function bindExternalKnowledgeSourceEvents() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (typeof window !== "undefined" && window.__exoExtSourcesBound) return;
  if (typeof window !== "undefined") window.__exoExtSourcesBound = true;

  document.addEventListener("input", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.getAttribute !== "function") return;
    var field = t.getAttribute("data-ext-draft");
    if (!field) return;
    var ext = ensureExtSourcesState();
    if (field === "path") ext.draftPath = t.value;
    else if (field === "label") ext.draftLabel = t.value;
    else if (field === "kind") ext.draftKind = t.value;
  });

  document.addEventListener("change", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.getAttribute !== "function") return;
    if (t.getAttribute("data-ext-draft") === "kind") {
      ensureExtSourcesState().draftKind = t.value;
    }
  });

  document.addEventListener("click", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.closest !== "function") return;

    if (t.closest("[data-ext-discover]")) {
      discoverExternalKnowledgeSources();
      return;
    }
    if (t.closest("[data-ext-toggle-add]")) {
      var ext = ensureExtSourcesState();
      ext.addFormOpen = !ext.addFormOpen;
      renderMemoryStage();
      return;
    }
    if (t.closest("[data-ext-add-cancel]")) {
      ensureExtSourcesState().addFormOpen = false;
      renderMemoryStage();
      return;
    }
    if (t.closest("[data-ext-add-submit]")) {
      var extSub = ensureExtSourcesState();
      var pEl = $("extSourcePathInput");
      var lEl = $("extSourceLabelInput");
      var kEl = $("extSourceKindSelect");
      var pathVal = pEl ? pEl.value : extSub.draftPath;
      var labelVal = lEl ? lEl.value : extSub.draftLabel;
      var kindVal = kEl ? kEl.value : extSub.draftKind;
      extSub.draftPath = pathVal;
      extSub.draftLabel = labelVal;
      extSub.draftKind = kindVal;
      addExternalKnowledgeSource({ path: pathVal, label: labelVal, kind: kindVal });
      return;
    }
    var mountOneBtn = t.closest("[data-ext-mount-one]");
    if (mountOneBtn) {
      var idx = Number(mountOneBtn.getAttribute("data-ext-mount-one"));
      var extM = ensureExtSourcesState();
      var cand = extM.discovery && Array.isArray(extM.discovery.candidates) ? extM.discovery.candidates[idx] : null;
      if (cand) {
        addExternalKnowledgeSource({ path: cand.path, label: cand.label, kind: cand.kind, autoDiscovered: true, fromDiscovery: true });
      }
      return;
    }
    if (t.closest("[data-ext-mount-all]")) {
      mountAllDiscoveredKnowledgeSources();
      return;
    }
    if (t.closest("[data-ext-close-discover]")) {
      ensureExtSourcesState().discovery = null;
      renderMemoryStage();
      return;
    }
    var toggleBtn = t.closest("[data-ext-toggle-enable]");
    if (toggleBtn) {
      var tid = toggleBtn.getAttribute("data-ext-toggle-enable");
      var nextOn = toggleBtn.getAttribute("data-ext-next-enabled") === "1";
      toggleExternalKnowledgeSource(tid, nextOn);
      return;
    }
    var filesBtn = t.closest("[data-ext-toggle-files]");
    if (filesBtn) {
      toggleExternalSourceFiles(filesBtn.getAttribute("data-ext-toggle-files"));
      return;
    }
    var rmBtn = t.closest("[data-ext-remove]");
    if (rmBtn) {
      removeExternalKnowledgeSource(rmBtn.getAttribute("data-ext-remove"), rmBtn.getAttribute("data-ext-remove-label"));
      return;
    }
    var docBtn = t.closest("[data-open-ext-doc]");
    if (docBtn) {
      openExternalDocReader(docBtn.getAttribute("data-open-ext-doc"), {
        lineStart: Number(docBtn.getAttribute("data-ext-line-start") || 1),
        sourceLabel: docBtn.getAttribute("data-ext-source-label") || "",
        title: docBtn.getAttribute("data-ext-doc-title") || ""
      });
      return;
    }
    if (t.closest("[data-close-ext-reader]")) {
      ensureExtSourcesState().reader = null;
      renderMemoryStage();
      return;
    }
    if (t.closest("[data-ext-reader-more]")) {
      var r = ensureExtSourcesState().reader;
      if (r && r.path && !r.loading) {
        openExternalDocReader(r.path, {
          lineStart: Number(r.lineEnd || 1) + 1,
          sourceLabel: r.sourceLabel,
          title: r.title,
          append: true
        });
      }
      return;
    }
    if (t.closest("[data-ext-clear-hits]")) {
      ensureExtSourcesState().searchHits = [];
      renderMemoryStage();
      return;
    }
  });
}

bindExternalKnowledgeSourceEvents();

/* ===== Inline Preference Scope Editor ("改适用范围") ===== */
function normalizeScopeDraftForSave(rawDraft) {
  var list = typeof parsePrefScopeList === "function"
    ? parsePrefScopeList(rawDraft)
    : String(rawDraft || "").split(/[,，、/\n]+/).map(function (s) { return s.trim(); }).filter(function (s) {
        var low = s.toLowerCase();
        return Boolean(s) && low !== "*" && low !== "all" && low !== "global" && low !== "全局" && low !== "全部项目";
      });
  return list.length > 0 ? list : ["*"];
}

function savePreferenceScope(prefId, rawDraft) {
  var pid = String(prefId || "").trim();
  if (!pid || state.savingPrefScopeId) return Promise.resolve();
  var appliesTo = normalizeScopeDraftForSave(rawDraft);
  state.savingPrefScopeId = pid;
  renderMemoryStage();
  return fetchJson("/api/exoskeleton/memory/preferences", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: "update_scope", id: pid, appliesTo: appliesTo })
  }).then(function (res) {
    state.savingPrefScopeId = "";
    if (res.ok && res.data && res.data.ok !== false) {
      var updatedPref = res.data.preference || null;
      if (updatedPref && Array.isArray(state.preferences)) {
        state.preferences = state.preferences.map(function (item) {
          return item && item.id === pid ? Object.assign({}, item, updatedPref) : item;
        });
      }
      state.editingPrefScopeId = "";
      state.editingPrefScopeDraft = "";
      showToast("已更新适用范围");
      if (typeof refreshMemoryCards === "function") return refreshMemoryCards();
      renderMemoryStage();
    } else {
      showToast((res.data && res.data.error) || "更新适用范围失败，请重试");
      renderMemoryStage();
    }
  });
}

function bindPreferenceScopeEvents() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (typeof window !== "undefined" && window.__exoPrefScopeBound) return;
  if (typeof window !== "undefined") window.__exoPrefScopeBound = true;

  document.addEventListener("input", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.getAttribute !== "function") return;
    var pid = t.getAttribute("data-pref-scope-input");
    if (!pid) return;
    state.editingPrefScopeDraft = t.value;
  });

  document.addEventListener("keydown", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.getAttribute !== "function") return;
    var pid = t.getAttribute("data-pref-scope-input");
    if (!pid) return;
    if (ev.key === "Enter" && !ev.isComposing) {
      ev.preventDefault();
      savePreferenceScope(pid, t.value);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      state.editingPrefScopeId = "";
      state.editingPrefScopeDraft = "";
      renderMemoryStage();
    }
  });

  document.addEventListener("click", function (ev) {
    var t = ev && ev.target;
    if (!t || typeof t.closest !== "function") return;

    var editBtn = t.closest("[data-edit-pref-scope]");
    if (editBtn) {
      var pid = String(editBtn.getAttribute("data-edit-pref-scope") || "").trim();
      if (!pid) return;
      if (state.editingPrefScopeId === pid) {
        state.editingPrefScopeId = "";
        state.editingPrefScopeDraft = "";
      } else {
        var hit = (Array.isArray(state.preferences) ? state.preferences : []).find(function (item) { return item && item.id === pid; });
        var curSpecs = typeof parsePrefScopeList === "function" ? parsePrefScopeList(hit && hit.appliesTo) : [];
        state.editingPrefScopeId = pid;
        state.editingPrefScopeDraft = curSpecs.length > 0 ? curSpecs.join("，") : "全部项目";
      }
      renderMemoryStage();
      return;
    }

    var chipBtn = t.closest("[data-pref-scope-chip]");
    if (chipBtn) {
      var preset = String(chipBtn.getAttribute("data-pref-scope-chip") || "").trim();
      var chipPid = String(chipBtn.getAttribute("data-pref-scope-id") || state.editingPrefScopeId || "").trim();
      if (!preset || !chipPid) return;
      var curInput = document.querySelector ? document.querySelector('[data-pref-scope-input="' + chipPid.replace(/"/g, '\\"') + '"]') : null;
      var baseText = curInput ? curInput.value : (state.editingPrefScopeDraft || "");
      if (preset === "全部项目") {
        state.editingPrefScopeDraft = "全部项目";
      } else {
        var curList = typeof parsePrefScopeList === "function" ? parsePrefScopeList(baseText) : [];
        var idx = -1;
        for (var i = 0; i < curList.length; i += 1) {
          if (curList[i].toLowerCase() === preset.toLowerCase()) { idx = i; break; }
        }
        if (idx >= 0) curList.splice(idx, 1);
        else curList.push(preset);
        state.editingPrefScopeDraft = curList.length > 0 ? curList.join("，") : "全部项目";
      }
      renderMemoryStage();
      return;
    }

    var saveBtn = t.closest("[data-save-pref-scope]");
    if (saveBtn) {
      var savePid = String(saveBtn.getAttribute("data-save-pref-scope") || "").trim();
      if (!savePid) return;
      var inp = document.querySelector ? document.querySelector('[data-pref-scope-input="' + savePid.replace(/"/g, '\\"') + '"]') : null;
      var val = inp ? inp.value : state.editingPrefScopeDraft;
      savePreferenceScope(savePid, val);
      return;
    }

    var cancelBtn = t.closest("[data-cancel-pref-scope]");
    if (cancelBtn) {
      state.editingPrefScopeId = "";
      state.editingPrefScopeDraft = "";
      renderMemoryStage();
      return;
    }
  });
}

bindPreferenceScopeEvents();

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
        (connection.lastVerifiedEntry === "restricted" ? " · 手机专用入口" : " · 备用入口"))
    : "本次服务启动后尚无配对长连接的验证记录";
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
    : (state.daemonOrigin || "http://localhost:18956");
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
    ? '<span class="pill-chip">正在检查本机 Codex…</span>'
    : (codexReady
      ? '<span class="pill-chip ok">本机 Codex 已就绪</span>'
      : '<span class="pill-chip amber">未检测到本机 Codex</span>');

  var showForm = Boolean(ao.formOpen || (loaded && profiles.length === 0));
  var draft = (ao.draft && typeof ao.draft === "object") ? ao.draft : {};
  var editingId = String(ao.editingId || "");
  var formName = draft.name != null ? String(draft.name) : "API 观察员";
  var formBaseUrl = draft.baseUrl != null ? String(draft.baseUrl) : "https://api.openai.com/v1";
  var formModel = draft.model != null ? String(draft.model) : "gpt-5.4-mini";
  var formWireApi = String(draft.wireApi || "auto");
  var formSandbox = String(draft.sandbox || "read-only") === "workspace-write" ? "workspace-write" : "read-only";
  var formRolePrompt = draft.rolePrompt != null ? String(draft.rolePrompt) : "";
  var keyPlaceholder = editingId
    ? (draft.apiKey ? "已输入新密钥（不回显），留空沿用新输入" : "留空则沿用已保存密钥")
    : (draft.apiKey ? "已输入待保存密钥（不回显），可直接保存或重填" : "粘贴 DeepSeek / GLM / Kimi / OpenAI 等兼容 API 密钥");

  var modelCandidates = ["deepseek-chat", "deepseek-reasoner", "glm-4.5", "kimi-k2-0905-preview", "qwen3-coder-plus", "gpt-5.4-mini", "gpt-5.4", "o4-mini"];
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
        '<div class="api-obs-form-title">' + (editingId ? '编辑 API 助手配置' : '新增 API 助手配置（支持多厂商多开）') + '</div>' +
        '<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px">' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="deepseek">DeepSeek</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="glm">智谱 GLM</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="kimi">Kimi</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="qwen">通义千问</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="openrouter">OpenRouter</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="openai">OpenAI</button>' +
          '<button type="button" class="filter-chip soft-chip" data-api-obs-preset="custom">自定义兼容</button>' +
        '</div>' +
        '<div class="api-obs-form-grid">' +
          '<label class="api-obs-field">' +
            '<span>配置名称</span>' +
            '<input type="text" id="apiObsNameInput" data-api-obs-field="name" value="' + escapeHtml(formName) + '" placeholder="如 DeepSeek / GLM / Kimi 助手" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>API 密钥</span>' +
            '<input type="password" id="apiObsKeyInput" data-api-obs-field="apiKey" autocomplete="new-password" value="" placeholder="' + escapeHtml(keyPlaceholder) + '" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>接口地址</span>' +
            '<input type="text" id="apiObsBaseUrlInput" data-api-obs-field="baseUrl" value="' + escapeHtml(formBaseUrl) + '" placeholder="https://api.deepseek.com/v1" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>模型名</span>' +
            '<input type="text" id="apiObsModelInput" data-api-obs-field="model" list="apiObserverModelList" value="' + escapeHtml(formModel) + '" placeholder="deepseek-chat / glm-4.5 / kimi-k2" />' +
          '</label>' +
          '<label class="api-obs-field">' +
            '<span>接口协议</span>' +
            '<select id="apiObsWireApiSelect" data-api-obs-field="wireApi">' +
              '<option value="auto"' + (!formWireApi || formWireApi === "auto" ? ' selected' : '') + '>自动匹配（非 OpenAI 默认 Chat）</option>' +
              '<option value="chat"' + (formWireApi === "chat" ? ' selected' : '') + '>Chat Completions（DeepSeek / GLM / Kimi）</option>' +
              '<option value="responses"' + (formWireApi === "responses" ? ' selected' : '') + '>Responses API（OpenAI 新版）</option>' +
            '</select>' +
          '</label>' +
          '<label class="api-obs-field">' +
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
    '<p class="api-obs-desc">支持 DeepSeek、智谱 GLM、Kimi、通义千问、OpenRouter、OpenAI 及任意兼容接口。可保存多套配置并同时拉多位助手进群看代码，各扣各的 API 额度。</p>' +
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
    policyHtml = '<div style="font-size:12px;color:var(--exo-ink-tertiary)">正在读取预算与调度设置…</div>';
  } else {
    var noExtra = Boolean(pol.resourceBounds && pol.resourceBounds.noExtraCost);
    var rules = Array.isArray(pol.scheduleRules) ? pol.scheduleRules : [];
    var qw = pol.quietWindow || {};
    var quietOn = Boolean(qw.currentlyActive || qw.enabled);
    policyHtml =
      '<div class="setting-list">' +
        '<div class="setting-item">' +
          '<div><div style="font-weight:520">禁止额外扣费</div><div style="font-size:11.5px;color:var(--exo-ink-tertiary)">执行前拦截可能触发额外付费或未授权外部模型的动作</div></div>' +
          '<button type="button" class="btn-mini ' + (noExtra ? 'primary' : '') + '" id="toggleNoExtraCostBtn">' + (noExtra ? '已开启' : '未开启') + '</button>' +
        '</div>' +
        '<div class="setting-item">' +
          '<div><div style="font-weight:520">专注免打扰时段</div><div style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + (quietOn ? ('开启中 · 已暂存提醒 ' + (qw.heldCount || 0) + ' 条') : '当前未开启，开启后非紧急提醒会延后汇总') + '</div></div>' +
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
  var aoState = (state.apiObservers && typeof state.apiObservers === "object") ? state.apiObservers : {};
  var hasObsProfiles = Array.isArray(aoState.profiles) && aoState.profiles.length > 0;
  var advOpen = Boolean(state.settingsAdvancedOpen === true || hasObsProfiles);
  var openApiUrl = getApiObserverOpenManifestUrl();
  var openApiPath = openApiUrl.replace(/^https?:\/\/[^/]+/i, "") || "/api/exoskeleton/open-api";
  box.innerHTML = policyHtml +
    '<details class="settings-advanced-fold" id="settingsAdvancedFold"' + (advOpen ? ' open' : '') + '>' +
      '<summary class="settings-advanced-summary">' +
        '<span>高级与开发者选项：API 观察员 · 开放接口 (' + escapeHtml(openApiPath) + ')</span>' +
        '<span class="settings-advanced-summary-meta">' + (hasObsProfiles ? (aoState.profiles.length + ' 条配置') : '点击展开') + '</span>' +
      '</summary>' +
      '<div class="settings-advanced-body">' +
        '<div id="settingsApiObserverBox">' + renderSettingsApiObserverHtml() + '</div>' +
        '<div id="settingsOpenApiBox">' + renderSettingsOpenApiHtml() + '</div>' +
      '</div>' +
    '</details>';
}

/* ===== Ticket Lookup, Settings Section Jump, Playbooks Store & Side Peek Fallbacks ===== */
function collectProjectTicketsList(includeDone) {
  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
  var getCol = function (a, b) {
    return Array.isArray(cols[a]) ? cols[a] : (b && Array.isArray(cols[b]) ? cols[b] : []);
  };
  var order = [
    { key: "inReview", label: "待验收", items: getCol("inReview", "in_review") },
    { key: "inProgress", label: "进行中", items: getCol("inProgress", "in_progress") },
    { key: "blocked", label: "阻塞", items: getCol("blocked") },
    { key: "backlog", label: "待办", items: getCol("backlog") }
  ];
  if (includeDone) {
    order.push({ key: "done", label: "已完成", items: getCol("done") });
  }
  var out = [];
  var seen = {};
  for (var i = 0; i < order.length; i += 1) {
    var list = order[i].items;
    for (var j = 0; j < list.length; j += 1) {
      var tk = list[j];
      if (!tk || typeof tk !== "object") continue;
      var tid = String(tk.ticketId || tk.id || "").trim();
      var dedupKey = tid || (order[i].key + "::" + j);
      if (seen[dedupKey]) continue;
      seen[dedupKey] = true;
      out.push({
        ticket: tk,
        ticketId: tid,
        title: String(tk.title || tk.goal || tid || "未命名工单").trim(),
        colKey: order[i].key,
        colLabel: order[i].label,
        isHeld: tk.held === true || tk.hold === true
      });
    }
  }
  return out;
}

function findTicketEntryById(ticketId) {
  var target = String(ticketId || "").trim().toLowerCase();
  if (!target) return null;
  var all = collectProjectTicketsList(true);
  for (var i = 0; i < all.length; i += 1) {
    if (all[i].ticketId && all[i].ticketId.toLowerCase() === target) return all[i];
  }
  return null;
}

function formatTicketCopySummary(entry) {
  if (!entry || !entry.ticket) return "";
  var tk = entry.ticket;
  var lines = [];
  lines.push((entry.ticketId ? (entry.ticketId + " · ") : "") + entry.title);
  lines.push("状态：" + entry.colLabel + (entry.isHeld ? "（待确认开始）" : ""));
  if (tk.owner || tk.assignee || tk.role) lines.push("负责：" + String(tk.owner || tk.assignee || tk.role));
  if (tk.blueprintNodeId || tk.nodeId) lines.push("关联章节：" + String(tk.blueprintNodeId || tk.nodeId));
  var desc = String(tk.summary || tk.description || tk.goal || "").trim();
  if (desc && desc !== entry.title) lines.push("说明：" + desc);
  if (tk.lastVerification && tk.lastVerification.report) {
    lines.push("最近验收：" + String(tk.lastVerification.report));
  }
  return lines.join("\n");
}

function openSettingsAtSection(sectionKey) {
  state.settingsAdvancedOpen = true;
  openModal("settingsModal");
  if (typeof syncAutoLaunchSetting === "function") syncAutoLaunchSetting();
  if (sectionKey === "api_observer" && state.apiObservers && typeof state.apiObservers === "object") {
    if (!Array.isArray(state.apiObservers.profiles) || state.apiObservers.profiles.length === 0) {
      state.apiObservers.formOpen = true;
    }
  }
  if (typeof renderSettingsPolicyBox === "function") renderSettingsPolicyBox();
  if (typeof fetchApiObservers === "function") {
    fetchApiObservers({ silent: Boolean(state.apiObservers && state.apiObservers.loaded) });
  }
  setTimeout(function () {
    var fold = $("settingsAdvancedFold");
    if (fold) fold.open = true;
    var anchor = sectionKey === "open_api"
      ? ($("settingsOpenApiBox") || fold)
      : ($("settingsApiObserverBox") || fold);
    if (anchor && typeof anchor.scrollIntoView === "function") {
      try { anchor.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
    }
    if (sectionKey === "api_observer") {
      var firstField = $("apiObsKeyInput") || $("apiObsNameInput");
      if (firstField && typeof firstField.focus === "function") {
        try { firstField.focus({ preventScroll: true }); } catch (e) {}
      }
    }
  }, 60);
}

function toggleBlindReviewFromUi() {
  if ($("blindReviewBtn") && typeof $("blindReviewBtn").click === "function") {
    $("blindReviewBtn").click();
    return;
  }
  if (state.blindReviewBusy) return;
  var nextOn = !(state.blindReview && state.blindReview.enabled);
  state.blindReviewBusy = true;
  fetchJson("/api/exoskeleton/memory/blind-review", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: nextOn })
  }).then(function (res) {
    state.blindReviewBusy = false;
    if (res.ok && res.data && res.data.ok !== false) {
      state.smartSearchHits = null;
      state.blindReview = Object.assign({}, state.blindReview, { enabled: nextOn }, res.data);
      if (typeof refreshBlindReview === "function") refreshBlindReview();
      if (typeof refreshMemoryCards === "function") refreshMemoryCards();
      showToast(nextOn ? "已开启独立复查模式（只返回核心偏好，屏蔽项目历史经验）" : "已关闭独立复查模式");
    } else {
      showToast((res.data && res.data.error) || res.error || "切换独立复查模式失败");
    }
  });
}

function openBlueprintSubView(subKey) {
  var normKey = subKey === "tasks" ? "tickets" : (subKey || "tickets");
  switchView("blueprint");
  if (typeof switchBlueprintSubTab === "function") {
    switchBlueprintSubTab(normKey);
  } else if (typeof setBlueprintSubtab === "function") {
    setBlueprintSubtab(normKey);
  } else {
    state.bpSubTab = normKey;
    if (typeof syncBlueprintSubTabDom === "function") syncBlueprintSubTabDom(normKey);
  }
  setTimeout(function () {
    if (normKey === "drafts") {
      var draftsBox = $("blueprintDraftsBox");
      if (draftsBox) {
        var det = draftsBox.querySelector ? draftsBox.querySelector("details") : null;
        if (det) det.open = true;
        if (typeof draftsBox.scrollIntoView === "function") {
          try { draftsBox.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
        }
      }
    } else if (normKey === "outline") {
      var outlineAnchor = $("bpTocBar") && !$("bpTocBar").classList.contains("hidden")
        ? $("bpTocBar")
        : ($("blueprintTreeBox") || $("viewBlueprint"));
      if (outlineAnchor && typeof outlineAnchor.scrollIntoView === "function") {
        try { outlineAnchor.scrollIntoView({ behavior: "smooth", block: "start" }); } catch (e) {}
      }
    }
  }, 40);
}

/* ===== Playbooks (Scenario Cards & Role Cards) State, Presets & T-0088 API Contract ===== */
var PLAYBOOK_PRESETS = {
  playbook: {
    kind: "playbook",
    title: "发版前独立验收流程",
    summary: "发布更新、合并主干或交付重要页面前的标准自检步骤",
    appliesTo: ["发版", "验收"],
    body: "## 执行步骤\n1. 先运行核心单测与语法检查，确认零报错。\n2. 用真实界面逐项核对首屏布局、空态、筛选与按钮反馈。\n3. 仅记录客观观察到的现象与结论，不编造未验证结果。"
  },
  scenario: {
    kind: "playbook",
    title: "发版前独立验收流程",
    summary: "发布更新、合并主干或交付重要页面前的标准自检步骤",
    appliesTo: ["发版", "验收"],
    body: "## 执行步骤\n1. 先运行核心单测与语法检查，确认零报错。\n2. 用真实界面逐项核对首屏布局、空态、筛选与按钮反馈。\n3. 仅记录客观观察到的现象与结论，不编造未验证结果。"
  },
  role: {
    kind: "role",
    title: "独立复审观察员",
    summary: "重要方案定稿、改完核心模块或出现架构分歧时的犀利独立评审角色",
    appliesTo: ["复审", "观察员"],
    body: "## 角色定位\n你是独立复审观察员：先直接读取代码与实测证据再给判断；不迎合既有方案；指出至少一处真实风险或边界遗漏，并给出最小可落地修改建议。"
  },
  writing: {
    kind: "playbook",
    title: "论文与汇报去套话润色",
    summary: "润色学位论文、中期报告或组会汇报讲稿时的固定改稿步骤",
    appliesTo: ["论文写作", "组会汇报"],
    body: "## 改稿步骤\n1. 先删掉空泛开头、机械排比和翻译腔。\n2. 每段先说核心结论和数据支撑，保持自然克制的学术中文。\n3. 改完核对专业术语与图表编号是否一致。"
  }
};

function normalizePlaybookKind(rawKind) {
  var k = String(rawKind || "playbook").trim().toLowerCase();
  return k === "role" ? "role" : "playbook";
}

function parsePlaybookAppliesTo(rawVal) {
  if (Array.isArray(rawVal)) {
    var arrOut = [];
    for (var i = 0; i < rawVal.length; i += 1) {
      var seg = String(rawVal[i] || "").trim();
      if (seg && arrOut.indexOf(seg) < 0) arrOut.push(seg);
    }
    return arrOut;
  }
  var text = String(rawVal || "").trim();
  if (!text || text === "全部项目" || text === "*") return [];
  var parts = text.split(/[,，、/\n]+/);
  var out = [];
  for (var j = 0; j < parts.length; j += 1) {
    var s = String(parts[j] || "").trim();
    if (!s || s === "*" || s === "全部项目") continue;
    if (out.indexOf(s) < 0) out.push(s);
  }
  return out;
}

function formatPlaybookAppliesToText(appliesTo) {
  var list = parsePlaybookAppliesTo(appliesTo);
  return list.length > 0 ? list.join("，") : "";
}

function openPlaybookCreateForm(presetKey) {
  if (state.activeView !== "memory") switchView("memory");
  if (typeof openPlaybookForm === "function") {
    openPlaybookForm("create", "");
    if (presetKey && PLAYBOOK_PRESETS[presetKey] && typeof ensurePlaybooksState === "function") {
      var pbUi = ensurePlaybooksState();
      var pr0 = PLAYBOOK_PRESETS[presetKey];
      pbUi.draftKind = normalizePlaybookKind(pr0.kind);
      pbUi.draftTitle = pr0.title || "";
      pbUi.draftSummary = pr0.summary || "";
      pbUi.draftAppliesTo = Array.isArray(pr0.appliesTo) ? pr0.appliesTo.slice() : [];
      pbUi.draftBody = pr0.body || "";
      if (typeof renderMemoryStage === "function") renderMemoryStage();
    }
  } else {
    ensurePlaybookFallbackState();
    state.playbookFormOpen = true;
    state.playbookEditingPath = "";
    state.playbookEditingVersion = "";
    state.playbookFormError = "";
    if (presetKey && PLAYBOOK_PRESETS[presetKey]) {
      var pr = PLAYBOOK_PRESETS[presetKey];
      state.playbookDraft = {
        kind: normalizePlaybookKind(pr.kind),
        title: pr.title || "",
        summary: pr.summary || "",
        appliesToText: formatPlaybookAppliesToText(pr.appliesTo),
        body: pr.body || ""
      };
    }
    if (typeof renderMemoryStage === "function") renderMemoryStage();
  }
  setTimeout(function () {
    var anchor = $("pbInlineForm") || $("memPlaybooksSection") || $("playbookFormBox") || (document.querySelector ? document.querySelector("[data-playbook-form], [data-playbook-submit]") : null);
    if (anchor && typeof anchor.scrollIntoView === "function") {
      try { anchor.scrollIntoView({ behavior: "smooth", block: "center" }); } catch (e) {}
    }
    var titleEl = $("pbTitleInput") || (document.querySelector ? document.querySelector('[data-playbook-field="title"], #playbookTitleInput') : null);
    if (titleEl && typeof titleEl.focus === "function") {
      try { titleEl.focus(); } catch (e) {}
    }
  }, 50);
}

function ensurePlaybookFallbackState() {
  if (!Array.isArray(state.playbooks)) state.playbooks = [];
  if (!state.playbookBodyByPath || typeof state.playbookBodyByPath !== "object") state.playbookBodyByPath = {};
  if (typeof state.playbookFilter !== "string") state.playbookFilter = "all";
  if (typeof state.playbookFormOpen !== "boolean") state.playbookFormOpen = false;
  if (typeof state.playbookEditingPath !== "string") state.playbookEditingPath = "";
  if (typeof state.playbookEditingVersion !== "string") state.playbookEditingVersion = "";
  if (typeof state.playbookSaving !== "boolean") state.playbookSaving = false;
  if (typeof state.playbookLoadingPath !== "string") state.playbookLoadingPath = "";
  if (typeof state.playbookDeletingPath !== "string") state.playbookDeletingPath = "";
  if (typeof state.playbookFormError !== "string") state.playbookFormError = "";
  if (!state.playbookDraft || typeof state.playbookDraft !== "object") {
    state.playbookDraft = { kind: "playbook", title: "", summary: "", appliesToText: "", body: "" };
  }
  return state.playbooks;
}

function normalizePlaybookRecord(pb) {
  if (!pb || typeof pb !== "object") return null;
  var path = String(pb.path || pb.id || "").trim();
  if (!path) return null;
  var bodyText = typeof pb.body === "string"
    ? pb.body
    : (typeof pb.content === "string" ? pb.content : (state.playbookBodyByPath && typeof state.playbookBodyByPath[path] === "string" ? state.playbookBodyByPath[path] : ""));
  return Object.assign({}, pb, {
    id: path,
    path: path,
    kind: normalizePlaybookKind(pb.kind || pb.type),
    title: String(pb.title || pb.name || "未命名卡片").trim(),
    summary: String(pb.summary || pb.trigger || pb.whenToUse || "").trim(),
    appliesTo: parsePlaybookAppliesTo(pb.appliesTo || pb.tags),
    updatedAt: String(pb.updatedAt || ""),
    version: String(pb.version || ""),
    body: bodyText,
    content: bodyText
  });
}

function getAllPlaybookItems() {
  if (typeof getEffectivePlaybookItems === "function") {
    var eff = getEffectivePlaybookItems();
    if (Array.isArray(eff) && eff.length > 0) {
      return eff.map(normalizePlaybookRecord).filter(Boolean);
    }
  }
  ensurePlaybookFallbackState();
  var out = [];
  var seen = {};
  var raw = Array.isArray(state.playbooks) ? state.playbooks : [];
  for (var i = 0; i < raw.length; i += 1) {
    var norm = normalizePlaybookRecord(raw[i]);
    if (!norm || seen[norm.path]) continue;
    seen[norm.path] = true;
    out.push(norm);
  }
  if (!state.playbooksLoaded) {
    var mems = Array.isArray(state.memories) ? state.memories : [];
    for (var m = 0; m < mems.length; m += 1) {
      var mem = mems[m];
      if (!mem || mem.stale) continue;
      var rawSrc = String(mem.source || mem.id || "").trim();
      var srcLow = rawSrc.toLowerCase();
      var isPb = mem.rawCategory === "playbook" || srcLow.indexOf("playbooks/") >= 0;
      if (!isPb || !rawSrc || seen[rawSrc]) continue;
      seen[rawSrc] = true;
      out.push({
        id: rawSrc,
        path: rawSrc,
        kind: (String(mem.title || "").indexOf("角色") >= 0) ? "role" : "playbook",
        title: String(mem.title || mem.label || "情景卡").trim(),
        summary: String(mem.text || "").slice(0, 100),
        appliesTo: [],
        updatedAt: String(mem.updatedAt || ""),
        version: "",
        body: String(mem.text || ""),
        content: String(mem.text || ""),
        fromMemoryFallback: true
      });
    }
  }
  return out;
}

function findPlaybookByPath(pathOrId) {
  var target = String(pathOrId || "").trim();
  if (!target) return null;
  if (typeof findPlaybookItemByPath === "function") {
    var hit30 = findPlaybookItemByPath(target);
    if (hit30) return normalizePlaybookRecord(hit30);
  }
  var list = getAllPlaybookItems();
  for (var i = 0; i < list.length; i += 1) {
    if (list[i].path === target || list[i].id === target) return list[i];
  }
  return null;
}

function upsertPlaybookItemInState(rawItem) {
  ensurePlaybookFallbackState();
  var norm = normalizePlaybookRecord(rawItem);
  if (!norm) return null;
  if (typeof rawItem.body === "string") {
    state.playbookBodyByPath[norm.path] = rawItem.body;
  } else if (typeof rawItem.content === "string") {
    state.playbookBodyByPath[norm.path] = rawItem.content;
  }
  var found = false;
  state.playbooks = (state.playbooks || []).map(function (it) {
    if (it && (it.path === norm.path || it.id === norm.path)) {
      found = true;
      return Object.assign({}, it, norm);
    }
    return it;
  });
  if (!found) state.playbooks.unshift(norm);
  return norm;
}

function refreshPlaybooks(silent, force) {
  if (typeof fetchAndRenderPlaybooks === "function") {
    return fetchAndRenderPlaybooks(force === true || !silent);
  }
  ensurePlaybookFallbackState();
  return fetchJson("/api/exoskeleton/memory/playbooks").then(function (res) {
    if (res.ok && res.data && res.data.ok !== false) {
      var list = Array.isArray(res.data.items)
        ? res.data.items
        : (Array.isArray(res.data.playbooks) ? res.data.playbooks : []);
      state.playbooks = list.map(normalizePlaybookRecord).filter(Boolean);
      state.playbooksBlindReview = Boolean(res.data.blindReview);
      state.playbooksLoaded = true;
      if (state.activeView === "memory" && typeof renderMemoryStage === "function") {
        renderMemoryStage();
      }
      if (state.peekMode === "playbook" && typeof renderSidePeek === "function") {
        renderSidePeek();
      }
    } else if (!silent && res.status && res.status !== 404) {
      showToast(sanitizePlainCopy((res.data && res.data.error) || "读取情景卡列表失败"));
    }
    return res;
  });
}

function fetchPlaybookDetailFallback(pathOrId) {
  ensurePlaybookFallbackState();
  var pbPath = String(pathOrId || "").trim();
  if (!pbPath) return Promise.resolve({ ok: false, error: "缺少卡片路径" });
  state.playbookLoadingPath = pbPath;
  return fetchJson("/api/exoskeleton/memory/playbooks?path=" + encodeURIComponent(pbPath)).then(function (res) {
    if (state.playbookLoadingPath === pbPath) state.playbookLoadingPath = "";
    if (res.ok && res.data && res.data.ok !== false && res.data.item) {
      var saved = upsertPlaybookItemInState(res.data.item);
      return { ok: true, item: saved, status: res.status };
    }
    return {
      ok: false,
      status: res.status,
      error: sanitizePlainCopy((res.data && res.data.error) || res.error || "读取卡片全文失败")
    };
  });
}

function setPlaybookFormValidationError(msg, focusEl) {
  ensurePlaybookFallbackState();
  state.playbookFormError = String(msg || "").trim();
  var errEl = $("playbookFormError") || (document.querySelector ? document.querySelector("[data-playbook-error]") : null);
  if (errEl) {
    errEl.textContent = state.playbookFormError;
    errEl.classList.toggle("hidden", !state.playbookFormError);
  } else if (state.playbookFormError) {
    var submitBtn = document.querySelector ? document.querySelector("[data-playbook-submit], [data-pb-form-act='submit']") : null;
    if (submitBtn && submitBtn.parentNode) {
      var inlineErr = document.createElement("div");
      inlineErr.id = "playbookFormError";
      inlineErr.setAttribute("role", "alert");
      inlineErr.style.cssText = "font-size:12px;color:var(--exo-amber);line-height:1.45;margin:2px 0 4px";
      inlineErr.textContent = state.playbookFormError;
      submitBtn.parentNode.insertBefore(inlineErr, submitBtn);
    } else {
      showToast(state.playbookFormError);
    }
  }
  if (focusEl && typeof focusEl.focus === "function") {
    try { focusEl.focus(); } catch (e) {}
  }
}

function syncPlaybookFormDomFromDraft() {
  ensurePlaybookFallbackState();
  var d = state.playbookDraft;
  var map = [
    { sel: '[data-playbook-field="kind"], #playbookKindSelect', val: normalizePlaybookKind(d.kind) },
    { sel: '[data-playbook-field="title"], #playbookTitleInput, #pbTitleInput', val: d.title || "" },
    { sel: '[data-playbook-field="summary"], #playbookSummaryInput, #pbSummaryInput, [data-playbook-field="trigger"], #playbookTriggerInput', val: d.summary || "" },
    { sel: '[data-playbook-field="appliesTo"], #playbookAppliesToInput, [data-playbook-field="tags"], #playbookTagsInput', val: d.appliesToText || "" },
    { sel: '[data-playbook-field="body"], #playbookBodyInput, #pbBodyInput, [data-playbook-field="content"], #playbookContentInput', val: d.body || "" }
  ];
  for (var i = 0; i < map.length; i += 1) {
    var el = document.querySelector ? document.querySelector(map[i].sel) : null;
    if (el && el.value !== map[i].val) el.value = map[i].val;
  }
}

function readPlaybookFormValuesFallback() {
  ensurePlaybookFallbackState();
  var d = Object.assign({}, state.playbookDraft || {});
  var kindEl = document.querySelector ? document.querySelector('[data-playbook-field="kind"], #playbookKindSelect') : null;
  var titleEl = document.querySelector ? document.querySelector('[data-playbook-field="title"], #playbookTitleInput, #pbTitleInput') : null;
  var summaryEl = document.querySelector ? document.querySelector('[data-playbook-field="summary"], #playbookSummaryInput, #pbSummaryInput, [data-playbook-field="trigger"], #playbookTriggerInput') : null;
  var appliesEl = document.querySelector ? document.querySelector('[data-playbook-field="appliesTo"], #playbookAppliesToInput, [data-playbook-field="tags"], #playbookTagsInput') : null;
  var bodyEl = document.querySelector ? document.querySelector('[data-playbook-field="body"], #playbookBodyInput, #pbBodyInput, [data-playbook-field="content"], #playbookContentInput') : null;
  if (kindEl) d.kind = normalizePlaybookKind(kindEl.value);
  if (titleEl) d.title = String(titleEl.value || "");
  if (summaryEl) d.summary = String(summaryEl.value || "");
  if (appliesEl) d.appliesToText = String(appliesEl.value || "");
  if (bodyEl) d.body = String(bodyEl.value || "");
  state.playbookDraft = d;
  return {
    draft: d,
    kindEl: kindEl,
    titleEl: titleEl,
    summaryEl: summaryEl,
    appliesEl: appliesEl,
    bodyEl: bodyEl
  };
}

function startEditPlaybookByPath(pbPath, explicitVersion) {
  var targetPath = String(pbPath || "").trim();
  if (!targetPath) return Promise.resolve({ ok: false });
  if (typeof openPlaybookForm === "function") {
    openPlaybookForm("edit", targetPath, explicitVersion || "");
    return Promise.resolve({ ok: true });
  }
  ensurePlaybookFallbackState();
  var localHit = findPlaybookByPath(targetPath);
  if (state.activeView !== "memory") switchView("memory");
  state.playbookFormOpen = true;
  state.playbookFormError = "";
  if (localHit) {
    state.playbookEditingPath = localHit.path;
    state.playbookEditingVersion = explicitVersion || localHit.version || "";
    state.playbookDraft = {
      kind: normalizePlaybookKind(localHit.kind),
      title: localHit.title || "",
      summary: localHit.summary || "",
      appliesToText: formatPlaybookAppliesToText(localHit.appliesTo),
      body: localHit.body || ""
    };
    if (typeof renderMemoryStage === "function") renderMemoryStage();
    syncPlaybookFormDomFromDraft();
  }
  return fetchPlaybookDetailFallback(targetPath).then(function (res) {
    if (res.ok && res.item) {
      var full = res.item;
      state.playbookEditingPath = full.path;
      state.playbookEditingVersion = full.version || "";
      state.playbookDraft = {
        kind: normalizePlaybookKind(full.kind),
        title: full.title || "",
        summary: full.summary || "",
        appliesToText: formatPlaybookAppliesToText(full.appliesTo),
        body: full.body || ""
      };
      if (typeof renderMemoryStage === "function") renderMemoryStage();
      setTimeout(function () { syncPlaybookFormDomFromDraft(); }, 30);
    } else if (!localHit) {
      showToast(res.error || "未能读取卡片详情");
    }
    return res;
  });
}

function applyPlaybookPreset(presetKey, triggerEl) {
  var key = String(presetKey || "playbook").trim().toLowerCase();
  if (typeof PLAYBOOK_SAMPLE_TEMPLATES === "object" && PLAYBOOK_SAMPLE_TEMPLATES[key] && typeof createSamplePlaybook === "function") {
    createSamplePlaybook(key);
    return;
  }
  var preset = PLAYBOOK_PRESETS[key] || PLAYBOOK_PRESETS.playbook;
  var customTitle = triggerEl && triggerEl.getAttribute ? (triggerEl.getAttribute("data-preset-title") || "") : "";
  var customKind = triggerEl && triggerEl.getAttribute ? (triggerEl.getAttribute("data-preset-kind") || "") : "";
  var customSummary = triggerEl && triggerEl.getAttribute ? (triggerEl.getAttribute("data-preset-summary") || triggerEl.getAttribute("data-preset-trigger") || "") : "";
  var customBody = triggerEl && triggerEl.getAttribute ? (triggerEl.getAttribute("data-preset-body") || triggerEl.getAttribute("data-preset-content") || "") : "";
  var customApplies = triggerEl && triggerEl.getAttribute ? (triggerEl.getAttribute("data-preset-applies-to") || triggerEl.getAttribute("data-preset-tags") || "") : "";
  var nextKind = normalizePlaybookKind(customKind || preset.kind);
  var nextTitle = customTitle || preset.title || "";
  var nextSummary = customSummary || preset.summary || "";
  var nextAppliesArr = customApplies ? parsePlaybookAppliesTo(customApplies) : (Array.isArray(preset.appliesTo) ? preset.appliesTo.slice() : []);
  var nextBody = customBody || preset.body || "";

  if (typeof ensurePlaybooksState === "function") {
    var pbUi = ensurePlaybooksState();
    pbUi.formOpen = true;
    pbUi.editPath = "";
    pbUi.editVersion = "";
    pbUi.draftKind = nextKind;
    pbUi.draftTitle = nextTitle;
    pbUi.draftSummary = nextSummary;
    pbUi.draftAppliesTo = nextAppliesArr;
    pbUi.draftBody = nextBody;
  } else {
    ensurePlaybookFallbackState();
    state.playbookFormOpen = true;
    state.playbookFormError = "";
    state.playbookDraft = {
      kind: nextKind,
      title: nextTitle,
      summary: nextSummary,
      appliesToText: formatPlaybookAppliesToText(nextAppliesArr),
      body: nextBody
    };
  }
  if (typeof renderMemoryStage === "function") renderMemoryStage();
  setTimeout(function () {
    if (typeof ensurePlaybooksState !== "function") syncPlaybookFormDomFromDraft();
    var titleEl = $("pbTitleInput") || (document.querySelector ? document.querySelector('[data-playbook-field="title"], #playbookTitleInput') : null);
    if (titleEl && typeof titleEl.focus === "function") {
      try { titleEl.focus(); } catch (e) {}
    }
  }, 20);
  showToast("已填入示例模板，可按你的习惯修改后保存");
}

function submitPlaybookFormViaContract(submitBtn) {
  if (typeof submitPlaybookForm === "function" && $("pbInlineForm")) {
    return submitPlaybookForm();
  }
  ensurePlaybookFallbackState();
  if (state.playbookSaving) return Promise.resolve({ ok: false, busy: true });
  var form = readPlaybookFormValuesFallback();
  var title = String(form.draft.title || "").replace(/[\r\n]+/g, " ").trim();
  var summary = String(form.draft.summary || "").trim();
  var body = String(form.draft.body || "").trim();
  var kind = normalizePlaybookKind(form.draft.kind);
  var appliesTo = parsePlaybookAppliesTo(form.draft.appliesToText);

  if (!title) {
    setPlaybookFormValidationError("请先填写卡片标题（单行），方便之后检索和复用。", form.titleEl);
    return Promise.resolve({ ok: false, validation: true });
  }
  if (!body) {
    setPlaybookFormValidationError("请填写具体步骤或角色说明正文，再点保存。", form.bodyEl);
    return Promise.resolve({ ok: false, validation: true });
  }
  setPlaybookFormValidationError("");
  state.playbookSaving = true;
  if (submitBtn) submitBtn.disabled = true;

  var editingPath = String(state.playbookEditingPath || "").trim();
  var editingVersion = String(state.playbookEditingVersion || "").trim();
  var payload = editingPath
    ? {
        action: "update",
        path: editingPath,
        version: editingVersion || undefined,
        kind: kind,
        title: title,
        summary: summary,
        appliesTo: appliesTo,
        body: body
      }
    : {
        action: "create",
        kind: kind,
        title: title,
        summary: summary,
        appliesTo: appliesTo,
        body: body
      };

  return fetchJson("/api/exoskeleton/memory/playbooks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    state.playbookSaving = false;
    if (submitBtn) submitBtn.disabled = false;
    if (res.ok && res.data && res.data.ok !== false) {
      if (res.data.item) upsertPlaybookItemInState(res.data.item);
      state.playbookFormOpen = false;
      state.playbookEditingPath = "";
      state.playbookEditingVersion = "";
      state.playbookFormError = "";
      state.playbookDraft = { kind: "playbook", title: "", summary: "", appliesToText: "", body: "" };
      var savedLabel = (res.data.item && res.data.item.title) ? String(res.data.item.title) : title;
      showToast(editingPath ? ("已更新卡片「" + savedLabel + "」") : ("已保存" + (kind === "role" ? "角色卡" : "情景卡") + "「" + savedLabel + "」"));
      return Promise.all([
        refreshPlaybooks(true, true),
        typeof refreshMemoryCards === "function" ? refreshMemoryCards() : Promise.resolve(),
        typeof refreshExternalKnowledgeSources === "function" ? refreshExternalKnowledgeSources() : Promise.resolve()
      ]).then(function () {
        if (typeof renderGlobalBadges === "function") renderGlobalBadges();
        return res;
      });
    }
    if (res.status === 409) {
      var conflictMsg = "该卡片刚刚被其他窗口更新或已有同名文件，请刷新最新内容核对后再保存；你当前的编辑草稿已完整保留。";
      setPlaybookFormValidationError(conflictMsg);
      showToast("检测到版本冲突，编辑内容已保留，请核对后重试");
      refreshPlaybooks(true, true);
      return res;
    }
    var errMsg = (res.data && (res.data.error || res.data.message))
      || (res.status === 404 ? "找不到对应卡片或当前服务未启用情景卡接口，请刷新后重试" : (res.error || "保存卡片失败，请稍后重试"));
    setPlaybookFormValidationError(sanitizePlainCopy(errMsg));
    showToast(sanitizePlainCopy(errMsg));
    return res;
  });
}

function deletePlaybookByPath(pbPath, versionHint, titleHint) {
  var targetPath = String(pbPath || "").trim();
  if (!targetPath) return Promise.resolve({ ok: false });
  if (typeof deletePlaybookCard === "function") {
    return deletePlaybookCard(targetPath, versionHint || "");
  }
  ensurePlaybookFallbackState();
  if (state.playbookDeletingPath) return Promise.resolve({ ok: false });
  var hit = findPlaybookByPath(targetPath);
  var version = String(versionHint || (hit && hit.version) || "").trim();
  var label = String(titleHint || (hit && hit.title) || targetPath);
  var msg = "确认删除「" + label + "」吗？删除后将从本地剧本目录移除。";
  if (typeof window !== "undefined" && typeof window.confirm === "function" && !window.confirm(msg)) {
    return Promise.resolve({ ok: false, canceled: true });
  }
  state.playbookDeletingPath = targetPath;
  if (typeof renderMemoryStage === "function") renderMemoryStage();
  var payload = { action: "delete", path: targetPath };
  if (version) payload.version = version;
  return fetchJson("/api/exoskeleton/memory/playbooks", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload)
  }).then(function (res) {
    state.playbookDeletingPath = "";
    if (res.ok && res.data && res.data.ok !== false) {
      if (Array.isArray(state.playbooks)) {
        state.playbooks = state.playbooks.filter(function (it) { return it && it.path !== targetPath && it.id !== targetPath; });
      }
      delete state.playbookBodyByPath[targetPath];
      if (state.peekMode === "playbook" && (state.peekPlaybookPath === targetPath || state.peekPlaybookId === targetPath) && typeof closeSidePeek === "function") {
        closeSidePeek();
      }
      if (typeof renderMemoryStage === "function") renderMemoryStage();
      showToast("已删除卡片「" + label + "」");
      return Promise.all([
        refreshPlaybooks(true, true),
        typeof refreshMemoryCards === "function" ? refreshMemoryCards() : Promise.resolve(),
        typeof refreshExternalKnowledgeSources === "function" ? refreshExternalKnowledgeSources() : Promise.resolve()
      ]).then(function () {
        if (typeof renderGlobalBadges === "function") renderGlobalBadges();
        return res;
      });
    }
    if (res.status === 409) {
      showToast("该卡片内容刚刚发生变动，已为你刷新最新列表，请确认后再试");
      refreshPlaybooks(true, true);
      return res;
    }
    showToast(sanitizePlainCopy((res.data && res.data.error) || res.error || "删除卡片失败，请稍后重试"));
    if (typeof renderMemoryStage === "function") renderMemoryStage();
    return res;
  });
}

function copyPlaybookByPath(pbPath, fallbackText) {
  var targetPath = String(pbPath || "").trim();
  if (targetPath && typeof copyPlaybookForAi === "function") {
    return copyPlaybookForAi(targetPath);
  }
  var hit = findPlaybookByPath(targetPath);
  var doCopy = function (item) {
    var parts = [];
    if (item) {
      parts.push("[" + (item.kind === "role" ? "角色卡" : "情景卡") + "] " + item.title);
      if (item.summary) parts.push("简介：" + item.summary);
      if (Array.isArray(item.appliesTo) && item.appliesTo.length > 0) parts.push("适用范围：" + item.appliesTo.join(" · "));
      if (item.body) parts.push(item.body);
    }
    var text = parts.join("\n\n") || String(fallbackText || "").trim();
    if (!text) {
      showToast("未找到可复制的卡片内容");
      return;
    }
    copyToClipboard(text, "已复制卡片全文，可直接粘贴给任意 AI");
  };
  if (hit && hit.body) {
    doCopy(hit);
    return Promise.resolve();
  }
  if (targetPath && targetPath.indexOf("cortex/playbooks/") === 0) {
    return fetchPlaybookDetailFallback(targetPath).then(function (res) {
      if (res.ok && res.item) doCopy(res.item);
      else doCopy(hit);
    });
  }
  doCopy(hit);
  return Promise.resolve();
}

function openPlaybookPeekSafely(pbPath, triggerEl) {
  var targetPath = String(pbPath || "").trim();
  if (!targetPath) return;
  if (triggerEl) {
    state.lastFocusBeforePeek = triggerEl;
    state.lastFocusBeforeOverlay = triggerEl;
  }
  state.peekPlaybookPath = targetPath;
  state.peekPlaybookId = targetPath;
  if (typeof openPlaybookSidePeek === "function") {
    openPlaybookSidePeek(targetPath);
    return;
  }
  var hit = findPlaybookByPath(targetPath);
  state.peekPlaybookItem = hit || null;
  openSidePeek("playbook", { playbookPath: targetPath, playbookId: targetPath, playbook: hit, triggerEl: triggerEl || null });
  if ((!hit || !hit.body) && targetPath.indexOf("cortex/playbooks/") === 0) {
    fetchPlaybookDetailFallback(targetPath).then(function (res) {
      if (res.ok && res.item && state.peekMode === "playbook" && state.peekPlaybookPath === targetPath) {
        state.peekPlaybookItem = res.item;
        if (typeof renderSidePeek === "function") renderSidePeek();
        renderFallbackPlaybookPeekIfEmpty(targetPath);
      }
    });
  }
}

function renderFallbackPlaybookPeekIfEmpty(pbPath) {
  var bodyEl = $("peekBody");
  if (!bodyEl || state.peekMode !== "playbook") return;
  if (bodyEl.innerHTML && bodyEl.innerHTML.trim()) return;
  renderFallbackPlaybookPeek(pbPath);
}

function renderFallbackTicketPeek(ticketId) {
  var titleEl = $("peekTitle");
  var bodyEl = $("peekBody");
  if (!bodyEl) return;
  var entry = findTicketEntryById(ticketId);
  if (titleEl) titleEl.textContent = entry ? ("工单详情 · " + (entry.ticketId || entry.title)) : "工单详情";
  if (!entry || !entry.ticket) {
    bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">当前项目中未找到该工单，可能已完成或已切换项目。</div>';
    return;
  }
  var tk = entry.ticket;
  var tid = entry.ticketId;
  var revBusy = Boolean(tid && state.reviewingTicketIds && state.reviewingTicketIds[tid]);
  var relBusy = Boolean(state.releasingTicketIds && (state.releasingTicketIds[tid] || state.releasingTicketIds.__ALL__));
  var nodeId = String(tk.blueprintNodeId || tk.nodeId || "").trim();
  var desc = String(tk.summary || tk.description || tk.goal || "").trim();
  var actions = [];
  if (entry.isHeld && tid) {
    actions.push('<button type="button" class="btn-mini primary" data-peek-ticket-release="' + escapeHtml(tid) + '"' + (relBusy ? ' disabled' : '') + '>' + (relBusy ? '启动中…' : '开始执行') + '</button>');
  }
  if (entry.colKey === "inReview" && tid) {
    actions.push('<button type="button" class="btn-mini primary" data-peek-ticket-pass="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>' + (revBusy ? '提交中…' : '验收通过') + '</button>');
    actions.push('<button type="button" class="btn-mini" data-peek-ticket-fail="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>退回返工</button>');
  }
  actions.push('<button type="button" class="btn-mini" data-peek-copy-ticket="' + escapeHtml(tid) + '">复制工单</button>');
  if (nodeId) {
    actions.push('<button type="button" class="btn-mini" data-peek-jump-node="' + escapeHtml(nodeId) + '">查看关联章节</button>');
  }
  bodyEl.innerHTML =
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<span class="pill-chip ' + (entry.colKey === "done" ? "ok" : (entry.colKey === "blocked" ? "alert" : (entry.colKey === "inReview" ? "amber" : ""))) + '">' + escapeHtml(entry.colLabel) + '</span>' +
      (entry.isHeld ? '<span class="pill-chip amber">待确认开始</span>' : '') +
      (tk.reworkCount > 0 ? '<span class="pill-chip amber">第 ' + tk.reworkCount + ' 轮返工</span>' : '') +
    '</div>' +
    '<div style="font-size:14px;font-weight:560;line-height:1.45">' + escapeHtml(entry.title) + '</div>' +
    (desc && desc !== entry.title
      ? '<div style="padding:11px 12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:12.5px;line-height:1.65;white-space:pre-wrap">' + escapeHtml(sanitizePlainCopy(desc)) + '</div>'
      : '') +
    (tk.lastVerification && tk.lastVerification.report
      ? '<div class="vitals-kv" style="flex-direction:column;align-items:flex-start;gap:4px"><span style="color:var(--exo-ink-tertiary)">最近验收说明</span><span style="font-size:12px;line-height:1.55">' + escapeHtml(sanitizePlainCopy(String(tk.lastVerification.report))) + '</span></div>'
      : '') +
    (entry.colKey === "inReview"
      ? '<label class="field-label">验收意见（可选）<textarea class="exo-textarea" id="peekTicketFeedbackInput" data-peek-ticket-feedback="1" rows="2" placeholder="填验收通过备注，或退回返工的具体修改要求…"></textarea></label>'
      : '') +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;padding-top:4px">' + actions.join("") + '</div>';
}

function renderFallbackPlaybookPeek(pbPath) {
  var titleEl = $("peekTitle");
  var bodyEl = $("peekBody");
  if (!bodyEl) return;
  var hit = findPlaybookByPath(pbPath) || state.peekPlaybookItem || null;
  if (titleEl) titleEl.textContent = hit ? ((hit.kind === "role" ? "角色卡" : "情景卡") + " · " + hit.title) : "卡片详情";
  if (!hit) {
    bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">未找到该情景卡或角色卡。</div>';
    return;
  }
  var loading = state.playbookLoadingPath === hit.path;
  var bodyText = hit.body || "";
  bodyEl.innerHTML =
    '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
      '<span class="pill-chip ' + (hit.kind === "role" ? "teal" : "ok") + '">' + (hit.kind === "role" ? "角色卡" : "情景卡") + '</span>' +
      (Array.isArray(hit.appliesTo) && hit.appliesTo.length > 0
        ? hit.appliesTo.slice(0, 5).map(function (tg) { return '<span class="pill-chip">' + escapeHtml(tg) + '</span>'; }).join("")
        : '<span class="pill-chip">适用：全部项目</span>') +
    '</div>' +
    '<div style="font-size:14px;font-weight:560">' + escapeHtml(hit.title) + '</div>' +
    (hit.summary ? '<div style="font-size:12px;color:var(--exo-ink-secondary)">' + escapeHtml(hit.summary) + '</div>' : '') +
    (loading && !bodyText
      ? '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">正在读取完整卡片正文…</div>'
      : '<div style="padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:13px;line-height:1.65;white-space:pre-wrap">' + escapeHtml(bodyText || "暂无正文说明") + '</div>') +
    '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">纯文本路径</span><span class="exo-mono" style="font-size:11.5px;word-break:break-all">' + escapeHtml(hit.path || "") + '</span></div>' +
    '<div style="display:flex;flex-wrap:wrap;gap:6px;justify-content:flex-end">' +
      '<button type="button" class="btn-mini primary" data-playbook-copy="' + escapeHtml(hit.path) + '">复制全文</button>' +
      (!hit.fromMemoryFallback ? '<button type="button" class="btn-mini" data-playbook-edit="' + escapeHtml(hit.path) + '">编辑</button>' : '') +
      (!hit.fromMemoryFallback ? '<button type="button" class="btn-mini btn-danger-soft" data-playbook-delete="' + escapeHtml(hit.path) + '" data-playbook-version="' + escapeHtml(hit.version || "") + '" data-playbook-title="' + escapeHtml(hit.title) + '">删除</button>' : '') +
    '</div>';
}

/* ===== Global Command Palette (Ctrl+K / Cmd+K) with Recent History & Chinese Synonyms ===== */
var RECENT_CMDK_STORAGE_KEY = "exo_recent_cmdk_v1";
var MAX_RECENT_CMDK_ITEMS = 4;

var CMDK_VIEW_META = {
  home: { id: "nav:home", title: "全部项目", sub: "查看待确认事项、全部项目与最新进展", shortcut: "G H" },
  blueprint: { id: "nav:blueprint", title: "任务面板（任务看板）", sub: "查看项目工单看板、方案大纲与待定草稿", shortcut: "G T" },
  collab: { id: "nav:collab", title: "工作流", sub: "查看循环微调流程、分支试验与多 AI 进展", shortcut: "G W" },
  rooms: { id: "nav:rooms", title: "AI 群聊", sub: "项目群聊与本机各 AI 软件会话协同", shortcut: "G R" },
  swarm: { id: "nav:swarm", title: "团队协作（多人加密群）", sub: "拉同事与各自电脑的 AI 在加密群里分工验收", shortcut: "G S" },
  memory: { id: "nav:memory", title: "知识与记忆", sub: "长期偏好、外部只读知识库与情景/角色卡", shortcut: "G M" },
  preview: { id: "nav:preview", title: "效果预览", sub: "查看网页原型、图表、文档与扩展画板", shortcut: "G P" },
  vault: { id: "nav:vault", title: "历史版本与扩展", sub: "创建备份、一键恢复上一步与管理已装扩展", shortcut: "G V" },
  local_apps: { id: "nav:local_apps", title: "本机软件", sub: "检测并管理电脑已装 AI 软件、项目与扩展" }
};

var CMDK_QUERY_SYNONYMS = [
  ["手机", "配对", "扫码", "云转发", "更新", "远程", "中转", "shellmind", "数据线", "usb", "frp"],
  ["同门", "同事", "拉群", "多人", "团队", "加密群", "队友", "swarm"],
  ["知识库", "技能", "原稿", "偏好", "角色", "情景", "剧本", "记忆", "习惯", "playbook", "skill", "扫描"],
  ["看板", "工单", "验收", "任务", "草稿", "蓝图", "大纲", "方案", "ticket", "blueprint"],
  ["模型", "gpt", "openai", "观察员", "接口", "开放", "插件", "openapi", "open-api", "api", "扩展"],
  ["去ai味", "论文", "指南", "教程", "润色", "套话", "翻译腔", "答辩"],
  ["盲审", "独立复查", "复查", "屏蔽历史"],
  ["主题", "深色", "浅色", "暗色", "夜间", "暖纸白", "深墨夜", "护眼"],
  ["右侧", "检视器", "信息栏", "侧栏", "展开", "收起", "折叠"],
  ["急停", "暂停", "恢复", "停止", "刹车"],
  ["摘要", "交接", "复制", "接力", "导出"],
  ["历史", "历史版本", "快照", "备份", "恢复", "找回", "撤回", "回滚", "vault", "snapshot", "undo"]
];

function formatPlatformShortcutCap(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  var isMac = typeof isMacPlatform === "function" ? isMacPlatform() : false;
  if (isMac) {
    return s.replace(/Ctrl\+/gi, "\u2318").replace(/Alt\+/gi, "\u2325");
  }
  return s;
}

function loadRecentCmdkItems() {
  if (Array.isArray(state.recentCmdkItems)) return state.recentCmdkItems;
  var saved = typeof readJsonPref === "function" ? readJsonPref(RECENT_CMDK_STORAGE_KEY, []) : [];
  var clean = [];
  if (Array.isArray(saved)) {
    for (var i = 0; i < saved.length && clean.length < MAX_RECENT_CMDK_ITEMS; i += 1) {
      var r = saved[i];
      if (!r || typeof r !== "object" || !r.id) continue;
      clean.push({
        id: String(r.id),
        title: String(r.title || ""),
        sub: String(r.sub || ""),
        shortcut: String(r.shortcut || ""),
        badge: String(r.badge || ""),
        wsDir: String(r.wsDir || ""),
        ticketId: String(r.ticketId || ""),
        at: Number(r.at) || 0
      });
    }
  }
  state.recentCmdkItems = clean;
  return clean;
}

function recordRecentCmdkItem(entry) {
  if (!entry || !entry.id) return;
  var list = loadRecentCmdkItems().filter(function (x) { return x && x.id !== entry.id; });
  list.unshift({
    id: String(entry.id),
    title: String(entry.title || ""),
    sub: String(entry.sub || ""),
    shortcut: String(entry.shortcut || ""),
    badge: String(entry.badge || ""),
    wsDir: String(entry.wsDir || ""),
    ticketId: String(entry.ticketId || ""),
    at: Date.now()
  });
  state.recentCmdkItems = list.slice(0, MAX_RECENT_CMDK_ITEMS);
  if (typeof writeJsonPref === "function") {
    writeJsonPref(RECENT_CMDK_STORAGE_KEY, state.recentCmdkItems);
  }
}

function recordRecentViewVisit(viewId) {
  var meta = CMDK_VIEW_META[String(viewId || "").trim()];
  if (!meta) return;
  recordRecentCmdkItem({
    id: meta.id,
    title: meta.title,
    sub: meta.sub,
    shortcut: meta.shortcut || "",
    badge: "页面"
  });
}

function getAllStaticCmdkCommands() {
  var halted = Boolean(state.safetyStatus && (state.safetyStatus.emergencyStopped || state.safetyStatus.halted));
  var blindOn = Boolean(state.blindReview && state.blindReview.enabled);
  return [
    // === 导航（6 项 L1 + 专项）===
    {
      id: "nav:home",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G H",
      title: "全部项目",
      sub: "查看待确认事项、全部项目与最新进展",
      keywords: ["首页", "总览", "全部项目", "项目列表", "home", "overview", "待确认"],
      recommended: false,
      run: function () { switchView("home"); }
    },
    {
      id: "nav:blueprint",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G T",
      title: "任务面板（任务看板）",
      sub: "查看工单看板、进度筛选、验收与方案总览",
      keywords: ["任务面板", "任务看板", "看板", "工单", "验收", "任务", "草稿", "蓝图", "ticket", "blueprint", "board"],
      recommended: true,
      run: function () { openBlueprintSubView("tickets"); }
    },
    {
      id: "nav:blueprint:outline",
      group: "全部功能直达",
      badge: "方案",
      title: "方案大纲",
      sub: "直达任务面板的方案章节目录与批注视图",
      keywords: ["方案大纲", "方案", "蓝图", "大纲", "章节", "批注", "outline", "blueprint"],
      run: function () { openBlueprintSubView("outline"); }
    },
    {
      id: "nav:blueprint:drafts",
      group: "全部功能直达",
      badge: "草稿",
      title: "待定草稿",
      sub: "直达任务面板的待定草稿区，单条采纳或撤回",
      keywords: ["待定草稿", "草稿", "灵感", "备选", "draft", "drafts", "scratchpad"],
      run: function () { openBlueprintSubView("drafts"); }
    },
    {
      id: "nav:collab",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G W",
      title: "工作流",
      sub: "查看循环微调流程、分支试验、人工确认与多 AI 进展",
      keywords: ["工作流", "循环", "微调", "分支", "回滚", "进展", "workflow", "collab"],
      run: function () { switchView("collab"); }
    },
    {
      id: "nav:rooms",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G R",
      title: "AI 群聊",
      sub: "项目群聊与本机多款 AI 软件会话协同",
      keywords: ["ai群聊", "群聊", "聊天", "对话", "rooms", "chat", "全员群"],
      run: function () { switchView("rooms"); }
    },
    {
      id: "nav:swarm",
      group: "全部功能直达",
      badge: "团队",
      shortcut: "G S",
      title: "团队协作（多人加密群）",
      sub: "和同事及各自电脑的 AI 在加密群里讨论分工与验收",
      keywords: ["团队协作", "多人加密群", "同门", "同事", "拉群", "多人", "加密群", "队友", "team", "swarm"],
      recommended: true,
      run: function () { switchView("swarm"); }
    },
    {
      id: "nav:memory",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G M",
      title: "知识与记忆",
      sub: "长期偏好、只读外部知识库与情景/角色卡统一管理",
      keywords: ["知识与记忆", "知识库", "记忆", "偏好", "习惯", "技能", "原稿", "角色", "情景", "剧本", "memory", "cortex"],
      recommended: true,
      run: function () { switchView("memory"); }
    },
    {
      id: "nav:preview",
      group: "全部功能直达",
      badge: "导航",
      shortcut: "G P",
      title: "效果预览",
      sub: "查看网页原型、图表、PDF 文档与扩展画板",
      keywords: ["效果预览", "预览", "画板", "原型", "图表", "preview"],
      run: function () { switchView("preview"); }
    },
    {
      id: "nav:vault",
      group: "全部功能直达",
      badge: "安全",
      shortcut: "G V",
      title: "历史版本与快照恢复",
      sub: "随时创建备份快照、无损恢复上一步并管理已装扩展",
      keywords: ["历史", "历史版本", "快照", "备份", "恢复", "找回", "撤回", "扩展", "插件", "管理扩展", "vault", "snapshots", "extensions", "undo"],
      recommended: true,
      run: function () { switchView("vault"); }
    },
    {
      id: "act:manage_extensions",
      group: "多 AI 与开放接口",
      badge: "扩展",
      title: "管理扩展与接入外部软件",
      sub: "展开扩展管理区，接入本机网页扩展或切换默认替换视图",
      keywords: ["扩展", "接入外部软件", "外部软件", "插件", "自定义面板", "替换视图", "extensions", "vault"],
      run: function () { openVaultExtensionMountForm(); }
    },
    {
      id: "nav:local_apps",
      group: "全部功能直达",
      badge: "本机",
      title: "本机软件",
      sub: "清点并一键接入电脑已装的 AI 软件、项目与扩展",
      keywords: ["本机软件", "软件", "扫描", "接入", "codex", "claude", "cursor", "vscode", "local_apps"],
      run: function () {
        switchView("local_apps");
        if (!state.localAiScanResult && typeof scanLocalAiDiscovery === "function") scanLocalAiDiscovery(false);
      }
    },

    // === 知识与积累 ===
    {
      id: "act:discover_kb",
      group: "高频推荐动作",
      badge: "知识",
      title: "扫描本机知识库与技能",
      sub: "跳到知识与记忆并自动发现本机知识库、原稿与技能目录",
      keywords: ["扫描", "知识库", "技能", "原稿", "只读", "发现", "skills", "kb", "discover"],
      recommended: true,
      run: function () {
        switchView("memory");
        setTimeout(function () {
          if (typeof discoverExternalKnowledgeSources === "function") discoverExternalKnowledgeSources();
        }, 40);
      }
    },
    {
      id: "act:new_playbook",
      group: "高频推荐动作",
      badge: "卡片",
      title: "新建情景卡或角色卡",
      sub: "跳到知识与记忆并展开情景卡 / 角色卡新建表单",
      keywords: ["新建", "情景卡", "角色卡", "情景", "角色", "剧本", "模板", "playbook", "role"],
      recommended: true,
      run: function () { openPlaybookCreateForm(""); }
    },
    {
      id: "act:smart_search_mem",
      group: "知识与积累",
      badge: "检索",
      title: "联想搜索本地记忆",
      sub: "按相近意思检索长期偏好、领域知识与外部知识源",
      keywords: ["联想搜索", "搜索记忆", "记忆", "知识库", "偏好", "smart", "search"],
      run: function () {
        switchView("memory");
        setTimeout(function () {
          var inp = $("memSearch");
          if (inp && typeof inp.focus === "function") {
            inp.focus();
            if (inp.value && inp.value.trim() && $("smartSearchBtn")) $("smartSearchBtn").click();
          }
        }, 40);
      }
    },
    {
      id: "act:new_pref",
      group: "知识与积累",
      badge: "偏好",
      title: "记一条长期偏好",
      sub: "新增跨软件自动沿用的个人习惯与工作规范",
      keywords: ["记一条", "长期偏好", "偏好", "习惯", "规则", "preference"],
      run: function () {
        switchView("memory");
        setTimeout(function () {
          if ($("addPrefForm")) $("addPrefForm").classList.remove("hidden");
          if ($("newPrefInput") && typeof $("newPrefInput").focus === "function") $("newPrefInput").focus();
        }, 40);
      }
    },

    // === 多 AI 与开放接口 ===
    {
      id: "act:api_observer",
      group: "高频推荐动作",
      badge: "模型",
      title: "配置 API 观察员（OpenAI/兼容接口）",
      sub: "打开设置并展开 API 观察员，用独立额度进群看代码",
      keywords: ["api", "观察员", "openai", "gpt", "模型", "兼容接口", "密钥", "observer", "独立额度"],
      recommended: true,
      run: function () { openSettingsAtSection("api_observer"); }
    },
    {
      id: "act:open_api",
      group: "多 AI 与开放接口",
      badge: "开放",
      title: "查看开放接口（Open-API 目录）",
      sub: "查看本机开放能力 JSON 清单与命令行组合零件",
      keywords: ["开放接口", "open-api", "openapi", "接口", "开放", "清单", "cli", "插件", "脚本"],
      run: function () { openSettingsAtSection("open_api"); }
    },
    {
      id: "act:web_ai",
      group: "多 AI 与开放接口",
      badge: "网页 AI",
      title: "连接网页版 AI（ChatGPT/Claude/DeepSeek/Kimi）",
      sub: "复用本机可见浏览器已登录的网页版 AI 会话",
      keywords: ["网页版", "网页ai", "浏览器", "chatgpt", "claude", "deepseek", "kimi", "gemini", "豆包", "通义", "模型"],
      run: function () { openModal("webAiModal"); }
    },
    {
      id: "act:start_thought",
      group: "高频推荐动作",
      badge: "讨论",
      title: "发起专题讨论（多模型+匿名）",
      sub: "在首页展开多模型专题讨论与匿名首轮提问面板",
      keywords: ["专题讨论", "多模型", "匿名", "讨论", "头脑风暴", "对比", "模型", "thought"],
      recommended: true,
      run: function () {
        switchView("home");
        state.homeQuickMultiBrain = true;
        if (typeof renderHomeQuickResultStrip === "function") renderHomeQuickResultStrip();
        if (typeof refreshThoughtModels === "function") refreshThoughtModels(false);
        setTimeout(function () {
          var hq = $("homeQuickInput");
          if (hq && typeof hq.focus === "function") hq.focus();
        }, 40);
      }
    },
    {
      id: "act:toggle_blind_review",
      group: "多 AI 与开放接口",
      badge: blindOn ? "已开启" : "复查",
      title: "切换独立复查模式（盲审）",
      sub: blindOn ? "当前已开启：点击关闭独立复查模式" : "开启后只返回核心偏好，屏蔽项目历史经验",
      keywords: ["独立复查", "盲审", "复查", "屏蔽历史", "blind", "review"],
      run: function () { toggleBlindReviewFromUi(); }
    },
    {
      id: "act:handoff_pack",
      group: "多 AI 与开放接口",
      badge: "交接",
      title: "一键复制项目交接摘要",
      sub: "汇总当前项目进展、改动与待定项，粘贴即可给外部 AI 接力",
      keywords: ["复制", "项目摘要", "交接", "摘要", "接力", "handoff", "pack"],
      run: function () { copyHandoffPackForWorkspace(getTargetWorkspaceDir()); }
    },

    // === 设备与界面 ===
    {
      id: "act:mobile_pair",
      group: "高频推荐动作",
      badge: "手机",
      title: "连接手机与远程中转（ShellMind）",
      sub: "扫码或 6 位码连接手机，配置远程云转发与 USB 唤醒",
      keywords: ["手机", "配对", "扫码", "云转发", "远程", "中转", "更新", "shellmind", "usb", "数据线", "frp"],
      recommended: true,
      run: function () { openModal("pairModal"); }
    },
    {
      id: "act:vitals_peek",
      group: "设备与界面",
      badge: "诊断",
      title: "本机服务与延迟诊断",
      sub: "打开右侧状态诊断抽屉，检测本机延迟与缓存命中",
      keywords: ["本机服务", "延迟", "诊断", "状态", "体检", "vitals", "probe", "端口"],
      run: function () {
        openSidePeek("vitals");
        if (typeof refreshVitals === "function") refreshVitals(true);
      }
    },
    {
      id: "act:toggle_inspector",
      group: "设备与界面",
      badge: "布局",
      shortcut: "Alt+]",
      title: "展开或收起右侧信息栏",
      sub: "切换右侧项目卡片检视区显隐，留出更大主操作空间",
      keywords: ["右侧", "信息栏", "检视器", "侧栏", "折叠", "展开", "收起", "inspector", "workbench"],
      run: function () {
        if (typeof toggleRightInspectorPane === "function") toggleRightInspectorPane();
      }
    },
    {
      id: "act:toggle_theme",
      group: "设备与界面",
      badge: state.theme === "dark" ? "深墨夜" : "暖纸白",
      title: "切换暖纸白 / 深墨夜主题",
      sub: "在浅色暖纸白与深色深墨夜主题之间立即切换",
      keywords: ["主题", "暖纸白", "深墨夜", "深色", "浅色", "暗色", "夜间", "护眼", "theme", "dark", "light"],
      run: function () { toggleTheme(); }
    },
    {
      id: "act:catalog",
      group: "设备与界面",
      badge: "目录",
      title: "打开全部功能目录",
      sub: "按分类浏览全部内置能力、本机扩展与右侧卡片装配",
      keywords: ["全部功能", "功能目录", "目录", "扩展", "插件", "catalog", "features"],
      run: function () { openModal("catalogModal"); }
    },
    {
      id: "act:kits",
      group: "设备与界面",
      badge: "引导",
      title: "开始使用外骨骼（接入 AI 由它带路）",
      sub: "只需接进第一个 AI，剩下的玩法、配置与示范全部直接问你的 AI",
      keywords: ["使用指南", "指南", "新手", "上手", "引导", "接入", "help", "guide", "onboarding"],
      run: function () { openModal("kitsModal"); }
    },
    {
      id: "act:demo_kits",
      group: "设备与界面",
      badge: "示范",
      title: "内置专项示范教具（论文去 AI 味 / 音场调校）",
      sub: "随包自带的细分场景示范，平时有需要直接问你的 AI 即可",
      keywords: ["示范教具", "教具", "去ai味", "去 ai 味", "论文", "音场", "润色", "答辩", "kits", "slop"],
      run: function () {
        openModal("kitsModal");
        state.kitsModalMode = "kits";
        if (!state.kitsLoaded && !state.kitsLoading) refreshBuiltinKits();
        else renderKitsModal();
      }
    },
    {
      id: "act:safety_toggle",
      group: "设备与界面",
      badge: halted ? "已暂停" : "安全",
      title: "紧急停止 / 恢复自动执行",
      sub: halted ? "当前处于急停状态，点击恢复自动执行" : "立即暂停所有后台自动执行，保留当前全部进度",
      keywords: ["急停", "紧急停止", "暂停", "恢复", "停止", "刹车", "safety", "stop", "resume"],
      run: function () {
        if ($("safetyStopBtn") && typeof $("safetyStopBtn").click === "function") $("safetyStopBtn").click();
      }
    },
    {
      id: "act:new_space",
      group: "设备与界面",
      badge: "空间",
      title: "新建项目空间",
      sub: "按研发、科研写作、趣味陪伴或空白模板新建独立空间",
      keywords: ["新建项目", "新建", "空间", "话题", "模板", "space"],
      run: function () { openModal("createSpaceModal"); }
    },
    {
      id: "act:settings",
      group: "设备与界面",
      badge: "设置",
      title: "通用设置与预算限制",
      sub: "管理开机自启、禁止额外扣费、免打扰与高级开发者选项",
      keywords: ["设置", "通用设置", "预算", "免打扰", "开机自启", "settings", "policy"],
      run: function () {
        openModal("settingsModal");
        if (typeof syncAutoLaunchSetting === "function") syncAutoLaunchSetting();
      }
    }
  ];
}

function expandCmdkQueryToken(tok) {
  var out = [tok];
  var norm = tok.replace(/\s+/g, "");
  for (var i = 0; i < CMDK_QUERY_SYNONYMS.length; i += 1) {
    var grp = CMDK_QUERY_SYNONYMS[i];
    var matched = false;
    for (var j = 0; j < grp.length; j += 1) {
      if (grp[j] === norm || (norm.length >= 2 && (grp[j].indexOf(norm) >= 0 || norm.indexOf(grp[j]) >= 0))) {
        matched = true;
        break;
      }
    }
    if (matched) {
      for (var k = 0; k < grp.length; k += 1) {
        if (out.indexOf(grp[k]) < 0) out.push(grp[k]);
      }
    }
  }
  return out;
}

function scoreCmdkItem(item, rawQuery) {
  var q = String(rawQuery || "").trim().toLowerCase();
  if (!q) return 1;
  var titleLow = String(item.title || "").toLowerCase();
  var titleCompact = titleLow.replace(/\s+/g, "");
  var subLow = String(item.sub || "").toLowerCase();
  var groupLow = String(item.group || "").toLowerCase();
  var kwLow = Array.isArray(item.keywords) ? item.keywords.join(" ").toLowerCase() : "";
  var allHay = (titleLow + " " + subLow + " " + groupLow + " " + kwLow);
  var allCompact = allHay.replace(/\s+/g, "");
  var qCompact = q.replace(/\s+/g, "");

  if (titleLow === q || titleCompact === qCompact) return 120;
  if (titleLow.indexOf(q) === 0 || titleCompact.indexOf(qCompact) === 0) return 96;

  var tokens = q.split(/\s+/).filter(Boolean);
  var totalScore = 0;
  for (var ti = 0; ti < tokens.length; ti += 1) {
    var tok = tokens[ti];
    var tokCompact = tok.replace(/\s+/g, "");
    var tokScore = 0;
    if (titleLow.indexOf(tok) >= 0 || titleCompact.indexOf(tokCompact) >= 0) {
      tokScore = 60;
    } else if (kwLow.indexOf(tok) >= 0 || kwLow.replace(/\s+/g, "").indexOf(tokCompact) >= 0) {
      tokScore = 45;
    } else if (subLow.indexOf(tok) >= 0 || allCompact.indexOf(tokCompact) >= 0) {
      tokScore = 30;
    } else {
      var expanded = expandCmdkQueryToken(tok);
      for (var ei = 1; ei < expanded.length; ei += 1) {
        var syn = expanded[ei];
        if (titleCompact.indexOf(syn) >= 0 || kwLow.replace(/\s+/g, "").indexOf(syn) >= 0) {
          tokScore = 24;
          break;
        }
        if (allCompact.indexOf(syn) >= 0) {
          tokScore = 16;
          break;
        }
      }
    }
    if (tokScore <= 0) return 0;
    totalScore += tokScore;
  }
  return totalScore;
}

function buildCmdkItems(rawQuery) {
  var q = String(rawQuery || "").trim().toLowerCase();
  var staticCmds = getAllStaticCmdkCommands();
  var staticById = {};
  for (var si = 0; si < staticCmds.length; si += 1) {
    staticById[staticCmds[si].id] = staticCmds[si];
  }

  // Dynamic 1: Non-noise workspaces
  var wsList = (Array.isArray(state.workspaces) ? state.workspaces : []).filter(function (w) { return w && w.isNoise !== true; });
  var wsCmds = [];
  var wsById = {};
  for (var wi = 0; wi < wsList.length; wi += 1) {
    (function (w) {
      var dir = String(w.workspaceDir || "").trim();
      if (!dir) return;
      var name = cleanHumanWorkspaceName(w.projectName || w.name, dir);
      var cmd = {
        id: "ws:" + workspaceKey(dir),
        group: "切换项目",
        badge: "项目",
        wsDir: dir,
        title: name,
        sub: dir,
        keywords: ["切换项目", "项目", "空间", "工作区", "workspace", name, dir],
        run: function () { switchWorkspace(dir); }
      };
      wsCmds.push(cmd);
      wsById[cmd.id] = cmd;
    })(wsList[wi]);
  }

  // Dynamic 2: Project tickets (top 6 active on initial open; all including done on search)
  var ticketEntries = collectProjectTicketsList(Boolean(q));
  var ticketCmds = [];
  var ticketById = {};
  for (var ti = 0; ti < ticketEntries.length; ti += 1) {
    (function (entry) {
      var tid = entry.ticketId;
      if (!tid) return;
      var cmd = {
        id: "ticket:" + tid,
        group: "快速查看工单",
        badge: entry.colLabel,
        ticketId: tid,
        title: tid + " · " + entry.title,
        sub: "点击打开工单详情抽屉" + (entry.isHeld ? " · 待确认开始" : ""),
        keywords: ["工单", "任务", "看板", "验收", "ticket", tid, entry.title, entry.colLabel],
        run: function () {
          state.peekTicketId = tid;
          if (typeof openTicketSidePeek === "function") openTicketSidePeek(tid);
          else openSidePeek("ticket", { ticketId: tid });
        }
      };
      ticketCmds.push(cmd);
      ticketById[cmd.id] = cmd;
    })(ticketEntries[ti]);
  }

  // Dynamic 3: Mounted external knowledge sources & Playbooks
  var knowledgeCmds = [];
  var extSources = (state.extSources && Array.isArray(state.extSources.sources)) ? state.extSources.sources : [];
  for (var ei = 0; ei < extSources.length; ei += 1) {
    (function (src) {
      if (!src || !src.id) return;
      var label = String(src.label || src.name || src.path || src.id).trim();
      knowledgeCmds.push({
        id: "extkb:" + src.id,
        group: "知识库与情景卡",
        badge: "外部知识库",
        title: label,
        sub: (src.fileCount ? (src.fileCount + " 份文档 · ") : "") + "只读知识源",
        keywords: ["知识库", "技能", "原稿", "外部", "只读", label, String(src.path || "")],
        run: function () {
          switchView("memory");
          if (typeof toggleExternalSourceFiles === "function") toggleExternalSourceFiles(src.id);
        }
      });
    })(extSources[ei]);
  }
  var playbooks = getAllPlaybookItems();
  for (var pi = 0; pi < playbooks.length; pi += 1) {
    (function (pb) {
      knowledgeCmds.push({
        id: "playbook:" + pb.path,
        group: "知识库与情景卡",
        badge: pb.kind === "role" ? "角色卡" : "情景卡",
        title: pb.title,
        sub: (pb.summary || pb.body || pb.path || "").slice(0, 56),
        keywords: ["情景卡", "角色卡", "情景", "角色", "剧本", "playbook", pb.title, pb.summary].concat(Array.isArray(pb.appliesTo) ? pb.appliesTo : []),
        run: function () { openPlaybookPeekSafely(pb.path); }
      });
    })(playbooks[pi]);
  }

  // Dynamic 4: Space-scoped enabled extensions (click opens extension full stage directly)
  var spForExt = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
  var visibleExts = typeof getSpaceScopedExtensions === "function"
    ? getSpaceScopedExtensions(spForExt)
    : (Array.isArray(state.extensions) ? state.extensions.filter(function (e) { return e && e.enabled !== false; }) : []);
  var extCmds = [];
  var extById = {};
  for (var exi = 0; exi < visibleExts.length; exi += 1) {
    (function (extItem) {
      if (!extItem || !extItem.id) return;
      var extName = sanitizePlainCopy(extItem.name || extItem.id);
      var extSub = sanitizePlainCopy(extItem.description || extItem.url || extItem.htmlPath || "打开已接入的扩展主舞台");
      var extCmd = {
        id: "ext:" + extItem.id,
        group: "已接入扩展",
        badge: "扩展",
        title: extName,
        sub: extSub.slice(0, 64),
        keywords: ["扩展", "外部软件", "插件", "extension", extItem.id, extName, extSub, extItem.replacesDefaultView || ""].concat(Array.isArray(extItem.capabilities) ? extItem.capabilities : []),
        run: function () {
          if (typeof openExtensionStage === "function") openExtensionStage(extItem.id);
        }
      };
      extCmds.push(extCmd);
      extById[extCmd.id] = extCmd;
    })(visibleExts[exi]);
  }

  // Initial empty-query view: NEVER empty! Recent -> Recommended -> All-features -> Workspaces -> Extensions -> Top 6 Active Tickets
  if (!q) {
    var initial = [];
    var seenInitial = {};
    var recentSaved = loadRecentCmdkItems();
    for (var ri = 0; ri < recentSaved.length; ri += 1) {
      var rec = recentSaved[ri];
      var resolved = staticById[rec.id] || wsById[rec.id] || extById[rec.id] || ticketById[rec.id] || null;
      if (!resolved && rec.ticketId) {
        resolved = ticketById["ticket:" + rec.ticketId] || null;
      }
      if (resolved && !seenInitial[resolved.id]) {
        seenInitial[resolved.id] = true;
        initial.push(Object.assign({}, resolved, { group: "最近访问" }));
      }
    }

    // High-frequency recommended actions
    for (var rc = 0; rc < staticCmds.length; rc += 1) {
      if (staticCmds[rc].recommended && !seenInitial[staticCmds[rc].id]) {
        seenInitial[staticCmds[rc].id] = true;
        initial.push(Object.assign({}, staticCmds[rc], { group: "高频推荐动作" }));
      }
    }

    // Visible extensions for current space (up to 6 on initial view; all searchable)
    for (var exj = 0; exj < Math.min(extCmds.length, 6); exj += 1) {
      if (!seenInitial[extCmds[exj].id]) {
        seenInitial[extCmds[exj].id] = true;
        initial.push(extCmds[exj]);
      }
    }

    // All-features direct navigation & key capabilities
    for (var ac = 0; ac < staticCmds.length; ac += 1) {
      if (!seenInitial[staticCmds[ac].id]) {
        seenInitial[staticCmds[ac].id] = true;
        initial.push(Object.assign({}, staticCmds[ac], { group: "全部功能直达" }));
      }
    }

    // Workspaces (up to 5 on initial view; all searchable)
    for (var wj = 0; wj < Math.min(wsCmds.length, 5); wj += 1) {
      if (!seenInitial[wsCmds[wj].id]) {
        seenInitial[wsCmds[wj].id] = true;
        initial.push(wsCmds[wj]);
      }
    }

    // Current project top 6 active tickets
    for (var tj = 0; tj < Math.min(ticketCmds.length, 6); tj += 1) {
      if (!seenInitial[ticketCmds[tj].id]) {
        seenInitial[ticketCmds[tj].id] = true;
        initial.push(ticketCmds[tj]);
      }
    }

    // Up to 4 playbooks / external KBs
    for (var kj = 0; kj < Math.min(knowledgeCmds.length, 4); kj += 1) {
      if (!seenInitial[knowledgeCmds[kj].id]) {
        seenInitial[knowledgeCmds[kj].id] = true;
        initial.push(knowledgeCmds[kj]);
      }
    }
    return initial;
  }

  // Search query mode: full-pool fuzzy + synonym matching across all 25+ actions, projects, extensions, tickets, KBs, playbooks & local memory
  var pool = staticCmds.concat(extCmds, wsCmds, ticketCmds, knowledgeCmds);

  // Local memory & preferences full-text hits
  var mems = Array.isArray(state.memories) ? state.memories : [];
  for (var m = 0; m < mems.length; m += 1) {
    var mem = mems[m];
    if (!mem || mem.stale) continue;
    (function (hit) {
      pool.push({
        id: "mem:" + hit.id,
        group: "命中本地记忆",
        badge: hit.label || "记忆",
        title: hit.title || hit.label || "本地记忆",
        sub: String(hit.text || "").slice(0, 64),
        keywords: ["记忆", "知识", hit.label || "", hit.source || ""],
        run: function () { openSidePeek("memory", { memoryId: hit.id }); }
      });
    })(mem);
  }
  var prefs = Array.isArray(state.preferences) ? state.preferences : [];
  for (var pf = 0; pf < prefs.length; pf += 1) {
    var pref = prefs[pf];
    if (!pref || pref.revoked === true || pref.active === false) continue;
    (function (hitPref) {
      var ruleText = Array.isArray(hitPref.rules) && hitPref.rules.length > 0 ? hitPref.rules.join("；") : (hitPref.summary || hitPref.text || "");
      pool.push({
        id: "pref:" + (hitPref.id || pf),
        group: "命中长期偏好",
        badge: "偏好",
        title: hitPref.title || ruleText.slice(0, 28) || "长期偏好",
        sub: ruleText.slice(0, 64),
        keywords: ["偏好", "习惯", "规则", ruleText],
        run: function () {
          switchView("memory");
          setTimeout(function () {
            var inp = $("memSearch");
            if (inp) {
              inp.value = String(hitPref.title || ruleText).slice(0, 20);
              renderMemoryStage();
            }
          }, 40);
        }
      });
    })(pref);
  }

  var scored = [];
  for (var idx = 0; idx < pool.length; idx += 1) {
    var sc = scoreCmdkItem(pool[idx], q);
    if (sc > 0) scored.push({ item: pool[idx], score: sc, order: idx });
  }
  scored.sort(function (a, b) {
    if (b.score !== a.score) return b.score - a.score;
    return a.order - b.order;
  });
  return scored.slice(0, 24).map(function (entry) { return entry.item; });
}

function runCmdkItemAt(index) {
  var items = Array.isArray(state.cmdkItems) ? state.cmdkItems : [];
  var item = items[index];
  if (!item) return false;
  recordRecentCmdkItem(item);
  closeModal("cmdkModal", { skipFocusRestore: true });
  if (typeof item.run === "function") item.run();
  return true;
}

function renderCmdkList(queryText) {
  var box = $("cmdkList");
  if (!box) return;
  box.setAttribute("role", "listbox");
  var items = buildCmdkItems(queryText);
  state.cmdkItems = items;
  if (state.cmdkIndex >= items.length || state.cmdkIndex < 0) state.cmdkIndex = 0;
  if (items.length === 0) {
    box.innerHTML = '<div style="padding:20px 14px;text-align:center;font-size:12.5px;color:var(--exo-ink-tertiary)">未匹配到相关命令、工单或本地记忆，试试换个词（如「手机」「知识库」「观察员」「看板」）。</div>';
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
    var selected = i === state.cmdkIndex;
    var shortcutText = it.shortcut ? formatPlatformShortcutCap(it.shortcut) : "";
    var rightMetaHtml = "";
    if (shortcutText || it.badge) {
      rightMetaHtml = '<span class="cmdk-item-meta" style="display:inline-flex;align-items:center;gap:5px;flex-shrink:0;margin-left:8px">' +
        (it.badge ? '<span class="cmdk-item-tag" style="font-size:10.5px;padding:1px 6px;border-radius:999px;background:var(--exo-bg-shell);color:var(--exo-ink-tertiary);border:1px solid var(--exo-border-hairline)">' + escapeHtml(it.badge) + '</span>' : '') +
        (shortcutText ? '<span class="kbd-cap">' + escapeHtml(shortcutText) + '</span>' : '') +
      '</span>';
    }
    html.push(
      '<button type="button" role="option" aria-selected="' + (selected ? 'true' : 'false') + '" class="cmdk-item' + (selected ? ' is-selected' : '') + '" data-cmdk-idx="' + i + '">' +
        '<span style="display:flex;align-items:baseline;gap:8px;min-width:0;flex:1;overflow:hidden">' +
          '<span style="font-weight:520;white-space:nowrap;flex-shrink:0">' + escapeHtml(it.title) + '</span>' +
          '<span class="cmdk-item-sub">' + escapeHtml(it.sub || "") + '</span>' +
        '</span>' +
        rightMetaHtml +
      '</button>'
    );
  }
  box.innerHTML = html.join("");
  var selEl = box.querySelector ? box.querySelector('.cmdk-item.is-selected') : null;
  if (selEl && typeof selEl.scrollIntoView === "function") {
    try { selEl.scrollIntoView({ block: "nearest" }); } catch (e) {}
  }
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
    ["shells/examples/academic-writing-kit/?", "论文去 AI 味指南"],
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
    ["shells/ACADEMIC_WRITING_KIT\\.md", "论文去 AI 味指南"],
    ["shells/[A-Za-z0-9_.-]+\\.md", "使用指南"],
    ["\\bACADEMIC_WRITING_KIT\\.md\\b", "论文去 AI 味指南"],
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

function listOnlineGuideHosts() {
  var out = [];
  var seen = {};
  var hosts = Array.isArray(state.hosts) ? state.hosts : [];
  for (var i = 0; i < hosts.length; i += 1) {
    var h = hosts[i];
    if (!h || !h.online) continue;
    var hid = String(h.hostId || h.id || "").trim();
    if (!hid || seen[hid]) continue;
    seen[hid] = true;
    var label = typeof friendlyHostName === "function" ? friendlyHostName(hid, h.hostName || hid) : (h.hostName || hid);
    out.push({ hostId: hid, label: label, callable: Boolean(h.callable) });
  }
  return out;
}

function sendPromptToRealAiFromGuide(promptText) {
  var clean = String(promptText || "").trim();
  if (typeof closeModal === "function") closeModal("kitsModal");
  if (typeof switchView === "function") switchView("rooms");
  setTimeout(function () {
    var input = $("roomChatInput") || $("allRoomInput") || document.querySelector("#roomsView textarea, #viewRooms textarea");
    if (input) {
      input.value = clean;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.focus();
      if (typeof showToast === "function") showToast("已填入群聊输入框，直接回车或 @ 在线 AI 即可让它带你上手");
    } else if (typeof copyToClipboard === "function" && clean) {
      copyToClipboard(clean, "已复制开场白，直接粘贴发给你的 AI 即可");
    }
  }, 80);
}

function executeAiFirstGuideAction(actionKey, promptText) {
  if (actionKey === "ask_ai") {
    sendPromptToRealAiFromGuide(promptText);
    return;
  }
  if (typeof closeModal === "function") closeModal("kitsModal");
  if (actionKey === "connect_local") {
    if (typeof switchView === "function") switchView("home");
    setTimeout(function () {
      var el = document.querySelector(".discover-pillar, #discoverCard, #connectCenterBox");
      if (el && typeof el.scrollIntoView === "function") el.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 60);
    return;
  }
  if (actionKey === "connect_web") {
    if (typeof openModal === "function") openModal("webAiModal");
    return;
  }
  if (actionKey === "connect_api") {
    state.wantDirectBrainForm = true;
    if (typeof switchView === "function") switchView("home");
    if (typeof renderOverviewView === "function") renderOverviewView();
    setTimeout(function () {
      var el = $("directBrainKeyInput");
      if (el) { el.scrollIntoView({ behavior: "smooth", block: "center" }); el.focus(); }
    }, 80);
    return;
  }
  if (actionKey === "pair_mobile") {
    if (typeof openModal === "function") openModal("pairModal");
    if (typeof refreshPairQr === "function") refreshPairQr();
  }
}

function bindZeldaGuideModalDelegation() {
  var modal = $("kitsModal");
  if (!modal || modal.getAttribute("data-zelda-guide-bound") === "1") return;
  modal.setAttribute("data-zelda-guide-bound", "1");
  modal.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    if (t.closest("#exoGuideToggleKitsBtn")) {
      ev.preventDefault();
      state.kitsModalMode = state.kitsModalMode === "kits" ? "guide" : "kits";
      if (state.kitsModalMode === "kits" && !state.kitsLoaded && !state.kitsLoading) {
        refreshBuiltinKits();
      } else {
        renderKitsModal();
      }
      return;
    }
    var actionBtn = t.closest("[data-guide-action]");
    if (actionBtn) {
      ev.preventDefault();
      executeAiFirstGuideAction(
        actionBtn.getAttribute("data-guide-action") || "",
        actionBtn.getAttribute("data-guide-prompt") || ""
      );
    }
  });
}

function renderZeldaGuideOnboardingHtml() {
  var onlineHosts = listOnlineGuideHosts();
  var hasOnlineAi = onlineHosts.length > 0;

  if (!hasOnlineAi) {
    return (
      '<div style="display:flex;flex-direction:column;gap:14px">' +
        '<div style="padding:14px 16px;border-radius:var(--exo-radius-md);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;gap:6px">' +
          '<div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary)">只需要做这一步：先接进你的第一个 AI</div>' +
          '<div style="font-size:13px;line-height:1.65;color:var(--exo-ink-secondary)">外骨骼不需要你提前背任何说明书。只要把你平时在用的任意一个 AI 接进来，剩下的——怎么拉多 AI 协作、怎么记偏好、怎么连手机、甚至怎么调用内置示范或接入外部软件——直接开口问它就行，真正的 AI 会结合你当下想做的事直接替你办好。</div>' +
        '</div>' +

        '<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:10px">' +
          '<div style="padding:13px 14px;border-radius:var(--exo-radius-md);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;justify-content:space-between;gap:10px">' +
            '<div>' +
              '<div style="font-size:13.5px;font-weight:600;color:var(--exo-ink-primary)">1. 接入电脑上的 AI 软件</div>' +
              '<div style="font-size:12.5px;line-height:1.55;color:var(--exo-ink-secondary);margin-top:4px">自动发现并接入本机已装的 Antigravity、Codex、DSH、Claude Code 等，复用你现有订阅。</div>' +
            '</div>' +
            '<div><button type="button" class="btn-primary" data-guide-action="connect_local">检测并接入本机 AI</button></div>' +
          '</div>' +

          '<div style="padding:13px 14px;border-radius:var(--exo-radius-md);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;justify-content:space-between;gap:10px">' +
            '<div>' +
              '<div style="font-size:13.5px;font-weight:600;color:var(--exo-ink-primary)">2. 借用浏览器网页版 AI</div>' +
              '<div style="font-size:12.5px;line-height:1.55;color:var(--exo-ink-secondary);margin-top:4px">不用配 API 密钥，直接接管浏览器里已登录的 ChatGPT、Claude、Gemini、DeepSeek、Kimi 等。</div>' +
            '</div>' +
            '<div><button type="button" class="btn-secondary" data-guide-action="connect_web">连接网页版 AI</button></div>' +
          '</div>' +

          '<div style="padding:13px 14px;border-radius:var(--exo-radius-md);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;justify-content:space-between;gap:10px">' +
            '<div>' +
              '<div style="font-size:13.5px;font-weight:600;color:var(--exo-ink-primary)">3. 填入兼容 API 密钥</div>' +
              '<div style="font-size:12.5px;line-height:1.55;color:var(--exo-ink-secondary);margin-top:4px">填一个 OpenAI / DeepSeek 兼容接口地址和密钥，立刻拉起可对话、可进群的独立 AI。</div>' +
            '</div>' +
            '<div><button type="button" class="btn-secondary" data-guide-action="connect_api">用 API 密钥接入</button></div>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  var hostPills = onlineHosts.map(function (h) {
    return '<span class="pill-chip ok">' + escapeHtml(h.label) + '</span>';
  }).join(" ");

  return (
    '<div style="display:flex;flex-direction:column;gap:14px">' +
      '<div style="padding:16px 18px;border-radius:var(--exo-radius-md);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;gap:10px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary)">你的 AI 已经在线，直接从手头的真实项目开始</div>' +
          '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' + hostPills + '</div>' +
        '</div>' +
        '<div style="font-size:13px;line-height:1.65;color:var(--exo-ink-secondary)">不用提前学菜单，也不用看功能清单。外骨骼的全部能力、台账整理方式和开放接口已经写进给 AI 的说明书里了——直接告诉你的 AI 你现在正在做什么，等你真正需要多 AI 协作、长期记忆、手机连电脑、外部软件替换或专项示范时，它会顺手把合适的能力递给你。</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:2px">' +
          '<button type="button" class="btn-primary" data-guide-action="ask_ai" data-guide-prompt="">进入对话，直接聊手头的项目</button>' +
        '</div>' +
      '</div>' +

      '<div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding-top:8px;border-top:1px solid var(--exo-border-hairline)">' +
        '<span style="font-size:12px;color:var(--exo-ink-tertiary)">还需要再多接一个 AI？</span>' +
        '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini" data-guide-action="connect_local">接入本机 AI 软件</button>' +
          '<button type="button" class="btn-mini" data-guide-action="connect_web">连接浏览器网页 AI</button>' +
          '<button type="button" class="btn-mini" data-guide-action="connect_api">填入 API 密钥</button>' +
        '</div>' +
      '</div>' +
    '</div>'
  );
}

function renderKitsModal() {
  bindZeldaGuideModalDelegation();
  var mode = state.kitsModalMode === "kits" ? "kits" : "guide";
  var onboardingPane = $("exoGuideOnboardingPane");
  var kitsPane = $("exoGuideKitsPane");
  var toggleBtn = $("exoGuideToggleKitsBtn");
  var titleEl = $("kitsModalTitle");
  var subEl = $("kitsModalSubtitle");
  var list = Array.isArray(state.kitsList) ? state.kitsList : [];
  var hasOnlineAi = listOnlineGuideHosts().length > 0;

  if (titleEl) titleEl.textContent = mode === "kits" ? "内置专项示范" : "开始使用外骨骼";
  if (subEl) subEl.textContent = mode === "kits"
    ? "细分场景示范 · 平时有需求直接问你的 AI 即可"
    : (hasOnlineAi ? "AI 已就位 · 直接开口让它带你用" : "只需接进第一个 AI · 剩下的交给真正的智能");
  if (toggleBtn) {
    toggleBtn.textContent = mode === "kits"
      ? "返回开始引导"
      : ("内置示范" + (list.length > 0 ? " (" + list.length + ")" : ""));
  }
  if (onboardingPane) {
    onboardingPane.classList.toggle("hidden", mode !== "guide");
    if (mode === "guide") onboardingPane.innerHTML = renderZeldaGuideOnboardingHtml();
  }
  if (kitsPane) {
    kitsPane.classList.toggle("hidden", mode !== "kits");
    kitsPane.style.display = mode === "kits" ? "flex" : "none";
  }
  if (mode !== "kits") return;

  var sw = $("kitsSwitcher");
  var sum = $("kitsSummaryLine");
  var nav = $("kitsDocNav");
  var meta = $("kitsDocMeta");
  var content = $("kitsDocContent");
  var slopCard = $("kitsSlopCard");
  var kit = getActiveKit();

  if (sw) {
    sw.innerHTML = list.length > 0
      ? list.map(function (k) {
          var act = kit && k.id === kit.id;
          return '<button type="button" class="kits-switch-btn' + (act ? ' active' : '') + '" data-kit-id="' + escapeHtml(k.id) + '">' + escapeHtml(k.title) + '</button>';
        }).join("")
      : '<span style="font-size:12px;color:var(--exo-ink-tertiary)">' + (state.kitsLoading ? "正在读取内置示范教具…" : "当前未附带示范教具") + '</span>';
  }
  if (sum) sum.textContent = kit ? (kit.summary || "随包自带，免联网可用。") : "正在读取内置示范教具…";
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
  if (content) content.innerHTML = cached ? renderKitDocText(cached.content || "") : "<p>正在加载原文…</p>";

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
