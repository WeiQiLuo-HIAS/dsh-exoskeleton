import { subscribeCodexMuxEvents } from "../codex-local-client.mjs";

// The sidebar omits workers, and the bridge remembers old IDs. Only loaded
// threads on this authenticated desktop can say what is actually running.
async function loadedIds(rpc) {
  const ids = new Set(), seen = new Set();
  let cursor;
  do {
    const page = await rpc("thread/loaded/list", { limit: 100, ...(cursor ? { cursor } : {}) });
    if (!Array.isArray(page?.data)) throw new Error("无法完整读取正在使用的会话。");
    for (const id of page.data) {
      if (!id || typeof id !== "string" || ids.has(id)) throw new Error("会话列表在核对中发生变化。");
      ids.add(id);
    }
    cursor = page.nextCursor;
    if (cursor == null) break;
    if (typeof cursor !== "string" || !cursor || seen.has(cursor)) throw new Error("会话列表翻页异常。");
    seen.add(cursor);
  } while (cursor);
  return ids;
}

export async function readActivity(rpc, threadId) {
  const ids = await loadedIds(rpc);
  const activity = { threadId, loaded: ids.size, busyOthers: 0, unverified: 0 };
  if (!ids.has(threadId)) activity.callerProblem = "请从要恢复的 Codex 桌面原会话发起，当前没有可接回的原会话。";
  for (const id of ids) {
    const { thread } = await rpc("thread/read", { threadId: id, includeTurns: false });
    if (thread?.id !== id) throw new Error("读取到的会话与所查原号不符。");
    const status = thread.status?.type;
    if (id === threadId && (!thread.path || thread.ephemeral || thread.canAcceptDirectInput === false)) {
      activity.callerProblem = "临时助手可以查看忙闲。请由机主指定的 Codex 桌面原会话发起。";
      continue;
    }
    if (id !== threadId && status === "active") {
      activity.busyOthers++;
      continue;
    }
    const latest = await rpc("thread/turns/list", {
      threadId: id, sortDirection: "desc", limit: 1, itemsView: "notLoaded",
    });
    const turn = latest?.data?.[0];
    const running = status === "active" && turn?.status === "inProgress";
    const idle = status === "idle" && (turn
      ? ["completed", "failed", "interrupted"].includes(turn.status) && (turn.status !== "interrupted" || !!turn.completedAt)
      : Array.isArray(latest?.data) && latest.data.length === 0 && !latest.nextCursor);
    if (id === threadId) {
      if (!turn?.id || (!running && !(idle && turn.status === "completed" && !turn.error)) || thread.status.activeFlags?.length) {
        activity.callerProblem = "原会话正在等输入、等待批准或尚未正常结束，未安排重启。";
        continue;
      }
      Object.assign(activity, { turnId: turn.id, callerActive: running, cwd: thread.cwd });
    } else if (!idle || thread.status.activeFlags?.length) {
      activity.unverified++;
    }
  }
  const end = await loadedIds(rpc);
  if (ids.size !== end.size || [...ids].some(id => !end.has(id))) throw new Error("核对期间有会话加入或退出，请重新预检。");
  return activity;
}

export async function connectDesktop(exoHome, open = subscribeCodexMuxEvents) {
  const listeners = new Set();
  let disconnected = false;
  const notify = msg => { for (const fn of listeners) fn(msg); };
  let conn;
  try {
    conn = await open({
      exoHome, strictDesktop: true, onEvent: notify,
      onClose() { disconnected = true; notify(null); },
    });
  } catch (e) {
    if (e.message === "mux_desktop_ambiguous") throw new Error("发现多个 Codex 桌面连接，无法唯一确认目标。");
    throw new Error("未接通已核验的 Codex 桌面后台，请检查外骨骼的 Codex 后台接收。");
  }
  const subscribe = fn => {
    listeners.add(fn);
    if (disconnected) fn(null);
    return () => listeners.delete(fn);
  };
  async function activity(threadId) {
    let changed = false;
    const off = subscribe(m => {
      if (!m || m.method === "turn/started" || m.method === "thread/status/changed" && m.params?.status?.type === "active") changed = true;
    });
    const timer = setTimeout(conn.close, 10000);
    try {
      const info = await readActivity(conn.rpc, threadId);
      if (changed || disconnected) throw new Error("核对期间 Codex 开始了新工作或已断开。");
      return info;
    } catch (err) {
      if (err.code || !/[\u4e00-\u9fff]/.test(err.message)) throw new Error("读取会话状态不完整，已停止。");
      throw err;
    } finally {
      clearTimeout(timer);
      off();
    }
  }
  return { activity, subscribe, meta: conn.meta, rpc: conn.rpc, close: conn.close };
}
