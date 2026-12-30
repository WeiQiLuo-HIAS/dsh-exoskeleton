import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import vm from "node:vm";
import { keyOf, roomAnonymousIdentity } from "./project-room-feed.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { createUiDraftStore, renderDraftSyncClientScript } from "./ui-draft-store.mjs";
import { inboxPointers } from "../organs/team/room-attention.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();

function assertZeroIdentityLeak(serialized, label) {
  assert.ok(!serialized.includes("机主"), `${label} 不得出现「机主」: ${serialized}`);
  assert.ok(!serialized.includes('"owner"'), `${label} 不得出现 "owner": ${serialized}`);
  assert.ok(!serialized.includes("selfAnonymous"), `${label} 不得出现 selfAnonymous: ${serialized}`);
  assert.ok(!serialized.includes("ownerAnonymous"), `${label} 不得出现 ownerAnonymous: ${serialized}`);
  assert.ok(!serialized.includes('"anonymous"'), `${label} 不得出现 anonymous 字段: ${serialized}`);
  assert.ok(!serialized.includes("anonymousAlias"), `${label} 不得出现 anonymousAlias 字段: ${serialized}`);
  assert.ok(!serialized.includes("anonymousId"), `${label} 不得出现 anonymousId 字段: ${serialized}`);
  assert.ok(!serialized.includes("realFrom"), `${label} 不得出现 realFrom 字段: ${serialized}`);
  assert.ok(!serialized.includes("isOwner"), `${label} 不得出现 isOwner 字段: ${serialized}`);
  assert.ok(!serialized.includes("匿名机主"), `${label} 不得出现「匿名机主」: ${serialized}`);
}

function withFixture(name, fn) {
  test(name, async () => {
    const root = resolve(tmpdir());
    const home = mkdtempSync(join(root, "exo-room-anon-"));
    const wsA = join(home, "proj-alpha");
    mkdirSync(wsA, { recursive: true });

    const ag1Sid = randomUUID();
    const cx1Sid = randomUUID();
    const dsh1Sid = "dsh-anon-01";
    const ids = {
      ag1: keyOf("antigravity", ag1Sid),
      cx1: keyOf("codex", cx1Sid),
      dsh1: keyOf("dsh", dsh1Sid),
    };
    const sids = { ag1Sid, cx1Sid, dsh1Sid };
    const events = new Map([[wsA, []]]);
    const projects = [{ workspaceDir: wsA, name: "匿名评测群", isActive: true }];
    const catalog = [
      { id: ag1Sid, hostId: "antigravity", workspaceDir: wsA, title: "反重力架构师", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: cx1Sid, hostId: "codex", workspaceDir: wsA, title: "Codex代码审查", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: dsh1Sid, hostId: "dsh", workspaceDir: wsA, title: "DSH实验台", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    ];

    const c = {
      home, wsA, ids, sids, catalog, events,
      relaySent: [], codexSent: [], emitted: [],
    };
    const facade = {
      listAllSessions: async ({ hostId }) => ({ ok: true, sessions: c.catalog.filter(x => x.hostId === hostId) }),
      roomLetters: ws => c.relay.roomLetters(ws),
      getFullDelivery: args => c.relay.getFullDelivery(args),
      ackDelivery: args => c.relay.ackDelivery(args),
      sendToSession: async args => {
        c.relaySent.push(structuredClone(args));
        if (args.targetHostId === "dsh") {
          return { ok: true, ...args, deliveryStatus: "sent_live", deliveryId: "SD-dsh-" + randomUUID().slice(0, 8) };
        }
        return c.relay.sendToSession({ ...args, wake: "queue" });
      },
    };
    c.restart = () => {
      c.relay?.dispose();
      c.relay = mountSessionRelayRoutes({ register: () => () => {} }, {
        exoHome: home,
        allowWake: () => ({ allowed: false }),
        getAntigravityApi: () => null,
        codexReturnEnabled: false,
      });
      c.room = createProjectRoom({
        exoHome: home,
        workspaces: () => ({ workspaces: projects }),
        getRelay: () => facade,
        getCodex: () => ({
          listCodexMobile: async () => ({ ok: true, sessions: c.catalog.filter(x => x.hostId === "codex") }),
          sendCodexMobile: async args => {
            c.codexSent.push(structuredClone(args));
            return { ok: true, hostId: "codex", sessionId: args.sessionId, deliveryId: "SD-cx-" + randomUUID().slice(0, 8), wakeState: "inserted" };
          },
        }),
        allowed: () => true,
        scriptPath: join(home, "exo-room.mjs"),
        emitEvent: (ev, data) => c.emitted.push({ ev, data }),
        resolveProject: async workspaceDir => ({
          workspaceDir, ok: true,
          kernel: {
            getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
            getChassis: () => ({
              timeline: {
                readAll: () => structuredClone(events.get(workspaceDir) || []),
                append: e => events.get(workspaceDir).push(structuredClone({ ...e, id: randomUUID(), recordedAt: now() })),
              },
            }),
          },
        }),
      });
    };
    c.restart();
    try {
      await fn(c);
    } finally {
      c.relay?.dispose();
      if (dirname(home) === root) rmSync(home, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

withFixture("真匿名全流程：全群/点名投递、AI 查 history/messageId/pending/context 与二次引用回复全链路 0 泄密，本机管理视角可见匿名自标", async c => {
  const expectedAnon = roomAnonymousIdentity(c.wsA, c.home);
  assert.match(expectedAnon.anonymousId, /^anon-\d{4}$/);
  assert.match(expectedAnon.anonymousAlias, /^同伴 \d{4}$/);

  // 1. 机主开启匿名，发一条全群广播消息
  const broadcastTargets = [c.ids.ag1, c.ids.cx1, c.ids.dsh1];
  const sentAll = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: broadcastTargets,
    anonymous: true,
    text: "我觉得方案 B 的缓存边界更干净，大家各自独立评估下利弊。",
    requestId: "anon-all-1",
    waitForDeliveries: true,
  });
  assert.equal(sentAll.ok, true);
  assert.equal(sentAll.message.from, expectedAnon.anonymousAlias);
  assert.equal(sentAll.message.fromId, expectedAnon.anonymousId);
  assert.equal(sentAll.message.self, true);
  assert.equal(sentAll.message.selfAnonymous, true);
  assert.equal(sentAll.message.anonymous, true);

  // 1a. 校验所有普通 AI 实际收到的唤醒投递正文（Codex / Antigravity / DSH）绝对零泄密且抹平机主专属【全员消息】广播特征
  assert.equal(c.codexSent.length, 1);
  assert.equal(c.relaySent.length, 2);
  for (const payload of [...c.codexSent, ...c.relaySent]) {
    const body = payload.text || payload.message || "";
    assert.ok(!body.includes("【全员消息】"), `匿名消息严禁挂机主专属【全员消息】广播特征，实际：${body}`);
    assert.ok(body.startsWith(`【@你】${expectedAnon.anonymousAlias} 在「匿名评测群」点名向你等 3 人发来消息：`), `匿名多人提醒须走平等点名通知格式，实际：${body}`);
    assert.ok(body.includes("我觉得方案 B 的缓存边界更干净"));
    assertZeroIdentityLeak(JSON.stringify(payload), "唤醒投递载荷");
  }

  // 2. 机主开启匿名，单独点名 Codex
  c.codexSent.length = 0;
  c.relaySent.length = 0;
  const sentDirect = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.cx1],
    anonymous: true,
    text: "帮我看看这里锁粒度会不会死锁。",
    requestId: "anon-direct-1",
    waitForDeliveries: true,
  });
  assert.equal(sentDirect.ok, true);
  assert.equal(sentDirect.message.from, expectedAnon.anonymousAlias);
  assert.equal(sentDirect.message.fromId, expectedAnon.anonymousId);
  assert.equal(sentDirect.message.selfAnonymous, true);
  assert.equal(c.codexSent.length, 1);
  assert.ok(c.codexSent[0].text.startsWith(`【@你】${expectedAnon.anonymousAlias} 在「匿名评测群」点名向你发来消息：`));
  assertZeroIdentityLeak(JSON.stringify(c.codexSent[0]), "定向点名投递载荷");

  // 3. 普通 AI 调 history、history(messageId) 回查原件、pending —— 全程零泄密
  const cxHist = await c.room.run({ action: "history", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cx1Sid });
  assert.equal(cxHist.ok, true);
  assert.equal(cxHist.ownerAnonymousAlias, undefined);
  const cxAllMsg = cxHist.messages.find(m => m.id === sentAll.message.id);
  assert.ok(cxAllMsg);
  assert.equal(cxAllMsg.from, expectedAnon.anonymousAlias);
  assert.equal(cxAllMsg.fromId, expectedAnon.anonymousId);
  assert.equal(cxAllMsg.self, false);
  assertZeroIdentityLeak(JSON.stringify(cxHist), "AI history 响应");

  const cxSingle = await c.room.run({
    action: "history", workspaceDir: c.wsA, messageId: sentAll.message.id,
    actor: "codex", sessionId: c.sids.cx1Sid,
  });
  assert.equal(cxSingle.ok, true);
  assert.equal(cxSingle.messages.length, 1);
  assert.equal(cxSingle.messages[0].from, expectedAnon.anonymousAlias);
  assert.equal(cxSingle.messages[0].fromId, expectedAnon.anonymousId);
  assertZeroIdentityLeak(JSON.stringify(cxSingle), "AI history(messageId) 响应");

  const cxPending = await c.room.run({ action: "pending", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cx1Sid });
  assert.equal(cxPending.ok, true);
  assert.ok(cxPending.items.length >= 2);
  for (const item of cxPending.items) {
    assert.equal(item.from, expectedAnon.anonymousAlias);
    assert.equal(item.fromId, expectedAnon.anonymousId);
  }
  assertZeroIdentityLeak(JSON.stringify(cxPending), "AI pending 响应");

  // 4. 普通 AI 调 room_context —— 匿名消息不进入「机主最近一条群消息」，最近群消息段零泄密
  const cxCtx = await c.room.run({ action: "context", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cx1Sid });
  assert.equal(cxCtx.ok, true);
  assert.ok(cxCtx.context.includes(expectedAnon.anonymousAlias));
  assert.ok(cxCtx.context.includes("我觉得方案 B 的缓存边界更干净"));
  assert.ok(!cxCtx.context.includes("机主最近一条群消息"), `纯匿名群的 context 不得出现机主最近一条群消息: ${cxCtx.context}`);
  const recentSection = cxCtx.context.slice(cxCtx.context.indexOf("最近群消息"));
  assertZeroIdentityLeak(recentSection, "AI room_context 最近群消息段");

  // 5. 另一位 AI（Codex）引用这条匿名消息再回复，并点名提醒 Antigravity —— 引用上文绝不漏出机主
  c.codexSent.length = 0;
  c.relaySent.length = 0;
  const cxReply = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cx1Sid,
    replyTo: sentAll.message.id,
    mentionTargets: [c.ids.ag1],
    text: `赞同 ${expectedAnon.anonymousAlias} 的观察，我来补写并发压力测试。`,
    requestId: "cx-quote-anon-1",
    waitForDeliveries: true,
  });
  assert.equal(cxReply.ok, true);
  assert.equal(c.relaySent.length, 1);
  const agReceivedFromCx = c.relaySent[0];
  assert.ok(agReceivedFromCx.message.includes(`回复上文：${expectedAnon.anonymousAlias}：我觉得方案 B 的缓存边界更干净`),
    `引用上文须显示匿名代号，实际：${agReceivedFromCx.message}`);
  assertZeroIdentityLeak(JSON.stringify(agReceivedFromCx), "AI 引用匿名消息后转发给另一 AI 的投递载荷");

  // 6. 机主本人再次引用之前的匿名消息发给 Antigravity（哪怕此时机主关了匿名，引用原话的发言人也绝不能反查漏出机主！）
  c.relaySent.length = 0;
  const ownerFollowup = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.ag1],
    anonymous: true,
    replyTo: sentAll.message.id,
    text: "补充一点：内存上限也要测。",
    requestId: "anon-quote-self-1",
    waitForDeliveries: true,
  });
  assert.equal(ownerFollowup.ok, true);
  assert.equal(c.relaySent.length, 1);
  assert.ok(c.relaySent[0].message.includes(`回复上文：${expectedAnon.anonymousAlias}：我觉得方案 B 的缓存边界更干净`));
  assertZeroIdentityLeak(JSON.stringify(c.relaySent[0]), "再次引用匿名原话的投递载荷");

  // 7. 重启后检验：匿名代号跨重启稳定；本机管理视角可见 selfAnonymous: true；底层原始日志保留可追溯字段
  c.restart();
  const ownerHist = await c.room.run({ action: "history", workspaceDir: c.wsA });
  assert.equal(ownerHist.ok, true);
  assert.equal(ownerHist.ownerAnonymousAlias, expectedAnon.anonymousAlias);
  const ownerSeenAnon = ownerHist.messages.find(m => m.id === sentAll.message.id);
  assert.ok(ownerSeenAnon);
  assert.equal(ownerSeenAnon.from, expectedAnon.anonymousAlias);
  assert.equal(ownerSeenAnon.fromId, expectedAnon.anonymousId);
  assert.equal(ownerSeenAnon.self, true);
  assert.equal(ownerSeenAnon.selfAnonymous, true);
  assert.equal(ownerSeenAnon.anonymous, true);

  const rawRecords = c.events.get(c.wsA) || [];
  const rawAnon = rawRecords.find(r => r.data?.message?.id === sentAll.message.id);
  assert.ok(rawAnon);
  assert.equal(rawAnon.actor, "human");
  assert.equal(rawAnon.data.ownerAnonymous, true);
  assert.equal(rawAnon.data.message.anonymous, true);
  assert.equal(rawAnon.data.message.anonymousAlias, expectedAnon.anonymousAlias);
  assert.equal(rawAnon.data.message.anonymousId, expectedAnon.anonymousId);

  // 7b. room-attention.mjs inboxPointers 必须计入匿名消息（anon-XXXX），避免 project-team.resume 漏算未读计数
  const sentForInbox = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.ag1],
    anonymous: true,
    text: "给反重力的匿名待办提醒",
    requestId: "anon-inbox-ptr-1",
    waitForDeliveries: true,
  });
  assert.equal(sentForInbox.ok, true);
  const ptrs = inboxPointers({
    actor: "antigravity",
    sessionId: c.sids.ag1Sid,
    ws: c.wsA,
    timeline: { readAll: () => c.events.get(c.wsA) || [] },
    relay: c.relay,
  });
  assert.ok(ptrs.count >= 1 && ptrs.messageIds.includes(sentForInbox.message.id),
    `inboxPointers 应计入匿名消息 ${sentForInbox.message.id}，实际：${JSON.stringify(ptrs)}`);
  assertZeroIdentityLeak(JSON.stringify(ptrs), "room-attention inboxPointers");

  // 8. 越权/绕过边界防线校验（Agent 可使用公共匿名马甲，但仍严禁伪造字段、广播越权或反查匿名原会话）
  const aiAnonBroadcast = await c.room.run({
    action: "send", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cx1Sid,
    anonymous: true, broadcast: true, targets: [c.ids.ag1], text: "假装广播", requestId: "ai-try-anon-bcast",
  });
  assert.equal(aiAnonBroadcast.ok, false);
  assert.equal(aiAnonBroadcast.status, 403);

  const aiProbeField = await c.room.run({
    action: "history", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cx1Sid,
    adminView: true,
  });
  assert.equal(aiProbeField.ok, false);
  assert.equal(aiProbeField.status, 400);

  const aiConv = await c.room.run({
    action: "conversation", workspaceDir: c.wsA, participantId: expectedAnon.anonymousId,
    actor: "codex", sessionId: c.sids.cx1Sid,
  });
  assert.equal(aiConv.ok, false);
  assert.equal(aiConv.status, 403);

  const ownerConvAnon = await c.room.run({
    action: "conversation", workspaceDir: c.wsA, participantId: expectedAnon.anonymousId,
  });
  assert.equal(ownerConvAnon.ok, false);
  assert.equal(ownerConvAnon.status, 400);

  // 9. 自建群独立持久化日志与 room_context 实名/匿名隔离
  const cg = await c.room.run({
    action: "create_group", title: "匿名盲评小组",
    memberIds: [c.ids.ag1, c.ids.cx1], requestId: "cg-anon-1",
  });
  assert.equal(cg.ok, true);
  const groupId = cg.workspaceDir;
  const cgAnon = roomAnonymousIdentity(groupId, c.home);
  await c.room.run({
    action: "send", workspaceDir: groupId, targets: [c.ids.cx1],
    text: "这是实名开场说明。", requestId: "cg-real-1", waitForDeliveries: true,
  });
  await c.room.run({
    action: "send", workspaceDir: groupId, targets: [c.ids.cx1], anonymous: true,
    text: "这是匿名盲评意见。", requestId: "cg-anon-msg-1", waitForDeliveries: true,
  });
  const cgCtx = await c.room.run({ action: "context", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx1Sid });
  assert.equal(cgCtx.ok, true);
  // 「机主最近一条群消息」只能指向实名消息，绝不能把更晚的匿名消息暴露成机主消息
  assert.ok(cgCtx.context.includes("机主最近一条群消息"));
  assert.ok(cgCtx.context.includes("这是实名开场说明"));
  assert.ok(!/机主最近一条群消息[^\n]*这是匿名盲评意见/.test(cgCtx.context));
  assert.ok(cgCtx.context.includes(`${cgAnon.anonymousAlias} · group · 点名 · 这是匿名盲评意见`));
  const logRaw = readFileSync(join(c.home, "tape", `room-${groupId}.jsonl`), "utf8");
  assert.ok(logRaw.includes(`"anonymous":true`) && logRaw.includes(cgAnon.anonymousAlias) && logRaw.includes(cgAnon.anonymousId));
});

/** 轻量 DOM 沙箱，用于实测前端下拉菜单匿名开关、管理员匿名卡片与无感自动热刷新 */
class TestNode {
  constructor(tag) {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this._text = "";
    this._className = "";
    this.id = "";
    this.type = "";
    this.value = "";
    this.href = "";
    this.title = "";
    this.hidden = false;
    this.disabled = false;
    this.checked = false;
    this.open = false;
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.scrollTop = 0;
    this.scrollHeight = 1200;
    this.clientHeight = 400;
    this.options = [];
    this.eventListeners = new Map();
    this.onclick = null;
    this.onmousedown = null;
    this.onchange = null;
    this.oninput = null;
    this.onkeydown = null;
    this.onsubmit = null;
    this.ontoggle = null;
    this.onclose = null;
  }
  get isConnected() { return true; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() {
    const s = this.parentNode?.children;
    return s ? (s[s.indexOf(this) + 1] ?? null) : null;
  }
  remove() {
    const p = this.parentNode;
    if (!p) return;
    const i = p.children.indexOf(this);
    if (i >= 0) p.children.splice(i, 1);
    this.parentNode = null;
  }
  insertBefore(node, before) {
    if (node === before) return;
    node.remove();
    const i = before ? this.children.indexOf(before) : this.children.length;
    node.parentNode = this;
    this.children.splice(i < 0 ? this.children.length : i, 0, node);
  }
  replaceWith(node) {
    if (node === this) return;
    this.parentNode?.insertBefore(node, this);
    this.remove();
  }
  get className() { return this._className; }
  set className(v) { this._className = String(v || ""); }
  get classList() {
    const tokens = () => this._className.split(/\s+/).filter(Boolean);
    const set = arr => { this._className = [...new Set(arr)].join(" "); };
    return {
      add: (...xs) => set([...tokens(), ...xs]),
      remove: (...xs) => set(tokens().filter(t => !xs.includes(t))),
      contains: x => tokens().includes(x),
      toggle: (x, f) => {
        const has = tokens().includes(x);
        const want = f === undefined ? !has : Boolean(f);
        if (want) set([...tokens(), x]); else set(tokens().filter(t => t !== x));
        return want;
      },
    };
  }
  get textContent() {
    if (!this.children.length) return this._text;
    return this._text + this.children.map(c => c.textContent).join("");
  }
  set textContent(v) {
    this.children = [];
    this._text = v == null ? "" : String(v);
  }
  setAttribute(k, v) {
    this.attrs.set(k, String(v));
    if (k === "id") this.id = String(v);
    if (k === "class") this._className = String(v);
    if (k === "value") this.value = String(v);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(v);
    }
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  removeAttribute(k) { this.attrs.delete(k); }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === "string") {
        const t = new TestNode("#text");
        t.textContent = n;
        t.parentNode = this;
        this.children.push(t);
      } else if (n) {
        n.parentNode = this;
        this.children.push(n);
      }
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this._text = "";
    this.options = [];
    this.append(...nodes);
  }
  add(opt) { this.options.push(opt); this.append(opt); }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); this.dispatchEvent("close", {}); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, bottom: 400, height: 400 }; }
  contains(other) { return other === this || this.children.some(c => c.contains(other)); }
  addEventListener(ev, fn) {
    const arr = this.eventListeners.get(ev) || [];
    arr.push(fn);
    this.eventListeners.set(ev, arr);
  }
  removeEventListener(ev, fn) {
    const arr = this.eventListeners.get(ev) || [];
    this.eventListeners.set(ev, arr.filter(f => f !== fn));
  }
  dispatchEvent(ev, data = {}) {
    const type = typeof ev === "string" ? ev : (ev && typeof ev.type === "string" ? ev.type : "");
    const payload = typeof ev === "string"
      ? { type, preventDefault() {}, stopPropagation() {}, ...data }
      : ev;
    for (const fn of this.eventListeners.get(type) || []) fn(payload);
  }
  setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  click() {
    if (!this.disabled) {
      this.onclick?.({ preventDefault() {}, stopPropagation() {} });
      this.dispatchEvent("click", {});
    }
  }
  requestSubmit() { this.onsubmit?.({ preventDefault() {} }); }
  querySelectorAll(sel) {
    const out = [];
    const match = n => {
      if (sel === "button") return n.tagName === "BUTTON";
      if (sel === 'option[value="all"]') return n.tagName === "OPTION" && n.value === "all";
      if (sel === "article[data-msg-id]") return n.tagName === "ARTICLE" && !!n.dataset.msgId;
      if (sel === "details[open]") return n.tagName === "DETAILS" && n.open;
      if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
      return false;
    };
    const walk = n => {
      for (const c of n.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

function makeMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
    _dump: () => Object.fromEntries(map.entries()),
  };
}

function bootRoomPage({
  fetchImpl,
  localStorage = makeMemoryStorage(),
  sessionStorage = makeMemoryStorage(),
  enableDraftSync = false,
  embedded = false,
}) {
  const html = renderProjectRoom();
  const scriptMatch = html.match(/<script>\((function projectRoomClient\(\)[\s\S]*?)\)\(\);\(function mobileReportClient/);
  assert.ok(scriptMatch, "应能从 renderProjectRoom() 提取客户端脚本");

  const byId = new Map();
  const ids = [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"], ["sideScroll", "div"],
    ["allCount", "span"], ["channelAll", "div"], ["customCount", "span"], ["createGroupBtn", "button"], ["customChannels", "div"],
    ["projectCount", "span"], ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "span"], ["clock", "small"], ["invite", "button"],
    ["roomUiUpdateBtn", "button"], ["roomMenuBtn", "button"], ["roomMenu", "div"], ["members", "button"],
    ["catchupBtn", "button"], ["topCreateGroupBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
    ["refresh", "button"], ["catchupBar", "div"], ["workStatusBar", "div"], ["notice", "div"], ["feed", "div"],
    ["earlier", "button"], ["list", "div"], ["empty", "div"], ["composer", "form"], ["composerResizer", "div"],
    ["mentionPopup", "div"], ["reply", "div"], ["quote", "small"], ["replyModeToggle", "button"], ["cancelReply", "button"],
    ["directoryNotice", "div"], ["directoryText", "span"], ["retryDirectory", "button"],
    ["unknownMentionNotice", "div"], ["unknownMentionText", "span"], ["unknownMentionPick", "button"], ["unknownMentionForce", "button"],
    ["attachmentList", "div"], ["activeMentionsBar", "div"], ["mode", "select"], ["text", "textarea"],
    ["attachInput", "input"], ["attachBtn", "button"], ["pick", "button"], ["anonBadgeBtn", "button"], ["count", "span"],
    ["send", "button"], ["sendSplitBtn", "button"], ["sendModeMenu", "div"],
    ["modeOptAll", "button"], ["modeOptSilent", "button"], ["modeOptAnonymous", "button"], ["modeOptAnonymousState", "span"],
    ["directView", "div"], ["backToRoom", "button"], ["directAvatar", "span"], ["directTitle", "h2"],
    ["directSub", "small"], ["reloadDirect", "button"], ["directBody", "div"],
    ["dialog", "dialog"], ["caption", "h2"], ["cancel", "button"], ["explain", "p"],
    ["contextPreview", "div"], ["dialogFilters", "div"], ["people", "div"], ["confirm", "button"],
    ["reportPanel", "dialog"], ["thoughtPanel", "dialog"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"], ["embeddedReportBtn", "button"],
  ];
  for (const [id, tag] of ids) {
    const n = new TestNode(tag);
    n.id = id;
    byId.set(id, n);
  }
  byId.get("sendModeMenu").hidden = true;
  byId.get("roomMenu").hidden = true;
  byId.get("roomUiUpdateBtn").hidden = true;
  byId.get("anonBadgeBtn").hidden = true;
  byId.get("reply").hidden = true;
  byId.get("composer").hidden = true;
  byId.get("mode").value = "all";
  const optAll = new TestNode("option"); optAll.value = "all";
  const optTarget = new TestNode("option"); optTarget.value = "target";
  const optSilent = new TestNode("option"); optSilent.value = "silent";
  byId.get("mode").add(optAll); byId.get("mode").add(optTarget); byId.get("mode").add(optSilent);

  const eventSources = [];
  class FakeEventSource {
    constructor(u) {
      this.url = u;
      this.listeners = new Map();
      this.closed = false;
      eventSources.push(this);
    }
    addEventListener(name, fn) {
      const arr = this.listeners.get(name) || [];
      arr.push(fn);
      this.listeners.set(name, arr);
    }
    emit(name, payload) {
      for (const fn of this.listeners.get(name) || []) {
        fn({ data: JSON.stringify(payload) });
      }
    }
    close() { this.closed = true; }
  }

  let reloadCount = 0;
  const docListeners = new Map();
  const winListeners = new Map();
  const rootEl = new TestNode("html");
  const document = {
    documentElement: rootEl,
    hidden: false,
    activeElement: null,
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new TestNode(tag),
    createTextNode: txt => { const n = new TestNode("#text"); n.textContent = txt; return n; },
    querySelectorAll: sel => byId.get("feed").querySelectorAll(sel),
    addEventListener: (ev, fn) => {
      const arr = docListeners.get(ev) || [];
      arr.push(fn);
      docListeners.set(ev, arr);
    },
    removeEventListener: () => {},
  };
  const location = {
    href: "http://127.0.0.1:18956/rooms?workspaceDir=%40all" + (embedded ? "&embedded=1" : ""),
    origin: "http://127.0.0.1:18956",
    reload: () => { reloadCount += 1; },
  };
  const windowObj = {
    self: null,
    top: null,
    parent: null,
    location,
    localStorage,
    sessionStorage,
    fetch: fetchImpl,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: (ev, fn) => {
      const arr = winListeners.get(ev) || [];
      arr.push(fn);
      winListeners.set(ev, arr);
    },
  };
  windowObj.self = windowObj;
  windowObj.top = embedded ? { location: { origin: "http://127.0.0.1:18956" }, postMessage: () => {} } : windowObj;
  windowObj.parent = windowObj.top;

  const sandbox = {
    window: windowObj,
    document,
    location,
    history: { state: null, replaceState: () => {} },
    URL,
    URLSearchParams,
    Option: function Option(t, v) { const n = new TestNode("option"); n.textContent = t; n.value = v; return n; },
    EventSource: FakeEventSource,
    AbortController,
    AbortSignal,
    Event: function Event(type) { this.type = type; this.preventDefault = () => {}; this.stopPropagation = () => {}; },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init?.detail; },
    crypto: { randomUUID },
    fetch: fetchImpl,
    setTimeout: (fn, ms, ...rest) => {
      const t = setTimeout(fn, ms, ...rest);
      t.unref?.();
      return t;
    },
    clearTimeout,
    getSelection: () => ({ toString: () => "" }),
    navigator: { clipboard: { writeText: async () => {} } },
    console,
  };
  if (enableDraftSync) {
    vm.runInNewContext(renderDraftSyncClientScript(), sandbox);
  }
  vm.runInNewContext(`(${scriptMatch[1]})();`, sandbox);
  return {
    html,
    byId,
    eventSources,
    localStorage,
    sessionStorage,
    getReloadCount: () => reloadCount,
    dispose: () => {
      for (const fn of winListeners.get("beforeunload") || []) fn();
    },
    dispatchParentMessage: data => {
      for (const fn of winListeners.get("message") || []) {
        fn({ origin: "http://127.0.0.1:18956", source: windowObj.parent, data });
      }
    },
  };
}

test("前端交互：发送下拉菜单切换匿名、按钮文案联动、管理员匿名自标与自动无感热刷新（含防死循环保护）", async () => {
  const sentPayloads = [];
  const cxId = keyOf("codex", randomUUID());
  const agId = keyOf("antigravity", randomUUID());
  const anonId = "anon-4821";
  const anonAlias = "同伴 4821";
  const participants = [
    { id: cxId, hostId: "codex", name: "Codex · 复核", active: true, canSend: true, recipientRef: "a".repeat(32) },
    { id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true, recipientRef: "b".repeat(32) },
  ];
  const roomMessages = [
    {
      id: "room-anon-1",
      at: "2026-12-29T06:00:00.000Z",
      kind: "group",
      from: anonAlias,
      fromId: anonId,
      anonymous: true,
      anonymousId: anonId,
      anonymousAlias: anonAlias,
      self: true,
      selfAnonymous: true,
      text: "先独立评价一下这个架构方案。",
      targets: [{ id: cxId, name: "Codex · 复核", status: "已读", readConfirmed: true }],
    },
    {
      id: "room-reply-1",
      at: "2026-12-29T06:01:00.000Z",
      kind: "group",
      from: "Codex · 复核",
      fromId: cxId,
      replyTo: "room-anon-1",
      text: "我认为边界很清晰。",
      targets: [],
    },
  ];

  const makeFetch = () => async (url, init) => {
    if (String(url).includes("/mobile/report-desk")) return { ok: true, json: async () => ({ ok: true, devices: [], reports: [] }) };
    if (String(url).includes("/codex/background-receive")) return { ok: true, json: async () => ({ ok: true, enabled: true, running: true }) };
    const body = JSON.parse(init?.body || "{}");
    if (body.action === "projects") {
      return { ok: true, json: async () => ({ ok: true, projects: [{ workspaceDir: "@all", title: "全部活跃会话", memberCount: 2 }], directory: participants }) };
    }
    if (body.action === "history") {
      return {
        ok: true,
        json: async () => ({
          ok: true,
          workspaceDir: "@all",
          title: "全部活跃会话",
          participants,
          candidates: [],
          recipientRefsSupported: true,
          ownerAnonymousAlias: anonAlias,
          messages: roomMessages,
        }),
      };
    }
    if (body.action === "send") {
      sentPayloads.push(body);
      const created = {
        id: "room-sent-" + sentPayloads.length,
        at: now(),
        kind: "group",
        from: body.anonymous ? anonAlias : "机主",
        fromId: body.anonymous ? anonId : "owner",
        ...(body.anonymous ? { anonymous: true, anonymousId: anonId, anonymousAlias: anonAlias, selfAnonymous: true } : {}),
        self: true,
        text: body.text,
        targets: [],
      };
      roomMessages.push(created);
      return { ok: true, json: async () => ({ ok: true, workspaceDir: "@all", message: created }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const localStore = makeMemoryStorage();
  const sessionStore = makeMemoryStorage();
  const app = bootRoomPage({ fetchImpl: makeFetch(), localStorage: localStore, sessionStorage: sessionStore });
  await new Promise(r => setTimeout(r, 30));

  // 1. 验证 HTML 中发送下拉菜单包含「匿名发言（向 AI 隐藏机主身份）」
  assert.ok(app.html.includes("匿名发言（向 AI 隐藏机主身份）"));
  assert.ok(app.html.includes('id="modeOptAnonymous"'));
  assert.ok(app.html.includes('id="anonBadgeBtn"'));

  // 2. 验证本机管理员界面卡片渲染：匿名消息头部显示「同伴 4821」+ 淡灰「你（已对 AI 匿名）」，绝不含「机主」
  const articles = app.byId.get("list").querySelectorAll("article[data-msg-id]");
  assert.equal(articles.length, 2);
  const anonArticle = articles[0];
  assert.equal(anonArticle.querySelector(".msg-author").textContent, anonAlias);
  assert.equal(anonArticle.querySelector(".self-anon-tag").textContent, "你（已对 AI 匿名）");
  assert.equal(anonArticle.querySelector(".avatar-btn").disabled, true);
  assert.equal(anonArticle.querySelector(".msg-author").disabled, true);
  assert.ok(!anonArticle.querySelector(".msg-author").textContent.includes("机主"));
  // AI 引用匿名消息的引用条也必须显示「同伴 4821」，绝不漏出「机主」
  const quoteText = articles[1].querySelector(".quote-text").textContent;
  assert.ok(quoteText.includes(`回复 ${anonAlias}`), `引用条须显示匿名代号，实际：${quoteText}`);
  assert.ok(!quoteText.includes("机主"));

  // 3. 切换下拉菜单匿名开关 + 自由组合全群/不叫醒/点名，验证发送按钮文案与工具栏提示
  assert.equal(app.byId.get("send").textContent, "通知全群 AI");
  assert.equal(app.byId.get("anonBadgeBtn").hidden, true);

  app.byId.get("sendSplitBtn").click();
  assert.equal(app.byId.get("sendModeMenu").hidden, false);
  app.byId.get("modeOptAnonymous").click();
  assert.equal(app.byId.get("modeOptAnonymous").getAttribute("aria-checked"), "true");
  assert.equal(app.byId.get("modeOptAnonymousState").textContent, "已开启");
  assert.equal(app.byId.get("anonBadgeBtn").hidden, false);
  assert.equal(app.byId.get("send").textContent, "匿名通知全群 AI");

  // 切换到「不叫醒 AI」并与匿名解耦组合
  app.byId.get("modeOptSilent").click();
  assert.equal(app.byId.get("send").textContent, "匿名留群");
  assert.equal(app.byId.get("modeOptAnonymous").getAttribute("aria-checked"), "true");

  // 切回全群并 @ 点名一位成员
  app.byId.get("modeOptAll").click();
  assert.equal(app.byId.get("send").textContent, "匿名通知全群 AI");
  app.byId.get("text").value = "@Codex 你怎么看";
  app.byId.get("text").oninput();
  assert.match(app.byId.get("send").textContent, /^匿名发给 @Codex/);

  // 发送匿名消息，验证请求载荷携带 anonymous: true
  app.byId.get("composer").requestSubmit();
  await new Promise(r => setTimeout(r, 30));
  assert.equal(sentPayloads.length, 1);
  assert.equal(sentPayloads[0].anonymous, true);
  // 发送后仍保持匿名开关防止下句误发实名，点工具栏胶囊可一键关闭
  assert.equal(app.byId.get("anonBadgeBtn").hidden, false);
  app.byId.get("anonBadgeBtn").click();
  assert.equal(app.byId.get("anonBadgeBtn").hidden, true);
  assert.equal(app.byId.get("send").textContent, "通知全群 AI");

  // 4. 自动无感热刷新测试：
  // 4a. 先开启匿名、输入草稿并向上翻滚动条，验证 IME 组合中暂缓刷新，compositionend 后自动无感刷新并保存现场
  app.byId.get("modeOptAnonymous").click();
  app.byId.get("text").value = "还没发完的匿名草稿";
  app.byId.get("text").oninput();
  const feed = app.byId.get("feed");
  feed.scrollTop = 260;
  feed.dispatchEvent("wheel", { deltaY: -120 });
  feed.dispatchEvent("scroll", {});

  const es = app.eventSources[0];
  assert.ok(es, "独立页应接入 SSE");
  // 进入输入法组合态时收到 ui.hot_changed 不得立刻打断重载
  app.byId.get("text").dispatchEvent("compositionstart", {});
  es.emit("ui.hot_changed", { uiBuildId: "hot-build-9001", targets: ["rooms"] });
  await new Promise(r => setTimeout(r, 320));
  assert.equal(app.getReloadCount(), 0, "输入法拼音组合期间不得强制重载打断输入");

  // 结束输入法组合后自动无感重载，同时不把 roomUiUpdateBtn 亮出来让用户手点
  app.byId.get("text").dispatchEvent("compositionend", {});
  await new Promise(r => setTimeout(r, 220));
  assert.equal(app.getReloadCount(), 1, "组合结束后应自动触发无感重载");
  assert.equal(app.byId.get("roomUiUpdateBtn").hidden, true);
  assert.equal(sessionStore.getItem("exo_rooms_reloaded_build"), "hot-build-9001");
  const savedRestore = JSON.parse(sessionStore.getItem("exo_rooms_hot_restore") || "{}");
  assert.equal(savedRestore.autoFollowBottom, false);
  assert.equal(savedRestore.scrollTop, 260);
  assert.equal(savedRestore.anonymousMode, true);

  // 4b. 模拟重载后的新页面实例：恢复草稿、匿名开关与原滚动位置，且再次收到相同 buildId 绝不死循环重载
  const appReloaded = bootRoomPage({ fetchImpl: makeFetch(), localStorage: localStore, sessionStorage: sessionStore });
  await new Promise(r => setTimeout(r, 40));
  assert.equal(appReloaded.byId.get("text").value, "还没发完的匿名草稿");
  assert.equal(appReloaded.byId.get("modeOptAnonymous").getAttribute("aria-checked"), "true");
  assert.equal(appReloaded.byId.get("feed").scrollTop, 260, "热刷新恢复后不得将往上翻的用户弹回底部");

  const es2 = appReloaded.eventSources[0];
  es2.emit("ui.updated", { uiBuildId: "hot-build-9001", targets: ["rooms"] });
  es2.emit("ui.hot_changed", { uiBuildId: "hot-build-9001", targets: ["all"] });
  await new Promise(r => setTimeout(r, 320));
  assert.equal(appReloaded.getReloadCount(), 0, "同一个 buildId 绝不可重复触发死循环重载");

  // 收到全新 buildId 时正常自动刷新
  es2.emit("ui.updated", { uiBuildId: "hot-build-9002", targets: ["rooms"] });
  await new Promise(r => setTimeout(r, 320));
  assert.equal(appReloaded.getReloadCount(), 1, "收到新 buildId 应自动触发无感刷新");
});

test("群聊页跨端草稿同步：引入 drafts/client.js、防抖 PUT、SSE/exo:sse 双向同步匿名与正文、IME 保护、发送 DELETE 清空、断连保输入且重连回推", async () => {
  const html = renderProjectRoom();
  assert.ok(html.includes('<script src="/api/exoskeleton/drafts/client.js"></script>'), "/rooms HTML 应引入统一草稿同步助手脚本");

  const draftSseSubscribers = [];
  const draftStore = createUiDraftStore({
    emitEvent: (evName, payload) => {
      if (evName === "draft.updated") {
        for (const fn of draftSseSubscribers) fn(payload);
      }
    },
  });
  const cxId = keyOf("codex", randomUUID());
  const participants = [
    { id: cxId, hostId: "codex", name: "Codex · 复核", active: true, canSend: true, recipientRef: "a".repeat(32) },
  ];
  let draftApiOffline = false;
  const makeResponse = (status, data) => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => data,
    text: async () => JSON.stringify(data),
  });
  const makeFetch = () => async (rawUrl, init = {}) => {
    const urlStr = String(rawUrl);
    if (urlStr.startsWith("/api/exoskeleton/drafts")) {
      if (draftApiOffline) throw new Error("network down");
      const method = String(init.method || "GET").toUpperCase();
      const parsed = new URL(urlStr, "http://127.0.0.1:18956");
      const body = init.body ? JSON.parse(init.body) : {};
      if (method === "GET") {
        const res = draftStore.get(parsed.searchParams.get("scopeKey") || "");
        return makeResponse(res.status, res);
      }
      if (method === "PUT") {
        const res = draftStore.put(body);
        return makeResponse(res.status, res);
      }
      if (method === "DELETE") {
        const res = draftStore.remove({
          scopeKey: body.scopeKey || parsed.searchParams.get("scopeKey") || "",
          updatedAt: body.updatedAt ?? parsed.searchParams.get("updatedAt"),
          clientId: body.clientId || parsed.searchParams.get("clientId") || "",
        });
        return makeResponse(res.status, res);
      }
    }
    if (urlStr.includes("/mobile/report-desk")) return makeResponse(200, { ok: true, devices: [], reports: [] });
    if (urlStr.includes("/codex/background-receive")) return makeResponse(200, { ok: true, enabled: true, running: true });
    const body = init.body ? JSON.parse(init.body) : {};
    if (body.action === "projects") {
      return makeResponse(200, { ok: true, projects: [{ workspaceDir: "@all", title: "全部活跃会话", memberCount: 1 }], directory: participants });
    }
    if (body.action === "history") {
      return makeResponse(200, {
        ok: true, workspaceDir: "@all", title: "全部活跃会话",
        participants, candidates: [], recipientRefsSupported: true, messages: [],
      });
    }
    if (body.action === "send") {
      return makeResponse(200, {
        ok: true, workspaceDir: "@all",
        message: { id: "room-sync-" + randomUUID().slice(0, 6), at: now(), kind: "group", from: "同伴 4821", fromId: "anon-4821", self: true, selfAnonymous: true, text: body.text, targets: [] },
      });
    }
    return makeResponse(200, { ok: true });
  };

  // 客户端 A（独立页 EventSource）与客户端 B（嵌入父壳 exo:sse 转发）
  const clientA = bootRoomPage({ fetchImpl: makeFetch(), enableDraftSync: true, embedded: false });
  const clientB = bootRoomPage({ fetchImpl: makeFetch(), enableDraftSync: true, embedded: true });
  await new Promise(r => setTimeout(r, 40));

  draftSseSubscribers.push(payload => {
    clientA.eventSources[0]?.emit("draft.updated", payload);
    clientB.dispatchParentMessage({ type: "exo:sse", event: "draft.updated", data: payload });
  });

  // 1. 客户端 A 开启匿名并打字 -> 150ms 防抖同步 PUT -> 经 SSE 实时同步到客户端 B（含正文与匿名开关）
  clientA.byId.get("modeOptAnonymous").click();
  clientA.byId.get("text").value = "跨端匿名草稿第一句";
  clientA.byId.get("text").oninput();
  clientA.byId.get("text").dispatchEvent("input", {});
  await new Promise(r => setTimeout(r, 230));

  assert.equal(draftStore.get("room:@all").draft?.text, "跨端匿名草稿第一句");
  assert.equal(draftStore.get("room:@all").draft?.meta?.anonymous, true);
  assert.equal(clientB.byId.get("text").value, "跨端匿名草稿第一句");
  assert.equal(clientB.byId.get("modeOptAnonymous").getAttribute("aria-checked"), "true");

  // 2. 客户端 B 处于 IME 拼音组合中收到远端更新时不得覆盖，组合结束后才应用
  clientB.byId.get("text").dispatchEvent("compositionstart", {});
  clientA.byId.get("text").value = "跨端匿名草稿第二版";
  clientA.byId.get("text").oninput();
  clientA.byId.get("text").dispatchEvent("input", {});
  await new Promise(r => setTimeout(r, 230));
  assert.equal(clientB.byId.get("text").value, "跨端匿名草稿第一句", "IME 组合期间不得覆盖输入");
  clientB.byId.get("text").dispatchEvent("compositionend", {});
  assert.equal(clientB.byId.get("text").value, "跨端匿名草稿第二版", "IME 结束后应平滑应用最新远端草稿");

  // 3. 客户端 B 发送消息 -> DELETE /api/exoskeleton/drafts -> 广播 cleared:true -> 客户端 A 自动清空
  clientB.byId.get("composer").requestSubmit();
  await new Promise(r => setTimeout(r, 80));
  assert.equal(draftStore.get("room:@all").draft, null);
  assert.equal(clientA.byId.get("text").value, "", "一端发送成功后另一端草稿须自动清空");

  // 4. 断连期间绝不禁用或清空 #text，离线输入的草稿在 SSE 重连（onopen）后自动回推服务端
  clientA.eventSources[0].onopen?.();
  draftApiOffline = true;
  clientA.eventSources[0].onerror?.();
  assert.equal(clientA.byId.get("text").disabled, false, "断连期间绝不能禁用输入框");
  clientA.byId.get("text").value = "断连期间离线续写的草稿";
  clientA.byId.get("text").oninput();
  clientA.byId.get("text").dispatchEvent("input", {});
  await new Promise(r => setTimeout(r, 220));
  assert.equal(clientA.byId.get("text").value, "断连期间离线续写的草稿");
  assert.equal(draftStore.get("room:@all").draft, null);

  draftApiOffline = false;
  clientA.eventSources[0].onopen?.();
  await new Promise(r => setTimeout(r, 80));
  assert.equal(draftStore.get("room:@all").draft?.text, "断连期间离线续写的草稿", "重连后应自动把断连期间本地更新的草稿回推服务端");
  clientA.dispose();
  clientB.dispose();
});

withFixture("常驻公共匿名马甲（Shared Anonymous Cloak）：Agent、机主与外部盲审全员共用，抹平真实指纹与广播侧信道，context 公开虚拟席位", async c => {
  const expectedAnon = roomAnonymousIdentity(c.wsA, c.home);

  // 1. 群内 Agent（Codex）传 anonymous: true 发言并点名 Antigravity 提出反向质疑
  c.codexSent.length = 0;
  c.relaySent.length = 0;
  const agentAnon = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cx1Sid,
    anonymous: true,
    mentionTargets: [c.ids.ag1],
    text: "反向质疑：当前缓存失效策略在并发写时可能读到脏值。",
    requestId: "cloak-agent-1",
    waitForDeliveries: true,
  });
  assert.equal(agentAnon.ok, true);
  assert.equal(agentAnon.message.from, expectedAnon.anonymousAlias);
  assert.equal(agentAnon.message.fromId, expectedAnon.anonymousId);
  assert.equal(agentAnon.message.broadcast, false);

  // 1a. 唤醒投递给 Antigravity 的正文不得泄露 Codex 身份、sessionId、hostId 或机主广播特征
  assert.equal(c.relaySent.length, 1);
  const agDelivered = JSON.stringify(c.relaySent[0]);
  assertZeroIdentityLeak(agDelivered, "Agent 匿名发言唤醒投递");
  assert.ok(!agDelivered.includes(c.sids.cx1Sid), "不得泄露发件 Agent 的 sessionId");
  assert.ok(!agDelivered.includes(c.ids.cx1), "不得泄露发件 Agent 的 participantId");
  assert.ok(!agDelivered.includes("Codex"), "不得泄露发件 Agent 的宿主或名称");
  assert.ok(!agDelivered.includes("【全员消息】"), "不得带机主专属【全员消息】广播特征");

  // 2. 未入群的外部盲审小模型借用公共匿名席（anonymousSeat: true）直接发言
  const blindGuest = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    actor: "blind-reviewer-mini",
    anonymousSeat: true,
    text: "外部盲审意见：建议补一组断网重连压测。",
    requestId: "cloak-guest-1",
    waitForDeliveries: true,
  });
  assert.equal(blindGuest.ok, true);
  assert.equal(blindGuest.message.from, expectedAnon.anonymousAlias);
  assert.equal(blindGuest.message.fromId, expectedAnon.anonymousId);
  assert.equal(blindGuest.message.broadcast, false);

  // 3. 其他 AI（Antigravity）读取 history 与 room_context：零真实发件人指纹、零广播侧信道、明确公开常驻虚拟席位
  const agHist = await c.room.run({ action: "history", workspaceDir: c.wsA, actor: "antigravity", sessionId: c.sids.ag1Sid });
  assert.equal(agHist.ok, true);
  const histStr = JSON.stringify(agHist);
  assertZeroIdentityLeak(histStr, "AI 读取含 Agent 与外部盲审匿名消息的 history");
  assert.ok(!histStr.includes("blind-reviewer-mini"), "history 不得泄露外部盲审调用方标识");
  assert.ok(!histStr.includes("全群消息"), "匿名消息不得带全群消息标题");
  const seenAgentMsg = agHist.messages.find(m => m.id === agentAnon.message.id);
  const seenGuestMsg = agHist.messages.find(m => m.id === blindGuest.message.id);
  assert.ok(seenAgentMsg && seenGuestMsg);
  assert.equal(seenAgentMsg.from, expectedAnon.anonymousAlias);
  assert.equal(seenGuestMsg.from, expectedAnon.anonymousAlias);
  assert.equal(seenAgentMsg.broadcast, false);
  assert.equal(seenGuestMsg.broadcast, false);
  assert.equal(agHist.participants.some(p => String(p.name || "").includes("blind-reviewer")), false, "外部盲审席不得混入常驻成员列表");

  const agCtx = await c.room.run({ action: "context", workspaceDir: c.wsA, actor: "antigravity", sessionId: c.sids.ag1Sid });
  assert.equal(agCtx.ok, true);
  assert.ok(agCtx.context.includes("公共匿名席"), "room_context 须公开展示常驻虚拟席位「公共匿名席」");
  assert.ok(agCtx.context.includes("群内所有成员、机主及外部盲审模型均可临时匿名发言"), "room_context 须说明全员与外部盲审均可共用");
  const recentPart = agCtx.context.slice(agCtx.context.indexOf("最近群消息"));
  assertZeroIdentityLeak(recentPart, "room_context 最近群消息段");

  // 4. 机主管理视图下，Agent 与外部盲审的公共匿名席消息不误标为 selfAnonymous: true
  const ownerHist = await c.room.run({ action: "history", workspaceDir: c.wsA });
  assert.equal(ownerHist.ok, true);
  assert.equal(ownerHist.sharedCloakSeat?.name, "公共匿名席");
  const ownerSeenAgentAnon = ownerHist.messages.find(m => m.id === agentAnon.message.id);
  const ownerSeenGuestAnon = ownerHist.messages.find(m => m.id === blindGuest.message.id);
  assert.equal(ownerSeenAgentAnon.self, false);
  assert.equal(ownerSeenAgentAnon.selfAnonymous, false);
  assert.equal(ownerSeenGuestAnon.self, false);
  assert.equal(ownerSeenGuestAnon.selfAnonymous, false);
});

withFixture("共享草稿 revision 版本校验防误清 + thread_view 缺根消息明确返回 { ok: false, error }", async c => {
  // 1. 窗口 A 同步草稿 (revision 1)，发送消息前窗口 B 输入新草稿 (revision 2)，窗口 A 带旧 revision 1 发送绝不覆盖窗口 B 新字
  const s1 = await c.room.run({ action: "draft_sync", workspaceDir: c.wsA, draftText: "窗口 A 待发草稿", draftClientId: "win-a" });
  assert.equal(s1.ok, true);
  assert.equal(s1.applied, true);
  assert.equal(s1.revision, 1);

  const s2 = await c.room.run({ action: "draft_sync", workspaceDir: c.wsA, draftText: "窗口 B 刚输入的新文字", expectedRevision: 1, draftClientId: "win-b" });
  assert.equal(s2.ok, true);
  assert.equal(s2.applied, true);
  assert.equal(s2.revision, 2);

  // 窗口 A 用过期 expectedRevision: 1 试图同步或清理均被安全拦截
  const staleSync = await c.room.run({ action: "draft_sync", workspaceDir: c.wsA, draftText: "过旧草稿", expectedRevision: 1, draftClientId: "win-a" });
  assert.equal(staleSync.ok, true);
  assert.equal(staleSync.applied, false);
  assert.equal(staleSync.stale, true);
  assert.equal(staleSync.revision, 2);

  const sendWithStaleRev = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    text: "窗口 A 待发草稿",
    draftRevision: 1,
    draftClientId: "win-a",
    requestId: "draft-rev-send-1",
  });
  assert.equal(sendWithStaleRev.ok, true);
  assert.equal(sendWithStaleRev.draftCleared, false);
  assert.equal(sendWithStaleRev.draftStale, true);
  assert.equal(sendWithStaleRev.latestDraft?.text, "窗口 B 刚输入的新文字");

  // 核对草稿依然完整保留窗口 B 的新文字；再用匹配的 revision 2 清理才能清掉
  const afterStale = await c.room.run({ action: "draft_get", workspaceDir: c.wsA });
  assert.equal(afterStale.draft?.text, "窗口 B 刚输入的新文字");
  const clearMatch = await c.room.run({ action: "draft_clear", workspaceDir: c.wsA, expectedRevision: 2, draftClientId: "win-b" });
  assert.equal(clearMatch.ok, true);
  assert.equal(clearMatch.cleared, true);
  assert.equal(clearMatch.revision, 3);
  const afterClear = await c.room.run({ action: "draft_get", workspaceDir: c.wsA });
  assert.equal(afterClear.draft, null);

  // 2. thread_view 查询不存在的根消息不再静默返回空数组，而是明确返回 { ok: false, error }
  const missingThread = await c.room.run({
    action: "thread_view",
    workspaceDir: c.wsA,
    rootMessageId: "room-nonexistent-9999",
  });
  assert.equal(missingThread.ok, false);
  assert.equal(missingThread.status, 404);
  assert.ok(typeof missingThread.error === "string" && missingThread.error.length > 0);
});
