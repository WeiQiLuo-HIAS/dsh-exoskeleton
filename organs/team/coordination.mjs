// Project-specific projection over the existing append-only timeline. There is no
// second project database and no model, billing, or session creation here.
import { cards, check, digest, only, text } from "./common.mjs";

const protocol = "exo.project-team.v1";
const schema = {
  direction: ["key", "quote", "summary", "source", "replaces", "nodeId"],
  align: ["note"],
  propose: ["plan", "to", "ticketId", "inReplyTo"],
  respond: ["proposalId", "response", "note"],
  claim: ["ticketId", "scope", "note", "minutes", "proposalId", "replacesClaimId"],
  release: ["claimId", "note"],
  discuss: ["note", "ticketId", "to", "inReplyTo"],
};
export const actions = Object.keys(schema);
export const refFor = (ws, latest) => digest(JSON.stringify([ws, latest?.id, latest?.recordedAt, latest?.data?.team])).slice(0, 24);
const normalize = x => Array.isArray(x) ? x.map(normalize) :
  x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map(k => [k, normalize(x[k])])) : x;
const cleanActor = name => {
  check(typeof name === "string" && /^[a-z0-9][a-z0-9._-]{0,79}$/.test(name) && !["human", "owner", "user", "system"].includes(name),
    "需使用宿主标识，不能代替机主发言");
  return name;
};
const projectPath = raw => {
  const value = text(raw, "scope", 360).replaceAll("\\", "/").replace(/\/+$/, "");
  check(value.split("/").every(part => part && part === part.trim() && !/[. ]$|[:*?"<>|\x00-\x1F]/.test(part) &&
    !/^(\.workbench|\.git)$/i.test(part)), "范围须是项目内具体文件或目录的相对路径");
  return process.platform === "win32" ? value.toLowerCase() : value;
};
const overlaps = (a, b) => a === b || a.startsWith(b + "/") || b.startsWith(a + "/");
const eventView = e => ({ id: e.id, actor: e.actor, at: e.recordedAt, ...e.data.team });
const scopedKey = (nodeId, key) => JSON.stringify([nodeId || null, key]);

// The change cursor is global for refresh. A deliverable depends only on the
// project-wide decisions and the section's ancestors + declared dependencies.
export function basis(team, state, nodeId) {
  const graph = new Map(state.blueprint.nodes.map(n => [n.id, n]));
  const relevant = new Set();
  const pending = nodeId ? [nodeId] : [];
  while (pending.length) {
    const id = pending.pop();
    if (!id || relevant.has(id)) continue;
    relevant.add(id);
    const node = graph.get(id);
    if (node) pending.push(node.parentId, ...(node.dependsOn || []));
  }
  const ids = [...team.directions.values()].filter(d => !d.nodeId || relevant.has(d.nodeId))
    .map(d => [d.id, d.at, d.key, d.nodeId, d.quote, d.summary]);
  // Freeze the task definition and the referenced prototype, not the entire board
  // revision. A new sibling or a review comment must not invalidate unrelated work.
  const spec = [...relevant].sort().map(id => {
    const n = graph.get(id);
    return [id, n?.title, n?.summary, n?.form, n?.scenario, n?.capability, n?.parentId,
      n?.previewVersionId, [...(n?.dependsOn || [])].sort()];
  });
  return digest(JSON.stringify([state.workspaceDir, nodeId, ids, state.blueprint.principles, spec])).slice(0, 24);
}

export function projectTeam(timeline, ws, now = Date.now()) {
  const events = timeline.readAll().filter(e => e.data?.protocol === protocol && e.data.team);
  const directions = new Map(), confirmed = new Map(), claims = new Map(), proposals = new Map();
  const confirmedSessions = new Set();
  let latest, global;
  const sections = new Map();
  for (const e of events) {
    const record = e.data.team;
    if (record.action === "direction") {
      latest = e;
      directions.set(scopedKey(record.nodeId, record.key), eventView(e));
      if (record.nodeId) sections.set(record.nodeId, e.id);
      else global = e;
      confirmed.clear();
      confirmedSessions.clear();
      // Keep live file reservations until their holder releases them or they
      // expire. A direction change cannot prove that a writer has stopped.
      for (const [id, p] of proposals) {
        if (!record.nodeId || !p.ticketId || p.nodeId === record.nodeId) proposals.delete(id);
      }
      confirmed.set(e.actor, e.id);
    }
    if (record.action === "align") confirmed.set(e.actor, e.id);
    if (["align", "direction"].includes(record.action) && e.data.participantSessionId) {
      confirmedSessions.add(JSON.stringify([e.actor, e.data.participantSessionId]));
    }
    if (record.action === "claim") {
      // Replaying an expired replacement must never resurrect its predecessor.
      if (record.replacesClaimId) claims.delete(record.replacesClaimId);
      if (Date.parse(record.until) > now) claims.set(e.id, eventView(e));
    }
    if (record.action === "release") claims.delete(record.claimId);
    if (record.action === "propose") {
      if (record.inReplyTo) proposals.delete(record.inReplyTo);
      proposals.set(e.id, eventView(e));
    }
    if (record.action === "respond") proposals.delete(record.proposalId);
  }
  return { events, directions, confirmed, confirmedSessions, claims, proposals, latest, ref: refFor(ws, latest),
    projectRev: refFor(ws, global), topicRev: Object.fromEntries(sections) };
}

export function view(team, actor, sessionId) {
  const alignedHere = sessionId ? team.confirmedSessions.has(JSON.stringify([actor,sessionId])) : team.confirmed.has(actor);
  return {
    directionRef: team.ref, projectRev: team.projectRev, topicRev: team.topicRev,
    directions: [...team.directions.values()], aligned: [...team.confirmed.keys()],
    needsAlignment: !!team.latest && !alignedHere,
    alignmentScope: sessionId ? "session" : "host",
    openProposals: [...team.proposals.values()], activeClaims: [...team.claims.values()],
    recent: team.events.filter(e => e.seq > (team.latest?.seq || 0) && e.data.team.action !== "align").slice(-8).map(eventView),
    lastSeq: team.events.at(-1)?.seq ?? 0,
  };
}

export function history(team, after = 0) {
  check(Number.isSafeInteger(after) && after >= 0, "after 应为非负事件序号");
  const all = team.events.filter(e => e.seq > after);
  const page = all.slice(0, 30);
  return { entries: page.map(e => ({ seq: e.seq, ...eventView(e) })), hasMore: all.length > page.length,
    after: page.at(-1)?.seq ?? after };
}

function validate(team, actor, action, a, state, now, sessionId) {
  only(a, schema[action]);
  const result = { action };
  if (a.ticketId !== undefined) {
    const card = cards(state).find(c => c.ticketId === a.ticketId);
    check(card && (action !== "claim" || ["in-progress", "backlog"].includes(card.column)), "本项目无对应工单或工单已交付");
    result.ticketId = card.ticketId;
    result.nodeId = card.nodeId;
  }
  if (a.to !== undefined) {
    result.to = cleanActor(a.to);
    check(actor !== result.to, "无需向本人提出协商");
  }
  if (action === "direction") {
    check(a.source === "direct-user", "只有机主在当前入口明确给出的项目决定可以转录，其他意见请用 propose");
    const key = text(a.key, "key", 100);
    if (a.nodeId !== undefined) {
      check(state.blueprint.nodes.some(n => n.id === a.nodeId), "方向关联的章节不存在");
      result.nodeId = a.nodeId;
    }
    const old = team.directions.get(scopedKey(a.nodeId, key));
    check((a.replaces || null) === (old?.id || null), "同主题方向已变，必须回读后指定 replaces");
    return { ...result, key, source: a.source, quote: text(a.quote, "quote", 2400),
      summary: text(a.summary, "summary", 600), ...(old ? { replaces: old.id } : {}) };
  }
  if (action === "align") return { action, note: text(a.note, "note", 8000) };
  if (action === "propose" || action === "discuss") {
    if (a.inReplyTo !== undefined) {
      const prev = team.events.find(e => e.id === a.inReplyTo &&
        (e.seq > (team.latest?.seq || 0) || team.proposals.has(e.id)));
      check(prev && ["discuss", "propose", "respond"].includes(prev.data.team.action), "需引用本轮协商记录");
      if (action === "propose") {
        check(team.proposals.has(prev.id) && prev.actor !== actor && (!prev.data.team.to || prev.data.team.to === actor),
          "只能对发给自己的开放提议提出替代方案");
        check(!a.to || a.to === prev.actor, "反提议必须给原提议方");
        result.to = prev.actor;
        if (prev.data.team.ticketId) {
          check(!a.ticketId || a.ticketId === prev.data.team.ticketId, "不能更换工单");
          result.ticketId = prev.data.team.ticketId;
          result.nodeId = prev.data.team.nodeId;
        }
      }
      result.inReplyTo = prev.id;
    }
    const key = action === "propose" ? "plan" : "note";
    return { ...result, [key]: text(a[key], key, 8000),
      ...(result.ticketId ? { basisRef: basis(team, state, result.nodeId) } : {}) };
  }
  if (action === "respond") {
    const p = team.proposals.get(a.proposalId);
    check(p && p.actor !== actor && (!p.to || p.to === actor), "没有可由当前参与者答复的开放提议");
    if (p.ticketId) check(p.basisRef === basis(team, state, p.nodeId), "相关方向已变，请重新提议");
    check(["accept", "decline"].includes(a.response), "response 需为 accept 或 decline");
    return { action, proposalId: p.id, response: a.response, to: p.actor, ticketId: p.ticketId,
      note: text(a.note, "note", 8000) };
  }
  if (action === "release") {
    const current = team.claims.get(a.claimId);
    check(current && current.actor === actor, "只能交还自己仍有效的认领");
    const holder = team.events.find(e => e.id === current.id)?.data.participantSessionId;
    check(!holder || holder === sessionId, "只有实际认领的会话可交还该范围");
    return { action, ticketId: current.ticketId, claimId: current.id, scope: current.scope, note: text(a.note, "note", 4000) };
  }
  check(a.ticketId, "认领须绑定工单");
  if (a.proposalId !== undefined) {
    const p = team.events.find(e => e.id === a.proposalId && e.data.team.action === "propose" &&
      (e.data.team.ticketId ? e.data.team.basisRef === basis(team, state, result.nodeId) : e.seq > (team.latest?.seq || 0)));
    const agreement = team.events.find(e => e.data.team.action === "respond" && e.data.team.proposalId === a.proposalId &&
      e.data.team.response === "accept");
    check(p && agreement && [p.actor, agreement.actor].includes(actor) && (!p.data.team.ticketId || p.data.team.ticketId === a.ticketId),
      "该提案尚未达成双方约定或不属于此任务");
    result.proposalId = p.id;
  }
  const scope = projectPath(a.scope);
  let previous;
  if (a.replacesClaimId !== undefined) {
    const id = text(a.replacesClaimId, "replacesClaimId", 100);
    previous = team.claims.get(id);
    const holder = team.events.find(e => e.id === id)?.data.participantSessionId;
    check(previous && Date.parse(previous.until) > now && previous.actor === actor &&
      sessionId && holder === sessionId && previous.ticketId === a.ticketId,
      "只有原认领会话可在同一工单收窄自己仍有效的范围");
    check(scope.startsWith(previous.scope + "/"), overlaps(previous.scope, scope)
      ? "replacesClaimId 只能收窄到原范围内的具体子目录或文件；扩大到父目录或与原范围交叠的路径无法通过原子替换或直接重叠认领完成，请保留原认领并先协商"
      : "replacesClaimId 只能收窄到原范围内的具体子目录或文件；若改到同级或其他不交叠路径，请先不带 replacesClaimId 另做 claim，回读确认新认领有效后再 release 原认领（新认领失败时保留原件）");
    result.replacesClaimId = previous.id;
    result.previousScope = previous.scope;
  }
  for (const c of team.claims.values()) if (c.id !== previous?.id)
    check(!overlaps(c.scope, scope), "范围已由 " + c.actor + " 认领 " + c.id + "，请协商或等待交还");
  const minutes = a.minutes ?? 120;
  check(Number.isInteger(minutes) && minutes >= 1 && minutes <= 1440, "认领时长为 1 至 1440 分钟");
  const until = previous && a.minutes === undefined ? previous.until : new Date(now + minutes * 60000).toISOString();
  return { ...result, scope, until, note: text(a.note, "note", 4000) };
}

export function coordinate(api, team, action, input) {
  const { actor, ws, timeline } = api;
  cleanActor(actor);
  const { requestId, directionRef, ...args } = input;
  const effectiveDirectionRef = (typeof directionRef === "string" && directionRef.trim()) ? directionRef.trim() : team.ref;
  check(typeof requestId === "string" && /^[A-Za-z0-9._-]{1,100}$/.test(requestId), "需提供稳定的 requestId");
  const fingerprint = digest(JSON.stringify(normalize({ action, input })));
  const old = team.events.find(e => e.actor === actor && e.data.requestId === requestId);
  if (old) {
    check(old.data.fingerprint === fingerprint, "请求号已用于不同内容，拒绝复用");
    // Request numbers stay host-scoped, but only the confirming session
    // may replay its alignment. Legacy host-only records remain host-only.
    if (action === "align") {
      const owner = old.data.participantSessionId || "";
      check(owner === (api.sessionId || ""),
        (owner ? "该对齐请求号属于本宿主的另一会话。" : "该对齐旧回执没有会话身份，只代表宿主。") +
        "请先用 status 或 resume 核对最新方向和本会话的 needsAlignment，仍需对齐时再用本会话独有的新 requestId 确认。");
    }
    // A request ID belongs to the session that actually held the scope.
    // Returning its old success to another thread would imply it could edit.
    if (action === "claim" || action === "release") {
      check((old.data.participantSessionId || "") === (api.sessionId || ""),
        "该认领或交还请求属于另一会话，请按本会话实际认领记录核对");
    }
    return { ...eventView(old), replay: true, directionRef: team.ref, superseded: old.seq < (team.latest?.seq || 0),
      ...(action === "claim" ? { active: team.claims.has(old.id) } : {}) };
  }
  if (directionRef !== undefined && directionRef !== "" && effectiveDirectionRef !== team.ref) {
    check(false, api.directionNotice?.() || "项目方向已变（directionRef 已过期），请回读 resume");
  }
  const record = validate(team, actor, action, args, api.kernel.getState(), Date.now(), api.sessionId);
  const label = { direction: "转录机主决定", align: "确认方向", propose: "提议", respond: "答复", claim: "认领", release: "交还", discuss: "讨论" };
  api.assertCurrent();
  const event = timeline.append({
    actor, kind: action === "direction" ? "decision" : "sync", topic: record.ticketId || "project-team",
    summary: label[action] + " · " + (record.summary || record.plan || record.note).slice(0, 280),
    data: { protocol, team: record, requestId, fingerprint, directionRef: effectiveDirectionRef,
      ...(api.sessionId ? { participantSessionId: api.sessionId } : {}) },
  });
  const after = projectTeam(timeline, ws);
  check(after.events.some(e => e.id === event.id && e.data.fingerprint === fingerprint), "协作记录未读回，请以原请求号核对");
  api.emit?.("project-team.updated", { workspaceDir: ws, actor, action, id: event.id, directionRef: after.ref });
  return { ...eventView(event), directionRef: after.ref };
}
