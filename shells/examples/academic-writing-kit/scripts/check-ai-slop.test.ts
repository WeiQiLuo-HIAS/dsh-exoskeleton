import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeText, computeCorpusBaseline } from "./check-ai-slop.mjs";

describe("academic-writing-kit: check-ai-slop", () => {
  it("flags tier-1 slop, translationese, em-dash, long Chinese parens, degree split and exclamation", () => {
    const dirty = [
      "值得注意的是，该方案实现了底物活化与成键过程的时空解耦——并在室温下展现出优异的台面稳定特性！",
      "我们随后调整了溶剂比例（这里之所以调换溶剂是因为前期尝试的几种极性溶剂均容易导致副反应加剧且后处理难以分离纯化），并在 0 °C 条件下反应。",
    ].join("\n\n");

    const res = analyzeText(dirty, { genre: "prose" });
    expect(res.metrics.tier1SlopCount).toBeGreaterThanOrEqual(1);
    expect(res.metrics.translationeseCount).toBeGreaterThanOrEqual(3);
    expect(res.metrics.emDashCount).toBe(1);
    expect(res.metrics.longParenCount).toBe(1);
    expect(res.metrics.degreeSplitCount).toBe(1);
    expect(res.metrics.exclamationCount).toBe(1);
    expect(res.metrics.issueCount).toBeGreaterThanOrEqual(8);
  });

  it("reports zero hard issues for clean academic Chinese prose", () => {
    const clean = [
      "将活化与偶联分为两步进行后，温和的催化条件能够较好地兼容酸敏感保护基，目标底物也可以顺利发生反应。实验在 0\u00a0℃ 下投料，随后缓慢升至室温，两小时内原料转化完全。",
      "与传统强碱条件相比，该方法操作简便，副反应较少，适合处理对酸碱较为敏感的多官能团底物。后续工作将进一步考察立体选择性的调控规律。",
    ].join("\n\n");

    const res = analyzeText(clean, { genre: "prose" });
    expect(res.metrics.issueCount).toBe(0);
    expect(res.metrics.emDashCount).toBe(0);
    expect(res.metrics.longParenCount).toBe(0);
    expect(res.metrics.degreeSplitCount).toBe(0);
  });

  it("computes corpus style baseline while ignoring README.md", () => {
    const dir = mkdtempSync(join(tmpdir(), "exo-corpus-"));
    try {
      writeFileSync(join(dir, "README.md"), "这是一份说明文档，不应该被计入语料统计。", "utf8");
      writeFileSync(
        join(dir, "sample1.md"),
        "我们在低温条件下考察了溶剂对反应收率的影响。实验表明，醚类溶剂能够有效抑制副反应，目标产物以较高收率分离得到。\n\n但是，当底物空间位阻增大时，反应速率明显下降。因此，我们改用配体调控催化活性，最终获得满意结果。",
        "utf8"
      );
      const base = computeCorpusBaseline(dir);
      expect(base.fileCount).toBe(1);
      expect(base.totalChars).toBeGreaterThan(60);
      expect(base.sentenceMedian).toBeGreaterThan(15);
      expect(base.clauseMedian).toBeGreaterThan(5);
      expect(base.connectors["我们"].count).toBe(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("ships a valid workflow-loop definition for academic-polishing-loop", () => {
    const wfPath = resolve(
      process.cwd(),
      "shells/examples/workflows/academic-polishing-loop.json"
    );
    const wf = JSON.parse(readFileSync(wfPath, "utf8"));
    expect(wf.schemaVersion).toBe(1);
    expect(wf.id).toBe("academic-polishing-loop");
    expect(wf.domain).toBe("academic-writing");
    expect(Array.isArray(wf.steps)).toBe(true);
    expect(wf.steps.some((s: { kind: string }) => s.kind === "human_gate")).toBe(true);
    expect(wf.stopRule?.metricKey).toBe("issueCount");
  });
});
