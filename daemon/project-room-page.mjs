/** Local, same-origin project room & member direct view for the owner. No external resources. */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { reportMarkup, mobileReportClient } from "./mobile-report-panel.mjs";
import { renderProjectRoomStyles } from "./project-room-styles.mjs";
import { thoughtViewHtml } from "./thought-view.mjs";
import { renderUiErrorHumanizerClientSnippet } from "./ui-error-humanizer.mjs";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOM_CLIENT_FILES = Object.freeze([
  "project-room-client/10-core-state-and-sidebar.js",
  "project-room-client/20-attachments-mentions-and-direct.js",
  "project-room-client/30-composer-and-richtext.js",
  "project-room-client/40-feed-and-messaging.js",
  "project-room-client/50-events-dialogs-and-realtime.js",
]);

function readProjectRoomClientBody() {
  return PROJECT_ROOM_CLIENT_FILES
    .map((relPath) => readFileSync(join(DAEMON_DIR, relPath), "utf8"))
    .join("\n");
}

export function renderProjectRoom() {
  const clientScript = readProjectRoomClientBody();
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>项目群聊 · 外骨骼</title>
<style>
${renderProjectRoomStyles()}
</style></head><body>
<header class="flex spread">
  <div class="flex">
    <span class="emblem">群</span>
    <h1>项目群聊</h1>
    <span class="mode-tag" id="viewBadge" hidden></span>
  </div>
  <nav class="flex" aria-label="顶部导航">
    <button id="themeToggle" type="button" title="切换浅色或深色界面">深色</button>
    <button id="openReport" type="button" aria-haspopup="dialog" aria-controls="reportPanel">手机汇报</button>
    <a id="team" class="nav-link" href="/team">协作进度</a>
    <a id="home" class="nav-link" href="/">返回首页</a>
  </nav>
</header>
<main>
  <div id="embeddedScrim" class="embedded-scrim" aria-hidden="true"></div>
  <aside id="sidebar" aria-label="群聊与成员列表">
    <div class="side-top">
      <select id="switch" aria-label="选择群聊"></select>
      <button id="toggleSidebar" type="button" aria-expanded="false" aria-controls="sideScroll">群与成员</button>
      <input type="search" id="filter" aria-label="搜索群聊或成员" placeholder="搜索群聊、项目或成员">
    </div>
    <div class="side-scroll" id="sideScroll">
      <section class="side-section" data-section="all-room" aria-label="全员群">
        <div class="side-head"><h3>全员群</h3><span id="allCount"></span></div>
        <div id="channelAll" class="room-list"></div>
      </section>
      <section class="side-section" data-section="custom-groups" aria-label="自建群聊">
        <div class="side-head">
          <h3>自建群聊</h3>
          <div class="flex" style="gap:6px">
            <span id="customCount">0 个</span>
            <button id="createGroupBtn" type="button" class="side-action-btn">+ 新建群聊</button>
          </div>
        </div>
        <div id="customChannels" class="room-list"></div>
      </section>
      <section class="side-section" data-section="project-rooms" aria-label="项目群聊">
        <div class="side-head"><h3>项目群聊</h3><span id="projectCount">0 个</span></div>
        <div id="channels" class="room-list"></div>
      </section>
      <section class="side-section" data-section="direct-members" aria-label="单独找成员">
        <div class="side-head"><h3>单独找成员</h3><span id="memberCount">0 位</span></div>
        <div id="directRoster" class="room-list"></div>
      </section>
    </div>
    <div class="side-foot">全员群只显示全员群发言，各项目群记录各自保存。点成员可查看单聊详情。</div>
  </aside>
  <section class="stage">
    <div id="chatView" class="chat">
      <div class="heading">
        <div class="heading-main">
          <button id="embeddedRosterBtn" type="button" class="embedded-only compact-btn" aria-expanded="false" aria-controls="sidebar">群列表</button>
          <h2 id="title">正在读取群聊…</h2>
          <span id="summary" class="header-count-pill" role="button" tabindex="0" title="点击查看本群成员"></span>
        </div>
        <div class="heading-actions">
          <button id="roomUiUpdateBtn" type="button" class="compact-btn ui-update-btn" hidden title="界面已有新版，点击平滑刷新">界面已有新版 · 点击刷新</button>
          <button id="quickMuteExcludeBtn" type="button" class="compact-btn quick-mute-btn" hidden aria-haspopup="dialog" aria-expanded="false" aria-controls="excludePopup" title="临时跳过某人或设置免打扰">暂不提醒</button>
          <button id="inviteApiObserverBtn" type="button" class="api-obs-room-btn compact-btn" hidden title="用独立 API 额度添加一位代码助手加入当前群聊">+ API 助手</button>
          <button id="invite" type="button" class="invite-btn compact-btn" disabled>拉人进群</button>
          <div class="menu-wrap">
            <button id="roomMenuBtn" type="button" class="compact-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="roomMenu"><span class="narrow-hide">群设置 </span>⋯</button>
            <div id="roomMenu" class="popover-menu header-menu" role="menu" hidden>
              <button id="members" type="button" class="menu-item" role="menuitem" disabled>成员列表</button>
              <button id="catchupBtn" type="button" class="menu-item" role="menuitem" disabled title="按需提炼最多 3 句关键进展，点击直达原话">消息速览</button>
              ${thoughtViewHtml()}
              <button id="topCreateGroupBtn" type="button" class="menu-item" role="menuitem">+ 新建群聊</button>
              <button id="renameGroupBtn" type="button" class="menu-item" role="menuitem" hidden>改名</button>
              <button id="embeddedReportBtn" type="button" class="menu-item" role="menuitem" aria-haspopup="dialog" aria-controls="reportPanel">手机汇报</button>
              <button id="refresh" type="button" class="menu-item" role="menuitem" title="已接入实时推送，点击可立即同步">实时同步</button>
              <div class="menu-meta"><small id="clock"></small></div>
              <button id="dissolveGroupBtn" type="button" class="menu-item danger-btn" role="menuitem" hidden>解散群聊</button>
            </div>
          </div>
        </div>
      </div>
      <div id="catchupBar" class="catchup-bar" hidden aria-label="群聊消息速览"></div>
      <div id="workStatusBar" class="work-status-bar" hidden aria-live="polite" aria-label="成员任务进度"></div>
      <div id="notice" role="status" aria-live="polite"></div>
      <div id="threadFilterBar" class="thread-filter-bar" hidden aria-label="话题筛选栏"></div>
      <div class="feed-wrap">
        <div id="feed" role="region" aria-label="群聊记录" tabindex="0">
          <button id="earlier" type="button" hidden>查看更早消息</button>
          <div id="list"></div>
          <div id="empty" class="sub"></div>
        </div>
        <button id="newMessagesPill" type="button" class="new-msg-pill" hidden aria-live="polite"></button>
      </div>
      <form id="composer" hidden>
        <div id="composerResizer" class="composer-resizer" role="separator" aria-orientation="horizontal" title="上下拖动调节输入区高度；双击恢复自动高度"></div>
        <div id="mentionPopup" class="mention-popup" role="listbox" aria-label="选择要提醒的群成员" hidden></div>
        <div id="reply" class="reply-bar" hidden>
          <small id="quote"></small>
          <button class="reply-toggle-btn" type="button" id="replyModeToggle" hidden>仅留群内</button>
          <button class="reply-close-btn" type="button" id="cancelReply" title="取消回复" aria-label="取消回复">×</button>
        </div>
        <div id="directoryNotice" class="flex" hidden>
          <span class="grow" role="status" id="directoryText"></span>
          <button type="button" id="retryDirectory">重试</button>
        </div>
        <div id="unknownMentionNotice" class="unknown-mention-bar" role="alert" hidden>
          <span class="grow" id="unknownMentionText"></span>
          <button type="button" id="unknownMentionPick">重新选人</button>
          <button type="button" id="unknownMentionForce">仍然通知全群 AI</button>
        </div>
        <div id="attachmentList" class="composer-attachments" aria-label="待发送附件" hidden></div>
        <div id="activeMentionsBar" class="active-mentions-bar" aria-label="已点名成员" hidden></div>
        <select id="mode" aria-label="发送范围" hidden>
          <option value="all">发到全群</option>
          <option value="" hidden disabled>选择发送范围</option>
          <option value="target">点名发送</option>
          <option value="silent">仅写入讨论</option>
        </select>
        <textarea id="text" rows="1" aria-describedby="count" aria-label="群消息" placeholder="发消息，打 @ 选人，支持贴图/拖文件"></textarea>
        <div class="composer-foot">
          <div class="composer-tools">
            <input id="attachInput" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,image/bmp,.svg,.pdf,.md,.markdown,.txt,.json,.jsonl,.csv,.tsv,.log,.yaml,.yml,.toml,.ini,.xml,.cdxml,.cdx,.py,.js,.mjs,.cjs,.ts,.tsx,.jsx,.css,.html,.sql,.sh,.ps1,.bat,.c,.cpp,.h,.go,.rs,.java,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.odt,.ods,.odp,.rtf,.zip,.7z,.tar,.gz,.mol,.sdf,.cif,.xyz,.tex,.bib">
            <button id="attachBtn" type="button" class="tool-btn" title="添加图片或文件（支持全窗口拖入文件或直接 Ctrl+V 粘贴）"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 7.5 7.6 13.4a3.5 3.5 0 0 1-5-5l6.4-6.4a2.3 2.3 0 0 1 3.3 3.3L6 11.6a1.1 1.1 0 1 1-1.6-1.6l5.4-5.4"/></svg><span>附件</span></button>
            <button id="pick" type="button" class="tool-btn" title="点名群成员">@</button>
            <button id="excludeBtn" type="button" class="tool-btn exclude-btn" hidden aria-haspopup="dialog" aria-expanded="false" aria-controls="excludePopup" title="本次全群发临时排除特定成员（发完自动恢复）">排除某人</button>
            <button id="anonBadgeBtn" type="button" class="anon-active-pill" hidden title="当前已开启匿名发言（向 AI 隐藏机主身份），点击立即关闭">匿名中 ×</button>
            <span class="small" id="count" aria-live="polite"></span>
          </div>
          <div id="excludePopup" class="exclude-popup" role="dialog" aria-label="本次全群发临时排除成员" hidden></div>
          <div class="send-split">
            <button id="send" class="primary send-main" type="submit">通知全群 AI</button>
            <button id="sendSplitBtn" class="primary send-chevron" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="sendModeMenu" title="切换发送模式（通知全群 AI / 仅发备忘 / 匿名发言）">▾</button>
            <div id="sendModeMenu" class="popover-menu send-mode-menu" role="menu" hidden>
              <button id="modeOptAll" type="button" class="send-mode-item" role="menuitemradio" aria-checked="true">
                <strong>通知全群 AI</strong>
                <small>群里所有活跃 AI 都会收到并回复</small>
              </button>
              <button id="modeOptSilent" type="button" class="send-mode-item" role="menuitemradio" aria-checked="false">
                <strong>仅发备忘（不叫 AI）</strong>
                <small>只记在群里或给人看，不打扰任何 AI，不耗额度</small>
              </button>
              <div class="send-mode-sep" role="separator"></div>
              <button id="modeOptAnonymous" type="button" class="send-mode-item send-mode-toggle" role="menuitemcheckbox" aria-checked="false">
                <span class="send-mode-row">
                  <strong>匿名发言（向 AI 隐藏机主身份）</strong>
                  <span id="modeOptAnonymousState" class="send-mode-pill">已关闭</span>
                </span>
                <small>以普通群友代号参与讨论，可与全群 / 点名 / 仅发备忘自由组合</small>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
    <div id="directView" class="direct" hidden aria-label="成员单聊视图">
      <div class="heading flex spread">
        <div class="flex grow">
          <button id="backToRoom" type="button">返回群聊</button>
          <button id="directAvatar" type="button" class="m-avatar direct-avatar-btn" title="点击切换免打扰 · 右键打开更多操作"></button>
          <div class="grow">
            <h2 id="directTitle">成员单聊</h2>
            <small id="directSub"></small>
          </div>
        </div>
        <div class="flex">
          <button id="reloadDirect" type="button">重新核对</button>
        </div>
      </div>
      <div id="directBody" class="direct-body"></div>
    </div>
  </section>
</main>
<div id="avatarContextMenu" class="popover-menu avatar-ctx-menu" role="menu" popover="auto" hidden></div>
<div id="roomDropOverlay" class="room-drop-overlay" hidden aria-hidden="true">
  <div class="room-drop-card">
    <div class="room-drop-icon" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 16V4"/><path d="m7 9 5-5 5 5"/><path d="M20 16.5v2A2.5 2.5 0 0 1 17.5 21h-11A2.5 2.5 0 0 1 4 18.5v-2"/></svg>
    </div>
    <div id="roomDropTitle" class="room-drop-title">松手即可添加到本群附件</div>
    <div id="roomDropSub" class="room-drop-sub">支持图片、PDF、文档与代码文件（单文件上限 20MB，最多 8 个）</div>
  </div>
</div>
<dialog id="dialog" aria-labelledby="caption">
  <div class="flex spread"><h2 id="caption"></h2><button id="cancel" type="button">取消</button></div>
  <p id="explain" class="small"></p>
  <div id="contextPreview" class="ctx-preview" hidden></div>
  <div id="dialogFilters" class="filter-tabs" hidden></div>
  <div id="people"></div>
  <button class="primary" id="confirm" type="button">确认</button>
</dialog>
<dialog id="attachmentViewerDialog" aria-labelledby="attViewerTitle">
  <div class="att-viewer-shell">
    <div class="att-viewer-head">
      <div class="att-viewer-title-wrap">
        <span id="attViewerExt" class="msg-file-ext">FILE</span>
        <div class="att-viewer-title-box">
          <h3 id="attViewerTitle">附件查看</h3>
          <span id="attViewerMeta" class="att-viewer-meta"></span>
        </div>
      </div>
      <button id="attViewerClose" type="button" class="compact-btn">关闭</button>
    </div>
    <div id="attViewerBody" class="att-viewer-body"></div>
    <div class="att-viewer-foot">
      <span id="attViewerStatus" class="att-viewer-status" role="status" aria-live="polite"></span>
      <div id="attViewerActions" class="att-viewer-actions"></div>
    </div>
  </div>
</dialog>
<dialog id="apiObserverDialog" aria-labelledby="apiObsDlgHeading">
  <div class="flex spread">
    <h2 id="apiObsDlgHeading">添加 API 助手</h2>
    <button id="apiObsDlgClose" type="button">关闭</button>
  </div>
  <p class="small">支持 DeepSeek、智谱 GLM、Kimi、通义千问、OpenRouter、OpenAI 及任意兼容接口。可保存多套密钥并同时多开拉进同一个群，各扣各的 API 额度。</p>
  <div id="apiObsDlgStatus" class="api-obs-dlg-status" hidden></div>
  <datalist id="apiObsDlgWsList"></datalist>
  <div id="apiObsDlgPickSection" hidden>
    <div class="dialog-field">
      <label>勾选要拉入本群的 API 助手（支持多选同时多开）</label>
      <div id="apiObsDlgPickList" class="api-obs-pick-list" role="group" aria-label="已保存的 API 助手"></div>
      <select id="apiObsDlgProfile" hidden aria-hidden="true"></select>
    </div>
    <div class="dialog-field">
      <label for="apiObsDlgWs">助手要读取的项目目录</label>
      <input id="apiObsDlgWs" type="text" list="apiObsDlgWsList" placeholder="默认当前群的项目目录">
    </div>
    <div class="dialog-field">
      <label for="apiObsDlgTitle">群内昵称（仅单选时生效，多开自动使用各自配置名）</label>
      <input id="apiObsDlgTitle" type="text" placeholder="留空则使用各自配置名称">
    </div>
  </div>
  <div id="apiObsDlgCreateSection" hidden>
    <div class="dialog-field">
      <label>一键选常用模型厂商（也可填任意中转或本地接口）</label>
      <div class="api-obs-presets" id="apiObsDlgPresets" role="group" aria-label="模型厂商预设">
        <button type="button" class="api-obs-preset-btn" data-api-preset="deepseek">DeepSeek</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="glm">智谱 GLM</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="kimi">Kimi</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="qwen">通义千问</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="openrouter">OpenRouter</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="openai">OpenAI</button>
        <button type="button" class="api-obs-preset-btn" data-api-preset="custom">自定义兼容</button>
      </div>
    </div>
    <div class="api-obs-dlg-grid">
      <div class="dialog-field">
        <label for="apiObsDlgNewName">配置名称</label>
        <input id="apiObsDlgNewName" type="text" value="DeepSeek 助手" placeholder="如：DeepSeek / GLM / Kimi 助手">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewKey">API 密钥</label>
        <input id="apiObsDlgNewKey" type="password" autocomplete="new-password" placeholder="粘贴对应厂商或中转接口密钥">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewBaseUrl">接口地址</label>
        <input id="apiObsDlgNewBaseUrl" type="text" value="https://api.deepseek.com/v1" placeholder="如 https://api.deepseek.com/v1">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewModel">模型名</label>
        <input id="apiObsDlgNewModel" type="text" value="deepseek-chat" placeholder="如 deepseek-chat / glm-4.5 / kimi-k2">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewWireApi">接口协议</label>
        <select id="apiObsDlgNewWireApi">
          <option value="auto">自动匹配（非 OpenAI 默认 Chat）</option>
          <option value="chat" selected>Chat Completions（DeepSeek / GLM / Kimi / 千问）</option>
          <option value="responses">Responses API（OpenAI 新版）</option>
        </select>
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewSandbox">权限模式</label>
        <select id="apiObsDlgNewSandbox">
          <option value="read-only">只读看代码（推荐）</option>
          <option value="workspace-write">可协助改文件</option>
        </select>
      </div>
      <div class="dialog-field api-obs-dlg-full">
        <label for="apiObsDlgNewWs">助手要读取的项目目录</label>
        <input id="apiObsDlgNewWs" type="text" list="apiObsDlgWsList" placeholder="默认当前群的项目目录">
      </div>
    </div>
  </div>
  <div class="api-obs-dlg-foot">
    <div class="flex">
      <button id="apiObsDlgSwitchNew" type="button" class="link small" hidden>+ 新增其他厂商配置（支持多开）</button>
      <button id="apiObsDlgSwitchPick" type="button" class="link small" hidden>返回多选已有配置</button>
    </div>
    <div class="dialog-actions">
      <button id="apiObsDlgCancel" type="button">取消</button>
      <button id="apiObsDlgSubmit" type="button" class="primary">拉入本群</button>
    </div>
  </div>
</dialog>
${reportMarkup}
<script src="/api/exoskeleton/drafts/client.js"></script>
<script>(function projectRoomClient() {
  "use strict";
${renderUiErrorHumanizerClientSnippet()}${clientScript}})();(${mobileReportClient.toString()})();</script></body></html>`;
}
