import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { mountReviewAndGuardRoutes } from "./review-and-guard.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const digest = x => createHash("sha256").update(x).digest("hex");
const original = "合成原件", incoming = "已核对的成品", other = "人工手改";

function sample(title, run) {
  test(title, () => {
    const root = mkdtempSync(join(tmpdir(), "exo-writer-"));
    const home = join(root, "home"), ws = join(root, "ws");
    const filePath = "报告.md", file = join(ws, filePath);
    mkdirSync(home); mkdirSync(ws); writeFileSync(file, original);
    const target = { workspaceDir: ws, filePath };
    const body = { ...target, content: incoming, requestId: randomUUID(), expectedVersion: "v1", expectedSha256: digest(original) };
    const open = (allow = () => true) => mountReviewAndGuardRoutes({ register: () => () => {} }, { exoHome: home, allowArtifactWrite: allow });
    const read = () => readFileSync(file, "utf8");
    try { run({ root, home, ws, file, filePath, target, body, open, read }); }
    finally { if (dirname(root) === tmpdir()) rmSync(root, { recursive: true, force: true, maxRetries: 3 }); }
  });
}

sample("缺少登记依据与 expectedSha256、无权限、全文超限、无效 UTF-8、非法路径与同号换稿均不保存", x => {
  const { open, body, read, ws, home } = x;
  const g = open();
  assert.equal(g.writeArtifact({ workspaceDir: ws, filePath: x.filePath, content: incoming }).reason, "artifact_untracked");
  assert.ok(g.trackArtifact(x.target).ok);
  assert.equal(open(() => false).writeArtifact(body).reason, "artifact_blocked");
  for (const patch of [
    { expectedVersion: "bad" },
    { expectedSha256: "not-a-sha" },
    { requestId: "bad id with spaces" },
    { content: "\0" },
    { content: "\ud801" },
    { content: "字".repeat(349526) },
    { filePath: "." },
    { filePath: "../报告.md" },
    { filePath: x.file },
  ]) {
    assert.equal(g.writeArtifact({ ...body, ...patch }).written, false, JSON.stringify(patch));
  }
  assert.equal(read(), original);
  const large = "字".repeat(349525) + "x";
  assert.equal(Buffer.byteLength(large), 1024 * 1024);
  const r = g.writeArtifact({ ...body, content: large });
  assert.ok(r.written && r.current);
  assert.equal(read(), large);
  assert.equal(g.writeArtifact(body).reason, "artifact_request_conflict");
  writeFileSync(join(ws, "旁稿.md"), original);
  assert.equal(g.writeArtifact({ ...body, filePath: "旁稿.md" }).reason, "artifact_request_conflict");
  // No .exo-save-* slot dir or tape/artifact-saves directory left behind
  assert.equal(readdirSync(ws).some(n => n.startsWith(".exo-save-")), false);
  assert.equal(existsSync(join(home, "tape", "artifact-saves")), false);
});

sample("可选 expectedSha256/expectedVersion、跨目录符号链接拒绝、二进制拒绝与同目录原子写盘", x => {
  const g = x.open();
  assert.ok(g.trackArtifact(x.target).ok);
  const b = join(x.root, "乙"), linked = join(x.ws, "另一个目录");
  mkdirSync(b); writeFileSync(join(b, x.filePath), original);
  symlinkSync(b, linked, process.platform === "win32" ? "junction" : "dir");
  assert.equal(g.writeArtifact({ ...x.body, filePath: "另一个目录" }).written, false);
  assert.equal(g.writeArtifact({ ...x.body, filePath: "另一个目录/报告.md" }).written, false);
  assert.equal(readFileSync(join(b, x.filePath), "utf8"), original);

  const binPath = join(x.ws, "二进制.bin");
  writeFileSync(binPath, Buffer.from([0x80, 0xff, 0x00]));
  const binBase = g.trackArtifact({ workspaceDir: x.ws, filePath: "二进制.bin" }).artifact;
  assert.equal(g.writeArtifact({ ...x.body, filePath: "二进制.bin", expectedSha256: binBase.currentSha256 }).written, false);

  // Optional expectedVersion/expectedSha256 works cleanly once tracked
  const saved = g.writeArtifact({ workspaceDir: x.ws, filePath: x.filePath, content: incoming });
  assert.equal(saved.ok, true);
  assert.equal(saved.written, true);
  assert.equal(saved.savedVersionId, "v2");
  assert.equal(saved.savedSha256, digest(incoming));
  assert.equal(x.read(), incoming);
  assert.deepEqual(readdirSync(x.ws).filter(n => n.startsWith(".exo-")), []);
});

sample("原件被人工手改后返回 v2 冲突依据且绝不覆盖人工稿", x => {
  const g = x.open();
  assert.ok(g.trackArtifact(x.target).ok);
  writeFileSync(x.file, other);
  const r = g.writeArtifact(x.body);
  assert.equal(r.written, false);
  assert.equal(r.reason, "artifact_version_changed");
  assert.equal(r.currentVersionId, "v2");
  assert.equal(r.currentSha256, digest(other));
  assert.equal(r.humanModified, true);
  assert.equal(x.read(), other);
});

sample("写入前权限撤销不改稿且不留临时文件", x => {
  let n = 0;
  const g = x.open(() => ++n < 2);
  assert.ok(g.trackArtifact(x.target).ok);
  const r = g.writeArtifact(x.body);
  assert.equal(r.written, false);
  assert.equal(x.read(), original);
  assert.deepEqual(readdirSync(x.ws), [x.filePath]);
});

sample("同进程 requestId 幂等回放：文件被移走不重建，文件被手改报告当前版本", x => {
  const g = x.open();
  assert.ok(g.trackArtifact(x.target).ok);
  const saved = g.writeArtifact(x.body);
  assert.ok(saved.written && saved.current);
  writeFileSync(x.file, other);
  const checked = g.checkArtifactGuard(x.body);
  assert.equal(checked.currentVersionId, "v3");
  const prior = g.writeArtifact(x.body);
  assert.ok(prior.written && prior.replay && !prior.current);
  assert.equal(prior.savedVersionId, "v2");
  assert.equal(prior.currentVersionId, "v3");
  assert.equal(prior.currentSha256, digest(other));

  unlinkSync(x.file);
  const removed = g.writeArtifact(x.body);
  assert.equal(removed.replay, true);
  assert.equal(removed.current, false);
  assert.equal(removed.savedVersionId, saved.savedVersionId);
  assert.equal(existsSync(x.file), false);
});
