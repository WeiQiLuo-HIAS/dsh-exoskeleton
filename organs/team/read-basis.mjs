import { resolve } from "node:path";
import { check } from "./common.mjs";

// Derived only from a successful response to this host session.  Cache loss
// costs a fresh read, never a silent switch to the current file or ticket.
export function createReadBasis() {
  const reads = new Map(), attempts = new Map();
  function keep(map, key, value) {
    map.delete(key);
    map.set(key, value);
    if (map.size > 2048) map.delete(map.keys().next().value);
  }
  const key = (api, kind, id) => JSON.stringify([api.ws, api.actor, api.sessionId, kind, id]);
  const file = (api, args) => {
    const path = resolve(api.ws, args.filePath);
    return key(api, "file", process.platform === "win32" ? path.toLowerCase() : path);
  };

  function remember(api, action, input, result) {
    if (!api.sessionId || !result || result.ok === false || result.replay || result.refreshRequired) return;
    const directionRef = result.directionRef;
    const ticket = action === "resume" ? result.ticket : result;
    if (ticket?.ticketId && ticket.ticketRef)
      keep(reads, key(api, "ticket", ticket.ticketId), { ticketRef: ticket.ticketRef, directionRef });
    if (action === "resume") {
      for (const item of result.nodes || result.children || [])
        if (item?.id && item.nodeRef) keep(reads, key(api, "node", item.id), {nodeRef:item.nodeRef,directionRef});
    }
    if (result.node?.id && result.nodeRef)
      keep(reads, key(api, "node", result.node.id), {nodeRef: result.nodeRef, directionRef});
    // A status check may see another editor's tracked version. It is not
    // evidence that this participant read that replacement.
    if ((action === "artifact_track" || (action === "artifact_write" && result.artifact?.written === true &&
        result.artifact.current === true)) && input.filePath) {
      const a = result.artifact?.artifact || result.artifact;
      if (!a?.currentSha256 || a.overwriteBlocked || a.replay || a.current === false) return;
      keep(reads, file(api,input), { expectedSha256: a.currentSha256,
        ...(a.currentVersionId && {expectedVersion: a.currentVersionId}) });
    }
  }

  // Called only after checking durable replay receipts. An explicit basis
  // always reaches the normal validator unaltered.
  function fill(api, action, args) {
    if (!api.sessionId) return args;
    const nodeId = args.node?.id ?? args.nodeId ?? args.id;
    const entry = args.ticketId && !["commit","dispatch"].includes(action)
      ? reads.get(key(api, "ticket", args.ticketId))
      : nodeId && reads.get(key(api, "node", nodeId));
    if (!entry) return args;
    const field = entry.ticketRef ? "ticketRef" : "nodeRef";
    if (Object.hasOwn(args, field)) return args;
    check(!entry.directionRef || entry.directionRef === api.directionRef,
      "对应的项目方向已变，请重新查看该工单或章节后继续。");
    return { ...args, [field]: entry[field] };
  }

  function guard(api, input) {
    check(typeof input.filePath === "string" && input.filePath, "请指定项目内的文件。");
    const target = file(api, input);
    const id = key(api, "save", input.requestId);
    const original = attempts.get(id);
    check(!original || original.target === target, "原请求号已用于另一份文件。");
    const basis = original?.basis || reads.get(target);
    if (Object.hasOwn(input, "expectedSha256")) check(typeof input.expectedSha256==="string" && /^[a-f0-9]{64}$/i.test(input.expectedSha256),
      "expectedSha256 应为读取原稿时的完整摘要。");
    if (Object.hasOwn(input, "expectedVersion")) check(typeof input.expectedVersion==="string" && input.expectedVersion.trim(),
      "expectedVersion 不能留空。");
    const expected = input.expectedSha256 ?? basis?.expectedSha256;
    check(expected, "请在本会话先用 artifact_track 读取原稿，或传入读稿时的 expectedSha256。未保存。");
    const values = { ...(!input.expectedSha256 && basis), ...input, expectedSha256: expected };
    if (!original) keep(attempts, id, {target, basis: {
      expectedSha256: expected, ...(values.expectedVersion && {expectedVersion: values.expectedVersion}),
    }});
    return values;
  }
  return { remember, fill, guard };
}
