import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readdir, realpath, writeFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { check, digest, same } from "./common.mjs";
import { GALLERY_MANIFEST_NAME, hashFile, relativeName, snapRoot } from "../../core/participant-review/delivery.mjs";
import {
  evaluateRecord, receiptType, reconstructDeliveryRecord as rebuild, restoreRecord,
} from "../../core/participant-review/records.mjs";
export { inspectDelivery, inspectPreview, manifest } from "../../core/participant-review/delivery.mjs";
export { evaluatePassValidity } from "../../core/participant-review/records.mjs";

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
const naturalSort = (a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });

export const stamp = (version, sha256) => "<!-- exo-files-v1 " + version + " " + sha256 + " -->";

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

// Commit a compact, independent reference to the same project timeline. A change
// to the mutable usage guide cannot replace the digest of an earlier delivery.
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

export function reconstructDeliveryRecord(api, t, info, allEvents = null) {
  return restoreRecord(api, rebuild(api, t, info, allEvents));
}

export function verifyRecord(api, t, info) {
  const { result, rebuilt } = evaluateRecord(api, t, info);
  if (rebuilt) result.deliveryHistory[result.deliveryHistory.length - 1] = restoreRecord(api, rebuilt);
  if (info.integrity !== result.integrity) info.integrity = result.integrity;
  return result;
}
