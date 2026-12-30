import { digest } from "./values.mjs";

export const teamProtocol = "exo.project-team.v1";
export const eventView = e => ({ id: e.id, actor: e.actor, at: e.recordedAt, ...e.data.team });
export const scopedKey = (nodeId, key) => JSON.stringify([nodeId || null, key]);

// Both the editor and the independent reviewer need the same latest decision
// for each (section, key). Keep the original timeline order for the digest.
export function projectDirections(timelineEvents) {
  const events = [], directions = new Map();
  for (const e of timelineEvents) {
    if (e.data?.protocol !== teamProtocol || !e.data.team) continue;
    events.push(e);
    const record = e.data.team;
    if (record.action === "direction") directions.set(scopedKey(record.nodeId, record.key), eventView(e));
  }
  return { events, directions };
}

// A delivery depends on project-wide decisions, its section, the section's
// ancestors and declared dependencies. Unrelated changes keep the same basis.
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
  const spec = [...relevant].sort().map(id => {
    const n = graph.get(id);
    return [id, n?.title, n?.summary, n?.form, n?.scenario, n?.capability, n?.parentId,
      n?.previewVersionId, [...(n?.dependsOn || [])].sort()];
  });
  return digest(JSON.stringify([state.workspaceDir, nodeId, ids, state.blueprint.principles, spec])).slice(0, 24);
}
