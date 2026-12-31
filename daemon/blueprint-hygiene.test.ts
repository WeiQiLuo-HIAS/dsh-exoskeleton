import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { KernelRuntime, TimelineEvent } from "../core/contracts.ts";
import { createKernel } from "../core/kernel.ts";
import { createOrganDispatcher } from "./server-organ-dispatcher.mjs";
import { executeEnhancedWbPlan } from "./plan-shortcuts.mjs";
import {
  BlueprintStore,
  blueprintBoardPart,
  type CleanupDraftsResult,
  type PreviewState,
  type RetireTicketsResult,
  type TicketMeta,
  type TicketSnapshot,
} from "../parts/blueprint-board/index.ts";
import { projectPendingQuestions } from "../parts/blueprint-board/ticket-questions.ts";
import { collectOpenDrafts } from "../parts/blueprint-board/preview-route.ts";

const tempDirs: string[] = [];
const kernels: KernelRuntime[] = [];

const makeTemp = (): string => {
  const dir = mkdtempSync(join(tmpdir(), "wb-hygiene-"));
  tempDirs.push(dir);
  return dir;
};

const makeKernel = async (dir: string): Promise<KernelRuntime> => {
  const kernel = await createKernel({
    workspaceDir: dir,
    timelinePath: join(dir, "timeline.jsonl"),
    parts: [blueprintBoardPart],
  });
  kernels.push(kernel);
  return kernel;
};

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;

afterEach(async () => {
  while (kernels.length > 0) await kernels.pop()!.dispose();
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("wb_ticket retire / archive / close", () => {
  it("retires single and batch non-done tickets into archived/, never into done/, auto-resolves linked pending questions, and prevents nextId collisions", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    const ticketsRoot = join(dir, ".workbench", "tickets");
    const retiredEvents: unknown[] = [];
    kernel.getChassis().on("ticket.retired", (payload) => retiredEvents.push(payload));

    // Create 4 tickets across backlog, in-progress, in-review, and done (via skipQa)
    const t1 = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "旧待派任务", goal: "已被新方案取代" },
      { actor: "coordinator" },
    )) as TicketMeta;
    const t2 = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "旧施工任务", goal: "进行中作废" },
      { actor: "coordinator" },
    )) as TicketMeta;
    await kernel.handleTool("wb_ticket", { action: "start", ticketId: t2.ticketId }, { actor: "worker.dev" });

    const t3 = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "旧待验任务", goal: "待验阶段作废" },
      { actor: "coordinator" },
    )) as TicketMeta;
    await kernel.handleTool("wb_ticket", { action: "start", ticketId: t3.ticketId }, { actor: "worker.dev" });
    await kernel.handleTool(
      "wb_submit",
      { ticketId: t3.ticketId, usageGuide: "旧版本交付说明" },
      { actor: "worker.dev", role: "worker" },
    );

    const t4Done = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "已结单任务", goal: "免 QA 直结", skipQa: true },
      { actor: "coordinator" },
    )) as TicketMeta;
    await kernel.handleTool(
      "wb_submit",
      { ticketId: t4Done.ticketId, usageGuide: "已验收结单" },
      { actor: "worker.dev", role: "worker" },
    );

    // Attach pending questions: one linked to t2 (with an older artifactVersion), one unrelated
    const linkedQ = (await kernel.handleTool(
      "wb_ticket",
      {
        action: "defer",
        topic: "legacy-q",
        question: "旧施工任务的配色怎么定？",
        ticketId: t2.ticketId,
        artifactVersion: "v-old-1",
      },
      { actor: "coordinator" },
    )) as { questionId: string };
    const unrelatedQ = (await kernel.handleTool(
      "wb_ticket",
      {
        action: "defer",
        topic: "active-q",
        question: "新主线的部署策略？",
      },
      { actor: "coordinator" },
    )) as { questionId: string };

    // Single retire via alias "archive"
    const r1 = (await kernel.handleTool(
      "wb_ticket",
      {
        action: "archive",
        ticketId: t1.ticketId,
        reason: "已被重构方案取代",
        supersededBy: "plan-v2",
      },
      { actor: "project-lead" },
    )) as RetireTicketsResult;

    expect(r1.ok).toBe(true);
    expect(r1.retired).toEqual([t1.ticketId]);
    expect(r1.retiredCount).toBe(1);
    expect(existsSync(join(ticketsRoot, "archived", t1.ticketId, "meta.json"))).toBe(true);
    expect(existsSync(join(ticketsRoot, "backlog", t1.ticketId))).toBe(false);
    expect(existsSync(join(ticketsRoot, "done", t1.ticketId))).toBe(false);

    const archivedMeta1 = readJson<TicketMeta>(join(ticketsRoot, "archived", t1.ticketId, "meta.json"));
    expect(archivedMeta1).toMatchObject({
      ticketId: t1.ticketId,
      retiredBy: "project-lead",
      retiredReason: "已被重构方案取代",
      supersededBy: "plan-v2",
      retiredFrom: "backlog",
      ticketPath: `.workbench/tickets/archived/${t1.ticketId}/ticket.md`,
    });
    expect(archivedMeta1.retiredAt).toBeTruthy();

    // Batch retire t2 (in-progress) and t3 (in-review) via "retire"
    const r2 = (await kernel.handleTool(
      "wb_ticket",
      {
        action: "retire",
        ticketIds: [t2.ticketId, t3.ticketId],
        reason: "合并为新版单轨实施",
      },
      { actor: "project-lead" },
    )) as RetireTicketsResult;

    expect(r2.retired).toEqual([t2.ticketId, t3.ticketId]);
    expect(r2.retiredCount).toBe(2);
    expect(r2.resolvedQuestionIds).toEqual([linkedQ.questionId]);
    expect(existsSync(join(ticketsRoot, "archived", t2.ticketId, "meta.json"))).toBe(true);
    expect(existsSync(join(ticketsRoot, "archived", t3.ticketId, "meta.json"))).toBe(true);
    expect(existsSync(join(ticketsRoot, "done", t2.ticketId))).toBe(false);
    expect(existsSync(join(ticketsRoot, "done", t3.ticketId))).toBe(false);

    const archivedMeta2 = readJson<TicketMeta>(join(ticketsRoot, "archived", t2.ticketId, "meta.json"));
    const archivedMeta3 = readJson<TicketMeta>(join(ticketsRoot, "archived", t3.ticketId, "meta.json"));
    expect(archivedMeta2.retiredFrom).toBe("in-progress");
    expect(archivedMeta3.retiredFrom).toBe("in-review");

    // Linked pending question was auto-closed; unrelated question remains open
    const pendingAfter = projectPendingQuestions(kernel.getChassis().timeline);
    expect(pendingAfter.map((q) => q.questionId)).toEqual([unrelatedQ.questionId]);
    const decisionEvents = kernel
      .getChassis()
      .timeline.readAll()
      .filter((ev) => ev.kind === "decision" && ev.data?.questionId === linkedQ.questionId);
    expect(decisionEvents).toHaveLength(1);
    expect(String(decisionEvents[0].data?.answer)).toContain("关联工单已归档收口：合并为新版单轨实施");

    // Events emitted
    expect(retiredEvents).toHaveLength(2);
    expect(retiredEvents[1]).toMatchObject({
      ticketIds: [t2.ticketId, t3.ticketId],
      reason: "合并为新版单轨实施",
      actor: "project-lead",
      resolvedQuestionIds: [linkedQ.questionId],
    });

    // Snapshot preserves columns compatibility, counts archivedCount separately, and never leaks archived tickets into active columns
    const snap = (await kernel.handleTool("wb_ticket", { action: "snapshot" }, { actor: "coordinator" })) as TicketSnapshot;
    expect(snap.columns.backlog).toEqual([]);
    expect(snap.columns.inProgress).toEqual([]);
    expect(snap.columns.inReview).toEqual([]);
    expect(snap.columns.done.map((c) => c.ticketId)).toEqual([t4Done.ticketId]);
    expect(snap.archivedCount).toBe(3);

    // Refuses touching done column (explicit id or columns filter) and refuses empty filter
    await expect(
      kernel.handleTool("wb_ticket", { action: "retire", ticketId: t4Done.ticketId }, { actor: "coordinator" }),
    ).rejects.toThrow(/done/);
    await expect(
      kernel.handleTool("wb_ticket", { action: "retire", columns: ["done"] }, { actor: "coordinator" }),
    ).rejects.toThrow(/done/);
    await expect(
      kernel.handleTool("wb_ticket", { action: "retire" }, { actor: "coordinator" }),
    ).rejects.toThrow(/筛选条件|ticketId/);
    expect(existsSync(join(ticketsRoot, "done", t4Done.ticketId, "meta.json"))).toBe(true);

    // Idempotent skip when retiring an already archived ticket
    const rIdempotent = (await kernel.handleTool(
      "wb_ticket",
      { action: "close", ticketId: t1.ticketId },
      { actor: "coordinator" },
    )) as RetireTicketsResult;
    expect(rIdempotent.retiredCount).toBe(0);
    expect(rIdempotent.skipped).toEqual([{ ticketId: t1.ticketId, reason: "already_archived" }]);

    // nextId scans archived/ too: even if the highest ticket is retired, new ticket gets next number without collision
    const t5 = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "新工单", goal: "验证编号递增" },
      { actor: "coordinator" },
    )) as TicketMeta;
    expect(t5.ticketId).toBe("T-0005");
    await kernel.handleTool("wb_ticket", { action: "retire", ticketId: t5.ticketId }, { actor: "coordinator" });
    const t6 = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "再新工单", goal: "绝不与 archived/T-0005 撞号" },
      { actor: "coordinator" },
    )) as TicketMeta;
    expect(t6.ticketId).toBe("T-0006");
  });

  it("filters tickets by columns and olderThanIso without touching newer tickets or done/", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    const ticketsRoot = join(dir, ".workbench", "tickets");

    const oldBacklog = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "陈年待派", goal: "old" },
      { actor: "coordinator" },
    )) as TicketMeta;
    const newBacklog = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "刚建待派", goal: "new" },
      { actor: "coordinator" },
    )) as TicketMeta;
    const oldInProgress = (await kernel.handleTool(
      "wb_ticket",
      { action: "quick", title: "陈年施工", goal: "old-ip" },
      { actor: "coordinator" },
    )) as TicketMeta;
    await kernel.handleTool("wb_ticket", { action: "start", ticketId: oldInProgress.ticketId }, { actor: "worker.dev" });

    // Backdate createdAt on oldBacklog and oldInProgress
    for (const [col, id] of [["backlog", oldBacklog.ticketId], ["in-progress", oldInProgress.ticketId]] as const) {
      const metaPath = join(ticketsRoot, col, id, "meta.json");
      const meta = readJson<TicketMeta>(metaPath);
      meta.createdAt = "2025-01-10T00:00:00.000Z";
      writeFileSync(metaPath, JSON.stringify(meta, null, 2), "utf8");
    }

    const res = (await kernel.handleTool(
      "wb_ticket",
      {
        action: "retire",
        columns: ["backlog"],
        olderThanIso: "2025-06-01T00:00:00.000Z",
        reason: "清理半年以前积压待派单",
      },
      { actor: "coordinator" },
    )) as RetireTicketsResult;

    expect(res.retired).toEqual([oldBacklog.ticketId]);
    expect(existsSync(join(ticketsRoot, "archived", oldBacklog.ticketId))).toBe(true);
    expect(existsSync(join(ticketsRoot, "backlog", newBacklog.ticketId))).toBe(true);
    expect(existsSync(join(ticketsRoot, "in-progress", oldInProgress.ticketId))).toBe(true);
  });
});

describe("wb_plan cleanup_drafts / discard_drafts", () => {
  it("supports filtering by draftIds, topic, beforeIso, and all:true while rejecting unfiltered calls and preserving unadopt_draft", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    const draftedEvents: unknown[] = [];
    kernel.getChassis().on("plan.drafted", (payload) => draftedEvents.push(payload));

    const d1 = (await kernel.handleTool(
      "wb_plan",
      { action: "draft", topic: "ui", summary: "旧版配色草案 A" },
      { actor: "coordinator" },
    )) as TimelineEvent;
    const d2 = (await kernel.handleTool(
      "wb_plan",
      { action: "draft", topic: "ui", summary: "旧版配色草案 B" },
      { actor: "coordinator" },
    )) as TimelineEvent;
    const d3 = (await kernel.handleTool(
      "wb_plan",
      { action: "draft", topic: "api", summary: "接口缓存草案" },
      { actor: "coordinator" },
    )) as TimelineEvent;

    // Wait briefly so d4 has a strictly newer timestamp than cutoff
    await new Promise((r) => setTimeout(r, 25));
    const cutoffIso = new Date().toISOString();
    await new Promise((r) => setTimeout(r, 25));

    const d4 = (await kernel.handleTool(
      "wb_plan",
      { action: "draft", topic: "api", summary: "最新接口鉴权草案" },
      { actor: "coordinator" },
    )) as TimelineEvent;
    const d5 = (await kernel.handleTool(
      "wb_plan",
      { action: "draft", topic: "docs", summary: "文档结构想法" },
      { actor: "coordinator" },
    )) as TimelineEvent;

    // Guard against accidental full wipe
    await expect(
      kernel.handleTool("wb_plan", { action: "cleanup_drafts" }, { actor: "coordinator" }),
    ).rejects.toThrow(/all: true|筛选|draftIds/);

    // 1. Batch close by draftIds (single decision event)
    const beforeTimelineLen = kernel.getChassis().timeline.readAll().length;
    const c1 = (await kernel.handleTool(
      "wb_plan",
      { action: "cleanup_drafts", draftIds: [d1.id, d2.id], reason: "UI 方案已定稿" },
      { actor: "project-lead" },
    )) as CleanupDraftsResult;

    expect(c1.ok).toBe(true);
    expect(c1.closedCount).toBe(2);
    expect(c1.closedDraftIds).toEqual([d1.id, d2.id]);
    expect(c1.remainingOpenCount).toBe(3);
    expect(c1.event?.kind).toBe("decision");
    expect(c1.event?.data).toMatchObject({
      discarded: true,
      batchCleanup: true,
      closedDraftIds: [d1.id, d2.id],
      reason: "UI 方案已定稿",
    });
    expect(kernel.getChassis().timeline.readAll().length).toBe(beforeTimelineLen + 1);

    // Idempotent repeat returns closedCount: 0 and appends no extra event
    const c1Repeat = (await kernel.handleTool(
      "wb_plan",
      { action: "cleanup_drafts", draftIds: [d1.id, d2.id] },
      { actor: "project-lead" },
    )) as CleanupDraftsResult;
    expect(c1Repeat).toEqual({
      ok: true,
      closedCount: 0,
      closedDraftIds: [],
      remainingOpenCount: 3,
    });
    expect(kernel.getChassis().timeline.readAll().length).toBe(beforeTimelineLen + 1);

    // Single unadopt_draft reopens only d1, leaving d2 closed
    const reopened = (await kernel.handleTool(
      "wb_plan",
      { action: "unadopt_draft", draftId: d1.id },
      { actor: "human" },
    )) as { reopened: boolean; draftId: string; mode: string };
    expect(reopened.reopened).toBe(true);
    expect(reopened.mode).toBe("discard");
    expect(collectOpenDrafts(kernel.getChassis().timeline).map((d) => d.id)).toEqual([d1.id, d3.id, d4.id, d5.id]);

    // 2. Cleanup by topic + beforeIso (only d3 matches topic="api" && recordedAt < cutoffIso)
    const c2 = (await kernel.handleTool(
      "wb_plan",
      { action: "discard_drafts", topic: "api", beforeIso: cutoffIso, reason: "清理早期接口想法" },
      { actor: "coordinator" },
    )) as CleanupDraftsResult;
    expect(c2.closedDraftIds).toEqual([d3.id]);
    expect(c2.remainingOpenCount).toBe(3);

    // 3. discard_draft with draftIds delegates cleanly to batch cleanup
    const c3 = (await kernel.handleTool(
      "wb_plan",
      { action: "discard_draft", draftIds: [d1.id, d4.id], reason: "合并丢弃" },
      { actor: "coordinator" },
    )) as CleanupDraftsResult;
    expect(c3.closedCount).toBe(2);
    expect(c3.closedDraftIds).toEqual([d1.id, d4.id]);
    expect(c3.remainingOpenCount).toBe(1);

    // 4. Cleanup remaining with all: true
    const c4 = (await kernel.handleTool(
      "wb_plan",
      { action: "cleanup_drafts", all: true, reason: "阶段收尾清空草稿箱" },
      { actor: "coordinator" },
    )) as CleanupDraftsResult;
    expect(c4.closedDraftIds).toEqual([d5.id]);
    expect(c4.remainingOpenCount).toBe(0);
    expect(collectOpenDrafts(kernel.getChassis().timeline)).toEqual([]);

    // plan.drafted cleanup events fired
    expect(draftedEvents.some((e: any) => e?.kind === "cleanup" && e?.closedCount === 2)).toBe(true);
  });
});

describe("wb_plan preview remove, prune, and register deduplication", () => {
  const createPreviewFiles = (dir: string, count: number): string[] => {
    const paths: string[] = [];
    const base = join(dir, ".workbench", "preview");
    mkdirSync(base, { recursive: true });
    for (let i = 1; i <= count; i += 1) {
      const rel = `.workbench/preview/v${i}.html`;
      writeFileSync(join(dir, rel), `<h1>Version ${i}</h1>`, "utf8");
      paths.push(rel);
    }
    return paths;
  };

  it("deduplicates same label+filePath on register without explicit versionId, while preserving explicit versionId semantics and replaceSameLabel override", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    const files = createPreviewFiles(dir, 3);

    // Repeated registrations without explicit versionId + same label + same filePath update in-place
    const r1 = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", filePath: files[0], label: "闲鱼配图包" },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };
    const rOther = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", filePath: files[1], label: "详情页原型" },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };
    const r2 = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", filePath: files[0], label: "闲鱼配图包" },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };
    const r3 = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", filePath: files[0], label: "闲鱼配图包" },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };

    expect(r1.totalVersions).toBe(1);
    expect(rOther.totalVersions).toBe(2);
    expect(r2.totalVersions).toBe(2);
    expect(r3.totalVersions).toBe(2);
    expect(r2.versionId).toBe(r1.versionId);
    expect(r3.versionId).toBe(r1.versionId);

    const store = new BlueprintStore(dir);
    // Moved to tail so it stays the latest
    expect(store.loadPreview().versions.map((v) => v.label)).toEqual(["详情页原型", "闲鱼配图包"]);

    // Explicit different versionId without replaceSameLabel still creates a new entry (backward compatibility)
    const rExplicit = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", versionId: "explicit-v2", filePath: files[0], label: "闲鱼配图包" },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };
    expect(rExplicit.versionId).toBe("explicit-v2");
    expect(rExplicit.totalVersions).toBe(3);

    // replaceSameLabel: true updates the latest same-label entry in-place even with a new filePath
    const rReplaced = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "register", filePath: files[2], label: "详情页原型", replaceSameLabel: true },
      { actor: "coordinator" },
    )) as { versionId: string; totalVersions: number };
    expect(rReplaced.totalVersions).toBe(3);
    expect(rReplaced.versionId).toBe(rOther.versionId);
    const afterReplace = store.loadPreview().versions;
    expect(afterReplace.at(-1)).toMatchObject({
      versionId: rOther.versionId,
      label: "详情页原型",
      filePath: files[2],
    });
  });

  it("removes and prunes 10+ preview versions cleanly via backupGuard without regression error and NEVER deletes source files on disk", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    const files = createPreviewFiles(dir, 12);
    const updatedEvents: any[] = [];
    kernel.getChassis().on("preview.updated", (ev) => updatedEvents.push(ev));

    // Register 12 versions (including duplicate labels "闲鱼配图包" and one approved old version)
    for (let i = 0; i < 12; i += 1) {
      const label = i < 3 ? "闲鱼配图包" : `版次-${i + 1}`;
      await kernel.handleTool(
        "wb_plan",
        { action: "preview", op: "register", versionId: `v-${i + 1}`, filePath: files[i], label },
        { actor: "coordinator" },
      );
    }
    await kernel.handleTool("wb_plan", { action: "preview", op: "approve", versionId: "v-1" }, { actor: "human" });
    await kernel.handleTool("wb_plan", { action: "preview", op: "switch", versionId: "v-10" }, { actor: "coordinator" });

    // Prune with dedupeByLabel + keepLatest: 2 + keepVersionIds: ["v-5"] (>50% drop must pass backupGuard!)
    const pruned = (await kernel.handleTool(
      "wb_plan",
      {
        action: "preview",
        op: "prune",
        dedupeByLabel: true,
        keepLatest: 2,
        keepVersionIds: ["v-5"],
        reason: "精简到定稿版、收藏版和最新两版",
      },
      { actor: "project-lead" },
    )) as {
      ok: boolean;
      removedCount: number;
      totalVersions: number;
      currentVersionId: string | null;
      approvedVersionId: string | null;
    };

    expect(pruned.ok).toBe(true);
    // Kept: v-1 (approved, preserved by dedupeByLabel & !includeApproved), v-5 (keepVersionIds), v-11 & v-12 (keepLatest: 2)
    expect(pruned.totalVersions).toBe(4);
    expect(pruned.removedCount).toBe(8);
    expect(pruned.approvedVersionId).toBe("v-1");
    // v-10 was pruned, so currentVersionId fell back to approvedVersionId ("v-1")
    expect(pruned.currentVersionId).toBe("v-1");

    const store = new BlueprintStore(dir);
    expect(store.loadPreview().versions.map((v) => v.versionId)).toEqual(["v-1", "v-5", "v-11", "v-12"]);
    expect(store.listBackups("preview").length).toBeGreaterThan(0);

    // Explicit remove of v-1 (approved) and v-5 clears approvedVersionId and falls back currentVersionId to tail ("v-12")
    const removed = (await kernel.handleTool(
      "wb_plan",
      {
        action: "preview",
        op: "remove",
        versionIds: ["v-1", "v-5"],
        reason: "旧定稿已淘汰",
      },
      { actor: "project-lead" },
    )) as {
      ok: boolean;
      removedCount: number;
      totalVersions: number;
      currentVersionId: string | null;
      approvedVersionId: string | null;
    };

    expect(removed.ok).toBe(true);
    expect(removed.removedCount).toBe(2);
    expect(removed.totalVersions).toBe(2);
    expect(removed.approvedVersionId).toBeNull();
    expect(removed.currentVersionId).toBe("v-12");
    expect(updatedEvents.at(-1)).toMatchObject({ op: "remove", removedCount: 2, totalVersions: 2 });

    // Remove remaining versions -> both pointers become null
    const cleared = (await kernel.handleTool(
      "wb_plan",
      { action: "preview", op: "remove", versionIds: ["v-11", "v-12"] },
      { actor: "project-lead" },
    )) as { totalVersions: number; currentVersionId: string | null; approvedVersionId: string | null };
    expect(cleared.totalVersions).toBe(0);
    expect(cleared.currentVersionId).toBeNull();
    expect(cleared.approvedVersionId).toBeNull();

    // CRITICAL: every single source file on disk must still exist untouched!
    for (const rel of files) {
      expect(existsSync(join(dir, rel)), `Preview source file must NOT be deleted: ${rel}`).toBe(true);
    }
  });

  it("validates prune strategy guards and supports includeApproved: true", async () => {
    const dir = makeTemp();
    const store = new BlueprintStore(dir);
    const files = createPreviewFiles(dir, 4);

    store.managePreview({ op: "register", versionId: "a1", filePath: files[0], label: "封面" });
    store.managePreview({ op: "approve", versionId: "a1" });
    store.managePreview({ op: "register", versionId: "a2", filePath: files[1], label: "封面" });
    store.managePreview({ op: "register", versionId: "b1", filePath: files[2], label: "内页" });
    store.managePreview({ op: "register", versionId: "c1", filePath: files[3], label: "终版" });

    expect(() => store.managePreview({ op: "prune" })).toThrow(/dedupeByLabel|keepVersionIds|keepLatest/);
    expect(() => store.managePreview({ op: "prune", keepLatest: -1 })).toThrow(/keepLatest/);
    expect(() => store.managePreview({ op: "remove" })).toThrow(/versionId/);

    const next: PreviewState = store.managePreview({
      op: "prune",
      dedupeByLabel: true,
      keepLatest: 1,
      includeApproved: true,
      reason: "仅留最新终版",
    });
    expect(next.versions.map((v) => v.versionId)).toEqual(["c1"]);
    expect(next.approvedVersionId).toBeNull();
    expect(next.currentVersionId).toBe("c1");
    for (const rel of files) expect(existsSync(join(dir, rel))).toBe(true);
  });
});

describe("exo_organ dispatcher pass-through for wb_ticket retire & wb_plan cleanup/preview", () => {
  it("passes flat and nested hygiene params through invokeOrganCall cleanly", async () => {
    const dir = makeTemp();
    const kernel = await makeKernel(dir);
    mkdirSync(join(dir, ".workbench", "preview"), { recursive: true });
    writeFileSync(join(dir, ".workbench", "preview", "p1.html"), "<p>1</p>", "utf8");
    writeFileSync(join(dir, ".workbench", "preview", "p2.html"), "<p>2</p>", "utf8");

    const kernelWithState = {
      ...kernel,
      getState: () => ({
        tools: kernel.getChassis().getTools(),
        parts: [],
      }),
    };

    const dispatcher = createOrganDispatcher({
      organsRegistry: {
        warRoomOrgan: { meta: { id: "war-room" } },
        adaptiveSwarmOrgan: { meta: { id: "adaptive-swarm" } },
        workflowLoopOrgan: { meta: { id: "workflow-loop" } },
        projectTeamOrgan: { meta: { id: "project-team" } },
        hotOrgans: new Map(),
        isArtifactWorkspaceOpen: () => true,
      },
      resolveWorkspaceEntry: async () => ({ ok: true, workspaceDir: dir, kernel: kernelWithState }),
      invokeKernelToolWithShortcuts: (k: KernelRuntime, ws: string, name: string, args: Record<string, unknown>, callCtx: any) =>
        name === "wb_plan"
          ? executeEnhancedWbPlan({ kernel: k, workspaceDir: ws, args, callCtx })
          : k.handleTool(name, args, callCtx),
      getSafety: () => null,
      getPolicyRules: () => null,
      getExtensionSlots: () => null,
      snapshotShells: () => ({ connectedShells: [] }),
      dispatchInternalPostJson: async () => ({ data: {} }),
      emitDaemonEvent: () => {},
    });

    // 1. Flat wb_plan cleanup_drafts via invokeOrganCall
    const d1 = (await kernel.handleTool("wb_plan", { action: "draft", topic: "t", summary: "d1" }, { actor: "coordinator" })) as TimelineEvent;
    const d2 = (await kernel.handleTool("wb_plan", { action: "draft", topic: "t", summary: "d2" }, { actor: "coordinator" })) as TimelineEvent;
    const cleanRes = await dispatcher.invokeOrganCall({
      organId: "wb_plan",
      action: "cleanup_drafts",
      draftIds: [d1.id, d2.id],
      reason: "平铺透传清理",
      workspaceDir: dir,
    });
    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.data.closedCount).toBe(2);

    // 2. Nested op + flat params for wb_plan preview remove/prune via invokeOrganCall
    await kernel.handleTool("wb_plan", { action: "preview", op: "register", versionId: "p1", filePath: ".workbench/preview/p1.html", label: "P1" }, { actor: "coordinator" });
    await kernel.handleTool("wb_plan", { action: "preview", op: "register", versionId: "p2", filePath: ".workbench/preview/p2.html", label: "P2" }, { actor: "coordinator" });
    const pruneRes = await dispatcher.invokeOrganCall({
      organId: "wb_plan",
      action: "preview",
      args: { op: "prune", keepLatest: 1, reason: "嵌套 op 透传" },
      workspaceDir: dir,
    });
    expect(pruneRes.ok).toBe(true);
    expect(pruneRes.data.removedCount).toBe(1);
    expect(pruneRes.data.totalVersions).toBe(1);

    const removeRes = await dispatcher.invokeOrganCall({
      organId: "wb_plan",
      action: "preview",
      previewOp: "remove",
      versionIds: ["p2"],
      reason: "平铺 previewOp 透传",
      workspaceDir: dir,
    });
    expect(removeRes.ok).toBe(true);
    expect(removeRes.data.totalVersions).toBe(0);

    // 3. Flat & nested wb_ticket retire via invokeOrganCall
    const tk1 = (await kernel.handleTool("wb_ticket", { action: "quick", title: "旧单1", goal: "g1" }, { actor: "coordinator" })) as TicketMeta;
    const tk2 = (await kernel.handleTool("wb_ticket", { action: "quick", title: "旧单2", goal: "g2" }, { actor: "coordinator" })) as TicketMeta;
    const retireRes = await dispatcher.invokeOrganCall({
      organId: "wb_ticket",
      action: "retire",
      ticketIds: [tk1.ticketId, tk2.ticketId],
      supersededBy: "new-plan",
      reason: "平铺退役透传",
      workspaceDir: dir,
    });
    expect(retireRes.ok).toBe(true);
    expect(retireRes.data.retired).toEqual([tk1.ticketId, tk2.ticketId]);
    expect(existsSync(join(dir, ".workbench", "tickets", "archived", tk1.ticketId, "meta.json"))).toBe(true);
    expect(existsSync(join(dir, ".workbench", "tickets", "archived", tk2.ticketId, "meta.json"))).toBe(true);
  });
});
