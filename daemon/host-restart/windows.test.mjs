import assert from "node:assert/strict";
import { createWindowsDriver } from "./windows.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

const meta = Object.freeze({
  pid: 31, codexPid: 41, codexBin: "C:\\示例目录\\Codex\\codex.exe",
  token: "never-copy", host: "irrelevant", port: 17,
});
const id = Object.freeze({
  appId: "OpenAI.Codex_2p2nqsd0c76g0!App",
  desktopPid: 11, desktopStartedAt: 1_700_000_000_000,
  bridgePid: 31, bridgeStartedAt: 1_700_000_000_050,
  backendPid: 41, backendStartedAt: 1_700_000_000_100,
});
const snapshot = Object.freeze({ ...id, idleMs: 5000, windowReady: true });
const exited = Object.freeze({
  oldDesktopAlive: false, oldBridgeAlive: false, oldBackendAlive: false, replacementPresent: false,
});
const opened = Object.freeze({ launched: true, replacementPresent: false });
const replaced = Object.freeze({ launched: false, replacementPresent: true });

// Always supply an in-memory transport. Even on Windows these tests cannot call the native driver.
function simulated(overrides = {}) {
  const calls = [];
  const responses = {
    inspect: snapshot, verify: snapshot, close: { requested: true }, state: exited, launch: opened,
    ...overrides,
  };
  const driver = createWindowsDriver(async (action, data, confirm) => {
    if (action === "close") await confirm();
    calls.push({ action, data });
    const response = responses[action];
    if (response instanceof Error) throw response;
    return response;
  });
  return { ...driver, calls, actions: () => calls.map(c => c.action) };
}

test("桥记录和进程快照都只传必要字段，路径可含中文", async () => {
  const os = simulated({ inspect: { ...snapshot, commandLine: "private" } });
  assert.deepEqual(await os.inspectWindows(meta), snapshot);
  assert.deepEqual(os.calls, [{
    action: "inspect", data: { bridgePid: 31, backendPid: 41, codexBin: meta.codexBin },
  }]);
  await os.windowsState({ ...snapshot, unrelated: "private" });
  assert.deepEqual(os.calls.at(-1).data, id);
});

test("身份不完整、入口错误和伪造路径均在调用前拒绝", async () => {
  const os = simulated();
  for (const change of [
    { pid: -1 }, { codexPid: 31 }, { pid: "31" }, { codexBin: "codex.exe" },
    { codexBin: "C:\\apps\\other.exe" }, { codexBin: "\\\\remote\\bin\\codex.exe" },
  ]) await assert.rejects(os.inspectWindows({ ...meta, ...change }), /已认证/);
  for (const change of [
    { appId: "OpenAI.Codex_2p2nqsd0c76g0!Skydive" }, { desktopPid: 31 },
    { bridgeStartedAt: 0 }, { backendStartedAt: id.desktopStartedAt },
  ]) {
    await assert.rejects(os.closeWindows({ ...snapshot, ...change }), /身份|注册/);
    await assert.rejects(os.launchWindows({ ...snapshot, ...change }), /身份|注册/);
  }
  assert.deepEqual(os.calls, []);
});

test("真实父链必须对应认证桥给出的两个进程号", async () => {
  for (const change of [{ backendPid: 42 }, { bridgePid: 32 }]) {
    const os = simulated({ inspect: { ...snapshot, ...change } });
    await assert.rejects(os.inspectWindows(meta), /不匹配/);
    assert.deepEqual(os.actions(), ["inspect"]);
  }
});

test("原进程号被复用或任何一环换人，均不发出关窗请求", async () => {
  for (const key of ["desktopPid", "bridgePid", "backendPid", "desktopStartedAt", "bridgeStartedAt", "backendStartedAt"]) {
    const os = simulated({ verify: { ...snapshot, [key]: snapshot[key] + 1 } });
    await assert.rejects(os.closeWindows(snapshot), /身份已经变化/);
    assert.deepEqual(os.actions(), ["verify"]);
  }
});

test("关闭前新增输入、托盘驻留、多窗口和静默时间未知均停止", async () => {
  for (const [verify, reason] of [
    [{ ...snapshot, idleMs: 4999 }, /键鼠/],
    [{ ...snapshot, windowReady: false }, /托盘/],
    [new Error("同一 Codex 进程有多个可见窗口"), /多个可见窗口/],
    [{ ...snapshot, idleMs: -1 }, /输入/],
  ]) {
    const os = simulated({ verify });
    await assert.rejects(os.closeWindows(snapshot), reason);
    assert.deepEqual(os.actions(), ["verify"]);
  }
});

test("只允许同一实例一次正常关闭，刚好静默 5 秒可以请求", async () => {
  const os = simulated();
  const results = await Promise.allSettled([os.closeWindows(snapshot, () => {}), os.closeWindows(snapshot, () => {})]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1);
  assert.deepEqual(os.calls.filter(c => c.action === "close"), [{ action: "close", data: id }]);
});

test("最后一次本机检查拒绝或返回不确定时，不重发关窗", async () => {
  for (const close of [new Error("键鼠输入"), new Error("结果未确认"), { requested: false }]) {
    const os = simulated({ close });
    await assert.rejects(os.closeWindows(snapshot, () => {}), /键鼠|确认/);
    await assert.rejects(os.closeWindows(snapshot), /已经请求/);
    assert.equal(os.actions().filter(a => a === "close").length, 1);
    assert.ok(!os.actions().includes("launch"));
  }
});

test("Windows 关窗前发现新工作，绝不发出正常关窗请求", async () => {
  const os = simulated();
  await assert.rejects(os.closeWindows(snapshot, () => { throw new Error("有新工作"); }), /新工作/);
  assert.deepEqual(os.actions(), ["verify"]);
});

test("旧桌面、桥或后台任一个尚活着，或状态不明，均不重新启动", async () => {
  for (const change of [
    { oldDesktopAlive: true }, { oldBridgeAlive: true }, { oldBackendAlive: true },
    { replacementPresent: null }, { oldBackendAlive: 0 },
  ]) {
    const os = simulated({ state: { ...exited, ...change } });
    await assert.rejects(os.launchWindows(snapshot), /尚未退出|无法确认/);
    assert.deepEqual(os.actions(), ["state"]);
  }
});

test("应用自行重开时无论在何次核对发现，均保留新进程", async () => {
  const early = simulated({ state: { ...exited, replacementPresent: true } });
  assert.deepEqual(await early.launchWindows(snapshot), replaced);
  assert.deepEqual(early.actions(), ["state"]);
  const late = simulated({ launch: replaced });
  assert.deepEqual(await late.launchWindows(snapshot), replaced);
  assert.deepEqual(late.actions(), ["state", "launch"]);
});

test("激活原包一次，线程号不进入系统参数，超时也不重复激活", async () => {
  for (const launch of [opened, new Error("结果未确认"), {}]) {
    const os = simulated({ launch });
    const result = os.launchWindows(snapshot, "codex://untrusted");
    if (launch === opened) assert.deepEqual(await result, opened);
    else await assert.rejects(result, /确认/);
    await assert.rejects(os.launchWindows(snapshot), /已经请求/);
    assert.deepEqual(os.calls.filter(c => c.action === "launch"), [{ action: "launch", data: id }]);
  }
});
