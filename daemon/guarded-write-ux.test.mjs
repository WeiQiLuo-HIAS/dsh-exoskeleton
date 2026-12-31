import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createGuardedWriter } from "./guarded-write.mjs";
import { mountReviewAndGuardRoutes } from "./review-and-guard.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const digest = text => createHash("sha256").update(text).digest("hex");
const original = "原稿\r\n第一行", human = "手稿\r\n第一行", content = "旧任务的修改";

function sample(title, run) {
  test(title, () => {
    const temp = realpathSync(tmpdir());
    const root = mkdtempSync(join(temp, "exo-save-ux-"));
    try {
      const home = join(root, "home"), workspaceDir = join(root, "workspace");
      mkdirSync(home);
      mkdirSync(workspaceDir);
      const target = { workspaceDir, filePath: "草稿.md" };
      const file = join(workspaceDir, target.filePath);
      const edit = value => writeFileSync(file, value);
      const read = () => readFileSync(file, "utf8");
      const events = [];
      const open = (allowArtifactWrite = () => true) => mountReviewAndGuardRoutes(
        { register: () => () => {} },
        { exoHome: home, allowArtifactWrite, emitEvent: name => events.push(name) },
      );
      edit(original);
      run({ open, file, target, body: { ...target, content }, edit, read, events });
      assert.deepEqual(readdirSync(workspaceDir).filter(name => name.startsWith(".exo-")), []);
    } finally {
      if (dirname(root) === temp) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

sample("显式空号、空版本或空摘要不视为省略，已登记原稿也不落笔", x => {
  const g = x.open();
  g.trackArtifact(x.target);
  for (const key of ["requestId", "expectedVersion", "expectedSha256"]) {
    for (const value of [null, ""]) {
      const r = g.writeArtifact({ ...x.body, [key]: value });
      assert.equal(r.reason, "invalid_artifact_write");
      assert.equal(r.written, false);
      assert.equal(x.read(), original);
    }
  }
});

function conflict(result, current = human, version = "v2") {
  assert.equal(result.ok, false);
  assert.equal(result.written, false);
  assert.equal(result.overwriteBlocked, true);
  assert.equal(result.reason, "artifact_version_changed");
  assert.equal(result.currentVersionId, version);
  assert.equal(result.currentSha256, digest(current));
  assert.ok(result.requestId && result.error.includes(result.requestId));
  assert.match(result.error, /回读/);
}

for (const [kind, args] of [["未传依据", {}], ["只传原版本", { expectedVersion: "v1" }],
  ["只传原摘要", { expectedSha256: digest(original) }], ["只传新摘要但登记仍旧", { expectedSha256: digest(human) }]]) {
  sample(kind + "时必须比对登记与磁盘，连续尝试也保住手稿", x => {
    const g = x.open();
    g.trackArtifact(x.target);
    x.edit(human);
    const id = randomUUID();
    const result = g.writeArtifact({ ...x.body, ...args, requestId: id });
    conflict(result);
    assert.equal(result.requestId, id);
    assert.equal(result.humanModified, true);
    conflict(g.writeArtifact(x.body));
    assert.equal(x.read(), human);
    assert.equal(x.events.includes("artifact.saved"), false);
  });
}

sample("冲突重试不借用检查更新的登记，回读合并另存后原号仍返回现稿依据", x => {
  const g = x.open();
  g.trackArtifact(x.target);
  x.edit(human);
  const request = { ...x.body, expectedSha256: digest(human), requestId: randomUUID() };
  conflict(g.writeArtifact(request));
  const replay = g.writeArtifact(request);
  conflict(replay);
  assert.equal(replay.replay, true);
  assert.equal(x.read(), human);
  const merged = x.read() + "\n修改";
  const next = { ...request, expectedSha256: digest(x.read()), content: merged };
  assert.equal(g.writeArtifact(next).reason, "artifact_request_conflict");
  assert.ok(g.writeArtifact({ ...next, requestId: randomUUID() }).written);
  conflict(g.writeArtifact(request), merged, "v3");
  assert.equal(x.read(), merged);
  assert.equal(x.events.filter(name => name === "artifact.saved").length, 1);
});

for (const refresh of ["checkArtifactGuard", "trackArtifact"]) {
  sample(refresh + " 更新登记后，旧任务不能借用新登记，回读合并后可保存", x => {
    const g = x.open();
    g.trackArtifact(x.target);
    x.edit(human);
    g[refresh](x.target);
    g.trackArtifact(x.target); // 同内容重新登记也会刷新 lastAuthor。
    const reopened = x.open();
    const stopped = reopened.writeArtifact(x.body);
    conflict(stopped);
    if (refresh === "checkArtifactGuard") assert.equal(stopped.humanModified, true);
    conflict(reopened.writeArtifact({ ...x.body, expectedVersion: "v1" }));
    assert.equal(x.read(), human);
    const merged = x.read() + "\n" + content;
    const basis = refresh === "trackArtifact" ? { expectedVersion: "v2" } : { expectedSha256: digest(x.read()) };
    const saved = reopened.writeArtifact({ ...x.body, ...basis, content: merged });
    assert.ok(saved.written && saved.current && !saved.replay);
    assert.equal(saved.savedVersionId, "v3");
    assert.equal(x.read(), merged);
  });
}

sample("暂存后再有人编辑，最终检查拒绝覆盖并清理临时文件", x => {
  let calls = 0;
  const g = x.open(() => {
    if (++calls === 2) x.edit(human);
    return true;
  });
  g.trackArtifact(x.target);
  const result = g.writeArtifact({ ...x.body, expectedVersion: "v1", expectedSha256: digest(original) });
  conflict(result);
  assert.equal(result.humanModified, true);
  assert.equal(x.read(), human);
  assert.equal(x.events.includes("artifact.saved"), false);
});

sample("最终读盘之后、核对登记期间写入的手稿仍能保住", x => {
  const g = x.open();
  const tracked = g.trackArtifact(x.target).artifact;
  const lateEdit = human + "\n刚补了一句";
  let calls = 0;
  const writer = createGuardedWriter({
    allowed: () => true,
    baseline: () => {
      if (++calls === 2) x.edit(lateEdit);
      return tracked;
    },
    check: g.checkArtifactGuard,
    track: g.trackArtifact,
  });
  conflict(writer({ ...x.body, expectedSha256: digest(original) }), lateEdit);
  assert.equal(x.read(), lateEdit);
});

sample("暂存后原件被替换，即使字节相同也不覆盖另一文件", x => {
  let calls = 0;
  const g = x.open(() => {
    if (++calls === 2) {
      const replacement = join(x.target.workspaceDir, "外部保存.md");
      writeFileSync(replacement, original);
      renameSync(replacement, x.file);
    }
    return true;
  });
  g.trackArtifact(x.target);
  conflict(g.writeArtifact(x.body), original, "v1");
  assert.equal(x.read(), original);
});

sample("改写暂存件不会把意外内容送进正文", x => {
  let calls = 0;
  const g = x.open(() => {
    if (++calls === 2) {
      const stage = readdirSync(x.target.workspaceDir).find(name => name.startsWith(".exo-tmp-"));
      writeFileSync(join(x.target.workspaceDir, stage), "意外内容");
    }
    return true;
  });
  g.trackArtifact(x.target);
  const result = g.writeArtifact(x.body);
  assert.equal(calls, 2);
  assert.equal(result.written, false);
  assert.equal(x.read(), original);
});

sample("暂存后内容改回原字节，登记原地更新也须察觉版本变化", x => {
  let calls = 0;
  const g = x.open(() => {
    if (++calls === 2) {
      x.edit(human);
      g.checkArtifactGuard(x.target);
      x.edit(original);
      g.checkArtifactGuard(x.target);
    }
    return true;
  });
  g.trackArtifact(x.target);
  conflict(g.writeArtifact({ ...x.body, expectedVersion: "v1" }), original, "v3");
  conflict(g.writeArtifact(x.body), original, "v3");
  assert.equal(x.read(), original);
});

sample("初次登记允许简写，自动请求号可回放且不能换人、换依据或换稿", x => {
  const g = x.open();
  g.trackArtifact(x.target);
  const saved = g.writeArtifact(x.body, "codex");
  assert.ok(saved.requestId && saved.current && saved.written);
  const retry = { ...x.body, requestId: saved.requestId };
  assert.equal(g.writeArtifact(retry, "codex").replay, true);
  x.edit(human);
  const prior = g.writeArtifact(retry, "codex");
  assert.ok(prior.replay && prior.written && !prior.current);
  assert.equal(prior.currentSha256, digest(human));
  for (const [author, patch] of [
    ["antigravity", {}], ["codex", { expectedVersion: "v1" }],
    ["codex", { expectedSha256: digest(original) }], ["codex", { content: "另一稿" }],
  ]) {
    const rejected = g.writeArtifact({ ...retry, ...patch }, author);
    assert.equal(rejected.reason, "artifact_request_conflict");
    assert.equal(rejected.requestId, saved.requestId);
  }
  assert.equal(x.read(), human);
  assert.equal(x.events.filter(name => name === "artifact.saved").length, 1);
});

sample("只传回读摘要仍可保存未登记的文件，禁用后不能回放", x => {
  let allowed = true;
  const g = x.open(() => allowed);
  const args = { ...x.body, expectedSha256: digest(x.read()) };
  const saved = g.writeArtifact(args);
  assert.ok(saved.written && saved.current);
  allowed = false;
  const denied = g.writeArtifact({ ...args, requestId: saved.requestId });
  assert.equal(denied.reason, "artifact_blocked");
  assert.equal(denied.requestId, saved.requestId);
  assert.equal(x.read(), content);
});

sample("不同项目可各用同一请求号，回放时只查本项目原件", x => {
  const g = x.open();
  const workspaceDir = join(dirname(x.target.workspaceDir), "第二个项目");
  const otherFile = join(workspaceDir, x.target.filePath);
  mkdirSync(workspaceDir);
  writeFileSync(otherFile, original);
  const a = { ...x.body, requestId: "save-1", expectedVersion: "v1" };
  const b = { ...a, workspaceDir, content: "第二个项目的成果" };
  g.trackArtifact(a);
  g.trackArtifact(b);
  assert.ok(g.writeArtifact(a).current);
  const second = g.writeArtifact(b);
  assert.ok(second.current && !second.replay);
  x.edit(human);
  const firstReplay = g.writeArtifact(a), secondReplay = g.writeArtifact(b);
  assert.ok(firstReplay.replay && !firstReplay.current);
  assert.equal(firstReplay.currentSha256, digest(human));
  assert.ok(secondReplay.replay && secondReplay.current);
  assert.equal(secondReplay.currentSha256, digest(b.content));
  assert.equal(x.read(), human);
  assert.equal(readFileSync(otherFile, "utf8"), b.content);
});

sample("同宿主两个可信会话的同号互不冒领，来源只能由调用层提供", x => {
  const g = x.open();
  const a = { actor: "codex", sessionId: randomUUID() }, b = { actor: "codex", sessionId: randomUUID() };
  const request = { ...x.body, requestId: "save-1", expectedSha256: digest(original) };
  g.trackArtifact(x.target);
  assert.ok(g.writeArtifact(request, a).current);
  const other = g.writeArtifact({ ...request, sessionId: a.sessionId, actor: a.actor }, b);
  conflict(other, content, "v2");
  assert.equal(other.replay, false);
  assert.equal(other.humanModified, false);
  assert.ok(g.writeArtifact(request, a).replay);
  assert.ok(g.writeArtifact(request, b).replay);
  assert.equal(g.writeArtifact(request, b).written, false);
  assert.equal(g.checkArtifactGuard(x.target).lastAuthor, "codex");
  assert.equal(x.read(), content);
});

sample("通用工具不能靠正文中的身份字段重置原号或伪造回执", x => {
  const g = x.open();
  g.trackArtifact(x.target);
  const request = { ...x.body, requestId: "save-1" };
  assert.ok(g.writeArtifact(request, "local-agent").current);
  const spoofed = { ...request, actor: "codex", sessionId: randomUUID() };
  assert.ok(g.writeArtifact(spoofed, "local-agent").replay);
  const refused = g.writeArtifact({ ...spoofed, expectedVersion: "v2", content: "重新覆盖" }, "local-agent");
  assert.equal(refused.reason, "artifact_request_conflict");
  assert.equal(x.read(), content);
});

sample("共用文件别名拒写，保留两端内容", x => {
  const g = x.open();
  g.trackArtifact(x.target);
  const alias = join(x.target.workspaceDir, "别名.md");
  linkSync(x.file, alias);
  assert.equal(g.writeArtifact(x.body).written, false);
  assert.equal(x.read(), original);
  assert.equal(readFileSync(alias, "utf8"), original);
});

sample("已替换但登记失败时保留原号，不能误报未写入", x => {
  let attempts = 0;
  const writer = createGuardedWriter({
    allowed: () => true, baseline: () => undefined, track: () => { attempts++; throw new Error("登记失败"); },
  });
  const result = writer({ ...x.body, expectedSha256: digest(original) });
  assert.equal(x.read(), content);
  assert.equal(result.written, null);
  assert.equal(result.reason, "artifact_save_uncertain");
  assert.ok(result.requestId && result.error.includes(result.requestId));
  const request = { ...x.body, expectedSha256: digest(original), requestId: result.requestId };
  x.edit(human);
  const later = writer(request);
  assert.ok(later.replay && later.written === null);
  assert.equal(later.currentSha256, digest(human));
  assert.equal(writer({ ...request, content: "改稿" }).reason, "artifact_request_conflict");
  assert.equal(x.read(), human);
  x.edit(original);
  const replay = writer(request);
  assert.ok(replay.replay && replay.written === null);
  assert.equal(replay.currentSha256, digest(original));
  assert.equal(x.read(), original);
  assert.equal(attempts, 1);
});
