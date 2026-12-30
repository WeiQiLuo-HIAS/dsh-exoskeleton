import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { EventEmitter } from "node:events";
import http from "node:http";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { createHttpWebServerAdapter } from "./server-helpers.mjs";
import { mountProjectRoomRoutes } from "./server-routes-ui.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { renderTeamSwarmPage } from "./team-swarm-page.mjs";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(DAEMON_DIR, "..");

const SAMPLE_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const SAMPLE_PNG_BUF = Buffer.from(SAMPLE_PNG_B64, "base64");
const SAMPLE_PDF_BUF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n", "utf8");

const tempDirs: string[] = [];
const liveServers: http.Server[] = [];

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (liveServers.length > 0) {
    const s = liveServers.pop()!;
    await new Promise<void>((done) => {
      try {
        s.closeAllConnections?.();
        s.close(() => done());
      } catch {
        done();
      }
    });
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* ignore transient lock */
    }
  }
});

class MiniClassList {
  private set: Set<string>;
  constructor(initial: string[] = []) {
    this.set = new Set(initial.filter(Boolean));
  }
  add(...tokens: string[]) {
    for (const t of tokens) if (t) this.set.add(t);
  }
  remove(...tokens: string[]) {
    for (const t of tokens) this.set.delete(t);
  }
  toggle(token: string, force?: boolean) {
    if (force === undefined) {
      if (this.set.has(token)) {
        this.set.delete(token);
        return false;
      }
      this.set.add(token);
      return true;
    }
    if (force) {
      this.set.add(token);
      return true;
    }
    this.set.delete(token);
    return false;
  }
  contains(token: string) {
    return this.set.has(token);
  }
}

class MiniElement {
  tagName: string;
  id = "";
  classList = new MiniClassList();
  attributes = new Map<string, string>();
  listeners = new Map<string, Array<(ev?: any) => void>>();
  children: MiniElement[] = [];
  parentNode: MiniElement | null = null;
  style: Record<string, any> = {
    cssText: "",
    setProperty() {},
  };
  dataset: Record<string, string> = {};
  value = "";
  private _textContent = "";
  innerHTML = "";
  title = "";
  src = "";
  alt = "";
  href = "";
  type = "";
  accept = "";
  multiple = false;
  disabled = false;
  checked = false;
  open = false;
  readOnly = false;
  selectedIndex = 0;
  options: any[] = [];
  files: any[] = [];
  scrollTop = 0;
  scrollHeight = 0;
  clientHeight = 0;

  constructor(tagName = "DIV", id = "", classes: string[] = []) {
    this.tagName = tagName.toUpperCase();
    this.id = id;
    this.classList = new MiniClassList(classes);
  }
  get className() {
    return [...(this.classList as any).set].join(" ");
  }
  set className(val: string) {
    this.classList = new MiniClassList(String(val || "").split(/\s+/).filter(Boolean));
  }
  get textContent() {
    return this._textContent;
  }
  set textContent(val: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this._textContent = val == null ? "" : String(val);
  }
  get childNodes() {
    return this.children;
  }
  get firstChild() {
    return this.children[0] || null;
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.children.indexOf(this);
    return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
    if (k === "id") this.id = String(v);
    if (k === "href") this.href = String(v);
    if (k === "src") this.src = String(v);
  }
  getAttribute(k: string) {
    if (k === "id" && this.id) return this.id;
    if (k === "href" && this.href) return this.href;
    return this.attributes.has(k) ? this.attributes.get(k)! : null;
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  hasAttribute(k: string) {
    return this.attributes.has(k);
  }
  addEventListener(type: string, fn: (ev?: any) => void) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  removeEventListener(type: string, fn: (ev?: any) => void) {
    const arr = this.listeners.get(type) || [];
    this.listeners.set(type, arr.filter((x) => x !== fn));
  }
  dispatchEvent(ev: any) {
    const type = typeof ev === "string" ? ev : ev?.type;
    const arr = this.listeners.get(type) || [];
    for (const fn of [...arr]) fn(ev);
    return true;
  }
  appendChild(child: MiniElement) {
    if (!child) return child;
    if (child.parentNode) {
      child.parentNode.children = child.parentNode.children.filter((x) => x !== child);
    }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  insertBefore(child: MiniElement, ref: MiniElement | null) {
    if (!child) return child;
    if (child.parentNode) {
      child.parentNode.children = child.parentNode.children.filter((x) => x !== child);
    }
    child.parentNode = this;
    if (!ref) {
      this.children.push(child);
      return child;
    }
    const idx = this.children.indexOf(ref);
    if (idx < 0) this.children.push(child);
    else this.children.splice(idx, 0, child);
    return child;
  }
  replaceChildren(...nodes: MiniElement[]) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    for (const n of nodes) {
      if (n) this.appendChild(n);
    }
  }
  replaceWith(other: MiniElement) {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      other.parentNode = this.parentNode;
      this.parentNode.children[idx] = other;
      this.parentNode = null;
    }
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
    this.parentNode = null;
  }
  contains(other: any): boolean {
    if (!other) return false;
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }
  matchesSelector(sel: string): boolean {
    if (sel.startsWith("#")) return this.id === sel.slice(1);
    if (sel.startsWith(".")) return this.classList.contains(sel.slice(1));
    const attrM = sel.match(/^\[([a-z0-9_-]+)\]$/i);
    if (attrM) return this.hasAttribute(attrM[1]);
    return this.tagName === sel.toUpperCase();
  }
  closest(sel: string): MiniElement | null {
    let cur: MiniElement | null = this;
    while (cur) {
      if (cur.matchesSelector(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelector(sel: string): MiniElement | null {
    return this.querySelectorAll(sel)[0] || null;
  }
  querySelectorAll(sel: string): MiniElement[] {
    const out: MiniElement[] = [];
    const walk = (node: MiniElement) => {
      for (const c of node.children) {
        if (c.matchesSelector(sel)) out.push(c);
        walk(c);
      }
    };
    walk(this);
    return out;
  }
  showModal() {
    this.open = true;
  }
  close() {
    this.open = false;
    this.dispatchEvent({ type: "close", target: this });
  }
  focus() {}
  select() {}
  click() {
    this.dispatchEvent({ type: "click", target: this, preventDefault() {}, stopPropagation() {} });
  }
  requestSubmit() {
    this.dispatchEvent({ type: "submit", target: this, preventDefault() {} });
  }
  getBoundingClientRect() {
    return { top: 0, bottom: 20, left: 0, right: 100, width: 100, height: 20 };
  }
}

async function flushMicrotasks(rounds = 8) {
  for (let i = 0; i < rounds; i += 1) {
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe("Full-window drag-and-drop attachments, shared upload store, in-place preview & Electron guard", () => {
  it("reuses shared ~/.exoskeleton/room-uploads storage for images, PDFs, docs, and code while keeping security guards", async () => {
    const exoHome = makeTempDir("exo-shared-upload-");
    const webServer = createHttpWebServerAdapter();
    const mounted = mountProjectRoomRoutes(webServer, {
      group: { run: async () => ({ ok: true }) },
      exoHome,
    });
    const server = http.createServer((req, res) => {
      void webServer.dispatch(req, res);
    });
    liveServers.push(server);
    await new Promise<void>((resListen) => server.listen(0, "127.0.0.1", () => resListen()));
    const port = (server.address() as { port: number }).port;
    const origin = `http://127.0.0.1:${port}`;

    try {
      // 1. PNG image upload
      const imgRes = await fetch(`${origin}/api/exoskeleton/project-room/upload`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "screen.png", mime: "image/png", dataBase64: SAMPLE_PNG_B64 }),
      });
      expect(imgRes.status).toBe(200);
      const imgJson = (await imgRes.json()) as any;
      expect(imgJson.ok).toBe(true);
      expect(imgJson.attachment.kind).toBe("image");
      expect(imgJson.attachment.mime).toBe("image/png");
      expect(isAbsolute(imgJson.attachment.path)).toBe(true);
      expect(imgJson.attachment.path).toContain("room-uploads");
      expect(existsSync(imgJson.attachment.path)).toBe(true);

      // 2. PDF upload & inline-capable GET (+ ?download=1 attachment download)
      const pdfRes = await fetch(`${origin}/api/exoskeleton/project-room/upload`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "paper.pdf", mime: "application/pdf", dataBase64: SAMPLE_PDF_BUF.toString("base64") }),
      });
      expect(pdfRes.status).toBe(200);
      const pdfJson = (await pdfRes.json()) as any;
      expect(pdfJson.attachment.mime).toBe("application/pdf");
      const pdfGet = await fetch(`${origin}${pdfJson.attachment.url}`);
      expect(pdfGet.status).toBe(200);
      expect(pdfGet.headers.get("content-type")).toBe("application/pdf");
      expect(pdfGet.headers.get("content-disposition") || "").toContain("inline");
      const pdfDl = await fetch(`${origin}${pdfJson.attachment.url}?download=1&name=paper.pdf`);
      expect(pdfDl.status).toBe(200);
      expect(pdfDl.headers.get("content-disposition") || "").toContain("attachment");

      // 3. TypeScript code & Markdown docs upload to the SAME shared store
      const tsSource = "export const greeting = 'hello exoskeleton';\n";
      const tsRes = await fetch(`${origin}/api/exoskeleton/project-room/upload`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "helper.ts", mime: "text/plain", dataBase64: Buffer.from(tsSource, "utf8").toString("base64") }),
      });
      expect(tsRes.status).toBe(200);
      const tsJson = (await tsRes.json()) as any;
      expect(tsJson.attachment.kind).toBe("file");
      expect(tsJson.attachment.path).toContain("room-uploads");
      const tsGet = await fetch(`${origin}${tsJson.attachment.url}`);
      expect(tsGet.status).toBe(200);
      expect(tsGet.headers.get("content-type")).toBe("text/plain; charset=utf-8");
      expect(tsGet.headers.get("x-content-type-options")).toBe("nosniff");
      expect(await tsGet.text()).toBe(tsSource);
      const tsDl = await fetch(`${origin}${tsJson.attachment.url}?download=1&name=helper.ts`);
      expect(tsDl.headers.get("content-disposition") || "").toContain("attachment");

      // 4. Reject unsafe binary executable (.exe)
      const exeRes = await fetch(`${origin}/api/exoskeleton/project-room/upload`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "evil.exe", mime: "application/octet-stream", dataBase64: Buffer.from("MZ").toString("base64") }),
      });
      expect(exeRes.status).toBe(415);
    } finally {
      mounted.dispose();
    }
  });

  it("renders full-window drop overlay, home attachment controls, and in-place preview modal across standalone & Antigravity embedded views", () => {
    const standaloneHtml = renderStandaloneHtml({ version: "0.7.0", buildId: "test1234" });
    const embeddedHtml = renderStandaloneHtml({ version: "0.7.0", buildId: "test1234", embeddedHost: "antigravity" });
    const css = renderCockpitStyles();

    for (const html of [standaloneHtml, embeddedHtml]) {
      expect(html).toContain('id="globalDropOverlay"');
      expect(html).toContain("松手添加附件");
      expect(html).toContain("支持图片、PDF、文档与代码");
      expect(html).toContain('id="homeQuickAttachBtn"');
      expect(html).toContain('id="homeQuickFileInput"');
      expect(html).toContain('id="homeQuickAttachBar"');
      expect(html).toContain('id="attachmentPreviewModal"');
      expect(html).toContain('id="attPreviewCopyPathBtn"');
      expect(html).toContain('id="attPreviewDownloadBtn"');
      expect(html).toContain('id="attPreviewBody"');
    }

    // Drop overlay must be pointer-events: none so embedded rooms/swarm iframes remain directly droppable
    expect(css).toMatch(/\.global-drop-overlay\s*\{[\s\S]*?pointer-events:\s*none/i);
  });

  it("handles full-window drag/drop, Ctrl+V paste, attachment send (home & side peek), and in-place preview in Cockpit runtime", async () => {
    const elements = new Map<string, MiniElement>();
    const regEl = (tag: string, id: string, classes: string[] = []) => {
      const n = new MiniElement(tag, id, classes);
      elements.set(id, n);
      return n;
    };

    const dropOverlay = regEl("div", "globalDropOverlay", ["global-drop-overlay", "hidden"]);
    const dropHint = regEl("div", "globalDropTargetHint");
    const homeInput = regEl("input", "homeQuickInput");
    const homeAttachBtn = regEl("button", "homeQuickAttachBtn");
    const homeFileInput = regEl("input", "homeQuickFileInput");
    const homeAttachBar = regEl("div", "homeQuickAttachBar", ["hidden"]);
    const homeSendBtn = regEl("button", "homeQuickSendBtn");
    const homeResultStrip = regEl("div", "homeQuickResultStrip", ["hidden"]);
    const sidePeek = regEl("aside", "sidePeek", ["side-peek", "closed"]);
    const peekTitle = regEl("span", "peekTitle");
    const peekBody = regEl("div", "peekBody");
    const peekMsgInput = regEl("textarea", "peekMsgInput");
    const peekHandoffTitle = regEl("input", "peekHandoffTitle");
    const peekSessionSelect = regEl("select", "peekSessionSelect");
    peekSessionSelect.value = "sess-codex-1";
    peekSessionSelect.options = [{ value: "sess-codex-1", disabled: false }];
    const peekModelSelect = regEl("select", "peekModelSelect");
    peekModelSelect.value = "";
    peekModelSelect.options = [{ value: "", disabled: false }];
    const peekAttachBar = regEl("div", "peekAttachBar", ["hidden"]);
    const attModal = regEl("div", "attachmentPreviewModal", ["modal-backdrop"]);
    const attTitle = regEl("span", "attPreviewTitle");
    const attMeta = regEl("span", "attPreviewMeta");
    const attCopyBtn = regEl("button", "attPreviewCopyPathBtn", ["hidden"]);
    const attDownloadBtn = regEl("a", "attPreviewDownloadBtn", ["hidden"]);
    const attBody = regEl("div", "attPreviewBody");
    const toastEl = regEl("div", "toast");
    sidePeek.appendChild(peekBody);
    peekBody.appendChild(peekMsgInput);

    const winListeners = new Map<string, Array<(ev?: any) => void>>();
    const docListeners = new Map<string, Array<(ev?: any) => void>>();
    const copiedTexts: string[] = [];
    const requests: Array<{ url: string; method: string; body: any }> = [];
    const multiBrainDispatches: any[] = [];
    const uploadedFiles = new Map<string, string>();
    let uploadSeq = 0;

    const fakeFetch = async (url: string, opts: any = {}) => {
      const method = String(opts.method || "GET").toUpperCase();
      const parsedBody = opts.body ? JSON.parse(opts.body) : null;
      requests.push({ url, method, body: parsedBody });
      if (url === "/api/exoskeleton/project-room/upload" && method === "POST") {
        uploadSeq += 1;
        const name = String(parsedBody?.name || "file.bin");
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : ".png";
        const isImg = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext);
        const safeFile = `sha-test000000000${uploadSeq}${ext}`;
        const localPath = `C:\\Users\\demo\\.exoskeleton\\room-uploads\\${safeFile}`;
        const fileUrl = `/api/exoskeleton/project-room/upload/${safeFile}`;
        const rawText = Buffer.from(String(parsedBody?.dataBase64 || ""), "base64").toString("utf8");
        uploadedFiles.set(fileUrl, rawText);
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              attachment: {
                id: `att-${uploadSeq}`,
                sha256: `hash-${uploadSeq}`,
                name,
                kind: isImg ? "image" : "file",
                mime: isImg ? "image/png" : ext === ".pdf" ? "application/pdf" : "text/plain; charset=utf-8",
                size: Buffer.from(String(parsedBody?.dataBase64 || ""), "base64").length,
                path: localPath,
                url: fileUrl,
              },
            }),
        };
      }
      if (uploadedFiles.has(url) && method === "GET") {
        const txt = uploadedFiles.get(url)!;
        return { ok: true, status: 200, text: async () => txt };
      }
      if (url === "/api/exoskeleton/mobile/chat") {
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, reply: "已收到附件" }) };
      }
      if (url === "/api/exoskeleton/sessions/send") {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              ok: true,
              targetHostId: "codex",
              targetSessionId: "sess-codex-1",
              deliveryId: "del-att-1",
              deliveryStatus: "sent_live",
              reply: "收到附件和路径",
            }),
        };
      }
      if (url === "/api/exoskeleton/bus/handoff") {
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ ok: true, noteId: "note-att-1", note: { targetSessionId: "sess-codex-1" } }),
        };
      }
      return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
    };

    const doc: any = {
      activeElement: homeInput,
      hidden: false,
      documentElement: new MiniElement("html"),
      body: new MiniElement("body"),
      getElementById: (id: string) => elements.get(id) || null,
      createElement: (tag: string) => new MiniElement(tag),
      querySelector: (sel: string) => {
        if (sel === ".modal-backdrop.open") {
          for (const el of elements.values()) {
            if (el.classList.contains("modal-backdrop") && el.classList.contains("open")) return el;
          }
        }
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === ".modal-backdrop.open") {
          return [...elements.values()].filter((e) => e.classList.contains("modal-backdrop") && e.classList.contains("open"));
        }
        return [];
      },
      addEventListener: (type: string, fn: (ev?: any) => void) => {
        const arr = docListeners.get(type) || [];
        arr.push(fn);
        docListeners.set(type, arr);
      },
      removeEventListener: () => {},
    };

    const win: any = {
      location: { origin: "http://127.0.0.1:18956", search: "" },
      innerWidth: 1280,
      fetch: fakeFetch,
      addEventListener: (type: string, fn: (ev?: any) => void) => {
        const arr = winListeners.get(type) || [];
        arr.push(fn);
        winListeners.set(type, arr);
      },
      removeEventListener: () => {},
      __EXO_MULTI_BRAIN_DISPATCH__: (payload: any) => {
        multiBrainDispatches.push(payload);
        return { ok: true, topicId: "th-att-1", statusText: "已创建多脑议题" };
      },
    };

    const ctx: any = {
      window: win,
      document: doc,
      navigator: {
        userAgent: "Mozilla/5.0",
        clipboard: {
          writeText: async (txt: string) => {
            copiedTexts.push(txt);
          },
        },
      },
      fetch: fakeFetch,
      URL,
      URLSearchParams,
      Buffer,
      btoa: (s: string) => Buffer.from(s, "binary").toString("base64"),
      setTimeout,
      clearTimeout,
    };

    const script = renderCockpitScript({ apiPrefix: "/api/workbench-v2", buildId: "t-att" }).replace(
      "  boot();\n})();",
      `  bindDirectControlEvents();
  bindDelegatedClickEvents();
  bindKeyboardAndBridgeEvents();
  globalThis.__test = {
    state,
    submitHomeQuickInput,
    sendPeekMessage,
    openAttachmentPreviewModal,
    getRegisteredPreviewAttachment,
    getPeekAttachments,
    renderHomeQuickAttachmentsBar,
    renderPeekAttachmentsBar,
  };
  refreshSurfaceState = refreshThoughtTopics = refreshHandoffReadyItems = refreshWorkbenchState = refreshMobileHosts = renderHomeStage = function () {};
})();`,
    );
    vm.runInNewContext(script, ctx, { timeout: 3000 });
    const api = ctx.__test;

    const emitWin = (type: string, ev: any) => {
      for (const fn of winListeners.get(type) || []) fn(ev);
    };
    const emitDoc = (type: string, ev: any) => {
      for (const fn of docListeners.get(type) || []) fn(ev);
    };

    // 1. Global dragenter / dragover / drop calls preventDefault and toggles overlay
    let enterPrevented = false;
    emitWin("dragenter", {
      dataTransfer: { types: ["Files"] },
      preventDefault() {
        enterPrevented = true;
      },
    });
    expect(enterPrevented).toBe(true);
    expect(dropOverlay.classList.contains("hidden")).toBe(false);
    expect(dropHint.textContent).toContain("首页快捷框");

    let overPrevented = false;
    emitWin("dragover", {
      dataTransfer: { types: ["Files"], dropEffect: "" },
      preventDefault() {
        overPrevented = true;
      },
    });
    expect(overPrevented).toBe(true);

    let dropPrevented = false;
    emitWin("drop", {
      dataTransfer: {
        types: ["Files"],
        files: [
          { name: "mock-screen.png", type: "image/png", size: SAMPLE_PNG_BUF.length, dataBase64: SAMPLE_PNG_B64 },
          { name: "spec.pdf", type: "application/pdf", size: SAMPLE_PDF_BUF.length, dataBase64: SAMPLE_PDF_BUF.toString("base64") },
        ],
      },
      preventDefault() {
        dropPrevented = true;
      },
    });
    expect(dropPrevented).toBe(true);
    expect(dropOverlay.classList.contains("hidden")).toBe(true);
    await flushMicrotasks();

    expect(api.state.homeQuickAttachments).toHaveLength(2);
    expect(homeAttachBar.classList.contains("hidden")).toBe(false);
    expect(homeAttachBar.innerHTML).toContain("mock-screen.png");
    expect(homeAttachBar.innerHTML).toContain("spec.pdf");

    // 2. Ctrl+V paste adds code/text file into home quick attachments
    let pastePrevented = false;
    const sampleCode = "const answer = 42;\n";
    emitDoc("paste", {
      clipboardData: {
        files: [{ name: "calc.ts", type: "text/plain", size: sampleCode.length, dataBase64: Buffer.from(sampleCode).toString("base64") }],
      },
      preventDefault() {
        pastePrevented = true;
      },
    });
    expect(pastePrevented).toBe(true);
    await flushMicrotasks();
    expect(api.state.homeQuickAttachments).toHaveLength(3);

    // 3. In-place preview modal renders image, PDF iframe, and code <pre> with download + copy path
    const [imgAtt, pdfAtt, codeAtt] = api.state.homeQuickAttachments;
    api.openAttachmentPreviewModal(imgAtt);
    expect(attModal.classList.contains("open")).toBe(true);
    expect(attTitle.textContent).toBe("mock-screen.png");
    expect(attDownloadBtn.getAttribute("href")).toContain(imgAtt.url);
    expect(attDownloadBtn.getAttribute("href")).toContain("download=1");
    expect(attCopyBtn.classList.contains("hidden")).toBe(false);
    expect(attBody.children[0]?.tagName).toBe("IMG");
    expect(attBody.children[0]?.src).toBe(imgAtt.url);

    attCopyBtn.click();
    await flushMicrotasks(2);
    expect(copiedTexts[copiedTexts.length - 1]).toBe(imgAtt.path);

    api.openAttachmentPreviewModal(pdfAtt);
    expect(attBody.children[0]?.tagName).toBe("IFRAME");
    expect(attBody.children[0]?.src).toBe(pdfAtt.url);

    api.openAttachmentPreviewModal(codeAtt);
    await flushMicrotasks();
    expect(attBody.children[0]?.tagName).toBe("PRE");
    expect(attBody.children[0]?.textContent).toBe(sampleCode);
    attModal.classList.remove("open");

    // 4. Submit home quick input in multi-brain mode -> passes attachments (with local path & url)
    api.state.homeQuickMultiBrain = true;
    homeInput.value = "请多位一起评审这几份材料";
    await api.submitHomeQuickInput();
    expect(multiBrainDispatches).toHaveLength(1);
    expect(multiBrainDispatches[0].attachments).toHaveLength(3);
    expect(multiBrainDispatches[0].attachments[0].path).toBe(imgAtt.path);
    expect(multiBrainDispatches[0].attachments[0].url).toBe(imgAtt.url);
    expect(multiBrainDispatches[0].text).toContain(imgAtt.path);
    expect(api.state.homeQuickAttachments).toHaveLength(0);
    expect(api.state.homeQuickResult.attachments).toHaveLength(3);

    // 5. Open Right Side Peek Drawer -> global drop routes to side peek, NOT home!
    api.state.peekMode = "session";
    api.state.peekHostId = "codex";
    api.state.selectedSessionId = "sess-codex-1";
    api.state.peekRelayMode = "direct";
    api.state.peekDraft = { direct: "", handoff: "", title: "" };
    sidePeek.classList.remove("closed");

    emitWin("dragenter", { dataTransfer: { types: ["Files"] }, preventDefault() {} });
    expect(dropHint.textContent).toContain("右侧直连会话抽屉");
    emitWin("drop", {
      dataTransfer: {
        types: ["Files"],
        files: [{ name: "trace.log", type: "text/plain", size: 12, dataBase64: Buffer.from("ERROR line 9").toString("base64") }],
      },
      preventDefault() {},
    });
    await flushMicrotasks();

    const peekAtts = api.getPeekAttachments("codex", "sess-codex-1");
    expect(peekAtts).toHaveLength(1);
    expect(peekAtts[0].name).toBe("trace.log");
    expect(api.state.homeQuickAttachments).toHaveLength(0);

    // Send via sessions/send -> includes attachments array & local path in message
    peekMsgInput.value = "帮我查这条日志";
    api.sendPeekMessage();
    await flushMicrotasks();
    const sessReq = requests.find((r) => r.url === "/api/exoskeleton/sessions/send");
    expect(sessReq).toBeTruthy();
    expect(sessReq!.body.attachments).toHaveLength(1);
    expect(sessReq!.body.attachments[0].path).toBe(peekAtts[0].path);
    expect(sessReq!.body.message).toContain(peekAtts[0].path);
    expect(api.getPeekAttachments("codex", "sess-codex-1")).toHaveLength(0);
    expect(api.state.hostReplies[0].attachments).toHaveLength(1);

    // Handoff mode sends path string array compatible with handoff-inbox.mjs
    api.state.peekRelayMode = "handoff";
    emitWin("drop", {
      dataTransfer: {
        types: ["Files"],
        files: [{ name: "handoff.md", type: "text/markdown", size: 8, dataBase64: Buffer.from("# notes\n").toString("base64") }],
      },
      preventDefault() {},
    });
    await flushMicrotasks();
    const handoffAtts = api.getPeekAttachments("codex", "sess-codex-1");
    expect(handoffAtts).toHaveLength(1);
    peekMsgInput.value = "请参考交接说明";
    peekHandoffTitle.value = "交接清单";
    api.sendPeekMessage();
    await flushMicrotasks();
    const handoffReq = requests.find((r) => r.url === "/api/exoskeleton/bus/handoff");
    expect(handoffReq).toBeTruthy();
    expect(handoffReq!.body.attachments).toEqual([handoffAtts[0].path]);

    // Cleanly keep unused refs referenced
    expect(homeAttachBtn.id).toBe("homeQuickAttachBtn");
    expect(homeFileInput.id).toBe("homeQuickFileInput");
    expect(homeSendBtn.id).toBe("homeQuickSendBtn");
    expect(homeResultStrip.id).toBe("homeQuickResultStrip");
    expect(peekTitle.id).toBe("peekTitle");
    expect(peekAttachBar.id).toBe("peekAttachBar");
    expect(attMeta.id).toBe("attPreviewMeta");
    expect(toastEl.id).toBe("toast");
  });

  it("supports full-window drag/drop, Ctrl+V paste, shared upload, and in-place preview in Team Swarm page", async () => {
    const html = renderTeamSwarmPage({ buildId: "swarm-att-1" });
    expect(html).toContain('id="swarmDropOverlay"');
    expect(html).toContain("松手添加附件");
    expect(html).toContain('id="swarmAttachBtn"');
    expect(html).toContain('id="swarmAttachInput"');
    expect(html).toContain('id="swarmAttachBar"');
    expect(html).toContain('id="swarmAttPreviewDlg"');
    expect(html).toContain('id="swarmAttCopyPathBtn"');
    expect(html).toContain('id="swarmAttDownloadBtn"');

    // Extract inline client script from team-swarm-page.mjs and execute against fake DOM
    const scriptMatches = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    const clientCode = scriptMatches[scriptMatches.length - 1]?.[1] || "";
    expect(clientCode).toContain("/api/exoskeleton/project-room/upload");

    const ids = [
      "swarmShell", "drawerScrim", "roomsPane", "backToRoomsLink", "refreshRoomsBtn", "closeRoomsBtn",
      "meNameInput", "saveMeNameBtn", "meNameHint", "openCreateDlgBtn", "openJoinDlgBtn", "roomList",
      "mobileRoomsBtn", "activeRoomTitle", "activeModePill", "activeLivePill", "activeRoomSub",
      "headerBackRoomsLink", "swarmUiUpdateBtn", "copyAiInviteBtn", "copyInviteBtn", "openBindDlgBtn",
      "stopRelayBtn", "interruptActiveBtn", "leaveRoomBtn", "toggleBoardBtn", "rosterStrip", "rosterChips",
      "autoWakeCheck", "toastBar", "toastText", "toastCloseBtn", "feed", "composerForm", "mentionStrip",
      "swarmAttachBar", "swarmAttachInput", "swarmAttachBtn", "msgInput", "sendMsgBtn", "composerTip",
      "wakeSummaryTip", "boardPane", "tabTasksBtn", "tasksCount", "tabPrsBtn", "prsCount", "closeBoardBtn",
      "boardTasksView", "wipBanner", "addTaskForm", "taskTitleInput", "taskOwnerInput", "taskReviewerInput",
      "taskBranchInput", "tasksList", "boardPrsView", "addPrForm", "prUrlInput", "prCommitInput",
      "prReviewerInput", "prUntestedInput", "prsList", "createRoomDlg", "createRoomForm", "crName", "crMode",
      "crRelayWrap", "crRelayUrl", "depHost", "depUser", "depPort", "depKey", "depPassword", "runAutoDeployBtn",
      "copyOfflineScriptBtn", "copyAskAiDeployBtn", "depStatusTip", "crQqWrap", "crOneBotUrl", "crQqGroup",
      "joinRoomDlg", "joinRoomForm", "jrUri", "bindAiDlg", "bindAiForm", "baSession", "baAlias",
      "baAllowExternalAll", "refreshSessionsBtn", "promptDlg", "promptDlgTitle", "promptDlgCloseBtn",
      "promptDlgForm", "promptDlgDesc", "promptDlgInput", "promptDlgErr", "promptDlgCopyBtn",
      "promptDlgCancelBtn", "promptDlgConfirmBtn", "swarmAttPreviewDlg", "swarmAttPreviewTitle",
      "swarmAttPreviewMeta", "swarmAttCopyPathBtn", "swarmAttDownloadBtn", "swarmAttCloseBtn",
      "swarmAttPreviewBody", "swarmDropOverlay",
    ];
    const elements = new Map<string, MiniElement>();
    for (const id of ids) {
      const tag = id.endsWith("Dlg") ? "DIALOG" : id.endsWith("Input") ? "INPUT" : "DIV";
      const node = new MiniElement(tag, id);
      if (id === "swarmDropOverlay" || id === "swarmAttachBar") node.classList.add("hidden");
      elements.set(id, node);
    }

    const winListeners = new Map<string, Array<(ev?: any) => void>>();
    const docListeners = new Map<string, Array<(ev?: any) => void>>();
    const sentSwarmPayloads: any[] = [];
    const roomEvents: any[] = [];
    const uploadedTexts = new Map<string, string>();
    let upIdx = 0;

    const makeRoomSnap = () => ({
      ok: true,
      room: { roomId: "rm-1", roomName: "联调蜂群", mode: "local", autoWake: true, bindings: [] },
      board: { members: [{ memberId: "m-1", displayName: "我", ais: [] }], tasks: [], prs: [] },
      events: roomEvents.slice(),
      wakeLog: [],
    });

    const fakeFetch = async (url: string, opts: any = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : null;
      if (url === "/api/exoskeleton/project-room/upload" && opts.method === "POST") {
        upIdx += 1;
        const name = String(body.name || "shot.png");
        const ext = name.includes(".") ? name.slice(name.lastIndexOf(".")).toLowerCase() : ".png";
        const isImg = [".png", ".jpg", ".jpeg", ".webp", ".gif"].includes(ext);
        const safeFile = `sha-swarm000000${upIdx}${ext}`;
        const fileUrl = `/api/exoskeleton/project-room/upload/${safeFile}`;
        const localPath = `C:\\Users\\demo\\.exoskeleton\\room-uploads\\${safeFile}`;
        uploadedTexts.set(fileUrl, Buffer.from(String(body.dataBase64 || ""), "base64").toString("utf8"));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            attachment: {
              id: `att-s-${upIdx}`,
              name,
              kind: isImg ? "image" : "file",
              mime: isImg ? "image/png" : ext === ".pdf" ? "application/pdf" : "text/plain; charset=utf-8",
              size: 16,
              path: localPath,
              url: fileUrl,
            },
          }),
        };
      }
      if (uploadedTexts.has(url)) {
        return { ok: true, status: 200, text: async () => uploadedTexts.get(url)! };
      }
      if (url === "/api/exoskeleton/team-swarm") {
        if (body.action === "list") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              me: { memberId: "m-1", displayName: "我" },
              rooms: [{ roomId: "rm-1", roomName: "联调蜂群", mode: "local", status: "local", bindingCount: 0, latestSeq: roomEvents.length }],
            }),
          };
        }
        if (body.action === "sync" || body.action === "state") {
          return { ok: true, status: 200, json: async () => makeRoomSnap() };
        }
        if (body.action === "send") {
          sentSwarmPayloads.push(body);
          roomEvents.push({
            seq: roomEvents.length + 1,
            kind: "chat",
            senderId: "m-1",
            senderName: "我",
            senderKind: "human",
            at: new Date().toISOString(),
            mentions: [],
            payload: { text: body.text },
          });
          return { ok: true, status: 200, json: async () => ({ ok: true, snapshot: makeRoomSnap() }) };
        }
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, draft: null }) };
    };

    const doc: any = {
      activeElement: elements.get("msgInput"),
      hidden: false,
      documentElement: new MiniElement("html"),
      getElementById: (id: string) => elements.get(id) || null,
      createElement: (tag: string) => new MiniElement(tag),
      createTextNode: (t: string) => {
        const n = new MiniElement("#text");
        n.textContent = t;
        return n;
      },
      querySelectorAll: (sel: string) => {
        if (sel === "dialog") return [...elements.values()].filter((e) => e.tagName === "DIALOG");
        return [];
      },
      addEventListener: (type: string, fn: (ev?: any) => void) => {
        const arr = docListeners.get(type) || [];
        arr.push(fn);
        docListeners.set(type, arr);
      },
    };
    const win: any = {
      innerWidth: 1280,
      parent: null,
      addEventListener: (type: string, fn: (ev?: any) => void) => {
        const arr = winListeners.get(type) || [];
        arr.push(fn);
        winListeners.set(type, arr);
      },
    };
    win.parent = win;

    const ctx: any = {
      window: win,
      document: doc,
      location: { origin: "http://127.0.0.1:18956", search: "", reload() {} },
      navigator: { clipboard: { writeText: async () => {} } },
      localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
      fetch: fakeFetch,
      URL,
      URLSearchParams,
      btoa: (s: string) => Buffer.from(s, "binary").toString("base64"),
      setTimeout,
      clearTimeout,
    };

    vm.runInNewContext(clientCode, ctx, { timeout: 3000 });
    await flushMicrotasks();

    const emitWin = (type: string, ev: any) => {
      for (const fn of winListeners.get(type) || []) fn(ev);
    };
    const emitDoc = (type: string, ev: any) => {
      for (const fn of docListeners.get(type) || []) fn(ev);
    };

    // 1. Full-window dragenter / drop prevents navigation & uploads file
    let swarmDragPrevented = false;
    emitWin("dragenter", {
      dataTransfer: { types: ["Files"] },
      preventDefault() {
        swarmDragPrevented = true;
      },
    });
    expect(swarmDragPrevented).toBe(true);
    expect(elements.get("swarmDropOverlay")!.classList.contains("hidden")).toBe(false);

    let swarmDropPrevented = false;
    emitWin("drop", {
      dataTransfer: {
        types: ["Files"],
        files: [{ name: "readme.md", type: "text/markdown", size: 11, dataBase64: Buffer.from("# swarm doc").toString("base64") }],
      },
      preventDefault() {
        swarmDropPrevented = true;
      },
    });
    expect(swarmDropPrevented).toBe(true);
    expect(elements.get("swarmDropOverlay")!.classList.contains("hidden")).toBe(true);
    await flushMicrotasks();

    // 2. Ctrl+V paste image uploads and adds chip
    let swarmPastePrevented = false;
    emitDoc("paste", {
      clipboardData: {
        files: [{ name: "clip.png", type: "image/png", size: SAMPLE_PNG_BUF.length, dataBase64: SAMPLE_PNG_B64 }],
      },
      preventDefault() {
        swarmPastePrevented = true;
      },
    });
    expect(swarmPastePrevented).toBe(true);
    await flushMicrotasks();

    const attachBar = elements.get("swarmAttachBar")!;
    expect(attachBar.classList.contains("hidden")).toBe(false);
    expect(attachBar.children).toHaveLength(2);

    // 3. Clicking attachment chip opens in-place preview dialog (code/markdown text)
    const mdChipBtn = attachBar.children[0].querySelector(".swarm-att-main")!;
    mdChipBtn.click();
    await flushMicrotasks();
    expect(elements.get("swarmAttPreviewDlg")!.open).toBe(true);
    expect(elements.get("swarmAttPreviewTitle")!.textContent).toBe("readme.md");
    expect(elements.get("swarmAttPreviewBody")!.children[0]?.tagName).toBe("PRE");
    expect(elements.get("swarmAttPreviewBody")!.children[0]?.textContent).toBe("# swarm doc");
    elements.get("swarmAttCloseBtn")!.click();
    expect(elements.get("swarmAttPreviewDlg")!.open).toBe(false);

    // 4. Submit message -> sends attachments & renders clickable historical attachment chips in feed
    elements.get("msgInput")!.value = "看下文档和截图";
    elements.get("composerForm")!.requestSubmit();
    await flushMicrotasks();

    expect(sentSwarmPayloads).toHaveLength(1);
    expect(sentSwarmPayloads[0].attachments).toHaveLength(2);
    expect(sentSwarmPayloads[0].text).toContain("本机路径：");
    expect(attachBar.classList.contains("hidden")).toBe(true);

    const feed = elements.get("feed")!;
    const histChips = feed.querySelectorAll(".swarm-att-main");
    expect(histChips).toHaveLength(2);
    // Click historical image chip -> opens in-place image preview
    histChips[1].click();
    await flushMicrotasks();
    expect(elements.get("swarmAttPreviewDlg")!.open).toBe(true);
    expect(elements.get("swarmAttPreviewBody")!.children[0]?.tagName).toBe("IMG");
  });

  it("blocks file:// navigation on Electron main window will-navigate & will-frame-navigate while preserving peek drop bridge", () => {
    const mainSrc = readFileSync(join(REPO_ROOT, "apps", "desktop", "src", "main.mjs"), "utf8");
    const preloadSrc = readFileSync(join(REPO_ROOT, "apps", "desktop", "src", "preload.mjs"), "utf8");

    // Extract and execute real isFileProtocolUrl + attachSafeNavigation from apps/desktop/src/main.mjs
    const isSafeMatch = mainSrc.match(/function isSafeExternalUrl\(raw\) \{[\s\S]*?\n\}/);
    const isFileMatch = mainSrc.match(/function isFileProtocolUrl\(raw\) \{[\s\S]*?\n\}/);
    const attachMatch = mainSrc.match(/function attachSafeNavigation\(win\) \{[\s\S]*?\n\}/);
    expect(isSafeMatch).not.toBeNull();
    expect(isFileMatch).not.toBeNull();
    expect(attachMatch).not.toBeNull();

    const openedExternal: string[] = [];
    const wc = new EventEmitter();
    let windowOpenHandler: ((details: { url: string }) => any) | null = null;
    const fakeWin = {
      webContents: {
        on: wc.on.bind(wc),
        setWindowOpenHandler(fn: (details: { url: string }) => any) {
          windowOpenHandler = fn;
        },
      },
    };

    const sandbox: any = {
      URL,
      ALLOWED_EXTERNAL_PROTOCOLS: new Set(["http:", "https:", "exo:"]),
      coreManager: { getCoreOrigin: () => "http://127.0.0.1:18956" },
      shell: {
        openExternal: (u: string) => {
          openedExternal.push(u);
          return Promise.resolve();
        },
      },
    };
    vm.runInNewContext(
      `${isSafeMatch![0]}\n${isFileMatch![0]}\n${attachMatch![0]}\nglobalThis.attachSafeNavigation = attachSafeNavigation;`,
      sandbox,
    );
    sandbox.attachSafeNavigation(fakeWin);

    // 1. Dragging local image/PDF triggers file:// will-navigate -> MUST preventDefault and NEVER openExternal
    for (const fileUrl of ["file:///C:/Users/demo/photo.png", "FILE:///tmp/report.pdf"]) {
      let prevented = false;
      wc.emit("will-navigate", { preventDefault() { prevented = true; } }, fileUrl);
      expect(prevented).toBe(true);
    }
    expect(openedExternal).toEqual([]);

    // 2. will-frame-navigate with file:// MUST also be blocked
    let framePrevented = false;
    wc.emit("will-frame-navigate", { url: "file:///C:/Users/demo/code.ts", preventDefault() { framePrevented = true; } });
    expect(framePrevented).toBe(true);

    // 3. Same-origin core daemon navigation stays allowed
    let localPrevented = false;
    wc.emit("will-navigate", { preventDefault() { localPrevented = true; } }, "http://127.0.0.1:18956/rooms");
    expect(localPrevented).toBe(false);

    // 4. External https:// link still opens externally safely
    let extPrevented = false;
    wc.emit("will-navigate", { preventDefault() { extPrevented = true; } }, "https://github.com/example/repo");
    expect(extPrevented).toBe(true);
    expect(openedExternal).toEqual(["https://github.com/example/repo"]);
    expect(windowOpenHandler?.({ url: "file:///C:/secret.txt" })).toEqual({ action: "deny" });
    expect(openedExternal).toEqual(["https://github.com/example/repo"]);

    // 5. Preload keeps existing peek drop bridge intact and exposes safe getPathForFile
    expect(preloadSrc).toContain("onPeekDrop");
    expect(preloadSrc).toContain("setPeekBlurLocked");
    expect(preloadSrc).toContain("getPathForFile");
  });
});
