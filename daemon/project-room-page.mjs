/** Local, same-origin project room & member direct view for the owner. No external resources. */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { reportMarkup, reportStyles, mobileReportClient } from "./mobile-report-panel.mjs";
import { thoughtViewHtml } from "./thought-view.mjs";
import { renderUiErrorHumanizerClientSnippet } from "./ui-error-humanizer.mjs";

export function renderProjectRoom() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>项目群聊 · 外骨骼</title>
<style>
${renderCockpitTokenStyles()}
:root,
html[data-theme="light"]{
  --bg:var(--exo-bg-canvas,#F8F7F4);
  --paper:var(--exo-bg-surface,#FFFFFF);
  --soft:var(--exo-bg-subtle,#F2F0EB);
  --side:var(--exo-bg-shell,#F2F0EB);
  --ink:var(--exo-ink-primary,#1C1B18);
  --muted:var(--exo-ink-secondary,#53514A);
  --line:var(--exo-border-hairline,rgba(28,27,24,.09));
  --line-strong:var(--exo-border-strong,rgba(28,27,24,.16));
  --main:var(--exo-brand-accent,#1E6B52);
  --pale:var(--exo-brand-accent-soft,rgba(30,107,82,.10));
  --warn:var(--exo-amber,#B4690E);
  --warm:var(--exo-amber-soft,rgba(180,105,14,.10));
  --btn:var(--exo-action-primary-ink,#FFFFFF);
  --host-ag:var(--exo-role-host,#4653C4);--host-ag-bg:var(--exo-role-host-soft,rgba(70,83,196,.09));
  --host-codex:var(--exo-role-fast,#1D7B6E);--host-codex-bg:var(--exo-role-fast-soft,rgba(29,123,110,.09));
  --host-api:#0F766E;--host-api-bg:rgba(15,118,110,.10);--host-api-ring:rgba(180,105,14,.30);
  --host-dsh:var(--exo-role-critic,#834794);--host-dsh-bg:var(--exo-role-critic-soft,rgba(131,71,148,.09));
  --host-mobile:var(--exo-role-mobile,#BD5F3E);--host-mobile-bg:var(--exo-role-mobile-soft,rgba(189,95,62,.09));
  --shadow:var(--exo-shadow-sm);
  color-scheme:light dark;
}
@media(prefers-color-scheme:dark){
  :root:not([data-theme="light"]){
    --exo-bg-canvas:#141513;--exo-bg-surface:#1C1E1B;--exo-bg-subtle:#232622;--exo-bg-shell:#181A17;
    --exo-ink-primary:#ECEAE4;--exo-ink-secondary:#A6A39B;--exo-ink-tertiary:#7F7D76;
    --exo-border-hairline:rgba(240,239,234,.10);--exo-border-strong:rgba(240,239,234,.18);
    --exo-brand-accent:#2C8C6D;--exo-brand-accent-soft:rgba(44,140,109,.16);
    --exo-amber:#E8AB54;--exo-amber-soft:rgba(232,171,84,.14);
    --exo-role-host:#8C98FF;--exo-role-host-soft:rgba(140,152,255,.13);
    --exo-role-fast:#54C9B8;--exo-role-fast-soft:rgba(84,201,184,.12);
    --exo-role-critic:#CB92DE;--exo-role-critic-soft:rgba(203,146,222,.12);
    --exo-role-mobile:#EC9374;--exo-role-mobile-soft:rgba(236,147,116,.12);
    --host-api:#5EEAD4;--host-api-bg:rgba(45,212,191,.13);--host-api-ring:rgba(232,171,84,.34);
    --shadow:0 4px 18px rgba(0,0,0,.36);
  }
}
html[data-theme="dark"]{
  color-scheme:dark;
  --bg:var(--exo-bg-canvas,#141513);
  --paper:var(--exo-bg-surface,#1C1E1B);
  --soft:var(--exo-bg-subtle,#232622);
  --side:var(--exo-bg-shell,#181A17);
  --ink:var(--exo-ink-primary,#ECEAE4);
  --muted:var(--exo-ink-secondary,#A6A39B);
  --line:var(--exo-border-hairline,rgba(240,239,234,.10));
  --line-strong:var(--exo-border-strong,rgba(240,239,234,.18));
  --main:var(--exo-brand-accent,#2C8C6D);
  --pale:var(--exo-brand-accent-soft,rgba(44,140,109,.16));
  --warn:var(--exo-amber,#E8AB54);
  --warm:var(--exo-amber-soft,rgba(232,171,84,.14));
  --btn:var(--exo-action-primary-ink,#FFFFFF);
  --host-ag:var(--exo-role-host,#8C98FF);--host-ag-bg:var(--exo-role-host-soft,rgba(140,152,255,.13));
  --host-codex:var(--exo-role-fast,#54C9B8);--host-codex-bg:var(--exo-role-fast-soft,rgba(84,201,184,.12));
  --host-api:#5EEAD4;--host-api-bg:rgba(45,212,191,.13);--host-api-ring:rgba(232,171,84,.34);
  --host-dsh:var(--exo-role-critic,#CB92DE);--host-dsh-bg:var(--exo-role-critic-soft,rgba(203,146,222,.12));
  --host-mobile:var(--exo-role-mobile,#EC9374);--host-mobile-bg:var(--exo-role-mobile-soft,rgba(236,147,116,.12));
  --shadow:var(--exo-shadow-md);
}
html[data-theme="light"]{color-scheme:light}
html[data-embedded="1"]{
  --shadow:none;
}
html[data-embedded="1"],html[data-embedded="1"] body{height:100%;overflow:hidden;background:var(--bg)}
html[data-embedded="1"] body>header{display:none!important}
html[data-embedded="1"] main{width:100%;max-width:none;height:100dvh;margin:0;border:0;border-radius:0;box-shadow:none;background:var(--bg);grid-template-columns:minmax(0,1fr)}
html[data-embedded="1"] aside{display:none}
html[data-embedded="1"] aside.embedded-open{display:flex;position:fixed;top:0;left:0;bottom:0;width:min(304px,86vw);z-index:42;border-right:1px solid var(--line-strong);box-shadow:var(--exo-shadow-lg)}
.embedded-scrim{display:none;position:fixed;inset:0;background:var(--exo-bg-scrim,rgba(28,27,24,.28));z-index:40}
html[data-embedded="1"] .embedded-scrim.open{display:block}
.embedded-only{display:none}
html[data-embedded="1"] .embedded-only{display:inline-flex;align-items:center;gap:5px;white-space:nowrap}
*{box-sizing:border-box}[hidden]{display:none!important}
body{margin:0;background:var(--bg);color:var(--ink);font:14px/1.6 var(--exo-font-sans,"Microsoft YaHei UI","Segoe UI",system-ui,sans-serif);overflow-wrap:anywhere}
body,button,input,select,textarea,section,article,div,form,header,aside,nav{min-width:0}
button,input,select,textarea{font:inherit;color:inherit;background:var(--paper);border:1px solid var(--line);border-radius:9px;padding:6px 11px}
button,a,summary,input[type=checkbox]{cursor:pointer}
button:disabled,input:disabled{opacity:.52;cursor:default}
button:hover:not(:disabled),summary:hover,.nav-link:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
a,summary,.link{color:var(--main);text-underline-offset:4px}
button.link{background:none;border:0;padding:3px 7px;border-radius:6px}
:focus-visible{outline:2.5px solid var(--main);outline-offset:2px}
h1,h2,h3,h4,p{margin:0}
h1{font-size:19px;font-weight:700;letter-spacing:-.01em}
h2{font-size:17.5px;font-weight:700}
h3{font-size:13px;font-weight:700;color:var(--muted);letter-spacing:.02em}
small,.small{font-size:12.5px;color:var(--muted)}
.sub{color:var(--muted)}
.flex{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.spread{justify-content:space-between}
.grow{flex:1}
.mono{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:12px}

/* Topbar */
body>header,main{width:min(1380px,96vw);margin:auto}
body>header{min-height:60px;padding:8px 0;gap:10px}
.emblem{background:var(--main);color:var(--btn);font-weight:750;border-radius:9px;padding:4px 9px;font-size:14px;flex-shrink:0}
.mode-tag{font-size:12px;color:var(--muted);padding:2px 8px;border-radius:999px;background:var(--soft);border:1px solid var(--line)}
.nav-link{display:inline-flex;align-items:center;text-decoration:none;color:var(--ink);background:var(--paper);border:1px solid var(--line);border-radius:9px;padding:6px 11px;font-size:13.5px;font-weight:500}
.nav-link[aria-disabled="true"]{opacity:.55}
#toggleSidebar{display:none}
#themeToggle{font-size:13px;color:var(--muted);padding:6px 10px}

/* Main two-pane shell */
main{height:calc(100dvh - 76px);display:grid;grid-template-columns:304px minmax(0,1fr);border:1px solid var(--line);border-radius:16px;background:var(--paper);box-shadow:var(--shadow);overflow:hidden}
aside{border-right:1px solid var(--line);background:var(--side);display:flex;flex-direction:column;min-height:0}
.side-top{padding:12px 12px 8px;border-bottom:1px solid var(--line);display:grid;gap:8px;flex-shrink:0}
#filter{width:100%;padding:7px 10px;background:var(--paper);font-size:13.5px}
#switch{display:none;width:100%;font-size:13.5px}
.side-scroll{flex:1;overflow:auto;padding:10px 10px 14px;display:flex;flex-direction:column;gap:14px;scrollbar-width:thin;overscroll-behavior:contain}
.side-section{display:grid;gap:6px}
.side-head{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 6px}
.side-head span{font-size:11.5px;color:var(--muted)}
.side-action-btn{padding:2px 8px;font-size:12px;border-radius:999px;background:var(--pale);color:var(--main);border-color:var(--line-strong);font-weight:600;white-space:nowrap}
.side-action-btn:hover:not(:disabled){background:var(--main);color:var(--btn)}
.danger-btn{color:var(--warn);border-color:var(--line-strong);background:var(--paper)}
.danger-btn:hover:not(:disabled){background:var(--warm);color:var(--warn);border-color:var(--warn)}
.muted-btn.is-muted{background:var(--warm);color:var(--warn);border-color:transparent;font-weight:600}
article.msg.system-msg{justify-content:center;padding:8px 0;border-bottom:0}
.system-pill{font-size:12px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:999px;padding:3px 12px;max-width:92%;text-align:center}
details.process-fold{margin:8px auto;padding:2px 0;max-width:100%}
details.process-fold>summary{display:inline-flex;align-items:center;gap:6px;font-size:12px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:999px;padding:3px 12px;list-style:none}
details.process-fold>summary::-webkit-details-marker{display:none}
details.process-fold>summary:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.process-fold-list{margin-top:6px;padding:8px 12px;border-radius:10px;background:var(--soft);border:1px solid var(--line);display:grid;gap:5px}
.process-fold-item{font-size:12px;color:var(--muted);line-height:1.5;display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.process-fold-who{font-weight:600;color:var(--ink)}
details.tech-detail{margin-top:6px}
details.tech-detail>summary{display:inline-flex;align-items:center;gap:6px;font-size:12.5px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:8px;padding:3px 10px;list-style:none}
details.tech-detail>summary::-webkit-details-marker{display:none}
details.tech-detail>summary:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.tech-detail-body{margin-top:6px;max-height:360px;overflow:auto}
.dialog-field{margin:6px 0 10px;display:grid;gap:5px}
.dialog-field label{font-size:12.5px;color:var(--muted);font-weight:600}
.dialog-field input[type=text]{width:100%;padding:8px 10px;font-size:14px}
.dialog-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.room-list{display:grid;gap:4px;align-content:start}

/* QQ-style room item */
.room-btn{width:100%;border:1px solid transparent;background:transparent;border-radius:11px;padding:9px 10px;text-align:left;display:grid;grid-template-columns:36px minmax(0,1fr);gap:10px;align-items:center}
.room-btn:hover:not(:disabled){background:var(--soft);border-color:var(--line);color:var(--ink)}
.room-btn[aria-current="true"]{background:var(--pale);border-color:var(--line-strong);color:var(--main)}
.room-icon{width:36px;height:36px;border-radius:11px;background:var(--soft);border:1px solid var(--line);color:var(--main);display:grid;place-items:center;font-weight:750;font-size:14px;flex-shrink:0}
.room-btn[aria-current="true"] .room-icon,.room-btn.is-all .room-icon{background:var(--main);color:var(--btn);border-color:var(--main)}
.room-meta{display:grid;gap:2px;min-width:0}
.room-line{display:flex;align-items:center;gap:6px;justify-content:space-between;min-width:0}
.room-name{flex:1 1 0;min-width:0;font-weight:650;font-size:13.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.room-preview{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.room-btn[aria-current="true"] .room-preview{color:var(--main);opacity:.88}
.room-badges{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;white-space:nowrap}
.badge{display:inline-flex;align-items:center;border-radius:999px;font-size:11px;line-height:1.3;padding:1px 7px;background:var(--soft);color:var(--muted);border:1px solid var(--line);white-space:nowrap;flex-shrink:0}
.badge.ok{background:var(--pale);color:var(--main);border-color:transparent}
.badge.warn{background:var(--warm);color:var(--warn);border-color:transparent;font-weight:650}

/* Host-grouped direct members */
.host-group{display:grid;gap:4px}
.host-head{display:flex;align-items:center;justify-content:space-between;padding:4px 6px 2px;font-size:12px;font-weight:650;color:var(--muted)}
.host-dot{width:8px;height:8px;border-radius:50%;display:inline-block;margin-right:6px;flex-shrink:0}
.host-ag .host-dot{background:var(--host-ag)}
.host-codex .host-dot{background:var(--host-codex)}
.host-api .host-dot{background:var(--host-api)}
.host-dsh .host-dot{background:var(--host-dsh)}
.host-mobile .host-dot{background:var(--host-mobile)}
.member-btn{width:100%;border:1px solid transparent;background:transparent;border-radius:10px;padding:7px 9px;text-align:left;display:grid;grid-template-columns:30px minmax(0,1fr);gap:9px;align-items:center}
.member-btn:hover:not(:disabled){background:var(--soft);border-color:var(--line);color:var(--ink)}
.member-btn[aria-current="true"]{background:var(--pale);border-color:var(--line-strong);color:var(--main)}
.m-avatar{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;font-weight:700;font-size:12px;flex-shrink:0;position:relative;background:var(--soft);color:var(--ink)}
.m-avatar.host-ag{background:var(--host-ag-bg);color:var(--host-ag)}
.m-avatar.host-codex{background:var(--host-codex-bg);color:var(--host-codex)}
.m-avatar.host-api{background:var(--host-api-bg);color:var(--host-api);box-shadow:inset 0 0 0 1px var(--host-api-ring)}
.m-avatar.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.m-avatar.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.direct-avatar-btn{width:36px;height:36px;border-radius:11px;border:1px solid var(--line);padding:0;font-size:13.5px;transition:opacity .15s,border-color .15s,transform .12s}
.direct-avatar-btn:hover:not(:disabled){border-color:var(--main);transform:scale(1.03)}
.m-avatar.is-muted,.avatar-btn.is-muted{opacity:.58;filter:saturate(.45);border:1.5px dashed var(--warn)}
.avatar-mute-tag{position:absolute;right:-4px;bottom:-4px;min-width:15px;height:15px;padding:0 3px;border-radius:999px;background:var(--warn);color:var(--btn);font-size:9.5px;font-weight:700;line-height:15px;text-align:center;border:1.5px solid var(--paper);pointer-events:none}
.avatar-btn{position:relative}
.status-dot{width:8px;height:8px;border-radius:50%;position:absolute;right:-2px;bottom:-2px;border:1.5px solid var(--paper);background:var(--line-strong)}
.status-dot.on{background:var(--main)}
.side-foot{padding:8px 12px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);flex-shrink:0}

/* Right stage: Chat view & Direct view */
.stage{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--bg)}
.chat,.direct{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden}
.heading{position:relative;z-index:20;border-bottom:1px solid var(--line);padding:6px 14px;min-height:44px;background:var(--paper);flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap}
.heading-main{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}
.heading-main h2{font-size:15.5px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.header-count-pill{display:inline-flex;align-items:center;border-radius:999px;font-size:11.5px;line-height:1.3;padding:2px 8px;background:var(--soft);color:var(--muted);border:1px solid var(--line);white-space:nowrap;flex-shrink:0;cursor:pointer;max-width:220px;overflow:hidden;text-overflow:ellipsis}
.header-count-pill:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.heading-actions{display:flex;align-items:center;gap:6px;flex-shrink:0;flex-wrap:nowrap}
.compact-btn{padding:4px 10px;font-size:12.5px;line-height:1.35;border-radius:8px;white-space:nowrap;flex-shrink:0}
.invite-btn{border-color:var(--line-strong);color:var(--main);background:var(--pale);font-weight:600}
.invite-btn:hover:not(:disabled){background:var(--main);color:var(--btn)}
.api-obs-room-btn{border-color:var(--host-api-ring);color:var(--host-api);background:var(--host-api-bg);font-weight:600}
.api-obs-room-btn:hover:not(:disabled){background:var(--host-api);color:var(--btn);border-color:var(--host-api)}
.ui-update-btn{border-color:var(--warn);color:var(--warn);background:var(--warm);font-weight:600}
.ui-update-btn:hover:not(:disabled){background:var(--warn);color:var(--btn);border-color:var(--warn)}
.live-reply-more{margin-top:2px}
.live-reply-more>summary{font-size:12px;color:var(--muted);padding:3px 7px;border-radius:7px;display:inline-flex;align-items:center;gap:5px;list-style:none}
.live-reply-more>summary::-webkit-details-marker{display:none}
.live-reply-more>summary:hover{background:var(--soft);color:var(--main)}
.live-reply-more-list{display:grid;gap:4px;margin-top:4px}
.menu-wrap{position:relative;display:inline-flex;align-items:center}
.popover-menu{position:absolute;min-width:176px;background:var(--paper);border:1px solid var(--line-strong);border-radius:11px;box-shadow:var(--exo-shadow-lg,var(--shadow));padding:5px;display:grid;gap:2px;z-index:45}
.header-menu{top:calc(100% + 6px);right:0}
.menu-item{width:100%;text-align:left;border:0;background:transparent;border-radius:7px;padding:7px 10px;font-size:13px;color:var(--ink);display:flex;align-items:center;justify-content:space-between;gap:8px;white-space:nowrap}
.menu-item:hover:not(:disabled){background:var(--pale);color:var(--main);border-color:transparent}
.menu-item.danger-btn{color:var(--warn);border-top:1px solid var(--line);margin-top:3px;padding-top:8px;border-radius:0 0 7px 7px}
.menu-item.danger-btn:hover:not(:disabled){background:var(--warm);color:var(--warn)}
.menu-meta{padding:4px 10px 3px;border-top:1px solid var(--line);margin-top:2px;font-size:11.5px;color:var(--muted);white-space:nowrap}
#notice{font-size:13px;padding:7px 16px;color:var(--warn);background:var(--warm);border-bottom:1px solid var(--line);flex-shrink:0;display:flex;align-items:center;gap:10px;flex-wrap:wrap}
#notice:empty{display:none}
.notice-action-btn{padding:2px 10px;font-size:12px;border-radius:999px;background:var(--paper);color:var(--main);border:1px solid var(--line-strong);font-weight:600;white-space:nowrap}
.notice-action-btn:hover:not(:disabled){background:var(--main);color:var(--btn);border-color:var(--main)}
.exclude-btn.is-active,.quick-mute-btn.is-active{background:var(--warm);color:var(--warn);border-color:var(--warn);font-weight:600}
.quick-mute-btn{display:none}
.exclude-popup{position:absolute;left:14px;bottom:calc(100% + 4px);width:min(320px,calc(100% - 28px));max-height:260px;overflow-y:auto;background:var(--paper);border:1px solid var(--line-strong);border-radius:11px;box-shadow:var(--exo-shadow-lg,var(--shadow));padding:6px;display:grid;gap:3px;z-index:48;scrollbar-width:thin}
.exclude-popup.from-header{position:fixed;left:auto;right:10px;top:48px;bottom:auto;width:min(310px,calc(100vw - 20px));z-index:115}
.exclude-popup-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:2px 6px 5px;border-bottom:1px solid var(--line);font-size:11.5px;color:var(--muted)}
.exclude-row{display:flex;align-items:center;gap:8px;padding:5px 7px;border-radius:8px;font-size:12.5px;color:var(--ink);cursor:pointer}
.exclude-row:hover{background:var(--pale)}
.exclude-row.is-muted-row{opacity:.78}
.exclude-row input[type=checkbox]{width:15px;height:15px;accent-color:var(--warn);flex-shrink:0}
.exclude-mute-toggle{padding:1px 7px;font-size:11px;border-radius:999px;background:var(--soft);color:var(--muted);border:1px solid var(--line);white-space:nowrap;flex-shrink:0}
.exclude-mute-toggle.is-muted{background:var(--warm);color:var(--warn);border-color:transparent;font-weight:600}
.avatar-ctx-menu{position:fixed;margin:0;inset:auto;right:auto;bottom:auto;min-width:196px;max-width:250px;z-index:2147483000;padding:5px}
.avatar-ctx-menu:popover-open{display:grid}
.avatar-ctx-head{padding:5px 10px 6px;border-bottom:1px solid var(--line);margin-bottom:3px;display:flex;align-items:center;justify-content:space-between;gap:6px;font-size:12px;color:var(--muted)}
.avatar-ctx-head strong{color:var(--ink);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.member-row-avatar{width:30px;height:30px;border-radius:9px;border:1px solid transparent;padding:0;flex-shrink:0;display:grid;place-items:center;font-weight:700;font-size:12px;position:relative;background:var(--soft);color:var(--ink)}
.direct-hint-note{font-size:12px;color:var(--muted);padding:6px 10px;border-radius:8px;background:var(--paper);border:1px dashed var(--line-strong)}
.member-tech-loc{margin-top:2px}
.member-tech-loc>summary{font-size:11.5px;padding:2px 8px;border-radius:999px}
.member-tech-grid{margin-top:6px;padding:8px 10px;border-radius:8px;background:var(--paper);border:1px solid var(--line);display:grid;gap:6px;font-size:12px}
.member-tech-row{display:flex;align-items:baseline;justify-content:space-between;gap:8px;flex-wrap:wrap}
.member-tech-row span:first-child{color:var(--muted);flex-shrink:0}
.member-tech-row code{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:11.5px;color:var(--ink);word-break:break-all}
.catchup-bar{padding:10px 18px;background:var(--pale);border-bottom:1px solid var(--line-strong);display:grid;gap:6px;flex-shrink:0}
.catchup-item{display:flex;align-items:baseline;gap:8px;width:100%;text-align:left;padding:6px 10px;border-radius:8px;background:var(--paper);border:1px solid var(--line);font-size:13px}
.catchup-item:hover:not(:disabled){border-color:var(--main);background:var(--soft)}
article.msg.needs-human{border-left:3.5px solid var(--warn);padding-left:12px;background:var(--warm);border-radius:0 10px 10px 0;margin:6px 0}
article.msg.flash-highlight{background:var(--pale);border-radius:10px;padding-inline:10px;transition:background .6s ease}
.feed-wrap{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;overflow:hidden;background:var(--bg)}
#feed{overflow-y:auto;overflow-x:hidden;overflow-anchor:none;flex:1 1 auto;min-height:0;padding:14px 20px 18px;scrollbar-width:thin;overscroll-behavior:contain;background:var(--bg)}
.new-msg-pill{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:26;border-radius:999px;background:var(--main);color:var(--btn);border:0;padding:6px 15px;font-size:12.5px;font-weight:600;box-shadow:var(--exo-shadow-md,var(--shadow));white-space:nowrap;display:inline-flex;align-items:center;gap:5px}
.new-msg-pill:hover:not(:disabled){opacity:.94;background:var(--main);color:var(--btn);border-color:transparent}
details.fulltext-fold{margin-top:4px}
details.fulltext-fold>summary{display:inline-flex;align-items:center;gap:5px;font-size:12.5px;font-weight:600;color:var(--main);background:var(--pale);border:1px solid var(--line-strong);border-radius:999px;padding:2px 11px;list-style:none}
details.fulltext-fold>summary::-webkit-details-marker{display:none}
details.fulltext-fold>summary:hover{background:var(--main);color:var(--btn);border-color:var(--main)}
details.fulltext-fold[open]>summary{background:var(--soft);color:var(--muted);border-color:var(--line)}
details.fulltext-fold[open]>summary:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
#thoughtPanel #thPlan[data-auto-dispatch="1"]{display:none!important}
#earlier{margin:2px auto 12px;display:block}
#empty{text-align:center;padding:8vh 12px;display:grid;gap:10px;justify-items:center}
#empty:empty{display:none}

/* Message cards */
article.msg{display:flex;gap:12px;padding:14px 0 16px;border-bottom:1px solid var(--line)}
article.msg:first-child{padding-top:6px}
article.msg:last-child{border-bottom:0}
.avatar-btn{width:36px;height:36px;padding:0;border-radius:11px;border:1px solid transparent;flex-shrink:0;display:grid;place-items:center;font-weight:750;font-size:13.5px;background:var(--pale);color:var(--main)}
.avatar-btn.host-ag{background:var(--host-ag-bg);color:var(--host-ag)}
.avatar-btn.host-codex{background:var(--host-codex-bg);color:var(--host-codex)}
.avatar-btn.host-api{background:var(--host-api-bg);color:var(--host-api);box-shadow:inset 0 0 0 1px var(--host-api-ring)}
.avatar-btn.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.avatar-btn.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.mine .avatar-btn{background:var(--main);color:var(--btn)}
.mine.is-self-anon .avatar-btn{background:var(--soft);color:var(--ink);border-color:var(--line-strong)}
.msg-author{background:none;border:0;padding:0;font-weight:700;font-size:14px;color:var(--ink)}
.msg-author:hover:not(:disabled){background:none;text-decoration:underline;color:var(--main)}
.self-anon-tag{font-size:11.5px;color:var(--muted);opacity:.72;font-weight:400;white-space:nowrap}
.host-pill{font-size:11px;padding:1px 6px;border-radius:6px;font-weight:600;background:var(--soft);color:var(--muted)}
.host-pill.host-ag{background:var(--host-ag-bg);color:var(--host-ag)}
.host-pill.host-codex{background:var(--host-codex-bg);color:var(--host-codex)}
.host-pill.host-api{background:var(--host-api-bg);color:var(--host-api)}
.host-pill.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.host-pill.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.title{font-weight:650;margin-top:5px;font-size:14px}
.body{font-size:14.5px;white-space:pre-wrap;line-height:1.72;margin:6px 0 8px}
.body.rt-body{white-space:normal;word-break:break-word}
.mine .body{padding:9px 13px;border-radius:6px 13px 13px 13px;background:var(--pale);display:table;max-width:100%}
.mine .body.rt-body{display:inline-block;max-width:100%}
.rt-p{margin:0 0 7px;line-height:1.72}
.rt-p:last-child{margin-bottom:0}
.rt-h{margin:10px 0 6px;line-height:1.38;font-weight:720;color:var(--ink)}
.rt-h:first-child{margin-top:0}
.rt-h1{font-size:18px;padding-bottom:4px;border-bottom:1px solid var(--line)}
.rt-h2{font-size:16.5px;padding-bottom:3px;border-bottom:1px solid var(--line)}
.rt-h3{font-size:15.5px}
.rt-h4{font-size:14.5px}
.rt-h5,.rt-h6{font-size:13.5px;color:var(--muted)}
.rt-hr{border:0;border-top:1px solid var(--line-strong);margin:10px 0}
.rt-inline-code{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:.88em;padding:1px 5px;border-radius:5px;background:var(--soft);border:1px solid var(--line);color:var(--ink);word-break:break-word}
.mine .rt-inline-code{background:var(--paper)}
.rt-code-block{margin:8px 0;border:1px solid var(--line);border-radius:10px;background:var(--paper);overflow:hidden;max-width:100%}
.rt-code-block:last-child{margin-bottom:0}
.rt-code-head{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 10px;background:var(--soft);border-bottom:1px solid var(--line);font-size:11.5px;color:var(--muted)}
.rt-code-lang{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-weight:600;text-transform:lowercase}
.rt-code-copy{padding:1px 8px;font-size:11px;border-radius:6px;border:1px solid var(--line);background:var(--paper);color:var(--muted)}
.rt-code-copy:hover:not(:disabled){color:var(--main);border-color:var(--main);background:var(--pale)}
.rt-code-pre{margin:0;padding:10px 12px;overflow-x:auto;font:12.5px/1.58 ui-monospace,"Cascadia Mono",Consolas,monospace;color:var(--ink);white-space:pre;tab-size:2}
.rt-quote{margin:8px 0;padding:6px 12px;border-left:3px solid var(--line-strong);background:var(--soft);border-radius:0 8px 8px 0;color:var(--muted)}
.rt-quote:last-child{margin-bottom:0}
.rt-alert{margin:8px 0;padding:8px 12px;border-radius:9px;border:1px solid var(--line);border-left-width:3.5px;background:var(--soft);display:grid;gap:4px}
.rt-alert:last-child{margin-bottom:0}
.rt-alert-title{font-size:12px;font-weight:720;letter-spacing:.02em}
.rt-alert-note{border-left-color:var(--main);background:var(--pale)}
.rt-alert-note .rt-alert-title{color:var(--main)}
.rt-alert-tip{border-left-color:var(--host-codex);background:var(--host-codex-bg)}
.rt-alert-tip .rt-alert-title{color:var(--host-codex)}
.rt-alert-important{border-left-color:var(--host-ag);background:var(--host-ag-bg)}
.rt-alert-important .rt-alert-title{color:var(--host-ag)}
.rt-alert-warning{border-left-color:var(--warn);background:var(--warm)}
.rt-alert-warning .rt-alert-title{color:var(--warn)}
.rt-alert-caution{border-left-color:var(--danger,#b83a2d);background:var(--warm)}
.rt-alert-caution .rt-alert-title{color:var(--danger,#b83a2d)}
.rt-list{margin:6px 0 8px;padding-left:20px;display:grid;gap:3px}
.rt-list:last-child{margin-bottom:0}
.rt-list .rt-list{margin:4px 0 2px}
.rt-task-list{list-style:none;padding-left:4px}
.rt-task-item{display:flex;align-items:flex-start;gap:7px}
.rt-task-body{min-width:0;flex:1 1 auto}
.rt-task-item.is-done>.rt-task-body{color:var(--muted)}
.rt-check{width:14px;height:14px;margin-top:4px;border-radius:4px;border:1.5px solid var(--line-strong);background:var(--paper);flex-shrink:0;position:relative;display:inline-block}
.rt-check.is-done{background:var(--main);border-color:var(--main)}
.rt-check.is-done::after{content:"";position:absolute;left:3.5px;top:1px;width:4px;height:7.5px;border:solid var(--btn);border-width:0 1.8px 1.8px 0;transform:rotate(42deg)}
.rt-table-wrap{margin:8px 0;overflow-x:auto;border:1px solid var(--line);border-radius:9px;background:var(--paper);max-width:100%}
.rt-table-wrap:last-child{margin-bottom:0}
.rt-table{width:100%;border-collapse:collapse;font-size:13.2px;line-height:1.55}
.rt-table th,.rt-table td{padding:6px 10px;border-bottom:1px solid var(--line);border-right:1px solid var(--line);vertical-align:top;text-align:left}
.rt-table th:last-child,.rt-table td:last-child{border-right:0}
.rt-table tr:last-child td{border-bottom:0}
.rt-table thead th{background:var(--soft);font-weight:680;color:var(--ink);white-space:nowrap}
.rt-link{color:var(--main);text-decoration:underline;text-underline-offset:2px}
.rt-link:hover{opacity:.82}
.rt-file-ref{display:inline-flex;align-items:center;padding:0 6px;border-radius:5px;background:var(--soft);border:1px solid var(--line);font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:.86em;color:var(--main)}
.rt-img-ref{display:inline-flex;align-items:center;padding:0 6px;border-radius:5px;background:var(--soft);border:1px solid var(--line);font-size:.86em;color:var(--muted)}
.rt-abbr{border-bottom:1px dashed var(--main);cursor:help;padding-bottom:1px;color:inherit}
.rt-mark{background:var(--warm);color:var(--ink);padding:0 3px;border-radius:4px}
.rt-math-block{margin:8px 0;padding:10px 14px;border-radius:10px;border:1px solid var(--line);background:var(--soft);text-align:center;overflow-x:auto;font-family:"Cambria Math","STIX Two Math","Times New Roman",Georgia,serif;font-size:15.5px;line-height:1.65;color:var(--ink);display:grid;gap:6px;justify-items:center}
.mine .rt-math-block{background:var(--paper)}
.rt-math-block:last-child{margin-bottom:0}
.rt-math-line{display:inline-flex;align-items:center;flex-wrap:wrap;justify-content:center;gap:2px}
.rt-math-inline{font-family:"Cambria Math","STIX Two Math","Times New Roman",Georgia,serif;font-size:1.03em;padding:0 1px;color:var(--ink)}
.rt-frac{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 .2em;line-height:1.18;font-size:.94em}
.rt-frac.is-inline{font-size:.86em;margin:0 .14em}
.rt-frac-num{display:block;padding:0 4px 2px;border-bottom:1px solid currentColor;text-align:center}
.rt-frac-den{display:block;padding:2px 4px 0;text-align:center}
.rt-sqrt{display:inline-flex;align-items:baseline}
.rt-sqrt-rad{font-size:1.08em;line-height:1;margin-right:1px}
.rt-sqrt-body{border-top:1px solid currentColor;padding:0 2px;line-height:1.25}
.rt-math-rm{font-family:system-ui,-apple-system,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;font-style:normal;font-size:.93em}
.rt-math-bf{font-weight:720}
.rt-math-it{font-style:italic}
.rt-math-tt{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;font-size:.9em}
.rt-math-overline{text-decoration:overline}
.rt-math-box{border:1px solid currentColor;padding:1px 5px;border-radius:4px;display:inline-block}
.rt-math-cancel{text-decoration:line-through}
.rt-cases{display:inline-flex;align-items:center;gap:5px;vertical-align:middle}
.rt-cases-brace{font-size:2.1em;line-height:1;font-weight:300;transform:scaleY(1.1)}
.rt-cases-rows{display:grid;gap:3px;text-align:left}
.rt-arrow-stack{display:inline-flex;flex-direction:column;align-items:center;vertical-align:middle;margin:0 4px;line-height:1.05}
.rt-arrow-top,.rt-arrow-bot{font-size:.72em;color:var(--muted);padding:0 3px}
.rt-arrow-mid{font-size:1.05em;line-height:.95}
.rt-math-block sub,.rt-math-block sup,.rt-math-inline sub,.rt-math-inline sup,.rt-body sub,.rt-body sup{font-size:.74em;line-height:0;position:relative;vertical-align:baseline}
.rt-body sup{top:-.44em}
.rt-body sub{bottom:-.22em}
.quote-box{display:flex;align-items:center;gap:8px;padding:5px 10px;border-left:3px solid var(--line-strong);background:var(--soft);border-radius:0 7px 7px 0;margin-top:6px;font-size:12.5px;color:var(--muted)}
.quote-thumb{width:28px;height:28px;border-radius:5px;object-fit:cover;flex-shrink:0;border:1px solid var(--line);background:var(--paper)}
.quote-text{min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis}
.quote-box button{white-space:nowrap;flex-shrink:0}
.detail{padding:7px 11px;border-left:3px solid var(--line);margin-top:7px;font-size:13px;white-space:pre-wrap;background:var(--soft);border-radius:0 8px 8px 0}

/* Message attachments */
.msg-attachments{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px;align-items:flex-start}
.msg-img-card{display:inline-grid;gap:4px;border:1px solid var(--line);border-radius:11px;padding:5px;background:var(--paper);max-width:min(360px,100%);color:var(--ink)}
.msg-img-card:hover{border-color:var(--main);background:var(--soft)}
.msg-img-link{display:block;text-decoration:none;border:0;border-radius:8px;padding:0;background:transparent;width:100%;text-align:left;color:var(--ink)}
.msg-img-link:hover:not(:disabled){background:transparent;color:var(--ink)}
.msg-img-preview{display:block;max-height:220px;max-width:100%;border-radius:8px;object-fit:contain;background:var(--soft)}
.msg-img-meta{display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 2px;min-width:0}
.msg-img-info{display:inline-flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto}
.msg-img-cap{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:190px}
.msg-img-size{font-size:11px;color:var(--muted);opacity:.85;white-space:nowrap;flex-shrink:0}
.msg-img-thought{padding:1px 7px;font-size:11px;line-height:1.45;border-radius:999px;border:1px solid var(--line-strong);background:var(--pale);color:var(--main);font-weight:600;white-space:nowrap;flex-shrink:0}
.msg-img-thought:hover:not(:disabled){background:var(--main);color:var(--btn);border-color:var(--main)}
.msg-head-actions{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;flex-wrap:wrap;justify-content:flex-end}
.msg-head-actions .ask-thought{color:var(--main);font-weight:600}
.msg-file-chip{display:inline-flex;align-items:center;gap:7px;padding:6px 10px;border-radius:9px;border:1px solid var(--line);background:var(--soft);color:var(--ink);font-size:12.5px;text-decoration:none;max-width:100%;text-align:left}
.msg-file-chip:hover:not(:disabled){background:var(--pale);border-color:var(--main);color:var(--main)}
.msg-file-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:260px}
.msg-file-hint{font-size:11px;color:var(--main);opacity:.85;white-space:nowrap;flex-shrink:0}
.msg-file-ext{font-size:10.5px;font-weight:700;padding:1px 6px;border-radius:5px;background:var(--paper);border:1px solid var(--line);color:var(--main);text-transform:uppercase;flex-shrink:0}

/* Full-window drag-and-drop overlay */
.room-drop-overlay{position:fixed;inset:0;z-index:95;display:grid;place-items:center;padding:24px;background:var(--exo-bg-scrim,rgba(28,27,24,.30));backdrop-filter:blur(4px);pointer-events:none}
.room-drop-card{border:2px dashed var(--main);background:var(--paper);color:var(--ink);border-radius:18px;padding:26px 32px;box-shadow:var(--exo-shadow-lg,var(--shadow));text-align:center;display:grid;gap:10px;justify-items:center;max-width:min(460px,92vw)}
.room-drop-icon{width:46px;height:46px;border-radius:14px;background:var(--pale);color:var(--main);display:grid;place-items:center}
.room-drop-title{font-size:16px;font-weight:700;color:var(--ink)}
.room-drop-sub{font-size:12.5px;color:var(--muted);line-height:1.55}

/* In-place attachment viewer modal */
dialog#attachmentViewerDialog{width:min(940px,95vw);max-height:92dvh;padding:0;overflow:hidden;border-radius:16px;border:1px solid var(--line-strong);background:var(--paper);color:var(--ink);box-shadow:var(--exo-shadow-lg,var(--shadow))}
.att-viewer-shell{display:flex;flex-direction:column;max-height:92dvh;min-height:min(320px,70dvh)}
.att-viewer-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 16px;border-bottom:1px solid var(--line);background:var(--paper);flex-shrink:0}
.att-viewer-title-wrap{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}
.att-viewer-title-box{display:grid;gap:1px;min-width:0}
.att-viewer-title-box h3{font-size:14.5px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.att-viewer-meta{font-size:12px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.att-viewer-body{flex:1 1 auto;min-height:220px;overflow:auto;background:var(--bg);padding:16px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px}
.att-viewer-body.is-zoomed-wrap{align-items:flex-start;justify-content:flex-start}
.att-viewer-body.is-doc-wrap{align-items:stretch;justify-content:flex-start}
.att-viewer-stage{position:relative;display:inline-block;max-width:100%;user-select:none;line-height:0}
.att-viewer-stage.is-selecting{cursor:crosshair}
.att-viewer-stage.is-selecting .att-viewer-img{cursor:crosshair;pointer-events:none}
.att-region-rect{position:absolute;border:2px solid var(--main);background:var(--pale);border-radius:4px;pointer-events:none;box-shadow:0 0 0 1px var(--paper)}
.att-region-pill{position:absolute;left:4px;top:4px;font-size:11px;line-height:1.3;padding:1px 6px;border-radius:999px;background:var(--main);color:var(--btn);white-space:nowrap;pointer-events:none}
.att-viewer-btn.is-active{background:var(--pale);color:var(--main);border-color:var(--main);font-weight:600}
.thread-filter-bar{padding:7px 16px;background:var(--pale);border-bottom:1px solid var(--line-strong);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;flex-shrink:0}
.thread-filter-meta{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 200px;font-size:12.5px;color:var(--main)}
.thread-filter-meta strong{white-space:nowrap}
.thread-filter-title{color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.thread-filter-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;flex-shrink:0}
.thread-pick-btn{padding:2px 9px;font-size:11.5px;border-radius:999px;background:var(--paper);color:var(--main);border:1px solid var(--line-strong);font-weight:600;white-space:nowrap}
.thread-pick-btn:hover:not(:disabled){background:var(--main);color:var(--btn);border-color:var(--main)}
.msg-provenance-row{display:flex;align-items:flex-start;gap:8px;flex-wrap:wrap;margin-top:5px}
details.provenance-fold{max-width:100%}
details.provenance-fold>summary{display:inline-flex;align-items:center;gap:5px;font-size:11.5px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:999px;padding:1px 9px;list-style:none}
details.provenance-fold>summary::-webkit-details-marker{display:none}
details.provenance-fold>summary:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.provenance-card-list{margin-top:6px;padding:8px 11px;border-radius:9px;background:var(--soft);border:1px solid var(--line);display:grid;gap:8px;font-size:12.5px}
.provenance-anchor-box{display:grid;gap:5px;padding-bottom:7px;border-bottom:1px solid var(--line)}
.provenance-anchor-box:last-child{padding-bottom:0;border-bottom:0}
.provenance-quote{padding:4px 8px;border-left:2.5px solid var(--line-strong);background:var(--paper);border-radius:0 6px 6px 0;font-size:12px;color:var(--muted);white-space:pre-wrap}
.provenance-note-row{display:grid;gap:2px;padding:5px 8px;border-radius:7px;background:var(--paper);border:1px solid var(--line);font-size:12px}
.provenance-note-row.is-correction{border-left:3px solid var(--main)}
.provenance-note-row.is-dispute{border-left:3px solid var(--warn)}
.provenance-note-row.is-req{border-left:3px solid var(--host-ag)}
.stale-cite-badge{display:inline-flex;align-items:center;gap:4px;padding:1px 8px;border-radius:999px;font-size:11.5px;font-weight:600;background:var(--warm);color:var(--warn);border:1px solid var(--line-strong);white-space:nowrap}
.stale-cite-badge:hover:not(:disabled){background:var(--warn);color:var(--btn);border-color:var(--warn)}
.dialog-field select,.dialog-field textarea{width:100%;padding:7px 9px;font-size:13.5px}
.dialog-field textarea{min-height:74px;height:auto;resize:vertical;margin:0}
.att-viewer-img{display:block;max-width:100%;max-height:66dvh;border-radius:10px;object-fit:contain;background:var(--paper);border:1px solid var(--line);box-shadow:var(--shadow);cursor:zoom-in}
.att-viewer-img.is-zoomed{max-width:none;max-height:none;cursor:zoom-out}
.att-viewer-trunc-note{padding:7px 11px;border-radius:9px;background:var(--warm);color:var(--warn);font-size:12.5px;line-height:1.5;border:1px solid var(--line)}
.att-viewer-code{margin:0;padding:14px 16px;border-radius:11px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font:12.5px/1.62 ui-monospace,"Cascadia Mono",Consolas,monospace;white-space:pre;overflow:auto;max-height:66dvh;tab-size:2;width:100%}
.att-viewer-code.is-wrap{white-space:pre-wrap;word-break:break-word}
.att-viewer-pdf{width:100%;height:min(70dvh,680px);border:1px solid var(--line);border-radius:10px;background:var(--paper)}
.att-viewer-file-card{display:grid;gap:10px;justify-items:center;text-align:center;padding:24px 20px;border-radius:14px;background:var(--paper);border:1px solid var(--line);max-width:min(520px,100%);width:100%}
.att-viewer-big-ext{font-size:15px;font-weight:750;padding:8px 16px;border-radius:11px;background:var(--pale);color:var(--main);border:1px solid var(--line-strong);text-transform:uppercase}
.att-viewer-path-box{width:100%;padding:8px 10px;border-radius:8px;background:var(--soft);border:1px solid var(--line);font:12px/1.45 ui-monospace,"Cascadia Mono",Consolas,monospace;color:var(--muted);word-break:break-all;text-align:left}
.att-viewer-foot{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 16px;border-top:1px solid var(--line);background:var(--paper);flex-shrink:0}
.att-viewer-status{font-size:12px;color:var(--muted);min-width:0;flex:1 1 160px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.att-viewer-actions{display:flex;align-items:center;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.att-viewer-btn{display:inline-flex;align-items:center;justify-content:center;gap:5px;padding:5px 11px;border-radius:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);font-size:12.5px;text-decoration:none;white-space:nowrap}
.att-viewer-btn:hover:not(:disabled){background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.att-viewer-btn.primary{background:var(--main);color:var(--btn);border-color:var(--main);font-weight:600}
.att-viewer-btn.primary:hover:not(:disabled){opacity:.92;background:var(--main);color:var(--btn)}

/* Compact read-receipt summary line (read allowed without reply) */
.msg-footer{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-top:4px;min-height:24px}
.msg-footer-main{flex:1 1 auto;min-width:0}
.quiet-meta{font-size:12px;color:var(--muted);line-height:1.5;display:inline-block;padding:2px 0}
.msg-quiet-actions{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;opacity:.52;transition:opacity .15s}
article.msg:hover .msg-quiet-actions,article.msg:focus-within .msg-quiet-actions{opacity:1}
.msg-quiet-actions .link{font-size:12px;color:var(--muted);padding:2px 6px}
.msg-quiet-actions .link:hover:not(:disabled){color:var(--main)}
@media(max-width:520px){.msg-head-actions .ask-thought{min-height:28px}.msg-footer{flex-wrap:wrap;gap:2px}.msg-footer .msg-footer-main{flex-basis:100%}.msg-quiet-actions{opacity:1;margin-left:auto;flex-wrap:wrap;max-width:100%}}
.chip{display:inline-flex;align-items:center;gap:4px;border-radius:7px;font-size:12px;line-height:1.35;padding:2px 7px;color:var(--main);background:var(--pale);border:1px solid transparent}
.chip.replied{background:var(--main);color:var(--btn)}
.chip.read-only{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.chip.pending{background:var(--warm);color:var(--warn)}
.chip.neutral{background:var(--soft);color:var(--muted);border-color:var(--line)}
details.receipt-details{margin-top:0}
details.receipt-details>summary{font-size:12px;color:var(--muted);display:inline-flex;align-items:center;gap:6px;padding:2px 6px;margin-left:-6px;border-radius:6px;list-style:none}
details.receipt-details>summary::-webkit-details-marker{display:none}
details.receipt-details>summary:hover{background:var(--soft);color:var(--main)}
.summary-read{font-size:12px;color:var(--muted);font-weight:500}
.summary-read.is-read{color:var(--main)}
.summary-read.pending{color:var(--warn)}
.summary-expand-hint{font-size:11.5px;color:var(--muted);opacity:.85}
.receipt-item{padding:8px 11px;border:1px solid var(--line);border-left:3px solid var(--main);border-radius:8px;margin-top:6px;background:var(--soft);font-size:13px;display:grid;gap:4px}
.receipt-item.is-pending{border-left-color:var(--warn)}
.receipt-item .receipt-body{white-space:pre-wrap;color:var(--ink)}
.live-reply-strip{margin-top:6px;display:grid;gap:4px}
.live-reply-item{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:5px 9px;border-radius:8px;background:var(--soft);border:1px solid var(--line);border-left:3px solid var(--main);font-size:12px;line-height:1.45;color:var(--ink)}
.live-reply-item.is-working{background:var(--pale);border-color:var(--line-strong);border-left-color:var(--main)}
.live-reply-item.is-waiting{background:var(--warm);border-color:transparent;border-left-color:var(--warn)}
.live-reply-item.is-idle{background:var(--soft);border-left-color:var(--line-strong);color:var(--muted)}
.live-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0;background:var(--line-strong)}
.live-dot.working{background:var(--main);box-shadow:0 0 0 3px var(--pale);animation:livePulse 1.8s ease-in-out infinite}
.live-dot.waiting{background:var(--warn);box-shadow:0 0 0 3px var(--warm)}
.live-dot.idle{background:var(--line-strong)}
@keyframes livePulse{0%,100%{opacity:1;transform:scale(1)}50%{opacity:.45;transform:scale(.85)}}
.live-reply-who{font-weight:650;color:var(--ink)}
.live-reply-what{color:var(--ink);flex:1 1 160px;min-width:0}
.live-reply-eta{font-size:11.5px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.bg-receive-btn{padding:2px 9px;font-size:11.5px;border-radius:999px;background:var(--paper);color:var(--main);border:1px solid var(--line-strong);font-weight:600;white-space:nowrap}
.bg-receive-btn:hover:not(:disabled){background:var(--main);color:var(--btn);border-color:var(--main)}
.bg-receive-note{font-size:11.5px;color:var(--muted);white-space:nowrap}
.work-status-bar{padding:8px 18px;border-bottom:1px solid var(--line-strong);background:var(--pale);display:grid;gap:6px;flex-shrink:0}
.work-status-bar[hidden]{display:none}
.work-status-head{display:flex;align-items:center;gap:7px;font-size:12.5px;font-weight:650;color:var(--main)}
.work-status-list{display:grid;gap:4px}
.work-status-row{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:5px 9px;border-radius:8px;background:var(--paper);border:1px solid var(--line);font-size:12.5px;line-height:1.4;color:var(--ink)}
.work-status-row.is-long{border-left:3px solid var(--warn)}
.work-status-row.is-medium{border-left:3px solid var(--main)}
.work-scope-pill{font-size:11px;font-weight:650;padding:1px 6px;border-radius:999px;background:var(--pale);color:var(--main);white-space:nowrap}
.work-scope-pill.is-long{background:var(--warm);color:var(--warn)}
.work-decl-box{margin-top:7px;padding:6px 10px;border-radius:8px;border:1px solid var(--line-strong);border-left:3px solid var(--main);background:var(--pale);display:flex;align-items:center;gap:7px;flex-wrap:wrap;font-size:12.5px;line-height:1.45;color:var(--ink)}
.work-decl-box.is-long{border-left-color:var(--warn)}
.work-decl-box.is-done{background:var(--soft);border-color:var(--line);border-left-color:var(--line-strong);color:var(--muted)}

/* Compact draggable composer + floating @mention picker + attachments */
#composer{padding:0 14px 10px;border-top:1px solid var(--line);background:var(--paper);flex-shrink:0;position:relative;z-index:15;transition:background-color .15s,border-color .15s}
#composer.is-dragover{background:var(--pale);border-top-color:var(--main)}
.composer-resizer{height:8px;margin:0 -14px 4px;cursor:row-resize;display:grid;place-items:center;user-select:none}
.composer-resizer::after{content:"";width:40px;height:3px;border-radius:99px;background:var(--line-strong);opacity:.5;transition:opacity .15s,background-color .15s,width .15s}
.composer-resizer:hover::after,.composer-resizer.is-dragging::after{opacity:1;width:64px;background:var(--main)}
.reply-bar{margin:0 0 6px;border-left:3px solid var(--main);padding:3px 8px;background:var(--soft);border-radius:0 7px 7px 0;display:flex;align-items:center;gap:6px;min-height:26px}
.reply-bar.is-silent{border-left-color:var(--line-strong)}
#quote{font-size:12px;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0}
.reply-toggle-btn{padding:1px 8px;font-size:11.5px;border-radius:999px;background:var(--paper);color:var(--main);border:1px solid var(--line-strong);white-space:nowrap;flex-shrink:0}
.reply-toggle-btn:hover:not(:disabled){background:var(--pale)}
.reply-close-btn{padding:1px 6px;font-size:13px;line-height:1.2;border:0;background:transparent;color:var(--muted);border-radius:6px;flex-shrink:0}
.reply-close-btn:hover:not(:disabled){background:var(--pale);color:var(--ink)}
#directoryNotice{padding:6px 9px;margin-bottom:6px;border-radius:8px;color:var(--warn);background:var(--warm);font-size:12px;line-height:1.45}
#directoryNotice button{padding:2px 9px;color:inherit;font-size:12px}
#directoryNotice.info{color:var(--muted);background:var(--pale)}
.unknown-mention-bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;padding:6px 9px;margin-bottom:6px;border-radius:8px;background:var(--warm);border:1px solid var(--line-strong);color:var(--warn);font-size:12px;line-height:1.45}
.unknown-mention-bar .grow{min-width:140px}
.unknown-mention-bar button{padding:2px 9px;font-size:12px;border-radius:7px;white-space:nowrap}
.composer-attachments{display:flex;align-items:center;gap:6px;overflow-x:auto;padding:2px 0 6px;scrollbar-width:none;-ms-overflow-style:none}
.composer-attachments::-webkit-scrollbar{display:none;width:0;height:0}
.att-chip{display:inline-flex;align-items:center;gap:4px;padding:2px 5px 2px 3px;border-radius:8px;background:var(--soft);border:1px solid var(--line);font-size:12px;color:var(--ink);white-space:nowrap;flex-shrink:0;max-width:260px}
.att-chip-preview{display:inline-flex;align-items:center;gap:6px;border:0;background:transparent;padding:1px 4px;border-radius:6px;color:inherit;font:inherit;min-width:0;max-width:220px}
.att-chip-preview:hover:not(:disabled){background:var(--pale);color:var(--main)}
.att-thumb{width:28px;height:28px;border-radius:5px;object-fit:cover;background:var(--paper);border:1px solid var(--line);flex-shrink:0}
.att-chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:136px}
.att-chip-size{font-size:11px;color:var(--muted);flex-shrink:0}
.att-chip-rm{border:0;background:transparent;color:var(--muted);padding:0 4px;font-size:13px;line-height:1;border-radius:4px}
.att-chip-rm:hover:not(:disabled){background:var(--warm);color:var(--warn)}
.active-mentions-bar{display:flex;align-items:center;gap:5px;overflow-x:auto;min-height:24px;padding:0 0 5px;scrollbar-width:none;-ms-overflow-style:none}
.active-mentions-bar::-webkit-scrollbar{display:none;width:0;height:0}
.active-mention-chip{display:inline-flex;align-items:center;gap:4px;padding:1px 7px;border-radius:999px;font-size:11.5px;background:var(--pale);color:var(--main);border:1px solid var(--line-strong);white-space:nowrap;flex-shrink:0}
.active-mention-chip button{border:0;background:transparent;color:inherit;padding:0 2px;font-size:12px;line-height:1}
.mention-popup{position:absolute;left:14px;right:14px;bottom:calc(100% + 4px);max-height:220px;overflow-y:auto;background:var(--paper);border:1px solid var(--line-strong);border-radius:11px;box-shadow:var(--exo-shadow-lg,var(--shadow));padding:5px;display:grid;gap:2px;z-index:45;scrollbar-width:thin}
.mention-popup-head{padding:2px 8px 4px;font-size:11.5px;color:var(--muted);display:flex;justify-content:space-between;gap:8px}
.mention-option{width:100%;border:0;background:transparent;border-radius:8px;padding:6px 9px;text-align:left;display:flex;align-items:center;gap:8px;font-size:13px;color:var(--ink)}
.mention-option:hover,.mention-option.is-active{background:var(--pale);color:var(--main)}
.mention-option .dot{width:7px;height:7px;border-radius:50%;background:var(--line-strong);flex-shrink:0}
.mention-option .dot.on{background:var(--main)}
.mention-option .dot.working{background:var(--main);box-shadow:0 0 0 2.5px var(--pale);animation:livePulse 1.8s ease-in-out infinite}
.mention-option .dot.waiting{background:var(--warn)}
.mention-option-name{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;flex:1 1 auto;min-width:0}
.mention-option-meta{font-size:11.5px;color:var(--muted);white-space:nowrap;flex-shrink:0}
textarea{width:100%;display:block;resize:none;height:44px;min-height:40px;max-height:260px;line-height:1.5;padding:7px 10px;margin:0 0 7px;background:var(--paper);font-size:14px;overflow-y:auto}
.composer-foot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap}
.composer-tools{display:flex;align-items:center;gap:6px;min-width:0;flex:1 1 auto}
.tool-btn{display:inline-flex;align-items:center;gap:4px;padding:4px 9px;font-size:12.5px;color:var(--muted);background:var(--soft);border:1px solid var(--line);border-radius:8px;white-space:nowrap;flex-shrink:0}
.tool-btn:hover:not(:disabled){background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.tool-btn svg{display:block;flex-shrink:0}
.anon-active-pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;font-size:11.5px;line-height:1.4;color:var(--muted);background:var(--soft);border:1px solid var(--line-strong);border-radius:999px;white-space:nowrap;flex-shrink:0}
.anon-active-pill:hover:not(:disabled){background:var(--pale);color:var(--main);border-color:var(--main)}
#count{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
#count.is-over{color:var(--warn);font-weight:600}
.send-split{position:relative;display:inline-flex;align-items:stretch;flex-shrink:0}
.send-main{border-radius:9px 0 0 9px;padding:5px 12px;font-size:13px;white-space:nowrap;max-width:210px;overflow:hidden;text-overflow:ellipsis}
.send-chevron{border-radius:0 9px 9px 0;border-left:1px solid rgba(255,255,255,.34);padding:5px 9px;font-size:12px;line-height:1;display:inline-flex;align-items:center;justify-content:center;opacity:1;cursor:pointer}
.send-mode-menu{bottom:calc(100% + 6px);right:0;min-width:264px;z-index:50}
.send-mode-item{display:grid;gap:2px;text-align:left;width:100%;border:0;background:transparent;border-radius:8px;padding:7px 10px;color:var(--ink)}
.send-mode-item:hover:not(:disabled){background:var(--pale);color:var(--main)}
.send-mode-item[aria-checked="true"]{background:var(--pale);color:var(--main)}
.send-mode-item strong{font-size:13px;font-weight:650}
.send-mode-item small{font-size:11.5px;color:var(--muted)}
.send-mode-sep{height:1px;background:var(--line);margin:3px 4px}
.send-mode-row{display:flex;align-items:center;justify-content:space-between;gap:8px}
.send-mode-pill{font-size:11px;padding:1px 6px;border-radius:999px;background:var(--soft);color:var(--muted);border:1px solid var(--line);white-space:nowrap;flex-shrink:0}
.send-mode-item[aria-checked="true"] .send-mode-pill{background:var(--main);color:var(--btn);border-color:var(--main)}
.primary{background:var(--main);color:var(--btn);border-color:var(--main);font-weight:600}
.primary:hover:not(:disabled){opacity:.9;background:var(--main);color:var(--btn)}

/* Direct conversation view */
.direct-body{flex:1;overflow:auto;padding:18px 24px 24px;display:grid;gap:16px;align-content:start;scrollbar-width:thin}
.direct-card{border:1px solid var(--line);border-radius:13px;background:var(--soft);padding:15px 17px;display:grid;gap:10px}
.direct-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
.kv{background:var(--paper);border:1px solid var(--line);border-radius:9px;padding:9px 11px;display:grid;gap:2px}
.kv small{font-size:11.5px}
.kv strong{font-size:13.5px;font-weight:600;overflow-wrap:anywhere}
.direct-notice{padding:9px 12px;border-radius:9px;background:var(--warm);color:var(--warn);font-size:13px}
.direct-info{padding:9px 12px;border-radius:9px;background:var(--pale);color:var(--main);font-size:13px}
.activity-list{display:grid;gap:8px}
.activity-card{border:1px solid var(--line);border-radius:11px;background:var(--paper);padding:11px 13px;display:grid;gap:6px}

/* Dialog & invite context preview */
dialog{color:var(--ink);background:var(--paper);padding:20px;border-radius:15px;border:1px solid var(--line);width:min(580px,95vw);max-height:88dvh;overscroll-behavior:contain}
dialog::backdrop{background:rgba(10,25,22,.42)}
dialog p{margin:10px 0;white-space:pre-wrap}
dialog .person{padding:11px 0;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:10px}
dialog .person:last-child{border-bottom:0}
dialog input[type=checkbox]{width:19px;height:19px;accent-color:var(--main)}
dialog .primary{margin-top:12px}
dialog#apiObserverDialog .dialog-field{margin:8px 0}
dialog#apiObserverDialog .dialog-field input[type=password],
dialog#apiObserverDialog .dialog-field input[type=text],
dialog#apiObserverDialog .dialog-field select{width:100%;padding:7px 10px;font-size:13.5px}
.api-obs-dlg-status{margin:8px 0;padding:7px 10px;border-radius:8px;font-size:12.5px;background:var(--soft);color:var(--muted);border:1px solid var(--line)}
.api-obs-dlg-status.is-ok{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.api-obs-dlg-status.is-err{background:var(--warm);color:var(--warn);border-color:var(--warn)}
.api-obs-dlg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 10px}
.api-obs-dlg-grid .dialog-field{margin:0}
.api-obs-dlg-grid .api-obs-dlg-full{grid-column:1/-1}
.api-obs-dlg-foot{margin-top:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.api-obs-dlg-foot .primary{margin-top:0}
@media(max-width:520px){.api-obs-dlg-grid{grid-template-columns:1fr}}
.ctx-preview{margin:10px 0 12px;padding:12px 13px;border-radius:11px;border:1px solid var(--line-strong);background:var(--pale);display:grid;gap:7px}
.ctx-preview h4{font-size:13.5px;color:var(--main)}
.ctx-excerpt{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:9px 11px;font-size:12.5px;line-height:1.6;white-space:pre-wrap;max-height:160px;overflow:auto;color:var(--ink)}
.ctx-full{background:var(--paper);border:1px solid var(--line);border-radius:8px;padding:9px 11px;font-size:12px;line-height:1.55;white-space:pre-wrap;max-height:240px;overflow:auto;margin-top:6px}
.filter-tabs{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0 4px}
.filter-tabs button{font-size:12px;padding:4px 10px;border-radius:999px;background:var(--soft)}
.filter-tabs button[aria-pressed="true"]{background:var(--main);color:var(--btn);border-color:var(--main)}

/* Responsive narrow layout */
@media(max-width:860px){
  body>header,main{width:100%}
  body>header{min-height:54px;padding:6px 12px}
  main{height:calc(100dvh - 54px);grid-template-columns:minmax(0,1fr);grid-template-rows:auto minmax(0,1fr);border-radius:0;border-left:0;border-right:0}
  aside{border-right:0;border-bottom:1px solid var(--line)}
  .side-top{padding:8px 12px;grid-template-columns:minmax(0,1fr) auto;align-items:center}
  #filter{grid-column:1/-1;display:none}
  #switch{display:block}
  #toggleSidebar{display:inline-flex;align-items:center;font-size:13px;padding:6px 10px;white-space:nowrap}
  .side-scroll,.side-foot{display:none}
  aside.expanded .side-scroll,aside.expanded .side-foot,aside.expanded #filter{display:flex}
  aside.expanded #filter{display:block}
  aside.expanded .side-scroll{max-height:56dvh}
  #feed,.direct-body{padding:10px 14px 16px}
  .heading{padding:6px 12px}
  #composer{padding:0 12px 10px}
  .composer-resizer{margin:0 -12px 4px}
  .direct-grid{grid-template-columns:minmax(0,1fr)}
  #notice{padding:7px 13px}
  .mode-tag{display:none}
  html[data-embedded="1"] main{height:100dvh;grid-template-rows:minmax(0,1fr)}
  html[data-embedded="1"] aside.embedded-open .side-scroll,html[data-embedded="1"] aside.embedded-open .side-foot,html[data-embedded="1"] aside.embedded-open #filter{display:flex}
  html[data-embedded="1"] aside.embedded-open #filter{display:block}
  html[data-embedded="1"] aside.embedded-open .side-scroll{max-height:none}
}
@media(max-width:500px){
  .emblem{display:none}
  button,.nav-link{padding:5px 9px;font-size:13px}
  .heading-main h2{font-size:14.5px}
  .header-count-pill{max-width:96px;padding:1px 6px;font-size:11px}
  .compact-btn{padding:4px 8px;font-size:12px}
  h1{font-size:17px}
  article.msg{gap:8px}
  .avatar-btn{width:30px;height:30px;font-size:12px}
  .body{font-size:14px}
  .send-main{max-width:140px;padding:5px 9px;font-size:12.5px}
}
@media(max-width:480px){
  body>header{min-height:42px;padding:4px 8px;gap:6px;border-bottom:1px solid var(--line)}
  body>header h1{font-size:15px}
  body>header nav{gap:4px}
  body>header nav button,body>header nav .nav-link{padding:3px 7px;font-size:12px;border-color:transparent;background:transparent}
  main{height:calc(100dvh - 42px);border:0;border-radius:0;box-shadow:none}
  .side-top{padding:5px 8px;gap:6px;border-bottom:1px solid var(--line)}
  .heading{min-height:40px;padding:4px 8px;gap:5px;flex-wrap:nowrap}
  .heading-main{gap:5px;min-width:0;flex:1 1 auto}
  .heading-main h2{font-size:14px;font-weight:700}
  .header-count-pill{max-width:62px;padding:1px 6px;font-size:11px;border:0;background:var(--soft)}
  .heading-actions{gap:4px;flex-shrink:0}
  .heading-actions .compact-btn{padding:4px 7px;font-size:11.5px;border-color:transparent;background:var(--soft);border-radius:7px}
  .heading-actions .invite-btn{background:var(--pale);border-color:transparent}
  .quick-mute-btn{display:inline-flex;align-items:center}
  .narrow-hide{display:none!important}
  #feed{padding:8px 10px 14px}
  #composer{padding:0 8px 8px}
  .composer-resizer{margin:0 -8px 2px;height:6px}
  .composer-tools{gap:4px}
  #count{display:none}
  .tool-btn{padding:4px 7px;font-size:12px;border-color:transparent}
  .new-msg-pill{bottom:10px;padding:5px 13px;font-size:12px}
}
${reportStyles}
</style></head><body>
<header class="flex spread">
  <div class="flex">
    <span class="emblem">群</span>
    <h1>项目群聊</h1>
    <span class="mode-tag" id="viewBadge">群聊与原会话双视图</span>
  </div>
  <nav class="flex" aria-label="顶部导航">
    <button id="themeToggle" type="button" title="切换浅色或深色界面">深色</button>
    <button id="openReport" type="button" aria-haspopup="dialog" aria-controls="reportPanel">手机汇报</button>
    <a id="team" class="nav-link" href="/team">协作进度</a>
    <a id="home" class="nav-link" href="/">返回主工作台</a>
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
      <section class="side-section" data-section="all-room" aria-label="全部活跃大群">
        <div class="side-head"><h3>全部活跃大群</h3><span id="allCount">跨厂聚合</span></div>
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
      <section class="side-section" data-section="direct-members" aria-label="成员原会话单聊直达">
        <div class="side-head"><h3>成员原会话单聊直达</h3><span id="memberCount">0 位</span></div>
        <div id="directRoster" class="room-list"></div>
      </section>
    </div>
    <div class="side-foot">总群只显示总群发言，各项目群记录独立留存。点成员可直达原会话单聊上下文。</div>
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
          <button id="quickMuteExcludeBtn" type="button" class="compact-btn quick-mute-btn" hidden aria-haspopup="dialog" aria-expanded="false" aria-controls="excludePopup" title="快捷排除某人或切换成员静音">静音/排除</button>
          <button id="inviteApiObserverBtn" type="button" class="api-obs-room-btn compact-btn" hidden title="用独立 API 额度拉起本地代码观察员加入当前群聊">+ API 观察员</button>
          <button id="invite" type="button" class="invite-btn compact-btn" disabled>拉人进群</button>
          <div class="menu-wrap">
            <button id="roomMenuBtn" type="button" class="compact-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="roomMenu"><span class="narrow-hide">群设置 </span>⋯</button>
            <div id="roomMenu" class="popover-menu header-menu" role="menu" hidden>
              <button id="members" type="button" class="menu-item" role="menuitem" disabled>成员列表</button>
              <button id="catchupBtn" type="button" class="menu-item" role="menuitem" disabled title="按需提炼最多 3 句关键进展，点击直达原话">三句速览</button>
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
      <div id="catchupBar" class="catchup-bar" hidden aria-label="群聊三句速览"></div>
      <div id="workStatusBar" class="work-status-bar" hidden aria-live="polite" aria-label="成员中长程任务进度声明"></div>
      <div id="notice" role="status" aria-live="polite"></div>
      <div id="threadFilterBar" class="thread-filter-bar" hidden aria-label="当前轻量线索过滤栏"></div>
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
            <button id="sendSplitBtn" class="primary send-chevron" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="sendModeMenu" title="切换发送模式（通知全群 AI / 不叫醒 AI / 匿名发言）">▾</button>
            <div id="sendModeMenu" class="popover-menu send-mode-menu" role="menu" hidden>
              <button id="modeOptAll" type="button" class="send-mode-item" role="menuitemradio" aria-checked="true">
                <strong>通知全群 AI</strong>
                <small>群里所有活跃 AI 都会收到并回复</small>
              </button>
              <button id="modeOptSilent" type="button" class="send-mode-item" role="menuitemradio" aria-checked="false">
                <strong>不叫醒 AI（人聊 / 留备忘）</strong>
                <small>只发给人看或记在群里，不唤醒任何 AI，不耗额度</small>
              </button>
              <div class="send-mode-sep" role="separator"></div>
              <button id="modeOptAnonymous" type="button" class="send-mode-item send-mode-toggle" role="menuitemcheckbox" aria-checked="false">
                <span class="send-mode-row">
                  <strong>匿名发言（向 AI 隐藏机主身份）</strong>
                  <span id="modeOptAnonymousState" class="send-mode-pill">已关闭</span>
                </span>
                <small>以普通群友代号参与讨论，可与全群 / 点名 / 不叫醒自由组合</small>
              </button>
            </div>
          </div>
        </div>
      </form>
    </div>
    <div id="directView" class="direct" hidden aria-label="成员原会话单聊视图">
      <div class="heading flex spread">
        <div class="flex grow">
          <button id="backToRoom" type="button">返回群聊</button>
          <button id="directAvatar" type="button" class="m-avatar direct-avatar-btn" title="点击切换免打扰 · 右键打开更多操作"></button>
          <div class="grow">
            <h2 id="directTitle">成员原会话</h2>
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
    <h2 id="apiObsDlgHeading">拉入 API 观察员</h2>
    <button id="apiObsDlgClose" type="button">关闭</button>
  </div>
  <p class="small">填入 OpenAI 或兼容接口密钥后，会用独立隔离配置拉起本机 Codex 观察员，自带完整项目读代码能力，只扣 API 额度。</p>
  <div id="apiObsDlgStatus" class="api-obs-dlg-status" hidden></div>
  <datalist id="apiObsDlgWsList"></datalist>
  <div id="apiObsDlgPickSection" hidden>
    <div class="dialog-field">
      <label for="apiObsDlgProfile">选择已保存的 API 配置</label>
      <select id="apiObsDlgProfile"></select>
    </div>
    <div class="dialog-field">
      <label for="apiObsDlgWs">观察员要读取的项目目录</label>
      <input id="apiObsDlgWs" type="text" list="apiObsDlgWsList" placeholder="默认当前群的项目目录">
    </div>
    <div class="dialog-field">
      <label for="apiObsDlgTitle">群内昵称（可选）</label>
      <input id="apiObsDlgTitle" type="text" placeholder="留空则使用配置默认名称">
    </div>
  </div>
  <div id="apiObsDlgCreateSection" hidden>
    <div class="api-obs-dlg-grid">
      <div class="dialog-field">
        <label for="apiObsDlgNewName">配置名称</label>
        <input id="apiObsDlgNewName" type="text" value="GPT API 观察员" placeholder="GPT API 观察员">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewKey">API 密钥</label>
        <input id="apiObsDlgNewKey" type="password" autocomplete="new-password" placeholder="粘贴 OpenAI 或兼容接口密钥">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewBaseUrl">接口地址（可选）</label>
        <input id="apiObsDlgNewBaseUrl" type="text" value="" placeholder="留空默认 OpenAI 官方接口，也可填兼容中转地址">
      </div>
      <div class="dialog-field">
        <label for="apiObsDlgNewModel">模型名</label>
        <input id="apiObsDlgNewModel" type="text" value="gpt-5.4-mini" placeholder="gpt-5.4-mini">
      </div>
      <div class="dialog-field api-obs-dlg-full">
        <label for="apiObsDlgNewWs">观察员要读取的项目目录</label>
        <input id="apiObsDlgNewWs" type="text" list="apiObsDlgWsList" placeholder="默认当前群的项目目录">
      </div>
      <div class="dialog-field api-obs-dlg-full">
        <label for="apiObsDlgNewSandbox">权限模式</label>
        <select id="apiObsDlgNewSandbox">
          <option value="read-only">只读看代码（推荐观察员）</option>
          <option value="workspace-write">可协助改文件</option>
        </select>
      </div>
    </div>
  </div>
  <div class="api-obs-dlg-foot">
    <div class="flex">
      <button id="apiObsDlgSwitchNew" type="button" class="link small" hidden>+ 现场新增一条密钥配置</button>
      <button id="apiObsDlgSwitchPick" type="button" class="link small" hidden>返回选择已有配置</button>
    </div>
    <div class="dialog-actions">
      <button id="apiObsDlgCancel" type="button">取消</button>
      <button id="apiObsDlgSubmit" type="button" class="primary">拉入本群</button>
    </div>
  </div>
</dialog>
${reportMarkup}
<script src="/api/exoskeleton/drafts/client.js"></script>
<script>${renderUiErrorHumanizerClientSnippet()}(${projectRoomClient.toString()})();(${mobileReportClient.toString()})();</script></body></html>`;
}

// Keep this function self-contained. The desktop page embeds it without module loading.
function projectRoomClient() {
  "use strict";
  const $ = id => document.getElementById(id);
  const make = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  const button = (labelText, fn, cls) => {
    const n = make("button", labelText, cls);
    n.type = "button";
    n.onclick = fn;
    return n;
  };
  const url = new URL(location.href);
  let inFrame = false;
  try { inFrame = Boolean(window.top && window.self !== window.top); } catch { inFrame = true; }
  const isEmbedded = url.searchParams.get("embedded") === "1" || inFrame;
  if (isEmbedded) document.documentElement.setAttribute("data-embedded", "1");
  const DRAFT_STORE_KEY = "exo.room.drafts.v1";
  const DRAFT_ROOM_PREFIX = "exo.room.draft.v3:";
  const COMPOSER_HEIGHT_KEY = "exo.room.composerHeight.v2";
  const HOT_RELOADED_BUILD_KEY = "exo_rooms_reloaded_build";
  const HOT_RESTORE_KEY = "exo_rooms_hot_restore";
  const roomDraftScopeKey = targetWs => {
    const k = normWsKey(targetWs);
    return k ? ("room:" + k) : "";
  };
  const remoteDraftSync = (typeof window !== "undefined" && window.ExoDraftSync && typeof window.ExoDraftSync.create === "function")
    ? window.ExoDraftSync.create({
        endpoint: "/api/exoskeleton/drafts",
        clientPrefix: "exo-room",
        debounceMs: 150,
        storage: (() => { try { return window.localStorage; } catch { return null; } })(),
      })
    : null;
  let activeDraftBinding = null;
  let sseWasDisconnected = false;
  let dispatchingMetaSync = false;
  let localDraftRevision = 0;
  const remoteDraftStateByRoom = new Map();
  function noteRemoteDraftState(scopeKeyOrWs, payload) {
    if (!payload || typeof payload !== "object") return;
    const rawKey = String(scopeKeyOrWs || payload.scopeKey || "").trim();
    const k = rawKey.startsWith("room:") ? rawKey.slice(5) : normWsKey(rawKey);
    if (!k) return;
    const prev = remoteDraftStateByRoom.get(k) || { revision: 0, updatedAt: 0, text: "" };
    const nextRev = Number.isInteger(Number(payload.revision)) && Number(payload.revision) >= 0
      ? Math.max(prev.revision, Number(payload.revision))
      : prev.revision;
    const nextTs = Number.isFinite(Number(payload.updatedAt)) && Number(payload.updatedAt) > 0
      ? Math.max(prev.updatedAt, Number(payload.updatedAt))
      : prev.updatedAt;
    remoteDraftStateByRoom.set(k, {
      revision: nextRev,
      updatedAt: nextTs,
      text: payload.cleared ? "" : (typeof payload.text === "string" ? payload.text : prev.text),
      cleared: payload.cleared === true,
    });
  }
  async function clearRemoteDraftIfRevisionMatches(targetWs, sentSnap) {
    if (!remoteDraftSync) return;
    const clearedScope = roomDraftScopeKey(targetWs);
    if (!clearedScope) return;
    const k = normWsKey(targetWs);
    const latestTracked = remoteDraftStateByRoom.get(k);
    if (latestTracked && sentSnap.sentRemoteRev > 0 && latestTracked.revision > sentSnap.sentRemoteRev) {
      return;
    }
    if (latestTracked && sentSnap.sentRemoteUpdatedAt > 0 && latestTracked.updatedAt > sentSnap.sentRemoteUpdatedAt && latestTracked.text && latestTracked.text !== sentSnap.sentRawText) {
      return;
    }
    try {
      const checkRes = await fetch("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(clearedScope), {
        method: "GET",
        cache: "no-store",
        signal: buildRequestSignal(5000, null),
      });
      if (checkRes && checkRes.ok) {
        const checkData = await checkRes.json().catch(() => null);
        const srvDraft = checkData?.draft || null;
        if (srvDraft) {
          noteRemoteDraftState(clearedScope, srvDraft);
          const srvRev = Number(srvDraft.revision) || 0;
          const srvTs = Number(srvDraft.updatedAt) || 0;
          const srvText = String(srvDraft.text || "");
          // Never clobber newer text typed from another window (Antigravity / Codex / standalone)
          if (sentSnap.sentRemoteRev > 0 && srvRev > sentSnap.sentRemoteRev && srvText !== sentSnap.sentRawText) {
            return;
          }
          if (sentSnap.sentRemoteRev === 0 && srvText && srvText !== sentSnap.sentRawText && srvTs > sentSnap.sentAtMs) {
            return;
          }
          if (srvText && srvText !== sentSnap.sentRawText) {
            return;
          }
          const delTs = Math.max(srvTs, sentSnap.sentRemoteUpdatedAt || 0, sentSnap.sentAtMs || 0);
          await fetch("/api/exoskeleton/drafts?scopeKey=" + encodeURIComponent(clearedScope) + "&updatedAt=" + encodeURIComponent(String(delTs)) + "&clientId=" + encodeURIComponent(remoteDraftSync.clientId || ""), {
            method: "DELETE",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ scopeKey: clearedScope, updatedAt: delTs, clientId: remoteDraftSync.clientId || "" }),
            cache: "no-store",
            signal: buildRequestSignal(5000, null),
          }).catch(() => {});
          return;
        }
      }
    } catch { /* fallback to local sync clear below only when unchanged */ }
    if (sameWs(ws, targetWs) && localDraftRevision === sentSnap.sentLocalRev) {
      void remoteDraftSync.clearScope(clearedScope);
    }
  }
  function notifyRemoteDraftMetaChange() {
    if (!remoteDraftSync || !activeDraftBinding || !$("text") || !$("text").value || dispatchingMetaSync) return;
    dispatchingMetaSync = true;
    try {
      if (typeof Event === "function") {
        try { $("text").dispatchEvent?.(new Event("input")); } catch { $("text").dispatchEvent?.("input", {}); }
      } else {
        $("text").dispatchEvent?.("input", {});
      }
    } catch { /* ignore */ } finally {
      dispatchingMetaSync = false;
    }
  }
  function bindRemoteDraftForCurrentRoom() {
    if (activeDraftBinding) {
      try { activeDraftBinding.dispose(); } catch { /* ignore */ }
      activeDraftBinding = null;
    }
    if (!remoteDraftSync || !ws || !$("text")) return;
    const boundWs = ws;
    const scopeKey = roomDraftScopeKey(boundWs);
    if (!scopeKey) return;
    activeDraftBinding = remoteDraftSync.bindInput({
      scopeKey,
      input: $("text"),
      getMeta: () => ({
        ...(reply?.id ? { replyId: reply.id } : {}),
        anonymous: Boolean(anonymousMode),
        mode: $("mode")?.value || defaultSendMode,
      }),
      onApply: (nextText, payload) => {
        noteRemoteDraftState(scopeKey, payload);
        if (!sameWs(ws, boundWs)) return;
        const textVal = payload?.cleared ? "" : String(nextText || "");
        const meta = payload?.meta && typeof payload.meta === "object" ? payload.meta : null;
        if (payload?.cleared) {
          localDraftRevision += 1;
          if ($("text").value !== "") $("text").value = "";
          reply = null;
          replySilent = false;
          manualTargets = [];
          boundMentions = [];
          textBoundMentionIds.clear();
          autoInsertedMentionTags.clear();
          targets = [];
          selectedRefs = undefined;
          hideUnknownMentionNotice();
          closeMentionPopup();
          autoGrowTextarea();
          draftDirtyRooms.delete(normWsKey(boundWs));
          writeRoomDraftToStorage(boundWs, anonymousMode ? {
            text: "", targets: [], manualTargets: [], boundMentions: [],
            selectedRefs: undefined, reply: null, replySilent: false,
            defaultSendMode, anonymousMode: true, attachments: [], mode: defaultSendMode,
          } : null);
          notifyParentDraftDirty();
          composer();
          return;
        }
        let changed = false;
        if ($("text").value !== textVal) {
          localDraftRevision += 1;
          $("text").value = textVal;
          changed = true;
        }
        if (meta && typeof meta.anonymous === "boolean" && anonymousMode !== meta.anonymous) {
          anonymousMode = meta.anonymous;
          changed = true;
        }
        if (meta && (meta.mode === "silent" || meta.mode === "all") && defaultSendMode !== meta.mode) {
          defaultSendMode = meta.mode;
          if ($("mode") && !targets.length) $("mode").value = meta.mode;
          changed = true;
        }
        if (meta && typeof meta.replyId === "string" && meta.replyId && (!reply || reply.id !== meta.replyId)) {
          const foundMsg = messages.find(m => m.id === meta.replyId);
          if (foundMsg) {
            reply = foundMsg;
            changed = true;
          }
        }
        if (changed || payload?.localInit) {
          autoGrowTextarea();
          syncCurrentDraftSnapshot(true);
          composer();
        }
      },
    });
  }
  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
  const visibleText = s => String(s || "").replace(ZERO_WIDTH_RE, "").trim();
  const MIN_COMPOSER_H = 40;
  const MAX_COMPOSER_H = 260;
  const DEFAULT_COMPOSER_H = 44;
  const MAX_ATTACHMENTS = 8;
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const TEXT_PREVIEW_MAX_CHARS = 120000;
  const TEXT_PREVIEW_EXTS = new Set([
    "md", "markdown", "txt", "json", "jsonl", "csv", "tsv", "log",
    "yaml", "yml", "toml", "ini", "cfg", "conf", "env",
    "xml", "cdxml", "svg", "html", "htm", "css", "scss", "less",
    "js", "mjs", "cjs", "ts", "tsx", "jsx",
    "py", "sh", "ps1", "bat", "cmd", "sql",
    "c", "cc", "cpp", "h", "hpp", "cs", "go", "rs", "java", "kt", "rb", "php", "r",
    "tex", "bib", "mol", "sdf", "smi", "smiles", "xyz", "cif",
  ]);
  const normWsKey = p => {
    const s = typeof p === "string" ? p.trim() : "";
    if (!s || s === "@all") return s;
    const isWin = /^[a-z]:[\\/]/i.test(s);
    const slashed = isWin ? s.replace(/\//g, "\\") : s;
    const trimmed = slashed.replace(/[\\/]+$/, () => (isWin && /^[a-z]:\\$/i.test(slashed) ? "\\" : (slashed === "/" ? "/" : "")));
    return isWin ? trimmed.toLowerCase() : trimmed;
  };
  const sameWs = (a, b) => Boolean(a && b && normWsKey(a) === normWsKey(b));
  const draft = new Map(), attempts = new Map();
  const draftDirtyRooms = new Set();
  const pendingAttachmentsByRoom = new Map();
  const uploadingCountByRoom = new Map();
  const getRoomAttachments = (targetWs = ws) => {
    const k = normWsKey(targetWs);
    return k ? (pendingAttachmentsByRoom.get(k) || []) : [];
  };
  const setRoomAttachments = (targetWs, list) => {
    const k = normWsKey(targetWs);
    if (!k) return;
    if (Array.isArray(list) && list.length) pendingAttachmentsByRoom.set(k, list.slice());
    else pendingAttachmentsByRoom.delete(k);
  };
  const getRoomUploadingCount = (targetWs = ws) => {
    const k = normWsKey(targetWs);
    return k ? (uploadingCountByRoom.get(k) || 0) : 0;
  };
  const deltaRoomUploadingCount = (targetWs, delta) => {
    const k = normWsKey(targetWs);
    if (!k) return;
    const next = Math.max(0, (uploadingCountByRoom.get(k) || 0) + delta);
    if (next > 0) uploadingCountByRoom.set(k, next);
    else uploadingCountByRoom.delete(k);
  };
  function normalizeDraftRecord(v) {
    if (!v || typeof v !== "object" || typeof v.text !== "string") return null;
    return {
      text: v.text,
      targets: Array.isArray(v.targets) ? v.targets : [],
      manualTargets: Array.isArray(v.manualTargets) ? v.manualTargets : [],
      boundMentions: Array.isArray(v.boundMentions) ? v.boundMentions.filter(b => b && typeof b.id === "string" && typeof b.tag === "string") : [],
      selectedRefs: v.selectedRefs && typeof v.selectedRefs === "object" ? v.selectedRefs : undefined,
      reply: v.reply && typeof v.reply === "object" ? v.reply : null,
      replySilent: Boolean(v.replySilent),
      defaultSendMode: v.defaultSendMode === "silent" ? "silent" : "all",
      anonymousMode: Boolean(v.anonymousMode),
      attachments: Array.isArray(v.attachments) ? v.attachments : [],
      mode: typeof v.mode === "string" ? v.mode : "all",
    };
  }
  function isNonEmptyDraft(v) {
    return Boolean(v && (v.text || v.reply || v.anonymousMode === true || (Array.isArray(v.targets) && v.targets.length) || (Array.isArray(v.attachments) && v.attachments.length)));
  }
  function readRoomDraft(targetWs) {
    const k = normWsKey(targetWs);
    if (!k) return null;
    try {
      const rawPerRoom = window.localStorage?.getItem(DRAFT_ROOM_PREFIX + k);
      if (rawPerRoom) {
        const parsed = normalizeDraftRecord(JSON.parse(rawPerRoom));
        if (parsed) {
          draft.set(targetWs, parsed);
          return parsed;
        }
      }
      const rawLegacy = window.localStorage?.getItem(DRAFT_STORE_KEY);
      if (rawLegacy) {
        const obj = JSON.parse(rawLegacy);
        if (obj && typeof obj === "object") {
          const hitKey = Object.hasOwn(obj, targetWs) ? targetWs : Object.keys(obj).find(key => sameWs(key, targetWs));
          const parsed = hitKey ? normalizeDraftRecord(obj[hitKey]) : null;
          if (parsed) {
            draft.set(targetWs, parsed);
            return parsed;
          }
        }
      }
      if (window.localStorage) return null;
    } catch { /* storage optional */ }
    return draft.get(targetWs) || null;
  }
  function writeRoomDraftToStorage(targetWs, record) {
    const k = normWsKey(targetWs);
    if (!k) return;
    const clean = isNonEmptyDraft(record) ? normalizeDraftRecord(record) : null;
    if (clean) draft.set(targetWs, clean);
    else draft.delete(targetWs);
    try {
      if (!window.localStorage) return;
      if (clean) window.localStorage.setItem(DRAFT_ROOM_PREFIX + k, JSON.stringify(clean));
      else window.localStorage.removeItem(DRAFT_ROOM_PREFIX + k);
      // Incrementally patch legacy key for that single room only (never clobber other tabs/rooms).
      let legacy = {};
      try {
        const prevRaw = window.localStorage.getItem(DRAFT_STORE_KEY);
        const parsed = prevRaw ? JSON.parse(prevRaw) : null;
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) legacy = parsed;
      } catch { legacy = {}; }
      for (const existingKey of Object.keys(legacy)) {
        if (existingKey !== targetWs && sameWs(existingKey, targetWs)) delete legacy[existingKey];
      }
      if (clean) legacy[targetWs] = clean;
      else delete legacy[targetWs];
      window.localStorage.setItem(DRAFT_STORE_KEY, JSON.stringify(legacy));
    } catch { /* storage optional */ }
  }
  function syncCurrentDraftSnapshot(markDirty = true) {
    if (!ws) return;
    const k = normWsKey(ws);
    if (markDirty) draftDirtyRooms.add(k);
    else if (!draftDirtyRooms.has(k)) {
      notifyParentDraftDirty();
      return;
    }
    const val = $("text").value;
    const curAtts = getRoomAttachments(ws);
    const snap = {
      text: val,
      targets,
      manualTargets: manualTargets.slice(),
      boundMentions: boundMentions.slice(),
      selectedRefs,
      reply,
      replySilent,
      defaultSendMode,
      anonymousMode,
      attachments: curAtts.slice(),
      mode: $("mode").value,
    };
    writeRoomDraftToStorage(ws, isNonEmptyDraft(snap) ? snap : null);
    notifyParentDraftDirty();
  }
  function persistRoomAttachmentsToDraft(targetWs) {
    if (!targetWs) return;
    draftDirtyRooms.add(normWsKey(targetWs));
    if (sameWs(ws, targetWs)) {
      syncCurrentDraftSnapshot(true);
      return;
    }
    const atts = getRoomAttachments(targetWs).slice();
    const prev = readRoomDraft(targetWs) || {
      text: "", targets: [], manualTargets: [], selectedRefs: undefined,
      reply: null, replySilent: false, defaultSendMode: "all", mode: "all",
    };
    const next = { ...prev, attachments: atts };
    writeRoomDraftToStorage(targetWs, isNonEmptyDraft(next) ? next : null);
  }
  let lastReportedDraftDirty = false;
  function notifyParentDraftDirty() {
    if (!isEmbedded || !window.parent || window.parent === window) return;
    try {
      const dialogOpen = Boolean($("dialog")?.open || $("attachmentViewerDialog")?.open);
      const reportOpen = Boolean($("reportPanel") && !$("reportPanel").hidden && $("reportPanel").open !== false);
      const hasDraft = Boolean(visibleText($("text")?.value)) || getRoomAttachments(ws).length > 0 || getRoomUploadingCount(ws) > 0 ||
        document.activeElement === $("text") || dialogOpen || reportOpen || $("thoughtPanel")?.open === true;
      if (hasDraft === lastReportedDraftDirty) return;
      lastReportedDraftDirty = hasDraft;
      window.parent.postMessage({ type: "exo:roomDraftDirty", dirty: hasDraft }, url.origin || "*");
    } catch { /* ignore */ }
  }
  let groups = [], overviewDirectory = [], mobileDevices = [];
  let ws = "", room = null, messages = [], cursor = null, era = 0, pending = false, pendingBlocking = false, busy = false;
  let readAbortController = null;
  let targets = [], manualTargets = [], boundMentions = [], selectedRefs, reply = null, replySilent = false, defaultSendMode = "all", anonymousMode = false;
  let pendingHotReloadBuildId = "", hotReloadTimer = null, hotReloadTriggeredBuildId = "";
  let pendingHotRestore = null;
  try {
    const rawHotRestore = window.sessionStorage?.getItem(HOT_RESTORE_KEY);
    if (rawHotRestore) {
      window.sessionStorage.removeItem(HOT_RESTORE_KEY);
      const parsedRestore = JSON.parse(rawHotRestore);
      if (parsedRestore && typeof parsedRestore === "object" && typeof parsedRestore.ws === "string" &&
          (!parsedRestore.at || (Date.now() - Number(parsedRestore.at)) <= 60000)) {
        pendingHotRestore = parsedRestore;
      }
    }
  } catch { /* sessionStorage optional */ }
  let userPinnedComposerHeight = 0;
  let isImeComposing = false, lastCompositionEndMs = 0;
  let allowUnknownMentionBroadcastForText = "";
  const tempExcludedIds = new Set();
  let activeThread = null;
  let threadPickMode = false;
  const textBoundMentionIds = new Set();
  const autoInsertedMentionTags = new Set();
  const mentionState = { open: false, query: "", start: -1, end: -1, activeIdx: 0, items: [] };
  let mentionBlurTimer = null;
  let pickInsertedSpan = null;
  let codexBgState = { loaded: false, enabled: false, running: false, restartRequired: false, codexAvailable: true, busy: false };
  let modalSequence = 0, lastSyncAt = 0;
  let directTarget = null, directSeq = 0, directState = null, contextCache = new Map();
  let initialized = false, pendingRoomSelect = "";
  const expandedFullTextByRoom = new Map();
  const expandedTechDetailByRoom = new Map();
  const expandedProcessFoldByRoom = new Map();
  const expandedReceiptByRoom = new Map();
  const expandedLiveMoreByRoom = new Map();
  let lastRoomSnapshotSig = "";
  let loadedOlderPrefix = false;
  let autoFollowBottom = true;
  let lastFeedScrollTop = 0;
  let programmaticScrollUntil = 0;
  let unreadNewMsgCount = 0;
  const FEED_BOTTOM_THRESHOLD = 48;
  function updateNewMessagesPill() {
    const pill = $("newMessagesPill");
    if (!pill) return;
    if (unreadNewMsgCount > 0 && !autoFollowBottom) {
      pill.textContent = "有 " + unreadNewMsgCount + " 条新消息 ↓";
      pill.hidden = false;
    } else {
      pill.hidden = true;
      pill.textContent = "";
    }
  }
  function clearNewMessagesPill() {
    unreadNewMsgCount = 0;
    updateNewMessagesPill();
  }
  function isFeedAtBottom(feed, threshold = FEED_BOTTOM_THRESHOLD) {
    if (!feed) return true;
    return (feed.scrollHeight - feed.scrollTop - feed.clientHeight) <= threshold;
  }
  function adjustFeedScrollTop(feed, nextTop) {
    if (!feed) return;
    programmaticScrollUntil = Date.now() + 120;
    feed.scrollTop = Math.max(0, Number(nextTop) || 0);
    lastFeedScrollTop = feed.scrollTop;
  }
  function scrollFeedToBottom(feed) {
    if (!feed) return;
    adjustFeedScrollTop(feed, feed.scrollHeight);
  }
  function roomOpenSet(map, key) {
    const k = String(key || "");
    if (!map.has(k)) map.set(k, new Set());
    return map.get(k);
  }
  function captureReadAnchor(feed) {
    if (!feed) return null;
    const feedRect = feed.getBoundingClientRect();
    if (!feedRect || feedRect.height <= 0) return null;
    const openBodies = feed.querySelectorAll("article[data-msg-id] details[data-fulltext][open] .body");
    for (const el of openBodies) {
      const r = el.getBoundingClientRect();
      if (r.bottom > feedRect.top + 1 && r.top < feedRect.bottom - 1) {
        const msgId = el.closest("article[data-msg-id]")?.dataset?.msgId;
        if (msgId) return { msgId, kind: "fullbody", top: r.top - feedRect.top };
      }
    }
    const articles = feed.querySelectorAll("article[data-msg-id]");
    for (const el of articles) {
      const r = el.getBoundingClientRect();
      if (r.bottom > feedRect.top + 1) {
        return { msgId: el.dataset.msgId, kind: "article", top: r.top - feedRect.top };
      }
    }
    return null;
  }
  function restoreReadAnchor(feed, anchor) {
    if (!feed || !anchor || !anchor.msgId) return false;
    const feedRect = feed.getBoundingClientRect();
    const row = Array.from($("list").children).find(el => el.dataset?.msgId === anchor.msgId);
    if (!row) return false;
    const target = anchor.kind === "fullbody"
      ? (row.querySelector("details[data-fulltext][open] .body") || row)
      : row;
    const nextRect = target.getBoundingClientRect();
    const delta = (nextRect.top - feedRect.top) - anchor.top;
    if (Math.abs(delta) > 0.5) adjustFeedScrollTop(feed, feed.scrollTop + delta);
    return true;
  }
  function syncDomOpenStatesToMemory() {
    const feed = $("feed");
    if (!feed || !ws) return;
    const fullSet = roomOpenSet(expandedFullTextByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-fulltext]")) {
      const id = d.dataset.fulltext;
      if (!id) continue;
      if (d.open) fullSet.add(id);
      else fullSet.delete(id);
    }
    const receiptSet = roomOpenSet(expandedReceiptByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-receipt]")) {
      const id = d.dataset.receipt;
      if (!id) continue;
      if (d.open) receiptSet.add(id);
      else receiptSet.delete(id);
    }
    const techSet = roomOpenSet(expandedTechDetailByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-tech-detail]")) {
      const id = d.dataset.techDetail;
      if (!id) continue;
      if (d.open) techSet.add(id);
      else techSet.delete(id);
    }
    const foldSet = roomOpenSet(expandedProcessFoldByRoom, ws);
    for (const d of feed.querySelectorAll("details[data-process-fold]")) {
      const id = d.dataset.processFold;
      if (!id) continue;
      if (d.open) foldSet.add(id);
      else foldSet.delete(id);
    }
  }

  // Light / Dark theme toggle (no external storage)
  const themeQuery = url.searchParams.get("theme");
  const mediaDark = () => !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  function applyTheme(next) {
    if (next === "dark" || next === "light") document.documentElement.setAttribute("data-theme", next);
    else document.documentElement.removeAttribute("data-theme");
    const isDark = next === "dark" || (next !== "light" && mediaDark());
    if ($("themeToggle")) {
      $("themeToggle").textContent = isDark ? "浅色" : "深色";
      $("themeToggle").title = isDark ? "切换到浅色界面" : "切换到深色界面";
    }
  }
  applyTheme(themeQuery === "dark" || themeQuery === "light" ? themeQuery : "");
  if ($("themeToggle")) {
    $("themeToggle").onclick = () => {
      const current = document.documentElement.getAttribute("data-theme");
      const isDark = current === "dark" || (!current && mediaDark());
      applyTheme(isDark ? "light" : "dark");
    };
  }
  function closeExcludePopup() {
    if ($("excludePopup")) {
      $("excludePopup").hidden = true;
      $("excludePopup").classList?.remove?.("from-header");
    }
    if ($("excludeBtn")) $("excludeBtn").setAttribute("aria-expanded", "false");
    if ($("quickMuteExcludeBtn")) $("quickMuteExcludeBtn").setAttribute("aria-expanded", "false");
  }
  let avatarMenuPrevParent = null;
  function closeAvatarContextMenu() {
    const menu = $("avatarContextMenu");
    if (!menu) return;
    if (typeof menu.hidePopover === "function") {
      try {
        if (menu.matches?.(":popover-open")) menu.hidePopover();
      } catch { /* ignore */ }
    }
    if (avatarMenuPrevParent && menu.parentNode && menu.parentNode !== avatarMenuPrevParent) {
      try { avatarMenuPrevParent.append(menu); } catch { /* ignore */ }
    }
    avatarMenuPrevParent = null;
    menu.hidden = true;
    menu.replaceChildren();
  }
  if ($("avatarContextMenu")) {
    $("avatarContextMenu").addEventListener?.("toggle", ev => {
      if (ev?.newState === "closed") {
        const menu = $("avatarContextMenu");
        if (menu) {
          if (avatarMenuPrevParent && menu.parentNode && menu.parentNode !== avatarMenuPrevParent) {
            try { avatarMenuPrevParent.append(menu); } catch { /* ignore */ }
          }
          avatarMenuPrevParent = null;
          menu.hidden = true;
          menu.replaceChildren();
        }
      }
    });
  }
  function closeAllPopovers() {
    if ($("roomMenu")) $("roomMenu").hidden = true;
    if ($("roomMenuBtn")) $("roomMenuBtn").setAttribute("aria-expanded", "false");
    if ($("sendModeMenu")) $("sendModeMenu").hidden = true;
    if ($("sendSplitBtn")) $("sendSplitBtn").setAttribute("aria-expanded", "false");
    closeExcludePopup();
    closeAvatarContextMenu();
  }
  if ($("embeddedReportBtn")) {
    $("embeddedReportBtn").onclick = () => { closeAllPopovers(); $("openReport")?.click(); };
  }
  if ($("roomMenuBtn")) {
    $("roomMenuBtn").onmousedown = e => { e?.stopPropagation?.(); };
    $("roomMenuBtn").onclick = e => {
      e?.stopPropagation?.();
      const menu = $("roomMenu");
      if (!menu) return;
      const nextOpen = menu.hidden;
      closeAllPopovers();
      menu.hidden = !nextOpen;
      $("roomMenuBtn").setAttribute("aria-expanded", String(nextOpen));
    };
  }
  if ($("sendSplitBtn")) {
    $("sendSplitBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("sendSplitBtn").onclick = e => {
      e?.stopPropagation?.();
      const menu = $("sendModeMenu");
      if (!menu) return;
      const nextOpen = menu.hidden;
      closeAllPopovers();
      menu.hidden = !nextOpen;
      $("sendSplitBtn").setAttribute("aria-expanded", String(nextOpen));
    };
  }
  if ($("modeOptAll")) {
    $("modeOptAll").onclick = e => {
      e?.stopPropagation?.();
      defaultSendMode = "all";
      replySilent = false;
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("modeOptSilent")) {
    $("modeOptSilent").onclick = e => {
      e?.stopPropagation?.();
      defaultSendMode = "silent";
      if (reply) replySilent = true;
      manualTargets = [];
      boundMentions = [];
      textBoundMentionIds.clear();
      autoInsertedMentionTags.clear();
      targets = [];
      selectedRefs = undefined;
      hideUnknownMentionNotice();
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("modeOptAnonymous")) {
    $("modeOptAnonymous").onclick = e => {
      e?.stopPropagation?.();
      anonymousMode = !anonymousMode;
      closeAllPopovers();
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("anonBadgeBtn")) {
    $("anonBadgeBtn").onclick = e => {
      e?.stopPropagation?.();
      if (busy) return;
      anonymousMode = false;
      syncCurrentDraftSnapshot();
      composer();
      notifyRemoteDraftMetaChange();
    };
  }
  if ($("summary")) {
    $("summary").onclick = () => { if (room && !busy) openMembersDialog(); };
    $("summary").onkeydown = e => {
      if ((e.key === "Enter" || e.key === " ") && room && !busy) { e.preventDefault(); openMembersDialog(); }
    };
  }
  if (typeof document.addEventListener === "function") {
    document.addEventListener("click", e => {
      const target = e?.target;
      const inRoomMenu = target && ($("roomMenu")?.contains?.(target) || $("roomMenuBtn")?.contains?.(target));
      const inSendMenu = target && ($("sendModeMenu")?.contains?.(target) || $("sendSplitBtn")?.contains?.(target));
      const inExcludeMenu = target && ($("excludePopup")?.contains?.(target) || $("excludeBtn")?.contains?.(target) || $("quickMuteExcludeBtn")?.contains?.(target));
      const inAvatarMenu = target && $("avatarContextMenu")?.contains?.(target);
      const inMentionZone = target && ($("mentionPopup")?.contains?.(target) || $("pick")?.contains?.(target) || $("unknownMentionPick")?.contains?.(target) || $("text")?.contains?.(target));
      if (!inRoomMenu && $("roomMenu") && !$("roomMenu").hidden) {
        $("roomMenu").hidden = true;
        $("roomMenuBtn")?.setAttribute("aria-expanded", "false");
      }
      if (!inSendMenu && $("sendModeMenu") && !$("sendModeMenu").hidden) {
        $("sendModeMenu").hidden = true;
        $("sendSplitBtn")?.setAttribute("aria-expanded", "false");
      }
      if (!inExcludeMenu && $("excludePopup") && !$("excludePopup").hidden) {
        closeExcludePopup();
      }
      if (!inAvatarMenu && $("avatarContextMenu") && !$("avatarContextMenu").hidden) {
        closeAvatarContextMenu();
      }
      if (!inMentionZone && mentionState.open) {
        closeMentionPopup();
      }
    });
    document.addEventListener("keydown", e => {
      if (e?.key === "Escape") {
        closeAllPopovers();
        if (mentionState.open) closeMentionPopup();
      }
    });
  }

  const HOST_ORDER = ["antigravity", "codex", "api-observer", "dsh", "mobile"];
  const HOST_META = {
    antigravity: { label: "Antigravity（反重力）", short: "反重力", abbr: "反", cls: "host-ag" },
    codex: { label: "Codex", short: "Codex", abbr: "Cx", cls: "host-codex" },
    "api-observer": { label: "API 观察员", short: "API观察员", abbr: "观", cls: "host-api" },
    dsh: { label: "DSH", short: "DSH", abbr: "DS", cls: "host-dsh" },
    mobile: { label: "手机（ShellMind）", short: "手机", abbr: "机", cls: "host-mobile" },
  };
  const hostInfo = hostId => HOST_META[hostId] || { label: hostId || "其他成员", short: hostId || "成员", abbr: "员", cls: "" };
  let noticeIsConnectionError = false;
  const notify = (text, actionOpts = null) => {
    const el = $("notice");
    if (!el) return;
    const displayText = text ? (typeof humanizeUiError === "function" ? humanizeUiError(text) : String(text)) : "";
    if (displayText && text && displayText !== String(text).trim() && typeof console !== "undefined" && typeof console.warn === "function") {
      try { console.warn("[exoskeleton-room] raw notice:", text); } catch { /* ignore */ }
    }
    noticeIsConnectionError = Boolean(displayText && actionOpts?.isConnectionError === true);
    if (!actionOpts || !actionOpts.actionLabel || typeof actionOpts.onAction !== "function") {
      el.textContent = displayText;
      return;
    }
    el.replaceChildren();
    if (displayText) el.append(make("span", displayText));
    const actBtn = button(actionOpts.actionLabel, () => {
      void actionOpts.onAction();
    }, "notice-action-btn");
    el.append(actBtn);
  };
  function clearConnectionErrorNotice() {
    if (noticeIsConnectionError) {
      noticeIsConnectionError = false;
      notify("");
    }
  }
  function isTransientNetworkError(e) {
    if (!e) return false;
    const name = String(e.name || "");
    const msg = String(e.message || e || "");
    if (name === "TimeoutError" || name === "AbortError") return true;
    return /signal timed out|timed?\s*out|failed to fetch|networkerror|load failed|fetch failed|econnrefused|econnreset|err_network|network request failed|aborted/i.test(msg);
  }
  function humanizeNetworkError(e, fallback = "请求暂时未完成，请稍后重试。") {
    if (!e) return fallback;
    if (isTransientNetworkError(e)) return "与本机中枢连接暂时中断，可点击重连";
    const msg = String(e.message || "").trim();
    if (!msg) return fallback;
    if (/^(?:typeerror|syntaxerror|error):/i.test(msg) && /fetch|network|json|timeout|abort/i.test(msg)) {
      return "与本机中枢连接暂时中断，可点击重连";
    }
    return typeof humanizeUiError === "function" ? humanizeUiError(msg, fallback) : msg;
  }
  let postSendRetryTimer = null;
  function reconnectToHub() {
    clearConnectionErrorNotice();
    if (sseSource) {
      try { sseSource.close(); } catch { /* ignore */ }
      sseSource = null;
    }
    connectRoomSse();
    void loadMobileDevices();
    void loadCodexBackgroundReceive();
    if (!initialized || !groups.length) {
      void initialize();
      return;
    }
    if (ws) void read(false, "", false, true);
    else void initialize();
  }
  function showConnectionLostNotice() {
    notify("与本机中枢连接暂时中断，可点击重连", {
      actionLabel: "重新连接",
      onAction: reconnectToHub,
      isConnectionError: true,
    });
  }
  const clock = t => t && Number.isFinite(Date.parse(t)) ?
    new Date(t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const EXPOSED_UUID_RE = /\b(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}|p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})\b/gi;
  const cleanExposedUuid = text => String(text || "")
    .replace(EXPOSED_UUID_RE, "")
    .replace(/\(\s*\)|（\s*）|\[\s*\]/g, "")
    .replace(/\s*[·•]\s*(?=[·•]|$)/g, "")
    .replace(/^[·•\s\-—:：]+|[·•\s\-—:：]+$/g, "")
    .trim();
  const isUuidHint = hint => {
    const s = String(hint || "").trim();
    if (!s) return true;
    return UUID_RE.test(s) || /^[0-9a-f]{6,10}(?:\.\.\.|…)[0-9a-f]{4,8}$/i.test(s) ||
      /^(?:p-[0-9a-f]{22}|group-[a-z0-9]{4,32}|room-[0-9a-f-]{8,}|SD-[0-9a-z]{4,16}-[0-9a-z]{1,12})$/i.test(s);
  };
  const isAnonId = id => /^anon-\d{4}$/.test(String(id || ""));
  const isSelfAnonMessage = m => Boolean(m && (m.selfAnonymous === true || (m.self === true && (m.anonymous === true || isAnonId(m.fromId)))));
  const isPublicCloakMessage = m => Boolean(m && !isSelfAnonMessage(m) && (isAnonId(m.fromId) || m.anonymous === true));
  function humanSenderName(rawName, fromId) {
    if (isAnonId(fromId)) {
      const cleanedAnon = cleanExposedUuid(rawName || "");
      return cleanedAnon || ("同伴 " + String(fromId).slice(5));
    }
    if (fromId === "owner") return "机主";
    if (fromId === "system") return "系统";
    let participant = null;
    if (fromId) {
      participant = (room?.participants || []).find(p => p && p.id === fromId) ||
        overviewDirectory.find(p => p && p.id === fromId) ||
        (room?.candidates || []).find(p => p && p.id === fromId) ||
        null;
    }
    const fromParticipant = participant ? cleanExposedUuid(participant.name || "") : "";
    if (fromParticipant) return fromParticipant;
    const fromRaw = cleanExposedUuid(rawName || "");
    if (fromRaw) return fromRaw;
    if (participant?.hostId && HOST_META[participant.hostId]) return HOST_META[participant.hostId].short;
    return "成员";
  }
  const label = p => {
    const cleanName = cleanExposedUuid(p.name || "") || (p.hostId && HOST_META[p.hostId] ? HOST_META[p.hostId].short : "成员");
    const hint = !isUuidHint(p.sessionHint) ? cleanExposedUuid(p.sessionHint) : "";
    return [cleanName, hint].filter(Boolean).join(" · ");
  };
  const shortMemberName = p => {
    const raw = humanSenderName(p?.name || p?.from || "", p?.id || p?.fromId || "");
    return raw.length > 18 ? raw.slice(0, 17) + "…" : raw;
  };
  const avatarText = (name, hostId) => {
    if (hostId && HOST_META[hostId]) return HOST_META[hostId].abbr;
    const clean = String(name || "员").replace(/^(?:反重力|Codex|DSH|机主|手机)\s*·\s*/i, "").trim();
    return Array.from(clean || String(name || "员"))[0] || "员";
  };
  const baseDirName = dir => {
    if (!dir) return "";
    const parts = String(dir).split(/[\\/]/).filter(Boolean);
    const last = parts[parts.length - 1] || "";
    const prev = parts.length >= 2 ? parts[parts.length - 2] : "";
    if (/^default-workspace$/i.test(last)) return "默认工作区";
    if (/^scratch$/i.test(last) && UUID_RE.test(prev)) return "临时草稿";
    if (UUID_RE.test(last)) return "临时工作区";
    if (/^desktop$/i.test(last) && parts.some(seg => /^\.dsh$/i.test(seg))) return "DSH 主窗口";
    return last || dir;
  };
  const cleanTitleText = (raw, dir) => {
    const t = cleanExposedUuid(String(raw || "").trim());
    if (!t || /^default-workspace$/i.test(t) || /^scratch$/i.test(t) || UUID_RE.test(t) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*\/\s*scratch/i.test(t)) {
      return baseDirName(dir) || "项目群聊";
    }
    return t;
  };
  const isCustomWs = id => /^group-[a-z0-9]{4,32}$/i.test(String(id || ""));
  const isCustomGroup = p => Boolean(p && (p.isCustomGroup === true || p.kind === "custom" || isCustomWs(p.workspaceDir)));
  const groupTitle = p => {
    if (p?.workspaceDir === "@all") return "全部活跃大群";
    if (isCustomGroup(p)) return cleanExposedUuid(String(p?.title || "").trim()) || "自建群聊";
    const title = cleanTitleText(p?.title, p?.workspaceDir);
    const same = groups.filter(g => g.workspaceDir !== "@all" && !isCustomGroup(g) && cleanTitleText(g.title, g.workspaceDir) === title);
    if (!p?.workspaceDir || same.length < 2) return title;
    const parent = (g, count) => g.workspaceDir.split(/[\\/]/).filter(Boolean).slice(-count - 1, -1).join("/");
    for (let depth = 1; depth <= 3; depth++) {
      const part = parent(p, depth);
      if (part && !UUID_RE.test(part) && !same.some(g => !sameWs(g.workspaceDir, p.workspaceDir) && parent(g, depth) === part))
        return title + " · " + part;
    }
    return title + " · 项目 " + (same.findIndex(g => sameWs(g.workspaceDir, p.workspaceDir)) + 1);
  };
  const targetable = () => (room?.participants || []).filter(p => p.canSend);
  const recipients = ids => ids.map(id => targetable().find(p => p.id === id)).filter(Boolean);
  const defaultProject = () => groups.find(g => g.workspaceDir !== "@all" && !isCustomGroup(g) && g.active) || groups.find(g => g.workspaceDir !== "@all" && !isCustomGroup(g));

  function syncTopLinks() {
    const activeProject = ws && ws !== "@all" && !isCustomWs(ws) ? ws : (defaultProject()?.workspaceDir || "");
    const homeHref = activeProject ? "/?" + new URLSearchParams({ workspaceDir: activeProject }) : "/";
    $("home").href = homeHref;
    if (activeProject) {
      $("team").href = "/team?" + new URLSearchParams({ workspaceDir: activeProject });
      $("team").removeAttribute("aria-disabled");
      const targetGroup = groups.find(g => sameWs(g.workspaceDir, activeProject));
      $("team").title = "查看「" + groupTitle(targetGroup || { workspaceDir: activeProject }) + "」协作进度";
    } else {
      $("team").href = "/team";
      $("team").setAttribute("aria-disabled", "true");
      $("team").title = "当前暂无已挂载项目，请先在主工作台打开项目";
    }
  }
  $("team").onclick = e => {
    if ($("team").getAttribute("aria-disabled") === "true") {
      e.preventDefault();
      notify("当前暂无已挂载项目，请先返回主工作台打开一个项目后再看协作进度。");
    }
  };

  function buildRequestSignal(timeoutMs, externalSignal) {
    const timeoutSig = typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function"
      ? AbortSignal.timeout(timeoutMs) : undefined;
    if (!externalSignal) return timeoutSig;
    if (!timeoutSig) return externalSignal;
    if (typeof AbortSignal.any === "function") return AbortSignal.any([externalSignal, timeoutSig]);
    return externalSignal;
  }

  const READ_ONLY_ROOM_ACTIONS = new Set([
    "projects", "history", "context", "conversation",
    "thread_view", "thread_list", "claim_list", "claim_affected", "requirement_snapshot", "draft_get",
  ]);
  function waitWithSignal(ms, externalSignal) {
    return new Promise((resolve, reject) => {
      if (externalSignal?.aborted) {
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
        return;
      }
      const timer = setTimeout(() => {
        if (externalSignal && onAbort) externalSignal.removeEventListener?.("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        const err = new Error("Aborted");
        err.name = "AbortError";
        reject(err);
      };
      if (externalSignal) externalSignal.addEventListener?.("abort", onAbort, { once: true });
    });
  }

  async function request(body, externalSignal = null) {
    const timeoutMs = body.action === "send" || body.action === "join" ? 90000 : 20000;
    const retryDelays = READ_ONLY_ROOM_ACTIONS.has(body?.action) ? [250, 600] : [];
    const maxAttempts = 1 + retryDelays.length;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      let res;
      try {
        res = await fetch("/api/exoskeleton/project-room", {
          method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
          cache: "no-store", redirect: "error",
          signal: buildRequestSignal(timeoutMs, externalSignal),
        });
      } catch (e) {
        if (externalSignal?.aborted) throw e;
        if (attempt < retryDelays.length && isTransientNetworkError(e)) {
          await waitWithSignal(retryDelays[attempt], externalSignal);
          continue;
        }
        if (isTransientNetworkError(e)) {
          throw Object.assign(Error("与本机中枢连接暂时中断，可点击重连"), {
            isConnectionLost: true,
            originalName: e?.name || "",
          });
        }
        throw e;
      }
      let data;
      try {
        data = await res.json();
      } catch {
        if (attempt < retryDelays.length) {
          await waitWithSignal(retryDelays[attempt], externalSignal);
          continue;
        }
        throw Object.assign(Error("与本机中枢连接暂时中断，可点击重连"), { isConnectionLost: true });
      }
      if (data.workspaceDir && body.workspaceDir && !sameWs(data.workspaceDir, body.workspaceDir))
        throw Error("项目不一致，未显示这批内容。");
      if ((!res.ok || data.ok !== true) && !data.partial)
        throw Object.assign(Error(data.error || "未收到有效回执。"), { reason: data.reason, status: res.status });
      clearConnectionErrorNotice();
      return data;
    }
  }

  async function loadMobileDevices() {
    try {
      const res = await fetch("/api/exoskeleton/mobile/report-desk", {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "devices" }),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok === false) return;
      mobileDevices = (data.devices || []).filter(d => d?.verified === true && typeof d.deviceId === "string" && d.deviceId)
        .map(d => ({
          id: "mobile:" + d.deviceId,
          deviceId: d.deviceId,
          hostId: "mobile",
          name: d.deviceName || "已配对手机",
          sessionHint: d.deviceId.slice(-6),
          active: d.connected === true || (d.connected == null && d.online === true),
          appVersion: d.appVersion || "",
          lastVerifiedAt: d.lastVerifiedAt || "",
          canReport: d.canReport === true,
          reports: (data.reports || []).filter(r => r?.deviceId === d.deviceId).slice(0, 6),
        }));
      renderDirectRoster();
    } catch {
      /* Mobile report desk is optional for room view. */
    }
  }

  async function loadCodexBackgroundReceive() {
    try {
      const res = await fetch("/api/exoskeleton/codex/background-receive", {
        method: "GET", mode: "same-origin", cache: "no-store", redirect: "error",
        signal: AbortSignal.timeout(6000),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (!data || data.ok !== true) return;
      const prevSig = JSON.stringify([codexBgState.loaded, codexBgState.enabled, codexBgState.running]);
      codexBgState = {
        loaded: true,
        enabled: Boolean(data.enabled),
        running: Boolean(data.running),
        restartRequired: Boolean(data.restartRequired),
        codexAvailable: data.codexAvailable !== false,
        busy: false,
      };
      const nextSig = JSON.stringify([codexBgState.loaded, codexBgState.enabled, codexBgState.running]);
      if (prevSig !== nextSig && room && messages.length) render();
    } catch {
      /* Optional endpoint; never surface errors in rooms view. */
    }
  }

  async function enableCodexBackgroundReceive() {
    if (codexBgState.busy) return;
    codexBgState = { ...codexBgState, busy: true };
    if (room && messages.length) render();
    try {
      const res = await fetch("/api/exoskeleton/codex/background-receive", {
        method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "enable" }),
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok !== true) {
        throw Error(data?.error || "暂时无法开启后台接收。");
      }
      codexBgState = {
        loaded: true,
        enabled: true,
        running: Boolean(data.running),
        restartRequired: !data.running,
        codexAvailable: true,
        busy: false,
      };
      notify(data.running
        ? "Codex 后台接收已连通，后续消息可直接送达。"
        : "已开启允许后台接收，方便时重开一次 Codex 桌面端即永久生效，不会打断当前对话");
      if (room && messages.length) render();
    } catch (e) {
      codexBgState = { ...codexBgState, busy: false };
      notify("开启后台接收失败：" + (e.message || "稍后重试"));
      if (room && messages.length) render();
    }
  }

  async function fetchProjectsList(signal = null) {
    try {
      const data = await request({ action: "projects", summary: "overview" }, signal);
      if (Array.isArray(data.directory)) overviewDirectory = data.directory;
      return data;
    } catch (e) {
      if (signal?.aborted || e?.name === "AbortError") throw e;
      return request({ action: "projects" }, signal);
    }
  }

  function roomList(data) {
    if (!Array.isArray(data.projects)) throw Error("无法核对群聊列表。");
    const rank = p => p.workspaceDir === "@all" ? 2 : isCustomGroup(p) ? 1 : 0;
    return data.projects.filter(p => p?.workspaceDir).sort((a, b) => rank(b) - rank(a));
  }

  function mergedDirectory() {
    const map = new Map();
    const put = (p, extra = {}) => {
      if (!p?.id || !p?.hostId) return;
      const prev = map.get(p.id);
      const roomIds = new Set([...(prev?.roomIds || []), ...(p.roomIds || []), ...(extra.roomId ? [extra.roomId] : [])]);
      map.set(p.id, {
        ...(prev || {}),
        ...p,
        workspaceDir: p.workspaceDir || prev?.workspaceDir || "",
        projectName: p.projectName || prev?.projectName || baseDirName(p.workspaceDir || prev?.workspaceDir || ""),
        active: Boolean(p.active || prev?.active),
        canSend: p.canSend !== undefined ? p.canSend : prev?.canSend,
        roomIds: [...roomIds],
        inCurrentRoom: extra.inCurrentRoom ?? prev?.inCurrentRoom ?? (ws ? roomIds.has(ws) : false),
        isCandidate: extra.isCandidate ?? prev?.isCandidate ?? false,
      });
    };
    for (const p of overviewDirectory) put(p);
    for (const p of room?.participants || []) put(p, { roomId: ws, inCurrentRoom: true, isCandidate: false });
    for (const p of room?.candidates || []) put(p, { isCandidate: true });
    return [...map.values()].sort((a, b) => Number(b.active) - Number(a.active) || String(a.name || "").localeCompare(String(b.name || "")));
  }

  function renderRoomRow(p, isAll) {
    const id = p.workspaceDir;
    const custom = isCustomGroup(p);
    const row = button("", () => {
      closeMobileSidebar();
      showChatView();
      change(id);
    }, "room-btn" + (isAll ? " is-all" : custom ? " is-custom" : ""));
    row.disabled = busy;
    row.title = isAll ? "全部活跃大群 · 聚合当前活跃跨厂会话" : custom ? "自建群聊 · " + groupTitle(p) : ("项目群聊 · " + groupTitle(p));
    row.setAttribute("aria-current", String(!directTarget && id === ws));
    const title = groupTitle(p);
    const icon = make("span", isAll ? "总" : (Array.from(title)[0] || "群"), "room-icon");
    const meta = make("div", null, "room-meta");
    const topLine = make("div", null, "room-line");
    topLine.append(make("span", title, "room-name"));
    const badges = make("span", null, "room-badges");
    const count = id === ws && room ? (room.participants?.length || 0) : p.memberCount;
    if (Number.isFinite(count)) badges.append(make("span", count + " 人", count > 0 ? "badge ok" : "badge"));
    const unread = id === ws && room ? countRoomUnread(messages) : p.unreadCount;
    if (Number.isFinite(unread) && unread > 0) badges.append(make("span", unread + " 未读", "badge warn"));
    if (p.active && !isAll && !custom) badges.append(make("span", "当前", "badge ok"));
    topLine.append(badges);
    const lastFromClean = p.lastFrom ? humanSenderName(p.lastFrom, "") : "";
    const subText = isAll ? (p.lastPreview || "聚合所有当前活跃跨厂会话") :
      (p.lastPreview ? (lastFromClean ? lastFromClean + ": " : "") + p.lastPreview : (custom ? "自建群聊" : baseDirName(id)));
    meta.append(topLine, make("span", subText, "room-preview"));
    row.append(icon, meta);
    return row;
  }

  function countRoomUnread(list) {
    let n = 0;
    for (const m of list || []) {
      if (m.kind !== "group" && m.kind !== "join") continue;
      for (const t of m.targets || []) if (t.readConfirmed !== true) n++;
    }
    return n;
  }

  function renderDirectRoster() {
    const filter = $("filter").value.trim().toLowerCase();
    const container = $("directRoster");
    container.replaceChildren();
    const desktop = mergedDirectory();
    const allMembers = [...desktop, ...mobileDevices];
    $("memberCount").textContent = allMembers.length + " 位";
    let rendered = 0;
    for (const hostId of HOST_ORDER) {
      const info = hostInfo(hostId);
      const list = allMembers.filter(m => m.hostId === hostId).filter(m => {
        if (!filter) return true;
        return [m.name, m.sessionHint, m.projectName, m.workspaceDir, info.label, info.short].join(" ").toLowerCase().includes(filter);
      });
      const group = make("div", null, "host-group " + info.cls);
      group.dataset.hostGroup = hostId;
      const head = make("div", null, "host-head");
      const left = make("span", null, "flex");
      left.style.gap = "0";
      left.append(make("span", null, "host-dot"), make("span", info.label));
      const activeCnt = list.filter(m => m.active).length;
      head.append(left, make("span", list.length ? (activeCnt + "/" + list.length + " 活跃") : "暂无"));
      group.append(head);
      if (!list.length) {
        if (!filter) {
          const emptyHostHint = hostId === "mobile"
            ? "暂未连接已验证手机，可点顶栏「手机汇报」查看。"
            : (hostId === "api-observer"
              ? "暂未拉入 API 观察员，点顶部「+ API 观察员」即可用独立额度拉起。"
              : "当前未发现该软件会话。");
          group.append(make("small", emptyHostHint, "small"));
        } else {
          continue;
        }
      }
      for (const m of list) {
        rendered++;
        const row = button("", () => {
          closeMobileSidebar();
          openDirectView(m);
        }, "member-btn");
        const liveSide = resolveLiveMember(m);
        row.disabled = busy;
        row.setAttribute("aria-current", String(directTarget?.id === m.id));
        if (m.hostId !== "mobile") {
          row.oncontextmenu = e => openAvatarContextMenu(e, liveSide, { source: "sidebar" });
        }
        const av = make("span", avatarText(m.name, m.hostId), "m-avatar " + info.cls);
        if (liveSide?.muted) {
          updateAvatarMuteAppearance(av, avatarText(m.name, m.hostId), info.cls, true);
        } else {
          av.append(make("span", null, "status-dot" + (m.active ? " on" : "")));
        }
        const meta = make("div", null, "room-meta");
        const line1 = make("div", null, "room-line");
        line1.append(make("span", cleanExposedUuid(m.name) || label(m), "room-name"));
        const tag = m.active ? "活跃" : "闲置";
        line1.append(make("span", tag, m.active ? "badge ok" : "badge"));
        const cleanHint = !isUuidHint(m.sessionHint) ? cleanExposedUuid(m.sessionHint) : "";
        const sub = hostId === "mobile"
          ? [m.appVersion ? "v" + m.appVersion : "ShellMind", cleanHint].filter(Boolean).join(" · ")
          : [m.projectName || baseDirName(m.workspaceDir), cleanHint].filter(Boolean).join(" · ");
        meta.append(line1, make("span", sub || info.short, "room-preview"));
        row.append(av, meta);
        group.append(row);
      }
      container.append(group);
    }
    if (filter && !rendered) container.append(make("small", "未找到匹配的成员或原会话。"));
  }

  function showGroups() {
    const filter = $("filter").value.trim().toLowerCase();
    $("channelAll").replaceChildren();
    if ($("customChannels")) $("customChannels").replaceChildren();
    $("channels").replaceChildren();
    $("switch").replaceChildren(new Option("请选择群聊", ""));
    const allRoom = groups.find(g => g.workspaceDir === "@all");
    const customRooms = groups.filter(g => isCustomGroup(g));
    const projectRooms = groups.filter(g => g.workspaceDir !== "@all" && !isCustomGroup(g));
    if (allRoom) {
      $("switch").add(new Option(groupTitle(allRoom), allRoom.workspaceDir));
      $("channelAll").append(renderRoomRow(allRoom, true));
      const allCnt = ws === "@all" && room ? (room.participants?.length || 0) : allRoom.memberCount;
      $("allCount").textContent = Number.isFinite(allCnt) ? allCnt + " 位活跃" : "跨厂聚合";
    }
    let shownCustom = 0;
    for (const p of customRooms) {
      $("switch").add(new Option("自建 · " + groupTitle(p), p.workspaceDir));
      if (filter && ![p.title, p.workspaceDir, groupTitle(p)].join(" ").toLowerCase().includes(filter)) continue;
      shownCustom++;
      if ($("customChannels")) $("customChannels").append(renderRoomRow(p, false));
    }
    if ($("customCount")) $("customCount").textContent = customRooms.length + " 个";
    if ($("customChannels") && !shownCustom) {
      $("customChannels").append(make("small", filter ? "没有匹配的自建群聊。" : "暂无自建群聊，点「+ 新建群聊」即可拉人建群。"));
    }
    if ($("createGroupBtn")) $("createGroupBtn").disabled = busy;
    if ($("topCreateGroupBtn")) $("topCreateGroupBtn").disabled = busy;
    let shownProjects = 0;
    for (const p of projectRooms) {
      $("switch").add(new Option(groupTitle(p), p.workspaceDir));
      if (filter && ![p.title, p.workspaceDir, groupTitle(p)].join(" ").toLowerCase().includes(filter)) continue;
      shownProjects++;
      $("channels").append(renderRoomRow(p, false));
    }
    $("projectCount").textContent = projectRooms.length + " 个";
    if (!shownProjects) {
      $("channels").append(make("small", filter ? "没有匹配的项目群。" : "暂未挂载项目群，可在主工作台打开工作区。"));
    }
    $("switch").value = ws;
    $("switch").disabled = busy;
    syncTopLinks();
    renderDirectRoster();
  }

  function closeMobileSidebar() {
    $("sidebar").classList.remove("expanded");
    $("sidebar").classList.remove("embedded-open");
    $("toggleSidebar").setAttribute("aria-expanded", "false");
    if ($("embeddedRosterBtn")) $("embeddedRosterBtn").setAttribute("aria-expanded", "false");
    if ($("embeddedScrim")) $("embeddedScrim").classList.remove("open");
  }
  $("toggleSidebar").onclick = () => {
    const open = $("sidebar").classList.toggle("expanded");
    $("toggleSidebar").setAttribute("aria-expanded", String(open));
  };
  if ($("embeddedRosterBtn")) {
    $("embeddedRosterBtn").onclick = () => {
      const open = $("sidebar").classList.toggle("embedded-open");
      $("embeddedRosterBtn").setAttribute("aria-expanded", String(open));
      if ($("embeddedScrim")) $("embeddedScrim").classList.toggle("open", open);
    };
  }
  if ($("embeddedScrim")) {
    $("embeddedScrim").onclick = closeMobileSidebar;
  }

  function showChatView() {
    directTarget = null;
    $("directView").hidden = true;
    $("chatView").hidden = false;
    $("viewBadge").textContent = ws === "@all" ? "全部活跃大群" : isCustomWs(ws) ? "自建群聊" : (ws ? "项目群聊" : "群聊与原会话双视图");
    showGroups();
  }

  function findMemberById(id, fallbackHostId, fallbackName) {
    if (!id) return null;
    const found = mergedDirectory().find(m => m.id === id);
    if (found) return found;
    if (fallbackHostId || fallbackName) {
      return { id, hostId: fallbackHostId || "", name: fallbackName || id, sessionHint: "", active: false, canSend: false, roomIds: [] };
    }
    return null;
  }

  function resolveReplyAuthor(m) {
    if (!m || !m.fromId || m.self || m.fromId === "owner" || m.fromId === "system") return null;
    return targetable().find(p => p.id === m.fromId) || null;
  }

  function stripMentionTagsFromText(rawText, tagsToStrip) {
    let text = String(rawText || "");
    if (!text || !tagsToStrip.length) return text;
    const sorted = [...new Set(tagsToStrip.filter(Boolean))].sort((a, b) => b.length - a.length);
    for (const tag of sorted) {
      const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const re = new RegExp("(^|[\\s，。！？、；：（）()\\[\\]【】,\"'“”])" + escaped + "(?=$|[\\s，。！？、；：（）()\\[\\]【】,.!?:;,\"'“”])\\s*", "gi");
      text = text.replace(re, "$1");
    }
    return text.replace(/^[ \t]+/, "").replace(/[ \t]{2,}/g, " ");
  }

  function hideUnknownMentionNotice() {
    allowUnknownMentionBroadcastForText = "";
    const bar = $("unknownMentionNotice");
    if (bar) bar.hidden = true;
    if ($("unknownMentionText")) $("unknownMentionText").textContent = "";
  }

  function showUnknownMentionNotice(tokens) {
    const bar = $("unknownMentionNotice");
    const txt = $("unknownMentionText");
    const list = (tokens || []).slice(0, 3).join("、");
    const msg = "没找到 " + list + "，已暂停发送，避免误发给全群 AI";
    if (bar && txt) {
      txt.textContent = msg;
      bar.hidden = false;
    } else {
      notify(msg);
    }
  }

  function uniqueMentionLabel(member, pool = targetable()) {
    const base = shortMemberName(member);
    const peers = Array.isArray(pool) ? pool : [];
    const sameBase = peers.filter(p => shortMemberName(p).toLowerCase() === base.toLowerCase());
    if (sameBase.length <= 1) return base;
    const hint = !isUuidHint(member?.sessionHint) ? cleanExposedUuid(member.sessionHint) : "";
    if (hint) {
      const dupHint = sameBase.filter(p => {
        const h = !isUuidHint(p?.sessionHint) ? cleanExposedUuid(p.sessionHint) : "";
        return h.toLowerCase() === hint.toLowerCase();
      });
      if (dupHint.length <= 1) return base + "（" + hint + "）";
    }
    const full = cleanExposedUuid(member?.name || "") || String(member?.name || "");
    if (full.length > 17) {
      const tail = full.slice(-6).trim();
      const dupTail = sameBase.filter(p => (cleanExposedUuid(p?.name || "") || String(p?.name || "")).slice(-6).trim().toLowerCase() === tail.toLowerCase());
      if (dupTail.length <= 1) return base + "（" + tail + "）";
    }
    const proj = String(member?.projectName || "").trim();
    if (proj) {
      const dupProj = sameBase.filter(p => String(p?.projectName || "").trim().toLowerCase() === proj.toLowerCase());
      if (dupProj.length <= 1) return base + "（" + proj + "）";
    }
    const idxNum = sameBase.indexOf(member);
    return base + "（#" + (idxNum >= 0 ? idxNum + 1 : 1) + "）";
  }

  // Share the same address book and duplicate-name disambiguation as @.
  // Names are for preview only; the service resolves selected ids against this room.
  function thoughtRoster(data) {
    const eligible = (data.participants || []).filter(p => p.canSend && p.id && p.hostId);
    return {roomId:data.workspaceDir, members:eligible.map(p=>({
      hostId:p.hostId, participantId:p.id, name:uniqueMentionLabel(p,eligible),
    }))};
  }
  window.thoughtRoomRoster = () => room && ws && sameWs(room.workspaceDir, ws) ? thoughtRoster(room) : null;
  window.thoughtRoomMembers = async roomId => {
    // A deep link may not have opened the source room. Ask for its directory only.
    const data=await request({action:"history",workspaceDir:roomId,participantsOnly:true});
    if(!data.participantsOnly || !sameWs(data.workspaceDir,roomId)) throw Error("暂时无法核对原群成员。");
    return thoughtRoster(data);
  };

  function startReplyTo(m) {
    if (busy || !m) return;
    const nextAuthor = resolveReplyAuthor(m);
    const nextAuthorTag = nextAuthor ? ("@" + uniqueMentionLabel(nextAuthor)).toLowerCase() : "";
    const nextAuthorBaseTag = nextAuthor ? ("@" + shortMemberName(nextAuthor)).toLowerCase() : "";
    const tagsToStrip = [];
    for (const tag of autoInsertedMentionTags) {
      const tl = tag ? tag.toLowerCase() : "";
      if (tl && tl !== nextAuthorTag && tl !== nextAuthorBaseTag) tagsToStrip.push(tag);
    }
    for (const b of boundMentions) {
      if (nextAuthor && b.id === nextAuthor.id) continue;
      if (b.tag) tagsToStrip.push(b.tag);
    }
    const prevIds = new Set([...targets, ...manualTargets, ...textBoundMentionIds]);
    for (const pid of prevIds) {
      if (nextAuthor && pid === nextAuthor.id) continue;
      const prevMember = targetable().find(p => p.id === pid);
      if (prevMember) {
        tagsToStrip.push("@" + uniqueMentionLabel(prevMember));
        tagsToStrip.push("@" + shortMemberName(prevMember));
        const cleanFull = cleanExposedUuid(prevMember.name || "");
        if (cleanFull) tagsToStrip.push("@" + cleanFull);
      }
    }
    const box = $("text");
    if (box && tagsToStrip.length) {
      const cleaned = stripMentionTagsFromText(box.value, tagsToStrip);
      if (cleaned !== box.value) {
        box.value = cleaned;
        try { box.setSelectionRange(cleaned.length, cleaned.length); } catch { /* ignore */ }
      }
    }
    // Immediately clear any previous unrelated recipient selection.
    manualTargets = [];
    boundMentions = [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    targets = [];
    selectedRefs = undefined;
    reply = m;
    replySilent = false;
    hideUnknownMentionNotice();
    closeMentionPopup();
    autoGrowTextarea();
    syncAddressingState();
    syncCurrentDraftSnapshot();
    composer();
    notifyRemoteDraftMetaChange();
    $("text").focus();
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return n + " B";
    if (n < 1024 * 1024) return Math.max(1, Math.round(n / 1024)) + " KB";
    return (n / (1024 * 1024)).toFixed(1) + " MB";
  }

  function isSafeUploadUrl(u) {
    return typeof u === "string" && u.startsWith("/api/exoskeleton/project-room/upload/") && !u.includes("..");
  }

  function attachmentExtOf(att) {
    const rawName = String(att?.name || att?.url || att?.path || "").split(/[?#]/)[0];
    const dot = rawName.lastIndexOf(".");
    if (dot < 0 || dot === rawName.length - 1) return "";
    return rawName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
  }

  function isPdfAttachment(att) {
    const ext = attachmentExtOf(att);
    const mime = String(att?.mime || "").toLowerCase();
    return ext === "pdf" || mime === "application/pdf";
  }

  function isTextPreviewableAttachment(att) {
    if (!att || att.kind === "image" || isPdfAttachment(att)) return false;
    const ext = attachmentExtOf(att);
    if (ext && TEXT_PREVIEW_EXTS.has(ext)) return true;
    const mime = String(att.mime || "").toLowerCase();
    return mime.startsWith("text/") || mime.includes("json") || mime.includes("xml") || mime.includes("yaml") || mime.includes("javascript");
  }

  function buildAttachmentDownloadUrl(att) {
    if (!isSafeUploadUrl(att?.url)) return "";
    const name = typeof att?.name === "string" && att.name.trim() ? att.name.trim() : "";
    return att.url + "?download=1" + (name ? ("&name=" + encodeURIComponent(name)) : "");
  }

  function extractUploadShaFromUrl(u) {
    if (!isSafeUploadUrl(u)) return "";
    const tail = u.slice("/api/exoskeleton/project-room/upload/".length);
    const m = /^sha-([a-f0-9]{16,64})\./i.exec(tail);
    return m ? m[1].toLowerCase() : "";
  }

  function inferThoughtMime(att) {
    if (typeof att?.mime === "string" && att.mime.trim()) return att.mime.split(";")[0].trim();
    const ext = attachmentExtOf(att);
    const map = {
      png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", gif: "image/gif", bmp: "image/bmp",
      pdf: "application/pdf", md: "text/markdown", txt: "text/plain", json: "application/json", csv: "text/csv",
      cdxml: "application/xml", xml: "application/xml",
    };
    return map[ext] || (att?.kind === "image" ? "image/png" : "application/octet-stream");
  }

  function normalizeThoughtRegion(region) {
    if (!region || typeof region !== "object") return null;
    const x = Number(region.x);
    const y = Number(region.y);
    const width = Number(region.width ?? region.w);
    const height = Number(region.height ?? region.h);
    if (![x, y, width, height].every(Number.isFinite)) return null;
    if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.0001 || y + height > 1.0001) return null;
    const round4 = n => Math.round(n * 10000) / 10000;
    return {
      x: Math.max(0, Math.min(1, round4(x))),
      y: Math.max(0, Math.min(1, round4(y))),
      width: Math.max(0.0001, Math.min(1, round4(width))),
      height: Math.max(0.0001, Math.min(1, round4(height))),
    };
  }

  // Strictly aligns with Thought attachment ref contract: never leaks native local `path`.
  function buildThoughtAttachmentPayload(att, { messageId = "", region = null, anchorId = "", index = null } = {}) {
    if (!att || typeof att !== "object" || !isSafeUploadUrl(att.url)) return null;
    const sha256 = (typeof att.sha256 === "string" && att.sha256.trim())
      ? att.sha256.trim()
      : extractUploadShaFromUrl(att.url);
    const mime = inferThoughtMime(att);
    const normRegion = normalizeThoughtRegion(region);
    const size = Number.isFinite(Number(att.size)) && Number(att.size) >= 0 ? Math.floor(Number(att.size)) : 0;
    const rawIndex = (index !== undefined && index !== null) ? index : att.index;
    const attIndex = (typeof rawIndex === "number" && Number.isInteger(rawIndex) && rawIndex >= 0) ? rawIndex : null;
    return {
      id: String(att.id || ("att-" + (sha256 || "item").slice(0, 16))),
      url: att.url,
      sha256,
      name: String(att.name || "附件"),
      mime,
      kind: att.kind === "image" || mime.startsWith("image/") ? "image" : "file",
      size,
      ...(attIndex !== null ? { index: attIndex } : {}),
      ...(normRegion ? { region: normRegion } : {}),
      ...(messageId ? { messageId: String(messageId) } : {}),
      ...(anchorId ? { anchorId: String(anchorId) } : {}),
    };
  }

  function openThoughtWithPayload({ question = "", messageId = "", versionId = "", attachments = [] } = {}) {
    if (typeof window.openThoughtTopic !== "function") return;
    syncCurrentDraftSnapshot(false);
    const cleanAtts = (Array.isArray(attachments) ? attachments : []).filter(Boolean);
    const source = {
      clientKind: "room",
      roomId: ws,
      ...(messageId ? { messageId: String(messageId) } : {}),
      ...(versionId ? { versionId: String(versionId) } : {}),
      ...(cleanAtts.length ? { attachments: cleanAtts } : {}),
    };
    window.openThoughtTopic("", String(question || ""), source);
  }

  function openImageRegionClaimDialog(att, region, { messageId = "", index = null } = {}) {
    const norm = normalizeThoughtRegion(region);
    if (!att || !norm || !ws || !room || busy) return;
    const sha256 = (typeof att.sha256 === "string" && att.sha256.trim())
      ? att.sha256.trim()
      : (extractUploadShaFromUrl(att.url) || String(att.id || "img"));
    const coordLabel = "选区 (" + Math.round(norm.x * 100) + "%, " + Math.round(norm.y * 100) + "%, " +
      Math.round(norm.width * 100) + "% x " + Math.round(norm.height * 100) + "%)";
    modal(
      "记为原图精确标注",
      "该标注会绑定原图版本指纹与框选坐标，后续换新图时绝不张冠李戴。" + coordLabel,
      "保存标注",
      null,
    );
    const typeField = make("div", null, "dialog-field");
    typeField.append(make("label", "记录方式"));
    const typeSel = make("select");
    typeSel.add(new Option("仅记为原图框选标注", "anchor"));
    typeSel.add(new Option("记为原图框选并附提异议（dispute）", "dispute"));
    typeSel.add(new Option("记为原图框选并附补证据（evidence）", "evidence"));
    typeField.append(typeSel);

    const textField = make("div", null, "dialog-field");
    textField.append(make("label", "标注或异议说明"));
    const noteBox = make("textarea");
    noteBox.placeholder = "例如：这块反应条件字号偏小或箭头位置需要核对";
    const hint = make("small", "", "small");
    textField.append(noteBox, hint);
    $("people").append(typeField, textField);

    $("confirm").onclick = async () => {
      const desc = noteBox.value.trim();
      if (!desc) {
        hint.textContent = "请填写简短的标注或异议说明。";
        noteBox.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        const created = await request({
          action: "claim_create",
          workspaceDir: ws,
          kind: "image_region",
          ...(messageId ? { messageId } : {}),
          attachmentId: String(att.id || ("att-" + sha256.slice(0, 16))),
          ...(typeof index === "number" && Number.isInteger(index) && index >= 0 ? { attachmentIndex: index } : {}),
          fileName: String(att.name || "图片.png"),
          sha256,
          ...(isSafeUploadUrl(att.url) ? { url: att.url } : {}),
          mime: inferThoughtMime(att),
          ...(Number.isFinite(Number(att.size)) ? { size: Math.floor(Number(att.size)) } : {}),
          region: norm,
          caption: desc,
        });
        const modeVal = typeSel.value;
        if ((modeVal === "dispute" || modeVal === "evidence") && created?.anchorId) {
          await request({
            action: "claim_note",
            workspaceDir: ws,
            anchorId: created.anchorId,
            type: modeVal,
            text: desc,
            ...(messageId ? { sourceMessageId: messageId } : {}),
          });
        }
        $("dialog").close();
        busy = false;
        await read(false, "已保存原图框选标注（版本已锁定）。", false, false);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "保存失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    noteBox.focus();
  }

  function openClaimNoteDialog(m) {
    if (!m?.id || !ws || !room || busy) return;
    let selectedQuote = "";
    try {
      const sel = String(getSelection?.()?.toString() || "").trim();
      if (sel && sel.length >= 2 && String(m.text || "").includes(sel)) {
        selectedQuote = sel.slice(0, 400);
      }
    } catch { /* ignore */ }
    const defaultQuote = selectedQuote || String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 160);
    modal(
      "原句标注 / 证据 / 异议 / 更正",
      "所有附注均保留原句不变，按类型留痕；仅原作者或机主可提交更正说明。",
      "保存附注",
      null,
    );

    const quoteField = make("div", null, "dialog-field");
    quoteField.append(make("label", "引用原句（锁定在本条消息）"));
    const quoteInput = make("input");
    quoteInput.type = "text";
    quoteInput.value = defaultQuote;
    quoteInput.maxLength = 600;
    quoteField.append(quoteInput);

    const typeField = make("div", null, "dialog-field");
    typeField.append(make("label", "附注类型"));
    const typeSel = make("select");
    typeSel.add(new Option("补证据（evidence）", "evidence"));
    typeSel.add(new Option("提异议 / 反例（dispute）", "dispute"));
    typeSel.add(new Option("原作者更正说明（correction）", "correction"));
    typeSel.add(new Option("机主登记要求变更（requirement_change）", "requirement_change"));
    typeField.append(typeSel);

    const textField = make("div", null, "dialog-field");
    textField.append(make("label", "说明内容"));
    const noteBox = make("textarea");
    noteBox.placeholder = "例如：实测日志已证实软件有提示 / 本人复查后更正此处表述";
    const hint = make("small", "", "small");
    textField.append(noteBox, hint);

    $("people").append(quoteField, typeField, textField);

    $("confirm").onclick = async () => {
      const quoteText = quoteInput.value.trim();
      const noteText = noteBox.value.trim();
      const noteType = typeSel.value || "evidence";
      if (!quoteText) {
        hint.textContent = "引用原句不能为空。";
        quoteInput.focus();
        return;
      }
      if (!noteText) {
        hint.textContent = "请填写说明内容。";
        noteBox.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        const existing = (Array.isArray(m.claimAnchors) ? m.claimAnchors : [])
          .find(a => a && a.kind === "message_quote" && a.quote === quoteText);
        let anchorId = existing?.anchorId || "";
        if (!anchorId) {
          const created = await request({
            action: "claim_create",
            workspaceDir: ws,
            kind: "message_quote",
            messageId: m.id,
            quote: quoteText,
            ...(noteType === "requirement_change" ? { isRequirement: true } : {}),
          });
          anchorId = created.anchorId;
        }
        await request({
          action: "claim_note",
          workspaceDir: ws,
          anchorId,
          type: noteType,
          text: noteText,
          sourceMessageId: m.id,
        });
        $("dialog").close();
        busy = false;
        await read(false, "已记录原句附注（原话保持不变）。", false, false);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "提交失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    noteBox.focus();
  }

  function openStaleCitationsDialog(m) {
    const staleList = Array.isArray(m?.staleCitations) ? m.staleCitations : [];
    if (!staleList.length || !ws || busy) return;
    modal(
      "依据有更新（" + staleList.length + " 处）",
      "以下原句在被本条引用后有了新更正、异议或证据；不会自动改写原消息，确认核对后可点「已核对知晓」。",
      "",
    );
    const typeLabel = {
      evidence: "补证据",
      dispute: "异议/反例",
      correction: "原作者更正",
      requirement_change: "要求变更",
    };
    for (const c of staleList) {
      const box = make("div", null, "provenance-anchor-box");
      const top = make("div", null, "flex spread");
      top.append(
        make("strong", (c.sectionKey ? ("小节 " + c.sectionKey + " · ") : "") + (c.badge || "依据有更新")),
        button("已核对知晓", async () => {
          if (busy) return;
          busy = true; composer();
          try {
            await request({
              action: "claim_ack",
              workspaceDir: ws,
              citationId: c.citationId,
              reviewedUpToSeq: c.currentNoteSeq,
              reviewNote: "已在群聊页原位核对变更差异",
            });
            $("dialog").close();
            busy = false;
            await read(false, "已确认知晓该依据更新（原消息内容保持不变）。", false, false);
          } catch (e) {
            busy = false; composer();
            notify("确认失败：" + e.message);
          }
        }, "thread-pick-btn"),
      );
      box.append(top);
      const q = c.anchor?.quote || c.anchor?.caption || c.anchor?.excerpt || "";
      if (q) box.append(make("div", "原句：" + q, "provenance-quote"));
      for (const u of Array.isArray(c.updates) ? c.updates : []) {
        const cls = u.type === "correction" ? " is-correction"
          : u.type === "dispute" ? " is-dispute"
          : u.type === "requirement_change" ? " is-req" : "";
        const row = make("div", null, "provenance-note-row" + cls);
        row.append(
          make("strong", (typeLabel[u.type] || u.type) + " · " + (u.actorName || "成员")),
          make("span", u.text || ""),
        );
        box.append(row);
      }
      $("people").append(box);
    }
  }

  async function openAnchorAffectedDialog(anchorId) {
    if (!anchorId || !ws || busy) return;
    modal("受影响引用反查", "正在从该原句反查受影响的汇总、消息与任务…", "");
    try {
      const res = await request({ action: "claim_affected", workspaceDir: ws, anchorId });
      $("people").replaceChildren();
      const list = Array.isArray(res?.affected) ? res.affected : [];
      if (!list.length) {
        $("people").append(make("p", "暂未登记引用这条原句的下游汇总或任务。"));
        return;
      }
      for (const item of list) {
        const row = make("div", null, "provenance-note-row" + (item.stale ? " is-dispute" : ""));
        const top = make("div", null, "flex spread");
        top.append(
          make("strong", (item.consumerLabel || item.consumerId) + (item.sectionKey ? (" · " + item.sectionKey) : "")),
          make("span", item.stale ? (item.badge || "依据有更新") : "已核对同步", item.stale ? "badge warn" : "badge ok"),
        );
        row.append(top);
        $("people").append(row);
      }
    } catch (e) {
      $("people").replaceChildren(make("p", "反查失败：" + e.message));
    }
  }

  async function openThreadView(rootMessageId, { keepPickMode = false, silent = false } = {}) {
    if (!rootMessageId || !ws || !room) return;
    try {
      const res = await request({ action: "thread_view", workspaceDir: ws, rootMessageId });
      if (!res?.ok) throw Error(res?.error || "无法打开线索视图");
      activeThread = {
        rootMessageId: res.rootMessageId,
        threadId: res.threadId,
        title: res.title || "",
        messageIds: new Set(Array.isArray(res.messageIds) ? res.messageIds : []),
        origins: res.origins || {},
        messages: Array.isArray(res.messages) ? res.messages : [],
        error: "",
      };
      if (!keepPickMode) threadPickMode = false;
      render();
      if (!silent) notify("已切换到轻量线索视图（共 " + activeThread.messageIds.size + " 条，零唤醒）。");
    } catch (e) {
      const errMsg = humanizeNetworkError(e, "无法打开线索视图");
      if (activeThread && activeThread.rootMessageId === rootMessageId) {
        activeThread = { ...activeThread, error: errMsg };
        renderThreadFilterBar();
      }
      if (!silent) {
        notify("打开线索视图失败：" + errMsg, {
          actionLabel: "重试",
          onAction: () => openThreadView(rootMessageId, { keepPickMode }),
        });
      }
    }
  }

  function exitThreadView() {
    if (!activeThread && !threadPickMode) return;
    activeThread = null;
    threadPickMode = false;
    render();
  }

  async function includeMessageInActiveThread(messageId) {
    if (!activeThread || !messageId || !ws || busy) return;
    busy = true; composer();
    try {
      await request({
        action: "thread_include",
        workspaceDir: ws,
        rootMessageId: activeThread.rootMessageId,
        messageId,
      });
      await openThreadView(activeThread.rootMessageId, { keepPickMode: true, silent: true });
      notify("已把该消息放进当前线索（零重发、零唤醒）。");
    } catch (e) {
      notify("收入线索失败：" + e.message);
    } finally {
      busy = false; composer();
    }
  }

  async function excludeMessageFromActiveThread(messageId) {
    if (!activeThread || !messageId || messageId === activeThread.rootMessageId || !ws || busy) return;
    busy = true; composer();
    try {
      await request({
        action: "thread_exclude",
        workspaceDir: ws,
        rootMessageId: activeThread.rootMessageId,
        messageId,
      });
      await openThreadView(activeThread.rootMessageId, { keepPickMode: threadPickMode, silent: true });
      notify("已从当前线索移出该消息（原消息保留在群聊中）。");
    } catch (e) {
      notify("移出线索失败：" + e.message);
    } finally {
      busy = false; composer();
    }
  }

  function renderThreadFilterBar() {
    const bar = $("threadFilterBar");
    if (!bar) return;
    if (!activeThread) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    bar.replaceChildren();
    const meta = make("div", null, "thread-filter-meta");
    const rootMsg = messages.find(x => x.id === activeThread.rootMessageId) || activeThread.messages?.[0];
    const preview = activeThread.title || String(rootMsg?.text || "").replace(/\s+/g, " ").trim().slice(0, 42);
    meta.append(
      make("strong", threadPickMode
        ? ("挑选旁路消息放进本线 · 已含 " + activeThread.messageIds.size + " 条")
        : ("仅看本线 · 共 " + activeThread.messageIds.size + " 条")),
      ...(preview ? [make("span", "「" + preview + "」", "thread-filter-title")] : []),
      ...(activeThread.error ? [make("span", "更新失败：" + activeThread.error, "badge warn")] : []),
    );
    const acts = make("div", null, "thread-filter-actions");
    if (activeThread.error) {
      acts.append(button("重试", () => void openThreadView(activeThread.rootMessageId, { keepPickMode: threadPickMode }), "compact-btn"));
    }
    acts.append(
      button(threadPickMode ? "完成挑选，只看本线" : "把旁边消息也放进来", () => {
        threadPickMode = !threadPickMode;
        render();
      }, "compact-btn" + (threadPickMode ? " primary" : "")),
      button("返回全群", () => exitThreadView(), "compact-btn"),
    );
    bar.append(meta, acts);
  }

  async function copyPlainText(str) {
    const val = String(str || "");
    if (!val) return false;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(val);
        return true;
      }
    } catch { /* fallback below */ }
    try {
      const ta = make("textarea");
      ta.value = val;
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body?.append?.(ta);
      ta.select?.();
      const ok = Boolean(document.execCommand?.("copy"));
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }

  let attViewerSeq = 0;
  function closeAttachmentViewer() {
    const dlg = $("attachmentViewerDialog");
    if (!dlg) return;
    attViewerSeq += 1;
    const body = $("attViewerBody");
    if (body) body.replaceChildren();
    if (dlg.open) dlg.close();
  }

  function openAttachmentViewer(att, viewerCtx = {}) {
    if (!att || typeof att !== "object") return;
    const dlg = $("attachmentViewerDialog");
    const body = $("attViewerBody");
    const actions = $("attViewerActions");
    const statusEl = $("attViewerStatus");
    const titleEl = $("attViewerTitle");
    const metaEl = $("attViewerMeta");
    const extEl = $("attViewerExt");
    const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
    const attName = String(att.name || "附件");
    const ext = attachmentExtOf(att);
    const badgeText = (ext || (att.kind === "image" ? "IMG" : "FILE")).toUpperCase().slice(0, 6);
    if (!dlg || !body || !actions) {
      if (safeUrl && typeof window.open === "function") window.open(safeUrl, "_blank", "noopener,noreferrer");
      return;
    }
    const seq = ++attViewerSeq;
    if (extEl) extEl.textContent = badgeText;
    if (titleEl) {
      titleEl.textContent = attName;
      titleEl.title = attName;
    }
    const metaParts = [];
    if (att.kind === "image") metaParts.push("图片");
    else if (isPdfAttachment(att)) metaParts.push("PDF 文档");
    else if (isTextPreviewableAttachment(att)) metaParts.push("文本 / 代码文件");
    else metaParts.push("文件附件");
    if (att.size) metaParts.push(formatBytes(att.size));
    if (att.mime) metaParts.push(String(att.mime).split(";")[0].trim());
    if (metaEl) metaEl.textContent = metaParts.join(" · ");
    if (statusEl) statusEl.textContent = att.path ? ("本机路径：" + att.path) : "";

    body.className = "att-viewer-body";
    body.replaceChildren();
    actions.replaceChildren();

    const dlUrl = buildAttachmentDownloadUrl(att);
    const appendCommonActions = (extraLeading = []) => {
      actions.replaceChildren();
      for (const node of extraLeading) actions.append(node);
      if (att.path) {
        const copyPathBtn = button("复制本机路径", async () => {
          const ok = await copyPlainText(att.path);
          if (statusEl) statusEl.textContent = ok ? "已复制本机路径" : "当前环境暂无法写入剪贴板，请手动选中上方路径复制";
        }, "att-viewer-btn");
        actions.append(copyPathBtn);
      }
      if (safeUrl) {
        const openTab = make("a", "新标签打开", "att-viewer-btn");
        openTab.href = safeUrl;
        openTab.target = "_blank";
        openTab.rel = "noopener noreferrer";
        actions.append(openTab);
        const dlLink = make("a", "下载保存", "att-viewer-btn primary");
        dlLink.href = dlUrl || safeUrl;
        dlLink.setAttribute("download", attName);
        actions.append(dlLink);
      }
    };

    if (att.kind === "image" && safeUrl) {
      let zoomed = false;
      let selectingRegion = false;
      let dragStart = null;
      let selectedRegion = null;
      const stage = make("div", null, "att-viewer-stage");
      const img = make("img", null, "att-viewer-img");
      img.src = safeUrl;
      img.alt = attName;
      const rectEl = make("div", null, "att-region-rect");
      rectEl.hidden = true;
      const pillEl = make("span", "", "att-region-pill");
      rectEl.append(pillEl);
      stage.append(img, rectEl);

      const zoomBtn = button("放大 1:1", null, "att-viewer-btn");
      const selectBtn = button("框选区域", null, "att-viewer-btn");
      const thoughtRegionBtn = button("带选区一起想想", () => {
        if (!selectedRegion) return;
        const attRef = buildThoughtAttachmentPayload(att, {
          messageId: viewerCtx.messageId || "",
          region: selectedRegion,
          index: viewerCtx.index,
        });
        if (!attRef) return;
        closeAttachmentViewer();
        openThoughtWithPayload({
          question: "",
          messageId: viewerCtx.messageId || "",
          versionId: viewerCtx.versionId || "",
          attachments: [attRef],
        });
      }, "att-viewer-btn primary");
      const claimRegionBtn = button("记为精确标注/提异议", () => {
        if (!selectedRegion) return;
        const regCopy = { ...selectedRegion };
        closeAttachmentViewer();
        openImageRegionClaimDialog(att, regCopy, { messageId: viewerCtx.messageId || "", index: viewerCtx.index });
      }, "att-viewer-btn");
      const wholeThoughtBtn = button("带原图一起想想", () => {
        const attRef = buildThoughtAttachmentPayload(att, {
          messageId: viewerCtx.messageId || "",
          index: viewerCtx.index,
        });
        if (!attRef) return;
        closeAttachmentViewer();
        openThoughtWithPayload({
          question: "",
          messageId: viewerCtx.messageId || "",
          versionId: viewerCtx.versionId || "",
          attachments: [attRef],
        });
      }, "att-viewer-btn");

      const refreshImageActions = () => {
        const leading = [zoomBtn, selectBtn];
        if (selectedRegion) {
          if (typeof window.openThoughtTopic === "function") leading.push(thoughtRegionBtn);
          if (room && ws) leading.push(claimRegionBtn);
        } else if (typeof window.openThoughtTopic === "function" && viewerCtx.messageId) {
          leading.push(wholeThoughtBtn);
        }
        appendCommonActions(leading);
      };

      const renderRegionBox = (reg) => {
        if (!reg) {
          rectEl.hidden = true;
          return;
        }
        rectEl.hidden = false;
        rectEl.style.left = (reg.x * 100).toFixed(2) + "%";
        rectEl.style.top = (reg.y * 100).toFixed(2) + "%";
        rectEl.style.width = (reg.width * 100).toFixed(2) + "%";
        rectEl.style.height = (reg.height * 100).toFixed(2) + "%";
        pillEl.textContent = Math.round(reg.width * 100) + "% x " + Math.round(reg.height * 100) + "%";
      };

      const normPointFromEvent = (ev) => {
        const r = typeof img.getBoundingClientRect === "function" ? img.getBoundingClientRect() : null;
        const w = Number(r?.width) || 400;
        const h = Number(r?.height) || 300;
        const left = Number(r?.left) || 0;
        const top = Number(r?.top) || 0;
        const cx = Number(ev?.clientX);
        const cy = Number(ev?.clientY);
        if (!Number.isFinite(cx) || !Number.isFinite(cy) || w <= 0 || h <= 0) return null;
        return {
          x: Math.max(0, Math.min(1, (cx - left) / w)),
          y: Math.max(0, Math.min(1, (cy - top) / h)),
        };
      };

      const onDragStart = (ev) => {
        if (!selectingRegion) return;
        const pt = normPointFromEvent(ev);
        if (!pt) return;
        ev?.preventDefault?.();
        dragStart = pt;
        selectedRegion = null;
        renderRegionBox(null);
      };
      const onDragMove = (ev) => {
        if (!selectingRegion || !dragStart) return;
        const pt = normPointFromEvent(ev);
        if (!pt) return;
        const rx = Math.min(dragStart.x, pt.x);
        const ry = Math.min(dragStart.y, pt.y);
        const rw = Math.abs(pt.x - dragStart.x);
        const rh = Math.abs(pt.y - dragStart.y);
        if (rw >= 0.01 && rh >= 0.01) {
          renderRegionBox(normalizeThoughtRegion({ x: rx, y: ry, width: rw, height: rh }));
        }
      };
      const onDragEnd = (ev) => {
        if (!selectingRegion || !dragStart) return;
        const pt = normPointFromEvent(ev) || dragStart;
        const rx = Math.min(dragStart.x, pt.x);
        const ry = Math.min(dragStart.y, pt.y);
        const rw = Math.abs(pt.x - dragStart.x);
        const rh = Math.abs(pt.y - dragStart.y);
        dragStart = null;
        if (rw >= 0.01 && rh >= 0.01) {
          selectedRegion = normalizeThoughtRegion({ x: rx, y: ry, width: rw, height: rh });
          renderRegionBox(selectedRegion);
          if (statusEl && selectedRegion) {
            statusEl.textContent = "已框选区域（" + Math.round(selectedRegion.x * 100) + "%, " +
              Math.round(selectedRegion.y * 100) + "%, " + Math.round(selectedRegion.width * 100) + "% x " +
              Math.round(selectedRegion.height * 100) + "%），可带选区一起想想或记为精确标注";
          }
        } else {
          selectedRegion = null;
          renderRegionBox(null);
        }
        refreshImageActions();
      };

      stage.addEventListener?.("mousedown", onDragStart);
      stage.addEventListener?.("mousemove", onDragMove);
      stage.addEventListener?.("mouseup", onDragEnd);
      stage.addEventListener?.("pointerdown", onDragStart);
      stage.addEventListener?.("pointermove", onDragMove);
      stage.addEventListener?.("pointerup", onDragEnd);

      const toggleZoom = () => {
        if (selectingRegion) return;
        zoomed = !zoomed;
        img.classList.toggle("is-zoomed", zoomed);
        body.classList.toggle("is-zoomed-wrap", zoomed);
        zoomBtn.textContent = zoomed ? "适应窗口" : "放大 1:1";
      };
      img.onclick = toggleZoom;
      zoomBtn.onclick = () => {
        if (selectingRegion) {
          selectingRegion = false;
          stage.classList.remove("is-selecting");
          selectBtn.classList.remove("is-active");
          selectBtn.textContent = "框选区域";
        }
        toggleZoom();
      };
      selectBtn.onclick = () => {
        selectingRegion = !selectingRegion;
        stage.classList.toggle("is-selecting", selectingRegion);
        selectBtn.classList.toggle("is-active", selectingRegion);
        selectBtn.textContent = selectingRegion ? "退出框选" : "框选区域";
        if (selectingRegion) {
          if (zoomed) {
            zoomed = false;
            img.classList.remove("is-zoomed");
            body.classList.remove("is-zoomed-wrap");
            zoomBtn.textContent = "放大 1:1";
          }
          if (statusEl) statusEl.textContent = "请在图片上按住鼠标拖动框选需要讨论的区域";
        } else {
          dragStart = null;
          selectedRegion = null;
          renderRegionBox(null);
          if (statusEl) statusEl.textContent = att.path ? ("本机路径：" + att.path) : "";
        }
        refreshImageActions();
      };
      body.append(stage);
      refreshImageActions();
    } else if (isPdfAttachment(att) && safeUrl) {
      body.classList.add("is-doc-wrap");
      const frame = make("iframe", null, "att-viewer-pdf");
      frame.src = safeUrl;
      frame.title = attName;
      body.append(frame);
      appendCommonActions();
    } else if (isTextPreviewableAttachment(att) && safeUrl) {
      body.classList.add("is-doc-wrap");
      const loading = make("div", "正在加载文本内容…", "small");
      body.append(loading);
      appendCommonActions();
      void (async () => {
        try {
          const res = await fetch(safeUrl, {
            mode: "same-origin",
            cache: "no-store",
            redirect: "error",
            signal: AbortSignal.timeout(15000),
          });
          if (seq !== attViewerSeq) return;
          if (!res.ok) throw Error("读取失败（HTTP " + res.status + "）");
          const rawText = await res.text();
          if (seq !== attViewerSeq) return;
          const truncated = rawText.length > TEXT_PREVIEW_MAX_CHARS;
          const displayText = truncated ? rawText.slice(0, TEXT_PREVIEW_MAX_CHARS) : rawText;
          body.replaceChildren();
          if (truncated) {
            body.append(make(
              "div",
              "文件较长（共 " + rawText.length.toLocaleString() + " 字），已展示前 " + TEXT_PREVIEW_MAX_CHARS.toLocaleString() + " 字；完整内容请点击下方「下载保存」或「复制本机路径」。",
              "att-viewer-trunc-note",
            ));
          }
          const pre = make("pre", displayText, "att-viewer-code");
          body.append(pre);
          let wrapped = false;
          const wrapBtn = button("自动换行", () => {
            wrapped = !wrapped;
            pre.classList.toggle("is-wrap", wrapped);
            wrapBtn.textContent = wrapped ? "取消换行" : "自动换行";
          }, "att-viewer-btn");
          const copyTextBtn = button("复制原文", async () => {
            const ok = await copyPlainText(displayText);
            if (statusEl) statusEl.textContent = ok ? (truncated ? "已复制前段展示内容" : "已复制文件原文") : "当前环境暂无法写入剪贴板";
          }, "att-viewer-btn");
          appendCommonActions([wrapBtn, copyTextBtn]);
        } catch (err) {
          if (seq !== attViewerSeq) return;
          body.replaceChildren(make("div", "无法直接预览文本内容：" + (err?.message || "请尝试下载保存"), "att-viewer-trunc-note"));
        }
      })();
    } else {
      const card = make("div", null, "att-viewer-file-card");
      card.append(
        make("span", badgeText, "att-viewer-big-ext"),
        make("strong", attName),
        make("small", metaParts.join(" · "), "small"),
        make("p", safeUrl ? "该文件格式暂不支持网页内嵌阅读，可直接点击下方「下载保存」或复制本机路径打开。" : "该附件仅记录了本机路径，可点击下方「复制本机路径」在本机直接打开。", "small"),
      );
      if (att.path) card.append(make("div", att.path, "att-viewer-path-box"));
      body.append(card);
      appendCommonActions();
    }

    if (!dlg.open) dlg.showModal();
    notifyParentDraftDirty();
  }

  if ($("attViewerClose")) $("attViewerClose").onclick = () => closeAttachmentViewer();
  if ($("attachmentViewerDialog")) {
    $("attachmentViewerDialog").addEventListener?.("click", e => {
      if (e?.target === $("attachmentViewerDialog")) closeAttachmentViewer();
    });
    $("attachmentViewerDialog").addEventListener?.("close", () => {
      attViewerSeq += 1;
      const body = $("attViewerBody");
      if (body) body.replaceChildren();
      notifyParentDraftDirty();
      flushDeferredLiveSync();
      flushPendingHotReload();
    });
  }

  function readFileAsBase64(file) {
    if (typeof FileReader === "function") {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(Error("读取文件失败。"));
        reader.onload = () => {
          const raw = typeof reader.result === "string" ? reader.result : "";
          const idx = raw.indexOf(",");
          resolve(idx >= 0 ? raw.slice(idx + 1) : raw);
        };
        reader.readAsDataURL(file);
      });
    }
    if (typeof file?.arrayBuffer === "function") {
      return file.arrayBuffer().then(buf => {
        const bytes = new Uint8Array(buf);
        let bin = "";
        for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        return typeof btoa === "function" ? btoa(bin) : "";
      });
    }
    return Promise.reject(Error("当前环境不支持读取文件。"));
  }

  function renderAttachmentList() {
    const box = $("attachmentList");
    if (!box) return;
    box.replaceChildren();
    const curWs = ws;
    const curAtts = getRoomAttachments(curWs);
    const curUploading = getRoomUploadingCount(curWs);
    if (!curAtts.length && !curUploading) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    for (let i = 0; i < curAtts.length; i++) {
      const att = curAtts[i];
      const chip = make("span", null, "att-chip");
      const previewBtn = make("button", null, "att-chip-preview");
      previewBtn.type = "button";
      previewBtn.title = (att.name || "附件") + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击先预览";
      previewBtn.onclick = () => openAttachmentViewer(att, { index: i });
      if (att.kind === "image" && isSafeUploadUrl(att.url)) {
        const img = make("img", null, "att-thumb");
        img.src = att.url;
        img.alt = att.name || "图片";
        previewBtn.append(img);
      } else {
        const ext = (attachmentExtOf(att) || "FILE").toUpperCase().slice(0, 6);
        previewBtn.append(make("span", ext, "msg-file-ext"));
      }
      const nameEl = make("span", att.name || "附件", "att-chip-name");
      previewBtn.append(nameEl);
      if (att.size) previewBtn.append(make("span", formatBytes(att.size), "att-chip-size"));
      chip.append(previewBtn);
      const rmBtn = button("×", () => {
        const nextList = getRoomAttachments(curWs).filter((_, idx) => idx !== i);
        setRoomAttachments(curWs, nextList);
        persistRoomAttachmentsToDraft(curWs);
        if (sameWs(ws, curWs)) composer();
      }, "att-chip-rm");
      rmBtn.disabled = busy;
      rmBtn.title = "移除附件";
      rmBtn.setAttribute("aria-label", "移除附件 " + (att.name || ""));
      chip.append(rmBtn);
      box.append(chip);
    }
    if (curUploading > 0) {
      box.append(make("span", "正在上传 " + curUploading + " 个附件…", "att-chip"));
    }
  }

  async function uploadRoomFiles(fileList) {
    const originWs = ws;
    if (!originWs || !room || busy) return;
    const files = Array.from(fileList || []).filter(Boolean);
    if (!files.length) return;
    const roomLeft = MAX_ATTACHMENTS - getRoomAttachments(originWs).length - getRoomUploadingCount(originWs);
    if (roomLeft <= 0) {
      if (sameWs(ws, originWs)) notify("单条消息最多附带 " + MAX_ATTACHMENTS + " 个附件。");
      return;
    }
    const batch = files.slice(0, roomLeft);
    if (files.length > batch.length && sameWs(ws, originWs)) {
      notify("已达到单条消息 " + MAX_ATTACHMENTS + " 个附件上限，多余文件未上传。");
    }
    for (const file of batch) {
      if (!Number(file.size)) {
        if (sameWs(ws, originWs)) notify("文件为空（0 字节），未上传。");
        continue;
      }
      if (Number(file.size) > MAX_UPLOAD_BYTES) {
        if (sameWs(ws, originWs)) notify("「" + (file.name || "附件") + "」超过 20MB 上限，未上传。");
        continue;
      }
      deltaRoomUploadingCount(originWs, 1);
      if (sameWs(ws, originWs)) composer();
      try {
        const dataBase64 = await readFileAsBase64(file);
        const extGuess = file.type?.includes("png") ? ".png"
          : file.type?.includes("jpeg") ? ".jpg"
          : file.type?.includes("webp") ? ".webp"
          : file.type?.includes("gif") ? ".gif"
          : file.type?.includes("pdf") ? ".pdf" : "";
        const name = file.name || ("截图-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + (extGuess || ".png"));
        const res = await fetch("/api/exoskeleton/project-room/upload", {
          method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, mime: file.type || "", dataBase64 }),
          signal: AbortSignal.timeout(45000),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok !== true || !data.attachment) {
          throw Error(data?.error || "附件上传失败。");
        }
        const a = data.attachment;
        const nextList = [
          ...getRoomAttachments(originWs),
          { id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size, path: a.path, url: a.url },
        ];
        setRoomAttachments(originWs, nextList);
        persistRoomAttachmentsToDraft(originWs);
      } catch (e) {
        if (sameWs(ws, originWs)) notify("附件上传失败：" + (e.message || "稍后重试"));
      } finally {
        deltaRoomUploadingCount(originWs, -1);
        if (sameWs(ws, originWs)) composer();
        flushPendingHotReload();
      }
    }
  }

  function fuzzyScoreMember(p, query) {
    const q = String(query || "").trim().toLowerCase();
    if (!q) return p.busy ? 100 : p.active ? 80 : 40;
    const shortN = shortMemberName(p).toLowerCase();
    const fullN = (cleanExposedUuid(p.name || "") || String(p.name || "")).toLowerCase();
    const info = hostInfo(p.hostId);
    const hay = [shortN, fullN, label(p).toLowerCase(), info.short.toLowerCase(), info.label.toLowerCase(),
      String(p.hostId || "").toLowerCase(), String(p.projectName || "").toLowerCase(), String(p.sessionHint || "").toLowerCase()].join(" ");
    if (shortN === q || fullN === q || info.short.toLowerCase() === q || String(p.hostId || "").toLowerCase() === q) return 200;
    if (shortN.startsWith(q) || fullN.startsWith(q) || info.short.toLowerCase().startsWith(q)) return 160;
    if (hay.includes(q)) return 120;
    // Subsequence fuzzy match
    let qi = 0;
    for (let i = 0; i < hay.length && qi < q.length; i++) {
      if (hay[i] === q[qi]) qi++;
    }
    return qi === q.length ? 60 : 0;
  }

  const memberCoreName = p => {
    const raw = cleanExposedUuid(p?.name || "") || shortMemberName(p);
    const stripped = raw.replace(/^(?:反重力|Antigravity|Codex|DSH|机主|手机)\s*[·•\-—:：]\s*/i, "").trim();
    return stripped || raw;
  };

  const MENTION_BOUNDARY_BEFORE = ch => !ch || /[\s，。！？、；：（）()\[\]【】,"'“”]/.test(ch);
  const MENTION_BOUNDARY_AFTER = ch => !ch || /[\s，。！？、；：（）()\[\]【】,.!?:;,"'“”]/.test(ch);

  function maskRange(str, start, length) {
    return str.slice(0, start) + " ".repeat(Math.max(0, length)) + str.slice(start + length);
  }

  function stripCodeSegments(str) {
    return String(str || "")
      .replace(/```[\s\S]*?```/g, m => " ".repeat(m.length))
      .replace(/`[^`\n]*`/g, m => " ".repeat(m.length));
  }

  function findBoundedTagIndex(text, tag) {
    if (!text || !tag) return -1;
    const lowerText = text.toLowerCase();
    const lowerTag = tag.toLowerCase();
    let from = 0;
    while (from <= lowerText.length - lowerTag.length) {
      const idx = lowerText.indexOf(lowerTag, from);
      if (idx < 0) return -1;
      if (MENTION_BOUNDARY_BEFORE(text[idx - 1]) && MENTION_BOUNDARY_AFTER(text[idx + tag.length])) {
        return idx;
      }
      from = idx + 1;
    }
    return -1;
  }

  function analyzeTextMentions(rawText, activeBindings = []) {
    const pool = targetable();
    const text = String(rawText || "");
    if (!text) return { matchedIds: [], unmatched: [] };
    // 1. Mask out spans already explicitly bound to specific member IDs (prevents duplicate-name re-matching!).
    let work = text;
    for (const b of activeBindings) {
      if (!b?.tag) continue;
      const idx = findBoundedTagIndex(work, b.tag);
      if (idx >= 0) work = maskRange(work, idx, b.tag.length);
    }
    const found = [];
    const addId = id => { if (id && !found.includes(id)) found.push(id); };
    // Strip code blocks/inline code before scanning free-typed @mentions.
    let scan = stripCodeSegments(work);

    // 2. Parse free-typed @mentions against current room members.
    if (pool.length) {
      const namedPool = pool.map(p => {
        const names = [...new Set([uniqueMentionLabel(p, pool), shortMemberName(p), cleanExposedUuid(p.name || ""), label(p)].filter(Boolean))]
          .sort((a, b) => b.length - a.length);
        return { p, names };
      }).sort((a, b) => (b.names[0]?.length || 0) - (a.names[0]?.length || 0));

      for (let i = 0; i < scan.length; i++) {
        if (scan[i] !== "@" || !MENTION_BOUNDARY_BEFORE(scan[i - 1])) continue;
        const after = scan.slice(i + 1);
        if (!after) continue;
        let matchedLen = 0;
        const afterLower = after.toLowerCase();
        for (const entry of namedPool) {
          for (const nm of entry.names) {
            if (nm && afterLower.startsWith(nm.toLowerCase()) && MENTION_BOUNDARY_AFTER(after[nm.length])) {
              addId(entry.p.id);
              matchedLen = 1 + nm.length;
              break;
            }
          }
          if (matchedLen) break;
        }
        if (matchedLen) {
          scan = maskRange(scan, i, matchedLen);
          i += matchedLen - 1;
          continue;
        }
        const tokMatch = after.match(/^([^\s@，。！？、；：（）()\[\]【】,.!?:;,"'“”]{1,32})/);
        if (!tokMatch) continue;
        const tok = tokMatch[1];
        const q = tok.toLowerCase();
        const exactCoreHits = pool.filter(p => memberCoreName(p).toLowerCase() === q);
        if (exactCoreHits.length === 1) {
          addId(exactCoreHits[0].id);
          scan = maskRange(scan, i, 1 + tok.length);
          i += tok.length;
          continue;
        }
        const prefixHits = pool.filter(p => {
          const s = shortMemberName(p).toLowerCase();
          const f = (cleanExposedUuid(p.name || "") || "").toLowerCase();
          const c = memberCoreName(p).toLowerCase();
          const hs = hostInfo(p.hostId).short.toLowerCase();
          const hid = String(p.hostId || "").toLowerCase();
          return s === q || f === q || c === q || hs === q || hid === q ||
            (q.length >= 2 && (s.startsWith(q) || f.startsWith(q) || c.startsWith(q) || hs.startsWith(q) || hid.startsWith(q)));
        });
        if (prefixHits.length) {
          for (const h of prefixHits) addId(h.id);
          scan = maskRange(scan, i, 1 + tok.length);
          i += tok.length;
          continue;
        }
        if (q.length >= 2) {
          const subHits = pool.filter(p => {
            const hay = [shortMemberName(p), cleanExposedUuid(p.name || ""), memberCoreName(p), p.projectName || ""].join(" ").toLowerCase();
            return hay.includes(q);
          });
          if (subHits.length) {
            for (const h of subHits) addId(h.id);
            scan = maskRange(scan, i, 1 + tok.length);
            i += tok.length;
          }
        }
      }
    }

    // 3. Collect remaining unmatched @tokens that look like intentional member mentions (exclude emails & pure code/domains).
    const unmatched = [];
    for (let i = 0; i < scan.length; i++) {
      if (scan[i] !== "@" || !MENTION_BOUNDARY_BEFORE(scan[i - 1])) continue;
      const after = scan.slice(i + 1);
      const tokMatch = after.match(/^([^\s@，。！？、；：（）()\[\]【】,.!?:;,"'“”]{1,32})/);
      if (!tokMatch) continue;
      const tok = tokMatch[1];
      if (!tok || /^[\d._-]+$/.test(tok) || /\.[a-z]{2,8}$/i.test(tok)) continue;
      unmatched.push({ token: "@" + tok, start: i, end: i + 1 + tok.length });
    }
    return { matchedIds: found, unmatched };
  }

  function syncAddressingState() {
    if (!room) {
      targets = [];
      selectedRefs = undefined;
      return;
    }
    const textVal = $("text")?.value || "";
    const poolIds = new Set(targetable().map(p => p.id));

    // Keep only explicit structured bindings whose member still exists and whose @tag is still in text.
    let remainingForBindings = textVal;
    const nextBindings = [];
    for (const b of boundMentions) {
      if (!b || !poolIds.has(b.id) || !b.tag) continue;
      const idx = findBoundedTagIndex(remainingForBindings, b.tag);
      if (idx >= 0) {
        nextBindings.push(b);
        remainingForBindings = maskRange(remainingForBindings, idx, b.tag.length);
      }
    }
    boundMentions = nextBindings;

    // Parse only free-typed text NOT already covered by explicit structured bindings.
    const { matchedIds: freeTextIds } = analyzeTextMentions(textVal, boundMentions);

    // Prune non-text-bound dialog selections if member left the room.
    manualTargets = manualTargets.filter(id => poolIds.has(id) && !textBoundMentionIds.has(id));

    const combined = [];
    const pushUnique = id => { if (id && poolIds.has(id) && !combined.includes(id)) combined.push(id); };
    const replyAuthor = reply && !replySilent ? resolveReplyAuthor(reply) : null;
    if (replyAuthor) pushUnique(replyAuthor.id);
    for (const b of boundMentions) pushUnique(b.id);
    for (const id of manualTargets) pushUnique(id);
    for (const id of freeTextIds) pushUnique(id);

    if (combined.length > 0) {
      const chosen = recipients(combined);
      targets = chosen.map(p => p.id);
      const pinned = hasRecipientRefs()
        ? (chosen.every(p => typeof p.recipientRef === "string" && /^[a-f0-9]{32}$/.test(p.recipientRef))
          ? Object.fromEntries(chosen.map(p => [p.id, p.recipientRef])) : undefined)
        : undefined;
      selectedRefs = pinned;
      if ($("mode")) $("mode").value = "target";
    } else {
      targets = [];
      selectedRefs = undefined;
      if ($("mode")) {
        if (reply && replySilent) $("mode").value = "silent";
        else $("mode").value = (directoryWarning() && defaultSendMode === "all") ? "" : defaultSendMode;
      }
    }
  }

  function cancelMentionBlurClose() {
    if (mentionBlurTimer) {
      clearTimeout(mentionBlurTimer);
      mentionBlurTimer = null;
    }
  }

  function closeMentionPopup() {
    cancelMentionBlurClose();
    mentionState.open = false;
    mentionState.query = "";
    mentionState.start = -1;
    mentionState.end = -1;
    mentionState.activeIdx = 0;
    mentionState.items = [];
    const pop = $("mentionPopup");
    if (pop) { pop.hidden = true; pop.replaceChildren(); }
  }

  function selectMentionOption(member) {
    if (!member || !room || busy) return;
    const box = $("text");
    const tag = "@" + uniqueMentionLabel(member, targetable());
    if (mentionState.open && mentionState.start >= 0 && mentionState.end >= mentionState.start) {
      const before = box.value.slice(0, mentionState.start);
      const after = box.value.slice(mentionState.end);
      const insert = tag + " ";
      box.value = before + insert + after;
      const pos = before.length + insert.length;
      try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
    } else {
      const start = box.selectionStart ?? box.value.length;
      const end = box.selectionEnd ?? start;
      const prefix = start > 0 && !/\s$/.test(box.value.slice(0, start)) ? " " : "";
      const insert = prefix + tag + " ";
      box.value = box.value.slice(0, start) + insert + box.value.slice(end);
      const pos = start + insert.length;
      try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
    }
    if (!boundMentions.some(b => b.id === member.id && b.tag === tag)) {
      boundMentions.push({ id: member.id, tag });
    }
    autoInsertedMentionTags.add(tag);
    pickInsertedSpan = null;
    hideUnknownMentionNotice();
    closeMentionPopup();
    autoGrowTextarea();
    syncCurrentDraftSnapshot();
    composer();
    box.focus();
  }

  function renderMentionPopup() {
    const pop = $("mentionPopup");
    if (!pop) return;
    if (!mentionState.open || !mentionState.items.length) {
      pop.hidden = true;
      pop.replaceChildren();
      return;
    }
    pop.hidden = false;
    pop.replaceChildren();
    const head = make("div", null, "mention-popup-head");
    head.append(
      make("span", mentionState.query ? ("匹配「" + mentionState.query + "」的成员") : "选择要 @ 提醒的成员"),
      make("span", "↑↓ 选择 · Enter 确认"),
    );
    pop.append(head);
    const pool = targetable();
    mentionState.items.forEach((p, idx) => {
      const opt = make("button", null, "mention-option" + (idx === mentionState.activeIdx ? " is-active" : ""));
      opt.type = "button";
      opt.setAttribute("role", "option");
      opt.setAttribute("aria-selected", String(idx === mentionState.activeIdx));
      const dotCls = p.liveState === "waiting" ? "dot waiting" : (p.busy ? "dot working" : ("dot" + (p.active ? " on" : "")));
      const info = hostInfo(p.hostId);
      const stateLabel = p.liveState === "waiting" ? "等你指示" : p.busy ? "干活中" : p.muted ? "已静音" : p.active ? "在线" : "闲置";
      opt.append(
        make("span", null, dotCls),
        make("span", uniqueMentionLabel(p, pool), "mention-option-name"),
        make("span", info.short + " · " + stateLabel, "mention-option-meta"),
      );
      opt.onmousedown = e => { e?.preventDefault?.(); };
      opt.onclick = () => selectMentionOption(p);
      pop.append(opt);
    });
  }

  function updateMentionPopupFromCaret() {
    const box = $("text");
    if (!box || !room || busy) { closeMentionPopup(); return; }
    const pool = targetable();
    if (!pool.length) { closeMentionPopup(); return; }
    const val = box.value || "";
    const caret = Number.isFinite(box.selectionStart) ? box.selectionStart : val.length;
    const before = val.slice(0, caret);
    const m = before.match(/(?:^|[\s，。！？、；：（）()\[\]【】])@([^\s@]{0,32})$/);
    if (!m) { closeMentionPopup(); return; }
    const query = m[1] || "";
    const atIndex = before.lastIndexOf("@");
    const ranked = pool
      .map(p => ({ p, score: fuzzyScoreMember(p, query) }))
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || Number(b.p.busy) - Number(a.p.busy) || Number(b.p.active) - Number(a.p.active))
      .map(x => x.p);
    if (!ranked.length) { closeMentionPopup(); return; }
    const prevActiveId = mentionState.items[mentionState.activeIdx]?.id;
    cancelMentionBlurClose();
    mentionState.open = true;
    mentionState.query = query;
    mentionState.start = atIndex;
    mentionState.end = caret;
    mentionState.items = ranked.slice(0, 12);
    const keepIdx = prevActiveId ? mentionState.items.findIndex(p => p.id === prevActiveId) : -1;
    mentionState.activeIdx = keepIdx >= 0 ? keepIdx : 0;
    renderMentionPopup();
  }

  function autoGrowTextarea() {
    const box = $("text");
    if (!box || userPinnedComposerHeight > 0) return;
    const val = box.value || "";
    if (!val || (!val.includes("\n") && val.length < 42)) {
      box.style.height = DEFAULT_COMPOSER_H + "px";
      return;
    }
    box.style.height = DEFAULT_COMPOSER_H + "px";
    const sh = Number(box.scrollHeight) || DEFAULT_COMPOSER_H;
    const nextH = Math.max(DEFAULT_COMPOSER_H, Math.min(160, sh));
    box.style.height = nextH + "px";
  }

  function insertMentionIntoComposer(member, focusInput = true) {
    if (!room || busy || !member?.canSend) return;
    if (!room.participants?.some(p => p.id === member.id)) {
      notify("该成员尚未加入当前群，请先点击「拉人进群」邀请。");
      return;
    }
    const tag = "@" + uniqueMentionLabel(member, targetable());
    const already = boundMentions.some(b => b.id === member.id) || manualTargets.includes(member.id) || targets.includes(member.id);
    if (already && !focusInput) {
      boundMentions = boundMentions.filter(b => b.id !== member.id);
      manualTargets = manualTargets.filter(id => id !== member.id);
      textBoundMentionIds.delete(member.id);
    } else {
      if (!boundMentions.some(b => b.id === member.id && b.tag === tag)) {
        boundMentions.push({ id: member.id, tag });
      }
      autoInsertedMentionTags.add(tag);
      const box = $("text");
      if (!box.value.includes(tag)) {
        const start = box.selectionStart ?? box.value.length;
        const end = box.selectionEnd ?? start;
        const prefix = start > 0 && !/\s$/.test(box.value.slice(0, start)) ? " " : "";
        const insert = prefix + tag + " ";
        box.value = box.value.slice(0, start) + insert + box.value.slice(end);
        const pos = start + insert.length;
        try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
      }
    }
    hideUnknownMentionNotice();
    autoGrowTextarea();
    syncCurrentDraftSnapshot();
    composer();
    if (focusInput) $("text").focus();
  }

  function formatDurationCn(sec) {
    const s = Math.max(0, Math.floor(Number(sec) || 0));
    if (s < 60) return s + "秒";
    const m = Math.floor(s / 60), r = s % 60;
    if (m < 60) return r > 0 ? (m + "分" + r + "秒") : (m + "分钟");
    const h = Math.floor(m / 60), rm = m % 60;
    return rm > 0 ? (h + "小时" + rm + "分") : (h + "小时");
  }

  function formatEtaHint(member, elapsedSec, isQueued) {
    const base = "已等 " + formatDurationCn(elapsedSec);
    const typ = Number(member?.typicalReplySec);
    if (Number.isFinite(typ) && typ > 0) {
      const rem = typ - elapsedSec;
      if (rem > 8) return base + " · 按近期记录约 " + formatDurationCn(rem) + " 后回";
      return base + " · 近期通常约 " + formatDurationCn(typ) + " 内回";
    }
    if (isQueued) return base + " · 做完手头这步后接手";
    return base + " · 处理完会自动回复";
  }

  let liveClockTimer = null;
  function scheduleLiveClockTick() {
    if (liveClockTimer || typeof setTimeout !== "function" || typeof document?.querySelectorAll !== "function") return;
    if (!document.querySelectorAll("[data-live-since]").length) return;
    liveClockTimer = setTimeout(() => {
      liveClockTimer = null;
      updateLiveElapsedClocks();
      scheduleLiveClockTick();
    }, 1000);
  }
  function formatWorkClock(elapsedSec, etaMin, etaText) {
    const spent = "已用 " + formatDurationCn(elapsedSec);
    if (Number.isFinite(etaMin) && etaMin > 0 && elapsedSec > etaMin * 60 + 15) {
      return spent + " · 原预计 " + (etaText || ("约 " + etaMin + " 分钟")) + "（仍在推进）";
    }
    return spent + (etaText ? (" · 预计 " + etaText) : "");
  }
  function updateLiveElapsedClocks() {
    if (typeof document?.querySelectorAll !== "function") return;
    const nodes = document.querySelectorAll("[data-live-since]");
    if (!nodes.length) return;
    const nowMs = Date.now();
    for (const el of nodes) {
      const sinceMs = Number(el.dataset?.liveSince || 0);
      if (!sinceMs) continue;
      const elapsedSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
      if (el.dataset?.liveKind === "work") {
        const etaMin = Number(el.dataset?.workEtaMin || 0);
        el.textContent = formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, el.dataset?.workEtaText || "");
        continue;
      }
      const typ = Number(el.dataset?.typicalSec || 0);
      const isQueued = el.dataset?.liveQueued === "1";
      el.textContent = formatEtaHint(typ > 0 ? { typicalReplySec: typ } : null, elapsedSec, isQueued);
    }
  }

  function renderActiveWorkBar() {
    const bar = $("workStatusBar");
    if (!bar) return;
    const items = Array.isArray(room?.activeWork) ? room.activeWork : [];
    if (!items.length) {
      bar.hidden = true;
      bar.replaceChildren();
      return;
    }
    bar.hidden = false;
    bar.replaceChildren();
    const head = make("div", null, "work-status-head");
    head.append(
      make("span", null, "live-dot working"),
      make("span", "当前有 " + items.length + " 位成员正在推进后续任务，本轮讨论尚未结束"),
    );
    bar.append(head);
    const list = make("div", null, "work-status-list");
    for (const w of items) {
      const scopeCls = w.scope === "long" ? "is-long" : "is-medium";
      const row = make("div", null, "work-status-row " + scopeCls);
      row.append(
        make("span", null, "live-dot working"),
        make("span", shortMemberName({ name: w.name, id: w.participantId }), "live-reply-who"),
        make("span", w.scopeLabel || (w.scope === "long" ? "长程任务" : "中程任务"), "work-scope-pill " + scopeCls),
        make("span", "正在：" + (w.task || "推进任务"), "live-reply-what"),
      );
      const sinceMs = Date.parse(w.startedAt || w.updatedAt || "") || Date.now();
      const elapsedSec = Math.max(0, Math.floor((Date.now() - sinceMs) / 1000));
      const etaMin = Number(w.etaMinutes || 0);
      const clockEl = make("span", formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, w.etaText || ""), "live-reply-eta");
      clockEl.dataset.liveSince = String(sinceMs);
      clockEl.dataset.liveKind = "work";
      if (etaMin > 0) clockEl.dataset.workEtaMin = String(etaMin);
      if (w.etaText) clockEl.dataset.workEtaText = String(w.etaText);
      row.append(clockEl);
      if (w.messageId) {
        row.append(button("看原话", () => jumpToRoomMessage(w.messageId), "link small"));
      }
      list.append(row);
    }
    bar.append(list);
  }

  function renderActiveMentionsBar() {
    const bar = $("activeMentionsBar");
    if (!bar) return;
    bar.replaceChildren();
    const chosen = recipients(targets);
    // Only show micro-bar when there are multiple recipients or manual non-reply targets to allow quick one-click removal.
    const replyAuthor = reply && !replySilent ? resolveReplyAuthor(reply) : null;
    const onlyReplyAuthor = chosen.length === 1 && replyAuthor && chosen[0].id === replyAuthor.id;
    if (!chosen.length || onlyReplyAuthor) {
      bar.hidden = true;
      return;
    }
    bar.hidden = false;
    for (const p of chosen) {
      const disp = uniqueMentionLabel(p);
      const chip = make("span", null, "active-mention-chip");
      chip.append(make("span", "@" + disp));
      const rm = button("×", () => {
        const tags = [...new Set([
          ...boundMentions.filter(b => b.id === p.id).map(b => b.tag),
          "@" + disp,
          "@" + shortMemberName(p),
        ])];
        boundMentions = boundMentions.filter(b => b.id !== p.id);
        manualTargets = manualTargets.filter(id => id !== p.id);
        textBoundMentionIds.delete(p.id);
        if (replyAuthor && replyAuthor.id === p.id) replySilent = true;
        const box = $("text");
        if (box && tags.length) {
          box.value = stripMentionTagsFromText(box.value, tags);
        }
        syncCurrentDraftSnapshot();
        composer();
      });
      rm.title = "移除 @" + disp;
      chip.append(rm);
      bar.append(chip);
    }
  }

  function activeTempExcludedIds() {
    if (!room || !Array.isArray(room.participants)) return [];
    const valid = new Set(room.participants.filter(p => p && !p.muted).map(p => p.id));
    for (const id of [...tempExcludedIds]) {
      if (!valid.has(id)) tempExcludedIds.delete(id);
    }
    return [...tempExcludedIds];
  }

  function renderExcludePopup(fromHeader = false) {
    const pop = $("excludePopup");
    if (!pop) return;
    pop.classList?.toggle?.("from-header", Boolean(fromHeader));
    pop.replaceChildren();
    const parts = Array.isArray(room?.participants) ? room.participants : [];
    const head = make("div", null, "exclude-popup-head");
    head.append(make("span", fromHeader ? "本次排除或永久静音成员" : "本次全群发临时排除（发完自动清）"));
    const clearBtn = button("清空", () => {
      tempExcludedIds.clear();
      renderExcludePopup(fromHeader);
      composer();
    }, "link small");
    clearBtn.disabled = tempExcludedIds.size === 0;
    head.append(clearBtn);
    pop.append(head);
    for (const p of parts) {
      const row = make("label", null, "exclude-row" + (p.muted ? " is-muted-row" : ""));
      const cb = make("input");
      cb.type = "checkbox";
      cb.checked = Boolean(p.muted || tempExcludedIds.has(p.id));
      cb.disabled = Boolean(p.muted || busy);
      cb.onchange = () => {
        if (cb.checked) tempExcludedIds.add(p.id);
        else tempExcludedIds.delete(p.id);
        renderExcludePopup(fromHeader);
        composer();
      };
      const nameSpan = make("span", shortMemberName(p), "grow");
      row.append(cb, nameSpan);
      if (!p.muted && tempExcludedIds.has(p.id)) row.append(make("span", "本次排除", "badge warn"));
      const muteToggle = button(p.muted ? "已静音" : "静音", ev => {
        ev?.preventDefault?.();
        ev?.stopPropagation?.();
        closeExcludePopup();
        void toggleMemberMute(p);
      }, "exclude-mute-toggle" + (p.muted ? " is-muted" : ""));
      muteToggle.disabled = busy;
      muteToggle.title = p.muted ? "点击取消该成员免打扰" : "点击设为免打扰（全群发自动跳过）";
      row.append(muteToggle);
      pop.append(row);
    }
  }

  function toggleExcludePopup(fromHeader = false) {
    const pop = $("excludePopup");
    if (!pop || busy || !room) return;
    const wasSameSourceOpen = !pop.hidden && Boolean(pop.classList?.contains?.("from-header")) === Boolean(fromHeader);
    closeAllPopovers();
    if (!wasSameSourceOpen) {
      renderExcludePopup(fromHeader);
      pop.hidden = false;
      if ($("excludeBtn")) $("excludeBtn").setAttribute("aria-expanded", String(!fromHeader));
      if ($("quickMuteExcludeBtn")) $("quickMuteExcludeBtn").setAttribute("aria-expanded", String(fromHeader));
    }
  }

  if ($("excludeBtn")) {
    $("excludeBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("excludeBtn").onclick = e => {
      e?.stopPropagation?.();
      toggleExcludePopup(false);
    };
  }
  if ($("quickMuteExcludeBtn")) {
    $("quickMuteExcludeBtn").onmousedown = e => { e?.preventDefault?.(); e?.stopPropagation?.(); };
    $("quickMuteExcludeBtn").onclick = e => {
      e?.stopPropagation?.();
      if (!room || busy) return;
      if ((room.participants?.length || 0) > 0) toggleExcludePopup(true);
      else openMembersDialog();
    };
  }

  function resolveLiveMember(member) {
    if (!member || !member.id) return member;
    return (room?.participants || []).find(p => p && p.id === member.id) || member;
  }

  function updateAvatarMuteAppearance(el, textLabel, hostCls, muted) {
    if (!el) return;
    el.className = el.className
      .split(/\s+/)
      .filter(c => c && c !== "is-muted" && !c.startsWith("host-"))
      .concat(hostCls ? [hostCls] : [])
      .concat(muted ? ["is-muted"] : [])
      .join(" ");
    el.replaceChildren(document.createTextNode(textLabel || ""));
    if (muted) {
      el.append(make("span", "静", "avatar-mute-tag"));
    }
  }

  async function copyMemberLocation(member, convOverride = null) {
    const live = resolveLiveMember(member);
    if (!live) return;
    const info = hostInfo(live.hostId);
    const sid = convOverride?.sessionId || live.sessionHint || live.id || "";
    const dir = convOverride?.workspaceDir || live.workspaceDir || "";
    const text = [info.short, convOverride?.title || live.name, sid ? ("sessionId=" + sid) : "", dir ? ("dir=" + dir) : ""].filter(Boolean).join(" | ");
    const ok = await copyPlainText(text);
    notify(ok ? ("已复制 " + shortMemberName(live) + " 的原会话定位信息。") : "浏览器未允许写入剪贴板，请手动选中复制。");
  }

  function confirmKickMember(member) {
    const live = resolveLiveMember(member);
    if (!live || !room || busy) return;
    modal(
      "确认移出群聊",
      "确定将「" + shortMemberName(live) + "」移出当前群聊吗？移出后可随时通过「拉人进群」重新拉回。",
      "确认移出",
      async () => {
        $("dialog").close();
        await kickMember(live);
      },
    );
  }

  function openAvatarContextMenu(e, member, { source = "feed", messageId = "" } = {}) {
    if (!member || !member.id || member.id === "owner" || member.id === "system" || isAnonId(member.id) || member.hostId === "mobile") {
      return;
    }
    e?.preventDefault?.();
    e?.stopPropagation?.();
    const menu = $("avatarContextMenu");
    if (!menu) return;
    const live = resolveLiveMember(member);
    const inCurrent = Boolean((room?.participants || []).some(p => p && p.id === live.id));
    closeAllPopovers();
    menu.replaceChildren();

    const head = make("div", null, "avatar-ctx-head");
    head.append(make("strong", shortMemberName(live)));
    if (live.muted) head.append(make("span", "已静音", "badge warn"));
    else if (live.active) head.append(make("span", "活跃", "badge ok"));
    menu.append(head);

    const addItem = (labelText, fn, cls = "") => {
      const btn = make("button", labelText, "menu-item" + (cls ? (" " + cls) : ""));
      btn.type = "button";
      btn.setAttribute("role", "menuitem");
      btn.disabled = busy;
      btn.onclick = ev => {
        ev?.stopPropagation?.();
        closeAvatarContextMenu();
        void fn();
      };
      menu.append(btn);
    };

    if (inCurrent && live.canSend) {
      addItem("@Ta 点名说话", () => {
        if ($("dialog")?.open) $("dialog").close();
        showChatView();
        insertMentionIntoComposer(live, true);
      });
    }
    if (inCurrent) {
      addItem(live.muted ? "取消免打扰" : "设为免打扰（静音）", () => toggleMemberMute(live));
      const missedCnt = Number(live.missedSkippedCount || 0);
      if (missedCnt > 0 && live.canSend) {
        addItem("发一条补读提醒（" + missedCnt + " 条）", () => sendCatchupRemind(live, missedCnt));
      }
    }
    if (source !== "direct") {
      addItem("查看原会话定位", () => {
        if ($("dialog")?.open) $("dialog").close();
        void openDirectView(live, messageId ? { messageId } : {});
      });
    }
    const conv = directTarget?.id === live.id ? directState?.result?.conversation : null;
    if (conv?.sessionId || live.sessionHint || live.workspaceDir) {
      addItem("复制会话定位", () => copyMemberLocation(live, conv));
    }
    if (inCurrent) {
      addItem("移出群聊", () => confirmKickMember(live), "danger-btn");
    }

    menu.hidden = false;
    // Promote #avatarContextMenu into the browser's top-layer above any active <dialog>.showModal().
    // Prefer native Popover API (LIFO top-layer stacking); fall back to in-dialog mounting when unavailable.
    let promotedViaPopover = false;
    if (typeof menu.showPopover === "function") {
      try {
        if (menu.matches?.(":popover-open")) menu.hidePopover();
        menu.showPopover();
        promotedViaPopover = true;
      } catch {
        promotedViaPopover = false;
      }
    }
    if (!promotedViaPopover) {
      const activeDialog = [$("dialog"), $("attachmentViewerDialog"), $("thoughtPanel"), $("reportPanel")]
        .find(d => d && d.open && typeof d.append === "function");
      if (activeDialog && menu.parentNode !== activeDialog) {
        avatarMenuPrevParent = menu.parentNode || document.body;
        try { activeDialog.append(menu); } catch { avatarMenuPrevParent = null; }
      }
    }
    const vw = Number(window.innerWidth) || 1024;
    const vh = Number(window.innerHeight) || 720;
    const rect = typeof menu.getBoundingClientRect === "function" ? menu.getBoundingClientRect() : null;
    const menuW = (rect && Number(rect.width) > 40) ? rect.width : 216;
    const menuH = (rect && Number(rect.height) > 40) ? rect.height : 230;
    const rawX = Number(e?.clientX);
    const rawY = Number(e?.clientY);
    const x = Number.isFinite(rawX) ? Math.max(8, Math.min(rawX, vw - menuW - 8)) : 24;
    const y = Number.isFinite(rawY) ? Math.max(8, Math.min(rawY, vh - menuH - 8)) : 24;
    menu.style.left = Math.round(x) + "px";
    menu.style.top = Math.round(y) + "px";
  }

  async function sendCatchupRemind(member, expectedCount = 0) {
    const live = resolveLiveMember(member);
    if (!room || !ws || !live || busy) return;
    busy = true; composer();
    try {
      const res = await request({
        action: "catchup_remind",
        workspaceDir: ws,
        participantId: live.id,
        requestId: crypto.randomUUID(),
      });
      busy = false;
      const cnt = Number(res?.missedCount ?? expectedCount) || 0;
      const tip = res?.reminded === false
        ? (shortMemberName(live) + " 目前已无未补读的跳过消息。")
        : ("已向 " + shortMemberName(live) + " 发送补读提醒（共 " + cnt + " 条跳过消息）。");
      notify(tip);
      composer();
    } catch (e) {
      busy = false; composer();
      notify("发送补读提醒失败：" + e.message);
    }
  }

  async function openDirectView(member, opts = {}) {
    if (!member) return;
    const live = resolveLiveMember(member);
    directTarget = live;
    directState = { loading: live.hostId !== "mobile", result: null, error: "", messageId: opts.messageId || "", unmuteNotice: null };
    $("chatView").hidden = true;
    $("directView").hidden = false;
    const info = hostInfo(live.hostId);
    $("viewBadge").textContent = "单聊原会话 · " + info.short;
    syncDirectHeader();
    showGroups();
    renderDirectView();
    if (live.hostId === "mobile") return;

    const seq = ++directSeq;
    const inCurrent = room?.participants?.some(p => p.id === live.id);
    const lookupWs = inCurrent ? ws : (live.roomIds?.find(id => id !== "@all") || live.roomIds?.[0] || "");
    if (!lookupWs || !/^p-[a-f0-9]{22}$/.test(live.id)) {
      const isCand = !!room?.candidates?.some(c => c.id === live.id);
      directState = { loading: false, result: null, error: "", idleCandidate: isCand, historicalOnly: !isCand, unmuteNotice: null };
      renderDirectView();
      return;
    }
    try {
      const payload = { action: "conversation", workspaceDir: lookupWs, participantId: live.id };
      if (opts.messageId && lookupWs === ws) payload.messageId = opts.messageId;
      const result = await request(payload);
      if (seq !== directSeq || directTarget?.id !== live.id) return;
      directState = { loading: false, result, error: "", lookupWs, unmuteNotice: directState?.unmuteNotice || null };
      renderDirectView();
    } catch (e) {
      if (seq !== directSeq || directTarget?.id !== live.id) return;
      directState = { loading: false, result: null, error: e.message || "暂时无法核对原会话定位。", lookupWs, unmuteNotice: directState?.unmuteNotice || null };
      renderDirectView();
    }
  }

  function syncDirectHeader() {
    if (!directTarget) return;
    const m = resolveLiveMember(directTarget);
    directTarget = m;
    const info = hostInfo(m.hostId);
    const inCurrent = Boolean((room?.participants || []).some(p => p && p.id === m.id));
    const av = $("directAvatar");
    if (av) {
      const baseCls = "m-avatar direct-avatar-btn";
      av.className = baseCls;
      updateAvatarMuteAppearance(av, avatarText(m.name, m.hostId), info.cls, Boolean(inCurrent && m.muted));
      av.disabled = Boolean(busy || !inCurrent || m.hostId === "mobile");
      av.title = m.hostId === "mobile"
        ? "手机设备"
        : (inCurrent
          ? (m.muted ? "已静音 · 点击取消免打扰 · 右键打开更多操作" : "点击切换免打扰 · 右键打开更多操作")
          : "该成员暂未加入当前群");
      av.onclick = () => {
        if (inCurrent && m.hostId !== "mobile" && !busy) void toggleMemberMute(m);
      };
      av.oncontextmenu = e => openAvatarContextMenu(e, m, { source: "direct" });
    }
    $("directTitle").textContent = humanSenderName(m.name, m.id);
    $("directSub").textContent = [
      info.label,
      m.active ? "当前活跃" : "当前闲置",
      inCurrent && m.muted ? "已静音（免打扰中）" : "",
      m.projectName || baseDirName(m.workspaceDir),
    ].filter(Boolean).join(" · ");
  }

  function renderDirectView() {
    const body = $("directBody");
    body.replaceChildren();
    if (!directTarget) return;
    syncDirectHeader();
    const m = directTarget;
    const info = hostInfo(m.hostId);

    if (m.hostId === "mobile") {
      const card = make("div", null, "direct-card");
      card.append(make("strong", "手机（ShellMind）单聊与汇报直达"));
      const grid = make("div", null, "direct-grid");
      const kv = (k, v) => { const d = make("div", null, "kv"); d.append(make("small", k), make("strong", v || "未知")); return d; };
      grid.append(
        kv("设备名称", m.name),
        kv("连接状态", m.active ? "已连接" : "当前离线（离线待送保留 48 小时）"),
        kv("应用版本", m.appVersion || "尚未上报"),
        kv("最近验证", clock(m.lastVerifiedAt) || "尚无记录"),
      );
      card.append(grid);
      const actions = make("div", null, "flex");
      actions.append(button("打开手机汇报与发送面板", () => $("openReport").click(), "primary"));
      actions.append(button("刷新手机状态", () => void loadMobileDevices()));
      card.append(actions);
      body.append(card);

      const listCard = make("div", null, "direct-card");
      listCard.append(make("strong", "最近手机投递回执"));
      const reports = m.reports || [];
      if (!reports.length) {
        listCard.append(make("small", "该手机暂无最近汇报记录。点击上方按钮可直接向手机发送汇报或核对更新包。"));
      } else {
        const list = make("div", null, "activity-list");
        for (const r of reports) {
          const item = make("div", null, "activity-card");
          const row = make("div", null, "flex spread");
          row.append(make("strong", r.opened ? "手机已打开详情" : r.stored ? "手机已保存" : r.received ? "手机已接收" : r.queued ? "待送中" : (r.status || "已登记")),
            make("small", clock(r.at)));
          item.append(row, make("div", "编号 " + r.reportId, "mono sub"));
          list.append(item);
        }
        listCard.append(list);
      }
      body.append(listCard);
      return;
    }

    const card = make("div", null, "direct-card");
    const conv = directState?.result?.conversation;
    card.append(make("strong", "原会话身份与上下文定位（只读核验）"));
    if (directState?.loading) {
      card.append(make("div", "正在向本机中枢核对该成员原会话的唯一归属与工作区…", "direct-info"));
    } else if (directState?.error) {
      card.append(make("div", directState.error, "direct-notice"));
    } else if (directState?.idleCandidate) {
      card.append(make("div", "该会话当前处于闲置未入群状态。你可以直接拉它进入当前群，加入时会自动同步本群上下文摘要。", "direct-info"));
    } else if (directState?.historicalOnly) {
      card.append(make("div", "该记录来自历史群消息，当前未在活跃会话目录中定位到可直连的原会话。下方仅保留本群活动与回执记录。", "direct-notice"));
    } else if (directState?.result?.notice) {
      card.append(make("div", directState.result.notice, "direct-notice"));
    }
    if (directState?.result?.otherWorkspace) {
      card.append(make("div", "跨目录参与提示：该原会话当前启动在另一工作区目录，不会擅自切换本群工作区。", "direct-notice"));
    }

    const grid = make("div", null, "direct-grid");
    const kv = (k, v, mono = false) => {
      const d = make("div", null, "kv");
      d.append(make("small", k), make("strong", v || "暂未提供", mono ? "mono" : ""));
      return d;
    };
    const resolvedDir = conv?.workspaceDir || m.workspaceDir || "";
    const resolvedSid = conv?.sessionId || m.sessionHint || "";
    const inCurrent = room?.participants?.some(p => p.id === m.id);
    const humanName = humanSenderName(conv?.title || m.name, m.id);
    const readableProject = cleanTitleText(m.projectName || "", resolvedDir);
    const statusParts = [];
    if (m.busy) statusParts.push("正在处理中");
    else if (m.liveState === "waiting") statusParts.push("等待你指示");
    else if (m.active) statusParts.push("当前在线活跃");
    else statusParts.push("当前闲置");
    if (inCurrent && m.muted) statusParts.push("已设免打扰");
    else if (m.canSend) statusParts.push("可 @ 点名");
    else statusParts.push("仅展示记录");
    const related = messages.filter(msg => msg.fromId === m.id || (msg.targets || []).some(t => t.id === m.id));
    const latestOwn = related.slice().reverse().find(msg => msg.fromId === m.id && visibleText(msg.text));
    const latestAny = related.length ? related[related.length - 1] : null;
    let recentSummary = "";
    if (m.activityText && !isUuidHint(m.activityText)) {
      recentSummary = cleanExposedUuid(m.activityText);
    } else if (latestOwn) {
      const snip = String(latestOwn.text || "").replace(/\s+/g, " ").trim().slice(0, 46);
      recentSummary = "最近发言" + (clock(latestOwn.at) ? "（" + clock(latestOwn.at) + "）" : "") + "：" + snip + (String(latestOwn.text || "").length > 46 ? "…" : "");
    } else if (latestAny) {
      recentSummary = "最近参与" + (clock(latestAny.at) ? "（" + clock(latestAny.at) + "）" : "") + "：已在本群留下回执";
    } else if (m.lastActiveAt && clock(m.lastActiveAt)) {
      recentSummary = "最近活跃于 " + clock(m.lastActiveAt);
    } else {
      recentSummary = "本群暂无近期发言或回执记录";
    }
    grid.append(
      kv("成员名称", humanName + (readableProject && readableProject !== humanName ? (" · " + readableProject) : "")),
      kv("所属软件", info.label),
      kv("当前在线状态", statusParts.join(" · ")),
      kv("最近活动摘要", recentSummary),
    );
    card.append(grid);

    if (resolvedSid || resolvedDir || m.id) {
      const techLoc = make("details", null, "tech-detail member-tech-loc");
      techLoc.append(make("summary", "技术定位"));
      const techGrid = make("div", null, "member-tech-grid");
      if (resolvedSid) {
        const r1 = make("div", null, "member-tech-row");
        r1.append(make("span", "会话标识"), make("code", resolvedSid));
        techGrid.append(r1);
      }
      if (resolvedDir) {
        const r2 = make("div", null, "member-tech-row");
        r2.append(make("span", "工作区目录"), make("code", resolvedDir));
        techGrid.append(r2);
      }
      const copyRow = make("div", null, "flex");
      copyRow.append(button("复制技术定位", () => void copyMemberLocation(m, conv), "link small"));
      techGrid.append(copyRow);
      techLoc.append(techGrid);
      card.append(techLoc);
    }

    const actions = make("div", null, "flex");
    const asCandidate = room?.candidates?.find(p => p.id === m.id);
    if (directState?.unmuteNotice && directState.unmuteNotice.missedCount > 0) {
      const uBar = make("div", null, "direct-info flex spread");
      uBar.append(
        make("span", "已取消 " + shortMemberName(m) + " 的免打扰（期间跳过了 " + directState.unmuteNotice.missedCount + " 条消息）"),
        button("发补读提醒", () => {
          const cnt = directState.unmuteNotice.missedCount;
          directState.unmuteNotice = null;
          renderDirectView();
          void sendCatchupRemind(m, cnt);
        }, "notice-action-btn"),
      );
      card.append(uBar);
    }
    if (!inCurrent && asCandidate && room) {
      actions.append(button("拉 Ta 进当前群（自动同步上下文）", () => {
        showChatView();
        void openInviteConfirmWithContext(asCandidate, false);
      }, "primary"));
    }
    if (resolvedDir && groups.some(g => sameWs(g.workspaceDir, resolvedDir))) {
      if (isEmbedded && window.parent && window.parent !== window) {
        actions.append(button("在主工作台打开该项目", () => {
          try {
            window.parent.postMessage({ type: "exo:switchWorkspace", workspaceDir: resolvedDir }, url.origin || "*");
          } catch { /* ignore */ }
        }));
      } else {
        const homeLink = make("a", "前往该工作区主工作台", "nav-link");
        homeLink.href = "/?" + new URLSearchParams({ workspaceDir: resolvedDir });
        actions.append(homeLink);
      }
      const teamLink = make("a", "查看该工作区协作进度", "nav-link");
      teamLink.href = "/team?" + new URLSearchParams({ workspaceDir: resolvedDir });
      if (isEmbedded) { teamLink.target = "_blank"; teamLink.rel = "noopener noreferrer"; }
      actions.append(teamLink);
    }
    if (actions.childNodes.length) card.append(actions);
    if (inCurrent) {
      card.append(make("div", "快捷操作：点顶部头像可一键切换免打扰，右键头像可 @Ta、发补读提醒、复制会话定位或移出群聊。", "direct-hint-note"));
    }
    card.append(make("small", "说明：查看成员单聊上下文属于纯只读核对，不会向该原会话发信，也不会替对方标记已读。"));
    body.append(card);

    // Recent room interactions & read receipts for this member
    const activity = make("div", null, "direct-card");
    activity.append(make("strong", "在本群的最近活动与已读回执（" + (room ? groupTitle(room) : "未选群") + "）"));
    if (!related.length) {
      activity.append(make("small", "当前群聊记录中暂未看到这位成员的发言或点名回执。"));
    } else {
      const list = make("div", null, "activity-list");
      for (const msg of related.slice(-12).reverse()) {
        const item = make("div", null, "activity-card");
        const top = make("div", null, "flex spread");
        const slot = (msg.targets || []).find(t => t.id === m.id);
        const roleTag = msg.fromId === m.id ? "本成员发言" : ("收到消息 · " + receiptLabel(slot));
        top.append(make("strong", roleTag), make("small", clock(msg.at)));
        item.append(top);
        item.append(make("div", String(msg.text || "").slice(0, 220) + (String(msg.text || "").length > 220 ? "…" : ""), "small"));
        if (slot?.ackSummary || slot?.reply || slot?.error) {
          item.append(make("div", [slot.ackSummary, slot.reply, slot.error].filter(Boolean).join("\n"), "detail"));
        }
        const foot = make("div", null, "flex");
        foot.append(button("回到群聊查看", () => {
          showChatView();
          const el = Array.from($("list").children).find(node => node.dataset.msgId === msg.id);
          if (el) el.scrollIntoView({ block: "center" });
        }, "link small"));
        if (msg.record) foot.append(button("核对原件", () => originalMessage(msg.id), "link small"));
        item.append(foot);
        list.append(item);
      }
      activity.append(list);
    }
    body.append(activity);
  }

  $("backToRoom").onclick = showChatView;
  $("reloadDirect").onclick = () => { if (directTarget) void openDirectView(directTarget); };

  const directoryWarning = () => room?.directoryWarning || (room?.directoryComplete === false ?
    "成员目录未读完。请重试后再发全群，或点名已核对的成员。" : "");

  function refreshSelectedRecipientRefs() {
    if (!room) return;
    const pool = targetable();
    const poolById = new Map(pool.map(p => [p.id, p]));
    if (targets.length) {
      const kept = targets.filter(id => poolById.has(id));
      targets = kept;
      manualTargets = manualTargets.filter(id => poolById.has(id));
      boundMentions = boundMentions.filter(b => b && poolById.has(b.id));
      if (kept.length && hasRecipientRefs()) {
        const chosen = kept.map(id => poolById.get(id)).filter(Boolean);
        selectedRefs = chosen.every(p => typeof p.recipientRef === "string" && /^[a-f0-9]{32}$/.test(p.recipientRef))
          ? Object.fromEntries(chosen.map(p => [p.id, p.recipientRef]))
          : undefined;
      } else if (!kept.length) {
        selectedRefs = undefined;
      }
    }
  }

  function composer() {
    syncAddressingState();
    refreshSelectedRecipientRefs();
    $("composer").hidden = !room;
    $("text").disabled = busy;
    const curAtts = getRoomAttachments(ws);
    const curUploading = getRoomUploadingCount(ws);
    const blockedByPending = pending && pendingBlocking;
    if ($("pick")) $("pick").disabled = busy || !room || !targetable().length;
    if ($("attachBtn")) $("attachBtn").disabled = busy || !room || curAtts.length >= MAX_ATTACHMENTS;
    if ($("sendSplitBtn")) $("sendSplitBtn").disabled = false;
    if ($("mode")) $("mode").disabled = busy;
    const n = room?.participants?.length || 0;
    const warning = directoryWarning();
    const zeroMemberGuide = (room && n === 0)
      ? "当前群内暂无常驻成员；可直接点消息右上角或图片下方的「一起想想」发起独立核对（无需先拉人进群）。"
      : "";
    const hint = warning || zeroMemberGuide || room?.directoryNote || "";
    $("directoryNotice").hidden = !hint;
    $("directoryNotice").classList.toggle("info", !warning);
    $("retryDirectory").hidden = !warning;
    if ($("directoryText").textContent !== hint) $("directoryText").textContent = hint;
    $("retryDirectory").disabled = busy || blockedByPending;
    const range = $("mode");
    const optAll = range?.querySelector?.('option[value="all"]');
    if (optAll) optAll.disabled = !!warning;
    if (warning && range && range.value === "all") range.value = "";
    if (!warning && range && !range.value) range.value = defaultSendMode;
    $("cancelReply").disabled = busy;
    const candCount = room?.candidates?.length || 0;
    if ($("inviteApiObserverBtn")) {
      const canInviteApiObs = Boolean(room && ws && ws !== "@all");
      $("inviteApiObserverBtn").hidden = !canInviteApiObs;
      $("inviteApiObserverBtn").disabled = !canInviteApiObs || busy || blockedByPending;
    }
    $("invite").disabled = !room || busy || blockedByPending;
    $("invite").textContent = candCount > 0 ? "拉人进群 (" + candCount + ")" : "拉人进群";
    $("members").disabled = !room || busy;
    if ($("catchupBtn")) $("catchupBtn").disabled = !room || busy || blockedByPending;
    const showCustomControls = Boolean(room && isCustomWs(ws));
    if ($("renameGroupBtn")) { $("renameGroupBtn").hidden = !showCustomControls; $("renameGroupBtn").disabled = busy || blockedByPending; }
    if ($("dissolveGroupBtn")) { $("dissolveGroupBtn").hidden = !showCustomControls; $("dissolveGroupBtn").disabled = busy || blockedByPending; }
    $("refresh").disabled = busy || blockedByPending;
    $("earlier").disabled = busy || blockedByPending;
    $("earlier").hidden = !cursor;
    $("reply").hidden = !reply;
    const replyAuthor = reply ? resolveReplyAuthor(reply) : null;
    if ($("reply")) $("reply").classList.toggle("is-silent", Boolean(reply && replySilent));
    if (reply) {
      const authorName = replyAuthor ? shortMemberName(replyAuthor) : humanSenderName(reply.from, reply.fromId);
      const excerpt = String(reply.text || "").slice(0, 56);
      const prefix = replyAuthor
        ? (replySilent ? ("正在回复 " + authorName + "（仅留群内，不提醒）") : ("正在回复 @" + authorName))
        : ("正在回复 " + authorName);
      $("quote").textContent = prefix + (excerpt ? " · " + excerpt : "");
    }
    if ($("replyModeToggle")) {
      if (reply && replyAuthor) {
        $("replyModeToggle").hidden = false;
        $("replyModeToggle").disabled = busy;
        $("replyModeToggle").textContent = replySilent ? ("提醒 @" + shortMemberName(replyAuthor)) : "仅留群内";
      } else {
        $("replyModeToggle").hidden = true;
      }
    }
    const selected = recipients(targets);
    const stale = targets.length && (selected.length !== targets.length ||
      selected.some(p => p.recipientRef !== selectedRefs?.[p.id]) || (!selectedRefs && hasRecipientRefs()));
    const mode = range ? range.value : defaultSendMode;
    const mutedCount = (room?.participants || []).filter(p => p.muted).length;
    const excludedIds = mode === "all" ? activeTempExcludedIds() : [];
    const excludedCount = excludedIds.length;
    const nonMutedCount = Math.max(0, n - mutedCount);
    const willNotifyCount = Math.max(0, nonMutedCount - excludedCount);
    if ($("excludeBtn")) {
      const showExclude = Boolean(room && mode === "all" && nonMutedCount >= 2);
      $("excludeBtn").hidden = !showExclude;
      $("excludeBtn").disabled = busy;
      $("excludeBtn").classList.toggle("is-active", excludedCount > 0);
      $("excludeBtn").textContent = excludedCount > 0 ? ("已排除 " + excludedCount + " 人") : "排除某人";
      if (!showExclude && !$("excludePopup")?.classList?.contains?.("from-header")) closeExcludePopup();
    }
    if ($("quickMuteExcludeBtn")) {
      const showQuick = Boolean(room && n > 0);
      const badgeTotal = excludedCount + mutedCount;
      $("quickMuteExcludeBtn").hidden = !showQuick;
      $("quickMuteExcludeBtn").disabled = busy;
      $("quickMuteExcludeBtn").classList.toggle("is-active", badgeTotal > 0);
      $("quickMuteExcludeBtn").textContent = excludedCount > 0
        ? ("排除 " + excludedCount)
        : (mutedCount > 0 ? ("静音 " + mutedCount) : "静音/排除");
      if (!showQuick && $("excludePopup")?.classList?.contains?.("from-header")) closeExcludePopup();
    }
    if ($("audience")) {
      $("audience").textContent = !mode ? "" : mode === "silent" ? "仅人聊/留备忘，不叫醒 AI" :
        mode === "all" ? (n ? ("全群 " + n + " 人" +
          (excludedCount > 0 ? ("（本次排除 " + excludedCount + " 人" + (mutedCount > 0 ? "，静音 " + mutedCount + " 人" : "") + "）") :
            (mutedCount > 0 ? "（跳过 " + mutedCount + " 静音）" : ""))) : "暂无成员") :
        selected.map(shortMemberName).join("、");
    }
    if ($("modeOptAll")) $("modeOptAll").setAttribute("aria-checked", String(mode === "all" || (mode === "target" && defaultSendMode === "all")));
    if ($("modeOptSilent")) $("modeOptSilent").setAttribute("aria-checked", String(mode === "silent"));
    if ($("modeOptAnonymous")) $("modeOptAnonymous").setAttribute("aria-checked", String(anonymousMode));
    if ($("modeOptAnonymousState")) $("modeOptAnonymousState").textContent = anonymousMode ? "已开启" : "已关闭";
    if ($("anonBadgeBtn")) {
      $("anonBadgeBtn").hidden = !anonymousMode;
      $("anonBadgeBtn").disabled = busy;
      const aliasHint = typeof room?.ownerAnonymousAlias === "string" && room.ownerAnonymousAlias
        ? ("「" + room.ownerAnonymousAlias + "」")
        : "普通群友代号";
      $("anonBadgeBtn").title = "当前将以" + aliasHint + "匿名发言（向 AI 隐藏机主身份），点击立即关闭";
    }
    const textLen = $("text").value.length;
    const overflow = textLen - 6000;
    if ($("count")) {
      $("count").classList.toggle("is-over", overflow > 0);
      if (overflow > 0) {
        $("count").textContent = "超出 " + overflow + " 字，请缩短到 6000 以内";
      } else if (curUploading > 0) {
        $("count").textContent = "正在上传附件…";
      } else if (stale) {
        $("count").textContent = "成员名单已变化，请刷新后再发";
      } else if (textLen > 4500) {
        $("count").textContent = textLen + " / 6000";
      } else if (mode === "silent") {
        $("count").textContent = "仅人聊/留备忘，不叫醒 AI";
      } else if (mode === "all" && n > 0) {
        if (excludedCount > 0) {
          $("count").textContent = "通知其余 " + willNotifyCount + " 人（本次排除 " + excludedCount + " 人" +
            (mutedCount > 0 ? "，另有 " + mutedCount + " 静音" : "") + "）";
        } else {
          $("count").textContent = mutedCount > 0 ? ("全群 " + n + " 人（自动跳过 " + mutedCount + " 静音）") : ("全群 " + n + " 人 · Enter 发送");
        }
      } else if (mode === "all" && n === 0) {
        $("count").textContent = "暂无常驻成员 · 点消息或图片「一起想想」免拉群核对";
      } else {
        $("count").textContent = "Enter 发送 · Shift+Enter 换行";
      }
    }
    let sendLabel = anonymousMode ? "匿名通知全群 AI" : "通知全群 AI";
    if (busy) sendLabel = "发送中…";
    else if (curUploading > 0) sendLabel = "上传中…";
    else if (!mode) sendLabel = "请先刷新";
    else if (mode === "silent") sendLabel = anonymousMode ? "匿名留群" : "仅留群不叫醒";
    else if (mode === "target") {
      if (selected.length === 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = (anonymousMode ? "匿名发给 @" : "发给 @") + (nm.length > 9 ? nm.slice(0, 8) + "…" : nm) + " (1人)";
      } else if (selected.length > 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = (anonymousMode ? "匿名发给 @" : "发给 @") + (nm.length > 7 ? nm.slice(0, 6) + "…" : nm) + " (" + selected.length + "人)";
      } else sendLabel = anonymousMode ? "匿名点名发送" : "点名发送";
    } else if (excludedCount > 0) {
      sendLabel = willNotifyCount > 0
        ? ((anonymousMode ? "匿名通知其余 " : "通知其余 ") + willNotifyCount + " 人")
        : (anonymousMode ? "匿名仅留群" : "全员已排除（仅留群）");
    } else {
      sendLabel = anonymousMode ? "匿名通知全群 AI" : "通知全群 AI";
    }
    $("send").textContent = sendLabel;
    const hasContent = Boolean(visibleText($("text").value)) || curAtts.length > 0;
    $("send").disabled = overflow > 0 || !room || busy || blockedByPending || curUploading > 0 || !mode || !hasContent ||
      (mode === "all" && (!n || !!warning)) ||
      (mode === "target" && (!targets.length || stale));
    renderAttachmentList();
    renderActiveMentionsBar();
  }

  async function originalMessage(messageId) {
    const selected = ws, seq = era;
    modal("正在读取原件", "正在核对本群消息号…");
    const requestNumber = modalSequence;
    const active = () => selected === ws && seq === era && $("dialog").open && requestNumber === modalSequence;
    try {
      const result = await request({ action: "history", workspaceDir: selected, messageId });
      if (!active()) return;
      const entry = result.messages?.[0];
      if (!sameWs(result.workspaceDir, selected) || result.messages?.length !== 1 || entry?.id !== messageId)
        throw Error("未能核对本群原件，请刷新。");
      modal(entry.title || "群消息原件", [entry.from, clock(entry.at), entry.ticketId, entry.text].filter(Boolean).join("\n\n"));
    } catch (e) {
      if (active()) modal("没有取得原件", e.message);
    }
  }

  function receiptLabel(t) {
    if (!t) return "未确认";
    if (t.readConfirmed === true) {
      if (t.status === "已回复") return "已回复";
      if (t.status === "已完成") return "已完成";
      if (t.status === "处理中") return "处理中";
      return "已读未回";
    }
    if (/失败/.test(t.status || "")) return "发送失败";
    return "未读 · " + (t.status || "待确认");
  }

  function buildReceiptSummaryText(people) {
    const readList = people.filter(t => t.readConfirmed === true);
    const unreadCount = people.length - readList.length;
    if (!readList.length) return "已读 0/" + people.length + " · 未读 " + unreadCount;
    const names = readList.slice(0, 3).map(t => shortMemberName(t));
    const who = names.join("、") + (readList.length > 3 ? " 等" + readList.length + "人" : "");
    return "已读 " + readList.length + "/" + people.length + "（" + who + "）· 未读 " + unreadCount;
  }

  function findLatestTargetedId() {
    for (let idx = messages.length - 1; idx >= 0; idx--) {
      if (Array.isArray(messages[idx]?.targets) && messages[idx].targets.length > 0) return messages[idx].id;
    }
    return "";
  }

  function resolveMessageAuthorLabel(isMine, senderMember, from) {
    if (isMine || !senderMember) return from;
    const pool = targetable();
    if (pool.length < 2 || !pool.some(p => p.id === senderMember.id)) return from;
    const base = shortMemberName(senderMember);
    const unique = uniqueMentionLabel(senderMember, pool);
    if (!unique || unique === base) return from;
    return unique;
  }

  const PROCESS_NOISE_KINDS = new Set([
    "claim", "release", "auto_read", "read", "ack", "receipt", "heartbeat", "status", "process", "log",
  ]);
  const SHORT_PROCESS_NOISE_RE = /^(?:认领|已认领|交还|已交还|释放认领|归还认领|自动已读|已自动标读|已读回执|已自动签收|claim|release|auto[_-]?read)\b/i;

  function isProcessNoiseMessage(m) {
    if (!m || typeof m !== "object") return false;
    if (m.self || m.fromId === "owner") return false;
    if (m.needsHuman || m.milestone || m.nextWork) return false;
    if (Array.isArray(m.attachments) && m.attachments.length > 0) return false;
    if (typeof m.detail === "string" && m.detail.trim()) return false;
    const kind = String(m.kind || "").toLowerCase();
    if (kind === "submit" || kind === "review" || kind === "dispatch") return false;
    if (m.processNoise === true || m.isProcessLog === true) return true;
    if (PROCESS_NOISE_KINDS.has(kind)) return true;
    if (kind === "system") return true;
    const hasTargets = Array.isArray(m.targets) && m.targets.length > 0;
    const txt = String(m.text || "").trim();
    const title = String(m.title || "").trim();
    if (!hasTargets && !m.replyTo && txt.length <= 80 && (SHORT_PROCESS_NOISE_RE.test(txt) || SHORT_PROCESS_NOISE_RE.test(title))) {
      return true;
    }
    return false;
  }

  function shouldCollapseLongBody(rawText) {
    const text = String(rawText || "");
    if (text.length > 360) return true;
    return text.length > 220 && text.split(/\r?\n/).length > 8;
  }

  // ---- Zero-dependency safe DOM rich-text & LaTeX formula renderer ----
  // Security guarantees:
  // - Pure DOM node construction only; all user text goes through createTextNode/textContent.
  // - Only http:/https: URLs become clickable <a> links (checked via URL.protocol).
  // - Never embeds Extended_Pictographic characters in HTML source.
  const RT_CHAR_HARR = String.fromCharCode(0x2194);
  const RT_CHAR_VARR = String.fromCharCode(0x2195);
  const RT_CHAR_NWARR = String.fromCharCode(0x2196);
  const RT_CHAR_NEARR = String.fromCharCode(0x2197);
  const RT_CHAR_SEARR = String.fromCharCode(0x2198);
  const RT_CHAR_SWARR = String.fromCharCode(0x2199);
  const RT_CHAR_HOOKL = String.fromCharCode(0x21a9);
  const RT_CHAR_HOOKR = String.fromCharCode(0x21aa);
  const RT_CHAR_COPY = String.fromCharCode(0x00a9);
  const RT_CHAR_REG = String.fromCharCode(0x00ae);
  const RT_CHAR_TM = String.fromCharCode(0x2122);

  const RT_HTML_ENTITIES = {
    nbsp: "\u00a0", lt: "<", gt: ">", amp: "&", quot: '"', apos: "'",
    times: "×", middot: "·", sdot: "·", divide: "÷", plusmn: "±", deg: "°",
    rarr: "→", larr: "←", harr: RT_CHAR_HARR, rArr: "⇒", lArr: "⇐", hArr: "⇔",
    le: "≤", ge: "≥", ne: "≠", asymp: "≈", approx: "≈", equiv: "≡", infin: "∞",
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", zeta: "ζ",
    eta: "η", theta: "θ", iota: "ι", kappa: "κ", lambda: "λ", mu: "μ", micro: "μ",
    nu: "ν", xi: "ξ", pi: "π", rho: "ρ", sigma: "σ", tau: "τ", upsilon: "υ",
    phi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    ndash: "–", mdash: "—", hellip: "…", bull: "•", prime: "′", Prime: "″",
    copy: RT_CHAR_COPY, reg: RT_CHAR_REG, trade: RT_CHAR_TM,
  };

  function decodeHtmlEntities(str) {
    const s = String(str || "");
    if (!s.includes("&")) return s;
    return s.replace(/&(?:#x([0-9a-f]{1,6})|#([0-9]{1,7})|([a-zA-Z][a-zA-Z0-9]{1,12}));/g, (m, hex, dec, name) => {
      if (hex || dec) {
        const cp = hex ? parseInt(hex, 16) : parseInt(dec, 10);
        if (Number.isInteger(cp) && cp >= 0x20 && cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff)) {
          try { return String.fromCodePoint(cp); } catch { return m; }
        }
        return m;
      }
      return Object.prototype.hasOwnProperty.call(RT_HTML_ENTITIES, name) ? RT_HTML_ENTITIES[name] : m;
    });
  }

  function tryParseSafeHttpUrl(rawHref) {
    const s = String(rawHref || "").trim();
    if (!s || /\s/.test(s)) return "";
    try {
      const parsed = new URL(s);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") return parsed.href;
    } catch { /* ignore */ }
    return "";
  }

  const RT_LATEX_SYMBOLS = {
    alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ϵ", varepsilon: "ε",
    zeta: "ζ", eta: "η", theta: "θ", vartheta: "ϑ", iota: "ι", kappa: "κ",
    lambda: "λ", mu: "μ", nu: "ν", xi: "ξ", pi: "π", varpi: "ϖ", rho: "ρ",
    varrho: "ϱ", sigma: "σ", varsigma: "ς", tau: "τ", upsilon: "υ", phi: "ϕ",
    varphi: "φ", chi: "χ", psi: "ψ", omega: "ω",
    Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Xi: "Ξ", Pi: "Π",
    Sigma: "Σ", Upsilon: "Υ", Phi: "Φ", Psi: "Ψ", Omega: "Ω",
    times: "×", cdot: "·", cdotp: "·", div: "÷", pm: "±", mp: "∓", ast: "∗",
    star: "⋆", circ: "∘", bullet: "•", oplus: "⊕", ominus: "⊖", otimes: "⊗", odot: "⊙", oslash: "⊘",
    dagger: "†", ddagger: "‡",
    approx: "≈", equiv: "≡", neq: "≠", ne: "≠", leq: "≤", le: "≤", geq: "≥", ge: "≥",
    leqslant: "⩽", geqslant: "⩾", lesssim: "≲", gtrsim: "≳", doteq: "≐", triangleq: "≜",
    ll: "≪", gg: "≫", sim: "∼", simeq: "≃", cong: "≅", propto: "∝",
    infty: "∞", partial: "∂", nabla: "∇", sum: "∑", prod: "∏",
    int: "∫", iint: "∬", oint: "∮",
    in: "∈", notin: "∉", subset: "⊂", subseteq: "⊆", supset: "⊃", supseteq: "⊇",
    subsetneq: "⊊", supsetneq: "⊋", setminus: "∖",
    cup: "∪", cap: "∩", emptyset: "∅", varnothing: "∅",
    forall: "∀", exists: "∃", neg: "¬", lnot: "¬", land: "∧", wedge: "∧", lor: "∨", vee: "∨",
    therefore: "∴", because: "∵", angle: "∠", perp: "⊥", bot: "⊥", top: "⊤", parallel: "∥",
    triangle: "△", bigtriangleup: "△", triangledown: "▽", bigtriangledown: "▽",
    square: "□", Box: "□", diamond: "◇", Diamond: "◇", lozenge: "◊", checkmark: "✓",
    degree: "°", textdegree: "°", celsius: "℃", AA: "Å", angstrom: "Å", micro: "μ",
    permil: "‰", perthousand: "‰", hbar: "ℏ", ell: "ℓ", Re: "ℜ", Im: "ℑ",
    dots: "…", ldots: "…", cdots: "⋯", vdots: "⋮", ddots: "⋱", prime: "′",
    to: "→", rightarrow: "→", longrightarrow: "→", leftarrow: "←", gets: "←", longleftarrow: "←",
    leftrightarrow: RT_CHAR_HARR, longleftrightarrow: RT_CHAR_HARR,
    Rightarrow: "⇒", implies: "⇒", Longrightarrow: "⇒", Leftarrow: "⇐", Longleftarrow: "⇐",
    Leftrightarrow: "⇔", iff: "⇔", Longleftrightarrow: "⇔",
    rightleftharpoons: "⇌", leftrightharpoons: "⇋", leftharpoons: "⇌",
    rightharpoonup: "⇀", rightharpoondown: "⇁", leftharpoonup: "↼", leftharpoondown: "↽",
    hookrightarrow: RT_CHAR_HOOKR, hookleftarrow: RT_CHAR_HOOKL, twoheadrightarrow: "↠", twoheadleftarrow: "↞",
    rightsquigarrow: "⇝", leadsto: "⇝", nrightarrow: "↛", nleftarrow: "↚", nRightarrow: "⇏", nLeftrightarrow: "⇎",
    uparrow: "↑", downarrow: "↓", updownarrow: RT_CHAR_VARR, Uparrow: "⇑", Downarrow: "⇓", Updownarrow: "⇕",
    nearrow: RT_CHAR_NEARR, searrow: RT_CHAR_SEARR, nwarrow: RT_CHAR_NWARR, swarrow: RT_CHAR_SWARR, mapsto: "↦", longmapsto: "↦",
    langle: "⟨", rangle: "⟩", lfloor: "⌊", rfloor: "⌋", lceil: "⌈", rceil: "⌉",
    vert: "|", mid: "|", Vert: "∥", backslash: "\\",
    quad: "\u2003", qquad: "\u2003\u2003", enspace: "\u2002", thinspace: "\u2009",
  };
  const RT_LATEX_FUNCS = new Set([
    "sin", "cos", "tan", "cot", "sec", "csc", "arcsin", "arccos", "arctan",
    "sinh", "cosh", "tanh", "log", "ln", "lg", "exp", "lim", "limsup", "liminf",
    "sup", "inf", "max", "min", "arg", "det", "dim", "ker", "deg", "gcd", "Pr", "mod",
  ]);
  const RT_MATHBB_MAP = { R: "ℝ", N: "ℕ", Z: "ℤ", Q: "ℚ", C: "ℂ", E: "𝔼", P: "ℙ" };
  const RT_SIZE_PREFIXES = new Set([
    "left", "right", "big", "Big", "bigg", "Bigg", "bigl", "bigr", "Bigl", "Bigr",
    "biggl", "biggr", "Biggl", "Biggr", "displaystyle", "textstyle", "scriptstyle",
    "scriptscriptstyle", "limits", "nolimits", "middle",
  ]);
  const RT_COMBINING_ACCENTS = {
    hat: "\u0302", widehat: "\u0302", tilde: "\u0303", widetilde: "\u0303",
    vec: "\u20d7", dot: "\u0307", ddot: "\u0308", acute: "\u0301", grave: "\u0300", check: "\u030c",
  };

  function skipMathSpaces(s, i) {
    while (i < s.length && (s[i] === " " || s[i] === "\t" || s[i] === "\r" || s[i] === "\n")) i++;
    return i;
  }

  function readBracedArg(s, i) {
    i = skipMathSpaces(s, i);
    if (i >= s.length) return { content: "", next: i, braced: false };
    if (s[i] === "{") {
      let depth = 1;
      let j = i + 1;
      while (j < s.length && depth > 0) {
        if (s[j] === "\\") { j += 2; continue; }
        if (s[j] === "{") depth++;
        else if (s[j] === "}") depth--;
        j++;
      }
      const end = depth === 0 ? j - 1 : j;
      return { content: s.slice(i + 1, end), next: j, braced: true };
    }
    if (s[i] === "\\") {
      const m = /^\\(?:[a-zA-Z]+|[^a-zA-Z])/.exec(s.slice(i));
      if (m) return { content: m[0], next: i + m[0].length, braced: false };
    }
    return { content: s[i], next: i + 1, braced: false };
  }

  function readOptionalBracketArg(s, i) {
    i = skipMathSpaces(s, i);
    if (i >= s.length || s[i] !== "[") return null;
    let depth = 1;
    let j = i + 1;
    while (j < s.length && depth > 0) {
      if (s[j] === "\\") { j += 2; continue; }
      if (s[j] === "[") depth++;
      else if (s[j] === "]") depth--;
      j++;
    }
    if (depth !== 0) return null;
    return { content: s.slice(i + 1, j - 1), next: j };
  }

  function renderChemFormula(raw, target) {
    const src = String(raw || "").trim();
    const wrap = make("span", null, "rt-math-rm");
    let i = 0;
    let prevWasAtom = false;
    while (i < src.length) {
      if (src.startsWith("<=>", i) || src.startsWith("<=>>", i)) {
        const len = src.startsWith("<=>>", i) ? 4 : 3;
        wrap.append(document.createTextNode(" ⇌ "));
        i += len; prevWasAtom = false; continue;
      }
      if (src.startsWith("<->", i)) {
        wrap.append(document.createTextNode(" " + RT_CHAR_HARR + " "));
        i += 3; prevWasAtom = false; continue;
      }
      if (src.startsWith("->", i)) {
        wrap.append(document.createTextNode(" → "));
        i += 2; prevWasAtom = false; continue;
      }
      if (src.startsWith("<-", i)) {
        wrap.append(document.createTextNode(" ← "));
        i += 2; prevWasAtom = false; continue;
      }
      if (src[i] === "\\") {
        const cm = /^\\([a-zA-Z]+)/.exec(src.slice(i));
        if (cm && Object.prototype.hasOwnProperty.call(RT_LATEX_SYMBOLS, cm[1])) {
          wrap.append(document.createTextNode(RT_LATEX_SYMBOLS[cm[1]]));
          i += cm[0].length; prevWasAtom = false; continue;
        }
      }
      if (src[i] === "^" || src[i] === "_") {
        const isSup = src[i] === "^";
        const arg = readBracedArg(src, i + 1);
        const tag = make(isSup ? "sup" : "sub");
        let val = arg.content;
        if (isSup && !arg.braced) {
          let k = arg.next;
          while (k < src.length && /[0-9+\-]/.test(src[k])) { val += src[k]; k++; }
          arg.next = k;
        }
        if (val.includes("\\")) {
          renderLatexNodes(val, tag, false, 1);
        } else {
          tag.textContent = val;
        }
        wrap.append(tag);
        i = arg.next;
        prevWasAtom = false;
        continue;
      }
      if (/[A-Za-z)\]}]/.test(src[i])) {
        wrap.append(document.createTextNode(src[i]));
        prevWasAtom = true;
        i++;
        continue;
      }
      if (/[0-9]/.test(src[i]) && prevWasAtom) {
        let j = i;
        while (j < src.length && /[0-9.]/.test(src[j])) j++;
        const sub = make("sub", src.slice(i, j));
        wrap.append(sub);
        i = j;
        prevWasAtom = false;
        continue;
      }
      if ((src[i] === "+" || src[i] === "-") && prevWasAtom && (i + 1 >= src.length || /[\s,;.)\]]/.test(src[i + 1]))) {
        wrap.append(make("sup", src[i] === "-" ? "−" : "+"));
        i++;
        prevWasAtom = false;
        continue;
      }
      if (src[i] === " " || src[i] === "\t") {
        wrap.append(document.createTextNode(" "));
        while (i < src.length && (src[i] === " " || src[i] === "\t")) i++;
        prevWasAtom = false;
        continue;
      }
      wrap.append(document.createTextNode(src[i]));
      prevWasAtom = false;
      i++;
    }
    target.append(wrap);
  }

  function renderPhysicalUnit(raw, target) {
    const src = String(raw || "").trim();
    const wrap = make("span", null, "rt-math-rm");
    let i = 0;
    while (i < src.length) {
      const sci = /^([0-9]+(?:\.[0-9]+)?)[eE]([+\-]?[0-9]+)/.exec(src.slice(i));
      if (sci) {
        wrap.append(document.createTextNode(sci[1] + "×10"), make("sup", sci[2]));
        i += sci[0].length;
        continue;
      }
      if (src[i] === "^") {
        const arg = readBracedArg(src, i + 1);
        let val = arg.content;
        if (!arg.braced) {
          let k = arg.next;
          while (k < src.length && /[0-9+\-]/.test(src[k])) { val += src[k]; k++; }
          arg.next = k;
        }
        wrap.append(make("sup", val));
        i = arg.next;
        continue;
      }
      if (src.startsWith("//", i)) {
        wrap.append(document.createTextNode("/"));
        i += 2; continue;
      }
      if (src[i] === "*") {
        wrap.append(document.createTextNode("·"));
        i++; continue;
      }
      wrap.append(document.createTextNode(src[i]));
      i++;
    }
    target.append(wrap);
  }

  function renderLatexNodes(tex, target, isDisplay, depth = 0) {
    const s = String(tex || "");
    if (depth > 22) {
      target.append(document.createTextNode(s));
      return;
    }
    let i = 0;
    while (i < s.length) {
      const ch = s[i];
      if (ch === "\r" || ch === "\n" || ch === " " || ch === "\t") {
        i++;
        continue;
      }
      if (ch === "~") {
        target.append(document.createTextNode("\u00a0"));
        i++; continue;
      }
      if (ch === "&") {
        target.append(document.createTextNode(" "));
        i++; continue;
      }
      if (ch === "{" || ch === "}") {
        if (ch === "{") {
          const grp = readBracedArg(s, i);
          renderLatexNodes(grp.content, target, isDisplay, depth + 1);
          i = grp.next;
        } else {
          i++;
        }
        continue;
      }
      if (ch === "_" || ch === "^") {
        const isSup = ch === "^";
        const arg = readBracedArg(s, i + 1);
        i = arg.next;
        const trimmed = arg.content.trim();
        if (isSup && (trimmed === "\\circ" || trimmed === "\\degree")) {
          target.append(document.createTextNode("°"));
          continue;
        }
        const subSup = make(isSup ? "sup" : "sub");
        renderLatexNodes(arg.content, subSup, false, depth + 1);
        target.append(subSup);
        continue;
      }
      if (ch === "\\") {
        if (i + 1 >= s.length) { i++; continue; }
        const nxt = s[i + 1];
        if (nxt === "\\") {
          target.append(make("br"));
          i += 2; continue;
        }
        if (nxt === "," || nxt === ":" || nxt === ";" || nxt === " ") {
          target.append(document.createTextNode(nxt === "," ? "\u2009" : " "));
          i += 2; continue;
        }
        if (nxt === "!") { i += 2; continue; }
        if ("%{}_#&$".includes(nxt)) {
          target.append(document.createTextNode(nxt));
          i += 2; continue;
        }
        const cmdMatch = /^\\([a-zA-Z]+)/.exec(s.slice(i));
        if (!cmdMatch) {
          target.append(document.createTextNode(nxt));
          i += 2; continue;
        }
        const cmd = cmdMatch[1];
        i += cmdMatch[0].length;

        if (RT_SIZE_PREFIXES.has(cmd)) {
          const after = skipMathSpaces(s, i);
          if ((cmd === "left" || cmd === "right") && s[after] === ".") {
            i = after + 1;
          }
          continue;
        }
        if (cmd === "label" || cmd === "phantom" || cmd === "hphantom" || cmd === "vphantom" || cmd === "hspace" || cmd === "vspace") {
          const skipArg = readBracedArg(s, i);
          i = skipArg.next;
          continue;
        }
        if (cmd === "tag") {
          const tagArg = readBracedArg(s, i);
          i = tagArg.next;
          const tagSpan = make("span", " (" + tagArg.content.trim() + ")", "rt-math-rm");
          target.append(tagSpan);
          continue;
        }
        if (cmd === "color") {
          const colorName = readBracedArg(s, i);
          i = colorName.next;
          continue;
        }
        if (cmd === "textcolor" || cmd === "colorbox") {
          const cArg = readBracedArg(s, i);
          const bodyArg = readBracedArg(s, cArg.next);
          i = bodyArg.next;
          renderLatexNodes(bodyArg.content, target, isDisplay, depth + 1);
          continue;
        }
        if (cmd === "frac" || cmd === "dfrac" || cmd === "tfrac" || cmd === "cfrac") {
          const numArg = readBracedArg(s, i);
          const denArg = readBracedArg(s, numArg.next);
          i = denArg.next;
          const fracEl = make("span", null, "rt-frac" + (isDisplay || cmd === "dfrac" || cmd === "cfrac" ? "" : " is-inline"));
          const numEl = make("span", null, "rt-frac-num");
          const denEl = make("span", null, "rt-frac-den");
          renderLatexNodes(numArg.content, numEl, false, depth + 1);
          renderLatexNodes(denArg.content, denEl, false, depth + 1);
          fracEl.append(numEl, denEl);
          target.append(fracEl);
          continue;
        }
        if (cmd === "sqrt") {
          const optIdx = readOptionalBracketArg(s, i);
          if (optIdx) i = optIdx.next;
          const bodyArg = readBracedArg(s, i);
          i = bodyArg.next;
          const wrap = make("span", null, "rt-sqrt");
          if (optIdx && optIdx.content.trim()) {
            const sup = make("sup");
            renderLatexNodes(optIdx.content, sup, false, depth + 1);
            wrap.append(sup);
          }
          const bodySpan = make("span", null, "rt-sqrt-body");
          renderLatexNodes(bodyArg.content, bodySpan, false, depth + 1);
          wrap.append(make("span", "√", "rt-sqrt-rad"), bodySpan);
          target.append(wrap);
          continue;
        }
        if (cmd === "text" || cmd === "textrm" || cmd === "mathrm" || cmd === "operatorname" || cmd === "textup" || cmd === "mbox" || cmd === "hbox") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-rm");
          if (cmd === "text" || cmd === "textrm" || cmd === "mbox" || cmd === "hbox") {
            span.textContent = arg.content.replace(/\\([%_{}#&$])/g, "$1");
          } else {
            renderLatexNodes(arg.content, span, false, depth + 1);
          }
          target.append(span);
          continue;
        }
        if (cmd === "mathbf" || cmd === "boldsymbol" || cmd === "bm" || cmd === "textbf") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, cmd === "textbf" ? "rt-math-rm rt-math-bf" : "rt-math-bf");
          if (cmd === "textbf") span.textContent = arg.content;
          else renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "mathit" || cmd === "textit") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-it");
          renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "texttt" || cmd === "mathtt") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          target.append(make("span", arg.content, "rt-math-tt"));
          continue;
        }
        if (cmd === "mathbb") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const mapped = arg.content.replace(/[A-Z]/g, c => RT_MATHBB_MAP[c] || c);
          target.append(make("span", mapped, "rt-math-bf"));
          continue;
        }
        if (cmd === "mathcal" || cmd === "mathscr" || cmd === "mathfrak") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          target.append(make("span", arg.content, "rt-math-it"));
          continue;
        }
        if (cmd === "ce") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          renderChemFormula(arg.content, target);
          continue;
        }
        if (cmd === "pu" || cmd === "si") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          renderPhysicalUnit(arg.content, target);
          continue;
        }
        if (cmd === "SI") {
          const valArg = readBracedArg(s, i);
          const unitArg = readBracedArg(s, valArg.next);
          i = unitArg.next;
          renderLatexNodes(valArg.content, target, false, depth + 1);
          target.append(document.createTextNode("\u2009"));
          renderPhysicalUnit(unitArg.content, target);
          continue;
        }
        if (cmd === "textsuperscript" || cmd === "textsubscript") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const el = make(cmd === "textsuperscript" ? "sup" : "sub");
          renderLatexNodes(arg.content, el, false, depth + 1);
          target.append(el);
          continue;
        }
        if (cmd === "overset" || cmd === "stackrel" || cmd === "underset") {
          const firstArg = readBracedArg(s, i);
          const secondArg = readBracedArg(s, firstArg.next);
          i = secondArg.next;
          const stack = make("span", null, "rt-arrow-stack");
          if (cmd === "underset") {
            const midEl = make("span", null, "rt-arrow-mid");
            renderLatexNodes(secondArg.content, midEl, false, depth + 1);
            const botEl = make("span", null, "rt-arrow-bot");
            renderLatexNodes(firstArg.content, botEl, false, depth + 1);
            stack.append(midEl, botEl);
          } else {
            const topEl = make("span", null, "rt-arrow-top");
            renderLatexNodes(firstArg.content, topEl, false, depth + 1);
            const midEl = make("span", null, "rt-arrow-mid");
            renderLatexNodes(secondArg.content, midEl, false, depth + 1);
            stack.append(topEl, midEl);
          }
          target.append(stack);
          continue;
        }
        if (cmd === "substack") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const parts = arg.content.split(/\\\\/).map(x => x.trim()).filter(Boolean);
          for (let pIdx = 0; pIdx < parts.length; pIdx++) {
            if (pIdx > 0) target.append(document.createTextNode(", "));
            renderLatexNodes(parts[pIdx], target, false, depth + 1);
          }
          continue;
        }
        if (cmd === "bar" || cmd === "overline") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const span = make("span", null, "rt-math-overline");
          renderLatexNodes(arg.content, span, false, depth + 1);
          target.append(span);
          continue;
        }
        if (cmd === "underline") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const u = make("u");
          renderLatexNodes(arg.content, u, false, depth + 1);
          target.append(u);
          continue;
        }
        if (cmd === "boxed") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const box = make("span", null, "rt-math-box");
          renderLatexNodes(arg.content, box, isDisplay, depth + 1);
          target.append(box);
          continue;
        }
        if (cmd === "cancel" || cmd === "bcancel" || cmd === "xcancel") {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const cEl = make("span", null, "rt-math-cancel");
          renderLatexNodes(arg.content, cEl, false, depth + 1);
          target.append(cEl);
          continue;
        }
        if (Object.prototype.hasOwnProperty.call(RT_COMBINING_ACCENTS, cmd)) {
          const arg = readBracedArg(s, i);
          i = arg.next;
          const accent = RT_COMBINING_ACCENTS[cmd];
          const plain = arg.content.trim();
          if (plain.length === 1) {
            target.append(document.createTextNode(plain + accent));
          } else {
            const sp = make("span");
            renderLatexNodes(arg.content, sp, false, depth + 1);
            sp.append(document.createTextNode(accent));
            target.append(sp);
          }
          continue;
        }
        if (cmd === "xrightarrow" || cmd === "xleftarrow" || cmd === "xleftrightarrow" || cmd === "xrightleftharpoons" ||
            cmd === "xlongequal" || cmd === "xRightarrow" || cmd === "xLeftarrow" || cmd === "xLeftrightarrow" ||
            cmd === "xhookrightarrow" || cmd === "xhookleftarrow") {
          const botOpt = readOptionalBracketArg(s, i);
          if (botOpt) i = botOpt.next;
          const nextNonSpace = skipMathSpaces(s, i);
          let topContent = "";
          if (nextNonSpace < s.length && s[nextNonSpace] === "{") {
            const topArg = readBracedArg(s, nextNonSpace);
            topContent = topArg.content;
            i = topArg.next;
          }
          const glyphMap = {
            xrightarrow: "→",
            xleftarrow: "←",
            xleftrightarrow: RT_CHAR_HARR,
            xrightleftharpoons: "⇌",
            xlongequal: "=",
            xRightarrow: "⇒",
            xLeftarrow: "⇐",
            xLeftrightarrow: "⇔",
            xhookrightarrow: RT_CHAR_HOOKR,
            xhookleftarrow: RT_CHAR_HOOKL,
          };
          const glyph = glyphMap[cmd] || "→";
          const hasTop = Boolean(topContent.trim());
          const hasBot = Boolean(botOpt && botOpt.content.trim());
          if (!hasTop && !hasBot) {
            target.append(document.createTextNode(" " + glyph + " "));
            continue;
          }
          const stack = make("span", null, "rt-arrow-stack");
          if (hasTop) {
            const topEl = make("span", null, "rt-arrow-top");
            renderLatexNodes(topContent, topEl, false, depth + 1);
            stack.append(topEl);
          }
          stack.append(make("span", glyph, "rt-arrow-mid"));
          if (hasBot) {
            const botEl = make("span", null, "rt-arrow-bot");
            renderLatexNodes(botOpt.content, botEl, false, depth + 1);
            stack.append(botEl);
          }
          target.append(stack);
          continue;
        }
        if (cmd === "begin") {
          const envArg = readBracedArg(s, i);
          const envName = envArg.content.trim();
          const endToken = "\\end{" + envName + "}";
          const endPos = s.indexOf(endToken, envArg.next);
          if (endPos >= 0) {
            const inner = s.slice(envArg.next, endPos);
            i = endPos + endToken.length;
            const rows = inner.split(/\\\\(?:\[[^\]]*\])?/).map(r => r.trim()).filter(Boolean);
            if (envName === "cases") {
              const casesWrap = make("span", null, "rt-cases");
              const rowsBox = make("span", null, "rt-cases-rows");
              for (const r of rows) {
                const rowEl = make("span");
                const cols = r.split("&");
                for (let cIdx = 0; cIdx < cols.length; cIdx++) {
                  if (cIdx > 0) rowEl.append(document.createTextNode(", \u2003"));
                  renderLatexNodes(cols[cIdx], rowEl, false, depth + 1);
                }
                rowsBox.append(rowEl);
              }
              casesWrap.append(make("span", "{", "rt-cases-brace"), rowsBox);
              target.append(casesWrap);
            } else {
              for (let rIdx = 0; rIdx < rows.length; rIdx++) {
                if (rIdx > 0) target.append(make("br"));
                renderLatexNodes(rows[rIdx].replace(/&/g, " "), target, isDisplay, depth + 1);
              }
            }
            continue;
          }
        }
        if (Object.prototype.hasOwnProperty.call(RT_LATEX_SYMBOLS, cmd)) {
          const sym = RT_LATEX_SYMBOLS[cmd];
          const spacedOps = "×÷±∓≈≡≠≤≥≪≫∼≃≅∝∈∉⊂⊆⊃⊇∪∩→←⇒⇐⇔⇌↦" + RT_CHAR_HARR;
          const pad = spacedOps.includes(sym) ? (" " + sym + " ") : sym;
          target.append(document.createTextNode(pad));
          continue;
        }
        if (RT_LATEX_FUNCS.has(cmd)) {
          target.append(make("span", cmd, "rt-math-rm"));
          continue;
        }
        // Unknown command: strip leading backslash gently if followed by braced content, else render name
        target.append(document.createTextNode(cmd));
        continue;
      }

      if (ch === "+" || ch === "=" || ch === "<" || ch === ">") {
        target.append(document.createTextNode(" " + ch + " "));
        i++; continue;
      }
      if (ch === "-") {
        target.append(document.createTextNode("−"));
        i++; continue;
      }
      // Run of ordinary chars
      let j = i + 1;
      while (j < s.length && !"\\_{}^~&+=-<> \t\r\n".includes(s[j])) j++;
      target.append(document.createTextNode(s.slice(i, j)));
      i = j;
    }
  }

  function renderLatexToDom(tex, isDisplay) {
    const raw = String(tex || "").trim();
    if (!isDisplay) {
      const span = make("span", null, "rt-math-inline");
      renderLatexNodes(raw, span, false, 0);
      return span;
    }
    const box = make("div", null, "rt-math-block");
    const envMatch = /^\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?|split)\}([\s\S]*?)\\end\{\1\}$/.exec(raw);
    const body = envMatch ? envMatch[2].trim() : raw;
    const isMultiLine = Boolean(envMatch && envMatch[1] !== "equation" && envMatch[1] !== "equation*") ||
      (!/^\\begin\{cases\}/.test(body) && /\\\\/.test(body));
    if (isMultiLine && !/\\begin\{cases\}/.test(body)) {
      const lines = body.split(/\\\\(?:\[[^\]]*\])?/).map(l => l.trim()).filter(Boolean);
      for (const ln of lines) {
        const lineEl = make("div", null, "rt-math-line");
        renderLatexNodes(ln.replace(/&/g, " "), lineEl, true, 0);
        box.append(lineEl);
      }
    } else {
      const lineEl = make("div", null, "rt-math-line");
      renderLatexNodes(body, lineEl, true, 0);
      box.append(lineEl);
    }
    return box;
  }

  function findClosingInlineDollar(s, openIdx) {
    if (openIdx + 1 >= s.length) return -1;
    // Do not open inline math if $ is immediately followed by whitespace or another $
    if (/\s/.test(s[openIdx + 1]) || s[openIdx + 1] === "$") return -1;
    const afterOpen = s.slice(openIdx + 1);
    // Protect shell env variables like $HOME, $PATH, $EXOSKELETON_HOME (not math)
    if (/^[A-Z_][A-Z0-9_]{2,}(?=$|[\s,.;:!?/\\)\]}，。；：、])/.test(afterOpen)) return -1;
    // Protect standalone prices like "$100，" or "$5 to $10" from pairing with a later $ on the same line
    if (/^[0-9][0-9,.]*(?=$|[，。；：、！？]|[,.;!?](?:\s|$)|\s+(?:to|and|or|per|for|vs|–|-|USD|RMB|CNY)\b)/i.test(afterOpen)) {
      return -1;
    }
    let braceDepth = 0;
    for (let j = openIdx + 1; j < s.length; j++) {
      const c = s[j];
      if (c === "\\") { j++; continue; }
      if (c === "\n") return -1;
      if (c === "{") { braceDepth++; continue; }
      if (c === "}") { if (braceDepth > 0) braceDepth--; continue; }
      if (braceDepth === 0) {
        // Inline math cannot cross backticks (inline code) or CJK clause/sentence punctuation outside \text{...}
        if (c === "`" || "，。；！？、".includes(c)) return -1;
      }
      if (c === "$") {
        if (j === openIdx + 1) return -1;
        if (/\s/.test(s[j - 1])) return -1;
        // Closing $ immediately followed by a digit (e.g. "$5 to $10") is currency, not math
        if (j + 1 < s.length && /[0-9]/.test(s[j + 1])) return -1;
        if (braceDepth !== 0) return -1;
        const inner = s.slice(openIdx + 1, j);
        // Currency range protection: e.g. "$5 to $10" / "$100 and $200"
        if (/^[0-9][0-9,.]*\s+(?:to|and|or|per|for|vs|–|-)\b/i.test(inner) && !/[\\_^{}=×]/.test(inner)) {
          return -1;
        }
        return j;
      }
    }
    return -1;
  }

  const RT_ALLOWED_INLINE_TAGS = new Set(["sub", "sup", "b", "strong", "i", "em", "u", "s", "del", "code", "mark", "span"]);

  function parseSafeTagAttrs(attrStr) {
    const out = {};
    const re = /\b(abbr|title)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let m;
    while ((m = re.exec(attrStr || "")) !== null) {
      out[m[1].toLowerCase()] = decodeHtmlEntities(m[2] !== undefined ? m[2] : (m[3] || ""));
    }
    return out;
  }

  function findMatchingCloseTag(s, startPos, tagName) {
    const lowerTag = tagName.toLowerCase();
    const re = new RegExp("<(/?)" + lowerTag + "(?:\\s[^>]*)?>", "gi");
    re.lastIndex = startPos;
    let depth = 1;
    let m;
    while ((m = re.exec(s)) !== null) {
      if (m[1] === "/") {
        depth--;
        if (depth === 0) return { closeStart: m.index, closeEnd: re.lastIndex };
      } else if (!m[0].endsWith("/>")) {
        depth++;
      }
    }
    return null;
  }

  function findBalancedParenEnd(s, openParenIdx) {
    let depth = 1;
    let j = openParenIdx + 1;
    while (j < s.length && depth > 0) {
      if (s[j] === "\\") { j += 2; continue; }
      if (s[j] === "(") depth++;
      else if (s[j] === ")") depth--;
      j++;
    }
    return depth === 0 ? j - 1 : -1;
  }

  function basenameFromFileUrl(rawDest) {
    const stripped = String(rawDest || "").replace(/^file:\x2f\x2f+/i, "").split(/[?#]/)[0];
    try {
      const dec = decodeURIComponent(stripped);
      const parts = dec.split(/[\\/]/).filter(Boolean);
      return parts[parts.length - 1] || dec || "文件";
    } catch {
      const parts = stripped.split(/[\\/]/).filter(Boolean);
      return parts[parts.length - 1] || "文件";
    }
  }

  function renderInlineNodes(text, target, depth = 0) {
    const s = String(text || "");
    if (!s) return;
    if (depth > 14) {
      target.append(document.createTextNode(decodeHtmlEntities(s)));
      return;
    }
    let pos = 0;
    let plainBuf = "";
    const flushPlain = () => {
      if (!plainBuf) return;
      target.append(document.createTextNode(decodeHtmlEntities(plainBuf)));
      plainBuf = "";
    };

    while (pos < s.length) {
      const ch = s[pos];

      // 1. HTML comment <!-- ... -->
      if (ch === "<" && s.startsWith("<!--", pos)) {
        const endC = s.indexOf("-->", pos + 4);
        if (endC >= 0) {
          flushPlain();
          pos = endC + 3;
          continue;
        }
      }

      // 2. Inline code `...` (never parses LaTeX / Markdown / HTML inside)
      if (ch === "`") {
        let ticks = 1;
        while (pos + ticks < s.length && s[pos + ticks] === "`") ticks++;
        const marker = s.slice(pos, pos + ticks);
        const closeIdx = s.indexOf(marker, pos + ticks);
        if (closeIdx >= 0) {
          flushPlain();
          let codeStr = s.slice(pos + ticks, closeIdx);
          if (codeStr.length >= 2 && codeStr.startsWith(" ") && codeStr.endsWith(" ") && /[^ ]/.test(codeStr)) {
            codeStr = codeStr.slice(1, -1);
          }
          target.append(make("code", codeStr, "rt-inline-code"));
          pos = closeIdx + ticks;
          continue;
        }
      }

      // 3. Backslash escapes, inline \( ... \) LaTeX, and bare scientific LaTeX macros (never touches file paths)
      if (ch === "\\" && pos + 1 < s.length) {
        const nxt = s[pos + 1];
        if (nxt === "(") {
          const endM = s.indexOf("\\)", pos + 2);
          if (endM >= 0) {
            flushPlain();
            target.append(renderLatexToDom(s.slice(pos + 2, endM), false));
            pos = endM + 2;
            continue;
          }
        }
        const prevCh = pos > 0 ? s[pos - 1] : "";
        if (!/[A-Za-z0-9:\\/]/.test(prevCh)) {
          const bareMacro = /^\\(ddagger|dagger|xrightarrow|xleftarrow|xleftrightarrow|xrightleftharpoons|xlongequal|rightleftharpoons|leftrightharpoons|longrightarrow|longleftarrow|longleftrightarrow)(?![A-Za-z])/.exec(s.slice(pos));
          if (bareMacro) {
            const cmdName = bareMacro[1];
            let macroEnd = pos + bareMacro[0].length;
            if (cmdName.startsWith("x")) {
              const botOpt = readOptionalBracketArg(s, macroEnd);
              if (botOpt) macroEnd = botOpt.next;
              const ns = skipMathSpaces(s, macroEnd);
              if (ns < s.length && s[ns] === "{") {
                const topA = readBracedArg(s, ns);
                macroEnd = topA.next;
              }
            }
            flushPlain();
            target.append(renderLatexToDom(s.slice(pos, macroEnd), false));
            pos = macroEnd;
            continue;
          }
        }
        if ("$*_`[]()#~|<>\\!-+.".includes(nxt)) {
          plainBuf += nxt;
          pos += 2;
          continue;
        }
      }

      // 4. Inline $...$ LaTeX (protects $100, $5 to $10, $HOME)
      if (ch === "$") {
        const closeDollar = findClosingInlineDollar(s, pos);
        if (closeDollar > pos + 1) {
          flushPlain();
          target.append(renderLatexToDom(s.slice(pos + 1, closeDollar), false));
          pos = closeDollar + 1;
          continue;
        }
      }

      // 5. Image markdown ![alt](url) -> clean reference pill (no external image load)
      if (ch === "!" && s[pos + 1] === "[") {
        const closeBracket = s.indexOf("]", pos + 2);
        if (closeBracket >= 0 && s[closeBracket + 1] === "(") {
          const closeParen = findBalancedParenEnd(s, closeBracket + 1);
          if (closeParen > closeBracket + 1) {
            flushPlain();
            const altText = s.slice(pos + 2, closeBracket).trim();
            target.append(make("span", altText ? ("[图：" + altText + "]") : "[图片]", "rt-img-ref"));
            pos = closeParen + 1;
            continue;
          }
        }
      }

      // 6. Markdown links [label](dest)
      if (ch === "[") {
        const closeBracket = s.indexOf("]", pos + 1);
        if (closeBracket > pos + 1 && s[closeBracket + 1] === "(") {
          const closeParen = findBalancedParenEnd(s, closeBracket + 1);
          if (closeParen > closeBracket + 1) {
            const labelRaw = s.slice(pos + 1, closeBracket);
            const destRaw = s.slice(closeBracket + 2, closeParen).trim().replace(/^<|>$/g, "");
            const safeHttp = tryParseSafeHttpUrl(destRaw);
            flushPlain();
            if (safeHttp) {
              const a = make("a", null, "rt-link");
              a.href = safeHttp;
              a.target = "_blank";
              a.rel = "noopener noreferrer";
              renderInlineNodes(labelRaw, a, depth + 1);
              target.append(a);
            } else if (/^file:\x2f\x2f/i.test(destRaw)) {
              const displayName = labelRaw.trim() || basenameFromFileUrl(destRaw);
              const fSpan = make("span", displayName, "rt-file-ref");
              fSpan.title = basenameFromFileUrl(destRaw);
              target.append(fSpan);
            } else {
              // Unsafe scheme (e.g. javascript:, data:) -> plain text only, never clickable
              renderInlineNodes(labelRaw, target, depth + 1);
            }
            pos = closeParen + 1;
            continue;
          }
        }
      }

      // 7. Auto-link angle-bracket URLs or safe whitelisted HTML tags
      if (ch === "<") {
        const autoLink = /^<(https?:\x2f\x2f[^\s<>]+)>/i.exec(s.slice(pos));
        if (autoLink) {
          const safeHttp = tryParseSafeHttpUrl(autoLink[1]);
          if (safeHttp) {
            flushPlain();
            const a = make("a", safeHttp, "rt-link");
            a.href = safeHttp;
            a.target = "_blank";
            a.rel = "noopener noreferrer";
            target.append(a);
            pos += autoLink[0].length;
            continue;
          }
        }
        const brMatch = /^<br\s*\/?>/i.exec(s.slice(pos));
        if (brMatch) {
          flushPlain();
          target.append(make("br"));
          pos += brMatch[0].length;
          continue;
        }
        const hrMatch = /^<hr\s*\/?>/i.exec(s.slice(pos));
        if (hrMatch) {
          flushPlain();
          target.append(make("hr", null, "rt-hr"));
          pos += hrMatch[0].length;
          continue;
        }
        const openTag = /^<([a-zA-Z][a-zA-Z0-9]*)(\s[^<>]*)?>/.exec(s.slice(pos));
        if (openTag) {
          const tagName = openTag[1].toLowerCase();
          if (RT_ALLOWED_INLINE_TAGS.has(tagName) && !openTag[0].endsWith("/>")) {
            const closeInfo = findMatchingCloseTag(s, pos + openTag[0].length, tagName);
            if (closeInfo) {
              flushPlain();
              const inner = s.slice(pos + openTag[0].length, closeInfo.closeStart);
              if (tagName === "code") {
                target.append(make("code", decodeHtmlEntities(inner), "rt-inline-code"));
              } else if (tagName === "span") {
                const attrs = parseSafeTagAttrs(openTag[2] || "");
                const sp = make("span");
                if (attrs.title) sp.title = attrs.title;
                if (attrs.abbr) sp.setAttribute("data-abbr", attrs.abbr);
                if (attrs.title || attrs.abbr) sp.className = "rt-abbr";
                renderInlineNodes(inner, sp, depth + 1);
                target.append(sp);
              } else {
                const tagMap = { b: "strong", i: "em", s: "del" };
                const el = make(tagMap[tagName] || tagName, null, tagName === "mark" ? "rt-mark" : "");
                renderInlineNodes(inner, el, depth + 1);
                target.append(el);
              }
              pos = closeInfo.closeEnd;
              continue;
            }
          }
        }
      }

      // 8. Bold+Italic ***...***
      if (ch === "*" && s.startsWith("***", pos) && pos + 3 < s.length && !/\s/.test(s[pos + 3])) {
        const endBI = s.indexOf("***", pos + 3);
        if (endBI > pos + 3 && !/\s/.test(s[endBI - 1])) {
          flushPlain();
          const st = make("strong");
          const em = make("em");
          renderInlineNodes(s.slice(pos + 3, endBI), em, depth + 1);
          st.append(em);
          target.append(st);
          pos = endBI + 3;
          continue;
        }
      }

      // 9. Bold **...** or word-boundary __...__
      if ((ch === "*" && s[pos + 1] === "*") || (ch === "_" && s[pos + 1] === "_" && (pos === 0 || !/[A-Za-z0-9_]/.test(s[pos - 1])))) {
        const delim = ch + ch;
        if (pos + 2 < s.length && !/\s/.test(s[pos + 2])) {
          let endB = s.indexOf(delim, pos + 2);
          while (endB >= 0 && ch === "_" && endB + 2 < s.length && /[A-Za-z0-9_]/.test(s[endB + 2])) {
            endB = s.indexOf(delim, endB + 2);
          }
          if (endB > pos + 2 && !/\s/.test(s[endB - 1])) {
            flushPlain();
            const st = make("strong");
            renderInlineNodes(s.slice(pos + 2, endB), st, depth + 1);
            target.append(st);
            pos = endB + 2;
            continue;
          }
        }
      }

      // 10. Strikethrough ~~...~~
      if (ch === "~" && s[pos + 1] === "~" && pos + 2 < s.length && !/\s/.test(s[pos + 2])) {
        const endS = s.indexOf("~~", pos + 2);
        if (endS > pos + 2 && !/\s/.test(s[endS - 1])) {
          flushPlain();
          const del = make("del");
          renderInlineNodes(s.slice(pos + 2, endS), del, depth + 1);
          target.append(del);
          pos = endS + 2;
          continue;
        }
      }

      // 11. Italic *...* or safe word-boundary _..._ (never triggers on foo_bar_baz)
      if ((ch === "*" && s[pos + 1] !== "*") || (ch === "_" && s[pos + 1] !== "_" && (pos === 0 || !/[A-Za-z0-9_]/.test(s[pos - 1])))) {
        if (pos + 1 < s.length && !/\s/.test(s[pos + 1])) {
          let endI = -1;
          for (let k = pos + 1; k < s.length; k++) {
            if (s[k] === "\\") { k++; continue; }
            if (s[k] === ch && s[k + 1] !== ch && !/\s/.test(s[k - 1])) {
              if (ch === "_" && k + 1 < s.length && /[A-Za-z0-9_]/.test(s[k + 1])) continue;
              endI = k;
              break;
            }
          }
          if (endI > pos + 1) {
            flushPlain();
            const em = make("em");
            renderInlineNodes(s.slice(pos + 1, endI), em, depth + 1);
            target.append(em);
            pos = endI + 1;
            continue;
          }
        }
      }

      plainBuf += ch;
      pos++;
    }
    flushPlain();
  }

  function splitTableCells(line) {
    const trimmed = String(line || "").trim().replace(/^\|/, "").replace(/\|$/, "");
    const cells = [];
    let cur = "";
    let inBackticks = 0;
    for (let i = 0; i < trimmed.length; i++) {
      const c = trimmed[i];
      if (c === "\\" && trimmed[i + 1] === "|") {
        cur += "|"; i++; continue;
      }
      if (c === "`") {
        let ticks = 1;
        while (i + ticks < trimmed.length && trimmed[i + ticks] === "`") ticks++;
        if (inBackticks === 0) inBackticks = ticks;
        else if (inBackticks === ticks) inBackticks = 0;
        cur += trimmed.slice(i, i + ticks);
        i += ticks - 1;
        continue;
      }
      if (c === "|" && inBackticks === 0) {
        cells.push(cur.trim());
        cur = "";
        continue;
      }
      cur += c;
    }
    cells.push(cur.trim());
    return cells;
  }

  function parseTableAlignRow(line) {
    const trimmed = String(line || "").replace(/\u3000/g, " ").trim();
    if (!trimmed || !trimmed.includes("-")) return null;
    if (!trimmed.includes("|")) return null;
    const rawCells = splitTableCells(trimmed);
    if (!rawCells.length) return null;
    if (rawCells.length === 1 && !/^\|.*\|$/.test(trimmed)) return null;
    const aligns = [];
    for (const rawCell of rawCells) {
      const cell = rawCell.trim();
      if (!/^:?-+:?$/.test(cell)) return null;
      const left = cell.startsWith(":");
      const right = cell.endsWith(":");
      if (left && right) aligns.push("center");
      else if (right) aligns.push("right");
      else aligns.push("left");
    }
    return aligns;
  }

  function parseListLine(line) {
    const m = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)$/.exec(line);
    if (!m) return null;
    const indent = m[1].replace(/\t/g, "  ").length;
    const ordered = Boolean(m[3]);
    const startNum = ordered ? parseInt(m[3], 10) : 1;
    let body = m[4];
    let task = null;
    const taskM = /^\[([ xX])\]\s+(.*)$/.exec(body);
    if (taskM) {
      task = taskM[1].toLowerCase() === "x";
      body = taskM[2];
    }
    return { indent, ordered, startNum, task, body };
  }

  function isBlockStartAt(lines, idx) {
    const ln = lines[idx];
    if (!ln || !ln.trim()) return true;
    if (/^\s{0,3}(`{3,}|~{3,})/.test(ln)) return true;
    if (/^\s*(?:\$\$|\\\[|\\begin\{(?:equation\*?|align\*?|aligned|gather\*?|multline\*?|cases|split|matrix|pmatrix|bmatrix)\})/.test(ln)) return true;
    if (/^\s*#{1,6}\s+/.test(ln)) return true;
    if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|<hr\s*\/?>)\s*$/i.test(ln)) return true;
    if (/^\s*>/.test(ln)) return true;
    if (parseListLine(ln)) return true;
    if (idx + 1 < lines.length && ln.includes("|") && parseTableAlignRow(lines[idx + 1])) return true;
    return false;
  }

  const RT_ALERT_LABELS = {
    note: "说明",
    tip: "建议",
    important: "重要",
    warning: "注意",
    caution: "警告",
  };

  function renderRichBlocks(rawText, container, depth = 0) {
    const lines = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");
    if (depth > 8) {
      container.append(make("p", String(rawText || ""), "rt-p"));
      return;
    }
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }

      // 1. Standalone HTML comment block <!-- ... -->
      if (/^\s*<!--/.test(line)) {
        let j = i;
        while (j < lines.length && !lines[j].includes("-->")) j++;
        if (j < lines.length && /^\s*<!--[\s\S]*-->\s*$/.test(lines.slice(i, j + 1).join("\n"))) {
          i = j + 1;
          continue;
        }
      }

      // 2. Fenced code block (```, ````, ~~~)
      const fenceM = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceM) {
        const fenceChar = fenceM[1][0];
        const fenceLen = fenceM[1].length;
        const lang = fenceM[2].trim().split(/\s+/)[0] || "";
        const closeRe = new RegExp("^\\s{0,3}" + fenceChar + "{" + fenceLen + ",}\\s*$");
        const codeLines = [];
        let j = i + 1;
        while (j < lines.length && !closeRe.test(lines[j])) {
          codeLines.push(lines[j]);
          j++;
        }
        const codeText = codeLines.join("\n");
        const block = make("div", null, "rt-code-block");
        const head = make("div", null, "rt-code-head");
        head.append(make("span", lang || "code", "rt-code-lang"));
        const copyBtn = button("复制代码", async () => {
          const ok = await copyPlainText(codeText);
          copyBtn.textContent = ok ? "已复制" : "复制失败";
          setTimeout(() => { copyBtn.textContent = "复制代码"; }, 1400);
        }, "rt-code-copy");
        head.append(copyBtn);
        const pre = make("pre", null, "rt-code-pre");
        pre.append(make("code", codeText));
        block.append(head, pre);
        container.append(block);
        i = j < lines.length ? j + 1 : lines.length;
        continue;
      }

      // 3. Block LaTeX: $$...$$, \[...\], \begin{env}...\end{env}
      const trimmed = line.trim();
      if (trimmed.startsWith("$$")) {
        if (trimmed.length >= 4 && trimmed.endsWith("$$")) {
          container.append(renderLatexToDom(trimmed.slice(2, -2), true));
          i++; continue;
        }
        const mathLines = [trimmed.slice(2)];
        let j = i + 1;
        while (j < lines.length) {
          const t = lines[j].trim();
          const endIdx = t.indexOf("$$");
          if (endIdx >= 0) {
            if (endIdx > 0) mathLines.push(t.slice(0, endIdx));
            j++;
            break;
          }
          mathLines.push(lines[j]);
          j++;
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }
      if (trimmed.startsWith("\\[")) {
        const sameEnd = trimmed.indexOf("\\]", 2);
        if (sameEnd >= 0) {
          container.append(renderLatexToDom(trimmed.slice(2, sameEnd), true));
          i++; continue;
        }
        const mathLines = [trimmed.slice(2)];
        let j = i + 1;
        while (j < lines.length) {
          const endIdx = lines[j].indexOf("\\]");
          if (endIdx >= 0) {
            mathLines.push(lines[j].slice(0, endIdx));
            j++;
            break;
          }
          mathLines.push(lines[j]);
          j++;
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }
      const beginM = /^\\begin\{(equation\*?|align\*?|aligned|gather\*?|multline\*?|cases|split|matrix|pmatrix|bmatrix)\}/.exec(trimmed);
      if (beginM) {
        const endTok = "\\end{" + beginM[1] + "}";
        const mathLines = [trimmed];
        let j = i + 1;
        if (!trimmed.includes(endTok)) {
          while (j < lines.length) {
            mathLines.push(lines[j]);
            if (lines[j].includes(endTok)) { j++; break; }
            j++;
          }
        }
        container.append(renderLatexToDom(mathLines.join("\n"), true));
        i = j; continue;
      }

      // 4. Horizontal rule
      if (/^\s*(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,}|<hr\s*\/?>)\s*$/i.test(line)) {
        container.append(make("hr", null, "rt-hr"));
        i++; continue;
      }

      // 5. Headings # .. ######
      const hMatch = /^\s*(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(line);
      if (hMatch) {
        const lvl = hMatch[1].length;
        const hEl = make("h" + lvl, null, "rt-h rt-h" + lvl);
        renderInlineNodes(hMatch[2], hEl, 0);
        container.append(hEl);
        i++; continue;
      }

      // 6. Blockquotes & GitHub Alerts (> [!NOTE|TIP|IMPORTANT|WARNING|CAUTION])
      if (/^\s*>/.test(line)) {
        const qLines = [];
        let j = i;
        while (j < lines.length && /^\s*>/.test(lines[j])) {
          qLines.push(lines[j].replace(/^\s*>\s?/, ""));
          j++;
        }
        const alertM = qLines.length ? /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*$/i.exec(qLines[0].trim()) : null;
        if (alertM) {
          const kind = alertM[1].toLowerCase();
          const box = make("div", null, "rt-alert rt-alert-" + kind);
          box.append(make("div", RT_ALERT_LABELS[kind] || alertM[1].toUpperCase(), "rt-alert-title"));
          const bodyBox = make("div", null, "rt-alert-body");
          renderRichBlocks(qLines.slice(1).join("\n"), bodyBox, depth + 1);
          box.append(bodyBox);
          container.append(box);
        } else {
          const bq = make("blockquote", null, "rt-quote");
          renderRichBlocks(qLines.join("\n"), bq, depth + 1);
          container.append(bq);
        }
        i = j; continue;
      }

      // 7. GFM Markdown table
      if (i + 1 < lines.length && line.includes("|")) {
        const aligns = parseTableAlignRow(lines[i + 1]);
        if (aligns && aligns.length) {
          const headerCells = splitTableCells(line);
          const wrap = make("div", null, "rt-table-wrap");
          const table = make("table", null, "rt-table");
          const thead = make("thead");
          const headRow = make("tr");
          for (let c = 0; c < headerCells.length; c++) {
            const th = make("th");
            if (aligns[c] && aligns[c] !== "left") th.style.textAlign = aligns[c];
            renderInlineNodes(headerCells[c], th, 0);
            headRow.append(th);
          }
          thead.append(headRow);
          const tbody = make("tbody");
          let j = i + 2;
          while (j < lines.length && lines[j].trim() && lines[j].includes("|")) {
            const rowCells = splitTableCells(lines[j]);
            const tr = make("tr");
            const cols = Math.max(headerCells.length, rowCells.length);
            for (let c = 0; c < cols; c++) {
              const td = make("td");
              if (aligns[c] && aligns[c] !== "left") td.style.textAlign = aligns[c];
              renderInlineNodes(rowCells[c] || "", td, 0);
              tr.append(td);
            }
            tbody.append(tr);
            j++;
          }
          table.append(thead, tbody);
          wrap.append(table);
          container.append(wrap);
          i = j; continue;
        }
      }

      // 8. Ordered / Unordered nested lists & task checkboxes
      const firstItem = parseListLine(line);
      if (firstItem) {
        const listItems = [];
        let j = i;
        while (j < lines.length) {
          const parsed = parseListLine(lines[j]);
          if (parsed) {
            listItems.push(parsed);
            j++;
          } else if (lines[j].trim() && /^\s{2,}/.test(lines[j]) && !isBlockStartAt(lines, j) && listItems.length) {
            listItems[listItems.length - 1].body += "\n" + lines[j].trim();
            j++;
          } else {
            break;
          }
        }
        const buildListDom = (startIdx, minIndent) => {
          const first = listItems[startIdx];
          const isTaskList = first.task !== null;
          const listEl = make(first.ordered ? "ol" : "ul", null, "rt-list" + (isTaskList ? " rt-task-list" : ""));
          if (first.ordered && first.startNum > 1) listEl.setAttribute("start", String(first.startNum));
          let k = startIdx;
          while (k < listItems.length) {
            const item = listItems[k];
            if (item.indent < minIndent) break;
            if (item.indent > minIndent) {
              const prevLi = listEl.children[listEl.children.length - 1];
              const sub = buildListDom(k, item.indent);
              if (prevLi) prevLi.append(sub.el);
              else listEl.append(sub.el);
              k = sub.next;
              continue;
            }
            if (item.ordered !== first.ordered) break;
            const li = make("li", null, item.task !== null ? ("rt-task-item" + (item.task ? " is-done" : "")) : "");
            if (item.task !== null) {
              const box = make("span", null, "rt-check" + (item.task ? " is-done" : ""));
              box.setAttribute("aria-hidden", "true");
              const bodySpan = make("span", null, "rt-task-body");
              const segs = item.body.split("\n");
              for (let sIdx = 0; sIdx < segs.length; sIdx++) {
                if (sIdx > 0) bodySpan.append(make("br"));
                renderInlineNodes(segs[sIdx], bodySpan, 0);
              }
              li.append(box, bodySpan);
            } else {
              const segs = item.body.split("\n");
              for (let sIdx = 0; sIdx < segs.length; sIdx++) {
                if (sIdx > 0) li.append(make("br"));
                renderInlineNodes(segs[sIdx], li, 0);
              }
            }
            listEl.append(li);
            k++;
          }
          return { el: listEl, next: k };
        };
        let cursorIdx = 0;
        while (cursorIdx < listItems.length) {
          const built = buildListDom(cursorIdx, listItems[cursorIdx].indent);
          container.append(built.el);
          cursorIdx = built.next;
        }
        i = j; continue;
      }

      // 9. Ordinary paragraph (preserve single newlines as <br>)
      const paraLines = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !isBlockStartAt(lines, j)) {
        paraLines.push(lines[j]);
        j++;
      }
      const p = make("p", null, "rt-p");
      for (let pIdx = 0; pIdx < paraLines.length; pIdx++) {
        if (pIdx > 0) p.append(make("br"));
        renderInlineNodes(paraLines[pIdx], p, 0);
      }
      container.append(p);
      i = j;
    }
  }

  function renderRichMessageBody(rawText, cls = "body") {
    const text = String(rawText || "");
    const el = make("div", null, cls + " rt-body");
    try {
      renderRichBlocks(text, el, 0);
      if (!el.childNodes.length && text) {
        el.append(document.createTextNode(text));
      }
    } catch {
      el.replaceChildren(document.createTextNode(text));
    }
    return el;
  }

  function safeTruncateRichLine(line, maxLen) {
    const s = String(line || "");
    if (s.length <= maxLen) return s;
    let cut = maxLen;
    // Never slice inside an inline $...$, `...`, HTML tag <...>, or Markdown link [...](...)
    let inCode = false;
    let inMath = false;
    let inTag = false;
    let lastSafe = 0;
    for (let i = 0; i < Math.min(s.length, maxLen + 48); i++) {
      const ch = s[i];
      if (ch === "\\" && i + 1 < s.length) { i++; continue; }
      if (!inMath && ch === "`") { inCode = !inCode; if (!inCode && i <= maxLen) lastSafe = i + 1; continue; }
      if (inCode) continue;
      if (ch === "$" && s[i + 1] !== "$") {
        if (!inMath && findClosingInlineDollar(s, i) > i) { inMath = true; continue; }
        if (inMath) { inMath = false; if (i <= maxLen) lastSafe = i + 1; continue; }
      }
      if (!inMath && ch === "<" && /^<\/?[a-zA-Z]/.test(s.slice(i))) { inTag = true; continue; }
      if (inTag && ch === ">") { inTag = false; if (i <= maxLen) lastSafe = i + 1; continue; }
      if (!inCode && !inMath && !inTag && i <= maxLen) lastSafe = i + 1;
    }
    if (inCode || inMath || inTag) cut = lastSafe > 24 ? lastSafe : cut;
    else cut = lastSafe > 0 ? lastSafe : cut;
    // Avoid dangling unclosed inline HTML tag pair or opening tag fragment in truncated line
    let slice = s.slice(0, cut).replace(/<[^>]*$/, "");
    const openRe = /<(sub|sup|b|strong|i|em|u|s|del|code|mark|span)\b[^>]*>/gi;
    let mTag;
    let lastUnclosedPos = -1;
    while ((mTag = openRe.exec(slice)) !== null) {
      const rest = slice.slice(openRe.lastIndex);
      const closeRe = new RegExp("</" + mTag[1] + "\\s*>", "i");
      if (!closeRe.test(rest)) {
        lastUnclosedPos = mTag.index;
        break;
      }
    }
    if (lastUnclosedPos > 16) slice = slice.slice(0, lastUnclosedPos);
    return slice.trimEnd() + "…";
  }

  function extractConclusionPreview(rawText) {
    const text = String(rawText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
    const lines = text.split("\n");
    const picked = [];
    let chars = 0;
    let endedWithTable = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!picked.length && !line.trim()) continue;
      if (/^\s{0,3}(`{3,}|~{3,})/.test(line)) {
        if (picked.length > 0) break;
        return "（含代码块内容）";
      }
      // Keep GFM Markdown table header + separator + top rows intact so preview never emits raw `| col1 | col2 |`
      if (i + 1 < lines.length && line.includes("|") && parseTableAlignRow(lines[i + 1])) {
        if (picked.length > 0 && chars > 120) break;
        picked.push(line, lines[i + 1]);
        chars += line.length + lines[i + 1].length + 2;
        let j = i + 2;
        let bodyRows = 0;
        while (j < lines.length && lines[j].trim() && lines[j].includes("|") && bodyRows < 2) {
          picked.push(lines[j]);
          chars += lines[j].length + 1;
          j++;
          bodyRows++;
        }
        endedWithTable = true;
        break;
      }
      // Keep multi-line display math blocks intact instead of slicing mid-formula
      const trimmed = line.trim();
      if (trimmed.startsWith("$$") && !(trimmed.length >= 4 && trimmed.endsWith("$$"))) {
        let j = i + 1;
        while (j < lines.length && !lines[j].includes("$$")) j++;
        if (j < lines.length) {
          const block = lines.slice(i, j + 1).join("\n");
          if (picked.length > 0 && chars + block.length > 260) break;
          picked.push(block);
          chars += block.length + 1;
          i = j;
          if (chars > 180) break;
          continue;
        }
      }
      if (picked.length >= 4 || (picked.length > 0 && chars + line.length > 220)) break;
      picked.push(line);
      chars += line.length + 1;
    }
    const joined = picked.join("\n").trim();
    if (!joined) return safeTruncateRichLine(text, 190);
    if (!endedWithTable && joined.length > 240) return safeTruncateRichLine(joined, 210);
    if (joined.length >= text.trim().length) return joined;
    if (endedWithTable || /(?:\$\$|\\\]|\\end\{[^}]+\})\s*$/.test(joined)) return joined + "\n…";
    return joined + " …";
  }

  function processFoldSig(items) {
    return JSON.stringify(items.map(m => [m.id, m.at, m.kind, humanSenderName(m.from, m.fromId), m.text]));
  }

  function renderProcessFoldGroup(foldKey, items) {
    const fold = make("details", null, "process-fold");
    fold.dataset.processFold = foldKey;
    fold.dataset.foldSig = processFoldSig(items);
    const foldSet = roomOpenSet(expandedProcessFoldByRoom, ws);
    if (foldSet.has(foldKey)) fold.open = true;
    fold.ontoggle = () => {
      if (!fold.isConnected) return;
      if (fold.open) foldSet.add(foldKey);
      else foldSet.delete(foldKey);
    };
    fold.append(make("summary", "过程记录已收起（" + items.length + " 条） · 查看"));
    const box = make("div", null, "process-fold-list");
    for (const m of items) {
      const line = make("div", null, "process-fold-item");
      const ts = clock(m.at);
      if (ts) line.append(make("small", ts));
      if (m.kind !== "system" && m.fromId !== "system") {
        line.append(make("span", humanSenderName(m.from, m.fromId), "process-fold-who"));
      }
      line.append(make("span", String(m.text || "")));
      box.append(line);
    }
    fold.append(box);
    return fold;
  }

  function messageRenderSig(m, latestTargetedId) {
    const isSelfAnon = isSelfAnonMessage(m);
    const isMine = Boolean(m.self || m.fromId === "owner" || isSelfAnon);
    const from = isSelfAnon
      ? (cleanExposedUuid(m.anonymousAlias || m.from || "") || humanSenderName(m.from, m.fromId))
      : (isMine ? "机主" : humanSenderName(m.from, m.fromId));
    const senderMember = !isMine ? findMemberById(m.fromId, "", from) : null;
    const senderMuted = Boolean(!isMine && !isSelfAnon && senderMember && resolveLiveMember(senderMember)?.muted);
    const authorLabel = resolveMessageAuthorLabel(isMine, senderMember, from);
    const people = Array.isArray(m.targets) ? m.targets : [];
    const linked = m.replyTo ? messages.find(x => x.id === m.replyTo) : null;
    const linkedFrom = linked ? humanSenderName(linked.from, linked.fromId) : "";
    const linkedImg = Array.isArray(linked?.attachments)
      ? linked.attachments.find(a => a && a.kind === "image" && isSafeUploadUrl(a.url))
      : null;
    const liveParts = people.length
      ? people.map(t => {
          const p = (room?.participants || []).find(x => x.id === t.id);
          return p
            ? [p.id, p.active, p.busy, p.runState, p.phase, p.liveState, p.statusText, p.activityText, p.toolName, p.typicalReplySec]
            : [t.id];
        })
      : [];
    const hasWaitingHost = people.some(t => t && (t.status === "等待原会话接入" || t.deliveryState === "waiting_host"));
    const bgSig = hasWaitingHost ? [codexBgState.loaded, codexBgState.enabled, codexBgState.running, codexBgState.busy] : null;
    const activeWorkHit = m.nextWork
      ? Boolean((room?.activeWork || []).some(w => w.participantId === m.fromId && w.messageId === m.id))
      : false;
    return JSON.stringify([
      m.id, m.at, m.kind, m.from, authorLabel, m.fromId, isSelfAnon, senderMuted, m.title, m.text, m.detail || "", m.replyTo,
      linked ? [linkedFrom, String(linked.text || "").slice(0, 96), linkedImg?.url || ""] : null,
      m.needsHuman, m.milestone, m.broadcast,
      m.attachments || null,
      m.claimAnchors || null,
      m.staleCitations || null,
      m.threadSummary || null,
      (room?.participants?.length || 0) === 0,
      typeof activeThread !== "undefined" && activeThread
        ? [activeThread.rootMessageId, activeThread.messageIds.has(m.id), typeof threadPickMode !== "undefined" && threadPickMode]
        : null,
      m.nextWork || null, activeWorkHit,
      people.map(t => [t.id, humanSenderName(t.name, t.id), t.status, t.deliveryState, t.readConfirmed, t.at, t.ackSummary, t.reply, t.error]),
      m.id === latestTargetedId, liveParts, bgSig,
    ]);
  }

  function display(m, latestTargetedId = findLatestTargetedId()) {
    if (m.kind === "system") {
      const row = make("article", null, "msg system-msg");
      row.dataset.msgId = m.id || "";
      const txt = [clock(m.at), m.text].filter(Boolean).join(" · ");
      row.append(make("span", txt, "system-pill"));
      return row;
    }
    const isSelfAnon = isSelfAnonMessage(m);
    const isPublicCloak = isPublicCloakMessage(m);
    const isAnyAnon = isSelfAnon || isPublicCloak;
    const isMine = Boolean(m.self || m.fromId === "owner" || isSelfAnon);
    const row = make("article", null, "msg" + (isMine ? " mine" : "") + (isSelfAnon ? " is-self-anon" : "") + (m.needsHuman ? " needs-human" : ""));
    row.dataset.msgId = m.id || "";
    const from = isAnyAnon
      ? (cleanExposedUuid(m.anonymousAlias || m.from || "") || humanSenderName(m.from, m.fromId))
      : (isMine ? "机主" : humanSenderName(m.from, m.fromId));
    const senderMember = (!isMine && !isAnyAnon) ? findMemberById(m.fromId, "", from) : null;
    const authorLabel = resolveMessageAuthorLabel(isMine, senderMember, from);
    const senderHost = senderMember?.hostId || "";
    const senderInfo = hostInfo(senderHost);

    const senderLive = senderMember ? resolveLiveMember(senderMember) : null;
    const senderMuted = Boolean(!isMine && !isAnyAnon && senderLive?.muted);
    const avBtn = button(isPublicCloak ? "匿" : (isSelfAnon ? avatarText(from, "") : (isMine ? "我" : avatarText(from, senderHost))), () => {
      if (!isAnyAnon && senderLive) void openDirectView(senderLive, { messageId: m.id });
    }, "avatar-btn " + (isMine || isAnyAnon ? "" : senderInfo.cls));
    if (senderMuted) {
      updateAvatarMuteAppearance(avBtn, avatarText(from, senderHost), senderInfo.cls, true);
    }
    avBtn.disabled = isMine || isAnyAnon || !senderLive;
    avBtn.title = isSelfAnon
      ? ("你以「" + authorLabel + "」匿名发言（已对 AI 隐藏机主身份）")
      : (isPublicCloak
        ? ("公共匿名席发言（群内成员、机主及外部盲审共用）")
        : (isMine ? "机主本人" : ("查看 " + authorLabel + " 原会话上下文 · 右键头像快捷操作" + (senderMuted ? "（已静音）" : ""))));
    if (!isMine && !isAnyAnon && senderLive) {
      avBtn.oncontextmenu = e => openAvatarContextMenu(e, senderLive, { source: "feed", messageId: m.id });
    }

    const card = make("div", null, "grow");
    const header = make("div", null, "flex");
    const nameBtn = button(authorLabel, () => {
      if (!isAnyAnon && senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "msg-author");
    nameBtn.disabled = isMine || isAnyAnon || !senderMember;
    nameBtn.title = isSelfAnon
      ? ("你以「" + authorLabel + "」匿名发言（已对 AI 隐藏机主身份）")
      : (isPublicCloak
        ? ("公共匿名席发言（全员共用匿名马甲）")
        : (isMine ? "机主本人" : (authorLabel + (senderHost ? (" · " + senderInfo.label) : ""))));
    header.append(nameBtn);
    if (isSelfAnon) {
      header.append(make("span", "你（已对 AI 匿名）", "self-anon-tag"));
    } else if (isPublicCloak) {
      header.append(make("span", "公共匿名席", "self-anon-tag"));
    } else if (!isMine && senderHost && from.toLowerCase() !== senderInfo.short.toLowerCase()) {
      header.append(make("span", senderInfo.short, "host-pill " + senderInfo.cls));
    }
    if (m.needsHuman) header.append(make("span", "待你指示", "badge warn"));
    else if (m.milestone) header.append(make("span", "里程碑", "badge ok"));
    const msgAttachments = Array.isArray(m.attachments) ? m.attachments : [];
    const isAttachmentOnlyPlaceholder = msgAttachments.length > 0 && /^\[发送了\s*\d+\s*个附件：[^\]]*\]$/.test(String(m.text || "").trim());
    const msgVersionId = m.refVersionId || m.record?.version || "";
    const hasZeroMembers = (room?.participants?.length || 0) === 0;

    header.append(make("small", clock(m.at)), make("span", null, "grow"));
    const headActions = make("span", null, "msg-head-actions");
    if (m.needsHuman && !isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      headActions.append(button("回复指示", () => startReplyTo(m), "side-action-btn"));
    } else if (!isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      headActions.append(button("@Ta", () => insertMentionIntoComposer(room.participants.find(p => p.id === senderMember.id), true), "link small"));
    }
    headActions.append(button("回复", () => startReplyTo(m), "link small"));
    if (m.id && (visibleText(m.text) || msgAttachments.length) && typeof window.openThoughtTopic === "function") {
      const roomId = ws;
      const thoughtAttachments = msgAttachments
        .map((a, attIdx) => buildThoughtAttachmentPayload(a, { messageId: m.id, index: attIdx }))
        .filter(Boolean);
      const ask = button(hasZeroMembers ? "一起想想（免拉群）" : "一起想想", () => {
        if (ws !== roomId) return;
        openThoughtWithPayload({
          question: isAttachmentOnlyPlaceholder ? "" : (m.text || ""),
          messageId: m.id,
          versionId: msgVersionId ? String(msgVersionId) : "",
          attachments: thoughtAttachments,
        });
      }, "link small ask-thought");
      ask.setAttribute("aria-haspopup", "dialog");
      ask.setAttribute("aria-controls", "thoughtPanel");
      ask.title = "无需先拉群成员，直接带本条内容与原附件发起独立核对/讨论";
      headActions.append(ask);
    }
    header.append(headActions);
    card.append(header);

    if (m.replyTo) {
      const linked = messages.find(x => x.id === m.replyTo);
      const qBox = make("div", null, "quote-box");
      const linkedImg = Array.isArray(linked?.attachments)
        ? linked.attachments.find(a => a && a.kind === "image" && isSafeUploadUrl(a.url))
        : null;
      if (linkedImg) {
        const thumb = make("img", null, "quote-thumb");
        thumb.src = linkedImg.url;
        thumb.alt = linkedImg.name || "引用图片";
        thumb.loading = "lazy";
        qBox.append(thumb);
      }
      const linkedAuthor = linked ? humanSenderName(linked.from, linked.fromId) : "";
      const linkedRawText = linked ? String(linked.text || "") : "";
      const linkedSnippet = linkedRawText.length > 96 ? linkedRawText.slice(0, 96) + "…" : linkedRawText;
      qBox.append(make("span", linked ? ("回复 " + linkedAuthor + (linkedSnippet ? " · " + linkedSnippet : "")) :
        "回复较早消息", "quote-text"));
      if (!linked || linkedRawText.length > 96) {
        qBox.append(document.createTextNode(" "), button("查看被引原文", () => originalMessage(m.replyTo), "link small"));
      }
      card.append(qBox);
    }
    if (m.title && m.title !== m.text) card.append(make("div", m.title, "title"));
    if (!isAttachmentOnlyPlaceholder) {
      const rawText = String(m.text || "");
      const original = renderRichMessageBody(rawText, "body");
      if (shouldCollapseLongBody(rawText)) {
        const previewEl = renderRichMessageBody(extractConclusionPreview(rawText), "body rt-preview");
        const more = make("details", null, "fulltext-fold");
        more.dataset.fulltext = m.id;
        const fullSet = roomOpenSet(expandedFullTextByRoom, ws);
        if (fullSet.has(m.id)) more.open = true;
        const sumEl = make("summary", more.open ? "收起完整原文" : ("展开完整原文 · " + rawText.length + " 字"));
        previewEl.hidden = more.open;
        more.ontoggle = () => {
          if (!more.isConnected) return;
          if (more.open) fullSet.add(m.id);
          else fullSet.delete(m.id);
          previewEl.hidden = more.open;
          sumEl.textContent = more.open ? "收起完整原文" : ("展开完整原文 · " + rawText.length + " 字");
        };
        more.append(sumEl, original);
        card.append(previewEl, more);
      } else card.append(original);
    }

    if (typeof m.detail === "string" && m.detail.trim() && m.detail.trim() !== String(m.text || "").trim()) {
      const detailText = m.detail.trim();
      const techDetails = make("details", null, "tech-detail");
      techDetails.dataset.techDetail = m.id;
      const techSet = roomOpenSet(expandedTechDetailByRoom, ws);
      if (techSet.has(m.id)) techDetails.open = true;
      techDetails.ontoggle = () => {
        if (!techDetails.isConnected) return;
        if (techDetails.open) techSet.add(m.id);
        else techSet.delete(m.id);
      };
      techDetails.append(
        make("summary", "查看技术细节 · " + detailText.length + " 字"),
        make("div", detailText, "detail tech-detail-body"),
      );
      card.append(techDetails);
    }

    // Inline clickable image previews & file chips for message attachments (open in-place viewer modal)
    if (msgAttachments.length > 0) {
      const attWrap = make("div", null, "msg-attachments");
      for (let attIdx = 0; attIdx < msgAttachments.length; attIdx++) {
        const att = msgAttachments[attIdx];
        if (!att || typeof att !== "object") continue;
        const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
        const attName = String(att.name || "附件");
        if (att.kind === "image" && safeUrl) {
          const imgCard = make("div", null, "msg-img-card");
          const cardBtn = make("button", null, "msg-img-link");
          cardBtn.type = "button";
          cardBtn.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击原位查看大图或框选";
          cardBtn.onclick = () => openAttachmentViewer(att, { messageId: m.id, versionId: msgVersionId, index: attIdx });
          const img = make("img", null, "msg-img-preview");
          img.src = safeUrl;
          img.alt = attName;
          img.loading = "lazy";
          cardBtn.append(img);
          const metaRow = make("div", null, "msg-img-meta");
          const infoSpan = make("span", null, "msg-img-info");
          infoSpan.append(make("span", attName, "msg-img-cap"));
          if (att.size) infoSpan.append(make("span", formatBytes(att.size), "msg-img-size"));
          metaRow.append(infoSpan);
          if (m.id && typeof window.openThoughtTopic === "function") {
            const roomId = ws;
            const quickThoughtBtn = button("用此图一起想想", ev => {
              ev?.stopPropagation?.();
              if (ws !== roomId) return;
              const attRef = buildThoughtAttachmentPayload(att, { messageId: m.id, index: attIdx });
              if (!attRef) return;
              openThoughtWithPayload({
                question: "",
                messageId: m.id,
                versionId: msgVersionId ? String(msgVersionId) : "",
                attachments: [attRef],
              });
            }, "msg-img-thought");
            quickThoughtBtn.title = "直接带这张原图发起「一起想想」独立核对（无需先拉群）";
            metaRow.append(quickThoughtBtn);
          }
          imgCard.append(cardBtn, metaRow);
          attWrap.append(imgCard);
        } else {
          const ext = (attachmentExtOf(att) || "FILE").toUpperCase().slice(0, 6);
          const chip = make("button", null, "msg-file-chip");
          chip.type = "button";
          chip.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击原位查看";
          chip.onclick = () => openAttachmentViewer(att, { messageId: m.id, versionId: msgVersionId, index: attIdx });
          chip.append(
            make("span", ext, "msg-file-ext"),
            make("span", attName, "msg-file-name"),
            ...(att.size ? [make("small", formatBytes(att.size))] : []),
            make("span", safeUrl ? "查看" : "路径", "msg-file-hint"),
          );
          attWrap.append(chip);
        }
      }
      if (attWrap.childNodes.length) card.append(attWrap);
    }

    // Subtle inline provenance & citation-update indicators (never overwrites original text)
    const claimAnchors = Array.isArray(m.claimAnchors) ? m.claimAnchors : [];
    const staleCitations = Array.isArray(m.staleCitations) ? m.staleCitations : [];
    if (claimAnchors.length > 0 || staleCitations.length > 0) {
      const provRow = make("div", null, "msg-provenance-row");
      if (staleCitations.length > 0) {
        const staleBtn = button(
          staleCitations.length > 1 ? ("依据有更新 (" + staleCitations.length + ")") : "依据有更新",
          () => openStaleCitationsDialog(m),
          "stale-cite-badge",
        );
        staleBtn.title = "这条消息引用的原句已有更正或新证据，点击原位查看差异";
        provRow.append(staleBtn);
      }
      if (claimAnchors.length > 0) {
        const hasCorrected = claimAnchors.some(a => a.corrected);
        const evCnt = claimAnchors.reduce((s, a) => s + (Number(a.evidenceCount) || 0), 0);
        const disCnt = claimAnchors.reduce((s, a) => s + (Number(a.disputeCount) || 0), 0);
        const reqCnt = claimAnchors.reduce((s, a) => s + (Number(a.requirementChangeCount) || 0), 0);
        const imgRegCnt = claimAnchors.filter(a => a.kind === "image_region").length;
        const summaryParts = [];
        if (hasCorrected) summaryParts.push("作者已更正");
        if (evCnt > 0) summaryParts.push(evCnt + " 条证据");
        if (disCnt > 0) summaryParts.push(disCnt + " 条异议");
        if (reqCnt > 0) summaryParts.push(reqCnt + " 条要求变更");
        if (imgRegCnt > 0 && !summaryParts.length) summaryParts.push(imgRegCnt + " 处原图框选");
        if (!summaryParts.length) summaryParts.push(claimAnchors.length + " 处精确标注");
        const fold = make("details", null, "provenance-fold");
        fold.append(make("summary", summaryParts.join(" · ")));
        const cardList = make("div", null, "provenance-card-list");
        const noteLabel = {
          evidence: "补证据",
          dispute: "异议/反例",
          correction: "原作者更正",
          requirement_change: "要求变更",
        };
        for (const anc of claimAnchors) {
          const abox = make("div", null, "provenance-anchor-box");
          const head = make("div", null, "flex spread");
          const kindTxt = anc.kind === "image_region"
            ? ("原图框选" + (anc.region ? (" (" + Math.round(anc.region.x * 100) + "%, " + Math.round(anc.region.y * 100) + "%)") : ""))
            : "原句引用";
          head.append(
            make("strong", kindTxt + (anc.corrected ? " · 作者已更正" : "")),
            button("查受影响结论", () => void openAnchorAffectedDialog(anc.anchorId), "link small"),
          );
          abox.append(head);
          if (anc.quote || anc.caption) {
            abox.append(make("div", anc.quote || anc.caption, "provenance-quote"));
          }
          for (const n of Array.isArray(anc.notes) ? anc.notes : []) {
            const nCls = n.type === "correction" ? " is-correction"
              : n.type === "dispute" ? " is-dispute"
              : n.type === "requirement_change" ? " is-req" : "";
            const nrow = make("div", null, "provenance-note-row" + nCls);
            nrow.append(
              make("strong", (noteLabel[n.type] || n.type) + " · " + (n.actorName || "成员") + (n.at ? (" · " + clock(n.at)) : "")),
              make("span", n.text || ""),
            );
            abox.append(nrow);
          }
          cardList.append(abox);
        }
        fold.append(cardList);
        provRow.append(fold);
      }
      card.append(provRow);
    }

    if (m.nextWork && m.nextWork.scope && m.nextWork.scope !== "done") {
      const nw = m.nextWork;
      const isActive = Boolean((room?.activeWork || []).some(w => w.participantId === m.fromId && w.messageId === m.id));
      const scopeCls = nw.scope === "long" ? "is-long" : "is-medium";
      const box = make("div", null, "work-decl-box " + (isActive ? scopeCls : "is-done"));
      if (isActive) {
        box.append(
          make("span", null, "live-dot working"),
          make("span", nw.scopeLabel || (nw.scope === "long" ? "长程任务" : "中程任务"), "work-scope-pill " + scopeCls),
          make("span", "后续执行：" + (nw.task || ""), "live-reply-what"),
        );
        const sinceMs = Date.parse(nw.startedAt || m.at || "") || Date.now();
        const elapsedSec = Math.max(0, Math.floor((Date.now() - sinceMs) / 1000));
        const etaMin = Number(nw.etaMinutes || 0);
        const clk = make("span", formatWorkClock(elapsedSec, etaMin > 0 ? etaMin : NaN, nw.etaText || ""), "live-reply-eta");
        clk.dataset.liveSince = String(sinceMs);
        clk.dataset.liveKind = "work";
        if (etaMin > 0) clk.dataset.workEtaMin = String(etaMin);
        if (nw.etaText) clk.dataset.workEtaText = String(nw.etaText);
        box.append(clk);
      } else {
        box.append(make("span", "✓ 已完成声明：" + (nw.scopeLabel || "后续任务") + (nw.task ? (" · " + nw.task) : "")));
      }
      card.append(box);
    }

    // Single calm compact status summary line + expandable receipt details + quiet copy action
    const people = Array.isArray(m.targets) ? m.targets : [];
    const footer = make("div", null, "msg-footer");
    const footerMain = make("div", null, "msg-footer-main");
    const quietActions = make("div", null, "msg-quiet-actions");

    if (!people.length) {
      footerMain.append(make("span", "群内共享", "quiet-meta"));
    } else {
      const readList = people.filter(t => t.readConfirmed === true);
      const unreadList = people.filter(t => t.readConfirmed !== true);
      const repliedCount = readList.filter(t => t.status === "已回复").length;
      const failedCount = unreadList.filter(t => /失败/.test(t.status || "")).length;
      const details = make("details", null, "receipt-details");
      details.dataset.receipt = m.id;
      const receiptSet = roomOpenSet(expandedReceiptByRoom, ws);
      if (receiptSet.has(m.id)) {
        details.dataset.programmaticOpen = "1";
        details.open = true;
      }
      const sum = make("summary");
      const summaryText = "已读 " + readList.length + "/" + people.length +
        (repliedCount > 0 ? " · 已回 " + repliedCount : "") +
        (failedCount > 0 ? " · 失败 " + failedCount : "");
      const summaryRead = make("span", summaryText, "summary-read" + (readList.length === 0 ? " pending" : " is-read"));
      summaryRead.title = buildReceiptSummaryText(people) + "（已读后允许不回）";
      sum.append(summaryRead, make("span", "· 详情", "summary-expand-hint"));
      details.append(sum);
      details.ontoggle = () => {
        if (!details.isConnected) return;
        if (details.dataset.programmaticOpen === "1") {
          delete details.dataset.programmaticOpen;
          if (details.open) receiptSet.add(m.id);
          return;
        }
        if (details.open) receiptSet.add(m.id);
        else receiptSet.delete(m.id);
        if (!details.open) return;
        const feed = $("feed");
        const box = feed.getBoundingClientRect(), listBox = details.getBoundingClientRect();
        if (listBox.bottom > box.bottom)
          feed.scrollTop += Math.min(listBox.bottom - box.bottom + 6, listBox.top - box.top - 6);
      };
      details.append(make("small", "消息送入原会话上下文或打开本群时自动标为已读；已读后允许不回复，不自动催办。"));
      for (const t of people) {
        const item = make("div", null, "receipt-item" + (t.readConfirmed === true ? "" : " is-pending"));
        const head = make("div", null, "flex spread");
        const targetLabel = humanSenderName(t.name, t.id);
        head.append(make("strong", targetLabel + " · " + receiptLabel(t)), make("small", clock(t.at)));
        item.append(head);
        const bodyText = [t.status && "当前状态：" + t.status,
          t.ackSummary && "签收说明：" + t.ackSummary, t.reply && "回复摘录：" + t.reply, t.error && "原因：" + t.error].filter(Boolean).join("\n");
        if (bodyText) item.append(make("div", bodyText, "receipt-body"));
        const foot = make("div", null, "flex");
        const memberObj = findMemberById(t.id, "", targetLabel);
        if (memberObj) foot.append(button("查看原会话", () => void openDirectView(memberObj, { messageId: m.id }), "link small"));
        if (m.kind === "join" && !t.readConfirmed) {
          const cand = room?.candidates?.find(p => p.id === t.id);
          if (cand && t.status === "发送失败" && t.retryAllowed !== false) {
            foot.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
            quietActions.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
          } else if (t.error && t.status !== "发送失败") {
            foot.append(make("small", "邀请尚未确认，请先核对原件。"));
          }
        }
        if (foot.childNodes.length) item.append(foot);
        details.append(item);
      }
      footerMain.append(details);
    }

    if (m.id && m.kind !== "system") {
      if (activeThread && threadPickMode) {
        if (activeThread.messageIds.has(m.id)) {
          quietActions.append(make("span", "已在本线", "badge ok"));
        } else {
          quietActions.append(button("+ 放进本线", () => void includeMessageInActiveThread(m.id), "thread-pick-btn"));
        }
      } else if (activeThread && m.id !== activeThread.rootMessageId) {
        quietActions.append(button("移出本线", () => void excludeMessageFromActiveThread(m.id), "link small"));
      } else if (!activeThread) {
        const thBtn = button(
          m.threadSummary?.messageCount > 1 ? ("接着聊 (" + m.threadSummary.messageCount + ")") : "接着聊",
          () => void openThreadView(m.id),
          "link small",
        );
        thBtn.title = "仅看这条消息相关的轻量线索（不建新群、零唤醒）";
        quietActions.append(thBtn);
      }
      const markBtn = button("标注", () => openClaimNoteDialog(m), "link small");
      markBtn.title = "对本条原句记证据、提异议或更正（原句保持不变）";
      quietActions.append(markBtn);
    }
    quietActions.append(button("复制", async () => {
      const here = ws;
      try {
        await navigator.clipboard.writeText(m.text || "");
        if (here === ws) notify("已复制本条原文。");
      } catch {
        if (here === ws) notify("浏览器未能写入剪贴板，可展开原文后选择文字复制。");
      }
    }, "link small"));
    footer.append(footerMain, quietActions);
    card.append(footer);

    // Honest live status strip below targeted messages:
    // - Never fabricate ETA/countdown when waiting_host or !isWorking.
    // - Offer gentle inline "允许后台接收" when Codex is in waiting_host and background receive is not yet enabled.
    const msgAtMs = Date.parse(m.at || "") || 0;
    const isRecentMsg = msgAtMs > 0 && (Date.now() - msgAtMs) <= 2 * 60 * 60 * 1000;
    const showLiveStrip = people.length > 0 && (m.id === latestTargetedId || isRecentMsg);
    if (showLiveStrip) {
      const pendingPeople = people.filter(t => t && t.status !== "已回复" && t.status !== "已完成" && !/失败/.test(t.status || ""));
      const visiblePending = [];
      for (const t of pendingPeople) {
        const liveP = (room?.participants || []).find(p => p.id === t.id) || null;
        const isWaitingHost = t.status === "等待原会话接入" || t.deliveryState === "waiting_host";
        const isUnconfirmed = t.status === "未确认" || t.deliveryState === "unconfirmed";
        const isQueued = t.status === "已排队" || isWaitingHost || isUnconfirmed;
        const isWorking = Boolean(liveP?.busy);
        const isWaitingOwner = liveP?.liveState === "waiting";
        if (m.id !== latestTargetedId && !isWorking && !isWaitingOwner && !isQueued) continue;
        visiblePending.push({ t, liveP, isWaitingHost, isUnconfirmed, isQueued, isWorking, isWaitingOwner });
      }
      if (visiblePending.length > 0) {
        const buildLiveStatusRow = ({ t, liveP, isWaitingHost, isUnconfirmed, isQueued, isWorking, isWaitingOwner }) => {
          const rowCls = (isWaitingOwner || isWaitingHost)
            ? "live-reply-item is-waiting"
            : (isWorking ? "live-reply-item is-working" : "live-reply-item is-idle");
          const dotCls = (isWaitingOwner || isWaitingHost)
            ? "live-dot waiting"
            : (isWorking ? "live-dot working" : "live-dot idle");
          const item = make("div", null, rowCls);
          item.append(make("span", null, dotCls));
          item.append(make("span", shortMemberName(t), "live-reply-who"));
          let whatText = "";
          if (isWaitingOwner) {
            whatText = "停下来等你指示（请直接点上方「回复指示」）";
          } else if (isWaitingHost) {
            whatText = isWorking
              ? "对方正在忙 · 已发群里，尚未送进对方会话"
              : "已发群里，尚未送进对方会话";
          } else if (isWorking) {
            const rawAct = (liveP?.activityText && liveP.activityText !== "待命中")
              ? liveP.activityText
              : ((liveP?.statusText && liveP.statusText !== "待命中") ? liveP.statusText : "正在深度思考");
            const act = rawAct;
            const selfDescriptive = /^(?:正在|后台|模型|\[)/.test(act);
            whatText = isUnconfirmed
              ? ("正在忙（" + act + "），交接待确认")
              : isQueued
                ? ("正在忙（" + act + "），你的消息已排队")
                : (selfDescriptive ? act : ("正在干活：" + act));
          } else if (isUnconfirmed) {
            whatText = "交接待确认（已发出未收回包，不重复投递）";
          } else if (isQueued) {
            whatText = "已排队，等待对方接手";
          } else if (t.readConfirmed) {
            const confirmedIdle = liveP?.runState === "RUN_STATE_IDLE";
            whatText = confirmedIdle
              ? "已读 · 当前待命中（如需继续可再 @Ta）"
              : "已读 · 等待对方响应或状态回传";
          } else {
            whatText = liveP?.activityText || "在线等待接手";
          }
          item.append(make("span", whatText, "live-reply-what"));
          const targetHost = liveP?.hostId || findMemberById(t.id, "", t.name)?.hostId || "";
          const isCodexTarget = targetHost === "codex" || /codex/i.test(String(t.name || ""));
          if (isWaitingHost && isCodexTarget) {
            if (codexBgState.loaded && codexBgState.enabled !== true) {
              const enableBtn = button(codexBgState.busy ? "开启中…" : "允许后台接收", () => void enableCodexBackgroundReceive(), "bg-receive-btn");
              enableBtn.disabled = codexBgState.busy;
              item.append(enableBtn);
            } else if (codexBgState.enabled && !codexBgState.running) {
              item.append(make("span", "已开启后台接收，下次重开 Codex 自动生效", "bg-receive-note"));
            }
          } else if (isWorking && !isWaitingHost && msgAtMs > 0) {
            const elapsedSec = Math.max(0, Math.floor((Date.now() - msgAtMs) / 1000));
            const etaEl = make("span", formatEtaHint(liveP, elapsedSec, isQueued), "live-reply-eta");
            etaEl.dataset.liveSince = String(msgAtMs);
            if (liveP?.typicalReplySec) etaEl.dataset.typicalSec = String(liveP.typicalReplySec);
            if (isQueued) etaEl.dataset.liveQueued = "1";
            item.append(etaEl);
          } else if (!isWaitingHost && liveP?.lastActiveAt) {
            const idleSec = Math.max(0, Math.floor((Date.now() - (Date.parse(liveP.lastActiveAt) || Date.now())) / 1000));
            item.append(make("span", idleSec < 60 ? "刚刚活跃" : (formatDurationCn(idleSec) + "前活跃"), "live-reply-eta"));
          }
          return item;
        };
        const liveStrip = make("div", null, "live-reply-strip");
        for (const entry of visiblePending.slice(0, 4)) {
          liveStrip.append(buildLiveStatusRow(entry));
        }
        if (visiblePending.length > 4) {
          const overflowEntries = visiblePending.slice(4);
          const more = make("details", null, "live-reply-more");
          more.dataset.liveMore = m.id;
          const liveMoreSet = roomOpenSet(expandedLiveMoreByRoom, ws);
          if (liveMoreSet.has(m.id)) more.open = true;
          more.ontoggle = () => {
            if (!more.isConnected) return;
            if (more.open) liveMoreSet.add(m.id);
            else liveMoreSet.delete(m.id);
          };
          more.append(make("summary", "另有 " + overflowEntries.length + " 人…"));
          const moreList = make("div", null, "live-reply-more-list");
          for (const entry of overflowEntries) {
            moreList.append(buildLiveStatusRow(entry));
          }
          more.append(moreList);
          liveStrip.append(more);
        }
        card.append(liveStrip);
      }
    }
    row.append(avBtn, card);
    row.dataset.msgSig = messageRenderSig(m, latestTargetedId);
    return row;
  }

  function jumpToRoomMessage(messageId) {
    if (!messageId) return;
    const node = Array.from($("list").children).find(el => el.dataset?.msgId === messageId);
    if (node) {
      node.scrollIntoView({ block: "center" });
      node.classList.add("flash-highlight");
      setTimeout(() => node.classList.remove("flash-highlight"), 1800);
    } else {
      void originalMessage(messageId);
    }
  }

  async function requestThreeLineCatchup() {
    if (!ws || !room || !$("catchupBar")) return;
    const bar = $("catchupBar");
    bar.hidden = false;
    bar.replaceChildren(make("small", "正在提炼本群最多 3 句关键进展…"));
    try {
      const res = await fetch("/api/exoskeleton/room/catchup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ roomId: ws, useFlash: false }),
        cache: "no-store",
        signal: AbortSignal.timeout(10000),
      });
      const data = await res.json();
      if (!res.ok || data.ok === false) throw Error(data.error || "暂时无法生成速览。");
      const bullets = Array.isArray(data.bullets) ? data.bullets : [];
      bar.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("strong", "本群三句速览（点击条目直达原话）"), button("收起", () => { bar.hidden = true; }, "link small"));
      bar.append(head);
      if (!bullets.length) {
        bar.append(make("small", "当前还没有新的关键决定、阻塞或成果可提炼。"));
        return;
      }
      const kindMap = { decision: "拍板", blocker: "阻塞", deliverable: "成果", update: "进展" };
      for (const b of bullets) {
        const item = button("", () => jumpToRoomMessage(b.targetMessageId), "catchup-item");
        item.append(make("span", kindMap[b.kind] || "进展", "badge " + (b.kind === "blocker" ? "warn" : "ok")), make("span", b.text || ""));
        bar.append(item);
      }
    } catch (e) {
      bar.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("small", "速览生成失败：" + humanizeNetworkError(e, "请稍后重试")), button("关闭", () => { bar.hidden = true; }, "link small"));
      bar.append(head);
    }
  }

  function render() {
    syncDomOpenStatesToMemory();
    const listEl = $("list");
    const existingById = new Map();
    const existingFoldByKey = new Map();
    for (const child of Array.from(listEl.children)) {
      const id = child.dataset?.msgId;
      if (id && !existingById.has(id)) existingById.set(id, child);
      const fk = child.dataset?.processFold;
      if (fk && !existingFoldByKey.has(fk)) existingFoldByKey.set(fk, child);
    }
    const latestTargetedId = findLatestTargetedId();
    const visibleMessages = (activeThread && !threadPickMode)
      ? (() => {
          const liveMap = new Map(messages.map(m => [m.id, m]));
          const ordered = [];
          const seen = new Set();
          for (const tm of activeThread.messages || []) {
            const pick = liveMap.get(tm.id) || tm;
            if (pick?.id && !seen.has(pick.id)) { seen.add(pick.id); ordered.push(pick); }
          }
          for (const m of messages) {
            if (activeThread.messageIds.has(m.id) && !seen.has(m.id)) { seen.add(m.id); ordered.push(m); }
          }
          return ordered;
        })()
      : messages;
    const segments = [];
    let pendingNoise = [];
    const flushNoise = () => {
      if (!pendingNoise.length) return;
      const key = "fold:" + (pendingNoise[0].id || String(segments.length));
      segments.push({ type: "fold", key, items: pendingNoise });
      pendingNoise = [];
    };
    for (const m of visibleMessages) {
      if (!activeThread && isProcessNoiseMessage(m)) {
        pendingNoise.push(m);
      } else {
        flushNoise();
        segments.push({ type: "msg", m });
      }
    }
    flushNoise();

    const wantedNodes = new Set();
    const orderedNodes = [];
    for (const seg of segments) {
      if (seg.type === "fold") {
        const nextFoldSig = processFoldSig(seg.items);
        const prevFold = existingFoldByKey.get(seg.key);
        if (prevFold && prevFold.dataset?.foldSig === nextFoldSig) {
          wantedNodes.add(prevFold);
          orderedNodes.push(prevFold);
        } else {
          const freshFold = renderProcessFoldGroup(seg.key, seg.items);
          if (prevFold && prevFold.parentNode === listEl) prevFold.replaceWith(freshFold);
          wantedNodes.add(freshFold);
          orderedNodes.push(freshFold);
        }
        continue;
      }
      const m = seg.m;
      const nextSig = messageRenderSig(m, latestTargetedId);
      const prevNode = existingById.get(m.id);
      if (prevNode && prevNode.dataset?.msgSig === nextSig) {
        wantedNodes.add(prevNode);
        orderedNodes.push(prevNode);
      } else {
        const fresh = display(m, latestTargetedId);
        if (prevNode && prevNode.parentNode === listEl) {
          prevNode.replaceWith(fresh);
        }
        wantedNodes.add(fresh);
        orderedNodes.push(fresh);
      }
    }
    // Remove stale nodes not present in current messages
    for (const child of Array.from(listEl.children)) {
      if (!wantedNodes.has(child)) child.remove();
    }
    // Reconcile ordering without detaching already-in-place nodes (preserves scroll, selection & <details open>)
    let cursorNode = listEl.firstChild;
    for (const node of orderedNodes) {
      if (node === cursorNode) {
        cursorNode = cursorNode.nextSibling;
      } else {
        listEl.insertBefore(node, cursorNode);
      }
    }
    $("empty").replaceChildren();
    if (room && !messages.length) {
      $("empty").append(make("p", "这里还没有消息，可发布第一条群内讨论。"));
      if (room.candidates?.length) {
        $("empty").append(button("拉人进群（自动同步本群上下文）", () => choose(true), "invite-btn"));
      }
    }
    $("title").textContent = groupTitle(room);
    const totalCnt = (room.participants || []).length;
    const activeCnt = (room?.participants || []).filter(p => p.active).length;
    const mutedCnt = (room?.participants || []).filter(p => p.muted).length;
    const pillParts = [
      (directoryWarning() ? "可见 " : "") + totalCnt + " 人",
      activeCnt > 0 ? activeCnt + " 活跃" : "",
      mutedCnt > 0 ? mutedCnt + " 静音" : "",
      room.pendingInvitations?.length ? room.pendingInvitations.length + " 待核实" : "",
    ].filter(Boolean);
    $("summary").textContent = pillParts.join(" · ");
    $("summary").title = "本群共 " + totalCnt + " 位成员（" + activeCnt + " 位活跃" +
      (mutedCnt > 0 ? "，" + mutedCnt + " 位已静音" : "") + "），点击管理成员";
    $("clock").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
    lastSyncAt = Date.now();
    renderThreadFilterBar();
    renderActiveWorkBar();
    showGroups();
    if (directTarget) renderDirectView();
    scheduleLiveClockTick();
  }

  async function read(older = false, message = "", quiet = false, refreshProjects = false, forceBottom = false, opts = {}) {
    const postSendSync = Boolean(opts?.postSendSync);
    if (!ws || busy) return;
    if ($("thoughtPanel")?.open) {
      // Deep links should not mark a hidden room's messages as read.
      sseDirty = true;
      if (refreshProjects) sseDirtyProjects = true;
      return;
    }
    if (pending) {
      if (quiet) return;
      try { readAbortController?.abort(); } catch { /* ignore */ }
      readAbortController = null;
    }
    const seq = ++era;
    const ac = typeof AbortController === "function" ? new AbortController() : null;
    readAbortController = ac;
    const reqSignal = ac ? ac.signal : null;
    pending = true;
    pendingBlocking = !(quiet && room);
    if (!quiet) notify(message);
    const feed = $("feed");
    composer();
    try {
      if (refreshProjects) {
        const available = await fetchProjectsList(reqSignal);
        if (seq !== era || reqSignal?.aborted) return;
        groups = roomList(available);
        if (!groups.some(g => sameWs(g.workspaceDir, ws))) {
          change("");
          notify("原群聊已不在项目列表中。请重新选择，当前页面保留原群草稿。");
          return;
        }
        showGroups();
      }
      const data = await request({ action: "history", workspaceDir: ws, ...(older ? { cursor } : {}) }, reqSignal);
      if (seq !== era || reqSignal?.aborted) return;
      if (!sameWs(data.workspaceDir, ws) || !Array.isArray(data.messages)) throw Error("无法核对当前群聊。");
      clearConnectionErrorNotice();
      // A receipt can change after the open message has rolled off the latest page.
      // On room events refresh just that visible original, never poll the backlog.
      let receiptChanged = false;
      if (!older && !forceBottom && refreshProjects && messages.length) {
        const pinnedId = captureReadAnchor(feed)?.msgId;
        const pinned = pinnedId && !data.messages.some(m => m.id === pinnedId)
          ? messages.find(m => m.id === pinnedId) : null;
        if (pinned?.targets?.some(t => !t.readConfirmed)) {
          const original = await request({ action: "history", workspaceDir: ws, messageId: pinnedId }, reqSignal)
            .catch(() => null);
          if (seq !== era || reqSignal?.aborted) return;
          const fresh = original?.messages?.[0];
          if (fresh?.id === pinnedId && Array.isArray(fresh.targets) &&
              JSON.stringify(fresh.targets) !== JSON.stringify(pinned.targets)) {
            messages = messages.map(m => m === pinned ? { ...m, targets: fresh.targets } : m);
            receiptChanged = true;
          }
        }
      }
      const oldHeight = feed.scrollHeight;
      const prevScrollTop = feed.scrollTop;
      const hadPrevMessages = messages.length > 0;
      const prevMsgIds = hadPrevMessages ? new Set(messages.map(m => m.id)) : new Set();
      const anchor = hadPrevMessages ? captureReadAnchor(feed) : null;
      const hasOpenDetails = Boolean(feed.querySelector("details[data-fulltext][open], details[data-receipt][open]"));
      const hasTextSelection = Boolean(typeof getSelection === "function" && String(getSelection()?.toString() || "").trim());
      const atBottomNow = isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD);
      const canAutoFollow = autoFollowBottom && atBottomNow && !hasOpenDetails && !hasTextSelection;
      let addedTailCount = 0;
      if (older) {
        if (data.directoryWarning || data.directoryComplete === false)
          room = { ...room, directoryComplete: false, directoryWarning: data.directoryWarning };
        const ids = new Set(messages.map(m => m.id));
        const added = data.messages.filter(m => !ids.has(m.id));
        if (added.length) loadedOlderPrefix = true;
        messages = [...added, ...messages];
        cursor = data.nextCursor;
      } else {
        const latestSig = JSON.stringify(data);
        if (quiet && !receiptChanged && lastRoomSnapshotSig === latestSig) { lastSyncAt = Date.now(); return; }
        lastRoomSnapshotSig = latestSig;
        const sameActiveRoom = Boolean(room && sameWs(room.workspaceDir, data.workspaceDir) && messages.length > 0);
        room = data;
        refreshSelectedRecipientRefs();
        if (sameActiveRoom && data.messages.length > 0) {
          let tailMessages = data.messages.slice();
          let bridgeCursor = data.nextCursor || null;
          let tailIds = new Set(tailMessages.map(m => m.id));
          let overlapIdx = messages.findIndex(m => tailIds.has(m.id));
          // When more than one page of new messages arrived at once (zero overlap),
          // walk backward along nextCursor until we intersect the already-loaded range
          // so neither expanded older messages nor intermediate gap messages are lost.
          let bridgeSteps = 0;
          while (overlapIdx === -1 && bridgeCursor && bridgeSteps < 12) {
            const bridgePage = await request({ action: "history", workspaceDir: ws, cursor: bridgeCursor }, reqSignal);
            if (seq !== era || reqSignal?.aborted) return;
            if (!sameWs(bridgePage.workspaceDir, ws) || !Array.isArray(bridgePage.messages) || !bridgePage.messages.length) break;
            const seenTail = new Set(tailMessages.map(m => m.id));
            const olderBatch = bridgePage.messages.filter(m => !seenTail.has(m.id));
            if (!olderBatch.length) break;
            tailMessages = [...olderBatch, ...tailMessages];
            tailIds = new Set(tailMessages.map(m => m.id));
            overlapIdx = messages.findIndex(m => tailIds.has(m.id));
            bridgeCursor = bridgePage.nextCursor || null;
            bridgeSteps++;
          }
          if (overlapIdx > 0) {
            const prefix = messages.slice(0, overlapIdx).filter(m => !tailIds.has(m.id));
            messages = [...prefix, ...tailMessages];
            loadedOlderPrefix = true;
          } else if (overlapIdx === 0) {
            messages = tailMessages;
            if (!loadedOlderPrefix) cursor = bridgeCursor;
          } else {
            const prefix = messages.filter(m => !tailIds.has(m.id));
            messages = [...prefix, ...tailMessages];
            loadedOlderPrefix = true;
          }
          addedTailCount = tailMessages.filter(m => m?.id && !prevMsgIds.has(m.id) && !isProcessNoiseMessage(m)).length;
        } else {
          messages = data.messages;
          cursor = data.nextCursor;
        }
        contextCache.delete(ws);
      }
      if (activeThread && ws && !older) {
        try {
          const refreshedThread = await request({ action: "thread_view", workspaceDir: ws, rootMessageId: activeThread.rootMessageId }, reqSignal);
          if (seq === era && !reqSignal?.aborted) {
            if (refreshedThread?.ok) {
              activeThread = {
                rootMessageId: refreshedThread.rootMessageId,
                threadId: refreshedThread.threadId,
                title: refreshedThread.title || "",
                messageIds: new Set(Array.isArray(refreshedThread.messageIds) ? refreshedThread.messageIds : []),
                origins: refreshedThread.origins || {},
                messages: Array.isArray(refreshedThread.messages) ? refreshedThread.messages : [],
                error: "",
              };
            } else {
              activeThread = { ...activeThread, error: refreshedThread?.error || "线索刷新失败" };
            }
          }
        } catch (threadErr) {
          if (seq === era && !reqSignal?.aborted && threadErr?.name !== "AbortError") {
            activeThread = { ...activeThread, error: humanizeNetworkError(threadErr, "线索刷新失败") };
          }
        }
      }
      render(); composer();
      if (!older && pendingHotRestore && sameWs(pendingHotRestore.ws, ws)) {
        const restore = pendingHotRestore;
        pendingHotRestore = null;
        autoFollowBottom = Boolean(restore.autoFollowBottom);
        if (autoFollowBottom) {
          clearNewMessagesPill();
          scrollFeedToBottom(feed);
        } else if (!restore.anchor || !restoreReadAnchor(feed, restore.anchor)) {
          adjustFeedScrollTop(feed, restore.scrollTop);
        }
      } else if (older) {
        if (!restoreReadAnchor(feed, anchor)) adjustFeedScrollTop(feed, feed.scrollTop + (feed.scrollHeight - oldHeight));
      } else if (!hadPrevMessages || forceBottom) {
        autoFollowBottom = true;
        clearNewMessagesPill();
        scrollFeedToBottom(feed);
      } else if (canAutoFollow) {
        clearNewMessagesPill();
        scrollFeedToBottom(feed);
      } else {
        autoFollowBottom = false;
        if (!restoreReadAnchor(feed, anchor)) adjustFeedScrollTop(feed, prevScrollTop);
        if (addedTailCount > 0) {
          unreadNewMsgCount += addedTailCount;
          updateNewMessagesPill();
        }
      }
    } catch (e) {
      if (seq !== era || reqSignal?.aborted) return;
      // Never taint a just-succeeded send with a transient background reconciliation failure.
      if (postSendSync) {
        if (postSendRetryTimer) clearTimeout(postSendRetryTimer);
        postSendRetryTimer = setTimeout(() => {
          postSendRetryTimer = null;
          if (ws && !busy && !pending) void read(false, "", true, true, false);
        }, 2500);
        return;
      }
      if (e?.isConnectionLost || isTransientNetworkError(e)) {
        showConnectionLostNotice();
      } else {
        notify([message, humanizeNetworkError(e, "暂时无法读取最新群消息，请点击重连。")].filter(Boolean).join(" "), {
          actionLabel: "重新连接",
          onAction: reconnectToHub,
          isConnectionError: true,
        });
      }
      if (!room) $("empty").textContent = "尚未取得本群消息，请点击上方「重新连接」。";
    } finally {
      if (readAbortController === ac) readAbortController = null;
      if (seq === era) { pending = false; pendingBlocking = false; composer(); flushDeferredLiveSync(); }
    }
  }

  function change(id) {
    if (busy) return;
    try { readAbortController?.abort(); } catch { /* ignore */ }
    readAbortController = null;
    ++era; pending = false; pendingBlocking = false;
    if (ws) { syncCurrentDraftSnapshot(false); syncDomOpenStatesToMemory(); }
    const matchedGroup = groups.find(g => sameWs(g.workspaceDir, id));
    ws = matchedGroup ? matchedGroup.workspaceDir : "";
    const saved = ws ? readRoomDraft(ws) : null;
    targets = saved?.targets || [];
    tempExcludedIds.clear();
    activeThread = null;
    threadPickMode = false;
    closeAllPopovers();
    manualTargets = Array.isArray(saved?.manualTargets) ? saved.manualTargets.slice() : [];
    boundMentions = Array.isArray(saved?.boundMentions) ? saved.boundMentions.slice() : [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    hideUnknownMentionNotice();
    selectedRefs = saved?.selectedRefs;
    reply = saved?.reply || null;
    replySilent = Boolean(saved?.replySilent);
    const hotRoomMatch = pendingHotRestore && sameWs(pendingHotRestore.ws, ws) ? pendingHotRestore : null;
    defaultSendMode = saved?.defaultSendMode === "silent" ? "silent" : (hotRoomMatch?.defaultSendMode === "silent" ? "silent" : "all");
    anonymousMode = Boolean(saved?.anonymousMode || hotRoomMatch?.anonymousMode);
    if (ws && !pendingAttachmentsByRoom.has(normWsKey(ws)) && Array.isArray(saved?.attachments) && saved.attachments.length) {
      setRoomAttachments(ws, saved.attachments);
    }
    pickInsertedSpan = null;
    closeMentionPopup();
    closeAllPopovers();
    $("text").value = saved?.text || "";
    if ($("mode")) $("mode").value = saved?.mode || defaultSendMode;
    autoGrowTextarea();
    bindRemoteDraftForCurrentRoom();
    room = null; messages = []; cursor = null; lastRoomSnapshotSig = ""; loadedOlderPrefix = false; autoFollowBottom = true; lastFeedScrollTop = 0; clearNewMessagesPill(); notify("");
    if ($("dialog").open) $("dialog").close();
    $("list").replaceChildren();
    if ($("catchupBar")) { $("catchupBar").hidden = true; $("catchupBar").replaceChildren(); }
    if ($("workStatusBar")) { $("workStatusBar").hidden = true; $("workStatusBar").replaceChildren(); }
    $("clock").textContent = "";
    $("summary").textContent = "";
    $("empty").textContent = ws ? "正在读取群聊…" : "请先从左侧列表选择「全部活跃大群」或任一项目群。";
    $("title").textContent = ws ? groupTitle(groups.find(p => sameWs(p.workspaceDir, ws))) : "选择群聊";
    $("viewBadge").textContent = ws === "@all" ? "全部活跃大群" : isCustomWs(ws) ? "自建群聊" : (ws ? "项目群聊" : "群聊与原会话双视图");
    if (ws) url.searchParams.set("workspaceDir", ws);
    else url.searchParams.delete("workspaceDir");
    url.hash = location.hash || "";
    history.replaceState(history.state, "", url);
    syncTopLinks();
    showGroups(); composer();
    if (ws) void read();
  }

  function modal(title, text, ok, onConfirm, opts = {}) {
    ++modalSequence;
    $("caption").textContent = title;
    $("cancel").textContent = ok || opts.isInvite ? "取消" : "关闭";
    $("explain").textContent = text;
    $("contextPreview").hidden = !opts.showContext;
    if (!opts.showContext) $("contextPreview").replaceChildren();
    $("dialogFilters").replaceChildren();
    $("dialogFilters").hidden = !opts.showFilters;
    $("people").replaceChildren();
    $("confirm").hidden = !ok;
    $("confirm").textContent = ok || "";
    $("confirm").onclick = () => { $("dialog").close(); onConfirm?.(); };
    $("dialog").onclose = () => { notifyParentDraftDirty(); };
    if (!$("dialog").open) $("dialog").showModal();
    notifyParentDraftDirty();
    return modalSequence;
  }

  async function populateContextPreview(targetWs, seq) {
    const box = $("contextPreview");
    box.hidden = false;
    box.replaceChildren(
      make("h4", "加入即自动同步本群上下文摘要（无需人工重复解释）"),
      make("small", "系统会自动整理本群当前方向、关键决定与最近交流随邀请投递。正在读取本次入群上下文预览…")
    );
    try {
      let ctx = contextCache.get(targetWs);
      if (!ctx) {
        const res = await request({ action: "context", workspaceDir: targetWs });
        ctx = res.context || "";
        if (ctx) contextCache.set(targetWs, ctx);
      }
      if (!$("dialog").open || seq !== modalSequence || targetWs !== ws) return;
      box.replaceChildren();
      const head = make("div", null, "flex spread");
      head.append(make("h4", "加入即自动同步本群上下文摘要"), make("span", ctx.length + " 字快照", "badge ok"));
      box.append(head);
      box.append(make("small", "包含当前方向、关键决定与最近交流，新成员入群即可直接接班，无需人工重复解释。"));
      const excerpt = ctx.split(/\n{2,}/).slice(0, 4).join("\n\n").slice(0, 480);
      box.append(make("div", excerpt + (ctx.length > excerpt.length ? "\n…" : ""), "ctx-excerpt"));
      if (ctx.length > excerpt.length) {
        const more = make("details");
        more.append(make("summary", "展开查看完整入群同步上下文"), make("div", ctx, "ctx-full"));
        box.append(more);
      }
    } catch (e) {
      if (!$("dialog").open || seq !== modalSequence || targetWs !== ws) return;
      box.replaceChildren(
        make("h4", "加入即自动同步本群上下文摘要"),
        make("small", "当前方向、关键决定与最近交流会在确认入群时自动同步送达（预览读取暂未返回：" + (e.message || "稍后重试") + "）。")
      );
    }
  }

  function hasRecipientRefs() {
    // Check the entire roster, even when the only selected row has lost its marker.
    return room?.recipientRefsSupported === true ||
      [...(room?.participants || []), ...(room?.candidates || [])].some(p => Object.hasOwn(p, "recipientRef"));
  }
  function pinRecipients(people) {
    if (!hasRecipientRefs()) return {};
    if (people.some(p => typeof p.recipientRef !== "string" || !/^[a-f0-9]{32}$/.test(p.recipientRef))) {
      notify("所选成员的收件信息不完整，未投递。请刷新后重新选择，草稿已保留。");
      return null;
    }
    return { recipientRefs: Object.fromEntries(people.map(p => [p.id, p.recipientRef])) };
  }

  function openInviteConfirmWithContext(p, retry = false) {
    if (busy || pending || !room?.candidates?.some(person => person.id === p.id)) return;
    const pinned = pinRecipients([p]);
    if (!pinned) { if ($("dialog").open) $("dialog").close(); return; }
    const info = hostInfo(p.hostId);
    const seq = modal(
      retry ? "确认重新拉入本群" : "确认拉人进群",
      (retry ? "上次投递失败，原记录会保留，本次将另发一封邀请。\n" : "") +
      "将邀请 " + label(p) + "（" + info.short + " · " + (p.active ? "活跃" : "闲置") + "）加入「" + groupTitle(room) + "」。\n" +
      "将通过既有入群接口同步下方本群上下文到该原会话，可能消耗对应软件订阅额度；入群与对方签收分开记录。",
      "确认拉入并同步上下文",
      () => write({ action: "join", participantId: p.id, ...pinned }),
      { isInvite: true, showContext: true }
    );
    void populateContextPreview(ws, seq);
  }

  function choose(invite) {
    if (!room || busy) return;
    const pool = invite ? (room.candidates || []) : targetable();
    const selection = new Set(recipients(targets).filter(p => p.recipientRef === selectedRefs?.[p.id]).map(p => p.id));
    let stateFilter = "all";
    const seq = modal(
      invite ? "拉人进群（含不活跃/闲置会话）" : "选择 @ 点名对象",
      invite ? "选择任意活跃或闲置的原会话加入本群。拉入后系统会自动同步本群上下文摘要，无需人工重复解释。" :
        "点名只会向选中的原会话投递。若只想在群内留记录不打扰，请选择「仅写入讨论」。",
      invite ? "" : "确定点名",
      () => {
        const chosen = pool.filter(p => selection.has(p.id));
        const pinned = pinRecipients(chosen);
        manualTargets = pinned ? chosen.map(p => p.id) : [];
        boundMentions = [];
        textBoundMentionIds.clear();
        targets = pinned ? chosen.map(p => p.id) : [];
        selectedRefs = pinned?.recipientRefs;
        if ($("mode")) $("mode").value = targets.length ? "target" : defaultSendMode;
        syncCurrentDraftSnapshot();
        composer();
      },
      { isInvite: invite, showContext: invite, showFilters: invite && pool.length > 0 }
    );
    if (invite) void populateContextPreview(ws, seq);

    function renderPool() {
      $("people").replaceChildren();
      const filtered = invite && stateFilter !== "all"
        ? pool.filter(p => stateFilter === "active" ? p.active : !p.active)
        : pool;
      if (!filtered.length) {
        $("people").append(make("p", invite
          ? (pool.length ? "当前筛选条件下没有候选会话。" : "暂无可拉入的其他会话，可点刷新重新发现本机活跃与闲置会话。")
          : "本群暂时没有可点名投递的会话。"));
        return;
      }
      for (const p of filtered) {
        const info = hostInfo(p.hostId);
        const row = make(invite ? "div" : "label", null, "person");
        const box = make("div", null, "grow");
        const titleLine = make("div", null, "flex");
        titleLine.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)));
        const sub = make("div", [p.projectName && "原项目：" + p.projectName, p.active ? "活跃会话" : "闲置/沉睡会话"].filter(Boolean).join(" · "), "small");
        box.append(titleLine, sub);
        if (invite) {
          row.append(box, button("拉入本群", () => openInviteConfirmWithContext(p, false), "invite-btn"));
        } else {
          const input = make("input"); input.type = "checkbox"; input.checked = selection.has(p.id);
          input.onchange = () => input.checked ? selection.add(p.id) : selection.delete(p.id);
          row.append(input, box);
        }
        $("people").append(row);
      }
    }

    if (invite && pool.length > 0) {
      const activeCnt = pool.filter(p => p.active).length;
      const idleCnt = pool.length - activeCnt;
      const tabs = [
        ["all", "全部 (" + pool.length + ")"],
        ["active", "活跃 (" + activeCnt + ")"],
        ["idle", "闲置 (" + idleCnt + ")"],
      ];
      for (const [key, text] of tabs) {
        const b = button(text, () => {
          stateFilter = key;
          for (const btn of $("dialogFilters").querySelectorAll("button"))
            btn.setAttribute("aria-pressed", String(btn.dataset.filter === key));
          renderPool();
        });
        b.dataset.filter = key;
        b.setAttribute("aria-pressed", String(key === stateFilter));
        $("dialogFilters").append(b);
      }
    }
    renderPool();
  }

  async function write(action) {
    if (!room || busy || (pending && pendingBlocking)) return;
    if (pending && !pendingBlocking) {
      try { readAbortController?.abort(); } catch { /* ignore */ }
      readAbortController = null;
      pending = false;
    }
    busy = true; ++era; composer(); showGroups();
    const body = { ...action, workspaceDir: ws };
    const sentWsKey = normWsKey(body.workspaceDir);
    const trackedRemoteBeforeSend = remoteDraftStateByRoom.get(sentWsKey) || null;
    const sentDraftSnap = {
      sentWs: body.workspaceDir,
      sentRawText: $("text") ? String($("text").value || "") : "",
      sentLocalRev: localDraftRevision,
      sentRemoteRev: Number(trackedRemoteBeforeSend?.revision) || 0,
      sentRemoteUpdatedAt: Number(trackedRemoteBeforeSend?.updatedAt) || 0,
      sentAtMs: Date.now(),
    };
    const ids = body.targets?.slice().sort();
    const key = JSON.stringify(!ids ? body : { ...body, targets: ids,
      ...(body.recipientRefs ? { recipientRefs: Object.fromEntries(ids.map(id => [id, body.recipientRefs[id]])) } : {}) });
    const submission = attempts.get(key) || { ...body, requestId: crypto.randomUUID() };
    attempts.set(key, submission);
    notify("正在发送并核对回执…");
    let feedback = "";
    let succeeded = false;
    try {
      const result = await request(submission);
      const message = result.message;
      if (!message?.id) throw Error("未取得消息编号。");
      attempts.delete(key);
      succeeded = true;
      if (action.action === "send") {
        const latestRemote = remoteDraftStateByRoom.get(sentWsKey) || null;
        const remoteAdvanced = Boolean(
          latestRemote
          && sentDraftSnap.sentRemoteRev > 0
          && latestRemote.revision > sentDraftSnap.sentRemoteRev
          && latestRemote.text
          && latestRemote.text !== sentDraftSnap.sentRawText,
        );
        const draftUnchangedSinceSend = sameWs(ws, sentDraftSnap.sentWs)
          && localDraftRevision === sentDraftSnap.sentLocalRev
          && !remoteAdvanced
          && $("text").value === sentDraftSnap.sentRawText;
        tempExcludedIds.clear();
        closeExcludePopup();
        hideUnknownMentionNotice();
        closeMentionPopup();
        if (draftUnchangedSinceSend) {
          $("text").value = "";
          reply = null;
          replySilent = false;
          manualTargets = [];
          boundMentions = [];
          textBoundMentionIds.clear();
          autoInsertedMentionTags.clear();
          targets = [];
          selectedRefs = undefined;
          setRoomAttachments(body.workspaceDir, []);
          autoGrowTextarea();
          draftDirtyRooms.delete(sentWsKey);
          void clearRemoteDraftIfRevisionMatches(body.workspaceDir, sentDraftSnap);
          if (anonymousMode) {
            writeRoomDraftToStorage(body.workspaceDir, {
              text: "",
              targets: [],
              manualTargets: [],
              boundMentions: [],
              selectedRefs: undefined,
              reply: null,
              replySilent: false,
              defaultSendMode,
              anonymousMode: true,
              attachments: [],
              mode: defaultSendMode,
            });
          } else {
            writeRoomDraftToStorage(body.workspaceDir, null);
          }
        }
        notifyParentDraftDirty();
      }
      feedback = result.partial ? (action.action === "join" && message.targets?.[0]?.retryAllowed ?
        "邀请未送达，已保留原记录。恢复后可重新邀请。" : "部分投递未确认，请逐人查看收件详情。") : action.action === "join" ?
        "已记录拉人并同步本群上下文，对方是否已读签收请查看回执。" : "已发布到「" + groupTitle(room) + "」。";
      if (result.error) feedback += " " + result.error;
      if (!messages.some(x => x.id === message.id)) messages.push(message);
      autoFollowBottom = true;
      clearNewMessagesPill();
      render(); scrollFeedToBottom($("feed"));
      notify(feedback);
    } catch (e) {
      if (e.reason === "roster_changed" || e.reason === "directory_incomplete") {
        attempts.delete(key);
        feedback = e.reason === "directory_incomplete" ? "未取得完整名单，未投递。草稿已保留。" : e.message + " 草稿已保留。";
      } else feedback = "操作尚未确认。" + humanizeNetworkError(e, "请先刷新核对。") + " 请先刷新核对，原样重试会保留请求号。";
    } finally {
      busy = false; composer(); showGroups();
      if (succeeded) {
        // Decoupled non-blocking background sync: a transient refresh timeout never taints a confirmed send.
        void read(false, feedback, true, true, false, { postSendSync: true });
      } else {
        await read(false, feedback, false, true, false);
      }
      flushPendingHotReload();
    }
  }

  $("composer").onsubmit = e => {
    e.preventDefault();
    syncAddressingState();
    composer();
    if ($("send").disabled) return;
    const mode = $("mode") ? $("mode").value : defaultSendMode;
    if (!mode || (mode === "all" && directoryWarning())) return;
    const lockedVer = reply && (reply.refVersionId || reply.record?.version) ? String(reply.refVersionId || reply.record.version) : "";
    const cleanAttachments = getRoomAttachments(ws).map(a => ({
      id: a.id, name: a.name, kind: a.kind, mime: a.mime, size: a.size,
      ...(a.path ? { path: a.path } : {}),
      ...(a.url ? { url: a.url } : {}),
    }));
    const cleanText = visibleText($("text").value);
    if (!cleanText && !cleanAttachments.length) return;
    // Guard against sending to all AI when the text contains an unmatched @mention (avoid unintended broadcast quota spend).
    if (mode === "all") {
      const { unmatched } = analyzeTextMentions($("text").value, boundMentions);
      if (unmatched.length > 0 && allowUnknownMentionBroadcastForText !== cleanText) {
        showUnknownMentionNotice(unmatched.map(u => u.token));
        return;
      }
    }
    hideUnknownMentionNotice();
    const data = {
      action: "send",
      text: cleanText,
      ...(anonymousMode ? { anonymous: true } : {}),
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
      ...(reply ? { replyTo: reply.id, ...(lockedVer ? { refMessageId: reply.id, refVersionId: lockedVer } : {}) } : {}),
    };
    if (mode === "silent") { void write(data); return; }
    const excludedIds = mode === "all" ? activeTempExcludedIds() : [];
    const excludedSet = new Set(excludedIds);
    const people = mode === "all"
      ? (excludedIds.length ? room.participants.filter(p => !excludedSet.has(p.id)) : room.participants)
      : recipients(targets);
    if (mode === "all") {
      data.broadcast = true;
      if (excludedIds.length) data.excludeParticipantIds = excludedIds;
    }
    data.targets = people.map(p => p.id);
    if (people.length) {
      const pinned = pinRecipients(people);
      if (!pinned) return;
      Object.assign(data, pinned);
    }
    void write(data);
  };

  if ($("mode")) {
    $("mode").onchange = () => {
      const v = $("mode").value;
      if (v === "all" || v === "silent") {
        defaultSendMode = v;
        manualTargets = [];
        boundMentions = [];
        textBoundMentionIds.clear();
        autoInsertedMentionTags.clear();
        targets = [];
        selectedRefs = undefined;
        if (v === "silent" && reply) replySilent = true;
      }
      composer();
      if (v === "target") choose(false);
    };
  }
  $("text").oninput = () => {
    if (dispatchingMetaSync) return;
    localDraftRevision += 1;
    pickInsertedSpan = null;
    hideUnknownMentionNotice();
    autoGrowTextarea();
    updateMentionPopupFromCaret();
    syncCurrentDraftSnapshot();
    composer();
  };
  if ($("unknownMentionPick")) {
    $("unknownMentionPick").onclick = e => {
      e?.stopPropagation?.();
      cancelMentionBlurClose();
      hideUnknownMentionNotice();
      const box = $("text");
      const pool = targetable();
      if (!box || !pool.length) return;
      const { unmatched } = analyzeTextMentions(box.value, boundMentions);
      const first = unmatched[0];
      if (first) {
        mentionState.open = true;
        mentionState.query = first.token.slice(1);
        mentionState.start = first.start;
        mentionState.end = first.end;
        mentionState.items = pool.slice(0, 12);
        mentionState.activeIdx = 0;
        try { box.setSelectionRange(first.start + 1, first.end); } catch { /* ignore */ }
        box.focus();
        renderMentionPopup();
      } else {
        box.focus();
        updateMentionPopupFromCaret();
      }
    };
  }
  if ($("unknownMentionForce")) {
    $("unknownMentionForce").onclick = () => {
      const cleanText = visibleText($("text").value);
      hideUnknownMentionNotice();
      allowUnknownMentionBroadcastForText = cleanText;
      $("composer").requestSubmit();
    };
  }
  $("text").addEventListener?.("click", updateMentionPopupFromCaret);
  $("text").addEventListener?.("keyup", e => {
    if (e && ["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) updateMentionPopupFromCaret();
  });
  $("text").addEventListener?.("focus", () => {
    cancelMentionBlurClose();
    notifyParentDraftDirty();
  });
  $("text").addEventListener?.("blur", () => {
    cancelMentionBlurClose();
    mentionBlurTimer = setTimeout(() => {
      mentionBlurTimer = null;
      const active = document.activeElement;
      if (active === $("text") || active === $("pick") || active === $("unknownMentionPick") || $("mentionPopup")?.contains?.(active)) return;
      closeMentionPopup();
    }, 180);
    notifyParentDraftDirty();
  });
  $("text").addEventListener?.("compositionstart", () => { isImeComposing = true; });
  $("text").addEventListener?.("compositionend", () => {
    isImeComposing = false;
    lastCompositionEndMs = Date.now();
    flushPendingHotReload();
  });
  window.addEventListener?.("beforeunload", () => syncCurrentDraftSnapshot(false));

  // Native clipboard image/file paste (Ctrl+V), full-window file drag-and-drop, and attach button
  const extractClipboardFiles = e => {
    const dt = e?.clipboardData;
    if (!dt) return [];
    const files = [];
    if (dt.items && dt.items.length) {
      for (const item of Array.from(dt.items)) {
        if (item.kind === "file") {
          const f = item.getAsFile?.();
          if (f) files.push(f);
        }
      }
    } else if (dt.files && dt.files.length) {
      files.push(...Array.from(dt.files));
    }
    return files;
  };
  const handleComposerPaste = e => {
    if (e?._exoHandledPaste) return;
    const files = extractClipboardFiles(e);
    if (!files.length) return;
    if (e && typeof e === "object") e._exoHandledPaste = true;
    const plain = typeof e?.clipboardData?.getData === "function" ? e.clipboardData.getData("text/plain") : "";
    if (!plain) e.preventDefault?.();
    void uploadRoomFiles(files);
  };
  $("text").addEventListener?.("paste", handleComposerPaste);
  document.addEventListener?.("paste", e => {
    if (e?._exoHandledPaste || directTarget || !ws || !room || busy) return;
    if ($("dialog")?.open || $("reportPanel")?.open || $("thoughtPanel")?.open || $("attachmentViewerDialog")?.open) return;
    const active = document.activeElement;
    if (active && active !== $("text") && (active.tagName === "INPUT" || active.tagName === "TEXTAREA")) return;
    const files = extractClipboardFiles(e);
    if (!files.length) return;
    if (e && typeof e === "object") e._exoHandledPaste = true;
    e.preventDefault?.();
    void uploadRoomFiles(files);
  });

  const isFileDragEvent = e => {
    const dt = e?.dataTransfer;
    if (!dt) return false;
    if (dt.files && dt.files.length > 0) return true;
    const types = Array.from(dt.types || []);
    return types.includes("Files");
  };
  let windowDragDepth = 0;
  const showRoomDropOverlay = () => {
    const overlay = $("roomDropOverlay");
    if (!overlay) return;
    const canAccept = Boolean(ws && room && !directTarget && !busy);
    if ($("roomDropTitle")) {
      $("roomDropTitle").textContent = canAccept ? "松手即可添加到本群附件" : "请先切换到具体群聊后再松手添加附件";
    }
    if ($("roomDropSub")) {
      $("roomDropSub").textContent = canAccept
        ? "支持图片、PDF、文档与代码文件（单文件上限 20MB，最多 8 个）"
        : "已拦截文件拖入，避免浏览器默认打开导致离开当前页面";
    }
    overlay.hidden = false;
    overlay.setAttribute("aria-hidden", "false");
  };
  const hideRoomDropOverlay = () => {
    windowDragDepth = 0;
    const overlay = $("roomDropOverlay");
    if (overlay) {
      overlay.hidden = true;
      overlay.setAttribute("aria-hidden", "true");
    }
    $("composer")?.classList?.remove?.("is-dragover");
  };

  // Full-window dragenter/dragover/dragleave/drop: prevents Electron/browser navigation anywhere in /rooms
  document.addEventListener?.("dragenter", e => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault?.();
    windowDragDepth += 1;
    showRoomDropOverlay();
  });
  document.addEventListener?.("dragover", e => {
    if (!isFileDragEvent(e)) return;
    e.preventDefault?.();
    try { if (e.dataTransfer) e.dataTransfer.dropEffect = (ws && room && !directTarget && !busy) ? "copy" : "none"; } catch { /* ignore */ }
    showRoomDropOverlay();
  });
  document.addEventListener?.("dragleave", e => {
    if (!isFileDragEvent(e) && windowDragDepth <= 0) return;
    windowDragDepth = Math.max(0, windowDragDepth - 1);
    if (windowDragDepth === 0 || !e?.relatedTarget) {
      hideRoomDropOverlay();
    }
  });
  document.addEventListener?.("drop", e => {
    const files = e?.dataTransfer?.files;
    const hasFiles = Boolean((files && files.length) || isFileDragEvent(e));
    if (hasFiles) e.preventDefault?.();
    hideRoomDropOverlay();
    if (!files || !files.length) return;
    if (directTarget || !ws || !room) {
      notify("请先进入具体群聊后再拖入附件。");
      return;
    }
    void uploadRoomFiles(files);
  });
  document.addEventListener?.("dragend", () => hideRoomDropOverlay());
  window.addEventListener?.("blur", () => hideRoomDropOverlay());
  window.addEventListener?.("dragover", e => {
    if (isFileDragEvent(e)) e.preventDefault?.();
  });
  window.addEventListener?.("drop", e => {
    if (isFileDragEvent(e)) e.preventDefault?.();
    hideRoomDropOverlay();
  });

  // Preserve composer-level drop listener (stops propagation to prevent duplicate upload in browsers)
  $("composer").addEventListener?.("dragover", e => {
    const types = Array.from(e?.dataTransfer?.types || []);
    if (!types.length || types.includes("Files")) {
      e.preventDefault?.();
      $("composer").classList.add("is-dragover");
    }
  });
  $("composer").addEventListener?.("dragleave", e => {
    if (!e?.relatedTarget || !$("composer").contains?.(e.relatedTarget)) {
      $("composer").classList.remove("is-dragover");
    }
  });
  $("composer").addEventListener?.("drop", e => {
    e.preventDefault?.();
    e.stopPropagation?.();
    hideRoomDropOverlay();
    const files = e?.dataTransfer?.files;
    if (files && files.length) void uploadRoomFiles(files);
  });
  if ($("attachBtn") && $("attachInput")) {
    $("attachBtn").onclick = () => { if (!busy && room) $("attachInput").click(); };
    $("attachInput").onchange = () => {
      const files = $("attachInput").files;
      if (files && files.length) void uploadRoomFiles(files);
      $("attachInput").value = "";
    };
  }

  // Draggable composer height resizer with localStorage persistence (min 40px, max 260px)
  (function initComposerResizer() {
    const resizer = $("composerResizer");
    const box = $("text");
    if (!box) return;
    try {
      const savedH = Number(window.localStorage?.getItem(COMPOSER_HEIGHT_KEY) || 0);
      if (savedH >= MIN_COMPOSER_H && savedH <= MAX_COMPOSER_H) {
        userPinnedComposerHeight = savedH;
        box.style.height = savedH + "px";
      }
    } catch { /* ignore */ }
    if (!resizer) return;
    resizer.addEventListener?.("dblclick", () => {
      userPinnedComposerHeight = 0;
      box.style.height = DEFAULT_COMPOSER_H + "px";
      autoGrowTextarea();
      try { window.localStorage?.removeItem(COMPOSER_HEIGHT_KEY); } catch { /* ignore */ }
    });
    resizer.addEventListener?.("mousedown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = box.getBoundingClientRect().height || DEFAULT_COMPOSER_H;
      resizer.classList.add("is-dragging");
      const onMove = mv => {
        const dynMax = Math.min(MAX_COMPOSER_H, Math.max(MIN_COMPOSER_H + 40, Math.round((window.innerHeight || 700) * 0.45)));
        const nextH = Math.max(MIN_COMPOSER_H, Math.min(dynMax, Math.round(startH + (startY - mv.clientY))));
        userPinnedComposerHeight = nextH;
        box.style.height = nextH + "px";
      };
      const onUp = () => {
        document.removeEventListener?.("mousemove", onMove);
        document.removeEventListener?.("mouseup", onUp);
        resizer.classList.remove("is-dragging");
        try {
          const dynMax = Math.min(MAX_COMPOSER_H, Math.max(MIN_COMPOSER_H + 40, Math.round((window.innerHeight || 700) * 0.45)));
          const finalH = Math.max(MIN_COMPOSER_H, Math.min(dynMax, Math.round(box.getBoundingClientRect().height || userPinnedComposerHeight)));
          userPinnedComposerHeight = finalH;
          window.localStorage?.setItem(COMPOSER_HEIGHT_KEY, String(finalH));
        } catch { /* ignore */ }
      };
      document.addEventListener?.("mousemove", onMove);
      document.addEventListener?.("mouseup", onUp);
    });
  })();
  $("text").onkeydown = e => {
    if (e.isComposing || e.keyCode === 229 || isImeComposing || (e.key === "Enter" && Date.now() - lastCompositionEndMs < 80)) return;
    if (mentionState.open && mentionState.items.length) {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx + 1) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        mentionState.activeIdx = (mentionState.activeIdx - 1 + mentionState.items.length) % mentionState.items.length;
        renderMentionPopup();
        return;
      }
      if ((e.key === "Enter" || e.key === "Tab") && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        selectMentionOption(mentionState.items[mentionState.activeIdx]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        closeMentionPopup();
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (!visibleText($("text").value) && !getRoomAttachments(ws).length) return;
      $("composer").requestSubmit();
    }
  };
  $("switch").onchange = e => {
    const nextWs = e.target.value;
    showChatView();
    change(nextWs);
  };
  $("filter").oninput = showGroups;
  async function toggleMemberMute(p) {
    const live = resolveLiveMember(p);
    if (!room || !ws || !live || busy) return;
    const nextMuted = !live.muted;
    busy = true; composer();
    try {
      const res = await request({ action: "mute_member", workspaceDir: ws, participantId: live.id, muted: nextMuted });
      busy = false;
      const missedCount = !nextMuted ? (Number(res?.missedCount) || 0) : 0;
      const tip = nextMuted
        ? "已将 " + shortMemberName(live) + " 设为免打扰（全群发自动跳过，显式 @ 点名仍可送达）。"
        : (missedCount > 0
          ? "已取消 " + shortMemberName(live) + " 的免打扰（期间跳过了 " + missedCount + " 条消息）"
          : "已取消 " + shortMemberName(live) + " 的免打扰。");
      if (directTarget && directTarget.id === live.id && directState) {
        directState.unmuteNotice = missedCount > 0 ? { missedCount, firstMissedMessageId: res?.firstMissedMessageId || "" } : null;
      }
      await read(false, "", false, true);
      if (missedCount > 0) {
        notify(tip, {
          actionLabel: "发补读提醒",
          onAction: () => sendCatchupRemind(live, missedCount),
        });
      } else {
        notify(tip);
      }
      if ($("dialog").open) openMembersDialog();
    } catch (e) {
      busy = false; composer();
      notify("免打扰设置失败：" + e.message);
    }
  }

  async function kickMember(p) {
    if (!room || !ws || busy) return;
    busy = true; composer();
    try {
      await request({ action: "kick", workspaceDir: ws, participantId: p.id });
      targets = targets.filter(id => id !== p.id);
      if (selectedRefs && Object.hasOwn(selectedRefs, p.id)) {
        const nextRefs = { ...selectedRefs };
        delete nextRefs[p.id];
        selectedRefs = Object.keys(nextRefs).length ? nextRefs : undefined;
      }
      busy = false;
      await read(false, "已将 " + shortMemberName(p) + " 移出群聊，后续可通过「拉人进群」重新拉回。", false, true);
      if ($("dialog").open) openMembersDialog();
    } catch (e) {
      busy = false; composer();
      notify("移出群聊失败：" + e.message);
    }
  }

  function openMembersDialog() {
    if (!room) return;
    modal("群成员（共 " + (room.participants?.length || 0) + " 位）",
      "活跃状态来自最近记录；可切换「免打扰」（全群发自动跳过，@ 点名仍可送达）或直接「移出群聊」。", "");
    for (const p of room.participants || []) {
      const info = hostInfo(p.hostId);
      const row = make("div", null, "person");
      const av = button(avatarText(p.name, p.hostId), () => void toggleMemberMute(p), "member-row-avatar " + info.cls);
      updateAvatarMuteAppearance(av, avatarText(p.name, p.hostId), info.cls, Boolean(p.muted));
      av.title = (p.muted ? "已静音 · 点击取消免打扰" : "点击设为免打扰") + " · 右键更多操作";
      av.oncontextmenu = e => openAvatarContextMenu(e, p, { source: "members" });
      const box = make("div", null, "grow");
      const top = make("div", null, "flex");
      top.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)));
      if (p.muted) top.append(make("span", "已静音", "badge warn"));
      box.append(top, make("div", [p.projectName, p.canSend ? "可 @ 点名" : "未开放点名", p.muted ? "免打扰中" : ""].filter(Boolean).join(" · "), "small"));
      const actions = make("div", null, "dialog-actions");
      actions.append(
        make("span", p.active ? "活跃" : "闲置", p.active ? "chip" : "chip neutral"),
        button("单聊详情", () => { $("dialog").close(); void openDirectView(p); }, "link small"),
        button(p.muted ? "已静音" : "免打扰", () => void toggleMemberMute(p), "small muted-btn" + (p.muted ? " is-muted" : "")),
        button("移出群聊", () => void kickMember(p), "small danger-btn"),
      );
      row.append(av, box, actions);
      $("people").append(row);
    }
    if (!room.participants?.length) $("people").append(make("p", "还没有已登记的成员，可点击「拉人进群」邀请。"));
    const cloakSeat = room.sharedCloakSeat;
    const cloakAlias = cloakSeat?.alias || room.ownerAnonymousAlias || "";
    const cloakRow = make("div", null, "person");
    const cloakAv = make("span", "匿", "member-row-avatar");
    const cloakBox = make("div", null, "grow");
    const cloakTop = make("div", null, "flex");
    cloakTop.append(make("span", "常驻席位", "host-pill"), make("strong", "公共匿名席" + (cloakAlias ? (" · " + cloakAlias) : "")));
    cloakBox.append(cloakTop, make("div", cloakSeat?.description || "群内所有成员、机主及外部盲审模型均可临时匿名发言，适合跳出原人设提出反向质疑。", "small"));
    cloakRow.append(cloakAv, cloakBox, make("span", "全员共用", "chip neutral"));
    $("people").append(cloakRow);
    for (const p of room.pendingInvitations || []) {
      const row = make("div", null, "person");
      row.append(make("div", label(p), "grow"), make("span", "邀请待核实 · 未列入群发", "chip pending"),
        button("查看原件", () => originalMessage(p.messageId), "link small"));
      $("people").append(row);
    }
  }

  async function openCreateGroupDialog() {
    if (busy) return;
    if (!overviewDirectory.length) {
      try {
        const data = await fetchProjectsList();
        groups = roomList(data);
        showGroups();
      } catch { /* fallback to current merged directory */ }
    }
    const pool = mergedDirectory().filter(m => m.hostId !== "mobile");
    const chosen = new Set();
    modal("新建群聊", "填写群名称并勾选要拉入本群的会话成员，建群后只包含所选成员，不混入其他无关会话。", "创建群聊", null);

    const field = make("div", null, "dialog-field");
    const nameLabel = make("label", "群聊名称");
    const nameInput = make("input");
    nameInput.type = "text";
    nameInput.placeholder = "例如：课题推进群、论文排版小组";
    nameInput.maxLength = 80;
    const hint = make("small", "已选 0 位成员", "small");
    field.append(nameLabel, nameInput, hint);
    $("people").append(field);

    const updateHint = () => {
      hint.textContent = "已选 " + chosen.size + " 位成员（共发现 " + pool.length + " 位本机会话）";
    };
    updateHint();

    if (!pool.length) {
      $("people").append(make("p", "暂未发现可选会话，可创建空群后再点击「拉人进群」，或先刷新列表。"));
    } else {
      for (const p of pool) {
        const info = hostInfo(p.hostId);
        const row = make("label", null, "person");
        const input = make("input");
        input.type = "checkbox";
        input.onchange = () => {
          if (input.checked) chosen.add(p.id);
          else chosen.delete(p.id);
          updateHint();
        };
        const box = make("div", null, "grow");
        const top = make("div", null, "flex");
        top.append(make("span", info.short, "host-pill " + info.cls), make("strong", label(p)),
          make("span", p.active ? "活跃" : "闲置", p.active ? "badge ok" : "badge"));
        box.append(top, make("div", p.projectName || baseDirName(p.workspaceDir) || info.label, "small"));
        row.append(input, box);
        $("people").append(row);
      }
    }

    $("confirm").onclick = async () => {
      const title = nameInput.value.trim();
      if (!title) {
        hint.textContent = "请先填写群聊名称。";
        nameInput.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer(); showGroups();
      try {
        const created = await request({
          action: "create_group",
          title,
          memberIds: [...chosen],
          requestId: crypto.randomUUID(),
        });
        $("dialog").close();
        const available = await fetchProjectsList();
        groups = roomList(available);
        busy = false;
        showChatView();
        change(created.workspaceDir);
        notify("已创建群聊「" + title + "」，拉入 " + chosen.size + " 位成员。");
      } catch (e) {
        busy = false; composer(); showGroups();
        hint.textContent = "创建失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    nameInput.focus();
  }

  function openRenameGroupDialog() {
    if (!room || !isCustomWs(ws) || busy) return;
    const currentName = groupTitle(room);
    modal("修改群名称", "修改当前自建群聊的显示名称，群内聊天记录和成员保持不变。", "保存群名", null);
    const field = make("div", null, "dialog-field");
    const nameLabel = make("label", "新的群名称");
    const nameInput = make("input");
    nameInput.type = "text";
    nameInput.value = currentName;
    nameInput.maxLength = 80;
    const hint = make("small", "", "small");
    field.append(nameLabel, nameInput, hint);
    $("people").append(field);
    $("confirm").onclick = async () => {
      const title = nameInput.value.trim();
      if (!title) {
        hint.textContent = "群名称不能为空。";
        nameInput.focus();
        return;
      }
      $("confirm").disabled = true;
      busy = true; composer();
      try {
        await request({ action: "rename_group", workspaceDir: ws, title });
        $("dialog").close();
        busy = false;
        await read(false, "已将群名修改为「" + title + "」。", false, true);
      } catch (e) {
        busy = false; composer();
        hint.textContent = "改名失败：" + e.message;
      } finally {
        $("confirm").disabled = false;
      }
    };
    nameInput.focus();
  }

  function openDissolveGroupDialog() {
    if (!room || !isCustomWs(ws) || busy) return;
    const currentName = groupTitle(room);
    const targetWs = ws;
    modal("确认解散群聊", "确定要解散「" + currentName + "」吗？解散后该群将从群列表隐藏，本地历史聊天记录仍会保留。", "确认解散", async () => {
      busy = true; composer(); showGroups();
      try {
        await request({ action: "dissolve_group", workspaceDir: targetWs });
        const available = await fetchProjectsList();
        groups = roomList(available);
        busy = false;
        showChatView();
        change(groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || ""));
        notify("已解散群聊「" + currentName + "」。");
      } catch (e) {
        busy = false; composer(); showGroups();
        notify("解散群聊失败：" + e.message);
      }
    });
  }

  $("members").onclick = () => { closeAllPopovers(); openMembersDialog(); };
  if ($("catchupBtn")) $("catchupBtn").onclick = () => { closeAllPopovers(); void requestThreeLineCatchup(); };
  if ($("createGroupBtn")) $("createGroupBtn").onclick = () => { closeAllPopovers(); void openCreateGroupDialog(); };
  if ($("topCreateGroupBtn")) $("topCreateGroupBtn").onclick = () => { closeAllPopovers(); void openCreateGroupDialog(); };
  if ($("renameGroupBtn")) $("renameGroupBtn").onclick = () => { closeAllPopovers(); openRenameGroupDialog(); };
  if ($("dissolveGroupBtn")) $("dissolveGroupBtn").onclick = () => { closeAllPopovers(); openDissolveGroupDialog(); };
  $("pick").onmousedown = e => {
    e?.preventDefault?.();
    e?.stopPropagation?.();
    cancelMentionBlurClose();
  };
  $("pick").onclick = e => {
    e?.stopPropagation?.();
    cancelMentionBlurClose();
    closeAllPopovers();
    if (!room || busy) return;
    const pool = targetable();
    if (!pool.length) return;
    const box = $("text");
    if ($("mentionPopup")) {
      // If the popup is already open right at an empty "@", clicking @ again toggles it closed cleanly
      // and removes the orphan "@" that #pick itself inserted so it doesn't activate broadcast send.
      if (mentionState.open && mentionState.query === "") {
        closeMentionPopup();
        if (pickInsertedSpan) {
          const { start: insStart, length: insLen } = pickInsertedSpan;
          const curVal = box.value || "";
          const seg = curVal.slice(insStart, insStart + insLen);
          if (seg === "@" || seg === " @") {
            box.value = curVal.slice(0, insStart) + curVal.slice(insStart + insLen);
            try { box.setSelectionRange(insStart, insStart); } catch { /* ignore */ }
            autoGrowTextarea();
            syncCurrentDraftSnapshot();
            composer();
          }
          pickInsertedSpan = null;
        }
        box.focus();
        return;
      }
      const val = box.value || "";
      const hasFocusedCaret = document.activeElement === box && Number.isFinite(box.selectionStart);
      const start = hasFocusedCaret ? box.selectionStart : val.length;
      const end = hasFocusedCaret && Number.isFinite(box.selectionEnd) ? box.selectionEnd : start;
      const before = val.slice(0, start);
      const alreadyAtTrigger = /(?:^|[\s，。！？、；：（）()\[\]【】])@[^\s@]{0,32}$/.test(before);
      if (!alreadyAtTrigger) {
        const prefix = start > 0 && !/\s$/.test(before) ? " " : "";
        const insert = prefix + "@";
        box.value = before + insert + val.slice(end);
        pickInsertedSpan = { start, length: insert.length };
        const pos = start + insert.length;
        try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
      } else {
        pickInsertedSpan = null;
      }
      box.focus();
      updateMentionPopupFromCaret();
      syncCurrentDraftSnapshot();
      composer();
    } else {
      choose(false);
    }
  };
  $("invite").onclick = () => { closeAllPopovers(); choose(true); };
  $("cancel").onclick = () => $("dialog").close();

  /* ===== API Observer Room Invite Dialog ===== */
  let apiObsDlgMode = "pick"; // pick | create
  let apiObsDlgProfiles = [];
  let apiObsDlgBusy = false;

  function redactApiSecret(raw) {
    return String(raw == null ? "" : raw).replace(/\bsk-[A-Za-z0-9_-]{8,}\b/g, "sk-***");
  }

  function setApiObsDlgStatus(text, tone = "") {
    const el = $("apiObsDlgStatus");
    if (!el) return;
    const msg = text ? redactApiSecret(typeof humanizeUiError === "function" ? humanizeUiError(text) : text) : "";
    el.textContent = msg;
    el.hidden = !msg;
    el.className = "api-obs-dlg-status" + (tone === "ok" ? " is-ok" : tone === "err" ? " is-err" : "");
  }

  function defaultProjectDirForApiObs() {
    if (ws && ws !== "@all" && !isCustomWs(ws)) return ws;
    const firstProj = (groups || []).find(g => g && g.workspaceDir && g.workspaceDir !== "@all" && !isCustomGroup(g));
    return firstProj ? firstProj.workspaceDir : "";
  }

  function syncApiObsDlgMode(mode) {
    apiObsDlgMode = mode === "create" ? "create" : "pick";
    const isCreate = apiObsDlgMode === "create";
    if ($("apiObsDlgPickSection")) $("apiObsDlgPickSection").hidden = isCreate;
    if ($("apiObsDlgCreateSection")) $("apiObsDlgCreateSection").hidden = !isCreate;
    if ($("apiObsDlgSwitchNew")) $("apiObsDlgSwitchNew").hidden = isCreate;
    if ($("apiObsDlgSwitchPick")) $("apiObsDlgSwitchPick").hidden = !isCreate || apiObsDlgProfiles.length === 0;
    if ($("apiObsDlgSubmit")) {
      $("apiObsDlgSubmit").textContent = apiObsDlgBusy
        ? "正在拉入本群…"
        : (isCreate ? "保存并拉入本群" : "拉入本群");
      $("apiObsDlgSubmit").disabled = apiObsDlgBusy;
    }
  }

  function populateApiObsDlgWorkspaceOptions() {
    const listEl = $("apiObsDlgWsList");
    if (!listEl) return;
    listEl.replaceChildren();
    const seen = new Set();
    for (const g of groups || []) {
      if (!g || !g.workspaceDir || g.workspaceDir === "@all" || isCustomGroup(g)) continue;
      const dir = String(g.workspaceDir).trim();
      if (!dir || seen.has(dir.toLowerCase())) continue;
      seen.add(dir.toLowerCase());
      const opt = document.createElement("option");
      opt.value = dir;
      listEl.append(opt);
    }
  }

  async function openApiObserverDialog() {
    const dlg = $("apiObserverDialog");
    if (!dlg || !room || !ws || ws === "@all") return;
    closeAllPopovers();
    apiObsDlgBusy = false;
    apiObsDlgProfiles = [];
    populateApiObsDlgWorkspaceOptions();
    const defWs = defaultProjectDirForApiObs();
    if ($("apiObsDlgWs")) $("apiObsDlgWs").value = defWs;
    if ($("apiObsDlgNewWs")) $("apiObsDlgNewWs").value = defWs;
    if ($("apiObsDlgTitle")) $("apiObsDlgTitle").value = "";
    if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
    setApiObsDlgStatus("正在读取已保存的 API 观察员配置…");
    if ($("apiObsDlgPickSection")) $("apiObsDlgPickSection").hidden = true;
    if ($("apiObsDlgCreateSection")) $("apiObsDlgCreateSection").hidden = true;
    if ($("apiObsDlgSubmit")) $("apiObsDlgSubmit").disabled = true;
    if (!dlg.open) dlg.showModal();
    notifyParentDraftDirty();
    try {
      const res = await fetch("/api/workbench-v2/api-observers");
      const data = await res.json().catch(() => ({}));
      if (!res.ok || data.ok === false) {
        throw Error(data.error || "暂时无法读取观察员配置");
      }
      apiObsDlgProfiles = Array.isArray(data.profiles) ? data.profiles.filter(Boolean) : [];
      const sel = $("apiObsDlgProfile");
      if (sel) {
        sel.replaceChildren();
        for (const p of apiObsDlgProfiles) {
          const hint = p.apiKeyHint ? (" · " + p.apiKeyHint) : "";
          const perm = p.sandbox === "workspace-write" ? "可改文件" : "只读";
          sel.add(new Option((p.name || "API 观察员") + "（" + (p.model || "gpt-5.4-mini") + " · " + perm + hint + "）", p.id));
        }
      }
      if (data.codexAvailable === false) {
        setApiObsDlgStatus("未检测到本机 Codex 引擎，拉起观察员前请先确认本机已安装 Codex。", "err");
      } else if (apiObsDlgProfiles.length > 0) {
        setApiObsDlgStatus("本机引擎已就绪，选择一个已保存配置即可拉入当前群聊。", "ok");
      } else {
        setApiObsDlgStatus("尚未保存密钥配置，直接在下方填写即可一键保存并拉入本群。");
      }
      syncApiObsDlgMode(apiObsDlgProfiles.length > 0 ? "pick" : "create");
    } catch (e) {
      setApiObsDlgStatus(humanizeNetworkError(e, "读取观察员配置失败，可直接填写后重试。"), "err");
      syncApiObsDlgMode("create");
    }
  }

  async function submitApiObserverDialog() {
    if (apiObsDlgBusy || !ws || ws === "@all") return;
    const dlg = $("apiObserverDialog");
    apiObsDlgBusy = true;
    syncApiObsDlgMode(apiObsDlgMode);
    try {
      let profileId = "";
      let targetWs = "";
      let customTitle = "";
      if (apiObsDlgMode === "create") {
        const name = String($("apiObsDlgNewName")?.value || "").trim() || "GPT API 观察员";
        const apiKey = String($("apiObsDlgNewKey")?.value || "").trim();
        const baseUrl = String($("apiObsDlgNewBaseUrl")?.value || "").trim();
        const model = String($("apiObsDlgNewModel")?.value || "").trim() || "gpt-5.4-mini";
        const sandbox = String($("apiObsDlgNewSandbox")?.value || "read-only");
        targetWs = String($("apiObsDlgNewWs")?.value || "").trim() || defaultProjectDirForApiObs();
        if (!apiKey) {
          setApiObsDlgStatus("请先填写接口密钥。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("create");
          return;
        }
        if (!targetWs) {
          setApiObsDlgStatus("请填写观察员要读取的项目目录。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("create");
          return;
        }
        setApiObsDlgStatus("正在保存配置…");
        const saveRes = await fetch("/api/workbench-v2/api-observers/profiles", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name, apiKey, baseUrl: baseUrl || undefined, model, sandbox }),
        });
        const saveData = await saveRes.json().catch(() => ({}));
        if (!saveRes.ok || saveData.ok === false || !saveData.profile?.id) {
          throw Error(saveData.error || "保存观察员配置失败");
        }
        if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
        profileId = saveData.profile.id;
        customTitle = name;
      } else {
        profileId = String($("apiObsDlgProfile")?.value || "").trim();
        targetWs = String($("apiObsDlgWs")?.value || "").trim() || defaultProjectDirForApiObs();
        customTitle = String($("apiObsDlgTitle")?.value || "").trim();
        if (!profileId) {
          setApiObsDlgStatus("请先选择一个已保存的配置。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("pick");
          return;
        }
        if (!targetWs) {
          setApiObsDlgStatus("请填写观察员要读取的项目目录。", "err");
          apiObsDlgBusy = false;
          syncApiObsDlgMode("pick");
          return;
        }
      }
      setApiObsDlgStatus("正在启动本机观察员并加入本群…");
      const launchRes = await fetch("/api/workbench-v2/api-observers/launch", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          profileId,
          workspaceDir: targetWs,
          roomId: ws,
          title: customTitle || undefined,
        }),
      });
      const launchData = await launchRes.json().catch(() => ({}));
      if (!launchRes.ok || launchData.ok === false) {
        throw Error(launchData.error || "启动观察员失败");
      }
      if (dlg?.open) dlg.close();
      await read(false, "", false, true);
      notify("API 观察员已入群，直接 @ 它即可看代码并回复");
    } catch (e) {
      setApiObsDlgStatus(humanizeNetworkError(e, "拉入观察员未完成，请检查密钥与本机引擎后重试。"), "err");
    } finally {
      apiObsDlgBusy = false;
      syncApiObsDlgMode(apiObsDlgMode);
    }
  }

  if ($("inviteApiObserverBtn")) $("inviteApiObserverBtn").onclick = () => { void openApiObserverDialog(); };
  if ($("apiObsDlgClose")) $("apiObsDlgClose").onclick = () => { $("apiObserverDialog")?.close(); };
  if ($("apiObsDlgCancel")) $("apiObsDlgCancel").onclick = () => { $("apiObserverDialog")?.close(); };
  if ($("apiObsDlgSwitchNew")) $("apiObsDlgSwitchNew").onclick = () => { syncApiObsDlgMode("create"); };
  if ($("apiObsDlgSwitchPick")) $("apiObsDlgSwitchPick").onclick = () => { syncApiObsDlgMode("pick"); };
  if ($("apiObsDlgSubmit")) $("apiObsDlgSubmit").onclick = () => { void submitApiObserverDialog(); };
  if ($("apiObserverDialog")) {
    $("apiObserverDialog").onclose = () => {
      if ($("apiObsDlgNewKey")) $("apiObsDlgNewKey").value = "";
      notifyParentDraftDirty();
    };
  }
  if ($("replyModeToggle")) {
    $("replyModeToggle").onclick = () => {
      if (!reply || busy) return;
      replySilent = !replySilent;
      if (replySilent) {
        manualTargets = [];
        boundMentions = [];
        textBoundMentionIds.clear();
        autoInsertedMentionTags.clear();
        targets = [];
        selectedRefs = undefined;
      }
      syncCurrentDraftSnapshot();
      composer();
    };
  }
  $("cancelReply").onclick = () => {
    reply = null;
    replySilent = false;
    syncCurrentDraftSnapshot();
    composer();
    notifyRemoteDraftMetaChange();
  };
  $("earlier").onclick = () => read(true);
  if ($("newMessagesPill")) {
    $("newMessagesPill").onclick = () => {
      autoFollowBottom = true;
      clearNewMessagesPill();
      scrollFeedToBottom($("feed"));
    };
  }
  if ($("feed")) {
    $("feed").addEventListener?.("wheel", ev => {
      if (Number(ev?.deltaY) < 0) autoFollowBottom = false;
    }, { passive: true });
    $("feed").addEventListener?.("touchmove", () => {
      const feed = $("feed");
      if (feed && !isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD)) autoFollowBottom = false;
    }, { passive: true });
    $("feed").addEventListener?.("scroll", () => {
      closeAvatarContextMenu();
      const feed = $("feed");
      if (!feed) return;
      if (Date.now() < programmaticScrollUntil) {
        lastFeedScrollTop = feed.scrollTop;
        return;
      }
      if (feed.scrollTop < lastFeedScrollTop - 1) {
        autoFollowBottom = false;
      } else if (isFeedAtBottom(feed, FEED_BOTTOM_THRESHOLD)) {
        autoFollowBottom = true;
        if (unreadNewMsgCount > 0) clearNewMessagesPill();
      } else {
        autoFollowBottom = false;
      }
      lastFeedScrollTop = feed.scrollTop;
    }, { passive: true });
  }
  $("refresh").onclick = () => {
    closeAllPopovers();
    void loadMobileDevices();
    void loadCodexBackgroundReceive();
    if (ws) void read(false, "", false, true);
    else void initialize();
  };
  $("retryDirectory").onclick = () => read(false, "", false, true);

  // Live SSE event stream: reuse parent single SSE when same-origin embedded; standalone tab opens its own EventSource.
  let sseSource = null, sseTimer = null, sseDirty = false, sseDirtyProjects = false;
  let parentHeartbeatTimer = null, parentPongTimeout = null, lastParentSseAt = 0;

  function isSameOriginEmbedded() {
    if (!isEmbedded || !window.parent || window.parent === window) return false;
    try {
      const parentOrigin = window.parent.location?.origin;
      if (parentOrigin === undefined) return true;
      return Boolean(url.origin && url.origin !== "null" && parentOrigin === url.origin);
    } catch {
      return false;
    }
  }

  function getLastReloadedBuildId() {
    try { return String(window.sessionStorage?.getItem(HOT_RELOADED_BUILD_KEY) || "").trim(); } catch { return ""; }
  }
  function shouldDeferHotReload() {
    return Boolean(
      busy
      || getRoomUploadingCount(ws) > 0
      || isImeComposing
      || $("dialog")?.open
      || $("attachmentViewerDialog")?.open
      || $("thoughtPanel")?.open
      || $("reportPanel")?.open
    );
  }
  function executeAutoHotReload(buildId) {
    const cleanBuild = String(buildId || "").trim();
    if (cleanBuild && (cleanBuild === hotReloadTriggeredBuildId || cleanBuild === getLastReloadedBuildId())) {
      return;
    }
    if (cleanBuild) hotReloadTriggeredBuildId = cleanBuild;
    pendingHotReloadBuildId = "";
    if (hotReloadTimer) { clearTimeout(hotReloadTimer); hotReloadTimer = null; }
    try { syncCurrentDraftSnapshot(false); } catch { /* ignore */ }
    try { if (remoteDraftSync) void remoteDraftSync.flushDirty(); } catch { /* ignore */ }
    try {
      const feed = $("feed");
      const anchor = feed ? captureReadAnchor(feed) : null;
      const restore = {
        ws,
        at: Date.now(),
        autoFollowBottom: Boolean(autoFollowBottom),
        scrollTop: feed ? (Number(feed.scrollTop) || 0) : 0,
        anchor: anchor ? { msgId: anchor.msgId, kind: anchor.kind, top: anchor.top } : null,
        anonymousMode: Boolean(anonymousMode),
        defaultSendMode,
      };
      window.sessionStorage?.setItem(HOT_RESTORE_KEY, JSON.stringify(restore));
      if (cleanBuild) window.sessionStorage?.setItem(HOT_RELOADED_BUILD_KEY, cleanBuild);
    } catch { /* sessionStorage optional */ }
    try {
      if (typeof location !== "undefined" && typeof location.reload === "function") {
        location.reload();
      }
    } catch { /* ignore */ }
  }
  function scheduleAutoHotReload(payload) {
    const nextBuildId = String(payload?.uiBuildId || payload?.buildId || "").trim();
    const pageBuildId = String(document.documentElement?.getAttribute?.("data-ui-build") || "").trim();
    if (nextBuildId && (nextBuildId === pageBuildId || nextBuildId === getLastReloadedBuildId() || nextBuildId === hotReloadTriggeredBuildId)) {
      return;
    }
    const effectiveBuildId = nextBuildId || String(payload?.at || "hot-update");
    pendingHotReloadBuildId = effectiveBuildId;
    if (shouldDeferHotReload()) return;
    if (hotReloadTimer) clearTimeout(hotReloadTimer);
    hotReloadTimer = setTimeout(() => {
      hotReloadTimer = null;
      if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
      executeAutoHotReload(pendingHotReloadBuildId);
    }, 250);
  }
  function flushPendingHotReload() {
    if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
    if (hotReloadTimer) clearTimeout(hotReloadTimer);
    hotReloadTimer = setTimeout(() => {
      hotReloadTimer = null;
      if (!pendingHotReloadBuildId || shouldDeferHotReload()) return;
      executeAutoHotReload(pendingHotReloadBuildId);
    }, 120);
  }
  function showRoomUiUpdateBanner() {
    const btn = $("roomUiUpdateBtn");
    if (btn) btn.hidden = false;
  }
  if ($("roomUiUpdateBtn")) {
    $("roomUiUpdateBtn").onclick = () => {
      executeAutoHotReload(pendingHotReloadBuildId || ("manual-" + Date.now()));
    };
  }

  function scheduleLiveSync(refreshProjects = false) {
    sseDirty = true;
    if (refreshProjects) sseDirtyProjects = true;
    if (sseTimer) return;
    sseTimer = setTimeout(() => {
      sseTimer = null;
      if (!sseDirty) return;
      if (!ws || busy || pending || $("dialog").open || $("attachmentViewerDialog")?.open || $("reportPanel")?.open || $("thoughtPanel")?.open) return;
      const needProjects = sseDirtyProjects;
      sseDirty = false;
      sseDirtyProjects = false;
      void read(false, "", true, needProjects);
    }, 180);
  }
  function flushDeferredLiveSync() {
    if (sseDirty && ws && !busy && !pending && !$("dialog").open && !$("attachmentViewerDialog")?.open && !$("reportPanel")?.open && !$("thoughtPanel")?.open) {
      scheduleLiveSync(sseDirtyProjects);
    }
  }
  if ($("dialog")) $("dialog").addEventListener?.("close", () => { flushDeferredLiveSync(); flushPendingHotReload(); });
  window.addEventListener?.("thought-panel-change", () => {
    notifyParentDraftDirty();
    if (!$("thoughtPanel")?.open) { flushDeferredLiveSync(); flushPendingHotReload(); }
  });
  if ($("thoughtPanel")?.open) notifyParentDraftDirty();
  if ($("reportPanel")) {
    $("reportPanel").addEventListener?.("close", () => {
      notifyParentDraftDirty();
      flushDeferredLiveSync();
      flushPendingHotReload();
    });
  }

  function signalThought(detail) {
    if (typeof CustomEvent === "function") window.dispatchEvent?.(new CustomEvent("thought-updated", {detail}));
  }
  function handleRoomSseEvent(eventName, payload) {
    if (!eventName) return;
    lastParentSseAt = Date.now();
    if (parentPongTimeout) { clearTimeout(parentPongTimeout); parentPongTimeout = null; }
    if (eventName === "thought.updated") {
      signalThought({topicId:payload?.topicId || payload?.data?.topicId});
      return;
    }
    if (eventName === "draft.updated") {
      noteRemoteDraftState(payload?.scopeKey || payload?.workspaceDir, payload);
      if (remoteDraftSync) remoteDraftSync.handleSseEvent(payload);
      return;
    }
    if (eventName === "sse.open" || eventName === "sse.status" || eventName === "sse.pong") {
      const isConnected = payload?.connected !== false;
      signalThought({connected:isConnected, reconnect:!!payload?.reconnect || !!payload?.visible});
      if ($("refresh")) $("refresh").textContent = !isConnected ? "重连中…" : "实时同步";
      if (!isConnected) {
        sseWasDisconnected = true;
      } else {
        clearConnectionErrorNotice();
        if (payload?.reconnect || sseWasDisconnected) {
          sseWasDisconnected = false;
          if (remoteDraftSync) void remoteDraftSync.handleReconnect();
        }
      }
      if (payload && payload.reconnect) scheduleLiveSync(true);
      return;
    }
    if (eventName === "sse.error") {
      sseWasDisconnected = true;
      signalThought({connected:false});
      if ($("refresh")) $("refresh").textContent = "重连中…";
      return;
    }
    if (eventName === "room.updated" || eventName === "room.needs_human" ||
        eventName === "session.message_sent" || eventName === "session.message_queued" ||
        eventName === "session.message_injected" || eventName === "session.delivery_acked") {
      scheduleLiveSync(true);
      return;
    }
    if (eventName === "shell.updated") {
      void loadCodexBackgroundReceive();
      scheduleLiveSync(true);
      return;
    }
    if (eventName === "state.changed") {
      scheduleLiveSync(false);
      return;
    }
    if (eventName === "ui.updated" || eventName === "ui.hot_changed") {
      const targets = payload && Array.isArray(payload.targets) ? payload.targets : null;
      if (!targets || !targets.length || targets.includes("rooms") || targets.includes("all")) {
        scheduleAutoHotReload(payload);
      }
    }
  }

  function pingParentSse() {
    if (!isSameOriginEmbedded()) return;
    try {
      window.parent.postMessage({ type: "exo:sse.ping" }, url.origin || "*");
      if (parentPongTimeout) clearTimeout(parentPongTimeout);
      parentPongTimeout = setTimeout(() => {
        parentPongTimeout = null;
        signalThought({connected:false});
        if (!document.hidden && ws && !busy && !pending && !$("dialog").open && !$("reportPanel")?.open) {
          scheduleLiveSync(false);
        }
      }, 5000);
    } catch { /* ignore */ }
  }

  function scheduleParentHeartbeat() {
    if (!isSameOriginEmbedded() || parentHeartbeatTimer || typeof setTimeout !== "function") return;
    parentHeartbeatTimer = setTimeout(() => {
      parentHeartbeatTimer = null;
      if (!document.hidden && Date.now() - lastParentSseAt >= 45000) {
        pingParentSse();
      }
      scheduleParentHeartbeat();
    }, 45000);
  }

  function connectRoomSse() {
    if (isSameOriginEmbedded()) {
      if ($("refresh")) $("refresh").textContent = "实时同步";
      lastParentSseAt = Date.now();
      scheduleParentHeartbeat();
      return;
    }
    if (typeof EventSource !== "function" || sseSource) return;
    try {
      const es = new EventSource("/api/workbench-v2/events");
      sseSource = es;
      let openedOnce = false;
      es.onopen = () => {
        handleRoomSseEvent("sse.open", { connected: true, reconnect: openedOnce });
        openedOnce = true;
      };
      es.onerror = () => {
        handleRoomSseEvent("sse.error", { connected: false });
      };
      const bindSse = (name) => es.addEventListener(name, ev => {
        let parsed = null;
        try { parsed = ev?.data ? JSON.parse(ev.data) : null; } catch { parsed = null; }
        handleRoomSseEvent(name, parsed);
      });
      for (const evName of [
        "thought.updated", "draft.updated", "room.updated", "room.needs_human", "session.message_sent", "session.message_queued",
        "session.message_injected", "session.delivery_acked", "shell.updated", "state.changed", "ui.updated", "ui.hot_changed",
      ]) bindSse(evName);
    } catch { /* EventSource optional */ }
  }

  // Event-driven sync when returning to tab (no polling timers)
  document.addEventListener("visibilitychange", () => {
    const feed = $("feed");
    if (!document.hidden && $("thoughtPanel")?.open) signalThought({});
    if (!document.hidden && isSameOriginEmbedded() && Date.now() - lastParentSseAt > 15000) {
      pingParentSse();
    }
    if (!document.hidden && !directTarget && room && !pending && !busy && Date.now() - lastSyncAt > 15000 &&
        messages.length === room.messages?.length && !$("dialog").open && !$("attachmentViewerDialog")?.open && !$("reportPanel").open &&
        !feed.querySelector("details[open]") && !getSelection()?.toString() &&
        !($("text").value || reply || targets.length) && feed.scrollHeight - feed.clientHeight - feed.scrollTop < 40) {
      void read(false, "", true, false);
    }
  });

  function selectRoomFromHost(targetDir) {
    const raw = String(targetDir || "").trim();
    if (!raw) return;
    if (!initialized) {
      pendingRoomSelect = raw;
      return;
    }
    showChatView();
    const matched = groups.find(g => g.workspaceDir === raw || (raw !== "@all" && g.workspaceDir.toLowerCase() === raw.toLowerCase()));
    if (matched) {
      change(matched.workspaceDir);
      return;
    }
    pendingRoomSelect = raw;
    void (async () => {
      try {
        const data = await fetchProjectsList();
        groups = roomList(data);
        showGroups();
        const want = pendingRoomSelect;
        pendingRoomSelect = "";
        const found = want && groups.find(g => g.workspaceDir === want || (want !== "@all" && g.workspaceDir.toLowerCase() === want.toLowerCase()));
        if (found) change(found.workspaceDir);
      } catch { /* keep current room on refresh failure */ }
    })();
  }

  if (typeof window.addEventListener === "function") {
    window.addEventListener("message", ev => {
      if (ev.origin && url.origin && ev.origin !== url.origin) return;
      const msg = ev.data;
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "exo:theme" && (msg.theme === "light" || msg.theme === "dark")) {
        applyTheme(msg.theme);
      } else if (msg.type === "exo:openThought" && isSameOriginEmbedded() && ev.source === window.parent &&
                 ev.origin === url.origin && typeof msg.topicId === "string" && msg.topicId.trim()) {
        window.openThoughtTopic?.(msg.topicId.trim());
      } else if (msg.type === "exo:selectRoom") {
        if ($("thoughtPanel")?.open && ev.source === window.parent && isSameOriginEmbedded()) $("thoughtPanel").close();
        selectRoomFromHost(msg.workspaceDir || "@all");
      } else if (msg.type === "exo:sse" && typeof msg.event === "string") {
        handleRoomSseEvent(msg.event, msg.data);
      }
    });
  }

  async function initialize() {
    const seq = ++era;
    pending = true; pendingBlocking = true; composer();
    try {
      const data = await fetchProjectsList();
      if (seq !== era) return;
      groups = roomList(data);
      initialized = true;
      const queuedTarget = pendingRoomSelect;
      pendingRoomSelect = "";
      const first = url.searchParams.getAll("workspaceDir");
      if (queuedTarget) {
        const matched = groups.find(g => g.workspaceDir === queuedTarget || (queuedTarget !== "@all" && g.workspaceDir.toLowerCase() === queuedTarget.toLowerCase()));
        change(matched ? matched.workspaceDir : (groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || "")));
      } else if (first.length === 1) {
        change(first[0]);
        if (!ws) notify("入口中的项目不在当前列表中，请从左侧重新选择。");
      } else if (first.length > 1) {
        change("");
        notify("入口包含多个项目参数，请从左侧明确选择一个群聊。");
      } else {
        change(groups.some(g => g.workspaceDir === "@all") ? "@all" : (groups[0]?.workspaceDir || ""));
      }
      void loadMobileDevices();
      void loadCodexBackgroundReceive();
    } catch (e) {
      if (seq === era) {
        if (e?.isConnectionLost || isTransientNetworkError(e)) showConnectionLostNotice();
        else notify("读取群聊列表失败：" + humanizeNetworkError(e, "请点击重新连接。"), {
          actionLabel: "重新连接",
          onAction: reconnectToHub,
          isConnectionError: true,
        });
      }
    } finally {
      if (seq === era) { pending = false; pendingBlocking = false; composer(); flushDeferredLiveSync(); }
    }
  }

  // Eliminate redundant second confirmation step on 「一起想想」 follow-up questions so follow-ups dispatch directly.
  let thoughtAutoDispatchObserver = null;
  (function setupDirectThoughtFollowUp() {
    const planEl = $("thPlan");
    if (!planEl || typeof MutationObserver !== "function") return;
    const tryAutoConfirmFollowUp = () => {
      if (planEl.hidden) {
        planEl.removeAttribute?.("data-auto-dispatch");
        return;
      }
      const heading = planEl.querySelector?.("strong");
      if (!heading || heading.textContent !== "请原回答者补看") {
        planEl.removeAttribute?.("data-auto-dispatch");
        return;
      }
      const confirmBtn = Array.from(planEl.querySelectorAll?.("button.cta") || [])
        .find(b => b && b.textContent === "确认发送" && !b.disabled);
      if (!confirmBtn || confirmBtn.dataset?.autoConfirmed === "1") return;
      confirmBtn.dataset.autoConfirmed = "1";
      planEl.setAttribute?.("data-auto-dispatch", "1");
      setTimeout(() => {
        if (confirmBtn.isConnected && !confirmBtn.disabled) confirmBtn.click();
      }, 0);
    };
    thoughtAutoDispatchObserver = new MutationObserver(tryAutoConfirmFollowUp);
    thoughtAutoDispatchObserver.observe(planEl, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden"] });
  })();

  initialize();
  connectRoomSse();
  window.addEventListener?.("beforeunload", () => {
    try { thoughtAutoDispatchObserver?.disconnect?.(); thoughtAutoDispatchObserver = null; } catch { /* ignore */ }
    try { activeDraftBinding?.dispose?.(); activeDraftBinding = null; } catch { /* ignore */ }
    try { readAbortController?.abort(); } catch { /* ignore */ }
    if (sseSource) { try { sseSource.close(); } catch { /* ignore */ } sseSource = null; }
    if (sseTimer && typeof clearTimeout === "function") clearTimeout(sseTimer);
    if (postSendRetryTimer && typeof clearTimeout === "function") clearTimeout(postSendRetryTimer);
    if (hotReloadTimer && typeof clearTimeout === "function") clearTimeout(hotReloadTimer);
    if (parentPongTimeout && typeof clearTimeout === "function") clearTimeout(parentPongTimeout);
    if (parentHeartbeatTimer && typeof clearTimeout === "function") clearTimeout(parentHeartbeatTimer);
    if (liveClockTimer && typeof clearTimeout === "function") clearTimeout(liveClockTimer);
  });
}
