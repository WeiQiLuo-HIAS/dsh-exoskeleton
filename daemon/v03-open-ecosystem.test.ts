import http from "node:http";
import { EventEmitter } from "node:events";
import { listenIsolatedHttp } from "./isolated-http.mjs";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startExoskeletonDaemon } from "./server.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function postJson(url: string, body: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json() };
}

async function mcpCall(origin: string, name: string, args: Record<string, unknown>) {
  const { data } = await postJson(`${origin}/api/exoskeleton/mcp`, {
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name, arguments: args },
  });
  return data?.result;
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try { await cleanups.pop()!(); } catch {}
  }
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch {}
  }
});

it("keeps isolated HTTP off fetch-blocked system ports and only retries a bind collision", async () => {
  const calls: number[] = [];
  const fake = Object.assign(new EventEmitter(), {
    listen(port: number, host: string) {
      expect(host).toBe("127.0.0.1");
      // This synthetic OS would allocate the fetch-blocked port 6666 for listen(0).
      calls.push(port || 6666);
      queueMicrotask(() => {
        if (calls.length === 1) fake.emit("error", Object.assign(new Error("occupied"),{code:"EADDRINUSE"}));
        else fake.emit("listening");
      });
    },
  });
  await listenIsolatedHttp(fake);
  expect(calls).toHaveLength(2);
  expect(calls.every(port => port >= 49152 && port <= 65535)).toBe(true);
  expect(fake.listenerCount("error")).toBe(0);
  expect(fake.listenerCount("listening")).toBe(0);
  await expect(listenIsolatedHttp(fake,"0.0.0.0")).rejects.toThrow(/loopback/);
  expect(calls).toHaveLength(2);
});

describe("Exoskeleton Open Extension Slots, Honest Maturity, Project Resume, Workspaces Overview, Artifact Gate & Stalled Rework Escalation", () => {
  it("supports drop-in/runtime view & tool extensions with honest maturity, project resume, on-demand workspaces overview, snooze, accepted-only gate, and stalled-rework escalation", async () => {
    const root = makeTemp("exo-open-eco-");
    const home = join(root, "home");
    const wsA = join(root, "Project-Exo");
    const wsB = join(root, "Project-Chem");
    mkdirSync(home, { recursive: true });
    mkdirSync(wsA, { recursive: true });
    mkdirSync(wsB, { recursive: true });

    // Local loopback RPC server simulating a user/community 3D file classifier & tool extension
    const rpcCalls: any[] = [];
    const extSrv = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = raw.trim() ? JSON.parse(raw) : {};
        rpcCalls.push(body);
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({ ok: true, reply: `3D 分类器已扫描工作区 ${body.workspaceDir}，识别出 3 类文件`, categories: ["代码", "文稿", "图稿"] }));
      });
    });
    await listenIsolatedHttp(extSrv);
    const extPort = (extSrv.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((r) => { (extSrv as any).closeAllConnections?.(); extSrv.close(() => r()); }));

    const daemon = await startExoskeletonDaemon({
      host: "127.0.0.1",
      port: 0,
      homeDir: home,
      workspaceDir: wsA,
      runtimeFilePath: join(home, "runtime.json"),
      legacyEndpointPath: null,
    });
    cleanups.push(() => daemon.close());
    const origin = daemon.origin;

    // 1. Honest maturity manifest visible via exo_organ(list) & /adapter-spec
    const organList = (await mcpCall(origin, "exo_organ", { op: "list", workspaceDir: wsA })).structuredContent;
    expect(organList.ok).toBe(true);
    expect(organList.builtinMaturity.some((m: any) => m.id === "preview.builtin_viewer" && m.maturity === "prototype" && m.replaceable === true)).toBe(true);
    expect(organList.builtinMaturity.some((m: any) => m.id === "workspace.isolation" && m.maturity === "verified_production")).toBe(true);

    // 2. Register a community 3D file-preview view extension (persisted to disk) + a local RPC tool extension
    const regView = (await mcpCall(origin, "exo_organ", {
      op: "register_extension",
      id: "realtime-3d-explorer",
      name: "3D 实时文件分类预览面板",
      slot: "view",
      replaces: "preview",
      url: `http://127.0.0.1:${extPort}/panel`,
      description: "毫秒级 3D 实时分类预览工作区全部文件",
      persist: true,
    })).structuredContent;
    expect(regView.ok).toBe(true);
    expect(existsSync(join(home, "extensions", "realtime-3d-explorer.json"))).toBe(true);

    const regTool = (await mcpCall(origin, "exo_organ", {
      op: "register_extension",
      id: "file-classifier-rpc",
      name: "本地文件智能分类器",
      slot: "tool",
      endpoint: `http://127.0.0.1:${extPort}/classify`,
      capabilities: ["files.classify3d"],
    })).structuredContent;
    expect(regTool.ok).toBe(true);

    // Non-loopback extension URL is physically rejected
    const badExt = await mcpCall(origin, "exo_organ", {
      op: "register_extension",
      id: "evil-remote",
      slot: "view",
      url: "https://example.com/evil",
    });
    expect(badExt.isError).toBe(true);

    // Invoke registered external tool directly through exo_organ(op="call") with zero core changes
    const calledExt = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "file-classifier-rpc",
      action: "scan",
      workspaceDir: wsA,
    })).structuredContent;
    expect(calledExt.ok).toBe(true);
    expect(calledExt.via).toBe("extension_slot");
    expect(calledExt.reply).toContain("3D 分类器已扫描工作区");
    expect(rpcCalls).toHaveLength(1);

    // 3. Accepted-only & inaccessible deliverable gate (v0.3 Sec. 19)
    const tArt = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_ticket",
      action: "quick",
      workspaceDir: wsA,
      args: { title: "外部视频渲染任务", goal: "输出 10 秒宣传视频" },
    })).structuredContent.data;
    await mcpCall(origin, "exo_organ", { op: "call", organId: "wb_ticket", action: "start", workspaceDir: wsA, args: { ticketId: tArt.ticketId } });

    const acceptedOnly = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_submit",
      workspaceDir: wsA,
      args: { ticketId: tArt.ticketId, usageGuide: "远端视频服务已接单，排队渲染中", dispatchStatus: "accepted_only", actor: "worker.video" },
    })).structuredContent.data;
    expect(acceptedOnly.acceptedOnly).toBe(true);
    expect(acceptedOnly.awaitingArtifact).toBe(true);
    expect(acceptedOnly.column).toBe("in-progress");

    const missingFileSubmit = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_submit",
      workspaceDir: wsA,
      args: { ticketId: tArt.ticketId, usageGuide: "声称已交付但文件还没落盘", deliverables: ["out/promo.mp4"], actor: "worker.video" },
    })).structuredContent.data;
    expect(missingFileSubmit.awaitingArtifact).toBe(true);
    expect(missingFileSubmit.missingDeliverables).toEqual(["out/promo.mp4"]);
    expect(missingFileSubmit.column).toBe("in-progress");

    // Once real file exists on disk, wb_submit moves to in-review cleanly
    mkdirSync(join(wsA, "out"), { recursive: true });
    writeFileSync(join(wsA, "out", "promo.mp4"), "fake-mp4-bytes", "utf8");
    const deliveredReal = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_submit",
      workspaceDir: wsA,
      args: { ticketId: tArt.ticketId, usageGuide: "视频已生成并落盘", deliverables: ["out/promo.mp4"], actor: "worker.video" },
    })).structuredContent.data;
    expect(deliveredReal.column).toBe("in-review");
    expect(deliveredReal.deliveryState).toBe("delivered");

    // Independent verifier approves it so it shows up in Project Resume & Workspaces Overview
    const passReal = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_review",
      workspaceDir: wsA,
      args: { ticketId: tArt.ticketId, verdict: "pass", report: "已实际打开 out/promo.mp4 确认可用。", actor: "verifier.qa" },
    })).structuredContent.data;
    expect(passReal.moved).toBe(true);

    // 4. Stalled rework with no new evidence escalates early (Draft ev-17, even when maxReworkRounds=5)
    const tStall = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_ticket",
      action: "quick",
      workspaceDir: wsA,
      args: { title: "重复报错停机测试", goal: "修复端口监听", autoReworkOnFail: true, maxReworkRounds: 5 },
    })).structuredContent.data;
    await mcpCall(origin, "exo_organ", { op: "call", organId: "wb_ticket", action: "start", workspaceDir: wsA, args: { ticketId: tStall.ticketId } });
    await mcpCall(origin, "exo_organ", { op: "call", organId: "wb_submit", workspaceDir: wsA, args: { ticketId: tStall.ticketId, usageGuide: "v1 交付", actor: "worker.dev" } });
    const fail1 = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_review",
      workspaceDir: wsA,
      args: { ticketId: tStall.ticketId, verdict: "fail", missingBlocks: ["端口回环"], report: "启动时仍报 EADDRINUSE 端口冲突", actor: "verifier.qa" },
    })).structuredContent.data;
    expect(fail1.autoReworked).toBe(true);
    expect(fail1.escalatedToHuman).toBe(false);

    // 2nd submission fails with IDENTICAL symptom -> escalates early without wasting remaining 4 rounds
    await mcpCall(origin, "exo_organ", { op: "call", organId: "wb_submit", workspaceDir: wsA, args: { ticketId: tStall.ticketId, usageGuide: "v2 交付", actor: "worker.dev" } });
    const fail2 = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_review",
      workspaceDir: wsA,
      args: { ticketId: tStall.ticketId, verdict: "fail", missingBlocks: ["端口回环"], report: "启动时仍报 EADDRINUSE 端口冲突", actor: "verifier.qa" },
    })).structuredContent.data;
    expect(fail2.autoReworked).toBe(false);
    expect(fail2.escalatedToHuman).toBe(true);
    expect(fail2.stalledNoNewEvidence).toBe(true);
    expect(fail2.escalationQuestionId).toBeTruthy();

    // 5. Rich 4-element question in Project B + Snooze (does NOT change priority/close) + Project Resume ("我们回到外骨骼") + On-Demand Workspaces Overview
    const qB = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "wb_ticket",
      action: "defer",
      workspaceDir: wsB,
      args: {
        topic: "ChemSmith 化合物登记表",
        question: "自制化合物登记表是否先按课题组内部编号字段建表？",
        options: ["按组内编号建表", "补充 CAS 字段再建"],
        goal: "打通课题组自制化合物复用",
        previousDecision: "先看自制化合物登记表",
        changeSummary: "已对齐 3 位同门的常用表格字段",
        waitingImpact: "仅暂停建表，外骨骼项目与海报项目照常继续",
      },
    })).structuredContent.data;
    expect(qB.goal).toBe("打通课题组自制化合物复用");
    expect(qB.waitingImpact).toContain("照常继续");

    const snz = (await mcpCall(origin, "exo_bus", { op: "snooze_question", questionId: qB.questionId, snoozed: true })).structuredContent;
    expect(snz.ok).toBe(true);
    expect(snz.priorityChanged).toBe(false);
    expect(snz.resolved).toBe(false);

    // "我们回到外骨骼" (Project Resume on wsA): strictly scoped to wsA, zero leakage from wsB
    const resumeA = (await mcpCall(origin, "exo_exec", { op: "project_resume", workspaceDir: wsA })).structuredContent;
    expect(resumeA.ok).toBe(true);
    expect(resumeA.otherWorkspacesUntouched).toBe(true);
    expect(resumeA.availableDeliverables.verifiedTickets.map((t: any) => t.ticketId)).toContain(tArt.ticketId);
    expect(resumeA.pendingQuestions.some((q: any) => q.questionId === fail2.escalationQuestionId)).toBe(true);
    expect(resumeA.pendingQuestions.some((q: any) => q.topic.includes("ChemSmith"))).toBe(false);

    // On-Demand Workspaces Overview shows BOTH projects separately with verified deliverables & snoozed flag (and no hardcoded 10pm wording)
    const overview = (await mcpCall(origin, "exo_bus", { op: "overview" })).structuredContent;
    expect(overview.ok).toBe(true);
    expect(overview.projectCount).toBeGreaterThanOrEqual(2);
    expect(overview.continuedOnSchedule.some((t: any) => t.ticketId === tArt.ticketId)).toBe(true);
    const chemGroup = overview.needHumanByProject.find((g: any) => g.projectName === "Project-Chem");
    expect(chemGroup).toBeTruthy();
    expect(chemGroup.questions[0].snoozed).toBe(true);
    expect(chemGroup.questions[0].previousDecision).toBe("先看自制化合物登记表");
    expect(JSON.stringify(overview)).not.toContain("今晚十点");

    // Verify neutral HTTP route GET /api/exoskeleton/workspaces/overview returns 200 and removed route returns 404
    const httpOverviewRes = await fetch(`${origin}/api/exoskeleton/workspaces/overview`);
    expect(httpOverviewRes.status).toBe(200);
    const httpOverview = await httpOverviewRes.json();
    expect(httpOverview.ok).toBe(true);
    expect(httpOverview.projectCount).toBeGreaterThanOrEqual(2);

    const legacyDigestRes = await fetch(`${origin}/api/exoskeleton/digest/overview`);
    expect(legacyDigestRes.status).toBe(404);

    // 6. Physical policy enforcement gate on external organ calls & cross-host session relay
    await mcpCall(origin, "exo_bus", {
      op: "set_policy",
      resourceBounds: { noExtraCost: true, confirmBeforeExternalShare: true },
    });
    const blockedPaidExt = await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "file-classifier-rpc",
      action: "paid_scan",
      estimatedCost: 2.5,
      workspaceDir: wsA,
    });
    expect(blockedPaidExt.isError).toBe(true);
    expect(blockedPaidExt.structuredContent?.blockedByPolicy).toBe(true);
    expect(blockedPaidExt.structuredContent?.reason).toBe("extra_cost_blocked");
    expect(rpcCalls).toHaveLength(1); // Physically blocked before reaching external RPC server

    const blockedRelay = await postJson(`${origin}/api/exoskeleton/sessions/send`, {
      targetHostId: "antigravity",
      message: "测试付费跨宿主消息",
      extraCost: true,
      workspaceDir: wsA,
    });
    expect(blockedRelay.status).toBe(403);
    expect(blockedRelay.data?.blockedByPolicy).toBe(true);
    expect(blockedRelay.data?.reason).toBe("extra_cost_blocked");

    // Pause rule blocks dispatch for matching project until revoked
    const pausePol = (await mcpCall(origin, "exo_bus", {
      op: "set_policy",
      action: "add_rule",
      rule: { id: "pause-exo", project: "Project-Exo", mode: "pause", text: "Project-Exo 暂停自动派发" },
    })).structuredContent;
    expect(pausePol.ok).toBe(true);
    const blockedPaused = await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "file-classifier-rpc",
      action: "scan",
      workspaceDir: wsA,
    });
    expect(blockedPaused.isError).toBe(true);
    expect(blockedPaused.structuredContent?.reason).toBe("project_paused_by_policy");
    expect(rpcCalls).toHaveLength(1);

    // Revoking pause rule restores normal execution immediately
    await mcpCall(origin, "exo_bus", { op: "set_policy", action: "revoke_rule", ruleId: "pause-exo" });
    const resumedExt = (await mcpCall(origin, "exo_organ", {
      op: "call",
      organId: "file-classifier-rpc",
      action: "scan",
      workspaceDir: wsA,
    })).structuredContent;
    expect(resumedExt.ok).toBe(true);
    expect(rpcCalls).toHaveLength(2);

    // 7. End-to-end Agent Omniscience Manifest via exo_bus(op="manifest"): compact by default, full=true for full schema
    const compactManifestRes = (await mcpCall(origin, "exo_bus", { op: "manifest", workspaceDir: wsA })).structuredContent;
    expect(compactManifestRes.ok).toBe(true);
    expect(compactManifestRes.compact).toBe(true);
    expect(compactManifestRes.liveSnapshot?.installedExtensions?.some((e: any) => e.id === "realtime-3d-explorer" && e.replacesDefaultView === "preview")).toBe(true);
    expect(compactManifestRes.liveSnapshot?.workspaces?.workspaceCount).toBeGreaterThanOrEqual(2);

    const manifestRes = (await mcpCall(origin, "exo_bus", { op: "manifest", workspaceDir: wsA, full: true })).structuredContent;
    expect(manifestRes.ok).toBe(true);
    expect(manifestRes.designContract).toBeTruthy();
    expect(manifestRes.primitives?.tools?.exo_bus?.ops?.some((o: any) => o.op === "manifest")).toBe(true);
    expect(manifestRes.primitives?.tools?.exo_organ?.ops?.some((o: any) => o.op === "review_dispatch")).toBe(true);
    expect(manifestRes.capabilities?.extensions?.some((e: any) => e.id === "realtime-3d-explorer" && e.replaces === "preview")).toBe(true);
    expect(manifestRes.liveSnapshot?.workspaces?.workspaceCount).toBeGreaterThanOrEqual(2);

    // 8. End-to-end concurrent blind review dispatch via exo_organ(op="review_dispatch")
    const revSrv = http.createServer((req, res) => {
      let raw = "";
      req.setEncoding("utf8");
      req.on("data", (c) => { raw += c; });
      req.on("end", () => {
        const body = raw.trim() ? JSON.parse(raw) : {};
        const isRevA = body.extensionId === "blind-rev-a";
        res.setHeader("content-type", "application/json; charset=utf-8");
        res.end(JSON.stringify({
          ok: true,
          reply: JSON.stringify({
            verdict: "ok",
            summary: isRevA ? "模型A评审通过" : "模型B发现日期差异",
            claims: [{ field: "交付日期", value: isRevA ? "12月25日" : "12月26日", citation: "plan.md:1" }],
          }),
        }));
      });
    });
    await listenIsolatedHttp(revSrv);
    const revPort = (revSrv.address() as { port: number }).port;
    cleanups.push(() => new Promise<void>((r) => { (revSrv as any).closeAllConnections?.(); revSrv.close(() => r()); }));

    await mcpCall(origin, "exo_organ", { op: "register_extension", id: "blind-rev-a", name: "独立评审A", slot: "organ", endpoint: `http://127.0.0.1:${revPort}/rev-a` });
    await mcpCall(origin, "exo_organ", { op: "register_extension", id: "blind-rev-b", name: "独立评审B", slot: "organ", endpoint: `http://127.0.0.1:${revPort}/rev-b` });

    const dispatched = (await mcpCall(origin, "exo_organ", {
      op: "review_dispatch",
      workspaceDir: wsA,
      topic: "总装联调异构盲审测试",
      prompt: "请独立核查交付日期。",
      targets: [
        { organId: "blind-rev-a", reviewerId: "rev-a", model: "model-alpha" },
        { organId: "blind-rev-b", reviewerId: "rev-b", model: "model-beta" },
      ],
    })).structuredContent;
    expect(dispatched.ok).toBe(true);
    expect(dispatched.compare?.independentMultiModel).toBe(true);
    expect(dispatched.compare?.needsHumanDecision).toBe(true);
    expect(dispatched.compare?.conflicts).toHaveLength(1);
  }, 25_000);
});
