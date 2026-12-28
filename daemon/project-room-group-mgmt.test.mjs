import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import vm from "node:vm";
import { keyOf } from "./project-room-feed.mjs";
import { renderProjectRoom } from "./project-room-page.mjs";
import { createProjectRoom } from "./project-room.mjs";
import { mountSessionRelayRoutes } from "./session-relay.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const now = () => new Date().toISOString();

function withFixture(name, fn) {
  test(name, async () => {
    const root = resolve(tmpdir());
    const home = mkdtempSync(join(root, "exo-room-group-mgmt-"));
    const wsA = join(home, "proj-alpha");
    const wsB = join(home, "proj-beta");
    mkdirSync(wsA, { recursive: true });
    mkdirSync(wsB, { recursive: true });

    const ag1Sid = randomUUID();
    const ag2Sid = randomUUID();
    const cx1Sid = randomUUID();
    const cx2Sid = randomUUID();
    const dsh1Sid = "dsh-work-01";
    const dshTeaSid = "dsh-tea-timer";

    const ids = {
      ag1: keyOf("antigravity", ag1Sid),
      ag2: keyOf("antigravity", ag2Sid),
      cx1: keyOf("codex", cx1Sid),
      cx2: keyOf("codex", cx2Sid),
      dsh1: keyOf("dsh", dsh1Sid),
      dshTea: keyOf("dsh", dshTeaSid),
    };
    const sids = { ag1Sid, ag2Sid, cx1Sid, cx2Sid, dsh1Sid, dshTeaSid };

    const events = new Map([[wsA, []], [wsB, []]]);
    const projects = [
      { workspaceDir: wsA, name: "课题甲", isActive: true },
      { workspaceDir: wsB, name: "课题乙", isActive: false },
    ];
    const catalog = [
      { id: ag1Sid, hostId: "antigravity", workspaceDir: wsA, title: "反重力主控", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: ag2Sid, hostId: "antigravity", workspaceDir: wsB, title: "反重力排版", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: cx1Sid, hostId: "codex", workspaceDir: wsA, title: "Codex架构", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: cx2Sid, hostId: "codex", workspaceDir: wsB, title: "Codex自由基", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: dsh1Sid, hostId: "dsh", workspaceDir: wsA, title: "DSH执行窗", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
      { id: dshTeaSid, hostId: "dsh", workspaceDir: wsB, title: "DSH泡茶倒计时", updatedAt: now(), runState: "RUN_STATE_RUNNING" },
    ];

    const c = {
      home, wsA, wsB, ids, sids, catalog, events,
      relaySent: [], codexSent: [],
    };
    const facade = {
      listAllSessions: async ({ hostId }) => ({ ok: true, sessions: c.catalog.filter(x => x.hostId === hostId) }),
      roomLetters: ws => c.relay.roomLetters(ws),
      getFullDelivery: args => c.relay.getFullDelivery(args),
      ackDelivery: args => c.relay.ackDelivery(args),
      sendToSession: async args => {
        c.relaySent.push(args);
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
            c.codexSent.push(args);
            return { ok: true, hostId: "codex", sessionId: args.sessionId, deliveryId: "SD-cx-" + randomUUID().slice(0, 8), wakeState: "inserted" };
          },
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

withFixture("自定义建群精准拉 4 位会话（不混入其他活跃会话），支持发信、AI 成员读写签收、改名与软解散", async c => {
  const chosen4 = [c.ids.ag1, c.ids.cx1, c.ids.cx2, c.ids.dsh1];

  // Agent cannot manage groups
  assert.equal((await c.room.run({ action: "create_group", title: "越权群", memberIds: chosen4, actor: "codex", sessionId: c.sids.cx1Sid })).status, 403);

  // Create custom group with exact 4 members + idempotency check
  const created = await c.room.run({ action: "create_group", title: "课题推进四人组", memberIds: chosen4, requestId: "cg-req-1" });
  assert.equal(created.ok, true);
  assert.match(created.workspaceDir, /^group-[a-z0-9]{8}$/);
  assert.equal(created.group.members.length, 4);
  const groupId = created.workspaceDir;

  const replay = await c.room.run({ action: "create_group", title: "课题推进四人组", memberIds: chosen4, requestId: "cg-req-1" });
  assert.equal(replay.replay, true);
  assert.equal(replay.workspaceDir, groupId);

  // Registry file & independent room log file persisted on disk
  const regPath = join(c.home, "tape", "rooms-registry.json");
  const logPath = join(c.home, "tape", "room-" + groupId + ".jsonl");
  assert.equal(existsSync(regPath), true);
  assert.equal(existsSync(logPath), true);

  // Projects list (plain and overview) includes custom group with markers
  const plainProjects = await c.room.run({ action: "projects" });
  const customEntry = plainProjects.projects.find(p => p.workspaceDir === groupId);
  assert.ok(customEntry);
  assert.equal(customEntry.isCustomGroup, true);
  assert.equal(customEntry.kind, "custom");
  assert.equal(customEntry.title, "课题推进四人组");

  const overview = await c.room.run({ action: "projects", summary: "overview" });
  const ovCustom = overview.projects.find(p => p.workspaceDir === groupId);
  assert.equal(ovCustom.memberCount, 4);
  assert.equal(ovCustom.isCustomGroup, true);

  // History has ONLY the exact 4 members; the other 2 active sessions are NOT mixed in
  const hist = await c.room.run({ action: "history", workspaceDir: groupId });
  assert.equal(hist.ok, true);
  assert.equal(hist.isCustomGroup, true);
  assert.deepEqual(hist.participants.map(p => p.id).sort(), [...chosen4].sort());
  assert.ok(!hist.participants.some(p => p.id === c.ids.ag2 || p.id === c.ids.dshTea));
  assert.ok(hist.candidates.some(p => p.id === c.ids.ag2));
  assert.ok(hist.candidates.some(p => p.id === c.ids.dshTea));
  assert.ok(hist.messages.some(m => m.kind === "system" && m.text.includes("课题推进四人组") && m.text.includes("4 位成员")));

  // Broadcast to custom group delivers to all 4 and never touches excluded active sessions
  const sent = await c.room.run({
    action: "send", workspaceDir: groupId, broadcast: true,
    targets: chosen4, text: "各位同步一下课题进度", requestId: "msg-1",
  });
  assert.equal(sent.ok, true);
  assert.equal(sent.partial, false);
  assert.equal(sent.message.targets.length, 4);
  assert.equal(c.codexSent.length, 2);
  assert.equal(c.relaySent.length, 2);
  assert.ok(!c.relaySent.some(r => r.targetSessionId === c.sids.ag2Sid || r.targetSessionId === c.sids.dshTeaSid));

  // Member agent can read projects, history, context, send discussion, and ack in custom group
  const cxProjects = await c.room.run({ action: "projects", actor: "codex", sessionId: c.sids.cx2Sid });
  assert.ok(cxProjects.projects.some(p => p.workspaceDir === groupId && p.isCustomGroup === true));
  const cxHist = await c.room.run({ action: "history", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx2Sid });
  assert.equal(cxHist.ok, true);
  assert.ok(cxHist.messages.some(m => m.id === sent.message.id));
  const cxCtx = await c.room.run({ action: "context", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx2Sid });
  assert.equal(cxCtx.ok, true);
  assert.match(cxCtx.context, /自建群聊/);
  const cxAck = await c.room.run({
    action: "ack", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx2Sid,
    messageId: sent.message.id, requestId: "ack-1", summary: "已收到课题安排",
  });
  assert.equal(cxAck.acknowledged, true);
  const cxDiscuss = await c.room.run({
    action: "send", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx2Sid,
    text: "自由基源部分我今晚补齐", replyTo: sent.message.id, requestId: "reply-1",
  });
  assert.equal(cxDiscuss.ok, true);

  // Outsider agent (ag2) cannot access custom group
  assert.equal((await c.room.run({ action: "history", workspaceDir: groupId, actor: "antigravity", sessionId: c.sids.ag2Sid })).status, 403);

  // Rename persists across restart
  const renamed = await c.room.run({ action: "rename_group", workspaceDir: groupId, title: "课题终稿冲刺群" });
  assert.equal(renamed.ok, true);
  assert.equal(renamed.title, "课题终稿冲刺群");
  c.restart();
  const afterRename = await c.room.run({ action: "history", workspaceDir: groupId });
  assert.equal(afterRename.title, "课题终稿冲刺群");
  assert.ok(afterRename.messages.some(m => m.kind === "system" && m.text.includes("课题终稿冲刺群")));

  // Dissolve hides group from active list and blocks access while keeping log file intact
  const dissolved = await c.room.run({ action: "dissolve_group", workspaceDir: groupId });
  assert.equal(dissolved.ok, true);
  assert.equal(dissolved.dissolved, true);
  c.restart();
  const afterDissolveProjects = await c.room.run({ action: "projects" });
  assert.ok(!afterDissolveProjects.projects.some(p => p.workspaceDir === groupId));
  assert.equal((await c.room.run({ action: "history", workspaceDir: groupId })).status, 404);
  assert.equal(existsSync(logPath), true);
  assert.match(readFileSync(logPath, "utf8"), /课题终稿冲刺群/);
});

withFixture("kick 在自定义群、@all 大群和项目群持久化踢人防复活，保留历史发言，并可通过 join 重新拉回", async c => {
  // 1) Custom group kick + history preservation + restart persistence + join restore
  const created = await c.room.run({
    action: "create_group", title: "测试踢人群",
    memberIds: [c.ids.ag1, c.ids.cx1, c.ids.dsh1],
  });
  const groupId = created.workspaceDir;

  // cx1 speaks before getting kicked
  const spoke = await c.room.run({
    action: "send", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx1Sid,
    text: "我先留一条历史记录", requestId: "cx1-spoke",
  });
  assert.equal(spoke.ok, true);

  // Kick cx1
  const kicked = await c.room.run({ action: "kick", workspaceDir: groupId, participantId: c.ids.cx1 });
  assert.equal(kicked.ok, true);
  assert.equal(kicked.kicked, true);
  assert.match(kicked.message.text, /移出群聊/);

  // Restart and verify cx1 does not come back, old message preserved, cx1 appears in candidates
  c.restart();
  const hCustom = await c.room.run({ action: "history", workspaceDir: groupId });
  assert.ok(!hCustom.participants.some(p => p.id === c.ids.cx1));
  assert.ok(hCustom.candidates.some(p => p.id === c.ids.cx1));
  const preserved = hCustom.messages.find(m => m.id === spoke.message.id);
  assert.ok(preserved);
  assert.equal(preserved.text, "我先留一条历史记录");
  assert.ok(preserved.from && !preserved.from.includes("undefined"));
  assert.ok(hCustom.messages.some(m => m.kind === "system" && m.text.includes("移出群聊")));
  assert.equal((await c.room.run({ action: "history", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx1Sid })).status, 403);

  // Re-invite cx1 via join -> clears kicked and restores active membership
  const rejoined = await c.room.run({ action: "join", workspaceDir: groupId, participantId: c.ids.cx1, requestId: "rejoin-cx1" });
  assert.equal(rejoined.ok, true);
  c.restart();
  const hCustomBack = await c.room.run({ action: "history", workspaceDir: groupId });
  assert.ok(hCustomBack.participants.some(p => p.id === c.ids.cx1));
  assert.ok(!hCustomBack.candidates.some(p => p.id === c.ids.cx1));
  assert.equal((await c.room.run({ action: "history", workspaceDir: groupId, actor: "codex", sessionId: c.sids.cx1Sid })).ok, true);

  // 2) @all kick active DSH tea timer -> stays kicked across restart -> join brings back
  const allBefore = await c.room.run({ action: "history", workspaceDir: "@all" });
  assert.ok(allBefore.participants.some(p => p.id === c.ids.dshTea));

  const kickAll = await c.room.run({ action: "kick", workspaceDir: "@all", participantId: c.ids.dshTea });
  assert.equal(kickAll.ok, true);
  c.restart();

  const allAfter = await c.room.run({ action: "history", workspaceDir: "@all" });
  assert.ok(!allAfter.participants.some(p => p.id === c.ids.dshTea));
  assert.ok(allAfter.candidates.some(p => p.id === c.ids.dshTea));
  assert.ok(allAfter.messages.some(m => m.kind === "system" && m.text.includes("移出群聊")));

  // Re-invite DSH tea timer into @all
  const rejoinAll = await c.room.run({ action: "join", workspaceDir: "@all", participantId: c.ids.dshTea, requestId: "rejoin-tea" });
  assert.equal(rejoinAll.ok, true);
  c.restart();
  const allRestored = await c.room.run({ action: "history", workspaceDir: "@all" });
  assert.ok(allRestored.participants.some(p => p.id === c.ids.dshTea));
  assert.ok(!allRestored.candidates.some(p => p.id === c.ids.dshTea));

  // 3) Project room kick + restart persistence + join restore
  const projKick = await c.room.run({ action: "kick", workspaceDir: c.wsA, participantId: c.ids.dsh1 });
  assert.equal(projKick.ok, true);
  c.restart();
  const projAfter = await c.room.run({ action: "history", workspaceDir: c.wsA });
  assert.ok(!projAfter.participants.some(p => p.id === c.ids.dsh1));
  assert.ok(projAfter.candidates.some(p => p.id === c.ids.dsh1));
  const projRejoin = await c.room.run({ action: "join", workspaceDir: c.wsA, participantId: c.ids.dsh1, requestId: "rejoin-proj-dsh1" });
  assert.equal(projRejoin.ok, true);
  c.restart();
  assert.ok((await c.room.run({ action: "history", workspaceDir: c.wsA })).participants.some(p => p.id === c.ids.dsh1));
});

withFixture("mute_member 静音成员在全群发自动跳过，显式 @点名穿透送达，且状态重启持久化", async c => {
  const created = await c.room.run({
    action: "create_group", title: "免打扰测试群",
    memberIds: [c.ids.cx1, c.ids.cx2, c.ids.dsh1],
  });
  const groupId = created.workspaceDir;

  // Mute cx1
  const muted = await c.room.run({ action: "mute_member", workspaceDir: groupId, participantId: c.ids.cx1, muted: true });
  assert.equal(muted.ok, true);
  assert.equal(muted.muted, true);

  // Persists across restart and exposed on participants[]
  c.restart();
  const hist = await c.room.run({ action: "history", workspaceDir: groupId });
  assert.equal(hist.participants.find(p => p.id === c.ids.cx1).muted, true);
  assert.equal(hist.participants.find(p => p.id === c.ids.cx2).muted, false);

  // Broadcast skips muted cx1 (zero delivery to cx1), delivers to cx2 and dsh1
  const bcast = await c.room.run({
    action: "send", workspaceDir: groupId, broadcast: true,
    targets: [c.ids.cx1, c.ids.cx2, c.ids.dsh1], text: "全群通知（应跳过静音者）", requestId: "bcast-muted",
  });
  assert.equal(bcast.ok, true);
  assert.deepEqual(bcast.skippedMutedIds, [c.ids.cx1]);
  assert.deepEqual(bcast.message.targets.map(t => t.id).sort(), [c.ids.cx2, c.ids.dsh1].sort());
  assert.equal(c.codexSent.length, 1);
  assert.equal(c.codexSent[0].sessionId, c.sids.cx2Sid);
  assert.equal(c.relaySent.length, 1);

  // Explicit @mention penetrates mute and delivers to cx1!
  const directMention = await c.room.run({
    action: "send", workspaceDir: groupId, broadcast: false,
    targets: [c.ids.cx1], text: "@Codex架构 紧急核对一下", requestId: "mention-muted",
  });
  assert.equal(directMention.ok, true);
  assert.deepEqual(directMention.message.targets.map(t => t.id), [c.ids.cx1]);
  assert.equal(c.codexSent.length, 2);
  assert.equal(c.codexSent[1].sessionId, c.sids.cx1Sid);

  // Unmute cx1 -> included in broadcast again
  await c.room.run({ action: "mute_member", workspaceDir: groupId, participantId: c.ids.cx1, muted: false });
  const bcast2 = await c.room.run({
    action: "send", workspaceDir: groupId, broadcast: true,
    targets: [c.ids.cx1, c.ids.cx2, c.ids.dsh1], text: "取消静音后的全群通知", requestId: "bcast-unmuted",
  });
  assert.equal(bcast2.ok, true);
  assert.equal(bcast2.skippedMutedIds, undefined);
  assert.equal(bcast2.message.targets.length, 3);
  assert.equal(c.codexSent.length, 4);

  // Also verify @all mute_member persistence & broadcast skip
  await c.room.run({ action: "mute_member", workspaceDir: "@all", participantId: c.ids.dshTea, muted: true });
  c.restart();
  const allHist = await c.room.run({ action: "history", workspaceDir: "@all" });
  assert.equal(allHist.participants.find(p => p.id === c.ids.dshTea).muted, true);
  const relayCountBefore = c.relaySent.length;
  const allBcast = await c.room.run({
    action: "send", workspaceDir: "@all", broadcast: true,
    targets: allHist.participants.map(p => p.id), text: "总群同步", requestId: "all-bcast-mute",
  });
  assert.equal(allBcast.ok, true);
  assert.ok(allBcast.skippedMutedIds.includes(c.ids.dshTea));
  assert.ok(!c.relaySent.slice(relayCountBefore).some(r => r.targetSessionId === c.sids.dshTeaSid));
});

test("project-room-page 渲染含自建群聊、新建群聊、移出群聊、免打扰、改名与解散入口，且无安全违规与语法错误", () => {
  const html = renderProjectRoom();
  for (const snippet of [
    'data-section="custom-groups"',
    "自建群聊",
    'id="createGroupBtn"',
    "+ 新建群聊",
    'id="renameGroupBtn"',
    "改名",
    'id="dissolveGroupBtn"',
    "解散群聊",
    "移出群聊",
    "免打扰",
    "已静音",
    "create_group",
    "mute_member",
    "rename_group",
    "dissolve_group",
  ]) {
    assert.ok(html.includes(snippet), "Missing expected UI snippet: " + snippet);
  }
  assert.doesNotMatch(html, /\b(?:innerHTML|outerHTML|insertAdjacentHTML|document\.write)\b/);
  assert.doesNotMatch(html, /\bsetInterval\b|\beval\s*\(|\bnew\s+Function\b/);
  assert.doesNotMatch(html, /https?:\/\//i);
  assert.doesNotMatch(html, /\p{Extended_Pictographic}/u);
  const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
  assert.ok(scriptMatch);
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1]));
});

withFixture("前端 UI 联调：+ 新建群聊自动切入、群成员弹窗切换免打扰与移出群聊、改名与解散全流程", async c => {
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
      this.options = [];
      this.scrollTop = 0;
      this.scrollHeight = 100;
      this.clientHeight = 100;
    }
    get isConnected() { return true; }
    get childNodes() { return this.children; }
    get firstChild() { return this.children[0] || null; }
    get nextSibling() {
      const a = this.parentNode?.children;
      return a?.[a.indexOf(this) + 1] || null;
    }
    remove() {
      const a = this.parentNode?.children;
      if (a && a.includes(this)) a.splice(a.indexOf(this), 1);
      this.parentNode = null;
    }
    insertBefore(node, before) {
      if (node === before) return;
      node.remove();
      const i = before ? this.children.indexOf(before) : this.children.length;
      if (i < 0) throw Error("Missing reference node");
      this.children.splice(i, 0, node);
      node.parentNode = this;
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
      const setTokens = arr => { this._className = [...new Set(arr)].join(" "); };
      return {
        add: (...names) => setTokens([...tokens(), ...names]),
        remove: (...names) => setTokens(tokens().filter(t => !names.includes(t))),
        contains: name => tokens().includes(name),
        toggle: (name, force) => {
          const want = force === undefined ? !tokens().includes(name) : Boolean(force);
          if (want) setTokens([...tokens(), name]);
          else setTokens(tokens().filter(t => t !== name));
          return want;
        },
      };
    }
    get textContent() { return this.children.length ? this._text + this.children.map(n => n.textContent).join("") : this._text; }
    set textContent(v) { this.children = []; this._text = v == null ? "" : String(v); }
    setAttribute(name, val) {
      this.attrs.set(name, String(val));
      if (name === "id") this.id = String(val);
      if (name === "class") this._className = String(val);
      if (name === "href") this.href = String(val);
    }
    getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
    removeAttribute(name) { this.attrs.delete(name); }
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
    close() { this.open = false; this.onclose?.(); }
    focus() {}
    scrollIntoView() {}
    getBoundingClientRect() { return { top: 0, bottom: 20 }; }
    click() { if (!this.disabled) return this.onclick?.({ preventDefault() {} }); }
    querySelectorAll(sel) {
      const out = [];
      const walk = n => {
        for (const ch of n.children) {
          const hit = (sel === "button" && ch.tagName === "BUTTON")
            || (sel === 'option[value="all"]' && ch.tagName === "OPTION" && ch.value === "all")
            || (sel === "input" && ch.tagName === "INPUT")
            || (sel.startsWith(".") && ch.classList.contains(sel.slice(1)));
          if (hit) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }
  class OptionNode extends MiniNode {
    constructor(text = "", val = "") { super("option"); this.textContent = text; this.value = val; }
  }

  const byId = new Map();
  const reg = (id, tag = "div") => { const n = new MiniNode(tag); n.id = id; byId.set(id, n); return n; };
  const mode = reg("mode", "select");
  for (const v of ["all", "", "target", "silent"]) { const o = new MiniNode("option"); o.value = v; mode.add(o); }
  mode.value = "all";
  for (const [id, tag] of [
    ["viewBadge", "span"], ["themeToggle", "button"], ["openReport", "button"], ["team", "a"], ["home", "a"],
    ["sidebar", "aside"], ["switch", "select"], ["toggleSidebar", "button"], ["filter", "input"],
    ["sideScroll", "div"], ["allCount", "span"], ["channelAll", "div"],
    ["customCount", "span"], ["createGroupBtn", "button"], ["customChannels", "div"],
    ["projectCount", "span"], ["channels", "div"], ["memberCount", "span"], ["directRoster", "div"],
    ["chatView", "div"], ["title", "h2"], ["summary", "small"], ["clock", "small"],
    ["embeddedReportBtn", "button"], ["renameGroupBtn", "button"], ["dissolveGroupBtn", "button"],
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
  ]) if (!byId.has(id)) reg(id, tag);
  byId.get("directView").hidden = true;
  byId.get("composer").hidden = true;
  byId.get("renameGroupBtn").hidden = true;
  byId.get("dissolveGroupBtn").hidden = true;

  const doc = {
    hidden: false,
    documentElement: new MiniNode("html"),
    getElementById: id => byId.get(id) || null,
    createElement: tag => new MiniNode(tag),
    createTextNode: t => { const n = new MiniNode("#text"); n.textContent = t; return n; },
    addEventListener() {},
  };
  const apiCalls = [];
  const fetchImpl = async (reqUrl, init) => {
    const body = init?.body ? JSON.parse(init.body) : {};
    if (reqUrl === "/api/exoskeleton/mobile/report-desk") {
      return { ok: true, status: 200, json: async () => ({ ok: true, devices: [], reports: [] }) };
    }
    if (reqUrl === "/api/exoskeleton/project-room") {
      apiCalls.push(body);
      const res = await c.room.run(body);
      return { ok: res.ok === true, status: res.ok ? 200 : (res.status || 400), json: async () => res };
    }
    return { ok: false, status: 404, json: async () => ({ ok: false, error: "not found" }) };
  };
  const href = "http://127.0.0.1:18956/rooms";
  const win = {
    document: doc,
    location: { href, origin: new URL(href).origin },
    history: { replaceState() {} },
    URL, URLSearchParams, Option: OptionNode, AbortSignal,
    fetch: fetchImpl,
    crypto: { randomUUID: () => randomUUID() },
    navigator: { clipboard: { writeText: async () => {} } },
    matchMedia: () => ({ matches: false }),
    getSelection: () => ({ toString: () => "" }),
    addEventListener() {},
    setTimeout, clearTimeout,
  };
  win.window = win;
  win.globalThis = win;

  const html = renderProjectRoom();
  const script = html.match(/<script>([\s\S]*)<\/script>/)[1];
  vm.runInNewContext(script, win, { filename: "project-room-page.group-mgmt.js" });
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise(r => setTimeout(r, 15)); };
  await flush();

  // 1. Click "+ 新建群聊", fill name, select 2 checkboxes, confirm -> auto-switches to custom group
  byId.get("createGroupBtn").click();
  await flush();
  assert.equal(byId.get("dialog").open, true);
  assert.equal(byId.get("caption").textContent, "新建群聊");
  const inputs = byId.get("people").querySelectorAll("input");
  const textInput = inputs.find(i => i.type === "text");
  const checkboxes = inputs.filter(i => i.type === "checkbox");
  assert.ok(textInput && checkboxes.length >= 4);
  textInput.value = "自由基联调群";
  checkboxes[0].checked = true; checkboxes[0].onchange();
  checkboxes[1].checked = true; checkboxes[1].onchange();
  await byId.get("confirm").click();
  await flush();

  assert.equal(apiCalls.some(x => x.action === "create_group" && x.title === "自由基联调群" && x.memberIds.length === 2), true);
  assert.equal(byId.get("title").textContent, "自由基联调群");
  assert.equal(byId.get("customCount").textContent, "1 个");
  assert.equal(byId.get("renameGroupBtn").hidden, false);
  assert.equal(byId.get("dissolveGroupBtn").hidden, false);

  // 2. Open "群成员" dialog -> click "免打扰" -> updates to "已静音", then click "移出群聊" -> count drops from 2 to 1
  byId.get("members").click();
  await flush();
  assert.equal(byId.get("caption").textContent, "群成员（共 2 位）");
  const muteBtn = byId.get("people").querySelectorAll("button").find(b => b.textContent === "免打扰");
  assert.ok(muteBtn);
  muteBtn.click();
  await flush();
  assert.equal(apiCalls.some(x => x.action === "mute_member" && x.muted === true), true);
  assert.ok(byId.get("people").querySelectorAll("button").some(b => b.textContent === "已静音"));

  const kickBtn = byId.get("people").querySelectorAll("button").find(b => b.textContent === "移出群聊");
  assert.ok(kickBtn);
  kickBtn.click();
  await flush();
  assert.equal(apiCalls.some(x => x.action === "kick"), true);
  assert.equal(byId.get("caption").textContent, "群成员（共 1 位）");
  assert.match(byId.get("invite").textContent, /拉人进群 \(5\)/);

  // 3. Rename custom group -> title updates
  byId.get("cancel").click();
  byId.get("renameGroupBtn").click();
  await flush();
  const renameInput = byId.get("people").querySelectorAll("input").find(i => i.type === "text");
  renameInput.value = "自由基定稿群";
  await byId.get("confirm").click();
  await flush();
  assert.equal(apiCalls.some(x => x.action === "rename_group" && x.title === "自由基定稿群"), true);
  assert.equal(byId.get("title").textContent, "自由基定稿群");

  // 4. Dissolve custom group -> switches back to @all and customCount becomes 0 个
  byId.get("dissolveGroupBtn").click();
  await flush();
  await byId.get("confirm").click();
  await flush();
  assert.equal(apiCalls.some(x => x.action === "dissolve_group"), true);
  assert.equal(byId.get("customCount").textContent, "0 个");
  assert.equal(byId.get("title").textContent, "全部活跃大群");
  assert.equal(byId.get("renameGroupBtn").hidden, true);
});

