// Read-only view. Keep the compiled packet and the exact input to ticketRef intact.
// Older packets have no structured dispatch reference. Parse only the compiler's
// unambiguous section, never an ID from the task, notes, or current blueprint.
function dispatchSnapshot(raw) {
  const body = (raw || "").replaceAll("\r\n", "\n");
  const pieces = body.split(/^## 原型直链\n\n/m);
  const unknown = { state: "unknown" };
  if (pieces.length !== 2 || body.endsWith("…（已截断，完整内容见磁盘文件）")) return unknown;
  const end = pieces[1].indexOf("\n\n## 前提\n\n");
  if (end < 0) return unknown;
  const block = pieces[1].slice(0, end);
  if (block === "- 状态：未定稿（暂无原型直链）") return { state: "none" };
  const m = /^- 版本：([\w.-]{1,100})\n- 直链：([^\n]+)\n(?:- 标签：[^\n]*\n)?- 状态：(已定稿|当前版本（未定稿）)$/.exec(block);
  return m ? { state: "recorded", versionId: m[1], filePath: m[2], approvedAtDispatch: m[3] === "已定稿" } : unknown;
}

function historical(raw, snapshot) {
  if (snapshot.state === "unknown") return raw;
  return raw.replace(/^## 原型直链\r?\n\r?\n[\s\S]*?(?=\r?\n\r?\n## 前提\r?\n\r?\n)/m, block => block
    .replace("## 原型直链", "## 派单时原型直链（历史快照）")
    .replace(/^- 状态：当前版本（未定稿）$/m, "- 派单时状态：未定稿")
    .replace(/^- 状态：/m, "- 派单时状态："));
}

function viewOf(v) {
  if (!v) return null;
  const { versionId, integrity, previewUrl } = v;
  return { versionId, integrity, ...(previewUrl ? { previewUrl } : {}) };
}

function describe(v, empty) {
  if (!v) return empty;
  const label = v.versionId + (v.integrity === "unbound" ? "（未冻结）" : "");
  return v.previewUrl ? "[" + label + "](<" + v.previewUrl + ">)" : label + "（无法核对原件）";
}

export async function projectTicket(t, node, requested, lookup) {
  const m = t.meta;
  const record = t.deliveryHistory?.find(d => d.deliveryVersion === m.deliveryVersion && d.deliveredAt === m.deliveredAt);
  // A mutable guide or missing product must not silently change the target.
  const ref = record ? record.previewRef : t.previewRef;
  const cache = new Map();
  if (t.deliveryPreview) cache.set(t.deliveryPreview.versionId, t.deliveryPreview);
  const read = async id => {
    if (!id) return null;
    if (!cache.has(id)) cache.set(id, await lookup(id));
    return cache.get(id);
  };
  const dispatch = dispatchSnapshot(t.ticketMd);
  let attached = await read(ref?.versionId);
  if (attached && (attached.integrity !== "matched" || attached.sha256 !== ref.sha256)) {
    // The live gallery omits missing files. An existing delivery record still
    // identifies the version, even when the frozen bytes are no longer readable.
    const integrity = attached.integrity === "matched" ? "changed" :
      record && attached.integrity === "not-found" ? "unavailable" : attached.integrity;
    attached = { versionId: ref.versionId, integrity };
    cache.set(ref.versionId, attached);
  }
  const delivery = viewOf(attached);
  const current = viewOf(await read(node?.previewVersionId));
  const source = delivery ? "delivery" : current ? "node" : null;
  const target = delivery || current;
  const different = new Set([dispatch.versionId, delivery?.versionId, current?.versionId].filter(Boolean)).size > 1 ||
    (dispatch.state === "none" && !!target);
  const warnings = [];
  if (different) warnings.push("原型版本不同，请分别核对。");
  if (dispatch.state === "unknown") warnings.push("无法唯一识别派单原型，原文仅供追溯。");
  if (delivery && !record) warnings.push("送验标记缺少本版独立交付记录。");
  if (m.deliveryVersion && t.integrity !== "matched") warnings.push("交付完整性未确认，不可沿用通过结论。");
  if (m.deliveryVersion && !t.directionCurrent) warnings.push("蓝图或方向已变或缺少绑定，须重新核对。");
  if (target && !target.previewUrl) warnings.push("目标原件已变化或无法读取，不能用其他版本代替。");
  if (requested && requested !== target?.versionId) warnings.push("另行查看的版本 " + requested + " 不改变工单绑定。");
  const summary = [
    ...(warnings.length ? ["> **注意 · " + warnings.join("") + "**"] : []),
    "> **本次送验原型** · " + describe(delivery, m.deliveryVersion ? "未随卷绑定独立沙盘" : "尚未交卷"),
    "> **当前节点原型** · " + (current && current.versionId === delivery?.versionId ?
      current.versionId + "（同送验版）" : describe(current, node ? "未绑定" : "无对应节点")),
    "> **派单时原型** · " + (dispatch.versionId || (dispatch.state === "none" ? "当时无直链" : "未核定")) + "（历史记录）",
    "> " + (delivery ? record ? "核验以随卷沙盘为准。" : "送验标记待核实。" :
      current ? "当前节点仅供参考，未证明随卷冻结。" : "暂无可核对的随卷或节点原型。") +
      "原文所说的当前仅指派单时，派单原文见 ticketMdOriginal。",
  ].join("\n>\n");
  return {
    ...t, previewRef: ref, deliveryPreview: attached || undefined,
    ticketMdOriginal: t.ticketMd,
    ticketMd: typeof t.ticketMd === "string" ? summary + "\n\n" + historical(t.ticketMd, dispatch) : t.ticketMd,
    prototypes: { dispatch, delivery, node: current, different, source, warnings },
  };
}
