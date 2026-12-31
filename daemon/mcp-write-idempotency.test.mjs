// End-to-end regression tests for unified core write requestId idempotency protection:
// - undo/revert retry with same requestId NEVER overwrites subsequent human edits
// - wb_plan(cleanup_drafts, all:true) retry NEVER wipes drafts created afterward
// - wb_ticket(retire, columns:["backlog"]) retry NEVER retires tickets created afterward
// - exo_exec(preview, prune, keepLatest:1) retry NEVER prunes previews registered afterward
// - parameter mismatch on same requestId returns 409 conflict
// - interrupted (`unknown`) execution blocks blind second execution across guard restarts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWriteIdempotencyGuard } from "./mcp-write-idempotency.mjs";
import { startExoskeletonDaemon } from "./server.mjs";

const { test } = process.env.VITEST ? await import("vitest") : await import("node:test");

test("core MCP write idempotency protects undo/revert, cleanup_drafts, ticket retire, and preview prune against destructive retries", async () => {
  const root = mkdtempSync(join(tmpdir(), "exo-idem-write-"));
  const exoHome = join(root, "exo-home");
  const wsDir = join(root, "ws");
  const desktopDir = join(root, "desktop");
  mkdirSync(wsDir, { recursive: true });
  mkdirSync(desktopDir, { recursive: true });

  const daemon = await startExoskeletonDaemon({
    host: "127.0.0.1",
    port: 0,
    isolated: true,
    homeDir: exoHome,
    workspaceDir: wsDir,
    runtimeFilePath: join(exoHome, "runtime.json"),
    legacyEndpointPath: null,
    discoveryPort: null,
    disableHostProcessDiscovery: true,
    allowLiveHostDiscovery: false,
    findCloudflaredFn: () => null,
  });

  let seq = 1;
  const mcpCall = async (name, args) => {
    const r = await fetch(`${daemon.origin}/api/exoskeleton/mcp`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: seq++, method: "tools/call", params: { name, arguments: args } }),
    });
    return (await r.json()).result;
  };

  try {
    // 1. undo/revert: first revert succeeds -> human adds a paragraph -> retry with same requestId replays without overwriting human edit
    const docPath = join(desktopDir, "报告.txt");
    writeFileSync(docPath, "原始初稿内容\n", "utf8");
    const snap = await mcpCall("exo_exec", { op: "undo", undoOp: "snapshot", filePath: docPath, note: "改前快照" });
    assert.notEqual(snap.isError, true);
    assert.ok(snap.structuredContent.requestId);
    const snapId = snap.structuredContent.snapshot?.snapshotId;
    assert.ok(snapId);

    writeFileSync(docPath, "AI 改坏的内容\n", "utf8");
    const rev1 = await mcpCall("exo_exec", {
      op: "undo",
      undoOp: "revert",
      filePath: docPath,
      snapshotId: snapId,
      requestId: "req-revert-01",
    });
    assert.notEqual(rev1.isError, true);
    assert.equal(rev1.structuredContent.requestId, "req-revert-01");
    assert.equal(readFileSync(docPath, "utf8"), "原始初稿内容\n");

    // Human now manually adds a new paragraph
    const humanEdit = "原始初稿内容\n机主亲自手补的一段关键结论。\n";
    writeFileSync(docPath, humanEdit, "utf8");

    // Retry with the exact same requestId MUST replay receipt and preserve humanEdit
    const revRetry = await mcpCall("exo_exec", {
      op: "undo",
      undoOp: "revert",
      filePath: docPath,
      snapshotId: snapId,
      requestId: "req-revert-01",
    });
    assert.notEqual(revRetry.isError, true);
    assert.equal(revRetry.structuredContent.replay, true);
    assert.equal(readFileSync(docPath, "utf8"), humanEdit, "retrying undo/revert with same requestId MUST NOT overwrite later human edits");

    // Same requestId with mutated parameters MUST fail 409 conflict
    const revConflict = await mcpCall("exo_exec", {
      op: "undo",
      undoOp: "revert",
      filePath: docPath,
      snapshotId: "snap_other_999",
      requestId: "req-revert-01",
    });
    assert.equal(revConflict.isError, true);
    assert.equal(revConflict.structuredContent.reason, "request_id_conflict");
    assert.equal(readFileSync(docPath, "utf8"), humanEdit);

    // 2. wb_plan(cleanup_drafts, all:true): retry with same requestId MUST NOT wipe a newly added draft
    await mcpCall("exo_organ", { organId: "wb_plan", action: "draft", workspaceDir: wsDir, topic: "old-sec", summary: "旧草稿1" });
    const clean1 = await mcpCall("exo_organ", {
      organId: "wb_plan",
      action: "cleanup_drafts",
      workspaceDir: wsDir,
      all: true,
      requestId: "req-clean-drafts-01",
    });
    assert.notEqual(clean1.isError, true);
    assert.equal(clean1.structuredContent.requestId, "req-clean-drafts-01");

    await mcpCall("exo_organ", { organId: "wb_plan", action: "draft", workspaceDir: wsDir, topic: "new-sec", summary: "清理后新加的草稿" });
    const cleanRetry = await mcpCall("exo_organ", {
      organId: "wb_plan",
      action: "cleanup_drafts",
      workspaceDir: wsDir,
      all: true,
      requestId: "req-clean-drafts-01",
    });
    assert.notEqual(cleanRetry.isError, true);
    assert.equal(cleanRetry.structuredContent.replay, true);
    const stateAfterClean = await mcpCall("exo_exec", { op: "state", workspaceDir: wsDir });
    assert.equal(stateAfterClean.structuredContent.liveCues.openDraftsCount, 1, "new draft after cleanup MUST survive requestId replay");

    // 3. wb_ticket(retire): retry with same requestId MUST NOT retire newly created backlog ticket
    await mcpCall("exo_organ", { organId: "wb_ticket", action: "quick", workspaceDir: wsDir, title: "旧待办1", goal: "旧目标", hold: true });
    const ret1 = await mcpCall("exo_organ", {
      organId: "wb_ticket",
      action: "retire",
      workspaceDir: wsDir,
      columns: ["backlog"],
      requestId: "req-retire-01",
    });
    assert.notEqual(ret1.isError, true);
    assert.equal(ret1.structuredContent.requestId, "req-retire-01");

    const newTicket = await mcpCall("exo_organ", { organId: "wb_ticket", action: "quick", workspaceDir: wsDir, title: "新待办2", goal: "新目标", hold: true });
    const newTid = newTicket.structuredContent.data?.ticketId;
    assert.ok(newTid);
    const retRetry = await mcpCall("exo_organ", {
      organId: "wb_ticket",
      action: "retire",
      workspaceDir: wsDir,
      columns: ["backlog"],
      requestId: "req-retire-01",
    });
    assert.notEqual(retRetry.isError, true);
    assert.equal(retRetry.structuredContent.replay, true);
    const listAfterRet = await mcpCall("exo_organ", { organId: "wb_ticket", action: "list", workspaceDir: wsDir });
    const backlogIds = (listAfterRet.structuredContent.data?.columns?.backlog || []).map((t) => t.ticketId);
    assert.ok(backlogIds.includes(newTid), "new ticket created after retire MUST survive requestId replay");

    // 4. exo_exec(preview, prune): retry with same requestId MUST NOT prune newly registered preview
    await mcpCall("exo_exec", { op: "preview", previewOp: "register", workspaceDir: wsDir, html: "<html><body>v1</body></html>", label: "p1" });
    await mcpCall("exo_exec", { op: "preview", previewOp: "register", workspaceDir: wsDir, html: "<html><body>v2</body></html>", label: "p2" });
    const prune1 = await mcpCall("exo_exec", {
      op: "preview",
      previewOp: "prune",
      workspaceDir: wsDir,
      keepLatest: 1,
      requestId: "req-prune-01",
    });
    assert.notEqual(prune1.isError, true);
    assert.equal(prune1.structuredContent.requestId, "req-prune-01");

    const p3 = await mcpCall("exo_exec", { op: "preview", previewOp: "register", workspaceDir: wsDir, html: "<html><body>v3</body></html>", label: "p3" });
    const p3Id = p3.structuredContent.data?.versionId;
    assert.ok(p3Id);
    const pruneRetry = await mcpCall("exo_exec", {
      op: "preview",
      previewOp: "prune",
      workspaceDir: wsDir,
      keepLatest: 1,
      requestId: "req-prune-01",
    });
    assert.notEqual(pruneRetry.isError, true);
    assert.equal(pruneRetry.structuredContent.replay, true);
    const prevList = await mcpCall("exo_exec", { op: "preview", previewOp: "list", workspaceDir: wsDir });
    assert.equal(prevList.structuredContent.previews.versions.length, 2, "new preview registered after prune MUST survive requestId replay");
  } finally {
    await daemon.close().catch(() => {});
    try { rmSync(root, { recursive: true, force: true }); } catch {}
  }
});

test("write idempotency guard persists unknown failure state across restart and refuses blind second execution", async () => {
  const exoHome = mkdtempSync(join(tmpdir(), "exo-idem-unknown-"));
  try {
    const g1 = createWriteIdempotencyGuard({ exoHome });
    let calls = 0;
    const failed = await g1.execute({
      requestId: "req-crash-1",
      opKey: "undo.revert",
      scopeKey: "C:/demo",
      payload: { snapshotId: "s1" },
      run: async () => {
        calls += 1;
        throw new Error("simulated I/O interruption");
      },
    });
    assert.equal(failed.ok, false);
    assert.equal(failed.reason, "request_result_unknown");
    assert.equal(calls, 1);

    // Reload fresh guard instance (simulating daemon restart) -> same requestId MUST NOT re-execute
    const g2 = createWriteIdempotencyGuard({ exoHome });
    const retry = await g2.execute({
      requestId: "req-crash-1",
      opKey: "undo.revert",
      scopeKey: "C:/demo",
      payload: { snapshotId: "s1" },
      run: async () => {
        calls += 1;
        return { ok: true };
      },
    });
    assert.equal(retry.ok, false);
    assert.equal(retry.status, 409);
    assert.equal(retry.reason, "request_result_unknown");
    assert.equal(calls, 1, "unknown prior result MUST NEVER execute run() a second time");
  } finally {
    try { rmSync(exoHome, { recursive: true, force: true }); } catch {}
  }
});
