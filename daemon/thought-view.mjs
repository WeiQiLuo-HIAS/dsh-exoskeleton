import { thoughtMaterialControls } from "./thought-view-materials.mjs";
import { dialoguePage, dialogueStyles, thoughtDialogueControls } from "./thought-view-dialogue.mjs";
/** Embeddable owner view. All dynamic text is rendered as text, never executable markup. */
export function thoughtViewHtml() {
  return `<button type="button" class="menu-item" id="thoughtOpen" aria-haspopup="dialog" aria-controls="thoughtPanel" role="menuitem">一起想想</button>
<style>
#thoughtPanel{--tp:var(--paper,#fff);--ti:var(--ink,#20231f);--tm:var(--muted,#575d55);--ta:var(--main,#176949);--tl:var(--line,#dde2da);--ts:var(--soft,#f3f5f2);--pad:clamp(14px,4vw,30px);
  padding:0;border:1px solid var(--tl);border-radius:18px;background:var(--tp);color:var(--ti);width:min(680px,96vw);height:min(820px,92dvh);max-width:none;max-height:none;overflow:hidden;box-shadow:0 18px 70px #10161232;font:14px/1.65 var(--exo-font-sans,system-ui,sans-serif);overflow-wrap:anywhere}
#thoughtPanel[open]{display:flex;flex-direction:column}#thoughtPanel::backdrop{background:#0c191670}
#thoughtPanel *{box-sizing:border-box;min-width:0}#thoughtPanel [hidden]{display:none!important}
#thoughtPanel :is(button,input,select,textarea){padding:7px 10px;border:1px solid var(--tl);border-radius:9px;background:var(--tp);font:inherit;color:inherit}
#thoughtPanel :is(button,summary,label){cursor:pointer}#thoughtPanel button:disabled{opacity:.54;cursor:default}
#thoughtPanel :is(button,summary):hover:not(:disabled){background:var(--ts);color:var(--ta)}
#thoughtPanel :focus-visible{outline:2px solid var(--ta);outline-offset:1px}
#thoughtPanel :is(textarea,input[type=search]){display:block;width:100%;resize:vertical}
#thoughtPanel textarea{height:auto;margin:6px 0;max-height:22dvh}#thoughtPanel input[type=checkbox]{accent-color:var(--ta);width:16px;height:16px;margin:0}
#thoughtPanel .tr,#thoughtPanel label{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#thoughtPanel .fill{flex:1}#thoughtPanel .plain{border-color:transparent;background:none;padding:5px;color:var(--ta)}
#thoughtPanel button.cta:not(:disabled){background:var(--ta);color:var(--btn,#fff);border-color:transparent}
#thoughtPanel .edge{padding:10px var(--pad);flex:none}#thoughtPanel .top{border-bottom:1px solid var(--tl)}
#thoughtPanel .bottom{border-top:1px solid var(--tl);padding-bottom:max(12px,env(safe-area-inset-bottom))}
#thoughtPanel .pane{flex:1;overflow-y:auto;overscroll-behavior:contain;padding:16px var(--pad)}
#thoughtPanel .hint,#thoughtPanel small{font-size:13px;color:var(--tm)}
#thoughtPanel .paper{white-space:pre-wrap;font-size:15px;margin:3px 0 8px;line-height:1.75;unicode-bidi:plaintext}
#thoughtPanel .question{font-size:clamp(17px,3vw,21px);font-weight:650;line-height:1.55}
#thoughtPanel .summary{background:var(--pale,#eef6f1);border-radius:12px;padding:12px 16px;margin:14px 0}
#thoughtPanel .summary strong,#thoughtPanel summary{color:var(--ta)}#thoughtPanel summary{padding:6px 0}
#thoughtPanel .branch{margin:0 0 8px 6px;padding-left:14px;border-left:2px solid var(--tl)}
#thoughtPanel .item{border-top:1px solid var(--tl);padding:12px 0 6px}
#thoughtPanel .item.own{border-inline-start:2px solid color-mix(in srgb,var(--ta) 38%,var(--tl));padding-inline-start:10px}
#thoughtPanel .joined{color:var(--ta)}
#thoughtPanel #thMatches{padding-block:3px;background:var(--ts);flex-wrap:nowrap}
#thoughtPanel #thMatchInfo{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#thoughtPanel mark{border-radius:3px;background:transparent;color:inherit;animation:thHit 5s ease-out}
@keyframes thHit{0%,68%{color:#35260a;background:#ffe293}100%{background:transparent}}
#thoughtPanel .option{padding:10px;border-radius:12px;background:var(--ts);margin:8px 0}
#thoughtPanel .option :is(select,input){max-width:100%}#thoughtPanel .option input{width:100%}
#thoughtPanel .row{display:block;width:100%;text-align:left;border:none;border-bottom:1px solid var(--tl);padding:12px 2px;border-radius:0}
#thoughtPanel .row small{display:block}#thoughtPanel .space{margin-top:12px}
#thoughtPanel :is(#thNotice,#thConnection,.materialNotice){color:var(--warn,#965419);max-height:15dvh;overflow:auto}
#thoughtPanel .tr:not(:has(:is(#thIncognito,#thAnonymous):checked)) + .privacy{display:none}
#thoughtPanel .condition{background:var(--ts);border-radius:5px;padding:2px 6px}
#thoughtPanel .reviewChoices{max-height:28dvh;overflow:auto;overscroll-behavior:contain}
#thoughtPanel .reviewChoices label{align-items:flex-start;flex-wrap:nowrap;padding:6px 3px;border-top:1px solid var(--tl)}
#thoughtPanel .reviewChoices input{flex:none;margin-top:4px}
#thoughtPanel .reviewChoices span{white-space:pre-wrap;unicode-bidi:plaintext}
#thoughtPanel .attachment{display:flex;align-items:center;gap:9px;padding:4px 0;flex-wrap:nowrap}
#thoughtPanel .attachment input{flex:none}
#thoughtPanel .attachment a{color:var(--ta);text-decoration:underline}
#thoughtPanel .attachment img{display:block;width:58px;height:44px;object-fit:contain;border:1px solid var(--tl);border-radius:6px;cursor:zoom-in}
#thoughtPanel .focusRegion{display:block;position:relative;width:fit-content;max-width:100%;line-height:0}
#thoughtPanel a.focusRegion{cursor:zoom-in}
#thoughtPanel .focusRegion img{display:block;width:auto;height:auto;max-width:100%;max-height:42dvh}
#thoughtPanel .focusRegion span{position:absolute;outline:2px solid #cf4f1b;box-shadow:inset 0 0 0 1px white}
#thoughtPanel .attachment button{flex:none}
#thoughtPanel .repeatFile{border-top:1px solid var(--tl);padding:6px 0}
#thoughtPanel .repeatFile input{width:16px}
#thoughtPanel .regionEditor .focusRegion{cursor:crosshair;touch-action:none;user-select:none;margin:6px auto}
#thoughtPanel .regionEditor .focusRegion img{width:100%;max-height:none}
#thoughtPanel .row.withCover{display:flex;align-items:center;gap:12px}
#thoughtPanel .row .focusRegion{max-width:68px;flex:none}
#thoughtPanel .row .focusRegion img{max-height:52px}
#thoughtPanel .materialPeek .focusRegion img{max-height:20dvh}
#thoughtPanel .materialPeek{max-height:24dvh;overflow:auto;overscroll-behavior:contain}
#thoughtPanel .materialPeek[data-follow-up]{max-height:clamp(88px,92dvh - 264px,48dvh);overscroll-behavior-y:auto}
#thoughtPanel .materialPeek .paper{font-size:14px}
#thoughtPanel #thPlan{margin:12px 0}
#thoughtPanel:has(#thPlan:not([hidden])) :is(.startRound,#thCompose){display:none}
#thoughtPanel .bottom{max-height:45dvh;overflow:auto}
#thoughtPanel .postActions{display:flex;gap:6px;flex-wrap:wrap;max-width:100%;margin-left:auto}
#thoughtPanel :is(#thAskPeer,#thTitle){white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#thoughtPanel #thAskPeer{max-width:min(230px,50vw)}
#thoughtPanel #thTitle{padding:3px 0;border:none;text-align:left;font-weight:650;background:none;opacity:1}
#thoughtPanel #thTitle:not(:disabled):hover{text-decoration:underline;text-underline-offset:4px}
#thoughtPanel #thTools{display:contents}
#thoughtPanel #thExtras{font-size:20px;line-height:1;padding:7px 9px;color:var(--ta)}
#thoughtPanel #thExtras[aria-expanded=true]{background:var(--ts);border-color:var(--ta)}
#thoughtPanel #thExtras:not([hidden]) + #thTools{display:flex;order:-1;flex-basis:100%;flex-wrap:wrap;gap:6px 12px}
#thoughtPanel #thExtras[aria-expanded=false]:not([hidden]) + #thTools>:not(label:has(:checked)),
#thoughtPanel #thExtras[aria-expanded=false]:not([hidden]) + #thTools:not(:has(:checked)){display:none}
#thoughtPanel #thExtras[aria-expanded=false]:not([hidden]) + #thTools label{color:var(--ta)}
${dialogueStyles}
@media(max-width:520px){#thoughtPanel{width:100vw;height:100dvh;border-radius:0;border:0}
#thoughtPanel :is(input,select,textarea){font-size:16px}#thoughtPanel button{padding:7px 9px}
#thoughtPanel .tr{gap:6px}#thoughtPanel .pane{padding-top:12px}#thoughtPanel .tr label{flex-basis:auto;min-height:36px}}
</style>
<dialog id="thoughtPanel" aria-labelledby="thTitle">
<div class="tr edge top"><button type="button" id="thBack" class="plain" hidden>‹ 全部</button>
<button type="button" id="thTitle" class="fill" disabled>一起想想</button><button type="button" id="thJump" class="plain" hidden>看原题</button>
<button type="button" id="thRefresh" class="plain">刷新</button>
<button type="button" id="thClose" class="plain" aria-label="关闭讨论">关闭</button></div>
<div class="edge hint" id="thConnection" role="status" hidden>实时更新中断，可点刷新查看。连接恢复后自动接上。</div>
${dialoguePage}
<div id="thMatches" class="tr edge" hidden><small id="thMatchInfo" class="fill" aria-live="polite"></small>
<button id="thPrev" class="plain" type="button">上一处</button><button id="thNext" class="plain" type="button">下一处</button>
<button id="thExitFind" class="plain" type="button" aria-label="结束查找">×</button></div>
<div class="pane" id="thPane">
<div id="thHome"><div class="tr"><label for="thQuestion" class="question fill">想和大家聊什么？</label>
<button type="button" id="thDialogueStart">从私聊开始</button></div>
<div class="hint" id="thOrigin" hidden></div>
<textarea id="thQuestion" rows="3" placeholder="写下问题，也可以粘贴原图或文件。"></textarea>
<div id="thSourceFiles"></div>
<button type="button" class="plain" id="thAddSource">＋ 图片或文件</button>
<div id="thSetup"></div><div class="tr"><label class="fill"><input type="checkbox" id="thIncognito">匿名讨论</label>
<button type="button" id="thCreate">只发帖</button><button type="button" id="thPair" class="cta">请两位独立想想</button></div>
<small class="privacy">系统隐藏署名，正文中自己写的姓名仍会显示。</small>
</div><div id="thExisting">
<div class="space tr"><strong>已有讨论</strong><input class="fill" type="search" id="thFind" placeholder="搜标题或一句原话" aria-label="查找讨论标题或原话">
<button type="button" class="plain" id="thNewTopic" hidden>发起讨论</button></div>
<div id="thTopics"></div></div>
<div id="thReader" hidden><div id="thIssue"></div><div id="thResult" class="summary" hidden></div>
<div id="thAudience"></div><div id="thActions" class="tr"></div>
<div id="thPlan" class="option" aria-live="polite" hidden></div><div id="thPosts" class="space"></div>
<details id="thCloseout" hidden><summary>写下结论</summary>
<textarea rows="3" id="thSummary" aria-label="本次结论" placeholder="我们决定怎么做，为什么？"></textarea>
<textarea rows="1" id="thUnresolved" aria-label="待核事项" placeholder="待核事项（可选，每行一条）"></textarea>
<div id="thLate" role="status"></div><div class="tr"><small id="thCutoff" class="fill"></small>
<button type="button" id="thReviewed" hidden>已看过新增内容</button>
<button type="button" class="cta" id="thPublish">保存结论</button></div></details></div>
<details id="thOptions"><summary id="thPick">自选同事或模型</summary>
<div id="thPeers" hidden></div>
<div class="hint" id="thHelp">可多次选择同一个模型，让它从不同角度思考。开始讨论将使用所选模型的额度。</div>
<div id="thSeats"></div><div class="tr"><button class="plain" id="thMore" type="button">＋ 添加模型</button>
<label id="thBlindLabel"><input type="checkbox" id="thBlind">首轮独立作答</label>
<button type="button" class="cta" id="thInvite" hidden>添加到本帖</button></div></details>
<div id="thPreview" class="hint" hidden></div>
</div>
<div id="thNotice" role="status" class="edge" hidden></div>
<div id="thCompose" class="edge bottom" hidden><button class="plain" type="button" id="thQuote" hidden></button>
<textarea rows="2" aria-label="补充意见" id="thText" placeholder="补充条件、提问或提出不同看法"></textarea>
<div id="thPostFiles"></div><div class="tr">
<button type="button" id="thExtras" aria-expanded="false" aria-label="更多跟帖选项" aria-controls="thTools" hidden>＋</button>
<div id="thTools"><button type="button" class="plain" id="thAddPost">＋ 图片或文件</button>
<button type="button" class="plain" id="thDialoguePick" hidden>选几句私聊原话</button>
<label><input type="checkbox" id="thAnonymous">匿名发言</label>
<label id="thFactLabel" hidden title="独立复核时也会读到这条条件"><input type="checkbox" id="thFact">补充条件</label></div><span class="fill"></span>
<div class="postActions"><button type="button" class="cta" id="thSend">发表</button>
<button type="button" class="cta" id="thAskPeer" hidden></button>
<button type="button" class="cta" id="thAskAgain" hidden>请他再答</button></div></div>
<small class="privacy">匿名只隐藏署名，正文中的姓名仍会显示。</small></div>
</dialog><script data-thought-client>(${thoughtClient.toString()})(${thoughtMaterialControls.toString()},${thoughtDialogueControls.toString()});</script>`;
}

function thoughtClient(materialControls,dialogueControls) {
  const $ = id => document.getElementById(id);
  const panel = $("thoughtPanel"), pane = $("thPane"), options = $("thOptions"), input = $("thText");
  document.body.append(panel); // May have been placed in a collapsed menu or sidebar.
  const el = (tag, value="", cls="") => {
    const item=document.createElement(tag); item.className=cls; item.textContent=String(value ?? ""); return item;
  };
  const button = (label, action, cls="plain") => {
    const b=el("button",label,cls); b.type="button"; b.onclick=action; return b;
  };
  const status = s => ({open:"讨论帖",discussing:"讨论中",concluding:"整理结论中",concluded:"已有结论",paused:"已暂停",stopped:"已停止",
    ready:"就绪",waiting:"等待中",pending:"待开始",running:"思考中",failed:"未完成",invited:"已邀请",answered:"已回答",done:"已完成",posted:"已发言",idle:"空闲",passed:"暂不发言"})[s] || "待确认";
  const notice = message => { $("thNotice").textContent=message; $("thNotice").hidden=!message; };
  const drafts=new Map(), attempts=new Map(), picks=new Set(), expanded=new Set(), questions=new Map();
  let current="", topic=null, source=null, topics=[], models=[], generation=0, refreshSeq=0, quote=null, busy=false, dirty=false;
  let sourceKey="", loading=0, syncPending=false, offline=false, roster=null;
  const chosen=new Set(), preview=$("thPreview");
  const questionBox=$("thQuestion"), fact=$("thFact");
  const closings=new Map(), closeout=$("thCloseout"), summary=$("thSummary"), unresolved=$("thUnresolved");
  let review=null, activePlan=null, followUps=new Map(), waitingReply=null;
  // A voluntary change of focus or reading position wins over a pending jump.
  const leaveReply=()=>{waitingReply=null;};
  pane.onwheel=pane.ontouchmove=panel.onkeydown=panel.oninput=leaveReply;
  panel.onfocusin=e=>{if(e.target.matches?.("input,textarea,select")) leaveReply();};
  panel.onpointerdown=e=>{if(!busy||e.target!==waitingReply?.trigger) leaveReply();};
  const fileScope=()=>current?"post:"+current:"question:"+sourceKey;
  const dialogue=dialogueControls({$,el,button,api,write,notice,getTopic:()=>topic,goTo,memberChoice,participant,
    canStart:()=>panel.open&&!current&&!busy,
    available:(stop=false)=>panel.open&&!!topic&&!busy&&(stop||(!loading&&!activePlan))});
  const files=materialControls({$,el,button,notice,scope:fileScope,
    canEdit:()=>panel.open&&!busy&&$("thDialoguePage").hidden&&(!current||!!topic),refresh:counts});
  function editQuestion(value,origin) {
    const key=origin ? JSON.stringify(origin) : "";
    if(key!==sourceKey) {
      if(questionBox.value) questions.set(sourceKey,{value:questionBox.value,anonymous:$("thIncognito").checked});
      else questions.delete(sourceKey);
      $("thSeats").replaceChildren(); $("thBlind").checked=false; options.open=false;
      $("thIncognito").checked=questions.get(key)?.anonymous || false;
    }
    questionBox.value=key===sourceKey ? (key && questionBox.value || value) : (questions.get(key)?.value ?? value);
    source=origin; sourceKey=key; files.seed(origin?.attachments,origin?.messageId);
    $("thOrigin").hidden=origin?.clientKind!=="room" || !origin?.messageId;
    if(!$("thOrigin").hidden) $("thOrigin").textContent=value ?
      "引用原群消息。讨论不会自动发回群聊。" :
      files.has()?"已带入原件。可以直接发图，也可以补一句要求。":"没有带入附件。请添加原件或文字说明。";
  }
  async function api(action, args={}) {
    const res=await fetch("/api/exoskeleton/thought",{method:"POST",cache:"no-store",redirect:"error",
      headers:{"Content-Type":"application/json"},body:JSON.stringify({action,...args}),signal:AbortSignal.timeout(45000)})
      .catch(e=>{throw Error(e.name==="TimeoutError"?"等待本机中枢超时。":e.name==="TypeError"?"与本机中枢的连接中断。":e.message);});
    const data=await res.json().catch(()=>{throw Error("暂时无法读取讨论，请稍后刷新核对。");});
    if (!res.ok || data?.ok!==true) throw Object.assign(Error(data?.error || "没有收到有效结果"),{code:data?.errorCode});
    return data;
  }
  function link(id) {
    const url=new URL(location.href);
    if(id || url.hash.startsWith("#thought=")) {
      url.hash=id ? "thought="+encodeURIComponent(id) : "";
      history.replaceState(history.state,"",url);
    }
  }
  function showList() {
    const q=$("thFind").value.trim().toLowerCase(), list=$("thTopics");
    list.replaceChildren();
    for (const item of topics) {
      const title=item.title || item.question || "未命名讨论";
      if(q && !item.match && !title.toLowerCase().includes(q)) continue;
      const cover=files.cover(item.cover);
      const match=q&&item.match?{...item.match,term:q}:undefined;
      const line=button("",()=>open(item.id,{match}),cover?"row withCover":"row");
      const text=el("span",title,"fill"), date=new Date(item.updatedAt||item.createdAt||"");
      const time=Number.isFinite(date.getTime())?date.toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}):"";
      if(cover) line.append(cover.image);
      if(item.match && item.match.excerpt!==title)
        text.append(el("small","#"+item.match.seq+" · "+item.match.excerpt));
      const count=match?.matchCount>1?match.matchCount+" 处原话":"";
      text.append(el("small",[count,status(item.state),cover?.label,time].filter(Boolean).join(" · ")));
      line.append(text);list.append(line);
    }
    if(!list.childElementCount) list.append(el("p",q?"没有找到相符的讨论":"发起的讨论会留在这里。","hint"));
  }
  function replyTo(post) {
    quote=post;
    $("thQuote").hidden=!post;
    $("thQuote").textContent=post ? "回复 #"+post.seq+" · "+(post.alias || "参与者")+"　×" : "";
    replyActions();
  }
  function canAskAgain() {
    return !!quote && !!topic && canAsk() && topic.posts.some(p=>p.seq===quote.seq&&p.canAskAgain===true);
  }
  const liveChat=()=>topic?.dialogue?.sources?.some(s=>s.live);
  const extras=$("thExtras");
  let toolsOpen=false;
  function toggleTools(open){
    toolsOpen=open;
    extras.setAttribute("aria-expanded",String(open));
  }
  extras.onclick=()=>toggleTools(!toolsOpen);
  input.onfocus=()=>toggleTools(false);
  function chatPeers(){
    if(!liveChat()||!canAsk()||topic.state!=="open")return [];
    const seats=topic.seats.filter(s=>!picks.size||picks.has(s.id));
    return seats.every(s=>s.kind==="existing_session" && !s.self && s.state!=="invited")?seats:[];
  }
  function replyActions() {
    const enabled=canAskAgain();
    const peers=enabled?[]:chatPeers(), ask=$("thAskPeer");
    ask.hidden=!peers.length;
    if(peers.length){
      const label=peers.length===1?peers[0].alias:peers.length+" 位同伴";
      ask.textContent="问"+label;
      ask.title="把新问题连同本帖原话交给"+peers.map(s=>s.alias).join("、");
      ask.onclick=()=>postReply(false,peers.map(s=>s.id));
    }
    $("thAskAgain").hidden=!enabled;
    $("thSend").textContent=enabled||liveChat()?"只跟帖":"发表";
    $("thSend").className=enabled||peers.length?"plain":"cta";
    input.placeholder=enabled?"只跟帖不会请对方重新作答。请他再答会先跟帖，核对后再发送。":
      peers.length?"接着问，或留一句话在这里":liveChat()?"给讨论补充一句话":
      quote?"发表只会跟帖，不会请对方重新作答":"补充条件、提问或提出不同看法";
  }
  // A cutoff is a point in the timeline, not a list of the texts sent to a model.
  const floorList=seqs=>Array.isArray(seqs) && seqs.length && seqs.every(n=>Number.isSafeInteger(n)&&n>0)
    ? seqs.map(n=>"#"+n).join("、") : "";
  const canAsk=()=>topic.canManage&&!topic.blindPending&&!["discussing","concluding","paused","stopped"].includes(topic.state);
  function directReply(parent,post) {
    return parent && post && post.parentSeq===parent.seq && (post.kind==="fact"?parent.canFollowUp:
      (post.kind==="post"||post.kind==="evidence")&&parent.followUpOptionalSeqs?.includes(post.seq));
  }
  // Keep a visible floor and offset rather than just the bottom of a long
  // discussion. A live reply can expand a branch above the reader.
  const jump=$("thJump"), heading=$("thTitle");
  let readingRows=new Map(), bookmark=null;
  function position(){
    const top=pane.getBoundingClientRect?.().top||0;
    for(const [seq,node] of readingRows) {
      const box=node.getBoundingClientRect?.();
      if(box?.height && box.top<=top && box.bottom>top) return {seq,offset:box.top-top,scroll:pane.scrollTop};
    }
    return {scroll:pane.scrollTop};
  }
  function restore(place){
    const node=readingRows.get(place.seq), box=node?.getBoundingClientRect?.();
    if(box?.height) pane.scrollTop+=box.top-pane.getBoundingClientRect().top-place.offset;
    else pane.scrollTop=place.scroll;
  }
  function goTo(seq){
    const destination=readingRows.get(seq);
    if(!destination) return;
    bookmark=position(); jump.textContent="回到刚才"; jump.hidden=false;
    const branch=destination.closest?.("details");
    if(branch) branch.open=true;
    if(seq===1) pane.scrollTop=0;
    else destination.scrollIntoView?.({block:"start"});
  }
  jump.onclick=()=>{
    if(!bookmark) return goTo(1);
    restore(bookmark); bookmark=null; jump.textContent="看原题"; jump.hidden=!!liveChat();
  };
  heading.onclick=()=>{if(liveChat()&&$("thDialoguePage").hidden) goTo(1);};
  // Keep only the first matching field per floor, using the same body-then-
  // detail order as the list. An open topic already contains older hits.
  const hits=new Map(), branchesByFloor=new Map(), matches=$("thMatches");
  let lookup=null, highlighted=null;
  function rememberWords(seq,node,detail) {
    if(lookup && !hits.has(seq)) {
      const at=node.textContent.toLowerCase().indexOf(lookup.term);
      if(at>=0) hits.set(seq,{node,detail,at});
    }
    return node;
  }
  function clearHighlight(){
    if(highlighted) highlighted.node.textContent=highlighted.text;
    highlighted=null;
  }
  function endLookup(){
    clearHighlight();hits.clear();lookup=null;matches.hidden=true;
  }
  function showHit(seq,scroll=true) {
    clearHighlight();
    const hit=hits.get(seq);
    if(!hit) return endLookup();
    lookup.seq=seq;
    const index=lookup.order.indexOf(seq);
    matches.hidden=lookup.order.length<2;
    $("thMatchInfo").textContent="第 "+seq+" 楼 · "+(index+1)+" / "+lookup.order.length;
    $("thPrev").disabled=index<=0;$("thNext").disabled=index===lookup.order.length-1;
    if(scroll) lookup.started=Date.now();
    const elapsed=Date.now()-lookup.started;
    if(!scroll && (!lookup.started || elapsed>=5000))return;
    const {node,detail,at}=hit, text=node.textContent, end=at+lookup.term.length;
    const mark=el("mark",text.slice(at,end));
    if(!scroll&&mark.style)mark.style.animationDelay="-"+elapsed+"ms";
    node.replaceChildren(el("span",text.slice(0,at)),mark,el("span",text.slice(end)));
    highlighted={node,text,mark};
    mark.onanimationend=()=>{if(highlighted?.mark===mark){lookup.started=0;clearHighlight();}};
    if(!scroll)return;
    const branch=branchesByFloor.get(seq);
    if(branch){branch.fold.open=true;expanded.add(branch.seq);}
    if(detail)detail.open=true;
    const row=readingRows.get(seq);
    if(row?.offsetHeight>pane.clientHeight)mark.scrollIntoView?.({block:"center"});
    else row?.scrollIntoView?.({block:"start"});
  }
  function stepHit(delta){
    const seq=lookup?.order[lookup.order.indexOf(lookup.seq)+delta];
    if(seq)showHit(seq);
  }
  $("thPrev").onclick=()=>stepHit(-1);
  $("thNext").onclick=()=>stepHit(1);
  $("thExitFind").onclick=endLookup;
  const fromDialogue=p=>p.kind==="dialogue_input"||p.kind==="dialogue_answer";
  function askFromReply(parent,post) {
    return previewPlan("rethink",{reviewSeq:parent.seq,...(post.kind==="fact"?{}:{conditionSeqs:[post.seq]})});
  }
  function postNode(post, previous, parent, joined, lastChange) {
    const own=liveChat()&&!topic.anonymous&&!post.anonymous&&(post.isOwner===true||post.kind==="dialogue_input");
    const item=el("div","",own?"item own":"item"), head=el("div","","tr");
    const cutoff=post.invitationThroughSeq, name=post.alias||"参与者";
    const invited=liveChat()&&Number.isSafeInteger(cutoff)&&cutoff>0&&cutoff<post.seq;
    const first=invited&&!joined.has(name);
    if(invited)joined.add(name);
    head.append(el("strong",first?name+"加入":name,first?"joined":""),el("small","#"+post.seq,"fill"));
    if(invited&&lastChange>cutoff)head.append(el("small","邀请时到第 "+cutoff+" 楼"));
    if(fromDialogue(post)&&!liveChat()) head.append(el("small",post.kind==="dialogue_input"?"私聊原问":"私聊原答","chatPart"));
    if(parent) head.append(button(post.kind==="dialogue_answer"?"看原问 #"+parent.seq:"回复 #"+parent.seq+" · 看原文",()=>goTo(parent.seq),"plain quotedFloor"));
    if(post.kind==="fact") head.append(el("small","补充条件","condition"));
    if(!$("thCompose").hidden) head.append(button("回复",()=>{
      if(activePlan && busy) return;
      discardPlan();replyTo(post);input.focus();
    }));
    item.append(head);
    const basis=floorList(post.inputSeqs);
    const method=post.reviewSeq?"补充回答":post.kind==="rethink"?"独立复核":post.kind==="challenge"?"独立审阅":
      post.kind==="opinion"&&post.blindAnswer!==false?"独立首答":"讨论";
    const textOnly=post.reviewSeq && Array.isArray(post.review?.materials) && post.review.materials.length===0;
    if(basis || textOnly) item.append(el("div",method+(textOnly?" · 这次只发了文字":"")+
      (basis?" · 实际带入的正文 "+basis:" · 未记录带入的楼层"),"hint"));
    else if(post.kind==="rethink") item.append(el("div","本次独立复核未记录具体带入的楼层。","hint"));
    item.append(rememberWords(post.seq,el("div",post.text,"paper")));
    files.list(item,post.attachments);
    files.review(item,post.review,topic);
    if(canAsk() && (post.canFollowUp||post.followUpOptionalSeqs?.length)) addFollowUp(item,post,previous);
    if(canAsk() && directReply(parent,post)) {
      const snapshot=topic;
      item.append(button("只请原答者看这条",()=>{
        if(snapshot!==topic) return;
        void askFromReply(parent,post);
      },"plain startRound"));
    }
    if(post.detail) {
      const d=el("details");
      d.append(el("summary","查看明细"),rememberWords(post.seq,el("div",post.detail,"paper"),d));
      item.append(d);
    }
    return item;
  }
  function timeline(posts,focusSeq) {
    const root=$("thPosts"), branches=new Map(), parents=new Map(), rendered=new Map();
    const bySeq=new Map(posts.map(p=>[p.seq,p]));
    const previous=followUps;followUps=new Map();
    if(waitingReply) {
      const {reviewSeq,after}=waitingReply;
      const reply=posts.find(p=>p.reviewSeq===reviewSeq && p.seq>after);
      if(reply && !document.activeElement?.matches?.("input,textarea,select")) focusSeq=reply.seq;
      if(reply || !(topic.progress?.action==="rethink" || topic.state==="discussing")) leaveReply();
    }
    root.replaceChildren();branchesByFloor.clear();
    const changes=new Map(), joined=new Set();
    let lastChange=0;
    for(const post of posts) {
      if(post.kind==="question" || (post.kind==="conclusion" && post.seq===topic.conclusion?.seq)) continue;
      if(post.invitationThroughSeq)changes.set(post.seq,lastChange);
      if(post.isOwner||["dialogue_input","fact","direction"].includes(post.kind))lastChange=post.seq;
      const parent=parents.get(post.parentSeq);
      if(parent&&!fromDialogue(post)) { branches.get(parent).children.push(post); parents.set(post.seq,parent); }
      else { branches.set(post.seq,{post,children:[]}); parents.set(post.seq,post.seq); }
    }
    function bringIntoView(item) {
      if(item) item.scrollIntoView?.({block:item.offsetHeight>pane.clientHeight?"start":"nearest"});
    }
    function append(container,post,branch) {
      const item=postNode(post,previous.get(post.seq),bySeq.get(post.parentSeq),joined,changes.get(post.seq));
      if(branch)branchesByFloor.set(post.seq,{seq:branch,fold:container});
      rendered.set(post.seq,item);
      container.append(item);
      const prior=rendered.get(post.reviewSeq);
      if(prior) {
        const text=Array.from(String(post.text||"").trim());
        const sample=text.slice(0,32).join("")+(text.length>32?"…":"");
        prior.append(button("已回复"+(sample?" · "+sample:"")+" · 查看 #"+post.seq,()=>{
          if(branch){expanded.add(branch);container.open=true;}
          bringIntoView(item);
        }));
      }
    }
    if(focusSeq&&parents.has(focusSeq)) expanded.add(parents.get(focusSeq));
    for(const [seq,{post,children}] of branches) {
      append(root,post);
      if(!children.length) continue;
      const fold=el("details","","branch");
      fold.open=expanded.has(seq);
      fold.ontoggle=()=>{if(fold.isConnected) fold.open?expanded.add(seq):expanded.delete(seq);};
      fold.append(el("summary",children.length+" 条回复"));
      for(const child of children) append(fold,child,seq);
      root.append(fold);
    }
    readingRows=rendered;
    readingRows.set(1,$("thIssue"));
    if(topic.conclusion?.seq) readingRows.set(topic.conclusion.seq,$("thResult"));
    if(focusSeq) bringIntoView(rendered.get(focusSeq));
  }
  function memberChoice(member,selected,update) {
    const line=el("label"), box=el("input"); box.type="checkbox"; box.checked=selected.has(member);
    box.onchange=()=>{if(box.checked)selected.add(member);else selected.delete(member);update();};
    const name=el("span",member.name);
    if(member.meta) name.append(el("small",member.meta));
    line.append(box,name);return line;
  }
  function participant({hostId,participantId,sessionId,name}) {
    return {kind:"existing_session",hostId,...(participantId?{participantId}:{sessionId,label:name.slice(0,100)})};
  }
  function showPeers(list=window.thoughtRoomRoster?.()) {
    chosen.clear(); roster=list;
    const peers=$("thPeers"); peers.replaceChildren();
    const roomId=(current ? topic?.origin : source)?.roomId;
    peers.hidden=!roster?.members.length || (current && !roomId) || (!!roomId && roster?.roomId!==roomId);
    if(peers.hidden) return;
    peers.append(el("small","只邀请勾选的原群成员，不发群消息。"));
    for(const member of roster.members) peers.append(memberChoice(member,chosen,counts));
  }
  function selection() {
    const colleagues=Array.from(chosen,participant);
    const boundRoom=current ? topic?.origin?.roomId : window.thoughtRoomRoster?.()?.roomId;
    if(colleagues.length && boundRoom!==roster.roomId) throw Error("群聊已切换，请从原群重新选择同事。");
    return colleagues.concat(Array.from($("thSeats").children,row=>{
      const model=models[row.querySelector("select").value], perspective=row.querySelector("input").value.trim();
      if(!model) throw Error("请选好每位参与者的模型，或移除空白行。");
      return {host:model.host,model:model.model,effort:model.effort,...(perspective?{perspective}:{})};
    }));
  }
  function counts() {
    const n=$("thSeats").childElementCount + chosen.size;
    const members=!$("thPeers").hidden || (topic?.origin?.roomId && topic.canManage && window.thoughtRoomMembers);
    $("thPick").textContent=n ? "待邀请 "+n+" 位" : members ? "自选同事或模型" : "自选模型";
    preview.hidden=!n || options.hidden;
    const names=[...Array.from(chosen,m=>m.name),...Array.from($("thSeats").children,row=>{
      const m=models[row.querySelector("select").value];
      return m ? [m.label||m.model,m.effort].filter(Boolean).join(" · ") : "待选模型";
    })];
    preview.textContent=n ? (current?"添加后需手动开始讨论 · ":"开始后邀请 · ")+names.join("、") : "";
    const withFiles=!current&&files.has();
    $("thCreate").textContent=n ? withFiles?"发帖并核对材料":"开始讨论" : "只发帖";
    $("thPair").textContent=withFiles?"发帖并核对两人的材料":"请两位独立想想";
    $("thCreate").className=n?"cta":"plain"; $("thPair").hidden=!!n;
    $("thBlindLabel").hidden=!!current || !n;
    $("thInvite").hidden=!current || !n || !topic?.canManage;
  }
  function addSeat() {
    const row=el("div","","option tr"), select=el("select","","fill"), groups=new Map();
    select.onchange=counts;
    select.setAttribute("aria-label","选择模型和档位");
    select.append(new Option("选择模型和档位",""));
    models.forEach((m,i)=>{
      if(!groups.has(m.host)) {
        const opt=el("optgroup"); opt.label=m.host; groups.set(m.host,opt);select.append(opt);
      }
      const effort=({low:"低",medium:"中",high:"高",xhigh:"极高",ultra:"超高",max:"最高"})[m.effort] || m.effort;
      groups.get(m.host).append(new Option([m.label || m.model,effort].filter(Boolean).join(" · "),String(i)));
    });
    const perspective=el("input"); perspective.placeholder="视角（可选），如第一次使用的人"; perspective.setAttribute("aria-label","思考视角");
    row.append(select,button("移除",()=>{row.remove();counts();}),perspective); $("thSeats").append(row); counts();
  }
  async function loadModels() {
    if(models.length || $("thMore").disabled) return;
    $("thMore").disabled=true; $("thMore").textContent="查看可用模型…";
    try {
      const data=await api("models"); models=data.models || [];
      if(!models.length) notice("目前没有可用的模型。可以先发帖，稍后再邀请。");
    }catch(e){notice(e.message);}
    finally{$("thMore").disabled=false;$("thMore").textContent=models.length?"＋ 添加模型":"重新查看模型";}
  }
  // A live update can never advance a human's review point.
  function lastFloor(){return topic?.posts.at(-1)?.seq || 0;}
  function closingState() {
    if(!topic?.canManage || closeout.hidden || !closeout.open) return;
    if(!closings.has(current)) {
      summary.value="";
      unresolved.value=[...new Set([...(topic.conclusion?.unresolvedItems || []),
        ...(topic.pendingVerifications || []).map(v=>v.summary)])].join("\n");
      closings.set(current,{cutoff:lastFloor(),summary:"",unresolved:unresolved.value});
    }
    const draft=closings.get(current), late=topic.posts.filter(p=>p.seq>draft.cutoff);
    $("thLate").replaceChildren();
    if(late.length) {
      $("thLate").append(el("strong","写结论时有新发言，请先核对。"));
      for(const p of late) $("thLate").append(el("div","#"+p.seq+" · "+p.text,"paper"));
    }
    $("thCutoff").textContent="依据截至第 "+draft.cutoff+" 楼的讨论";
    $("thReviewed").hidden=!late.length;
    $("thPublish").disabled=!!late.length || !draft.cutoff;
  }
  closeout.ontoggle=closingState;
  summary.oninput=unresolved.oninput=()=>{
    const draft=closings.get(current);
    if(draft) Object.assign(draft,{summary:summary.value,unresolved:unresolved.value});
  };
  $("thReviewed").onclick=()=>{
    const draft=closings.get(current);
    if(draft){draft.cutoff=lastFloor();closingState();}
  };
  $("thPublish").onclick=()=>{
    const draft=closings.get(current);
    if(!topic?.canManage || !draft || closeout.hidden || !closeout.open) return;
    if(!summary.value.trim()) {notice("请写下结论。");summary.focus();return;}
    if(draft.cutoff!==lastFloor())return closingState();
    void write("conclude",{summary:summary.value.trim(),readUpToSeq:draft.cutoff,
      unresolvedItems:unresolved.value.split("\n").map(s=>s.trim()).filter(Boolean)});
  };
  const hasMaterials=()=>!!topic?.posts.some(p=>p.attachments?.length);
  const startRound=(action,args)=>hasMaterials()?previewPlan(action,args):write(action,args);
  function planScope(t,reviewSeq) {
    const answer=reviewSeq&&t.posts.find(p=>p.seq===reviewSeq);
    return JSON.stringify([t.id,t.state,t.canManage,t.blindPending,t.revealed,t.updatedAt,t.posts.length,
      t.seats.map(s=>s.id),t.rethinkBasis,answer?.canFollowUp,answer?.followUpOptionalSeqs]);
  }
  function discardPlan(reason="") {
    if(!activePlan) return;
    activePlan=null;$("thPlan").replaceChildren();$("thPlan").hidden=true;
    if(reason) notice(reason);
  }
  async function previewPlan(action,args,scroll=0) {
    if(!topic || !panel.open || loading || busy) {
      if(panel.open) notice("正在更新讨论，请稍后再核对。");
      return;
    }
    const target=$("thPlan"), plan={scope:planScope(topic,args.reviewSeq),action,args};
    activePlan=plan;
    const valid=()=>activePlan===plan && panel.open && !!topic && plan.scope===planScope(topic,args.reviewSeq);
    notice("");target.hidden=false;
    target.replaceChildren(el("small","正在核对材料和参与者…"),button("取消",()=>discardPlan(args.reviewSeq?"已跟帖，未请助手再答。":"")));
    target.scrollIntoView?.({block:"nearest"});
    try {
      const {preview:data}=await api("preview",{topicId:current,mode:action,...args});
      if(!valid()) return;
      if(!data?.reviewRef || !data?.inputSeqs?.length || !data?.seats?.length)
        throw Error("没有核对到本次的材料和参与者。");
      const known=new Set(topic.posts.map(p=>p.seq));
      if(!data.inputSeqs.every(seq=>known.has(seq)))
        throw Error("讨论中有尚未显示的新发言，请刷新后核对。");
      if(args.reviewSeq) {
        const extra=args.conditionSeqs||[], delta=data.newInputSeqs||[];
        const allowed=new Set([...extra,...topic.posts.filter(p=>p.kind==="fact"||p.kind==="direction").map(p=>p.seq)]);
        const expected=new Set([1,args.reviewSeq,...delta]);
        const repeats=args.repeatMaterials||[], old=(data.materials||[]).filter(a=>!delta.includes(a.seq));
        if(data.seats.length!==1||!delta.length||!delta.every(n=>allowed.has(n))||!extra.every(n=>delta.includes(n))||
           !data.inputSeqs.every(n=>expected.has(n))||![...expected].every(n=>data.inputSeqs.includes(n))||
           old.length!==repeats.length||!repeats.every(r=>old.some(a=>a.seq===r.seq&&a.index===r.index)))
          throw Error("补看的发言或附件与本次选择不一致，请重新核对。");
      }
      const heading=action==="conclude"?"整理结论前核对材料":action==="retry_report"?"补汇总前核对材料":
        args.reviewSeq?"请原回答者补看":"将交给参与者的材料";
      target.replaceChildren(el("strong",heading));
      files.describe(target,data,topic,!!args.reviewSeq,(refs,top)=>{
        if(!valid()||busy||loading) return false;
        const next={...args};
        if(refs.length) next.repeatMaterials=refs;
        else delete next.repeatMaterials;
        void previewPlan(action,next,top);
        return true;
      },scroll);
      const row=el("div","","tr");
      const confirm=button("确认发送",()=>{
        if(!valid() || loading || busy) return;
        if(args.reviewSeq) waitingReply={reviewSeq:args.reviewSeq,after:lastFloor(),trigger:confirm};
        void write(action,{...args,reviewRef:data.reviewRef});
      },"cta");
      row.append(confirm,button("先不发",()=>{
        if(!valid()||busy) return;
        const hint=$("thCompose").hidden||$("thFactLabel").hidden?"":"可以直接发表新内容。每次复核都要带上时，请勾选“补充条件”。";
        discardPlan("本次未发送，原帖已保留。"+hint);
      }));target.append(row);
      target.scrollIntoView?.({block:"nearest"});
    } catch(e) {
      if(!valid()) return;
      discardPlan(e.message+(args.reviewSeq?" 发言已留在原帖，未请助手再答。":" 未发起调用，材料仍在原帖。"));
    }
  }
  function conditionChoices(optionalSeqs,excluded=[],previous) {
    const optional=new Set(Array.isArray(optionalSeqs)?optionalSeqs:[]);
    const candidates=optional.size?topic.posts.filter(p=>optional.has(p.seq) && Number.isSafeInteger(p.seq) && p.seq>1 &&
      !excluded.includes(p.seq) && (p.kind==="post"||p.kind==="evidence") && (typeof p.text==="string"&&p.text.trim()||p.attachments?.length)):[];
    const reopen=!!previous?.section.open;
    const selected=new Set(candidates.filter(p=>previous?.selected.has(p.seq)).map(p=>p.seq));
    const section=el("details"), title=el("summary"), choices=el("div","","reviewChoices");
    const plan=()=>selected.size?{conditionSeqs:[...selected].sort((a,b)=>a-b)}:{};
    function mount(hint,valid,update) {
      section.append(title,el("div",hint,"hint"),choices);
      section.ontoggle=()=>{
        if(!section.open || choices.childElementCount || !valid()) return;
        for(const p of candidates) {
          const row=el("label"), box=el("input");
          box.type="checkbox"; box.checked=selected.has(p.seq);
          box.onchange=()=>{
            if(!valid()) return;
            discardPlan();if(box.checked)selected.add(p.seq);else selected.delete(p.seq);update();
          };
          const files=p.attachments?.length?" · "+p.attachments.length+" 份附件":"";
          row.append(box,el("span","#"+p.seq+" · "+(p.text||"原件")+files,"fill"));choices.append(row);
        }
      };
      section.open=reopen;
    }
    return {section,title,selected,plan,mount,count:candidates.length};
  }
  function addFollowUp(item,post,previous) {
    const optional=post.followUpOptionalSeqs;
    const singleReply=optional?.length===1 && topic.posts.some(p=>p.seq===optional[0]&&directReply(post,p));
    const draft=conditionChoices(singleReply?[]:optional,post.inputSeqs,previous);
    const {section,title,count,selected,plan}=draft;
    if(!count&&!post.canFollowUp) return;
    followUps.set(post.seq,draft);
    const valid=()=>followUps.get(post.seq)===draft;
    const start=button("",()=>{
      if(!valid() || (!post.canFollowUp&&!selected.size)) return;
      void previewPlan("rethink",{reviewSeq:post.seq,...plan()});
    },"plain startRound");
    function update() {
      title.textContent=selected.size?"补看发言 "+floorList(plan().conditionSeqs)
        :post.canFollowUp?"还可带上 "+count+" 条发言":"选几条发言请他补看";
      start.disabled=!post.canFollowUp&&!selected.size;
      start.textContent=selected.size||!post.canFollowUp?"核对后请他补看":"请他补看新条件";
    }
    if(count) {
      draft.mount("只请这份回答的作者补看。勾选的发言带上正文和附件，不带署名和明细。",valid,update);
      item.append(section);
    }
    update();
    (post.canFollowUp?item:section).append(start);
  }
  function addReview(fold,filter,previous) {
    const basis=topic.rethinkBasis, defaults=floorList(basis?.inputSeqs);
    const picker=conditionChoices(defaults && basis.inputSeqs.includes(1)?basis.optionalSeqs:[],basis?.inputSeqs,previous);
    const {section,title,selected}=picker;
    const plan=()=>({...filter(),...picker.plan()});
    const draft={section,selected,plan};
    review=draft;
    const start=button("",()=>{
      if(review!==draft || !panel.open) return;
      if(loading){notice("正在更新讨论，请核对后再发起复核。");return;}
      void startRound("rethink",plan());
    },"plain startRound");
    function update() {
      const extra=floorList(plan().conditionSeqs);
      title.textContent=extra?"本次复核另选了 "+extra:"为本次复核补充发言（可选）";
      start.textContent=hasMaterials()?"核对材料并独立复核":extra?"带上所选发言，独立复核":"仅看原题与事实，独立复核";
    }
    if(picker.count) {
      picker.mount("默认带入原题、题目要求和已标明的条件（正文 "+defaults+"）。勾选的发言只在本轮带入正文和附件，不含署名和明细。",()=>review===draft,update);
      fold.append(section);
    }
    if(previous?.selected.size>selected.size) notice("有些发言已不能作为条件，请重新核对本轮选择。");
    update();fold.append(start);
    if(!hasMaterials()) fold.append(button("查看将发送的内容",()=>{
      if(review===draft) void previewPlan("rethink",plan());
    },"plain startRound"));
  }
  function showTopic(next,focusSeq,match) {
    if(activePlan && activePlan.scope!==planScope(next,activePlan.args.reviewSeq)) discardPlan("讨论有更新，请重新核对材料。");
    const first=!topic;
    $("thAnonymous").disabled=!!next.anonymous;
    if(next.anonymous || (!topic && !drafts.has(current))) $("thAnonymous").checked=!!next.anonymous;
    topic=next;
    dialogue.refresh(topic);
    const live=!!liveChat();
    jump.hidden=topic.posts?.length<2 || (live&&!bookmark);
    extras.hidden=!live;
    $("thAddPost").textContent=live?"图片或文件":"＋ 图片或文件";
    $("thDialoguePick").textContent=live?"导入问答":"选几句私聊原话";
    // A live repaint keeps the reader's actual selection, including a
    // manually closed branch. Only an explicit search jump expands it again.
    const detailOpen=hits.get(lookup?.seq)?.detail?.open;
    const oldBranch=branchesByFloor.get(lookup?.seq);
    if(oldBranch)oldBranch.fold.open?expanded.add(oldBranch.seq):expanded.delete(oldBranch.seq);
    clearHighlight();hits.clear();
    if(match?.term)lookup={term:match.term,seq:match.seq};
    const manager=topic.canManage===true;
    const {posts=[],seats=[],state,conclusion}=topic, active=state==="discussing" || state==="concluding";
    const paused=state==="stopped" || state==="paused";
    $("thReader").hidden=false;
    heading.textContent=live?topic.title||topic.question||status(state):status(state);
    heading.title=live?heading.textContent+" · 看原题":"";
    heading.disabled=!live;
    const main=$("thIssue"), result=$("thResult"), audience=$("thAudience"), actions=$("thActions");
    main.replaceChildren(rememberWords(1,el("div",topic.question || posts[0]?.text || topic.title,"paper question")));
    if(live)rememberWords(1,heading);
    files.list(main,posts[0]?.attachments);
    if(topic.redlines) main.append(el("div",topic.redlines,"paper"));
    if(topic.notice) main.append(el("div",topic.notice,"hint"));
    if(topic.historyNotice) {
      const history=el("details");
      history.append(el("summary","查看此前经过"),el("div",topic.historyNotice,"hint"));main.append(history);
    }
    if(topic.blindPending) main.append(el("div","首轮独立作答。公开前，参与者看不到别人的首答。","hint"));
    const inputs=floorList(topic.progress?.inputSeqs);
    if(inputs) main.append(el("div","本轮已带入的正文 "+inputs,"hint"));
    const stale=conclusion && (conclusion.stale ?? posts.some(p=>p.seq>conclusion.readUpToSeq && p.kind!=="conclusion"));
    result.hidden=!conclusion?.summary;
    if(!result.hidden) {
      result.replaceChildren(el("strong",stale?"上次结论":"讨论结论"),rememberWords(conclusion.seq,el("div",conclusion.summary,"paper")));
      files.review(result,posts.find(p=>p.seq===conclusion.seq)?.review,topic);
      for(const item of conclusion.unresolvedItems || []) result.append(el("div","待核对 · "+item));
      if(conclusion.hasNewInputAfterReview===true && Number.isInteger(conclusion.reviewedUpToSeq))
        result.append(el("div","复核开始时，讨论到第 "+conclusion.reviewedUpToSeq+" 楼。汇报时又读到了后续补充。","hint"));
      const returnTargetKind=topic.returnTargetKind||((topic.origin?.hostId&&topic.origin?.sessionId)?"session":(topic.origin?.roomId?"room":""));
      const canReturn=topic.returnAvailable??!!returnTargetKind;
      if(stale) result.append(el("small","有新发言未纳入这份结论，可按新条件再议。"));
      else if(manager && state==="concluded" && canReturn) {
        const isRoomReturn=returnTargetKind==="room";
        const sent=isRoomReturn
          ? {read:"已发回原群",sent:"已发回原群（未通知全群 AI）",queued:"正在发回原群",pending:"正在将结论发回原群"}
          : {read:"提问处已读",sent:"已送出，等对方阅读",queued:"已排队，等原会话接收",pending:"正在送回提问处"};
        const unknownText=isRoomReturn?"发回情况未确认，请回原群核对。":"送达情况未确认，请回提问处核对。";
        result.append(topic.delivery ? el("small",sent[topic.delivery] || unknownText)
          : button(isRoomReturn?"将结论发回原群":"送回提问处",()=>write("return")));
      }
    }
    const wasOpen=audience.firstChild?.open, previous=review;
    review=null;
    audience.replaceChildren(); actions.replaceChildren();
    const filter=()=>picks.size ? {seatIds:[...picks]} : {};
    if(seats.length) {
      const fold=el("details"); fold.open=!!wasOpen;
      const canReview=manager && !active && !paused && !topic.blindPending && seats.some(s=>s.kind!=="existing_session");
      const invitation=seat=>live && seat.state==="invited" ?
        ({read:"原会话已收到",sent:"邀请已发出，等对方接收",queued:"等待送达"})[seat.invitation]:"";
      const single=seats.length===1 && invitation(seats[0]);
      const summary=single?seats[0].alias+" · "+single:seats.length+" 位参与者";
      fold.append(el("summary",summary+(topic.anonymous?" · 匿名讨论":"")+(topic.blind?" · 首轮独立作答":"")+(canReview?" · 独立复核":"")));
      if(manager && !active && !paused) fold.append(el("small","选中要继续发言或总结的成员。留空按默认安排。"));
      for(const seat of seats) {
        const label=el("label"), box=el("input");
        box.type="checkbox"; box.checked=picks.has(seat.id);
        box.onchange=()=>{discardPlan();if(box.checked)picks.add(seat.id);else picks.delete(seat.id);replyActions();};
        if(manager && !active && !paused) label.append(box);
        const name=topic.revealed && seat.label ? seat.alias+" · "+seat.label : seat.alias;
        label.append(el("span",name || "参与者","fill"),el("small",seat.submitted?"已交 · 待公开":invitation(seat)||status(seat.state))); fold.append(label);
        if(seat.notice) fold.append(el("small",seat.notice));
        if(seat.review && ["failed","stopped","passed"].includes(seat.state)) files.review(fold,seat.review,topic);
      }
      if(canReview) addReview(fold,filter,previous);
      audience.append(fold);
    }
    options.hidden=!manager || active || paused;
    if(first && manager) showPeers();
    counts();
    const retry=topic.reportContinuation;
    if(manager && !active && state!=="stopped" && retry && state!=="concluded") {
      if(retry.available===false) actions.append(el("small",retry.notice||"暂时不能单独补汇总。"));
      else {
        const reviewedUpToSeq=retry.reviewedUpToSeq, readUpToSeq=lastFloor();
        const text=retry.hasNewInputAfterReview
          ? "复核时读到第 "+reviewedUpToSeq+" 楼。汇总会补看至第 "+readUpToSeq+" 楼，新增条件未经原复核者确认。"
          : "已有意见会保留，只请汇报者整理至第 "+readUpToSeq+" 楼。";
        actions.append(el("small",text),button("只补汇总",()=>{
          if(topic===next && !loading) void startRound("retry_report",{reviewedUpToSeq,readUpToSeq});
        },"cta startRound"));
      }
    }
    if(manager && active) actions.append(button("停止讨论",()=>write("stop"),""));
    else if(manager && paused) actions.append(button("继续讨论",()=>write("resume"),""));
    else if(manager) {
      if(seats.length) actions.append(button(stale?"按新条件再议":posts.length>1?"再讨论一轮":"开始讨论",()=>startRound("run",filter()),"startRound"));
      if(topic.blindPending) {
        const submitted=topic.hasSealedAnswers || seats.some(s=>s.submitted);
        if(submitted || topic.rounds>0 || seats.some(s=>["passed","failed","stopped"].includes(s.state)))
          actions.append(button(submitted?"提前公开首答":"结束独立作答",()=>write("unseal")));
      } else if(seats.some(s=>s.kind!=="existing_session"))
        actions.append(button(retry?"重新复核并汇总":"整理结论",()=>startRound("conclude",filter()),"plain startRound"));
    }
    if(manager && state==="concluded" && topic.anonymous && !topic.revealed && seats.length)
      actions.append(button("揭晓模型",()=>write("reveal")));
    $("thCompose").hidden=paused;
    replyActions();
    $("thFactLabel").hidden=!manager;
    if(!manager) $("thFact").checked=false;
    files.render();
    timeline(posts,focusSeq);
    closeout.hidden=!manager || paused || active || !!topic.blindPending || (state==="concluded" && !closings.has(current));
    closingState();
    if(lookup) {
      lookup.order=[...hits.keys()].sort((a,b)=>a-b);
      const detail=hits.get(lookup.seq)?.detail;
      if(detail&&!match)detail.open=!!detailOpen;
      if(!hits.has(lookup.seq)&&match)readingRows.get(match.seq)?.scrollIntoView?.({block:"start"});
      showHit(lookup.seq,!!match);
    }
    if(first&&liveChat()&&!conclusion&&!focusSeq) showLatest();
  }
  function showLatest(){
    const last=readingRows.get(topic.posts.at(-1)?.seq);
    if(last?.offsetHeight>pane.clientHeight) last.scrollIntoView({block:"start"});
    else pane.scrollTop=pane.scrollHeight;
  }
  async function reload(match) {
    if(!panel.open) return;
    if(busy){dirty=true;return;}
    const seq=++refreshSeq; loading=seq;
    try {
      const find=$("thFind").value.trim();
      const data=current ? await api("read",{topicId:current}) : await api("list",find?{find}:{});
      if(seq!==refreshSeq || !panel.open || (!current && find!==$("thFind").value.trim())) return;
      if(!current) {topics=data.topics || []; showList();}
      else if(data.topic?.id===current) {
        const place=topic&&!waitingReply&&$("thDialoguePage").hidden ? position() : null;
        // The invitation controls can grow before the next reply arrives.
        // Read the actual position after the request, just before painting.
        const follow=place && liveChat() && !bookmark && !highlighted && matches.hidden && !data.topic.conclusion &&
          pane.scrollHeight-pane.clientHeight-pane.scrollTop<=4;
        const hasNew=topic && data.topic.posts.length>topic.posts.length;
        showTopic(data.topic,match?.seq,match);
        if(!match && follow) {
          if(hasNew) showLatest();
          else pane.scrollTop=pane.scrollHeight;
        }
        else if(place) restore(place);
      }
      else notice("没有找到这条讨论。请返回全部讨论查看。");
    }catch(e){
      if(seq===refreshSeq) {
        if(current && !topic) $("thTitle").textContent="暂时无法打开";
        notice(e.message+" 可点刷新重试。");
      }
    }finally{
      if(loading===seq) {
        loading=0;
        if(syncPending){syncPending=false;void reload();}
      }
    }
  }
  async function write(action,args={},previewAfterWrite=false) {
    if(!panel.open) return;
    if(busy){notice("上一项操作仍在进行，请稍等。");return;}
    if(!args.reviewRef) discardPlan();
    const locked=activePlan, draftKey=fileScope();
    const modelReply=action==="post"&&canAskAgain();
    let startPreview="",savedReply=0,accepted=false;
    const origin=current, page=generation, questionKey=sourceKey, body={...(origin?{topicId:origin}:{}),...args};
    busy=true; ++refreshSeq; loading=0; syncPending=false;
    if(action==="create") $("thQuestion").readOnly=true;
    if(action==="conclude" && args.summary) summary.readOnly=unresolved.readOnly=true;
    const withConditions=action==="rethink" && args.conditionSeqs?.length;
    const withFiles=!!(args.attachments?.length || args.reviewRef);
    notice(withConditions?"正在确认能否带入所选发言…":"正在提交…");
    try {
      // An older daemon may accept rethink while silently ignoring conditionSeqs.
      if(withConditions || withFiles) {
        const support=await api("help").catch(()=>null);
        if(page!==generation || !panel.open) return;
        if(withFiles && support?.materials!==true) {
          notice("当前中枢未确认能带上这些材料，未发送。材料已保留，请更新或重新连接后再试。");return;
        }
        if(withConditions && support?.conditionSeqs!==true) {
          notice("未确认当前中枢支持带入所选发言，本次未发起复核。请更新或重新连接后再试。");return;
        }
        if((args.reviewRef && (!locked || locked!==activePlan || dirty)) ||
           (withConditions && !args.reviewRef && (dirty || !review || JSON.stringify(review.plan())!==JSON.stringify(args)))) {
          notice("讨论或选择已变化，本次未发起复核。请核对后再试。");return;
        }
        if(action==="create" && !sameSourceRoom()) throw Error("群聊已切换，请回原群重新核对材料。");
        notice("正在提交…");
      }
      const key=JSON.stringify([action,body]);
      const requestId=attempts.get(key) || "thought-"+crypto.randomUUID();
      attempts.set(key,requestId);
      const result=await api(action,{...body,requestId});
      if(!result.topic?.id || (origin && result.topic.id!==origin)) throw Error("未核对到原讨论，请刷新查看。");
      accepted=true;
      attempts.delete(key);
      if(action==="create" || action==="post") files.clear(draftKey);
      if(action==="conclude" && args.summary) {
        closings.delete(origin);
        if(origin===current){closeout.open=false;summary.value="";unresolved.value="";}
      }
      if(action==="post"){
        const saved=drafts.get(origin);
        const matches=(value,q,f,a)=>(value.trim()||(args.attachments?.length?"附上原件。":""))===args.text &&
          q?.seq===args.parentSeq && !!f===!!args.fact && a===args.anonymous;
        if(saved && matches(saved.value,saved.quote,saved.fact,saved.anonymous)) drafts.delete(origin);
        if(current===origin && matches(input.value,quote,fact.checked,$("thAnonymous").checked)){
          input.value="";replyTo(null);fact.checked=false;toggleTools(false);
        }
      }
      if(action==="create") {
        const matches=value=>(value.trim()||(args.attachments?.length?"请看这份材料。":""))===args.question;
        if(questions.has(questionKey) && matches(questions.get(questionKey).value)) questions.delete(questionKey);
        if(questionKey===sourceKey && matches(questionBox.value)) {
          questionBox.value="";source=null;sourceKey=""; $("thOrigin").hidden=true;
        }
      }
      if(page!==generation || !panel.open) {dirty=true;return;}
      notice("");discardPlan();
      if(action==="dialogue_share") {
        dialogue.close();
        if(!args.follow)notice("原话已放入本帖，没有发回群里。");
      } else if(action==="dialogue_stop") notice("已停止共享，已放进本帖的原话仍可回看。");
      if(action==="create" || action==="invite"){
        $("thSeats").replaceChildren(); $("thBlind").checked=false; options.open=false; showPeers(); counts();
      }
      if(action==="create" || action==="discuss"){
        if(action==="create") $("thIncognito").checked=false;
        open(result.topic.id,{loaded:result.topic});
        if(previewAfterWrite) startPreview=result.topic.id;
      }else {
        if(action==="post"){
          if(args.parentSeq) expanded.add(args.parentSeq);
          if(modelReply) {
            if(previewAfterWrite&&result.seq) savedReply=result.seq;
            else notice("已跟帖，未请助手再答。");
          }
        }
        if(["run","rethink","conclude","retry_report","stop"].includes(action)){picks.clear();review=null;followUps.clear();}
        showTopic(result.topic,action==="post"&&args.parentSeq?result.seq:undefined);
        if(action==="dialogue_share" && result.seq) goTo(result.seq);
        if(action==="post" && !args.parentSeq) pane.scrollTop=pane.scrollHeight;
      }
    }catch(e){
      if(page===generation && e.code==="new_posts"){notice("有新发言，结论草稿已保留。");dirty=true;}
      else if(page===generation && action==="dialogue_share" &&
        ["dialogue_changed","dialogue_source_changed","dialogue_closed","dialogue_incomplete"].includes(e.code))
        dialogue.changed(e.message);
      else if(page===generation) notice(e.message+" 可刷新核对，按原内容重试会沿用同一次请求。");
    }finally{
      if(["discuss","dialogue_share","dialogue_stop","conclude","stop"].includes(action))
        window.dispatchEvent(new Event("thought-sharing-change"));
      if(args.reviewSeq && !accepted) leaveReply();
      busy=false; $("thQuestion").readOnly=false; summary.readOnly=unresolved.readOnly=false;
      if(dirty){dirty=false;await reload();}
      if(startPreview && current===startPreview && panel.open && topic && !topic.progress)
        void previewPlan("run",{});
      if(savedReply && page===generation && current===origin && panel.open && topic) {
        // Resolve only the server-confirmed reply, even if a newer post arrived.
        const parent=topic.posts.find(p=>p.seq===args.parentSeq), post=topic.posts.find(p=>p.seq===savedReply);
        if(!loading && canAsk() && directReply(parent,post)) void askFromReply(parent,post);
        else notice("已跟帖 #"+savedReply+"，未请助手再答。请从这条回复重新核对。");
      }
    }
  }
  function open(id="",{question="",loaded=null,origin,match,home="start"}={}) {
    if(id && id===current && panel.open && !loaded && (topic || loading)) return;
    dialogue.close(false);$("thDialogueLinks").hidden=$("thShareEnded").hidden=true;
    readingRows.clear();branchesByFloor.clear();endLookup();toggleTools(false);
    bookmark=null;jump.hidden=true;jump.textContent="看原题";heading.disabled=true;heading.title="";
    if(current && topic) drafts.set(current,{value:input.value,quote,anonymous:$("thAnonymous").checked,fact:fact.checked});
    if(current!==id) {
      picks.clear();expanded.clear();$("thSeats").replaceChildren();options.open=false;
      $("thAudience").replaceChildren(); $("thBlind").checked=false;
    }
    leaveReply();discardPlan();current=id; ++generation; ++refreshSeq; topic=null; review=null; followUps.clear(); loading=0; syncPending=false; chosen.clear();
    closeout.open=false;
    summary.value=closings.get(id)?.summary || "";unresolved.value=closings.get(id)?.unresolved || "";
    pane.scrollTop=0; notice(""); link(current);
    $("thHome").hidden=!!current || home==="list"; $("thBack").hidden=!current;
    $("thExisting").hidden=!!current;
    if(!current) $("thNewTopic").hidden=home!=="list";
    $("thReader").hidden=true; $("thCompose").hidden=true;
    $("thTitle").textContent=current?"正在打开…":"一起想想";
    options.hidden=!!current;
    if(current) {
      $("thAudience").after(options); options.after(preview);
      const saved=drafts.get(current);
      input.value=saved?.value || ""; replyTo(saved?.quote); $("thAnonymous").checked=saved?.anonymous ?? !!loaded?.anonymous;
      fact.checked=!!saved?.fact;
    }else{
      $("thSetup").append(options,preview);
      if(origin!==undefined && (question || origin || sourceKey)) editQuestion(question,origin);
      showPeers();
    }
    files.render();counts();
    if(!panel.open) panel.showModal();
    window.dispatchEvent(new Event("thought-panel-change"));
    if(loaded) showTopic(loaded);
    else void reload(match);
    if(!current && home!=="dialogue") $(home==="list"?"thFind":"thQuestion").focus();
  }
  function sameSourceRoom() {
    if(!source?.roomId || !window.thoughtRoomRoster) return true;
    return source.roomId===window.thoughtRoomRoster()?.roomId;
  }
  function pick(action) {
    try {
      const seats=selection();
      if(action==="invite") return void write(action,{participants:seats});
      const attachments=files.chosen();
      const question=$("thQuestion").value.trim() || (attachments.length?"请看这份材料。":"");
      if(!question) {notice("请先写下问题。");$("thQuestion").focus();return;}
      const settings=action==="pair" ? {preset:"pair",autoRun:true,blindFirstRound:true}
        : {participants:seats,autoRun:seats.length>0,blindFirstRound:!!seats.length && $("thBlind").checked};
      if(attachments.length && !sameSourceRoom()) throw Error("群聊已切换，请回原群重新核对材料。");
      const previewFirst=!!attachments.length && settings.autoRun;
      if(previewFirst) settings.autoRun=false;
      const origin=source ? {...source} : (roster?.roomId ? {clientKind:"room",roomId:roster.roomId} : null);
      if(origin) delete origin.attachments;
      void write("create",{...settings,question,anonymous:$("thIncognito").checked,...(origin?{origin}:{}),
        ...(attachments.length?{attachments}:{})},previewFirst);
    }catch(e){options.open=true;notice(e.message);}
  }
  function fromHash() {
    if(location.hash.startsWith("#thought=")) open(new URLSearchParams(location.hash.slice(1)).get("thought") || "");
    else if(current && panel.open) panel.close();
  }
  $("thMore").onclick=async()=>{
    const page=generation;
    if(!models.length) await loadModels();
    if(page===generation && models.length && options.open) addSeat();
  };
  options.ontoggle=async()=>{
    if(!options.open || !$("thPeers").hidden) return;
    const page=generation, roomId=topic?.origin?.roomId;
    if(roomId && topic.canManage && window.thoughtRoomMembers){
      try {
        const members=await window.thoughtRoomMembers(roomId);
        if(page===generation && options.open && topic?.origin?.roomId===members.roomId) showPeers(members);
      }catch{if(page===generation) notice("暂时无法核对原群成员，可以稍后重新展开或单独选择模型。");}
    } else void loadModels();
  };
  $("thCreate").onclick=()=>pick("create"); $("thPair").onclick=()=>pick("pair");
  $("thInvite").onclick=()=>pick("invite");
  let searchTimer;
  $("thFind").oninput=()=>{
    clearTimeout(searchTimer);
    searchTimer=setTimeout(()=>{if(!current && panel.open) void reload();},150);
  };
  $("thQuote").onclick=()=>{replyTo(null);input.focus();};
  function postReply(askAgain,askSeats) {
    if(!current || busy || activePlan || !topic || askAgain&&!canAskAgain()) return;
    try {
      const attachments=files.chosen();
      const text=input.value.trim() || (attachments.length?"附上原件。":"");
      if(!text){input.focus();return;}
      void write("post",{text,anonymous:$("thAnonymous").checked,...(askSeats?{askSeats}:{}),...(attachments.length?{attachments}:{}),
        ...(topic.canManage && fact.checked ? {fact:true}:{}),...(quote?{parentSeq:quote.seq}:{})},askAgain);
    } catch(e){notice(e.message);}
  }
  $("thSend").onclick=()=>postReply(false);
  $("thAskAgain").onclick=()=>postReply(true);
  input.onkeydown=e=>{if(!e.isComposing && e.key==="Enter" && (e.ctrlKey || e.metaKey)){e.preventDefault(); $("thSend").click();}};
  $("thBack").onclick=()=>open("",{home:$("thNewTopic").hidden?"start":"list"});
  $("thNewTopic").onclick=()=>{
    $("thHome").hidden=false;$("thNewTopic").hidden=true;
    pane.scrollTop=0;questionBox.focus();
  };
  // A native close event can be delivered a task later. Do not leave the old
  // deep link in the address bar if the user refreshes immediately.
  $("thClose").onclick=()=>{panel.close();link("");};
  $("thRefresh").onclick=()=>{notice("");void reload();};
  panel.onclose=()=>{if(!panel.open){dialogue.close(false);leaveReply();link("");window.dispatchEvent(new Event("thought-panel-change"));}};
  $("thoughtOpen").onclick=()=>{
    const menu=$("thoughtOpen").closest('[role="menu"]');
    if(menu) {menu.hidden=true; $("roomMenuBtn")?.setAttribute("aria-expanded","false");}
    const roomId=window.thoughtRoomRoster?.()?.roomId;
    open("",{origin:roomId ? {clientKind:"room",roomId} : null});
  };
  function unlink() {
    if(source && !files.has()) {
      source=null;questions.delete(sourceKey);sourceKey="";$("thOrigin").hidden=true;
      files.render();counts();
    }
  }
  questionBox.onbeforeinput=()=>{
    if(questionBox.value && questionBox.selectionStart===0 && questionBox.selectionEnd===questionBox.value.length) unlink();
  };
  questionBox.oninput=()=>{if(!questionBox.value.trim()) unlink();};
  window.openThoughtTopic=(id,question,origin)=>open(id,{question,origin:origin||null});
  window.openThoughtList=()=>{
    if(busy)return;
    $("thFind").value="";
    open("",{home:"list"});
  };
  window.openThoughtDialogue=(conversation,memberId,query="")=>{
    if(busy || (conversation && (!conversation.hostId || !conversation.sessionId))) return;
    open("",{home:"dialogue"});
    dialogue.start(conversation,memberId,query);
  };
  window.addEventListener("thought-updated",e=>{
    const {topicId,connected,reconnect}=e.detail || {};
    if(connected!==undefined) {
      const lost=offline; offline=!connected; $("thConnection").hidden=!offline;
      if(offline || (!lost && !reconnect)) return;
    }
    if(!panel.open || (current && topicId && current!==topicId)) return;
    if(loading){syncPending=true;return;}
    void reload();
  });
  window.addEventListener("hashchange",fromHash); fromHash();
}
