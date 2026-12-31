import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { keyOf } from "./project-room-feed.mjs";
import { Script } from "node:vm";
import { thoughtViewHtml } from "./thought-view.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

// Small deliberately strict DOM. Requests are captured at the public HTTP boundary.
class Element {
  constructor(tag) {
    this.tag=tag; this.children=[]; this.value=""; this.checked=false; this.hidden=false; this.open=false;
    this.text=""; this.attributes={}; this.scrollHeight=420;
  }
  get textContent() { return this.text+this.children.map(c=>c.textContent).join(""); }
  set textContent(text) { this.children=[]; this.text=text; }
  set innerHTML(_) { throw Error("No HTML rendering of posts or model labels"); }
  get childElementCount() {return this.children.length;}
  get firstChild() {return this.children[0];}
  setAttribute(key,value) {this.attributes[key]=value;}
  append(...nodes) {for (const node of nodes) {node.remove();node.parent=this;this.children.push(node);}}
  after(item) {this.parent?.append(item);}
  remove() {
    if(this.parent) this.parent.children=this.parent.children.filter(x=>x!==this);
    this.parent=null;
  }
  replaceChildren(...nodes) {this.textContent="";this.append(...nodes);}
  querySelector(tag) {return this.children.find(c=>c.tag===tag);}
  closest() {return null;}
  click() {if(!this.disabled) this.onclick?.();}
  focus() {this.focused=true;}
  scrollIntoView(options) {this.scrolled=options.block;}
  showModal() {this.open=true;}
  close() {this.open=false;this.onclose?.();}
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(handler,hash="") {
  const html=thoughtViewHtml();
  const nodes=new Map();
  for(const match of html.matchAll(/<(\w+)\b[^>]*\bid="([^"]+)"/g)) {
    assert.ok(!nodes.has(match[2]), "duplicate element ID "+match[2]);
    nodes.set(match[2],new Element(match[1]));
  }
  const $=id=>nodes.get(id), calls=[], listeners={};
  const location={href:"http://localhost/rooms?workspaceDir=x"+hash,hash};
  const script=html.match(/<script data-thought-client>([\s\S]*?)<\/script>/)[1];
  const win={addEventListener:(name,cb)=>{listeners[name]=cb;},dispatchEvent:event=>listeners[event.type]?.(event)};
  const history={replaceState(_,__,url){location.href=url.href;location.hash=url.hash;}};
  new Script(script).runInNewContext({
    document:{getElementById:$,createElement:t=>new Element(t),body:new Element("body")},
    location,history,window:win,URL,URLSearchParams,AbortSignal,Event,TextEncoder,setTimeout,clearTimeout,
    crypto:{randomUUID,subtle:{digest:async(algorithm,bytes)=>createHash(algorithm).update(bytes).digest()}},
    FileReader:class {readAsDataURL(file){this.result="data:"+file.type+";base64,"+file.sample;this.onload();}},
    Option:class extends Element {constructor(label,value){super("option");this.textContent=label;this.value=value;}},
    async fetch(path,options) {
      if(path==="/api/exoskeleton/sessions"){
        assert.equal(options.method,"GET");
        const q={action:"sessions"};calls.push(q);
        const data=await handler(q);
        return {ok:true,json:async()=>({ok:true,...data})};
      }
      assert.equal(options.method,"POST");
      if(path==="/api/exoskeleton/project-room/upload"){
        const q={action:"upload",...JSON.parse(options.body)};
        calls.push(q);const data=await handler(q);
        return {ok:true,json:async()=>({ok:true,...data})};
      }
      assert.equal(path,"/api/exoskeleton/thought");
      const q=JSON.parse(options.body);
      calls.push(q);
      if(!["models","read","list","help","preview","dialogue_preview","conversation"].includes(q.action)) assert.ok(q.requestId);
      const data=await handler(q);
      return {ok:true,json:async()=>({ok:true,...data})};
    },
  });
  return {$,calls,win,location};
}
test("记得原话也能翻回帖子，点开命中的楼中楼后能继续追读", async()=>{
  const {$,calls,win}=fixture(q=>q.action==="list"?{topics:q.find==="补个证据"?[
    {id:"tea",title:"茶杯",state:"open",match:{seq:3,excerpt:"补个证据"}}
  ]:[]}:{topic:base()});
  win.openThoughtTopic("");
  await tick();
  $("thFind").value="补个证据";
  $("thFind").oninput();
  await new Promise(resolve=>setTimeout(resolve,220));
  assert.equal(calls.at(-1).find,"补个证据");
  assert.match($("thTopics").textContent,/茶杯#3 · 补个证据/);
  $("thTopics").firstChild.click();
  await tick();
  const group=$("thPosts").querySelector("details");
  assert.equal(group.open,true);
  assert.equal(group.children[1].scrolled,"start");
});
const base=(id="tea")=>({
  id,title:"茶杯",state:"open",question:"哪一版？",anonymous:true,canManage:true,
  posts:[{seq:1,kind:"question",text:"哪一版？"},{seq:2,text:"<img src=x>",alias:"北风"},
    {seq:3,parentSeq:2,text:"补个证据",alias:"小雨"},{seq:4,parentSeq:3,text:"再补充",alias:"飞鸟"}],
  seats:[{id:"internal-one",alias:"北风",state:"ready",label:"真实模型"}],
});

test("一句话先发帖，不自动探测模型。原话按引用折叠，实名标签在揭晓前不可见",async()=>{
  const {$,calls,location}=fixture(({action})=>action==="list"?{topics:[]}:{topic:base()});
  $("thoughtOpen").click(); await tick();
  $("thQuestion").value="哪一版？"; $("thIncognito").checked=true;
  $("thCreate").click();$("thCreate").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["list","create"]);
  assert.deepEqual(calls[1].participants,[]);
  assert.equal(calls[1].autoRun,false);
  assert.equal(calls[1].anonymous,true);
  assert.equal(location.hash,"#thought=tea");
  assert.match($("thIssue").textContent,/哪一版/);
  assert.doesNotMatch($("thAudience").textContent,/真实模型|internal-one/);
  assert.match($("thPosts").textContent,/<img src=x>/);
  assert.equal($("thPosts").children.length,2);
  assert.match($("thPosts").children[1].textContent,/2 条回复.*回复 #3/);
  $("thPosts").children[0].firstChild.querySelector("button").click();
  $("thText").value="不同意见";
  $("thText").onkeydown({isComposing:true,ctrlKey:true,key:"Enter"});
  assert.equal(calls.length,2);
  $("thSend").click();await tick();
  assert.equal(calls[2].parentSeq,2);
  assert.equal(calls[2].anonymous,true);
  // The browser posts the dialog's close event after the click handler.
  $("thoughtPanel").close=()=>{$("thoughtPanel").open=false;};
  $("thClose").click();
  assert.equal(location.hash,"");
  $("thoughtPanel").onclose();
  assert.match(location.href,/workspaceDir=x/);
});

test("按需加载模型，同一档位可有两个视角；停止后显式继续",async()=>{
  const {$,calls,win}=fixture(({action})=>{
    if(action==="list") return {topics:[]};
    if(action==="models") return {models:[{host:"any",model:"alpha",label:"演示",effort:"high"}]};
    return {topic:{...base(),state:action==="create"?"discussing":action==="stop"?"stopped":"open"}};
  });
  win.openThoughtTopic(undefined,"怎么改？");await tick();
  $("thOptions").open=true; $("thOptions").ontoggle();await tick();
  for(const perspective of ["设计师","用户"]){
    $("thMore").click();
    const row=$("thSeats").children.at(-1);
    row.querySelector("select").value="0";
    row.querySelector("input").value=perspective;
  }
  $("thBlind").checked=true;
  $("thCreate").click();await tick();
  assert.equal(calls[2].blindFirstRound,true);
  assert.equal(calls[2].autoRun,true);
  assert.equal(calls[2].question,"怎么改？");
  assert.deepEqual(calls[2].participants,["设计师","用户"].map(perspective=>({host:"any",model:"alpha",effort:"high",perspective})));
  $("thActions").firstChild.click(); await tick();
  assert.equal(calls.at(-1).action,"stop");
  assert.equal($("thCompose").hidden,true);
  $("thActions").firstChild.click(); await tick();
  assert.equal(calls.at(-1).action,"resume");
  assert.equal($("thCompose").hidden,false);
});

test("深链与异步切换不串页或带走草稿，丢回执重试保留原号",async()=>{
  let late,fail=true;
  const {$,calls,win}=fixture(q=>{
    if(q.topicId==="slow") return new Promise(r=>{late=r;});
    if(q.action==="post"&&fail){fail=false;throw Error("断线");}
    return {topic:{...base(q.topicId),question:q.topicId+" 的问题"}};
  },"#thought=slow");
  win.openThoughtTopic("next");await tick();
  $("thText").value="第二题草稿";
  late({topic:base("slow")});await tick();
  assert.equal($("thIssue").textContent,"next 的问题");
  win.dispatchEvent({type:"thought-updated",detail:{topicId:"slow"}});
  assert.equal(calls.length,2);
  win.openThoughtTopic("another");await tick();
  assert.equal($("thText").value,"");
  win.openThoughtTopic("next");await tick();
  assert.equal($("thText").value,"第二题草稿");
  $("thSend").click();await tick();
  assert.equal($("thText").value,"第二题草稿");
  $("thSend").click();await tick();
  assert.deepEqual(calls.at(-1),calls.at(-2));
  assert.equal($("thText").value,"");
});

test("选择成员收束，后续补充显式区分旧结论，揭晓后才出现型号",async()=>{
  const {$,calls,win}=fixture(q=>({topic:{...base(),state:q.action==="read"?"open":"concluded",revealed:q.action==="reveal",
    conclusion:q.action==="read"?null:{summary:"先看第二稿",unresolvedItems:["样本量"],readUpToSeq:2}}}));
  win.openThoughtTopic("tea");await tick();
  const choice=$("thAudience").firstChild.querySelector("label").querySelector("input");
  choice.checked=true;choice.onchange();
  $("thActions").children[1].click();await tick();
  assert.equal(calls.at(-1).action,"conclude");
  assert.deepEqual(calls.at(-1).seatIds,["internal-one"]);
  assert.match($("thResult").textContent,/先看第二稿.*样本量.*新发言/);
  assert.doesNotMatch($("thAudience").textContent,/真实模型/);
  $("thActions").children.at(-1).click();await tick();
  assert.equal(calls.at(-1).action,"reveal");
  assert.match($("thAudience").textContent,/真实模型/);
});

test("关闭后才返回的开题回执不得把对话框重新顶到面前",async()=>{
  let complete;
  const {$,win}=fixture(q=>q.action==="create" ? new Promise(resolve=>{complete=resolve;}) : {topics:[]});
  win.openThoughtTopic(undefined,"哪一版？");await tick();
  $("thCreate").click();$("thClose").click();
  complete({topic:base()});await tick();
  assert.equal($("thoughtPanel").open,false);
  assert.equal($("thQuestion").value,"");
  assert.equal($("thQuestion").readOnly,false);
});

test("开帖后可以补邀，邀请不会自动开始下一轮",async()=>{
  const {$,calls,win}=fixture(q=>q.action==="models"
    ? {models:[{host:"主机",model:"one",effort:"medium",label:"模型甲"}]}
    : {topic:{...base(),seats:q.action==="read"?[]:base().seats}});
  win.openThoughtTopic("tea");await tick();
  $("thOptions").open=true; $("thOptions").ontoggle();await tick();
  $("thMore").click();
  $("thSeats").firstChild.querySelector("select").value="0";
  $("thInvite").click();await tick();
  assert.equal(calls.at(-1).action,"invite");
  assert.equal(calls.at(-1).participants[0].model,"one");
  assert.equal(calls.at(-1).topicId,"tea");
  assert.equal(calls.at(-1).autoRun,undefined);
  $("thActions").firstChild.click();await tick();
  assert.equal(calls.at(-1).action,"run");
  assert.equal(calls.at(-1).topicId,"tea");
});

test("从原话一键找两位独立作答，保留引用来源且不先拉模型目录",async()=>{
  const origin={clientKind:"room",roomId:"local-group",messageId:"original",versionId:"edition-2"};
  const {$,calls,win}=fixture(q=>q.action==="list"?{topics:[]}:{topic:base()});
  win.openThoughtTopic(undefined,"保留第二稿。",origin);await tick();
  assert.equal($("thCreate").textContent,"只发帖");
  assert.equal($("thPair").hidden,false);
  $("thPair").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["list","create"]);
  assert.deepEqual(calls[1].origin,origin);
  assert.equal(calls[1].question,"保留第二稿。");
  assert.equal(calls[1].preset,"pair");
  assert.equal(calls[1].autoRun,true);
  assert.equal(calls[1].blindFirstRound,true);
  assert.equal(calls[1].participants,undefined);
  $("thBack").click();await tick();
  $("thQuestion").value="另一件事";$("thCreate").click();await tick();
  assert.equal(calls.at(-1).origin,undefined);
});

test("盲写期间给出失败和等待原因，结束盲写后才让成员按原题复核",async()=>{
  const {$,calls,win}=fixture(q=>({topic:{...base(),blind:true,blindPending:q.action==="read",notice:"有一份未返回",seats:[
    {id:"s1",alias:"风",state:"answered",submitted:q.action==="read"},{id:"s2",alias:"雨",state:"invited"},
    {id:"s3",alias:"雪",state:"failed",notice:"超时，未重发。"}]}}));
  win.openThoughtTopic("tea");await tick();
  assert.match($("thIssue").textContent,/有一份未返回.*独立作答/);
  assert.match($("thAudience").textContent,/待公开.*已邀请.*超时/);
  assert.doesNotMatch($("thActions").textContent,/整理结论/);
  $("thActions").children.at(-1).click();await tick();
  assert.equal(calls.at(-1).action,"unseal");
  assert.match($("thAudience").textContent,/已回答.*独立复核/);
  $("thAudience").firstChild.querySelector("button").click();await tick();
  assert.equal(calls.at(-1).action,"rethink");
});

test("置顶结论只展示一次，过期时保留原话并可按新条件再议",async()=>{
  const t=base(),conclusion={summary:"保留第二稿",seq:5,readUpToSeq:4,stale:true};
  const {$,calls,win}=fixture(()=>({topic:{...t,conclusion,posts:[...t.posts,{kind:"conclusion",seq:5,text:conclusion.summary}]}}));
  win.openThoughtTopic("tea");await tick();
  assert.match($("thResult").textContent,/上次结论.*保留第二稿.*新条件/);
  assert.doesNotMatch($("thPosts").textContent,/保留第二稿/);
  assert.match($("thActions").firstChild.textContent,/按新条件再议/);
  $("thActions").firstChild.click();await tick();
  assert.equal(calls.at(-1).action,"run");
});

test("有可核对来源的最新结论才能原路返回，回传未知不可再发",async()=>{
  let delivery="",stale=false;
  const {$,calls,win}=fixture(q=>{
    if(q.action==="return") delivery="unknown";
    return {topic:{...base(),state:"concluded",origin:{hostId:"client",sessionId:"internal"},delivery,
      conclusion:{summary:"保留第二稿",readUpToSeq:4,seq:5,stale}}};
  });
  win.openThoughtTopic("tea");await tick();
  $("thResult").querySelector("button").click();await tick();
  assert.equal(calls.at(-1).action,"return");
  assert.match($("thResult").textContent,/未确认.*核对/);
  assert.equal($("thResult").querySelector("button"),undefined);
  for(const [value,label] of [["pending","正在送回"],["queued","已排队"],["sent","已送出"],["read","已读"]]){
    delivery=value; $("thRefresh").click();await tick();
    assert.match($("thResult").textContent,new RegExp(label));
    assert.equal($("thResult").querySelector("button"),undefined);
  }
  delivery="";stale=true; $("thRefresh").click();await tick();
  assert.equal($("thResult").querySelector("button"),undefined);
});

test("甲群开题未返回时另开乙群同文，来源不串，清空重写不会带上旧引用",async()=>{
  let finish;
  const {$,calls,win}=fixture(q=>{
    if(q.action==="list") return {topics:[]};
    if(q.origin?.roomId==="a") return new Promise(resolve=>{finish=resolve;});
    return {topic:base()};
  });
  const from=id=>({clientKind:"room",roomId:id,messageId:"同名"});
  win.openThoughtTopic("","原话",from("a"));await tick();
  $("thCreate").click();$("thClose").click();
  win.openThoughtTopic("","原话",from("b"));await tick();
  finish({topic:base("a")});await tick();
  assert.equal($("thQuestion").value,"原话");
  assert.equal($("thHome").hidden,false);
  assert.equal($("thOrigin").hidden,false);
  $("thCreate").click();await tick();
  assert.deepEqual(calls.filter(q=>q.action==="create").map(q=>q.origin),[from("a"),from("b")]);
  win.openThoughtTopic("","原话",from("a"));await tick();
  $("thQuestion").value="";$("thQuestion").oninput();
  $("thQuestion").value="只讨论新问题"; $("thCreate").click();await tick();
  assert.equal(calls.at(-1).origin,undefined);
});

test("已送出后切帖再返回，新条件草稿不能被旧发言回执清掉",async()=>{
  let finish;
  const {$,calls,win}=fixture(q=>q.action==="post"?new Promise(resolve=>{finish=resolve;}):{topic:base(q.topicId)});
  win.openThoughtTopic("tea");await tick();
  $("thText").value="先看第二稿";$("thSend").click();
  win.openThoughtTopic("soda");win.openThoughtTopic("tea");
  $("thText").value="新条件";$("thFact").checked=true;
  finish({topic:base()});await tick();
  assert.equal($("thText").value,"新条件");
  assert.equal($("thFact").checked,true);
  $("thSend").click();
  assert.equal(calls.at(-1).fact,true);
  finish({topic:base()});await tick();
  assert.equal($("thFact").checked,false);
});

test("普通成员可跟帖，不能管理；匿名发起人不需暴露来源也能回传",async()=>{
  let canManage;
  const {$,win}=fixture(()=>({topic:{...base(),canManage,state:"concluded",returnAvailable:true,
      conclusion:{summary:"选择第二稿",seq:5,readUpToSeq:4,reviewedUpToSeq:3,hasNewInputAfterReview:true}}}));
  win.openThoughtTopic("tea");await tick();
  assert.equal($("thCompose").hidden,false);
  assert.equal($("thFactLabel").hidden,true);
  assert.equal($("thCloseout").hidden,true);
  assert.equal($("thOptions").hidden,true);
  assert.equal($("thActions").childElementCount,0);
  assert.equal($("thResult").querySelector("button"),undefined);
  canManage=true;$("thRefresh").click();await tick();
  assert.equal($("thResult").querySelector("button").textContent,"送回提问处");
  assert.match($("thResult").textContent,/复核开始时，讨论到第 3 楼.*后续补充/);
});

test("深链加父窗口同一消息只读一次，断线恢复补读，新事件合并且关闭后停读",async()=>{
  let release;
  const {$,win,calls}=fixture(()=>new Promise(resolve=>{release=()=>resolve({topic:base()});}),"#thought=tea");
  const emit=detail=>win.dispatchEvent({type:"thought-updated",detail});
  win.openThoughtTopic("tea");
  assert.equal(calls.length,1);
  release();await tick();
  emit({connected:false});
  assert.equal($("thConnection").hidden,false);
  emit({connected:true});
  assert.equal(calls.length,2);
  for(let i=0;i<15;i++) emit({topicId:"tea"});
  release();await tick();
  assert.equal(calls.length,3);
  release();await tick();
  assert.equal($("thConnection").hidden,true);
  $("thClose").click();
  emit({topicId:"tea"});emit({connected:true,reconnect:true});
  assert.equal(calls.length,3);
});

test("从群里只请所选同事，预览不露编号，取消后仍能先只发帖",async()=>{
  const {$,win,calls}=fixture(q=>q.action==="list"?{topics:[]}:{topic:base()});
  win.thoughtRoomRoster=()=>({roomId:"group-original",members:[
    {hostId:"one",participantId:"one-hidden",name:"小雨（产品）"},
    {hostId:"two",participantId:"two-hidden",name:"小雨（测试）"},
  ]});
  $("thoughtOpen").click();await tick();
  $("thOptions").open=true;$("thOptions").ontoggle();
  assert.equal($("thPair").hidden,false);
  const check=$("thPeers").children.at(-1).firstChild;
  check.checked=true;check.onchange();
  assert.match($("thPreview").textContent,/小雨（测试）/);
  assert.doesNotMatch($("thPreview").textContent,/产品|hidden/);
  assert.equal($("thPair").hidden,true);
  check.checked=false;check.onchange();
  assert.equal($("thCreate").textContent,"只发帖");
  assert.deepEqual(calls.map(q=>q.action),["list"]);
  check.checked=true;check.onchange();
  $("thQuestion").value="还有哪些问题？";$("thCreate").click();await tick();
  assert.equal(calls[1].autoRun,true);
  assert.equal(calls[1].origin.roomId,"group-original");
  assert.deepEqual(calls[1].participants,[{kind:"existing_session",hostId:"two",participantId:"two-hidden"}]);
});

test("从甲群开题后切至另一群不能带走原有名单，图片不能静默丢失",async()=>{
  const {$,win,calls}=fixture(()=>({topics:[]}));
  let roomId="group-a",prevented=false;
  win.thoughtRoomRoster=()=>({roomId,members:[{hostId:"one",participantId:"hidden",name:"小雨"}]});
  win.openThoughtTopic("","原题",{clientKind:"room",roomId,messageId:"x"});await tick();
  $("thQuestion").onpaste({clipboardData:{files:[{}]},preventDefault(){prevented=true;}});
  assert.equal(prevented,true);
  assert.match($("thNotice").textContent,/附件未带入/);
  const check=$("thPeers").children.at(-1).firstChild;
  check.checked=true;check.onchange();roomId="group-b";
  $("thCreate").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list"]);
  assert.match($("thNotice").textContent,/重新选择/);
});

test("深链只有展开邀请才拉原群名单，迟到的旧名单不能覆盖新题",async()=>{
  let finish;
  const {$,win,calls}=fixture(q=>({topic:{...base(q.topicId),origin:{roomId:q.topicId}}}));
  const lookups=[];
  win.thoughtRoomMembers=roomId=>{
    lookups.push(roomId);
    const list={roomId,members:[{name:roomId==="a"?"旧同事":"新同事",participantId:roomId+"x",hostId:"test"}]};
    if(roomId==="a") return new Promise(r=>{finish=()=>r(list);});
    return list;
  };
  win.openThoughtTopic("a");await tick();
  assert.deepEqual(lookups,[]);
  $("thOptions").open=true;$("thOptions").ontoggle();
  win.openThoughtTopic("b");await tick();
  $("thOptions").open=true;await $("thOptions").ontoggle();
  finish();await tick();
  assert.deepEqual(lookups,["a","b"]);
  assert.match($("thPeers").textContent,/新同事/);
  assert.doesNotMatch($("thPeers").textContent,/旧同事/);
  const choice=$("thPeers").children.at(-1).firstChild;
  choice.checked=true;choice.onchange();
  $("thInvite").click();await tick();
  assert.equal(calls.at(-1).topicId,"b");
  assert.equal(calls.at(-1).participants[0].participantId,"bx");
  assert.equal(calls.at(-1).autoRun,undefined);
});

test("附件原话在空框首次键入仍跟随原话，整段改写才解除引用",async()=>{
  const {$,win,calls}=fixture(q=>q.action==="list"?{topics:[]}:{topic:base()});
  const source={clientKind:"room",roomId:"a",messageId:"file"};
  win.openThoughtTopic("","",source);await tick();
  const q=$("thQuestion");
  q.selectionStart=0;q.selectionEnd=0;q.onbeforeinput();
  q.value="根据原文件给出三点建议";q.oninput();
  $("thCreate").click();await tick();
  assert.deepEqual(calls.at(-1).origin,source);
  win.openThoughtTopic("","原题",source);await tick();
  q.selectionStart=0;q.selectionEnd=q.value.length;q.onbeforeinput();
  q.value="改问另一件事";q.oninput();
  $("thCreate").click();await tick();
  assert.equal(calls.at(-1).origin,undefined);
});

test("手写结论保留待核，期间新增楼层必须看过后才可收束",async()=>{
  const current={...base(),seats:[],pendingVerifications:[{summary:"离线能否继续"}]};
  current.posts[0].attachments=[sameName(2)];
  const {$,win,calls}=fixture(q=>q.action==="conclude"?{topic:{...current,state:"concluded",
    conclusion:{summary:q.summary,unresolvedItems:q.unresolvedItems,readUpToSeq:q.readUpToSeq}}}:{topic:current});
  win.openThoughtTopic("tea");await tick();
  const details=$("thCloseout");
  assert.equal(details.hidden,false);
  details.open=true;details.ontoggle();
  $("thSummary").value="手机先行";$("thSummary").oninput();
  assert.equal($("thUnresolved").value,"离线能否继续");
  current.posts.push({seq:5,alias:"原会话",text:"加入新条件"});
  win.dispatchEvent({type:"thought-updated",detail:{topicId:"tea"}});await tick();
  assert.match($("thLate").textContent,/加入新条件/);
  assert.match($("thCutoff").textContent,/第 4 楼/);
  $("thPublish").click();
  assert.equal(calls.filter(c=>c.action==="conclude").length,0);
  $("thReviewed").click();$("thPublish").click();await tick();
  const q=calls.at(-1);
  assert.equal(q.action,"conclude");assert.equal(q.summary,"手机先行");
  assert.equal(calls.some(c=>c.action==="preview"),false);
  assert.equal(q.readUpToSeq,5);
  assert.deepEqual(q.unresolvedItems,["离线能否继续"]);
  assert.equal(details.hidden,true);
  assert.match($("thResult").textContent,/手机先行.*离线能否继续/);
});

test("截止楼被后台判定过时，留住草稿并补读，不替人自动确认",async()=>{
  const t=base();
  const {$,win,calls}=fixture(q=>{
    if(q.action==="conclude"){
      t.posts.push({seq:5,text:"稍后再试"});
      return {ok:false,error:"新发言",errorCode:"new_posts"};
    }
    return {topic:t};
  });
  win.openThoughtTopic("tea");await tick();
  $("thCloseout").open=true;$("thCloseout").ontoggle();
  $("thSummary").value="只测甲";$("thSummary").oninput();
  $("thPublish").click();await tick();
  assert.equal($("thSummary").value,"只测甲");
  assert.equal($("thPublish").disabled,true);
  assert.match($("thLate").textContent,/稍后再试/);
  assert.equal(calls.filter(c=>c.action==="conclude").length,1);
});

const reviewTopic=(id="tea")=>({
  ...base(id),rethinkBasis:{inputSeqs:[1,3,5],optionalSeqs:[2,4]},
  posts:[
    {seq:1,kind:"question",text:"哪一版？"},
    {seq:2,kind:"post",text:"<img src=x>看第二稿",detail:"未选入的明细",alias:"甲"},
    {seq:3,kind:"fact",text:"机房离线"},
    {seq:4,kind:"evidence",parentSeq:2,text:"已经断网实测",detail:"内部过程",alias:"乙"},
    {seq:5,kind:"direction",text:"优先保留原稿"},
    {seq:6,kind:"opinion",text:"首轮模型旧稿"},
    {seq:7,kind:"conclusion",text:"上轮结论"},
    {seq:8,kind:"post",text:"其他发言"},
  ],
});
const audience=$=>$("thAudience").firstChild;
function expandConditions($) {
  const fold=audience($); fold.open=true;
  const section=fold.querySelector("details");
  section.open=true;section.ontoggle();
  return section.children.at(-1).children.map(label=>label.firstChild);
}
function choose(box,on=true) {box.checked=on;box.onchange();}

test("发起人按需选公开发言和查证正文，只给本次复核发送所选楼号",async()=>{
  const t=reviewTopic();
  t.rethinkBasis.optionalSeqs=[1,2,3,4,5,6,7,"8",99];
  const {$,calls,win}=fixture(q=>q.action==="help"?{conditionSeqs:true}:{topic:t});
  win.openThoughtTopic(t.id);await tick();
  const fold=audience($), section=fold.querySelector("details");
  assert.equal(fold.open,false);
  assert.equal(section.open,false);
  assert.doesNotMatch(section.textContent,/第二稿|断网实测/);
  const boxes=expandConditions($);
  assert.equal(boxes.length,2);
  assert.match(section.textContent,/默认.*#1、#3、#5.*#2.*<img src=x>.*#4.*断网实测/);
  assert.doesNotMatch(section.textContent,/甲|乙|明细原文|未选入的明细|内部过程|旧稿|上轮结论|其他发言|真实模型|internal-one/);
  assert.deepEqual(calls.map(q=>q.action),["read"]);
  choose(fold.querySelector("label").firstChild);
  choose(boxes[1]);choose(boxes[0]);
  section.open=false;section.ontoggle();
  assert.match(section.firstChild.textContent,/本次复核.*#2、#4/);
  fold.querySelector("button").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["read","help","rethink"]);
  assert.deepEqual(calls[1],{action:"help"});
  assert.deepEqual(calls[2],{action:"rethink",topicId:t.id,seatIds:["internal-one"],conditionSeqs:[2,4],requestId:calls[2].requestId});
  assert.ok(expandConditions($).every(box=>!box.checked));
  audience($).querySelector("button").click();await tick();
  assert.deepEqual(calls.slice(3).map(q=>q.action),["rethink"]);
  assert.equal(calls.at(-1).conditionSeqs,undefined);
  assert.equal(calls.at(-1).seatIds,undefined);
});

test("没有公开可选材料时保留直接复核，普通参与者、未公开和忙碌时不显示入口",async()=>{
  for(const change of [{canManage:false},{blindPending:true},{state:"paused"},{state:"stopped"},
    {state:"discussing"},{state:"concluding"},{seats:[{id:"first",kind:"existing_session",alias:"甲"}]}]) {
    const {$,calls,win}=fixture(()=>({topic:{...reviewTopic(),...change}}));
    win.openThoughtTopic("tea");await tick();
    assert.equal(audience($).querySelector("details"),undefined);
    assert.equal(audience($).querySelector("button"),undefined);
    assert.deepEqual(calls.map(q=>q.action),["read"]);
  }
  for(const rethinkBasis of [undefined,{inputSeqs:[1],optionalSeqs:[]},{optionalSeqs:[2]}]){
    const {$,calls,win}=fixture(()=>({topic:{...reviewTopic(),rethinkBasis}}));
    win.openThoughtTopic("tea");await tick();
    assert.equal(audience($).querySelector("details"),undefined);
    audience($).querySelector("button").click();await tick();
    assert.deepEqual(calls.map(q=>q.action),["read","rethink"]);
    assert.equal(calls[1].conditionSeqs,undefined);
  }
});

test("中枢未明确支持时保留勾选，不丢条件启动；取消勾选后才能按默认复核",async()=>{
  for(const help of [{},{conditionSeqs:false},{conditionSeqs:"true"},{ok:false,error:"连接中断"}]) {
    const {$,calls,win}=fixture(q=>q.action==="help"?help:{topic:reviewTopic()});
    win.openThoughtTopic("tea");await tick();
    const [box]=expandConditions($);
    choose(box);audience($).querySelector("button").click();await tick();
    assert.deepEqual(calls.map(q=>q.action),["read","help"]);
    assert.match($("thNotice").textContent,/未发起复核/);
    assert.equal(box.checked,true);
    choose(box,false);audience($).querySelector("button").click();await tick();
    assert.deepEqual(calls.map(q=>q.action),["read","help","rethink"]);
    assert.equal(calls[2].conditionSeqs,undefined);
  }
});

test("确认支持期间切帖、关窗、换条件、换人或收到新发言都不启动旧请求",async()=>{
  for(const change of ["switch","close","condition","seat","refresh"]){
    let finish;
    const {$,calls,win}=fixture(q=>q.action==="help"?new Promise(r=>{finish=r;}):{topic:reviewTopic(q.topicId)});
    win.openThoughtTopic("tea");await tick();
    const [first,second]=expandConditions($);
    choose(first);
    const start=audience($).querySelector("button");
    start.click();start.click();
    if(change==="switch") win.openThoughtTopic("next");
    if(change==="close") $("thClose").click();
    if(change==="condition") choose(second);
    if(change==="seat") choose(audience($).querySelector("label").firstChild);
    if(change==="refresh") win.dispatchEvent({type:"thought-updated",detail:{topicId:"tea"}});
    finish({conditionSeqs:true});await tick();
    assert.equal(calls.filter(q=>q.action==="help").length,1);
    assert.equal(calls.filter(q=>q.action==="rethink").length,0);
    if(change==="switch") assert.ok(expandConditions($).every(box=>!box.checked));
    if(change==="refresh") assert.equal(expandConditions($)[0].checked,true);
  }
});

test("同题刷新只保留仍可选的条件，丢回执重试仍按同号和相同楼层提交",async()=>{
  const t=reviewTopic(); let fail=true;
  const {$,calls,win}=fixture(q=>{
    if(q.action==="help") return {conditionSeqs:true};
    if(q.action==="rethink" && fail){fail=false;throw Error("断线");}
    return {topic:t};
  });
  win.openThoughtTopic("tea");await tick();
  const boxes=expandConditions($);choose(boxes[0]);choose(boxes[1]);
  const obsolete=audience($).querySelector("button");
  t.rethinkBasis.optionalSeqs=[4];
  $("thRefresh").click();await tick();
  obsolete.click();
  assert.deepEqual(calls.map(q=>q.action),["read","read"]);
  assert.match($("thNotice").textContent,/重新核对/);
  assert.equal(expandConditions($)[0].checked,true);
  audience($).querySelector("button").click();await tick();
  assert.match($("thNotice").textContent,/按原内容重试/);
  audience($).querySelector("button").click();await tick();
  const submits=calls.filter(q=>q.action==="rethink");
  assert.equal(submits.length,2);
  assert.deepEqual(submits[0].conditionSeqs,[4]);
  assert.deepEqual(submits[0],submits[1]);
});

test("进度与答复各自按实际正文显示，后到的条件和截止楼都不能补进旧答复",async()=>{
  const t=reviewTopic();
  t.state="discussing";t.progress={action:"rethink",inputSeqs:[1,3,4,5]};
  const {$,win}=fixture(()=>({topic:t}));
  win.openThoughtTopic("tea");await tick();
  assert.match($("thIssue").textContent,/本轮已带入的正文 #1、#3、#4、#5/);
  t.state="open";delete t.progress;
  t.posts.push({kind:"fact",seq:9,text:"刚补充的条件"},
    {kind:"rethink",seq:10,baseCutoffSeq:8,inputSeqs:[1,3,4,5],text:"本轮判断"},
    {kind:"rethink",seq:11,baseCutoffSeq:8,text:"无明细记录的旧稿"});
  t.rethinkBasis.inputSeqs.push(9);
  $("thRefresh").click();await tick();
  assert.doesNotMatch($("thIssue").textContent,/本轮已带入/);
  const answer=$("thPosts").children.at(-2).textContent, older=$("thPosts").children.at(-1).textContent;
  assert.match(answer,/独立复核.*#1、#3、#4、#5.*本轮判断/);
  assert.doesNotMatch(answer,/#2|#6|#7|#8|#9/);
  assert.match(older,/未记录具体带入的楼层/);
  assert.doesNotMatch(older,/#8|#9/);
});

const sameName=(n)=>({
  name:"compare_final.png",id:"file-"+n,kind:"image",mime:"image/png",size:612,
  url:"/api/exoskeleton/project-room/upload/sha-"+String(n).repeat(24)+".png",
  sha256:String(n).repeat(64),path:"C:\\private\\abc\\same.png"
});
const findButton=(el,name)=>el.tag==="button" && el.textContent===name?el:
  el.children.map(c=>findButton(c,name)).find(Boolean);
const noIds=/abc|private|internal-one|real-fingerprint|[0-9a-f]{24}|sha-/;

test("两道题同标题，列表按原图、选区和原消息顺序区分，不暗中读取帖子",async()=>{
  const region={x:.15,y:.2,width:.45,height:.55};
  const title="请看这份材料。";
  const topics=[
    {id:"internal-one",title,state:"open",cover:{url:sameName(1).url,sourceIndex:1},updatedAt:"2026-12-28T09:00:00Z"},
    {id:"second",title,state:"open",cover:{url:sameName(2).url,sourceIndex:2,region},createdAt:"2026-12-28T09:04:00Z"},
    {id:"bad",title:"纯文字",state:"open",cover:{url:"https://external.invalid/hidden.png"}},
  ];
  const {$,win,calls}=fixture(q=>q.action==="list"?{topics}:{topic:base(q.topicId)});
  win.openThoughtTopic("");await tick();
  const [first,second,text]=$("thTopics").children;
  assert.equal(first.firstChild.querySelector("img").src,topics[0].cover.url);
  assert.equal(second.firstChild.querySelector("img").src,topics[1].cover.url);
  assert.match(first.textContent,/请看这份材料。.*原消息第 2 份附件/);
  assert.match(second.textContent,/请看这份材料。.*原消息第 3 份附件/);
  assert.match(second.firstChild.querySelector("span").attributes.style,/left:15%;top:20%;width:45%;height:55%/);
  assert.doesNotMatch(text.textContent,/图片|附件/);
  assert.equal(text.firstChild.querySelector("img"),undefined);
  assert.doesNotMatch($("thTopics").textContent,noIds);
  $("thRefresh").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","list"]);
  $("thTopics").children[1].click();await tick();
  assert.deepEqual(calls.at(-1),{action:"read",topicId:"second"});
});

test("群里两张同名图，纯图选第二张开题，核对原件和席位能力后才调用",async()=>{
  const t=base();
  const edition={...sameName(2),sourceIndex:1,versionId:sameName(2).sha256};
  t.posts=[{seq:1,kind:"question",text:"请看这份材料。",attachments:[edition]}];
  t.blindPending=true;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="list") return {topics:[]};
    if(q.action==="help") return {materials:true};
    if(q.action==="preview") return {preview:{mode:"run",reviewRef:"real-fingerprint",inputSeqs:[1],
      materials:[{seq:1,index:0,sourceIndex:1,versionId:edition.sha256,kind:"image",name:"compare_final.png",status:"ready",region:photo.region}],
      seats:[{alias:"小雨",images:true,tools:false,perspective:"从首次使用考虑"},{alias:"北风",images:false,tools:false},
        {alias:"小林",images:null,tools:false},{alias:"飞鸟",existing:true}]}};
    return {topic:t};
  });
  const photo={...sameName(2),region:{x:0,y:.1,width:.25,height:.5},anchorId:"focus-2"};
  win.openThoughtTopic("","",{clientKind:"room",roomId:"a",messageId:"m",attachments:[sameName(1),photo]});await tick();
  const list=$("thSourceFiles");
  assert.match(list.textContent,/原消息第 1 份附件.*原消息第 2 份附件.*查看原图圈选处/);
  const full=list.children[2].querySelector("details").querySelector("a");
  assert.equal(full.href,photo.url);
  assert.equal(full.querySelector("img").src,photo.url);
  assert.equal(full.target,"_blank");
  assert.doesNotMatch(list.textContent,noIds);
  choose(list.children[1].firstChild,false);
  $("thPair").click();await tick();
  assert.deepEqual(calls.map(x=>x.action),["list","help","create","preview"]);
  const request=calls[2];
  assert.equal(request.preset,"pair");assert.equal(request.autoRun,false);
  assert.equal(request.blindFirstRound,true);
  assert.deepEqual(request.origin,{clientKind:"room",roomId:"a",messageId:"m"});
  assert.equal(request.attachments.length,1);
  assert.equal(request.attachments[0].messageId,"m");
  assert.equal(request.attachments[0].index,1);
  assert.equal(request.attachments[0].anchorId,"focus-2");
  assert.deepEqual(request.attachments[0].region,photo.region);
  assert.equal(request.attachments[0].url,photo.url);
  assert.equal(request.attachments[0].path,undefined);
  assert.equal(calls[3].mode,"run");
  assert.doesNotMatch($("thIssue").textContent,/作答中/);
  assert.doesNotMatch($("thActions").textContent,/提前公开|结束独立作答|整理结论/);
  for(const key of ["thIssue","thPlan"]) {
    assert.match($(key).textContent,/原消息第 2 份附件 · compare_final.png/);
    assert.doesNotMatch($(key).textContent,/第 1 份附件/);
  }
  assert.match($("thPlan").textContent,/发送整张原图和框选位置.*compare_final\.png.*小雨.*本次会附图.*北风.*本次只发文字.*小林.*本次能否附图尚未确认.*飞鸟.*只收邀请/);
  assert.match($("thPlan").textContent,/小雨.*关注 从首次使用考虑.*北风/);
  assert.doesNotMatch($("thPlan").textContent,noIds);
  findButton($("thPlan"),"确认发送").click();await tick();
  assert.equal(calls.at(-1).action,"run");
  assert.equal(calls.at(-1).reviewRef,"real-fingerprint");
  assert.equal($("thPlan").hidden,true);
});

test("圈选单个原件保留原群顺序，缺失或异常序号才用传入次序",async()=>{
  const {$,win,calls}=fixture(q=>q.action==="help"?{materials:true}:q.action==="list"?{topics:[]}:{topic:base()});
  win.openThoughtTopic("","看这两处",{clientKind:"room",roomId:"a",messageId:"m",attachments:[
    {...sameName(2),index:3,anchorId:"circle"},{...sameName(1),index:-1}]});
  await tick();
  assert.match($("thSourceFiles").textContent,/第 4 份附件.*第 2 份附件/);
  $("thCreate").click();await tick();
  const files=calls.find(q=>q.action==="create").attachments;
  assert.deepEqual(files.map(a=>a.index),[3,1]);
  assert.equal(files[0].anchorId,"circle");
});

function dragArea(container,end="pointerup") {
  const pic=container.querySelector("span");
  const img=pic.firstChild;img.naturalWidth=200;
  img.getBoundingClientRect=()=>({left:30,top:15,width:200,height:100});
  pic.setPointerCapture=id=>assert.equal(id,7);
  pic.onpointerdown({button:0,pointerId:7,clientX:180,clientY:90,preventDefault(){}});
  pic.onpointermove({pointerId:7,clientX:80,clientY:40});
  pic["on"+end]({type:end,pointerId:7,clientX:80,clientY:40});
}

test("草稿从同名第二张原图反向拖框，圈选中不发帖，重选只改本次草稿",async()=>{
  const {$,win,calls}=fixture(q=>q.action==="help"?{materials:true}:q.action==="list"?{topics:[]}:{topic:base()});
  const source={...sameName(2),index:2};
  win.openThoughtTopic("","",{clientKind:"room",roomId:"a",messageId:"m",attachments:[sameName(1),source]});await tick();
  const root=$("thSourceFiles"), row=()=>root.children[2];
  findButton(row(),"圈出重点").click();
  $("thPair").click();await tick();
  assert.match($("thNotice").textContent,/确认或取消图片圈选/);
  assert.deepEqual(calls.map(c=>c.action),["list"]);
  dragArea(row().children[1],"pointercancel");
  assert.equal(findButton(row(),"使用整张图").disabled,true);
  dragArea(row().children[1]);
  findButton(row(),"确认选区").click();
  findButton(row(),"调整选区").click();
  findButton(row(),"清除选区").click();
  findButton(row(),"取消").click();
  $("thCreate").click();await tick();
  const attachments=calls.find(c=>c.action==="create").attachments;
  assert.equal(attachments[0].region,undefined);
  assert.deepEqual(attachments[1].region,{x:.25,y:.25,width:.5,height:.5});
  assert.equal(attachments[1].index,2);
  assert.equal(attachments[1].messageId,"m");
  assert.equal(attachments[1].url,source.url);
  assert.equal(source.region,undefined);
});

test("草稿改选或清除时不沿用原标注，取消重选则保留原引用",async()=>{
  for(const action of ["change","clear","cancel"]) {
    const {$,win,calls}=fixture(q=>q.action==="help"?{materials:true}:q.action==="list"?{topics:[]}:{topic:base()});
    const source={...sameName(2),index:2,anchorId:"original",region:{x:.1,y:.2,width:.5,height:.6}};
    win.openThoughtTopic("","",{clientKind:"room",roomId:"a",messageId:"m",attachments:[source]});await tick();
    const root=$("thSourceFiles");
    findButton(root,"调整选区").click();
    if(action==="clear") findButton(root,"清除选区").click();
    else dragArea(root.children[1].children[1]);
    findButton(root,action==="clear"?"使用整张图":action==="change"?"确认选区":"取消").click();
    $("thCreate").click();await tick();
    const [sent]=calls.find(c=>c.action==="create").attachments;
    assert.deepEqual(sent.region,action==="clear"?undefined:action==="change"?{x:.25,y:.25,width:.5,height:.5}:source.region);
    assert.equal(sent.anchorId,action==="cancel"?"original":undefined);
    assert.equal(sent.sha256,source.sha256);
    assert.equal(sent.messageId,"m");assert.equal(sent.index,2);
    assert.deepEqual(source.region,{x:.1,y:.2,width:.5,height:.6});
    assert.equal(source.anchorId,"original");
  }
});

test("已发帖的材料核对可先不发，原帖与输入草稿不变，旧的确认按钮不能再启动",async()=>{
  const t=base();t.posts[0].attachments=[sameName(1)];
  const {$,win,calls}=fixture(q=>q.action==="preview"?{preview:{inputSeqs:[1],reviewRef:"proof",seats:[{alias:"北风"}]}}:{topic:t});
  win.openThoughtTopic("tea");await tick();
  $("thText").value="待补一句";
  findButton($("thActions"),"再讨论一轮").click();await tick();
  const send=findButton($("thPlan"),"确认发送");
  assert.doesNotMatch($("thPlan").textContent,/返回修改/);
  findButton($("thPlan"),"先不发").click();send.click();await tick();
  assert.match($("thNotice").textContent,/原帖已保留.*补充条件/);
  assert.equal($("thPlan").hidden,true);assert.equal($("thText").value,"待补一句");
  assert.deepEqual(calls.map(c=>c.action),["read","preview"]);
});

test("回执折叠时区分已送、未送和未知，只链接同楼同序且同版的原件，纯文字不加提示",async()=>{
  const t=base(), photo={...sameName(2),versionId:sameName(2).sha256,sourceIndex:1};
  t.posts[0].attachments=[photo];
  const receipt={seq:1,index:0,kind:"image",name:photo.name,state:"unsupported",versionId:photo.sha256,url:sameName(1).url};
  t.posts=[t.posts[0],{seq:2,text:"须补查",review:{materials:[receipt]}},
    {seq:3,text:"只有文字",review:{materials:[]}},
    {seq:4,text:"部分送达",review:{materials:[
      {...receipt,versionId:sameName(1).sha256,state:"unknown"},
      {...receipt,index:1,state:"sent"},
      {...receipt,seq:2,state:"sent"},
      {...receipt,versionId:undefined,state:"failed"}]}},
    {seq:5,text:"只需正文和文档",review:{images:false,tools:false,materials:[{seq:1,index:0,kind:"text",name:"说明.txt",state:"sent"}]}}];
  const {$,win}=fixture(()=>({topic:t}));
  win.openThoughtTopic("tea");await tick();
  const [miss,plain,unknown,document]=$("thPosts").children;
  const first=miss.querySelector("details");
  assert.equal(first.open,false);
  assert.match(first.querySelector("summary").textContent,/未送入 1 张图/);
  const row=first.querySelector("div");
  assert.match(row.textContent,/原消息第 2 份附件.*本次未送入/);
  assert.equal(row.querySelector("a").href,photo.url);
  assert.equal(row.querySelector("img").src,photo.url);
  assert.doesNotMatch(plain.textContent,/材料|附件|原图|核对/);
  assert.match(unknown.querySelector("details").querySelector("summary").textContent,/已送入 2 张图.*未送入 1 张图.*1 张图尚未确认送达/);
  assert.match(document.textContent,/已送入 1 份文件/);
  assert.doesNotMatch(document.textContent,/图片|附图|只发文字/);
  const rows=unknown.querySelector("details").children.filter(x=>x.tag==="div");
  assert.equal(rows.length,4);
  assert.equal(rows.some(r=>r.querySelector("a")||r.querySelector("img")),false);
  assert.doesNotMatch($("thPosts").textContent,noIds);
});

test("补答只据本楼材料说明是否只发文字，不借用上一楼凭据或猜测老记录",async()=>{
  const photo=sameName(2);
  const image={materials:[{seq:1,index:0,name:photo.name,kind:"image",versionId:photo.sha256,state:"sent"}]};
  for(const review of [{materials:[]},image,undefined]) {
    const t=base();
    t.posts=[{...t.posts[0],attachments:[photo]},
      {seq:2,kind:"opinion",text:"蓝底 63572",inputSeqs:[1],review:image},
      {seq:3,kind:"rethink",parentSeq:2,reviewSeq:2,text:"63572",inputSeqs:[1,2],review}];
    const {$,win}=fixture(()=>({topic:t}));
    win.openThoughtTopic(t.id);await tick();
    const [prior,branch]=$("thPosts").children, answer=branch.children[1];
    assert.match(prior.textContent,/已送入 1 张图/);
    assert.equal(answer.children[1].textContent,review?.materials.length===0?
      "补充回答 · 这次只发了文字 · 实际带入的正文 #1、#2":"补充回答 · 实际带入的正文 #1、#2");
    if(review===image) assert.match(answer.querySelector("details").textContent,/已送入 1 张图/);
    else assert.equal(answer.querySelector("details"),undefined);
  }
});

test("补看后可从旧答直达新答，后续条件只请最新回答者补看",async()=>{
  const t=base();
  t.posts=[t.posts[0],{seq:2,kind:"rethink",text:"旧答",inputSeqs:[1],canFollowUp:false},
    {seq:3,kind:"fact",text:"增加条件"},
    {seq:4,kind:"rethink",text:"修改后的答复",parentSeq:2,reviewSeq:2,inputSeqs:[1,2,3],canFollowUp:false}];
  const {$,win,calls}=fixture(q=>q.action==="preview" ?
    {preview:{inputSeqs:[1,4,5],newInputSeqs:[5],seats:[{alias:"小雨"}],reviewRef:"diff"}}:{topic:t});
  win.openThoughtTopic("tea");await tick();
  const posts=$("thPosts"), fold=posts.querySelector("details");
  assert.equal(fold.open,false);
  assert.equal(findButton(posts,"请他补看新条件"),undefined);
  const link=findButton(posts.firstChild,"已回复 · 修改后的答复 · 查看 #4");
  assert.equal(fold.children[1].scrolled,undefined);
  link.click();
  assert.equal(fold.open,true);
  assert.equal(fold.children[1].scrolled,"nearest");
  assert.match(fold.textContent,/修改后的答复/);
  assert.equal(calls.length,1);
  t.posts.at(-1).canFollowUp=true;
  t.posts.push({seq:5,kind:"fact",text:"更新要求"});
  win.dispatchEvent({type:"thought-updated",detail:{topicId:"tea"}});await tick();
  assert.equal(posts.querySelector("details").open,true);
  assert.equal(findButton(posts.firstChild,"请他补看新条件"),undefined);
  findButton(posts.querySelector("details"),"请他补看新条件").click();await tick();
  assert.equal(calls.at(-1).reviewSeq,4);
  assert.match($("thPlan").textContent,/修改后的答复.*更新要求/);
  assert.doesNotMatch($("thPlan").textContent,/不重发旧附件|增加条件/);
});

test("只跟随刚确认的那一次补答，普通更新不跳、主动翻页或继续编辑不打断",async()=>{
  for(const change of ["等待","翻页","触控","输入","切题","本次失败"]) {
    const t=base();
    t.posts=[t.posts[0],{seq:2,kind:"opinion",alias:"甲",inputSeqs:[1],text:"旧答",canFollowUp:true},
      {seq:3,kind:"fact",text:"只报数字"}];
    const {$,win}=fixture(q=>{
      if(q.action==="help") return {materials:true};
      if(q.action==="preview") return {preview:{inputSeqs:[1,2,3],newInputSeqs:[3],reviewRef:"diff",seats:[{alias:"甲"}]}};
      if(q.action==="rethink") {
        if(change==="本次失败") throw Error("这次未发送");
        t.state="discussing";t.progress={action:"rethink"};
      }
      return {topic:q.topicId==="other"?base("other"):t};
    });
    const update=async()=>{win.dispatchEvent({type:"thought-updated",detail:{topicId:"tea"}});await tick();};
    win.openThoughtTopic("tea");await tick();
    const posts=$("thPosts");
    findButton(posts,"请他补看新条件").click();await tick();
    findButton($("thPlan"),"确认发送").click();await tick();
    t.posts.push({seq:4,kind:"post",text:"有人顺手插话"});
    await update();
    assert.equal(posts.children.at(-1).scrolled,undefined);
    if(change==="翻页") $("thPane").onwheel();
    if(change==="触控") $("thPane").ontouchmove();
    if(change==="输入") $("thoughtPanel").oninput();
    if(change==="切题") {
      win.openThoughtTopic("other");await tick();
      win.openThoughtTopic("tea");await tick();
    }
    t.state="open";delete t.progress;
    t.posts[1].canFollowUp=false;
    t.posts.push({seq:5,parentSeq:2,reviewSeq:2,kind:"rethink",text:"63572"});
    await update();
    const branch=posts.querySelector("details"), answer=branch.children[1];
    assert.equal(branch.open,change==="等待",change);
    assert.equal(answer.scrolled,change==="等待"?"nearest":undefined,change);
    assert.ok(!answer.focused && !$("thText").focused);
    assert.ok(findButton(posts.firstChild,"已回复 · 63572 · 查看 #5"));
    await update();
    assert.equal(posts.querySelector("details").children[1].scrolled,undefined);
  }
});

test("预览按实际发送范围展示楼层明细，未选发言和不带的明细不露出",async()=>{
  for(const includesDetail of [true,false]) {
    const t=reviewTopic();
    t.posts[0].attachments=[sameName(2)];
    const {$,win}=fixture(q=>q.action==="preview" ?
      {preview:{mode:"run",inputSeqs:[1,4],includesDetail,seats:[{alias:"小雨"}],reviewRef:"full"}}:{topic:t});
    win.openThoughtTopic("tea");await tick();
    findButton($("thActions"),"再讨论一轮").click();await tick();
    const text=$("thPlan").textContent;
    assert.match(text,/已经断网实测/);
    assert.equal(text.includes("明细 · 内部过程"),includesDetail);
    assert.doesNotMatch(text,/未选入的明细/);
  }
});

test("群原件不静默退成文字，旧中枢保留勾选，切换群后禁止带旧附件发新帖",async()=>{
  let roomId="a",canSend=false;
  const {$,win,calls}=fixture(q=>q.action==="help"?{materials:canSend}:{topics:[]});
  win.thoughtRoomRoster=()=>({roomId,members:[]});
  win.openThoughtTopic("","第一张图",{clientKind:"room",roomId,messageId:"msg",attachments:[sameName(1)]});await tick();
  $("thCreate").click();await tick();
  assert.match($("thNotice").textContent,/未发送.*保留/);
  assert.equal($("thSourceFiles").children[1].firstChild.checked,true);
  roomId="b";canSend=true;
  $("thCreate").click();await tick();
  assert.match($("thNotice").textContent,/群聊已切换/);
  win.openThoughtTopic("","第二张图",{clientKind:"room",roomId,messageId:"msg",attachments:[sameName(2)]});await tick();
  assert.equal($("thSourceFiles").children[1].querySelector("img").src,sameName(2).url);
  assert.equal(calls.some(q=>q.action==="create"),false);
});

test("先预览独立材料，选取前后不能混入旧建议，换人和更新均撤掉旧确认",async()=>{
  const t=reviewTopic();
  t.posts[2].attachments=[sameName(2)];
  const {$,win,calls}=fixture(q=>{
    if(q.action==="help")return{conditionSeqs:true,materials:true};
    if(q.action==="preview")return {preview:{reviewRef:"rev",seats:[{alias:"小雨",images:true,tools:false}],
      inputSeqs:[1,3,4,5],materials:[{seq:3,index:0,kind:"image",name:"compare_final.png"}]}};
    return {topic:t};
  });
  win.openThoughtTopic("tea");await tick();
  choose(expandConditions($)[1]);
  audience($).querySelector("button").click();await tick();
  assert.deepEqual(calls.at(-1).conditionSeqs,[4]);
  assert.equal(calls.at(-1).mode,"rethink");
  assert.match($("thPlan").textContent,/4 条正文 · 1 张图.*compare_final.*哪一版.*机房离线.*已经断网实测.*优先保留原稿/);
  assert.doesNotMatch($("thPlan").textContent,/第二稿|内部过程|首轮模型旧稿|上轮结论/);
  let old=findButton($("thPlan"),"确认发送");
  choose(audience($).querySelector("label").firstChild);
  old.click();await tick();
  assert.equal($("thPlan").hidden,true);
  audience($).querySelector("button").click();await tick();
  old=findButton($("thPlan"),"确认发送");
  t.posts.push({seq:9,kind:"fact",text:"不能联网"});
  win.dispatchEvent({type:"thought-updated",detail:{topicId:"tea"}});await tick();
  old.click();await tick();
  assert.equal(calls.some(q=>q.action==="rethink"),false);
});

test("追问只点原答，核对新条件与本人旧答，回执不以已提交代替看懂",async()=>{
  const t=reviewTopic();
  t.posts.push({seq:9,kind:"rethink",inputSeqs:[1,3,5],text:"旧答",alias:"小雨",canFollowUp:true,
    review:{images:false,tools:false,materials:[
      {seq:1,index:0,kind:"image",name:"截图.png",state:"unsupported",versionId:"real-fingerprint"},
      {seq:3,index:0,kind:"text",name:"依据.txt",state:"sent"},
      {seq:3,index:1,kind:"file",name:"杂项.zip",state:"unknown"},
      {seq:3,index:2,kind:"image",name:"新图.png",state:"failed"}]}},
    {seq:10,kind:"fact",text:"这一份改了要求"});
  const {$,win,calls}=fixture(q=>{
    if(q.action==="help") return {materials:true};
    if(q.action==="preview") return {preview:{reviewRef:"diff",inputSeqs:[1,9,10],newInputSeqs:[10],
      seats:[{alias:"小雨",images:false,tools:false}],materials:[]}};
    return {topic:t};
  });
  win.openThoughtTopic("tea");await tick();
  assert.match($("thPosts").textContent,/截图.png.*本次未送入.*依据.txt.*已送入.*杂项.zip.*送达未确认.*新图.png.*发送失败/);
  assert.doesNotMatch($("thPosts").textContent,noIds);
  findButton($("thPosts"),"请他补看新条件").click();await tick();
  assert.equal(calls.at(-1).reviewSeq,9);
  assert.match($("thPlan").textContent,/本人旧答.*新增条件 #10.*这一份改了要求/);
  assert.doesNotMatch($("thPlan").textContent,/接收图片|附图|只发文字/);
  findButton($("thPlan"),"确认发送").click();await tick();
  assert.deepEqual(calls.at(-1),{action:"rethink",topicId:"tea",requestId:calls.at(-1).requestId,reviewSeq:9,reviewRef:"diff"});
});

function replyTopic() {
  const t=base(), answer={kind:"opinion",inputSeqs:[1],canFollowUp:false,followUpOptionalSeqs:[4,5]};
  t.posts=[t.posts[0],{...answer,seq:2,alias:"甲",text:"甲的首答"},{...answer,seq:3,alias:"乙",text:"乙的首答"},
    {seq:4,kind:"post",text:"别带这一句",detail:"额外叮嘱",attachments:[sameName(1)]},
    {seq:5,kind:"post",text:"只查这一处",detail:"不要送明细",attachments:[sameName(2)]}];
  t.rethinkBasis={inputSeqs:[1],optionalSeqs:[4,5]};
  return t;
}
function openReplyChoices(item) {
  const fold=item.querySelector("details");
  fold.open=true;fold.ontoggle();
  return fold.children[2].children.map(label=>label.firstChild);
}

test("普通跟帖直接选给原回答者，选图和发言不串给另一人，也不沿用顶部全局选择",async()=>{
  const t=replyTopic(), file=sameName(2);
  const {$,win,calls}=fixture(q=>{
    if(q.action==="help") return {materials:true,conditionSeqs:true};
    if(q.action==="preview") return {preview:{inputSeqs:[1,2,5],newInputSeqs:[5],reviewRef:"single",
      seats:[{alias:"甲",images:true}],materials:[{seq:5,index:0,kind:"image",name:file.name,versionId:file.sha256}]}};
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  choose(audience($).querySelector("label").firstChild);
  choose(expandConditions($)[0]);
  const [a,b]=$("thPosts").children;
  assert.match(a.textContent,/选几条发言请他补看/);
  assert.doesNotMatch(a.textContent,/只查这一处|别带这一句/);
  const boxes=openReplyChoices(a), start=findButton(a,"核对后请他补看");
  assert.equal(start.disabled,true);start.click();await tick();
  assert.equal(calls.length,1);
  assert.ok(boxes.every(box=>!box.checked));
  assert.match(a.textContent,/#4.*别带这一句.*#5.*只查这一处.*1 份附件/);
  choose(boxes[1]);
  assert.ok(openReplyChoices(b).every(box=>!box.checked));
  assert.equal(findButton(b,"核对后请他补看").disabled,true);
  start.click();await tick();
  assert.deepEqual(calls.at(-1),{action:"preview",mode:"rethink",topicId:t.id,reviewSeq:2,conditionSeqs:[5]});
  const plan=$("thPlan");
  assert.match(plan.textContent,/本人旧答.*#5.*甲的首答.*只查这一处/);
  assert.doesNotMatch(plan.textContent,/别带这一句|额外叮嘱|不要送明细|乙的首答/);
  const picture=plan.children.find(x=>x.className==="materialPeek").children.find(x=>x.className==="attachment");
  assert.equal(picture.querySelector("img").src,file.url);
  const confirm=findButton(plan,"确认发送");confirm.click();confirm.click();await tick();
  assert.equal(calls.filter(q=>q.action==="rethink").length,1);
  assert.deepEqual(calls.at(-1),{action:"rethink",reviewSeq:2,topicId:t.id,conditionSeqs:[5],reviewRef:"single",requestId:calls.at(-1).requestId});
});

test("必带条件与另选跟帖并存，同题只保留仍可选项，换帖和补答后不沿用旧勾选",async()=>{
  const t=replyTopic();
  t.posts[1].canFollowUp=true;
  t.posts.push({seq:6,kind:"fact",text:"还要离线"});
  const {$,win,calls}=fixture(q=>q.action==="preview"?{preview:{
    inputSeqs:[1,2,5,6],newInputSeqs:[5,6],reviewRef:"renew",seats:[{alias:"甲"}]}}:{topic:{...t,id:q.topicId}});
  win.openThoughtTopic(t.id);await tick();
  const first=()=>$("thPosts").firstChild;
  assert.match(first().textContent,/还可带上 2 条发言.*请他补看新条件/);
  const boxes=openReplyChoices(first());choose(boxes[0]);choose(boxes[1]);
  t.posts[1].followUpOptionalSeqs=[5];
  $("thRefresh").click();await tick();
  assert.deepEqual(openReplyChoices(first()).map(b=>b.checked),[true]);
  findButton(first(),"核对后请他补看").click();await tick();
  assert.match($("thPlan").textContent,/只查这一处.*还要离线/);
  const send=findButton($("thPlan"),"确认发送");
  t.posts[1].followUpOptionalSeqs=[];t.posts[1].canFollowUp=false;
  $("thRefresh").click();await tick();
  assert.equal($("thPlan").hidden,true);
  assert.doesNotMatch(first().textContent,/勾选|补看/);
  send.click();await tick();
  assert.equal(calls.some(q=>q.action==="rethink"),false);
  choose(openReplyChoices($("thPosts").children[1])[0]);
  win.openThoughtTopic("next");await tick();
  assert.ok(openReplyChoices($("thPosts").children[1]).every(box=>!box.checked));
});

test("核对时多带另一条发言、少带已选发言或混入别楼原图都不能确认",async()=>{
  for(const mismatch of [
    {inputSeqs:[1,2,4,5],newInputSeqs:[4,5]},
    {inputSeqs:[1,2,4],newInputSeqs:[4]},
    {materials:[{seq:4,index:0,kind:"image"}]},
  ]) {
    const t=replyTopic();
    const {$,win,calls}=fixture(q=>q.action==="preview"?{preview:{
      inputSeqs:[1,2,5],newInputSeqs:[5],reviewRef:"renew",seats:[{alias:"甲"}],...mismatch}}:{topic:t});
    win.openThoughtTopic(t.id);await tick();
    const a=$("thPosts").firstChild;
    choose(openReplyChoices(a)[1]);findButton(a,"核对后请他补看").click();await tick();
    assert.match($("thNotice").textContent,/与本次选择不一致/);
    assert.equal($("thPlan").hidden,true);
    assert.equal(calls.some(q=>q.action==="rethink"),false);
  }
});

test("在原答下直接发表普通回复只落帖，点本条才核对，补带同名第二张后重取凭据再确认",async()=>{
  const t=replyTopic();t.posts=t.posts.slice(0,3);
  for(const p of t.posts.slice(1)) p.followUpOptionalSeqs=[];
  t.posts[2].canAskAgain=true;
  t.posts[0].attachments=[sameName(1),sameName(2)];
  const originals=t.posts[0].attachments.map((a,index)=>({...a,seq:1,index,sourceIndex:index+1,versionId:a.sha256}));
  let revision=0;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="post") {
      t.posts.push({seq:4,parentSeq:q.parentSeq,kind:"post",text:q.text});
      t.posts[2].followUpOptionalSeqs=[4];
      return {topic:t,seq:4};
    }
    if(q.action==="preview") return {preview:{inputSeqs:[1,3,4],newInputSeqs:[4],reviewRef:"scope"+(++revision),
      seats:[{alias:"乙",images:!!q.repeatMaterials?.length}],previousMaterials:originals,
      materials:(q.repeatMaterials||[]).map(r=>originals[r.index])}};
    if(q.action==="help") return {materials:true,conditionSeqs:true};
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  const root=$("thPosts");
  assert.equal($("thSend").textContent,"发表");assert.equal($("thAskAgain").hidden,true);
  findButton(root.children[1],"回复").click();
  assert.equal($("thSend").textContent,"只跟帖");assert.equal($("thAskAgain").hidden,false);
  assert.match($("thText").placeholder,/不会请对方重新作答/);
  $("thText").value="只报数字，不要颜色";$("thSend").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["read","post"]);
  assert.match($("thNotice").textContent,/已跟帖，未请助手再答/);
  assert.equal($("thSend").textContent,"发表");assert.equal($("thAskAgain").hidden,true);
  assert.equal(calls.at(-1).parentSeq,3);assert.equal(calls.at(-1).fact,undefined);
  assert.doesNotMatch(root.children[1].textContent,/选几条发言请他补看/);
  const thread=root.querySelector("details");
  assert.equal(thread.open,true);
  findButton(thread,"只请原答者看这条").click();await tick();
  assert.deepEqual(calls.at(-1),{action:"preview",mode:"rethink",topicId:t.id,reviewSeq:3,conditionSeqs:[4]});
  const plan=$("thPlan"), old=findButton(plan,"确认发送");
  assert.match(plan.textContent,/不重发旧附件.*也带上这份原件.*第 2 份附件.*第 3 份附件.*乙的首答.*只报数字/);
  const previous=()=>plan.children.find(x=>x.className==="materialPeek").children.filter(x=>x.className==="repeatFile");
  const boxes=()=>previous().map(row=>row.firstChild.firstChild);
  assert.equal(boxes().length,2);
  assert.ok(boxes().every(b=>!b.checked&&!b.disabled));
  choose(boxes()[1]);old.click();await tick();
  assert.deepEqual(calls.at(-1).repeatMaterials,[{seq:1,index:1}]);
  assert.match(plan.textContent,/1 张图.*本次会附图/);
  assert.doesNotMatch(plan.textContent,/不重发旧附件/);
  assert.equal(plan.textContent.split("compare_final.png").length,3);
  assert.equal(boxes()[0].checked,false);assert.equal(boxes()[1].checked,true);
  assert.equal(previous()[1].children[1].querySelector("img").src,sameName(2).url);
  choose(boxes()[1],false);await tick();
  assert.equal(calls.at(-1).repeatMaterials,undefined);
  assert.match(plan.textContent,/不重发旧附件/);
  choose(boxes()[1]);await tick();
  findButton(plan,"确认发送").click();await tick();
  assert.equal(calls.filter(c=>c.action==="rethink").length,1);
  assert.deepEqual(calls.at(-1),{action:"rethink",topicId:t.id,reviewSeq:3,conditionSeqs:[4],reviewRef:"scope4",
    repeatMaterials:[{seq:1,index:1}],requestId:calls.at(-1).requestId});
});

test("请他再答按回执核对刚发的一楼，不带其他选择、后来发言或其他人，双击不会多发",async()=>{
  const t=replyTopic();
  t.posts[2].canAskAgain=true;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="post") {
      t.posts.push({seq:6,kind:"post",parentSeq:q.parentSeq,text:q.text},{seq:7,kind:"post",text:"另一人的最新发言"});
      t.posts[2].followUpOptionalSeqs=[4,5,6,7];
      return {topic:t,seq:6};
    }
    if(q.action==="preview") return {preview:{inputSeqs:[1,3,6],newInputSeqs:[6],reviewRef:"thisone",seats:[{alias:"乙"}]}};
    if(q.action==="help") return {materials:true,conditionSeqs:true};
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  choose(audience($).querySelector("label").firstChild);choose(expandConditions($)[0]);
  const b=$("thPosts").children[1];choose(openReplyChoices(b)[1]);
  findButton(b,"回复").click();$("thText").value="只报数字，不要颜色";
  $("thAskAgain").click();$("thAskAgain").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["read","post","preview"]);
  assert.equal(calls[1].parentSeq,3);assert.equal(calls[1].text,"只报数字，不要颜色");
  assert.deepEqual(calls[2],{action:"preview",topicId:t.id,mode:"rethink",reviewSeq:3,conditionSeqs:[6]});
  assert.match($("thPlan").textContent,/乙的首答.*只报数字/);
  assert.doesNotMatch($("thPlan").textContent,/另一人|甲的首答|别带这一句|只查这一处/);
  const confirm=findButton($("thPlan"),"确认发送");
  confirm.click();confirm.click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["read","post","preview","help","rethink"]);
  assert.deepEqual(calls.at(-1),{action:"rethink",topicId:t.id,reviewSeq:3,conditionSeqs:[6],reviewRef:"thisone",requestId:calls.at(-1).requestId});
});

test("跟帖成功后核对失败或原答失效，原话可找回，不另发一遍",async()=>{
  for(const unavailable of [true,false]) {
    const t=replyTopic();t.posts[2].canAskAgain=true;
    const {$,win,calls}=fixture(q=>{
      if(q.action==="post") {
        t.posts.push({seq:6,kind:"post",parentSeq:q.parentSeq,text:q.text});
        t.posts[2].followUpOptionalSeqs=unavailable?[]:[6];
        if(unavailable) delete t.posts[2].canAskAgain;
        return {topic:t,seq:6};
      }
      if(q.action==="preview") return {ok:false,error:"无法核对"};
      return {topic:t};
    });
    win.openThoughtTopic(t.id);await tick();
    findButton($("thPosts").children[1],"回复").click();
    $("thText").value="请解释第三张图";$("thAskAgain").click();await tick();
    assert.match($("thPosts").textContent,/请解释第三张图/);
    assert.match($("thNotice").textContent,/未请助手再答/);
    assert.equal($("thText").value,"");
    const one=findButton($("thPosts"),"只请原答者看这条");
    assert.equal(!!one,!unavailable);
    if(one) {one.click();await tick();}
    assert.equal(calls.filter(q=>q.action==="post").length,1);
    assert.equal(calls.filter(q=>q.action==="preview").length,unavailable?0:2);
    assert.equal(calls.some(q=>q.action==="rethink"),false);
  }
});

test("取消引用、切换讨论或收到新答，输入框不沿用已失效的请他再答",async()=>{
  const t=replyTopic();t.posts[2].canAskAgain=true;
  const {$,win,calls}=fixture(q=>({topic:q.topicId==="other"?base("other"):t}));
  win.openThoughtTopic(t.id);await tick();
  const reply=()=>findButton($("thPosts").children[1],"回复").click();
  reply();assert.equal($("thAskAgain").hidden,false);
  $("thQuote").click();assert.equal($("thAskAgain").hidden,true);
  reply();$("thText").value="留一条新要求";
  win.openThoughtTopic("other");await tick();
  assert.equal($("thAskAgain").hidden,true);
  win.openThoughtTopic(t.id);await tick();
  assert.equal($("thAskAgain").hidden,false);
  delete t.posts[2].canAskAgain;
  $("thRefresh").click();await tick();
  assert.equal($("thAskAgain").hidden,true);assert.equal($("thSend").textContent,"发表");
  $("thAskAgain").click();await tick();
  assert.equal(calls.some(q=>q.action==="post"),false);
  assert.equal($("thText").value,"留一条新要求");
});

test("只给直接回复提供单条补看，嵌套楼层不借用祖先身份，既有事实一起核对",async()=>{
  const t=replyTopic();
  t.posts[1].canFollowUp=true;t.posts[3].parentSeq=2;t.posts[4].parentSeq=4;
  t.posts.push({seq:6,kind:"fact",text:"只能在晚上试用"});
  const {$,win,calls}=fixture(q=>q.action==="preview"?{preview:{inputSeqs:[1,2,4,6],newInputSeqs:[4,6],
    seats:[{alias:"甲"}],reviewRef:"onereply"}}:{topic:t});
  win.openThoughtTopic(t.id);await tick();
  const fold=$("thPosts").querySelector("details");
  const one=findButton(fold.children[1],"只请原答者看这条");
  assert.equal(findButton(fold.children[2],"只请原答者看这条"),undefined);
  choose(openReplyChoices($("thPosts").firstChild)[1]);
  one.click();await tick();
  assert.equal(calls.at(-1).reviewSeq,2);
  assert.deepEqual(calls.at(-1).conditionSeqs,[4]);
  assert.match($("thPlan").textContent,/别带这一句.*只能在晚上试用/);
  assert.doesNotMatch($("thPlan").textContent,/只查这一处/);
});

test("首轮有人交卷、跳过、失败或等待结束后才能提前结束，旁听者交卷也算",async()=>{
  for(const [extra,label] of [
    [{seats:[],hasSealedAnswers:true},"提前公开首答"],
    [{seats:[{id:"s",state:"passed"}]},"结束独立作答"],
    [{seats:[{id:"s",state:"failed"}]},"结束独立作答"],
    [{rounds:1,seats:[{id:"s",state:"invited"}]},"结束独立作答"]
  ]){
    const {$,calls,win}=fixture(q=>({topic:{...base(),blind:true,blindPending:q.action==="read",...extra}}));
    win.openThoughtTopic("tea");await tick();
    findButton($("thActions"),label).click();await tick();
    assert.equal(calls.at(-1).action,"unseal");
  }
});

test("图文汇总与仅补汇总先核对材料、汇报人和待查事项，确认只发一次",async()=>{
  for(const retry of [false,true]){
    const t=base(), mode=retry?"retry_report":"conclude";
    const edition={...sameName(2),versionId:sameName(2).sha256,sourceIndex:1};
    t.posts[0].attachments=[edition];
    t.pendingVerifications=[{summary:"没有选入的待查事项"}];
    if(retry)Object.assign(t,{state:"paused",reportContinuation:{available:true,reviewedUpToSeq:2,hasNewInputAfterReview:true}});
    const {$,calls,win}=fixture(q=>{
      if(q.action==="help")return{materials:true};
      if(q.action==="preview")return{preview:{mode,reviewRef:"review-only",inputSeqs:[1,2,3,4],includesDetail:true,
        seats:[{alias:"小雨",images:true,tools:false}],reporterAlias:"小雨",pending:["断网后能否继续"],
        materials:[{seq:1,index:0,sourceIndex:1,kind:"image",versionId:edition.sha256,name:edition.name}]}};
      return {topic:t};
    });
    win.openThoughtTopic("tea");await tick();
    if(!retry) choose(audience($).querySelector("label").firstChild);
    findButton($("thActions"),retry?"只补汇总":"整理结论").click();await tick();
    const args=retry?{reviewedUpToSeq:2,readUpToSeq:4}:{seatIds:["internal-one"]};
    assert.deepEqual(calls.at(-1),{action:"preview",topicId:"tea",mode,...args});
    const preview=$("thPlan").textContent;
    assert.match(preview,retry?/只请小雨汇总，保留已有复核意见/:/小雨读本轮新答.*只补汇总/);
    assert.match(preview,/4 条正文 · 1 张图.*原消息第 2 份附件.*待核实 · 断网后能否继续/);
    assert.doesNotMatch(preview,/没有选入的待查事项|internal-one|review-only/);
    assert.equal(calls.length,2);
    const send=findButton($("thPlan"),"确认发送");
    send.click();send.click();await tick();
    assert.deepEqual(calls.map(q=>q.action),["read","preview","help",mode]);
    assert.deepEqual(calls.at(-1),{action:mode,topicId:"tea",reviewRef:"review-only",requestId:calls.at(-1).requestId,...args});
  }
});

test("整理超时保留原稿，手动选择仅补汇总，结帖时把旧提示留在经过里",async()=>{
  const t={...base(),state:"paused",notice:"上一轮等待超时",reportContinuation:{available:true,reviewedUpToSeq:2,hasNewInputAfterReview:true}};
  const {$,win,calls}=fixture(q=>({topic:q.action==="retry_report"?{...t,state:"concluded",notice:undefined,
    historyNotice:t.notice,conclusion:{summary:"收到了",seq:5,readUpToSeq:4}}:t}));
  win.openThoughtTopic("tea");await tick();
  assert.match($("thActions").textContent,/复核时读到第 2 楼.*补看至第 4 楼/);
  findButton($("thActions"),"只补汇总").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["read","retry_report"]);
  assert.equal(calls[1].reviewedUpToSeq,2);assert.equal(calls[1].readUpToSeq,4);
  assert.match($("thResult").textContent,/收到了/);
  assert.doesNotMatch($("thActions").textContent,/只补汇总/);
  assert.match($("thIssue").querySelector("details").textContent,/查看此前经过.*超时/);
  assert.equal($("thIssue").children.some(c=>c.tag!=="details" && c.textContent.includes("超时")),false);
});

test("有结论之后邀请失败照常显示，哪怕上一次的错误文字相同",async()=>{
  const notice="邀请未确认。",t={...base(),state:"concluded",notice,historyNotice:notice,
    conclusion:{summary:"已有结论",seq:5,readUpToSeq:4},seats:[{id:"s",state:"failed",alias:"北风",notice}]};
  const {$,win}=fixture(()=>({topic:t}));
  win.openThoughtTopic("tea");await tick();
  assert.ok($("thIssue").children.some(c=>c.tag!=="details" && c.textContent===notice));
  assert.match($("thIssue").querySelector("details").textContent,/此前经过.*邀请未确认/);
  assert.match($("thAudience").textContent,/北风未完成邀请未确认/);
  assert.doesNotMatch($("thAudience").textContent,/上次未完成/);
});

test("甲帖文字附件上传途中换乙帖，旧附件只回甲帖，选作条件送入",async()=>{
  let finish;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="upload")return new Promise(resolve=>{finish=resolve;});
    if(q.action==="help")return {materials:true};
    return {topic:base(q.topicId)};
  });
  win.openThoughtTopic("a");await tick();
  $("thText").onpaste({clipboardData:{files:[{name:"note.txt",size:3,type:"text/plain",sample:"YWJj"}]},preventDefault(){}});
  $("thSend").click();await tick();
  assert.match($("thNotice").textContent,/正在上传/);
  assert.equal(calls.at(-1).dataBase64,"YWJj");
  win.openThoughtTopic("b");await tick();
  finish({attachment:{kind:"file",mime:"text/plain",name:"note.txt",url:"/api/exoskeleton/project-room/upload/sha-aaaaaaaaaaaaaaaa.txt",path:"C:\\private\\abc"}});
  await tick();
  assert.doesNotMatch($("thPostFiles").textContent,/note.txt/);
  $("thText").value="不带附件";$("thSend").click();await tick();
  assert.equal(calls.at(-1).attachments,undefined);
  win.openThoughtTopic("a");await tick();
  assert.match($("thPostFiles").textContent,/note.txt/);
  $("thFact").checked=true;$("thSend").click();await tick();
  assert.equal(calls.at(-1).topicId,"a");assert.equal(calls.at(-1).fact,true);
  assert.equal(calls.at(-1).attachments[0].name,"note.txt");
  assert.equal(calls.at(-1).attachments[0].messageId,undefined);
  assert.equal(calls.at(-1).attachments[0].path,undefined);
  assert.equal($("thPostFiles").childElementCount,0);
});

test("议题正文拖文件不进群草稿，图文混贴保留原文字，超前预览不能漏一楼就发送",async()=>{
  const t=reviewTopic();
  const {$,win,calls}=fixture(q=>{
    if(q.action==="upload") return {attachment:sameName(1)};
    if(q.action==="preview") return {preview:{inputSeqs:[1,3,5,9],seats:[{alias:"北风"}],reviewRef:"v2"}};
    return {topic:t};
  });
  win.openThoughtTopic("tea");await tick();
  const file={type:"image/png",size:15,name:"图.png",sample:"YWJj"};
  let prevented=0,stopped=0;
  const controls={preventDefault(){prevented++;},stopPropagation(){stopped++;}};
  $("thoughtPanel").ondrop({type:"drop",dataTransfer:{files:[file]},...controls});await tick();
  $("thText").onpaste({clipboardData:{items:[{kind:"file",getAsFile:()=>file}],getData:()=>"一起看"},...controls});
  await tick();
  assert.equal(prevented,1);assert.equal(stopped,2);
  assert.equal(calls.filter(q=>q.action==="upload").length,2);
  assert.match($("thPostFiles").textContent,/附件 1.*附件 2/);
  findButton(audience($),"查看将发送的内容").click();await tick();
  assert.match($("thNotice").textContent,/尚未显示的新发言/);
  assert.equal($("thPlan").hidden,true);
  assert.equal(calls.some(q=>q.action==="rethink"),false);
});

// Only the explicit owner picker reaches the private conversation directory.
const dialogueTopic=(id="tea")=>({...base(id),dialogue:{sources:[]}});
const originalRoom={hostId:"tester",id:"source-private",title:"昨天的改图",workspaceDir:"/work/paper"};
const directory={hosts:[{hostId:"tester",sessions:[originalRoom]}],sessions:[
  originalRoom,{hostId:"other",sessionId:"unrelated",name:"本周组会"}]};
const question=(id,text,answer,shared=false)=>({id,inputs:[{text}],answer:{text:answer},shared});
const previews={
  previewRef:"full-ref",turns:[question("last","第二问","第二答")],nextBeforeId:"older",
  canFollow:true,audience:["北风"],anonymous:true,
};
async function pickOriginal($){
  $("thDialoguePick").click();await tick();
  $("thDialogueList").firstChild.click();await tick();
}
const turnChecks=$=>$("thDialogueList").children.filter(n=>n.tag==="article").map(n=>n.firstChild.firstChild);

test("私聊只在选择后读，先预览原话，跨页同文按所选的轮次带入，草稿和引用仍在",async()=>{
  const t=dialogueTopic();
  const {$,calls,win}=fixture(q=>{
    if(q.action==="sessions") return directory;
    if(q.action==="dialogue_preview") return q.beforeId
      ? {...previews,previewRef:"older-ref",turns:[question("old","第二问","旧答"),question("shared","已带入的原话","已带入",true)]}
      : {...previews,turns:[question("omit","私密材料","略过这轮"),...previews.turns]};
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  assert.deepEqual(calls.map(q=>q.action),["read"]);
  findButton($("thPosts").firstChild,"回复").click();
  $("thText").value="保留这段没写完的内容";
  $("thDialoguePick").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["read","sessions"]);
  assert.equal($("thDialogueList").childElementCount,2);
  $("thDialogueSearch").value="改图";$("thDialogueSearch").oninput();
  assert.equal($("thDialogueList").childElementCount,1);
  $("thDialogueList").firstChild.click();await tick();
  const preview=calls.at(-1);
  assert.equal(preview.action,"dialogue_preview");
  assert.equal(preview.topicId,t.id);assert.equal(preview.source.sessionId,originalRoom.id);
  assert.equal($("thDialogueTitle").textContent,"tester · 昨天的改图");
  assert.match($("thDialogueList").textContent,/私密材料.*略过这轮.*第二问.*第二答/);
  assert.match($("thDialogueInfo").textContent,/北风.*匿名/);
  assert.equal($("thFollowDialogue").checked,false);
  assert.equal($("thDialogueShare").disabled,true);
  choose(turnChecks($)[1]);
  findButton($("thDialogueList"),"更早的问答").click();await tick();
  assert.equal(calls.at(-1).beforeId,"older");
  const boxes=turnChecks($);
  assert.equal(boxes.length,4);
  assert.ok(boxes[1].disabled && boxes[3].checked);
  $("thDialogueAll").click();
  assert.deepEqual(boxes.map(b=>b.checked),[true,false,true,true]);
  choose(boxes[2],false);
  $("thDialogueShare").click();$("thDialogueShare").click();await tick();
  const sent=calls.at(-1);
  assert.equal(calls.filter(q=>q.action==="dialogue_share").length,1);
  assert.equal(sent.action,"dialogue_share");
  assert.deepEqual(sent.turnIds,["old","last"]);assert.equal(sent.previewRef,"full-ref");
  assert.equal(sent.follow,undefined);assert.equal(sent.beforeId,undefined);
  assert.doesNotMatch(JSON.stringify(sent),/私密材料|略过这轮|第二问|旧答|第二答/);
  assert.ok($("thDialoguePage").hidden);
  assert.equal($("thText").value,"保留这段没写完的内容");assert.match($("thQuote").textContent,/#2/);
});

test("只共享以后完整问答也可操作，能明确停止，不能重复开启",async()=>{
  const t=dialogueTopic();
  const {$,calls,win}=fixture(q=>{
    if(q.action==="sessions")return directory;
    if(q.action==="dialogue_preview") return {...previews,turns:[],following:!!t.dialogue.sources.length,canFollow:!t.dialogue.sources.length};
    if(q.action==="dialogue_share") t.dialogue.sources=[{id:"source-1",label:"北风",following:true,count:0}];
    if(q.action==="dialogue_stop") t.dialogue.sources=[];
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  await pickOriginal($);
  assert.equal($("thFollowLine").hidden,false);assert.ok($("thDialogueShare").disabled);
  choose($("thFollowDialogue"));assert.equal($("thDialogueShare").disabled,false);
  $("thDialogueShare").click();await tick();
  assert.equal(calls.at(-1).follow,true);assert.deepEqual(calls.at(-1).turnIds,[]);
  assert.match($("thDialogueLinks").textContent,/正在共享.*北风/);
  assert.doesNotMatch($("thDialogueLinks").textContent,/昨天的改图|source-1/);
  t.dialogue.sources[0].lastQuestionSeq=2;
  $("thRefresh").click();await tick();
  findButton($("thDialogueLinks"),"看最新问答").click();
  assert.equal($("thJump").textContent,"回到刚才");
  await pickOriginal($);
  assert.ok($("thFollowLine").hidden && $("thDialogueShare").disabled);
  $("thDialogueBack").click();$("thDialogueBack").click();
  findButton($("thDialogueLinks"),"停止共享").click();await tick();
  assert.equal(calls.at(-1).action,"dialogue_stop");assert.equal(calls.at(-1).sourceId,"source-1");
  assert.ok($("thDialogueLinks").hidden);
});

test("换帖或参与者变化时撤下私聊，迟到的旧预览不串帖",async()=>{
  let settle;
  const t=dialogueTopic(), second=dialogueTopic("other");
  const {$,calls,win}=fixture(q=>{
    if(q.action==="sessions")return directory;
    if(q.action==="dialogue_preview")return q.topicId===t.id ? new Promise(resolve=>{settle=resolve;}) : previews;
    return {topic:q.topicId===t.id?t:second};
  });
  win.openThoughtTopic(t.id);await tick();
  await pickOriginal($);
  win.openThoughtTopic(second.id);await tick();settle(previews);await tick();
  assert.ok($("thDialoguePage").hidden);
  assert.equal($("thDialogueList").textContent,"");
  await pickOriginal($);choose(turnChecks($)[0]);
  second.seats=[{id:"new-one",alias:"东风"}];
  $("thRefresh").click();await tick();
  assert.equal($("thDialogueList").textContent,"");assert.ok($("thDialoguePage").hidden);
  $("thDialogueShare").click();await tick();
  assert.equal(calls.some(q=>q.action==="dialogue_share"),false);
  for(const props of [{blindPending:true},{blindPending:false,canManage:false},{canManage:true,dialogue:null}]) {
    Object.assign(second,props);$("thRefresh").click();await tick();
    assert.ok($("thDialoguePick").hidden);
  }
});

test("原问原答在楼层中直接可读，能按原答引用，也能回到提问处和原阅读位置",async()=>{
  const t=dialogueTopic();
  t.posts.push({seq:5,alias:"同伴 7",text:"只改第 3 张。",kind:"dialogue_input"},
    {seq:6,alias:"同伴 8",text:"第 3 张已改。<img src=x>",kind:"dialogue_answer",parentSeq:5});
  const {$,win,calls}=fixture(()=>({topic:t}));
  win.openThoughtTopic(t.id);await tick();
  const posts=$("thPosts"), q=posts.children.at(-2), a=posts.children.at(-1);
  assert.equal(a.tag,"div");assert.match(q.textContent,/私聊原问.*只改第 3 张/);
  assert.match(a.textContent,/私聊原答.*第 3 张已改。<img src=x>/);
  $("thPane").scrollTop=320;
  findButton(a,"看原问 #5").click();
  assert.equal(q.scrolled,"start");$("thPane").scrollTop=200;
  $("thJump").click();assert.equal($("thPane").scrollTop,320);
  $("thJump").click();assert.equal($("thPane").scrollTop,0);
  $("thJump").click();assert.equal($("thPane").scrollTop,320);
  findButton(a,"回复").click();$("thText").value="这次只改图注";$("thSend").click();await tick();
  assert.equal(calls.at(-1).parentSeq,6);
});

test("只让可读来源进入选择，节选提示、拒绝后的重新预览和重试结果都在原帖",async()=>{
  const t=dialogueTopic();
  t.dialogue.supportedHosts=["tester"];
  let changed=true;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="sessions")return directory;
    if(q.action==="dialogue_preview") return {...previews,previewRef:changed?"old":"updated",incomplete:true};
    if(q.action==="dialogue_share" && changed){
      changed=false;
      return {ok:false,error:"有变化，请重新查看。",errorCode:"dialogue_changed"};
    }
    return {topic:t};
  });
  win.openThoughtTopic(t.id);await tick();
  $("thDialoguePick").click();await tick();
  assert.equal($("thDialogueList").childElementCount,1);
  $("thDialogueList").firstChild.click();await tick();
  assert.match($("thDialogueInfo").textContent,/茶杯.*以后加入.*节选/);
  assert.equal($("thFollowLine").hidden,true);
  choose(turnChecks($)[0]);$("thDialogueShare").click();await tick();
  assert.equal($("thNotice").hidden,false);assert.equal($("thDialoguePage").hidden,false);
  findButton($("thNotice"),"重新预览").click();await tick();
  assert.equal($("thDialogueShare").disabled,true);
  assert.ok($("thNotice").hidden);
  choose(turnChecks($)[0]);$("thDialogueShare").click();await tick();
  const sent=calls.filter(q=>q.action==="dialogue_share");
  assert.deepEqual(sent.map(s=>s.previewRef),["old","updated"]);
  assert.notEqual(sent[0].requestId,sent[1].requestId);
  assert.ok($("thDialoguePage").hidden);
});

const sourceChat={hostId:"codex",sessionId:"only-this-chat",workspaceDir:"/paper",title:"改图"};
const sourceMember={hostId:"codex",participantId:"member-a",name:"原会话"};
const secondMember={hostId:"antigravity",participantId:"member-b",name:"复核图例"};
const sourceLines=[
  {id:"first",user:true,text:"第一张图怎么改？"},
  {id:"answer",user:false,text:"改图例。",parentId:"first"},
  {id:"changed",user:true,text:"先别改，只看配色。<img src=x>"},
];
const otherChat={hostId:"antigravity",sessionId:"second-chat",title:"对照组",workspaceDir:"/other"};

test("从单聊直接选同伴，原问和后续一起聊。一次提交，回到同一讨论便能停止共享",async()=>{
  const topic=dialogueTopic("joined");
  topic.dialogue.sources=[{id:"sync",label:"改图",following:true,lastQuestionSeq:3}];
  const {$,win,calls,location}=fixture(q=>{
    if(q.action==="conversation")return {lines:sourceLines};
    if(q.action==="dialogue_stop")topic.dialogue.sources=[];
    return q.action==="list"?{topics:[]}:{topic};
  });
  win.thoughtRoomRoster=()=>({roomId:"group-a",members:[sourceMember,secondMember]});
  win.openThoughtDialogue(sourceChat,sourceMember.participantId);await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","conversation"]);
  assert.deepEqual(calls[1].source,{hostId:"codex",sessionId:"only-this-chat",label:"改图",workspaceDir:"/paper"});
  assert.match($("thDiscussRange").textContent,/整段私聊和后续/);
  assert.match($("thDiscussLines").textContent,/第一张图.*改图例.*先别改.*<img src=x>/);
  assert.equal($("thDiscussPeople").textContent,"复核图例");
  assert.ok($("thDiscussGo").disabled);
  $("thDiscussLines").children[1].click();
  assert.match($("thDiscussRange").textContent,/第 2 句.*对应原问/);
  $("thDiscussWhole").click();assert.match($("thDiscussRange").textContent,/整段/);
  choose($("thDiscussPeople").firstChild.firstChild);
  $("thDiscussGo").click();$("thDiscussGo").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","conversation","discuss"]);
  const {requestId,...request}=calls[2];
  assert.ok(requestId);
  assert.deepEqual(request,{action:"discuss",source:calls[1].source,origin:{clientKind:"room",roomId:"group-a"},
    participants:[{kind:"existing_session",hostId:"antigravity",participantId:"member-b"}]});
  assert.equal(location.hash,"#thought=joined");
  assert.ok($("thDialoguePage").hidden);
  assert.equal($("thDiscussLines").textContent,"");
  assert.equal($("thDiscussPeople").inert,false);
  $("thClose").click();win.openThoughtTopic("joined");await tick();
  findButton($("thDialogueLinks"),"停止共享").click();await tick();
  assert.deepEqual([calls.at(-1).action,calls.at(-1).topicId,calls.at(-1).sourceId],["dialogue_stop","joined","sync"]);
});

test("无群从现有私聊开始，点一句按原编号带后文，重复的原问和待答改口都能选。断线沿用原号",async()=>{
  const lines=Array.from({length:35},(_,n)=>({id:"line-"+n,user:true,text:"相同的原问"}));
  lines.push(sourceLines.at(-1));
  let fail=true;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="sessions")return {sessions:[sourceChat,otherChat,{...otherChat,sessionId:"retired",title:"旧同伴",archived:true}]};
    if(q.action==="conversation")return {lines};
    if(q.action==="discuss"&&fail){fail=false;throw Error("断线");}
    return q.action==="list"?{topics:[]}:{topic:dialogueTopic()};
  });
  win.openThoughtTopic(undefined,"暂存的另一道题");await tick();
  $("thDialogueStart").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","sessions"]);
  $("thDialogueList").firstChild.click();await tick();
  assert.match($("thDiscussPeople").textContent,/对照组/);
  assert.doesNotMatch($("thDiscussPeople").textContent,/改图|旧同伴/);
  assert.ok($("thDiscussLines").childElementCount<lines.length);
  findButton($("thDiscussLines"),"看更早的对话").click();
  $("thDiscussLines").children[1].click();
  assert.match($("thDiscussRange").textContent,/第 5 句/);
  choose($("thDiscussPeople").firstChild.firstChild);
  $("thDiscussGo").click();await tick();
  assert.ok(!$("thDiscussGo").disabled);
  $("thDiscussGo").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","sessions","conversation","discuss","discuss"]);
  assert.deepEqual(calls[3],calls[4]);
  assert.equal(calls[3].messageId,"line-4");
  assert.equal(calls[3].question,undefined);
  assert.equal(calls[3].origin,undefined);
  assert.deepEqual(calls[3].participants,[{kind:"existing_session",hostId:"antigravity",sessionId:"second-chat",label:"对照组"}]);
  assert.equal($("thQuestion").value,"暂存的另一道题");
});

test("群里只有来源本人时自动列出其他会话，可以从待答原问直接邀请",async()=>{
  const {$,win,calls}=fixture(q=>{
    if(q.action==="sessions")return {sessions:[sourceChat,otherChat]};
    if(q.action==="conversation")return {lines:sourceLines,participantId:sourceMember.participantId};
    return q.action==="list"?{topics:[]}:{topic:dialogueTopic()};
  });
  win.thoughtRoomRoster=()=>({roomId:"empty",members:[sourceMember]});
  $("thoughtOpen").click();await tick();$("thDialogueStart").click();await tick();
  $("thDialogueList").firstChild.click();await tick();
  assert.doesNotMatch($("thDiscussPeople").textContent,/原会话/);
  $("thDiscussLines").children.at(-1).click();
  choose($("thDiscussPeople").firstChild.firstChild);$("thDiscussGo").click();await tick();
  assert.equal(calls.at(-1).messageId,"changed");
  assert.equal(calls.at(-1).participants[0].sessionId,"second-chat");
  assert.equal(calls.at(-1).origin,undefined);
});

test("从私聊找群外同伴保留勾选，群切换或先前私聊迟到均不串人和原话",async()=>{
  let resolveFirst,roomId="a";
  const inRoom={...otherChat,sessionId:"already-in-room",title:"已在群里"};
  const roomMate={...secondMember,participantId:keyOf(inRoom.hostId,inRoom.sessionId)};
  const {$,win,calls}=fixture(q=>{
    if(q.action==="conversation"&&q.source.sessionId==="older")return new Promise(resolve=>{resolveFirst=resolve;});
    if(q.action==="conversation")return {lines:sourceLines};
    if(q.action==="sessions")return {sessions:[sourceChat,otherChat,inRoom,otherChat]};
    return {topics:[]};
  });
  win.thoughtRoomRoster=()=>({roomId,members:[sourceMember,roomMate,roomMate]});
  win.openThoughtDialogue({...sourceChat,sessionId:"older"});await tick();
  win.openThoughtDialogue(sourceChat,sourceMember.participantId);await tick();
  resolveFirst({lines:[{id:"older",text:"无关旧原话",user:true}]});await tick();
  assert.doesNotMatch($("thDiscussLines").textContent,/无关旧原话/);
  choose($("thDiscussPeople").firstChild.firstChild);
  $("thDiscussOthers").click();await tick();
  assert.ok($("thDiscussPeople").firstChild.firstChild.checked);
  assert.match($("thDiscussPeople").textContent,/对照组/);
  assert.equal($("thDiscussPeople").childElementCount,2);
  assert.doesNotMatch($("thDiscussPeople").textContent,/已在群里/);
  roomId="b";$("thDiscussGo").click();await tick();
  assert.match($("thNotice").textContent,/群聊已切换/);
  assert.equal(calls.some(q=>q.action==="discuss"),false);
  $("thDialogueBack").click();await tick();
  assert.equal($("thDiscussLines").textContent,"");
  assert.equal($("thDiscussPeople").textContent,"");
});

test("从私聊开帖初次落到新回复。追问一笔送到对方，普通跟帖不叫人，读旧文时也不抢位置",async()=>{
  const topic=dialogueTopic("live");
  topic.dialogue.sources=[{...sourceChat,id:"s",live:true,following:true,label:"原话"}];
  topic.seats=[{id:"lin",alias:"小林",state:"answered",kind:"existing_session"}];
  const {$,win,calls}=fixture(()=>({topic}));
  win.openThoughtTopic("live");await tick();
  const pane=$("thPane");pane.clientHeight=130;
  assert.equal(pane.scrollTop,pane.scrollHeight);
  assert.equal($("thAskPeer").textContent,"问小林");
  assert.equal($("thAskPeer").hidden,false);
  $("thText").value="图三怎么改？";$("thAskPeer").click();await tick();
  assert.deepEqual(calls.map(c=>c.action),["read","post"]);
  assert.deepEqual(calls.at(-1).askSeats,["lin"]);
  assert.equal($("thText").value,"");
  $("thText").value="先留在这里。";$("thSend").click();await tick();
  assert.equal(calls.at(-1).askSeats,undefined);
  pane.scrollTop=15;
  topic.posts=[...topic.posts,{seq:5,text:"只改日期",alias:"小林"}];
  $("thRefresh").click();await tick();
  assert.equal(pane.scrollTop,15);
});

test("原帖补选私聊时不再列出已经带进来的来源，停止后也不重复导入",async()=>{
  const topic=dialogueTopic("live");
  topic.dialogue.sources=[{...sourceChat,id:"s",live:true,following:true,label:"我的私聊"}];
  const {$,win,calls}=fixture(q=>q.action==="sessions"?{sessions:[sourceChat,otherChat]}:{topic});
  for(const following of [true,false]){
    topic.dialogue.sources[0].following=following;
    win.openThoughtTopic("live");await tick();
    $("thDialoguePick").click();await tick();
    assert.equal($("thDialogueList").childElementCount,1);
    assert.match($("thDialogueList").textContent,/对照组/);
    assert.doesNotMatch($("thDialogueList").textContent,/改图/);
    $("thClose").click();
  }
  assert.equal(calls.some(q=>q.action==="dialogue_preview"),false);
});

test("群里搜索接到私聊目录，沿用关键词，选中后才读取该会话。再次从空白页打开不沿用旧搜索",async()=>{
  const poster={...sourceChat,title:"海报最后修改"};
  const {$,win,calls}=fixture(q=>{
    if(q.action==="sessions")return {sessions:[otherChat,poster]};
    if(q.action==="conversation")return {lines:sourceLines};
    return {topics:[]};
  });
  win.openThoughtDialogue(null,null,"海报最后修改");await tick();
  assert.equal($("thDialogueSearch").value,"海报最后修改");
  assert.equal($("thDialogueList").childElementCount,1);
  assert.match($("thDialogueList").textContent,/海报最后修改/);
  assert.deepEqual(calls.map(q=>q.action),["list","sessions"]);
  $("thDialogueList").firstChild.click();await tick();
  assert.equal(calls.at(-1).action,"conversation");
  assert.equal(calls.at(-1).source.sessionId,poster.sessionId);
  assert.match($("thDiscussPeople").textContent,/对照组/);
  $("thClose").click();
  win.openThoughtDialogue(null,null,"");await tick();
  assert.equal($("thDialogueSearch").value,"");
  assert.equal($("thDialogueList").childElementCount,2);
  assert.equal(calls.some(q=>q.action==="discuss"),false);
});

test("九句短私聊从开头完整展开，选人只看姓名，完整信息留在悬停标题里",async()=>{
  const lines=Array.from({length:9},(_,i)=>({id:"q"+i,user:i%2===0,text:i?"原话 "+(i+1):"先聊海报开头。"}));
  const lin={...otherChat,title:"小林",projectName:"discussion-check-only",updatedAt:"2026-12-31T05:34:01Z"};
  const chen={...lin,title:"同事小陈",sessionId:"another"};
  const {$,win}=fixture(q=>q.action==="sessions"?{sessions:[sourceChat,lin,chen]}:q.action==="conversation"?{lines}:{topics:[]});
  win.openThoughtDialogue(sourceChat);await tick();
  const box=$("thDiscussLines"), names=$("thDiscussPeople");
  assert.equal(box.childElementCount,9);
  assert.match(box.firstChild.textContent,/我.*先聊海报开头/);
  assert.equal(box.scrollTop,0);
  assert.ok($("thDiscussFind").hidden&&$("thDiscussFilter").hidden);
  assert.equal(names.textContent,"小林同事小陈");
  assert.match(names.firstChild.title,/小林.*discussion-check-only.*2026/);
  assert.match($("thDiscussRange").textContent,/整段私聊和后续/);
  box.children[2].click();
  assert.doesNotMatch(box.textContent,/先聊海报开头|原话 2/);
  assert.match(box.textContent,/前 2 句不分享.*原话 3.*原话 9/);
  box.firstChild.click();
  assert.match(box.textContent,/先聊海报开头/);
  assert.match($("thDiscussRange").textContent,/从第 3 句/);
  $("thDiscussWhole").click();
  assert.match($("thDiscussRange").textContent,/整段私聊/);
});

test("长私聊就地找早期原话，点击同文中的原答后能核对问答，选人不重置，只按原消息编号发起",async()=>{
  const lines=Array.from({length:120},(_,i)=>({id:"q"+i,user:true,text:"原话 "+(i+1)}));
  lines[2]={id:"early",user:false,parentId:"q1",text:"配色保留。"};
  lines[6]={id:"late",user:false,parentId:"q5",text:"配色保留。"};
  const {$,win,calls}=fixture(q=>{
    if(q.action==="conversation")return {lines};
    if(q.action==="sessions")return {sessions:[otherChat]};
    return q.action==="list"?{topics:[]}:{topic:dialogueTopic()};
  });
  win.openThoughtDialogue(sourceChat);await tick();
  const box=$("thDiscussLines"), search=$("thDiscussFind");
  assert.ok(!search.hidden);
  assert.doesNotMatch(box.textContent,/配色保留/);
  choose($("thDiscussPeople").firstChild.firstChild);
  search.value="未出现的关键词";search.oninput();
  assert.match(box.textContent,/没找到/);
  search.value="配色";search.oninput();
  assert.equal(box.childElementCount,2);
  assert.match(box.textContent,/第 3 句.*配色保留.*第 7 句.*配色保留/);
  box.children[1].click();
  assert.equal(search.value,"");
  assert.match(box.textContent,/原话 6.*配色保留.*原话 8/);
  assert.match($("thDiscussRange").textContent,/第 7 句.*对应原问/);
  assert.ok($("thDiscussPeople").firstChild.firstChild.checked);
  $("thDiscussGo").click();await tick();
  assert.deepEqual(calls.map(q=>q.action),["list","conversation","sessions","discuss"]);
  assert.equal(calls.at(-1).messageId,"late");
});

test("同名同伴只显示必要区分，选中一位仍按正确会话邀请",async()=>{
  const a={...otherChat,title:"小林",projectName:"海报",hostId:"codex"};
  const b={...a,hostId:"antigravity",sessionId:"lin-2"};
  const c={...a,hostId:"dsh",sessionId:"lin-3",title:"小陈"};
  const {$,win,calls}=fixture(q=>{
    if(q.action==="conversation")return {lines:sourceLines};
    if(q.action==="sessions")return {sessions:[a,b,c]};
    return q.action==="list"?{topics:[]}:{topic:dialogueTopic()};
  });
  win.openThoughtDialogue(sourceChat);await tick();
  const names=$("thDiscussPeople");
  assert.equal(names.textContent,"小林Codex小林反重力小陈");
  assert.match(names.children[1].title,/小林.*反重力.*海报/);
  choose(names.children[1].firstChild);
  assert.match($("thDiscussWho").textContent,/小林.*反重力/);
  $("thDiscussGo").click();await tick();
  assert.equal(calls.at(-1).participants[0].sessionId,"lin-2");
});

test("查找三十一条命中选择末句，重新搜索再清空回到原起点。合入同名会话仍邀请最初选中的群成员",async()=>{
  const lines=Array.from({length:62},(_,i)=>({id:"line-"+i,user:i%2===0,text:i%2===0?"请核对":"配色不动",...(i%2===1?{parentId:"line-"+(i-1)}:{})}));
  const member={...secondMember,name:"小林"};
  const {$,win,calls}=fixture(q=>{
    if(q.action==="conversation")return {lines};
    if(q.action==="sessions")return {sessions:[{...otherChat,hostId:"codex",title:"小林"}]};
    return q.action==="list"?{topics:[]}:{topic:dialogueTopic()};
  });
  win.thoughtRoomRoster=()=>({roomId:"r",members:[member]});
  win.openThoughtDialogue(sourceChat);await tick();
  const box=$("thDiscussLines"), search=$("thDiscussFind"), people=$("thDiscussPeople");
  choose(people.firstChild.firstChild);
  $("thDiscussOthers").click();await tick();
  assert.equal(people.textContent,"小林反重力小林Codex");
  assert.ok(people.firstChild.firstChild.checked);
  assert.ok(!people.children[1].firstChild.checked);
  search.value="配色";search.oninput();
  findButton(box,"看后面的对话").click();
  assert.equal(box.childElementCount,31);
  box.children.at(-1).click();
  assert.equal(search.value,"");
  search.value="核对";search.oninput();search.value="";search.oninput();
  const line=box.children.at(-1);
  assert.equal(line.attributes["aria-pressed"],"true");
  assert.equal(line.scrolled,"center");
  assert.match($("thDiscussRange").textContent,/第 62 句.*原问/);
  $("thDiscussGo").click();await tick();
  assert.equal(calls.at(-1).messageId,"line-61");
  assert.deepEqual(calls.at(-1).participants,[{kind:"existing_session",hostId:member.hostId,participantId:member.participantId}]);
});

test("活帖标题可回到原题，首次受邀回复只署名一次，迟到提示仅随真实邀请出现",async()=>{
  const topic={...dialogueTopic("poster"),title:"海报最后修改",anonymous:false,
    seats:[{id:"lin",alias:"小林",kind:"existing_session",state:"answered"}],
    posts:[
      {seq:1,kind:"question",alias:"机主",text:"用蓝色吗？"},
      {seq:2,kind:"dialogue_input",alias:"机主",text:"先看看日期"},
      {seq:3,kind:"dialogue_answer",alias:"助手",text:"先看周一",parentSeq:2},
      {seq:4,kind:"post",alias:"小林",text:"改为周二",invitationThroughSeq:3,baseCutoffSeq:3},
      {seq:5,kind:"fact",alias:"机主",text:"周二也闭馆",isOwner:true},
      {seq:6,kind:"post",alias:"小林",text:"还是周二",invitationThroughSeq:4,baseCutoffSeq:4},
      {seq:7,kind:"post",alias:"机主",text:"换成周三",isOwner:true,baseCutoffSeq:3},
      {seq:8,kind:"post",alias:"同伴 124",text:"匿名建议",anonymous:true},
    ]};
  topic.dialogue.sources=[{...sourceChat,id:"source-a",label:"设计",live:true,following:true,lastQuestionSeq:2}];
  const {$,win,calls}=fixture(q=>{
    if(q.action==="dialogue_stop")topic.dialogue.sources[0].following=false;
    return {topic};
  });
  let changes=0;
  win.addEventListener("thought-sharing-change",()=>changes++);
  win.openThoughtTopic(topic.id);await tick();
  assert.equal($("thTitle").textContent,topic.title);
  assert.ok($("thJump").hidden);
  $("thPane").scrollTop=180;$("thTitle").click();
  assert.equal($("thPane").scrollTop,0);
  assert.equal($("thJump").textContent,"回到刚才");assert.ok(!$("thJump").hidden);
  $("thJump").click();assert.equal($("thPane").scrollTop,180);assert.ok($("thJump").hidden);
  const rows=$("thPosts").children;
  assert.deepEqual(rows.map(row=>row.className.includes("own")),[true,false,false,true,false,true,false]);
  assert.equal(rows[2].firstChild.firstChild.textContent,"小林加入");
  assert.equal(rows[4].firstChild.firstChild.textContent,"小林");
  assert.match(rows[4].textContent,/邀请时到第 4 楼/);
  assert.equal($("thPosts").textContent.match(/邀请时到第/g).length,1);
  assert.doesNotMatch($("thPosts").textContent,/私聊原问|私聊原答/);
  assert.equal($("thAskPeer").textContent,"问小林");
  assert.equal($("thSend").textContent,"只跟帖");
  assert.ok(!$("thExtras").hidden);$("thExtras").click();
  assert.equal($("thExtras").attributes["aria-expanded"],"true");
  $("thFact").checked=true;$("thText").onfocus();
  assert.equal($("thExtras").attributes["aria-expanded"],"false");
  assert.match($("thDialogueLinks").textContent,/后续问答会进入《海报最后修改》/);
  findButton($("thDialogueLinks"),"停止共享").click();await tick();
  assert.equal(changes,1);assert.ok($("thDialogueLinks").hidden);
  $("thText").value="补充日期";$("thSend").click();await tick();
  assert.equal(calls.at(-1).action,"post");
  assert.equal(calls.at(-1).fact,true);assert.equal(calls.at(-1).askSeats,undefined);
  assert.ok(!$("thAskPeer").hidden);
});

test("已有讨论直接露出原帖，点开再返回保留查找，发起讨论能接着写先前的草稿",async()=>{
  const {$,win}=fixture(q=>q.action==="list"?{topics:[base()]}:{topic:base()});
  $("thQuestion").value="尚未发出的想法";
  win.openThoughtList();await tick();
  assert.ok($("thHome").hidden && !$("thExisting").hidden && $("thFind").focused);
  $("thFind").value="茶杯";
  $("thTopics").firstChild.click();await tick();
  assert.ok($("thExisting").hidden);
  $("thBack").click();await tick();
  assert.ok($("thHome").hidden && !$("thNewTopic").hidden);
  assert.equal($("thFind").value,"茶杯");
  $("thNewTopic").click();
  assert.ok(!$("thHome").hidden && $("thNewTopic").hidden && $("thQuestion").focused);
  assert.equal($("thQuestion").value,"尚未发出的想法");
});

test("邀请是否送达与是否继续共享分别显示，重开可回原会话，匿名时不提供跳转",async()=>{
  const topic={...dialogueTopic("return"),anonymous:false};
  const source={...sourceChat,id:"source",live:true,following:true,label:"海报原稿"};
  topic.dialogue.sources=[source];
  const seat={id:"lin",alias:"小林",kind:"existing_session",state:"invited",invitation:"queued"};
  topic.seats=[seat];
  const {$,win,calls}=fixture(q=>{
    if(q.action==="dialogue_stop")source.following=false;
    if(q.action==="conversation")return {lines:[{user:true,text:"停后问答只在这里"}]};
    return {topic};
  });
  win.openThoughtTopic(topic.id);await tick();
  const receipt=()=>$("thAudience").firstChild.firstChild.textContent;
  assert.equal(receipt(),"小林 · 等待送达");
  assert.ok($("thShareEnded").hidden);
  seat.invitation="sent";$("thRefresh").click();await tick();
  assert.equal(receipt(),"小林 · 邀请已发出，等对方接收");
  seat.invitation="read";$("thRefresh").click();await tick();
  assert.equal(receipt(),"小林 · 原会话已收到");
  findButton($("thDialogueLinks"),"停止共享").click();await tick();
  assert.equal(calls.at(-1).sourceId,"source");
  $("thRefresh").click();await tick();
  assert.equal(receipt(),"小林 · 原会话已收到");
  assert.ok(!$("thShareEnded").hidden&&$("thDialogueLinks").hidden);
  assert.match($("thShareEnded").textContent,/已停止共享，后续私聊不进本帖/);
  $("thPane").scrollTop=215;
  assert.ok(!calls.some(c=>c.action==="conversation"));
  findButton($("thShareEnded"),"看原私聊").click();await tick();
  assert.equal(calls.at(-1).action,"conversation");
  assert.equal(calls.at(-1).source.sessionId,source.sessionId);
  assert.equal(calls.at(-1).source.hostId,source.hostId);
  assert.equal(calls.at(-1).source.workspaceDir,source.workspaceDir);
  assert.match($("thDialogueList").textContent,/停后问答只在这里/);
  assert.ok($("thDialogueActions").hidden && $("thDiscussBar").hidden);
  $("thDialogueBack").click();
  assert.equal($("thPane").scrollTop,215);
  assert.equal($("thDialogueList").textContent,"");
  assert.doesNotMatch($("thPosts").textContent,/停后问答只在这里/);
  topic.anonymous=true;
  $("thRefresh").click();await tick();
  assert.doesNotMatch($("thShareEnded").textContent,/看原私聊|海报原稿/);
});

test("匿名活帖不通过颜色、标题、来源或按钮露出本人和同伴实名，普通帖仍保留原操作",async()=>{
  const topic=dialogueTopic("hidden");
  topic.dialogue.sources=[{...sourceChat,live:true,following:true,label:"同伴 11"}];
  topic.seats=[{id:"lin",alias:"同伴 37",label:"真实姓名",kind:"existing_session",state:"answered"}];
  topic.posts=[topic.posts[0],{seq:2,alias:"同伴 17",kind:"dialogue_input",text:"问题"},
    {seq:3,alias:"同伴 37",kind:"post",text:"建议",invitationThroughSeq:2}];
  const {$,win}=fixture(q=>({topic:q.topicId===topic.id?topic:base()}));
  win.openThoughtTopic(topic.id);await tick();
  assert.ok($("thPosts").children.every(r=>!r.className.includes("own")));
  for(const id of ["thTitle","thDialogueLinks","thPosts","thAskPeer","thAudience"])
    assert.doesNotMatch($(id).textContent,/真实姓名|改图|only-this-chat|机主/);
  win.openThoughtTopic("tea");await tick();
  assert.ok($("thExtras").hidden&&$("thTitle").disabled);
  assert.equal($("thSend").textContent,"发表");assert.ok(!$("thJump").hidden);
});

test("搜索从最近命中翻到三处之前，能展开正确明细和楼中楼，原词不会当成网页标签执行",async()=>{
  const topic=dialogueTopic("find");
  topic.question="保留 <IMG> 这一句";
  topic.posts=[{seq:1,kind:"question",text:topic.question},
    {seq:2,text:"看这里",detail:"明细里有 <img>"},
    {seq:3,text:"<Img> 也在这里",detail:"同楼 <img>",parentSeq:2},
    {seq:4,text:"第四次 <img>"},{seq:5,text:"最后的 <img>"}];
  const {$,win,calls}=fixture(q=>q.action==="list"?{topics:[{id:topic.id,title:"图片",state:"open",
    match:{seq:5,excerpt:"最后的 <img>",matchCount:5,recentSeqs:[5,4,3]}}]}:{topic});
  $("thFind").value="<img>";win.openThoughtTopic("");await tick();
  assert.match($("thTopics").textContent,/5 处原话/);
  $("thTopics").firstChild.click();await tick();
  const posts=$("thPosts"), marks=node=>node.tag==="mark"?[node]:node.children.flatMap(marks);
  assert.equal($("thMatches").hidden,false);
  assert.match($("thMatchInfo").textContent,/第 5 楼.*5 \/ 5/);
  assert.ok($("thNext").disabled);
  assert.equal(marks(posts)[0].textContent,"<img>");
  $("thPrev").click();$("thPrev").click();
  assert.ok(posts.children[1].open);
  assert.equal(marks(posts).length,1);assert.equal(marks(posts)[0].textContent,"<Img>");
  $("thPrev").click();assert.ok(posts.firstChild.querySelector("details").open);
  $("thPrev").click();assert.ok($("thPrev").disabled);
  assert.equal(marks($("thIssue"))[0].textContent,"<IMG>");
  marks($("thIssue"))[0].onanimationend();
  assert.equal(marks($("thIssue")).length,0);assert.equal($("thIssue").firstChild.textContent,topic.question);
  $("thNext").click();assert.equal(marks(posts).length,1);
  $("thExitFind").click();assert.equal(marks(posts).length,0);
  assert.ok($("thMatches").hidden);
  assert.deepEqual(calls.map(q=>q.action),["list","read"]);
});

test("选择原答时起点贴着原句，同屏带上原问，改用整段后移除标记",async()=>{
  const {$,win}=fixture(q=>q.action==="conversation"?{lines:sourceLines}:q.action==="sessions"?{sessions:[otherChat]}:{topics:[]});
  win.openThoughtDialogue(sourceChat);await tick();
  const lines=$("thDiscussLines");
  lines.children[1].click();assert.match(lines.textContent,/第一张图怎么改.*从这句开始改图例/);
  assert.equal(lines.children[1].attributes["aria-pressed"],"true");
  $("thDiscussWhole").click();assert.doesNotMatch(lines.textContent,/从这句开始/);
});

test("新答到来时保留查到的原话、展开明细和位置，手动收起后也不重开",async()=>{
  const topic=dialogueTopic("live");
  topic.dialogue.sources=[{...sourceChat,id:"source",live:true,following:true,label:"原话"}];
  topic.posts[2].detail="一开始说的是原定周一";
  const {$,win}=fixture(q=>q.action==="list"?{topics:[{id:topic.id,title:topic.title,state:"open",
    match:{seq:3,excerpt:"原定周一",inDetail:true,matchCount:1,recentSeqs:[3]}}]}:{topic});
  $("thFind").value="周一";win.openThoughtTopic("");await tick();
  $("thTopics").firstChild.click();await tick();
  const branch=()=>$("thPosts").querySelector("details"), detail=()=>branch().children[1].querySelector("details");
  const mark=()=>detail().querySelector("div").querySelector("mark");
  assert.ok(branch().open&&detail().open);const first=mark();
  const pane=$("thPane");pane.clientHeight=120;pane.scrollTop=298;
  topic.posts.push({seq:5,alias:"同伴",text:"改成周一"});
  win.dispatchEvent({type:"thought-updated",detail:{topicId:topic.id}});await tick();
  assert.ok(branch().open&&detail().open);assert.equal(pane.scrollTop,298);
  first.onanimationend();assert.equal(mark().textContent,"周一");
  assert.equal($("thMatches").hidden,false);assert.match($("thMatchInfo").textContent,/第 3 楼.*1 \/ 2/);
  detail().open=false;$("thRefresh").click();await tick();
  assert.equal(detail().open,false);
  $("thNext").click();$("thPrev").click();assert.equal(detail().open,true);
  branch().open=false;branch().isConnected=true;branch().ontoggle();
  $("thRefresh").click();await tick();assert.equal(branch().open,false);
});

test("匿名与补充条件双选留在自己的草稿中，关闭后迟来的停止回执不覆盖另一帖",async()=>{
  const topic={...dialogueTopic("active"),anonymous:false}, other={...dialogueTopic("other"),anonymous:false};
  topic.dialogue.sources=[{...sourceChat,id:"source",live:true,following:true,label:"原话"}];
  other.dialogue.sources=[{...otherChat,id:"other-source",live:true,following:true,label:"另一条"}];
  let finish;
  const {$,win,calls}=fixture(q=>{
    if(q.action==="dialogue_stop")return new Promise(resolve=>{finish=resolve;});
    return {topic:q.topicId===topic.id?topic:other};
  });
  win.openThoughtTopic(topic.id);await tick();
  $("thExtras").click();$("thAnonymous").checked=true;$("thFact").checked=true;
  $("thText").value="原帖条件";$("thText").onfocus();
  $("thRefresh").click();await tick();
  assert.ok($("thAnonymous").checked&&$("thFact").checked);
  findButton($("thDialogueLinks"),"停止共享").click();await tick();
  $("thClose").click();win.openThoughtTopic(other.id);await tick();
  topic.dialogue.sources[0].following=false;finish({topic});await tick();
  assert.equal($("thText").value,"");
  assert.ok(!$("thAnonymous").checked&&!$("thFact").checked);
  assert.ok(findButton($("thDialogueLinks"),"停止共享"));
  assert.doesNotMatch($("thNotice").textContent,/已停止共享/);
  win.openThoughtTopic(topic.id);await tick();
  assert.equal($("thText").value,"原帖条件");
  assert.ok($("thAnonymous").checked&&$("thFact").checked);
  assert.equal($("thExtras").attributes["aria-expanded"],"false");
  assert.ok($("thDialogueLinks").hidden);
  $("thSend").click();await tick();
  assert.equal(calls.at(-1).topicId,topic.id);assert.equal(calls.at(-1).text,"原帖条件");
  assert.equal(calls.at(-1).anonymous,true);assert.equal(calls.at(-1).fact,true);
});

