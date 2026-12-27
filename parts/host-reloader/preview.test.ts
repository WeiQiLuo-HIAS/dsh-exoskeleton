import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import type { WorkbenchChassis, WorkbenchToolDef } from "../../core/contracts.ts";
import { dryRunPath, handoffPath, launchPlanPath } from "./handoff.ts";
import { createReloadRoutes, hostReloaderPart } from "./index.ts";
import { HostReloader } from "./reloader.ts";
import { DEFAULT_COUNTDOWN_SEC, DEFAULT_QUIET_SEC, type ReloadRequest } from "./types.ts";

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function fixture(options: { dirty?: boolean; noBundle?: boolean; noKernel?: boolean; noScript?: boolean } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "wb-preview-"));
  temps.push(dir);
  mkdirSync(join(dir, "client"));
  mkdirSync(join(dir, "scripts"));
  if (!options.noBundle) writeFileSync(join(dir, "client", "index.js"), "// simulated client");
  if (!options.noScript) writeFileSync(join(dir, "scripts", "silent-restart.ps1"), "# simulated script");
  const calls = { hot: 0, events: [] as string[], timers: 0, cleared: 0, spawns: 0 };
  const now = Date.UTC(2026, 0, 1);
  const controller = new HostReloader({
    homeDir: dir, workspaceDir: dir, now: () => now, platform: "win32",
    config: {
      pkgRoot: dir,
      hostFacts: () => ({
        profile: "standalone", execPath: process.execPath, cwd: dir, pid: 13579, electron: false,
        argv: ["node", join(dir, "daemon.mjs")], origin: "http://127.0.0.1",
      }),
      getShellDirty: () => !!options.dirty,
      getBusySnapshot: () => ({ sessionsBusy: 0, jobsBusy: 0 }),
      getTicketBusy: () => ({ inProgress: 0, inReview: 0 }),
      reloadKernels: options.noKernel ? undefined : async () => { calls.hot += 1; },
      emitWorkbenchEvent: (name: string) => { calls.events.push(name); },
    },
    chassis: { signal: new AbortController().signal, emit: (name) => { calls.events.push(name); } },
    setIntervalFn: () => ++calls.timers,
    clearIntervalFn: () => { calls.cleared += 1; },
    spawnFn: () => { calls.spawns += 1; return { pid: 24680 }; },
  });
  return { controller, calls, dir, now };
}

const noCalls = { hot: 0, events: [], timers: 0, cleared: 0, spawns: 0 };
const preview = {
  action: "preview", dryRun: true, executed: false, scope: "all-workspaces", kernelReloaded: false, broadcast: false,
};

async function request(controller: HostReloader, path: string, body?: unknown) {
  const routes = createReloadRoutes(controller);
  const url = new URL(path, "http://127.0.0.1");
  const req = {
    method: body === undefined ? "GET" : "POST", body, socket: { remoteAddress: "127.0.0.1" },
    headers: { "x-workbench-reload": "1" },
  };
  let result = "";
  const res = { statusCode: 0, end: (text: string) => { result = text; } };
  await routes[url.pathname as keyof typeof routes]({ req, res, url });
  return { status: res.statusCode, ...JSON.parse(result) };
}

async function mountTool(controller: HostReloader, dir: string) {
  const tools: WorkbenchToolDef[] = [];
  const chassis = {
    signal: new AbortController().signal, emit: () => {},
    registerTool: (tool: WorkbenchToolDef) => { tools.push(tool); },
  } as unknown as WorkbenchChassis;
  const reloadHub = { controller };
  await hostReloaderPart.mount(chassis, { homeDir: dir, workspaceDir: dir, config: { reloadHub } });
  expect(reloadHub.controller).toBe(controller);
  expect(tools[0].name).toBe("wb_reload");
  return (args: Record<string, unknown>) => tools[0].execute(args, { workspaceDir: dir, role: "coordinator" });
}

describe("host-reloader previews", () => {
  it("reports both hot paths without reloading, broadcasting or changing scheduler state", async () => {
    const { controller, calls, dir } = fixture();
    const before = controller.status();
    expect(await request(controller, "/reload/state")).toMatchObject({ dryRunVersion: 1, scope: "all-workspaces" });
    const tool = await mountTool(controller, dir);
    for (const mode of ["hot", "auto"]) {
      const result = await controller.handle({ mode, dryRun: true });
      expect(result).toMatchObject({ ...preview, mode, tier: "hot", ok: true, hotReady: true, kernelReloadAvailable: true });
      expect(result.warnings).toEqual(expect.arrayContaining([expect.stringContaining("常驻模块"), expect.stringContaining("安全重启")]));
      expect(await request(controller, "/reload", { mode, dryRun: true })).toMatchObject(preview);
      expect(await tool({ mode, dryRun: true })).toMatchObject(preview);
    }
    expect(await tool({ mode: "status", dryRun: true })).toMatchObject({ ...preview, mode: "status" });
    expect(await controller.handle({ dryRun: true })).toMatchObject({ ...preview, mode: "auto", tier: "hot" });
    expect(controller.status()).toEqual(before);
    expect(calls).toEqual(noCalls);
    expect(existsSync(dryRunPath(dir))).toBe(false);
    expect(existsSync(launchPlanPath(dir))).toBe(false);
    expect(existsSync(handoffPath(dir))).toBe(false);
    expect(await tool({ mode: "hot", dryRun: false })).toMatchObject({ ok: true, kernelReloaded: true, broadcast: true });
    expect(calls).toEqual({ ...noCalls, hot: 1, events: ["client.reload"] });
  });

  it("distinguishes browser-only support from a missing client bundle", async () => {
    const browser = fixture({ noKernel: true });
    const result = await browser.controller.handle({ mode: "hot", dryRun: true });
    expect(result).toMatchObject({ ...preview, ok: true, kernelReloadAvailable: false, hotReady: true });
    expect(result.warnings).toContainEqual(expect.stringContaining("仅能通知浏览器"));
    const missing = fixture({ noBundle: true });
    expect(await missing.controller.handle({ mode: "auto", dryRun: true })).toMatchObject({
      ...preview, ok: false, hotReady: false, kernelReloadAvailable: true,
    });
    expect(browser.calls).toEqual(noCalls);
    expect(missing.calls).toEqual(noCalls);
  });

  it.each(["auto", "restart"])("keeps %s restart preview output separate from the next real request", async (mode) => {
    const { controller, calls, dir } = fixture({ dirty: true });
    const before = controller.status();
    const settings = { quietWindowSec: 0, countdownSec: 0, enableParts: ["test-only"] };
    const out = await controller.handle({ mode, ...settings, dryRun: true });
    expect(out).toMatchObject({ ...preview, ...settings, ok: true, tier: "restart", phase: "dry-run", previewPath: dryRunPath(dir) });
    expect(JSON.parse(readFileSync(dryRunPath(dir), "utf8"))).toMatchObject({
      dryRun: true, wouldKillPid: 13579, handoff: { enableParts: ["test-only"], workspaceDir: dir },
    });
    expect(existsSync(launchPlanPath(dir))).toBe(false);
    expect(existsSync(handoffPath(dir))).toBe(false);
    expect(controller.tick()).toEqual(before);
    expect(calls).toEqual(noCalls);
    expect(await controller.handle({ mode: "restart" })).toMatchObject({
      dryRun: false, phase: "armed", quietWindowSec: DEFAULT_QUIET_SEC, countdownSec: DEFAULT_COUNTDOWN_SEC, enableParts: [],
    });
    expect(calls).toEqual({ ...noCalls, timers: 1, events: ["reload.status"] });
  });

  it("keeps a failed restart preview out of the live state and filesystem", async () => {
    const { controller, calls, dir } = fixture({ noScript: true });
    const before = controller.status();
    expect(await controller.handle({ mode: "restart", dryRun: true, countdownSec: 0 })).toMatchObject({
      ...preview, ok: false, error: "unsupported-host",
    });
    expect(controller.status()).toEqual(before);
    expect(calls).toEqual(noCalls);
    expect(existsSync(dryRunPath(dir))).toBe(false);
  });

  it("leaves a pending restart intact across tool, cancel route, hot and blocked re-arm previews", async () => {
    const { controller, calls, dir, now } = fixture({ dirty: true });
    const tool = await mountTool(controller, dir);
    const cancel = { ...preview, mode: "cancel", cancelled: false };
    expect(await tool({ mode: "cancel", dryRun: true })).toMatchObject({ ...cancel, wouldCancel: false });
    await controller.handle({ mode: "restart", quietWindowSec: 0, countdownSec: 5, enableParts: ["live"] });
    expect(await tool({ mode: "cancel", dryRun: true })).toMatchObject({ ...cancel, phase: "armed", wouldCancel: true });
    controller.tick(now);
    const before = controller.status();
    const originalPlan = readFileSync(launchPlanPath(dir), "utf8");
    expect(await request(controller, "/reload/cancel", { mode: "hot", dryRun: true })).toMatchObject({
      ...cancel, phase: "counting", wouldCancel: true,
    });
    expect(await controller.handle({ mode: "hot", dryRun: true })).toMatchObject({ ...preview, tier: "hot" });
    expect(await tool({ mode: "auto", dryRun: true, countdownSec: 0, enableParts: ["other"] })).toMatchObject({
      ...preview, ok: false, tier: "restart",
    });
    expect(await request(controller, "/reload/activity", { dryRun: true, at: now + 999 })).toMatchObject({ ok: false });
    expect(controller.status()).toEqual(before);
    expect(readFileSync(launchPlanPath(dir), "utf8")).toEqual(originalPlan);
    expect(existsSync(dryRunPath(dir))).toBe(false);
    expect(calls).toEqual({ ...noCalls, timers: 1, events: ["reload.status", "reload.status"] });
    expect(controller.tick(now + 4999)).toMatchObject({ phase: "counting" });
    expect(controller.tick(now + 5000)).toMatchObject({ phase: "restarting" });
    expect(calls).toMatchObject({ spawns: 1, cleared: 1 });
    expect(JSON.parse(readFileSync(handoffPath(dir), "utf8"))).toMatchObject({ enableParts: ["live"] });
  });

  it("refuses ambiguous flags and non-object bodies before they can default to a real operation", async () => {
    const { controller, calls, dir } = fixture();
    const tool = await mountTool(controller, dir);
    for (const body of [{ dryRun: "true" }, { dryRun: null }, { "dry-run": true }, { dry_run: true }, { dryRun: 1 }]) {
      const failure = { ok: false, executed: false, error: "invalid-dry-run", detail: expect.stringContaining("dryRun") };
      expect(await tool({ ...body, mode: "auto" })).toMatchObject(failure);
      expect(await request(controller, "/reload/cancel", body)).toMatchObject(failure);
      expect(await request(controller, "/reload", body)).toMatchObject(failure);
    }
    for (const body of [null, [{ dryRun: true }], false, "null", "{"]) {
      expect(await request(controller, "/reload", body)).toMatchObject({ status: 400, error: "invalid-json-body" });
      expect(await tool(body as unknown as Record<string, unknown>)).toMatchObject({ error: "invalid-reload-request" });
    }
    expect(await request(controller, "/reload?dryRun=true", {})).toMatchObject({ status: 400, error: "invalid-dry-run" });
    expect(await request(controller, "/reload", Buffer.from('{"dryRun":true}'))).toMatchObject(preview);
    expect(await tool({ mode: "dry-run" })).toMatchObject({ error: "invalid-reload-mode" });
    expect(calls).toEqual(noCalls);
  });

  it("does not pass previews to a legacy controller kept alive across kernel swaps", async () => {
    const forwarded: string[] = [];
    const legacy = {
      rebindChassis: () => {}, status: () => ({ ok: true, phase: "counting" }),
      handle: async (req: ReloadRequest) => { forwarded.push(String(req.mode)); return { ok: true }; },
      cancel: () => { forwarded.push("cancel"); return { ok: true }; },
    } as unknown as HostReloader;
    const tool = await mountTool(legacy, fixture().dir);
    expect(await request(legacy, "/reload/state")).not.toHaveProperty("dryRunVersion");
    for (const mode of ["auto", "hot", "restart", "cancel"]) {
      const denied = { ok: false, dryRun: true, executed: false, error: "dry-run-unsupported" };
      expect(await tool({ mode, dryRun: true })).toMatchObject(denied);
      expect(await request(legacy, "/reload", { mode, dryRun: true })).toMatchObject(denied);
    }
    expect(await request(legacy, "/reload/cancel", { dryRun: true })).toMatchObject({ error: "dry-run-unsupported" });
    expect(await tool({ mode: "hot", dryRun: "true" })).toMatchObject({ error: "invalid-dry-run" });
    expect(forwarded).toEqual([]);
    await tool({ mode: "hot" });
    await request(legacy, "/reload/cancel", {});
    expect(forwarded).toEqual(["hot", "cancel"]);
  });
});

it("CLI checks the exact host before posting, fails closed on ambiguity and preserves real hot reload", async () => {
  const { dir, controller, calls } = fixture();
  const routes = createReloadRoutes(controller);
  const requests: string[] = [];
  let behavior = "current";
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      requests.push(`${req.method} ${url.pathname}`);
      if (url.searchParams.get("workspaceDir") !== dir) throw new Error("unexpected workspace");
      if (url.pathname === "/reload/state") {
        if (behavior === "missing") { res.writeHead(404).end(); return; }
        if (behavior === "redirect") { res.writeHead(307, { location: "/other-state" }).end(); return; }
        if (behavior === "legacy") { res.end(JSON.stringify({ ok: true, dryRunVersion: "1" })); return; }
        await routes["/reload/state"]({ req, res, url });
      } else if (url.pathname === "/reload") {
        if (behavior === "inconsistent") { res.end(JSON.stringify({ ok: true, broadcast: true })); return; }
        if (behavior === "wrong-target") { res.writeHead(307, { location: "/other-host" }).end(); return; }
        await routes["/reload"]({ req, res, url });
      } else {
        res.writeHead(404).end();
      }
    } catch (error) {
      res.writeHead(500).end(String(error));
    }
  });
  await new Promise<void>((ready, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", ready);
  });
  try {
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("test listener missing");
    const api = `http://127.0.0.1:${address.port}`;
    const script = fileURLToPath(new URL("../../scripts/wb.mjs", import.meta.url));
    const run = (...args: string[]) => new Promise<{ code: number; out: string; err: string }>((done, reject) => {
      requests.length = 0;
      execFile(process.execPath, [script, "reload", "--workspace", dir, "--api", api, ...args], {
        cwd: dir, windowsHide: true, timeout: 10_000, encoding: "utf8",
        env: {
          ...process.env, EXOSKELETON_HOME: dir, DSH_HOME: dir, DSH_WORKBENCH_HOME: dir, DSH_WORKBENCH_API: api,
        },
      }, (error, out, err) => {
        if (error && typeof error.code !== "number") { reject(error); return; }
        done({ code: Number(error?.code ?? 0), out, err });
      });
    });
    const readAndPreview = ["GET /reload/state", "POST /reload"];
    const auto = await run("--dry-run");
    expect(auto.code).toBe(0);
    expect(auto.out).toContain("仅预演");
    expect(auto.out).toContain("所有工作区");
    expect(auto.out).toContain("常驻模块");
    expect(auto.out).toContain("安全重启");
    expect(auto.out).not.toContain("重启预览文件");
    expect(requests).toEqual(readAndPreview);
    const hot = await run("--mode", "hot", "--dry-run=true", "--json");
    expect(JSON.parse(hot.out)).toMatchObject({ ...preview, mode: "hot", ok: true });
    expect(requests).toEqual(readAndPreview);
    const cancel = await run("cancel", "--dry-run", "--json");
    expect(JSON.parse(cancel.out)).toMatchObject({ ...preview, wouldCancel: false, cancelled: false });
    expect(requests).toEqual(readAndPreview);
    const status = await run("status", "--dry-run", "--json");
    expect(JSON.parse(status.out)).toMatchObject({ ok: true, mode: "status", dryRun: true, executed: false });
    expect(requests).toEqual(["GET /reload/state"]);
    for (const flags of [["--dry-run=false"], ["--dryRun=true"], ["--dry-run", "--dry-run=true"], ["--mode", "unknown"], ["--endpoint"]]) {
      const invalid = await run(...flags);
      expect(invalid.code).toBe(1);
      expect(invalid.err).toContain("未执行操作");
      expect(requests).toEqual([]);
    }
    for (const kind of ["inconsistent", "wrong-target"]) {
      behavior = kind;
      const inconsistent = await run("--hot", "--dry-run=true", "--json");
      expect(inconsistent.code).toBe(1);
      expect(JSON.parse(inconsistent.out)).toMatchObject({ error: "dry-run-unconfirmed" });
      expect(requests).toEqual(readAndPreview);
    }
    for (const kind of ["missing", "redirect", "legacy"]) {
      behavior = kind;
      const refuse = await run("--hot", "--dry-run", "--json");
      expect(refuse.code).toBe(1);
      expect(JSON.parse(refuse.out)).toMatchObject({ error: "dry-run-unsupported", executed: false });
      expect(requests).toEqual(["GET /reload/state"]);
    }
    expect(calls).toEqual(noCalls);
    const real = await run("--hot", "--json");
    expect(real.code).toBe(0);
    expect(JSON.parse(real.out)).toMatchObject({ kernelReloaded: true, broadcast: true });
    expect(requests).toEqual(["POST /reload"]);
    expect(calls).toEqual({ ...noCalls, hot: 1, events: ["client.reload"] });
  } finally {
    server.closeAllConnections();
    await new Promise<void>((done) => server.close(() => done()));
  }
}, 30_000);
