import assert from "node:assert/strict";
import {
  cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync,
  rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TimelineStore } from "../core/timeline.ts";
import { basis, projectDirections, teamProtocol } from "../core/participant-review/directions.mjs";
import { createWorkspacePool } from "../loader/workspace-pool.js";
import { manifest, prepareDeliveryRecord, recordDelivery, stamp } from "../organs/team/files.mjs";
import { submitBlackboxReview } from "../parts/blackbox-qa/index.ts";
import { BlueprintStore } from "../parts/blueprint-board/blueprint.ts";
import { TicketBoard } from "../parts/blueprint-board/tickets.ts";
import { readTicketDetail } from "./ticket-detail.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");
const ticketId = "T-0001";

function project(base, title) {
  const workspaceDir = join(base, title);
  mkdirSync(workspaceDir);
  const log = join(workspaceDir, ".workbench", "timeline.jsonl");
  const timeline = new TimelineStore(log);
  const blueprint = new BlueprintStore(workspaceDir);
  blueprint.addNode({ id: "parent", title: "总纲", summary: "适用于当前章节" });
  blueprint.addNode({ id: "section", parentId: "parent", title, summary: "核对结果文件" });
  blueprint.addNode({ id: "other", title: "其他章节", summary: "与工单无关" });
  const board = new TicketBoard({ workspaceDir, blueprint, timeline });
  const ticket = board.dispatch({ nodeId: "section", actor: "author", executionMode: "participants", hold: true });
  assert.equal(ticket.ticketId, ticketId);
  const contributions = {
    tickets: () => board.getSnapshot(), blueprint: () => blueprint.load(),
    previews: () => blueprint.loadLivePreview(), questions: () => [],
  };
  const chassis = { timeline, getTools: () => [], getStateContributions: () => contributions };
  const kernel = { workspaceDir, getChassis: () => chassis, getState: () => assert.fail("unrelated kernel state") };
  return { workspaceDir, board, timeline, blueprint, ticket, kernel, log };
}

function isolated(name, run) {
  test(name, async () => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), "exo-ticket-detail-")));
    const previous = process.env.EXOSKELETON_HOME;
    process.env.EXOSKELETON_HOME = join(base, "home");
    try {
      const a = project(base, "项目甲"), b = project(base, "项目乙");
      const pool = createWorkspacePool({
        primaryWorkspaceDir: a.workspaceDir,
        createLoaderForWorkspace: ws => {
          const item = [a, b].find(p => p.workspaceDir === ws);
          assert.ok(item, "unexpected project mount");
          return { getKernel: () => item.kernel, start: () => assert.fail("must not boot a kernel") };
        },
      });
      pool.ensureWorkspace(b.workspaceDir, { autoStart: false });
      const read = (workspace, id = ticketId) => readTicketDetail({ pool, workspace, ticketId: id });
      const detail = async p => {
        const result = await read(p.workspaceDir);
        assert.equal(result.ok, true, result.error);
        return result.ticket;
      };
      await run({ a, b, base, pool, read, detail });
    } finally {
      if (previous === undefined) delete process.env.EXOSKELETON_HOME;
      else process.env.EXOSKELETON_HOME = previous;
      rmSync(base, { recursive: true, force: true, maxRetries: 3 });
    }
  });
}

async function deliver(p, receipt = "complete") {
  const { workspaceDir, board, timeline, blueprint } = p;
  const meta = board.start(ticketId, "builder", "participants");
  writeFileSync(join(workspaceDir, "result.txt"), "交付成品");
  const { files, sha256 } = await manifest(workspaceDir, ["result.txt"]);
  const basisRef = basis(projectDirections(timeline.readView()), { workspaceDir, blueprint: blueprint.load() }, meta.nodeId);
  const usageGuide = "核对 result.txt\n\n<!-- exo-basis " + basisRef + " -->\n" + stamp("v1", sha256);
  const api = { timeline, actor: "builder" };
  const pre = prepareDeliveryRecord(api, { meta, ticketId }, {
    deliveryVersion: "v1", deliveredBy: api.actor, sha256, basisRef, usageGuide,
  });
  const delivered = board.submit(ticketId, usageGuide, api.actor, { deliveryVersion: "v1", deliverables: files });
  assert.equal(delivered.column, "in-review");
  if (receipt === "complete") {
    recordDelivery(api, { ticketId, meta: delivered, usageGuideMd: usageGuide }, { integrity: "matched", basisRef, sha256 });
  } else if (receipt === "conflicting") {
    timeline.append({ actor: api.actor, kind: "ticket", topic: ticketId, summary: "冲突的原始凭据",
      data: { ...pre, phase: "submitted", deliveredAt: delivered.deliveredAt, sha256: "0".repeat(64) } });
  }
  return delivered;
}

async function reviewed(p) {
  await deliver(p);
  const review = await submitBlackboxReview({
    ticketsRoot: p.board.ticketsRoot, workspaceDir: p.workspaceDir, timeline: p.timeline, emit: () => {},
    ticketId, actor: "reviewer", testedVersion: "v1", verdict: "pass", report: "核对成品成功",
    environment: "隔离目录", operations: ["核对 result.txt"], coveredScope: ["检查成品"],
    blueprintCheck: "已按本章要求核对成品与使用说明。",
  });
  assert.equal(review.moved, true);
  return review;
}

isolated("same ticket number in two mounted projects never follows the active project", async ({ a, b, pool, detail }) => {
  const [first, second] = await Promise.all([detail(a), detail(b)]);
  assert.equal(first.title, "项目甲");
  assert.equal(second.title, "项目乙");
  assert.match(second.ticketMd, /项目乙/);
  assert.doesNotMatch(second.ticketMd, /项目甲/);
  assert.equal(pool.getActiveWorkspaceDir(), a.workspaceDir);
  assert.equal(second.column, "backlog");
  assert.equal(second.held, true);
  assert.equal(second.actor, "author");
  assert.equal(second.nodeId, "section");
  assert.equal(second.roleId, "worker.dev");
  assert.equal(second.createdAt, b.ticket.createdAt);
  assert.deepEqual(second.deliverables, []);
  for (const key of ["deliveredAt", "deliveredBy", "deliveryVersion", "usageGuideMd", "reviewMd"]) {
    assert.equal(second[key], null);
  }
  assert.equal(second.reviewState.state, "not_submitted");
  assert.equal(second.directionCurrent, false);
  assert.equal(second.stale, false);
  assert.equal(second.reworkCount, 0);
  assert.equal(Object.hasOwn(second, "meta"), false);
});

isolated("invalid paths and ticket ids fail before resolving a workspace", async ({ a, base, pool, read }) => {
  const before = pool.listWorkspaces(), original = pool.resolveEntry;
  let calls = 0;
  pool.resolveEntry = args => { calls++; return original(args); };
  for (const ws of [undefined, "", "relative", a.workspaceDir + "/../项目甲", a.workspaceDir + "\0"]) {
    assert.equal((await read(ws)).status, 400);
  }
  for (const id of ["", "T-1", "T-0001/..", "T-0001\\..", "..", "T-0001.", "T-0001\0", "OTHER-0001"]) {
    assert.equal((await read(a.workspaceDir, id)).status, 400);
  }
  const unmounted = join(base, "未挂载");
  mkdirSync(unmounted);
  assert.equal((await read(unmounted)).reason, "workspace_not_mounted");
  assert.equal(calls, 0);
  assert.equal(existsSync(join(unmounted, ".workbench")), false);
  assert.deepEqual(pool.listWorkspaces(), before);
  assert.equal((await read(a.workspaceDir, "T-9999")).reason, "ticket_not_found");
  cpSync(a.ticket.dir, join(a.board.ticketsRoot, "done", ticketId), { recursive: true });
  assert.equal((await read(a.workspaceDir)).reason, "ticket_conflict");
  pool.resolveEntry = () => ({ workspaceDir: a.workspaceDir, loader: { getKernel: () => null } });
  assert.equal((await read(a.workspaceDir)).reason, "workspace_not_ready");
  pool.resolveEntry = () => ({ workspaceDir: unmounted, loader: { getKernel: () => a.kernel } });
  assert.equal((await read(a.workspaceDir)).reason, "workspace_mismatch");
});

isolated("linked documents and redirected ticket directories cannot expose another project", async ({ a, b, read }) => {
  const reviewPath = join(a.ticket.dir, "review.md");
  linkSync(join(b.ticket.dir, "ticket.md"), reviewPath);
  assert.equal((await read(a.workspaceDir)).reason, "unsafe_ticket_path");
  rmSync(reviewPath);
  symlinkSync(b.ticket.dir, join(a.board.ticketsRoot, "backlog", "T-0002"), "junction");
  assert.equal((await read(a.workspaceDir, "T-0002")).reason, "unsafe_ticket_path");
});

isolated("participant pass follows its section and ancestors, independently of unrelated decisions", async ({ a, detail }) => {
  const review = await reviewed(a);
  const passed = await detail(a);
  assert.equal(passed.column, "done");
  assert.equal(passed.reviewState.verifiedPass, true);
  assert.equal(passed.directionCurrent, true);
  assert.equal(passed.stale, false);
  assert.equal(passed.deliveredBy, "builder");
  assert.equal(passed.deliveryVersion, "v1");
  assert.ok(passed.deliveredAt);
  assert.deepEqual(passed.deliverables, ["result.txt"]);
  assert.equal(passed.reviewMd, review.reviewMarkdown);
  assert.match(passed.usageGuideMd, /核对 result\.txt/);
  const decide = nodeId => a.timeline.append({ actor: "author", topic: nodeId, kind: "decision", summary: "调整方向",
    data: { protocol: teamProtocol, team: { action: "direction", key: "goal", nodeId, quote: "改动要求" } } });
  decide("other");
  assert.equal((await detail(a)).reviewState.verifiedPass, true);
  decide("parent");
  const changed = await detail(a);
  assert.equal(changed.directionCurrent, false);
  assert.equal(changed.stale, true);
  assert.equal(changed.reviewState.state, "basis_changed");
  assert.equal(changed.reviewState.verifiedPass, false);
  assert.equal(changed.reviewState.historical, true);
});

isolated("a recoverable receipt remains read-only and a conflicting receipt cannot be replaced", async ({ a, b, detail }) => {
  await deliver(a, "pre-submit");
  await deliver(b, "conflicting");
  const before = readFileSync(a.log);
  const unreviewed = await detail(a);
  assert.equal(unreviewed.reviewState.state, "awaiting_review");
  assert.equal(unreviewed.directionCurrent, true);
  assert.deepEqual(readFileSync(a.log), before);
  const conflict = await detail(b);
  assert.equal(conflict.reviewState.state, "files_changed");
  assert.equal(conflict.reviewState.verifiedPass, false);
});

isolated("legacy quick tickets without delivery bindings keep their text and no verified pass", async ({ a, read }) => {
  const old = a.board.quick({ title: "旧快单", goal: "检查旧稿", skipQa: true });
  a.board.start(old.ticketId, "builder");
  writeFileSync(join(a.workspaceDir, "old.txt"), "旧稿");
  a.board.submit(old.ticketId, "阅读旧稿", "builder", { deliverables: ["old.txt"] });
  const { ok, ticket } = await read(a.workspaceDir, old.ticketId);
  assert.equal(ok, true);
  assert.equal(ticket.column, "done");
  assert.match(ticket.ticketMd, /检查旧稿/);
  assert.equal(ticket.usageGuideMd, "阅读旧稿");
  assert.equal(ticket.reviewMd, null);
  assert.equal(ticket.directionCurrent, false);
  assert.equal(ticket.stale, false);
  assert.equal(ticket.reviewState.verifiedPass, false);
});

isolated("pre-version done tickets preserve the original report without deriving a verdict from it", async ({ a, b, read }) => {
  const oldId = "T-0012";
  const report = "verdict: pass\nmissing_blocks: []\n\n旧版报告正文\n";
  for (const p of [a, b]) {
    const dir = join(p.board.ticketsRoot, "done", oldId);
    mkdirSync(dir, { recursive: true });
    const meta = {
      ticketId: oldId, title: "历史工单", createdAt: "2026-01-01T00:00:00.000Z",
      ticketPath: ".workbench/tickets/done/" + oldId + "/ticket.md",
    };
    writeFileSync(join(dir, "meta.json"), JSON.stringify(meta));
    writeFileSync(join(dir, "ticket.md"), "原工单");
    writeFileSync(join(dir, "usage-guide.md"), "旧使用说明");
    if (p === a) writeFileSync(join(dir, "review.md"), report);
  }
  const { ticket } = await read(a.workspaceDir, oldId);
  assert.deepEqual(Object.keys(ticket).sort(), [
    "ticketId", "title", "column", "nodeId", "roleId", "actor", "held", "createdAt",
    "deliveryVersion", "deliveredBy", "deliveredAt", "deliverables", "ticketMd",
    "usageGuideMd", "reviewMd", "reviewState", "directionCurrent", "stale", "reworkCount",
  ].sort());
  for (const key of ["actor", "nodeId", "roleId", "deliveryVersion", "deliveredBy", "deliveredAt"]) {
    assert.equal(ticket[key], null);
  }
  assert.equal(ticket.reviewMd, report);
  assert.equal(ticket.reviewState.state, "historical");
  assert.equal(ticket.reviewState.label, "历史验收记录，未绑定交付版本");
  assert.equal(ticket.reviewState.historical, true);
  assert.equal(ticket.reviewState.lastVerdict, null);
  assert.equal(ticket.reviewState.verifiedPass, false);
  const { ticket: missing } = await read(b.workspaceDir, oldId);
  assert.equal(missing.reviewMd, null);
  assert.equal(missing.reviewState.state, "no_record");
  assert.equal(missing.reviewState.label, "已结单，未找到验收记录");
  assert.equal(missing.reviewState.historical, false);
  assert.equal(missing.reviewState.verifiedPass, false);
});

isolated("changed files, missing guides and rework cannot carry over an old pass", async ({ a, detail }) => {
  const review = await reviewed(a);
  writeFileSync(join(a.workspaceDir, "result.txt"), "新版成品");
  const changed = await detail(a);
  assert.equal(changed.reviewState.state, "files_changed");
  assert.equal(changed.stale, true);
  assert.equal(changed.reviewState.verifiedPass, false);
  writeFileSync(join(a.workspaceDir, "result.txt"), "交付成品");
  rmSync(join(review.ticketDir, "usage-guide.md"));
  const incomplete = await detail(a);
  assert.equal(incomplete.usageGuideMd, null);
  assert.equal(incomplete.directionCurrent, false);
  assert.equal(incomplete.reviewState.verifiedPass, false);
  a.board.rework(ticketId, "补齐说明");
  const rework = await detail(a);
  assert.equal(rework.column, "in-progress");
  assert.equal(rework.reworkCount, 1);
  assert.equal(rework.reviewState.state, "reworking");
  assert.equal(rework.stale, true);
});
