import { check, digest, only, organ, query, root, state, text } from "./common.mjs";
import { inspectPreview, snapshot } from "./files.mjs";

export const nodeRef = (s, node) => digest(JSON.stringify([s.workspaceDir, node])).slice(0, 24);
export function findNode(s, id) {
  const node = s.blueprint.nodes.find(n => n.id === id);
  check(node, "本项目不存在该章节 " + id);
  return node;
}
export async function preview(api, s, id) {
  const item = s.previews?.versions?.find(v => v.versionId === id);
  if (!item) return { versionId: id, integrity: "not-found" };
  const info = await inspectPreview(s.workspaceDir, item);
  if (["matched", "unbound"].includes(info.integrity)) {
    info.previewUrl = (api.origin || "") + root + "/preview" + query(s.workspaceDir) + "&versionId=" + encodeURIComponent(id);
  }
  return info;
}

async function checkPreview(api, s, id) {
  const item = await preview(api, s, id);
  check(item.previewUrl, "本项目不存在该版本或快照已改变 " + id);
  return item;
}

async function changePreview(api, s, a) {
  const { workspaceDir: ws } = s;
  const op = a.op || "register";
  let args, snap;
  if (op === "register") {
    only(a, ["op", "versionId", "filePath", "kind", "label", "attachment", "items"]);
    if ("attachment" in a) {
      only(a.attachment, ["name", "utf8"]);
      check(a.filePath === undefined && a.items === undefined, "只能提供项目路径、图片集 items 或单文件内容中的一种");
    }
    if (a.versionId !== undefined) {
      check(typeof a.versionId === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(a.versionId), "预览版本号无效");
      check(!s.previews.versions.some(v => v.versionId === a.versionId), "预览版本已存在，请使用新版本号");
    }
    const label = a.label === undefined ? "" : text(a.label, "label", 160);
    snap = await snapshot(ws, a.filePath, a.kind, a.attachment, a.items);
    let versionId = a.versionId || "preview-" + digest(snap.sourceFile + "|" + snap.sha256).slice(0, 24);
    let existing = s.previews.versions.find(v => v.versionId === versionId);
    // Keep the original automatic ID for untitled requests and the first label.
    // A different title can share the frozen bytes, never a conflicting path or a user-supplied ID.
    if (existing && !a.versionId && label && existing.label !== label) {
      check(existing.filePath === snap.filePath && existing.label?.trim?.(), "预览版本冲突");
      const original = await checkPreview(api, s, versionId);
      check(original.integrity === "matched" && original.sha256 === snap.sha256, "未确认原预览快照");
      versionId += "-" + digest(label).slice(0, 24);
      existing = s.previews.versions.find(v => v.versionId === versionId);
    }
    if (existing) {
      check(existing.filePath === snap.filePath && (!label || existing.label === label), "预览版本冲突");
      return { workspaceDir: ws, reused: true, ...await checkPreview(api, s, versionId) };
    }
    args = {
      op,
      versionId,
      filePath: snap.filePath,
      kind: snap.kind,
      label: label || snap.sourceFile,
      ...(Array.isArray(snap.items) && snap.items.length ? { items: snap.items } : {}),
    };
  } else {
    only(a, ["op", "versionId"]);
    check(op === "switch", "仅支持 register 和 switch，批准须由机主决定");
    await checkPreview(api, s, text(a.versionId, "versionId"));
    args = { op, versionId: a.versionId };
  }
  const result = await organ(api, s, "wb_plan", { action: "preview", ...args });
  const after = await state(api, ws);
  const saved = await checkPreview(api, after, args.versionId);
  check(op === "register" ? saved.filePath === snap.filePath && saved.label === args.label && saved.integrity === "matched"
    : after.previews.currentVersionId === args.versionId, "未确认预览变更，请先回读");
  return { workspaceDir: ws, versionId: args.versionId, workbenchUrl: result.workbenchUrl,
    currentVersionId: after.previews.currentVersionId, previewUrl: saved.previewUrl, preview: saved };
}

const nodeKeys = ["id", "title", "summary", "form", "scenario", "capability", "dependsOn", "parentId", "previewVersionId"];

export async function checkAttachment(api, s, info) {
  if (!info.previewRef) return;
  const v = await preview(api, s, info.previewRef.versionId);
  info.deliveryPreview = v;
  if (v.integrity !== "matched" || v.sha256 !== info.previewRef.sha256) {
    info.integrity = "changed";
    info.reason = "交付时附带的沙盘内容已变化或不可用";
  }
}

async function revision(api, s, a) {
  only(a, ["node", "nodeRef", "whyChanged", "reason", "draftId", "closeDraftIds", ...nodeKeys, "nodeId", "content"]);
  const patch = a.node ?? Object.fromEntries(nodeKeys.filter(k => k in a).map(k => [k, a[k]]));
  only(patch, nodeKeys);
  if (!a.node) {
    patch.id ??= a.nodeId;
    if (a.content !== undefined) patch.summary ??= a.content;
  }
  const id = text(patch.id, "node.id", 160);
  const old = s.blueprint.nodes.find(n => n.id === id);
  if (old) check(a.nodeRef === nodeRef(s, old), "章节可能已变更，请用 project-team 的 resume 取得本项目最新 nodeRef");
  else check(a.nodeRef === undefined, "原章节已不存在");
  const node = { ...old, ...patch, id };
  delete node.notes; // Only annotate can append notes. The core preserves existing notes on update.
  text(node.title, "node.title", 300);
  for (const [k, v] of Object.entries(patch)) {
    if (k === "dependsOn") check(Array.isArray(v) && v.every(item => typeof item === "string" && item.trim()), "dependsOn 需要编号数组");
    else check(typeof v === "string", "章节字段必须是字符串 " + k);
  }
  if (patch.parentId) {
    const seen = new Set([id]);
    let parent = patch.parentId;
    while (parent) {
      check(!seen.has(parent), "章节层级形成循环");
      seen.add(parent);
      parent = findNode(s, parent).parentId;
    }
  }
  if (patch.previewVersionId) await checkPreview(api, s, patch.previewVersionId);
  const close = a.closeDraftIds ?? [];
  check(Array.isArray(close), "closeDraftIds 需要草稿编号数组");
  const ids = [...new Set([...(a.draftId !== undefined ? [a.draftId] : []), ...close])];
  for (const draftId of ids) check(s.blueprint.scratchpad?.some(d => d.id === draftId && d.topic === id), "只能收纳本章明确指定的开放草稿");
  return { node, whyChanged: text(a.whyChanged || a.reason, "whyChanged"), ...(ids.length ? { closeDraftIds: ids } : {}) };
}

export async function plan(api, ws, action, a = {}) {
  if (action === "state") {
    const s = await state(api, ws);
    return { workspaceDir: ws, blueprint: s.blueprint, previews: s.previews };
  }
  {
    const s = await state(api, ws);
    if (action === "preview") return changePreview(api, s, a);
    let args;
    if (action === "commit") args = await revision(api, s, a);
    else if (action === "annotate") {
      only(a, ["id", "nodeId", "text", "summary"]);
      args = { nodeId: findNode(s, a.nodeId || a.id).id, text: text(a.text || a.summary, "text") };
    } else if (action === "draft") {
      only(a, ["topic", "nodeId", "summary", "content", "text"]);
      if (a.nodeId) findNode(s, a.nodeId);
      args = { topic: a.nodeId || a.topic || "scratchpad", summary: text(a.summary || a.content || a.text, "summary") };
      text(args.topic, "topic", 160);
    } else {
      check(action === "overview", "未知蓝图操作");
      only(a, ["title", "overview", "summary", "principles", "previewVersionId"]);
      check(Object.keys(a).length, "没有概览改动");
      for (const [key, value] of Object.entries(a)) {
        if (key === "principles") check(Array.isArray(value) && value.every(v => typeof v === "string"), "principles 需要数组");
        else check(typeof value === "string", "无效的概览字段 " + key);
      }
      if (a.previewVersionId) await checkPreview(api, s, a.previewVersionId);
      args = a;
    }
    const result = await organ(api, s, "wb_plan", { action, ...args });
    const after = await state(api, ws);
    if (action === "draft") check(after.blueprint.scratchpad?.some(d => d.id === result.id), "未读回草稿");
    if (action === "overview") check(after.blueprint.version === result.version, "概览已有新变更，请回读核对");
    if (action === "commit" || action === "annotate") {
      const saved = findNode(after, args.node?.id || args.nodeId);
      check(result.node?.id === saved.id && nodeRef(after, result.node) === nodeRef(after, saved), "章节写后内容有变化，请回读核对");
      return { ...result, workspaceDir: ws, nodeRef: nodeRef(after, saved) };
    }
    return { ...result, workspaceDir: ws };
  }
}
