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
import { createSessionMediaRegistry, SESSION_MEDIA_MAX_BYTES } from "./mobile-session-media.mjs";
import { mountMobileHostRoutes } from "./mobile-host-routes.mjs";
import { isAllowedE2eeInnerPath } from "./remote-tunnel.mjs";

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

  // Oversized file (> 4 MiB)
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
