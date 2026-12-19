/**
 * Standalone Human Cockpit v1 HTML for Exoskeleton Core Daemon (`GET /`).
 *
 * Exports both `renderStandaloneHtml` (used by `daemon/server.mjs`) and
 * `renderStandaloneConsoleHtml` (alias). Zero external CDN, zero colored emoji,
 * 1.5px monochrome linear SVG icons, light/dark system theme sync, and on-demand
 * Classic Workbench fallback (`sidebarRight` / `sidebarRightTabs` DSH host shim).
 */
import { renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";

function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/**
 * Render the standalone Exoskeleton Human Cockpit v1 console page.
 * @param {{ version?: string; apiPrefix?: string; workspaceDir?: string; port?: number; embeddedHost?: string; bridgeScriptHtml?: string; bridgeScriptCode?: string }} [meta]
 */
export function renderStandaloneHtml(meta = {}) {
  const version = String(meta.version || "0.7.0");
  const apiPrefix = String(meta.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  const workspaceDir = String(meta.workspaceDir || "");
  const port = Number.isInteger(meta.port) ? meta.port : 0;
  const embeddedHost = typeof meta.embeddedHost === "string" ? meta.embeddedHost.trim() : "";
  const isEmbedded = Boolean(embeddedHost);
  const bridgeScriptTag = typeof meta.bridgeScriptHtml === "string" && meta.bridgeScriptHtml.trim()
    ? meta.bridgeScriptHtml.trim()
    : (typeof meta.bridgeScriptCode === "string" && meta.bridgeScriptCode.trim()
      ? `<script>${meta.bridgeScriptCode.replaceAll("</script>", "<\\/script>")}</script>`
      : "");
  const bootConfig = {
    version,
    apiPrefix,
    workspaceDir,
    port,
    ...(isEmbedded ? { embeddedHost } : {}),
  };
  const savedThemeInit = isEmbedded
    ? `  var saved = "";`
    : `  var saved = "";\n  try { saved = window.localStorage.getItem("exoskeleton.standalone.theme") || ""; } catch (e) {}`;
  const openStandaloneBtnHtml = isEmbedded
    ? `\n        <button type="button" class="open-standalone-btn" id="openStandaloneBtn" title="在浏览器打开独立网页控制台">\n          <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M14 4h6v6M10 14 20 4M18 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>\n          <span>独立网页</span>\n        </button>`
    : "";

  return `<!doctype html>
<html lang="zh-CN" data-theme="light"${isEmbedded ? ` data-embedded-host="${escapeHtml(embeddedHost)}"` : ""}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>桌面外骨骼 · 人机指挥台</title>
<script>
(function () {
  window.__DSH_WORKBENCH_V2_API__ = ${safeJsonForScript(apiPrefix)};
  window.__EXOSKELETON_STANDALONE__ = ${safeJsonForScript(bootConfig)};
  var qTheme = "";
  try { qTheme = new URLSearchParams(window.location.search || "").get("theme") || ""; } catch (e) {}
${savedThemeInit}
  var prefersDark = false;
  try { prefersDark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) {}
  var theme = (qTheme === "dark" || qTheme === "light")
    ? qTheme
    : ((saved === "dark" || saved === "light") ? saved : (prefersDark ? "dark" : "light"));
  document.documentElement.setAttribute("data-theme", theme);
  if (${isEmbedded ? "false" : "Boolean(window.__EXO_DESKTOP__)"}) {
    document.documentElement.classList.add("is-desktop-app");
  }
})();
</script>
${bridgeScriptTag ? `${bridgeScriptTag}\n` : ""}<style>${renderCockpitStyles()}</style>
</head>
<body>
<div class="cockpit-shell" data-exoskeleton-standalone="true" data-cockpit-version="v1">
  <div class="drawer-scrim" id="drawerScrim"></div>

  <!-- 1. Left narrow sidebar (240px, collapsible) -->
  <aside class="sidebar${isEmbedded ? " collapsed" : ""}" id="sidebar" aria-label="导航与记忆侧栏">
    <div class="sidebar-top">
      <div class="sidebar-brand-row">
        <button type="button" class="btn-new-topic" id="btnNewTopic">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
          <span>新话题</span>
        </button>
        <button type="button" class="icon-btn" id="collapseSidebarBtn" title="收起侧栏">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
        </button>
      </div>
      <label class="search-box">
        <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input type="text" id="sideSearch" placeholder="搜聊过的事与记忆" autocomplete="off" />
      </label>
    </div>

    <div class="sidebar-scroll" id="sidebarScroll">
      <!-- Live search results -->
      <section class="nav-group hidden" id="searchResultGroup">
        <div class="nav-head"><span>搜索结果</span></div>
        <div id="searchResultList" style="display:flex;flex-direction:column;gap:6px"></div>
      </section>

      <!-- Pending approvals / inbox (auto-collapsed when 0) -->
      <section class="nav-group hidden" id="pendingGroup">
        <div class="nav-head">
          <span>待你拍板 / 暂存</span>
          <span class="nav-badge" id="pendingCount">0</span>
        </div>
        <div id="pendingList" style="display:flex;flex-direction:column;gap:6px"></div>
      </section>

      <!-- External cortex memory shortcuts -->
      <section class="nav-group" id="memoryGroup">
        <div class="nav-head">
          <span>我记住的事</span>
          <span class="nav-count-sub" id="sideMemCount">0 条</span>
        </div>
        <button type="button" class="nav-item" data-open-cabinet="habit">
          <span class="nav-item-left">
            <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>
            <span class="nav-item-title">个人习惯与偏好</span>
          </span>
          <span class="nav-item-meta" id="sideHabitMeta">0 条</span>
        </button>
        <button type="button" class="nav-item" data-open-cabinet="work">
          <span class="nav-item-left">
            <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>
            <span class="nav-item-title">工作与写作规范</span>
          </span>
          <span class="nav-item-meta" id="sideWorkMeta">0 条</span>
        </button>
        <button type="button" class="nav-item" data-open-cabinet="all">
          <span class="nav-item-left">
            <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 12h6"/></svg>
            <span class="nav-item-title">当前项目认知</span>
          </span>
          <span class="nav-item-meta" id="sideProjMeta">已同步</span>
        </button>
      </section>

      <!-- Past topics -->
      <section class="nav-group" id="historyGroup">
        <div class="nav-head"><span>以前聊过</span></div>
        <div id="historyTopicList"></div>
      </section>
    </div>

    <!-- Footer: plain-language members online + theme + settings -->
    <div class="sidebar-footer">
      <button type="button" class="members-btn" id="membersBtn" title="查看接入状态与连接设置">
        <span class="status-dot muted" id="hostStatusDot"></span>
        <span class="members-text" id="hostStatusText">正在检查连接状态…</span>
      </button>
      <button type="button" class="icon-btn" id="sidebarThemeBtn" title="切换亮色 / 暗色主题">
        <svg class="ic ic-sm" id="sidebarThemeIcon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
      </button>
      <button type="button" class="icon-btn" id="settingsBtn" title="设置与进阶选项">
        <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
      </button>
    </div>
  </aside>

  <!-- 2. Center main stage -->
  <section class="center-pane" id="centerPane">
    <header class="center-topbar">
      <div class="topbar-left">
        <button type="button" class="icon-btn" id="expandSidebarBtn" style="display:${isEmbedded ? "inline-flex" : "none"}" title="展开侧栏">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
        </button>
        <span class="topic-title" id="topTopicTitle">桌面外骨骼</span>
      </div>

      <div class="topbar-right">
        <button type="button" class="safety-stop-btn" id="safetyStopBtn" title="紧急暂停所有自动执行，随时可一键恢复">
          <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
          <span id="safetyStopLabel">急停</span>
        </button>

        <div class="deck-anchor">
          <button type="button" class="deck-trigger-btn" id="topDeckBtn" aria-expanded="false" aria-controls="deckPopover" title="需要时自动显示，也可以手动固定或收起">
            <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5" stroke-dasharray="2.5 2"/></svg>
            <span>功能面板</span>
            <span class="deck-count" id="deckBadge">0</span>
          </button>
          <div class="deck-popover" id="deckPopover" role="dialog" aria-label="功能面板"></div>
        </div>${openStandaloneBtnHtml}

        <button type="button" class="icon-btn" id="topMonitorBtn" title="实时状态监控">
          <svg class="ic" viewBox="0 0 24 24"><path d="M3 12h4l3-7 4 14 3-7h4"/></svg>
          <span class="mini-dot" id="topMonitorDot"></span>
        </button>

        <button type="button" class="icon-btn" id="topPreviewBtn" title="成品预览画板">
          <svg class="ic" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M14 4v16"/></svg>
          <span class="mini-count" id="previewBadge">0</span>
        </button>${isEmbedded ? "" : `
        <div class="desktop-win-controls" id="desktopWinControls" aria-label="窗口控制">
          <button type="button" class="icon-btn win-ctrl-btn" id="winMinBtn" title="最小化">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>
          </button>
          <button type="button" class="icon-btn win-ctrl-btn" id="winMaxBtn" title="最大化或还原">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="1.5"/></svg>
          </button>
          <button type="button" class="icon-btn win-ctrl-btn" id="winHideBtn" title="收起到屏幕侧边">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/><path d="M19 5v14"/></svg>
          </button>
        </div>`}
      </div>
    </header>

    <div class="stage-scroll" id="stageScroll">
      <!-- State A: Daily command & review stream -->
      <div class="cockpit-stream active" id="cockpitStream">
        <div class="live-bar" id="liveBar">
          <div class="live-bar-left">
            <span class="status-dot pulse" id="liveDot"></span>
            <span class="live-bar-title" id="liveTitle">正在协同处理任务</span>
          </div>
          <div class="live-bar-actions">
            <button type="button" class="inline-action" id="liveOpenMonitorBtn">查看监控</button>
          </div>
        </div>

        <div class="magnetic-deck" id="magneticDeck" aria-live="polite"></div>

        <section class="pending-decisions-card hidden" id="pendingDecisionsCard" aria-live="polite"></section>

        <section class="remote-host-card hidden" id="remoteHostCard" data-remote-dispatch="1" aria-label="给在线 AI 软件发指令">
          <div class="remote-host-head">
            <div class="remote-host-title">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M22 2 11 13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>
              <span>给在线 AI 软件发指令</span>
            </div>
            <div style="display:inline-flex;align-items:center;gap:6px">
              <span class="deliverable-status-pill" id="remoteHostPill">自动选择就绪</span>
              <button type="button" class="mag-ctrl-btn" id="closeRemoteHostBtn" title="收起发指令卡片">收起</button>
            </div>
          </div>
          <div class="remote-host-desc" id="remoteHostDesc">可选电脑上在线的 DSH、反重力或其他 AI 软件直接发指令，暂未直连时自动记入共享记录。</div>
          <div class="remote-host-select-row">
            <label class="remote-host-label" for="hostTargetSelect">发送给</label>
            <select class="host-select" id="hostTargetSelect" aria-label="选择目标 AI 软件">
              <option value="auto">自动选择（优先在线 AI 软件）</option>
            </select>
            <button type="button" class="btn-mini" id="refreshHostsBtn">刷新列表</button>
          </div>
          <div class="remote-host-input-row">
            <input type="text" class="host-cmd-input" id="hostCmdInput" placeholder="输入要发给电脑在线 AI 的指令..." autocomplete="off" />
            <button type="button" class="btn-primary" id="hostSendBtn">发送指令</button>
          </div>
          <div class="remote-host-replies hidden" id="remoteHostReplies" aria-live="polite"></div>
        </section>

        <div id="streamMessages" style="display:flex;flex-direction:column;gap:16px"></div>
      </div>

      <!-- State B: First-run 3-minute auto-discovery onboarding -->
      <div class="onboarding-view" id="onboardingView">
        <div class="onb-hero">
          <div class="onb-mark" aria-hidden="true">
            <svg class="ic ic-lg" viewBox="0 0 24 24"><path d="M4 15.5 9 9l4 5 3-4 4 5.5"/><circle cx="9" cy="9" r="1"/><circle cx="16" cy="10" r="1"/></svg>
          </div>
          <h1 class="onb-title">你好，桌面外骨骼已准备就绪</h1>
          <p class="onb-sub" id="onbSub">我们顺手查看了这台电脑与局域网，不用填端口或配置，点一下就能连成同一套记忆与指挥面。</p>
        </div>

        <div class="discovery-card">
          <div class="discovery-head">
            <span class="discovery-title" id="discoveryTitle">正在自动发现本机常用入口</span>
            <span class="pill-neutral" id="discoveryPill"><span>探测中</span></span>
          </div>

          <div class="discovery-list" id="discoveryList"></div>

          <div class="deliverable-actions">
            <button type="button" class="btn-primary" id="openMonitorOnbBtn">打开实时监控</button>
            <button type="button" class="btn-secondary" id="skipOnboardingBtn">进入监控与记忆台</button>
          </div>
        </div>

        <div>
          <div class="nav-head" style="padding:0 2px 8px"><span>或者点下面任意一件事立刻开干</span></div>
          <div class="starter-grid">
            <button type="button" class="starter-card" data-starter-prompt="帮我把桌面最近一周的表格和 PDF 按项目分类整理，并写一页简明摘要">
              <svg class="ic" style="color:var(--text-sub)" viewBox="0 0 24 24"><path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/></svg>
              <div class="starter-card-title">整理桌面零散文档</div>
              <div class="starter-card-desc">丢进来几份文件，自动按项目归档并生成可读摘要。</div>
            </button>

            <button type="button" class="starter-card" id="starterMobileCard" data-requires-mobile="1" data-starter-prompt="让手机在后台帮我查一下最近关注商品的实盘价格并汇总回来" disabled aria-disabled="true" title="手机连上同一 Wi-Fi 后自动亮起">
              <svg class="ic" style="color:var(--text-sub)" viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/></svg>
              <div class="starter-card-title">让手机后台查软件比价</div>
              <div class="starter-card-desc">电脑开口下令，手机安静查完把结构化结果回传。</div>
              <div class="starter-card-status" id="starterMobileStatus">手机连上同一 Wi-Fi 后自动亮起</div>
            </button>

            <button type="button" class="starter-card" data-starter-prompt="记住我的长期工作习惯：汇报直说结论与下一步，修改文件前先留快照备份">
              <svg class="ic" style="color:var(--text-sub)" viewBox="0 0 24 24"><path d="M6 4h12v16l-6-4-6 4V4z"/></svg>
              <div class="starter-card-title">记住我的长期习惯</div>
              <div class="starter-card-desc">说一遍排版与做事偏好，所有接入的工具一起记住。</div>
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- Bottom one-second drop & paste composer (hidden in embedded host side-pane) -->
    <footer class="composer-outer${isEmbedded ? " hidden" : ""}" id="composerDock">
      <div class="composer-box" id="composerBox">
        <div class="composer-attachments" id="composerAttachments"></div>
        <div class="composer-row">
          <input type="file" id="hiddenFileInput" multiple style="display:none" />
          <button type="button" class="icon-btn" id="attachFileBtn" title="添加文件或截图">
            <svg class="ic" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
          </button>
          <input type="text" class="composer-input" id="desktopInput" placeholder="直接说你想办的事，或拖入图片、PDF、表格..." autocomplete="off" />
          <button type="button" class="btn-send" id="sendBtn" title="发送">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg>
          </button>
        </div>
        <div class="composer-meta">
          <span id="composerHostHint">当前为外骨骼监控与记忆台，连入 DSH 等 AI 软件后可直接在这里发指令</span>
          <span id="composerSendHint" style="white-space:nowrap;flex-shrink:0;">回车发送</span>
        </div>
      </div>
    </footer>
  </section>

  <!-- 3. Right on-demand panel (default 0px closed, expands to 400px) -->
  <aside class="right-panel closed" id="rightPanel" aria-label="右侧按需画板">
    <div class="right-header">
      <div class="right-tabs">
        <button type="button" class="right-tab active" data-rtab="monitor">实时监控</button>
        <button type="button" class="right-tab" data-rtab="preview">成品预览</button>
        <button type="button" class="right-tab" data-rtab="memory">记忆柜</button>
      </div>
      <button type="button" class="icon-btn" id="closeRightBtn" title="关闭画板">
        <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>

    <div class="right-scroll">
      <!-- Right View 1: Real-time Status Monitor -->
      <div class="right-view active" id="viewMonitor">
        <div class="sm-toolbar">
          <div class="sm-toolbar-title">
            <span class="status-dot"></span>
            <span>实时状态监控</span>
          </div>
          <button type="button" class="btn-mini" id="probeBtn">探测</button>
        </div>

        <div class="sm-card sm-hero">
          <div class="sm-check-ring" id="smCheckRing">
            <div class="sm-check-core" id="smCheckCore">
              <svg class="ic ic-sm" viewBox="0 0 24 24" style="stroke-width:2.2"><path d="m5 12 4.5 4.5L19 7"/></svg>
            </div>
          </div>
          <div class="sm-hero-body">
            <div class="sm-hero-top">
              <span class="sm-state-tag" id="smStateBadge">空闲待命</span>
              <span class="sm-hero-right" id="smHeroRight">在线</span>
            </div>
            <div class="sm-hero-title" id="smHeroTitle">空闲待命 · 连接正常</div>
            <div class="sm-hero-sub" id="smHeroSub">正在获取本地中枢实时状态…</div>
          </div>
        </div>

        <div class="sm-card">
          <div class="sm-chart-head">
            <span class="sm-card-label">本地链路延迟实测</span>
            <div class="sm-chart-metrics">
              <span>当前 <b id="latCur">--</b></span>
              <span>均值 <b id="latAvg">--</b></span>
              <span>可用率 <b id="latAvail">--</b></span>
            </div>
          </div>
          <div class="sm-spark-wrap">
            <svg viewBox="0 0 340 46" preserveAspectRatio="none" id="sparkSvg" aria-label="延迟趋势折线图">
              <defs>
                <linearGradient id="sparkFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stop-color="#22A06B" stop-opacity="0.22" />
                  <stop offset="100%" stop-color="#22A06B" stop-opacity="0.0" />
                </linearGradient>
              </defs>
              <path id="sparkArea" d="M0,26 L336,26 L336,46 L0,46 Z" fill="url(#sparkFill)" />
              <path id="sparkLine" d="M0,26 L336,26" fill="none" stroke="var(--green-line)" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" />
              <circle id="sparkEndDot" cx="336" cy="26" r="3" fill="var(--green)" />
            </svg>
          </div>
          <div class="sm-chart-foot" id="probeFoot">尚未采样 · 点击右上「探测」发起真实探活</div>
        </div>

        <div class="sm-card sm-stack">
          <div class="sm-stack-row">
            <div>
              <div class="sm-row-kicker">动作心跳</div>
              <div class="sm-row-val" id="hbStep">等待首个动作</div>
              <div class="sm-row-sub" id="hbSub">中枢空闲中，有任务动作将实时记录</div>
            </div>
            <span class="sm-row-right">实时</span>
          </div>
          <div class="sm-stack-row">
            <div>
              <div class="sm-row-kicker">接入成员与链路</div>
              <div class="sm-row-val" id="smMembersVal">仅本窗口在线</div>
              <div class="sm-row-sub" id="smMembersSub">暂未连入其他软件</div>
            </div>
            <span class="sm-row-right ok">连通正常</span>
          </div>
          <div class="sm-stack-row">
            <div>
              <div class="sm-row-kicker">本地中枢服务</div>
              <div class="sm-row-val" id="smServiceVal">运行平稳</div>
              <div class="sm-row-sub" id="smServiceSub">正在读取运行时长与内存占用…</div>
            </div>
            <span class="sm-row-right ok" id="smServiceRight">健康正常</span>
          </div>
          <div class="sm-stack-row adv-only" id="smPortAdvRow">
            <div>
              <div class="sm-row-kicker">本地服务端点（进阶详情）</div>
              <div class="sm-row-val" id="smPortAdvVal">127.0.0.1:${port}</div>
              <div class="sm-row-sub" id="smPortAdvSub">${escapeHtml(workspaceDir || "仅本机回环访问")}</div>
            </div>
            <span class="sm-row-right">v${escapeHtml(version)}</span>
          </div>
        </div>

        <div class="sm-card">
          <div class="sm-token-head">
            <span class="sm-card-label" style="color:var(--text);font-weight:600">对话用量统计</span>
            <span class="sm-cache-pill muted" id="smCachePill">等待客户端上报</span>
          </div>
          <div class="sm-token-empty" id="smTokenEmpty">
            当前尚未收到 AI 软件上报的用量。连入反重力、DSH 等客户端并上报真实计量后，这里会自动呈现上下文占用与缓存省流比例。
          </div>
          <div class="sm-token-grid" id="smTokenGrid" style="display:none">
            <div class="sm-token-col">
              <div class="sm-token-k">本轮上下文</div>
              <div class="sm-token-v" id="tokCtx">--</div>
            </div>
            <div class="sm-token-col">
              <div class="sm-token-k">本会话累计</div>
              <div class="sm-token-v" id="tokSess">--</div>
            </div>
            <div class="sm-token-col">
              <div class="sm-token-k">今日全部会话</div>
              <div class="sm-token-v" id="tokToday">--</div>
            </div>
          </div>
          <div class="sm-cache-bar" id="smCacheBar" style="display:none" aria-label="缓存命中分布">
            <div class="sm-cache-seg-new" id="cacheSegNew"></div>
            <div class="sm-cache-seg-hit" id="cacheSegHit"></div>
          </div>
          <div class="sm-token-foot" id="smTokenFoot" style="display:none">
            <button type="button" id="tokenDetailToggle" style="font-size:11.5px;color:var(--text-sub);display:inline-flex;align-items:center;gap:4px">
              <svg class="ic ic-xs" id="tokenDetArrow" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
              <span>明细</span>
            </button>
            <span id="tokCalls">0 次上报</span>
          </div>
          <div class="sm-token-detail" id="tokenDetail">
            <div class="sm-detail-line"><span>命中缓存读取</span><b id="tokDetCache">--</b></div>
            <div class="sm-detail-line"><span>新增提示输入</span><b id="tokDetNew">--</b></div>
            <div class="sm-detail-line"><span>模型生成输出</span><b id="tokDetOut">--</b></div>
          </div>
        </div>

        <div class="sm-card">
          <div class="sm-ev-head">
            <span class="sm-card-label" style="color:var(--text);font-weight:600">实时事件流</span>
            <span style="font-size:11px;color:var(--text-muted)">精确时间戳</span>
          </div>
          <div class="sm-ev-list" id="eventList">
            <div class="nav-empty-hint" style="padding:8px 0">正在同步最近事件…</div>
          </div>
        </div>
      </div>

      <!-- Right View 2: Deliverable Preview & Safe Undo -->
      <div class="right-view" id="viewPreview">
        <div class="preview-action-bar">
          <div class="preview-action-btns">
            <button type="button" class="btn-ghost-danger" id="previewRevertBtn" style="height:29px;padding:0 10px;font-size:12px" disabled aria-disabled="true" title="正在检查本地改动快照…">撤销改动</button>
          </div>
          <button type="button" class="icon-btn" id="previewPopoutBtn" title="新窗口打开预览">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M14 4h6v6M10 14 20 4M18 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>
          </button>
        </div>

        <div class="preview-frame-card">
          <div class="preview-frame-head">
            <div>
              <div class="preview-frame-title">成品预览画板</div>
              <div class="preview-frame-sub">网页原型、图表与回传画面会实时呈现在这里</div>
            </div>
            <span class="pill-green" id="previewStatusPill">实时预览</span>
          </div>
          <iframe id="previewFrame" class="preview-iframe" title="成品实时预览"></iframe>
          <div class="preview-fallback" id="previewFallback" style="display:none">
            当前暂无正在展示的预览页面。有新成品生成时会自动同步到这里。
          </div>
        </div>

        <div class="preview-note">
          <div class="preview-note-title">撤销修改（无损版本撤回）</div>
          <div class="preview-note-text" id="undoNoteText">正在检查本地版本留档记录…</div>
          <div class="undo-mini-list" id="undoListBox"></div>
        </div>
      </div>

      <!-- Right View 3: Transparent Memory Glass Cabinet -->
      <div class="right-view" id="viewMemory">
        <label class="search-box" style="background:var(--bg);border-color:var(--border)">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input type="text" id="memSearch" placeholder="按人话搜我记住的事" autocomplete="off" />
        </label>

        <div class="mem-filter-row" id="memFilterRow">
          <button type="button" class="filter-chip active" data-cat="all">全部</button>
          <button type="button" class="filter-chip" data-cat="habit">个人习惯</button>
          <button type="button" class="filter-chip" data-cat="work">工作规范</button>
          <button type="button" class="filter-chip" data-cat="project">项目认知</button>
          <button type="button" class="filter-chip" data-cat="obsolete">已过时</button>
        </div>

        <div class="mem-assist-row" id="memAssistRow">
          <button type="button" class="btn-mini" id="blindReviewBtn" aria-pressed="false" title="临时屏蔽旧方案与历史记录，让 AI 只按核心原则重新客观审视">屏蔽旧思路：关</button>
          <button type="button" class="btn-mini" id="smartSearchBtn" title="用近义词重新查找我的记忆">换词帮找</button>
          <button type="button" class="btn-mini" id="compileMemoryBtn" title="本地只读整理近期记录，提炼要点且绝不改写原文件">整理最近记录</button>
        </div>
        <div class="mem-assist-status hidden" id="memAssistStatus"></div>

        <details class="sm-card mem-sync-card" id="memSyncCard">
          <summary class="mem-sync-head">
            <span style="font-size:12.5px;font-weight:600;color:var(--text)">换机与备份同步</span>
            <span class="deliverable-status-pill" id="memSyncBadge">未配置</span>
          </summary>
          <div class="mem-sync-body">
            <div class="mem-sync-meta" id="memSyncMeta">可把我的记忆同步到本地网盘目录或私有 Git 仓库，换电脑时一键恢复。</div>
            <div class="mem-sync-form">
              <select class="host-select" id="memSyncMode" aria-label="同步方式">
                <option value="local-dir">本地同步目录（网盘 / U 盘 / NAS）</option>
                <option value="git">私有 Git 仓库</option>
              </select>
              <input type="text" class="pair-url-input" id="memSyncTarget" placeholder="填写本地同步目录路径或私有仓库地址" autocomplete="off" />
              <div class="mem-sync-actions">
                <button type="button" class="btn-mini" id="memSyncSaveBtn">保存设置</button>
                <button type="button" class="btn-mini primary" id="memSyncRunBtn">立即同步</button>
              </div>
            </div>
          </div>
        </details>

        <div id="cabinetList" style="display:flex;flex-direction:column;gap:9px"></div>
      </div>
    </div>

    <div class="right-footer" id="rightFooter">
      <span id="rightFooterLeft">本地中枢运行中</span>
      <span id="syncTime">同步：--:--:--</span>
    </div>
  </aside>

  <!-- Modal: Connected members & pairing -->
  <div class="modal-backdrop" id="pairModal">
    <div class="modal-card">
      <div class="modal-head">
        <span>已接入成员与设备配对</span>
        <button type="button" class="icon-btn" data-close-modal="pairModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="pair-pass-card" id="mobilePassCard">
          <div class="pair-pass-head">
            <div>
              <div class="pair-card-title">一码全包直连配对（局域网 · 热点 · 加密通道）</div>
              <div class="pair-card-desc">复制配对链接粘贴到手机 ShellMind，或输入下方 6 位连接码，一次配好局域网、热点、数据线与加密通道。</div>
            </div>
          </div>
          <div class="pair-code-row">
            <span class="pair-code-digits" id="pairCodeVal">------</span>
            <div class="pair-code-actions">
              <button type="button" class="btn-mini primary" id="copyPairUriBtn">复制配对链接</button>
              <button type="button" class="btn-mini" id="copyPairCodeBtn">复制连接码</button>
              <button type="button" class="btn-mini" id="refreshPairCodeBtn">换一个</button>
            </div>
          </div>
          <div class="shellmind-launch-row hidden" id="pairShellMindRow">
            <a class="btn-secondary shellmind-link-btn" id="openShellMindModalLink" href="exo://pair" data-open-shellmind="1">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/></svg>
              <span>在本机 ShellMind 中打开并导入</span>
            </a>
          </div>
          <div class="pair-pass-meta" id="pairPassMeta">正在读取本机连接信息…</div>
          <div class="pair-mobile-controls" id="pairMobileControls">
            <div class="pair-mobile-sub" id="pairMobileSub">手机连上同一 Wi-Fi 后自动亮起</div>
            <div class="pair-mobile-btns">
              <button type="button" class="btn-mini" data-mobile-action="snapshot" disabled aria-disabled="true" title="手机连上同一 Wi-Fi 后自动亮起">查看手机屏幕</button>
              <button type="button" class="btn-mini" data-mobile-action="search" disabled aria-disabled="true" title="手机连上同一 Wi-Fi 后自动亮起">后台执行</button>
              <button type="button" class="btn-mini" data-mobile-action="push" disabled aria-disabled="true" title="手机连上同一 Wi-Fi 后自动亮起">推送文件</button>
            </div>
          </div>
        </div>

        <div class="pair-url-card" id="remoteTunnelCard">
          <div class="pair-card-title">出门加密通道（远程直连家里电脑）</div>
          <div class="pair-card-desc" id="remoteTunnelSummary">正在检测免费加密通道状态…</div>
          <div class="pair-code-actions" style="margin-top:6px">
            <button type="button" class="btn-mini primary" id="toggleCfTunnelBtn">开启免费加密通道</button>
            <button type="button" class="btn-mini" id="refreshRemoteStatusBtn">刷新状态</button>
          </div>
          <div class="pair-url-hint" id="remoteTunnelHint">远程连接全程走加密通道，未加密请求会被直接拦截。</div>
        </div>

        <details class="pair-url-card" id="remoteWebUrlCard">
          <summary class="pair-card-title" style="cursor:pointer">备用：旧版网页地址（仅兼容传统入口）</summary>
          <div class="pair-card-desc" style="margin-top:6px">推荐使用上方一码全包直连。如仍需兼容旧版网页跳转，可在此填写 https:// 网址。</div>
          <div class="pair-url-row">
            <input type="url" class="pair-url-input" id="remoteWebUrlInput" placeholder="https://..." autocomplete="off">
            <button type="button" class="btn-mini" id="saveRemoteWebUrlBtn">保存</button>
          </div>
          <div class="pair-url-hint" id="remoteWebUrlHint">留空保存可清除已存地址。</div>
        </details>

        <div class="pair-grid">
          <div class="qr-mock" aria-hidden="true">
            <svg class="ic" style="width:40px;height:40px;stroke-width:1.4" viewBox="0 0 24 24">
              <rect x="6" y="3" width="12" height="18" rx="2"/>
              <path d="M10 17h4"/>
            </svg>
          </div>
          <div>
            <div style="font-size:13px;font-weight:600;color:var(--text)">桌面软件与手机同局域网自动协同</div>
            <div style="font-size:12px;color:var(--text-sub);margin-top:4px;line-height:1.5">反重力、DSH 装好外骨骼插件后会自动连进来，与手机共用同一份记忆和预览。</div>
          </div>
        </div>
        <div class="setting-list" id="pairMembersList"></div>
      </div>
    </div>
  </div>

  <!-- Modal: Settings & collapsible advanced options -->
  <div class="modal-backdrop" id="settingsModal">
    <div class="modal-card">
      <div class="modal-head">
        <span>设置</span>
        <button type="button" class="icon-btn" data-close-modal="settingsModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="setting-list">
          <div class="setting-item" id="modalThemeRow" style="cursor:pointer">
            <span>外观主题（跟随系统 / 手动切换）</span>
            <span style="font-size:12px;color:var(--text-sub)" id="modalThemeVal">亮色</span>
          </div>
          <div class="setting-item">
            <span>独立外骨骼版本</span>
            <span style="font-size:12px;color:var(--text-sub)">v${escapeHtml(version)}</span>
          </div>
        </div>

        <button type="button" class="adv-btn" id="advAccordionBtn">
          <span>进阶选项（端口详情、经典旧工作台）</span>
          <svg class="ic ic-xs" id="advChevron" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
        </button>
        <div class="adv-panel" id="advPanel">
          <div class="setting-list">
            <div class="setting-item">
              <span>监控仪显示端口与技术详情</span>
              <span class="toggle-pill" id="advPortToggle" role="switch" aria-label="显示端口与技术详情"></span>
            </div>
            <div class="setting-item">
              <span>经典工作台视图（完整多栏界面）</span>
              <button type="button" class="btn-mini" id="openClassicBtn">打开经典视图</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal: Offline Built-in Kits Reader & Local De-AI Slop Checker -->
  <div class="modal-backdrop" id="kitsModal" role="dialog" aria-modal="true" aria-label="离线内置教具">
    <div class="modal-card kits-modal-card">
      <div class="modal-head">
        <div class="kits-head-title-wrap">
          <span>离线内置教具</span>
          <span class="kits-head-sub">随包自带 · 免联网可看可用</span>
        </div>
        <button type="button" class="icon-btn" data-close-modal="kitsModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body kits-modal-body">
        <div class="kits-top-bar">
          <div class="kits-switcher" id="kitsSwitcher" role="tablist" aria-label="切换内置教具"></div>
          <div class="kits-action-row" id="kitsActionRow">
            <button type="button" class="btn-secondary" id="kitsSendAiBtn">把这份教具发给 AI</button>
            <button type="button" class="btn-secondary" id="kitsInstallWfBtn">导入循环流程</button>
          </div>
        </div>
        <div class="kits-summary-line" id="kitsSummaryLine">正在读取随包内置教具…</div>

        <div class="kits-reader-layout">
          <nav class="kits-doc-nav" id="kitsDocNav" aria-label="离线指南目录"></nav>
          <article class="kits-doc-pane" id="kitsDocPane">
            <div class="kits-doc-meta" id="kitsDocMeta"></div>
            <div class="kits-doc-prose" id="kitsDocContent">正在加载教程原文…</div>
          </article>
        </div>

        <details class="kits-slop-card hidden" id="kitsSlopCard" open>
          <summary class="kits-slop-head">
            <span class="kits-slop-title">粘贴一段文字，免联网测 AI 味儿</span>
            <span class="kits-slop-badge">本地离线秒测</span>
          </summary>
          <div class="kits-slop-body">
            <div class="kits-slop-controls">
              <div class="kits-genre-group" id="kitsGenreGroup" role="group" aria-label="选择文体">
                <button type="button" class="filter-chip active" data-slop-genre="prose">论文正文</button>
                <button type="button" class="filter-chip" data-slop-genre="script">答辩讲稿</button>
              </div>
              <span class="kits-slop-privacy">纯本地运行，不会把文字发到网上</span>
            </div>
            <textarea class="kits-slop-textarea" id="kitsSlopInput" rows="4" placeholder="粘贴一段中文论文正文或答辩讲稿，免联网秒测常见套话、翻译腔、机械开头与排版问题…"></textarea>
            <div class="kits-slop-foot">
              <span class="kits-slop-hint" id="kitsSlopHint">不用配模型和梯子，粘贴后点右侧按钮立刻出结论</span>
              <button type="button" class="btn-primary" id="kitsSlopRunBtn">立即离线体检</button>
            </div>
            <div class="kits-slop-result hidden" id="kitsSlopResult" aria-live="polite"></div>
          </div>
        </details>
      </div>
    </div>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>
</div>

<!-- On-demand Classic Workbench overlay (preserves full DSH-compatible React host shim) -->
<div class="classic-shell" id="classicShell" aria-label="经典旧工作台视图">
  <header class="classic-bar">
    <span style="font-size:13px;font-weight:600">外骨骼工作台 · 经典工程视图</span>
    <button type="button" class="btn-mini" id="backToCockpitBtn">返回极简指挥台</button>
  </header>
  <main class="classic-main">
    <div id="exo-input-dock-mount" data-slot="conversation.input.dock"></div>
    <div id="exo-sidebar-mount" data-slot="sidebar.right.pane.tab" data-rightbar-col="true" data-expanded="true">
      <div class="exo-boot-state" id="exo-boot-state">正在按需加载经典外骨骼工作台…</div>
    </div>
  </main>
</div>
<div id="exo-overlay-mount" data-slot="shell.overlay"></div>

<script>${renderCockpitScript(bootConfig)}</script>
</body>
</html>
`;
}

/** Alias kept for callers importing `renderStandaloneConsoleHtml`. */
export const renderStandaloneConsoleHtml = renderStandaloneHtml;
