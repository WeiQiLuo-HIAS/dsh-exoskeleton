import { createReadStream } from "node:fs";
import { lstat, readFile, realpath } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, relative, resolve } from "node:path";
import { check, digest, query, root, same, text } from "./values.mjs";

export const snapRoot = ".workbench/preview/project-team/";
export const GALLERY_MANIFEST_NAME = "gallery-manifest.json";
const reserved = /^(?:\.git|\.svn|\.hg|\.workbench|\.exoskeleton|\.ssh|\.aws|\.codex|\.env(?:\..*)?|\.npmrc|\.netrc|\.credentials|credentials\.json|id_rsa|id_ed25519|.*\.(?:key|pem|pfx))$/i;

export function relativeName(raw) {
  const name = text(raw, "文件路径", 512).replaceAll("\\", "/");
  const parts = name.split("/");
  check(name === raw.replaceAll("\\", "/") && parts.every(p => p && p === p.trim() &&
    !/[\x00-\x1f<>:"|?*]|[. ]$/.test(p) && !reserved.test(p) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i.test(p)), "文件必须是项目内的普通相对路径");
  return name;
}

export async function hashFile(ws, path) {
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

export async function preview(api, s, id) {
  const item = s.previews?.versions?.find(v => v.versionId === id);
  if (!item) return { versionId: id, integrity: "not-found" };
  const info = await inspectPreview(s.workspaceDir, item);
  if (["matched", "unbound"].includes(info.integrity)) {
    info.previewUrl = (api.origin || "") + root + "/preview" + query(s.workspaceDir) + "&versionId=" + encodeURIComponent(id);
  }
  return info;
}

export async function checkAttachment(api, s, info) {
  if (!info.previewRef) return;
  const v = await preview(api, s, info.previewRef.versionId);
  info.deliveryPreview = v;
  if (v.integrity !== "matched" || v.sha256 !== info.previewRef.sha256) {
    info.integrity = "changed";
    info.reason = "交付时附带的沙盘内容已变化或不可用";
  }
}
