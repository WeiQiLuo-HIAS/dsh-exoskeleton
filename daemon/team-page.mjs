import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { teamPage } from "./team-page-client.mjs";

export function renderTeamPage(opts = {}) {
  const defaultWs = typeof opts?.defaultWorkspaceDir === "string" && opts.defaultWorkspaceDir.trim()
    ? opts.defaultWorkspaceDir.trim()
    : "";
  const initArg = defaultWs ? JSON.stringify(defaultWs) : "";
  return `<!doctype html>
<html lang="zh-Hans"><head>
<meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer"><title>协作进度 · 外骨骼</title>
<script>(function(){var q="";try{q=new URLSearchParams(location.search||"").get("theme")||""}catch(e){}var dark=false;try{dark=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches)}catch(e){}document.documentElement.setAttribute("data-theme",(q==="dark"||q==="light")?q:(dark?"dark":"light"));})();</script>
<style>
${renderCockpitTokenStyles()}
:root,html[data-theme="light"]{
  --paper:var(--exo-bg-canvas,#F8F7F4);
  --panel:var(--exo-bg-surface,#FFFFFF);
  --ink:var(--exo-ink-primary,#1C1B18);
  --sub:var(--exo-ink-secondary,#53514A);
  --line:var(--exo-border-hairline,rgba(28,27,24,.09));
  --leaf:var(--exo-brand-accent,#1E6B52);
  --pale:var(--exo-brand-accent-soft,rgba(30,107,82,.10));
  --rust:var(--exo-alert,#C43E35);
  --peach:var(--exo-amber-soft,rgba(180,105,14,.10));
  --accent:var(--exo-amber,#B4690E);
  --shadow:var(--exo-shadow-xs);
  color-scheme:light dark;
}
html[data-theme="dark"]{
  --paper:var(--exo-bg-canvas,#141513);
  --panel:var(--exo-bg-surface,#1C1E1B);
  --ink:var(--exo-ink-primary,#ECEAE4);
  --sub:var(--exo-ink-secondary,#A6A39B);
  --line:var(--exo-border-hairline,rgba(240,239,234,.10));
  --leaf:var(--exo-brand-accent,#2C8C6D);
  --pale:var(--exo-brand-accent-soft,rgba(44,140,109,.16));
  --rust:var(--exo-alert,#EC7D72);
  --peach:var(--exo-amber-soft,rgba(232,171,84,.14));
  --accent:var(--exo-amber,#E8AB54);
  --shadow:var(--exo-shadow-sm);
  color-scheme:dark;
}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.65 var(--exo-font-sans,"Segoe UI","Microsoft YaHei UI",system-ui,sans-serif);overflow-wrap:anywhere}
button,input,select{font:inherit;color:inherit;min-width:0}
button,select,a{cursor:pointer}
button,a{transition:background .14s ease;border:0}
button:focus-visible,a:focus-visible,summary:focus-visible,input:focus-visible,select:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
h1,h2,h3,p,ul{margin:0}a{color:var(--leaf);text-underline-offset:4px}
header,.sheet,footer{width:min(1240px,94vw);margin:auto}
header,.row,.titlebar{display:flex;align-items:center;flex-wrap:wrap;gap:12px;justify-content:space-between}
header{padding:20px 0;border-bottom:1px solid var(--line)}
.logo{display:inline-flex;align-items:center;gap:12px;text-decoration:none;font-weight:650;color:var(--ink);letter-spacing:.05em}
.logo svg{width:28px;height:28px;color:var(--leaf)}
.light,footer{font-size:13px;color:var(--sub)}
.titlebar{padding:28px 0 24px;align-items:flex-end}.titlebar>div{min-width:0;flex:1 1 360px}
h1{font-size:clamp(25px,2.7vw,36px);line-height:1.3;letter-spacing:-.025em}
#project{margin-top:6px;max-width:60em;color:var(--sub);font-size:14px}
h2{font-size:22px;line-height:1.45}h3{font-size:16px}
button,.back,select,input{background:var(--panel);border-radius:9px;border:1px solid var(--line);padding:8px 14px;text-decoration:none}
select{width:100%}button:hover,.back:hover,.task:hover{background:var(--pale)}button:disabled{opacity:.6;cursor:progress}
#stamp{color:var(--sub);font:13px/1.4 "Segoe UI",sans-serif}
#notice{padding:14px 16px;border-radius:10px;background:var(--peach);color:var(--rust);margin-bottom:18px}
#notice:empty{display:none}
.grid{display:grid;grid-template-columns:minmax(245px,28%) minmax(0,1fr);gap:20px;align-items:start}
aside,.card,.top,.box{border:1px solid var(--line);border-radius:16px;background:var(--panel);box-shadow:var(--shadow)}
aside{padding:18px 14px;position:sticky;top:16px}
aside h3{padding:0 6px 12px}#search{width:100%;padding:9px 12px;margin-bottom:12px;background:var(--paper)}
#tabs{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 12px}#tabs button{font-size:13px;border:0;padding:6px 9px;color:var(--sub)}
#tabs .current{color:var(--leaf);background:var(--pale);font-weight:650}
#items{max-height:61vh;overflow-y:auto;scrollbar-width:thin;display:grid;align-content:start;gap:5px}
.task{text-align:left;border-radius:10px;padding:12px 10px;display:block;width:100%;border:1px solid transparent}
.task small,.mono{font:12px/1.7 Consolas,monospace;letter-spacing:.02em}
.task small{color:var(--sub);display:flex;justify-content:space-between;gap:6px}
.task strong{font-size:14px;line-height:1.5;font-weight:550;display:block;margin-top:5px}
.task[aria-current=true]{background:var(--pale);border-color:var(--leaf);color:var(--leaf)}
.task[aria-current=true] small{color:inherit}
#focus{min-width:0;display:grid;gap:16px}
.top,.card{padding:clamp(16px,2.25vw,30px)}
.top .mono{color:var(--leaf);font-weight:650}
.status{border-radius:16px;background:var(--pale);color:var(--leaf);font-weight:650;font-size:13px;padding:4px 12px;max-width:100%}
.warn{background:var(--peach);color:var(--rust)}.muted{background:var(--paper);color:var(--sub)}
.top h2{margin:12px 0;font-size:clamp(20px,2.15vw,28px)}
.next{border-top:1px solid var(--line);margin-top:18px;padding-top:16px}
.label{font-size:13px;color:var(--sub);margin-bottom:5px}
.metric{min-width:0}.metric strong{font-weight:600;line-height:1.5}
.facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px;margin-top:20px}
.alert{margin-top:18px;padding:14px;border-radius:10px;background:var(--peach);color:var(--rust)}
.evidence{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:14px}
.box{padding:16px}.box h3{margin-bottom:7px}
.item{padding:12px 0;border-top:1px solid var(--line)}
.item:first-of-type{border-top:0}
.item .light{margin-top:4px}.card>h3{margin-bottom:10px}
.note{white-space:pre-wrap;line-height:1.8;font-size:14px}
details{border-top:1px solid var(--line);padding:12px 0}
details:last-child{padding-bottom:0}summary{cursor:pointer;color:var(--leaf);font-weight:600}
pre{background:var(--paper);padding:14px;border-radius:10px;white-space:pre-wrap;overflow-wrap:anywhere;max-height:48vh;overflow:auto;font:14px/1.8 "Microsoft YaHei UI",sans-serif}
footer{padding:22px 0 44px}#choose{display:none}
#more{margin-top:10px;width:100%}
@media(max-width:800px){.grid{grid-template-columns:minmax(0,1fr);gap:14px}aside{position:static;padding:0;background:none;border:none;box-shadow:none}
#items,aside h3,#tabs,#search{display:none}#choose{display:block}.titlebar{padding:20px 0 14px}
header{padding:12px 0}header .light{display:none}}
@media(max-width:560px){.sheet,header,footer{width:92vw}.facts,.evidence{grid-template-columns:minmax(0,1fr);gap:12px}
.facts{gap:10px}.metric{border-top:1px solid var(--line);padding-top:9px}.metric .label{margin-bottom:0}.metric strong{font-size:14px}
.logo{font-size:14px}.back{font-size:13px;padding:7px 10px}.top .row{gap:6px}.card,.box,.top{border-radius:12px}}
</style></head><body>
<header><span class="logo"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round" aria-hidden="true"><path d="m13 3-10 6v14l10 6v-8l-4-2v-6l4-2zM19 3l10 6v14l-10 6v-8l4-2v-6l-4-2zM13 16h6"/></svg>外骨骼 <span class="light"> / 项目工作台</span></span>
<a id="back" class="back" href="/">返回工作台</a></header>
<main class="sheet"><div class="titlebar"><div><h1>协作进度</h1><p id="project">正在核对项目…</p></div>
<span class="row"><span id="stamp" aria-live="polite"></span><a class="back" id="room" hidden>项目群聊</a><button id="reload">刷新进度</button></span></div>
<div id="notice" role="alert"></div><div class="grid"><aside>
<h3>项目工单</h3><input id="search" type="search" aria-label="筛选工单" placeholder="搜索标题或编号">
<div id="tabs" aria-label="按状态筛选"></div><div id="items"></div>
<select id="choose" aria-label="选择工单"></select><button id="more" hidden>加载更多</button></aside>
<div id="focus" aria-live="polite"></div></div></main>
<footer>只读进度页 · 数据以最近一次同步为准。已读状态与独立验收结果分开记录。</footer>
<script>(${teamPage.toString()})(${initArg});</script></body></html>`;
}
