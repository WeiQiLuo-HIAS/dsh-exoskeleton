/** Blackbox review validation, markdown serialization, and blueprint check gate. */
import { existsSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { ToolParamSpec } from "../../core/contracts.ts";

export type Verdict = "pass" | "fail" | "blocked";

export interface BlackboxReviewInput {
  verdict: Verdict;
  missingBlocks?: string[];
  report: string;
  blueprintCheck?: string;
  evidenceImages?: string[];
}

export type BlackboxReview = {
  verdict: Verdict;
  missingBlocks: string[];
  report: string;
};

function normalizeMissingBlocks(value: unknown): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error("missingBlocks must be an array of strings.");
  return value.map((entry, index) => {
    if (typeof entry !== "string") throw new Error(`missingBlocks[${index}] must be a string.`);
    return entry;
  });
}

export function validateVerdict(input: BlackboxReviewInput): BlackboxReview {
  if (!input || typeof input !== "object") throw new Error("Review input must be an object.");
  const { verdict } = input;
  if (verdict !== "pass" && verdict !== "fail" && verdict !== "blocked") {
    throw new Error(`Invalid verdict ${JSON.stringify(verdict)}: expected "pass", "fail", or "blocked".`);
  }
  if (typeof input.report !== "string" || input.report.trim().length === 0) {
    throw new Error("Review report must be a non-empty user-facing narrative.");
  }
  const missingBlocks = normalizeMissingBlocks(input.missingBlocks);
  if (verdict === "pass" && missingBlocks.length > 0) {
    throw new Error(
      `Cannot mark review as "pass" when missingBlocks is non-empty (${missingBlocks.join(", ")}): ` +
        "untested core paths must block a pass verdict.",
    );
  }
  return { verdict, missingBlocks, report: input.report };
}

export function formatReviewMarkdown(
  input: BlackboxReviewInput | Verdict,
  missingBlocks?: string[],
  report = "",
): string {
  const review = validateVerdict(
    typeof input === "string" ? { verdict: input, missingBlocks, report } : input,
  );
  return `verdict: ${review.verdict}\nmissing_blocks: ${JSON.stringify(review.missingBlocks)}\n\n${review.report}`;
}

const REVIEW_RE =
  /^(?:\uFEFF)?verdict:[ \t]*(pass|fail|blocked)[ \t]*\r?\nmissing_blocks:[ \t]*([^\r\n]*)\r?\n\r?\n([\s\S]*)$/;

export function parseReviewMarkdown(content: string): BlackboxReview {
  if (typeof content !== "string") throw new Error("review.md content must be a string.");
  const match = REVIEW_RE.exec(content);
  if (!match) {
    throw new Error(
      'Invalid review.md: expected "verdict: ..." and "missing_blocks: ..." lines, a blank line, then the full report.',
    );
  }
  let missingBlocks: unknown;
  try {
    missingBlocks = JSON.parse(match[2]);
  } catch {
    throw new Error(`Invalid missing_blocks JSON in review.md: ${match[2]}`);
  }
  return validateVerdict({
    verdict: match[1] as Verdict,
    missingBlocks: missingBlocks as string[],
    report: match[3],
  });
}

export function readTicketMeta(ticketDir: string): Record<string, unknown> | undefined {
  const metaPath = join(ticketDir, "meta.json");
  if (!existsSync(metaPath)) return undefined;
  try {
    const parsed = JSON.parse(readFileSync(metaPath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

export function requireBlueprintCheckWhenCommitted(
  workspaceDir: string,
  meta: Record<string, unknown> | undefined,
  verdict: Verdict,
  blueprintCheck: string,
): void {
  if (verdict !== "pass") return;
  const nodeId = typeof meta?.nodeId === "string" ? meta.nodeId.trim() : "";
  if (!nodeId) return;
  const bpPath = join(workspaceDir, ".workbench", "blueprint.json");
  if (!existsSync(bpPath)) return;
  try {
    const bp = JSON.parse(readFileSync(bpPath, "utf8")) as { nodes?: Array<{ id?: string }> };
    const hasCommitted = Array.isArray(bp?.nodes) && bp.nodes.some((n) => n?.id === nodeId);
    if (hasCommitted && blueprintCheck.trim().length < 10) {
      throw new Error(
        `工单关联了定稿蓝图章节 "${nodeId}"，判 "pass" 前必须填写至少 10 字的 blueprintCheck（对照蓝图核查无滑坡降级及尚缺拼图）。`,
      );
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("blueprintCheck")) throw err;
  }
}

export function normalizeEvidenceImages(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new Error("evidenceImages must be an array of strings.");
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < value.length; i += 1) {
    const entry = value[i];
    if (typeof entry !== "string") throw new Error(`evidenceImages[${i}] must be a string.`);
    const clean = entry.trim();
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function buildFullReviewReport(
  baseReport: string,
  blueprintCheck: string,
  evidenceImages: string[],
): string {
  let out = baseReport;
  if (blueprintCheck) {
    out = `${out}\n\n## 蓝图滑坡核查与缺口评估\n\n${blueprintCheck}`;
  }
  if (evidenceImages.length > 0) {
    out = `${out}\n\n## 视觉核验证据\n\n${evidenceImages.map((img) => `- ${img}`).join("\n")}`;
  }
  return out;
}

export function renameWithRetry(src: string, dest: string): void {
  for (let i = 0; i < 6; i += 1) {
    try {
      renameSync(src, dest);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if ((code === "EPERM" || code === "EBUSY" || code === "EACCES") && i < 5) {
        const end = Date.now() + 25;
        while (Date.now() < end) { /* short backoff */ }
        continue;
      }
      throw err;
    }
  }
}

export const WB_REVIEW_PARAMETERS: Record<string, ToolParamSpec> = {
  ticketId: { type: "string", description: "待验收工单 ID（位于 .workbench/tickets/in-review/ 下）。", required: true },
  verdict: { type: "string", description: '验收结论：仅允许 "pass"、"fail" 或 "blocked"。', required: true },
  missingBlocks: { type: "array", description: "尚未实际跑通的核心路径列表；非空时严禁判 pass。", items: { type: "string" } },
  report: { type: "string", description: "真实用户视角的完整体验与问题复现报告（严禁截断）。", required: true },
  blueprintCheck: {
    type: "string",
    description: "对照定稿蓝图核查工单是否存在滑坡降级，以及蓝图还缺哪些拼图。",
  },
  evidenceImages: {
    type: "array",
    description: "可选：视觉盲审通过 read_image 核验过的关键截图/渲染图路径列表。",
    items: { type: "string" },
  },
  lesson: { type: "string", description: "可选的跨工单可复用经验教训脉冲。" },
};
