// End-to-end regression tests for:
// 1. Per-message broadcast exclusion (`excludeParticipantIds`) with strict validation
// 2. Persistent per-member catchup watermarks across restarts
// 3. Three catchup triggers (A: piggyback on next wake with zero-leak anonymous digest;
//    B: missedDuringSkip on self send/pending/context; C: unmute missedCount + catchup_remind)
// 4. Frontend exclusion popover, unmute catchup banner, direct-view avatar click-to-mute,
//    and global avatar right-click context menu (@Ta / mute / catchup_remind / direct / copy / kick)
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import vm from "node:vm";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf, roomAnonymousIdentity } from "./project-room-feed.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();

function withFixture(name, fn) {
  test(name, async () => {
    const root = resolve(tmpdir());
    const home = mkdtempSync(join(root, "exo-room-skip-"));
    const wsA = join(home, "proj-skip");
    mkdirSync(wsA, { recursive: true });

    const agSid = randomUUID();
    const cxSid = randomUUID();
    const dshSid = "dsh-skip-01";
    const ids = {
      ag: keyOf("antigravity", agSid),
      cx: keyOf("codex", cxSid),
      dsh: keyOf("dsh", dshSid),
    };
    const sids = { agSid, cxSid, dshSid };
    const events = new Map([[wsA, []]]);
    const projects = [{ workspaceDir: wsA, name: "补读验证群", isActive: true }];
    const catalog = [
      { id: agSid, hostId: "antigravity", workspaceDir: wsA, title: "反重力主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: cxSid, hostId: "codex", workspaceDir: wsA, title: "Codex代码员", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: dshSid, hostId: "dsh", workspaceDir: wsA, title: "DSH试验台", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    ];

    const c = { home, wsA, ids, sids, catalog, events, relaySent: [], codexSent: [] };
    const facade = {
      listAllSessions: async ({ hostId }) => ({ ok: true, directoryComplete: true, sessions: c.catalog.filter(x => x.hostId === hostId) }),
      roomLetters: ws => c.relay.roomLetters(ws),
      getFullDelivery: args => c.relay.getFullDelivery(args),
      ackDelivery: args => c.relay.ackDelivery(args),
      sendToSession: async args => {
        c.relaySent.push(structuredClone(args));
        if (args.targetHostId === "dsh") {
          return { ok: true, ...args, deliveryStatus: "sent_live", deliveryId: "SD-dsh-" + randomBytes(4).toString("hex") };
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
          entryAvailable: true,
          listCodexMobile: async () => ({ ok: true, directoryComplete: true, sessions: c.catalog.filter(x => x.hostId === "codex") }),
          deliverCodexRoom: async payload => {
            c.codexSent.push(structuredClone(payload));
            return {
              ok: true,
              hostId: "codex",
              sessionId: payload.sessionId,
              workspaceDir: wsA,
              deliveryId: "SD-cx-" + randomBytes(4).toString("hex"),
              wakeState: "inserted",
              deliveryStatus: "inserted",
              completed: false,
            };
          },
          markCodexRoomConsumed: () => ({ updated: 0, deliveryIds: [] }),
        }),
        allowed: () => true,
        scriptPath: join(home, "exo-room.mjs"),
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

withFixture("1-3. 全群发临时排除 + 跳过期间含匿名消息 -> 下次联络搭便车补读提醒（零泄密）+ 跨重启水位推进清零", async c => {
  const allTargets = [c.ids.ag, c.ids.cx, c.ids.dsh];

  // 1a. 非法排除参数：未知成员 ID 必须报错 400 不静默放行
  const badExclude = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: allTargets,
    excludeParticipantIds: ["p-0000000000000000000000"],
    text: "应被拒绝",
    requestId: "excl-bad-1",
    waitForDeliveries: true,
  });
  assert.equal(badExclude.ok, false);
  assert.equal(badExclude.status, 400);

  // 非全群发传 excludeParticipantIds 也报错 400
  const nonBcastExclude = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.ag],
    excludeParticipantIds: [c.ids.cx],
    text: "非广播排除应被拒绝",
    requestId: "excl-bad-2",
  });
  assert.equal(nonBcastExclude.ok, false);
  assert.equal(nonBcastExclude.status, 400);

  // 1b. 单条全群发临时排除 Codex -> 只有反重力与 DSH 收到，Codex 精准被跳过并记账
  const m1 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: allTargets,
    excludeParticipantIds: [c.ids.cx],
    text: "第一条讨论：我们先定接口字段结构。",
    requestId: "excl-ok-1",
    waitForDeliveries: true,
  });
  assert.equal(m1.ok, true);
  assert.equal(c.codexSent.length, 0, "被临时排除的 Codex 不得收到投递");
  assert.equal(c.relaySent.length, 2, "其余两位成员应正常收到投递");
  assert.deepEqual(m1.skippedExcludedIds, [c.ids.cx]);
  assert.deepEqual(m1.skippedParticipantIds, [c.ids.cx]);
  assert.deepEqual(m1.message.skippedParticipantIds, [c.ids.cx]);

  // 2. 机主匿名全群发，同时再次排除 Codex（测试匿名消息混在跳过队列中）
  const expectedAnon = roomAnonymousIdentity(c.wsA, c.home);
  const m2 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: [c.ids.ag, c.ids.dsh],
    excludeParticipantIds: [c.ids.cx],
    anonymous: true,
    text: "盲评意见：第二套方案耦合更低，建议优先落地。",
    requestId: "excl-anon-2",
    waitForDeliveries: true,
  });
  assert.equal(m2.ok, true);
  assert.equal(c.codexSent.length, 0);

  // 重启服务后，水位与跳过账目仍完整
  c.restart();

  // 3a. 时机 A：下次显式 @ Codex 时，唤醒正文自动搭便车附带【补读提醒】与 2 条极简摘要，且匿名消息绝对零泄密！
  const m3 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.cx],
    anonymous: true,
    text: "现在可以回来一起看最终落地方案了。",
    requestId: "wake-piggyback-1",
    waitForDeliveries: true,
  });
  assert.equal(m3.ok, true);
  assert.equal(c.codexSent.length, 1);
  const wakeText = c.codexSent[0].text;
  assert.ok(
    wakeText.includes(`【补读提醒】你免打扰/被跳过期间，本群另有 2 条讨论未读（自 ${m1.message.id} 起）`),
    `唤醒正文须带补读提醒与起始消息 ID，实际：\n${wakeText}`,
  );
  assert.ok(wakeText.includes("第一条讨论：我们先定接口字段结构。"), "应附带第 1 条跳过消息极简摘要");
  assert.ok(wakeText.includes(`· ${expectedAnon.anonymousAlias}：盲评意见：第二套方案耦合更低`), "匿名消息摘要须使用匿名同伴代号");
  assert.ok(!wakeText.includes("盲评意见：第二套方案耦合更低") || !wakeText.includes("· 机主：盲评"), "匿名消息绝不能署名机主");
  // 特别验证整条匿名唤醒的脱敏红线：对匿名消息段不得出现 owner / selfAnonymous / anonymous
  assert.ok(!JSON.stringify(c.codexSent[0]).includes('"owner"'));
  assert.ok(!JSON.stringify(c.codexSent[0]).includes("selfAnonymous"));
  assert.ok(!JSON.stringify(c.codexSent[0]).includes("ownerAnonymous"));

  // 3b. 只有当成员真正调用 history 读完最新页后，水位才会推进清零！
  const histRead = await c.room.run({
    action: "history",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cxSid,
  });
  assert.equal(histRead.ok, true);

  // 跨重启验证水位持久化生效：再发一条新消息给 Codex，不再重复附带【补读提醒】
  c.restart();
  c.codexSent.length = 0;
  const m4 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    targets: [c.ids.cx],
    text: "确认补读完毕后继续推进。",
    requestId: "after-read-1",
    waitForDeliveries: true,
  });
  assert.equal(m4.ok, true);
  assert.equal(c.codexSent.length, 1);
  assert.ok(!c.codexSent[0].text.includes("【补读提醒】"), `读完 history 后不得再重复提醒，实际：\n${c.codexSent[0].text}`);
});

withFixture("4-5. 时机 B（成员主动 send/pending/context 返回 missedDuringSkip）与时机 C（取消静音返回 missedCount + catchup_remind 轻量定向提醒）", async c => {
  // 1. 将 Codex 设为免打扰
  const muted = await c.room.run({
    action: "mute_member",
    workspaceDir: c.wsA,
    participantId: c.ids.cx,
    muted: true,
  });
  assert.equal(muted.ok, true);
  assert.equal(muted.muted, true);

  // 2. 免打扰期间发 2 条全群消息（其中 1 条机主匿名）
  const s1 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: [c.ids.ag, c.ids.dsh],
    anonymous: true,
    text: "匿名盲评：这里缓存键需要加上群号。",
    requestId: "mute-skip-1",
    waitForDeliveries: true,
  });
  assert.equal(s1.ok, true);
  assert.deepEqual(s1.skippedMutedIds, [c.ids.cx]);
  assert.deepEqual(s1.skippedParticipantIds, [c.ids.cx]);
  assert.equal(c.codexSent.length, 0);

  const s2 = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    broadcast: true,
    targets: [c.ids.ag, c.ids.dsh],
    text: "另一条：已确认采用新端口方案。",
    requestId: "mute-skip-2",
    waitForDeliveries: true,
  });
  assert.equal(s2.ok, true);

  // 3. 时机 B：Codex 干完活直接调 pending / context / send（未先读 history），均附带 missedDuringSkip
  const cxPending = await c.room.run({
    action: "pending",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cxSid,
  });
  assert.equal(cxPending.ok, true);
  assert.equal(cxPending.missedDuringSkip?.count, 2);
  assert.equal(cxPending.missedDuringSkip?.firstMessageId, s1.message.id);

  const cxCtx = await c.room.run({
    action: "context",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cxSid,
  });
  assert.equal(cxCtx.ok, true);
  assert.equal(cxCtx.missedDuringSkip?.count, 2);
  assert.ok(cxCtx.context.includes("【补读提醒】"), `context 摘要须包含补读提醒：\n${cxCtx.context}`);
  assert.ok(cxCtx.context.includes(s1.message.id));

  const cxSend = await c.room.run({
    action: "send",
    workspaceDir: c.wsA,
    actor: "codex",
    sessionId: c.sids.cxSid,
    text: "我的子任务已经跑完了，回到群里报个到。",
    requestId: "cx-back-1",
    waitForDeliveries: true,
  });
  assert.equal(cxSend.ok, true);
  assert.equal(cxSend.missedDuringSkip?.count, 2);
  assert.equal(cxSend.missedDuringSkip?.firstMessageId, s1.message.id);

  // 4. 时机 C：机主取消免打扰 -> 返回 missedCount=2 与 firstMissedMessageId
  const unmuted = await c.room.run({
    action: "mute_member",
    workspaceDir: c.wsA,
    participantId: c.ids.cx,
    muted: false,
  });
  assert.equal(unmuted.ok, true);
  assert.equal(unmuted.muted, false);
  assert.equal(unmuted.missedCount, 2);
  assert.equal(unmuted.firstMissedMessageId, s1.message.id);

  // AI 不可越权调用 catchup_remind
  const aiTryRemind = await c.room.run({
    action: "catchup_remind",
    workspaceDir: c.wsA,
    participantId: c.ids.ag,
    actor: "codex",
    sessionId: c.sids.cxSid,
    requestId: "ai-try-remind",
  });
  assert.equal(aiTryRemind.ok, false);
  assert.equal(aiTryRemind.status, 403);

  // 5. 机主触发 catchup_remind -> 发出轻量定向补读唤醒（不制造多余群聊水消息，且匿名消息零泄密）
  const msgCountBefore = (await c.room.run({ action: "history", workspaceDir: c.wsA })).messages.length;
  const reminded = await c.room.run({
    action: "catchup_remind",
    workspaceDir: c.wsA,
    participantId: c.ids.cx,
    requestId: "remind-cx-1",
  });
  assert.equal(reminded.ok, true);
  assert.equal(reminded.reminded, true);
  assert.equal(reminded.missedCount, 2);
  assert.equal(reminded.firstMissedMessageId, s1.message.id);
  assert.equal(c.codexSent.length, 1);
  const remindBody = c.codexSent[0].text;
  assert.ok(remindBody.startsWith("【@你】机主 在「补读验证群」提醒你补读跳过期间的群讨论：\n"));
  assert.ok(remindBody.includes(`本群另有 2 条讨论未读（自 ${s1.message.id} 起）`));
  const expectedAnon = roomAnonymousIdentity(c.wsA, c.home);
  assert.ok(remindBody.includes(`· ${expectedAnon.anonymousAlias}：匿名盲评：这里缓存键需要加上群号。`));
  assert.ok(!remindBody.includes("· 机主：匿名盲评"));

  const msgCountAfter = (await c.room.run({ action: "history", workspaceDir: c.wsA })).messages.length;
  assert.equal(msgCountAfter, msgCountBefore, "catchup_remind 不得向群聊记录制造多余水消息");

  // 成员补读完 history 后，再调 catchup_remind 不再重复打扰
  await c.room.run({ action: "history", workspaceDir: c.wsA, actor: "codex", sessionId: c.sids.cxSid });
  const remindAgain = await c.room.run({
    action: "catchup_remind",
    workspaceDir: c.wsA,
    participantId: c.ids.cx,
    requestId: "remind-cx-2",
  });
  assert.equal(remindAgain.ok, true);
  assert.equal(remindAgain.reminded, false);
  assert.equal(remindAgain.missedCount, 0);
});

class MiniNode {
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
    this.scrollTop = 0;
    this.scrollHeight = 400;
    this.clientHeight = 400;
    this.options = [];
    this.eventListeners = new Map();
    this.onclick = null;
    this.onmousedown = null;
    this.oncontextmenu = null;
    this.onchange = null;
    this.oninput = null;
    this.onkeydown = null;
    this.onsubmit = null;
    this.onclose = null;
  }
  get isConnected() { return true; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() { const s = this.parentNode?.children; return s ? (s[s.indexOf(this) + 1] ?? null) : null; }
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
  replaceWith(node) { if (node === this) return; this.parentNode?.insertBefore(node, this); this.remove(); }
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
  get textContent() { return this.children.length ? this._text + this.children.map(c => c.textContent).join("") : this._text; }
  set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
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
        const t = new MiniNode("#text"); t.textContent = n; t.parentNode = this; this.children.push(t);
      } else if (n) {
        n.parentNode = this; this.children.push(n);
      }
    }
  }
  replaceChildren(...nodes) { this.children = []; this._text = ""; this.options = []; this.append(...nodes); }
  add(opt) { this.options.push(opt); this.append(opt); }
  showModal() { this.open = true; }
  close() { this.open = false; this.onclose?.(); this.dispatchEvent("close", {}); }
  focus() {}
  scrollIntoView() {}
  setSelectionRange() {}
  getBoundingClientRect() { return { top: 0, bottom: 200, width: 200, height: 200 }; }
  contains(other) { return other === this || this.children.some(c => c.contains(other)); }
  addEventListener(ev, fn) { const arr = this.eventListeners.get(ev) || []; arr.push(fn); this.eventListeners.set(ev, arr); }
  removeEventListener(ev, fn) { const arr = this.eventListeners.get(ev) || []; this.eventListeners.set(ev, arr.filter(f => f !== fn)); }
  dispatchEvent(ev, data = {}) {
    const type = typeof ev === "string" ? ev : ev?.type;
    const payload = typeof ev === "string" ? { type, preventDefault() { payload.defaultPrevented = true; }, stopPropagation() {}, defaultPrevented: false, ...data } : ev;
    for (const fn of this.eventListeners.get(type) || []) fn(payload);
    return payload;
  }
  click() {
    if (!this.disabled) {
      this.onclick?.({ preventDefault() {}, stopPropagation() {} });
      this.dispatchEvent("click", {});
    }
  }
  rightClick(clientX = 120, clientY = 160) {
    const ev = { clientX, clientY, preventDefault() { ev.defaultPrevented = true; }, stopPropagation() {}, defaultPrevented: false };
    this.oncontextmenu?.(ev);
    this.dispatchEvent("contextmenu", ev);
    return ev;
  }
  requestSubmit() { this.onsubmit?.({ preventDefault() {} }); }
  querySelectorAll(sel) {
    const out = [];
    const match = n => {
      if (sel === "button") return n.tagName === "BUTTON";
      if (sel === "input") return n.tagName === "INPUT";
      if (sel === "article[data-msg-id]") return n.tagName === "ARTICLE" && !!n.dataset.msgId;
      if (sel.startsWith(".")) return n.classList.contains(sel.slice(1));
      return n.tagName.toLowerCase() === sel.toLowerCase();
    };
    const walk = n => { for (const c of n.children) { if (match(c)) out.push(c); walk(c); } };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
}

test("6. 前端交互：全群发临时排除浮层与发完即清、取消免打扰温和补读提醒、成员详情页点头像一键静音、全局头像右键菜单与匿名保护", async () => {
  const html = renderProjectRoom();
  assert.ok(html.includes('id="excludeBtn"'));
  assert.ok(html.includes('id="excludePopup"'));
  assert.ok(html.includes('id="avatarContextMenu"'));
  assert.doesNotMatch(html, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write|setInterval)\b/);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);

  const scriptMatch = html.match(/<script>\((function projectRoomClient\(\)[\s\S]*?)\)\(\);\(function mobileReportClient/);
  assert.ok(scriptMatch);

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
    ["attachInput", "input"], ["attachBtn", "button"], ["pick", "button"], ["excludeBtn", "button"], ["excludePopup", "div"],
    ["anonBadgeBtn", "button"], ["count", "span"],
    ["send", "button"], ["sendSplitBtn", "button"], ["sendModeMenu", "div"],
    ["modeOptAll", "button"], ["modeOptSilent", "button"], ["modeOptAnonymous", "button"], ["modeOptAnonymousState", "span"],
    ["directView", "div"], ["backToRoom", "button"], ["directAvatar", "button"], ["directTitle", "h2"],
    ["directSub", "small"], ["reloadDirect", "button"], ["directBody", "div"],
    ["avatarContextMenu", "div"],
    ["roomDropOverlay", "div"], ["roomDropTitle", "div"], ["roomDropSub", "div"],
    ["dialog", "dialog"], ["caption", "h2"], ["cancel", "button"], ["explain", "p"],
    ["contextPreview", "div"], ["dialogFilters", "div"], ["people", "div"], ["confirm", "button"],
    ["attachmentViewerDialog", "dialog"], ["attViewerExt", "span"], ["attViewerTitle", "h3"], ["attViewerMeta", "span"],
    ["attViewerClose", "button"], ["attViewerBody", "div"], ["attViewerStatus", "span"], ["attViewerActions", "div"],
    ["reportPanel", "dialog"], ["thoughtPanel", "dialog"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"], ["embeddedReportBtn", "button"],
  ];
  for (const [id, tag] of ids) {
    const el = new MiniNode(tag);
    el.id = id;
    byId.set(id, el);
  }
  byId.get("excludePopup").hidden = true;
  byId.get("avatarContextMenu").hidden = true;
  byId.get("sendModeMenu").hidden = true;
  byId.get("roomMenu").hidden = true;
  byId.get("directView").hidden = true;
  byId.get("mode").value = "all";
  for (const v of ["all", "target", "silent"]) {
    const o = new MiniNode("option"); o.value = v; byId.get("mode").add(o);
  }

  const agId = keyOf("antigravity", randomUUID());
  const cxId = keyOf("codex", randomUUID());
  const dshId = keyOf("dsh", "dsh-ui-01");
  const ws = "group-uiskip01";
  let membersState = [
    { id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, muted: false, canSend: true, sessionHint: "ag-hint", recipientRef: "a".repeat(32) },
    { id: cxId, hostId: "codex", name: "Codex · 观察员", active: true, muted: false, missedSkippedCount: 2, canSend: true, sessionHint: "cx-hint", recipientRef: "b".repeat(32) },
    { id: dshId, hostId: "dsh", name: "DSH · 执行窗", active: true, muted: false, canSend: true, sessionHint: "dsh-hint", recipientRef: "c".repeat(32) },
  ];
  const msgsState = [
    { id: "m-anon-self", at: now(), kind: "group", from: "同伴 5510", fromId: "anon-5510", anonymous: true, anonymousId: "anon-5510", anonymousAlias: "同伴 5510", self: true, selfAnonymous: true, text: "匿名发言", targets: [] },
    { id: "m-cx-1", at: now(), kind: "group", from: "Codex · 观察员", fromId: cxId, text: "我先排查日志", targets: [] },
  ];

  const apiCalls = [];
  const fetchImpl = async (reqUrl, init) => {
    const u = String(reqUrl);
    if (u.includes("/mobile/report-desk")) return { ok: true, json: async () => ({ ok: true, devices: [], reports: [] }) };
    if (u.includes("/codex/background-receive")) return { ok: true, json: async () => ({ ok: true, enabled: true, running: true }) };
    const body = JSON.parse(init?.body || "{}");
    apiCalls.push(body);
    if (body.action === "projects") {
      return { ok: true, json: async () => ({ ok: true, projects: [{ workspaceDir: ws, title: "前端实测群", isCustomGroup: true }], directory: membersState }) };
    }
    if (body.action === "history") {
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, title: "前端实测群", isCustomGroup: true, recipientRefsSupported: true, participants: structuredClone(membersState), candidates: [], messages: structuredClone(msgsState) }) };
    }
    if (body.action === "conversation") {
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, participantId: body.participantId, conversation: { hostId: "codex", sessionId: "cx-full-sid", workspaceDir: "C:\\work\\demo", title: "观察员" } }) };
    }
    if (body.action === "mute_member") {
      const m = membersState.find(x => x.id === body.participantId);
      if (m) m.muted = body.muted;
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, participantId: body.participantId, muted: body.muted, ...(body.muted === false ? { missedCount: 2, firstMissedMessageId: "m-skip-1" } : {}) }) };
    }
    if (body.action === "catchup_remind") {
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, participantId: body.participantId, reminded: true, missedCount: 2 }) };
    }
    if (body.action === "kick") {
      membersState = membersState.filter(x => x.id !== body.participantId);
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, participantId: body.participantId, kicked: true }) };
    }
    if (body.action === "send") {
      const created = { id: "m-sent-" + apiCalls.length, at: now(), kind: "group", from: "机主", fromId: "owner", self: true, text: body.text, targets: [] };
      msgsState.push(created);
      return { ok: true, json: async () => ({ ok: true, workspaceDir: ws, message: created }) };
    }
    return { ok: true, json: async () => ({ ok: true }) };
  };

  const docListeners = new Map();
  const docObj = {
    documentElement: new MiniNode("html"),
    hidden: false,
    activeElement: null,
    getElementById: id => byId.get(id) ?? null,
    createElement: tag => new MiniNode(tag),
    createTextNode: t => { const n = new MiniNode("#text"); n.textContent = t; return n; },
    addEventListener: (ev, fn) => { const a = docListeners.get(ev) || []; a.push(fn); docListeners.set(ev, a); },
    removeEventListener: () => {},
  };
  const winObj = {
    location: { href: "http://127.0.0.1:18956/rooms?workspaceDir=" + encodeURIComponent(ws), origin: "http://127.0.0.1:18956" },
    innerWidth: 1200,
    innerHeight: 800,
    matchMedia: () => ({ matches: false }),
    addEventListener: () => {},
    fetch: fetchImpl,
  };
  winObj.self = winObj; winObj.top = winObj; winObj.parent = winObj;

  vm.runInNewContext(`(${scriptMatch[1]})();`, {
    window: winObj,
    document: docObj,
    location: winObj.location,
    history: { replaceState: () => {} },
    URL, URLSearchParams,
    Option: function Option(t, v) { const n = new MiniNode("option"); n.textContent = t; n.value = v; return n; },
    AbortController, AbortSignal,
    crypto: { randomUUID },
    fetch: fetchImpl,
    setTimeout: (fn, ms, ...rest) => { const t = setTimeout(fn, ms, ...rest); t.unref?.(); return t; },
    clearTimeout,
    getSelection: () => ({ toString: () => "" }),
    navigator: { clipboard: { writeText: async () => {} } },
    console,
  });

  const flush = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setTimeout(r, 12)); };
  await flush();

  // 1. 全群发临时排除某人 -> 按钮与计数清晰显示 -> 发完这一条自动清空临时排除
  assert.equal(byId.get("excludeBtn").hidden, false);
  assert.equal(byId.get("excludeBtn").textContent, "排除某人");
  byId.get("excludeBtn").click();
  assert.equal(byId.get("excludePopup").hidden, false);
  const exclBoxes = byId.get("excludePopup").querySelectorAll("input");
  assert.equal(exclBoxes.length, 3);
  exclBoxes[1].checked = true; // 临时排除 Codex
  exclBoxes[1].onchange();
  assert.equal(byId.get("excludeBtn").textContent, "已排除 1 人");
  assert.equal(byId.get("send").textContent, "通知其余 2 人");
  assert.ok(byId.get("count").textContent.includes("通知其余 2 人（本次排除 1 人）"));

  byId.get("text").value = "先不打扰 Codex，我们两位对齐一下";
  byId.get("text").oninput();
  byId.get("composer").requestSubmit();
  await flush();
  const sendCall = apiCalls.find(c => c.action === "send");
  assert.ok(sendCall);
  assert.equal(sendCall.broadcast, true);
  assert.deepEqual(sendCall.excludeParticipantIds, [cxId]);
  // 发完自动清空临时排除，恢复正常全群发
  assert.equal(byId.get("excludeBtn").textContent, "排除某人");
  assert.equal(byId.get("send").textContent, "通知全群 AI");

  // 2. 消息流头像右键：匿名自己的头像不得弹右键菜单；Codex 头像右键弹出完整菜单（@Ta / 静音 / 补读提醒 / 查看原会话定位 / 复制 / 移出）
  const articles = byId.get("list").querySelectorAll("article[data-msg-id]");
  const anonAv = articles[0].querySelector(".avatar-btn");
  anonAv.rightClick();
  assert.equal(byId.get("avatarContextMenu").hidden, true, "机主匿名消息头像绝不可弹右键管理菜单");

  const cxAv = articles[1].querySelector(".avatar-btn");
  cxAv.rightClick(220, 180);
  const ctxMenu = byId.get("avatarContextMenu");
  assert.equal(ctxMenu.hidden, false);
  const menuTexts = ctxMenu.querySelectorAll("button").map(b => b.textContent);
  assert.ok(menuTexts.some(t => t.includes("@Ta 点名说话")));
  assert.ok(menuTexts.some(t => t.includes("设为免打扰")));
  assert.ok(menuTexts.some(t => t.includes("发一条补读提醒（2 条）")));
  assert.ok(menuTexts.some(t => t.includes("查看原会话定位")));
  assert.ok(menuTexts.some(t => t.includes("移出群聊")));

  // 从右键菜单点击「@Ta 点名说话」自动带入输入框
  ctxMenu.querySelectorAll("button").find(b => b.textContent.includes("@Ta 点名说话")).click();
  assert.ok(byId.get("text").value.includes("@Codex"));
  assert.equal(ctxMenu.hidden, true);

  // 3. 左键点击消息头像进入成员详情页 -> 左键点击顶部头像一键静音 -> 再次左键点击取消免打扰并弹出温和「发补读提醒」按钮 -> 点击触发 catchup_remind
  cxAv.click();
  await flush();
  assert.equal(byId.get("directView").hidden, false);
  assert.equal(byId.get("chatView").hidden, true);

  // 左键点顶部头像 -> 静音
  byId.get("directAvatar").click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "mute_member" && c.participantId === cxId && c.muted === true));
  assert.equal(byId.get("directAvatar").classList.contains("is-muted"), true);
  assert.ok(byId.get("directSub").textContent.includes("已静音"));

  // 再次左键点顶部头像 -> 取消免打扰，顶部 notice 显示温和提示和「发补读提醒」按钮
  byId.get("directAvatar").click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "mute_member" && c.participantId === cxId && c.muted === false));
  assert.ok(byId.get("notice").textContent.includes("已取消"));
  assert.ok(byId.get("notice").textContent.includes("期间跳过了 2 条消息"));
  const remindBtn = byId.get("notice").querySelectorAll("button").find(b => b.textContent === "发补读提醒");
  assert.ok(remindBtn, "取消免打扰且有跳过消息时应展示温和的「发补读提醒」按钮");
  remindBtn.click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "catchup_remind" && c.participantId === cxId));

  // 4. 在成员详情页右键顶部头像 -> 菜单不应显示「查看原会话定位」，点击「移出群聊」弹出轻量确认框防误踢，确认后调用 kick
  byId.get("directAvatar").rightClick(140, 90);
  assert.equal(ctxMenu.hidden, false);
  const directMenuTexts = ctxMenu.querySelectorAll("button").map(b => b.textContent);
  assert.ok(!directMenuTexts.some(t => t.includes("查看原会话定位")), "详情页内右键菜单不应冗余出现「查看原会话定位」");
  ctxMenu.querySelectorAll("button").find(b => b.textContent === "移出群聊").click();
  assert.equal(byId.get("dialog").open, true, "右键菜单点移出应先弹轻量确认框防误踢");
  assert.equal(byId.get("caption").textContent, "确认移出群聊");
  byId.get("confirm").click();
  await flush();
  assert.ok(apiCalls.some(c => c.action === "kick" && c.participantId === cxId));
});
