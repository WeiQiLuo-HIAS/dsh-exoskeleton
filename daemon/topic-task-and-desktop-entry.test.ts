import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import vm from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { renderCockpitScript } from "./cockpit-script.mjs";
import { renderCockpitStyles } from "./cockpit-styles.mjs";
import { mountHandoffPackRoutes } from "./handoff-pack.mjs";
import {
  DESKTOP_ADVANCED_NAV_LABEL,
  DESKTOP_DEPRECATED_UI_TERMS,
  DESKTOP_PRIMARY_NAV_LABELS,
} from "./product-truth.mjs";
import { createHttpWebServerAdapter } from "./server.mjs";
import { mountSpaceRecipeRoutes } from "./space-recipe.mjs";
import { renderStandaloneHtml } from "./standalone-ui.mjs";
import { mountSurfaceRoutes } from "./surface-routes.mjs";

const EMOJI_RE = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{1F1E6}-\u{1F1FF}\u231A-\u231B\u23E9-\u23FA\u25AA-\u25FE\u2934-\u2935\u2B05-\u2B55]/u;
const FORBIDDEN_JARGON = ["活画布", "小耳标", "拍板卡", "快照", "标过时", "单真值", "宿主壳", "AI 钥匙"];

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function startTestServer(webServer: ReturnType<typeof createHttpWebServerAdapter>) {
  const server = http.createServer((req, res) => {
    void webServer.dispatch(req, res);
  });
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(0, "127.0.0.1", () => resolveListen());
  });
  const addr = server.address() as { port: number };
  webServer.setAddress("127.0.0.1", addr.port);
  cleanups.push(
    () =>
      new Promise<void>((resolveClose) => {
        try {
          (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
          server.close(() => resolveClose());
        } catch {
          resolveClose();
        }
      }),
  );
  return { server, port: addr.port, origin: `http://127.0.0.1:${addr.port}` };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try {
      await cleanups.pop()!();
    } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    try {
      rmSync(tempDirs.pop()!, { recursive: true, force: true });
    } catch { /* ignore */ }
  }
});

describe("Topic-only tasks, workspace-free handoff results, and desktop quick-entry", () => {
  it("isolates multiple spaceId/topicId buckets from disk workspaces and aggregates topicTasks on /surface/state", async () => {
    const root = makeTempDir("exo-surface-topic-");
    const exoHome = join(root, "exo");
    const wsDir = join(root, "disk-proj");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    let fakeNow = Date.parse("2026-12-29T05:00:00.000Z");
    const webServer = createHttpWebServerAdapter();
    const surface = mountSurfaceRoutes(webServer, {
      exoHome,
      nowFn: () => fakeNow,
      getWorkspaceDir: () => wsDir,
    });
    cleanups.push(() => surface.dispose());
    const { origin } = await startTestServer(webServer);

    // 1. Update disk workspace bucket independently
    const wsAsm = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceDir: wsDir,
        goal: "重构桌面前端模块",
        attentionState: "hands_off",
        steps: [{ title: "改样式", status: "in_progress" }],
      }),
    });
    expect(wsAsm.status).toBe(200);

    // 2. Update first workspace-free topic via spaceId
    fakeNow += 10_000;
    const t1Asm = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spaceId: "topic-alpha",
        goal: "多脑讨论论文选题方向",
        attentionState: "hands_off",
        lastActionSummary: "已收集 3 个备选方向",
        steps: [
          { title: "整理候选选题", status: "done" },
          { title: "对比实验可行性", status: "in_progress" },
        ],
        lanes: [{ id: "brain-a", name: "观点 A", status: "running", step: "评估创新点" }],
        artifacts: [{ kind: "file", label: "选题对比草稿", detail: "3 个方案" }],
      }),
    });
    expect(t1Asm.status).toBe(200);
    const t1Body = (await t1Asm.json()) as {
      spaceId?: string;
      workspaceDir?: string;
      taskGlass: { goal: string };
    };
    expect(t1Body.spaceId).toBe("topic-alpha");
    expect(t1Body.workspaceDir).toBeUndefined();
    expect(t1Body.taskGlass.goal).toBe("多脑讨论论文选题方向");

    // 3. Update second workspace-free topic via topicId only
    fakeNow += 10_000;
    const t2Asm = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        topicId: "topic-beta",
        goal: "匿名讨论产品定价策略",
        attentionState: "need_human",
        lastActionSummary: "两种方案存在分歧，等你拍板",
        steps: [{ title: "收集盲审意见", status: "done" }],
      }),
    });
    expect(t2Asm.status).toBe(200);
    const t2Body = (await t2Asm.json()) as {
      scopeKey?: string;
      spaceId?: string;
      topicId?: string;
      workspaceDir?: string;
    };
    expect(t2Body.scopeKey).toBe("topic:topic-beta");
    expect(t2Body.spaceId).toBeUndefined();
    expect(t2Body.topicId).toBe("topic-beta");
    expect(t2Body.workspaceDir).toBeUndefined();

    // 4. Incremental stepUpdate on topic-alpha must not leak to topic-beta or disk wsDir
    fakeNow += 5_000;
    const t1Step = await fetch(`${origin}/api/exoskeleton/surface/assemble`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spaceId: "topic-alpha",
        stepUpdate: { title: "对比实验可行性", status: "done" },
      }),
    });
    expect(t1Step.status).toBe(200);

    // 5. GET /surface/state without workspaceDir aggregates active topicTasks (newest updatedAt first)
    const globalState = (await (await fetch(`${origin}/api/exoskeleton/surface/state`)).json()) as {
      ok: boolean;
      taskGlass: { goal: string };
      topicTasks: Array<{
        scopeKey: string;
        spaceId: string;
        topicId: string;
        goal: string;
        attentionState: string;
        steps: Array<{ title: string; status: string }>;
        lanes: Array<{ id: string }>;
        artifacts: Array<{ label: string }>;
        updatedAt: string;
      }>;
    };
    expect(globalState.ok).toBe(true);
    expect(globalState.taskGlass.goal).toBe("");
    expect(Array.isArray(globalState.topicTasks)).toBe(true);
    expect(globalState.topicTasks).toHaveLength(2);
    expect(globalState.topicTasks[0].spaceId).toBe("topic-alpha");
    expect(globalState.topicTasks[0].goal).toBe("多脑讨论论文选题方向");
    expect(globalState.topicTasks[0].steps.find((s) => s.title === "对比实验可行性")?.status).toBe("done");
    expect(globalState.topicTasks[0].lanes).toHaveLength(1);
    expect(globalState.topicTasks[0].artifacts[0].label).toBe("选题对比草稿");
    expect(typeof globalState.topicTasks[0].updatedAt).toBe("string");
    expect(globalState.topicTasks[1].topicId).toBe("topic-beta");
    expect(globalState.topicTasks[1].attentionState).toBe("need_human");

    // 6. GET /surface/state?workspaceDir=...&includeTopics=1 returns disk bucket + topicTasks without mixing
    const wsWithTopics = (await (
      await fetch(`${origin}/api/exoskeleton/surface/state?workspaceDir=${encodeURIComponent(wsDir)}&includeTopics=1`)
    ).json()) as {
      workspaceDir: string;
      taskGlass: { goal: string };
      topicTasks: Array<{ spaceId: string; topicId: string }>;
    };
    expect(wsWithTopics.workspaceDir).toBe(wsDir);
    expect(wsWithTopics.taskGlass.goal).toBe("重构桌面前端模块");
    expect(wsWithTopics.topicTasks.map((t) => t.topicId || t.spaceId)).toEqual(["topic-alpha", "topic-beta"]);

    // 7. GET /surface/state?workspaceDir=... (without includeTopics) keeps disk bucket clean
    const wsOnly = (await (
      await fetch(`${origin}/api/exoskeleton/surface/state?workspaceDir=${encodeURIComponent(wsDir)}`)
    ).json()) as {
      taskGlass: { goal: string };
      topicTasks?: unknown;
    };
    expect(wsOnly.taskGlass.goal).toBe("重构桌面前端模块");
    expect(wsOnly.topicTasks).toBeUndefined();
  });

  it("isolates two interleaved topics within the same spaceId, aligns 100-char topicId length, and restores persisted topicTasks after restart", async () => {
    const root = makeTempDir("exo-surface-persist-");
    const exoHome = join(root, "exo");
    const wsDir = join(root, "disk-proj");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsDir, { recursive: true });

    let fakeNow = Date.parse("2026-12-29T06:00:00.000Z");
    const sharedSpaceId = "space-shared-brain";
    const topicOneId = `topic-alpha-${"1".repeat(82)}`; // 94 chars (> 80, <= 100) to verify 100-char alignment
    const topicTwoId = "topic-beta-second";
    expect(topicOneId.length).toBe(94);

    const webServer1 = createHttpWebServerAdapter();
    const surface1 = mountSurfaceRoutes(webServer1, {
      exoHome,
      nowFn: () => fakeNow,
      getWorkspaceDir: () => wsDir,
    });
    const srv1 = await startTestServer(webServer1);

    try {
      // Interleave writes for two distinct topics inside the SAME spaceId
      const r1 = await fetch(`${srv1.origin}/api/exoskeleton/surface/assemble`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spaceId: sharedSpaceId,
          topicId: topicOneId,
          roomId: "room-shared-1",
          originHostId: "antigravity",
          originSessionId: "sess-one",
          prompt: "原话一：帮我找三个脑子对比实验路线 A 和 B",
          goal: "对比实验路线 A/B",
          attentionState: "hands_off",
          lastActionSummary: "路线 A 已完成初评",
          steps: [
            { title: "拆解路线 A", status: "done" },
            { title: "拆解路线 B", status: "in_progress" },
          ],
          artifacts: [{ kind: "file", label: "路线对比表", detail: "初版" }],
        }),
      });
      expect(r1.status).toBe(200);

      fakeNow += 8_000;
      const r2 = await fetch(`${srv1.origin}/api/exoskeleton/surface/assemble`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spaceId: sharedSpaceId,
          topicId: topicTwoId,
          roomId: "room-shared-2",
          originHostId: "dsh",
          originSessionId: "sess-two",
          originText: "原话二：匿名评审这份中期答辩讲稿结构",
          goal: "匿名评审答辩讲稿",
          attentionState: "need_human",
          lastActionSummary: "两位审稿人对开场节奏意见不同",
          resultSummary: "建议把核心结论提前到第 2 页并压缩背景铺垫",
          steps: [{ title: "盲审讲稿结构", status: "done" }],
          artifacts: [{ kind: "preview", label: "讲稿修订建议", detail: "3 条要点" }],
        }),
      });
      expect(r2.status).toBe(200);

      // Update topicOne again after topicTwo -> must NOT overwrite topicTwo!
      fakeNow += 5_000;
      const r1Update = await fetch(`${srv1.origin}/api/exoskeleton/surface/assemble`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          spaceId: sharedSpaceId,
          topicId: topicOneId,
          attentionState: "done",
          resultSummary: "三方一致推荐先跑路线 B 的低成本预实验",
          stepUpdate: { title: "拆解路线 B", status: "done" },
        }),
      });
      expect(r1Update.status).toBe(200);

      // Verify both topics remain 100% isolated inside the same spaceId and keep full 94-char topicId
      const qOne = (await (
        await fetch(
          `${srv1.origin}/api/exoskeleton/surface/state?spaceId=${encodeURIComponent(sharedSpaceId)}&topicId=${encodeURIComponent(topicOneId)}`,
        )
      ).json()) as {
        scopeKey: string;
        spaceId: string;
        topicId: string;
        prompt: string;
        originText: string;
        resultSummary: string;
        roomId: string;
        originSessionId: string;
        workspaceDir?: string;
        taskGlass: { goal: string; attentionState: string; steps: Array<{ title: string; status: string }> };
      };
      expect(qOne.scopeKey).toBe(`space:${sharedSpaceId}:topic:${topicOneId}`);
      expect(qOne.spaceId).toBe(sharedSpaceId);
      expect(qOne.topicId).toBe(topicOneId);
      expect(qOne.topicId.length).toBe(94);
      expect(qOne.workspaceDir).toBeUndefined();
      expect(qOne.prompt).toBe("原话一：帮我找三个脑子对比实验路线 A 和 B");
      expect(qOne.resultSummary).toBe("三方一致推荐先跑路线 B 的低成本预实验");
      expect(qOne.roomId).toBe("room-shared-1");
      expect(qOne.originSessionId).toBe("sess-one");
      expect(qOne.taskGlass.goal).toBe("对比实验路线 A/B");
      expect(qOne.taskGlass.attentionState).toBe("done");
      expect(qOne.taskGlass.steps).toEqual([
        { title: "拆解路线 A", status: "done" },
        { title: "拆解路线 B", status: "done" },
      ]);

      const qTwo = (await (
        await fetch(
          `${srv1.origin}/api/exoskeleton/surface/state?spaceId=${encodeURIComponent(sharedSpaceId)}&topicId=${encodeURIComponent(topicTwoId)}`,
        )
      ).json()) as {
        scopeKey: string;
        topicId: string;
        prompt: string;
        originText: string;
        resultSummary: string;
        taskGlass: { goal: string; attentionState: string; steps: Array<{ title: string; status: string }> };
      };
      expect(qTwo.scopeKey).toBe(`space:${sharedSpaceId}:topic:${topicTwoId}`);
      expect(qTwo.topicId).toBe(topicTwoId);
      expect(qTwo.prompt).toBe("原话二：匿名评审这份中期答辩讲稿结构");
      expect(qTwo.originText).toBe("原话二：匿名评审这份中期答辩讲稿结构");
      expect(qTwo.resultSummary).toBe("建议把核心结论提前到第 2 页并压缩背景铺垫");
      expect(qTwo.taskGlass.goal).toBe("匿名评审答辩讲稿");
      expect(qTwo.taskGlass.attentionState).toBe("need_human");
      expect(qTwo.taskGlass.steps).toEqual([{ title: "盲审讲稿结构", status: "done" }]);

      // Confirm persisted file exists on disk
      const persistFile = join(exoHome, "surface-topic-tasks.json");
      expect(existsSync(persistFile)).toBe(true);
      const rawDisk = JSON.parse(readFileSync(persistFile, "utf8")) as { tasks: Array<{ topicId: string }> };
      expect(rawDisk.tasks.map((t) => t.topicId)).toEqual(expect.arrayContaining([topicOneId, topicTwoId]));
    } finally {
      surface1.dispose();
    }

    // Simulate daemon restart by mounting a brand-new surface instance over the same exoHome
    const webServer2 = createHttpWebServerAdapter();
    const surface2 = mountSurfaceRoutes(webServer2, {
      exoHome,
      nowFn: () => fakeNow + 1_000,
      getWorkspaceDir: () => wsDir,
    });
    cleanups.push(() => surface2.dispose());
    const srv2 = await startTestServer(webServer2);

    const restoredGlobal = (await (await fetch(`${srv2.origin}/api/exoskeleton/surface/state`)).json()) as {
      topicTasks: Array<{
        scopeKey: string;
        spaceId: string;
        topicId: string;
        roomId?: string;
        originSessionId?: string;
        prompt?: string;
        originText?: string;
        resultSummary?: string;
        goal: string;
        attentionState: string;
        steps: Array<{ title: string; status: string }>;
        artifacts: Array<{ label: string }>;
      }>;
    };
    expect(restoredGlobal.topicTasks).toHaveLength(2);
    const restoredOne = restoredGlobal.topicTasks.find((t) => t.topicId === topicOneId);
    const restoredTwo = restoredGlobal.topicTasks.find((t) => t.topicId === topicTwoId);
    expect(restoredOne).toMatchObject({
      spaceId: sharedSpaceId,
      topicId: topicOneId,
      roomId: "room-shared-1",
      originSessionId: "sess-one",
      prompt: "原话一：帮我找三个脑子对比实验路线 A 和 B",
      originText: "原话一：帮我找三个脑子对比实验路线 A 和 B",
      resultSummary: "三方一致推荐先跑路线 B 的低成本预实验",
      goal: "对比实验路线 A/B",
      attentionState: "done",
    });
    expect(restoredOne?.steps).toEqual([
      { title: "拆解路线 A", status: "done" },
      { title: "拆解路线 B", status: "done" },
    ]);
    expect(restoredOne?.artifacts[0]?.label).toBe("路线对比表");

    expect(restoredTwo).toMatchObject({
      spaceId: sharedSpaceId,
      topicId: topicTwoId,
      roomId: "room-shared-2",
      originSessionId: "sess-two",
      prompt: "原话二：匿名评审这份中期答辩讲稿结构",
      resultSummary: "建议把核心结论提前到第 2 页并压缩背景铺垫",
      goal: "匿名评审答辩讲稿",
      attentionState: "need_human",
    });
    expect(restoredTwo?.artifacts[0]?.label).toBe("讲稿修订建议");
  });

  it("supports workspace-free handoff emitReady/listReady/ackReady with topicId/spaceId/roomId while keeping workspaceDir compatible", async () => {
    const root = makeTempDir("exo-handoff-topic-");
    const exoHome = join(root, "exo");
    const wsA = join(root, "proj-a");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(wsA, { recursive: true });

    const emitted: Array<{ name: string; payload: Record<string, unknown> }> = [];
    const webServer = createHttpWebServerAdapter();
    const api = mountHandoffPackRoutes(webServer, {
      exoHome,
      getActiveWorkspaceDir: () => wsA,
      emitEvent: (name: string, payload: Record<string, unknown>) => emitted.push({ name, payload }),
    });
    cleanups.push(() => api.dispose());
    const { origin } = await startTestServer(webServer);

    // 1. Emit workspace-free multi_brain topic handoff result
    const topicEmitRes = await fetch(`${origin}/api/exoskeleton/handoff/emit-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        topicId: "topic-mb-1",
        spaceId: "space-mb-1",
        roomId: "room-mb-1",
        originHostId: "antigravity",
        originSessionId: "sess-origin-42",
        sourceKind: "multi_brain",
        title: "三方盲审完成：建议先落地极简入口",
        summaryLines: [
          "三位独立模型一致建议首屏只保留一行输入，不增加学习成本",
          "同时已屏蔽敏感凭据 api_key=sk-proj-secret9876543210abcdef",
        ],
      }),
    });
    expect(topicEmitRes.status).toBe(200);
    const topicEmit = (await topicEmitRes.json()) as {
      ok: boolean;
      event: string;
      handoffId: string;
      payload: {
        workspaceDir: string;
        projectName: string;
        topicId: string;
        spaceId: string;
        roomId: string;
        originHostId: string;
        originSessionId: string;
        sourceKind: string;
        summaryLines: string[];
      };
      pushDecision: {
        shouldPush: boolean;
        category: string;
        card: { topicId?: string; spaceId?: string; roomId?: string; sourceKind?: string; projectName?: string };
      };
    };
    expect(topicEmit.ok).toBe(true);
    expect(topicEmit.event).toBe("task.handoff_ready");
    expect(topicEmit.payload.workspaceDir).toBe("");
    expect(topicEmit.payload.projectName).toBe("自由话题");
    expect(topicEmit.payload.topicId).toBe("topic-mb-1");
    expect(topicEmit.payload.spaceId).toBe("space-mb-1");
    expect(topicEmit.payload.roomId).toBe("room-mb-1");
    expect(topicEmit.payload.originHostId).toBe("antigravity");
    expect(topicEmit.payload.originSessionId).toBe("sess-origin-42");
    expect(topicEmit.payload.sourceKind).toBe("multi_brain");
    expect(topicEmit.payload.summaryLines[1]).not.toContain("sk-proj-secret9876543210abcdef");
    expect(topicEmit.pushDecision.shouldPush).toBe(true);
    expect(topicEmit.pushDecision.card.topicId).toBe("topic-mb-1");
    expect(topicEmit.pushDecision.card.sourceKind).toBe("multi_brain");
    expect(topicEmit.pushDecision.card.projectName).toBe("自由话题");

    // 2. Emit traditional workspace-bound handoff result (100% backward compatibility)
    const wsEmitRes = await fetch(`${origin}/api/exoskeleton/handoff/emit-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        projectName: "proj-a",
        title: "项目单测全绿",
        summaryLines: ["核心模块全部通过"],
        workspaceDir: wsA,
        changedFilesCount: 3,
        testSummary: "12/12 过关",
      }),
    });
    expect(wsEmitRes.status).toBe(200);
    const wsEmit = (await wsEmitRes.json()) as {
      ok: boolean;
      handoffId: string;
      payload: { workspaceDir: string; sourceKind: string };
    };
    expect(wsEmit.payload.workspaceDir).toBe(wsA);
    expect(wsEmit.payload.sourceKind).toBe("project_handoff");

    // 3. Emit legacy call with neither workspaceDir nor topicId -> falls back to activeWorkspaceDir
    const legacyRes = await fetch(`${origin}/api/exoskeleton/handoff/emit-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "兼容旧版无参工作区调用",
        summaryLines: ["应回退到当前活跃工作区"],
      }),
    });
    expect(legacyRes.status).toBe(200);
    const legacyBody = (await legacyRes.json()) as { payload: { workspaceDir: string } };
    expect(legacyBody.payload.workspaceDir).toBe(wsA);

    // 4. Filter listReady by topicId, spaceId, roomId, and workspaceDir
    const allReady = (await (await fetch(`${origin}/api/exoskeleton/handoff/ready`)).json()) as { count: number };
    expect(allReady.count).toBe(3);

    const byTopic = (await (await fetch(`${origin}/api/exoskeleton/handoff/ready?topicId=topic-mb-1`)).json()) as {
      count: number;
      items: Array<{ handoffId: string }>;
    };
    expect(byTopic.count).toBe(1);
    expect(byTopic.items[0].handoffId).toBe(topicEmit.handoffId);

    const bySpace = (await (await fetch(`${origin}/api/exoskeleton/handoff/ready?spaceId=space-mb-1`)).json()) as {
      count: number;
      items: Array<{ handoffId: string }>;
    };
    expect(bySpace.count).toBe(1);
    expect(bySpace.items[0].handoffId).toBe(topicEmit.handoffId);

    const byRoom = (await (await fetch(`${origin}/api/exoskeleton/handoff/ready?roomId=room-mb-1`)).json()) as {
      count: number;
      items: Array<{ handoffId: string }>;
    };
    expect(byRoom.count).toBe(1);
    expect(byRoom.items[0].handoffId).toBe(topicEmit.handoffId);

    const byWs = (await (
      await fetch(`${origin}/api/exoskeleton/handoff/ready?workspaceDir=${encodeURIComponent(wsA)}`)
    ).json()) as {
      count: number;
      items: Array<{ handoffId: string }>;
    };
    expect(byWs.count).toBe(2);
    expect(byWs.items.some((x) => x.handoffId === topicEmit.handoffId)).toBe(false);

    // 5. Persistence across fresh mount before ack
    const wsReloadServer = createHttpWebServerAdapter();
    const reloadedApi = mountHandoffPackRoutes(wsReloadServer, { exoHome, getActiveWorkspaceDir: () => wsA });
    cleanups.push(() => reloadedApi.dispose());
    expect(reloadedApi.listReady({ topicId: "topic-mb-1" }).count).toBe(1);

    // 6. Ack workspace-free topic item and verify event carries origin coordinates
    const ackRes = await fetch(`${origin}/api/exoskeleton/handoff/ack-ready`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ handoffId: topicEmit.handoffId }),
    });
    expect(ackRes.status).toBe(200);
    const ackEvt = emitted.find((e) => e.name === "task.handoff_acked");
    expect(ackEvt?.payload).toMatchObject({
      handoffId: topicEmit.handoffId,
      topicId: "topic-mb-1",
      spaceId: "space-mb-1",
      roomId: "room-mb-1",
      originHostId: "antigravity",
      originSessionId: "sess-origin-42",
      sourceKind: "multi_brain",
    });

    const afterAck = (await (await fetch(`${origin}/api/exoskeleton/handoff/ready?topicId=topic-mb-1`)).json()) as {
      count: number;
    };
    expect(afterAck.count).toBe(0);
    const withAcked = (await (
      await fetch(`${origin}/api/exoskeleton/handoff/ready?topicId=topic-mb-1&includeAcked=1`)
    ).json()) as { count: number };
    expect(withAcked.count).toBe(1);
  });

  it("exposes /api/exoskeleton/space/create compatibility alias for workspace-free topic spaces", async () => {
    const exoHome = makeTempDir("exo-space-alias-");
    const webServer = createHttpWebServerAdapter();
    const spaceApi = mountSpaceRecipeRoutes(webServer, { exoHome });
    cleanups.push(() => spaceApi.dispose());
    const { origin } = await startTestServer(webServer);

    const res = await fetch(`${origin}/api/exoskeleton/space/create`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "周末郊游头脑风暴", templateId: "blank" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; space: { spaceId: string; isTopicSpace: boolean; workspaceDir: string } };
    expect(body.ok).toBe(true);
    expect(body.space.isTopicSpace).toBe(true);
    expect(body.space.workspaceDir).toBe("");
  });

  it("compiles standalone-ui + cockpit-client cleanly with zero jargon/emoji and wires quick-entry, multi-brain hook, and topic/ready views", async () => {
    const html = renderStandaloneHtml({ version: "0.7.0", apiPrefix: "/api/workbench-v2", port: 49152 });
    const script = renderCockpitScript({ apiPrefix: "/api/workbench-v2" });
    const css = renderCockpitStyles();

    // 1. Static invariants: syntax, zero emoji, zero deprecated/forbidden jargon, all primary nav preserved
    expect(html.match(EMOJI_RE)).toBeNull();
    expect(script.match(EMOJI_RE)).toBeNull();
    expect(css.match(EMOJI_RE)).toBeNull();
    for (const navLabel of DESKTOP_PRIMARY_NAV_LABELS) {
      expect(html).toContain(navLabel);
    }
    expect(html).toContain(DESKTOP_ADVANCED_NAV_LABEL);
    for (const banned of DESKTOP_DEPRECATED_UI_TERMS) {
      expect(html.includes(banned), `Deprecated UI term "${banned}" found in standalone-ui`).toBe(false);
      expect(script.includes(banned), `Deprecated UI term "${banned}" found in cockpit-script`).toBe(false);
    }
    const visibleHtml = html.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<style[\s\S]*?<\/style>/gi, "");
    for (const banned of FORBIDDEN_JARGON) {
      expect(visibleHtml.includes(banned), `Forbidden jargon "${banned}" leaked into visible standalone-ui`).toBe(false);
    }

    const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
    expect(scripts.length).toBeGreaterThanOrEqual(2);
    for (const code of scripts) {
      expect(() => new Function(code)).not.toThrow();
    }
    expect(() => new Function(script)).not.toThrow();

    // 2. Quick-entry DOM & styles & hook & unified thought contract presence
    expect(html).toContain('id="homeQuickInput"');
    expect(html).toContain('id="homeQuickSendBtn"');
    expect(html).toContain('id="homeQuickMultiBrainToggle"');
    expect(html).toContain('id="homeQuickThoughtPanel"');
    expect(html).toContain('id="homeQuickResultStrip"');
    expect(html).toContain('id="homeTopicTasksBox"');
    expect(script).toContain("__EXO_MULTI_BRAIN_DISPATCH__");
    expect(script).toContain("/api/exoskeleton/thought");
    expect(script).toContain("thought.updated");
    expect(script).toContain("#thought=");
    expect(css).toContain(".home-quick-composer");
    expect(css).toContain(".home-quick-chip.is-active");
    expect(css).toContain(".home-quick-thought-panel");
    expect(css).toContain(".ready-card");

    // 3. Sandboxed runtime verification of quick-entry routing, unified /thought contract & redlines
    const makeEl = (id: string) => {
      const classes = new Set<string>();
      return {
        id,
        value: "",
        disabled: false,
        textContent: "",
        innerHTML: "",
        attrs: {} as Record<string, string>,
        classList: {
          add: (...c: string[]) => c.forEach((x) => classes.add(x)),
          remove: (...c: string[]) => c.forEach((x) => classes.delete(x)),
          contains: (c: string) => classes.has(c),
          toggle: (c: string, force?: boolean) => {
            const on = force === undefined ? !classes.has(c) : Boolean(force);
            if (on) classes.add(c); else classes.delete(c);
            return on;
          },
        },
        setAttribute(k: string, v: string) { this.attrs[k] = String(v); },
        getAttribute(k: string) { return this.attrs[k] || ""; },
        focus() {},
      };
    };

    const dom: Record<string, ReturnType<typeof makeEl>> = {
      homeQuickInput: makeEl("homeQuickInput"),
      homeQuickSendBtn: makeEl("homeQuickSendBtn"),
      homeQuickMultiBrainToggle: makeEl("homeQuickMultiBrainToggle"),
      homeQuickThoughtPanel: makeEl("homeQuickThoughtPanel"),
      homeQuickResultStrip: makeEl("homeQuickResultStrip"),
      homeQuietStrip: makeEl("homeQuietStrip"),
      pendingDecisionsCard: makeEl("pendingDecisionsCard"),
      homeTopicTasksBox: makeEl("homeTopicTasksBox"),
      desktopDiscoverBox: makeEl("desktopDiscoverBox"),
      workspacesOverviewBox: makeEl("workspacesOverviewBox"),
      collabContent: makeEl("collabContent"),
      createSpaceNameInput: makeEl("createSpaceNameInput"),
      createSpacePersonaInput: makeEl("createSpacePersonaInput"),
      catalogItemsGrid: makeEl("catalogItemsGrid"),
      catalogCategoryTabs: makeEl("catalogCategoryTabs"),
      catalogSearchInput: makeEl("catalogSearchInput"),
    };
    const calls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
    let thoughtCreateResponder = (body: Record<string, unknown> | null): Record<string, unknown> => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        topicId: "th-open-001",
        title: String(body?.title || "多脑议题"),
        state: (Array.isArray(body?.participants) && body.participants.length > 0) || body?.preset === "pair" ? "discussing" : "open",
        status: (Array.isArray(body?.participants) && body.participants.length > 0) || body?.preset === "pair" ? "discussing" : "open",
        anonymous: Boolean(body?.anonymous),
        anonymousSupported: true,
        openUrl: "/rooms#thought=th-open-001",
        participants: Array.isArray(body?.participants)
          ? body.participants
          : (body?.preset === "pair"
            ? [{ host: "codex", model: "o3" }, { host: "antigravity", model: "gemini-pro" }]
            : []),
      },
    });
    let thoughtReadResponder = (body: Record<string, unknown> | null): Record<string, unknown> => {
      if (body?.topicId === "th-stale-001") {
        return {
          ok: true,
          status: 200,
          data: {
            ok: true,
            topic: {
              topicId: "th-stale-001",
              title: "预算边界讨论",
              question: "新功能要不要引入云端依赖？",
              status: "concluded",
            },
            floors: [
              { floorId: "f1", author: "观点 A", text: "早期评估可用免费额度" },
              { floorId: "f2", author: "用户新补充", text: "补充硬约束：必须 100% 纯离线零云端调用" },
            ],
            pendingVerifications: [],
            conclusion: {
              stale: true,
              summary: "过期旧结论：可以接入外部云端服务",
            },
          },
        };
      }
      return {
        ok: true,
        status: 200,
        data: {
          ok: true,
          topic: { topicId: "th-open-001", title: "精简首页结构讨论", status: "concluded" },
          floors: [{ floorId: "f1" }, { floorId: "f2" }],
          pendingVerifications: [{ id: "v1" }],
          conclusion: { summary: "首页仅保留一行输入与多脑开关，复杂选项折叠按需展开。" },
        },
      };
    };
    const responses: Record<string, (body: Record<string, unknown> | null) => Record<string, unknown>> = {
      "/api/exoskeleton/mobile/chat": () => ({
        ok: true,
        status: 200,
        data: { ok: true, hostId: "dsh", hostName: "DSH", completed: true, reply: "今天优先推进无项目入口和成果回原处。" },
      }),
      "/api/exoskeleton/thought": (body) => {
        const act = String(body?.action || "");
        if (act === "models") {
          return {
            ok: true,
            status: 200,
            data: {
              ok: true,
              models: [
                { host: "codex", model: "o3", effort: "high", label: "Codex · o3" },
                { host: "antigravity", model: "gemini-pro", effort: "medium", label: "反重力 · Gemini" },
              ],
            },
          };
        }
        if (act === "create") return thoughtCreateResponder(body);
        if (act === "rethink") {
          return {
            ok: true,
            status: 200,
            data: { ok: true, topicId: body?.topicId, message: "已启动独立临时席位三思复核" },
          };
        }
        if (act === "list") {
          return {
            ok: true,
            status: 200,
            data: {
              ok: true,
              topics: [
                {
                  topicId: "th-open-001",
                  title: "精简首页结构讨论",
                  question: "多找几个脑子一起讨论如何精简首页",
                  status: "open",
                  anonymous: false,
                  participants: [],
                  updatedAt: "2026-12-29T05:15:00.000Z",
                },
                {
                  topicId: "th-stale-001",
                  title: "预算边界讨论",
                  question: "新功能要不要引入云端依赖？",
                  status: "concluded",
                  anonymous: false,
                  participants: [{ host: "codex", model: "o3" }],
                  conclusion: { stale: true, summary: "过期旧结论：可以接入外部云端服务" },
                  updatedAt: "2026-12-29T05:16:00.000Z",
                },
              ],
            },
          };
        }
        if (act === "read") return thoughtReadResponder(body);
        return { ok: true, status: 200, data: { ok: true } };
      },
      "/api/exoskeleton/handoff/ack-ready": () => ({
        ok: true,
        status: 200,
        data: { ok: true, handoffId: "HF-TOPIC-1" },
      }),
    };

    const toasts: string[] = [];
    const openedModals: string[] = [];
    const sandbox: Record<string, unknown> = {
      window: {},
      location: { origin: "http://127.0.0.1:18956" },
      document: {
        documentElement: { getAttribute: () => "light" },
        getElementById: (id: string) => dom[id] || null,
        querySelectorAll: () => [],
      },
      setTimeout,
      clearTimeout,
      __pushToast(m: string) { toasts.push(String(m || "")); },
      __openModal(id: string) { openedModals.push(String(id || "")); },
      __fetchMock(url: string, init?: { body?: string }) {
        const parsed = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : null;
        calls.push({ url, body: parsed });
        const fn = responses[url];
        return Promise.resolve(fn ? fn(parsed) : { ok: true, status: 200, data: { ok: true } });
      },
    };
    (sandbox.window as Record<string, unknown>) = sandbox;

    const instrumented = script.replace(
      "  boot();\n})();",
      "  fetchJson = __fetchMock;\n" +
      "  showToast = __pushToast;\n" +
      "  openModal = __openModal;\n" +
      "  refreshSpaces = refreshSurfaceState = refreshHandoffReadyItems = renderGlobalBadges = renderSideWorkbench = function () { return Promise.resolve(); };\n" +
      "  globalThis.api = { state, submitHomeQuickInput, renderHomeStage, renderCollabStage, renderCatalogModal, ackHandoffReadyItem, detectMultiBrainIntent, refreshThoughtModels, refreshThoughtTopics, readThoughtTopicDetail, rethinkThoughtTopic, delegateThoughtTopicWithFreshRead, buildRoomsEmbeddedUrl, thoughtModelKey, getThoughtStatusBadge };\n" +
      "})();",
    );
    vm.runInNewContext(instrumented, sandbox, { timeout: 2000 });
    const api = sandbox.api as {
      state: Record<string, unknown>;
      submitHomeQuickInput: () => Promise<void>;
      renderHomeStage: () => void;
      renderCollabStage: () => void;
      renderCatalogModal: () => void;
      ackHandoffReadyItem: (id: string) => Promise<void>;
      detectMultiBrainIntent: (t: string) => boolean;
      refreshThoughtModels: (force?: boolean) => Promise<void>;
      refreshThoughtTopics: () => Promise<void>;
      readThoughtTopicDetail: (tid: string) => Promise<void>;
      rethinkThoughtTopic: (tid: string) => Promise<void>;
      delegateThoughtTopicWithFreshRead: (tid: string) => Promise<void>;
      buildRoomsEmbeddedUrl: (ws?: string, thoughtId?: string) => string;
      thoughtModelKey: (m: Record<string, unknown>) => string;
      getThoughtStatusBadge: (st: string, participants: unknown) => { cls: string; label: string };
    };

    // (a) Standard mode -> workspace-free /api/exoskeleton/mobile/chat
    dom.homeQuickInput.value = "帮我总结今天最紧急的三件事";
    await api.submitHomeQuickInput();
    expect(calls[0]).toEqual({
      url: "/api/exoskeleton/mobile/chat",
      body: { targetHostId: "auto", text: "帮我总结今天最紧急的三件事" },
    });
    expect(dom.homeQuickResultStrip.classList.contains("hidden")).toBe(false);
    expect(dom.homeQuickResultStrip.innerHTML).toContain("今天优先推进无项目入口和成果回原处");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("转委托");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("打开原讨论");

    // (b) Broadened everyday multi-brain intent detection (zero jargon, no false positives on single-brain asks)
    expect(api.detectMultiBrainIntent("多找几个脑子想想论文框架")).toBe(true);
    expect(api.detectMultiBrainIntent("让多个AI一起想一下方案")).toBe(true);
    expect(api.detectMultiBrainIntent("先匿名讨论一下利弊")).toBe(true);
    expect(api.detectMultiBrainIntent("帮我找几个人看看这份方案，明早给我一个建议")).toBe(true);
    expect(api.detectMultiBrainIntent("请几个人分别看看这版")).toBe(true);
    expect(api.detectMultiBrainIntent("帮我总结今天最紧急的三件事")).toBe(false);
    expect(api.detectMultiBrainIntent("帮我看看这份方案有没有错别字")).toBe(false);
    expect(api.detectMultiBrainIntent("写一份个人年度总结")).toBe(false);

    // Independent toggles: "匿名隐藏身份" (anonymous) vs "首轮独立作答" (blindFirstRound)
    api.state.homeQuickMultiBrain = true;
    api.renderHomeStage();
    expect(dom.homeQuickThoughtPanel.innerHTML).toContain("默认两位先想");
    expect(dom.homeQuickThoughtPanel.innerHTML).toContain("仅开帖不运行");
    expect(dom.homeQuickThoughtPanel.innerHTML).toContain("匿名隐藏身份");
    expect(dom.homeQuickThoughtPanel.innerHTML).toContain("首轮独立作答");

    calls.length = 0;
    api.state.homeQuickAnonymous = false;
    api.state.homeQuickBlindFirstRound = true;
    dom.homeQuickInput.value = "帮我找几个人看看这份方案，明早给我一个建议";
    await api.submitHomeQuickInput();
    expect(calls[0].url).toBe("/api/exoskeleton/thought");
    expect(calls[0].body).toMatchObject({
      action: "create",
      question: "帮我找几个人看看这份方案，明早给我一个建议",
      origin: { clientKind: "desktop_home" },
      preset: "pair",
      autoRun: true,
      blindFirstRound: true,
      anonymous: false,
    });
    expect(calls[0].body?.origin).toEqual({ clientKind: "desktop_home" });
    expect(typeof calls[0].body?.requestId).toBe("string");
    expect(String(calls[0].body?.requestId).length).toBeGreaterThan(6);
    expect(calls[0].body?.participants).toBeUndefined();
    expect(dom.homeQuickResultStrip.innerHTML).toContain("双脑讨论进行中");
    expect(dom.homeQuickResultStrip.innerHTML).not.toContain("已送达");
    expect(dom.homeQuickResultStrip.innerHTML).not.toContain("自动群发");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("/rooms#thought=th-open-001");
    expect(api.buildRoomsEmbeddedUrl("", "th-open-001")).toBe("/rooms?embedded=1&theme=light#thought=th-open-001");
    expect(api.getThoughtStatusBadge("discussing", null)).toEqual({ cls: "teal", label: "讨论中" });
    expect(api.getThoughtStatusBadge("concluding", null)).toEqual({ cls: "teal", label: "收束中" });
    expect(api.getThoughtStatusBadge("concluded", null)).toEqual({ cls: "ok", label: "已收束" });
    expect(api.getThoughtStatusBadge("paused", null)).toEqual({ cls: "amber", label: "已暂停" });
    expect(api.getThoughtStatusBadge("open", null)).toEqual({ cls: "", label: "已开帖" });

    // Decoupled toggle verification: anonymous=true with blindFirstRound=false passes independently without overwriting!
    calls.length = 0;
    api.state.homeQuickAnonymous = true;
    api.state.homeQuickBlindFirstRound = false;
    dom.homeQuickInput.value = "请几个人分别看看这版";
    await api.submitHomeQuickInput();
    expect(calls[0].body).toMatchObject({
      action: "create",
      anonymous: true,
      blindFirstRound: false,
    });
    api.state.homeQuickAnonymous = false;
    api.state.homeQuickBlindFirstRound = true;

    // (b1) When backend reports pair preset unmet -> honest warning, NEVER falsely claims started!
    calls.length = 0;
    thoughtCreateResponder = () => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        topicId: "th-unmet-001",
        title: "双脑条件不足测试",
        status: "open",
        presetMatched: false,
        started: false,
        participants: [],
        warning: "当前仅有 1 个在线模型，未满足双脑条件，仅已开帖未启动",
      },
    });
    dom.homeQuickInput.value = "两个脑子对比一下路线";
    await api.submitHomeQuickInput();
    expect(dom.homeQuickResultStrip.innerHTML).toContain("未满足双脑条件，仅已开帖");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("当前仅有 1 个在线模型");
    expect(dom.homeQuickResultStrip.innerHTML).not.toContain("双脑讨论进行中");

    // (b1b) Explicit "仅开帖不运行" (draft mode) -> omits preset & participants and sends autoRun: false
    thoughtCreateResponder = (body) => ({
      ok: true,
      status: 200,
      data: {
        ok: true,
        topicId: "th-draft-001",
        title: String(body?.title || "草稿议题"),
        status: "open",
        anonymous: false,
        anonymousSupported: true,
        participants: [],
      },
    });
    calls.length = 0;
    api.state.homeQuickThoughtMode = "draft";
    dom.homeQuickInput.value = "先开帖存下这个想法";
    await api.submitHomeQuickInput();
    expect(calls[0].url).toBe("/api/exoskeleton/thought");
    expect(calls[0].body).toMatchObject({
      action: "create",
      question: "先开帖存下这个想法",
      autoRun: false,
    });
    expect(calls[0].body?.preset).toBeUndefined();
    expect(calls[0].body?.participants).toBeUndefined();
    expect(dom.homeQuickResultStrip.innerHTML).toContain("已开帖（未运行）");
    expect(dom.homeQuickResultStrip.innerHTML).not.toContain("已送达");
    api.state.homeQuickThoughtMode = "pair";

    // (b2) Dynamic models roster selection -> NEVER leaks model label as perspective unless explicitly set!
    api.state.homeQuickMultiBrain = true;
    await api.refreshThoughtModels(true);
    expect((api.state.thoughtModels as unknown[]).length).toBe(2);
    const firstKey = api.thoughtModelKey((api.state.thoughtModels as Array<Record<string, unknown>>)[0]);
    api.state.thoughtSelectedModelKeys = { [firstKey]: true };
    api.state.thoughtModelPerspectives = {};
    calls.length = 0;
    dom.homeQuickInput.value = "评估多模型架构边界";
    await api.submitHomeQuickInput();
    expect(calls[0].url).toBe("/api/exoskeleton/thought");
    expect(calls[0].body).toMatchObject({
      action: "create",
      question: "评估多模型架构边界",
      autoRun: true,
      participants: [{ host: "codex", model: "o3", effort: "high" }],
    });
    expect((calls[0].body?.participants as Array<Record<string, unknown>>)[0]?.perspective).toBeUndefined();
    expect(calls[0].body?.preset).toBeUndefined();
    expect(typeof calls[0].body?.requestId).toBe("string");

    // Explicit user perspective IS forwarded when intentionally provided
    api.state.thoughtModelPerspectives = { [firstKey]: "只从风险与回滚角度审视" };
    calls.length = 0;
    dom.homeQuickInput.value = "评估升级回滚风险";
    await api.submitHomeQuickInput();
    expect((calls[0].body?.participants as Array<Record<string, unknown>>)[0]).toEqual({
      host: "codex",
      model: "o3",
      effort: "high",
      perspective: "只从风险与回滚角度审视",
    });
    api.state.thoughtModelPerspectives = {};

    // (b3) Anonymous redline: anonymousSupported === false MUST report honestly, keep draft, and NEVER silently fallback to real room!
    calls.length = 0;
    thoughtCreateResponder = () => ({
      ok: true,
      status: 200,
      data: { ok: false, anonymous: true, anonymousSupported: false, error: "当前无可用隔离匿名通道" },
    });
    api.state.homeQuickAnonymous = true;
    api.state.thoughtSelectedModelKeys = {};
    dom.homeQuickInput.value = "匿名讨论团队考核指标";
    await api.submitHomeQuickInput();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("/api/exoskeleton/thought");
    expect(calls[0].body?.anonymous).toBe(true);
    expect(calls[0].body?.blindFirstRound).toBe(true);
    // Input preserved, zero fallback calls to /project-room or /mobile/chat
    expect(dom.homeQuickInput.value).toBe("匿名讨论团队考核指标");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("匿名模式不可用");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("当前无可用隔离匿名通道");

    // (b4) Backend 404 degradation: honest prompt, keeps draft, zero silent fallback to real room
    calls.length = 0;
    thoughtCreateResponder = () => ({ ok: false, status: 404, data: { ok: false, error: "Not found" } });
    api.state.homeQuickAnonymous = false;
    dom.homeQuickInput.value = "多找几个脑子想想选题";
    await api.submitHomeQuickInput();
    expect(calls).toHaveLength(1);
    expect(dom.homeQuickInput.value).toBe("多找几个脑子想想选题");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("统一议题接口尚未启用");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("404");

    // (c) Open extension hook window.__EXO_MULTI_BRAIN_DISPATCH__
    let hookInput: unknown = null;
    (sandbox as Record<string, unknown>).__EXO_MULTI_BRAIN_DISPATCH__ = async (req: unknown) => {
      hookInput = req;
      return { ok: true, statusText: "后端多脑编排已接管", reply: "已召集 3 位助手匿名评审", topicId: "mb-hook-1" };
    };
    api.state.homeQuickMultiBrain = true;
    dom.homeQuickInput.value = "评估新交互方案";
    await api.submitHomeQuickInput();
    expect(hookInput).toMatchObject({ text: "评估新交互方案", multiBrain: true });
    expect(dom.homeQuickResultStrip.innerHTML).toContain("已召集 3 位助手匿名评审");
    expect(dom.homeQuickResultStrip.innerHTML).toContain("/rooms#thought=mb-hook-1");

    // (d) Render unified thoughtTopics (list + read + rethink + stale conclusion gate) alongside topicTasks + handoffReadyItems
    await api.refreshThoughtTopics();
    await api.readThoughtTopicDetail("th-open-001");
    api.state.topicTasks = [
      {
        spaceId: "topic-mb-99",
        topicId: "topic-mb-99",
        goal: "讨论下一版桌面入口",
        attentionState: "hands_off",
        lastActionSummary: "已整理 2 条候选意见",
        steps: [{ title: "收集意见", status: "done" }, { title: "汇总结论", status: "in_progress" }],
        artifacts: [{ kind: "file", label: "对比摘要" }],
        updatedAt: "2026-12-29T05:10:00.000Z",
      },
    ];
    api.state.handoffReadyItems = [
      {
        handoffId: "HF-TOPIC-1",
        projectName: "自由话题",
        title: "多脑讨论已出最终结论",
        summaryLines: ["保留首页一句话输入", "无项目成果支持一键回原讨论"],
        workspaceDir: "",
        topicId: "topic-mb-99",
        spaceId: "topic-mb-99",
        sourceKind: "multi_brain",
        acked: false,
        createdAt: "2026-12-29T05:12:00.000Z",
      },
    ];
    api.renderHomeStage();
    expect(dom.homeTopicTasksBox.classList.contains("hidden")).toBe(false);
    expect(dom.homeTopicTasksBox.innerHTML).toContain("多脑议题");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("/rooms#thought=th-open-001");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("已记录楼层：2 层");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("首页仅保留一行输入与多脑开关");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("三思复核");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("data-thought-rethink=\"th-open-001\"");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("已有新补充，原结论已陈旧");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("自由话题 · 多脑讨论");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("多脑讨论已出最终结论");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("讨论下一版桌面入口");
    expect(dom.homeTopicTasksBox.innerHTML).toContain("标已看");

    // (d2) Rethink button sends { action: "rethink", topicId, requestId }
    calls.length = 0;
    await api.rethinkThoughtTopic("th-open-001");
    expect(calls[0].url).toBe("/api/exoskeleton/thought");
    expect(calls[0].body).toMatchObject({ action: "rethink", topicId: "th-open-001" });
    expect(typeof calls[0].body?.requestId).toBe("string");

    // (d3) conclusion.stale === true gate: forces action:"read" first, brings latest floors, NEVER injects stale conclusion!
    calls.length = 0;
    openedModals.length = 0;
    toasts.length = 0;
    await api.delegateThoughtTopicWithFreshRead("th-stale-001");
    expect(calls[0]).toEqual({
      url: "/api/exoskeleton/thought",
      body: { action: "read", topicId: "th-stale-001" },
    });
    expect(openedModals).toContain("createSpaceModal");
    expect(dom.createSpacePersonaInput.value).toContain("必须 100% 纯离线零云端调用");
    expect(dom.createSpacePersonaInput.value).not.toContain("过期旧结论：可以接入外部云端服务");
    expect(toasts.some((msg) => msg.includes("原结论已陈旧"))).toBe(true);

    api.renderCollabStage();
    expect(dom.collabContent.innerHTML).toContain("/rooms#thought=th-open-001");
    expect(dom.collabContent.innerHTML).toContain("多脑讨论已出最终结论");
    expect(dom.collabContent.innerHTML).toContain("讨论下一版桌面入口");
    // Gentle folding: no redundant empty static idle card when thought/topic tasks exist
    expect(dom.collabContent.innerHTML).not.toContain("当前所有协同成员均已安静空闲或交卷");

    await api.ackHandoffReadyItem("HF-TOPIC-1");
    expect((api.state.handoffReadyItems as unknown[]).length).toBe(0);

    // (e) Catalog modal deduplicates safe_snapshots (assemble_widget:snapshots) vs feat-history (open_view:snapshots)
    // and keeps plain-language non-truncated summaries ("论文去 AI 味")
    api.state.capabilityCatalog = {
      items: [
        {
          id: "safe_snapshots",
          category: "files_preview",
          title: "历史版本与一键恢复",
          summary: "普通文件夹也能随时备份并恢复上一步。",
          actionHint: { kind: "assemble_widget", target: "snapshots", label: "添加到右侧" },
        },
      ],
    };
    api.renderCatalogModal();
    const snapshotCards = dom.catalogItemsGrid.innerHTML.match(/历史版本与一键恢复|右侧备份卡片/g) || [];
    expect(snapshotCards).toHaveLength(1);
    expect(dom.catalogItemsGrid.innerHTML).toContain("论文去 AI 味");
    expect(dom.catalogItemsGrid.innerHTML).toContain("离线自查套话与翻译腔，把论文讲稿改得更自然。");
    expect(dom.catalogItemsGrid.innerHTML).not.toContain("随包自带");
    expect(dom.catalogItemsGrid.innerHTML).not.toContain("…");
  });
});
