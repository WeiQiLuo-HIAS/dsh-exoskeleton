import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BlueprintReader } from "../../core/blueprint-reader.ts";
import { BlueprintStore } from "./blueprint.ts";
import { createRotatingBackupGuard } from "./blueprint-backup.ts";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const node = { id: "first", title: "原章节", summary: "保留原内容" };
const guard = createRotatingBackupGuard();

function isolated(name, run) {
  test(name, () => {
    const dir = mkdtempSync(join(tmpdir(), "bp-legacy-"));
    try {
      const store = new BlueprintStore(dir);
      mkdirSync(dirname(store.blueprintPath), { recursive: true });
      run(store, dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

for (const [name, doc, version, prefix = "  "] of [
  ["历史数组", [node], 1],
  ["无版本对象", { nodes: [node], overview: "原概述" }, 1],
  ["现行对象", { version: 7, nodes: [node] }, 7],
  ["BOM 总纲", { version: 1, nodes: [], overview: "保留\uFEFF总纲" }, 1, "\uFEFF"],
  ["BOM 历史数组", [node], 1, "\uFEFF"],
  ["BOM 无版本对象", { nodes: [node] }, 1, "\uFEFF"],
  ["BOM 现行对象", { version: 7, nodes: [node] }, 7, "\uFEFF"],
]) {
  isolated(name + "首次续写、逐字节备份与隔离还原", (store, dir) => {
    const bytes = Buffer.from(prefix + JSON.stringify(doc) + "\r\n");
    const nodes = Array.isArray(doc) ? doc : doc.nodes;
    writeFileSync(store.blueprintPath, bytes);
    const initial = store.load();
    assert.deepEqual(new BlueprintReader({ workspaceDir: dir }).load(), initial);
    assert.equal(initial.version, version);
    assert.equal(initial.overview, doc.overview);
    assert.deepEqual(initial.nodes, nodes);
    assert.deepEqual(readFileSync(store.blueprintPath), bytes);
    store.setOverview({ title: "新标题" });
    const saved = JSON.parse(readFileSync(store.blueprintPath, "utf8"));
    assert.equal(saved.version, version + 1);
    assert.equal(saved.title, "新标题");
    assert.equal(saved.overview, doc.overview);
    assert.deepEqual(saved.nodes, nodes);

    const backups = store.listBackups();
    assert.equal(backups.length, 1);
    const [{ backupPath, version: prior }] = backups;
    assert.equal(prior, version);
    assert.deepEqual(readFileSync(backupPath), bytes);
    const copy = join(dir, "isolated", "blueprint.json");
    guard.restoreBackupToIsolated(backupPath, copy);
    assert.deepEqual(readFileSync(copy), bytes);
    assert.throws(() => guard.restoreBackupToIsolated(backupPath, copy), /隔离/);
    assert.throws(() => guard.restoreBackupToIsolated(backupPath, store.blueprintPath), /隔离/);
    assert.equal(store.load().title, "新标题");
  });
}

isolated("独立读取器沿用工作区路径和蓝图校验，读取时不写入", (store, dir) => {
  for (const source of [dir, store.blueprintPath, { workspaceDir: dir }, { root: dir, filePath: store.blueprintPath }]) {
    const reader = new BlueprintReader(source);
    assert.equal(reader.workspaceDir, store.workspaceDir);
    assert.equal(reader.blueprintPath, store.blueprintPath);
    assert.equal(reader.previewPath, store.previewPath);
    assert.deepEqual(reader.load(), { version: 1, updatedAt: "", nodes: [] });
    assert.deepEqual(reader.loadLivePreview(), { currentVersionId: null, approvedVersionId: null, versions: [] });
  }
  assert.equal(existsSync(store.blueprintPath), false);
  assert.equal(existsSync(store.previewPath), false);

  const reader = new BlueprintReader({ workspaceDir: dir });
  const raw = JSON.stringify({
    version: 5, principles: ["  原则 ", "原则"], nodes: [
      { ...node, dependsOn: ["first", " other ", "other"], previewVersionId: " v1 ", status: "done" },
    ],
  });
  writeFileSync(store.blueprintPath, raw);
  assert.deepEqual(reader.load(), {
    version: 5, updatedAt: "", principles: ["原则"],
    nodes: [{ ...node, dependsOn: ["other"], previewVersionId: "v1" }],
  });
  assert.deepEqual(reader.load(), store.load());
  assert.equal(readFileSync(store.blueprintPath, "utf8"), raw);
  const damaged = JSON.stringify([{ id: "broken", title: "缺正文" }]);
  writeFileSync(store.blueprintPath, damaged);
  assert.throws(() => reader.load(), /蓝图节点缺少描述内容.*"broken"/);
  assert.equal(readFileSync(store.blueprintPath, "utf8"), damaged);
  assert.deepEqual(store.listBackups(), []);
});

isolated("独立验收按同一预览清单复查文件是否仍在，保留原版审批记录", (store, dir) => {
  const reader = new BlueprintReader({ workspaceDir: dir });
  const v1 = { versionId: "v1", filePath: "a.html", label: "初稿", registeredAt: "2026-12-24T00:00:00Z" };
  const v2 = { ...v1, versionId: "v2", filePath: join(dir, "b.html"), label: "送验" };
  const manifest = { currentVersionId: "v2", approvedVersionId: "v2", versions: [v1, v2] };
  const bytes = Buffer.from("\uFEFF" + JSON.stringify(manifest));
  mkdirSync(dirname(store.previewPath), { recursive: true });
  writeFileSync(store.previewPath, bytes);
  writeFileSync(join(dir, v1.filePath), "first");
  writeFileSync(v2.filePath, "second");
  assert.deepEqual(reader.loadLivePreview(), manifest);
  rmSync(v2.filePath);
  assert.deepEqual(reader.loadLivePreview(), { currentVersionId: "v1", approvedVersionId: null, versions: [v1] });
  assert.deepEqual(reader.loadLivePreview(), store.loadLivePreview());
  assert.deepEqual(reader.loadPreview(), manifest);
  assert.deepEqual(readFileSync(store.previewPath), bytes);
  assert.deepEqual(store.listBackups("preview"), []);
});

isolated("重复 BOM 或空格后的 BOM 仍为坏输入", (store) => {
  for (const prefix of ["\uFEFF\uFEFF", " \uFEFF"]) {
    const bytes = Buffer.from(prefix + JSON.stringify({ version: 7, nodes: [node] }));
    writeFileSync(store.blueprintPath, bytes);
    assert.equal(store.getNode(node.id), undefined);
    assert.throws(() => store.setOverview({ title: "不得覆盖" }), /JSON 已损坏/);
    assert.deepEqual(readFileSync(store.blueprintPath), bytes);
    assert.deepEqual(store.listBackups(), []);
  }
});

isolated("BOM 预览清单切换版本后保留原审批、全部版本和备份字节", (store) => {
  const manifest = {
    currentVersionId: "v1", approvedVersionId: "v1",
    versions: ["v1", "v2"].map(versionId => ({
      versionId, filePath: versionId + ".html", label: versionId, registeredAt: "2026-12-24T00:00:00Z",
    })),
  };
  const bytes = Buffer.from("\uFEFF" + JSON.stringify(manifest) + "\r\n");
  mkdirSync(dirname(store.previewPath), { recursive: true });
  writeFileSync(store.previewPath, bytes);
  assert.deepEqual(store.loadPreview(), manifest);
  assert.deepEqual(readFileSync(store.previewPath), bytes);
  store.managePreview({ op: "switch", versionId: "v2" });
  assert.deepEqual(store.loadPreview(), { ...manifest, currentVersionId: "v2" });
  const backups = store.listBackups("preview");
  assert.equal(backups.length, 1);
  assert.deepEqual(readFileSync(backups[0].backupPath), bytes);
});

isolated("首次移除旧节点时仍校验原件，保留其余节点", (store) => {
  const duplicate = JSON.stringify([node, node]);
  writeFileSync(store.blueprintPath, duplicate);
  assert.throws(() => store.removeNode(node.id),
    /蓝图含重复节点.*第 2 个节点.*"first".*本次未写入.*核对两节.*区分编号.*引用.*不会自动重命名或删除/);
  assert.equal(readFileSync(store.blueprintPath, "utf8"), duplicate);
  const old = JSON.stringify({ nodes: [node, { ...node, id: "second" }] });
  writeFileSync(store.blueprintPath, old);
  assert.equal(store.removeNode("second").removed, true);
  assert.deepEqual(store.load().nodes, [node]);
  assert.equal(store.load().version, 2);
  assert.equal(readFileSync(store.listBackups()[0].backupPath, "utf8"), old);
});

isolated("旧格式仅限已存文件，首次续写仍检查版本和节点数量", (store) => {
  const path = store.blueprintPath;
  const old = JSON.stringify([node]);
  writeFileSync(path, old);
  assert.throws(() => guard.writeJsonGuarded(path, [node]), /JSON 对象/);
  assert.throws(() => guard.writeJsonGuarded(path, { nodes: [node] }), /缺少蓝图版本号/);
  assert.throws(() => guard.writeJsonGuarded(path, { version: 0, nodes: [node] }),
    { code: "BLUEPRINT_VERSION_REGRESSION" });
  assert.throws(() => guard.writeJsonGuarded(path, { version: 2, nodes: [] }),
    { code: "BLUEPRINT_NODE_DROP_REGRESSION" });
  assert.equal(readFileSync(path, "utf8"), old);
  assert.deepEqual(store.listBackups(), []);
});

isolated("正文缺失时加载和改标题都指明受影响的节点，原件不变", (store) => {
  for (const id of ['second\n"section"', "x".repeat(100) + "不可见尾部"]) {
    const bytes = Buffer.from(JSON.stringify([node, { id, title: "未填正文" }]));
    writeFileSync(store.blueprintPath, bytes);
    for (const action of [() => store.load(), () => store.setOverview({ title: "新标题" })]) {
      assert.throws(action, (error) => {
        assert.match(error.message, /蓝图节点缺少描述内容/);
        assert.match(error.message, /仅改标题无效/);
        assert.ok(error.message.includes(JSON.stringify(id.length > 80 ? "x".repeat(79) + "…" : id)));
        assert.doesNotMatch(error.message, /[\r\n]|不可见尾部/);
        return true;
      });
      assert.deepEqual(readFileSync(store.blueprintPath), bytes);
      assert.deepEqual(store.listBackups(), []);
    }
  }
});

isolated("损坏、混写、重复或有无效版本的原件不可续写或还原", (store, dir) => {
  const copy = join(dir, "restored.json");
  for (const doc of [
    "{", {}, { nodes: null }, [{ id: "missing" }], [node, { ...node, id: " first " }],
    { nodes: [node], versions: [] }, { versions: [] },
    ...[null, "1", false, -1, 1.5].map(version => ({ version, nodes: [node] })),
  ]) {
    const bytes = typeof doc === "string" ? doc : JSON.stringify(doc);
    writeFileSync(store.blueprintPath, bytes);
    assert.throws(() => store.setOverview({ title: "不得覆盖" }));
    assert.equal(readFileSync(store.blueprintPath, "utf8"), bytes);
    assert.deepEqual(store.listBackups(), []);
    const backup = join(dir, "blueprint.v1.bak.json");
    writeFileSync(backup, bytes);
    assert.throws(() => guard.restoreBackupToIsolated(backup, copy));
    assert.equal(existsSync(copy), false);
  }
});

isolated("旧蓝图不得冒充预览清单", (store, dir) => {
  mkdirSync(dirname(store.previewPath), { recursive: true });
  const bytes = JSON.stringify([node]);
  writeFileSync(store.previewPath, bytes);
  assert.throws(() => guard.writeJsonGuarded(store.previewPath, { versions: [] }), /文件类型/);
  assert.equal(readFileSync(store.previewPath, "utf8"), bytes);
  const backup = join(dir, "versions.v1.bak.json");
  writeFileSync(backup, bytes);
  assert.throws(() => guard.restoreBackupToIsolated(backup, join(dir, "copy.json")), /文件类型/);
});
