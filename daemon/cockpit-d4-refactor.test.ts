import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { describe, expect, it } from "vitest";
import { COCKPIT_CLIENT_FILES, renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { renderStandaloneHtml, UI_SOURCE_FILES } from "./standalone-ui.mjs";
import { renderTeamSwarmPage } from "./team-swarm-page.mjs";

const DAEMON_DIR = dirname(fileURLToPath(import.meta.url));
const readDaemon = (rel: string) => readFileSync(join(DAEMON_DIR, rel), "utf8");

describe("Package D4 desktop frontend refactor invariants", () => {
  it("removes zero-call dead modules (25/26) from initial cockpit inline payload and keeps zero window.prompt calls across all D4 frontend files", () => {
    expect(COCKPIT_CLIENT_FILES).not.toContain("cockpit-client/25-dual-speed-room.js");
    expect(COCKPIT_CLIENT_FILES).not.toContain("cockpit-client/26-right-drawer-inspector.js");

    const script = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
    expect(script).not.toContain("ExoDualSpeedRoom");
    expect(script).not.toContain("ExoRightDrawerInspector");
    expect(() => new Function(script)).not.toThrow();

    const standaloneHtml = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2" });
    expect(standaloneHtml).toContain('id="inputPromptModal"');

    const swarmHtml = renderTeamSwarmPage();
    expect(swarmHtml).toContain('id="promptDlg"');
    expect(swarmHtml).not.toMatch(/\bsetInterval\b/);

    const roomHtml = renderProjectRoom();
    expect(roomHtml).not.toMatch(/\bsetInterval\b/);

    const checkedSources = [
      ["standalone-ui.mjs", standaloneHtml],
      ["team-swarm-page.mjs", swarmHtml],
      ["project-room-page.mjs", roomHtml],
      ["00-state-helpers.js", readDaemon("cockpit-client/00-state-helpers.js")],
      ["50-layout-and-preview.js", readDaemon("cockpit-client/50-layout-and-preview.js")],
      ["60-refresh-and-actions.js", readDaemon("cockpit-client/60-refresh-and-actions.js")],
      ["70-events-controls.js", readDaemon("cockpit-client/70-events-controls.js")],
      ["80-events-delegated-and-bootstrap.js", readDaemon("cockpit-client/80-events-delegated-and-bootstrap.js")],
    ];
    for (const [label, src] of checkedSources) {
      expect(src, `window.prompt leaked in ${label}`).not.toContain("window.prompt");
    }
  });

  it("watches team-swarm-page.mjs and peek-ui.mjs in UI_SOURCE_FILES, refreshes hotTeamSwarmRenderer, emits targeted ui.updated, and deduplicates body.is-resizing CSS", () => {
    expect(UI_SOURCE_FILES).toContain("team-swarm-page.mjs");
    expect(UI_SOURCE_FILES).toContain("peek-ui.mjs");

    const uiRoutesSrc = readDaemon("server-routes-ui.mjs");
    expect(uiRoutesSrc).toContain("hotTeamSwarmRenderer.getLatest()");
    expect(uiRoutesSrc).toContain("resolveUiUpdateTargets");
    expect(uiRoutesSrc).toContain("targets: resolveUiUpdateTargets(files)");

    const css = renderCockpitStyles();
    const isResizingMatches = css.match(/body\.is-resizing\s*,/g) || [];
    expect(isResizingMatches.length).toBe(1);
    expect(css).toContain(".pane-resizer.is-collapsed-edge");
  });

  it("gives fetchJson a default timeout (overridable by opts.timeoutMs) so stuck requests never permanently lock buttons", async () => {
    const src = readDaemon("cockpit-client/00-state-helpers.js");
    const factory = new Function(
      "document",
      "window",
      "BOOT",
      "readJsonPref",
      "fetch",
      "AbortController",
      "setTimeout",
      "clearTimeout",
      `${src}\nreturn { fetchJson };`,
    );
    const neverResolvingFetch = (_url: string, init?: { signal?: AbortSignal }) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const e = new Error("Aborted");
          e.name = "AbortError";
          reject(e);
        });
      });
    const { fetchJson } = factory(
      { documentElement: { getAttribute: () => "light" }, getElementById: () => null },
      { innerWidth: 1280 },
      {},
      () => ({}),
      neverResolvingFetch,
      AbortController,
      setTimeout,
      clearTimeout,
    );
    const res = await fetchJson("/api/slow", { timeoutMs: 40 });
    expect(res.ok).toBe(false);
    expect(res.status).toBe(0);
    expect(res.timedOut).toBe(true);
  });

  it("enforces polite UI update banner without focusout reload, same-origin relative iframe URLs in embedded mode, extension chat requestId, visibility throttle >= 15s, and single shared SSE forwarding", () => {
    const layoutSrc = readDaemon("cockpit-client/50-layout-and-preview.js");
    const refreshSrc = readDaemon("cockpit-client/60-refresh-and-actions.js");
    const controlsSrc = readDaemon("cockpit-client/70-events-controls.js");
    const bootSrc = readDaemon("cockpit-client/80-events-delegated-and-bootstrap.js");

    // 1. Polite banner, zero forced focusout reload
    expect(refreshSrc).not.toContain("_autoReloadBlurHooked");
    expect(refreshSrc).not.toContain("window.location.reload()");
    expect(refreshSrc).toContain('topBtn.classList.toggle("hidden", !hasNewer)');
    expect(controlsSrc).not.toContain('document.addEventListener("focusout", function () { setTimeout(syncUiUpdateBanner');

    // 2. Relative same-origin iframe URLs for /rooms and /swarm + switchView handling
    expect(layoutSrc).toContain("function shouldUseRelativeFramePath()");
    expect(layoutSrc).toContain('var base = shouldUseRelativeFramePath() ? "/rooms"');
    expect(layoutSrc).toContain('var base = shouldUseRelativeFramePath() ? "/swarm"');
    expect(layoutSrc).toContain('msg.type === "exo:switchView"');
    expect(layoutSrc).toContain('window.addEventListener("blur", cleanup)');
    expect(layoutSrc).toContain('document.addEventListener("pointercancel", cleanup)');

    // 3. Extension exo:chat.send includes required requestId + visibilitychange >= 15000ms + reentrancy locks
    expect(controlsSrc).toContain("requestId: extReqId");
    expect(controlsSrc).toContain("15000");
    expect(controlsSrc).toContain("triggerVisibleRefresh");
    expect(controlsSrc).toContain("state.savingPrefBusy");
    expect(controlsSrc).toContain("state.memAssistBusy");
    expect(controlsSrc).toContain("state.memorySyncBusy");
    expect(controlsSrc).toContain("state.extRegisterBusy");

    // 4. Single shared SSE forwards exo:sse to both embedded frames & responds to exo:sse.ping
    expect(bootSrc).toContain("function forwardSseToEmbeddedFrames(");
    expect(bootSrc).toContain('type: "exo:sse"');
    expect(bootSrc).toContain('"team_swarm"');
    expect(bootSrc).toContain('"team_swarm.updated"');
    expect(bootSrc).toContain('msg.type === "exo:sse.ping"');
    expect(bootSrc).toContain("function triggerVisibleRefresh()");
  });

  it("team-swarm-page reuses parent SSE in same-origin embedded mode, prevents nested /rooms navigation, guards selectRoom against race, and closes standalone EventSource on beforeunload", async () => {
    const html = renderTeamSwarmPage();
    const match = html.match(/<script>([\s\S]*)<\/script>/);
    expect(match).toBeTruthy();

    function runSwarmSandbox(href: string, fetchImpl: (url: string, init?: any) => Promise<any>) {
      const elements = new Map<string, any>();
      const makeEl = (tag: string, id = "") => {
        const listeners = new Map<string, Array<(e?: any) => any>>();
        const classes = new Set<string>();
        let _text = "";
        const node: any = {
          tagName: tag.toUpperCase(),
          id,
          value: "",
          get textContent() { return _text; },
          set textContent(v: string) { _text = v == null ? "" : String(v); this.children = []; },
          checked: false,
          disabled: false,
          open: false,
          readOnly: false,
          rows: 2,
          placeholder: "",
          style: {},
          dataset: {},
          children: [],
          get childNodes() { return this.children; },
          get firstChild() { return this.children[0] || null; },
          get nextSibling() { return null; },
          scrollHeight: 100,
          scrollTop: 0,
          clientHeight: 100,
          className: "",
          classList: {
            add: (...c: string[]) => c.forEach((x) => classes.add(x)),
            remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
            contains: (c: string) => classes.has(c),
            toggle: (c: string, force?: boolean) => {
              const on = force === undefined ? !classes.has(c) : Boolean(force);
              if (on) classes.add(c); else classes.delete(c);
              return on;
            },
          },
          appendChild(child: any) { this.children.push(child); return child; },
          insertBefore(child: any) { this.children.push(child); return child; },
          remove() {},
          replaceWith() {},
          setAttribute() {},
          getAttribute(k: string) { return k === "data-close-dlg" ? "" : ""; },
          querySelectorAll: () => [],
          getBoundingClientRect: () => ({ top: 0, bottom: 40, height: 40 }),
          showModal() { this.open = true; },
          close() { this.open = false; },
          focus() {},
          select() {},
          requestSubmit() { this.dispatchEvent("submit", { preventDefault() {} }); },
          addEventListener(type: string, fn: (e?: any) => any) {
            const list = listeners.get(type) || [];
            list.push(fn);
            listeners.set(type, list);
          },
          dispatchEvent(type: string, ev: any = {}) {
            const payload = { preventDefault() {}, stopPropagation() {}, ...ev };
            for (const fn of listeners.get(type) || []) fn(payload);
          },
        };
        if (id) elements.set(id, node);
        return node;
      };

      const docListeners = new Map<string, Array<(e?: any) => any>>();
      const winListeners = new Map<string, Array<(e?: any) => any>>();
      const parentPosted: Array<{ data: any; origin: string }> = [];
      let esCreated = 0;
      let esClosed = 0;
      class MockEventSource {
        onopen: any = null;
        onerror: any = null;
        constructor(_u: string) { esCreated++; }
        addEventListener() {}
        close() { esClosed++; }
      }

      const store = new Map<string, string>();
      const origin = new URL(href).origin;
      const win: any = {
        document: {
          hidden: false,
          documentElement: { setAttribute() {} },
          getElementById: (id: string) => elements.get(id) || makeEl("div", id),
          createElement: (tag: string) => makeEl(tag),
          createTextNode: (t: string) => ({ textContent: t }),
          querySelectorAll: () => [],
          addEventListener: (t: string, fn: any) => {
            const list = docListeners.get(t) || [];
            list.push(fn);
            docListeners.set(t, list);
          },
        },
        location: { href, search: new URL(href).search, origin, reload() {} },
        URLSearchParams,
        localStorage: {
          getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
          setItem: (k: string, v: string) => store.set(k, String(v)),
          removeItem: (k: string) => store.delete(k),
        },
        innerWidth: 1280,
        fetch: fetchImpl,
        EventSource: MockEventSource,
        navigator: { clipboard: { writeText: async () => {} } },
        parent: {
          location: { origin },
          postMessage: (data: any, targetOrigin: string) => {
            parentPosted.push({ data, origin: targetOrigin });
          },
        },
        addEventListener: (t: string, fn: any) => {
          const list = winListeners.get(t) || [];
          list.push(fn);
          winListeners.set(t, list);
        },
        setTimeout,
        clearTimeout,
      };
      win.window = win;
      win.globalThis = win;
      vm.runInNewContext(match![1], win, { filename: "team-swarm-page.inline.js" });
      return {
        elements,
        parentPosted,
        getEsStats: () => ({ esCreated, esClosed }),
        dispatchWin: (type: string, ev: any = {}) => {
          for (const fn of winListeners.get(type) || []) fn(ev);
        },
        flush: async () => {
          for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 15));
        },
      };
    }

    // 1. Embedded mode: zero EventSource, backToRoomsLink sends exo:switchView instead of navigating inside iframe, selectRoom race-safe
    let resolveRoomASync: ((v: any) => void) | null = null;
    const roomA = { roomId: "room-a", roomName: "甲群", mode: "local", status: "local", bindings: [] };
    const roomB = { roomId: "room-b", roomName: "乙群", mode: "local", status: "local", bindings: [] };
    let stateCalls = 0;
    const emb = runSwarmSandbox("http://127.0.0.1:18956/swarm?embedded=1&theme=light", async (_u, init) => {
      const body = JSON.parse(init?.body || "{}");
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => ({ ok: true, ...data }) });
      if (body.action === "list") {
        return ok({ me: { memberId: "m1", displayName: "测试员" }, rooms: [roomA, roomB], sessions: [] });
      }
      if (body.action === "sync" && body.roomId === "room-a") {
        return await new Promise((resolve) => {
          resolveRoomASync = () => resolve(ok({ room: roomA, events: [], wakeLog: [], board: { members: [], tasks: [], prs: [] } }));
        });
      }
      if (body.action === "sync" && body.roomId === "room-b") {
        return ok({ room: roomB, events: [], wakeLog: [], board: { members: [], tasks: [], prs: [] } });
      }
      if (body.action === "state") {
        stateCalls++;
        return ok({ room: body.roomId === "room-b" ? roomB : roomA, events: [], wakeLog: [], board: { members: [], tasks: [], prs: [] } });
      }
      return ok({});
    });

    await emb.flush();
    expect(emb.getEsStats().esCreated).toBe(0);

    // Click roomB while roomA's sync is still pending, type draft in roomB, then resolve stale roomA sync
    const roomCards = emb.elements.get("roomList")!.children;
    expect(roomCards.length).toBe(2);
    roomCards[1].dispatchEvent("click");
    await emb.flush();
    expect(emb.elements.get("activeRoomTitle")!.textContent).toBe("乙群");
    emb.elements.get("msgInput")!.value = "乙群正在打字";
    resolveRoomASync?.(null);
    await emb.flush();
    // Stale roomA response MUST NOT overwrite roomB title or draft!
    expect(emb.elements.get("activeRoomTitle")!.textContent).toBe("乙群");
    expect(emb.elements.get("msgInput")!.value).toBe("乙群正在打字");

    // Parent exo:sse team_swarm.updated triggers live state sync
    emb.dispatchWin("message", {
      origin: "http://127.0.0.1:18956",
      data: { type: "exo:sse", event: "team_swarm.updated", data: { roomId: "room-b" } },
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(stateCalls).toBeGreaterThanOrEqual(1);

    // "← 全部群聊" link notifies parent via postMessage instead of nested iframe navigation
    let prevented = false;
    emb.elements.get("backToRoomsLink")!.dispatchEvent("click", { preventDefault() { prevented = true; } });
    expect(prevented).toBe(true);
    expect(emb.parentPosted).toContainEqual({
      data: { type: "exo:switchView", view: "rooms" },
      origin: "http://127.0.0.1:18956",
    });

    // 2. Standalone tab opens 1 EventSource and closes it cleanly on beforeunload
    const standalone = runSwarmSandbox("http://127.0.0.1:18956/swarm", async (_u, init) => {
      const body = JSON.parse(init?.body || "{}");
      const ok = (data: any) => ({ ok: true, status: 200, json: async () => ({ ok: true, ...data }) });
      if (body.action === "list") return ok({ me: { memberId: "m1", displayName: "测试员" }, rooms: [], sessions: [] });
      return ok({});
    });
    await standalone.flush();
    expect(standalone.getEsStats()).toEqual({ esCreated: 1, esClosed: 0 });
    standalone.dispatchWin("beforeunload");
    expect(standalone.getEsStats()).toEqual({ esCreated: 1, esClosed: 1 });
  });
});
