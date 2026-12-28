import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createHttpWebServerAdapter } from "./server.mjs";
import {
  SPACE_RECIPE_TEMPLATES,
  computeWorkspaceSpaceId,
  inferWorkspaceRecipe,
  mountSpaceRecipeRoutes,
  readWorkspaceRecipe,
} from "./space-recipe.mjs";

const tempDirs: string[] = [];
const cleanups: Array<() => Promise<void> | void> = [];

function makeTemp(prefix: string): string {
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
        (server as unknown as { closeAllConnections?: () => void }).closeAllConnections?.();
        server.close(() => resolveClose());
      }),
  );
  return { origin: `http://127.0.0.1:${addr.port}` };
}

afterEach(async () => {
  while (cleanups.length > 0) {
    try { await cleanups.pop()!(); } catch { /* ignore */ }
  }
  while (tempDirs.length > 0) {
    try { rmSync(tempDirs.pop()!, { recursive: true, force: true }); } catch { /* ignore */ }
  }
});

describe("Per-Space Surface Recipe Engine (daemon/space-recipe.mjs)", () => {
  it("exposes all 5 preset templates with exact starter views and widgets", () => {
    expect(Object.keys(SPACE_RECIPE_TEMPLATES).sort()).toEqual([
      "academic_write",
      "blank",
      "cyber_pet",
      "geek_maker",
      "research_dev",
    ]);
    expect(SPACE_RECIPE_TEMPLATES.research_dev.views).toEqual(["chat", "blueprint", "preview"]);
    expect(SPACE_RECIPE_TEMPLATES.research_dev.widgets).toEqual(["decisions", "progress", "snapshots", "preview_card"]);
    expect(SPACE_RECIPE_TEMPLATES.cyber_pet.views).toEqual(["chat"]);
    expect(SPACE_RECIPE_TEMPLATES.cyber_pet.widgets).toEqual(["autonomous_watch", "persona_notes", "budget_guard"]);
    expect(SPACE_RECIPE_TEMPLATES.geek_maker.views).toEqual(["chat", "extensions", "snapshots"]);
    expect(SPACE_RECIPE_TEMPLATES.geek_maker.widgets).toEqual(["telemetry", "workflow_loop", "extension_quick"]);
    expect(SPACE_RECIPE_TEMPLATES.academic_write.views).toEqual(["chat", "preview", "blueprint"]);
    expect(SPACE_RECIPE_TEMPLATES.academic_write.widgets).toEqual(["academic_kit", "snapshots", "preview_card"]);
    expect(SPACE_RECIPE_TEMPLATES.blank.views).toEqual(["chat"]);
    expect(SPACE_RECIPE_TEMPLATES.blank.widgets).toEqual([]);
  });

  it("infers clean defaults read-only without polluting real project directories and hides empty tickets when no data exists", () => {
    const root = makeTemp("exo-space-infer-");
    const devWs = join(root, "DevProject");
    const emptyWs = join(root, "PlainNotes");
    const paperWs = join(root, "ThesisDraft");

    mkdirSync(join(devWs, ".git"), { recursive: true });
    mkdirSync(join(devWs, ".workbench"), { recursive: true });
    writeFileSync(
      join(devWs, ".workbench", "blueprint.json"),
      JSON.stringify({ projectName: "研发工程", nodes: [{ id: "n1", title: "阶段一" }] }),
      "utf8",
    );
    mkdirSync(emptyWs, { recursive: true });
    mkdirSync(paperWs, { recursive: true });
    writeFileSync(join(paperWs, "main.tex"), "\\documentclass{article}", "utf8");

    // 1. Git + blueprint project with zero pending decisions -> research_dev without empty decisions card
    const devInferred = inferWorkspaceRecipe(devWs, {
      stateSnapshot: {
        blueprint: { nodes: [{ id: "n1" }] },
        questions: [],
        tickets: { columns: { inProgress: [{ id: "T1" }] } },
        previews: { versions: [{ versionId: "pv1" }] },
      },
    });
    expect(devInferred.templateId).toBe("research_dev");
    expect(devInferred.source).toBe("inferred");
    expect(devInferred.views).toEqual(["chat", "blueprint", "preview"]);
    expect(devInferred.widgets).toEqual(["progress", "snapshots", "preview_card"]);
    expect(devInferred.widgets).not.toContain("decisions");

    // 2. Empty plain directory -> blank ultra-clean recipe, zero empty tickets, zero .workbench pollution
    const emptyInferred = inferWorkspaceRecipe(emptyWs);
    expect(emptyInferred.templateId).toBe("blank");
    expect(emptyInferred.views).toEqual(["chat"]);
    expect(emptyInferred.widgets).toEqual([]);
    expect(existsSync(join(emptyWs, ".workbench"))).toBe(false);
    expect(readWorkspaceRecipe(emptyWs)).toBeNull();

    // 3. Pure LaTeX folder -> academic_write
    const paperInferred = inferWorkspaceRecipe(paperWs);
    expect(paperInferred.templateId).toBe("academic_write");
    expect(paperInferred.widgets).toContain("academic_kit");
    expect(existsSync(join(paperWs, ".workbench"))).toBe(false);
  });

  it("merges real disk workspaces and user-created topic spaces, updates per-space recipes in isolation, and protects disk projects from deletion", async () => {
    const root = makeTemp("exo-space-routes-");
    const exoHome = join(root, "home");
    const wsDev = join(root, "ChemSmithApp");
    const wsEmpty = join(root, "ScratchNotes");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(join(wsDev, ".git"), { recursive: true });
    mkdirSync(wsEmpty, { recursive: true });

    let denyAccess = false;
    const events: Array<{ name: string; payload: unknown }> = [];
    const webServer = createHttpWebServerAdapter();
    const mounted = mountSpaceRecipeRoutes(webServer, {
      exoHome,
      checkAccess: () => (denyAccess ? { ok: false, status: 403, error: "仅本机访问" } : { ok: true, status: 200, error: "" }),
      emitEvent: (name: string, payload: unknown) => events.push({ name, payload }),
      getWorkspacesPayload: () => ({
        activeWorkspaceDir: wsDev,
        workspaces: [
          { workspaceDir: wsDev, projectName: "ChemSmith", isActive: true, isGitRepo: true, ticketCount: 2, previewCount: 1 },
          { workspaceDir: wsEmpty, projectName: "随手记", isActive: false, isGitRepo: false, ticketCount: 0, previewCount: 0 },
        ],
      }),
    });
    cleanups.push(() => mounted.dispose());
    const { origin } = await startTestServer(webServer);

    // 1. Read-only GET /api/exoskeleton/spaces does NOT pollute disk directories
    const initRes = await fetch(`${origin}/api/exoskeleton/spaces`);
    expect(initRes.status).toBe(200);
    const initData = await initRes.json();
    expect(initData.ok).toBe(true);
    expect(initData.templates).toHaveLength(5);
    expect(initData.spaces).toHaveLength(2);
    const chemSpace = initData.spaces.find((s: any) => s.workspaceDir === wsDev);
    const emptySpace = initData.spaces.find((s: any) => s.workspaceDir === wsEmpty);
    expect(chemSpace.isTopicSpace).toBe(false);
    expect(chemSpace.displayName).toBe("ChemSmith");
    expect(chemSpace.recipe.templateId).toBe("research_dev");
    expect(emptySpace.recipe.templateId).toBe("blank");
    expect(emptySpace.recipe.widgets).toEqual([]);
    expect(existsSync(join(wsDev, ".workbench", "surface-recipe.json"))).toBe(false);
    expect(existsSync(join(wsEmpty, ".workbench", "surface-recipe.json"))).toBe(false);

    // 2. POST /api/exoskeleton/spaces creates pure topic spaces without requiring workspaceDir
    const petRes = await fetch(`${origin}/api/exoskeleton/spaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "养大肥鱼",
        templateId: "cyber_pet",
        budgetLimitYuan: 12.5,
        personaNotes: "每天晚饭后汇报今日摸鱼与灵感，不要废话。",
      }),
    });
    expect(petRes.status).toBe(200);
    const petData = await petRes.json();
    expect(petData.ok).toBe(true);
    expect(petData.space.isTopicSpace).toBe(true);
    expect(petData.space.displayName).toBe("养大肥鱼");
    expect(petData.space.recipe.views).toEqual(["chat"]);
    expect(petData.space.recipe.widgets).toEqual(["autonomous_watch", "persona_notes", "budget_guard"]);
    expect(petData.space.recipe.budgetLimitYuan).toBe(12.5);
    expect(petData.space.recipe.personaNotes).toContain("每天晚饭后");
    const petSpaceId = petData.space.spaceId as string;

    const makerRes = await fetch(`${origin}/api/exoskeleton/spaces`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        name: "CO2 检测器",
        templateId: "geek_maker",
      }),
    });
    expect(makerRes.status).toBe(200);
    const makerSpaceId = (await makerRes.json()).space.spaceId as string;

    // Registry file persisted on disk under <exoHome>/spaces/spaces-registry.json
    const regFile = join(exoHome, "spaces", "spaces-registry.json");
    expect(existsSync(regFile)).toBe(true);
    const regDisk = JSON.parse(readFileSync(regFile, "utf8"));
    expect(regDisk.spaces).toHaveLength(2);

    // 3. POST /api/exoskeleton/spaces/recipe incrementally updates ONE space without touching others
    const patchChemRes = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceDir: wsDev,
        addViews: ["chemsmith_canvas"],
        pin: ["snapshots"],
        dismiss: ["progress"],
        replacedDefaults: { preview: "chemsmith" },
      }),
    });
    expect(patchChemRes.status).toBe(200);
    const patchChem = await patchChemRes.json();
    expect(patchChem.ok).toBe(true);
    expect(patchChem.recipe.views).toEqual(["chat", "blueprint", "preview", "chemsmith_canvas"]);
    expect(patchChem.recipe.pinned).toEqual(["snapshots"]);
    expect(patchChem.recipe.dismissed).toEqual(["progress"]);
    expect(patchChem.recipe.widgets).not.toContain("progress");
    expect(patchChem.recipe.replacedDefaults).toEqual({ preview: "chemsmith" });

    // Only wsDev got `.workbench/surface-recipe.json`; wsEmpty remains untouched!
    expect(existsSync(join(wsDev, ".workbench", "surface-recipe.json"))).toBe(true);
    expect(existsSync(join(wsEmpty, ".workbench", "surface-recipe.json"))).toBe(false);

    // Restore dismissed widget & clear replacedDefaults back to builtin
    const restoreChemRes = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spaceId: computeWorkspaceSpaceId(wsDev),
        restore: ["progress"],
        unpin: ["snapshots"],
        replacedDefaults: { preview: "" },
      }),
    });
    expect(restoreChemRes.status).toBe(200);
    const restoredChem = await restoreChemRes.json();
    expect(restoredChem.recipe.widgets).toContain("progress");
    expect(restoredChem.recipe.dismissed).toEqual([]);
    expect(restoredChem.recipe.pinned).toEqual([]);
    expect(restoredChem.recipe.replacedDefaults).toEqual({});

    // Update topic space recipe independently (verify maker space untouched)
    const patchPetRes = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spaceId: petSpaceId,
        pin: "budget_guard",
        budgetLimitYuan: 8,
        personaNotes: "预算收紧到每天 8 元",
      }),
    });
    expect(patchPetRes.status).toBe(200);
    const patchPet = await patchPetRes.json();
    expect(patchPet.recipe.pinned).toEqual(["budget_guard"]);
    expect(patchPet.recipe.budgetLimitYuan).toBe(8);

    // Verify all 4 spaces exist cleanly and maker space still has its untouched geek_maker recipe
    const listAfter = await (await fetch(`${origin}/api/exoskeleton/spaces`)).json();
    expect(listAfter.spaces).toHaveLength(4);
    const makerAfter = listAfter.spaces.find((s: any) => s.spaceId === makerSpaceId);
    expect(makerAfter.recipe.templateId).toBe("geek_maker");
    expect(makerAfter.recipe.views).toEqual(["chat", "extensions", "snapshots"]);

    // 4. Deletion safety: refuse deleting real disk project space (both DELETE and POST /delete)
    const delDiskRes = await fetch(`${origin}/api/exoskeleton/spaces/${encodeURIComponent(chemSpace.spaceId)}`, {
      method: "DELETE",
    });
    expect(delDiskRes.status).toBe(403);
    const delDiskData = await delDiskRes.json();
    expect(delDiskData.ok).toBe(false);
    expect(delDiskData.reason).toBe("cannot_delete_disk_workspace");
    expect(existsSync(wsDev)).toBe(true);

    // Delete topic space via DELETE /:spaceId and another via POST /delete
    const delPetRes = await fetch(`${origin}/api/exoskeleton/spaces/${encodeURIComponent(petSpaceId)}`, {
      method: "DELETE",
    });
    expect(delPetRes.status).toBe(200);
    expect((await delPetRes.json()).deleted).toBe(true);

    const delMakerRes = await fetch(`${origin}/api/exoskeleton/spaces/delete`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ spaceId: makerSpaceId }),
    });
    expect(delMakerRes.status).toBe(200);
    expect((await delMakerRes.json()).deleted).toBe(true);

    const listFinal = await (await fetch(`${origin}/api/exoskeleton/spaces`)).json();
    expect(listFinal.spaces).toHaveLength(2);
    expect(existsSync(wsDev)).toBe(true);
    expect(existsSync(wsEmpty)).toBe(true);

    // 5. Access gate & method guards
    denyAccess = true;
    const denied = await fetch(`${origin}/api/exoskeleton/spaces`);
    expect(denied.status).toBe(403);
    denyAccess = false;

    const badMethod = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, { method: "GET" });
    expect(badMethod.status).toBe(405);
    expect(events.some((e) => e.name === "space.created")).toBe(true);
    expect(events.some((e) => e.name === "space.recipe_updated")).toBe(true);
    expect(events.some((e) => e.name === "space.deleted")).toBe(true);
  });

  it("persists unified layout fields (sidebarRail, collapsedWidgetIds, widgetHeights, hiddenViews) to disk for both disk workspaces and topic spaces and accepts legacy aliases", async () => {
    const root = makeTemp("exo-space-layout-");
    const exoHome = join(root, "home");
    const wsDev = join(root, "LayoutProject");
    mkdirSync(exoHome, { recursive: true });
    mkdirSync(join(wsDev, ".git"), { recursive: true });

    const webServer = createHttpWebServerAdapter();
    const mounted = mountSpaceRecipeRoutes(webServer, {
      exoHome,
      getWorkspacesPayload: () => ({
        activeWorkspaceDir: wsDev,
        workspaces: [{ workspaceDir: wsDev, projectName: "布局项目", isActive: true, isGitRepo: true }],
      }),
    });
    cleanups.push(() => mounted.dispose());
    const { origin } = await startTestServer(webServer);

    // 1. Save canonical layout fields on disk workspace
    const saveDisk = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        workspaceDir: wsDev,
        layout: {
          sidebarWidth: 260,
          sidebarRail: true,
          workbenchWidth: 340,
          workbenchCollapsed: false,
          collapsedWidgetIds: { progress: true },
          widgetHeights: { decisions: 220 },
          hiddenViews: { preview: true },
        },
      }),
    });
    expect(saveDisk.status).toBe(200);
    const savedDiskData = await saveDisk.json();
    expect(savedDiskData.recipe.layout).toEqual({
      sidebarWidth: 260,
      sidebarRail: true,
      workbenchWidth: 340,
      workbenchCollapsed: false,
      collapsedWidgetIds: { progress: true },
      widgetHeights: { decisions: 220 },
      hiddenViews: { preview: true },
    });

    // Verify written to disk and restored cleanly on cold read (simulating daemon restart)
    const diskJson = JSON.parse(readFileSync(join(wsDev, ".workbench", "surface-recipe.json"), "utf8"));
    expect(diskJson.layout).toEqual(savedDiskData.recipe.layout);
    const restoredDisk = readWorkspaceRecipe(wsDev);
    expect(restoredDisk?.layout).toEqual(savedDiskData.recipe.layout);

    // 2. Topic space layout persistence + legacy alias compatibility (sidebarCollapsed / collapsedWidgets)
    const createdTopic = await (
      await fetch(`${origin}/api/exoskeleton/spaces`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ name: "布局话题空间", templateId: "cyber_pet" }),
      })
    ).json();
    const topicId = createdTopic.space.spaceId as string;

    const saveTopicLegacy = await fetch(`${origin}/api/exoskeleton/spaces/recipe`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        spaceId: topicId,
        layout: {
          sidebarWidth: 196,
          sidebarCollapsed: true,
          workbenchWidth: 312,
          workbenchCollapsed: true,
          collapsedWidgets: { budget_guard: true },
          widgetHeights: { persona_notes: 180 },
          hiddenViews: { chat: true },
        },
      }),
    });
    expect(saveTopicLegacy.status).toBe(200);
    const savedTopic = await saveTopicLegacy.json();
    expect(savedTopic.recipe.layout).toEqual({
      sidebarWidth: 196,
      sidebarRail: true,
      workbenchWidth: 312,
      workbenchCollapsed: true,
      collapsedWidgetIds: { budget_guard: true },
      widgetHeights: { persona_notes: 180 },
      hiddenViews: { chat: true },
    });

    // Cold list reloads topic space layout directly from spaces-registry.json
    const regJson = JSON.parse(readFileSync(join(exoHome, "spaces", "spaces-registry.json"), "utf8"));
    expect(regJson.spaces[0].recipe.layout).toEqual(savedTopic.recipe.layout);
    const listRes = await (await fetch(`${origin}/api/exoskeleton/spaces`)).json();
    const topicAfter = listRes.spaces.find((s: any) => s.spaceId === topicId);
    expect(topicAfter.recipe.layout).toEqual(savedTopic.recipe.layout);
  });
});
