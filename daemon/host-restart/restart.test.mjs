import assert from "node:assert/strict";
import { preflight, runOnce } from "./restart.mjs";
import { checkNetwork, doctorResult } from "./network.mjs";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const snapshot = {
  appId: "codex", desktopPid: 70, bridgePid: 71, backendPid: 72, windowReady: true, idleMs: 5500,
  desktopStartedAt: 100, bridgeStartedAt: 101, backendStartedAt: 102,
};
const after = { ...snapshot, desktopPid: 80, bridgePid: 81, backendPid: 82,
  desktopStartedAt: 4000, bridgeStartedAt: 4001, backendStartedAt: 4002 };
const info = { threadId: "me", turnId: "caller-turn", busyOthers: 0, unverified: 0, callerActive: false };
const exited = { oldDesktopAlive: false, oldBridgeAlive: false, oldBackendAlive: false, replacementPresent: false };

function fixture(p = {}) {
  let now = 3000, open = 0, checks = 0, notify;
  const log = [], writes = [];
  const job = { ...info, phase: "accepted", before: snapshot };
  const adapter = {
    async open() {
      const current = ++open;
      if (current > 1 && p.offline) throw Error("offline");
      return {
        async inspect() { return current === 1 ? (p.first || snapshot) : (p.after || after); },
        async activity() {
          checks++;
          return { ...info, ...p.read?.(checks) };
        },
        onNewWork(cb) { notify = cb; return () => { notify = null; }; },
        dispose() { log.push("dispose"); },
        async network() { log.push("diagnose"); return { ok: !p.failNetwork }; },
        async respond(opts) {
          assert.equal(opts.threadId, info.threadId);
          assert.equal(opts.priorTurnId, info.turnId);
          assert.equal(opts.networkPassed, !p.failNetwork);
          log.push("respond");
          opts.onTurn("check-turn");
          if (p.lost) throw Error("lost");
          return { ok: true, threadRestored: true };
        },
      };
    },
    async close(_old, confirm) {
      if (p.late) notify();
      await confirm();
      assert.equal(writes.at(-1).phase, "closing");
      log.push("close");
      if (p.veto) throw Error("refused");
      return { requested: true };
    },
    async state() { return { ...exited, ...p.state }; },
    async launch() {
      assert.equal(writes.at(-1).oldExited, true);
      log.push("open");
      if (p.unknown) throw Error("lost");
      return { launched: true };
    },
  };
  const save = patch => {
    if (p.badDisk && patch.phase === "closing") throw Error("storage failed");
    writes.push(patch);
    Object.assign(job, patch);
  };
  const run = () => runOnce(adapter, job, save, { clock: () => now, sleep: ms => { now += ms; } });
  return { adapter, run, log, writes, job };
}

test("预检不退出，不把发起轮本身算成无关任务", async () => {
  for (const [read, ready] of [[{ callerActive: true }, true], [{ busyOthers: 1 }, false], [{ unverified: 1 }, false]]) {
    const f = fixture({ read: () => read });
    const result = await preflight(f.adapter, info.threadId);
    assert.equal(result.ready, ready);
    assert.deepEqual(f.log, ["dispose"]);
    assert.deepEqual(f.writes, []);
  }
});

test("原回合结束，旧进程消失，新后台出现，验真只发一次，旧记录不能重放", async () => {
  const f = fixture({ read: n => ({ callerActive: n <= 1 }), after: { ...after, desktopStartedAt: 5000, bridgeStartedAt: 5001, backendStartedAt: 5002 } });
  const result = await f.run();
  assert.equal(result.ok, true);
  assert.equal(result.phase, "verified");
  assert.ok(result.closeRequestedAt >= 4200);
  assert.equal(result.checkTurnId, "check-turn");
  assert.ok(result.checkId);
  await assert.rejects(f.run(), /不能重放/);
  assert.deepEqual(f.log, ["close", "dispose", "open", "diagnose", "respond", "dispose"]);
});

test("用户输入、前后身份漂移、新工作、发起者未结束、未落盘均不退出", async () => {
  for (const opts of [
    { first: { ...snapshot, idleMs: 4999 } }, { first: { ...snapshot, bridgeStartedAt: 105 } },
    { first: { ...snapshot, windowReady: false } }, { late: true }, { badDisk: true },
    { read: () => ({ callerActive: true }) }, { read: () => ({ turnId: "new" }) },
    { read: n => n === 2 ? { busyOthers: 1 } : {} }, { read: () => ({ unverified: 1 }) },
  ]) {
    const f = fixture(opts);
    assert.equal((await f.run()).phase, "stopped");
    assert.equal(f.job.closeRequestedAt, undefined);
    assert.deepEqual(f.log, ["dispose"]);
  }
});

test("退出被拒、旧进程滞留时绝不拉起或补发退出", async () => {
  for (const p of [{ veto: true }, ...Object.keys(exited).slice(0, 3).map(key => ({ state: { [key]: true } }))]) {
    const f = fixture(p);
    assert.equal((await f.run()).phase, "incomplete");
    assert.deepEqual(f.log, ["close", "dispose"]);
  }
});

test("检测到用户已重开时只核验，启动失联绝不重发", async () => {
  const auto = fixture({ state: { replacementPresent: true } });
  assert.equal((await auto.run()).openedBy, "already_open");
  assert.deepEqual(auto.log, ["close", "dispose", "diagnose", "respond", "dispose"]);
  const lost = fixture({ unknown: true });
  assert.equal((await lost.run()).phase, "incomplete");
  assert.deepEqual(lost.log, ["close", "dispose", "open"]);
});

test("任一旧进程、无新桥或手误连错程序，不能冒充新后台", async () => {
  for (const p of [{ offline: true }, { after: { ...after, appId: "different" } },
    ...["desktop", "bridge", "backend"].map(role => ({ after: { ...after, [role+"StartedAt"]: snapshot[role+"StartedAt"] } }))]) {
    const f = fixture(p);
    assert.equal((await f.run()).phase, "incomplete");
    assert.equal(f.job.backendChanged, undefined);
    assert.equal(f.log.filter(v => v === "open").length, 1);
    assert.ok(!f.log.includes("respond") && !f.log.includes("diagnose"));
  }
});

test("诊断失败仍核对会话，验真时丢回执也只发送一次", async () => {
  for (const p of [{ failNetwork: true }, { lost: true }]) {
    const f = fixture(p);
    assert.equal((await f.run()).phase, "incomplete");
    assert.equal(f.job.backendChanged, true);
    assert.equal(f.job.network.ok, !p.failNetwork);
    assert.equal(!!f.job.response?.ok, !p.lost);
    assert.equal(f.log.filter(s => s === "respond").length, 1);
  }
});

test("独立诊断只认 WebSocket 成功行，不记录原始环境信息", async () => {
  const row = "  [ok] websocket    connected (HTTP 101 Switching Protocols) · 15s timeout";
  const res = await checkNetwork("verified.exe", (file, args, opts, done) => {
    assert.equal(file, "verified.exe");
    assert.deepEqual(args, ["doctor", "--network-only", "--no-color", "--ascii", "--summary"]);
    assert.ok(opts.windowsHide && !opts.shell && opts.timeout);
    done(null, "private-env\r\n" + row + "\r\n[ok] reachability HTTP\r\n1 warn | 0 fail degraded", "private-env");
  });
  assert.deepEqual(res, { ok: true, websocket101: true, http: true });
  for (const fail of ["HTTP 101", row.replace("101", "200"), row.replace("ok", "!!"), row + "\n[!!] websocket failed"]) {
    assert.equal(doctorResult(fail).ok, false);
  }
  assert.equal(doctorResult(row, { killed: true }).ok, false);
});
