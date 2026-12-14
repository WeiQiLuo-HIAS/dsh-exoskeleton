/* Star-Map formation data model: responsive layout, 8th companion.brain node, and edge geometry (ES5). */
function trimLabel(text, maxChars) {
  var s = String(text || "").trim();
  return (!s || s.length <= maxChars) ? s : (s.slice(0, Math.max(4, maxChars - 1)) + "…");
}
function modelTag(entry, maxChars) {
  return entry && entry.model ? trimLabel(entry.model, maxChars) : "";
}
function fleetRoleSubFallback(roleId, roleName) {
  var id = String(roleId || "").trim();
  if (id === "worker.dev") return "独立施工";
  if (id === "worker.research") return "深度调研";
  if (id === "worker.errand") return "手机外勤";
  if (id === "coordinator") return "总控调度";
  if (id === "qa.blackbox") return "独立验票";
  if (id === "companion.brain") return "移动主脑待命";
  return roleName ? "专职待命" : "协作成员";
}
function cursorActiveForRole(cursors, matchFn) {
  var keys = Object.keys(cursors || {});
  for (var i = 0; i < keys.length; i += 1) { if (matchFn(cursors[keys[i]])) return cursors[keys[i]]; }
  return null;
}
function edgePathAndMid(e, wide) {
  var a = e.from, b = e.to, x1, y1, x2, y2;
  if (e.rework) {
    x1 = a.x; y1 = a.y - a.h / 2; x2 = b.x; y2 = b.y - b.h / 2;
    var topY = Math.max(8, Math.min(y1, y2) - 34);
    return { d: "M " + x1 + " " + y1 + " C " + x1 + " " + topY + ", " + x2 + " " + topY + ", " + x2 + " " + y2, mx: Math.round((x1 + x2) / 2), my: Math.round(topY + 6) };
  }
  if (Math.abs(a.x - b.x) < 10 && b.y > a.y) {
    x1 = a.x; y1 = a.y + a.h / 2; x2 = b.x; y2 = b.y - b.h / 2;
    return { d: "M " + x1 + " " + y1 + " L " + x2 + " " + y2, mx: x1, my: Math.round((y1 + y2) / 2) };
  }
  if (!wide && e.kind === "coord-worker") {
    x1 = a.x; y1 = a.y + a.h / 2; x2 = b.x + b.w / 2; y2 = b.y;
    return { d: "M " + x1 + " " + y1 + " C " + x1 + " " + Math.round((y1 + y2) / 2) + ", " + Math.round(x2 + 28) + " " + y2 + ", " + x2 + " " + y2, mx: Math.round((x1 + x2) / 2), my: Math.round((y1 + y2) / 2) };
  }
  if (!wide && e.kind === "qa-ship") {
    x1 = a.x; y1 = a.y + a.h / 2; x2 = b.x; y2 = b.y - b.h / 2;
    return { d: "M " + x1 + " " + y1 + " L " + x2 + " " + y2, mx: x1, my: Math.round((y1 + y2) / 2) };
  }
  x1 = a.x + a.w / 2; y1 = a.y; x2 = b.x - b.w / 2; y2 = b.y;
  var dx = Math.max(20, Math.abs(x2 - x1) * 0.48);
  return { d: "M " + x1 + " " + y1 + " C " + Math.round(x1 + dx) + " " + y1 + ", " + Math.round(x2 - dx) + " " + y2 + ", " + x2 + " " + y2, mx: Math.round((x1 + x2) / 2), my: Math.round((y1 + y2) / 2) };
}

function buildFleetModel(state, panelRect) {
  var tickets = collectTickets(state);
  var roles = Array.isArray(state.roles) ? state.roles : [];
  var roleModels = state.roleModels || {};
  var cursors = state.cursors || {};
  var bpNodes = (state.blueprint && Array.isArray(state.blueprint.nodes) && state.blueprint.nodes) || [];
  var previews = (state.previews && Array.isArray(state.previews.versions) && state.previews.versions) || [];
  var events = Array.isArray(state.events) ? state.events : [];
  var cw = clamp(Math.round(((panelRect && panelRect.w) || 396) - 44), 312, 2200);
  var wide = cw >= 620;
  var panelH = (panelRect && panelRect.h) || 760;
  var subCap = wide ? 24 : 15;

  var coordCur = cursorActiveForRole(cursors, function (c) { return /coordinator|主控/i.test(String(c.roleId || c.roleName || "")); });
  var qaCur = cursorActiveForRole(cursors, function (c) { return /qa|review|验收/i.test(String(c.roleId || c.roleName || "")); });
  var cbCur = cursorActiveForRole(cursors, function (c) { return /companion\.brain|随身主脑/i.test(String(c.roleId || c.roleName || "")); });
  var workerCur = cursorActiveForRole(cursors, function (c) { return !/coordinator|主控|qa|review|验收|companion\.brain|随身主脑/i.test(String(c.roleId || c.roleName || "")); });

  var inProg = tickets.filter(function (t) { return columnOf(t) === "inProgress"; });
  var inRev = tickets.filter(function (t) { return columnOf(t) === "inReview"; });
  var doneList = tickets.filter(function (t) { return columnOf(t) === "done"; });
  var ordered = inProg.concat(inRev).concat(tickets.filter(function (t) { return columnOf(t) === "backlog"; })).concat(doneList);
  var rolesById = {};
  roles.forEach(function (r) { if (r && r.id) rolesById[r.id] = r; });
  var hasCb = !!(rolesById["companion.brain"] || state.mobileCompanion);

  var midSpecs = [];
  if (ordered.length > 0) {
    ordered.slice(0, 5).forEach(function (t) {
      var col = columnOf(t), role = rolesById[t.roleId], fb = trimLabel(t.title || t.roleId || "工位", wide ? 16 : 11);
      midSpecs.push({
        id: "tk-" + t.ticketId, ticketId: t.ticketId, roleKey: t.roleId || "worker.dev",
        icon: (role && role.icon) || (col === "done" ? "✅" : col === "inReview" ? "🔎" : "⚒️"), label: t.ticketId,
        sub: typeof fleetNodeTelemetrySub === "function" ? fleetNodeTelemetrySub(state, t.roleId || "worker.dev", t.ticketId, fb) : fb,
        color: (role && role.color) || roleThemeColor(t.roleId, role && role.name) || (/qa/i.test(String(t.roleId || "")) ? "#ff7d00" : "#7b61ff"),
        active: col === "inProgress" || !!liveCursorForTicket(state, t.ticketId) || !!state.fleetRehearsing,
        rework: Number(t.reworkCount || 0) > 0, skipQa: Boolean(t.skipQa || (role && role.skipQa === true)),
        tone: typeof fleetNodeTelemetryTone === "function" ? fleetNodeTelemetryTone(state, t.roleId || "worker.dev", t.ticketId) : ""
      });
    });
  } else {
    var workerRoles = roles.filter(function (r) { return r && r.category === "worker"; });
    if (!workerRoles.length) {
      workerRoles = [{ id: "worker.dev", name: "开发执行", icon: "⚒️", color: "#7b61ff" }, { id: "worker.research", name: "研究分析", icon: "🔬", color: "#14c9c9" }];
      if (state.mobileCompanion) workerRoles.push({ id: "worker.errand", name: "外勤轻骑", icon: "🏃", color: "#0ea5e9", skipQa: true });
    }
    workerRoles.slice(0, 5).forEach(function (r) {
      midSpecs.push({
        id: "role-" + r.id, roleKey: r.id, chatTarget: "@" + r.id, chatLabel: r.name || r.id,
        icon: r.icon || "⚒️", label: r.name || r.id, sub: modelTag(roleModels[r.id], subCap) || fleetRoleSubFallback(r.id, r.name),
        color: r.color || roleThemeColor(r.id, r.name) || "#7b61ff", active: !!workerCur || !!state.fleetRehearsing, rework: false, skipQa: r.skipQa === true
      });
    });
  }

  var nw = wide ? clamp(Math.round(cw * 0.14), 152, 204) : clamp(Math.floor((cw - 48) / 2), 128, 166);
  var nh = wide ? 52 : 44;
  var baseWideH = clamp(Math.round(panelH * 0.34), 220, 276);
  var ch = wide
    ? (midSpecs.length > 3 ? Math.max(baseWideH, 54 + midSpecs.length * 56) : baseWideH)
    : Math.max(204, (hasCb ? 132 : 102) + Math.max(0, midSpecs.length - 1) * (hasCb ? 52 : 62) + 34);
  var cy = Math.round(ch / 2);
  var padX = wide ? Math.max(18, Math.round(cw * 0.032)) : 10;
  var lx = Math.round(padX + nw / 2), rx = Math.round(cw - padX - nw / 2);

  var rc = state.remoteCommander || {};
  var mc = state.mobileCompanion && typeof state.mobileCompanion === "object" ? state.mobileCompanion : null;
  var mob = mc && mc.mobileDevice && typeof mc.mobileDevice === "object" ? mc.mobileDevice : null;
  var humanSub = mob && mob.online ? trimLabel("📱 " + (mob.deviceName || mob.deviceId || "移动伴侣在线"), subCap) : (mc ? (mc.lanListening ? "伴侣网关就绪" : "伴侣零件待连") : (rc.enabled ? "桥接在线" : "桌面指令"));
  var human = { id: "human", x: lx, y: wide ? (hasCb ? Math.max(38, cy - 48) : cy) : (hasCb ? 28 : 32), w: nw, h: nh, icon: "📱", label: "人类/远控", sub: humanSub, color: "#38bdf8", active: !!(state.fleetRehearsing || events.length > 0 || (mob && mob.online)) };
  var coord = { id: "coord", chatTarget: "@coordinator", chatLabel: "主控编排", roleKey: "coordinator", x: wide ? Math.round(cw * 0.335) : rx, y: wide ? cy : (hasCb ? 28 : 32), w: nw, h: nh, icon: "🧭", label: "主控编排", sub: modelTag(roleModels.coordinator, subCap) || "总控调度", color: "#3370ff", active: !!(coordCur || state.coordinatorOnline || bpNodes.length > 0 || state.fleetRehearsing) };
  var qaFb = modelTag(roleModels["qa.blackbox"], subCap) || (inRev.length ? inRev.length + " 待验" : "独立验票");
  var qa = { id: "qa", chatTarget: "@qa.blackbox", chatLabel: "黑盒 QA", roleKey: "qa.blackbox", x: rx, y: wide ? Math.max(38, cy - 48) : 102, w: nw, h: nh, icon: "🔍", label: "黑盒 QA", sub: typeof fleetNodeTelemetrySub === "function" ? fleetNodeTelemetrySub(state, "qa.blackbox", "", qaFb) : qaFb, color: "#ff7d00", active: !!(qaCur || inRev.length > 0 || state.fleetRehearsing), tone: typeof fleetNodeTelemetryTone === "function" ? fleetNodeTelemetryTone(state, "qa.blackbox", "") : "" };
  var ship = { id: "ship", x: rx, y: wide ? Math.min(ch - 38, cy + 48) : 166, w: nw, h: nh, icon: "🏔", label: "沙盘/合入", sub: previews.length ? previews.length + " 版产物" : (doneList.length + " 已交付"), color: "#10b981", active: !!(doneList.length > 0 || previews.length > 0 || state.fleetRehearsing) };

  var nodes = [human], companionBrain = null;
  if (hasCb) {
    var cbRole = rolesById["companion.brain"];
    var cbFb = modelTag(roleModels["companion.brain"], subCap) || (mob && mob.online ? "随身协同在线" : "移动主脑待命");
    companionBrain = {
      id: "companion.brain", chatTarget: "@companion.brain", chatLabel: (cbRole && cbRole.name) || "随身主脑", roleKey: "companion.brain",
      x: lx, y: wide ? Math.min(ch - 38, cy + 48) : 78, w: nw, h: nh, icon: (cbRole && cbRole.icon) || "📱", label: (cbRole && cbRole.name) || "随身主脑",
      sub: typeof fleetNodeTelemetrySub === "function" ? fleetNodeTelemetrySub(state, "companion.brain", "", cbFb) : cbFb,
      color: (cbRole && cbRole.color) || "#0ea5e9", active: !!(cbCur || (mob && mob.online) || state.fleetRehearsing),
      tone: typeof fleetNodeTelemetryTone === "function" ? fleetNodeTelemetryTone(state, "companion.brain", "") : ""
    };
    nodes.push(companionBrain);
  }
  nodes.push(coord, qa, ship);

  var workerNodes = [], count = midSpecs.length, maxSpan = Math.max(0, ch - 68), span = count > 1 ? Math.min(maxSpan, (count - 1) * 68) : 0, y0 = Math.round(cy - span / 2), stepY = count > 1 ? span / (count - 1) : 0;
  for (var i = 0; i < count; i += 1) {
    var ms = midSpecs[i];
    var wn = { id: ms.id, ticketId: ms.ticketId, roleKey: ms.roleKey, chatTarget: ms.chatTarget, chatLabel: ms.chatLabel, skipQa: ms.skipQa, x: wide ? Math.round(cw * 0.635) : lx, y: wide ? (count === 1 ? cy : Math.round(y0 + i * stepY)) : ((hasCb ? 132 : 102) + i * (hasCb ? 52 : 62)), w: nw, h: nh, icon: ms.icon, label: ms.label, sub: ms.sub, color: ms.color, active: ms.active, rework: ms.rework, tone: ms.tone };
    nodes.push(wn); workerNodes.push(wn);
  }

  var edges = [{ id: "e-hc", from: human, to: coord, color: "#38bdf8", active: !!(coordCur || state.fleetRehearsing || tickets.length > 0), tag: wide ? "指令" : "" }];
  if (companionBrain) {
    edges.push({ id: "e-h-cb", from: human, to: companionBrain, color: "#0ea5e9", active: !!companionBrain.active, tag: "" });
    edges.push({ id: "e-cb-c", from: companionBrain, to: coord, color: "#0ea5e9", active: !!(companionBrain.active || coordCur), tag: wide ? "随身协同" : "" });
  }
  for (var j = 0; j < workerNodes.length; j += 1) {
    var wnode = workerNodes[j];
    edges.push({ id: "e-cw-" + wnode.id, from: coord, to: wnode, kind: "coord-worker", color: "#3370ff", active: !!(wnode.active || coordCur), tag: wide && j === 0 ? "拆单派发" : "" });
    if (wnode.skipQa) edges.push({ id: "e-ws-" + wnode.id, from: wnode, to: ship, kind: "worker-ship", color: wnode.color, active: !!(wnode.active || ship.active), tag: wide ? "免QA直结" : "" });
    else {
      edges.push({ id: "e-wq-" + wnode.id, from: wnode, to: qa, kind: "worker-qa", color: wnode.color, active: !!(wnode.active || qaCur), tag: wide && j === 0 ? "提请黑盒" : "" });
      if (wnode.rework) edges.push({ id: "e-rw-" + wnode.id, from: qa, to: wnode, color: "#f59e0b", active: true, rework: true, tag: "返工" });
    }
  }
  edges.push({ id: "e-qs", from: qa, to: ship, kind: "qa-ship", color: "#10b981", active: !!(ship.active || qaCur), tag: wide ? "合入" : "" });

  return {
    cw: cw, ch: ch, wide: wide, nodes: nodes, edges: edges,
    syncArcs: typeof buildFleetSyncArcs === "function" ? buildFleetSyncArcs(state, nodes) : [],
    stages: [
      { label: "① 蓝图", active: bpNodes.length > 0 || !!state.fleetRehearsing },
      { label: "② 施工", active: inProg.length > 0 || !!workerCur || !!state.fleetRehearsing },
      { label: "③ 核验", active: inRev.length > 0 || !!qaCur || !!state.fleetRehearsing },
      { label: "④ 合入", active: doneList.length > 0 || previews.length > 0 },
    ],
    kpis: [
      { val: String(Math.max(roles.length, 3)), lbl: "在岗角色", color: "#38bdf8" },
      { val: String(inProg.length + (workerCur ? 1 : 0)), lbl: "并行工位", color: "#a78bfa" },
      { val: doneList.length + "/" + tickets.length, lbl: "已完成", color: "#34d399" },
      { val: String(events.length), lbl: "通信脉冲", color: "#fbbf24" },
    ],
  };
}
