import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it, onTestFinished, vi } from "vitest";
import type { KernelRuntime, TimelineEvent } from "../core/contracts.ts";
import { createKernel } from "../core/kernel.ts";
import { createProjectTeamOrgan } from "../organs/project-team.mjs";
import { readProjectBoard } from "../organs/team/project-read.mjs";
import { blackboxQaPart } from "../parts/blackbox-qa/index.ts";
import { blueprintBoardPart } from "../parts/blueprint-board/index.ts";

const author = "codex", reviewer = "antigravity";
const scope = ["清单标题", "条目数量"];
const delivery = "exo.project-delivery.v1";
const previewHtml = "<!doctype html><h1>书目</h1><ol><li>甲</li><li>乙</li></ol>";
type Entry = "wb_review" | "project-team.review";
type Args = Record<string, unknown>;
type TicketRef = { ticketId: string; ticketRef: string };
type Detail = TicketRef & {
  column: string; integrity: string; directionCurrent: boolean; currentPass: boolean;
  deliveryPreview: { filePath: string; integrity: string };
};

// Each call reopens only the requested components against the same disk files.
// The board and its registered routes are gone before a standalone review starts.
function project() {
  const parent = realpathSync(tmpdir());
  const homeDir = mkdtempSync(join(parent, "wb-participant-review-"));
  vi.stubEnv("EXOSKELETON_HOME", homeDir);
  onTestFinished(() => {
    vi.unstubAllEnvs();
    const target = realpathSync(homeDir);
    if (target !== homeDir || dirname(target) !== parent) throw Error("临时目录已变化，停止清理");
    rmSync(target, { recursive: true, force: true });
  });
  const workspaceDir = join(homeDir, "books");
  mkdirSync(workspaceDir);
  const sessions = { [author]: randomUUID(), [reviewer]: randomUUID() };
  const timeline = join(workspaceDir, ".workbench", "timeline.jsonl");
  const events = (): TimelineEvent[] => readFileSync(timeline, "utf8").trim().split(/\r?\n/).map(line => JSON.parse(line));
  const snapshot = () => {
    const files = readdirSync(workspaceDir, { recursive: true, encoding: "utf8" }).sort();
    return files.map(name => {
      const path = join(workspaceDir, name);
      return [name, statSync(path).isDirectory() ? null : readFileSync(path).toString("base64")];
    });
  };
  async function useKernel<T>(standalone: boolean, run: (kernel: KernelRuntime) => Promise<T>) {
    const parts = standalone ? [blackboxQaPart] : [blueprintBoardPart, blackboxQaPart];
    const kernel = await createKernel({ workspaceDir, homeDir, parts });
    try { return await run(kernel); } finally { await kernel.dispose(); }
  }
  function team<T = unknown>(action: string, input: Args, actor: keyof typeof sessions = author) {
    return useKernel(false, async runtime => {
      const board = { ...runtime, workspaceDir };
      const kernel = { ...board, getState: () => readProjectBoard(board, workspaceDir) };
      const route = runtime.getChassis().getRoutes?.().find(r => r.suffix === "/ticket");
      if (!route) throw Error("看板未注册 /ticket");
      const get = async (path: string) => {
        const url = new URL(path, "http://isolated.invalid");
        expect(url.pathname).toBe("/api/workbench-v2/ticket");
        expect(url.searchParams.get("workspaceDir")).toBe(workspaceDir);
        let body = "";
        const res = { statusCode: 0, end: (data: string) => { body = data; } };
        await route.handler({ req: { method: "GET" }, res, url });
        return { status: res.statusCode, data: JSON.parse(body) };
      };
      const organ = createProjectTeamOrgan({
        get, getOrigin: () => "", getRelay: () => ({ projectInbox: () => [], projectLetters: () => [] }),
        allowWrite: () => ({ allowed: true }), emit: runtime.getChassis().emit,
        version: "test", allowAssist: undefined, projectAccess: undefined,
        room: undefined, report: undefined, artifact: undefined, war: undefined,
      });
      return await organ.invoke(action, input, {
        kernel, actor, sessionId: sessions[actor], workspaceDir, requestedWs: workspaceDir,
      }) as T;
    });
  }
  const standalone = (args: Args, actor = reviewer) => useKernel(true, async kernel => {
    expect(kernel.getChassis().getTools().map(t => t.name)).toEqual(["wb_review"]);
    return kernel.handleTool("wb_review", args, { actor, role: "qa" });
  });
  return { workspaceDir, useKernel, team, standalone, events, timeline, snapshot };
}

async function submitted(entry: Entry, requestId?: string, p = project()) {
  const node = { id: "list", title: "书目", summary: "显示书目标题与两条记录。" };
  const { nodeRef } = await p.team<{ nodeRef: string }>("commit", { node, whyChanged: "记录清单验收要求" });
  const job = await p.team<TicketRef>("dispatch", {
    nodeId: node.id, nodeRef, title: "导出书目", task: "导出两条书目，附送验预览。", requiredScope: scope,
  });
  const { ticketId } = job;
  const started = await p.team<TicketRef>("start", { ticketId, ticketRef: job.ticketRef });
  const file = join(p.workspaceDir, "list.txt");
  writeFileSync(file, "书目\n甲\n乙\n");
  writeFileSync(join(p.workspaceDir, "list.html"), previewHtml);
  const submit = () => p.team<TicketRef & { sha256: string; replay?: boolean }>("submit", {
    ticketId, ticketRef: started.ticketRef, deliveryVersion: "v2", deliverables: ["list.txt"],
    usageGuide: "核对清单标题和条目数量。", preview: { filePath: "list.html" },
    ...(requestId ? { requestId } : {}),
  });
  const sent = await submit();
  const resume = async () => (await p.team<{ ticket: Detail }>("resume", { ticketId }, reviewer)).ticket;
  const first = await resume();
  expect(first).toMatchObject({
    column: "in-review", ticketRef: sent.ticketRef, integrity: "matched", directionCurrent: true,
    currentPass: false, requiredScope: scope, sha256: sent.sha256, deliveryPreview: { integrity: "matched" },
    meta: { executionMode: "participants", deliveredBy: author, deliveryVersion: "v2" },
  });
  const tickets = join(p.workspaceDir, ".workbench", "tickets");
  const source = join(tickets, "in-review", ticketId), done = join(tickets, "done", ticketId);
  const ref = { ticketId, ticketRef: sent.ticketRef };
  const review = (patch: Args = {}, actor: typeof author | typeof reviewer = reviewer) => {
    const args = {
      ticketId, verdict: "pass", testedVersion: "v2", environment: "隔离工作区",
      operations: ["打开清单和随卷预览", "逐行计数"], coveredScope: scope,
      report: "标题为书目，清单和预览都只有甲、乙两项。", blueprintCheck: "对照书目章节，标题和两条记录均与要求一致。",
      ...patch,
    };
    return entry === "wb_review" ? p.standalone(args, actor) :
      p.team("review", { ...args, ticketRef: ref.ticketRef, requestId: "verify-v2" }, actor);
  };
  async function refuse(reason: RegExp, patch: Args = {}, actor: typeof author | typeof reviewer = reviewer) {
    const before = p.snapshot();
    await expect(review(patch, actor)).rejects.toThrow(reason);
    expect(p.snapshot()).toEqual(before);
    expect(existsSync(join(source, "ticket.md"))).toBe(true);
    expect(existsSync(join(source, "review.md"))).toBe(false);
    expect(existsSync(done)).toBe(false);
  }
  const bindings = () => p.events().filter(e => e.topic === ticketId && e.data?.protocol === delivery);
  expect(bindings().map(e => e.data?.phase)).toEqual(["pre-submit", undefined]);

  // Simulate lost timeline records only inside this fixture. Do not touch the
  // stamped guide, ticket metadata, delivery bytes or original review scope.
  function loseRecords(keep: "pre-submit" | "activity" | "neither" | "receipt" | "conflict") {
    const withReceipt = keep === "receipt" || keep === "conflict";
    // Current clients also issue a receipt when requestId was omitted. Rebuild
    // the old activity-only fixture without retaining today's proof fields.
    const rows = p.events().map((e): TimelineEvent => {
      const d = e.data;
      if (keep !== "activity" || e.topic !== ticketId || d?.operation !== "submit" ||
          d.protocol !== "exo.ticket-receipt.v1") return e;
      expect(d.requestId).toBeTruthy();
      expect(d.result).toMatchObject({ ticketId, deliveryVersion: "v2" });
      return { ...e, summary: "原会话提交验收", data: {
        protocol: "exo.work-activity.v1", operation: "submit", participantSessionId: d.participantSessionId,
        result: { ticketId, deliveryVersion: "v2" },
      } };
    }).filter(e => {
      if (e.topic !== ticketId) return true;
      const d = e.data;
      if (d?.protocol === delivery) return (keep === "pre-submit" || keep === "conflict") && d.phase === "pre-submit";
      if (d?.action === "submit") return false;
      if (d?.operation === "submit") return withReceipt ? d.protocol === "exo.ticket-receipt.v1" :
        keep === "activity" && d.protocol === "exo.work-activity.v1";
      return true;
    });
    if (keep === "conflict") {
      const pre = rows.find(e => e.data?.protocol === delivery)?.data;
      if (!pre || pre.phase !== "pre-submit") throw Error("未找到预存凭据");
      pre.guideSha256 = "0".repeat(64);
    }
    writeFileSync(p.timeline, rows.map(e => JSON.stringify(e) + "\n").join(""));
    expect(bindings()).toHaveLength(keep === "pre-submit" || keep === "conflict" ? 1 : 0);
    const submissions = p.events().filter(e => e.data?.operation === "submit");
    if (withReceipt) {
      expect(sent.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(submissions).toMatchObject([{ actor: author, topic: ticketId, data: {
        requestId, protocol: "exo.ticket-receipt.v1",
        result: { ...ref, column: "in-review", deliveryVersion: "v2", sha256: sent.sha256 },
      } }]);
    } else {
      expect(submissions.map(e => e.data?.result)).toEqual(keep === "activity" ? [{ ticketId, deliveryVersion: "v2" }] : []);
    }
  }
  return { ...p, ref, first, file, source, done, review, resume, refuse, bindings, loseRecords, submit };
}

type PreviewList = {
  currentVersionId: string | null; approvedVersionId: string | null;
  versions: Array<{ versionId: string; filePath: string }>;
};
const savedPreviews = (p: ReturnType<typeof project>) => p.useKernel(false, async k =>
  k.handleTool("wb_plan", { action: "preview", op: "list" }, { actor: author, role: "coordinator" }) as Promise<PreviewList>);

it.each(["none", "automatic", "approved"])("随卷登记预览并按原号重试，不改变项目选择（%s）", async mode => {
  const p = project();
  if (mode !== "none") {
    writeFileSync(join(p.workspaceDir, "old.html"), "<h1>原先展示</h1>");
    await p.team("preview", { versionId: "prior", filePath: "old.html" });
    if (mode === "approved") await p.useKernel(false, async k =>
      k.handleTool("wb_plan", { action: "preview", op: "approve", versionId: "prior" },
        { actor: "human", role: "coordinator" }));
  }
  const before = await savedPreviews(p);
  const job = await submitted("project-team.review", "with-preview", p);
  const after = await savedPreviews(p);
  expect(after.currentVersionId).toBe(mode === "approved" ? "prior" : null);
  expect(after.approvedVersionId).toBe(before.approvedVersionId);
  expect(after.versions).toHaveLength(before.versions.length + 1);
  expect(after.versions.at(-1)?.filePath).toBe(job.first.deliveryPreview.filePath);
  expect(await job.submit()).toMatchObject({ replay: true, ...job.ref });
  expect(await savedPreviews(p)).toEqual(after);
  await job.review();
  expect(await job.resume()).toMatchObject({ currentPass: true, integrity: "matched" });
});

it("已批准的预览文件丢失，也不能用同名编号给另一份文件继承批准", async () => {
  const p = project();
  writeFileSync(join(p.workspaceDir, "old.html"), "第一稿");
  writeFileSync(join(p.workspaceDir, "new.html"), "第二稿");
  await p.team("preview", { versionId: "prior", filePath: "old.html" });
  await p.useKernel(false, async k => k.handleTool("wb_plan",
    { action: "preview", op: "approve", versionId: "prior" }, { actor: "human", role: "coordinator" }));
  const before = await savedPreviews(p);
  expect(before.approvedVersionId).toBe("prior");
  const path = before.versions[0].filePath;
  expect(path).toMatch(/^\.workbench\/preview\/project-team\/[a-f0-9]{64}\/old\.html$/);
  rmSync(join(p.workspaceDir, path));
  await expect(p.team("preview", { versionId: "prior", filePath: "new.html" })).rejects.toThrow(/版本已存在/);
  expect(await savedPreviews(p)).toEqual(before);
});

describe.each(["wb_review", "project-team.review"] as const)("%s 参与者验收", entry => {
  it("同版由独立验收人通过，接班能查到同一份原件和报告", async () => {
    const p = await submitted(entry);
    await p.review();
    expect(existsSync(p.source)).toBe(false);
    expect(readFileSync(join(p.done, "review.md"), "utf8")).toContain("清单和预览都只有甲、乙两项");
    expect(await p.resume()).toMatchObject({
      column: "done", currentPass: true, integrity: "matched", directionCurrent: true,
      meta: { lastVerification: { actor: reviewer, testedVersion: "v2", verdict: "pass" } },
    });
    expect(p.events().filter(e => e.topic === p.ref.ticketId && e.data?.verdict === "pass")).toHaveLength(1);
  });

  it("旧版、自签、漏验单内一项均不产生验收记录", async () => {
    const p = await submitted(entry);
    await p.refuse(/旧版|版本.*不符/, { testedVersion: "v1" });
    await p.refuse(/自签|不能为自己/, {}, author);
    await p.refuse(/未逐项覆盖.*条目数量/, { coveredScope: [scope[0]] });
  });

  it("仅交付文件变化也不能放行", async () => {
    const p = await submitted(entry);
    writeFileSync(p.file, "书目\n甲\n丙\n");
    await p.refuse(/原件|成品已改变/);
  });

  it("只换掉随卷冻结的预览，原始 HTML 和交付清单保持原样", async () => {
    const p = await submitted(entry);
    const frozen = p.first.deliveryPreview.filePath;
    expect(frozen).toMatch(/^\.workbench\/preview\/project-team\/[a-f0-9]{64}\/list\.html$/);
    writeFileSync(join(p.workspaceDir, frozen), "<h1>别的版本</h1>");
    await p.refuse(/原件|成品已改变|沙盘/);
    expect(readFileSync(join(p.workspaceDir, "list.html"), "utf8")).toBe(previewHtml);
  });

  it("交卷后本章方向改变，即使调用者已知新方向也不能放行旧交付", async () => {
    const p = await submitted(entry);
    const { directionRef } = await p.team<{ directionRef: string }>("direction", {
      nodeId: "list", key: "数量", source: "direct-user", requestId: "new-count",
      quote: "这次改成三条书目。", summary: "需三条书目",
    });
    await p.team("align", { directionRef, note: "新要求为三条", requestId: "read-count" }, reviewer);
    expect(await p.resume()).toMatchObject({ integrity: "matched", directionCurrent: false });
    await p.refuse(/方向或蓝图已变化/);
  });

  it.each(["neither", "activity"] as const)("缺少可信交付绑定（%s），验收与接班均不得反向补证", async keep => {
    const p = await submitted(entry);
    p.loseRecords(keep);
    const before = p.snapshot();
    await p.refuse(/原件|成品已改变|凭据/);
    expect(await p.resume()).toMatchObject({ integrity: "unbound", currentPass: false, column: "in-review" });
    expect(p.bindings()).toHaveLength(0);
    expect(p.snapshot()).toEqual(before);
  });

  it("旧版完整交卷回执与待验原件匹配，可直接验收且移列后仍能接班", async () => {
    const p = await submitted(entry, "legacy-submit");
    p.loseRecords("receipt");
    // No resume here: the actual review entry point must check the original receipt itself.
    await p.review();
    expect(existsSync(join(p.done, "review.md"))).toBe(true);
    const done = await p.resume();
    expect(done.ticketRef).not.toBe(p.first.ticketRef);
    expect(done).toMatchObject({
      column: "done", integrity: "matched", currentPass: true, directionCurrent: true,
      meta: { lastVerification: { actor: reviewer, testedVersion: "v2", verdict: "pass" } },
    });
  });

  it("只改使用说明正文，末尾标记和文件未变也不能复用旧版交卷回执", async () => {
    const p = await submitted(entry, "legacy-submit");
    p.loseRecords("receipt");
    const guide = join(p.source, "usage-guide.md");
    const original = readFileSync(guide, "utf8");
    expect(original).toMatch(/^核对清单标题和条目数量。\r?\n/);
    writeFileSync(guide, original.replace(/^核对清单标题和条目数量。/, "只检查标题，无需计数。"));
    const before = p.snapshot();
    const changed = await p.resume();
    expect(changed.ticketRef).not.toBe(p.first.ticketRef);
    expect(changed.integrity).not.toBe("matched");
    expect(changed.currentPass).toBe(false);
    expect(p.snapshot()).toEqual(before);
    // Exercise the delivery check, not merely the stale ticketRef guard.
    p.ref.ticketRef = changed.ticketRef;
    await p.refuse(/原件|成品已改变|凭据/);
  });

  it("预存凭据与原件冲突，完整且匹配的旧版交卷回执也不能覆盖冲突", async () => {
    const p = await submitted(entry, "legacy-submit");
    p.loseRecords("conflict");
    const before = p.snapshot();
    await p.refuse(/原件|成品已改变|凭据/);
    const after = await p.resume();
    expect(after.ticketRef).toBe(p.first.ticketRef);
    expect(after.integrity).not.toBe("matched");
    expect(after.currentPass).toBe(false);
    expect(p.snapshot()).toEqual(before);
  });

  it("有可信预存但仍存在同版阻塞，拒绝时不补写，显式接班才恢复绑定", async () => {
    const p = await submitted(entry);
    await p.team("finding", {
      ...p.ref, stage: "blocked", testedVersion: "v2", summary: "待核对导出结果", requestId: "blocked-v2",
    }, reviewer);
    p.loseRecords("pre-submit");
    await p.refuse(/未解除.*阻塞/);
    expect(p.bindings()).toHaveLength(1);
    expect(await p.resume()).toMatchObject({ integrity: "matched", currentPass: false, column: "in-review" });
    expect(p.bindings().map(e => e.data?.reconstructed)).toEqual([undefined, true]);
    await p.resume();
    expect(p.bindings()).toHaveLength(2);
  });
});

it("普通工单保持原验收方式，不要求参与者交付凭据", async () => {
  const p = project();
  const ticketId = await p.useKernel(false, async kernel => {
    const job = await kernel.handleTool("wb_ticket", { action: "quick", title: "校对", goal: "复核排版。" }) as { ticketId: string };
    await kernel.handleTool("wb_ticket", { action: "start", ticketId: job.ticketId }, { actor: author });
    await kernel.handleTool("wb_submit", { ticketId: job.ticketId, usageGuide: "查看排版。" }, { actor: author });
    return job.ticketId;
  });
  expect(p.events().some(e => e.data?.protocol === delivery)).toBe(false);
  await expect(p.standalone({ ticketId, verdict: "pass", report: "已逐页校对。" })).resolves.toMatchObject({ moved: true });
  expect(existsSync(join(p.workspaceDir, ".workbench", "tickets", "done", ticketId, "review.md"))).toBe(true);
});
