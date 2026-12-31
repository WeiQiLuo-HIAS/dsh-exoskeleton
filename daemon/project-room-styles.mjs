/**
 * Stylesheet for local same-origin project room & member direct view (`daemon/project-room-styles.mjs`).
 *
 * Composes shared Exoskeleton design tokens, project room layout/theme rules,
 * and independent mobile report panel styles. Zero external resources.
 */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { reportStyles } from "./mobile-report-panel.mjs";

export function renderProjectRoomStyles() {
  return `${renderCockpitTokenStyles()}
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
    --exo-bg-canvas:#121311;--exo-bg-surface:#1E201D;--exo-bg-subtle:#252824;--exo-bg-shell:#171916;
    --exo-ink-primary:#F1EFEA;--exo-ink-secondary:#C0BDB5;--exo-ink-tertiary:#9E9B92;
    --exo-border-hairline:rgba(240,239,234,.11);--exo-border-strong:rgba(240,239,234,.22);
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
  --bg:var(--exo-bg-canvas,#121311);
  --paper:var(--exo-bg-surface,#1E201D);
  --soft:var(--exo-bg-subtle,#252824);
  --side:var(--exo-bg-shell,#171916);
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
.room-sync-strip{display:flex;align-items:center;justify-content:center;gap:8px;padding:4px 14px;font-size:12px;line-height:1.4;flex-shrink:0;border-bottom:1px solid var(--line);background:var(--soft);color:var(--muted)}
.room-sync-strip.is-syncing{background:var(--pale);color:var(--main);border-bottom-color:var(--line)}
.room-sync-strip.is-warn{background:var(--warm);color:var(--warn);border-bottom-color:var(--line-strong)}
.room-sync-dot{width:6px;height:6px;border-radius:50%;flex-shrink:0;background:var(--main)}
.room-sync-dot.is-syncing{background:var(--main);animation:livePulse 1.6s ease-in-out infinite}
.room-sync-dot.is-warn{background:var(--warn)}
.room-sync-text{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.room-sync-retry{padding:1px 9px;font-size:11.5px;border-radius:999px;background:var(--paper);color:var(--main);border:1px solid var(--line-strong);font-weight:600;white-space:nowrap;flex-shrink:0}
.room-sync-retry:hover:not(:disabled){background:var(--main);color:var(--btn);border-color:var(--main)}
.empty-error-box{display:grid;gap:10px;justify-items:center;max-width:420px;margin:0 auto}
.empty-error-title{color:var(--muted);font-size:13.5px;line-height:1.6}
.empty-error-btn{padding:5px 14px;font-size:13px;border-radius:9px}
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
dialog#apiObserverDialog{width:min(660px,95vw);max-height:min(88dvh,740px);padding:16px 20px 14px;overflow-y:auto}
dialog#apiObserverDialog p.small{margin:6px 0}
dialog#apiObserverDialog .dialog-field{margin:6px 0}
dialog#apiObserverDialog .dialog-field input[type=password],
dialog#apiObserverDialog .dialog-field input[type=text],
dialog#apiObserverDialog .dialog-field select{width:100%;min-width:0;padding:6px 10px;font-size:13.5px}
dialog#apiObserverDialog .dialog-field select{padding-right:26px;text-overflow:ellipsis}
.api-obs-dlg-status{margin:6px 0;padding:6px 10px;border-radius:8px;font-size:12.5px;background:var(--soft);color:var(--muted);border:1px solid var(--line)}
.api-obs-dlg-status.is-ok{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.api-obs-dlg-status.is-err{background:var(--warm);color:var(--warn);border-color:var(--warn)}
.api-obs-dlg-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 12px}
.api-obs-dlg-grid .dialog-field{margin:0}
.api-obs-dlg-grid .dialog-field:has(#apiObsDlgNewWireApi){grid-column:1/-1}
.api-obs-dlg-grid .api-obs-dlg-full{grid-column:1/-1}
.api-obs-dlg-foot{position:sticky;bottom:-14px;margin-top:10px;padding:10px 0 4px;background:var(--paper);border-top:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;z-index:2}
.api-obs-dlg-foot .primary{margin-top:0}
.api-obs-presets{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.api-obs-preset-btn{padding:4px 10px;border-radius:999px;font-size:12px;border:1px solid var(--line);background:var(--soft);color:var(--ink);cursor:pointer}
.api-obs-preset-btn:hover{border-color:var(--line-strong);background:var(--paper)}
.api-obs-preset-btn.is-active{background:var(--pale);border-color:var(--main);color:var(--main);font-weight:600}
.api-obs-pick-list{display:grid;gap:6px;max-height:190px;overflow-y:auto;margin-top:4px}
.api-obs-pick-row{display:flex;align-items:center;gap:9px;padding:8px 10px;border-radius:9px;border:1px solid var(--line);background:var(--soft);cursor:pointer}
.api-obs-pick-row:hover{border-color:var(--line-strong);background:var(--paper)}
.api-obs-pick-row input[type=checkbox]{width:16px;height:16px;flex-shrink:0}
.api-obs-pick-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}
.api-obs-pick-title{font-size:13px;font-weight:600;color:var(--ink)}
.api-obs-pick-sub{font-size:11.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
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
${reportStyles}`;
}
