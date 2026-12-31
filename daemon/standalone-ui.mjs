/**
 * Next-Gen Standalone & Embedded Host UI for Exoskeleton Core Daemon (`daemon/standalone-ui.mjs`).
 *
 * Single-source renderer for both standalone desktop/web console (`GET /`) and Antigravity
 * side-pane (`?host=antigravity` / `GET /api/exoskeleton/ui/shell-html`).
 * Zero external CDN, zero colored emoji/pictographs, Warm Paper + Deep Ink Night dual theme,
 * single-row 44px topbar, exclusive sidebar global navigation, and on-demand Classic Workbench.
 */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { COCKPIT_CLIENT_FILES, renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { PROJECT_ROOM_CLIENT_FILES } from "./project-room-page.mjs";

const UI_SOURCE_DIR = dirname(fileURLToPath(import.meta.url));
export const UI_SOURCE_FILES = Object.freeze([
  "standalone-ui.mjs",
  "cockpit-styles-tokens.mjs",
  "cockpit-styles.mjs",
  "cockpit-styles-base.mjs",
  "cockpit-styles-views.mjs",
  "cockpit-styles-live.mjs",
  "cockpit-script.mjs",
  "cockpit-script-views.mjs",
  "ui-error-humanizer.mjs",
  "project-room-page.mjs",
  "project-room-styles.mjs",
  "team-swarm-page.mjs",
  "peek-ui.mjs",
  "mobile-report-panel.mjs",
  "team-page.mjs",
  ...COCKPIT_CLIENT_FILES,
  ...PROJECT_ROOM_CLIENT_FILES,
]);

let cachedUiBuildId = "";

/**
 * Compute a deterministic 8-char hex build fingerprint shared by the standalone web console
 * and the Antigravity side-pane (`shells/antigravity/ui/app.html`).
 */
export function computeUiBuildId() {
  if (cachedUiBuildId) return cachedUiBuildId;
  const h = createHash("sha256");
  for (const name of UI_SOURCE_FILES) {
    h.update(name);
    h.update("\0");
    try {
      h.update(readFileSync(join(UI_SOURCE_DIR, name)));
    } catch {
      h.update("missing");
    }
    h.update("\0");
  }
  cachedUiBuildId = h.digest("hex").slice(0, 8);
  return cachedUiBuildId;
}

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
 * Render the Exoskeleton Hub & Artifact Workbench HTML page.
 * @param {{ version?: string; buildId?: string; apiPrefix?: string; workspaceDir?: string; port?: number; embeddedHost?: string; bridgeScriptHtml?: string; bridgeScriptCode?: string }} [meta]
 */
export function renderStandaloneHtml(meta = {}) {
  const version = String(meta.version || "0.7.0");
  const buildId = typeof meta.buildId === "string" && meta.buildId.trim() ? meta.buildId.trim() : computeUiBuildId();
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
    buildId,
    apiPrefix,
    workspaceDir,
    port,
    ...(isEmbedded ? { embeddedHost } : {}),
  };
  const savedThemeInit = isEmbedded
    ? `  var saved = "";`
    : `  var saved = "";\n  try { saved = window.localStorage.getItem("exoskeleton.standalone.theme") || ""; } catch (e) {}`;
  const openStandaloneBtnHtml = isEmbedded
    ? `\n        <button type="button" class="open-standalone-btn" id="openStandaloneBtn" title="在独立窗口中打开">\n          <span aria-hidden="true">&#8599;</span><span class="open-standalone-text">宽屏</span>\n        </button>`
    : "";
  const desktopWinControlsHtml = isEmbedded
    ? ""
    : `\n        <div class="desktop-win-controls" id="desktopWinControls" data-window-controls="1" aria-label="窗口控制">\n          <button type="button" class="icon-btn" id="winHideBtn" title="收起">\n            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/><path d="M19 5v14"/></svg>\n          </button>\n          <button type="button" class="icon-btn" id="winMinBtn" title="最小化">\n            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M5 12h14"/></svg>\n          </button>\n          <button type="button" class="icon-btn" id="winMaxBtn" title="最大化">\n            <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="5" y="5" width="14" height="14" rx="1.5"/></svg>\n          </button>\n          <button type="button" class="icon-btn win-close-btn" id="winCloseBtn" title="关闭" aria-label="关闭窗口">\n            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>\n          </button>\n        </div>`;

  return `<!doctype html>
<html lang="zh-CN" data-theme="light"${isEmbedded ? ` data-embedded-host="${escapeHtml(embeddedHost)}"` : ""}>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>桌面外骨骼 · 本地协作工作台</title>
<script>
(function () {
  window.__DSH_WORKBENCH_V2_API__ = ${safeJsonForScript(apiPrefix)};
  window.__EXOSKELETON_STANDALONE__ = ${safeJsonForScript(bootConfig)};
  var qTheme = "";
  var qHost = "";
  try {
    var sp = new URLSearchParams(window.location.search || "");
    qTheme = (sp.get("theme") || "").trim().toLowerCase();
    qHost = (sp.get("host") || "").trim().toLowerCase();
  } catch (e) {}
  var effectiveEmbedded = ${safeJsonForScript(embeddedHost)} || (qHost && qHost !== "standalone" && qHost !== "browser" && qHost !== "web" ? qHost : "");
  if (effectiveEmbedded) {
    document.documentElement.setAttribute("data-embedded-host", effectiveEmbedded);
    window.__EXOSKELETON_STANDALONE__.embeddedHost = effectiveEmbedded;
  }
${savedThemeInit}
  var prefersDark = false;
  try { prefersDark = !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches); } catch (e) {}
  var theme = (qTheme === "dark" || qTheme === "light")
    ? qTheme
    : ((saved === "dark" || saved === "light") ? saved : (prefersDark ? "dark" : "light"));
  document.documentElement.setAttribute("data-theme", theme);
  var platStr = "";
  try { platStr = String((navigator && (navigator.platform || navigator.userAgent)) || ""); } catch (e) {}
  var isMacPlatform = /mac|iphone|ipad|ipod/i.test(platStr);
  var cmdkShortcut = isMacPlatform ? "\u2318K" : "Ctrl+K";
  window.__EXO_CMDK_SHORTCUT__ = cmdkShortcut;
  document.documentElement.setAttribute("data-os-platform", isMacPlatform ? "mac" : "other");
  function syncOsKeycaps() {
    var kEl = document.getElementById("cmdkKeycap");
    if (kEl) kEl.textContent = cmdkShortcut;
    var btnEl = document.getElementById("cmdkBtn");
    if (btnEl) btnEl.setAttribute("title", "搜索功能、项目或记忆 (" + cmdkShortcut + ")");
    var bEl = document.getElementById("bottomCmdkHint");
    if (bEl) bEl.textContent = cmdkShortcut + " 搜索";
  }
  window.__EXO_SYNC_OS_KEYCAPS__ = syncOsKeycaps;
  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncOsKeycaps, { once: true });
  } else {
    syncOsKeycaps();
  }
  if (!effectiveEmbedded && Boolean(window.exoskeletonDesktop || window.__EXO_DESKTOP__)) {
    document.documentElement.classList.add("is-desktop-app");
  }
})();
</script>
${bridgeScriptTag ? `${bridgeScriptTag}\n` : ""}<style>${renderCockpitStyles()}</style>
</head>
<body>
<div class="cockpit-shell" data-exoskeleton-standalone="true" data-cockpit-version="v2" data-ui-build-id="${escapeHtml(buildId)}">

  <!-- 1. Strict Single-Row 44px Topbar (Zero Wrap Across 1440 / 1280 / 820 / 420) -->
  <header class="topbar" id="topbar">
    <div class="topbar-left">
      <button type="button" class="icon-btn" id="sidebarToggleBtn" aria-controls="sidebar" aria-expanded="${isEmbedded ? "false" : "true"}" title="展开或收起左侧导航">
        <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>
      </button>
      <button type="button" class="brand-chip" id="brandHomeBtn" title="回到全部项目">
        <span class="brand-glyph" aria-hidden="true">
          <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M8 5 4 9v6l4 4M16 5l4 4v6l-4 4M10 12h4"/></svg>
        </span>
        <span class="brand-title">外骨骼</span>
      </button>
      <div class="ws-switcher-wrap" id="wsPickerWrap" title="切换当前项目">
        <span class="ws-crumb-sep" aria-hidden="true">/</span>
        <select class="ws-select" id="workspaceSelect" aria-label="切换当前项目">
          <option value="">加载项目中…</option>
        </select>
        <span class="ws-global-badge hidden" id="wsGlobalBadge" title="待确认事项总数">0</span>
      </div>
      <div class="narrow-nav-wrap" id="narrowNavWrap" title="切换页面">
        <select class="narrow-view-select" id="narrowViewSelect" aria-label="切换工作台页面">
          <option value="home">总览</option>
          <option value="live_session">会话</option>
          <option value="blueprint">任务与方案</option>
          <option value="preview">预览</option>
          <option value="collab">工作流</option>
          <option value="rooms">群聊</option>
          <option value="swarm">团队协作</option>
          <option value="memory">知识与记忆</option>
          <option value="connect">更多</option>
        </select>
      </div>
    </div>

    <div class="topbar-right">
      <div class="host-capsules" id="hostCapsules" aria-label="AI 与设备在线状态">
        <button type="button" class="host-status-btn" id="hostStatusDropdownBtn" aria-expanded="false" aria-controls="hostStatusPopover" title="查看本机 AI 与手机在线状态">
          <span class="status-dot muted"></span>
          <span class="host-status-text">同步中</span>
        </button>
      </div>

      <button type="button" class="pending-attention-pill hidden" id="pendingAttentionPill" title="查看正在等你拍板或查看的事项">
        <span class="pending-pulse-dot" aria-hidden="true"></span>
        <span id="pendingAttentionText">0 份待看</span>
      </button>

      <button type="button" class="catalog-trigger-btn exo-top-pill" id="openCatalogBtn" title="打开工具、搜索与自由拼装积木 (Ctrl+K)" aria-label="工具与搜索">
        <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><path d="M14 17.5h7M17.5 14v7"/></svg>
        <span class="catalog-trigger-label">工具</span>
        <span class="kbd-cap" id="cmdkKeycap">Ctrl+K</span>
      </button>

      <button type="button" class="exo-top-pill" id="openRecallBtn" title="按缩略图找回成果、历史改动、长期规矩或换装外部文件管理器" aria-label="找回">
        <svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
        <span>找回</span>
      </button>

      <button type="button" class="cmdk-trigger cmdk-search-bar hidden" id="cmdkBtn" title="搜索功能、项目或记忆 (Ctrl+K)" aria-label="搜索功能、项目或记忆">
        <span class="cmdk-trigger-left">
          <svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <span class="cmdk-label">搜索功能、项目或记忆…</span>
        </span>
      </button>

      <button type="button" class="icon-btn" id="themeToggleBtn" title="切换暖纸白 / 深墨夜主题">
        <svg class="ic ic-sm" id="themeToggleIcon" viewBox="0 0 24 24"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
      </button>

      <button type="button" class="icon-btn hidden" id="topbarInspectorToggleBtn" aria-controls="sideWorkbenchPane" aria-expanded="false" title="展开或收起右侧拼装面板" aria-label="展开或收起右侧拼装面板">
        <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M15 4v16"/></svg>
      </button>

      <button type="button" class="ui-update-pill hidden" id="uiUpdateBannerTop" title="界面已有新版，点击平滑刷新">界面已有新版 · 点击刷新</button>

      <button type="button" class="safety-stop-btn is-quiet-hidden hidden" id="safetyStopBtn" title="紧急停止：暂停所有自动执行，保留当前进度">
        <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="6" y="6" width="12" height="12" rx="2"/></svg>
        <span id="safetyStopLabel">急停</span>
      </button>${openStandaloneBtnHtml}${desktopWinControlsHtml}
    </div>
  </header>

  <!-- Aggregated Online AI & Devices Status Popover -->
  <div class="host-status-popover hidden" id="hostStatusPopover" role="dialog" aria-label="AI 与设备在线状态"></div>

  <!-- 2. 420px Narrow / Embedded Sidecar Single Compact Tab Bar -->
  <nav class="sentinel-tabs" id="sentinelTabs" aria-label="侧栏切换">
    <button type="button" class="sentinel-tab is-active" data-sentinel-tab="home">
      <span>当前</span>
      <span class="sentinel-badge hidden" id="sentinelHomeBadge">0</span>
    </button>
    <button type="button" class="sentinel-tab" data-sentinel-tab="blueprint"><span>任务</span></button>
    <button type="button" class="sentinel-tab" data-sentinel-tab="preview"><span>预览</span></button>
    <button type="button" class="sentinel-tab" data-sentinel-tab="rooms"><span>群聊</span></button>
    <button type="button" class="sentinel-tab" data-sentinel-tab="connect"><span>更多</span></button>
  </nav>

  <!-- 3. Three-Pane Workspace Body: Exclusive Sidebar + 1fr Main Stage + Right Panel -->
  <div class="workspace-body" id="workspaceBody">
    <div class="drawer-scrim" id="drawerScrim"></div>

    <!-- Exclusive Left Global Navigation Rail (Defaults to quiet 60px live icon rail on desktop!) -->
    <aside class="sidebar${isEmbedded ? " collapsed" : " is-rail"}" id="sidebar" aria-label="全局导航"${isEmbedded ? ' inert aria-hidden="true"' : ""}>
      <div class="sidebar-scroll">
        <section class="nav-section" id="sidebarGlobalNavSection" aria-label="全局入口">
          <div class="nav-section-head sidebar-global-nav-head" data-rail-secondary="1">
            <span>导航</span>
            <button type="button" class="sidebar-add-btn" id="sidebarNavManageBtn" title="自定义左侧显示哪些导航项（也可右键任意一项隐藏）">管理</button>
          </div>
          <button type="button" class="nav-item is-active" data-view="home" data-sidebar-nav-id="home" aria-current="page" title="主舞台 · 全部项目">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/></svg>
              <span class="nav-item-label">全部项目</span>
            </span>
            <span class="nav-count hidden" id="navHomeBadge">0</span>
          </button>
          <button type="button" class="nav-item" id="navTasksItem" data-view="blueprint" data-sidebar-nav-id="blueprint" data-rail-secondary="1" title="查看当前项目的任务看板与项目方案（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M8 9h8M8 13h8M8 17h5"/></svg>
              <span class="nav-item-label">任务面板</span>
            </span>
            <span class="nav-count hidden" id="navTasksBadge">0</span>
          </button>
          <button type="button" class="nav-item" id="navCollabItem" data-view="collab" data-sidebar-nav-id="collab" data-rail-secondary="1" title="查看已保存的工作流、运行轮次、确认节点与多 AI 进展">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="6" r="2.5"/><circle cx="18" cy="18" r="2.5"/><path d="M8.3 10.9 15.7 7.1M8.3 13.1l7.4 3.8"/></svg>
              <span class="nav-item-label">工作流</span>
            </span>
            <span class="nav-count hidden" id="navCollabBadge">0</span>
          </button>
          <button type="button" class="nav-item" data-view="rooms" data-sidebar-nav-id="rooms" title="AI 群聊与协作对话（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.4 0-2.7-.3-3.9-.9L3 21l1.4-5.1A8.5 8.5 0 1 1 21 12Z"/><path d="M8 11h8M8 14.5h5"/></svg>
              <span class="nav-item-label">AI 群聊</span>
            </span>
            <span class="nav-count hidden" id="navRoomsBadge"></span>
          </button>
          <button type="button" class="nav-item" id="navSwarmItem" data-view="swarm" data-sidebar-nav-id="swarm" data-rail-secondary="1" title="和同事及各自电脑的 AI 在加密群里一起讨论分工（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="9" cy="8" r="3"/><circle cx="17" cy="9" r="2.5"/><path d="M3 19a6 6 0 0 1 12 0M15 19a4.5 4.5 0 0 1 6-4.2"/></svg>
              <span class="nav-item-label">团队协作</span>
            </span>
          </button>
          <button type="button" class="nav-item" id="navMemoryItem" data-view="memory" data-sidebar-nav-id="memory" data-rail-secondary="1" title="统一管理外骨骼记忆、本机只读知识库、长期偏好、情景与角色卡（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5Z"/><path d="M8 7h8M8 11h6"/></svg>
              <span class="nav-item-label">知识与记忆</span>
            </span>
            <span class="nav-count exo-num hidden" id="navMemoryBadge">0</span>
          </button>
        </section>

        <section class="nav-section" id="sidebarSpacesSection" aria-label="项目">
          <div class="nav-section-head">
            <span>项目</span>
            <button type="button" class="sidebar-add-btn" id="openCreateSpaceBtn" title="新建项目或话题空间">
              <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
              <span class="create-space-label">新建</span>
            </button>
          </div>
          <div class="spaces-rail-list" id="sidebarSpacesBox"></div>
        </section>

        <section class="nav-section" aria-label="已连接">
          <div class="nav-section-head">
            <span>已连接</span>
            <span style="display:inline-flex;align-items:center;gap:2px">
              <button type="button" class="icon-btn icon-btn-compact" id="openWebAiQuickBtn" title="连接本机浏览器里的网页版 AI" aria-label="连接本机浏览器里的网页版 AI">
                <svg class="ic ic-xs" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/></svg>
              </button>
              <button type="button" class="icon-btn icon-btn-compact" id="openPairQuickBtn" title="连接手机与远程中转" aria-label="连接手机与远程中转">
                <svg class="ic ic-xs" viewBox="0 0 24 24"><rect x="6" y="3" width="12" height="18" rx="2"/><path d="M10 17h4"/></svg>
              </button>
            </span>
          </div>
          <div id="sidebarSessionsBox"></div>
        </section>
      </div>

      <div class="sidebar-footer">
        <div class="sidebar-footer-nav">
          <button type="button" class="nav-item" data-view="local_apps" data-sidebar-nav-id="local_apps" data-rail-secondary="1" title="本机软件（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>
              <span class="nav-item-label">本机软件</span>
            </span>
            <span class="nav-count hidden" id="navAssetsCount">0</span>
          </button>
          <button type="button" class="nav-item" id="navVaultItem" data-view="vault" data-sidebar-nav-id="vault" data-rail-secondary="1" title="查看历史版本备份与扩展管理（右键可移出左侧）">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>
              <span class="nav-item-label">历史与扩展</span>
            </span>
          </button>
          <button type="button" class="nav-item" id="settingsBtn" title="设置">
            <span class="nav-item-left">
              <svg class="ic ic-sm" viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
              <span class="nav-item-label">设置</span>
            </span>
          </button>
        </div>
        <div class="sidebar-footer-row">
          <button type="button" class="sidebar-status-btn" id="openVitalsPeekBtn" title="查看本机服务状态与延迟检测">
            <span class="status-dot muted" id="hostStatusDot"></span>
            <span class="sidebar-status-text" id="hostStatusText">正在同步状态…</span>
          </button>
          <button type="button" class="icon-btn" id="sidebarKitsBtn" data-open-kits="1" title="打开使用指南与教程">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M2 5.5A2.5 2.5 0 0 1 4.5 3H10a2 2 0 0 1 2 2v14a1.5 1.5 0 0 0-1.5-1.5H4.5A2.5 2.5 0 0 0 2 20Z"/><path d="M22 5.5A2.5 2.5 0 0 0 19.5 3H14a2 2 0 0 0-2 2v14a1.5 1.5 0 0 1 1.5-1.5h6A2.5 2.5 0 0 1 22 20Z"/></svg>
          </button>
        </div>
      </div>
    </aside>

    <!-- Draggable Split Resizer: Left Sidebar <-> Center Stage + Explicit Edge Expand/Collapse Button -->
    <div class="pane-resizer${isEmbedded ? " is-hidden" : ""}" id="leftPaneResizer" data-resize-pane="left" role="separator" aria-orientation="vertical" title="左右拖动调整侧栏宽度；点击按钮一键展开或收起">
      <button type="button" class="sidebar-edge-toggle-btn" id="sidebarRailEdgeToggleBtn" aria-label="展开左侧侧栏" title="展开左侧栏，查看完整名称、导航与会话">
        <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="m9 6 6 6-6 6"/></svg>
      </button>
    </div>

    <!-- Central 1fr Main Stage -->
    <main class="main-stage" id="centerPane">
      <!-- Current Project Active Modules Bar (Zero Duplication with Left Global Nav) -->
      <div class="space-tabs-bar" id="spaceTabsBar" aria-label="当前项目工作模块"></div>

      <!-- Multi-Harness Split Stage Shell: Primary Stage + Optional Side-by-Side Split Pane -->
      <div class="stage-split-shell" id="stageSplitShell">
        <div class="stage-primary-pane" id="stagePrimaryPane">

      <!-- View 1: Pure Dynamic Assembly Stage (Clean Hero Composer + On-Demand Decisions + Quiet Projects) -->
      <section class="stage-view is-active" id="viewHome" data-stage-view="home" aria-label="全部项目">
        <div class="stage-container home-stage-v4">
          <div class="home-hero-block" id="homeHeroBlock">
            <div class="home-hero-lead" id="homeHeroLead">
              <div class="home-hero-title">把图、文件或想法直接扔进来</div>
            </div>
            <div class="home-quick-composer" id="homeQuickComposer" aria-label="一句话发起入口">
              <div class="home-quick-row">
                <input type="file" id="homeQuickFileInput" class="hidden" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.md,.markdown,.txt,.log,.json,.csv,.tsv,.xml,.cdxml,.cdx,.yml,.yaml,.toml,.ini,.tex,.bib,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.cc,.h,.hpp,.cs,.rb,.php,.sh,.ps1,.bat,.sql,.html,.htm,.css,.scss,.less,.svg,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.rtf,.zip" />
                <button type="button" class="icon-btn composer-attach-btn" id="homeQuickAttachBtn" title="添加图片或文件（支持拖到窗口或 Ctrl+V 贴图）" aria-label="添加附件">
                  <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>
                </button>
                <input type="text" class="home-quick-input" id="homeQuickInput" placeholder="直接说想办的事，或把图、文件拖进窗口…" autocomplete="off" aria-label="说件想办的事" />
                <div class="home-quick-tail">
                  <button type="button" class="home-recipient-pill" id="homeQuickMultiBrainToggle" aria-pressed="false" aria-haspopup="menu" title="点击选择发给哪个 AI 或切换两位独立盲评">
                    <span id="homeRecipientLabel">发给：反重力 · 当前项目</span>
                    <svg class="ic ic-xs home-recipient-caret" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>
                  </button>
                  <button type="button" class="btn-mini primary home-send-btn" id="homeQuickSendBtn">发送</button>
                </div>
              </div>
              <div class="composer-attach-bar hidden" id="homeQuickAttachBar" aria-label="首页待发送附件"></div>
              <div class="home-quick-thought-panel hidden" id="homeQuickThoughtPanel" aria-label="专题讨论选项"></div>
              <div class="home-quick-result hidden" id="homeQuickResultStrip" aria-live="polite"></div>
            </div>
            <div class="home-stage-pills" id="homeStagePills" aria-label="常用直达" title="右键任意快捷标签可移出或恢复默认">
              <button type="button" class="home-stage-pill" data-home-pill-id="blind" data-home-pill="blind">两位独立盲评</button>
              <button type="button" class="home-stage-pill" data-home-pill-id="rooms" data-jump-view="rooms">AI 群聊</button>
              <button type="button" class="home-stage-pill" data-home-pill-id="preview" data-jump-view="preview">效果预览</button>
              <button type="button" class="home-stage-pill" data-home-pill-id="catalog" data-open-modal="catalogModal">更多工具</button>
            </div>
          </div>
          <div id="homeQuietStrip" class="quiet-confirm-strip hidden" aria-hidden="true"></div>
          <div id="pendingDecisionsCard" class="decision-stack hidden" aria-live="polite"></div>
          <div id="desktopDiscoverBox" class="hidden"></div>
          <section id="workspacesOverviewBox"></section>
          <section id="homeTopicTasksBox" class="topic-section hidden" aria-label="自由话题与待查看成果"></section>
          <section id="extWidgetsHost" class="hidden" aria-label="已挂载扩展小部件"></section>
        </div>
      </section>

      <!-- View 1.5: Embedded Unified Group Chat Stage -->
      <section class="stage-view is-flush" id="viewRooms" data-stage-view="rooms" aria-label="群聊">
        <div class="rooms-stage-wrap" id="roomsStageWrap">
          <div class="rooms-loading-fallback" id="roomsFallback">
            <div style="font-size:14px;font-weight:560;color:var(--exo-ink-primary)">正在打开群聊…</div>
            <div style="font-size:12.5px;color:var(--exo-ink-tertiary)">项目群聊与各软件会话将直接在此处展示。</div>
          </div>
          <iframe id="roomsEmbeddedFrame" class="rooms-embedded-iframe" title="外骨骼群聊" loading="lazy"></iframe>
        </div>
      </section>

      <!-- View 1.6: Embedded Multi-Person + Multi-AI Team Swarm Stage -->
      <section class="stage-view is-flush" id="viewSwarm" data-stage-view="swarm" aria-label="团队协作">
        <div class="rooms-stage-wrap" id="swarmStageWrap">
          <div class="rooms-loading-fallback" id="swarmFallback">
            <div style="font-size:14px;font-weight:560;color:var(--exo-ink-primary)">正在打开团队协作…</div>
            <div style="font-size:12.5px;color:var(--exo-ink-tertiary)">和同事及各自电脑的 AI 在加密群里一起讨论、分工与验收。</div>
          </div>
          <iframe id="swarmEmbeddedFrame" class="rooms-embedded-iframe" title="外骨骼团队协作" loading="lazy"></iframe>
        </div>
      </section>

      <!-- View 2: Task Board First + Segmented Sub-tabs (Tickets / Outline / Drafts) -->
      <section class="stage-view" id="viewBlueprint" data-stage-view="blueprint" aria-label="任务与方案">
        <div class="stage-container">
          <div class="section-head bp-stage-head">
            <div class="view-title-wrap">
              <div class="section-title">
                <button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>
                <span>任务与方案</span>
                <span class="pill-chip" id="bpCountBadge">0 节</span>
                <span class="pill-chip amber hidden" id="bpDraftCountBadge">0 条待定</span>
              </div>
            </div>
            <div class="bp-toolbar-actions">
              <button type="button" class="btn-mini wide-popout-hint" data-open-wide="blueprint">&#8599; 宽屏打开</button>
            </div>
          </div>

          <div class="bp-subtabs-bar" id="bpSubTabsBar" role="tablist" aria-label="任务面板分区">
            <button type="button" class="bp-subtab-btn is-active" id="bpSubTabTickets" role="tab" aria-selected="true" aria-controls="bpPanelTickets" data-bp-subtab="tickets">
              <span>任务看板</span>
              <span class="bp-subtab-count exo-num" id="bpSubTabTicketsCount">0</span>
            </button>
            <button type="button" class="bp-subtab-btn" id="bpSubTabOutline" role="tab" aria-selected="false" aria-controls="bpPanelOutline" data-bp-subtab="outline">
              <span>方案大纲</span>
              <span class="bp-subtab-count exo-num" id="bpSubTabOutlineCount">0</span>
            </button>
            <button type="button" class="bp-subtab-btn" id="bpSubTabDrafts" role="tab" aria-selected="false" aria-controls="bpPanelDrafts" data-bp-subtab="drafts">
              <span>待定草稿</span>
              <span class="bp-subtab-count exo-num" id="bpSubTabDraftsCount">0</span>
            </button>
          </div>

          <div class="bp-subpanel is-active" id="bpPanelTickets" data-bp-panel="tickets" role="tabpanel" aria-labelledby="bpSubTabTickets">
            <div class="tk-card" id="ticketBoardCard">
              <div class="section-head">
                <div class="section-title">
                  <span>任务进度</span>
                  <span class="pill-chip" id="tkCountBadge">0 项</span>
                </div>
                <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
                  <div id="tkSummaryRow" style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap"></div>
                  <button type="button" class="btn-mini primary hidden" id="ticketReleaseAllBtn" data-ticket-release-all="1">全部开始</button>
                </div>
              </div>
              <div class="tk-filter-bar hidden" id="tkFilterBar" role="tablist" aria-label="按状态筛选任务"></div>
              <div class="tk-list" id="ticketBoardBox"></div>
            </div>
          </div>

          <div class="bp-subpanel hidden" id="bpPanelOutline" data-bp-panel="outline" role="tabpanel" aria-labelledby="bpSubTabOutline">
            <div class="bp-outline-toolbar">
              <div class="section-sub">默认按最新在前展示前 3 节，其余折叠为标题行；点目录或标题即可展开全文与批注。</div>
              <div class="bp-toolbar-actions">
                <div class="bp-sort-seg" role="group" aria-label="章节排序">
                  <button type="button" class="bp-sort-btn is-active" data-bp-sort="newest">最新在前</button>
                  <button type="button" class="bp-sort-btn" data-bp-sort="outline">目录顺序</button>
                </div>
                <button type="button" class="btn-mini" id="bpToggleAllBtn" data-bp-expand-toggle="1">全部展开</button>
              </div>
            </div>
            <div class="bp-toc-bar hidden" id="bpTocBar" aria-label="方案目录大纲"></div>
            <div class="bp-paper">
              <div class="bp-overview hidden" id="bpOverviewBox"></div>
              <div class="bp-tree" id="blueprintTreeBox"></div>
            </div>
          </div>

          <div class="bp-subpanel hidden" id="bpPanelDrafts" data-bp-panel="drafts" role="tabpanel" aria-labelledby="bpSubTabDrafts">
            <div class="bp-drafts-col bp-drafts-full" id="blueprintDraftsBox"></div>
          </div>
        </div>
      </section>

      <!-- View 3: Full 1fr Preview Canvas -->
      <section class="stage-view is-flush" id="viewPreview" data-stage-view="preview" aria-label="预览">
        <div class="preview-stage-wrap" id="previewStageWrap">
          <div class="preview-thin-bar">
            <div class="preview-bar-left">
              <button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>
              <div class="view-switcher-anchor">
                <button type="button" class="view-switcher-btn" id="previewSwitcherBtn" aria-expanded="false" aria-controls="previewSwitcherMenu">
                  <span id="previewSwitcherLabel">内置预览</span>
                  <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>
                </button>
                <div class="view-switcher-menu hidden" id="previewSwitcherMenu" role="menu" aria-label="切换预览视图或已装扩展"></div>
              </div>
              <div class="preview-ver-pills hidden" id="previewVersionBar" aria-label="切换预览版本"></div>
            </div>
            <div class="preview-bar-right">
              <span class="pill-chip hidden" id="previewStatusPill"></span>
              <button type="button" class="btn-mini" id="previewRevertBtn" disabled aria-disabled="true" title="暂无可恢复的历史版本">恢复上一步</button>
              <button type="button" class="icon-btn" id="previewZoomBtn" title="全屏或还原预览">
                <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
              </button>
              <button type="button" class="icon-btn" id="previewPopoutBtn" title="新窗口打开预览">
                <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M14 4h6v6M10 14 20 4M18 13v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg>
              </button>
            </div>
          </div>

          <div class="ext-offline-banner hidden" id="extOfflineBanner" role="status"></div>
          <div id="receivedPhotos" class="hidden" aria-label="手机图片" style="display:flex;align-items:center;gap:8px;padding:6px 10px;overflow-x:auto;flex-shrink:0;font-size:12px"></div>

          <div class="preview-body">
            <iframe id="previewFrame" class="preview-iframe" title="效果预览"></iframe>
            <div class="preview-fallback" id="previewFallback" style="display:none">
              <div style="font-size:14px;font-weight:560;color:var(--exo-ink-primary)">当前项目暂无可展示的预览内容</div>
              <div style="font-size:12.5px;max-width:420px">生成网页原型、图表、文档预览，或挂载自定义扩展后，将直接在此处展示。</div>
              <div class="recent-previews-box hidden" id="recentPreviewsBox" aria-label="其他项目刚推送的预览"></div>
              <div style="display:inline-flex;gap:8px;margin-top:4px;flex-wrap:wrap;justify-content:center">
                <button type="button" class="btn-secondary" data-jump-view="vault">管理历史版本</button>
                <button type="button" class="btn-mini wide-popout-hint" data-open-wide="preview">&#8599; 宽屏打开</button>
              </div>
            </div>
          </div>
        </div>
      </section>

      <!-- View 4: Workflows & Multi-AI Collaboration Progress -->
      <section class="stage-view" id="viewCollab" data-stage-view="collab" aria-label="工作流与多 AI 协同">
        <div class="stage-container" id="collabContent"></div>
      </section>

      <!-- View 5: Unified Local Knowledge, Playbooks & Preferences -->
      <section class="stage-view" id="viewMemory" data-stage-view="memory" aria-label="知识与记忆">
        <div class="stage-container">
          <div class="section-head">
            <div>
              <div class="section-title">
                <button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>
                <span>知识与记忆</span>
                <span class="pill-chip" id="memTotalBadge">0 条</span>
              </div>
              <div class="section-sub">本机只读知识库、具体场景/角色做法（情景卡）与跨项目长期偏好分区存放，全部纯文本可见。</div>
            </div>
            <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn-mini" id="addPrefToggleBtn" title="记录跨项目通用原则、语气风格与禁止事项（特定任务固定流程请存下方情景卡）">记一条长期偏好</button>
              <button type="button" class="btn-mini" id="blindReviewBtn" aria-pressed="false" title="开启后搜索记忆时只返回核心偏好，屏蔽项目历史经验">独立复查模式：关</button>
              <button type="button" class="btn-mini" id="smartSearchBtn" title="按相近意思联想搜索本地记忆">联想搜索</button>
              <button type="button" class="btn-mini" id="compileMemoryBtn" title="本地只读整理近期记录，不改写原文件">整理最近记录</button>
            </div>
          </div>

          <div class="mem-toolbar">
            <label class="mem-search-wrap">
              <svg class="ic ic-sm" viewBox="0 0 24 24" style="color:var(--exo-ink-tertiary)"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
              <input type="text" id="memSearch" placeholder="输入关键词搜索本地记忆，回车检索全文…" autocomplete="off" />
            </label>
            <div style="display:inline-flex;align-items:center;gap:5px;flex-wrap:wrap" id="memFilterRow">
              <button type="button" class="filter-chip active" data-cat="all">全部</button>
              <button type="button" class="filter-chip" data-cat="habit">核心偏好与习惯</button>
              <button type="button" class="filter-chip" data-cat="work">工作规范</button>
              <button type="button" class="filter-chip" data-cat="project">领域知识</button>
              <button type="button" class="filter-chip" data-cat="obsolete">已过时</button>
            </div>
          </div>

          <div class="panel-card hidden" id="addPrefForm">
            <div style="font-size:13px;font-weight:560">新增一条跨软件长期偏好</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <input type="text" class="exo-input" id="newPrefInput" style="flex:1;min-width:220px" placeholder="例如：汇报先说结论与下一步；改动文件前先创建备份" autocomplete="off" />
              <button type="button" class="btn-primary" id="saveNewPrefBtn">保存偏好</button>
              <button type="button" class="btn-secondary" id="cancelNewPrefBtn">取消</button>
            </div>
          </div>

          <div id="memAssistStatus" class="hidden" style="font-size:12.5px;color:var(--exo-ink-secondary)"></div>
          <div id="memSmartSearchResults" class="mem-smart-box hidden" aria-live="polite"></div>
          <div id="memProposalsBanner" class="decision-stack hidden"></div>
          <div id="memCompartments" class="mem-compartments"></div>

          <details class="mem-sync-card" id="memSyncCard">
            <summary class="mem-sync-head">
              <span style="font-size:13px;font-weight:560;color:var(--exo-ink-primary)">换机与备份同步</span>
              <span class="pill-chip" id="memSyncBadge">未配置</span>
            </summary>
            <div class="mem-sync-body">
              <div style="font-size:12px;color:var(--exo-ink-tertiary)" id="memSyncMeta">可把本地记忆同步到网盘目录或私有代码仓库，换电脑时一键恢复。</div>
              <div style="display:flex;gap:8px;flex-wrap:wrap">
                <select class="exo-select" id="memSyncMode" aria-label="同步方式">
                  <option value="local-dir">本地同步目录（网盘 / U 盘 / 私有云）</option>
                  <option value="git">私有代码仓库</option>
                </select>
                <input type="text" class="exo-input" id="memSyncTarget" style="flex:1;min-width:200px" placeholder="填写本地同步目录路径或私有仓库地址" autocomplete="off" />
                <button type="button" class="btn-mini hidden" id="pickMemSyncDirBtn" data-pick-dir-for="memSyncTarget" data-pick-title="选择记忆换机同步目录">选择文件夹</button>
                <button type="button" class="btn-mini" id="memSyncSaveBtn">保存设置</button>
                <button type="button" class="btn-mini primary" id="memSyncRunBtn">立即同步</button>
                <button type="button" class="btn-mini" id="memSyncRestoreBtn">一键从该目录恢复记忆</button>
              </div>
            </div>
          </details>
        </div>
      </section>

      <!-- View 6: History Versions (with collapsible Extension Management) -->
      <section class="stage-view" id="viewVault" data-stage-view="vault" aria-label="历史版本">
        <div class="stage-container">
          <div class="section-head">
            <div>
              <div class="section-title">
                <button type="button" class="btn-mini back-home-btn" data-jump-view="home" title="返回上一视图">&#8592; 返回</button>
                <span>历史版本</span>
              </div>
              <div class="section-sub">随时为普通文件夹创建备份、恢复上一步，不怕改乱原件。</div>
            </div>
            <button type="button" class="btn-mini" id="vaultOpenKitsBtn" data-open-kits="1">使用指南与教程</button>
          </div>

          <div class="panel-card">
            <div class="section-head">
              <div class="section-title" style="font-size:14px">历史版本时间轴</div>
              <div style="display:inline-flex;gap:6px">
                <button type="button" class="btn-mini" data-take-snapshot="1">创建备份</button>
                <button type="button" class="btn-mini" id="refreshUndoBtn">刷新记录</button>
              </div>
            </div>
            <div style="font-size:12.5px;color:var(--exo-ink-secondary)" id="undoNoteText">正在检查历史版本记录…</div>
            <div class="timeline-list" id="undoListBox"></div>
          </div>

          <details class="panel-card" id="vaultExtensionsSection">
            <summary class="section-head" style="cursor:pointer;user-select:none;list-style:none">
              <div class="section-title" style="font-size:14px">管理扩展与自定义面板</div>
              <span class="pill-chip" id="extCountBadge">0 个已接入</span>
            </summary>
            <div style="display:flex;flex-direction:column;gap:10px;margin-top:8px">
              <div id="vaultDetectedEcosystems"></div>
              <div class="vault-sub-head">已接入工作台面板的扩展</div>
              <div id="extInstalledList" class="timeline-list"></div>
              <div id="vaultLocalPluginsSection"></div>
              <div style="border-top:1px solid var(--exo-border-hairline);padding-top:11px;display:flex;flex-direction:column;gap:8px">
                <div style="font-size:12.5px;font-weight:560">添加自定义面板或工具</div>
                <div class="ext-form-grid">
                  <label class="field-label">扩展标识<input type="text" class="exo-input" id="extIdInput" placeholder="例如 realtime-3d-explorer" autocomplete="off" /></label>
                  <label class="field-label">显示名称<input type="text" class="exo-input" id="extNameInput" placeholder="例如 3D 文件分类预览" autocomplete="off" /></label>
                  <label class="field-label">展示位置
                    <select class="exo-select" id="extSlotSelect">
                      <option value="view">主区工作标签</option>
                      <option value="panel_widget">右侧面板卡片</option>
                      <option value="organ">群聊工具</option>
                      <option value="tool">扩展工具</option>
                    </select>
                  </label>
                  <label class="field-label">接入方式
                    <select class="exo-select" id="extHostKindSelect">
                      <option value="local_web">本机网页服务</option>
                      <option value="micro_html">单文件离线页面</option>
                      <option value="mcp_app">原生扩展应用</option>
                    </select>
                  </label>
                  <label class="field-label" style="grid-column:1/-1">本机地址或页面路径<input type="text" class="exo-input" id="extUrlInput" placeholder="http://localhost:4179/ 或 local-panel.html" autocomplete="off" /></label>
                  <label class="field-label">替换内置页面（可选）
                    <select class="exo-select" id="extReplacesViewSelect">
                      <option value="">不替换（仅作为独立扩展标签）</option>
                      <option value="vault">历史版本与文件 (vault)</option>
                      <option value="memory">知识与记忆 (memory)</option>
                      <option value="preview">效果预览 (preview)</option>
                      <option value="blueprint">任务与方案 (blueprint)</option>
                      <option value="progress">项目进度 (progress)</option>
                    </select>
                  </label>
                  <label class="field-label">适用范围
                    <select class="exo-select" id="extScopeSelect">
                      <option value="all">所有项目通用</option>
                      <option value="current">仅绑定当前项目</option>
                    </select>
                  </label>
                </div>
                <details id="extAdvancedFieldsDetails" style="font-size:12px;color:var(--exo-ink-secondary)">
                  <summary style="cursor:pointer;user-select:none">更多可选项：AI 工具接口地址与健康探活地址（可选）</summary>
                  <div class="ext-form-grid" style="margin-top:8px">
                    <label class="field-label">AI 工具接口地址（可选）<input type="text" class="exo-input" id="extEndpointInput" placeholder="http://localhost:4179/rpc" autocomplete="off" /></label>
                    <label class="field-label">健康探活地址（可选）<input type="text" class="exo-input" id="extHealthUrlInput" placeholder="http://localhost:4179/health（留空默认探测主地址）" autocomplete="off" /></label>
                  </div>
                </details>
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                  <span style="font-size:11.5px;color:var(--exo-ink-tertiary)">支持任意本机回环网页服务、离线单文件页面或原生扩展，替换后随时可一键恢复内置页面。</span>
                  <button type="button" class="btn-mini primary" id="extRegisterBtn">添加扩展</button>
                </div>
              </div>
            </div>
          </details>

          <div class="panel-card">
            <div class="section-head">
              <div class="section-title" style="font-size:14px">内置能力说明</div>
              <span class="section-sub">区分稳用核心与可替换模块，按需选用</span>
            </div>
            <div id="maturityManifestList" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,320px),1fr));gap:8px"></div>
          </div>
        </div>
      </section>

      <!-- View 6.5: Local Software & Extensions Inventory (Backed by /api/exoskeleton/assets) -->
      <section class="stage-view" id="viewLocalApps" data-stage-view="local_apps" aria-label="本机软件">
        <div class="stage-container" id="localAppsContent"></div>
      </section>

      <!-- View 7: Narrow Sidecar More Hub (5th Tab in 420px mode) -->
      <section class="stage-view" id="viewConnect" data-stage-view="connect" aria-label="更多">
        <div class="stage-container" id="connectHubBox"></div>
      </section>

      <!-- View 8: Open Extension Full-Stage Container -->
      <section class="stage-view is-flush" id="viewExtensionStage" data-stage-view="ext_stage" aria-label="扩展视图">
        <div class="ext-stage-wrap" id="extStageWrap"></div>
      </section>

      <!-- View 9: Dual-Model Comparison Arena -->
      <section class="stage-view" id="viewCompareStage" data-stage-view="compare_stage" aria-label="方案对比">
        <div class="compare-stage-wrap" id="compareStageWrap"></div>
      </section>

      <!-- View 10: On-Demand Empty Stage -->
      <section class="stage-view" id="viewEmptyStage" data-stage-view="empty_stage" aria-label="工作台已清空">
        <div class="stage-container" style="align-items:center;justify-content:center;min-height:60vh;text-align:center">
          <div class="panel-card" style="max-width:460px;align-items:center;padding:26px 24px">
            <div style="font-size:15px;font-weight:600;color:var(--exo-ink-primary)">当前项目主区模块已收起</div>
            <div style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.6">所有模块均可随时在「全部功能」中重新打开，布局设置会按项目自动保存。</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:center">
              <button type="button" class="btn-primary" data-open-modal="catalogModal">全部功能</button>
              <button type="button" class="btn-secondary" data-jump-view="home">回到全部项目</button>
            </div>
          </div>
        </div>
      </section>
      <!-- View 11: Multi-Harness Live Session Stage (Antigravity / Codex / DSH Direct Full Chat) -->
      <section class="stage-view is-flush" id="viewLiveSession" data-stage-view="live_session" aria-label="实时会话">
        <div class="live-session-stage" id="liveSessionStage"></div>
      </section>

        </div><!-- /.stage-primary-pane -->

        <!-- Optional Side-by-Side Split Divider & Secondary Live Pane -->
        <div class="split-divider hidden" id="splitPaneDivider" role="separator" aria-orientation="vertical" title="左右拖动调整分屏比例；双击恢复等宽"></div>
        <aside class="stage-split-pane hidden" id="stageSplitPane" aria-label="右侧分屏"></aside>
      </div><!-- /.stage-split-shell -->
    </main>

    <!-- Draggable Split Resizer: Center Stage <-> Right Panel -->
    <div class="pane-resizer${isEmbedded ? " is-hidden" : ""}" id="rightPaneResizer" data-resize-pane="right" role="separator" aria-orientation="vertical" title="左右拖动调整右侧面板宽度；双击收起或展开"></div>

    <!-- Narrow-Screen Right Panel Backdrop -->
    <div class="workbench-scrim" id="workbenchScrim"></div>

    <!-- Right Collapsible Per-Project Panel (Defaults to collapsed 0px; appears when assembled!) -->
    <aside class="side-workbench collapsed" id="sideWorkbenchPane" aria-label="右侧面板" inert aria-hidden="true">
      <div class="workbench-head">
        <div class="workbench-head-title">
          <span>右侧面板</span>
          <span class="pill-chip" id="workbenchRecipeBadge">项目卡片</span>
        </div>
        <div style="display:inline-flex;align-items:center;gap:3px">
          <button type="button" class="wb-ctrl-btn" id="workbenchAddBtn" title="从全部功能中为当前项目添加或移除卡片">添加</button>
          <button type="button" class="icon-btn icon-btn-compact" id="workbenchCollapseBtn" title="收起右侧面板" aria-label="收起右侧面板">
            <svg class="ic ic-xs" viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/></svg>
          </button>
        </div>
      </div>
      <div class="workbench-body" id="workbenchWidgetsBox"></div>
    </aside>

    <!-- Right On-Demand Side Peek Drawer -->
    <aside class="side-peek closed" id="sidePeek" aria-label="侧栏详情" inert aria-hidden="true">
      <div class="peek-header">
        <span class="peek-title" id="peekTitle">详情</span>
        <button type="button" class="icon-btn" id="closePeekBtn" title="关闭详情栏">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="peek-body" id="peekBody"></div>
    </aside>
  </div>

  <!-- 4. Minimal 26px Status Footer -->
  <footer class="bottom-bar" id="bottomBar">
    <div class="bottom-left">
      <span id="bottomStatusText">本机服务运行中</span>
      <span>·</span>
      <span id="bottomWorkspaceHint">项目就绪</span>
      <button type="button" class="ui-update-pill ui-update-pill-footer hidden" id="uiUpdateBannerFooter" title="界面已有新版，点击平滑刷新">界面已有新版 · 点击刷新</button>
    </div>
    <div class="bottom-right">
      <span id="bottomCmdkHint">Ctrl+K 搜索</span>
      <span>·</span>
      <span id="syncTime">同步：--:--:--</span>
    </div>
  </footer>

  <!-- Modal 1: Mobile Pairing + Optional Public Relay -->
  <div class="modal-backdrop" id="pairModal" role="dialog" aria-modal="true" aria-label="连接手机与远程中转">
    <div class="modal-card">
      <div class="modal-head">
        <span>连接手机与远程中转</span>
        <button type="button" class="icon-btn" data-close-modal="pairModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="pair-block" id="mobilePassCard">
          <div style="font-size:13.5px;font-weight:560">ShellMind 手机直连配对（局域网 · 热点 · 数据线 · 公网中转）</div>
          <div style="font-size:12px;color:var(--exo-ink-secondary)">在手机 ShellMind 中粘贴配对链接或输入下方 6 位连接码即可完成加密绑定。</div>
          <div class="pair-code-box">
            <div class="pair-code-digits" id="pairCodeVal">------</div>
            <div class="pair-code-actions">
              <button type="button" class="btn-mini primary" id="copyPairUriBtn">复制配对链接</button>
              <button type="button" class="btn-mini" id="copyPairCodeBtn">复制连接码</button>
              <button type="button" class="btn-mini" id="refreshPairCodeBtn">换一个</button>
            </div>
          </div>
          <div class="hidden" id="pairShellMindRow">
            <a class="btn-secondary" id="openShellMindModalLink" href="exo://pair" data-open-shellmind="1" style="width:100%">在本机 ShellMind 中打开并导入</a>
          </div>
          <div style="font-size:12px;color:var(--exo-ink-tertiary)" id="pairPassMeta">正在读取本机直连通道状态…</div>
          <div id="pairMobileControls" style="display:flex;flex-direction:column;gap:6px;padding-top:4px;border-top:1px solid var(--exo-border-hairline)">
            <div style="font-size:12px;color:var(--exo-ink-tertiary)" id="pairMobileSub">手机通过局域网、USB 或公网中转连上后自动亮起</div>
            <div style="font-size:12px;color:var(--exo-ink-secondary)" id="pairLastVerified">正在读取最近验证记录…</div>
            <div class="pair-mobile-btns">
              <button type="button" class="btn-mini" data-mobile-action="status" disabled aria-disabled="true" title="读取手机电量、网络与副屏状态">检测手机状态</button>
              <button type="button" class="btn-mini" data-mobile-action="notify" disabled aria-disabled="true" title="向手机推送一条加密提醒">发提醒到手机</button>
              <button type="button" class="btn-mini" data-mobile-action="usb-ignite" title="手机插着电脑数据线时，免 Wi-Fi 一键点亮后台副屏">USB 激活手机副屏</button>
            </div>
            <div id="pairMobileResult" style="font-size:11.5px;color:var(--exo-ink-secondary);display:none;padding:7px 9px;border-radius:8px;background:var(--exo-bg-subtle);line-height:1.5;white-space:pre-wrap"></div>
          </div>
        </div>

        <!-- Optional Remote Relay Settings (collapsed by default) -->
        <details class="pair-block" id="pairAdvancedRelayDetails">
          <summary style="font-size:13px;font-weight:560;cursor:pointer;user-select:none">查看远程连接与中转设置</summary>
          <div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
        <div class="pair-block" id="frpRelayCard">
          <div class="section-head">
            <span style="font-size:13.5px;font-weight:560">自定义远程中转（可选）</span>
            <span class="pill-chip" id="frpStatusPill">未连接</span>
          </div>
          <div style="font-size:13px;font-weight:550;line-height:1.6" id="frpConnectionFacts">正在读取本机中转程序与手机专用入口状态…</div>
          <div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.6" id="frpStatusSummary">正在核对手机连接…</div>
          <div class="frp-grid">
            <label class="field-label">服务器公网 IP 或域名
              <input type="text" class="exo-input" id="frpServerAddrInput" placeholder="例如 47.100.x.x 或 relay.example.com" autocomplete="off" />
            </label>
            <label class="field-label">中转服务端口
              <input type="number" class="exo-input" id="frpServerPortInput" value="7000" min="1" max="65535" />
            </label>
            <label class="field-label">公网映射端口
              <input type="number" class="exo-input" id="frpRemotePortInput" value="18957" min="1" max="65535" />
            </label>
            <label class="field-label">自定义 HTTPS 域名（可选）
              <input type="text" class="exo-input" id="frpCustomDomainInput" placeholder="留空则使用 IP 与映射端口" autocomplete="off" />
            </label>
          </div>
          <div class="pair-code-actions" style="justify-content:flex-start">
            <button type="button" class="btn-mini primary" id="frpSaveBtn">保存配置</button>
            <button type="button" class="btn-mini" id="frpToggleBtn" disabled>启动中转程序</button>
            <button type="button" class="btn-mini" id="frpProbeBtn">手动探测公网</button>
            <button type="button" class="btn-mini" id="frpCopyInstallBtn">复制服务器安装脚本</button>
          </div>
          <div style="font-size:11.5px;color:var(--exo-ink-tertiary)" id="frpHintText">未配置自建服务器不影响局域网与数据线直连。</div>
        </div>

        <div class="pair-block" id="frpAutoDeployCard">
          <div class="section-head">
            <span style="font-size:13.5px;font-weight:560">新买了云服务器？填公网 IP 一键配置远程连接</span>
          </div>
          <div style="font-size:12px;color:var(--exo-ink-secondary);line-height:1.6">填好服务器公网 IP 与登录方式，点击后自动配置远程连接并刷新上方连通状态与配对码，无需手工操作命令行。</div>
          <div class="frp-grid">
            <label class="field-label">云服务器公网 IP 或域名
              <input type="text" class="exo-input" id="frpAutoDeployHostInput" placeholder="例如 47.100.x.x 或 relay.example.com" autocomplete="off" />
            </label>
            <label class="field-label">登录用户名（默认 root）
              <input type="text" class="exo-input" id="frpAutoDeployUserInput" value="root" placeholder="root" autocomplete="off" />
            </label>
            <label class="field-label">登录私钥文件（选填）
              <div style="display:flex;gap:6px;align-items:center">
                <input type="text" class="exo-input" id="frpAutoDeployKeyInput" style="flex:1;min-width:0" placeholder="已配免密可留空，或点选私钥文件" autocomplete="off" />
                <button type="button" class="btn-mini hidden" id="pickFrpAutoDeployKeyBtn" data-pick-file-for="frpAutoDeployKeyInput" data-pick-title="选择服务器登录私钥文件">选择文件</button>
              </div>
            </label>
            <label class="field-label">一次性登录密码（选填，用完即焚）
              <input type="password" class="exo-input" id="frpAutoDeployPassInput" placeholder="无登录私钥时可填，绝不保存到硬盘" autocomplete="new-password" />
            </label>
          </div>
          <div class="pair-code-actions" style="justify-content:flex-start">
            <button type="button" class="btn-mini primary" id="frpAutoDeployBtn">一键配置远程连接</button>
          </div>
          <div style="font-size:12px;color:var(--exo-ink-tertiary);line-height:1.55" id="frpAutoDeployStatus">完成后将自动刷新连通状态、手机专用入口与手机配对码。</div>
        </div>

        <div class="pair-block" id="remoteTunnelCard">
          <div class="section-head">
            <span style="font-size:13px;font-weight:560">临时免费加密通道</span>
            <span class="pill-chip" id="cfTunnelPill">检测中</span>
          </div>
          <div style="font-size:12px;color:var(--exo-ink-secondary)" id="remoteTunnelSummary">正在检测临时加密通道状态…</div>
          <div class="pair-code-actions" style="justify-content:flex-start">
            <button type="button" class="btn-mini" id="toggleCfTunnelBtn">开启临时通道</button>
            <button type="button" class="btn-mini" id="refreshRemoteStatusBtn">刷新状态</button>
          </div>
          <div style="font-size:11.5px;color:var(--exo-ink-tertiary)" id="remoteTunnelHint">远程请求全部经由端到端加密校验，未加密直连将被拦截。</div>
        </div>

        <details class="pair-block" id="remoteWebUrlCard">
          <summary style="font-size:12.5px;font-weight:560;cursor:pointer">备用：自定义访问网址</summary>
          <div style="font-size:12px;color:var(--exo-ink-secondary);margin-top:6px">如已有自定义访问网址，可在此登记并自动合入手机配对链接。</div>
          <div class="pair-url-row" style="margin-top:8px">
            <input type="url" class="exo-input" id="remoteWebUrlInput" placeholder="https://..." autocomplete="off" />
            <button type="button" class="btn-mini" id="saveRemoteWebUrlBtn">保存</button>
          </div>
          <div style="font-size:11.5px;color:var(--exo-ink-tertiary);margin-top:4px" id="remoteWebUrlHint">留空保存可清除已存地址。</div>
        </details>
          </div>
        </details>

        <div class="setting-list" id="pairMembersList"></div>
      </div>
    </div>
  </div>

  <!-- Modal 2: Global Search & Quick Actions (Cmd/Ctrl+K) -->
  <div class="modal-backdrop" id="cmdkModal" role="dialog" aria-modal="true" aria-label="全局搜索与快捷操作">
    <div class="modal-card cmdk-card">
      <div class="cmdk-input-row">
        <svg class="ic ic-sm" viewBox="0 0 24 24" style="color:var(--exo-ink-tertiary)"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input type="text" class="cmdk-input" id="cmdkInput" placeholder="搜索项目、功能、动作或本地记忆…" autocomplete="off" />
        <span class="kbd-cap">ESC</span>
      </div>
      <div class="cmdk-list" id="cmdkList"></div>
    </div>
  </div>

  <div class="modal-backdrop" id="photoModal" role="dialog" aria-modal="true" aria-label="手机图片">
    <div class="modal-card" style="width:min(820px,94vw)">
      <div class="modal-head"><span id="photoTitle">手机图片</span><button type="button" class="btn-mini" data-close-modal="photoModal">关闭</button></div>
      <div class="modal-body" id="photoContent" aria-live="polite"></div>
    </div>
  </div>

  <!-- Modal 3: Settings & Policy Boundaries -->
  <div class="modal-backdrop" id="settingsModal" role="dialog" aria-modal="true" aria-label="设置">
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
            <span>外观主题（暖纸白 / 深墨夜）</span>
            <span style="font-size:12px;color:var(--exo-ink-tertiary)" id="modalThemeVal">暖纸白</span>
          </div>
          <div class="setting-item hidden" id="autoLaunchSettingRow">
            <div>
              <div>开机自动启动</div>
              <div style="font-size:11.5px;color:var(--exo-ink-tertiary)" id="autoLaunchSettingDesc">重启电脑后自动运行本机服务并保持手机连通</div>
            </div>
            <button type="button" class="toggle-pill" id="autoLaunchToggle" role="switch" aria-checked="false" aria-label="开机自动启动（重启电脑后自动运行本机服务并保持手机连通）"></button>
          </div>
          <div class="setting-item">
            <span>使用指南与教程</span>
            <button type="button" class="btn-mini" id="settingsOpenKitsBtn" data-open-kits="1">打开指南</button>
          </div>
          <div class="setting-item">
            <span>记忆同步（换机与备份）</span>
            <button type="button" class="btn-mini" id="settingsOpenMemSyncBtn">前往同步设置</button>
          </div>
          <div class="setting-item">
            <span>诊断面板显示本地端口详情</span>
            <span class="toggle-pill" id="advPortToggle" role="switch" aria-label="显示本地端口详情"></span>
          </div>
          <div class="setting-item">
            <span>桌面外骨骼版本</span>
            <span class="exo-num" style="font-size:12px;color:var(--exo-ink-tertiary)">v${escapeHtml(version)}<span id="uiBuildId" class="ui-build-subtle hidden" data-build-id="${escapeHtml(buildId)}" aria-hidden="true">build ${escapeHtml(buildId)}</span></span>
          </div>
          <div class="setting-item">
            <span>经典视图（兼容旧版界面）</span>
            <button type="button" class="btn-mini" id="openClassicBtn">打开经典视图</button>
          </div>
        </div>
        <div id="settingsPolicyBox"></div>
      </div>
    </div>
  </div>

  <!-- Modal 4: AI-First Onboarding (Connect First AI, Let Real Intelligence Lead) + Secondary Built-in Demo Kits -->
  <div class="modal-backdrop" id="kitsModal" role="dialog" aria-modal="true" aria-label="快速开始">
    <div class="modal-card kits-modal-card">
      <div class="modal-head">
        <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
          <span id="kitsModalTitle">开始使用外骨骼</span>
          <span id="kitsModalSubtitle" style="font-size:11.5px;font-weight:400;color:var(--exo-ink-tertiary)">接进你的第一个 AI，剩下的直接交给它</span>
        </div>
        <div style="display:inline-flex;align-items:center;gap:8px">
          <button type="button" class="btn-mini" id="exoGuideToggleKitsBtn" title="随包附带的专项场景示范（平时直接问你的 AI 即可）">内置示范</button>
          <button type="button" class="icon-btn" data-close-modal="kitsModal" title="关闭">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="modal-body">
        <div id="exoGuideOnboardingPane"></div>

        <div id="exoGuideKitsPane" class="hidden" style="display:flex;flex-direction:column;gap:10px">
          <div style="font-size:12px;color:var(--exo-ink-tertiary);padding:8px 10px;border-radius:var(--exo-radius-sm);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline)">
            这里是随包自带的专项场景示范教具，供特定需求参考；平时无需手动翻找，需要时直接让你的 AI 调用即可。
          </div>
          <div class="kits-top-bar">
            <div class="kits-switcher" id="kitsSwitcher" role="tablist" aria-label="切换示范教具"></div>
            <div style="display:inline-flex;align-items:center;gap:6px;flex-wrap:wrap">
              <button type="button" class="btn-secondary" id="kitsSendAiBtn">把这份示范发给 AI</button>
              <button type="button" class="btn-secondary" id="kitsInstallWfBtn">导入循环流程</button>
            </div>
          </div>
          <div style="font-size:12.5px;color:var(--exo-ink-secondary)" id="kitsSummaryLine">正在读取内置示范教具…</div>

          <div class="kits-reader-layout">
            <nav class="kits-doc-nav" id="kitsDocNav" aria-label="示范教具目录"></nav>
            <article class="kits-doc-pane" id="kitsDocPane">
              <div style="font-size:11.5px;color:var(--exo-ink-tertiary);margin-bottom:6px" id="kitsDocMeta"></div>
              <div id="kitsDocContent">正在加载原文…</div>
            </article>
          </div>

          <details class="kits-slop-card hidden" id="kitsSlopCard">
            <summary style="display:flex;align-items:center;justify-content:space-between;cursor:pointer;font-size:13px;font-weight:560">
              <span>粘贴一段文字，免联网测 AI 味儿</span>
              <span class="pill-chip ok">本地离线秒测</span>
            </summary>
            <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <div style="display:inline-flex;gap:6px;align-items:center;flex-wrap:wrap" id="kitsGenreGroup" role="group" aria-label="选择文体">
                  <button type="button" class="filter-chip active" data-slop-genre="prose">论文正文</button>
                  <button type="button" class="filter-chip" data-slop-genre="script">答辩讲稿</button>
                  <button type="button" class="btn-mini hidden" id="kitsSlopPickFileBtn" data-pick-slop-file="1" title="从本机选择纯文本文稿自动载入检测">选择文件</button>
                </div>
                <span style="font-size:11.5px;color:var(--exo-ink-tertiary)">纯本地运行，不会把文字发到网上</span>
              </div>
              <textarea class="exo-textarea" id="kitsSlopInput" rows="4" placeholder="粘贴一段中文论文正文或答辩讲稿，免联网秒测常见套话、翻译腔、机械开头与排版问题…"></textarea>
              <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                <span style="font-size:12px;color:var(--exo-ink-tertiary)" id="kitsSlopHint">不用配模型和梯子，粘贴后点右侧按钮立刻出结论</span>
                <button type="button" class="btn-primary" id="kitsSlopRunBtn">立即离线体检</button>
              </div>
              <div class="hidden" id="kitsSlopResult" aria-live="polite" style="padding:10px 12px;border-radius:var(--exo-radius-sm);background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);font-size:12.5px"></div>
            </div>
          </details>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal 5: Create New Project / Topic Space -->
  <div class="modal-backdrop" id="createSpaceModal" role="dialog" aria-modal="true" aria-label="新建项目">
    <div class="modal-card create-space-modal-card">
      <div class="modal-head">
        <span>新建项目</span>
        <button type="button" class="icon-btn" data-close-modal="createSpaceModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <label class="field-label">项目名称
          <input type="text" class="exo-input" id="createSpaceNameInput" placeholder="例如：毕业论文润色、声学微调、趣味日常群" autocomplete="off" />
        </label>
        <div style="display:flex;flex-direction:column;gap:6px">
          <div style="font-size:12px;font-weight:560;color:var(--exo-ink-secondary)">选择初始模板（创建后仍可随时增减模块）</div>
          <div class="template-grid" id="createSpaceTemplates"></div>
        </div>
        <div class="frp-grid">
          <label class="field-label">关联本地文件夹（可选，留空即建纯话题空间）
            <div style="display:flex;gap:6px;align-items:center">
              <input type="text" class="exo-input" id="createSpaceWsInput" style="flex:1;min-width:0" placeholder="留空无需文件夹，适合日常讨论与灵感记录" autocomplete="off" />
              <button type="button" class="btn-mini hidden" id="pickCreateSpaceWsBtn" data-pick-dir-for="createSpaceWsInput" data-pick-title="选择项目本地文件夹">选择文件夹</button>
            </div>
          </label>
          <label class="field-label">每日预算提醒上限（元，可选）
            <input type="number" class="exo-input" id="createSpaceBudgetInput" min="0" step="0.5" placeholder="例如 5（留空不设限）" />
          </label>
        </div>
        <label class="field-label" id="createSpacePersonaWrap">风格与约定笔记（可选，随时可在右侧面板修改）
          <textarea class="exo-textarea" id="createSpacePersonaInput" rows="2" placeholder="例如：保持简洁口吻，每晚 9 点汇总今日进展…"></textarea>
        </label>
        <div style="display:flex;justify-content:flex-end;gap:8px">
          <button type="button" class="btn-secondary" data-close-modal="createSpaceModal">取消</button>
          <button type="button" class="btn-primary" id="submitCreateSpaceBtn">创建并打开</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal 6: Unified Tools & Search Panel -->
  <div class="modal-backdrop" id="catalogModal" role="dialog" aria-modal="true" aria-label="工具与搜索">
    <div class="modal-card catalog-modal-card">
      <div class="modal-head">
        <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
          <span>工具与搜索</span>
          <span class="sr-only">全部功能</span>
          <span class="pill-chip" id="catalogSpacePill">当前项目</span>
        </div>
        <button type="button" class="icon-btn modal-close-hit" data-close-modal="catalogModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <label class="mem-search-wrap catalog-search-unified" style="max-width:none;flex:1">
            <svg class="ic ic-sm" viewBox="0 0 24 24" style="color:var(--exo-ink-tertiary)"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input type="text" id="catalogSearchInput" placeholder="搜索工具、项目、知识库或功能，如：盲评、历史版本、网页 AI…" autocomplete="off" />
          </label>
          <button type="button" class="btn-mini" id="catalogOpenWebAiBtn">连接网页版 AI</button>
          <button type="button" class="btn-mini" id="catalogOpenVaultExtBtn">管理扩展</button>
        </div>

        <div id="catalogEcosystemsBanner"></div>
        <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap" id="catalogCategoryTabs"></div>
        <div class="catalog-grid" id="catalogItemsGrid"></div>
        <div id="catalogSpaceModulesStrip" class="catalog-modules-fold"></div>
      </div>
    </div>
  </div>

  <!-- Modal 7: Browser Web AI Bridge -->
  <div class="modal-backdrop" id="webAiModal" role="dialog" aria-modal="true" aria-label="连接网页版 AI">
    <div class="modal-card webai-modal-card">
      <div class="modal-head">
        <div style="display:flex;align-items:baseline;gap:8px;flex-wrap:wrap">
          <span>连接网页版 AI</span>
          <span class="pill-chip" id="webAiReadyBadge">检测中</span>
        </div>
        <button type="button" class="icon-btn" data-close-modal="webAiModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body">
        <div class="webai-compliance-bar">
          直接复用本机浏览器里已登录的网页版 AI，不保存账号密码，遇登录或验证码交由你亲自完成。
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
          <div style="font-size:12.5px;color:var(--exo-ink-secondary)" id="webAiBrowserStatus">正在检测本机可见浏览器连接状态…</div>
          <button type="button" class="btn-mini" id="refreshWebAiStatusBtn">重新检测</button>
        </div>
        <div class="webai-provider-grid" id="webAiProvidersGrid"></div>
        <details class="pair-block" id="webAiCustomDetails">
          <summary style="font-size:12.5px;font-weight:560;cursor:pointer">接入自定义网页版 AI 站点或指定连接端口（可选）</summary>
          <div class="frp-grid" style="margin-top:8px">
            <label class="field-label">自定义站点名称
              <input type="text" class="exo-input" id="webAiCustomIdInput" placeholder="例如 my-ai-site" autocomplete="off" />
            </label>
            <label class="field-label">网页对话地址 (https://)
              <input type="url" class="exo-input" id="webAiCustomUrlInput" placeholder="https://example.com/chat" autocomplete="off" />
            </label>
            <label class="field-label">本机浏览器连接端口（默认 19222）
              <input type="number" class="exo-input" id="webAiCdpPortInput" min="1024" max="65535" placeholder="19222" />
            </label>
            <div style="display:flex;align-items:flex-end">
              <button type="button" class="btn-mini primary" id="connectCustomWebAiBtn">连接自定义站点</button>
            </div>
          </div>
        </details>
      </div>
    </div>
  </div>

  <!-- Modal 8: In-Page Input Prompt Dialog (Electron-safe replacement for browser prompt) -->
  <div class="modal-backdrop" id="inputPromptModal" role="dialog" aria-modal="true" aria-labelledby="inputPromptTitle">
    <div class="modal-card" style="width:min(440px,92vw)">
      <div class="modal-head">
        <span id="inputPromptTitle">输入内容</span>
        <button type="button" class="icon-btn" id="inputPromptCloseBtn" data-close-modal="inputPromptModal" title="关闭">
          <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
        </button>
      </div>
      <div class="modal-body" style="gap:10px">
        <div id="inputPromptDesc" style="font-size:12.5px;color:var(--exo-ink-secondary);line-height:1.5"></div>
        <input type="text" class="exo-input" id="inputPromptField" autocomplete="off" />
        <div style="display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn-secondary hidden" id="inputPromptCopyBtn">一键复制</button>
          <button type="button" class="btn-secondary" id="inputPromptCancelBtn" data-close-modal="inputPromptModal">取消</button>
          <button type="button" class="btn-primary" id="inputPromptConfirmBtn">确认</button>
        </div>
      </div>
    </div>
  </div>

  <!-- Modal 9: In-Place Attachment Preview Dialog (Image / PDF / Code & Text / Download & Copy Path) -->
  <div class="modal-backdrop" id="attachmentPreviewModal" role="dialog" aria-modal="true" aria-labelledby="attPreviewTitle">
    <div class="modal-card att-preview-modal-card">
      <div class="modal-head">
        <div class="att-preview-head-info">
          <span id="attPreviewTitle" class="att-preview-title">附件预览</span>
          <span id="attPreviewMeta" class="att-preview-meta"></span>
        </div>
        <div class="att-preview-head-actions">
          <button type="button" class="btn-mini hidden" id="attPreviewCopyPathBtn" title="复制该附件的本机绝对路径">复制路径</button>
          <a class="btn-mini hidden" id="attPreviewDownloadBtn" href="#" download>下载</a>
          <button type="button" class="icon-btn" id="attPreviewCloseBtn" data-close-modal="attachmentPreviewModal" title="关闭">
            <svg class="ic ic-sm" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg>
          </button>
        </div>
      </div>
      <div class="modal-body att-preview-body" id="attPreviewBody" aria-live="polite"></div>
    </div>
  </div>

  <!-- Full-Window Drag-and-Drop Overlay (pointer-events: none so embedded iframes remain directly droppable) -->
  <div class="global-drop-overlay hidden" id="globalDropOverlay" aria-hidden="true">
    <div class="global-drop-card">
      <div class="global-drop-icon" aria-hidden="true">
        <svg class="ic ic-lg" viewBox="0 0 24 24"><path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
      </div>
      <div class="global-drop-title">松手添加附件</div>
      <div class="global-drop-sub">支持图片、PDF、文档与代码</div>
      <div class="global-drop-target" id="globalDropTargetHint">将添加到当前活跃输入区</div>
    </div>
  </div>

  <div class="toast" id="toast" role="status" aria-live="polite"></div>
</div>

<!-- On-demand Classic Workbench overlay (preserves full DSH-compatible React host shim) -->
<div class="classic-shell" id="classicShell" aria-label="经典旧工作台视图">
  <header class="classic-bar">
    <span style="font-size:13px;font-weight:560">外骨骼工作台 · 经典视图</span>
    <button type="button" class="btn-mini" id="backToCockpitBtn">返回工作台</button>
  </header>
  <main class="classic-main">
    <div id="exo-input-dock-mount" data-slot="conversation.input.dock"></div>
    <div id="exo-sidebar-mount" data-slot="sidebar.right.pane.tab" data-rightbar-col="true" data-expanded="true">
      <div id="exo-boot-state">正在按需加载经典工作台…</div>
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
