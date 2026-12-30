import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { renderProjectRoom } from "./project-room-page.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { keyOf } from "./project-room-feed.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const tempDirs: string[] = [];
function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Minimal in-memory DOM harness for running the self-contained client script without external deps. */
class MiniNode {
  tagName: string;
  children: MiniNode[] = [];
  parentNode: MiniNode | null = null;
  attrs = new Map<string, string>();
  dataset: Record<string, string> = {};
  style: Record<string, string> = {};
  private _text = "";
  private _className = "";
  id = "";
  type = "";
  value = "";
  href = "";
  title = "";
  hidden = false;
  disabled = false;
  checked = false;
  open = false;
  selectionStart = 0;
  selectionEnd = 0;
  scrollTop = 0;
  scrollHeight = 100;
  clientHeight = 100;
  src = "";
  alt = "";
  loading = "";
  files: any[] = [];
  eventListeners = new Map<string, Array<(e?: any) => any>>();
  onclick: ((e?: any) => any) | null = null;
  onmousedown: ((e?: any) => any) | null = null;
  onchange: ((e?: any) => any) | null = null;
  oninput: ((e?: any) => any) | null = null;
  onkeydown: ((e?: any) => any) | null = null;
  onsubmit: ((e?: any) => any) | null = null;
  ontoggle: ((e?: any) => any) | null = null;
  oncancel: ((e?: any) => any) | null = null;
  onclose: ((e?: any) => any) | null = null;
  options: MiniNode[] = [];

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }

  get isConnected(): boolean {
    return true;
  }

  get childNodes(): MiniNode[] {
    return this.children;
  }

  get firstChild(): MiniNode | null {
    return this.children[0] ?? null;
  }

  get nextSibling(): MiniNode | null {
    const siblings = this.parentNode?.children;
    return siblings?.[siblings.indexOf(this) + 1] ?? null;
  }

  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    const i = p.children.indexOf(this);
    if (i >= 0) p.children.splice(i, 1);
    this.parentNode = null;
  }

  insertBefore(node: MiniNode, before: MiniNode | null): void {
    if (node === before) return;
    node.remove();
    const i = before ? this.children.indexOf(before) : this.children.length;
    if (i < 0) throw Error("Missing reference node");
    node.parentNode = this;
    this.children.splice(i, 0, node);
  }

  replaceWith(node: MiniNode): void {
    if (node === this) return;
    this.parentNode?.insertBefore(node, this);
    this.remove();
  }

  get className(): string {
    return this._className;
  }

  set className(v: string) {
    this._className = String(v || "");
  }

  get classList() {
    const tokens = () => this._className.split(/\s+/).filter(Boolean);
    const setTokens = (arr: string[]) => {
      this._className = [...new Set(arr)].join(" ");
    };
    return {
      add: (...names: string[]) => setTokens([...tokens(), ...names]),
      remove: (...names: string[]) => setTokens(tokens().filter((t) => !names.includes(t))),
      contains: (name: string) => tokens().includes(name),
      toggle: (name: string, force?: boolean) => {
        const has = tokens().includes(name);
        const want = force === undefined ? !has : Boolean(force);
        if (want) setTokens([...tokens(), name]);
        else setTokens(tokens().filter((t) => t !== name));
        return want;
      },
    };
  }

  get textContent(): string {
    if (this.children.length === 0) return this._text;
    return this._text + this.children.map((c) => c.textContent).join("");
  }

  set textContent(v: string) {
    this.children = [];
    this._text = v == null ? "" : String(v);
  }

  setAttribute(name: string, val: string): void {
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

  getAttribute(name: string): string | null {
    return this.attrs.has(name) ? this.attrs.get(name)! : null;
  }

  removeAttribute(name: string): void {
    this.attrs.delete(name);
  }

  append(...nodes: Array<MiniNode | string>): void {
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

  replaceChildren(...nodes: Array<MiniNode | string>): void {
    this.children = [];
    this._text = "";
    this.options = [];
    this.append(...nodes);
  }

  add(opt: MiniNode): void {
    this.options.push(opt);
    this.append(opt);
  }

  showModal(): void {
    this.open = true;
  }

  close(): void {
    this.open = false;
    this.onclose?.();
  }

  focus(): void {}
  scrollIntoView(): void {}
  getBoundingClientRect() {
    const h = Number.parseFloat(this.style.height || "") || 44;
    return { top: 0, bottom: h, height: h };
  }

  contains(other: any): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }

  addEventListener(event: string, fn: (e?: any) => any): void {
    const list = this.eventListeners.get(event) || [];
    list.push(fn);
    this.eventListeners.set(event, list);
  }

  removeEventListener(event: string, fn: (e?: any) => any): void {
    const list = this.eventListeners.get(event) || [];
    this.eventListeners.set(event, list.filter((f) => f !== fn));
  }

  dispatchEvent(event: string, ev: any = {}): void {
    const payload = { preventDefault() {}, stopPropagation() {}, ...ev };
    for (const fn of this.eventListeners.get(event) || []) fn(payload);
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  click(): void {
    if (!this.disabled) {
      this.onclick?.({ preventDefault() {}, stopPropagation() {} });
      this.dispatchEvent("click", {});
    }
  }

  requestSubmit(): void {
    this.onsubmit?.({ preventDefault() {} });
  }

  querySelectorAll(selector: string): MiniNode[] {
    const out: MiniNode[] = [];
    const match = (node: MiniNode): boolean => {
      if (selector === "button") return node.tagName === "BUTTON";
      if (selector === 'option[value="all"]') return node.tagName === "OPTION" && node.value === "all";
      if (selector === "details[open]") return node.tagName === "DETAILS" && node.open;
      if (selector === "article[data-msg-id]") return node.tagName === "ARTICLE" && !!node.dataset.msgId;
      if (selector === "details[data-fulltext]") return node.tagName === "DETAILS" && !!node.dataset.fulltext;
      if (selector === "details[data-fulltext][open]") return !!node.dataset.fulltext && node.open;
      if (selector === "details[data-receipt]") return node.tagName === "DETAILS" && "receipt" in node.dataset;
      if (selector === "details[data-receipt][open]") {
        return node.tagName === "DETAILS" && "receipt" in node.dataset && node.open;
      }
      if (selector.startsWith(".")) return node.classList.contains(selector.slice(1));
      if (selector.startsWith("[data-host-group=")) {
        const val = selector.slice(17, -1).replace(/^["']|["']$/g, "");
        return node.dataset.hostGroup === val;
      }
      return node.tagName.toLowerCase() === selector.toLowerCase();
    };
    const walk = (n: MiniNode) => {
      for (const c of n.children) {
        if (match(c)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }

  querySelector(selector: string): MiniNode | null {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function createDomSandbox(
  fetchImpl: (url: string, init?: any) => Promise<any>,
  href = "http://127.0.0.1:18956/rooms",
  opts: { eventSourceCtor?: any; parentSameOrigin?: boolean; enableAbortController?: boolean; onReload?: () => void } = {},
) {
  const byId = new Map<string, MiniNode>();
  const register = (id: string, tag = "div", init?: (n: MiniNode) => void) => {
    const n = new MiniNode(tag);
    n.id = id;
    init?.(n);
    byId.set(id, n);
    return n;
  };

  const docEl = new MiniNode("html");
  const mode = register("mode", "select", (s) => {
    for (const v of ["all", "", "target", "silent"]) {
      const o = new MiniNode("option");
      o.value = v;
      s.add(o);
    }
    s.value = "all";
  });

  // Register all elements referenced by projectRoomClient and mobileReportClient
  for (const [id, tag] of [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"],
    ["sideScroll", "div"], ["allCount", "span"], ["channelAll", "div"], ["projectCount", "span"],
    ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "span"], ["clock", "small"],
    ["roomMenuBtn", "button"], ["roomMenu", "div"], ["catchupBtn", "button"], ["catchupBar", "div"],
    ["workStatusBar", "div"], ["topCreateGroupBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
    ["embeddedReportBtn", "button"], ["embeddedRosterBtn", "button"], ["embeddedScrim", "div"],
    ["roomUiUpdateBtn", "button"],
    ["members", "button"], ["invite", "button"], ["refresh", "button"],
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
    if (!byId.has(id)) register(id, tag);
  }
  byId.get("directView")!.hidden = true;
  byId.get("composer")!.hidden = true;
  byId.get("roomMenu")!.hidden = true;
  byId.get("sendModeMenu")!.hidden = true;
  byId.get("mentionPopup")!.hidden = true;
  byId.get("attachmentList")!.hidden = true;
  byId.get("activeMentionsBar")!.hidden = true;
  byId.get("reply")!.hidden = true;
  byId.get("replyModeToggle")!.hidden = true;
  byId.get("unknownMentionNotice")!.hidden = true;
  byId.get("roomUiUpdateBtn")!.hidden = true;
  byId.get("home")!.href = "/";
  byId.get("team")!.href = "/team";
  void mode;
  byId.get("feed")!.append(byId.get("list")!);

  const listeners = new Map<string, Array<(ev?: any) => void>>();
  const doc = {
    hidden: false,
    documentElement: docEl,
    getElementById: (id: string) => byId.get(id) || null,
    createElement: (tag: string) => new MiniNode(tag),
    createTextNode: (text: string) => {
      const n = new MiniNode("#text");
      n.textContent = text;
      return n;
    },
    addEventListener: (event: string, fn: (ev?: any) => void) => {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
    removeEventListener: (event: string, fn: (ev?: any) => void) => {
      const list = listeners.get(event) || [];
      listeners.set(event, list.filter((f) => f !== fn));
    },
    dispatchEvent: (event: string, ev: any = {}) => {
      for (const fn of listeners.get(event) || []) fn(ev);
    },
  };

  class OptionNode extends MiniNode {
    constructor(text = "", val = "") {
      super("option");
      this.textContent = text;
      this.value = val;
    }
  }

  const storageMap = new Map<string, string>();
  const localStorageMock = {
    getItem: (k: string) => (storageMap.has(k) ? storageMap.get(k)! : null),
    setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
    removeItem: (k: string) => { storageMap.delete(k); },
  };

  const copied: string[] = [];
  const winListeners = new Map<string, Array<(ev: any) => void>>();
  const parentMessages: Array<{ data: any; targetOrigin: string }> = [];
  const win: any = {
    document: doc,
    location: { href, origin: new URL(href).origin, reload: () => { opts.onReload?.(); } },
    history: { replaceState() {} },
    localStorage: localStorageMock,
    URL,
    URLSearchParams,
    Option: OptionNode,
    AbortSignal,
    ...(opts.enableAbortController ? { AbortController } : {}),
    ...(opts.eventSourceCtor ? { EventSource: opts.eventSourceCtor } : {}),
    btoa: (s: string) => Buffer.from(s, "binary").toString("base64"),
    fetch: fetchImpl,
    crypto: { randomUUID: () => randomUUID() },
    navigator: { clipboard: { writeText: async (t: string) => { copied.push(t); } } },
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ toString: () => "" }),
    addEventListener: (event: string, fn: (ev: any) => void) => {
      const list = winListeners.get(event) || [];
      list.push(fn);
      winListeners.set(event, list);
    },
    parent: {
      ...(opts.parentSameOrigin ? { location: { origin: new URL(href).origin } } : {}),
      postMessage: (data: any, targetOrigin: string) => {
        parentMessages.push({ data, targetOrigin });
      },
    },
    setTimeout,
    clearTimeout,
  };
  win.window = win;
  win.globalThis = win;

  const html = renderProjectRoom();
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  expect(scriptMatch).toBeTruthy();
  vm.runInNewContext(scriptMatch![1], win, { filename: "project-room-page.inline.js" });

  return {
    byId,
    doc,
    win,
    storageMap,
    copied,
    parentMessages,
    dispatchMessage: (data: any, origin = new URL(href).origin) => {
      for (const fn of winListeners.get("message") || []) fn({ data, origin });
    },
    dispatchBeforeUnload: () => {
      for (const fn of winListeners.get("beforeunload") || []) fn({});
    },
    flush: async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10));
    },
  };
}

describe("project-room-page QQ-style dual-view UI & security invariants", () => {
  it("keeps an expanded reply in view when it rolls off the latest page and its receipt changes later", async () => {
    const workspaceDir = "@all";
    const original = { id: "room-" + randomUUID(), from: "校对", text: "排期核对\n".repeat(120), kind: "group" };
    const retained = { id: "room-" + randomUUID(), from: "同学", text: "第二条", targets: [] };
    const incoming = { ...retained, id: "room-" + randomUUID(), text: "最新回复" };
    const lookups: string[] = [];
    let headMoved = false, read = false;
    const dom = createDomSandbox(async (reqUrl, init) => {
      if (reqUrl === "/api/exoskeleton/codex/background-receive") {
        return { ok: false, status: 404, json: async () => ({ ok: false }) };
      }
      const q = JSON.parse(init.body);
      const reply = { ...original, targets: [{ id: "p1", name: "助手", readConfirmed: read, status: read ? "已读" : "已排队" }] };
      const ok = (values: unknown) => ({ ok: true, json: async () => values });
      if (q.action === "devices") return ok({ ok: true, devices: [] });
      if (q.action === "projects") return ok({ ok: true, projects: [{ workspaceDir, title: "总群" }] });
      if (q.messageId) lookups.push(q.messageId);
      return ok({ ok: true, workspaceDir, participants: [], candidates: [],
        messages: q.messageId ? [reply] : headMoved ? [retained, incoming] : [reply, retained] });
    });
    await dom.flush();
    const list = dom.byId.get("list")!;
    const body = () => list.querySelector("details[data-fulltext]")!;
    expect(list.textContent).toContain("已读 0/1");
    body().open = true;
    headMoved = true;
    dom.byId.get("refresh")!.click();
    await dom.flush();
    expect(list.textContent).toContain("最新回复");
    expect(body().open).toBe(true);
    const unchanged = list.children[1];
    read = true;
    dom.byId.get("refresh")!.click();
    await dom.flush();
    expect(list.textContent).toContain("已读 1/1");
    expect(body().open).toBe(true);
    expect(list.children[1]).toBe(unchanged);
    expect(list.children.map(n => n.dataset.msgId)).toEqual([original.id, retained.id, incoming.id]);
    expect(lookups.length).toBeGreaterThan(0);
    expect(new Set(lookups)).toEqual(new Set([original.id]));
  });

  it("renders the three-section sidebar, dual view, read-receipt & context preview markup with strict CSP safety", () => {
    const html = renderProjectRoom();

    // Left sidebar three distinct sections
    expect(html).toContain('data-section="all-room"');
    expect(html).toContain("全部活跃大群");
    expect(html).toContain('data-section="project-rooms"');
    expect(html).toContain("项目群聊");
    expect(html).toContain('data-section="direct-members"');
    expect(html).toContain("成员原会话单聊直达");

    // Host groups for direct view
    expect(html).toContain("Antigravity（反重力）");
    expect(html).toContain("Codex");
    expect(html).toContain("DSH");
    expect(html).toContain("手机（ShellMind）");

    // Dual view & navigation links
    expect(html).toContain('id="chatView"');
    expect(html).toContain('id="directView"');
    expect(html).toContain('id="backToRoom"');
    expect(html).toContain('id="home"');
    expect(html).toContain('href="/"');
    expect(html).toContain("返回主工作台");
    expect(html).toContain('id="team"');
    expect(html).toContain('href="/team"');
    expect(html).toContain("协作进度");
    expect(html).toContain('id="openReport"');
    expect(html).toContain('id="reportPanel"');

    // Differentiators: compact header menu, read receipts, invite context preview, floating @mention picker, attachments
    expect(html).toContain('id="invite"');
    expect(html).toContain("拉人进群");
    expect(html).toContain('id="roomMenuBtn"');
    expect(html).toContain("群设置");
    expect(html).toContain('id="roomMenu"');
    expect(html).toContain('id="contextPreview"');
    expect(html).toContain("加入即自动同步本群上下文摘要");
    expect(html).toContain("已读未回");
    expect(html).toContain("允许不回");
    expect(html).toContain('id="mentionPopup"');
    expect(html).toContain('id="composerResizer"');
    expect(html).toContain('id="attachBtn"');
    expect(html).toContain('id="sendSplitBtn"');
    expect(html).toContain("通知全群 AI");
    expect(html).toContain("不叫醒 AI（人聊 / 留备忘）");
    expect(html).toContain('placeholder="发消息，打 @ 选人，支持贴图/拖文件"');
    expect(html).not.toContain('id="mentionBar"');

    // Light & dark dual theme + embedded seamless mode + narrow screen responsive styles
    expect(html).toContain("prefers-color-scheme:dark");
    expect(html).toContain('data-theme="dark"');
    expect(html).toContain('html[data-embedded="1"]');
    expect(html).toContain('id="embeddedReportBtn"');
    expect(html).toContain("exo:theme");
    expect(html).toContain("exo:selectRoom");
    expect(html).toContain("@media(max-width:860px)");
    expect(html).toContain('id="themeToggle"');

    // Security & CSP hard lines: zero CDN, zero eval, zero setInterval, zero innerHTML, zero colored emoji
    expect(html).toContain('<meta name="referrer" content="no-referrer">');
    expect(html).not.toMatch(/\bsetInterval\b/);
    expect(html).not.toMatch(/\beval\s*\(/);
    expect(html).not.toMatch(/\bnew\s+Function\b/);
    expect(html).not.toMatch(/\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/);
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/\p{Extended_Pictographic}/u);

    // Inline script must parse cleanly with zero syntax errors
    const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
    expect(scriptMatch).toBeTruthy();
    expect(() => new vm.Script(scriptMatch![1])).not.toThrow();
  });

  it("supports end-to-end interactive flows: 3-section roster, real read receipts, invite context preview, quick @mention & direct view", async () => {
    const wsA = "C:\\work\\dsh-workbench-v2";
    const wsB = "C:\\work\\ChemSmith";
    const agId = keyOf("antigravity", "11111111-1111-4111-8111-111111111111");
    const codexId = keyOf("codex", "22222222-2222-4222-8222-222222222222");
    const dshId = keyOf("dsh", "dsh-session-01");
    const idleCodexId = keyOf("codex", "33333333-3333-4333-8333-333333333333");
    const refFor = (seed: string) => createHash("sha256").update(seed).digest("hex").slice(0, 32);

    const calls: Array<{ url: string; body: any }> = [];
    const fetchMock = async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      calls.push({ url, body });
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });

      if (url === "/api/exoskeleton/mobile/report-desk" && body.action === "devices") {
        return ok({
          ok: true,
          devices: [{
            deviceId: "dev-redmagic-998877",
            deviceName: "红魔 10 Pro+",
            verified: true,
            connected: true,
            appVersion: "4.2.7",
            lastVerifiedAt: "2026-12-25T07:30:00.000Z",
            canReport: true,
          }],
          reports: [],
        });
      }

      if (url === "/api/exoskeleton/project-room") {
        if (body.action === "projects") {
          return ok({
            ok: true,
            projects: [
              { workspaceDir: "@all", title: "全部活跃会话", active: false, memberCount: 3, activeCount: 2, unreadCount: 1, lastPreview: "全员同步进展" },
              { workspaceDir: wsA, title: "dsh-workbench-v2", active: true, memberCount: 3, activeCount: 2, unreadCount: 1, lastPreview: "核对已读回执" },
              { workspaceDir: wsB, title: "ChemSmith", active: false, memberCount: 1, activeCount: 0, unreadCount: 0, lastPreview: "反应机理草稿" },
            ],
            directory: [
              { id: agId, hostId: "antigravity", name: "反重力 · 主控窗口", sessionHint: "11111111…1111", active: true, canSend: true, projectName: "dsh-workbench-v2", workspaceDir: wsA, roomIds: ["@all", wsA] },
              { id: codexId, hostId: "codex", name: "Codex · 架构复核", sessionHint: "22222222…2222", active: true, canSend: true, projectName: "dsh-workbench-v2", workspaceDir: wsA, roomIds: ["@all", wsA] },
              { id: dshId, hostId: "dsh", name: "DSH · 执行窗", sessionHint: "dsh-sess…n-01", active: false, canSend: true, projectName: "dsh-workbench-v2", workspaceDir: wsA, roomIds: [wsA] },
              { id: idleCodexId, hostId: "codex", name: "Codex · ChemSmith 闲置窗", sessionHint: "33333333…3333", active: false, canSend: true, projectName: "ChemSmith", workspaceDir: wsB, roomIds: [wsB] },
            ],
          });
        }
        if (body.action === "history") {
          return ok({
            ok: true,
            workspaceDir: body.workspaceDir,
            title: body.workspaceDir === "@all" ? "全部活跃会话" : "dsh-workbench-v2",
            recipientRefsSupported: true,
            participants: [
              { id: agId, hostId: "antigravity", name: "反重力 · 主控窗口", sessionHint: "11111111…1111", active: true, canSend: true, projectName: "dsh-workbench-v2", recipientRef: refFor(agId) },
              { id: codexId, hostId: "codex", name: "Codex · 架构复核", sessionHint: "22222222…2222", active: true, canSend: true, projectName: "dsh-workbench-v2", recipientRef: refFor(codexId) },
              { id: dshId, hostId: "dsh", name: "DSH · 执行窗", sessionHint: "dsh-sess…n-01", active: false, canSend: true, projectName: "dsh-workbench-v2", recipientRef: refFor(dshId) },
            ],
            candidates: [
              { id: idleCodexId, hostId: "codex", name: "Codex · ChemSmith 闲置窗", sessionHint: "33333333…3333", active: false, canSend: true, projectName: "ChemSmith", recipientRef: refFor(idleCodexId) },
            ],
            pendingInvitations: [],
            messages: [
              {
                id: "room-m1",
                at: "2026-12-25T07:20:00.000Z",
                from: "机主",
                fromId: "owner",
                self: true,
                kind: "group",
                title: "全群消息",
                text: "请各位确认阶段 C2 界面方案，看过即可，无需强行回复。",
                broadcast: true,
                targets: [
                  { id: agId, name: "反重力 · 主控窗口", status: "已回复", readConfirmed: true, reply: "确认通过" },
                  { id: codexId, name: "Codex · 架构复核", status: "已签收", readConfirmed: true, ackSummary: "已读不回" },
                  { id: dshId, name: "DSH · 执行窗", status: "已排队", readConfirmed: false },
                ],
              },
            ],
          });
        }
        if (body.action === "context") {
          return ok({
            ok: true,
            workspaceDir: body.workspaceDir,
            context: "项目群 · dsh-workbench-v2\n\n群方向\n保持零外部依赖与真实已读回执。\n\n最近群消息\n请各位确认阶段 C2 界面方案。",
          });
        }
        if (body.action === "conversation") {
          return ok({
            ok: true,
            workspaceDir: body.workspaceDir,
            participantId: body.participantId,
            source: "session",
            otherWorkspace: false,
            conversation: {
              hostId: "codex",
              sessionId: "22222222-2222-4222-8222-222222222222",
              workspaceDir: wsA,
              title: "架构复核",
            },
          });
        }
        if (body.action === "join") {
          return ok({
            ok: true,
            partial: false,
            message: {
              id: "room-join-1",
              at: "2026-12-25T07:35:00.000Z",
              from: "机主",
              fromId: "owner",
              self: true,
              kind: "join",
              title: "邀请入群",
              text: "邀请 Codex · ChemSmith 闲置窗 加入本群，并交接当前上下文。",
              broadcast: false,
              targets: [{ id: idleCodexId, name: "Codex · ChemSmith 闲置窗", status: "已送达", readConfirmed: false }],
            },
          });
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: "not found" }) };
    };

    const dom = createDomSandbox(fetchMock, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(wsA)}`);
    await dom.flush();

    // 1. Left sidebar three sections rendered with counts & software groups
    expect(dom.byId.get("channelAll")!.textContent).toContain("全部活跃大群");
    expect(dom.byId.get("channels")!.textContent).toContain("dsh-workbench-v2");
    expect(dom.byId.get("channels")!.textContent).toContain("ChemSmith");
    expect(dom.byId.get("channels")!.textContent).toContain("3 人");
    expect(dom.byId.get("channels")!.textContent).toContain("1 未读");

    const rosterText = dom.byId.get("directRoster")!.textContent;
    expect(rosterText).toContain("Antigravity（反重力）");
    expect(rosterText).toContain("Codex");
    expect(rosterText).toContain("DSH");
    expect(rosterText).toContain("手机（ShellMind）");
    expect(rosterText).toContain("红魔 10 Pro+");

    // 2. Compact single-line read-receipt summary + expandable detail preserving read-without-reply
    const feedText = dom.byId.get("list")!.textContent;
    expect(feedText).toContain("已读 2/3 · 已回 1");
    expect(feedText).toContain("· 详情");
    expect(feedText).toContain("Codex · 架构复核 · 已读未回");
    expect(feedText).toContain("允许不回复");

    // 3. Floating @mention popup inserts @member and binds target recipient
    const textEl = dom.byId.get("text")!;
    textEl.value = "@cod";
    textEl.setSelectionRange(4, 4);
    textEl.oninput?.();
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    const mentionOpts = dom.byId.get("mentionPopup")!.querySelectorAll("button");
    expect(mentionOpts.length).toBe(1);
    mentionOpts[0].click();
    expect(dom.byId.get("mode")!.value).toBe("target");
    expect(textEl.value).toContain("@Codex · 架构复核 ");
    expect(dom.byId.get("send")!.textContent).toContain("发给 @");

    // 4. Invite flow fetches real room context preview & invokes join API
    expect(dom.byId.get("invite")!.textContent).toContain("拉人进群 (1)");
    dom.byId.get("invite")!.click();
    await dom.flush();
    expect(dom.byId.get("dialog")!.open).toBe(true);
    expect(calls.some((c) => c.body.action === "context" && c.body.workspaceDir === wsA)).toBe(true);
    expect(dom.byId.get("contextPreview")!.textContent).toContain("加入即自动同步本群上下文摘要");
    expect(dom.byId.get("contextPreview")!.textContent).toContain("保持零外部依赖与真实已读回执");

    const inviteButtons = dom.byId.get("people")!.querySelectorAll("button");
    expect(inviteButtons[0].textContent).toBe("拉入本群");
    inviteButtons[0].click();
    await dom.flush();
    expect(dom.byId.get("confirm")!.textContent).toBe("确认拉入并同步上下文");
    dom.byId.get("confirm")!.click();
    await dom.flush();
    expect(calls.some((c) => c.body.action === "join" && c.body.participantId === idleCodexId)).toBe(true);

    // 5. Clicking a member opens direct conversation view via action="conversation", and returning preserves chat view
    const codexGroup = dom.byId.get("directRoster")!.querySelector('[data-host-group="codex"]');
    expect(codexGroup).toBeTruthy();
    codexGroup!.querySelectorAll("button")[0].click();
    await dom.flush();
    expect(dom.byId.get("chatView")!.hidden).toBe(true);
    expect(dom.byId.get("directView")!.hidden).toBe(false);
    expect(calls.some((c) => c.body.action === "conversation" && c.body.participantId === codexId)).toBe(true);
    expect(dom.byId.get("directBody")!.textContent).toContain("22222222-2222-4222-8222-222222222222");
    expect(dom.byId.get("directBody")!.textContent).toContain("不会向该原会话发信");

    dom.byId.get("backToRoom")!.click();
    expect(dom.byId.get("chatView")!.hidden).toBe(false);
    expect(dom.byId.get("directView")!.hidden).toBe(true);
    expect(dom.byId.get("text")!.value).toContain("@Codex · 架构复核 ");
  });

  it("extends owner projects overview safely while keeping legacy projects and agent isolation intact", async () => {
    const home = makeTemp("exo-room-overview-");
    const wsA = join(home, "exo-app");
    const wsB = join(home, "chemsmith");
    mkdirSync(wsA);
    mkdirSync(wsB);

    const agSid = randomUUID();
    const codexSid = randomUUID();
    const agId = keyOf("antigravity", agSid);
    const codexId = keyOf("codex", codexSid);
    const nowIso = new Date().toISOString();

    const events = new Map<string, any[]>([
      [wsA, [{ id: randomUUID(), actor: "antigravity", kind: "sync", recordedAt: nowIso, data: { protocol: "exo.project-team.v1", participantSessionId: agSid, team: { action: "discuss", note: "甲群私有讨论" } } }]],
      [wsB, [{ id: randomUUID(), actor: "codex", kind: "sync", recordedAt: nowIso, data: { protocol: "exo.project-team.v1", participantSessionId: codexSid, team: { action: "discuss", note: "乙群私有配方" } } }]],
    ]);

    const relay = mountSessionRelayRoutes({ register: () => () => {} }, {
      exoHome: home,
      allowWake: () => ({ allowed: false }),
      getAntigravityApi: () => null,
      codexReturnEnabled: false,
    });
    try {
      const facade = {
        listAllSessions: async ({ hostId }: { hostId: string }) => ({
          sessions: hostId === "antigravity"
            ? [{ id: agSid, hostId: "antigravity", workspaceDir: wsA, title: "反重力主窗", updatedAt: nowIso, runState: "RUN_STATE_RUNNING" }]
            : [],
        }),
        roomLetters: (ws: string) => relay.roomLetters(ws),
        getFullDelivery: (args: any) => relay.getFullDelivery(args),
        ackDelivery: (args: any) => relay.ackDelivery(args),
        sendToSession: async (args: any) => relay.sendToSession({ ...args, wake: "queue" }),
      };

      const room = createProjectRoom({
        exoHome: home,
        workspaces: () => ({
          workspaces: [
            { workspaceDir: wsA, name: "exo-app", isActive: true },
            { workspaceDir: wsB, name: "chemsmith", isActive: false },
          ],
        }),
        getRelay: () => facade,
        getCodex: () => ({
          listCodexMobile: async () => ({
            sessions: [{ id: codexSid, hostId: "codex", workspaceDir: wsB, title: "Codex化学窗", updatedAt: nowIso, runState: "RUN_STATE_IDLE" }],
          }),
          sendCodexMobile: async (d: any) => ({ ok: true, hostId: "codex", sessionId: d.sessionId, deliveryId: randomUUID(), wakeState: "inserted" }),
        }),
        allowed: () => true,
        scriptPath: join(home, "exo-room.mjs"),
        resolveProject: async (workspaceDir: string) => ({
          workspaceDir,
          ok: true,
          kernel: {
            getState: () => ({ workspaceDir, blueprint: { nodes: [] } }),
            getChassis: () => ({
              timeline: {
                readAll: () => structuredClone(events.get(workspaceDir) || []),
                append: (e: any) => events.get(workspaceDir)!.push(structuredClone({ ...e, id: randomUUID(), recordedAt: nowIso })),
              },
            }),
          },
        }),
      });

      // Legacy owner projects call stays lean and backward-compatible
      const legacy = await room.run({ action: "projects" });
      expect(legacy.ok).toBe(true);
      expect(legacy.projects.map((p: any) => p.workspaceDir)).toEqual(["@all", wsA, wsB]);
      expect((legacy as any).directory).toBeUndefined();

      // Send one unread message to wsA so unreadCount increments accurately
      const sent = await room.run({ action: "send", workspaceDir: wsA, targets: [agId], text: "甲群待签收", requestId: "req-1" });
      expect(sent.ok).toBe(true);

      // Owner overview call returns member counts, unread receipt counts, and cross-host directory
      const overview: any = await room.run({ action: "projects", summary: "overview" });
      expect(overview.ok).toBe(true);
      const roomA = overview.projects.find((p: any) => p.workspaceDir === wsA);
      const roomAll = overview.projects.find((p: any) => p.workspaceDir === "@all");
      expect(roomA.memberCount).toBe(1);
      expect(roomA.unreadCount).toBe(1);
      expect(roomAll.lastPreview).not.toContain("甲群私有讨论");
      expect(roomAll.lastPreview).not.toContain("乙群私有配方");
      expect(overview.directory.some((p: any) => p.id === agId && p.hostId === "antigravity")).toBe(true);
      expect(overview.directory.some((p: any) => p.id === codexId && p.hostId === "codex")).toBe(true);

      // Agent passing summary:"overview" must NEVER receive owner directory or foreign projects
      const agentProjects: any = await room.run({ action: "projects", summary: "overview", actor: "antigravity", sessionId: agSid });
      expect(agentProjects.ok).toBe(true);
      expect(agentProjects.directory).toBeUndefined();
      expect(agentProjects.projects.some((p: any) => p.workspaceDir === wsB)).toBe(false);
    } finally {
      relay.dispose();
    }
  });

  it("serves GET /rooms with strict CSP headers from the live daemon", async () => {
    const root = makeTemp("exo-rooms-http-");
    const ws = join(root, "demo-project");
    mkdirSync(ws);
    const daemon = await startExoskeletonDaemon({
      isolated: true,
      disableHostProcessDiscovery: true,
      host: "127.0.0.1",
      port: 0,
      homeDir: join(root, "home"),
      workspaceDir: ws,
      legacyEndpointPath: null,
      aiDiscoveryOpts: { homeDir: root },
      discoveryPort: null,
    });
    try {
      const res = await fetch(`${daemon.origin}/rooms?workspaceDir=${encodeURIComponent(ws)}`);
      expect(res.status).toBe(200);
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(res.headers.get("referrer-policy")).toBe("no-referrer");
      const csp = res.headers.get("content-security-policy") || "";
      expect(csp).toContain("default-src 'none'");
      expect(csp).toContain("connect-src 'self'");
      expect(csp).toContain("img-src 'self'");
      expect(csp).toContain("base-uri 'none'");
      expect(csp).toContain("frame-ancestors 'self'");
      const body = await res.text();
      expect(body).toContain("全部活跃大群");
      expect(body).toContain("成员原会话单聊直达");
      expect(body).toContain("加入即自动同步本群上下文摘要");

      const overviewRes = await fetch(`${daemon.origin}/api/exoskeleton/project-room`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ action: "projects", summary: "overview" }),
      });
      expect(overviewRes.status).toBe(200);
      const overview = await overviewRes.json();
      expect(overview.ok).toBe(true);
      expect(Array.isArray(overview.projects)).toBe(true);
      expect(Array.isArray(overview.directory)).toBe(true);
    } finally {
      await daemon.close();
    }
  }, 30000);

  it("supports ?embedded=1 seamless mode, postMessage theme/room sync, and safe workspace switching without nested iframes", async () => {
    const wsA = "C:\\work\\dsh-workbench-v2";
    const wsB = "C:\\work\\ChemSmith";
    const codexId = keyOf("codex", "44444444-4444-4444-8444-444444444444");
    const historyCalls: string[] = [];

    const fetchMock = async (url: string, init?: any) => {
      const body = init?.body ? JSON.parse(init.body) : {};
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (url === "/api/exoskeleton/mobile/report-desk") {
        return ok({ ok: true, devices: [], reports: [] });
      }
      if (url === "/api/exoskeleton/project-room") {
        if (body.action === "projects") {
          return ok({
            ok: true,
            projects: [
              { workspaceDir: "@all", title: "全部活跃会话", active: false, memberCount: 1 },
              { workspaceDir: wsA, title: "外骨骼", active: true, memberCount: 1 },
              { workspaceDir: wsB, title: "ChemSmith", active: false, memberCount: 1 },
            ],
            directory: [
              { id: codexId, hostId: "codex", name: "Codex · 架构窗", sessionHint: "44444444…4444", active: true, canSend: true, projectName: "ChemSmith", workspaceDir: wsB, roomIds: [wsB] },
            ],
          });
        }
        if (body.action === "history") {
          historyCalls.push(body.workspaceDir);
          return ok({
            ok: true,
            workspaceDir: body.workspaceDir,
            title: body.workspaceDir === wsB ? "ChemSmith" : "外骨骼",
            participants: body.workspaceDir === wsB
              ? [{ id: codexId, hostId: "codex", name: "Codex · 架构窗", sessionHint: "44444444…4444", active: true, canSend: true, projectName: "ChemSmith", workspaceDir: wsB }]
              : [],
            candidates: [],
            pendingInvitations: [],
            messages: [],
          });
        }
        if (body.action === "conversation") {
          return ok({
            ok: true,
            workspaceDir: body.workspaceDir,
            participantId: body.participantId,
            conversation: { hostId: "codex", sessionId: "44444444-4444-4444-8444-444444444444", workspaceDir: wsB, title: "架构窗" },
          });
        }
      }
      return { ok: false, status: 404, json: async () => ({ ok: false, error: "not found" }) };
    };

    const dom = createDomSandbox(
      fetchMock,
      `http://127.0.0.1:18956/rooms?embedded=1&theme=dark&workspaceDir=${encodeURIComponent(wsA)}`,
    );
    await dom.flush();

    // Embedded flag & initial theme applied on documentElement
    expect(dom.doc.documentElement.getAttribute("data-embedded")).toBe("1");
    expect(dom.doc.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(dom.byId.get("title")!.textContent).toBe("外骨骼");

    // Cross-origin message must be ignored
    dom.dispatchMessage({ type: "exo:theme", theme: "light" }, "https://evil.example");
    expect(dom.doc.documentElement.getAttribute("data-theme")).toBe("dark");

    // Same-origin exo:theme updates theme immediately
    dom.dispatchMessage({ type: "exo:theme", theme: "light" }, "http://127.0.0.1:18956");
    expect(dom.doc.documentElement.getAttribute("data-theme")).toBe("light");

    // Same-origin exo:selectRoom switches to target project room without reloading iframe
    dom.dispatchMessage({ type: "exo:selectRoom", workspaceDir: wsB }, "http://127.0.0.1:18956");
    await dom.flush();
    expect(historyCalls).toContain(wsB);
    expect(dom.byId.get("title")!.textContent).toBe("ChemSmith");

    // Direct view button delegates workspace switch to host via postMessage instead of nested navigation
    const codexGroup = dom.byId.get("directRoster")!.querySelector('[data-host-group="codex"]');
    expect(codexGroup).toBeTruthy();
    codexGroup!.querySelectorAll("button")[0].click();
    await dom.flush();
    const switchBtn = dom.byId.get("directBody")!.querySelectorAll("button").find((b) => b.textContent === "在主工作台打开该项目");
    expect(switchBtn).toBeTruthy();
    switchBtn!.click();
    expect(dom.parentMessages).toEqual([
      { data: { type: "exo:switchWorkspace", workspaceDir: wsB }, targetOrigin: "http://127.0.0.1:18956" },
    ]);

    // Embedded report button forwards to report panel trigger
    let reportOpened = false;
    dom.byId.get("openReport")!.onclick = () => { reportOpened = true; };
    dom.byId.get("embeddedReportBtn")!.click();
    expect(reportOpened).toBe(true);

    // Unified --exo-* design tokens, single-column embedded roster toggle, non-wrapping badge
    const roomHtml = renderProjectRoom();
    expect(roomHtml).toContain("--exo-bg-canvas: #F8F7F4");
    expect(roomHtml).toContain("--exo-bg-canvas: #141513");
    expect(roomHtml).toContain('id="embeddedRosterBtn"');
    expect(roomHtml).toContain("white-space:nowrap;flex-shrink:0");
    expect(roomHtml).toContain("scrollbar-width:none");
  });

  it("fixes P0 reply recipient bug: clicking 回复 clears unrelated selection, targets author, supports 仅留群内 toggle and extra @mentions", async () => {
    const ws = "C:\\work\\dsh-workbench-v2";
    const agId = keyOf("antigravity", "aaaa1111-1111-4111-8111-111111111111");
    const codexId = keyOf("codex", "bbbb2222-2222-4222-8222-222222222222");
    const dshId = keyOf("dsh", "dsh-reply-01");
    const sentPayloads: any[] = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") {
        return ok({ ok: true, projects: [{ workspaceDir: ws, title: "工作台", active: true }], directory: [] });
      }
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "工作台",
          participants: [
            { id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true },
            { id: codexId, hostId: "codex", name: "Codex · 架构", active: true, canSend: true },
            { id: dshId, hostId: "dsh", name: "DSH · 执行", active: true, canSend: true },
          ],
          candidates: [],
          messages: [
            { id: "m-ag", at: "2026-12-28T07:00:00.000Z", from: "反重力 · 主控", fromId: agId, kind: "group", text: "方案 A 已整理", targets: [] },
            { id: "m-cx", at: "2026-12-28T07:01:00.000Z", from: "Codex · 架构", fromId: codexId, kind: "group", text: "请确认接口字段", targets: [] },
          ],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({
          ok: true,
          message: { id: "m-sent-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] },
        });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    // Pre-select an unrelated member via reply on m-ag first
    const articles = dom.byId.get("list")!.querySelectorAll("article[data-msg-id]");
    const replyAgBtn = articles[0].querySelectorAll("button").find((b) => b.textContent === "回复")!;
    const replyCxBtn = articles[1].querySelectorAll("button").find((b) => b.textContent === "回复")!;
    replyAgBtn.click();
    expect(dom.byId.get("quote")!.textContent).toContain("正在回复 @反重力 · 主控");

    // Now click 回复 on Codex's message: must immediately clear 反重力 and target ONLY Codex
    replyCxBtn.click();
    expect(dom.byId.get("reply")!.hidden).toBe(false);
    expect(dom.byId.get("quote")!.textContent).toContain("正在回复 @Codex · 架构");
    expect(dom.byId.get("replyModeToggle")!.hidden).toBe(false);
    expect(dom.byId.get("replyModeToggle")!.textContent).toBe("仅留群内");

    // Sending now notifies ONLY Codex (not 反重力, not broadcast)
    const textEl = dom.byId.get("text")!;
    textEl.value = "字段已确认";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[0].replyTo).toBe("m-cx");
    expect(sentPayloads[0].broadcast).toBeUndefined();
    expect(sentPayloads[0].targets).toEqual([codexId]);

    // Click 回复 on Codex again, toggle "仅留群内" -> sends shared discussion with NO wakeup targets
    replyCxBtn.click();
    dom.byId.get("replyModeToggle")!.click();
    expect(dom.byId.get("quote")!.textContent).toContain("仅留群内，不提醒");
    expect(dom.byId.get("send")!.textContent).toBe("仅留群不叫醒");
    expect(dom.byId.get("count")!.textContent).toBe("仅人聊/留备忘，不叫醒 AI");
    textEl.value = "记录一下供全员查阅";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[1].replyTo).toBe("m-cx");
    expect(sentPayloads[1].targets).toBeUndefined();
    expect(sentPayloads[1].broadcast).toBeUndefined();

    // Reply to Codex AND manually @DSH in text -> notifies ONLY [Codex, DSH]
    replyCxBtn.click();
    textEl.value = "请和 @DSH 一起核对";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[2].targets).toEqual([codexId, dshId]);
    expect(sentPayloads[2].broadcast).toBeUndefined();

    // Regression (Codex live check): pick @反重力 first (inserts "@反重力 · 主控 "), keep user prose, then click 回复 on Codex
    // -> must strip stale auto-inserted "@反重力 · 主控" while preserving prose and send ONLY to Codex!
    textEl.value = "@反";
    textEl.setSelectionRange(2, 2);
    textEl.oninput?.();
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    dom.byId.get("mentionPopup")!.querySelectorAll("button")[0].click();
    expect(textEl.value).toBe("@反重力 · 主控 ");
    textEl.value += "继续核对这份参数";
    textEl.oninput?.();
    replyCxBtn.click();
    expect(textEl.value).toBe("继续核对这份参数");
    expect(dom.byId.get("quote")!.textContent).toContain("正在回复 @Codex · 架构");
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[3].targets).toEqual([codexId]);
    expect(sentPayloads[3].text).toBe("继续核对这份参数");
    expect(sentPayloads[3].broadcast).toBeUndefined();
  });

  it("supports floating @mention fuzzy picker with keyboard nav, manual @name binding, default broadcast/silent toggle, and draggable resizer", async () => {
    const ws = "C:\\work\\ChemSmith";
    const chemId = keyOf("codex", "cccc3333-3333-4333-8333-333333333333");
    const agId = keyOf("antigravity", "dddd4444-4444-4444-8444-444444444444");
    const sentPayloads: any[] = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: ws, title: "化学群", active: true }], directory: [] });
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "化学群",
          participants: [
            { id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true, projectName: "dsh-workbench" },
            { id: chemId, hostId: "codex", name: "Codex · 化学助手", active: true, busy: true, canSend: true, projectName: "ChemSmith" },
          ],
          candidates: [],
          messages: [],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({ ok: true, message: { id: "m-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] } });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    const textEl = dom.byId.get("text")!;
    // 1. Default mode without @ is broadcast ("通知全群 AI")
    expect(dom.byId.get("send")!.textContent).toBe("通知全群 AI");
    textEl.value = "各位好";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[0].broadcast).toBe(true);
    expect(sentPayloads[0].targets).toEqual([agId, chemId]);

    // 2. Typing "@化学" opens floating mention picker filtered live; Enter inserts & binds real id
    textEl.value = "@化学";
    textEl.setSelectionRange(3, 3);
    textEl.oninput?.();
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    expect(dom.byId.get("mentionPopup")!.querySelectorAll("button").length).toBe(1);
    textEl.onkeydown?.({ key: "Enter", shiftKey: false, preventDefault() {} });
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(true);
    expect(textEl.value).toBe("@Codex · 化学助手 ");
    expect(dom.byId.get("send")!.textContent).toContain("(1人)");

    // 3. Manual "@codex" without clicking popup still binds real Codex recipient (no silent broadcast)
    textEl.value = "请 @codex 看下这条谱图";
    textEl.setSelectionRange(textEl.value.length, textEl.value.length);
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[1].broadcast).toBeUndefined();
    expect(sentPayloads[1].targets).toEqual([chemId]);

    // 4. Split toggle stays enabled & clickable even when textarea is empty (#send is disabled!)
    textEl.value = "";
    textEl.oninput?.();
    expect(dom.byId.get("send")!.disabled).toBe(true);
    expect(dom.byId.get("sendSplitBtn")!.disabled).toBe(false);
    dom.byId.get("sendSplitBtn")!.click();
    expect(dom.byId.get("sendModeMenu")!.hidden).toBe(false);
    dom.byId.get("modeOptSilent")!.click();
    expect(dom.byId.get("sendModeMenu")!.hidden).toBe(true);
    expect(dom.byId.get("send")!.textContent).toBe("仅留群不叫醒");
    expect(dom.byId.get("count")!.textContent).toBe("仅人聊/留备忘，不叫醒 AI");

    // 5. Regression (owner P0 live bug): clicking @ button must NOT flash-close after blur timer, bubbling, or refresh
    const pickBtn = dom.byId.get("pick")!;
    textEl.value = "";
    textEl.oninput?.();
    let defaultPrevented = false;
    let propagationStopped = false;
    pickBtn.onmousedown?.({
      preventDefault() { defaultPrevented = true; },
      stopPropagation() { propagationStopped = true; },
    });
    expect(defaultPrevented).toBe(true);
    expect(propagationStopped).toBe(true);
    // Even if blur fires right before click, clicking @ cancels blur close and keeps popup open past 250ms
    textEl.dispatchEvent("blur", {});
    let clickStopped = false;
    pickBtn.onclick?.({
      preventDefault() {},
      stopPropagation() { clickStopped = true; },
    });
    expect(clickStopped).toBe(true);
    expect(textEl.value).toBe("@");
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    expect(dom.byId.get("mentionPopup")!.querySelectorAll("button").length).toBe(2);
    // Simulate >220ms wait (beyond old 160ms blur timer) and an incoming refresh; popup MUST remain open!
    await new Promise((r) => setTimeout(r, 240));
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    expect(dom.byId.get("mentionPopup")!.querySelectorAll("button").length).toBe(2);
    // Escape closes it cleanly
    dom.doc.dispatchEvent("keydown", { key: "Escape" });
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(true);

    // 6. Draggable composer resizer clamps between 40px and 260px and persists to localStorage
    const resizer = dom.byId.get("composerResizer")!;
    textEl.style.height = "50px";
    resizer.dispatchEvent("mousedown", { button: 0, clientY: 500 });
    dom.doc.dispatchEvent("mousemove", { clientY: 380 });
    dom.doc.dispatchEvent("mouseup", {});
    expect(textEl.style.height).toBe("170px");
    expect(dom.storageMap.get("exo.room.composerHeight.v2")).toBe("170");
  });

  it("uploads pasted clipboard images & dropped files, allows image-only send, and renders inline attachment previews", async () => {
    const ws = "C:\\work\\dsh-workbench-v2";
    const agId = keyOf("antigravity", "eeee5555-5555-4555-8555-555555555555");
    const uploads: any[] = [];
    const sentPayloads: any[] = [];
    let historyMessages: any[] = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      if (reqUrl === "/api/exoskeleton/project-room/upload") {
        const payload = JSON.parse(init.body);
        uploads.push(payload);
        const isImg = String(payload.mime || "").startsWith("image/");
        return ok({
          ok: true,
          attachment: {
            id: "att-" + uploads.length,
            name: payload.name,
            kind: isImg ? "image" : "file",
            mime: payload.mime || "application/octet-stream",
            size: 2048,
            path: "C:\\exo\\room-uploads\\att-1" + (isImg ? ".png" : ".pdf"),
            url: "/api/exoskeleton/project-room/upload/att-test000" + uploads.length + (isImg ? ".png" : ".pdf"),
          },
        });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: ws, title: "附件群", active: true }], directory: [] });
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "附件群",
          participants: [{ id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true }],
          candidates: [],
          messages: historyMessages,
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        const msg = {
          id: "m-att-1",
          at: new Date().toISOString(),
          from: "机主",
          fromId: "owner",
          self: true,
          kind: "group",
          text: body.text || "[发送了 2 个附件：clip.png、spec.pdf]",
          attachments: body.attachments,
          targets: [{ id: agId, name: "反重力 · 主控", status: "已送达", readConfirmed: false }],
        };
        historyMessages = [msg];
        return ok({ ok: true, message: msg });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    const fakePng = { name: "clip.png", type: "image/png", size: 120, arrayBuffer: async () => Uint8Array.from([137, 80, 78, 71]).buffer };
    const fakePdf = { name: "spec.pdf", type: "application/pdf", size: 2048, arrayBuffer: async () => Uint8Array.from([37, 80, 68, 70]).buffer };

    // Paste image
    dom.byId.get("text")!.dispatchEvent("paste", {
      clipboardData: { items: [{ kind: "file", getAsFile: () => fakePng }], getData: () => "" },
    });
    // Drop PDF
    dom.byId.get("composer")!.dispatchEvent("drop", { dataTransfer: { files: [fakePdf] } });
    await dom.flush();

    expect(uploads.length).toBe(2);
    expect(uploads[0].name).toBe("clip.png");
    expect(uploads[1].name).toBe("spec.pdf");
    expect(dom.byId.get("attachmentList")!.hidden).toBe(false);
    expect(dom.byId.get("send")!.disabled).toBe(false);

    // Send with empty text (image/file-only message)
    dom.byId.get("text")!.value = "";
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();

    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0].text).toBe("");
    expect(sentPayloads[0].attachments).toHaveLength(2);
    expect(dom.byId.get("attachmentList")!.hidden).toBe(true);

    // Message list renders inline <img> preview & clickable file chip
    const imgs = dom.byId.get("list")!.querySelectorAll("img");
    expect(imgs.length).toBe(1);
    expect(imgs[0].src).toBe("/api/exoskeleton/project-room/upload/att-test0001.png");
    expect(dom.byId.get("list")!.textContent).toContain("spec.pdf");
  });

  it("isolates in-flight attachment uploads & pending attachments strictly by origin room across room switches", async () => {
    const wsA = "group-roomaaaa";
    const wsB = "group-roombbbb";
    const agId = keyOf("antigravity", "abab1111-1111-4111-8111-111111111111");
    let resolveDelayedUpload!: (v: any) => void;
    const sentPayloads: any[] = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      if (reqUrl === "/api/exoskeleton/project-room/upload") {
        return new Promise((resolve) => {
          resolveDelayedUpload = () => resolve(ok({
            ok: true,
            attachment: {
              id: "att-alpha-1",
              name: "alpha-only.txt",
              kind: "file",
              mime: "text/plain; charset=utf-8",
              size: 16,
              path: "C:\\exo\\room-uploads\\att-alpha-1.txt",
              url: "/api/exoskeleton/project-room/upload/att-alpha-1.txt",
            },
          }));
        });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") {
        return ok({
          ok: true,
          projects: [
            { workspaceDir: wsA, title: "甲试验群", isCustomGroup: true, active: true },
            { workspaceDir: wsB, title: "乙试验群", isCustomGroup: true, active: false },
          ],
          directory: [],
        });
      }
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: body.workspaceDir,
          title: body.workspaceDir === wsA ? "甲试验群" : "乙试验群",
          isCustomGroup: true,
          participants: [{ id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true }],
          candidates: [],
          messages: [],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({
          ok: true,
          message: { id: "m-sent-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] },
        });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(wsA)}`);
    await dom.flush();

    // 1. Start slow upload in Room A
    dom.byId.get("text")!.value = "仅供甲群的草稿";
    dom.byId.get("text")!.oninput?.();
    const alphaFile = { name: "alpha-only.txt", type: "text/plain", size: 16, arrayBuffer: async () => Uint8Array.from([97, 98, 99]).buffer };
    dom.byId.get("composer")!.dispatchEvent("drop", { dataTransfer: { files: [alphaFile] } });
    await dom.flush();
    expect(dom.byId.get("attachmentList")!.textContent).toContain("正在上传");

    // 2. Switch to Room B BEFORE Room A's upload completes
    dom.dispatchMessage({ type: "exo:selectRoom", workspaceDir: wsB }, "http://127.0.0.1:18956");
    await dom.flush();
    expect(dom.byId.get("title")!.textContent).toBe("乙试验群");
    expect(dom.byId.get("attachmentList")!.hidden).toBe(true);

    // 3. Complete Room A's delayed upload while user is editing Room B
    dom.byId.get("text")!.value = "仅属于乙群的文字";
    dom.byId.get("text")!.oninput?.();
    resolveDelayedUpload(null);
    await dom.flush();

    // Room B must NOT receive Room A's attachment in UI or send payload!
    expect(dom.byId.get("attachmentList")!.hidden).toBe(true);
    expect(dom.byId.get("attachmentList")!.textContent).toBe("");
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0].workspaceDir).toBe(wsB);
    expect(sentPayloads[0].attachments).toBeUndefined();

    // 4. Switch back to Room A -> alpha-only.txt & draft text are intact!
    dom.dispatchMessage({ type: "exo:selectRoom", workspaceDir: wsA }, "http://127.0.0.1:18956");
    await dom.flush();
    expect(dom.byId.get("text")!.value).toBe("仅供甲群的草稿");
    expect(dom.byId.get("attachmentList")!.hidden).toBe(false);
    expect(dom.byId.get("attachmentList")!.textContent).toContain("alpha-only.txt");
  });

  it("shows honest waiting_host copy without fake ETA and provides one-click 允许后台接收 for Codex", async () => {
    const ws = "C:\\work\\dsh-workbench-v2";
    const codexId = keyOf("codex", "ffff6666-6666-4666-8666-666666666666");
    let bgEnabled = false;
    const bgCalls: Array<{ method: string; body?: any }> = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") {
        const method = (init?.method || "GET").toUpperCase();
        const body = init?.body ? JSON.parse(init.body) : undefined;
        bgCalls.push({ method, body });
        if (method === "POST" && body?.action === "enable") {
          bgEnabled = true;
          return ok({ ok: true, enabled: true, running: false, restartRequired: true });
        }
        return ok({ ok: true, enabled: bgEnabled, running: false, restartRequired: bgEnabled });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: ws, title: "外骨骼", active: true }], directory: [] });
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "外骨骼",
          participants: [
            { id: codexId, hostId: "codex", name: "Codex · 架构窗", active: true, busy: false, typicalReplySec: 180, canSend: true },
          ],
          candidates: [],
          messages: [
            {
              id: "m-wait-1",
              at: new Date(Date.now() - 11_000).toISOString(),
              from: "机主",
              fromId: "owner",
              self: true,
              kind: "group",
              text: "请核对路由",
              targets: [
                { id: codexId, name: "Codex · 架构窗", status: "等待原会话接入", deliveryState: "waiting_host", readConfirmed: false },
              ],
            },
          ],
        });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    const listText = dom.byId.get("list")!.textContent;
    expect(listText).toContain("已发群里，尚未送进对方会话");
    expect(listText).not.toContain("按近期记录约");
    expect(listText).not.toContain("后回");

    const enableBtn = dom.byId.get("list")!.querySelectorAll("button").find((b) => b.textContent === "允许后台接收");
    expect(enableBtn).toBeTruthy();
    enableBtn!.click();
    await dom.flush();

    expect(bgCalls.some((c) => c.method === "POST" && c.body?.action === "enable")).toBe(true);
    expect(dom.byId.get("notice")!.textContent).toContain("已开启允许后台接收，方便时重开一次 Codex 桌面端即永久生效，不会打断当前对话");
    expect(dom.byId.get("list")!.textContent).toContain("已开启后台接收，下次重开 Codex 自动生效");
  });

  it("guards against cross-tab draft clobbering, zero-width empty send, Shift+Enter mention lock, IME compositionend Enter send, and renders 28px quote image thumbnails", async () => {
    const wsA = "group-guardaaa";
    const wsB = "group-guardbbb";
    const agId = keyOf("antigravity", "12121212-1212-4121-8121-121212121212");
    const sentPayloads: any[] = [];

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") {
        return ok({
          ok: true,
          projects: [
            { workspaceDir: wsA, title: "甲防护群", isCustomGroup: true, active: true },
            { workspaceDir: wsB, title: "乙防护群", isCustomGroup: true, active: false },
          ],
          directory: [],
        });
      }
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: body.workspaceDir,
          title: body.workspaceDir === wsA ? "甲防护群" : "乙防护群",
          isCustomGroup: true,
          participants: [{ id: agId, hostId: "antigravity", name: "反重力 · 主控", active: true, canSend: true }],
          candidates: [],
          messages: [
            {
              id: "m-img-src",
              at: "2026-12-28T07:00:00.000Z",
              from: "机主",
              fromId: "owner",
              self: true,
              kind: "group",
              text: "图一对比",
              attachments: [
                {
                  id: "att-q1",
                  name: "fig1.png",
                  kind: "image",
                  mime: "image/png",
                  size: 512,
                  url: "/api/exoskeleton/project-room/upload/att-quote01.png",
                },
              ],
              targets: [],
            },
            {
              id: "m-img-reply",
              at: "2026-12-28T07:01:00.000Z",
              from: "反重力 · 主控",
              fromId: agId,
              kind: "group",
              replyTo: "m-img-src",
              text: "已核对第一张图",
              targets: [],
            },
          ],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({ ok: true, message: { id: "m-s-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] } });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(wsA)}`);
    await dom.flush();

    // 1. Quote bubble renders 28px thumbnail for referenced image message
    const quoteThumb = dom.byId.get("list")!.querySelector(".quote-thumb");
    expect(quoteThumb).toBeTruthy();
    expect(quoteThumb!.src).toBe("/api/exoskeleton/project-room/upload/att-quote01.png");

    const textEl = dom.byId.get("text")!;
    // 2. Zero-width invisible characters keep #send disabled and block Enter broadcast
    textEl.value = "\u200b\u200c\ufeff";
    textEl.oninput?.();
    expect(dom.byId.get("send")!.disabled).toBe(true);
    textEl.onkeydown?.({ key: "Enter", shiftKey: false, preventDefault() {} });
    await dom.flush();
    expect(sentPayloads.length).toBe(0);

    // 3. Shift+Enter while @mention popup is open must NOT select highlighted member or send
    textEl.value = "@";
    textEl.setSelectionRange(1, 1);
    textEl.oninput?.();
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    let shiftPrevented = false;
    textEl.onkeydown?.({ key: "Enter", shiftKey: true, preventDefault() { shiftPrevented = true; } });
    expect(shiftPrevented).toBe(false);
    expect(dom.byId.get("mode")!.value).toBe("all");
    expect(sentPayloads.length).toBe(0);

    // 4. IME compositionend immediately followed by Enter(13) must NOT send and must NOT call preventDefault
    textEl.value = "草稿 确认";
    textEl.oninput?.();
    textEl.dispatchEvent("compositionstart", {});
    textEl.dispatchEvent("compositionend", {});
    let imePrevented = false;
    textEl.onkeydown?.({ key: "Enter", keyCode: 13, isComposing: false, shiftKey: false, preventDefault() { imePrevented = true; } });
    await dom.flush();
    expect(imePrevented).toBe(false);
    expect(sentPayloads.length).toBe(0);

    // 5. Per-room draft key isolation: another tab writes wsB draft; editing wsA must NOT clobber wsB
    dom.storageMap.set("exo.room.draft.v3:" + wsB, JSON.stringify({ text: "乙群来自另一标签页", targets: [], manualTargets: [], reply: null, replySilent: false, defaultSendMode: "all", attachments: [], mode: "all" }));
    textEl.value = "甲群最新草稿";
    textEl.oninput?.();
    // Switch to wsB reads fresh per-room key from localStorage
    dom.dispatchMessage({ type: "exo:selectRoom", workspaceDir: wsB }, "http://127.0.0.1:18956");
    await dom.flush();
    expect(textEl.value).toBe("乙群来自另一标签页");
    // Another tab updates wsB externally while this tab has NOT edited wsB; switching away must NOT overwrite wsB!
    dom.storageMap.set("exo.room.draft.v3:" + wsB, JSON.stringify({ text: "乙群更新后的稿子", targets: [], manualTargets: [], reply: null, replySilent: false, defaultSendMode: "all", attachments: [], mode: "all" }));
    dom.dispatchMessage({ type: "exo:selectRoom", workspaceDir: wsA }, "http://127.0.0.1:18956");
    await dom.flush();
    expect(JSON.parse(dom.storageMap.get("exo.room.draft.v3:" + wsB)!).text).toBe("乙群更新后的稿子");
    expect(textEl.value).toBe("甲群最新草稿");
  });

  it("fixes narrow #switch room selector, 1-char stripped core @mention, even-click @ cleanup, 0-byte upload pre-check, and duplicate host-pill dedup", async () => {
    const wsA = "group-qafixaaa";
    const wsB = "group-qafixbbb";
    const agId = keyOf("antigravity", "34343434-3434-4343-8343-343434343434");
    const cxId = keyOf("codex", "56565656-5656-4565-8565-565656565656");
    const sentPayloads: any[] = [];
    let uploadCalls = 0;

    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      if (reqUrl === "/api/exoskeleton/project-room/upload") {
        uploadCalls++;
        return ok({ ok: true, attachment: { id: "att-x", name: "x.txt", kind: "file", mime: "text/plain", size: 1, url: "/api/exoskeleton/project-room/upload/att-x.txt" } });
      }
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") {
        return ok({
          ok: true,
          projects: [
            { workspaceDir: wsA, title: "甲群", isCustomGroup: true, active: true },
            { workspaceDir: wsB, title: "乙群", isCustomGroup: true, active: false },
          ],
          directory: [],
        });
      }
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: body.workspaceDir,
          title: body.workspaceDir === wsA ? "甲群" : "乙群",
          isCustomGroup: true,
          participants: [
            { id: agId, hostId: "antigravity", name: "反重力 · 甲", active: true, canSend: true },
            { id: cxId, hostId: "codex", name: "Codex", active: true, canSend: true },
          ],
          candidates: [],
          messages: [
            { id: "m-same-host", at: "2026-12-28T07:00:00.000Z", from: "Codex", fromId: cxId, kind: "group", text: "同名测试", targets: [] },
            { id: "m-diff-host", at: "2026-12-28T07:01:00.000Z", from: "反重力 · 甲", fromId: agId, kind: "group", text: "带标题测试", targets: [] },
          ],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({ ok: true, message: { id: "m-s-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] } });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(wsA)}`);
    await dom.flush();

    // 1. P0 narrow #switch dropdown actually switches to wsB instead of snapping back to wsA
    const sw = dom.byId.get("switch")!;
    sw.value = wsB;
    sw.onchange?.({ target: sw });
    await dom.flush();
    expect(dom.byId.get("title")!.textContent).toBe("乙群");
    expect(sw.value).toBe(wsB);

    // 2. P1 single-char stripped core name "@甲 你好" binds 反重力 · 甲 instead of broadcasting
    const textEl = dom.byId.get("text")!;
    textEl.value = "@甲 你好";
    textEl.setSelectionRange(textEl.value.length, textEl.value.length);
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads[0].targets).toEqual([agId]);
    expect(sentPayloads[0].broadcast).toBeUndefined();

    // 3. P2 even-click on @ button closes popup AND removes orphan "@" so send stays disabled
    const pickBtn = dom.byId.get("pick")!;
    textEl.value = "";
    textEl.oninput?.();
    pickBtn.click();
    expect(textEl.value).toBe("@");
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(false);
    pickBtn.click();
    expect(dom.byId.get("mentionPopup")!.hidden).toBe(true);
    expect(textEl.value).toBe("");
    expect(dom.byId.get("send")!.disabled).toBe(true);

    // 4. P3 0-byte file pre-intercepted client-side without HTTP request
    const emptyFile = { name: "zero.txt", type: "text/plain", size: 0, arrayBuffer: async () => new ArrayBuffer(0) };
    dom.byId.get("composer")!.dispatchEvent("drop", { dataTransfer: { files: [emptyFile] } });
    await dom.flush();
    expect(uploadCalls).toBe(0);
    expect(dom.byId.get("notice")!.textContent).toBe("文件为空（0 字节），未上传。");

    // 5. P3 duplicate host-pill omitted when author equals host short name ("Codex"), kept for "反重力 · 甲"
    const articles = dom.byId.get("list")!.querySelectorAll("article[data-msg-id]");
    expect(articles[0].querySelectorAll(".host-pill").length).toBe(0);
    expect(articles[1].querySelectorAll(".host-pill").length).toBe(1);
  });

  it("binds duplicate/truncated member names uniquely by ID and blocks unintended broadcast on unknown @mention while allowing emails & code", async () => {
    const ws = "group-alias001";
    const sentPayloads: any[] = [];
    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: ws, title: "撞名验证群", isCustomGroup: true, active: true }], directory: [] });
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "撞名验证群",
          isCustomGroup: true,
          participants: [
            { id: "p1", hostId: "antigravity", name: "反重力 · 同名", sessionHint: "一组", active: true, canSend: true },
            { id: "p2", hostId: "codex", name: "Codex · 校对", sessionHint: "校对", active: true, canSend: true },
            { id: "p3", hostId: "antigravity", name: "反重力 · 同名", sessionHint: "二组", active: true, canSend: true },
          ],
          candidates: [],
          messages: [],
        });
      }
      if (body.action === "send") {
        sentPayloads.push(body);
        return ok({ ok: true, message: { id: "m-a-" + sentPayloads.length, at: new Date().toISOString(), from: "机主", fromId: "owner", self: true, kind: "group", text: body.text, targets: [] } });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    const textEl = dom.byId.get("text")!;
    // 1. Duplicate names show differentiated suffixes in popup, clicking 3rd option sends ONLY to ["p3"] (never ["p3", "p1"])
    textEl.value = "@";
    textEl.setSelectionRange(1, 1);
    textEl.oninput?.();
    const opts = dom.byId.get("mentionPopup")!.querySelectorAll("button");
    expect(opts.length).toBe(3);
    expect(opts[0].textContent).toContain("一组");
    expect(opts[2].textContent).toContain("二组");
    opts[2].click();
    textEl.value += "请只核对编号";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads.length).toBe(1);
    expect(sentPayloads[0].targets).toEqual(["p3"]);
    expect(sentPayloads[0].broadcast).toBeUndefined();

    // 2. Unknown @mention blocks broadcast and shows inline prompt; clicking force allows broadcast
    textEl.value = "@并不存在的收件人 请只给这位看";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads.length).toBe(1);
    expect(dom.byId.get("unknownMentionNotice")!.hidden).toBe(false);
    expect(dom.byId.get("unknownMentionText")!.textContent).toContain("@并不存在的收件人");

    dom.byId.get("unknownMentionForce")!.click();
    await dom.flush();
    expect(sentPayloads.length).toBe(2);
    expect(sentPayloads[1].broadcast).toBe(true);
    expect(dom.byId.get("unknownMentionNotice")!.hidden).toBe(true);

    // 3. Normal email & inline code @decorator are NOT blocked
    textEl.value = "联系 alice@example.com 并检查 `@decorator` 语法";
    textEl.oninput?.();
    dom.byId.get("composer")!.requestSubmit();
    await dom.flush();
    expect(sentPayloads.length).toBe(3);
    expect(sentPayloads[2].broadcast).toBe(true);
  });

  it("shows disambiguation suffix inline on message author names when members share a name or 17-char prefix, while keeping unique authors unchanged", async () => {
    const ws = "group-author-disambig-001";
    const longPrefix = "反重力 · 同样超长前缀成员名称一二三";
    const now = new Date().toISOString();
    const dom = createDomSandbox(async (reqUrl, init) => {
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
      if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
      if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
      const body = init?.body ? JSON.parse(init.body) : {};
      if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: ws, title: "行内撞名区分群", isCustomGroup: true, active: true }], directory: [] });
      if (body.action === "history") {
        return ok({
          ok: true,
          workspaceDir: ws,
          title: "行内撞名区分群",
          isCustomGroup: true,
          participants: [
            { id: "p1", hostId: "antigravity", name: "反重力 · 同名", sessionHint: "一组", active: true, canSend: true },
            { id: "p2", hostId: "codex", name: "Codex · 校对", sessionHint: "校对", active: true, canSend: true },
            { id: "p3", hostId: "antigravity", name: "反重力 · 同名", sessionHint: "二组", active: true, canSend: true },
            { id: "p4", hostId: "dsh", name: longPrefix + "甲端服务", sessionHint: "", active: true, canSend: true },
            { id: "p5", hostId: "dsh", name: longPrefix + "乙端服务", sessionHint: "", active: true, canSend: true },
          ],
          candidates: [],
          messages: [
            { id: "m1", at: now, kind: "group", from: "反重力 · 同名", fromId: "p1", text: "一组的进度更新", targets: [] },
            { id: "m2", at: now, kind: "group", from: "反重力 · 同名", fromId: "p3", text: "二组的进度更新", targets: [] },
            { id: "m3", at: now, kind: "group", from: "Codex · 校对", fromId: "p2", text: "无撞名正常发言", targets: [] },
            { id: "m4", at: now, kind: "group", from: longPrefix + "甲端服务", fromId: "p4", text: "前17字撞名甲", targets: [] },
            { id: "m5", at: now, kind: "group", from: longPrefix + "乙端服务", fromId: "p5", text: "前17字撞名乙", targets: [] },
            { id: "m6", at: now, kind: "group", from: "机主", fromId: "owner", self: true, text: "收到", targets: [] },
          ],
        });
      }
      return { ok: false, status: 404, json: async () => ({ ok: false }) };
    }, `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`);
    await dom.flush();

    const articles = dom.byId.get("list")!.querySelectorAll("article[data-msg-id]");
    expect(articles.length).toBe(6);
    const authorOf = (idx: number) => articles[idx].querySelector(".msg-author")?.textContent;

    // Duplicate exact names show matching disambiguation suffix inline
    expect(authorOf(0)).toBe("反重力 · 同名（一组）");
    expect(authorOf(1)).toBe("反重力 · 同名（二组）");
    // Unique member keeps exact original author name without suffix
    expect(authorOf(2)).toBe("Codex · 校对");
    // Shared 17-char prefix members show differentiated tail suffix inline
    expect(authorOf(3)).toContain("甲端服务");
    expect(authorOf(4)).toContain("乙端服务");
    expect(authorOf(3)).not.toBe(authorOf(4));
    // Owner keeps original label
    expect(authorOf(5)).toBe("机主");
  });

  it("D4: reuses parent SSE when same-origin embedded, cancels stale reads via AbortController, auto-renews recipientRefs, flushes on reportPanel close, shows >4 live overflow, and auto-reloads seamlessly on ui.updated", async () => {
    const wsA = "group-d4-room-a";
    const wsB = "group-d4-room-b";
    const now = new Date().toISOString();
    let esConstructed = 0;
    let esClosed = 0;
    class FakeEventSource {
      listeners = new Map<string, Array<(ev: any) => void>>();
      onopen: (() => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(_u: string) { esConstructed++; }
      addEventListener(type: string, fn: (ev: any) => void) {
        const list = this.listeners.get(type) || [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      close() { esClosed++; }
    }

    let reloadCount = 0;
    let historyRound = 0;
    let abortedSignals = 0;
    const refA1 = "a".repeat(32);
    const refA2 = "b".repeat(32);
    const sixParticipants = Array.from({ length: 6 }, (_, i) => ({
      id: `p-${i + 1}`,
      hostId: i % 2 === 0 ? "antigravity" : "codex",
      name: `成员${i + 1}`,
      active: true,
      busy: true,
      activityText: `正在处理任务 ${i + 1}`,
      canSend: true,
      recipientRef: i === 0 ? (historyRound >= 2 ? refA2 : refA1) : String(i + 1).repeat(32).slice(0, 32),
    }));

    // 1. Same-origin embedded iframe: ZERO EventSource opened!
    const domEmb = createDomSandbox(
      async (reqUrl, init) => {
        const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
        if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
        if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
        const body = init?.body ? JSON.parse(init.body) : {};
        if (body.action === "projects") {
          return ok({
            ok: true,
            projects: [
              { workspaceDir: wsA, title: "群A", isCustomGroup: true, active: true },
              { workspaceDir: wsB, title: "群B", isCustomGroup: true, active: false },
            ],
            directory: [],
          });
        }
        if (body.action === "history") {
          if (body.workspaceDir === wsA) {
            historyRound++;
            const curParts = sixParticipants.map((p, idx) =>
              idx === 0 ? { ...p, recipientRef: historyRound >= 2 ? refA2 : refA1 } : p,
            );
            return ok({
              ok: true,
              workspaceDir: wsA,
              title: "群A",
              isCustomGroup: true,
              recipientRefsSupported: true,
              participants: curParts,
              candidates: [],
              messages: [
                {
                  id: "m-six",
                  at: now,
                  kind: "group",
                  from: "机主",
                  fromId: "owner",
                  self: true,
                  text: "请六位同时推进",
                  targets: curParts.map((p) => ({ id: p.id, name: p.name, status: "处理中", readConfirmed: true })),
                },
              ],
            });
          }
          // Slow request for wsB to verify AbortController cancels it when switching back to wsA
          return await new Promise((resolve, reject) => {
            const sig = init?.signal as AbortSignal | undefined;
            if (sig) {
              sig.addEventListener("abort", () => {
                abortedSignals++;
                const err = new Error("Aborted");
                err.name = "AbortError";
                reject(err);
              });
            }
            setTimeout(() => {
              resolve(ok({ ok: true, workspaceDir: wsB, title: "群B", isCustomGroup: true, participants: [], candidates: [], messages: [] }));
            }, 400);
          });
        }
        return { ok: false, status: 404, json: async () => ({ ok: false }) };
      },
      `http://127.0.0.1:18956/rooms?embedded=1&workspaceDir=${encodeURIComponent(wsA)}`,
      {
        eventSourceCtor: FakeEventSource,
        parentSameOrigin: true,
        enableAbortController: true,
        onReload: () => { reloadCount++; },
      },
    );
    await domEmb.flush();

    // Must NOT open EventSource when same-origin embedded
    expect(esConstructed).toBe(0);
    expect(domEmb.byId.get("refresh")!.textContent).toBe("实时同步");

    // >4 live pending targets must render 4 direct rows + "另有 2 人…" expandable details
    const moreDetails = domEmb.byId.get("list")!.querySelector(".live-reply-more");
    expect(moreDetails).toBeTruthy();
    expect(moreDetails!.textContent).toContain("另有 2 人…");
    expect(moreDetails!.querySelectorAll(".live-reply-item").length).toBe(2);

    // Select @成员1 and verify recipientRef auto-renews on parent exo:sse room.updated without locking send
    const textEl = domEmb.byId.get("text")!;
    textEl.value = "@成员1 请继续";
    textEl.oninput?.();
    expect(domEmb.byId.get("send")!.disabled).toBe(false);

    // Hold reportPanel open while exo:sse room.updated arrives, then close reportPanel -> flushDeferredLiveSync runs!
    const reportPanel = domEmb.byId.get("reportPanel")!;
    reportPanel.open = true;
    const roundsBeforeSse = historyRound;
    domEmb.dispatchMessage({ type: "exo:sse", event: "room.updated", data: { workspaceDir: wsA } });
    await new Promise((r) => setTimeout(r, 240));
    expect(historyRound).toBe(roundsBeforeSse);
    reportPanel.open = false;
    reportPanel.dispatchEvent("close");
    await new Promise((r) => setTimeout(r, 260));
    expect(historyRound).toBeGreaterThan(roundsBeforeSse);
    // After roster refresh rotated refA1 -> refA2, send button stays unlocked (auto-renewed!)
    expect(domEmb.byId.get("send")!.disabled).toBe(false);

    // Seamless auto hot-reload: ignore unrelated target ["swarm"], auto-reload once for ["rooms"], never loop on same buildId
    domEmb.dispatchMessage({ type: "exo:sse", event: "ui.updated", data: { uiBuildId: "next1111", targets: ["swarm"] } });
    expect(domEmb.byId.get("roomUiUpdateBtn")!.hidden).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(reloadCount).toBe(0);
    domEmb.dispatchMessage({ type: "exo:sse", event: "ui.updated", data: { uiBuildId: "next2222", targets: ["rooms"] } });
    expect(domEmb.byId.get("roomUiUpdateBtn")!.hidden).toBe(true);
    await new Promise((r) => setTimeout(r, 320));
    expect(reloadCount).toBe(1);
    // Repeated event with the same buildId must NOT trigger another reload
    domEmb.dispatchMessage({ type: "exo:sse", event: "ui.hot_changed", data: { uiBuildId: "next2222", targets: ["rooms"] } });
    await new Promise((r) => setTimeout(r, 320));
    expect(reloadCount).toBe(1);

    // Switch to slow wsB then immediately switch back to wsA -> AbortController cancels wsB cleanly with zero error notice
    const sw = domEmb.byId.get("switch")!;
    sw.value = wsB;
    sw.onchange?.({ target: sw });
    await new Promise((r) => setTimeout(r, 20));
    sw.value = wsA;
    sw.onchange?.({ target: sw });
    await domEmb.flush();
    expect(abortedSignals).toBeGreaterThanOrEqual(1);
    expect(domEmb.byId.get("notice")!.textContent).not.toContain("刷新失败");

    // 2. Standalone browser tab (no embedded=1): DOES open 1 EventSource and closes it cleanly on beforeunload
    const domStandalone = createDomSandbox(
      async (reqUrl, init) => {
        const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
        if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
        if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
        const body = init?.body ? JSON.parse(init.body) : {};
        if (body.action === "projects") return ok({ ok: true, projects: [{ workspaceDir: wsA, title: "群A", isCustomGroup: true, active: true }], directory: [] });
        if (body.action === "history") return ok({ ok: true, workspaceDir: wsA, title: "群A", isCustomGroup: true, participants: [], candidates: [], messages: [] });
        return { ok: false, status: 404, json: async () => ({ ok: false }) };
      },
      `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(wsA)}`,
      { eventSourceCtor: FakeEventSource },
    );
    await domStandalone.flush();
    expect(esConstructed).toBe(1);
    domStandalone.dispatchBeforeUnload();
    expect(esClosed).toBe(1);
  });

  it("renders rich Markdown, LaTeX math/chem formulas, safe whitelisted HTML, prices, tables, alerts, long-body collapse, and blocks XSS safely", async () => {
    const ws = "group-richtext01";
    const richMsgText = [
      "## 实验配比结论",
      "",
      "$$N = \\frac{m_{\\text{糖烯}}}{25.63}$$",
      "",
      "称量结果：$1.31 \\times N\\text{ mg}$，条件 $25^\\circ\\text{C}$，平衡 $\\ce{2 H2O <=> H3O+ + OH-}$，浓度 $\\pu{1.5e-3 mol*L^-1}$，且 \\(\\alpha \\approx \\beta\\)。",
      "",
      "价格与变量保护：$100，区间 $5 to $10，转义 \\$200，路径 $HOME，标识符 foo_bar_baz，比较 a < b && c > d，泛型 List<String>，行内代码 `$$x^2$$`。",
      "",
      "化学与缩写：H<sub>2</sub>O 与 Ca<sup>2+</sup>，以及 <span abbr=\"PALS\" title=\"Positron Annihilation Lifetime Spectroscopy｜正电子湮灭寿命谱\">PALS</span>。<!-- 隐藏注释 --> 实体：&times; &rarr; &deg; &#x2192;",
      "",
      "格式：**粗体**、*斜体*、***粗斜体***、~~删除线~~、![核磁图](https://example.com/nmr.png)、[外部文档](https://example.com/doc)、[project-room-page.mjs](file:///C:/repo/daemon/project-room-page.mjs#L10-L20)、[恶意链接](javascript:alert(1))。",
      "",
      "> [!WARNING]",
      "> 注意控温，避免副反应。",
      "",
      "- [x] 已完成 **收率** 核对",
      "- [ ] 待复测 $C_V$ 参数",
      "",
      "| 项目 | 数值 | 说明 |",
      "| :--- | ---: | :---: |",
      "| **糖烯** | $25.63$ | `OK`<br>H<sub>2</sub>O |",
      "",
      "```python",
      "def calc():",
      "    return r'\\frac{1}{2}'",
      "```",
      "",
      "安全测试：<script>alert(1)</script> <img src=x onerror=alert(1)> <svg onload=alert(1)>",
    ].join("\n");

    const longFormulaMsg = [
      "核心公式与说明如下：",
      "$$",
      "C_V = \\frac{m_{\\text{糖烯}}}{M \\cdot V}",
      "$$",
      "后续说明包含较多实验细节，用于验证长文本自动折叠预览时在 210 字截断边界附近遇到 <span abbr=\"TEM\" title=\"Transmission Electron Microscopy｜透射电镜\">TEM</span> 与 $1.31 \\times N\\text{ mg}$ 绝不把公式或 HTML 标签拦腰截断成半截源码。" +
        "第一段补充说明记录反应温度、溶剂体积、催化剂用量、加料顺序与搅拌时间等常规实验参数，便于后续复核与团队核对原始数据来源；" +
        "第二段补充说明继续记录薄层色谱监测点、淬灭条件、柱层析洗脱剂比例与核磁氢谱碳谱核验结论，确保整条消息长度明确超过三百六十个字符阈值从而稳定进入长文折叠预览与展开完整原文两条渲染分支。",
    ].join("\n");
    expect(longFormulaMsg.length).toBeGreaterThan(360);

    const dom = createDomSandbox(
      async (reqUrl, init) => {
        const ok = (data: any) => ({ ok: true, status: 200, json: async () => data });
        if (reqUrl === "/api/exoskeleton/mobile/report-desk") return ok({ ok: true, devices: [], reports: [] });
        if (reqUrl === "/api/exoskeleton/codex/background-receive") return ok({ ok: true, enabled: true, running: true });
        const body = init?.body ? JSON.parse(init.body) : {};
        if (body.action === "projects") {
          return ok({ ok: true, projects: [{ workspaceDir: ws, title: "富文本测试群", isCustomGroup: true, active: true }], directory: [] });
        }
        if (body.action === "history") {
          return ok({
            ok: true,
            workspaceDir: ws,
            title: "富文本测试群",
            isCustomGroup: true,
            participants: [],
            candidates: [],
            messages: [
              { id: "m-rich-1", at: new Date().toISOString(), kind: "group", from: "Codex", fromId: "p-1", text: richMsgText, targets: [] },
              { id: "m-long-2", at: new Date().toISOString(), kind: "group", from: "Codex", fromId: "p-1", text: longFormulaMsg, targets: [] },
            ],
          });
        }
        return { ok: false, status: 404, json: async () => ({ ok: false }) };
      },
      `http://127.0.0.1:18956/rooms?workspaceDir=${encodeURIComponent(ws)}`,
    );
    await dom.flush();

    const articles = dom.byId.get("list")!.querySelectorAll("article");
    expect(articles.length).toBe(2);

    // 1. Rich message DOM verification (inside expanded full body <details> since >360 chars)
    const richDetails = articles[0].querySelector("details");
    expect(richDetails).toBeTruthy();
    const richBody = richDetails!.querySelector(".body")!;
    expect(richBody).toBeTruthy();

    // Block math stacked fraction: N = m_{糖烯} / 25.63
    const mathBlock = richBody.querySelector(".rt-math-block");
    expect(mathBlock).toBeTruthy();
    const frac = mathBlock!.querySelector(".rt-frac");
    expect(frac).toBeTruthy();
    expect(frac!.querySelector(".rt-frac-num")!.textContent).toContain("糖烯");
    expect(frac!.querySelector(".rt-frac-num")!.querySelector("sub")!.textContent).toBe("糖烯");
    expect(frac!.querySelector(".rt-frac-den")!.textContent.trim()).toBe("25.63");
    expect(mathBlock!.textContent).not.toContain("\\frac");
    expect(mathBlock!.textContent).not.toContain("\\text");
    expect(mathBlock!.textContent).not.toContain("$$");

    // Inline math & chem & physical unit macros
    const inlineMaths = richBody.querySelectorAll(".rt-math-inline");
    expect(inlineMaths.length).toBeGreaterThanOrEqual(5);
    const allInlineMathText = inlineMaths.map((n) => n.textContent).join(" | ");
    expect(allInlineMathText).toContain("1.31 × N mg");
    expect(allInlineMathText).toContain("25°C");
    expect(allInlineMathText).toContain("⇌");
    expect(allInlineMathText).toContain("1.5×10-3");
    expect(allInlineMathText).toContain("α ≈ β");
    expect(allInlineMathText).not.toContain("\\times");
    expect(allInlineMathText).not.toContain("\\ce");
    expect(allInlineMathText).not.toContain("\\pu");

    // Prices, shell vars, snake_case, generics, comparisons, and inline code preserved intact
    const fullText = richBody.textContent;
    expect(fullText).toContain("$100");
    expect(fullText).toContain("$5 to $10");
    expect(fullText).toContain("$200");
    expect(fullText).toContain("$HOME");
    expect(fullText).toContain("foo_bar_baz");
    expect(fullText).toContain("a < b && c > d");
    expect(fullText).toContain("List<String>");
    expect(fullText).not.toContain("隐藏注释");
    const inlineCodes = richBody.querySelectorAll(".rt-inline-code");
    expect(inlineCodes.some((c) => c.textContent === "$$x^2$$")).toBe(true);

    // Fenced code block preserves raw LaTeX and has working copy button
    const codeBlock = richBody.querySelector(".rt-code-block")!;
    expect(codeBlock).toBeTruthy();
    expect(codeBlock.querySelector(".rt-code-lang")!.textContent).toBe("python");
    expect(codeBlock.querySelector("code")!.textContent).toContain("\\frac{1}{2}");
    codeBlock.querySelector(".rt-code-copy")!.click();
    await dom.flush();
    expect(dom.copied[dom.copied.length - 1]).toContain("def calc():");

    // Headings, bold/italic/del, GitHub alert, task list, table
    expect(richBody.querySelector("h2")!.textContent).toBe("实验配比结论");
    expect(richBody.querySelectorAll("strong").some((n) => n.textContent === "粗体")).toBe(true);
    expect(richBody.querySelectorAll("del").some((n) => n.textContent === "删除线")).toBe(true);
    const alertBox = richBody.querySelector(".rt-alert-warning");
    expect(alertBox).toBeTruthy();
    expect(alertBox!.textContent).toContain("注意");
    expect(alertBox!.textContent).toContain("注意控温");
    const checks = richBody.querySelectorAll(".rt-check");
    expect(checks.length).toBe(2);
    expect(checks.filter((c) => c.classList.contains("is-done")).length).toBe(1);

    const table = richBody.querySelector("table")!;
    expect(table).toBeTruthy();
    expect(table.classList.contains("rt-table")).toBe(true);
    expect(table.querySelector("thead")!.querySelectorAll("th").length).toBe(3);
    expect(table.querySelector("tbody")!.querySelector("strong")!.textContent).toBe("糖烯");
    expect(table.querySelector("tbody")!.querySelector(".rt-math-inline")!.textContent).toContain("25.63");
    expect(table.querySelector("tbody")!.querySelector("sub")!.textContent).toBe("2");

    // Whitelisted HTML (sub/sup/abbr span) & entities
    const abbrSpan = richBody.querySelector(".rt-abbr")!;
    expect(abbrSpan).toBeTruthy();
    expect(abbrSpan.textContent).toBe("PALS");
    expect(abbrSpan.title).toContain("正电子湮灭寿命谱");
    expect(abbrSpan.getAttribute("data-abbr")).toBe("PALS");
    expect(richBody.querySelectorAll("sub").some((n) => n.textContent === "2")).toBe(true);
    expect(richBody.querySelectorAll("sup").some((n) => n.textContent === "2+")).toBe(true);
    expect(fullText).toContain("× → ° →");

    // Links: safe http(s) link allowed with rel/target, file:/// shows basename only, javascript: blocked, image markdown cleaned
    const links = richBody.querySelectorAll(".rt-link").filter((n) => n.tagName === "A");
    expect(links.length).toBe(1);
    expect(links[0].href).toBe("https://example.com/doc");
    expect(links[0].getAttribute("target") || (links[0] as any).target).toBe("_blank");
    expect((links[0] as any).rel).toBe("noopener noreferrer");
    expect(richBody.querySelector(".rt-file-ref")!.textContent).toBe("project-room-page.mjs");
    expect(richBody.querySelector(".rt-img-ref")!.textContent).toBe("[图：核磁图]");
    expect(richBody.querySelectorAll("a").every((a) => !String(a.href || "").startsWith("javascript:"))).toBe(true);

    // XSS immunity: zero <script>, <img>, <svg>, <iframe> elements injected in rendered DOM
    const allTags = new Set<string>();
    const walkTags = (node: any) => {
      allTags.add(node.tagName);
      for (const ch of node.children || []) walkTags(ch);
    };
    walkTags(richBody);
    expect(allTags.has("SCRIPT")).toBe(false);
    expect(allTags.has("IMG")).toBe(false);
    expect(allTags.has("SVG")).toBe(false);
    expect(allTags.has("IFRAME")).toBe(false);
    expect(fullText).toContain("<script>alert(1)</script>");

    // Copy button on message still copies the raw original m.text verbatim
    const copyMsgBtn = articles[0].querySelectorAll("button").find((b) => b.textContent === "复制")!;
    expect(copyMsgBtn).toBeTruthy();
    copyMsgBtn.click();
    await dom.flush();
    expect(dom.copied[dom.copied.length - 1]).toBe(richMsgText);

    // 2. Long formula message collapse preview: renders block formula cleanly without slicing mid-formula or mid-tag
    const longPreview = articles[1].querySelector(".rt-preview")!;
    expect(longPreview).toBeTruthy();
    expect(longPreview.querySelector(".rt-math-block")).toBeTruthy();
    expect(longPreview.querySelector(".rt-frac")).toBeTruthy();
    expect(longPreview.textContent).not.toContain("$$");
    expect(longPreview.textContent).not.toContain("<span");
  });
});
