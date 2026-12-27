import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  normalizeDualSpeedMessage,
  normalizeCatchupBrief,
} from "../core/harness-v2-contracts.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DUAL_SPEED_PATH = path.join(__dirname, "cockpit-client", "25-dual-speed-room.js");
const RIGHT_DRAWER_PATH = path.join(__dirname, "cockpit-client", "26-right-drawer-inspector.js");

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem(key) {
      return map.has(key) ? map.get(key) : null;
    },
    setItem(key, value) {
      map.set(key, String(value));
    },
    removeItem(key) {
      map.delete(key);
    },
    dump() {
      return Object.fromEntries(map.entries());
    },
  };
}

function loadClientModules(options = {}) {
  const storage = options.storage !== undefined ? options.storage : createMemoryStorage();
  const sandbox = {
    innerWidth: options.innerWidth ?? 1280,
    localStorage: storage,
    Date,
    Object,
    Array,
    Number,
    String,
    Boolean,
    Math,
    JSON,
    Set,
    Map,
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  const ctx = vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(DUAL_SPEED_PATH, "utf8"), ctx, { filename: DUAL_SPEED_PATH });
  vm.runInContext(fs.readFileSync(RIGHT_DRAWER_PATH, "utf8"), ctx, { filename: RIGHT_DRAWER_PATH });

  return {
    room: sandbox.ExoDualSpeedRoom,
    inspector: sandbox.ExoRightDrawerInspector,
    storage,
  };
}

/**
 * 剥离 HTML 标签，仅保留面向用户的可见文案，用于严格校验零英文工程黑话。
 */
function extractVisibleText(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const FORBIDDEN_JARGON_RE =
  /\b(daemon|socket|bridge|harness|pipeline|fallback|payload|token|rpc|api|dom|xss|json|uuid|threadid|refversionid|sessionid|localstorage|debug|todo|watchdog|heartbeat|webhook|endpoint|stack\s*trace)\b/i;

function makeSampleThreadMessages() {
  const list = [
    normalizeDualSpeedMessage({
      id: "m-human-1",
      role: "user",
      actor: "我",
      text: "请先把桌面版布局方案出个初稿",
      visibility: "main",
      liveState: "replied",
      createdAt: "10:00",
    }),
  ];

  for (let i = 1; i <= 12; i += 1) {
    list.push(
      normalizeDualSpeedMessage({
        id: `m-th-${i}`,
        role: "assistant",
        actor: i % 2 === 1 ? "Codex" : "反重力",
        text: `第 ${i} 条细节对齐`,
        threadId: "th-layout",
        visibility: "thread",
        refVersionId: i <= 6 ? "v1" : "v2",
        liveState: i === 12 ? "working" : "replied",
        createdAt: `10:${String(i).padStart(2, "0")}`,
      }),
    );
  }

  list.push(
    normalizeDualSpeedMessage({
      id: "m-v2",
      role: "assistant",
      actor: "Codex",
      text: "已整理出第二版布局草图，请确认",
      threadId: "th-layout",
      visibility: "thread", // 交付成果必须强制提浮到主时间线
      isDeliverable: true,
      refVersionId: "v2",
      liveState: "replied",
      createdAt: "10:15",
    }),
  );

  return list;
}

test("浏览器与 vm 双环境安全挂载且零全局污染", () => {
  const { room, inspector } = loadClientModules();
  assert.equal(typeof room.projectRoomItems, "function");
  assert.equal(typeof room.createVersionLockedReplyDraft, "function");
  assert.equal(typeof room.renderCatchupBannerHtml, "function");
  assert.equal(typeof room.renderDualSpeedFeedHtml, "function");
  assert.equal(typeof inspector.createRightInspectorState, "function");
  assert.equal(typeof inspector.resolveLayoutMode, "function");
  assert.equal(typeof inspector.openThreadInInspector, "function");
  assert.equal(typeof inspector.openVersionPreviewInInspector, "function");
  assert.equal(typeof inspector.closeInspector, "function");
  assert.equal(typeof inspector.renderInspectorHtml, "function");
});

test("双速度投影：默认折叠讨论串、保留 refVersionId 与原话索引，并支持单串与全展开", () => {
  const { room } = loadClientModules();
  const messages = makeSampleThreadMessages();

  // 默认折叠态
  const collapsed = room.projectRoomItems(messages, room.createDualSpeedRoomState());
  assert.equal(collapsed.totalMessages, 14);
  assert.equal(collapsed.mainCount, 2); // 人类发言 + v2 成果交付
  assert.equal(collapsed.threadGroupCount, 1);
  assert.equal(collapsed.collapsedMessageCount, 12);
  assert.equal(collapsed.items.length, 3);
  assert.equal(collapsed.items[0].kind, "message");
  assert.equal(collapsed.items[1].kind, "thread_group");
  assert.equal(collapsed.items[2].kind, "message");

  const group = collapsed.items[1];
  assert.equal(group.summaryText, "Codex、反重力讨论中 · 12 条");
  assert.equal(group.expanded, false);
  assert.equal(group.visibleMessages.length, 0);
  assert.equal(group.messages.length, 12);
  assert.equal(group.messages[0].sourceIndex, 1);
  assert.equal(group.messages[0].refVersionId, "v1");
  assert.equal(group.messages[11].sourceIndex, 12);
  assert.equal(group.messages[11].refVersionId, "v2");
  assert.deepEqual([...group.refVersionIds], ["v1", "v2"]);
  assert.equal(collapsed.indexById["m-v2"].sourceIndex, 13);
  assert.equal(collapsed.indexById["m-v2"].refVersionId, "v2");

  // 单串展开
  const singleExpanded = room.projectRoomItems(messages, {
    expandAll: false,
    expandedThreads: { "th-layout": true },
  });
  assert.equal(singleExpanded.collapsedMessageCount, 0);
  assert.equal(singleExpanded.items[1].expanded, true);
  assert.equal(singleExpanded.items[1].visibleMessages.length, 12);

  // 全展开开关 + HTML 输出校验
  const allExpanded = room.projectRoomItems(messages, { expandAll: true, expandedThreads: {} });
  assert.equal(allExpanded.collapsedMessageCount, 0);
  assert.equal(allExpanded.items[1].expanded, true);

  const collapsedHtml = room.renderDualSpeedFeedHtml(collapsed, { roomTitle: "桌面端群聊" });
  assert.match(collapsedHtml, /Codex、反重力讨论中 · 12 条/);
  assert.match(collapsedHtml, /aria-pressed="false"/);
  assert.doesNotMatch(collapsedHtml, /第 1 条细节对齐/);

  const expandedHtml = room.renderDualSpeedFeedHtml(allExpanded, { roomTitle: "桌面端群聊" });
  assert.match(expandedHtml, /aria-pressed="true"/);
  assert.match(expandedHtml, /第 1 条细节对齐/);
  assert.match(expandedHtml, /第 12 条细节对齐/);
});

test("v2 版本成果引用锁死在本地草稿，后续涌入 v4 绝不漂移", () => {
  const { room } = loadClientModules();
  const v2Msg = {
    id: "m-v2",
    actor: "Codex",
    text: "第二版侧栏布局方案，保留顶部极简切换",
    threadId: "th-layout",
    refVersionId: "v2",
    isDeliverable: true,
  };

  const draft = room.createVersionLockedReplyDraft(v2Msg, { action: "approve" });
  assert.equal(draft.locked, true);
  assert.equal(draft.refMessageId, "m-v2");
  assert.equal(draft.refVersionId, "v2");
  assert.match(draft.previewLabel, /v2/);
  assert.equal(Object.isFrozen(draft), true);

  // 即使群聊新出现了 v3/v4，按锁定草稿发出的拍板仍然严格指向 v2
  const outbound = room.buildVersionLockedSubmission(draft, "就按 v2 这一版落地");
  assert.equal(outbound.refMessageId, "m-v2");
  assert.equal(outbound.refVersionId, "v2");
  assert.equal(outbound.action, "approve");

  const html = room.renderDualSpeedFeedHtml([v2Msg], { replyDraft: draft });
  assert.match(html, /data-locked-ref-version="v2"/);
  assert.match(html, /data-locked-ref-msg="m-v2"/);
});

test("离开回来 3 句速览条：空内容返回空串零噪音，有内容附带精确跳转锚点", () => {
  const { room } = loadClientModules();
  assert.equal(room.renderCatchupBannerHtml(null), "");
  assert.equal(room.renderCatchupBannerHtml({ ok: true, bullets: [] }), "");
  assert.equal(room.renderCatchupBannerHtml({ ok: true, bullets: [{ text: "   " }] }), "");

  const brief = normalizeCatchupBrief({
    roomId: "room-desktop",
    bullets: [
      { kind: "decision", text: "已经定下先做窄窗覆盖抽屉", targetMessageId: "m-10" },
      { kind: "deliverable", text: "桌面版第二稿已经放进预览", targetVersionId: "v2", targetMessageId: "m-12" },
      { kind: "blocker", text: "还差你拍板快捷键方案", threadId: "th-keys" },
      { kind: "update", text: "超出三条的内容不应出现", targetMessageId: "m-99" },
    ],
  });

  const html = room.renderCatchupBannerHtml(brief);
  assert.match(html, /data-jump-msg="m-10"/);
  assert.match(html, /data-jump-version="v2"/);
  assert.match(html, /data-jump-thread="th-keys"/);
  assert.doesNotMatch(html, /超出三条的内容不应出现/);
});

function catchupSection(html) {
  return html.match(/<section class="exo-catchup-banner"[\s\S]*?<\/section>/)?.[0] || "";
}

test("速览从当前群主消息和折叠原话取署名，摘要、同名成员及收件人不能替换来源",()=>{
  const {room}=loadClientModules();
  const rows=[
    {id:"original",roomId:"group",actor:"江",fromId:"p-a",text:"我会在门口等大家。"},
    {id:"reply",roomId:"group",from:"林",fromId:"p-b",text:"六点半前闭馆。",
      visibility:"thread",threadId:"thread-1",refVersionId:"v2",targets:[{name:"收件人",id:"p-c"}]},
    {id:"other",roomId:"group",actor:"林",fromId:"p-c",text:"不在这里等。",
      visibility:"thread",threadId:"thread-1",refVersionId:"v2"},
    {id:"file",roomId:"group",actor:'云<图> & "稿"',text:"路线图已上传。",attachments:[{versionId:"v3"}]},
  ];
  const brief={roomId:"group",actor:"伪造",bullets:[
    {text:"有人接应",kind:"decision",targetMessageId:"original",actor:"伪造"},
    {text:"闭馆提醒",kind:"blocker",targetMessageId:"reply",targetVersionId:"v2",threadId:"thread-1",from:"伪造"},
    {text:"路线更新",kind:"deliverable",targetMessageId:"file",targetVersionId:"v3",speaker:"伪造"}
  ]};
  for(const input of [rows,room.projectRoomItems(rows),room.projectRoomItems(rows,{expandAll:true})]) {
    const html=catchupSection(room.renderDualSpeedFeedHtml(input,{roomId:"group",catchupBrief:brief}));
    assert.deepEqual([...html.matchAll(/class="exo-catchup-actor"[^>]*>(.*?)<\/bdi>/g)].map(m=>m[1]),
      ["江","林","云&lt;图&gt; &amp; &quot;稿&quot;"]);
    assert.deepEqual([...html.matchAll(/class="exo-catchup-text">(.*?)<\/span>/g)].map(m=>m[1]),
      brief.bullets.map(b=>b.text));
    assert.match(html,/data-jump-msg="reply" data-jump-version="v2" data-jump-thread="thread-1"/);
    assert.doesNotMatch(extractVisibleText(html),/伪造|收件人|p-[abc]|thread-1|v2|v3|门口|六点半|这里等/);
  }
  assert.doesNotMatch(room.renderCatchupBannerHtml(brief),/exo-catchup-actor|伪造/);
});

test("速览不署名时仍保留本群摘要，缺少授权、重号、缺原文、伪造锚点或内部编号均不得猜测",()=>{
  const {room}=loadClientModules();
  const msg={id:"m",roomId:"r",actor:"江",threadId:"t",refVersionId:"v2",text:"这是原文。"};
  const bullet={text:"变更提醒",actor:"伪造",targetMessageId:"m",threadId:"t",targetVersionId:"v2"};
  const banner=({source={},extra=[],opts={},brief={},anchor={}}={})=>catchupSection(room.renderDualSpeedFeedHtml(
    [{...msg,...source},...extra],{roomId:"r",...opts,catchupBrief:{roomId:"r",...brief,bullets:[{...bullet,...anchor}]}}));
  assert.match(banner(),/exo-catchup-actor/);
  assert.equal(banner({brief:{roomId:"foreign"}}),"");
  for (const input of [
    {opts:{roomId:undefined}}, {opts:{allowed:false}}, {brief:{roomId:""}}, {brief:{member:false}},
    {anchor:{targetMessageId:""}}, {anchor:{targetMessageId:"x"}}, {anchor:{roomId:"other"}},
    {anchor:{targetVersionId:"v1"}}, {anchor:{threadId:"other"}}, {anchor:{threadId:42}},
    {extra:[msg]}, {extra:[{...msg,actor:"另一个人",refVersionId:"v1",visibility:"thread"}]},
    {source:{id:""},anchor:{targetMessageId:"msg-0"}},
    {source:{id:"m".repeat(128)},anchor:{targetMessageId:"m".repeat(129)}},
    ...[{roomId:""},{roomId:"other"},{actor:""},{text:"\t"},{refVersionId:""},{versionId:"v1"},
      {missingText:true},{allowed:false},{authorized:false},{hidden:true},{visible:false},{deleted:true},
      {redacted:true},{removed:true},{visibility:"hidden"},{actor:"未署名成员"},
      {actor:"s-private",sessionId:"s-private"},{actor:"p-1234567890abcdef123456"},
      {actor:"12345678-0000-0000-0000-123456789abc"}].map(source=>({source})),
  ]) {
    const html=banner(input);
    assert.match(html,/变更提醒/,JSON.stringify(input));
    assert.doesNotMatch(html,/exo-catchup-actor|伪造|另一个人/,JSON.stringify(input));
  }
  const hint=banner({source:{actor:"文案 · 01234567…89ab"}});
  assert.match(hint,/文案/);
  assert.doesNotMatch(hint,/01234567|89ab/);
});

test("速览署名仅随当前快照增删与更新，切群同号不继承上一群的署名或速览",()=>{
  const {room}=loadClientModules();
  const container={innerHTML:""};
  const ctrl=room.mountDualSpeedRoom(container);
  const row={id:"event",roomId:"group",actor:"林",text:"原话",refVersionId:"v2"};
  const opts={roomId:"group",catchupBrief:{roomId:"group",bullets:[{text:"提醒",targetMessageId:"event",targetVersionId:"v2"}]}};
  const banner=()=>catchupSection(container.innerHTML);
  ctrl.render([],null,opts);
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  ctrl.append(row);
  assert.match(banner(),/>林</);
  ctrl.append({...row,actor:"江"});
  assert.match(banner(),/>江</);
  ctrl.append({...row,refVersionId:"v3"});
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  ctrl.render([row,row]);
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  assert.equal(ctrl.select("event","v2"),false);
  ctrl.render([row]);
  assert.match(banner(),/>林</);
  ctrl.render([]);
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  ctrl.render([{...row,roomId:"private",actor:"另一群"}]);
  assert.equal(banner(),"");
  ctrl.render([{...row,roomId:"private",actor:"另一群"}],null,{...opts,roomId:"private"});
  assert.equal(banner(),"");
  ctrl.render([row],null,opts);
  assert.match(banner(),/>林</);
  ctrl.render({ok:false,roomId:"group",flatAll:[row]},null,opts);
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  ctrl.render({ok:true,roomId:"elsewhere",flatAll:[row]},null,opts);
  assert.doesNotMatch(banner(),/exo-catchup-actor/);
  ctrl.render({ok:true,roomId:"group",flatAll:[row]},null,opts);
  assert.match(banner(),/>林</);
  ctrl.unmount();
});

test("同批增量重号不替冲突消息署名，保留其他原话，分次更新及完整快照可恢复",()=>{
  const {room}=loadClientModules();
  const container={innerHTML:""};
  const ctrl=room.mountDualSpeedRoom(container);
  const row={id:"event",roomId:"group",actor:"林",text:"第一条原话"};
  const other={...row,id:"notice",actor:"何",text:"另一条原话"};
  const opts={roomId:"group",catchupBrief:{roomId:"group",bullets:[
    {text:"时间变更",targetMessageId:"event"},{text:"到达地点",targetMessageId:"notice"}]}};
  const actors=()=>[...catchupSection(container.innerHTML).matchAll(/class="exo-catchup-actor"[^>]*>(.*?)<\/bdi>/g)].map(m=>m[1]);
  ctrl.render([],null,opts);
  ctrl.append([row,other,{...row,actor:"江",text:"同号另一份"}]);
  assert.deepEqual(actors(),["何"]);
  assert.match(container.innerHTML,/同号另一份/);
  assert.match(container.innerHTML,/另一条原话/);
  ctrl.append({...other,actor:"何老师"});
  assert.deepEqual(actors(),["何老师"]);
  ctrl.append(row);
  assert.deepEqual(actors(),["林","何老师"]);
  ctrl.append({...row,actor:"陶"});
  assert.deepEqual(actors(),["陶","何老师"]);
  ctrl.append([row,row]);
  assert.deepEqual(actors(),["何老师"]);
  ctrl.render([row,other]);
  assert.deepEqual(actors(),["林","何"]);
  ctrl.unmount();
});

test("重号对所有引用方式都待核对，合并时被覆盖的旧讨论和旧版本也不能借道跳转",()=>{
  const {room}=loadClientModules();
  const prior={id:"move",roomId:"group",actor:"琪琪",text:"去北门",threadId:"before",refVersionId:"old",kind:"decision"};
  const next={...prior,actor:"周老师",text:"地点未定",threadId:"after",refVersionId:"new"};
  const other={...prior,id:"train",actor:"小唐",text:"九点前到",kind:"update"};
  const opts={roomId:"group",catchupBrief:{roomId:"group",bullets:[
    {kind:"decision",text:"改到北门",targetMessageId:"move"},
    {kind:"decision",text:"之前的讨论",threadId:"before"},
    {kind:"decision",text:"新版结论",targetVersionId:"new"}]}};
  for(const batch of [false,true]) {
    const container={innerHTML:""}, selected=[];
    const ctrl=room.mountDualSpeedRoom(container,{onSelectMessage:m=>selected.push(m.id)});
    ctrl.render([prior,other],null,opts);
    assert.equal(ctrl.select("move","old","before"),true);
    const conflict=[other,prior,next];
    if(batch) ctrl.append(conflict);
    else ctrl.render(conflict);
    const banner=catchupSection(container.innerHTML);
    assert.equal((banner.match(/待核对/g)||[]).length,3);
    assert.doesNotMatch(banner,/已拍板|直达|exo-catchup-actor/);
    assert.equal(ctrl.getState().activeMessageId,"");
    assert.equal(ctrl.getState().highlightedVersionId,"");
    assert.doesNotMatch(container.innerHTML,/is-highlighted|已拍板/);
    for(const args of [["move"],["move","new","after"],["","new"],["","","after"],["","old"],["","","before"],["","old","before"]])
      assert.equal(ctrl.select(...args),false,JSON.stringify({batch,args}));
    assert.deepEqual(selected,["move"]);
    assert.equal(ctrl.select("train","old","before"),true);
    ctrl.append({...other,text:"九点前到车站"});
    assert.equal(ctrl.getState().activeMessageId,"train");
    assert.equal(ctrl.select("move"),false);
    assert.equal(ctrl.getState().activeMessageId,"train");
    ctrl.append(prior);
    assert.equal(ctrl.select("move","old","before"),true);
    assert.match(catchupSection(container.innerHTML),/琪琪/);
    assert.doesNotMatch(catchupSection(container.innerHTML),/待核对/);
    ctrl.unmount();
  }
});

test("显式群与原话编号对应的版本未载入时待核对，旧式无定位摘要照常显示",()=>{
  const {room}=loadClientModules();
  const item={kind:"decision",targetMessageId:"event",targetVersionId:"v1",threadId:"trip",text:"改到北门"};
  const opts={roomId:"group",catchupBrief:{roomId:"group",bullets:[item]}};
  const prior={id:"event",roomId:"group",actor:"林",text:"改到北门",refVersionId:"v1",threadId:"trip"};
  for(const rows of [[],[{...prior,refVersionId:"v2"}],[{...prior,threadId:"other"}],[{...prior,hidden:true}]]) {
    const banner=catchupSection(room.renderDualSpeedFeedHtml(rows,opts));
    assert.match(banner,/待核对/);
    assert.doesNotMatch(banner,/已拍板|直达|exo-catchup-actor/);
    assert.match(banner,/data-jump-msg="event" data-jump-version="v1" data-jump-thread="trip"/);
  }
  const old={roomId:"group",bullets:[{kind:"decision",text:"无定位的旧摘要"}]};
  assert.match(catchupSection(room.renderDualSpeedFeedHtml([],{roomId:"group",catchupBrief:old})),/已拍板/);
  assert.match(room.renderCatchupBannerHtml(opts.catchupBrief),/已拍板/);
  assert.match(catchupSection(room.renderDualSpeedFeedHtml([prior],opts)),/已拍板/);
});

test("右侧抽屉宽窄屏自适应：>=980px 走 split_side，<980px 走 overlay_sheet 且本端记忆不跨端同步", () => {
  const { inspector, storage } = loadClientModules({ innerWidth: 1280 });
  assert.equal(inspector.resolveLayoutMode(1440), "split_side");
  assert.equal(inspector.resolveLayoutMode(980), "split_side");
  assert.equal(inspector.resolveLayoutMode(979), "overlay_sheet");
  assert.equal(inspector.resolveLayoutMode(540), "overlay_sheet");
  assert.equal(inspector.resolveLayoutMode(null), "overlay_sheet");

  let st = inspector.createRightInspectorState({ viewportWidth: 1280, storage });
  assert.equal(st.open, false);
  assert.equal(st.layoutMode, "split_side");
  assert.equal(st.syncScope, "local_only");
  assert.equal(inspector.renderInspectorHtml(st), "");

  // 调整宽度写入本端 storage，新会话初始化可恢复本端宽度
  st = inspector.setInspectorPinnedWidth(st, 520, { storage });
  assert.equal(st.pinnedWidthPx, 520);
  const restored = inspector.createRightInspectorState({ viewportWidth: 1280, storage });
  assert.equal(restored.pinnedWidthPx, 520);

  // 打开讨论串（宽屏并排）
  const messages = makeSampleThreadMessages();
  st = inspector.openThreadInInspector(st, "th-layout", messages, {
    returnFocusMessageId: "m-v2",
  });
  assert.equal(st.open, true);
  assert.equal(st.mode, "thread");
  assert.equal(st.items.length, 13);
  const wideHtml = inspector.renderInspectorHtml(st, { viewportWidth: 1280 });
  assert.match(wideHtml, /data-layout-mode="split_side"/);
  assert.match(wideHtml, /width:520px/);
  assert.match(wideHtml, /data-return-msg="m-v2"/);

  // 切到窄窗反重力侧栏并查看版本对比（覆盖抽屉）
  st = inspector.openVersionPreviewInInspector(st, "v2", "v1", {
    viewportWidth: 680,
    summary: "第二版去掉了多余页签",
    compareSummary: "第一版保留了三栏导航",
    returnFocusMessageId: "m-v2",
  });
  assert.equal(st.mode, "preview");
  assert.equal(st.refVersionId, "v2");
  assert.equal(st.compareVersionId, "v1");
  const narrowHtml = inspector.renderInspectorHtml(st);
  assert.match(narrowHtml, /data-layout-mode="overlay_sheet"/);
  assert.match(narrowHtml, /aria-modal="true"/);
  assert.match(narrowHtml, /锁定版本 v2/);
  assert.match(narrowHtml, /对照版本 v1/);

  // 收起后返回空串，保留宽度与主聊天回位锚点
  st = inspector.closeInspector(st);
  assert.equal(st.open, false);
  assert.equal(st.mode, null);
  assert.equal(st.pinnedWidthPx, 520);
  assert.equal(st.returnFocusMessageId, "m-v2");
  assert.equal(inspector.renderInspectorHtml(st), "");

  // localStorage 异常（如受限沙箱抛错）时安全降级不崩溃
  const brokenStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("denied");
    },
  };
  const safeState = inspector.createRightInspectorState({ storage: brokenStorage, viewportWidth: 900 });
  assert.equal(safeState.pinnedWidthPx, inspector.DEFAULT_WIDTH_PX);
  assert.equal(safeState.layoutMode, "overlay_sheet");
});

test("HTML XSS 转义防注入覆盖所有用户输入与渲染出口", () => {
  const { room, inspector } = loadClientModules();
  const evil = '<script>alert("xss")</script><img src=x onerror=alert(1)>';
  const evilAttr = '" onmouseover="alert(2)';

  const msg = {
    id: `m-${evilAttr}`,
    role: "assistant",
    actor: evil,
    text: `正常文字 ${evil}`,
    threadId: `th-${evilAttr}`,
    refVersionId: `v2-${evilAttr}`,
    visibility: "main",
    isDeliverable: true,
    createdAt: evil,
  };

  const draft = room.createVersionLockedReplyDraft(msg);
  const catchup = {
    ok: true,
    bullets: [{ kind: "decision", text: evil, targetMessageId: evilAttr, targetVersionId: evilAttr }],
  };

  const feedHtml = room.renderDualSpeedFeedHtml([msg], {
    roomTitle: evil,
    catchupBrief: catchup,
    replyDraft: draft,
  });

  let inspState = inspector.createRightInspectorState({ viewportWidth: 1200 });
  inspState = inspector.openVersionPreviewInInspector(inspState, `v2-${evilAttr}`, `v1-${evilAttr}`, {
    title: evil,
    summary: evil,
    compareSummary: evil,
  });
  const inspHtml = inspector.renderInspectorHtml(inspState);

  for (const html of [feedHtml, inspHtml]) {
    assert.doesNotMatch(html, /<script/i);
    assert.doesNotMatch(html, /<img\s+src=x/i);
    assert.doesNotMatch(html, /onmouseover="alert/i);
    assert.match(html, /&lt;script&gt;/);
  }
});

test("零禁用黑话校验：所有面向用户的可见文本不含英文工程调试词", () => {
  const { room, inspector } = loadClientModules();
  const messages = makeSampleThreadMessages();
  const projected = room.projectRoomItems(messages, { expandAll: true, expandedThreads: {} });
  const draft = room.createVersionLockedReplyDraft(messages[messages.length - 1], { action: "reply" });
  const brief = normalizeCatchupBrief({
    roomId: "r-1",
    bullets: [
      { kind: "decision", text: "确认主聊天默认折叠长讨论", targetMessageId: "m-human-1" },
      { kind: "deliverable", text: "已给出第二版布局预览", targetVersionId: "v2" },
    ],
  });

  const feedHtml = room.renderDualSpeedFeedHtml(projected, {
    roomTitle: "项目群聊",
    catchupBrief: brief,
    replyDraft: draft,
  });

  let st = inspector.createRightInspectorState({ viewportWidth: 1280 });
  const threadHtml = inspector.renderInspectorHtml(inspector.openThreadInInspector(st, "th-layout", messages));
  const previewHtml = inspector.renderInspectorHtml(
    inspector.openVersionPreviewInInspector(st, "v2", "v1", {
      summary: "新版界面更清爽",
      compareSummary: "旧版按钮较多",
    }),
  );
  const evidenceHtml = inspector.renderInspectorHtml(
    inspector.openEvidenceInInspector(st, "ev-1", [{ label: "核对记录", detail: "已逐项检查样式与换行" }]),
  );

  for (const html of [feedHtml, threadHtml, previewHtml, evidenceHtml]) {
    const visible = extractVisibleText(html);
    assert.ok(visible.length > 0);
    assert.equal(
      FORBIDDEN_JARGON_RE.test(visible),
      false,
      `发现禁用工程黑话，可见文案为: ${visible}`,
    );
  }
});


// Optional browser driver for real-DOM runs. CI can require this leg with EXO_REQUIRE_BROWSER=1.
function browserEngine() {
  const require = createRequire(import.meta.url);
  for (const name of [process.env.EXO_PLAYWRIGHT, "playwright", "playwright-core"]) {
    if (!name) continue;
    try {
      const engine = require(name).chromium;
      if (engine && fs.existsSync(engine.executablePath())) return engine;
    } catch (error) {
      if (name === process.env.EXO_PLAYWRIGHT) throw error;
    }
  }
  return null;
}
const chromium = browserEngine();

function fixture() {
  const rows = [
    {id:"a",role:"user",actor:"我",text:"周六去哪儿？"},
    {id:"t1",threadId:"train",actor:"林",visibility:"thread",text:"比较两条路线",refVersionId:"v2"},
    {id:"t2",threadId:"train",actor:"江",visibility:"thread",text:"博物馆先开门"},
    {id:"old",actor:"林",isDeliverable:true,text:"先看展",refVersionId:"v2",attachments:[{title:"路线.pdf"}]},
    {id:"t3",threadId:"train",actor:"林",visibility:"thread",text:"返程 18:40"},
    {id:"risk",actor:"江",isBlocker:true,text:"返回时间待确认",evidence:[{label:"车次",detail:"18:40 发车"}],
      inlineApprovalRequest:{approvalId:"A",summary:"允许读取车票？",commandPreview:"<read> & check"},
      contextualActionCards:[{label:"查看车次",id:"card1"}]},
  ];
  return rows.map(m=>({...m,roomId:"group"}));
}

test("离开本群保留各自的引用，拒绝混合快照与跨群增量",()=>{
  const {room}=loadClientModules();
  const c=room.mountDualSpeedRoom({innerHTML:""});
  const selected=room.createVersionLockedReplyDraft(fixture()[3],{action:"approve"});
  c.render(fixture(),{replyDraft:selected});
  c.render([{id:"b",roomId:"private",text:"另一段对话"}]);
  assert.equal(c.submission("同意").refVersionId,"");
  assert.throws(()=>c.append(fixture()[0]),/当前群/);
  assert.throws(()=>c.render([...fixture(),{id:"x",roomId:"private"}]),/不同的群/);
  c.render(fixture());
  assert.equal(c.submission("采用").refVersionId,"v2");
  c.append({id:"old",roomId:"group",refVersionId:"v4",text:"新版"});
  assert.equal(c.submission("还用第二版").refVersionId,"v2");
  c.unmount();
});

test("不同版本并存时未选择引用的讨论绝不暗绑末版",()=>{
  const {inspector}=loadClientModules();
  const rows=[...fixture(),{id:"x",threadId:"train",refVersionId:"v4"}];
  const state=inspector.openThreadInInspector(inspector.createRightInspectorState(),"train",rows);
  assert.equal(state.refVersionId,"");
  assert.equal(state.items.length,4);
});

test("真实浏览器下使用双速度群聊和按需详情栏", async t=>{
  if (!chromium) {
    if (process.env.EXO_REQUIRE_BROWSER==="1") assert.fail("需要本地 Chromium 与 Playwright。");
    return t.skip("未提供浏览器驱动，请设置 EXO_PLAYWRIGHT 后复验。");
  }
  const browser = await chromium.launch({headless:true});
  t.after(()=>browser.close());
  const action = name => '[data-action="'+name+'"]';
  const stream = '[data-role="dual-speed-stream"]';
  async function visit(st,{width=1260,history=0}={}) {
    const page=await browser.newPage({viewport:{width,height:780}});
    const errors=[];
    page.on("pageerror",error=>errors.push(error.message));
    st.after(async()=>{await page.close(); assert.deepEqual(errors,[]);});
    page.setDefaultTimeout(4000);
    await page.route("**/*",route=>route.abort());
    await page.setContent('<!doctype html><html lang="zh"><meta charset="utf-8"><style>body{margin:0;display:flex;height:100vh;font:15px sans-serif}main{display:flex;flex:1;min-width:0;flex-direction:column}#room{flex:1;min-height:0}#draft{height:56px}#side{height:100vh}</style><main><div id="room"></div><textarea id="draft"></textarea></main><div id="side"></div></html>');
    await page.addScriptTag({path:DUAL_SPEED_PATH});
    await page.addScriptTag({path:RIGHT_DRAWER_PATH});
    await page.evaluate(({rows,history})=>{
      const memory=new Map();
      window.calls=[];
      window.data=rows;
      window.store={getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
      window.room=ExoDualSpeedRoom.mountDualSpeedRoom(document.getElementById("room"),{
        storage:store,inspectorContainer:document.getElementById("side"),composer:document.getElementById("draft"),
        onThreadReply:async request=>{
          calls.push(["thread",request]);
          if (window.fail) throw new Error("offline");
          const result={ok:true,message:{...request,id:"mine"+calls.length,role:"user",actor:"我"}};
          if (window.waitForHost) await new Promise(resolve=>window.confirmSend=resolve);
          return result;
        },
        onVersionDraft:d=>calls.push(["draft",d]),onMissingTarget:d=>calls.push(["missing",d]),
        onAttachment:a=>calls.push(["attachment",a.title]),onContextualAction:a=>calls.push(["card",a.id]),
        onApproval:async p=>{calls.push(["approval",p]); return await new Promise(resolve=>window.confirmApproval=resolve);}
      });
      const older=Array.from({length:history},(_,i)=>({id:"history"+i,roomId:"group",text:"记录 "+i}));
      room.render([...older,...rows],null,{roomTitle:"看展群",catchupBrief:{bullets:[
        {kind:"update",text:"路线讨论",targetMessageId:"t1",targetVersionId:"v2",threadId:"train"},
        {kind:"decision",text:"未载入的消息",targetMessageId:"missing",targetVersionId:"v2"}]}});
    },{rows:fixture(),history});
    return page;
  }

  await t.test("每条讨论都能展开收回，速览精确跳转，旧版引用不被新到的版本替换",async st=>{
    const p=await visit(st);
    const toggle=action("toggle-thread");
    assert.equal(await p.locator(".exo-thread-msg").count(),0);
    await p.locator(toggle).first().click();
    assert.equal(await p.locator(".exo-thread-msg").count(),3);
    await p.locator(toggle).last().click();
    await p.click(action("toggle-expand-all"));
    assert.equal(await p.locator(".exo-thread-msg").count(),3);
    await p.click(action("toggle-expand-all"));
    await p.locator(action("catchup-jump")).first().click();
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t1");
    await p.locator(action("catchup-jump")).last().click();
    assert.match(await p.locator(".exo-room-feedback").textContent(),/原消息/);
    await p.click(action("dismiss-catchup"));
    await p.click('[data-msg-id="old"] '+action("approve-version"));
    await p.fill("#draft","就用这版");
    const outgoing=await p.evaluate(()=>{
      room.append({id:"now",text:"已到第四版",refVersionId:"v4",isDeliverable:true});
      return room.submission(document.getElementById("draft").value);
    });
    assert.equal(outgoing.refVersionId,"v2");
    assert.equal(outgoing.refMessageId,"old");
    assert.equal(outgoing.action,"approve");
    assert.equal(await p.locator(".exo-catchup-banner").count(),0);
    assert.equal(await p.locator(".exo-locked-draft-bar").getAttribute("data-locked-ref-version"),"v2");
    await p.click(action("clear-locked-draft"));
    assert.equal(await p.evaluate(()=>room.submission("再议").refVersionId),"");
  });

  await t.test("速览宽窄屏同名按原话跳转，滚动后署名更新和重排均保留键盘目标",async st=>{
    const p=await visit(st);
    await p.evaluate(()=>{
      window.testRows=data.map(m=>m.id==="t2" ? {...m,actor:"林",sessionId:"private-second"} :
        m.id==="t1" ? {...m,sessionId:"private-first"} :
        m.id==="risk" ? {...m,actor:'<img src=x onerror="alert(1)">'+"很长的名字".repeat(6)} : m);
      window.testBrief={roomId:"group",bullets:[
        {kind:"blocker",text:"车次有变，".repeat(14),targetMessageId:"risk"},
        {kind:"deliverable",text:"第一项安排，".repeat(12),targetMessageId:"t1",threadId:"train",targetVersionId:"v2"},
        {kind:"update",text:"第二项安排，".repeat(12),targetMessageId:"t2",threadId:"train",actor:"伪造"}
      ]};
      room.render(testRows,null,{roomId:"group",catchupBrief:testBrief});
    });
    const jumps=p.locator(action("catchup-jump")), banner=p.locator(".exo-catchup-banner");
    const second=p.locator('[data-jump-msg="t2"]');
    assert.deepEqual(await jumps.locator(".exo-catchup-tag").allInnerTexts(),["待处理","新成果","新进展"]);
    assert.deepEqual(await jumps.locator(".exo-catchup-text").allInnerTexts(),
      await p.evaluate(()=>testBrief.bullets.map(b=>b.text)));
    assert.deepEqual((await jumps.locator(".exo-catchup-actor").allInnerTexts()).slice(1),["林","林"]);
    assert.equal(await banner.locator("img").count(),0);
    assert.doesNotMatch(await banner.innerText(),/private-|train|伪造/);
    assert.equal(await p.getByRole("button",{name:/新进展.*林.*第二项安排/}).count(),1);
    for(const width of [1260,375,320]) {
      await p.setViewportSize({width,height:720});
      assert.ok(await banner.evaluate(b=>b.scrollWidth<=b.clientWidth &&
        [...b.querySelectorAll("button")].every(el=>el.scrollWidth<=el.clientWidth+1)));
      const starts=await banner.locator(".exo-catchup-actor").evaluateAll(nodes=>nodes.map(n=>n.getBoundingClientRect().left));
      assert.ok(Math.max(...starts)-Math.min(...starts)<1);
    }
    const point=await p.evaluate(()=>{
      room.append({...testRows.find(m=>m.id==="risk"),actor:""});
      const b=document.querySelector(".exo-catchup-banner"), row=b.querySelector('[data-jump-msg="t1"]');
      b.scrollTop=row.getBoundingClientRect().top-b.getBoundingClientRect().top-10;
      const r=row.getBoundingClientRect();
      return [r.left+60,r.top+4];
    });
    await p.mouse.move(...point);
    await p.evaluate(()=>room.append(testRows.find(m=>m.id==="risk")));
    await p.mouse.click(...point);
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t1");
    await p.locator(action("dismiss-catchup")).focus();
    for(let i=0;i<3;i++) await p.keyboard.press("Tab");
    const focused=()=>p.evaluate(()=>document.activeElement.dataset.jumpMsg);
    assert.equal(await focused(),"t2");
    assert.ok(await banner.evaluate(b=>b.scrollTop>0));
    const top=await second.evaluate(b=>b.getBoundingClientRect().top);
    await p.evaluate(()=>{
      const i=testRows.findIndex(m=>m.id==="t2");
      testRows[i]={...testRows[i],actor:"林老师"};
      room.append(testRows[i]);
    });
    assert.equal(await focused(),"t2");
    assert.equal(await second.locator(".exo-catchup-actor").innerText(),"林老师");
    assert.ok(Math.abs(await second.evaluate(b=>b.getBoundingClientRect().top)-top)<2);
    await p.evaluate(()=>room.render(testRows,null,{catchupBrief:{...testBrief,
      bullets:[testBrief.bullets[0],testBrief.bullets[2],testBrief.bullets[1]]}}));
    assert.equal(await focused(),"t2");
    await p.keyboard.press("Enter");
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t2");
    assert.equal(await p.locator("#room .exo-thread-msg.is-highlighted .exo-thread-msg-body").innerText(),"博物馆先开门");
    await p.locator('[data-jump-msg="t1"] .exo-catchup-actor').click();
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t1");
    await p.click(action("dismiss-catchup"));
    assert.equal(await banner.count(),0);
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t1");
  });

  await t.test("重号原话无法跳转，刷新去重后点署名只回到保留项，移除后不留残影",async st=>{
    const p=await visit(st);
    await p.evaluate(()=>{
      window.source={roomId:"group",id:"shared",text:"保留项",actor:"江",refVersionId:"v1"};
      room.render([{...source,text:"不应残留",actor:"徐"},source],null,{roomId:"group",
        catchupBrief:{roomId:"group",bullets:[{kind:"decision",text:"会场变更",targetMessageId:"shared",targetVersionId:"v1"}]}});
    });
    const actor=p.locator(".exo-catchup-actor");
    assert.equal(await actor.count(),0);
    await p.click(action("catchup-jump"));
    assert.match(await p.locator(".exo-room-feedback").innerText(),/原消息/);
    await p.evaluate(()=>room.render([source]));
    assert.equal(await actor.innerText(),"江");
    await actor.click();
    assert.equal(await p.locator('[data-msg-id="shared"]').count(),1);
    assert.match(await p.evaluate(()=>document.activeElement.innerText),/保留项/);
    await p.evaluate(()=>room.append([source,{...source,actor:"另一位"}]));
    assert.equal(await actor.count(),0);
    await p.evaluate(()=>room.append(source));
    assert.equal(await actor.innerText(),"江");
    await actor.click();
    assert.equal(await p.locator('#room [data-msg-id="shared"].is-highlighted').count(),1);
    await p.evaluate(()=>room.append({...source,refVersionId:"v2"}));
    assert.equal(await p.locator(".exo-catchup-tag").innerText(),"待核对");
    assert.equal(await p.locator("#room .is-highlighted").count(),0);
    await p.click(action("catchup-jump"));
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),undefined);
    assert.deepEqual(await p.evaluate(()=>calls.at(-1)),["missing",{roomId:"group",refMessageId:"shared",refVersionId:"v1",threadId:undefined}]);
    await p.evaluate(()=>room.render([]));
    assert.equal(await actor.count(),0);
    assert.equal(await p.locator(".exo-catchup-tag").innerText(),"待核对");
    assert.equal(await p.locator('[data-msg-id="shared"]').count(),0);
    await p.click(action("catchup-jump"));
    assert.match(await p.locator(".exo-room-feedback").innerText(),/原消息/);
    await p.evaluate(()=>room.append(source));
    assert.equal(await p.locator(".exo-catchup-tag").innerText(),"已拍板");
    await p.evaluate(()=>room.render([{...source,roomId:"other"}]));
    assert.equal(await p.locator(".exo-catchup-banner").count(),0);
  });

  await t.test("先选中再遇重号，速览、主聊天和已打开的讨论均不误指另一人，其他消息仍能操作",async st=>{
    const p=await visit(st);
    const jumps=p.locator(action("catchup-jump"));
    await p.evaluate(()=>{
      window.prior=data.find(m=>m.id==="t1");
      window.again={...prior,actor:"周老师",text:"地点还没定",refVersionId:"v3"};
      window.unchanged=data.find(m=>m.id==="t2");
      window.options={roomId:"group",catchupBrief:{roomId:"group",bullets:[
        {kind:"decision",text:"改到北门",targetMessageId:"t1"},
        {kind:"decision",text:"路线讨论",threadId:"train"},
        {kind:"decision",text:"第二版方案",targetVersionId:"v2"}]}};
      room.render([prior,unchanged],null,options);
    });
    await p.click(action("inspect-thread"));
    await p.fill(".exo-inspector-input","留在草稿里的问题");
    for (const mode of ["append","snapshot"]) {
      await jumps.first().click();
      assert.equal(await p.locator('[data-msg-id="t1"].is-highlighted').count(),2);
      await p.evaluate(mode=>{
        if(mode==="append") room.append([prior,unchanged,again]);
        else room.render([prior,unchanged,again],null,options);
      },mode);
      assert.equal(await p.locator(".is-highlighted").count(),0);
      assert.equal(await p.evaluate(()=>room.getState().activeMessageId),"");
      assert.equal(await p.locator(".exo-inspector-input").inputValue(),"留在草稿里的问题");
      assert.deepEqual(await jumps.locator(".exo-catchup-tag").allInnerTexts(),["待核对","待核对","待核对"]);
      assert.doesNotMatch(await p.locator(".exo-catchup-banner").innerText(),/直达|已拍板|周老师/);
      for(let i=0;i<3;i++) {
        await jumps.nth(i).press("Enter");
        assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),undefined);
        assert.match(await p.locator(".exo-room-feedback").innerText(),/同一编号.*原消息/);
        assert.equal(await p.locator(".is-highlighted").count(),0);
      }
      await p.locator('#room [data-msg-id="t1"] .exo-thread-msg-body').first().click();
      assert.equal(await p.locator(".is-highlighted").count(),0);
      await p.locator('#room [data-msg-id="t2"] .exo-thread-msg-body').click();
      assert.equal(await p.locator('[data-msg-id="t2"].is-highlighted').count(),2);
      await jumps.first().click();
      assert.equal(await p.evaluate(()=>room.getState().activeMessageId),"t2");
      await p.evaluate(()=>room.append(prior));
      assert.equal(await p.locator(".exo-room-feedback").innerText(),"");
      assert.equal(await p.locator('[data-msg-id="t2"].is-highlighted').count(),2);
      assert.equal(await jumps.first().locator(".exo-catchup-actor").innerText(),"林");
      assert.equal(await jumps.first().locator(".exo-catchup-tag").innerText(),"已拍板");
    }
    await jumps.first().click();
    assert.equal(await p.evaluate(()=>document.activeElement.dataset.msgId),"t1");
  });

  await t.test("详情栏不会把冲突前的选中或引用交给后来同号的另一人，保留输入并等待重选",async st=>{
    const p=await visit(st);
    await p.evaluate(()=>{
      window.prior=data.find(m=>m.id==="t1");
      window.again={...prior,actor:"周老师",text:"地点还没定"};
      window.unchanged=data.find(m=>m.id==="t2");
      room.render([prior,unchanged],null,{roomId:"group",
        catchupBrief:{roomId:"group",bullets:[{text:"路线已定",targetMessageId:"t1",kind:"decision"}]}});
    });
    await p.click(action("inspect-thread"));
    await p.click(action("catchup-jump"));
    assert.equal(await p.locator(".is-highlighted").count(),2);
    await p.evaluate(()=>{room.append([prior,again]);room.append(again);});
    assert.equal(await p.locator(".is-highlighted").count(),0);
    const input=p.locator(".exo-inspector-input"), send=p.locator(action("inspector-send-thread-reply"));
    await p.click('#side [data-msg-id="t1"] '+action("quote-thread-item"));
    await input.fill("我在门口等");
    const editing=await p.evaluate(()=>{
      const box=document.activeElement;
      box.setSelectionRange(1,3);
      room.append([again,prior]);
      room.append(unchanged);
      room.append(prior);
      return [box.isConnected,document.activeElement===box,box.value,box.selectionStart,box.selectionEnd];
    });
    assert.deepEqual(editing,[true,true,"我在门口等",1,3]);
    assert.equal(await p.locator(".is-highlighted").count(),0);
    assert.equal(await send.isDisabled(),true);
    assert.match(await p.locator(".exo-inspector-feedback").innerText(),/重新.*引用|重选/);
    await input.press("Control+Enter");
    assert.equal(await p.evaluate(()=>calls.length),0);
    await p.click(action("close-inspector"));
    await p.click(action("inspect-thread"));
    assert.equal(await input.inputValue(),"我在门口等");
    assert.equal(await send.isDisabled(),true);
    assert.equal(await p.locator(".is-highlighted").count(),0);
    await p.click('#side [data-msg-id="t2"] '+action("quote-thread-item"));
    assert.equal(await send.isEnabled(),true);
    await send.click();
    await p.waitForSelector("#room [data-msg-id=mine1]");
    assert.deepEqual(await p.evaluate(()=>calls.map(c=>[c[1].refMessageId,c[1].text])),[["t2","我在门口等"]]);
  });

  await t.test("关闭详情后才收到冲突，回来仍保留草稿，明确取消旧引用后可发送",async st=>{
    const p=await visit(st);
    const open=()=>p.locator(action("inspect-thread")).first().click();
    const input=p.locator(".exo-inspector-input");
    await open();
    await p.click('#side [data-msg-id="t1"] '+action("quote-thread-item"));
    await input.fill("还需要证件吗");
    await p.click(action("close-inspector"));
    await p.evaluate(()=>{
      const first=data.find(m=>m.id==="t1"), replacement={...first,actor:"陈",text:"先集合"};
      room.append([first,replacement]);
      room.append(replacement);
    });
    await open();
    assert.equal(await input.inputValue(),"还需要证件吗");
    assert.equal(await p.locator(action("inspector-send-thread-reply")).isDisabled(),true);
    await input.press("Enter");
    assert.equal(await p.evaluate(()=>calls.length),0);
    await p.click(action("clear-thread-quote"));
    assert.equal(await input.inputValue(),"还需要证件吗");
    await input.press("Enter");
    await p.waitForSelector("#room [data-msg-id=mine1]");
    assert.deepEqual(await p.evaluate(()=>calls.map(c=>[c[1].refMessageId,c[1].refVersionId,c[1].text])),[["","","还需要证件吗"]]);
  });

  await t.test("增量不替换无关节点，读旧记录和打字时不抢滚动，主动回到底部可继续跟随",async st=>{
    const p=await visit(st,{history:60});
    const first=await p.evaluate(()=>{
      const s=document.querySelector(".exo-dual-speed-stream");
      window.kept=s.querySelector('[data-msg-id="history12"]');
      s.scrollTop=kept.offsetTop-40;
      return kept.getBoundingClientRect().top;
    });
    const next=await p.evaluate(()=>{
      room.append({id:"new",text:"新消息"});
      room.append({id:"history2",text:"补充说明\n".repeat(7)});
      return [kept.isConnected,kept.getBoundingClientRect().top,document.querySelector(".exo-new-items").hidden];
    });
    assert.equal(next[0],true); assert.ok(Math.abs(next[1]-first)<2); assert.equal(next[2],false);
    await p.click(action("return-bottom"));
    await p.evaluate(()=>room.append({id:"new2",text:"已到站"}));
    const distance=()=>p.locator(stream).evaluate(s=>s.scrollHeight-s.clientHeight-s.scrollTop);
    assert.ok(await distance()<2);
    await p.fill("#draft","先留在这里");
    await p.evaluate(()=>room.append({id:"new3",text:"新进展\n".repeat(10)}));
    assert.ok(await distance()>40);
    assert.equal(await p.evaluate(()=>document.activeElement.id),"draft");
  });

  await t.test("宽栏拖动及键盘调整都记在本端，到窄窗文本和光标不丢失，收起后回到原入口",async st=>{
    const p=await visit(st);
    const btn=p.locator(action("inspect-thread")).first();
    await btn.click();
    const handle=p.locator('[data-role="resize-handle"]');
    const readWidth=()=>p.evaluate(()=>room.inspector.getState().pinnedWidthPx);
    const drag=async x=>{
      const b=await handle.boundingBox();
      await p.mouse.move(b.x+5,b.y+60);
      await p.mouse.down(); await p.mouse.move(x,b.y+60,{steps:4}); await p.mouse.up();
    };
    await drag(80);
    assert.equal(await readWidth(),760);
    await drag(1200);
    assert.equal(await readWidth(),300);
    await handle.press("ArrowLeft");
    assert.equal(await readWidth(),316);
    assert.equal(await p.evaluate(()=>ExoRightDrawerInspector.createRightInspectorState({storage:store}).pinnedWidthPx),316);
    const input=p.locator(".exo-inspector-input");
    await input.fill("保留这段");
    await input.evaluate(e=>e.setSelectionRange(1,2));
    await p.setViewportSize({width:560,height:780});
    await p.waitForSelector('[role="dialog"]');
    assert.deepEqual(await input.evaluate(e=>[e.value,e.selectionStart,e.selectionEnd,e===document.activeElement]),["保留这段",1,2,true]);
    const prev=await p.locator(stream).evaluate(s=>s.scrollTop);
    await p.keyboard.press("Escape");
    assert.equal(await btn.evaluate(b=>b===document.activeElement),true);
    assert.equal(await p.locator(stream).evaluate(s=>s.scrollTop),prev);
    await btn.click();
    assert.equal(await input.inputValue(),"保留这段");
    await p.mouse.click(4,360);
    assert.equal(await p.locator(".exo-right-inspector").count(),0);
    assert.equal(await btn.evaluate(b=>b===document.activeElement),true);
  });

  await t.test("讨论插话绑定原话，发送中、重试、异步回填和重复点击均有真实回执约束",async st=>{
    const p=await visit(st);
    await p.locator(action("inspect-thread")).first().click();
    const input=p.locator(".exo-inspector-input");
    await p.click('[data-msg-id="t1"] '+action("quote-thread-item"));
    await input.fill("还是第二版");
    const kept=await p.evaluate(()=>{
      const field=document.querySelector(".exo-inspector-input");
      room.append({id:"t4",roomId:"group",threadId:"train",visibility:"thread",refVersionId:"v4",text:"又改了一版"});
      window.fail=true;
      return field.isConnected && document.activeElement===field;
    });
    assert.equal(kept,true);
    await input.press("Control+Enter");
    await p.waitForFunction(()=>document.querySelector(".exo-inspector-feedback").textContent.includes("保留"));
    assert.equal(await input.inputValue(),"还是第二版");
    await p.evaluate(()=>{window.fail=false;window.waitForHost=true;});
    await p.click(action("inspector-send-thread-reply"));
    await input.press("Control+Enter");
    assert.equal(await p.evaluate(()=>calls.filter(c=>c[0]==="thread").length),2);
    await p.evaluate(()=>window.confirmSend());
    await p.waitForSelector('.exo-room-msg[data-msg-id="mine2"]');
    assert.equal(await input.inputValue(),"");
    assert.equal(await p.locator(".exo-inspector-thread-item").count(),5);
    // The blocking question separates t3 from t4. Never reorder either across it.
    assert.deepEqual(await p.locator(".exo-thread-fold").evaluateAll(nodes=>nodes.map(n=>Number(n.dataset.count))),[2,1,1]);
    assert.equal(await p.locator(".exo-room-msg.is-human").count(),2);
    assert.equal(await p.locator('[data-msg-id="mine2"].is-highlighted').count(),2);
    const reply=await p.evaluate(()=>calls.at(-1)[1]);
    assert.deepEqual(reply,{roomId:"group",threadId:"train",refMessageId:"t1",refVersionId:"v2",text:"还是第二版"});
  });

  await t.test("附件和操作卡有独立入口，确认卡防连点，未收到对应回执不显示成功",async st=>{
    const p=await visit(st);
    await p.click(action("attachment")); await p.click(action("contextual-action"));
    const approve=p.locator(action("allow-once"));
    await approve.click();
    assert.equal(await p.locator(action("deny")).isDisabled(),true);
    await p.evaluate(()=>window.confirmApproval({ok:true,approvalId:"other"}));
    await p.waitForFunction(()=>document.querySelector(".exo-room-feedback").textContent.includes("尚未确认"));
    await p.click(action("deny"));
    await p.evaluate(()=>window.confirmApproval({ok:true,approvalId:"A"}));
    await p.waitForFunction(()=>document.querySelector(".exo-consent").textContent.includes("已拒绝"));
    await p.evaluate(()=>room.append({id:"extra",text:"接着说"}));
    assert.equal(await approve.count(),0);
    const calls=await p.evaluate(()=>window.calls);
    assert.deepEqual(calls.slice(0,2),[["attachment","路线.pdf"],["card","card1"]]);
    assert.deepEqual(calls.slice(2).map(x=>x[1].decision),["allow_once","deny"]);
    await p.click(action("inspect-evidence"));
    assert.match(await p.locator(".exo-inspector-evidence-list").textContent(),/发车/);
    await p.click(action("close-inspector"));
    await p.click(action("inspect-preview"));
    await p.click("#side "+action("reply-version"));
    assert.equal(await p.evaluate(()=>room.submission("保留").refVersionId),"v2");
    await p.evaluate(()=>room.unmount());
    assert.equal(await p.locator("#side *").count(),0);
    assert.equal(await p.locator("#room *").count(),0);
  });

  await t.test("按人查看原回复不猜已读，重建页面保留本群草稿和阅读位置",async st=>{
    const p=await visit(st,{history:55});
    await p.evaluate(()=>{
      room.append({id:"notice",roomId:"group",actor:"我",role:"user",text:"确认各位收到",targets:[
        {id:"1",name:"甲",readConfirmed:true,ackSummary:"收到",reply:"第一行\n第二行 <test>"},
        {id:"2",name:"乙",readConfirmed:false,status:"已排队"},
        {id:"3",name:"丙",readConfirmed:"true",status:"已签收",reply:"未经核实的回复"}
      ]});
    });
    assert.equal(await p.locator(".exo-recipients summary").innerText(),"已读 1/3 · 查看收件人");
    await p.click(".exo-recipients summary");
    assert.match(await p.locator(".exo-recipients ul").innerText(),/第一行\n第二行 <test>/);
    assert.doesNotMatch(await p.locator(".exo-recipients ul").innerText(),/未经核实/);
    assert.equal(await p.locator(".exo-recipients li").count(),3);
    await p.click('[data-msg-id="old"] '+action("reply-version"));
    await p.fill("#draft","还没发出的决定");
    await p.locator(stream).evaluate(s=>{s.scrollTop=320;s.dispatchEvent(new Event("scroll"));});
    const local=await p.evaluate(()=>{
      const localView=room.getLocalView();
      const history=Array.from({length:55},(_,i)=>({id:"history"+i,roomId:"group",text:"记录 "+i}));
      const composer=document.getElementById("draft");
      const target=document.getElementById("room");
      room.unmount(); composer.value="";
      window.room=ExoDualSpeedRoom.mountDualSpeedRoom(target,{composer,localView});
      room.render([...history,...data],null,{roomId:"group",roomTitle:"看展群"});
      const back=room.submission(composer.value), top=document.querySelector(".exo-dual-speed-stream").scrollTop;
      room.render([{id:"other",roomId:"other",text:"另一群聊"}]);
      const blank=room.submission(composer.value);
      room.render([...history,...data]);
      return {back,blank,top,resume:room.submission(composer.value)};
    });
    assert.equal(local.back.refVersionId,"v2");
    assert.equal(local.back.text,"还没发出的决定");
    assert.equal(local.blank.refVersionId,""); assert.equal(local.blank.text,"");
    assert.deepEqual(local.resume,local.back);
    assert.ok(Math.abs(local.top-320)<2);
  });

  await t.test("双向高亮与引用分开，第二条插话不会沿用前一条的版本",async st=>{
    const p=await visit(st);
    await p.locator(action("toggle-thread")).first().click();
    await p.locator(action("inspect-thread")).first().click();
    await p.click('#room [data-msg-id="t1"] .exo-thread-msg-body');
    assert.equal(await p.locator('#side .is-highlighted').getAttribute('data-msg-id'),"t1");
    await p.click('#side [data-msg-id="t1"] '+action("quote-thread-item"));
    await p.fill(".exo-inspector-input","老版");
    await p.keyboard.press("Enter");
    await p.waitForSelector("#room [data-msg-id=mine1]");
    await p.fill(".exo-inspector-input","新增一句");
    await p.keyboard.press("Shift+Enter");
    assert.equal(await p.evaluate(()=>calls.length),1);
    await p.keyboard.press("Enter");
    await p.waitForSelector("#room [data-msg-id=mine2]");
    const refs=await p.evaluate(()=>calls.map(c=>[c[1].refMessageId,c[1].refVersionId]));
    assert.deepEqual(refs,[["t1","v2"],["",""]]);
  });
});
