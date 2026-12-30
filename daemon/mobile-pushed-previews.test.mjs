import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import {
  createMobileFileShare,
  getPreviewWorkspacesLedgerPath,
  inlineHtmlPreviewAssets,
  listPushedPreviews,
  mountMobileFileShareRoutes,
  parseWindowsUserShellFolders,
  recordPreviewWorkspace,
  registerSessionPreviewWorkspaces,
  resolveApprovedRoots,
} from "./mobile-file-share.mjs";
import { executeEnhancedWbPlan } from "./plan-shortcuts.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { isAllowedE2eeInnerPath } from "./remote-tunnel.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { createCortexAccessChecker, createHttpWebServerAdapter } from "./server-helpers.mjs";

const PNG_1X1_A = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=",
  "base64",
);
const PNG_1X1_B = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);
const SECRET_OUTSIDE_PNG = Buffer.concat([PNG_1X1_A, Buffer.from("SECRET_OUTSIDE_DO_NOT_INLINE_9981")]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function cleanupOnFinish(t, dir) {
  const hook = t.after ? t.after.bind(t) : t.onTestFinished.bind(t);
  hook(() => rmSync(dir, { recursive: true, force: true }));
}

function createFakeServerPair({ workspaces, exoHome, token = "paired-token-xyz" }) {
  const router = createHttpWebServerAdapter();
  const checkAccess = createCortexAccessChecker({ verifyToken: (t) => t === token });
  const readJsonBody = async (req) => {
    if (req.body === undefined) return {};
    return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  };
  const sendJson = (res, status, data) => {
    res.statusCode = status;
    res.data = data;
    res.writableEnded = true;
  };

  const hostRoutes = mountMobileHostRoutes(router, {
    exoHome,
    checkAccess,
    disableHostProcessDiscovery: true,
    disableBrainScan: true,
    getWorkspaceDir: () => workspaces[0] || "",
    getAllStateSnapshots: () => workspaces.map((workspaceDir, i) => ({
      workspaceDir,
      primary: i === 0,
      state: { workspaceDir },
    })),
    readJsonBody,
    sendJson,
  });

  const fileRoutes = mountMobileFileShareRoutes(router, {
    exoHome,
    homeDir: exoHome,
    checkAccess,
    getWorkspaceDirs: () => workspaces,
    readJsonBody,
    sendJson,
  });

  async function request({
    method = "GET",
    url,
    body,
    auth = `Bearer ${token}`,
    remoteAddress = "192.168.1.50",
  }) {
    const req = {
      method,
      url,
      headers: {
        host: "127.0.0.1",
        ...(auth ? { authorization: auth } : {}),
      },
      socket: { remoteAddress },
      ...(body !== undefined ? { body } : {}),
    };
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k.toLowerCase()] = v; }, end() {} };
    await router.dispatch(req, res);
    return { status: res.statusCode, data: res.data, headers: res.headers };
  }

  return {
    request,
    dispose() {
      hostRoutes.dispose();
      fileRoutes.dispose();
    },
  };
}

function buildMultiWorkspaceFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "exo-pushed-previews-"));
  cleanupOnFinish(t, root);

  const exoHome = join(root, "exo-home");
  const projectsDir = join(root, "projects");
  const isolatedVaultDir = join(root, "isolated-vault");
  const wsA = join(projectsDir, "nmr-engine");
  const wsB = join(projectsDir, "chemsmith-lab");
  const wsPlainSibling = join(projectsDir, "plain-sibling-no-manifest");
  const wsUnmounted = join(isolatedVaultDir, "private-unmounted");
  mkdirSync(exoHome, { recursive: true });
  mkdirSync(join(wsA, ".workbench", "preview"), { recursive: true });
  mkdirSync(join(wsA, ".workbench", "previews", "compare_v4"), { recursive: true });
  mkdirSync(join(wsA, ".workbench", "previews", "compare_v7"), { recursive: true });
  mkdirSync(join(wsA, ".workbench", "sandbox"), { recursive: true });
  mkdirSync(join(wsB, ".workbench", "preview"), { recursive: true });
  mkdirSync(wsPlainSibling, { recursive: true });
  mkdirSync(join(wsUnmounted, ".workbench", "preview"), { recursive: true });

  // Outside/sensitive files that must NEVER be exposed or inlined
  writeFileSync(join(projectsDir, "outside-root.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(join(wsA, "outside.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(join(wsA, ".workbench", "outside.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(join(wsA, ".env"), "SECRET_KEY=top-secret");
  writeFileSync(join(wsPlainSibling, "secret.txt"), "PLAIN_SIBLING_SECRET");

  // Allowed preview assets in wsA
  writeFileSync(join(wsA, ".workbench", "previews", "compare_v4", "02_second.png"), PNG_1X1_B);
  writeFileSync(join(wsA, ".workbench", "previews", "compare_v4", "01_first.png"), PNG_1X1_A);
  writeFileSync(join(wsA, ".workbench", "previews", "compare_v7", "01_compare.png"), PNG_1X1_A);
  writeFileSync(join(wsA, ".workbench", "previews", "compare_v7", "02_blind.png"), PNG_1X1_B);
  writeFileSync(join(wsA, ".workbench", "preview", "local-badge.png"), PNG_1X1_A);
  writeFileSync(join(wsA, ".workbench", "preview", "gallery.css"), `.hero { background: url("./local-badge.png"); }`);
  writeFileSync(join(wsA, ".workbench", "sandbox", "fig.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"></svg>`);
  writeFileSync(join(wsA, ".workbench", "preview", "report.pdf"), Buffer.from("%PDF-1.4\n%synthetic\n"));
  writeFileSync(join(wsA, ".workbench", "preview", "notes.md"), "# NMR v7 Summary\nAll clean.");
  writeFileSync(join(wsA, ".workbench", "preview", "metrics.csv"), "sample,score\n3-P-35,0.9999\n");

  // Optional symlink test (gracefully skipped on Windows if privilege unavailable)
  let hasSymlinkEscape = false;
  try {
    symlinkSync(join(projectsDir, "outside-root.png"), join(wsA, ".workbench", "preview", "sym-escape.png"));
    hasSymlinkEscape = true;
  } catch {
    hasSymlinkEscape = false;
  }

  const encodedWsA = encodeURIComponent(wsA);
  const quickHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <link rel="stylesheet" href="./gallery.css">
  <style>.bg { background-image: url('../previews/compare_v7/01_compare.png'); }</style>
</head>
<body>
  <img id="local" src="./local-badge.png">
  <img id="rel" src="../previews/compare_v7/01_compare.png">
  <img id="sandbox" src="../sandbox/fig.svg">
  <img id="preview-query" src="preview?workspaceDir=${encodedWsA}&amp;versionId=v7-blind-img">
  <a id="preview-link" href="preview?workspaceDir=${encodedWsA}&amp;versionId=v7-blind-img">原图</a>
  <img id="bad-1" src="../outside.png">
  <img id="bad-2" src="../../outside.png">
  <img id="bad-3" src="../../../outside-root.png">
  ${hasSymlinkEscape ? '<img id="bad-sym" src="./sym-escape.png">' : ""}
  <script>
    const STATIC_IMG = "../previews/compare_v7/02_blind.png";
    const BAD_JS = "../outside.png";
    const BASE = "preview?workspaceDir=${encodedWsA}&versionId=";
    const IDS = { blind: "v7-blind-img", compare: "v7-compare-img" };
    function switchMode(m) {
      document.getElementById("preview-query").src = BASE + IDS[m];
    }
  </script>
</body>
</html>`;
  writeFileSync(join(wsA, ".workbench", "preview", "quick-v7-gallery.html"), quickHtml, "utf8");

  writeFileSync(
    join(wsA, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "quick-v7-gallery",
      approvedVersionId: "report-pdf-v1",
      versions: [
        {
          versionId: "compare-dir-v4",
          filePath: ".workbench/previews/compare_v4",
          label: "v4 对比图目录集",
          registeredAt: "2026-12-29T13:00:00.000Z",
          kind: "images",
        },
        {
          versionId: "v7-compare-img",
          filePath: ".workbench/previews/compare_v7/01_compare.png",
          label: "[v7对比] 灰红叠加",
          registeredAt: "2026-12-29T14:10:00.000Z",
          kind: "images",
          items: [{ path: ".workbench/previews/compare_v7/01_compare.png", label: "01_compare.png" }],
        },
        {
          versionId: "v7-blind-img",
          filePath: ".workbench/previews/compare_v7/02_blind.png",
          label: "[v7盲审] 纯成品谱",
          registeredAt: "2026-12-29T14:20:00.000Z",
          kind: "images",
        },
        {
          versionId: "notes-md-v1",
          filePath: ".workbench/preview/notes.md",
          label: "实验记录摘要",
          registeredAt: "2026-12-29T14:25:00.000Z",
          kind: "markdown",
        },
        {
          versionId: "metrics-csv-v1",
          filePath: ".workbench/preview/metrics.csv",
          label: "核心指标表",
          registeredAt: "2026-12-29T14:30:00.000Z",
          kind: "table",
        },
        {
          versionId: "report-pdf-v1",
          filePath: ".workbench/preview/report.pdf",
          label: "阶段验收报告 PDF",
          registeredAt: "2026-12-29T14:40:00.000Z",
          kind: "pdf",
        },
        {
          versionId: "quick-v7-gallery",
          filePath: ".workbench/preview/quick-v7-gallery.html",
          label: "[新版v7] 盲审纯成品交互画廊",
          registeredAt: "2026-12-29T14:50:00.000Z",
          kind: "web",
        },
        {
          versionId: "evil-traversal",
          filePath: "../outside-root.png",
          label: "越界图片",
          registeredAt: "2026-12-29T15:00:00.000Z",
          kind: "images",
        },
        {
          versionId: "evil-env",
          filePath: ".env",
          label: "敏感配置",
          registeredAt: "2026-12-29T15:01:00.000Z",
          kind: "markdown",
        },
      ],
    }, null, 2),
    "utf8",
  );

  // wsB newer pushed preview
  writeFileSync(join(wsB, ".workbench", "preview", "scheme-v2.png"), PNG_1X1_B);
  writeFileSync(
    join(wsB, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "scheme-v2",
      approvedVersionId: null,
      versions: [
        {
          versionId: "scheme-v2",
          filePath: ".workbench/preview/scheme-v2.png",
          label: "糖苷化反应机理路线图 v2",
          registeredAt: "2026-12-29T14:55:00.000Z",
          kind: "images",
        },
      ],
    }, null, 2),
    "utf8",
  );

  // Unmounted workspace preview (must never be reachable)
  writeFileSync(join(wsUnmounted, ".workbench", "preview", "secret.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(
    join(wsUnmounted, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "unmounted-1",
      versions: [{ versionId: "unmounted-1", filePath: ".workbench/preview/secret.png", label: "秘密图", registeredAt: "2026-12-29T15:10:00.000Z", kind: "images" }],
    }),
    "utf8",
  );

  return { root, exoHome, projectsDir, isolatedVaultDir, wsA, wsB, wsPlainSibling, wsUnmounted, hasSymlinkEscape };
}

test("单项目 workspaceDir 查询、目录图集展开、全类型兼容、鉴权及 E2EE 隧道白名单", async (t) => {
  const { exoHome, wsA, wsB, wsPlainSibling, wsUnmounted } = buildMultiWorkspaceFixture(t);
  const srv = createFakeServerPair({ workspaces: [wsA, wsB], exoHome });
  (t.after ? t.after.bind(t) : t.onTestFinished.bind(t))(() => srv.dispose());

  // 1. E2EE 隧道白名单必须放行 /api/exoskeleton/mobile/previews（含 query）
  assert.equal(isAllowedE2eeInnerPath("/api/exoskeleton/mobile/previews"), "/api/exoskeleton/mobile/previews");
  assert.equal(
    isAllowedE2eeInnerPath("/api/exoskeleton/mobile/previews?limit=24"),
    "/api/exoskeleton/mobile/previews?limit=24",
  );

  // 2. 未鉴权非本机访问拒绝；本机授权读取允许；已配对 Bearer 允许
  const denied = await srv.request({ url: "/api/exoskeleton/mobile/previews", auth: "", remoteAddress: "192.168.1.99" });
  assert.equal(denied.status, 403);
  const localOk = await srv.request({ url: "/api/exoskeleton/mobile/previews", auth: "", remoteAddress: "127.0.0.1" });
  assert.equal(localOk.status, 200);
  assert.equal(localOk.data.ok, true);

  // 3. 单项目精确归一化查询（GET query + POST body），按 registeredAt 倒序，严拒越界/未挂载工作区
  const slashVariantWsA = wsA.replace(/\\/g, "/");
  const singleGet = await srv.request({
    method: "GET",
    url: `/api/exoskeleton/mobile/previews?workspaceDir=${encodeURIComponent(slashVariantWsA)}`,
  });
  assert.equal(singleGet.status, 200);
  assert.equal(singleGet.data.ok, true);
  assert.equal(singleGet.data.items.length, 7, "仅返回合法 7 项，跳过越界/敏感条目");
  assert.deepEqual(
    singleGet.data.items.map((x) => x.versionId),
    [
      "quick-v7-gallery",
      "report-pdf-v1",
      "metrics-csv-v1",
      "notes-md-v1",
      "v7-blind-img",
      "v7-compare-img",
      "compare-dir-v4",
    ],
  );

  const gallery = singleGet.data.items[0];
  assert.equal(gallery.kind, "web");
  assert.equal(gallery.isCurrent, true);
  assert.equal(gallery.isApproved, false);
  assert.equal(gallery.isHtml, true);
  assert.equal(gallery.isImage, false);
  assert.equal(gallery.isPdf, false);
  assert.ok(gallery.primaryFileId.startsWith("pv-"));
  assert.equal(gallery.primaryMime, "text/html");

  const pdfItem = singleGet.data.items[1];
  assert.equal(pdfItem.kind, "pdf");
  assert.equal(pdfItem.isApproved, true);
  assert.equal(pdfItem.isPdf, true);
  assert.equal(pdfItem.primaryMime, "application/pdf");

  // 目录图集 compare-dir-v4 自动自然排序展开
  const dirGallery = singleGet.data.items.find((x) => x.versionId === "compare-dir-v4");
  assert.ok(dirGallery);
  assert.equal(dirGallery.kind, "images");
  assert.equal(dirGallery.isImage, true);
  assert.equal(dirGallery.files.length, 2);
  assert.deepEqual(dirGallery.files.map((f) => f.name), ["01_first.png", "02_second.png"]);
  assert.ok(dirGallery.files.every((f) => f.fileId.startsWith("pv-") && f.isImage === true && f.mime === "image/png"));

  // POST 方式查询同一项目与 limit
  const singlePost = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/previews",
    body: { workspaceDir: wsA, limit: 2 },
  });
  assert.equal(singlePost.status, 200);
  assert.equal(singlePost.data.items.length, 2);
  assert.equal(singlePost.data.items[0].versionId, "quick-v7-gallery");

  // 拒绝未挂载陌生工作区、无 versions.json 的同级普通目录及路径穿越
  const unmountedRes = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/previews",
    body: { workspaceDir: wsUnmounted },
  });
  assert.equal(unmountedRes.status, 403);
  const plainSiblingRes = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/previews",
    body: { workspaceDir: wsPlainSibling },
  });
  assert.equal(plainSiblingRes.status, 403);
  const traversalRes = await srv.request({
    method: "GET",
    url: `/api/exoskeleton/mobile/previews?workspaceDir=${encodeURIComponent(`${wsA}/../private-unmounted`)}`,
  });
  assert.equal(traversalRes.status, 403);
});

test("全局跨项目聚合查询按 registeredAt 倒序排列并正确返回 workspaceName", async (t) => {
  const { exoHome, wsA, wsB } = buildMultiWorkspaceFixture(t);
  const srv = createFakeServerPair({ workspaces: [wsA, wsB], exoHome });
  (t.after ? t.after.bind(t) : t.onTestFinished.bind(t))(() => srv.dispose());

  const res = await srv.request({ method: "GET", url: "/api/exoskeleton/mobile/previews" });
  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.equal(res.data.workspaceDir, "");
  assert.equal(res.data.items.length, 8);
  // wsB 的 scheme-v2 (14:55) 排在 wsA 的 quick-v7-gallery (14:50) 之前
  assert.equal(res.data.items[0].versionId, "scheme-v2");
  assert.equal(res.data.items[0].workspaceName, "chemsmith-lab");
  assert.equal(res.data.items[1].versionId, "quick-v7-gallery");
  assert.equal(res.data.items[1].workspaceName, "nmr-engine");
});

test("下载直通 /api/exoskeleton/mobile/files/download：HTML 相对图片与预览链接自动内联，严拒 ../outside.png 与软链，且支持原图/PDF 下载与跨实例隔离", async (t) => {
  const { exoHome, wsA, wsB, hasSymlinkEscape } = buildMultiWorkspaceFixture(t);
  const srv = createFakeServerPair({ workspaces: [wsA, wsB], exoHome });
  (t.after ? t.after.bind(t) : t.onTestFinished.bind(t))(() => srv.dispose());

  const listRes = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/previews",
    body: { workspaceDir: wsA },
  });
  assert.equal(listRes.status, 200);
  const htmlItem = listRes.data.items.find((x) => x.versionId === "quick-v7-gallery");
  const dirItem = listRes.data.items.find((x) => x.versionId === "compare-dir-v4");
  const pdfItem = listRes.data.items.find((x) => x.versionId === "report-pdf-v1");
  assert.ok(htmlItem && dirItem && pdfItem);

  // 1. 下载 HTML 预览（pv-...），验证相对图片、CSS、JS、preview?versionId= 全部安全内联，越界/软链全部拒绝
  const dlHtml = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/files/download",
    body: { fileId: htmlItem.primaryFileId },
  });
  assert.equal(dlHtml.status, 200);
  assert.equal(dlHtml.data.ok, true);
  assert.equal(dlHtml.data.fileId, htmlItem.primaryFileId);
  assert.equal(dlHtml.data.mime, "text/html");
  assert.equal(dlHtml.data.isHtml, true);
  const htmlBuf = Buffer.from(dlHtml.data.dataB64, "base64");
  assert.equal(htmlBuf.length, dlHtml.data.size);
  assert.equal(createHash("sha256").update(htmlBuf).digest("hex"), dlHtml.data.sha256);

  const outHtml = htmlBuf.toString("utf8");
  const b64A = PNG_1X1_A.toString("base64");
  const b64B = PNG_1X1_B.toString("base64");
  const b64Secret = SECRET_OUTSIDE_PNG.toString("base64");

  // 允许目录内的相对路径 PNG/SVG/CSS 与 preview?versionId= 必须内联成功
  assert.match(outHtml, new RegExp(`<img id="local" src="data:image/png;base64,${b64A.replace(/[+]/g, "\\+")}"`));
  assert.match(outHtml, new RegExp(`<img id="rel" src="data:image/png;base64,${b64A.replace(/[+]/g, "\\+")}"`));
  assert.match(outHtml, /<img id="sandbox" src="data:image\/svg\+xml;base64,/);
  assert.match(outHtml, new RegExp(`<img id="preview-query" src="data:image/png;base64,${b64B.replace(/[+]/g, "\\+")}"`));
  assert.ok(outHtml.includes(`<style>.hero { background: url("data:image/png;base64,${b64A}"); }</style>`), "本地 CSS 及其相对背景图应内联");
  assert.ok(outHtml.includes(`.bg { background-image: url("data:image/png;base64,${b64A}"); }`), "内联 style 中相对图片应内联");
  assert.ok(outHtml.includes(`const STATIC_IMG = "data:image/png;base64,${b64B}"`), "script 中允许目录相对图片字符串应内联");
  assert.ok(outHtml.includes(`"v7-compare-img":"data:image/png;base64,${b64A}"`), "动态切换预览 versionId 离线映射应注入");

  // 严拒 ../outside.png、../../outside.png、../../../outside-root.png 与符号链接
  assert.ok(outHtml.includes(`<img id="bad-1" src="../outside.png">`), "同工作区非预览目录 ../outside.png 必须拒绝内联");
  assert.ok(outHtml.includes(`<img id="bad-2" src="../../outside.png">`), "工作区根目录 ../../outside.png 必须拒绝内联");
  assert.ok(outHtml.includes(`<img id="bad-3" src="../../../outside-root.png">`), "越出工作区图片必须拒绝内联");
  assert.ok(outHtml.includes(`const BAD_JS = "../outside.png"`), "script 中越界路径必须拒绝内联");
  if (hasSymlinkEscape) {
    assert.ok(outHtml.includes(`<img id="bad-sym" src="./sym-escape.png">`), "符号链接图片必须拒绝内联");
  }
  assert.ok(!outHtml.includes(b64Secret), "输出 HTML 绝不可包含任何越界文件字节");

  // 2. 下载目录图集中的原图与 PDF
  const dlImg = await srv.request({
    method: "GET",
    url: `/api/exoskeleton/mobile/files/download?fileId=${encodeURIComponent(dirItem.files[1].fileId)}`,
  });
  assert.equal(dlImg.status, 200);
  assert.equal(dlImg.data.ok, true);
  assert.equal(dlImg.data.isImage, true);
  assert.ok(Buffer.from(dlImg.data.dataB64, "base64").equals(PNG_1X1_B));

  const dlPdf = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/files/download",
    body: { fileId: pdfItem.primaryFileId },
  });
  assert.equal(dlPdf.status, 200);
  assert.equal(dlPdf.data.isPdf, true);
  assert.ok(Buffer.from(dlPdf.data.dataB64, "base64").toString("utf8").startsWith("%PDF-1.4"));

  // 3. 模拟重启后的冷启动实例能自动重建 pv-... 索引；且仅挂载隔离目录（非同级、无账本、无会话）的实例绝对无法下载 wsA
  const coldSame = createMobileFileShare({ getWorkspaceDirs: () => [wsA], homeDir: exoHome, exoHome });
  const coldHit = coldSame.readFileForMobile({ fileId: dirItem.files[0].fileId });
  assert.equal(coldHit.ok, true);
  assert.ok(Buffer.from(coldHit.dataB64, "base64").equals(PNG_1X1_A));

  const isolatedExo = mkdtempSync(join(tmpdir(), "exo-isolated-share-"));
  cleanupOnFinish(t, isolatedExo);
  const isolatedWs = join(isolatedExo, "other-parent", "solo-proj");
  mkdirSync(isolatedWs, { recursive: true });
  const isolatedOther = createMobileFileShare({ getWorkspaceDirs: () => [isolatedWs], homeDir: isolatedExo, exoHome: isolatedExo });
  const crossMiss = isolatedOther.readFileForMobile({ fileId: dirItem.files[0].fileId });
  assert.equal(crossMiss.ok, false);
  assert.equal(crossMiss.status, 404);

  // 4. 单图上限与总包体上限严格生效，不超限崩溃
  const capped = inlineHtmlPreviewAssets(`<img src="./local-badge.png"><img src="../previews/compare_v7/02_blind.png">`, {
    htmlRealPath: join(wsA, ".workbench", "preview", "quick-v7-gallery.html"),
    workspaceDir: wsA,
    maxImageBytes: 10, // 小于 PNG_1X1 大小，全部跳过
    maxTotalBytes: 256,
  });
  assert.equal(capped.inlinedCount, 0);
  assert.ok(capped.html.includes(`./local-badge.png`));
});

test("forwardDaemonEventToStream 推送 preview.updated：支持 preview.registered / preview.switched，严守授权工作区、已配对在线过滤与防风暴合并", async () => {
  const allowedWs = "C:\\repo\\nmr-engine";
  const pushed = [];
  const fakeStream = {
    getStatus: () => ({
      ok: true,
      connectedCount: 2,
      devices: [
        { deviceId: "phone-paired-online", connected: true, paired: true },
        { deviceId: "phone-unpaired-online", connected: true, paired: false },
        { deviceId: "phone-paired-offline", connected: false, paired: true },
      ],
    }),
    isPairedDevice: (id) => id === "phone-paired-online",
    pushDecisionSync: (target, payload) => pushed.push({ target, payload }),
  };

  const handlers = createE2eeStreamHandlers({
    getActiveWorkspaceDir: () => allowedWs,
    buildWorkspacesPayload: () => ({
      activeWorkspaceDir: allowedWs,
      workspaces: [{ workspaceDir: allowedWs, name: "nmr-engine" }],
    }),
    realtimeCoalesceMs: 70,
  });

  try {
    // 未授权路径、路径穿越、虚拟群 ID 均拦截
    for (const badWs of ["C:\\secret\\vault", "C:\\repo\\nmr-engine\\..\\secret", "@all", "group-abcd1234"]) {
      handlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
        workspaceDir: badWs,
        versionId: "bad-v1",
        label: "不应推送",
        kind: "web",
      });
    }
    assert.equal(pushed.length, 0);

    // 1. 首条 preview.registered 立即推送（0ms），仅推给已配对在线设备，精简无敏感字段
    handlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
      workspaceDir: allowedWs,
      versionId: "01_compare-v7",
      label: "[v7对比] 3-P-20",
      kind: "images",
      at: "2026-12-29T14:54:11.000Z",
      secretToken: "MUST_NOT_LEAK",
    });
    assert.equal(pushed.length, 1);
    assert.equal(pushed[0].target, "phone-paired-online");
    assert.deepEqual(pushed[0].payload, {
      action: "preview.updated",
      eventName: "preview.updated",
      workspaceDir: allowedWs,
      versionId: "01_compare-v7",
      label: "[v7对比] 3-P-20",
      kind: "images",
      at: "2026-12-29T14:54:11.000Z",
    });
    assert.equal(pushed[0].payload.questionId, undefined);
    assert.ok(!JSON.stringify(pushed[0].payload).includes("MUST_NOT_LEAK"));

    // 2. 窗口内连续注册/切换风暴 -> 合并为 1 条尾推，保留最新 versionId/label/kind
    handlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
      workspaceDir: allowedWs,
      versionId: "02_compare-v7",
      label: "[v7对比] 3-P-35",
      kind: "images",
      at: "2026-12-29T14:54:12.000Z",
    });
    handlers.forwardDaemonEventToStream(fakeStream, "preview.switched", {
      workspaceDir: allowedWs,
      versionId: "quick-v7-ab2df768-dceda9d7",
      label: "[新版v7] 盲审纯成品画廊",
      kind: "web",
      at: "2026-12-29T14:54:13.000Z",
    });
    assert.equal(pushed.length, 1, "去抖窗口内不重复刷屏");

    await sleep(120);
    assert.equal(pushed.length, 2, "去抖窗口结束尾推 1 条最新状态");
    assert.equal(pushed[1].target, "phone-paired-online");
    assert.deepEqual(pushed[1].payload, {
      action: "preview.updated",
      eventName: "preview.updated",
      workspaceDir: allowedWs,
      versionId: "quick-v7-ab2df768-dceda9d7",
      label: "[新版v7] 盲审纯成品画廊",
      kind: "web",
      at: "2026-12-29T14:54:13.000Z",
    });
  } finally {
    handlers.dispose();
  }
});

test("真实 nmr-engine 工作区只读核验（若存在）：仅挂载同级 dsh-workbench-v2 也能自动发现 nmr-engine 并无裂图内联 quick-v7 画廊", () => {
  const realNmrWs = "C:\\Users\\hp\\.gemini\\antigravity\\scratch\\nmr-engine";
  const realMainWs = "C:\\Users\\hp\\.gemini\\antigravity\\scratch\\dsh-workbench-v2";
  if (!existsSync(join(realNmrWs, ".workbench", "preview", "versions.json")) || !existsSync(realMainWs)) return;

  // 模拟正式活体仅挂载 dsh-workbench-v2（未手工把 nmr-engine 加入 spaces）
  const isolatedExo = mkdtempSync(join(tmpdir(), "exo-real-sibling-check-"));
  try {
    const share = createMobileFileShare({ getWorkspaceDirs: () => [realMainWs], exoHome: isolatedExo, homeDir: isolatedExo });
    const globalListed = share.listPushedPreviews({});
    assert.equal(globalListed.ok, true);
    assert.ok(
      globalListed.items.some((x) => x.versionId === "quick-v7-ab2df768-dceda9d7"),
      "未手工挂载 nmr-engine 时，无参全局聚合应通过同级发现兜底找到 quick-v7",
    );

    const listed = share.listPushedPreviews({ workspaceDir: realNmrWs });
    assert.equal(listed.ok, true, "传 workspaceDir=nmr-engine 应返回 ok=true 而非 403");
    const v7 = listed.items.find((x) => x.versionId === "quick-v7-ab2df768-dceda9d7");
    if (!v7) return;
    assert.equal(v7.isHtml, true);
    assert.ok(v7.primaryFileId.startsWith("pv-"));

    const dl = share.readFileForMobile({ fileId: v7.primaryFileId });
    assert.equal(dl.ok, true);
    assert.equal(dl.isHtml, true);
    assert.ok(dl.size <= 12 * 1024 * 1024);
    const html = Buffer.from(dl.dataB64, "base64").toString("utf8");
    assert.ok(html.includes("data:image/png;base64,"), "quick-v7 画廊主图应被安全内联为 data URI");
    for (const vid of [
      "01_3-p-20_v7_compare-my8tu3fz-8137b3",
      "02_3-p-35_v7_compare-my8tu3kb-3c11db",
      "03_3-p-20_v7_blind-my8tu3oi-6b5aef",
      "04_3-p-35_v7_blind-my8tu3t5-d5e6be",
    ]) {
      assert.ok(html.includes(`"${vid}":"data:image/png;base64,`), `quick-v7 动态切换离线映射应包含 ${vid}`);
    }
  } finally {
    rmSync(isolatedExo, { recursive: true, force: true });
  }
});

test("统一四源发现：未手工挂载但已通过预览注册账本、已知 AI 会话或同级目录拥有 versions.json 的项目均可发现、按 workspaceDir 查询、直通下载 pv-... 与实时推送", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "exo-preview-sources-"));
  cleanupOnFinish(t, root);

  const exoHome = join(root, "exo-home");
  const scratchParent = join(root, "scratch");
  const mountedMain = join(scratchParent, "dsh-workbench-v2");
  const siblingWithPreview = join(scratchParent, "nmr-engine");
  const siblingPlain = join(scratchParent, "ordinary-folder");
  const ledgerProject = join(root, "external-ledger", "spectra-lab");
  const sessionProject = join(root, "external-session", "catalyst-run");
  const sessionNoManifest = join(root, "external-session", "plain-chat-only");
  const strangerWithManifest = join(root, "stranger-zone", "untrusted-proj");

  for (const d of [
    exoHome,
    join(exoHome, "cache"),
    mountedMain,
    join(siblingWithPreview, ".workbench", "preview"),
    join(siblingWithPreview, ".workbench", "previews", "v7"),
    siblingPlain,
    join(ledgerProject, ".workbench", "preview"),
    join(sessionProject, ".workbench", "preview"),
    sessionNoManifest,
    join(strangerWithManifest, ".workbench", "preview"),
  ]) {
    mkdirSync(d, { recursive: true });
  }

  // 1. 同级未挂载项目（模拟 scratch/nmr-engine 与已挂载的 scratch/dsh-workbench-v2 同级）
  writeFileSync(join(siblingWithPreview, "outside.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(join(siblingWithPreview, "code-secret.txt"), "NON_PREVIEW_CODE_SECRET");
  writeFileSync(join(siblingWithPreview, ".workbench", "previews", "v7", "01.png"), PNG_1X1_A);
  writeFileSync(
    join(siblingWithPreview, ".workbench", "preview", "quick-v7.html"),
    `<!DOCTYPE html><html><body><img src="../previews/v7/01.png"><img src="../../outside.png"></body></html>`,
    "utf8",
  );
  writeFileSync(
    join(siblingWithPreview, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "sib-v7",
      approvedVersionId: null,
      versions: [
        {
          versionId: "sib-v7",
          filePath: ".workbench/preview/quick-v7.html",
          label: "同级项目 v7 盲审画廊",
          registeredAt: "2026-12-29T15:05:00.000Z",
          kind: "web",
        },
      ],
    }),
    "utf8",
  );

  // 2. 通过 executeEnhancedWbPlan(preview register) 登记到 preview-workspaces.json 的独立项目
  writeFileSync(join(ledgerProject, ".workbench", "preview", "chart.png"), PNG_1X1_B);
  writeFileSync(join(ledgerProject, "outside.png"), SECRET_OUTSIDE_PNG);
  const fakeKernel = {
    async handleTool(_name, args) {
      if (args.action === "preview" && args.op === "register") {
        writeFileSync(
          join(ledgerProject, ".workbench", "preview", "versions.json"),
          JSON.stringify({
            currentVersionId: args.versionId,
            approvedVersionId: null,
            versions: [
              {
                versionId: args.versionId,
                filePath: args.filePath,
                label: args.label,
                registeredAt: "2026-12-29T15:08:00.000Z",
                kind: args.kind || "web",
              },
            ],
          }),
          "utf8",
        );
        return { ok: true, versionId: args.versionId, currentVersionId: args.versionId, totalVersions: 1 };
      }
      return { ok: true, currentVersionId: args.versionId, totalVersions: 1 };
    },
  };
  const regOut = await executeEnhancedWbPlan({
    kernel: fakeKernel,
    workspaceDir: ledgerProject,
    exoHome,
    args: {
      action: "preview",
      op: "register",
      versionId: "ledger-gallery-v1",
      label: "账本登记光谱画廊",
      html: `<!DOCTYPE html><html><body><img src="./chart.png"><img src="../outside.png"></body></html>`,
    },
  });
  assert.equal(regOut.ok, true);
  assert.ok(existsSync(getPreviewWorkspacesLedgerPath({ exoHome })), "preview register 应自动写入 preview-workspaces.json");

  // 3. 已知 AI 会话缓存中的项目（一个有 versions.json，一个没有）
  writeFileSync(join(sessionProject, ".workbench", "preview", "plot.png"), PNG_1X1_A);
  writeFileSync(
    join(sessionProject, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "sess-plot-1",
      versions: [
        {
          versionId: "sess-plot-1",
          filePath: ".workbench/preview/plot.png",
          label: "活跃会话催化筛选图",
          registeredAt: "2026-12-29T15:03:00.000Z",
          kind: "images",
        },
      ],
    }),
    "utf8",
  );
  writeFileSync(
    join(exoHome, "cache", "antigravity-titles.json"),
    JSON.stringify({
      schemaVersion: 1,
      entries: [
        { id: "ag-s1", title: "催化优化", workspaceDir: sessionProject, updatedAt: "2026-12-29T15:02:00.000Z" },
        { id: "ag-s2", title: "纯聊天无预览", workspaceDir: sessionNoManifest, updatedAt: "2026-12-29T15:02:00.000Z" },
      ],
    }),
    "utf8",
  );

  // 4. 陌生目录即使有 versions.json 也绝不被放行
  writeFileSync(join(strangerWithManifest, ".workbench", "preview", "leak.png"), SECRET_OUTSIDE_PNG);
  writeFileSync(
    join(strangerWithManifest, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "stranger-1",
      versions: [{ versionId: "stranger-1", filePath: ".workbench/preview/leak.png", label: "陌生图", registeredAt: "2026-12-29T15:09:00.000Z", kind: "images" }],
    }),
    "utf8",
  );

  // 服务端仅显式挂载 mountedMain（模拟机主未把 nmr-engine 等加入 spaces）
  const srv = createFakeServerPair({ workspaces: [mountedMain], exoHome });
  (t.after ? t.after.bind(t) : t.onTestFinished.bind(t))(() => srv.dispose());

  // A. 无参全局聚合列表应自动发现 ledgerProject + siblingWithPreview + sessionProject，绝不含 strangerWithManifest
  const globalRes = await srv.request({ method: "GET", url: "/api/exoskeleton/mobile/previews" });
  assert.equal(globalRes.status, 200);
  assert.equal(globalRes.data.ok, true);
  assert.deepEqual(
    globalRes.data.items.map((x) => x.versionId),
    ["ledger-gallery-v1", "sib-v7", "sess-plot-1"],
  );

  // B. 按 workspaceDir 精确查询这 3 个未挂载项目全部 200，且拿到的 pv-... 全部可直通 /files/download
  for (const [ws, expectedVid] of [
    [siblingWithPreview, "sib-v7"],
    [ledgerProject, "ledger-gallery-v1"],
    [sessionProject, "sess-plot-1"],
  ]) {
    const one = await srv.request({
      method: "POST",
      url: "/api/exoskeleton/mobile/previews",
      body: { workspaceDir: ws },
    });
    assert.equal(one.status, 200, `${ws} 应允许查询预览`);
    assert.equal(one.data.items.length, 1);
    assert.equal(one.data.items[0].versionId, expectedVid);

    const dl = await srv.request({
      method: "POST",
      url: "/api/exoskeleton/mobile/files/download",
      body: { fileId: one.data.items[0].primaryFileId },
    });
    assert.equal(dl.status, 200, `${ws} 的 pv-... 应与列表共享同一授权集合并下载成功`);
    assert.equal(dl.data.ok, true);
    if (one.data.items[0].isHtml) {
      const html = Buffer.from(dl.data.dataB64, "base64").toString("utf8");
      assert.ok(html.includes("data:image/png;base64,"), `${ws} HTML 合法相对图片应内联`);
      assert.ok(!html.includes(SECRET_OUTSIDE_PNG.toString("base64")), `${ws} HTML 严拒 ../outside.png`);
    }
  }

  // C. 严格安全红线：无 versions.json 的同级/会话目录、非同级陌生目录、系统根目录、普通非预览代码文件一律 403
  for (const badWs of [siblingPlain, sessionNoManifest, strangerWithManifest, root, "C:\\"]) {
    const blocked = await srv.request({
      method: "POST",
      url: "/api/exoskeleton/mobile/previews",
      body: { workspaceDir: badWs },
    });
    assert.equal(blocked.status, 403, `未授权目录 ${badWs} 必须返回 403`);
  }
  const plainFileBlocked = await srv.request({
    method: "POST",
    url: "/api/exoskeleton/mobile/files/download",
    body: { filePath: join(siblingWithPreview, "code-secret.txt") },
  });
  assert.equal(plainFileBlocked.status, 403, "自动发现的预览工作区绝不可扩大普通 filePath 下载权限");

  // D. 实时推送 preview.updated 同步校验：允许账本/同级/会话带 versions.json 的项目，拒绝陌生与无清单目录
  const pushed = [];
  const fakeStream = {
    getStatus: () => ({ ok: true, connectedCount: 1, devices: [{ deviceId: "phone-1", connected: true, paired: true }] }),
    isPairedDevice: (id) => id === "phone-1",
    pushDecisionSync: (target, payload) => pushed.push({ target, payload }),
  };
  const streamHandlers = createE2eeStreamHandlers({
    exoHome,
    getActiveWorkspaceDir: () => mountedMain,
    buildWorkspacesPayload: () => ({ activeWorkspaceDir: mountedMain, workspaces: [{ workspaceDir: mountedMain, name: "主工作台" }] }),
    realtimeCoalesceMs: 0,
  });
  try {
    streamHandlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
      workspaceDir: siblingWithPreview,
      versionId: "sib-v7",
      label: "同级项目 v7 盲审画廊",
      kind: "web",
    });
    streamHandlers.forwardDaemonEventToStream(fakeStream, "preview.switched", {
      workspaceDir: ledgerProject,
      versionId: "ledger-gallery-v1",
      label: "账本登记光谱画廊",
      kind: "web",
    });
    streamHandlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
      workspaceDir: strangerWithManifest,
      versionId: "stranger-1",
      label: "陌生图",
      kind: "images",
    });
    streamHandlers.forwardDaemonEventToStream(fakeStream, "preview.registered", {
      workspaceDir: sessionNoManifest,
      versionId: "no-manifest",
      label: "无清单",
      kind: "web",
    });
    assert.equal(pushed.length, 2, "仅同级/账本合法预览项目应放行实时推送");
    assert.deepEqual(pushed.map((p) => p.payload.versionId), ["sib-v7", "ledger-gallery-v1"]);
  } finally {
    streamHandlers.dispose();
  }

  // E. 验证 registerSessionPreviewWorkspaces 进程内共享通道（即使没有写入磁盘 titles 缓存）
  const liveSessionProj = join(root, "live-session-only", "codex-task");
  mkdirSync(join(liveSessionProj, ".workbench", "preview"), { recursive: true });
  writeFileSync(join(liveSessionProj, ".workbench", "preview", "out.png"), PNG_1X1_B);
  writeFileSync(
    join(liveSessionProj, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "codex-out-1",
      versions: [{ versionId: "codex-out-1", filePath: ".workbench/preview/out.png", label: "Codex 输出图", registeredAt: "2026-12-29T15:09:30.000Z", kind: "images" }],
    }),
    "utf8",
  );
  // 登记前被拒绝
  assert.equal((await srv.request({ method: "POST", url: "/api/exoskeleton/mobile/previews", body: { workspaceDir: liveSessionProj } })).status, 403);
  // 登记后列表与下载同步放行
  registerSessionPreviewWorkspaces([liveSessionProj], { exoHome });
  const liveList = await srv.request({ method: "POST", url: "/api/exoskeleton/mobile/previews", body: { workspaceDir: liveSessionProj } });
  assert.equal(liveList.status, 200);
  const liveDl = await srv.request({ method: "POST", url: "/api/exoskeleton/mobile/files/download", body: { fileId: liveList.data.items[0].primaryFileId } });
  assert.equal(liveDl.status, 200);
  assert.ok(Buffer.from(liveDl.data.dataB64, "base64").equals(PNG_1X1_B));
  // 顺手测试直接调用 recordPreviewWorkspace 去重与上限边界不报错
  assert.equal(recordPreviewWorkspace(liveSessionProj, { exoHome }).ok, true);
});

test("Windows 重定向 Shell Folder 通用解析、安全过滤与深层子目录最新 PDF/文档发现", (t) => {
  const root = mkdtempSync(join(tmpdir(), "exo-win-shell-roots-"));
  cleanupOnFinish(t, root);

  const fakeHome = join(root, "fake-home");
  const movedBase = join(root, "moved-drive", "Users", "demo");
  const movedDesktop = join(movedBase, "Desktop");
  const movedDocs = join(movedBase, "Documents");
  const movedDownloads = join(root, "moved-drive", "Downloads");
  const fakeAppData = join(fakeHome, "AppData", "Roaming");
  const fakeSsh = join(fakeHome, ".ssh");
  for (const d of [fakeHome, movedDesktop, movedDocs, movedDownloads, fakeAppData, fakeSsh]) {
    mkdirSync(d, { recursive: true });
  }

  // 1. 解析 Windows User Shell Folders 注册表输出（含环境变量展开、GUID 与中文路径）
  const regText = [
    "",
    "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders",
    `    Desktop    REG_EXPAND_SZ    ${movedDesktop}`,
    `    {754AC886-DF64-4CBA-86B5-F7FBF4FBCEF5}    REG_EXPAND_SZ    ${movedDesktop}`,
    `    Personal    REG_EXPAND_SZ    %CUSTOM_DOCS_ROOT%\\Documents`,
    `    {374DE290-123F-4565-9164-39C4925E467B}    REG_EXPAND_SZ    ${movedDownloads}`,
    `    {F42EE2D3-909F-4907-8871-4C22FC0BF756}    REG_EXPAND_SZ    ${movedDocs}`,
    "    AppData    REG_EXPAND_SZ    %USERPROFILE%\\AppData\\Roaming",
    "",
  ].join("\r\n");

  const parsed = parseWindowsUserShellFolders(regText, { CUSTOM_DOCS_ROOT: movedBase, USERPROFILE: fakeHome });
  assert.deepEqual(parsed.desktop, [movedDesktop]);
  assert.deepEqual(parsed.downloads, [movedDownloads]);
  assert.deepEqual(parsed.documents, [movedDocs]);

  // 2. resolveApprovedRoots 纳入合法重定向目录，严格拦截系统根、敏感目录、homeDir 自身与不存在路径
  const roots = resolveApprovedRoots({
    homeDir: fakeHome,
    platform: "win32",
    readWindowsShellFolders: () => ({
      desktop: [movedDesktop, "C:\\Windows", "C:\\", fakeHome, fakeAppData, fakeSsh, join(root, "does-not-exist")],
      downloads: [movedDownloads, "C:\\Program Files"],
      documents: [movedDocs, tmpdir()],
    }),
  });
  const rootDirs = roots.map((r) => r.dir.toLowerCase());
  assert.ok(rootDirs.includes(movedDesktop.toLowerCase()), "合法重定向桌面应纳入标准个人根");
  assert.ok(rootDirs.includes(movedDownloads.toLowerCase()), "合法重定向下载应纳入标准个人根");
  assert.ok(rootDirs.includes(movedDocs.toLowerCase()), "合法重定向文档应纳入标准个人根");
  assert.equal(rootDirs.includes(fakeAppData.toLowerCase()), false, "严拒 AppData 敏感目录");
  assert.equal(rootDirs.includes(fakeSsh.toLowerCase()), false, "严拒 .ssh 敏感目录");
  assert.equal(rootDirs.includes(tmpdir().toLowerCase()), false, "严拒 OS tmpdir 根目录");
  assert.equal(rootDirs.some((d) => d.includes("\\windows") || d.includes("program files")), false, "严拒系统目录");
  assert.equal(rootDirs.includes(fakeHome.toLowerCase()), false, "绝不可把整个 homeDir 误纳入桌面根");

  // 3. 构造深层目录（顶层目录 presentation 的 mtime 很旧，其他目录与根目录充满旧文件，
  //    但 presentation/工作组会/2026.12.30-筛选方案 下有最新 PDF），验证分层 BFS 稳稳找到并排最前
  const oldTime = new Date("2025-01-10T00:00:00.000Z");
  const midTime = new Date("2026-06-01T00:00:00.000Z");
  const latestTime = new Date("2026-12-30T08:55:00.000Z");

  // 根目录放 30 个旧文档
  for (let i = 0; i < 30; i += 1) {
    const p = join(movedDesktop, `old-root-${String(i).padStart(2, "0")}.pdf`);
    writeFileSync(p, Buffer.from("%PDF-1.4\n%old\n"));
    utimesSync(p, oldTime, oldTime);
  }
  // 多个陈年大目录（每个 20 个旧 PDF，mtime 比 presentation 稍新以模拟 Windows 目录 mtime 不冒泡）
  for (let d = 0; d < 8; d += 1) {
    const archiveDir = join(movedDesktop, `archive-${d}`);
    mkdirSync(archiveDir, { recursive: true });
    for (let f = 0; f < 20; f += 1) {
      const p = join(archiveDir, `paper-${f}.pdf`);
      writeFileSync(p, Buffer.from("%PDF-1.4\n%archive\n"));
      utimesSync(p, midTime, midTime);
    }
    utimesSync(archiveDir, midTime, midTime);
  }

  // 目标深层目录：Desktop/presentation/工作组会/2026.12.30-筛选方案/实验记录本抄录手册.pdf（depth=3）
  const presDir = join(movedDesktop, "presentation");
  const meetingDir = join(presDir, "工作组会");
  const batchDir = join(meetingDir, "2026.12.30-筛选方案");
  mkdirSync(batchDir, { recursive: true });
  const targetPdf = join(batchDir, "LWQ-demo_实验记录本抄录手册.pdf");
  const pdfBytes = Buffer.from("%PDF-1.4\n%latest-lab-notebook\n");
  writeFileSync(targetPdf, pdfBytes);
  utimesSync(targetPdf, latestTime, latestTime);
  utimesSync(batchDir, latestTime, latestTime);
  utimesSync(meetingDir, latestTime, latestTime);
  // 故意把顶层 presentation 目录的 mtime 调旧，模拟 Windows 不向上传播 mtime
  utimesSync(presDir, oldTime, oldTime);

  const share = createMobileFileShare({
    homeDir: fakeHome,
    platform: "win32",
    readWindowsShellFolders: () => ({ desktop: [movedDesktop], downloads: [movedDownloads], documents: [movedDocs] }),
  });

  const recent = share.listRecentFiles({ kind: "pdf", limit: 10 });
  assert.equal(recent.ok, true);
  assert.ok(recent.files.length > 0);
  assert.equal(recent.files[0].name, "LWQ-demo_实验记录本抄录手册.pdf");
  assert.equal(recent.files[0].isPdf, true);
  assert.equal(recent.files[0].folderLabel, "桌面 / 2026.12.30-筛选方案");

  // 通过 fileId 直通下载也应放行并返回精确内容
  const downloaded = share.readFileForMobile({ fileId: recent.files[0].fileId });
  assert.equal(downloaded.ok, true);
  assert.equal(downloaded.mime, "application/pdf");
  assert.equal(Buffer.from(downloaded.dataB64, "base64").equals(pdfBytes), true);
});

test("listPushedPreviews 全机跨项目聚合（workspaceDir=''）：最新项目预览稳排最前，同时间戳优先 isCurrent，且兼容无 registeredAt 回退", (t) => {
  const root = mkdtempSync(join(tmpdir(), "exo-global-preview-sort-"));
  cleanupOnFinish(t, root);

  const exoHome = join(root, "exo");
  const wsOld = join(root, "projects", "legacy-workbench");
  const wsNew = join(root, "projects", "nmr-engine");
  const wsTie = join(root, "projects", "tie-project");
  for (const ws of [wsOld, wsNew, wsTie]) {
    mkdirSync(join(ws, ".workbench", "preview"), { recursive: true });
  }
  mkdirSync(exoHome, { recursive: true });

  // wsOld 有多条历史记录（测试高 _order 不干扰跨项目时间排序）
  const oldVersions = [];
  for (let i = 0; i < 6; i += 1) {
    const fn = `old-${i}.png`;
    writeFileSync(join(wsOld, ".workbench", "preview", fn), PNG_1X1_A);
    oldVersions.push({
      versionId: `old-v${i}`,
      filePath: `.workbench/preview/${fn}`,
      label: `旧项目图 ${i}`,
      registeredAt: `2026-12-28T10:0${i}:00.000Z`,
      kind: "images",
    });
  }
  // 再加一条与 wsTie 相同时间戳但非 current 的版本
  writeFileSync(join(wsOld, ".workbench", "preview", "tie-noncurrent.png"), PNG_1X1_A);
  oldVersions.push({
    versionId: "old-tie-noncurrent",
    filePath: ".workbench/preview/tie-noncurrent.png",
    label: "同时间非当前版",
    registeredAt: "2026-12-30T04:00:00.000Z",
    kind: "images",
  });
  writeFileSync(
    join(wsOld, ".workbench", "preview", "versions.json"),
    JSON.stringify({ currentVersionId: "old-v5", versions: oldVersions }),
    "utf8",
  );

  // wsTie 同时间戳 04:00:00 但为 isCurrent: true
  writeFileSync(join(wsTie, ".workbench", "preview", "tie-current.png"), PNG_1X1_B);
  writeFileSync(
    join(wsTie, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "tie-current-v1",
      versions: [
        {
          versionId: "tie-current-v1",
          filePath: ".workbench/preview/tie-current.png",
          label: "同时间当前版",
          registeredAt: "2026-12-30T04:00:00.000Z",
          kind: "images",
        },
      ],
    }),
    "utf8",
  );

  // wsNew 最新登记项目（05:02:43）
  writeFileSync(join(wsNew, ".workbench", "preview", "overlay.png"), PNG_1X1_B);
  writeFileSync(
    join(wsNew, ".workbench", "preview", "versions.json"),
    JSON.stringify({
      currentVersionId: "r1-latest-overlay",
      versions: [
        {
          versionId: "r1-latest-overlay",
          filePath: ".workbench/preview/overlay.png",
          label: "今日最新叠谱图集",
          registeredAt: "2026-12-30T05:02:43.734Z",
          kind: "images",
        },
      ],
    }),
    "utf8",
  );

  const res = listPushedPreviews({
    workspaceDirs: [wsOld, wsTie, wsNew],
    workspaceDir: "",
    exoHome,
    limit: 24,
    includeLedger: false,
    includeSessionCache: false,
    includeSiblings: false,
  });
  assert.equal(res.ok, true);
  assert.equal(res.workspaceDir, "");
  assert.equal(res.items[0].versionId, "r1-latest-overlay");
  assert.equal(res.items[0].isCurrent, true);
  // 同时间戳 04:00:00：isCurrent=true 的 tie-current-v1 排在非 current 的 old-tie-noncurrent 前面
  assert.equal(res.items[1].versionId, "tie-current-v1");
  assert.equal(res.items[1].isCurrent, true);
  assert.equal(res.items[2].versionId, "old-tie-noncurrent");
  assert.equal(res.items[2].isCurrent, false);
});
