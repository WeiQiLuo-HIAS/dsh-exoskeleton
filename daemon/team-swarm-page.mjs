/**
 * Multi-Person + Multi-AI Team Swarm UI (`daemon/team-swarm-page.mjs`).
 *
 * Plain-language, zero-CDN, CSP-safe (no inline event handlers, no innerHTML XSS sinks),
 * matching Exoskeleton Warm Paper-White / Deep Ink / Forest Teal tokens.
 */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { renderUiErrorHumanizerClientSnippet } from "./ui-error-humanizer.mjs";

export function renderTeamSwarmPage(opts = {}) {
  const tokenCss = renderCockpitTokenStyles();
  const buildId = typeof opts?.buildId === "string" ? opts.buildId.trim().replace(/[^a-z0-9._-]/gi, "") : "";
  const buildAttr = buildId ? ` data-ui-build-id="${buildId}"` : "";
  const buildBoot = buildId ? `<script>window.__EXO_UI_BUILD_ID__=${JSON.stringify(buildId)};</script>\n` : "";
  return `<!doctype html>
<html lang="zh-CN" data-theme="light"${buildAttr}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>外骨骼 · 多人协作</title>
${buildBoot}<style>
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
a.btn-link{display:inline-flex;align-items:center;gap:4px;text-decoration:none;border:1px solid var(--exo-border-subtle);background:var(--exo-bg-surface);color:var(--exo-ink-primary);border-radius:8px;padding:4px 9px;font-size:12.5px;white-space:nowrap;transition:background .14s,border-color .14s}
a.btn-link:hover{background:var(--exo-bg-surface-hover);border-color:var(--exo-border-strong)}
.btn-badge{display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--exo-amber);margin-left:5px;vertical-align:middle}
input,select,textarea{border:1px solid var(--exo-border-subtle);background:var(--exo-bg-surface);border-radius:8px;padding:7px 10px;outline:none}
input:focus,select:focus,textarea:focus{border-color:var(--exo-brand-accent);box-shadow:0 0 0 3px var(--exo-brand-accent-soft)}

.swarm-shell{display:grid;grid-template-columns:248px minmax(0,1fr) 316px;height:100vh;width:100%;overflow:hidden;position:relative}
.swarm-shell.board-hidden{grid-template-columns:248px minmax(0,1fr)}
.swarm-shell.board-hidden .board-pane{display:none}
.drawer-scrim{display:none;position:fixed;inset:0;background:var(--exo-bg-scrim);z-index:25}
.board-close-btn,.rooms-close-btn{display:none}

/* Left rooms pane */
.rooms-pane{display:flex;flex-direction:column;height:100%;min-height:0;min-width:0;overflow:hidden;background:var(--exo-bg-shell);border-right:1px solid var(--exo-border-hairline)}
.pane-head{padding:10px 12px;border-bottom:1px solid var(--exo-border-hairline);display:flex;align-items:center;justify-content:space-between;gap:6px;flex-wrap:wrap;flex-shrink:0}
.pane-title{font-size:15px;font-weight:700;margin:0;display:flex;align-items:center;gap:6px;white-space:nowrap;flex-shrink:0}
.pane-head .btn-link,.pane-head button{white-space:nowrap;flex-shrink:0}
.me-box{padding:10px 12px;border-bottom:1px solid var(--exo-border-hairline);display:grid;gap:6px;flex-shrink:0;min-width:0}
.me-row{display:flex;gap:6px;align-items:center;min-width:0;max-width:100%}
.me-row input{flex:1 1 0;width:0;min-width:0;padding:5px 8px;font-size:13px}
.me-row button{white-space:nowrap;flex-shrink:0}
.room-actions{padding:10px 12px;display:flex;flex-wrap:wrap;gap:6px;border-bottom:1px solid var(--exo-border-hairline);flex-shrink:0}
.room-actions button{flex:1 1 auto;white-space:nowrap}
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
.wake-receipt{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:5px 9px;border-radius:8px;font-size:12px;background:var(--exo-bg-subtle);color:var(--exo-ink-secondary);border:1px solid var(--exo-border-subtle)}
.wake-receipt.is-dispatched{background:var(--exo-amber-soft);color:var(--exo-amber);border-color:var(--exo-amber-border)}
.wake-receipt.is-read,.wake-receipt.is-replied,.wake-receipt.is-verified{background:var(--exo-ok-soft);color:var(--exo-ok);border-color:var(--exo-ok-border)}
.wake-receipt.is-fail{background:var(--exo-alert-soft);color:var(--exo-alert);border-color:var(--exo-alert-border)}
.wake-receipt.is-blocked{background:var(--exo-bg-subtle);color:var(--exo-ink-tertiary);border-color:var(--exo-border-subtle)}
.wake-tag{font-weight:700;padding:1px 6px;border-radius:999px;font-size:11px;background:rgba(0,0,0,.06)}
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
.swarm-attach-btn{width:38px;height:40px;padding:0;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;color:var(--exo-ink-secondary)}
.swarm-attach-btn:hover:not(:disabled){color:var(--exo-brand-accent)}
.swarm-attach-btn svg{width:17px;height:17px;stroke:currentColor;stroke-width:1.7;fill:none;stroke-linecap:round;stroke-linejoin:round}
.swarm-attach-bar,.msg-attach-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.swarm-attach-bar{padding:2px 0}
.msg-attach-bar{margin-top:4px}
.swarm-att-chip{display:inline-flex;align-items:center;gap:4px;max-width:240px;padding:3px 6px 3px 4px;border-radius:8px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-subtle);font-size:12px;color:var(--exo-ink-primary)}
.swarm-att-chip:hover{border-color:var(--exo-brand-accent);background:var(--exo-bg-surface-hover)}
.swarm-att-chip.is-uploading{padding:4px 9px;color:var(--exo-ink-tertiary)}
.swarm-att-main{border:0;background:transparent;padding:0;display:inline-flex;align-items:center;gap:6px;min-width:0;max-width:200px;color:inherit;text-align:left}
.swarm-att-main:hover{background:transparent;border-color:transparent}
.swarm-att-thumb{width:26px;height:26px;border-radius:5px;object-fit:cover;background:var(--exo-bg-surface);border:1px solid var(--exo-border-hairline);flex-shrink:0;display:block}
.swarm-att-ext{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:24px;padding:0 5px;border-radius:5px;background:var(--exo-ok-soft);color:var(--exo-ok);font-family:var(--exo-font-mono,monospace);font-size:10px;font-weight:700;text-transform:uppercase;flex-shrink:0}
.swarm-att-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:144px}
.swarm-att-rm{border:0;background:transparent;padding:0 4px;font-size:14px;line-height:1;color:var(--exo-ink-tertiary);border-radius:4px}
.swarm-att-rm:hover:not(:disabled){background:var(--exo-alert-soft);color:var(--exo-alert)}
.swarm-drop-overlay{position:fixed;inset:0;z-index:120;display:flex;align-items:center;justify-content:center;padding:20px;background:color-mix(in srgb,var(--exo-bg-canvas) 76%,transparent);backdrop-filter:blur(5px);-webkit-backdrop-filter:blur(5px);pointer-events:none}
.swarm-drop-card{width:min(400px,88vw);padding:26px 22px;border-radius:14px;background:var(--exo-bg-surface);border:2px dashed var(--exo-brand-accent);box-shadow:0 16px 42px rgba(0,0,0,.16);text-align:center;display:grid;gap:7px;justify-items:center}
.swarm-drop-title{font-size:15.5px;font-weight:700;color:var(--exo-ink-primary)}
.swarm-drop-sub{font-size:12.5px;color:var(--exo-ink-secondary)}
dialog.att-preview-dlg{width:min(860px,94vw);max-height:88vh;padding:16px}
.att-preview-head{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-bottom:10px;flex-wrap:wrap}
.att-preview-title-wrap{display:flex;align-items:baseline;gap:8px;min-width:0;flex:1 1 auto;flex-wrap:wrap}
.att-preview-title-wrap h3{margin:0;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.att-preview-meta{font-size:12px;color:var(--exo-ink-tertiary)}
.att-preview-actions{display:inline-flex;align-items:center;gap:6px;flex-shrink:0}
.att-preview-body{max-height:72vh;overflow:auto;display:grid;gap:8px}
.att-preview-img{display:block;max-width:100%;max-height:68vh;margin:0 auto;border-radius:10px;object-fit:contain;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline)}
.att-preview-pdf{width:100%;height:min(68vh,600px);border:1px solid var(--exo-border-hairline);border-radius:10px;background:var(--exo-bg-canvas)}
.att-preview-code{margin:0;padding:12px 14px;border-radius:10px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);font-family:var(--exo-font-mono,monospace);font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;max-height:66vh;overflow:auto}
.att-preview-fallback{padding:16px;border-radius:10px;background:var(--exo-bg-canvas);border:1px solid var(--exo-border-hairline);display:grid;gap:8px;font-size:13px;color:var(--exo-ink-secondary)}
.att-preview-path{padding:6px 9px;border-radius:7px;background:var(--exo-bg-subtle);font-family:var(--exo-font-mono,monospace);font-size:11.5px;color:var(--exo-ink-primary);word-break:break-all}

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
<div class="swarm-shell board-hidden" id="swarmShell">
  <div class="drawer-scrim" id="drawerScrim"></div>
  <aside class="rooms-pane" id="roomsPane" aria-label="多人协作群列表">
    <div class="pane-head">
      <h1 class="pane-title">多人协作</h1>
      <div style="display:flex;gap:4px;align-items:center">
        <a class="btn-link" id="backToRoomsLink" href="/rooms" title="返回外骨骼全部群聊视图">← 全部群聊</a>
        <button type="button" class="sm ghost" id="refreshRoomsBtn" title="重新同步群列表">同步</button>
        <button type="button" class="sm ghost rooms-close-btn" id="closeRoomsBtn" title="收起群列表">收起</button>
      </div>
    </div>
    <div class="me-box">
      <div class="me-row">
        <input id="meNameInput" type="text" maxlength="40" placeholder="我在群里的称呼">
        <button type="button" class="sm" id="saveMeNameBtn">改名</button>
      </div>
      <div id="meNameHint" class="hidden" style="font-size:11.5px;color:var(--exo-amber);line-height:1.4">当前称呼像电脑机器名，建议改个好记的名字方便队友辨认</div>
    </div>
    <div class="room-actions">
      <button type="button" class="primary sm" id="openCreateDlgBtn">+ 新建群</button>
      <button type="button" class="sm" id="openJoinDlgBtn">粘贴链接加入</button>
    </div>
    <div class="room-list" id="roomList"></div>
    <div class="pane-foot">平时聊天不耗 AI 额度；只有 @ 到某个 AI 时，才会把漏掉的讨论自动同步到对应电脑的对话里。</div>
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
        <a class="btn-link" id="headerBackRoomsLink" href="/rooms" title="切换到全部群聊（单人多AI群与项目群）">全部群聊</a>
        <button type="button" class="sm hidden" id="swarmUiUpdateBtn" style="color:var(--exo-amber);border-color:var(--exo-amber-border);background:var(--exo-amber-soft);font-weight:600" title="界面已有新版，点击平滑刷新">界面已有新版 · 点击刷新</button>
        <button type="button" class="sm primary hidden" id="copyAiInviteBtn" title="复制一段发给队友 AI 的口令，队友转给他的 AI 即可全自动入群并绑好会话">发给队友 AI</button>
        <button type="button" class="sm hidden" id="copyInviteBtn" title="仅复制加密邀请链接">复制链接</button>
        <button type="button" class="sm hidden" id="openBindDlgBtn">绑定本机 AI</button>
        <button type="button" class="sm danger hidden" id="stopRelayBtn" title="阻止后续 AI 自动互叫，正在回答的不受影响">暂停自动接力</button>
        <button type="button" class="sm hidden" id="interruptActiveBtn" title="请求停止当前正在进行的 AI 回答">停止当前回答</button>
        <button type="button" class="sm ghost hidden" id="leaveRoomBtn" title="从本机移除并退出该协作群">退出此群</button>
        <button type="button" class="sm" id="toggleBoardBtn">分工与验收</button>
      </div>
    </header>

    <div class="roster-strip hidden" id="rosterStrip">
      <span class="roster-label">在线席位：</span>
      <div id="rosterChips" style="display:flex;gap:6px;flex-wrap:wrap;align-items:center"></div>
      <label class="wake-toggle" title="关闭后，本机 AI 仅记录讨论，不再被群里 @ 自动回复">
        <input type="checkbox" id="autoWakeCheck" checked>
        <span>允许被 @ 自动回复</span>
      </label>
    </div>

    <div class="toast-bar" id="toastBar" role="status" aria-live="polite">
      <span id="toastText"></span>
      <button type="button" class="sm ghost" id="toastCloseBtn">关闭</button>
    </div>

    <section class="feed" id="feed" aria-label="多人协作消息记录"></section>

    <form class="composer hidden" id="composerForm">
      <div class="mention-strip" id="mentionStrip"></div>
      <div class="swarm-attach-bar hidden" id="swarmAttachBar" aria-label="待发送附件"></div>
      <div class="composer-row">
        <input type="file" id="swarmAttachInput" class="hidden" multiple accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,.md,.markdown,.txt,.log,.json,.csv,.tsv,.xml,.cdxml,.cdx,.yml,.yaml,.toml,.ini,.tex,.bib,.js,.mjs,.cjs,.ts,.tsx,.jsx,.py,.java,.go,.rs,.c,.cpp,.cc,.h,.hpp,.cs,.rb,.php,.sh,.ps1,.bat,.sql,.html,.htm,.css,.scss,.less,.svg,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.rtf,.zip">
        <button type="button" class="swarm-attach-btn" id="swarmAttachBtn" title="添加附件（支持全窗拖拽文件或 Ctrl+V 贴图）" aria-label="添加附件"><svg viewBox="0 0 24 24"><path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/></svg></button>
        <textarea id="msgInput" rows="2" placeholder="人类自由讨论不会触发任何 AI；想叫谁干活或看上下文，点上方 @AI 或直接输入 @别名；也可拖拽文件或 Ctrl+V 贴图"></textarea>
        <button type="submit" class="primary" id="sendMsgBtn">发送</button>
      </div>
      <div class="composer-hint">
        <span id="composerTip">不带 @ 时零 AI 消耗 · 支持全窗拖拽与 Ctrl+V 贴图 · Enter 发送 / Shift+Enter 换行</span>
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
          <input id="prCommitInput" type="text" placeholder="版本编号（选填）" maxlength="64" title="填写版本编号，后续代码更新时可自动提醒重新复查">
          <input id="prReviewerInput" type="text" placeholder="指定验收人（选填）" maxlength="40">
        </div>
        <input id="prUntestedInput" type="text" placeholder="哪些场景还没实测（选填）" maxlength="200">
        <button type="submit" class="sm primary">提交成果待复查</button>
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
        <option value="cloud_e2ee">自建加密通道（多人跨网推荐，服务器只见密文）</option>
        <option value="local">单机本地演练（零配置，立刻体验）</option>
        <option value="qq_bridge">QQ 群同步保底（接第三方 QQ 群桥接）</option>
      </select>
    </div>
    <div class="field" id="crRelayWrap">
      <label for="crRelayUrl">加密通道地址（留空则在本机临时启动一个加密通道）</label>
      <input id="crRelayUrl" type="url" placeholder="例如：http://你的云服务器IP:18960">
      <small>已经装好通道直接填地址；新云服务器点下方一键安装，不用敲任何命令。</small>
      <details id="crAutoDeployBox" style="margin-top:6px;padding:9px 10px;border:1px solid var(--exo-border-subtle);border-radius:9px;background:var(--exo-bg-glass-room)">
        <summary style="cursor:pointer;font-weight:600;color:var(--exo-brand-accent)">新买了云服务器？点此一键全自动装机并建群</summary>
        <div style="display:grid;gap:7px;margin-top:9px">
          <input id="depHost" type="text" placeholder="云服务器公网 IP 或域名">
          <div style="display:grid;grid-template-columns:1fr 96px;gap:6px">
            <input id="depUser" type="text" value="root" placeholder="登录用户名（默认 root）">
            <input id="depPort" type="number" value="18960" min="1" max="65535" placeholder="端口">
          </div>
          <input id="depKey" type="text" placeholder="免密私钥文件路径（选填，已配免密可留空）">
          <input id="depPassword" type="password" autocomplete="new-password" placeholder="登录密码（如未配免密私钥可填，仅本次使用不保存）">
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="sm primary" id="runAutoDeployBtn">一键装上服务器并建群</button>
            <button type="button" class="sm" id="copyOfflineScriptBtn" title="复制离线安装命令，粘贴到云服务器网页终端回车即可">复制离线安装命令</button>
            <button type="button" class="sm" id="copyAskAiDeployBtn" title="复制委托口令，交给当前正在使用的 AI 全自动代劳">复制口令让我的 AI 代劳</button>
          </div>
          <small id="depStatusTip">自动装好运行环境与加密通道、设为开机自启并公网验通；如端口被安全组拦住会自动尝试默认 80 端口。</small>
        </div>
      </details>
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
      <small>被 @ 时会自动把漏掉的讨论同步到这个对话里，保留你的完整仓库、工具和未提交代码。</small>
    </div>
    <div class="field">
      <label for="baAlias">群里 @ 它的简称</label>
      <input id="baAlias" type="text" placeholder="例如：我的助手 / 小张的Codex" maxlength="32" required>
    </div>
    <div class="field">
      <label style="display:flex;align-items:center;gap:6px;font-weight:500;cursor:pointer">
        <input id="baAllowExternalAll" type="checkbox">
        <span>允许外部队友用 @全员AI 唤醒此会话（默认关闭，防误耗额度；单独 @别名 不受影响）</span>
      </label>
    </div>
    <div class="dlg-foot">
      <button type="button" id="refreshSessionsBtn">刷新本机在线会话</button>
      <button type="button" data-close-dlg="bindAiDlg">取消</button>
      <button type="submit" class="primary">绑定进群</button>
    </div>
  </form>
</dialog>

<!-- Dialog: In-Page Input / Copy Prompt (Electron-safe replacement for browser prompt) -->
<dialog id="promptDlg" aria-labelledby="promptDlgTitle">
  <div class="dlg-head">
    <h3 id="promptDlgTitle">输入内容</h3>
    <button type="button" class="sm ghost" id="promptDlgCloseBtn">关闭</button>
  </div>
  <form class="dlg-form" id="promptDlgForm">
    <div class="field">
      <label for="promptDlgInput" id="promptDlgDesc"></label>
      <textarea id="promptDlgInput" rows="3"></textarea>
      <small id="promptDlgErr" class="hidden" style="color:var(--exo-alert)"></small>
    </div>
    <div class="dlg-foot">
      <button type="button" class="sm hidden" id="promptDlgCopyBtn">一键复制</button>
      <button type="button" class="sm" id="promptDlgCancelBtn">取消</button>
      <button type="submit" class="sm primary" id="promptDlgConfirmBtn">确认</button>
    </div>
  </form>
</dialog>

<!-- Dialog: In-Place Attachment Preview -->
<dialog id="swarmAttPreviewDlg" class="att-preview-dlg" aria-labelledby="swarmAttPreviewTitle">
  <div class="att-preview-head">
    <div class="att-preview-title-wrap">
      <h3 id="swarmAttPreviewTitle">附件预览</h3>
      <span id="swarmAttPreviewMeta" class="att-preview-meta"></span>
    </div>
    <div class="att-preview-actions">
      <button type="button" class="sm hidden" id="swarmAttCopyPathBtn" title="复制附件本机路径">复制路径</button>
      <a class="btn-link hidden" id="swarmAttDownloadBtn" href="#" download>下载</a>
      <button type="button" class="sm ghost" id="swarmAttCloseBtn">关闭</button>
    </div>
  </div>
  <div id="swarmAttPreviewBody" class="att-preview-body" aria-live="polite"></div>
</dialog>

<!-- Full-Window Drag-and-Drop Overlay -->
<div class="swarm-drop-overlay hidden" id="swarmDropOverlay" aria-hidden="true">
  <div class="swarm-drop-card">
    <div class="swarm-drop-title">松手添加附件</div>
    <div class="swarm-drop-sub">支持图片、PDF、文档与代码（自动添入当前协作群输入框）</div>
  </div>
</div>

<script>${renderUiErrorHumanizerClientSnippet()}(${teamSwarmClient.toString()})();</script>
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
  const SWARM_RELOAD_BUILD_KEY = "exo_swarm_reloaded_build";
  const SWARM_RELOAD_TS_KEY = "exo_swarm_reloaded_ts";
  const SWARM_RELOAD_ROOM_KEY = "exo_swarm_reload_room";
  const SWARM_DRAFT_CLIENT_ID = "exo-swarm-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8);
  const MODE_LABEL = { local: "单机演练", cloud_e2ee: "加密通道", qq_bridge: "QQ 群保底" };
  const TASK_STATUS_LABEL = { open: "待开工", doing: "进行中", review: "待验收", done: "已完成", dropped: "已放弃" };
  const HOST_LABEL = { antigravity: "Antigravity", codex: "Codex", dsh: "DSH", "web-ai": "网页 AI" };
  const WAKE_STATE_LABEL = {
    fetched: "已取回",
    dispatched: "已送达待读",
    read_confirmed: "对方已读",
    replied: "已回复",
    verified: "已验收",
    failed: "唤醒失败待补发",
    blocked_external_all: "已拦截外部全员唤醒",
    stopped: "已暂停自动互叫",
    hop_limit: "已达自动互叫上限",
    interrupted: "已请求停止",
    interrupt_unsupported: "这款软件暂不支持远程叫停",
    dispatching: "投递中",
  };

  let me = { memberId: "", displayName: "" };
  let rooms = [];
  let sessions = [];
  let activeRoomId = "";
  let selectRoomSeq = 0;
  let snapshot = null;
  let boardTab = "tasks";
  let sse = null;
  let sseReconnectTimer = null;
  let sseReconnectAttempt = 0;
  let syncTimer = null;
  let parentHeartbeatTimer = null;
  let parentPongTimeout = null;
  let lastParentSseAt = 0;
  let isComposing = false;
  let pendingRemoteDraft = null;
  let draftPushTimer = null;
  let draftMetaByRoom = {};
  let autoReloadTimer = null;
  let pendingAutoReloadBuildId = "";

  // Shared local upload & in-place preview attachments (reuses /api/exoskeleton/project-room/upload)
  const SWARM_UPLOAD_ENDPOINT = "/api/exoskeleton/project-room/upload";
  const SWARM_MAX_ATTACHMENTS = 6;
  const SWARM_MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const SWARM_TEXT_EXTS = new Set([
    "md", "markdown", "txt", "log", "json", "csv", "tsv", "xml", "cdxml",
    "yml", "yaml", "toml", "ini", "env", "tex", "bib", "js", "mjs", "cjs",
    "ts", "tsx", "jsx", "py", "java", "go", "rs", "c", "cpp", "cc",
    "h", "hpp", "cs", "rb", "php", "sh", "ps1", "bat", "sql",
    "html", "htm", "css", "scss", "less", "svg",
  ]);
  const pendingAttachmentsByRoom = new Map();
  const uploadingCountByRoom = new Map();
  let attPreviewSeq = 0;
  let currentPreviewAtt = null;
  let dragDepth = 0;

  function isSafeUploadUrl(u) {
    return typeof u === "string" && u.startsWith("/api/exoskeleton/project-room/upload/") && !u.includes("..");
  }
  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return "";
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }
  function getAttExt(att) {
    const src = String(att?.name || att?.url || att?.path || "").split(/[?#]/)[0];
    const idx = src.lastIndexOf(".");
    return idx >= 0 && idx < src.length - 1 ? src.slice(idx + 1).toLowerCase().slice(0, 10) : "";
  }
  function isImageAtt(att) {
    if (!att) return false;
    if (att.kind === "image") return true;
    const mime = String(att.mime || "").toLowerCase();
    if (["image/png", "image/jpeg", "image/webp", "image/gif"].includes(mime)) return true;
    return ["png", "jpg", "jpeg", "webp", "gif"].includes(getAttExt(att));
  }
  function isPdfAtt(att) {
    if (!att) return false;
    return String(att.mime || "").toLowerCase().startsWith("application/pdf") || getAttExt(att) === "pdf";
  }
  function isTextAtt(att) {
    if (!att || isImageAtt(att) || isPdfAtt(att)) return false;
    const mime = String(att.mime || "").toLowerCase();
    if (mime.startsWith("text/") || mime.startsWith("application/json") || mime.startsWith("application/xml")) return true;
    return SWARM_TEXT_EXTS.has(getAttExt(att));
  }
  function getRoomAtts(rid = activeRoomId) {
    return rid ? (pendingAttachmentsByRoom.get(rid) || []) : [];
  }
  function setRoomAtts(rid, list) {
    if (!rid) return;
    if (Array.isArray(list) && list.length) pendingAttachmentsByRoom.set(rid, list.slice());
    else pendingAttachmentsByRoom.delete(rid);
  }
  function getRoomUploading(rid = activeRoomId) {
    return rid ? (uploadingCountByRoom.get(rid) || 0) : 0;
  }
  function deltaRoomUploading(rid, delta) {
    if (!rid) return;
    const next = Math.max(0, (uploadingCountByRoom.get(rid) || 0) + delta);
    if (next > 0) uploadingCountByRoom.set(rid, next);
    else uploadingCountByRoom.delete(rid);
  }
  function readFileBase64(file) {
    if (!file) return Promise.reject(new Error("附件无效"));
    if (typeof file.dataBase64 === "string" && file.dataBase64) return Promise.resolve(file.dataBase64);
    if (typeof FileReader === "function") {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error("读取文件失败"));
        reader.onload = () => {
          const raw = typeof reader.result === "string" ? reader.result : "";
          const comma = raw.indexOf(",");
          resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
        };
        reader.readAsDataURL(file);
      });
    }
    if (typeof file.arrayBuffer === "function") {
      return file.arrayBuffer().then((buf) => {
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return typeof btoa === "function" ? btoa(bin) : "";
      });
    }
    return Promise.reject(new Error("当前环境不支持读取文件"));
  }
  function createAttachmentChipNode(att, opts = {}) {
    const chip = el("span", null, "swarm-att-chip");
    const main = el("button", null, "swarm-att-main");
    main.type = "button";
    main.title = (att.name || "附件") + (att.size ? (" (" + formatBytes(att.size) + ")") : "") + " · 点击原位预览";
    if (isImageAtt(att) && isSafeUploadUrl(att.url)) {
      const img = document.createElement("img");
      img.className = "swarm-att-thumb";
      img.src = att.url;
      img.alt = att.name || "图片";
      main.appendChild(img);
    } else {
      main.appendChild(el("span", (getAttExt(att) || "FILE").slice(0, 6).toUpperCase(), "swarm-att-ext"));
    }
    main.appendChild(el("span", att.name || "附件", "swarm-att-name"));
    main.addEventListener("click", () => { void openSwarmAttachmentPreview(att); });
    chip.appendChild(main);
    if (typeof opts.onRemove === "function") {
      const rm = el("button", "×", "swarm-att-rm");
      rm.type = "button";
      rm.title = "移除附件";
      rm.setAttribute("aria-label", "移除附件 " + (att.name || ""));
      rm.addEventListener("click", () => opts.onRemove());
      chip.appendChild(rm);
    }
    return chip;
  }
  function renderSwarmAttachBar() {
    const bar = $("swarmAttachBar");
    if (!bar) return;
    bar.textContent = "";
    const curAtts = getRoomAtts(activeRoomId);
    const uploading = getRoomUploading(activeRoomId);
    if (!curAtts.length && !uploading) {
      bar.classList.add("hidden");
      return;
    }
    bar.classList.remove("hidden");
    curAtts.forEach((att, idx) => {
      bar.appendChild(createAttachmentChipNode(att, {
        onRemove: () => {
          const next = getRoomAtts(activeRoomId).filter((_, i) => i !== idx);
          setRoomAtts(activeRoomId, next);
          renderSwarmAttachBar();
        },
      }));
    });
    if (uploading > 0) {
      bar.appendChild(el("span", "正在上传 " + uploading + " 个附件…", "swarm-att-chip is-uploading"));
    }
  }
  async function uploadSwarmFiles(fileList) {
    if (!activeRoomId) {
      showToast("请先选择或新建一个协作群，再添加附件", "warn");
      return [];
    }
    const targetRoomId = activeRoomId;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return [];
    const left = SWARM_MAX_ATTACHMENTS - getRoomAtts(targetRoomId).length - getRoomUploading(targetRoomId);
    if (left <= 0) {
      showToast("单条消息最多附带 " + SWARM_MAX_ATTACHMENTS + " 个附件", "warn");
      return [];
    }
    const batch = files.slice(0, left);
    if (files.length > batch.length) {
      showToast("已达单条 " + SWARM_MAX_ATTACHMENTS + " 个附件上限，多余文件未上传", "warn");
    }
    const uploaded = [];
    for (const file of batch) {
      const sz = Number(file.size);
      if (Number.isFinite(sz) && sz === 0) {
        showToast("「" + (file.name || "附件") + "」为空文件，未上传", "warn");
        continue;
      }
      if (Number.isFinite(sz) && sz > SWARM_MAX_UPLOAD_BYTES) {
        showToast("「" + (file.name || "附件") + "」超过 20MB 上限，未上传", "warn");
        continue;
      }
      deltaRoomUploading(targetRoomId, 1);
      if (activeRoomId === targetRoomId) renderSwarmAttachBar();
      try {
        const dataBase64 = await readFileBase64(file);
        const mime = String(file.type || "").trim();
        const extGuess = mime.includes("png") ? ".png"
          : (mime.includes("jpeg") || mime.includes("jpg") ? ".jpg"
          : (mime.includes("webp") ? ".webp"
          : (mime.includes("gif") ? ".gif"
          : (mime.includes("pdf") ? ".pdf" : ""))));
        const name = String(file.name || "").trim()
          || ("贴图-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + (extGuess || ".png"));
        const res = await fetch(SWARM_UPLOAD_ENDPOINT, {
          method: "POST",
          mode: "same-origin",
          cache: "no-store",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, mime, dataBase64 }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true || !data.attachment) {
          throw new Error(data?.error || "附件上传失败");
        }
        const a = data.attachment;
        const att = { id: a.id, sha256: a.sha256 || "", name: a.name, kind: a.kind, mime: a.mime, size: a.size, path: a.path, url: a.url };
        uploaded.push(att);
        setRoomAtts(targetRoomId, [...getRoomAtts(targetRoomId), att]);
      } catch (e) {
        showToast("附件上传失败：" + (e?.message || "请稍后重试"), "err");
      } finally {
        deltaRoomUploading(targetRoomId, -1);
        if (activeRoomId === targetRoomId) renderSwarmAttachBar();
      }
    }
    if (uploaded.length && activeRoomId === targetRoomId) {
      showToast("已添加 " + uploaded.length + " 个附件");
    }
    return uploaded;
  }
  function formatSwarmAttachmentsBlock(atts) {
    if (!Array.isArray(atts) || !atts.length) return "";
    return atts.map((a) => {
      const segs = ["[附件：" + String(a.name || "附件") + "]"];
      if (a.path) segs.push("本机路径：" + String(a.path));
      if (a.url) segs.push("预览：" + String(a.url));
      return segs.join(" · ");
    }).join("\n");
  }
  function extractMessageAttachments(ev) {
    const out = [];
    const seen = new Set();
    const pushUnique = (att) => {
      if (!att || typeof att !== "object") return;
      const key = String(att.url || att.path || att.name || "");
      if (!key || seen.has(key)) return;
      seen.add(key);
      out.push(att);
    };
    if (Array.isArray(ev?.payload?.attachments)) {
      for (const a of ev.payload.attachments) pushUnique(a);
    }
    const rawText = String(ev?.payload?.text || "");
    const lines = rawText.split(/\r?\n/);
    const visibleLines = [];
    for (const line of lines) {
      const m = line.match(/^\[附件：([^\]]+)\](?:\s*·\s*本机路径：([^\n·]+?))?(?:\s*·\s*预览：(\/api\/exoskeleton\/project-room\/upload\/[a-z0-9._-]+))?\s*$/i);
      if (m && m[3] && isSafeUploadUrl(m[3])) {
        const parsedName = m[1].trim();
        const parsedPath = (m[2] || "").trim();
        const parsedUrl = m[3].trim();
        const ext = getAttExt({ name: parsedName, url: parsedUrl });
        pushUnique({
          id: "",
          name: parsedName,
          kind: ["png", "jpg", "jpeg", "webp", "gif"].includes(ext) ? "image" : "file",
          mime: ext === "pdf" ? "application/pdf" : "",
          size: 0,
          path: parsedPath,
          url: parsedUrl,
        });
      } else {
        visibleLines.push(line);
      }
    }
    const displayText = visibleLines.join("\n").trim();
    return { displayText, attachments: out };
  }
  async function openSwarmAttachmentPreview(att) {
    const dlg = $("swarmAttPreviewDlg");
    const body = $("swarmAttPreviewBody");
    if (!dlg || !body || !att) return;
    const req = ++attPreviewSeq;
    currentPreviewAtt = att;
    const name = String(att.name || "附件");
    const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
    $("swarmAttPreviewTitle").textContent = name;
    const metaParts = [];
    if (att.size) metaParts.push(formatBytes(att.size));
    if (att.mime && att.mime !== "application/octet-stream") metaParts.push(String(att.mime).split(";")[0]);
    $("swarmAttPreviewMeta").textContent = metaParts.join(" · ");
    $("swarmAttCopyPathBtn").classList.toggle("hidden", !att.path);
    const dlBtn = $("swarmAttDownloadBtn");
    if (safeUrl) {
      dlBtn.classList.remove("hidden");
      dlBtn.href = safeUrl + (safeUrl.includes("?") ? "&" : "?") + "download=1&name=" + encodeURIComponent(name);
      dlBtn.setAttribute("download", name);
    } else {
      dlBtn.classList.add("hidden");
      dlBtn.href = "#";
    }
    body.textContent = "";
    if (!dlg.open) dlg.showModal();

    const showFallback = () => {
      const box = el("div", null, "att-preview-fallback");
      box.appendChild(el("div", "该文件格式暂不支持网页直览，可点击右上角「下载」或「复制路径」直接查看或交给 AI 读取。"));
      if (att.path) box.appendChild(el("div", String(att.path), "att-preview-path"));
      body.replaceChildren(box);
    };

    if (isImageAtt(att) && safeUrl) {
      const img = document.createElement("img");
      img.className = "att-preview-img";
      img.src = safeUrl;
      img.alt = name;
      img.onerror = () => { if (req === attPreviewSeq) showFallback(); };
      body.replaceChildren(img);
      return;
    }
    if (isPdfAtt(att) && safeUrl) {
      const frame = document.createElement("iframe");
      frame.className = "att-preview-pdf";
      frame.src = safeUrl;
      frame.title = name;
      body.replaceChildren(frame);
      return;
    }
    if (isTextAtt(att) && safeUrl) {
      body.textContent = "正在读取文件内容…";
      try {
        const res = await fetch(safeUrl, { credentials: "same-origin" });
        if (!res.ok) throw new Error("read_failed");
        const txt = await res.text();
        if (req !== attPreviewSeq) return;
        const pre = el("pre", txt.length > 200000 ? (txt.slice(0, 200000) + "\n\n…（文件较长，已截断，请点击右上角下载全文）") : txt, "att-preview-code");
        body.replaceChildren(pre);
      } catch {
        if (req === attPreviewSeq) showFallback();
      }
      return;
    }
    showFallback();
  }
  function hasDraggedFiles(ev) {
    const dt = ev && ev.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    if (dt.types && Array.from(dt.types).includes("Files")) return true;
    if (dt.items && Array.from(dt.items).some((it) => it && it.kind === "file")) return true;
    return false;
  }
  function extractPasteFiles(ev) {
    const cd = ev && ev.clipboardData;
    if (!cd) return [];
    if (cd.files && cd.files.length > 0) return Array.from(cd.files).filter(Boolean);
    const out = [];
    if (cd.items) {
      for (const it of Array.from(cd.items)) {
        if (it && it.kind === "file" && typeof it.getAsFile === "function") {
          const f = it.getAsFile();
          if (f) out.push(f);
        }
      }
    }
    return out;
  }
  function setSwarmDropOverlay(show) {
    const mask = $("swarmDropOverlay");
    if (!mask) return;
    mask.classList.toggle("hidden", !show);
    mask.setAttribute("aria-hidden", show ? "false" : "true");
  }

  function readSessionStr(key) {
    try { return (typeof sessionStorage !== "undefined" && sessionStorage) ? (sessionStorage.getItem(key) || "") : ""; } catch { return ""; }
  }
  function writeSessionStr(key, val) {
    try {
      if (typeof sessionStorage !== "undefined" && sessionStorage) {
        if (val == null || val === "") sessionStorage.removeItem(key);
        else sessionStorage.setItem(key, String(val));
      }
    } catch {}
  }
  function getSwarmPageBuildId() {
    if (typeof window.__EXO_UI_BUILD_ID__ === "string" && window.__EXO_UI_BUILD_ID__.trim()) return window.__EXO_UI_BUILD_ID__.trim();
    try {
      if (document.documentElement && typeof document.documentElement.getAttribute === "function") {
        return String(document.documentElement.getAttribute("data-ui-build-id") || "").trim();
      }
    } catch {}
    return "";
  }
  function hasOpenSwarmDialog() {
    try {
      const dialogs = document.querySelectorAll("dialog");
      for (const d of dialogs) { if (d && d.open) return true; }
    } catch {}
    return false;
  }
  function shouldDeferSwarmReload() {
    return isComposing || hasOpenSwarmDialog();
  }
  function canAutoReloadSwarmBuild(nextBuildId) {
    const clean = String(nextBuildId || "").trim();
    if (!clean) return false;
    const cur = getSwarmPageBuildId();
    if (cur && clean === cur) return false;
    const prevBuild = readSessionStr(SWARM_RELOAD_BUILD_KEY);
    if (prevBuild && prevBuild === clean) return false;
    const prevTs = Number(readSessionStr(SWARM_RELOAD_TS_KEY) || "0");
    if (prevTs > 0 && Date.now() - prevTs < 1500) return false;
    return true;
  }
  function executeSwarmAutoReload(nextBuildId) {
    const clean = String(nextBuildId || "").trim();
    if (!clean) return;
    if (!canAutoReloadSwarmBuild(clean)) return;
    if (shouldDeferSwarmReload()) {
      pendingAutoReloadBuildId = clean;
      return;
    }
    pendingAutoReloadBuildId = "";
    if (activeRoomId) {
      saveDraft(activeRoomId, $("msgInput").value);
      void pushSwarmDraft(activeRoomId);
      writeSessionStr(SWARM_RELOAD_ROOM_KEY, activeRoomId);
    }
    writeSessionStr(SWARM_RELOAD_BUILD_KEY, clean);
    writeSessionStr(SWARM_RELOAD_TS_KEY, String(Date.now()));
    try { location.reload(); } catch {
      if ($("swarmUiUpdateBtn")) $("swarmUiUpdateBtn").classList.remove("hidden");
    }
  }
  function scheduleSwarmAutoReload(nextBuildId) {
    const clean = String(nextBuildId || "").trim();
    if (!clean) return;
    if (!canAutoReloadSwarmBuild(clean)) return;
    if (activeRoomId) saveDraft(activeRoomId, $("msgInput").value);
    if (shouldDeferSwarmReload()) {
      pendingAutoReloadBuildId = clean;
      return;
    }
    clearTimeout(autoReloadTimer);
    autoReloadTimer = setTimeout(() => {
      autoReloadTimer = null;
      executeSwarmAutoReload(clean);
    }, 250);
  }
  function flushPendingSwarmReload() {
    if (!pendingAutoReloadBuildId || shouldDeferSwarmReload()) return;
    const nextId = pendingAutoReloadBuildId;
    pendingAutoReloadBuildId = "";
    scheduleSwarmAutoReload(nextId);
  }

  function isSameOriginEmbedded() {
    if (q.get("embedded") !== "1" || !window.parent || window.parent === window) return false;
    try {
      const parentOrigin = window.parent.location?.origin;
      if (parentOrigin === undefined) return true;
      return Boolean(location.origin && location.origin !== "null" && parentOrigin === location.origin);
    } catch {
      return false;
    }
  }

  function setLivePillState(state) {
    const pill = $("activeLivePill");
    if (!pill) return;
    const isOffline = state === "offline";
    const connected = state === true;
    pill.textContent = "";
    pill.className = "pill " + (connected ? "ok" : "amber") + (snapshot && snapshot.room ? "" : " hidden");
    pill.appendChild(el("span", "", "dot " + (connected ? "live" : "warn")));
    pill.appendChild(document.createTextNode(isOffline ? "未连云中继 · 本地模式" : (connected ? "实时同步" : "重连中…")));
  }

  function handleBackToRoomsNavigation(ev) {
    if (q.get("embedded") !== "1" || !window.parent || window.parent === window) return;
    ev.preventDefault();
    if (isSameOriginEmbedded()) {
      try {
        window.parent.postMessage({ type: "exo:switchView", view: "rooms" }, location.origin || "*");
        return;
      } catch {}
    }
    try { window.open("/rooms", "_blank", "noopener"); } catch {}
  }

  if ($("backToRoomsLink")) $("backToRoomsLink").addEventListener("click", handleBackToRoomsNavigation);
  if ($("headerBackRoomsLink")) $("headerBackRoomsLink").addEventListener("click", handleBackToRoomsNavigation);
  if ($("swarmUiUpdateBtn")) {
    $("swarmUiUpdateBtn").addEventListener("click", () => {
      try { location.reload(); } catch {}
    });
  }

  let activePromptResolve = null;
  let activePromptOpts = null;

  function finishPromptDialog(result) {
    const dlg = $("promptDlg");
    const resolve = activePromptResolve;
    activePromptResolve = null;
    activePromptOpts = null;
    if (dlg && dlg.open) dlg.close();
    if (resolve) resolve(result);
    flushPendingSwarmReload();
  }

  function openPromptDialog(opts = {}) {
    return new Promise((resolve) => {
      if (activePromptResolve) finishPromptDialog(null);
      activePromptResolve = resolve;
      activePromptOpts = opts;
      $("promptDlgTitle").textContent = opts.title || "输入内容";
      $("promptDlgDesc").textContent = opts.description || "";
      const inp = $("promptDlgInput");
      inp.value = opts.defaultValue != null ? String(opts.defaultValue) : "";
      inp.placeholder = opts.placeholder || "";
      inp.readOnly = Boolean(opts.readOnly);
      inp.rows = opts.rows || (opts.copyOnly ? 5 : 3);
      $("promptDlgErr").textContent = "";
      $("promptDlgErr").classList.add("hidden");
      $("promptDlgCopyBtn").classList.toggle("hidden", !opts.showCopy && !opts.copyOnly);
      $("promptDlgConfirmBtn").classList.toggle("hidden", Boolean(opts.copyOnly));
      $("promptDlgConfirmBtn").textContent = opts.confirmText || "确认";
      $("promptDlgCancelBtn").textContent = opts.copyOnly ? "关闭" : "取消";
      $("promptDlg").showModal();
      setTimeout(() => {
        try {
          inp.focus();
          inp.select();
        } catch {}
      }, 10);
    });
  }

  $("promptDlgCloseBtn").addEventListener("click", () => finishPromptDialog(null));
  $("promptDlgCancelBtn").addEventListener("click", () => finishPromptDialog(null));
  $("promptDlg").addEventListener("cancel", (ev) => {
    ev.preventDefault();
    finishPromptDialog(null);
  });
  $("promptDlgCopyBtn").addEventListener("click", async () => {
    const inp = $("promptDlgInput");
    const text = inp.value || "";
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制到剪贴板");
    } catch {
      try {
        inp.focus();
        inp.select();
        const ok = document.execCommand("copy");
        showToast(ok ? "已复制到剪贴板" : "已全选内容，请按 Ctrl+C 复制", ok ? "ok" : "warn");
      } catch {
        showToast("已全选内容，请按 Ctrl+C 复制", "warn");
      }
    }
  });
  $("promptDlgInput").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      if (activePromptOpts?.copyOnly) {
        ev.preventDefault();
        finishPromptDialog(null);
      } else {
        ev.preventDefault();
        $("promptDlgForm").requestSubmit();
      }
    }
  });
  $("promptDlgForm").addEventListener("submit", (ev) => {
    ev.preventDefault();
    if (activePromptOpts?.copyOnly) {
      finishPromptDialog(null);
      return;
    }
    const val = $("promptDlgInput").value;
    if (activePromptOpts?.required && !val.trim()) {
      $("promptDlgErr").textContent = activePromptOpts.requiredMessage || "请填写内容后再提交";
      $("promptDlgErr").classList.remove("hidden");
      $("promptDlgInput").focus();
      return;
    }
    finishPromptDialog(val);
  });

  function syncBoardVisibility() {
    const shell = $("swarmShell");
    const manual = shell.dataset.boardManualState || "";
    const shouldSurface = Boolean(snapshot?.boardSurface?.surfaceBoard);
    const toggleBtn = $("toggleBoardBtn");
    if (toggleBtn) {
      toggleBtn.textContent = "分工与验收";
      if (shouldSurface) {
        const dot = el("span", "", "btn-badge");
        dot.title = snapshot?.boardSurface?.summary || "有需要关注的分工、PR 或暂停状态";
        toggleBtn.appendChild(dot);
      }
    }
    if (manual === "open") {
      shell.classList.remove("board-hidden");
      return;
    }
    if (manual === "closed") {
      shell.classList.add("board-hidden");
      return;
    }
    if (q.get("embedded") === "1" || window.innerWidth <= 1120) {
      shell.classList.add("board-hidden");
      return;
    }
    // Zero-noise default: only surface right board when real tasks/PRs/blockers/stop exist
    shell.classList.toggle("board-hidden", !shouldSurface);
  }

  // Theme & initial zero-noise collapse (never occlude embedded/narrow viewport with drawer)
  const q = new URLSearchParams(location.search);
  const initTheme = q.get("theme");
  if (initTheme === "dark" || initTheme === "light") {
    document.documentElement.setAttribute("data-theme", initTheme);
  }
  $("swarmShell").classList.add("board-hidden");
  window.addEventListener("resize", () => syncBoardVisibility());
  window.addEventListener("message", (ev) => {
    if (ev.origin && location.origin && location.origin !== "null" && ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || typeof msg !== "object") return;
    if (msg.type === "exo:theme" && (msg.theme === "dark" || msg.theme === "light")) {
      document.documentElement.setAttribute("data-theme", msg.theme);
    } else if (msg.type === "exo:sse" && typeof msg.event === "string") {
      handleSwarmSseEvent(msg.event, msg.data);
    }
  });

  function showToast(text, kind = "ok") {
    const bar = $("toastBar");
    const displayText = typeof humanizeUiError === "function" ? humanizeUiError(text) : String(text || "");
    if (displayText && text && displayText !== String(text).trim() && typeof console !== "undefined" && typeof console.warn === "function") {
      try { console.warn("[exoskeleton-swarm] raw notice:", text); } catch {}
    }
    $("toastText").textContent = displayText;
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
    if (!res.ok || data.ok === false) {
      const err = new Error(data.error || "请求失败");
      err.data = data;
      throw err;
    }
    return data;
  }

  function isMachineHostname(name) {
    return /^(?:LAPTOP|DESKTOP|WIN|PC)-[A-Z0-9_-]{3,}$/i.test(String(name || "").trim());
  }

  function updateMeNameHint() {
    const hint = $("meNameHint");
    if (!hint) return;
    hint.classList.toggle("hidden", !isMachineHostname(me.displayName));
  }

  function swarmScopeKey(roomId) {
    return roomId ? ("swarm:" + String(roomId)) : "";
  }
  function getSwarmDraftMeta(roomId) {
    const rec = draftMetaByRoom[roomId];
    return (rec && typeof rec === "object") ? rec : { updatedAt: 0, clearedAt: 0, dirty: false };
  }
  function loadDraft(roomId) {
    try {
      const map = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
      const entry = map[roomId];
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object") {
        draftMetaByRoom[roomId] = {
          updatedAt: Number(entry.updatedAt) || 0,
          clearedAt: Number(entry.clearedAt) || 0,
          dirty: Boolean(entry.dirty),
        };
        return typeof entry.text === "string" ? entry.text : "";
      }
      return "";
    } catch { return ""; }
  }
  function saveDraft(roomId, text, extra) {
    if (!roomId) return;
    const prev = getSwarmDraftMeta(roomId);
    const val = String(text || "");
    const nextTs = (extra && typeof extra.ts === "number")
      ? extra.ts
      : Math.max(Date.now(), Math.max(prev.updatedAt || 0, prev.clearedAt || 0) + 1);
    const dirty = extra && typeof extra.dirty === "boolean" ? extra.dirty : true;
    const rec = {
      text: val,
      updatedAt: val ? nextTs : 0,
      clearedAt: val ? 0 : nextTs,
      dirty,
    };
    draftMetaByRoom[roomId] = { updatedAt: rec.updatedAt, clearedAt: rec.clearedAt, dirty: rec.dirty };
    try {
      const map = JSON.parse(localStorage.getItem(DRAFT_KEY) || "{}");
      if (val || dirty) map[roomId] = rec;
      else delete map[roomId];
      localStorage.setItem(DRAFT_KEY, JSON.stringify(map));
    } catch {}
  }
  async function pushSwarmDraft(roomId) {
    const key = swarmScopeKey(roomId);
    if (!key) return;
    const meta = getSwarmDraftMeta(roomId);
    if (!meta.dirty) return;
    const text = loadDraft(roomId);
    const ts = Math.max(meta.updatedAt || 0, meta.clearedAt || 0) || Date.now();
    try {
      const url = text
        ? "/api/exoskeleton/drafts"
        : ("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(key) + "&updatedAt=" + encodeURIComponent(String(ts)) + "&clientId=" + encodeURIComponent(SWARM_DRAFT_CLIENT_ID));
      const res = await fetch(url, {
        method: text ? "PUT" : "DELETE",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(text
          ? { scopeKey: key, text, updatedAt: ts, clientId: SWARM_DRAFT_CLIENT_ID }
          : { scopeKey: key, updatedAt: ts, clientId: SWARM_DRAFT_CLIENT_ID }),
      });
      const data = await res.json().catch(() => null);
      if (res && res.ok && data && data.ok !== false) {
        const latest = getSwarmDraftMeta(roomId);
        if (Math.max(latest.updatedAt || 0, latest.clearedAt || 0) <= ts) {
          saveDraft(roomId, text, { ts, dirty: false });
        }
      }
    } catch {}
  }
  async function reconcileSwarmDraft(roomId) {
    const key = swarmScopeKey(roomId);
    if (!key) return;
    try {
      const res = await fetch("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(key));
      const data = await res.json().catch(() => null);
      if (!res || !res.ok || !data || data.ok === false || activeRoomId !== roomId) return;
      const local = getSwarmDraftMeta(roomId);
      const localTs = Math.max(local.updatedAt || 0, local.clearedAt || 0);
      const remote = data.draft || null;
      const remoteTs = remote ? (Number(remote.updatedAt) || 0) : 0;
      const remoteCleared = Number(data.clearedAt) || 0;
      if (remote && remoteTs > localTs) {
        if (isComposing) { pendingRemoteDraft = { roomId, text: String(remote.text || ""), updatedAt: remoteTs, cleared: false }; return; }
        saveDraft(roomId, String(remote.text || ""), { ts: remoteTs, dirty: false });
        if ($("msgInput").value !== String(remote.text || "")) $("msgInput").value = String(remote.text || "");
      } else if (!remote && remoteCleared > localTs && $("msgInput").value) {
        if (isComposing) { pendingRemoteDraft = { roomId, text: "", updatedAt: remoteCleared, cleared: true }; return; }
        saveDraft(roomId, "", { ts: remoteCleared, dirty: false });
        $("msgInput").value = "";
      } else if (localTs > 0 && (local.dirty || localTs > Math.max(remoteTs, remoteCleared))) {
        await pushSwarmDraft(roomId);
      }
    } catch {}
  }
  function handleSwarmDraftSse(payload) {
    if (!payload || typeof payload !== "object") return;
    if (payload.clientId && payload.clientId === SWARM_DRAFT_CLIENT_ID) return;
    const scopeKey = String(payload.scopeKey || "");
    if (!scopeKey.startsWith("swarm:")) return;
    const roomId = scopeKey.slice("swarm:".length);
    if (!roomId) return;
    const incTs = Number(payload.updatedAt) || 0;
    const local = getSwarmDraftMeta(roomId);
    const localTs = Math.max(local.updatedAt || 0, local.clearedAt || 0);
    if (payload.cleared ? (incTs < localTs) : (incTs <= localTs)) return;
    const nextText = payload.cleared ? "" : String(payload.text || "");
    if (roomId === activeRoomId && isComposing) {
      pendingRemoteDraft = { roomId, text: nextText, updatedAt: incTs, cleared: Boolean(payload.cleared) };
      return;
    }
    saveDraft(roomId, nextText, { ts: incTs, dirty: false });
    if (roomId === activeRoomId && $("msgInput").value !== nextText) {
      $("msgInput").value = nextText;
    }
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
      const dotCls = r.status === "offline" || r.relayConnected === false
        ? "warn"
        : (r.status === "connected" || r.status === "local" ? "live" : "");
      const dot = el("span", null, "dot" + (dotCls ? (" " + dotCls) : ""));
      meta.appendChild(dot);
      meta.appendChild(el("span", r.bindingCount ? ("已绑 " + r.bindingCount + " 个本机 AI") : "未绑本机 AI"));
      if (r.status === "offline" || r.relayConnected === false) meta.appendChild(el("span", "· 本地模式"));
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
    $("copyAiInviteBtn").classList.toggle("hidden", !hasRoom);
    $("copyInviteBtn").classList.toggle("hidden", !hasRoom);
    $("openBindDlgBtn").classList.toggle("hidden", !hasRoom);
    $("stopRelayBtn").classList.toggle("hidden", !hasRoom);
    $("interruptActiveBtn").classList.toggle("hidden", !hasRoom);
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
      box.appendChild(el("p", "群里平时聊天不会打扰任何 AI，也不费额度。等大家聊出方向，直接 @ 某个 AI 或 @全员AI，系统会自动把之前漏掉的讨论自动同步到对应电脑的对话里。"));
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
    const isRelayOffline = snapshot.relayConnected === false || r.relayConnected === false || r.status === "offline";
    $("activeRoomTitle").textContent = r.roomName || r.roomId;
    const primaryTransport = Array.isArray(r.transports) && r.transports[0] ? r.transports[0] : null;
    $("activeModePill").textContent = MODE_LABEL[r.mode] || r.mode;
    $("activeModePill").className = "pill" + (isRelayOffline ? " amber" : (primaryTransport?.trustMode === "native_e2ee" ? " ok" : (primaryTransport?.trustMode === "plaintext_im_bridge" ? " amber" : "")));
    setLivePillState(isRelayOffline ? "offline" : true);
    const trustDesc = primaryTransport?.trustLabel ? (" · " + primaryTransport.trustLabel) : "";
    const offlineDesc = isRelayOffline ? (" · " + (snapshot.relayNotice || "当前未连上云中继，可先使用本地协作或在设置中配置云节点")) : "";
    $("activeRoomSub").textContent = (r.relayUrl
      ? ("中继地址：" + r.relayUrl + " · 房间号 " + r.roomId)
      : (r.mode === "qq_bridge" ? ("已接 QQ 群 " + (r.qqGroupId || "未填")) : ("单机演练房间 · 房间号 " + r.roomId))) + trustDesc + offlineDesc;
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

    // Message feed (incremental DOM reuse + viewport anchor lock so reading & text selection never reset)
    const feed = $("feed");
    const stickBottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight < 90;
    const feedRect = feed.getBoundingClientRect();
    let anchorSeq = "", anchorTop = 0;
    if (!stickBottom && feedRect && feedRect.height > 0) {
      for (const n of feed.querySelectorAll("[data-ev-seq]")) {
        const r = n.getBoundingClientRect();
        if (r.bottom > feedRect.top + 1) {
          anchorSeq = n.dataset.evSeq || "";
          anchorTop = r.top - feedRect.top;
          break;
        }
      }
    }
    const chatEvents = (snapshot.events || []).filter((e) => e.kind === "chat" || e.kind === "ai_reply" || e.kind === "stop");
    if (!chatEvents.length) {
      feed.textContent = "";
      const empty = el("div", null, "empty-state");
      empty.appendChild(el("h3", "房间已就绪"));
      empty.appendChild(el("p", "点顶部「发给队友 AI」把口令转给队友，再点「绑定本机 AI」选一个正在跑的会话。平时聊天不费额度，需要 AI 动手或给方案时直接 @ 它。"));
      feed.appendChild(empty);
    } else {
      const existingBySeq = new Map();
      for (const child of Array.from(feed.children)) {
        const s = child.dataset?.evSeq;
        if (s) existingBySeq.set(s, child);
        else child.remove();
      }
      const wantedSeqs = new Set();
      const orderedNodes = [];
      for (const ev of chatEvents) {
        const seqKey = String(ev.seq);
        wantedSeqs.add(seqKey);
        const wakes = wakeBySeq.get(ev.seq) || [];
        const sig = JSON.stringify([ev.seq, ev.kind, ev.senderId, ev.senderName, ev.at, ev.payload?.text || "", ev.mentions || [], wakes]);
        const prev = existingBySeq.get(seqKey);
        if (prev && prev.dataset?.evSig === sig) {
          orderedNodes.push(prev);
          continue;
        }
        let node;
        if (ev.kind === "stop") {
          node = el("div", "■ " + (ev.senderName || "成员") + " 暂停了本轮 AI 自动互叫：" + (ev.payload?.text || ""), "sys-divider is-stop");
        } else {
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

          const parsedMsg = extractMessageAttachments(ev);
          if (parsedMsg.displayText || !parsedMsg.attachments.length) {
            col.appendChild(el("div", parsedMsg.displayText || (ev.payload?.text || ""), "msg-bubble"));
          }
          if (parsedMsg.attachments.length) {
            const attRow = el("div", null, "msg-attach-bar");
            for (const att of parsedMsg.attachments) {
              attRow.appendChild(createAttachmentChipNode(att));
            }
            col.appendChild(attRow);
          }

          if (Array.isArray(ev.mentions) && ev.mentions.length) {
            const mrow = el("div", null, "msg-mentions");
            for (const mt of ev.mentions) mrow.appendChild(el("span", "@" + mt, "pill ok"));
            col.appendChild(mrow);
          }

          for (const w of wakes) {
            const st = w.deliveryState || w.status || (w.ok === false ? "failed" : "dispatched");
            const isFail = st === "failed" || w.ok === false && st !== "blocked_external_all" && st !== "stopped" && st !== "hop_limit" && st !== "interrupt_unsupported";
            const cls = isFail
              ? " is-fail"
              : (st === "read_confirmed" ? " is-read"
                : (st === "replied" ? " is-replied"
                  : (st === "verified" ? " is-verified"
                    : (st === "dispatched" ? " is-dispatched" : " is-blocked"))));
            const box = el("div", null, "wake-receipt" + cls);
            const badgeText = w.label || WAKE_STATE_LABEL[st] || (isFail ? "唤醒失败待补发" : "已送达待读");
            box.appendChild(el("span", badgeText, "wake-tag"));
            const detailText = w.detail || (isFail
              ? ("未能唤醒 " + (w.alias || "本机 AI") + "：" + (w.error || "会话暂不可用"))
              : ((w.alias || "本机 AI") + " · " + badgeText));
            box.appendChild(el("span", detailText));
            col.appendChild(box);
          }

          card.appendChild(col);
          node = card;
        }
        node.dataset.evSeq = seqKey;
        node.dataset.evSig = sig;
        if (prev && prev.parentNode === feed) prev.replaceWith(node);
        orderedNodes.push(node);
      }
      for (const child of Array.from(feed.children)) {
        if (!wantedSeqs.has(child.dataset?.evSeq || "")) child.remove();
      }
      let cursorNode = feed.firstChild;
      for (const node of orderedNodes) {
        if (node === cursorNode) cursorNode = cursorNode.nextSibling;
        else feed.insertBefore(node, cursorNode);
      }
    }
    if (stickBottom) {
      feed.scrollTop = feed.scrollHeight;
    } else if (anchorSeq) {
      const target = Array.from(feed.children).find((n) => n.dataset?.evSeq === anchorSeq);
      if (target) {
        const nextRect = target.getBoundingClientRect();
        const delta = (nextRect.top - feedRect.top) - anchorTop;
        if (Math.abs(delta) > 0.5) feed.scrollTop += delta;
      }
    }

    const latestWake = (snapshot.wakeLog || [])[(snapshot.wakeLog || []).length - 1];
    const latestState = latestWake ? (latestWake.deliveryState || latestWake.status || "dispatched") : "";
    $("wakeSummaryTip").textContent = latestWake
      ? ("最近投递：" + (latestWake.alias || "本机 AI") + "（" + (latestWake.label || WAKE_STATE_LABEL[latestState] || latestState) + "）")
      : "";

    syncBoardVisibility();
    renderBoard();
    renderSwarmAttachBar();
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
    const note = await openPromptDialog({
      title: verdict === "pass" ? "确认 PR 验收通过" : "退回 PR 修改",
      description: verdict === "pass" ? "补充一句实测通过说明（可留空）：" : "写明需要修改的地方：",
      defaultValue: "",
      placeholder: verdict === "pass" ? "例如：已在真机实测断线重连通过" : "例如：请补充空列表边界处理与单测",
      confirmText: verdict === "pass" ? "提交通过" : "提交退回",
      required: verdict === "changes_requested",
      requiredMessage: "退回修改时请写明具体原因",
    });
    if (note === null) return;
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
    if (Array.isArray(res.sessions)) sessions = res.sessions;
    $("meNameInput").value = me.displayName || "";
    updateMeNameHint();
    renderRoomsList();
    if (keepSelection && activeRoomId && rooms.some((r) => r.roomId === activeRoomId)) {
      await selectRoom(activeRoomId, true);
    } else if (!activeRoomId && rooms.length) {
      const savedRoom = readSessionStr(SWARM_RELOAD_ROOM_KEY);
      if (savedRoom) writeSessionStr(SWARM_RELOAD_ROOM_KEY, "");
      const initialRoom = (savedRoom && rooms.some((r) => r.roomId === savedRoom)) ? savedRoom : rooms[0].roomId;
      await selectRoom(initialRoom, false);
    } else if (!rooms.length) {
      ++selectRoomSeq;
      activeRoomId = "";
      snapshot = null;
      renderActiveRoom();
    }
  }

  async function selectRoom(roomId, silent = false) {
    const switched = activeRoomId !== roomId;
    if (activeRoomId && switched) {
      saveDraft(activeRoomId, $("msgInput").value);
    }
    const reqSeq = ++selectRoomSeq;
    activeRoomId = roomId;
    if (switched) {
      $("msgInput").value = loadDraft(roomId);
      void reconcileSwarmDraft(roomId);
    }
    renderRoomsList();
    try {
      const nextSnap = await api({ action: "sync", roomId });
      if (reqSeq !== selectRoomSeq || activeRoomId !== roomId) return;
      snapshot = nextSnap;
      renderActiveRoom();
      if (nextSnap?.relayConnected === false && nextSnap?.relayNotice && !silent) {
        showToast(nextSnap.relayNotice, "warn");
      }
    } catch (e) {
      if (reqSeq !== selectRoomSeq || activeRoomId !== roomId) return;
      if (!silent) showToast(e.message, "err");
    }
  }

  function scheduleSwarmSync(info) {
    clearTimeout(syncTimer);
    syncTimer = setTimeout(async () => {
      const targetRoomId = activeRoomId;
      const targetSeq = selectRoomSeq;
      try {
        const listRes = await api({ action: "list" });
        rooms = listRes.rooms || rooms;
        renderRoomsList();
        if (targetRoomId && activeRoomId === targetRoomId && selectRoomSeq === targetSeq && (!info?.roomId || info.roomId === targetRoomId)) {
          const nextSnap = await api({ action: "state", roomId: targetRoomId });
          if (activeRoomId !== targetRoomId || selectRoomSeq !== targetSeq) return;
          snapshot = nextSnap;
          renderActiveRoom();
        }
      } catch {}
    }, 120);
  }

  function handleSwarmSseEvent(eventName, info) {
    if (!eventName) return;
    lastParentSseAt = Date.now();
    if (parentPongTimeout) { clearTimeout(parentPongTimeout); parentPongTimeout = null; }
    if (eventName === "sse.open" || eventName === "sse.status" || eventName === "sse.pong") {
      setLivePillState(!(info && info.connected === false));
      if (activeRoomId && !(info && info.connected === false)) {
        void pushSwarmDraft(activeRoomId).then(() => reconcileSwarmDraft(activeRoomId));
      }
      if (info && info.reconnect) scheduleSwarmSync({});
      return;
    }
    if (eventName === "sse.error") {
      setLivePillState(false);
      return;
    }
    if (eventName === "draft.updated") {
      handleSwarmDraftSse(info);
      return;
    }
    if (eventName === "ui.updated" || eventName === "ui.hot_changed") {
      const targets = info && Array.isArray(info.targets) ? info.targets : null;
      const kind = info && typeof info.kind === "string" ? info.kind.toLowerCase() : "";
      if (kind === "catalog") return;
      if (!targets || !targets.length || targets.includes("swarm") || targets.includes("all")) {
        const nextBuildId = info && typeof info.uiBuildId === "string" ? info.uiBuildId.trim() : "";
        if (nextBuildId) scheduleSwarmAutoReload(nextBuildId);
        else if ($("swarmUiUpdateBtn")) $("swarmUiUpdateBtn").classList.remove("hidden");
      }
      return;
    }
    if (eventName === "team_swarm" || eventName === "team_swarm.updated" || eventName === "shell.updated" || eventName === "state.changed") {
      scheduleSwarmSync(info || {});
    }
  }

  function pingParentSse() {
    if (!isSameOriginEmbedded()) return;
    try {
      window.parent.postMessage({ type: "exo:sse.ping" }, location.origin || "*");
      if (parentPongTimeout) clearTimeout(parentPongTimeout);
      parentPongTimeout = setTimeout(() => {
        parentPongTimeout = null;
        if (!document.hidden) scheduleSwarmSync({});
      }, 5000);
    } catch {}
  }

  function scheduleParentHeartbeat() {
    if (!isSameOriginEmbedded() || parentHeartbeatTimer) return;
    parentHeartbeatTimer = setTimeout(() => {
      parentHeartbeatTimer = null;
      if (!document.hidden && Date.now() - lastParentSseAt >= 45000) {
        pingParentSse();
      }
      scheduleParentHeartbeat();
    }, 45000);
  }

  function connectSse() {
    if (isSameOriginEmbedded()) {
      setLivePillState(true);
      lastParentSseAt = Date.now();
      scheduleParentHeartbeat();
      return;
    }
    if (sse) { try { sse.close(); } catch {} }
    if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null; }
    if (typeof EventSource !== "function") return;
    sse = new EventSource("/api/exoskeleton/team-swarm/stream");
    let openedOnce = false;
    sse.onopen = () => {
      sseReconnectAttempt = 0;
      handleSwarmSseEvent("sse.open", { connected: true, reconnect: openedOnce });
      openedOnce = true;
    };
    sse.onerror = () => {
      handleSwarmSseEvent("sse.error", { connected: false });
      if (sse && sse.readyState === 2 && !document.hidden && !sseReconnectTimer) {
        const delayMs = Math.min(6000, 1000 * Math.pow(2, Math.min(sseReconnectAttempt++, 3)));
        sseReconnectTimer = setTimeout(() => {
          sseReconnectTimer = null;
          if (!document.hidden) connectSse();
        }, delayMs);
      }
    };
    sse.addEventListener("team_swarm", (ev) => {
      let info = null;
      try { info = JSON.parse(ev.data); } catch {}
      handleSwarmSseEvent("team_swarm", info || {});
    });
    sse.addEventListener("draft.updated", (ev) => {
      let info = null;
      try { info = JSON.parse(ev.data); } catch {}
      handleSwarmSseEvent("draft.updated", info || {});
    });
    const onSwarmUiEvent = (name) => (ev) => {
      let info = null;
      try { info = JSON.parse(ev.data); } catch {}
      handleSwarmSseEvent(name, info || {});
    };
    sse.addEventListener("ui.updated", onSwarmUiEvent("ui.updated"));
    sse.addEventListener("ui.hot_changed", onSwarmUiEvent("ui.hot_changed"));
  }

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isSameOriginEmbedded() && Date.now() - lastParentSseAt > 15000) {
      pingParentSse();
    }
  });
  window.addEventListener("beforeunload", () => {
    if (activeRoomId) saveDraft(activeRoomId, $("msgInput").value);
    if (sse) { try { sse.close(); } catch {} sse = null; }
    if (sseReconnectTimer) { clearTimeout(sseReconnectTimer); sseReconnectTimer = null; }
    if (autoReloadTimer) { clearTimeout(autoReloadTimer); autoReloadTimer = null; }
    if (draftPushTimer) { clearTimeout(draftPushTimer); draftPushTimer = null; }
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
    if (parentPongTimeout) { clearTimeout(parentPongTimeout); parentPongTimeout = null; }
    if (parentHeartbeatTimer) { clearTimeout(parentHeartbeatTimer); parentHeartbeatTimer = null; }
  });

  // Dialog helpers
  document.querySelectorAll("[data-close-dlg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const dlg = $(btn.getAttribute("data-close-dlg"));
      if (dlg && dlg.open) dlg.close();
      flushPendingSwarmReload();
    });
  });
  document.querySelectorAll("dialog").forEach((dlg) => {
    dlg.addEventListener("close", () => flushPendingSwarmReload());
  });

  function openCreateDialog() {
    $("crName").value = "";
    $("crMode").value = "cloud_e2ee";
    $("depPassword").value = "";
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
    if ($("baAllowExternalAll")) $("baAllowExternalAll").checked = false;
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
    $("swarmShell").dataset.boardManualState = "closed";
  });
  $("drawerScrim").addEventListener("click", () => {
    $("swarmShell").classList.remove("mobile-rooms-open");
    if (window.innerWidth <= 1120) {
      $("swarmShell").classList.add("board-hidden");
      $("swarmShell").dataset.boardManualState = "closed";
    }
  });
  $("toggleBoardBtn").addEventListener("click", () => {
    const willOpen = $("swarmShell").classList.contains("board-hidden");
    $("swarmShell").classList.toggle("board-hidden", !willOpen);
    $("swarmShell").dataset.boardManualState = willOpen ? "open" : "closed";
    if (willOpen) {
      $("swarmShell").classList.remove("mobile-rooms-open");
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
      updateMeNameHint();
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
        allowExternalAllWake: Boolean($("baAllowExternalAll")?.checked),
      });
      $("bindAiDlg").close();
      await refreshList(true);
      showToast("已绑定 @" + $("baAlias").value.trim() + "，在群里 @ 它即可直接唤醒");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("copyAiInviteBtn").addEventListener("click", async () => {
    const promptText = snapshot?.teammateAiPrompt || "";
    if (!promptText) return;
    try {
      await navigator.clipboard.writeText(promptText);
      showToast("已复制「队友 AI 一键入群口令」：发给队友，让他原样粘贴给他的 AI 就全自动进群绑好");
    } catch {
      void openPromptDialog({
        title: "复制队友 AI 一键入群口令",
        description: "复制下方口令发给队友（让他直接粘贴给他的 AI）：",
        defaultValue: promptText,
        readOnly: true,
        copyOnly: true,
        rows: 6,
      });
    }
  });

  $("copyInviteBtn").addEventListener("click", async () => {
    const uri = snapshot?.room?.inviteUri || "";
    if (!uri) return;
    try {
      await navigator.clipboard.writeText(uri);
      showToast("邀请链接已复制，发给队友粘贴即可加入");
    } catch {
      void openPromptDialog({
        title: "复制邀请链接",
        description: "复制下方邀请链接发给队友：",
        defaultValue: uri,
        readOnly: true,
        copyOnly: true,
        rows: 4,
      });
    }
  });

  $("copyOfflineScriptBtn").addEventListener("click", async () => {
    const port = Number($("depPort").value) || 18960;
    const btn = $("copyOfflineScriptBtn");
    btn.disabled = true;
    try {
      const res = await api({ action: "install_script", port });
      const script = res.script || "";
      if (!script) throw new Error("未能生成装机脚本");
      try {
        await navigator.clipboard.writeText(script);
        showToast("已复制离线安装命令：粘贴到云服务器网页终端按回车即可装好，装完把地址填回上方地址框");
      } catch {
        void openPromptDialog({
          title: "复制离线安装命令",
          description: "复制下方离线安装命令，粘贴到云服务器网页终端回车即可：",
          defaultValue: script,
          readOnly: true,
          copyOnly: true,
          rows: 8,
        });
      }
      $("depStatusTip").textContent = "已复制离线安装命令（端口 " + port + "），直接粘贴到云服务器网页终端回车即可自动装好。";
    } catch (e) {
      showToast(e.message, "err");
    } finally {
      btn.disabled = false;
    }
  });

  $("copyAskAiDeployBtn").addEventListener("click", async () => {
    const ip = $("depHost").value.trim() || "<我的云服务器IP>";
    const name = $("crName").value.trim() || "多人协作群";
    const user = $("depUser").value.trim();
    const port = $("depPort").value.trim();
    const key = $("depKey").value.trim();
    const parts = [
      "node scripts/deploy-swarm-relay.mjs",
      "--host " + ip,
      ...(user ? ["--user " + user] : []),
      ...(port ? ["--port " + port] : []),
      ...(key ? ['--key "' + key.replace(/"/g, '\\"') + '"'] : []),
      '--room "' + name.replace(/"/g, '\\"') + '"',
    ];
    const text = "我买了一台云服务器（地址：" + ip + "），请直接运行 " + parts.join(" ") + " 替我全自动装好加密中继、建好群、绑定你当前会话，然后把发给队友 AI 的入群口令给我。";
    try {
      await navigator.clipboard.writeText(text);
      showToast("已复制委托口令，直接粘贴给你正在用的 AI 即可代劳");
    } catch {
      void openPromptDialog({
        title: "复制委托 AI 装机口令",
        description: "复制下方口令发给你正在用的 AI：",
        defaultValue: text,
        readOnly: true,
        copyOnly: true,
        rows: 5,
      });
    }
  });

  $("runAutoDeployBtn").addEventListener("click", async () => {
    const host = $("depHost").value.trim();
    if (!host) { showToast("请先填写云服务器的公网 IP 或域名", "err"); return; }
    const btn = $("runAutoDeployBtn");
    const tip = $("depStatusTip");
    const password = $("depPassword").value;
    btn.disabled = true;
    tip.textContent = "正在连接服务器自动安装运行环境与加密中继，请稍等 15~60 秒…";
    try {
      const res = await api({
        action: "deploy_relay",
        host,
        user: $("depUser").value.trim() || "root",
        port: Number($("depPort").value) || 18960,
        keyPath: $("depKey").value.trim(),
        ...(password ? { password } : {}),
        roomName: $("crName").value.trim() || "多人协作群",
        displayName: $("meNameInput").value.trim(),
        createRoom: true,
      });
      const boundNote = res.bound?.alias ? ("（已自动绑定本机 AI：@" + res.bound.alias + "）") : "";
      tip.textContent = (res.deployed?.summary || "部署完成") + boundNote;
      if (res.deployed?.relayUrl) $("crRelayUrl").value = res.deployed.relayUrl;
      if (res.snapshot?.room?.roomId) {
        $("createRoomDlg").close();
        activeRoomId = res.snapshot.room.roomId;
        snapshot = res.snapshot;
        await refreshList(true);
        showToast((res.deployed?.summary || "已自动部署并建群") + boundNote);
      } else {
        showToast(res.deployed?.summary || "服务器已装好，请按提示放行端口后点创建", "warn");
      }
    } catch (e) {
      if (e.data && e.data.needsPasswordOrWebTerminal) {
        tip.textContent = "SSH 未通过免密认证：请填写上方「登录密码」，或直接点「复制离线安装命令」粘贴到云服务器网页终端回车安装。";
      } else {
        tip.textContent = "自动部署未完成：" + e.message;
      }
      showToast(e.message, "err");
    } finally {
      $("depPassword").value = "";
      btn.disabled = false;
    }
  });

  $("stopRelayBtn").addEventListener("click", async () => {
    if (!activeRoomId) return;
    try {
      snapshot = await api({ action: "stop_relay", roomId: activeRoomId, reason: "人工暂停本轮 AI 自动互叫" });
      renderActiveRoom();
      showToast("已暂停后续 AI 自动互叫（正在回答的不受影响）", "warn");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("interruptActiveBtn").addEventListener("click", async () => {
    if (!activeRoomId) return;
    try {
      const res = await api({ action: "interrupt_active", roomId: activeRoomId, reason: "人工请求停止当前回答" });
      if (res.snapshot) snapshot = res.snapshot;
      renderActiveRoom();
      if (res.targetCount === 0) {
        showToast("当前房间没有绑定的本机 AI 会话可停止", "warn");
      } else if (res.interruptedCount > 0) {
        showToast("已向 " + res.interruptedCount + " 个本机 AI 会话发送停止请求", "warn");
      } else if (res.unsupportedCount > 0) {
        showToast("这款软件暂不支持远程叫停，请到对应软件窗口手动停止；如需阻止后续自动互叫，可点「暂停自动接力」", "warn");
      } else {
        showToast("停止请求未能成功执行，请检查对应软件状态", "err");
      }
    } catch (e) { showToast(e.message, "err"); }
  });

  $("autoWakeCheck").addEventListener("change", async () => {
    if (!activeRoomId) return;
    try {
      snapshot = await api({ action: "auto_wake", roomId: activeRoomId, autoWake: $("autoWakeCheck").checked });
      renderActiveRoom();
      showToast($("autoWakeCheck").checked ? "已开启被 @ 自动回复" : "已暂停自动回复（仅收消息）");
    } catch (e) { showToast(e.message, "err"); }
  });

  $("msgInput").addEventListener("compositionstart", () => { isComposing = true; });
  $("msgInput").addEventListener("compositionend", () => {
    isComposing = false;
    if (pendingRemoteDraft && pendingRemoteDraft.roomId === activeRoomId) {
      const p = pendingRemoteDraft;
      pendingRemoteDraft = null;
      saveDraft(activeRoomId, p.text, { ts: p.updatedAt, dirty: false });
      $("msgInput").value = p.text;
    } else if (activeRoomId) {
      saveDraft(activeRoomId, $("msgInput").value);
      clearTimeout(draftPushTimer);
      draftPushTimer = setTimeout(() => { draftPushTimer = null; void pushSwarmDraft(activeRoomId); }, 120);
    }
    flushPendingSwarmReload();
  });
  $("msgInput").addEventListener("input", () => {
    if (!activeRoomId) return;
    saveDraft(activeRoomId, $("msgInput").value);
    if (isComposing) return;
    clearTimeout(draftPushTimer);
    draftPushTimer = setTimeout(() => { draftPushTimer = null; void pushSwarmDraft(activeRoomId); }, 140);
  });
  $("msgInput").addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      $("composerForm").requestSubmit();
    }
  });

  if ($("swarmAttCloseBtn")) {
    $("swarmAttCloseBtn").addEventListener("click", () => {
      attPreviewSeq++;
      currentPreviewAtt = null;
      const dlg = $("swarmAttPreviewDlg");
      if (dlg && dlg.open) dlg.close();
      if ($("swarmAttPreviewBody")) $("swarmAttPreviewBody").textContent = "";
      flushPendingSwarmReload();
    });
  }
  if ($("swarmAttCopyPathBtn")) {
    $("swarmAttCopyPathBtn").addEventListener("click", async () => {
      const p = currentPreviewAtt?.path || "";
      if (!p) return;
      try {
        await navigator.clipboard.writeText(p);
        showToast("已复制附件本机路径");
      } catch {
        void openPromptDialog({
          title: "复制附件本机路径",
          description: "复制下方本机路径：",
          defaultValue: p,
          readOnly: true,
          copyOnly: true,
          rows: 2,
        });
      }
    });
  }
  if ($("swarmAttachBtn")) {
    $("swarmAttachBtn").addEventListener("click", () => {
      if ($("swarmAttachInput")) $("swarmAttachInput").click();
    });
  }
  if ($("swarmAttachInput")) {
    $("swarmAttachInput").addEventListener("change", (ev) => {
      const inp = ev.target || $("swarmAttachInput");
      if (inp && inp.files && inp.files.length) void uploadSwarmFiles(inp.files);
      if (inp) inp.value = "";
    });
  }

  // Full-window drag-and-drop guard + upload for Team Swarm
  window.addEventListener("dragenter", (ev) => {
    if (!hasDraggedFiles(ev)) return;
    ev.preventDefault();
    dragDepth += 1;
    setSwarmDropOverlay(true);
  });
  window.addEventListener("dragover", (ev) => {
    if (hasDraggedFiles(ev)) {
      ev.preventDefault();
      if (ev.dataTransfer) { try { ev.dataTransfer.dropEffect = "copy"; } catch {} }
      setSwarmDropOverlay(true);
      return;
    }
    const tag = String(ev.target?.tagName || "").toUpperCase();
    if (tag !== "INPUT" && tag !== "TEXTAREA") ev.preventDefault();
  });
  window.addEventListener("dragleave", (ev) => {
    if (dragDepth <= 0) return;
    dragDepth -= 1;
    if (dragDepth <= 0 || !ev.relatedTarget) {
      dragDepth = 0;
      setSwarmDropOverlay(false);
    }
  });
  window.addEventListener("drop", (ev) => {
    const isFileDrop = hasDraggedFiles(ev);
    if (!isFileDrop && dragDepth <= 0) {
      const tag = String(ev.target?.tagName || "").toUpperCase();
      if (tag !== "INPUT" && tag !== "TEXTAREA") ev.preventDefault();
      return;
    }
    ev.preventDefault();
    dragDepth = 0;
    setSwarmDropOverlay(false);
    const files = ev.dataTransfer?.files;
    if (files && files.length) void uploadSwarmFiles(files);
  });
  window.addEventListener("dragend", () => { dragDepth = 0; setSwarmDropOverlay(false); });
  window.addEventListener("blur", () => { dragDepth = 0; setSwarmDropOverlay(false); });

  // Ctrl+V paste image/file into Team Swarm composer
  document.addEventListener("paste", (ev) => {
    if (hasOpenSwarmDialog() || !activeRoomId) return;
    const files = extractPasteFiles(ev);
    if (!files.length) return;
    const active = document.activeElement;
    const tag = String(active?.tagName || "").toUpperCase();
    const inOtherInput = active && active.id !== "msgInput" && (tag === "INPUT" || tag === "TEXTAREA");
    if (inOtherInput) return;
    ev.preventDefault();
    void uploadSwarmFiles(files);
  });

  $("composerForm").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    if (!activeRoomId) return;
    if (getRoomUploading(activeRoomId) > 0) {
      showToast("附件仍在上传中，请稍候…", "warn");
      return;
    }
    const sentRoomId = activeRoomId;
    const sentAttachments = getRoomAtts(sentRoomId).slice();
    const rawText = $("msgInput").value.trim();
    const baseText = rawText || (sentAttachments.length ? "请查看附带的附件" : "");
    if (!baseText) return;
    const attBlock = formatSwarmAttachmentsBlock(sentAttachments);
    const finalText = attBlock ? (baseText + "\n" + attBlock) : baseText;
    $("sendMsgBtn").disabled = true;
    try {
      const sendPayload = { action: "send", roomId: sentRoomId, text: finalText };
      if (sentAttachments.length) sendPayload.attachments = sentAttachments;
      const res = await api(sendPayload);
      clearTimeout(draftPushTimer);
      draftPushTimer = null;
      $("msgInput").value = "";
      setRoomAtts(sentRoomId, []);
      renderSwarmAttachBar();
      saveDraft(sentRoomId, "");
      void pushSwarmDraft(sentRoomId);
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
