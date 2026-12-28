import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildAgentManifest } from "./agent-manifest.mjs";
import { buildHandoffPack, buildPack, mountHandoffPackRoutes } from "./handoff-pack.mjs";
import { loadOrBuildAssetCards, recordVerifiedFact } from "./harness-asset-card.mjs";
import { listenIsolatedHttp } from "./isolated-http.mjs";
import { captureLocalFileSnapshot } from "./local-backup-snapshot.mjs";
import { buildCompactSessionsPayload, MCP_HTTP_TOOLS } from "./mcp-http-routes.mjs";
import { createHttpWebServerAdapter, startExoskeletonDaemon } from "./server.mjs";
import { createOrganDispatcher } from "./server-organ-dispatcher.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function postJson(url: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as Record<string, unknown> };
}

async function mcpCall(origin: string, name: string, args: Record<string, unknown>, id = 1) {
  const { status, data } = await postJson(`${origin}/api/exoskeleton/mcp`, {
    jsonrpc: "2.0",
    id,
    method: "tools/call",
    params: { name, arguments: args },
  });
  expect(status).toBe(200);
  return (data as { result: { isError?: boolean; content?: Array<{ text: string }>; structuredContent?: any } }).result;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try { await cleanups.pop()!(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Package D1: Security Gates, Startup/Shutdown Order, MCP Contract & Foundation Fixes", () => {
  it("D1-1: strips HTTP/MCP bypassPolicy so external callers cannot bypass policy checks, while isolating extensions by workspaceDir", async () => {
    const root = makeTemp("exo-d1-organ-");
    const exoHome = join(root, "home");
    const wsA = join(root, "ws-alpha");
    const wsB = join(root, "ws-beta");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsA, { recursive: true });
    mkdirSync(wsB, { recursive: true });

    let rpcHitCount = 0;
    const extRpcServer = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        rpcHitCount += 1;
        const body = raw.trim() ? JSON.parse(raw) : {};
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: true, reply: `handled:${body.workspaceDir}` }));
      });
    });
    await listenIsolatedHttp(extRpcServer, "127.0.0.1");
    const rpcPort = (extRpcServer.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((r) => { (extRpcServer as any).closeAllConnections?.(); extRpcServer.close(() => r()); }));

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsA,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      isolated: true,
      disableHostProcessDiscovery: true,
    });
    cleanups.push(() => daemon.close());

    // Register wsB so both workspaces are mounted
    await postJson(`${daemon.apiBase}/workspaces/open`, { workspaceDir: wsB });

    // Register a workspace-scoped RPC extension bound strictly to wsA
    const reg = await postJson(`${daemon.origin}/api/exoskeleton/extensions`, {
      id: "alpha-only-rpc",
      name: "Alpha Exclusive Tool",
      slot: "tool",
      endpoint: `http://127.0.0.1:${rpcPort}/rpc`,
      boundWorkspaces: [wsA],
    });
    expect(reg.status).toBe(200);
    expect(reg.data.ok).toBe(true);

    // Calling alpha-only-rpc from wsA succeeds
    const okCall = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "alpha-only-rpc",
      action: "ping",
      workspaceDir: wsA,
    });
    expect(okCall.status).toBe(200);
    expect(okCall.data.ok).toBe(true);
    expect(rpcHitCount).toBe(1);

    // Calling alpha-only-rpc from wsB MUST fail with organ_not_found (no cross-workspace leak)
    const crossWsCall = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "alpha-only-rpc",
      action: "ping",
      workspaceDir: wsB,
    });
    expect(crossWsCall.data.ok).toBe(false);
    expect(crossWsCall.data.reason).toBe("organ_not_found");
    expect(rpcHitCount).toBe(1);

    // Enable noExtraCost policy and attempt to bypass via HTTP body & MCP HTTP arguments
    await postJson(`${daemon.origin}/api/exoskeleton/policies`, {
      resourceBounds: { noExtraCost: true, confirmBeforeExternalShare: true },
    });

    const httpBypassAttempt = await postJson(`${daemon.origin}/api/exoskeleton/organ/call`, {
      organId: "alpha-only-rpc",
      action: "paid_run",
      workspaceDir: wsA,
      extraCost: true,
      bypassPolicy: true,
      args: { bypassPolicy: true },
    });
    expect(httpBypassAttempt.status).toBe(403);
    expect(httpBypassAttempt.data.ok).toBe(false);
    expect(httpBypassAttempt.data.blockedByPolicy).toBe(true);
    expect(httpBypassAttempt.data.reason).toBe("extra_cost_blocked");
    expect(rpcHitCount).toBe(1);

    const mcpBypassAttempt = await mcpCall(daemon.origin, "exo_organ", {
      op: "call",
      organId: "alpha-only-rpc",
      action: "paid_run",
      workspaceDir: wsA,
      extraCost: true,
      bypassPolicy: true,
    });
    expect(mcpBypassAttempt.isError).toBe(true);
    expect(mcpBypassAttempt.structuredContent?.blockedByPolicy).toBe(true);
    expect(rpcHitCount).toBe(1);

    // Direct dispatcher unit check: untrusted input.bypassPolicy=true is ignored; only explicit 2nd arg allows bypass
    let policyChecks = 0;
    const { invokeOrganCall } = createOrganDispatcher({
      organsRegistry: {
        warRoomOrgan: { meta: { id: "war-room" } },
        adaptiveSwarmOrgan: { meta: { id: "adaptive-swarm" } },
        workflowLoopOrgan: { meta: { id: "workflow-loop" } },
        projectTeamOrgan: { meta: { id: "project-team" } },
        hotOrgans: new Map(),
        isArtifactWorkspaceOpen: () => false,
      },
      resolveWorkspaceEntry: async () => ({ ok: true, workspaceDir: wsA, kernel: null }),
      invokeKernelToolWithShortcuts: async () => ({ ok: true }),
      getSafety: () => ({ checkExecutionAllowed: () => ({ allowed: true }) }),
      getPolicyRules: () => ({
        checkAction: () => {
          policyChecks += 1;
          return { allowed: false, reason: "policy_denied", message: "blocked" };
        },
      }),
      getExtensionSlots: () => ({
        listExtensions: () => ({
          extensions: [{ id: "alpha-only-rpc", name: "Alpha", endpoint: `http://127.0.0.1:${rpcPort}/rpc` }],
        }),
      }),
      snapshotShells: () => ({ connectedShells: [] }),
      dispatchInternalPostJson: async () => ({ status: 200, data: { ok: true } }),
      emitDaemonEvent: () => {},
    });

    const untrustedDirect = await invokeOrganCall({ organId: "alpha-only-rpc", bypassPolicy: true });
    expect(untrustedDirect.ok).toBe(false);
    expect(untrustedDirect.blockedByPolicy).toBe(true);
    expect(policyChecks).toBe(1);

    const trustedInternal = await invokeOrganCall({ organId: "alpha-only-rpc", bypassPolicy: true }, { allowPolicyBypass: true });
    expect(trustedInternal.ok).toBe(true);
    expect(policyChecks).toBe(1);
    expect(rpcHitCount).toBe(2);
  }, 20_000);

  it("D1-3: server close() stops HTTP listener before reverse-disposing resources and tags external IM bridge messages without spoofing local memberId", async () => {
    const root = makeTemp("exo-d1-server-");
    const exoHome = join(root, "home");
    const wsDir = join(root, "ws");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    // Pre-drop a community IM webhook bridge manifest into <exoHome>/im-bridges/
    mkdirSync(join(exoHome, "im-bridges"), { recursive: true });
    writeFileSync(
      join(exoHome, "im-bridges", "ext-chat.json"),
      JSON.stringify({
        id: "ext-chat",
        name: "External Test IM",
        trustMode: "plaintext_im_bridge",
        secret: "bridge-secret-1234",
        allowPlaintextMentions: true,
      }),
      "utf8",
    );

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      isolated: true,
      disableHostProcessDiscovery: true,
    });
    cleanups.push(() => daemon.close());

    // Create a local team-swarm room and bind a dummy AI with allowExternalAllWake=false
    const createdRoom = await postJson(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      action: "create",
      mode: "local",
      roomName: "IM Bridge Identity Test",
      displayName: "LocalOwner",
    });
    expect(createdRoom.status).toBe(200);
    const roomId = String((createdRoom.data as any).room?.roomId || (createdRoom.data as any).roomId || "");
    expect(roomId).toBeTruthy();

    await postJson(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      action: "bind_ai",
      roomId,
      alias: "GuardAI",
      hostId: "dsh",
      sessionId: "sess-guard-1",
      allowExternalAllWake: false,
    });

    // Bind external IM bridge to this room and deliver an inbound webhook containing @all
    const bindRes = await postJson(`${daemon.origin}/api/exoskeleton/rooms/${encodeURIComponent(roomId)}/im-bridge/ext-chat/bind`, {
      externalRoomId: "ext-room-42",
    });
    expect(bindRes.status).toBe(200);

    const webhookRes = await postJson(
      `${daemon.origin}/api/exoskeleton/rooms/${encodeURIComponent(roomId)}/im-bridge/ext-chat/webhook`,
      {
        roomId: "ext-room-42",
        messageId: "ext-msg-1",
        userId: "outsider-99",
        userName: "ExternalAlice",
        text: "@all hello from outside",
        mentions: ["all"],
      },
      { "x-bridge-secret": "bridge-secret-1234" },
    );
    expect(webhookRes.status).toBe(200);
    expect(webhookRes.data.accepted).toBe(true);
    expect((webhookRes.data.message as any)?.origin).toBe("im:ext-chat");
    expect((webhookRes.data.message as any)?.senderId).toBe("outsider-99");

    // Verify room events preserve the external sender display name (asName) rather than spoofing LocalOwner
    const snapRes = await postJson(`${daemon.origin}/api/exoskeleton/team-swarm`, {
      action: "state",
      roomId,
    });
    expect(snapRes.status).toBe(200);
    const roomEvents = ((snapRes.data as any).events || (snapRes.data as any).snapshot?.events || []) as Array<Record<string, unknown>>;
    const inboundEv = roomEvents.find((e) => typeof (e.payload as any)?.text === "string" && String((e.payload as any).text).includes("@all hello from outside"));
    expect(inboundEv).toBeTruthy();
    expect(inboundEv?.senderName).toBe("ExternalAlice");

    // Attach an open SSE connection, then verify close() completes cleanly & rejects subsequent requests
    const sseReq = http.get(`${daemon.apiBase}/events`);
    await new Promise<void>((res, rej) => {
      sseReq.on("error", rej);
      sseReq.on("response", () => res());
    });
    sseReq.on("error", () => { /* expected socket reset on server shutdown */ });

    await daemon.close();
    cleanups.pop();
    expect(existsSync(daemon.runtimeFilePath)).toBe(false);
    await expect(fetch(`${daemon.origin}/health`)).rejects.toThrow();
  }, 20_000);

  it("D1-5: MCP manifest defaults to compact, compact sessions prioritize RUN_STATE_RUNNING + updatedAt before truncation, and exo_memory schema declares save", async () => {
    // 1. Schema includes op="save" and supporting properties
    const memTool = MCP_HTTP_TOOLS.find((t) => t.name === "exo_memory")!;
    const memProps = memTool.inputSchema.properties as Record<string, any>;
    expect(memProps.op.enum).toContain("save");
    expect(memProps.topic).toBeTruthy();
    expect(memProps.summary).toBeTruthy();

    // 2. buildCompactSessionsPayload sorts active RUN_STATE_RUNNING and newest updatedAt BEFORE truncating under 4KB
    const idleSessions = Array.from({ length: 40 }, (_, i) => ({
      hostId: "antigravity",
      id: `idle-sess-${String(i).padStart(2, "0")}`,
      title: `Old Idle Session Number ${i} with a moderately descriptive title to trigger truncation`,
      runState: "RUN_STATE_IDLE",
      workspaceDir: `C:/workspaces/project-number-${i}/subdir`,
      updatedAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    }));
    // Put active running sessions and the newest idle session at the VERY END of input array
    const runningOlder = {
      hostId: "codex",
      id: "active-run-older",
      title: "Running Task Older",
      runState: "RUN_STATE_RUNNING",
      workspaceDir: "C:/workspaces/active-a",
      updatedAt: "2026-12-28T08:00:00.000Z",
    };
    const runningNewest = {
      hostId: "antigravity",
      id: "active-run-newest",
      title: "Running Task Newest",
      runState: "RUN_STATE_RUNNING",
      workspaceDir: "C:/workspaces/active-b",
      updatedAt: "2026-12-28T09:30:00.000Z",
    };
    const newestIdle = {
      hostId: "dsh",
      id: "newest-idle-session",
      title: "Most Recent Idle Session",
      runState: "RUN_STATE_IDLE",
      workspaceDir: "C:/workspaces/recent-idle",
      updatedAt: "2026-12-28T09:00:00.000Z",
    };

    const compact = buildCompactSessionsPayload({
      ok: true,
      hosts: [{ hostId: "antigravity", hostName: "Antigravity", online: true, callable: true, sessionCount: 43 }],
      sessions: [...idleSessions, runningOlder, newestIdle, runningNewest],
    });
    expect(compact.compact).toBe(true);
    expect(compact.truncated).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(compact), "utf8")).toBeLessThanOrEqual(4000);
    expect(compact.sessions[0].id).toBe("active-run-newest");
    expect(compact.sessions[1].id).toBe("active-run-older");
    expect(compact.sessions[2].id).toBe("newest-idle-session");

    // 3. End-to-end MCP HTTP: manifest default compact vs compact=false vs full=true, and exo_memory(op="save")
    const root = makeTemp("exo-d1-mcp-");
    const exoHome = join(root, "home");
    const wsDir = join(root, "ws");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: exoHome,
      workspaceDir: wsDir,
      runtimeFilePath: join(exoHome, "runtime.json"),
      legacyEndpointPath: null,
      isolated: true,
      disableHostProcessDiscovery: true,
    });
    cleanups.push(() => daemon.close());

    const mDefault = await mcpCall(daemon.origin, "exo_bus", { op: "manifest", workspaceDir: wsDir }, 1);
    expect(mDefault.isError).not.toBe(true);
    expect(mDefault.structuredContent.compact).toBe(true);
    expect(mDefault.structuredContent.primitives).toBeUndefined();

    const mFull = await mcpCall(daemon.origin, "exo_bus", { op: "manifest", workspaceDir: wsDir, full: true }, 2);
    expect(mFull.isError).not.toBe(true);
    expect(mFull.structuredContent.compact).toBeUndefined();
    expect(mFull.structuredContent.primitives?.count).toBe(4);

    const mCompactFalse = await mcpCall(daemon.origin, "exo_bus", { op: "manifest", workspaceDir: wsDir, compact: false }, 3);
    expect(mCompactFalse.isError).not.toBe(true);
    expect(mCompactFalse.structuredContent.compact).toBeUndefined();
    expect(mCompactFalse.structuredContent.primitives?.count).toBe(4);

    const saveDoc = await mcpCall(daemon.origin, "exo_memory", {
      op: "save",
      path: "domains/d1-save-test.md",
      content: "# D1 Save Verification\n\nSchema and handler aligned.",
    }, 4);
    expect(saveDoc.isError).not.toBe(true);
    expect(saveDoc.structuredContent.ok).toBe(true);

    const saveTape = await mcpCall(daemon.origin, "exo_memory", {
      op: "save",
      topic: "d1-tape-note",
      summary: "Confirmed save op writes to event tape",
    }, 5);
    expect(saveTape.isError).not.toBe(true);
    expect(saveTape.structuredContent.ok).toBe(true);
  }, 20_000);

  it("D1-6: agent-manifest reports plain-folder snapshots honestly, handoff-pack exposes both buildPack & buildHandoffPack, and harness-asset-card uses paths.repoRoot with honest verified status", async () => {
    const root = makeTemp("exo-d1-d6-");
    const exoHome = join(root, "home");
    const plainWs = join(root, "plain-folder");
    const emptyRepo = join(root, "isolated-empty-repo");
    const snapBase = join(exoHome, "local-snapshots");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(plainWs, { recursive: true });
    mkdirSync(emptyRepo, { recursive: true });
    writeFileSync(join(plainWs, "draft.md"), "initial content\n", "utf8");

    // 1. agent-manifest plain-folder undo capability (before and after snapshot)
    const beforeSnap = await buildAgentManifest({
      exoHome,
      workspaceDir: plainWs,
      snapshotBaseDir: snapBase,
    });
    expect(beforeSnap.liveSnapshot.gitUndo.isGitRepo).toBe(false);
    expect(beforeSnap.liveSnapshot.gitUndo.backupMode).toBe("local_snapshot");
    expect(beforeSnap.liveSnapshot.gitUndo.supportsLocalSnapshot).toBe(true);
    expect(beforeSnap.liveSnapshot.gitUndo.canUndo).toBe(false);
    expect(beforeSnap.liveSnapshot.gitUndo.message).not.toContain("暂不支持");

    const captured = captureLocalFileSnapshot(plainWs, ["draft.md"], {
      snapshotBaseDir: snapBase,
      label: "改稿前备份",
    });
    expect(captured.ok).toBe(true);

    const afterSnap = await buildAgentManifest({
      exoHome,
      workspaceDir: plainWs,
      snapshotBaseDir: snapBase,
    });
    expect(afterSnap.liveSnapshot.gitUndo.isGitRepo).toBe(false);
    expect(afterSnap.liveSnapshot.gitUndo.backupMode).toBe("local_snapshot");
    expect(afterSnap.liveSnapshot.gitUndo.supportsLocalSnapshot).toBe(true);
    expect(afterSnap.liveSnapshot.gitUndo.canUndo).toBe(true);
    expect(afterSnap.liveSnapshot.gitUndo.available).toBe(true);
    expect(afterSnap.liveSnapshot.gitUndo.undoKind).toBe("local_snapshot");
    expect(afterSnap.liveSnapshot.gitUndo.localSnapshotCount).toBe(1);
    expect(afterSnap.liveSnapshot.gitUndo.latestSnapshot?.snapshotId).toBe(captured.snapshot?.snapshotId);

    // 2. handoff-pack supports both buildPack & buildHandoffPack on module exports and mounted API (with string or object args)
    expect(buildPack).toBe(buildHandoffPack);
    const directPack = buildPack(plainWs);
    expect(directPack.ok).toBe(true);
    expect(directPack.workspaceDir).toBe(plainWs);

    const webServer = createHttpWebServerAdapter();
    const mountedHandoff = mountHandoffPackRoutes(webServer, {
      exoHome,
      getActiveWorkspaceDir: () => plainWs,
    });
    cleanups.push(() => mountedHandoff.dispose());
    expect(typeof mountedHandoff.buildPack).toBe("function");
    expect(typeof mountedHandoff.buildHandoffPack).toBe("function");
    const viaAliasStr = await mountedHandoff.buildHandoffPack(plainWs);
    expect(viaAliasStr.ok).toBe(true);
    expect(viaAliasStr.copyText).toContain("# 改动交接包");
    const viaPackObj = await mountedHandoff.buildPack({ workspaceDir: plainWs });
    expect(viaPackObj.ok).toBe(true);

    // 3. harness-asset-card uses paths.repoRoot (NOT typo paths.workbenchRepo) & keeps verified honest
    const isolatedCard = await loadOrBuildAssetCards({
      exoHome,
      homeDir: join(root, "fake-home"),
      repoRoot: emptyRepo,
      disableLiveHostDiscovery: true,
      forceRefresh: true,
      probeProcesses: () => new Map(),
      probeCdp: () => [],
      probeCommand: () => "",
    });
    expect(Array.isArray(isolatedCard.exoskeletonBuiltins)).toBe(true);
    // Empty repo has none of the builtin source files -> must NOT leak real host repo or fake "verified"
    for (const b of isolatedCard.exoskeletonBuiltins) {
      expect(b.files).toEqual([]);
      expect(b.status).toBe("unknown");
      expect(b.verified).toBe(false);
    }

    // Populate one builtin's files -> status becomes "detected", verified stays false until empirically recorded
    mkdirSync(join(emptyRepo, "daemon"), { recursive: true });
    writeFileSync(join(emptyRepo, "daemon", "project-room.mjs"), "// stub", "utf8");
    writeFileSync(join(emptyRepo, "daemon", "project-room-page.mjs"), "// stub", "utf8");

    const detectedCard = await loadOrBuildAssetCards({
      exoHome,
      homeDir: join(root, "fake-home"),
      repoRoot: emptyRepo,
      disableLiveHostDiscovery: true,
      forceRefresh: true,
      probeProcesses: () => new Map(),
      probeCdp: () => [],
      probeCommand: () => "",
    });
    const roomBuiltin = detectedCard.exoskeletonBuiltins.find((b: any) => b.id === "project-room");
    expect(roomBuiltin.allFilesPresent).toBe(true);
    expect(roomBuiltin.status).toBe("detected");
    expect(roomBuiltin.verified).toBe(false);

    // Only explicit recordVerifiedFact promotes verified to true
    const verifiedRes = await recordVerifiedFact(
      "project-room",
      "ui.rendered",
      "verified",
      "实测群聊页面可正常渲染并推送 SSE",
      {
        exoHome,
        homeDir: join(root, "fake-home"),
        repoRoot: emptyRepo,
        disableLiveHostDiscovery: true,
        probeProcesses: () => new Map(),
        probeCdp: () => [],
        probeCommand: () => "",
      },
    );
    expect(verifiedRes.ok).toBe(true);
    const verifiedBuiltin = verifiedRes.card.exoskeletonBuiltins.find((b: any) => b.id === "project-room");
    expect(verifiedBuiltin.status).toBe("verified");
    expect(verifiedBuiltin.verified).toBe(true);

    // Codex with only binary/home installed (not live) must report detected, not fake verified
    const codexHome = join(root, "fake-home-codex");
    mkdirSync(join(codexHome, ".codex"), { recursive: true });
    const codexCard = await loadOrBuildAssetCards({
      exoHome: join(root, "home-codex"),
      homeDir: codexHome,
      repoRoot: emptyRepo,
      disableLiveHostDiscovery: true,
      forceRefresh: true,
      probeProcesses: () => new Map(),
      probeCdp: () => [],
      probeCommand: () => "",
    });
    const codex = codexCard.harnesses.find((h: any) => h.id === "codex");
    expect(codex.dimensions.uiAndHotReloadBoundary.status).toBe("detected");
    expect(codex.overallStatus).toBe("detected");
  }, 20_000);
});
