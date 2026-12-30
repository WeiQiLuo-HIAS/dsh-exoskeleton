import { setTimeout as pause } from "node:timers/promises";
import { randomUUID } from "node:crypto";

const components = ["desktop", "bridge", "backend"];
const same = (a, b) => a.appId === b.appId && components.every(role =>
  a[role + "Pid"] === b[role + "Pid"] && a[role + "StartedAt"] === b[role + "StartedAt"]);
const replaced = (a, b, since) => a.appId === b.appId && b.desktopStartedAt >= since &&
  components.every(role => b[role + "StartedAt"] > a[role + "StartedAt"]);

function blocker(activity) {
  const issues = [];
  if (activity.callerProblem) issues.push(activity.callerProblem);
  if (activity.busyOthers) issues.push("还有 " + activity.busyOthers + " 个其他会话或子助手正在工作。等它们结束后再预检。");
  if (activity.unverified) issues.push("有 " + activity.unverified + " 个其他会话未确认空闲，先核实这些任务。");
  return issues.join("");
}

export async function preflight(adapter, threadId) {
  const link = await adapter.open();
  try {
    const before = await link.inspect();
    const activity = await link.activity(threadId);
    const reason = blocker(activity) || (!before.windowReady ? "未找到可正常关闭的唯一主窗口，请检查托盘或弹窗。" : "");
    return { ready: !reason, reason, before, activity };
  } finally { link.dispose(); }
}

// Bounded observation only. None of the state-changing operations are retried.
async function waitFor(ms, observe, message, clock, sleep, interval = 1200) {
  const end = clock() + ms;
  while (clock() < end) {
    const result = await observe();
    if (result) return result;
    if (clock() < end) await sleep(Math.min(interval, end - clock()));
  }
  throw new Error(message);
}

async function finishCaller(adapter, job, save, clock, sleep) {
  const link = await adapter.open();
  let disturbed = false;
  const off = link.onNewWork(() => { disturbed = true; });
  async function ready() {
    const active = await link.activity(job.threadId);
    const reason = blocker(active);
    if (reason) throw new Error(reason);
    if (disturbed || active.threadId !== job.threadId || active.turnId !== job.turnId) {
      throw new Error("交接后出现新的工作、插话或断连，取消关闭。");
    }
    return !active.callerActive;
  }
  try {
    save({ phase: "waiting_idle" });
    await waitFor(120000, async () => {
      if (!(await ready())) return false;
      const current = await link.inspect();
      if (!same(job.before, current)) throw new Error("桌面后台已变化，取消原计划。");
      if (!current.windowReady) throw new Error("窗口已变化，请核实桌面状态。");
      return current.idleMs >= 5000;
    }, "两分钟内没有等到原回合结束及键鼠空闲，已取消。", clock, sleep);
    // Native code requests this final check only after pinning the old window.
    const result = await adapter.close(job.before, async () => {
      if (!(await ready())) throw new Error("原会话再次忙碌，取消关闭。");
      save({ phase: "closing", closeRequestedAt: clock() });
    });
    if (!job.closeRequestedAt || !result?.requested) throw new Error("未核实关窗请求，停止操作。");
  } finally {
    off();
    link.dispose();
  }
}

async function reopen(adapter, job, save, clock, sleep) {
  save({ phase: "waiting_exit" });
  const state = await waitFor(60000, async () => {
    const s = await adapter.state(job.before);
    return !s.oldDesktopAlive && !s.oldBridgeAlive && !s.oldBackendAlive && s;
  }, "旧桌面、连接桥或后台仍在运行，请检查托盘或未处理的弹窗。没有强行关闭或重复启动。", clock, sleep);
  save({ phase: "opening", oldExited: true });
  const opened = state.replacementPresent ? { replacementPresent: true } : await adapter.launch(job.before, job.threadId);
  if (!opened?.launched && !opened?.replacementPresent) throw new Error("无法确认系统是否受理启动，未再尝试。");
  save({ phase: "waiting_backend", openedBy: opened.launched ? "exoskeleton" : "already_open" });
  return waitFor(90000, async () => {
    let next;
    try {
      next = await adapter.open();
      const after = await next.inspect();
      if (replaced(job.before, after, job.closeRequestedAt)) return { link: next, after };
    } catch { /* The new authenticated desktop may not be initialized yet. */ }
    next?.dispose();
    return false;
  }, "未核实新的桌面、连接桥和后台，请检查 Codex 是否已打开并允许后台接收。没有再次启动。", clock, sleep);
}

// save() durably updates the same job object before each irreversible step.
export async function runOnce(adapter, job, save, { clock = Date.now, sleep = pause } = {}) {
  if (job.phase !== "accepted") throw new Error("只能接手刚刚确认的请求，不能重放旧任务。");
  try {
    await finishCaller(adapter, job, save, clock, sleep);
    const { link, after } = await reopen(adapter, job, save, clock, sleep);
    try {
      save({ phase: "network", backendChanged: true, after });
      const network = await link.network().catch(() => ({ ok: false, reason: "无法执行独立网络检查。" }));
      const checkId = randomUUID();
      save({ phase: "response", network, checkId });
      const response = await link.respond({
        threadId: job.threadId, priorTurnId: job.turnId, networkPassed: network.ok === true,
        requestId: checkId, onTurn: id => save({ checkTurnId: id }),
      });
      const ok = response.ok && network.ok;
      save({ phase: ok ? "verified" : "incomplete", response, ok,
        reason: [network.reason, response.reason].filter(Boolean).join(" "), finishedAt: clock() });
    } finally { link.dispose(); }
  } catch (err) {
    save({ phase: job.closeRequestedAt ? "incomplete" : "stopped", ok: false, reason: err.message, finishedAt: clock() });
  }
  return job;
}
