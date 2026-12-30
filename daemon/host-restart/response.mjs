// The caller owns the verified desktop connection and the durable one-shot guard.
// Keep only identity and evidence flags. A subscription sees unrelated threads too.
const validId = value => typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value);
const lost = "新后台的观察连接已中断，无法核实原会话回复。";
const conflict = "原会话出现其他输入或轮次变化，已停止验真。";
const incomplete = "未核实这条验真输入和对应的可见终稿。";
const busy = "原会话尚未空闲，未发送验真消息。";
const blocked = "原会话正在等待审批或输入，未继续验真。";
const waiting = status => Array.isArray(status?.activeFlags) && status.activeFlags.length > 0;

function prompt(networkPassed) {
  const handshake = networkPassed === true ? "已通过（HTTP 101）" : "未获确认";
  return "外骨骼已重开 Codex 并确认新后台。独立网络诊断的长连接握手" + handshake +
    "。请用一句话向机主报告这两项和原会话已能回复，不调用工具、不再重启。";
}

function endConfirmed(turn) {
  if (turn?.status === "completed") return !turn.error;
  if (turn?.status !== "interrupted") return false;
  // An unloaded reader can report a live turn as interrupted without an end time.
  const at = turn.completedAt;
  return (Number.isFinite(at) && at > 0) ||
    (typeof at === "string" && /^\d{4}-\d\d-\d\dT/.test(at) && Number.isFinite(Date.parse(at)));
}

function evidence(text, requestId, stop) {
  const inputSources = new Set();
  let itemId, inputDone = false, final = false, finished = false;
  function inspect(item, source) {
    if (item?.type === "userMessage") {
      const parts = item.content;
      // Older hosts omit clientUserMessageId. Require a unique exact echo inside
      // the new server-issued turn even when the client ID is available.
      if (inputSources.has(source) || (itemId && item.id && item.id !== itemId) ||
          (item.clientUserMessageId != null && item.clientUserMessageId !== requestId) ||
          !Array.isArray(parts) || parts.length !== 1 || parts[0]?.type !== "text" ||
          parts[0].text !== text || (final && !inputDone && source !== "turn/completed")) return stop(conflict);
      inputSources.add(source);
      if (validId(item.id)) itemId = item.id;
      if (source !== "item/started") inputDone = true;
      return;
    }
    if (item?.type === "reasoning") return;
    if (item?.type !== "agentMessage") return stop("验真轮出现了额外操作，无法确认纯文字回复。");
    if (source === "item/started" || (item.phase != null && item.phase !== "final_answer")) return;
    const mod = item.moderation;
    if (item.delivery != null || mod?.moderated || (mod?.display && mod.display.mode !== "show") ||
        typeof item.text !== "string" || !item.text.trim()) return stop(incomplete);
    final = true;
  }
  return {
    inspect,
    complete(turn) {
      if (finished || turn?.status !== "completed" || turn.error) return stop("验真轮未成功完成。");
      if (turn.items != null && !Array.isArray(turn.items)) return stop(incomplete);
      // The terminal snapshot may be the only echo of the original input.
      // If it includes both input and output they must still be in that order.
      let sawReply = false;
      for (const item of turn.items || []) {
        if (item?.type === "userMessage" && sawReply) return stop(conflict);
        if (item?.type === "agentMessage") sawReply = true;
        inspect(item, "turn/completed");
      }
      finished = true;
      if (!inputDone || !final) return stop(incomplete);
      return true;
    },
  };
}

export async function confirmResponse({
  rpc, subscribe, threadId, priorTurnId, networkPassed, requestId, timeoutMs = 120000, onTurn,
} = {}) {
  let attempted = false, threadRestored = false, turnId, seenTurnId, reason, unsubscribe;
  const result = () => ({
    ok: !reason, threadRestored, attempted, ...(turnId ? { turnId } : {}), ...(reason ? { reason } : {}),
  });
  if (!validId(threadId) || !validId(requestId) ||
      (priorTurnId != null && priorTurnId !== "" && !validId(priorTurnId)) ||
      typeof rpc !== "function" || typeof subscribe !== "function" ||
      (onTurn != null && typeof onTurn !== "function") ||
      !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    reason = "缺少有效的原会话、验真编号或观察条件，未发送消息。";
    return result();
  }

  let abort, complete;
  const aborted = new Promise(resolve => { abort = resolve; });
  const completed = new Promise(resolve => { complete = resolve; });
  const stop = why => { reason ||= why; abort(); };
  const timeout = () => stop(attempted ? "验真已尝试，等待原会话回复超时，未重发。" : "核实原会话超时，未发送消息。");
  const deadline = Date.now() + timeoutMs;
  const timer = setTimeout(timeout, timeoutMs);
  const text = prompt(networkPassed);
  const proof = evidence(text, requestId, stop);
  function check() {
    if (Date.now() >= deadline) timeout();
    if (reason) throw new Error("stopped");
  }
  async function call(method, params) {
    check();
    if (method === "turn/start") attempted = true;
    const value = await Promise.race([rpc(method, params), aborted]);
    check();
    return value;
  }
  function observe(event) {
    if (reason) return;
    if (!event || event.method === "mux/closed" || event.method === "mux/error") return stop(lost);
    const { method, params: p } = event;
    if (p?.threadId !== threadId) return;
    if (method === "thread/closed" || method === "thread/archived") return stop(lost);
    if (method === "thread/status/changed") {
      if (waiting(p.status)) return stop(blocked);
      if (p.status?.type === "idle" || (attempted && p.status?.type === "active")) return;
      return stop(attempted ? lost : busy);
    }
    if (!["turn/started", "item/started", "item/completed", "turn/completed"].includes(method)) return;
    if (!attempted) return stop(conflict);
    const id = p.turn?.id ?? p.turnId;
    if (!validId(id) || id === priorTurnId || (p.turnId && p.turnId !== id) ||
        (turnId && id !== turnId) || (seenTurnId && id !== seenTurnId)) return stop(conflict);
    // Notifications may arrive before the RPC result, even before turn/start returns.
    seenTurnId = id;
    if (method === "item/started" || method === "item/completed") proof.inspect(p.item, method);
    if (method === "turn/completed" && proof.complete(p.turn)) complete();
  }
  function checkThread(thread, allowUnloaded = false) {
    if (thread?.id !== threadId || thread.ephemeral === true || thread.archived === true ||
        thread.canAcceptDirectInput === false) stop("未能核实原会话可接收输入，未发送消息。");
    if (waiting(thread?.status)) stop(blocked);
    if (thread?.status?.type !== "idle" && !(allowUnloaded && thread?.status?.type === "notLoaded")) stop(busy);
    check();
  }
  try {
    unsubscribe = subscribe(observe);
    if (typeof unsubscribe !== "function") stop(lost);
    const read = () => call("thread/read", { threadId, includeTurns: false });
    const original = (await read())?.thread;
    checkThread(original, true);
    if (original.status.type === "notLoaded") {
      const resumed = await call("thread/resume", { threadId, excludeTurns: true });
      checkThread(resumed?.thread);
      checkThread((await read())?.thread);
    }
    threadRestored = true;
    const header = await call("thread/turns/list", {
      threadId, sortDirection: "desc", limit: 1, itemsView: "notLoaded",
    });
    const rows = header?.data;
    if (!Array.isArray(rows) || rows.length > 1 ||
        (rows.length === 0 ? (priorTurnId || header.nextCursor) :
          (!validId(rows[0]?.id) || rows[0].id !== priorTurnId || !endConfirmed(rows[0])))) {
      stop("原会话最新轮与重启前不一致，或尚未确认结束，未发送验真消息。");
    }
    const started = await call("turn/start", {
      threadId, clientUserMessageId: requestId, input: [{ type: "text", text, text_elements: [] }],
    });
    const id = started?.turn?.id ?? started?.turnId;
    if (!validId(id) || id === priorTurnId || (seenTurnId && seenTurnId !== id) ||
        (started?.turnId && started.turnId !== id) || (started?.threadId && started.threadId !== threadId)) {
      stop("未能核对新验真轮的编号，未重发。");
    }
    check();
    turnId = id;
    onTurn?.(turnId);
    if (started.turn?.error || ["failed", "interrupted"].includes(started.turn?.status)) stop("验真轮启动失败或已中断。");
    await Promise.race([completed, aborted]);
    check();
  } catch {
    reason ||= attempted ? "验真已尝试，无法核实原会话回复，未重发。" : "无法核实原会话状态，未发送消息。";
  } finally {
    clearTimeout(timer);
    if (typeof unsubscribe === "function") {
      try { unsubscribe(); } catch { reason ||= lost; }
    }
  }
  return result();
}
