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
.heading{position:relative;z-index:20;border-bottom:1px solid var(--line);padding:6px 14px;min-height:44px;background:var(--paper);flex-shrink:0;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:nowrap}
.heading-main{display:flex;align-items:center;gap:8px;min-width:0;flex:1 1 auto}
.heading-main h2{font-size:15.5px;line-height:1.25;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.header-count-pill{display:inline-flex;align-items:center;border-radius:999px;font-size:11.5px;line-height:1.3;padding:2px 8px;background:var(--soft);color:var(--muted);border:1px solid var(--line);white-space:nowrap;flex-shrink:0;cursor:pointer;max-width:220px;overflow:hidden;text-overflow:ellipsis}
.header-count-pill:hover{background:var(--pale);color:var(--main);border-color:var(--line-strong)}
.heading-actions{display:flex;align-items:center;gap:6px;flex-shrink:0;flex-wrap:nowrap}
.compact-btn{padding:4px 10px;font-size:12.5px;line-height:1.35;border-radius:8px;white-space:nowrap;flex-shrink:0}
.invite-btn{border-color:var(--line-strong);color:var(--main);background:var(--pale);font-weight:600}
.invite-btn:hover:not(:disabled){background:var(--main);color:var(--btn)}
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
#notice{font-size:13px;padding:7px 16px;color:var(--warn);background:var(--warm);border-bottom:1px solid var(--line);flex-shrink:0}
#notice:empty{display:none}
.catchup-bar{padding:10px 18px;background:var(--pale);border-bottom:1px solid var(--line-strong);display:grid;gap:6px;flex-shrink:0}
.catchup-item{display:flex;align-items:baseline;gap:8px;width:100%;text-align:left;padding:6px 10px;border-radius:8px;background:var(--paper);border:1px solid var(--line);font-size:13px}
.catchup-item:hover:not(:disabled){border-color:var(--main);background:var(--soft)}
article.msg.needs-human{border-left:3.5px solid var(--warn);padding-left:12px;background:var(--warm);border-radius:0 10px 10px 0;margin:6px 0}
article.msg.flash-highlight{background:var(--pale);border-radius:10px;padding-inline:10px;transition:background .6s ease}
#feed{overflow-y:auto;overflow-x:hidden;flex:1 1 auto;min-height:0;padding:14px 20px 18px;scrollbar-width:thin;overscroll-behavior:contain;background:var(--bg)}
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
.quote-box{display:flex;align-items:center;gap:8px;padding:5px 10px;border-left:3px solid var(--line-strong);background:var(--soft);border-radius:0 7px 7px 0;margin-top:6px;font-size:12.5px;color:var(--muted)}
.quote-thumb{width:28px;height:28px;border-radius:5px;object-fit:cover;flex-shrink:0;border:1px solid var(--line);background:var(--paper)}
.quote-text{min-width:0;flex:1 1 auto;overflow:hidden;text-overflow:ellipsis}
.quote-box button{white-space:nowrap;flex-shrink:0}
.detail{padding:7px 11px;border-left:3px solid var(--line);margin-top:7px;font-size:13px;white-space:pre-wrap;background:var(--soft);border-radius:0 8px 8px 0}

/* Message attachments */
.msg-attachments{display:flex;flex-wrap:wrap;gap:8px;margin:6px 0 4px;align-items:flex-start}
.msg-img-link{display:inline-grid;gap:3px;text-decoration:none;border:1px solid var(--line);border-radius:10px;padding:4px;background:var(--paper);max-width:min(360px,100%)}
.msg-img-link:hover{border-color:var(--main)}
.msg-img-preview{display:block;max-height:220px;max-width:100%;border-radius:8px;object-fit:contain;background:var(--soft)}
.msg-img-cap{font-size:11.5px;color:var(--muted);padding:0 3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:340px}
.msg-file-chip{display:inline-flex;align-items:center;gap:6px;padding:5px 10px;border-radius:8px;border:1px solid var(--line);background:var(--soft);color:var(--ink);font-size:12.5px;text-decoration:none;max-width:100%}
.msg-file-chip:hover{background:var(--pale);border-color:var(--main);color:var(--main)}
.msg-file-ext{font-size:10.5px;font-weight:700;padding:1px 5px;border-radius:5px;background:var(--paper);border:1px solid var(--line);color:var(--main);text-transform:uppercase;flex-shrink:0}

/* Compact read-receipt summary line (read allowed without reply) */
.msg-footer{position:relative;display:flex;align-items:flex-start;justify-content:space-between;gap:8px;margin-top:4px;min-height:24px}
.msg-footer-main{flex:1 1 auto;min-width:0}
.quiet-meta{font-size:12px;color:var(--muted);line-height:1.5;display:inline-block;padding:2px 0}
.msg-quiet-actions{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;opacity:.52;transition:opacity .15s}
article.msg:hover .msg-quiet-actions,article.msg:focus-within .msg-quiet-actions{opacity:1}
.msg-quiet-actions .link{font-size:12px;color:var(--muted);padding:2px 6px}
.msg-quiet-actions .link:hover:not(:disabled){color:var(--main)}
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
.att-chip{display:inline-flex;align-items:center;gap:6px;padding:3px 7px 3px 4px;border-radius:8px;background:var(--soft);border:1px solid var(--line);font-size:12px;color:var(--ink);white-space:nowrap;flex-shrink:0;max-width:220px}
.att-thumb{width:28px;height:28px;border-radius:5px;object-fit:cover;background:var(--paper);border:1px solid var(--line);flex-shrink:0}
.att-chip-name{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:136px}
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
#count{font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
#count.is-over{color:var(--warn);font-weight:600}
.send-split{position:relative;display:inline-flex;align-items:stretch;flex-shrink:0}
.send-main{border-radius:9px 0 0 9px;padding:5px 12px;font-size:13px;white-space:nowrap;max-width:210px;overflow:hidden;text-overflow:ellipsis}
.send-chevron{border-radius:0 9px 9px 0;border-left:1px solid rgba(255,255,255,.34);padding:5px 9px;font-size:12px;line-height:1;display:inline-flex;align-items:center;justify-content:center;opacity:1;cursor:pointer}
.send-mode-menu{bottom:calc(100% + 6px);right:0;min-width:250px;z-index:50}
.send-mode-item{display:grid;gap:2px;text-align:left;width:100%;border:0;background:transparent;border-radius:8px;padding:7px 10px;color:var(--ink)}
.send-mode-item:hover:not(:disabled){background:var(--pale);color:var(--main)}
.send-mode-item[aria-checked="true"]{background:var(--pale);color:var(--main)}
.send-mode-item strong{font-size:13px;font-weight:650}
.send-mode-item small{font-size:11.5px;color:var(--muted)}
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
          <button id="invite" type="button" class="invite-btn compact-btn" disabled>拉人进群</button>
          <div class="menu-wrap">
            <button id="roomMenuBtn" type="button" class="compact-btn" aria-haspopup="menu" aria-expanded="false" aria-controls="roomMenu">群设置 ⋯</button>
            <div id="roomMenu" class="popover-menu header-menu" role="menu" hidden>
              <button id="members" type="button" class="menu-item" role="menuitem" disabled>成员列表</button>
              <button id="catchupBtn" type="button" class="menu-item" role="menuitem" disabled title="按需提炼最多 3 句关键进展，点击直达原话">三句速览</button>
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
      <div id="feed" role="region" aria-label="群聊记录" tabindex="0">
        <button id="earlier" type="button" hidden>查看更早消息</button>
        <div id="list"></div>
        <div id="empty" class="sub"></div>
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
            <input id="attachInput" type="file" multiple hidden accept="image/png,image/jpeg,image/webp,image/gif,.pdf,.md,.txt,.json,.csv,.cdxml,.cdx">
            <button id="attachBtn" type="button" class="tool-btn" title="添加图片或文件（也支持直接粘贴截图或拖拽文件）"><svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 7.5 7.6 13.4a3.5 3.5 0 0 1-5-5l6.4-6.4a2.3 2.3 0 0 1 3.3 3.3L6 11.6a1.1 1.1 0 1 1-1.6-1.6l5.4-5.4"/></svg><span>附件</span></button>
            <button id="pick" type="button" class="tool-btn" title="点名群成员">@</button>
            <span class="small" id="count" aria-live="polite"></span>
          </div>
          <div class="send-split">
            <button id="send" class="primary send-main" type="submit">通知全群 AI</button>
            <button id="sendSplitBtn" class="primary send-chevron" type="button" aria-haspopup="menu" aria-expanded="false" aria-controls="sendModeMenu" title="切换发送模式（通知全群 AI / 不叫醒 AI）">▾</button>
            <div id="sendModeMenu" class="popover-menu send-mode-menu" role="menu" hidden>
              <button id="modeOptAll" type="button" class="send-mode-item" role="menuitemradio" aria-checked="true">
                <strong>通知全群 AI</strong>
                <small>群里所有活跃 AI 都会收到并回复</small>
              </button>
              <button id="modeOptSilent" type="button" class="send-mode-item" role="menuitemradio" aria-checked="false">
                <strong>不叫醒 AI（人聊 / 留备忘）</strong>
                <small>只发给人看或记在群里，不唤醒任何 AI，不耗额度</small>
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
  const DRAFT_ROOM_PREFIX = "exo.room.draft.v3:";
  const COMPOSER_HEIGHT_KEY = "exo.room.composerHeight.v2";
  const ZERO_WIDTH_RE = /[\u200B-\u200D\uFEFF\u2060\u00AD]/g;
  const visibleText = s => String(s || "").replace(ZERO_WIDTH_RE, "").trim();
  const MIN_COMPOSER_H = 40;
  const MAX_COMPOSER_H = 260;
  const DEFAULT_COMPOSER_H = 44;
  const MAX_ATTACHMENTS = 6;
  const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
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
      attachments: Array.isArray(v.attachments) ? v.attachments : [],
      mode: typeof v.mode === "string" ? v.mode : "all",
    };
  }
  function isNonEmptyDraft(v) {
    return Boolean(v && (v.text || v.reply || (Array.isArray(v.targets) && v.targets.length) || (Array.isArray(v.attachments) && v.attachments.length)));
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
      const dialogOpen = Boolean($("dialog")?.open);
      const reportOpen = Boolean($("reportPanel") && !$("reportPanel").hidden && $("reportPanel").open !== false);
      const hasDraft = Boolean(visibleText($("text")?.value)) || getRoomAttachments(ws).length > 0 || getRoomUploadingCount(ws) > 0 ||
        document.activeElement === $("text") || dialogOpen || reportOpen;
      if (hasDraft === lastReportedDraftDirty) return;
      lastReportedDraftDirty = hasDraft;
      window.parent.postMessage({ type: "exo:roomDraftDirty", dirty: hasDraft }, url.origin || "*");
    } catch { /* ignore */ }
  }
  let groups = [], overviewDirectory = [], mobileDevices = [];
  let ws = "", room = null, messages = [], cursor = null, era = 0, pending = false, pendingBlocking = false, busy = false;
  let readAbortController = null;
  let targets = [], manualTargets = [], boundMentions = [], selectedRefs, reply = null, replySilent = false, defaultSendMode = "all";
  let userPinnedComposerHeight = 0;
  let isImeComposing = false, lastCompositionEndMs = 0;
  let allowUnknownMentionBroadcastForText = "";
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
    if (Math.abs(delta) > 0.5) feed.scrollTop += delta;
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
  function closeAllPopovers() {
    if ($("roomMenu")) $("roomMenu").hidden = true;
    if ($("roomMenuBtn")) $("roomMenuBtn").setAttribute("aria-expanded", "false");
    if ($("sendModeMenu")) $("sendModeMenu").hidden = true;
    if ($("sendSplitBtn")) $("sendSplitBtn").setAttribute("aria-expanded", "false");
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
      const inMentionZone = target && ($("mentionPopup")?.contains?.(target) || $("pick")?.contains?.(target) || $("unknownMentionPick")?.contains?.(target) || $("text")?.contains?.(target));
      if (!inRoomMenu && $("roomMenu") && !$("roomMenu").hidden) {
        $("roomMenu").hidden = true;
        $("roomMenuBtn")?.setAttribute("aria-expanded", "false");
      }
      if (!inSendMenu && $("sendModeMenu") && !$("sendModeMenu").hidden) {
        $("sendModeMenu").hidden = true;
        $("sendSplitBtn")?.setAttribute("aria-expanded", "false");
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
  function humanSenderName(rawName, fromId) {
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

  async function request(body, externalSignal = null) {
    const timeoutMs = body.action === "send" || body.action === "join" ? 90000 : 20000;
    const res = await fetch("/api/exoskeleton/project-room", {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      cache: "no-store", redirect: "error",
      signal: buildRequestSignal(timeoutMs, externalSignal),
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
      if (att.kind === "image" && isSafeUploadUrl(att.url)) {
        const img = make("img", null, "att-thumb");
        img.src = att.url;
        img.alt = att.name || "图片";
        chip.append(img);
      } else {
        const ext = String(att.name || "").split(".").pop()?.slice(0, 6) || "FILE";
        chip.append(make("span", ext, "msg-file-ext"));
      }
      const nameEl = make("span", att.name || "附件", "att-chip-name");
      nameEl.title = (att.name || "附件") + (att.size ? " (" + formatBytes(att.size) + ")" : "");
      chip.append(nameEl);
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
        if (sameWs(ws, originWs)) notify("「" + (file.name || "附件") + "」超过 10MB 上限，未上传。");
        continue;
      }
      deltaRoomUploadingCount(originWs, 1);
      if (sameWs(ws, originWs)) composer();
      try {
        const dataBase64 = await readFileAsBase64(file);
        const extGuess = file.type?.includes("png") ? ".png"
          : file.type?.includes("jpeg") ? ".jpg"
          : file.type?.includes("webp") ? ".webp"
          : file.type?.includes("gif") ? ".gif" : "";
        const name = file.name || ("截图-" + new Date().toTimeString().slice(0, 8).replace(/:/g, "") + (extGuess || ".png"));
        const res = await fetch("/api/exoskeleton/project-room/upload", {
          method: "POST", mode: "same-origin", cache: "no-store", redirect: "error",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, mime: file.type || "", dataBase64 }),
          signal: AbortSignal.timeout(30000),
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
    $("directTitle").textContent = humanSenderName(member.name, member.id);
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
    const warning = directoryWarning();
    const hint = warning || room?.directoryNote || "";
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
    const n = room?.participants?.length || 0;
    const mutedCount = (room?.participants || []).filter(p => p.muted).length;
    if ($("audience")) {
      $("audience").textContent = !mode ? "" : mode === "silent" ? "仅人聊/留备忘，不叫醒 AI" :
        mode === "all" ? (n ? ("全群 " + n + " 人" + (mutedCount > 0 ? "（跳过 " + mutedCount + " 静音）" : "")) : "暂无成员") :
        selected.map(shortMemberName).join("、");
    }
    if ($("modeOptAll")) $("modeOptAll").setAttribute("aria-checked", String(mode === "all" || (mode === "target" && defaultSendMode === "all")));
    if ($("modeOptSilent")) $("modeOptSilent").setAttribute("aria-checked", String(mode === "silent"));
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
        $("count").textContent = mutedCount > 0 ? ("全群 " + n + " 人（自动跳过 " + mutedCount + " 静音）") : ("全群 " + n + " 人 · Enter 发送");
      } else {
        $("count").textContent = "Enter 发送 · Shift+Enter 换行";
      }
    }
    let sendLabel = "通知全群 AI";
    if (busy) sendLabel = "发送中…";
    else if (curUploading > 0) sendLabel = "上传中…";
    else if (!mode) sendLabel = "请先刷新";
    else if (mode === "silent") sendLabel = "仅留群不叫醒";
    else if (mode === "target") {
      if (selected.length === 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = "发给 @" + (nm.length > 10 ? nm.slice(0, 9) + "…" : nm) + " (1人)";
      } else if (selected.length > 1) {
        const nm = uniqueMentionLabel(selected[0]);
        sendLabel = "发给 @" + (nm.length > 8 ? nm.slice(0, 7) + "…" : nm) + " (" + selected.length + "人)";
      } else sendLabel = "点名发送";
    } else {
      sendLabel = "通知全群 AI";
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

  function extractConclusionPreview(rawText) {
    const text = String(rawText || "");
    const lines = text.split(/\r?\n/);
    const picked = [];
    let chars = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!picked.length && !line.trim()) continue;
      if (/^\s*```/.test(line)) {
        if (picked.length > 0) break;
        return text.slice(0, 190) + "…";
      }
      if (picked.length >= 4 || (picked.length > 0 && chars + line.length > 220)) break;
      picked.push(line);
      chars += line.length + 1;
    }
    const joined = picked.join("\n").trim();
    if (!joined) return text.slice(0, 190) + "…";
    if (joined.length > 220) return joined.slice(0, 210) + "…";
    return joined + "…";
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
    const isMine = Boolean(m.self || m.fromId === "owner");
    const from = isMine ? "机主" : humanSenderName(m.from, m.fromId);
    const senderMember = !isMine ? findMemberById(m.fromId, "", from) : null;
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
          return p ? [p.id, p.active, p.busy, p.liveState, p.activityText, p.typicalReplySec] : [t.id];
        })
      : [];
    const hasWaitingHost = people.some(t => t && (t.status === "等待原会话接入" || t.deliveryState === "waiting_host"));
    const bgSig = hasWaitingHost ? [codexBgState.loaded, codexBgState.enabled, codexBgState.running, codexBgState.busy] : null;
    const activeWorkHit = m.nextWork
      ? Boolean((room?.activeWork || []).some(w => w.participantId === m.fromId && w.messageId === m.id))
      : false;
    return JSON.stringify([
      m.id, m.at, m.kind, m.from, authorLabel, m.fromId, m.title, m.text, m.detail || "", m.replyTo,
      linked ? [linkedFrom, String(linked.text || "").slice(0, 96), linkedImg?.url || ""] : null,
      m.needsHuman, m.milestone, m.broadcast,
      m.attachments || null,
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
    const isMine = m.self || m.fromId === "owner";
    const row = make("article", null, "msg" + (isMine ? " mine" : "") + (m.needsHuman ? " needs-human" : ""));
    row.dataset.msgId = m.id || "";
    const from = isMine ? "机主" : humanSenderName(m.from, m.fromId);
    const senderMember = !isMine ? findMemberById(m.fromId, "", from) : null;
    const authorLabel = resolveMessageAuthorLabel(isMine, senderMember, from);
    const senderHost = senderMember?.hostId || "";
    const senderInfo = hostInfo(senderHost);

    const avBtn = button(isMine ? "我" : avatarText(from, senderHost), () => {
      if (senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "avatar-btn " + (isMine ? "" : senderInfo.cls));
    avBtn.disabled = isMine || !senderMember;
    avBtn.title = isMine ? "机主本人" : "查看 " + authorLabel + " 原会话上下文";

    const card = make("div", null, "grow");
    const header = make("div", null, "flex");
    const nameBtn = button(authorLabel, () => {
      if (senderMember) void openDirectView(senderMember, { messageId: m.id });
    }, "msg-author");
    nameBtn.disabled = isMine || !senderMember;
    nameBtn.title = isMine ? "机主本人" : (authorLabel + (senderHost ? (" · " + senderInfo.label) : ""));
    header.append(nameBtn);
    if (!isMine && senderHost && from.toLowerCase() !== senderInfo.short.toLowerCase()) {
      header.append(make("span", senderInfo.short, "host-pill " + senderInfo.cls));
    }
    if (m.needsHuman) header.append(make("span", "待你指示", "badge warn"));
    else if (m.milestone) header.append(make("span", "里程碑", "badge ok"));
    header.append(make("small", clock(m.at)), make("span", null, "grow"));
    if (m.needsHuman && !isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      header.append(button("回复指示", () => startReplyTo(m), "side-action-btn"));
    } else if (!isMine && senderMember && room?.participants?.some(p => p.id === senderMember.id && p.canSend)) {
      header.append(button("@Ta", () => insertMentionIntoComposer(room.participants.find(p => p.id === senderMember.id), true), "link small"));
    }
    header.append(button("回复", () => startReplyTo(m), "link small"));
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
    const msgAttachments = Array.isArray(m.attachments) ? m.attachments : [];
    const isAttachmentOnlyPlaceholder = msgAttachments.length > 0 && /^\[发送了\s*\d+\s*个附件：[^\]]*\]$/.test(String(m.text || "").trim());
    if (!isAttachmentOnlyPlaceholder) {
      const rawText = String(m.text || "");
      const original = make("div", rawText, "body");
      if (shouldCollapseLongBody(rawText)) {
        const more = make("details");
        more.dataset.fulltext = m.id;
        const fullSet = roomOpenSet(expandedFullTextByRoom, ws);
        if (fullSet.has(m.id)) more.open = true;
        more.ontoggle = () => {
          if (!more.isConnected) return;
          if (more.open) fullSet.add(m.id);
          else fullSet.delete(m.id);
        };
        more.append(make("summary", "展开完整原文 · " + rawText.length + " 字"), original);
        card.append(make("div", extractConclusionPreview(rawText), "body"), more);
      } else card.append(original);
    }

    if (typeof m.detail === "string" && m.detail.trim()) {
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

    // Inline clickable image previews & file chips for message attachments
    if (msgAttachments.length > 0) {
      const attWrap = make("div", null, "msg-attachments");
      for (const att of msgAttachments) {
        if (!att || typeof att !== "object") continue;
        const safeUrl = isSafeUploadUrl(att.url) ? att.url : "";
        const attName = String(att.name || "附件");
        if (att.kind === "image" && safeUrl) {
          const link = make("a", null, "msg-img-link");
          link.href = safeUrl;
          link.target = "_blank";
          link.rel = "noopener noreferrer";
          link.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "") + " · 点击新窗口查看原图";
          const img = make("img", null, "msg-img-preview");
          img.src = safeUrl;
          img.alt = attName;
          img.loading = "lazy";
          link.append(img, make("span", attName, "msg-img-cap"));
          attWrap.append(link);
        } else {
          const ext = attName.includes(".") ? attName.split(".").pop().slice(0, 6) : "FILE";
          const chip = safeUrl ? make("a", null, "msg-file-chip") : make("span", null, "msg-file-chip");
          if (safeUrl) {
            chip.href = safeUrl;
            chip.target = "_blank";
            chip.rel = "noopener noreferrer";
          }
          chip.title = attName + (att.size ? " (" + formatBytes(att.size) + ")" : "");
          chip.append(
            make("span", ext, "msg-file-ext"),
            make("span", attName),
            ...(att.size ? [make("small", formatBytes(att.size))] : []),
          );
          attWrap.append(chip);
        }
      }
      if (attWrap.childNodes.length) card.append(attWrap);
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
            const act = liveP?.activityText || "正在运行处理任务";
            whatText = isUnconfirmed
              ? ("正在忙（" + act + "），交接待确认")
              : isQueued ? ("正在忙（" + act + "），你的消息已排队") : ("正在干活：" + act);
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
      head.append(make("small", "速览生成失败：" + e.message), button("关闭", () => { bar.hidden = true; }, "link small"));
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
    const segments = [];
    let pendingNoise = [];
    const flushNoise = () => {
      if (!pendingNoise.length) return;
      const key = "fold:" + (pendingNoise[0].id || String(segments.length));
      segments.push({ type: "fold", key, items: pendingNoise });
      pendingNoise = [];
    };
    for (const m of messages) {
      if (isProcessNoiseMessage(m)) {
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
    renderActiveWorkBar();
    showGroups();
    if (directTarget) renderDirectView();
    scheduleLiveClockTick();
  }

  async function read(older = false, message = "", quiet = false, refreshProjects = false, forceBottom = false) {
    if (!ws || busy) return;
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
    const feed = $("feed"), bottom = feed.scrollHeight - feed.scrollTop - feed.clientHeight;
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
      const hadPrevMessages = messages.length > 0;
      const anchor = hadPrevMessages ? captureReadAnchor(feed) : null;
      const hasOpenFullText = Boolean(feed.querySelector("details[data-fulltext][open]"));
      const wasNearBottom = bottom < 50;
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
        } else {
          messages = data.messages;
          cursor = data.nextCursor;
        }
        contextCache.delete(ws);
      }
      render(); composer();
      if (older) {
        if (!restoreReadAnchor(feed, anchor)) feed.scrollTop += feed.scrollHeight - oldHeight;
      } else if (!hadPrevMessages || forceBottom) {
        feed.scrollTop = feed.scrollHeight;
      } else if (wasNearBottom && !hasOpenFullText) {
        feed.scrollTop = feed.scrollHeight;
      } else {
        restoreReadAnchor(feed, anchor);
      }
    } catch (e) {
      if (seq !== era || reqSignal?.aborted || e?.name === "AbortError") return;
      notify([message, "刷新失败。" + e.message].filter(Boolean).join(" "));
      if (!room) $("empty").textContent = "尚未取得本群消息，请刷新。";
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
    manualTargets = Array.isArray(saved?.manualTargets) ? saved.manualTargets.slice() : [];
    boundMentions = Array.isArray(saved?.boundMentions) ? saved.boundMentions.slice() : [];
    textBoundMentionIds.clear();
    autoInsertedMentionTags.clear();
    hideUnknownMentionNotice();
    selectedRefs = saved?.selectedRefs;
    reply = saved?.reply || null;
    replySilent = Boolean(saved?.replySilent);
    defaultSendMode = saved?.defaultSendMode === "silent" ? "silent" : "all";
    if (ws && !pendingAttachmentsByRoom.has(normWsKey(ws)) && Array.isArray(saved?.attachments) && saved.attachments.length) {
      setRoomAttachments(ws, saved.attachments);
    }
    pickInsertedSpan = null;
    closeMentionPopup();
    closeAllPopovers();
    $("text").value = saved?.text || "";
    if ($("mode")) $("mode").value = saved?.mode || defaultSendMode;
    autoGrowTextarea();
    room = null; messages = []; cursor = null; lastRoomSnapshotSig = ""; loadedOlderPrefix = false; notify("");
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
        hideUnknownMentionNotice();
        closeMentionPopup();
        autoGrowTextarea();
        draftDirtyRooms.delete(normWsKey(body.workspaceDir));
        writeRoomDraftToStorage(body.workspaceDir, null);
        notifyParentDraftDirty();
      }
      feedback = result.partial ? (action.action === "join" && message.targets?.[0]?.retryAllowed ?
        "邀请未送达，已保留原记录。恢复后可重新邀请。" : "部分投递未确认，请逐人查看收件详情。") : action.action === "join" ?
        "已记录拉人并同步本群上下文，对方是否已读签收请查看回执。" : "已发布到「" + groupTitle(room) + "」。";
      if (result.error) feedback += " " + result.error;
      if (!messages.some(x => x.id === message.id)) messages.push(message);
      render(); $("feed").scrollTop = $("feed").scrollHeight;
      notify(feedback);
    } catch (e) {
      if (e.reason === "roster_changed" || e.reason === "directory_incomplete") {
        attempts.delete(key);
        feedback = e.reason === "directory_incomplete" ? "未取得完整名单，未投递。草稿已保留。" : e.message + " 草稿已保留。";
      } else feedback = "操作尚未确认。" + e.message + " 请先刷新核对，原样重试会保留请求号。";
    } finally {
      busy = false; composer(); showGroups();
      if (succeeded) {
        // Fast non-blocking background reconciliation so composer stays immediately usable while async delivery progresses.
        void read(false, feedback, true, true, true);
      } else {
        await read(false, feedback, false, true, true);
      }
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
      ...(cleanAttachments.length ? { attachments: cleanAttachments } : {}),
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
  });
  window.addEventListener?.("beforeunload", () => syncCurrentDraftSnapshot(false));

  // Native clipboard image paste (Ctrl+V) & file drag-and-drop & attach button
  const handleComposerPaste = e => {
    const dt = e?.clipboardData;
    if (!dt) return;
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
    if (!files.length) return;
    const plain = typeof dt.getData === "function" ? dt.getData("text/plain") : "";
    if (!plain) e.preventDefault?.();
    void uploadRoomFiles(files);
  };
  $("text").addEventListener?.("paste", handleComposerPaste);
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
    $("composer").classList.remove("is-dragover");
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
  };
  $("earlier").onclick = () => read(true);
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

  function showRoomUiUpdateBanner() {
    const btn = $("roomUiUpdateBtn");
    if (btn) btn.hidden = false;
  }
  if ($("roomUiUpdateBtn")) {
    $("roomUiUpdateBtn").onclick = () => {
      try { location.reload(); } catch { /* ignore */ }
    };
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
    if (sseDirty && ws && !busy && !pending && !$("dialog").open && !$("reportPanel")?.open) {
      scheduleLiveSync(sseDirtyProjects);
    }
  }
  if ($("dialog")) $("dialog").addEventListener?.("close", flushDeferredLiveSync);
  if ($("reportPanel")) {
    $("reportPanel").addEventListener?.("close", () => {
      notifyParentDraftDirty();
      flushDeferredLiveSync();
    });
  }

  function handleRoomSseEvent(eventName, payload) {
    if (!eventName) return;
    lastParentSseAt = Date.now();
    if (parentPongTimeout) { clearTimeout(parentPongTimeout); parentPongTimeout = null; }
    if (eventName === "sse.open" || eventName === "sse.status" || eventName === "sse.pong") {
      if ($("refresh")) $("refresh").textContent = (payload && payload.connected === false) ? "重连中…" : "实时同步";
      if (payload && payload.reconnect) scheduleLiveSync(true);
      return;
    }
    if (eventName === "sse.error") {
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
    if (eventName === "ui.updated") {
      const targets = payload && Array.isArray(payload.targets) ? payload.targets : null;
      if (!targets || !targets.length || targets.includes("rooms") || targets.includes("all")) {
        showRoomUiUpdateBanner();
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
        "room.updated", "room.needs_human", "session.message_sent", "session.message_queued",
        "session.message_injected", "session.delivery_acked", "shell.updated", "state.changed", "ui.updated",
      ]) bindSse(evName);
    } catch { /* EventSource optional */ }
  }

  // Event-driven sync when returning to tab (no polling timers)
  document.addEventListener("visibilitychange", () => {
    const feed = $("feed");
    if (!document.hidden && isSameOriginEmbedded() && Date.now() - lastParentSseAt > 15000) {
      pingParentSse();
    }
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
      if (seq === era) notify("读取群聊列表失败。" + e.message + " 请刷新。");
    } finally {
      if (seq === era) { pending = false; pendingBlocking = false; composer(); flushDeferredLiveSync(); }
    }
  }
  initialize();
  connectRoomSse();
  window.addEventListener?.("beforeunload", () => {
    try { readAbortController?.abort(); } catch { /* ignore */ }
    if (sseSource) { try { sseSource.close(); } catch { /* ignore */ } sseSource = null; }
    if (sseTimer && typeof clearTimeout === "function") clearTimeout(sseTimer);
    if (parentPongTimeout && typeof clearTimeout === "function") clearTimeout(parentPongTimeout);
    if (parentHeartbeatTimer && typeof clearTimeout === "function") clearTimeout(parentHeartbeatTimer);
    if (liveClockTimer && typeof clearTimeout === "function") clearTimeout(liveClockTimer);
  });
}
