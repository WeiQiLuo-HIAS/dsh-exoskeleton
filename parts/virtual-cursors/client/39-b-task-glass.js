/* 4-Element Transparent Task Glass for DSH sidebar (strict ES5, <= 335 LOC, zero setInterval, zero colored emoji). */
var WB_GLASS_FETCHED = false;

function wbGlassSurfaceUrl() {
  var base = typeof API === "string" ? API : "/api/workbench-v2";
  var idx = base.indexOf("/api/workbench-v2");
  var prefix = idx >= 0 ? base.slice(0, idx) : "";
  return prefix + "/api/exoskeleton/surface/state";
}

function maybeHydrateTaskGlass() {
  if (WB_GLASS_FETCHED || typeof fetchJson !== "function") return;
  WB_GLASS_FETCHED = true;
  fetchJson(wbGlassSurfaceUrl()).then(function (data) {
    if (data && data.ok && data.taskGlass) store.set({ surfaceDeck: data });
  }).catch(function () {});
}

function wbGlassAgoText(isoStr) {
  if (!isoStr) return { sec: null, text: "等待首个动作" };
  var t = Date.parse(isoStr);
  if (!isFinite(t)) return { sec: null, text: "刚刚" };
  var sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return { sec: sec, text: sec + " 秒前" };
  var min = Math.floor(sec / 60);
  return { sec: sec, text: min < 60 ? (min + " 分前") : (Math.floor(min / 60) + " 小时前") };
}

function deriveTaskGlassFromState(state) {
  var deck = state && state.surfaceDeck && typeof state.surfaceDeck === "object" ? state.surfaceDeck : null;
  var tg = deck && deck.taskGlass && typeof deck.taskGlass === "object" ? deck.taskGlass : null;
  var hasExplicit = !!(tg && ((tg.attentionState && tg.attentionState !== "idle") || tg.goal ||
    (Array.isArray(tg.steps) && tg.steps.length > 0) ||
    (Array.isArray(tg.lanes) && tg.lanes.length > 0) ||
    (Array.isArray(tg.artifacts) && tg.artifacts.length > 0)));
  if (hasExplicit) {
    var ago = wbGlassAgoText(tg.lastActionAt);
    var stalled = tg.attentionState === "stalled" || (tg.attentionState === "hands_off" && ago.sec !== null && ago.sec > 60);
    return {
      attentionState: stalled ? "stalled" : (tg.attentionState || "hands_off"),
      attentionText: stalled ? "已停顿，可能在等待响应" : (tg.attentionText || "正在安静干活，暂时不用你管"),
      goal: tg.goal || "任务进度",
      lastActionAt: tg.lastActionAt || "",
      lastActionSummary: tg.lastActionSummary || "",
      ago: ago,
      stalled: stalled,
      steps: Array.isArray(tg.steps) ? tg.steps : [],
      lanes: Array.isArray(tg.lanes) ? tg.lanes : [],
      artifacts: Array.isArray(tg.artifacts) ? tg.artifacts : [],
    };
  }

  var tickets = typeof collectTickets === "function" ? collectTickets(state) : [];
  var approvals = Array.isArray(state && state.pendingApprovals) ? state.pendingApprovals : [];
  var questions = Array.isArray(state && state.questions) ? state.questions : [];
  var events = Array.isArray(state && state.events) ? state.events : [];
  var pvVers = (state && state.previews && Array.isArray(state.previews.versions)) ? state.previews.versions : [];
  if (!tickets.length && !approvals.length && !questions.length && !pvVers.length) return null;

  var inProg = [], inRev = [], backlog = [], done = [];
  for (var i = 0; i < tickets.length; i += 1) {
    var col = typeof columnOf === "function" ? columnOf(tickets[i]) : "backlog";
    if (col === "inProgress") inProg.push(tickets[i]);
    else if (col === "inReview") inRev.push(tickets[i]);
    else if (col === "done") done.push(tickets[i]);
    else backlog.push(tickets[i]);
  }
  var latestEv = events.length ? events[0] : null;
  var lastAt = latestEv && latestEv.at ? latestEv.at : "";
  var lastSummary = latestEv ? (typeof humanizeEventText === "function" ? humanizeEventText(latestEv) : (latestEv.summary || "")) : "";
  var ago2 = wbGlassAgoText(lastAt);
  var needHuman = approvals.length > 0 || questions.length > 0;
  var working = inProg.length > 0 || inRev.length > 0;
  var isStalled = !needHuman && working && ago2.sec !== null && ago2.sec > 60;
  var attState = needHuman ? "need_human" : (isStalled ? "stalled" : (working ? "hands_off" : (done.length > 0 ? "done" : "idle")));
  var attText = needHuman ? "停下来等你拍板" : (isStalled ? "已停顿，可能在等待响应" : (working ? "正在安静干活，暂时不用你管" : (done.length > 0 ? "这批活干完了，成果已摆好" : "当前空闲待命")));

  var steps = [];
  if (tickets.length > 0) {
    steps.push({ title: "拆解并派发任务", status: "done", detail: tickets.length + " 项" });
    steps.push({ title: "并行推进施工", status: inProg.length > 0 ? "in_progress" : (inRev.length > 0 || done.length > 0 ? "done" : "pending"), detail: inProg.length ? (inProg.length + " 项施工中") : "" });
    steps.push({ title: "验收与归档", status: inRev.length > 0 ? "in_progress" : (done.length === tickets.length ? "done" : "pending"), detail: done.length + "/" + tickets.length + " 完成" });
  }
  var lanes = [];
  var lanePool = inRev.concat(inProg);
  for (var j = 0; j < lanePool.length && j < 4; j += 1) {
    var tk = lanePool[j];
    var isWait = columnOf(tk) === "inReview";
    lanes.push({
      id: tk.ticketId || ("lane-" + j),
      name: tk.roleId ? String(tk.roleId).replace(/^worker\./, "") : (tk.ticketId || "分路"),
      status: isWait ? "waiting" : (isStalled ? "stalled" : "running"),
      step: tk.title || tk.ticketId || "执行中",
      lastActionAt: tk.updatedAt || lastAt,
    });
  }
  var artifacts = [];
  for (var p = Math.max(0, pvVers.length - 3); p < pvVers.length; p += 1) {
    var pv = pvVers[p];
    if (pv) artifacts.push({ kind: "preview", label: pv.label || pv.filePath || pv.versionId || "预览成品", detail: pv.approved ? "已验收" : "待查看" });
  }
  return {
    attentionState: attState,
    attentionText: attText,
    goal: (state && state.blueprint && state.blueprint.title) || (inProg[0] && inProg[0].title) || (tickets[0] && tickets[0].title) || "当前协作进度",
    lastActionAt: lastAt,
    lastActionSummary: lastSummary,
    ago: ago2,
    stalled: isStalled,
    steps: steps,
    lanes: lanes,
    artifacts: artifacts,
  };
}

function renderTaskGlassCard(state) {
  maybeHydrateTaskGlass();
  var g = deriveTaskGlassFromState(state);
  if (!g) return null;
  var tone = g.attentionState === "hands_off" ? "ok" : ((g.attentionState === "need_human" || g.attentionState === "stalled") ? "warn" : "neutral");
  var pulseLine = g.lastActionSummary ? (g.ago.text + " · " + g.lastActionSummary) : g.ago.text;
  var laneLbl = { waiting: "等拍板", stalled: "已停顿", running: "进行中", done: "已完成" };
  var artLbl = { file: "文件", test: "测试", preview: "预览" };

  return h("section", { className: "wb-glass-card", "data-dsh-task-glass": "true", "data-tone": tone === "warn" ? "warn" : "normal" },
    h("div", { className: "wb-glass-head" },
      h("span", { className: "wb-glass-flag", "data-tone": tone },
        h("i", { className: "wb-cua-dot", style: { background: tone === "ok" ? "#16A34A" : (tone === "warn" ? "#D97706" : "#8B92A0") } }),
        h("span", null, g.attentionText)),
      h("span", { className: "wb-glass-pulse", "data-stalled": g.stalled ? "true" : "false" }, pulseLine)),
    h("div", { className: "wb-glass-goal" }, g.goal),
    g.steps.length > 0 ? h("div", { className: "wb-glass-steps" }, g.steps.slice(0, 5).map(function (st, idx) {
      var meta = [st.detail || "", typeof st.elapsedSec === "number" ? (st.elapsedSec + "s") : ""].filter(Boolean).join(" · ");
      return h("div", { key: "st-" + idx, className: "wb-glass-step", "data-st": st.status || "pending" },
        h("span", { style: { display: "inline-flex", alignItems: "center", gap: 6, minWidth: 0 } },
          h("i", { className: "wb-glass-step-dot" }),
          h("span", null, st.title)),
        meta ? h("span", { className: "wb-glass-pulse" }, meta) : null);
    })) : null,
    g.lanes.length > 0 ? h("div", { className: "wb-glass-lanes" }, g.lanes.slice(0, 4).map(function (ln, idx) {
      var lSt = ln.status || "running";
      return h("div", { key: ln.id || ("ln-" + idx), className: "wb-glass-lane", "data-st": lSt },
        h("span", { style: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } },
          h("b", null, ln.name), " · " + (ln.step || "")),
        h("span", { className: "wb-glass-pulse" }, laneLbl[lSt] || lSt));
    })) : null,
    g.artifacts.length > 0 ? h("div", { className: "wb-glass-arts" }, g.artifacts.slice(0, 6).map(function (ar, idx) {
      return h("span", { key: "ar-" + idx, className: "wb-glass-art" },
        h("b", null, artLbl[ar.kind] || "产物"),
        h("span", null, ar.label),
        ar.detail ? h("span", { className: "wb-glass-pulse" }, ar.detail) : null);
    })) : null);
}
