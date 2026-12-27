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
  onclick: ((e?: any) => any) | null = null;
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
    return { top: 0, bottom: 20 };
  }

  setSelectionRange(start: number, end: number): void {
    this.selectionStart = start;
    this.selectionEnd = end;
  }

  click(): void {
    if (!this.disabled) this.onclick?.({ preventDefault() {} });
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

function createDomSandbox(fetchImpl: (url: string, init?: any) => Promise<any>, href = "http://127.0.0.1:18956/rooms") {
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
    ["chatView", "div"], ["title", "h2"], ["summary", "small"], ["clock", "small"],
    ["embeddedReportBtn", "button"],
    ["members", "button"], ["invite", "button"], ["refresh", "button"],
    ["notice", "div"], ["feed", "div"], ["earlier", "button"], ["list", "div"], ["empty", "div"],
    ["composer", "form"], ["reply", "div"], ["quote", "small"], ["cancelReply", "button"],
    ["directoryNotice", "div"], ["directoryText", "span"], ["retryDirectory", "button"],
    ["mentionBar", "div"], ["pick", "button"], ["audience", "span"], ["text", "textarea"],
    ["count", "span"], ["send", "button"],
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
  byId.get("home")!.href = "/";
  byId.get("team")!.href = "/team";
  void mode;

  const listeners = new Map<string, Array<() => void>>();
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
    addEventListener: (event: string, fn: () => void) => {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
  };

  class OptionNode extends MiniNode {
    constructor(text = "", val = "") {
      super("option");
      this.textContent = text;
      this.value = val;
    }
  }

  const copied: string[] = [];
  const winListeners = new Map<string, Array<(ev: any) => void>>();
  const parentMessages: Array<{ data: any; targetOrigin: string }> = [];
  const win: any = {
    document: doc,
    location: { href, origin: new URL(href).origin },
    history: { replaceState() {} },
    URL,
    URLSearchParams,
    Option: OptionNode,
    AbortSignal,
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
    copied,
    parentMessages,
    dispatchMessage: (data: any, origin = new URL(href).origin) => {
      for (const fn of winListeners.get("message") || []) fn({ data, origin });
    },
    flush: async () => {
      for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 10));
    },
  };
}

describe("project-room-page QQ-style dual-view UI & security invariants", () => {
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

    // Differentiators: read receipts, invite context preview, quick @mention
    expect(html).toContain('id="invite"');
    expect(html).toContain("拉人进群");
    expect(html).toContain('id="contextPreview"');
    expect(html).toContain("加入即自动同步本群上下文摘要");
    expect(html).toContain("已读未回");
    expect(html).toContain("允许不回");
    expect(html).toContain('id="mentionBar"');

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

    // 2. Real read-receipt chips distinguish read/unread/replied/read-without-reply
    const feedText = dom.byId.get("list")!.textContent;
    expect(feedText).toContain("已读 2/3（反重力 · 主控窗口、Codex · 架构复核）· 未读 1");
    expect(feedText).toContain("已回复 1");
    expect(feedText).toContain("已读未回 1（允许不回）");

    // 3. Quick @mention bar inserts @member and switches to target mode
    const mentionBtns = dom.byId.get("mentionBar")!.querySelectorAll("button");
    expect(mentionBtns.length).toBeGreaterThanOrEqual(3);
    mentionBtns[1].click();
    expect(dom.byId.get("mode")!.value).toBe("target");
    expect(dom.byId.get("text")!.value).toContain("@Codex · 架构复核 ");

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
      expect(csp).toContain("form-action 'none'");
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
});
