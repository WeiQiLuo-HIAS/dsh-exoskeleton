/**
 * Isolated security and functional tests for `daemon/mobile-session-media.mjs`
 * and `POST /api/exoskeleton/mobile/session-media`.
 * Uses ONLY synthetic temporary directories and synthetic media payloads.
 */
const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  createSessionMediaRegistry,
  enrichAssistantMessagesWithAttachments,
  extractAssistantFileAttachments,
  SESSION_MEDIA_MAX_BYTES,
} from "./mobile-session-media.mjs";
import { createAgVisibleSource } from "./ag-visible-source.mjs";
import { createE2eeStreamHandlers } from "./e2ee-stream-handlers.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { isAllowedE2eeInnerPath } from "./remote-tunnel.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const cleanup = (t, fn) => (t.after ? t.after(fn) : t.onTestFinished(fn));

const FAKE_PNG = Buffer.concat([
  Buffer.from("89504e470d0a1a0a", "hex"),
  Buffer.from("0000000d49484452", "hex"),
  Buffer.alloc(21, 0x11),
  Buffer.from("49454e44ae426082", "hex"),
]);
const FAKE_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9]);

test("session media registry reads allowlisted user_uploaded, mobile-attachments, and exo uploads and detects true image MIME", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-media-ok-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const sid = randomUUID();
  const hashDir = "a".repeat(64);
  const uploadedDir = join(geminiRoot, "antigravity", "brain", sid, ".user_uploaded");
  const mobileDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  const exoUpDir = join(exoHome, "uploads", "sub");
  for (const d of [uploadedDir, mobileDir, exoUpDir]) await mkdir(d, { recursive: true });

  // PNG bytes saved with .jpg extension (real Antigravity .user_uploaded quirk)
  const uploadedFile = join(uploadedDir, "media_12345.jpg");
  const mobileFile = join(mobileDir, "0-8956b84abbbde682.jpg");
  const upFile = join(exoUpDir, "note.txt");
  await writeFile(uploadedFile, FAKE_PNG);
  await writeFile(mobileFile, FAKE_JPEG);
  await writeFile(upFile, "hello exoskeleton", "utf8");

  const reg = createSessionMediaRegistry({ exoHome, geminiRoot });
  const t1 = reg.register({ sessionId: sid, localPath: uploadedFile, name: "media_12345.jpg", kind: "image" });
  const t2 = reg.register({ sessionId: sid, localPath: mobileFile, name: "Screenshot_20261226_043111.jpg", kind: "image", sizeBytes: FAKE_JPEG.length });
  const t3 = reg.register({ sessionId: sid, localPath: upFile, name: "note.txt", kind: "file" });

  assert.match(t1.mediaToken, /^sm_[0-9a-f]{32}$/);
  assert.equal(Object.hasOwn(t1, "localPath"), false);
  // Deterministic within same process for client-side caching
  assert.equal(reg.register({ sessionId: sid, localPath: uploadedFile, name: "media_12345.jpg", kind: "image" }).mediaToken, t1.mediaToken);

  const r1 = await reg.read({ mediaToken: t1.mediaToken });
  assert.equal(r1.ok, true);
  assert.equal(r1.name, "media_12345.jpg");
  assert.equal(r1.kind, "image");
  assert.equal(r1.mimeType, "image/png");
  assert.equal(r1.sizeBytes, FAKE_PNG.length);
  assert.equal(Buffer.from(r1.dataB64, "base64").equals(FAKE_PNG), true);

  const r2 = await reg.read({ mediaToken: t2.mediaToken });
  assert.equal(r2.ok, true);
  assert.equal(r2.name, "Screenshot_20261226_043111.jpg");
  assert.equal(r2.mimeType, "image/jpeg");
  assert.equal(Buffer.from(r2.dataB64, "base64").equals(FAKE_JPEG), true);

  const r3 = await reg.read({ mediaToken: t3.mediaToken, maxBytes: 1024 });
  assert.equal(r3.ok, true);
  assert.equal(r3.kind, "file");
  assert.equal(r3.mimeType, "text/plain");
  assert.equal(Buffer.from(r3.dataB64, "base64").toString("utf8"), "hello exoskeleton");
});

test("session media registry rejects out-of-root paths, traversal, symlinks/junctions, hard links, internal files, cross-session reads, and oversized files", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-media-sec-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const sid = randomUUID();
  const otherSid = randomUUID();
  const hashDir = "d".repeat(64);
  const uploadedDir = join(geminiRoot, "antigravity", "brain", sid, ".user_uploaded");
  const otherUploadedDir = join(geminiRoot, "antigravity", "brain", otherSid, ".user_uploaded");
  const mobileDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  const outsideDir = join(base, "outside");
  for (const d of [uploadedDir, otherUploadedDir, mobileDir, outsideDir]) await mkdir(d, { recursive: true });

  const outsideSecret = join(outsideDir, "secret.jpg");
  await writeFile(outsideSecret, FAKE_JPEG);

  const otherSessionPic = join(otherUploadedDir, "other.jpg");
  await writeFile(otherSessionPic, FAKE_JPEG);

  const internalOwner = join(mobileDir, "owner");
  const internalManifest = join(mobileDir, "sent.json");
  await writeFile(internalOwner, "owner-hash", "utf8");
  await writeFile(internalManifest, "{}", "utf8");

  // Hard link inside allowed directory
  const hardLinkedPic = join(mobileDir, "0-1111111111111111.jpg");
  await link(outsideSecret, hardLinkedPic);

  // Oversized file (> 25 MiB)
  const bigFile = join(mobileDir, "0-2222222222222222.jpg");
  await writeFile(bigFile, Buffer.alloc(SESSION_MEDIA_MAX_BYTES + 16, 0xaa));

  // Junction / symlink directory inside uploads
  const uploadsRoot = join(exoHome, "uploads");
  await mkdir(uploadsRoot, { recursive: true });
  const linkedDir = join(uploadsRoot, "linked");
  await symlink(outsideDir, linkedDir, process.platform === "win32" ? "junction" : "dir");

  const reg = createSessionMediaRegistry({ exoHome, geminiRoot });

  // 1. Outside allowlist path
  const tOut = reg.register({ sessionId: sid, localPath: outsideSecret, name: "secret.jpg", kind: "image" });
  const rOut = await reg.read({ mediaToken: tOut.mediaToken });
  assert.equal(rOut.ok, false);
  assert.equal(rOut.status, 403);

  // 2. Cross-session .user_uploaded read
  const tCross = reg.register({ sessionId: sid, localPath: otherSessionPic, name: "other.jpg", kind: "image" });
  const rCross = await reg.read({ mediaToken: tCross.mediaToken });
  assert.equal(rCross.ok, false);
  assert.equal(rCross.status, 403);

  // 3. Internal metadata files (owner / sent.json)
  for (const internalFile of [internalOwner, internalManifest]) {
    const tInt = reg.register({ sessionId: sid, localPath: internalFile, name: "meta", kind: "file" });
    const rInt = await reg.read({ mediaToken: tInt.mediaToken });
    assert.equal(rInt.ok, false);
    assert.equal(rInt.status, 403);
  }

  // 4. Hard link (nlink > 1)
  const tHard = reg.register({ sessionId: sid, localPath: hardLinkedPic, name: "hard.jpg", kind: "image" });
  const rHard = await reg.read({ mediaToken: tHard.mediaToken });
  assert.equal(rHard.ok, false);
  assert.equal(rHard.status, 403);

  // 5. Symlink/junction directory pointing outside
  const tSym = reg.register({ sessionId: sid, localPath: join(linkedDir, "secret.jpg"), name: "secret.jpg", kind: "image" });
  const rSym = await reg.read({ mediaToken: tSym.mediaToken });
  assert.equal(rSym.ok, false);
  assert.equal(rSym.status, 403);

  // 6. Raw path traversal string rejected at registration; collapsed out-of-root path (both existing & nonexistent) rejected with 403 without oracle leak
  assert.equal(reg.register({ sessionId: sid, localPath: `${mobileDir}/../../secret.jpg`, name: "x.jpg" }), null);
  for (const collapsed of [
    join(mobileDir, "..", "..", "nonexistent.jpg"),
    join(mobileDir, "..", "..", "..", "..", "outside", "secret.jpg"),
  ]) {
    const tok = reg.register({ sessionId: sid, localPath: collapsed, name: "x.jpg" });
    if (tok) {
      assert.equal((await reg.read({ mediaToken: tok.mediaToken })).status, 403);
    }
  }

  // 7. Oversized file & invalid maxBytes
  const tBig = reg.register({ sessionId: sid, localPath: bigFile, name: "big.jpg", kind: "image" });
  const rBig = await reg.read({ mediaToken: tBig.mediaToken });
  assert.equal(rBig.ok, false);
  assert.equal(rBig.status, 413);
  assert.equal(rBig.reason, "media_too_large");

  const rBadMax = await reg.read({ mediaToken: tBig.mediaToken, maxBytes: SESSION_MEDIA_MAX_BYTES + 1 });
  assert.equal(rBadMax.ok, false);
  assert.equal(rBadMax.status, 400);

  // 8. Unknown or malformed mediaToken
  assert.equal((await reg.read({ mediaToken: "sm_" + "0".repeat(32) })).status, 404);
  assert.equal((await reg.read({ mediaToken: "../etc/passwd" })).status, 400);
});

test("POST /api/exoskeleton/mobile/session-media requires pairedPhone, blocks extra path fields, is E2EE-allowlisted, and returns Base64 image", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-media-route-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const hashDir = "e".repeat(64);
  const mobileDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(mobileDir, { recursive: true });
  const picPath = join(mobileDir, "0-abcdef0123456789.jpg");
  await writeFile(picPath, FAKE_JPEG);

  const sessionMedia = createSessionMediaRegistry({ exoHome });
  const tokenObj = sessionMedia.register({
    sessionId: randomUUID(),
    localPath: picPath,
    name: "Screenshot_20261226_042544.jpg",
    kind: "image",
    sizeBytes: FAKE_JPEG.length,
  });

  // Verify E2EE remote-tunnel allowlist includes this endpoint
  assert.equal(isAllowedE2eeInnerPath("/api/exoskeleton/mobile/session-media"), "/api/exoskeleton/mobile/session-media");

  const routes = new Map();
  const mounted = mountMobileHostRoutes(
    { register: (r) => { routes.set(r.path, r.handler); return () => {}; } },
    {
      exoHome,
      sessionMedia,
      disableHostProcessDiscovery: true,
      checkAccess: () => ({ ok: true }),
      readJsonBody: async (req) => req.body,
      sendJson: (res, status, body) => Object.assign(res, { status, body }),
    },
  );
  cleanup(t, () => mounted.dispose());

  const handler = routes.get("/api/exoskeleton/mobile/session-media");
  assert.equal(typeof handler, "function");

  // 1. Unpaired local call (no Bearer) -> 403 pair_required
  const unpairedRes = {};
  await handler({ method: "POST", url: "/api/exoskeleton/mobile/session-media", headers: {}, body: { mediaToken: tokenObj.mediaToken } }, unpairedRes);
  assert.equal(unpairedRes.status, 403);
  assert.equal(unpairedRes.body.reason, "pair_required");

  // 2. Paired phone supplying forbidden extra path parameter -> 400
  const extraFieldRes = {};
  await handler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/session-media",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { mediaToken: tokenObj.mediaToken, localPath: picPath },
    },
    extraFieldRes,
  );
  assert.equal(extraFieldRes.status, 400);

  // 3. Paired phone valid request -> 200 with Base64 data
  const okRes = {};
  await handler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/session-media",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { mediaToken: tokenObj.mediaToken, maxBytes: 1024 * 1024 },
    },
    okRes,
  );
  assert.equal(okRes.status, 200, JSON.stringify(okRes.body));
  assert.deepEqual(okRes.body, {
    ok: true,
    name: "Screenshot_20261226_042544.jpg",
    kind: "image",
    mimeType: "image/jpeg",
    sizeBytes: FAKE_JPEG.length,
    dataB64: FAKE_JPEG.toString("base64"),
  });
});

test("session media registry persists secret at <exoHome>/.session-media-secret across restarts and falls back gracefully when isolated or unsafe", async t => {
  const { readFile, stat, writeFile: writeFileFs } = await import("node:fs/promises");
  const base = await mkdtemp(join(tmpdir(), "exo-session-media-persist-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const sid = randomUUID();
  const hashDir = "f".repeat(64);
  const mobileDir = join(exoHome, "tape", "mobile-attachments", hashDir);
  await mkdir(mobileDir, { recursive: true });
  const picPath = join(mobileDir, "0-1234567890abcdef.jpg");
  await writeFile(picPath, FAKE_JPEG);

  // 1. First instance persists 64-hex secret file
  const reg1 = createSessionMediaRegistry({ exoHome, geminiRoot });
  const secretPath = join(exoHome, ".session-media-secret");
  const rawSecret1 = (await readFile(secretPath, "utf8")).trim();
  assert.match(rawSecret1, /^[0-9a-f]{64}$/);
  if (process.platform !== "win32") {
    const st = await stat(secretPath);
    assert.equal(st.mode & 0o777, 0o600);
  }
  const tok1 = reg1.register({ sessionId: sid, localPath: picPath, name: "pic.jpg", kind: "image" });
  assert.match(tok1.mediaToken, /^sm_[0-9a-f]{32}$/);
  assert.equal(tok1.mediaToken.includes("1234567890abcdef"), false);

  // 2. Simulated daemon restart reuses exact same secret & produces identical opaque mediaToken
  const reg2 = createSessionMediaRegistry({ exoHome, geminiRoot });
  const rawSecret2 = (await readFile(secretPath, "utf8")).trim();
  assert.equal(rawSecret2, rawSecret1);
  const tok2 = reg2.register({ sessionId: sid, localPath: picPath, name: "pic.jpg", kind: "image" });
  assert.equal(tok2.mediaToken, tok1.mediaToken);
  const readAfterRestart = await reg2.read({ mediaToken: tok2.mediaToken });
  assert.equal(readAfterRestart.ok, true);
  assert.equal(Buffer.from(readAfterRestart.dataB64, "base64").equals(FAKE_JPEG), true);

  // 3. Corrupt secret file is atomically replaced and becomes stable on subsequent restarts
  await writeFileFs(secretPath, "not-a-valid-hex-secret\n", "utf8");
  const reg3 = createSessionMediaRegistry({ exoHome, geminiRoot });
  const repairedSecret = (await readFile(secretPath, "utf8")).trim();
  assert.match(repairedSecret, /^[0-9a-f]{64}$/);
  assert.notEqual(repairedSecret, rawSecret1);
  const reg4 = createSessionMediaRegistry({ exoHome, geminiRoot });
  assert.equal(
    reg3.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" }).mediaToken,
    reg4.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" }).mediaToken,
  );

  // 4. Empty exoHome or persistSecret: false stays purely in-memory without touching disk
  const memRegA = createSessionMediaRegistry({ exoHome: "", geminiRoot });
  const memRegB = createSessionMediaRegistry({ exoHome: "", geminiRoot });
  const memRegC = createSessionMediaRegistry({ exoHome, geminiRoot, persistSecret: false });
  const mA = memRegA.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" });
  const mB = memRegB.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" });
  const mC = memRegC.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" });
  assert.notEqual(mA.mediaToken, mB.mediaToken);
  assert.notEqual(mC.mediaToken, reg3.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" }).mediaToken);

  // 5. Unusable exoHome (regular file path instead of directory) gracefully falls back to in-memory key
  const fileAsHome = join(base, "not-a-dir");
  await writeFileFs(fileAsHome, "block", "utf8");
  const fallbackReg = createSessionMediaRegistry({ exoHome: fileAsHome, geminiRoot });
  assert.match(fallbackReg.register({ sessionId: sid, localPath: picPath, name: "pic.jpg" }).mediaToken, /^sm_[0-9a-f]{32}$/);
});

test("extractAssistantFileAttachments parses Markdown links, bare file URIs, backticks, and plain paths with dedupe and accurate MIME", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-deliverables-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const desktopDir = join(base, "Desktop");
  const wsDir = join(base, "workspace", "chem-lab");
  const sid = randomUUID();
  const brainScratch = join(geminiRoot, "antigravity", "brain", sid, "scratch");
  for (const d of [exoHome, desktopDir, wsDir, brainScratch]) await mkdir(d, { recursive: true });

  const FAKE_PDF = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from("synthetic lab notebook pdf content")]);
  const FAKE_PPTX = Buffer.from("PK\x03\x04fake-pptx-deck-bytes", "latin1");
  const FAKE_XLSX = Buffer.from("PK\x03\x04fake-xlsx-sheet-bytes", "latin1");
  const FAKE_DOCX = Buffer.from("PK\x03\x04fake-docx-doc-bytes", "latin1");
  const FAKE_CDXML = Buffer.from("<CDXML><page/></CDXML>", "utf8");

  const pdfPath = join(desktopDir, "实验记录本.pdf");
  const pptxPath = join(desktopDir, "组会汇报 (终版).pptx");
  const pngPath = join(desktopDir, "85%_yield.png");
  const xlsxPath = join(wsDir, "My Data", "table 1.xlsx");
  const docxPath = join(wsDir, "summary.docx");
  const cdxmlPath = join(brainScratch, "reaction_scheme.cdxml");
  await mkdir(join(wsDir, "My Data"), { recursive: true });

  await writeFile(pdfPath, FAKE_PDF);
  await writeFile(pptxPath, FAKE_PPTX);
  await writeFile(pngPath, FAKE_PNG);
  await writeFile(xlsxPath, FAKE_XLSX);
  await writeFile(docxPath, FAKE_DOCX);
  await writeFile(cdxmlPath, FAKE_CDXML);

  const reg = createSessionMediaRegistry({
    exoHome,
    geminiRoot,
    getDeliverableRoots: () => [desktopDir, wsDir, join(geminiRoot, "antigravity", "brain")],
  });

  const pdfHref = `${pathToFileURL(pdfPath).href}#L1-L20`;
  const pptxHref = pathToFileURL(pptxPath).href.replace(/%20/g, " ").replace(/%28/g, "(").replace(/%29/g, ")");
  const pngHref = `file:///${pngPath.replace(/\\/g, "/").replace(/^\//, "")}`;
  const docxHref = pathToFileURL(docxPath).href;

  const replyText = [
    `已为你生成 [实验记录本.pdf](${pdfHref}) 以及 [点击下载周报](${pptxHref})。`,
    `重复提及同一文件：${pdfPath}（应自动去重）。`,
    `产率图如下：![产率图](${pngHref})`,
    `数据表在 \`${xlsxPath}\`，摘要见 ${docxHref}。`,
    `反应式已导出到 ${cdxmlPath}，参考链接 https://example.com/files/remote_only.pdf 和不存在路径 ${join(desktopDir, "missing.pdf")}。`,
  ].join("\n");

  const atts = extractAssistantFileAttachments({
    text: replyText,
    sessionId: sid,
    sessionMedia: reg,
  });

  assert.equal(atts.length, 6, JSON.stringify(atts));
  const byName = new Map(atts.map((a) => [a.name, a]));
  assert.ok(byName.has("实验记录本.pdf"));
  assert.ok(byName.has("组会汇报 (终版).pptx"));
  assert.ok(byName.has("85%_yield.png"));
  assert.ok(byName.has("table 1.xlsx"));
  assert.ok(byName.has("summary.docx"));
  assert.ok(byName.has("reaction_scheme.cdxml"));

  for (const att of atts) {
    assert.match(att.mediaToken, /^sm_[0-9a-f]{32}$/);
    assert.equal(Object.hasOwn(att, "localPath"), false);
  }

  // Deduplication against existingAttachments returns empty when all files are already present
  const deduped = extractAssistantFileAttachments({
    text: replyText,
    sessionId: sid,
    sessionMedia: reg,
    existingAttachments: atts,
  });
  assert.deepEqual(deduped, []);

  // maxFiles cap works cleanly
  const capped = extractAssistantFileAttachments({
    text: replyText,
    sessionId: sid,
    sessionMedia: reg,
    maxFiles: 2,
  });
  assert.equal(capped.length, 2);

  // Verify binary bytes & MIME types via registry.read()
  const rPdf = await reg.read({ mediaToken: byName.get("实验记录本.pdf").mediaToken });
  assert.equal(rPdf.ok, true);
  assert.equal(rPdf.kind, "pdf");
  assert.equal(rPdf.mimeType, "application/pdf");
  assert.equal(Buffer.from(rPdf.dataB64, "base64").equals(FAKE_PDF), true);

  const rPptx = await reg.read({ mediaToken: byName.get("组会汇报 (终版).pptx").mediaToken });
  assert.equal(rPptx.ok, true);
  assert.equal(rPptx.kind, "file");
  assert.equal(rPptx.mimeType, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.equal(Buffer.from(rPptx.dataB64, "base64").equals(FAKE_PPTX), true);

  const rPng = await reg.read({ mediaToken: byName.get("85%_yield.png").mediaToken });
  assert.equal(rPng.ok, true);
  assert.equal(rPng.kind, "image");
  assert.equal(rPng.mimeType, "image/png");
  assert.equal(Buffer.from(rPng.dataB64, "base64").equals(FAKE_PNG), true);

  const rXlsx = await reg.read({ mediaToken: byName.get("table 1.xlsx").mediaToken });
  assert.equal(rXlsx.ok, true);
  assert.equal(rXlsx.mimeType, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  assert.equal(Buffer.from(rXlsx.dataB64, "base64").equals(FAKE_XLSX), true);

  const rDocx = await reg.read({ mediaToken: byName.get("summary.docx").mediaToken });
  assert.equal(rDocx.ok, true);
  assert.equal(rDocx.mimeType, "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
  assert.equal(Buffer.from(rDocx.dataB64, "base64").equals(FAKE_DOCX), true);

  const rCdxml = await reg.read({ mediaToken: byName.get("reaction_scheme.cdxml").mediaToken });
  assert.equal(rCdxml.ok, true);
  assert.equal(rCdxml.mimeType, "chemical/x-cdxml");
  assert.equal(Buffer.from(rCdxml.dataB64, "base64").equals(FAKE_CDXML), true);
});

test("25 MiB media cap allows 5 MiB PDF via registry and mobile route while rejecting > 25 MiB", async t => {
  assert.equal(SESSION_MEDIA_MAX_BYTES, 25 * 1024 * 1024);

  const base = await mkdtemp(join(tmpdir(), "exo-session-media-25mb-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const deliverablesDir = join(base, "Desktop");
  await mkdir(exoHome, { recursive: true });
  await mkdir(deliverablesDir, { recursive: true });

  const fiveMiB = 5 * 1024 * 1024;
  const pdfHead = Buffer.from("%PDF-1.7\n%synthetic-5mb-lab-notebook\n", "latin1");
  const pdfBuf = Buffer.concat([pdfHead, Buffer.alloc(fiveMiB - pdfHead.length, 0x41)]);
  const pdfPath = join(deliverablesDir, "lab_notebook_5mb.pdf");
  await writeFile(pdfPath, pdfBuf);

  const oversizedPath = join(deliverablesDir, "too_big_26mb.pdf");
  await writeFile(oversizedPath, Buffer.alloc(SESSION_MEDIA_MAX_BYTES + 1024, 0x42));

  const sessionMedia = createSessionMediaRegistry({
    exoHome,
    getDeliverableRoots: () => [deliverablesDir],
  });

  const sid = randomUUID();
  const extracted = extractAssistantFileAttachments({
    text: `[lab_notebook_5mb.pdf](${pathToFileURL(pdfPath).href}) 和 [too_big_26mb.pdf](${pathToFileURL(oversizedPath).href})`,
    sessionId: sid,
    sessionMedia,
  });
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].name, "lab_notebook_5mb.pdf");
  assert.equal(extracted[0].kind, "pdf");
  assert.equal(extracted[0].sizeBytes, fiveMiB);

  // Read via mobile HTTP route with default maxBytes (25 MiB)
  const routes = new Map();
  const mounted = mountMobileHostRoutes(
    { register: (r) => { routes.set(r.path, r.handler); return () => {}; } },
    {
      exoHome,
      sessionMedia,
      disableHostProcessDiscovery: true,
      checkAccess: () => ({ ok: true }),
      readJsonBody: async (req) => req.body,
      sendJson: (res, status, body) => Object.assign(res, { status, body }),
    },
  );
  cleanup(t, () => mounted.dispose());

  const handler = routes.get("/api/exoskeleton/mobile/session-media");
  const okRes = {};
  await handler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/session-media",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { mediaToken: extracted[0].mediaToken, maxBytes: SESSION_MEDIA_MAX_BYTES },
    },
    okRes,
  );
  assert.equal(okRes.status, 200);
  assert.equal(okRes.body.ok, true);
  assert.equal(okRes.body.mimeType, "application/pdf");
  assert.equal(okRes.body.sizeBytes, fiveMiB);
  assert.equal(Buffer.from(okRes.body.dataB64, "base64").equals(pdfBuf), true);

  // Direct registration of > 25 MiB file returns 413 on read
  const bigTok = sessionMedia.register({ sessionId: sid, localPath: oversizedPath, name: "too_big_26mb.pdf" });
  const bigRead = await sessionMedia.read({ mediaToken: bigTok.mediaToken });
  assert.equal(bigRead.ok, false);
  assert.equal(bigRead.status, 413);
  assert.equal(bigRead.reason, "media_too_large");
});

test("deliverable roots enforce hard security fence against secrets, sensitive dirs, symlinks, hard links, outside paths, and cross-session .user_uploaded", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-deliverables-sec-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const wsDir = join(base, "workspace");
  const outsideDir = join(base, "outside");
  const sid = randomUUID();
  const otherSid = randomUUID();

  const brainRoot = join(geminiRoot, "antigravity", "brain");
  const otherUploadedDir = join(brainRoot, otherSid, ".user_uploaded");
  const sysGenDir = join(brainRoot, sid, ".system_generated", "logs");
  const safeBrainDir = join(brainRoot, sid, "scratch");
  const safePreviewDir = join(wsDir, ".workbench", "preview", "v1");

  const sensitiveDirs = [
    join(wsDir, ".git"),
    join(wsDir, ".ssh"),
    join(wsDir, "node_modules", "pkg"),
    join(wsDir, "secrets"),
    join(wsDir, "credentials"),
    join(wsDir, ".workbench"),
    otherUploadedDir,
    sysGenDir,
    safeBrainDir,
    safePreviewDir,
    outsideDir,
    exoHome,
  ];
  for (const d of sensitiveDirs) await mkdir(d, { recursive: true });

  const forbiddenFiles = [
    join(wsDir, ".env"),
    join(wsDir, ".env.local"),
    join(wsDir, "prod.env.txt"),
    join(wsDir, "auth.json"),
    join(wsDir, "runtime.json"),
    join(wsDir, "config.toml"),
    join(wsDir, "server.key"),
    join(wsDir, "cert.pem"),
    join(wsDir, "my_secret_notes.txt"),
    join(wsDir, "api_token_backup.md"),
    join(wsDir, "id_rsa"),
    join(wsDir, "id_rsa.txt"),
    join(wsDir, "id_ed25519.txt"),
    join(wsDir, ".git", "config"),
    join(wsDir, ".git", "notes.md"),
    join(wsDir, ".ssh", "id_rsa"),
    join(wsDir, ".ssh", "readme.txt"),
    join(wsDir, "node_modules", "pkg", "readme.md"),
    join(wsDir, "secrets", "report.pdf"),
    join(wsDir, "credentials", "chart.png"),
    join(wsDir, ".workbench", "state.txt"),
    join(sysGenDir, "transcript.md"),
    join(otherUploadedDir, "other_user_pic.png"),
    join(outsideDir, "outside_report.pdf"),
  ];
  for (const f of forbiddenFiles) {
    await writeFile(f, f.endsWith(".png") ? FAKE_PNG : Buffer.from("%PDF-1.7\nsecret-data"));
  }

  // Symlinked directory (junction on Windows) and hard link inside workspace
  const linkedSubDir = join(wsDir, "linked_out");
  await symlink(outsideDir, linkedSubDir, process.platform === "win32" ? "junction" : "dir");
  const hardLinkedPdf = join(wsDir, "hardlinked.pdf");
  await link(join(outsideDir, "outside_report.pdf"), hardLinkedPdf);

  // Legitimate deliverable inside .workbench/preview and brain scratch
  const safePreviewImg = join(safePreviewDir, "chart.png");
  const safeBrainNote = join(safeBrainDir, "summary.md");
  await writeFile(safePreviewImg, FAKE_PNG);
  await writeFile(safeBrainNote, "# Safe Summary\n", "utf8");

  const reg = createSessionMediaRegistry({
    exoHome,
    geminiRoot,
    getDeliverableRoots: () => [wsDir, brainRoot],
  });

  const allBlocked = [...forbiddenFiles, join(linkedSubDir, "outside_report.pdf"), hardLinkedPdf];
  const badMarkdown = allBlocked.map((f, i) => `[file_${i}](${pathToFileURL(f).href})`).join("\n");

  // 1. Extractor skips EVERY forbidden path
  const extractedBad = extractAssistantFileAttachments({
    text: badMarkdown,
    sessionId: sid,
    sessionMedia: reg,
    maxFiles: 20,
  });
  assert.deepEqual(extractedBad, []);

  // 2. Direct registration + read strictly returns 403 for EVERY forbidden path
  for (const f of allBlocked) {
    const tok = reg.register({ sessionId: sid, localPath: f, name: "test" });
    if (tok) {
      const res = await reg.read({ mediaToken: tok.mediaToken });
      assert.equal(res.ok, false, `Expected 403 for ${f}`);
      assert.equal(res.status, 403, `Expected 403 for ${f}, got ${res.status}`);
    }
  }

  // 3. Safe deliverables (.workbench/preview & brain scratch) succeed
  const extractedGood = extractAssistantFileAttachments({
    text: `![chart](${pathToFileURL(safePreviewImg).href})\n[summary.md](${pathToFileURL(safeBrainNote).href})`,
    sessionId: sid,
    sessionMedia: reg,
  });
  assert.equal(extractedGood.length, 2);
  for (const att of extractedGood) {
    const r = await reg.read({ mediaToken: att.mediaToken });
    assert.equal(r.ok, true);
  }
});

test("end-to-end deliverable attachment wiring across Antigravity source, mobile host routes (DSH + Codex), and E2EE onSessionAttach", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-session-e2e-deliverables-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const wsDir = join(base, "workspace");
  const sid = randomUUID();
  const logsDir = join(geminiRoot, "antigravity", "brain", sid, ".system_generated", "logs");
  for (const d of [exoHome, wsDir, logsDir]) await mkdir(d, { recursive: true });

  const pdfBytes = Buffer.from("%PDF-1.7\nend-to-end-deliverable\n", "utf8");
  const pptxBytes = Buffer.from("PK\x03\x04end-to-end-slides", "latin1");
  const pdfFile = join(wsDir, "实验记录本.pdf");
  const pptxFile = join(wsDir, "组会周报.pptx");
  const pngFile = join(wsDir, "nmr_spectrum.png");
  await writeFile(pdfFile, pdfBytes);
  await writeFile(pptxFile, pptxBytes);
  await writeFile(pngFile, FAKE_PNG);

  const sessionMedia = createSessionMediaRegistry({
    exoHome,
    geminiRoot,
    getDeliverableRoots: () => [wsDir, join(geminiRoot, "antigravity", "brain")],
  });

  // 1. Antigravity visible history (`daemon/ag-visible-source.mjs`)
  const transcriptPath = join(logsDir, "transcript.jsonl");
  const agRows = [
    JSON.stringify({
      type: "USER_INPUT",
      source: "USER_EXPLICIT",
      step_index: 1,
      content: `请帮我整理 ${pdfFile}`,
    }),
    JSON.stringify({
      type: "PLANNER_RESPONSE",
      source: "MODEL",
      status: "DONE",
      step_index: 2,
      response: `已完成！点击下载 [实验记录本.pdf](${pathToFileURL(pdfFile).href}) 和 ![谱图](${pathToFileURL(pngFile).href})。`,
    }),
  ].join("\n") + "\n";
  await writeFile(transcriptPath, agRows, "utf8");

  const visibleAg = createAgVisibleSource({
    exoHome,
    root: geminiRoot,
    workspaces: () => [wsDir],
    sessionMedia,
  });
  const agPage = await visibleAg.read({ hostId: "antigravity", sessionId: sid, workspaceDir: wsDir });
  assert.equal(agPage.ok, true);
  assert.equal(agPage.rows.length, 2);
  // User message must NOT auto-attach assistant deliverables
  assert.equal(agPage.rows[0].attachments, undefined);
  // Assistant message automatically includes both PDF and PNG attachments
  assert.equal(agPage.rows[1].attachments?.length, 2);
  assert.deepEqual(agPage.rows[1].attachments.map((a) => a.name), ["实验记录本.pdf", "nmr_spectrum.png"]);
  const agReadPdf = await sessionMedia.read({ mediaToken: agPage.rows[1].attachments[0].mediaToken });
  assert.equal(agReadPdf.ok, true);
  assert.equal(Buffer.from(agReadPdf.dataB64, "base64").equals(pdfBytes), true);

  // 2. Mobile host routes (`POST /api/exoskeleton/mobile/chat` action="history") for DSH and Codex
  const routes = new Map();
  const mounted = mountMobileHostRoutes(
    { register: (r) => { routes.set(r.path, r.handler); return () => {}; } },
    {
      exoHome,
      sessionMedia,
      disableHostProcessDiscovery: true,
      sessionHistory: async ({ hostId, sessionId }) => ({
        ok: true,
        hostId,
        sessionId,
        workspaceDir: wsDir,
        scope: "native",
        messages: [
          { id: "d1", role: "user", text: "生成组会 PPT" },
          { id: "d2", role: "assistant", text: `已导出周报：[组会周报.pptx](${pathToFileURL(pptxFile).href})` },
        ],
      }),
      codexMobile: {
        historyCodexMobile: async ({ sessionId }) => ({
          ok: true,
          hostId: "codex",
          sessionId,
          workspaceDir: wsDir,
          messages: [
            { id: "c1", role: "assistant", phase: "final_answer", text: `Codex 产出已保存至 \`${pdfFile}\` 和 \`${pngFile}\`` },
          ],
        }),
      },
      checkAccess: () => ({ ok: true }),
      readJsonBody: async (req) => req.body,
      sendJson: (res, status, body) => Object.assign(res, { status, body }),
    },
  );
  cleanup(t, () => mounted.dispose());

  const chatHandler = routes.get("/api/exoskeleton/mobile/chat");
  const mediaHandler = routes.get("/api/exoskeleton/mobile/session-media");

  const dshRes = {};
  await chatHandler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/chat",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { action: "history", hostId: "dsh", sessionId: "dsh-sess-1", workspaceDir: wsDir },
    },
    dshRes,
  );
  assert.equal(dshRes.status, 200, JSON.stringify(dshRes.body));
  assert.equal(dshRes.body.messages[1].attachments?.length, 1);
  assert.equal(dshRes.body.messages[1].attachments[0].name, "组会周报.pptx");

  // Fetch PPTX bytes via /api/exoskeleton/mobile/session-media
  const pptxMediaRes = {};
  await mediaHandler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/session-media",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { mediaToken: dshRes.body.messages[1].attachments[0].mediaToken },
    },
    pptxMediaRes,
  );
  assert.equal(pptxMediaRes.status, 200);
  assert.equal(pptxMediaRes.body.mimeType, "application/vnd.openxmlformats-officedocument.presentationml.presentation");
  assert.equal(Buffer.from(pptxMediaRes.body.dataB64, "base64").equals(pptxBytes), true);

  // Codex history
  const codexRes = {};
  await chatHandler(
    {
      method: "POST",
      url: "/api/exoskeleton/mobile/chat",
      headers: { authorization: "Bearer paired-phone-token" },
      exoAuthenticatedEnvelope: true,
      body: { action: "history", hostId: "codex", sessionId: "codex-sess-1", workspaceDir: wsDir },
    },
    codexRes,
  );
  assert.equal(codexRes.status, 200, JSON.stringify(codexRes.body));
  assert.equal(codexRes.body.messages[0].attachments?.length, 2);
  assert.deepEqual(codexRes.body.messages[0].attachments.map((a) => a.name), ["实验记录本.pdf", "nmr_spectrum.png"]);

  // 3. E2EE stream onSessionAttach enriches Codex & DSH assistant messages
  const streamHandlers = createE2eeStreamHandlers({
    exoHome,
    sessionMedia,
    sessionRelay: {
      listAllSessions: async () => ({
        hosts: [{ hostId: "dsh", hostName: "DSH", online: true, supportsExistingDirect: true, sessions: [] }],
        sessions: [{ id: "dsh-sess-1", sessionId: "dsh-sess-1", hostId: "dsh", workspaceDir: wsDir, title: "Chem" }],
      }),
    },
    sessionHistory: async ({ hostId, sessionId, workspaceDir }) => ({
      ok: true,
      hostId,
      sessionId,
      workspaceDir,
      scope: "native",
      messages: [
        { id: "m1", role: "assistant", text: `结果保存在 ${pdfFile}` },
      ],
    }),
  });
  cleanup(t, () => streamHandlers.dispose());

  const attachOut = await streamHandlers.onSessionAttach({
    deviceId: "dev-1",
    paired: true,
    hostId: "dsh",
    sessionId: "dsh-sess-1",
    workspaceDir: wsDir,
  });
  assert.equal(attachOut.messages.length, 1);
  assert.equal(attachOut.messages[0].attachments?.length, 1);
  assert.equal(attachOut.messages[0].attachments[0].name, "实验记录本.pdf");

  // Idempotent re-enrichment does not duplicate attachments
  const reEnriched = enrichAssistantMessagesWithAttachments(attachOut.messages, {
    sessionId: "dsh-sess-1",
    sessionMedia,
  });
  assert.equal(reEnriched, attachOut.messages);
  assert.equal(reEnriched[0].attachments.length, 1);
});

test("daemon server wires deliverable roots and serves 5 MiB assistant PDF via /sessions/history and /session-media", async t => {
  const base = await mkdtemp(join(tmpdir(), "exo-daemon-deliverables-"));
  cleanup(t, () => rm(base, { recursive: true, force: true, maxRetries: 3 }));
  const exoHome = join(base, "exo");
  const geminiRoot = join(base, ".gemini");
  const wsDir = join(base, "workspace");
  const sid = randomUUID();
  const logsDir = join(geminiRoot, "antigravity", "brain", sid, ".system_generated", "logs");
  for (const d of [exoHome, wsDir, logsDir]) await mkdir(d, { recursive: true });

  const fiveMiB = 5 * 1024 * 1024;
  const pdfHead = Buffer.from("%PDF-1.7\n%daemon-5mb-notebook\n", "latin1");
  const pdfBuf = Buffer.concat([pdfHead, Buffer.alloc(fiveMiB - pdfHead.length, 0x43)]);
  const pdfFile = join(wsDir, "实验记录本_5MB.pdf");
  const secretFile = join(wsDir, ".env");
  await writeFile(pdfFile, pdfBuf);
  await writeFile(secretFile, "API_KEY=top-secret\n", "utf8");

  const transcriptPath = join(logsDir, "transcript.jsonl");
  await writeFile(
    transcriptPath,
    `${JSON.stringify({
      type: "PLANNER_RESPONSE",
      source: "MODEL",
      status: "DONE",
      step_index: 1,
      response: `已生成 [实验记录本_5MB.pdf](${pathToFileURL(pdfFile).href})，不会暴露 [.env](${pathToFileURL(secretFile).href})。`,
    })}\n`,
    "utf8",
  );

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    homeDir: exoHome,
    workspaceDir: wsDir,
    agGeminiRoot: geminiRoot,
    registerSignalHandlers: false,
  });
  cleanup(t, () => daemon.close());

  const histUrl = `${daemon.apiBase}/sessions/history?hostId=antigravity&sessionId=${encodeURIComponent(sid)}&workspaceDir=${encodeURIComponent(wsDir)}`;
  const histRes = await fetch(histUrl);
  assert.equal(histRes.status, 200);
  const histJson = await histRes.json();
  assert.equal(histJson.ok, true);
  assert.equal(histJson.messages.length, 1);
  assert.equal(histJson.messages[0].attachments?.length, 1);
  const att = histJson.messages[0].attachments[0];
  assert.equal(att.name, "实验记录本_5MB.pdf");
  assert.equal(att.kind, "pdf");
  assert.equal(att.sizeBytes, fiveMiB);
  assert.match(att.mediaToken, /^sm_[0-9a-f]{32}$/);

  const mediaUrl = `${daemon.apiBase}/session-media?mediaToken=${encodeURIComponent(att.mediaToken)}&download=1`;
  const mediaRes = await fetch(mediaUrl);
  assert.equal(mediaRes.status, 200);
  assert.equal(mediaRes.headers.get("content-type"), "application/pdf");
  assert.match(mediaRes.headers.get("content-disposition") || "", /filename\*=UTF-8''/);
  const downloaded = Buffer.from(await mediaRes.arrayBuffer());
  assert.equal(downloaded.length, fiveMiB);
  assert.equal(downloaded.equals(pdfBuf), true);
});
