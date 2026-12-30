import { describe, expect, it } from "vitest";
import { renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";

type Listener = (ev?: any) => void;

class FakeClassList {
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
  toArray() {
    return [...this.set];
  }
}

class FakeElement {
  id: string;
  tagName: string;
  classList: FakeClassList;
  attributes = new Map<string, string>();
  listeners = new Map<string, Listener[]>();
  style: Record<string, any>;
  innerHTML = "";
  textContent = "";
  value = "";
  title = "";
  disabled = false;
  open = false;
  options: any[] = [];
  children: FakeElement[] = [];

  constructor(id: string, tagName = "DIV", classes: string[] = []) {
    this.id = id;
    this.tagName = tagName;
    this.classList = new FakeClassList(classes);
    const props = new Map<string, string>();
    this.style = {
      setProperty(k: string, v: string) {
        props.set(k, String(v));
      },
      getPropertyValue(k: string) {
        return props.get(k) || "";
      },
    };
  }
  setAttribute(k: string, v: string) {
    this.attributes.set(k, String(v));
  }
  getAttribute(k: string) {
    return this.attributes.has(k) ? this.attributes.get(k)! : null;
  }
  removeAttribute(k: string) {
    this.attributes.delete(k);
  }
  addEventListener(type: string, fn: Listener) {
    const arr = this.listeners.get(type) || [];
    arr.push(fn);
    this.listeners.set(type, arr);
  }
  removeEventListener(type: string, fn: Listener) {
    const arr = this.listeners.get(type) || [];
    this.listeners.set(type, arr.filter((x) => x !== fn));
  }
  dispatchEvent(ev: any) {
    const type = typeof ev === "string" ? ev : ev?.type;
    const arr = this.listeners.get(type) || [];
    for (const fn of [...arr]) fn(ev);
    return true;
  }
  click() {
    this.dispatchEvent({ type: "click", target: this, preventDefault() {}, stopPropagation() {} });
  }
  closest(selector: string) {
    if (selector === `#${this.id}`) return this;
    return null;
  }
  querySelector() {
    return null;
  }
  querySelectorAll() {
    return [];
  }
  contains() {
    return false;
  }
  focus() {}
  remove() {}
  replaceChildren() {}
  appendChild(child: FakeElement) {
    this.children.push(child);
    return child;
  }
  getBoundingClientRect() {
    return { top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  }
}

/**
 * Evaluate the real CSS visibility outcome of `#sidebarToggleBtn` and `#sidebar`
 * against the rendered stylesheet rules at a given `(width, embedded)` tuple.
 */
function assertStylesAllowEmbeddedAndNarrowSidebar(css: string) {
  // 1. `@media (max-width: 640px)` must NOT hide `#sidebarToggleBtn`.
  const max640Match = css.match(/@media\s*\(max-width:\s*640px\)\s*\{([\s\S]*?)\n  \}\n\n  @media\s*\(max-width:\s*600px\)/);
  expect(max640Match).not.toBeNull();
  expect(max640Match![1]).not.toMatch(/#sidebarToggleBtn\s*\{[^}]*display:\s*none/i);
  expect(max640Match![1]).toMatch(/#sidebarToggleBtn\s*\{[^}]*display:\s*inline-flex/i);

  // 2. Embedded host drawer rules must explicitly display `.sidebar.mobile-open` as a fixed drawer
  //    at ALL widths (including > 820px) and define fixed `.drawer-scrim` below the 44px topbar.
  expect(css).toMatch(/html\[data-embedded-host\]\s*\.sidebar\.mobile-open\s*\{[^}]*display:\s*flex\s*!important/i);
  expect(css).toMatch(/html\[data-embedded-host\]\s*\.sidebar\.mobile-open\s*\{[^}]*position:\s*fixed/i);
  expect(css).toMatch(/html\[data-embedded-host\]\s*\.sidebar\.mobile-open\s*\{[^}]*top:\s*44px/i);
  expect(css).toMatch(/html\[data-embedded-host\]\s*\.drawer-scrim\s*\{[^}]*position:\s*fixed/i);

  // 3. Narrow <=820px `.sidebar.mobile-open` rule must appear AFTER Section 14's `.sidebar { width: var(--exo-sidebar-w...) }`
  //    so a wide desktop custom width never overflows narrow side panes.
  const section14SidebarIdx = css.indexOf("width: var(--exo-sidebar-w, 232px);");
  const narrowMobileOpenIdx = css.lastIndexOf(".sidebar.mobile-open {");
  expect(section14SidebarIdx).toBeGreaterThan(-1);
  expect(narrowMobileOpenIdx).toBeGreaterThan(section14SidebarIdx);
}

function createSidebarHarness(opts: {
  width: number;
  embeddedHost?: string;
  throwingLocalStorage?: boolean;
}) {
  const embeddedHost = opts.embeddedHost || "";
  const elements = new Map<string, FakeElement>();
  const register = (id: string, tag = "DIV", classes: string[] = []) => {
    const el = new FakeElement(id, tag, classes);
    elements.set(id, el);
    return el;
  };

  const sidebar = register("sidebar", "ASIDE", embeddedHost ? ["sidebar", "collapsed"] : ["sidebar"]);
  const toggleBtn = register("sidebarToggleBtn", "BUTTON", ["icon-btn"]);
  const scrim = register("drawerScrim", "DIV", ["drawer-scrim"]);
  const leftResizer = register("leftPaneResizer", "DIV", embeddedHost ? ["pane-resizer", "is-hidden"] : ["pane-resizer"]);
  const rightResizer = register("rightPaneResizer", "DIV", ["pane-resizer"]);
  const sideWorkbench = register("sideWorkbenchPane", "ASIDE", ["side-workbench"]);
  const wbScrim = register("workbenchScrim", "DIV", ["workbench-scrim"]);
  const settingsModal = register("settingsModal", "DIV", ["modal-backdrop"]);

  const documentElement = new FakeElement("html", "HTML");
  documentElement.setAttribute("data-theme", "light");
  if (embeddedHost) documentElement.setAttribute("data-embedded-host", embeddedHost);

  const docListeners = new Map<string, Listener[]>();
  const winListeners = new Map<string, Listener[]>();

  const fakeDocument: any = {
    documentElement,
    body: new FakeElement("body", "BODY"),
    hidden: false,
    readyState: "complete",
    getElementById: (id: string) => elements.get(id) || null,
    querySelector: () => null,
    querySelectorAll: (sel: string) => {
      if (sel === ".modal-backdrop.open") {
        return [...elements.values()].filter((el) => el.classList.contains("modal-backdrop") && el.classList.contains("open"));
      }
      return [];
    },
    createElement: (tag: string) => new FakeElement("", tag.toUpperCase()),
    addEventListener: (type: string, fn: Listener) => {
      const arr = docListeners.get(type) || [];
      arr.push(fn);
      docListeners.set(type, arr);
    },
    removeEventListener: (type: string, fn: Listener) => {
      const arr = docListeners.get(type) || [];
      docListeners.set(type, arr.filter((x) => x !== fn));
    },
    dispatchEvent: (ev: any) => {
      const arr = docListeners.get(ev.type) || [];
      for (const fn of [...arr]) fn(ev);
      return true;
    },
  };

  const fakeWindow: any = {
    innerWidth: opts.width,
    innerHeight: 760,
    location: {
      origin: "http://127.0.0.1:18956",
      href: embeddedHost
        ? `http://127.0.0.1:18956/api/exoskeleton/ui/shell-html?host=${embeddedHost}`
        : "http://127.0.0.1:18956/",
      search: embeddedHost ? `?host=${embeddedHost}` : "",
      hash: "",
    },
    __DSH_WORKBENCH_V2_API__: "/api/workbench-v2",
    __EXOSKELETON_STANDALONE__: {
      version: "0.8.1",
      buildId: "test-build",
      apiPrefix: "/api/workbench-v2",
      workspaceDir: "",
      port: 18956,
      ...(embeddedHost ? { embeddedHost } : {}),
    },
    addEventListener: (type: string, fn: Listener) => {
      const arr = winListeners.get(type) || [];
      arr.push(fn);
      winListeners.set(type, arr);
    },
    removeEventListener: (type: string, fn: Listener) => {
      const arr = winListeners.get(type) || [];
      winListeners.set(type, arr.filter((x) => x !== fn));
    },
    dispatchEvent: (ev: any) => {
      const arr = winListeners.get(ev.type) || [];
      for (const fn of [...arr]) fn(ev);
      return true;
    },
    matchMedia: () => ({ matches: false, addEventListener() {} }),
    open: () => null,
    confirm: () => true,
  };

  if (opts.throwingLocalStorage) {
    Object.defineProperty(fakeWindow, "localStorage", {
      configurable: true,
      get() {
        throw new Error("SecurityError: localStorage is blocked in sandboxed iframe");
      },
    });
  } else {
    const store = new Map<string, string>();
    fakeWindow.localStorage = {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => {
        store.set(k, String(v));
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };
  }

  const fakeFetch = () =>
    Promise.resolve({
      ok: true,
      status: 200,
      text: () => Promise.resolve(JSON.stringify({ ok: true })),
    });

  class FakeEventSource {
    readyState = 1;
    addEventListener() {}
    close() {
      this.readyState = 2;
    }
  }

  const rawScript = renderCockpitScript({
    apiPrefix: "/api/workbench-v2",
    ...(embeddedHost ? { embeddedHost } : {}),
  });
  // Expose internal state & sidebar helpers to verify exact runtime state transitions without modifying production code.
  const instrumentedScript = rawScript.replace(
    "  boot();\n})();",
    "  window.__TEST_SIDEBAR__ = { state: state, setSidebarOpen: setSidebarOpen, isSidebarDrawerMode: isSidebarDrawerMode, openModal: openModal, openSidePeek: openSidePeek };\n  boot();\n})();",
  );

  const runner = new Function(
    "window",
    "document",
    "fetch",
    "EventSource",
    "navigator",
    "URLSearchParams",
    "AbortController",
    "CustomEvent",
    "Event",
    "setTimeout",
    "clearTimeout",
    instrumentedScript,
  );

  const timers: any[] = [];
  const fakeSetTimeout = (fn: (...args: any[]) => void, ms?: number) => {
    const id = setTimeout(fn, ms);
    id.unref?.();
    timers.push(id);
    return id;
  };

  runner(
    fakeWindow,
    fakeDocument,
    fakeFetch,
    FakeEventSource,
    { userAgent: "Mozilla/5.0", clipboard: { writeText: () => Promise.resolve() } },
    URLSearchParams,
    AbortController,
    class FakeCustomEvent {
      type: string;
      detail: any;
      constructor(type: string, init?: any) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
    class FakeEvent {
      type: string;
      constructor(type: string) {
        this.type = type;
      }
    },
    fakeSetTimeout,
    clearTimeout,
  );

  return {
    window: fakeWindow,
    document: fakeDocument,
    sidebar,
    toggleBtn,
    scrim,
    leftResizer,
    rightResizer,
    sideWorkbench,
    wbScrim,
    settingsModal,
    api: fakeWindow.__TEST_SIDEBAR__,
    cleanup() {
      for (const id of timers) clearTimeout(id);
    },
  };
}

describe("Antigravity embedded & narrow-pane left sidebar drawer regression", () => {
  it("keeps #sidebarToggleBtn visible at <=640px and styles .sidebar.mobile-open across all embedded widths", () => {
    const css = renderCockpitStyles();
    assertStylesAllowEmbeddedAndNarrowSidebar(css);

    const embeddedHtml = renderStandaloneHtml({
      version: "0.8.1",
      buildId: "embedded-sidebar-test",
      apiPrefix: "/api/workbench-v2",
      embeddedHost: "antigravity",
    });
    expect(embeddedHtml).toContain('id="sidebarToggleBtn" aria-controls="sidebar" aria-expanded="false"');
    expect(embeddedHtml).toContain('data-embedded-host="antigravity"');
    expect(embeddedHtml).not.toContain("localStorage");
  });

  for (const width of [380, 440, 760, 960]) {
    it(`toggles left sidebar cleanly in Antigravity embedded mode at ${width}px (open -> resize stable -> close via toggle/scrim/Esc)`, () => {
      const h = createSidebarHarness({ width, embeddedHost: "antigravity", throwingLocalStorage: true });
      try {
        // Initial state: collapsed/hidden drawer
        expect(h.api.isSidebarDrawerMode()).toBe(true);
        expect(h.api.state.sidebarOpen).toBe(false);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(false);
        expect(h.sidebar.classList.contains("collapsed")).toBe(false);
        expect(h.scrim.classList.contains("open")).toBe(false);
        expect(h.toggleBtn.getAttribute("aria-expanded")).toBe("false");

        // 1. Click top-left toggle -> opens drawer with scrim & active state
        h.toggleBtn.click();
        expect(h.api.state.sidebarOpen).toBe(true);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(true);
        expect(h.sidebar.classList.contains("collapsed")).toBe(false);
        expect(h.sidebar.classList.contains("is-rail")).toBe(false);
        expect(h.scrim.classList.contains("open")).toBe(true);
        expect(h.toggleBtn.getAttribute("aria-expanded")).toBe("true");
        expect(h.toggleBtn.classList.contains("is-active")).toBe(true);

        // 2. Minor host pane resize must NOT auto-close an intentionally opened drawer
        h.window.innerWidth = width + 4;
        h.window.dispatchEvent({ type: "resize" });
        expect(h.api.state.sidebarOpen).toBe(true);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(true);
        expect(h.scrim.classList.contains("open")).toBe(true);

        // 3. Second click on toggle closes drawer & scrim
        h.toggleBtn.click();
        expect(h.api.state.sidebarOpen).toBe(false);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(false);
        expect(h.scrim.classList.contains("open")).toBe(false);
        expect(h.toggleBtn.getAttribute("aria-expanded")).toBe("false");

        // 4. Clicking scrim closes open drawer
        h.toggleBtn.click();
        expect(h.sidebar.classList.contains("mobile-open")).toBe(true);
        h.scrim.click();
        expect(h.api.state.sidebarOpen).toBe(false);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(false);
        expect(h.scrim.classList.contains("open")).toBe(false);

        // 5. Pressing Escape closes open drawer
        h.toggleBtn.click();
        expect(h.sidebar.classList.contains("mobile-open")).toBe(true);
        h.document.dispatchEvent({ type: "keydown", key: "Escape", preventDefault() {} });
        expect(h.api.state.sidebarOpen).toBe(false);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(false);

        // 6. Opening a modal from sidebar closes the drawer so it doesn't linger underneath
        h.toggleBtn.click();
        expect(h.sidebar.classList.contains("mobile-open")).toBe(true);
        h.api.openModal("settingsModal");
        expect(h.api.state.sidebarOpen).toBe(false);
        expect(h.sidebar.classList.contains("mobile-open")).toBe(false);
      } finally {
        h.cleanup();
      }
    });
  }

  it("never breaks sidebar toggle when localStorage throws SecurityError in standalone narrow & wide modes", () => {
    // Narrow standalone (380px) with blocked localStorage
    const narrow = createSidebarHarness({ width: 380, throwingLocalStorage: true });
    try {
      expect(narrow.api.state.sidebarOpen).toBe(false);
      narrow.toggleBtn.click();
      expect(narrow.api.state.sidebarOpen).toBe(true);
      expect(narrow.sidebar.classList.contains("mobile-open")).toBe(true);
      expect(narrow.scrim.classList.contains("open")).toBe(true);
      narrow.toggleBtn.click();
      expect(narrow.api.state.sidebarOpen).toBe(false);
      expect(narrow.sidebar.classList.contains("mobile-open")).toBe(false);
    } finally {
      narrow.cleanup();
    }

    // Wide standalone (1280px) with blocked localStorage keeps desktop docked mode
    const wide = createSidebarHarness({ width: 1280, throwingLocalStorage: true });
    try {
      expect(wide.api.isSidebarDrawerMode()).toBe(false);
      expect(wide.api.state.sidebarOpen).toBe(true);
      expect(wide.sidebar.classList.contains("collapsed")).toBe(false);
      wide.toggleBtn.click();
      expect(wide.api.state.sidebarOpen).toBe(false);
      expect(wide.sidebar.classList.contains("collapsed")).toBe(true);
      wide.toggleBtn.click();
      expect(wide.api.state.sidebarOpen).toBe(true);
      expect(wide.sidebar.classList.contains("collapsed")).toBe(false);
    } finally {
      wide.cleanup();
    }
  });
});
