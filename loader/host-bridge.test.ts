import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMobileApprovalRequest,
  escalateMobileApproval,
  listPendingMobileApprovals,
  resolveMobileApproval,
} from "../core/remote-approval.ts";
import { mountWebServerBridge } from "../parts/overlay-drawer/bridge.ts";
import { apply, createBootloader } from "./index.js";
import { cursorAnchorFor, cursorEventFor, cursorIntentFor } from "./host-bridge.js";
import { createDshSessionRuntime, persistRuntimeEndpoint, removeRuntimeEndpoint, resolveWorkbenchHome, toDshParameters } from "./host-config.js";

const tempDirs: string[] = [];
const makeTemp = () => {
  const dir = mkdtempSync(join(tmpdir(), "wb-loader-test-"));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  const mirror = (globalThis as Record<symbol, Map<string, { resolve?: (d: string) => void }> | undefined>)[
    Symbol.for("dsh-workbench-v2.remote-approvals")
  ];
  if (mirror instanceof Map) {
    for (const item of [...mirror.values()]) {
      try { item?.resolve?.("rejected"); } catch { /* ignore */ }
    }
    mirror.clear();
  }
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe("loader host integration", () => {
  it("resolves workbench home from DSH_WORKBENCH_HOME and DSH_HOME", () => {
    expect(resolveWorkbenchHome(undefined, { DSH_WORKBENCH_HOME: "/custom/wb" })).toBe(resolve("/custom/wb"));
    expect(resolveWorkbenchHome(undefined, { DSH_HOME: "/custom/dsh" })).toBe(join(resolve("/custom/dsh"), "workbench-v2"));
  });

  it("uses UTC as default timezone fallback in createDshSessionRuntime", async () => {
    const prompts: Array<Record<string, unknown>> = [];
    const orig = Intl.DateTimeFormat;
    vi.spyOn(Intl, "DateTimeFormat").mockImplementation((() => ({
      resolvedOptions: () => ({ timeZone: "" }),
    })) as unknown as typeof Intl.DateTimeFormat);
    try {
      const rt = createDshSessionRuntime({
        create: async () => ({ sessionId: "s1" }),
        prompt: async (p: Record<string, unknown>) => { prompts.push(p); },
      });
      expect(await rt!.send("s1", "hello")).toEqual({ accepted: true });
      expect(prompts[0].clientTimeZone).toBe("UTC");

      const rtWithReply = createDshSessionRuntime({
        create: async () => ({ sessionId: "s2" }),
        prompt: async () => ({ message: { content: [{ type: "text", text: "direct reply" }] } }),
      });
      expect(await rtWithReply!.send("s2", "hi")).toEqual({ accepted: true, reply: "direct reply" });
    } finally {
      Intl.DateTimeFormat = orig;
    }
  });

  it("strips wb_python base64 images, saves attachments, and passes sessionId/cwd/approval/post-execute", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const homeDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });

    const calls: Array<{ name: string; args: unknown; ctx: unknown }> = [];
    const checkCalls: Array<{ sid: string; toolName: string; guardCtx: unknown }> = [];
    const postCalls: Array<Record<string, unknown>> = [];
    const savedImagesInput: unknown[] = [];

    (globalThis as Record<string, unknown>).__wbTestMountBridge = mountWebServerBridge;
    writeFileSync(
      join(distDir, "releases", "k.mjs"),
      `export async function bootKernel(opts) {
        globalThis.__wbTestOpts = opts;
        return {
          getChassis: () => ({
            getTools: () => [{ name: "wb_python", description: "py", roles: ["worker"], parameters: { code: { type: "string", description: "code" } } }],
            getRoles: () => [],
          }),
          listParts: () => [],
          resolveRoleForSession: (sid) =>
            sid === "w-1"
              ? { id: "worker.dev", category: "worker" }
              : sid === "c-1"
                ? { id: "coordinator", category: "coordinator" }
                : undefined,
          attachWebServer: (ws, handlers) => globalThis.__wbTestMountBridge(ws, {
            getState: handlers.getState,
            handleSurface: handlers.handleSurface,
            listParts: handlers.listParts,
            onEvent: handlers.onEvent,
            ...handlers,
          }),
          async handleTool(name, args, callCtx) {
            globalThis.__wbTestCalls.push({ name, args, ctx: callCtx });
            return {
              ok: true,
              output: "plotted",
              images: [{ mimeType: "image/png", base64: Buffer.from("pngbytes").toString("base64") }],
            };
          },
          async checkToolCall(sid, toolName, _args, guardCtx) {
            globalThis.__wbTestCheckCalls.push({ sid, toolName, guardCtx });
            if (guardCtx?.requestApproval) {
              const dec = await guardCtx.requestApproval({ toolName, callId: "c1", reason: "kill", isDangerous: true });
              return { allow: dec === "approved", reason: "denied:" + dec };
            }
            return { allow: true };
          },
          async collectToolResultContexts(ctx) {
            globalThis.__wbTestPostCalls.push(ctx);
            return [];
          },
          async refreshExternalModels(pid) {
            return { [pid || "acp.agy"]: 5 };
          },
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k.mjs", prev: null }));
    (globalThis as Record<string, unknown>).__wbTestCalls = calls;
    (globalThis as Record<string, unknown>).__wbTestCheckCalls = checkCalls;
    (globalThis as Record<string, unknown>).__wbTestPostCalls = postCalls;

    const registeredTools = new Map<string, {
      execute: (a: Record<string, unknown>, c: Record<string, unknown>) => Promise<unknown>;
      output: { render: (i: unknown, o: unknown) => Array<Record<string, unknown>> };
    }>();
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const agentW1 = { session: { id: "w-1", cwd: join(wsDir, ".worktrees", "slot-1") } };
    const agentC1 = { session: { id: "c-1", cwd: wsDir } };
    const approvalRequests: unknown[] = [];

    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { handlers.set(ev, fn); },
        inject: (deps: string[], fn: (scoped: Record<string, unknown>) => void) => {
          if (deps.includes("webServer")) {
            fn({
              webServer: {
                register: ({ path, handler }: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }) => {
                  routes.set(path, handler);
                },
              },
            });
          }
        },
        root: {
          get: (name: string) => {
            if (name === "tools") {
              return {
                register: (def: {
                  name: string;
                  execute: (a: Record<string, unknown>, c: Record<string, unknown>) => Promise<unknown>;
                  output: { render: (i: unknown, o: unknown) => Array<Record<string, unknown>> };
                }) => { registeredTools.set(def.name, def); },
              };
            }
            if (name === "attachments") {
              return {
                saveImages: async (imgs: unknown[]) => {
                  savedImagesInput.push(...imgs);
                  return [{ id: "att-1", mediaType: "image/png" }];
                },
              };
            }
            if (name === "agents") return { list: () => [agentW1, agentC1] };
            if (name === "approval") {
              return {
                approvalStateOf: (s: { id: string }) => ({ turnOpen: s.id === "w-1" || s.id === "c-1", policy: "on-request" }),
                request: async (req: unknown) => { approvalRequests.push(req); return "allowed-once"; },
              };
            }
            return null;
          },
        },
      },
      {
        distDir,
        homeDir,
        workspaceDir: wsDir,
        configPath: join(homeDir, "config.json"),
        defineTool: (d: unknown) => d,
      },
    );

    const started = await loader.start();
    expect(started.ok).toBe(true);

    // 1. wb_python multimodal stripping + attachment saving + sessionId/cwd passthrough
    const pyDef = registeredTools.get("wb_python")!;
    const out = await pyDef.execute({ code: "print(1)" }, { sessionId: "w-1", agent: agentW1 });
    expect(calls[0].ctx).toMatchObject({ sessionId: "w-1", actor: "w-1", role: "worker", cwd: agentW1.session.cwd });
    expect(savedImagesInput).toHaveLength(1);
    const blocks = pyDef.output.render({}, out);
    expect(blocks[0].type).toBe("text");
    expect(String(blocks[0].text)).not.toContain("cG5nYnl0ZXM");
    expect(String(blocks[0].text)).not.toContain("_dshImageRefs");
    expect(String(blocks[0].text)).toContain("imagesMeta");
    expect(blocks[1]).toEqual({ type: "image", attachment: { id: "att-1", mediaType: "image/png" } });

    // 2. pre-execute forwards roleCategory, workspaceDir, requestApproval preferring exec.agent for coordinator (maps allowed-once -> approved)
    const preDecision = await handlers.get("tools/pre-execute")!({ agent: agentC1, tool: { name: "bash" }, args: { cmd: "x" } }, () => "allowed");
    expect(preDecision).toBe("allowed");
    expect(checkCalls[0].guardCtx).toMatchObject({ roleCategory: "coordinator", workspaceDir: wsDir });
    expect(approvalRequests).toHaveLength(1);

    // 2a. worker.dev child-session approval bridges to remote-approvals instead of calling hidden approval.request
    const workerPrePromise = handlers.get("tools/pre-execute")!({ agent: agentW1, tool: { name: "bash" }, args: { cmd: "x" } }, () => "allowed-worker");
    await new Promise((r) => setTimeout(r, 15));
    expect(approvalRequests).toHaveLength(1);
    const mirror = (globalThis as Record<symbol, Map<string, { approvalId: string; sessionId: string; resolve: (d: string) => void }>>)[
      Symbol.for("dsh-workbench-v2.remote-approvals")
    ];
    expect(mirror.size).toBe(1);
    const pendingItem = [...mirror.values()][0];
    expect(pendingItem.sessionId).toBe("w-1");
    pendingItem.resolve("approved");
    expect(await workerPrePromise).toBe("allowed-worker");

    // 2b. pendingSpawns matches by exact cwd, never stealing a human's manually opened chat
    const humanChat = { session: { id: "human-chat-1", cwd: wsDir } };
    const workerSlot = { session: { id: "slot-worker-1", cwd: join(wsDir, ".worktrees", "slot-1") } };
    const onBeforeCreate = (globalThis as Record<string, unknown>).__wbTestOpts as {
      sessionRuntime?: unknown;
    };
    expect(onBeforeCreate).toBeDefined();
    await handlers.get("agent/created")!({ agent: humanChat });
    await handlers.get("agent/created")!({ agent: workerSlot });

    // 3. post-execute uses unique sessionId and actor
    await handlers.get("tools/post-execute")!({ agent: agentW1, tool: { name: "read" }, args: {} }, {});
    expect(postCalls[0]).toMatchObject({ sessionId: "w-1", actor: "w-1", role: "worker" });

    // 4. config maxConcurrentWorkers persistence + refresh-models route
    const cfgRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { cfgRes.body = s; } };
    await routes.get("/api/workbench-v2/config")!({ method: "POST", url: "/api/workbench-v2/config", body: { maxConcurrentWorkers: 4 } }, cfgRes);
    expect(JSON.parse(readFileSync(join(homeDir, "config.json"), "utf8")).maxConcurrentWorkers).toBe(4);
    expect(((globalThis as Record<string, unknown>).__wbTestOpts as { config: { maxConcurrentWorkers: number } }).config.maxConcurrentWorkers).toBe(4);

    const refRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { refRes.body = s; } };
    await routes.get("/api/workbench-v2/refresh-models")!({ method: "POST", url: "/api/workbench-v2/refresh-models", body: {} }, refRes);
    expect(JSON.parse(refRes.body)).toEqual({ ok: true, counts: { "acp.agy": 5 } });

    await loader.stop();
  });

  it("stamps post-execute additionalContexts with a producer-owned source.kind (DSH Session Format v4)", async () => {
    const distDir = makeTemp();
    const homeDir = makeTemp();
    const wsDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    (globalThis as Record<string, unknown>).__wbTestMountBridge = mountWebServerBridge;
    writeFileSync(
      join(distDir, "releases", "pulse.mjs"),
      `export async function bootKernel() {
        return {
          getChassis: () => ({ getTools: () => [], getRoles: () => [] }),
          listParts: () => [],
          resolveRoleForSession: () => ({ id: "worker.dev", name: "开发", category: "worker" }),
          collectToolResultContexts: async () => ["pulse-one", "pulse-two"],
          attachWebServer: (ws, handlers) => globalThis.__wbTestMountBridge(ws, { ...handlers }),
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/pulse.mjs", prev: null }));

    const hooks = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { hooks.set(ev, fn); },
        root: { get: (name: string) => (name === "tools" ? { register: () => {} } : null) },
      },
      {
        distDir,
        homeDir,
        workspaceDir: wsDir,
        configPath: join(homeDir, "config.json"),
        defineTool: (d: unknown) => d,
      },
    );
    const started = await loader.start();
    expect(started.ok).toBe(true);

    const downstream = {
      additionalContexts: [{ role: "user", source: { kind: "host-reminder" }, content: [{ type: "text", text: "host" }] }],
    };
    const out = await hooks.get("tools/post-execute")!(
      { agent: { session: { id: "w-9" } }, tool: { name: "read" }, args: {} },
      {},
      async () => downstream,
    );
    const contexts = (out as { additionalContexts: Array<Record<string, unknown>> }).additionalContexts;
    expect(contexts).toHaveLength(3);
    expect(contexts[0]).toEqual(downstream.additionalContexts[0]);
    for (const context of contexts.slice(1)) {
      expect(context.role).toBe("user");
      const source = context.source as { kind?: string } | undefined;
      expect(typeof source?.kind).toBe("string");
      expect(source?.kind).not.toBe("");
      expect(source?.kind).not.toBe("plugin");
      const content = context.content as Array<{ type?: string; text?: string }>;
      expect(content[0].type).toBe("text");
      expect(content[0].text).toMatch(/^pulse-/);
    }
    await loader.stop();
  });

  it("ignores unbound non-workbench sessions in pre/post hooks and refuses helper-plugin workspace hijacks", async () => {
    const distDir = makeTemp();
    const homeDir = makeTemp();
    const wsDir = makeTemp();
    const unrelatedDir = makeTemp();
    mkdirSync(join(wsDir, ".workbench"), { recursive: true });
    mkdirSync(join(distDir, "releases"), { recursive: true });

    let checkCount = 0;
    let pulseCount = 0;
    (globalThis as Record<string, unknown>).__wbTestMountBridge = mountWebServerBridge;
    (globalThis as Record<string, unknown>).__wbTestBumpCheck = () => { checkCount += 1; };
    (globalThis as Record<string, unknown>).__wbTestBumpPulse = () => { pulseCount += 1; };
    writeFileSync(
      join(distDir, "releases", "iso.mjs"),
      `export async function bootKernel(opts) {
        let hostSid = null;
        const orch = {
          snapshot: () => ({ hostSessionId: hostSid, hostAttached: Boolean(hostSid), sessions: {} }),
          ensure: async ({ sessionId }) => { hostSid = sessionId; return { ok: true, sessionId }; },
        };
        return {
          getChassis: () => ({ getTools: () => [], getRoles: () => [], emit: () => {} }),
          listParts: () => [],
          getOrchestrator: () => orch,
          resolveRoleForSession: () => undefined,
          async checkToolCall() { globalThis.__wbTestBumpCheck(); return { allow: true }; },
          async collectToolResultContexts() { globalThis.__wbTestBumpPulse(); return ["should-not-inject"]; },
          attachWebServer: (ws, handlers) => globalThis.__wbTestMountBridge(ws, { ...handlers }),
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/iso.mjs", prev: null }));

    const hooks = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { hooks.set(ev, fn); },
        inject: (deps: string[], fn: (scoped: Record<string, unknown>) => void) => {
          if (deps.includes("webServer")) {
            fn({ webServer: { register: ({ path, handler }: { path: string; handler: (req: unknown, res: unknown) => Promise<void> }) => { routes.set(path, handler); } } });
          }
          if (deps.includes("sessionController")) {
            fn({ sessionController: { create: async () => ({ sessionId: "s" }), prompt: async () => {} } });
          }
        },
        root: { get: (name: string) => (name === "tools" ? { register: () => {} } : null) },
      },
      {
        distDir,
        homeDir,
        workspaceDir: wsDir,
        configPath: join(homeDir, "config.json"),
        defineTool: (d: unknown) => d,
      },
    );
    await loader.start();

    // 1. Bind the real workbench workspace to coordinator "coord-1".
    const bindRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { bindRes.body = s; } };
    await routes.get("/api/workbench-v2/bind")!({ method: "POST", url: "/api/workbench-v2/bind", body: { sessionId: "coord-1", workspaceDir: wsDir } }, bindRes);
    expect(JSON.parse(bindRes.body).ok).toBe(true);

    // 2. Sibling plugin spawns a helper session in an unrelated non-.workbench folder.
    await hooks.get("agent/created")!({ agent: { session: { id: "side-ask-helper", cwd: unrelatedDir } } });
    const cfgRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { cfgRes.body = s; } };
    await routes.get("/api/workbench-v2/config")!({ method: "GET", url: "/api/workbench-v2/config" }, cfgRes);
    const cfg = JSON.parse(cfgRes.body);
    expect(cfg.workspaceDir).toBe(wsDir);
    expect(cfg.lastSessionId).toBe("coord-1");

    // 3. Ordinary unbound chat calls bash/write -> 0 checkToolCall and 0 sync-pulse injections.
    const downstream = { content: [{ type: "text", text: "ok" }] };
    await hooks.get("tools/pre-execute")!({ agent: { session: { id: "plain-chat-1" } }, tool: { name: "bash" }, args: {} }, () => "ok");
    const postOut = await hooks.get("tools/post-execute")!(
      { agent: { session: { id: "plain-chat-1" } }, tool: { name: "bash" }, args: {} },
      {},
      async () => downstream,
    );
    expect(checkCount).toBe(0);
    expect(pulseCount).toBe(0);
    expect(postOut).toEqual(downstream);
    await loader.stop();
  });
});

describe("pre-execute cursor mapping (T-0010)", () => {
  const role = { id: "worker.dev", name: "开发执行" };

  it("stays silent for background read/command tools even when a ticket is active", () => {
    for (const tool of ["job_output", "read", "read_file", "grep", "glob", "pwsh", "bash", "shell", "web_fetch"]) {
      expect(cursorEventFor(tool, { ticketId: "T-1" }, role, "T-1")).toBeNull();
    }
    // write/edit only anchor to a ticket when one is actually in play.
    expect(cursorEventFor("write", { filePath: "a.ts" }, role, "")).toBeNull();
    expect(cursorEventFor("edit", { ticketId: "T-9" }, role, "T-9")).toMatchObject({ anchorId: "ticket:T-9" });
  });

  it("maps workbench tools onto precise semantic anchors", () => {
    expect(cursorAnchorFor("wb_plan", { nodeId: "node-1" })).toBe("node:node-1");
    expect(cursorAnchorFor("wb_plan", {})).toBe("panel:blueprint");
    expect(cursorAnchorFor("wb_ticket", {})).toBe("panel:task-board");
    expect(cursorAnchorFor("wb_submit", { ticketId: "T-1" })).toBe("ticket:T-1");
    expect(cursorAnchorFor("wb_review", {})).toBe("panel:task-board");
    expect(cursorAnchorFor("wb_role")).toBe("panel:workbench.settings");
    expect(cursorAnchorFor("wb_bridge")).toBe("panel:client-bridge");
    expect(cursorAnchorFor("wb_surface", { panelId: "task-board" })).toBe("panel:task-board");
    expect(cursorAnchorFor("wb_surface", {})).toBe("");
    expect(cursorAnchorFor("write", {})).toBe("");
  });

  it("emits human phase + intent and never leaks a raw tool name", () => {
    const payload = cursorEventFor("wb_ticket", { action: "dispatch" }, role, "T-1");
    expect(payload).toMatchObject({
      roleId: "worker.dev", roleName: "开发执行", phase: "intent", anchorId: "ticket:T-1", ticketId: "T-1",
    });
    expect(payload?.intent).toBe("正在把施工切片派给执行代理");
    expect(payload?.intent).not.toContain("wb_ticket");

    expect(cursorEventFor("wb_review", {}, { id: "qa.blackbox", name: "黑盒验收" }, "")?.phase).toBe("review");
    expect(cursorEventFor("wb_submit", {}, role, "")?.phase).toBe("execution");
    expect(cursorIntentFor("wb_ticket", { action: "unknown-verb" })).toBe("正在更新任务看板");
    expect(cursorIntentFor("wb_plan", {})).toBe("正在整理蓝图与草稿");
  });
});

describe("toDshParameters manifest contract", () => {
  it("ensures every array parameter in parts-manifest.json has a non-empty typed items schema", () => {
    const manifestPath = join(process.cwd(), "parts-manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      tools?: Array<{ name: string; parameters?: Record<string, Record<string, unknown>> }>;
    };
    const tools = manifest.tools ?? [];
    expect(tools.length).toBeGreaterThan(0);

    let arrayParamCount = 0;
    for (const tool of tools) {
      const converted = toDshParameters(tool.parameters ?? {}) as Record<string, { type?: string; items?: { type?: unknown } }>;
      for (const [paramName, paramSpec] of Object.entries(converted)) {
        if (paramSpec.type === "array") {
          arrayParamCount += 1;
          expect(paramSpec.items, `${tool.name}.${paramName} missing items`).toBeDefined();
          expect(typeof paramSpec.items?.type, `${tool.name}.${paramName} items.type`).toBe("string");
          expect((paramSpec.items?.type as string).length, `${tool.name}.${paramName} empty items.type`).toBeGreaterThan(0);
        }
      }
    }
    expect(arrayParamCount).toBeGreaterThan(0);
  });

  it("normalizes missing, json, object, and nested array items without emitting {} or { type: json }", () => {
    const converted = toDshParameters({
      missingItems: { type: "array", description: "a" },
      emptyItems: { type: "array", description: "b", items: {} },
      jsonItems: { type: "array", description: "c", items: { type: "json" } },
      objItems: { type: "array", description: "d", items: { type: "object" } },
      nested: { type: "array", description: "e", items: { type: "array", items: { type: "object" } } },
    }) as Record<string, Record<string, any>>;

    expect(converted.missingItems.items).toEqual({ type: "string" });
    expect(converted.emptyItems.items).toEqual({ type: "string" });
    expect(converted.jsonItems.items).toEqual({ type: "string" });
    expect(converted.objItems.items).toEqual({ type: "object", additionalProperties: true });
    expect(converted.nested.items).toEqual({
      type: "array",
      items: { type: "object", additionalProperties: true },
    });
  });

  it("calls slot.dispose() on every stable tool before clearing on ctx dispose", async () => {
    const distDir = makeTemp();
    const homeDir = makeTemp();
    const wsDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    writeFileSync(
      join(distDir, "releases", "disp.mjs"),
      `export async function bootKernel() {
        return {
          getChassis: () => ({
            getTools: () => [{ name: "wb_disp_probe", description: "probe", roles: ["coordinator"], parameters: {} }],
            getRoles: () => [],
          }),
          listParts: () => [],
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/disp.mjs", prev: null }));

    const disposedTools: string[] = [];
    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { handlers.set(ev, fn); },
        root: {
          get: (name: string) =>
            name === "tools"
              ? { register: (def: { name: string }) => () => { disposedTools.push(def.name); } }
              : null,
        },
      },
      {
        distDir,
        homeDir,
        workspaceDir: wsDir,
        configPath: join(homeDir, "config.json"),
        defineTool: (d: unknown) => d,
      },
    );
    await loader.start();
    await handlers.get("dispose")!();
    expect(disposedTools).toContain("wb_disp_probe");
  });

  it("does not deadlock when wb_reload calls loader.reload() mid-execution", async () => {
    const distDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    writeFileSync(
      join(distDir, "releases", "k-reload.mjs"),
      `export async function bootKernel() {
        return {
          async handleTool(name) {
            if (name === "wb_reload") {
              const swapped = await globalThis.__wbTestTriggerReload();
              return { ok: true, swapped };
            }
            return { ok: true };
          },
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-reload.mjs", prev: null }));

    const loader = createBootloader({ distDir });
    (globalThis as Record<string, unknown>).__wbTestTriggerReload = () => loader.reload();
    try {
      await loader.start();
      const startedAt = Date.now();
      const res = await Promise.race([
        loader.callTool("wb_reload", { mode: "hot" }, {}),
        new Promise((_, reject) => setTimeout(() => reject(new Error("wb_reload deadlocked")), 500)),
      ]);
      const elapsedMs = Date.now() - startedAt;
      expect(res).toMatchObject({ ok: true, swapped: { ok: true, rolledBack: false } });
      expect(elapsedMs).toBeLessThan(500);
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestTriggerReload;
      await loader.stop();
    }
  });

  it("passes getHostSessionTurnState and records start/end tool activity even when post-execute next() throws", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const homeDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    (globalThis as Record<string, unknown>).__wbTestActivityEvents = [];

    writeFileSync(
      join(distDir, "releases", "k-act.mjs"),
      `export async function bootKernel(opts) {
        globalThis.__wbTestActOpts = opts;
        return {
          getChassis: () => ({ getTools: () => [], getRoles: () => [] }),
          listParts: () => [],
          resolveRoleForSession: (sid) => sid === "w-1" ? { id: "worker.dev", name: "开发", category: "worker" } : undefined,
          buildPreExecuteCursor: (input) => ({ activity: { at: input.at, tool: input.toolName, phase: "start", summary: "run " + input.toolName }, cursor: null }),
          recordToolActivity: (kind, payload) => { globalThis.__wbTestActivityEvents.push({ kind, ...payload }); return payload; },
          async checkToolCall() { return { allow: true }; },
          async collectToolResultContexts() { return []; },
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-act.mjs", prev: null }));

    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    let turnOpen = true;
    const agentW1 = { session: { id: "w-1", cwd: wsDir } };
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { handlers.set(ev, fn); },
        root: {
          get: (name: string) => {
            if (name === "tools") return { register: () => {} };
            if (name === "agents") return { list: () => [agentW1] };
            if (name === "approval") return { approvalStateOf: () => ({ turnOpen }) };
            return null;
          },
        },
      },
      { distDir, homeDir, workspaceDir: wsDir, configPath: join(homeDir, "config.json"), defineTool: (d: unknown) => d },
    );

    try {
      await loader.start();
      const bootOpts = (globalThis as Record<string, unknown>).__wbTestActOpts as {
        getHostSessionTurnState: (sid: string) => string;
      };
      expect(bootOpts.getHostSessionTurnState("w-1")).toBe("running");
      turnOpen = false;
      expect(bootOpts.getHostSessionTurnState("w-1")).toBe("idle");
      expect(bootOpts.getHostSessionTurnState("missing")).toBe("unknown");

      await handlers.get("tools/pre-execute")!({ agent: agentW1, tool: { name: "bash" }, args: { cmd: "boom" } }, () => "ok");
      await expect(
        handlers.get("tools/post-execute")!(
          { agent: agentW1, tool: { name: "bash" }, args: {} },
          {},
          async () => { throw new Error("tool boom"); },
        ),
      ).rejects.toThrow("tool boom");

      const events = (globalThis as Record<string, unknown>).__wbTestActivityEvents as Array<Record<string, unknown>>;
      expect(events).toHaveLength(2);
      expect(events[0]).toMatchObject({ kind: "start", sessionId: "w-1", toolName: "bash" });
      expect(events[1]).toMatchObject({ kind: "end", sessionId: "w-1", toolName: "bash", ok: false });
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestActivityEvents;
      delete (globalThis as Record<string, unknown>).__wbTestActOpts;
      await loader.stop();
    }
  });

  it("protects sessionFrozenMemory against async warmBootMemory race, merges countBusyHostSessions, and dynamically re-confines live agents", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const homeDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });

    let resolveBootMem!: (v: string) => void;
    const bootMemPromise = new Promise<string>((res) => { resolveBootMem = res; });
    const listeners = new Map<string, Array<(p: unknown) => void>>();
    let roleDeny = ["write"];
    let restrictable = ["read", "write", "wb_extra"];
    const restrictCalls: Array<{ deny?: string[] }> = [];
    let disposedCount = 0;

    (globalThis as Record<string, unknown>).__wbTestBootMemPromise = bootMemPromise;
    (globalThis as Record<string, unknown>).__wbTestDynConfine = {
      listeners,
      getRoleDeny: () => roleDeny,
      getRestrictable: () => restrictable,
      onRestrict: (f: { deny?: string[] }) => { restrictCalls.push(f); },
      onDispose: () => { disposedCount += 1; },
    };

    writeFileSync(
      join(distDir, "releases", "k-dyn.mjs"),
      `export async function bootKernel(opts) {
        globalThis.__wbTestDynOpts = opts;
        const chassis = {
          getTools: () => [{ name: "wb_extra", roles: ["coordinator"], parameters: {} }],
          getRoles: () => [{ id: "worker.dev", category: "worker", name: "Dev", promptInjection: "dev", rules: [], tools: { deny: globalThis.__wbTestDynConfine.getRoleDeny() } }],
          on: (ev, fn) => {
            const arr = globalThis.__wbTestDynConfine.listeners.get(ev) || [];
            arr.push(fn);
            globalThis.__wbTestDynConfine.listeners.set(ev, arr);
            return () => {};
          },
          emit: (ev, payload) => {
            for (const fn of globalThis.__wbTestDynConfine.listeners.get(ev) || []) fn(payload);
          },
        };
        return {
          getChassis: () => chassis,
          listParts: () => [],
          getBootMemory: () => globalThis.__wbTestBootMemPromise,
          resolveRoleForSession: (sid) => sid === "w-dyn" ? { id: "worker.dev", category: "worker", name: "Dev", promptInjection: "dev", rules: [] } : undefined,
          confineAgent: (agent) => {
            const names = globalThis.__wbTestDynConfine.getRestrictable();
            const deny = globalThis.__wbTestDynConfine.getRoleDeny().filter((d) => names.includes(d));
            const disposable = agent.ctx.tools.restrict({ deny });
            return { applied: deny.length > 0, denied: deny, skipped: [], disposable };
          },
          getOrchestrator: () => ({ snapshot: () => ({ sessions: { "w-dyn": { status: "idle", roleId: "worker.dev" } } }) }),
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-dyn.mjs", prev: null }));

    let promptSectionFn: ((ctx: unknown) => string) | undefined;
    const liveAgent = {
      session: { id: "w-dyn", cwd: wsDir },
      ctx: {
        tools: {
          view: () => ({ restrictableNames: restrictable }),
          restrict: (filter: { deny?: string[] }) => {
            restrictCalls.push(filter);
            return { lift: () => { disposedCount += 1; } };
          },
        },
      },
    };
    const plainHostChat = { session: { id: "plain-chat-busy" } };

    const loader = apply(
      {
        on: () => {},
        inject: (deps: string[], fn: (scoped: Record<string, unknown>) => void) => {
          if (deps.includes("systemPrompt")) {
            fn({ systemPrompt: { section: (spec: { text: (ctx: unknown) => string }) => { promptSectionFn = spec.text; } } });
          }
        },
        root: {
          get: (name: string) => {
            if (name === "tools") return { register: () => {} };
            if (name === "agents") return { list: () => [liveAgent, plainHostChat] };
            if (name === "approval") {
              return { approvalStateOf: (s: { id: string }) => ({ turnOpen: s.id === "plain-chat-busy" }) };
            }
            return null;
          },
        },
      },
      { distDir, homeDir, workspaceDir: wsDir, configPath: join(homeDir, "config.json"), defineTool: (d: unknown) => d },
    );

    try {
      await loader.start();

      // 1. Before warmBootMemory resolves, systemPrompt must NOT lock "" permanently into sessionFrozenMemory.
      const beforeWarm = promptSectionFn!({ agent: liveAgent });
      expect(beforeWarm).not.toContain("FROZEN-MEMORY");

      resolveBootMem("FROZEN-MEMORY");
      await new Promise((r) => setTimeout(r, 20));
      const afterWarm = promptSectionFn!({ agent: liveAgent });
      expect(afterWarm).toContain("FROZEN-MEMORY");

      // 2. countBusyHostSessions() prevents premature idle restart when a non-workbench host chat is busy.
      const dynOpts = (globalThis as Record<string, unknown>).__wbTestDynOpts as {
        config: { getBusySnapshot: () => { sessionsBusy: number; hostBusy: number } };
      };
      expect(dynOpts.config.getBusySnapshot()).toMatchObject({ sessionsBusy: 1, hostBusy: 1 });

      // 3. Initial confinement applied; role.updated changes deny -> disposes previous & re-restricts dynamically.
      expect(restrictCalls).toEqual([{ deny: ["write"] }]);
      roleDeny = ["write", "wb_extra"];
      for (const fn of listeners.get("role.updated") ?? []) fn({ roleId: "worker.dev" });
      expect(disposedCount).toBe(1);
      expect(restrictCalls).toEqual([{ deny: ["write"] }, { deny: ["write", "wb_extra"] }]);

      // 4. Bootloader rollback safety when prev release path no longer exists on disk.
      writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/missing.mjs", prev: "releases/deleted-prev.mjs" }));
      const rb = await loader.reload();
      expect(rb.ok).toBe(false);
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestBootMemPromise;
      delete (globalThis as Record<string, unknown>).__wbTestDynConfine;
      delete (globalThis as Record<string, unknown>).__wbTestDynOpts;
      await loader.stop();
    }
  });

  it("calls sc.rename on spawn without selectModel when model absent, and exposes getState & waitForReply", async () => {
    const createCalls: Array<Record<string, unknown>> = [];
    const renameCalls: Array<Record<string, unknown>> = [];
    const selectModelCalls: Array<Record<string, unknown>> = [];
    const waitCalls: Array<Record<string, unknown>> = [];

    const rt = createDshSessionRuntime({
      create: async (opts: Record<string, unknown>) => {
        createCalls.push(opts);
        return { sessionId: "life-s-1" };
      },
      rename: async (opts: Record<string, unknown>) => {
        renameCalls.push(opts);
      },
      selectModel: async (opts: Record<string, unknown>) => {
        selectModelCalls.push(opts);
      },
      state: async () => ({
        cursor: 12,
        active: true,
        running: false,
        queue: [],
        pendingInput: null,
      }),
      wait: async (opts: Record<string, unknown>) => {
        waitCalls.push(opts);
        return {
          reason: "idle",
          cursor: 15,
          pendingInput: null,
          // newest-first records
          records: [
            {
              seq: 15,
              type: "assistant/message",
              data: {
                message: {
                  role: "assistant",
                  source: { model: "deepseek-chat", provider: "deepseek" },
                  content: [
                    { type: "thinking", thinking: "hidden thoughts" },
                    { type: "tool-call", name: "read_file" },
                    { type: "text", text: "最终答复：**北京明天晴**。" },
                  ],
                },
              },
            },
            {
              seq: 13,
              type: "assistant/message",
              data: {
                message: {
                  role: "assistant",
                  source: { model: "old-model", provider: "old" },
                  content: [{ type: "text", text: "旧消息不应被选中" }],
                },
              },
            },
          ],
        };
      },
      prompt: async () => ({}),
    });

    const handle = await rt!.spawn({ roleId: "", cwd: "/tmp/life-ws", title: "📱 ShellMind 随身大脑" });
    expect(handle.sessionId).toBe("life-s-1");
    expect(createCalls).toEqual([{ cwd: "/tmp/life-ws" }]);
    expect(renameCalls).toEqual([{ sessionId: "life-s-1", title: "📱 ShellMind 随身大脑" }]);
    expect(selectModelCalls).toHaveLength(0);

    const st = await rt!.getState!("life-s-1");
    expect(st).toEqual({ cursor: 12, active: true, running: false, queue: [], pendingInput: null });

    const waited = await rt!.waitForReply!("life-s-1", { afterSeq: 12, timeoutMs: 5000 });
    expect(waitCalls[0]).toMatchObject({ sessionId: "life-s-1", afterSeq: 12, timeoutMs: 5000, maxMessages: 50 });
    expect(waited).toEqual({
      reason: "idle",
      cursor: 15,
      reply: "最终答复：**北京明天晴**。",
      model: "deepseek-chat",
      provider: "deepseek",
      pendingInput: null,
    });
  });

  it("extracts latest assistant reply from nested DSH sc.wait output.records in chronological seq order", async () => {
    const rt = createDshSessionRuntime({
      create: async () => ({ sessionId: "life-s-2" }),
      wait: async () => ({
        reason: "idle",
        state: { cursor: 18, active: true, running: false, queue: null, pendingInput: [] },
        output: {
          truncated: false,
          records: [
            {
              type: "event",
              event: {
                type: "assistant/message",
                seq: 14,
                time: 1797007610000,
                data: {
                  message: {
                    role: "assistant",
                    source: { provider: "external-agy", model: "gemini-4-neon-xhigh" },
                    content: [{ type: "tool-call", name: "read_file" }],
                  },
                },
              },
            },
            {
              type: "event",
              event: {
                type: "assistant/message",
                seq: 16,
                time: 1797007616092,
                data: {
                  message: {
                    role: "assistant",
                    source: { provider: "external-agy", model: "gemini-4-neon-xhigh" },
                    content: [{ type: "text", text: "浙江省" }],
                  },
                },
              },
            },
          ],
        },
      }),
    });

    const waited = await rt!.waitForReply!("life-s-2", { afterSeq: 4, timeoutMs: 5000 });
    expect(waited).toEqual({
      reason: "idle",
      cursor: 18,
      reply: "浙江省",
      model: "gemini-4-neon-xhigh",
      provider: "external-agy",
      pendingInput: [],
    });
  });

  it("supports renameSession, deleteSession, transient vs notFound getState, and tool-error/interrupted waitForReply inspection", async () => {
    const dshRoot = makeTemp();
    const sessDir = join(dshRoot, "sessions", "--tmp-life--", "s-del-1");
    mkdirSync(sessDir, { recursive: true });
    writeFileSync(join(sessDir, "session.v4.jsonl"), "{}\n", "utf8");

    const calls: string[] = [];
    let stateMode: "notFound" | "timeout" = "timeout";
    let eventsMode: "unanswered-error" | "answered-after-error" | "interrupted" = "unanswered-error";

    const rt = createDshSessionRuntime(
      {
        create: async () => ({ sessionId: "s-del-1" }),
        rename: async ({ sessionId, title }: { sessionId: string; title: string }) => {
          calls.push(`rename:${sessionId}:${title}`);
          return { title };
        },
        cancel: async ({ sessionId }: { sessionId: string }) => {
          calls.push(`cancel:${sessionId}`);
        },
        state: async () => {
          if (stateMode === "notFound") {
            const err = new Error("session not found") as Error & { code?: string };
            err.code = "session/not-found";
            throw err;
          }
          const err = new Error("The operation timed out") as Error & { name?: string };
          err.name = "TimeoutError";
          throw err;
        },
        wait: async () => ({
          reason: eventsMode === "interrupted" ? "aborted" : "idle",
          state: { cursor: 22, active: true, running: false },
          output: {
            records: [
              {
                type: "event",
                event: {
                  type: "assistant/message",
                  seq: 18,
                  data: { message: { role: "assistant", content: [{ type: "text", text: "让我先帮你看下手机…" }] } },
                },
              },
              ...(eventsMode === "answered-after-error"
                ? [{
                    type: "event",
                    event: {
                      type: "assistant/message",
                      seq: 22,
                      data: { message: { role: "assistant", content: [{ type: "text", text: "抱歉，手机当前未连接，请先开启伴侣。" }] } },
                    },
                  }]
                : []),
            ],
          },
        }),
        events: async () => ({
          records: [
            { type: "event", event: { type: "tool/call", seq: 19, data: { toolName: "wb_mobile" } } },
            {
              type: "event",
              event: {
                type: "tool/result",
                seq: 20,
                data: { toolName: "wb_mobile", error: "手机后台伴侣当前未连上电脑", message: { isError: true } },
              },
            },
          ],
        }),
      },
      undefined,
      {
        dshRoot,
        workspaceController: {
          archiveSession: async ({ sessionId }: { sessionId: string }) => {
            calls.push(`archive:${sessionId}`);
          },
        },
      },
    )!;

    // Transient timeout must NOT look like notFound
    expect(await rt.getState!("s-del-1")).toMatchObject({ transientError: true, active: true });
    stateMode = "notFound";
    expect(await rt.getState!("s-del-1")).toMatchObject({ notFound: true, active: false });

    // Unanswered tool error after pre-tool filler text surfaces lastToolError + stepSummaries
    const w1 = await rt.waitForReply!("s-del-1", { afterSeq: 15, timeoutMs: 2000 });
    expect(w1.lastToolError).toContain("wb_mobile");
    expect(w1.lastToolError).toContain("手机后台伴侣当前未连上电脑");
    expect(w1.stepSummaries).toContain("call:wb_mobile");

    // Answered after error clears lastToolError
    eventsMode = "answered-after-error";
    const w2 = await rt.waitForReply!("s-del-1", { afterSeq: 15, timeoutMs: 2000 });
    expect(w2.lastToolError).toBeUndefined();
    expect(w2.reply).toContain("抱歉");

    // Interrupted turn
    eventsMode = "interrupted";
    const w3 = await rt.waitForReply!("s-del-1", { afterSeq: 15, timeoutMs: 2000 });
    expect(w3.interrupted).toBe(true);

    // Rename & Delete
    const ren = await rt.renameSession!("s-del-1", "📱 ShellMind 随身大脑");
    expect(ren).toEqual({ ok: true, title: "📱 ShellMind 随身大脑" });

    const del = await rt.deleteSession!("s-del-1");
    expect(del).toEqual({ ok: true, removedDirs: 1 });
    expect(existsSync(sessDir)).toBe(false);
    expect(calls).toEqual(["rename:s-del-1:📱 ShellMind 随身大脑", "cancel:s-del-1", "archive:s-del-1"]);
  });

  it("bridges child approval/request waterfall, updates start-before-check activity, and projects awaiting_approval", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const homeDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    (globalThis as Record<string, unknown>).__wbTestBridgeEvents = [];

    writeFileSync(
      join(distDir, "releases", "k-apr.mjs"),
      `export async function bootKernel(opts) {
        globalThis.__wbTestAprOpts = opts;
        const listeners = new Map();
        const chassis = {
          getTools: () => [{ name: "wb_ticket", roles: ["coordinator", "worker", "qa"], parameters: {} }],
          getRoles: () => [],
          timeline: { append: (ev) => { globalThis.__wbTestBridgeEvents.push({ kind: "timeline", ...ev }); return { id: "t1", seq: 1, ...ev }; } },
          on: (ev, fn) => {
            if (!listeners.has(ev)) listeners.set(ev, new Set());
            listeners.get(ev).add(fn);
            return () => listeners.get(ev)?.delete(fn);
          },
          emit: (ev, p) => {
            globalThis.__wbTestBridgeEvents.push({ kind: "emit", ev, p });
            for (const fn of listeners.get(ev) || []) fn(p);
          },
        };
        return {
          getChassis: () => chassis,
          listParts: () => [],
          resolveRoleForSession: (sid) => sid === "w-apr" ? { id: "worker.dev", name: "开发", category: "worker" } : sid === "c-apr" ? { id: "coordinator", name: "主控", category: "coordinator" } : undefined,
          getOrchestrator: () => ({ snapshot: () => ({ sessions: { "w-apr": { activeTicketId: "T-0077" } } }) }),
          recordToolActivity: (kind, payload) => { globalThis.__wbTestBridgeEvents.push({ kind: "act:" + kind, ...payload }); return payload; },
          buildPreExecuteCursor: (input) => ({ activity: { at: input.at, tool: input.toolName, phase: "start", summary: "run " + input.toolName }, cursor: null }),
          async checkToolCall(_sid, toolName) {
            globalThis.__wbTestBridgeEvents.push({ kind: "checkToolCall", toolName });
            if (toolName === "blocked_tool") return { allow: false, reason: "denied by guard" };
            return { allow: true };
          },
          async handleTool(name, args) {
            globalThis.__wbTestBridgeEvents.push({ kind: "tool:" + name, args });
            if (name === "wb_ticket" && args.action === "open_question") return { questionId: "Q-linked-1" };
            return { ok: true };
          },
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-apr.mjs", prev: null }));

    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const typertEvents: Array<Record<string, unknown>> = [];
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { handlers.set(ev, fn); },
        root: {
          get: (name: string) => {
            if (name === "tools") return { register: () => {} };
            if (name === "typertGateway") return { getPendingRemoteEvents: () => typertEvents };
            return null;
          },
        },
      },
      { distDir, homeDir, workspaceDir: wsDir, configPath: join(homeDir, "config.json"), defineTool: (d: unknown) => d },
    );

    try {
      await loader.start();
      const events = (globalThis as Record<string, unknown>).__wbTestBridgeEvents as Array<Record<string, unknown>>;

      // 1. start activity happens BEFORE checkToolCall, and deny returns standard { kind: "deny", reason } + records end(ok:false)
      const denyRes = await handlers.get("tools/pre-execute")!(
        { agent: { session: { id: "w-apr" } }, tool: { name: "blocked_tool" }, args: {} },
        () => ({ kind: "allow" }),
      );
      expect(denyRes).toEqual({ kind: "deny", reason: "denied by guard" });
      const startIdx = events.findIndex((e) => e.kind === "act:start");
      const checkIdx = events.findIndex((e) => e.kind === "checkToolCall");
      const endIdx = events.findIndex((e) => e.kind === "act:end");
      expect(startIdx).toBeGreaterThanOrEqual(0);
      expect(checkIdx).toBeGreaterThan(startIdx);
      expect(endIdx).toBeGreaterThan(checkIdx);
      expect(events[endIdx]).toMatchObject({ ok: false, summary: "已拦截 blocked_tool" });

      // 2. native approval/request for worker bridges to remote-approvals + linked question without calling next()
      let nextCalled = 0;
      const aprPromise = handlers.get("approval/request")!(
        { agent: { session: { id: "w-apr" } }, toolName: "pwsh", reason: "confirm command" },
        () => { nextCalled += 1; return "next-result"; },
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(nextCalled).toBe(0);
      const aprOpts = (globalThis as Record<string, unknown>).__wbTestAprOpts as {
        getHostSessionTurnState: (sid: string) => string;
      };
      expect(aprOpts.getHostSessionTurnState("w-apr")).toBe("awaiting_approval");
      const pending = listPendingMobileApprovals(wsDir);
      expect(pending).toHaveLength(1);
      expect(pending[0]).toMatchObject({ sessionId: "w-apr", roleId: "worker.dev", ticketId: "T-0077", toolName: "pwsh" });
      resolveMobileApproval(pending[0].approvalId, "approved");
      expect(await aprPromise).toBe("allowed-once");
      expect(events.some((e) => e.kind === "tool:wb_ticket" && (e.args as Record<string, unknown>)?.action === "resolve_question")).toBe(true);

      // 3. coordinator approval/request passes straight through to next()
      const coordOut = await handlers.get("approval/request")!(
        { agent: { session: { id: "c-apr" } }, toolName: "pwsh", reason: "coord" },
        () => { nextCalled += 1; return "coord-next"; },
      );
      expect(coordOut).toBe("coord-next");
      expect(nextCalled).toBe(1);

      // 4. typertGateway pending user-questions/request also projects awaiting_approval
      typertEvents.push({ sessionId: "c-apr", type: "user-questions/request" });
      expect(aprOpts.getHostSessionTurnState("c-apr")).toBe("awaiting_approval");

      // 5. mobile approval timeout defaults to 5 min and resolves cleanly
      const reqDefault = createMobileApprovalRequest({ sessionId: "w-to", toolName: "pwsh", reason: "bg", roleId: "worker.dev", workspaceDir: wsDir });
      const listedDefault = listPendingMobileApprovals(wsDir).find((x) => x.approvalId === reqDefault.approvalId)!;
      expect(Date.parse(listedDefault.expiresAt) - Date.parse(listedDefault.createdAt)).toBe(5 * 60_000);
      resolveMobileApproval(reqDefault.approvalId, "rejected");
      expect(await reqDefault.promise).toBe("rejected");
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestBridgeEvents;
      delete (globalThis as Record<string, unknown>).__wbTestAprOpts;
      await loader.stop();
    }
  });

  it("handles /fs-dirs, modelCatalog filtering, rejectedModels, coordinator workspaceId binding & reincarnate ordering, and multi-instance endpoints", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const subDir = join(wsDir, "existing-sub");
    const homeDir = makeTemp();
    mkdirSync(subDir, { recursive: true });
    mkdirSync(join(distDir, "releases"), { recursive: true });
    (globalThis as Record<string, unknown>).__wbTestMountBridge = mountWebServerBridge;

    const eventsOrder: string[] = [];
    const attachedSessions: Array<{ wsId: string; sid: string }> = [];
    const createCalls: Array<Record<string, unknown>> = [];

    writeFileSync(
      join(distDir, "releases", "k-web.mjs"),
      `export async function bootKernel() {
        const orch = {
          snapshot: () => ({ hostSessionId: null, hostAttached: false, sessions: {} }),
          ensure: async ({ sessionId }) => ({ ok: true, sessionId, recoverySummary: "有 1 张工单" }),
        };
        return {
          getChassis: () => ({
            getTools: () => [],
            getRoles: () => [],
            emit: (ev) => { globalThis.__wbTestOrder.push("emit:" + ev); },
          }),
          listParts: () => [],
          getOrchestrator: () => orch,
          attachWebServer: (ws, handlers) => globalThis.__wbTestMountBridge(ws, { ...handlers }),
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-web.mjs", prev: null }));
    (globalThis as Record<string, unknown>).__wbTestOrder = eventsOrder;

    const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    let prefixHandler: ((req: unknown, res: unknown) => Promise<void>) | undefined;
    const sc = {
      create: async (opts: Record<string, unknown>) => {
        createCalls.push(opts);
        return { sessionId: "coord-new-1" };
      },
      rename: async () => {},
      selectModel: async ({ model }: { model: string }) => {
        if (model === "bad-model") throw new Error("model rejected");
      },
      prompt: async () => {
        eventsOrder.push("rt.send");
        return {};
      },
      modelCatalog: async () => [
        { provider: "deepseek", available: true },
        { provider: "openai", available: false },
      ],
    };

    const loader = apply(
      {
        on: () => {},
        inject: (deps: string[], fn: (scoped: Record<string, unknown>) => void) => {
          if (deps.includes("webServer")) {
            fn({
              webServer: {
                register: ({ kind, path, handler }: { kind: string; path: string; handler: (req: unknown, res: unknown) => Promise<void> }) => {
                  if (kind === "prefix") prefixHandler = handler;
                  else routes.set(path, handler);
                },
              },
            });
          }
          if (deps.includes("sessionController")) fn({ sessionController: sc });
        },
        root: {
          get: (name: string) => {
            if (name === "tools") return { register: () => {} };
            if (name === "sessionController") return sc;
            if (name === "llm") {
              return {
                listProviders: () => [{ id: "deepseek", name: "DeepSeek" }, { id: "openai", name: "OpenAI" }],
                listModels: (pid: string) =>
                  pid === "deepseek"
                    ? [{ id: "deepseek-chat", name: "DeepSeek Chat" }]
                    : [{ id: "gpt-4o", name: "GPT-4o" }],
              };
            }
            if (name === "workspaceRegistry") {
              return {
                list: () => [{
                  id: "ws-reg-1",
                  path: wsDir,
                  sessionIds: [],
                  attachSession: (sid: string) => { attachedSessions.push({ wsId: "ws-reg-1", sid }); },
                }],
              };
            }
            return null;
          },
        },
      },
      { distDir, homeDir, workspaceDir: wsDir, configPath: join(homeDir, "config.json"), defineTool: (d: unknown) => d },
    );

    try {
      await loader.start();

      // 1. /fs-dirs list & mkdir
      const listRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { listRes.body = s; } };
      await prefixHandler!({ method: "GET", url: `/api/workbench-v2/fs-dirs?path=${encodeURIComponent(wsDir)}` }, listRes);
      const listed = JSON.parse(listRes.body);
      expect(listed.ok).toBe(true);
      expect(listed.entries.some((e: { name: string }) => e.name === "existing-sub")).toBe(true);

      const mkRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { mkRes.body = s; } };
      await prefixHandler!({ method: "POST", url: "/api/workbench-v2/fs-dirs", body: { action: "mkdir", parentPath: wsDir, name: "created-sub" } }, mkRes);
      const mkJson = JSON.parse(mkRes.body);
      expect(mkJson.ok).toBe(true);
      expect(existsSync(join(wsDir, "created-sub"))).toBe(true);

      // 2. runtime selectModel rejection + string roleModel normalization + modelCatalog filtering
      const rt = createDshSessionRuntime(sc, undefined, {
        workspaceRegistry: {
          list: () => [{
            id: "ws-reg-1",
            path: wsDir,
            sessionIds: [],
            attachSession: (sid: string) => { attachedSessions.push({ wsId: "ws-reg-1", sid }); },
          }],
        },
      })!;
      await rt.spawn({ roleId: "coordinator", cwd: wsDir, title: "Coord", model: { provider: "deepseek", model: "bad-model" } });
      expect(createCalls[0]).toEqual({ workspaceId: "ws-reg-1" });
      expect(attachedSessions).toEqual([{ wsId: "ws-reg-1", sid: "coord-new-1" }]);
      expect((rt as unknown as { getRejectedModels: () => string[] }).getRejectedModels()).toEqual(["deepseek/bad-model"]);

      await routes.get("/api/workbench-v2/config")!(
        { method: "POST", url: "/api/workbench-v2/config", body: { roleModels: { coordinator: "deepseek/bad-model" } } },
        { statusCode: 0, body: "", setHeader: () => {}, end: () => {} },
      );
      const cfgGet = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { cfgGet.body = s; } };
      await routes.get("/api/workbench-v2/config")!({ method: "GET", url: "/api/workbench-v2/config" }, cfgGet);
      const cfg = JSON.parse(cfgGet.body);
      expect(cfg.roleModels.coordinator).toEqual({ provider: "deepseek", model: "bad-model" });
      expect(cfg.availableModelGroups.map((g: { provider: string }) => g.provider)).toEqual(["deepseek"]);

      // 3. /bind reincarnate awaits rt.send BEFORE emitting coordinator.reincarnated
      const bindRes = { statusCode: 0, body: "", setHeader: () => {}, end: (s: string) => { bindRes.body = s; } };
      await routes.get("/api/workbench-v2/bind")!(
        { method: "POST", url: "/api/workbench-v2/bind", body: { spawn: true, reincarnate: true, wake: true, workspaceDir: wsDir } },
        bindRes,
      );
      expect(JSON.parse(bindRes.body)).toMatchObject({ ok: true, sessionId: "coord-new-1" });
      expect(eventsOrder.indexOf("rt.send")).toBeGreaterThanOrEqual(0);
      expect(eventsOrder.indexOf("emit:coordinator.reincarnated")).toBeGreaterThan(eventsOrder.indexOf("rt.send"));

      // 4. multi-instance runtime-endpoint.json persistence, dead PID pruning & removal
      const epFile = join(homeDir, "multi-ep.json");
      writeFileSync(epFile, JSON.stringify({
        apiBase: "http://127.0.0.1:9999/api/workbench-v2",
        pid: 999999,
        instances: {
          "999999": { pid: 999999, apiBase: "http://127.0.0.1:9999/api/workbench-v2", updatedAt: "2026-01-01T00:00:00.000Z" },
        },
      }));
      persistRuntimeEndpoint("http://127.0.0.1:4100/api/workbench-v2", "http://127.0.0.1:4100", epFile, {
        workspaces: [wsDir],
        activeWorkspaceDir: wsDir,
        kind: "node",
      });
      const written = JSON.parse(readFileSync(epFile, "utf8"));
      expect(written.instances["999999"]).toBeUndefined();
      expect(written.instances[String(process.pid)]).toMatchObject({
        pid: process.pid,
        apiBase: "http://127.0.0.1:4100/api/workbench-v2",
        activeWorkspaceDir: resolve(wsDir),
      });
      removeRuntimeEndpoint(epFile, process.pid);
      expect(existsSync(epFile)).toBe(false);
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestOrder;
      await loader.stop();
    }
  });

  it("triages background QA/worker approvals to live coordinator first, forbids AI approval, and escalates to human on demand or timeout", async () => {
    const distDir = makeTemp();
    const wsDir = makeTemp();
    const homeDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    const triageEvents: Array<Record<string, unknown>> = [];
    (globalThis as Record<string, unknown>).__wbTestTriageEvents = triageEvents;

    writeFileSync(
      join(distDir, "releases", "k-triage.mjs"),
      `export async function bootKernel() {
        const listeners = new Map();
        const chassis = {
          getTools: () => [{ name: "wb_ticket", roles: ["coordinator", "worker", "qa"], parameters: {} }],
          getRoles: () => [],
          timeline: { append: (ev) => { globalThis.__wbTestTriageEvents.push({ kind: "timeline", ...ev }); return { id: "t1", seq: 1, ...ev }; } },
          on: (ev, fn) => {
            if (!listeners.has(ev)) listeners.set(ev, new Set());
            listeners.get(ev).add(fn);
            return () => listeners.get(ev)?.delete(fn);
          },
          emit: (ev, p) => {
            globalThis.__wbTestTriageEvents.push({ kind: "emit", ev, p });
            for (const fn of listeners.get(ev) || []) fn(p);
          },
        };
        return {
          getChassis: () => chassis,
          listParts: () => [],
          resolveRoleForSession: (sid) => sid === "qa-1" ? { id: "qa.blackbox", name: "黑盒QA", category: "qa" } : undefined,
          getOrchestrator: () => ({ snapshot: () => ({ hostAttached: true, hostSessionId: "coord-live-1", sessions: { "qa-1": { activeTicketId: "T-0055" } } }) }),
          async handleTool(name, args) {
            globalThis.__wbTestTriageEvents.push({ kind: "tool:" + name, args });
            if (name === "wb_ticket" && args.action === "open_question") return { questionId: "Q-esc-1" };
            return { ok: true };
          },
          async dispose() {},
        };
      }\n`,
    );
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/k-triage.mjs", prev: null }));

    const handlers = new Map<string, (...args: unknown[]) => Promise<unknown>>();
    const loader = apply(
      {
        on: (ev: string, fn: (...args: unknown[]) => Promise<unknown>) => { handlers.set(ev, fn); },
        root: { get: (name: string) => (name === "tools" ? { register: () => {} } : null) },
      },
      {
        distDir,
        homeDir,
        workspaceDir: wsDir,
        configPath: join(homeDir, "config.json"),
        defineTool: (d: unknown) => d,
        coordinatorTriageTimeoutMs: 60_000,
      },
    );

    try {
      await loader.start();

      // 1. QA triggers approval while live coordinator exists -> enters coordinator triage WITHOUT opening human question yet
      const p1 = handlers.get("approval/request")!(
        { agent: { session: { id: "qa-1" } }, toolName: "pwsh", reason: "taskkill /IM chrome.exe" },
        () => "next",
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(triageEvents.some((e) => e.kind === "emit" && e.ev === "child.approval_triage")).toBe(true);
      expect(triageEvents.some((e) => e.kind === "tool:wb_ticket" && (e.args as Record<string, unknown>)?.action === "open_question")).toBe(false);
      expect(listPendingMobileApprovals(wsDir)).toHaveLength(0);
      const inTriage = listPendingMobileApprovals(wsDir, { includeCoordinatorTriage: true });
      expect(inTriage).toHaveLength(1);

      // Coordinator cannot approve on behalf of human
      const deniedApprove = resolveMobileApproval(inTriage[0].approvalId, "approved", { actor: "coordinator" });
      expect(deniedApprove.ok).toBe(false);

      // Coordinator rejects -> resolves cleanly without ever bothering human
      const coordReject = resolveMobileApproval(inTriage[0].approvalId, "rejected", { actor: "coordinator" });
      expect(coordReject.ok).toBe(true);
      expect(await p1).toBe("rejected");
      expect(triageEvents.some((e) => e.kind === "tool:wb_ticket" && (e.args as Record<string, unknown>)?.action === "open_question")).toBe(false);

      // 2. Second request escalated by coordinator -> opens human question + surfaces in human pending list
      const p2 = handlers.get("approval/request")!(
        { agent: { session: { id: "qa-1" } }, toolName: "pwsh", reason: "Stop-Process -Id 9999" },
        () => "next",
      );
      await new Promise((r) => setTimeout(r, 20));
      const inTriage2 = listPendingMobileApprovals(wsDir, { includeCoordinatorTriage: true });
      expect(inTriage2).toHaveLength(1);
      const esc = escalateMobileApproval(inTriage2[0].approvalId, "确实需要机主放行");
      expect(esc).toMatchObject({ ok: true, triageStage: "human" });
      await new Promise((r) => setTimeout(r, 20));
      expect(triageEvents.some((e) => e.kind === "tool:wb_ticket" && (e.args as Record<string, unknown>)?.action === "open_question")).toBe(true);
      expect(listPendingMobileApprovals(wsDir)).toHaveLength(1);
      resolveMobileApproval(inTriage2[0].approvalId, "approved", { actor: "human" });
      expect(await p2).toBe("allowed-once");
    } finally {
      delete (globalThis as Record<string, unknown>).__wbTestTriageEvents;
      await loader.stop();
    }
  });

  it("adapts cleanly to DSH 0.3.0-rc.2: Symbol.for(cordis.root) strict proxy, modelController.catalog(), mandatory AbortSignal, session.readEvents(), resolveByPath(), and reasoningEffort guard", async () => {
    const distDir = makeTemp();
    const homeDir = makeTemp();
    const wsDir = makeTemp();
    mkdirSync(join(distDir, "releases"), { recursive: true });
    writeFileSync(join(distDir, "active.json"), JSON.stringify({ current: "releases/v-rc2.mjs" }));
    writeFileSync(
      join(distDir, "releases", "v-rc2.mjs"),
      `export async function bootKernel(opts) {
        globalThis.__wbRc2Opts = opts;
        const routes = [];
        return {
          workspaceDir: opts.workspaceDir,
          getState: () => ({ workspaceDir: opts.workspaceDir, panels: [], parts: [] }),
          listParts: () => [],
          getRoutes: () => [],
          getLlmAdapters: () => [],
          getChassis: () => ({ getTools: () => [], getRoles: () => [], on: () => () => {}, registerRuntime: () => {} }),
          resolveRoleForSession: () => undefined,
          attachWebServer: (ws, handlers) => {
            globalThis.__wbRc2Handlers = handlers;
            ws.register({ kind: "exact", path: "/api/workbench-v2/config", auth: "anonymous", handler: () => {} });
            return { dispose: () => {} };
          },
          dispose: async () => {},
        };
      }\n`,
    );

    const observedSignals: Array<{ fn: string; isSignal: boolean }> = [];
    const selectModelCalls: Array<Record<string, unknown>> = [];
    const resolveByPathCalls: string[] = [];
    const handlers = new Map<string, (...args: unknown[]) => unknown>();

    const sc = {
      create: async (req: Record<string, unknown>) => ({ sessionId: req.workspaceId ? "sess-ws-rc2" : "sess-cwd-rc2" }),
      rename: async () => ({ ok: true }),
      selectModel: async (req: Record<string, unknown>) => {
        selectModelCalls.push(req);
        if (req.reasoningEffort && req.provider === "external-agy") {
          throw new Error('provider "external-agy" model "gemini-3" does not support reasoning effort "high"');
        }
        return { selected: req };
      },
      wait: async (_req: Record<string, unknown>, sig: unknown) => {
        observedSignals.push({ fn: "wait", isSignal: sig instanceof AbortSignal });
        if (!(sig instanceof AbortSignal)) throw new TypeError("wait requires AbortSignal");
        return {
          reason: "idle",
          state: { cursor: 5 },
          output: { records: [{ seq: 5, type: "assistant/message", data: { message: { role: "assistant", content: "ok-rc2" } } }] },
        };
      },
      events: async (_req: Record<string, unknown>, sig: unknown) => {
        observedSignals.push({ fn: "events", isSignal: sig instanceof AbortSignal });
        if (!(sig instanceof AbortSignal)) throw new TypeError("events requires AbortSignal");
        return { records: [] };
      },
      state: async (_req: Record<string, unknown>, sig: unknown) => {
        observedSignals.push({ fn: "state", isSignal: sig instanceof AbortSignal });
        if (!(sig instanceof AbortSignal)) throw new TypeError("state requires AbortSignal");
        return { cursor: 5, active: true, running: false, queue: [] };
      },
    };

    const services: Record<string, unknown> = {
      tools: {
        register: () => () => {},
        getAll: () => [{ name: "read" }, { name: "apply_patch" }, { name: "run_code" }],
        restrict: () => () => {},
      },
      sessionController: sc,
      modelController: {
        catalog: async () => ({
          default: { provider: "deepseek", model: "deepseek-chat" },
          routableProviders: ["deepseek"],
          groups: [{ id: "deepseek", name: "DeepSeek", models: [{ id: "deepseek-chat", name: "DeepSeek Chat" }] }],
          failures: [{ id: "broken-provider", name: "Broken", message: "no key" }],
        }),
      },
      llm: {
        registerAdapter: () => () => {},
        listProviders: () => [
          { id: "deepseek", name: "DeepSeek" },
          { id: "broken-provider", name: "Broken" },
        ],
        listModels: async (pid: string) => (pid === "deepseek" ? [{ id: "deepseek-chat", name: "DeepSeek Chat" }] : [{ id: "dead", name: "Dead" }]),
        resolveModelInfo: async (pid: string) =>
          pid === "external-agy" ? { id: "gemini-3" } : { id: "deepseek-chat", reasoning: { efforts: [{ id: "high" }] } },
      },
      workspaceRegistry: {
        resolveByPath: async (cwd: string) => {
          resolveByPathCalls.push(cwd);
          return { id: "ws-rc2-1", path: cwd, sessionIds: [], attachSession: async () => {} };
        },
      },
      sessions: {
        get: async () => ({
          readEvents: async () => [
            {
              type: "user/message",
              timestamp: "2026-12-14T10:00:00.000Z",
              data: { message: { role: "user", source: { kind: "human" }, content: [{ type: "text", text: "请把按钮调大一点" }] } },
            },
            {
              type: "user/message",
              timestamp: "2026-12-14T10:01:00.000Z",
              data: { message: { role: "user", source: { kind: "time-context" }, content: [{ type: "text", text: "ignore me" }] } },
            },
          ],
        }),
      },
    };

    const rootTarget = {
      get: (name: string) => services[name] ?? null,
    };
    const cordisRootSym = Symbol.for("cordis.root");
    // Strict Cordis 0.3.0-rc.2 proxy: accessing string "root" throws immediately!
    const strictCtx = new Proxy(
      {
        [cordisRootSym]: rootTarget,
        get: (name: string) => services[name] ?? null,
        on: (ev: string, fn: (...args: unknown[]) => unknown) => { handlers.set(ev, fn); },
        inject: (deps: string[], fn: (scoped: Record<string, unknown>) => void) => {
          const scoped: Record<string, unknown> = {};
          for (const d of deps) {
            if (d === "webServer") scoped.webServer = { register: () => () => {}, getOrigin: () => "http://127.0.0.1:4321" };
            else scoped[d] = services[d];
          }
          fn(scoped);
        },
      },
      {
        get(target, prop, receiver) {
          if (prop === "root") throw new Error('cannot get property "root" without inject');
          return Reflect.get(target, prop, receiver);
        },
      },
    );

    const loader = apply(strictCtx, {
      distDir,
      homeDir,
      workspaceDir: wsDir,
      configPath: join(homeDir, "config.json"),
      defineTool: (d: unknown) => d,
    });

    try {
      await loader.start();
      const opts = (globalThis as Record<string, unknown>).__wbRc2Opts as {
        sessionRuntime: {
          spawn: (o: Record<string, unknown>) => Promise<{ sessionId: string }>;
          getState: (sid: string) => Promise<unknown>;
          waitForReply: (sid: string, o?: Record<string, unknown>) => Promise<{ reply: string }>;
        };
        readHumanMessages: (sid: string, sinceIso?: string) => Promise<Array<{ text: string }>>;
      };
      const webHandlers = (globalThis as Record<string, unknown>).__wbRc2Handlers as {
        getConfig: () => Promise<Record<string, unknown>>;
      };

      // 1. modelController.catalog() filters out broken-provider + reports runtime roleConfinementProbe
      const cfg = await webHandlers.getConfig();
      expect((cfg.availableModelGroups as Array<{ provider: string }>).map((g) => g.provider)).toEqual(["deepseek"]);
      expect(cfg.roleConfinementReady).toBe(true);
      expect(cfg.roleConfinementProbe).toMatchObject({ ok: true, restrictReady: true, listApi: "getAll", knownToolsCount: 3 });

      // 2. workspaceRegistry.resolveByPath() async resolution + selectModel omits unsupported reasoningEffort
      const spawned = await opts.sessionRuntime.spawn({
        roleId: "coordinator",
        cwd: wsDir,
        model: { provider: "external-agy", model: "gemini-3", reasoningEffort: "high" },
      });
      expect(spawned.sessionId).toBe("sess-ws-rc2");
      expect(resolveByPathCalls).toEqual([wsDir]);
      expect(selectModelCalls).toEqual([{ sessionId: "sess-ws-rc2", provider: "external-agy", model: "gemini-3" }]);

      // 3. sc.wait / sc.events / sc.state always receive a valid AbortSignal even when opts.signal is omitted
      await opts.sessionRuntime.getState("sess-ws-rc2");
      const waited = await opts.sessionRuntime.waitForReply("sess-ws-rc2", { afterSeq: 0, timeoutMs: 5000 });
      expect(waited.reply).toBe("ok-rc2");
      expect(observedSignals).toEqual([
        { fn: "state", isSignal: true },
        { fn: "wait", isSignal: true },
        { fn: "events", isSignal: true },
      ]);

      // 4. readRecentHumanMessages uses async session.readEvents() and filters out time-context
      const msgs = await opts.readHumanMessages("sess-ws-rc2");
      expect(msgs.map((m) => m.text)).toEqual(["请把按钮调大一点"]);
    } finally {
      delete (globalThis as Record<string, unknown>).__wbRc2Opts;
      delete (globalThis as Record<string, unknown>).__wbRc2Handlers;
      await loader.stop();
    }
  });
});
