/**
 * Lightweight desktop floating surfaces (`daemon/peek-ui.mjs`):
 *  - `GET /peek`: edge-docked translucent quick-chat & drop-to-run window (400x520)
 *  - `GET /corner-decision`: bottom-right translucent confirmation popup (360x220)
 * Pure Node ESM, zero external CDN/dependencies, zero colored emoji, <= 340 LOC.
 */

const BASE_THEME_CSS = `
:root{--bg:#FFFFFF;--surface:#F7F7F8;--glass:rgba(255,255,255,.88);--glass-sub:rgba(247,247,248,.82);--text:#111214;--sub:#666A73;--muted:#9398A2;--border:#E6E8EC;--strong:#D5D9E0;--pri:#111214;--pri-t:#FFFFFF;--green:#22A06B;--green-soft:rgba(34,160,107,.14);--red:#DC2626;--red-soft:rgba(220,38,38,.10);--font:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
html[data-theme="dark"]{--bg:#111215;--surface:#181A1F;--glass:rgba(17,18,21,.88);--glass-sub:rgba(24,26,31,.82);--text:#F2F3F5;--sub:#8D93A0;--muted:#646A76;--border:#272B33;--strong:#363C47;--pri:#F2F3F5;--pri-t:#111215;--red-soft:rgba(220,38,38,.18)}
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:100%;height:100%;overflow:hidden;font-family:var(--font);font-size:13.5px;line-height:1.5;color:var(--text);background:var(--bg);-webkit-font-smoothing:antialiased}
html[data-desktop-app="1"],html[data-desktop-app="1"] body{background:transparent}
button,input{font-family:inherit;font-size:inherit;color:inherit;background:none;border:none;outline:none}
button{cursor:pointer;transition:background-color .15s,opacity .15s,border-color .15s}
button:disabled{opacity:.45;cursor:not-allowed}
svg.ic{width:15px;height:15px;stroke:currentColor;stroke-width:1.5;fill:none;stroke-linecap:round;stroke-linejoin:round;flex-shrink:0;display:block}
.dot{width:7px;height:7px;border-radius:50%;background:var(--green);flex-shrink:0;animation:exo-pulse 2.4s ease-in-out infinite}
@keyframes exo-pulse{0%,100%{box-shadow:0 0 0 0 var(--green-soft)}50%{box-shadow:0 0 0 5px rgba(34,160,107,0)}}`;

const THEME_INIT_SCRIPT = `(function(){var q="";try{q=new URLSearchParams(location.search||"").get("theme")||""}catch(e){}var dark=false;try{dark=!!(window.matchMedia&&window.matchMedia("(prefers-color-scheme: dark)").matches)}catch(e){}document.documentElement.setAttribute("data-theme",(q==="dark"||q==="light")?q:(dark?"dark":"light"));if(window.__EXO_DESKTOP__)document.documentElement.setAttribute("data-desktop-app","1");try{window.matchMedia("(prefers-color-scheme: dark)").addEventListener("change",function(ev){if(q!=="dark"&&q!=="light")document.documentElement.setAttribute("data-theme",ev.matches?"dark":"light")})}catch(e){}})();`;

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
.brand{font-weight:600;font-size:13.5px}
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
    <div class="brand"><span class="dot"></span><span>桌面外骨骼</span></div>
    <div class="head-acts">
      <button type="button" class="btn-top" id="openMainBtn">打开完整窗口</button>
      <button type="button" class="btn-top btn-stop" id="stopBtn">停下</button>
    </div>
  </header>
  <main class="feed" id="feed"><div class="empty" id="emptyHint">有什么事直接说，或者把文件、流程模板直接拖进这里。</div></main>
  <footer class="foot">
    <div class="chips" id="attBar" style="display:none"></div>
    <div class="chips">
      <button type="button" class="chip" id="hintHabitBtn">记住一条习惯</button>
      <button type="button" class="chip" id="hintPhoneBtn">连手机</button>
    </div>
    <div class="row">
      <input type="text" id="msgInput" placeholder="输入想办的事，或把文件拖进来..." autocomplete="off" />
      <button type="button" class="send" id="sendBtn" title="发送" aria-label="发送"><svg class="ic" viewBox="0 0 24 24"><path d="M12 19V5M5 12l7-7 7 7"/></svg></button>
    </div>
  </footer>
  <div class="drop-mask" id="dropMask"><div style="font-weight:600;font-size:14px">松手放入这里</div><div style="font-size:12px;color:var(--sub)">支持拖入文件、文字或流程模板（JSON）</div></div>
</div>
<script>
(function(){
  "use strict";
  var API=${JSON.stringify(apiPrefix)},feed=document.getElementById("feed"),emptyHint=document.getElementById("emptyHint");
  var input=document.getElementById("msgInput"),sendBtn=document.getElementById("sendBtn"),attBar=document.getElementById("attBar"),dropMask=document.getElementById("dropMask");
  var history=[],attachments=[],sending=false,dragDepth=0;
  function openMain(){if(window.__EXO_DESKTOP__&&typeof window.__EXO_DESKTOP__.openMainWindow==="function"){window.__EXO_DESKTOP__.openMainWindow();return;}window.open("/","_blank","noopener");}
  function esc(s){return String(s==null?"":s).replace(/[&<>"']/g,function(c){return{"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]});}
  function reqJson(url,opts){return fetch(url,opts||{}).then(function(r){return r.text().then(function(t){var d={};try{d=t?JSON.parse(t):{}}catch(e){}return{ok:r.ok,status:r.status,data:d};});}).catch(function(e){return{ok:false,status:0,data:{error:String(e&&e.message||e)}};});}
  function postJson(url,body){return reqJson(url,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)});}
  function addMsg(role,text,extra){
    if(emptyHint)emptyHint.style.display="none";
    var el=document.createElement("div");el.className="msg "+(role==="user"?"u":"a");el.textContent=text;
    if(extra){el.appendChild(document.createElement("br"));el.appendChild(extra);}
    feed.appendChild(el);feed.scrollTop=feed.scrollHeight;
  }
  function renderAtts(){
    attBar.innerHTML="";attBar.style.display=attachments.length?"flex":"none";
    attachments.forEach(function(a,i){var d=document.createElement("span");d.className="att-chip";d.innerHTML='<span>'+esc(a.name)+'</span><button type="button" data-rm="'+i+'" title="移除">×</button>';attBar.appendChild(d);});
  }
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
  function send(){
    if(sending)return;
    var text=input.value.trim();if(!text&&!attachments.length)return;
    if(!text)text="请帮我看看附带的内容";
    var curAtts=attachments.slice();input.value="";attachments=[];renderAtts();
    addMsg("user",curAtts.length?(text+"（附 "+curAtts.map(function(a){return a.name;}).join("、")+"）"):text);
    sending=true;sendBtn.disabled=true;
    var packedText=curAtts.length?(text+"\\n\\n"+curAtts.map(function(a){return "[文件："+a.name+"]"+(a.content?"\\n"+a.content:"");}).join("\\n")):text;
    reqJson("/api/exoskeleton/mobile/hosts").then(function(hRes){
      var hosts=(hRes.ok&&hRes.data&&Array.isArray(hRes.data.hosts))?hRes.data.hosts:[];
      if(!hosts.some(function(h){return h&&h.callable;}))return false;
      return postJson("/api/exoskeleton/mobile/chat",{text:packedText,targetHostId:"auto"}).then(function(cRes){
        if(cRes.ok&&cRes.data&&cRes.data.ok&&!cRes.data.queued){addMsg("assistant",cRes.data.reply||"已经发给桌面 AI 处理了。");return true;}
        return false;
      });
    }).then(function(handled){
      if(handled)return;
      return reqJson("/api/exoskeleton/desktop/direct-brain").then(function(bRes){
        if(bRes.ok&&bRes.data&&bRes.data.configured){
          return postJson("/api/exoskeleton/desktop/direct-chat",{message:text,history:history.slice(-8),attachments:curAtts}).then(function(dRes){
            if(dRes.ok&&dRes.data&&dRes.data.ok){var rep=dRes.data.reply||"收到了。";history.push({role:"user",content:text},{role:"assistant",content:rep});addMsg("assistant",rep+(dRes.data.savedMemory?"\\n（已帮你记下这条习惯）":""));}
            else addMsg("assistant",(dRes.data&&dRes.data.error)||"暂时没连上模型接口，请稍后再试。");
          });
        }
        var goBtn=document.createElement("button");goBtn.type="button";goBtn.className="btn-pri";goBtn.style.marginTop="8px";goBtn.textContent="打开完整窗口去连接";goBtn.addEventListener("click",openMain);
        addMsg("assistant","现在还没有连上本机 AI 软件，也没填接入密码。打开完整窗口点一下就能连上。",goBtn);
      });
    }).finally(function(){sending=false;sendBtn.disabled=false;input.focus();});
  }
  document.getElementById("openMainBtn").addEventListener("click",openMain);
  document.getElementById("stopBtn").addEventListener("click",function(){postJson("/api/exoskeleton/safety/stop",{reason:"侧边窗口一键停下",actor:"human:peek"}).then(function(r){addMsg("assistant",r.ok?"已经全部停下了，随时可以在完整窗口恢复。":"未能触发停下，请检查连接。");});});
  document.getElementById("hintHabitBtn").addEventListener("click",function(){input.value="帮我记住一条习惯：";input.focus();});
  document.getElementById("hintPhoneBtn").addEventListener("click",function(){reqJson(API+"/mobile/pair-uri").then(function(r){var code=r.data&&(r.data.pairCode||r.data.code);if(r.ok&&code)addMsg("assistant","手机打开 ShellMind 输入连接码 "+code+" 就能连上电脑，也可以点右上角「打开完整窗口」查看完整链接。");else openMain();});});
  attBar.addEventListener("click",function(ev){var rm=ev.target&&ev.target.getAttribute&&ev.target.getAttribute("data-rm");if(rm!=null){attachments.splice(Number(rm),1);renderAtts();}});
  sendBtn.addEventListener("click",send);
  input.addEventListener("keydown",function(ev){if(ev.key==="Enter"&&!ev.isComposing){ev.preventDefault();send();}});
  window.addEventListener("dragenter",function(ev){ev.preventDefault();dragDepth++;dropMask.classList.add("on");});
  window.addEventListener("dragover",function(ev){ev.preventDefault();});
  window.addEventListener("dragleave",function(){dragDepth=Math.max(0,dragDepth-1);if(!dragDepth)dropMask.classList.remove("on");});
  window.addEventListener("drop",function(ev){
    ev.preventDefault();dragDepth=0;dropMask.classList.remove("on");
    var dt=ev.dataTransfer;if(!dt)return;
    var files=Array.from(dt.files||[]);
    if(files.length){
      files.slice(0,5).forEach(function(file){
        if(/\\.(json|txt|md|csv|js|ts|py|yml|yaml|html|css)$/i.test(file.name)||/^text\\//.test(file.type||"")){
          var rd=new FileReader();
          rd.onload=function(){
            var txt=String(rd.result||"");
            if(/\\.json$/i.test(file.name)){try{var p=JSON.parse(txt);if(p&&typeof p==="object"&&Array.isArray(p.steps)&&p.steps.length>0){showWorkflowCard(file.name,p);return;}}catch(e){}}
            attachments.push({name:file.name,content:txt.slice(0,1200)});renderAtts();
          };
          rd.readAsText(file);
        }else{attachments.push({name:file.name,content:"文件大小 "+Math.max(1,Math.round(file.size/1024))+" KB"});renderAtts();}
      });
      return;
    }
    var txt=dt.getData("text/plain");
    if(txt&&txt.trim()){try{var p=JSON.parse(txt);if(p&&typeof p==="object"&&Array.isArray(p.steps)&&p.steps.length>0){showWorkflowCard("拖入的流程模板",p);return;}}catch(e){}attachments.push({name:"拖入文字",content:txt.trim().slice(0,1200)});renderAtts();}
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
.body{flex:1;overflow:hidden;font-size:13px;color:var(--sub);display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical}
.acts{display:flex;flex-wrap:wrap;gap:7px}
.opt{flex:1;min-width:86px;height:34px;padding:0 10px;border-radius:9px;border:1px solid var(--strong);background:var(--surface);color:var(--text);font-size:12.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.opt:first-child{background:var(--pri);color:var(--pri-t);border-color:var(--pri)}
.opt:hover:not(:disabled){opacity:.88}
</style>
</head>
<body>
<div class="wrap" id="cornerCard">
  <div class="top">
    <div class="ttl"><span class="dot"></span><span id="qTitle">正在查看待确认事项</span></div>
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
    function push(id,topic,question,options){
      if(!id||seen[id])return;seen[id]=true;
      var opts=Array.isArray(options)?options.filter(function(x){return typeof x==="string"&&x.trim();}).slice(0,3):[];
      out.push({questionId:id,topic:topic||"需要你确认一下",question:question||topic||"请确认是否继续。",options:opts.length?opts:["同意","拒绝"]});
    }
    ((mobileData&&Array.isArray(mobileData.questions))?mobileData.questions:[]).forEach(function(q){push(q.questionId||q.id,q.topic,q.question,q.options);});
    ((wbData&&Array.isArray(wbData.questions))?wbData.questions:[]).forEach(function(q){push(q.questionId||q.id||q.eventId,q.topic,q.question||q.summary,q.options);});
    ((wbData&&Array.isArray(wbData.pendingApprovals))?wbData.pendingApprovals:[]).forEach(function(a){push(a.approvalId||a.id,a.toolName||"操作确认",a.reason||("允许执行 "+(a.toolName||"这项操作")+"？"),["同意","拒绝"]);});
    return out;
  }
  function renderItem(item){
    currentId=item.questionId;seenOnce=true;qTitle.textContent=item.topic;qBody.textContent=item.question;qActs.innerHTML="";
    item.options.forEach(function(choice){
      var b=document.createElement("button");b.type="button";b.className="opt";b.textContent=choice;
      b.addEventListener("click",function(){
        if(submitting)return;submitting=true;
        Array.from(qActs.querySelectorAll("button")).forEach(function(x){x.disabled=true;});
        qBody.textContent="已提交你的选择："+choice;
        reqJson("/api/exoskeleton/mobile/approve",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({questionId:item.questionId,choice:choice,actor:"human:desktop-corner"})}).finally(function(){setTimeout(function(){submitting=false;dismiss();},260);});
      });
      qActs.appendChild(b);
    });
  }
  function poll(){
    if(submitting)return;
    Promise.all([reqJson("/api/exoskeleton/mobile/status"),reqJson(API+"/state")]).then(function(arr){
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
