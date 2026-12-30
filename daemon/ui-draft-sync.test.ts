/**
 * End-to-end & unit regression suite for:
 *  1. Unified cross-surface input draft persistence (`ui-drafts.json`), restart survival,
 *     input validation & size/scope limits (`daemon/ui-draft-store.mjs`).
 *  2. Last-Write-Wins timestamp monotonicity & post-delete stale-packet resurrection guard.
 *  3. Cross-surface live sync via `GET /api/exoskeleton/drafts/client.js` + real SSE `draft.updated`
 *     (Client A write -> Client B live update -> IME composition guard -> Client B send clear -> Client A clear).
 *  4. Offline continuation while daemon 18956 shuts down & restarts -> auto-push newer local draft on reconnect.
 *  5. Silent automatic hot reload in Cockpit & `/swarm` (draft preservation before reload,
 *     same-buildId anti-loop guard, catalog/iframe targeting, IME composition & modal deferral).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { renderCockpitScript } from "./cockpit-script.mjs";
import { startExoskeletonDaemon } from "./server.mjs";
import { renderTeamSwarmPage } from "./team-swarm-page.mjs";
import {
  MAX_DRAFT_SCOPES,
  MAX_DRAFT_TEXT_BYTES,
  UI_DRAFTS_CLIENT_SCRIPT_PATH,
  UI_DRAFTS_ROUTE_PATH,
  createUiDraftStore,
} from "./ui-draft-store.mjs";

const tempDirs: string[] = [];
const liveDaemons: Array<{ close: () => Promise<void> }> = [];

function makeTempDir(prefix: string) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function openSseCapture(url: string) {
  const ac = new AbortController();
  const listeners = new Map<string, Array<(data: any) => void>>();
  const events: Array<{ event: string; data: any }> = [];
  const res = await fetch(url, {
    headers: { accept: "text/event-stream" },
    signal: ac.signal,
  });
  expect(res.status).toBe(200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let buf = "";

  const pump = (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        let sepIdx = buf.indexOf("\n\n");
        while (sepIdx >= 0) {
          const block = buf.slice(0, sepIdx);
          buf = buf.slice(sepIdx + 2);
          let evName = "message";
          const dataLines: string[] = [];
          for (const line of block.split(/\r?\n/)) {
            if (line.startsWith("event:")) evName = line.slice(6).trim();
            else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
          }
          if (dataLines.length > 0) {
            const raw = dataLines.join("\n");
            let parsed: any = raw;
            try { parsed = JSON.parse(raw); } catch { /* keep string */ }
            events.push({ event: evName, data: parsed });
            for (const fn of listeners.get(evName) || []) fn(parsed);
          }
          sepIdx = buf.indexOf("\n\n");
        }
      }
    } catch {
      /* expected on abort */
    }
  })();

  return {
    events,
    on(name: string, fn: (data: any) => void) {
      const list = listeners.get(name) || [];
      list.push(fn);
      listeners.set(name, list);
    },
    async waitForEvent(name: string, predicate?: (data: any) => boolean, timeoutMs = 4000) {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline) {
        const hit = events.find((e) => e.event === name && (!predicate || predicate(e.data)));
        if (hit) return hit;
        await new Promise((r) => setTimeout(r, 25));
      }
      return null;
    },
    async close() {
      ac.abort();
      try { await reader.cancel(); } catch { /* ignore */ }
      await pump.catch(() => {});
    },
  };
}

function makeFakeInput(initial = "") {
  const listeners = new Map<string, Array<(ev?: any) => void>>();
  return {
    value: initial,
    addEventListener(type: string, fn: (ev?: any) => void) {
      const arr = listeners.get(type) || [];
      arr.push(fn);
      listeners.set(type, arr);
    },
    removeEventListener(type: string, fn: (ev?: any) => void) {
      const arr = listeners.get(type) || [];
      listeners.set(type, arr.filter((x) => x !== fn));
    },
    emit(type: string, ev: any = {}) {
      for (const fn of listeners.get(type) || []) fn({ target: this, ...ev });
    },
  };
}

function makeMemStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => { map.set(k, String(v)); },
    removeItem: (k: string) => { map.delete(k); },
  };
}

async function waitFor(fn: () => boolean, timeoutMs = 3000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await new Promise((r) => setTimeout(r, 20));
  }
  return fn();
}

afterEach(async () => {
  while (liveDaemons.length > 0) {
    const d = liveDaemons.pop()!;
    await d.close().catch(() => {});
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    try { rmSync(dir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Unified Cross-Surface Input Draft Sync & Silent Auto Hot-Reload", () => {
  it("validates limits, enforces LWW timestamp monotonicity, prevents post-delete stale resurrection, and persists across store reloads", () => {
    const exoHome = makeTempDir("exo-draft-unit-");
    const emitted: Array<{ event: string; payload: any }> = [];
    const store = createUiDraftStore({
      exoHome,
      emitEvent: (event, payload) => emitted.push({ event, payload }),
    });

    // Validation guards
    expect(store.get("").status).toBe(400);
    expect(store.put({ scopeKey: "  ", text: "abc" }).status).toBe(400);
    expect(store.put({ scopeKey: "bad\nkey", text: "abc" }).status).toBe(400);
    expect(store.put({ scopeKey: "home:quick", text: "a".repeat(MAX_DRAFT_TEXT_BYTES + 1) }).status).toBe(413);

    // 1. Write initial draft
    const w1 = store.put({
      scopeKey: "home:quick",
      text: "第一版草稿",
      updatedAt: 2000,
      clientId: "client-a",
      meta: { mode: "direct", anonymous: false },
    });
    expect(w1.ok).toBe(true);
    expect(w1.applied).toBe(true);
    expect(w1.draft?.revision).toBe(1);
    expect(existsSync(join(exoHome, "ui-drafts.json"))).toBe(true);
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toMatchObject({
      event: "draft.updated",
      payload: { scopeKey: "home:quick", text: "第一版草稿", cleared: false, updatedAt: 2000, clientId: "client-a" },
    });

    // 2. Stale network packet (older updatedAt) MUST NOT overwrite newer draft
    const stalePut = store.put({
      scopeKey: "home:quick",
      text: "迟到的旧包",
      updatedAt: 1500,
      clientId: "client-b",
    });
    expect(stalePut.ok).toBe(true);
    expect(stalePut.applied).toBe(false);
    expect(stalePut.stale).toBe(true);
    expect(stalePut.draft?.text).toBe("第一版草稿");
    expect(emitted).toHaveLength(1);

    // 3. force: true explicitly overrides
    const forced = store.put({
      scopeKey: "home:quick",
      text: "强制覆盖版本",
      updatedAt: 1800,
      clientId: "client-b",
      force: true,
    });
    expect(forced.applied).toBe(true);
    expect(forced.draft?.text).toBe("强制覆盖版本");
    expect(forced.draft?.revision).toBe(2);

    // 4. DELETE clears draft and records tombstone so delayed older PUTs cannot resurrect it
    const del = store.remove({ scopeKey: "home:quick", updatedAt: 3000, clientId: "client-b" });
    expect(del.applied).toBe(true);
    expect(del.cleared).toBe(true);
    expect(store.get("home:quick").draft).toBeNull();

    const zombiePut = store.put({
      scopeKey: "home:quick",
      text: "已发送后迟到的旧防抖包",
      updatedAt: 2600,
      clientId: "client-a",
    });
    expect(zombiePut.applied).toBe(false);
    expect(zombiePut.stale).toBe(true);
    expect(store.get("home:quick").draft).toBeNull();

    // 5. Newer typing after send works cleanly & survives restart
    const freshAfterSend = store.put({
      scopeKey: "room:group-52ea95e5",
      text: "重启后也应该保留这段字",
      updatedAt: 3500,
      clientId: "client-a",
      meta: { replyToId: "msg-99" },
    });
    expect(freshAfterSend.applied).toBe(true);

    // Evict oldest scopes past MAX_DRAFT_SCOPES
    for (let i = 0; i < MAX_DRAFT_SCOPES + 8; i += 1) {
      store.put({ scopeKey: `room:scope-${i}`, text: `draft-${i}`, updatedAt: 4000 + i, clientId: "client-a" });
    }
    expect(store.list().count).toBe(MAX_DRAFT_SCOPES);

    // Reload from disk into fresh instance
    const reloaded = createUiDraftStore({ exoHome });
    expect(reloaded.list().count).toBe(MAX_DRAFT_SCOPES);
    expect(reloaded.get(`room:scope-${MAX_DRAFT_SCOPES + 7}`).draft?.text).toBe(`draft-${MAX_DRAFT_SCOPES + 7}`);
    expect(reloaded.get("room:scope-0").draft).toBeNull();
  });

  it("syncs across two clients over real HTTP + SSE, protects IME composition, clears globally on send, and auto-pushes offline edits after daemon restart", async () => {
    const root = makeTempDir("exo-draft-e2e-");
    const exoHome = join(root, "home");
    const wsDir = join(root, "ws");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    const startDaemon = () => startExoskeletonDaemon({
      isolated: true,
      disableHostProcessDiscovery: true,
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      discoveryPort: null,
      hotReload: false,
    });

    let daemon = await startDaemon();
    liveDaemons.push(daemon);

    // Fetch live zero-dependency client helper script exposed by daemon
    const clientJsRes = await fetch(`${daemon.origin}${UI_DRAFTS_CLIENT_SCRIPT_PATH}`);
    expect(clientJsRes.status).toBe(200);
    expect(clientJsRes.headers.get("content-type")).toContain("javascript");
    const clientJsCode = await clientJsRes.text();
    expect(() => new Function(clientJsCode)).not.toThrow();

    let currentOrigin = daemon.origin;
    const makeClientInstance = (name: string) => {
      const storage = makeMemStorage();
      const sandbox: any = {
        setTimeout,
        clearTimeout,
        fetch: (path: string, init?: any) => fetch(`${currentOrigin}${path}`, init),
        localStorage: storage,
      };
      sandbox.window = sandbox;
      sandbox.globalThis = sandbox;
      vm.runInNewContext(clientJsCode, sandbox);
      const sync = sandbox.ExoDraftSync.create({
        clientId: `client-${name}`,
        storage,
        debounceMs: 30,
      });
      return { sync, storage };
    };

    const clientA = makeClientInstance("desktop");
    const clientB = makeClientInstance("antigravity");
    const inputA = makeFakeInput("");
    const inputB = makeFakeInput("");

    const sse = await openSseCapture(`${daemon.origin}/api/workbench-v2/events`);
    sse.on("draft.updated", (payload) => {
      clientA.sync.handleSseEvent(payload);
      clientB.sync.handleSseEvent(payload);
    });

    try {
      const bindA = clientA.sync.bindInput({ scopeKey: "home:quick", input: inputA });
      const bindB = clientB.sync.bindInput({ scopeKey: "home:quick", input: inputB });

      // 1. Client A types -> HTTP PUT -> SSE draft.updated -> Client B receives live
      inputA.value = "我在桌面端敲了一半的话";
      inputA.emit("input");
      expect(await waitFor(() => inputB.value === "我在桌面端敲了一半的话")).toBe(true);

      // 2. IME protection: while Client B is composing pinyin, remote update from A waits until compositionend
      inputB.emit("compositionstart");
      inputA.value = "我在桌面端敲了一半的话，顺手补了后半句";
      inputA.emit("input");
      await sse.waitForEvent("draft.updated", (d) => d?.text === "我在桌面端敲了一半的话，顺手补了后半句");
      // Must NOT clobber Client B mid-composition
      expect(inputB.value).toBe("我在桌面端敲了一半的话");
      inputB.emit("compositionend");
      expect(inputB.value).toBe("我在桌面端敲了一半的话，顺手补了后半句");

      // 3. Client B sends & clears -> DELETE -> SSE cleared -> Client A immediately clears too
      inputB.value = "";
      await bindB.clear();
      expect(await waitFor(() => inputA.value === "")).toBe(true);
      const afterClear = await (await fetch(`${daemon.origin}${UI_DRAFTS_ROUTE_PATH}?scopeKey=home%3Aquick`)).json() as any;
      expect(afterClear.draft).toBeNull();

      // 4. Write a draft before daemon shutdown, then shut down daemon 18956 to simulate update/close
      inputA.value = "停机前已经同步过的草稿";
      inputA.emit("input");
      expect(await waitFor(() => inputB.value === "停机前已经同步过的草稿")).toBe(true);
      await sse.close();
      await daemon.close();
      liveDaemons.pop();

      // Verify on-disk persistence before restart
      const persistedBeforeRestart = JSON.parse(readFileSync(join(exoHome, "ui-drafts.json"), "utf8"));
      expect(persistedBeforeRestart.drafts["home:quick"].text).toBe("停机前已经同步过的草稿");

      // 5. While daemon is offline, Client B (Antigravity plugin) keeps typing smoothly without losing text!
      inputB.value = "停机前已经同步过的草稿 + 断连期间在反重力里继续打的新字";
      inputB.emit("input");
      await new Promise((r) => setTimeout(r, 80));
      expect(inputB.value).toBe("停机前已经同步过的草稿 + 断连期间在反重力里继续打的新字");
      expect(clientB.storage.getItem("exoskeleton.ui.drafts.v1")).toContain("断连期间在反重力里继续打的新字");

      // 6. Restart daemon with same exoHome -> old draft still on disk -> Client B reconnects and auto-pushes newer offline draft!
      daemon = await startDaemon();
      liveDaemons.push(daemon);
      currentOrigin = daemon.origin;

      // Before Client B reconnects, server still holds the persisted pre-shutdown draft
      const preReconnectServer = await (await fetch(`${daemon.origin}${UI_DRAFTS_ROUTE_PATH}?scopeKey=home%3Aquick`)).json() as any;
      expect(preReconnectServer.draft?.text).toBe("停机前已经同步过的草稿");

      // Client B reconnects -> auto-pushes dirty offline draft -> overrides older server draft!
      await clientB.sync.handleReconnect();
      const postReconnectServer = await (await fetch(`${daemon.origin}${UI_DRAFTS_ROUTE_PATH}?scopeKey=home%3Aquick`)).json() as any;
      expect(postReconnectServer.draft?.text).toBe("停机前已经同步过的草稿 + 断连期间在反重力里继续打的新字");

      // Desktop本体 (Client A) reconnects / opens -> immediately picks up Client B's offline continuation!
      await bindA.reconcile();
      expect(inputA.value).toBe("停机前已经同步过的草稿 + 断连期间在反重力里继续打的新字");

      bindA.dispose();
      bindB.dispose();
    } finally {
      await sse.close();
    }
  }, 30_000);

  it("auto-reloads Cockpit silently on new uiBuildId after preserving drafts, skips catalog/sub-iframe updates, guards against same-buildId loops, and defers during IME/modals", async () => {
    const scriptSource = renderCockpitScript({ apiPrefix: "/api/workbench-v2", embeddedHost: "antigravity" });
    expect(scriptSource).not.toContain("localStorage");
    expect(scriptSource).not.toContain("setInterval(");

    function createCockpitHotReloadHarness(opts: { initialBuildId?: string; prevReloadedBuild?: string; modalOpen?: boolean } = {}) {
      const buildId = opts.initialBuildId || "aaaa0001";
      const sessionMap = new Map<string, string>();
      if (opts.prevReloadedBuild) sessionMap.set("exo_cockpit_reloaded_build", opts.prevReloadedBuild);
      const draftStore = makeMemStorage();
      const pushedDraftBodies: any[] = [];
      const docListeners = new Map<string, Array<(ev?: any) => void>>();
      const elements: Record<string, any> = {
        homeQuickInput: { id: "homeQuickInput", value: "", addEventListener() {}, removeEventListener() {} },
        uiUpdateBannerTop: { id: "uiUpdateBannerTop", textContent: "", classList: { toggle() {}, add() {}, remove() {} } },
        uiUpdateBannerFooter: { id: "uiUpdateBannerFooter", textContent: "", classList: { toggle() {}, add() {}, remove() {} } },
        bottomStatusText: { id: "bottomStatusText", textContent: "" },
      };
      let modalOpen = Boolean(opts.modalOpen);
      let reloadCount = 0;
      let catalogRefreshCount = 0;

      const ctx: any = {
        setTimeout,
        clearTimeout,
        AbortController,
        URLSearchParams,
        console,
        sessionStorage: {
          getItem: (k: string) => (sessionMap.has(k) ? sessionMap.get(k)! : null),
          setItem: (k: string, v: string) => { sessionMap.set(k, String(v)); },
          removeItem: (k: string) => { sessionMap.delete(k); },
        },
        document: {
          hidden: false,
          activeElement: null,
          documentElement: { getAttribute: (k: string) => (k === "data-theme" ? "light" : "antigravity"), setAttribute() {}, classList: { add() {}, toggle() {} }, style: { setProperty() {} } },
          body: { classList: { add() {}, remove() {} } },
          getElementById: (id: string) => elements[id] || null,
          querySelector: (sel: string) => {
            if (sel === ".cockpit-shell") return { getAttribute: (k: string) => (k === "data-ui-build-id" ? buildId : "") };
            if (sel === ".modal-backdrop.open") return modalOpen ? { id: "settingsModal" } : null;
            return null;
          },
          querySelectorAll: () => [],
          addEventListener: (type: string, fn: any) => {
            const arr = docListeners.get(type) || [];
            arr.push(fn);
            docListeners.set(type, arr);
          },
        },
        location: {
          origin: "http://127.0.0.1:18956",
          search: "",
          href: "http://127.0.0.1:18956/",
          reload: () => { reloadCount += 1; },
        },
        fetch: async (url: string, init?: any) => {
          if (String(url).startsWith(UI_DRAFTS_ROUTE_PATH) && init?.method === "PUT") {
            pushedDraftBodies.push(JSON.parse(init.body || "{}"));
            return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, applied: true }) };
          }
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
        },
      };
      ctx.window = ctx;
      ctx.globalThis = ctx;
      ctx.__EXOSKELETON_STANDALONE__ = { buildId, embeddedHost: "antigravity", apiPrefix: "/api/workbench-v2" };
      ctx.__EXO_UI_BUILD_ID__ = buildId;
      ctx.__EXO_DRAFT_STORAGE__ = draftStore;
      ctx.addEventListener = () => {};

      const instrumented = scriptSource.replace(
        "  boot();\n})();",
        `  registerHomeQuickDraftBinding();
  refreshCapabilityCatalog = function () { globalThis.__onCatalogRefresh(); return Promise.resolve(); };
  refreshCrossHarnessExtras = function () { return Promise.resolve(); };
  globalThis.__api = { state, handleDetectedUiUpdate, flushPendingAutoReload, draftBindings, recordLocalInputDraft, connectSse, flushAllDirtyDrafts };
})();`,
      );
      ctx.__onCatalogRefresh = () => { catalogRefreshCount += 1; };
      vm.runInNewContext(instrumented, ctx, { timeout: 2000 });

      return {
        api: ctx.__api,
        sessionMap,
        draftStore,
        pushedDraftBodies,
        elements,
        setModalOpen(v: boolean) { modalOpen = v; },
        getReloadCount: () => reloadCount,
        getCatalogRefreshCount: () => catalogRefreshCount,
      };
    }

    // 1. Catalog-only hot change refreshes catalog silently without reloading page
    const h1 = createCockpitHotReloadHarness();
    h1.api.handleDetectedUiUpdate({ uiBuildId: "bbbb0002", kind: "catalog", targets: ["cockpit"] });
    await new Promise((r) => setTimeout(r, 320));
    expect(h1.getReloadCount()).toBe(0);
    expect(h1.getCatalogRefreshCount()).toBe(1);

    // 2. Rooms-only hot change leaves parent Cockpit untouched
    h1.api.handleDetectedUiUpdate({ uiBuildId: "bbbb0003", kind: "ui", targets: ["rooms"] });
    await new Promise((r) => setTimeout(r, 320));
    expect(h1.getReloadCount()).toBe(0);

    // 3. Cockpit UI update preserves unsent draft locally + pushes server + snapshots view -> auto-reloads after 250ms
    h1.elements.homeQuickInput.value = "热更新前正在打的这串字绝不能丢";
    h1.api.state.activeView = "memory";
    h1.api.handleDetectedUiUpdate({ uiBuildId: "bbbb0004", kind: "ui", targets: ["cockpit"] });
    await new Promise((r) => setTimeout(r, 350));
    expect(h1.getReloadCount()).toBe(1);
    expect(h1.draftStore.getItem("exo.ui.drafts.v1")).toContain("热更新前正在打的这串字绝不能丢");
    expect(h1.pushedDraftBodies.some((b) => b.scopeKey === "home:quick" && b.text === "热更新前正在打的这串字绝不能丢")).toBe(true);
    expect(h1.sessionMap.get("exo_cockpit_reloaded_build")).toBe("bbbb0004");
    expect(JSON.parse(h1.sessionMap.get("exo_cockpit_reload_state") || "{}").activeView).toBe("memory");

    // 4. Anti-loop guard: same buildId already recorded in sessionStorage MUST NOT reload again
    const hLoop = createCockpitHotReloadHarness({ initialBuildId: "aaaa0001", prevReloadedBuild: "bbbb0004" });
    hLoop.api.handleDetectedUiUpdate({ uiBuildId: "bbbb0004", kind: "ui", targets: ["cockpit"] });
    await new Promise((r) => setTimeout(r, 350));
    expect(hLoop.getReloadCount()).toBe(0);

    // 5. IME composition deferral: defers reload while composing pinyin, reloads cleanly after compositionend
    const hIme = createCockpitHotReloadHarness({ initialBuildId: "aaaa0001" });
    hIme.api.state.isComposing = true;
    hIme.api.handleDetectedUiUpdate({ uiBuildId: "cccc0005", kind: "ui", targets: ["cockpit"] });
    await new Promise((r) => setTimeout(r, 350));
    expect(hIme.getReloadCount()).toBe(0);
    expect(hIme.api.state.pendingAutoReloadBuildId).toBe("cccc0005");
    hIme.api.state.isComposing = false;
    hIme.api.flushPendingAutoReload();
    await new Promise((r) => setTimeout(r, 350));
    expect(hIme.getReloadCount()).toBe(1);

    // 6. Modal open deferral: defers while modal is open, reloads once closed
    const hModal = createCockpitHotReloadHarness({ initialBuildId: "aaaa0001", modalOpen: true });
    hModal.api.handleDetectedUiUpdate({ uiBuildId: "dddd0006", kind: "ui", targets: ["all"] });
    await new Promise((r) => setTimeout(r, 350));
    expect(hModal.getReloadCount()).toBe(0);
    hModal.setModalOpen(false);
    hModal.api.flushPendingAutoReload();
    await new Promise((r) => setTimeout(r, 350));
    expect(hModal.getReloadCount()).toBe(1);
  });

  it("keeps Cockpit inputs editable across SSE disconnect (readyState=2), never clears text, and auto-pushes offline drafts on SSE reconnect", async () => {
    const scriptSource = renderCockpitScript({ apiPrefix: "/api/workbench-v2", embeddedHost: "antigravity" });
    const draftStore = makeMemStorage();
    const putCalls: any[] = [];
    let daemonOnline = false;
    const esInstances: any[] = [];

    class FakeEventSource {
      url: string;
      readyState = 1;
      onopen: any = null;
      onerror: any = null;
      listeners = new Map<string, Array<(ev?: any) => void>>();
      constructor(url: string) {
        this.url = url;
        esInstances.push(this);
      }
      addEventListener(type: string, fn: any) {
        const arr = this.listeners.get(type) || [];
        arr.push(fn);
        this.listeners.set(type, arr);
      }
      close() { this.readyState = 2; }
    }

    const homeInput = { id: "homeQuickInput", value: "", disabled: false, addEventListener() {}, removeEventListener() {} };
    const statusEl = { id: "bottomStatusText", textContent: "本地核心运行中" };
    const ctx: any = {
      setTimeout,
      clearTimeout,
      AbortController,
      URLSearchParams,
      EventSource: FakeEventSource,
      document: {
        hidden: false,
        activeElement: null,
        documentElement: { getAttribute: () => "antigravity", setAttribute() {}, classList: { add() {}, toggle() {} }, style: { setProperty() {} } },
        body: { classList: { add() {}, remove() {} } },
        getElementById: (id: string) => (id === "homeQuickInput" ? homeInput : (id === "bottomStatusText" ? statusEl : null)),
        querySelector: () => null,
        querySelectorAll: () => [],
        addEventListener() {},
      },
      location: { origin: "http://127.0.0.1:18956", search: "", href: "http://127.0.0.1:18956/", reload() {} },
      fetch: async (url: string, init?: any) => {
        if (!daemonOnline) throw new Error("ECONNREFUSED");
        if (String(url).startsWith(UI_DRAFTS_ROUTE_PATH) && init?.method === "PUT") {
          const body = JSON.parse(init.body || "{}");
          putCalls.push(body);
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, applied: true, draft: body }) };
        }
        if (String(url).startsWith(UI_DRAFTS_ROUTE_PATH) && (!init || init.method === "GET")) {
          const latest = putCalls[putCalls.length - 1] || null;
          return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true, draft: latest, clearedAt: 0 }) };
        }
        return { ok: true, status: 200, text: async () => JSON.stringify({ ok: true }) };
      },
      addEventListener() {},
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    ctx.__EXOSKELETON_STANDALONE__ = { buildId: "aaaa0001", embeddedHost: "antigravity", apiPrefix: "/api/workbench-v2" };
    ctx.__EXO_DRAFT_STORAGE__ = draftStore;

    const instrumented = scriptSource.replace(
      "  boot();\n})();",
      `  registerHomeQuickDraftBinding();
  refreshHealthMeta = function () { return Promise.resolve(); };
  refreshWorkbenchState = refreshWorkspacesOverview = refreshCustomRoomGroups = refreshVitals = refreshMobileHosts = function () { return Promise.resolve(); };
  globalThis.__api = { state, connectSse, recordLocalInputDraft };
})();`,
    );
    vm.runInNewContext(instrumented, ctx, { timeout: 2000 });

    ctx.__api.connectSse();
    expect(esInstances).toHaveLength(1);
    const firstEs = esInstances[0];
    firstEs.onopen?.();

    // Daemon shuts down -> SSE closes with readyState = 2 -> user keeps typing in Antigravity!
    firstEs.readyState = 2;
    firstEs.onerror?.();
    expect(homeInput.disabled).toBe(false);
    expect(statusEl.textContent).toContain("草稿已本地保存");

    homeInput.value = "关闭主界面期间在反重力继续敲的字";
    ctx.__api.recordLocalInputDraft("home:quick", homeInput.value, { multiBrain: false }, { immediate: true });
    expect(homeInput.value).toBe("关闭主界面期间在反重力继续敲的字");
    expect(draftStore.getItem("exo.ui.drafts.v1")).toContain("关闭主界面期间在反重力继续敲的字");
    expect(putCalls).toHaveLength(0);

    // Wait for backoff SSE reconnect (~1000ms) after daemon comes back online
    daemonOnline = true;
    expect(await waitFor(() => esInstances.length >= 2, 2500)).toBe(true);
    esInstances[1].onopen?.();
    expect(await waitFor(() => putCalls.some((p) => p.scopeKey === "home:quick" && p.text === "关闭主界面期间在反重力继续敲的字"), 1500)).toBe(true);
    expect(statusEl.textContent).toBe("本地核心运行中");
  });

  it("auto-reloads /swarm page on targeted ui.updated with anti-loop and IME composition deferral while preserving room draft", async () => {
    const html = renderTeamSwarmPage({ buildId: "1111aaaa" });
    expect(html).toContain('data-ui-build-id="1111aaaa"');
    expect(html).not.toMatch(/\bsetInterval\b/);
    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThanOrEqual(2);

    function runSwarmReloadHarness(prevReloadedBuild = "") {
      const elements = new Map<string, any>();
      const makeEl = (tag: string, id = "") => {
        const listeners = new Map<string, Array<(e?: any) => any>>();
        const classes = new Set<string>();
        const node: any = {
          tagName: tag.toUpperCase(),
          id,
          value: "",
          textContent: "",
          open: false,
          disabled: false,
          style: {},
          dataset: {},
          children: [],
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
          setAttribute() {},
          getAttribute: () => "",
          querySelectorAll: () => [],
          getBoundingClientRect: () => ({ top: 0, bottom: 40, height: 40 }),
          addEventListener(type: string, fn: any) {
            const list = listeners.get(type) || [];
            list.push(fn);
            listeners.set(type, list);
          },
          dispatchEvent(type: string, ev: any = {}) {
            for (const fn of listeners.get(type) || []) fn({ preventDefault() {}, ...ev });
          },
        };
        if (id) elements.set(id, node);
        return node;
      };
      const winListeners = new Map<string, Array<(e?: any) => any>>();
      const localStore = makeMemStorage();
      const sessionStore = makeMemStorage();
      if (prevReloadedBuild) sessionStore.setItem("exo_swarm_reloaded_build", prevReloadedBuild);
      let reloadCount = 0;

      const win: any = {
        document: {
          hidden: false,
          documentElement: {
            setAttribute() {},
            getAttribute: (k: string) => (k === "data-ui-build-id" ? "1111aaaa" : ""),
          },
          getElementById: (id: string) => elements.get(id) || makeEl("div", id),
          createElement: (tag: string) => makeEl(tag),
          createTextNode: (t: string) => ({ textContent: t }),
          querySelectorAll: () => [],
          addEventListener() {},
        },
        location: {
          href: "http://127.0.0.1:18956/swarm?embedded=1&theme=light",
          search: "?embedded=1&theme=light",
          origin: "http://127.0.0.1:18956",
          reload: () => { reloadCount += 1; },
        },
        URLSearchParams,
        localStorage: localStore,
        sessionStorage: sessionStore,
        innerWidth: 1280,
        fetch: async (_url: string, init?: any) => {
          const body = JSON.parse(init?.body || "{}");
          if (body.action === "list") {
            return { ok: true, status: 200, json: async () => ({ ok: true, me: { memberId: "m1", displayName: "测试" }, rooms: [{ roomId: "rm-1", roomName: "测试群", mode: "local", status: "local", bindings: [] }], sessions: [] }) };
          }
          if (body.action === "sync") {
            return { ok: true, status: 200, json: async () => ({ ok: true, room: { roomId: "rm-1", roomName: "测试群", mode: "local", status: "local", bindings: [] }, events: [], wakeLog: [], board: { members: [], tasks: [], prs: [] } }) };
          }
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        },
        parent: { location: { origin: "http://127.0.0.1:18956" }, postMessage() {} },
        addEventListener: (t: string, fn: any) => {
          const arr = winListeners.get(t) || [];
          arr.push(fn);
          winListeners.set(t, arr);
        },
        setTimeout,
        clearTimeout,
      };
      win.window = win;
      win.globalThis = win;
      for (const s of scripts) vm.runInNewContext(s, win);
      return {
        elements,
        localStore,
        sessionStore,
        getReloadCount: () => reloadCount,
        sendParentSse: (event: string, data: any) => {
          for (const fn of winListeners.get("message") || []) {
            fn({ origin: "http://127.0.0.1:18956", data: { type: "exo:sse", event, data } });
          }
        },
      };
    }

    // 1. IME composition defers reload, compositionend triggers auto-reload & preserves draft
    const h = runSwarmReloadHarness();
    await new Promise((r) => setTimeout(r, 80));
    h.elements.get("msgInput")!.value = "多人协作群里的半句话";
    h.elements.get("msgInput")!.dispatchEvent("compositionstart");
    h.sendParentSse("ui.updated", { uiBuildId: "2222bbbb", targets: ["swarm"], kind: "ui" });
    await new Promise((r) => setTimeout(r, 340));
    expect(h.getReloadCount()).toBe(0);
    h.elements.get("msgInput")!.dispatchEvent("compositionend");
    await new Promise((r) => setTimeout(r, 340));
    expect(h.getReloadCount()).toBe(1);
    expect(h.localStore.getItem("exo.teamSwarm.drafts.v1")).toContain("多人协作群里的半句话");
    expect(h.sessionStore.getItem("exo_swarm_reloaded_build")).toBe("2222bbbb");

    // 2. Anti-loop guard blocks repeating same buildId
    const hLoop = runSwarmReloadHarness("2222bbbb");
    await new Promise((r) => setTimeout(r, 60));
    hLoop.sendParentSse("ui.hot_changed", { uiBuildId: "2222bbbb", targets: ["swarm"], kind: "ui" });
    await new Promise((r) => setTimeout(r, 340));
    expect(hLoop.getReloadCount()).toBe(0);
  });
});
