/** Local, same-origin project room & member direct view for the owner. No external resources. */
import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { reportMarkup, reportStyles, mobileReportClient } from "./mobile-report-panel.mjs";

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
.host-dsh .host-dot{background:var(--host-dsh)}
.host-mobile .host-dot{background:var(--host-mobile)}
.member-btn{width:100%;border:1px solid transparent;background:transparent;border-radius:10px;padding:7px 9px;text-align:left;display:grid;grid-template-columns:30px minmax(0,1fr);gap:9px;align-items:center}
.member-btn:hover:not(:disabled){background:var(--soft);border-color:var(--line);color:var(--ink)}
.member-btn[aria-current="true"]{background:var(--pale);border-color:var(--line-strong);color:var(--main)}
.m-avatar{width:30px;height:30px;border-radius:9px;display:grid;place-items:center;font-weight:700;font-size:12px;flex-shrink:0;position:relative;background:var(--soft);color:var(--ink)}
.m-avatar.host-ag{background:var(--host-ag-bg);color:var(--host-ag)}
.m-avatar.host-codex{background:var(--host-codex-bg);color:var(--host-codex)}
.m-avatar.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.m-avatar.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.status-dot{width:8px;height:8px;border-radius:50%;position:absolute;right:-2px;bottom:-2px;border:1.5px solid var(--paper);background:var(--line-strong)}
.status-dot.on{background:var(--main)}
.side-foot{padding:8px 12px;border-top:1px solid var(--line);font-size:12px;color:var(--muted);flex-shrink:0}

/* Right stage: Chat view & Direct view */
.stage{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden;background:var(--bg)}
.chat,.direct{display:flex;flex-direction:column;height:100%;min-height:0;overflow:hidden}
.heading{position:relative;z-index:2;border-bottom:1px solid var(--line);padding:11px 18px;background:var(--paper);flex-shrink:0;row-gap:8px}
.heading>.grow{min-width:180px}
.heading-title{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap}
.heading #summary{display:block;line-height:1.45;margin-top:2px;word-break:break-word}
.invite-btn{border-color:var(--line-strong);color:var(--main);background:var(--pale);font-weight:600}
.invite-btn:hover:not(:disabled){background:var(--main);color:var(--btn)}
#notice{font-size:13.5px;padding:9px 20px;color:var(--warn);background:var(--warm);border-bottom:1px solid var(--line);flex-shrink:0}
#notice:empty{display:none}
.catchup-bar{padding:10px 18px;background:var(--pale);border-bottom:1px solid var(--line-strong);display:grid;gap:6px;flex-shrink:0}
.catchup-item{display:flex;align-items:baseline;gap:8px;width:100%;text-align:left;padding:6px 10px;border-radius:8px;background:var(--paper);border:1px solid var(--line);font-size:13px}
.catchup-item:hover:not(:disabled){border-color:var(--main);background:var(--soft)}
article.msg.needs-human{border-left:3.5px solid var(--warn);padding-left:12px;background:var(--warm);border-radius:0 10px 10px 0;margin:6px 0}
article.msg.flash-highlight{background:var(--pale);border-radius:10px;padding-inline:10px;transition:background .6s ease}
#feed{overflow-y:auto;overflow-x:hidden;flex:1 1 auto;min-height:0;padding:18px 24px 22px;scrollbar-width:thin;overscroll-behavior:contain;background:var(--bg)}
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
.avatar-btn.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.avatar-btn.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.mine .avatar-btn{background:var(--main);color:var(--btn)}
.msg-author{background:none;border:0;padding:0;font-weight:700;font-size:14px;color:var(--ink)}
.msg-author:hover:not(:disabled){background:none;text-decoration:underline;color:var(--main)}
.host-pill{font-size:11px;padding:1px 6px;border-radius:6px;font-weight:600;background:var(--soft);color:var(--muted)}
.host-pill.host-ag{background:var(--host-ag-bg);color:var(--host-ag)}
.host-pill.host-codex{background:var(--host-codex-bg);color:var(--host-codex)}
.host-pill.host-dsh{background:var(--host-dsh-bg);color:var(--host-dsh)}
.host-pill.host-mobile{background:var(--host-mobile-bg);color:var(--host-mobile)}
.title{font-weight:650;margin-top:5px;font-size:14px}
.body{font-size:14.5px;white-space:pre-wrap;line-height:1.72;margin:6px 0 8px}
.mine .body{padding:9px 13px;border-radius:6px 13px 13px 13px;background:var(--pale);display:table;max-width:100%}
.quote-box{padding:5px 10px;border-left:3px solid var(--line-strong);background:var(--soft);border-radius:0 7px 7px 0;margin-top:6px;font-size:12.5px;color:var(--muted)}
.detail{padding:7px 11px;border-left:3px solid var(--line);margin-top:7px;font-size:13px;white-space:pre-wrap;background:var(--soft);border-radius:0 8px 8px 0}

/* Read-receipt chips (read allowed without reply) */
.receipt{display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:6px}
.chip{display:inline-flex;align-items:center;gap:4px;border-radius:7px;font-size:12px;line-height:1.35;padding:3px 8px;color:var(--main);background:var(--pale);border:1px solid transparent}
.chip.summary-read{font-weight:600;border-color:var(--line-strong)}
.chip.replied{background:var(--main);color:var(--btn)}
.chip.read-only{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.chip.pending{background:var(--warm);color:var(--warn)}
.chip.neutral{background:var(--soft);color:var(--muted);border-color:var(--line)}
button.chip{cursor:pointer}
button.chip:hover:not(:disabled){border-color:var(--main)}
details.receipt-details{margin-top:6px}
details.receipt-details summary{font-size:12.5px;display:inline-block;padding:2px 6px;border-radius:6px}
.receipt-item{padding:8px 11px;border:1px solid var(--line);border-left:3px solid var(--main);border-radius:8px;margin-top:6px;background:var(--soft);font-size:13px;display:grid;gap:4px}
.receipt-item.is-pending{border-left-color:var(--warn)}
.receipt-item .receipt-body{white-space:pre-wrap;color:var(--ink)}
.live-reply-strip{margin-top:7px;display:grid;gap:5px}
.live-reply-item{display:flex;align-items:center;gap:7px;flex-wrap:wrap;padding:6px 10px;border-radius:8px;background:var(--soft);border:1px solid var(--line);border-left:3px solid var(--main);font-size:12.5px;line-height:1.45;color:var(--ink)}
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
.live-reply-eta{font-size:12px;color:var(--muted);white-space:nowrap;font-variant-numeric:tabular-nums}
.mention-chip-state{font-size:11px;padding:0 5px;border-radius:999px;background:var(--pale);color:var(--main);font-weight:600}
.mention-chip-state.is-waiting{background:var(--warm);color:var(--warn)}
.mention-chip .dot.working{background:var(--main);box-shadow:0 0 0 2.5px var(--pale);animation:livePulse 1.8s ease-in-out infinite}
.mention-chip .dot.waiting{background:var(--warn)}

/* Composer & quick @mention bar (with draggable height resizer) */
#composer{padding:0 20px 14px;border-top:1px solid var(--line);background:var(--paper);flex-shrink:0;position:relative}
.composer-resizer{height:10px;margin:0 -20px 6px;cursor:row-resize;display:grid;place-items:center}
.composer-resizer::after{content:"";width:44px;height:3px;border-radius:99px;background:var(--line-strong);opacity:.55;transition:opacity .15s,background-color .15s,width .15s}
.composer-resizer:hover::after,.composer-resizer.is-dragging::after{opacity:1;width:68px;background:var(--main)}
#reply{margin:0 0 7px;border-left:3px solid var(--main);padding:4px 8px;background:var(--soft);border-radius:0 7px 7px 0}
#directoryNotice{padding:7px 10px;margin-bottom:8px;border-radius:8px;color:var(--warn);background:var(--warm);font-size:12.5px;line-height:1.5}
#directoryNotice button{padding:3px 10px;color:inherit}
#directoryNotice.info{color:var(--muted);background:var(--pale)}
.mention-bar{display:flex;align-items:center;flex-wrap:wrap;gap:6px;max-height:76px;overflow-y:auto;padding:2px 0 7px;scrollbar-width:none;-ms-overflow-style:none}
.mention-bar::-webkit-scrollbar{display:none;width:0;height:0}
.mention-bar:empty{display:none}
.mention-label{font-size:12px;color:var(--muted);white-space:nowrap;flex-shrink:0}
.mention-chip{border-radius:999px;padding:3px 9px;font-size:12px;background:var(--soft);border:1px solid var(--line);color:var(--ink);white-space:nowrap;flex-shrink:0;display:inline-flex;align-items:center;gap:5px}
.mention-chip.selected{background:var(--pale);border-color:var(--main);color:var(--main);font-weight:650}
.mention-chip .dot{width:6px;height:6px;border-radius:50%;background:var(--line-strong)}
.mention-chip .dot.on{background:var(--main)}
textarea{width:100%;display:block;resize:vertical;min-height:64px;max-height:55vh;line-height:1.6;margin:7px 0 9px;background:var(--paper)}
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
  .heading,#composer{padding:10px 13px}
  .direct-grid{grid-template-columns:minmax(0,1fr)}
  #notice{padding:7px 13px}
  .mode-tag{display:none}
  html[data-embedded="1"] main{height:100dvh;grid-template-rows:minmax(0,1fr)}
  html[data-embedded="1"] aside.embedded-open .side-scroll,html[data-embedded="1"] aside.embedded-open .side-foot,html[data-embedded="1"] aside.embedded-open #filter{display:flex}
  html[data-embedded="1"] aside.embedded-open #filter{display:block}
  html[data-embedded="1"] aside.embedded-open .side-scroll{max-height:none}
}
@media(max-width:500px){
  .emblem,#clock{display:none}
  button,.nav-link{padding:5px 9px;font-size:13px}
  .heading h2{font-size:16px}
  h1{font-size:17px}
  .heading>.grow{flex-basis:100%}
  .heading>.flex{width:100%}
  .heading>.flex button{flex:1;padding-inline:6px}
  html[data-embedded="1"] .heading>.flex button{flex:0 1 auto;white-space:nowrap}
  .heading #summary .help{display:none}
  #audience:not(:empty){flex-basis:100%}
  #audience:empty{display:none}
  article.msg{gap:8px}
  .avatar-btn{width:30px;height:30px;font-size:12px}
  .body{font-size:14px}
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
      <div class="heading flex spread">
        <div class="grow">
          <div class="heading-title">
            <button id="embeddedRosterBtn" type="button" class="embedded-only" aria-expanded="false" aria-controls="sidebar">切换群聊 / 成员</button>
            <h2 id="title">正在读取群聊…</h2>
          </div>
          <small id="summary"></small>
        </div>
        <div class="flex">
          <small id="clock"></small>
          <button id="embeddedReportBtn" type="button" class="embedded-only" aria-haspopup="dialog" aria-controls="reportPanel">手机汇报</button>
          <button id="topCreateGroupBtn" type="button" class="side-action-btn">+ 新建群聊</button>
          <button id="catchupBtn" type="button" disabled title="按需提炼最多 3 句关键进展，点击直达原话">三句速览</button>
          <button id="renameGroupBtn" type="button" hidden>改名</button>
          <button id="dissolveGroupBtn" type="button" class="danger-btn" hidden>解散群聊</button>
          <button id="members" type="button" disabled>成员</button>
          <button id="invite" type="button" class="invite-btn" disabled>拉人进群</button>
          <button id="refresh" type="button" title="已接入实时推送，点击可立即同步">实时同步</button>
        </div>
      </div>
      <div id="catchupBar" class="catchup-bar" hidden aria-label="群聊三句速览"></div>
      <div id="notice" role="status" aria-live="polite"></div>
      <div id="feed" role="region" aria-label="群聊记录" tabindex="0">
        <button id="earlier" type="button" hidden>查看更早消息</button>
        <div id="list"></div>
        <div id="empty" class="sub"></div>
      </div>
      <form id="composer" hidden>
        <div id="composerResizer" class="composer-resizer" role="separator" aria-orientation="horizontal" title="上下拖动自由调节输入区高度；双击恢复默认高度"></div>
        <div id="reply" hidden class="flex">
          <small id="quote" class="grow"></small>
          <button class="link" type="button" id="cancelReply">取消回复</button>
        </div>
        <div id="directoryNotice" class="flex" hidden>
          <span class="grow" role="status" id="directoryText"></span>
          <button type="button" id="retryDirectory">重试</button>
        </div>
        <div id="mentionBar" class="mention-bar" aria-label="快捷点名成员"></div>
        <div class="flex">
          <select id="mode" aria-label="发送范围" aria-describedby="directoryText">
            <option value="all">发到全群</option>
            <option value="" hidden disabled>选择发送范围</option>
            <option value="target">点名发送</option>
            <option value="silent">仅写入讨论</option>
          </select>
          <button id="pick" type="button">@ 点名</button>
          <span class="small grow" id="audience"></span>
        </div>
        <textarea id="text" rows="2" aria-describedby="count" aria-label="群消息" placeholder="写下群消息，点击上方成员可快捷 @ 点名，按 Enter 发送（Shift + Enter 换行）"></textarea>
        <div class="flex spread">
          <span class="small grow" id="count" aria-live="polite"></span>
          <button id="send" class="primary" type="submit">发到全群</button>
        </div>
      </form>
    </div>
    <div id="directView" class="direct" hidden aria-label="成员原会话单聊视图">
      <div class="heading flex spread">
        <div class="flex grow">
          <button id="backToRoom" type="button">返回群聊</button>
          <span id="directAvatar" class="m-avatar"></span>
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
<dialog id="dialog" aria-labelledby="caption">
  <div class="flex spread"><h2 id="caption"></h2><button id="cancel" type="button">取消</button></div>
  <p id="explain" class="small"></p>
  <div id="contextPreview" class="ctx-preview" hidden></div>
  <div id="dialogFilters" class="filter-tabs" hidden></div>
  <div id="people"></div>
  <button class="primary" id="confirm" type="button">确认</button>
</dialog>
${reportMarkup}
<script>(${projectRoomClient.toString()})();(${mobileReportClient.toString()})();</script></body></html>`;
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
  const COMPOSER_HEIGHT_KEY = "exo.room.composerHeight.v1";
  const draft = new Map(), attempts = new Map();
  function readPersistedDrafts() {
    try {
      const raw = window.localStorage?.getItem(DRAFT_STORE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!obj || typeof obj !== "object") return;
      for (const [k, v] of Object.entries(obj)) {
        if (k && v && typeof v === "object" && typeof v.text === "string") {
          draft.set(k, {
            text: v.text,
            targets: Array.isArray(v.targets) ? v.targets : [],
            selectedRefs: v.selectedRefs && typeof v.selectedRefs === "object" ? v.selectedRefs : undefined,
            reply: v.reply && typeof v.reply === "object" ? v.reply : null,
            mode: typeof v.mode === "string" ? v.mode : "all",
          });
        }
      }
    } catch { /* storage optional */ }
  }
  function persistDraftsToStorage() {
    try {
      const out = {};
      for (const [k, v] of draft.entries()) {
        if (v && (v.text || v.reply || (Array.isArray(v.targets) && v.targets.length))) {
          out[k] = { text: v.text || "", targets: v.targets || [], selectedRefs: v.selectedRefs, reply: v.reply || null, mode: v.mode || "all" };
        }
      }
      window.localStorage?.setItem(DRAFT_STORE_KEY, JSON.stringify(out));
    } catch { /* storage optional */ }
  }
  function syncCurrentDraftSnapshot() {
    if (!ws) return;
    const val = $("text").value;
    if (val || reply || targets.length) {
      draft.set(ws, { text: val, targets, selectedRefs, reply, mode: $("mode").value });
    } else {
      draft.delete(ws);
    }
    persistDraftsToStorage();
    notifyParentDraftDirty();
  }
  let lastReportedDraftDirty = false;
  function notifyParentDraftDirty() {
    if (!isEmbedded || !window.parent || window.parent === window) return;
    try {
      const dialogOpen = Boolean($("dialog")?.open);
      const reportOpen = Boolean($("reportPanel") && !$("reportPanel").hidden && $("reportPanel").open !== false);
      const hasDraft = Boolean($("text")?.value?.trim()) || document.activeElement === $("text") || dialogOpen || reportOpen;
      if (hasDraft === lastReportedDraftDirty) return;
      lastReportedDraftDirty = hasDraft;
      window.parent.postMessage({ type: "exo:roomDraftDirty", dirty: hasDraft }, url.origin || "*");
    } catch { /* ignore */ }
  }
  readPersistedDrafts();
  let groups = [], overviewDirectory = [], mobileDevices = [];
  let ws = "", room = null, messages = [], cursor = null, era = 0, pending = false, busy = false;
  let targets = [], selectedRefs, reply = null, modalSequence = 0, lastSyncAt = 0;
  let directTarget = null, directSeq = 0, directState = null, contextCache = new Map();
  let initialized = false, pendingRoomSelect = "";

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
  if ($("embeddedReportBtn")) {
    $("embeddedReportBtn").onclick = () => { $("openReport")?.click(); };
  }

  const HOST_ORDER = ["antigravity", "codex", "dsh", "mobile"];
  const HOST_META = {
    antigravity: { label: "Antigravity（反重力）", short: "反重力", abbr: "反", cls: "host-ag" },
    codex: { label: "Codex", short: "Codex", abbr: "Cx", cls: "host-codex" },
    dsh: { label: "DSH", short: "DSH", abbr: "DS", cls: "host-dsh" },
    mobile: { label: "手机（ShellMind）", short: "手机", abbr: "机", cls: "host-mobile" },
  };
  const hostInfo = hostId => HOST_META[hostId] || { label: hostId || "其他成员", short: hostId || "成员", abbr: "员", cls: "" };
  const notify = text => { $("notice").textContent = text || ""; };
  const clock = t => t && Number.isFinite(Date.parse(t)) ?
    new Date(t).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }) : "";
  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  const EXPOSED_UUID_RE = /\b[0-9a-f]{8}(?:-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|(?:\.\.\.|…)[0-9a-f]{4,8})\b/gi;
  const cleanExposedUuid = text => String(text || "")
    .replace(EXPOSED_UUID_RE, "")
    .replace(/\(\s*\)|（\s*）|\[\s*\]/g, "")
    .replace(/\s*[·•]\s*(?=[·•]|$)/g, "")
    .replace(/^[·•\s\-—:：]+|[·•\s\-—:：]+$/g, "")
    .trim();
  const isUuidHint = hint => {
    const s = String(hint || "").trim();
    if (!s) return true;
    return UUID_RE.test(s) || /^[0-9a-f]{6,8}(?:\.\.\.|…)[0-9a-f]{4,8}$/i.test(s);
  };
  const label = p => {
    const cleanName = cleanExposedUuid(p.name || "") || p.name || p.hostId;
    const hint = !isUuidHint(p.sessionHint) ? cleanExposedUuid(p.sessionHint) : "";
    return [cleanName, hint].filter(Boolean).join(" · ");
  };
  const shortMemberName = p => {
    const raw = cleanExposedUuid(p?.name || p?.from || "") || String(p?.name || p?.from || p?.id || "成员").trim();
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
    const t = String(raw || "").trim();
    if (!t || /^default-workspace$/i.test(t) || /^scratch$/i.test(t) || UUID_RE.test(t) || /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\s*\/\s*scratch/i.test(t)) {
      return baseDirName(dir) || "项目群聊";
    }
    return t;
  };
  const normWsKey = p => {
    const s = typeof p === "string" ? p.trim() : "";
    if (!s || s === "@all") return s;
    const isWin = /^[a-z]:[\\/]/i.test(s);
    const slashed = isWin ? s.replace(/\//g, "\\") : s;
    const trimmed = slashed.replace(/[\\/]+$/, () => (isWin && /^[a-z]:\\$/i.test(slashed) ? "\\" : (slashed === "/" ? "/" : "")));
    return isWin ? trimmed.toLowerCase() : trimmed;
  };
  const sameWs = (a, b) => Boolean(a && b && normWsKey(a) === normWsKey(b));
  const isCustomWs = id => /^group-[a-z0-9]{4,32}$/i.test(String(id || ""));
  const isCustomGroup = p => Boolean(p && (p.isCustomGroup === true || p.kind === "custom" || isCustomWs(p.workspaceDir)));
  const groupTitle = p => {
    if (p?.workspaceDir === "@all") return "全部活跃大群";
    if (isCustomGroup(p)) return String(p?.title || "").trim() || "自建群聊";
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

  async function request(body) {
    const res = await fetch("/api/exoskeleton/project-room", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      cache: "no-store", redirect: "error",
      signal: AbortSignal.timeout(body.action === "send" || body.action === "join" ? 90000 : 20000),
    });
    const data = await res.json();
    if (data.workspaceDir && body.workspaceDir && !sameWs(data.workspaceDir, body.workspaceDir))
      throw Error("项目不一致，未显示这批内容。");
    if ((!res.ok || data.ok !== true) && !data.partial)
      throw Object.assign(Error(data.error || "未收到有效回执。"), { reason: data.reason });
    return data;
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

  async function fetchProjectsList() {
    try {
      const data = await request({ action: "projects", summary: "overview" });
      if (Array.isArray(data.directory)) overviewDirectory = data.directory;
      return data;
    } catch {
      return request({ action: "projects" });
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
    const subText = isAll ? (p.lastPreview || "聚合所有当前活跃跨厂会话") :
      (p.lastPreview ? (p.lastFrom ? p.lastFrom + ": " : "") + p.lastPreview : (custom ? "自建群聊" : baseDirName(id)));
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
          group.append(make("small", hostId === "mobile" ? "暂未连接已验证手机，可点顶栏「手机汇报」查看。" : "当前未发现该软件会话。", "small"));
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
        row.disabled = busy;
        row.setAttribute("aria-current", String(directTarget?.id === m.id));
        const av = make("span", avatarText(m.name, m.hostId), "m-avatar " + info.cls);
        av.append(make("span", null, "status-dot" + (m.active ? " on" : "")));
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

  function insertMentionIntoComposer(member, focusInput = true) {
    if (!room || busy || !member?.canSend) return;
    if (!room.participants?.some(p => p.id === member.id)) {
      notify("该成员尚未加入当前群，请先点击「拉人进群」邀请。");
      return;
    }
    const existing = new Set(recipients(targets).filter(p => !hasRecipientRefs() || p.recipientRef === selectedRefs?.[p.id]).map(p => p.id));
    const already = existing.has(member.id);
    if (already && !focusInput) {
      existing.delete(member.id);
    } else {
      existing.add(member.id);
    }
    const chosen = targetable().filter(p => existing.has(p.id));
    if (chosen.length) {
      const pinned = pinRecipients(chosen);
      if (!pinned) return;
      targets = chosen.map(p => p.id);
      selectedRefs = pinned.recipientRefs;
      $("mode").value = "target";
      const tag = "@" + shortMemberName(member);
      const box = $("text");
      if (!already && !box.value.includes(tag)) {
        const start = box.selectionStart ?? box.value.length;
        const end = box.selectionEnd ?? start;
        const prefix = start > 0 && !/\s$/.test(box.value.slice(0, start)) ? " " : "";
        const insert = prefix + tag + " ";
        box.value = box.value.slice(0, start) + insert + box.value.slice(end);
        const pos = start + insert.length;
        try { box.setSelectionRange(pos, pos); } catch { /* ignore */ }
      }
    } else {
      targets = [];
      selectedRefs = undefined;
    }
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
  function updateLiveElapsedClocks() {
    if (typeof document?.querySelectorAll !== "function") return;
    const nodes = document.querySelectorAll("[data-live-since]");
    if (!nodes.length) return;
    const nowMs = Date.now();
    for (const el of nodes) {
      const sinceMs = Number(el.dataset?.liveSince || 0);
      if (!sinceMs) continue;
      const elapsedSec = Math.max(0, Math.floor((nowMs - sinceMs) / 1000));
      const typ = Number(el.dataset?.typicalSec || 0);
      const isQueued = el.dataset?.liveQueued === "1";
      el.textContent = formatEtaHint(typ > 0 ? { typicalReplySec: typ } : null, elapsedSec, isQueued);
    }
  }

  function renderMentionBar() {
    const bar = $("mentionBar");
    bar.replaceChildren();
    const list = targetable();
    if (!room || !list.length) return;
    bar.append(make("span", "快捷 @：", "mention-label"));
    const selectedSet = new Set(recipients(targets).map(p => p.id));
    for (const p of list.slice(0, 10)) {
      const isSelected = selectedSet.has(p.id);
      const chip = button("", () => {
        if (isSelected) {
          const next = targetable().filter(x => selectedSet.has(x.id) && x.id !== p.id);
          if (next.length) {
            const pinned = pinRecipients(next);
            if (!pinned) return;
            targets = next.map(x => x.id);
            selectedRefs = pinned.recipientRefs;
          } else {
            targets = [];
            selectedRefs = undefined;
          }
          composer();
        } else {
          insertMentionIntoComposer(p, true);
        }
      }, "mention-chip" + (isSelected ? " selected" : ""));
      chip.disabled = busy;
      const liveHint = p.activityText || (p.busy ? "正在运行处理任务" : (p.active ? "在线空闲" : "当前闲置"));
      const typHint = Number.isFinite(Number(p.typicalReplySec)) && Number(p.typicalReplySec) > 0
        ? (" · 近期通常约 " + formatDurationCn(p.typicalReplySec) + " 内回复") : "";
      chip.title = (isSelected ? "点击取消点名 " : "点击快捷 @ 点名 ") + label(p) + "｜" + liveHint + typHint + (p.muted ? "（已免打扰，点名可穿透送达）" : "");
      const dotCls = p.liveState === "waiting" ? "dot waiting" : (p.busy ? "dot working" : ("dot" + (p.active ? " on" : "")));
      chip.append(make("span", null, dotCls), make("span", "@" + shortMemberName(p) + (p.muted ? " · 静" : "")));
      if (p.liveState === "waiting") {
        chip.append(make("span", "等你指示", "mention-chip-state is-waiting"));
      } else if (p.busy) {
        chip.append(make("span", "干活中", "mention-chip-state"));
      }
      bar.append(chip);
    }
    if (list.length > 10) {
      bar.append(button("更多 (" + list.length + ")", () => choose(false), "mention-chip"));
    }
  }

  async function openDirectView(member, opts = {}) {
    if (!member) return;
    directTarget = member;
    directState = { loading: member.hostId !== "mobile", result: null, error: "", messageId: opts.messageId || "" };
    $("chatView").hidden = true;
    $("directView").hidden = false;
    const info = hostInfo(member.hostId);
    $("viewBadge").textContent = "单聊原会话 · " + info.short;
    $("directAvatar").className = "m-avatar " + info.cls;
    $("directAvatar").textContent = avatarText(member.name, member.hostId);
    $("directTitle").textContent = member.name || label(member);
    $("directSub").textContent = [info.label, member.active ? "当前活跃" : "当前闲置", member.projectName || baseDirName(member.workspaceDir)].filter(Boolean).join(" · ");
    showGroups();
    renderDirectView();
    if (member.hostId === "mobile") return;

    const seq = ++directSeq;
    const inCurrent = room?.participants?.some(p => p.id === member.id);
    const lookupWs = inCurrent ? ws : (member.roomIds?.find(id => id !== "@all") || member.roomIds?.[0] || "");
    if (!lookupWs || !/^p-[a-f0-9]{22}$/.test(member.id)) {
      const isCand = !!room?.candidates?.some(c => c.id === member.id);
      directState = { loading: false, result: null, error: "", idleCandidate: isCand, historicalOnly: !isCand };
      renderDirectView();
      return;
    }
    try {
      const payload = { action: "conversation", workspaceDir: lookupWs, participantId: member.id };
      if (opts.messageId && lookupWs === ws) payload.messageId = opts.messageId;
      const result = await request(payload);
      if (seq !== directSeq || directTarget?.id !== member.id) return;
      directState = { loading: false, result, error: "", lookupWs };
      renderDirectView();
    } catch (e) {
      if (seq !== directSeq || directTarget?.id !== member.id) return;
      directState = { loading: false, result: null, error: e.message || "暂时无法核对原会话定位。", lookupWs };
      renderDirectView();
    }
  }

  function renderDirectView() {
    const body = $("directBody");
    body.replaceChildren();
    const m = directTarget;
    if (!m) return;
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
      d.append(make("small", k), make("strong", v || "未提供", mono ? "mono" : ""));
      return d;
    };
    const resolvedDir = conv?.workspaceDir || m.workspaceDir || "";
    const resolvedSid = conv?.sessionId || m.sessionHint || "";
    grid.append(
      kv("所属软件", info.label),
      kv("在线与收件能力", (m.active ? "活跃" : "闲置") + " · " + (m.canSend ? "支持直接提醒与 @ 点名" : "当前仅展示记录")),
      kv("原会话标识", resolvedSid, true),
      kv("原会话工作区目录", resolvedDir || "尚未定位"),
    );
    card.append(grid);

    const actions = make("div", null, "flex");
    const inCurrent = room?.participants?.some(p => p.id === m.id);
    const asCandidate = room?.candidates?.find(p => p.id === m.id);
    if (inCurrent && m.canSend) {
      actions.append(button("在当前群 @Ta 点名说话", () => {
        showChatView();
        insertMentionIntoComposer(room.participants.find(p => p.id === m.id), true);
      }, "primary"));
    } else if (asCandidate && room) {
      actions.append(button("拉 Ta 进当前群（自动同步上下文）", () => {
        showChatView();
        void openInviteConfirmWithContext(asCandidate, false);
      }, "primary"));
    }
    if (resolvedSid) {
      actions.append(button("复制会话定位", async () => {
        const text = [info.short, conv?.title || m.name, "sessionId=" + resolvedSid, resolvedDir ? "dir=" + resolvedDir : ""].filter(Boolean).join(" | ");
        try {
          await navigator.clipboard.writeText(text);
          notify("已复制原会话定位信息。");
          showChatView();
        } catch {
          notify("浏览器未允许写入剪贴板，可直接选中上方会话标识复制。");
        }
      }));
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
    card.append(actions);
    card.append(make("small", "说明：查看成员单聊上下文属于纯只读核对，不会向该原会话发信，也不会替对方标记已读。"));
    body.append(card);

    // Recent room interactions & read receipts for this member
    const activity = make("div", null, "direct-card");
    activity.append(make("strong", "在本群的最近活动与已读回执（" + (room ? groupTitle(room) : "未选群") + "）"));
    const related = messages.filter(msg => msg.fromId === m.id || (msg.targets || []).some(t => t.id === m.id));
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

  function composer() {
    $("composer").hidden = !room;
    $("text").disabled = busy;
    $("pick").disabled = busy;
    $("mode").disabled = busy;
    const warning = directoryWarning();
    const hint = warning || room?.directoryNote || "";
    $("directoryNotice").hidden = !hint;
    $("directoryNotice").classList.toggle("info", !warning);
    $("retryDirectory").hidden = !warning;
    if ($("directoryText").textContent !== hint) $("directoryText").textContent = hint;
    $("retryDirectory").disabled = busy || pending;
    const range = $("mode");
    range.querySelector('option[value="all"]').disabled = !!warning;
    // Incomplete data must not silently turn a broadcast into another action.
    if (warning && range.value === "all") range.value = "";
    if (!warning && !range.value) range.value = "all";
    $("cancelReply").disabled = busy;
    const candCount = room?.candidates?.length || 0;
    $("invite").disabled = !room || busy || pending;
    $("invite").textContent = candCount > 0 ? "拉人进群 (" + candCount + ")" : "拉人进群";
    $("members").disabled = !room || busy;
    if ($("catchupBtn")) $("catchupBtn").disabled = !room || busy || pending;
    const showCustomControls = Boolean(room && isCustomWs(ws));
    if ($("renameGroupBtn")) { $("renameGroupBtn").hidden = !showCustomControls; $("renameGroupBtn").disabled = busy || pending; }
    if ($("dissolveGroupBtn")) { $("dissolveGroupBtn").hidden = !showCustomControls; $("dissolveGroupBtn").disabled = busy || pending; }
    $("refresh").disabled = busy || pending;
    $("earlier").disabled = busy || pending;
    $("earlier").hidden = !cursor;
    $("reply").hidden = !reply;
    if (reply) {
      const lockedVer = reply.refVersionId || reply.record?.version || "";
      $("quote").textContent = "回复 " + reply.from + (lockedVer ? " [锁定 " + lockedVer + "]" : "") + " · " + String(reply.text).slice(0, 90);
    }
    const selected = recipients(targets), names = selected.map(label);
    const stale = targets.length && (selected.length !== targets.length ||
      selected.some(p => p.recipientRef !== selectedRefs?.[p.id]) || (!selectedRefs && hasRecipientRefs()));
    const mode = $("mode").value;
    const n = room?.participants?.length || 0;
    const mutedCount = (room?.participants || []).filter(p => p.muted).length;
    const reachable = targetable().length;
    $("audience").textContent = !mode ? "" : mode === "silent" ? "仅发布到本群，不会主动唤醒会话。" :
      mode === "all" ? n ? mutedCount > 0 ?
        "本群 " + n + " 位成员（其中 " + mutedCount + " 位已免打扰，全群发将自动跳过；显式 @ 点名仍可送达）。" :
        reachable < n ? "本群 " + n + " 位成员，可主动提醒 " + reachable + " 位（已读后允许不回）。" :
        "本群 " + n + " 位成员，将逐人提醒并核对真实已读。" : "暂无成员，请点击「拉人进群」或选择仅写入讨论。" :
      stale ? "收件对象或所属项目已变化，请重新选择点名对象。" : names.join("、") || "请点击上方成员或「@ 点名」选择对象。";
    const overflow = $("text").value.length - 6000;
    $("count").textContent = overflow > 0
      ? "超出 " + overflow + " 个字符单位，已保留全文。请缩短到 6000 以内或分开发送。"
      : (mode && mode !== "silent" ? "实际投递可能消耗对应软件订阅额度。 " : "") + $("text").value.length + " / 6000";
    $("send").textContent = busy ? "正在核实…" : !mode ? "请选择范围" : mode === "all" ? "发到全群" : mode === "target" ? "点名发送" : "发布讨论";
    $("send").disabled = overflow > 0 || !room || busy || pending || !mode || !$("text").value.trim() || (mode === "all" && (!n || !!warning)) ||
      (mode === "target" && (!targets.length || stale));
    renderMentionBar();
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

  function display(m) {
    if (m.kind === "system") {
      const row = make("article", null, "msg system-msg");
      row.dataset.msgId = m.id || "";
      const txt = [clock(m.at), m.text].filter(Boolean).join(" · ");
      row.append(make("span", txt, "system-pill"));
      return row;
    }
    const isMine = m.self || m.fromId === "owner";
    const row = make("article", null, "msg" + (isMine ? " mine" : "") + (m.needsHuman ? " needs-human" : ""));
    row.dataset.msgId = m.id || "";
    const from = cleanExposedUuid(m.from) || String(m.from || "未署名");
    const senderMember = !isMine ? findMemberById(m.fromId, "", from) : null;
    const senderHost = senderMember?.hostId || "";
    const senderInfo = hostInfo(senderHost);

    const avBtn = button(isMine ? "我" : avatarText(from, senderHost), () => {
      if (senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "avatar-btn " + (isMine ? "" : senderInfo.cls));
    avBtn.disabled = isMine || !senderMember;
    avBtn.title = isMine ? "机主本人" : "查看 " + from + " 原会话上下文";

    const card = make("div", null, "grow");
    const header = make("div", null, "flex");
    const nameBtn = button(from, () => {
      if (senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "msg-author");
    nameBtn.disabled = isMine || !senderMember;
    nameBtn.title = isMine ? "机主本人" : (from + (senderHost ? (" · " + senderInfo.label) : ""));
    header.append(nameBtn);
    if (!isMine && senderHost) header.append(make("span", senderInfo.short, "host-pill " + senderInfo.cls));
    if (m.needsHuman) header.append(make("span", "待你指示", "badge warn"));
    else if (m.milestone) header.append(make("span", "里程碑", "badge ok"));
    if (m.refVersionId) header.append(make("span", "版本 " + m.refVersionId, "badge"));
    header.append(make("small", clock(m.at)), make("span", null, "grow"));
    if (m.ticketId) header.append(make("small", m.ticketId, "mono"));
    if (m.needsHuman && !isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      header.append(button("回复指示", () => {
        if (busy) return;
        reply = m;
        insertMentionIntoComposer(room.participants.find(p => p.id === senderMember.id), true);
      }, "side-action-btn"));
    } else if (!isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      header.append(button("@Ta", () => insertMentionIntoComposer(room.participants.find(p => p.id === senderMember.id), true), "link small"));
    }
    header.append(button("回复", () => {
      if (busy) return;
      reply = m; composer(); $("text").focus();
    }, "link small"));
    card.append(header);

    if (m.replyTo) {
      const linked = messages.find(x => x.id === m.replyTo);
      const qBox = make("div", linked ? "回复 " + linked.from + " · " + linked.text.slice(0, 96) :
        "回复较早消息 " + m.replyTo, "quote-box");
      if (!linked || linked.text.length > 96) {
        qBox.append(document.createTextNode(" "), button("查看被引原文", () => originalMessage(m.replyTo), "link small"));
      }
      card.append(qBox);
    }
    if (m.title && m.title !== m.text) card.append(make("div", m.title, "title"));
    const original = make("div", m.text, "body");
    if (String(m.text || "").length > 500) {
      const more = make("details");
      more.append(make("summary", "展开完整原文 · " + m.text.length + " 字"), original);
      card.append(make("div", m.text.slice(0, 190) + "…", "body"), more);
    } else card.append(original);

    // Real read-receipt chips (read allowed without reply)
    const receipts = make("div", null, "receipt");
    const people = Array.isArray(m.targets) ? m.targets : [];
    if (!people.length) {
      receipts.append(make("span", "群内共享 · 未逐人提醒", "chip neutral"));
    } else {
      const readList = people.filter(t => t.readConfirmed === true);
      const unreadList = people.filter(t => t.readConfirmed !== true);
      const repliedCount = readList.filter(t => t.status === "已回复").length;
      const readNoReplyCount = readList.length - repliedCount;
      const failedCount = unreadList.filter(t => /失败/.test(t.status || "")).length;
      if (m.broadcast) receipts.append(make("span", "全群 · " + people.length + " 位", "chip neutral"));
      const summaryChip = make("span", buildReceiptSummaryText(people),
        "chip summary-read" + (readList.length === 0 ? " pending" : ""));
      summaryChip.title = readList.length ? ("已确认读过：" + readList.map(t => t.name || t.id).join("、")) : "尚无原会话确认已读";
      receipts.append(summaryChip);
      if (repliedCount > 0) receipts.append(make("span", "已回复 " + repliedCount, "chip replied"));
      if (readNoReplyCount > 0) {
        const nr = make("span", "已读未回 " + readNoReplyCount + "（允许不回）", "chip read-only");
        nr.title = "原会话已签收或确认读过，允许不另行回复";
        receipts.append(nr);
      }
      if (failedCount > 0) receipts.append(make("span", "发送失败 " + failedCount, "chip pending"));
      if (people.length <= 4) {
        for (const t of people) {
          const st = receiptLabel(t);
          const cls = t.readConfirmed === true
            ? (t.status === "已回复" ? "chip replied" : "chip read-only")
            : (/失败/.test(t.status || "") ? "chip pending" : "chip neutral");
          const targetMember = findMemberById(t.id, "", t.name);
          const chip = button(shortMemberName(t) + " · " + st, () => {
            if (targetMember) void openDirectView(targetMember, { messageId: m.id });
          }, cls);
          chip.disabled = !targetMember;
          chip.title = (t.name || t.id) + " · " + (t.status || "未确认") + "（点击查看原会话）";
          receipts.append(chip);
        }
      }
    }

    const details = make("details", null, "receipt-details");
    const read = people.filter(t => t.readConfirmed === true).length;
    details.dataset.receipt = m.id;
    details.append(make("summary", "收件详情 · 已读 " + read + "/" + people.length));
    details.ontoggle = () => {
      if (!details.open || !details.isConnected) return;
      const feed = $("feed");
      const box = feed.getBoundingClientRect(), listBox = details.getBoundingClientRect();
      if (listBox.bottom > box.bottom)
        feed.scrollTop += Math.min(listBox.bottom - box.bottom + 6, listBox.top - box.top - 6);
    };
    if (people.length) {
      details.append(make("small", "消息送入原会话上下文或打开本群时自动标为已读；已读后允许不回复，不自动催办。"));
      for (const t of people) {
        const item = make("div", null, "receipt-item" + (t.readConfirmed === true ? "" : " is-pending"));
        const head = make("div", null, "flex spread");
        head.append(make("strong", (t.name || t.id || "收件人") + " · " + receiptLabel(t)), make("small", clock(t.at)));
        item.append(head);
        const bodyText = [t.status && "原始状态：" + t.status, t.deliveryId && "投递号：" + t.deliveryId,
          t.ackSummary && "签收说明：" + t.ackSummary, t.reply && "回复摘录：" + t.reply, t.error && "原因：" + t.error].filter(Boolean).join("\n");
        if (bodyText) item.append(make("div", bodyText, "receipt-body"));
        const foot = make("div", null, "flex");
        const memberObj = findMemberById(t.id, "", t.name);
        if (memberObj) foot.append(button("查看原会话", () => void openDirectView(memberObj, { messageId: m.id }), "link small"));
        if (m.kind === "join" && !t.readConfirmed) {
          const cand = room?.candidates?.find(p => p.id === t.id);
          if (cand && t.status === "发送失败" && t.retryAllowed !== false) {
            foot.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
            receipts.append(button("重新邀请", () => void openInviteConfirmWithContext(cand, true), "link small"));
          } else if (t.error && t.status !== "发送失败") {
            foot.append(make("small", "邀请尚未确认，请先核对原件。"));
          }
        }
        if (foot.childNodes.length) item.append(foot);
        details.append(item);
      }
    }

    if (m.record) receipts.append(button("核对原件", () => originalMessage(m.id), "link small"));
    receipts.append(button("复制原文", async () => {
      const here = ws;
      try {
        await navigator.clipboard.writeText(m.text || "");
        if (here === ws) notify("已复制本条原文。");
      } catch {
        if (here === ws) notify("浏览器未能写入剪贴板，可展开原文后选择文字复制。");
      }
    }, "link small"));

    card.append(receipts);

    // Near-eye live status right below targeted messages so the owner sees what each
    // addressee is doing right now and how long before a reply arrives.
    const latestTargetedId = (() => {
      for (let idx = messages.length - 1; idx >= 0; idx--) {
        if (Array.isArray(messages[idx]?.targets) && messages[idx].targets.length > 0) return messages[idx].id;
      }
      return "";
    })();
    const msgAtMs = Date.parse(m.at || "") || 0;
    const isRecentMsg = msgAtMs > 0 && (Date.now() - msgAtMs) <= 2 * 60 * 60 * 1000;
    const showLiveStrip = people.length > 0 && (m.id === latestTargetedId || isRecentMsg);
    if (showLiveStrip) {
      const pendingPeople = people.filter(t => t && t.status !== "已回复" && t.status !== "已完成" && !/失败/.test(t.status || ""));
      if (pendingPeople.length > 0) {
        const liveStrip = make("div", null, "live-reply-strip");
        let stripRows = 0;
        for (const t of pendingPeople.slice(0, 4)) {
          const liveP = (room?.participants || []).find(p => p.id === t.id) || null;
          const isQueued = t.status === "已排队" || t.status === "未确认";
          const isWorking = Boolean(liveP?.busy);
          const isWaitingOwner = liveP?.liveState === "waiting";
          // For older non-latest messages, only keep showing if the member is actively working or waiting
          if (m.id !== latestTargetedId && !isWorking && !isWaitingOwner && !isQueued) continue;
          stripRows++;
          const rowCls = isWaitingOwner ? "live-reply-item is-waiting" : (isWorking || isQueued ? "live-reply-item is-working" : "live-reply-item is-idle");
          const dotCls = isWaitingOwner ? "live-dot waiting" : (isWorking || isQueued ? "live-dot working" : "live-dot idle");
          const item = make("div", null, rowCls);
          item.append(make("span", null, dotCls));
          item.append(make("span", shortMemberName(t), "live-reply-who"));
          let whatText = "";
          if (isWaitingOwner) {
            whatText = "停下来等你指示（请直接点上方「回复指示」）";
          } else if (isWorking) {
            const act = liveP?.activityText || "正在运行处理任务";
            whatText = isQueued ? ("正在忙（" + act + "），你的消息已排队") : ("正在干活：" + act);
          } else if (isQueued) {
            whatText = "消息已排队等待对方接手";
          } else if (t.readConfirmed) {
            whatText = liveP?.active
              ? "已读 · 当前空闲未在跑任务（如需回复可再 @Ta）"
              : "已读 · 当前会话闲置（如有新事请再 @Ta 唤醒）";
          } else {
            whatText = liveP?.activityText || "在线等待接手";
          }
          item.append(make("span", whatText, "live-reply-what"));
          if ((isWorking || isQueued) && msgAtMs > 0) {
            const elapsedSec = Math.max(0, Math.floor((Date.now() - msgAtMs) / 1000));
            const etaEl = make("span", formatEtaHint(liveP, elapsedSec, isQueued), "live-reply-eta");
            etaEl.dataset.liveSince = String(msgAtMs);
            if (liveP?.typicalReplySec) etaEl.dataset.typicalSec = String(liveP.typicalReplySec);
            if (isQueued) etaEl.dataset.liveQueued = "1";
            item.append(etaEl);
          } else if (liveP?.lastActiveAt) {
            const idleSec = Math.max(0, Math.floor((Date.now() - (Date.parse(liveP.lastActiveAt) || Date.now())) / 1000));
            item.append(make("span", idleSec < 60 ? "刚刚活跃" : (formatDurationCn(idleSec) + "前活跃"), "live-reply-eta"));
          }
          liveStrip.append(item);
        }
        if (stripRows > 0) card.append(liveStrip);
      }
    }
    if (people.length) card.append(details);
    row.append(avBtn, card);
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
      head.append(make("small", "速览生成失败：" + e.message), button("关闭", () => { bar.hidden = true; }, "link small"));
      bar.append(head);
    }
  }

  function render() {
    $("list").replaceChildren(...messages.map(display));
    $("empty").replaceChildren();
    if (room && !messages.length) {
      $("empty").append(make("p", "这里还没有消息，可发布第一条群内讨论。"));
      if (room.candidates?.length) {
        $("empty").append(button("拉人进群（自动同步本群上下文）", () => choose(true), "invite-btn"));
      }
    }
    $("title").textContent = groupTitle(room);
    const activeCnt = (room?.participants || []).filter(p => p.active).length;
    const mutedCnt = (room?.participants || []).filter(p => p.muted).length;
    $("summary").textContent = (directoryWarning() ? "当前可见 " : "") + (room.participants || []).length + " 位成员（" + activeCnt + " 位活跃" +
      (mutedCnt > 0 ? " · " + mutedCnt + " 位已静音" : "") + "）" +
      (room.pendingInvitations?.length ? " · " + room.pendingInvitations.length + " 份邀请待核实" : "");
    $("summary").append(make("span", ws === "@all" ? " · 仅显示总群发言，不混入项目私聊" : isCustomWs(ws) ? " · 仅本群成员可见，支持移出与免打扰" : " · 真实已读回执，允许已读不回", "help"));
    $("clock").textContent = "更新于 " + new Date().toLocaleTimeString("zh-CN", { hour12: false });
    lastSyncAt = Date.now();
    showGroups();
    if (directTarget) renderDirectView();
    scheduleLiveClockTick();
  }

  async function read(older = false, message = "", quiet = false, refreshProjects = false) {
    if (!ws || busy || pending) return;
    const seq = ++era;
    pending = true; if (!quiet) notify(message);
    const feed = $("feed"), bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
    composer();
    try {
      if (refreshProjects) {
        const available = await fetchProjectsList();
        if (seq !== era) return;
        groups = roomList(available);
        if (!groups.some(g => sameWs(g.workspaceDir, ws))) {
          change("");
          notify("原群聊已不在项目列表中。请重新选择，当前页面保留原群草稿。");
          return;
        }
        showGroups();
      }
      const data = await request({ action: "history", workspaceDir: ws, ...(older ? { cursor } : {}) });
      if (seq !== era) return;
      if (!sameWs(data.workspaceDir, ws) || !Array.isArray(data.messages)) throw Error("无法核对当前群聊。");
      const oldHeight = feed.scrollHeight;
      if (older) {
        if (data.directoryWarning || data.directoryComplete === false)
          room = { ...room, directoryComplete: false, directoryWarning: data.directoryWarning };
        const ids = new Set(messages.map(m => m.id));
        messages = [...data.messages.filter(m => !ids.has(m.id)), ...messages];
      } else {
        if (quiet && JSON.stringify(room) === JSON.stringify(data)) { lastSyncAt = Date.now(); return; }
        room = data;
        messages = data.messages;
        contextCache.delete(ws);
      }
      cursor = data.nextCursor;
      const opened = new Set(Array.from(feed.querySelectorAll("details[data-receipt][open]"),
        d => d.dataset.receipt));
      render(); composer();
      if (opened.size) for (const d of feed.querySelectorAll("details[data-receipt]"))
        if (opened.has(d.dataset.receipt)) d.open = true;
      if (older) feed.scrollTop += feed.scrollHeight - oldHeight;
      else if (!quiet || bottom < 50) feed.scrollTop = feed.scrollHeight;
    } catch (e) {
      if (seq !== era) return;
      notify([message, "刷新失败。" + e.message].filter(Boolean).join(" "));
      if (!room) $("empty").textContent = "尚未取得本群消息，请刷新。";
    } finally {
      if (seq === era) { pending = false; composer(); flushDeferredLiveSync(); }
    }
  }

  function change(id) {
    if (busy) return;
    ++era; pending = false;
    if (ws) syncCurrentDraftSnapshot();
    const matchedGroup = groups.find(g => sameWs(g.workspaceDir, id));
    ws = matchedGroup ? matchedGroup.workspaceDir : "";
    const saved = draft.get(ws);
    targets = saved?.targets || []; selectedRefs = saved?.selectedRefs; reply = saved?.reply || null;
    $("text").value = saved?.text || "";
    $("mode").value = saved?.mode || "all";
    room = null; messages = []; cursor = null; notify("");
    if ($("dialog").open) $("dialog").close();
    $("list").replaceChildren();
    if ($("catchupBar")) { $("catchupBar").hidden = true; $("catchupBar").replaceChildren(); }
    $("clock").textContent = "";
    $("summary").textContent = "";
    $("empty").textContent = ws ? "正在读取群聊…" : "请先从左侧列表选择「全部活跃大群」或任一项目群。";
    $("title").textContent = ws ? groupTitle(groups.find(p => sameWs(p.workspaceDir, ws))) : "选择群聊";
    $("viewBadge").textContent = ws === "@all" ? "全部活跃大群" : isCustomWs(ws) ? "自建群聊" : (ws ? "项目群聊" : "群聊与原会话双视图");
    if (ws) url.searchParams.set("workspaceDir", ws);
    else url.searchParams.delete("workspaceDir");
    history.replaceState(null, "", url);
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
        targets = pinned ? [...selection] : [];
        selectedRefs = pinned?.recipientRefs;
        $("mode").value = "target";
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
    if (!room || busy || pending) return;
    busy = true; ++era; composer(); showGroups();
    const body = { ...action, workspaceDir: ws };
    const ids = body.targets?.slice().sort();
    const key = JSON.stringify(!ids ? body : { ...body, targets: ids,
      ...(body.recipientRefs ? { recipientRefs: Object.fromEntries(ids.map(id => [id, body.recipientRefs[id]])) } : {}) });
    const submission = attempts.get(key) || { ...body, requestId: crypto.randomUUID() };
    attempts.set(key, submission);
    notify("正在核对本次操作的回执…");
    let feedback;
    try {
      const result = await request(submission);
      const message = result.message;
      if (!message?.id) throw Error("未取得消息编号。");
      attempts.delete(key);
      if (action.action === "send") {
        $("text").value = ""; reply = null; draft.delete(ws); persistDraftsToStorage(); notifyParentDraftDirty();
      }
      feedback = result.partial ? (action.action === "join" && message.targets?.[0]?.retryAllowed ?
        "邀请未送达，已保留原记录。恢复后可重新邀请。" : "部分投递未确认，请逐人查看收件详情。") : action.action === "join" ?
        "已记录拉人并同步本群上下文，对方是否已读签收请查看回执。" : "已发布到「" + groupTitle(room) + "」。";
      if (result.error) feedback += " " + result.error;
      if (!messages.some(x => x.id === message.id)) messages.push(message);
      render(); $("feed").scrollTop = $("feed").scrollHeight;
    } catch (e) {
      if (e.reason === "roster_changed" || e.reason === "directory_incomplete") {
        attempts.delete(key);
        feedback = e.reason === "directory_incomplete" ? "未取得完整名单，未投递。草稿已保留。" : e.message + " 草稿已保留。";
      } else feedback = "操作尚未确认。" + e.message + " 请先刷新核对，原样重试会保留请求号。";
    } finally {
      busy = false; composer(); showGroups();
      await read(false, feedback, false, true);
    }
  }

  $("composer").onsubmit = e => {
    e.preventDefault();
    if ($("send").disabled) return;
    const mode = $("mode").value;
    if (!mode || (mode === "all" && directoryWarning())) return;
    const lockedVer = reply && (reply.refVersionId || reply.record?.version) ? String(reply.refVersionId || reply.record.version) : "";
    const data = {
      action: "send",
      text: $("text").value.trim(),
      ...(reply ? { replyTo: reply.id, ...(lockedVer ? { refMessageId: reply.id, refVersionId: lockedVer } : {}) } : {}),
    };
    if (mode === "silent") { void write(data); return; }
    const people = mode === "all" ? room.participants : recipients(targets);
    if (mode === "all") data.broadcast = true;
    data.targets = people.map(p => p.id);
    const pinned = pinRecipients(people);
    if (!pinned) return;
    Object.assign(data, pinned);
    void write(data);
  };

  $("mode").onchange = () => {
    if ($("mode").value !== "target") { targets = []; selectedRefs = undefined; }
    composer();
    if ($("mode").value === "target") choose(false);
  };
  $("text").oninput = () => { syncCurrentDraftSnapshot(); composer(); };
  $("text").addEventListener?.("focus", notifyParentDraftDirty);
  $("text").addEventListener?.("blur", notifyParentDraftDirty);
  window.addEventListener?.("beforeunload", syncCurrentDraftSnapshot);

  // Draggable composer height resizer with localStorage persistence
  (function initComposerResizer() {
    const resizer = $("composerResizer");
    const box = $("text");
    if (!box) return;
    try {
      const savedH = Number(window.localStorage?.getItem(COMPOSER_HEIGHT_KEY) || 0);
      if (savedH >= 64 && savedH <= 520) box.style.height = savedH + "px";
    } catch { /* ignore */ }
    if (!resizer) return;
    resizer.addEventListener("dblclick", () => {
      box.style.height = "";
      try { window.localStorage?.removeItem(COMPOSER_HEIGHT_KEY); } catch { /* ignore */ }
    });
    resizer.addEventListener("mousedown", e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const startY = e.clientY;
      const startH = box.getBoundingClientRect().height || 68;
      resizer.classList.add("is-dragging");
      const onMove = mv => {
        const nextH = Math.max(64, Math.min(Math.round(window.innerHeight * 0.55), Math.round(startH + (startY - mv.clientY))));
        box.style.height = nextH + "px";
      };
      const onUp = () => {
        document.removeEventListener("mousemove", onMove);
        document.removeEventListener("mouseup", onUp);
        resizer.classList.remove("is-dragging");
        try {
          const finalH = Math.round(box.getBoundingClientRect().height);
          if (finalH >= 64) window.localStorage?.setItem(COMPOSER_HEIGHT_KEY, String(finalH));
        } catch { /* ignore */ }
      };
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp);
    });
  })();
  $("text").onkeydown = e => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("composer").requestSubmit();
    }
  };
  $("switch").onchange = e => { showChatView(); change(e.target.value); };
  $("filter").oninput = showGroups;
  async function toggleMemberMute(p) {
    if (!room || !ws || busy) return;
    const nextMuted = !p.muted;
    busy = true; composer();
    try {
      await request({ action: "mute_member", workspaceDir: ws, participantId: p.id, muted: nextMuted });
      busy = false;
      const tip = nextMuted
        ? "已将 " + shortMemberName(p) + " 设为免打扰（全群发自动跳过，显式 @ 点名仍可送达）。"
        : "已取消 " + shortMemberName(p) + " 的免打扰。";
      await read(false, tip, false, true);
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
      row.append(box, actions);
      $("people").append(row);
    }
    if (!room.participants?.length) $("people").append(make("p", "还没有已登记的成员，可点击「拉人进群」邀请。"));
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

  $("members").onclick = openMembersDialog;
  if ($("catchupBtn")) $("catchupBtn").onclick = () => void requestThreeLineCatchup();
  if ($("createGroupBtn")) $("createGroupBtn").onclick = () => void openCreateGroupDialog();
  if ($("topCreateGroupBtn")) $("topCreateGroupBtn").onclick = () => void openCreateGroupDialog();
  if ($("renameGroupBtn")) $("renameGroupBtn").onclick = openRenameGroupDialog;
  if ($("dissolveGroupBtn")) $("dissolveGroupBtn").onclick = openDissolveGroupDialog;
  $("pick").onclick = () => choose(false);
  $("invite").onclick = () => choose(true);
  $("cancel").onclick = () => $("dialog").close();
  $("cancelReply").onclick = () => { reply = null; composer(); };
  $("earlier").onclick = () => read(true);
  $("refresh").onclick = () => {
    void loadMobileDevices();
    if (ws) void read(false, "", false, true);
    else void initialize();
  };
  $("retryDirectory").onclick = () => read(false, "", false, true);

  // Live SSE event stream: zero manual refreshing for messages, read receipts, members & UI hot-updates.
  let sseSource = null, sseTimer = null, sseDirty = false, sseDirtyProjects = false, uiReloadPending = false;
  const isEditingComposer = () => {
    const active = document.activeElement;
    if (!active) return false;
    const tag = String(active.tagName || "").toUpperCase();
    return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || Boolean(active.isContentEditable);
  };
  function maybeAutoReloadUi() {
    if (!uiReloadPending) return;
    if (busy || pending || $("dialog").open || $("reportPanel")?.open || isEditingComposer() || $("text").value.trim()) return;
    uiReloadPending = false;
    try { location.reload(); } catch { /* ignore */ }
  }
  function scheduleLiveSync(refreshProjects = false) {
    sseDirty = true;
    if (refreshProjects) sseDirtyProjects = true;
    if (sseTimer) return;
    sseTimer = setTimeout(() => {
      sseTimer = null;
      if (!sseDirty) return;
      if (!ws || busy || pending || $("dialog").open || $("reportPanel")?.open) return;
      const needProjects = sseDirtyProjects;
      sseDirty = false;
      sseDirtyProjects = false;
      void read(false, "", true, needProjects);
    }, 180);
  }
  function flushDeferredLiveSync() {
    if (uiReloadPending) { maybeAutoReloadUi(); return; }
    if (sseDirty && ws && !busy && !pending && !$("dialog").open && !$("reportPanel")?.open) {
      scheduleLiveSync(sseDirtyProjects);
    }
  }
  if ($("dialog")) $("dialog").addEventListener?.("close", flushDeferredLiveSync);
  if (typeof document.addEventListener === "function") {
    document.addEventListener("focusout", () => { setTimeout(maybeAutoReloadUi, 260); });
  }
  function connectRoomSse() {
    if (typeof EventSource !== "function" || sseSource) return;
    try {
      const es = new EventSource("/api/workbench-v2/events");
      sseSource = es;
      let openedOnce = false;
      es.onopen = () => {
        if ($("refresh")) $("refresh").textContent = "实时同步";
        if (openedOnce) scheduleLiveSync(true);
        openedOnce = true;
      };
      es.onerror = () => {
        if ($("refresh")) $("refresh").textContent = "重连中…";
      };
      const onRoomEvent = () => scheduleLiveSync(true);
      es.addEventListener("room.updated", onRoomEvent);
      es.addEventListener("session.message_sent", onRoomEvent);
      es.addEventListener("session.message_queued", onRoomEvent);
      es.addEventListener("session.message_injected", onRoomEvent);
      es.addEventListener("session.delivery_acked", onRoomEvent);
      es.addEventListener("shell.updated", onRoomEvent);
      es.addEventListener("state.changed", () => scheduleLiveSync(false));
      es.addEventListener("ui.updated", () => {
        uiReloadPending = true;
        maybeAutoReloadUi();
      });
      window.addEventListener?.("beforeunload", () => { try { es.close(); } catch { /* ignore */ } });
    } catch { /* EventSource optional */ }
  }

  // Event-driven sync when returning to tab (no polling timers)
  document.addEventListener("visibilitychange", () => {
    const feed = $("feed");
    if (!document.hidden && !directTarget && room && !pending && !busy && Date.now() - lastSyncAt > 15000 &&
        messages.length === room.messages?.length && !$("dialog").open && !$("reportPanel").open &&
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
      } else if (msg.type === "exo:selectRoom") {
        selectRoomFromHost(msg.workspaceDir || "@all");
      }
    });
  }

  async function initialize() {
    const seq = ++era;
    pending = true; composer();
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
    } catch (e) {
      if (seq === era) notify("读取群聊列表失败。" + e.message + " 请刷新。");
    } finally {
      if (seq === era) { pending = false; composer(); flushDeferredLiveSync(); }
    }
  }
  initialize();
  connectRoomSse();
  window.addEventListener?.("beforeunload", () => { if (liveClockTimer && typeof clearTimeout === "function") clearTimeout(liveClockTimer); });
}
