/* Exoskeleton Cockpit Client Views: Plain-Language Sanitizers, Unified Hosts, Topbar & Sessions Rail */
/* ===== Plain-Language Sanitizers & Role Visual Mapping ===== */
function sanitizePlainCopy(raw) {
  var s = String(raw == null ? "" : raw);
  if (!s) return "";
  s = s.replace(/反重力回合结束(?:[：:·•\-\s]*[^\n]*)?/g, "已完成本轮处理");
  s = s.replace(/winget\s+install\s+[^\n,;]+/gi, "请按远程通道指引安装客户端组件");
  s = s.replace(/普通文件夹\s*(?:无需|免)\s*Git\s*也能/gi, "普通文件夹也能");
  s = s.replace(/免\s*Git|无需\s*Git/gi, "普通文件夹也能");
  s = s.replace(/Git\s*仓库/gi, "代码仓库");
  s = s.replace(/与\s*可\s*借\s*模型/gi, "与可用模型");
  s = s.replace(/可\s*借\s*模型/gi, "可用模型");
  s = s.replace(/零\s*Tokens?/gi, "不消耗额度");
  s = s.replace(/零\s*API\s*Key/gi, "免填接口密钥");
  s = s.replace(/零凭据落盘/gi, "不保存登录凭据");
  s = s.replace(/建立\s*SHA-256\s*与版本基线/gi, "建立文件防改写校验");
  s = s.replace(/建立\s+SHA-256/gi, "建立文件校验值");
  s = s.replace(/检查\s*SHA-256/gi, "校验文件完整性");
  s = s.replace(/精简\s*Diff/gi, "精简改动摘要");
  s = s.replace(/TLS\s*\+\s*(?:exo-e2ee-v1|E2EE|端到端加密)(?:\s*(?:双重加密|双向隧道))?/gi, "双重加密通道");
  s = s.replace(/本地\s*Web\s*插件/gi, "本地网页扩展");
  s = s.replace(/第三方\s*Web\s*工具/gi, "第三方网页工具");
  s = s.replace(/本地回环\s*Web/gi, "本地网页服务");
  s = s.replace(/自签\s*pass/gi, "自检通过");
  s = s.replace(/纯话题\s*搭子空间/g, "纯话题空间");
  s = s.replace(/养搭子空间/g, "日常话题空间");
  s = s.replace(/右侧\s*随行卡/g, "右侧卡片");
  var rules = [
    ["NO_TOOL_CALL", "等待本轮返回"],
    ["ECONNREFUSED", "本地服务暂未响应"],
    ["ETIMEDOUT", "等待响应超时"],
    ["\\bGit\\b", "版本记录"],
    ["\\bMCP\\s*App\\b", "原生扩展"],
    ["\\bMCP\\b", "扩展协议"],
    ["\\bCDP\\b", "浏览器连接"],
    ["\\bHarness\\b", "工作台"],
    ["\\bSidecar\\b", "侧栏"],
    ["\\bmanifest\\b", "接入说明"],
    ["\\bTokens?\\b", "额度"],
    ["SHA-256", "文件校验值"],
    ["\\bDiff\\b", "改动对比"],
    ["\\bTLS\\b", "加密传输"],
    ["\\bJSON\\b", "配置"],
    ["\\bRPC\\b", "本地调用"],
    ["\\bstdio\\b", "命令行直连"],
    ["\\bSSE\\b", "实时推送"],
    ["\\bE2EE\\b", "端到端加密"],
    ["\\bfrpc?\\b", "公网中转"],
    ["\\bdaemon\\b", "本地核心"],
    ["\\bMarkdown\\b", "图文文档"],
    ["\\bpass\\b", "通过"],
    ["API\\s*Key", "接口密钥"],
    ["\\bAPI\\b", "接口"],
    ["\\bAgent\\b", "助手"],
    ["\\bbug\\b", "问题"],
    ["作战" + "室", "协作页"],
    ["词法" + "检索", "关键词查找"],
    ["外部向量" + "库", "外部智能检索"],
    ["向量" + "库", "智能检索库"],
    ["无向" + "量", "免配置"],
    ["器官" + "架", "工具列表"],
    ["改动" + "包", "项目摘要"],
    ["AI\\s*摆" + "上", "自动展示"],
    ["手边" + "工具", "右侧面板"],
    ["去原" + "窗", "打开"],
    ["借" + "模型", "可用模型"],
    ["\\+\\s*挂" + "上|\\+\\s*添" + "功能", "添加"],
    ["已留" + "底", "已备份"],
    ["随时" + "自取", "按需打开"],
    ["折中" + "合并", "合并两版"],
    ["退回" + "重测|打回补充" + "实测", "打回修改"],
    ["改坏" + "风险", "改动范围"],
    ["摸清" + "家底", "本机软件"],
    ["绝不擅自" + "决定", "由你最终确认"],
    ["总览与" + "大群", "全部项目"],
    ["全员聊天" + "大群|全员活跃" + "大群", "全员群聊"],
    ["搭" + "子空间", "话题空间"],
    ["养搭" + "子", "日常话题"],
    ["搭" + "子", "伙伴"],
    ["外骨骼" + "栏", "侧栏"],
    ["随行" + "工作板", "右侧面板"],
    ["随行" + "卡", "右侧卡片"],
    ["大屏(?:平权)?标签", "主区标签"],
    ["装配" + "模块", "全部功能"],
    ["装配", "添加"],
    ["改前轻量" + "快照", "历史版本"],
    ["改前无损" + "快照|改前" + "快照", "改前备份"],
    ["本地备份" + "快照", "本地备份"],
    ["一键拍" + "改前快照", "创建备份"],
    ["一键" + "撤回", "恢复上一步"],
    ["分歧拍" + "板", "分歧确认"],
    ["(?:待|停等)拍" + "板", "待确认"],
    ["点选拍" + "板选项", "点选确认项"],
    ["手机点拍" + "板", "手机确认"],
    ["远程拍" + "板", "远程确认"],
    ["再拍" + "板", "再确认"],
    ["拍" + "板台", "对比台"],
    ["与拍" + "板", "与确认"],
    ["拍" + "板", "确认"]
  ];
  for (var i = 0; i < rules.length; i += 1) {
    s = s.replace(new RegExp(rules[i][0], "gi"), rules[i][1]);
  }
  s = s.replace(/(普通文件夹){2,}/g, "普通文件夹");
  s = s.replace(/可可用模型/g, "可用模型");
  s = s.replace(/纯话题(?:话题)+空间/g, "纯话题空间");
  s = s.replace(/养话题空间/g, "日常话题空间");
  s = s.replace(/右侧(?:右侧)+卡片/g, "右侧卡片");
  s = s.replace(/([\u4e00-\u9fa5])[ \t]+([\u4e00-\u9fa5])/g, "$1$2");
  s = s.replace(/([\u4e00-\u9fa5])[ \t]+([\u4e00-\u9fa5])/g, "$1$2");
  return s;
}

function formatRelativeSec(sec) {
  var n = Number(sec);
  if (!isFinite(n) || n < 0) return "刚刚";
  if (n < 60) return Math.round(n) + "秒前";
  if (n < 3600) return Math.floor(n / 60) + "分钟前";
  return Math.floor(n / 3600) + "小时前";
}

function resolveRoleTheme(hostId, kind) {
  var id = String(hostId || "").toLowerCase();
  var k = String(kind || "").toLowerCase();
  if (k === "organ" || k === "tool" || id.indexOf("organ") >= 0) {
    return { cls: "role-tool", chip: "tool", abbr: "具", isOrgan: true };
  }
  if (id.indexOf("mobile") >= 0 || id.indexOf("shellmind") >= 0 || id.indexOf("phone") >= 0) {
    return { cls: "role-mobile", chip: "mobile", abbr: "机", isOrgan: false };
  }
  if (id === "web-ai" || id.indexOf("webai") >= 0 || id.indexOf("web_ai") >= 0) {
    return { cls: "role-webai", chip: "webai", abbr: "网", isOrgan: false };
  }
  if (id === "api-observer" || id === "api_observer" || id.indexOf("api-observer") >= 0) {
    return { cls: "role-api-observer", chip: "api-observer", abbr: "观", isOrgan: false };
  }
  if (id.indexOf("codex") >= 0) {
    return { cls: "role-codex", chip: "codex", abbr: "C", isOrgan: false };
  }
  if (id.indexOf("critic") >= 0 || id.indexOf("review") >= 0 || id.indexOf("blind") >= 0) {
    return { cls: "role-critic", chip: "critic", abbr: "审", isOrgan: false };
  }
  if (id.indexOf("dsh") >= 0 || id.indexOf("deepseek") >= 0 || id.indexOf("fast") >= 0) {
    return { cls: "role-fast", chip: "fast", abbr: "D", isOrgan: false };
  }
  return { cls: "role-host", chip: "host", abbr: "A", isOrgan: false };
}

function friendlyHostName(hostId, rawName) {
  var id = String(hostId || "").toLowerCase();
  if (id === "antigravity" || id === "agy") return "反重力";
  if (id === "dsh") return "DSH";
  if (id === "web-ai" || id === "webai" || id === "web_ai") return "网页 AI（浏览器）";
  if (id === "browser-cdp" || id === "browser") return "Edge & Chrome 浏览器";
  if (id === "workbuddy") return "WorkBuddy 助手";
  if (id === "vscode") return "VS Code 编辑器";
  if (id === "cursor") return "Cursor 编辑器";
  if (id === "claude-desktop") return "Claude 桌面版";
  if (id === "gemini-cli") return "Gemini 命令行";
  if (id === "shellmind-mobile") return "ShellMind 手机";
  if (id === "shellmind" || id === "mobile") return "ShellMind";
  if (id === "claude-code" || id === "claude") return "Claude Code";
  if (id === "api-observer" || id === "api_observer") return "API 观察员";
  if (id === "codex") return "Codex";
  return sanitizePlainCopy(String(rawName || hostId || "本地助手"));
}

function isUuidLikeSegment(seg) {
  var t = String(seg || "").trim();
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)
    || /^[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}$/i.test(t)
    || /^[0-9a-f]{16,64}$/i.test(t)
    || /^(?:p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})$/i.test(t);
}

function stripSystemCodeTokens(raw) {
  return String(raw || "")
    .replace(/\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}|p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})\b/gi, "")
    .replace(/\(\s*\)|（\s*）|\[\s*\]/g, "")
    .replace(/\s*[·•]\s*(?=[·•]|$)/g, "")
    .replace(/^[\s·•\-—:：]+|[\s·•\-—:：]+$/g, "")
    .trim();
}

function isHeartbeatSessionTitle(raw) {
  var t = String(raw || "").trim();
  if (!t) return false;
  return /^反重力推理心跳(?:\s*[·•\-]\s*第\s*\d+\s*轮)?$/i.test(t)
    || /反重力回合结束/i.test(t)
    || /NO_TOOL_CALL/i.test(t)
    || /^heartbeat(?:\s*[·•\-:#]\s*\S+)?$/i.test(t);
}

function isNoiseDisplayName(raw) {
  var t = String(raw || "").trim();
  if (!t) return true;
  if (isUuidLikeSegment(t)) return true;
  if (isHeartbeatSessionTitle(t)) return true;
  if (/^(?:default-workspace|scratch|desktop|brain)$/i.test(t)) return true;
  if (/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*[\\/]\s*scratch/i.test(t)) return true;
  return false;
}

function cleanHumanWorkspaceName(rawName, wsDir) {
  var rawCand = String(rawName || "").trim();
  if (/^group-[a-z0-9]{4,32}$/i.test(rawCand)) return "自建群聊";
  if (rawCand && !isNoiseDisplayName(rawCand)) {
    var cand = stripSystemCodeTokens(rawCand);
    if (cand && !isNoiseDisplayName(cand) && !/^[/\\]\s*(?:scratch|default-workspace)$/i.test(cand)) return cand;
  }
  var s = String(wsDir || "").trim().replace(/[\\/]+$/, "");
  if (!s) return "默认工作区";
  if (/^group-[a-z0-9]{4,32}$/i.test(s)) return "自建群聊";
  var parts = s.split(/[\\/]/).filter(Boolean);
  var last = parts[parts.length - 1] || "";
  var prev = parts.length >= 2 ? parts[parts.length - 2] : "";
  if (/^default-workspace$/i.test(last)) return "默认工作区";
  if (/^desktop$/i.test(last) && parts.some(function (seg) { return /^\.dsh$/i.test(seg); })) return "DSH 主窗口";
  if (/^scratch$/i.test(last) && isUuidLikeSegment(prev)) return "临时草稿";
  if (isUuidLikeSegment(last)) return "临时工作区";
  if (/^scratch$/i.test(last)) return "临时草稿";
  return stripSystemCodeTokens(last) || "默认工作区";
}

function lookupKnownWorkspaceName(wsDir) {
  if (!wsDir) return "";
  var target = String(wsDir).trim();
  var ovProjects = (state.workspacesOverview && Array.isArray(state.workspacesOverview.projects))
    ? state.workspacesOverview.projects : [];
  for (var i = 0; i < ovProjects.length; i += 1) {
    var p = ovProjects[i];
    if (p && p.workspaceDir && sameWorkspace(p.workspaceDir, target)) {
      var pn = String(p.projectName || p.name || "").trim();
      if (pn && !isNoiseDisplayName(pn)) return pn;
    }
  }
  var list = Array.isArray(state.workspaces) ? state.workspaces : [];
  for (var j = 0; j < list.length; j += 1) {
    var w = list[j];
    if (w && w.workspaceDir && sameWorkspace(w.workspaceDir, target)) {
      var wn = String(w.projectName || w.name || "").trim();
      if (wn && !isNoiseDisplayName(wn)) return wn;
    }
  }
  return "";
}

function workspaceBaseName(wsDir, preferredName) {
  var pref = String(preferredName || "").trim();
  if (pref && !isNoiseDisplayName(pref)) return pref;
  var known = lookupKnownWorkspaceName(wsDir);
  if (known) return known;
  return cleanHumanWorkspaceName(pref, wsDir);
}

function isEmptyOrBracketOnly(raw) {
  var t = String(raw || "").trim();
  if (!t) return true;
  return /^[\s()（）\[\]{}<>《》·•\-—_.:：,，。/\\]+$/.test(t);
}

function sanitizeSessionDisplayTitle(rawTitle, hostId, sessionObj) {
  var t = stripSystemCodeTokens(
    String(rawTitle || "").trim()
      .replace(/反重力回合结束[^\n)）]*/gi, "")
      .replace(/\bNO_TOOL_CALL\b/gi, "")
  );
  if (t && !isEmptyOrBracketOnly(t) && !isNoiseDisplayName(t)) return t;
  var hostLabel = friendlyHostName(hostId, hostId);
  var s = sessionObj && typeof sessionObj === "object" ? sessionObj : {};
  var sWs = String(s.workspaceDir || "").trim();
  if (String(hostId || "").toLowerCase() === "dsh" && /(?:^|[\\/])\.dsh[\\/]profiles[\\/]desktop$/i.test(sWs)) {
    return "DSH 主对话";
  }
  var proj = stripSystemCodeTokens(String(s.projectName || s.workspaceName || "").trim());
  if (!proj || isEmptyOrBracketOnly(proj) || isNoiseDisplayName(proj)) {
    proj = sWs ? workspaceBaseName(sWs) : "";
  }
  if (proj && !isEmptyOrBracketOnly(proj) && proj !== "默认工作区" && proj !== "临时草稿" && proj !== "临时工作区") {
    return hostLabel + " · " + proj;
  }
  return hostLabel ? (hostLabel + " · 活跃会话") : "活跃会话";
}

function buildMemoryRefsHtml(refs) {
  var list = Array.isArray(refs) ? refs : [];
  if (!list.length) return "";
  return '<div style="display:flex;flex-wrap:wrap;gap:5px;margin-top:6px">' + list.slice(0, 6).map(function (ref) {
    var p = String((ref && (ref.path || ref.id)) || "");
    var label = String((ref && (ref.title || ref.label)) || p || "记忆条目");
    var marked = Boolean(p && state.markedRefPaths[p]);
    return '<span class="pill-chip" style="gap:4px">' +
      '<span>' + escapeHtml(label) + '</span>' +
      (p && !marked
        ? '<button type="button" style="font-size:10.5px;color:var(--exo-amber);text-decoration:underline" data-mark-ref-stale="' + escapeHtml(p) + '">不准/过时</button>'
        : (marked ? '<span style="color:var(--exo-ink-tertiary)">已标过时</span>' : '')) +
    '</span>';
  }).join("") + '</div>';
}

/* ===== Collect Unified Live Hosts Truth ===== */
function getUnifiedHostsList() {
  var map = {};
  var order = [];
  function upsert(id, patch) {
    var k = String(id || "").trim().toLowerCase();
    if (!k) return;
    if (!map[k]) {
      map[k] = {
        hostId: k,
        label: friendlyHostName(k, patch.label),
        online: false,
        sessionCount: 0,
        sessions: [],
        models: [],
        isMobile: k === "shellmind" || k === "mobile",
        lastSeen: ""
      };
      order.push(k);
    }
    var target = map[k];
    if (patch.label) target.label = friendlyHostName(k, patch.label);
    if (patch.online === true) target.online = true;
    if (Array.isArray(patch.sessions) && patch.sessions.length > 0) {
      target.sessions = patch.sessions;
      target.sessionCount = patch.sessions.length;
    }
    if (typeof patch.sessionCount === "number" && patch.sessionCount > target.sessionCount) {
      target.sessionCount = patch.sessionCount;
    }
    if (Array.isArray(patch.models) && patch.models.length > 0) target.models = patch.models;
    if (patch.lastSeen) target.lastSeen = patch.lastSeen;
  }

  var caps = state.capabilities && Array.isArray(state.capabilities.connectedShells)
    ? state.capabilities.connectedShells : [];
  for (var i = 0; i < caps.length; i += 1) {
    var sh = caps[i];
    if (sh && sh.hostId) {
      upsert(sh.hostId, { label: sh.hostName || sh.hostId, online: sh.connected !== false });
    }
  }
  var sessHosts = Array.isArray(state.sessionHosts) ? state.sessionHosts : [];
  for (var j = 0; j < sessHosts.length; j += 1) {
    var h = sessHosts[j];
    if (!h || !h.hostId) continue;
    var sList = Array.isArray(h.sessions) ? h.sessions : [];
    upsert(h.hostId, {
      label: h.hostName || h.hostId,
      online: h.connected !== false && h.online !== false,
      sessions: sList,
      sessionCount: sList.length,
      models: Array.isArray(h.models) ? h.models : []
    });
  }
  var mHosts = Array.isArray(state.mobileHosts) ? state.mobileHosts : [];
  for (var m = 0; m < mHosts.length; m += 1) {
    var mh = mHosts[m];
    if (mh && mh.hostId) {
      upsert(mh.hostId, { label: mh.hostName || mh.hostId, online: mh.online !== false && mh.connected !== false });
    }
  }
  var mobOn = isMobileOnline();
  var mobConn = currentMobileConnection();
  upsert("shellmind", {
    label: "ShellMind",
    online: mobOn,
    sessionCount: mobOn ? 1 : 0,
    lastSeen: (mobConn && mobConn.lastVerifiedAt) || (state.mobileStatus && state.mobileStatus.lastSeenAt) || ""
  });

  if (!map["antigravity"]) {
    var detAgy = findDetectedHost("antigravity");
    if (detAgy && detAgy.detected) upsert("antigravity", { label: "反重力", online: Boolean(detAgy.connected) });
  }
  if (!map["codex"]) {
    var detCodex = findDetectedHost("codex");
    if (detCodex && detCodex.detected) upsert("codex", { label: "Codex", online: Boolean(detCodex.connected) });
  }
  if (!map["dsh"]) {
    var detDsh = findDetectedHost("dsh");
    if (detDsh && detDsh.detected) upsert("dsh", { label: "DSH", online: Boolean(detDsh.connected) });
  }
  if (state.apiObservers && Array.isArray(state.apiObservers.sessions) && state.apiObservers.sessions.length > 0) {
    if (!map["api-observer"] || !Array.isArray(map["api-observer"].sessions) || map["api-observer"].sessions.length === 0) {
      upsert("api-observer", {
        label: "API 观察员",
        online: true,
        sessions: state.apiObservers.sessions,
        sessionCount: state.apiObservers.sessions.length
      });
    }
  }
  if (state.webAiStatus) {
    var webSess = Array.isArray(state.webAiStatus.sessions) ? state.webAiStatus.sessions : [];
    var readyWeb = webSess.filter(function (ws) { return ws && ws.status === "ready"; });
    upsert("web-ai", {
      label: "网页 AI（浏览器）",
      online: readyWeb.length > 0,
      sessions: webSess.map(function (ws) {
        return {
          sessionId: ws.sessionId || ws.providerId,
          title: ws.label || ws.providerName || ws.providerId,
          status: ws.status,
          providerId: ws.providerId,
          busy: false
        };
      }),
      sessionCount: readyWeb.length
    });
    map["web-ai"].isWebAi = true;
  } else if (map["web-ai"]) {
    map["web-ai"].isWebAi = true;
  }

  var hostRank = { antigravity: 0, codex: 1, "api-observer": 2, dsh: 3, "claude-code": 4, "web-ai": 5, shellmind: 9, mobile: 9 };
  return order.map(function (k) { return map[k]; }).sort(function (a, b) {
    if (a.isMobile !== b.isMobile) return a.isMobile ? 1 : -1;
    if (a.isWebAi && !b.isWebAi && !b.isMobile && b.online && !a.online) return 1;
    if (b.isWebAi && !a.isWebAi && !a.isMobile && a.online && !b.online) return -1;
    if (a.online !== b.online) return a.online ? -1 : 1;
    var ra = Object.prototype.hasOwnProperty.call(hostRank, a.hostId) ? hostRank[a.hostId] : 5;
    var rb = Object.prototype.hasOwnProperty.call(hostRank, b.hostId) ? hostRank[b.hostId] : 5;
    if (ra !== rb) return ra - rb;
    return a.label.localeCompare(b.label);
  });
}

function findDetectedHost(id) {
  var items = state.onboarding && Array.isArray(state.onboarding.items) ? state.onboarding.items : [];
  for (var i = 0; i < items.length; i += 1) {
    if (items[i] && items[i].id === id) return items[i];
  }
  return null;
}

function isMobileOnline() {
  var current = currentMobileConnection();
  if (current.deviceId) return true;
  if (current.lost) return false;
  var mc = state.wbState && state.wbState.mobileCompanion;
  if (mc && ((mc.companionLinkState && mc.companionLinkState.status === "connected") || (mc.mobileDevice && mc.mobileDevice.online))) return true;
  var ms = state.mobileStatus;
  if (ms && (ms.connected === true || ms.online === true)) return true;
  if (ms && Array.isArray(ms.devices) && ms.devices.some(function (d) { return d && d.online === true; })) return true;
  var ob = findDetectedHost("shellmind");
  return Boolean(ob && ob.connected);
}

/* ===== Render Topbar Live Host Capsules & Cross-Workspace Badges ===== */
function getGlobalPendingCount() {
  var curGate = getCurrentHomeGate();
  var ov = state.workspacesOverview;
  var ovCount = ov && typeof ov.needHumanCount === "number" ? ov.needHumanCount : 0;
  var localCount = curGate.needHumanCount + curGate.handoffs.length;
  return Math.max(ovCount, localCount);
}

function positionHostStatusPopover() {
  var btn = $("hostStatusDropdownBtn");
  var pop = $("hostStatusPopover");
  if (!btn || !pop || !state.hostPopoverOpen || pop.classList.contains("hidden")) return;
  if (typeof btn.getBoundingClientRect !== "function") return;
  var rect = btn.getBoundingClientRect();
  var vw = (typeof window !== "undefined" && window.innerWidth) ? window.innerWidth : 1280;
  var popW = Math.min(320, Math.max(220, vw - 16));
  var right = Math.max(8, Math.round(vw - rect.right));
  if (vw - right - popW < 8) right = Math.max(8, Math.round(vw - popW - 8));
  var top = Math.max(46, Math.round(rect.bottom + 6));
  pop.style.left = "auto";
  pop.style.right = right + "px";
  pop.style.top = top + "px";
}

function renderTopbarHostCapsules() {
  var box = $("hostCapsules");
  var pop = $("hostStatusPopover");
  var dot = $("hostStatusDot");
  var txt = $("hostStatusText");
  var hosts = getUnifiedHostsList();
  var onlineHosts = hosts.filter(function (h) { return h.online; });
  var desktopOnline = onlineHosts.filter(function (h) { return !h.isMobile; });
  var mobileOn = isMobileOnline();

  if (dot) {
    dot.className = "status-dot " + (onlineHosts.length > 0 ? "pulse" : "muted");
  }
  if (txt) {
    if (onlineHosts.length > 0) {
      txt.textContent = onlineHosts.map(function (h) { return h.label; }).join(" · ") + " 在线";
    } else {
      txt.textContent = "本地就绪 · 未连接 AI";
    }
  }
  if (box) {
    var dotCls = onlineHosts.length > 0 ? "status-dot" : "status-dot muted";
    var labelText = onlineHosts.length > 0
      ? (desktopOnline.length > 0 ? ("已连 " + desktopOnline.length + " 个 AI") : "手机已连接")
      : "连接状态";
    var extraText = (desktopOnline.length > 0 && mobileOn) ? " · 手机" : "";
    var totalOnline = onlineHosts.length;
    box.innerHTML =
      '<button type="button" class="host-status-btn ' + (totalOnline > 0 ? 'is-online' : 'is-offline') + '" id="hostStatusDropdownBtn" aria-expanded="' + (state.hostPopoverOpen ? 'true' : 'false') + '" aria-controls="hostStatusPopover" title="查看本机 AI 与手机在线状态（' + totalOnline + ' 在线）">' +
        '<span class="' + dotCls + '"></span>' +
        '<span class="host-status-text">' + escapeHtml(labelText) + '<span class="host-status-extra">' + escapeHtml(extraText) + '</span></span>' +
        '<svg class="ic ic-xs host-status-caret" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>' +
      '</button>';
  }

  if (pop) {
    pop.classList.toggle("hidden", !state.hostPopoverOpen);
    if (state.hostPopoverOpen) {
      var rowsHtml = hosts.map(function (h) {
        var role = resolveRoleTheme(h.hostId, h.isMobile ? "mobile" : "host");
        var actionAttr = h.isMobile
          ? 'data-open-modal="pairModal"'
          : (h.isWebAi
            ? 'data-open-modal="webAiModal"'
            : 'data-open-host-peek="' + escapeHtml(h.hostId) + '"');
        var stLabel = h.online
          ? (h.isMobile ? "手机已连接" : (h.sessionCount > 0 ? (h.sessionCount + " 个会话在线") : "在线"))
          : "未连接";
        return '<button type="button" class="host-pop-row" ' + actionAttr + ' data-close-host-pop="1">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span class="pill-chip ' + (h.online ? 'ok' : '') + '">' + escapeHtml(stLabel) + '</span>' +
        '</button>';
      }).join("");

      pop.innerHTML =
        '<div class="host-pop-head">' +
          '<span>已连接 AI 与设备</span>' +
          '<span class="pill-chip ' + (onlineHosts.length > 0 ? 'ok' : '') + '">' + onlineHosts.length + ' 在线</span>' +
        '</div>' +
        '<div class="host-pop-list">' + (rowsHtml || '<div style="padding:8px;font-size:12px;color:var(--exo-ink-tertiary)">暂无检测到已连入软件</div>') + '</div>' +
        '<div class="host-pop-foot">' +
          '<button type="button" class="btn-mini" data-jump-view="local_apps" data-close-host-pop="1">本机软件</button>' +
          '<button type="button" class="btn-mini" data-open-modal="webAiModal" data-close-host-pop="1">网页版 AI</button>' +
          '<button type="button" class="btn-mini" data-open-modal="pairModal" data-close-host-pop="1">连接手机</button>' +
        '</div>';
      positionHostStatusPopover();
      if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
        window.requestAnimationFrame(positionHostStatusPopover);
      }
    }
  }
}

function renderGlobalBadges() {
  var total = getGlobalPendingCount();
  var wsBadge = $("wsGlobalBadge");
  if (wsBadge) {
    wsBadge.textContent = String(total);
    wsBadge.classList.toggle("hidden", total === 0);
  }
  var navHome = $("navHomeBadge");
  if (navHome) {
    navHome.textContent = String(total);
    navHome.classList.toggle("hidden", total === 0);
    navHome.classList.toggle("is-alert", total > 0);
  }
  var sentHome = $("sentinelHomeBadge");
  if (sentHome) {
    sentHome.textContent = String(total);
    sentHome.classList.toggle("hidden", total === 0);
  }
  var navRooms = $("navRoomsBadge");
  if (navRooms) {
    var needsCnt = Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman.length : 0;
    navRooms.textContent = String(needsCnt);
    navRooms.classList.toggle("hidden", needsCnt === 0);
    navRooms.classList.toggle("is-alert", needsCnt > 0);
  }
  var assetsCnt = (state.localAssets && Array.isArray(state.localAssets.harnesses))
    ? state.localAssets.harnesses.length : 0;
  if ($("navAssetsCount")) {
    $("navAssetsCount").textContent = String(assetsCnt);
    $("navAssetsCount").classList.toggle("hidden", assetsCnt === 0);
  }
  syncCollabNavVisibility();
}

/* ===== Sidebar Live Sessions Entity Rail ===== */
function renderSidebarSessions() {
  var box = $("sidebarSessionsBox");
  if (!box) return;
  var hosts = getUnifiedHostsList();
  if (!hosts.length) {
    box.innerHTML = '<div style="padding:6px 9px;font-size:12px;color:var(--exo-ink-tertiary)">暂无在线 AI 软件</div>';
    return;
  }
  box.innerHTML = hosts.map(function (h) {
    var role = resolveRoleTheme(h.hostId, h.isMobile ? "mobile" : "host");
    var dotCls = h.online ? "status-dot" : "status-dot muted";
    if (h.isMobile) {
      return '<div class="session-host-group">' +
        '<button type="button" class="session-host-row" data-open-modal="pairModal">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span class="pill-chip ' + (h.online ? 'ok' : '') + '">' + (h.online ? '已连接' : '配对') + '</span>' +
        '</button>' +
      '</div>';
    }
    if (h.isWebAi || h.hostId === "web-ai") {
      var webSubs = (Array.isArray(h.sessions) ? h.sessions : []).slice(0, 4).map(function (wsItem) {
        var sid = String(wsItem.sessionId || wsItem.id || "");
        var stLabel = wsItem.status === "ready" ? "在线" : "待验证";
        var webTitle = stripSystemCodeTokens(String(wsItem.title || wsItem.providerId || "").trim());
        if (isEmptyOrBracketOnly(webTitle) || isNoiseDisplayName(webTitle)) webTitle = "网页 AI · 活跃会话";
        return '<button type="button" class="session-sub-item" data-open-modal="webAiModal">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + escapeHtml(webTitle) + '</span>' +
            '<span class="session-sub-state">' + escapeHtml(stLabel) + '</span>' +
          '</span>' +
        '</button>';
      }).join("");
      return '<div class="session-host-group">' +
        '<button type="button" class="session-host-row" data-open-modal="webAiModal">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span class="pill-chip ' + (h.online ? 'ok' : 'teal') + '">' + (h.online ? (h.sessionCount + ' 在线') : '连接') + '</span>' +
        '</button>' +
        webSubs +
      '</div>';
    }
    var seenSid = {};
    var realUnique = [];
    var fallbackUnique = [];
    var rawSessions = Array.isArray(h.sessions) ? h.sessions : [];
    for (var si = 0; si < rawSessions.length; si += 1) {
      var sItem = rawSessions[si];
      if (!sItem) continue;
      var sKey = String(sItem.sessionId || sItem.id || ("idx-" + si));
      if (seenSid[sKey]) continue;
      seenSid[sKey] = true;
      var rawT = String(sItem.title || sItem.name || sItem.workspaceName || "").trim();
      var cleanTitle = sanitizeSessionDisplayTitle(rawT, h.hostId, sItem);
      if (isEmptyOrBracketOnly(cleanTitle)) cleanTitle = "活跃会话";
      if (isHeartbeatSessionTitle(rawT)) {
        if (fallbackUnique.length === 0) fallbackUnique.push({ s: sItem, sid: sKey, baseTitle: cleanTitle });
      } else {
        realUnique.push({ s: sItem, sid: sKey, baseTitle: cleanTitle });
      }
    }
    var allUnique = realUnique.length > 0 ? realUnique : fallbackUnique;
    var deduped = allUnique.slice(0, 4);
    var hiddenCount = Math.max(0, allUnique.length - deduped.length);
    var titleCounts = {};
    for (var ci = 0; ci < deduped.length; ci += 1) {
      var bt = deduped[ci].baseTitle;
      titleCounts[bt] = (titleCounts[bt] || 0) + 1;
    }
    var subsHtml = deduped.map(function (entry, entryIdx) {
      var s = entry.s;
      var sid = entry.sid;
      var title = isEmptyOrBracketOnly(entry.baseTitle) ? "活跃会话" : entry.baseTitle;
      if (titleCounts[title] > 1) {
        var modelHint = s.model ? stripSystemCodeTokens(String(s.model).trim()) : "";
        var projHint = s.projectName ? stripSystemCodeTokens(String(s.projectName).trim()) : "";
        var hintTag = !isEmptyOrBracketOnly(modelHint)
          ? modelHint
          : (!isEmptyOrBracketOnly(projHint) && title.indexOf(projHint) < 0 ? projHint : ("会话 " + (entryIdx + 1)));
        if (hintTag) title = title + " (" + hintTag + ")";
      }
      var busy = s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING";
      var lanes = getMergedCollabLanes();
      var matchedLane = lanes.find(function (l) {
        return l && ((l.targetSessionId && l.targetSessionId === sid) || (l.name && title && l.name.indexOf(title.slice(0, 8)) >= 0));
      });
      var waitingItem = (Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman : []).find(function (n) {
        return n && n.from && (n.from.indexOf(sid.slice(0, 8)) >= 0 || (title && n.from.indexOf(title.slice(0, 8)) >= 0));
      });
      var stateLabel = waitingItem ? "等你指示" : (busy ? "运行中" : (matchedLane && matchedLane.laneState === "active" ? "干活中" : "传话"));
      var stateStyle = waitingItem ? ' style="color:var(--exo-amber);font-weight:600"' : (busy ? ' style="color:var(--exo-brand-accent-ink);font-weight:600"' : '');
      var liveStatusText = (s.statusText && String(s.statusText).trim() !== "待命中")
        ? sanitizePlainCopy(String(s.statusText).trim())
        : "";
      var detailText = waitingItem
        ? ("等你指示：" + String(waitingItem.summary || "需要拍板").slice(0, 26))
        : (matchedLane && matchedLane.step
          ? String(matchedLane.step).slice(0, 28)
          : (busy ? (liveStatusText || (s.projectName ? ("正在「" + s.projectName + "」处理任务") : "正在运行处理任务")) : ""));
      var tip = waitingItem
        ? ("群里等你指示：" + String(waitingItem.summary || ""))
        : (matchedLane && matchedLane.step ? ("当前步骤：" + matchedLane.step) : (busy ? (liveStatusText || "正在运行处理任务") : "点击查看或传话"));
      var detailCls = waitingItem ? "session-sub-detail is-waiting" : (busy ? "session-sub-detail is-working" : "session-sub-detail");
      return '<button type="button" class="session-sub-item' + (detailText ? ' has-detail' : '') + '" title="' + escapeHtml(tip) + '" data-open-session-peek="' + escapeHtml(h.hostId) + '" data-session-id="' + escapeHtml(sid) + '" data-session-title="' + escapeHtml(title) + '">' +
        '<span class="session-sub-top">' +
          '<span class="session-sub-title">' + escapeHtml(title) + '</span>' +
          '<span class="session-sub-state"' + stateStyle + '>' + escapeHtml(stateLabel) + '</span>' +
        '</span>' +
        (detailText ? ('<span class="' + detailCls + '">' + escapeHtml(detailText) + '</span>') : '') +
      '</button>';
    }).join("") + (hiddenCount > 0
      ? '<button type="button" class="session-sub-item" data-open-host-peek="' + escapeHtml(h.hostId) + '" style="opacity:0.75">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">还有 ' + hiddenCount + ' 个会话…</span>' +
            '<span class="session-sub-state">全部</span>' +
          '</span>' +
        '</button>'
      : '');
    var countPill = h.online && h.sessionCount > 0
      ? '<span class="nav-count" style="margin-right:4px">' + h.sessionCount + '</span>'
      : '';
    return '<div class="session-host-group">' +
      '<button type="button" class="session-host-row" data-open-host-peek="' + escapeHtml(h.hostId) + '">' +
        '<span class="session-host-main">' +
          '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
          '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
        '</span>' +
        '<span style="display:inline-flex;align-items:center;gap:4px">' + countPill + '<span class="' + dotCls + '"></span></span>' +
      '</button>' +
      subsHtml +
    '</div>';
  }).join("");
}

/* ===== Multi-AI Collaboration Single Truth (surface taskGlass) ===== */
function getMergedCollabLanes() {
  var tg = (state.surface && state.surface.taskGlass) || {};
  var surfaceLanes = Array.isArray(tg.lanes) ? tg.lanes : [];
  var out = [];

  for (var i = 0; i < surfaceLanes.length; i += 1) {
    var sl = surfaceLanes[i];
    if (!sl) continue;
    var id = String(sl.id || ("lane-" + i));
    var lState = sl.status === "done" ? "done" : (sl.status === "waiting" ? "waiting" : (sl.status === "stalled" ? "stalled" : "active"));
    out.push({
      id: id,
      name: String(sl.name || id),
      hostId: String(sl.targetHostId || sl.hostLabel || ""),
      targetSessionId: String(sl.targetSessionId || ""),
      kind: String(sl.kind || ""),
      laneState: lState,
      step: sanitizePlainCopy(sl.step || "推进中"),
      idleSeconds: typeof sl.idleSeconds === "number" ? sl.idleSeconds : (typeof sl.secondsSinceLastAction === "number" ? sl.secondsSinceLastAction : 0),
      waitingOn: Array.isArray(sl.waitingOn) ? sl.waitingOn : (Array.isArray(sl.upstreamIds) ? sl.upstreamIds : []),
      reworkRound: Number(sl.reworkRound || 0)
    });
  }

  // Fallback enrichment: surface live connected AI sessions when no explicit lane was reported for them
  var coveredSessions = {};
  for (var c = 0; c < out.length; c += 1) {
    if (out[c].targetSessionId) coveredSessions[out[c].targetSessionId] = true;
  }
  var hosts = Array.isArray(state.sessionHosts) ? state.sessionHosts : [];
  for (var hi = 0; hi < hosts.length; hi += 1) {
    var h = hosts[hi];
    if (!h || !Array.isArray(h.sessions)) continue;
    for (var si = 0; si < h.sessions.length; si += 1) {
      var s = h.sessions[si];
      if (!s) continue;
      var sid = String(s.sessionId || s.id || "");
      if (!sid || coveredSessions[sid]) continue;
      var isRunning = s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING";
      if (!isRunning) continue;
      coveredSessions[sid] = true;
      var sTitle = sanitizeSessionDisplayTitle(String(s.title || s.name || ""), h.hostId, s) || friendlyHostName(h.hostId, h.hostId);
      var sStatusText = (s.statusText && String(s.statusText).trim() !== "待命中")
        ? sanitizePlainCopy(String(s.statusText).trim())
        : "";
      out.push({
        id: "live-" + sid,
        name: sTitle,
        hostId: String(h.hostId || ""),
        targetSessionId: sid,
        kind: "session",
        laneState: "active",
        step: sStatusText || (s.projectName ? ("正在处理「" + s.projectName + "」") : "正在运行处理任务"),
        idleSeconds: 0,
        waitingOn: [],
        reworkRound: 0
      });
    }
  }

  var rank = { stalled: 0, active: 1, waiting: 2, done: 3 };
  out.sort(function (a, b) {
    var ra = Object.prototype.hasOwnProperty.call(rank, a.laneState) ? rank[a.laneState] : 1;
    var rb = Object.prototype.hasOwnProperty.call(rank, b.laneState) ? rank[b.laneState] : 1;
    if (ra !== rb) return ra - rb;
    return (b.idleSeconds || 0) - (a.idleSeconds || 0);
  });
  return out;
}

function hasActiveCollabActivity() {
  var lanes = getMergedCollabLanes();
  var nonDone = lanes.filter(function (l) { return l.laneState !== "done"; });
  if (nonDone.length >= 2) return true;
  if (lanes.some(function (l) { return l.laneState === "stalled"; })) return true;
  if (Array.isArray(state.handoffInbox) && state.handoffInbox.length > 0) return true;
  if (Array.isArray(state.reviewCompares) && state.reviewCompares.some(function (c) { return c && c.needsHumanDecision === true && !(c.resolution && c.resolution.choice); })) return true;
  return false;
}

function syncCollabNavVisibility() {
  var item = $("navCollabItem");
  var badge = $("navCollabBadge");
  if (!item) return;
  item.classList.remove("hidden");
  if (badge) {
    var lanes = getMergedCollabLanes();
    var activeTopics = (Array.isArray(state.topicTasks) ? state.topicTasks : [])
      .filter(function (t) { return t && t.attentionState !== "done" && t.attentionState !== "idle"; }).length;
    var activeThoughts = (Array.isArray(state.thoughtTopics) ? state.thoughtTopics : [])
      .filter(function (t) { return t && t.status !== "concluded" && t.status !== "stopped" && t.status !== "done"; }).length;
    var activeCnt = lanes.filter(function (l) { return l.laneState !== "done"; }).length + activeTopics + activeThoughts;
    badge.textContent = String(activeCnt);
    badge.classList.toggle("hidden", activeCnt === 0);
    var hasStalled = lanes.some(function (l) { return l.laneState === "stalled"; });
    badge.classList.toggle("is-alert", hasStalled);
  }
}
