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
  s = s.replace(/零\s*API\s*Key/gi, "免填 API 密钥");
  s = s.replace(/零凭据落盘/gi, "不保存登录信息");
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
    ["\\bdaemon\\b", "本机服务"],
    ["\\bMarkdown\\b", "图文文档"],
    ["\\bpass\\b", "通过"],
    ["API\\s*Key", "API 密钥"],
    ["\\bAPI\\b", "接口"],
    ["\\bAgent\\b", "助手"],
    ["\\bbug\\b", "问题"],
    ["\\bexo_organ\\b", "外骨骼调度"],
    ["\\bexo-organ\\b", "外骨骼调度"],
    ["\\bworkflow-loop\\b", "工作流调度"],
    ["\\baudit_warning_count\\b", "核查告警数"],
    ["\\bblank_noise_ratio\\b", "空白噪声比"],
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
    ["全员聊天" + "大群|全员活跃" + "大群", "全员群"],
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
  s = s.replace(/\bwf-[a-z0-9]{4,}(?:-[a-z0-9]+)*\b/gi, "本轮工作流");
  return s;
}

var HUMAN_METRIC_LABELS = {
  audit_warning_count: "核查告警数",
  blank_noise_ratio: "空白噪声比",
  warning_count: "告警数",
  error_count: "错误数",
  fail_count: "失败数",
  failed_count: "失败数",
  pass_count: "通过数",
  passed_count: "通过数",
  pass_rate: "通过率",
  total_count: "总数",
  peak_count: "峰数量",
  kept_peaks: "保留峰数",
  removed_peaks: "清理峰数",
  residual_ratio: "残差比",
  noise_ratio: "噪声比",
  snr: "信噪比",
  elapsed_ms: "耗时(ms)",
  duration_ms: "耗时(ms)",
  score: "评分",
  coverage: "覆盖率"
};

function humanizeMetricKey(rawKey) {
  var k = String(rawKey == null ? "" : rawKey).trim();
  if (!k) return "";
  var low = k.toLowerCase();
  if (Object.prototype.hasOwnProperty.call(HUMAN_METRIC_LABELS, low)) {
    return HUMAN_METRIC_LABELS[low];
  }
  if (/^[a-z0-9]+(?:_[a-z0-9]+)+$/i.test(k)) {
    return k.replace(/_/g, " ");
  }
  return k;
}

function shortenAbsolutePathForDisplay(rawPath) {
  var s = String(rawPath == null ? "" : rawPath).trim();
  if (!s) return "";
  var isWinAbs = /^[A-Za-z]:[\\/]/.test(s);
  var isPosixAbs = /^\/(?:Users|home|var|tmp|opt|etc|mnt|Volumes|srv|root)\//i.test(s);
  if (!isWinAbs && !isPosixAbs) return s;
  var trimmed = s.replace(/[\\/]+$/, "");
  var parts = trimmed.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return s;
  return parts[parts.length - 1] || s;
}

function isSlugLikeNodeId(rawId) {
  var s = String(rawId || "").trim();
  if (!s || /[\u4e00-\u9fa5]/.test(s)) return false;
  return /^[a-z0-9]+(?:[-_][a-z0-9]+)+$/i.test(s);
}

function resolveFriendlyNodeTitle(nodeId, nodesList) {
  var nid = String(nodeId || "").trim();
  if (!nid || nid === "__unassigned__") return "独立任务与临时事项";
  var nodes = Array.isArray(nodesList)
    ? nodesList
    : ((state && state.wbState && state.wbState.blueprint && Array.isArray(state.wbState.blueprint.nodes))
      ? state.wbState.blueprint.nodes : []);
  for (var i = 0; i < nodes.length; i += 1) {
    var nd = nodes[i];
    if (nd && String(nd.id || "").trim() === nid) {
      var title = sanitizePlainCopy(String(nd.title || "").trim());
      if (title && !isSlugLikeNodeId(title)) return title;
    }
  }
  if (isSlugLikeNodeId(nid)) return "方案主线";
  return sanitizePlainCopy(nid);
}

function isInternalBridgeSession(sessionObj, hostId) {
  var s = sessionObj && typeof sessionObj === "object" ? sessionObj : {};
  if (s.isInternal === true || s.internal === true || s.isBridge === true || s.hidden === true) return true;
  var sid = String(s.sessionId || s.id || "").trim().toLowerCase();
  var rawT = String(s.title || s.name || "").trim();
  if (typeof isHeartbeatSessionTitle === "function" && isHeartbeatSessionTitle(rawT)) return true;
  if (/^(?:exo[-_]?bridge|mcp[-_]?bridge|internal[-_]?bridge|bridge:|sys:|heartbeat)/i.test(sid)) return true;
  if (/^(?:\[?内部桥接\]?|exo[_-]?bridge|mcp[_-]?bridge|exoskeleton[_-]?bridge|系统桥接)/i.test(rawT)) return true;
  if (String(s.kind || "").toLowerCase() === "bridge" || String(s.role || "").toLowerCase() === "bridge") return true;
  if (String(hostId || "").toLowerCase() === "exo_organ") return true;
  return false;
}

function resolveFriendlyWorkflowTitle(workflowId) {
  var wfId = String(workflowId || "").trim();
  if (!wfId) return "";
  var defs = (state.workflowOverview && Array.isArray(state.workflowOverview.definitions))
    ? state.workflowOverview.definitions : [];
  for (var i = 0; i < defs.length; i += 1) {
    if (defs[i] && String(defs[i].id || "").trim().toLowerCase() === wfId.toLowerCase()) {
      var title = String(defs[i].title || "").trim();
      if (title) return sanitizePlainCopy(title);
    }
  }
  return "工作流确认";
}

function unescapeQuestionNewlines(raw) {
  return String(raw == null ? "" : raw)
    .replace(/\\r\\n|\\n/g, "\n")
    .replace(/\\t/g, " ")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function parseHumanQuestionDisplay(rawTopic, rawQuestion) {
  var topic = unescapeQuestionNewlines(rawTopic);
  var question = unescapeQuestionNewlines(rawQuestion);
  var wfBadge = "";
  var wfRe = /^workflow:([a-z0-9_.-]+)\s*(?:[:：]\s*)?/i;

  var mTopic = topic.match(wfRe);
  if (mTopic) {
    wfBadge = resolveFriendlyWorkflowTitle(mTopic[1]);
    topic = topic.slice(mTopic[0].length).trim();
  }
  var mQ = question.match(wfRe);
  if (mQ) {
    if (!wfBadge) wfBadge = resolveFriendlyWorkflowTitle(mQ[1]);
    question = question.slice(mQ[0].length).trim();
  }

  topic = sanitizePlainCopy(topic);
  question = sanitizePlainCopy(question);
  if (topic && question && question.indexOf(topic + "：") === 0) {
    question = question.slice(topic.length + 1).trim();
  } else if (topic && question && question.indexOf(topic + ":") === 0) {
    question = question.slice(topic.length + 1).trim();
  }
  if (!topic && !question && wfBadge) {
    topic = wfBadge;
  }
  return {
    workflowBadge: wfBadge,
    topic: topic,
    question: question
  };
}

function renderMultilineEscapedHtml(raw) {
  var text = unescapeQuestionNewlines(raw);
  if (!text) return "";
  return text.split("\n").map(function (ln) {
    return escapeHtml(ln);
  }).join("<br />");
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
  if (id === "exo_organ" || id === "exo-organ" || id === "organ" || id === "exoskeleton") return "外骨骼调度";
  if (id === "workflow-loop" || id === "workflow_loop") return "工作流调度";
  if (id === "project-team" || id === "project_team") return "项目协作";
  if (id === "wb_plan" || id === "wb-plan") return "方案规划";
  if (id === "worker.dev" || id === "worker-dev" || id === "dev") return "开发执行者";
  if (id === "worker.qa" || id === "worker-qa" || id === "qa") return "独立验收者";
  if (id === "human" || id === "human:cockpit" || id === "owner") return "你";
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

function resolveCurrentWorkspaceLabel() {
  var curWs = getTargetWorkspaceDir();
  if (typeof getActiveSpaceObject === "function") {
    var sp = getActiveSpaceObject();
    var spName = String((sp && (sp.displayName || sp.name)) || "").trim();
    if (spName && !isNoiseDisplayName(spName) && !/^[a-z0-9._-]+-[a-z0-9._-]+$/i.test(spName)) {
      return spName;
    }
  }
  var known = workspaceBaseName(curWs);
  if (known && known.toLowerCase() === "dsh-workbench-v2") return "外骨骼";
  return known || "当前项目";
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
  var localCount = curGate.needHumanCount;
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

function getCurrentProjectActiveTicketCount() {
  var snap = (state.wbState && state.wbState.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : null;
  if (cols) {
    var inProg = Array.isArray(cols.inProgress) ? cols.inProgress.length : (Array.isArray(cols.in_progress) ? cols.in_progress.length : 0);
    var inRev = Array.isArray(cols.inReview) ? cols.inReview.length : (Array.isArray(cols.in_review) ? cols.in_review.length : 0);
    return inProg + inRev;
  }
  var curWs = typeof getTargetWorkspaceDir === "function" ? getTargetWorkspaceDir() : "";
  var ov = state.workspacesOverview;
  var projs = (ov && Array.isArray(ov.projects)) ? ov.projects : [];
  for (var i = 0; i < projs.length; i += 1) {
    if (projs[i] && curWs && sameWorkspace(projs[i].workspaceDir, curWs)) {
      return Number(projs[i].inProgressCount || 0) + Number(projs[i].inReviewCount || 0);
    }
  }
  return 0;
}

function getKnowledgeAndMemoryBadgeStats() {
  var allMems = Array.isArray(state.memories) ? state.memories : [];
  var allPrefs = Array.isArray(state.preferences) ? state.preferences : [];
  var shownPlaybookPathSet = {};
  var pbItems = (state.playbooks && Array.isArray(state.playbooks.items)) ? state.playbooks.items : [];
  for (var pi = 0; pi < pbItems.length; pi += 1) {
    var pdp = String((pbItems[pi] && pbItems[pi].path) || "").replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (pdp) shownPlaybookPathSet[pdp] = true;
  }
  function isPlaybookMemEntry(m) {
    if (!m) return false;
    var src = String(m.source || m.path || m.id || "").replace(/\\/g, "/").replace(/^\/+/, "").toLowerCase();
    if (!src) return false;
    if (shownPlaybookPathSet[src]) return true;
    return src.indexOf("playbooks/") === 0 || src.indexOf("cortex/playbooks/") === 0;
  }
  var activeMems = 0;
  for (var i = 0; i < allMems.length; i += 1) {
    if (allMems[i] && !allMems[i].stale && !isPlaybookMemEntry(allMems[i])) activeMems += 1;
  }
  var activePrefs = 0;
  for (var j = 0; j < allPrefs.length; j += 1) {
    var p = allPrefs[j];
    if (p && p.revoked !== true && p.active !== false) activePrefs += 1;
  }
  var ext = (state.extSources && typeof state.extSources === "object") ? state.extSources : null;
  var ownBase = activeMems + activePrefs;
  var extList = (ext && Array.isArray(ext.sources)) ? ext.sources : [];
  var enabledSources = 0;
  var extDocs = 0;
  for (var s = 0; s < extList.length; s += 1) {
    var src = extList[s];
    if (!src || src.enabled === false) continue;
    enabledSources += 1;
    extDocs += Number(src.fileCount || 0);
  }
  if (extDocs === 0 && ext && ext.totals && typeof ext.totals.externalFiles === "number" && ext.totals.externalFiles > 0) {
    extDocs = Number(ext.totals.externalFiles || 0);
  }
  return {
    ownCount: ownBase,
    playbookCount: pbItems.length,
    enabledSources: enabledSources,
    extDocs: extDocs,
    total: ownBase
  };
}

function getBlueprintSubtabCounts() {
  var wb = state.wbState || null;
  var snap = (wb && wb.tickets) || null;
  var cols = (snap && snap.columns && typeof snap.columns === "object") ? snap.columns : null;
  var ticketsCount = 0;
  if (cols) {
    var addLen = function (a, b) {
      if (Array.isArray(cols[a])) return cols[a].length;
      if (b && Array.isArray(cols[b])) return cols[b].length;
      return 0;
    };
    ticketsCount = addLen("backlog") + addLen("inProgress", "in_progress") + addLen("inReview", "in_review") + addLen("done") + addLen("blocked");
  }
  var bp = (wb && wb.blueprint) || null;
  var outlineCount = (bp && Array.isArray(bp.nodes)) ? bp.nodes.length : 0;
  var draftsCount = (bp && Array.isArray(bp.scratchpad)) ? bp.scratchpad.length : 0;

  if (!wb) {
    var curWs = typeof getTargetWorkspaceDir === "function" ? getTargetWorkspaceDir() : "";
    var ov = state.workspacesOverview;
    var projs = (ov && Array.isArray(ov.projects)) ? ov.projects : [];
    for (var i = 0; i < projs.length; i += 1) {
      var pr = projs[i];
      if (pr && curWs && sameWorkspace(pr.workspaceDir, curWs)) {
        var prDone = typeof pr.doneCount === "number" ? pr.doneCount : (typeof pr.completedCount === "number" ? pr.completedCount : Number(pr.verifiedCount || 0));
        var prTotal = typeof pr.totalCount === "number"
          ? pr.totalCount
          : (typeof pr.totalTicketCount === "number"
            ? pr.totalTicketCount
            : (Number(pr.inProgressCount || 0) + Number(pr.inReviewCount || 0) + Number(pr.blockedCount || 0) + Number(pr.backlogCount || 0) + prDone));
        ticketsCount = prTotal;
        outlineCount = Number(pr.blueprintNodeCount || 0);
        draftsCount = Number(pr.openDraftsCount || 0);
        break;
      }
    }
  }
  return {
    tickets: ticketsCount,
    outline: outlineCount,
    drafts: draftsCount
  };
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
  var navTasks = $("navTasksBadge");
  if (navTasks) {
    var activeTickets = getCurrentProjectActiveTicketCount();
    navTasks.textContent = String(activeTickets);
    navTasks.classList.toggle("hidden", activeTickets === 0);
  }
  var navMem = $("navMemoryBadge");
  if (navMem) {
    var memStats = getKnowledgeAndMemoryBadgeStats();
    navMem.textContent = String(memStats.total);
    if (navMem.classList && typeof navMem.classList.add === "function") navMem.classList.add("exo-num");
    navMem.classList.toggle("hidden", memStats.total === 0);
    navMem.title = "外骨骼记忆与偏好 " + memStats.ownCount + " 条"
      + (memStats.playbookCount > 0 ? (" · 情景卡与角色卡 " + memStats.playbookCount + " 张") : "")
      + (memStats.enabledSources > 0 ? (" · 已接入外部知识源 " + memStats.enabledSources + " 个（" + memStats.extDocs + " 份文档）") : "");
  }
  var bpCounts = getBlueprintSubtabCounts();
  var tkTabCnt = $("bpSubTabTicketsCount");
  if (tkTabCnt) {
    tkTabCnt.textContent = String(bpCounts.tickets);
    if (tkTabCnt.classList && typeof tkTabCnt.classList.add === "function") tkTabCnt.classList.add("exo-num");
  }
  var outTabCnt = $("bpSubTabOutlineCount");
  if (outTabCnt) {
    outTabCnt.textContent = String(bpCounts.outline);
    if (outTabCnt.classList && typeof outTabCnt.classList.add === "function") outTabCnt.classList.add("exo-num");
  }
  var drTabCnt = $("bpSubTabDraftsCount");
  if (drTabCnt) {
    drTabCnt.textContent = String(bpCounts.drafts);
    if (drTabCnt.classList && typeof drTabCnt.classList.add === "function") drTabCnt.classList.add("exo-num");
    if (drTabCnt.classList && typeof drTabCnt.classList.toggle === "function") drTabCnt.classList.toggle("is-alert", bpCounts.drafts > 0);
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
  var wfWaitCnt = (state.workflowOverview && Array.isArray(state.workflowOverview.runs))
    ? state.workflowOverview.runs.filter(function (r) { return r && r.status === "waiting_human"; }).length
    : 0;
  var roomWaitCnt = Array.isArray(state.roomNeedsHuman) ? state.roomNeedsHuman.length : 0;
  // Topbar "N 份待看" ONLY surfaces genuine human decisions / workflow gates / direct room @mentions (never AI-to-AI handoff noise)
  var pendingTotal = Math.max(total, wfWaitCnt) + (total === 0 ? roomWaitCnt : 0);
  var pendingPill = $("pendingAttentionPill");
  var pendingText = $("pendingAttentionText");
  if (pendingPill) {
    pendingPill.classList.toggle("hidden", pendingTotal <= 0);
    if (pendingText) pendingText.textContent = pendingTotal + " 份待看";
  }
  var stopBtn = $("safetyStopBtn");
  if (stopBtn) {
    var isHalted = Boolean(state.safetyStatus && (state.safetyStatus.emergencyStopped || state.safetyStatus.halted));
    var nowMs = Date.now();
    var runningRuns = (state.workflowOverview && Array.isArray(state.workflowOverview.runs))
      ? state.workflowOverview.runs.filter(function (r) { return r && r.status === "running"; })
      : [];
    var hasFreshRunningWf = runningRuns.some(function (r) {
      var ts = Date.parse(String(r.updatedAt || r.startedAt || r.createdAt || ""));
      return isFinite(ts) && (nowMs - ts) < 15 * 60 * 1000;
    });
    var showStopOnCollab = state.activeView === "collab" && runningRuns.length > 0;
    var hideStop = !isHalted && !hasFreshRunningWf && !showStopOnCollab;
    stopBtn.classList.toggle("is-quiet-hidden", hideStop);
    stopBtn.classList.toggle("hidden", hideStop);
  }
  var wsWrap = $("wsPickerWrap");
  if (wsWrap && wsWrap.classList) {
    var curProjName = resolveCurrentWorkspaceLabel();
    var dupBrand = state.activeView === "home" && curProjName === "外骨骼";
    wsWrap.classList.toggle("is-same-as-brand", dupBrand);
  }
  syncCollabNavVisibility();
}

/* ===== Sidebar Live Sessions Collapsible Host Tree ===== */
var SIDEBAR_SESSION_HOST_TREE_KEY = "exo_sidebar_session_hosts_v1";
var SIDEBAR_SESSION_DEFAULT_LIMIT = 5;

function readSidebarSessionHostCollapsedMap() {
  var fallback = (state && state.sidebarSessionHostCollapsed && typeof state.sidebarSessionHostCollapsed === "object")
    ? state.sidebarSessionHostCollapsed : {};
  try {
    if (typeof readJsonPref === "function") {
      var parsed = readJsonPref(SIDEBAR_SESSION_HOST_TREE_KEY, null);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        if (state) state.sidebarSessionHostCollapsed = Object.assign({}, parsed);
        return state ? state.sidebarSessionHostCollapsed : parsed;
      }
    }
  } catch (e) {}
  return fallback;
}

function writeSidebarSessionHostCollapsedMap(map) {
  var next = (map && typeof map === "object") ? Object.assign({}, map) : {};
  if (state) state.sidebarSessionHostCollapsed = next;
  try {
    if (typeof writeJsonPref === "function") {
      writeJsonPref(SIDEBAR_SESSION_HOST_TREE_KEY, next);
    }
  } catch (e) {}
}

function isSidebarSessionHostExpandedAll(hostId) {
  return Boolean(state && state.sidebarSessionHostExpandedAll && state.sidebarSessionHostExpandedAll[hostId]);
}

function setSidebarSessionHostExpandedAll(hostId, val) {
  if (!state) return;
  if (!state.sidebarSessionHostExpandedAll || typeof state.sidebarSessionHostExpandedAll !== "object") {
    state.sidebarSessionHostExpandedAll = {};
  }
  state.sidebarSessionHostExpandedAll[hostId] = Boolean(val);
}

function renderSidebarSessions() {
  var box = $("sidebarSessionsBox");
  if (!box) return;
  var hosts = getUnifiedHostsList();
  if (!hosts.length) {
    box.innerHTML = '<div style="padding:6px 9px;font-size:12px;color:var(--exo-ink-tertiary)">暂无在线 AI 软件</div>';
    return;
  }
  var collapsedMap = readSidebarSessionHostCollapsedMap();
  var chevronSvg = '<svg class="ic ic-xs tree-chevron session-host-chevron" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';

  function renderSingleHostGroupHtml(h) {
    var role = resolveRoleTheme(h.hostId, h.isMobile ? "mobile" : "host");
    var isCollapsed = Boolean(collapsedMap[h.hostId]);
    if (h.isMobile) {
      return '<div class="session-host-group" data-exo-session-tree="1" data-host-online="' + (h.online ? '1' : '0') + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
        '<button type="button" class="session-host-row" style="min-height:28px" data-open-modal="pairModal" title="ShellMind 手机" aria-label="ShellMind 手机">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span class="pill-chip ' + (h.online ? 'ok' : '') + '">' + (h.online ? '已连接' : '配对') + '</span>' +
        '</button>' +
      '</div>';
    }
    if (h.isWebAi || h.hostId === "web-ai") {
      var allWeb = Array.isArray(h.sessions) ? h.sessions : [];
      var showAllWeb = isSidebarSessionHostExpandedAll(h.hostId);
      var visibleWeb = showAllWeb ? allWeb : allWeb.slice(0, SIDEBAR_SESSION_DEFAULT_LIMIT);
      var hiddenWeb = Math.max(0, allWeb.length - visibleWeb.length);
      var webSubs = visibleWeb.map(function (wsItem) {
        var stLabel = wsItem.status === "ready" ? "在线" : "待验证";
        var webTitle = stripSystemCodeTokens(String(wsItem.title || wsItem.providerId || "").trim());
        if (isEmptyOrBracketOnly(webTitle) || isNoiseDisplayName(webTitle)) webTitle = "网页 AI · 活跃会话";
        return '<button type="button" class="session-sub-item" style="min-height:28px" data-open-modal="webAiModal">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + escapeHtml(webTitle) + '</span>' +
            '<span class="session-sub-state">' + escapeHtml(stLabel) + '</span>' +
          '</span>' +
        '</button>';
      }).join("") + (allWeb.length > SIDEBAR_SESSION_DEFAULT_LIMIT
        ? '<button type="button" class="session-sub-item session-sub-more-btn" style="min-height:28px" data-toggle-session-host-more="' + escapeHtml(h.hostId) + '">' +
            '<span class="session-sub-top">' +
              '<span class="session-sub-title">' + (showAllWeb ? '收起多余会话' : ('展开其余 ' + hiddenWeb + ' 个会话')) + '</span>' +
              '<span class="session-sub-state exo-num">' + allWeb.length + '</span>' +
            '</span>' +
          '</button>'
        : '');
      var hasWebKids = allWeb.length > 0;
      return '<div class="session-host-group sidebar-tree-group' + (hasWebKids && isCollapsed ? ' is-collapsed' : ' is-open') + '" data-exo-session-tree="1" data-host-online="' + (h.online ? '1' : '0') + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
        '<div class="session-host-head" style="display:flex;align-items:center;gap:2px;min-width:0">' +
          (hasWebKids
            ? '<button type="button" class="icon-btn icon-btn-compact tree-group-toggle session-host-toggle" style="flex:0 0 26px;width:26px;height:28px;padding:0;justify-content:center" data-toggle-session-host-group="' + escapeHtml(h.hostId) + '" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '" title="' + escapeHtml((isCollapsed ? '展开 ' : '收起 ') + h.label + ' 会话') + '">' + chevronSvg + '</button>'
            : '') +
          '<button type="button" class="session-host-row" style="flex:1 1 auto;min-width:0;min-height:28px" data-open-modal="webAiModal" title="网页 AI（浏览器）" aria-label="网页 AI（浏览器）">' +
            '<span class="session-host-main">' +
              '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
              '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
            '</span>' +
            '<span class="pill-chip ' + (h.online ? 'ok' : 'teal') + '">' + (h.online ? (h.sessionCount + ' 在线') : '连接') + '</span>' +
          '</button>' +
        '</div>' +
        (hasWebKids ? ('<div class="session-host-children tree-group-body' + (isCollapsed ? ' hidden' : '') + '">' + webSubs + '</div>') : '') +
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
    var hasBusySession = allUnique.some(function (entry) {
      var s = entry && entry.s;
      return Boolean(s && (s.busy === true || s.status === "running" || s.runState === "RUN_STATE_RUNNING"));
    });
    var dotCls = h.online ? (hasBusySession ? "status-dot pulse" : "status-dot") : "status-dot muted";
    var showAll = isSidebarSessionHostExpandedAll(h.hostId);
    var visibleList = showAll ? allUnique : allUnique.slice(0, SIDEBAR_SESSION_DEFAULT_LIMIT);
    var hiddenCount = Math.max(0, allUnique.length - visibleList.length);
    var titleCounts = {};
    for (var ci = 0; ci < visibleList.length; ci += 1) {
      var bt = visibleList[ci].baseTitle;
      titleCounts[bt] = (titleCounts[bt] || 0) + 1;
    }
    var subsHtml = visibleList.map(function (entry, entryIdx) {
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
        ? ("等你指示：" + String(waitingItem.summary || "需要确认").slice(0, 26))
        : (matchedLane && matchedLane.step
          ? String(matchedLane.step).slice(0, 28)
          : (busy ? (liveStatusText || (s.projectName ? ("正在「" + s.projectName + "」处理任务") : "正在运行处理任务")) : ""));
      var tip = waitingItem
        ? ("群里等你指示：" + String(waitingItem.summary || ""))
        : (matchedLane && matchedLane.step ? ("当前步骤：" + matchedLane.step) : (busy ? (liveStatusText || "正在运行处理任务") : "点击查看或传话"));
      var detailCls = waitingItem ? "session-sub-detail is-waiting" : (busy ? "session-sub-detail is-working" : "session-sub-detail");
      return '<button type="button" class="session-sub-item' + (detailText ? ' has-detail' : '') + '" style="min-height:28px" title="' + escapeHtml(tip) + '" data-open-session-peek="' + escapeHtml(h.hostId) + '" data-session-id="' + escapeHtml(sid) + '" data-session-title="' + escapeHtml(title) + '">' +
        '<span class="session-sub-top">' +
          '<span class="session-sub-title">' + escapeHtml(title) + '</span>' +
          '<span class="session-sub-state"' + stateStyle + '>' + escapeHtml(stateLabel) + '</span>' +
        '</span>' +
        (detailText ? ('<span class="' + detailCls + '">' + escapeHtml(detailText) + '</span>') : '') +
      '</button>';
    }).join("") + (allUnique.length > SIDEBAR_SESSION_DEFAULT_LIMIT
      ? '<button type="button" class="session-sub-item session-sub-more-btn" style="min-height:28px" data-toggle-session-host-more="' + escapeHtml(h.hostId) + '">' +
          '<span class="session-sub-top">' +
            '<span class="session-sub-title">' + (showAll ? ('收起其余 ' + (allUnique.length - SIDEBAR_SESSION_DEFAULT_LIMIT) + ' 个会话') : ('展开其余 ' + hiddenCount + ' 个会话')) + '</span>' +
            '<span class="session-sub-state exo-num">' + allUnique.length + '</span>' +
          '</span>' +
        '</button>'
      : '');
    var countPill = h.online && h.sessionCount > 0
      ? '<span class="nav-count exo-num" style="margin-right:4px">' + h.sessionCount + '</span>'
      : '';
    var hasKids = allUnique.length > 0;
    return '<div class="session-host-group sidebar-tree-group' + (hasKids && isCollapsed ? ' is-collapsed' : ' is-open') + '" data-exo-session-tree="1" data-host-online="' + (h.online ? '1' : '0') + '" data-host-group-id="' + escapeHtml(h.hostId) + '">' +
      '<div class="session-host-head" style="display:flex;align-items:center;gap:2px;min-width:0">' +
        (hasKids
          ? '<button type="button" class="icon-btn icon-btn-compact tree-group-toggle session-host-toggle" style="flex:0 0 26px;width:26px;height:28px;padding:0;justify-content:center" data-toggle-session-host-group="' + escapeHtml(h.hostId) + '" aria-expanded="' + (isCollapsed ? 'false' : 'true') + '" title="' + escapeHtml((isCollapsed ? '展开 ' : '收起 ') + h.label + ' 会话列表') + '">' + chevronSvg + '</button>'
          : '') +
        '<button type="button" class="session-host-row" style="flex:1 1 auto;min-width:0;min-height:28px" data-open-host-peek="' + escapeHtml(h.hostId) + '" title="' + escapeHtml(h.label) + '" aria-label="' + escapeHtml(h.label) + '">' +
          '<span class="session-host-main">' +
            '<span class="exo-avatar sm ' + role.cls + '" data-state="' + (h.online ? 'active' : 'offline') + '">' + role.abbr + '</span>' +
            '<span class="session-host-name">' + escapeHtml(h.label) + '</span>' +
          '</span>' +
          '<span style="display:inline-flex;align-items:center;gap:4px">' + countPill + '<span class="' + dotCls + '"></span></span>' +
        '</button>' +
      '</div>' +
      (hasKids ? ('<div class="session-host-children tree-group-body' + (isCollapsed ? ' hidden' : '') + '">' + subsHtml + '</div>') : '') +
    '</div>';
  }

  var onlineHosts = hosts.filter(function (h) { return Boolean(h && h.online); });
  var offlineHosts = hosts.filter(function (h) { return Boolean(h && !h.online); });
  var onlineHtml = onlineHosts.length > 0
    ? onlineHosts.map(renderSingleHostGroupHtml).join("")
    : '<div style="padding:4px 8px;font-size:11.5px;color:var(--exo-ink-tertiary)">暂无在线 AI 软件</div>';
  var offlineOpenAttr = (state && state.sidebarOfflineHostsOpen) ? ' open' : '';
  var offlineHtml = offlineHosts.length > 0
    ? '<details class="sidebar-offline-hosts" data-exo-offline-hosts="1"' + offlineOpenAttr + '>' +
        '<summary style="cursor:pointer;user-select:none;font-size:11.5px;color:var(--exo-ink-tertiary);padding:5px 8px;min-height:26px;display:flex;align-items:center;justify-content:space-between;border-radius:6px">' +
          '<span>可连接的其他 AI (' + offlineHosts.length + ')</span>' +
        '</summary>' +
        '<div class="sidebar-offline-hosts-body" style="padding-top:2px">' + offlineHosts.map(renderSingleHostGroupHtml).join("") + '</div>' +
      '</details>'
    : '';
  box.innerHTML = onlineHtml + offlineHtml;
}

function enhanceSidebarSessionsTreeDom(box) {
  if (!box || typeof box.querySelectorAll !== "function" || typeof document === "undefined" || typeof document.createElement !== "function") return;
  var groups = box.querySelectorAll(".session-host-group");
  if (!groups || !groups.length) return;
  var collapsedMap = readSidebarSessionHostCollapsedMap();
  var offlineGroups = [];
  var onlineCount = 0;

  for (var i = 0; i < groups.length; i += 1) {
    var grp = groups[i];
    if (!grp) continue;
    var alreadyEnhanced = grp.getAttribute("data-exo-session-tree") === "1";
    var headRow = grp.querySelector(".session-host-row");
    var avatarEl = grp.querySelector(".exo-avatar");
    var isOffline = grp.getAttribute("data-host-online") === "0"
      || Boolean(avatarEl && avatarEl.getAttribute("data-state") === "offline");
    if (isOffline) {
      if (!grp.closest || !grp.closest(".sidebar-offline-hosts")) offlineGroups.push(grp);
    } else {
      onlineCount += 1;
    }
    if (alreadyEnhanced) {
      if (headRow) {
        var modAttrDone = headRow.getAttribute("data-open-modal") || "";
        if (modAttrDone === "webAiModal") {
          headRow.setAttribute("title", "网页 AI（浏览器）");
          headRow.setAttribute("aria-label", "网页 AI（浏览器）");
        } else if (modAttrDone === "pairModal") {
          headRow.setAttribute("title", "ShellMind 手机");
          headRow.setAttribute("aria-label", "ShellMind 手机");
        }
      }
      continue;
    }
    grp.setAttribute("data-exo-session-tree", "1");
    grp.setAttribute("data-host-online", isOffline ? "0" : "1");
    if (!headRow) continue;
    var hostId = headRow.getAttribute("data-open-host-peek")
      || (headRow.getAttribute("data-open-modal") === "webAiModal" ? "web-ai" : "")
      || (headRow.getAttribute("data-open-modal") === "pairModal" ? "shellmind" : "");
    if (hostId) grp.setAttribute("data-host-group-id", hostId);
    if (hostId === "web-ai" || headRow.getAttribute("data-open-modal") === "webAiModal") {
      headRow.setAttribute("title", "网页 AI（浏览器）");
      headRow.setAttribute("aria-label", "网页 AI（浏览器）");
    } else if (hostId === "shellmind" || headRow.getAttribute("data-open-modal") === "pairModal") {
      headRow.setAttribute("title", "ShellMind 手机");
      headRow.setAttribute("aria-label", "ShellMind 手机");
    } else {
      var hostNameNode = headRow.querySelector && headRow.querySelector(".session-host-name");
      var fallbackLabel = (hostNameNode && hostNameNode.textContent) ? String(hostNameNode.textContent).trim() : friendlyHostName(hostId, hostId);
      if (fallbackLabel) {
        if (!headRow.getAttribute("title")) headRow.setAttribute("title", fallbackLabel);
        if (!headRow.getAttribute("aria-label")) headRow.setAttribute("aria-label", fallbackLabel);
      }
    }
    headRow.style.minHeight = "28px";

    var childNodes = [];
    var cur = headRow.nextElementSibling;
    while (cur) {
      childNodes.push(cur);
      cur = cur.nextElementSibling;
    }
    if (!childNodes.length || !hostId) continue;

    var isCollapsed = Boolean(collapsedMap[hostId]);
    var showAll = isSidebarSessionHostExpandedAll(hostId);
    grp.classList.add("sidebar-tree-group");
    grp.classList.toggle("is-collapsed", isCollapsed);
    grp.classList.toggle("is-open", !isCollapsed);
    var headWrap = document.createElement("div");
    headWrap.className = "session-host-head";
    headWrap.style.display = "flex";
    headWrap.style.alignItems = "center";
    headWrap.style.gap = "2px";
    headWrap.style.minWidth = "0";
    var toggleBtn = document.createElement("button");
    toggleBtn.type = "button";
    toggleBtn.className = "icon-btn icon-btn-compact tree-group-toggle session-host-toggle";
    toggleBtn.style.flex = "0 0 26px";
    toggleBtn.style.width = "26px";
    toggleBtn.style.height = "28px";
    toggleBtn.style.padding = "0";
    toggleBtn.style.justifyContent = "center";
    toggleBtn.setAttribute("data-toggle-session-host-group", hostId);
    toggleBtn.setAttribute("aria-expanded", isCollapsed ? "false" : "true");
    toggleBtn.title = (isCollapsed ? "展开" : "收起") + "会话列表";
    toggleBtn.innerHTML = '<svg class="ic ic-xs tree-chevron session-host-chevron" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>';
    headRow.style.flex = "1 1 auto";
    headRow.style.minWidth = "0";

    grp.insertBefore(headWrap, headRow);
    headWrap.appendChild(toggleBtn);
    headWrap.appendChild(headRow);

    var childrenBox = document.createElement("div");
    childrenBox.className = "session-host-children tree-group-body" + (isCollapsed ? " hidden" : "");
    var realItemCount = 0;
    var hiddenRealCount = 0;
    for (var ci = 0; ci < childNodes.length; ci += 1) {
      var child = childNodes[ci];
      var isSessionRow = child.classList && (child.classList.contains("session-sub-wrap") || (child.classList.contains("session-sub-item") && !child.getAttribute("data-open-host-peek")));
      if (isSessionRow) {
        realItemCount += 1;
        var itemBtn = child.classList.contains("session-sub-item") ? child : child.querySelector(".session-sub-item");
        if (itemBtn && itemBtn.style) itemBtn.style.minHeight = "28px";
        if (!showAll && realItemCount > SIDEBAR_SESSION_DEFAULT_LIMIT) {
          child.classList.add("hidden");
          child.setAttribute("data-session-overflow", "1");
          hiddenRealCount += 1;
        }
      } else if (child.style) {
        child.style.minHeight = "28px";
      }
      childrenBox.appendChild(child);
    }
    if (realItemCount > SIDEBAR_SESSION_DEFAULT_LIMIT) {
      var moreBtn = document.createElement("button");
      moreBtn.type = "button";
      moreBtn.className = "session-sub-item session-sub-more-btn";
      moreBtn.style.minHeight = "28px";
      moreBtn.setAttribute("data-toggle-session-host-more", hostId);
      moreBtn.innerHTML = '<span class="session-sub-top"><span class="session-sub-title">' +
        (showAll ? ('收起其余 ' + (realItemCount - SIDEBAR_SESSION_DEFAULT_LIMIT) + ' 个会话') : ('展开其余 ' + hiddenRealCount + ' 个会话')) +
        '</span><span class="session-sub-state exo-num">' + realItemCount + '</span></span>';
      childrenBox.appendChild(moreBtn);
    }
    grp.appendChild(childrenBox);
    if (isCollapsed) grp.classList.add("is-collapsed");
  }

  // Group offline hosts into a single compact collapsible <details class="sidebar-offline-hosts">
  if (offlineGroups.length > 0 && !box.querySelector(".sidebar-offline-hosts")) {
    if (onlineCount === 0 && !box.querySelector("[data-exo-no-online-hint]")) {
      var emptyHint = document.createElement("div");
      emptyHint.setAttribute("data-exo-no-online-hint", "1");
      emptyHint.style.padding = "4px 8px";
      emptyHint.style.fontSize = "11.5px";
      emptyHint.style.color = "var(--exo-ink-tertiary)";
      emptyHint.textContent = "暂无在线 AI 软件";
      box.insertBefore(emptyHint, box.firstChild);
    }
    var detailsEl = document.createElement("details");
    detailsEl.className = "sidebar-offline-hosts";
    detailsEl.setAttribute("data-exo-offline-hosts", "1");
    if (state && state.sidebarOfflineHostsOpen) detailsEl.open = true;
    var summaryEl = document.createElement("summary");
    summaryEl.style.cursor = "pointer";
    summaryEl.style.userSelect = "none";
    summaryEl.style.fontSize = "11.5px";
    summaryEl.style.color = "var(--exo-ink-tertiary)";
    summaryEl.style.padding = "5px 8px";
    summaryEl.style.minHeight = "26px";
    summaryEl.style.display = "flex";
    summaryEl.style.alignItems = "center";
    summaryEl.style.justifyContent = "space-between";
    summaryEl.style.borderRadius = "6px";
    summaryEl.textContent = "可连接的其他 AI (" + offlineGroups.length + ")";
    var bodyEl = document.createElement("div");
    bodyEl.className = "sidebar-offline-hosts-body";
    bodyEl.style.paddingTop = "2px";
    for (var oi = 0; oi < offlineGroups.length; oi += 1) {
      bodyEl.appendChild(offlineGroups[oi]);
    }
    detailsEl.appendChild(summaryEl);
    detailsEl.appendChild(bodyEl);
    box.appendChild(detailsEl);
  }
}

function bindSidebarSessionTreeEvents() {
  if (typeof document === "undefined" || typeof document.addEventListener !== "function") return;
  if (typeof window !== "undefined" && window.__exoSessionTreeBound) return;
  if (typeof window !== "undefined") window.__exoSessionTreeBound = true;

  var observing = false;
  var attachObserver = function () {
    var box = $("sidebarSessionsBox");
    if (!box || observing || typeof MutationObserver !== "function") return;
    observing = true;
    var enhancing = false;
    var runEnhance = function () {
      if (enhancing) return;
      enhancing = true;
      try { enhanceSidebarSessionsTreeDom(box); } finally { enhancing = false; }
    };
    runEnhance();
    try {
      var obs = new MutationObserver(runEnhance);
      obs.observe(box, { childList: true });
    } catch (e) {}
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", attachObserver, { once: true });
  } else {
    attachObserver();
  }

  // Capture phase so clicking the collapse chevron never triggers host live-session navigation
  document.addEventListener("click", function (ev) {
    var t = ev && ev.target && ev.target.closest ? ev.target : null;
    if (!t) return;
    var togHost = t.closest("[data-toggle-session-host-group]");
    if (togHost) {
      ev.preventDefault();
      ev.stopPropagation();
      var hid = String(togHost.getAttribute("data-toggle-session-host-group") || "").trim();
      if (!hid) return;
      var curMap = readSidebarSessionHostCollapsedMap();
      var nextMap = Object.assign({}, curMap);
      nextMap[hid] = !Boolean(curMap[hid]);
      writeSidebarSessionHostCollapsedMap(nextMap);
      if (typeof renderSidebarSessions === "function") renderSidebarSessions();
      return;
    }
    var togMore = t.closest("[data-toggle-session-host-more]");
    if (togMore) {
      ev.preventDefault();
      ev.stopPropagation();
      var mhid = String(togMore.getAttribute("data-toggle-session-host-more") || "").trim();
      if (!mhid) return;
      setSidebarSessionHostExpandedAll(mhid, !isSidebarSessionHostExpandedAll(mhid));
      if (typeof renderSidebarSessions === "function") renderSidebarSessions();
      return;
    }
  }, true);

  document.addEventListener("toggle", function (ev) {
    var el = ev && ev.target;
    if (el && el.classList && el.classList.contains("sidebar-offline-hosts") && state) {
      state.sidebarOfflineHostsOpen = Boolean(el.open);
    }
  }, true);
}

bindSidebarSessionTreeEvents();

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
    // Only count explicit orchestration lanes (never ordinary live chat sessions, thought topics or free-topic cards)
    // so the Workflow sidebar badge stays aligned with active workflow runs + explicit collab lanes.
    var lanes = getMergedCollabLanes().filter(function (l) {
      return l && l.laneState !== "done" && l.kind !== "session";
    });
    var activeCnt = lanes.length;
    badge.textContent = String(activeCnt);
    badge.classList.toggle("hidden", activeCnt === 0);
    var hasStalled = lanes.some(function (l) { return l.laneState === "stalled"; });
    badge.classList.toggle("is-alert", hasStalled);
    badge.title = activeCnt > 0 ? ("当前有 " + activeCnt + " 路活跃协同任务") : "";
  }
}
