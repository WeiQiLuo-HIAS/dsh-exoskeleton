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

var PREF_SCOPE_PRESETS = ["全部项目", "核磁与谱图", "PPT与组会制图", "论文写作", "外骨骼与手机开发"];

function isGlobalPrefScopeToken(tok) {
  var low = String(tok || "").trim().toLowerCase();
  return !low || low === "*" || low === "global" || low === "all" || low === "全局" || low === "全部项目";
}

function parsePrefScopeList(raw) {
  var rawList = Array.isArray(raw)
    ? raw
    : (typeof raw === "string" ? raw.split(/[,，、/\n]+/) : []);
  var seen = {};
  var specific = [];
  for (var i = 0; i < rawList.length; i += 1) {
    var parts = String(rawList[i] || "").split(/[,，、/\n]+/);
    for (var j = 0; j < parts.length; j += 1) {
      var item = String(parts[j] || "").trim();
      if (!item || isGlobalPrefScopeToken(item)) continue;
      var k = item.toLowerCase();
      if (seen[k]) continue;
      seen[k] = true;
      specific.push(item);
    }
  }
  return specific;
}

function formatMemoryScopeLabel(p) {
  var mapScopeToken = function (tok) {
    var s = String(tok || "").trim();
    var lower = s.toLowerCase();
    if (!s || lower === "*" || lower === "global" || lower === "all" || lower === "全局" || lower === "全部项目" || lower === "workflow" || lower === "general") {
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
    return "适用：" + (mapped.indexOf("全部项目") >= 0 ? "全部项目" : mapped.join(" · "));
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

function renderSmartSearchResultsHtml() {
  var ss = state.smartSearchHits;
  if (!ss || typeof ss !== "object") return "";
  var hits = Array.isArray(ss.hits) ? ss.hits : [];
  var kws = Array.isArray(ss.expandedKeywords) ? ss.expandedKeywords : [];
  var badgeText = ss.badgeLabel || (ss.usedModel ? "快模型扩词" : "本地近义词扩展");
  var allMems = Array.isArray(state.memories) ? state.memories : [];
  var findMatchedMemId = function (hit) {
    var hp = String((hit && (hit.path || hit.id || hit.locator)) || "").trim().toLowerCase();
    if (!hp) return "";
    for (var i = 0; i < allMems.length; i += 1) {
      var m = allMems[i];
      if (!m) continue;
      var mid = String(m.id || "").toLowerCase();
      var msrc = String(m.source || "").toLowerCase();
      if (mid === hp || msrc === hp || (hp.indexOf(":") > 0 && (mid === hp.split(":")[0] || msrc === hp.split(":")[0]))) {
        return String(m.id);
      }
    }
    return "";
  };
  var listHtml = hits.length > 0
    ? '<div class="mem-smart-list">' + hits.slice(0, 12).map(function (h) {
        var rawPath = String((h && (h.path || h.locator)) || "");
        var isExt = Boolean(h && (h.external || rawPath.indexOf("external/") === 0));
        var matchedId = isExt ? "" : findMatchedMemId(h);
        var title = sanitizePlainCopy(String((h && (h.title || h.headingPath || h.path || h.locator)) || "匹配记忆"));
        var snippet = sanitizePlainCopy(String((h && (h.snippet || h.text || h.summary || "")) || ""));
        var loc = String((h && (h.path || h.locator)) || "");
        var lineMeta = (h && h.lineStart) ? (loc + (h.lineEnd && h.lineEnd !== h.lineStart ? (" #" + h.lineStart + "-" + h.lineEnd) : (" #" + h.lineStart))) : loc;
        var extLabel = isExt ? String((h && h.sourceLabel) || (h && h.sourceId) || "本机知识源") : "";
        var clickAttr = isExt
          ? (' data-open-ext-doc="' + escapeHtml(rawPath) + '" data-ext-line-start="' + escapeHtml(String((h && h.lineStart) || 1)) + '" data-ext-source-label="' + escapeHtml(extLabel) + '"')
          : (matchedId ? (' data-open-mem-peek="' + escapeHtml(matchedId) + '"') : '');
        var badgeHtml = isExt
          ? '<span class="pill-chip ok">来自：' + escapeHtml(extLabel) + ' · 只读</span>'
          : (h && h.domain ? '<span class="pill-chip">' + escapeHtml(sanitizePlainCopy(h.domain)) + '</span>' : '');
        return '<div class="mem-smart-item"' + clickAttr + '>' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
            '<strong style="font-size:12.5px;color:var(--exo-ink-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(title) + '</strong>' +
            badgeHtml +
          '</div>' +
          (snippet ? '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(snippet) + '</div>' : '') +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--exo-ink-tertiary)">' +
            '<span class="exo-mono" style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(lineMeta || "本地记忆") + '</span>' +
            (isExt ? '<span>点开只读预览</span>' : (matchedId ? '<span>点开看原文</span>' : '')) +
          '</div>' +
        '</div>';
      }).join("") + '</div>'
    : '<div style="font-size:12px;color:var(--exo-ink-tertiary)">未命中匹配的本地记忆，可换个关键词再试。</div>';

  return '<div class="mem-smart-head">' +
      '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span style="font-size:13px;font-weight:560;color:var(--exo-ink-primary)">联想搜索结果（' + hits.length + ' 条）</span>' +
        '<span class="pill-chip ' + (ss.usedModel ? 'teal' : '') + '">' + escapeHtml(badgeText) + '</span>' +
        (kws.length > 0 ? ('<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">扩展词：' + escapeHtml(kws.slice(0, 6).join(" / ")) + '</span>') : '') +
      '</div>' +
      '<button type="button" class="btn-mini" data-clear-smart-search="1">清除结果</button>' +
    '</div>' +
    listHtml;
}

function formatExtKindShortLabel(kind, fallback) {
  if (fallback) return String(fallback);
  var k = String(kind || "").toLowerCase();
  if (k === "kb_dir") return "知识库";
  if (k === "skills_dir") return "AI 技能";
  if (k === "rules_dir") return "规则文档";
  return "自定义";
}

function compactDisplayPath(rawPath) {
  var s = String(rawPath || "").trim();
  if (!s) return "";
  var norm = s.replace(/\\/g, "/");
  var parts = norm.split("/").filter(Boolean);
  var isAbsFs = /^[A-Za-z]:\//.test(norm) || norm.indexOf("/Users/") === 0 || norm.indexOf("/home/") === 0;
  if (isAbsFs && parts.length >= 3) {
    return "…/" + parts.slice(-2).join("/");
  }
  if (s.length <= 56) return s;
  if (parts.length <= 3) return s;
  return parts[0] + "/…/" + parts.slice(-2).join("/");
}

function renderExternalDocReaderCardHtml(reader) {
  if (!reader || typeof reader !== "object") return "";
  var title = reader.title || reader.path || "外部文档只读预览";
  var srcLabel = reader.sourceLabel || reader.sourceId || "本机知识源";
  var rangeText = (reader.lineStart && reader.lineEnd)
    ? ("第 " + reader.lineStart + "–" + reader.lineEnd + " 行" + (reader.totalLines ? (" / 共 " + reader.totalLines + " 行") : ""))
    : "";
  var bodyHtml = reader.loading
    ? '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:8px 0">正在读取文档原文…</div>'
    : (reader.error
      ? '<div style="font-size:12.5px;color:var(--exo-alert);padding:6px 0">' + escapeHtml(reader.error) + '</div>'
      : '<pre style="margin:0;padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:12.5px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:360px;overflow:auto">' + escapeHtml(reader.content || "（该文档暂无正文内容）") + '</pre>');
  return '<div id="extDocReaderCard" style="border-top:1px solid var(--exo-border-hairline);padding-top:10px;display:flex;flex-direction:column;gap:8px">' +
    '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
      '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0">' +
        '<span class="pill-chip ok">来自：' + escapeHtml(srcLabel) + ' · 只读</span>' +
        '<strong style="font-size:13px;color:var(--exo-ink-primary);word-break:break-all">' + escapeHtml(title) + '</strong>' +
        (rangeText ? '<span class="exo-num" style="font-size:11.5px;color:var(--exo-ink-tertiary)">' + escapeHtml(rangeText) + '</span>' : '') +
      '</div>' +
      '<div style="display:inline-flex;align-items:center;gap:6px">' +
        (reader.truncated && !reader.loading ? '<button type="button" class="btn-mini" data-ext-reader-more="1">继续向下阅读</button>' : '') +
        '<button type="button" class="btn-mini" data-close-ext-reader="1">关闭预览</button>' +
      '</div>' +
    '</div>' +
    (reader.originPath
      ? '<div style="font-size:11.5px;color:var(--exo-ink-tertiary);word-break:break-all">原文件位置：' + escapeHtml(reader.originPath) + '（只读展示，如需修改请直接编辑原文件）</div>'
      : '') +
    bodyHtml +
  '</div>';
}

function renderUnifiedKnowledgeHubHtml(blindActive, ownMemCount) {
  var ext = typeof ensureExtSourcesState === "function" ? ensureExtSourcesState() : (state.extSources || {
    loaded: false, loading: false, discovering: false, busyId: "", adding: false, addFormOpen: false,
    sources: [], cortexSummary: null, totals: null, discovery: null, expandedFiles: {}, expandedLoading: {},
    reader: null, searchHits: [], draftPath: "", draftLabel: "", draftKind: "kb_dir"
  });
  var sources = Array.isArray(ext.sources) ? ext.sources : [];
  var enabledSources = sources.filter(function (s) { return s && s.enabled !== false; });
  var totalExtDocs = 0;
  for (var i = 0; i < enabledSources.length; i += 1) {
    totalExtDocs += Number(enabledSources[i].fileCount || 0);
  }
  var cSum = ext.cortexSummary || null;
  var ownCount = (cSum && typeof cSum.activeFiles === "number") ? cSum.activeFiles : ownMemCount;
  var summaryLine = "统一知识库：外骨骼记忆 " + ownCount + " 份 · 已接入本机知识源 " + sources.length + " 个（共 " + totalExtDocs + " 份文档）";
  var ownBreakdown = cSum
    ? ("外骨骼自有文档：核心偏好 " + (cSum.canon || 0) + " · 我的记忆 " + (cSum.domains || 0) + " · 情景与角色卡 " + (cSum.playbooks || 0) + (cSum.archive ? (" · 已归档 " + cSum.archive) : ""))
    : "将本机知识库、AI 技能与规则目录以只读方式接入统一搜索，不复制也不改动原文件。";

  if (blindActive) {
    return '<div class="panel-card" style="grid-column:1/-1;padding:10px 14px;box-shadow:none">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<span style="font-size:12.5px;color:var(--exo-ink-secondary)">' + escapeHtml(summaryLine) + ' · 独立复查模式下已暂停检索外部知识源</span>' +
      '</div>' +
    '</div>';
  }

  var canPickDir = typeof hasDesktopPickDirectory === "function" && hasDesktopPickDirectory();
  var addFormHtml = ext.addFormOpen
    ? '<div id="extAddSourceForm" style="padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);display:flex;flex-direction:column;gap:8px">' +
        '<div style="font-size:13px;font-weight:560;color:var(--exo-ink-primary)">添加本机知识文件夹（只读接入）</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">' +
          '<input type="text" class="exo-input" id="extSourcePathInput" data-ext-draft="path" style="flex:2;min-width:220px" value="' + escapeHtml(ext.draftPath || "") + '" placeholder="填写本地文件夹路径，例如 C:\\Users\\...\\my_kb" autocomplete="off" />' +
          (canPickDir ? '<button type="button" class="btn-mini" data-pick-dir-for="extSourcePathInput" data-pick-title="选择要只读接入的知识文件夹">选择文件夹</button>' : '') +
          '<input type="text" class="exo-input" id="extSourceLabelInput" data-ext-draft="label" style="flex:1;min-width:140px" value="' + escapeHtml(ext.draftLabel || "") + '" placeholder="显示名称（选填）" autocomplete="off" />' +
          '<select class="exo-select" id="extSourceKindSelect" data-ext-draft="kind" aria-label="知识源分类">' +
            '<option value="kb_dir"' + (ext.draftKind === "kb_dir" ? ' selected' : '') + '>知识库</option>' +
            '<option value="skills_dir"' + (ext.draftKind === "skills_dir" ? ' selected' : '') + '>AI 技能</option>' +
            '<option value="rules_dir"' + (ext.draftKind === "rules_dir" ? ' selected' : '') + '>规则文档</option>' +
            '<option value="custom"' + (ext.draftKind === "custom" ? ' selected' : '') + '>自定义</option>' +
          '</select>' +
        '</div>' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">只读接入：只将里面的 Markdown 文档加入搜索，绝不修改或删除原文件。</span>' +
          '<div style="display:inline-flex;gap:6px">' +
            '<button type="button" class="btn-mini primary" data-ext-add-submit="1"' + (ext.adding ? ' disabled' : '') + '>' + (ext.adding ? '接入中…' : '确认接入') + '</button>' +
            '<button type="button" class="btn-mini" data-ext-add-cancel="1">取消</button>' +
          '</div>' +
        '</div>' +
      '</div>'
    : '';

  // Discovery tray (when user clicks 「扫描本机知识」)
  var discHtml = "";
  if (ext.discovery && typeof ext.discovery === "object") {
    var cands = Array.isArray(ext.discovery.candidates) ? ext.discovery.candidates : [];
    var dCortex = ext.discovery.cortexSummary || cSum;
    var candDocs = 0;
    for (var ci = 0; ci < cands.length; ci += 1) candDocs += Number(cands[ci].fileCount || 0);
    var candRowsHtml = cands.length > 0
      ? '<div class="timeline-list">' + cands.map(function (c, idx) {
          var samples = Array.isArray(c.sampleFiles) && c.sampleFiles.length > 0
            ? ("示例：" + c.sampleFiles.slice(0, 3).join("、"))
            : "";
          var overlaps = Array.isArray(c.possibleOverlap) ? c.possibleOverlap : [];
          var overlapNote = overlaps.length > 0
            ? '<div style="font-size:11.5px;color:var(--exo-amber);margin-top:2px">重复提醒：' + escapeHtml(overlaps[0].note || ("与已有记忆 " + overlaps[0].cortexPath + " 相近")) + '</div>'
            : '';
          return '<div class="timeline-row">' +
            '<div class="timeline-info">' +
              '<div class="timeline-title">' +
                escapeHtml(c.label || "未命名知识源") +
                ' <span class="pill-chip">' + escapeHtml(formatExtKindShortLabel(c.kind, c.kindShortLabel)) + '</span>' +
                ' <span class="pill-chip ok exo-num">' + Number(c.fileCount || 0) + ' 份文档</span>' +
                (overlaps.length > 0 ? ' <span class="pill-chip amber">已有相近记忆</span>' : '') +
              '</div>' +
              '<div class="timeline-meta" title="' + escapeHtml(c.path || "") + '">' +
                escapeHtml(compactDisplayPath(c.path || "")) +
                (samples ? (' · ' + escapeHtml(samples)) : '') +
              '</div>' +
              overlapNote +
            '</div>' +
            '<div class="timeline-actions">' +
              '<button type="button" class="btn-mini primary" data-ext-mount-one="' + idx + '"' + (ext.adding ? ' disabled' : '') + '>接入</button>' +
            '</div>' +
          '</div>';
        }).join("") + '</div>'
      : '<div style="font-size:12px;color:var(--exo-ink-secondary)">本机扫描到的知识库、AI 技能与规则目录已全部接入。</div>';

    var ownFilesHtml = "";
    if (dCortex && Array.isArray(dCortex.files) && dCortex.files.length > 0) {
      var bucketNameMap = { canon: "核心偏好", domains: "我的记忆", playbooks: "情景与角色卡", archive: "已归档", other: "其他" };
      ownFilesHtml = '<details style="margin-top:4px;font-size:12px;color:var(--exo-ink-secondary)">' +
        '<summary style="cursor:pointer;user-select:none">查看外骨骼自有记忆清单（共 ' + dCortex.files.length + ' 份）</summary>' +
        '<div style="display:flex;flex-direction:column;gap:4px;margin-top:6px;max-height:180px;overflow:auto">' +
          dCortex.files.slice(0, 40).map(function (f) {
            return '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 8px;border-radius:6px;background:var(--exo-bg-canvas)">' +
              '<span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(f.title || f.relPath) + '</span>' +
              '<span class="pill-chip">' + escapeHtml(bucketNameMap[f.bucket] || "记忆") + '</span>' +
            '</div>';
          }).join("") +
        '</div>' +
      '</details>';
    }

    discHtml = '<div id="extDiscoveryTray" style="padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-ok-border);display:flex;flex-direction:column;gap:8px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<div>' +
          '<div style="font-size:13px;font-weight:560;color:var(--exo-ink-primary)">本机知识扫描结果' + (cands.length > 0 ? ('（新发现 ' + cands.length + ' 个，共 ' + candDocs + ' 份文档）') : '') + '</div>' +
          '<div style="font-size:11.5px;color:var(--exo-ink-tertiary)">已自动跳过依赖包、临时缓存与密钥文件，接入后只读可搜。</div>' +
        '</div>' +
        '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
          (cands.length > 0 ? '<button type="button" class="btn-mini primary" data-ext-mount-all="1"' + (ext.adding ? ' disabled' : '') + '>' + (ext.adding ? '接入中…' : '一键全部接入') + '</button>' : '') +
          '<button type="button" class="btn-mini" data-ext-close-discover="1">收起</button>' +
        '</div>' +
      '</div>' +
      candRowsHtml +
      ownFilesHtml +
    '</div>';
  }

  // Mounted external sources list
  var mountedListHtml = "";
  if (sources.length === 0) {
    mountedListHtml = '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:4px 0">' +
      (ext.loading ? '正在同步已接入的本机知识源…' : '暂未接入外部知识源。点右上「扫描本机知识」可一键发现电脑上的知识库、AI 技能与规则目录，或点「添加知识文件夹」手动接入。') +
    '</div>';
  } else {
    mountedListHtml = '<div class="timeline-list">' + sources.map(function (src) {
      var sid = String(src.id || "");
      var enabled = src.enabled !== false;
      var busy = ext.busyId === sid;
      var isExpanded = Boolean(ext.expandedFiles && ext.expandedFiles[sid]);
      var filesLoading = Boolean(ext.expandedLoading && ext.expandedLoading[sid]);
      var overlaps = Array.isArray(src.possibleOverlap) ? src.possibleOverlap : [];
      var filesBoxHtml = "";
      if (filesLoading) {
        filesBoxHtml = '<div style="margin-top:6px;padding:8px 10px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);font-size:12px;color:var(--exo-ink-tertiary)">正在读取文档列表…</div>';
      } else if (isExpanded) {
        var fList = Array.isArray(ext.expandedFiles[sid]) ? ext.expandedFiles[sid] : [];
        filesBoxHtml = '<div style="margin-top:6px;padding:8px 10px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);display:flex;flex-direction:column;gap:4px;max-height:220px;overflow:auto">' +
          (fList.length > 0
            ? fList.slice(0, 80).map(function (f) {
                return '<button type="button" class="btn-mini" style="justify-content:space-between;text-align:left;width:100%" data-open-ext-doc="' + escapeHtml(f.virtualPath) + '" data-ext-source-label="' + escapeHtml(src.label || sid) + '" data-ext-doc-title="' + escapeHtml(f.title || f.relPath) + '">' +
                  '<span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + escapeHtml(f.title || f.relPath) + '</span>' +
                  '<span class="exo-mono" style="font-size:11px;color:var(--exo-ink-tertiary);flex-shrink:0">' + escapeHtml(f.relPath) + '</span>' +
                '</button>';
              }).join("")
            : '<div style="font-size:12px;color:var(--exo-ink-tertiary)">该文件夹下暂无可索引的 Markdown 文档。</div>') +
        '</div>';
      }
      return '<div style="display:flex;flex-direction:column">' +
        '<div class="timeline-row" style="' + (enabled ? '' : 'opacity:0.65') + '">' +
          '<div class="timeline-info">' +
            '<div class="timeline-title">' +
              escapeHtml(src.label || sid) +
              ' <span class="pill-chip">' + escapeHtml(formatExtKindShortLabel(src.kind, src.kindShortLabel)) + '</span>' +
              ' <span class="pill-chip exo-num ' + (enabled ? 'ok' : '') + '">' + (enabled ? (Number(src.fileCount || 0) + ' 份文档') : '已停用') + '</span>' +
              (src.exists === false ? ' <span class="pill-chip alert">文件夹不存在</span>' : '') +
              (overlaps.length > 0 ? ' <span class="pill-chip amber" title="' + escapeHtml(overlaps[0].note || "") + '">已有相近记忆</span>' : '') +
            '</div>' +
            '<div class="timeline-meta" title="' + escapeHtml(src.path || "") + '">' +
              escapeHtml(compactDisplayPath(src.path || "")) + ' · 只读接入' +
            '</div>' +
          '</div>' +
          '<div class="timeline-actions">' +
            '<button type="button" class="btn-mini ' + (enabled ? 'ok' : '') + '" data-ext-toggle-enable="' + escapeHtml(sid) + '" data-ext-next-enabled="' + (enabled ? '0' : '1') + '"' + (busy ? ' disabled' : '') + '>' + (enabled ? '已启用' : '已停用') + '</button>' +
            '<button type="button" class="btn-mini" data-ext-toggle-files="' + escapeHtml(sid) + '"' + (busy || !enabled ? ' disabled' : '') + '>' + (isExpanded ? '收起文档' : '查看文档') + '</button>' +
            '<button type="button" class="btn-mini" data-ext-remove="' + escapeHtml(sid) + '" data-ext-remove-label="' + escapeHtml(src.label || sid) + '" title="仅移出搜索索引，不会删除原文件"' + (busy ? ' disabled' : '') + '>移除接入</button>' +
          '</div>' +
        '</div>' +
        filesBoxHtml +
      '</div>';
    }).join("") + '</div>';
  }

  // External hits returned by Enter-key search in #memSearch
  var extHits = Array.isArray(ext.searchHits) ? ext.searchHits : [];
  var extHitsHtml = extHits.length > 0
    ? '<div style="border-top:1px solid var(--exo-border-hairline);padding-top:10px;display:flex;flex-direction:column;gap:8px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px">' +
          '<span style="font-size:12.5px;font-weight:560;color:var(--exo-ink-primary)">在已接入知识源中找到 ' + extHits.length + ' 条匹配</span>' +
          '<button type="button" class="btn-mini" data-ext-clear-hits="1">清除</button>' +
        '</div>' +
        '<div class="mem-smart-list">' + extHits.slice(0, 8).map(function (h) {
          var sLabel = h.sourceLabel || h.sourceId || "本机知识源";
          var hTitle = sanitizePlainCopy(String(h.headingPath || h.path || "外部文档"));
          var hSnip = sanitizePlainCopy(String(h.snippet || ""));
          return '<div class="mem-smart-item" data-open-ext-doc="' + escapeHtml(h.path || "") + '" data-ext-line-start="' + escapeHtml(String(h.lineStart || 1)) + '" data-ext-source-label="' + escapeHtml(sLabel) + '" data-ext-doc-title="' + escapeHtml(hTitle) + '">' +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
              '<strong style="font-size:12.5px;color:var(--exo-ink-primary)">' + escapeHtml(hTitle) + '</strong>' +
              '<span class="pill-chip ok">来自：' + escapeHtml(sLabel) + ' · 只读</span>' +
            '</div>' +
            (hSnip ? '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(hSnip) + '</div>' : '') +
            '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:11px;color:var(--exo-ink-tertiary)">' +
              '<span class="exo-mono">' + escapeHtml(h.path || "") + (h.lineStart ? (" #" + h.lineStart) : "") + '</span>' +
              '<span>点开只读预览</span>' +
            '</div>' +
          '</div>';
        }).join("") + '</div>' +
      '</div>'
    : '';

  var readerHtml = renderExternalDocReaderCardHtml(ext.reader);

  return '<div id="memUnifiedKnowledgeHub" style="grid-column:1/-1;display:flex;flex-direction:column;gap:10px">' +
    '<div class="panel-card" style="box-shadow:none">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<div style="min-width:0">' +
          '<div style="font-size:13.5px;font-weight:580;color:var(--exo-ink-primary)">' + escapeHtml(summaryLine) + '</div>' +
          '<div style="font-size:12px;color:var(--exo-ink-tertiary);margin-top:2px">' + escapeHtml(ownBreakdown) + '</div>' +
        '</div>' +
        '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini primary" id="memScanSourcesBtn" data-ext-discover="1"' + (ext.discovering ? ' disabled' : '') + '>' + (ext.discovering ? '正在扫描本机…' : '扫描本机知识') + '</button>' +
          '<button type="button" class="btn-mini" id="memAddSourceBtn" data-ext-toggle-add="1">' + (ext.addFormOpen ? '收起添加表单' : '添加知识文件夹') + '</button>' +
        '</div>' +
      '</div>' +
      addFormHtml +
      discHtml +
      '<div style="border-top:1px solid var(--exo-border-hairline);padding-top:8px;display:flex;flex-direction:column;gap:6px">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
          '<span style="font-size:12.5px;font-weight:560;color:var(--exo-ink-primary)">已接入的本机知识源</span>' +
          '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">移除接入仅移出搜索索引，不会删除原文件</span>' +
        '</div>' +
        mountedListHtml +
      '</div>' +
      extHitsHtml +
      readerHtml +
    '</div>' +
  '</div>';
}

/* ===== Playbooks & Roles Cards Management (Shared State & Strict T-0088 Contract with 55/80) ===== */
var PLAYBOOK_SAMPLE_TEMPLATES = {
  experiment_review: {
    kind: "playbook",
    title: "科研实验复盘情景卡",
    summary: "每次完成谱图处理、合成筛选或脚本跑数后，按固定顺序核对原始数据、异常现象与下一轮方案。",
    appliesTo: ["核磁与谱图", "论文写作"],
    body: [
      "# 科研实验复盘流程",
      "",
      "1. 原始证据核对：先核对原始记录、关键峰值/收率/误差范围与对照条件，不跳过异常数据。",
      "2. 现象与归因：把已实测确认的事实与推测原因分开写，避免把猜想当结论。",
      "3. 复现要点：记录可直接复用的参数、试剂批次、温度时间与软件版本。",
      "4. 下一步验证：给出 1-2 个最小成本的对照实验或验证动作。"
    ].join("\n")
  },
  strict_reviewer: {
    kind: "role",
    title: "严格独立审稿角色卡",
    summary: "以独立同行审稿人视角逐条挑刺：查逻辑断层、证据缺口、边界条件与过度外推。",
    appliesTo: ["论文写作", "外骨骼与手机开发"],
    body: [
      "# 角色设定：严格独立审稿人",
      "",
      "- 先看结论是否有直接一手数据或实测记录支撑，禁止用模糊印象替代证据。",
      "- 明确区分「必须修的硬伤」「建议补充的对照」「表述不清的细节」三档意见。",
      "- 对每条问题给出具体位置、问题原因与可落地的修改建议，不写空泛客套话。"
    ].join("\n")
  }
};

function ensurePlaybooksViewState() {
  if (typeof ensurePlaybookFallbackState === "function") ensurePlaybookFallbackState();
  else if (typeof ensurePlaybookState === "function") ensurePlaybookState();
  if (!Array.isArray(state.playbooks)) state.playbooks = [];
  if (typeof state.playbooksLoaded !== "boolean") state.playbooksLoaded = false;
  if (typeof state.playbooksLoading !== "boolean") state.playbooksLoading = false;
  if (typeof state.playbooksApiUnavailable !== "boolean") state.playbooksApiUnavailable = false;
  if (!state.playbookFilter) state.playbookFilter = "all";
  if (typeof state.playbookFormOpen !== "boolean") state.playbookFormOpen = false;
  if (typeof state.playbookEditingPath !== "string") state.playbookEditingPath = "";
  if (typeof state.playbookEditingVersion !== "string") state.playbookEditingVersion = "";
  if (typeof state.playbookSaving !== "boolean") state.playbookSaving = false;
  if (typeof state.playbookDeletingPath !== "string") state.playbookDeletingPath = "";
  if (typeof state.playbookFormError !== "string") state.playbookFormError = "";
  if (!state.playbookBodyByPath || typeof state.playbookBodyByPath !== "object") state.playbookBodyByPath = {};
  if (!state.playbookDraft || typeof state.playbookDraft !== "object") {
    state.playbookDraft = { kind: "playbook", title: "", summary: "", appliesToText: "", body: "" };
  }
}

function handlePlaybookAction(action, targetEl) {
  ensurePlaybooksViewState();
  var act = String(action || "").trim().toLowerCase();
  var getAttr = function (k) {
    return (targetEl && typeof targetEl.getAttribute === "function") ? (targetEl.getAttribute(k) || "") : "";
  };
  var pbPath = getAttr("data-playbook-path") || getAttr("data-playbook-peek") || getAttr("data-playbook-edit") || getAttr("data-playbook-delete") || getAttr("data-playbook-copy") || "";
  var pbVer = getAttr("data-playbook-version") || "";
  var pbTitle = getAttr("data-playbook-title") || "";

  if (act === "filter" || act === "tab") {
    var rawF = String(getAttr("data-playbook-filter") || getAttr("data-pb-filter") || "all").trim().toLowerCase();
    state.playbookFilter = (rawF === "role") ? "role" : ((rawF === "playbook" || rawF === "scenario") ? "playbook" : "all");
    renderMemoryStage();
    return;
  }
  if (act === "new" || act === "create" || act === "toggle_form" || act === "open_form") {
    if (state.playbookFormOpen && !state.playbookEditingPath) {
      state.playbookFormOpen = false;
      state.playbookFormError = "";
      renderMemoryStage();
    } else {
      state.playbookFormOpen = true;
      state.playbookEditingPath = "";
      state.playbookEditingVersion = "";
      state.playbookFormError = "";
      state.playbookDraft = {
        kind: state.playbookFilter === "role" ? "role" : "playbook",
        title: "",
        summary: "",
        appliesToText: "",
        body: ""
      };
      renderMemoryStage();
    }
    return;
  }
  if (act === "cancel" || act === "close" || act === "cancel_form") {
    state.playbookFormOpen = false;
    state.playbookEditingPath = "";
    state.playbookEditingVersion = "";
    state.playbookFormError = "";
    renderMemoryStage();
    return;
  }
  if (act === "submit" || act === "save" || act === "submit_form") {
    if (typeof submitPlaybookFormViaContract === "function") submitPlaybookFormViaContract(targetEl);
    return;
  }
  if (act === "view" || act === "peek") {
    if (pbPath && typeof openPlaybookPeekSafely === "function") openPlaybookPeekSafely(pbPath, targetEl);
    return;
  }
  if (act === "edit") {
    if (state.peekMode === "playbook" && typeof closeSidePeek === "function") closeSidePeek({ skipFocusRestore: true });
    if (pbPath && typeof startEditPlaybookByPath === "function") startEditPlaybookByPath(pbPath, pbVer);
    return;
  }
  if (act === "delete" || act === "remove") {
    if (pbPath && typeof deletePlaybookByPath === "function") deletePlaybookByPath(pbPath, pbVer, pbTitle);
    return;
  }
  if (act === "copy" || act === "copy_ai") {
    if (typeof copyPlaybookByPath === "function") copyPlaybookByPath(pbPath, "");
    return;
  }
  if (act === "sample" || act === "create_sample" || act === "preset") {
    var presetKey = getAttr("data-playbook-preset") || getAttr("data-pb-sample") || "playbook";
    if (typeof applyPlaybookPreset === "function") applyPlaybookPreset(presetKey, targetEl);
  }
}

function fetchAndRenderPlaybooks(force) {
  ensurePlaybooksViewState();
  if (state.playbooksLoading) return Promise.resolve({ ok: false, busy: true });
  if (!force && state.playbooksLoaded && !state.playbooksApiUnavailable) {
    return Promise.resolve({ ok: true, items: state.playbooks });
  }
  state.playbooksLoading = true;
  state.playbooksLastAttemptAt = Date.now();
  return fetchJson("/api/exoskeleton/memory/playbooks", { method: "GET" }).then(function (res) {
    state.playbooksLoading = false;
    if (res && res.status === 404) {
      state.playbooksApiUnavailable = true;
      state.playbooksLoaded = true;
    } else if (res && res.ok && res.data && res.data.ok !== false) {
      state.playbooksApiUnavailable = false;
      state.playbooksLoaded = true;
      state.playbooksLastFetchedAt = Date.now();
      var rawItems = Array.isArray(res.data.items)
        ? res.data.items
        : (Array.isArray(res.data.playbooks) ? res.data.playbooks : []);
      state.playbooks = typeof normalizePlaybookRecord === "function"
        ? rawItems.map(normalizePlaybookRecord).filter(Boolean)
        : rawItems;
      state.playbooksBlindReview = Boolean(res.data.blindReview);
    }
    if (state.activeView === "memory") renderMemoryStage();
    if (state.peekMode === "playbook") renderSidePeek();
    return res;
  });
}

function getEffectivePlaybookItemsForView() {
  ensurePlaybooksViewState();
  if (!state.playbooksApiUnavailable && state.playbooksLoaded && Array.isArray(state.playbooks)) {
    return state.playbooks;
  }
  if (typeof getAllPlaybookItems === "function" && !state.playbooksApiUnavailable) {
    return getAllPlaybookItems();
  }
  var out = [];
  var mems = Array.isArray(state.memories) ? state.memories : [];
  for (var i = 0; i < mems.length; i += 1) {
    var m = mems[i];
    if (!m || m.stale) continue;
    var src = String(m.source || m.id || "").trim();
    var low = src.toLowerCase();
    if (low.indexOf("playbooks/") < 0 && m.rawCategory !== "playbook") continue;
    out.push({
      id: src,
      path: src,
      kind: (low.indexOf("role") >= 0 || String(m.title || "").indexOf("角色") >= 0) ? "role" : "playbook",
      title: String(m.title || m.label || "情景卡"),
      summary: String(m.text || "").slice(0, 140),
      appliesTo: [],
      updatedAt: String(m.updatedAt || ""),
      version: "",
      body: String(m.text || ""),
      fromMemoryFallback: true
    });
  }
  return out;
}

function renderPlaybooksSectionHtml(blindActive, queryText) {
  ensurePlaybooksViewState();
  if (blindActive || state.playbooksBlindReview) {
    return '<section class="playbook-hub mem-cabin" id="playbooksSection" style="grid-column:1/-1;padding:10px 14px">' +
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
        '<span style="font-size:12.5px;color:var(--exo-ink-secondary)">情景卡与角色卡 · 独立复查模式下已暂时隐藏，避免历史套路干扰独立判断。</span>' +
      '</div>' +
    '</section>';
  }

  var allItems = getEffectivePlaybookItemsForView();
  var q = String(queryText || "").trim().toLowerCase();
  var activeFilter = state.playbookFilter === "playbook" || state.playbookFilter === "role" ? state.playbookFilter : "all";
  var pbCount = 0;
  var roleCount = 0;
  for (var ci = 0; ci < allItems.length; ci += 1) {
    if (!allItems[ci]) continue;
    if (allItems[ci].kind === "role") roleCount += 1;
    else pbCount += 1;
  }
  var filtered = allItems.filter(function (it) {
    if (!it) return false;
    var k = it.kind === "role" ? "role" : "playbook";
    if (activeFilter !== "all" && k !== activeFilter) return false;
    if (q) {
      var hay = [it.title, it.summary, Array.isArray(it.appliesTo) ? it.appliesTo.join(" ") : "", it.path].join(" ").toLowerCase();
      if (hay.indexOf(q) < 0) return false;
    }
    return true;
  });

  var activePeekPbPath = state.peekMode === "playbook" ? String(state.peekPlaybookId || state.peekPlaybookPath || "") : "";

  var formHtml = "";
  if (state.playbookFormOpen) {
    var d = state.playbookDraft || { kind: "playbook", title: "", summary: "", appliesToText: "", body: "" };
    var activeScopes = parsePrefScopeList(d.appliesToText || "");
    var isAllScopes = activeScopes.length === 0;
    var scopeChipsHtml = PREF_SCOPE_PRESETS.map(function (preset) {
      var isOn = preset === "全部项目"
        ? isAllScopes
        : activeScopes.some(function (s) { return s.toLowerCase() === preset.toLowerCase(); });
      return '<button type="button" class="pref-scope-chip' + (isOn ? ' is-active' : '') + '" data-pb-scope-chip="' + escapeHtml(preset) + '">' + escapeHtml(preset) + '</button>';
    }).join("");
    var isRoleDraft = d.kind === "role";
    formHtml =
      '<div class="playbook-form" id="playbookFormBox" data-playbook-form="1">' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<strong style="font-size:13px;color:var(--exo-ink-primary)">' + (state.playbookEditingPath ? '编辑情景 / 角色卡' : '新建情景 / 角色卡') + '</strong>' +
          '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
            '<select class="exo-select" id="playbookKindSelect" data-playbook-field="kind" aria-label="选择卡片类型" style="height:28px;font-size:12px">' +
              '<option value="playbook"' + (!isRoleDraft ? ' selected' : '') + '>情景卡（流程步骤）</option>' +
              '<option value="role"' + (isRoleDraft ? ' selected' : '') + '>角色卡（身份视角）</option>' +
            '</select>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap">' +
          '<input type="text" class="exo-input" id="playbookTitleInput" data-playbook-field="title" style="flex:1 1 220px" value="' + escapeHtml(d.title || "") + '" placeholder="卡片标题（单行），例如：核磁谱图核对流程" autocomplete="off" />' +
          '<input type="text" class="exo-input" id="playbookSummaryInput" data-playbook-field="summary" style="flex:1 1 240px" value="' + escapeHtml(d.summary || "") + '" placeholder="一句话简介（选填）" autocomplete="off" />' +
        '</div>' +
        '<div style="display:flex;flex-direction:column;gap:5px">' +
          '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">适用范围（点击芯片快速勾选，或自定义逗号分隔）</span>' +
          '<div class="scope-preset-row">' + scopeChipsHtml + '</div>' +
          '<input type="text" class="exo-input" id="playbookAppliesToInput" data-playbook-field="appliesTo" style="height:28px;font-size:12px" value="' + escapeHtml(d.appliesToText || "") + '" placeholder="留空表示适用全部项目，或输入如：核磁与谱图, 论文写作" autocomplete="off" />' +
        '</div>' +
        '<textarea class="exo-textarea" id="playbookBodyInput" data-playbook-field="body" rows="5" placeholder="写下可复用的流程步骤、检查清单或角色规则（纯文本 Markdown）…">' + escapeHtml(d.body || "") + '</textarea>' +
        '<div id="playbookFormError" data-playbook-error="1" role="alert" class="' + (state.playbookFormError ? '' : 'hidden') + '" style="font-size:12px;color:var(--exo-amber);line-height:1.45">' + escapeHtml(state.playbookFormError || "") + '</div>' +
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">' +
          '<span style="font-size:11.5px;color:var(--exo-ink-tertiary)">以纯文本 Markdown 保存在本机，切换任意 AI 软件都可复用。</span>' +
          '<div style="display:inline-flex;gap:6px">' +
            '<button type="button" class="btn-mini primary" data-playbook-submit="1" data-playbook-action="submit"' + (state.playbookSaving ? ' disabled' : '') + '>' + (state.playbookSaving ? '保存中…' : (state.playbookEditingPath ? '保存修改' : '保存卡片')) + '</button>' +
            '<button type="button" class="btn-mini" data-playbook-toggle-form="cancel" data-playbook-action="cancel"' + (state.playbookSaving ? ' disabled' : '') + '>取消</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  var bodyContentHtml = "";
  if (filtered.length > 0) {
    bodyContentHtml = '<div class="playbook-grid">' + filtered.map(function (it) {
      var pPath = String(it.path || "");
      var pVer = String(it.version || "");
      var pTitle = String(it.title || pPath);
      var isRole = it.kind === "role";
      var isReadOnly = Boolean(it.fromMemoryFallback || state.playbooksApiUnavailable);
      var isDeleting = state.playbookDeletingPath === pPath;
      var isPeeking = Boolean(activePeekPbPath && activePeekPbPath === pPath);
      var scopes = Array.isArray(it.appliesTo) && it.appliesTo.length > 0 ? it.appliesTo.join(" · ") : "全部项目";
      var desc = sanitizePlainCopy(String(it.summary || "").trim() || "点开查看完整步骤与正文。");
      var metaAttrs = ' data-playbook-path="' + escapeHtml(pPath) + '" data-playbook-version="' + escapeHtml(pVer) + '" data-playbook-title="' + escapeHtml(pTitle) + '"';
      return '<article class="playbook-card' + (isPeeking ? ' is-active' : '') + '"' + metaAttrs + '>' +
        '<div class="playbook-card-head">' +
          '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0">' +
            '<span class="pill-chip ' + (isRole ? 'host' : 'teal') + '">' + (isRole ? '角色卡' : '情景卡') + '</span>' +
            '<div class="playbook-card-title">' + escapeHtml(pTitle) + '</div>' +
          '</div>' +
          (it.updatedAt ? '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary);flex-shrink:0">' + escapeHtml(formatTime(it.updatedAt)) + '</span>' : '') +
        '</div>' +
        '<div class="playbook-card-desc">' + escapeHtml(desc) + '</div>' +
        '<div class="playbook-card-meta">' +
          '<span>适用：' + escapeHtml(scopes) + '</span>' +
          (isReadOnly ? '<span class="pill-chip">只读</span>' : '') +
        '</div>' +
        '<div class="playbook-card-actions">' +
          '<button type="button" class="btn-mini" aria-label="查看全文：' + escapeHtml(pTitle) + '" data-playbook-peek="' + escapeHtml(pPath) + '" data-playbook-action="view"' + metaAttrs + '>查看全文</button>' +
          '<button type="button" class="btn-mini" aria-label="复制给 AI：' + escapeHtml(pTitle) + '" data-playbook-copy="' + escapeHtml(pPath) + '" data-playbook-action="copy"' + metaAttrs + '>复制给 AI</button>' +
          (!isReadOnly ? '<button type="button" class="btn-mini" aria-label="编辑：' + escapeHtml(pTitle) + '" data-playbook-edit="' + escapeHtml(pPath) + '" data-playbook-action="edit"' + metaAttrs + '>编辑</button>' : '') +
          (!isReadOnly ? '<button type="button" class="btn-mini" aria-label="删除：' + escapeHtml(pTitle) + '" data-playbook-delete="' + escapeHtml(pPath) + '" data-playbook-action="delete"' + metaAttrs + (isDeleting ? ' disabled' : '') + '>' + (isDeleting ? '删除中…' : '删除') + '</button>' : '') +
        '</div>' +
      '</article>';
    }).join("") + '</div>';
  } else if (allItems.length === 0) {
    var expTpl = PLAYBOOK_SAMPLE_TEMPLATES.experiment_review;
    var revTpl = PLAYBOOK_SAMPLE_TEMPLATES.strict_reviewer;
    bodyContentHtml =
      '<div style="padding:14px 16px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px dashed var(--exo-border-subtle);display:flex;flex-direction:column;gap:9px">' +
        '<div style="font-size:13px;font-weight:560;color:var(--exo-ink-primary)">还没有保存情景卡或角色卡</div>' +
        '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.58">把常用的工作流程（情景卡）或审稿/助手身份（角色卡）沉淀在本机纯文本里，下次切换任何 AI 都能一键复用，不再重复交代。可以先从下面 2 个实用示例一键起步：</div>' +
        '<div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini primary" data-playbook-preset="playbook" data-playbook-action="sample" data-preset-kind="' + escapeHtml(expTpl.kind) + '" data-preset-title="' + escapeHtml(expTpl.title) + '" data-preset-summary="' + escapeHtml(expTpl.summary) + '" data-preset-applies-to="' + escapeHtml(expTpl.appliesTo.join(", ")) + '" data-preset-body="' + escapeHtml(expTpl.body) + '">+ 科研实验复盘情景卡</button>' +
          '<button type="button" class="btn-mini" data-playbook-preset="role" data-playbook-action="sample" data-preset-kind="' + escapeHtml(revTpl.kind) + '" data-preset-title="' + escapeHtml(revTpl.title) + '" data-preset-summary="' + escapeHtml(revTpl.summary) + '" data-preset-applies-to="' + escapeHtml(revTpl.appliesTo.join(", ")) + '" data-preset-body="' + escapeHtml(revTpl.body) + '">+ 严格独立审稿角色卡</button>' +
        '</div>' +
      '</div>';
  } else {
    bodyContentHtml = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary);padding:4px 0">当前筛选或搜索下没有匹配的情景卡 / 角色卡。</div>';
  }

  return '<section class="playbook-hub mem-cabin" id="playbooksSection" style="grid-column:1/-1">' +
    '<div class="playbook-hub-head">' +
      '<div style="display:flex;flex-direction:column;gap:3px;min-width:0">' +
        '<div style="display:inline-flex;align-items:center;gap:7px;flex-wrap:wrap">' +
          '<span style="font-size:13.5px;font-weight:580;color:var(--exo-ink-primary)">情景卡与角色卡</span>' +
          '<span class="pill-chip exo-num">' + allItems.length + ' 张</span>' +
          (state.playbooksApiUnavailable ? '<span class="pill-chip">本地兼容只读</span>' : '') +
        '</div>' +
        '<div class="mem-cabin-desc">存具体任务的固定做法、例会步骤、检查清单与可复用 AI 角色</div>' +
      '</div>' +
      '<div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<div style="display:inline-flex;align-items:center;gap:4px" role="tablist" aria-label="按类型筛选卡片">' +
          '<button type="button" class="filter-chip exo-num' + (activeFilter === "all" ? ' active' : '') + '" role="tab" aria-selected="' + (activeFilter === "all" ? 'true' : 'false') + '" data-playbook-filter="all" data-playbook-action="filter">全部 ' + allItems.length + '</button>' +
          '<button type="button" class="filter-chip exo-num' + (activeFilter === "playbook" ? ' active' : '') + '" role="tab" aria-selected="' + (activeFilter === "playbook" ? 'true' : 'false') + '" data-playbook-filter="playbook" data-playbook-action="filter">情景卡 ' + pbCount + '</button>' +
          '<button type="button" class="filter-chip exo-num' + (activeFilter === "role" ? ' active' : '') + '" role="tab" aria-selected="' + (activeFilter === "role" ? 'true' : 'false') + '" data-playbook-filter="role" data-playbook-action="filter">角色卡 ' + roleCount + '</button>' +
        '</div>' +
        '<button type="button" class="btn-mini primary" data-playbook-toggle-form="toggle" data-playbook-action="new">' + (state.playbookFormOpen && !state.playbookEditingPath ? '收起表单' : '+ 新建情景 / 角色卡') + '</button>' +
      '</div>' +
    '</div>' +
    formHtml +
    bodyContentHtml +
  '</section>';
}

function bindPlaybooksInlineFormEvents() {
  ensurePlaybooksViewState();
  var formBox = $("playbookFormBox");
  if (!formBox || typeof formBox.querySelectorAll !== "function") return;
  var scopeBtns = formBox.querySelectorAll("[data-pb-scope-chip]");
  for (var i = 0; i < scopeBtns.length; i += 1) {
    (function (btn) {
      btn.onclick = function () {
        var preset = btn.getAttribute("data-pb-scope-chip") || "";
        var curList = parsePrefScopeList((state.playbookDraft && state.playbookDraft.appliesToText) || "");
        if (preset === "全部项目") {
          curList = [];
        } else if (preset) {
          var idx = curList.findIndex(function (s) { return s.toLowerCase() === preset.toLowerCase(); });
          if (idx >= 0) curList.splice(idx, 1);
          else curList.push(preset);
        }
        state.playbookDraft.appliesToText = curList.join(", ");
        var inp = $("playbookAppliesToInput");
        if (inp) inp.value = state.playbookDraft.appliesToText;
        renderMemoryStage();
      };
    })(scopeBtns[i]);
  }
}

function renderMemoryStage() {
  var box = $("memCompartments");
  var propBox = $("memProposalsBanner");
  var smartBox = $("memSmartSearchResults");
  var totalBadge = $("memTotalBadge");
  if (!box) return;

  if (typeof ensureExtSourcesState === "function") {
    var extInit = ensureExtSourcesState();
    if (!extInit.loaded && !extInit.loading && typeof refreshExternalKnowledgeSources === "function") {
      refreshExternalKnowledgeSources();
    }
  }
  ensurePlaybooksViewState();
  var blindForLoad = Boolean(state.blindReview && state.blindReview.enabled);
  var retryUnavailable = state.playbooksApiUnavailable && (Date.now() - Number(state.playbooksLastAttemptAt || 0) > 5000);
  if (!blindForLoad && !state.playbooksLoading && (!state.playbooksLoaded || retryUnavailable)) {
    fetchAndRenderPlaybooks(true);
  }
  // Demote top 「记一条长期偏好」 button from primary to neutral so Playbooks/Roles vs Preferences purpose is unmistakable
  var addPrefBtn = $("addPrefToggleBtn");
  if (addPrefBtn) {
    if (addPrefBtn.classList) addPrefBtn.classList.remove("primary");
    if (typeof addPrefBtn.setAttribute === "function") {
      addPrefBtn.setAttribute("title", "存跨项目通用原则、语气风格与禁止事项");
    }
  }
  // Unify Memory page header copy to 「知识与记忆」
  var memViewEl = $("viewMemory");
  if (memViewEl) {
    if (typeof memViewEl.setAttribute === "function") memViewEl.setAttribute("aria-label", "知识与记忆");
    if (typeof memViewEl.querySelectorAll === "function") {
      var memHeadingSpans = memViewEl.querySelectorAll(".section-title > span:not(.pill-chip)");
      for (var mh = 0; mh < memHeadingSpans.length; mh += 1) {
        if (memHeadingSpans[mh] && String(memHeadingSpans[mh].textContent || "").trim() === "记忆与偏好") {
          memHeadingSpans[mh].textContent = "知识与记忆";
        }
      }
    }
  }

  var q = ($("memSearch") ? $("memSearch").value : "").trim().toLowerCase();
  var cat = state.memFilter || "all";

  var smartHtml = renderSmartSearchResultsHtml();
  if (smartBox) {
    if (smartHtml) {
      smartBox.classList.remove("hidden");
      smartBox.innerHTML = smartHtml;
    } else {
      smartBox.classList.add("hidden");
      smartBox.innerHTML = "";
    }
  }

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
            '<div class="decision-title-group"><span class="pill-chip amber">待确认核心记忆提案</span><span class="decision-title">' + escapeHtml(p.title || "核心偏好变更提议") + '</span></div>' +
          '</div>' +
          '<div class="decision-facts"><div>' + escapeHtml(p.reason || "提议更新受保护的核心偏好，请人工核准。") + '</div></div>' +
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
  var shownPlaybookPathSet = {};
  var allPlaybookItems = getEffectivePlaybookItemsForView();
  for (var pdi = 0; pdi < allPlaybookItems.length; pdi += 1) {
    var pdp = String((allPlaybookItems[pdi] && allPlaybookItems[pdi].path) || "").replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (pdp) shownPlaybookPathSet[pdp] = true;
  }
  function isShownPlaybookMemory(m) {
    if (!m) return false;
    var src = String(m.source || m.path || m.id || "").replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (!src) return false;
    if (shownPlaybookPathSet[src]) return true;
    if (src.indexOf("playbooks/") === 0 || src.indexOf("cortex/playbooks/") === 0) return true;
    return false;
  }

  var workItems = allMems.filter(function (m) {
    if (isShownPlaybookMemory(m)) return false;
    return !m.protected && (m.category === "habit" || m.category === "work") && matchesFilter(m.title + " " + m.text, m.stale, m.category);
  });

  // Compartment 3: Domain Knowledge & Ephemeral Items (cortex/domains/*.md -> 领域知识; tape/ephemeral -> 临时记录)
  var domainItems = allMems.filter(function (m) {
    if (isShownPlaybookMemory(m)) return false;
    return !m.protected && m.category === "project" && matchesFilter(m.title + " " + m.text, m.stale, "project");
  });

  var blindActive = Boolean(state.blindReview && state.blindReview.enabled);
  var visiblePlaybooksCount = 0;
  var totalPlaybooksCount = blindActive ? 0 : allPlaybookItems.length;
  if (!blindActive && cat !== "obsolete") {
    var pbFilter = state.playbookFilter === "playbook" || state.playbookFilter === "role" ? state.playbookFilter : "all";
    for (var vp = 0; vp < allPlaybookItems.length; vp += 1) {
      var pbIt = allPlaybookItems[vp];
      if (!pbIt) continue;
      var pbK = pbIt.kind === "role" ? "role" : "playbook";
      if (pbFilter !== "all" && pbK !== pbFilter) continue;
      if (q) {
        var pbHay = [pbIt.title, pbIt.summary, Array.isArray(pbIt.appliesTo) ? pbIt.appliesTo.join(" ") : "", pbIt.path].join(" ").toLowerCase();
        if (pbHay.indexOf(q) < 0) continue;
      }
      visiblePlaybooksCount += 1;
    }
  }

  var baseMemoryTotal = allMems.filter(function (m) { return m && !m.stale && !isShownPlaybookMemory(m); }).length +
    allPrefs.filter(function (p) { return p && p.revoked !== true && p.active !== false; }).length +
    totalPlaybooksCount;
  var shownOwnEntries = canonItems.length + prefEntries.length + workItems.length + domainItems.length + (cat === "all" ? visiblePlaybooksCount : 0);
  if (totalBadge) {
    if (q || cat !== "all") {
      totalBadge.textContent = "匹配 " + shownOwnEntries + " 条 / 共 " + baseMemoryTotal + " 条";
    } else {
      totalBadge.textContent = shownOwnEntries + " 条";
    }
    var detailParts = [
      "核心偏好 " + canonItems.length,
      "长期习惯与偏好 " + (prefEntries.length + workItems.length),
      "领域知识 " + domainItems.length
    ];
    if (!blindActive) detailParts.push("情景与角色卡 " + visiblePlaybooksCount);
    totalBadge.title = detailParts.join(" · ");
  }

  var lockSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>';
  var prefSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>';
  var domainSvg = '<svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H19v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M8 7h7M8 11h7"/></svg>';

  var canonHtml =
    '<section class="mem-cabin">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + lockSvg + '<span>核心偏好</span></div>' +
        '<div style="display:inline-flex;align-items:center;gap:5px">' +
          '<span class="pill-chip exo-num">' + canonItems.length + ' 条</span>' +
          '<span class="pill-chip">只读保护</span>' +
        '</div>' +
      '</div>' +
      '<div class="mem-cabin-desc">跨项目长期有效的核心原则与偏好，任何 AI 不得未经允许擅自修改。</div>' +
      (canonItems.length > 0
        ? canonItems.map(function (m) {
            return '<div class="mem-entry" data-open-mem-peek="' + escapeHtml(m.id) + '">' +
              '<div class="mem-entry-text">' + escapeHtml(m.text) + '</div>' +
              '<div class="mem-entry-foot"><span>' + escapeHtml(m.label) + '</span><span>点开看原文</span></div>' +
            '</div>';
          }).join("")
        : '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 0">暂无匹配的核心偏好条目。</div>') +
    '</section>';

  var longHtml =
    '<section class="mem-cabin">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + prefSvg + '<span>长期习惯与偏好</span></div>' +
        '<span class="pill-chip ok">' + (prefEntries.length + workItems.length) + ' 条</span>' +
      '</div>' +
      '<div class="mem-cabin-desc">存跨项目通用原则、语气风格与禁止事项；可随时修改适用范围、暂停或撤回。</div>' +
      prefEntries.map(function (p) {
        var pid = String(p.id || "");
        var paused = p.paused === true;
        var busy = state.prefBusyId === pid || state.savingPrefScopeId === pid;
        var isEditingScope = Boolean(pid && state.editingPrefScopeId === pid);
        var bodyText = Array.isArray(p.rules) && p.rules.length > 0 ? p.rules.join("；") : (p.summary || p.rule || p.text || p.title || "未命名偏好");
        var scopeLabel = formatMemoryScopeLabel(p);
        var showTitle = shouldShowPrefTitle(p.title, bodyText);
        var scopeEditorHtml = "";
        if (isEditingScope) {
          var draftVal = typeof state.editingPrefScopeDraft === "string" ? state.editingPrefScopeDraft : "";
          var activeSpecs = parsePrefScopeList(draftVal);
          var isAllSelected = activeSpecs.length === 0;
          var chipsHtml = PREF_SCOPE_PRESETS.map(function (preset) {
            var isPresetActive = preset === "全部项目"
              ? isAllSelected
              : activeSpecs.some(function (s) { return s.toLowerCase() === preset.toLowerCase(); });
            return '<button type="button" class="pref-scope-chip' + (isPresetActive ? ' is-active' : '') + '" data-pref-scope-chip="' + escapeHtml(preset) + '" data-pref-scope-id="' + escapeHtml(pid) + '">' + escapeHtml(preset) + '</button>';
          }).join("");
          scopeEditorHtml =
            '<div class="pref-scope-editor" data-pref-scope-editor="' + escapeHtml(pid) + '">' +
              '<div class="pref-scope-chips">' + chipsHtml + '</div>' +
              '<div class="pref-scope-row">' +
                '<input type="text" class="exo-input pref-scope-input" data-pref-scope-input="' + escapeHtml(pid) + '" value="' + escapeHtml(draftVal) + '" placeholder="自定义适用场景，逗号分隔（留空即全部项目）" autocomplete="off" />' +
                '<button type="button" class="btn-mini primary" data-save-pref-scope="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>' + (state.savingPrefScopeId === pid ? '保存中…' : '保存') + '</button>' +
                '<button type="button" class="btn-mini" data-cancel-pref-scope="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>取消</button>' +
              '</div>' +
            '</div>';
        }
        return '<div class="mem-entry' + (paused ? ' is-paused' : '') + '">' +
          (showTitle ? '<div style="font-size:12px;font-weight:560;color:var(--exo-ink-primary)">' + escapeHtml(p.title) + '</div>' : '') +
          '<div class="mem-entry-text">' + escapeHtml(bodyText) + '</div>' +
          '<div class="mem-entry-foot">' +
            '<span>' + escapeHtml(paused ? "已暂停沿用" : scopeLabel) + '</span>' +
            '<div style="display:inline-flex;gap:5px;flex-wrap:wrap">' +
              '<button type="button" class="btn-mini" data-edit-pref-scope="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>' + (isEditingScope ? '收起' : '改适用范围') + '</button>' +
              '<button type="button" class="btn-mini" data-pause-pref="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>' + (paused ? '恢复' : '暂停') + '</button>' +
              '<button type="button" class="btn-mini" data-revoke-pref="' + escapeHtml(pid) + '"' + (busy ? ' disabled' : '') + '>撤回</button>' +
            '</div>' +
          '</div>' +
          scopeEditorHtml +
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

  var domainHtml =
    '<section class="mem-cabin">' +
      '<div class="mem-cabin-head">' +
        '<div class="mem-cabin-title">' + domainSvg + '<span>领域知识</span></div>' +
        '<span class="pill-chip">' + domainItems.length + ' 条</span>' +
      '</div>' +
      '<div class="mem-cabin-desc">各领域沉淀的规范、方法与项目知识，可随时查看或标过时。</div>' +
      (domainItems.length > 0
        ? domainItems.map(function (m) {
            var busy = Boolean(state.markingStaleIds[m.id]);
            var srcLow = String(m.source || m.id || "").toLowerCase();
            var isEphem = m.rawCategory === "ephemeral" || srcLow.indexOf("tape/") === 0;
            var cardLabel = isEphem ? "临时记录" : ((m.label && m.label !== "单次临时事实") ? m.label : "领域知识");
            return '<div class="mem-entry" data-open-mem-peek="' + escapeHtml(m.id) + '">' +
              '<div class="mem-entry-text">' + escapeHtml(m.text) + '</div>' +
              '<div class="mem-entry-foot">' +
                '<span>' + escapeHtml(cardLabel) + '</span>' +
                '<button type="button" class="btn-mini" data-mark-mem-stale="' + escapeHtml(m.id) + '"' + (busy ? ' disabled' : '') + '>' + (busy ? '处理中' : '标已过时') + '</button>' +
              '</div>' +
            '</div>';
          }).join("")
        : '<div style="font-size:12px;color:var(--exo-ink-tertiary);padding:6px 0">暂无领域知识条目。</div>') +
    '</section>';

  var blindBannerHtml = blindActive
    ? '<div class="mem-blind-banner" style="grid-column:1/-1">独立复查模式已开启：开启后搜索记忆时只返回核心偏好，屏蔽项目历史经验与情景卡。</div>'
    : '';
  var inlineSmartHtml = (!smartBox && smartHtml)
    ? ('<div class="mem-smart-box" style="grid-column:1/-1">' + smartHtml + '</div>')
    : '';
  var unifiedHubHtml = renderUnifiedKnowledgeHubHtml(blindActive, allMems.filter(function (m) { return m && !m.stale; }).length);
  var playbooksHtml = renderPlaybooksSectionHtml(blindActive, q);

  box.innerHTML = blindBannerHtml + inlineSmartHtml + unifiedHubHtml + playbooksHtml + canonHtml + longHtml + domainHtml;
  bindPlaybooksInlineFormEvents();
  if (typeof syncMemSyncDirPickerVisibility === "function") syncMemSyncDirPickerVisibility();
}

/* ===== View 6: Snapshots & Open Extension Slots ===== */
function isDetectedEcosystemRelevantToActiveWorkspace(eco) {
  if (!eco || typeof eco !== "object") return false;
  var sp = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
  var curWs = String((sp && sp.workspaceDir) || getTargetWorkspaceDir() || "").trim();
  var curName = String((sp && (sp.displayName || sp.name)) || (curWs ? workspaceBaseName(curWs) : "")).trim();
  var hay = (curWs + " " + curName).toLowerCase();
  if (!hay.trim()) return false;
  if (Array.isArray(eco.boundWorkspaces) && eco.boundWorkspaces.length > 0) {
    return eco.boundWorkspaces.some(function (bw) { return bw && curWs && sameWorkspace(bw, curWs); });
  }
  var keys = [eco.pluginId, eco.id, eco.name].map(function (x) {
    return String(x || "").trim().toLowerCase().replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
  }).filter(function (x) { return x.length >= 3; });
  var compactHay = hay.replace(/[^a-z0-9\u4e00-\u9fa5]+/g, "");
  return keys.some(function (k) { return compactHay.indexOf(k) >= 0; });
}

function renderDetectedEcosystemsBannerHtml() {
  var ecos = Array.isArray(state.detectedEcosystems) ? state.detectedEcosystems : [];
  var relevant = ecos.filter(function (eco) {
    return eco && !eco.mounted && isDetectedEcosystemRelevantToActiveWorkspace(eco);
  });
  if (!relevant.length) return "";
  return relevant.map(function (eco) {
    var headline = "已检测到本项目专属画板 · 打开画板";
    return '<div class="eco-highlight-banner">' +
      '<div style="min-width:0;flex:1">' +
        '<div style="font-size:13px;font-weight:600;color:var(--exo-brand-accent-ink)">' + escapeHtml(headline) + '</div>' +
        '<div style="font-size:12px;color:var(--exo-ink-secondary);margin-top:2px">' + escapeHtml(sanitizePlainCopy(eco.description || "可在工作台直接打开本项目专属画板，配合群聊与历史版本备份一起使用。")) + '</div>' +
      '</div>' +
      '<button type="button" class="btn-mini primary" data-mount-ecosystem="' + escapeHtml(eco.id) + '">打开画板</button>' +
    '</div>';
  }).join("");
}

var MATURITY_HUMAN_OVERRIDES = {
  "verification.independent_gate": {
    title: "交付、验收与人工确认分离",
    honestScope: "拦截开发者自行标记通过、成品无法打开误入验收，以及无新进展的重复返工。"
  },
  "cross_harness.session_relay": {
    title: "跨软件在线会话与定向沟通",
    honestScope: "统一查看电脑上多款 AI 软件的活跃会话并定向发信，投递与回复状态如实记录。"
  },
  "cortex.memory_and_preferences": {
    title: "本地纯文本记忆与偏好分区",
    honestScope: "核心偏好、长期习惯与临时项目记录清晰分区，支持关键词查找、随时暂停与撤回。"
  },
  "preview.builtin_viewer": {
    title: "内置基础效果预览（网页 / 图集 / 表格 / 图文文档）",
    honestScope: "提供单文件、网页原型与图集的基础预览；如有专业画板或自定义工具，可随时接入并替代默认预览。"
  },
  "policy.schedule_and_cost_ledger": {
    title: "调度规则、专注免打扰与费用控制",
    honestScope: "支持本地规则管理、专注免打扰开关与禁止额外扣费；涉及费用未知的操作会主动提醒由你确认。"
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
  var localPluginsEl = $("vaultLocalPluginsSection");
  var matEl = $("maturityManifestList");
  var exts = Array.isArray(state.extensions) ? state.extensions : [];
  var assets = state.localAssets || null;
  var localPlugins = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.installedPlugins))
    ? assets.projectsAndPlugins.installedPlugins : [];
  var driftedPlugins = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.driftedPlugins))
    ? assets.projectsAndPlugins.driftedPlugins : [];
  if ($("extCountBadge")) {
    $("extCountBadge").textContent = localPlugins.length > 0
      ? ("已接入 " + exts.length + " · 本机已装 " + localPlugins.length)
      : (exts.length + " 个已接入");
  }
  if (ecoEl) ecoEl.innerHTML = renderDetectedEcosystemsBannerHtml();

  var localPluginsHtml = "";
  if (localPlugins.length > 0) {
    var pluginRowsHtml = localPlugins.map(function (pl) {
      var plId = String(pl.id || pl.name || "").toLowerCase();
      var driftRec = driftedPlugins.find(function (d) { return d && String(d.pluginId || "").toLowerCase() === plId; }) || null;
      var vd = pl.versionDrift || null;
      var hasDrift = Boolean(driftRec || (vd && vd.hasDrift));
      var instVer = (driftRec && driftRec.installedVersion) || (vd && vd.installedVersion) || pl.version || "";
      var srcVer = (driftRec && driftRec.sourceVersion) || (vd && vd.sourceVersion) || (pl.sourceTruth && pl.sourceTruth.sourceVersion) || "";
      var rawHost = pl.host || pl.hostName || pl.targetHost || (Array.isArray(pl.hosts) ? pl.hosts.join(" / ") : "") || pl.source || "";
      var hostLabel = rawHost ? friendlyHostName(String(rawHost).toLowerCase(), String(rawHost)) : "本机环境";
      var statusLabel = hasDrift ? "有新版源码" : (pl.enabled === false ? "已停用" : "已安装");
      var metaParts = ["所属宿主：" + hostLabel];
      if (hasDrift && instVer && srcVer) metaParts.push("已装 " + instVer + " · 最新源码 " + srcVer);
      else if (instVer) metaParts.push("版本 " + instVer);
      return '<div class="timeline-row">' +
        '<div class="timeline-info">' +
          '<div class="timeline-title">' + escapeHtml(sanitizePlainCopy(pl.displayName || pl.name || pl.id || "插件")) +
            ' <span class="pill-chip ' + (hasDrift ? 'amber' : 'ok') + '">' + escapeHtml(statusLabel) + '</span>' +
          '</div>' +
          '<div class="timeline-meta">' + escapeHtml(metaParts.join(" · ")) + '</div>' +
        '</div>' +
      '</div>';
    }).join("");
    localPluginsHtml =
      '<div style="border-top:1px solid var(--exo-border-hairline);padding-top:10px;display:flex;flex-direction:column;gap:8px">' +
        '<div class="vault-sub-head"><span>本机已装插件与工具</span><span class="pill-chip ok">' + localPlugins.length + ' 个</span></div>' +
        '<div class="timeline-list">' + pluginRowsHtml + '</div>' +
      '</div>';
  } else {
    localPluginsHtml =
      '<div style="border-top:1px solid var(--exo-border-hairline);padding-top:10px;display:flex;flex-direction:column;gap:6px">' +
        '<div class="vault-sub-head"><span>本机已装插件与工具</span><span class="pill-chip">0 个</span></div>' +
        '<div style="font-size:12px;color:var(--exo-ink-tertiary)">' + (assets ? '暂未在本机检测到已装插件。' : '正在同步本机插件清单…') + '</div>' +
      '</div>';
  }

  if (installedEl) {
    var mountedHtml = "";
    var activeSpForVault = typeof getActiveSpaceObject === "function" ? getActiveSpaceObject() : null;
    var mergedViewReps = Object.assign(
      {},
      (state.activeViewReplacements && typeof state.activeViewReplacements === "object") ? state.activeViewReplacements : {},
      (activeSpForVault && activeSpForVault.recipe && activeSpForVault.recipe.replacedDefaults && typeof activeSpForVault.recipe.replacedDefaults === "object") ? activeSpForVault.recipe.replacedDefaults : {}
    );
    var vaultRepExtId = mergedViewReps.vault || "";
    var vaultRepExt = vaultRepExtId ? exts.find(function (e) { return e && e.id === vaultRepExtId && e.enabled !== false; }) : null;
    var tempBannerHtml = vaultRepExt
      ? '<div class="eco-highlight-banner" style="margin-bottom:4px">' +
          '<div style="min-width:0;flex:1">' +
            '<div style="font-size:12.5px;font-weight:600;color:var(--exo-ink-primary)">当前「历史版本与文件」已设为由扩展「' + escapeHtml(sanitizePlainCopy(vaultRepExt.name || vaultRepExt.id)) + '」默认替换</div>' +
            '<div style="font-size:11.5px;color:var(--exo-ink-secondary);margin-top:2px">你目前正在查看内置管理页，可随时切回扩展视图或一键恢复内置。</div>' +
          '</div>' +
          '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
            '<button type="button" class="btn-mini primary" data-open-ext-stage="' + escapeHtml(vaultRepExt.id) + '">打开扩展视图</button>' +
            '<button type="button" class="btn-mini" data-replace-default-view="vault" data-restore-builtin="1">恢复内置</button>' +
          '</div>' +
        '</div>'
      : "";

    if (exts.length === 0) {
      mountedHtml = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">尚未添加外部面板扩展。填入本机服务地址或单文件页面路径即可接入工作台。</div>';
    } else {
      var hostKindMap = { local_web: "本机网页", micro_html: "离线微页", mcp_app: "原生扩展" };
      var slotLabelMap = { view: "主区标签", panel_widget: "右侧卡片", organ: "群聊工具", tool: "工具" };
      var replaceLabelMap = {
        vault: "历史版本与文件",
        snapshots: "历史版本与文件",
        memory: "知识与记忆",
        preview: "效果预览",
        blueprint: "任务与方案",
        progress: "项目进度"
      };
      var repKeys = ["vault", "memory", "preview", "blueprint", "progress"];
      mountedHtml = exts.map(function (ext) {
        var isEnabled = ext.enabled !== false;
        var isBusy = Boolean(state.extBusyIds && state.extBusyIds[ext.id]);
        var canStage = ext.slot === "view" || (Array.isArray(ext.slotTypes) && ext.slotTypes.indexOf("stage_tab") >= 0);
        var hostLabel = hostKindMap[ext.hostKind] || "";
        var hostTag = hostLabel ? (' <span class="pill-chip">' + escapeHtml(hostLabel) + '</span>') : '';
        var declaredRep = String(ext.replacesDefaultView || ext.replaces || "").trim().toLowerCase();
        if (declaredRep === "snapshots") declaredRep = "vault";
        var activeRepView = "";
        for (var rk = 0; rk < repKeys.length; rk += 1) {
          if (mergedViewReps[repKeys[rk]] === ext.id) {
            activeRepView = repKeys[rk];
            break;
          }
        }
        var replaceBadgeHtml = "";
        if (activeRepView) {
          replaceBadgeHtml = ' <span class="pill-chip ok">正在替换：' + escapeHtml(replaceLabelMap[activeRepView] || activeRepView) + '</span>';
        } else if (declaredRep) {
          replaceBadgeHtml = ' <span class="pill-chip teal">可替换：' + escapeHtml(replaceLabelMap[declaredRep] || declaredRep) + '</span>';
        }
        var scopeTagHtml = (Array.isArray(ext.boundWorkspaces) && ext.boundWorkspaces.length > 0)
          ? ' <span class="pill-chip">仅绑定指定项目</span>'
          : '';
        var disabledTagHtml = !isEnabled ? ' <span class="pill-chip">已停用</span>' : '';
        var targetRepView = activeRepView || declaredRep || "preview";
        var replaceBtnHtml = "";
        if (canStage && isEnabled) {
          replaceBtnHtml = activeRepView
            ? '<button type="button" class="btn-mini" data-replace-default-view="' + escapeHtml(activeRepView) + '" data-restore-builtin="1">恢复内置</button>'
            : '<button type="button" class="btn-mini" data-replace-default-view="' + escapeHtml(targetRepView) + '" data-ext-id="' + escapeHtml(ext.id) + '">设为默认替换</button>';
        }
        return '<div class="timeline-row" style="' + (isEnabled ? '' : 'opacity:0.65') + '">' +
          '<div class="timeline-info">' +
            '<div class="timeline-title">' +
              escapeHtml(sanitizePlainCopy(ext.name || ext.id)) +
              ' <span class="pill-chip tool">' + escapeHtml(slotLabelMap[ext.slot] || "扩展") + '</span>' +
              hostTag +
              replaceBadgeHtml +
              scopeTagHtml +
              disabledTagHtml +
            '</div>' +
            '<div class="timeline-meta">' + escapeHtml(sanitizePlainCopy(ext.description || ext.url || ext.htmlPath || ext.endpoint || "")) + '</div>' +
          '</div>' +
          '<div class="timeline-actions" style="display:flex;gap:5px;flex-wrap:wrap">' +
            '<button type="button" class="btn-mini ' + (isEnabled ? 'ok' : '') + '" data-toggle-ext-enabled="' + escapeHtml(ext.id) + '" data-next-enabled="' + (isEnabled ? '0' : '1') + '"' + (isBusy ? ' disabled' : '') + '>' + (isBusy ? '处理中…' : (isEnabled ? '停用' : '启用')) + '</button>' +
            replaceBtnHtml +
            (canStage && isEnabled ? '<button type="button" class="btn-mini primary" data-open-ext-stage="' + escapeHtml(ext.id) + '">打开</button>' : '') +
            '<button type="button" class="btn-mini" data-unregister-ext="' + escapeHtml(ext.id) + '">卸载</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }
    installedEl.innerHTML = tempBannerHtml + mountedHtml + (!localPluginsEl ? localPluginsHtml : "");
  }
  if (localPluginsEl) {
    localPluginsEl.innerHTML = localPluginsHtml;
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

function normalizeLocalAiScanItems(scanData, harnesses) {
  var presets = [
    { id: "antigravity", name: friendlyHostName("antigravity", "反重力") },
    { id: "codex", name: friendlyHostName("codex", "Codex") },
    { id: "dsh", name: friendlyHostName("dsh", "DSH") },
    { id: "cursor", name: friendlyHostName("cursor", "Cursor") },
    { id: "claude-code", name: friendlyHostName("claude-code", "Claude Code") }
  ];
  var rawList = [];
  if (scanData && Array.isArray(scanData.detected)) rawList = scanData.detected;
  else if (scanData && Array.isArray(scanData.clients)) rawList = scanData.clients;
  else if (scanData && Array.isArray(scanData.items)) rawList = scanData.items;
  else if (scanData && Array.isArray(scanData.ais)) rawList = scanData.ais;

  var liveHostSet = {};
  var unifiedHosts = getUnifiedHostsList();
  var topbarWebAiHost = null;
  for (var hi = 0; hi < unifiedHosts.length; hi += 1) {
    var uh = unifiedHosts[hi];
    if (!uh || !uh.hostId) continue;
    var uhId = String(uh.hostId).toLowerCase();
    if (uh.online && !uh.isMobile) {
      liveHostSet[uhId] = true;
    }
    if (uh.isWebAi || uhId === "web-ai" || uhId === "webai" || uhId === "web_ai") {
      topbarWebAiHost = uh;
    }
  }
  var webAiSessions = (state.webAiStatus && Array.isArray(state.webAiStatus.sessions)) ? state.webAiStatus.sessions : [];
  var webAiReadySessions = webAiSessions.filter(function (s) { return s && s.status === "ready"; });
  var webAiTopbarOnline = Boolean(
    (topbarWebAiHost && topbarWebAiHost.online)
    || liveHostSet["web-ai"]
    || liveHostSet["webai"]
    || liveHostSet["web_ai"]
    || liveHostSet["browser-cdp"]
    || webAiReadySessions.length > 0
    || (state.webAiStatus && Number(state.webAiStatus.readyCount || 0) > 0)
    || (state.webAiStatus && state.webAiStatus.cdp && (state.webAiStatus.cdp.connected || state.webAiStatus.cdp.reachable))
  );
  var webAiOnlineCount = Math.max(
    webAiReadySessions.length,
    Number((state.webAiStatus && state.webAiStatus.readyCount) || 0),
    Number((topbarWebAiHost && topbarWebAiHost.sessionCount) || 0)
  );

  var harnessById = {};
  var extraHarnesses = [];
  var hList = Array.isArray(harnesses) ? harnesses : [];
  for (var hj = 0; hj < hList.length; hj += 1) {
    var h = hList[hj];
    if (!h || !h.id) continue;
    var hid = String(h.id).trim().toLowerCase();
    if (hid === "agy") hid = "antigravity";
    harnessById[hid] = h;
    extraHarnesses.push({ id: hid, raw: h });
  }

  var byId = {};
  var ordered = [];
  var upsert = function (rec) {
    if (!rec || !rec.id) return;
    if (byId[rec.id]) {
      var prev = byId[rec.id];
      prev.live = Boolean(prev.live || rec.live);
      prev.installed = Boolean(prev.installed || rec.installed || prev.live);
      prev.detected = Boolean(prev.detected || rec.detected || prev.installed);
      prev.needsRestart = Boolean(prev.installed && !prev.live && (prev.needsRestart || rec.needsRestart));
      if (!prev.summary && rec.summary) prev.summary = rec.summary;
      if (rec.kind && !prev.kind) prev.kind = rec.kind;
      return;
    }
    byId[rec.id] = rec;
    ordered.push(rec);
  };

  for (var pi = 0; pi < presets.length; pi += 1) {
    var p = presets[pi];
    var pLive = Boolean(liveHostSet[p.id]);
    upsert({
      id: p.id,
      name: p.name,
      kind: "ai",
      detected: pLive,
      installed: pLive,
      live: pLive,
      canAutoConnect: true,
      needsRestart: false,
      summary: ""
    });
  }

  for (var i = 0; i < rawList.length; i += 1) {
    var it = rawList[i];
    if (!it || !it.id) continue;
    var cid = String(it.id).trim().toLowerCase();
    if (cid === "agy") cid = "antigravity";
    var isLive = Boolean(it.live || liveHostSet[cid]);
    var isInstalled = Boolean(it.installed || it.pluginInstalled || it.configured || isLive);
    upsert({
      id: cid,
      name: friendlyHostName(cid, it.name || it.displayName || cid),
      kind: "ai",
      detected: it.detected !== false,
      installed: isInstalled,
      live: isLive,
      canAutoConnect: it.canAutoConnect !== false,
      needsRestart: Boolean(it.needsRestart || (isInstalled && !isLive)),
      summary: sanitizePlainCopy(it.summary || it.statusText || "")
    });
  }

  for (var hk = 0; hk < extraHarnesses.length; hk += 1) {
    var eh = extraHarnesses[hk];
    var hObj = eh.raw;
    var eid = eh.id;
    var facts = (hObj.dimensions && hObj.dimensions.installAndLiveness && hObj.dimensions.installAndLiveness.facts) || {};
    var isBrowser = eid === "browser-cdp" || eid === "browser" || eid === "web-ai" || eid === "webai";
    var isMobile = eid === "shellmind" || eid === "shellmind-mobile" || eid === "mobile";
    if (isBrowser) {
      var bLive = Boolean(facts.cdpReachable || webAiTopbarOnline);
      var bInst = Boolean(facts.edgeInstalled || facts.chromeInstalled || facts.running || bLive);
      upsert({
        id: "web-ai",
        name: friendlyHostName("browser-cdp", hObj.displayName || hObj.name || "网页版 AI（浏览器）"),
        kind: "browser",
        detected: bInst,
        installed: bInst,
        live: bLive,
        canAutoConnect: false,
        needsRestart: false,
        summary: bLive
          ? (webAiOnlineCount > 0
            ? ("已连通本机浏览器，当前有 " + webAiOnlineCount + " 个网页版 AI 会话在线。")
            : "已连通本机浏览器，可直接复用已登录的网页版 AI。")
          : (bInst ? "已检测到本机浏览器，点击连接网页 AI 即可直接使用。" : "暂未检测到本机 Edge 或 Chrome 浏览器。")
      });
    } else if (isMobile) {
      var mLive = Boolean(facts.mobileOnline || isMobileOnline());
      var mInst = Boolean(facts.sourceRepoDetected || facts.frpConfigured || mLive);
      upsert({
        id: "shellmind-mobile",
        name: friendlyHostName("shellmind-mobile", hObj.displayName || hObj.name || "ShellMind 手机"),
        kind: "mobile",
        detected: mInst,
        installed: mInst,
        live: mLive,
        canAutoConnect: false,
        needsRestart: false,
        summary: mLive
          ? "手机 ShellMind 已连通，可随时同步查看进展与确认。"
          : "扫码配对后，可在手机上随时查看电脑进展与确认。"
      });
    } else {
      var hLive = Boolean(facts.running || facts.shellConnected || hObj.overallStatus === "verified_live" || liveHostSet[eid]);
      var hInst = Boolean(facts.installed || facts.sourceRepoDetected || hLive);
      var dimSum = hObj.dimensions && hObj.dimensions.installAndLiveness && hObj.dimensions.installAndLiveness.summary;
      var rawSum = String(dimSum || hObj.summary || "").trim();
      var looksTechnical = /\b(?:proc:|CDP|ADB=|frpc|sourceRepo|127\.0\.0\.1|HTTP\s+\d|CUA=|CLI)\b|=true|=false|进程=|二进制=|外壳在线=/i.test(rawSum);
      upsert({
        id: eid,
        name: friendlyHostName(eid, hObj.displayName || hObj.name || eid),
        kind: "ai",
        detected: hInst,
        installed: hInst,
        live: hLive,
        canAutoConnect: true,
        needsRestart: false,
        summary: (rawSum && !looksTechnical) ? sanitizePlainCopy(rawSum) : ""
      });
    }
  }

  if (!byId["web-ai"] && webAiTopbarOnline) {
    upsert({
      id: "web-ai",
      name: friendlyHostName("browser-cdp", "Edge & Chrome 浏览器"),
      kind: "browser",
      detected: true,
      installed: true,
      live: true,
      canAutoConnect: false,
      needsRestart: false,
      summary: webAiOnlineCount > 0
        ? ("已连通本机浏览器，当前有 " + webAiOnlineCount + " 个网页版 AI 会话在线。")
        : "已连通本机浏览器，可直接复用已登录的网页版 AI。"
    });
  }

  return ordered;
}

function renderUnifiedLocalAiCardHtml(harnesses) {
  var scanData = state.localAiScanResult || state.desktopDiscovery || null;
  var items = normalizeLocalAiScanItems(scanData, harnesses);
  var scanning = Boolean(state.localAiScanning);
  var connectingId = String(state.localAiConnectingId || "");
  var canPickDir = typeof hasDesktopPickDirectory === "function" && hasDesktopPickDirectory();

  var primaryUsed = 0;
  var rowsHtml = items.map(function (it) {
    var busy = Boolean(connectingId && connectingId === it.id);
    var dotCls = it.live ? "status-dot" : (it.installed || it.detected ? "status-dot amber" : "status-dot muted");
    var statusLabel = it.kind === "mobile"
      ? (it.live ? "手机已连接" : "未连接")
      : (it.kind === "browser"
        ? (it.live ? "已连接" : "未连接")
        : (it.live
          ? "已连接"
          : (it.installed
            ? (it.needsRestart ? "已接入 · 重启生效" : "已安装 · 未运行")
            : (it.detected ? "已检测到 · 未接入" : "未检测到"))));
    var statusCls = it.live ? "ok" : (it.installed || it.detected ? "amber" : "");
    var desc = it.summary || (
      it.live
        ? "已与本机服务连通，可直接对话与协作。"
        : (it.installed && it.needsRestart
          ? "配置已写入并自动备份原配置，重启或刷新该软件即可上线。"
          : (it.detected
            ? "已检测到本机安装，点击一键接入即可使用。"
            : "暂未在默认目录找到，如装在自定义位置可在下方选择目录接入。"))
    );
    var btnHtml = "";
    if (it.kind === "mobile") {
      btnHtml = '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机</button>';
    } else if (it.kind === "browser") {
      btnHtml = '<button type="button" class="btn-mini" data-open-modal="webAiModal">连接网页 AI</button>';
    } else if (it.live) {
      btnHtml = '<button type="button" class="btn-mini" data-open-host-peek="' + escapeHtml(it.id) + '">直连会话</button>';
    } else if (it.installed && it.needsRestart) {
      btnHtml = '<button type="button" class="btn-mini" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : '重新写入') + '</button>';
    } else if (it.detected && it.canAutoConnect) {
      var cls = primaryUsed === 0 ? "btn-mini primary" : "btn-mini";
      primaryUsed += 1;
      btnHtml = '<button type="button" class="' + cls + '" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : '一键接入') + '</button>';
    } else {
      btnHtml = '<button type="button" class="btn-mini" data-local-ai-connect="' + escapeHtml(it.id) + '"' + (busy || scanning ? ' disabled' : '') + '>' + (busy ? '接入中…' : '一键接入') + '</button>';
    }
    return '<article class="asset-card">' +
      '<div class="asset-head">' +
        '<span style="display:inline-flex;align-items:center;gap:6px;min-width:0">' +
          '<span class="' + dotCls + '" aria-hidden="true"></span>' +
          '<strong style="font-size:13.5px;color:var(--exo-ink-primary)">' + escapeHtml(it.name) + '</strong>' +
        '</span>' +
        '<span class="pill-chip ' + statusCls + '">' + escapeHtml(statusLabel) + '</span>' +
      '</div>' +
      '<div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(desc) + '</div>' +
      '<div style="display:flex;gap:6px;margin-top:2px;flex-wrap:wrap">' + btnHtml + '</div>' +
    '</article>';
  }).join("");

  var customDirValue = state.localAppsCustomDirDraft || "";
  var customHostValue = state.localAppsCustomDirHost || "";
  var hostChoices = [
    { id: "antigravity", label: "反重力" },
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
        '<div class="section-title" style="font-size:14px">本机 AI 软件与连接</div>' +
        '<div class="section-sub">支持反重力、Codex、DSH、Cursor、Claude Code 与网页版 AI，写入配置前自动备份。</div>' +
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
  var harnesses = (assets && Array.isArray(assets.harnesses)) ? assets.harnesses : [];
  var projects = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.projects)) ? assets.projectsAndPlugins.projects : [];
  var plugins = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.installedPlugins)) ? assets.projectsAndPlugins.installedPlugins : [];
  var drifts = (assets && assets.projectsAndPlugins && Array.isArray(assets.projectsAndPlugins.driftedPlugins)) ? assets.projectsAndPlugins.driftedPlugins : [];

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
    : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂未检测到已装扩展，可前往「管理扩展」按需添加。</div>';

  box.innerHTML =
    '<div class="section-head">' +
      '<div>' +
        '<div class="section-title">' +
          '<button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>' +
          '<span>本机软件</span>' +
        '</div>' +
        '<div class="section-sub">查看和管理本机已安装的 AI 软件与连接状态。</div>' +
      '</div>' +
      '<div style="display:inline-flex;gap:6px;flex-wrap:wrap">' +
        '<button type="button" class="btn-mini" data-open-modal="webAiModal">连接网页版 AI</button>' +
        '<button type="button" class="btn-mini" data-open-modal="pairModal">连接手机</button>' +
        '<button type="button" class="btn-mini primary" id="refreshLocalAssetsBtn"' + (state.assetsRefreshing ? ' disabled' : '') + '>' + (state.assetsRefreshing ? '检测中…' : '重新检测') + '</button>' +
      '</div>' +
    '</div>' +
    renderUnifiedLocalAiCardHtml(harnesses) +
    '<div class="panel-card">' +
      '<div class="section-head">' +
        '<div class="section-title" style="font-size:14px">本机扩展清点</div>' +
        '<button type="button" class="btn-mini" data-open-vault-ext="1">管理扩展</button>' +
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
        '<button type="button" class="btn-mini" data-jump-view="memory">知识与记忆</button>' +
        '<button type="button" class="btn-mini" data-jump-view="vault">历史版本</button>' +
        '<button type="button" class="btn-mini" data-jump-view="local_apps">本机软件</button>' +
        '<button type="button" class="btn-mini" data-jump-view="collab">工作流</button>' +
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
        '<button type="button" class="btn-mini" id="connectOpenVitalsBtn">本机服务诊断</button>' +
        '<button type="button" class="btn-mini" id="connectOpenKitsBtn" data-open-kits="1">使用指南与教程</button>' +
        '<button type="button" class="btn-mini" id="connectOpenSettingsBtn">设置</button>' +
      '</div>' +
    '</div>';
}

/* ===== Ticket Detail Side Peek Helpers (Local-First + Async Fetch + Graceful Degradation) ===== */
function ensureTicketDetailState() {
  if (!state.ticketDetailsCache || typeof state.ticketDetailsCache !== "object") state.ticketDetailsCache = {};
  if (!state.ticketDetailsLoading || typeof state.ticketDetailsLoading !== "object") state.ticketDetailsLoading = {};
}

function findLocalTicketEntryById(ticketId) {
  var tid = String(ticketId || "").trim();
  if (!tid) return null;
  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : {};
  var map = [
    { key: "inReview", label: "待验收", list: Array.isArray(cols.inReview) ? cols.inReview : (Array.isArray(cols.in_review) ? cols.in_review : []) },
    { key: "inProgress", label: "进行中", list: Array.isArray(cols.inProgress) ? cols.inProgress : (Array.isArray(cols.in_progress) ? cols.in_progress : []) },
    { key: "blocked", label: "阻塞", list: Array.isArray(cols.blocked) ? cols.blocked : [] },
    { key: "backlog", label: "待办", list: Array.isArray(cols.backlog) ? cols.backlog : [] },
    { key: "done", label: "已完成", list: Array.isArray(cols.done) ? cols.done : [] }
  ];
  for (var i = 0; i < map.length; i += 1) {
    for (var j = 0; j < map[i].list.length; j += 1) {
      var t = map[i].list[j];
      if (t && String(t.ticketId || t.id || "") === tid) {
        return {
          ticket: t,
          colKey: map[i].key,
          colLabel: map[i].label,
          isHeld: t.held === true || t.hold === true
        };
      }
    }
  }
  return null;
}

function normalizeTicketColumnMeta(rawCol) {
  var c = String(rawCol || "").trim().toLowerCase();
  if (c === "inreview" || c === "in-review" || c === "in_review") return { key: "inReview", label: "待验收" };
  if (c === "inprogress" || c === "in-progress" || c === "in_progress") return { key: "inProgress", label: "进行中" };
  if (c === "blocked") return { key: "blocked", label: "阻塞" };
  if (c === "done") return { key: "done", label: "已完成" };
  if (c === "backlog") return { key: "backlog", label: "待办" };
  return { key: "", label: "" };
}

function normalizeTicketDetailPayload(raw, fallbackTid) {
  if (!raw || typeof raw !== "object") return null;
  var src = (raw.ticket && typeof raw.ticket === "object") ? raw.ticket : raw;
  var meta = (src.meta && typeof src.meta === "object") ? Object.assign({}, src.meta) : {};
  var copyKeys = [
    "ticketId", "nodeId", "title", "roleId", "actor", "assignee", "createdAt", "updatedAt",
    "deliveryVersion", "deliveredBy", "deliveredAt", "deliverables", "lastVerification",
    "verifications", "reworkCount", "held", "hold", "reviewState", "directionCurrent", "stale",
    "ticketPath", "goal", "task"
  ];
  for (var i = 0; i < copyKeys.length; i += 1) {
    var k = copyKeys[i];
    if (meta[k] === undefined && src[k] !== undefined) meta[k] = src[k];
  }
  if (!meta.ticketId && fallbackTid) meta.ticketId = fallbackTid;
  return {
    ticketId: String(src.ticketId || meta.ticketId || fallbackTid || ""),
    column: String(src.column || meta.column || ""),
    meta: meta,
    ticketMd: typeof src.ticketMd === "string" ? src.ticketMd : "",
    usageGuideMd: typeof src.usageGuideMd === "string" ? src.usageGuideMd : "",
    reviewMd: typeof src.reviewMd === "string" ? src.reviewMd : "",
    reviewState: src.reviewState || meta.reviewState || null,
    directionCurrent: src.directionCurrent !== undefined ? src.directionCurrent : meta.directionCurrent,
    stale: src.stale !== undefined ? src.stale : meta.stale,
    timeline: Array.isArray(src.timeline) ? src.timeline : []
  };
}

function stripExoHtmlComments(raw) {
  return String(raw || "").replace(/<!--\s*exo-[\s\S]*?-->/gi, "").trim();
}

function renderSimpleMarkdownHtml(rawMd) {
  var cleaned = stripExoHtmlComments(rawMd).replace(/\r\n/g, "\n");
  if (!cleaned) return "";
  var lines = cleaned.split("\n");
  var out = [];
  var inCode = false;
  var codeLines = [];
  var listTag = "";
  var listItems = [];

  var formatInline = function (text) {
    var s = escapeHtml(text);
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    return s;
  };
  var flushList = function () {
    if (listItems.length > 0 && listTag) {
      out.push("<" + listTag + ">" + listItems.map(function (it) { return "<li>" + formatInline(it) + "</li>"; }).join("") + "</" + listTag + ">");
      listItems = [];
      listTag = "";
    }
  };
  var flushCode = function () {
    if (inCode) {
      out.push("<pre><code>" + escapeHtml(codeLines.join("\n")) + "</code></pre>");
      codeLines = [];
      inCode = false;
    }
  };

  for (var i = 0; i < lines.length; i += 1) {
    var line = lines[i];
    if (/^\s*```/.test(line)) {
      flushList();
      if (inCode) flushCode();
      else inCode = true;
      continue;
    }
    if (inCode) {
      codeLines.push(line);
      continue;
    }
    var trimmed = line.trim();
    if (!trimmed) {
      flushList();
      continue;
    }
    var hMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      flushList();
      var lvl = hMatch[1].length;
      out.push("<h" + lvl + ">" + formatInline(hMatch[2]) + "</h" + lvl + ">");
      continue;
    }
    if (trimmed.indexOf("> ") === 0) {
      flushList();
      out.push("<blockquote>" + formatInline(trimmed.slice(2)) + "</blockquote>");
      continue;
    }
    var ulMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    if (ulMatch) {
      if (listTag && listTag !== "ul") flushList();
      listTag = "ul";
      listItems.push(ulMatch[1]);
      continue;
    }
    var olMatch = trimmed.match(/^\d{1,2}[\.\)、]\s+(.+)$/);
    if (olMatch) {
      if (listTag && listTag !== "ol") flushList();
      listTag = "ol";
      listItems.push(olMatch[1]);
      continue;
    }
    flushList();
    out.push("<p>" + formatInline(trimmed) + "</p>");
  }
  flushCode();
  flushList();
  return out.join("");
}

function fetchTicketDetail(ticketId, explicitWs, force) {
  var tid = String(ticketId || "").trim();
  if (!tid) return Promise.resolve(null);
  ensureTicketDetailState();
  var ws = String(explicitWs || getTargetWorkspaceDir() || "").trim();
  var cacheKey = ws + "::" + tid;
  var existing = state.ticketDetailsCache[cacheKey];
  if (!force && existing && existing.ok === true) {
    return Promise.resolve(existing);
  }
  if (state.ticketDetailsLoading[cacheKey]) return Promise.resolve(null);
  state.ticketDetailsLoading[cacheKey] = true;
  if (!state.ticketDetailsReqSeq || typeof state.ticketDetailsReqSeq !== "object") {
    state.ticketDetailsReqSeq = {};
  }
  var reqSeq = (Number(state.ticketDetailsReqSeq[cacheKey] || 0) + 1);
  state.ticketDetailsReqSeq[cacheKey] = reqSeq;

  var apiBase = (typeof API === "string" && API) ? API : "/api/workbench-v2";
  var url = apiBase + "/ticket?workspace=" + encodeURIComponent(ws) +
    (ws ? ("&workspaceDir=" + encodeURIComponent(ws)) : "") +
    "&ticketId=" + encodeURIComponent(tid);

  return fetchJson(url, { method: "GET" }).then(function (res) {
    if (Number(state.ticketDetailsReqSeq[cacheKey] || 0) !== reqSeq) {
      return state.ticketDetailsCache[cacheKey] || null;
    }
    delete state.ticketDetailsLoading[cacheKey];
    var prevOk = (state.ticketDetailsCache[cacheKey] && state.ticketDetailsCache[cacheKey].ok === true)
      ? state.ticketDetailsCache[cacheKey] : null;
    if (res && res.ok && res.data && res.data.ok !== false && !res.data.error) {
      var normalized = normalizeTicketDetailPayload(res.data, tid);
      state.ticketDetailsCache[cacheKey] = {
        ok: true,
        unavailable: false,
        refreshFailed: false,
        data: normalized,
        fetchedAt: Date.now()
      };
    } else if (prevOk) {
      state.ticketDetailsCache[cacheKey] = Object.assign({}, prevOk, {
        refreshFailed: true,
        lastErrorStatus: Number(res && res.status) || 0,
        lastErrorAt: Date.now()
      });
    } else {
      state.ticketDetailsCache[cacheKey] = {
        ok: false,
        unavailable: Boolean(!res || res.status === 404 || res.status === 0),
        refreshFailed: true,
        lastErrorStatus: Number(res && res.status) || 0,
        data: null,
        fetchedAt: Date.now()
      };
    }
    var activePeekWs = String((state.sidePeek && state.sidePeek.workspaceDir) || getTargetWorkspaceDir() || "").trim();
    if (state.peekMode === "ticket" && String(state.peekTicketId || "") === tid && activePeekWs === ws) {
      var liveInp = $("peekTicketReworkInput");
      if (liveInp && typeof liveInp.value === "string") {
        state.peekTicketReworkDraft = liveInp.value;
      }
      renderSidePeek();
    }
    return state.ticketDetailsCache[cacheKey];
  });
}

function syncTicketCardSelectedHighlight(activeTid) {
  if (typeof document === "undefined" || typeof document.querySelectorAll !== "function") return;
  var items = document.querySelectorAll("#ticketBoardBox .tk-item[data-ticket-id]");
  for (var i = 0; i < items.length; i += 1) {
    var el = items[i];
    if (!el || !el.classList || typeof el.getAttribute !== "function") continue;
    var isSel = Boolean(activeTid && el.getAttribute("data-ticket-id") === activeTid);
    el.classList.toggle("is-selected", isSel);
  }
}

function openTicketSidePeek(ticketId) {
  var tid = String(ticketId || "").trim();
  if (!tid) return;
  var ws = String(getTargetWorkspaceDir() || "").trim();
  var sameTicket = state.peekMode === "ticket"
    && String(state.peekTicketId || "") === tid
    && String((state.sidePeek && state.sidePeek.workspaceDir) || "") === ws;
  var existingDraftInp = sameTicket ? $("peekTicketReworkInput") : null;
  if (existingDraftInp && typeof existingDraftInp.value === "string") {
    state.peekTicketReworkDraft = existingDraftInp.value;
  }
  state.peekTicketId = tid;
  state.sidePeek = { kind: "ticket", ticketId: tid, workspaceDir: ws };
  if (!sameTicket) {
    state.peekTicketReworkOpen = false;
    state.peekTicketReworkDraft = "";
  }
  syncTicketCardSelectedHighlight(tid);
  if (typeof openSidePeek === "function") {
    openSidePeek("ticket", { ticketId: tid });
  } else {
    state.peekMode = "ticket";
    renderSidePeek();
  }
  ensureTicketDetailState();
  var cacheKey = ws + "::" + tid;
  if (!state.ticketDetailsLoading[cacheKey]) {
    fetchTicketDetail(tid, ws, true);
  }
}

function copyTicketHandoffSummary(ticketId) {
  var tid = String(ticketId || state.peekTicketId || "").trim();
  if (!tid) return Promise.resolve(false);
  var ws = String(getTargetWorkspaceDir() || "").trim();
  ensureTicketDetailState();
  var local = findLocalTicketEntryById(tid);
  var cached = state.ticketDetailsCache[ws + "::" + tid];
  var detail = (cached && cached.ok && cached.data) ? cached.data : null;
  var meta = Object.assign({}, (local && local.ticket) || {}, (detail && detail.meta) || {});
  var colInfo = local
    ? { key: local.colKey, label: local.colLabel }
    : normalizeTicketColumnMeta(detail && detail.column);
  var deliverables = Array.isArray(meta.deliverables) ? meta.deliverables : [];
  var lines = [
    "【工单交接摘要】" + tid + (meta.title ? (" · " + meta.title) : ""),
    "项目：" + workspaceBaseName(ws),
    "状态：" + (colInfo.label || "进行中") + (meta.deliveryVersion ? (" · 版本 " + meta.deliveryVersion) : ""),
    (meta.deliveredBy || meta.assignee || meta.actor || meta.roleId)
      ? ("执行者：" + friendlyHostName(String(meta.deliveredBy || meta.assignee || meta.actor || meta.roleId).replace(/^(?:host|actor|worker):/i, ""), String(meta.deliveredBy || meta.assignee || meta.actor || meta.roleId)))
      : ""
  ].filter(Boolean);
  if (deliverables.length > 0) {
    lines.push("", "交付文件（" + deliverables.length + " 份）：");
    for (var i = 0; i < deliverables.length; i += 1) {
      lines.push("- " + String(deliverables[i]));
    }
  }
  var cleanGoal = stripExoHtmlComments((detail && detail.ticketMd) || meta.goal || meta.task || "");
  if (cleanGoal) {
    lines.push("", "任务目标摘要：", cleanGoal.slice(0, 1200));
  }
  var cleanGuide = stripExoHtmlComments((detail && detail.usageGuideMd) || "");
  if (cleanGuide) {
    lines.push("", "使用与复验说明：", cleanGuide.slice(0, 1200));
  }
  return copyToClipboard(lines.join("\n"), "已复制任务交接摘要");
}

function submitTicketPeekRework(ticketId, reasonText) {
  var tid = String(ticketId || state.peekTicketId || "").trim();
  if (!tid) return Promise.resolve({ ok: false });
  var inp = $("peekTicketReworkInput");
  var note = String(reasonText !== undefined ? reasonText : (inp ? inp.value : (state.peekTicketReworkDraft || ""))).trim();
  state.peekTicketReworkOpen = false;
  state.peekTicketReworkDraft = "";
  if (typeof reviewTicketFromUi === "function") {
    return reviewTicketFromUi(tid, "fail", note).then(function (res) {
      if (state.peekMode === "ticket" && String(state.peekTicketId || "") === tid) {
        var ws = String(getTargetWorkspaceDir() || "").trim();
        ensureTicketDetailState();
        delete state.ticketDetailsCache[ws + "::" + tid];
        fetchTicketDetail(tid, ws, true);
        renderSidePeek();
      }
      return res;
    });
  }
  return Promise.resolve({ ok: false });
}

function renderTicketSidePeek(payload, ticketId) {
  var nextTid = String(ticketId || (payload && (payload.ticketId || payload.id)) || state.peekTicketId || "").trim();
  if (nextTid) state.peekTicketId = nextTid;
  var bodyEl = $("peekBody");
  if (bodyEl && typeof bodyEl.getAttribute === "function" &&
      bodyEl.getAttribute("data-peek-rendered-mode") === "ticket" &&
      bodyEl.getAttribute("data-peek-rendered-id") === nextTid &&
      bodyEl.innerHTML.trim()) {
    return;
  }
  renderSidePeek();
}

/* ===== Right On-Demand Side Peek (Session Relay / Ticket Detail / Playbook / Memory / Vitals) ===== */
function renderSidePeek() {
  var peek = $("sidePeek");
  var titleEl = $("peekTitle");
  var bodyEl = $("peekBody");
  if (!peek || !titleEl || !bodyEl) return;

  // Bridge state.sidePeek.kind with state.peekMode cleanly while preserving closeSidePeek() behavior
  var spObj = (state.sidePeek && typeof state.sidePeek === "object") ? state.sidePeek : null;
  if (!state.peekMode) {
    if (spObj && spObj.kind && spObj.closed !== true && state._lastRenderedPeekMode !== spObj.kind) {
      state.peekMode = spObj.kind;
      if (spObj.kind === "ticket" && spObj.ticketId) state.peekTicketId = String(spObj.ticketId);
      if (spObj.kind === "playbook" && spObj.path) state.peekPlaybookId = String(spObj.path);
    } else {
      state._lastRenderedPeekMode = "";
      state.sidePeek = null;
      if (typeof bodyEl.removeAttribute === "function") {
        bodyEl.removeAttribute("data-peek-rendered-mode");
        bodyEl.removeAttribute("data-peek-rendered-id");
      }
      syncTicketCardSelectedHighlight("");
      peek.classList.add("closed");
      return;
    }
  }
  state._lastRenderedPeekMode = state.peekMode;
  peek.classList.remove("closed");
  if (typeof bodyEl.setAttribute === "function") {
    bodyEl.setAttribute("data-peek-rendered-mode", state.peekMode);
  }
  if (state.peekMode !== "ticket") {
    syncTicketCardSelectedHighlight("");
  }

  if (state.peekMode === "ticket") {
    var tid = String(state.peekTicketId || (spObj && spObj.kind === "ticket" && spObj.ticketId) || "").trim();
    state.peekTicketId = tid;
    var ws = String((spObj && spObj.workspaceDir) || getTargetWorkspaceDir() || "").trim();
    state.sidePeek = { kind: "ticket", ticketId: tid, workspaceDir: ws };
    if (typeof bodyEl.setAttribute === "function") bodyEl.setAttribute("data-peek-rendered-id", tid);
    syncTicketCardSelectedHighlight(tid);

    var reworkInputEl = $("peekTicketReworkInput");
    var wasEditingRework = Boolean(reworkInputEl && document.activeElement === reworkInputEl);
    if (reworkInputEl) state.peekTicketReworkDraft = reworkInputEl.value;

    titleEl.textContent = tid ? ("工单详情 · " + tid) : "工单详情";
    if (!tid) {
      bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">未选中任务工单。</div>';
      return;
    }

    ensureTicketDetailState();
    var cacheKey = ws + "::" + tid;
    var cached = state.ticketDetailsCache[cacheKey] || null;
    var isLoading = Boolean(state.ticketDetailsLoading[cacheKey]);
    if (!cached && !isLoading) {
      fetchTicketDetail(tid, ws, false);
      isLoading = Boolean(state.ticketDetailsLoading[cacheKey]);
    }

    var local = findLocalTicketEntryById(tid);
    var detail = (cached && cached.ok && cached.data) ? cached.data : null;
    var meta = Object.assign({}, (local && local.ticket) || {}, (detail && detail.meta) || {});
    var colInfo = local
      ? { key: local.colKey, label: local.colLabel }
      : normalizeTicketColumnMeta(detail && detail.column);
    var colKey = colInfo.key || "backlog";
    var colLabel = colInfo.label || "待办";
    var isHeld = Boolean((local && local.isHeld) || meta.held === true || meta.hold === true);
    var titleText = String(meta.title || meta.goal || tid || "未命名任务");
    var rawActor = String(meta.deliveredBy || meta.assignee || meta.actor || meta.roleId || "").trim();
    var actorLabel = rawActor ? friendlyHostName(rawActor.replace(/^(?:host|actor|worker):/i, ""), rawActor) : "未指派";
    var delivVer = typeof meta.deliveryVersion === "string" ? meta.deliveryVersion.trim() : "";
    var nodeId = String(meta.nodeId || "").trim();
    var nodeTitle = "";
    var bpNodes = (state.wbState && state.wbState.blueprint && Array.isArray(state.wbState.blueprint.nodes))
      ? state.wbState.blueprint.nodes : [];
    for (var bi = 0; bi < bpNodes.length; bi += 1) {
      if (bpNodes[bi] && bpNodes[bi].id === nodeId) {
        nodeTitle = String(bpNodes[bi].title || nodeId).trim();
        break;
      }
    }
    var timeLabel = meta.deliveredAt
      ? ("交付 " + formatTime(meta.deliveredAt))
      : (meta.updatedAt ? ("更新 " + formatTime(meta.updatedAt)) : (meta.createdAt ? ("创建 " + formatTime(meta.createdAt)) : "--"));

    var rvObj = (detail && detail.reviewState && typeof detail.reviewState === "object")
      ? detail.reviewState
      : ((meta.reviewState && typeof meta.reviewState === "object") ? meta.reviewState : null);
    var rvStateStr = rvObj ? String(rvObj.state || "").toLowerCase() : "";
    var currentDir = (rvObj && rvObj.currentDirection && typeof rvObj.currentDirection === "object")
      ? rvObj.currentDirection : null;

    var ovProjForPeek = null;
    var ovListForPeek = (state.workspacesOverview && Array.isArray(state.workspacesOverview.projects))
      ? state.workspacesOverview.projects : [];
    for (var opi = 0; opi < ovListForPeek.length; opi += 1) {
      if (ovListForPeek[opi] && ws && sameWorkspace(ovListForPeek[opi].workspaceDir, ws)) {
        ovProjForPeek = ovListForPeek[opi];
        break;
      }
    }
    var inOvStale = Boolean(ovProjForPeek && Array.isArray(ovProjForPeek.staleInReviewTicketIds) && ovProjForPeek.staleInReviewTicketIds.indexOf(tid) >= 0);
    var inOvUnverified = Boolean(ovProjForPeek && Array.isArray(ovProjForPeek.unverifiedInReviewTicketIds) && ovProjForPeek.unverifiedInReviewTicketIds.indexOf(tid) >= 0);
    var ovStaleUnknown = Boolean(ovProjForPeek && ovProjForPeek.staleInReviewCount === null);

    var hasSubmittedVersion = Boolean(delivVer) && rvStateStr !== "not_submitted";
    var isFilesChanged = Boolean(hasSubmittedVersion && rvStateStr === "files_changed");
    var isDirectionStale = Boolean(
      hasSubmittedVersion && (
        (detail && (detail.directionCurrent === false || detail.stale === true))
        || meta.directionCurrent === false
        || meta.stale === true
        || meta.directionChanged === true
        || meta.basisChanged === true
        || (rvObj && (rvObj.stale === true || rvStateStr === "stale_direction" || rvStateStr === "direction_changed" || rvStateStr === "basis_changed" || rvStateStr === "awaiting_retest"))
        || (meta.lastVerification && meta.lastVerification.staleForCurrentVersion === true)
        || inOvStale
      )
    );
    var isDirectionUnverified = Boolean(hasSubmittedVersion && !isDirectionStale && !isFilesChanged && (inOvUnverified || (colKey === "inReview" && ovStaleUnknown)));
    var needsDirectionCaution = Boolean(isDirectionStale || isFilesChanged || isDirectionUnverified || (hasSubmittedVersion && currentDir));

    var statusPillCls = colKey === "done" ? "ok" : (colKey === "blocked" ? "alert" : (colKey === "inReview" ? "amber" : ""));
    var headerBadgesHtml = '<span class="pill-chip ' + statusPillCls + '">' + escapeHtml(colLabel) + '</span>';
    if (meta.lastVerification && meta.lastVerification.verdict) {
      var lv = meta.lastVerification;
      var lvPassFresh = lv.verdict === "pass" && !lv.staleForCurrentVersion && !needsDirectionCaution;
      headerBadgesHtml += '<span class="pill-chip ' + (lvPassFresh ? 'ok' : 'amber') + '">' +
        escapeHtml(lvPassFresh ? "已通过" : (lv.verdict === "fail" ? "未通过" : "待复验")) +
      '</span>';
    }
    if (rvObj && rvObj.label && (hasSubmittedVersion || rvStateStr === "not_submitted")) {
      headerBadgesHtml += '<span class="pill-chip' + (rvStateStr === "not_submitted" ? '' : ' amber') + '">' + escapeHtml(sanitizePlainCopy(rvObj.label)) + '</span>';
    } else if (isFilesChanged) {
      headerBadgesHtml += '<span class="pill-chip amber">交付文件已变动</span>';
    } else if (isDirectionStale) {
      headerBadgesHtml += '<span class="pill-chip amber">方向变更待核对</span>';
    } else if (isDirectionUnverified) {
      headerBadgesHtml += '<span class="pill-chip amber">方向待核对</span>';
    }
    if (meta.reworkCount > 0) headerBadgesHtml += '<span class="pill-chip amber">第 ' + meta.reworkCount + ' 轮返工</span>';
    if (isHeld) headerBadgesHtml += '<span class="pill-chip amber">待确认开始</span>';

    var metaGridHtml =
      '<div class="peek-ticket-meta-grid">' +
        '<div class="peek-ticket-meta-item">' +
          '<span class="peek-ticket-meta-label">工单编号</span>' +
          '<span class="peek-ticket-meta-val exo-mono">' + escapeHtml(tid) + '</span>' +
        '</div>' +
        '<div class="peek-ticket-meta-item">' +
          '<span class="peek-ticket-meta-label">执行者</span>' +
          '<span class="peek-ticket-meta-val">' + escapeHtml(actorLabel) + '</span>' +
        '</div>' +
        '<div class="peek-ticket-meta-item">' +
          '<span class="peek-ticket-meta-label">交付版本</span>' +
          '<span class="peek-ticket-meta-val exo-mono">' + escapeHtml(delivVer || "尚未交付") + '</span>' +
        '</div>' +
        '<div class="peek-ticket-meta-item">' +
          '<span class="peek-ticket-meta-label">时间记录</span>' +
          '<span class="peek-ticket-meta-val exo-num">' + escapeHtml(timeLabel) + '</span>' +
        '</div>' +
        (nodeId
          ? '<div class="peek-ticket-meta-item" style="grid-column:1/-1">' +
              '<span class="peek-ticket-meta-label">关联方案章节</span>' +
              '<span class="peek-ticket-meta-val" title="' + escapeHtml(nodeTitle || nodeId) + '">' + escapeHtml(nodeTitle || nodeId) + '</span>' +
            '</div>'
          : '') +
      '</div>';

    var directionCalloutHtml = "";
    if (needsDirectionCaution || (!hasSubmittedVersion && currentDir)) {
      var dirMetaBits = [];
      if (currentDir && currentDir.key) dirMetaBits.push(String(currentDir.key));
      if (currentDir && currentDir.at) dirMetaBits.push(formatTime(currentDir.at));
      var dirSummaryText = (currentDir && currentDir.summary) ? String(currentDir.summary).trim() : "";
      var dirQuoteText = (currentDir && currentDir.quote) ? String(currentDir.quote).trim() : "";
      var dirSameText = Boolean(dirSummaryText && dirQuoteText && dirSummaryText.replace(/\s+/g, " ") === dirQuoteText.replace(/\s+/g, " "));
      var dirChapterSummary = (rvObj && rvObj.chapterSummary) ? String(rvObj.chapterSummary).trim() : "";
      var dirHeading = !hasSubmittedVersion
        ? "本章最近决定（开发参考）"
        : (isFilesChanged ? "交付文件已有变动（核对参考）" : "本章最近决定（核对参考）");
      var dirFootnote = !hasSubmittedVersion
        ? "该工单尚未正式交卷，当前无可对比的历史交付版本；以上为本章节最新决定供执行参考。"
        : (isFilesChanged
          ? "本版交付文件在送验后已有改动，请核对最新文件与使用说明后再决定验收或退回。"
          : (currentDir
            ? "此处展示本章节最近一条决定供对照参考，请自行核对本版交付与当前方案是否一致后再决定验收或退回。"
            : "当前交付尚未确认与最新方案依据一致，建议先核对关联方案章节后再决定是否验收通过。"));
      directionCalloutHtml =
        '<div class="peek-direction-callout">' +
          '<div class="peek-direction-callout-head">' +
            '<span class="peek-direction-title">' + escapeHtml(dirHeading) + '</span>' +
            (dirMetaBits.length > 0 ? '<span class="peek-direction-meta exo-num">' + escapeHtml(dirMetaBits.join(" · ")) + '</span>' : '') +
          '</div>' +
          (dirSummaryText ? '<div class="peek-direction-body" style="font-weight:560">' + escapeHtml(dirSummaryText) + '</div>' : '') +
          (dirQuoteText && !dirSameText ? '<blockquote style="margin:0;padding:6px 9px;border-left:2.5px solid var(--exo-amber);background:var(--exo-bg-surface);border-radius:0 6px 6px 0;font-size:12.5px;color:var(--exo-ink-primary);line-height:1.5">' + escapeHtml(dirQuoteText) + '</blockquote>' : '') +
          (!dirSummaryText && !dirQuoteText && dirChapterSummary
            ? '<div class="peek-direction-body">' + escapeHtml(dirChapterSummary) + '</div>'
            : '') +
          '<div class="peek-direction-meta">' + escapeHtml(dirFootnote) + '</div>' +
        '</div>';
    }

    var fetchStatusNote = "";
    if (isLoading && !detail) {
      fetchStatusNote = '<div style="font-size:12px;color:var(--exo-ink-tertiary)">正在读取完整工单文档…</div>';
    } else if (cached && (!cached.ok || cached.refreshFailed)) {
      var failHint = !cached.ok
        ? "读取完整工单详情失败，当前仅展示本地摘要。"
        : "刷新最新工单详情失败，当前仍显示上次读取内容。";
      fetchStatusNote =
        '<div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;padding:6px 10px;border-radius:var(--exo-radius-sm);background:var(--exo-amber-soft);font-size:12px;color:var(--exo-ink-secondary)">' +
          '<span>' + escapeHtml(failHint) + '</span>' +
          '<button type="button" class="btn-mini" data-ticket-peek-retry="' + escapeHtml(tid) + '"' + (isLoading ? ' disabled' : '') + '>' + (isLoading ? '正在重试…' : '重试读取') + '</button>' +
        '</div>';
    }

    // Section 1: Deliverables list (copyable relative paths)
    var deliverables = Array.isArray(meta.deliverables) ? meta.deliverables.filter(Boolean) : [];
    var delivHtml = deliverables.length > 0
      ? '<ul class="peek-deliverables-list">' + deliverables.map(function (fp) {
          var pStr = String(fp);
          return '<li class="peek-deliverable-item">' +
            '<span style="min-width:0;overflow-wrap:anywhere">' + escapeHtml(pStr) + '</span>' +
            '<button type="button" class="btn-mini" style="flex-shrink:0" data-ticket-peek-copy-path="' + escapeHtml(pStr) + '">复制</button>' +
          '</li>';
        }).join("") + '</ul>'
      : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂无交付文件清单。</div>';

    // Section 2: Ticket goal summary (ticketMd)
    var rawGoalMd = (detail && detail.ticketMd) || meta.goal || meta.task || "";
    var goalHtml = rawGoalMd
      ? '<div class="peek-ticket-md">' + renderSimpleMarkdownHtml(rawGoalMd) + '</div>'
      : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">' + (isLoading ? '正在加载任务目标…' : '暂无任务目标全文。') + '</div>';

    // Section 3: Usage & verification guide (usageGuideMd)
    var rawGuideMd = (detail && detail.usageGuideMd) || "";
    var guideHtml = rawGuideMd
      ? '<div class="peek-ticket-md">' + renderSimpleMarkdownHtml(rawGuideMd) + '</div>'
      : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">' + (isLoading ? '正在加载使用说明…' : '暂无使用与复验说明。') + '</div>';

    // Section 4: Latest verification record (lastVerification + reviewMd)
    var reviewParts = [];
    if (meta.lastVerification && typeof meta.lastVerification === "object") {
      var lastV = meta.lastVerification;
      var vLabel = lastV.verdict === "pass" ? "通过" : (lastV.verdict === "fail" ? "未通过" : (lastV.verdict === "blocked" ? "受阻" : "待复验"));
      var vMeta = [
        lastV.actor ? friendlyHostName(String(lastV.actor).replace(/^(?:host|actor|qa):/i, ""), String(lastV.actor)) : "",
        lastV.testedVersion ? ("版本 " + lastV.testedVersion) : "",
        lastV.at ? formatTime(lastV.at) : ""
      ].filter(Boolean).join(" · ");
      reviewParts.push(
        '<div style="padding:8px 10px;border-radius:var(--exo-radius-sm);background:var(--exo-bg-canvas);display:flex;flex-direction:column;gap:4px">' +
          '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap">' +
            '<span class="pill-chip ' + (lastV.verdict === "pass" && !lastV.staleForCurrentVersion ? 'ok' : 'amber') + '">最近结论：' + escapeHtml(vLabel) + '</span>' +
            (vMeta ? '<span class="exo-num" style="font-size:11px;color:var(--exo-ink-tertiary)">' + escapeHtml(vMeta) + '</span>' : '') +
          '</div>' +
          (lastV.reportSummary ? '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.5">' + escapeHtml(sanitizePlainCopy(lastV.reportSummary)) + '</div>' : '') +
        '</div>'
      );
    }
    if (detail && detail.reviewMd) {
      reviewParts.push('<div class="peek-ticket-md">' + renderSimpleMarkdownHtml(detail.reviewMd) + '</div>');
    }
    var reviewHtml = reviewParts.length > 0
      ? reviewParts.join("")
      : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">' + (isLoading ? '正在加载验收记录…' : '暂无验收记录。') + '</div>';

    // Sticky Footer Action Bar
    var revBusy = Boolean(state.reviewingTicketIds && state.reviewingTicketIds[tid]);
    var relBusy = Boolean(state.releasingTicketIds && (state.releasingTicketIds[tid] || state.releasingTicketIds.__ALL__));
    var reworkOpen = Boolean(state.peekTicketReworkOpen && colKey === "inReview");
    var reworkBoxHtml = reworkOpen
      ? '<div id="peekTicketReworkBox" style="width:100%;display:flex;flex-direction:column;gap:6px;padding-bottom:6px;border-bottom:1px solid var(--exo-border-hairline)">' +
          '<input type="text" class="exo-input" id="peekTicketReworkInput" value="' + escapeHtml(state.peekTicketReworkDraft || "") + '" placeholder="输入退回返工的具体修改意见（选填）…" autocomplete="off" />' +
          '<div style="display:flex;justify-content:flex-end;gap:6px">' +
            '<button type="button" class="btn-mini primary" data-ticket-peek-rework-submit="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>' + (revBusy ? '提交中…' : '确认退回返工') + '</button>' +
            '<button type="button" class="btn-mini" data-ticket-peek-rework-cancel="1">取消</button>' +
          '</div>' +
        '</div>'
      : '';

    var primaryFooterBtns = [];
    if (colKey === "inReview") {
      // Demote 通过这版 to neutral secondary button when direction is stale or unverified
      var peekPassCls = needsDirectionCaution ? "btn-mini" : "btn-mini primary";
      var peekPassTitle = needsDirectionCaution ? ' title="方向变更待核对：请先对照上方本章最近决定或跳去方案章节确认后再点通过这版"' : '';
      primaryFooterBtns.push('<button type="button" class="' + peekPassCls + '"' + peekPassTitle + ' data-review-ticket-pass="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>' + (revBusy ? '提交中…' : '通过这版') + '</button>');
      primaryFooterBtns.push('<button type="button" class="btn-mini" data-ticket-peek-rework-toggle="' + escapeHtml(tid) + '"' + (revBusy ? ' disabled' : '') + '>' + (reworkOpen ? '收起返工原因' : '退回返工') + '</button>');
    }
    if (isHeld) {
      primaryFooterBtns.push('<button type="button" class="btn-mini primary" data-ticket-release="' + escapeHtml(tid) + '"' + (relBusy ? ' disabled' : '') + '>' + (relBusy ? '启动中…' : '开始执行') + '</button>');
    }

    var footerHtml =
      '<div class="peek-sticky-footer">' +
        reworkBoxHtml +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          primaryFooterBtns.join("") +
          '<button type="button" class="btn-mini" data-ticket-peek-jump-node="' + escapeHtml(nodeId) + '">' + (nodeId ? '跳到关联方案章节' : '查看方案大纲') + '</button>' +
          '<button type="button" class="btn-mini" data-ticket-peek-copy-handoff="' + escapeHtml(tid) + '">复制任务交接摘要</button>' +
        '</div>' +
      '</div>';

    bodyEl.innerHTML =
      '<div class="peek-ticket-section">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' + headerBadgesHtml + '</div>' +
        '<div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary);line-height:1.4;overflow-wrap:anywhere">' + escapeHtml(titleText) + '</div>' +
        metaGridHtml +
        directionCalloutHtml +
        fetchStatusNote +
      '</div>' +
      '<div class="peek-ticket-section">' +
        '<div class="peek-ticket-section-title">交付文件清单' + (deliverables.length > 0 ? ('（' + deliverables.length + ' 份）') : '') + '</div>' +
        delivHtml +
      '</div>' +
      ((isDirectionStale || isFilesChanged)
        ? '<div class="peek-ticket-section">' +
            '<details class="peek-old-goal-fold">' +
              '<summary style="cursor:pointer;font-size:12px;font-weight:600;color:var(--exo-ink-secondary);padding:4px 0">交付时的要求（旧）· 以顶部最新要求为准（点击展开）</summary>' +
              '<div style="margin-top:6px">' + goalHtml + '</div>' +
            '</details>' +
          '</div>'
        : '<div class="peek-ticket-section">' +
            '<div class="peek-ticket-section-title">任务目标摘要</div>' +
            goalHtml +
          '</div>') +
      '<div class="peek-ticket-section">' +
        '<div class="peek-ticket-section-title">使用与复验说明</div>' +
        guideHtml +
      '</div>' +
      '<div class="peek-ticket-section">' +
        '<div class="peek-ticket-section-title">' + (needsDirectionCaution ? '最近验收记录（旧版原话）' : '最近验收记录') + '</div>' +
        reviewHtml +
      '</div>' +
      footerHtml;

    // Bind local interactive controls inside ticket Side Peek (without touching delegated review-pass / ticket-release buttons)
    var freshReworkInp = $("peekTicketReworkInput");
    if (freshReworkInp) {
      freshReworkInp.oninput = function () { state.peekTicketReworkDraft = freshReworkInp.value; };
      freshReworkInp.onkeydown = function (ev) {
        if (ev && ev.key === "Enter" && !ev.isComposing) {
          ev.preventDefault();
          submitTicketPeekRework(tid, freshReworkInp.value);
        }
      };
      if (wasEditingRework && typeof freshReworkInp.focus === "function") {
        freshReworkInp.focus();
      }
    }
    if (typeof bodyEl.querySelectorAll === "function") {
      var copyPathBtns = bodyEl.querySelectorAll("[data-ticket-peek-copy-path]");
      for (var cp = 0; cp < copyPathBtns.length; cp += 1) {
        (function (btn) {
          btn.onclick = function () {
            copyToClipboard(btn.getAttribute("data-ticket-peek-copy-path"), "已复制文件路径");
          };
        })(copyPathBtns[cp]);
      }
      var rwToggle = bodyEl.querySelector("[data-ticket-peek-rework-toggle]");
      if (rwToggle) {
        rwToggle.onclick = function () {
          state.peekTicketReworkOpen = !state.peekTicketReworkOpen;
          renderSidePeek();
          var inpAfter = $("peekTicketReworkInput");
          if (state.peekTicketReworkOpen && inpAfter && typeof inpAfter.focus === "function") inpAfter.focus();
        };
      }
      var rwCancel = bodyEl.querySelector("[data-ticket-peek-rework-cancel]");
      if (rwCancel) {
        rwCancel.onclick = function () {
          state.peekTicketReworkOpen = false;
          renderSidePeek();
        };
      }
      var rwSubmit = bodyEl.querySelector("[data-ticket-peek-rework-submit]");
      if (rwSubmit) {
        rwSubmit.onclick = function () {
          submitTicketPeekRework(tid);
        };
      }
      var copyHandoffBtn = bodyEl.querySelector("[data-ticket-peek-copy-handoff]");
      if (copyHandoffBtn) {
        copyHandoffBtn.onclick = function () {
          copyTicketHandoffSummary(tid);
        };
      }
      var retryDetailBtn = bodyEl.querySelector("[data-ticket-peek-retry]");
      if (retryDetailBtn) {
        retryDetailBtn.onclick = function () {
          var liveDraft = $("peekTicketReworkInput");
          if (liveDraft && typeof liveDraft.value === "string") {
            state.peekTicketReworkDraft = liveDraft.value;
          }
          fetchTicketDetail(tid, ws, true);
          renderSidePeek();
        };
      }
      var jumpNodeBtn = bodyEl.querySelector("[data-ticket-peek-jump-node]");
      if (jumpNodeBtn) {
        jumpNodeBtn.onclick = function () {
          var targetNode = jumpNodeBtn.getAttribute("data-ticket-peek-jump-node") || "";
          if (typeof jumpToBlueprintNode === "function") jumpToBlueprintNode(targetNode);
        };
      }
    }
    return;
  }

  if (state.peekMode === "playbook") {
    ensurePlaybooksViewState();
    var pbPath = String(state.peekPlaybookId || state.peekPlaybookPath || (spObj && spObj.kind === "playbook" && spObj.path) || "").trim();
    state.peekPlaybookId = pbPath;
    state.peekPlaybookPath = pbPath;
    state.sidePeek = { kind: "playbook", path: pbPath };
    if (typeof bodyEl.setAttribute === "function") bodyEl.setAttribute("data-peek-rendered-id", pbPath);
    var pbItem = (state.peekPlaybookItem && state.peekPlaybookItem.path === pbPath)
      ? state.peekPlaybookItem
      : (typeof findPlaybookByPath === "function" ? findPlaybookByPath(pbPath) : null);
    if (!pbItem && pbPath) {
      var effList = getEffectivePlaybookItemsForView();
      for (var ei = 0; ei < effList.length; ei += 1) {
        if (effList[ei] && effList[ei].path === pbPath) { pbItem = effList[ei]; break; }
      }
    }
    var pbLoading = Boolean(pbPath && state.playbookLoadingPath === pbPath);
    var isRoleCard = Boolean(pbItem && pbItem.kind === "role");
    titleEl.textContent = pbItem ? ((isRoleCard ? "角色卡 · " : "情景卡 · ") + (pbItem.title || pbPath)) : "情景卡与角色卡";
    if (!pbItem) {
      bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">未找到该情景卡或角色卡。</div>';
      return;
    }
    var cachedBody = (state.playbookBodyByPath && typeof state.playbookBodyByPath[pbPath] === "string")
      ? state.playbookBodyByPath[pbPath] : "";
    var pbBody = cachedBody || (typeof pbItem.body === "string" ? pbItem.body : (typeof pbItem.content === "string" ? pbItem.content : ""));
    var pbScopes = Array.isArray(pbItem.appliesTo) && pbItem.appliesTo.length > 0 ? pbItem.appliesTo.join(" · ") : "全部项目";
    var pbReadOnly = Boolean(pbItem.fromMemoryFallback || state.playbooksApiUnavailable);
    var pbVer = String(pbItem.version || "");
    var pbTitle = String(pbItem.title || pbPath);
    var pbMetaAttrs = ' data-playbook-path="' + escapeHtml(pbPath) + '" data-playbook-version="' + escapeHtml(pbVer) + '" data-playbook-title="' + escapeHtml(pbTitle) + '"';
    bodyEl.innerHTML =
      '<div class="peek-ticket-section">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<span class="pill-chip ' + (isRoleCard ? 'host' : 'teal') + '">' + (isRoleCard ? '角色卡' : '情景卡') + '</span>' +
          '<span class="pill-chip">适用：' + escapeHtml(pbScopes) + '</span>' +
          (pbReadOnly ? '<span class="pill-chip">只读</span>' : '') +
        '</div>' +
        '<div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary);line-height:1.4">' + escapeHtml(pbTitle) + '</div>' +
        (pbItem.summary ? '<div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.55">' + escapeHtml(pbItem.summary) + '</div>' : '') +
      '</div>' +
      '<div class="peek-ticket-section">' +
        '<div class="peek-ticket-section-title">正文内容</div>' +
        (pbLoading && !pbBody
          ? '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">正在读取完整正文…</div>'
          : (pbBody
            ? '<div class="peek-ticket-md">' + renderSimpleMarkdownHtml(pbBody) + '</div>'
            : '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">暂无正文内容。</div>')) +
      '</div>' +
      '<div class="peek-ticket-section">' +
        '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">纯文本位置</span><span class="exo-mono" style="font-size:11.5px;word-break:break-all">' + escapeHtml(pbPath) + '</span></div>' +
        '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">最近更新</span><span class="exo-num" style="font-size:12px">' + escapeHtml(pbItem.updatedAt ? formatTime(pbItem.updatedAt) : "已同步") + '</span></div>' +
      '</div>' +
      '<div class="peek-sticky-footer">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
          '<button type="button" class="btn-mini primary" data-playbook-copy="' + escapeHtml(pbPath) + '" data-playbook-action="copy"' + pbMetaAttrs + '>复制给 AI</button>' +
          (!pbReadOnly ? '<button type="button" class="btn-mini" data-playbook-edit="' + escapeHtml(pbPath) + '" data-playbook-action="edit"' + pbMetaAttrs + '>编辑卡片</button>' : '') +
          (!pbReadOnly ? '<button type="button" class="btn-mini" data-playbook-delete="' + escapeHtml(pbPath) + '" data-playbook-action="delete"' + pbMetaAttrs + '>删除</button>' : '') +
        '</div>' +
      '</div>';
    return;
  }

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
          '<span>正从方案对比追问原会话</span>' +
          '<button type="button" class="btn-mini primary" data-return-compare="' + escapeHtml(state.compareReturnId) + '">&#8592; 回到方案对比</button>' +
        '</div>'
      : '';

    bodyEl.innerHTML =
      compareBackBanner +
      '<div class="peek-seg">' +
        '<button type="button" class="peek-seg-btn' + (mode === "direct" ? ' is-active' : '') + '" data-peek-relay-mode="direct">发消息拿回复</button>' +
        '<button type="button" class="peek-seg-btn' + (mode === "handoff" ? ' is-active' : '') + '" data-peek-relay-mode="handoff">留个便笺</button>' +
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

  if (state.peekMode === "external_doc") {
    var extSt = typeof ensureExtSourcesState === "function" ? ensureExtSourcesState() : (state.extSources || {});
    var rdr = extSt.reader || null;
    titleEl.textContent = rdr && rdr.sourceLabel ? ("只读文档 · " + rdr.sourceLabel) : "只读外部文档";
    if (!rdr) {
      bodyEl.innerHTML = '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">未选中外部文档。</div>';
      return;
    }
    var rangeLabel = (rdr.lineStart && rdr.lineEnd)
      ? ("第 " + rdr.lineStart + "–" + rdr.lineEnd + " 行" + (rdr.totalLines ? (" / 共 " + rdr.totalLines + " 行") : ""))
      : "";
    bodyEl.innerHTML =
      '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">' +
        '<span class="pill-chip ok">来自：' + escapeHtml(rdr.sourceLabel || rdr.sourceId || "本机知识源") + ' · 只读</span>' +
        (rangeLabel ? '<span class="pill-chip">' + escapeHtml(rangeLabel) + '</span>' : '') +
      '</div>' +
      '<div style="font-size:14px;font-weight:560;word-break:break-all">' + escapeHtml(rdr.title || rdr.path || "") + '</div>' +
      (rdr.loading
        ? '<div style="font-size:12.5px;color:var(--exo-ink-tertiary)">正在读取只读全文…</div>'
        : (rdr.error
          ? '<div style="font-size:12.5px;color:var(--exo-alert)">' + escapeHtml(rdr.error) + '</div>'
          : '<div style="padding:12px;border-radius:var(--exo-radius-md);background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-size:12.5px;line-height:1.65;white-space:pre-wrap;word-break:break-word">' + escapeHtml(rdr.content || "") + '</div>')) +
      (rdr.originPath ? '<div class="vitals-kv"><span style="color:var(--exo-ink-tertiary)">原文件路径</span><span class="exo-mono" style="font-size:11.5px;word-break:break-all">' + escapeHtml(rdr.originPath) + '</span></div>' : '') +
      (rdr.truncated && !rdr.loading ? '<div style="display:flex;justify-content:flex-end"><button type="button" class="btn-mini" data-ext-reader-more="1">继续向下阅读</button></div>' : '');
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
        '<span class="pill-chip ' + (mem.protected ? 'amber' : 'ok') + '">' + escapeHtml(mem.protected ? "核心偏好" : mem.label) + '</span>' +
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

  if (state.peekMode === "recall") {
    titleEl.textContent = "找回";
    var curTab = state.recallTab === "versions" ? "versions" : "files";
    var tabsHtml =
      '<div class="recall-peek-tabs" role="tablist" aria-label="找回分类">' +
        '<button type="button" class="recall-peek-tab' + (curTab === "files" ? ' is-active' : '') + '" data-recall-tab="files">近期成果</button>' +
        '<button type="button" class="recall-peek-tab' + (curTab === "versions" ? ' is-active' : '') + '" data-recall-tab="versions">历史改动</button>' +
      '</div>';

    var cleanPreviewTitle = function (raw) {
      return sanitizePlainCopy(String(raw || "项目成果").replace(/\bdsh-workbench-v2\b/gi, "外骨骼"));
    };
    var buildThumbUrl = function (wsDir, verId) {
      var base = state.daemonOrigin ? (state.daemonOrigin + API + "/preview") : (API + "/preview");
      var q = [];
      if (wsDir) q.push("workspaceDir=" + encodeURIComponent(wsDir));
      if (verId) q.push("versionId=" + encodeURIComponent(verId));
      q.push("raw=1", "itemIndex=0");
      return base + "?" + q.join("&");
    };

    var contentHtml = "";
    if (curTab === "files") {
      var curPreviews = (state.wbState && state.wbState.previews && Array.isArray(state.wbState.previews.versions))
        ? state.wbState.previews.versions : [];
      var recentAll = Array.isArray(state.recentPreviews) ? state.recentPreviews : [];
      var readyList = (Array.isArray(state.handoffReadyItems) ? state.handoffReadyItems : []).filter(function (it) { return it && it.acked !== true; });
      var fileItems = [];
      for (var cp = curPreviews.length - 1; cp >= Math.max(0, curPreviews.length - 8); cp -= 1) {
        var pv = curPreviews[cp];
        if (!pv) continue;
        var pvId = pv.versionId || pv.id || "";
        var pvWs = getTargetWorkspaceDir();
        var pvTimeRaw = pv.createdAt || pv.updatedAt || pv.ts || pv.timestamp || "";
        var pvTimeStr = pvTimeRaw ? formatTime(pvTimeRaw) : "";
        var pvMetaPrefix = (pvTimeStr && pvTimeStr !== "--:--") ? (pvTimeStr + " · ") : "";
        fileItems.push(
          '<button type="button" class="recall-card-btn is-with-thumb" data-recall-open-preview="' + escapeHtml(pvId) + '" data-recall-ws="' + escapeHtml(pvWs) + '">' +
            '<div class="recall-thumb-wrap">' +
              '<img class="recall-thumb-img" src="' + escapeHtml(buildThumbUrl(pvWs, pvId)) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'grid\'" />' +
              '<span class="recall-thumb-fallback" style="display:none"><svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m21 15-5-5-9 9"/></svg></span>' +
            '</div>' +
            '<div class="recall-card-main">' +
              '<div class="recall-card-head"><strong>' + escapeHtml(cleanPreviewTitle(pv.label || pv.title || "当前项目预览")) + '</strong><span class="pill-chip ok">当前</span></div>' +
              '<div class="recall-card-sub">' + escapeHtml(pvMetaPrefix + "点击直接回到该版预览") + '</div>' +
            '</div>' +
          '</button>'
        );
      }
      for (var rp = 0; rp < recentAll.length && fileItems.length < 14; rp += 1) {
        var rItem = recentAll[rp];
        if (!rItem || (rItem.workspaceDir && sameWorkspace(rItem.workspaceDir, getTargetWorkspaceDir()))) continue;
        var rId = rItem.versionId || "";
        var rWs = rItem.workspaceDir || "";
        var rTimeRaw = rItem.createdAt || rItem.updatedAt || rItem.ts || rItem.timestamp || "";
        var rTimeStr = rTimeRaw ? formatTime(rTimeRaw) : "";
        var rMetaPrefix = (rTimeStr && rTimeStr !== "--:--") ? (rTimeStr + " · ") : "";
        fileItems.push(
          '<button type="button" class="recall-card-btn is-with-thumb" data-recall-open-preview="' + escapeHtml(rId) + '" data-recall-ws="' + escapeHtml(rWs) + '">' +
            '<div class="recall-thumb-wrap">' +
              '<img class="recall-thumb-img" src="' + escapeHtml(buildThumbUrl(rWs, rId)) + '" alt="" loading="lazy" onerror="this.style.display=\'none\';this.nextElementSibling.style.display=\'grid\'" />' +
              '<span class="recall-thumb-fallback" style="display:none"><svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="1.5"/><path d="m21 15-5-5-9 9"/></svg></span>' +
            '</div>' +
            '<div class="recall-card-main">' +
              '<div class="recall-card-head"><strong>' + escapeHtml(cleanPreviewTitle(rItem.label || rItem.title || "项目成果")) + '</strong><span class="pill-chip">' + escapeHtml(cleanHumanWorkspaceName(rItem.projectName, rWs)) + '</span></div>' +
              '<div class="recall-card-sub">' + escapeHtml(rMetaPrefix + "点击打开并回到原处") + '</div>' +
            '</div>' +
          '</button>'
        );
      }
      for (var ri = 0; ri < readyList.length; ri += 1) {
        var hItem = readyList[ri];
        fileItems.push(
          '<button type="button" class="recall-card-btn" data-ready-open="' + escapeHtml(hItem.handoffId || "") + '">' +
            '<div class="recall-card-head"><strong>' + escapeHtml(cleanPreviewTitle(hItem.title || "待查看成果")) + '</strong><span class="pill-chip teal">待看</span></div>' +
            '<div class="recall-card-sub">' + escapeHtml(sanitizePlainCopy((hItem.summaryLines && hItem.summaryLines[0]) || "点击跳回原讨论")) + '</div>' +
          '</button>'
        );
      }
      contentHtml =
        '<div class="recall-hint">忘了群名和助手名时，直接凭缩略图点回原处继续改。</div>' +
        (fileItems.length > 0
          ? '<div class="recall-card-list">' + fileItems.join("") + '</div>'
          : '<div class="recall-empty">当前还没有历史图集或成果预览。把图或文件拖进主舞台，改完后的每一版都会自动记在这里。</div>') +
        '<div class="recall-foot-actions">' +
          '<button type="button" class="btn-mini" data-jump-view="preview">打开完整预览</button>' +
          '<button type="button" class="btn-mini" data-jump-view="rooms">去群聊翻消息</button>' +
        '</div>';
    } else {
      var u = state.undo || {};
      var dirtyCnt = Number(u.dirtyFilesCount || 0);
      var commits = Array.isArray(u.commits) ? u.commits : [];
      var latestItem = commits.length > 0 ? commits[0] : null;
      var latestWhen = latestItem && (latestItem.at || latestItem.date) ? formatTime(latestItem.at || latestItem.date) : "";
      var latestLine = latestItem
        ? ((latestWhen && latestWhen !== "--:--" ? (latestWhen + " · ") : "") + sanitizePlainCopy(latestItem.subject || latestItem.message || "已保留改动快照"))
        : "还没有手工备份记录，点下方可随时留底。";
      contentHtml =
        '<div class="recall-hint">随时留底和退回上一步，只看人话摘要，不糊英文日志。</div>' +
        '<div class="recall-panel">' +
          '<div class="recall-card-head"><strong>当前文件夹备份</strong><span class="pill-chip ' + (dirtyCnt > 0 ? 'amber' : 'ok') + '">' + (dirtyCnt > 0 ? (dirtyCnt + ' 处未备份') : '暂无未备份改动') + '</span></div>' +
          '<div class="recall-card-sub" style="margin-top:5px">' + escapeHtml(latestLine) + '</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:10px">' +
            '<button type="button" class="btn-mini primary" data-take-snapshot="1">现在留一份备份</button>' +
            '<button type="button" class="btn-mini" data-jump-view="vault">查看全部历史</button>' +
          '</div>' +
        '</div>' +
        '<div class="recall-panel is-dashed">' +
          '<strong style="font-size:13px">接入更专业的文件管理软件</strong>' +
          '<div class="recall-card-sub" style="margin-top:4px">支持用你或朋友的文件管理软件整页替换这里，从当前版本直接进去、改完顺手回原话。</div>' +
          '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:9px">' +
            '<button type="button" class="btn-mini" data-copy-file-mgr-api="1">复制对接清单</button>' +
            '<button type="button" class="btn-mini" data-open-vault-ext-mount="1">在扩展里配置</button>' +
          '</div>' +
        '</div>';
    }
    bodyEl.innerHTML = tabsHtml + '<div class="recall-peek-body">' + contentHtml + '</div>';
    return;
  }

  if (state.peekMode === "vitals") {
    titleEl.textContent = "本机服务状态诊断";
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
