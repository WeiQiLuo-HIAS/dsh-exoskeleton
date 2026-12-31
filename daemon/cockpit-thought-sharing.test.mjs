const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { renderCockpitScript } from "./cockpit-script.mjs";

const one = { topicId: "t1", sourceId: "s1", title: "时间" };
const two = { topicId: "t2", sourceId: "s1", title: "地点 <img>" };
const links = (...rows) => ({ ok: true, links: rows });
const tick = () => new Promise(resolve => setImmediate(resolve));

class Element {
  children = [];
  attrs = {};
  classList = { toggle: (name, on) => { if (name === "hidden") this.hidden = on; } };
  setAttribute(k, v) { this.attrs[k] = v; }
  appendChild(el) { el.parentElement = this; this.children.push(el); }
  get firstElementChild() { return this.children[0]; }
  get lastElementChild() { return this.children.at(-1); }
  contains(el) { return this === el || this.children.some(child => child.contains(el)); }
  remove() { this.parentElement.children = this.parentElement.children.filter(child => child !== this); }
}

// Execute the emitted controller and its real EventSource, fetch and forwarding
// handlers. Only the browser objects, network replies and unrelated stages are faked.
function fixture() {
  const calls = [], forwarded = [], bars = {};
  class Source {
    events = {};
    addEventListener(name, fn) { (this.events[name] ??= []).push(fn); }
    emit(name) {
      const event = { data: JSON.stringify({ topicId: "t1" }) };
      this["on" + name]?.(event);
      for (const fn of this.events[name] ?? []) fn(event);
    }
    close() {}
  }
  const frame = { contentWindow: { postMessage(msg) { forwarded.push(msg.event); } } };
  const document = {
    documentElement: { getAttribute() {} },
    createElement: () => new Element(),
    querySelectorAll: q => q === "[data-live-sharing]" ? Object.values(bars) : [],
    getElementById: id => id === "roomsEmbeddedFrame" ? frame : null
  };
  const ctx = {
    window: { addEventListener() {}, location: { origin: "https://test.invalid" } },
    document, EventSource: Source, setTimeout() {}, clearTimeout() {},
    fetch(url, init) {
      assert.equal(url, "/api/exoskeleton/thought");
      assert.equal(init.method, "POST");
      return new Promise((resolve, reject) => {
        calls.push({
          body: JSON.parse(init.body),
          reply(data, status = 200) { resolve({ ok: status === 200, status, text: async () => JSON.stringify(data) }); },
          offline() { reject(new Error("offline")); }
        });
      });
    }
  };
  const source = renderCockpitScript().replace("  boot();\n})();", [
    "  globalThis.api = {state, bindLiveSharing, unbindLiveSharing, connectSse};",
    "  refreshThoughtTopics = refreshHealthMeta = refreshCustomRoomGroups = refreshCrossHarnessExtras = function () {};",
    "  fetchLiveSessionHistory = reconcileActiveDraftBindings = function () {};",
    "  flushAllDirtyDrafts = function () { return Promise.resolve(); };",
    "})();"
  ].join("\n"));
  runInNewContext(source, ctx, { timeout: 1000 });
  const { state, bindLiveSharing, unbindLiveSharing, connectSse } = ctx.api;
  state.roomsFrameLoaded = true;
  connectSse();
  function show(slot = "primary", hostId = "codex", sessionId = "same") {
    const key = hostId + "::" + sessionId;
    const entry = state.liveSessionCache[key] ??= {
      hostId, sessionId, key, title: "原会话", notice: "新消息", hasNewBelow: true
    };
    if (slot === "primary") Object.assign(state, { activeView: "live_session", activeLiveSessionKey: key });
    else state.splitView = { open: true, kind: "session", sessionKey: key };
    if (bars[slot] && bars[slot].entry !== entry) {
      bars[slot].isConnected = false;
      delete bars[slot];
    }
    const input = { value: "尚未发出的文字", focus() { document.activeElement = this; } };
    const bar = bars[slot] ??= Object.assign(new Element(), {
      entry, input, hidden: true, isConnected: true, parentElement: { querySelector: () => input }
    });
    bindLiveSharing(entry, { querySelector: () => bar });
    return bar;
  }
  function hide() {
    unbindLiveSharing({ querySelector: () => bars.primary });
    state.activeView = "home";
  }
  return { show, hide, calls, document, forwarded, es: state.sseSource };
}

test("both panes share one read and one stop per source, leaving other topics, drafts and new messages intact", async () => {
  const { show, calls, document, es } = fixture();
  const a = show(), b = show("split");
  a.input.focus();
  show();
  assert.deepEqual(calls.map(c => c.body), [{ action: "sharing", source: { hostId: "codex", sessionId: "same" } }]);
  calls[0].reply(links(one, two));
  await tick();
  assert.equal(a.children[1].firstElementChild.textContent, "后续问答会进入《地点 <img>》");
  const saved = b.children[0].lastElementChild.onclick;
  a.children[0].lastElementChild.onclick();
  b.children[0].lastElementChild.onclick();
  saved();
  assert.equal(calls.length, 2);
  const { requestId, ...body } = calls[1].body;
  assert.ok(requestId);
  assert.deepEqual(body, { action: "dialogue_stop", topicId: "t1", sourceId: "s1" });
  assert.equal(b.children[0].lastElementChild.attrs["aria-disabled"], "true");
  es.emit("thought.updated");
  calls[1].reply({ ok: true, sharingStopped: true, requestId, topic: { title: "别的标题" } });
  await tick();
  assert.equal(calls[3].body.action, "sharing");
  calls[3].reply(links(two));
  await tick();
  calls[2].reply(links(one, two));
  await tick();
  for (const bar of [a, b]) {
    assert.equal(bar.children.length, 1);
    assert.equal(bar.children[0].firstElementChild.textContent, "后续问答会进入《地点 <img>》");
    assert.equal(bar.entry.title, "原会话");
    assert.equal(bar.entry.notice, "新消息");
    assert.equal(bar.entry.hasNewBelow, true);
  }
  assert.equal(document.activeElement, a.input);
  assert.equal(a.input.value, "尚未发出的文字");
});

test("thought updates and SSE reconnect refresh mounted sources, ordinary traffic does not", async () => {
  const { show, calls, es, forwarded } = fixture();
  const a = show(), b = show("split");
  calls[0].reply(links(one));
  await tick();
  es.emit("open");
  es.emit("session.message_sent");
  es.emit("session.message_injected");
  es.emit("session.delivery_acked");
  show();
  assert.equal(calls.length, 1);
  es.emit("thought.updated");
  es.emit("error");
  calls[1].reply(links());
  await tick();
  assert.equal(b.children[0].lastElementChild.textContent, "重新核实");
  assert.match(a.children[0].firstElementChild.textContent, /共享状态待确认/);
  es.emit("open");
  assert.equal(calls.length, 3);
  calls[2].reply(links());
  await tick();
  assert.ok(a.hidden && b.hidden);
  assert.deepEqual(forwarded.slice(-3), ["thought.updated", "sse.error", "sse.open"]);
});

test("late results cannot cross hosts or revive old links after a switch, hidden panes recheck on return", async () => {
  const { show, hide, calls, es } = fixture();
  show("primary", "codex", "__new__");
  assert.equal(calls.length, 0);
  show();
  const ag = show("primary", "antigravity");
  assert.equal(calls[1].body.source.hostId, "antigravity");
  calls[1].reply(links(two));
  await tick();
  ag.children[0].lastElementChild.onclick();
  const current = show();
  calls[3].reply(links());
  await tick();
  calls[0].reply(links(one));
  calls[2].reply({ ok: true, sharingStopped: true });
  await tick();
  assert.ok(current.hidden);
  hide();
  es.emit("thought.updated");
  assert.equal(calls.length, 4);
  assert.equal(show(), current);
  calls[4].reply(links(one));
  await tick();
  assert.equal(current.children[0].firstElementChild.textContent, "后续问答会进入《时间》");
});

test("unsupported and failed requests never announce a stop, an uncertain write retries with its original ID", async () => {
  const { show, es, calls, document } = fixture();
  const bar = show();
  calls[0].reply({ ok: false }, 404);
  await tick();
  assert.ok(bar.hidden);
  es.emit("thought.updated");
  calls[1].reply(links(one));
  await tick();
  const btn = bar.children[0].lastElementChild;
  btn.onclick();
  calls[2].offline();
  await tick();
  calls[3].reply({ ok: true, topics: [] });
  await tick();
  assert.equal(btn.textContent, "重新核实");
  btn.onclick();
  assert.equal(calls[4].body.action, "sharing");
  calls[4].reply(links(one));
  await tick();
  assert.equal(btn.textContent, "重试停止");
  btn.onclick();
  assert.deepEqual(calls[5].body, calls[2].body);
  calls[5].reply({ ok: true });
  await tick();
  calls[6].reply(links(one));
  await tick();
  assert.equal(btn.textContent, "重试停止");
  document.activeElement = btn;
  btn.onclick();
  assert.deepEqual(calls[7].body, calls[2].body);
  calls[7].reply({ ok: true, sharingStopped: true });
  await tick();
  calls[8].reply(links());
  await tick();
  assert.ok(bar.hidden);
  assert.equal(document.activeElement, bar.input);
});
