// Package R3 regression tests: clean human-readable UI + zero-duplicate Antigravity delivery.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { renderProjectRoom } from "./project-room-page.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { renderCockpitViewHelpers } from "./cockpit-script-views.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { invocation, startReceiver } from "../shells/antigravity/sidecars/project-inbox/receiver.mjs";
import { testHostEnv } from "../scripts/test-support/host-env.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const hookPath = fileURLToPath(new URL("../shells/antigravity/hooks/exo-hook.mjs", import.meta.url));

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
    this.selectionStart = 0;
    this.selectionEnd = 0;
    this.scrollTop = 0;
    this.scrollHeight = 100;
    this.clientHeight = 100;
    this.src = "";
    this.alt = "";
    this.loading = "";
    this.files = [];
    this.eventListeners = new Map();
    this.options = [];
  }
  get isConnected() { return true; }
  get childNodes() { return this.children; }
  get firstChild() { return this.children[0] ?? null; }
  get nextSibling() {
    const siblings = this.parentNode?.children;
    return siblings?.[siblings.indexOf(this) + 1] ?? null;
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
    const setTokens = (arr) => { this._className = [...new Set(arr)].join(" "); };
    return {
      add: (...names) => setTokens([...tokens(), ...names]),
      remove: (...names) => setTokens(tokens().filter((t) => !names.includes(t))),
      contains: (name) => tokens().includes(name),
      toggle: (name, force) => {
        const has = tokens().includes(name);
        const want = force === undefined ? !has : Boolean(force);
        if (want) setTokens([...tokens(), name]);
        else setTokens(tokens().filter((t) => t !== name));
        return want;
      },
    };
  }
  get textContent() {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join("");
  }
  set textContent(v) {
    this.children = [];
    this._text = v == null ? "" : String(v);
  }
  setAttribute(name, val) {
    this.attrs.set(name, String(val));
    if (name === "id") this.id = String(val);
    if (name === "class") this._className = String(val);
    if (name === "href") this.href = String(val);
    if (name === "value") this.value = String(val);
    if (name.startsWith("data-")) {
      const camel = name.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = String(val);
    }
  }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  removeAttribute(name) { this.attrs.delete(name); }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === "string") {
        const t = new MiniNode("#text");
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
  close() { this.open = false; this.onclose?.(); }
  focus() {}
  scrollIntoView() {}
  getBoundingClientRect() { return { top: 0, bottom: 44, height: 44 }; }
  contains(other) { return other === this || this.children.some((c) => c.contains(other)); }
  addEventListener(event, fn) {
    const list = this.eventListeners.get(event) || [];
    list.push(fn);
    this.eventListeners.set(event, list);
  }
  removeEventListener(event, fn) {
    const list = this.eventListeners.get(event) || [];
    this.eventListeners.set(event, list.filter((f) => f !== fn));
  }
  dispatchEvent(event, ev = {}) {
    const payload = { preventDefault() {}, stopPropagation() {}, ...ev };
    for (const fn of this.eventListeners.get(event) || []) fn(payload);
  }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  click() {
    if (!this.disabled) {
      this.onclick?.({ preventDefault() {}, stopPropagation() {} });
      this.dispatchEvent("click", {});
    }
  }
  requestSubmit() { this.onsubmit?.({ preventDefault() {} }); }
  querySelectorAll(selector) {
    const out = [];
    const match = (node) => {
      if (selector === "button") return node.tagName === "BUTTON";
      if (selector === "article[data-msg-id]") return node.tagName === "ARTICLE" && !!node.dataset.msgId;
      if (selector === "details[data-fulltext]") return node.tagName === "DETAILS" && !!node.dataset.fulltext;
      if (selector === "details[data-tech-detail]") return node.tagName === "DETAILS" && !!node.dataset.techDetail;
      if (selector === "details[data-process-fold]") return node.tagName === "DETAILS" && !!node.dataset.processFold;
      if (selector === "details[data-receipt]") return node.tagName === "DETAILS" && "receipt" in node.dataset;
      if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
      return node.tagName.toLowerCase() === selector.toLowerCase();
    };
    const walk = (n) => {
      for (const c of n.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function createRoomDom(fetchImpl, href = "http://127.0.0.1:18956/rooms") {
  const byId = new Map();
  const reg = (id, tag = "div", init) => {
    const n = new MiniNode(tag);
    n.id = id;
    init?.(n);
    byId.set(id, n);
    return n;
  };
  reg("mode", "select", (s) => {
    for (const v of ["all", "", "target", "silent"]) {
      const o = new MiniNode("option");
      o.value = v;
      s.add(o);
    }
    s.value = "all";
  });
  for (const [id, tag] of [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"],
    ["sideScroll", "div"], ["allCount", "span"], ["channelAll", "div"], ["customCount", "span"],
    ["customChannels", "div"], ["createGroupBtn", "button"], ["projectCount", "span"],
    ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "span"], ["clock", "small"],
    ["roomMenuBtn", "button"], ["roomMenu", "div"], ["catchupBtn", "button"], ["catchupBar", "div"],
    ["workStatusBar", "div"], ["topCreateGroupBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
    ["embeddedReportBtn", "button"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"],
    ["roomUiUpdateBtn", "button"], ["members", "button"], ["invite", "button"], ["refresh", "button"],
    ["notice", "div"], ["feed", "div"], ["earlier", "button"], ["list", "div"], ["empty", "div"],
    ["composer", "form"], ["composerResizer", "div"], ["mentionPopup", "div"],
    ["reply", "div"], ["quote", "small"], ["replyModeToggle", "button"], ["cancelReply", "button"],
    ["directoryNotice", "div"], ["directoryText", "span"], ["retryDirectory", "button"],
    ["unknownMentionNotice", "div"], ["unknownMentionText", "span"], ["unknownMentionPick", "button"], ["unknownMentionForce", "button"],
    ["attachmentList", "div"], ["activeMentionsBar", "div"], ["attachInput", "input"], ["attachBtn", "button"],
    ["pick", "button"], ["text", "textarea"], ["count", "span"],
    ["send", "button"], ["sendSplitBtn", "button"], ["sendModeMenu", "div"],
    ["modeOptAll", "button"], ["modeOptSilent", "button"],
    ["directView", "div"], ["backToRoom", "button"], ["directAvatar", "span"],
    ["directTitle", "h2"], ["directSub", "small"], ["reloadDirect", "button"], ["directBody", "div"],
    ["dialog", "dialog"], ["caption", "h2"], ["cancel", "button"], ["explain", "p"],
    ["contextPreview", "div"], ["dialogFilters", "div"], ["people", "div"], ["confirm", "button"],
    ["reportPanel", "dialog"], ["reportDevice", "select"], ["reportSubject", "input"], ["reportBody", "textarea"],
    ["reportForm", "form"], ["reportQueue", "button"], ["reportReload", "button"], ["reportExit", "button"],
    ["reportAttach", "input"], ["reportOffer", "label"], ["reportOfferDetails", "details"],
    ["reportOfferInfo", "p"], ["reportOfferDigest", "code"], ["reportOfferLabel", "span"],
    ["reportNotice", "div"], ["reportDeviceInfo", "div"], ["reportRows", "div"],
    ["reportRelease", "p"], ["reportGuide", "details"], ["reportLength", "small"], ["reportJump", "nav"],
  ]) {
    if (!byId.has(id)) reg(id, tag);
  }
  byId.get("feed").append(byId.get("list"));
  byId.get("directView").hidden = true;
  byId.get("composer").hidden = true;
  const docEl = new MiniNode("html");
  const doc = {
    hidden: false,
    documentElement: docEl,
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new MiniNode(tag),
    createTextNode: (text) => { const n = new MiniNode("#text"); n.textContent = text; return n; },
    addEventListener() {},
    removeEventListener() {},
  };
  class OptionNode extends MiniNode {
    constructor(text = "", val = "") { super("option"); this.textContent = text; this.value = val; }
  }
  const win = {
    document: doc,
    location: { href, origin: new URL(href).origin, reload() {} },
    history: { replaceState() {} },
    URL,
    URLSearchParams,
    Option: OptionNode,
    AbortSignal,
    fetch: fetchImpl,
    crypto: { randomUUID: () => randomUUID() },
    navigator: { clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ toString: () => "" }),
    addEventListener() {},
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  win.globalThis = win;
  const html = renderProjectRoom();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch);
  vm.runInNewContext(scriptMatch[1], win, { filename: "r3-room.inline.js" });
  return {
    byId,
    flush: async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10)); },
  };
}

test("R3-1: 群聊页清理短 UUID 作者/引用、隐藏 T-xxxx/versionId/核对原件、过程日志默认收拢、保留用户正文报错与样品号且折叠长明细", async () => {
  const ws = "group-demo8899";
  const agId = "p-aaaaaaaaaaaaaaaaaaaaaa";
  const cxId = "p-bbbbbbbbbbbbbbbbbbbbbb";
  const now = new Date().toISOString();
  const longTechBody = [
    "结论：已完成路由拆分与缓存对齐，回归全部通过。",
    "影响范围：仅限群聊渲染与本地收件去重，不涉及外部接口。",
    "待确认：是否需要同步清理历史归档视图。",
    "```ts",
    "export const traceLine = '" + "x".repeat(480) + "';",
    "```",
  ].join("\n");

  const dom = createRoomDom(async (reqUrl, init) => {
    const ok = (data) => ({ ok: true, status: 200, json: async () => data });
    if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
    if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
    const body = init?.body ? JSON.parse(init.body) : {};
    if (body.action === "projects") {
      return ok({
        ok: true,
        projects: [{
          workspaceDir: ws,
          title: "研发总群 · group-demo8899",
          isCustomGroup: true,
          active: true,
          lastFrom: "反重力 · 11112222…aaaa",
          lastPreview: "结论已出",
        }],
        directory: [],
      });
    }
    if (body.action === "history") {
      return ok({
        ok: true,
        workspaceDir: ws,
        title: "研发总群 · group-demo8899",
        isCustomGroup: true,
        participants: [
          { id: agId, hostId: "antigravity", name: "反重力 · 主控窗口", sessionHint: "11112222…aaaa", active: true, canSend: true },
          { id: cxId, hostId: "codex", name: "Codex · 架构复核 · aaaa1111…bbbb", sessionHint: "aaaa1111…bbbb", active: true, canSend: true },
        ],
        candidates: [],
        messages: [
          {
            id: "m-owner-1",
            at: now,
            kind: "group",
            from: "机主",
            fromId: "owner",
            self: true,
            text: "请核查样品 11112222…aaaa 在工单 T-0082 下报 ECONNREFUSED 的原因，顺便核对 commit a1b2c3d4。",
            targets: [],
          },
          {
            id: "m-noise-1",
            at: now,
            kind: "claim",
            from: "反重力 · 11112222…aaaa",
            fromId: agId,
            text: "认领当前任务并开始排查",
            targets: [],
          },
          {
            id: "m-noise-2",
            at: now,
            kind: "system",
            from: "系统",
            fromId: "system",
            text: "已自动标读本条消息",
            targets: [],
          },
          {
            id: "m-noise-3",
            at: now,
            kind: "release",
            from: "Codex · aaaa1111…bbbb",
            fromId: cxId,
            text: "交还排查范围",
            targets: [],
          },
          {
            id: "m-val-1",
            at: now,
            kind: "group",
            from: "反重力 · 11112222…aaaa",
            fromId: agId,
            replyTo: "m-owner-1",
            ticketId: "T-0082",
            refVersionId: "pilot-1228-r1",
            record: { type: "submit", version: "pilot-1228-r1" },
            text: "已定位是端口未就绪导致，现已修复并复测通过。",
            detail: "文件：daemon/server.mjs:112-145\n校验：node --test 全部通过（14/14）",
            targets: [
              { id: cxId, name: "Codex · aaaa1111…bbbb", deliveryId: "SD-my77qly7-c5gt", status: "已签收", readConfirmed: true },
            ],
          },
          {
            id: "m-val-2",
            at: now,
            kind: "group",
            from: "Codex · aaaa1111…bbbb",
            fromId: cxId,
            replyTo: "room-99887766-5544-4333-8222-111111111111",
            text: longTechBody,
            targets: [],
          },
        ],
      });
    }
    return { ok: false, status: 404, json: async () => ({ ok: false }) };
  }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);

  await dom.flush();

  // 1. 群标题与侧栏无 group-xxxx / 短 UUID 暴露
  assert.equal(dom.byId.get("title").textContent, "研发总群");
  assert.ok(!dom.byId.get("customChannels").textContent.includes("11112222"));
  assert.ok(!dom.byId.get("customChannels").textContent.includes("group-demo8899"));
  assert.ok(!dom.byId.get("directRoster").textContent.includes("11112222"));
  assert.ok(!dom.byId.get("directRoster").textContent.includes("aaaa1111"));

  // 2. 连续 3 条过程日志（claim / system / release）归并折叠为一行默认收起的小灰提示
  const listEl = dom.byId.get("list");
  const folds = listEl.querySelectorAll("details[data-process-fold]");
  assert.equal(folds.length, 1);
  assert.equal(folds[0].open, false);
  assert.match(folds[0].textContent, /过程记录已收起（3 条） · 查看/);
  assert.ok(!folds[0].textContent.includes("11112222"));
  assert.ok(!folds[0].textContent.includes("aaaa1111"));

  // 3. 主消息流只正面呈现 3 条有价值对话（机主 + 反重力结论 + Codex 长回复）
  const articles = listEl.querySelectorAll("article[data-msg-id]");
  assert.equal(articles.length, 3);

  // 3a. 机主正文中的样品号/工单号/报错必须原样完整保留（绝不对用户正文做正则清洗）
  const ownerBody = articles[0].querySelector(".body").textContent;
  assert.ok(ownerBody.includes("11112222…aaaa"));
  assert.ok(ownerBody.includes("T-0082"));
  assert.ok(ownerBody.includes("ECONNREFUSED"));
  assert.ok(ownerBody.includes("a1b2c3d4"));

  // 3b. 反重力消息：作者显示最新可读名（无 11112222…aaaa），头部无 T-0082 / 版本 pilot-1228-r1，底部无 核对原件，回执无 SD-xxxx，附带可展开 m.detail
  const agMsg = articles[1];
  assert.equal(agMsg.querySelector(".msg-author").textContent, "反重力 · 主控窗口");
  assert.ok(!agMsg.textContent.includes("pilot-1228-r1"));
  assert.ok(!agMsg.textContent.includes("核对原件"));
  assert.ok(!agMsg.textContent.includes("SD-my77qly7-c5gt"));
  assert.ok(!agMsg.textContent.includes("aaaa1111"));
  // 头部本身不挂 T-0082（引用条里是机主原话，不应在头部出现 mono 工单号）
  assert.equal(agMsg.querySelectorAll(".mono").length, 0);
  const techDetail = agMsg.querySelector("details[data-tech-detail]");
  assert.ok(techDetail);
  assert.equal(techDetail.open, false);
  assert.match(techDetail.textContent, /查看技术细节/);
  assert.ok(techDetail.textContent.includes("daemon/server.mjs:112-145"));

  // 3c. Codex 长技术报文：作者清掉 aaaa1111…bbbb，引用较早消息不暴露 room-UUID，首屏收起露出核心人话结论、不糊代码墙
  const cxMsg = articles[2];
  assert.equal(cxMsg.querySelector(".msg-author").textContent, "Codex · 架构复核");
  const quoteText = cxMsg.querySelector(".quote-text").textContent;
  assert.equal(quoteText, "回复较早消息");
  assert.ok(!quoteText.includes("room-99887766"));
  const fullDetails = cxMsg.querySelector("details[data-fulltext]");
  assert.ok(fullDetails);
  assert.equal(fullDetails.open, false);
  const previewBody = cxMsg.querySelector(".body").textContent;
  assert.ok(previewBody.includes("结论：已完成路由拆分与缓存对齐"));
  assert.ok(!previewBody.includes("export const traceLine"));
});

test("R3-2: 工作台底栏隐藏 build xxxxxxx 散列且会话/项目展示零十六进制短 UUID 与系统编码", () => {
  const html = renderStandaloneHtml({
    version: "0.7.0",
    buildId: "deadbeef",
    apiPrefix: "/api/workbench-v2",
    workspaceDir: "C:\\work\\demo",
    port: 18956,
  });

  // 1. 常驻底栏 footer#bottomBar 内绝不裸露 build deadbeef 或十六进制构建散列
  const footerMatch = html.match(/<footer\b[^>]*id="bottomBar"[^>]*>([\s\S]*?)<\/footer>/);
  assert.ok(footerMatch);
  const footerHtml = footerMatch[1];
  assert.ok(!footerHtml.includes("build deadbeef"));
  assert.ok(!footerHtml.includes("deadbeef"));
  assert.ok(footerHtml.includes("本地核心运行中"));
  assert.ok(footerHtml.includes("&#8984;K 搜索"));
  assert.ok(footerHtml.includes('id="syncTime"'));

  // 2. 设置弹窗展示干净版本号，不向普通用户展示 build 散列
  const settingsMatch = html.match(/<div\b[^>]*id="settingsModal"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/);
  assert.ok(settingsMatch);
  assert.ok(settingsMatch[0].includes("v0.7.0"));
  assert.ok(settingsMatch[0].includes('class="ui-build-subtle hidden"'));

  // 3. 侧栏会话名与项目名清洗掉短 UUID / group-xxxx / SD-xxxx，撞名时绝不露 #hex6 后缀
  const helpersCode = renderCockpitViewHelpers();
  const box = { innerHTML: "" };
  const api = new Function(
    "state",
    "$",
    "escapeHtml",
    "sameWorkspace",
    "currentMobileConnection",
    `${helpersCode}
    return { sanitizeSessionDisplayTitle, cleanHumanWorkspaceName, renderSidebarSessions };`,
  )(
    {
      workspaces: [],
      workspacesOverview: null,
      capabilities: { connectedShells: [{ hostId: "codex", hostName: "Codex", connected: true }] },
      sessionHosts: [{
        hostId: "codex",
        hostName: "Codex",
        connected: true,
        sessions: [
          { sessionId: "aaaa1111-1111-4111-8111-11111111bbbb", title: "aaaa1111…bbbb" },
          { sessionId: "02b3b89c-2222-4222-8222-222222227160", title: "SD-my77qly7-c5gt" },
        ],
      }],
      mobileHosts: [],
      mobileStatus: { online: false },
      onboarding: { items: [] },
      surface: { taskGlass: { lanes: [] } },
      roomNeedsHuman: [],
    },
    (id) => (id === "sidebarSessionsBox" ? box : null),
    (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
    (a, b) => a === b,
    () => ({ deviceId: "", lost: false }),
  );

  assert.equal(api.sanitizeSessionDisplayTitle("反重力 · 11112222…aaaa", "antigravity", {}), "反重力");
  assert.equal(api.sanitizeSessionDisplayTitle("11112222…aaaa", "antigravity", {}), "反重力 · 活跃会话");
  assert.equal(api.cleanHumanWorkspaceName("group-ab12cd34", "group-ab12cd34"), "自建群聊");
  api.renderSidebarSessions();
  const visibleSidebarText = box.innerHTML.replace(/<[^>]+>/g, " ");
  assert.ok(visibleSidebarText.includes("Codex · 活跃会话 (会话 1)"));
  assert.ok(visibleSidebarText.includes("Codex · 活跃会话 (会话 2)"));
  assert.ok(!visibleSidebarText.includes("bbbb"));
  assert.ok(!visibleSidebarText.includes("7160"));
  assert.ok(!visibleSidebarText.includes("SD-my77qly7-c5gt"));
  assert.ok(!box.innerHTML.includes('data-session-title="aaaa1111'));
  assert.ok(!box.innerHTML.includes('data-session-title="SD-'));
});

test("R3-3: Antigravity receiver.mjs 无英文面单前缀且与 exo-hook.mjs 严格去重仅送达 1 次（含并发、4200 字截断及失败兜底）", async () => {
  const home = mkdtempSync(join(tmpdir(), "exo-r3-dedup-"));
  const ws = join(home, "proj");
  mkdirSync(join(ws, ".git"), { recursive: true });
  const sid = randomUUID();
  const runtimeFile = join(home, "runtime.json");
  const routes = new Map();
  let receiver = null;
  let core = null;
  let server = null;

  try {
    const json = (res, status, data) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(data));
    };
    server = createServer(async (req, res) => {
      const path = new URL(req.url, "http://127.0.0.1").pathname;
      const handler = routes.get(path);
      if (!handler) return json(res, 200, { ok: true });
      let raw = "";
      for await (const c of req) raw += c.toString("utf8");
      req.body = raw ? JSON.parse(raw) : {};
      await handler(req, res);
    });
    await new Promise((ok, fail) => { server.once("error", fail); server.listen(0, "127.0.0.1", ok); });
    const origin = `http://127.0.0.1:${server.address().port}`;
    writeFileSync(runtimeFile, JSON.stringify({ pid: process.pid, origin }), "utf8");

    core = mountSessionRelayRoutes(
      { register(d) { routes.set(d.path, d.handler); return () => routes.delete(d.path); } },
      {
        exoHome: home,
        readJsonBody: async (req) => req.body,
        sendJson: json,
        codexReturnEnabled: false,
        allowWake: () => ({ allowed: true }),
        getAntigravityApi: () => null,
        handoffInbox: { sendHandoff: async () => ({ ok: true, noteId: randomUUID() }) },
      },
    );

    const pushedPrompts = [];
    let deliverMode = "accept";
    const fakeCmd = join(home, "agentapi.exe");
    writeFileSync(fakeCmd, "", "utf8");
    receiver = await startReceiver({
      home,
      command: fakeCmd,
      deliver: async (cmd, d) => {
        if (deliverMode === "reject") return { state: "rejected", reason: "agentapi_nonzero" };
        const spec = invocation(cmd, d);
        pushedPrompts.push({ deliveryId: d.deliveryId, prompt: spec.args.at(-1) });
        return { state: "accepted", reason: "agentapi_exit_0" };
      },
    });

    const runHook = async (eventName = "PreInvocation") => {
      const env = testHostEnv(home, {
        EXOSKELETON_HOME: home,
        EXOSKELETON_RUNTIME_FILE: runtimeFile,
        EXOSKELETON_WORKSPACE: ws,
        ANTIGRAVITY_CONVERSATION_ID: sid,
      });
      const raw = await new Promise((ok, fail) => {
        const child = spawn(process.execPath, [hookPath, eventName], {
          env, cwd: ws, windowsHide: true, timeout: 8500, stdio: ["pipe", "pipe", "pipe"],
        });
        let out = "", err = "";
        child.on("error", fail);
        child.stdout.setEncoding("utf8");
        child.stdout.on("data", (c) => { out += c; });
        child.stderr.on("data", (c) => { err += c; });
        child.on("close", (code) => (code === 0 ? ok(out) : fail(Error(`hook exit ${code}: ${err}`))));
        child.stdin.end(JSON.stringify({ hookEventName: eventName, conversationId: sid, cwd: ws }));
      });
      const parsed = raw.trim() ? JSON.parse(raw.trim()) : {};
      return (parsed.injectSteps || []).map((s) => s.systemMessage?.systemMessage || "").join("\n");
    };

    // Case 1: 两条群聊消息同时通过 receiver.mjs 直达（含一条 4800 字会被 session-wake 截断到 4200 字的消息！）
    const shortMsg = "大家好，方案已定稿，按第二版推进即可。";
    const mediumLongMsg = "核心结论：请把大群噪声收起。\n" + "补充背景与验证细节。".repeat(480);
    assert.ok(mediumLongMsg.length > 4200 && mediumLongMsg.length < 7000);

    const [r1, r2] = await Promise.all([
      core.sendToSession({
        fromHost: "project-room", targetHostId: "antigravity", targetSessionId: sid,
        workspaceDir: ws, mode: "existing", wake: "existing", title: "项目群通知",
        idempotencyKey: "r3-k1", message: shortMsg,
      }),
      core.sendToSession({
        fromHost: "project-room", targetHostId: "antigravity", targetSessionId: sid,
        workspaceDir: ws, mode: "existing", wake: "existing", title: "项目群通知",
        idempotencyKey: "r3-k2", message: mediumLongMsg,
      }),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(pushedPrompts.length, 2);

    // 验证 receiver.mjs 直插正文零英文面单头
    const p1 = pushedPrompts.find((p) => p.deliveryId === r1.deliveryId).prompt;
    assert.equal(p1, shortMsg);
    assert.ok(!p1.includes("deliveryId="));
    assert.ok(!p1.includes("workspaceDir="));
    assert.ok(!p1.includes("from=project-room"));
    assert.ok(!p1.includes("[外骨骼来信直达"));

    // 验证每条都独立落盘 marker 文件（绝无并发覆盖）
    assert.equal(existsSync(join(home, "cache", "ag-pushed", `${r1.deliveryId}.json`)), true);
    assert.equal(existsSync(join(home, "cache", "ag-pushed", `${r2.deliveryId}.json`)), true);

    // 紧接着触发 PreInvocation hook：两条均已被 receiver.mjs 直达，hook 必须 100% 跳过不重复注入，并自动提交已读！
    const hookOut1 = await runHook("PreInvocation");
    assert.ok(!hookOut1.includes(shortMsg), "receiver 已直达的短消息不应被 hook 重复注入");
    assert.ok(!hookOut1.includes("核心结论：请把大群噪声收起"), "receiver 已直达的 4800 字截断消息不应被 hook 重复注入");
    assert.equal(core.getFullDelivery({ deliveryId: r1.deliveryId }).delivery.autoRead, true);
    assert.equal(core.getFullDelivery({ deliveryId: r2.deliveryId }).delivery.autoRead, true);

    // Case 2: 同正文不同 deliveryId 再次走队列，hook 也因同会话同 SHA-256 去重而不重复弹窗
    const dupBodyRes = await core.sendToSession({
      fromHost: "project-room", targetHostId: "antigravity", targetSessionId: sid,
      workspaceDir: ws, mode: "existing", wake: "queue", title: "项目群通知",
      idempotencyKey: "r3-k-dup-body", message: shortMsg,
    });
    assert.equal(dupBodyRes.ok, true);
    const hookOutDup = await runHook("PreInvocation");
    assert.ok(!hookOutDup.includes(shortMsg), "同会话同原文 SHA-256 在窗口内不应重复弹窗");

    // Case 3: receiver.mjs 直达失败（rejected）时，必须清除 in_flight marker，由 exo-hook.mjs 兜底恰好送达 1 次，且使用自然中文头无 project-room / SD- 机器头
    deliverMode = "reject";
    const fallbackText = "兜底测试：直达失败时由钩子稳妥送达一次。";
    const r3 = await core.sendToSession({
      fromHost: "project-room", targetHostId: "antigravity", targetSessionId: sid,
      workspaceDir: ws, mode: "existing", wake: "existing", title: "项目群通知",
      idempotencyKey: "r3-k3", message: fallbackText,
    });
    assert.equal(r3.ok, true);
    assert.equal(r3.wake.state, "rejected");
    assert.equal(existsSync(join(home, "cache", "ag-pushed", `${r3.deliveryId}.json`)), false);

    const hookOutFallback = await runHook("PreInvocation");
    assert.ok(hookOutFallback.includes(fallbackText), "直达失败时 hook 应兜底送达 1 次");
    assert.ok(!hookOutFallback.includes("project-room"), "hook 提示不应暴露英文 project-room");
    assert.ok(!hookOutFallback.includes(r3.deliveryId), "hook 普通消息头不应暴露 SD- 机器编号");
    assert.ok(!hookOutFallback.includes("[外骨骼来信 · 来自"), "hook 不应再贴旧双层快递面单头");
    // 二次触发 hook 不再重复注入
    const hookOutFallback2 = await runHook("PreInvocation");
    assert.ok(!hookOutFallback2.includes(fallbackText));
  } finally {
    receiver?.close();
    core?.dispose();
    if (server) {
      server.closeAllConnections?.();
      await new Promise((ok) => server.close(ok));
    }
    rmSync(home, { recursive: true, force: true, maxRetries: 4 });
  }
});
