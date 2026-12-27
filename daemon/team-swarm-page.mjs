/**
 * Multi-Person + Multi-AI Team Swarm UI (`daemon/team-swarm-page.mjs`).
 *
 * Plain-language, zero-CDN, CSP-safe (no inline event handlers, no innerHTML XSS sinks),
 * matching Exoskeleton Warm Paper-White / Deep Ink / Forest Teal tokens.
 */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";

export function renderTeamSwarmPage() {
  const tokenCss = renderCockpitTokenStyles();
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>外骨骼 · 多人协作</title>
<style>
${tokenCss}
*{box-sizing:border-box}
html,body{height:100%;margin:0;overflow:hidden;background:var(--exo-bg-canvas);color:var(--exo-ink-primary);font:14px/1.55 "PingFang SC","Microsoft YaHei UI","Segoe UI",system-ui,sans-serif}
button,input,select,textarea{font:inherit;color:inherit}
button{cursor:pointer;border:1px solid var(--exo-border-subtle);background:var(--exo-bg-surface);border-radius:8px;padding:6px 11px;transition:background .14s,border-color .14s,color .14s}
button:hover:not(:disabled){background:var(--exo-bg-surface-hover);border-color:var(--exo-border-strong)}
button:disabled{opacity:.5;cursor:not-allowed}
button.primary{background:var(--exo-action-primary-bg);color:var(--exo-action-primary-ink);border-color:var(--exo-action-primary-bg);font-weight:600}
button.primary:hover:not(:disabled){background:var(--exo-action-primary-hover);border-color:var(--exo-action-primary-hover)}
button.danger{color:var(--exo-alert);border-color:var(--exo-alert-border);background:var(--exo-alert-soft)}
button.danger:hover:not(:disabled){background:var(--exo-alert);color:#fff;border-color:var(--exo-alert)}
button.ghost{background:transparent;border-color:transparent}
button.ghost:hover:not(:disabled){background:var(--exo-bg-surface-hover);border-color:var(--exo-border-hairline)}
button.sm{padding:4px 9px;font-size:12.5px}
input,select,textarea{border:1px solid var(--exo-border-subtle);background:var(--exo-bg-surface);border-radius:8px;padding:7px 10px;outline:none}
input:focus,select:focus,textarea:focus{border-color:var(--exo-brand-accent);box-shadow:0 0 0 3px var(--exo-brand-accent-soft)}

.swarm-shell{display:grid;grid-template-columns:248px minmax(0,1fr) 316px;height:100vh;width:100%;overflow:hidden;position:relative}
.swarm-shell.board-hidden{grid-template-columns:248px minmax(0,1fr)}
.swarm-shell.board-hidden .board-pane{display:none}
.drawer-scrim{display:none;position:fixed;inset:0;background:var(--exo-bg-scrim);z-index:25}
.board-close-btn,.rooms-close-btn{display:none}

/* Left rooms pane */
.rooms-pane{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--exo-bg-shell);border-right:1px solid var(--exo-border-hairline)}
.pane-head{padding:12px 14px;border-bottom:1px solid var(--exo-border-hairline);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0}
.pane-title{font-size:15px;font-weight:700;margin:0;display:flex;align-items:center;gap:7px}
.me-box{padding:10px 12px;border-bottom:1px solid var(--exo-border-hairline);display:grid;gap:6px;flex-shrink:0}
.me-row{display:flex;gap:6px;align-items:center}
.me-row input{flex:1 1 auto;min-width:0;padding:5px 8px;font-size:13px}
.room-actions{padding:10px 12px;display:grid;grid-template-columns:1fr 1fr;gap:7px;border-bottom:1px solid var(--exo-border-hairline);flex-shrink:0}
.room-list{flex:1 1 auto;min-height:0;overflow-y:auto;padding:8px;display:grid;gap:6px;align-content:start}
.room-card{width:100%;text-align:left;padding:9px 10px;border-radius:10px;border:1px solid transparent;background:transparent;display:grid;gap:4px}
.room-card:hover{background:var(--exo-bg-surface);border-color:var(--exo-border-hairline)}
.room-card.is-active{background:var(--exo-bg-surface);border-color:var(--exo-brand-accent);box-shadow:0 1px 4px rgba(0,0,0,.04)}
.room-card-top{display:flex;align-items:center;justify-content:space-between;gap:6px}
.room-card-name{font-weight:650;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.room-card-meta{font-size:12px;color:var(--exo-ink-tertiary);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pill{display:inline-flex;align-items:center;gap:4px;font-size:11px;line-height:1.3;padding:2px 7px;border-radius:999px;background:var(--exo-bg-subtle);color:var(--exo-ink-secondary);border:1px solid var(--exo-border-hairline);white-space:nowrap}
.pill.ok{background:var(--exo-ok-soft);color:var(--exo-ok);border-color:var(--exo-ok-border)}
.pill.amber{background:var(--exo-amber-soft);color:var(--exo-amber);border-color:var(--exo-amber-border)}
.pill.alert{background:var(--exo-alert-soft);color:var(--exo-alert);border-color:var(--exo-alert-border)}
.pill.ai{background:var(--exo-role-host-soft);color:var(--exo-role-host);border-color:var(--exo-role-host-border)}
.dot{width:7px;height:7px;border-radius:50%;display:inline-block;background:var(--exo-idle)}
.dot.live{background:var(--exo-ok)}
.dot.warn{background:var(--exo-amber)}
.pane-foot{padding:9px 12px;border-top:1px solid var(--exo-border-hairline);font-size:12px;color:var(--exo-ink-tertiary);flex-shrink:0}

/* Center chat stage */
.chat-pane{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;background:var(--exo-bg-canvas)}
.chat-header{padding:11px 16px;background:var(--exo-bg-surface);border-bottom:1px solid var(--exo-border-hairline);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0}
.chat-title-wrap{min-width:0;display:grid;gap:2px}
.chat-title{font-size:15.5px;font-weight:700;margin:0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.chat-sub{font-size:12px;color:var(--exo-ink-tertiary)}
.chat-toolbar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.mobile-rooms-btn{display:none}
@media (max-width:740px){.mobile-rooms-btn{display:inline-flex}}

/* Roster & AI binding strip */
.roster-strip{padding:8px 16px;background:var(--exo-bg-glass-room);border-bottom:1px solid var(--exo-border-hairline);display:flex;align-items:center;gap:8px;flex-wrap:wrap;flex-shrink:0;font-size:12.5px}
.roster-label{color:var(--exo-ink-tertiary);font-weight:600;white-space:nowrap}
.seat-chip{display:inline-flex;align-items:center;gap:5px;padding:3px 9px;border-radius:999px;background:var(--exo-bg-surface);border:1px solid var(--exo-border-subtle);font-size:12px}
.seat-chip.is-ai{border-color:var(--exo-ok-border);background:var(--exo-ok-soft);color:var(--exo-ok)}
.seat-chip .x-btn{border:0;background:transparent;padding:0 2px;font-size:13px;line-height:1;color:inherit;opacity:.75}
.seat-chip .x-btn:hover{opacity:1;background:transparent}
.wake-toggle{display:inline-flex;align-items:center;gap:5px;margin-left:auto;font-size:12px;color:var(--exo-ink-secondary);cursor:pointer;white-space:nowrap}

.toast-bar{padding:8px 16px;font-size:13px;background:var(--exo-amber-soft);color:var(--exo-amber);border-bottom:1px solid var(--exo-amber-border);display:none;flex-shrink:0}
.toast-bar.show{display:flex;align-items:center;justify-content:space-between;gap:10px}
.toast-bar.ok{background:var(--exo-ok-soft);color:var(--exo-ok);border-bottom-color:var(--exo-ok-border)}
.toast-bar.err{background:var(--exo-alert-soft);color:var(--exo-alert);border-bottom-color:var(--exo-alert-border)}

/* Message feed */
.feed{flex:1 1 auto;min-height:0;overflow-y:auto;padding:16px 20px;display:flex;flex-direction:column;gap:12px}
.empty-state{margin:auto;max-width:460px;text-align:center;padding:28px 20px;display:grid;gap:10px;justify-items:center;color:var(--exo-ink-secondary)}
.empty-state h3{margin:0;font-size:16px;color:var(--exo-ink-primary)}
.empty-state p{margin:0;font-size:13.5px;line-height:1.65}
.empty-btns{display:flex;gap:8px;flex-wrap:wrap;justify-content:center;margin-top:4px}

.msg-card{display:flex;gap:10px;align-items:flex-start;max-width:860px}
.msg-card.is-mine{align-self:flex-end;flex-direction:row-reverse}
.msg-avatar{width:34px;height:34px;border-radius:10px;flex-shrink:0;display:grid;place-items:center;font-weight:700;font-size:13px;background:var(--exo-bg-subtle);color:var(--exo-ink-primary);border:1px solid var(--exo-border-hairline)}
.msg-card.is-mine .msg-avatar{background:var(--exo-brand-accent);color:#fff;border-color:var(--exo-brand-accent)}
.msg-card.is-ai .msg-avatar{background:var(--exo-role-host-soft);color:var(--exo-role-host);border-color:var(--exo-role-host-border)}
.msg-body-col{display:grid;gap:4px;min-width:0;max-width:min(680px,76vw)}
.msg-head{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px;color:var(--exo-ink-tertiary)}
.msg-card.is-mine .msg-head{justify-content:flex-end}
.msg-sender{font-weight:650;color:var(--exo-ink-primary);font-size:13px}
.msg-bubble{padding:10px 13px;border-radius:12px;background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);white-space:pre-wrap;word-break:break-word;line-height:1.65;font-size:14px}
.msg-card.is-mine .msg-bubble{background:var(--exo-ok-soft);border-color:var(--exo-ok-border)}
.msg-card.is-ai .msg-bubble{background:var(--exo-bg-surface);border-left:3px solid var(--exo-role-host)}
.msg-mentions{display:flex;gap:5px;flex-wrap:wrap;margin-top:2px}
.wake-receipt{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 9px;border-radius:8px;font-size:12px;background:var(--exo-ok-soft);color:var(--exo-ok);border:1px solid var(--exo-ok-border)}
.wake-receipt.is-fail{background:var(--exo-amber-soft);color:var(--exo-amber);border-color:var(--exo-amber-border)}
.sys-divider{align-self:center;font-size:12px;color:var(--exo-ink-tertiary);background:var(--exo-bg-subtle);padding:4px 12px;border-radius:999px;border:1px solid var(--exo-border-hairline)}
.sys-divider.is-stop{background:var(--exo-alert-soft);color:var(--exo-alert);border-color:var(--exo-alert-border)}

/* Composer */
.composer{padding:10px 16px 14px;background:var(--exo-bg-surface);border-top:1px solid var(--exo-border-hairline);display:grid;gap:8px;flex-shrink:0}
.mention-strip{display:flex;align-items:center;gap:6px;flex-wrap:wrap;font-size:12px}
.mention-btn{padding:3px 9px;border-radius:999px;font-size:12px;background:var(--exo-bg-subtle);border:1px solid var(--exo-border-subtle)}
.mention-btn:hover{border-color:var(--exo-brand-accent);color:var(--exo-brand-accent);background:var(--exo-ok-soft)}
.composer-row{display:flex;gap:8px;align-items:flex-end}
.composer-row textarea{flex:1 1 auto;min-height:44px;max-height:180px;resize:vertical;line-height:1.5}
.composer-hint{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;color:var(--exo-ink-tertiary)}

/* Right board pane (Tasks + GitHub PR Review) */
.board-pane{display:flex;flex-direction:column;height:100%;min-height:0;background:var(--exo-bg-surface);border-left:1px solid var(--exo-border-hairline)}
.board-tabs{display:grid;grid-template-columns:1fr 1fr;gap:6px;padding:10px 12px;border-bottom:1px solid var(--exo-border-hairline);flex-shrink:0}
.board-tab{font-size:13px;font-weight:600;padding:6px 8px;border-radius:8px;background:var(--exo-bg-subtle);border:1px solid transparent}
.board-tab.is-active{background:var(--exo-ok-soft);color:var(--exo-ok);border-color:var(--exo-ok-border)}
.board-body{flex:1 1 auto;min-height:0;overflow-y:auto;padding:12px;display:grid;gap:10px;align-content:start}
.wip-banner{padding:8px 10px;border-radius:9px;background:var(--exo-amber-soft);color:var(--exo-amber);border:1px solid var(--exo-amber-border);font-size:12.5px;line-height:1.5}
.item-card{padding:10px 11px;border-radius:10px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);display:grid;gap:6px}
.item-card-title{font-weight:650;font-size:13.5px;word-break:break-word}
.item-card-meta{font-size:12px;color:var(--exo-ink-tertiary);display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.item-card-actions{display:flex;gap:5px;flex-wrap:wrap;align-items:center}
.mini-form{padding:10px;border-radius:10px;background:var(--exo-bg-glass-room);border:1px solid var(--exo-border-hairline);display:grid;gap:7px}
.mini-form input,.mini-form select,.mini-form textarea{width:100%;font-size:13px;padding:6px 8px}

/* Dialogs */
dialog{border:1px solid var(--exo-border-strong);border-radius:14px;padding:18px;width:min(480px,94vw);background:var(--exo-bg-surface);color:var(--exo-ink-primary);box-shadow:0 18px 48px rgba(0,0,0,.22)}
dialog::backdrop{background:var(--exo-bg-scrim)}
.dlg-head{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.dlg-head h3{margin:0;font-size:16px}
.dlg-form{display:grid;gap:10px}
.field{display:grid;gap:4px;font-size:13px}
.field label{font-weight:600;color:var(--exo-ink-secondary)}
.field small{font-size:12px;color:var(--exo-ink-tertiary)}
.dlg-foot{display:flex;justify-content:flex-end;gap:8px;margin-top:6px}
.hidden{display:none!important}

/* Responsive drawers (placed after base rules so media queries cleanly win cascade) */
@media (max-width:1120px){
  .swarm-shell,.swarm-shell.board-hidden{grid-template-columns:220px minmax(0,1fr)}
  .board-pane{position:fixed;top:0;right:0;bottom:0;width:min(340px,90vw);z-index:30;box-shadow:-12px 0 32px rgba(0,0,0,.18)}
  .swarm-shell:not(.board-hidden) .drawer-scrim{display:block}
  .board-close-btn{display:inline-flex}
}
@media (max-width:780px){
  .swarm-shell,.swarm-shell.board-hidden{grid-template-columns:minmax(0,1fr)}
  .rooms-pane{display:none}
  .swarm-shell.mobile-rooms-open .rooms-pane{display:flex;position:fixed;top:0;left:0;bottom:0;width:min(276px,86vw);z-index:32;box-shadow:12px 0 32px rgba(0,0,0,.2)}
  .swarm-shell.mobile-rooms-open .drawer-scrim{display:block}
  .mobile-rooms-btn,.rooms-close-btn{display:inline-flex}
  .chat-header{padding:9px 12px}
  .roster-strip{padding:7px 12px}
  .feed{padding:12px}
  .composer{padding:8px 12px 12px}
}
</style>
</head>
<body>
<div class="swarm-shell" id="swarmShell">
  <div class="drawer-scrim" id="drawerScrim"></div>
  <aside class="rooms-pane" id="roomsPane" aria-label="多人协作群列表">
    <div class="pane-head">
      <h1 class="pane-title">多人协作</h1>
      <div style="display:flex;gap:4px;align-items:center">
        <button type="button" class="sm ghost" id="refreshRoomsBtn" title="重新同步群列表">同步</button>
        <button type="button" class="sm ghost rooms-close-btn" id="closeRoomsBtn" title="收起群列表">收起</button>
      </div>
    </div>
    <div class="me-box">
      <div class="me-row">
        <input id="meNameInput" type="text" maxlength="40" placeholder="我在群里的称呼">
        <button type="button" class="sm" id="saveMeNameBtn">改名</button>
      </div>
    </div>
    <div class="room-actions">
      <button type="button" class="primary sm" id="openCreateDlgBtn">+ 新建群</button>
      <button type="button" class="sm" id="openJoinDlgBtn">粘贴链接加入</button>
    </div>
    <div class="room-list" id="roomList"></div>
    <div class="pane-foot">人类随便聊不费 AI 额度；只有 @ 到某个 AI 时，才会把漏掉的讨论一次性直插进对应电脑的真实会话。</div>
  </aside>

  <main class="chat-pane">
    <header class="chat-header">
      <div class="chat-title-wrap">
        <h2 class="chat-title">
          <button type="button" class="sm mobile-rooms-btn" id="mobileRoomsBtn">群列表</button>
          <span id="activeRoomTitle">请选择或新建一个协作群</span>
          <span class="pill hidden" id="activeModePill"></span>
          <span class="pill ok hidden" id="activeLivePill"><span class="dot live"></span>实时同步</span>
        </h2>
        <div class="chat-sub" id="activeRoomSub">支持 3 人及以上各自带着本机 Antigravity / Codex / DSH 同群协作</div>
      </div>
      <div class="chat-toolbar">
        <button type="button" class="sm hidden" id="copyInviteBtn">复制邀请链接</button>
        <button type="button" class="sm primary hidden" id="openBindDlgBtn">绑定本机 AI</button>
        <button type="button" class="sm danger hidden" id="stopRelayBtn" title="立刻叫停本轮 AI 互 @ 接力">急停接力</button>
        <button type="button" class="sm ghost hidden" id="leaveRoomBtn" title="从本机移除并退出该协作群">退出此群</button>
        <button type="button" class="sm" id="toggleBoardBtn">分工 & PR</button>
      </div>
    </header>

    <div class="roster-strip hidden" id="rosterStrip">
      <span class="roster-label">在线席位：</span>
      <div id="rosterChips" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"></div>
      <label class="wake-toggle" title="关闭后，本机 AI 仅记录讨论，不再被群里 @ 自动唤醒">
        <input type="checkbox" id="autoWakeCheck" checked>
        <span>允许被 @ 自动直插唤醒</span>
      </label>
    </div>

    <div class="toast-bar" id="toastBar" role="status" aria-live="polite">
      <span id="toastText"></span>
      <button type="button" class="sm ghost" id="toastCloseBtn">关闭</button>
    </div>

    <section class="feed" id="feed" aria-label="多人协作消息记录"></section>

    <form class="composer hidden" id="composerForm">
      <div class="mention-strip" id="mentionStrip"></div>
      <div class="composer-row">
        <textarea id="msgInput" rows="2" placeholder="人类自由讨论不会触发任何 AI；想叫谁干活或看上下文，点上方 @AI 或直接输入 @别名，按 Enter 发送"></textarea>
        <button type="submit" class="primary" id="sendMsgBtn">发送</button>
      </div>
      <div class="composer-hint">
        <span id="composerTip">不带 @ 时零 AI 消耗 · Enter 发送 / Shift+Enter 换行</span>
        <span id="wakeSummaryTip"></span>
      </div>
    </form>
  </main>

  <aside class="board-pane" id="boardPane" aria-label="分工与 GitHub PR 验收看板">
    <div class="board-tabs" style="grid-template-columns:1fr 1fr auto;align-items:center">
      <button type="button" class="board-tab is-active" id="tabTasksBtn">当前分工 (<span id="tasksCount">0</span>)</button>
      <button type="button" class="board-tab" id="tabPrsBtn">PR 验收 (<span id="prsCount">0</span>)</button>
      <button type="button" class="sm ghost board-close-btn" id="closeBoardBtn" title="收起看板">×</button>
    </div>
    <div class="board-body" id="boardTasksView">
      <div class="wip-banner hidden" id="wipBanner"></div>
      <form class="mini-form" id="addTaskForm">
        <input id="taskTitleInput" type="text" placeholder="新分工标题（如：修移动端断线重连）" maxlength="160">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <input id="taskOwnerInput" type="text" placeholder="负责人" maxlength="40">
          <input id="taskReviewerInput" type="text" placeholder="验收人" maxlength="40">
        </div>
        <input id="taskBranchInput" type="text" placeholder="分支名（选填，如 feat/reconnect）" maxlength="100">
        <button type="submit" class="sm primary">加入分工</button>
      </form>
      <div id="tasksList" style="display:grid;gap:8px"></div>
    </div>
    <div class="board-body hidden" id="boardPrsView">
      <form class="mini-form" id="addPrForm">
        <input id="prUrlInput" type="url" placeholder="GitHub PR 链接（https://github.com/.../pull/1）">
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
          <input id="prCommitInput" type="text" placeholder="代码提交号（选填，用于防过期验收）" maxlength="64">
          <input id="prReviewerInput" type="text" placeholder="指定验收人（选填）" maxlength="40">
        </div>
        <input id="prUntestedInput" type="text" placeholder="哪些场景还没实测（选填）" maxlength="200">
        <button type="submit" class="sm primary">登记 PR 待交叉验收</button>
      </form>
      <div id="prsList" style="display:grid;gap:8px"></div>
    </div>
  </aside>
</div>

<!-- Dialog: Create Room -->
<dialog id="createRoomDlg" aria-labelledby="createDlgTitle">
  <div class="dlg-head">
    <h3 id="createDlgTitle">新建多人协作群</h3>
    <button type="button" class="sm ghost" data-close-dlg="createRoomDlg">取消</button>
  </div>
  <form class="dlg-form" id="createRoomForm">
    <div class="field">
      <label for="crName">群名称</label>
      <input id="crName" type="text" placeholder="例如：外骨骼三人开发群" maxlength="60" required>
    </div>
    <div class="field">
      <label for="crMode">联机方式</label>
      <select id="crMode">
        <option value="cloud_e2ee">自建加密中继（推荐多人跨网，服务器只见密文）</option>
        <option value="local">单机本地演练（零配置，立刻体验）</option>
        <option value="qq_bridge">QQ 群同步保底（接第三方 QQ 群桥接）</option>
      </select>
    </div>
    <div class="field" id="crRelayWrap">
      <label for="crRelayUrl">加密中继地址（留空则在本机临时拉起一个加密中继）</label>
      <input id="crRelayUrl" type="url" placeholder="例如：http://你的云服务器IP:18960">
      <small>在任意个人云服务器运行一条命令即可搭建，所有讨论与分工端到端加密。</small>
    </div>
    <div class="field hidden" id="crQqWrap">
      <label for="crOneBotUrl">QQ 群桥接地址与群号</label>
      <input id="crOneBotUrl" type="url" placeholder="例如：http://127.0.0.1:3000">
      <input id="crQqGroup" type="text" placeholder="QQ 群号（纯数字）" style="margin-top:4px">
    </div>
    <div class="dlg-foot">
      <button type="button" data-close-dlg="createRoomDlg">取消</button>
      <button type="submit" class="primary">创建并进入</button>
    </div>
  </form>
</dialog>

<!-- Dialog: Join Room -->
<dialog id="joinRoomDlg" aria-labelledby="joinDlgTitle">
  <div class="dlg-head">
    <h3 id="joinDlgTitle">粘贴邀请链接加入</h3>
    <button type="button" class="sm ghost" data-close-dlg="joinRoomDlg">取消</button>
  </div>
  <form class="dlg-form" id="joinRoomForm">
    <div class="field">
      <label for="jrUri">邀请链接</label>
      <textarea id="jrUri" rows="3" placeholder="粘贴队友发来的 exo-swarm://join?v=1&d=... 链接" required></textarea>
      <small>房间密钥包含在链接里，不经过任何第三方平台保存。</small>
    </div>
    <div class="dlg-foot">
      <button type="button" data-close-dlg="joinRoomDlg">取消</button>
      <button type="submit" class="primary">立即加入</button>
    </div>
  </form>
</dialog>

<!-- Dialog: Bind Local AI Session -->
<dialog id="bindAiDlg" aria-labelledby="bindDlgTitle">
  <div class="dlg-head">
    <h3 id="bindDlgTitle">绑定本机真实 AI 会话</h3>
    <button type="button" class="sm ghost" data-close-dlg="bindAiDlg">取消</button>
  </div>
  <form class="dlg-form" id="bindAiForm">
    <div class="field">
      <label for="baSession">选择正在运行的本机 AI 对话</label>
      <select id="baSession" required></select>
      <small>被 @ 时直接把漏掉的讨论插入这个原会话，保留你的完整仓库、工具链与未提交代码。</small>
    </div>
    <div class="field">
      <label for="baAlias">群里 @ 它的简称</label>
      <input id="baAlias" type="text" placeholder="例如：我的助手 / 小张的Codex" maxlength="32" required>
    </div>
    <div class="dlg-foot">
      <button type="button" id="refreshSessionsBtn">刷新本机在线会话</button>
      <button type="button" data-close-dlg="bindAiDlg">取消</button>
      <button type="submit" class="primary">绑定进群</button>
    </div>
  </form>
</dialog>

<script>(${teamSwarmClient.toString()})();</script>
</body>
</html>`;
}

function teamSwarmClient() {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };

  const DRAFT_KEY = "exo.teamSwarm.drafts.v1";
  const MODE_LABEL = { local: "单机演练", cloud_e2ee: "加密中继", qq_bridge: "QQ 群保底" };
  const TASK_STATUS_LABEL = { open: "待开工", doing: "进行中", review: "待验收", done: "已完成", dropped: "已放弃" };
  const HOST_LABEL = { antigravity: "Antigravity", codex: "Codex", dsh: "DSH", "web-ai": "网页 AI" };

  let me = { memberId: "", displayName: "" };
  let rooms = [];
  let sessions = [];
  let activeRoomId = "";
  let snapshot = null;
  let boardTab = "tasks";
  let sse = null;
  let syncTimer = null;

  // Theme & initial responsive collapse (never occlude embedded/narrow viewport with drawer)
  const q = new URLSearchParams(location.search);
  const initTheme = q.get("theme");
  if (initTheme === "dark" || initTheme === "light") {
    document.documentElement.setAttribute("data-theme", initTheme);
  }
  if (q.get("embedded") === "1" || window.innerWidth <= 1120) {
    $("swarmShell").classList.add("board-hidden");
  }
  window.addEventListener("resize", () => {
    if (window.innerWidth <= 1120 && !$("swarmShell").dataset.boardManualOpen) {
      $("swarmShell").classList.add("board-hidden");
    }
  });
  window.addEventListener("message", (ev) => {
    if (ev.data && ev.data.type === "exo:theme" && (ev.data.theme === "dark" || ev.data.theme === "light")) {
      document.documentElement.setAttribute("data-theme", ev.data.theme);
    }
  });

  function showToast(text, kind = "ok") {
    const bar = $("toastBar");
    $("toastText").textContent = text;
    bar.className = "toast-bar show " + (kind === "err" ? "err" : (kind === "warn" ? "" : "ok"));
    clearTimeout(bar._t);
    bar._t = setTimeout(() => { bar.className = "toast-bar"; }, 4500);
  }
  $("toastCloseBtn").addEventListener("click", () => { $("toastBar").className = "toast-bar"; });

  async function api(payload) {
    const res = await fetch("/api/exoskeleton/team-swarm", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const data = await res.json().catch(() => ({ ok: false, error: "返回解析失败" }));
    if (!res.ok || data.ok === false) throw new Error(data.error || "请求失败");
    return data;
  }

  function loadDraft(roomId) {
    try {
      const map = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
      return typeof map[roomId] === "string" ? map[roomId] : "";
    } catch { return ""; }
  }
  function saveDraft(roomId, text) {
    if (!roomId) return;
    try {
      const map = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
      if (text) map[roomId] = text;
      else delete map[roomId];
      localStorage.setItem(DRAFT_KEY, JSON.stringify(map));
    } catch {}
  }

  function fmtTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function renderRoomsList() {
    const list = $("roomList");
    list.textContent = "";
    if (!rooms.length) {
      const tip = el("div", "还没有多人协作群。点上方「+ 新建群」或粘贴队友发来的邀请链接。", "pane-foot");
      tip.style.borderTop = "0";
      list.appendChild(tip);
      return;
    }
    for (const r of rooms) {
      const btn = el("button", null, "room-card" + (r.roomId === activeRoomId ? " is-active" : ""));
      btn.type = "button";
      const top = el("div", null, "room-card-top");
      top.appendChild(el("span", r.roomName || r.roomId, "room-card-name"));
      top.appendChild(el("span", MODE_LABEL[r.mode] || r.mode, "pill" + (r.mode === "cloud_e2ee" ? " ok" : "")));
      btn.appendChild(top);
      const meta = el("div", null, "room-card-meta");
      const dot = el("span", null, "dot" + (r.status === "connected" || r.status === "local" ? " live" : ""));
      meta.appendChild(dot);
      meta.appendChild(el("span", r.bindingCount ? ("已绑 " + r.bindingCount + " 个本机 AI") : "未绑本机 AI"));
      if (r.latestSeq) meta.appendChild(el("span", "· " + r.latestSeq + " 条"));
      btn.appendChild(meta);
      btn.addEventListener("click", () => {
        $("swarmShell").classList.remove("mobile-rooms-open");
        selectRoom(r.roomId);
      });
      list.appendChild(btn);
    }
  }

  function getAllRoomAiAliases() {
    const out = [];
    const seen = new Set();
    const members = snapshot?.board?.members || [];
    for (const m of members) {
      for (const a of m.ais || []) {
        if (a.alias && !seen.has(a.alias.toLowerCase())) {
          seen.add(a.alias.toLowerCase());
          out.push({ alias: a.alias, owner: m.displayName, mine: m.memberId === me.memberId });
        }
      }
    }
    for (const b of snapshot?.room?.bindings || []) {
      if (b.alias && !seen.has(b.alias.toLowerCase())) {
        seen.add(b.alias.toLowerCase());
        out.push({ alias: b.alias, owner: me.displayName, mine: true });
      }
    }
    return out;
  }

  function insertMention(alias) {
    const input = $("msgInput");
    const token = "@" + alias + " ";
    if (!input.value.includes(token.trim())) {
      input.value = (input.value ? input.value.replace(/\s*$/, " ") : "") + token;
    }
    saveDraft(activeRoomId, input.value);
    input.focus();
  }

  function renderActiveRoom() {
    const hasRoom = Boolean(snapshot && snapshot.room);
    $("copyInviteBtn").classList.toggle("hidden", !hasRoom);
    $("openBindDlgBtn").classList.toggle("hidden", !hasRoom);
    $("stopRelayBtn").classList.toggle("hidden", !hasRoom);
    $("leaveRoomBtn").classList.toggle("hidden", !hasRoom);
    $("rosterStrip").classList.toggle("hidden", !hasRoom);
    $("composerForm").classList.toggle("hidden", !hasRoom);
    $("activeModePill").classList.toggle("hidden", !hasRoom);
    $("activeLivePill").classList.toggle("hidden", !hasRoom);

    if (!hasRoom) {
      $("activeRoomTitle").textContent = "请选择或新建一个协作群";
      $("activeRoomSub").textContent = "支持 3 人及以上各自带着本机 Antigravity / Codex / DSH 同群协作";
      const feed = $("feed");
      feed.textContent = "";
      const box = el("div", null, "empty-state");
      box.appendChild(el("h3", "拉个群，人和各自的本机 AI 坐一桌"));
      box.appendChild(el("p", "群里平时聊天不会打扰任何 AI，也不费额度。等大家聊出方向，直接 @ 某个 AI 或 @全员AI，系统会自动把之前漏掉的讨论打包直插进对应电脑的真实会话里。"));
      const btns = el("div", null, "empty-btns");
      const b1 = el("button", "+ 新建协作群", "primary");
      b1.type = "button";
      b1.addEventListener("click", () => openCreateDialog());
      const b2 = el("button", "粘贴邀请链接加入");
      b2.type = "button";
      b2.addEventListener("click", () => openJoinDialog());
      btns.appendChild(b1);
      btns.appendChild(b2);
      box.appendChild(btns);
      feed.appendChild(box);
      renderBoard();
      return;
    }

    const r = snapshot.room;
    $("activeRoomTitle").textContent = r.roomName || r.roomId;
    $("activeModePill").textContent = MODE_LABEL[r.mode] || r.mode;
    $("activeModePill").className = "pill" + (r.mode === "cloud_e2ee" ? " ok" : "");
    $("activeRoomSub").textContent = r.relayUrl
      ? ("中继地址：" + r.relayUrl + " · 房间号 " + r.roomId)
      : (r.mode === "qq_bridge" ? ("已接 QQ 群 " + (r.qqGroupId || "未填")) : ("单机演练房间 · 房间号 " + r.roomId));
    $("autoWakeCheck").checked = r.autoWake !== false;

    // Roster chips
    const roster = $("rosterChips");
    roster.textContent = "";
    const members = snapshot.board?.members || [];
    for (const m of members) {
      roster.appendChild(el("span", m.displayName + (m.memberId === me.memberId ? "（我）" : ""), "seat-chip"));
      for (const a of m.ais || []) {
        const chip = el("span", null, "seat-chip is-ai");
        chip.appendChild(el("span", "@" + a.alias + " · " + (HOST_LABEL[a.hostId] || a.hostId)));
        if (m.memberId === me.memberId && a.bindingId) {
          const x = el("button", "×", "x-btn");
          x.type = "button";
          x.title = "解绑该本机 AI";
          x.addEventListener("click", () => handleUnbindAi(a.bindingId, a.alias));
          chip.appendChild(x);
        }
        roster.appendChild(chip);
      }
    }
    if (!roster.childNodes.length) {
      roster.appendChild(el("span", "暂未绑定 AI，点右上角「绑定本机 AI」", "pill"));
    }

    // Quick @ mention bar
    const mstrip = $("mentionStrip");
    mstrip.textContent = "";
    mstrip.appendChild(el("span", "点名唤醒：", "roster-label"));
    const aliases = getAllRoomAiAliases();
    if (aliases.length) {
      const allBtn = el("button", "@全员AI", "mention-btn");
      allBtn.type = "button";
      allBtn.addEventListener("click", () => insertMention("全员AI"));
      mstrip.appendChild(allBtn);
      for (const item of aliases) {
        const mb = el("button", "@" + item.alias + (item.mine ? "" : ("（" + item.owner + "）")), "mention-btn");
        mb.type = "button";
        mb.addEventListener("click", () => insertMention(item.alias));
        mstrip.appendChild(mb);
      }
    } else {
      mstrip.appendChild(el("span", "还没绑定 AI 会话（人类可直接发消息讨论）", "chat-sub"));
    }

    // Wake map by triggering seq
    const wakeBySeq = new Map();
    for (const w of snapshot.wakeLog || []) {
      const list = wakeBySeq.get(w.seq) || [];
      list.push(w);
      wakeBySeq.set(w.seq, list);
    }

    // Message feed
    const feed = $("feed");
    const stickBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
    feed.textContent = "";
    const chatEvents = (snapshot.events || []).filter((e) => e.kind === "chat" || e.kind === "ai_reply" || e.kind === "stop");
    if (!chatEvents.length) {
      const empty = el("div", null, "empty-state");
      empty.appendChild(el("h3", "房间已就绪"));
      empty.appendChild(el("p", "点右上角「复制邀请链接」发给队友，再点「绑定本机 AI」选一个正在跑的会话。平时聊天不费额度，需要 AI 动手或给方案时直接 @ 它。"));
      feed.appendChild(empty);
    } else {
      for (const ev of chatEvents) {
        if (ev.kind === "stop") {
          feed.appendChild(el("div", "■ " + (ev.senderName || "成员") + " 叫停了本轮 AI 接力：" + (ev.payload?.text || ""), "sys-divider is-stop"));
          continue;
        }
        const isAi = ev.kind === "ai_reply" || ev.senderKind === "ai";
        const isMine = !isAi && ev.senderId === me.memberId;
        const card = el("article", null, "msg-card" + (isMine ? " is-mine" : "") + (isAi ? " is-ai" : ""));
        card.appendChild(el("div", (ev.senderName || "?").slice(0, 2), "msg-avatar"));
        const col = el("div", null, "msg-body-col");
        const head = el("div", null, "msg-head");
        head.appendChild(el("span", ev.senderName || "成员", "msg-sender"));
        if (isAi) head.appendChild(el("span", "本机 AI", "pill ai"));
        head.appendChild(el("span", fmtTime(ev.at)));
        head.appendChild(el("span", "#" + ev.seq));
        col.appendChild(head);

        col.appendChild(el("div", ev.payload?.text || "", "msg-bubble"));

        if (Array.isArray(ev.mentions) && ev.mentions.length) {
          const mrow = el("div", null, "msg-mentions");
          for (const mt of ev.mentions) mrow.appendChild(el("span", "@" + mt, "pill ok"));
          col.appendChild(mrow);
        }

        const wakes = wakeBySeq.get(ev.seq) || [];
        for (const w of wakes) {
          const isFail = w.status === "failed" || w.ok === false;
          const txt = w.detail || (isFail
            ? ("未能唤醒 " + w.alias + "：" + (w.error || "会话暂不可用"))
            : ("已直插唤醒 " + w.alias));
          col.appendChild(el("div", txt, "wake-receipt" + (isFail ? " is-fail" : "")));
        }

        card.appendChild(col);
        feed.appendChild(card);
      }
    }
    if (stickBottom) feed.scrollTop = feed.scrollHeight;

    const latestWake = (snapshot.wakeLog || [])[(snapshot.wakeLog || []).length - 1];
    $("wakeSummaryTip").textContent = latestWake
      ? ("最近唤醒：" + latestWake.alias + (latestWake.ok ? "（已直插）" : "（失败）"))
      : "";

    renderBoard();
  }

  function renderBoard() {
    const board = snapshot?.board || { tasks: [], prs: [], activeWipCount: 0, wipWarning: false };
    $("tasksCount").textContent = String(board.tasks.length);
    $("prsCount").textContent = String(board.prs.length);
    $("tabTasksBtn").classList.toggle("is-active", boardTab === "tasks");
    $("tabPrsBtn").classList.toggle("is-active", boardTab === "prs");
    $("boardTasksView").classList.toggle("hidden", boardTab !== "tasks");
    $("boardPrsView").classList.toggle("hidden", boardTab !== "prs");

    const wip = $("wipBanner");
    const warnMsg = board.stats?.wipWarning || board.stats?.reviewPriorityHint || "";
    if (warnMsg) {
      wip.textContent = "提醒：" + warnMsg + "（仍可自由继续添加）";
      wip.classList.remove("hidden");
    } else {
      wip.classList.add("hidden");
    }

    const tList = $("tasksList");
    tList.textContent = "";
    if (!board.tasks.length) {
      tList.appendChild(el("div", "暂无分工记录。聊定方案后可在这里记一条，方便大家和 AI 对齐。", "chat-sub"));
    } else {
      for (const t of board.tasks) {
        const card = el("div", null, "item-card");
        card.appendChild(el("div", t.title || t.taskId, "item-card-title"));
        const meta = el("div", null, "item-card-meta");
        meta.appendChild(el("span", TASK_STATUS_LABEL[t.status] || t.status, "pill" + (t.status === "done" ? " ok" : (t.status === "review" ? " amber" : ""))));
        if (t.owner) meta.appendChild(el("span", "负责：" + t.owner));
        if (t.reviewer) meta.appendChild(el("span", "验收：" + t.reviewer));
        if (t.branch) meta.appendChild(el("span", "分支：" + t.branch));
        card.appendChild(meta);

        const acts = el("div", null, "item-card-actions");
        const sel = document.createElement("select");
        sel.style.padding = "3px 6px";
        sel.style.fontSize = "12px";
        for (const [k, label] of Object.entries(TASK_STATUS_LABEL)) {
          const opt = document.createElement("option");
          opt.value = k;
          opt.textContent = label;
          if (k === t.status) opt.selected = true;
          sel.appendChild(opt);
        }
        sel.addEventListener("change", async () => {
          try {
            snapshot = await api({ action: "task", roomId: activeRoomId, taskId: t.taskId, status: sel.value });
            renderActiveRoom();
          } catch (e) { showToast(e.message, "err"); }
        });
        acts.appendChild(sel);
        card.appendChild(acts);
        tList.appendChild(card);
      }
    }

    const pList = $("prsList");
    pList.textContent = "";
    if (!board.prs.length) {
      pList.appendChild(el("div", "暂无待交叉验收的 GitHub PR。各自在分支开发完提 PR 后贴在这里即可。", "chat-sub"));
    } else {
      for (const p of board.prs) {
        const card = el("div", null, "item-card");
        const link = document.createElement("a");
        link.href = p.url;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        link.textContent = p.title || p.url;
        link.className = "item-card-title";
        link.style.color = "var(--exo-brand-accent)";
        card.appendChild(link);

        const meta = el("div", null, "item-card-meta");
        if (p.commitSha) meta.appendChild(el("span", "提交 " + p.commitSha.slice(0, 8), "pill"));
        if (p.reviewer) meta.appendChild(el("span", "验收：" + p.reviewer));
        if (p.staleReview) {
          meta.appendChild(el("span", "代码已更新，需复验", "pill amber"));
        } else if (p.latestReview) {
          meta.appendChild(el(
            "span",
            p.latestReview.verdict === "pass" ? "已验收通过" : (p.latestReview.verdict === "changes_requested" ? "需修改" : "已评论"),
            "pill" + (p.latestReview.verdict === "pass" ? " ok" : " alert")
          ));
        } else {
          meta.appendChild(el("span", "待交叉验收", "pill amber"));
        }
        card.appendChild(meta);
        if (p.untestedScope) card.appendChild(el("div", "未覆盖说明：" + p.untestedScope, "chat-sub"));
        if (p.latestReview?.note) card.appendChild(el("div", "验收意见（" + (p.latestReview.reviewer || "队友") + "）：" + p.latestReview.note, "chat-sub"));

        const acts = el("div", null, "item-card-actions");
        const passBtn = el("button", "验收通过", "sm primary");
        passBtn.type = "button";
        passBtn.addEventListener("click", () => submitReview(p, "pass"));
        const rejBtn = el("button", "退回修改", "sm danger");
        rejBtn.type = "button";
        rejBtn.addEventListener("click", () => submitReview(p, "changes_requested"));
        acts.appendChild(passBtn);
        acts.appendChild(rejBtn);
        card.appendChild(acts);
        pList.appendChild(card);
      }
    }
  }

  async function submitReview(pr, verdict) {
    const note = window.prompt(verdict === "pass" ? "补充一句实测通过说明（可留空）：" : "写明需要修改的地方：", "") ?? "";
    if (verdict === "changes_requested" && !note.trim()) return;
    try {
      snapshot = await api({
        action: "review",
        roomId: activeRoomId,
        prId: pr.prId,
        verdict,
        testedCommitSha: pr.commitSha || "",
        note,
      });
      renderActiveRoom();
      showToast(verdict === "pass" ? "已记录验收通过" : "已退回修改");
    } catch (e) { showToast(e.message, "err"); }
  }

  async function refreshList(keepSelection = true) {
    const res = await api({ action: "list" });
    me = res.me || me;
    rooms = res.rooms || [];
    sessions = res.sessions || [];
    $("meNameInput").value = me.displayName || "";
    renderRoomsList();
    if (keepSelection && activeRoomId && rooms.some((r) => r.roomId === activeRoomId)) {
      await selectRoom(activeRoomId, true);
    } else if (!activeRoomId && rooms.length) {
      await selectRoom(rooms[0].roomId, false);
    } else if (!rooms.length) {
      activeRoomId = "";
      snapshot = null;
      renderActiveRoom();
    }
  }

  async function selectRoom(roomId, silent = false) {
    if (activeRoomId && activeRoomId !== roomId) {
      saveDraft(activeRoomId, $("msgInput").value);
    }
    activeRoomId = roomId;
    renderRoomsList();
    try {
      snapshot = await api({ action: "sync", roomId });
      $("msgInput").value = loadDraft(roomId);
      renderActiveRoom();
    } catch (e) {
      if (!silent) showToast(e.message, "err");
    }
  }

  function connectSse() {
    if (sse) { try { sse.close(); } catch {} }
    sse = new EventSource("/api/exoskeleton/team-swarm/stream");
    sse.addEventListener("team_swarm", (ev) => {
      let info = null;
      try { info = JSON.parse(ev.data); } catch {}
      if (!info) return;
      clearTimeout(syncTimer);
      syncTimer = setTimeout(async () => {
        try {
          const listRes = await api({ action: "list" });
          rooms = listRes.rooms || rooms;
          renderRoomsList();
          if (activeRoomId && (!info.roomId || info.roomId === activeRoomId)) {
            snapshot = await api({ action: "state", roomId: activeRoomId });
            renderActiveRoom();
          }
        } catch {}
      }, 120);
    });
  }

  // Dialog helpers
  document.querySelectorAll("[data-close-dlg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dlg = $(btn.getAttribute("data-close-dlg"));
      if (dlg && dlg.open) dlg.close();
    });
  });

  function openCreateDialog() {
    $("crName").value = "";
    $("crMode").value = "cloud_e2ee";
    $("crRelayWrap").classList.remove("hidden");
    $("crQqWrap").classList.add("hidden");
    $("createRoomDlg").showModal();
  }
  function openJoinDialog() {
    $("jrUri").value = "";
    $("joinRoomDlg").showModal();
  }
  async function openBindDialog() {
    try {
      const res = await api({ action: "sessions" });
      sessions = res.sessions || [];
    } catch {}
    const sel = $("baSession");
    sel.textContent = "";
    if (!sessions.length) {
      const opt = document.createElement("option");
      opt.value = "";
      opt.textContent = "暂未检测到在线 AI 会话（请先打开 Antigravity / Codex / DSH）";
      sel.appendChild(opt);
    } else {
      for (const s of sessions) {
        const opt = document.createElement("option");
        opt.value = JSON.stringify(s);
        opt.textContent = "[" + (HOST_LABEL[s.hostId] || s.hostId) + "] " + (s.projectName ? (s.projectName + " · ") : "") + s.title;
        sel.appendChild(opt);
      }
    }
    const first = sessions[0];
    $("baAlias").value = first ? ((me.displayName || "我") + "的" + (HOST_LABEL[first.hostId] || first.hostId)) : "";
    $("bindAiDlg").showModal();
  }

  async function handleUnbindAi(bindingId, alias) {
    try {
      snapshot = await api({ action: "unbind_ai", roomId: activeRoomId, bindingId });
      await refreshList(true);
      showToast("已解绑 @" + alias);
    } catch (e) { showToast(e.message, "err"); }
  }

  // Event bindings
  $("crMode").addEventListener("change", () => {
    const m = $("crMode").value;
    $("crRelayWrap").classList.toggle("hidden", m !== "cloud_e2ee");
    $("crQqWrap").classList.toggle("hidden", m !== "qq_bridge");
  });
  $("openCreateDlgBtn").addEventListener("click", openCreateDialog);
  $("openJoinDlgBtn").addEventListener("click", openJoinDialog);
  $("openBindDlgBtn").addEventListener("click", openBindDialog);
  $("refreshSessionsBtn").addEventListener("click", openBindDialog);
  $("refreshRoomsBtn").addEventListener("click", () => refreshList(true).catch((e) => showToast(e.message, "err")));
  $("mobileRoomsBtn").addEventListener("click", () => {
    $("swarmShell").classList.toggle("mobile-rooms-open");
    if ($("swarmShell").classList.contains("mobile-rooms-open") && window.innerWidth <= 1120) {
      $("swarmShell").classList.add("board-hidden");
    }
  });
  $("closeRoomsBtn").addEventListener("click", () => $("swarmShell").classList.remove("mobile-rooms-open"));
  $("closeBoardBtn").addEventListener("click", () => {
    $("swarmShell").classList.add("board-hidden");
    delete $("swarmShell").dataset.boardManualOpen;
  });
  $("drawerScrim").addEventListener("click", () => {
    $("swarmShell").classList.remove("mobile-rooms-open");
    if (window.innerWidth <= 1120) {
      $("swarmShell").classList.add("board-hidden");
      delete $("swarmShell").dataset.boardManualOpen;
    }
  });
  $("toggleBoardBtn").addEventListener("click", () => {
    const willOpen = $("swarmShell").classList.contains("board-hidden");
    $("swarmShell").classList.toggle("board-hidden", !willOpen);
    if (willOpen) {
      $("swarmShell").dataset.boardManualOpen = "1";
      $("swarmShell").classList.remove("mobile-rooms-open");
    } else {
      delete $("swarmShell").dataset.boardManualOpen;
    }
  });
  $("leaveRoomBtn").addEventListener("click", async () => {
    if (!activeRoomId) return;
    const name = snapshot?.room?.roomName || activeRoomId;
    if (!window.confirm("确定退出并从本机移除协作群「" + name + "」吗？")) return;
    try {
      await api({ action: "leave", roomId: activeRoomId });
      activeRoomId = "";
      snapshot = null;
      await refreshList(false);
      showToast("已退出协作群「" + name + "」");
    } catch (e) { showToast(e.message, "err"); }
  });
  $("tabTasksBtn").addEventListener("click", () => { boardTab = "tasks"; renderBoard(); });
  $("tabPrsBtn").addEventListener("click", () => { boardTab = "prs"; renderBoard(); });

  $("saveMeNameBtn").addEventListener("click", async () => {
    const val = $("meNameInput").value.trim();
    if (!val) return;
    try {
      const res = await api({ action: "set_name", displayName: val });
      me = res.me || me;
      showToast("称呼已更新为「" + me.displayName + "」");
      if (activeRoomId) await selectRoom(activeRoomId, true);
    } catch (e) { showToast(e.message, "err"); }
  });

  $("createRoomForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      const mode = $("crMode").value;
      const snap = await api({
        action: "create",
        roomName: $("crName").value.trim(),
        mode,
        relayUrl: mode === "cloud_e2ee" ? $("crRelayUrl").value.trim() : "",
        oneBotHttpUrl: mode === "qq_bridge" ? $("crOneBotUrl").value.trim() : "",
        qqGroupId: mode === "qq_bridge" ? $("crQqGroup").value.trim() : "",
        displayName: $("meNameInput").value.trim(),
      });
      $("createRoomDlg").close();
      activeRoomId = snap.room.roomId;
      snapshot = snap;
      await refreshList(true);
      showToast("已创建协作群「" + snap.room.roomName + "」");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("joinRoomForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    try {
      const snap = await api({
        action: "join",
        inviteUri: $("jrUri").value.trim(),
        displayName: $("meNameInput").value.trim(),
      });
      $("joinRoomDlg").close();
      activeRoomId = snap.room.roomId;
      snapshot = snap;
      await refreshList(true);
      showToast("已加入协作群「" + snap.room.roomName + "」");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("bindAiForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const raw = $("baSession").value;
    if (!raw) { showToast("请先选择一个本机在线 AI 会话", "err"); return; }
    try {
      const s = JSON.parse(raw);
      snapshot = await api({
        action: "bind_ai",
        roomId: activeRoomId,
        hostId: s.hostId,
        sessionId: s.sessionId,
        title: s.title,
        workspaceDir: s.workspaceDir,
        projectName: s.projectName,
        alias: $("baAlias").value.trim(),
      });
      $("bindAiDlg").close();
      await refreshList(true);
      showToast("已绑定 @" + $("baAlias").value.trim() + "，在群里 @ 它即可直接唤醒");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("copyInviteBtn").addEventListener("click", async () => {
    const uri = snapshot?.room?.inviteUri || "";
    if (!uri) return;
    try {
      await navigator.clipboard.writeText(uri);
      showToast("邀请链接已复制，发给队友粘贴即可加入");
    } catch {
      window.prompt("复制下方邀请链接发给队友：", uri);
    }
  });

  $("stopRelayBtn").addEventListener("click", async () => {
    if (!activeRoomId) return;
    try {
      snapshot = await api({ action: "stop", roomId: activeRoomId, reason: "人工叫停本轮 AI 接力" });
      renderActiveRoom();
      showToast("已广播急停，本轮 AI 接力已暂停", "warn");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("autoWakeCheck").addEventListener("change", async () => {
    if (!activeRoomId) return;
    try {
      snapshot = await api({ action: "auto_wake", roomId: activeRoomId, autoWake: $("autoWakeCheck").checked });
      renderActiveRoom();
      showToast($("autoWakeCheck").checked ? "已开启被 @ 自动直插唤醒" : "已暂停自动唤醒（仅收消息）");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("msgInput").addEventListener("input", () => saveDraft(activeRoomId, $("msgInput").value));
  $("msgInput").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      $("composerForm").requestSubmit();
    }
  });

  $("composerForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const text = $("msgInput").value.trim();
    if (!text || !activeRoomId) return;
    $("sendMsgBtn").disabled = true;
    try {
      const res = await api({ action: "send", roomId: activeRoomId, text });
      $("msgInput").value = "";
      saveDraft(activeRoomId, "");
      snapshot = res.snapshot || snapshot;
      renderActiveRoom();
    } catch (e) {
      showToast(e.message, "err");
    } finally {
      $("sendMsgBtn").disabled = false;
      $("msgInput").focus();
    }
  });

  $("addTaskForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const title = $("taskTitleInput").value.trim();
    if (!title || !activeRoomId) return;
    try {
      snapshot = await api({
        action: "task",
        roomId: activeRoomId,
        title,
        owner: $("taskOwnerInput").value.trim() || me.displayName,
        reviewer: $("taskReviewerInput").value.trim(),
        branch: $("taskBranchInput").value.trim(),
        status: "doing",
      });
      $("taskTitleInput").value = "";
      $("taskBranchInput").value = "";
      renderActiveRoom();
      showToast("已加入分工看板");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("addPrForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const url = $("prUrlInput").value.trim();
    if (!url || !activeRoomId) return;
    try {
      snapshot = await api({
        action: "pr",
        roomId: activeRoomId,
        url,
        commitSha: $("prCommitInput").value.trim(),
        reviewer: $("prReviewerInput").value.trim(),
        untestedScope: $("prUntestedInput").value.trim(),
      });
      $("prUrlInput").value = "";
      $("prCommitInput").value = "";
      $("prUntestedInput").value = "";
      renderActiveRoom();
      showToast("已登记 PR，等待队友交叉验收");
    } catch (e) { showToast(e.message, "err"); }
  });

  connectSse();
  refreshList(false).catch((e) => showToast(e.message, "err"));
}
