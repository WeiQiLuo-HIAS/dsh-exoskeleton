// The owner can start with one conversation or add excerpts to an open topic.
// No conversation content is read until the owner chooses a source.
export const dialogueStyles=`
#thoughtPanel #thDialoguePage{display:flex;flex:1;min-height:0;flex-direction:column}
#thoughtPanel:has(#thDialoguePage:not([hidden])) :is(#thPane,#thCompose,#thDialogueLinks,#thShareEnded,#thBack,#thRefresh,#thJump,#thMatches){display:none}
#thoughtPanel #thShareEnded{font-size:13px;padding-block:5px;background:var(--ts)}
#thoughtPanel #thDialoguePage .edge{padding-block:6px}
#thoughtPanel #thDialoguePage .pane{padding-block:8px}
#thoughtPanel #thDialogueInfo{max-height:23dvh;overflow:auto}
#thoughtPanel #thDialogueLinks{padding-block:5px;background:var(--ts);max-height:19dvh;overflow:auto}
#thoughtPanel #thDialogueLinks .fill{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#thoughtPanel #thDialogueLinks .liveShare{flex-wrap:nowrap;font-size:13px}
#thoughtPanel #thDialogueLinks .liveShare .fill{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
#thoughtPanel .liveShare button{flex:none}
#directBody .direct-sharing{min-width:0;overflow-wrap:anywhere}
#directBody .direct-sharing .flex{gap:4px 10px}
#directBody .direct-sharing .grow{min-width:0;flex:1 1 12em}
#directBody .direct-sharing button{flex:none}
#thoughtPanel #thDialoguePage .row{padding-inline:6px}
#thoughtPanel #thDialoguePage label input{flex:none}
#thoughtPanel .chatTurn{display:block;border-top:1px solid var(--tl);padding:12px 0}
#thoughtPanel .chatTurn span{display:block;white-space:pre-wrap;unicode-bidi:plaintext}
#thoughtPanel .chatTurn label{align-items:flex-start;flex-wrap:nowrap}
#thoughtPanel .chatTurn input{margin-top:4px}
#thoughtPanel .chatTurn .answer{border-left:2px solid var(--tl);padding-left:10px;margin:7px 0 0 24px}
#thoughtPanel .chatTurn:has(input:checked) .answer{border-left-color:var(--ta)}
#thoughtPanel .quotedFloor{padding-block:1px;font-size:13px}
#thoughtPanel .chatPart{font-size:12px;color:var(--ta)}
#thoughtPanel #thDialogueTitle{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#thoughtPanel #thDiscuss{display:flex;flex-direction:column;min-height:0}
#thoughtPanel #thDiscuss>:not(#thDiscussLines){flex:none}
#thoughtPanel #thDiscussFind{margin-top:5px}
#thoughtPanel #thDiscussLines{min-height:72px;overflow:auto;overscroll-behavior:contain;margin:6px 0 12px}
#thoughtPanel #thDiscussLines .row{display:grid;grid-template-columns:2.4em 1fr;align-items:baseline;gap:8px;padding:6px 8px;white-space:pre-wrap;unicode-bidi:plaintext}
#thoughtPanel #thDiscussLines .row>small{color:var(--ta);text-align:right}
#thoughtPanel #thDiscussLines .row[aria-pressed=true]{background:var(--ts);box-shadow:inset 3px 0 var(--ta)}
#thoughtPanel #thDiscussLines .startHere{display:inline-block;margin-right:8px;font-size:12px;color:var(--ta);font-weight:650}
@media(max-height:700px){#thoughtPanel #thDiscussLines .row{padding-block:4px}}
#thoughtPanel #thDiscussPeople{max-height:34%;overflow:auto;overscroll-behavior:contain}
#thoughtPanel #thDiscussPeople label{flex-wrap:nowrap;padding:7px 2px;border-bottom:1px solid var(--tl)}
#thoughtPanel #thDiscussPeople small{margin-left:.7em}
#thoughtPanel #thDiscussWho{max-height:12dvh;overflow:auto}
`;
export const dialoguePage=`
<div id="thDialogueLinks" class="edge" hidden></div>
<div id="thShareEnded" class="tr edge" hidden></div>
<section id="thDialoguePage" aria-labelledby="thDialogueTitle" hidden>
<div class="tr edge"><button type="button" class="plain" id="thDialogueBack">‹ 返回本帖</button>
<strong id="thDialogueTitle" class="fill">选择一条私聊</strong></div>
<div class="edge" id="thDialogueSearchRow"><input type="search" id="thDialogueSearch" aria-label="找私聊" placeholder="输入对话名或助手名"></div>
<div class="edge hint" id="thDialogueInfo" hidden></div>
<div class="pane" id="thDialogueList"></div>
<div class="pane" id="thDiscuss" hidden>
<div class="tr"><span id="thDiscussRange" class="fill hint" aria-live="polite"></span>
<button type="button" class="plain" id="thDiscussWhole" hidden>改用整段</button></div>
<input type="search" id="thDiscussFind" aria-label="查找原话" placeholder="查找原话，点一句改起点" hidden>
<div id="thDiscussLines" aria-label="点一句，从这句开始"></div>
<div class="tr"><strong class="fill">还想请谁一起聊？</strong>
<button type="button" id="thDiscussOthers" class="plain" hidden>找其他会话</button></div>
<input type="search" id="thDiscussFilter" aria-label="查找同伴" placeholder="找会话或助手" hidden>
<div id="thDiscussPeople"></div></div>
<div id="thDiscussBar" class="tr edge bottom" hidden><span class="hint fill" id="thDiscussWho"></span>
<button type="button" id="thDiscussGo" class="cta" disabled>开始讨论</button></div>
<div class="edge bottom" id="thDialogueActions" hidden>
<div id="thFollowLine" hidden><label><input id="thFollowDialogue" type="checkbox"><span class="fill">这条私聊后面的问答也放进本帖</span></label>
<small>该会话接下来的完整文字问答都会共享，直至停止或结帖。</small></div>
<div class="tr"><button type="button" class="plain" id="thDialogueAll">全选已展开</button>
<span class="fill"></span><button type="button" id="thDialogueShare" class="cta" disabled>带入本帖</button></div></div>
</section>`;

// Serialized into the room page. Keep this function independent of Node.
export function thoughtDialogueControls({$,el,button,api,write,notice,getTopic,available,goTo,canStart,memberChoice,participant}) {
  const page=$("thDialoguePage"), list=$("thDialogueList"), pick=$("thDialoguePick");
  const search=$("thDialogueSearch"), title=$("thDialogueTitle"), back=$("thDialogueBack");
  const actions=$("thDialogueActions"), info=$("thDialogueInfo"), all=$("thDialogueAll");
  const share=$("thDialogueShare"), follow=$("thFollowDialogue"), links=$("thDialogueLinks");
  let revision=0, reading=false, sending=false, source=null, proof=null, choices=[];
  const startButton=$("thDialogueStart"), discussion=$("thDiscuss"), bar=$("thDiscussBar");
  const linesBox=$("thDiscussLines"), find=$("thDiscussFind"), people=$("thDiscussPeople"), filter=$("thDiscussFilter");
  const whole=$("thDiscussWhole"), others=$("thDiscussOthers"), go=$("thDiscussGo");
  let directory=null, audienceKey="", scroll=0, partial=false, starting=false;
  const rows=[];
  page.hidden=pick.hidden=links.hidden=discussion.hidden=bar.hidden=true;
  const current=token=>token===revision&&!page.hidden&&$("thoughtPanel").open;
  const audience=t=>JSON.stringify([t.id,t.anonymous,t.revealed,t.seats?.map(s=>[s.id,s.alias])]);
  function reset(){
    ++revision; reading=sending=partial=false;
    rows.length=0; choices=[]; proof=source=null;title.title=""; follow.checked=false;
    actions.hidden=info.hidden=true; info.replaceChildren();
    discussion.hidden=bar.hidden=true;list.hidden=false;
    linesBox.replaceChildren();people.replaceChildren();people.inert=false;filter.value="";
    find.value="";find.hidden=true;
    whole.onclick=others.onclick=go.onclick=filter.oninput=find.oninput=null;
    $("thDiscussRange").textContent=$("thDiscussWho").textContent="";
    list.replaceChildren(); list.scrollTop=0;
  }
  function close(restore=true){
    if(page.hidden) return;
    const trigger=starting?startButton:pick;
    reset(); directory=null; starting=false; search.value=""; title.textContent="选择一条私聊";
    page.hidden=true;
    if(restore) {$("thPane").scrollTop=scroll;trigger.focus?.({preventScroll:true});}
  }
  function refresh(t){
    const allow=t.canManage && !!t.dialogue && !t.blindPending && !["stopped","paused"].includes(t.state);
    pick.hidden=!allow;
    if(!page.hidden && (!allow||audienceKey!==audience(t))) {
      close();notice("本帖参与者或状态有变化，请重新选择要分享的原话。");
    }
    links.replaceChildren();
    const ended=$("thShareEnded");
    ended.hidden=true;ended.replaceChildren();
    for(const s of t.dialogue?.sources||[]) {
      if(s.live && s.following===false) {
        ended.hidden=false;
        ended.append(el("span","已停止共享，后续私聊不进本帖","fill"));
        if(allow && !t.anonymous && s.hostId && s.sessionId)
          ended.append(button("看原私聊",()=>readOriginal(t.id,s),"plain"));
      }
      if(!s.following&&!s.notice) continue;
      const live=s.live&&s.following;
      const row=el("div","",live?"tr liveShare":"tr"), label=s.label||"这条私聊";
      const text=live?"后续问答会进入《"+(t.title||"本帖")+"》":(s.following?"正在共享":"共享已停")+" · "+label;
      const desc=el("span",text,"fill");
      desc.title=(live?label+" · ":"")+text+(s.count?" · "+s.count+" 轮":"");row.append(desc);
      if(s.lastQuestionSeq)row.append(button(live?"看最新":"看最新问答",()=>goTo(s.lastQuestionSeq)));
      if(s.following) {
        const stop=button("停止共享",()=>{
          if(!available(true)||getTopic()?.id!==t.id) return;
          void write("dialogue_stop",{sourceId:s.id});
        });
        stop.setAttribute("aria-label","停止共享 "+label);row.append(stop);
      }
      links.append(row);
      if(s.notice) links.append(el("small",s.notice));
    }
    links.hidden=!links.childElementCount;
  }
  // Read-only. Never select lines for sharing or resolve the source by display name.
  async function readOriginal(topicId,s){
    const t=getTopic();
    if(!available(true)||t?.id!==topicId||!t.canManage||t.anonymous||!page.hidden||
       !t.dialogue?.sources?.some(d=>d.id===s.id&&d.live&&d.following===false&&d.hostId===s.hostId&&d.sessionId===s.sessionId)) return;
    reset();scroll=$("thPane").scrollTop;audienceKey=audience(t);
    page.hidden=false;$("thDialogueSearchRow").hidden=true;
    back.textContent="‹ 返回本帖";title.textContent=s.label||"原私聊";
    info.hidden=false;info.textContent="仅你可见，查看不会恢复共享。";
    list.append(el("p","正在读取问答…","hint"));back.focus();
    const token=revision;
    try{
      const {hostId,sessionId,workspaceDir}=s;
      const {lines,incomplete}=await api("conversation",{source:{hostId,sessionId,workspaceDir}});
      if(!current(token))return;
      list.replaceChildren();
      if(incomplete)info.append(el("span"," 部分原话未读到。"));
      for(const line of lines){
        const row=el("div","","chatTurn");
        row.append(el("small",line.user?"我":"助手"),el("span",line.text));
        list.append(row);
      }
      if(!lines.length)list.append(el("p","暂无可查看的原话。","hint"));
      list.scrollTop=list.scrollHeight;
    }catch(e){if(current(token))list.replaceChildren(el("p",e.message,"hint"));}
  }
  function distinguish(items) {
    const names=new Map();
    for(const item of items){
      if(!names.has(item.name))names.set(item.name,[]);
      names.get(item.name).push(item);
    }
    for(const same of names.values())same.forEach((item,i)=>{
      item.meta=item.archived?"已归档":"";
      if(same.length===1)return;
      const field=["host","project","time"].find(k=>item[k]&&same.every(other=>other===item||other[k]!==item[k]));
      const detail=field?item[field]:"会话 "+(i+1);
      item.meta=[detail,item.meta].filter(Boolean).join(" · ");
    });
    return items;
  }
  const hostLabel=id=>({codex:"Codex",antigravity:"反重力",dsh:"DSH"})[id]||id;
  function sessions(r) {
    const found=new Map();
    const topic=starting?null:getTopic().dialogue;
    const supported=starting?["codex","antigravity","dsh"]:topic.supportedHosts;
    const live=topic?.sources?.filter(s=>s.live)||[];
    const hosts=new Map((r.hosts||[]).map(h=>[h.hostId,h.hostName]));
    function add(s,fallback){
      const hostId=s?.hostId||fallback, sessionId=s?.sessionId||s?.id;
      if(!hostId||!sessionId) return;
      if(Array.isArray(supported)&&!supported.includes(hostId)) return;
      if(live.some(d=>d.hostId===hostId&&d.sessionId===sessionId)) return;
      const workspaceDir=s.workspaceDir||s.cwd||"", project=s.projectName||workspaceDir.split(/[\\/]/).filter(Boolean).pop();
      const at=Date.parse(s.updatedAt||s.updateTime||"");
      const label=(s.title||s.name||"未命名对话").slice(0,300);
      const host=hosts.get(hostId)||hostLabel(hostId);
      const time=Number.isFinite(at)?new Date(at).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"}):"";
      const detail=[label,host,project,Number.isFinite(at)?new Date(at).toLocaleString():null,s.archived?"已归档":null].filter(Boolean).join(" · ");
      const key=JSON.stringify([hostId,sessionId]);
      if(!found.has(key)) found.set(key,{source:{hostId,sessionId,label,...(workspaceDir?{workspaceDir}:{})},
        name:label,archived:s.archived,detail,project,time,at:at||0,host});
    }
    for(const h of r.hosts||[]) for(const s of h.sessions||[]) add(s,h.hostId);
    for(const s of r.sessions||[]) add(s);
    return distinguish([...found.values()].sort((a,b)=>b.at-a.at));
  }
  function draw(){
    if(source||page.hidden||!directory) return;
    list.replaceChildren();
    const term=search.value.trim().toLowerCase();
    for(const entry of directory) {
      if(term&&!entry.detail.toLowerCase().includes(term)) continue;
      const row=button(entry.source.label,()=>show(entry.source),"row");
      row.title=entry.detail;
      if(entry.meta)row.append(el("small",entry.meta));
      list.append(row);
    }
    if(!list.childElementCount) list.append(el("p",term?"没找到这条对话，请试试别的名字。":"还没有其他可选的会话。","hint"));
  }
  async function readDirectory(token){
    if(directory) return;
    const res=await fetch("/api/exoskeleton/sessions",{method:"GET",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(15000)});
    const data=await res.json();
    if(!current(token)) return;
    if(!res.ok||data?.ok===false) throw Error();
    directory=sessions(data);
  }
  async function showList(){
    reset(); back.textContent=starting?"‹ 返回":"‹ 返回本帖";title.textContent="选择一条私聊";
    $("thDialogueSearchRow").hidden=false;
    search.focus();notice("");
    if(directory) return draw();
    const token=revision;
    list.replaceChildren(el("p","正在找本机会话…","hint"));
    try {
      await readDirectory(token);
      if(current(token)) draw();
    }catch {
      if(current(token)) list.replaceChildren(el("p","暂时读不到本机会话。","hint"),button("重试",showList));
    }
  }
  function open(start=false,conversation,memberId,query=""){
    if(!page.hidden || (start ? !canStart() : !available()||pick.hidden)) return;
    starting=start;scroll=$("thPane").scrollTop;
    page.hidden=false;audienceKey=start?"":audience(getTopic());notice("");
    if(!conversation) {search.value=query;return showList();}
    const {hostId,sessionId,workspaceDir,title:label}=conversation;
    void show({hostId,sessionId,label:label||hostId,...(workspaceDir?{workspaceDir}:{})},undefined,memberId);
  }
  const selected=()=>choices.filter(row=>row.box.checked).map(row=>row.id);
  function counts(){
    const count=selected().length;
    all.hidden=!choices.length;
    all.disabled=reading||sending;
    all.textContent=count===choices.length?"取消全选":"全选已展开";
    share.disabled=reading||sending||(!count&&!follow.checked);
    share.textContent=sending?"正在共享…":count?"带入 "+count+" 轮"+(follow.checked?"并继续共享":""):follow.checked?"共享后续问答":"带入本帖";
    follow.disabled=sending;
    for(const {box} of choices) box.disabled=sending;
  }
  function turnNode(turn){
    const row=el("article","","chatTurn"), prompt=el("label"), box=el("input");
    box.type="checkbox"; box.disabled=!!turn.shared; box.onchange=counts;
    const words=el("div","","fill");
    words.append(el("small",turn.shared?"已带入 · 我问":"我问"));
    for(const input of turn.inputs) words.append(el("span",input.text));
    prompt.append(box,words);
    const answer=el("div","","answer");
    answer.append(el("small","助手答"),el("span",turn.answer.text));
    row.append(prompt,answer);
    return {id:turn.id,box,node:row,shared:turn.shared};
  }
  function discuss(lines,memberId,token,incomplete){
    if(!Array.isArray(lines)||!lines.length) throw Error("这段私聊还没有可一起讨论的原话。");
    const roster=window.thoughtRoomRoster?.();
    const members=new Map((roster?.members||[]).map(m=>[m.participantId,m]));
    members.delete(memberId);
    const group=distinguish([...members.values()].map(m=>({...m,host:hostLabel(m.hostId),detail:m.name+" · "+hostLabel(m.hostId)})));
    const invited=new Set();
    let from=-1, candidates=group, adjusting=false;
    const batch=16, indices=lines.map((_,i)=>i);
    let first=Math.max(0,lines.length-batch), end=lines.length;
    const active=()=>current(token)&&!sending;
    list.hidden=true;discussion.hidden=bar.hidden=false;
    discussion.scrollTop=0;
    function range(){
      whole.hidden=from<0;
      const line=lines[from], withQuestion=line&&!line.user&&line.parentId;
      $("thDiscussRange").textContent=from<0
        ?(incomplete?"部分原话未读到，共享可读内容和后续问答。":"共享整段私聊和后续问答。")+"点一句可改起点。"
        :"从第 "+(from+1)+" 句开始，"+(withQuestion?"带上对应原问和后续问答。":"共享后续问答。");
    }
    function returnToLine(){
      first=Math.max(0,Math.min(from-2,lines.length-batch));
      end=Math.min(lines.length,first+batch);
      displayLines(true);
    }
    function displayLines(focus=false){
      linesBox.replaceChildren();
      let anchor;
      const term=find.value.trim().toLowerCase();
      const matches=term?indices.filter(i=>lines[i].text.toLowerCase().includes(term)):indices;
      if(!matches.length)linesBox.append(el("p","没找到这句话，试试几个关键词。","hint"));
      const line=lines[from];
      const start=line&&!line.user&&line.parentId?lines.findIndex(p=>p.id===line.parentId):from;
      const collapsed=!term && start>0 && !adjusting;
      if(collapsed) linesBox.append(button("前 "+start+" 句不分享 · 调整起点",()=>{
        if(!active())return;
        adjusting=true;returnToLine();
      },"plain"));
      else if(first) linesBox.append(button("看更早的对话",()=>{
        if(!active()) return;
        first=Math.max(0,first-batch);displayLines();linesBox.scrollTop=0;
      }));
      for(const i of matches.slice(first,end)){
        if(collapsed && i<start)continue;
        const part=lines[i];
        const row=button("",()=>{
          if(!active()) return;
          from=i;adjusting=false;range();
          find.value="";
          returnToLine();
        },"row");
        row.title="从这句开始 · 第 "+(i+1)+" 句";row.setAttribute("aria-pressed",String(i===from));
        const words=el("span",part.text);
        if(term){
          const hit=part.text.toLowerCase().indexOf(term);
          const left=Math.max(0,hit-38), right=Math.min(part.text.length,hit+term.length+56);
          words.replaceChildren(el("small","第 "+(i+1)+" 句"),
            el("span",(left?"…":"")+part.text.slice(left,hit)),el("strong",part.text.slice(hit,hit+term.length)),
            el("span",part.text.slice(hit+term.length,right)+(right<part.text.length?"…":"")));
        }
        if(i===from){
          const selected=el("span");
          selected.append(el("span","从这句开始","startHere"),words);
          row.append(el("small",part.user?"我":"助手"),selected);
        } else row.append(el("small",part.user?"我":"助手"),words);
        linesBox.append(row);
        if(i===from)anchor=row;
      }
      if(end<matches.length)linesBox.append(button("看后面的对话",()=>{
        if(!active())return;
        end=Math.min(matches.length,end+batch);displayLines();
      }));
      if(focus)anchor?.scrollIntoView?.({block:anchor.offsetHeight>linesBox.clientHeight?"start":"center"});
    }
    find.hidden=lines.length<=batch && lines.reduce((n,line)=>n+line.text.length,0)<900;
    find.oninput=()=>{
      if(!active())return;
      const searching=!!find.value.trim();
      if(!searching&&from>=0)return returnToLine();
      first=searching?0:Math.max(0,lines.length-batch);
      end=searching?batch:Math.min(lines.length,first+batch);
      displayLines();linesBox.scrollTop=first?linesBox.scrollHeight:0;
    };
    whole.onclick=()=>{
      if(!active())return;
      from=-1;adjusting=false;range();
      find.value="";find.oninput();
    };
    range();displayLines();linesBox.scrollTop=first?linesBox.scrollHeight:0;
    function count(){
      go.disabled=sending||!invited.size;
      go.textContent=sending?"正在邀请…":"开始讨论";
      $("thDiscussWho").textContent=invited.size?"邀请 "+Array.from(invited,m=>[m.name,m.meta].filter(Boolean).join(" · ")).join("、"):"选好同伴即可开始，随时可停止共享。";
    }
    function showPeople(){
      const term=filter.value.trim().toLowerCase();
      people.replaceChildren();
      filter.hidden=candidates.length<=8;
      for(const m of candidates){
        if(term&&!m.detail.toLowerCase().includes(term))continue;
        const choice=memberChoice(m,invited,count);choice.title=m.detail;
        people.append(choice);
      }
      if(!people.childElementCount)people.append(el("p",term?"没找到这位同伴。":"还没有其他可邀请的会话。","hint"));
    }
    async function showOthers(){
      if(!active())return;
      others.disabled=true;
      if(!group.length)people.replaceChildren(el("p","正在找同伴…","hint"));
      try{
        await readDirectory(token);
        if(!active())return;
        const extra=directory.filter(({source:s,archived})=>!archived&&(s.hostId!==source.hostId||s.sessionId!==source.sessionId));
        // Match keyOf(host, sid) in project-room-feed. Display names can collide.
        const local=await Promise.all(extra.map(async({source:s,detail,host,project,time})=>{
          if(group.length&&crypto.subtle){
            const raw=new TextEncoder().encode(JSON.stringify([s.hostId,s.sessionId]));
            const hash=new Uint8Array(await crypto.subtle.digest("SHA-256",raw));
            const id="p-"+Array.from(hash.slice(0,11),n=>n.toString(16).padStart(2,"0")).join("");
            if(members.has(id))return;
          }
          return {hostId:s.hostId,sessionId:s.sessionId,name:s.label,detail,host,project,time};
        }));
        if(!active())return;
        candidates=distinguish(group.concat(local.filter(Boolean)));
        others.hidden=true;filter.value="";showPeople();count();
        if(!filter.hidden)filter.focus();
      }catch{
        if(active()&&!group.length)people.replaceChildren(el("p","暂时读不到其他会话。","hint"),button("重试",showOthers));
        else if(active())notice("暂时读不到其他会话，可再点一次「找其他会话」。");
      }finally{if(current(token))others.disabled=false;}
    }
    filter.oninput=showPeople;
    others.hidden=!group.length;others.disabled=false;others.onclick=showOthers;
    count();
    if(group.length)showPeople();else void showOthers();
    go.onclick=async()=>{
      if(!active()||!canStart()||!invited.size)return;
      const participants=Array.from(invited,participant);
      const roomId=participants.some(p=>p.participantId)?roster.roomId:null;
      if(roomId&&window.thoughtRoomRoster?.()?.roomId!==roomId){
        notice("群聊已切换，请回原群选择同伴。");return;
      }
      sending=true;count();people.inert=true;
      try {
        await write("discuss",{source,participants,...(from<0?{}:{messageId:lines[from].id}),
          ...(roomId?{origin:{clientKind:"room",roomId}}:{})});
      }finally{
        if(current(token)){sending=false;people.inert=false;count();}
      }
    };
  }
  async function show(next,beforeId,memberId){
    if(page.hidden||sending) return;
    if(!beforeId) {
      reset(); source=next;
      $("thDialogueSearchRow").hidden=true;back.textContent="‹ 换一条私聊";
      const entry=directory?.find(e=>e.source===source);
      title.textContent=(entry?.host||hostLabel(source.hostId))+" · "+source.label;
      title.title=entry?.detail||source.label+" · "+hostLabel(source.hostId);
      back.focus();
    }
    const token=++revision, topicId=getTopic()?.id;
    reading=true;counts();
    list.replaceChildren(el("p","正在读取问答…","hint"),...rows.map(r=>r.node));
    try {
      if(starting){
        const data=await api("conversation",{source});
        if(current(token))discuss(data.lines,data.participantId||memberId,token,data.incomplete);
        return;
      }
      const data=await api("dialogue_preview",{topicId,source,...(beforeId?{beforeId}:{})});
      if(!current(token)) return;
      if(!Array.isArray(data.turns)||!data.previewRef) throw Error("未找到可核对的原话。");
      if(!beforeId) {
        proof=data.previewRef;
        info.hidden=actions.hidden=false;
        info.replaceChildren(el("div","放进「"+getTopic().title+"」。本帖参与者（含以后加入的人）都可看，不发回群里。"+
          (data.audience?.length?"当前参与者有 "+data.audience.join("、")+"。":"")));
        if(data.anonymous) info.append(el("div","匿名只隐藏署名，原话里的名字仍会显示。"));
        if(data.following) info.append(el("div","这条私聊的后续问答正在共享。"));
        $("thFollowLine").hidden=!data.canFollow || !!data.following;
      }
      if(data.incomplete&&!partial) {
        partial=true;
        info.append(el("div","原会话里有些问答只有节选，已略过。这次只能选择完整文字问答，无法开启后续共享。"));
        follow.checked=false;$("thFollowLine").hidden=true;
      }
      const ids=new Set(rows.map(r=>r.id));
      rows.unshift(...data.turns.filter(t=>!ids.has(t.id)&&ids.add(t.id)).map(turnNode));
      choices=rows.filter(r=>!r.shared);
      list.replaceChildren();
      if(data.nextBeforeId && data.nextBeforeId!==beforeId)
        list.append(button("更早的问答",()=>show(next,data.nextBeforeId)));
      if(!rows.length) list.append(el("p","这段记录里还没有完整的文字问答。","hint"));
      list.append(...rows.map(r=>r.node));
      // Recent exchanges are usually why the owner opened this panel. On
      // earlier pages start at the newly revealed, oldest question instead.
      const last=rows.at(-1)?.node;
      list.scrollTop=beforeId||!last?0:list.scrollHeight;
      if(!beforeId&&last?.offsetHeight>list.clientHeight) last.scrollIntoView?.({block:"start"});
    }catch(e){
      if(current(token)) list.replaceChildren(el("p",e.message,"hint"),
        button("重试",()=>show(next,beforeId,memberId)),...rows.map(r=>r.node));
    }finally{
      if(current(token)) {reading=false;counts();}
    }
  }
  const start=(conversation,memberId,query)=>open(true,conversation,memberId,query);
  startButton.onclick=()=>start();pick.onclick=()=>open();search.oninput=draw;follow.onchange=counts;
  back.onclick=()=>{if(!sending) source?showList():close();};
  all.onclick=()=>{
    const select=selected().length!==choices.length;
    for(const {box} of choices) box.checked=select;
    counts();
  };
  share.onclick=async()=>{
    if(!proof||!source||share.disabled||page.hidden||!available()) return;
    const token=revision;
    sending=true;counts();
    try {
      await write("dialogue_share",{source,previewRef:proof,turnIds:selected(),...(follow.checked?{follow:true}:{})});
    }finally{
      if(current(token)){sending=false;counts();}
    }
  };
  $("thoughtPanel").oncancel=e=>{if(!page.hidden){e.preventDefault();close();}};
  function changed(message){
    notice(message);
    if(!page.hidden&&source) {
      const token=revision;
      $("thNotice").append(button("重新预览",()=>{if(current(token)){notice("");void show(source);}}));
    }
  }
  return {start,close,refresh,changed};
}
