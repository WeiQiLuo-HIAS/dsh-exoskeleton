import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MEMORY_SOURCE, readVaultDoc } from "./vault-docs.ts";

describe("legacy vault document reader", () => {
  let root: string, memory: string, dir: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "exo-vault-docs-"));
    memory = join(root, "memory");
    dir = join(root, "notes");
    mkdirSync(join(memory, "wiki"), { recursive: true });
    mkdirSync(dir);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("keeps CRLF and complete Unicode characters in a prefix, with a length usable for a full retry", () => {
    const mounts = [{ id: "notes", name: "资料", dir }];
    const raw = "甲".repeat(255) + "🧪\r\n乙";
    writeFileSync(join(dir, "README.md"), "\ufeff" + raw);
    const doc = readVaultDoc(mounts, memory, "notes", undefined, 256);
    expect(doc).toMatchObject({ path: "README.md", content: "甲".repeat(255), truncated: true, totalChars: raw.length });
    expect(readVaultDoc(mounts, memory, "notes", doc.path, doc.totalChars)).toMatchObject({ content: raw, truncated: false });
  });

  it("distinguishes an empty document from invalid UTF-8, a disabled mount, and an image asset", () => {
    const mount = { id: "notes", name: "资料", dir };
    writeFileSync(join(dir, "empty.txt"), "");
    writeFileSync(join(dir, "bad.txt"), Buffer.from([0xc3, 0x28]));
    writeFileSync(join(dir, "asset.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    expect(readVaultDoc([mount], memory, "notes", "empty.txt")).toMatchObject({ content: "", totalChars: 0 });
    expect(() => readVaultDoc([mount], memory, "notes", "bad.txt")).toThrow(/UTF-8/);
    expect(() => readVaultDoc([{ ...mount, enabled: false }], memory, "notes", "empty.txt")).toThrow(/停用/);
    expect(readVaultDoc([mount], memory, "notes", "asset.png").content).toContain("图片资产");
  });

  it("checks builtin.memory's allowed subtrees on the resolved file as well as the requested path", () => {
    const privateDir = join(memory, "internal");
    mkdirSync(privateDir);
    writeFileSync(join(privateDir, "settings.txt"), "private");
    writeFileSync(join(memory, "wiki", "ok.md"), "public");
    symlinkSync(privateDir, join(memory, "wiki", "shortcut"), process.platform === "win32" ? "junction" : "dir");
    expect(readVaultDoc([], memory, MEMORY_SOURCE, "wiki/ok.md").content).toBe("public");
    for (const path of ["wiki/../internal/settings.txt", "wiki\\..\\internal\\settings.txt", "wiki/shortcut/settings.txt"]) {
      expect(() => readVaultDoc([], memory, MEMORY_SOURCE, path)).toThrow(/越界|仅允许读取/);
    }
    symlinkSync(privateDir, join(dir, "outside"), process.platform === "win32" ? "junction" : "dir");
    expect(() => readVaultDoc([{ id: "notes", name: "资料", dir }], memory, "notes", "outside/settings.txt")).toThrow(/逃逸/);
  });
});
