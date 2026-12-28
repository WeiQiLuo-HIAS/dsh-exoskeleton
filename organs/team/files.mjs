import { constants, createReadStream } from "node:fs";
import { copyFile, lstat, mkdir, readdir, readFile, realpath, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, extname, join, relative, resolve } from "node:path";
import { check, digest, same, text } from "./common.mjs";

const snapRoot = ".workbench/preview/project-team/";
const previewKinds = {
  ".html": "web",
  ".htm": "web",
  ".md": "markdown",
  ".markdown": "markdown",
  ".txt": "markdown",
  ".png": "images",
  ".jpg": "images",
  ".jpeg": "images",
  ".webp": "images",
  ".svg": "images",
  ".gif": "images",
  ".csv": "table",
  ".tsv": "table",
};
const IMAGE_PREVIEW_EXTS = new Set([".png", ".jpg", ".jpeg", ".webp", ".svg", ".gif"]);
const TEXT_ATTACHMENT_EXTS = new Set([".html", ".htm", ".md", ".markdown", ".txt", ".csv", ".tsv", ".svg"]);
const MAX_GALLERY_ITEMS = 40;
const GALLERY_MANIFEST_NAME = "gallery-manifest.json";
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
const reserved = /^(?:\.git|\.svn|\.hg|\.workbench|\.exoskeleton|\.ssh|\.aws|\.codex|\.env(?:\..*)?|\.npmrc|\.netrc|\.credentials|credentials\.json|id_rsa|id_ed25519|.*\.(?:key|pem|pfx))$/i;

function relativeName(raw) {
  const name = text(raw, "文件路径", 512).replaceAll("\\", "/");
  const parts = name.split("/");
  check(name === raw.replaceAll("\\", "/") && parts.every(p => p && p === p.trim() &&
    !/[\x00-\x1f<>:"|?*]|[. ]$/.test(p) && !reserved.test(p) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(p)), "文件必须是项目内的普通相对路径");
  return name;
}

async function hashFile(ws, path) {
  const full = resolve(ws, path);
  const info = await lstat(full).catch(() => null);
  check(info?.isFile() && info.size > 0 && info.nlink === 1 && same(await realpath(full), full) &&
    !relative(ws, full).startsWith(".."), "文件缺失、为空或经由链接 " + path);
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(full)) hash.update(chunk);
  const after = await lstat(full);
  check(after.ino === info.ino && after.size === info.size && after.mtimeMs === info.mtimeMs, "读取期间文件发生变化 " + path);
  return hash.digest("hex");
}

export async function manifest(ws, files) {
  check(Array.isArray(files) && files.length > 0 && files.length <= 128, "需要 1 至 128 个实际交付文件");
  const entries = [];
  const seen = new Set();
  for (const item of files) {
    const path = relativeName(item);
    const key = process.platform === "win32" ? path.toLowerCase() : path;
    check(!seen.has(key), "交付清单有重复路径 " + path);
    seen.add(key);
    entries.push([path, await hashFile(ws, path)]);
  }
  return { files: entries.map(([path]) => path), sha256: digest(JSON.stringify(entries)) };
}

export const stamp = (version, sha256) => "<!-- exo-files-v1 " + version + " " + sha256 + " -->";
export async function inspectDelivery(ws, meta, guide) {
  if (!meta.deliveryVersion) return { integrity: "not-submitted" };
  const expected = /(?:^|\n)<!-- exo-files-v1 ([A-Za-z0-9._-]+) ([0-9a-f]{64}) -->\s*$/.exec(guide || "");
  const basisRef = /(?:^|\n)<!-- exo-basis ([0-9a-f]{24}) -->\r?\n/.exec(guide || "")?.[1];
  try {
    const current = await manifest(ws, meta.deliverables);
    const matches = expected && expected[1] === meta.deliveryVersion && current.sha256 === expected[2];
    const attached = /(?:^|\n)<!-- exo-preview ([a-zA-Z0-9._-]{1,100}) ([a-f0-9]{64}) -->\r?\n/.exec(guide || "");
    return { integrity: !expected ? "unbound" : matches ? "matched" : "changed", sha256: current.sha256,
      ...(attached ? { previewRef: { versionId: attached[1], sha256: attached[2] } } : {}),
      basisRef, ...(expected ? { submittedSha256: expected[2] } : {}) };
  } catch (e) {
    return { integrity: "unavailable", reason: e.message };
  }
}

async function ensureSnapshotDir(ws, filePath) {
  let dir = ws;
  for (const part of filePath.replace(/\\/g, "/").split("/").slice(0, -1)) {
    dir = join(dir, part);
    await mkdir(dir).catch(e => { if (e.code !== "EEXIST") throw e; });
    check((await lstat(dir)).isDirectory() && same(await realpath(dir), dir), "快照目录不能使用链接");
  }
}

async function normalizeGalleryItems(ws, rawItems) {
  check(Array.isArray(rawItems) && rawItems.length > 0 && rawItems.length <= MAX_GALLERY_ITEMS,
    `图片集需包含 1 至 ${MAX_GALLERY_ITEMS} 张图片`);
  const seen = new Set();
  const out = [];
  for (const entry of rawItems) {
    const rawPath = typeof entry === "string"
      ? entry
      : (entry && typeof entry === "object" && !Array.isArray(entry) ? entry.path : "");
    const relPath = relativeName(rawPath);
    const ext = extname(relPath).toLowerCase();
    check(IMAGE_PREVIEW_EXTS.has(ext), "图片集仅支持 png/jpg/jpeg/webp/svg/gif 图片文件 · " + relPath);
    const dedupeKey = process.platform === "win32" ? relPath.toLowerCase() : relPath;
    check(!seen.has(dedupeKey), "图片集包含重复路径 · " + relPath);
    seen.add(dedupeKey);
    const rawLabel = entry && typeof entry === "object" && typeof entry.label === "string" && entry.label.trim()
      ? entry.label.trim().slice(0, 120)
      : basename(relPath);
    out.push({ relPath, label: rawLabel });
  }
  return out;
}

async function freezeImageGallery(ws, normalizedItems) {
  const entries = [];
  for (const item of normalizedItems) {
    const sha = await hashFile(ws, item.relPath);
    entries.push({ path: item.relPath, sha256: sha, label: item.label });
  }
  const bundleSha = digest(JSON.stringify(entries.map(e => [e.path, e.sha256, e.label])));
  const frozenItems = [];
  for (const item of entries) {
    const snapPath = snapRoot + bundleSha + "/" + item.path;
    await ensureSnapshotDir(ws, snapPath);
    try {
      await copyFile(join(ws, item.path), join(ws, snapPath), constants.COPYFILE_EXCL);
    } catch (e) { if (e.code !== "EEXIST") throw e; }
    check(await hashFile(ws, snapPath) === item.sha256, "图片集快照内容不一致，拒绝登记 · " + item.path);
    frozenItems.push({ path: snapPath, label: item.label, sourcePath: item.path, sha256: item.sha256 });
  }
  const manifestRel = snapRoot + bundleSha + "/" + GALLERY_MANIFEST_NAME;
  await ensureSnapshotDir(ws, manifestRel);
  const manifestBody = JSON.stringify({
    version: 1,
    kind: "images",
    sha256: bundleSha,
    items: frozenItems.map(it => ({
      path: it.sourcePath,
      snapPath: it.path,
      sha256: it.sha256,
      label: it.label,
    })),
  }, null, 2) + "\n";
  try {
    await writeFile(join(ws, manifestRel), manifestBody, { flag: "wx", mode: 0o600 });
  } catch (e) { if (e.code !== "EEXIST") throw e; }
  return {
    filePath: frozenItems[0].path,
    sha256: bundleSha,
    kind: "images",
    sourceFile: entries[0].path,
    items: frozenItems.map(it => ({ path: it.path, label: it.label })),
    manifestPath: manifestRel,
  };
}

// A self-contained page, document, table, image, or image gallery stays readable
// when its source changes later. Only the core's reserved preview area is used.
// Do not traverse junctions or replace existing files.
export async function snapshot(ws, input, kind, attachment, items) {
  const supplied = attachment !== undefined;
  const hasItems = items !== undefined;
  check(!(supplied && hasItems), "图片集 items 不能与单文件 attachment 同时提供");

  if (hasItems) {
    check(!kind || kind === "images", "图片集 items 的预览类型必须为 images");
    const normalizedItems = await normalizeGalleryItems(ws, items);
    return freezeImageGallery(ws, normalizedItems);
  }

  if (!supplied && typeof input === "string" && input.trim()) {
    const relDir = relativeName(input);
    const absDir = resolve(ws, relDir);
    const st = await lstat(absDir).catch(() => null);
    if (st?.isDirectory()) {
      check(!st.isSymbolicLink() && same(await realpath(absDir), absDir) && !relative(ws, absDir).startsWith(".."),
        "图片集目录不能使用链接或越出工作区");
      check(!kind || kind === "images", "目录快照仅支持图片集（kind=images）");
      const names = (await readdir(absDir))
        .filter(n => IMAGE_PREVIEW_EXTS.has(extname(n).toLowerCase()))
        .sort(naturalSort)
        .slice(0, MAX_GALLERY_ITEMS);
      const collected = [];
      for (const n of names) {
        const childRel = relDir + "/" + n;
        const childSt = await lstat(resolve(ws, childRel)).catch(() => null);
        if (childSt?.isFile() && !childSt.isSymbolicLink() && childSt.size > 0) {
          collected.push({ relPath: childRel, label: n });
        }
      }
      check(collected.length > 0, "目录中未找到有效的图片文件（支持 png/jpg/jpeg/webp/svg/gif）");
      return freezeImageGallery(ws, collected);
    }
  }

  const name = relativeName(supplied ? attachment.name : input);
  const ext = extname(name).toLowerCase();
  const inferred = previewKinds[ext];
  check(inferred && (!kind || kind === inferred),
    "仅支持匹配的 HTML、Markdown、文本、表格（csv/tsv）或图片/图片集（png/jpg/jpeg/webp/svg/gif）预览");
  if (supplied) {
    check(TEXT_ATTACHMENT_EXTS.has(ext), "内联 UTF-8 附件仅支持 HTML、Markdown、文本、CSV/TSV 或 SVG；二进制图片请使用项目内相对路径。");
    check(!name.includes("/") && typeof attachment.utf8 === "string" &&
      attachment.utf8.trim() && !attachment.utf8.includes("\0") && Buffer.byteLength(attachment.utf8) <= 512 * 1024,
      "附件限 512 KiB 以内的 UTF-8 单文件，仅传文件名和内容。较大的页面请用项目内相对路径。");
  }
  const sha256 = supplied ? digest(attachment.utf8) : await hashFile(ws, name);
  const sourceFile = supplied ? "attached/" + name : name;
  const filePath = snapRoot + sha256 + "/" + sourceFile;
  await ensureSnapshotDir(ws, filePath);
  const target = join(ws, filePath);
  try {
    if (supplied) await writeFile(target, attachment.utf8, { flag: "wx", mode: 0o600 });
    else await copyFile(join(ws, name), target, constants.COPYFILE_EXCL);
  } catch (e) { if (e.code !== "EEXIST") throw e; }
  check(await hashFile(ws, filePath) === sha256, "快照内容不一致，拒绝登记");
  return {
    filePath,
    sha256,
    kind: inferred,
    sourceFile,
    ...(inferred === "images" ? { items: [{ path: filePath, label: basename(name) }] } : {}),
  };
}

export async function inspectPreview(ws, version) {
  const { filePath } = version;
  try {
    if (filePath.startsWith(snapRoot)) {
      const [sha256, ...rest] = filePath.slice(snapRoot.length).split("/");
      check(/^[a-f0-9]{64}$/.test(sha256), "无效的快照路径");
      const manifestRel = snapRoot + sha256 + "/" + GALLERY_MANIFEST_NAME;
      const manifestFull = resolve(ws, manifestRel);
      const manifestStat = await lstat(manifestFull).catch(() => null);
      if (manifestStat?.isFile() && !manifestStat.isSymbolicLink()) {
        check(same(await realpath(manifestFull), manifestFull) && !relative(ws, manifestFull).startsWith(".."),
          "无效的图片集清单路径");
        const parsed = JSON.parse(await readFile(manifestFull, "utf8"));
        check(parsed?.kind === "images" && parsed?.sha256 === sha256 && Array.isArray(parsed.items) && parsed.items.length > 0,
          "图片集快照清单格式无效");
        const recomputedEntries = [];
        let allSame = true;
        let anyMissing = false;
        let allMatched = true;
        for (const it of parsed.items) {
          const srcRel = relativeName(it.path);
          const expectedSnap = snapRoot + sha256 + "/" + srcRel;
          const actualSnapSha = await hashFile(ws, expectedSnap);
          if (actualSnapSha !== it.sha256) allMatched = false;
          recomputedEntries.push([srcRel, actualSnapSha, it.label || basename(srcRel)]);
          const curSrc = await hashFile(ws, srcRel).catch(() => null);
          if (curSrc === null) { anyMissing = true; allSame = false; }
          else if (curSrc !== it.sha256) allSame = false;
        }
        const actualBundleSha = digest(JSON.stringify(recomputedEntries));
        const matched = allMatched && actualBundleSha === sha256;
        return {
          ...version,
          kind: "images",
          sourceFile: parsed.items[0].path,
          sha256,
          itemCount: parsed.items.length,
          integrity: matched ? "matched" : "changed",
          sourceState: anyMissing ? "missing" : allSame ? "same" : "changed",
        };
      }
      const sourceFile = relativeName(rest.join("/"));
      const actual = await hashFile(ws, snapRoot + sha256 + "/" + sourceFile);
      const current = await hashFile(ws, sourceFile).catch(() => null);
      return { ...version, sourceFile, sha256, integrity: actual === sha256 ? "matched" : "changed",
        sourceState: current === null ? "missing" : current === sha256 ? "same" : "changed" };
    }
    return { ...version, integrity: "unbound", sha256: await hashFile(ws, relativeName(filePath)) };
  } catch (e) {
    return { versionId: version.versionId, label: version.label, integrity: "unavailable", reason: e.message };
  }
}

// Commit a compact, independent reference to the same project timeline. A change
// to the mutable usage guide cannot replace the digest of an earlier delivery.
const receiptType = "exo.project-delivery.v1";

function samePreviewRef(a, b) {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return a.versionId === b.versionId && a.sha256 === b.sha256;
}

/**
 * Persists a pre-submit binding credential BEFORE wb_submit moves the ticket to
 * in-review, closing the crash window where a moved ticket would appear unbound.
 */
export function prepareDeliveryRecord(api, t, { deliveryVersion, deliveredBy, basisRef, sha256, previewRef, usageGuide }) {
  const m = t.meta;
  const data = {
    protocol: receiptType,
    phase: "pre-submit",
    ticketId: t.ticketId,
    createdAt: m.createdAt,
    deliveryVersion,
    deliveredBy,
    ...(previewRef ? { previewRef } : {}),
    basisRef,
    sha256,
    guideSha256: digest(usageGuide),
  };
  api.timeline.append({
    actor: api.actor,
    kind: "ticket",
    topic: t.ticketId,
    summary: "预落盘 " + t.ticketId + " " + deliveryVersion + " 的交付绑定凭据",
    data,
  });
  return data;
}

export function recordDelivery(api, t, info) {
  const m = t.meta;
  const data = { protocol: receiptType, ticketId: t.ticketId, createdAt: m.createdAt,
    deliveryVersion: m.deliveryVersion, deliveredAt: m.deliveredAt, deliveredBy: m.deliveredBy,
    ...(info.previewRef ? { previewRef: info.previewRef } : {}),
    basisRef: info.basisRef, sha256: info.sha256, guideSha256: digest(t.usageGuideMd) };
  api.timeline.append({ actor: api.actor, kind: "ticket", topic: t.ticketId,
    summary: "保存 " + t.ticketId + " " + m.deliveryVersion + " 的交付文件和方向校验记录", data });
  check(verifyRecord(api,t,info).integrity === "matched","交付原件已写，校验记录未确认，请先回读");
}

/**
 * Rebuilds a missing delivery binding credential when a pre-submit credential or
 * persisted submit record matches the intact on-disk deliverables and guide stamp.
 */
export function reconstructDeliveryRecord(api, t, info, allEvents = null) {
  if (!info || info.integrity !== "matched") return null;
  const m = t?.meta;
  if (!m?.deliveryVersion || !m?.deliveredAt || !m?.deliveredBy || !info.basisRef || !info.sha256) return null;
  const events = Array.isArray(allEvents) ? allEvents : api.timeline.readAll();
  const guideSha = digest(t.usageGuideMd);

  // 1. Prefer matching pre-submit binding written immediately before wb_submit moved the column.
  const preSubmit = events.findLast(e =>
    e.data?.protocol === receiptType
    && e.topic === t.ticketId
    && e.data.createdAt === m.createdAt
    && e.data.deliveryVersion === m.deliveryVersion
    && e.data.phase === "pre-submit"
    && !e.data.deliveredAt,
  );
  let trustedBasis = false;
  if (preSubmit) {
    const d = preSubmit.data;
    trustedBasis = d.sha256 === info.sha256
      && d.basisRef === info.basisRef
      && d.guideSha256 === guideSha
      && d.deliveredBy === m.deliveredBy
      && samePreviewRef(d.previewRef, info.previewRef);
  } else {
    // 2. Fallback: verify persisted submit event / ticket-receipt / work-activity corroboration
    // so an accidental loss of the binding index can self-heal without accepting forged guides.
    const hasPersistedSubmit = events.some(e => {
      const d = e?.data;
      if (!d || e.topic !== t.ticketId) return false;
      if (d.protocol === "exo.ticket-receipt.v1" && d.operation === "submit") {
        return d.result?.deliveryVersion === m.deliveryVersion && d.result?.sha256 === info.sha256;
      }
      if (d.protocol === "exo.work-activity.v1" && d.operation === "submit") {
        return d.result?.deliveryVersion === m.deliveryVersion;
      }
      if (e.kind === "ticket" && d.action === "submit" && d.deliveryVersion === m.deliveryVersion) {
        return !d.deliveredBy || d.deliveredBy === m.deliveredBy;
      }
      return false;
    });
    trustedBasis = hasPersistedSubmit;
  }
  if (!trustedBasis) return null;

  const rebuilt = {
    protocol: receiptType,
    ticketId: t.ticketId,
    createdAt: m.createdAt,
    deliveryVersion: m.deliveryVersion,
    deliveredAt: m.deliveredAt,
    deliveredBy: m.deliveredBy,
    ...(info.previewRef ? { previewRef: info.previewRef } : {}),
    basisRef: info.basisRef,
    sha256: info.sha256,
    guideSha256: guideSha,
    reconstructed: true,
  };
  if (typeof api.timeline?.append === "function") {
    try {
      const appended = api.timeline.append({
        actor: api.actor || m.deliveredBy,
        kind: "ticket",
        topic: t.ticketId,
        summary: "从已持久交付重建 " + t.ticketId + " " + m.deliveryVersion + " 的交付绑定凭据",
        data: rebuilt,
      });
      return { id: appended?.id, ...rebuilt };
    } catch {
      return rebuilt;
    }
  }
  return rebuilt;
}

export function verifyRecord(api, t, info) {
  const allEvents = api.timeline.readAll();
  const records = allEvents
    .filter(e => e.data?.protocol === receiptType && e.topic === t.ticketId &&
      e.data.createdAt === t.meta.createdAt && e.data.phase !== "pre-submit")
    .map(e => ({ id: e.id, ...e.data }));
  const m = t.meta;
  let current = records.find(e => e.deliveryVersion === m.deliveryVersion && e.deliveredAt === m.deliveredAt);
  let reconstructed = false;
  if (info.integrity === "matched" && !current) {
    const rebuilt = reconstructDeliveryRecord(api, t, info, allEvents);
    if (rebuilt) {
      current = rebuilt;
      records.push(rebuilt);
      reconstructed = true;
    }
  }
  if (info.integrity === "matched") {
    if (!current) info.integrity = "unbound";
    else if (current.sha256 !== info.sha256 || current.basisRef !== info.basisRef ||
      current.guideSha256 !== digest(t.usageGuideMd) || current.deliveredBy !== m.deliveredBy ||
      !samePreviewRef(current.previewRef, info.previewRef))
      info.integrity = "changed";
  }
  return { ...info, ...(reconstructed ? { reconstructed: true } : {}), deliveryHistory: records };
}

/**
 * Single source of truth for independent-pass validity shared by work.mjs
 * (pre-review pass gate) and resume.mjs (handover currentPass projection).
 */
export function evaluatePassValidity({
  column = "",
  requireDone = false,
  deliveryState = "",
  deliveryVersion = "",
  deliveredBy = "",
  testedVersion = "",
  verdict = "",
  reviewerActor = "",
  staleForCurrentVersion = false,
  integrity = "",
  directionCurrent = false,
  requiredScope = [],
  coveredScope = undefined,
  uncoveredScope = [],
  missingBlocks = [],
  openBlockingCount = 0,
  blueprintCheck = undefined,
  requireBlueprintCheck = false,
} = {}) {
  const reasons = [];
  const mustTest = Array.isArray(requiredScope) ? requiredScope.filter(Boolean) : [];
  const covered = Array.isArray(coveredScope) ? coveredScope.filter(Boolean) : [];
  const uncovered = Array.isArray(uncoveredScope) ? uncoveredScope.filter(Boolean) : [];
  const missing = Array.isArray(missingBlocks) ? missingBlocks.filter(Boolean) : [];

  const versionMatched = Boolean(deliveryVersion && testedVersion && testedVersion === deliveryVersion);
  const stale = Boolean(
    verdict
    && (staleForCurrentVersion === true
      || !versionMatched
      || integrity !== "matched"
      || !directionCurrent
      || column === "in-progress"),
  );

  if (requireDone) {
    if (column !== "done") reasons.push("工单尚未处于已完成列（done）");
  } else {
    if (column !== "in-review" || deliveryState !== "delivered") reasons.push("尚无待验成品");
  }

  if (verdict !== "pass") {
    reasons.push("验收结论不是 pass");
  }
  if (!versionMatched || staleForCurrentVersion === true) {
    reasons.push("测试版本与当前交付版本不符或已标记失效");
  }
  const cleanDeliveredBy = typeof deliveredBy === "string" ? deliveredBy.trim().toLowerCase() : "";
  const cleanReviewer = typeof reviewerActor === "string" ? reviewerActor.trim().toLowerCase() : "";
  if (!cleanDeliveredBy || !cleanReviewer || cleanDeliveredBy === cleanReviewer) {
    reasons.push("需独立验收者，开发者不能自签");
  }
  if (openBlockingCount > 0) {
    reasons.push("同版仍有未解除的初步阻塞，请先核对，或判失败后返工");
  }
  if (missing.length + uncovered.length > 0) {
    reasons.push("尚有未覆盖范围，不可通过。uncoveredScope 只写本单未验。确属单外或另验的事项列入 outsideScope 并说明理由，不能移出本单要求。");
  }
  const omittedScope = mustTest.filter(k => !covered.includes(k));
  if (omittedScope.length > 0) {
    reasons.push("尚未逐项覆盖本单要求，请在 coveredScope 使用原名称并在报告说明证据 · " + omittedScope.join("、"));
  }
  if (requireBlueprintCheck && (typeof blueprintCheck !== "string" || blueprintCheck.trim().length < 10)) {
    reasons.push("需提供蓝图核对证据");
  }
  if (integrity !== "matched") {
    reasons.push("无法核对原件或成品已改变，拒绝通过");
  }
  if (!directionCurrent) {
    reasons.push("此交付所依据的方向或蓝图已变化，请复核并重新交卷");
  }

  return {
    valid: reasons.length === 0 && !stale,
    stale,
    reasons,
    omittedScope,
  };
}
