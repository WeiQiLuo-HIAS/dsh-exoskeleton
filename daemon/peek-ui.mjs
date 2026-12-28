/**
 * Lightweight desktop floating surfaces (`daemon/peek-ui.mjs`):
 *  - `GET /peek`: edge-docked translucent quick-chat & drop-to-run window (400x520)
 *  - `GET /corner-decision`: bottom-right translucent confirmation popup (360x220)
 * Pure Node ESM, zero external CDN/dependencies, zero colored emoji, <= 340 LOC.
 */

import { renderCockpitTokenStyles } from "./cockpit-styles-tokens.mjs";
import { installPeekComposer } from "./peek-attachments.mjs";

const BASE_THEME_CSS = `${renderCockpitTokenStyles()}
:root,html[data-theme="light"]{
  --bg:var(--exo-bg-canvas,#F8F7F4);
  --surface:var(--exo-bg-surface,#FFFFFF);
  --glass:rgba(248,247,244,.92);
  --glass-sub:rgba(242,240,235,.88);
  --text:var(--exo-ink-primary,#1C1B18);
  --sub:var(--exo-ink-secondary,#53514A);
  --muted:var(--exo-ink-tertiary,#76736A);
  --border:var(--exo-border-subtle,rgba(28,27,24,.12));
  --strong:var(--exo-border-strong,rgba(28,27,24,.16));
  --pri:var(--exo-action-primary-bg,#1E6B52);
  --pri-t:var(--exo-action-primary-ink,#FFFFFF);
  --green:var(--exo-ok,#1E6B52);
  --green-soft:var(--exo-ok-soft,rgba(30,107,82,.10));
  --red:var(--exo-alert,#C43E35);
  --red-soft:var(--exo-alert-soft,rgba(196,62,53,.09));
  --font:var(--exo-font-sans,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif);
}
html[data-theme="dark"]{
  --bg:var(--exo-bg-canvas,#141513);
  --surface:var(--exo-bg-surface,#1C1E1B);
  --glass:rgba(20,21,19,.92);
  --glass-sub:rgba(24,26,23,.88);
  --text:var(--exo-ink-primary,#ECEAE4);
  --sub:var(--exo-ink-secondary,#A6A39B);
  --muted:var(--exo-ink-tertiary,#7F7D76);
  --border:var(--exo-border-subtle,rgba(240,239,234,.14));
  --strong:var(--exo-border-strong,rgba(240,239,234,.18));
  --pri:var(--exo-action-primary-bg,#2C8C6D);
  --pri-t:var(--exo-action-primary-ink,#FFFFFF);
  --green:var(--exo-ok,#59C496);
  --green-soft:var(--exo-ok-soft,rgba(89,196,150,.14));
  --red:var(--exo-alert,#EC7D72);
  --red-soft:var(--exo-alert-soft,rgba(236,125,114,.14));
}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;font-family:var(--font);font-size:13.5px;line-height:1.5;color:var(--text);background:var(--bg);-webkit-font-smoothing:antialiased}
html[data-desktop-app="1"],html[data-desktop-app="1"] body{background:transparent}
button,input{font-family:inherit;font-size:inherit;color:inherit;background:none;border:none;outline:none}
button{cursor:pointer;transition:background-color .15s,opacity .15s,border-color .15s}
button:disabled{opacity:.45;cursor:not-allowed}
svg.ic{width:15px;height:15px;stroke:currentColor;stroke-width:1.5;fill:none;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;display:block}
.dot{width:7px;height:7px;border-radius:50%;background:var(--muted);flex-shrink:0;transition:background-color .2s,border-color .2s}
.dot[data-status="online"]{background:var(--green);animation:exo-pulse 2.4s ease-in-out infinite}
.dot[data-status="stopped"]{background:var(--red);animation:none}
.dot[data-status="offline"]{background:transparent;border:1.5px solid var(--muted);animation:none}
.dot[data-status="checking"]{background:var(--muted);animation:none}
@keyframes exo-pulse{0%,100%{box-shadow:0 0 0 0 var(--green-soft)}50%{box-shadow:0 0 0 5px rgba(34,160,107,0)}}`;

const THEME_INIT_SCRIPT = `(function(){var q="";try{q=new URLSearchParams(location.search||"").get("theme")||""}catch(e){}function norm(v){if(v==="dark"||v==="light")return v;if(v&&typeof v==="object"){if(v.theme==="dark"||v.theme==="light")return v.theme;if(typeof v.shouldUseDarkColors==="boolean")return v.shouldUseDarkColors?"dark":"light";}return "";}function apply(v){var t=norm(v);if(t)document.documentElement.setAttribute("data-theme",t);}var dark=false;try{dark=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches)}catch(e){}apply((q==="dark"||q==="light")?q:(dark?"dark":"light"));if(window.__EXO_DESKTOP__){document.documentElement.setAttribute("data-desktop-app","1");try{if(typeof window.__EXO_DESKTOP__.onThemeChanged==="function")window.__EXO_DESKTOP__.onThemeChanged(function(p){apply(p);});}catch(e){}}try{window.addEventListener("message",function(ev){if(ev.origin!==location.origin||!ev.data||typeof ev.data!=="object")return;if(ev.data.type==="exo:theme-changed")apply(ev.data);});}catch(e){}try{window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",function(ev){if(!window.__EXO_DESKTOP__&&q!=="dark"&&q!=="light")apply(ev.matches?"dark":"light");});}catch(e){}})();`;

export function renderPeekHtml(meta = {}) {
  const apiPrefix = String(meta.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>桌面外骨骼</title>
<script>${THEME_INIT_SCRIPT}</script>
<style>${BASE_THEME_CSS}
.shell{width:100%;height:100%;display:flex;flex-direction:column;background:var(--bg);position:relative;overflow:hidden}
html[data-desktop-app="1"] .shell{background:var(--glass);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid var(--border);border-radius:14px}
.head{height:44px;padding:0 12px;border-bottom:1px solid var(--border);display:flex;align-items:center;justify-content:space-between;gap:8px;flex-shrink:0}
html[data-desktop-app="1"] .head{-webkit-app-region:drag}
.head button{-webkit-app-region:no-drag}
.brand,.head-acts{display:flex;align-items:center;gap:7px}
.brand{font-weight:600;font-size:13.5px;min-width:0}
.brand-state{font-size:11px;font-weight:500;padding:1px 6px;border-radius:999px;background:var(--surface);border:1px solid var(--border);color:var(--muted);white-space:nowrap}
.brand-state[data-status="online"]{color:var(--green);background:var(--green-soft);border-color:transparent}
.brand-state[data-status="stopped"]{color:var(--red);background:var(--red-soft);border-color:transparent}
.brand-state[data-status="offline"]{color:var(--muted);background:var(--surface);border-color:var(--border)}
.btn-top{height:28px;padding:0 9px;border-radius:7px;border:1px solid var(--border);background:var(--surface);font-size:12px;display:inline-flex;align-items:center}
.btn-top:hover{border-color:var(--strong)}
.btn-stop{color:var(--red)}
.btn-stop:hover{background:var(--red-soft);border-color:var(--red)}
.feed{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:10px}
.empty{margin:auto;text-align:center;color:var(--sub);font-size:13px;padding:18px 12px;max-width:290px}
.msg{max-width:90%;padding:9px 11px;border-radius:11px;font-size:13px;white-space:pre-wrap;word-break:break-word}
.msg.u{align-self:flex-end;background:var(--pri);color:var(--pri-t);border-bottom-right-radius:4px}
.msg.a{align-self:flex-start;background:var(--surface);border:1px solid var(--border);border-bottom-left-radius:4px}
.card{border:1px solid var(--border);border-radius:11px;padding:10px 12px;background:var(--surface);display:flex;flex-direction:column;gap:7px}
.card-t{font-weight:600;font-size:13px}
.card-s{font-size:12px;color:var(--sub)}
.btn-pri{height:30px;padding:0 12px;border-radius:8px;background:var(--pri);color:var(--pri-t);font-size:12.5px;font-weight:500;align-self:flex-start}
.btn-pri:hover:not(:disabled){opacity:.88}
.foot{border-top:1px solid var(--border);padding:8px 10px 10px;display:flex;flex-direction:column;gap:7px;background:var(--bg)}
html[data-desktop-app="1"] .foot{background:var(--glass-sub)}
.chips{display:flex;flex-wrap:wrap;gap:6px}
.chip,.att-chip{height:24px;padding:0 9px;border-radius:999px;border:1px solid var(--border);background:var(--surface);font-size:11.5px;color:var(--sub);display:inline-flex;align-items:center;gap:5px}
.chip:hover{color:var(--text);border-color:var(--strong)}
.att-chip{border-radius:7px;color:var(--text);max-width:100%}
.foot{min-height:0;flex-shrink:1;max-height:76%;overflow:auto}
.feed{min-height:58px}
#attBar{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:4px;overflow:auto;max-height:min(35vh,176px);flex-shrink:0}
#attBar>.att-chip{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;gap:0 3px;height:36px;line-height:15px;padding:2px 4px 2px 7px}
#attBar>.att-chip button{grid-column:2;grid-row:1/3;align-self:stretch;min-width:23px}
#attBar>.att-chip small{color:var(--sub);font-size:10.5px}
#attachmentSummary{font-size:11.5px;line-height:16px;color:var(--sub);overflow-wrap:anywhere}
#attachmentSummary.invalid{color:var(--red)}
#quickHints[hidden]{display:none}
.empty.with-files{padding:0 4px;max-width:100%;width:100%;white-space:pre-wrap;overflow-wrap:anywhere;line-height:1.55;color:var(--text)}
.empty.with-files::first-line{color:var(--sub);font-size:12px}
@media (max-height:400px){
  .foot{gap:4px;padding:5px 8px}
  #attBar{max-height:32vh}
  #attBar>.att-chip{height:34px;line-height:14px}
  #materialChoice small{font-size:11px}
  .feed:has(.empty.with-files){padding:5px 8px}
  .empty.with-files{font-size:12px;line-height:1.4}
}
.att-chip small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#materialChoice:not([hidden]){display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 7px;align-items:center}
#materialChoice select{width:100%;min-width:0;border-radius:7px;border:1px solid var(--border);background:var(--surface);color:var(--text);font:inherit;font-size:12px;padding:5px}
#materialChoice small{grid-column:1/-1;color:var(--sub);line-height:1.4;overflow-wrap:anywhere}
#pickFiles,#reloadTargets{display:inline-flex;align-items:center;justify-content:center;border-radius:7px;min-height:28px;min-width:26px;color:var(--sub)}
#pickFiles:hover,#reloadTargets:hover{color:var(--text);background:var(--surface)}
#pickFiles{font-size:20px}
#reloadTargets{font-size:12px;padding:0 6px;border:1px solid var(--border)}
.foot :is(button,input,select):focus-visible{outline:2px solid var(--strong);outline-offset:1px}
.foot button:disabled{opacity:.52;cursor:default}
.att-chip small{font-size:11px}
.att-chip button{min-width:19px;font-size:15px}
.att-chip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:160px}
.row{display:flex;align-items:center;gap:7px;border:1px solid var(--strong);border-radius:10px;padding:4px 5px 4px 10px;background:var(--bg)}
.row input{flex:1;min-width:0;height:30px;font-size:13px}
.send{width:30px;height:30px;border-radius:8px;background:var(--pri);color:var(--pri-t);display:inline-flex;align-items:center;justify-content:center;flex-shrink:0}
.drop-mask{position:absolute;inset:8px;border-radius:12px;border:1.5px dashed var(--strong);background:var(--glass);display:none;align-items:center;justify-content:center;flex-direction:column;gap:6px;z-index:20;pointer-events:none}
.drop-mask.on{display:flex}
</style>
</head>
<body>
<div class="shell" id="peekShell">
  <header class="head">
    <div class="brand" id="peekBrand" title="正在核对本机核心状态"><span class="dot" id="peekStatusDot" data-status="checking"></span><span>桌面外骨骼</span><span class="brand-state" id="peekStatusText" data-status="checking">连接中</span></div>
    <div class="head-acts">
      <button type="button" class="btn-top" id="openMainBtn">打开完整窗口</button>
      <button type="button" class="btn-top btn-stop" id="stopBtn">停下</button>
    </div>
  </header>
  <main class="feed" id="feed"><div class="empty" id="emptyHint">说说想办的事。可拖入文本、图片、PDF 或流程配置文件。添加图片或 PDF 后，请指定接收会话。</div></main>
  <footer class="foot">
    <div id="attachmentSummary" hidden aria-live="polite"></div>
    <div class="chips" id="attBar" style="display:none" aria-label="已添加的附件"></div>
    <div id="materialChoice" hidden>
      <select id="materialTarget" aria-label="收件会话或直连模型" aria-describedby="materialHelp"></select>
      <button type="button" id="reloadTargets" title="刷新可用会话">刷新</button>
      <small id="materialHelp" aria-live="polite"></small>
    </div>
    <input hidden type="file" id="filePicker" multiple accept="text/*,.json,.txt,.md,.csv,.js,.ts,.py,.yaml,.yml,.html,.css,.png,.jpg,.jpeg,.webp,.pdf" />
    <div class="chips" id="quickHints">
      <button type="button" class="chip" id="hintHabitBtn">记住一条习惯</button>
      <button type="button" class="chip" id="hintPhoneBtn">连手机</button>
    </div>
    <div class="row">
      <button id="pickFiles" type="button" aria-label="添加附件" title="添加文本、图片或 PDF，最多 8 件">＋</button>
      <input type="text" id="msgInput" placeholder="输入想办的事，或把文件拖进来..." autocomplete="off" />
      <button type="button" class="send" id="sendBtn" title="发送" aria-label="发送"><svg class="ic" viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
    </div>
  </footer>
  <div class="drop-mask" id="dropMask"><div style="font-weight:600;font-size:14px">松手放入这里</div><div style="font-size:12px;color:var(--sub)">文本、PNG、JPEG、WebP、PDF 或流程模板 · 最多 8 件</div></div>
</div>
<script>
(function(){
  "use strict";
  var API=${JSON.stringify(apiPrefix)},feed=document.getElementById("feed"),emptyHint=document.getElementById("emptyHint");
  var input=document.getElementById("msgInput"),sendBtn=document.getElementById("sendBtn"),attBar=document.getElementById("attBar"),dropMask=document.getElementById("dropMask");
  var openMainBtn=document.getElementById("openMainBtn"),stopBtn=document.getElementById("stopBtn"),hintPhoneBtn=document.getElementById("hintPhoneBtn"),openingMain=false,stopping=false,loadingPhone=false;
  var statusDot=document.getElementById("peekStatusDot"),statusText=document.getElementById("peekStatusText"),brandEl=document.getElementById("peekBrand");
  var liveState={online:false,halted:false,budgetTripped:false,status:"checking"};
  function applyLiveStatus(next){
    var st=next&&next.status?String(next.status):"checking";
    liveState={online:Boolean(next&&next.online),halted:Boolean(next&&next.halted),budgetTripped:Boolean(next&&next.budgetTripped),status:st};
    var label=st==="online"?"在线":(st==="stopped"?(liveState.halted?"已停下":"预算暂停"):(st==="offline"?"离线":"连接中"));
    var tip=st==="online"?"本机核心在线运行中":(st==="stopped"?(liveState.halted?"已触发全局急停，非只读执行已暂停":"已触发预算保护暂停"):(st==="offline"?"本机外骨骼核心暂未连通":"正在核对本机核心状态"));
    if(statusDot)statusDot.setAttribute("data-status",st);
    if(statusText){statusText.setAttribute("data-status",st);statusText.textContent=label;}
    if(brandEl)brandEl.title=tip;
    if(stopBtn&&!stopping){
      stopBtn.textContent=liveState.halted?"恢复":"停下";
      stopBtn.classList.toggle("btn-stop",!liveState.halted);
      stopBtn.disabled=st==="offline";
    }
  }
  var statusEpoch=0;
  function refreshLiveStatus(){
    var rev=++statusEpoch;
    return Promise.all([reqJson("/health"),reqJson("/api/exoskeleton/safety/status")]).then(function(arr){
      if(rev!==statusEpoch)return;
      var h=arr[0],s=arr[1];
      var ok=Boolean(h&&h.ok&&h.data&&h.data.ok===true);
      if(!ok){applyLiveStatus({online:false,halted:false,budgetTripped:false,status:"offline"});return;}
      var sd=s&&s.ok&&s.data&&s.data.ok!==false?s.data:null;
      var halted=Boolean(sd&&(sd.halted===true||sd.emergencyStopped===true));
      var budgetTripped=Boolean(sd&&(sd.budgetTripped===true||sd.executionAllowed===false));
      applyLiveStatus({online:true,halted:halted,budgetTripped:budgetTripped,status:(halted||budgetTripped)?"stopped":"online"});
    });
  }
  function openFallbackMain(){var w=null;try{w=window.open("/","_blank","noopener");}catch(e){}if(!w){try{location.href="/";}catch(e){}}}
  function openMain(){
    if(openingMain)return Promise.resolve({ok:false,busy:true});
    if(window.__EXO_DESKTOP__&&typeof window.__EXO_DESKTOP__.openMainWindow==="function"){
      openingMain=true;if(openMainBtn)openMainBtn.disabled=true;
      return Promise.resolve().then(function(){return window.__EXO_DESKTOP__.openMainWindow();}).then(function(r){
        if(!r||r.ok===false){addMsg("assistant",(r&&r.error)||"未能拉起完整窗口，正在尝试打开页面。");openFallbackMain();}
        return r||{ok:false};
      }).catch(function(err){addMsg("assistant","未能打开完整窗口："+String(err&&err.message||err));openFallbackMain();return{ok:false};})
        .finally(function(){openingMain=false;if(openMainBtn)openMainBtn.disabled=false;});
    }
    openFallbackMain();return Promise.resolve({ok:true,fallback:true});
  }
  function copyTextLocal(text,btn,okLabel){
    var p=window.__EXO_DESKTOP__&&typeof window.__EXO_DESKTOP__.copyText==="function"?Promise.resolve().then(function(){return window.__EXO_DESKTOP__.copyText(text);}):(navigator.clipboard&&navigator.clipboard.writeText?navigator.clipboard.writeText(text):Promise.reject(new Error("无法写入剪贴板")));
    p.then(function(){if(btn){var prev=btn.textContent;btn.textContent=okLabel||"已复制";setTimeout(function(){btn.textContent=prev;},1600);}}).catch(function(){addMsg("assistant","未能复制到剪贴板，请手动复制。");});
  }
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]});}
  function reqJson(url,opts){return fetch(url,opts||{}).then(function(r){return r.text().then(function(t){var d={};try{d=t?JSON.parse(t):{}}catch(e){}return{ok:r.ok,status:r.status,data:d};});}).catch(function(e){return{ok:false,status:0,data:{error:String(e&&e.message||e)}};});}
  function postJson(url,body){return reqJson(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});}
  function addMsg(role,text,extra){if(emptyHint)emptyHint.style.display="none";var el=document.createElement("div");el.className="msg "+(role==="user"?"u":"a");el.textContent=text;if(extra){el.appendChild(document.createElement("br"));el.appendChild(extra);}feed.appendChild(el);feed.scrollTop=feed.scrollHeight;}
  function showWorkflowCard(fileName,def){
    if(emptyHint)emptyHint.style.display="none";
    var card=document.createElement("div");card.className="card";
    var title=def.title||def.id||fileName,count=Array.isArray(def.steps)?def.steps.length:0;
    card.innerHTML='<div class="card-t">识别到流程模板：'+esc(title)+'</div><div class="card-s">包含 '+count+' 个步骤，导入后可以直接试跑第一轮。</div>';
    var btn=document.createElement("button");btn.type="button";btn.className="btn-pri";btn.textContent="导入并试跑一轮";
    btn.addEventListener("click",function(){
      btn.disabled=true;btn.textContent="正在导入试跑…";
      var normDef=Object.assign({},def,{id:def.id||("tpl-"+Date.now().toString(36))});
      postJson("/api/exoskeleton/organ/call",{organId:"workflow-loop",action:"define",args:{definition:normDef}}).then(function(r1){
        if(!r1.ok||!r1.data||r1.data.ok===false)throw new Error((r1.data&&r1.data.error)||"导入模板失败");
        var wfId=(r1.data.data&&r1.data.data.definition&&r1.data.data.definition.id)||normDef.id;
        return postJson("/api/exoskeleton/organ/call",{organId:"workflow-loop",action:"start",args:{workflowId:wfId}});
      }).then(function(r2){
        if(!r2.ok||!r2.data||r2.data.ok===false)throw new Error((r2.data&&r2.data.error)||"启动流程失败");
        var runId=r2.data.data&&r2.data.data.run&&r2.data.data.run.runId;
        return postJson("/api/exoskeleton/organ/call",{organId:"workflow-loop",action:"run_round",args:{runId:runId,skipBorrow:true,summary:"从侧边窗口试跑第 1 轮"}});
      }).then(function(r3){
        if(!r3.ok||!r3.data||r3.data.ok===false)throw new Error((r3.data&&r3.data.error)||"试跑未完成");
        btn.textContent="已导入并完成试跑";addMsg("assistant","已经导入「"+title+"」并跑完第 1 轮，可以去完整窗口查看详情。");
      }).catch(function(err){btn.disabled=false;btn.textContent="重试导入并试跑";addMsg("assistant","未能导入这个模板："+String(err&&err.message||err));});
    });
    card.appendChild(btn);feed.appendChild(card);feed.scrollTop=feed.scrollHeight;
  }
  (${installPeekComposer.toString()})({input,sendBtn,attBar,dropMask,showWorkflowCard,addMsg,reqJson,postJson,openMain});
  openMainBtn.addEventListener("click",function(){void openMain();});
  stopBtn.addEventListener("click",function(){
    if(stopping)return;
    var resumeMode=Boolean(liveState.halted);
    stopping=true;stopBtn.disabled=true;stopBtn.textContent=resumeMode?"正在恢复…":"正在停下…";
    var ep=resumeMode?"/api/exoskeleton/safety/resume":"/api/exoskeleton/safety/stop";
    var body=resumeMode?{actor:"human:peek"}:{reason:"侧边窗口一键停下",actor:"human:peek"};
    postJson(ep,body).then(function(r){
      var ok=Boolean(r.ok&&r.data&&r.data.ok===true);
      if(resumeMode){
        var resumed=Boolean(ok&&r.data.halted===false);
        if(resumed)applyLiveStatus({online:true,halted:false,budgetTripped:Boolean(r.data.budgetTripped),status:r.data.budgetTripped?"stopped":"online"});
        addMsg("assistant",resumed?"已恢复自动执行。":("未确认恢复，请检查主窗口运行状态。"+(r.data&&r.data.error?"\\n"+r.data.error:"")));
      }else{
        var halted=Boolean(ok&&r.data.halted===true);
        if(halted)applyLiveStatus({online:true,halted:true,budgetTripped:Boolean(r.data.budgetTripped),status:"stopped"});
        addMsg("assistant",halted?"已暂停自动执行，随时可以在完整窗口恢复。":("未确认急停，请立即核对运行状态。"+(r.data&&r.data.error?"\\n"+r.data.error:"")));
      }
    }).finally(function(){stopping=false;applyLiveStatus(liveState);});
  });
  var statusEs=null;
  function connectStatusStream(){
    if(typeof EventSource!=="function")return;
    try{
      statusEs=new EventSource(API+"/events");
      statusEs.onopen=function(){void refreshLiveStatus();};
      statusEs.onerror=function(){void refreshLiveStatus();};
      var onStop=function(){applyLiveStatus({online:true,halted:true,budgetTripped:liveState.budgetTripped,status:"stopped"});};
      statusEs.addEventListener("safety.emergency_stop",onStop);
      statusEs.addEventListener("safety.stopped",onStop);
      statusEs.addEventListener("safety.resumed",function(){applyLiveStatus({online:true,halted:false,budgetTripped:false,status:"online"});void refreshLiveStatus();});
    }catch(e){}
  }
  if(window.__EXO_DESKTOP__&&typeof window.__EXO_DESKTOP__.onStatusChanged==="function"){
    try{window.__EXO_DESKTOP__.onStatusChanged(function(st){
      if(!st||typeof st!=="object")return;
      if(st.online===false){void refreshLiveStatus();return;}
      var h=Boolean(st.emergencyStopped===true||st.status==="stopped");
      applyLiveStatus({online:true,halted:h,budgetTripped:false,status:h?"stopped":"online"});
    });}catch(e){}
  }
  window.addEventListener("focus",function(){void refreshLiveStatus();});
  document.addEventListener("visibilitychange",function(){if(!document.hidden)void refreshLiveStatus();});
  window.addEventListener("beforeunload",function(){if(statusEs){try{statusEs.close();}catch(e){}statusEs=null;}});
  void refreshLiveStatus();
  connectStatusStream();
  hintPhoneBtn.addEventListener("click",function(){
    if(loadingPhone)return;loadingPhone=true;hintPhoneBtn.disabled=true;
    reqJson(API+"/mobile/pair-uri").then(function(r){
      var d=r.data||{},code=String(d.pairCode||(d.payload&&d.payload.pairCode)||d.code||"").trim(),uri=String(d.pairUri||"").trim();
      if(r.ok&&(code||uri)){
        var wrap=document.createElement("div");wrap.className="chips";wrap.style.marginTop="6px";
        var cp=document.createElement("button");cp.type="button";cp.className="btn-pri";var payload=code&&uri?("连接码："+code+"\\n配对链接："+uri):(code||uri);
        cp.textContent=code?"复制连接码与链接":"复制配对链接";cp.onclick=function(){copyTextLocal(payload,cp,"已复制");};wrap.appendChild(cp);
        var go=document.createElement("button");go.type="button";go.className="btn-top";go.textContent="打开完整窗口";go.onclick=function(){void openMain();};wrap.appendChild(go);
        addMsg("assistant",code?"手机打开 ShellMind 输入连接码 "+code+" 就能连上电脑，也可以点下方按钮复制或去完整窗口扫码。":"手机打开 ShellMind 粘贴配对链接就能连上电脑，或去完整窗口直接扫码。",wrap);
      }else{addMsg("assistant","未能直接读取手机连接信息，正在为你打开完整窗口查看。");void openMain();}
    }).finally(function(){loadingPhone=false;hintPhoneBtn.disabled=false;});
  });
})();
</script>
</body>
</html>`;
}

export function renderCornerDecisionHtml(meta = {}) {
  const apiPrefix = String(meta.apiPrefix || "/api/workbench-v2").replace(/\/+$/, "");
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>需要你确认</title>
<script>${THEME_INIT_SCRIPT}</script>
<style>${BASE_THEME_CSS}
.wrap{width:100%;height:100%;padding:14px 15px;display:flex;flex-direction:column;justify-content:space-between;gap:10px;background:var(--bg);border-radius:14px}
html[data-desktop-app="1"] .wrap{background:var(--glass);backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid var(--border)}
.top{display:flex;align-items:center;justify-content:space-between;gap:8px}
.ttl{display:flex;align-items:center;gap:7px;font-weight:600;font-size:13.5px;min-width:0}
.ttl span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.xbtn{width:26px;height:26px;border-radius:7px;color:var(--sub);display:inline-flex;align-items:center;justify-content:center}
.xbtn:hover{background:var(--surface);color:var(--text)}
.body{flex:1;min-height:36px;overflow:auto;font-size:13px;color:var(--sub);overflow-wrap:anywhere}
.acts{display:flex;flex-wrap:wrap;gap:7px;overflow:auto;max-height:94px}
.opt{flex:1;min-width:86px;height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--strong);background:var(--surface);color:var(--text);font-size:12.5px;font-weight:500;white-space:normal;overflow-wrap:anywhere;min-height:34px;height:auto}
.opt:first-child{background:var(--pri);color:var(--pri-t);border-color:var(--pri)}
.opt:hover:not(:disabled){opacity:.88}
</style>
</head>
<body>
<div class="wrap" id="cornerCard">
  <div class="top">
    <div class="ttl"><span class="dot" data-status="online"></span><span id="qTitle">正在查看待确认事项</span></div>
    <button type="button" class="xbtn" id="closeBtn" title="先收起" aria-label="关闭"><svg class="ic" viewBox="0 0 24 24"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
  </div>
  <div class="body" id="qBody">正在同步最新消息…</div>
  <div class="acts" id="qActs"></div>
</div>
<script>
(function(){
  "use strict";
  var API=${JSON.stringify(apiPrefix)},qTitle=document.getElementById("qTitle"),qBody=document.getElementById("qBody"),qActs=document.getElementById("qActs");
  var currentId="",seenOnce=false,submitting=false;
  function dismiss(){try{window.__EXO_DESKTOP__&&typeof window.__EXO_DESKTOP__.dismissCornerDecision==="function"&&window.__EXO_DESKTOP__.dismissCornerDecision();}catch(e){}}
  function reqJson(url,opts){return fetch(url,opts||{}).then(function(r){return r.text().then(function(t){var d={};try{d=t?JSON.parse(t):{}}catch(e){}return{ok:r.ok,data:d};});}).catch(function(){return{ok:false,data:{}};});}
  function collect(mobileData,wbData){
    var out=[],seen={};
    function push(id,topic,question,options,workspaceDir,projectName){
      if(!id||seen[id])return;seen[id]=true;
      var opts=Array.isArray(options)?options.filter(function(x){return typeof x==="string"&&x.trim();}):[];
      out.push({questionId:id,workspaceDir:workspaceDir,projectName:projectName,topic:topic||"需要你确认一下",question:question||topic||"请确认是否继续。",options:opts.length?opts:["同意","拒绝"]});
    }
    ((mobileData&&Array.isArray(mobileData.questions))?mobileData.questions:[]).forEach(function(q){push(q.questionId||q.id,q.topic,q.question,q.options,q.workspaceDir,q.projectName);});
    ((wbData&&Array.isArray(wbData.questions))?wbData.questions:[]).forEach(function(q){push(q.questionId||q.id||q.eventId,q.topic,q.question||q.summary,q.options,q.workspaceDir||wbData.workspaceDir,q.projectName);});
    ((wbData&&Array.isArray(wbData.pendingApprovals))?wbData.pendingApprovals:[]).forEach(function(a){push(a.approvalId||a.id,a.toolName||"操作确认",a.reason||("允许执行 "+(a.toolName||"这项操作")+"？"),["同意","拒绝"],a.workspaceDir||wbData.workspaceDir,a.projectName);});
    return out;
  }
  function renderItem(item){
    currentId=item.questionId;seenOnce=true;qTitle.textContent=(item.projectName?item.projectName+" · ":"")+item.topic;qBody.textContent=item.question;qActs.innerHTML="";
    item.options.forEach(function(choice){
      var b=document.createElement("button");b.type="button";b.className="opt";b.textContent=choice;
      b.addEventListener("click",function(){
        if(submitting)return;submitting=true;
        Array.from(qActs.querySelectorAll("button")).forEach(function(x){x.disabled=true;});
        qBody.textContent="正在提交你的选择："+choice;
        reqJson("/api/exoskeleton/mobile/approve",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({questionId:item.questionId,choice:choice,workspaceDir:item.workspaceDir,actor:"human:desktop-corner"})}).then(function(r){
          if(r&&r.ok&&r.data&&r.data.ok===true&&r.data.resolved===true&&r.data.questionId===item.questionId){
            qBody.textContent="已生效："+choice;
            setTimeout(function(){submitting=false;dismiss();},260);
          }else{
            submitting=false;
            qBody.textContent=(r&&r.data&&(r.data.message||r.data.error))||"提交未能生效，请确认后再试。";
            Array.from(qActs.querySelectorAll("button")).forEach(function(x){x.disabled=false;});
          }
        }).catch(function(){
          submitting=false;
          qBody.textContent="提交时未能连上本地中枢，请稍后重试。";
          Array.from(qActs.querySelectorAll("button")).forEach(function(x){x.disabled=false;});
        });
      });
      qActs.appendChild(b);
    });
  }
  function poll(){
    if(submitting)return;
    Promise.all([reqJson("/api/exoskeleton/mobile/status"),reqJson(API+"/state")]).then(function(arr){
      if(submitting)return;
      if(!arr[0].ok&&!arr[1].ok){currentId="";qTitle.textContent="未能同步";qBody.textContent="正在重试，尚未确认问题状态。";qActs.innerHTML="";return;}
      var items=collect(arr[0].data,arr[1].data);
      if(!items.length){if(seenOnce){dismiss();return;}qTitle.textContent="暂时没有待确认事项";qBody.textContent="手机端或主窗口处理后这里会自动收起。";qActs.innerHTML="";return;}
      if(items[0].questionId!==currentId)renderItem(items[0]);
    });
  }
  document.getElementById("closeBtn").addEventListener("click",dismiss);
  poll();var t=setInterval(poll,2000);window.addEventListener("beforeunload",function(){clearInterval(t);});
})();
</script>
</body>
</html>`;
}
